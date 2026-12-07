/**
 * The usage limit's line (docs/send-later.md): the current limit carries the
 * controls, earlier ones are the plain line.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChatLimit, QueuedMessage } from '@/hooks/use-message-queue';

const h = vi.hoisted(() => ({
  limit: null as ChatLimit | null,
  messages: [] as QueuedMessage[],
  connected: [] as string[],
}));

vi.mock('@/hooks/use-message-queue', () => ({
  useMessageQueue: () => ({ data: { messages: h.messages, limit: h.limit } }),
  useSetLimitAutoContinue: () => ({ mutate: vi.fn(), isPending: false }),
  useContinueAfterLimit: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-harness-connection', () => ({
  useHarnessConnections: (harnesses: string[]) => harnesses.map((harness) => ({ harness, connection: { connected: h.connected.includes(harness), metered: false } })),
}));
vi.mock('@/hooks/use-execution', () => ({ useSession: () => ({ data: { label: 'Release blockers' } }) }));

const { LimitLine, LimitSwitchContext, limitHeadline, resetSentence, switchDraft } = await import('./limit-line');

const NOW = new Date('2026-11-27T20:00:00.000Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000).toISOString();
const event = { id: 'failure', sessionId: 'chat', content: "You've hit your limit · resets 11pm (America/Denver)" };
const limit = (fields: Partial<ChatLimit> = {}): ChatLimit => ({
  eventId: 'failure', harness: 'claude', resetAt: minutes(100), resumeAt: minutes(101), limit: '5-hour limit', stops: 1, retrying: true, autoContinue: true, ...fields,
});
const continueRow = (sendAt = minutes(101)): QueuedMessage => ({
  id: 'c', content: 'Continue where you left off.', attachments: [], draft: null, createdAt: NOW.toISOString(), sendAt, automatic: true, waitsForLimit: true,
});
const render = (withSwitch = false) => renderToStaticMarkup(
  <LimitSwitchContext.Provider value={withSwitch ? () => {} : null}><LimitLine event={event} /></LimitSwitchContext.Provider>,
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  h.limit = limit();
  h.messages = [continueRow()];
  h.connected = [];
});
afterEach(() => { vi.useRealTimers(); });

describe('LimitLine', () => {
  it('says which limit stopped the turn and when it resets, with the checkbox on', () => {
    const html = render();
    expect(html).toContain("Claude&#x27;s 5-hour limit stopped this turn.");
    expect(html).toContain('It resets at');
    expect(html).toContain('Continue when it resets');
    expect(html).toMatch(/data-slot="checkbox"[^>]*aria-checked="true"|aria-checked="true"[^>]*data-slot="checkbox"/);
  });

  it('shows the checkbox off once the Continue is gone', () => {
    h.messages = [];
    expect(render()).toMatch(/aria-checked="false"/);
  });

  it('says Ri stopped retrying after three limits in a row', () => {
    h.messages = [];
    h.limit = limit({ stops: 3, retrying: false });
    expect(render()).toContain('Ri stopped retrying after 3 limits in a row.');
  });

  it('asks for a time when the provider didn\'t say when it resets', () => {
    h.messages = [];
    h.limit = limit({ harness: 'antigravity', resetAt: null, resumeAt: null, limit: null });
    const html = render();
    expect(html).toContain('Gemini&#x27;s usage limit stopped this turn. Gemini didn&#x27;t say when it resets.');
    expect(html).toContain('Pick a time');
  });

  it('offers Continue once the reset has passed with nothing waiting', () => {
    h.messages = [];
    h.limit = limit({ resetAt: minutes(-30), resumeAt: minutes(-29) });
    const html = render();
    expect(html).toContain('It reset');
    expect(html).toMatch(/>Continue<\/button>/);
  });

  it('offers another signed-in engine when the wait is long', () => {
    h.connected = ['codex'];
    h.limit = limit({ resetAt: minutes(3 * 60), resumeAt: minutes(3 * 60 + 1), limit: 'weekly limit' });
    expect(render(true)).toContain('Switch to Codex');
    // Not for a short wait, nor without a way to start the new chat.
    h.limit = limit();
    expect(render(true)).not.toContain('Switch to');
    h.limit = limit({ resetAt: minutes(3 * 60), resumeAt: minutes(3 * 60 + 1) });
    expect(render(false)).not.toContain('Switch to');
  });

  it('is the plain line for an earlier limit', () => {
    h.limit = limit({ eventId: 'a-later-failure' });
    const html = render();
    expect(html).toContain('resets 11pm (America/Denver)');
    expect(html).not.toContain('Continue when it resets');
  });
});

describe('wording', () => {
  it('names the limit, the reset and the chat to read', () => {
    expect(limitHeadline({ harness: 'codex', limit: null })).toBe("Codex's usage limit stopped this turn.");
    expect(resetSentence({ harness: 'claude', resetAt: null }, false)).toBe("Claude didn't say when it resets.");
    expect(switchDraft({ harness: 'claude', limit: 'weekly limit' }, 'abc', 'Release blockers'))
      .toBe('Continue the work from the chat "Release blockers" (session:abc), which Claude\'s weekly limit stopped. Read its recent messages first.');
    for (const text of [limitHeadline(limit()), switchDraft(limit(), 'abc', null)]) expect(text).not.toMatch(/[—;]/);
  });
});
