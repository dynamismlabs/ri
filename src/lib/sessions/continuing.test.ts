/**
 * Which chats read as Working with no turn running: a subagent the agent
 * started is still going, and the agent didn't end its turn needing you.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import * as q from '@/lib/db/queries';
import type { ChatSessionRecord } from '@/db/types';
import { runnerState } from '@/lib/runner/live-state';
import { parseStreamEvent } from '@/lib/runner/parse';
import { listContinuingSessions, subagentsRunning } from './continuing';

vi.mock('@agentex/agent', () => ({}));

let home: TestHome;
let chats: ChatSessionRecord[];

beforeEach(async () => {
  home = await createTestHome({ prefix: 'ri-continuing-' });
  const workspace = q.createWorkspace({ name: 'App', cwd: home.root, isGit: false, filesToCopy: [] });
  chats = ['A', 'B', 'C', 'D'].map((label) => q.createExecutionWithChat({ workspaceId: workspace.id, harness: 'claude', label }).session);
});

afterEach(async () => {
  for (const chat of chats) runnerState.backgroundTasks.delete(chat.id);
  await home.cleanup();
});

/** A task the agent started, still running. */
function running(chat: ChatSessionRecord, taskType: string): void {
  const taskId = `task-${chat.id}`;
  q.insertChatEvent(parseStreamEvent(chat.id, {
    type: 'background_task', phase: 'started', taskId, taskType, description: 'Work', status: 'running',
    providerType: 'claude', sessionId: 'native', messageId: null, eventId: null, parentToolCallId: null, timestamp: '2026-12-03T10:00:00.000Z', raw: {},
  } as never)!);
  runnerState.backgroundTasks.set(chat.id, new Set([taskId]));
}

describe('listContinuingSessions', () => {
  it('lists a chat whose subagent runs, but not one with only a command running', () => {
    const [subagent, command] = chats;
    running(subagent, 'subagent');
    running(command, 'process');
    expect(subagentsRunning(subagent.id)).toBe(true);
    expect(subagentsRunning(command.id)).toBe(false);
    expect(listContinuingSessions(new Set())).toEqual([subagent.id]);
  });

  it('leaves out a chat that said it needs you, and one already running a turn', () => {
    const [needsYou, turnRunning, legacy] = chats;
    running(needsYou, 'subagent');
    q.setChatTurnStatus(needsYou.id, { line: 'Pick a branch', needsYou: true, effort: 'quick', unblocks: null, at: '2026-12-03T10:00:01.000Z' });
    running(turnRunning, 'subagent');
    // Claude's spelling on events from agentex 0.0.32 and earlier.
    running(legacy, 'local_agent');
    expect(listContinuingSessions(new Set([turnRunning.id]))).toEqual([legacy.id]);
  });
});
