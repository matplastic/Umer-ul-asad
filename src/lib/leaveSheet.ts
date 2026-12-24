// ───────────────────────────────────────────────────────────
// MAT-ERP — Leave Tracker files
//   • the leave sheet (one tab per employee, same columns, formulas and colours as the office Excel)
//   • the factory white collar tracker (a summary tab and one tab per employee, same as their Excel)
//   • reading both Excels, to bring the leave history into the ERP
//   • the one-page "Leave Details" PDF
// ───────────────────────────────────────────────────────────
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import type { LeaveLite } from './hrStore';
import { Cell, matchEmployee, parseDate, PersonLike } from './excelImport';
import { addDaysToDate, localDateStr } from './localDate';
import { buildOverviewWorkbook, readOverviewWorkbook, xlDate } from './leaveOverview';
import { calendarDays, Collar, COLLAR_LABEL, formTypeOf, LeaveType, TrackerLeave, TrackerLine, TrackerRow } from './leaveTracker';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
const periodLabel = (from: string, to: string) => {
  const [y1, m1, d1] = from.split('-'), [y2, m2, d2] = to.split('-');
  return `${d1} ${MONTHS[+m1 - 1]}${y1 === y2 ? '' : ` ${y1}`} - ${d2} ${MONTHS[+m2 - 1]} ${y2}`;
};

