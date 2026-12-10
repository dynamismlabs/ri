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
const box = (over: Partial<Input>) => planBoxModel({ plan: null, subagents: [], commands: [], isRunning: false, needsYou: false, pendingInput: false, ...over });

describe('whether the box shows', () => {
  it('needs work in flight', () => {
    expect(box({})).toBeNull();
    expect(box({ plan: plan(4) })).toBeNull();
    expect(box({ plan: plan(2), isRunning: true, needsYou: null })?.steps).toHaveLength(4);
    expect(box({ subagents: [task('a')] })).not.toBeNull();
    expect(box({ commands: [command('Preview server')] })).not.toBeNull();
  });

  it('goes away when the agent says it is done, even with a step it forgot to check off', () => {
    expect(box({ plan: plan(3), needsYou: false })).toBeNull();
  });

  it('keeps an unfinished plan when the agent said nothing, asked you something, or still has work going', () => {
    expect(box({ plan: plan(2), needsYou: null })?.steps).toHaveLength(4);
    expect(box({ plan: plan(2), needsYou: true })?.steps).toHaveLength(4);
    expect(box({ plan: plan(2), needsYou: false, pendingInput: true })?.steps).toHaveLength(4);
    expect(box({ plan: plan(2), subagents: [task('a')] })?.steps).toHaveLength(4);
  });

  it('drops a finished plan from a box that stays up for other work', () => {
    expect(box({ plan: plan(4), commands: [command('Preview server')] })?.steps).toEqual([]);
  });
});

describe('the first line', () => {
  it('says nothing while the agent works', () => {
    expect(box({ plan: plan(1), subagents: [task('a')], isRunning: true, needsYou: null })).toMatchObject({ answer: null, working: true });
    // The status line lands just before the reply it belongs to ends.
    expect(box({ subagents: [task('a')], isRunning: true, needsYou: true })?.answer).toBeNull();
    expect(box({ subagents: [task('a')], isRunning: true, needsYou: false })?.answer).toBeNull();
  });

  it('says no reply is needed, and when the agent comes back', () => {
    expect(box({ subagents: [task('a')] })?.answer).toBe('No reply needed. The agent continues when its subagent finishes.');
    expect(box({ subagents: [task('a'), task('b')], commands: [command('Wait for CI')] })?.answer)
      .toBe('No reply needed. The agent continues when its subagents finish.');
  });

  it('promises no reply only on the agent\'s own word', () => {
    expect(box({ subagents: [task('a')], needsYou: null })?.answer).toBe('The agent continues when its subagent finishes.');
  });

  it('says it is waiting on you, whatever else is running', () => {
    expect(box({ subagents: [task('a')], needsYou: true })?.answer).toBe('Waiting on you.');
    expect(box({ plan: plan(2), needsYou: true })?.answer).toBe('Waiting on you.');
    // A question or approval waits even while a turn is technically open.
    expect(box({ plan: plan(2), isRunning: true, needsYou: null, pendingInput: true })).toMatchObject({ answer: 'Waiting on you.', working: false });
    expect(box({ subagents: [task('a')], needsYou: false, pendingInput: true })?.answer).toBe('Waiting on you.');
  });

  it('knows a wait the agent comes back from, and not a server it left on', () => {
    expect(box({ commands: [command('Wait about 9 minutes, then check staging')] })?.answer).toBe('No reply needed. The agent continues when its wait is over.');
    expect(box({ commands: [command('Wait for CI'), command('Waiting on the deploy')], needsYou: null })?.answer).toBe('The agent continues when its waits are over.');
    expect(box({ commands: [command('Preview server')] })?.answer).toBe('No reply needed.');
    expect(box({ commands: [command('Waitlist server')] })?.answer).toBe('No reply needed.');
    expect(box({ commands: [command('Preview server')], needsYou: null })?.answer).toBeNull();
  });

  it('makes no claim for a plan that stopped part way', () => {
    expect(box({ plan: plan(2), needsYou: null })).toMatchObject({ answer: null, working: false });
  });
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
