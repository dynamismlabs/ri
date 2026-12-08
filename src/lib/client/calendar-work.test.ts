import { afterEach, describe, expect, it } from 'vitest';
import { CALENDAR_WORK_KEY, HUD_WORK_KEY, parseCalendarWork, setCalendarWork, setHudWork } from './calendar-work';

describe('parseCalendarWork', () => {
  it('is on unless explicitly turned off', () => {
    expect(parseCalendarWork(null)).toBe(true);
    expect(parseCalendarWork('1')).toBe(true);
    expect(parseCalendarWork('0')).toBe(false);
  });
});

describe('the calendar and top bar work switches', () => {
  const original = (globalThis as { window?: unknown }).window;
  afterEach(() => {
    (globalThis as { window?: unknown }).window = original;
  });

  /** A window with storage and events, enough for the switches. */
  function fakeWindow() {
    const store = new Map<string, string>();
    const events: string[] = [];
    const win = Object.assign(new EventTarget(), {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    });
    const dispatch = win.dispatchEvent.bind(win);
    win.dispatchEvent = (e: Event) => {
      events.push(e.type);
      return dispatch(e);
    };
    (globalThis as { window?: unknown }).window = win;
    return { store, events };
  }

  it('turning the calendar off leaves the top bar on', () => {
    const { store, events } = fakeWindow();
    setCalendarWork(false);
    expect(store.get(CALENDAR_WORK_KEY)).toBe('0');
    expect(parseCalendarWork(store.get(HUD_WORK_KEY) ?? null)).toBe(true);
    expect(events).toEqual([`ri:${CALENDAR_WORK_KEY}-changed`]);
  });

  it('turning the top bar off leaves the calendar on', () => {
    const { store, events } = fakeWindow();
    setHudWork(false);
    expect(store.get(HUD_WORK_KEY)).toBe('0');
    expect(parseCalendarWork(store.get(CALENDAR_WORK_KEY) ?? null)).toBe(true);
    expect(events).toEqual([`ri:${HUD_WORK_KEY}-changed`]);
  });
});
