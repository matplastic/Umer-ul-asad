import type {
  Pool, PlannedPool, ProjectSummary, StageHistory, Material, MaterialRequest, MaterialReturn,
  Supplier, PurchaseOrder, IncomingMaterial,
} from '../types';
import { STAGES, getDualGroupForIndex, getDualGroupForStage, isStageClosed } from '../data/mockData';
import { projectKey, poolKey } from './projectRows';
import { addDaysToDate, localDateStr, localDayOf } from './localDate';
import { buildAllLedgers, weekStartOf } from './stockMovements';
import { normName } from './suppliers';
import { poProgress } from './procurement';

// The numbers behind Reports > Charts. Every function here only reads records
// and returns one ReportDoc, which the screen, the Excel file and the PDF all
// use, so the three can never show different figures.

export type Cell = string | number | null;
/** 'date' cells hold yyyy-mm-dd and 'time' cells an ISO timestamp. */
export type ColumnKind = 'text' | 'number' | 'date' | 'time';
export interface ReportColumn { header: string; kind?: ColumnKind }
export interface ReportTable { title: string; columns: ReportColumn[]; rows: Cell[][] }
export interface ReportDoc {
  title: string;
  /** The main finding, in one sentence. */
  headline: string;
  /** The choices made on screen, repeated in the downloads. */
  filters: [string, string][];
  summary: { label: string; value: string }[];
  /** What is counted and what is missing. */
  notes: string[];
  tables: ReportTable[];
}

const DAY_MS = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const round1 = (n: number) => Math.round(n * 10) / 10;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const count = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : 'None yet');
const dayGap = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const average = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** 2026-12-24 as 24 Dec 2026. */
export function prettyDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : day;
}

