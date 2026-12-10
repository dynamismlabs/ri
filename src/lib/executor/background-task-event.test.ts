import { describe, expect, it } from 'vitest';
import { decodeBackgroundTaskEvent, isLeftRunning } from './background-task-event';

describe('decodeBackgroundTaskEvent: parent and background', () => {
  it('reads both from agentex 0.0.57+', () => {
    expect(decodeBackgroundTaskEvent({ type: 'background_task', phase: 'started', taskId: 't', parentTaskId: 'p', backgrounded: false, raw: {} }))
      .toMatchObject({ parentTaskId: 'p', backgrounded: false });
  });

  it('falls back to Claude\'s raw record, and to a patch that moves a task to the background', () => {
    expect(decodeBackgroundTaskEvent({ type: 'background_task', phase: 'started', taskId: 't', parentTaskId: null, raw: { parent_task_id: 'p', is_backgrounded: true } }))
      .toMatchObject({ parentTaskId: 'p', backgrounded: true });
    expect(decodeBackgroundTaskEvent({ type: 'background_task', phase: 'progress', taskId: 't', raw: { subtype: 'task_updated', patch: { is_backgrounded: true } } }))
      .toMatchObject({ backgrounded: true });
  });

  it('says nothing when nothing does', () => {
    expect(decodeBackgroundTaskEvent({ type: 'background_task', phase: 'started', taskId: 't', raw: {} }))
      .toMatchObject({ parentTaskId: null, backgrounded: null });
  });
});

describe('isLeftRunning', () => {
  it('counts the agent\'s own background work only', () => {
    expect(isLeftRunning({ parentTaskId: null, backgrounded: true })).toBe(true);
    expect(isLeftRunning({ parentTaskId: null, backgrounded: null })).toBe(true);
    expect(isLeftRunning({ parentTaskId: null, backgrounded: false })).toBe(false);
    expect(isLeftRunning({ parentTaskId: 'research', backgrounded: true })).toBe(false);
  });
});
