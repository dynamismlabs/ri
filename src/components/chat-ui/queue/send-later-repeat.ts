/**
 * Repeating messages from the Send later picker (docs/send-later.md): the
 * presets, Custom, reading "every 2 hours" typed in the box, and how a
 * repeat reads. A repeat is a schedule that sends into this chat, so it
 * compiles to a trigger's `every` interval or cron expression, in the
 * person's time zone.
 */
import { describeFrequency, describeInterval } from '@/lib/scheduler/frequency';
import { clockTime } from './send-later-time';

export type RepeatChoice =
  | { kind: 'every'; intervalSeconds: number }
  | { kind: 'cron'; cronExpression: string };

/** What the picker hands back: once at a time, or on repeat. */
export type SendLaterChoice = { kind: 'once'; at: Date } | { kind: 'repeat'; repeat: RepeatChoice };

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS = [1, 2, 3, 4, 5];

export interface RepeatPreset {
  key: 'hourly' | 'weekdays' | 'monday';
  label: string;
  repeat: RepeatChoice;
}

export const REPEAT_PRESETS: readonly RepeatPreset[] = [
  { key: 'hourly', label: 'Every hour', repeat: { kind: 'every', intervalSeconds: 3600 } },
  { key: 'weekdays', label: 'Weekday mornings', repeat: { kind: 'cron', cronExpression: '0 9 * * 1-5' } },
  { key: 'monday', label: 'Every Monday', repeat: { kind: 'cron', cronExpression: '0 9 * * 1' } },
];

/** The right side of a preset: when it goes next ("next 4:52 PM") or at what time of day ("9:00 AM"). */
export function repeatHint(repeat: RepeatChoice, now = new Date()): string {
  if (repeat.kind === 'every') return `next ${clockTime(new Date(now.getTime() + repeat.intervalSeconds * 1000))}`;
  const fixed = repeat.cronExpression.match(/^(\d{1,2}) (\d{1,2}) \* \* \S+$/);
  return fixed ? clockTime(new Date(2000, 0, 1, Number(fixed[2]), Number(fixed[1]))) : '';
}

/** Custom: every so many minutes or hours, between two hours of the day, on some days. */
export interface CustomRepeat {
  every: number;
  unit: 'minutes' | 'hours';
  /** First hour of the day it runs, 0 to 23. */
  from: number;
  /** The hour it stops, 1 to 24 (exclusive). */
  to: number;
  /** Days it runs, 0 = Sunday. */
  days: number[];
}

export const DEFAULT_CUSTOM_REPEAT: CustomRepeat = { every: 2, unit: 'hours', from: 9, to: 18, days: [...WEEKDAYS] };

function cronDays(days: readonly number[]): string {
  const sorted = [...new Set(days)].filter((day) => day >= 0 && day <= 6).sort((a, b) => a - b);
  if (sorted.length === 0 || sorted.length === 7) return '*';
  if (sorted.join(',') === WEEKDAYS.join(',')) return '1-5';
  return sorted.join(',');
}

/** Custom as a schedule: a plain interval when it runs all day every day, otherwise a cron expression. */
export function customRepeatChoice(custom: CustomRepeat): RepeatChoice {
  const every = Math.max(1, Math.round(custom.every));
  const allDay = custom.from <= 0 && custom.to >= 24;
  const days = cronDays(custom.days);
  if (allDay && days === '*') return { kind: 'every', intervalSeconds: every * (custom.unit === 'minutes' ? 60 : 3600) };
  const hours = allDay ? '*' : `${custom.from}-${Math.max(custom.from, custom.to - 1)}`;
  return custom.unit === 'minutes'
    ? { kind: 'cron', cronExpression: `*/${every} ${hours} * * ${days}` }
    : { kind: 'cron', cronExpression: `0 ${hours === '*' ? `*/${every}` : `${hours}/${every}`} * * ${days}` };
}

function hourName(hour: number): string {
  if (hour === 0 || hour === 24) return 'midnight';
  if (hour === 12) return 'noon';
  return `${hour % 12} ${hour < 12 ? 'AM' : 'PM'}`;
}

