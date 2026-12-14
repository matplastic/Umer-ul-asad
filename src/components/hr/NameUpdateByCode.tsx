import React, { useMemo, useRef, useState } from 'react';
import { FileSpreadsheet, Download, Save, AlertTriangle } from 'lucide-react';
import { Employee } from '../../types';
import { logAudit } from '../../lib/hrStore';
import { readWorkbook, mapColumns, cellText, downloadSheet, downloadRows, ImportCol } from '../../lib/excelImport';
import { Modal, btnPrimary, btnGhost, hrToast, runSave } from './hrUi';

// ───────────────────────────────────────────────────────────
// Directory → "Update Names (Excel)".
// Reads an Excel / CSV with an employee CODE column and a NAME column and changes ONLY the name of
// the employee whose code matches EXACTLY. Nothing else is touched: no department, company, phone,
// passport or any other field. Codes that are not in the Directory are never added — they are listed
// as problems instead. Everything is previewed first; the HR person can untick any row.
// ───────────────────────────────────────────────────────────

const COLS: ImportCol[] = [
  { key: 'code', label: 'Employee Code', kind: 'badge', required: true, example: '1001',
    aliases: ['code', 'emp code', 'empcode', 'employee id', 'emp id', 'badge', 'badge no', 'badge number', 'badge id', 'staff no', 'staff id', 'id', 'id no', 'employee no', 'emp no'] },
  { key: 'name', label: 'Name', kind: 'text', required: true, example: 'Mohammed Ali',
    aliases: ['employee name', 'emp name', 'full name', 'staff name', 'worker name', 'name of employee'] },
];

const canonCode = (s: string) => { const t = String(s || '').trim().toLowerCase(); return /^\d+$/.test(t) ? String(Number(t)) : t; };
const cleanName = (s: string) => String(s || '').replace(/\s+/g, ' ').trim();

type Status = 'change' | 'same' | 'notfound' | 'duplicate' | 'noname';
interface Row { n: number; code: string; newName: string; emp?: Employee; status: Status }

interface Props {
  employees: Employee[];
  user?: string;
  saveEmployees?: (list: Employee[]) => void | Promise<void>;
  onClose: () => void;
}

