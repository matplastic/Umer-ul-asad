import React, { useMemo, useRef, useState } from 'react';
import { Save, Undo2, Download, FileUp } from 'lucide-react';
import { Employee } from '../../types';
import { useHRCollection, HRProfile, bulkUpsertHR, logAudit, mergeOptions } from '../../lib/hrStore';
import { parseDate, parseNum, downloadSheet } from '../../lib/excelImport';
import { FIELDS, FIELD_BY_KEY, GROUPS, FieldDef, FieldGroup, getValue, isActive, isoToDisplay } from './employeeFields';
import { SearchBox, SubTabs, Empty, inputCls, btnPrimary, btnGhost, hrToast, runSave } from './hrUi';
import { OrgFilters, matchOrg } from './OrgManager';
import { FormImportModal } from './EmployeeInfoForm';

interface Props {
  employees: Employee[];
  user?: string;
  saveEmployees?: (list: Employee[]) => void | Promise<void>;
  /** HR's saved company / department lists — the dropdown choices for those two columns */
  companies?: string[];
  departments?: string[];
}

type Edits = Record<string, Record<string, string>>;   // employeeId → fieldKey → typed text

/** The value as it should be shown / compared (dates as dd/mm/yyyy). */
const shownValue = (f: FieldDef, raw: string) => f.kind === 'date' ? isoToDisplay(raw) : raw;

/** Typed text → what would be stored; `ok:false` when it cannot be understood. */
function normalise(f: FieldDef, typed: string): { ok: boolean; value: string } {
  const t = typed.trim();
  if (t === '') return { ok: true, value: '' };
  if (f.kind === 'date') { const d = parseDate(t); return d === null || d === '' ? { ok: false, value: '' } : { ok: true, value: d }; }
  if (f.kind === 'number') { const n = parseNum(t); return n === null || n === '' ? { ok: false, value: '' } : { ok: true, value: String(n) }; }
  if (f.kind === 'select') { const hit = f.options?.find(o => o.toLowerCase() === t.toLowerCase() || o.toLowerCase().startsWith(t.toLowerCase())); return hit ? { ok: true, value: hit } : { ok: false, value: '' }; }
  return { ok: true, value: f.upper ? t.toUpperCase() : t };
}

