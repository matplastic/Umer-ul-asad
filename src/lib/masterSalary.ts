// ───────────────────────────────────────────────────────────
// MAT-ERP — Master salary sheet engine (pure helpers, no UI).
//  • reads the FACTORY salary sheet and the PMO payroll workbook (with its time-sheet tabs)
//  • puts every person under the right company (supplier in the sheet → company in the ERP → a person decides)
//  • joins the same person working in the factory AND on site
//  • lists everything that should be checked before paying
//  • compares the company in the sheet with the company saved in the Directory
//  • writes the finished Excel: one summary + one tab per company
// ───────────────────────────────────────────────────────────
import * as XLSX from 'xlsx';
import type { Employee } from '../types';
import { matchEmployee, normName } from './excelImport';

export type CompanyKey = 'TXM' | 'STAR' | 'SYNERGY' | 'NOOR' | 'AEGEAN' | 'PLASTIC' | 'UAQ' | 'CASH';
export interface CompanyDef { key: CompanyKey; tab: string; summary: string; erp: string; layout: 'full' | 'star' | 'aegean' | 'plastic' | 'simple'; sponsor: string }
/** Order = order of the lines on the summary. `erp` = the name used when the Directory has no company of this kind yet. */
export const MASTER_COMPANIES: CompanyDef[] = [
  { key: 'TXM', tab: 'TXM', summary: 'AEGEAN - TXM', erp: 'TXM', layout: 'full', sponsor: '' },
  { key: 'STAR', tab: 'STAR', summary: 'AEGEAN - STAR', erp: 'Star', layout: 'star', sponsor: '' },
  { key: 'SYNERGY', tab: 'SYNERGY', summary: 'AEGEAN - SYNERGY', erp: 'Synergy', layout: 'full', sponsor: '' },
  { key: 'NOOR', tab: 'Noor Al', summary: 'AEGEAN - NOOR AL', erp: 'Noor Al', layout: 'full', sponsor: '' },
  { key: 'AEGEAN', tab: 'Mat Aegean', summary: 'AEGEAN - MAT AEGEAN (WPS)', erp: 'Aegean Mat', layout: 'aegean', sponsor: 'AEGEAN - WPS' },
  { key: 'PLASTIC', tab: 'Mat Plastic Dubai', summary: 'AEGEAN - MAT PLASTIC', erp: 'MAT Dubai', layout: 'plastic', sponsor: 'MAT - MAT PLASTIC - EDENRED' },
  { key: 'UAQ', tab: 'Mat Plastic Umm Al Quwain', summary: 'AEGEAN - MAT UMM AL QUWAIN', erp: 'MAT UAQ', layout: 'simple', sponsor: 'MAT - UMM AL QUWAIN - EDENRED' },
  { key: 'CASH', tab: 'Mat Cash', summary: 'AEGEAN - MAT CASH', erp: 'MAT CASH', layout: 'plastic', sponsor: 'MAT - CASH' },
];
export const companyDef = (k: CompanyKey) => MASTER_COMPANIES.find(c => c.key === k)!;

/** Badges are compared without spaces and capitals: "F0214" and "F0214 " look the same on screen and are the same badge for people. */
export const badgeKey = (id: string) => String(id ?? '').replace(/\s+/g, '').toLowerCase();

/** Reads any spelling of a company. 'MAT' = one of our own companies, but not known which one. */
export function companyKeyOf(raw: unknown): CompanyKey | 'MAT' | 'OTHER' | null {
  const s = normName(String(raw ?? ''));
  if (!s) return null;
  if (/\btxm\b/.test(s)) return 'TXM';
  if (/\bstar\b/.test(s)) return 'STAR';
  if (/synergy/.test(s)) return 'SYNERGY';
  if (/\bbishop\b|\bnoor\b/.test(s)) return 'NOOR';
  if (/\bksa\b|\bdoha\b|\bqatar\b|\belite\b|\bsmart\b/.test(s)) return 'OTHER';   // paid from other sheets
  if (/\buaq\b|\bumm\b|quwain|quawin/.test(s)) return 'UAQ';
  if (/\bcash\b/.test(s)) return 'CASH';
  if (/aegean/.test(s)) return 'AEGEAN';
  if (/\bmat\b/.test(s)) return 'MAT';
  return null;
}
/** Same, for the company saved in the Directory: "MAT Dubai" / "MAT Plastic Industries LLC" are the Mat Plastic tab. */
export const erpCompanyKey = (raw: unknown): CompanyKey | 'OTHER' | null => { const k = companyKeyOf(raw); return k === 'MAT' ? 'PLASTIC' : k; };

// ─── Reading the uploaded files ─────────────────────────────
export type SheetKind = 'factory' | 'pmo';
export interface SourceRow {
  key: string; code: string; name: string; companyText: string; kind: SheetKind; file: string;
  salary: number; basic: number; days: number; ot: number; hol: number; advance: number; adjustment: number;
  otAmount: number;      // overtime money as paid by the sheet
  total: number;         // TOTAL as paid by the sheet
  calcOt: number; calcTotal: number;   // what the hours and days give
}
export interface TimeSheet { tab: string; name: string; salary: number; basic: number; days: number; ot: number; hol: number; otAmount: number; total: number }
export interface ParsedSalaryFile { file: string; kind: SheetKind; rows: SourceRow[]; timeSheets: TimeSheet[]; sheetTotal: number | null; title: string }

