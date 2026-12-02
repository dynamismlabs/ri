/**
 * A chat's queue of messages the person wrote while it was working
 * (docs/message-queue.md), and the ones waiting for a time (`send_at`,
 * docs/send-later.md). Rows leave the queue when they're sent (they become
 * the chat's message under the same id), taken back to edit, or deleted.
 * Every per-chat read is bounded by `idx_queued_messages_chat`, and the
 * scheduler's due lookup by `idx_queued_messages_send_at`.
 */
import { and, asc, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { getDb } from './index';
import { queuedMessages } from './schema';
import { dehydrateAttachments, hydrateRow } from './hydrate';
import type { Attachment, CreateQueuedMessageInput, QueuedMessageRecord } from '@/db/types';

function hydrate(row: typeof queuedMessages.$inferSelect): QueuedMessageRecord {
  const hydrated = hydrateRow(row);
  return { ...hydrated, attachments: hydrated.attachments ?? [] };
}

/**
 * The chat's queue in the order it goes: what waits out a usage limit first
 * (the rest are held until its turn finishes), then messages queued behind
 * the turn, oldest first, then the ones waiting for a time, soonest first.
 */
export function listQueuedMessages(chatSessionId: string): QueuedMessageRecord[] {
  return getDb().select().from(queuedMessages)
    .where(eq(queuedMessages.chatSessionId, chatSessionId))
    .orderBy(sql`${queuedMessages.limitEventId} is null`, sql`${queuedMessages.sendAt} is not null`, asc(queuedMessages.sendAt), asc(queuedMessages.id))
    .all()
    .map(hydrate);
}

/** The message the queue sends next after a turn: the oldest with no time of its own. */
export function nextQueuedMessage(chatSessionId: string): QueuedMessageRecord | null {
  const row = getDb().select().from(queuedMessages)
    .where(and(eq(queuedMessages.chatSessionId, chatSessionId), isNull(queuedMessages.sendAt)))
    .orderBy(asc(queuedMessages.id))
    .limit(1)
    .get();
  return row ? hydrate(row) : null;
}

/** The chat's scheduled message whose time has come, soonest first. `now` is an ISO time. */
export function nextDueScheduledMessage(chatSessionId: string, now: string): QueuedMessageRecord | null {
  const row = getDb().select().from(queuedMessages)
    .where(and(eq(queuedMessages.chatSessionId, chatSessionId), isNotNull(queuedMessages.sendAt), lte(queuedMessages.sendAt, now)))
    .orderBy(asc(queuedMessages.sendAt), asc(queuedMessages.id))
    .limit(1)
    .get();
  return row ? hydrate(row) : null;
}

/** Chats with a scheduled message whose time has come, for the scheduler's tick. */
export function listChatsWithDueScheduledMessages(now: string): string[] {
  return getDb().selectDistinct({ chatSessionId: queuedMessages.chatSessionId }).from(queuedMessages)
    .where(and(isNotNull(queuedMessages.sendAt), lte(queuedMessages.sendAt, now)))
    .all()
    .map((row) => row.chatSessionId);
}

/** Messages waiting out a usage limit: the limit's Continue and the person's messages that took its time. */
export function listLimitBoundMessages(chatSessionId: string): QueuedMessageRecord[] {
  return getDb().select().from(queuedMessages)
    .where(and(eq(queuedMessages.chatSessionId, chatSessionId), isNotNull(queuedMessages.limitEventId)))
    .orderBy(asc(queuedMessages.sendAt), asc(queuedMessages.id))
    .all()
    .map(hydrate);
}

export type QueuedMessagePatch = Partial<Pick<QueuedMessageRecord, 'sendAt' | 'limitEventId' | 'automatic'>>;

/** Change when a queued message goes, or what it waits for. Returns it, or null once it has left the queue. */
export function updateQueuedMessage(chatSessionId: string, id: string, patch: QueuedMessagePatch): QueuedMessageRecord | null {
  const rows = getDb().update(queuedMessages)
    .set(patch)
    .where(and(eq(queuedMessages.chatSessionId, chatSessionId), eq(queuedMessages.id, id)))
    .returning()
    .all();
  return rows[0] ? hydrate(rows[0]) : null;
}

export function getQueuedMessage(chatSessionId: string, id: string): QueuedMessageRecord | null {
  const row = getDb().select().from(queuedMessages)
    .where(and(eq(queuedMessages.chatSessionId, chatSessionId), eq(queuedMessages.id, id)))
    .get();
  return row ? hydrate(row) : null;
}

/**
 * Add a message to the end of its chat's queue. Safe to retry: a second add
 * with the same id finds the first, and `created` says whether this one
 * wrote it.
 */
export function addQueuedMessage(input: CreateQueuedMessageInput): { message: QueuedMessageRecord; created: boolean } {
  const { attachments, ...rest } = input;
  const rows = getDb().insert(queuedMessages)
    .values({ ...rest, attachments: dehydrateAttachments(attachments ?? []) ?? [] })
    .onConflictDoNothing()
    .returning()
    .all();
  if (rows[0]) return { message: hydrate(rows[0]), created: true };
  const existing = getDb().select().from(queuedMessages).where(eq(queuedMessages.id, input.id)).get();
  if (!existing || existing.chatSessionId !== input.chatSessionId) {
    throw new Error('This message id already belongs to another chat.');
  }
  return { message: hydrate(existing), created: false };
}

/** Take a message out of the queue. Returns it, or null when it had already left. */
export function removeQueuedMessage(chatSessionId: string, id: string): QueuedMessageRecord | null {
  const rows = getDb().delete(queuedMessages)
    .where(and(eq(queuedMessages.chatSessionId, chatSessionId), eq(queuedMessages.id, id)))
    .returning()
    .all();
  return rows[0] ? hydrate(rows[0]) : null;
}

/** Every file a queued message names, for the attachment sweep. */
export function listQueuedMessageAttachmentFileNames(): string[] {
  return getDb().select({ attachments: queuedMessages.attachments }).from(queuedMessages)
    .where(sql`${queuedMessages.attachments} <> '[]'`)
    .all()
    .flatMap((row) => (hydrateRow(row).attachments ?? []).map((attachment: Attachment) => attachment.fileName));
}
