import type { BackgroundTask } from '@/hooks/use-background-tasks';
import { planIsOpen, stepForWork, type PlanSnapshot, type PlanStep } from '@/lib/executions/plan';

export interface PlanBoxStep {
  step: PlanStep;
  /** Subagents working for this step: started while it was the one under way. */
  subagents: BackgroundTask[];
}

export interface PlanBoxModel {
  /** The plan's steps, while it has any left to do. Empty once it's finished. */
  steps: PlanBoxStep[];
  /** Subagents no step claims: no plan, a finished plan, or none under way when they started. */
  subagents: BackgroundTask[];
  /** Commands the agent left running (a dev server). Its foreground commands are steps, not these. */
  commands: BackgroundTask[];
  /** Above unclaimed subagents: "Waiting on 2 subagents" once the turn ended, "2 subagents working" during it. */
  heading: string | null;
  /**
   * Says no reply is needed, only when that's true: the turn ended, a subagent
   * runs, the agent said its turn needs nothing, and no question or approval
   * is waiting.
   */
  note: string | null;
}

function count(n: number, one: string): string {
  return `${n} ${n === 1 ? one : `${one}s`}`;
}

/**
 * What the box at the end of the chat shows, or null for nothing.
 *
 * One rule decides whether it shows: work is in flight. That is a plan with a
 * step still to do or under way, a subagent the agent started, or a command
 * it left running. A finished plan with nothing running is done, and the
 * agent's own reply says so.
 */
export function planBoxModel(input: {
  plan: { current: PlanSnapshot | null; history: readonly PlanSnapshot[] };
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
  const needsYou = input.needsYou === true || pendingInput;
  const open = planIsOpen(plan.current);
  if (!open && input.subagents.length === 0 && input.commands.length === 0) return null;

  const steps: PlanBoxStep[] = open ? plan.current!.steps.map((step) => ({ step, subagents: [] })) : [];
  const loose: BackgroundTask[] = [];
  // In the order they started, so a row stays put while its subagent reports.
  const started = [...input.subagents].sort((a, b) =>
    (a.startedAt ?? '') < (b.startedAt ?? '') ? -1 : (a.startedAt ?? '') > (b.startedAt ?? '') ? 1 : a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0);
  for (const task of started) {
    const stepId = open ? stepForWork(plan.history, task.startedAt, plan.current) : null;
    const home = stepId ? steps.find((entry) => entry.step.id === stepId) : undefined;
    if (home) home.subagents.push(task);
    else loose.push(task);
  }

  const waiting = !isRunning && input.subagents.length > 0 && !needsYou;
  // Saying no reply is needed is a promise, so it takes the agent's own word
  // for it: silence never does (docs/chat-sessions.md, "Pings at the end of a turn").
  const nothingNeeded = waiting && input.needsYou === false;
  return {
    steps,
    subagents: loose,
    commands: [...input.commands],
    heading: loose.length === 0
      ? null
      : waiting ? `Waiting on ${count(loose.length, 'subagent')}` : `${count(loose.length, 'subagent')} working`,
    note: nothingNeeded
      ? `No reply needed. The agent continues when ${input.subagents.length === 1 ? 'it finishes' : 'they finish'}.`
      : null,
  };
}
