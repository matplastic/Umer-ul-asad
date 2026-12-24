import React, { useMemo } from 'react';
import { Cake, Award, Users, UserCheck, CalendarOff, Inbox, FileWarning, Gavel, Siren, ChevronRight, UserPlus, FileSpreadsheet, Mail, Clock, FolderOpen, Download } from 'lucide-react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip,
} from 'recharts';
import { Employee, EmployeePunch } from '../../types';
import {
  useHRCollection, HRProfile, HRDocument, HRCase, HRRequest, HRTraining, HRPPE, HRAccidentCase, HRHoliday, HRVehicle, HRVehicleFine,
  LeaveLite, WarningLite, AccidentLite, MANDATORY_COURSES, todayStr, daysUntil, expiryState, fmtD,
} from '../../lib/hrStore';
import { chartAxisDefaults } from '../../lib/chartTokens';
import { exportMultiTablePdf } from '../../lib/exportUtils';
import { StatCard, SectionCard, btnGhost, hrToast } from './hrUi';
import { buildDocRows } from './DocumentsVault';

interface Props {
  employees: Employee[];
  employeePunches: EmployeePunch[];
  leaves: LeaveLite[];
  warnings: WarningLite[];
  accidents: AccidentLite[];
  /** People the Follow up page asks HR to look at. */
  followUps: number;
  onNavigate: (tab: string) => void;
}

/** One row per name with its share of the total. Every name stays readable, however many there are. */
const BarList: React.FC<{ data: { name: string; count: number }[]; total: number }> = ({ data, total }) => {
  const max = data[0]?.count || 1;
  if (!data.length) return <p className="text-sm text-slate-400 py-8 text-center">No employees yet.</p>;
  return (
    <ul className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
      {data.map(x => (
        <li key={x.name}>
          <div className="flex justify-between gap-3 text-xs"><span className="text-slate-700 truncate" title={x.name}>{x.name}</span>
            <span className="tabular-nums whitespace-nowrap"><b className="text-slate-900">{x.count}</b> <span className="text-slate-400">{Math.round((x.count / (total || 1)) * 100)}%</span></span></div>
          <div className="mt-1 h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-primary-600" style={{ width: `${Math.max(2, (x.count / max) * 100)}%` }} /></div>
        </li>
      ))}
    </ul>
  );
};

type Alert = { tone: 'rose' | 'amber' | 'sky'; text: string; tab: string };