export const NameUpdateModal: React.FC<Props> = ({ employees, user, saveEmployees, onClose }) => {
  const inp = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [off, setOff] = useState<Set<number>>(new Set());     // rows the user un-ticked
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const byCode = useMemo(() => {
    const m = new Map<string, Employee>();
    employees.forEach(e => m.set(canonCode(e.id), e));
    return m;
  }, [employees]);

  const onFile = async (file?: File) => {
    if (!file) return;
    setBusy(true); setError(''); setRows(null); setOff(new Set()); setFileName(file.name);
    try {
      const { rows: sheet } = await readWorkbook(file);
      const map = mapColumns(sheet, COLS);
      if (map.missing.length) {
        throw new Error(`Could not find the ${map.missing.map(c => `"${c.label}"`).join(' and ')} column. The first row of the sheet must have the headings "Employee Code" and "Name".`);
      }
      const seen = new Map<string, number>();
      const out: Row[] = [];
      for (let r = map.headerRow + 1; r < sheet.length; r++) {
        const line = sheet[r] || [];
        const code = cellText(line[map.index.code]).trim();
        const newName = cleanName(cellText(line[map.index.name]));
        if (!code && !newName) continue;                                 // empty row
        const key = canonCode(code);
        const emp = code ? byCode.get(key) : undefined;
        let status: Status;
        if (!code || !emp) status = 'notfound';
        else if (!newName) status = 'noname';
        else if (seen.has(key)) status = 'duplicate';
        else if (cleanName(emp.name) === newName) status = 'same';
        else status = 'change';
        if (code && emp && !seen.has(key)) seen.set(key, r + 1);
        out.push({ n: r + 1, code, newName, emp, status });
      }
      // A code that appears twice with different names is ambiguous — drop BOTH from the update.
      const dupKeys = new Set(out.filter(x => x.status === 'duplicate').map(x => canonCode(x.code)));
      out.forEach(x => { if (x.emp && dupKeys.has(canonCode(x.code)) && x.status === 'change') x.status = 'duplicate'; });
      if (!out.length) throw new Error('The sheet has no rows under the headings.');
      setRows(out);
    } catch (e: any) {
      setError(e?.message || 'Could not read this file.');
    } finally {
      setBusy(false);
      if (inp.current) inp.current.value = '';
    }
  };

  const changes = (rows || []).filter(r => r.status === 'change');
  const picked = changes.filter(r => !off.has(r.n));
  const count = (s: Status) => (rows || []).filter(r => r.status === s).length;
  const problems = (rows || []).filter(r => r.status === 'notfound' || r.status === 'duplicate' || r.status === 'noname');
  const reason: Record<Status, string> = { change: '', same: 'Already the same', notfound: 'Code not in the Directory — NOT added', duplicate: 'Code appears more than once in the sheet — skipped', noname: 'Name is blank — skipped' };

  const toggle = (n: number) => setOff(prev => { const s = new Set(prev); s.has(n) ? s.delete(n) : s.add(n); return s; });

  const apply = async () => {
    if (!picked.length) return;
    if (!saveEmployees) { hrToast('Saving is not available here', 'err'); return; }
    // Fresh copy of each employee with ONLY the name replaced.
    const updated: Employee[] = picked.map(r => ({ ...r.emp!, name: r.newName }));
    setSaving(true);
    const ok = await runSave(async () => { await saveEmployees(updated); }, `Updated ${updated.length} name${updated.length === 1 ? '' : 's'}`);
    setSaving(false);
    if (ok) {
      const sample = picked.slice(0, 8).map(r => `${r.code}: ${r.emp!.name} → ${r.newName}`).join('; ');
      logAudit(user, 'Directory', `Name update from Excel (${picked.length} name${picked.length === 1 ? '' : 's'})`, sample + (picked.length > 8 ? ` … +${picked.length - 8} more` : ''));
      onClose();
    }
  };

  const downloadCurrent = () => downloadSheet('Employee names', ['Employee Code', 'Name'], employees.map(e => [e.id, e.name]), 'Names');
  const downloadProblems = () => downloadRows('Name update — problem rows', problems.map(p => ({ Row: p.n, 'Employee Code': p.code, Name: p.newName, Problem: reason[p.status] })));

  return (
    <Modal wide title="Update names from Excel (by employee code)" onClose={onClose}
      footer={rows ? <>
        <button className={btnGhost} onClick={onClose}>Cancel</button>
        <button className={btnPrimary} disabled={!picked.length || saving} onClick={apply}>
          <Save className="h-4 w-4" />{saving ? 'Saving…' : `Update ${picked.length} name${picked.length === 1 ? '' : 's'}`}
        </button>
      </> : undefined}>
      <div className="text-xs text-slate-600 bg-violet-50 border border-violet-200 rounded-lg p-3 space-y-1">
        <p><b>Only the name is changed</b>, and only for the employee whose <b>code matches exactly</b>. Department, company, passport, phone and every other detail stay as they are. A code that is not in the Directory is never added.</p>
        <p>Your sheet needs two columns with headings: <b>Employee Code</b> and <b>Name</b>.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button className={btnPrimary} disabled={busy} onClick={() => inp.current?.click()}><FileSpreadsheet className="h-4 w-4" />{busy ? 'Reading…' : rows ? 'Choose another file' : 'Choose Excel file'}</button>
        <button className={btnGhost} onClick={downloadCurrent}><Download className="h-3.5 w-3.5" />Download current names</button>
        {fileName && <span className="text-xs text-slate-500 truncate">{fileName}</span>}
        <input ref={inp} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => onFile(e.target.files?.[0])} />
      </div>
      {error && <p className="text-sm text-rose-600 flex items-start gap-1.5"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />{error}</p>}

      {rows && (
        <>
          <div className="flex flex-wrap gap-2 text-xs font-semibold">
            <span className="px-2 py-1 rounded bg-emerald-100 text-emerald-800">{changes.length} name{changes.length === 1 ? '' : 's'} to change</span>
            <span className="px-2 py-1 rounded bg-slate-100 text-slate-600">{count('same')} already correct</span>
            {problems.length > 0 && <span className="px-2 py-1 rounded bg-amber-100 text-amber-800">{problems.length} skipped</span>}
          </div>

          {changes.length > 0 && (
            <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-[40vh] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 sticky top-0"><tr className="text-left text-slate-500">
                  <th className="p-2 w-8"><input type="checkbox" aria-label="Select all" checked={picked.length === changes.length} onChange={e => setOff(e.target.checked ? new Set() : new Set(changes.map(c => c.n)))} /></th>
                  <th className="p-2">Code</th><th className="p-2">Name now in ERP</th><th className="p-2">New name from Excel</th>
                </tr></thead>
                <tbody>
                  {changes.map(r => (
                    <tr key={r.n} className="border-t border-slate-100">
                      <td className="p-2"><input type="checkbox" aria-label={`Update ${r.code}`} checked={!off.has(r.n)} onChange={() => toggle(r.n)} /></td>
                      <td className="p-2 font-mono">{r.emp!.id}</td>
                      <td className="p-2 text-slate-500">{r.emp!.name}</td>
                      <td className="p-2 font-semibold text-slate-800">{r.newName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {changes.length === 0 && <p className="text-sm text-slate-600">Every matching name is already the same — nothing to update.</p>}

          {problems.length > 0 && (
            <details className="text-xs border border-amber-200 bg-amber-50/60 rounded-lg p-2">
              <summary className="cursor-pointer font-semibold text-amber-800">{problems.length} row{problems.length === 1 ? '' : 's'} skipped — click to see why</summary>
              <ul className="mt-2 space-y-0.5 max-h-40 overflow-y-auto">
                {problems.map(p => <li key={p.n}>Row {p.n} · code <b>{p.code || '(blank)'}</b>{p.newName ? ` · ${p.newName}` : ''} — {reason[p.status]}</li>)}
              </ul>
              <button className={btnGhost + ' mt-2'} onClick={downloadProblems}><Download className="h-3.5 w-3.5" />Download skipped rows</button>
            </details>
          )}
        </>
      )}
    </Modal>
  );
};
