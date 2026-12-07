import { describe, expect, it } from 'vitest';
import { backgroundTaskOutcomePresentation, finishedSummary, runningWorkLabel, runningWorkState } from './background-task-presentation';

describe('backgroundTaskOutcomePresentation', () => {
  it('distinguishes completion, failure, and interruption', () => {
    expect(backgroundTaskOutcomePresentation('completed')).toEqual({
      label: 'finished',
      tone: 'success',
    });
    expect(backgroundTaskOutcomePresentation('failed')).toEqual({
      label: 'failed',
      tone: 'failure',
    });
    expect(backgroundTaskOutcomePresentation('stopped')).toEqual({
      label: 'stopped',
      tone: 'stopped',
    });
    expect(backgroundTaskOutcomePresentation('killed')).toEqual({
      label: 'stopped',
      tone: 'stopped',
    });
  });

  it('uses neutral styling for malformed terminal rows without a status', () => {
    expect(backgroundTaskOutcomePresentation(null)).toEqual({
      label: 'finished',
      tone: 'neutral',
    });
  });
});

describe('runningWorkLabel', () => {
  it('names a lone task and says whether it works or runs', () => {
    expect(runningWorkLabel([{ taskType: 'subagent', description: 'Review the diff' }])).toEqual({
      text: 'Review the diff',
      state: 'working',
    });
    expect(runningWorkLabel([{ taskType: 'process', description: 'pnpm dev' }])).toEqual({
      text: 'pnpm dev',
      state: 'running',
    });
    expect(runningWorkLabel([{ taskType: 'local_agent' }])).toEqual({ text: '1 subagent', state: 'working' });
    expect(runningWorkLabel([{}])).toEqual({ text: '1 background task', state: 'running' });
  });

  it('counts subagents apart from commands', () => {
    expect(runningWorkLabel([
      { taskType: 'subagent' },
      { taskType: 'local_agent' },
      { taskType: 'process' },
    ]).text).toBe('2 subagents working · 1 command running');
    expect(runningWorkLabel([{ taskType: 'process' }, { taskType: 'local_bash' }]).text).toBe('2 commands running');
    expect(runningWorkLabel([{ taskType: 'process' }, { taskType: 'unknown' }]).text).toBe('2 background tasks running');
  });
});

describe('runningWorkState', () => {
  it('says you’ll hear back while a subagent runs and the agent needs nothing from you', () => {
    expect(runningWorkState([{ taskType: 'subagent' }], false)).toBe('you’ll hear back');
    expect(runningWorkState([{ taskType: 'subagent' }, { taskType: 'process' }], false)).toBe('you’ll hear back');
  });

  it('never says it when the agent is waiting on you, or for a command alone', () => {
    expect(runningWorkState([{ taskType: 'subagent' }], true)).toBe('working');
    expect(runningWorkState([{ taskType: 'process' }], false)).toBe('running');
    expect(runningWorkState([{ taskType: 'process' }, { taskType: 'local_bash' }], false)).toBeNull();
  });
});

describe('finishedSummary', () => {
  it('counts what finished and what failed', () => {
    expect(finishedSummary([{ status: 'completed' }, { status: 'failed' }, { status: 'stopped' }])).toEqual({
      count: 3,
      failed: 1,
    });
  });
});
