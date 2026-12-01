import type { ChatEventRecord } from '@/lib/api/dto/records';

import type { TranscriptDensity } from '@/lib/client/transcript-density';
import { formatSpanSeconds } from '@/lib/executions/duration';
import { computeEditDiff } from '@/lib/executions/edit-diff';
import { collectNestedEvents, isSubagentEvent, isSubagentLaunch } from '@/lib/executions/subagent';
import { fileTargetPath, isPlumbingTool, isSubagentTool } from '@/lib/executions/tool-display';
import { isProgressNote } from '@/lib/executions/progress-note';

/** A file written/edited during a turn, with cumulative +/− across the turn. */
export interface TurnFileEdit {
  path: string;
  additions: number;
  deletions: number;
}

/**
 * Condensed transcript model (Conductor-style). A *completed* agent turn
 * folds its plumbing — thinking, tool calls, tool results, and any nested
 * subagent narration — into collapsible summary nodes, one per contiguous
 * run of plumbing. Everything the model wrote for the user to read stays
 * visible: user messages, every primary assistant message (not just the
 * turn's last one), and actionable rows (auth/permission/question/error).
 *
 * Folding whole turns onto their final reply used to hide every message but
 * the last, which broke once harnesses began interleaving several user-facing
 * messages through one turn (message → tools → message → tools). Per-run
 * grouping keeps each message beside the work it introduced.
 *
 * Collapsing happens only once a turn is complete: the last turn is left
 * inline while the agent is still running (`isRunning`), then folds the
 * moment the turn finishes.
 */

export interface GroupCounts {
  toolCalls: number;
  thinking: number;
  messages: number;
  subagents: number;
  results: number;
}

export type TranscriptNode =
  | { kind: 'event'; event: ChatEventRecord }
  | {
      kind: 'group';
      id: string;
      events: ChatEventRecord[];
      counts: GroupCounts;
      startedAt: string;
      endedAt: string;
    }
  | { kind: 'files'; id: string; files: TurnFileEdit[] };

/**
 * Aggregate the files written/edited in a turn (reads excluded), by path.
 *
 * Includes files written by the turn's subagents. The footer's contract is
 * "what changed on disk this turn", and a child process doing the writing
 * does not make the file not-changed. Measured on one real session, counting
 * only top-level rows dropped 152 of 272 edited paths — and a turn whose
 * subagent did all the writing rendered no footer at all.
 */
function aggregateTurnFiles(
  turn: ChatEventRecord[],
  nested?: ReadonlyMap<string, ChatEventRecord[]>,
): TurnFileEdit[] {
  const byPath = new Map<string, TurnFileEdit>();
  const scope = nested
    ? [
        ...turn,
        ...turn.flatMap((e) =>
          isSubagentLaunch(e) && e.externalToolCallId
            ? collectNestedEvents(e.externalToolCallId, nested)
            : [],
        ),
      ]
    : turn;
  for (const e of scope) {
    if (e.source !== 'tool_call') continue;
    const path = fileTargetPath(e.toolName, e.toolInput);
    if (!path) continue;
    const diff = computeEditDiff(e.toolName, e.toolInput);
    if (!diff) continue; // reads/other → no edit, skip
    const cur = byPath.get(path) ?? { path, additions: 0, deletions: 0 };
    cur.additions += diff.additions;
    cur.deletions += diff.deletions;
    byPath.set(path, cur);
  }
  return [...byPath.values()];
}

/**
 * Rows that fold into a collapsed activity group — the turn's plumbing.
 *
 * Thinking, tool calls and tool results are always plumbing. Assistant
 * messages are the exception: a *primary* agent message is something the model
 * wrote for the user to read, so it stays visible. Only a *nested* agent
 * message (a subagent narrating to its caller — `externalParentToolCallId`
 * set) folds, because promoting subagent chatter is what made the visible
 * answer churn. Modern harnesses interleave several user-facing messages
 * through a single turn (message, tool calls, message, ...), so keying the
 * fold on "is this the turn's last message" would hide every message but the
 * last. Keying it on "is this the primary agent" keeps them all.
 */
function isCollapsible(event: ChatEventRecord): boolean {
  switch (event.source) {
    case 'thinking':
    case 'tool_call':
    case 'tool_result':
      return true;
    case 'agent':
      return isSubagentEvent(event);
    default:
      return false;
  }
}

