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

/** Held: rail rows show their keys, and `badges` are the other controls', measured as the hold began (nothing moves while a key is down). */
interface HintState { shown: boolean; badges: readonly BadgeTarget[] }
const HIDDEN: HintState = { shown: false, badges: [] };
let state = HIDDEN;
const listeners = new Set<() => void>();
function setState(next: HintState) {
  if (state === next) return;
  state = next;
  for (const listener of listeners) listener();
}

/** Whether a key event is the shortcut modifier alone: ⌘ on a Mac, Ctrl elsewhere. */
export function isHintModifier(event: Pick<KeyboardEvent, 'key'>, mac: boolean): boolean {
  return event.key === (mac ? 'Meta' : 'Control');
}

function measureBadges(): BadgeTarget[] {
  return badgeTargets(document, { width: window.innerWidth, height: window.innerHeight });
}

/** Watches for a held modifier. Mounted once, by the dashboard. Returns its cleanup. */
export function installShortcutHints(target: Window = window, mac = isMacPlatform(), measure: () => BadgeTarget[] = measureBadges): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    setState(HIDDEN);
  };
  const keydown = (event: KeyboardEvent) => {
    if (!isHintModifier(event, mac)) { stop(); return; }
    if (event.repeat || timer || state.shown) return;
    timer = setTimeout(() => { timer = null; setState({ shown: true, badges: measure() }); }, HINT_HOLD_MS);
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
/** A shortcut held with ⌘ or ⌃ (⌘K, ⌃`), not a lone key like Esc or ←, which only works where focus is. */
export function isChordLabel(label: string): boolean {
  return /[\u2318\u2303]/.test(label);
}

/** What a held ⌘ badges besides the rail: each on-screen element with a chord in its tooltip (`data-shortcut`, set by `Tip`). */
export interface BadgeTarget {
  label: string;
  rect: Pick<DOMRect, 'top' | 'left' | 'bottom' | 'right' | 'width' | 'height'>;
  /** Under the element, or beside it where a container says so (`data-shortcut-side="right"`, the collapsed rail). */
  side: 'bottom' | 'right';
}

/**
 * The elements to badge, skipping what a person can't see or reach: the
 * page behind an open dialog (hidden from assistive tech), something with no
 * box, faded out or off screen, and an element that already shows its key.
 */
export function badgeTargets(root: ParentNode, viewport: { width: number; height: number }): BadgeTarget[] {
  return [...root.querySelectorAll<HTMLElement>('[data-shortcut]')].flatMap((el) => {
    if (el.closest('[aria-hidden="true"], [inert]')) return [];
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
    const kbd = el.querySelector('[data-slot="kbd"]');
    if (kbd && kbd.getClientRects().length > 0) return [];
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom < 0 || rect.right < 0 || rect.top > viewport.height || rect.left > viewport.width) return [];
    const side = el.closest<HTMLElement>('[data-shortcut-side]')?.dataset.shortcutSide === 'right' ? 'right' : 'bottom';
    return [{ label: el.dataset.shortcut!, rect, side }];
  });
}

/** True while the modifier is held: every rail row shows its key. */
export function shortcutHintsShown(): boolean { return state.shown; }
export function useShortcutHintsShown(): boolean {
  return useSyncExternalStore(subscribe, shortcutHintsShown, () => false);
}
/** The other controls' keys to badge while the modifier is held (`ShortcutBadges`). */
export function shortcutBadges(): readonly BadgeTarget[] { return state.badges; }
export function useShortcutBadges(): readonly BadgeTarget[] {
  return useSyncExternalStore(subscribe, shortcutBadges, () => HIDDEN.badges);
}
