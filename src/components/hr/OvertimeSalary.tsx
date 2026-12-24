import React, { useMemo, useRef, useState } from 'react';
import { Upload, Download, Settings2, FileSpreadsheet, AlertTriangle, CheckCircle2, Clock, Search, Users } from 'lucide-react';
import { Employee } from '../../types';
import { useHRCollection, HRProfile, HRHoliday, HRRequest, PayrollLite, LeaveLite, loanDueIn, fmtAED, fmtD, logAudit, monthStr } from '../../lib/hrStore';
import {
  DEFAULT_OT_RULES, OvertimeRules, parseAttendanceSheet, groupByEmployee, calcEmployeeMonth, otWindow, latestPay, minToClock, hourlyBasic, EmployeeMonth, ParsedSheet,
} from '../../lib/overtimeEngine';
import { readWorkbook, downloadWorkbook, downloadSheet, MatchResult } from '../../lib/excelImport';
import { EmployeeSearchSelect } from './EmployeeSearchSelect';
import { OrgFilters, matchOrg, UNASSIGNED } from './OrgManager';
import { isActive } from './employeeFields';
import { SalaryRun, SalaryLine, planSave } from '../../lib/salaryRuns';
import { CompanySalarySheets } from './CompanySalarySheets';
import { Modal, Field, inputCls, btnPrimary, btnGhost, StatCard, Badge, Empty, SectionCard, runSave, hrToast } from './hrUi';

interface Props { employees: Employee[]; payroll: PayrollLite[]; leaves: LeaveLite[]; user?: string }

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const num = (s: string) => { const n = parseFloat(s); return isNaN(n) ? 0 : n; };
const defaultMonth = () => { const d = new Date(); if (d.getDate() <= 12) d.setMonth(d.getMonth() - 1); return monthStr(d); };
const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

