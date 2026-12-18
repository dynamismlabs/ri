/**
 * What a chat has running in the background, as the top bar counts it and the
 * plan box shows it. Counted from what the runner remembers: the rail asks on
 * every refresh, and a chat's task records can run to hundreds of megabytes.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import * as q from '@/lib/db/queries';
import { clearDeviceMirror, replaceDeviceMirror } from '@/lib/executor/remote-live';
import { runnerState } from '@/lib/runner/live-state';
import { _recordBackgroundTaskEvent } from '@/lib/runner/local-runner';
import { parseStreamEvent } from '@/lib/runner/parse';
import { backgroundWork } from './background-work';

vi.mock('@agentex/agent', () => ({}));
vi.mock('@/lib/runner/sink', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), runnerSink: () => ({ signal: () => {}, event: () => {} }) }));

let home: TestHome;
let chat: string;

beforeEach(async () => {
  home = await createTestHome({ prefix: 'ri-background-work-' });
  chat = q.createChatSession({ harness: 'claude', type: 'execution', userId: 'local' }).id;
});
afterEach(async () => {
  runnerState.backgroundTasks.clear();
  runnerState.backgroundTaskFacts.clear();
  clearDeviceMirror('laptop');
  vi.restoreAllMocks();
  await home.cleanup();
});

const record = (taskId: string, fields: Record<string, unknown> = {}) => ({
  type: 'background_task', phase: 'started', taskId, taskType: 'subagent', description: 'Work', status: 'running', parentTaskId: null, backgrounded: true,
  providerType: 'claude', sessionId: 'native', messageId: null, eventId: null, turnId: null, parentToolCallId: null, timestamp: '2026-12-10T10:00:00.000Z', raw: {}, ...fields,
});
const start = (taskId: string, fields?: Record<string, unknown>) => _recordBackgroundTaskEvent(chat, record(taskId, fields));

it('counts the agent\'s subagents and the commands it left running, never reading the chat', () => {
  const read = vi.spyOn(q, 'listBackgroundTaskLifecycle');
  start('bugs');
  start('spec', { backgrounded: false });
  start('server', { taskType: 'process' });
  // A subagent's own helper reports to it, and a foreground command is the step the agent is on.
  start('helper', { parentTaskId: 'bugs' });
  start('tests', { taskType: 'process', backgrounded: false });
  expect(backgroundWork(chat)).toEqual({ subagents: 2, commands: 1 });
  expect(read).not.toHaveBeenCalled();
});

it('keeps what a task\'s start said through records that say less, and follows one moved to the background', () => {
  start('helper', { parentTaskId: 'bugs' });
  start('helper', { phase: 'progress', taskType: null, parentTaskId: null, backgrounded: null });
  start('build', { taskType: 'process', backgrounded: false });
  expect(backgroundWork(chat)).toEqual({ subagents: 0, commands: 0 });
  start('build', { phase: 'progress', taskType: null, backgrounded: true });
  expect(backgroundWork(chat)).toEqual({ subagents: 0, commands: 1 });
});

it('forgets a task once it ends', () => {
  start('bugs');
  start('server', { taskType: 'process' });
  start('bugs', { phase: 'completed', status: 'completed' });
  expect(backgroundWork(chat)).toEqual({ subagents: 0, commands: 1 });
  start('server', { taskType: 'process', phase: 'completed', status: 'completed' });
  expect(backgroundWork(chat)).toEqual({ subagents: 0, commands: 0 });
  expect(runnerState.backgroundTaskFacts.has(chat)).toBe(false);
});

it('looks up a task on a connected device, and shows one nothing describes', () => {
  q.insertChatEvent(parseStreamEvent(chat, record('remote') as never)!);
  replaceDeviceMirror('laptop', { running: [], pending: [], backgroundTasks: { [chat]: ['remote', 'mystery'] } });
  expect(backgroundWork(chat)).toEqual({ subagents: 1, commands: 1 });
});
