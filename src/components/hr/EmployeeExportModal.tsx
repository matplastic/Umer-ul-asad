import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, FileText, Table2 } from 'lucide-react';
import { HRProfile } from '../../lib/hrStore';
import { EXPORT_GROUPS, EXPORT_PRESETS, FIELDS } from './employeeFields';
import {
  ExportRow, orderFields, exportEmployeesExcel, exportEmployeeExcel, exportEmployeesPdf, exportEmployeeCardPdf, exportBarsssExcel,
} from './employeeExport';
import { Modal, btnPrimary, btnGhost, hrToast } from './hrUi';

interface Props {
  rows: ExportRow[];
  /** e.g. "Ali Hassan Khan" or "47 employees in the current list" */
  scopeLabel: string;
  /** one employee → profile layout; many → table layout */
  single?: boolean;
  documents?: { docType: string; docNumber?: string; issueDate?: string; expiryDate?: string }[];
  summary?: [string, string][];
  onClose: () => void;
}

const today = () => new Date().toISOString().slice(0, 10);

export const EmployeeExportModal: React.FC<Props> = ({ rows, scopeLabel, single, documents, summary, onClose }) => {
  const allKeys = useMemo(() => FIELDS.map(f => f.key), []);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(single ? allKeys : EXPORT_PRESETS.find(p => p.id === 'contact')!.keys!));
  const [busy, setBusy] = useState(false);

  const toggle = (k: string) => setPicked(p => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const toggleGroup = (gid: string) => {
    const keys = FIELDS.filter(f => f.group === gid).map(f => f.key);
    setPicked(p => { const n = new Set(p); const all = keys.every(k => n.has(k)); keys.forEach(k => all ? n.delete(k) : n.add(k)); return n; });
  };
  const usePreset = (keys: string[] | null) => setPicked(new Set(keys ?? allKeys));

  const fields = orderFields(picked, !single);
  const list = rows.length > 1 || !single;

  const run = async (kind: 'xlsx' | 'pdf' | 'barsss') => {
    if (rows.length === 0) { hrToast('There is nobody to export', 'err'); return; }
    if (kind !== 'barsss' && picked.size === 0) { hrToast('Tick at least one field', 'err'); return; }
    setBusy(true);
    try {
      if (kind === 'barsss') {
        const r = exportBarsssExcel(rows);
        hrToast(`BARSSS sheet downloaded — ${r.complete} of ${r.total} complete (see the “Missing data” sheet)`);
      } else if (single && rows.length === 1) {
        const safe = rows[0].emp.name.replace(/[^A-Za-z0-9]+/g, '_');
        if (kind === 'xlsx') exportEmployeeExcel(rows[0], orderFields(picked, false), `Employee_${safe}.xlsx`);
        else await exportEmployeeCardPdf({ row: rows[0], fields: orderFields(picked, false), documents, summary });
        hrToast('Downloaded');
      } else {
        if (kind === 'xlsx') exportEmployeesExcel(rows, fields, `Employees_${today()}.xlsx`);
        else await exportEmployeesPdf(rows, fields, 'Employee Information', `Employees_${today()}.pdf`);
        hrToast(`Downloaded ${rows.length} employee(s)`);
      }
    } catch (e: any) {
      hrToast(`Download failed: ${e?.message || e}`, 'err');
    } finally { setBusy(false); }
  };

  return (
    <Modal wide title="Download employee information" onClose={onClose}
      footer={<>
        <span className="mr-auto text-xs text-slate-400 self-center">{rows.length} employee(s) · {picked.size} field(s)</span>
        <button className={btnGhost} disabled={busy} onClick={() => run('barsss')} title="Exact BARSSS column layout, with a Missing data sheet"><Table2 className="h-3.5 w-3.5" />BARSSS sheet</button>
        <button className={btnPrimary} disabled={busy} onClick={() => run('xlsx')}><FileSpreadsheet className="h-4 w-4" />Excel</button>
        <button className={btnPrimary} disabled={busy} onClick={() => run('pdf')}><FileText className="h-4 w-4" />PDF</button>
      </>}>
      <p className="text-sm text-slate-600">Downloading for <b>{scopeLabel}</b>. Tick only the information you need.</p>
      <div className="flex flex-wrap gap-1.5">
        {EXPORT_PRESETS.map(p => <button key={p.id} className={btnGhost} onClick={() => usePreset(p.keys)}>{p.label}</button>)}
        <button className={btnGhost} onClick={() => setPicked(new Set())}>Clear</button>
      </div>
      {list && <p className="text-[11px] text-slate-400">Badge No and Name are always included in a list so every row can be recognised.</p>}

      <div className="space-y-3">
        {EXPORT_GROUPS.map(g => {
          const fs = FIELDS.filter(f => f.group === g.id);
          const n = fs.filter(f => picked.has(f.key)).length;
          return (
            <div key={g.id} className="border border-slate-200 rounded-xl p-3">
              <label className="flex items-center gap-2 text-sm font-bold text-slate-700 cursor-pointer">
                <input type="checkbox" className="accent-violet-600" checked={n === fs.length} ref={el => { if (el) el.indeterminate = n > 0 && n < fs.length; }} onChange={() => toggleGroup(g.id)} />
                {g.label} <span className="text-[11px] font-semibold text-slate-400">{n}/{fs.length}</span>
              </label>
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1">
                {fs.map(f => (
                  <label key={f.key} className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                    <input type="checkbox" className="accent-violet-600" checked={picked.has(f.key)} onChange={() => toggle(f.key)} />{f.label}
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-slate-400">The BARSSS sheet ignores the ticks: it always has the full payroll-sheet columns, plus a “Missing data” sheet of what is still empty.</p>
    </Modal>
  );
};

// kept so callers can pass profile maps without importing HRProfile themselves
export type ExportProfileMap = Map<string, HRProfile>;