type Cell = string | number | boolean | null | undefined;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: Cell): number => { if (typeof v === 'number') return isFinite(v) ? v : 0; const n = parseFloat(String(v ?? '').replace(/aed|,|\s/gi, '')); return isFinite(n) ? n : 0; };
const txt = (v: Cell) => String(v ?? '').replace(/\s+/g, ' ').trim();
const H = (v: Cell) => normName(String(v ?? ''));
const grid = (ws: XLSX.WorkSheet): Cell[][] => XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: '', blankrows: true });

function readPayrollTab(rows: Cell[][], file: string, kind: SheetKind) {
  const head = rows.findIndex((r, i) => i < 40 && r.some(c => H(c) === 'name') && r.some(c => H(c) === 'company') && r.some(c => H(c) === 'days'));
  if (head < 0) return null;
  const h = rows[head].map(H);
  const col = (...names: string[]) => h.findIndex(x => names.includes(x));
  const last = (name: string) => h.lastIndexOf(name);
  const c = {
    code: col('number', 'badge', 'badge no', 'code'), name: col('name'), company: col('company'), salary: col('salary'), basic: col('basic'), days: col('days'),
    ot: col('overtime hour', 'overtime hours'), hol: col('holy day overtime hour', 'holiday overtime hour'), otTotal: col('total overtime amount'),
    advance: col('advance', 'advance salary'), adj: col('adjustment salary', 'adjustment'), total: last('total'),
  };
  const missing = ([['SALARY', c.salary], ['BASIC', c.basic], ['OVERTIME/HOUR', c.ot], ['TOTAL', c.total]] as [string, number][]).filter(x => x[1] < 0).map(x => x[0]);
  if (missing.length) throw new Error(`${file}: the salary table has no ${missing.join(', ')} column.`);
  const at = (r: Cell[], i: number) => (i < 0 ? '' : r[i]);
  const out: SourceRow[] = []; let sheetTotal: number | null = null;
  for (let i = head + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    if (r.slice(0, 5).some(x => H(x) === 'total')) { sheetTotal = num(at(r, c.total)); break; }
    const name = txt(at(r, c.name));
    if (!name || !/[a-z]/i.test(name)) continue;
    const salary = num(at(r, c.salary)), basic = num(at(r, c.basic)), days = num(at(r, c.days)), ot = num(at(r, c.ot)), hol = num(at(r, c.hol)), advance = num(at(r, c.advance)), adjustment = num(at(r, c.adj));
    const calcOt = (basic / 240) * (1.25 * ot + 1.5 * hol);
    const otAmount = c.otTotal >= 0 && at(r, c.otTotal) !== '' ? num(at(r, c.otTotal)) : calcOt;
    const calcTotal = (salary / 30) * days + calcOt - advance + adjustment;
    const total = at(r, c.total) !== '' ? num(at(r, c.total)) : calcTotal;
    out.push({ key: `${kind}:${i}`, code: txt(at(r, c.code)), name, companyText: txt(at(r, c.company)), kind, file, salary, basic, days, ot, hol, advance, adjustment, otAmount, total, calcOt, calcTotal });
  }
  const title = rows.slice(0, head).flat().map(txt).filter(t => /payroll|salary/i.test(t)).sort((a, b) => b.length - a.length)[0] || '';
  return { rows: out, sheetTotal, title };
}

/** One employee time-sheet tab of the PMO workbook. */
function readTimeSheet(tab: string, rows: Cell[][]): TimeSheet | null {
  let name = '', ot = 0, hol = 0;
  for (const r of rows.slice(0, 60)) {
    const i = r.findIndex(x => H(x) === 'employee name');
    if (i >= 0 && !name) name = txt(r.slice(i + 1).find(x => typeof x === 'string' && txt(x)) as Cell);
    const j = r.findIndex(x => H(x) === 'total hrs');
    if (j >= 0) { ot = num(r[j + 1]); hol = num(r[j + 2]); }
  }
  const h = rows.findIndex(r => r.some(x => H(x) === 'full salary') && r.some(x => H(x) === 'basic salary'));
  if (h < 0) return null;
  const heads = rows[h].map(H), v = rows[h + 1] || [];
  const g = (n: string) => { const i = heads.indexOf(n); return i < 0 ? 0 : num(v[i]); };
  const salary = g('full salary'), pay = g('salary'), ot2 = g('ot 2 adjustment amount');
  if (!name || !salary) return null;
  // the time sheet pays "30 − absent days", so the paid days are taken from the salary it gives
  return { tab, name, salary, basic: g('basic salary'), days: r2((pay / salary) * 30), ot: g('ot 1 hours') || ot, hol: hol, otAmount: g('ot 1 amount') + ot2, total: g('total') };
}

