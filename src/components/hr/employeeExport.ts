// ───────────────────────────────────────────────────────────
// MAT-ERP — employee downloads (pure helpers, no UI).
//  • Excel / PDF of any chosen fields, for one employee or many
//  • full single-employee profile PDF
//  • the BARSSS payroll sheet in the exact column layout, with a "missing data" report
// ───────────────────────────────────────────────────────────
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Employee } from '../../types';
import { HRProfile, fmtD } from '../../lib/hrStore';
import {
  COMPANY_NAME, PDF_COLORS, PDF_LAYOUT, loadLogo, drawLetterhead, drawFooter, themedTable, currentPage,
} from '../../lib/pdfTheme';
import { FieldDef, FIELDS, EXPORT_GROUPS, exportValue, getValue, splitName } from './employeeFields';

export interface ExportRow { emp: Employee; prof?: HRProfile }

const today = () => new Date().toISOString().slice(0, 10);
const safeName = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Employee';

/** Fields in catalogue order. For many-employee lists Badge No + Name always lead. */
export function orderFields(keys: Iterable<string>, forList: boolean): FieldDef[] {
  const want = new Set(keys);
  if (forList) { want.add('id'); want.add('name'); }
  return FIELDS.filter(f => want.has(f.key));
}

const cellText = (f: FieldDef, r: ExportRow) => {
  const v = exportValue(f, r.emp, r.prof);
  return v === '' ? '—' : String(v);
};

// ─── Excel ──────────────────────────────────────────────────
/** One row per employee, one column per chosen field. */
export function exportEmployeesExcel(rows: ExportRow[], fields: FieldDef[], fileName: string) {
  const headers = fields.map(f => f.label);
  const data = rows.map(r => fields.map(f => exportValue(f, r.emp, r.prof)));
  const ws = XLSX.utils.aoa_to_sheet([headers, ...data]);
  ws['!cols'] = fields.map(f => ({ wch: Math.max(12, Math.min(34, Math.round(f.width / 7))) }));
  if (rows.length) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: fields.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Employees');
  XLSX.writeFile(wb, fileName);
}

/** One employee: a tidy two-column sheet (Field | Value), grouped. */
export function exportEmployeeExcel(row: ExportRow, fields: FieldDef[], fileName: string) {
  const aoa: (string | number)[][] = [[row.emp.name], [`Badge ${row.emp.id}`], ['']];
  for (const g of EXPORT_GROUPS) {
    const fs = fields.filter(f => f.group === g.id);
    if (!fs.length) continue;
    aoa.push([g.label.toUpperCase(), '']);
    fs.forEach(f => aoa.push([f.label, exportValue(f, row.emp, row.prof)]));
    aoa.push(['', '']);
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 28 }, { wch: 44 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Profile');
  XLSX.writeFile(wb, fileName);
}

// ─── PDF ────────────────────────────────────────────────────
/** A table of many employees (landscape). Wide selections continue on following pages with Badge + Name repeated. */
export async function exportEmployeesPdf(rows: ExportRow[], fields: FieldDef[], title: string, fileName: string) {
  const logo = await loadLogo();
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });
  const startPage = currentPage(doc);
  const hdr = () => drawLetterhead(doc, {
    logo, dept: 'Human Resources Department', title, subtitle: `${rows.length} employee${rows.length === 1 ? '' : 's'}`,
    firstPage: currentPage(doc) === startPage,
  });
  const head = fields.map(f => f.label);
  const body = rows.map(r => fields.map(f => cellText(f, r)));
  const t = themedTable(head, body);
  autoTable(doc, {
    ...t, startY: PDF_LAYOUT.firstTop, head: [head], body,
    styles: { ...(t.styles as any), fontSize: 7, cellPadding: { top: 3, bottom: 3, left: 4, right: 4 } },
    headStyles: { ...(t.headStyles as any), fontSize: 7, cellPadding: { top: 5, bottom: 5, left: 4, right: 4 } },
    horizontalPageBreak: true, horizontalPageBreakRepeat: [0, 1],
    didDrawPage: () => { hdr(); },
  });
  drawFooter(doc, `${COMPANY_NAME}  ·  HR Department  ·  ${fmtD(today())}`);
  doc.save(fileName);
}

