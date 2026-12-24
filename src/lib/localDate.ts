// Calendar dates in the user's own time zone.
//
// `date.toISOString().slice(0, 10)` gives the UTC date. In the UAE (UTC+4) local
// midnight is still the previous day in UTC, so "the 1st of the month" came out
// as the last day of the month before. Use these helpers for "just the date".

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar date, yyyy-mm-dd. */
export const localDateStr = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Local day of a stored value: a plain date is returned as it is, a full timestamp is converted. */
export function localDayOf(value: string | null | undefined): string {
  if (!value) return '';
  if (value.length <= 10) return value;
  const d = new Date(value);
  return isNaN(d.getTime()) ? value.slice(0, 10) : localDateStr(d);
}

/** Adds days to a yyyy-mm-dd date. */
export function addDaysToDate(date: string, days: number): string {
  const d = new Date(date.slice(0, 10) + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return localDateStr(d);
}
