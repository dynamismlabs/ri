import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMessageRecall } from './use-message-recall';
import type { RecallMessage } from '@/components/chat/editor/history-recall';

const load = vi.hoisted(() => vi.fn());
vi.mock('@/lib/trpc/client', () => ({ trpc: { messageRecall: { list: { queryOptions: ({ sessionId }: { sessionId: string }) => ({
  queryKey: ['recall', sessionId], queryFn: () => load(sessionId),
}) } } } }));

let root: Root;
let client: QueryClient;
let history: string[];
const message = (id: string): RecallMessage => ({
  id, createdAt: '2026-11-30T00:00:00.000Z', content: id, role: 'user', source: 'user', senderSessionId: null, authorMemberId: null,
});
function Viewer({ id, ready, events }: { id: string | null; ready: boolean; events?: RecallMessage[] }) {
  const value = useMessageRecall(id, events, ready);
  useLayoutEffect(() => { history = value; });
  return null;
}
const render = (id: string | null, ready = true, events?: RecallMessage[]) => act(async () => {
  root.render(createElement(QueryClientProvider, { client }, createElement(Viewer, { id, ready, events })));
});
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  vi.stubGlobal('window', window); vi.stubGlobal('document', document); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  notifyManager.setScheduler(queueMicrotask);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.getElementById('root')!);
  load.mockReset().mockResolvedValue({ authorMemberId: null, messages: [message('older')] });
});
afterEach(async () => {
  await act(async () => { root.unmount(); client.clear(); });
  notifyManager.setScheduler(callback => setTimeout(callback, 0));
  vi.useRealTimers(); vi.unstubAllGlobals();
});

it('waits until one second after the transcript loads before fetching', async () => {
  await render('chat-a', false);
  await tick(5_000);
  expect(load).not.toHaveBeenCalled();
  expect(history).toEqual([]);
  await render('chat-a');
  await tick(999);
  expect(load).not.toHaveBeenCalled();
  await tick(1);
  expect(load.mock.calls).toEqual([['chat-a']]);
  expect(history).toEqual(['older']);
});

it('merges fresh sends without fetching on each message or tool event', async () => {
  await render('chat-a'); await tick(1_000);
  await render('chat-a', true, [message('older'), message('sent')]);
  expect(history).toEqual(['older', 'sent']);
  await render('chat-a', true, [message('sent'), { ...message('tool'), role: 'tool', source: 'tool_result' }]);
  expect(history).toEqual(['older', 'sent']);
  expect(load).toHaveBeenCalledTimes(1);
});

it('cancels the old chat\'s timer when switching and keeps its history separate', async () => {
  await render('chat-a'); await tick(500);
  await render('chat-b'); await tick(500);
  expect(load).not.toHaveBeenCalled();
  await tick(500);
  expect(load.mock.calls).toEqual([['chat-b']]);
  await render('chat-c');
  expect(history).toEqual([]);
});

it('does not wait for history to resolve or refetch a fresh cache on return', async () => {
  let finish!: (value: unknown) => void;
  load.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await render('chat-a'); await tick(1_000);
  expect(history).toEqual([]);
  await act(async () => { finish({ authorMemberId: null, messages: [message('older')] }); });
  expect(history).toEqual(['older']);
  await render(null);
  await render('chat-a'); await tick(1_000);
  expect(load).toHaveBeenCalledTimes(1);
  expect(history).toEqual(['older']);
});

it('leaves recall empty on a failed background request', async () => {
  load.mockRejectedValueOnce(new Error('offline'));
  await render('chat-a'); await tick(1_000);
  expect(history).toEqual([]);
});