/** One employee as a profile sheet: a section per group, optional documents list and record summary. */
export async function exportEmployeeCardPdf(opts: {
  row: ExportRow; fields: FieldDef[];
  documents?: { docType: string; docNumber?: string; issueDate?: string; expiryDate?: string }[];
  summary?: [string, string][];
}) {
  const { row, fields } = opts;
  const logo = await loadLogo();
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  const startPage = currentPage(doc);
  const hdr = () => drawLetterhead(doc, {
    logo, dept: 'Human Resources Department', title: 'Employee Profile', subtitle: `${row.emp.name} · Badge ${row.emp.id}`,
    firstPage: currentPage(doc) === startPage,
  });
  const section = (title: string, rows: [string, string][], startY: number) => {
    autoTable(doc, {
      ...themedTable([title, ''], rows), startY, head: [[title, '']], body: rows,
      columnStyles: { 0: { cellWidth: 160, fontStyle: 'bold', textColor: PDF_COLORS.muted }, 1: { halign: 'left' } },
      didParseCell: (d) => { if (d.section === 'body' && d.column.index === 1) d.cell.styles.halign = 'left'; },
      didDrawPage: () => { hdr(); },
    });
    return (doc as any).lastAutoTable.finalY + 14;
  };
  let y = PDF_LAYOUT.firstTop;
  for (const g of EXPORT_GROUPS) {
    const fs = fields.filter(f => f.group === g.id);
    if (!fs.length) continue;
    y = section(g.id === 'basic' ? 'Employee' : g.label, fs.map(f => [f.label, cellText(f, row)] as [string, string]), y);
  }
  if (opts.summary?.length) y = section('Record summary', opts.summary.map(s => [s[0], s[1] || '—'] as [string, string]), y);
  if (opts.documents?.length) {
    const head = ['Document', 'Number', 'Issued', 'Expiry'];
    const body = opts.documents.map(d => [d.docType, d.docNumber || '—', fmtD(d.issueDate), fmtD(d.expiryDate)]);
    autoTable(doc, { ...themedTable(head, body), startY: y, head: [head], body, didDrawPage: () => { hdr(); } });
  }
  drawFooter(doc, `${COMPANY_NAME}  ·  HR Department`);
  doc.save(`Employee_Profile_${safeName(row.emp.name)}.pdf`);
}

// ─── BARSSS payroll sheet ───────────────────────────────────
/**
 * Fixed values and codes of the BARSSS sheet. Edit here if the payroll team confirms a different code.
 *  typ / wageOpType : "1 (fixed)" and "1 Monthly" in the BARSSS guide
 *  currency         : the guide says "AED currency code — confirm with system team"
 */
export const BARSSS_DEFAULTS = { typ: 1, wageOpType: 1, currency: 'AED' };

type Get = (e: Employee, p: HRProfile) => string | number;
const iso = (v?: string) => v || '';
const sexCode = (p: HRProfile) => p.gender === 'Male' ? 1 : p.gender === 'Female' ? 2 : '';
const marCode = (p: HRProfile) => p.maritalStatus === 'Married' ? 1 : p.maritalStatus === 'Single' ? 2 : '';
const payGroupCode = (p: HRProfile) => p.paymentGroup === 'Personnel' ? 1 : p.paymentGroup === 'Union' ? 2 : p.paymentGroup === 'Intern' ? 3 : '';
const calcCode = (p: HRProfile) => p.wageCalcType === 'Net' ? 1 : p.wageCalcType === 'Gross' ? 2 : '';

