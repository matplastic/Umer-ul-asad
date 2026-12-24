// Month register: every employee and every day of the month (or of the salary period) on one page.
import React, { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Loader2, TriangleAlert } from 'lucide-react';
import { Employee, EmployeePunch } from '../../types';
import { fmtD, HRHoliday, HRProfile, LeaveLite, logAudit, monthStr, todayStr, useHRCollection } from '../../lib/hrStore';
import { AttendanceData, buildRegister, CODE_LABEL, datesBetween, DayCode, indexAttendance, isLeaveCode, isSunday, RegisterRow } from '../../lib/attendanceRegister';
import { downloadRegister } from '../../lib/registerExcel';
import { DEFAULT_OT_RULES, OvertimeRules, otWindow } from '../../lib/overtimeEngine';
import { dbGetEmployeePunchesInRange } from '../../lib/firebaseService';
import { Pager, usePager } from '../ui/Pager';
import { matchOrg, OrgFilters } from './OrgManager';
import { btnPrimary, Empty, hrToast, inputCls, SearchBox } from './hrUi';

interface Props {
  employees: Employee[];
  leaves: LeaveLite[];
  medicals: AttendanceData['medicals'];
  siteDeployed: AttendanceData['siteDeployed'];
  holidays: HRHoliday[];
  profiles: Map<string, HRProfile>;
  user?: string;
  /** HR Administration sees names and badges only. */
  showOrg: boolean;
}

const tone = (c: DayCode) =>
  c === 'A' ? 'bg-rose-100 text-rose-800 font-bold' : c === '1' ? 'bg-amber-100 text-amber-900 font-bold' : isLeaveCode(c) ? 'bg-amber-50 text-amber-800'
    : c === 'M' ? 'bg-indigo-50 text-indigo-800' : c === 'S' ? 'bg-sky-50 text-sky-800' : c === 'P' ? 'text-emerald-700' : 'bg-slate-50 text-slate-400';
const LEGEND: Exclude<DayCode, ''>[] = ['P', '1', 'A', 'AL', 'SL', 'UL', 'EL', 'OL', 'M', 'S', 'H', 'O', 'NP', '-'];
const time = (t?: string) => (t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : 'missing');

