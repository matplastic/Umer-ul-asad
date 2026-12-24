// ───────────────────────────────────────────────────────────
// MAT Assistant — the "hands" of the ERP chat assistant.
//
// The AI (netlify/functions/ai-assistant.mjs) never sees the database and never writes to it. It can
// only ASK for one of the tools below. The tools run here, in the browser, on the data this user's
// portal already has:
//   • look-up tools return short, counted answers;
//   • propose_actions checks every pool / stage / defect against the live data and builds a
//     PROPOSAL. Nothing is saved until the person presses the Approve button on the card
//     (components/MatAssistant.tsx → App.tsx handleAssistantBatch).
//
// NEVER returned to the AI: passport / Emirates ID / labour card numbers, IBAN, phone numbers, addresses.
// ───────────────────────────────────────────────────────────
import { hrAdminCanSee } from './hrAdminMask';
import type { ActivityLog, ChecklistTemplate, Employee, EmployeePunch, Pool, StageId, Team, ViewRole } from '../types';
import { STAGES, canonicalStageId, getDualGroupForIndex } from '../data/mockData';
import { localDayOf } from './localDate';
import { DEFECT_TYPES, WORKSHOP_DEFECT_CATALOG, type QCDefect } from '../components/QCDefectPanel';
import type { HRDocument, HRHoliday, HRProfile } from './hrStore';
import type { SalaryLine, SalaryRun } from './salaryRuns';
import type { MasterDoc, SavedMaster } from './masterSalary';

export type ActionType =
  | 'approve' | 'reject' | 'log_defect' | 'release_defect' | 'hold' | 'release_hold' | 'skip_stage' | 'carry_on_site';

/** What each portal may ask the assistant to DO. Portals not listed can only look things up. */
export const PORTAL_ACTIONS: Partial<Record<ViewRole, ActionType[]>> = {
  quality_inspector: ['approve', 'reject', 'log_defect', 'release_defect', 'hold', 'release_hold', 'skip_stage', 'carry_on_site'],
  management: ['hold', 'release_hold', 'skip_stage', 'carry_on_site'],
};

const PRODUCTION_TOOLS = ['find_pools', 'pool_details', 'production_summary', 'list_defects', 'rejection_report'];
const PORTAL_TOOLS: Partial<Record<ViewRole, string[]>> = {
  quality_inspector: [...PRODUCTION_TOOLS, 'defect_types', 'propose_actions'],
  management: [...PRODUCTION_TOOLS, 'propose_actions', 'find_employees', 'attendance'],
  factory_supervisor: PRODUCTION_TOOLS,
  section_supervisor: PRODUCTION_TOOLS,
  hr_portal: ['find_employees', 'attendance', 'document_expiry', 'payroll_summary', 'payroll_check', 'employee_salary'],
  hr_admin: ['attendance'],
};
export const assistantAvailable = (role: ViewRole) => !!PORTAL_TOOLS[role];

export interface AssistantAction {
  key: string;
  type: ActionType;
  poolId: string;
  poolNo: string;
  projectName: string;
  stageId: StageId;
  stageName: string;
  /** Rejection reason, defect notes, hold reason or approval note. */
  text: string;
  defectType?: string;
  severity?: QCDefect['severity'];
  /** log_defect only: also lock the defect as "on hold". */
  defectOnHold?: boolean;
  defectId?: string;
  warning?: string;
}

export interface AssistantData {
  role: ViewRole;
  pools: Pool[];
  teams: Team[];
  logs: ActivityLog[];
  qcDefects: QCDefect[];
  employees: Employee[];
  employeePunches: EmployeePunch[];
  checklistTemplates: ChecklistTemplate[];
  /** Everything that has to be read from the cloud on demand. */
  fetchers: {
    logsInRange: (from: string, to: string) => Promise<ActivityLog[]>;
    punchesInRange: (from: string, to: string) => Promise<EmployeePunch[]>;
    leaves: () => Promise<any[]>;
    medicals: () => Promise<any[]>;
    siteDeployed: () => Promise<any[]>;
    hr: <T>(name: 'hrProfiles' | 'hrDocuments' | 'hrHolidays' | 'hrSalaryRuns' | 'hrMasterSalary') => Promise<T[]>;
  };
  now?: Date;
}

export interface ToolOutcome {
  result: Record<string, unknown>;
  proposal?: AssistantAction[];
  /** True when the person must first say whether there are defects to log. */
  askDefects?: boolean;
}

// ─── Small helpers ──────────────────────────────────────────
const pad = (n: number) => String(n).padStart(2, '0');
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayOf = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d.getTime()) ? '' : localDay(d); };
const shiftDay = (day: string, n: number) => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + n); return localDay(d); };
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(`${s}T00:00:00`).getTime());
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const str = (v: unknown) => String(v ?? '').trim();
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []);
const r2 = (n: number) => Math.round(n * 100) / 100;
const count = <T,>(items: T[], key: (t: T) => string, weight: (t: T) => number = () => 1) => {
  const m = new Map<string, number>();
  items.forEach((i) => m.set(key(i), (m.get(key(i)) || 0) + weight(i)));
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
};
const stageName = (id: string) => STAGES.find((s) => s.id === canonicalStageId(id))?.name || String(id);

/**
 * Stage by its on-screen NAME. Internal ids are deliberately not accepted: the id "grouting" is the
 * Door Cutting stage and "door_cutting" is Mosaic, so matching ids would act on the wrong stage.
 */
export function matchStage(raw: unknown): StageId | null {
  const q = norm(raw).replace(/stage$/, '');
  if (!q) return null;
  if (q === 'grouting' || q === 'grout' || q === 'mosaicgrouting') return 'door_cutting';
  const exact = STAGES.find((s) => norm(s.name) === q);
  if (exact) return exact.id;
  const part = STAGES.filter((s) => norm(s.name).includes(q) || q.includes(norm(s.name)));
  return part.length === 1 ? part[0].id : null;
}

