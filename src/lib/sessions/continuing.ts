/**
 * A chat that is still working after its turn ended (docs/chat-sessions.md,
 * "Pings at the end of a turn").
 *
 * When a subagent the agent started is still running, the agent is woken once
 * it finishes, and that turn reports. So a chat whose agent left a subagent
 * going and didn't say it needs you is working, not waiting on you, and the
 * list says so. A command left running doesn't count: a dev server or a watch
 * can run for hours, and the agent isn't waiting on it.
 */
import { getChatSession, listBackgroundTaskEvents } from '@/lib/db/queries';
import { decodeBackgroundTaskEvent, isSubagentTaskType } from '@/lib/executor/background-task-event';
import { listBackgroundTaskIds, listBackgroundTaskSessions } from '@/lib/executor/live-state';
import type { ChatTurnStatus } from './turn-status';

/** A subagent this chat started is running now, here or on a connected device. */
export function subagentsRunning(chatSessionId: string): boolean {
  const ids = listBackgroundTaskIds(chatSessionId);
  if (ids.length === 0) return false;
  return listBackgroundTaskEvents(chatSessionId, ids).some((event) => {
    const task = decodeBackgroundTaskEvent(event.raw);
    return task !== null && isSubagentTaskType(task.taskType);
  });
}

/** Working with no turn running: a subagent is still going, and the agent didn't end its turn needing you. */
export function continuesOnItsOwn(chat: { id: string; turnStatus: ChatTurnStatus | null }): boolean {
  return !chat.turnStatus?.needsYou && subagentsRunning(chat.id);
}

/**
 * Of the chats with something left running, the ones still working on their
 * own. A chat already running a turn is working anyway, so it's left out.
 */
export function listContinuingSessions(running: ReadonlySet<string>, candidates: readonly string[] = listBackgroundTaskSessions()): string[] {
  return candidates.filter((id) => {
    if (running.has(id)) return false;
    const chat = getChatSession(id);
    return chat ? continuesOnItsOwn(chat) : false;
  });
}