export const QuickEntryGrid: React.FC<Props> = ({ employees, user, saveEmployees, companies = [], departments = [] }) => {
  const profC = useHRCollection<HRProfile>('hrProfiles');
  const [group, setGroup] = useState<FieldGroup | 'form'>('form');
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('All');
  const [company, setCompany] = useState('All');
  const [onlyBlank, setOnlyBlank] = useState(false);
  const [edits, setEdits] = useState<Edits>({});
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);

  const pmap = useMemo(() => new Map(profC.items.map(p => [p.id, p])), [profC.items]);
  // Company & Department are pick-lists: HR's saved list plus anything already on an employee
  const fields = useMemo(() => {
    const co = mergeOptions(companies, employees.map(e => e.companyName));
    const de = mergeOptions(departments, employees.map(e => e.department));
    return FIELDS.map(f => f.key === 'companyName' ? { ...f, options: co } : f.key === 'department' ? { ...f, options: de } : f);
  }, [employees, companies, departments]);
  // 'form' = the same columns, in the same order and wording, as the Employee Personal Information Form
  const cols = useMemo(() => group === 'form'
    ? fields.filter(f => f.formOrder !== undefined).sort((a, b) => a.formOrder! - b.formOrder!)
    : fields.filter(f => f.group === group), [fields, group]);
  const colLabel = (c: FieldDef) => group === 'form' ? (c.formLabel || c.label) : c.label;

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return employees.filter(e => isActive(e, pmap))
      .filter(e => matchOrg(e, company, dept))
      .filter(e => !s || e.name.toLowerCase().includes(s) || e.id.toLowerCase().includes(s))
      .filter(e => !onlyBlank || cols.some(c => getValue(c, e, pmap.get(e.id)).trim() === ''))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [employees, pmap, q, dept, company, onlyBlank, cols]);

  // A cell is "dirty" when what was typed differs from what is stored; invalid when it cannot be understood.
  const cellState = (e: Employee, f: FieldDef) => {
    const typed = edits[e.id]?.[f.key];
    if (typed === undefined) return { dirty: false, invalid: false };
    const stored = getValue(f, e, pmap.get(e.id));
    const n = normalise(f, typed);
    if (!n.ok) return { dirty: true, invalid: true };
    return { dirty: n.value !== stored, invalid: false };
  };

  const summary = useMemo(() => {
    let cells = 0, bad = 0; const emps = new Set<string>();
    for (const e of employees) for (const f of fields) {
      const typed = edits[e.id]?.[f.key]; if (typed === undefined) continue;
      const st = cellState(e, f); if (st.invalid) bad++; if (st.dirty) { cells++; emps.add(e.id); }
    }
    return { cells, bad, emps: emps.size };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edits, employees, pmap, fields]);

  const setCell = (id: string, key: string, val: string) => setEdits(p => ({ ...p, [id]: { ...(p[id] || {}), [key]: val } }));

  const move = (rowIdx: number, key: string, delta: number) => {
    const el = gridRef.current?.querySelector<HTMLElement>(`[data-cell="${rowIdx + delta}:${key}"]`);
    el?.focus(); (el as HTMLInputElement | undefined)?.select?.();
  };

  const discard = () => setEdits({});

  /** Paste a block copied from Excel: it fills down and across from the cell you pasted into. Blank cells never erase anything. */
  const onPaste = (ev: React.ClipboardEvent, ri: number, key: string) => {
    const text = ev.clipboardData.getData('text/plain');
    if (!text || !/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return;        // a single value pastes normally
    ev.preventDefault();
    const c0 = cols.findIndex(c => c.key === key);
    if (c0 < 0) return;
    const block = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map(l => l.split('\t'));
    const entries: [string, string, string][] = [];
    let lostRows = 0;
    block.forEach((cells, dr) => {
      const row = rows[ri + dr];
      if (!row) { lostRows++; return; }
      cells.forEach((raw, dc) => {
        const c = cols[c0 + dc];
        if (!c) return;
        let v = raw.trim().replace(/^"([\s\S]*)"$/, '$1').trim();
        if (v === '') return;
        if (c.upper) v = v.toUpperCase();
        if (c.kind === 'select') { const n = normalise(c, v); if (n.ok) v = n.value; }
        entries.push([row.id, c.key, v]);
      });
    });
    if (!entries.length) { hrToast('Nothing to paste', 'err'); return; }
    setEdits(prev => {
      const next: Edits = { ...prev };
      for (const [id, k, v] of entries) next[id] = { ...(next[id] || {}), [k]: v };
      return next;
    });
    hrToast(`Pasted ${entries.length} cell(s) — check the yellow cells, then press Save changes${lostRows ? ` (${lostRows} row(s) fell below the last employee and were ignored)` : ''}`);
  };

  /** The rows and columns on screen as an Excel sheet — fill it in Excel, then paste it back here (same order). */
  const downloadView = () => {
    const headers = ['Badge No', 'Employee Name', ...cols.map(colLabel)];
    const data = rows.map(e => [e.id, e.name, ...cols.map(c => { const v = getValue(c, e, pmap.get(e.id)); return c.kind === 'date' ? isoToDisplay(v) : v; })]);
    downloadSheet(`Quick_entry_${group}.xlsx`, headers, data, 'Quick entry');
  };

  const save = async () => {
    if (summary.bad > 0) { hrToast(`${summary.bad} cell(s) are not valid (shown in red) — fix or clear them first`, 'err'); return; }
    // build the updated records
    const empUpdates: Employee[] = []; const profUpdates: HRProfile[] = []; const problems: string[] = [];
    for (const e of employees) {
      const ed = edits[e.id]; if (!ed) continue;
      let nextE: Employee | null = null; let nextP: HRProfile | null = null;
      for (const f of fields) {
        if (ed[f.key] === undefined || f.derived) continue;
        const stored = getValue(f, e, pmap.get(e.id)); const n = normalise(f, ed[f.key]);
        if (!n.ok || n.value === stored) continue;
        if (f.key === 'name' && n.value === '') continue;      // a name can never be blank
        if (f.source === 'emp') { nextE = nextE || { ...e }; (nextE as any)[f.key] = n.value === '' ? (f.key === 'department' ? '' : null) : n.value; }
        else {
          nextP = nextP || { ...(pmap.get(e.id) || { id: e.id }), id: e.id };
          (nextP as any)[f.key] = n.value === '' ? undefined : (f.kind === 'number' ? Number(n.value) : n.value);
        }
      }
      // Total Salary typed → allowances = total − basic (unless Allowances was typed too)
      if (ed.totalSalary !== undefined && ed.allowances === undefined) {
        const t = normalise(FIELD_BY_KEY.totalSalary, ed.totalSalary);
        if (t.ok && t.value !== '' && t.value !== getValue(FIELD_BY_KEY.totalSalary, e, pmap.get(e.id))) {
          const basic = ((nextP || pmap.get(e.id))?.basicSalary) || 0;
          const allow = Math.round((Number(t.value) - basic) * 100) / 100;
          if (allow < 0) problems.push(`${e.name}: total salary ${t.value} is less than the basic salary ${basic}`);
          else { nextP = nextP || { ...(pmap.get(e.id) || { id: e.id }), id: e.id }; nextP.allowances = allow; }
        }
      }
      const issue = (nextE || e).passportIssueDate, expiry = (nextE || e).passportExpiryDate;
      if (nextE && issue && expiry && expiry <= issue) problems.push(`${e.name}: passport expiry is not after the issue date`);
      if (nextE) empUpdates.push(nextE);
      if (nextP) { nextP.updatedAt = new Date().toISOString(); nextP.updatedBy = user; profUpdates.push(nextP); }
    }
    if (problems.length) { hrToast(problems[0] + (problems.length > 1 ? ` (+${problems.length - 1} more)` : ''), 'err'); return; }
    if (!empUpdates.length && !profUpdates.length) { hrToast('No changes to save', 'err'); return; }
    if (empUpdates.length && !saveEmployees) { hrToast('Saving Directory details is not available here', 'err'); return; }
    setSaving(true);
    const ok = await runSave(async () => {
      if (empUpdates.length) await saveEmployees!(empUpdates);
      if (profUpdates.length) await bulkUpsertHR('hrProfiles', profUpdates);
    }, `Saved ${summary.cells} change(s) for ${summary.emps} employee(s)`);
    setSaving(false);
    if (ok) { logAudit(user, 'Quick entry', `${summary.cells} change(s) for ${summary.emps} employee(s) (${group === 'form' ? 'Info Form' : GROUPS.find(g => g.id === group)?.label})`); setEdits({}); }
  };

  return (
    <div className="space-y-3">
      <SubTabs active={group} onChange={g => setGroup(g as FieldGroup | 'form')} tabs={[{ id: 'form', label: 'Info Form (all columns)' }, ...GROUPS.map(g => ({ id: g.id, label: g.label }))]} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder="Employee or badge…" />
        <OrgFilters employees={employees} company={company} dept={dept} onCompany={setCompany} onDept={setDept} />
        <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><input type="checkbox" className="accent-violet-600" checked={onlyBlank} onChange={e => setOnlyBlank(e.target.checked)} />Only people with blanks here</label>
        <button className={btnPrimary} onClick={() => setImporting(true)} title="Upload filled Employee Information Form PDFs — every box is read into the right column"><FileUp className="h-4 w-4" />Read filled form PDFs</button>
        <button className={btnGhost} onClick={downloadView} disabled={rows.length === 0} title="Download these employees and columns as an Excel sheet"><Download className="h-3.5 w-3.5" />Excel sheet of this view</button>
        <span className="text-xs text-slate-400 ml-auto">Type in a cell · <b>Enter</b> or <b>↓</b> goes to the next person · dates as dd/mm/yyyy · <b>paste a block copied from Excel</b> into any cell</span>
      </div>

      {rows.length === 0 ? <Empty text="No employees match." /> : (
        <div ref={gridRef} className="bg-white border border-slate-200 rounded-xl overflow-auto max-h-[62vh]">
          <table className="text-sm border-separate border-spacing-0">
            <thead className="sticky top-0 z-10">
              <tr className="text-left text-[11px] uppercase text-slate-500">
                <th className="sticky left-0 z-20 bg-slate-50 border-b border-slate-200 px-3 py-2 min-w-[220px]">Employee</th>
                {cols.map(c => <th key={c.key} className="bg-slate-50 border-b border-slate-200 px-2 py-2" style={{ minWidth: c.width }}>{colLabel(c)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((e, ri) => (
                <tr key={e.id} className="hover:bg-violet-50/40">
                  <td className="sticky left-0 z-[5] bg-white border-b border-slate-100 px-3 py-1.5">
                    <div className="font-semibold text-slate-800 truncate max-w-[200px]">{e.name}</div>
                    <div className="text-[11px] text-slate-400">Badge {e.id}</div>
                  </td>
                  {cols.map(c => {
                    const typed = edits[e.id]?.[c.key];
                    const stored = getValue(c, e, pmap.get(e.id));
                    const st = cellState(e, c);
                    // Total Salary follows whatever Basic / Allowances currently show in this row
                    const live = (k: string) => { const t = edits[e.id]?.[k]; const n = t !== undefined ? parseNum(t) : null; return typeof n === 'number' ? n : (t !== undefined ? 0 : Number((pmap.get(e.id) as any)?.[k]) || 0); };
                    const val = typed !== undefined ? typed : c.derived && (edits[e.id]?.basicSalary !== undefined || edits[e.id]?.allowances !== undefined)
                      ? String(Math.round((live('basicSalary') + live('allowances')) * 100) / 100) : shownValue(c, stored);
                    const cls = `w-full px-2 py-1.5 text-sm bg-transparent outline-none focus:ring-2 focus:ring-violet-400 rounded ${st.invalid ? 'bg-rose-100 text-rose-800' : st.dirty ? 'bg-amber-100' : stored === '' ? 'bg-slate-50/70' : ''}`;
                    const key = (ev: React.KeyboardEvent) => {
                      if (ev.key === 'Enter' || ev.key === 'ArrowDown') { ev.preventDefault(); move(ri, c.key, 1); }
                      else if (ev.key === 'ArrowUp') { ev.preventDefault(); move(ri, c.key, -1); }
                    };
                    return (
                      <td key={c.key} className="border-b border-slate-100 p-0.5">
                        {c.kind === 'select' ? (
                          <select data-cell={`${ri}:${c.key}`} className={cls} value={typed !== undefined ? typed : stored} onChange={ev => setCell(e.id, c.key, ev.target.value)} onKeyDown={key}>
                            <option value="" />{c.options?.map(o => <option key={o}>{o}</option>)}
                          </select>
                        ) : (
                          <input
                            data-cell={`${ri}:${c.key}`} className={cls} value={val} placeholder={c.kind === 'date' ? 'dd/mm/yyyy' : ''}
                            inputMode={c.kind === 'number' ? 'decimal' : undefined}
                            onChange={ev => setCell(e.id, c.key, c.upper ? ev.target.value.toUpperCase() : ev.target.value)} onKeyDown={key}
                            onFocus={ev => ev.target.select()} onPaste={ev => onPaste(ev, ri, c.key)}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className={`sticky bottom-2 z-10 flex items-center justify-between gap-3 flex-wrap rounded-xl border px-4 py-2.5 shadow-lg ${summary.cells ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
        <span className="text-sm text-slate-700">{summary.cells ? <><b>{summary.cells}</b> unsaved change(s) for <b>{summary.emps}</b> employee(s){summary.bad > 0 && <span className="text-rose-600 font-bold"> · {summary.bad} invalid</span>}</> : 'No unsaved changes'}</span>
        <span className="flex gap-2">
          <button className={btnGhost} disabled={!summary.cells} onClick={discard}><Undo2 className="h-3.5 w-3.5" />Discard</button>
          <button className={btnPrimary} disabled={saving || !summary.cells} onClick={save}><Save className="h-4 w-4" />{saving ? 'Saving…' : 'Save changes'}</button>
        </span>
      </div>
      {importing && <FormImportModal employees={employees} user={user} saveEmployees={saveEmployees} onClose={() => setImporting(false)} />}
    </div>
  );
};
