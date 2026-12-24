// ───────────────────────────────────────────────────────────
// MAT-ERP — Leave of all employees together
//   • one Excel file: everybody on one sheet, then white collar and blue collar in the layouts HR already uses
//   • reading those lists: they hold one line per person with the total leave taken, not the single leaves
// ───────────────────────────────────────────────────────────
import * as XLSX from 'xlsx';
import type { ImportedPerson } from './leaveSheet';
import { Cell, matchEmployee, parseDate, PersonLike } from './excelImport';
import { localDateStr } from './localDate';
import { Collar, COLLAR_LABEL, TrackerRow } from './leaveTracker';

/** Excel dates have no time zone, so they are written as UTC midnight. */
export const xlDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const dmy = (iso: string) => iso.split('-').reverse().join('/');
export const latestLeave = (r: TrackerRow): string => {
  const l = r.lines[r.lines.length - 1]?.leave;
  return l ? (l.fromDate === l.toDate ? dmy(l.fromDate) : `${dmy(l.fromDate)} - ${dmy(l.toDate)}`) : '';
};

// ─── Excel out ───
type Kind = 'date' | 'decimal';
interface Column { head: string; width: number; value: (r: TrackerRow, row: number) => unknown; kind?: Kind; left?: boolean; red?: boolean }
interface Layout { tab: string; title?: string; headFill: string; columns: Column[]; rows: TrackerRow[] }

/** Months of service as a live formula, by the rule of the employee's list. */
const monthsFormula = (collar: Collar, joined: string, now: string) =>
  collar === 'Factory' ? `(${now}-${joined})/30`
    : `IFERROR(DATEDIF(${joined},${collar === 'Blue' ? `DATE(YEAR(${now}),MONTH(${now}),1)` : now},"m"),0)`;

/** The columns every layout shares; the letters say where the cells they use stand in that layout. */
function sums(at: { joined: string; now: string; months: string; rate?: string; total: string; used: string }) {
  const known = (r: TrackerRow, formula: string, result: number | null) => (r.joining ? { formula, result } : undefined);
  return {
    joining: (r: TrackerRow) => (r.joining ? xlDate(r.joining) : 'Missing'),
    now: () => ({ formula: 'TODAY()', result: xlDate(localDateStr()) }),
    months: (r: TrackerRow, n: number) => known(r, monthsFormula(r.collar, `${at.joined}${n}`, `${at.now}${n}`), r.months),
    total: (r: TrackerRow, n: number) => known(r, `${at.months}${n}*${at.rate ? `${at.rate}${n}` : r.rate}`, r.earned),
    left: (r: TrackerRow, n: number) => known(r, `${at.total}${n}-${at.used}${n}`, r.remaining),
  };
}

