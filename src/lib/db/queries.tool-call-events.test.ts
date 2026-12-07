/**
 * `listToolCallEvents`: the lookup that lets the transcript draw a subagent's
 * launch row when its steps are on the loaded page but the launch is further
 * back, so the steps nest inside the subagent instead of spilling into the
 * main feed.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { APP_SHORT_ID } from '@/constants/app';

describe('listToolCallEvents', () => {
  let tmpDir: string;
  const appRootEnv = `${APP_SHORT_ID.toUpperCase()}_ROOT`;
  const dbPathEnv = `${APP_SHORT_ID.toUpperCase()}_DB_PATH`;
  const mirrorDisabledEnv = `${APP_SHORT_ID.toUpperCase()}_MIRROR_DISABLED`;
  const saveEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-queries-tool-calls-'));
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

  async function seed() {
    const q = await import('@/lib/db/queries');
    const session = q.createChatSession({ harness: 'claude', type: 'execution', userId: 'local' });
    const other = q.createChatSession({ harness: 'claude', type: 'execution', userId: 'local' });
    let n = 0;
    const at = () => `2026-01-01T00:00:${String(++n).padStart(2, '0')}.000Z`;
    const add = (sessionId: string, source: string, fields: Record<string, unknown>) => {
      const row = q.insertChatEvent({ sessionId, role: source === 'tool_result' ? 'tool' : 'assistant', source, createdAt: at(), ...fields } as never);
      expect(row).not.toBeNull();
      return row!;
    };
    // A subagent that started its own subagent, then a long stretch of work.
    const outer = add(session.id, 'tool_call', { toolName: 'Agent', externalToolCallId: 'agent_1', toolInput: { prompt: 'Review' } });
    const outerResult = add(session.id, 'tool_result', { externalToolCallId: 'agent_1', content: 'Async agent launched' });
    const inner = add(session.id, 'tool_call', { toolName: 'Agent', externalToolCallId: 'agent_2', externalParentToolCallId: 'agent_1', toolInput: { prompt: 'Check one file' } });
    for (let i = 0; i < 5; i++) add(session.id, 'agent', { content: `step ${i}`, externalParentToolCallId: 'agent_2' });
    // The same call id in another chat.
    add(other.id, 'tool_call', { toolName: 'Agent', externalToolCallId: 'agent_2', toolInput: { prompt: 'Elsewhere' } });
    return { q, sessionId: session.id, outer, outerResult, inner };
  }

  it('returns the calls asked for, their results and the calls they were nested under, oldest first', async () => {
    const { q, sessionId, outer, outerResult, inner } = await seed();
    expect(q.listToolCallEvents(sessionId, ['agent_2']).map((r) => r.id)).toEqual([outer.id, outerResult.id, inner.id]);
  });

  it('only returns this chat’s rows, and nothing for no ids or unknown ids', async () => {
    const { q, sessionId } = await seed();
    expect(q.listToolCallEvents(sessionId, ['agent_2']).every((r) => r.sessionId === sessionId)).toBe(true);
    expect(q.listToolCallEvents(sessionId, [])).toEqual([]);
    expect(q.listToolCallEvents(sessionId, ['nope'])).toEqual([]);
  });

  it('reads through the tool call id index, never the session', async () => {
    const { q, sessionId } = await seed();
    const { getRawDb } = await import('@/lib/db');
    const db = getRawDb();
    const prepare = vi.spyOn(db, 'prepare');
    q.listToolCallEvents(sessionId, ['agent_2']);
    const sqls = prepare.mock.calls.map(([s]) => s).filter((s) => s.includes('"chat_events"'));
    prepare.mockRestore();
    expect(sqls.length).toBeGreaterThan(0);
    for (const sql of sqls) {
      const params = Array((sql.match(/\?/g) ?? []).length).fill('x');
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]).map((r) => r.detail);
      expect(plan).toEqual(['SEARCH chat_events USING INDEX idx_chat_events_tool_call_id (external_tool_call_id=?)']);
    }
  });
});
