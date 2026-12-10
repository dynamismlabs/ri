import type { BackgroundTask } from '@/hooks/use-background-tasks';
import { planIsOpen, type PlanSnapshot, type PlanStep } from '@/lib/executions/plan';

export interface PlanBoxModel {
  /**
   * The first line: whether you need to do anything, and whether the agent
   * carries on by itself. Null while it works, and when it said neither.
   */
  answer: string | null;
  /** The plan's steps, while it has any left to do. Empty once it's finished. */
  steps: PlanStep[];
  /** Running subagents the agent started, oldest first. */
  subagents: BackgroundTask[];
  /** Commands the agent left running (a dev server). Its foreground commands are steps of the turn, not these. */
  commands: BackgroundTask[];
  /** The agent itself is working, so its step is under way rather than where it left off. */
  working: boolean;
}

/** In the order they started, so a row stays put while its task reports. */
function oldestFirst(tasks: readonly BackgroundTask[]): BackgroundTask[] {
  const key = (task: BackgroundTask) => `${task.startedAt ?? ''} ${task.taskId}`;
  return [...tasks].sort((a, b) => (key(a) < key(b) ? -1 : 1));
}

/**
 * The agent started this command to wait for something ("Wait about 9 minutes,
 * then check staging") and carries on when it ends. It names its own commands,
 * so its word is the only sign: a dev server left on looks the same otherwise.
 */
function isWait(task: BackgroundTask): boolean {
  return /^wait(ing)?\b/i.test(task.description ?? '');
}

/**
 * What the box at the end of the chat shows, or null for nothing.
 *
 * It shows while work is in flight: a plan with a step left, a subagent, or a
 * command left running. A plan alone doesn't keep it up once the agent says it
 * needs nothing: agents forget to check off a last step, and a finished chat
 * must not look stuck.
 */
export function planBoxModel(input: {
  plan: PlanSnapshot | null;
  /** Running subagents the agent started itself (useLiveBackgroundTasks). */
  subagents: readonly BackgroundTask[];
  commands: readonly BackgroundTask[];
  isRunning: boolean;
  /**
   * What the agent said about its last turn: `needs_you` true or false, or
   * null when it said nothing (a main chat, a harness without the status
   * tool, or a status cleared by a new message).
   */
  needsYou: boolean | null;
  /** A question or approval is waiting in the chat, from the agent or one of its subagents. */
  pendingInput: boolean;
}): PlanBoxModel | null {
  const { plan, isRunning, pendingInput } = input;
  const steps = plan && planIsOpen(plan) ? plan.steps : [];
  const subagents = oldestFirst(input.subagents);
  const commands = oldestFirst(input.commands);
  const working = isRunning && !pendingInput;
  // The status line can arrive just before the reply it belongs to ends.
  const needsYou = pendingInput || (!isRunning && input.needsYou === true);
  // A promise, so it takes the agent's own word: silence never earns it
  // (docs/chat-sessions.md, "Pings at the end of a turn").
  const nothingNeeded = !working && !needsYou && input.needsYou === false;

  if (subagents.length === 0 && commands.length === 0 && (steps.length === 0 || nothingNeeded)) return null;

  const waits = commands.filter(isWait);
  const next = subagents.length > 0
    ? `The agent continues when its ${subagents.length === 1 ? 'subagent finishes' : 'subagents finish'}.`
    : waits.length > 0
      ? `The agent continues when its ${waits.length === 1 ? 'wait is' : 'waits are'} over.`
      : null;
  const answer = working
    ? null
    : needsYou
      ? 'Waiting on you.'
      : [nothingNeeded ? 'No reply needed.' : null, next].filter(Boolean).join(' ') || null;

  return { answer, steps, subagents, commands, working };
}