export function parseSalaryWorkbook(data: ArrayBuffer | Uint8Array, file: string): ParsedSalaryFile {
  const wb = XLSX.read(data, { type: 'array', raw: true });
  const tabs = wb.SheetNames.map(n => ({ n, rows: grid(wb.Sheets[n]) }));
  const timeSheets = tabs.map(t => readTimeSheet(t.n, t.rows)).filter((t): t is TimeSheet => !!t);
  for (const t of tabs) {
    const first = readPayrollTab(t.rows, file, 'factory');
    if (!first || !first.rows.length) continue;
    const kind: SheetKind = timeSheets.length > 0 || first.rows.filter(r => /^s-?\d/i.test(r.code)).length > first.rows.length / 2 ? 'pmo' : 'factory';
    const rows = first.rows.map(r => ({ ...r, kind, key: r.key.replace(/^factory/, kind) }));
    return { file, kind, rows, timeSheets, sheetTotal: first.sheetTotal, title: first.title };
  }
  throw new Error(`${file}: no salary table found. The sheet needs a header row with NAME, COMPANY, SALARY, BASIC, DAYS, OVERTIME/HOUR and TOTAL.`);
}

// ─── Finding the employee in the Directory ──────────────────
export type LinkHow = 'badge' | 'name' | 'similar' | 'manual' | 'none';
export interface EmpLink { emp?: Employee; how: LinkHow; candidates: Employee[] }
const first = (s: string) => normName(s).split(' ')[0] || '';
/** 0–1, how alike two words are (shared letter pairs) — JHON/JOHN, VIKVESH/VIKNESH, SUREYNATH/SURYANATH. */
function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const pairs = (s: string) => { const p = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); p.set(k, (p.get(k) || 0) + 1); } return p; };
  const x = pairs(a), y = pairs(b); let hit = 0; x.forEach((n, k) => { hit += Math.min(n, y.get(k) || 0); });
  const all = Math.max(0, a.length - 1) + Math.max(0, b.length - 1); return all ? (2 * hit) / all : 0;
}
/** People whose name looks most like `name`, best first. */
export function closest(name: string, employees: Employee[], n = 6): Employee[] {
  const w = normName(name).split(' ').filter(x => x.length > 2);
  return employees.map(e => {
    const v = normName(e.name).split(' ').filter(x => x.length > 2);
    const s = w.reduce((a, x, i) => a + Math.max(0, ...v.map((y, j) => similarity(x, y) * (i === 0 && j === 0 ? 1.6 : 1))), 0) / Math.max(1, Math.min(w.length, v.length || 1));
    // names split differently (HARIKESH / HARE KESH): compare without spaces too
    const whole = similarity(normName(name).replace(/ /g, ''), normName(e.name).replace(/ /g, ''));
    const start = similarity(normName(name).replace(/ /g, '').slice(0, 8), normName(e.name).replace(/ /g, '').slice(0, 8));
    return { e, s: Math.max(s, (whole + start) * 0.85) };
  }).filter(x => x.s >= 0.45).sort((a, b) => b.s - a.s).slice(0, n).map(x => x.e);
}

export function linkEmployee(code: string, name: string, employees: Employee[]): EmpLink {
  // A badge can be used by two people in the Directory by mistake → the one with the right name wins, never just the first one.
  const c = code.trim().toLowerCase();
  const holders = c ? employees.filter(e => e.id.trim().toLowerCase() === c) : [];
  const byBadge = holders.map(h => ({ h, m: matchEmployee(h.id, name, [h]) })).find(x => x.m.status === 'badge');
  if (byBadge) return { emp: byBadge.h, how: 'badge', candidates: [byBadge.h] };
  const m = matchEmployee('', name, employees);
  const byId = (p: { id: string; name: string }) => employees.find(e => e.id === p.id && e.name === p.name);
  if (m.status === 'name' && m.emp) return { emp: byId(m.emp), how: 'name', candidates: [] };
  if (m.status === 'name-partial' && m.emp) return { emp: byId(m.emp), how: 'similar', candidates: [byId(m.emp)!].filter(Boolean) };
  // not certain: offer the closest names, a person decides
  const near = closest(name, employees);
  return { how: 'none', candidates: [...holders, ...near.filter(e => !holders.includes(e))] };
}

// ─── Building the master list ───────────────────────────────
export interface SavedChoice { empId?: string; empName?: string; company?: CompanyKey }
/** Choices HR made once (which employee, which company) are remembered by the name on the sheet. */
export type SavedChoices = Record<string, SavedChoice>;
export const choiceKey = (name: string) => normName(name);

export interface MasterLine {
  key: string; codes: string[]; name: string; kinds: SheetKind[]; companyText: string; company: CompanyKey | null; companyFrom: 'sheet' | 'erp' | 'chosen' | 'unknown';
  link: EmpLink; role: string; labourCard: string;
  salary: number; basic: number; days: number; ot: number; hol: number; advance: number; adjustment: number; otAmount: number; total: number;
  otFixed: boolean;      // overtime money typed by hand in the sheet: hours × rate gives another figure
  totalFixed: boolean;   // TOTAL is not days + overtime − advance (e.g. a fixed monthly salary)
  fromTimeSheet: boolean;
  local: boolean;
}
export type IssueLevel = 'pay' | 'info';
export interface MasterIssue { level: IssueLevel; type: string; name: string; detail: string; diff?: number }
export type CompanyCheckStatus = 'ok' | 'different' | 'empty' | 'notfound' | 'unknown' | 'dupbadge';
export interface CompanyCheck { line: MasterLine; status: CompanyCheckStatus; erpCompany: string; suggest: string }
export interface MasterResult {
  lines: MasterLine[]; issues: MasterIssue[]; checks: CompanyCheck[]; notListed: { ts: TimeSheet; key: string; link: EmpLink; onlyExtraDays: boolean }[]; notInSheets: Employee[]; dupBadges: { id: string; names: string[] }[];
}

