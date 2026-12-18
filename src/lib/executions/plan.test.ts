import { describe, expect, it } from 'vitest';
import { decodePlan, isPlanRow, latestPlan, planForPage, planIsOpen, planProgress, type PlanSnapshot } from './plan';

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

describe('latestPlan', () => {
  const row = (createdAt: string, under: number, content = 'plan') => ({ source: 'system', content, createdAt, raw: { steps: steps(under) } });

  it('is the newest plan row, whatever order they come in', () => {
    const rows = [row('2026-12-08T10:02:00Z', 2), row('2026-12-08T10:03:00Z', 0, 'background_task'), row('2026-12-08T10:00:00Z', 0)];
    expect(latestPlan(rows)).toEqual({ at: '2026-12-08T10:02:00Z', steps: steps(2), explanation: null });
    expect(isPlanRow(rows[1]!)).toBe(false);
  });

  it('skips a row that holds no plan, and is null without one', () => {
    expect(latestPlan([row('2026-12-08T10:00:00Z', 1), { source: 'system', content: 'plan', createdAt: '2026-12-08T10:01:00Z', raw: null }])?.at).toBe('2026-12-08T10:00:00Z');
    expect(latestPlan([])).toBeNull();
  });

  it('retires an unfinished checklist on a new request, even if the fallback arrives later', () => {
    const old = row('2026-12-08T10:00:00Z', 1);
    for (const source of ['user', 'cron']) {
      const request = { source, content: 'What time is it?', createdAt: '2026-12-08T10:01:00Z' };
      expect(latestPlan([request, old])).toBeNull();
      expect(latestPlan([old, request, row('2026-12-08T10:02:00Z', 2)])?.steps).toEqual(steps(2));
    }
  });

  it('keeps the checklist through a reply, approval, steering or automatic continuation', () => {
    const old = row('2026-12-08T10:00:00Z', 1);
    for (const source of ['user', 'question_response', 'permission_response', 'approval_response', 'result', 'agent']) {
      const event = { source, content: 'Continue', createdAt: '2026-12-08T10:01:00Z', continuesPlan: source === 'user' };
      expect(latestPlan([old, event])?.steps).toEqual(steps(1));
    }
  });

  it('distinguishes a pending read from a confirmed reset after a missed page', () => {
    const cached = row('2026-12-08T10:00:00Z', 1);
    expect(planForPage([cached], undefined)?.steps).toEqual(steps(1));
    expect(planForPage([cached], [])).toBeNull();
    expect(planForPage([cached], [row('2026-12-08T11:00:00Z', 3)])?.steps).toEqual(steps(3));
  });

  it('uses transcript order for updates in the same millisecond', () => {
    const first = { ...row('2026-12-08T10:00:00Z', 1), id: 'a' };
    const newer = { ...row(first.createdAt, 2), id: 'b' };
    expect(latestPlan([newer, first])?.steps).toEqual(steps(2));
  });
});

describe('planIsOpen and planProgress', () => {
  it('is open while a step is to do or under way', () => {
    expect(planIsOpen(snapshot('t', 2))).toBe(true);
    expect(planIsOpen({ steps: steps(4) })).toBe(false);
    expect(planIsOpen(null)).toBe(false);
  });

  it('counts the steps the plan still has', () => {
    expect(planProgress(steps(0).slice(0, 1))).toBe('0 of 1 step done');
    expect(planProgress(steps(2))).toBe('2 of 4 steps done');
    expect(planProgress([...steps(1), { id: '5', title: 'Dropped', activeTitle: null, status: 'cancelled' }])).toBe('1 of 4 steps done');
  });
});