function layouts(rows: TrackerRow[]): Layout[] {
  const all = sums({ joined: 'G', now: 'H', months: 'I', rate: 'J', total: 'K', used: 'L' });
  const white = sums({ joined: 'E', now: 'F', months: 'G', total: 'H', used: 'I' });
  const blue = sums({ joined: 'E', now: 'F', months: 'G', rate: 'H', total: 'I', used: 'J' });
  const first = (n: number) => (_: TrackerRow, row: number) => row - n;
  return [
    { tab: 'All employees', title: 'MAT ANNUAL LEAVE DETAILS FOR ALL EMPLOYEES', headFill: 'FFDCE6F1', rows, columns: [
      { head: 'S/N', width: 6, value: first(2) }, { head: 'Employee Name', width: 38, value: r => r.name, left: true }, { head: 'Position', width: 30, value: r => r.designation },
      { head: 'List', width: 20, value: r => COLLAR_LABEL[r.collar] }, { head: 'Sponsor', width: 18, value: r => r.sponsor }, { head: 'Passport No.', width: 16, value: r => r.passport },
      { head: 'Joining Date', width: 13, value: all.joining, kind: 'date' }, { head: 'Current Date', width: 13, value: all.now, kind: 'date' },
      { head: 'Months of Service', width: 10, value: all.months, kind: 'decimal' }, { head: 'Accrual Rate (Days/Month)', width: 13, value: r => r.rate },
      { head: 'Total Leave (Days)', width: 11, value: all.total, kind: 'decimal' }, { head: 'Leave Taken (Days)', width: 11, value: r => r.taken, kind: 'decimal', red: true }, { head: 'Balance Leave (Days)', width: 11, value: all.left, kind: 'decimal' },
      { head: 'Latest Approved Leave', width: 25, value: latestLeave }, { head: 'Remarks', width: 36, value: r => r.note, left: true },
    ] },
    { tab: 'White collar', headFill: 'FFD8E4BC', rows: rows.filter(r => r.collar !== 'Blue'), columns: [
      { head: 'Sr No.', width: 6.3, value: first(2) }, { head: 'Employee Name', width: 38, value: r => r.name }, { head: 'Position', width: 28, value: r => r.designation },
      { head: 'Sponsor', width: 16, value: r => r.sponsor }, { head: 'Joining Date', width: 12, value: white.joining, kind: 'date' }, { head: 'Current Date', width: 12.3, value: white.now, kind: 'date' },
      { head: 'Current Work Duration (M)', width: 14, value: white.months, kind: 'decimal' },
      { head: 'Total Leave (D)', width: 12, value: white.total, kind: 'decimal' }, { head: 'Leave Used (D)', width: 12, value: r => r.taken, kind: 'decimal', red: true }, { head: 'Leave Balance (D)', width: 12, value: white.left, kind: 'decimal' },
    ] },
    { tab: 'Blue collar', title: 'MAT ANNUAL LEAVE DETAILS FOR BLUE COLLAR', headFill: 'FFDCE6F1', rows: rows.filter(r => r.collar === 'Blue'), columns: [
      { head: 'S/N', width: 6, value: first(2) }, { head: 'Names', width: 38, value: r => r.name, left: true }, { head: 'Designation', width: 28, value: r => r.designation },
      { head: 'Passport No.', width: 18, value: r => r.passport }, { head: 'Joining Date', width: 14, value: blue.joining, kind: 'date' }, { head: 'Month', width: 14, value: blue.now, kind: 'date' },
      { head: 'Months of Service', width: 10, value: blue.months, red: true }, { head: 'Accrual Rate (Days/Month)', width: 13.6, value: r => r.rate },
      { head: 'Accrued Leave (Days)', width: 13, value: blue.total }, { head: 'Leave Taken (Days)', width: 13, value: r => r.taken }, { head: 'Balance Leave (Days)', width: 12, value: blue.left },
      { head: 'Approved Leave', width: 25, value: latestLeave }, { head: 'Remarks', width: 36, value: r => r.note, left: true },
    ] },
  ];
}

