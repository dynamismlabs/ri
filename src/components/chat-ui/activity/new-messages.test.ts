import type { ChatEventRecord } from '@/lib/api/dto/records';
import { describe, expect, it } from 'vitest';

import { newMessagesAnchor } from './new-messages';
import { buildTranscriptNodes } from './transcript-grouping';

/** Events one second apart from 00:00:01, so `at(n)` is the moment of event n. */
let seq = 0;
function ev(source: string, extra: Partial<ChatEventRecord> & { fromSchedule?: unknown } = {}): ChatEventRecord {
  seq++;
  return { id: `e${seq}`, source, createdAt: at(seq), content: source === 'agent' ? 'reply' : null, toolName: null, senderSessionId: null, ...extra } as ChatEventRecord;
}
const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
const condensed = (events: ChatEventRecord[]) => buildTranscriptNodes(events, { isRunning: false, density: 'condensed' });
const full = (events: ChatEventRecord[]) => buildTranscriptNodes(events, { isRunning: false, density: 'full' });

describe('newMessagesAnchor', () => {
  it('goes above the first reply after the last read', () => {
    seq = 0;
    const events = [ev('user'), ev('agent'), ev('user'), ev('agent'), ev('agent')];
    expect(newMessagesAnchor(full(events), at(3))).toBe('e4');
  });

  it('puts the person’s own message above the line, not under it', () => {
    seq = 0;
    // Read at 2, then they sent at 3 (a send while the chat was already read
    // doesn't move the receipt) and the agent answered.
    const events = [ev('user'), ev('agent'), ev('user'), ev('agent')];
    expect(newMessagesAnchor(full(events), at(2))).toBe('e4');
  });

  it('counts a message from another chat or a schedule as new', () => {
    seq = 0;
    const fromChat = [ev('user'), ev('agent'), ev('user', { senderSessionId: 'other-chat' }), ev('agent')];
    expect(newMessagesAnchor(full(fromChat), at(2))).toBe('e3');
    seq = 0;
    const fromSchedule = [ev('user'), ev('agent'), ev('user', { fromSchedule: { name: 'Morning', triggerId: 't' } }), ev('agent')];
    expect(newMessagesAnchor(full(fromSchedule), at(2))).toBe('e3');
  });

  it('goes above a folded group when new steps are inside it', () => {
    seq = 0;
    // Read at 3, mid-turn: the steps at 4 and 5 fold into the group with the
    // step at 3, so the line goes above the group.
    const events = [ev('user'), ev('agent'), ev('tool_call'), ev('tool_call'), ev('tool_result'), ev('agent')];
    const nodes = condensed(events);
    expect(nodes.map((n) => n.kind)).toEqual(['event', 'event', 'group', 'event']);
    expect(newMessagesAnchor(nodes, at(3))).toBe('e3');
  });

  it('skips a files footer, which has no time of its own', () => {
    seq = 0;
    const events = [ev('user'), ev('tool_call', { toolName: 'Write', toolInput: { file_path: '/a.ts', content: 'x' } }), ev('agent'), ev('user'), ev('agent')];
    const nodes = condensed(events);
    expect(nodes.some((n) => n.kind === 'files')).toBe(true);
    expect(newMessagesAnchor(nodes, at(3))).toBe('e5');
  });

  it('draws nothing when nothing is new', () => {
    seq = 0;
    const events = [ev('user'), ev('agent')];
    expect(newMessagesAnchor(full(events), at(2))).toBeNull();
    expect(newMessagesAnchor(full(events), at(9))).toBeNull();
  });

  it('draws nothing when the chat was read on arrival', () => {
    seq = 0;
    expect(newMessagesAnchor(full([ev('user'), ev('agent'), ev('agent')]), null)).toBeNull();
  });

  it('draws nothing above the first row, where it would separate nothing', () => {
    seq = 0;
    // Never read, or a loaded page that's all new.
    const events = [ev('agent'), ev('agent')];
    expect(newMessagesAnchor(full(events), '1970-01-01T00:00:00.000Z')).toBeNull();
    expect(newMessagesAnchor(full(events), at(0))).toBeNull();
  });

  it('compares the two stored timestamp shapes as instants', () => {
    seq = 0;
    // Event times from SQLite's datetime('now') and an ISO receipt: a plain
    // string compare would call 00:00:03 older than 00:00:02.500Z.
    const events = [
      ev('user', { createdAt: '2026-01-01 00:00:01' }),
      ev('agent', { createdAt: '2026-01-01 00:00:02' }),
      ev('agent', { createdAt: '2026-01-01 00:00:03' }),
    ];
    expect(newMessagesAnchor(full(events), '2026-01-01T00:00:02.500Z')).toBe('e3');
  });
});