interface BarsssCol { header: string; get: Get; need?: boolean }
export const BARSSS_COLUMNS: BarsssCol[] = [
  { header: 'Typ', get: () => BARSSS_DEFAULTS.typ },
  { header: 'Code', get: e => e.id, need: true },
  { header: 'Name', get: (e, p) => p.firstName || splitName(e.name).first, need: true },
  { header: 'Surname', get: (e, p) => p.surname || splitName(e.name).last, need: true },
  { header: 'Sex', get: (_, p) => sexCode(p), need: true },
  { header: 'Marital_Status', get: (_, p) => marCode(p), need: true },
  { header: 'BirthDate', get: (_, p) => iso(p.dob), need: true },
  { header: 'Education', get: (_, p) => p.educationCode || '', need: true },
  { header: 'InDate', get: (_, p) => iso(p.joiningDate), need: true },
  { header: 'SSCNo', get: (_, p) => p.sscNo || '' },
  { header: 'Group_InDate', get: (_, p) => iso(p.groupInDate) },
  { header: 'Firm_InDate', get: (_, p) => iso(p.firmInDate || p.joiningDate) },
  { header: 'Location_InDate', get: (_, p) => iso(p.locationInDate || p.joiningDate) },
  { header: 'Rights_BegDate', get: (_, p) => iso(p.rightsBegDate || p.joiningDate) },
  { header: 'Worker_Type', get: (_, p) => p.workerType || '' },
  { header: 'Person_Type', get: (_, p) => p.personType || '', need: true },
  { header: 'PaymentGroup.Code', get: (_, p) => payGroupCode(p), need: true },
  { header: 'Payment_Type', get: (_, p) => p.paymentMode === 'WPS Bank' ? 3 : '', need: true },
  { header: 'Wage_Wage', get: (_, p) => p.basicSalary ?? '', need: true },
  { header: 'Wage_Calc_Type', get: (_, p) => calcCode(p), need: true },
  { header: 'Wage_Op_Type', get: () => BARSSS_DEFAULTS.wageOpType },
  { header: 'Wage_Curr_Type', get: (_, p) => p.wageCurrCode || BARSSS_DEFAULTS.currency },
  { header: 'IBAN', get: (_, p) => p.iban || '', need: true },
  { header: 'IdentificationInfo.Father', get: (_, p) => p.fatherName || '' },
  { header: 'IdentificationInfo.Mother', get: (_, p) => p.motherName || '' },
  { header: 'IdentificationInfo.BirthPlace', get: (_, p) => p.birthPlace || '' },
  { header: 'IdentificationInfo.BirthDate', get: (_, p) => iso(p.dob), need: true },
  { header: 'IdentificationInfo.Status', get: (_, p) => marCode(p), need: true },
  { header: 'IdentificationInfo.Blood_Group', get: (_, p) => p.bloodGroup || '' },
  { header: 'IdentificationInfo.Nationality', get: e => e.passportCountry || '', need: true },
  { header: 'PassportNo', get: e => e.passportNumber || '', need: true },
  { header: 'PassportInfo.BegDate', get: e => iso(e.passportIssueDate || undefined), need: true },
  { header: 'PassportInfo.EndDate', get: e => iso(e.passportExpiryDate || undefined), need: true },
  { header: 'PassportInfo.CountryDefInfo.Code', get: (_, p) => p.countryCode || '' },
  { header: 'Extensions.EasyCustBO.LABORCARD', get: (_, p) => p.labourCardNo || '', need: true },
  { header: 'Extensions.EasyCustBO.LABORCARDSTARTDATE', get: (_, p) => iso(p.labourCardStartDate), need: true },
  { header: 'Extensions.EasyCustBO.LABORCARDOUTDATE', get: (_, p) => iso(p.labourCardExpiry), need: true },
  { header: 'Extensions.EasyCustBO.IDNUMBER', get: (_, p) => p.emiratesId || '', need: true },
  { header: 'Extensions.EasyCustBO.IDNUMBERSTARTDATE', get: (_, p) => iso(p.emiratesIdStartDate), need: true },
  { header: 'Extensions.EasyCustBO.IDNUMBEROUTDATE', get: (_, p) => iso(p.emiratesIdExpiry), need: true },
];

