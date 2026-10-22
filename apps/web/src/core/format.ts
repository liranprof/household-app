import { CURRENCY } from '@shared/expenses.ts';
import { TIMEZONE } from '@shared/notifications.ts';

const dateFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TIMEZONE, day: 'numeric', month: 'numeric' });
const dateYearFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TIMEZONE, day: 'numeric', month: 'numeric', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit' });
const weekdayFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TIMEZONE, weekday: 'short' });
const monthFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TIMEZONE, month: 'long', year: 'numeric' });

export const fmtDate = (iso: string | Date) => dateFmt.format(new Date(iso));
export const fmtDateYear = (iso: string | Date) => dateYearFmt.format(new Date(iso));
export const fmtTime = (iso: string | Date) => timeFmt.format(new Date(iso));
export const fmtWeekday = (d: Date) => weekdayFmt.format(d);
export const fmtMonth = (d: Date) => monthFmt.format(d);

export function fmtDue(iso: string | null, hasTime: boolean): string {
  if (!iso) return '';
  return hasTime ? `${fmtDate(iso)} ${fmtTime(iso)}` : fmtDate(iso);
}

export const fmtMoney = (n: number | null | undefined) =>
  n == null ? '' : `${n.toLocaleString('he-IL', { maximumFractionDigits: 2 })} ${CURRENCY}`;

/** yyyy-mm-dd in Israel time. */
export function localDateKey(d: Date | string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(d));
  return parts;
}

/** Converts a local date (yyyy-mm-dd) + optional time (HH:MM) in Israel time to an ISO instant. */
export function localToIso(date: string, time?: string | null): string {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time || '00:00').split(':').map(Number);
  // find the offset of Israel time on that day
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const tzName = new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, timeZoneName: 'longOffset' })
    .formatToParts(guess)
    .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+02:00';
  const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(tzName);
  const offsetMin = match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] ?? 0)) : 120;
  return new Date(guess.getTime() - offsetMin * 60_000).toISOString();
}

/** Splits an ISO instant into local date + time inputs. */
export function isoToLocalInputs(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  return { date: localDateKey(iso), time: t };
}

/** An item is overdue once its due time passed (a date without time: once that day ended). */
export function isOverdue(iso: string | null, hasTime: boolean, now = new Date()): boolean {
  if (!iso) return false;
  if (hasTime) return new Date(iso) < now;
  return localDateKey(iso) < localDateKey(now);
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
