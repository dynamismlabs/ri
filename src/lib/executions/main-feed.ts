import type { ChatEventRecord } from '@/lib/api/dto/records';
import { decodeBackgroundTaskEvent, isSubagentTaskType } from '@/lib/executor/background-task-event';

import { isSubagentLaunch } from './subagent';

/**
 * The main feed is the main agent: what it said and what it did. Work it
 * handed off reports elsewhere.
 *
 *   - A command it left running in the background (a test suite, a dev
 *     server) finishes on the row that started it and in the background
 *     list, never as a row of its own. A run of "Background task finished"
 *     rows reads as news when it is only bookkeeping.
 *   - A subagent's steps render inside the subagent. When the row that
 *     launched it sits further back than the loaded page, the transcript
 *     fetches that row (`missingLaunchIds`), so the steps never spill into
 *     the feed as if the main agent were doing them.
 *   - A subagent's report shows in the feed only when it is news to the main
 *     agent: a subagent it started in the background, or one whose launch
 *     Ri can't see. A subagent it waited for already answered on its launch
 *     row, and a subagent's own subagent reports to that subagent.
 *
 * The rules that decide when a chat turns unread (`isOutcomeEvent` in
 * queries.ts) follow the same line: a finished command or a nested subagent's
 * report never does, so a chat never turns unread for something the feed
 * doesn't show.
 */

type FeedEvent = Pick<
  ChatEventRecord,
  'source' | 'raw' | 'toolName' | 'toolInput' | 'externalToolCallId' | 'externalParentToolCallId'
>;

/** A launch the agent didn't wait for: Claude's `run_in_background`. */
export function ranInBackground(launch: Pick<ChatEventRecord, 'toolInput'>): boolean {
  const input = launch.toolInput;
  return !!input && typeof input === 'object' && (input as { run_in_background?: unknown }).run_in_background === true;
}

/**
 * Drop finished-command rows and give each subagent report the place it
 * belongs: a report nested in a subagent gets that subagent's launch as its
 * parent, so `partitionSubagentEvents` draws it inside. Everything else is
 * returned unchanged, in order.
 */
export function placeBackgroundReports<T extends FeedEvent>(events: readonly T[]): T[] {
  if (!events.some((e) => e.source === 'background_task')) return events as T[];
  const calls = new Map<string, T>();
  for (const e of events) {
    if (e.source === 'tool_call' && e.externalToolCallId) calls.set(e.externalToolCallId, e);
  }
  const out: T[] = [];
  for (const event of events) {
    if (event.source !== 'background_task') {
      out.push(event);
      continue;
    }
    const task = decodeBackgroundTaskEvent(event.raw);
    // Commands, and tasks no harness named: the launch row and the
    // background list carry them.
    if (!task || !isSubagentTaskType(task.taskType)) continue;
    const launch = task.toolUseId ? calls.get(task.toolUseId) : undefined;
    if (!launch?.externalToolCallId) {
      out.push(event);
      continue;
    }
    const parentId = launch.externalParentToolCallId;
    const parent = parentId && parentId !== launch.externalToolCallId ? calls.get(parentId) : undefined;
    if (parent && isSubagentLaunch(parent)) {
      out.push({ ...event, externalParentToolCallId: parentId });
    } else if (!ranInBackground(launch)) {
      // It ran in the foreground: its answer is the launch row's result, so
      // the report closes the subagent's own transcript.
      out.push({ ...event, externalParentToolCallId: launch.externalToolCallId });
    } else {
      out.push(event);
    }
  }
  return out;
}

/**
 * Tool call ids the loaded events point at but don't hold: the parents of
 * nested steps, and the launches of subagents that reported. Most recent
 * first, at most `limit`, so a lookup covers what the reader is looking at.
 */
export function missingLaunchIds(
  events: readonly Pick<ChatEventRecord, 'source' | 'raw' | 'externalToolCallId' | 'externalParentToolCallId'>[],
  limit = 50,
): string[] {
  const present = new Set<string>();
  for (const e of events) {
    if (e.source === 'tool_call' && e.externalToolCallId) present.add(e.externalToolCallId);
  }
  const wanted: string[] = [];
  const seen = new Set<string>();
  const want = (id: string | null | undefined) => {
    if (!id || present.has(id) || seen.has(id)) return;
    seen.add(id);
    wanted.push(id);
  };
  for (let i = events.length - 1; i >= 0 && wanted.length < limit; i--) {
    const e = events[i];
    if (e.externalParentToolCallId && e.externalParentToolCallId !== e.externalToolCallId) {
      want(e.externalParentToolCallId);
    }
    if (e.source === 'background_task') {
      const task = decodeBackgroundTaskEvent(e.raw);
      if (task && isSubagentTaskType(task.taskType)) want(task.toolUseId);
    }
  }
  return wanted.sort();
}

/**
 * Of the rows a lookup returned, the ones the feed needs: subagent launches
 * and their results. A shell command's row would only add a stray row at the
 * top of the page.
 */
export function launchRowsToShow<
  T extends Pick<ChatEventRecord, 'id' | 'source' | 'toolName' | 'externalToolCallId' | 'externalParentToolCallId'>,
>(
  fetched: readonly T[],
  loadedIds: ReadonlySet<string>,
): T[] {
  const launchIds = new Set<string>();
  for (const e of fetched) {
    if (isSubagentLaunch(e) && e.externalToolCallId) launchIds.add(e.externalToolCallId);
  }
  return fetched.filter(
    (e) => !loadedIds.has(e.id) && !!e.externalToolCallId && launchIds.has(e.externalToolCallId),
  );
}
