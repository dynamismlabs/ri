'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * Where Ri shows work (docs/work-view.md), two switches that don't touch each
 * other, each on to start and remembered per browser:
 *
 * - **In the calendar** (`useCalendarWork`, its Agent work switch): when you
 *   and your agents worked and what it adds up to. Off, it's just a calendar.
 * - **In the top bar** (`useHudWork`, in Settings): today's hours of human
 *   work in a pill. Off hides only the pill.
 *
 * They were one switch until 2026-12-08, so turning the calendar's off also
 * hid the pill.
 */

export const CALENDAR_WORK_KEY = 'ri.calendar.work';
export const HUD_WORK_KEY = 'ri.hud.work';

/** Anything but an explicit "0" is on. */
export function parseCalendarWork(raw: unknown): boolean {
  return raw !== '0';
}

function workSwitch(key: string) {
  const changeEvent = `ri:${key}-changed`;

  function read(): boolean {
    if (typeof window === 'undefined') return true;
    try {
      return parseCalendarWork(window.localStorage.getItem(key));
    } catch {
      return true;
    }
  }

  function subscribe(onChange: () => void): () => void {
    const onStorage = (e: StorageEvent) => {
      if (e.key === key || e.key === null) onChange();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(changeEvent, onChange);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(changeEvent, onChange);
    };
  }

  function set(on: boolean): void {
    try {
      window.localStorage.setItem(key, on ? '1' : '0');
    } catch {
      /* storage unavailable: holds for this page */
    }
    window.dispatchEvent(new Event(changeEvent));
  }

  return { read, subscribe, set };
}

const calendarWork = workSwitch(CALENDAR_WORK_KEY);
const hudWork = workSwitch(HUD_WORK_KEY);

export const setCalendarWork = calendarWork.set;
export const setHudWork = hudWork.set;

export function useCalendarWork(): { on: boolean; setOn: (on: boolean) => void } {
  const on = useSyncExternalStore(calendarWork.subscribe, calendarWork.read, () => true);
  const setOn = useCallback((next: boolean) => setCalendarWork(next), []);
  return { on, setOn };
}

export function useHudWork(): { on: boolean; setOn: (on: boolean) => void } {
  const on = useSyncExternalStore(hudWork.subscribe, hudWork.read, () => true);
  const setOn = useCallback((next: boolean) => setHudWork(next), []);
  return { on, setOn };
}
