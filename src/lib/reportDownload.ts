import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { COMPANY_NAME, PDF_COLORS, PDF_LAYOUT, currentPage, drawFooter, drawLetterhead, loadLogo, themedTable } from './pdfTheme';
import { cellText, type Cell, type ColumnKind, type ReportDoc } from './factoryReports';
import { localDateStr } from './localDate';

// Excel and PDF files for Reports > Charts. Both are made from the same
// ReportDoc the screen shows, so they always follow the filters on screen.

export interface LegendItem { label: string; color: string; shape?: 'dot' | 'line' }

const DEPT = 'Reports and Analytics';
/** Longer lists are cut in the PDF, which says so; the Excel file always has every line. */
const PDF_MAX_LINES = 300;
const fileName = (doc: ReportDoc) => `${doc.title.replace(/[^A-Za-z0-9]+/g, '_')}_${localDateStr()}`;

/** Real Excel dates and numbers, so sorting, filtering and sums work. */
function excelCell(value: Cell, kind: ColumnKind = 'text'): XLSX.CellObject | null {
  if (value === null || value === '') return null;
  if (kind === 'date' || kind === 'time') {
    const text = String(value);
    const d = new Date(text);
    const utc = kind === 'date' ? Date.parse(`${text}T00:00:00Z`) : d.getTime() - d.getTimezoneOffset() * 60000;
    if (!Number.isFinite(utc)) return { t: 's', v: text };
    return { t: 'n', v: utc / 86400000 + 25569, z: kind === 'date' ? 'dd-mmm-yyyy' : 'dd-mmm-yyyy hh:mm' };
  }
  return typeof value === 'number' ? { t: 'n', v: value } : { t: 's', v: value };
}

export function buildReportWorkbook(doc: ReportDoc): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const about = XLSX.utils.aoa_to_sheet([
    [doc.title], [doc.headline], [],
    ...doc.filters, ['Made on', cellText(localDateStr(), 'date')], [],
    ...doc.summary.map(s => [s.label, /^\d+$/.test(s.value) ? Number(s.value) : s.value]), [],
    ['How to read this'], ...doc.notes.map(n => [n]),
  ]);
  about['!cols'] = [{ wch: 28 }, { wch: 34 }];
  XLSX.utils.book_append_sheet(wb, about, 'Summary');

  doc.tables.forEach(table => {
    const ws = XLSX.utils.aoa_to_sheet([
      table.columns.map(c => c.header),
      ...table.rows.map(r => r.map((v, i) => excelCell(v, table.columns[i].kind))),
    ]);
    ws['!cols'] = table.columns.map((c, i) => ({
      wch: Math.min(45, table.rows.reduce((w, r) => Math.max(w, cellText(r[i], c.kind).length), c.header.length) + 3),
    }));
    if (ws['!ref'] && table.rows.length) ws['!autofilter'] = { ref: ws['!ref'] };
    XLSX.utils.book_append_sheet(wb, ws, table.title.slice(0, 31));
  });
  return wb;
}

export const downloadReportExcel = (doc: ReportDoc) => XLSX.writeFile(buildReportWorkbook(doc), `${fileName(doc)}.xlsx`);

/** The chart on screen as a picture, or null when the browser cannot draw it. */
async function chartPicture(svg: SVGSVGElement | null): Promise<{ data: string; ratio: number } | null> {
  if (!svg) return null;
  const { width, height } = svg.getBoundingClientRect();
  if (!width || !height) return null;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  copy.style.fontFamily = 'Arial, Helvetica, sans-serif';
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('chart')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = width * 3;
    canvas.height = height * 3;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL('image/png'), ratio: width / height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Landscape A4: first page with the figures, chart and notes, then every table. */
export async function downloadReportPdf(report: ReportDoc, svg: SVGSVGElement | null, legend: LegendItem[]) {
  const [logo, chart] = await Promise.all([loadLogo(), chartPicture(svg)]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4', compress: true });
  const C = PDF_COLORS;
  const mx = PDF_LAYOUT.marginX;
  const width = doc.internal.pageSize.getWidth() - mx * 2;
  const bottom = doc.internal.pageSize.getHeight() - PDF_LAYOUT.bottom;
  const filters = report.filters.map(([k, v]) => `${k}: ${v}`).join('  ·  ');

  drawLetterhead(doc, { logo, dept: DEPT, title: report.title, subtitle: filters, firstPage: true });
  let y = PDF_LAYOUT.firstTop + 8;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...C.ink);
  doc.text(report.headline, mx, y);
  y += 14;

  const boxW = (width - 10 * (report.summary.length - 1)) / report.summary.length;
  report.summary.forEach((s, i) => {
    const x = mx + i * (boxW + 10);
    doc.setFillColor(...C.tealSoft);
    doc.roundedRect(x, y, boxW, 44, 5, 5, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...C.muted);
    doc.text(s.label, x + 10, y + 15);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(...C.ink);
    doc.text(s.value, x + 10, y + 34);
  });
  y += 62;

  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
  const notes = report.notes.map(n => doc.splitTextToSize(n, width - 12) as string[]);
  const notesH = notes.reduce((t, n) => t + n.length * 11 + 3, 14);

  if (chart) {
    let x = mx;
    doc.setTextColor(...C.text);
    legend.forEach(l => {
      doc.setFillColor(l.color);
      if (l.shape === 'dot') doc.circle(x + 4, y - 3, 4, 'F');
      else if (l.shape === 'line') doc.rect(x + 3, y - 8, 2, 10, 'F');
      else doc.roundedRect(x, y - 7, 8, 8, 1.5, 1.5, 'F');
      doc.text(l.label, x + 13, y);
      x += doc.getTextWidth(l.label) + 30;
    });
    y += 8;
    const h = Math.min(bottom - y - notesH - 8, width / chart.ratio);
    doc.addImage(chart.data, 'PNG', mx, y, h * chart.ratio, h);
    y += h + 8;
  }

  doc.setFont('helvetica', 'bold'); doc.setTextColor(...C.ink);
  doc.text('How to read this', mx, y + 8);
  y += 21;
  doc.setFont('helvetica', 'normal'); doc.setTextColor(...C.muted);
  notes.forEach(lines => { doc.text(lines, mx, y); y += lines.length * 11 + 3; });

  report.tables.forEach(table => {
    doc.addPage();
    const startPage = currentPage(doc);
    const head = table.columns.map(c => c.header);
    const body = table.rows.slice(0, PDF_MAX_LINES).map(r => r.map((v, i) => cellText(v, table.columns[i].kind)));
    autoTable(doc, {
      ...themedTable(head, body),
      startY: PDF_LAYOUT.firstTop,
      head: [head],
      body: body.length ? body : [[{ content: 'Nothing to show for these choices', colSpan: head.length, styles: { halign: 'center' as const, textColor: C.muted } }]],
      didDrawPage: () => {
        drawLetterhead(doc, {
          logo, dept: DEPT, title: `${report.title}: ${table.title.toLowerCase()}`, subtitle: filters,
          firstPage: currentPage(doc) === startPage, badge: table.rows.length > PDF_MAX_LINES
            ? `First ${PDF_MAX_LINES} of ${table.rows.length.toLocaleString('en-US')} lines. Excel has all.`
            : `${table.rows.length} ${table.rows.length === 1 ? 'line' : 'lines'}`,
        });
      },
    });
  });
  drawFooter(doc, `${COMPANY_NAME}  ·  ${DEPT}`);
  doc.save(`${fileName(report)}.pdf`);
}
