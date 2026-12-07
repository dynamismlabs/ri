/**
 * Times for Send later and the usage-limit wait (docs/send-later.md): reading
 * a typed time, the picker's presets, and how a time reads in a row or a
 * sentence. Client-only, since the parser (chrono) loads only where someone
 * can type a time.
 */
import { casual } from 'chrono-node/en';
import type { HarnessId } from '@/lib/harness/registry';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The soonest a person can pick, so a time can't pass on its way to the home. */
export const MIN_LEAD_MS = 30_000;

function asDate(value: Date | string): Date {
  return typeof value === 'string' ? new Date(value) : value;
}

/** "3:40 PM". */
export function clockTime(value: Date | string): string {
  const at = asDate(value);
  const hour = at.getHours() % 12 || 12;
  return `${hour}:${String(at.getMinutes()).padStart(2, '0')} ${at.getHours() >= 12 ? 'PM' : 'AM'}`;
}

/** Calendar days from `now` to `at`, in local time. */
function dayOffset(at: Date, now: Date): number {
  const noon = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime();
  return Math.round((noon(at) - noon(now)) / 86_400_000);
}

/** In a row or on a preset: "3:40 PM", "Tomorrow 9:00 AM", "Mon 9:00 AM", "Dec 9, 2:00 PM". */
export function whenShort(value: Date | string, now = new Date()): string {
  const at = asDate(value);
  const days = dayOffset(at, now);
  if (days === 0) return clockTime(at);
  if (days === 1) return `Tomorrow ${clockTime(at)}`;
  if (days > 1 && days < 7) return `${DAYS[at.getDay()]} ${clockTime(at)}`;
  return `${MONTHS[at.getMonth()]} ${at.getDate()}, ${clockTime(at)}`;
}

/** A time that already went, short: "2:08 PM", "Yesterday 2:08 PM", "Sat 9:00 AM", "Nov 3, 9:00 AM". */
export function whenPast(value: Date | string, now = new Date()): string {
  const at = asDate(value);
  const days = dayOffset(at, now);
  if (days === 0) return clockTime(at);
  if (days === -1) return `Yesterday ${clockTime(at)}`;
  if (days < -1 && days > -7) return `${DAYS[at.getDay()]} ${clockTime(at)}`;
  return `${MONTHS[at.getMonth()]} ${at.getDate()}, ${clockTime(at)}`;
}

/** A preset's time, which names the day rather than repeat "tomorrow": "3:40 PM", "Sat 9:00 AM". */
export function presetTime(value: Date | string, now = new Date()): string {
  const at = asDate(value);
  const days = dayOffset(at, now);
  if (days === 0) return clockTime(at);
  if (days > 0 && days < 7) return `${DAYS[at.getDay()]} ${clockTime(at)}`;
  return `${MONTHS[at.getMonth()]} ${at.getDate()}, ${clockTime(at)}`;
}

/** In a sentence: "today at 3:40 PM", "tomorrow at 9:00 AM", "Monday at 9:00 AM", "Dec 9 at 2:00 PM". */
export function whenSentence(value: Date | string, now = new Date()): string {
  const at = asDate(value);
  const days = dayOffset(at, now);
  if (days === 0) return `today at ${clockTime(at)}`;
  if (days === 1) return `tomorrow at ${clockTime(at)}`;
  if (days === -1) return `yesterday at ${clockTime(at)}`;
  if (days > 1 && days < 7) return `${LONG_DAYS[at.getDay()]} at ${clockTime(at)}`;
  return `${MONTHS[at.getMonth()]} ${at.getDate()} at ${clockTime(at)}`;
}

/** Like `whenSentence`, without "today": "at 3:40 PM", "tomorrow at 9:00 AM". */
export function whenAt(value: Date | string, now = new Date()): string {
  const sentence = whenSentence(value, now);
  return sentence.startsWith('today ') ? sentence.slice('today '.length) : sentence;
}

