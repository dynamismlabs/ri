import { describe, expect, it } from 'vitest';
import type { BackgroundTask } from '@/hooks/use-background-tasks';
import type { PlanSnapshot } from '@/lib/executions/plan';
import { planBoxModel } from './plan-box-model';

const titles = ['Find it', 'Fix it', 'Review the fix', 'Hand it over'];
const snapshot = (at: string, under: number): PlanSnapshot => ({
  at,
  explanation: null,
  steps: titles.map((title, i) => ({ id: String(i + 1), title, activeTitle: null, status: i < under ? 'completed' : i === under ? 'in_progress' : 'pending' })),
});
const task = (taskId: string, startedAt: string, taskType = 'subagent'): BackgroundTask =>
  ({ taskId, taskType, description: taskId, startedAt, updatedAt: startedAt, status: 'running', isActive: true });

const noPlan = { current: null, history: [] };

describe('planBoxModel', () => {
  it('shows nothing when no work is in flight', () => {
    expect(planBoxModel({ plan: noPlan, subagents: [], commands: [], isRunning: false, needsYou: false, pendingInput: false })).toBeNull();
    const finished = snapshot('t', 4);
    expect(planBoxModel({ plan: { current: finished, history: [finished] }, subagents: [], commands: [], isRunning: false, needsYou: false, pendingInput: false })).toBeNull();
  });

  it('puts each subagent under the step it was started for, and says no reply is needed', () => {
    const history = [snapshot('2026-12-08T10:00:00Z', 1), snapshot('2026-12-08T10:04:00Z', 2)];
    const model = planBoxModel({
      plan: { current: history[1]!, history },
      subagents: [task('bugs', '2026-12-08T10:05:00Z'), task('spec', '2026-12-08T10:05:30Z')],
      commands: [task('preview', '2026-12-08T10:03:00Z', 'process')],
      isRunning: false,
      needsYou: false, pendingInput: false,
    })!;
    expect(model.steps.map((s) => [s.step.title, s.subagents.map((t) => t.taskId)])).toEqual([
      ['Find it', []], ['Fix it', []], ['Review the fix', ['bugs', 'spec']], ['Hand it over', []],
    ]);
    expect(model.subagents).toEqual([]);
    expect(model.heading).toBeNull();
    expect(model.note).toBe('No reply needed. The agent continues when they finish.');
    expect(model.commands.map((t) => t.taskId)).toEqual(['preview']);
  });

  it('keeps subagents in the order they started, however recently each reported', () => {
    const model = planBoxModel({
      plan: noPlan,
      subagents: [{ ...task('late', '2026-12-08T10:06:00Z'), updatedAt: '2026-12-08T10:09:00Z' }, task('early', '2026-12-08T10:05:00Z')],
      commands: [], isRunning: false, needsYou: false, pendingInput: false,
    })!;
    expect(model.subagents.map((t) => t.taskId)).toEqual(['early', 'late']);
  });

  it('lists subagents under a heading when there is no plan', () => {
    const waiting = planBoxModel({ plan: noPlan, subagents: [task('review', 't')], commands: [], isRunning: false, needsYou: false, pendingInput: false })!;
    expect(waiting.heading).toBe('Waiting on 1 subagent');
    expect(waiting.note).toBe('No reply needed. The agent continues when it finishes.');
    const working = planBoxModel({ plan: noPlan, subagents: [task('a', 't'), task('b', 't')], commands: [], isRunning: true, needsYou: false, pendingInput: false })!;
    expect(working.heading).toBe('2 subagents working');
    expect(working.note).toBeNull();
  });

  it('never says no reply is needed when the agent asked you something', () => {
    const model = planBoxModel({ plan: noPlan, subagents: [task('review', 't')], commands: [], isRunning: false, needsYou: true, pendingInput: false })!;
    expect(model.note).toBeNull();
    expect(model.heading).toBe('1 subagent working');
  });

  it('only says no reply is needed on the agent\'s word, never beside a question or approval', () => {
    const base = { plan: noPlan, subagents: [task('review', 't')], commands: [], isRunning: false };
    // Said nothing (a main chat, or a harness without a status line): Waiting, but no promise.
    const silent = planBoxModel({ ...base, needsYou: null, pendingInput: false })!;
    expect(silent.heading).toBe('Waiting on 1 subagent');
    expect(silent.note).toBeNull();
    // A subagent's approval waits in the chat after the turn ended.
    const approval = planBoxModel({ ...base, needsYou: false, pendingInput: true })!;
    expect(approval.note).toBeNull();
    expect(approval.heading).toBe('1 subagent working');
  });

  it('shows a command left running on its own, with no note', () => {
    const model = planBoxModel({ plan: noPlan, subagents: [], commands: [task('preview', 't', 'process')], isRunning: false, needsYou: false, pendingInput: false })!;
    expect(model).toMatchObject({ steps: [], subagents: [], heading: null, note: null });
    expect(model.commands).toHaveLength(1);
  });

  it('shows an open plan with nothing running, and hides a finished one', () => {
    const open = snapshot('t', 2);
    expect(planBoxModel({ plan: { current: open, history: [open] }, subagents: [], commands: [], isRunning: true, needsYou: false, pendingInput: false })?.steps).toHaveLength(4);
  });
});
