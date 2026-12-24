// Leave Tracker: white collar, factory white collar and blue collar leave in one place.
//  • drop the signed leave request form → it is read, matched to the employee and saved
//  • the same leave sheet as the office Excel (or the factory one), for one employee or a whole list
//  • the one-page "Leave Details" PDF for any leave
// Leaves are the same records as HR > Leave, so attendance and payroll see them too.
import React, { useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, FileText, FileUp, Loader2, Pencil, Plus, Trash2, TriangleAlert, Undo2, Upload } from 'lucide-react';
import { Employee } from '../../types';
import { fmtD, HRFile, HRHoliday, HRProfile, LeaveLite, logAudit, newId, todayStr, useHRCollection } from '../../lib/hrStore';
import { deleteHRFile, HR_FILE_ACCEPT, uploadHRFile } from '../../lib/hrFiles';
import { holidayDateSet } from '../../lib/leaveBalance';
import {
  buildTrackerRow, Collar, COLLAR_LABEL, collarOf, decideForm, DEFAULT_DAYS_PER_MONTH, draftProblem, FORM_TYPES, formTypeOf, isIsoDate, leaveFromDraft, LeaveDraft,
  MIN_SERVICE_MONTHS, TrackerLine, TrackerRow, workingDays,
} from '../../lib/leaveTracker';
import { downloadLeaveList, downloadLeaveOverview, downloadLeavePdf, downloadLeaveSheet, ImportedPerson, newImportedLeaves, readLeaveWorkbook } from '../../lib/leaveSheet';
import { PageTabs } from '../ui/PageTabs';
import { Pager, usePager } from '../ui/Pager';
import { EmployeeSearchSelect } from './EmployeeSearchSelect';
import { LeaveOverview } from './LeaveOverview';
import { readLeaveForms } from './leaveFormReader';
import { Badge, btnGhost, btnPrimary, Empty, Field, hrToast, inputCls, Modal, runSave, SearchBox, useConfirm } from './hrUi';

interface Props {
  employees: Employee[];
  leaves: LeaveLite[];
  saveLeaves: (list: LeaveLite[]) => Promise<boolean>;
  user?: string;
  /** HR Administration sees names and badges only, so employee details are not shown or changed there. */
  canEditEmployees: boolean;
}

/** One uploaded form, from "reading" to "saved". */
interface FormCard {
  id: string; fileName: string; file: File;
  state: 'reading' | 'check' | 'saved' | 'duplicate' | 'error';
  message?: string; problems?: string[]; draft?: LeaveDraft; updates?: LeaveLite;
  leaveId?: string; employeeId?: string; previous?: LeaveLite;
}

const recordWord = (n: number) => `${n} leave record${n === 1 ? '' : 's'}`;
/** The days taken without single leaves behind them, once this Excel is brought in. */
function takenBeforeAfter(p: ImportedPerson, old: Pick<HRProfile, 'leaveTakenBefore'> | undefined, inErp: number, fresh: LeaveLite[]): number | undefined {
  const now = old?.leaveTakenBefore;
  // A list of totals: only what the ERP does not have yet, and never a second time.
  if (p.takenTotal !== undefined) return now ?? Math.max(0, Math.round((p.takenTotal - inErp) * 100) / 100);
  // Single leaves take the place of the days that were only known as a total.
  const days = fresh.reduce((n, l) => n + (l.leaveType === 'Annual' ? l.chargedDays || 0 : 0), 0);
  return now ? Math.max(0, Math.round((now - days) * 100) / 100) : now;
}
const dayWord = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const period = (l: LeaveLite) => (l.fromDate === l.toDate ? fmtD(l.fromDate) : `${fmtD(l.fromDate)} to ${fmtD(l.toDate)}`);
const balanceTone = (n: number | null) => (n === null ? 'text-slate-400' : n < 0 ? 'text-rose-700' : 'text-slate-900');
const th = 'px-3 py-2.5 text-left text-xs font-semibold text-slate-600 whitespace-nowrap';
const td = 'px-3 py-2.5 whitespace-nowrap';
const iconBtn = 'p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30';

/** Stores the scan, but does not hold up the leave for longer than 20 seconds. */
function storeScan(file: File, employeeId: string, leaveId: string, user?: string): Promise<HRFile> {
  const upload = uploadHRFile(file, employeeId, leaveId, user);
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => { late = true; reject(new Error('The upload took too long.')); }, 20000);
    upload.then(f => { clearTimeout(timer); if (late) void deleteHRFile(f); else resolve(f); }, e => { clearTimeout(timer); reject(e); });
  });
}

