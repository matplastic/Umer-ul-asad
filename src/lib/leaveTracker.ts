// ───────────────────────────────────────────────────────────
// MAT-ERP — Leave Tracker rules (pure functions, no UI). Same maths as the office leave sheet:
//   Earned     completed months since joining × days per month (2.5 unless the employee has another rate)
//   Taken      working days of approved ANNUAL leave; other types are listed but take nothing off
//   Remaining  earned until today − everything taken
// White collar works Monday to Friday, blue collar Monday to Saturday. Public holidays are not charged.
// Blue collar months are counted up to the 1st of the current month, as in the blue collar Excel.
// White collar staff at the factory have their own Excel with another rule: months are days ÷ 30 (not rounded down),
// and every calendar day of the leave is charged, weekends and holidays included.
// ───────────────────────────────────────────────────────────
import type { HRHoliday, HRProfile, LeaveLite } from './hrStore';
import { holidayDateSet } from './leaveBalance';
import { addDaysToDate } from './localDate';
import { matchEmployee, normName, PersonLike } from './excelImport';

export type Collar = 'White' | 'Factory' | 'Blue';
export const COLLAR_LABEL: Record<Collar, string> = { White: 'White collar', Factory: 'White collar, factory', Blue: 'Blue collar' };
export const DEFAULT_DAYS_PER_MONTH = 2.5;
/** Annual leave may be used after this many months of service (leave policy, section 2). */
export const MIN_SERVICE_MONTHS = 6;

/** Factory badges start with F, so they are blue collar until HR says otherwise. */
export const collarOf = (id: string, profile?: Pick<HRProfile, 'collar'>): Collar =>
  profile?.collar || (/^f/i.test(id.trim()) ? 'Blue' : 'White');

// ─── Leave types: what is printed on the form → what the ERP saves ───
export type LeaveType = 'Annual' | 'Sick' | 'Unpaid' | 'Emergency' | 'Other';
export const FORM_TYPES: { label: string; type: LeaveType }[] = [
  { label: 'Annual Leave', type: 'Annual' }, { label: 'Unpaid Leave', type: 'Unpaid' }, { label: 'Administrative Leave', type: 'Other' },
  { label: 'Project Leave', type: 'Other' }, { label: 'Casual Leave', type: 'Other' }, { label: 'Sick Leave', type: 'Sick' },
  { label: 'Birthday Leave', type: 'Other' }, { label: 'Emergency Leave', type: 'Emergency' }, { label: 'Maternity Leave', type: 'Other' },
  { label: 'Paternity Leave', type: 'Other' }, { label: 'Death Leave', type: 'Other' }, { label: 'Marriage Leave', type: 'Other' },
  { label: 'Disabled Parent Leave', type: 'Other' },
];
export const leaveTypeOf = (formType: string): LeaveType => FORM_TYPES.find(t => t.label === formType)?.type || 'Annual';
export const formTypeOf = (l: Pick<LeaveLite, 'leaveType' | 'formType'>): string =>
  l.formType || (l.leaveType === 'Other' ? 'Other Leave' : `${l.leaveType} Leave`);

