/**
 * A command the agent left running ends on the row that started it: the
 * transcript no longer draws a "Background task finished" row of its own
 * (lib/executions/main-feed.ts), so the launch row has to say how it ended.
 */
import type { BackgroundTask } from '@/hooks/use-background-tasks';
import type { ChatEventRecord } from '@/lib/api/dto/records';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackgroundTasksByCallContext } from './background-task-context';
import { ExecutionEvent } from './execution-event';

vi.mock('@/hooks/use-touch-first', () => ({ useTouchFirst: () => false }));
vi.mock('@/hooks/use-harness-connection', () => ({ useHarnessConnection: () => ({}), useRecheckHarnessConnection: () => ({}) }));
vi.mock('@/hooks/use-claude-login', () => ({ useClaudeLogin: () => ({}), useClaudeAuthStatus: () => ({}) }));
vi.mock('@/hooks/use-execution', () => ({ useSessionEvents: () => ({ data: [] }), useDeliveries: () => ({ data: {} }), useCancelDelivery: () => ({}), useSendMessage: () => ({}) }));
vi.mock('@/lib/api/sessions', () => ({ sessionsApi: {} }));
vi.mock('@/components/ai-elements/message', () => ({ Message: () => null, MessageContent: () => null, MessageResponse: () => null }));

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const launch = (background: boolean) => ({
  id: 'call-row',
  sessionId: 'chat-1',
  source: 'tool_call',
  role: 'assistant',
  toolName: 'Bash',
  toolInput: { command: 'pnpm test', description: 'Run the tests', ...(background ? { run_in_background: true } : {}) },
  externalToolCallId: 'bash_1',
  externalParentToolCallId: null,
  content: null,
  raw: null,
}) as unknown as ChatEventRecord;

const result = {
  id: 'result-row',
  sessionId: 'chat-1',
  source: 'tool_result',
  role: 'tool',
  content: 'Command running in background with ID: b1',
  externalToolCallId: 'bash_1',
  raw: null,
} as unknown as ChatEventRecord;

const task = (fields: Partial<BackgroundTask>): BackgroundTask => ({
  taskId: 'b1',
  toolUseId: 'bash_1',
  taskType: 'process',
  status: 'running',
  updatedAt: '2026-12-02T00:00:00.000Z',
  isActive: true,
  ...fields,
});

async function render(event: ChatEventRecord, tasks: BackgroundTask[]) {
  const byCall = new Map(tasks.map((t) => [t.toolUseId!, t]));
  await act(async () => root.render(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(BackgroundTasksByCallContext.Provider, { value: byCall },
      createElement(ExecutionEvent, { event, sessionId: 'chat-1', resultByCallId: new Map([['bash_1', result]]) })))));
  return container.textContent ?? '';
}

describe('a command left running in the background', () => {
  it('says it is in the background while it runs', async () => {
    expect(await render(launch(true), [task({})])).toContain('in background');
  });

  it.each([
    ['completed', 'finished'],
    ['failed', 'failed'],
    ['stopped', 'stopped'],
  ] as const)('says %s as "%s" once it ends', async (status, label) => {
    const text = await render(launch(true), [task({ status, isActive: false, summary: 'exit 1' })]);
    expect(text).toContain(label);
    expect(text).not.toContain('in background');
  });

  it('leaves a call the agent waited for as it was', async () => {
    const text = await render(launch(false), [task({ status: 'completed', isActive: false })]);
    expect(text).not.toContain('finished');
    expect(text).not.toContain('in background');
  });
});

describe('a subagent note', () => {
  const note = (parent: string | null) => ({
    id: `note-${parent ?? 'main'}`,
    sessionId: 'chat-1',
    source: 'agent',
    role: 'assistant',
    content: 'Reading the date helpers first.',
    externalParentToolCallId: parent,
    externalToolCallId: null,
    raw: null,
  }) as unknown as ChatEventRecord;

  it('is one quiet line in the subagent’s log, not a reply', async () => {
    await act(async () => root.render(createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(ExecutionEvent, { event: note('agent_1'), sessionId: 'chat-1' }))));
    const row = container.querySelector('[data-slot="subagent-note"]');
    expect(row?.textContent).toContain('Reading the date helpers first.');
  });

  it('leaves the main agent’s message as a reply', async () => {
    await act(async () => root.render(createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(ExecutionEvent, { event: note(null), sessionId: 'chat-1' }))));
    expect(container.querySelector('[data-slot="subagent-note"]')).toBeNull();
  });
});
