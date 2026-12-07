import type { TranscriptNode } from './transcript-grouping';
import { timestampEpoch } from '@/lib/utils/timestamps';

/**
 * Where a chat's "New" line goes: above the first row that holds something
 * that happened after the person last read the chat (`since`, their
 * `lastViewedAt` when they came in). Returns that row's key, or null for no
 * line.
 *
 * - A message the person typed never starts the new part. Sending reads the
 *   chat, so their own message sits just above the line, not under it.
 *   Messages from another chat or a schedule do count: they're news.
 * - A folded group of steps counts when any step in it is new, so the line
 *   goes above the group rather than hiding new work inside it.
 * - No line above the first row: with nothing older above it, the line
 *   separates nothing. That covers a chat never read, and a loaded page
 *   that's all new while older history waits further up (the line appears
 *   once that history loads, if there's anything old in it).
 */
export function newMessagesAnchor(nodes: readonly TranscriptNode[], since: string | null): string | null {
  if (since === null) return null;
  const after = timestampEpoch(since);
  const isNew = (e: NewMessageCandidate) => !typedByPerson(e) && timestampEpoch(e.createdAt) > after;
  const index = nodes.findIndex((node) =>
    node.kind === 'event' ? isNew(node.event) : node.kind === 'group' ? node.events.some(isNew) : false,
  );
  return index > 0 ? nodeKey(nodes[index]) : null;
}

/** The key the transcript renders a node under, so the line can find its row. */
function nodeKey(node: TranscriptNode): string {
  return node.kind === 'event' ? node.event.id : node.id;
}

type NewMessageCandidate = { source: string; createdAt: string; senderSessionId?: string | null; fromSchedule?: unknown };

/** A message the person wrote in this chat, as opposed to one another chat or a schedule sent. */
function typedByPerson(e: NewMessageCandidate): boolean {
  return e.source === 'user' && !e.senderSessionId && !e.fromSchedule;
}