/** The stage(s) a pool is at right now: one, or every stage of a parallel gate. */
export function currentStages(pool: Pool): StageId[] {
  if (pool.completedAt || pool.currentStageIndex >= STAGES.length) return [];
  return getDualGroupForIndex(pool.currentStageIndex) || [STAGES[pool.currentStageIndex].id];
}
export const pendingStages = (pool: Pool): StageId[] =>
  currentStages(pool).filter((id) => pool.stageHistory[id]?.status === 'PENDING_INSPECTION');

const stageState = (pool: Pool, id: StageId): string => {
  const h = pool.stageHistory[id];
  switch (h?.status) {
    case 'PENDING_INSPECTION': return 'waiting for QC';
    case 'IN_PROGRESS': return (h.rejectionCount || 0) > 0 && h.inspectionTime ? 'rework in progress' : 'in progress';
    case 'REJECTED': return 'rejected';
    case 'APPROVED': return 'approved';
    case 'SKIPPED': return 'skipped';
    case 'CARRIED_ON_SITE': return 'carry on site';
    default: return h?.teamId ? 'claimed, not started' : 'waiting for a team';
  }
};
const isOpenDefect = (d: QCDefect) => d.status === 'open' || d.status === 'on_hold';

function matchPoolNo(pool: Pool, raw: string): boolean {
  const q = norm(raw).replace(/^pool(no|number)?/, '');
  const n = norm(pool.poolNo);
  if (!q) return false;
  if (q === n) return true;
  // "102" finds "P-102" and "P-0102", but never "P-1102".
  const digits = /(\d+)$/.exec(n);
  return /^\d+$/.test(q) && !!digits && Number(digits[1]) === Number(q);
}
const matchProject = (pool: Pool, raw: unknown) => !str(raw) || norm(pool.projectName).includes(norm(raw));

/** Exact pool-number matches win over "same digits" matches. */
function findByNumber(pools: Pool[], raw: string): Pool[] {
  const exact = pools.filter((p) => norm(p.poolNo) === norm(raw));
  return exact.length ? exact : pools.filter((p) => matchPoolNo(p, raw));
}

const poolRow = (d: AssistantData, p: Pool) => {
  const now = d.now || new Date();
  return {
    pool_id: p.id,
    pool_no: p.poolNo,
    project: p.projectName,
    ...(p.poolType ? { type: p.poolType } : {}),
    now_at: currentStages(p).map((id) => {
      const h = p.stageHistory[id];
      const since = h?.status === 'PENDING_INSPECTION' ? h.endTime : h?.startTime;
      const hours = since ? Math.round((now.getTime() - new Date(since).getTime()) / 3600000) : null;
      const team = d.teams.find((t) => t.id === h?.teamId)?.name || h?.teamName;
      return { stage: stageName(id), state: stageState(p, id), ...(team ? { team } : {}), ...(hours !== null && hours >= 0 ? { hours } : {}) };
    }),
    ...(p.isDelivered ? { delivered: dayOf(p.deliveredAt) || true } : p.completedAt || p.currentStageIndex >= STAGES.length ? { completed: dayOf(p.completedAt) || true } : {}),
    ...(p.warehouseReceivedAt && !p.isDelivered ? { in_warehouse: true } : {}),
    ...(p.isOnHold ? { on_hold: p.holdInfo?.reason || 'no reason given' } : {}),
    ...((n) => (n ? { open_defects: n } : {}))(d.qcDefects.filter((x) => x && x.poolId === p.id && isOpenDefect(x)).length),
  };
};

// ─── Production look-ups ────────────────────────────────────
function findPools(d: AssistantData, a: any): ToolOutcome {
  const numbers = list(a.pool_numbers);
  let rows = d.pools;
  const notFound: string[] = [];
  if (numbers.length) {
    const hit = new Set<string>();
    numbers.forEach((n) => {
      const m = findByNumber(d.pools.filter((p) => matchProject(p, a.project)), n);
      if (!m.length) notFound.push(n);
      m.forEach((p) => hit.add(p.id));
    });
    rows = d.pools.filter((p) => hit.has(p.id));
  } else rows = rows.filter((p) => matchProject(p, a.project));

  let stageId: StageId | null = null;
  if (str(a.stage)) {
    stageId = matchStage(a.stage);
    if (!stageId) return { result: { error: `No stage called "${a.stage}".`, stages: STAGES.map((s) => s.name) } };
    rows = rows.filter((p) => currentStages(p).includes(stageId!));
  }
  const status = str(a.status);
  const at = (p: Pool) => (stageId ? [stageId] : currentStages(p));
  const statusTest: Record<string, (p: Pool) => boolean> = {
    waiting_qc: (p) => at(p).some((id) => p.stageHistory[id]?.status === 'PENDING_INSPECTION'),
    in_progress: (p) => at(p).some((id) => p.stageHistory[id]?.status === 'IN_PROGRESS'),
    rework: (p) => at(p).some((id) => ['rework in progress', 'rejected'].includes(stageState(p, id))),
    waiting_team: (p) => at(p).some((id) => stageState(p, id) === 'waiting for a team'),
    on_hold: (p) => !!p.isOnHold,
    active: (p) => currentStages(p).length > 0,
    completed: (p) => currentStages(p).length === 0,
    delivered: (p) => !!p.isDelivered,
    warehouse: (p) => !p.isDelivered && !!p.warehouseReceivedAt,
  };
  if (statusTest[status]) rows = rows.filter(statusTest[status]);
  const hoursAt = (p: Pool) => Math.max(0, ...(poolRow(d, p).now_at.map((s) => s.hours ?? 0)));
  if (Number(a.min_hours) > 0) rows = rows.filter((p) => hoursAt(p) >= Number(a.min_hours)).sort((x, y) => hoursAt(y) - hoursAt(x));

  const limit = Math.min(80, Math.max(1, Number(a.limit) || 40));
  return {
    result: {
      total: rows.length, shown: Math.min(rows.length, limit), by_project: count(rows, (p) => p.projectName),
      pools: rows.slice(0, limit).map((p) => poolRow(d, p)), ...(notFound.length ? { not_found: notFound } : {}),
    },
  };
}