function countGroup(events: ChatEventRecord[]): GroupCounts {
  const counts: GroupCounts = { toolCalls: 0, thinking: 0, messages: 0, subagents: 0, results: 0 };
  for (const e of events) {
    switch (e.source) {
      case 'thinking':
        counts.thinking++;
        break;
      case 'tool_call':
        if (isPlumbingTool(e.toolName)) break; // PTY plumbing — uncounted
        if (isSubagentTool(e.toolName)) counts.subagents++;
        else counts.toolCalls++;
        break;
      case 'tool_result':
        counts.results++;
        break;
      case 'agent':
        counts.messages++;
        break;
    }
  }
  return counts;
}

/** Human summary, e.g. "6 tool calls · 4 thinking · 2 subagents". */
export function summarizeCounts(c: GroupCounts): string {
  const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const parts: string[] = [];
  if (c.toolCalls) parts.push(plural(c.toolCalls, 'tool call'));
  if (c.subagents) parts.push(plural(c.subagents, 'subagent'));
  if (c.thinking) parts.push(plural(c.thinking, 'thinking block'));
  if (c.messages) parts.push(plural(c.messages, 'message'));
  if (!parts.length && c.results) parts.push(plural(c.results, 'result'));
  return parts.join(' · ') || 'activity';
}

/** The contiguous runs of non-user events, each with the index of its first event. */
function turnsOf(events: ChatEventRecord[]): { start: number; events: ChatEventRecord[] }[] {
  const turns: { start: number; events: ChatEventRecord[] }[] = [];
  let i = 0;
  while (i < events.length) {
    if (events[i].source === 'user') { i++; continue; }
    let j = i;
    while (j < events.length && events[j].source !== 'user') j++;
    turns.push({ start: i, events: events.slice(i, j) });
    i = j;
  }
  return turns;
}

function handoffRaw(event: ChatEventRecord): { resultId?: unknown; supersedesId?: unknown } | null {
  return event.source === 'work_result' && event.raw && typeof event.raw === 'object' && !Array.isArray(event.raw)
    ? event.raw as { resultId?: unknown; supersedesId?: unknown }
    : null;
}

/** A message the agent wrote for the person: not a subagent's, not a between-tools progress note. */
function isAnswer(event: ChatEventRecord): boolean {
  return event.source === 'agent' && !isSubagentEvent(event) && !isProgressNote(event);
}

/**
 * A handoff is the answer to its turn, so it renders at the end of the turn,
 * after the final message, whether the turn is live or done. An agent saves it
 * before writing that message, and keeping it in place put the card above
 * text that then streamed in below it.
 */
export function placeHandoffsLast(events: ChatEventRecord[]): ChatEventRecord[] {
  if (!events.some((event) => event.source === 'work_result')) return events;
  const out: ChatEventRecord[] = [];
  let handoffs: ChatEventRecord[] = [];
  for (const event of events) {
    if (event.source === 'user') { out.push(...handoffs, event); handoffs = []; continue; }
    if (event.source === 'work_result') handoffs.push(event);
    else out.push(event);
  }
  out.push(...handoffs);
  return out;
}

/** How a handoff card shows in the chat. */
export interface HandoffPlacement {
  /** A later handoff in this chat replaces it, so it folds to a line. */
  replaced: boolean;
  /** Nothing the person said has come after it, and its turn is done, so its next step is still the next step. */
  actionable: boolean;
  /** Its turn has a final message, which already says the summary, so the card leaves the body to Details. */
  summarized: boolean;
}

/** Placement for each handoff event, keyed by event id. `events` in render order. */
export function handoffPlacements(events: ChatEventRecord[], isRunning: boolean): Map<string, HandoffPlacement> {
  const placements = new Map<string, HandoffPlacement>();
  if (!events.some((event) => event.source === 'work_result')) return placements;
  const replacedIds = new Set<string>();
  for (const event of events) {
    const supersedesId = handoffRaw(event)?.supersedesId;
    if (typeof supersedesId === 'string') replacedIds.add(supersedesId);
  }
  const turns = turnsOf(events);
  turns.forEach((turn, index) => {
    const live = isRunning && index === turns.length - 1 && turn.start + turn.events.length === events.length;
    const followedByPerson = turn.start + turn.events.length < events.length;
    const summarized = turn.events.some(isAnswer);
    for (const event of turn.events) {
      const resultId = handoffRaw(event)?.resultId;
      if (event.source !== 'work_result') continue;
      placements.set(event.id, {
        replaced: typeof resultId === 'string' && replacedIds.has(resultId),
        actionable: !live && !followedByPerson,
        summarized,
      });
    }
  });
  return placements;
}

