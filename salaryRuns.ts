// ───────────────────────────────────────────────────────────
// MAT-ERP — saved monthly salary sheets, one record per COMPANY per month.
// Uploading an attendance Excel updates only the employees in it; everybody else saved for that month is left untouched.
// ───────────────────────────────────────────────────────────
export interface SalaryLine {
  empId: string; name: string; department: string; company: string; staff: 'White collar' | 'Blue collar'; attendance: string;
  basic: number; allowances: number; daysWorked: number; normalOtHours: number; offHours: number; hourly: number;
  normalOtAmount: number; offAmount: number; otTotal: number; absentDays: number; unpaidLeaveDays: number; absenceDeduction: number;
  deductions: number; gross: number; net: number; remarks: string; source: string; savedAt: string;
}
export interface SalaryRun {
  id: string; month: string; company: string; lines: SalaryLine[]; sources: string[]; otPeriod: string; updatedAt: string; updatedBy: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
export const runId = (month: string, company: string) => `${month}__${(company || 'not-set').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'not-set'}`;

/** Which company records must be written / removed so that `incoming` lines replace the same employees' lines for `month`. */
export function planSave(existing: SalaryRun[], month: string, incoming: SalaryLine[], meta: { source: string; otPeriod: string; by: string }) {
  const now = new Date().toISOString();
  const monthRuns = existing.filter(r => r.month === month);
  const incomingIds = new Set(incoming.map(l => l.empId));
  const oldIds = new Set(monthRuns.flatMap(r => r.lines.map(l => l.empId)));
  const byCo = new Map<string, SalaryLine[]>();
  incoming.forEach(l => byCo.set(l.company, [...(byCo.get(l.company) || []), { ...l, savedAt: now, source: meta.source }]));
  const save: SalaryRun[] = []; const remove: string[] = [];
  byCo.forEach((lines, company) => {
    const id = runId(month, company);
    const cur = monthRuns.find(r => r.id === id);
    const kept = (cur?.lines || []).filter(l => !incomingIds.has(l.empId));
    const all = [...kept, ...lines].sort((a, b) => a.name.localeCompare(b.name));
    save.push({ id, month, company, lines: all, sources: Array.from(new Set([...(cur?.sources || []), meta.source].filter(Boolean))), otPeriod: meta.otPeriod, updatedAt: now, updatedBy: meta.by });
  });
  monthRuns.forEach(r => {                      // an employee who moved to another company is taken out of the old company's record
    if (byCo.has(r.company)) return;
    const kept = r.lines.filter(l => !incomingIds.has(l.empId));
    if (kept.length === r.lines.length) return;
    if (kept.length === 0) remove.push(r.id); else save.push({ ...r, lines: kept, updatedAt: now, updatedBy: meta.by });
  });
  return { save, remove, updated: incoming.filter(l => oldIds.has(l.empId)).length, added: incoming.filter(l => !oldIds.has(l.empId)).length };
}

// ─── Excel layout ───────────────────────────────────────────
export const SALARY_HEAD = ['Badge No', 'Employee', 'Company', 'Department', 'Staff type', 'Attendance', 'Basic', 'Allowances', 'Days worked', 'Normal OT hours', 'Weekly-off hours (after break)', 'Hourly basic', 'Normal OT amount', 'Weekly-off amount', 'Total overtime', 'Absent days', 'Unpaid leave days', 'Absence deduction', 'Other deductions', 'Gross salary', 'Net salary', 'Remarks'];
export const SALARY_WIDTHS = [10, 26, 24, 16, 12, 22, 10, 11, 11, 13, 16, 11, 14, 14, 13, 10, 12, 13, 13, 12, 12, 34];
export const salaryRow = (l: SalaryLine): unknown[] => [l.empId, l.name, l.company, l.department, l.staff, l.attendance, l.basic, l.allowances, l.daysWorked, l.normalOtHours, l.offHours, l.hourly, l.normalOtAmount, l.offAmount, l.otTotal, l.absentDays, l.unpaidLeaveDays, l.absenceDeduction, l.deductions, l.gross, l.net, l.remarks];
export function salaryRows(lines: SalaryLine[]): unknown[][] {
  const body = lines.map(salaryRow); const sum = (i: number) => r2(body.reduce((s, r) => s + Number(r[i] || 0), 0));
  return [...body, ['', 'TOTAL', '', '', '', '', sum(6), sum(7), '', sum(9), sum(10), '', sum(12), sum(13), sum(14), '', '', sum(17), sum(18), sum(19), sum(20), '']];
}
export const sheetTitle = (s: string, used: Set<string>) => { const b = (s.replace(/[\\/?*[\]:]/g, ' ').trim() || 'Sheet').slice(0, 28); let n = b, i = 2; while (used.has(n.toLowerCase())) n = `${b.slice(0, 26)} ${i++}`; used.add(n.toLowerCase()); return n; };

export const runTotals = (lines: SalaryLine[]) => ({
  n: lines.length, withOt: lines.filter(l => l.otTotal > 0).length, ot: r2(lines.reduce((s, l) => s + l.otTotal, 0)),
  absence: r2(lines.reduce((s, l) => s + l.absenceDeduction, 0)), other: r2(lines.reduce((s, l) => s + l.deductions, 0)), net: r2(lines.reduce((s, l) => s + l.net, 0)),
});

/** Sheets for one company (1 run) or several companies (1 sheet each + totals). */
export function salarySheets(month: string, runs: SalaryRun[], monthLabel: string) {
  const used = new Set<string>(['salary', 'all companies', 'company totals', 'summary']);
  const all = runs.flatMap(r => r.lines).sort((a, b) => a.company.localeCompare(b.company) || a.name.localeCompare(b.name));
  const sheets: { name: string; headers: string[]; rows: unknown[][]; widths?: number[] }[] = [
    { name: runs.length > 1 ? 'All companies' : 'Salary', headers: SALARY_HEAD, rows: salaryRows(all), widths: SALARY_WIDTHS },
  ];
  if (runs.length > 1) {
    const tot = runs.map(r => { const t = runTotals(r.lines); return [r.company, t.n, t.withOt, t.ot, t.absence, t.other, t.net]; });
    tot.push(['TOTAL', ...[1, 2, 3, 4, 5, 6].map(i => r2(tot.reduce((s, r) => s + Number(r[i]), 0)))]);
    sheets.push({ name: 'Company totals', headers: ['Company', 'Employees', 'Getting overtime', 'Overtime pay', 'Absence / unpaid leave deduction', 'Other deductions', 'Net salaries'], rows: tot, widths: [30, 11, 15, 14, 24, 15, 15] });
    runs.forEach(r => sheets.push({ name: sheetTitle(r.company, used), headers: SALARY_HEAD, rows: salaryRows(r.lines), widths: SALARY_WIDTHS }));
  }
  sheets.push({
    name: 'Summary', headers: ['Item', 'Value'], widths: [34, 60],
    rows: [['Salary month', monthLabel], ...runs.flatMap(r => [[`${r.company} — overtime period`, r.otPeriod], [`${r.company} — attendance files`, r.sources.join(', ')], [`${r.company} — last updated`, new Date(r.updatedAt).toLocaleString('en-GB')]]), ['Created', new Date().toLocaleString('en-GB')]],
  });
  return sheets;
}
