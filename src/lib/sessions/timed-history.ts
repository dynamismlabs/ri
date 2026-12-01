/**
 * Send later's History (docs/send-later.md): what already arrived in a chat
 * by time. A message the person sent later, one that waited out a usage
 * limit (Ri's Continue, or the person's message in its place), and a
 * schedule's message. Client-safe: the picker and the home both read it.
 */
import { scheduleOrigin, withoutScheduleHeader } from './schedule-message';

export interface TimedHistoryItem {
  eventId: string;
  /** The message, without a schedule's header. Cut short: it's for a preview. */
  content: string;
  how: 'later' | 'limit' | 'schedule';
  /** The schedule that sent it, by name. */
  scheduleName: string | null;
  /** When it arrived. */
  at: string;
}

export interface TimedMessageRow {
  id: string;
  createdAt: string;
  content: string | null;
  raw: unknown;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** A person's message as a History item, or null when it went the ordinary way. */
export function timedHistoryItem(row: TimedMessageRow): TimedHistoryItem | null {
  const content = row.content ?? '';
  const origin = scheduleOrigin(content);
  if (origin) return { eventId: row.id, content: withoutScheduleHeader(content), how: 'schedule', scheduleName: origin.name, at: row.createdAt };
  const sentLater = record(record(row.raw)?.sentLater);
  if (typeof sentLater?.sendAt !== 'string') return null;
  return { eventId: row.id, content, how: sentLater.afterLimit === true ? 'limit' : 'later', scheduleName: null, at: row.createdAt };
}