const near = (a: number, b: number, t = 0.02) => Math.abs(a - b) <= t;
const isUAE = (s?: string | null) => /^(uae|u\.a\.e\.?|united arab emirates|emirati|are)$/i.test((s || '').trim());

export function buildMaster(files: ParsedSalaryFile[], employees: Employee[], choices: SavedChoices, addTimeSheets: Set<string>, labourCards: Map<string, string> = new Map()): MasterResult {
  const issues: MasterIssue[] = [];
  const linkOf = (code: string, name: string): EmpLink => {
    const saved = choices[choiceKey(name)];
    if (saved?.empId) { const e = employees.find(x => x.id === saved.empId && (!saved.empName || x.name === saved.empName)) || employees.find(x => x.id === saved.empId); if (e) return { emp: e, how: 'manual', candidates: [e] }; }
    return linkEmployee(code, name, employees);
  };
  const decide = (text: string, name: string, link: EmpLink): { company: CompanyKey | null; from: MasterLine['companyFrom'] } => {
    const saved = choices[choiceKey(name)]?.company; if (saved) return { company: saved, from: 'chosen' };
    const k = companyKeyOf(text);
    // A supplier (or a full company name) written in the sheet is final. "MAT", "DRIVER", "CASH"… only say it is one of ours → the ERP knows which one.
    if (k && k !== 'MAT' && k !== 'OTHER') return { company: k, from: 'sheet' };
    const e = erpCompanyKey(link.emp?.companyName);
    if (k === 'MAT') { if (e && ['PLASTIC', 'UAQ', 'CASH', 'AEGEAN'].includes(e)) return { company: e as CompanyKey, from: 'erp' }; return { company: 'PLASTIC', from: 'sheet' }; }
    if (e && e !== 'OTHER') return { company: e, from: 'erp' };
    return { company: null, from: 'unknown' };
  };
  const toLine = (r: SourceRow): MasterLine => {
    const link = linkOf(r.code, r.name); const d = decide(r.companyText, r.name, link);
    const otFixed = !near(r.otAmount, r.calcOt); const totalFixed = !near(r.total, (r.salary / 30) * r.days + r.otAmount - r.advance + r.adjustment);
    return { key: r.key, codes: [r.code].filter(Boolean), name: r.name, kinds: [r.kind], companyText: r.companyText, company: d.company, companyFrom: d.from, link, role: link.emp?.role || '', labourCard: (link.emp && labourCards.get(link.emp.id)) || '',
      salary: r.salary, basic: r.basic, days: r.days, ot: r.ot, hol: r.hol, advance: r.advance, adjustment: r.adjustment, otAmount: r.otAmount, total: r.total, otFixed, totalFixed, fromTimeSheet: false, local: isUAE(link.emp?.passportCountry) };
  };

  const raw = files.flatMap(f => f.rows.map(toLine));

  // ── time sheets that have no payroll line ──
  const pmoLines = raw.filter(l => l.kinds[0] === 'pmo');
  const asPeople = pmoLines.map(l => ({ id: l.key, name: l.name }));
  const usedLines = new Set<string>();
  const tsMatch = new Map<TimeSheet, MasterLine>();
  const allTs = files.flatMap(f => f.timeSheets);
  const candidates = (t: TimeSheet, pass: number): MasterLine[] => {
    const free = asPeople.filter(p => !usedLines.has(p.id));
    const pick = (ids: string[]) => pmoLines.filter(l => ids.includes(l.key));
    for (const nm of [t.name, t.tab]) {
      const m = matchEmployee('', nm, free);
      if (pass === 1) { if (m.status === 'name' && m.emp) return pick([m.emp.id]); continue; }
      if (pass === 2) { if (m.status === 'name-partial' && m.emp) return pick([m.emp.id]); continue; }
      // last pass: spelled differently. The FIRST name must be alike, and with several people like that salary and overtime hours must agree too.
      const w = first(nm); if (w.length < 4) continue;
      const alike = (x: string) => x === w || similarity(x, w) >= 0.6;
      const hit = pmoLines.filter(l => !usedLines.has(l.key) && alike(first(l.name)));
      if (hit.length === 1) return hit;
      const same = hit.filter(l => near(l.salary, t.salary) && near(l.ot, t.ot)); if (same.length === 1) return same;
    }
    return [];
  };
  for (const pass of [1, 2, 3]) for (const t of allTs) { if (tsMatch.has(t)) continue; const c = candidates(t, pass); if (c.length === 1) { tsMatch.set(t, c[0]); usedLines.add(c[0].key); } }

  const notListed = allTs.filter(t => !tsMatch.has(t)).map(ts => {
    const link = linkOf('', ts.name);
    return { ts, key: `ts:${ts.tab}`, link, onlyExtraDays: raw.some(l => normName(l.name) === normName(ts.name)) };
  });
  notListed.forEach(n => {
    if (!addTimeSheets.has(n.key)) { issues.push({ level: 'pay', type: 'Time sheet not in payroll', name: n.ts.name, detail: `Has a PMO time sheet (${n.ts.days} days, ${r2(n.ts.total)} AED) but no payroll line. Tick "Add" to pay it.`, diff: r2(n.ts.total) }); return; }
    const twin = raw.find(l => normName(l.name) === normName(n.ts.name));
    const link = twin?.link || n.link; const d = twin ? { company: twin.company, from: twin.companyFrom } : decide('', n.ts.name, link);
    const calcOt = (n.ts.basic / 240) * (1.25 * n.ts.ot + 1.5 * (n.ts.otAmount > (n.ts.basic / 240) * 1.25 * n.ts.ot + 0.02 ? n.ts.hol : 0));
    const hol = n.ts.otAmount > (n.ts.basic / 240) * 1.25 * n.ts.ot + 0.02 ? n.ts.hol : 0;
    raw.push({ key: n.key, codes: [], name: n.ts.name, kinds: ['pmo'], companyText: '', company: d.company, companyFrom: d.from, link, role: link.emp?.role || '', labourCard: (link.emp && labourCards.get(link.emp.id)) || '',
      salary: n.ts.salary, basic: n.ts.basic, days: n.ts.days, ot: n.ts.ot, hol, advance: 0, adjustment: 0, otAmount: n.ts.otAmount, total: n.ts.total, otFixed: !near(n.ts.otAmount, calcOt), totalFixed: !near(n.ts.total, (n.ts.salary / 30) * n.ts.days + n.ts.otAmount), fromTimeSheet: true, local: isUAE(link.emp?.passportCountry) });
  });

  // ── same person in the factory and on site → one line ──
  const lines: MasterLine[] = [];
  for (const l of raw) {
    const twin = lines.find(x => normName(x.name) === normName(l.name) && x.kinds[0] !== l.kinds[0]);
    if (twin && twin.salary === l.salary && twin.days + l.days <= 31 && !twin.totalFixed && !l.totalFixed) {
      issues.push({ level: 'info', type: 'In both sheets', name: l.name, detail: `Factory ${twin.days} days + site ${l.days} days = ${twin.days + l.days} days, joined into one line.` });
      twin.days += l.days; twin.ot += l.ot; twin.hol += l.hol; twin.advance += l.advance; twin.adjustment += l.adjustment; twin.otAmount += l.otAmount; twin.total += l.total; twin.otFixed = twin.otFixed || l.otFixed;
      twin.kinds = [...twin.kinds, ...l.kinds]; twin.codes = [...twin.codes, ...l.codes];
      continue;
    }
    if (twin) issues.push({ level: 'pay', type: 'In both sheets', name: l.name, detail: `Same name in the factory and PMO sheets with a different salary, or more than 31 days together (${twin.days} + ${l.days}). Kept as two lines — check it is not paid twice.` });
    lines.push(l);
  }
  const seen = new Map<string, MasterLine>();
  lines.forEach(l => { const k = l.kinds[0] + normName(l.name); const o = seen.get(k); if (o) issues.push({ level: 'pay', type: 'Name twice in one sheet', name: l.name, detail: `Codes ${[...o.codes, ...l.codes].join(' and ')}. Check it is not the same person paid twice.` }); else seen.set(k, l); });

  // ── pay checks ──
  lines.forEach(l => {
    if (l.total < 0) issues.push({ level: 'pay', type: 'Minus pay', name: l.name, detail: `The advance (${r2(l.advance)}) is more than the pay.`, diff: r2(l.total) });
    if (l.days > 31) issues.push({ level: 'pay', type: 'Too many days', name: l.name, detail: `${l.days} days.` });
    if (l.days === 0 && near(l.total, 0)) issues.push({ level: 'info', type: '0 days', name: l.name, detail: 'No days in the sheet, so the pay is 0.' });
    if (l.otFixed && !l.fromTimeSheet) issues.push({ level: 'pay', type: 'Overtime typed by hand', name: l.name, detail: `The sheet pays ${r2(l.otAmount)} AED overtime, but its hours give ${r2((l.basic / 240) * (1.25 * l.ot + 1.5 * l.hol))} AED.` });
    if (l.totalFixed) issues.push({ level: 'info', type: 'Fixed total', name: l.name, detail: `TOTAL ${r2(l.total)} is not calculated from days and overtime.` });
    if (!l.company) issues.push({ level: 'pay', type: 'Company not known', name: l.name, detail: `The sheet says "${l.companyText || '—'}" and the Directory has no company. Choose one.` });
  });
  tsMatch.forEach((l, t) => {
    const why: string[] = [];
    if (t.salary !== l.salary) why.push(`salary ${l.salary} in payroll, ${t.salary} on time sheet`);
    if (!near(t.days, l.days, 0.05) && !l.totalFixed && l.kinds.length === 1) why.push(`${l.days} days in payroll, ${t.days} on time sheet`);
    if (!near(t.ot, l.ot) && !l.totalFixed && l.kinds.length === 1) why.push(`${l.ot} OT hours in payroll, ${t.ot} on time sheet`);
    const src = files.flatMap(f => f.rows).find(r => r.key === l.key || (r.kind === 'pmo' && normName(r.name) === normName(l.name)));
    if (src && t.hol > 0 && !src.hol) why.push(`${t.hol} holiday hours on time sheet, none in payroll`);
    if (src && why.length) issues.push({ level: 'pay', type: 'Different from time sheet', name: l.name, detail: `Paid ${r2(src.total)}, time sheet ${r2(t.total)}: ${why.join('; ')}.`, diff: r2(Math.abs(t.total - src.total) > 0.05 ? t.total - src.total : (l.basic / 240) * 1.5 * (src.hol ? 0 : t.hol)) });
  });
  files.forEach(f => { const s = r2(f.rows.reduce((a, r) => a + r.total, 0)); if (f.sheetTotal !== null && !near(s, f.sheetTotal, 0.05)) issues.push({ level: 'pay', type: 'Wrong TOTAL in sheet', name: f.file, detail: `Its TOTAL cell shows ${r2(f.sheetTotal)}, but the rows add up to ${s}. The rows are used.`, diff: r2(s - f.sheetTotal) }); });

  // ── company in the sheet against the Directory ──
  const byId = new Map<string, string[]>(); employees.forEach(e => byId.set(badgeKey(e.id), [...(byId.get(badgeKey(e.id)) || []), e.name]));
  const dupBadges = Array.from(byId.entries()).filter(([, n]) => n.length > 1).map(([id, names]) => ({ id, names }));
  const erpNames = new Map<CompanyKey, string>();       // the spelling most people already have in the Directory
  MASTER_COMPANIES.forEach(c => { const n = new Map<string, number>(); employees.forEach(e => { const v = (e.companyName || '').trim(); if (v && erpCompanyKey(v) === c.key) n.set(v, (n.get(v) || 0) + 1); }); erpNames.set(c.key, Array.from(n.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || c.erp); });
  const checks = lines.map<CompanyCheck>(l => {
    const erpCompany = (l.link.emp?.companyName || '').trim(); const suggest = l.company ? erpNames.get(l.company)! : '';
    const status: CompanyCheckStatus = !l.link.emp ? 'notfound' : !l.company ? 'unknown' : (!erpCompany || erpCompanyKey(erpCompany) !== l.company) && (byId.get(badgeKey(l.link.emp.id))?.length || 0) > 1 ? 'dupbadge' : !erpCompany ? 'empty' : erpCompanyKey(erpCompany) === l.company ? 'ok' : 'different';
    return { line: l, status, erpCompany, suggest };
  });
  const linked = new Set(lines.map(l => l.link.emp).filter(Boolean));
  const notInSheets = employees.filter(e => !linked.has(e) && !['OTHER'].includes(String(erpCompanyKey(e.companyName))));
  return { lines, issues, checks, notListed, notInSheets, dupBadges };
}

/** One finished month as it is stored: lines without the Directory record. */
export interface SavedMaster { id: string; kind: 'month'; month: string; files: string[]; lines: Omit<MasterLine, 'link'>[]; settings: MasterSettings; updatedAt: string; updatedBy: string }
export interface SavedChoicesDoc { id: 'choices'; kind: 'choices'; choices: SavedChoices; updatedAt: string }
export type MasterDoc = SavedMaster | SavedChoicesDoc;
export const toSaved = (l: MasterLine): Omit<MasterLine, 'link'> => { const { link: _link, ...rest } = l; return rest; };
export const fromSaved = (l: Omit<MasterLine, 'link'>): MasterLine => ({ ...l, link: { how: 'none', candidates: [] } });
export interface MasterSettings { starFee: number; aedPerUsd: number }
export const DEFAULT_MASTER_SETTINGS: MasterSettings = { starFee: 350, aedPerUsd: 3.6725 };
export const lineCost = (l: MasterLine, s: MasterSettings) => l.total + (l.company === 'STAR' ? s.starFee : 0);
/** Next free site badge (PMO0030…): one above the highest PMO number in use, however it is written (PMO0016, PMO00027, Pmo 0023). */
export function nextPmoBadge(employees: Employee[]): string {
  const used = employees.map(e => /^pmo\s*0*(\d+)$/i.exec(e.id.trim())).filter((m): m is RegExpExecArray => !!m).map(m => Number(m[1]));
  return `PMO${String(Math.max(0, ...used) + 1).padStart(4, '0')}`;
}
export const companyLines = (lines: MasterLine[], k: CompanyKey) => lines.filter(l => l.company === k);

// ─── The finished Excel (same layout as the November sheet) ──
export async function buildMasterWorkbook(res: { lines: MasterLine[] }, s: MasterSettings, month: string): Promise<ArrayBuffer> {
  const ExcelJS: any = (await import('exceljs')).default || (await import('exceljs'));
  const wb = new ExcelJS.Workbook(); wb.creator = 'MAT Plastic Industries — ERP'; wb.calcProperties = { fullCalcOnLoad: true };
  const label = new Date(month + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }).toUpperCase();
  const thin = { style: 'thin', color: { argb: 'FF000000' } }; const box = { top: thin, left: thin, bottom: thin, right: thin };
  const solid = (argb: string) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const AED = '_-[$AED]* #,##0.00_-;-[$AED]* #,##0.00_-;_-[$AED]* "-"??_-;_-@_-'; const N2 = '#,##0.00';
  const f = (formula: string, result: number) => ({ formula, result: Math.round(result * 1e6) / 1e6 });
  const sum = wb.addWorksheet(`${label.split(' ')[0].charAt(0)}${label.split(' ')[0].slice(1).toLowerCase()} Salary Summary`);
  const refs: { def: CompanyDef; n: number; local: number; cell: string; total: number }[] = [];

  for (const def of MASTER_COMPANIES) {
    const list = companyLines(res.lines, def.key); if (!list.length) continue;
    const ws = wb.addWorksheet(def.tab, { views: [{ state: 'frozen', ySplit: 1 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    type C = { h: string; w: number; v: (l: MasterLine, r: number, i: number) => any; fmt?: string; left?: boolean };
    const no: C = { h: 'S.No', w: 7, v: (_l, _r, i) => i + 1 };
    const role = (l: MasterLine) => l.role;
    let cols: C[]; let payCol: string;
    if (def.layout === 'full') {
      payCol = 'P';
      cols = [no, { h: 'NAME', w: 46, v: l => l.name, left: true }, { h: 'SALARY', w: 16, v: l => l.salary, fmt: AED }, { h: 'BASIC', w: 16, v: l => l.basic, fmt: AED }, { h: 'DAYS', w: 8, v: l => l.days },
        { h: 'SALARY AMOUNT AS PER WORKING DAY', w: 18, v: (l, r) => f(`C${r}/30*E${r}`, (l.salary / 30) * l.days), fmt: AED }, { h: 'OVERTIME/HOUR', w: 11, v: l => l.ot }, { h: 'OVERTIME/AMOUNT PER HOUR', w: 13, v: (l, r) => f(`D${r}/240*1.25`, (l.basic / 240) * 1.25), fmt: AED },
        { h: 'OVERTIME/AMOUNT', w: 15, v: (l, r) => f(`G${r}*H${r}`, (l.basic / 240) * 1.25 * l.ot), fmt: AED }, { h: 'HOLY DAY OVERTIME/HOUR', w: 12, v: l => l.hol }, { h: 'HOLY DAY OVERTIME/AMOUNT PER HOUR', w: 14, v: (l, r) => f(`D${r}/240*1.5`, (l.basic / 240) * 1.5), fmt: AED },
        { h: 'HOLY DAY OVERTIME/AMOUNT', w: 15, v: (l, r) => f(`J${r}*K${r}`, (l.basic / 240) * 1.5 * l.hol), fmt: AED }, { h: 'SALARY AMOUNT AS PER WORKING DAY', w: 18, v: (l, r) => f(`F${r}`, (l.salary / 30) * l.days), fmt: AED },
        { h: 'TOTAL OVERTIME AMOUNT', w: 16, v: (l, r) => (l.otFixed ? l.otAmount : f(`I${r}+L${r}`, l.otAmount)), fmt: AED }, { h: 'ADVANCE', w: 13, v: l => l.advance - l.adjustment || null, fmt: AED },
        { h: 'TOTAL', w: 18, v: (l, r) => (l.totalFixed ? l.total : f(`M${r}+N${r}-O${r}`, l.total)), fmt: AED }];
    } else if (def.layout === 'star') {
      payCol = 'O';
      cols = [no, { h: 'Name', w: 40, v: l => l.name, left: true }, { h: 'Position', w: 20, v: role }, { h: 'Days', w: 8, v: l => l.days }, { h: 'Salary', w: 15, v: l => l.salary, fmt: AED }, { h: 'Basic', w: 15, v: l => l.basic, fmt: AED },
        { h: 'OT 1 Hours', w: 11, v: l => l.ot }, { h: 'OT 2 Hours', w: 11, v: l => l.hol }, { h: 'OT 1 Amount', w: 14, v: (l, r) => (l.otFixed ? l.otAmount : f(`F${r}/240*1.25*G${r}`, (l.basic / 240) * 1.25 * l.ot)), fmt: AED }, { h: 'OT 2 Amount', w: 14, v: (l, r) => (l.otFixed ? 0 : f(`F${r}/240*1.5*H${r}`, (l.basic / 240) * 1.5 * l.hol)), fmt: AED },
        { h: 'Any Deduction', w: 14, v: l => l.advance || null, fmt: AED }, { h: 'Adjustment Salary', w: 14, v: l => l.adjustment || null, fmt: AED },
        { h: 'Salary', w: 16, v: (l, r) => (l.totalFixed ? l.total : f(`E${r}/30*D${r}+I${r}+J${r}-K${r}+L${r}`, l.total)), fmt: AED }, { h: 'Star Service Fee', w: 15, v: () => s.starFee, fmt: AED }, { h: 'Total Salary', w: 17, v: (l, r) => f(`M${r}+N${r}`, l.total + s.starFee), fmt: AED }];
    } else if (def.layout === 'aegean') {
      payCol = 'F';
      cols = [no, { h: 'EMPLOYEES LIST FOR AEGEAN', w: 44, v: l => l.name, left: true }, { h: 'SPONSOR -PAYMENT', w: 30, v: () => def.sponsor }, { h: 'Position', w: 34, v: role }, { h: 'LC NO', w: 22, v: l => l.labourCard }, { h: 'SALARY AED', w: 20, v: l => l.total, fmt: N2 }];
    } else if (def.layout === 'plastic') {
      payCol = 'F';
      cols = [no, { h: 'EMPLOYEES LIST', w: 46, v: l => l.name, left: true }, { h: 'SPONSOR -PAYMENT', w: 36, v: () => def.sponsor }, { h: 'Position', w: 32, v: role }, { h: 'SALARY AED', w: 18, v: l => l.salary, fmt: N2 }, { h: 'INCLUDING OVERTIME TOTAL SALARY', w: 34, v: l => l.total, fmt: N2 }];
    } else {
      payCol = 'E';
      cols = [no, { h: 'EMPLOYEES LIST', w: 46, v: l => l.name, left: true }, { h: 'SPONSOR -PAYMENT', w: 38, v: () => def.sponsor }, { h: 'Position', w: 32, v: role }, { h: 'SALARY AED', w: 20, v: l => l.total, fmt: N2 }];
    }
    cols.forEach((c, i) => {
      ws.getColumn(i + 1).width = c.w; const x = ws.getCell(1, i + 1); x.value = c.h;
      Object.assign(x, { font: { name: 'Calibri', size: 11, bold: true }, border: box, alignment: { horizontal: 'center', vertical: 'middle', wrapText: true } });
    });
    ws.getRow(1).height = def.layout === 'full' ? 62 : 34;
    list.forEach((l, i) => { const r = i + 2; cols.forEach((c, j) => {
      const x = ws.getCell(r, j + 1); const v = c.v(l, r, i); x.value = typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v;
      Object.assign(x, { font: { name: 'Calibri', size: 11, bold: true }, border: box, alignment: { horizontal: c.left ? 'left' : 'center', vertical: 'middle' } });
      if (j > 0) x.fill = solid('FFD9D9D9'); if (c.fmt) x.numFmt = c.fmt;
    }); });
    const end = list.length + 1; const tot = list.reduce((a, l) => a + lineCost(l, s), 0); const t = ws.getCell(`${payCol}${end + 2}`);
    t.value = f(`SUM(${payCol}2:${payCol}${end})`, tot); Object.assign(t, { font: { name: 'Calibri', size: 14, bold: true }, alignment: { horizontal: 'center' }, numFmt: '#,##0.00 "AED"' });
    refs.push({ def, n: list.length, local: list.filter(l => l.local).length, cell: `'${def.tab}'!${payCol}${end + 2}`, total: tot });
  }

  // summary
  [48, 18, 14, 14, 26, 14, 24].forEach((w, i) => { sum.getColumn(i + 1).width = w; });
  sum.mergeCells('A1:G1'); sum.getCell('A1').value = `${label} – OVERSEAS SALARY PAYMENT SUMMARY`; sum.getCell('A1').font = { name: 'Calibri', size: 14, bold: true };
  const put = (r: number, vals: any[], bar: boolean) => vals.forEach((v, i) => {
    const x = sum.getCell(r, i + 1); x.value = v; x.font = { name: 'Calibri', size: 11, bold: bar || i === 0 }; x.alignment = { horizontal: i === 0 ? 'left' : 'center' };
    if (bar) x.fill = solid('FFFFC000'); if (i === 4 || i === 6) x.numFmt = N2;
  });
  put(3, ['Company / Supplier', 'Employees', 'Local', 'Expat', 'Salary / Invoice Total', 'Currency', 'USD Equivalent'], true);
  const rateRow = 4 + refs.length + 3;
  refs.forEach((x, i) => { const r = 4 + i; put(r, [x.def.summary, f(`COUNTA('${x.def.tab}'!B2:B${x.n + 1})`, x.n), x.local, f(`B${r}-C${r}`, x.n - x.local), f(x.cell, x.total), 'AED', f(`E${r}/$B$${rateRow}`, x.total / s.aedPerUsd)], false); });
  const e = 3 + refs.length; const all = refs.reduce((a, x) => ({ n: a.n + x.n, l: a.l + x.local, t: a.t + x.total }), { n: 0, l: 0, t: 0 });
  put(e + 1, ['TOTAL', f(`SUM(B4:B${e})`, all.n), f(`SUM(C4:C${e})`, all.l), f(`SUM(D4:D${e})`, all.n - all.l), f(`SUM(E4:E${e})`, all.t), 'AED', f(`SUM(G4:G${e})`, all.t / s.aedPerUsd)], true);
  sum.getCell(`A${rateRow}`).value = 'AED per 1 USD'; const rc = sum.getCell(`B${rateRow}`); rc.value = s.aedPerUsd; rc.numFmt = '0.0000'; rc.font = { name: 'Calibri', size: 11, color: { argb: 'FF0000FF' } }; rc.alignment = { horizontal: 'center' };
  return wb.xlsx.writeBuffer();
}