interface Edit { basic?: string; allowances?: string; deductions?: string; nOt?: string; oOt?: string }
type Basis = 'sheet' | 'white' | 'missing';   // sheet = punches used · white = no punching, leave records only · missing = blue collar not in the sheet
const collarOf = (p?: HRProfile) => (p as { collar?: string } | undefined)?.collar || '';
const NOT_MATCHED = '(Not matched)';
const r2 = (n: number) => Math.round(n * 100) / 100;
const clockToMin = (v: string): number | null => { const m = /^(\d{1,2}):(\d{2})/.exec(v || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const sheetName = (s: string, used: Set<string>) => { let b = (s.replace(/[\\/?*[\]:]/g, ' ').trim() || 'Sheet').slice(0, 28), n = b, i = 2; while (used.has(n.toLowerCase())) n = `${b.slice(0, 26)} ${i++}`; used.add(n.toLowerCase()); return n; };

export const OvertimeSalary: React.FC<Props> = ({ employees, payroll, leaves, user }) => {
  const rulesC = useHRCollection<OvertimeRules>('hrOvertimeRules');
  const runsC = useHRCollection<SalaryRun>('hrSalaryRuns');
  const [view, setView] = useState<'calc' | 'sheets'>('calc');
  const [saveOpen, setSaveOpen] = useState(false);
  const [incNonPunch, setIncNonPunch] = useState(true);
  const [incMissing, setIncMissing] = useState(false);
  const profC = useHRCollection<HRProfile>('hrProfiles');
  const holC = useHRCollection<HRHoliday>('hrHolidays');
  const reqC = useHRCollection<HRRequest>('hrRequests');
  const rules: OvertimeRules = { ...DEFAULT_OT_RULES, ...(rulesC.items.find(r => r.id === 'rules') || {}) };

  const [month, setMonth] = useState(defaultMonth());
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ParsedSheet | null>(null);
  const [rawRows, setRawRows] = useState<any[][] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [fixes, setFixes] = useState<Record<string, { inMin?: number | null; outMin?: number | null }>>({});   // punches typed in by hand, key = employee|date
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [company, setCompany] = useState('All');
  const [dept, setDept] = useState('All');
  const [staff, setStaff] = useState<'all' | 'blue' | 'white'>('all');
  const [show, setShow] = useState<'all' | 'ot' | 'noot' | 'check'>('all');
  const [q, setQ] = useState('');
  const [rematch, setRematch] = useState<Set<string>>(new Set());

  const pmap = useMemo(() => new Map(profC.items.map(p => [p.id, p])), [profC.items]);
  const emap = useMemo(() => new Map(employees.map(e => [e.id, e])), [employees]);

  const load = async (file: File | undefined | null, forMonth = month) => {
    if (!file) return;
    setError(null); setPicked({}); setEdits({}); setFixes({});
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) { setError('Please choose an Excel (.xlsx / .xls) or .csv file.'); return; }
    try {
      const { rows } = await readWorkbook(file);
      const p = parseAttendanceSheet(rows, { month: forMonth });
      if (!p.days.length) { setParsed(null); setError(p.issues[0] || 'No attendance rows were found.'); return; }
      // pick the month the sheet is about (unless it is a day-number grid, which needs the month chosen first)
      let m = forMonth;
      if (p.layout !== 'grid') {
        if (p.maxDate) m = p.maxDate.slice(0, 7);          // overtime runs 16th → 15th, so the salary month is the month the sheet ends in
      }
      setMonth(m); setFileName(file.name); setRawRows(rows); setParsed(p);
    } catch (e: any) { setParsed(null); setError(e?.message || 'Could not read that file.'); }
  };
  const changeMonth = (m: string) => {            // a grid sheet depends on the month: read it again
    setMonth(m);
    if (parsed?.layout === 'grid' && rawRows) setParsed(parseAttendanceSheet(rawRows, { month: m }));
  };

  const win = otWindow(month, rules.otStartDay);                               // overtime period (e.g. 16 Oct → 15 Nov)
  const monthDays = useMemo(() => (parsed?.days || []).filter(d => d.date >= win.from && d.date <= win.to), [parsed, month, win.from, win.to]);
  const outside = (parsed?.days.length || 0) - monthDays.length;

  const sheetEmps = useMemo(() => groupByEmployee(monthDays, employees.map(e => ({ id: e.id, name: e.name, department: e.department }))), [monthDays, employees]);

  const rows = useMemo(() => {
    const out = sheetEmps.map(se => {
      const auto = ['badge', 'name'].includes(se.match.status) ? se.match.emp?.id : undefined;
      const empId = picked[se.key] ?? auto ?? '';
      return { se, empId };
    });
    // the same person twice in the sheet (badge row + name row) → merge their days
    const merged = new Map<string, { keys: string[]; se: typeof sheetEmps[0]; empId: string; days: typeof monthDays }>();
    out.forEach(({ se, empId }) => {
      const k = empId || `u:${se.key}`;
      const cur = merged.get(k);
      if (cur) { cur.days = [...cur.days, ...se.days]; cur.keys.push(se.key); } else merged.set(k, { keys: [se.key], se, empId, days: [...se.days] });
    });
    // everybody on the employee list who is NOT in the sheet (white collar / no punching, or simply missing) still gets a salary line
    const inSheet = new Set(Array.from(merged.values()).map(m => m.empId).filter(Boolean));
    employees.forEach(e => {
      if (inSheet.has(e.id) || !isActive(e, pmap)) return;
      const se = { key: `e:${e.id}`, badge: e.id, name: e.name, dept: e.department, days: [], match: { status: 'badge', emp: { id: e.id, name: e.name, department: e.department }, candidates: [] } as MatchResult };
      merged.set(e.id, { keys: [se.key], se, empId: e.id, days: [] });
    });
    const sheetCover = parsed?.maxDate && parsed.maxDate >= win.from ? parsed.maxDate : win.to;
    return Array.from(merged.values()).map(m => {
      const emp = emap.get(m.empId);
      const prof = m.empId ? pmap.get(m.empId) : undefined;
      const pay = m.empId ? latestPay(m.empId, payroll, month) : { basic: 0, allowances: 0 };
      const loanDue = m.empId ? reqC.items.filter(r => r.employeeId === m.empId).reduce((s, r) => s + loanDueIn(r, month), 0) : 0;
      const ed = edits[m.empId || m.keys[0]] || {};
      const basic = ed.basic !== undefined ? num(ed.basic) : (prof?.basicSalary ?? pay.basic);
      const allowances = ed.allowances !== undefined ? num(ed.allowances) : (prof?.allowances ?? pay.allowances);
      const deductions = ed.deductions !== undefined ? num(ed.deductions) : Math.round(loanDue * 100) / 100;
      const white = !!emp?.nonPunching || collarOf(prof) === 'White Collar';
      const hasPunches = m.days.length > 0;
      const leaveOnly = !!emp && (!!emp.nonPunching || !hasPunches);        // no punching → only approved leave is deducted, never "absent"
      const basis: Basis = !leaveOnly ? 'sheet' : white ? 'white' : 'missing';
      const joined = prof?.joiningDate && /^\d{4}-\d{2}-\d{2}$/.test(prof.joiningDate) ? prof.joiningDate : undefined;
      const left = prof?.status && prof.status !== 'Active' && prof.exitDate && /^\d{4}-\d{2}-\d{2}$/.test(prof.exitDate) ? prof.exitDate : undefined;
      const fixKey = m.empId || m.keys[0];
      const fixedDays = m.days.map(d => { const f = fixes[`${fixKey}|${d.date}`]; return f ? { ...d, inMin: f.inMin !== undefined ? f.inMin : d.inMin, outMin: f.outMin !== undefined ? f.outMin : d.outMin, hours: null } : d; });
      const calc: EmployeeMonth | null = m.empId ? calcEmployeeMonth({
        employeeId: m.empId, month, days: fixedDays, basic, allowances, deductions, rules, holidays: holC.items, leaves,
        coverUntil: leaveOnly ? win.to : sheetCover, absenceMode: leaveOnly ? 'leaveOnly' : 'punch', employedFrom: joined, employedUntil: left,
        otFrom: win.from, otTo: win.to, manualNormalOt: leaveOnly ? num(ed.nOt || '') : 0, manualOffOt: leaveOnly ? num(ed.oOt || '') : 0,
      }) : null;
      const org = emp ? ((emp.companyName || '').trim() || UNASSIGNED) : NOT_MATCHED;
      return { ...m, emp, prof, white, basis, org, basic, allowances, deductions, calc, basicFrom: ed.basic !== undefined ? 'typed' : prof?.basicSalary ? 'profile' : pay.basic ? 'last payroll' : 'missing', loanDue, edKey: m.empId || m.keys[0] };
    }).sort((a, b) => {
      const ra = a.org === NOT_MATCHED ? 2 : a.org === UNASSIGNED ? 1 : 0, rb = b.org === NOT_MATCHED ? 2 : b.org === UNASSIGNED ? 1 : 0;
      return ra - rb || a.org.localeCompare(b.org) || (a.se.name || a.se.badge).localeCompare(b.se.name || b.se.badge);
    });
  }, [sheetEmps, picked, edits, fixes, emap, pmap, payroll, reqC.items, rules, holC.items, leaves, month, parsed, employees, win.from, win.to]);

  const needsCheck = (r: typeof rows[number]) => !r.calc || !(r.basic > 0) || r.basis === 'missing' || r.calc.missingPunchDays > 0 || r.calc.days.some(d => d.note.startsWith('CHECK'));
  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter(r => {
      if ((company !== 'All' || dept !== 'All') && (!r.emp || !matchOrg(r.emp, company, dept))) return false;
      if (staff === 'white' && !r.white) return false;
      if (staff === 'blue' && (r.white || !r.emp)) return false;
      if (show === 'ot' && !((r.calc?.otTotal || 0) > 0)) return false;
      if (show === 'noot' && (!r.calc || r.calc.otTotal > 0)) return false;
      if (show === 'check' && !needsCheck(r)) return false;
      if (t && !`${r.emp?.name || ''} ${r.se.name} ${r.se.badge} ${r.emp?.id || ''}`.toLowerCase().includes(t)) return false;
      return true;
    });
  }, [rows, company, dept, staff, show, q]);

  const ok = visible.filter(r => r.calc);
  const unmatched = rows.filter(r => !r.calc);
  const noBasic = ok.filter(r => !(r.basic > 0));
  const notInSheet = ok.filter(r => r.basis === 'missing');
  const totals = ok.reduce((s, r) => ({ ot: s.ot + r.calc!.otTotal, net: s.net + r.calc!.net, nOt: s.nOt + r.calc!.normalOtHours, sOt: s.sOt + r.calc!.offHours, ded: s.ded + r.calc!.absenceDeduction, withOt: s.withOt + (r.calc!.otTotal > 0 ? 1 : 0) }), { ot: 0, net: 0, nOt: 0, sOt: 0, ded: 0, withOt: 0 });
  const flagged = ok.flatMap(r => r.calc!.days.filter(d => d.status === 'MISSING_PUNCH' || d.note.startsWith('CHECK')).map(d => ({ r, d })));
  const groups = useMemo(() => { const m = new Map<string, { n: number; ot: number; net: number }>(); visible.forEach(r => { const g = m.get(r.org) || { n: 0, ot: 0, net: 0 }; g.n++; g.ot += r.calc?.otTotal || 0; g.net += r.calc?.net || 0; m.set(r.org, g); }); return m; }, [visible]);
  const open = rows.find(r => r.edKey === openKey);
  const setEdit = (key: string, patch: Edit) => setEdits(p => ({ ...p, [key]: { ...(p[key] || {}), ...patch } }));

  const fixCount = (k: string) => Object.keys(fixes).filter(x => x.startsWith(k + '|')).length;
  const partMonth = (r: typeof rows[number]) => r.calc?.notEmployedDays ? `Part period: ${r.prof?.joiningDate && r.prof.joiningDate > win.from ? `joined ${fmtD(r.prof.joiningDate)}` : ''}${r.prof?.exitDate && r.prof.status !== 'Active' && r.prof.exitDate < win.to ? ` left ${fmtD(r.prof.exitDate)}` : ''} — ${r.calc.notEmployedDays} day(s) not employed, ${fmtAED(r.calc.notEmployedDeduction)} not paid`.replace(/ {2,}/g, ' ') : '';
  const remarksOf = (r: typeof rows[number]) => [partMonth(r), fixCount(r.edKey) ? `${fixCount(r.edKey)} punch(es) adjusted manually` : '', r.calc && r.calc.missingPunchDays ? `${r.calc.missingPunchDays} missing punch day(s)` : '', !(r.basic > 0) ? 'BASIC SALARY MISSING' : '', r.basis === 'missing' ? 'Not in attendance sheet' : '', (edits[r.edKey]?.nOt || edits[r.edKey]?.oOt) ? `Overtime typed by hand (${num(edits[r.edKey]?.nOt || '')} h normal, ${num(edits[r.edKey]?.oOt || '')} h ${DAYS[rules.weeklyOffDay]})` : ''].filter(Boolean).join('; ');
  const toLine = (r: typeof rows[number]): SalaryLine => { const c = r.calc!; return {
    empId: r.emp!.id, name: r.emp!.name, department: r.emp!.department || '', company: r.org, staff: r.white ? 'White collar' : 'Blue collar',
    attendance: r.basis === 'sheet' ? 'Punch sheet' : r.basis === 'white' ? 'No punching (leave records only)' : 'Not in sheet (leave records only)',
    basic: r.basic, allowances: r.allowances, daysWorked: c.daysWorked, normalOtHours: c.normalOtHours, offHours: c.offHours, hourly: c.hourly,
    normalOtAmount: c.normalOtAmount, offAmount: c.offAmount, otTotal: c.otTotal, absentDays: c.absentDays, unpaidLeaveDays: c.unpaidLeaveDays, absenceDeduction: c.absenceDeduction,
    deductions: r.deductions, gross: c.gross, net: c.net, remarks: remarksOf(r), source: fileName, savedAt: '',
  }; };
  // Everything calculated is saved per COMPANY for this salary month — whatever companies the sheet contains. The display filters do not matter here.
  const savePlan = useMemo(() => {
    if (!parsed) return null;
    const withCalc = rows.filter(r => r.calc && r.emp);
    const cos = new Set(withCalc.filter(r => r.basis === 'sheet').map(r => r.org));
    const pick = withCalc.filter(r => r.basis === 'sheet' || (cos.has(r.org) && ((r.basis === 'white' && incNonPunch) || (r.basis === 'missing' && incMissing))));
    const lines = pick.map(toLine);
    const plan = planSave(runsC.items, month, lines, { source: fileName, otPeriod: `${win.from} → ${win.to}`, by: user || 'HR' });
    const per = new Map<string, number>(); lines.forEach(l => per.set(l.company, (per.get(l.company) || 0) + 1));
    return { lines, plan, per, noBasic: pick.filter(r => !(r.basic > 0)).length, skipped: rows.filter(r => !r.emp).length, notSaved: withCalc.length - pick.length };
  }, [rows, parsed, incNonPunch, incMissing, runsC.items, month, fileName, win.from, win.to, edits]);
  const doSave = async () => {
    if (!savePlan || !savePlan.lines.length) return;
    const { plan } = savePlan;
    const done = await runSave(async () => { for (const r of plan.save) await runsC.save(r); for (const id of plan.remove) await runsC.remove(id); },
      `Saved ${savePlan.lines.length} employee(s) in ${savePlan.per.size} compan${savePlan.per.size === 1 ? 'y' : 'ies'} for ${monthName(month)}`);
    if (done) { logAudit(user, 'Overtime & salary sheet', `Saved ${monthName(month)} salary: ${plan.added} new, ${plan.updated} updated, ${savePlan.per.size} compan(ies)`, fileName); setSaveOpen(false); }
  };

  const exportXlsx = () => {
    if (!ok.length) { hrToast('Nothing to export yet', 'err'); return; }
    const HEAD = ['Badge No', 'Employee', 'Company', 'Department', 'Staff type', 'Attendance', 'Basic', 'Allowances', 'Days worked', 'Normal OT hours', 'Weekly-off hours (after break)', 'Hourly basic', 'Normal OT amount', 'Weekly-off amount', 'Total overtime', 'Absent days', 'Unpaid leave days', 'Absence deduction', 'Other deductions', 'Gross salary', 'Net salary', 'Remarks'];
    const WID = [10, 26, 24, 16, 12, 22, 10, 11, 11, 13, 16, 11, 14, 14, 13, 10, 12, 13, 13, 12, 12, 34];
    const basisText = (b: Basis) => b === 'sheet' ? 'Punch sheet' : b === 'white' ? 'No punching (leave records only)' : 'NOT IN SHEET (leave records only)';
    const line = (r: typeof ok[number]) => { const c = r.calc!; return [r.emp?.id || '', r.emp?.name || r.se.name, r.emp?.companyName || '', r.emp?.department || r.se.dept, r.white ? 'White collar' : 'Blue collar', basisText(r.basis), r.basic, r.allowances, c.daysWorked, c.normalOtHours, c.offHours, c.hourly, c.normalOtAmount, c.offAmount, c.otTotal, c.absentDays, c.unpaidLeaveDays, c.absenceDeduction, r.deductions, c.gross, c.net, [partMonth(r), c.missingPunchDays ? `${c.missingPunchDays} missing punch day(s)` : '', !(r.basic > 0) ? 'BASIC SALARY MISSING' : '', r.basis === 'missing' ? 'Not in attendance sheet — check' : '', (edits[r.edKey]?.nOt || edits[r.edKey]?.oOt) ? `Overtime typed by hand (${num(edits[r.edKey]?.nOt || '')} h normal, ${num(edits[r.edKey]?.oOt || '')} h ${DAYS[rules.weeklyOffDay]})` : ''].filter(Boolean).join('; ')]; };
    const withTotal = (list: typeof ok) => {
      const body = list.map(line); const sum = (i: number) => r2(body.reduce((s, r) => s + Number(r[i] || 0), 0));
      return [...body, ['', 'TOTAL', '', '', '', '', sum(6), sum(7), '', sum(9), sum(10), '', sum(12), sum(13), sum(14), '', '', sum(17), sum(18), sum(19), sum(20), '']];
    };
    const byCo = new Map<string, typeof ok>(); ok.forEach(r => byCo.set(r.org, [...(byCo.get(r.org) || []), r]));
    const used = new Set<string>(['all employees', 'company totals', 'daily detail', 'exceptions', 'rules used']);
    const perCompany = company === 'All' && byCo.size > 1 ? Array.from(byCo.entries()).map(([co, list]) => ({ name: sheetName(co, used), headers: HEAD, rows: withTotal(list), widths: WID })) : [];
    const coTotals = Array.from(byCo.entries()).map(([co, list]) => [co, list.length, list.filter(r => r.calc!.otTotal > 0).length, r2(list.reduce((s, r) => s + r.calc!.otTotal, 0)), r2(list.reduce((s, r) => s + r.calc!.absenceDeduction, 0)), r2(list.reduce((s, r) => s + r.deductions, 0)), r2(list.reduce((s, r) => s + r.calc!.net, 0))]);
    coTotals.push(['TOTAL', ...[1, 2, 3, 4, 5, 6].map(i => r2(coTotals.reduce((s, r) => s + Number(r[i]), 0)))]);
    const detail = ok.filter(r => r.calc!.days.length).flatMap(r => r.calc!.days.map(d => [r.emp?.id || '', r.emp?.name || r.se.name, d.date, DAYS[d.dow], d.offDay ? (d.holiday ? 'Holiday' : 'Weekly off') : 'Working', minToClock(d.inMin), minToClock(d.outMin), d.gross, d.breakH, d.presence, d.normalOt, d.offHours, d.status === 'WORKED' ? '' : d.status === 'MISSING_PUNCH' ? 'Missing punch' : 'No punch', fixes[`${r.edKey}|${d.date}`] ? `${d.note ? d.note + ' · ' : ''}Punch adjusted manually` : d.note]));
    const exceptions: unknown[][] = [
      ...unmatched.map(r => ['Not matched to an employee', r.se.badge, r.se.name, `${r.days.length} day(s) in the sheet`]),
      ...notInSheet.map(r => ['Not in attendance sheet', r.emp?.id || '', r.emp?.name || '', 'Full basic shown; only approved unpaid leave deducted']),
      ...flagged.map(({ r, d }) => [d.status === 'MISSING_PUNCH' ? 'Missing punch' : 'Please check', r.emp?.id || '', r.emp?.name || '', `${d.date}: ${d.note}`]),
      ...ok.filter(r => !(r.basic > 0)).map(r => ['Basic salary missing', r.emp?.id || '', r.emp?.name || '', 'Overtime cannot be priced']),
      ...(parsed?.issues || []).map(i => ['Sheet problem', '', '', i]),
      ...(outside > 0 ? [['Outside the period', '', '', `${outside} row(s) outside ${win.from} – ${win.to} were ignored`]] : []),
    ];
    const rulesSheet = [
      ['Salary month', monthName(month)], ['Salary period (salary, absence, overtime)', `${win.from} to ${win.to}`], ['Holiday Calendar days count as absent', rules.holidayAsAbsent ? 'Yes' : 'No'], ['Company / department filter', `${company} / ${dept}`], ['Normal duty hours per day', rules.dutyHours], ['Overtime after duty hours, × hourly basic', rules.normalMultiplier], ['Weekly off day', DAYS[rules.weeklyOffDay]],
      ['Break deducted on weekly off day (hours)', rules.sundayBreakHours], ['Weekly off day hours, × hourly basic', rules.sundayMultiplier], ['Break deducted on normal days (hours)', rules.weekdayBreakHours],
      ['Hourly basic = basic ÷ days ÷ hours', `${rules.hourlyDaysDivisor} ÷ ${rules.hourlyHoursDivisor}`], ['Company holidays paid like the weekly off day', rules.holidayLikeSunday ? 'Yes' : 'No'],
      ['Overtime rounded down to (minutes)', rules.roundMinutes], ['Ignore weekday overtime under (minutes)', rules.minOvertimeMinutes], ['Absent / unpaid leave deducted from salary', rules.deductAbsence ? 'Yes' : 'No'],
      ['Source sheet', fileName], ['Created', new Date().toLocaleString('en-GB')],
    ];
    const slug = company === 'All' ? '' : '_' + company.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
    downloadWorkbook(`Salary_with_overtime_${month}${slug}.xlsx`, [
      { name: 'All employees', headers: HEAD, rows: withTotal(ok), widths: WID },
      { name: 'Company totals', headers: ['Company', 'Employees', 'Getting overtime', 'Overtime pay', 'Absence / unpaid leave deduction', 'Other deductions', 'Net salaries'], rows: coTotals, widths: [30, 11, 15, 14, 24, 15, 15] },
      ...perCompany,
      { name: 'Daily detail', headers: ['Badge No', 'Employee', 'Date', 'Day', 'Day type', 'In', 'Out', 'Hours in factory', 'Break deducted', 'Counted hours', 'Normal OT hours', 'Weekly-off hours', 'Status', 'Note'], rows: detail },
      { name: 'Exceptions', headers: ['Type', 'Badge No', 'Employee', 'Details'], rows: exceptions.length ? exceptions : [['None', '', '', 'No problems found']], widths: [26, 10, 26, 60] },
      { name: 'Rules used', headers: ['Rule', 'Value'], rows: rulesSheet, widths: [48, 26] },
    ]);
    logAudit(user, 'Overtime & salary sheet', `Exported ${ok.length} employee(s) for ${month}${company !== 'All' ? ' · ' + company : ''}`, fileName);
  };

  const sample = () => downloadSheet('Attendance_sheet_sample.xlsx', ['BadgeNumber', 'EmployeeName', 'DepartmentName', 'AttendanceDate', 'ActualCheckIn', 'ActualCheckOut'], [
    ['1023', 'Ali Hassan Khan', 'Lamination', '02/11/2026', '08:00', '18:30'], ['1023', 'Ali Hassan Khan', 'Lamination', '03/11/2026', '08:00', '17:00'], ['1023', 'Ali Hassan Khan', 'Lamination', '08/11/2026', '08:00', '17:00'],
    ['1024', 'Omar Said', 'Gelcoat', '02/11/2026', '07:30', '19:45'], ['1024', 'Omar Said', 'Gelcoat', '03/11/2026', '00:00', 'Absent'],
  ], 'Attendance');

  const saveRules = async (r: OvertimeRules) => { const ok2 = await runSave(() => rulesC.save(r), 'Overtime rules saved'); if (ok2) { logAudit(user, 'Overtime & salary sheet', 'Changed overtime rules'); setShowRules(false); } };

  const switcher = (
    <div className="inline-flex bg-slate-100 rounded-xl p-1 text-sm font-bold">
      <button className={`px-4 py-1.5 rounded-lg ${view === 'calc' ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500'}`} onClick={() => setView('calc')}>1 · Calculate &amp; save</button>
      <button className={`px-4 py-1.5 rounded-lg ${view === 'sheets' ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500'}`} onClick={() => setView('sheets')}>2 · Company salary sheets</button>
    </div>
  );
  return (
    <div className="space-y-4">
      {switcher}
      {view === 'sheets' ? <CompanySalarySheets employees={employees} runs={runsC.items} month={month} onMonth={changeMonth} onDelete={runsC.remove} user={user} /> : <>
      <SectionCard title="Overtime rules in use" right={<button className={btnGhost} onClick={() => setShowRules(true)}><Settings2 className="h-3.5 w-3.5" />Change rules</button>}>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
          <div className="bg-slate-50 rounded-lg p-3"><div className="text-[11px] font-bold uppercase text-slate-400">Normal day</div><div className="text-slate-700 mt-1">First <b>{rules.dutyHours} h</b> are normal duty. After that, each hour = <b>{rules.normalMultiplier}×</b> hourly basic.</div></div>
          <div className="bg-slate-50 rounded-lg p-3"><div className="text-[11px] font-bold uppercase text-slate-400">{DAYS[rules.weeklyOffDay]}</div><div className="text-slate-700 mt-1"><b>{rules.sundayBreakHours} h</b> break is deducted; every remaining hour = <b>{rules.sundayMultiplier}×</b> hourly basic.</div></div>
          <div className="bg-slate-50 rounded-lg p-3"><div className="text-[11px] font-bold uppercase text-slate-400">Hourly basic</div><div className="text-slate-700 mt-1">Basic ÷ <b>{rules.hourlyDaysDivisor}</b> ÷ <b>{rules.hourlyHoursDivisor}</b> {rules.holidayLikeSunday ? '· holidays paid like ' + DAYS[rules.weeklyOffDay] : ''}<div className="mt-1">Salary period: {rules.otStartDay > 1 ? <b>{rules.otStartDay}th → {rules.otStartDay - 1}th</b> : <b>1st → month end</b>}</div></div></div>
          <div className={`rounded-lg p-3 ${rules.deductAbsence ? 'bg-emerald-50' : 'bg-rose-50'}`}><div className="text-[11px] font-bold uppercase text-slate-400">Absence &amp; unpaid leave</div>
            <div className="text-slate-700 mt-1">{rules.deductAbsence ? <>Deducted automatically: <b>(basic + allowances) ÷ {rules.hourlyDaysDivisor}</b> per day, for every employee.{rules.holidayAsAbsent ? <> Holiday Calendar days not worked count as <b>absent</b>.</> : ''}</> : <b className="text-rose-700">NOT deducted — salaries are too high.</b>} <button className="underline font-bold ml-1" onClick={() => saveRules({ ...rules, deductAbsence: !rules.deductAbsence })}>{rules.deductAbsence ? 'Turn off' : 'Turn on'}</button></div></div>
        </div>
      </SectionCard>

      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="flex items-center gap-2"><label className="text-xs font-bold text-slate-500">Salary month</label><input type="month" className={inputCls + ' !w-auto'} value={month} onChange={e => changeMonth(e.target.value)} />
          <span className="text-xs text-slate-500">Salary period (salary, absence &amp; overtime): <b>{fmtD(win.from)} – {fmtD(win.to)}</b></span></div>
        <div className="flex gap-2">
          <button className={btnGhost} onClick={sample}><Download className="h-3.5 w-3.5" />Sample sheet</button>
          {parsed && <button className={btnGhost} onClick={() => { setParsed(null); setRawRows(null); setFileName(''); setPicked({}); setEdits({}); setFixes({}); setRematch(new Set()); }}>Choose another file</button>}
          <button className={btnPrimary} disabled={!ok.length} onClick={exportXlsx}><FileSpreadsheet className="h-4 w-4" />Download salary Excel</button>
          <button className={btnPrimary + ' !bg-emerald-600 hover:!bg-emerald-700'} disabled={!savePlan || !savePlan.lines.length} onClick={() => setSaveOpen(true)}><CheckCircle2 className="h-4 w-4" />Save to {monthName(month)}</button>
        </div>
      </div>

      {parsed && (
        <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
          <Users className="h-4 w-4 text-slate-400" />
          <OrgFilters employees={employees} company={company} dept={dept} onCompany={setCompany} onDept={setDept} />
          <select className={inputCls + ' !w-auto'} value={staff} onChange={e => setStaff(e.target.value as typeof staff)}><option value="all">Blue + white collar</option><option value="blue">Blue collar only</option><option value="white">White collar / no punching</option></select>
          <select className={inputCls + ' !w-auto'} value={show} onChange={e => setShow(e.target.value as typeof show)}><option value="all">All employees</option><option value="ot">Getting overtime</option><option value="noot">No overtime</option><option value="check">Need checking</option></select>
          <input className={inputCls + ' !w-48'} placeholder="Search name / badge…" value={q} onChange={e => setQ(e.target.value)} />
          <span className="text-xs text-slate-400 ml-auto">Showing {visible.length} of {rows.length}</span>
        </div>
      )}

      {error && <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-sm"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /><span>{error}</span></div>}

      {!parsed && (
        <div onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); load(e.dataTransfer.files?.[0]); }} onClick={() => fileInput.current?.click()}
          className={`border-2 border-dashed rounded-2xl py-14 text-center cursor-pointer ${drag ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 hover:bg-slate-50'}`}>
          <Upload className="h-8 w-8 text-slate-400 mx-auto mb-2" />
          <div className="text-sm font-bold text-slate-700">Drop the attendance Excel sheet here, or click to choose</div>
          <div className="text-xs text-slate-400 mt-1 max-w-xl mx-auto">Your biometric export (BadgeNumber, EmployeeName, AttendanceDate, ActualCheckIn, ActualCheckOut) · a raw punch log · hours per day · or a monthly grid with day numbers across. Nothing is saved — you get an Excel file back.</div>
          <input ref={fileInput} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => { load(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      )}

      {parsed && (<>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <StatCard label="Employees" value={ok.length} sub={`${fileName} · ${monthName(month)}`} tone="violet" icon={<CheckCircle2 className="h-4 w-4" />} />
          <StatCard label="Getting overtime" value={totals.withOt} sub={`${ok.length - totals.withOt} without overtime`} tone="slate" icon={<Clock className="h-4 w-4" />} />
          <StatCard label="Total overtime pay" value={fmtAED(totals.ot)} sub={`${r2(totals.nOt)} h normal · ${r2(totals.sOt)} h ${DAYS[rules.weeklyOffDay]}`} tone="amber" />
          <StatCard label="Absence & unpaid leave" value={`− ${fmtAED(totals.ded)}`} tone="rose" />
          <StatCard label="Total net salaries" value={fmtAED(totals.net)} tone="emerald" />
        </div>

        {(unmatched.length > 0 || notInSheet.length > 0 || noBasic.length > 0 || flagged.length > 0 || outside > 0 || parsed.issues.length > 0) && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-900 space-y-1">
            <div className="font-bold flex items-center gap-2"><AlertTriangle className="h-4 w-4" />Please check before you download</div>
            {unmatched.length > 0 && <div>• {unmatched.length} person(s) in the sheet are not matched to an employee — choose them in the table below (they are left out until you do).</div>}
            {notInSheet.length > 0 && <div>• {notInSheet.length} blue-collar employee(s) have no rows in the attendance sheet — they are shown with full salary (only approved unpaid leave is deducted). Check if they were absent or the sheet is incomplete.</div>}
            {noBasic.length > 0 && <div>• {noBasic.length} employee(s) have no basic salary — type it in the Basic column (or save it in Employee 360).</div>}
            {flagged.length > 0 && <div>• {flagged.length} day(s) have a missing punch or an unusual number of hours — see the details of each employee (flagged in the Excel “Exceptions” sheet).</div>}
            {outside > 0 && <div>• {outside} row(s) dated outside {fmtD(win.from)} – {monthName(month)} were ignored.</div>}
            {parsed.issues.slice(0, 3).map((i, k) => <div key={k}>• {i}</div>)}
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase text-slate-400 border-b border-slate-100">
              <th className="px-3 py-2 min-w-[230px]">Employee</th><th className="px-3 py-2">Attendance</th><th className="px-3 py-2 text-right">Basic</th><th className="px-3 py-2 text-right">Allowances</th>
              <th className="px-3 py-2 text-right">Days</th><th className="px-3 py-2 text-right">Normal OT h</th><th className="px-3 py-2 text-right">{DAYS[rules.weeklyOffDay]} h</th><th className="px-3 py-2 text-right">Overtime pay</th>
              <th className="px-3 py-2 text-right">Absent / unpaid</th><th className="px-3 py-2 text-right">Absence deduction</th><th className="px-3 py-2 text-right">Other deductions</th><th className="px-3 py-2 text-right">Net salary</th><th className="px-3 py-2" />
            </tr></thead>
            <tbody className="divide-y divide-slate-50">
              {visible.length === 0 && <tr><td colSpan={13} className="px-3 py-8 text-center text-slate-400">No employees match these filters.</td></tr>}
              {visible.map((r, i) => {
                const c = r.calc; const k = r.edKey; const fromSheet = !r.keys[0].startsWith('e:');
                const g = groups.get(r.org);
                return (
                  <React.Fragment key={k}>
                    {company === 'All' && (i === 0 || visible[i - 1].org !== r.org) && g && (
                      <tr className="bg-slate-100"><td colSpan={13} className="px-3 py-1.5 text-xs font-black uppercase tracking-wide text-slate-600">{r.org} <span className="font-semibold normal-case text-slate-500">· {g.n} employee(s) · overtime {fmtAED(g.ot)} · net {fmtAED(g.net)}</span></td></tr>
                    )}
                    <tr className={!c ? 'bg-rose-50/40' : !(r.basic > 0) || r.basis === 'missing' ? 'bg-amber-50/50' : ''}>
                      <td className="px-3 py-2">
                        {c ? <>
                          <div className="font-semibold text-slate-800">{r.emp?.name}</div>
                          <div className="text-[11px] text-slate-400">{r.emp?.id}{r.emp?.department ? ` · ${r.emp.department}` : ''}{r.white ? ' · White collar' : ''}{fromSheet && r.se.name && r.se.name !== r.emp?.name ? ` · sheet: ${r.se.name}` : ''}</div>
                          {partMonth(r) && <div className="text-[11px] font-semibold text-amber-700">{partMonth(r)}</div>}
                          {fromSheet && <button className="text-[11px] text-violet-600 underline" onClick={() => setRematch(p => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; })}>wrong person?</button>}
                        </> : <>
                          <div className="font-semibold text-slate-800">{r.se.name || '—'}</div>
                          <div className="text-[11px] text-slate-400">{r.se.badge ? `Badge ${r.se.badge}` : 'no badge'} · {r.days.length} row(s) in sheet</div>
                        </>}
                        {fromSheet && (!c || rematch.has(k)) && (
                          <div className="mt-1"><EmployeeSearchSelect employees={employees} value={r.empId} onChange={id => setPicked(p => { const n = { ...p }; r.keys.forEach(kk => { n[kk] = id; }); return n; })} accent="teal" placeholder="Choose employee…" />
                            {!c && <div className="mt-1"><Badge tone="rose">{r.se.match.status === 'ambiguous' ? 'Several matches' : r.se.match.status === 'name-partial' ? 'Similar name — confirm' : r.se.match.status === 'conflict' ? 'Badge & name differ' : 'Not found'}</Badge></div>}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs">{c ? (r.basis === 'sheet' ? <span className="text-slate-500">Punch sheet · {r.days.length} row(s)</span> : r.basis === 'white' ? <Badge tone="sky">No punching</Badge> : <Badge tone="amber">Not in sheet</Badge>) : '—'}</td>
                      <td className="px-3 py-2 text-right">{c ? <input type="number" min={0} className="w-24 border border-slate-200 rounded px-2 py-1 text-right text-sm" value={edits[k]?.basic ?? (r.basic || '')} placeholder="0" onChange={e => setEdit(k, { basic: e.target.value })} title={`from ${r.basicFrom}`} /> : '—'}</td>
                      <td className="px-3 py-2 text-right">{c ? <input type="number" min={0} className="w-24 border border-slate-200 rounded px-2 py-1 text-right text-sm" value={edits[k]?.allowances ?? (r.allowances || '')} placeholder="0" onChange={e => setEdit(k, { allowances: e.target.value })} /> : '—'}</td>
                      <td className="px-3 py-2 text-right">{c ? (r.basis === 'sheet' ? <>{c.daysWorked}{c.missingPunchDays > 0 && <span className="ml-1 text-amber-600 font-bold" title="missing punch">⚠{c.missingPunchDays}</span>}</> : '—') : '—'}</td>
                      {c && r.basis !== 'sheet'
                        ? <><td className="px-3 py-2 text-right"><input type="number" min={0} step="0.25" className="w-16 border border-sky-200 bg-sky-50/50 rounded px-2 py-1 text-right text-sm" value={edits[k]?.nOt ?? ''} placeholder="0" title="Type overtime hours by hand (this staff does not punch)" onChange={e => setEdit(k, { nOt: e.target.value })} /></td>
                          <td className="px-3 py-2 text-right"><input type="number" min={0} step="0.25" className="w-16 border border-sky-200 bg-sky-50/50 rounded px-2 py-1 text-right text-sm" value={edits[k]?.oOt ?? ''} placeholder="0" title={`Type ${DAYS[rules.weeklyOffDay]} / holiday hours by hand`} onChange={e => setEdit(k, { oOt: e.target.value })} /></td></>
                        : <><td className="px-3 py-2 text-right">{c ? (c.normalOtHours || '—') : '—'}</td><td className="px-3 py-2 text-right">{c ? (c.offHours || '—') : '—'}</td></>}
                      <td className="px-3 py-2 text-right font-semibold">{c ? (c.otTotal ? fmtAED(c.otTotal) : '—') : '—'}</td>
                      <td className="px-3 py-2 text-right text-xs">{c ? (c.absentDays || c.unpaidLeaveDays ? <span className="text-rose-700 font-semibold">{c.absentDays ? `${c.absentDays} absent` : ''}{c.absentDays && c.unpaidLeaveDays ? ' · ' : ''}{c.unpaidLeaveDays ? `${c.unpaidLeaveDays} unpaid` : ''}</span> : '—') : '—'}</td>
                      <td className="px-3 py-2 text-right">{c ? (c.absenceDeduction ? <span className="text-rose-700 font-semibold">− {fmtAED(c.absenceDeduction)}</span> : '—') : '—'}</td>
                      <td className="px-3 py-2 text-right">{c ? <input type="number" min={0} className="w-20 border border-slate-200 rounded px-2 py-1 text-right text-sm" value={edits[k]?.deductions ?? (r.deductions || '')} placeholder="0" onChange={e => setEdit(k, { deductions: e.target.value })} title={r.loanDue ? `loan installment ${fmtAED(r.loanDue)} suggested` : ''} /> : '—'}</td>
                      <td className="px-3 py-2 text-right font-black text-slate-800">{c ? fmtAED(c.net) : '—'}</td>
                      <td className="px-3 py-2 text-right">{c && <button className={btnGhost} onClick={() => setOpenKey(k)}><Search className="h-3.5 w-3.5" />Days</button>}</td>
                    </tr>
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-slate-400">Basic comes from the employee's HR profile (or the last payroll entry) — you can type over it for this calculation. Deductions start with any loan / advance installment due that month. Net = basic + allowances + overtime − other deductions{rules.deductAbsence ? ' − absence / unpaid leave' : ''}. Everybody on the employee list is included — staff who do not punch (white collar) or are missing from the sheet are paid in full less approved unpaid leave. People who joined or left during the period are paid only for the days they were employed (from the joining / exit date in Employee 360) — keep their full monthly Basic, do not reduce it by hand. The company filter also decides what the Excel contains (with “All companies” you get one sheet per company). This calculation is not saved; download the Excel for your records.</p>
      </>)}

      {!parsed && !error && <Empty text="Upload the attendance sheet to see salary for every employee — with overtime, without overtime, and staff who do not punch." />}

      {open && open.calc && (
        <Modal wide title={`${open.emp?.name || open.se.name} — ${monthName(month)}`} onClose={() => setOpenKey(null)}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-center">
            {[['Worked days', open.calc.daysWorked], ['Normal OT hours', open.calc.normalOtHours], [`${DAYS[rules.weeklyOffDay]} hours`, open.calc.offHours], ['Hourly basic', `AED ${hourlyBasic(open.basic, rules).toFixed(2)}`]].map(([l, v]) => (
              <div key={String(l)} className="bg-slate-50 rounded-lg p-2"><div className="text-[10px] font-bold uppercase text-slate-400">{l}</div><div className="text-lg font-black text-slate-800">{v}</div></div>
            ))}
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap gap-x-4">
            <span>Normal OT: {open.calc.normalOtHours} h × {open.calc.hourly.toFixed(2)} × {rules.normalMultiplier} = <b>{fmtAED(open.calc.normalOtAmount)}</b></span>
            <span>{DAYS[rules.weeklyOffDay]}: {open.calc.offHours} h × {open.calc.hourly.toFixed(2)} × {rules.sundayMultiplier} = <b>{fmtAED(open.calc.offAmount)}</b></span>
            <span>Absent: {open.calc.absentDays} day(s){open.calc.paidLeaveDays ? ` · paid leave ${open.calc.paidLeaveDays}` : ''}{open.calc.unpaidLeaveDays ? ` · unpaid leave ${open.calc.unpaidLeaveDays}` : ''}{rules.deductAbsence ? ` · deduction ${fmtAED(open.calc.absenceDeduction)}` : ' (not deducted)'}</span>
          </div>
          {open.calc.missingPunchDays > 0
            ? <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">{open.calc.missingPunchDays} day(s) have only one punch (shown in orange). Type the missing time in the empty box — the overtime and salary update immediately. These changes are not saved to the sheet; they are kept until you choose another file.</div>
            : <div className="text-xs text-slate-500">You can correct any punch time by typing in the In / Out boxes; “reset” brings back the time from the sheet.</div>}
          <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-[46vh]">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white"><tr className="text-left text-[11px] uppercase text-slate-400 border-b border-slate-100"><th className="px-3 py-2">Date</th><th className="px-3 py-2">In</th><th className="px-3 py-2">Out</th><th className="px-3 py-2 text-right">Hours</th><th className="px-3 py-2 text-right">Break</th><th className="px-3 py-2 text-right">Normal OT</th><th className="px-3 py-2 text-right">{DAYS[rules.weeklyOffDay]}</th><th className="px-3 py-2">Note</th></tr></thead>
              <tbody className="divide-y divide-slate-50">
                {open.calc.days.map(d => (
                  <tr key={d.date} className={d.offDay ? 'bg-sky-50/40' : d.status !== 'WORKED' || d.note.startsWith('CHECK') ? 'bg-amber-50/50' : ''}>
                    <td className="px-3 py-1.5 whitespace-nowrap">{fmtD(d.date)} <span className="text-slate-400 text-xs">{DAYS[d.dow]}{d.holiday ? ' · holiday' : ''}</span></td>
                    {(() => {
                      const fk = `${open.edKey}|${d.date}`, fx = fixes[fk];
                      const editable = d.inMin !== null || d.outMin !== null || !!fx;
                      const cell = (field: 'inMin' | 'outMin', val: number | null) => editable
                        ? <input type="time" className={`border rounded px-1.5 py-0.5 text-sm w-[6.5rem] ${val === null ? 'border-amber-400 bg-amber-50' : fx && fx[field] !== undefined ? 'border-violet-300 bg-violet-50' : 'border-slate-200'}`} value={minToClock(val)} onChange={e => setFixes(p => ({ ...p, [fk]: { ...p[fk], [field]: clockToMin(e.target.value) } }))} />
                        : (minToClock(val) || '—');
                      return <><td className="px-3 py-1.5">{cell('inMin', d.inMin)}</td><td className="px-3 py-1.5">{cell('outMin', d.outMin)}{fx && <button className="ml-1 text-[11px] text-violet-600 underline" title="Back to the punch from the sheet" onClick={() => setFixes(p => { const n = { ...p }; delete n[fk]; return n; })}>reset</button>}</td></>;
                    })()}
                    <td className="px-3 py-1.5 text-right">{d.status === 'WORKED' ? d.gross : '—'}</td><td className="px-3 py-1.5 text-right text-slate-400">{d.breakH || '—'}</td>
                    <td className="px-3 py-1.5 text-right font-semibold">{d.normalOt || '—'}</td><td className="px-3 py-1.5 text-right font-semibold">{d.offHours || '—'}</td>
                    <td className="px-3 py-1.5 text-xs text-amber-700">{d.note}{fixes[`${open.edKey}|${d.date}`] && <span className="text-violet-700 font-semibold"> {d.note ? '· ' : ''}adjusted manually</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}

      {saveOpen && savePlan && (
        <Modal title={`Save ${monthName(month)} salary`} onClose={() => setSaveOpen(false)}
          footer={<><button className={btnGhost} onClick={() => setSaveOpen(false)}>Cancel</button><button className={btnPrimary} onClick={doSave}>Save {savePlan.lines.length} employee(s)</button></>}>
          <p className="text-sm text-slate-600">Each company gets its own saved sheet for {monthName(month)}. Only the employees below are updated — anyone already saved for this month from another upload stays as it is.</p>
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-sm">
            {Array.from(savePlan.per.entries()).sort().map(([co, n]) => <div key={co} className="flex justify-between px-3 py-1.5"><span className="font-semibold text-slate-700">{co}</span><span className="text-slate-500">{n} employee(s)</span></div>)}
          </div>
          <p className="text-xs text-slate-500">{savePlan.plan.added} new · {savePlan.plan.updated} already saved for this month and will be updated.</p>
          <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="accent-violet-600 mt-0.5" checked={incNonPunch} onChange={e => setIncNonPunch(e.target.checked)} />Also save staff who do not punch (white collar) of these companies — salary less unpaid leave, plus any overtime typed in</label>
          <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="accent-violet-600 mt-0.5" checked={incMissing} onChange={e => setIncMissing(e.target.checked)} />Also save blue-collar staff of these companies who are missing from the sheet (full salary — check them first)</label>
          {savePlan.noBasic > 0 && <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">{savePlan.noBasic} employee(s) have no basic salary and will be saved with 0.</div>}
          {savePlan.skipped > 0 && <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded px-3 py-2">{savePlan.skipped} person(s) in the sheet are not matched to an employee and are not saved.</div>}
        </Modal>
      )}
      </>}
      {showRules && <RulesModal rules={rules} onClose={() => setShowRules(false)} save={saveRules} />}
    </div>
  );
};

const RulesModal: React.FC<{ rules: OvertimeRules; onClose: () => void; save: (r: OvertimeRules) => void }> = ({ rules, onClose, save }) => {
  const [f, setF] = useState({ ...rules });
  const n = (k: keyof OvertimeRules, v: string) => setF(p => ({ ...p, [k]: v === '' ? ('' as any) : Number(v) }));
  const field = (k: keyof OvertimeRules, label: string, step = '0.01') => <Field label={label}><input type="number" step={step} min={0} className={inputCls} value={f[k] as any} onChange={e => n(k, e.target.value)} /></Field>;
  return (
    <Modal wide title="Overtime rules" onClose={onClose} footer={<><button className={btnGhost} onClick={() => setF({ ...DEFAULT_OT_RULES })}>Reset to standard</button><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} onClick={() => {
      const nums = [f.dutyHours, f.normalMultiplier, f.sundayMultiplier, f.sundayBreakHours, f.weekdayBreakHours, f.hourlyDaysDivisor, f.hourlyHoursDivisor, f.minOvertimeMinutes, f.roundMinutes, f.otStartDay];
      if (nums.some(x => typeof x !== 'number' || !isFinite(x) || x < 0) || !(f.dutyHours > 0) || !(f.hourlyDaysDivisor > 0) || !(f.hourlyHoursDivisor > 0) || !(f.roundMinutes >= 1) || !Number.isInteger(f.otStartDay) || f.otStartDay < 1 || f.otStartDay > 28) { hrToast('Check the numbers — duty hours and the divisors must be above 0, rounding at least 1 minute, overtime start day 1–28', 'err'); return; }
      save({ ...f, id: 'rules' });
    }}>Save rules</button></>}>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {field('dutyHours', 'Normal duty hours per day')}{field('normalMultiplier', 'Overtime multiplier (after duty hours)')}{field('weekdayBreakHours', 'Break deducted on normal days (h)')}
        <Field label="Weekly off day"><select className={inputCls} value={f.weeklyOffDay} onChange={e => setF(p => ({ ...p, weeklyOffDay: Number(e.target.value) }))}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>
        {field('sundayBreakHours', 'Break deducted on weekly off day (h)')}{field('sundayMultiplier', 'Weekly-off multiplier (all hours after break)')}
        {field('hourlyDaysDivisor', 'Hourly basic: days in month', '1')}{field('hourlyHoursDivisor', 'Hourly basic: hours per day', '0.5')}
        {field('otStartDay', 'Salary period starts on day (16 = 16th of last month → 15th, 1 = calendar month)', '1')}{field('roundMinutes', 'Round overtime DOWN to (minutes)', '1')}{field('minOvertimeMinutes', 'Ignore weekday overtime under (minutes)', '1')}
      </div>
      <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="accent-violet-600 mt-0.5" checked={f.holidayLikeSunday} onChange={e => setF(p => ({ ...p, holidayLikeSunday: e.target.checked }))} />Work on company / public holidays (from the Holiday Calendar) is paid like the weekly off day</label>
      <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="accent-violet-600 mt-0.5" checked={f.holidayAsAbsent} onChange={e => setF(p => ({ ...p, holidayAsAbsent: e.target.checked }))} />A day in the Holiday Calendar counts as <b>absent</b> (unpaid) for punching staff who did not work that day — off = holidays are never absent</label>
      <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="accent-violet-600 mt-0.5" checked={f.deductAbsence} onChange={e => setF(p => ({ ...p, deductAbsence: e.target.checked }))} />Deduct unpaid absence (working days with no punch and no approved leave) from the salary</label>
      <p className="text-[11px] text-slate-400">Hours are counted from the first punch to the last punch of the day. Weekly-off days are never absent; holidays are absent only if the option above is on. Salary, absence and overtime all run over the same period (e.g. 16 Nov → 15 Dec for December).</p>
    </Modal>
  );
};
