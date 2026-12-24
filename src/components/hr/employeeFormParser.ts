// ───────────────────────────────────────────────────────────
// Reads a filled "Employee Personal Information Form" (the MAT / Global Workforce PDF)
// and turns it into ERP field values.
//
// 1. The form is a fillable PDF: every box is a named field, so the typed values are read
//    straight from the PDF (exact, no guessing).
// 2. If the file was printed / flattened ("Save as PDF" after filling), the text sitting inside
//    each box position is read instead.
// 3. A photo or scan (handwritten forms included) has no text — it is read by AI instead
//    (scanFormWithAI → Netlify function ai-read-employee-form). The HR person always reviews
//    the result before anything is saved.
// ───────────────────────────────────────────────────────────
import type { Employee } from '../../types';
import type { HRProfile } from '../../lib/hrStore';
import { parseDate, matchEmployee, MatchResult } from '../../lib/excelImport';

/** One box on the form: its PDF field name and where it sits (PDF points, origin top-left, A4 595×842). */
interface Spec { id: string; name: string; page: number; x: number; top: number; w: number; h: number }
const L = 40, R = 297.5, WN = 251.5, WF = 509;
export const FORM_SPECS: Spec[] = [
  { id: 'given', name: 'Given name(s) as on passport', page: 1, x: L, top: 280, w: WN, h: 21 },
  { id: 'surname', name: 'Surname as on passport', page: 1, x: R, top: 280, w: WN, h: 21 },
  { id: 'dob', name: 'Date of birth', page: 1, x: L, top: 335, w: WN, h: 21 },
  { id: 'birthPlace', name: 'Place of birth', page: 1, x: R, top: 335, w: WN, h: 21 },
  { id: 'nationality', name: 'Nationality', page: 1, x: L, top: 390, w: WN, h: 21 },
  { id: 'marital', name: 'Marital status', page: 1, x: R, top: 390, w: WN, h: 21 },
  { id: 'father', name: 'Father’s name', page: 1, x: L, top: 445, w: WN, h: 21 },
  { id: 'mother', name: 'Mother’s name', page: 1, x: R, top: 445, w: WN, h: 21 },
  { id: 'education', name: 'Highest level of education', page: 1, x: L, top: 500, w: WN, h: 21 },
  { id: 'blood', name: 'Blood group (optional)', page: 1, x: R, top: 500, w: WN, h: 21 },
  { id: 'passportNo', name: 'Passport number', page: 1, x: L, top: 589, w: WN, h: 21 },
  { id: 'passportExpiry', name: 'Passport expiry date', page: 1, x: R, top: 589, w: WN, h: 21 },
  { id: 'eid', name: 'Emirates ID number', page: 1, x: L, top: 644, w: WN, h: 21 },
  { id: 'eidExpiry', name: 'Emirates ID expiry date', page: 1, x: R, top: 644, w: WN, h: 21 },
  { id: 'homeId', name: 'Home country ID number (if required)', page: 1, x: L, top: 699, w: WN, h: 21 },
  { id: 'joining', name: 'Joining date', page: 1, x: R, top: 699, w: WN, h: 21 },
  { id: 'job', name: 'Job title / trade', page: 1, x: L, top: 754, w: WN, h: 21 },
  { id: 'department', name: 'Department / worksite', page: 1, x: R, top: 754, w: WN, h: 21 },
  { id: 'uaeMobile', name: 'UAE mobile number', page: 2, x: L, top: 234, w: WN, h: 29 },
  { id: 'homeMobile', name: 'Home country mobile number', page: 2, x: R, top: 234, w: WN, h: 29 },
  { id: 'email', name: 'Email address', page: 2, x: L, top: 299, w: WN, h: 29 },
  { id: 'employeeName', name: 'Employee name', page: 2, x: R, top: 299, w: WN, h: 29 },
  { id: 'uaeAddress', name: 'Current UAE address', page: 2, x: L, top: 364, w: WF, h: 29 },
  { id: 'homeAddress', name: 'Permanent home country address', page: 2, x: L, top: 429, w: WF, h: 29 },
  { id: 'emergency', name: 'Emergency contact name and relationship', page: 2, x: L, top: 494, w: WN, h: 29 },
  { id: 'emergencyPhone', name: 'Emergency phone with country code', page: 2, x: R, top: 494, w: WN, h: 29 },
  { id: 'iban', name: 'UAE bank account IBAN', page: 2, x: L, top: 598, w: WF, h: 29 },
  { id: 'tshirt', name: 'T-shirt size', page: 2, x: L, top: 671, w: WN, h: 29 },
  { id: 'shoe', name: 'Safety shoe size (include size system)', page: 2, x: R, top: 671, w: WN, h: 29 },
  { id: 'signature', name: 'Employee signature', page: 3, x: L, top: 730, w: WN, h: 29 },
  { id: 'signedDate', name: 'Date signed', page: 3, x: R, top: 730, w: WN, h: 29 },
];

