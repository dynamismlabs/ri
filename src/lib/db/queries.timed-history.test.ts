import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import * as q from '@/lib/db/queries';
import { getRawDb } from '@/lib/db';
import { messageQueueRouter } from '@/lib/sessions/message-queue-router';

// Send later's History (docs/send-later.md): what already arrived in a chat by time.

let home: TestHome;
beforeEach(async () => { home = await createTestHome({ prefix: 'ri-timed-history-' }); });
afterEach(async () => { vi.restoreAllMocks(); await home.cleanup(); });

const session = () => q.createChatSession({ harness: 'claude', type: 'execution', userId: 'local' });
const minute = (n: number) => new Date(Date.UTC(2026, 11, 1, 9, n)).toISOString();

it('lists messages sent later, after a limit and by a schedule, newest first, and nothing else', () => {
  const chat = session();
  const other = session();
  const later = q.insertChatEvent({ sessionId: chat.id, role: 'user', source: 'user', content: 'check CI on #212', raw: { sentLater: { sendAt: minute(1) } }, createdAt: minute(1) })!;
  q.insertChatEvent({ sessionId: chat.id, role: 'user', source: 'user', content: 'an ordinary message', createdAt: minute(2) });
  const limit = q.insertChatEvent({ sessionId: chat.id, role: 'user', source: 'user', content: 'Continue where you left off.', raw: { sentLater: { sendAt: minute(3), afterLimit: true }, limitContinue: true }, createdAt: minute(3) })!;
  const scheduled = q.insertChatEvent({ sessionId: chat.id, role: 'user', source: 'user', content: '[from trigger Check on progress (01a2-trigger)]\n\nCheck on progress and keep going.', createdAt: minute(4) })!;
  // Not the person's messages, or not this chat's.
  q.insertChatEvent({ sessionId: chat.id, role: 'assistant', source: 'agent', content: '[from trigger Quoted (x)]\n\nan agent quoting it', createdAt: minute(5) });
  q.insertChatEvent({ sessionId: chat.id, role: 'user', source: 'user', content: '[from trigger Relayed (y)]\n\nfrom another chat', senderSessionId: other.id, createdAt: minute(6) });
  q.insertChatEvent({ sessionId: other.id, role: 'user', source: 'user', content: 'elsewhere', raw: { sentLater: { sendAt: minute(7) } }, createdAt: minute(7) });
  // A person's message whose app context happens to say sentLater is read, then left out.
  q.insertChatEvent({ sessionId: chat.id, role: 'user', source: 'user', content: 'with an app', raw: { connectedAppContext: { note: '"sentLater"' } }, createdAt: minute(8) });

  return messageQueueRouter.createCaller({ request: new Request('http://localhost/api/trpc'), key: { apiKeyId: 'viewer', scope: 'viewer' as const, location: 'home' as const, workerDeviceId: null, sessionChatId: null } })
    .history({ sessionId: chat.id })
    .then((items) => {
      expect(items).toEqual([
        { eventId: scheduled.id, content: 'Check on progress and keep going.', how: 'schedule', scheduleName: 'Check on progress', at: minute(4) },
        { eventId: limit.id, content: 'Continue where you left off.', how: 'limit', scheduleName: null, at: minute(3) },
        { eventId: later.id, content: 'check CI on #212', how: 'later', scheduleName: null, at: minute(1) },
      ]);
    });
});

it('reaches past a long transcript, and keeps the newest when there are many', () => {
  const chat = session();
  const timed = Array.from({ length: 35 }, (_, n) => q.insertChatEvent({
    sessionId: chat.id, role: 'user', source: 'user', content: `later ${n}`, raw: { sentLater: { sendAt: minute(n) } }, createdAt: minute(n),
  })!);
  getRawDb().transaction(() => {
    for (let i = 0; i < 1100; i++) q.insertChatEvent({ sessionId: chat.id, role: 'tool', source: 'tool_result', content: 'output', createdAt: minute(59) });
  })();
  const rows = q.listTimedMessages(chat.id);
  expect(rows).toHaveLength(30);
  expect(rows.map((row) => row.id)).toEqual(timed.slice(-30).reverse().map((row) => row.id));
  expect(q.listTimedMessages('missing')).toEqual([]);
});

it('walks the human-message index of one chat, in order, never the transcript', () => {
  const chat = session();
  const db = getRawDb();
  const prepare = vi.spyOn(db, 'prepare');
  q.listTimedMessages(chat.id);
  const statement = prepare.mock.calls.map(([sql]) => sql).find((sql) => sql.includes('from "chat_events"'))!;
  prepare.mockRestore();
  const params = Array((statement.match(/\?/g) ?? []).length).fill('x');
  const plan = (db.prepare(`EXPLAIN QUERY PLAN ${statement}`).all(...params) as { detail: string }[]).map((row) => row.detail);
  expect(plan).toEqual(['SEARCH chat_events USING INDEX idx_chat_events_recall (session_id=? AND author_member_id=?)']);
});

it('refuses a chat that no longer exists', async () => {
  const caller = messageQueueRouter.createCaller({ request: new Request('http://localhost/api/trpc'), key: { apiKeyId: 'viewer', scope: 'viewer' as const, location: 'home' as const, workerDeviceId: null, sessionChatId: null } });
  await expect(caller.history({ sessionId: 'missing-chat-id' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
});
