'use client';

import { useSyncExternalStore } from 'react';
import { isMacPlatform } from '@/constants/commands';

/**
 * The rail's place keys (New chat, Search chats, the Board, Calendar) and the
 * hints that show them. The keys themselves are in `HOTKEYS`.
 */

/** What a place key can open over: the full-screen surfaces and the task, note and area slideouts, which the Board and the calendar close as they open. */
const PLACE_STACK = '[data-kind="board"], [data-kind="calendar"], [data-kind="slideout"]';

/**
 * Whether a place key press belongs to something else:
 *
 *   - a handler already took it,
 *   - Ctrl in the terminal, where Ctrl+Shift+C copies,
 *   - another window, like Settings, the launcher or ⌘K search, which the
 *     place would open under.
 */
export function placeKeyBlocked(event: Pick<KeyboardEvent, 'defaultPrevented' | 'ctrlKey' | 'target'>): boolean {
  if (event.defaultPrevented) return true;
  const target = event.target as Element | null;
  if (!target || typeof target.closest !== 'function') return false;
  if (event.ctrlKey && target.closest('.xterm')) return true;
  const dialog = target.closest('[role="dialog"], [role="alertdialog"]');
  return !!dialog && !dialog.matches(PLACE_STACK);
}

// ── Hints ────────────────────────────────────────────────────
// Every rail row shows its keys while ⌘ (Ctrl elsewhere: the Windows key
// belongs to Windows) is held alone for a moment, the way an iPad shows an
// app's keys. Only then, so the rail stays quiet. The wait keeps ⌘C and
// every other quick shortcut from flashing them. ⌘K and the collapsed
// strip's tooltips show the keys too.

export const HINT_HOLD_MS = 500;

let shown = false;
const listeners = new Set<() => void>();
function setShown(next: boolean) {
  if (shown === next) return;
  shown = next;
  for (const listener of listeners) listener();
}

/** Whether a key event is the shortcut modifier alone: ⌘ on a Mac, Ctrl elsewhere. */
export function isHintModifier(event: Pick<KeyboardEvent, 'key'>, mac: boolean): boolean {
  return event.key === (mac ? 'Meta' : 'Control');
}

/** Watches for a held modifier. Mounted once, by the dashboard. Returns its cleanup. */
export function installShortcutHints(target: Window = window, mac = isMacPlatform()): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    setShown(false);
  };
  const keydown = (event: KeyboardEvent) => {
    if (!isHintModifier(event, mac)) { stop(); return; }
    if (event.repeat || timer || shown) return;
    timer = setTimeout(() => { timer = null; setShown(true); }, HINT_HOLD_MS);
  };
  const keyup = (event: KeyboardEvent) => { if (isHintModifier(event, mac)) stop(); };
  target.addEventListener('keydown', keydown, true);
  target.addEventListener('keyup', keyup, true);
  target.addEventListener('blur', stop);
  target.addEventListener('pointerdown', stop, true);
  return () => {
    stop();
    target.removeEventListener('keydown', keydown, true);
    target.removeEventListener('keyup', keyup, true);
    target.removeEventListener('blur', stop);
    target.removeEventListener('pointerdown', stop, true);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** True while the modifier is held: every rail row shows its key. */
export function shortcutHintsShown(): boolean { return shown; }
export function useShortcutHintsShown(): boolean {
  return useSyncExternalStore(subscribe, shortcutHintsShown, () => false);
}