export const HRDashboard: React.FC<Props> = ({ employees, employeePunches, leaves, warnings, accidents, followUps, onNavigate }) => {
  const profC = useHRCollection<HRProfile>('hrProfiles');
  const docsC = useHRCollection<HRDocument>('hrDocuments');
  const casesC = useHRCollection<HRCase>('hrCases');
  const reqC = useHRCollection<HRRequest>('hrRequests');
  const trainC = useHRCollection<HRTraining>('hrTraining');
  const ppeC = useHRCollection<HRPPE>('hrPPE');
  const accC = useHRCollection<HRAccidentCase>('hrAccidentCases');
  const holC = useHRCollection<HRHoliday>('hrHolidays');
  const vehC = useHRCollection<HRVehicle>('hrVehicles');
  const fineC = useHRCollection<HRVehicleFine>('hrVehicleFines');

  const d = useMemo(() => {
    const pm = new Map(profC.items.map(p => [p.id, p]));
    const active = employees.filter(e => { const s = pm.get(e.id)?.status; return !s || s === 'Active'; });
    const today = todayStr();
    const ago = (n: number) => todayStr(new Date(Date.now() - n * 86400000));

    // Attendance — only staff who actually use the badge machine.
    const punching = active.filter(e => !e.nonPunching);
    const punchedOn = (date: string) => new Set(employeePunches.filter(p => p.date === date).map(p => p.employeeId));
    const presentToday = punching.filter(e => punchedOn(today).has(e.id)).length;
    const trend = Array.from({ length: 14 }, (_, i) => {
      const date = ago(13 - i);
      const set = punchedOn(date);
      return { date: date.slice(5), uploaded: set.size > 0, present: punching.filter(e => set.has(e.id)).length, sunday: new Date(date + 'T00:00:00').getDay() === 0 || holC.items.some(h => h.kind !== 'Optional' && date >= h.date && date <= (h.endDate && h.endDate >= h.date ? h.endDate : h.date)) };
    }).filter(r => !r.sunday && r.uploaded);   // Sundays, Holiday Calendar days and days without an upload are hidden

    const onLeave = leaves.filter(l => l.status === 'Approved' && l.fromDate <= today && l.toDate >= today).length;
    const pendingLeave = leaves.filter(l => l.status === 'Pending').length;
    const pendingReq = reqC.items.filter(r => r.status === 'Pending').length;
    const joined30 = active.filter(e => (pm.get(e.id)?.joiningDate || '') >= ago(30)).length;
    const exited90 = employees.filter(e => { const p = pm.get(e.id); return p?.status && p.status !== 'Active' && (p.exitDate || '') >= ago(90); }).length;

    const docRows = buildDocRows(employees, profC.items, docsC.items);
    const docExpired = docRows.filter(r => expiryState(r.expiryDate) === 'expired').length;
    const docSoon = docRows.filter(r => { const x = daysUntil(r.expiryDate); return x !== null && x >= 0 && x <= 30; }).length;

    const openCases = casesC.items.filter(c => c.status !== 'Closed').length;
    const unsigned = casesC.items.filter(c => c.decision && c.decision !== 'No Action' && c.ackStatus === 'Pending').length;
    const warn30 = warnings.filter(w => w.issuedAt.slice(0, 10) >= ago(30)).length;

    const lastAcc = [...accidents].sort((a, b) => b.date.localeCompare(a.date))[0];
    const daysSinceAcc = lastAcc ? Math.max(0, -(daysUntil(lastAcc.date) ?? 0)) : null;
    const openAcc = accidents.filter(a => a.status !== 'Closed').length;
    const overdueActions = accC.items.reduce((s, c) => s + c.actions.filter(a => !a.done && (daysUntil(a.dueDate) ?? 1) < 0).length, 0);

    // Counted in people, not certificates: "331 employees" is something HR can act on.
    const validSets = MANDATORY_COURSES.map(course => new Set(trainC.items.filter(t => t.course === course && expiryState(t.expiryDate, 0) !== 'expired').map(t => t.employeeId)));
    const missingTraining = active.filter(e => validSets.some(s => !s.has(e.id))).length;
    const ppeDue = ppeC.items.filter(p => !p.returnedDate && p.replaceDueDate && (daysUntil(p.replaceDueDate) ?? 999) <= 14).length;

    // Documents by type
    const docTypes = Array.from(new Set(docRows.map(r => r.docType))).map(type => {
      const c = { type, total: 0, expired: 0, d30: 0, d60: 0, ok: 0, none: 0 };
      docRows.forEach(r => {
        if (r.docType !== type) return;
        c.total++;
        const x = daysUntil(r.expiryDate);
        if (x === null) c.none++; else if (x < 0) c.expired++; else if (x <= 30) c.d30++; else if (x <= 60) c.d60++; else c.ok++;
      });
      return c;
    }).sort((a, b) => (b.expired + b.d30) - (a.expired + a.d30) || b.total - a.total);

    // Headcount by department
    const byDept = new Map<string, number>();
    active.forEach(e => byDept.set(e.department || 'Unassigned', (byDept.get(e.department || 'Unassigned') || 0) + 1));
    const deptData = Array.from(byDept.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    // Headcount by company
    const byCompany = new Map<string, number>();
    active.forEach(e => byCompany.set(e.companyName || 'No company set', (byCompany.get(e.companyName || 'No company set') || 0) + 1));
    const companyData = Array.from(byCompany.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);

    // Needs attention
    const alerts: Alert[] = [];
    if (followUps) alerts.push({ tone: 'rose', text: `${followUps} attendance or leave problem(s) to follow up`, tab: 'followup' });
    if (docExpired) alerts.push({ tone: 'rose', text: `${docExpired} document(s) already expired`, tab: 'docs' });
    if (docSoon) alerts.push({ tone: 'amber', text: `${docSoon} document(s) expire within 30 days`, tab: 'docs' });
    if (pendingReq) alerts.push({ tone: 'amber', text: `${pendingReq} request(s) waiting for approval`, tab: 'requests' });
    if (pendingLeave) alerts.push({ tone: 'amber', text: `${pendingLeave} leave request(s) pending`, tab: 'leave' });
    if (unsigned) alerts.push({ tone: 'rose', text: `${unsigned} disciplinary letter(s) not yet signed by the employee`, tab: 'cases' });
    if (overdueActions) alerts.push({ tone: 'rose', text: `${overdueActions} accident corrective action(s) overdue`, tab: 'safety' });
    if (missingTraining) alerts.push({ tone: 'amber', text: `${missingTraining} employee(s) without all ${MANDATORY_COURSES.length} mandatory training certificates`, tab: 'safety' });
    if (ppeDue) alerts.push({ tone: 'amber', text: `${ppeDue} PPE item(s) due for replacement`, tab: 'safety' });
    const fleet = vehC.items.filter(v => v.status !== 'Sold');
    const regExp = fleet.filter(v => ['expired', 'soon'].includes(expiryState(v.registrationExpiry, 30))).length;
    const insExp = fleet.filter(v => ['expired', 'soon'].includes(expiryState(v.insuranceExpiry, 30))).length;
    const unpaidFines = fineC.items.filter(f => f.status === 'Unpaid').length;
    if (regExp) alerts.push({ tone: 'amber', text: `${regExp} vehicle registration(s) expired or expiring within 30 days`, tab: 'fleet' });
    if (insExp) alerts.push({ tone: 'amber', text: `${insExp} vehicle insurance(s) expired or expiring within 30 days`, tab: 'fleet' });
    if (unpaidFines) alerts.push({ tone: 'amber', text: `${unpaidFines} unpaid vehicle fine(s) / Salik`, tab: 'fleet' });
    active.forEach(e => {
      const p = pm.get(e.id);
      const pr = daysUntil(p?.probationEndDate); const ce = daysUntil(p?.contractEndDate);
      if (pr !== null && pr >= 0 && pr <= 30) alerts.push({ tone: 'sky', text: `${e.name}: probation ends in ${pr} day(s) — review due`, tab: 'reviews' });
      if (ce !== null && ce >= 0 && ce <= 60) alerts.push({ tone: 'sky', text: `${e.name}: contract ends ${fmtD(p!.contractEndDate)}`, tab: 'emp360' });
    });

    // Birthdays & work anniversaries in the next 14 days (and today)
    const celebrations: { name: string; kind: 'birthday' | 'anniversary'; days: number; label: string }[] = [];
    const now = new Date(); now.setHours(0, 0, 0, 0);
    let janFirst = 0;   // 1 January is usually a placeholder, not a real birthday
    active.forEach(e => {
      const p = pm.get(e.id);
      const upcoming = (iso?: string) => {
        if (!iso) return null;
        const src = new Date(iso + 'T00:00:00'); if (isNaN(src.getTime())) return null;
        let next = new Date(now.getFullYear(), src.getMonth(), src.getDate());
        if (next < now) next = new Date(now.getFullYear() + 1, src.getMonth(), src.getDate());
        return { days: Math.round((next.getTime() - now.getTime()) / 86400000), years: next.getFullYear() - src.getFullYear() };
      };
      if ((p?.dob || '').slice(5) === '01-01') janFirst++;
      const b = (p?.dob || '').slice(5) === '01-01' ? null : upcoming(p?.dob); if (b && b.days <= 14) celebrations.push({ name: e.name, kind: 'birthday', days: b.days, label: 'Birthday' });
      const a = upcoming(p?.joiningDate); if (a && a.days <= 14 && a.years >= 1) celebrations.push({ name: e.name, kind: 'anniversary', days: a.days, label: `${a.years} year${a.years > 1 ? 's' : ''} with the company` });
    });
    celebrations.sort((x, y) => x.days - y.days);

    return { janFirst, docTypes, celebrations, activeCount: active.length, presentToday, punchingCount: punching.length, trend, onLeave, pendingLeave, pendingReq, joined30, exited90,
      docExpired, docSoon, openCases, unsigned, warn30, daysSinceAcc, openAcc, deptData, companyData, alerts };
  }, [employees, employeePunches, leaves, warnings, accidents, followUps, profC.items, docsC.items, casesC.items, reqC.items, trainC.items, ppeC.items, accC.items, vehC.items, fineC.items, holC.items]);

  const total = d.activeCount;
  const exportSummary = async () => {
    try {
      await exportMultiTablePdf({
        filename: `HR_Summary_${todayStr()}`, deptLine: 'HR Department — ERP System', orientation: 'portrait',
        sections: [
          { title: 'HR Summary', subtitle: `As of ${fmtD(todayStr())}`, head: ['Measure', 'Value'], rows: [
            ['Active headcount', d.activeCount], ['Joined in the last 30 days', d.joined30], ['Left in the last 90 days', d.exited90],
            ['Present today (badge staff)', d.presentToday ? `${d.presentToday} of ${d.punchingCount}` : 'No punches yet'],
            ['On leave today', d.onLeave], ['Waiting for approval', d.pendingReq + d.pendingLeave],
            ['Documents expired', d.docExpired], ['Documents expiring within 30 days', d.docSoon],
            ['Open disciplinary cases', d.openCases], ['Open accident investigations', d.openAcc], ['Days since last accident', d.daysSinceAcc ?? '-'],
          ] },
          { title: 'Needs Attention', head: ['Item'], rows: d.alerts.map(a => [a.text]) },
          { title: 'Document Status', head: ['Document', 'On file', 'Expired', '0-30 days', '31-60 days', 'Valid', 'No date'], rows: d.docTypes.map(x => [x.type, x.total, x.expired, x.d30, x.d60, x.ok, x.none]) },
          { title: 'Headcount by Department', head: ['Department', 'Employees'], rows: d.deptData.map(x => [x.name, x.count]) },
          { title: 'Headcount by Company', head: ['Company', 'Employees'], rows: d.companyData.map(x => [x.name, x.count]) },
        ],
      });
    } catch (e) { console.error('[HRDashboard] summary PDF failed', e); hrToast('Could not create the PDF. Please try again.', 'err'); }
  };
  const actions: [string, string, React.ReactNode][] = [
    ['Add employee', 'directory', <UserPlus className="h-4 w-4" />], ['Import from Excel', 'import', <FileSpreadsheet className="h-4 w-4" />],
    ['Upload documents', 'docs', <FolderOpen className="h-4 w-4" />], ['Leave approvals', 'leave', <CalendarOff className="h-4 w-4" />],
    ['Overtime & salary', 'otcalc', <Clock className="h-4 w-4" />], ['Write a letter', 'letters', <Mail className="h-4 w-4" />],
  ];
  const rate = d.punchingCount ? Math.round((d.presentToday / d.punchingCount) * 100) : 0;
  const dot = { rose: 'bg-rose-500', amber: 'bg-amber-500', sky: 'bg-sky-500' };
  const num = (n: number, cls: string) => <td className={`px-2 text-right tabular-nums ${n ? cls : 'text-slate-300'}`}>{n}</td>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {actions.map(([label, tab, icon]) => <button key={tab} onClick={() => onNavigate(tab)} className={btnGhost}>{icon}{label}</button>)}
        <button onClick={exportSummary} className={`${btnGhost} sm:ml-auto`}><Download className="h-4 w-4" />Summary PDF</button>
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard label="Active headcount" value={d.activeCount} sub={`${d.joined30} joined in 30 days, ${d.exited90} left in 90 days`} tone="violet" icon={<Users className="h-4 w-4" />} onClick={() => onNavigate('emp360')} />
        <StatCard label="Present today" value={d.presentToday ? `${d.presentToday} / ${d.punchingCount}` : '—'} sub={d.presentToday ? `${rate}% of badge staff` : 'No punches uploaded for today yet'} tone="emerald" icon={<UserCheck className="h-4 w-4" />} onClick={() => onNavigate('attendance')} />
        <StatCard label="On leave today" value={d.onLeave} sub={`${d.pendingLeave} pending approval`} icon={<CalendarOff className="h-4 w-4" />} onClick={() => onNavigate('leave')} />
        <StatCard label="Waiting for approval" value={d.pendingReq + d.pendingLeave} sub={`${d.pendingLeave} leave, ${d.pendingReq} other requests`} tone={d.pendingReq + d.pendingLeave ? 'amber' : 'slate'} icon={<Inbox className="h-4 w-4" />} onClick={() => onNavigate(d.pendingLeave && !d.pendingReq ? 'leave' : 'requests')} />
        <StatCard label="Documents expired" value={d.docExpired} sub={`${d.docSoon} more within 30 days`} tone={d.docExpired ? 'rose' : d.docSoon ? 'amber' : 'slate'} icon={<FileWarning className="h-4 w-4" />} onClick={() => onNavigate('docs')} />
        <StatCard label="Open disciplinary cases" value={d.openCases} sub={`${d.warn30} warning(s) in 30 days`} tone={d.openCases ? 'amber' : 'slate'} icon={<Gavel className="h-4 w-4" />} onClick={() => onNavigate('cases')} />
        <StatCard label="Unsigned warning letters" value={d.unsigned} sub="waiting for the employee" tone={d.unsigned ? 'rose' : 'slate'} icon={<Mail className="h-4 w-4" />} onClick={() => onNavigate('cases')} />
        <StatCard label="Days since last accident" value={d.daysSinceAcc ?? '—'} sub={`${d.openAcc} open investigation(s)`} tone={d.openAcc || (d.daysSinceAcc !== null && d.daysSinceAcc < 30) ? 'amber' : 'emerald'} icon={<Siren className="h-4 w-4" />} onClick={() => onNavigate(d.openAcc ? 'accidents' : 'safety')} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        <div className="xl:col-span-2">
          <SectionCard title={`Needs attention (${d.alerts.length})`}>
            {d.alerts.length === 0 ? <p className="text-sm text-emerald-700 font-semibold py-6 text-center">Nothing needs action right now.</p> : (
              <ul className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {[...d.alerts].sort((a, b) => ['rose', 'amber', 'sky'].indexOf(a.tone) - ['rose', 'amber', 'sky'].indexOf(b.tone)).map((a, i) => (
                  <li key={i}><button onClick={() => onNavigate(a.tab)} className="w-full text-left flex items-center gap-2.5 text-[13px] text-slate-700 px-1 py-2.5 hover:bg-slate-50 cursor-pointer">
                    <span className={`h-2 w-2 rounded-full shrink-0 ${dot[a.tone]}`} /><span className="flex-1">{a.text}</span><ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                  </button></li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
        <div className="xl:col-span-3">
          <SectionCard title="Attendance, last 14 days" right={<span className="text-xs text-slate-500">Sundays, holidays and days without upload hidden</span>}>
            {d.trend.every(t => t.present === 0) ? <p className="text-sm text-slate-400 py-8 text-center">No punch data in the last 14 days.</p> : (
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={d.trend} margin={{ left: -14, right: 12, top: 6 }}>
                    <CartesianGrid stroke={chartAxisDefaults.gridStroke} vertical={false} />
                    <XAxis dataKey="date" stroke={chartAxisDefaults.axisStroke} fontSize={11} tickLine={false} />
                    <YAxis allowDecimals={false} stroke={chartAxisDefaults.axisStroke} fontSize={11} tickLine={false} axisLine={false} domain={[0, d.punchingCount || 'auto']} />
                    <RTooltip formatter={(v: any) => [`${v} of ${d.punchingCount}`, 'Present']} contentStyle={{ fontSize: 12, borderRadius: 4, color: '#1c2530' }} />
                    <Area type="linear" dataKey="present" stroke="var(--color-primary-600)" fill="var(--color-primary-600)" fillOpacity={0.12} strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </SectionCard>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SectionCard title="Headcount by department"><BarList data={d.deptData} total={total} /></SectionCard>
        <SectionCard title="Headcount by company"><BarList data={d.companyData} total={total} /></SectionCard>
      </div>

      <SectionCard title="Document status" right={<button onClick={() => onNavigate('docs')} className="text-xs font-semibold text-primary-700 hover:underline cursor-pointer">Open documents</button>}>
        {d.docTypes.length === 0 ? <p className="text-sm text-slate-400 py-6 text-center">No passport, visa or card details entered yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead><tr><th className="text-left px-2">Document</th>{['On file', 'Expired', '0–30 days', '31–60 days', 'Valid', 'No date'].map(h => <th key={h} className="text-right px-2">{h}</th>)}</tr></thead>
              <tbody>
                {d.docTypes.map(x => (
                  <tr key={x.type}><td className="px-2 font-semibold text-slate-800">{x.type}</td>
                    {num(x.total, 'text-slate-700')}{num(x.expired, 'text-rose-700 font-bold')}{num(x.d30, 'text-amber-700 font-bold')}{num(x.d60, 'text-slate-700')}{num(x.ok, 'text-slate-700')}{num(x.none, 'text-slate-500')}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SectionCard title="Upcoming holidays" right={<button onClick={() => onNavigate('holidays')} className="text-xs font-semibold text-primary-700 hover:underline cursor-pointer">Open calendar</button>}>
          {(() => {
            const t = todayStr();
            const next = holC.items.filter(h => (h.endDate && h.endDate >= h.date ? h.endDate : h.date) >= t).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
            if (!next.length) return <p className="text-sm text-slate-400 py-3 text-center">No holidays added yet. Add them in the Holiday Calendar.</p>;
            return <div className="space-y-2">{next.map(h => { const n = daysUntil(h.date) ?? 0; return (
              <div key={h.id} className="flex items-center justify-between gap-3 text-[13px]"><span className="font-semibold text-slate-800 truncate">{h.name}</span>
                <span className="text-xs text-slate-500 whitespace-nowrap">{fmtD(h.date)}{h.endDate && h.endDate > h.date ? ` – ${fmtD(h.endDate)}` : ''} · {n <= 0 ? 'now' : `in ${n} days`}</span></div>); })}</div>;
          })()}
        </SectionCard>
        <SectionCard title="Birthdays and anniversaries, next 14 days">
          {d.celebrations.length === 0 ? <p className="text-sm text-slate-400 py-3 text-center">Nothing in the next 14 days.</p> : (
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {d.celebrations.map((c, i) => (
                <div key={i} className="flex items-center gap-2 text-[13px]">
                  {c.kind === 'birthday' ? <Cake className="h-4 w-4 text-amber-600 shrink-0" /> : <Award className="h-4 w-4 text-primary-600 shrink-0" />}
                  <span className="font-semibold text-slate-800 truncate">{c.name}</span>
                  <span className="text-xs text-slate-500 whitespace-nowrap">{c.label}</span>
                  <span className="ml-auto text-xs text-slate-500 whitespace-nowrap">{c.days === 0 ? 'Today' : c.days === 1 ? 'Tomorrow' : `in ${c.days} days`}</span>
                </div>
              ))}
            </div>
          )}
          {d.janFirst > 0 && <p className="mt-3 text-xs text-slate-500">{d.janFirst} employee(s) have 1 January as date of birth. That is often a placeholder, so they are not listed here. Check them against the passport.</p>}
        </SectionCard>
      </div>
    </div>
  );
};