/**
 * Read a typed time: "4pm", "tomorrow 8am", "mon 10am", "in 2 hours",
 * "tonight", "dec 9 2pm". A bare hour with no am or pm means the next one
 * coming up, and 1 to 6 mean the afternoon. A day with no time means 9:00 AM.
 * Null when nothing in it reads as a time in the future.
 */
export function parseSendTime(text: string, now = new Date()): Date | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const result = casual.parse(trimmed, now, { forwardDate: true })[0];
  const start = result?.start;
  if (!start) return null;
  const at = start.date();
  // chrono doesn't read a bare hour after a day ("tomorrow 7"), so the end of the words does.
  const tail = !start.isCertain('hour') ? trimmed.match(/(?:\bat\s+|\s)(\d{1,2})(?::(\d{2}))?$/i) : null;
  // Unless the number is the date itself ("dec 12").
  const bare = tail && !result.text.trim().endsWith(tail[0].trim()) ? tail : null;
  if (bare && Number(bare[1]) >= 1 && Number(bare[1]) <= 12 && Number(bare[2] ?? 0) <= 59) {
    const hour = Number(bare[1]);
    at.setHours(hour >= 1 && hour <= 6 ? hour + 12 : hour % 12 === 0 ? 12 : hour, Number(bare[2] ?? 0), 0, 0);
  } else if (!start.isCertain('hour')) at.setHours(9, 0, 0, 0);
  else if (!start.isCertain('meridiem') && !/\b(?:noon|midnight|tonight)\b/i.test(trimmed)) {
    const hour = start.get('hour') ?? at.getHours();
    if (hour >= 1 && hour <= 6) at.setHours(hour + 12);
  }
  if (!start.isCertain('second')) at.setSeconds(0, 0);
  // A time already behind us with no day named is tomorrow's.
  if (at.getTime() <= now.getTime() && !start.isCertain('day') && !start.isCertain('weekday')) at.setDate(at.getDate() + 1);
  return at.getTime() >= now.getTime() + MIN_LEAD_MS ? at : null;
}

export interface SendLaterPreset {
  key: 'reset' | 'hour' | 'tomorrow' | 'monday';
  label: string;
  description?: string;
  at: Date;
}

/** The engine's name on a limit line and in its presets. Antigravity's quota is Google's, so Gemini. */
export function engineName(harness: HarnessId): string {
  switch (harness) {
    case 'claude': return 'Claude';
    case 'codex': return 'Codex';
    case 'antigravity': return 'Gemini';
    case 'cursor': return 'Cursor';
    case 'opencode': return 'OpenCode';
  }
}

/**
 * The picker's presets. "When Claude resets" leads while the chat waits out
 * a limit with a known reset. Monday morning shows unless Monday is tomorrow.
 */
export function sendLaterPresets(now = new Date(), limit?: { harness: HarnessId; resumeAt: string | null; limit: string | null } | null): SendLaterPreset[] {
  const presets: SendLaterPreset[] = [];
  const resumeAt = limit?.resumeAt ? new Date(limit.resumeAt) : null;
  if (limit && resumeAt && resumeAt.getTime() > now.getTime() + MIN_LEAD_MS) {
    presets.push({ key: 'reset', label: `When ${engineName(limit.harness)} resets`, description: limit.limit ? `After the ${limit.limit}` : undefined, at: resumeAt });
  }
  presets.push({ key: 'hour', label: 'In 1 hour', at: new Date(now.getTime() + 3_600_000) });
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9);
  presets.push({ key: 'tomorrow', label: 'Tomorrow morning', at: tomorrow });
  const toMonday = ((1 - now.getDay() + 7) % 7) || 7;
  if (toMonday > 1) presets.push({ key: 'monday', label: 'Monday morning', at: new Date(now.getFullYear(), now.getMonth(), now.getDate() + toMonday, 9) });
  return presets;
}
