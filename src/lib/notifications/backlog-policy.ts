import type { NotificationChannelRecord } from '@/db/types';
import { DESKTOP_NOTIFICATION_AGE_MS } from './desktop-contract';

/** Alerts are useful while recent. The chat and its result remain in Ri. */
export const NOTIFICATION_MAX_PENDING = 5;
export const NOTIFICATION_MAX_AGE_MS = 60 * 60_000;
export const NOTIFICATION_CLEANUP_BATCH = 50;
export const NOTIFICATION_EXPIRED_REASON = 'This alert expired before it could be delivered.';

export function notificationBacklogSince(channel: NotificationChannelRecord, now = Date.now()): string {
  const age = channel.kind === 'in_app' ? DESKTOP_NOTIFICATION_AGE_MS : NOTIFICATION_MAX_AGE_MS;
  return new Date(now - age).toISOString();
}
