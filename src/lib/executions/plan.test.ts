import { describe, expect, it } from 'vitest';
import { decodePlan, isPlanRow, planIsOpen, planSnapshots, planSummary, stepForWork, type PlanSnapshot } from './plan';

const steps = (under: number, titles = ['Find it', 'Fix it', 'Review it', 'Hand it over']) =>
  titles.map((title, i) => ({ id: String(i + 1), title, activeTitle: null, status: (i < under ? 'completed' : i === under ? 'in_progress' : 'pending') as 'completed' | 'in_progress' | 'pending' }));
const snapshot = (at: string, under: number): PlanSnapshot => ({ at, steps: steps(under), explanation: null });

describe('decodePlan', () => {
  it('reads the whole agentex event and the trimmed DTO alike', () => {
    const event = { type: 'plan', steps: steps(1), explanation: 'Found the cause', providerType: 'claude' };
    expect(decodePlan(event)).toEqual({ steps: steps(1), explanation: 'Found the cause' });
    expect(decodePlan({ steps: steps(1), explanation: null })).toEqual({ steps: steps(1), explanation: null });
  });

  it('drops untitled steps and reads an unknown status as pending', () => {
    expect(decodePlan({ steps: [{ id: '1', status: 'pending' }, { id: '2', title: 'Keep', status: 'weird' }] }))
      .toEqual({ steps: [{ id: '2', title: 'Keep', activeTitle: null, status: 'pending' }], explanation: null });
  });

  it('is null for anything that holds no plan', () => {
    expect(decodePlan(null)).toBeNull();
    expect(decodePlan({ type: 'background_task' })).toBeNull();
  });
});

describe('planSnapshots', () => {
  it('keeps plan rows only, oldest first', () => {
    const rows = [
      { source: 'system', content: 'plan', createdAt: '2026-12-08T10:02:00Z', raw: { steps: steps(2) } },
      { source: 'system', content: 'background_task', createdAt: '2026-12-08T10:01:00Z', raw: { steps: steps(0) } },
      { source: 'system', content: 'plan', createdAt: '2026-12-08T10:00:00Z', raw: { steps: steps(0) } },
    ];
    expect(planSnapshots(rows).map((s) => s.at)).toEqual(['2026-12-08T10:00:00Z', '2026-12-08T10:02:00Z']);
    expect(isPlanRow(rows[1]!)).toBe(false);
  });
});

describe('planIsOpen and planSummary', () => {
  it('is open while a step is to do or under way', () => {
    expect(planIsOpen(snapshot('t', 2))).toBe(true);
    expect(planIsOpen({ steps: steps(4) })).toBe(false);
    expect(planIsOpen(null)).toBe(false);
    expect(planSummary(steps(2))).toBe('2 of 4 steps done');
    expect(planSummary(steps(0, ['Only']))).toBe('0 of 1 step done');
  });
});

describe('stepForWork', () => {
  const history = [snapshot('2026-12-08T10:00:00Z', 1), snapshot('2026-12-08T10:05:00Z', 2), snapshot('2026-12-08T10:09:00Z', 3)];
  const current = history.at(-1)!;

  it('keeps work under the step that was under way when it started, after the agent moves on', () => {
    expect(stepForWork(history, '2026-12-08T10:06:00Z', current)).toBe('3');
  });

  it('falls back to the step under way now when the plan came after the work', () => {
    expect(stepForWork(history, '2026-12-08T09:00:00Z', current)).toBe('4');
    expect(stepForWork(history, undefined, current)).toBe('4');
  });

  it('follows the step by title when positional ids shift under it', () => {
    // Codex and OpenCode number steps by position. The agent inserted a step above the review.
    const before: PlanSnapshot = { at: '2026-12-08T10:00:00Z', explanation: null, steps: [
      { id: '1', title: 'Fix it', activeTitle: null, status: 'completed' },
      { id: '2', title: 'Review the fix', activeTitle: null, status: 'in_progress' },
      { id: '3', title: 'Hand it over', activeTitle: null, status: 'pending' },
    ] };
    const after: PlanSnapshot = { at: '2026-12-08T10:10:00Z', explanation: null, steps: [
      { id: '1', title: 'Fix it', activeTitle: null, status: 'completed' },
      { id: '2', title: 'Fix the week view too', activeTitle: null, status: 'in_progress' },
      { id: '3', title: 'Review the fix', activeTitle: null, status: 'in_progress' },
      { id: '4', title: 'Hand it over', activeTitle: null, status: 'pending' },
    ] };
    expect(stepForWork([before, after], '2026-12-08T10:05:00Z', after)).toBe('3');
  });

  it('keeps a renamed step by its stable id', () => {
    const before: PlanSnapshot = { at: '2026-12-08T10:00:00Z', explanation: null, steps: [{ id: '7', title: 'Review', activeTitle: null, status: 'in_progress' }] };
    const after: PlanSnapshot = { at: '2026-12-08T10:10:00Z', explanation: null, steps: [{ id: '7', title: 'Review the fix carefully', activeTitle: null, status: 'in_progress' }] };
    expect(stepForWork([before, after], '2026-12-08T10:05:00Z', after)).toBe('7');
  });

  it('leaves work unclaimed when the agent drops its numbered step, not under the step that moved up', () => {
    // Codex and OpenCode number by position: removing "Review the fix" makes "Hand it over" step 2.
    const before: PlanSnapshot = { at: '2026-12-08T10:00:00Z', explanation: null, steps: [
      { id: '1', title: 'Fix it', activeTitle: null, status: 'completed' },
      { id: '2', title: 'Review the fix', activeTitle: null, status: 'in_progress' },
      { id: '3', title: 'Hand it over', activeTitle: null, status: 'pending' },
    ] };
    const after: PlanSnapshot = { at: '2026-12-08T10:10:00Z', explanation: null, steps: [
      { id: '1', title: 'Fix it', activeTitle: null, status: 'completed' },
      { id: '2', title: 'Hand it over', activeTitle: null, status: 'in_progress' },
    ] };
    expect(stepForWork([before, after], '2026-12-08T10:05:00Z', after)).toBeNull();
  });

  it('is null when no step is under way', () => {
    const done = { at: 't', steps: steps(4), explanation: null };
    expect(stepForWork([done], '2026-12-08T10:06:00Z', done)).toBeNull();
  });
});
