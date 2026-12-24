// ───────────────────────────────────────────────────────────
// MAT-ERP — what happened on each day, for every employee (pure functions, no UI).
// Used by the Month register, the Follow up page and the attendance screens, so they all agree.
// Two rules matter most:
//   • a day without a single punch was not uploaded, so nobody is absent on it
//   • nobody is absent before they joined or after they left
// (Salary is worked out separately, in the Overtime & Salary Sheet.)
// ───────────────────────────────────────────────────────────
import type { Employee, EmployeePunch } from '../types';
import type { HRHoliday, HRProfile, LeaveLite } from './hrStore';
import { holidayDateSet } from './leaveBalance';
import { collarOf } from './leaveTracker';
import { addDaysToDate, localDayOf } from './localDate';

/** '' = nothing uploaded for that day, or a day still to come. */
export type DayCode = 'P' | '1' | 'A' | 'AL' | 'SL' | 'UL' | 'EL' | 'OL' | 'M' | 'S' | 'H' | 'O' | 'NP' | '-' | '';
export const CODE_LABEL: Record<Exclude<DayCode, ''>, string> = {
  P: 'Present', 1: 'Only one punch', A: 'Absent', AL: 'Annual leave', SL: 'Sick leave', UL: 'Unpaid leave', EL: 'Emergency leave', OL: 'Other leave',
  M: 'Medical', S: 'On site', H: 'Holiday', O: 'Day off', NP: 'Does not punch', '-': 'Not employed',
};
const LEAVE_CODE: Record<string, DayCode> = { Annual: 'AL', Sick: 'SL', Unpaid: 'UL', Emergency: 'EL' };
export const isLeaveCode = (c: DayCode) => c === 'AL' || c === 'SL' || c === 'UL' || c === 'EL' || c === 'OL';

interface MedicalLike { employeeId: string; date: string }
interface DeployedLike { employeeId: string; deployedAt: string; returnedAt?: string }
export interface AttendanceData {
  punches: EmployeePunch[];
  leaves: LeaveLite[];
  medicals: MedicalLike[];
  siteDeployed: DeployedLike[];
  holidays: HRHoliday[];
  profiles: Map<string, HRProfile>;
}

/** False before the joining date and after the last working day. */
export function employedOn(profile: Pick<HRProfile, 'joiningDate' | 'status' | 'exitDate'> | undefined, date: string): boolean {
  if (!profile) return true;
  if (profile.joiningDate && date < profile.joiningDate) return false;
  if (!profile.status || profile.status === 'Active') return true;
  return !!profile.exitDate && date <= profile.exitDate;
}
/** The day a person comes back from site counts as a normal day again. */
export const deployedOn = (d: DeployedLike, date: string) => date >= localDayOf(d.deployedAt) && (!d.returnedAt || date < localDayOf(d.returnedAt));
export const isSunday = (date: string) => new Date(`${date}T00:00:00`).getDay() === 0;
/** Sunday for everyone, and Saturday for office white collar, the same working week as the Leave Tracker. */
export const isWeeklyOff = (employeeId: string, profile: Pick<HRProfile, 'collar'> | undefined, date: string) =>
  isSunday(date) || (new Date(`${date}T00:00:00`).getDay() === 6 && collarOf(employeeId, profile) === 'White');
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDaysToDate(d, 1)) out.push(d);
  return out;
}

export interface DayPunches { in?: string; out?: string }
export interface AttendanceIndex {
  /** Days that have at least one punch, oldest first. */
  recorded: string[];
  punchesOn: (employeeId: string, date: string) => DayPunches | undefined;
  codeOn: (e: Pick<Employee, 'id' | 'nonPunching'>, date: string) => DayCode;
  leavesOf: (employeeId: string) => LeaveLite[];
}

const groupBy = <T extends { employeeId: string }>(list: T[]) => {
  const map = new Map<string, T[]>();
  list.forEach(x => { const l = map.get(x.employeeId); if (l) l.push(x); else map.set(x.employeeId, [x]); });
  return map;
};

