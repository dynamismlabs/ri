import type { TranscriptNode } from './transcript-grouping';
import { timestampEpoch } from '@/lib/utils/timestamps';

export interface NewMessagesContext {
  /**
   * A finished call's result, when the transcript folds results onto their
   * call rows (the compact view), so they aren't rows of their own.
   */
  resultOf?: (callId: string) => NewMessageCandidate | undefined;
  /**
   * The member reading a team chat. Their messages are the only ones that
   * aren't news to them. Null in a personal Home, where the person's
   * messages carry no author.
   */
  readerMemberId?: string | null;
}

/**
 * Where a chat's "New" line goes: above the first row that holds something
 * that happened after the person last read the chat (`since`, their
 * `lastViewedAt` when they came in). Returns that row's key, or null for no
 * line.
 *
 * - A message the reader typed never starts the new part. Sending reads the
 *   chat, so their own message sits just above the line, not under it.
 *   A teammate's message, or one from another chat or a schedule, does
 *   count: it's news.
 * - A row counts when anything folded into it is new: a step in a group, or
 *   the result of a call that was still running at the last read. The line
 *   goes above it rather than hiding new work inside it.
 * - No line above the first row: with nothing older above it, the line
 *   separates nothing. That covers a chat never read, and a loaded page
 *   that's all new while older history waits further up (the line appears
 *   once that history loads, if there's anything old in it).
 */
export function newMessagesAnchor(nodes: readonly TranscriptNode[], since: string | null, context: NewMessagesContext = {}): string | null {
  if (since === null) return null;
  const after = timestampEpoch(since);
  const reader = context.readerMemberId ?? null;
  const newAt = (e: NewMessageCandidate) => !typedByReader(e, reader) && timestampEpoch(e.createdAt) > after;
  const isNew = (e: NewMessageCandidate): boolean => {
    if (newAt(e)) return true;
    const result = e.source === 'tool_call' && e.externalToolCallId ? context.resultOf?.(e.externalToolCallId) : undefined;
    return !!result && newAt(result);
  };
  const index = nodes.findIndex((node) =>
    node.kind === 'event' ? isNew(node.event) : node.kind === 'group' ? node.events.some(isNew) : false,
  );
  return index > 0 ? nodeKey(nodes[index]) : null;
}

/** The key the transcript renders a node under, so the line can find its row. */
function nodeKey(node: TranscriptNode): string {
  return node.kind === 'event' ? node.event.id : node.id;
}

type NewMessageCandidate = {
  source: string;
  createdAt: string;
  senderSessionId?: string | null;
  fromSchedule?: unknown;
  authorMemberId?: string | null;
  externalToolCallId?: string | null;
};

/**
 * A message the reader wrote in this chat, as opposed to a teammate's or one
 * another chat or a schedule sent. Matches the author the way message recall
 * does: no author in a personal Home, the member's id in a team.
 */
function typedByReader(e: NewMessageCandidate, reader: string | null): boolean {
  return e.source === 'user' && !e.senderSessionId && !e.fromSchedule && (e.authorMemberId ?? null) === reader;
}