const nk = (s: string) => String(s || '').toLowerCase().replace(/[’‘`´]/g, "'").replace(/[^a-z0-9]+/g, '');

let workerReady = false;
export async function loadPdfJs() {
  const pdfjs: any = await import('pdfjs-dist');
  if (!workerReady) { pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString(); workerReady = true; }
  return pdfjs;
}

export interface RawForm { values: Record<string, string>; source: 'fields' | 'text' | 'ai' | 'none'; found: number; uncertain?: string[] }

/** Read every box of the form. Throws a readable message if this is not the form. */
export async function readFormPdf(file: File): Promise<RawForm> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const values: Record<string, string> = {};
    const seen = new Set<string>();          // boxes that exist as form fields (even when empty)
    const byName = new Map(FORM_SPECS.map(s => [nk(s.name), s]));
    let textHits = 0, titleSeen = false;
    const pages: { H: number; W: number }[] = [];

    for (let p = 1; p <= Math.min(doc.numPages, 3); p++) {
      const page = await doc.getPage(p);
      const [x0, y0, x1, y1] = page.view; const W = x1 - x0, H = y1 - y0; pages.push({ W, H });
      const sc = W / 595;
      const anns: any[] = await page.getAnnotations({ intent: 'display' });
      for (const a of anns) {
        if (a.subtype !== 'Widget') continue;
        let spec = byName.get(nk(a.fieldName || ''));
        if (!spec && a.rect) {                // renamed field: fall back to its position on the page
          const ax = (a.rect[0] - x0) / sc, atop = (y1 - a.rect[3]) / sc;
          spec = FORM_SPECS.find(s => s.page === p && Math.abs(s.x - ax) < 8 && Math.abs(s.top - atop) < 8);
        }
        if (!spec) continue;
        seen.add(spec.id);
        const raw = Array.isArray(a.fieldValue) ? a.fieldValue.join(' ') : a.fieldValue;
        const v = String(raw ?? '').replace(/\s+/g, ' ').trim();
        if (v) values[spec.id] = v;
      }
      // printed / flattened copy: text that sits inside a box
      const tc = await page.getTextContent();
      const items = (tc.items as any[]).filter(i => typeof i.str === 'string' && i.str.trim());
      if (p === 1 && items.some(i => /Employee Personal Information Form/i.test(i.str))) titleSeen = true;
      for (const s of FORM_SPECS.filter(s => s.page === p && values[s.id] === undefined)) {
        const inBox = items.filter(i => {
          const x = (i.transform[4] - x0) / sc, top = (y1 - i.transform[5]) / sc;      // baseline, top-left origin
          return x >= s.x - 3 && x <= s.x + s.w + 3 && top >= s.top - 2 && top <= s.top + s.h + 3;
        }).sort((a, b) => (b.transform[5] - a.transform[5]) || (a.transform[4] - b.transform[4]));
        const v = inBox.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();
        if (v) { values[s.id] = v; textHits++; }
      }
    }
    if (seen.size < 8 && !titleSeen) throw new Error('This does not look like the MAT “Employee Personal Information Form”.');
    const source = Object.keys(values).length === 0 ? 'none' : textHits > 0 && textHits >= Object.keys(values).length / 2 ? 'text' : 'fields';
    return { values, source, found: Object.keys(values).length };
  } finally { doc.destroy?.(); }
}

// ─── Photos / scans: read by AI ─────────────────────────────
const AI_ENDPOINT = '/.netlify/functions/ai-read-employee-form';
const AI_MAX_PAGES = 6;
const AI_MAX_SIDE = 1800;

async function canvasToJpegB64(canvas: HTMLCanvasElement): Promise<string> {
  const blob: Blob | null = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85));
  if (!blob) throw new Error('Could not prepare the page image.');
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function imageToJpegB64(file: File): Promise<string> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, AI_MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale)); canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Could not prepare the page image.');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await canvasToJpegB64(canvas);
  } finally { bmp.close?.(); }
}

export async function pdfPagesToJpegB64(file: File, room: number): Promise<string[]> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out: string[] = [];
  try {
    for (let p = 1; p <= Math.min(doc.numPages, room); p++) {
      const page = await doc.getPage(p);
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(3, AI_MAX_SIDE / Math.max(v1.width, v1.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Could not prepare the page image.');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      out.push(await canvasToJpegB64(canvas));
    }
  } finally { doc.destroy?.(); }
  return out;
}

/** Read a photographed / scanned / handwritten form (one or more images, or a PDF made of pictures). */
export async function scanFormWithAI(files: File[]): Promise<RawForm> {
  const pages: string[] = [];
  for (const f of files) {
    if (pages.length >= AI_MAX_PAGES) break;
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) pages.push(...await pdfPagesToJpegB64(f, AI_MAX_PAGES - pages.length));
    else pages.push(await imageToJpegB64(f));
  }
  if (!pages.length) throw new Error('Nothing to read.');

  const results = await Promise.allSettled(pages.map(async data => {
    const res = await fetch(AI_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mediaType: 'image/jpeg', data }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `Reading failed (${res.status})`);
    return j as { values: Record<string, string>; uncertain: string[] };
  }));

  const values: Record<string, string> = {}; const unc = new Set<string>();
  let firstErr = '';
  for (const r of results) {
    if (r.status === 'rejected') { firstErr = firstErr || (r.reason?.message || 'Reading failed'); continue; }
    for (const [k, v] of Object.entries(r.value.values || {})) if (v && !values[k]) values[k] = v;     // first page with an answer wins
    (r.value.uncertain || []).forEach(k => unc.add(k));
  }
  const found = Object.keys(values).length;
  if (!found) throw new Error(firstErr || 'No filled-in boxes of the Employee Personal Information Form could be read. Try a clearer, brighter, flat photo of each page.');
  return { values, source: 'ai', found, uncertain: [...unc].filter(k => values[k] !== undefined) };
}

// ─── Values → ERP fields ────────────────────────────────────
export interface MappedItem {
  key: string;                 // key in employeeFields FIELDS
  value: string;               // what will be stored (dates ISO)
  raw: string;                 // what was written on the form
  status: 'ok' | 'warn';
  note?: string;
}
export interface MappedForm { items: MappedItem[]; problems: { label: string; raw: string; why: string }[]; pending: string[] }

const REL = new Set(['father', 'mother', 'brother', 'sister', 'wife', 'husband', 'spouse', 'son', 'daughter', 'uncle', 'aunt', 'cousin', 'friend', 'nephew', 'niece', 'grandfather', 'grandmother', 'fatherinlaw', 'motherinlaw', 'brotherinlaw', 'sisterinlaw', 'guardian', 'relative', 'colleague']);
const isRel = (s: string) => REL.has(s.toLowerCase().replace(/[^a-z]/g, ''));

export function splitEmergency(raw: string): { name: string; relation: string } {
  const t = raw.trim();
  let m = t.match(/^(.*?)\s*[\(\[]\s*(.+?)\s*[\)\]]\s*$/);
  if (m && m[1]) return { name: m[1].trim(), relation: m[2].trim() };
  const parts = t.split(/\s+[-–—]\s+|\s*[,/|:;]\s*/).map(x => x.trim()).filter(Boolean);
  if (parts.length > 1) {
    const ri = parts.findIndex(isRel);
    if (ri >= 0) return { name: parts.filter((_, i) => i !== ri).join(' '), relation: parts[ri] };
    return { name: parts[0], relation: parts.slice(1).join(' ') };
  }
  const w = t.split(/\s+/);
  if (w.length > 1 && isRel(w[0])) return { name: w.slice(1).join(' '), relation: w[0] };
  if (w.length > 1 && isRel(w[w.length - 1])) return { name: w.slice(0, -1).join(' '), relation: w[w.length - 1] };
  return { name: t, relation: '' };
}

export function normaliseBlood(raw: string): string | null {
  const s = raw.toLowerCase().replace(/group|blood|type/g, '').replace(/\s+/g, '')
    .replace(/positive|pos|\+ve|ve\+/g, '+').replace(/negative|neg|-ve|ve-|–/g, '-');
  const m = s.match(/^(ab|a|b|o)([+-])$/);
  return m ? m[1].toUpperCase() + m[2] : null;
}

export function formatEid(raw: string): { v: string; ok: boolean } {
  const d = raw.replace(/\D/g, '');
  return d.length === 15 ? { v: `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7, 14)}-${d.slice(14)}`, ok: true } : { v: raw.trim(), ok: false };
}

const DATE_IDS = new Set(['dob', 'passportExpiry', 'eidExpiry', 'joining', 'signedDate']);
const LABEL: Record<string, string> = Object.fromEntries(FORM_SPECS.map(s => [s.id, s.name]));

export function mapForm(values: Record<string, string>, uncertain: string[] = []): MappedForm {
  const items: MappedItem[] = []; const problems: MappedForm['problems'] = []; const pending: string[] = [];
  let cur = '';
  const add = (key: string, value: string, raw: string, note?: string) => {
    const n = note || (uncertain.includes(cur) ? 'Handwriting was hard to read — check against the paper' : undefined);
    items.push({ key, value, raw, status: n ? 'warn' : 'ok', note: n });
  };
  const bad = (id: string, raw: string, why: string) => problems.push({ label: LABEL[id], raw, why });

  for (const s of FORM_SPECS) {
    const raw = (values[s.id] || '').trim(); if (!raw) continue;
    cur = s.id;
    if (/^pending\b/i.test(raw)) { pending.push(LABEL[s.id]); continue; }
    if (DATE_IDS.has(s.id)) {
      const d = parseDate(raw);
      if (!d) { bad(s.id, raw, 'not a valid date (use DD/MM/YYYY)'); continue; }
      const key = ({ dob: 'dob', passportExpiry: 'passportExpiryDate', eidExpiry: 'emiratesIdExpiry', joining: 'joiningDate', signedDate: 'formSignedDate' } as any)[s.id];
      add(key, d, raw); continue;
    }
    switch (s.id) {
      case 'given': add('firstName', raw, raw); break;
      case 'surname': add('surname', raw, raw); break;
      case 'birthPlace': add('birthPlace', raw, raw); break;
      case 'nationality': add('passportCountry', raw, raw); break;
      case 'marital': {
        const t = raw.toLowerCase();
        const v = /^(single|unmarried|bachelor)/.test(t) ? 'Single' : /^married/.test(t) ? 'Married' : /^divorc/.test(t) ? 'Divorced' : /^widow/.test(t) ? 'Widowed' : '';
        v ? add('maritalStatus', v, raw) : bad(s.id, raw, 'use Single, Married, Divorced or Widowed'); break;
      }
      case 'father': add('fatherName', raw, raw); break;
      case 'mother': add('motherName', raw, raw); break;
      case 'education': add('education', raw, raw); break;
      case 'blood': { const b = normaliseBlood(raw); b ? add('bloodGroup', b, raw) : bad(s.id, raw, 'not a blood group (e.g. O+, AB-)'); break; }
      case 'passportNo': add('passportNumber', raw.replace(/\s+/g, '').toUpperCase(), raw); break;
      case 'eid': { const e = formatEid(raw); add('emiratesId', e.v, raw, e.ok ? undefined : 'Emirates ID should have 15 digits — check'); break; }
      case 'homeId': add('homeCountryId', raw, raw); break;
      case 'job': add('designation', raw, raw); break;
      case 'department': add('department', raw, raw); break;
      case 'uaeMobile': add('phone', raw, raw); break;
      case 'homeMobile': add('homeCountryPhone', raw, raw); break;
      case 'email': /^\S+@\S+\.\S+$/.test(raw) ? add('email', raw, raw) : bad(s.id, raw, 'email address is not valid'); break;
      case 'employeeName': add('name', raw, raw); break;
      case 'uaeAddress': add('uaeAddress', raw, raw); break;
      case 'homeAddress': add('homeAddress', raw, raw); break;
      case 'emergency': { const e = splitEmergency(raw); add('emergencyName', e.name, raw); if (e.relation) add('emergencyRelation', e.relation, raw); break; }
      case 'emergencyPhone': add('emergencyPhone', raw, raw); break;
      case 'iban': { const v = raw.replace(/\s+/g, '').toUpperCase(); add('iban', v, raw, /^AE\d{21}$/.test(v) ? undefined : 'IBAN should be AE + 21 digits (23 characters) — check'); break; }
      case 'tshirt': add('tshirtSize', raw.toUpperCase(), raw); break;
      case 'shoe': add('safetyShoeSize', raw.toUpperCase(), raw); break;
      case 'signature': add('formSigned', 'Yes', raw); break;
    }
  }
  return { items, problems, pending };
}

// ─── Which employee is this form about? ─────────────────────
const digits = (s?: string | null) => String(s || '').replace(/\D/g, '');
const compact = (s?: string | null) => String(s || '').replace(/\s+/g, '').toUpperCase();

export function matchFormEmployee(values: Record<string, string>, employees: Employee[], profiles: HRProfile[]): { emp?: Employee; how: string; candidates: Employee[]; match?: MatchResult } {
  const pmap = new Map(profiles.map(p => [p.id, p]));
  const eid = digits(values.eid);
  if (eid.length === 15) { const hit = employees.filter(e => digits(pmap.get(e.id)?.emiratesId) === eid); if (hit.length === 1) return { emp: hit[0], how: 'Emirates ID', candidates: hit }; }
  const pp = compact(values.passportNo);
  if (pp.length >= 5) { const hit = employees.filter(e => compact(e.passportNumber) === pp); if (hit.length === 1) return { emp: hit[0], how: 'Passport number', candidates: hit }; }
  const names = [values.employeeName, [values.given, values.surname].filter(Boolean).join(' ')].map(x => (x || '').trim()).filter(Boolean);
  for (const n of names) {
    const m = matchEmployee('', n, employees);
    if (m.emp && (m.status === 'name' || m.status === 'name-partial')) return { emp: m.emp as Employee, how: m.status === 'name' ? 'Name' : 'Name (partial) – check', candidates: m.candidates as Employee[], match: m };
    if (m.candidates.length > 1) return { how: 'Several people share this name', candidates: m.candidates as Employee[], match: m };
  }
  return { how: 'Not found', candidates: [] };
}