export async function buildOverviewWorkbook(rows: TrackerRow[]): Promise<ArrayBuffer> {
  const ExcelJS: any = (await import('exceljs')).default || (await import('exceljs'));
  const wb = new ExcelJS.Workbook();
  wb.calcProperties = { fullCalcOnLoad: true };   // the balances use TODAY()
  const thin = { style: 'thin' }, border = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = (argb: string) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const FORMAT: Record<Kind, string> = { date: 'd-mmm-yy', decimal: '#,##0.00' };

  for (const { tab, title, headFill, columns, rows: people } of layouts(rows)) {
    if (!people.length) continue;
    const ws = wb.addWorksheet(tab, {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 2 }],
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:2' },
    });
    const n = columns.length;
    const heading = (r: number, c: number, text: string | undefined, argb: string) => {
      const x = ws.getCell(r, c);
      if (text) x.value = text;
      x.font = { name: 'Calibri', size: 11, bold: true }; x.fill = fill(argb); x.border = border; x.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    };
    columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.width; });
    if (title) {
      for (let c = 1; c <= n; c++) heading(1, c, c === 1 ? title : undefined, 'FF1F497D');
      ws.getCell(1, 1).font = { name: 'Calibri', size: 20, bold: true, color: { argb: 'FFFFFFFF' } };
      ws.mergeCells(1, 1, 1, n); ws.getRow(1).height = 40;
      columns.forEach((c, i) => heading(2, i + 1, c.head, headFill));
      ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2 + people.length, column: n } };
    } else {
      // Two heading rows, the last three columns under "Leave Section".
      columns.forEach((c, i) => { const last = i >= n - 3, argb = last ? 'FFC5D9F1' : headFill; heading(1, i + 1, last ? (i === n - 3 ? 'Leave Section' : undefined) : c.head, argb); heading(2, i + 1, last ? c.head : undefined, argb); });
      for (let c = 1; c <= n - 3; c++) ws.mergeCells(1, c, 2, c);
      ws.mergeCells(1, n - 2, 1, n);
    }
    ws.getRow(2).height = 44;
    people.forEach((r, i) => columns.forEach((c, k) => {
      const x = ws.getCell(i + 3, k + 1), v = c.value(r, i + 3);
      if (v !== undefined && v !== '') x.value = v;
      x.font = { name: 'Calibri', size: 11, ...(c.red ? { color: { argb: 'FFFF0000' } } : {}) };
      x.alignment = { horizontal: c.left ? 'left' : 'center', vertical: 'middle' }; x.border = border;
      if (c.kind) x.numFmt = FORMAT[c.kind];
    }));
  }
  return wb.xlsx.writeBuffer();
}

// ─── Excel in ───
const HEADS: [RegExp, string][] = [
  [/^(s\/n|sr\.? ?no\.?)$/i, 'no'], [/^(employee )?names?$/i, 'name'], [/^(position|designation)$/i, 'position'], [/^list$/i, 'list'], [/^sponsor$/i, 'sponsor'],
  [/^joining date$/i, 'joining'], [/^accrual rate/i, 'rate'], [/^leave (taken|used)/i, 'taken'], [/^remarks$/i, 'note'],
];

/** One line per employee: joining date, days per month and the total leave taken so far. */
export function readOverviewWorkbook(wb: XLSX.WorkBook, employees: PersonLike[]): ImportedPerson[] {
  const out: ImportedPerson[] = [];
  for (const tab of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Cell[]>(wb.Sheets[tab], { header: 1, raw: true, defval: '', blankrows: true });
    const text = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
    const col: Record<string, number> = {};
    let head = -1;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      rows[i].forEach((v, c) => { const key = HEADS.find(([re]) => re.test(text(v)))?.[1]; if (key && !(key in col)) { col[key] = c; head = i; } });
    }
    if (!['no', 'name', 'joining', 'taken'].every(k => k in col)) continue;
    const sheetList: Collar = /blue/i.test(`${tab} ${rows.slice(0, head).flat().map(text).join(' ')}`) ? 'Blue' : 'White';
    for (const r of rows.slice(head + 1)) {
      const name = text(r[col.name]);
      if (!name) continue;
      const taken = Number(r[col.taken]), rate = 'rate' in col ? Number(r[col.rate]) : NaN;
      const listed = 'list' in col ? (Object.keys(COLLAR_LABEL) as Collar[]).find(c => COLLAR_LABEL[c] === text(r[col.list])) : undefined;
      const m = matchEmployee('', name, employees);
      out.push({
        tab: `${tab} ${out.length + 1}`, name, joining: parseDate(r[col.joining]) || '', rate: rate > 0 ? rate : null, leaves: [], skipped: [],
        employeeId: m.emp?.id || '', sure: m.status === 'name', list: listed || sheetList, takenTotal: Number.isFinite(taken) && taken > 0 ? taken : 0,
        position: 'position' in col ? text(r[col.position]) : '', sponsor: 'sponsor' in col ? text(r[col.sponsor]) : '', note: 'note' in col ? text(r[col.note]) : '',
      });
    }
    if ('list' in col) break;   // our own file: its other sheets repeat the same people
  }
  return out;
}