function poolDetails(d: AssistantData, a: any): ToolOutcome {
  const p = d.pools.find((x) => x.id === a.pool_id);
  if (!p) return { result: { error: 'Pool not found. Use find_pools first and pass its pool_id.' } };
  return {
    result: {
      ...poolRow(d, p), dimensions: p.dimensions, shape: p.shape, created: dayOf(p.createdAt), planned_delivery: p.scheduledDeliveryDate || null,
      history: STAGES.filter((s) => p.stageHistory[s.id] && (p.stageHistory[s.id].status !== 'NOT_STARTED' || p.stageHistory[s.id].teamId)).map((s) => {
        const h = p.stageHistory[s.id];
        return {
          stage: s.name, state: stageState(p, s.id), team: d.teams.find((t) => t.id === h.teamId)?.name || h.teamName || null, started: h.startTime || null, finished: h.endTime || null,
          minutes: h.durationMinutes ?? null, inspector: h.inspectorId || null, inspected: h.inspectionTime || null, qc_note: h.inspectorNotes || null, times_rejected: h.rejectionCount || 0,
        };
      }),
      defects: d.qcDefects.filter((x) => x && x.poolId === p.id).slice(0, 40).map(defectRow),
    },
  };
}

function productionSummary(d: AssistantData, a: any): ToolOutcome {
  const rows = d.pools.filter((p) => matchProject(p, a.project));
  if (!rows.length) return { result: { error: `No pools found for project "${a.project}".`, projects: [...new Set(d.pools.map((p) => p.projectName))].slice(0, 60) } };
  const active = rows.filter((p) => currentStages(p).length > 0);
  return {
    result: {
      projects: count(rows, (p) => p.projectName), total_pools: rows.length, still_in_production: active.length,
      production_finished: rows.length - active.length, delivered: rows.filter((p) => p.isDelivered).length,
      in_warehouse: rows.filter((p) => !p.isDelivered && p.warehouseReceivedAt).length, on_hold: rows.filter((p) => p.isOnHold).length,
      note: 'Parallel stages run together, so one pool can be counted in more than one stage. Do not add the stage numbers up.',
      stages: STAGES.map((s) => {
        const here = active.filter((p) => currentStages(p).includes(s.id) && !['approved', 'skipped', 'carry on site'].includes(stageState(p, s.id)));
        return { stage: s.name, pools: here.length, ...count(here, (p) => stageState(p, s.id)) };
      }),
    },
  };
}

const defectRow = (x: QCDefect) => ({
  defect_id: x.id, pool_id: x.poolId, pool_no: x.poolNo, project: x.projectName, stage: stageName(x.stageId), defect: x.defectType, severity: x.severity,
  status: x.status, logged: dayOf(x.loggedAt), by: x.loggedBy, notes: x.notes || null,
});

function listDefects(d: AssistantData, a: any): ToolOutcome {
  const stageId = str(a.stage) ? matchStage(a.stage) : null;
  if (str(a.stage) && !stageId) return { result: { error: `No stage called "${a.stage}".`, stages: STAGES.map((s) => s.name) } };
  const rows = d.qcDefects.filter((x) => {
    if (!x) return false;
    const day = dayOf(x.loggedAt);
    return (!a.pool_id || x.poolId === a.pool_id) && (!stageId || canonicalStageId(x.stageId) === stageId)
      && (!str(a.project) || norm(x.projectName).includes(norm(a.project)))
      && (!str(a.status) || (a.status === 'active' ? isOpenDefect(x) : x.status === a.status))
      && (!str(a.severity) || x.severity === a.severity)
      && (!isDay(a.from) || day >= a.from) && (!isDay(a.to) || day <= a.to);
  }).sort((x, y) => String(y.loggedAt).localeCompare(String(x.loggedAt)));
  return {
    result: {
      total: rows.length, by_status: count(rows, (x) => x.status), by_severity: count(rows, (x) => x.severity), by_defect: count(rows, (x) => x.defectType),
      by_stage: count(rows, (x) => stageName(x.stageId)), shown: Math.min(rows.length, 40), defects: rows.slice(0, 40).map(defectRow),
    },
  };
}