function save(data: BlobPart, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
/** The built-in PDF font has no Turkish ğ, ş, ı or İ; those become g, s, i and I. File names follow the same spelling. */
const plainLetters = (s: string) => s.replace(/ı/g, 'i').replace(/[^\x20-\xff]/g, c => c.normalize('NFD').replace(/[^\x20-\x7e]/g, ''));
const fileSafe = (s: string) => plainLetters(s).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();

// ─── Excel out ───
const HEADERS = ['Employee Name', 'Joining Date', 'Month', 'Months of Service', 'Accrual Rate (Days/Month)', 'Accrued Leave (Days)', 'Leave Taken (Days)', 'Balance Leave (Days)', 'Approved Leave', 'Remarks'];
const WIDTHS = [21.7, 13.7, 13.7, 9.7, 13.6, 11.6, 43.4, 12.1, 29, 34.7];
const POLICY: [number, string][] = [
  [2, 'Annual Leave Policy (Accrued Leave – UAE)'], [4, '1. Purpose'],
  [6, 'This policy defines the eligibility and entitlement of annual leave for employees in accordance with UAE labor regulations and company policy.'],
  [8, '2. Eligibility'], [10, 'Employees are eligible for annual leave upon completing six (6) months of continuous service with the company.'],
  [12, '3. Leave Entitlement'], [14, 'Annual leave entitlement is accrued based on the employee’s contract and applicable UAE labor law.'],
  [15, 'Leave accrual begins from the date of joining but can only be utilized after completing 6 months of service.'],
  [17, '4. Accrual Basis'], [19, 'Leave is accrued on a monthly basis.'], [20, 'Accrued leave is calculated proportionally based on completed months of service.'],
  [22, '5. Leave Utilization'], [24, 'Employees may apply for leave only after eligibility is met.'], [25, 'All leave requests must be approved by the line manager and HR department.'],
  [26, 'Leave approval is subject to operational requirements.'], [28, '6. Approval Process'],
  [30, 'Leave request must be submitted using the approved company leave form.'], [31, 'Approval from the line manager is mandatory prior to submission to HR.'],
  [33, '7. Record Keeping'], [35, 'HR is responsible for maintaining accurate leave balances for all employees.'],
  [36, 'Employees are advised to check their remaining leave balance with HR before applying.'],
  [38, '8. Notes'], [40, 'Unused leave will be handled in accordance with UAE labor law and company policy.'],
  [41, 'The company reserves the right to schedule or defer leave based on business needs.'],
];

const BEFORE = 'Taken before the ERP';
const remarkOf = (l: TrackerLine) => {
  const type = formTypeOf(l.leave), text = l.leave.remarks || '';
  if (l.leave.leaveType === 'Annual') return text;
  return text && text !== type ? text : `${type} / ${l.days} ${l.days === 1 ? 'day' : 'days'}`;
};

/** Gives every employee a tab name Excel accepts, never the same one twice. */
function tabNamer(taken: string[]) {
  const used = new Set(taken);
  return (row: TrackerRow): string => {
    const base = row.name.replace(/[\\/?*[\]:]+/g, ' ').replace(/^'+|'+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 31) || row.id;
    let tab = base;
    for (let n = 1; used.has(tab.toLowerCase()); n++) { const tail = n === 1 ? ` ${row.id.replace(/[\\/?*[\]:]+/g, '')}` : ` ${n}`; tab = base.slice(0, 31 - tail.length) + tail; }
    used.add(tab.toLowerCase());
    return tab;
  };
}

export async function buildLeaveWorkbook(rows: TrackerRow[], withPolicy: boolean): Promise<ArrayBuffer> {
  const ExcelJS: any = (await import('exceljs')).default || (await import('exceljs'));
  const wb = new ExcelJS.Workbook();
  wb.calcProperties = { fullCalcOnLoad: true };   // the balances use TODAY(), so Excel works them out when it opens
  const thin = { style: 'thin' }, border = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = (argb: string) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const font = (o = {}) => ({ name: 'Calibri', size: 11, ...o });

  if (withPolicy) {
    const ws = wb.addWorksheet('Leave Accrual', { properties: { tabColor: { argb: 'FFFF0000' } } });
    ws.getColumn(1).width = 125;
    POLICY.forEach(([r, text]) => { const c = ws.getCell(r, 1); c.value = text; c.font = font({ bold: r === 2 || /^\d\. /.test(text), size: r === 2 ? 14 : 11 }); });
  }
  const tabName = tabNamer(['leave accrual', 'history']);   // "History" is a name Excel keeps for itself
  for (const row of rows) {
    const ws = wb.addWorksheet(tabName(row));
    WIDTHS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

    const first = 3, start = first + (row.takenBefore ? 1 : 0), last = Math.max(13, start + row.lines.length), sum = last + 1;
    ws.getRow(2).height = 33;
    HEADERS.forEach((h, i) => { const c = ws.getCell(2, i + 1); c.value = h; c.font = font({ bold: true, ...(i === 5 ? { color: { argb: 'FFC00000' } } : {}) }); c.alignment = { vertical: 'middle', wrapText: true }; });
    for (let r = 2; r <= last; r++) for (let c = 1; c <= 10; c++) {
      const cell = ws.getCell(r, c); cell.border = border;
      if (r === 2) continue;
      cell.font = font(c === 4 ? { color: { argb: 'FFFF0000' } } : {});
      cell.alignment = { horizontal: 'left', vertical: 'middle' };
      if (c === 2 || c === 3) cell.numFmt = 'd-mmm-yy';
    }
    ws.mergeCells(first, 1, last, 1);
    const name = ws.getCell(first, 1); name.value = row.name; name.font = font({ bold: true }); name.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    // The summary needs the joining date and the rate, also when there is no leave yet.
    if (row.joining) { ws.getCell(first, 2).value = xlDate(row.joining); ws.getCell(first, 2).fill = fill('FFFFFF00'); }
    ws.getCell(first, 5).value = row.rate;

    if (row.takenBefore) { ws.getCell(first, 7).value = row.takenBefore; ws.getCell(first, 9).value = BEFORE; }
    row.lines.forEach((l, i) => {
      const r = start + i, set = (c: number, v: unknown) => { ws.getCell(r, c).value = v; };
      if (row.joining) {
        set(2, xlDate(row.joining));
        set(4, { formula: `IFERROR(DATEDIF(B${r},DATE(YEAR(C${r}),MONTH(C${r}),1),"m"),0)`, result: l.months });
        set(6, { formula: `D${r}*E${r}`, result: l.accrued });
        set(8, { formula: `F${r}-SUM(G$${first}:G${r})`, result: l.after });
      }
      set(3, xlDate(l.recordedOn)); set(5, row.rate); set(7, l.taken); set(10, remarkOf(l));
      if (l.leave.periodText) set(9, l.leave.periodText);
      else if (l.leave.fromDate === l.leave.toDate) { set(9, xlDate(l.leave.fromDate)); ws.getCell(r, 9).numFmt = 'd-mmm-yy'; }
      else set(9, periodLabel(l.leave.fromDate, l.leave.toDate));
    });

    for (let c = 1; c <= 7; c++) ws.getCell(sum, c).fill = fill('FFFFC000');
    const label = ws.getCell(sum, 7), left = ws.getCell(sum, 8), note = ws.getCell(sum, 9);
    label.font = font({ bold: true }); label.alignment = { horizontal: 'right' };
    left.font = font({ bold: true }); left.numFmt = '0.00'; left.border = border;
    const now = row.collar === 'Blue' ? 'DATE(YEAR(TODAY()),MONTH(TODAY()),1)' : 'TODAY()', served = `IFERROR(DATEDIF(B${first},${now},"m"),0)`;
    if (row.joining) {
      label.value = { formula: `"Remaining Leave In Days ( Months of Service: " &(${served}&" )")`, result: `Remaining Leave In Days ( Months of Service: ${row.months} )` };
      left.value = { formula: `(${served} * E${first}) - SUM(G${first}:G${last})`, result: row.remaining };
    } else label.value = 'Joining date is missing';
    note.value = 'Sum of leave Taken need to be adjusted in the remaining days equation'; note.font = font({ bold: true, color: { argb: 'FFFF0000' } });
  }
  return wb.xlsx.writeBuffer();
}

/** The factory white collar tracker: the summary tab with live balances, and a tab per employee. */
export async function buildFactoryWorkbook(rows: TrackerRow[]): Promise<ArrayBuffer> {
  const ExcelJS: any = (await import('exceljs')).default || (await import('exceljs'));
  const wb = new ExcelJS.Workbook();
  wb.calcProperties = { fullCalcOnLoad: true };   // the balances use TODAY()
  const thin = { style: 'thin' }, border = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = (argb: string) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const number = '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"??_-;_-@_-', date = 'dd/mm/yyyy', red = { argb: 'FFFF0000' };
  const put = (ws: any, r: number, c: number, value: unknown, o: { size?: number; color?: object; fill?: string; numFmt?: string } = {}) => {
    const x = ws.getCell(r, c);
    if (value !== undefined && value !== '') x.value = value;
    x.font = { name: 'Calibri', size: o.size || 11, ...(o.color ? { color: o.color } : {}) };
    x.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; x.border = border;
    if (o.fill) x.fill = fill(o.fill);
    if (o.numFmt) x.numFmt = o.numFmt;
  };

  const top = wb.addWorksheet('Annual Leave Tracker', { views: [{ state: 'frozen', xSplit: 1, ySplit: 2 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  [6, 50, 26.5, 12.7, 16.5, 20.6, 14.1, 12.3, 10.5, 12.7].forEach((w, i) => { top.getColumn(i + 1).width = w; });
  top.getRow(1).height = 25.15; top.getRow(2).height = 34.15;
  ['Sr No.', 'Employee Name', 'Position', 'Sponsor', 'Joining Date', 'Current Date', 'Current Work Duration (M)'].forEach((h, i) => {
    put(top, 1, i + 1, h, { fill: 'FFD8E4BC' }); put(top, 2, i + 1, undefined, { fill: 'FFD8E4BC' }); top.mergeCells(1, i + 1, 2, i + 1);
  });
  [8, 9, 10].forEach(c => put(top, 1, c, c === 8 ? 'Leave Section' : undefined, { fill: 'FFC5D9F1' })); top.mergeCells(1, 8, 1, 10);
  ['Total Leave (D)', 'Leave Used (D)', 'Leave Balance (D)'].forEach((h, i) => put(top, 2, 8 + i, h, { fill: 'FFC5D9F1' }));

  const tabName = tabNamer(['annual leave tracker', 'history']);
  rows.forEach((row, n) => {
    const ws = wb.addWorksheet(tabName(row), { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } }), r = n + 3;
    [6.3, 13.7, 30, 12, 12, 15.7, 12, 12, 10.5].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    for (let c = 1; c <= 9; c++) put(ws, 1, c, c === 1 ? row.name : undefined, { fill: 'FFFFFF00' });
    ws.mergeCells(1, 1, 1, 9);
    ws.getRow(2).height = 29;
    ['Sr No.', 'Approval Date', 'Leave Description', 'Leave Start', 'Leave End', 'Leave Days Used', 'Unpaid Leave Start', 'Unpaid Leave End', 'Unpaid Leave days'].forEach((h, i) => put(ws, 2, i + 1, h));
    const before = row.takenBefore ? 1 : 0, sum = Math.max(15, 3 + before + row.lines.length);
    for (let i = 0; i < sum - 3; i++) {
      const at = i + 3, line = row.lines[i - before];
      put(ws, at, 1, i + 1);
      for (let c = 2; c <= 9; c++) put(ws, at, c, undefined, { numFmt: [2, 4, 5, 7, 8].includes(c) ? date : undefined, color: c === 6 ? red : undefined });
      if (before && i === 0) { ws.getCell(at, 3).value = BEFORE; ws.getCell(at, 6).value = row.takenBefore; }
      if (!line) continue;
      const l = line.leave, unpaid = l.leaveType === 'Unpaid', c = unpaid ? 7 : 4, L = unpaid ? ['G', 'H'] : ['D', 'E'];
      const set = (k: number, v: unknown) => { ws.getCell(at, k).value = v; };
      if (l.recordedOn) set(2, xlDate(l.recordedOn));
      const type = formTypeOf(l), note = l.remarks || '';
      set(3, l.leaveType === 'Annual' || unpaid ? note || type : `${type}, ${line.days} ${line.days === 1 ? 'day' : 'days'}${note && note !== type ? ` (${note})` : ''}`);
      set(c, xlDate(l.fromDate)); set(c + 1, xlDate(addDaysToDate(l.toDate, 1)));   // "Leave End" is the first day back
      const days = unpaid ? line.days : line.taken;
      set(c + 2, days === calendarDays(l.fromDate, l.toDate) ? { formula: `${L[1]}${at}-${L[0]}${at}`, result: days } : days);
    }
    for (let c = 1; c <= 9; c++) put(ws, sum, c, c === 1 ? 'Total leave Days Used' : undefined, { color: c === 6 ? red : undefined });
    ws.getCell(sum, 6).value = { formula: `SUM(F3:F${sum - 1})`, result: row.taken };
    ws.getCell(sum, 9).value = { formula: `SUM(I3:I${sum - 1})`, result: row.lines.reduce((t, l) => t + (l.leave.leaveType === 'Unpaid' ? l.days : 0), 0) };
    ws.mergeCells(sum, 1, sum, 5);

    const known = !!row.joining, ref = `'${ws.name.replace(/'/g, "''")}'`;
    put(top, r, 1, n + 1); put(top, r, 2, { text: row.name, hyperlink: `#${ref}!A1` }, { color: { argb: 'FF0000FF' } }); put(top, r, 3, row.designation, { size: 8 }); put(top, r, 4, row.sponsor, { size: 8 });
    put(top, r, 5, known ? xlDate(row.joining) : 'Missing', { size: 8, numFmt: date });
    put(top, r, 6, { formula: 'TODAY()', result: xlDate(localDateStr()) }, { size: 8, numFmt: date });
    put(top, r, 7, known ? { formula: `(F${r}-E${r})/30`, result: row.months } : undefined, { numFmt: number });
    put(top, r, 8, known ? { formula: `G${r}*${row.rate}`, result: row.earned } : undefined, { numFmt: number });
    put(top, r, 9, { formula: `${ref}!F${sum}`, result: row.taken }, { numFmt: number, color: red });
    put(top, r, 10, known ? { formula: `H${r}-I${r}`, result: row.remaining } : undefined, { numFmt: number });
  });
  return wb.xlsx.writeBuffer();
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export async function downloadLeaveList(rows: TrackerRow[], collar: Collar) {
  save(await (collar === 'Factory' ? buildFactoryWorkbook(rows) : buildLeaveWorkbook(rows, true)), XLSX_TYPE, `Leave tracker - ${COLLAR_LABEL[collar]} - ${localDateStr()}.xlsx`);
}
export async function downloadLeaveOverview(rows: TrackerRow[]) {
  save(await buildOverviewWorkbook(rows), XLSX_TYPE, `Leave tracker - All employees - ${localDateStr()}.xlsx`);
}
export async function downloadLeaveSheet(row: TrackerRow) {
  save(await (row.collar === 'Factory' ? buildFactoryWorkbook([row]) : buildLeaveWorkbook([row], false)), XLSX_TYPE, `Leave sheet - ${fileSafe(row.name)}.xlsx`);
}

// ─── PDF out ───
const dmy = (iso: string) => (iso ? iso.split('-').reverse().join('-') : '-');

export function buildLeavePdf(row: TrackerRow, line: TrackerLine): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const known = !!row.joining;
  const rows: [string, string][] = [
    ['Name', row.name], ['Designation', row.designation || '-'], ['Joining Date', dmy(row.joining)],
    ['Leave Start Date', dmy(line.leave.fromDate)], ['Leave End Date', dmy(line.leave.toDate)],
    ['Current Leave Balance', known ? String(line.before) : '-'], ['Requested Leave', String(line.days)],
    ['Remaining Leave Balance', known ? String(line.after) : '-'], ['Ticket Type', line.leave.ticketType || 'N/A'],
    ['Direct Manager Approval', line.leave.status],
  ];
  if (line.leave.leaveType !== 'Annual') rows.splice(3, 0, ['Leave Type', formTypeOf(line.leave)]);
  doc.setProperties({ title: `Leave Details - ${plainLetters(row.name)}` });
  doc.setLineWidth(0.9); doc.setFontSize(14);
  let y = 72;
  rows.forEach(([label, value], i) => {
    doc.setFont('helvetica', 'normal');
    const left: string[] = doc.splitTextToSize(label, 128);
    doc.setFont('helvetica', i === 0 ? 'bold' : 'normal');
    const right: string[] = doc.splitTextToSize(plainLetters(value), 179);
    const h = 34 + 22 * (Math.max(left.length, right.length) - 1);
    doc.rect(72, y, 150, h); doc.rect(222, y, 195, h);
    const put = (lines: string[], x: number) => lines.forEach((t, n) => doc.text(t, x, y + h / 2 + 5 + (n - (lines.length - 1) / 2) * 21));
    put(right, 230);
    doc.setFont('helvetica', 'normal'); put(left, 80);
    y += h;
  });
  return doc;
}
export const downloadLeavePdf = (row: TrackerRow, line: TrackerLine) =>
  save(buildLeavePdf(row, line).output('arraybuffer'), 'application/pdf', `Leave Details - ${fileSafe(row.name)}.pdf`);

// ─── Excel in: the leave history HR already keeps ───
export interface ImportedLeave { fromDate: string; toDate: string; taken: number; type: LeaveType; formType: string; remarks: string; periodText: string; recordedOn: string; guessed: boolean }
export interface ImportedPerson {
  tab: string; name: string; joining: string; rate: number | null; leaves: ImportedLeave[]; skipped: string[]; employeeId: string; sure: boolean;
  /** Only in the factory white collar Excel. */
  factory?: boolean; position?: string; sponsor?: string; notes?: string[];
  /** Only in a list with one line per employee: the total taken, the list it belongs to and the remark. */
  takenTotal?: number; list?: Collar; note?: string;
}

const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const iso = (y: number, m: number, d: number) => parseDate(`${y}-${m}-${d}`) || '';

/** "15 Dec - 02 Jan 2026", "04 - 05 Dec 2025", "19 Oct to 30 Oct 2026" … A missing year comes from the other date or the "Month" column. */
export function parsePeriod(text: string, recordedOn: string): { from: string; to: string } | null {
  const m = text.match(/^\s*(\d{1,2})\s*([a-z]+)?\.?\s*(\d{4})?\s*(?:-|–|to)\s*(\d{1,2})\s*([a-z]+)\.?\s*(\d{4})?/i);
  if (!m) return null;
  const m2 = MON[m[5].slice(0, 3).toLowerCase()], m1 = m[2] ? MON[m[2].slice(0, 3).toLowerCase()] : m2;
  if (!m1 || !m2) return null;
  let y1 = m[3] ? +m[3] : 0, y2 = m[6] ? +m[6] : 0;
  if (!y1 && !y2) y1 = +recordedOn.slice(0, 4) || 0;
  if (!y1 && !y2) return null;
  if (!y2) y2 = m2 < m1 ? y1 + 1 : y1;
  if (!y1) y1 = m1 > m2 ? y2 - 1 : y2;
  const from = iso(y1, m1, +m[1]), to = iso(y2, m2, +m[4]);
  return from && to && to >= from ? { from, to } : null;
}

const OTHER_TYPES: [RegExp, LeaveType, string][] = [
  [/marriage/i, 'Other', 'Marriage Leave'], [/patern|father/i, 'Other', 'Paternity Leave'], [/matern/i, 'Other', 'Maternity Leave'],
  [/sick|medical/i, 'Sick', 'Sick Leave'], [/unpaid/i, 'Unpaid', 'Unpaid Leave'], [/death|bereave|condolence/i, 'Other', 'Death Leave'], [/emergency/i, 'Emergency', 'Emergency Leave'],
];

/** The factory white collar Excel: a summary tab, and a tab per employee with approval date, start, end and unpaid leave. */
function readFactoryWorkbook(wb: XLSX.WorkBook, employees: PersonLike[]): ImportedPerson[] {
  const grid = (tab: string) => {
    const ws = wb.Sheets[tab], range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    const cell = (r: number, c: number): XLSX.CellObject | undefined => ws[XLSX.utils.encode_cell({ r, c })];
    return { cell, text: (r: number, c: number) => String(cell(r, c)?.v ?? '').replace(/\s+/g, ' ').trim(), rows: range.e.r + 1, cols: range.e.c + 1 };
  };
  let head = -1, col: Record<string, number> = {};
  const summary = wb.SheetNames.find(tab => {
    const g = grid(tab);
    for (let r = 0; r < Math.min(g.rows, 10); r++) {
      col = {};
      for (let c = 0; c < Math.min(g.cols, 20); c++) {
        // The heading is two rows high; "Total Leave" and "Leave Used" stand in the second one.
        for (const t of [g.text(r, c), g.text(r + 1, c)]) {
          const key = ([[/^employee name$/i, 'name'], [/^position$/i, 'position'], [/^sponsor$/i, 'sponsor'], [/^joining date$/i, 'joining'], [/^total leave/i, 'total'], [/^leave used/i, 'used']] as const).find(([re]) => re.test(t))?.[1];
          if (key && !(key in col)) col[key] = c;
        }
      }
      if (['name', 'joining', 'total', 'used'].every(k => k in col)) { head = r + 1; return true; }
    }
    return false;
  });
  if (!summary) return [];

  const g = grid(summary), out: ImportedPerson[] = [];
  const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  for (let r = head + 1; r < g.rows; r++) {
    const name = g.text(r, col.name);
    if (!name) continue;
    const link = String(g.cell(r, col.used)?.f || '').match(/^'?(.+?)'?!/)?.[1].replace(/''/g, "'");
    const tab = wb.SheetNames.find(t => t === link) || wb.SheetNames.find(t => t !== summary && [squash(t), squash(grid(t).text(0, 0))].includes(squash(name)));
    const rate = Number(String(g.cell(r, col.total)?.f || '').match(/\*\s*(\d+(?:\.\d+)?)\s*$/)?.[1]);
    const leaves: ImportedLeave[] = [], skipped: string[] = [], notes: string[] = [];
    const s = tab ? grid(tab) : null;
    if (!s) skipped.push('no tab with leave for this name');
    for (let i = 2; s && i < s.rows; i++) {
      if (/^total/i.test(s.text(i, 0))) break;
      const recordedOn = parseDate(s.cell(i, 1)?.v as Cell) || '', remarks = s.text(i, 2);
      // "Leave End" is the first day back: the sheet counts End − Start.
      const add = (c: number, unpaid: boolean) => {
        const a = s.cell(i, c)?.v, b = s.cell(i, c + 1)?.v, written = s.cell(i, c + 2);
        const noStart = a === undefined || a === '', noEnd = b === undefined || b === '';
        const typed = written && !written.f && written.v !== '' && written.v !== undefined ? Number(written.v) : null;
        if (noStart && noEnd) { if (typed) skipped.push(`line ${i + 1}: ${typed} day(s) without dates`); return; }
        const from = parseDate(a as Cell), end = parseDate(b as Cell);
        if (!from || !end) { skipped.push(`line ${i + 1}: the start or end date is missing or not clear`); return; }
        const span = calendarDays(from, end) - 1;
        if (span < 1) { skipped.push(`line ${i + 1}: the leave has no days`); return; }
        const taken = typed !== null && Number.isFinite(typed) ? typed : span;
        const said = Number(remarks.match(/(\d+(?:\.\d+)?)\s*days?\b/i)?.[1]);
        if (!unpaid && said && taken && said !== taken) notes.push(`The note says ${said} days, but the Excel counts ${taken} (${from.split('-').reverse().join('/')} to ${end.split('-').reverse().join('/')}).`);
        const other = unpaid ? OTHER_TYPES.find(t => t[1] === 'Unpaid') : taken === 0 ? OTHER_TYPES.find(([re]) => re.test(remarks)) : undefined;
        if (taken === 0 && !other) { skipped.push(`line ${i + 1}: 0 days`); return; }
        const [, type, formType] = other || [null, 'Annual' as LeaveType, 'Annual Leave'];
        leaves.push({ fromDate: from, toDate: addDaysToDate(end, -1), taken, type, formType, remarks, periodText: '', recordedOn, guessed: false });
      };
      add(3, false); add(6, true);
    }
    const m = matchEmployee('', name, employees);
    out.push({
      tab: tab || name, name, joining: parseDate(g.cell(r, col.joining)?.v as Cell) || '', rate: rate > 0 ? rate : null, leaves, skipped, notes,
      employeeId: m.emp?.id || '', sure: m.status === 'name', factory: true,
      position: 'position' in col ? g.text(r, col.position) : '', sponsor: 'sponsor' in col ? g.text(r, col.sponsor) : '',
    });
  }
  return out.some(p => wb.SheetNames.includes(p.tab)) ? out : [];   // without tabs per employee it is only a list of totals
}

export async function readLeaveWorkbook(file: File, employees: PersonLike[]): Promise<ImportedPerson[]> {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const factory = readFactoryWorkbook(wb, employees);
  if (factory.length) return factory;
  const overview = readOverviewWorkbook(wb, employees);
  if (overview.length) return overview;
  const out: ImportedPerson[] = [];
  for (const tab of wb.SheetNames) {
    const ws = wb.Sheets[tab];
    const rows = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: '', blankrows: true });
    const top = XLSX.utils.decode_range(ws['!ref'] || 'A1').s.r;
    // A tab can hold an older, closed table above the current one: the last heading is the current table.
    let head = -1;
    rows.forEach((r, i) => { if (/^employee name$/i.test(String(r[0]).trim())) head = i; });
    if (head < 0) continue;
    const firstRow = rows[head + 1] || [];
    const name = String(firstRow[0] || tab).trim();
    const joining = parseDate(firstRow[1]) || '';
    const rateCell = ws[XLSX.utils.encode_cell({ r: top + head + 1, c: 4 })];
    const rate = rateCell && !rateCell.f && typeof rateCell.v === 'number' ? rateCell.v : null;
    const leaves: ImportedLeave[] = [], skipped: string[] = [];
    for (let i = head + 1; i < rows.length; i++) {
      const [, , month, , , , takenRaw, , period, note] = rows[i];
      if (/remaining leave/i.test(String(takenRaw))) break;
      const remarks = String(note ?? '').trim();
      const periodText = typeof period === 'string' ? period.trim() : '';
      const taken = takenRaw === '' ? null : Number(takenRaw);
      if ((!periodText && !period) || taken === null) { if (taken) skipped.push(`${taken} day(s) without dates`); continue; }
      if (!Number.isFinite(taken)) { skipped.push(`${periodText}: “${takenRaw}” is not a number of days`); continue; }
      if (/cancel/i.test(remarks)) { skipped.push(`${periodText}: cancelled`); continue; }
      const recordedOn = parseDate(month) || '';
      const single = periodText ? parseDate(periodText) : parseDate(period);
      let span = single ? { from: single, to: single } : parsePeriod(periodText, recordedOn);
      const guessed = !span;
      if (!span && recordedOn) { const from = addDaysToDate(recordedOn, 1); span = { from, to: addDaysToDate(from, Math.max(0, Math.ceil(taken) - 1)) }; }
      if (!span) { skipped.push(`${periodText || 'A line'}: the dates could not be read`); continue; }
      // Days taken off the balance are annual leave whatever the remark says; 0 days means another type.
      const other = taken === 0 ? OTHER_TYPES.find(([re]) => re.test(remarks)) : undefined;
      if (taken === 0 && !other) { skipped.push(`${periodText || span.from}: 0 days`); continue; }
      const [, type, formType] = other || [null, 'Annual' as LeaveType, 'Annual Leave'];
      leaves.push({ fromDate: span.from, toDate: span.to, taken, type, formType, remarks, periodText, recordedOn, guessed });
    }
    const m = matchEmployee('', name, employees);
    out.push({ tab, name, joining, rate, leaves, skipped, employeeId: m.emp?.id || '', sure: m.status === 'name' });
  }
  if (!out.length) throw new Error('No employees were found. This page reads the office leave sheet, the “Annual Leave Tracker” and the blue collar leave record.');
  return out;
}

/** Imported lines that are not in the ERP yet. `days` for other types is left out, so it is counted from the dates. */
export function newImportedLeaves(p: ImportedPerson, employeeName: string, existing: LeaveLite[], id: () => string): TrackerLeave[] {
  const mine = existing.filter(l => l.employeeId === p.employeeId && l.status !== 'Rejected');
  return p.leaves.filter(l => !mine.some(x => x.fromDate === l.fromDate && x.toDate === l.toDate)).map(l => ({
    id: id(), employeeId: p.employeeId, employeeName, leaveType: l.type, formType: l.formType, fromDate: l.fromDate, toDate: l.toDate,
    days: calendarDays(l.fromDate, l.toDate), chargedDays: (l.type === 'Annual' ? l.taken : undefined) as number, status: 'Approved' as const, reason: '',
    ticketType: 'N/A', remarks: l.remarks || undefined, recordedOn: l.recordedOn || undefined, periodText: l.periodText || undefined,
    source: 'Excel' as const, createdAt: new Date().toISOString(),
  }));
}
