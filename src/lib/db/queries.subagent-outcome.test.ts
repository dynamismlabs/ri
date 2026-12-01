import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_SHORT_ID } from '@/constants/app';

/**
 * `last_outcome_event_at` is the "there is output you haven't seen" signal —
 * it drives the rail's Unread bucket, the header's Respond state, and the
 * coordinator's "what needs my attention".
 *
 * A subagent narrating to its own caller is not the session answering the
 * user. Before attribution existed, a fan-out of research subagents bumped
 * this on every line they spoke, so a session the user had just opened
 * flipped back to unread seconds later, over and over, for as long as the
 * subagents ran.
 */
describe('subagent events and the unread signal', () => {
  let directory: string;
  const dbEnv = `${APP_SHORT_ID.toUpperCase()}_DB_PATH`;
  const rootEnv = `${APP_SHORT_ID.toUpperCase()}_ROOT`;
  const previous: Record<string, string | undefined> = {};

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-subagent-outcome-'));
    previous[dbEnv] = process.env[dbEnv];
    previous[rootEnv] = process.env[rootEnv];
    process.env[dbEnv] = path.join(directory, 'data.db');
    process.env[rootEnv] = directory;
    vi.resetModules();
  });

  afterEach(() => {
    for (const key of [dbEnv, rootEnv]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const LAUNCH_CALL_ID = 'toolu_014YX2';

  async function setup() {
    const queries = await import('./queries');
    const session = queries.createChatSession({
      harness: 'claude',
      type: 'execution',
      userId: 'local',
    });
    // The `Agent` launch always precedes its children on the stream, and the
    // gate resolves the parent tool by name — so the row has to be there.
    queries.insertChatEvent({
      sessionId: session.id,
      role: 'assistant',
      source: 'tool_call',
      toolName: 'Agent',
      toolInput: { description: 'Find playbank page implementation' },
      externalToolCallId: LAUNCH_CALL_ID,
      createdAt: '2026-08-25T12:18:30.000Z',
    });
    return { queries, sessionId: session.id };
  }

  it('bumps the outcome for the session\'s own reply', async () => {
    const { queries, sessionId } = await setup();
    queries.insertChatEvent({
      sessionId,
      role: 'assistant',
      source: 'agent',
      content: 'Done, all tests pass.',
      createdAt: '2026-08-25T12:30:00.000Z',
    });
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBe(
      '2026-08-25T12:30:00.000Z',
    );
  });

  it('does not bump the outcome for a subagent line', async () => {
    const { queries, sessionId } = await setup();
    queries.insertChatEvent({
      sessionId,
      role: 'assistant',
      source: 'agent',
      content: "I'll explore the app to understand the playbank...",
      externalParentToolCallId: LAUNCH_CALL_ID,
      createdAt: '2026-08-25T12:18:33.394Z',
    });
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBeNull();
  });

  it('leaves an already-read session read while subagents narrate', async () => {
    // The exact live regression: the main agent replies, the user reads it,
    // then background subagents keep talking. The session must stay read.
    const { queries, sessionId } = await setup();
    queries.insertChatEvent({
      sessionId,
      role: 'assistant',
      source: 'agent',
      content: "I've launched four parallel research agents.",
      createdAt: '2026-08-25T12:18:31.000Z',
    });
    for (const [i, line] of [
      "I'll explore the app...",
      'Let me read the core files.',
      'I have the complete picture. Here is my report...',
    ].entries()) {
      queries.insertChatEvent({
        sessionId,
        role: 'assistant',
        source: 'agent',
        content: line,
        externalParentToolCallId: LAUNCH_CALL_ID,
        createdAt: `2026-08-25T12:19:${String(40 + i).padStart(2, '0')}.000Z`,
      });
    }
    // Outcome is still pinned to the main agent's reply, not the subagents'.
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBe(
      '2026-08-25T12:18:31.000Z',
    );
  });

  it('still bumps once the main agent resumes after the subagents finish', async () => {
    const { queries, sessionId } = await setup();
    queries.insertChatEvent({
      sessionId,
      role: 'assistant',
      source: 'agent',
      content: 'subagent chatter',
      externalParentToolCallId: LAUNCH_CALL_ID,
      createdAt: '2026-08-25T12:19:47.000Z',
    });
    queries.insertChatEvent({
      sessionId,
      role: 'assistant',
      source: 'agent',
      content: 'Server done. Now the client.',
      createdAt: '2026-08-25T12:26:09.000Z',
    });
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBe(
      '2026-08-25T12:26:09.000Z',
    );
  });

  it('keeps subagent work in the activity signal that drives sort order', async () => {
    // Only the "needs you" signal is scoped to the top-level actor. A session
    // whose subagents are grinding away is still actively working and must
    // not sink in the rail.
    const { queries, sessionId } = await setup();
    const before = queries.getChatSession(sessionId)?.lastActivityAt ?? null;
    expect(before).not.toBeNull();
    // `bumpSessionActivity` is monotonic (`max(existing, at)`), so the event
    // has to be newer than session creation for the bump to be observable.
    const at = new Date(Date.parse(before!) + 1000).toISOString();
    queries.insertChatEvent({
      sessionId,
      role: 'assistant',
      source: 'agent',
      content: 'subagent chatter',
      externalParentToolCallId: LAUNCH_CALL_ID,
      createdAt: at,
    });
    const after = queries.getChatSession(sessionId)?.lastActivityAt ?? null;
    expect(after).toBe(at);
    // ...and it still did not count as output the user is waiting on.
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBeNull();
  });
});

describe('the outcome gate keys on the parent tool, not the tag', () => {
  let directory: string;
  const dbEnv = `${APP_SHORT_ID.toUpperCase()}_DB_PATH`;
  const rootEnv = `${APP_SHORT_ID.toUpperCase()}_ROOT`;
  const previous: Record<string, string | undefined> = {};

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-outcome-parent-'));
    previous[dbEnv] = process.env[dbEnv];
    previous[rootEnv] = process.env[rootEnv];
    process.env[dbEnv] = path.join(directory, 'data.db');
    process.env[rootEnv] = directory;
    vi.resetModules();
  });

  afterEach(() => {
    for (const key of [dbEnv, rootEnv]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });

  async function sessionWithLaunch(toolName: string, callId: string) {
    const queries = await import('./queries');
    const session = queries.createChatSession({
      harness: 'claude',
      type: 'execution',
      userId: 'local',
    });
    queries.insertChatEvent({
      sessionId: session.id,
      role: 'assistant',
      source: 'tool_call',
      toolName,
      externalToolCallId: callId,
      createdAt: '2026-08-25T12:00:00.000Z',
    });
    return { queries, sessionId: session.id };
  }

  it('bumps for text emitted under a Skill, since that is the session speaking', async () => {
    const { queries, sessionId } = await sessionWithLaunch('Skill', 'toolu_skill');
    queries.insertChatEvent({
      sessionId,
      role: 'assistant',
      source: 'agent',
      content: 'Here is the result.',
      externalParentToolCallId: 'toolu_skill',
      createdAt: '2026-08-25T12:06:00.000Z',
    });
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBe(
      '2026-08-25T12:06:00.000Z',
    );
  });
});