/**
 * The message under which to offer "Prepare handoff": the final answer of the
 * chat's last turn, once it's done, when that turn did work (it called tools)
 * and saved no handoff. One place in the chat at most, so it never sits under
 * every message.
 */
export function handoffOfferEventId(events: ChatEventRecord[], isRunning: boolean): string | null {
  if (isRunning) return null;
  const turns = turnsOf(events);
  const last = turns.at(-1);
  if (!last || last.start + last.events.length !== events.length) return null;
  if (last.events.some((event) => event.source === 'work_result')) return null;
  if (!last.events.some((event) => event.source === 'tool_call')) return null;
  const answer = last.events.findLast(isAnswer);
  return answer?.content?.trim() ? answer.id : null;
}

/**
 * Build the render list. In `full` density every event is its own node.
 * In `condensed`, completed turns collapse per the model above. Handoffs move
 * to the end of their turn in both.
 */
export function buildTranscriptNodes(
  events: ChatEventRecord[],
  opts: {
    isRunning: boolean;
    density: TranscriptDensity;
    /**
     * Subagent transcripts keyed by launching tool call. Only used for
     * turn-level aggregates — the nested events themselves render inside
     * their launch row, not here.
     */
    nestedByParentCallId?: ReadonlyMap<string, ChatEventRecord[]>;
  },
): TranscriptNode[] {
  events = placeHandoffsLast(events);
  if (opts.density === 'full') {
    return events.map((event) => ({ kind: 'event', event }));
  }

  const nodes: TranscriptNode[] = [];
  let i = 0;
  while (i < events.length) {
    const e = events[i];
    if (e.source === 'user') {
      nodes.push({ kind: 'event', event: e });
      i++;
      continue;
    }
    // Gather a turn = contiguous run of non-user events.
    let j = i;
    while (j < events.length && events[j].source !== 'user') j++;
    const turn = events.slice(i, j);
    const isLastTurn = j >= events.length;

    if (isLastTurn && opts.isRunning) {
      // Live turn — render inline, don't collapse yet.
      for (const ev of turn) nodes.push({ kind: 'event', event: ev });
      i = j;
      continue;
    }

    appendCollapsedTurn(nodes, turn, opts.nestedByParentCallId);
    i = j;
  }
  return nodes;
}

function appendCollapsedTurn(
  nodes: TranscriptNode[],
  turn: ChatEventRecord[],
  nested?: ReadonlyMap<string, ChatEventRecord[]>,
): void {
  // Files written/edited this turn — rendered as a footer after the reply.
  const files = aggregateTurnFiles(turn, nested);
  const appendFilesFooter = () => {
    if (files.length) nodes.push({ kind: 'files', id: `files:${turn[0]?.id ?? ''}`, files });
  };

  // Fold each *contiguous run* of plumbing into its own group and leave every
  // visible row (user, primary agent message, actionable rows) inline in
  // place. One group per run — not one per turn — so that when a turn
  // interleaves messages and work ("message → tools → message → tools"), each
  // message stays anchored above the work it introduced instead of the whole
  // turn's tools piling into a single blob out of order.
  let k = 0;
  while (k < turn.length) {
    const ev = turn[k];
    if (!isCollapsible(ev)) {
      nodes.push({ kind: 'event', event: ev });
      k++;
      continue;
    }
    let m = k;
    while (m < turn.length && isCollapsible(turn[m])) m++;
    const groupEvents = turn.slice(k, m);
    nodes.push({
      kind: 'group',
      id: groupEvents[0].id,
      events: groupEvents,
      counts: countGroup(groupEvents),
      startedAt: groupEvents[0].createdAt,
      endedAt: groupEvents[groupEvents.length - 1].createdAt,
    });
    k = m;
  }
  appendFilesFooter();
}

/** Compact elapsed label for a group span, e.g. "7.4s", "2m 14s", "1h 5m". */
export function formatSpan(startISO: string, endISO: string): string | null {
  const a = Date.parse(startISO);
  const b = Date.parse(endISO);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return formatSpanSeconds((b - a) / 1000);
}
