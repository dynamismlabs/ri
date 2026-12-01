import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import * as q from '@/lib/db/queries';
import { getRawDb } from '@/lib/db';
import { messageRecallRouter } from '@/lib/sessions/message-recall-router';

let home: TestHome;
beforeEach(async () => { home = await createTestHome({ prefix: 'ri-message-recall-' }); });
afterEach(async () => { vi.restoreAllMocks(); await home.cleanup(); });

const session = () => q.createChatSession({ harness: 'codex', type: 'execution', userId: 'local' });
const at = '2026-11-30T00:00:00.000Z';

it('finds the latest 20 human sends even when none is in the loaded transcript', () => {
  const chat = session();
  const other = session();
  const own = Array.from({ length: 25 }, (_, n) => q.insertChatEvent({
    sessionId: chat.id, role: 'user', source: 'user', content: `message ${n}`, createdAt: at,
  })!);
  q.insertChatEvent({ sessionId: other.id, role: 'user', source: 'user', content: 'another chat' });
  q.insertChatEvent({ sessionId: chat.id, role: 'user', source: 'user', content: 'steering', senderSessionId: other.id });
  q.insertChatEvent({ sessionId: chat.id, role: 'assistant', source: 'user', content: 'wrong role' });
  getRawDb().transaction(() => {
    for (let i = 0; i < 1100; i++) q.insertChatEvent({ sessionId: chat.id, role: 'tool', source: 'tool_result', content: 'output' });
  })();
  expect(q.listChatEvents(chat.id).every(event => event.source === 'tool_result')).toBe(true);
  const rows = q.listRecallMessages(chat.id);
  expect(rows.map(row => row.id)).toEqual(own.slice(-20).map(row => row.id));
  expect(rows.every(row => !('raw' in row) && !('toolInput' in row))).toBe(true);
  expect(q.listRecallMessages('missing')).toEqual([]);
});

it.each([null, 'member-a'])('seeks the human-message index by chat and author (%s) without a sort or transcript scan', author => {
  const chat = session();
  const db = getRawDb();
  const prepare = vi.spyOn(db, 'prepare');
  q.listRecallMessages(chat.id, author);
  const statement = prepare.mock.calls.map(([sql]) => sql).find(sql => sql.includes('from "chat_events"'))!;
  prepare.mockRestore();
  expect(statement).toBeDefined();
  const params = Array((statement.match(/\?/g) ?? []).length).fill('x');
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${statement}`).all(...params) as { detail: string }[];
  expect(plan.map(row => row.detail)).toEqual([
    'SEARCH chat_events USING INDEX idx_chat_events_recall (session_id=? AND author_member_id=?)',
  ]);
});

it('serves personal history through the authenticated procedure and refuses missing chats or credentials', async () => {
  const chat = session();
  q.insertChatEvent({ sessionId: chat.id, role: 'user', source: 'user', content: 'my message' });
  const context = { request: new Request('http://localhost/api/trpc'), key: { apiKeyId: 'viewer', scope: 'viewer' as const, location: 'home' as const, workerDeviceId: null, sessionChatId: null } };
  const caller = messageRecallRouter.createCaller(context);
  expect(await caller.list({ sessionId: chat.id })).toMatchObject({ authorMemberId: null, messages: [{ content: 'my message' }] });
  await expect(caller.list({ sessionId: 'missing' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(messageRecallRouter.createCaller({ ...context, key: null }).list({ sessionId: chat.id })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
});
