// The month register as an Excel file: one row per employee, one column per day, colours like on screen.
import type { DayCode, RegisterRow } from './attendanceRegister';
import { CODE_LABEL, isLeaveCode, isSunday } from './attendanceRegister';

const FILL: Partial<Record<DayCode, string>> = { A: 'FFF8C9CE', 1: 'FFFDE7B0', M: 'FFDCDDF7', S: 'FFCFE8F7', H: 'FFE5E9EE', O: 'FFE5E9EE' };
const fillOf = (c: DayCode) => (isLeaveCode(c) ? 'FFFCE9CF' : FILL[c]);

export async function downloadRegister(o: { rows: RegisterRow[]; dates: string[]; notUploaded: string[]; title: string; fileName: string; withOrg: boolean }) {
  const ExcelJS: any = (await import('exceljs')).default || (await import('exceljs'));
  const wb = new ExcelJS.Workbook();
  const lead = o.withOrg ? ['Badge No', 'Employee', 'Company', 'Department'] : ['Badge No', 'Employee'];
  const totals = ['Present', 'Of these, one punch', 'Absent', 'Leave', 'Medical', 'On site', 'Days off'];
  const ws = wb.addWorksheet('Register', {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 3 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '2:3' },
  });
  const solid = (argb: string) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const line = { style: 'thin', color: { argb: 'FFD5DBE1' } }, border = { top: line, left: line, bottom: line, right: line };
  ws.getCell(1, 1).value = o.title; ws.getCell(1, 1).font = { bold: true, size: 14 };

  const day = (d: string) => new Date(`${d}T00:00:00`);
  ws.getRow(2).values = [...lead, ...o.dates.map(d => day(d).toLocaleDateString('en-GB', { weekday: 'short' })), ...totals];
  ws.getRow(3).values = [...lead.map(() => ''), ...o.dates.map(d => day(d).getDate()), ...totals.map(() => '')];
  o.rows.forEach(r => {
    const e = r.employee, t = r.totals;
    ws.addRow([e.id, e.name, ...(o.withOrg ? [e.companyName || '', e.department || ''] : []), ...r.codes.map(c => c || null), t.present, t.onePunch, t.absent, t.leave, t.medical, t.site, t.off]);
  });

  const first = lead.length + 1, end = lead.length + o.dates.length;
  ws.eachRow((row: any, n: number) => {
    if (n === 1) return;
    for (let c = 1; c <= end + totals.length; c++) {
      const cell = row.getCell(c);
      cell.border = border;
      cell.alignment = { horizontal: c > 1 && c < first ? 'left' : 'center', vertical: 'middle', wrapText: n <= 3 };
      if (n <= 3) { cell.font = { bold: true }; cell.fill = solid(c >= first && c <= end && isSunday(o.dates[c - first]) ? 'FFD5DBE1' : 'FFEFF3F6'); continue; }
      const argb = c >= first && c <= end ? fillOf(cell.value as DayCode) : undefined;
      if (argb) cell.fill = solid(argb);
    }
  });
  [10, 28, ...(o.withOrg ? [24, 18] : [])].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  for (let c = first; c <= end; c++) ws.getColumn(c).width = 5;
  for (let c = end + 1; c <= end + totals.length; c++) ws.getColumn(c).width = 10;

  const key = wb.addWorksheet('What the letters mean');
  key.getColumn(1).width = 10; key.getColumn(2).width = 60;
  Object.entries(CODE_LABEL).forEach(([code, label]) => key.addRow([code, label]));
  key.addRow(['(empty)', 'No attendance was uploaded for that day, or the day is still to come']);
  if (o.notUploaded.length) { key.addRow([]); key.addRow(['Note', `No attendance in the ERP for: ${o.notUploaded.join(', ')}`]); }

  const url = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = o.fileName; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
