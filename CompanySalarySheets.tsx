import React, { useMemo, useState } from 'react';
import { Download, Trash2, Eye, Building2 } from 'lucide-react';
import { Employee } from '../../types';
import { fmtAED, logAudit } from '../../lib/hrStore';
import { downloadWorkbook } from '../../lib/excelImport';
import { SalaryRun, runTotals, salarySheets } from '../../lib/salaryRuns';
import { inputCls, btnPrimary, btnGhost, StatCard, Badge, Empty, SectionCard, hrToast, useConfirm } from './hrUi';
import { UNASSIGNED } from './OrgManager';

interface Props { employees: Employee[]; runs: SalaryRun[]; month: string; onMonth: (m: string) => void; onDelete: (id: string) => Promise<void>; user?: string }

const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const fileSlug = (s: string) => s.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');

/** Page 2 of Overtime & Salary Sheet: the salary saved for each company, month by month, with a download per company. */
export const CompanySalarySheets: React.FC<Props> = ({ employees, runs, month, onMonth, onDelete, user }) => {
  const [preview, setPreview] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const { ask, node: confirmNode } = useConfirm();

  const monthRuns = useMemo(() => runs.filter(r => r.month === month).sort((a, b) => a.company.localeCompare(b.company)), [runs, month]);
  const savedMonths = useMemo(() => Array.from(new Set(runs.map(r => r.month))).sort().reverse(), [runs]);
  const missing = useMemo(() => {   // companies that have employees but nothing saved for this month yet
    const have = new Set(monthRuns.map(r => r.company));
    const cos = new Set<string>(); employees.forEach(e => { const c = (e.companyName || '').trim(); if (c) cos.add(c); });
    return Array.from(cos).filter(c => !have.has(c)).sort();
  }, [employees, monthRuns]);
  const all = monthRuns.flatMap(r => r.lines);
  const tot = runTotals(all);
  const shown = monthRuns.find(r => r.id === preview) || null;
  const lines = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (shown?.lines || []).filter(l => !t || `${l.name} ${l.empId}`.toLowerCase().includes(t));
  }, [shown, q]);

  const download = (list: SalaryRun[], label: string) => {
    if (!list.length) { hrToast('Nothing saved to download for this month', 'err'); return; }
    downloadWorkbook(`Salary_${month}_${label}.xlsx`, salarySheets(month, list, monthName(month)));
    logAudit(user, 'Overtime & salary sheet', `Downloaded saved salary sheet (${label})`, month);
  };
  const del = async (r: SalaryRun) => {
    if (!(await ask(`Delete the saved ${monthName(month)} salary sheet of ${r.company} (${r.lines.length} employees)? You can upload the attendance sheet again to rebuild it.`))) return;
    try { await onDelete(r.id); if (preview === r.id) setPreview(null); logAudit(user, 'Overtime & salary sheet', `Deleted saved salary sheet of ${r.company}`, month); hrToast('Deleted'); }
    catch { hrToast('Could not delete — try again', 'err'); }
  };

  return (
    <div className="space-y-4">
      {confirmNode}
      <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
        <span className="text-xs font-bold uppercase text-slate-400">Salary month</span>
        <input type="month" className={inputCls + ' !w-auto'} value={month} onChange={e => { onMonth(e.target.value); setPreview(null); }} />
        {savedMonths.length > 0 && <select className={inputCls + ' !w-auto'} value="" onChange={e => { if (e.target.value) { onMonth(e.target.value); setPreview(null); } }}>
          <option value="">Jump to a saved month…</option>{savedMonths.map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select>}
        <button className={btnPrimary + ' ml-auto'} disabled={!monthRuns.length} onClick={() => download(monthRuns, 'All_companies')}><Download className="h-4 w-4" />Download all companies (one Excel)</button>
      </div>

      {monthRuns.length === 0 ? (
        <SectionCard><Empty text={`No salary saved for ${monthName(month)} yet. Go to “Calculate & save”, upload the attendance Excel and press “Save to ${monthName(month)}”.`} /></SectionCard>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <StatCard label="Companies saved" value={monthRuns.length} sub={monthName(month)} tone="violet" icon={<Building2 className="h-4 w-4" />} />
            <StatCard label="Employees" value={tot.n} sub={`${tot.withOt} with overtime`} tone="slate" />
            <StatCard label="Total overtime pay" value={fmtAED(tot.ot)} tone="amber" />
            <StatCard label="Absence & unpaid leave" value={`− ${fmtAED(tot.absence)}`} tone="rose" />
            <StatCard label="Total net salaries" value={fmtAED(tot.net)} tone="emerald" />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase text-slate-400 border-b border-slate-100">
                <th className="px-3 py-2">Company</th><th className="px-3 py-2 text-right">Employees</th><th className="px-3 py-2 text-right">With overtime</th><th className="px-3 py-2 text-right">Overtime pay</th>
                <th className="px-3 py-2 text-right">Absence deduction</th><th className="px-3 py-2 text-right">Net salaries</th><th className="px-3 py-2">Overtime period · file · last updated</th><th className="px-3 py-2" />
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {monthRuns.map(r => { const t = runTotals(r.lines); return (
                  <tr key={r.id} className={preview === r.id ? 'bg-violet-50/50' : ''}>
                    <td className="px-3 py-2 font-semibold text-slate-800">{r.company === UNASSIGNED ? <span className="text-slate-500">{r.company}</span> : r.company}</td>
                    <td className="px-3 py-2 text-right">{t.n}</td><td className="px-3 py-2 text-right">{t.withOt}</td>
                    <td className="px-3 py-2 text-right">{fmtAED(t.ot)}</td><td className="px-3 py-2 text-right text-rose-700">{t.absence ? `− ${fmtAED(t.absence)}` : '—'}</td>
                    <td className="px-3 py-2 text-right font-black">{fmtAED(t.net)}</td>
                    <td className="px-3 py-2 text-[11px] text-slate-500">{r.otPeriod} · {r.sources.join(', ')} · {new Date(r.updatedAt).toLocaleString('en-GB')}{r.updatedBy ? ` · ${r.updatedBy}` : ''}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button className={btnGhost} onClick={() => { setPreview(preview === r.id ? null : r.id); setQ(''); }}><Eye className="h-3.5 w-3.5" />View</button>{' '}
                      <button className={btnPrimary} onClick={() => download([r], fileSlug(r.company))}><Download className="h-3.5 w-3.5" />Excel</button>{' '}
                      <button className={btnGhost} onClick={() => del(r)} title="Delete this saved sheet"><Trash2 className="h-3.5 w-3.5 text-rose-600" /></button>
                    </td>
                  </tr>); })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {missing.length > 0 && monthRuns.length > 0 && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Nothing saved yet for {monthName(month)}: {missing.map(c => <Badge key={c} tone="amber">{c}</Badge>)}</div>
      )}

      {shown && (
        <SectionCard title={`${shown.company} — ${monthName(month)}`} right={<input className={inputCls + ' !w-52'} placeholder="Search name / badge…" value={q} onChange={e => setQ(e.target.value)} />}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase text-slate-400 border-b border-slate-100">
                <th className="px-3 py-2">Employee</th><th className="px-3 py-2 text-right">Basic</th><th className="px-3 py-2 text-right">Allowances</th><th className="px-3 py-2 text-right">OT hours</th>
                <th className="px-3 py-2 text-right">Overtime pay</th><th className="px-3 py-2 text-right">Absent / unpaid</th><th className="px-3 py-2 text-right">Absence deduction</th><th className="px-3 py-2 text-right">Other ded.</th><th className="px-3 py-2 text-right">Net salary</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {lines.map(l => (
                  <tr key={l.empId}>
                    <td className="px-3 py-2"><div className="font-semibold text-slate-800">{l.name}</div><div className="text-[11px] text-slate-400">{l.empId}{l.department ? ` · ${l.department}` : ''} · {l.staff}{l.remarks ? ` · ${l.remarks}` : ''}</div></td>
                    <td className="px-3 py-2 text-right">{fmtAED(l.basic)}</td><td className="px-3 py-2 text-right">{l.allowances ? fmtAED(l.allowances) : '—'}</td>
                    <td className="px-3 py-2 text-right">{l.normalOtHours + l.offHours || '—'}</td><td className="px-3 py-2 text-right">{l.otTotal ? fmtAED(l.otTotal) : '—'}</td>
                    <td className="px-3 py-2 text-right text-xs">{l.absentDays || l.unpaidLeaveDays ? `${l.absentDays} / ${l.unpaidLeaveDays}` : '—'}</td>
                    <td className="px-3 py-2 text-right text-rose-700">{l.absenceDeduction ? `− ${fmtAED(l.absenceDeduction)}` : '—'}</td>
                    <td className="px-3 py-2 text-right">{l.deductions ? fmtAED(l.deductions) : '—'}</td><td className="px-3 py-2 text-right font-black">{fmtAED(l.net)}</td>
                  </tr>
                ))}
                {lines.length === 0 && <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-400">No match.</td></tr>}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}
    </div>
  );
};
