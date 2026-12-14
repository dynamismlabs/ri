import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import { mergeChatPads } from './workstream-pads';

describe('mergeChatPads', () => {
  it('moves a single chat pad as it is', () => {
    expect(mergeChatPads(null, [{ label: 'Build it', pad: 'Ask about the fence quote' }])).toBe('Ask about the fence quote');
  });

  it('puts each tab name above its part when a workstream had several, in tab order', () => {
    expect(mergeChatPads(null, [
      { label: 'Garden planner', pad: 'Water the tomatoes twice?' },
      { label: '  ', pad: 'Seeds for spring as well?' },
      { label: 'Empty', pad: ' \n ' },
    ])).toBe('**Garden planner**\n\nWater the tomatoes twice?\n\n**Untitled chat**\n\nSeeds for spring as well?');
  });

  it('keeps what the workstream already holds first, and changes nothing when the chats hold only whitespace', () => {
    expect(mergeChatPads('Already here', [{ label: 'Tab', pad: 'From the tab' }])).toBe('Already here\n\nFrom the tab');
    expect(mergeChatPads('Already here', [{ label: 'Tab', pad: '\n' }])).toBe('Already here');
    expect(mergeChatPads(null, [{ label: 'Tab', pad: '  ' }])).toBeNull();
  });
});

describe('moveChatPadsToWorkstreams', () => {
  let home: TestHome;
  beforeEach(async () => { home = await createTestHome({ prefix: 'ri-workstream-pads-' }); });
  afterEach(async () => { await home.cleanup(); });

  it('moves every pad an older version left on a chat into its workstream, clears it, and does nothing the next time', async () => {
    const q = await import('@/lib/db/queries');
    const { getRawDb } = await import('@/lib/db');
    const { moveChatPadsToWorkstreams } = await import('./workstream-pads');
    const ws = q.createWorkspace({ name: 'Pads', cwd: home.root, isGit: false, filesToCopy: [], collapsed: false, skipLiveConfirm: false, browserEnabled: false });
    const one = q.createExecutionWithChat({ workspaceId: ws.id, harness: 'claude', label: 'First tab' }).session;
    const second = q.createChatSession({ harness: 'codex', type: 'execution', status: 'active', label: 'Second tab', workspaceId: ws.id, executionId: one.executionId, createdAt: '2999-01-01T00:00:00.000Z' });
    const other = q.createExecutionWithChat({ workspaceId: ws.id, harness: 'claude', label: 'Other work' }).session;
    const blank = q.createExecutionWithChat({ workspaceId: ws.id, harness: 'claude', label: 'Blank' }).session;
    const main = q.createChatSession({ harness: 'claude', type: 'coordinator' });

    const sqlite = getRawDb();
    const leave = sqlite.prepare('UPDATE chat_sessions SET scratch_pad = ? WHERE id = ?');
    leave.run('Water the tomatoes twice?', one.id);
    leave.run('Seeds for spring as well?', second.id);
    leave.run('Ask for the review', other.id);
    leave.run('  \n', blank.id);
    leave.run('Nowhere to go', main.id);

    sqlite.transaction(() => moveChatPadsToWorkstreams(sqlite)).immediate();

    expect(q.getExecution(one.executionId!)?.scratchPad).toBe('**First tab**\n\nWater the tomatoes twice?\n\n**Second tab**\n\nSeeds for spring as well?');
    expect(q.getExecution(other.executionId!)?.scratchPad).toBe('Ask for the review');
    expect(q.getExecution(blank.executionId!)?.scratchPad).toBeNull();
    // Every tab of a workstream reads the same pad.
    expect(q.getSessionScratchPad(one.id)).toBe(q.getSessionScratchPad(second.id));
    // Moved pads leave their chats. A chat with no workstream keeps its pad, unread.
    const left = sqlite.prepare('SELECT id, scratch_pad AS pad FROM chat_sessions WHERE scratch_pad IS NOT NULL').all();
    expect(left).toEqual([{ id: main.id, pad: 'Nowhere to go' }]);
    expect(q.getSessionScratchPad(main.id)).toBeNull();

    q.updateExecution(other.executionId!, { scratchPad: 'Edited since' });
    sqlite.transaction(() => moveChatPadsToWorkstreams(sqlite)).immediate();
    expect(q.getExecution(other.executionId!)?.scratchPad).toBe('Edited since');
    expect(q.getExecution(one.executionId!)?.scratchPad).toContain('**Second tab**');
  });
});
