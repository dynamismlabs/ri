import { describe, expect, it } from 'vitest';
import { REPEAT_PRESETS, customRepeatChoice, describeRepeat, looksLikeRepeat, parseRepeat, repeatHint } from './send-later-repeat';

describe('repeat presets', () => {
  it('start with every hour, weekday mornings and Mondays', () => {
    expect(REPEAT_PRESETS.map((preset) => [preset.label, describeRepeat(preset.repeat)])).toEqual([
      ['Every hour', 'Every hour'],
      ['Weekday mornings', 'Weekdays at 9:00 AM'],
      ['Every Monday', 'Mondays at 9:00 AM'],
    ]);
  });

  it('say when they go next, or at what time of day', () => {
    const now = new Date(2026, 11, 1, 15, 52);
    expect(repeatHint({ kind: 'every', intervalSeconds: 3600 }, now)).toBe('next 4:52 PM');
    expect(repeatHint({ kind: 'cron', cronExpression: '0 9 * * 1-5' }, now)).toBe('9:00 AM');
  });
});

describe('Custom', () => {
  it('runs between hours on chosen days as a cron expression', () => {
    expect(customRepeatChoice({ every: 2, unit: 'hours', from: 9, to: 18, days: [1, 2, 3, 4, 5] }))
      .toEqual({ kind: 'cron', cronExpression: '0 9-17/2 * * 1-5' });
    expect(customRepeatChoice({ every: 30, unit: 'minutes', from: 8, to: 12, days: [0, 6] }))
      .toEqual({ kind: 'cron', cronExpression: '*/30 8-11 * * 0,6' });
  });

  it('is a plain interval when it runs all day, every day', () => {
    expect(customRepeatChoice({ every: 3, unit: 'hours', from: 0, to: 24, days: [0, 1, 2, 3, 4, 5, 6] }))
      .toEqual({ kind: 'every', intervalSeconds: 3 * 3600 });
  });

  it('reads back in plain words', () => {
    expect(describeRepeat(customRepeatChoice({ every: 2, unit: 'hours', from: 9, to: 18, days: [1, 2, 3, 4, 5] })))
      .toBe('Every 2 hours, 9 AM to 6 PM, weekdays');
    expect(describeRepeat(customRepeatChoice({ every: 30, unit: 'minutes', from: 8, to: 12, days: [0, 6] })))
      .toBe('Every 30 minutes, 8 AM to noon, weekends');
    expect(describeRepeat({ kind: 'cron', cronExpression: '0 9 * * 1,3' })).toBe('Mon, Wed at 9:00 AM');
  });

  it('falls back to the Schedules wording for a schedule made elsewhere', () => {
    expect(describeRepeat({ kind: 'cron', cronExpression: '15 3 1 * *', timezone: 'UTC' })).toMatch(/^Monthly/);
  });
});

describe('typing a repeat', () => {
  it.each([
    ['every 2 hours', { kind: 'every', intervalSeconds: 7200 }],
    ['every 30 min', { kind: 'every', intervalSeconds: 1800 }],
    ['hourly', { kind: 'every', intervalSeconds: 3600 }],
    ['every 3 days', { kind: 'every', intervalSeconds: 3 * 86_400 }],
    ['every day at 8', { kind: 'cron', cronExpression: '0 8 * * *' }],
    ['daily', { kind: 'cron', cronExpression: '0 9 * * *' }],
    ['weekdays at 9:30am', { kind: 'cron', cronExpression: '30 9 * * 1-5' }],
    ['every monday 10am', { kind: 'cron', cronExpression: '0 10 * * 1' }],
    ['every friday at 4', { kind: 'cron', cronExpression: '0 16 * * 5' }],
  ])('reads "%s"', (text, expected) => {
    expect(looksLikeRepeat(text)).toBe(true);
    expect(parseRepeat(text)).toEqual(expected);
  });

  it('leaves one-time words alone, and reads nothing from nonsense', () => {
    expect(looksLikeRepeat('tomorrow 8am')).toBe(false);
    expect(parseRepeat('every so often')).toBeNull();
    expect(parseRepeat('every 0 hours')).toBeNull();
  });
});
