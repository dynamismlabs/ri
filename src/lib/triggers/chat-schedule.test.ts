import { describe, expect, it } from 'vitest';
import { chatRepeatInput } from './chat-schedule';

describe('chatRepeatInput', () => {
  it('sends each run into this chat, in the person\'s time zone', () => {
    expect(chatRepeatInput('chat-1', '  Check on the deploy\nand keep going ', { kind: 'every', intervalSeconds: 3600 }, 'America/Denver')).toEqual({
      name: 'Check on the deploy',
      prompt: 'Check on the deploy\nand keep going',
      targetKind: 'session',
      targetSessionId: 'chat-1',
      kind: 'every',
      intervalSeconds: 3600,
      cronExpression: null,
      runAt: null,
      timezone: 'America/Denver',
    });
  });

  it('carries a cron repeat, and keeps names short', () => {
    const input = chatRepeatInput('chat-1', 'x'.repeat(80), { kind: 'cron', cronExpression: '0 9 * * 1-5' }, 'UTC');
    expect(input).toMatchObject({ kind: 'cron', cronExpression: '0 9 * * 1-5', intervalSeconds: null });
    expect(input.name).toHaveLength(60);
    expect(input.name.endsWith('…')).toBe(true);
  });
});