export const MonthRegister: React.FC<Props> = ({ employees, leaves, medicals, siteDeployed, holidays, profiles, user, showOrg }) => {
  const rulesC = useHRCollection<OvertimeRules>('hrOvertimeRules');
  const startDay = rulesC.items.find(r => r.id === 'rules')?.otStartDay ?? DEFAULT_OT_RULES.otStartDay;
  const [month, setMonth] = useState(monthStr());
  const [salaryPeriod, setSalaryPeriod] = useState(false);
  const [q, setQ] = useState('');
  const [company, setCompany] = useState('All');
  const [dept, setDept] = useState('All');
  const [absentOnly, setAbsentOnly] = useState(false);
  const [punches, setPunches] = useState<EmployeePunch[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  const range = otWindow(month, salaryPeriod ? startDay : 1);
  useEffect(() => {
    let stale = false;
    setPunches(null); setFailed(false);
    dbGetEmployeePunchesInRange(range.from, range.to)
      .then(list => { if (!stale) setPunches(list); })
      .catch(err => { console.error('[MonthRegister] punches not loaded', err); if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, [range.from, range.to, attempt]);

  const dates = useMemo(() => datesBetween(range.from, range.to), [range.from, range.to]);
  const index = useMemo(() => indexAttendance({ punches: punches || [], leaves, medicals, siteDeployed, holidays, profiles }), [punches, leaves, medicals, siteDeployed, holidays, profiles]);
  const rows = useMemo(() => buildRegister(employees, dates, index), [employees, dates, index]);
  const recorded = useMemo(() => new Set(index.recorded), [index]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter(r => matchOrg(r.employee, company, dept))
      .filter(r => !s || r.employee.name.toLowerCase().includes(s) || r.employee.id.toLowerCase().includes(s))
      .filter(r => !absentOnly || r.totals.absent > 0);
  }, [rows, q, company, dept, absentOnly]);
  const { rows: page, pager } = usePager<RegisterRow>(shown, `${month}|${salaryPeriod}|${q}|${company}|${dept}|${absentOnly}`);

  const holidaySet = (d: string) => holidays.some(h => h.kind !== 'Optional' && d >= h.date && d <= (h.endDate && h.endDate >= h.date ? h.endDate : h.date));
  const notUploaded = dates.filter(d => d < todayStr() && !recorded.has(d) && !isSunday(d) && !holidaySet(d));
  const monthName = new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  const exportExcel = async () => {
    setBusy(true);
    try {
      await downloadRegister({
        rows: shown, dates, notUploaded, withOrg: showOrg,
        title: `Attendance register, ${fmtD(range.from)} to ${fmtD(range.to)}`,
        fileName: `Attendance_register_${month}${salaryPeriod ? '_salary_period' : ''}.xlsx`,
      });
      logAudit(user, 'Attendance', `Exported the attendance register ${range.from} to ${range.to}`);
    } catch (e) { console.error('[MonthRegister] export failed', e); hrToast('The Excel file could not be made. Try again.', 'err'); }
    finally { setBusy(false); }
  };

  const total = '!px-2 py-1.5 text-right tabular-nums';
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" aria-label="Month" className={`${inputCls} !w-auto`} value={month} onChange={e => { if (e.target.value) setMonth(e.target.value); }} />
        {startDay > 1 && (
          <select aria-label="Period" className={`${inputCls} !w-auto`} value={salaryPeriod ? 'salary' : 'month'} onChange={e => setSalaryPeriod(e.target.value === 'salary')}>
            <option value="month">1st to end of month</option>
            <option value="salary">Salary period, {startDay} to {startDay - 1}</option>
          </select>
        )}
        <SearchBox value={q} onChange={setQ} placeholder="Name or badge" />
        {showOrg && <OrgFilters employees={employees} company={company} dept={dept} onCompany={setCompany} onDept={setDept} />}
        <label className="flex items-center gap-1.5 text-sm text-slate-700"><input type="checkbox" className="accent-violet-600" checked={absentOnly} onChange={e => setAbsentOnly(e.target.checked)} />With absences only</label>
        <button type="button" className={`${btnPrimary} sm:ml-auto`} disabled={busy || !punches || !shown.length} onClick={exportExcel}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}Excel
        </button>
      </div>

      {failed ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <TriangleAlert className="h-4 w-4 shrink-0" />The attendance of {monthName} could not be loaded.
          <button type="button" className="font-semibold underline cursor-pointer" onClick={() => setAttempt(n => n + 1)}>Try again</button>
        </div>
      ) : !punches ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" />Loading {monthName}</div>
      ) : (
        <>
          {notUploaded.length > 0 && (
            <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
              <TriangleAlert className="h-4 w-4 mt-0.5 shrink-0" />
              <span>No attendance was uploaded for {notUploaded.length === 1 ? '1 day' : `${notUploaded.length} days`}: {notUploaded.map(d => Number(d.slice(8))).join(', ')}. Nobody is counted absent on {notUploaded.length === 1 ? 'it' : 'them'}.</span>
            </p>
          )}
          {shown.length === 0 ? <Empty text="No employee matches." /> : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="relative overflow-x-auto">
                <table className="w-full text-xs border-separate border-spacing-0">
                  <thead><tr className="bg-slate-50">
                    <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left font-semibold text-slate-600 border-r border-slate-200">Employee</th>
                    {['Present', 'Absent', 'Leave', 'Medical', 'Site'].map(h => <th key={h} className="!px-2 py-2 text-right font-semibold text-slate-600">{h}</th>)}
                    {dates.map(d => (
                      <th key={d} title={fmtD(d)} className={`!px-0 py-1 text-center font-semibold min-w-7 ${isSunday(d) || holidaySet(d) ? 'text-slate-400' : 'text-slate-600'}`}>
                        <span className="block font-normal">{new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'narrow' })}</span>{Number(d.slice(8))}
                      </th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {page.map(r => (
                      <tr key={r.employee.id} data-testid={`register-${r.employee.id}`}>
                        <td className="sticky left-0 z-10 bg-white px-3 py-1.5 border-t border-r border-slate-200 min-w-36 max-w-52">
                          <div className="font-semibold text-slate-900 truncate" title={r.employee.name}>{r.employee.name}</div><div className="text-slate-500">{r.employee.id}</div>
                        </td>
                        <td className={`${total} border-t border-slate-200 text-slate-700`}>{r.totals.present}</td>
                        <td className={`${total} border-t border-slate-200 ${r.totals.absent ? 'font-bold text-rose-700' : 'text-slate-400'}`}>{r.totals.absent}</td>
                        {[r.totals.leave, r.totals.medical, r.totals.site].map((n, i) => <td key={i} className={`${total} border-t border-slate-200 ${n ? 'text-slate-700' : 'text-slate-400'}`}>{n}</td>)}
                        {r.codes.map((c, i) => {
                          const p = index.punchesOn(r.employee.id, dates[i]);
                          return (
                            <td key={dates[i]} className="!p-px border-t border-slate-100 text-center"
                              title={`${fmtD(dates[i])}: ${c ? CODE_LABEL[c] : 'nothing uploaded'}${p ? `, in ${time(p.in)}, out ${time(p.out)}` : ''}`}>
                              <span className={`flex h-7 items-center justify-center rounded ${c ? tone(c) : ''}`}>{c}</span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager {...pager} />
            </div>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600">
            {LEGEND.map(c => <span key={c} className="inline-flex items-center gap-1.5"><span className={`inline-flex h-5 min-w-6 items-center justify-center rounded px-1 ${tone(c)}`}>{c}</span>{CODE_LABEL[c]}</span>)}
          </div>
        </>
      )}
    </div>
  );
};
