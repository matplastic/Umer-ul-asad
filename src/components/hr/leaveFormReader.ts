// Reads the signed "Leave Request Form" (scan or photo) for the Leave Tracker.
// Every page is one form, so a stack scanned into one PDF works too. The page picture goes to the
// Netlify function ai-read-leave-form. If that cannot be reached, the text the scanner put in the PDF
// is used instead, and a person checks it before it is saved.
import { auth } from '../../lib/googleDrive';
import { parseDate } from '../../lib/excelImport';
import type { FormReading } from '../../lib/leaveTracker';
import { imageToJpegB64, loadPdfJs, pdfPagesToJpegB64 } from './employeeFormParser';

export const MAX_FORM_PAGES = 30;
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

async function pdfTexts(file: File): Promise<string[]> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    if (doc.numPages > MAX_FORM_PAGES) throw new Error(`This file has ${doc.numPages} pages. Upload at most ${MAX_FORM_PAGES} at a time.`);
    const out: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const items = (await (await doc.getPage(p)).getTextContent()).items as any[];
      // Text on the same line can sit a little higher or lower on a scan.
      const lines: { y: number; parts: { x: number; s: string }[] }[] = [];
      for (const i of items) {
        if (typeof i.str !== 'string' || !i.str.trim()) continue;
        const x = i.transform[4], y = i.transform[5];
        const line = lines.find(l => Math.abs(l.y - y) < 4);
        if (line) line.parts.push({ x, s: i.str }); else lines.push({ y, parts: [{ x, s: i.str }] });
      }
      out.push(lines.sort((a, b) => b.y - a.y).map(l => l.parts.sort((a, b) => a.x - b.x).map(q => q.s).join(' ')).join('\n'));
    }
    return out;
  } finally { doc.destroy?.(); }
}

/** What can be taken from the printed text and the file name ("Name-04.12.2026.pdf"). */
export function readFormText(text: string, fileName: string): FormReading | null {
  const isForm = /leave request form|required by/i.test(text);
  const fromFile = fileName.match(/^(.*?)[\s\-_]+(\d{1,2}[.\-_]\d{1,2}[.\-_]\d{4})/);
  if (!isForm && !fromFile) return null;
  const dates = text.slice(Math.max(0, text.search(/leave dates/i)));
  const start = dates.match(/\d{1,2}\s?[.\/]\s?\d{1,2}\s?[.\/]\s?\d{4}/)?.[0].replace(/\s/g, '') || fromFile?.[2].replace(/_/g, '.') || '';
  const days = text.match(/days\s*:\s*(\d{1,2}(?:[.,]5)?)\b/i)?.[1];
  const name = fromFile?.[1].replace(/_/g, ' ') || text.match(/required\s*by\s*:?[ \t]*([^\n]+)/i)?.[1] || '';
  return {
    name: name.trim(), startDate: (isForm || fromFile ? parseDate(start) : '') || '', returnDate: '', days: days ? Number(days.replace(',', '.')) : null,
    formType: '', approved: false, explanation: '', uncertain: [], source: 'text',
  };
}

async function readPicture(data: string): Promise<FormReading | 'other page'> {
  const user = auth.currentUser;
  if (!user) throw new Error('Your session has expired. Sign in again.');
  const res = await fetch('/.netlify/functions/ai-read-leave-form', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` }, body: JSON.stringify({ data }),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j) throw new Error(j?.error || 'The form reader could not be reached.');
  return j.isLeaveForm ? { ...j, source: 'ai' } : 'other page';
}

/** One reading per leave form found in the file. */
export async function readLeaveForms(file: File): Promise<FormReading[]> {
  const pdf = isPdf(file);
  const texts = pdf ? await pdfTexts(file) : [''];
  const pictures = pdf ? await pdfPagesToJpegB64(file, MAX_FORM_PAGES) : [await imageToJpegB64(file)];
  const out: FormReading[] = [];
  let failure = '';
  for (let i = 0; i < pictures.length; i++) {
    try {
      const r = await readPicture(pictures[i]);
      if (r !== 'other page') out.push(r);
    } catch (e: any) {
      const r = readFormText(texts[i], pictures.length === 1 ? file.name : '');
      if (r) out.push(r); else failure = e?.message || 'The form could not be read.';
    }
  }
  if (!out.length) throw new Error(failure || 'No leave request form was found in this file.');
  return out;
}