// ─── Days ───
const DAY = 86400000;
const at = (s: string) => new Date(`${s}T00:00:00`);
export const isIsoDate = (s?: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(at(s).getTime());
export const calendarDays = (from: string, to: string) => Math.max(0, Math.round((at(to).getTime() - at(from).getTime()) / DAY) + 1);

const isWorkDay = (d: string, collar: Collar, holidays: Set<string>) => {
  if (collar === 'Factory') return true;
  const dow = at(d).getDay();
  return dow !== 0 && !(collar === 'White' && dow === 6) && !holidays.has(d);
};
/** Days a leave takes off the balance: working days, or every day for factory white collar. */
export function workingDays(from: string, to: string, collar: Collar, holidays: Set<string>): number {
  let n = 0;
  for (let d = from; d <= to; d = addDaysToDate(d, 1)) if (isWorkDay(d, collar, holidays)) n++;
  return n;
}
/** Last day of a leave that starts on `from` and uses `days` working days. */
export function leaveEnd(from: string, days: number, collar: Collar, holidays: Set<string>): string {
  let left = Math.max(1, Math.ceil(days)), last = from;
  for (let d = from, i = 0; left > 0 && i < 800; d = addDaysToDate(d, 1), i++) if (isWorkDay(d, collar, holidays)) { left--; last = d; }
  return last;
}
/** Completed months, like DATEDIF(from, to, "m") in the leave sheet. */
export function completedMonths(from: string, to: string): number {
  const a = at(from), b = at(to);
  return Math.max(0, (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0));
}
/** Months the leave is earned for: completed months, or days ÷ 30 for factory white collar. */
const monthsOfService = (from: string, to: string, collar: Collar) =>
  collar === 'Factory' ? Math.max(0, calendarDays(from, to) - 1) / 30 : completedMonths(from, to);

// ─── One employee ───
export const chargedDaysOf = (l: LeaveLite, collar: Collar, holidays: Set<string>): number =>
  l.chargedDays ?? workingDays(l.fromDate, l.toDate, collar, holidays);
/** The date in the "Month" column: the day before the leave starts, as HR writes it. */
export const recordedOnOf = (l: Pick<LeaveLite, 'recordedOn' | 'fromDate'>) => l.recordedOn || addDaysToDate(l.fromDate, -1);
const monthStart = (d: string) => `${d.slice(0, 8)}01`;
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface TrackerLine {
  leave: LeaveLite;
  recordedOn: string;
  months: number; accrued: number;   // up to the 1st of the month the leave was recorded in (factory: up to the approval date)
  days: number;                      // days asked for
  taken: number;                     // days taken off the balance (0 unless annual leave)
  before: number; after: number;     // balance before and after this leave
}
export interface TrackerRow {
  id: string; name: string; designation: string; sponsor: string; passport: string; note: string; collar: Collar; joining: string; rate: number;
  lines: TrackerLine[];              // approved leaves, oldest first
  waiting: LeaveLite[];
  takenBefore: number;               // part of `taken` that has no single leaves behind it
  months: number; earned: number; taken: number;
  remaining: number | null;          // null = joining date missing
}
interface Person { id: string; name: string; role?: string | null; companyName?: string | null; passportNumber?: string | null }

export function buildTrackerRow(e: Person, profile: HRProfile | undefined, mine: LeaveLite[], holidays: Set<string>, today: string, showDesignation = true): TrackerRow {
  const collar = collarOf(e.id, profile);
  const joining = isIsoDate(profile?.joiningDate) ? profile!.joiningDate! : '';
  const rate = profile?.leaveDaysPerMonth ?? DEFAULT_DAYS_PER_MONTH;
  const takenBefore = profile?.leaveTakenBefore || 0;
  let taken = takenBefore;
  const lines = mine.filter(l => l.status === 'Approved').sort((a, b) => a.fromDate.localeCompare(b.fromDate)).map(leave => {
    const recordedOn = recordedOnOf(leave);
    const months = joining ? monthsOfService(joining, collar === 'Factory' ? recordedOn : monthStart(recordedOn), collar) : 0;
    const accrued = round2(months * rate);
    const days = chargedDaysOf(leave, collar, holidays);
    const charge = leave.leaveType === 'Annual' ? days : 0;
    const before = round2(accrued - taken);
    taken = round2(taken + charge);
    return { leave, recordedOn, months: round2(months), accrued, days, taken: charge, before, after: round2(before - charge) };
  });
  const months = joining ? monthsOfService(joining, collar === 'Blue' ? monthStart(today) : today, collar) : 0;
  const earned = round2(months * rate);
  return {
    id: e.id, name: e.name, designation: showDesignation ? profile?.designation || e.role || '' : '',
    sponsor: showDesignation ? e.companyName || profile?.sponsor || '' : '',
    passport: showDesignation ? e.passportNumber || '' : '', note: showDesignation ? profile?.leaveNote || '' : '', takenBefore, collar, joining, rate, lines,
    waiting: mine.filter(l => l.status === 'Pending'), months: round2(months), earned, taken, remaining: joining ? round2(earned - taken) : null,
  };
}

// ─── What was read from a leave form → a leave ready to save, or the reasons a person must look first ───
export interface FormReading {
  name: string;
  startDate: string; returnDate: string;   // ISO, '' when not written
  days: number | null;
  formType: string;                        // '' when no box is ticked
  approved: boolean;                       // a manager signed it
  explanation: string;
  uncertain: string[];
  source: 'ai' | 'text';
}
export interface LeaveDraft {
  employeeId: string; formType: string; fromDate: string; toDate: string; days: string;
  status: 'Approved' | 'Pending'; ticketType: string; remarks: string;
  approvedOn?: string;   // factory white collar only: the Approval Date column
}
export interface FormDecision { draft: LeaveDraft; problems: string[]; duplicate?: LeaveLite; updates?: LeaveLite; candidates: string[] }

const FIELD_WORDS: Record<string, string> = { name: 'name', startDate: 'starting date', returnDate: 'return date', days: 'number of days', formType: 'type of leave' };
const overlaps = (l: LeaveLite, from: string, to: string) => l.status !== 'Rejected' && l.fromDate <= to && l.toDate >= from;

export function decideForm(
  r: FormReading, fileName: string, employees: PersonLike[], profiles: Map<string, HRProfile>, leaves: LeaveLite[], holidayList: HRHoliday[], today: string,
): FormDecision {
  const problems: string[] = [];
  const holidays = holidayDateSet(holidayList);
  const m = matchEmployee('', normName(r.name.replace(/ı/g, 'i')), employees.map(e => ({ ...e, name: e.name.replace(/ı/g, 'i') })));
  const employeeId = m.emp?.id || '';
  if (!r.name) problems.push('The name could not be read.');
  else if (m.status === 'none') problems.push(`“${r.name}” is not in your employee list.`);
  else if (m.status === 'ambiguous') problems.push(`More than one employee is called “${r.name}”.`);
  else if (m.status !== 'name') problems.push(`The form says “${r.name}”. Check that this is the right employee.`);

  const collar = collarOf(employeeId, profiles.get(employeeId));
  let toDate = '', days = r.days;
  if (!isIsoDate(r.startDate)) problems.push('The starting date could not be read.');
  else {
    if (Math.abs(at(r.startDate).getTime() - at(today).getTime()) > 400 * DAY) problems.push('The starting date is more than a year away.');
    const written = fileName.match(/(\d{1,2})[.\-_](\d{1,2})[.\-_](\d{4})/);
    if (written && `${written[3]}-${written[2].padStart(2, '0')}-${written[1].padStart(2, '0')}` !== r.startDate) problems.push('The date in the file name is not the starting date on the form.');
    if (isIsoDate(r.returnDate) && r.returnDate >= r.startDate) {
      // Some people write the day they are back at work, others the last day of leave. The number of days tells which.
      const back = r.returnDate > r.startDate ? addDaysToDate(r.returnDate, -1) : r.returnDate;
      const isLastDay = days !== null && workingDays(r.startDate, back, collar, holidays) !== Math.ceil(days)
        && workingDays(r.startDate, r.returnDate, collar, holidays) === Math.ceil(days);
      const end = isLastDay ? r.returnDate : back;
      const count = workingDays(r.startDate, end, collar, holidays);
      if (days === null) { days = count; problems.push('The number of days is not written. It was counted from the dates.'); }
      else if (count !== Math.ceil(days)) problems.push(`The form says ${days} day(s), but the dates give ${count} ${collar === 'Factory' ? 'calendar' : 'working'} day(s).`);
      toDate = end;
      while (toDate > r.startDate && !isWorkDay(toDate, collar, holidays)) toDate = addDaysToDate(toDate, -1);
    } else {
      if (r.returnDate) problems.push('The return date is before the starting date.');
      if (days !== null) toDate = leaveEnd(r.startDate, days, collar, holidays);
    }
  }
  if (days === null) problems.push('The number of days could not be read.');
  else if (!(days > 0) || days > 90) problems.push('Check the number of days.');
  if (r.source === 'text') problems.push('The automatic reader could not be reached, so only the printed text was used.');
  const unsure = r.uncertain.map(k => FIELD_WORDS[k]).filter(Boolean);
  if (unsure.length) problems.push(`Hard to read on the form: ${unsure.join(', ')}.`);

  const formType = FORM_TYPES.some(t => t.label === r.formType) ? r.formType : 'Annual Leave';
  const draft: LeaveDraft = {
    employeeId, formType, fromDate: isIsoDate(r.startDate) ? r.startDate : '', toDate, days: days === null ? '' : String(days),
    status: r.approved ? 'Approved' : 'Pending', ticketType: 'N/A', remarks: r.explanation || (r.formType ? formType : ''),
  };
  let duplicate: LeaveLite | undefined, updates: LeaveLite | undefined;
  if (employeeId && draft.fromDate && toDate) {
    const clash = leaves.filter(l => l.employeeId === employeeId && overlaps(l, draft.fromDate, toDate));
    const same = clash.find(l => l.fromDate === draft.fromDate && l.toDate === toDate && l.leaveType === leaveTypeOf(formType));
    if (same && clash.length === 1) { if (same.status === 'Pending' && draft.status === 'Approved') updates = same; else duplicate = same; }
    else if (clash.length) problems.push('This employee already has leave on some of these dates.');
  }
  return { draft, problems, duplicate, updates, candidates: m.candidates.map(c => c.id) };
}

export function draftProblem(d: LeaveDraft): string | null {
  if (!d.employeeId) return 'Choose the employee.';
  if (!isIsoDate(d.fromDate) || !isIsoDate(d.toDate)) return 'Enter the first and last day of leave.';
  if (d.toDate < d.fromDate) return 'The last day is before the first day.';
  const n = Number(d.days);
  if (d.days.trim() === '' || !Number.isFinite(n) || n < 0) return 'Enter the number of days.';
  if (n > calendarDays(d.fromDate, d.toDate)) return 'There are more leave days than days between the dates.';
  return null;
}

/** Puts the draft on a new leave, or over the one being changed. */
export function leaveFromDraft(d: LeaveDraft, employeeName: string, id: string, source: LeaveLite['source'], old?: LeaveLite) {
  const moved = !old || old.fromDate !== d.fromDate || old.toDate !== d.toDate;
  return {
    reason: '', createdAt: new Date().toISOString(), source, ...old,
    id: old?.id || id, employeeId: d.employeeId, employeeName, leaveType: leaveTypeOf(d.formType), formType: d.formType,
    fromDate: d.fromDate, toDate: d.toDate, days: calendarDays(d.fromDate, d.toDate), chargedDays: Number(d.days),
    status: d.status, ticketType: d.ticketType.trim() || 'N/A', remarks: d.remarks.trim() || undefined,
    recordedOn: d.approvedOn !== undefined ? d.approvedOn || undefined : moved ? undefined : old?.recordedOn, periodText: moved ? undefined : old?.periodText,
  };
}
export type TrackerLeave = ReturnType<typeof leaveFromDraft> & LeaveLite;