/** Same counting rules as the Rejection Log screen (lib/useRejectionData.ts): live log + archive + old stage records. */
async function rejectionReport(d: AssistantData, a: any): Promise<ToolOutcome> {
  const today = localDay(d.now || new Date());
  const from = isDay(a.from) ? a.from : today; const to = isDay(a.to) ? a.to : today;
  if (from > to) return { result: { error: 'The start date is after the end date.' } };
  if (daysBetween(from, to) > 366) return { result: { error: 'Please ask for one year or less at a time.' } };
  const stageId = str(a.stage) ? matchStage(a.stage) : null;
  if (str(a.stage) && !stageId) return { result: { error: `No stage called "${a.stage}".`, stages: STAGES.map((s) => s.name) } };
  const archive = await d.fetchers.logsInRange(shiftDay(from, -1), shiftDay(to, 1));
  const seen = new Set<string>(); const logged = new Set<string>();
  const rows: { pool_no: string; project: string; stage: string; team: string; inspector: string; date: string; reason: string; n: number }[] = [];
  const keep = (day: string, sid: string, project: string) => day >= from && day <= to && (!stageId || canonicalStageId(sid) === stageId) && (!str(a.project) || norm(project).includes(norm(a.project)));
  [...d.logs, ...archive].forEach((l) => {
    if (!l || l.type !== 'REJECTED' || !l.timestamp) return;
    const key = l.id || `${l.poolId}|${l.stageId}|${l.timestamp}`;
    if (seen.has(key)) return;
    seen.add(key); logged.add(`${l.poolId}|${l.stageId}`);
    if (!keep(dayOf(l.timestamp), l.stageId, l.projectName)) return;
    rows.push({ pool_no: l.poolNo, project: l.projectName, stage: stageName(l.stageId), team: d.teams.find((t) => (l.teamId ? t.id === l.teamId : t.name === l.teamName))?.name || l.teamName || 'Unknown Team', inspector: l.operatorName, date: dayOf(l.timestamp), reason: str(l.notes).replace(/^QC REJECTED:\s*/i, '').replace(/\. Auto-assigned and auto-started.*$/i, ''), n: 1 });
  });
  d.pools.forEach((p) => STAGES.forEach((s) => {
    const h = p.stageHistory?.[s.id]; const n = Number(h?.rejectionCount) || 0;
    if (!h || n <= 0 || logged.has(`${p.id}|${s.id}`) || !keep(dayOf(h.inspectionTime || h.endTime), s.id, p.projectName)) return;
    rows.push({ pool_no: p.poolNo, project: p.projectName, stage: s.name, team: d.teams.find((t) => t.id === h.teamId)?.name || h.teamName || 'Unknown Team', inspector: h.inspectorId || '', date: dayOf(h.inspectionTime || h.endTime), reason: h.inspectorNotes || '', n });
  }));
  rows.sort((x, y) => y.date.localeCompare(x.date));
  return {
    result: {
      from, to, total_rejections: rows.reduce((s, r) => s + r.n, 0), by_stage: count(rows, (r) => r.stage, (r) => r.n), by_team: count(rows, (r) => r.team, (r) => r.n),
      by_project: count(rows, (r) => r.project, (r) => r.n), shown: Math.min(rows.length, 30), rejections: rows.slice(0, 30),
    },
  };
}

// ─── Defect list ────────────────────────────────────────────
export const defectTypesFor = (stageId: StageId): string[] => WORKSHOP_DEFECT_CATALOG[stageId] || DEFECT_TYPES.flatMap((c) => c.items);

// ─── Proposals ──────────────────────────────────────────────
const NEEDS_TEXT: ActionType[] = ['reject'];