export function indexAttendance(d: AttendanceData): AttendanceIndex {
  const recorded = new Set<string>();
  const punches = new Map<string, DayPunches>();
  d.punches.forEach(p => {
    recorded.add(p.date);
    const key = `${p.employeeId}|${p.date}`;
    const day = punches.get(key) || {};
    // first time in, last time out
    if (p.punchType === 'IN') { if (!day.in || p.timestamp < day.in) day.in = p.timestamp; }
    else if (!day.out || p.timestamp > day.out) day.out = p.timestamp;
    punches.set(key, day);
  });
  const leaves = groupBy(d.leaves), sites = groupBy(d.siteDeployed);
  const medical = new Set(d.medicals.map(m => `${m.employeeId}|${m.date}`));
  const holidays = holidayDateSet(d.holidays);

  const punchesOn = (id: string, date: string) => punches.get(`${id}|${date}`);
  const codeOn = (e: Pick<Employee, 'id' | 'nonPunching'>, date: string): DayCode => {
    const day = punchesOn(e.id, date);
    if (day) return day.in && day.out ? 'P' : '1';
    if (!employedOn(d.profiles.get(e.id), date)) return '-';
    if (isWeeklyOff(e.id, d.profiles.get(e.id), date)) return 'O';
    if (holidays.has(date)) return 'H';
    if (sites.get(e.id)?.some(s => deployedOn(s, date)) && (recorded.has(date) || e.nonPunching)) return 'S';
    const leave = leaves.get(e.id)?.find(l => l.status === 'Approved' && date >= l.fromDate && date <= l.toDate);
    if (leave) return LEAVE_CODE[leave.leaveType] || 'OL';
    if (medical.has(`${e.id}|${date}`)) return 'M';
    if (!recorded.has(date)) return '';
    return e.nonPunching ? 'NP' : 'A';
  };
  return { recorded: [...recorded].sort(), punchesOn, codeOn, leavesOf: id => leaves.get(id) || [] };
}

// ─── Month register ───
export interface RegisterTotals { present: number; onePunch: number; absent: number; leave: number; medical: number; site: number; off: number }
export interface RegisterRow { employee: Employee; codes: DayCode[]; totals: RegisterTotals }

export function buildRegister(employees: Employee[], dates: string[], ix: AttendanceIndex): RegisterRow[] {
  return employees
    .map(employee => {
      const codes = dates.map(d => ix.codeOn(employee, d));
      const n = (test: (c: DayCode) => boolean) => codes.filter(test).length;
      return {
        employee, codes,
        totals: {
          present: n(c => c === 'P' || c === '1'), onePunch: n(c => c === '1'), absent: n(c => c === 'A'), leave: n(isLeaveCode),
          medical: n(c => c === 'M'), site: n(c => c === 'S'), off: n(c => c === 'O' || c === 'H'),
        },
      };
    })
    .filter(r => r.codes.some(c => c !== '-'))   // left before this period, or joined after it
    .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
}

// ─── Follow up ───
export type FollowKind = 'notBack' | 'streak' | 'workedOnLeave' | 'leaveDecision' | 'overlap' | 'leftButPunching' | 'onePunch' | 'often' | 'neverPunches';
export interface FollowItem {
  kind: FollowKind;
  employeeId: string; name: string;
  /** What is wrong, in one line. */
  text: string;
  /** Sorting: the biggest number comes first. */
  weight: number;
  /** The day to open in Attendance, or the first missing day for a new leave. */
  date: string;
}
export const STREAK_DAYS = 3;
export const OFTEN_DAYS = 4;
const NEVER_DAYS = 5;
const DECISION_DAYS = 7;

