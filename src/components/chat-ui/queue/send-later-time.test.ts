import { describe, expect, it } from 'vitest';
import { clockTime, engineName, parseSendTime, presetTime, sendLaterPresets, whenAt, whenPast, whenSentence, whenShort } from './send-later-time';

// Every time here is local, built in whatever zone the process runs in, so
// the tests read the same on the Mini and on a UTC runner.
// Friday Nov 27, 2026, 2:52 PM.
const now = () => new Date(2026, 10, 27, 14, 52);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute);

describe('reading a typed time', () => {
  it.each([
    ['4pm', at(27, 16)],
    ['tomorrow 8am', at(28, 8)],
    ['mon 10am', at(30, 10)],
    ['in 2 hours', at(27, 16, 52)],
    ['in 30 min', at(27, 15, 22)],
    ['dec 9 2pm', new Date(2026, 11, 9, 14)],
    ['tomorrow', at(28, 9)],
  ])('reads "%s"', (text, expected) => {
    expect(parseSendTime(text, now())?.getTime()).toBe(expected.getTime());
  });

  it('takes a bare hour as the next one coming up, with 1 to 6 in the afternoon', () => {
    expect(parseSendTime('tomorrow 7', now())?.getTime()).toBe(at(28, 7).getTime());
    expect(parseSendTime('tomorrow 3', now())?.getTime()).toBe(at(28, 15).getTime());
    expect(parseSendTime('tomorrow at 10:30', now())?.getTime()).toBe(at(28, 10, 30).getTime());
    // The day of a date is not an hour.
    expect(parseSendTime('dec 12', now())?.getTime()).toBe(new Date(2026, 11, 12, 9).getTime());
  });

  it('moves a time already past today to tomorrow', () => {
    expect(parseSendTime('9am', now())?.getTime()).toBe(at(28, 9).getTime());
  });

  it('reads nothing from words that aren\'t a time', () => {
    expect(parseSendTime('banana', now())).toBeNull();
    expect(parseSendTime('', now())).toBeNull();
  });
});

describe('how a time reads', () => {
  it('in a row, by how far off it is', () => {
    expect(whenShort(at(27, 15, 40), now())).toBe('3:40 PM');
    expect(whenShort(at(28, 9), now())).toBe('Tomorrow 9:00 AM');
    expect(whenShort(at(30, 9), now())).toBe('Mon 9:00 AM');
    expect(whenShort(new Date(2026, 11, 9, 14), now())).toBe('Dec 9, 2:00 PM');
  });

  it('on a preset, naming the day rather than repeating "tomorrow"', () => {
    expect(presetTime(at(28, 9), now())).toBe('Sat 9:00 AM');
    expect(presetTime(at(27, 15, 52), now())).toBe('3:52 PM');
  });

  it('in a sentence', () => {
    expect(whenSentence(at(27, 15, 40), now())).toBe('today at 3:40 PM');
    expect(whenSentence(at(28, 9), now())).toBe('tomorrow at 9:00 AM');
    expect(whenSentence(at(30, 9), now())).toBe('Monday at 9:00 AM');
    expect(whenAt(at(27, 23, 40), now())).toBe('at 11:40 PM');
    expect(whenAt(at(28, 9), now())).toBe('tomorrow at 9:00 AM');
    expect(clockTime(at(27, 0, 5))).toBe('12:05 AM');
  });
});

describe('presets', () => {
  it('lead with the engine\'s reset while a limit holds the chat', () => {
    const presets = sendLaterPresets(now(), { harness: 'claude', resumeAt: at(27, 23, 41).toISOString(), limit: '5-hour limit' });
    expect(presets.map((preset) => preset.label)).toEqual(['When Claude resets', 'In 1 hour', 'Tomorrow morning', 'Monday morning']);
    expect(presets[0]).toMatchObject({ description: 'After the 5-hour limit' });
  });

  it('leave out the reset when there is none ahead, and Monday when it is tomorrow', () => {
    expect(sendLaterPresets(now()).map((preset) => preset.key)).toEqual(['hour', 'tomorrow', 'monday']);
    const sunday = new Date(2026, 10, 29, 10);
    expect(sendLaterPresets(sunday).map((preset) => preset.key)).toEqual(['hour', 'tomorrow']);
  });

  it('call Antigravity\'s quota Gemini', () => {
    expect(engineName('antigravity')).toBe('Gemini');
  });
});

describe('whenPast', () => {
  it('says when something already went, short', () => {
    const now = new Date(2026, 11, 1, 15, 0);
    expect(whenPast(new Date(2026, 11, 1, 14, 8), now)).toBe('2:08 PM');
    expect(whenPast(new Date(2026, 10, 30, 14, 8), now)).toBe('Yesterday 2:08 PM');
    expect(whenPast(new Date(2026, 10, 28, 9, 0), now)).toBe('Sat 9:00 AM');
    expect(whenPast(new Date(2026, 10, 3, 9, 0), now)).toBe('Nov 3, 9:00 AM');
  });
});