function proposeActions(d: AssistantData, a: any): ToolOutcome {
  const allowed = PORTAL_ACTIONS[d.role] || [];
  const groups: any[] = Array.isArray(a.actions) ? a.actions : [];
  if (!groups.length) return { result: { error: 'No actions were given.' } };
  const errors: string[] = []; const out: AssistantAction[] = []; const seen = new Set<string>();
  const byId = new Map(d.pools.map((p) => [p.id, p]));

  groups.forEach((g, gi) => {
    const type = str(g.type) as ActionType;
    const label = `Action ${gi + 1} (${type})`;
    if (!allowed.includes(type)) { errors.push(`${label}: not available in this portal.${['approve', 'reject', 'log_defect'].includes(type) ? ' QC decisions are made in the Quality Inspector portal.' : ''}`); return; }

    if (type === 'release_defect') {
      list(g.defect_ids).forEach((id) => {
        const x = d.qcDefects.find((q) => q.id === id);
        if (!x) { errors.push(`${label}: defect ${id} was not found.`); return; }
        if (!isOpenDefect(x)) { errors.push(`${label}: "${x.defectType}" on ${x.poolNo} is already ${x.status}.`); return; }
        if (seen.has(`${type}|${id}`)) return; seen.add(`${type}|${id}`);
        out.push({ key: `${type}|${id}`, type, poolId: x.poolId, poolNo: x.poolNo, projectName: x.projectName, stageId: x.stageId as StageId, stageName: stageName(x.stageId), text: '', defectId: id, defectType: x.defectType, severity: x.severity });
      });
      if (!list(g.defect_ids).length) errors.push(`${label}: defect_ids are missing (use list_defects).`);
      return;
    }

    const wanted = str(g.stage) ? matchStage(g.stage) : null;
    if (str(g.stage) && !wanted) { errors.push(`${label}: no stage called "${g.stage}". Stages: ${STAGES.map((s) => s.name).join(', ')}.`); return; }
    let targets: Pool[] = [];
    if (g.all_waiting_qc === true) {
      if (!wanted) { errors.push(`${label}: say which stage when choosing all pools waiting for QC.`); return; }
      const skip = new Set(list(g.except_pool_ids));
      targets = d.pools.filter((p) => pendingStages(p).includes(wanted) && matchProject(p, g.project) && !skip.has(p.id));
      if (!targets.length) { errors.push(`${label}: no pool is waiting for QC at ${stageName(wanted)}${str(g.project) ? ` in ${g.project}` : ''}.`); return; }
    } else {
      list(g.pool_ids).forEach((id) => { const p = byId.get(id); if (p) targets.push(p); else errors.push(`${label}: pool id ${id} does not exist. Use find_pools and pass its pool_id.`); });
      if (!list(g.pool_ids).length) { errors.push(`${label}: pool_ids are missing (use find_pools).`); return; }
    }
    const text = str(g.reason);
    if (NEEDS_TEXT.includes(type) && !text) { errors.push(`${label}: a rejection needs a reason. Ask the person.`); return; }

    targets.forEach((p) => {
      const where = `${p.poolNo} (${p.projectName})`;
      let stageId: StageId | undefined;
      if (type === 'approve' || type === 'reject') {
        const pend = pendingStages(p);
        if (wanted) {
          if (!pend.includes(wanted)) { errors.push(`${where} is not waiting for QC at ${stageName(wanted)}${pend.length ? `; it is waiting at ${pend.map(stageName).join(' and ')}` : ''}.`); return; }
          stageId = wanted;
        } else if (pend.length === 1) stageId = pend[0];
        else if (!pend.length) { errors.push(`${where} is not waiting for QC now: ${currentStages(p).map((id) => `${stageName(id)} is ${stageState(p, id)}`).join(', ') || 'production is finished'}${p.isOnHold ? '; it is ON HOLD (use release_hold to unlock it)' : ''}.`); return; }
        else { errors.push(`${where} is waiting for QC at ${pend.map(stageName).join(' and ')}. Ask which stage, or send one action per stage.`); return; }
      } else if (type === 'hold' || type === 'release_hold') {
        if (type === 'hold' && p.isOnHold) { errors.push(`${where} is already on hold.`); return; }
        if (type === 'release_hold' && !p.isOnHold) { errors.push(`${where} is not on hold.`); return; }
        if (type === 'hold' && !currentStages(p).length) { errors.push(`${where} has finished production.`); return; }
        stageId = currentStages(p)[0] || STAGES[STAGES.length - 1].id;
      } else {
        const cur = currentStages(p); const pend = pendingStages(p);
        const open = cur.filter((id) => !['approved', 'skipped', 'carry on site'].includes(stageState(p, id)));
        if (wanted) stageId = wanted;
        else if (type === 'log_defect' && pend.length === 1) stageId = pend[0];
        else if (open.length === 1) stageId = open[0];
        else { errors.push(`${where}: say which stage (${(open.length ? open : STAGES.map((s) => s.id)).map(stageName).join(', ')}).`); return; }
        if ((type === 'skip_stage' || type === 'carry_on_site') && !open.includes(stageId)) { errors.push(`${where} is not at ${stageName(stageId)} now.`); return; }
      }

      let defectType: string | undefined;
      if (type === 'log_defect' || (type === 'reject' && str(g.defect_type))) {
        const options = defectTypesFor(stageId);
        defectType = options.find((o) => norm(o) === norm(g.defect_type));
        if (!defectType) { errors.push(`"${str(g.defect_type) || '(empty)'}" is not in the defect list for ${stageName(stageId)}. Choose the closest one, or ask: ${options.join('; ')}.`); return; }
      }
      const key = `${type}|${p.id}|${stageId}|${defectType || ''}`;
      if (seen.has(key)) return; seen.add(key);
      const warn: string[] = [];
      if (type === 'approve') {
        const open = d.qcDefects.filter((x) => x && x.poolId === p.id && canonicalStageId(x.stageId) === stageId && isOpenDefect(x)).length;
        if (open) warn.push(`${open} open defect${open > 1 ? 's' : ''} at this stage`);
        if (p.isOnHold) warn.push('on QC hold (stays on hold)');
      }
      out.push({
        key, type, poolId: p.id, poolNo: p.poolNo, projectName: p.projectName, stageId, stageName: stageName(stageId), text,
        ...(defectType ? { defectType, severity: (['minor', 'major', 'critical'].includes(g.severity) ? g.severity : 'minor') as QCDefect['severity'], defectOnHold: g.defect_on_hold === true } : {}),
        ...(warn.length ? { warning: warn.join(', ') } : {}),
      });
    });
  });

  // One pool + stage cannot be both passed and rejected.
  const passed = new Set(out.filter((x) => x.type === 'approve').map((x) => `${x.poolId}|${x.stageId}`));
  out.filter((x) => x.type === 'reject' && passed.has(`${x.poolId}|${x.stageId}`)).forEach((x) => errors.push(`${x.poolNo} is in both the pass and the reject list for ${x.stageName}.`));

  // Nothing is shown half-right: any problem goes back to be fixed or asked about.
  if (errors.length) return { result: { shown_to_user: false, problems: [...new Set(errors)].slice(0, 25), valid_actions: out.length, instruction: 'No card was shown. Fix this, or tell the person exactly which pools have a problem and ask.' } };
  if (out.some((x) => x.type === 'approve') && a.defects_confirmed !== true && !out.some((x) => x.type === 'log_defect')) {
    return { askDefects: true, result: { shown_to_user: false, instruction: `Before clearing, ask the person: "Any defect to log on ${new Set(out.filter((x) => x.type === 'approve').map((x) => x.poolNo)).size === 1 ? 'this pool' : 'these pools'} before I clear?" Then call propose_actions again with defects_confirmed = true.` } };
  }
  if (out.length > 200) return { result: { shown_to_user: false, problems: [`${out.length} changes is too many for one card. Do at most 200 at a time.`] } };
  return {
    proposal: out,
    result: { shown_to_user: true, changes: count(out, (x) => x.type), instruction: 'An approval card is now on the screen. NOTHING has been saved yet. Say in one short sentence that it is ready to check and approve. Do not say it is done.' },
  };
}

// ─── HR look-ups ────────────────────────────────────────────
const inactive = (p?: HRProfile) => !!p?.status && p.status !== 'Active';

