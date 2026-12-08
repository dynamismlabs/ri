import { describe, expect, it } from 'vitest';
import { dayOfMonth, formatClock, formatTimeRange } from './dates';
import { eventTitleLines } from './layout';

const at = (hhmm: string, date = '2026-12-08') => `${date}T${hhmm}:00`;

describe('card time labels', () => {
  it('drops :00 and names AM or PM', () => {
    expect(formatClock(at('09:00'))).toBe('9 AM');
    expect(formatClock(at('12:45'))).toBe('12:45 PM');
    expect(formatClock(at('00:30'))).toBe('12:30 AM');
  });

  it('says AM or PM once when both ends share it', () => {
    expect(formatTimeRange(at('09:00'), at('10:00'))).toBe('9 to 10 AM');
    expect(formatTimeRange(at('12:45'), at('13:45'))).toBe('12:45 to 1:45 PM');
    expect(formatTimeRange(at('08:00'), at('15:00'))).toBe('8 AM to 3 PM');
  });

  it('names both halves when a meeting runs into the next day', () => {
    expect(formatTimeRange(at('21:00'), at('09:00', '2026-12-09'))).toBe('9 PM to 9 AM');
    expect(formatTimeRange(at('20:00'), at('21:00', '2026-12-09'))).toBe('8 PM to 9 PM');
  });

  it('reads the day of the month from the date', () => {
    expect(dayOfMonth('2026-12-08')).toBe(8);
  });
});

describe('eventTitleLines', () => {
  // The week grid's hour is 2.75rem (44px), Day's 3rem (48px).
  it('puts a short meeting on one line with its start time', () => {
    expect(eventTitleLines(30, 2.75)).toBe(0);
    expect(eventTitleLines(45, 2.75)).toBe(0);
  });

  it('gives an hour a title line and a time line', () => {
    expect(eventTitleLines(60, 2.75)).toBe(1);
    expect(eventTitleLines(60, 3)).toBe(1);
  });

  it('wraps a long title across the height a long meeting has', () => {
    expect(eventTitleLines(90, 2.75)).toBe(2);
    expect(eventTitleLines(180, 2.75)).toBe(7);
  });
});