/**
 * Downloads the BARSSS sheet (exact column order) plus a "Missing data" sheet listing, per employee,
 * which required columns are still empty. Returns how many employees are complete.
 */
export function exportBarsssExcel(rows: ExportRow[]): { total: number; complete: number } {
  const headers = BARSSS_COLUMNS.map(c => c.header);
  const data: (string | number)[][] = [];
  const missing: (string | number)[][] = [];
  let complete = 0;
  for (const r of rows) {
    const p: HRProfile = r.prof || { id: r.emp.id };
    const line = BARSSS_COLUMNS.map(c => c.get(r.emp, p));
    data.push(line);
    const gaps = BARSSS_COLUMNS.filter((c, i) => c.need && (line[i] === '' || line[i] === undefined)).map(c => c.header);
    // the guide also expects these three from the Directory / profile
    if (!r.emp.department) gaps.push('Department');
    if (!p.designation) gaps.push('Designation');
    if (!p.workLocation) gaps.push('Work Location');
    if (gaps.length === 0) complete++; else missing.push([r.emp.id, r.emp.name, gaps.length, gaps.join(', ')]);
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...data]);
  ws['!cols'] = headers.map(h => ({ wch: Math.max(12, Math.min(40, h.length + 2)) }));
  // keep IBAN / IDs / codes as text so Excel never turns them into numbers
  data.forEach((line, ri) => BARSSS_COLUMNS.forEach((c, ci) => {
    if (['Code', 'IBAN', 'SSCNo', 'PassportNo', 'Extensions.EasyCustBO.LABORCARD', 'Extensions.EasyCustBO.IDNUMBER'].includes(c.header) && line[ci] !== '') {
      const cell = ws[XLSX.utils.encode_cell({ r: ri + 1, c: ci })]; if (cell) { cell.t = 's'; cell.v = String(line[ci]); }
    }
  }));
  XLSX.utils.book_append_sheet(wb, ws, 'BARSSS');
  const mws = XLSX.utils.aoa_to_sheet([['Badge No', 'Employee', 'Missing count', 'Still empty'], ...missing]);
  mws['!cols'] = [{ wch: 10 }, { wch: 28 }, { wch: 14 }, { wch: 110 }];
  XLSX.utils.book_append_sheet(wb, mws, 'Missing data');
  const notes = XLSX.utils.aoa_to_sheet([
    ['BARSSS sheet — notes'],
    ['Typ = 1 and Wage_Op_Type = 1 (monthly) are fixed. Wage_Curr_Type uses the Currency Code in Employee 360, or "AED" when empty — confirm the code with the system team.'],
    ['Sex: 1 Male, 2 Female. Marital_Status / IdentificationInfo.Status: 1 Married, 2 Single. PaymentGroup.Code: 1 Personnel, 2 Union, 3 Intern. Payment_Type: 3 = Bank (WPS). Wage_Calc_Type: 1 Net, 2 Gross.'],
    ['Firm_InDate, Location_InDate and Rights_BegDate fall back to the Joining Date when they are not entered separately.'],
    ['SSCNo, Person_Type and Worker_Type need confirmation from the system team for UAE staff.'],
    ['Dates are written YYYY-MM-DD.'],
  ]);
  notes['!cols'] = [{ wch: 150 }];
  XLSX.utils.book_append_sheet(wb, notes, 'Notes');
  XLSX.writeFile(wb, `BARSSS_Employee_Sheet_${today()}.xlsx`);
  return { total: rows.length, complete };
}

/** Handy for the export window: how many chosen fields are empty for this employee. */
export const countBlank = (row: ExportRow, fields: FieldDef[]) => fields.filter(f => getValue(f, row.emp, row.prof).trim() === '').length;