function findEmployees(d: AssistantData, a: any): ToolOutcome {
  const q = norm(a.name_or_badge);
  const rows = d.employees.filter((e) => (!q || norm(e.id) === q || norm(e.name).includes(q))
    && (!str(a.company) || norm(e.companyName).includes(norm(a.company))) && (!str(a.department) || norm(e.department).includes(norm(a.department))));
  return {
    result: {
      total: rows.length, by_company: count(rows, (e) => e.companyName || 'Company not set'), by_department: count(rows, (e) => e.department || 'Department not set'), shown: Math.min(rows.length, 40),
      employees: rows.slice(0, 40).map((e) => ({ badge: e.id, name: e.name, department: e.department || null, role: e.role || null, company: e.companyName || null, visa_expiry: e.visaExpiryDate || null, passport_expiry: e.passportExpiryDate || null })),
    },
  };
}

async function attendance(d: AssistantData, a: any): Promise<ToolOutcome> {
  const today = localDay(d.now || new Date());
  const from = isDay(a.from) ? a.from : today; const to = isDay(a.to) ? a.to : from;
  if (from > to) return { result: { error: 'The start date is after the end date.' } };
  if (daysBetween(from, to) > 45) return { result: { error: 'Please ask for 45 days or less at a time.' } };
  // The screen only holds the most recent weeks; older dates are read from the cloud.
  const recent = from >= shiftDay(today, -20);
  const [punches, leaves, medicals, deployed, holidays, profiles] = await Promise.all([
    recent ? Promise.resolve(d.employeePunches) : d.fetchers.punchesInRange(from, to),
    d.fetchers.leaves(), d.fetchers.medicals(), d.fetchers.siteDeployed(),
    d.role === 'hr_portal' ? d.fetchers.hr<HRHoliday>('hrHolidays') : Promise.resolve([] as HRHoliday[]),
    d.role === 'hr_portal' ? d.fetchers.hr<HRProfile>('hrProfiles') : Promise.resolve([] as HRProfile[]),
  ]);
  const q = norm(a.name_or_badge);
  const prof = new Map(profiles.map((p) => [p.id, p]));
  const people = d.employees.filter((e) => (d.role !== 'hr_admin' || hrAdminCanSee(e.id)) && !inactive(prof.get(e.id)) && (!q || norm(e.id) === q || norm(e.name).includes(q)));
  if (!people.length) return { result: { error: `No employee matches "${a.name_or_badge}".` } };
  const inOn = new Set(punches.filter((p) => p.punchType === 'IN').map((p) => `${p.employeeId}|${p.date}`));
  const sheetDays = new Set(punches.map((p) => p.date));
  const away = (id: string, day: string) => {
    if (deployed.some((x) => x.employeeId === id && day >= localDayOf(str(x.deployedAt)) && (!x.returnedAt || day < localDayOf(str(x.returnedAt))))) return 'on site';
    if (leaves.some((l) => l.employeeId === id && l.status === 'Approved' && day >= l.fromDate && day <= l.toDate)) return 'leave';
    if (medicals.some((m) => m.employeeId === id && m.date === day)) return 'medical';
    return '';
  };
  const noSheet: string[] = []; const off: string[] = []; const perDay: Record<string, unknown>[] = [];
  const absent = new Map<string, string[]>();
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    if (day > today) break;
    if (new Date(`${day}T00:00:00`).getDay() === 0) { off.push(`${day} Sunday`); continue; }
    const hol = holidays.find((h) => h.kind !== 'Optional' && day >= h.date && day <= (h.endDate || h.date));
    if (hol) { off.push(`${day} ${hol.name}`); continue; }
    if (!sheetDays.has(day)) { noSheet.push(day); continue; }
    const c = { present: 0, absent: 0, leave: 0, medical: 0, 'on site': 0, 'no badge': 0 } as Record<string, number>;
    people.forEach((e) => {
      const why = inOn.has(`${e.id}|${day}`) ? 'present' : e.nonPunching ? 'no badge' : (prof.get(e.id)?.joiningDate || '') > day ? '' : away(e.id, day) || 'absent';
      if (!why) return;
      c[why]++;
      if (why === 'absent') absent.set(e.id, [...(absent.get(e.id) || []), day]);
    });
    perDay.push({ date: day, ...c });
  }
  const single = from === to;
  const absentees = [...absent.entries()].map(([id, days]) => ({ badge: id, name: people.find((e) => e.id === id)!.name, ...(single ? {} : { absent_days: days.length, dates: days.slice(0, 12) }) }))
    .sort((x: any, y: any) => (y.absent_days || 0) - (x.absent_days || 0) || x.name.localeCompare(y.name));
  return {
    result: {
      from, to, employees_checked: people.length, days: perDay, absent_people: absentees.length, shown: Math.min(absentees.length, 80), absentees: absentees.slice(0, 80),
      ...(off.length ? { days_off: off } : {}),
      ...(noSheet.length ? { no_attendance_data: noSheet, note: 'No punches at all exist for these dates, so nobody can be called absent. Say the attendance is not uploaded yet.' } : {}),
    },
  };
}

const DOC_KIND: Record<string, string> = { passport: 'passport', visa: 'visa', emiratesid: 'emirates_id', labourcard: 'labour_card' };