function daysPhrase(field: string): string | null {
  if (field === '*') return null;
  if (field === '1-5') return 'weekdays';
  if (field === '0,6') return 'weekends';
  const days = field.split(',').map(Number);
  if (days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return null;
  return days.length === 1 ? `${DAY_NAMES[days[0]!]}s` : days.map((day) => DAY_SHORT[day]).join(', ');
}

/**
 * How a repeat reads: "Every hour", "Weekdays at 9:00 AM", "Mondays at
 * 9:00 AM", "Every 2 hours, 9 AM to 6 PM, weekdays". Schedules made
 * elsewhere fall back to the Schedules window's wording.
 */
export function describeRepeat(row: { kind: string; intervalSeconds?: number | null; cronExpression?: string | null; runAt?: string | null; timezone?: string | null }): string {
  if (row.kind === 'every') return describeInterval(row.intervalSeconds ?? null);
  const cron = row.cronExpression ?? '';
  const fixed = cron.match(/^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/);
  if (fixed) {
    const time = clockTime(new Date(2000, 0, 1, Number(fixed[2]), Number(fixed[1])));
    const days = daysPhrase(fixed[3]!);
    if (fixed[3] === '*') return `Every day at ${time}`;
    if (days) return `${days[0]!.toUpperCase()}${days.slice(1)} at ${time}`;
  }
  const stepped = cron.match(/^(?:\*\/(\d+) (\*|\d+-\d+)|0 (?:\*\/(\d+)|(\d+)-(\d+)\/(\d+))) \* \* (\S+)$/);
  if (stepped) {
    const minutes = stepped[1] ? Number(stepped[1]) : null;
    const hoursEvery = Number(stepped[3] ?? stepped[6] ?? 0);
    const range = stepped[2] && stepped[2] !== '*' ? stepped[2].split('-').map(Number)
      : stepped[4] ? [Number(stepped[4]), Number(stepped[5])] : null;
    const every = minutes ? (minutes === 1 ? 'Every minute' : `Every ${minutes} minutes`) : hoursEvery === 1 ? 'Every hour' : `Every ${hoursEvery} hours`;
    const parts = [every];
    if (range) parts.push(`${hourName(range[0]!)} to ${hourName(range[1]! + 1)}`);
    const days = daysPhrase(stepped[7]!);
    if (days) parts.push(days);
    return parts.join(', ');
  }
  return describeFrequency({
    kind: row.kind as 'cron', cronExpression: row.cronExpression ?? null, intervalSeconds: row.intervalSeconds ?? null,
    runAt: row.runAt ?? null, timezone: row.timezone ?? null,
  });
}

/** "9", "9am", "9:30 pm", "14:00": [hour, minute], or null. A bare 1 to 6 means the afternoon. */
function readTime(text: string | undefined): [number, number] | null {
  if (!text) return [9, 0];
  const match = text.trim().match(/^(\d{1,2})(?::(\d{2}))? ?(am|pm|a|p)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (hour > 23 || minute > 59) return null;
  const meridiem = match[3]?.toLowerCase();
  if (meridiem) {
    if (hour > 12) return null;
    hour = (hour % 12) + (meridiem.startsWith('p') ? 12 : 0);
  } else if (hour >= 1 && hour <= 6) hour += 12;
  return [hour, minute];
}

/** Whether typed words ask for a repeat rather than one time. */
export function looksLikeRepeat(text: string): boolean {
  return /^\s*(every|hourly|daily|weekdays?\b)/i.test(text);
}

/**
 * Read a typed repeat: "every 2 hours", "every 30 min", "hourly", "every
 * day at 8", "daily", "weekdays at 9", "every monday 10am", "every 3 days".
 */
export function parseRepeat(text: string): RepeatChoice | null {
  const s = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (s === 'hourly' || s === 'every hour') return { kind: 'every', intervalSeconds: 3600 };
  let match = s.match(/^every (\d+) ?(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)$/);
  if (match) {
    const n = Number(match[1]);
    if (n < 1) return null;
    const unit = match[2]![0];
    return { kind: 'every', intervalSeconds: n * (unit === 'm' ? 60 : unit === 'h' ? 3600 : 86_400) };
  }
  match = s.match(/^every (minute|day)$/);
  if (match) return match[1] === 'minute' ? { kind: 'every', intervalSeconds: 60 } : { kind: 'cron', cronExpression: '0 9 * * *' };
  match = s.match(/^(?:every day|daily)(?: at)? ?(.+)?$/);
  if (match) {
    const time = readTime(match[1]);
    return time ? { kind: 'cron', cronExpression: `${time[1]} ${time[0]} * * *` } : null;
  }
  match = s.match(/^(?:every weekday|weekdays|weekday)(?: mornings?)?(?: at)? ?(.+)?$/);
  if (match) {
    const time = readTime(match[1]);
    return time ? { kind: 'cron', cronExpression: `${time[1]} ${time[0]} * * 1-5` } : null;
  }
  match = s.match(/^every (sun|mon|tue|wed|thu|fri|sat)[a-z]*(?: mornings?)?(?: at)? ?(.+)?$/);
  if (match) {
    const day = DAY_SHORT.map((name) => name.toLowerCase()).indexOf(match[1]!);
    const time = readTime(match[2]);
    return time && day >= 0 ? { kind: 'cron', cronExpression: `${time[1]} ${time[0]} * * ${day}` } : null;
  }
  return null;
}