const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const dayList = (dates: string[]) => dates.slice(0, 4).map(shortDate).join(', ') + (dates.length > 4 ? ` and ${dates.length - 4} more` : '');
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** Everything HR should look at, from the punches of the last weeks and the leave list. */
export function buildFollowUps(employees: Employee[], ix: AttendanceIndex, profiles: Map<string, HRProfile>, today: string): FollowItem[] {
  const out: FollowItem[] = [];
  const recorded = ix.recorded.filter(d => d <= today);
  const lastWeek = recorded.filter(d => d < today).slice(-7);

  for (const e of employees) {
    const add = (kind: FollowKind, text: string, weight: number, date: string) => out.push({ kind, employeeId: e.id, name: e.name, text, weight, date });
    const mine = ix.leavesOf(e.id);
    const codes = recorded.map(date => ({ date, code: ix.codeOn(e, date) }));
    const worked = codes.filter(c => c.code === 'P' || c.code === '1').map(c => c.date);
    const workdays = codes.filter(c => c.code !== 'O' && c.code !== 'H');
    const absent = workdays.filter(c => c.code === 'A').map(c => c.date);
    const profile = profiles.get(e.id);

    // Absent days in a row, counted back from the last uploaded day
    let streak: string[] = [];
    for (let i = workdays.length - 1; i >= 0 && workdays[i].code === 'A'; i--) streak = [workdays[i].date, ...streak];

    const ended = streak.length
      ? mine.filter(l => l.status === 'Approved' && l.toDate < streak[0]).sort((a, b) => b.toDate.localeCompare(a.toDate))[0] : undefined;
    // Missing since the leave ended: no working day with a punch in between
    const notBack = ended && !workdays.some(c => c.date > ended.toDate && c.code !== 'A') && ended.toDate >= addDaysToDate(recorded[0], -1);
    if (notBack) add('notBack', `Leave ended on ${shortDate(ended.toDate)}. No punch since, ${days(streak.length)} missed.`, streak.length, streak[0]);
    else if (!worked.length && absent.length >= NEVER_DAYS && absent.length === workdays.length) add('neverPunches', `No punch on any of the last ${absent.length} working days.`, absent.length, absent[0]);
    else if (streak.length >= STREAK_DAYS) add('streak', `Absent ${streak.length} working days in a row, since ${shortDate(streak[0])}.`, streak.length, streak[0]);
    else if (absent.length >= OFTEN_DAYS) add('often', `Absent on ${absent.length} of the last ${workdays.length} working days: ${dayList(absent)}.`, absent.length, absent[absent.length - 1]);

    for (const l of mine) {
      if (l.status !== 'Approved') continue;
      const inside = worked.filter(d => d >= l.fromDate && d <= l.toDate);
      if (inside.length) add('workedOnLeave', `Punched on ${dayList(inside)} during approved leave (${shortDate(l.fromDate)} to ${shortDate(l.toDate)}).`, inside.length, inside[0]);
    }
    for (const l of mine) {
      if (l.status !== 'Pending' || l.toDate < addDaysToDate(today, -30) || l.fromDate > addDaysToDate(today, DECISION_DAYS)) continue;
      add('leaveDecision', l.fromDate <= today ? `Leave from ${shortDate(l.fromDate)} to ${shortDate(l.toDate)} has already started and is not decided.` : `Leave starts on ${shortDate(l.fromDate)} and is not decided.`,
        l.fromDate <= today ? 100 : 50, l.fromDate);
    }
    const open = mine.filter(l => l.status !== 'Rejected' && l.toDate >= addDaysToDate(today, -60)).sort((a, b) => a.fromDate.localeCompare(b.fromDate));
    open.forEach((l, i) => {
      const other = open.slice(i + 1).find(o => o.fromDate <= l.toDate);
      if (other) add('overlap', `Two leaves cover the same days: ${shortDate(l.fromDate)} to ${shortDate(l.toDate)}, and ${shortDate(other.fromDate)} to ${shortDate(other.toDate)}.`, 1, l.fromDate);
    });

    const afterExit = profile?.status && profile.status !== 'Active' ? worked.filter(d => !employedOn(profile, d)) : [];
    if (afterExit.length) add('leftButPunching', `Marked as ${profile!.status!.toLowerCase()}, but punched on ${dayList(afterExit)}.`, afterExit.length, afterExit[afterExit.length - 1]);

    const single = lastWeek.filter(d => ix.codeOn(e, d) === '1');
    if (single.length) add('onePunch', single.map(d => `${shortDate(d)}: no time ${ix.punchesOn(e.id, d)?.in ? 'out' : 'in'}`).slice(0, 4).join(', ') + (single.length > 4 ? ` and ${single.length - 4} more` : ''), single.length, single[single.length - 1]);
  }
  return out.sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
}

/** The kinds that count in the number beside the menu: a person has to act on these. */
export const URGENT_KINDS: FollowKind[] = ['notBack', 'streak', 'workedOnLeave', 'overlap', 'leftButPunching'];

// ─── Leave request checks ───
/** What is wrong with a new leave request, or null. */
export function leaveRequestProblem(leaves: LeaveLite[], employeeId: string, from: string, to: string): string | null {
  if (!from || !to) return null;
  if (to < from) return 'The last day is before the first day.';
  const clash = leaves.find(l => l.employeeId === employeeId && l.status !== 'Rejected' && l.fromDate <= to && l.toDate >= from);
  return clash ? `This employee already has ${clash.leaveType.toLowerCase()} leave from ${shortDate(clash.fromDate)} to ${shortDate(clash.toDate)} (${clash.status.toLowerCase()}).` : null;
}