async function documentExpiry(d: AssistantData, a: any): Promise<ToolOutcome> {
  const today = localDay(d.now || new Date());
  const within = Math.min(730, Math.max(0, Number.isFinite(Number(a.within_days)) && a.within_days !== undefined ? Number(a.within_days) : 60));
  const [profiles, docs] = await Promise.all([d.fetchers.hr<HRProfile>('hrProfiles'), d.fetchers.hr<HRDocument>('hrDocuments')]);
  const prof = new Map(profiles.map((p) => [p.id, p]));
  const items: { badge: string; name: string; company: string; document: string; expiry: string; days_left: number }[] = [];
  const missing: Record<string, number> = {};
  d.employees.forEach((e) => {
    const p = prof.get(e.id); if (inactive(p)) return;
    const own = docs.filter((x) => x.employeeId === e.id);
    const add = (document: string, expiry?: string | null) => {
      if (!isDay(expiry)) return;
      items.push({ badge: e.id, name: e.name, company: e.companyName || 'Company not set', document, expiry, days_left: daysBetween(today, expiry) });
    };
    const main: [string, string | null | undefined][] = [['passport', e.passportExpiryDate], ['visa', e.visaExpiryDate], ['emirates_id', p?.emiratesIdExpiry], ['labour_card', p?.labourCardExpiry]];
    main.forEach(([kind, date]) => {
      // same rule as the reminder e-mails: a record in the Documents vault wins over the profile date
      const vault = own.filter((x) => DOC_KIND[norm(x.docType)] === kind);
      if (vault.length) vault.forEach((x) => add(kind, x.expiryDate)); else add(kind, date);
      if (!isDay(date) && !vault.some((x) => isDay(x.expiryDate))) missing[kind] = (missing[kind] || 0) + 1;
    });
    own.filter((x) => !DOC_KIND[norm(x.docType)]).forEach((x) => add(x.docType, x.expiryDate));
  });
  const rows = items.filter((i) => i.days_left <= within && (!str(a.document) || norm(i.document) === norm(a.document)) && (!str(a.company) || norm(i.company).includes(norm(a.company)))
    && (!str(a.name_or_badge) || norm(i.badge) === norm(a.name_or_badge) || norm(i.name).includes(norm(a.name_or_badge)))).sort((x, y) => x.days_left - y.days_left);
  return {
    result: {
      within_days: within, already_expired: rows.filter((r) => r.days_left < 0).length, expiring_soon: rows.filter((r) => r.days_left >= 0).length, by_document: count(rows, (r) => r.document),
      by_company: count(rows, (r) => r.company), shown: Math.min(rows.length, 60), items: rows.slice(0, 60), employees_without_an_expiry_date: missing,
    },
  };
}

