import { describe, expect, it } from 'vitest';
import type { BackgroundTask } from '@/hooks/use-background-tasks';
import type { PlanSnapshot } from '@/lib/executions/plan';
import { planBoxModel } from './plan-box-model';

const titles = ['Find it', 'Fix it', 'Review the fix', 'Hand it over'];
/** A plan with the step at `under` under way. */
const plan = (under: number): PlanSnapshot => ({
  at: '2026-12-08T10:00:00Z',
  explanation: null,
  steps: titles.map((title, i) => ({ id: String(i + 1), title, activeTitle: null, status: i < under ? 'completed' : i === under ? 'in_progress' : 'pending' })),
});
const task = (taskId: string, startedAt = '2026-12-08T10:05:00Z', fields: Partial<BackgroundTask> = {}): BackgroundTask =>
  ({ taskId, taskType: 'subagent', description: taskId, startedAt, updatedAt: startedAt, status: 'running', isActive: true, ...fields });
const command = (description: string) => task(description, undefined, { taskType: 'process' });

type Input = Parameters<typeof planBoxModel>[0];
/** A chat whose turn is over and whose agent said it needs nothing. */
const done = { at: '2026-12-08T10:05:00Z', needsYou: false };
const box = (over: Partial<Input>) => planBoxModel({ plan: null, subagents: [], commands: [], isRunning: false, status: done, lastOutcomeAt: done.at, pendingInput: false, ...over });

describe('whether the box shows', () => {
  it('needs work in flight', () => {
    expect(box({})).toBeNull();
    expect(box({ plan: plan(4) })).toBeNull();
    expect(box({ plan: plan(2), isRunning: true, status: null })?.steps).toHaveLength(4);
    expect(box({ subagents: [task('a')] })).not.toBeNull();
    expect(box({ commands: [command('Preview server')] })).not.toBeNull();
  });

  it('goes away when the agent says it is done, even with a step it forgot to check off', () => {
    expect(box({ plan: plan(3) })).toBeNull();
    expect(box({ plan: plan(3), status: null })).toBeNull();
    expect(box({ plan: plan(3), commands: [command('Preview server')] })?.steps).toEqual([]);
  });

  it('keeps an unfinished plan for a clarification, approval, or subagent', () => {
    expect(box({ plan: plan(2), status: { ...done, needsYou: true } })?.steps).toHaveLength(4);
    expect(box({ plan: plan(2), pendingInput: true })?.steps).toHaveLength(4);
    expect(box({ plan: plan(2), subagents: [task('a')] })?.steps).toHaveLength(4);
  });

  it('drops a finished plan from a box that stays up for other work', () => {
    expect(box({ plan: plan(4), commands: [command('Preview server')] })?.steps).toEqual([]);
  });
});

it('keeps the steps until a turn really ends, even if its status arrives early', () => {
  expect(box({ plan: plan(2), isRunning: true })?.steps).toHaveLength(4);
});

it('ignores a previous turn’s status when the agent resumes on its own', () => {
  const newer = { ...plan(2), at: '2026-12-08T10:10:00Z' };
  for (const needsYou of [true, false]) {
    const status = { ...done, needsYou };
    expect(box({ plan: newer, status, isRunning: true })?.steps).toHaveLength(4);
    expect(box({ plan: newer, status, pendingInput: true })?.steps).toHaveLength(4);
    expect(box({ plan: newer, status })?.steps).toHaveLength(4);
    expect(box({ plan: newer, status, lastOutcomeAt: '2026-12-08T10:11:00Z' })).toBeNull();
  }
});

it('treats a background wait like any other command regardless of wording', () => {
  for (const name of ['Wait for CI', 'Waiting until tomorrow', 'Preview server', 'Comprobar el despliegue']) {
    const task = command(name);
    expect(box({ commands: [task] })).toEqual({ steps: [], commands: [task], subagents: [] });
  }
});

describe('the sections', () => {
  it('keeps the plan, the subagents and the commands apart', () => {
    const model = box({ plan: plan(2), subagents: [task('bugs'), task('spec')], commands: [command('Preview server')] })!;
    expect(model.steps.map((step) => step.title)).toEqual(titles);
    expect(model.subagents.map((t) => t.taskId)).toEqual(['bugs', 'spec']);
    expect(model.commands.map((t) => t.taskId)).toEqual(['Preview server']);
  });

  it('lists work in the order it started, however recently each reported', () => {
    const late = task('late', '2026-12-08T10:06:00Z', { updatedAt: '2026-12-08T10:09:00Z' });
    const early = task('early', '2026-12-08T10:05:00Z');
    expect(box({ subagents: [late, early] })?.subagents.map((t) => t.taskId)).toEqual(['early', 'late']);
    expect(box({ commands: [late, early] })?.commands.map((t) => t.taskId)).toEqual(['early', 'late']);
  });
});