/**
 * A finished background task arrives as a top-level `background_task` row,
 * whoever ran it. Only a subagent the session started is handing a result
 * back to the session. A shell command (Claude reports every command a
 * subagent runs this way) or a subagent's own subagent reports to the agent,
 * which wakes and answers. Counting those marked a chat unread every few
 * seconds for as long as its subagents worked, with nothing new to read, and
 * leaving it never read it, since output had landed during the visit.
 */
describe('finished background tasks and the unread signal', () => {
  let directory: string;
  const dbEnv = `${APP_SHORT_ID.toUpperCase()}_DB_PATH`;
  const rootEnv = `${APP_SHORT_ID.toUpperCase()}_ROOT`;
  const previous: Record<string, string | undefined> = {};

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-background-outcome-'));
    previous[dbEnv] = process.env[dbEnv];
    previous[rootEnv] = process.env[rootEnv];
    process.env[dbEnv] = path.join(directory, 'data.db');
    process.env[rootEnv] = directory;
    vi.resetModules();
  });

  afterEach(() => {
    for (const key of [dbEnv, rootEnv]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });

  type Queries = typeof import('./queries');

  async function chat() {
    const queries = await import('./queries');
    const session = queries.createChatSession({ harness: 'claude', type: 'execution', userId: 'local' });
    return { queries, sessionId: session.id };
  }

  function launch(queries: Queries, sessionId: string, toolName: string, callId: string, parentCallId: string | null, at: string) {
    queries.insertChatEvent({
      sessionId,
      role: 'assistant',
      source: 'tool_call',
      toolName,
      externalToolCallId: callId,
      externalParentToolCallId: parentCallId,
      createdAt: at,
    });
  }

  /** A terminal task row as the runner stores it (agentex's normalized event on `raw`). */
  function finished(
    queries: Queries,
    sessionId: string,
    task: { taskId: string; taskType: string; toolUseId: string | null; summary: string },
    at: string,
  ) {
    return queries.insertChatEvent({
      sessionId,
      role: 'system',
      source: 'background_task',
      content: task.summary,
      createdAt: at,
      raw: {
        type: 'background_task',
        taskId: task.taskId,
        taskType: task.taskType,
        phase: 'completed',
        status: 'completed',
        description: task.summary,
        summary: task.summary,
        parentTaskId: null,
        toolUseId: task.toolUseId,
        report: { summary: task.summary, outputFile: null, usage: null },
        providerType: 'claude',
      },
    });
  }

  it('does not mark the chat unread when a shell command the agent ran finishes', async () => {
    const { queries, sessionId } = await chat();
    launch(queries, sessionId, 'Bash', 'toolu_bash', null, '2026-12-01T21:40:00.000Z');
    finished(queries, sessionId, { taskId: 'b1', taskType: 'process', toolUseId: 'toolu_bash', summary: 'Run the build' }, '2026-12-01T21:41:00.000Z');
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBeNull();
  });

  it('keeps a read chat read while its subagent runs commands (the live case)', async () => {
    const { queries, sessionId } = await chat();
    launch(queries, sessionId, 'Agent', 'toolu_agent', null, '2026-12-01T21:40:58.000Z');
    queries.insertChatEvent({ sessionId, role: 'assistant', source: 'agent', content: 'Two agents are building it.', createdAt: '2026-12-01T21:46:39.000Z' });
    queries.insertChatEvent({ sessionId, role: 'system', source: 'result', content: null, createdAt: '2026-12-01T21:46:39.500Z' });
    queries.updateChatSession(sessionId, { lastViewedAt: '2026-12-01T21:47:00.000Z' });
    for (const [i, summary] of ['Run current prices Worker tests', 'Rerun price, docs and MCP parity Worker tests', 'Replace provisional with revisable'].entries()) {
      launch(queries, sessionId, 'Bash', `toolu_sub_bash_${i}`, 'toolu_agent', `2026-12-01T21:5${i}:00.000Z`);
      finished(queries, sessionId, { taskId: `p${i}`, taskType: 'process', toolUseId: `toolu_sub_bash_${i}`, summary }, `2026-12-01T21:5${i}:30.000Z`);
    }
    const row = queries.getChatSession(sessionId)!;
    expect(row.lastOutcomeEventAt).toBe('2026-12-01T21:46:39.500Z');
    const { isSessionUnread } = await import('@/lib/utils/session-sort');
    expect(isSessionUnread(row)).toBe(false);
  });

  it('marks the chat unread when a subagent the agent started reports back', async () => {
    const { queries, sessionId } = await chat();
    launch(queries, sessionId, 'Agent', 'toolu_agent', null, '2026-12-01T21:40:00.000Z');
    finished(queries, sessionId, { taskId: 'a1', taskType: 'subagent', toolUseId: 'toolu_agent', summary: 'The alerting follow-up is pushed.' }, '2026-12-01T21:54:35.000Z');
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBe('2026-12-01T21:54:35.000Z');
  });

  it('counts a subagent continued with SendMessage, which reports back again', async () => {
    const { queries, sessionId } = await chat();
    launch(queries, sessionId, 'SendMessage', 'toolu_send', null, '2026-12-01T21:46:16.000Z');
    finished(queries, sessionId, { taskId: 'a1', taskType: 'subagent', toolUseId: 'toolu_send', summary: 'Done again.' }, '2026-12-01T21:54:35.000Z');
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBe('2026-12-01T21:54:35.000Z');
  });

  it('does not count a subagent that another subagent started', async () => {
    const { queries, sessionId } = await chat();
    launch(queries, sessionId, 'Agent', 'toolu_outer', null, '2026-12-01T20:35:15.000Z');
    launch(queries, sessionId, 'Agent', 'toolu_review', 'toolu_outer', '2026-12-01T21:37:47.000Z');
    finished(queries, sessionId, { taskId: 'a2', taskType: 'subagent', toolUseId: 'toolu_review', summary: 'I found one real bug.' }, '2026-12-01T21:49:15.000Z');
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBeNull();
  });

  it('counts a subagent started inside a Skill, which runs as the session', async () => {
    const { queries, sessionId } = await chat();
    launch(queries, sessionId, 'Skill', 'toolu_skill', null, '2026-12-01T21:00:00.000Z');
    launch(queries, sessionId, 'Agent', 'toolu_agent', 'toolu_skill', '2026-12-01T21:00:01.000Z');
    finished(queries, sessionId, { taskId: 'a3', taskType: 'subagent', toolUseId: 'toolu_agent', summary: 'Research done.' }, '2026-12-01T21:05:00.000Z');
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBe('2026-12-01T21:05:00.000Z');
  });

  it('counts a Codex subagent, which names no launching call', async () => {
    const { queries, sessionId } = await chat();
    finished(queries, sessionId, { taskId: 'thread-1', taskType: 'subagent', toolUseId: null, summary: 'Inspection complete' }, '2026-12-01T21:05:00.000Z');
    expect(queries.getChatSession(sessionId)?.lastOutcomeEventAt).toBe('2026-12-01T21:05:00.000Z');
  });

  it('finds launching calls through the tool call index, never by reading the whole chat', async () => {
    const { queries, sessionId } = await chat();
    launch(queries, sessionId, 'Agent', 'toolu_agent', null, '2026-12-01T21:40:00.000Z');
    const { getRawDb } = await import('./index');
    const db = getRawDb();
    const prepare = vi.spyOn(db, 'prepare');
    queries.insertChatEvent({ sessionId, role: 'assistant', source: 'agent', content: 'nested', externalParentToolCallId: 'toolu_agent', createdAt: '2026-12-01T21:41:00.000Z' });
    const lookup = prepare.mock.calls.map(([q]) => q).find((q) => q.includes('"external_tool_call_id" = ?'));
    prepare.mockRestore();
    expect(lookup).toBeDefined();
    const params = Array<null>(lookup!.split('?').length - 1).fill(null);
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${lookup}`).all(...params) as { detail: string }[]).map((r) => r.detail);
    expect(plan).toEqual(['SEARCH chat_events USING INDEX idx_chat_events_tool_call_id (external_tool_call_id=?)']);
  });
});