const prevMonth = (m: string) => { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${pad(mo - 1)}`; };
const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

async function loadPay(d: AssistantData) {
  const [runs, master] = await Promise.all([d.fetchers.hr<SalaryRun>('hrSalaryRuns'), d.fetchers.hr<MasterDoc>('hrMasterSalary')]);
  return { runs, masters: master.filter((m): m is SavedMaster => (m as SavedMaster).kind === 'month') };
}
const availableMonths = (p: { runs: SalaryRun[]; masters: SavedMaster[] }) => ({ salary_sheets: [...new Set(p.runs.map((r) => r.month))].sort(), master_sheets: p.masters.map((m) => m.month).sort() });
const pickMonth = (a: any, p: { runs: SalaryRun[]; masters: SavedMaster[] }) => (isMonth(a.month) ? a.month : [...p.runs.map((r) => r.month), ...p.masters.map((m) => m.month)].sort().pop() || '');

async function payrollSummary(d: AssistantData, a: any): Promise<ToolOutcome> {
  const pay = await loadPay(d); const month = pickMonth(a, pay);
  const runs = pay.runs.filter((r) => r.month === month && (!str(a.company) || norm(r.company).includes(norm(a.company))));
  const master = pay.masters.find((m) => m.month === month);
  if (!runs.length && !master) return { result: { error: `No saved salary sheet for ${month || 'any month'}.`, available: availableMonths(pay) } };
  const lines = runs.flatMap((r) => r.lines);
  const sum = (ls: SalaryLine[], k: 'net' | 'otTotal' | 'absenceDeduction' | 'deductions') => r2(ls.reduce((s, l) => s + (Number(l[k]) || 0), 0));
  const byCo = new Map<string, { people: number; total: number }>();
  master?.lines.forEach((l) => { const k = l.company || 'No company'; const c = byCo.get(k) || { people: 0, total: 0 }; c.people++; c.total = r2(c.total + (Number(l.total) || 0)); byCo.set(k, c); });
  return {
    result: {
      month, currency: 'AED',
      ...(runs.length ? { salary_sheets: { employees: lines.length, net_total: sum(lines, 'net'), overtime_total: sum(lines, 'otTotal'), companies: runs.map((r) => ({ company: r.company, employees: r.lines.length, net: sum(r.lines, 'net'), overtime: sum(r.lines, 'otTotal'), absence_deduction: sum(r.lines, 'absenceDeduction'), other_deductions: sum(r.lines, 'deductions') })) } } : {}),
      ...(master ? { master_sheet: { people: master.lines.length, total_before_supplier_fees: r2(master.lines.reduce((s, l) => s + (Number(l.total) || 0), 0)), companies: Object.fromEntries(byCo) } } : {}),
    },
  };
}

async function payrollCheck(d: AssistantData, a: any): Promise<ToolOutcome> {
  const pay = await loadPay(d); const month = pickMonth(a, pay);
  const lines = pay.runs.filter((r) => r.month === month).flatMap((r) => r.lines);
  if (!lines.length) return { result: { error: `No saved company salary sheet for ${month || 'any month'}, so there is nothing to check.`, available: availableMonths(pay) } };
  const profiles = new Map((await d.fetchers.hr<HRProfile>('hrProfiles')).map((p) => [p.id, p]));
  const emp = new Map(d.employees.map((e) => [e.id, e]));
  const before = new Map(pay.runs.filter((r) => r.month === prevMonth(month)).flatMap((r) => r.lines).map((l) => [l.empId, l]));
  const who = (l: { empId: string; name: string }) => ({ badge: l.empId, name: l.name });
  const ids = lines.map((l) => l.empId);
  const pack = <T,>(rows: T[]) => ({ count: rows.length, people: rows.slice(0, 40) });
  const inSheet = new Set(ids);
  return {
    result: {
      month, currency: 'AED', employees_in_sheets: lines.length, checks: {
        paid_twice: pack([...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))].map((id) => ({ badge: id, name: lines.find((l) => l.empId === id)!.name, companies: lines.filter((l) => l.empId === id).map((l) => l.company) }))),
        not_in_employee_list: pack(lines.filter((l) => !emp.has(l.empId)).map(who)),
        resigned_or_terminated_but_paid: pack(lines.filter((l) => inactive(profiles.get(l.empId))).map((l) => ({ ...who(l), status: profiles.get(l.empId)!.status }))),
        active_employees_missing_from_sheets: pack(d.employees.filter((e) => !inactive(profiles.get(e.id)) && !inSheet.has(e.id)).map((e) => ({ badge: e.id, name: e.name, company: e.companyName || null }))),
        company_different_from_employee_record: pack(lines.filter((l) => emp.get(l.empId)?.companyName && norm(emp.get(l.empId)!.companyName) !== norm(l.company)).map((l) => ({ ...who(l), sheet: l.company, employee_record: emp.get(l.empId)!.companyName }))),
        zero_or_negative_net: pack(lines.filter((l) => !(Number(l.net) > 0)).map((l) => ({ ...who(l), net: l.net }))),
        no_basic_salary: pack(lines.filter((l) => !(Number(l.basic) > 0)).map(who)),
        net_changed_over_25_percent: before.size
          ? pack(lines.filter((l) => { const b = before.get(l.empId); return b && Number(b.net) > 0 && Math.abs(l.net - b.net) / b.net > 0.25; }).map((l) => ({ ...who(l), last_month: before.get(l.empId)!.net, this_month: l.net })))
          : `Not checked: no saved sheet for ${prevMonth(month)}.`,
        bank_transfer_details_missing: pack(lines.filter((l) => { const p = profiles.get(l.empId); return p?.paymentMode !== 'Cash' && (!p?.iban || !p?.personCode || !p?.bankRoutingCode); }).map(who)),
      },
    },
  };
}

async function employeeSalary(d: AssistantData, a: any): Promise<ToolOutcome> {
  const q = norm(a.name_or_badge);
  if (!q) return { result: { error: 'Say which employee (name or badge).' } };
  const exact = d.employees.filter((e) => norm(e.id) === q);
  const found = exact.length ? exact : d.employees.filter((e) => norm(e.name).includes(q));
  if (found.length !== 1) return { result: { error: found.length ? 'More than one employee matches. Ask which one.' : 'No employee matches.', matches: found.slice(0, 15).map((e) => ({ badge: e.id, name: e.name, company: e.companyName || null })) } };
  const pay = await loadPay(d);
  const rows = pay.runs.flatMap((r) => r.lines.filter((l) => l.empId === found[0].id).map((l) => ({
    month: r.month, company: r.company, basic: l.basic, allowances: l.allowances, days_worked: l.daysWorked, normal_ot_hours: l.normalOtHours, off_day_hours: l.offHours, overtime: l.otTotal,
    absent_days: l.absentDays, absence_deduction: l.absenceDeduction, other_deductions: l.deductions, gross: l.gross, net: l.net, remarks: l.remarks || null,
  }))).filter((r) => !isMonth(a.month) || r.month === a.month).sort((x, y) => y.month.localeCompare(x.month));
  return { result: { badge: found[0].id, name: found[0].name, currency: 'AED', salary_records: rows.slice(0, 6), ...(rows.length ? {} : { note: 'No saved salary line for this employee.', available: availableMonths(pay) }) } };
}

// ─── Entry point ────────────────────────────────────────────
export async function runAssistantTool(name: string, args: any, d: AssistantData): Promise<ToolOutcome> {
  if (!PORTAL_TOOLS[d.role]?.includes(name)) return { result: { error: 'This information is not available in this portal.' } };
  const a = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'find_pools': return findPools(d, a);
    case 'pool_details': return poolDetails(d, a);
    case 'production_summary': return productionSummary(d, a);
    case 'list_defects': return listDefects(d, a);
    case 'rejection_report': return rejectionReport(d, a);
    case 'defect_types': {
      const id = matchStage(a.stage);
      return { result: id ? { stage: stageName(id), defect_types: defectTypesFor(id) } : { error: `No stage called "${a.stage}".`, stages: STAGES.map((s) => s.name) } };
    }
    case 'propose_actions': return proposeActions(d, a);
    case 'find_employees': return findEmployees(d, a);
    case 'attendance': return attendance(d, a);
    case 'document_expiry': return documentExpiry(d, a);
    case 'payroll_summary': return payrollSummary(d, a);
    case 'payroll_check': return payrollCheck(d, a);
    case 'employee_salary': return employeeSalary(d, a);
    default: return { result: { error: `Unknown tool ${name}` } };
  }
}

/** Is this proposed action still true right now? Checked again at the moment of approval. */
export function stillValid(x: AssistantAction, pools: Pool[], defects: QCDefect[]): string | null {
  if (x.type === 'release_defect') { const f = defects.find((q) => q.id === x.defectId); return f && isOpenDefect(f) ? null : 'defect is already closed'; }
  const p = pools.find((q) => q.id === x.poolId);
  if (!p) return 'pool no longer exists';
  if (x.type === 'approve' || x.type === 'reject') return pendingStages(p).includes(x.stageId) ? null : `no longer waiting for QC at ${x.stageName}`;
  if (x.type === 'hold') return p.isOnHold ? 'already on hold' : null;
  if (x.type === 'release_hold') return p.isOnHold ? null : 'not on hold any more';
  if (x.type === 'skip_stage' || x.type === 'carry_on_site') return currentStages(p).includes(x.stageId) && !['APPROVED', 'SKIPPED', 'CARRIED_ON_SITE'].includes(p.stageHistory[x.stageId]?.status) ? null : `no longer at ${x.stageName}`;
  return null;
}
