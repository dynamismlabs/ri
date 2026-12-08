/**
 * Local-date helpers for the calendar surfaces (YYYY-MM-DD strings, local
 * time — matching the deck's day-boundary rules). Pure and client-safe.
 */
import { todayLocalDate } from '@/lib/deck/date';

export function addDaysLocal(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + n);
  return todayLocalDate(d);
}

/** The Monday of the week containing `date` (weeks start Monday). */
export function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  const day = d.getDay(); // 0 = Sunday
  const back = day === 0 ? 6 : day - 1;
  return addDaysLocal(date, -back);
}

export function formatDayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatWeekLabel(monday: string): string {
  const start = new Date(`${monday}T00:00:00`);
  const end = new Date(`${addDaysLocal(monday, 6)}T00:00:00`);
  const sameMonth = start.getMonth() === end.getMonth();
  const startLabel = start.toLocaleDateString([], { month: 'short', day: 'numeric' });
  const endLabel = end.toLocaleDateString([], sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' });
  return `${startLabel} to ${endLabel}`;
}

/** A date's short weekday ("Tue"), for a column header that shows its number apart. */
export function formatWeekday(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString([], { weekday: 'short' });
}

/** A date's day of the month (8 for 2026-12-08). */
export function dayOfMonth(date: string): number {
  return Number(date.slice(8, 10));
}

function clock(d: Date, meridiem: boolean): string {
  const h24 = d.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const m = d.getMinutes();
  const time = m === 0 ? String(h12) : `${h12}:${String(m).padStart(2, '0')}`;
  return meridiem ? `${time} ${h24 < 12 ? 'AM' : 'PM'}` : time;
}

/** An instant as a short clock time: "9 AM", "12:45 PM". */
export function formatClock(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : clock(d, true);
}

/**
 * A meeting's time as its card shows it: "9 to 10 AM", "8 AM to 3 PM",
 * "12:45 to 1:45 PM". The AM or PM appears once when both ends share it.
 */
export function formatTimeRange(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '';
  const sameHalf = (s.getHours() < 12) === (e.getHours() < 12) && s.toDateString() === e.toDateString();
  return `${clock(s, !sameHalf)} to ${clock(e, true)}`;
}
