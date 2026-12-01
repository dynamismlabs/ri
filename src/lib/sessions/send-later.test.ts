/**
 * Send later and the usage-limit wait (docs/send-later.md): a scheduled
 * message goes once its time comes and the chat is quiet, ahead of the rest
 * and even while the queue is held. A turn stopped by a usage limit queues
 * Ri's Continue for a minute after the reset, which moves with each new limit
 * and goes away when a turn finishes.
 *
 * The database is real. The runner, the harness's capabilities and the send
 * itself are stand-ins, as in message-queue.test.ts. Only `Date` is faked, to
 * move the clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { APP_SHORT_ID } from '@/constants/app';

const live = vi.hoisted(() => ({ running: new Set<string>(), background: new Set<string>() }));
const admitNewMessage = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null));
const publishMessageQueue = vi.hoisted(() => vi.fn());
const sendHumanMessage = vi.hoisted(() => vi.fn(async (session: { id: string }, input: {
  id?: string; content: string; attachments: unknown[]; sentLater?: { sendAt: string } | null; limitContinue?: boolean; onSaved?: (row: unknown) => void;
}) => {
  const q = await import('@/lib/db/queries');
  // Saved as the real send saves it: what it carries goes in `raw`.
  const raw = { ...(input.sentLater ? { sentLater: input.sentLater } : {}), ...(input.limitContinue ? { limitContinue: true } : {}) };
  const row = q.insertChatEvent({
    id: input.id, sessionId: session.id, role: 'user', source: 'user', content: input.content, attachments: input.attachments as never,
    ...(Object.keys(raw).length ? { raw } : {}),
  });
  input.onSaved?.(row);
  return { ok: true as const, row: row! };
}));

vi.mock('@/lib/executor/adapter', () => ({
  isRunning: (id: string) => live.running.has(id),
  hasBackgroundTasks: (id: string) => live.background.has(id),
  abort: async (id: string) => { live.running.delete(id); },
  beginDispatchPreparation: () => ({ kind: 'preparation' }),
  endDispatchPreparation: () => {},
}));
vi.mock('@/lib/executor/devices', () => ({ harnessCapabilitiesOn: async () => ({ concurrentSend: true }) }));
vi.mock('@/lib/sessions/send-message', () => ({ admitNewMessage, sendHumanMessage }));
vi.mock('@/lib/realtime/bus', async (original) => ({ ...(await original<typeof import('@/lib/realtime/bus')>()), publishMessageQueue }));

const NOW = new Date('2026-11-27T20:00:00.000Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000).toISOString();

describe('send later', () => {
  let tmpDir: string;
  const envKeys = [`${APP_SHORT_ID.toUpperCase()}_ROOT`, `${APP_SHORT_ID.toUpperCase()}_DB_PATH`, `${APP_SHORT_ID.toUpperCase()}_MIRROR_DISABLED`];
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-send-later-'));
    for (const key of envKeys) saved[key] = process.env[key];
    process.env[envKeys[0]!] = tmpDir;
    process.env[envKeys[1]!] = path.join(tmpDir, 'data.db');
    process.env[envKeys[2]!] = '1';
    vi.resetModules();
    live.running.clear();
    live.background.clear();
    admitNewMessage.mockReset().mockResolvedValue(null);
    sendHumanMessage.mockClear();
    publishMessageQueue.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    for (const key of envKeys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function load() {
    const q = await import('@/lib/db/queries');
    const queue = await import('./message-queue');
    const state = await import('./message-queue-state');
    const limit = await import('./chat-limit');
    const chat = (fields: Record<string, unknown> = {}) => q.createChatSession({ harness: 'claude', type: 'execution', userId: 'local', ...fields }).id;
    const { getRawDb } = await import('@/lib/db');
    /**
     * SQLite stamps `created_at` from the real clock, and only `Date` is
     * faked here, so a row is given the test's time as it would have had.
     */
    const stamp = (table: 'queued_messages', id: string) => getRawDb()
      .prepare(`UPDATE ${table} SET created_at = ? WHERE id = ?`)
      .run(new Date().toISOString().replace('T', ' ').slice(0, 19), id);
    const add = (chatSessionId: string, content: string, sendAt?: string) => {
      const message = queue.queueMessage({
        chatSessionId, id: uuidv7(), content, attachments: [], draft: { type: 'doc', content: [] }, appContext: null, apiKeyId: 'key-1', sendAt,
      });
      stamp('queued_messages', message.id);
      return message;
    };
    const sent = () => sendHumanMessage.mock.calls.map(([, input]) => input.content);
    /** What `executor/apply.ts` does as a turn ends. */
    const turnEnded = (chatSessionId: string, outcome: 'finished' | 'failed' | 'stopped') => {
      state.noteTurnEnded(chatSessionId, outcome === 'finished');
      limit.noteTurnEndedForLimit(chatSessionId, { finished: outcome === 'finished', stopped: outcome === 'stopped' });
    };
    /** A turn the person started, stopped by Claude's 5-hour limit resetting at `resetAt`. */
    /**
     * A turn stopped by Claude's 5-hour limit resetting at `resetAt`. The
     * person started it by saying `said`, or, with null, it was the message
     * the queue just sent (Ri's Continue, say).
     */
    const limitStop = (chatSessionId: string, resetAt: string, said: string | null = 'Keep going') => {
      if (said !== null) q.insertChatEvent({ sessionId: chatSessionId, role: 'user', source: 'user', content: said });
      const failure = q.insertChatEvent({
        sessionId: chatSessionId, role: 'system', source: 'rate_limit', toolIsError: true, content: "You've hit your limit",
        raw: { providerType: 'claude', raw: { type: 'assistant', error: 'rate_limit', api_error_params: { rate_limit_info: { resetsAt: Date.parse(resetAt) / 1000, rateLimitType: 'five_hour' } } } },
      })!;
      turnEnded(chatSessionId, 'failed');
      return failure;
    };
    /** A turn that finished with an answer. */
    const finishedTurn = (chatSessionId: string) => {
      q.insertChatEvent({ sessionId: chatSessionId, role: 'assistant', source: 'agent', content: 'Done.' });
      turnEnded(chatSessionId, 'finished');
    };
    return { q, queue, state, limit, chat, add, sent, turnEnded, limitStop, finishedTurn, stamp };
  }

  describe('scheduled messages', () => {
    it('wait for their time, then go even while the queue is held, saying when they were meant to', async () => {
      const { q, queue, chat, add, sent } = await load();
      const id = chat();
      const later = add(id, 'check CI on #212', minutes(60));
      expect(later.sendAt).toBe(minutes(60));
      // After a restart nothing is known of the last turn, so plain messages wait for the person.
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual([]);

      vi.setSystemTime(new Date(minutes(61)));
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual(['check CI on #212']);
      expect(sendHumanMessage.mock.calls[0]![1].sentLater).toEqual({ sendAt: minutes(60) });
      expect(q.listQueuedMessages(id)).toEqual([]);
    });

    it('wait for a turn under way, then go before messages queued behind it', async () => {
      const { queue, state, chat, add, sent } = await load();
      const id = chat();
      state.noteTurnEnded(id, true);
      live.running.add(id);
      add(id, 'then add tests');
      add(id, 'scheduled one', minutes(1));
      vi.setSystemTime(new Date(minutes(2)));
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual([]);

      live.running.delete(id);
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual(['scheduled one']);
    });

    it('list in the order they go: queued behind the turn first, then by time', async () => {
      const { queue, chat, add } = await load();
      const id = chat();
      add(id, 'Monday', minutes(3 * 24 * 60));
      add(id, 'plain');
      add(id, 'in an hour', minutes(60));
      expect(queue.listQueue(id).messages.map((m) => m.content)).toEqual(['plain', 'in an hour', 'Monday']);
    });

    it('lose their time when the chat refuses them, rather than retrying every minute', async () => {
      const { q, queue, chat, add, sent } = await load();
      const id = chat();
      const message = add(id, 'over budget', minutes(1));
      admitNewMessage.mockResolvedValue({ body: { error: 'Your budget is spent' } });
      vi.setSystemTime(new Date(minutes(2)));
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual([]);
      expect(q.getQueuedMessage(id, message.id)?.sendAt).toBeNull();
      const errors = q.listRecentChatEvents(id, 5).filter((event) => event.source === 'error');
      expect(errors.map((event) => event.content)).toEqual(["Your scheduled message wasn't sent: Your budget is spent. It's still in the queue."]);
      await queue.drainMessageQueue(id);
      expect(q.listRecentChatEvents(id, 5).filter((event) => event.source === 'error')).toHaveLength(1);
    });

    it("don't go into an archived chat: they wait there without a time", async () => {
      const { q, queue, chat, add, sent } = await load();
      const id = chat();
      const message = add(id, 'while archived', minutes(1));
      q.updateChatSession(id, { status: 'archived' });
      vi.setSystemTime(new Date(minutes(2)));
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual([]);
      expect(q.getQueuedMessage(id, message.id)?.sendAt).toBeNull();
    });

    it('move to another time, and refuse a time already past', async () => {
      const { queue, chat, add } = await load();
      const id = chat();
      const message = add(id, 'move me', minutes(60));
      expect(queue.rescheduleQueued(id, message.id, minutes(120)).sendAt).toBe(minutes(120));
      expect(() => queue.rescheduleQueued(id, message.id, minutes(-5))).toThrow(/future/);
      expect(() => add(id, 'too soon', minutes(-1))).toThrow(/future/);
    });

    it('go on the scheduler tick, which finds every chat with one due', async () => {
      const { q, chat, add } = await load();
      const first = chat();
      const second = chat();
      add(first, 'one', minutes(1));
      add(second, 'two', minutes(30));
      expect(q.listChatsWithDueScheduledMessages(minutes(2))).toEqual([first]);
      expect(q.listChatsWithDueScheduledMessages(minutes(31)).sort()).toEqual([first, second].sort());
    });
  });

  describe('the usage-limit wait', () => {
    it('queues Continue for a minute after the reset, as Ri, bound to the failure', async () => {
      const { q, queue, chat, limitStop } = await load();
      const id = chat();
      const failure = limitStop(id, minutes(100));
      const { messages, limit } = queue.listQueue(id);
      expect(limit).toMatchObject({ eventId: failure.id, resetAt: minutes(100), resumeAt: minutes(101), limit: '5-hour limit', stops: 1, retrying: true, autoContinue: true, harness: 'claude' });
      expect(messages).toEqual([expect.objectContaining({ content: 'Continue where you left off.', sendAt: minutes(101), automatic: true, waitsForLimit: true })]);
      // Nothing is in the chat until it's actually sent (review R2).
      expect(q.listRecentChatEvents(id, 10).filter((event) => event.content === 'Continue where you left off.')).toEqual([]);
    });

    it('sends the Continue once its time comes, though the failed turn holds the queue', async () => {
      const { queue, chat, limitStop, sent } = await load();
      const id = chat();
      limitStop(id, minutes(100));
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual([]);
      vi.setSystemTime(new Date(minutes(101)));
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual(['Continue where you left off.']);
    });

    it('queues nothing when the person turned Continue off, but still knows the limit', async () => {
      const { q, queue, chat, limitStop } = await load();
      q.updateUserState({ limitAutoContinue: false });
      const id = chat();
      limitStop(id, minutes(100));
      expect(queue.listQueue(id)).toMatchObject({ messages: [], limit: { autoContinue: false, resetAt: minutes(100) } });
    });

    it('lets a message the person queues during the wait take the Continue\'s place and time', async () => {
      const { queue, chat, add, limitStop } = await load();
      const id = chat();
      limitStop(id, minutes(100));
      const mine = add(id, 'also update the README');
      const next = add(id, 'and then the changelog');
      const { messages } = queue.listQueue(id);
      // It goes at the reset, and the rest after its turn: the strip lists them that way.
      expect(messages.map((m) => m.content)).toEqual(['also update the README', 'and then the changelog']);
      expect(mine).toMatchObject({ sendAt: minutes(101), waitsForLimit: true, automatic: false });
      expect(next).toMatchObject({ sendAt: null, waitsForLimit: false });
    });

    it('re-arms on a new limit instead of dropping the Continue when a message sent now hits it again (review R1)', async () => {
      const { queue, chat, limitStop } = await load();
      const id = chat();
      limitStop(id, minutes(100));
      // The person sends "now" during the wait. Still limited, the turn fails the same way.
      const second = limitStop(id, minutes(110), 'Also update the README');
      const { messages, limit } = queue.listQueue(id);
      // The person's try doesn't count toward the three: only Ri's own attempts do.
      expect(limit).toMatchObject({ eventId: second.id, stops: 1, resumeAt: minutes(111) });
      expect(messages).toEqual([expect.objectContaining({ content: 'Continue where you left off.', sendAt: minutes(111), waitsForLimit: true })]);
    });

    it('stops re-arming after three limit stops in a row, and says so', async () => {
      const { queue, chat, limitStop, sent } = await load();
      const id = chat();
      limitStop(id, minutes(100));
      vi.setSystemTime(new Date(minutes(101)));
      await queue.drainMessageQueue(id);
      // Ri's Continue goes and meets the limit again.
      limitStop(id, minutes(200), null);
      expect(queue.listQueue(id).messages).toHaveLength(1);
      vi.setSystemTime(new Date(minutes(201)));
      await queue.drainMessageQueue(id);
      limitStop(id, minutes(300), null);
      expect(sent()).toHaveLength(2);
      expect(queue.listQueue(id)).toMatchObject({ messages: [], limit: { stops: 3, retrying: false } });
    });

    it("counts only Ri's own Continue attempts toward the three, not the person trying now", async () => {
      const { queue, chat, limitStop } = await load();
      const id = chat();
      limitStop(id, minutes(100));
      // Three tries of the person's own during the wait, each meeting the limit.
      limitStop(id, minutes(100), 'try now');
      limitStop(id, minutes(100), 'and now');
      limitStop(id, minutes(100), 'once more');
      expect(queue.listQueue(id)).toMatchObject({ limit: { stops: 1, retrying: true } });
      expect(queue.listQueue(id).messages).toEqual([expect.objectContaining({ content: 'Continue where you left off.', sendAt: minutes(101) })]);
    });

    it('ends when a turn finishes: the Continue goes away and the person\'s waiting message goes next', async () => {
      const { queue, chat, add, limitStop, finishedTurn, sent } = await load();
      const id = chat();
      limitStop(id, minutes(100));
      add(id, 'also update the README');
      finishedTurn(id);
      expect(queue.listQueue(id).limit).toBeNull();
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual(['also update the README']);
    });

    it('leaves nothing in the chat when the Continue is deleted before it goes (review R2)', async () => {
      const { q, queue, chat, limitStop, sent } = await load();
      const id = chat();
      limitStop(id, minutes(100));
      const [continueMessage] = queue.listQueue(id).messages;
      queue.removeFromQueue(id, continueMessage!.id);
      vi.setSystemTime(new Date(minutes(200)));
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual([]);
      expect(q.listRecentChatEvents(id, 10).some((event) => event.content === 'Continue where you left off.')).toBe(false);
      expect(queue.listQueue(id).limit).not.toBeNull();
    });

    it('turns Continue off and on from the checkbox, for this chat only (review S13)', async () => {
      const { q, queue, chat, limitStop } = await load();
      const done = chat();
      const walkedAway = chat();
      limitStop(done, minutes(100));
      expect(queue.setChatLimitAutoContinue(done, false)).toMatchObject({ messages: [], limit: { autoContinue: false } });
      // Unchecking one chat changes no default: another chat's limit still continues on its own.
      expect(q.getUserState()?.limitAutoContinue ?? null).toBeNull();
      limitStop(walkedAway, minutes(90));
      expect(queue.listQueue(walkedAway).messages).toEqual([expect.objectContaining({ content: 'Continue where you left off.', sendAt: minutes(91) })]);
      expect(queue.setChatLimitAutoContinue(done, true).messages).toEqual([expect.objectContaining({ sendAt: minutes(101), automatic: true })]);
    });

    it("keeps a chat's unchecked box through later limits in the same wait, and forgets it when the wait ends", async () => {
      const { queue, chat, limitStop, finishedTurn } = await load();
      const id = chat();
      limitStop(id, minutes(100));
      queue.setChatLimitAutoContinue(id, false);
      limitStop(id, minutes(150), 'try now');
      expect(queue.listQueue(id)).toMatchObject({ messages: [], limit: { autoContinue: false } });
      finishedTurn(id);
      limitStop(id, minutes(300), 'next task');
      expect(queue.listQueue(id).messages).toEqual([expect.objectContaining({ content: 'Continue where you left off.' })]);
    });

    it('deletes the Continue when it comes due in an archived chat, so it never goes into later work (review S2)', async () => {
      const { q, queue, chat, sent, turnEnded, limitStop } = await load();
      const id = chat();
      limitStop(id, minutes(60));
      q.updateChatSession(id, { status: 'archived' });
      vi.setSystemTime(new Date(minutes(62)));
      await queue.drainMessageQueue(id);
      expect(q.listQueuedMessages(id)).toEqual([]);
      // Days later the person opens the chat again and starts something new.
      q.updateChatSession(id, { status: 'active' });
      q.insertChatEvent({ sessionId: id, role: 'user', source: 'user', content: 'Start the new task' });
      q.insertChatEvent({ sessionId: id, role: 'assistant', source: 'agent', content: 'On it.' });
      turnEnded(id, 'finished');
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual([]);
    });

    it('deletes a refused Continue rather than keeping it as an ordinary message, and says why', async () => {
      const { q, queue, chat, limitStop, sent } = await load();
      const id = chat();
      limitStop(id, minutes(60));
      admitNewMessage.mockResolvedValue({ body: { error: 'Your budget is spent' } });
      vi.setSystemTime(new Date(minutes(62)));
      await queue.drainMessageQueue(id);
      expect(sent()).toEqual([]);
      expect(q.listQueuedMessages(id)).toEqual([]);
      const errors = q.listRecentChatEvents(id, 5).filter((event) => event.source === 'error').map((event) => event.content);
      expect(errors).toEqual(["Ri's Continue after the usage limit wasn't sent: Your budget is spent."]);
    });

    it("keeps the person's scheduled message, without its time, when it comes due in an archived chat", async () => {
      const { q, queue, chat, add } = await load();
      const id = chat();
      const mine = add(id, 'check CI', minutes(30));
      q.updateChatSession(id, { status: 'archived' });
      vi.setSystemTime(new Date(minutes(31)));
      await queue.drainMessageQueue(id);
      expect(q.getQueuedMessage(id, mine.id)).toMatchObject({ content: 'check CI', sendAt: null });
    });

    it('waits for a picked time when the provider didn\'t say when it resets', async () => {
      const { q, queue, chat, turnEnded } = await load();
      const id = chat({ harness: 'antigravity' });
      q.insertChatEvent({ sessionId: id, role: 'user', source: 'user', content: 'Go' });
      q.insertChatEvent({ sessionId: id, role: 'system', source: 'rate_limit', toolIsError: true, content: 'Quota exhausted', raw: { providerType: 'antigravity', errorCode: 'rate_limited' } });
      turnEnded(id, 'failed');
      expect(queue.listQueue(id)).toMatchObject({ messages: [], limit: { resetAt: null, resumeAt: null } });
      const { messages } = queue.setChatLimitAutoContinue(id, true, minutes(45));
      expect(messages).toEqual([expect.objectContaining({ content: 'Continue where you left off.', sendAt: minutes(45) })]);
    });

    it('continues at once from the line once the reset has passed with nothing waiting', async () => {
      const { q, queue, chat, limitStop, sent } = await load();
      q.updateUserState({ limitAutoContinue: false });
      const id = chat();
      limitStop(id, minutes(100));
      vi.setSystemTime(new Date(minutes(130)));
      await queue.continueAfterLimit(id);
      expect(sent()).toEqual(['Continue where you left off.']);
    });

    it('ignores stopped turns and failures that weren\'t a limit', async () => {
      const { q, queue, chat, turnEnded } = await load();
      const id = chat();
      q.insertChatEvent({ sessionId: id, role: 'user', source: 'user', content: 'Go' });
      q.insertChatEvent({ sessionId: id, role: 'system', source: 'error', content: 'Something else broke' });
      turnEnded(id, 'failed');
      turnEnded(id, 'stopped');
      expect(queue.listQueue(id)).toEqual({ messages: [], limit: null });
    });

    it('stays out of team chats', async () => {
      const { queue, chat, limitStop } = await load();
      const id = chat({ surfaceKind: 'team_chat' });
      limitStop(id, minutes(100));
      expect(() => queue.listQueue(id)).toThrow();
      const { q } = await load();
      expect(q.getChatLimitState(id)).toBeNull();
    });
  });
});
