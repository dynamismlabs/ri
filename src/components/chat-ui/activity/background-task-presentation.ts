import { isSubagentTaskType, type BackgroundTaskStatus } from '@/lib/executor/background-task-event';

export type BackgroundTaskOutcomeTone = 'success' | 'failure' | 'stopped' | 'neutral';

/** User-facing terminal meaning for one persisted background-task outcome. */
export function backgroundTaskOutcomePresentation(
  status: BackgroundTaskStatus | null | undefined,
): { label: 'finished' | 'failed' | 'stopped'; tone: BackgroundTaskOutcomeTone } {
  if (status === 'failed') return { label: 'failed', tone: 'failure' };
  if (status === 'stopped' || status === 'killed') {
    return { label: 'stopped', tone: 'stopped' };
  }
  if (status === 'completed') return { label: 'finished', tone: 'success' };
  return { label: 'finished', tone: 'neutral' };
}

type TaskLike = { taskType?: string | null; description?: string | null; status?: BackgroundTaskStatus | null };

function isCommand(taskType: string | null | undefined): boolean {
  return taskType === 'process' || taskType === 'local_bash';
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * What the strip above the message box says about work still going. A
 * subagent is "working": it reports back, and the agent picks up from its
 * report. A command is "running": it may be a test suite that ends or a dev
 * server that runs until stopped.
 */
export function runningWorkLabel(running: readonly TaskLike[]): { text: string; state: 'working' | 'running' | null } {
  if (running.length === 1) {
    const [task] = running;
    const subagent = isSubagentTaskType(task.taskType);
    return {
      text: task.description ?? (subagent ? '1 subagent' : '1 background task'),
      state: subagent ? 'working' : 'running',
    };
  }
  const subagents = running.filter((t) => isSubagentTaskType(t.taskType)).length;
  const others = running.filter((t) => !isSubagentTaskType(t.taskType));
  const parts: string[] = [];
  if (subagents) parts.push(`${plural(subagents, 'subagent')} working`);
  if (others.length) {
    const noun = others.every((t) => isCommand(t.taskType)) ? 'command' : 'background task';
    parts.push(`${plural(others.length, noun)} running`);
  }
  return { text: parts.join(' · '), state: null };
}

/**
 * The strip's closing words. While a subagent runs and the agent hasn't said
 * it needs you, "you'll hear back": the agent is woken when the subagent
 * finishes, and that turn pings you (lib/sessions/continuing.ts, the same
 * rule that shows the chat as Working in the list). Otherwise what a lone
 * task is doing, and nothing for a mix.
 */
export function runningWorkState(running: readonly TaskLike[], needsYou: boolean): string | null {
  if (!needsYou && running.some((t) => isSubagentTaskType(t.taskType))) return 'you’ll hear back';
  return runningWorkLabel(running).state;
}

/** "Finished 15", and how many of those failed. */
export function finishedSummary(finished: readonly TaskLike[]): { count: number; failed: number } {
  return { count: finished.length, failed: finished.filter((t) => t.status === 'failed').length };
}