export const LeaveTracker: React.FC<Props> = ({ employees, leaves, saveLeaves, user, canEditEmployees }) => {
  const profC = useHRCollection<HRProfile>('hrProfiles');
  const holC = useHRCollection<HRHoliday>('hrHolidays');
  const { ask, node: confirmNode } = useConfirm();
  // All employees together is for HR Executive only.
  const [view, setView] = useState<Collar | 'All'>(canEditEmployees ? 'All' : 'White');
  const collar: Collar = view === 'All' ? 'White' : view;
  const showList = (c: Collar) => setView(v => (v === 'All' ? v : c));
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [cards, setCards] = useState<FormCard[]>([]);
  const [editing, setEditing] = useState<{ title: string; draft: LeaveDraft; old?: LeaveLite; card?: FormCard } | null>(null);
  const [imported, setImported] = useState<ImportedPerson[] | null>(null);
  const [drag, setDrag] = useState(false);
  const [busyFile, setBusyFile] = useState(false);
  const formInput = useRef<HTMLInputElement>(null);
  const excelInput = useRef<HTMLInputElement>(null);

  const profiles = useMemo(() => new Map(profC.items.map(p => [p.id, p])), [profC.items]);
  const holidays = useMemo(() => holidayDateSet(holC.items), [holC.items]);
  const today = todayStr();

  // Forms are read for some seconds; these always hold the newest lists when a form is ready to be saved.
  const now = { employees, leaves, saveLeaves, profiles, holidayList: holC.items };
  const live = useRef(now);
  live.current = now;

  const rows = useMemo(() => {
    const byEmployee = new Map<string, LeaveLite[]>();
    leaves.forEach(l => { const list = byEmployee.get(l.employeeId); if (list) list.push(l); else byEmployee.set(l.employeeId, [l]); });
    return employees
      .filter(e => { const s = profiles.get(e.id)?.status; return !s || s === 'Active'; })
      .map(e => buildTrackerRow(e, profiles.get(e.id), byEmployee.get(e.id) || [], holidays, today, canEditEmployees))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [employees, leaves, profiles, holidays, today, canEditEmployees]);

  const inList = useMemo(() => rows.filter(r => r.collar === collar), [rows, collar]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? inList.filter(r => r.name.toLowerCase().includes(s) || r.id.toLowerCase().includes(s)) : inList;
  }, [inList, q]);
  const { rows: page, pager } = usePager<TrackerRow>(shown, `${collar}|${q}`);
  const open = rows.find(r => r.id === openId);
  const rowOf = (id?: string) => rows.find(r => r.id === id);
  const missingJoining = inList.filter(r => !r.joining).length;

  // ─── Saving ───
  const putLeave = async (leave: LeaveLite): Promise<boolean> => {
    const list = live.current.leaves;
    const next = list.some(l => l.id === leave.id) ? list.map(l => (l.id === leave.id ? leave : l)) : [leave, ...list];
    const ok = await live.current.saveLeaves(next);
    if (ok) live.current = { ...live.current, leaves: next };   // the next form of the same upload must see this one
    return ok;
  };
  const patchCard = (id: string, patch: Partial<FormCard>) => setCards(list => list.map(c => (c.id === id ? { ...c, ...patch } : c)));

  const saveForm = async (card: FormCard, draft: LeaveDraft, old?: LeaveLite): Promise<boolean> => {
    const emp = live.current.employees.find(e => e.id === draft.employeeId);
    if (!emp) return false;
    const leave: LeaveLite = leaveFromDraft(draft, emp.name, newId('lv'), 'Leave form', old);
    // The leave counts even when the scan itself cannot be stored.
    let message: string | undefined;
    try { leave.file = await storeScan(card.file, emp.id, leave.id, user); }
    catch (err: any) { message = `The leave is saved, but the scan was not stored. ${err?.message || ''}`; }
    if (!(await putLeave(leave))) { if (leave.file) void deleteHRFile(leave.file); return false; }
    logAudit(user, 'Leave tracker', `Leave form saved: ${leave.fromDate} to ${leave.toDate}, ${dayWord(leave.chargedDays || 0)}`, emp.name);
    showList(collarOf(emp.id, live.current.profiles.get(emp.id)));
    patchCard(card.id, { state: 'saved', leaveId: leave.id, employeeId: emp.id, previous: old, message });
    return true;
  };

  const addForms = async (files: File[]) => {
    const start: FormCard[] = files.map(file => ({ id: newId('form'), fileName: file.name, file, state: 'reading' }));
    if (!start.length) return;
    setCards(list => [...start, ...list]);
    for (const card of start) {
      try {
        const readings = await readLeaveForms(card.file);
        for (const [i, reading] of readings.entries()) {
          const one = i === 0 ? card : { ...card, id: newId('form'), fileName: `${card.fileName} (form ${i + 1})` };
          if (i > 0) setCards(list => { const at = list.findIndex(c => c.id === card.id); return [...list.slice(0, at + i), one, ...list.slice(at + i)]; });
          const { employees: people, profiles: profs, leaves: list, holidayList } = live.current;
          const d = decideForm(reading, readings.length === 1 ? card.fileName : '', people, profs, list, holidayList, todayStr());
          if (d.duplicate) patchCard(one.id, { state: 'duplicate', employeeId: d.duplicate.employeeId, message: `Already in the list (${period(d.duplicate)}). Nothing was added.` });
          else if (d.problems.length || draftProblem(d.draft)) patchCard(one.id, { state: 'check', draft: d.draft, updates: d.updates, problems: d.problems.length ? d.problems : [draftProblem(d.draft)!] });
          else if (!(await saveForm(one, d.draft, d.updates))) patchCard(one.id, { state: 'check', draft: d.draft, updates: d.updates, problems: ['It could not be saved. Check the connection and save it again.'] });
        }
      } catch (e: any) {
        patchCard(card.id, { state: 'error', message: e?.message || 'This file could not be read.' });
      }
    }
  };

  const undoForm = async (card: FormCard) => {
    const list = live.current.leaves;
    const scan = list.find(l => l.id === card.leaveId)?.file;
    const next = card.previous ? list.map(l => (l.id === card.leaveId ? card.previous! : l)) : list.filter(l => l.id !== card.leaveId);
    if (!(await live.current.saveLeaves(next))) return;
    if (scan && scan.path !== card.previous?.file?.path) void deleteHRFile(scan);
    logAudit(user, 'Leave tracker', 'Leave form taken back', rowOf(card.employeeId)?.name);
    setCards(all => all.filter(c => c.id !== card.id));
    hrToast('Leave taken back');
  };

  const saveEditor = async (draft: LeaveDraft): Promise<void> => {
    if (!editing) return;
    const { card, old } = editing;
    if (card) { if (await saveForm(card, draft, old)) setEditing(null); return; }
    const emp = employees.find(e => e.id === draft.employeeId);
    if (!emp) return;
    const leave: LeaveLite = leaveFromDraft(draft, emp.name, newId('lv'), 'Leave Tracker', old);
    if (await putLeave(leave)) { logAudit(user, 'Leave tracker', `${old ? 'Changed' : 'Added'} leave: ${leave.fromDate} to ${leave.toDate}`, emp.name); hrToast('Leave saved'); setEditing(null); }
  };
  const deleteLeave = async (l: LeaveLite, name: string) => {
    if (!(await ask(`Delete the leave of ${name}, ${period(l)}?`))) return;
    if (await saveLeaves(leaves.filter(x => x.id !== l.id))) { if (l.file) void deleteHRFile(l.file); logAudit(user, 'Leave tracker', `Deleted leave: ${l.fromDate} to ${l.toDate}`, name); hrToast('Leave deleted'); }
  };
  const isFactory = (id: string) => collarOf(id, profiles.get(id)) === 'Factory';
  const newLeave = (employeeId = '') => setEditing({ title: 'Add leave', draft: { employeeId, formType: 'Annual Leave', fromDate: '', toDate: '', days: '', status: 'Approved', ticketType: 'N/A', remarks: '' } });
  const editLeave = (l: LeaveLite, days: number) => setEditing({
    title: 'Change leave', old: l,
    draft: { employeeId: l.employeeId, formType: formTypeOf(l), fromDate: l.fromDate, toDate: l.toDate, days: String(days), status: l.status === 'Pending' ? 'Pending' : 'Approved', ticketType: l.ticketType || 'N/A', remarks: l.remarks || '', ...(isFactory(l.employeeId) ? { approvedOn: l.recordedOn || '' } : {}) },
  });

  // ─── Files ───
  const makeFile = async (fn: () => void | Promise<void>) => {
    setBusyFile(true);
    try { await fn(); } catch (e) { console.error('[LeaveTracker] file failed', e); hrToast('The file could not be made. Try again.', 'err'); } finally { setBusyFile(false); }
  };
  const readExcel = async (file: File) => {
    try { setImported(await readLeaveWorkbook(file, employees)); } catch (e: any) { hrToast(e?.message || 'This Excel file could not be read', 'err'); }
  };
  const saveImport = async (people: ImportedPerson[]) => {
    const saved = live.current.leaves;
    let added: LeaveLite[] = [];
    const changed: HRProfile[] = [];
    for (const p of people) {
      const emp = employees.find(e => e.id === p.employeeId);
      if (!emp) continue;
      const fresh = newImportedLeaves(p, emp.name, [...saved, ...added], () => newId('lv'));
      added = [...added, ...fresh];
      const old: HRProfile = profiles.get(emp.id) || { id: emp.id };
      const next: HRProfile = { ...old, collar: importList(p), leaveNote: old.leaveNote || p.note || undefined, leaveTakenBefore: takenBeforeAfter(p, old, rowOf(emp.id)?.taken || 0, fresh), designation: old.designation || p.position || undefined, sponsor: p.sponsor || old.sponsor, joiningDate: old.joiningDate || p.joining || undefined, leaveDaysPerMonth: p.rate !== null && p.rate !== DEFAULT_DAYS_PER_MONTH && p.takenTotal === undefined ? p.rate : old.leaveDaysPerMonth };
      if (next.collar !== old.collar || next.leaveNote !== old.leaveNote || next.leaveTakenBefore !== old.leaveTakenBefore || next.designation !== old.designation || next.sponsor !== old.sponsor || next.joiningDate !== old.joiningDate || next.leaveDaysPerMonth !== old.leaveDaysPerMonth) changed.push({ ...next, updatedAt: new Date().toISOString(), updatedBy: user });
    }
    if (added.length && !(await live.current.saveLeaves([...added, ...saved]))) return;
    const ok = await runSave(async () => { for (const p of changed) await profC.save(p); }, people.some(p => p.takenTotal !== undefined) ? 'Employees updated' : `${recordWord(added.length)} added`);
    if (ok) { logAudit(user, 'Leave tracker', `Leave history from Excel: ${added.length} record(s), ${changed.length} employee(s) updated`); if (people[0]) showList(importList(people[0])); setImported(null); }
  };

  // The factory Excel and the lists of totals say where people belong; the office sheet goes to the list that is open.
  // A white collar list does not move somebody HR has already placed.
  const importList = (p: ImportedPerson): Collar =>
    p.factory ? 'Factory' : p.list ? (p.list === 'White' && profiles.get(p.employeeId)?.collar) || p.list : collar === 'Factory' ? 'White' : collar;

  const actions = <>
    <button type="button" className={btnGhost} onClick={() => newLeave()}><Plus className="h-3.5 w-3.5" />Add leave</button>
    {canEditEmployees && <button type="button" className={btnGhost} onClick={() => excelInput.current?.click()}><Upload className="h-3.5 w-3.5" />Bring in old Excel</button>}
    <input ref={excelInput} type="file" accept=".xlsx,.xls" className="hidden" data-testid="leave-excel-input" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readExcel(f); }} />
  </>;

  return (
    <div className="space-y-4">
      {confirmNode}
      <div
        onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); void addForms(Array.from(e.dataTransfer.files)); }}
        className={`rounded-xl border-2 border-dashed p-5 flex flex-wrap items-center justify-between gap-4 ${drag ? 'border-primary-500 bg-primary-50' : 'border-slate-300 bg-white'}`}>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900">Upload signed leave forms</div>
          <p className="text-sm text-slate-600 mt-0.5">Drop the scanned PDF or a photo here. The employee’s leave is updated by itself, and you are asked only when something is unclear.</p>
        </div>
        <button type="button" className={btnPrimary} onClick={() => formInput.current?.click()}><FileUp className="h-4 w-4" />Choose files</button>
        <input ref={formInput} type="file" multiple accept={HR_FILE_ACCEPT} className="hidden" data-testid="leave-form-input"
          onChange={e => { const files = Array.from(e.target.files || []) as File[]; e.target.value = ''; void addForms(files); }} />
      </div>

      {cards.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100" aria-live="polite">
          <div className="flex items-center justify-between px-4 py-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Uploaded forms</h2>
            {!cards.some(c => c.state === 'reading') && <button type="button" className={btnGhost} onClick={() => setCards(l => l.filter(c => c.state === 'check'))}>Clear finished</button>}
          </div>
          {cards.map(c => <FormCardRow key={c.id} card={c} row={rowOf(c.employeeId)} onUndo={() => undoForm(c)} onDismiss={() => setCards(l => l.filter(x => x.id !== c.id))}
            onReview={() => setEditing({ title: 'Check the leave form', draft: c.draft!, old: c.updates, card: c })}
            onPdf={(r, l) => makeFile(() => downloadLeavePdf(r, l))} />)}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl">
        <PageTabs label="Employee lists" idPrefix="collar" active={view} onChange={id => setView(id as Collar | 'All')}
          tabs={[...(canEditEmployees ? [{ id: 'All', label: 'All employees', count: rows.length }] : []),
            ...(['White', 'Factory', 'Blue'] as const).map(c => ({ id: c, label: COLLAR_LABEL[c], count: rows.filter(r => r.collar === c).length }))]} />
        {view === 'All' ? <LeaveOverview rows={rows} busy={busyFile} actions={actions} onOpen={setOpenId} onExcel={list => makeFile(() => downloadLeaveOverview(list))} /> : <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 p-3">
          <SearchBox value={q} onChange={setQ} placeholder="Name or badge" />
          <div className="flex flex-wrap gap-2">
            {actions}
            <button type="button" className={btnGhost} disabled={busyFile || !shown.length} onClick={() => makeFile(() => downloadLeaveList(shown, collar))}>
              {busyFile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}Excel of this list
            </button>
          </div>
        </div>
        {missingJoining > 0 && profC.loaded && (
          <p className="flex items-center gap-2 border-t border-slate-200 bg-amber-50 px-4 py-2 text-sm text-amber-800"><TriangleAlert className="h-4 w-4 shrink-0" />
            {missingJoining} {missingJoining === 1 ? 'employee has' : 'employees have'} no joining date, so the balance cannot be worked out.{canEditEmployees ? ' Open the employee to add it.' : ''}</p>
        )}
        {shown.length === 0 ? <div className="p-4"><Empty text={q ? 'No employee matches this search.' : `Nobody is in the list “${COLLAR_LABEL[collar]}”.${collar === 'Factory' && canEditEmployees ? ' Bring in their Excel, or open an employee and change the list.' : ''}`} /></div> : (
          <div className="relative overflow-x-auto border-t border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50"><tr>
                <th className={th}>Employee</th><th className={th}>Joined</th><th className={`${th} text-right`}>Months</th><th className={`${th} text-right`}>Earned</th>
                <th className={`${th} text-right`}>Taken</th><th className={`${th} text-right`}>Remaining</th><th className={th}>Latest leave</th><th className={th}><span className="sr-only">Files</span></th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {page.map(r => {
                  const last = r.lines[r.lines.length - 1];
                  return (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 min-w-44">
                        <button type="button" className="text-left font-semibold text-slate-900 hover:text-primary-700 hover:underline" onClick={() => setOpenId(r.id)}>{r.name}</button>
                        <div className="text-xs text-slate-500">{r.id}{r.designation ? `, ${r.designation}` : ''}</div>
                      </td>
                      <td className={`${td} text-slate-600`}>{r.joining ? fmtD(r.joining) : <Badge tone="amber">Missing</Badge>}</td>
                      <td className={`${td} text-right tabular-nums text-slate-600`}>{r.joining ? r.months : '—'}</td>
                      <td className={`${td} text-right tabular-nums text-slate-600`}>{r.joining ? r.earned : '—'}</td>
                      <td className={`${td} text-right tabular-nums text-slate-600`}>{r.taken}</td>
                      <td className={`${td} text-right tabular-nums font-semibold ${balanceTone(r.remaining)}`}>{r.remaining ?? '—'}</td>
                      <td className={`${td} text-slate-600`}>{last ? period(last.leave) : '—'}{r.waiting.length > 0 && <span className="ml-2"><Badge tone="amber">{r.waiting.length} waiting</Badge></span>}</td>
                      <td className={`${td} text-right`}>
                        <button type="button" className={iconBtn} disabled={!last || busyFile} title="Leave Details PDF of the latest leave" aria-label={`Leave Details PDF of ${r.name}`} onClick={() => makeFile(() => downloadLeavePdf(r, last))}><FileText className="h-4 w-4" /></button>
                        <button type="button" className={iconBtn} disabled={busyFile} title="Leave sheet in Excel" aria-label={`Leave sheet of ${r.name} in Excel`} onClick={() => makeFile(() => downloadLeaveSheet(r))}><FileSpreadsheet className="h-4 w-4" /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager {...pager} />
        </>}
      </div>
      <p className="text-xs text-slate-500">{view === 'All'
        ? 'Every balance follows the rule of the employee’s own list. Open a list above to read its rule. Click a name to see or change the leaves.'
        : collar === 'Factory'
        ? `Remaining = days since joining ÷ 30 × ${DEFAULT_DAYS_PER_MONTH} days (or the employee’s own rate), less the annual leave taken. Every day of the leave is counted, weekends and holidays included, as in the factory Excel.`
        : `Remaining = completed months since joining${collar === 'Blue' ? ', up to the 1st of this month,' : ''} × ${DEFAULT_DAYS_PER_MONTH} days (or the employee’s own rate), less the annual leave taken. White collar leave is counted Monday to Friday, blue collar Monday to Saturday, without public holidays.`}</p>

      {open && !editing && <PersonModal row={open} profile={profiles.get(open.id)} canEdit={canEditEmployees} busy={busyFile} onClose={() => setOpenId(null)}
        onSaveProfile={async p => { const ok = await runSave(() => profC.save({ ...p, updatedAt: new Date().toISOString(), updatedBy: user }), 'Employee details saved'); if (ok) logAudit(user, 'Leave tracker', 'Changed leave details of employee', open.name); }}
        onAdd={() => newLeave(open.id)} onEdit={editLeave} onDelete={l => deleteLeave(l, open.name)}
        onPdf={l => makeFile(() => downloadLeavePdf(open, l))} onExcel={() => makeFile(() => downloadLeaveSheet(open))} />}
      {editing && <LeaveEditor title={editing.title} start={editing.draft} problems={editing.card?.problems} employees={employees} lockEmployee={!!editing.old && !editing.card} isFactory={isFactory}
        countDays={(id, from, to) => workingDays(from, to, collarOf(id, profiles.get(id)), holidays)} onSave={saveEditor} onClose={() => setEditing(null)} />}
      {imported && <ImportModal people={imported} listOf={importList} rowOf={rowOf} employees={employees} leaves={leaves} profiles={profiles} onSave={saveImport} onClose={() => setImported(null)} />}
    </div>
  );
};

// ─── One uploaded form ───
const FormCardRow: React.FC<{
  card: FormCard; row?: TrackerRow; onUndo: () => void; onReview: () => void; onDismiss: () => void; onPdf: (r: TrackerRow, l: TrackerLine) => void;
}> = ({ card, row, onUndo, onReview, onDismiss, onPdf }) => {
  const line = row?.lines.find(l => l.leave.id === card.leaveId);
  const waiting = row?.waiting.find(l => l.id === card.leaveId);
  const leave = line?.leave || waiting;
  const early = row?.joining && leave && row.months < MIN_SERVICE_MONTHS;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <div className="flex items-start gap-3 min-w-0">
        {card.state === 'reading' ? <Loader2 className="h-5 w-5 mt-0.5 shrink-0 animate-spin text-slate-400" />
          : card.state === 'saved' ? <CheckCircle2 className="h-5 w-5 mt-0.5 shrink-0 text-emerald-600" />
          : <TriangleAlert className={`h-5 w-5 mt-0.5 shrink-0 ${card.state === 'error' ? 'text-rose-600' : 'text-amber-600'}`} />}
        <div className="min-w-0 text-sm">
          {card.state === 'saved' && row && leave ? (
            <>
              <div className="font-semibold text-slate-900">{row.name}: {formTypeOf(leave)}, {period(leave)}, {dayWord(leave.chargedDays || 0)}</div>
              <div className="text-slate-600">
                {waiting ? 'No manager signature was found, so it waits for approval in HR > Leave.'
                  : !row.joining ? 'Saved. Add the joining date to see the balance.'
                  : `Saved. Balance ${line!.before} → ${line!.after} days.`}
              </div>
              {early && <div className="text-amber-700">Less than {MIN_SERVICE_MONTHS} months of service.</div>}
              {line && row.joining && line.after < 0 && <div className="text-rose-700">This is more leave than the employee has earned.</div>}
              {card.message && <div className="text-amber-700">{card.message}</div>}
            </>
          ) : (
            <div className="font-semibold text-slate-900">
              {card.state === 'reading' ? 'Reading the form…' : card.state === 'check' ? 'Please check this form' : card.state === 'duplicate' ? row?.name || 'Already saved' : 'This form could not be read'}
            </div>
          )}
          {card.state === 'check' && <ul className="list-disc pl-4 text-slate-600">{card.problems?.map(p => <li key={p}>{p}</li>)}</ul>}
          {(card.state === 'duplicate' || card.state === 'error') && <div className="text-slate-600">{card.message}</div>}
          <div className="text-xs text-slate-500 truncate">{card.fileName}</div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {card.state === 'saved' && row && line && <button type="button" className={btnGhost} onClick={() => onPdf(row, line)}><FileText className="h-3.5 w-3.5" />Leave Details PDF</button>}
        {card.state === 'saved' && <button type="button" className={btnGhost} onClick={onUndo}><Undo2 className="h-3.5 w-3.5" />Undo</button>}
        {card.state === 'check' && <button type="button" className={btnPrimary} onClick={onReview}>Check and save</button>}
        {(card.state === 'check' || card.state === 'error') && <button type="button" className={btnGhost} onClick={onDismiss}>Remove</button>}
      </div>
    </div>
  );
};

// ─── One employee: the leave sheet ───
const PersonModal: React.FC<{
  row: TrackerRow; profile?: HRProfile; canEdit: boolean; busy: boolean; onClose: () => void; onSaveProfile: (p: HRProfile) => void; onAdd: () => void;
  onEdit: (l: LeaveLite, days: number) => void; onDelete: (l: LeaveLite) => void; onPdf: (l: TrackerLine) => void; onExcel: () => void;
}> = ({ row, profile, canEdit, busy, onClose, onSaveProfile, onAdd, onEdit, onDelete, onPdf, onExcel }) => {
  const [f, setF] = useState({ collar: row.collar, joining: row.joining, rate: String(row.rate), designation: row.designation, before: String(row.takenBefore), note: row.note });
  const rate = Number(f.rate);
  const before = Number(f.before || 0);
  const valid = Number.isFinite(before) && before >= 0 && Number.isFinite(rate) && rate > 0 && rate <= 10 && (!f.joining || isIsoDate(f.joining));
  const changed = f.collar !== row.collar || f.joining !== row.joining || rate !== row.rate || f.designation.trim() !== row.designation || before !== row.takenBefore || f.note.trim() !== row.note;
  const save = () => onSaveProfile({
    ...(profile || { id: row.id }), collar: f.collar, joiningDate: f.joining || undefined, leaveDaysPerMonth: rate === DEFAULT_DAYS_PER_MONTH ? undefined : rate,
    leaveTakenBefore: before || profile?.leaveTakenBefore !== undefined ? before : undefined, leaveNote: f.note.trim() || undefined,
    ...(f.designation.trim() !== row.designation ? { designation: f.designation.trim() || undefined } : {}),
  });
  return (
    <Modal wide title={`${row.name} (${row.id})`} onClose={onClose} footer={<>
      <button type="button" className={btnGhost} disabled={busy} onClick={onExcel}><FileSpreadsheet className="h-3.5 w-3.5" />Leave sheet in Excel</button>
      <button type="button" className={btnPrimary} onClick={onAdd}><Plus className="h-4 w-4" />Add leave</button></>}>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-xl overflow-hidden">
        {([['Months of service', row.joining ? row.months : '—'], ['Earned', row.joining ? row.earned : '—'], ['Taken', row.taken], ['Remaining', row.remaining ?? '—']] as const).map(([label, v]) => (
          <div key={label} className="bg-white px-4 py-3"><div className="text-xs text-slate-500">{label}</div>
            <div className={`text-xl font-semibold tabular-nums ${label === 'Remaining' ? balanceTone(row.remaining) : 'text-slate-900'}`}>{v}</div></div>
        ))}
      </div>
      {canEdit && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <Field label="List"><select className={inputCls} value={f.collar} onChange={e => setF(p => ({ ...p, collar: e.target.value as Collar }))}>{(Object.keys(COLLAR_LABEL) as Collar[]).map(c => <option key={c} value={c}>{COLLAR_LABEL[c]}</option>)}</select></Field>
          <Field label="Joining date"><input type="date" className={inputCls} value={f.joining} onChange={e => setF(p => ({ ...p, joining: e.target.value }))} /></Field>
          <Field label="Days earned per month"><input type="number" step="0.5" min="0.5" max="10" className={inputCls} value={f.rate} onChange={e => setF(p => ({ ...p, rate: e.target.value }))} /></Field>
          <Field label="Designation"><input className={inputCls} value={f.designation} onChange={e => setF(p => ({ ...p, designation: e.target.value }))} /></Field>
          <Field label="Taken before the ERP (days)"><input type="number" step="0.5" min="0" className={inputCls} value={f.before} onChange={e => setF(p => ({ ...p, before: e.target.value }))} /></Field>
          <div className="sm:col-span-1 lg:col-span-3"><Field label="Remarks"><input className={inputCls} value={f.note} onChange={e => setF(p => ({ ...p, note: e.target.value }))} /></Field></div>
          {changed && <div className="sm:col-span-2 lg:col-span-4"><button type="button" className={btnGhost} disabled={!valid} onClick={save}>Save employee details</button></div>}
        </div>
      )}
      {row.lines.length + row.waiting.length === 0 ? <Empty text="No leave recorded yet." /> : (
        <div className="relative overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-sm">
            <thead className="bg-slate-50"><tr><th className={th}>Leave</th><th className={th}>Type</th><th className={`${th} text-right`}>Days</th><th className={`${th} text-right`}>Balance after</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {[...row.waiting.map(l => ({ leave: l, line: undefined as TrackerLine | undefined })), ...[...row.lines].reverse().map(line => ({ leave: line.leave, line: line as TrackerLine | undefined }))].map(({ leave: l, line }) => (
                <tr key={l.id}>
                  <td className={td}>{period(l)}{l.remarks && l.remarks !== formTypeOf(l) && <div className="text-xs text-slate-500 whitespace-normal max-w-56">{l.remarks}</div>}</td>
                  <td className={td}>{formTypeOf(l)}{!line && <span className="ml-2"><Badge tone="amber">Waiting</Badge></span>}</td>
                  <td className={`${td} text-right tabular-nums`}>{line ? line.days : l.chargedDays ?? '—'}</td>
                  <td className={`${td} text-right tabular-nums ${line && row.joining ? balanceTone(line.after) : 'text-slate-400'}`}>{line && row.joining ? line.after : '—'}</td>
                  <td className={`${td} text-right`}>
                    {l.file?.url && <a className={`${iconBtn} inline-block align-middle`} href={l.file.url} target="_blank" rel="noreferrer" title="Open the signed form" aria-label="Open the signed form"><FileUp className="h-4 w-4" /></a>}
                    {line && <button type="button" className={iconBtn} disabled={busy} title="Leave Details PDF" aria-label="Leave Details PDF" onClick={() => onPdf(line)}><FileText className="h-4 w-4" /></button>}
                    <button type="button" className={iconBtn} title="Change" aria-label="Change leave" onClick={() => onEdit(l, line ? line.days : l.chargedDays ?? l.days)}><Pencil className="h-4 w-4" /></button>
                    <button type="button" className={iconBtn} title="Delete" aria-label="Delete leave" onClick={() => onDelete(l)}><Trash2 className="h-4 w-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
};

// ─── Add, change, or check a leave ───
const LeaveEditor: React.FC<{
  title: string; start: LeaveDraft; problems?: string[]; employees: Employee[]; lockEmployee: boolean; isFactory: (employeeId: string) => boolean;
  countDays: (employeeId: string, from: string, to: string) => number; onSave: (d: LeaveDraft) => Promise<void>; onClose: () => void;
}> = ({ title, start, problems, employees, lockEmployee, isFactory, countDays, onSave, onClose }) => {
  const [d, setD] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<LeaveDraft>) => { setD(p => ({ ...p, ...patch })); setError(''); };
  // Changing a date counts the days again; the number can still be typed over.
  const setDates = (patch: Partial<LeaveDraft>) => {
    const n = { ...d, ...patch };
    const ok = isIsoDate(n.fromDate) && isIsoDate(n.toDate) && n.toDate >= n.fromDate;
    set(ok ? { ...patch, days: String(countDays(n.employeeId, n.fromDate, n.toDate)) } : patch);
  };
  const save = async () => {
    const bad = draftProblem(d);
    if (bad) { setError(bad); return; }
    setBusy(true); await onSave(d); setBusy(false);
  };
  return (
    <Modal title={title} onClose={onClose} footer={<><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button type="button" className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save leave'}</button></>}>
      {!!problems?.length && <ul className="list-disc rounded-lg bg-amber-50 py-2.5 pl-7 pr-3 text-sm text-amber-800">{problems.map(p => <li key={p}>{p}</li>)}</ul>}
      <Field label="Employee">{lockEmployee ? <div className="text-sm font-semibold text-slate-900">{employees.find(e => e.id === d.employeeId)?.name}</div>
        : <EmployeeSearchSelect employees={employees} value={d.employeeId} onChange={id => set({ employeeId: id })} accent="teal" />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="First day of leave"><input type="date" className={inputCls} value={d.fromDate} onChange={e => setDates({ fromDate: e.target.value })} /></Field>
        <Field label="Last day of leave"><input type="date" className={inputCls} value={d.toDate} onChange={e => setDates({ toDate: e.target.value })} /></Field>
        <Field label="Days"><input type="number" step="0.5" min="0" className={inputCls} value={d.days} onChange={e => set({ days: e.target.value })} /></Field>
        <Field label="Type of leave"><select className={inputCls} value={d.formType} onChange={e => set({ formType: e.target.value })}>
          {!FORM_TYPES.some(t => t.label === d.formType) && <option>{d.formType}</option>}{FORM_TYPES.map(t => <option key={t.label}>{t.label}</option>)}</select></Field>
        <Field label="Manager approval"><select className={inputCls} value={d.status} onChange={e => set({ status: e.target.value as LeaveDraft['status'] })}><option value="Approved">Approved</option><option value="Pending">Waiting for approval</option></select></Field>
        <Field label="Ticket type"><input className={inputCls} value={d.ticketType} onChange={e => set({ ticketType: e.target.value })} /></Field>
        {isFactory(d.employeeId) && <Field label="Approval date"><input type="date" className={inputCls} value={d.approvedOn || ''} onChange={e => set({ approvedOn: e.target.value })} /></Field>}
      </div>
      <Field label="Remarks"><input className={inputCls} value={d.remarks} onChange={e => set({ remarks: e.target.value })} /></Field>
      <p className="text-xs text-slate-500">Only annual leave is taken off the balance.</p>
      {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
    </Modal>
  );
};

// ─── Leave history from the old Excel ───
const ImportModal: React.FC<{
  people: ImportedPerson[]; listOf: (p: ImportedPerson) => Collar; rowOf: (id?: string) => TrackerRow | undefined; employees: Employee[]; leaves: LeaveLite[]; profiles: Map<string, HRProfile>; onSave: (p: ImportedPerson[]) => Promise<void>; onClose: () => void;
}> = ({ people, listOf, rowOf, employees, leaves, profiles, onSave, onClose }) => {
  const [list, setList] = useState(people);
  const [busy, setBusy] = useState(false);
  const chosen = list.filter(p => p.employeeId);
  const totals = people.some(p => p.takenTotal !== undefined);
  const lists: Collar[] = Array.from(new Set(people.map((p): Collar => (p.factory ? 'Factory' : p.list || listOf(p)))));
  const listName = lists.length === 1 ? COLLAR_LABEL[lists[0]] : '';
  const twice = new Set(chosen.map(p => p.employeeId).filter((id, i, all) => all.indexOf(id) !== i));
  const total = chosen.reduce((n, p) => n + newImportedLeaves(p, '', leaves, () => '').length, 0);
  return (
    <Modal wide title={`Bring in leave history${listName ? `: ${listName}` : ''}`} onClose={onClose} footer={<>
      <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
      <button type="button" className={btnPrimary} disabled={busy || !chosen.length || twice.size > 0} onClick={async () => { setBusy(true); await onSave(chosen); setBusy(false); }}>{busy ? 'Saving…' : totals ? `Update ${chosen.length} ${chosen.length === 1 ? 'employee' : 'employees'}` : `Add ${recordWord(total)}`}</button></>}>
      <p className="text-sm text-slate-600">{totals ? `Check that every line goes to the right employee. This file has only the total leave taken, so that number is saved without dates. Leave already in the ERP is not counted twice, and new employees in this file are placed in ${listName ? `the list “${listName}”` : 'the list the file names'}.`
        : `Check that every tab goes to the right employee. Leaves already in the ERP are not added again, and these employees are placed in the list “${listName}”.`}</p>
      <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
        {list.map((p, i) => {
          const saved = profiles.get(p.employeeId)?.joiningDate, before = profiles.get(p.employeeId)?.leaveTakenBefore;
          const inErp = rowOf(p.employeeId)?.taken || 0;
          const more = p.takenTotal !== undefined && inErp ? Math.round((p.takenTotal - inErp) * 100) / 100 : 0;
          return (
            <div key={p.tab} className="grid grid-cols-1 sm:grid-cols-2 gap-3 px-4 py-3">
              <div className="text-sm">
                <div className="font-semibold text-slate-900">{p.name}</div>
                <div className="text-slate-600">{p.takenTotal === undefined ? recordWord(p.leaves.length) : `${dayWord(p.takenTotal)} taken`}{p.joining ? `, joined ${fmtD(p.joining)}` : ''}</div>
                {saved && p.joining && saved !== p.joining && <div className="text-amber-700">The ERP has joining date {fmtD(saved)}, which is kept.</div>}
                {p.leaves.filter(l => l.guessed).map(l => <div key={l.periodText} className="text-amber-700">Dates not clear in “{l.periodText}”, saved as {fmtD(l.fromDate)}.</div>)}
                {more !== 0 && <div className="text-amber-700">The ERP already has {dayWord(inErp)} taken{more < 0 || before !== undefined ? ', which is kept.' : `. The other ${dayWord(more)} will be added.`}</div>}
                {p.takenTotal !== undefined && p.rate !== null && p.rate !== DEFAULT_DAYS_PER_MONTH && <div className="text-amber-700">The Excel gives {p.rate} days per month. This is not copied; if it is right, change it in the employee’s window.</div>}
                {p.takenTotal !== undefined && !p.joining && !saved && <div className="text-amber-700">No joining date.</div>}
                {p.notes?.map(n => <div key={n} className="text-amber-700">{n}</div>)}
                {p.skipped.map(s => <div key={s} className="text-slate-500">Left out: {s}</div>)}
              </div>
              <div>
                <EmployeeSearchSelect employees={employees} value={p.employeeId} accent="teal" clearLabel="Do not bring in" placeholder="Choose the employee"
                  onChange={id => setList(l => l.map((x, n) => (n === i ? { ...x, employeeId: id, sure: true } : x)))} />
                {p.employeeId && !p.sure && <div className="mt-1 text-xs text-amber-700">The name is spelled differently. Please check.</div>}
                {!p.employeeId && <div className="mt-1 text-xs text-amber-700">Not brought in until you choose an employee.</div>}
                {twice.has(p.employeeId) && <div className="mt-1 text-xs text-rose-700">This employee is chosen twice.</div>}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
};
