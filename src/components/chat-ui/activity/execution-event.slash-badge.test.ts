import type { ChatEventRecord } from '@/lib/api/dto/records';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ExecutionEvent } from './execution-event';

vi.mock('@/components/ui/tip', () => ({ Tip: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/components/ai-elements/message', () => ({
  Message: ({ children }: { children: ReactNode }) => createElement('div', { 'data-testid': 'message' }, children),
  MessageContent: ({ children }: { children: ReactNode }) => createElement('div', { 'data-testid': 'message-content' }, children),
  MessageResponse: () => null,
}));
vi.mock('@/components/chat-ui/messages/copy-message-button', () => ({ CopyMessageButton: () => null }));

let root: Root;
let container: HTMLElement;
let client: QueryClient;

beforeEach(() => {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  vi.unstubAllGlobals();
});

async function renderUserMessage(content: string) {
  const event = {
    id: 'msg-1',
    sessionId: 'chat-1',
    role: 'user',
    source: 'user',
    content,
    attachments: [],
    createdAt: '2026-11-16T09:00:00Z',
  } as unknown as ChatEventRecord;
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(ExecutionEvent, { event, sessionId: 'chat-1' }),
      ),
    );
  });
}

describe('ExecutionEvent skill references', () => {
  it.each([
    ['please use [[skill:review]] here', 'please use /review here'],
    ['please use\n[[skill:review]] then [[skill:ship]]', 'please use\n/review then /ship'],
    ['/review fix login', '/review fix login'],
    ['please see /tmp/review and /review', 'please see /tmp/review and /review'],
  ])('shows %s as ordinary readable text', async (content, expected) => {
    await renderUserMessage(content);
    expect(container.querySelector('[data-testid="message-content"]')?.textContent).toBe(expected);
    expect(container.querySelector('[data-slash-command]')).toBeNull();
  });
});