export function cellText(value: Cell, kind: ColumnKind = 'text'): string {
  if (value === null || value === '') return '';
  if (kind === 'date') return prettyDay(String(value));
  if (kind === 'time') {
    const d = new Date(String(value));
    return `${prettyDay(localDateStr(d))}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return typeof value === 'number' ? value.toLocaleString('en-US') : value;
}

const isFinished = (p: Pool) => !!p.isDelivered || p.currentStageIndex >= STAGES.length;

/** Each pool number once, as in the Projects list; the record furthest along wins. */
function uniquePools(pools: Pool[]): Pool[] {
  const map = new Map<string, Pool>();
  const rank = (p: Pool) => (p.isDelivered ? 1000 : p.currentStageIndex);
  pools.forEach(p => {
    const seen = map.get(poolKey(p));
    if (!seen || rank(p) > rank(seen)) map.set(poolKey(p), p);
  });
  return Array.from(map.values());
}

/** Project choices for a filter: one per project, whatever the capitals or spaces. */
export function projectOptions(items: { projectName: string }[]): { value: string; label: string }[] {
  const map = new Map<string, string>();
  items.forEach(i => { const k = projectKey(i.projectName); if (k && !map.has(k)) map.set(k, i.projectName.trim()); });
  return Array.from(map, ([value, label]) => ({ value, label })).sort((a, b) => byText(a.label, b.label));
}

/** Where a pool is now. In a group of stages done side by side, only the ones still open. */
function currentStage(p: Pool): string {
  if (p.isDelivered) return 'Delivered';
  if (p.currentStageIndex >= STAGES.length) return 'Finished';
  const group = getDualGroupForIndex(p.currentStageIndex);
  const here = group ? STAGES.filter(s => group.includes(s.id)) : [STAGES[p.currentStageIndex]];
  const open = here.filter(s => !isStageClosed(p.stageHistory?.[s.id]?.status));
  return (open.length ? open : here).map(s => s.name).join(', ');
}

export interface DayRange { from: string; to: string }
const rangeText = (r: DayRange) => (r.from <= '1900-01-01' ? `All dates up to ${prettyDay(r.to)}` : `${prettyDay(r.from)} to ${prettyDay(r.to)}`);
const inRange = (day: string, r: DayRange) => !!day && day >= r.from && day <= r.to;

// ── 1. Pools delivered on time ───────────────────────────────────────────────

export type DeliveryStatus = 'On time' | 'Late' | 'No planned date' | 'Late, not sent yet';
export interface OnTimeBar { label: string; onTime: number; late: number; noDate: number }

export function onTimeReport(input: {
  pools: Pool[]; range: DayRange; project: string; projectLabel: string;
  by: 'week' | 'month'; status: DeliveryStatus | 'all'; today?: string;
}): { doc: ReportDoc; bars: OnTimeBar[] } {
  const { range, by } = input;
  const today = input.today || localDateStr();
  const pools = uniquePools(input.pools).filter(p => !input.project || projectKey(p.projectName) === input.project);

  const items = pools.flatMap(p => {
    const planned = localDayOf(p.scheduledDeliveryDate);
    if (p.isDelivered) {
      const sent = localDayOf(p.deliveredAt);
      if (!inRange(sent, range)) return [];
      const status: DeliveryStatus = !planned ? 'No planned date' : sent <= planned ? 'On time' : 'Late';
      return [{ p, planned, sent, status, days: planned ? dayGap(planned, sent) : null }];
    }
    if (planned && planned < today && inRange(planned, range)) {
      return [{ p, planned, sent: '', status: 'Late, not sent yet' as DeliveryStatus, days: dayGap(planned, today) }];
    }
    return [];
  });
  const sentItems = items.filter(i => i.sent);
  const tally = (list: typeof items) => ({
    onTime: list.filter(i => i.status === 'On time').length,
    late: list.filter(i => i.status === 'Late').length,
    noDate: list.filter(i => i.status === 'No planned date').length,
    waiting: list.filter(i => i.status === 'Late, not sent yet').length,
  });

  // One bar for every week or month, so a period with no deliveries shows as empty.
  const keyOf = (day: string) => (by === 'month' ? day.slice(0, 7) : weekStartOf(day));
  const first = sentItems.map(i => i.sent).sort()[0];
  const bars: (OnTimeBar & { name: string })[] = [];
  if (first) {
    const start = range.from > '1900-01-01' ? range.from : first;
    const end = keyOf(range.to);
    let key = keyOf(start);
    while (key <= end) {
      const t = tally(sentItems.filter(i => keyOf(i.sent) === key));
      const [y, m, d] = key.split('-').map(Number);
      bars.push({
        label: by === 'month' ? `${MONTHS[m - 1]} ${String(y).slice(2)}` : `${d} ${MONTHS[m - 1]}`,
        name: by === 'month' ? `${MONTHS[m - 1]} ${y}` : `Week of ${prettyDay(key)}`,
        onTime: t.onTime, late: t.late, noDate: t.noDate,
      });
      key = by === 'month' ? keyOf(addDaysToDate(`${key}-01`, 32)) : addDaysToDate(key, 7);
    }
  }

  const all = tally(items);
  const judged = all.onTime + all.late;
  const lateDays = average(items.filter(i => i.status === 'Late').map(i => i.days!));
  const groups = projectOptions(items.map(i => i.p)).map(o => ({ o, t: tally(items.filter(i => projectKey(i.p.projectName) === o.value)) }));
  const listed = items
    .filter(i => input.status === 'all' || i.status === input.status)
    .sort((a, b) => (b.sent || b.planned).localeCompare(a.sent || a.planned) || byText(a.p.poolNo, b.p.poolNo));
  const missingDay = pools.filter(p => p.isDelivered && !localDayOf(p.deliveredAt)).length;

  return {
    bars,
    doc: {
      title: 'Pools delivered on time',
      headline: judged > 0
        ? `${all.onTime} of ${count(judged, 'pool')} with a planned date went out on time.`
        : 'No delivered pool in these dates had a planned delivery date.',
      filters: [
        ['Dates', rangeText(range)], ['Project', input.projectLabel],
        ['Bars', by === 'month' ? 'One per month' : 'One per week'],
        ['Pools listed', input.status === 'all' ? 'All' : input.status],
      ],
      summary: [
        { label: 'Delivered on time', value: percent(all.onTime, judged) },
        { label: 'Delivered late', value: String(all.late) },
        { label: 'Average days late', value: lateDays === null ? 'None' : String(round1(lateDays)) },
        { label: 'Late and not sent yet', value: String(all.waiting) },
      ],
      notes: [
        'The app keeps only the latest planned date. If a date was moved, the pool is compared with the new date, so it can count as on time.',
        ...(all.noDate ? [`${count(all.noDate, 'delivered pool')} had no planned date and ${all.noDate === 1 ? 'is' : 'are'} left out of the percentage.`] : []),
        ...(missingDay ? [`${count(missingDay, 'delivered pool')} ${missingDay === 1 ? 'has' : 'have'} no saved delivery day and cannot be shown.`] : []),
      ],
      tables: [
        {
          title: 'Pools',
          columns: [{ header: 'Pool' }, { header: 'Project' }, { header: 'Type' }, { header: 'Planned date', kind: 'date' }, { header: 'Delivered', kind: 'date' }, { header: 'Result' }, { header: 'Days late', kind: 'number' }],
          rows: listed.map(i => [i.p.poolNo, i.p.projectName, i.p.poolType || '', i.planned || null, i.sent || null, i.status, i.days === null ? null : Math.max(0, i.days)]),
        },
        {
          title: by === 'month' ? 'By month' : 'By week',
          columns: [{ header: by === 'month' ? 'Month' : 'Week' }, { header: 'On time', kind: 'number' }, { header: 'Late', kind: 'number' }, { header: 'No planned date', kind: 'number' }, { header: 'On time %' }],
          rows: bars.map(b => [b.name, b.onTime, b.late, b.noDate, b.onTime + b.late ? percent(b.onTime, b.onTime + b.late) : '']),
        },
        {
          title: 'By project',
          columns: [{ header: 'Project' }, { header: 'On time', kind: 'number' }, { header: 'Late', kind: 'number' }, { header: 'No planned date', kind: 'number' }, { header: 'Late, not sent yet', kind: 'number' }, { header: 'On time %' }],
          rows: groups.map(({ o, t }) => [o.label, t.onTime, t.late, t.noDate, t.waiting, t.onTime + t.late ? percent(t.onTime, t.onTime + t.late) : '']),
        },
      ],
    },
  };
}

// ── 2. When each project will finish ─────────────────────────────────────────

export interface FinishRow { project: string; left: number; finish: string | null; planned: string | null; gap: number | null }

export const gapText = (gap: number) => (gap > 0 ? `${count(gap, 'day')} late` : gap < 0 ? `${count(-gap, 'day')} early` : 'On the planned day');

export function finishReport(input: {
  pools: Pool[]; plannedPools: PlannedPool[]; projects: ProjectSummary[];
  project: string; projectLabel: string; weeks: number; today?: string;
}): { doc: ReportDoc; chart: FinishRow[] } {
  const today = input.today || localDateStr();
  const only = (x: { projectName: string }) => !input.project || projectKey(x.projectName) === input.project;
  const pools = uniquePools(input.pools).filter(only);
  const live = new Set(pools.map(poolKey));
  const plans = Array.from(new Map(
    input.plannedPools.filter(p => only(p) && p.status === 'PLANNED' && !live.has(poolKey(p))).map(p => [poolKey(p), p]),
  ).values());

  const rows = projectOptions([...pools, ...plans]).map(({ value, label }) => {
    const mine = pools.filter(p => projectKey(p.projectName) === value);
    const waiting = plans.filter(p => projectKey(p.projectName) === value).length;
    const open = mine.filter(p => !isFinished(p));
    const left = open.length + waiting;
    // A project that started inside the period is measured from its first pool.
    const firstDay = mine.map(p => localDayOf(p.createdAt)).filter(Boolean).sort()[0] || today;
    const weeks = Math.min(input.weeks, Math.max(1, (dayGap(firstDay, today) + 1) / 7));
    const from = addDaysToDate(today, -input.weeks * 7 + 1);
    const recent = mine.filter(p => {
      const day = isFinished(p) ? localDayOf(p.completedAt || p.deliveredAt) : '';
      return day >= from && day <= today && !!day;
    }).length;
    const perWeek = recent / weeks;
    const finish = left > 0 && perWeek > 0 ? addDaysToDate(today, Math.ceil((left / perWeek) * 7)) : null;
    const dates = open.map(p => localDayOf(p.scheduledDeliveryDate)).filter(Boolean).sort();
    const planned = dates[dates.length - 1] || null;
    const noDate = left - dates.length;
    const contract = input.projects.find(s => projectKey(s.projectName) === value)?.contractPools || null;
    return {
      project: label, total: mine.length + waiting, finished: mine.length - open.length, left, waiting, perWeek, finish, planned,
      // Early or late only when every pool left has a date: the finish covers all of them.
      gap: finish && planned && noDate === 0 ? dayGap(planned, finish) : null, contract, noDate,
    };
  }).filter(r => r.left > 0)
    .sort((a, b) => (b.gap ?? -99999) - (a.gap ?? -99999) || (b.finish || '').localeCompare(a.finish || '') || byText(a.project, b.project));

  const late = rows.filter(r => r.gap !== null && r.gap > 0);
  const unknown = rows.filter(r => !r.finish).length;
  const onHold = pools.filter(p => !isFinished(p) && p.isOnHold).length;
  const result = (r: typeof rows[number]) => (!r.finish ? 'No pool finished lately' : r.gap === null ? 'Pools without a date' : gapText(r.gap));
  const openPools = [
    ...pools.filter(p => !isFinished(p)).map((p): Cell[] => [p.poolNo, p.projectName, p.poolType || '', currentStage(p), localDayOf(p.scheduledDeliveryDate) || null, p.isOnHold ? 'Yes' : '']),
    ...plans.map((p): Cell[] => [p.poolNo, p.projectName, p.poolType || '', 'Not sent to factory yet', null, '']),
  ].sort((a, b) => byText(String(a[1]), String(b[1])) || byText(String(a[0]), String(b[0])));

  return {
    chart: rows.filter(r => r.finish).map(({ project, left, finish, planned, gap }) => ({ project, left, finish, planned, gap })),
    doc: {
      title: 'When each project will finish',
      headline: rows.length === 0 ? 'No project has pools left to make.'
        : late.length ? `${late[0].project} is heading for ${count(late[0].gap!, 'day')} after its planned date.`
          : rows.some(r => r.gap !== null) ? 'Every project with all its dates filled in is heading to finish in time.'
            : 'No project has a date on every pool left, so none can be called early or late.',
      filters: [['Project', input.projectLabel], ['Speed measured over', `Last ${input.weeks} weeks`]],
      summary: [
        { label: 'Projects not finished', value: String(rows.length) },
        { label: 'Heading to be late', value: String(late.length) },
        { label: 'Pools left to make', value: rows.reduce((t, r) => t + r.left, 0).toLocaleString('en-US') },
        { label: 'Projects with dates missing', value: String(rows.filter(r => r.noDate > 0).length) },
      ],
      notes: [
        'This is an estimate: pools left, divided by the pools finished each week lately. It does not know about holidays or a change of plan.',
        'The planned date is the latest delivery date set on the pools left to make. A project is called early or late only when every pool left has a date.',
        'A pool gets its date in the Delivery Planner after it is sent to the factory, so projects with pools still in Planning always have dates missing.',
        ...(unknown ? [`${count(unknown, 'project')} finished no pools in these weeks and cannot be estimated.`] : []),
        ...(onHold ? [`${count(onHold, 'pool')} on hold ${onHold === 1 ? 'is' : 'are'} counted as still to make.`] : []),
        ...(rows.some(r => r.contract) ? ['Where the contract is larger than the pools entered so far, only the entered pools are used in the estimate.'] : []),
      ],
      tables: [
        {
          title: 'Projects',
          columns: [{ header: 'Project' }, { header: 'Pools', kind: 'number' }, { header: 'Finished', kind: 'number' }, { header: 'Left to make', kind: 'number' }, { header: 'Finished per week', kind: 'number' }, { header: 'Expected finish', kind: 'date' }, { header: 'Planned date', kind: 'date' }, { header: 'Result' }, { header: 'Left with no date', kind: 'number' }, { header: 'Contract', kind: 'number' }],
          rows: rows.map(r => [r.project, r.total, r.finished, r.left, round1(r.perWeek), r.finish, r.planned, result(r), r.noDate, r.contract]),
        },
        {
          title: 'Pools left to make',
          columns: [{ header: 'Pool' }, { header: 'Project' }, { header: 'Type' }, { header: 'Stage now' }, { header: 'Planned date', kind: 'date' }, { header: 'On hold' }],
          rows: openPools,
        },
      ],
    },
  };
}

// ── 3. Where the time goes in each stage ─────────────────────────────────────

export interface StageTimeBar { stage: string; work: number; team: number; quality: number }

const hoursBetween = (from?: string | null, to?: string | null): number | null => {
  if (!from || !to) return null;
  const h = (Date.parse(to) - Date.parse(from)) / 3600000;
  return Number.isFinite(h) && h >= 0 ? h : null;
};

/** When a pool became free for a stage: the last Quality pass of the stage (or group) before it. */
function readySince(p: Pool, stageIndex: number): string | null {
  const stage = STAGES[stageIndex];
  const start = STAGES.findIndex(s => s.id === (getDualGroupForStage(stage.id)?.[0] || stage.id));
  if (start === 0) return p.createdAt || null;
  const before = getDualGroupForStage(STAGES[start - 1].id) || [STAGES[start - 1].id];
  const passed = before.map(id => p.stageHistory?.[id]?.inspectionTime || '');
  return passed.every(Boolean) ? passed.sort((a, b) => Date.parse(a) - Date.parse(b))[passed.length - 1] : null;
}

export function stageTimeReport(input: {
  pools: Pool[]; range: DayRange; project: string; projectLabel: string; stage: string;
}): { doc: ReportDoc; bars: StageTimeBar[] } {
  let skipped = 0;
  const items = uniquePools(input.pools)
    .filter(p => !input.project || projectKey(p.projectName) === input.project)
    .flatMap(p => STAGES.flatMap((stage, index) => {
      if (input.stage && stage.id !== input.stage) return [];
      const h = p.stageHistory?.[stage.id] as StageHistory | undefined;
      if (h?.status !== 'APPROVED') return [];
      if (!inRange(localDayOf(h.inspectionTime || h.endTime), input.range)) return [];
      const quality = hoursBetween(h.endTime, h.inspectionTime);
      const clock = hoursBetween(h.startTime, h.endTime);
      // Stages closed in one go when a pool was marked delivered have no real times.
      if (quality === null || clock === null || (p.deliveredAt && h.inspectionTime === p.deliveredAt)) { skipped++; return []; }
      const minutes = num(h.durationMinutes);
      const rejections = num(h.rejectionCount);
      // Rework restarts the clock, so the first wait for a team is no longer known.
      const team = rejections > 0 ? null : hoursBetween(readySince(p, index), h.startTime);
      return [{ p, stage, h, work: minutes > 0 ? minutes / 60 : clock, quality, team, rejections }];
    }));

  const summarise = (list: typeof items) => {
    const work = average(list.map(i => i.work)) || 0;
    const quality = average(list.map(i => i.quality)) || 0;
    const team = average(list.flatMap(i => (i.team === null ? [] : [i.team])));
    // The total is the sum of the rounded parts, so it agrees with the figures beside it.
    const parts = { work: round1(work), quality: round1(quality), team: team === null ? null : round1(team) };
    return { ...parts, total: round1(parts.work + parts.quality + (parts.team || 0)) };
  };
  const stages = STAGES.map(s => ({ s, list: items.filter(i => i.stage.id === s.id) }))
    .filter(x => x.list.length)
    .map(x => ({ stage: x.s.name, passes: x.list.length, ...summarise(x.list) }));
  const teams = new Map<string, typeof items>();
  items.forEach(i => {
    const key = `${i.stage.name}||${i.h.teamName || 'Team not saved'}`;
    teams.set(key, [...(teams.get(key) || []), i]);
  });
  const longest = [...stages].sort((a, b) => (b.team || 0) + b.quality - (a.team || 0) - a.quality)[0];
  const all = summarise(items);
  const waitShare = all.total > 0 ? percent((all.team || 0) + all.quality, all.total) : 'None yet';
  const hours = (n: number | null) => (n === null ? 'Not known' : `${n.toLocaleString('en-US')} h`);

  return {
    bars: stages.map(s => ({ stage: s.stage, work: s.work, team: s.team || 0, quality: s.quality })),
    doc: {
      title: 'Where the time goes in each stage',
      headline: longest ? `Pools wait longest at ${longest.stage}: ${hours(round1((longest.team || 0) + longest.quality))} on average.` : 'No stage was passed by Quality in these dates.',
      filters: [
        ['Dates passed by Quality', rangeText(input.range)], ['Project', input.projectLabel],
        ['Stage', STAGES.find(s => s.id === input.stage)?.name || 'All stages'],
      ],
      summary: [
        { label: 'Average work time', value: hours(items.length ? all.work : null) },
        { label: 'Average wait for a team', value: hours(items.length ? all.team : null) },
        { label: 'Average wait for Quality', value: hours(items.length ? all.quality : null) },
        { label: 'Share spent waiting', value: waitShare },
      ],
      notes: [
        'Hours run day and night, so nights and days off are included.',
        'After a rejection the app restarts the clock, so only the last attempt is counted and the wait for a team is left blank.',
        'Skimmer Fitting and Skimmer Test are ticked off as done without a timer, so their work time is only a token minute.',
        ...(skipped ? [`${count(skipped, 'stage record')} without full times ${skipped === 1 ? 'is' : 'are'} left out.`] : []),
      ],
      tables: [
        {
          title: 'By stage',
          columns: [{ header: 'Stage' }, { header: 'Pools passed', kind: 'number' }, { header: 'Work (h)', kind: 'number' }, { header: 'Wait for a team (h)', kind: 'number' }, { header: 'Wait for Quality (h)', kind: 'number' }, { header: 'Total (h)', kind: 'number' }],
          rows: stages.map(s => [s.stage, s.passes, s.work, s.team, s.quality, s.total]),
        },
        {
          title: 'By team',
          columns: [{ header: 'Stage' }, { header: 'Team' }, { header: 'Pools passed', kind: 'number' }, { header: 'Average work (h)', kind: 'number' }, { header: 'Times rejected', kind: 'number' }],
          rows: Array.from(teams, ([key, list]): Cell[] => [...key.split('||'), list.length, summarise(list).work, list.reduce((t, i) => t + i.rejections, 0)]),
        },
        {
          title: 'Pools',
          columns: [{ header: 'Pool' }, { header: 'Project' }, { header: 'Stage' }, { header: 'Team' }, { header: 'Started', kind: 'time' }, { header: 'Work finished', kind: 'time' }, { header: 'Passed by Quality', kind: 'time' }, { header: 'Work (h)', kind: 'number' }, { header: 'Wait for a team (h)', kind: 'number' }, { header: 'Wait for Quality (h)', kind: 'number' }, { header: 'Times rejected', kind: 'number' }],
          rows: [...items]
            .sort((a, b) => String(b.h.inspectionTime).localeCompare(String(a.h.inspectionTime)))
            .map(i => [i.p.poolNo, i.p.projectName, i.stage.name, i.h.teamName || '', i.h.startTime || null, i.h.endTime || null, i.h.inspectionTime || null, round1(i.work), i.team === null ? null : round1(i.team), round1(i.quality), i.rejections]),
        },
      ],
    },
  };
}

// ── 4. How many days the stock will last ─────────────────────────────────────

export type StockStatus = 'Out of stock' | 'Order now' | 'Already ordered' | 'Below reorder level' | 'Supplier days missing' | 'Enough' | 'Not used lately';
export const STOCK_STATUSES: StockStatus[] = ['Out of stock', 'Order now', 'Already ordered', 'Below reorder level', 'Supplier days missing', 'Enough', 'Not used lately'];
export interface StockBar { material: string; days: number; supplierDays: number | null; status: StockStatus }
export interface StockData {
  materials: Material[]; requests: MaterialRequest[]; returns: MaterialReturn[];
  suppliers: Supplier[]; orders: PurchaseOrder[]; incoming: IncomingMaterial[];
}

export const STOCK_GROUPS: Record<string, string> = { mep: 'MEP', civil: 'Civil', other: 'Other' };

export function stockReport(input: StockData & {
  days: number; group: string; status: StockStatus | 'all'; today?: string;
}): { doc: ReportDoc; bars: StockBar[] } {
  const today = input.today || localDateStr();
  const outs = buildAllLedgers(input.materials, input.requests, [], [])
    .map(l => ({ id: l.material.id, moves: l.movements.map(m => ({ day: localDayOf(m.at), qty: -m.qty })) }));
  // If Store has recorded issues for less than the period, measure over what there is.
  const firstIssue = outs.flatMap(o => o.moves.map(m => m.day)).filter(Boolean).sort()[0];
  const span = firstIssue ? Math.min(input.days, Math.max(1, dayGap(firstIssue, today) + 1)) : input.days;
  const from = addDaysToDate(today, -span + 1);
  const recent = (day: string) => day >= from && day <= today;

  const used = new Map(outs.map(o => [o.id, o.moves.filter(m => recent(m.day)).reduce((t, m) => t + m.qty, 0)]));
  input.returns.forEach(r => { if (recent(localDayOf(r.date))) used.set(r.materialId, (used.get(r.materialId) || 0) - num(r.qty)); });
  const lead = new Map(input.suppliers.map(s => [normName(s.name), num(s.leadTimeDays)]));
  const onOrder = new Map<string, number>();
  input.orders.filter(po => po.status === 'approved').forEach(po => poProgress(po, input.incoming).lines.forEach(l => {
    if (l.remaining > 0) onOrder.set(l.line.materialId, (onOrder.get(l.line.materialId) || 0) + l.remaining);
  }));

  const rows = input.materials
    .filter(m => !input.group || (m.inventoryGroup || 'other') === input.group)
    .map(m => {
      const stock = Math.max(0, num(m.currentStock));
      const total = Math.max(0, used.get(m.id) || 0);
      const perDay = total / span;
      const supplierDays = lead.get(normName(m.supplierName)) || null;
      const ordered = onOrder.get(m.id) || 0;
      const days = perDay > 0 ? stock / perDay : null;
      const belowLevel = num(m.reorderLevel) > 0 && stock <= num(m.reorderLevel);
      const short = days !== null && supplierDays !== null && days <= supplierDays;
      const status: StockStatus = days === null ? 'Not used lately'
        : stock <= 0 ? 'Out of stock'
          : short ? ((stock + ordered) / perDay > supplierDays! && ordered > 0 ? 'Already ordered' : 'Order now')
            : belowLevel ? 'Below reorder level'
              : supplierDays === null ? 'Supplier days missing' : 'Enough';
      return { m, stock, total, perDay, supplierDays, ordered, days, status };
    })
    .sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity) || byText(a.m.name, b.m.name));

  const has = (s: StockStatus) => rows.filter(r => r.status === s).length;
  const usedRows = rows.filter(r => r.days !== null);
  const order = has('Order now');
  const out = has('Out of stock');
  const noLead = usedRows.filter(r => r.supplierDays === null).length;
  const listed = rows.filter(r => input.status === 'all' || r.status === input.status);

  return {
    bars: listed.filter(r => r.days !== null).slice(0, 12).map(r => ({ material: r.m.name, days: Math.floor(r.days!), supplierDays: r.supplierDays, status: r.status })),
    doc: {
      title: 'How many days the stock will last',
      headline: usedRows.length === 0 ? 'Store has not recorded any material going out in this period.'
        : out + order > 0 ? `${count(out + order, 'material')} ${out + order === 1 ? 'is' : 'are'} out of stock or must be ordered now.`
          : 'No material is known to run out before a new order could arrive.',
      filters: [
        ['Use measured over', span < input.days ? `Last ${count(span, 'day')} (all that is recorded)` : `Last ${input.days} days`],
        ['Materials', STOCK_GROUPS[input.group] || 'All groups'], ['Status', input.status === 'all' ? 'All' : input.status],
      ],
      summary: [
        { label: 'Out of stock', value: String(out) },
        { label: 'Order now', value: String(order) },
        { label: 'Already ordered', value: String(has('Already ordered')) },
        { label: 'Supplier days missing', value: String(noLead) },
      ],
      notes: [
        'Days left is the stock in Store divided by the average that left Store each day, less what was returned.',
        'Order now means the stock runs out before the supplier can deliver, using the delivery days saved on the supplier.',
        ...(noLead ? [`${count(noLead, 'material')} in use ${noLead === 1 ? 'has' : 'have'} no supplier delivery days, so the app cannot say when to order. Fill in Lead time (days) in Store, Suppliers, and check the supplier name on the material.`] : []),
      ],
      tables: [{
        title: 'Materials',
        columns: [{ header: 'Material' }, { header: 'Group' }, { header: 'Unit' }, { header: 'In stock', kind: 'number' }, { header: 'Used in period', kind: 'number' }, { header: 'Used per day', kind: 'number' }, { header: 'Days left', kind: 'number' }, { header: 'Supplier needs (days)', kind: 'number' }, { header: 'On order', kind: 'number' }, { header: 'Status' }, { header: 'Supplier' }],
        rows: listed.map(r => [
          r.m.name, STOCK_GROUPS[r.m.inventoryGroup || 'other'], r.m.unit, round1(r.stock), round1(r.total), Math.round(r.perDay * 100) / 100,
          r.days === null ? null : Math.floor(r.days), r.supplierDays, r.ordered ? round1(r.ordered) : null, r.status, r.m.supplierName || '',
        ]),
      }],
    },
  };
}
