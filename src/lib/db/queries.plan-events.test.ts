/**
 * `listPlanEvents`: a chat's stored plans for the plan box. The latest plan
 * can sit far behind the loaded transcript page once subagents stream their
 * steps, so it is read through its own partial index, never a session walk.
 * Rows go through `parseStreamEvent`, as in the app.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { APP_SHORT_ID } from '@/constants/app';

describe('listPlanEvents', () => {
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

  it('stores a plan as a system row the transcript skips', async () => {
    const { q, sessionId } = await seed();
    const rows = q.listPlanEvents(sessionId);
    expect(rows.map((r) => [r.source, r.content])).toEqual([['system', 'plan'], ['system', 'plan']]);
  });

  it('returns this chat\'s plans only, oldest first, with their steps', async () => {
    const { q, sessionId } = await seed();
    const { planSnapshots } = await import('@/lib/executions/plan');
    const snapshots = planSnapshots(q.listPlanEvents(sessionId));
    expect(snapshots.map((s) => s.steps.map((x) => `${x.title}:${x.status}`))).toEqual([
      ['Find it:in_progress', 'Fix it:pending'],
      ['Find it:completed', 'Fix it:in_progress'],
    ]);
    expect(snapshots[1]!.explanation).toBe('Found the cause');
  });

  it('ships only the plan to the browser', async () => {
    const { q, sessionId } = await seed();
    const { toChatEventDTOs } = await import('@/lib/api/dto/chat-event');
    const [first] = toChatEventDTOs(q.listPlanEvents(sessionId));
    expect(first!.raw).toEqual({ steps: [step('Find it', 'in_progress'), step('Fix it', 'pending')], explanation: null });
  });

  it('reads through the plan index only, never a walk of the session', async () => {
    const { q, sessionId } = await seed();
    const { getRawDb } = await import('@/lib/db');
    const db = getRawDb();
    const prepare = vi.spyOn(db, 'prepare');
    q.listPlanEvents(sessionId);
    const sql = prepare.mock.calls.map(([s]) => s).find((s) => s.includes('"chat_events"') && s.includes('INDEXED BY'));
    prepare.mockRestore();
    expect(sql).toBeDefined();
    const params = Array((sql!.match(/\?/g) ?? []).length).fill('x');
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]).map((r) => r.detail);
    expect(plan.some((line) => /^SEARCH chat_events USING (COVERING )?INDEX idx_chat_events_plan \(session_id=\?\)$/.test(line))).toBe(true);
    expect(plan).toContain('SEARCH chat_events USING INTEGER PRIMARY KEY (rowid=?)');
    expect(plan.some((line) => /SCAN chat_events|idx_chat_events_session/.test(line))).toBe(false);
  });

  it('keeps the newest plans when a chat has written more than it reads', async () => {
    const { q, sessionId } = await seed();
    const { parseStreamEvent } = await import('@/lib/runner/parse');
    for (let i = 0; i < 505; i++) {
      const input = parseStreamEvent(sessionId, {
        type: 'plan', steps: [step(`Step ${i}`, 'pending')], explanation: null,
        providerType: 'claude', sessionId: 'native', messageId: null, eventId: null, turnId: null, parentToolCallId: null, raw: {},
        timestamp: `2026-12-08T11:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
      } as never);
      q.insertChatEvent(input!);
    }
    const rows = q.listPlanEvents(sessionId);
    expect(rows).toHaveLength(500);
    const { planSnapshots } = await import('@/lib/executions/plan');
    const titles = planSnapshots(rows).map((s) => s.steps[0]!.title);
    expect(titles.at(-1)).toBe('Step 504');
    expect(titles[0]).toBe('Step 5');
  });
});
