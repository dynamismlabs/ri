/**
 * `getLatestPlanEvent`: a chat's latest plan for the plan box. It can sit far
 * behind the loaded transcript page once subagents stream their steps, so it
 * is read through its own partial index, never a session walk.
 * Rows go through `parseStreamEvent`, as in the app.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { APP_SHORT_ID } from '@/constants/app';

describe('getLatestPlanEvent', () => {
  let tmpDir: string;
  const appRootEnv = `${APP_SHORT_ID.toUpperCase()}_ROOT`;
  const dbPathEnv = `${APP_SHORT_ID.toUpperCase()}_DB_PATH`;
  const mirrorDisabledEnv = `${APP_SHORT_ID.toUpperCase()}_MIRROR_DISABLED`;
  const saveEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-queries-plan-'));
    for (const k of [appRootEnv, dbPathEnv, mirrorDisabledEnv]) saveEnv[k] = process.env[k];
    process.env[appRootEnv] = tmpDir;
    process.env[dbPathEnv] = path.join(tmpDir, 'data.db');
    process.env[mirrorDisabledEnv] = '1';
    vi.resetModules();
  });

  afterEach(() => {
    for (const k of [appRootEnv, dbPathEnv, mirrorDisabledEnv]) {
      if (saveEnv[k] === undefined) delete process.env[k];
      else process.env[k] = saveEnv[k];
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const step = (title: string, status: string) => ({ id: title, title, activeTitle: null, status });

  async function seed() {
    const q = await import('@/lib/db/queries');
    const { parseStreamEvent } = await import('@/lib/runner/parse');
    const session = q.createChatSession({ harness: 'claude', type: 'execution', userId: 'local' });
    const other = q.createChatSession({ harness: 'claude', type: 'execution', userId: 'local' });
    let n = 0;
    const at = () => `2026-12-08T10:00:${String(++n).padStart(2, '0')}.000Z`;
    const emit = (sessionId: string, event: Record<string, unknown>) => {
      const input = parseStreamEvent(sessionId, {
        providerType: 'claude', sessionId: 'native', messageId: null, eventId: null, turnId: null, parentToolCallId: null, raw: {},
        timestamp: at(), ...event,
      } as never);
      expect(input).not.toBeNull();
      return q.insertChatEvent(input!)!;
    };
    emit(session.id, { type: 'plan', steps: [step('Find it', 'in_progress'), step('Fix it', 'pending')], explanation: null });
    emit(session.id, { type: 'assistant', text: 'Found it.' });
    emit(session.id, { type: 'plan', steps: [step('Find it', 'completed'), step('Fix it', 'in_progress')], explanation: 'Found the cause' });
    emit(other.id, { type: 'plan', steps: [step('Elsewhere', 'pending')], explanation: null });
    return { q, sessionId: session.id };
  }

  it('is this chat\'s newest plan, stored as a system row the transcript skips', async () => {
    const { q, sessionId } = await seed();
    const row = q.getLatestPlanEvent(sessionId)!;
    expect([row.source, row.content]).toEqual(['system', 'plan']);
    const { latestPlan } = await import('@/lib/executions/plan');
    expect(latestPlan([row])).toMatchObject({ explanation: 'Found the cause', steps: [{ title: 'Find it', status: 'completed' }, { title: 'Fix it', status: 'in_progress' }] });
  });

  it('is null for a chat that never wrote one', async () => {
    const { q } = await seed();
    const quiet = q.createChatSession({ harness: 'claude', type: 'execution', userId: 'local' });
    expect(q.getLatestPlanEvent(quiet.id)).toBeNull();
  });

  it('ships only the plan to the browser', async () => {
    const { q, sessionId } = await seed();
    const { toChatEventDTOs } = await import('@/lib/api/dto/chat-event');
    const [only] = toChatEventDTOs([q.getLatestPlanEvent(sessionId)!]);
    expect(only!.raw).toEqual({ steps: [step('Find it', 'completed'), step('Fix it', 'in_progress')], explanation: 'Found the cause' });
  });

  it('keeps a clarification and excludes a checklist replaced behind the loaded page', async () => {
    const { q, sessionId } = await seed();
    const answer = q.insertChatEvent({ sessionId, role: 'user', source: 'user', content: 'Use local time',
      raw: { continuesPlan: true }, createdAt: '2026-12-08T10:01:00.000Z' })!;
    const { toChatEventDTO } = await import('@/lib/api/dto/chat-event');
    expect(toChatEventDTO(answer).continuesPlan).toBe(true);
    expect(q.getLatestPlanEvent(sessionId)).not.toBeNull();
    q.insertChatEvent({ sessionId, role: 'user', source: 'user', content: 'New question', createdAt: '2026-12-08T10:02:00.000Z' });
    expect(q.getLatestPlanEvent(sessionId)).toBeNull();
  });

  it('agrees with live progress after a request falls off the loaded page', async () => {
    const { q, sessionId } = await seed();
    const { latestPlan } = await import('@/lib/executions/plan');
    const { toChatEventDTOs } = await import('@/lib/api/dto/chat-event');
    const sender = q.createChatSession({ harness: 'codex', type: 'coordinator', userId: 'local' });
    const plan = q.getLatestPlanEvent(sessionId)!;
    const incoming = (kind: string, createdAt: string) => q.insertChatEvent({
      sessionId, role: 'user', source: 'user', senderSessionId: sender.id, content: 'Continue',
      raw: { agentCoordination: { kind } }, createdAt,
    })!;
    const answer = incoming('answer', '2026-12-08T10:01:00.000Z');
    expect(latestPlan(toChatEventDTOs([plan, answer]))?.steps).toHaveLength(2);
    expect(q.getLatestPlanEvent(sessionId)?.id).toBe(plan.id);
    const next = incoming('request', '2026-12-08T10:02:00.000Z');
    expect(latestPlan(toChatEventDTOs([plan, next]))).toBeNull();
    q.insertChatEvent({ sessionId, role: 'assistant', source: 'agent', content: 'Checking', createdAt: '2026-12-08T10:03:00.000Z' });
    expect(q.listChatEvents(sessionId, { limit: 1 })[0]!.source).toBe('agent');
    expect(q.getLatestPlanEvent(sessionId)).toBeNull();
    // Older replays cannot undo a reset. A later checklist belongs to the new work.
    incoming('message', '2026-12-08T09:59:00.000Z');
    expect(q.getLatestPlanEvent(sessionId)).toBeNull();
    const current = q.insertChatEvent({ sessionId, role: 'system', source: 'system', content: 'plan',
      raw: { steps: [step('Review', 'pending')] }, createdAt: '2026-12-08T10:04:00.000Z' })!;
    expect(q.getLatestPlanEvent(sessionId)?.id).toBe(current.id);
    q.insertChatEvent({ sessionId, role: 'user', source: 'cron', content: 'Check again', createdAt: '2026-12-08T10:05:00.000Z' });
    expect(q.getLatestPlanEvent(sessionId)).toBeNull();
  });

  it('reads the request position without parsing messages for new work', async () => {
    const { q, sessionId } = await seed();
    q.insertChatEvent({ sessionId, role: 'user', source: 'user', content: 'New work' });
    const { getRawDb } = await import('@/lib/db');
    const prepare = vi.spyOn(getRawDb(), 'prepare');
    expect(q.getLatestPlanEvent(sessionId)).toBeNull();
    const sql = prepare.mock.calls.map(([s]) => s);
    prepare.mockRestore();
    expect(sql.some(s => s.includes('plan_reset'))).toBe(true);
    expect(sql.filter(s => s.includes('chat_events'))).toHaveLength(1);
  });

  it('uses the two partial indexes for pre-upgrade chats, never a walk of the session', async () => {
    const { q, sessionId } = await seed();
    const { getRawDb } = await import('@/lib/db');
    const db = getRawDb();
    const prepare = vi.spyOn(db, 'prepare');
    q.getLatestPlanEvent(sessionId);
    const sql = prepare.mock.calls.map(([s]) => s).find((s) => s.includes('"chat_events"') && s.includes('INDEXED BY'));
    const recall = prepare.mock.calls.map(([s]) => s).find((s) => s.includes('INDEXED BY idx_chat_events_recall'))!;
    prepare.mockRestore();
    expect(sql).toBeDefined();
    const params = Array((sql!.match(/\?/g) ?? []).length).fill('x');
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]).map((r) => r.detail);
    expect(plan.some((line) => /^SEARCH chat_events USING (COVERING )?INDEX idx_chat_events_plan \(session_id=\?\)$/.test(line))).toBe(true);
    expect(plan).toContain('SEARCH chat_events USING INTEGER PRIMARY KEY (rowid=?)');
    expect(plan.some((line) => /SCAN chat_events|idx_chat_events_session/.test(line))).toBe(false);
    const reads = db.prepare(`EXPLAIN QUERY PLAN ${recall}`).all(...Array((recall.match(/\?/g) ?? []).length).fill('x')) as { detail: string }[];
    expect(reads.map((r) => r.detail)).toEqual([expect.stringContaining('SEARCH chat_events USING INDEX idx_chat_events_recall (session_id=?)')]);
  });
});
