import { describe, expect, it } from 'vitest';
import { toChatEventDTO } from '@/lib/api/dto/chat-event';
import type { ChatEventRecord } from '@/db/types';
import { scheduleOrigin, withoutScheduleHeader } from './schedule-message';

const message = '[from trigger Check on progress (01a2-trigger)]\n\nCheck on progress and keep going.';

describe("a schedule's message", () => {
  it('names the schedule that sent it, and reads without its header', () => {
    expect(scheduleOrigin(message)).toEqual({ name: 'Check on progress', triggerId: '01a2-trigger' });
    expect(withoutScheduleHeader(message)).toBe('Check on progress and keep going.');
    expect(scheduleOrigin('An ordinary message')).toBeNull();
  });

  it('is lifted onto the DTO for the transcript and History', () => {
    const row = { id: 'e', sessionId: 'chat', role: 'user', source: 'user', content: message, raw: null, attachments: [], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' } as unknown as ChatEventRecord;
    expect(toChatEventDTO(row).fromSchedule).toEqual({ name: 'Check on progress', triggerId: '01a2-trigger' });
    expect(toChatEventDTO({ ...row, source: 'agent' } as ChatEventRecord).fromSchedule).toBeUndefined();
  });
});
