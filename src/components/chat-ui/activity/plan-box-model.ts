import type { BackgroundTask } from '@/hooks/use-background-tasks';
import { planIsOpen, type PlanSnapshot, type PlanStep } from '@/lib/executions/plan';

export interface PlanBoxModel {
  /** The plan's steps, while it has any left to do. Empty once it's finished. */
  steps: PlanStep[];
  /** Running subagents the agent started, oldest first. */
  subagents: BackgroundTask[];
  /** Commands the agent left running (a dev server). Its foreground commands are steps of the turn, not these. */
  commands: BackgroundTask[];
}

/** In the order they started, so a row stays put while its task reports. */
function oldestFirst(tasks: readonly BackgroundTask[]): BackgroundTask[] {
  const key = (task: BackgroundTask) => `${task.startedAt ?? ''} ${task.taskId}`;
  return [...tasks].sort((a, b) => (key(a) < key(b) ? -1 : 1));
}

/** Only the agent's checklist and live tasks belong here. A command name
 * says nothing about whether or when the chat will resume. */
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
  // A finished chat shouldn't look stuck if the agent missed a checkmark.
  // Its status can arrive just before the turn ends or while a question waits.
  const finished = !isRunning && !pendingInput && input.needsYou === false;
  if (!subagents.length && !commands.length && (!steps.length || finished)) return null;

  return { steps, subagents, commands };
}
