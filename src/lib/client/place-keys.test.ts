import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { HINT_HOLD_MS, badgeTargets, installShortcutHints, isChordLabel, isHintModifier, placeKeyBlocked, shortcutBadges, shortcutHintsShown as shown, type BadgeTarget } from './place-keys';

describe('placeKeyBlocked', () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    <div id="composer" class="ProseMirror" contenteditable="true"></div>
    <div class="xterm"><textarea id="terminal"></textarea></div>
    <div role="dialog" data-kind="board"><button id="in-board"></button></div>
    <div role="dialog" data-kind="calendar"><button id="in-calendar"></button></div>
    <div role="dialog" data-kind="slideout"><div id="note-body" class="ProseMirror" contenteditable="true"></div></div>
    <div role="dialog" data-slot="dialog-content"><input id="in-settings"></div>
    <div role="alertdialog"><button id="in-confirm"></button></div>
  </body></html>`);
  const press = (target: string | null, keys: { ctrlKey?: boolean; defaultPrevented?: boolean } = {}) => ({
    ctrlKey: false, defaultPrevented: false, ...keys,
    target: target ? document.getElementById(target) : document.body,
  }) as unknown as KeyboardEvent;

  it('opens a place from the page, the chat box, a note and the windows it replaces', () => {
    for (const target of [null, 'composer', 'note-body', 'in-board', 'in-calendar']) {
      expect(placeKeyBlocked(press(target)), String(target)).toBe(false);
    }
  });

  it('leaves the key to anything that already took it', () => {
    expect(placeKeyBlocked(press('note-body', { defaultPrevented: true }))).toBe(true);
  });

  it('leaves Ctrl to the terminal, and takes ⌘ there', () => {
    expect(placeKeyBlocked(press('terminal', { ctrlKey: true }))).toBe(true);
    expect(placeKeyBlocked(press('terminal'))).toBe(false);
  });

  it('stays out of other windows, which the place would open under', () => {
    expect(placeKeyBlocked(press('in-settings'))).toBe(true);
    expect(placeKeyBlocked(press('in-confirm'))).toBe(true);
  });
});

describe('shortcut hints', () => {
  let target: EventTarget;
  let uninstall: () => void;
  const measured: BadgeTarget[] = [{ label: '\u2318K', rect: { top: 0, left: 0, bottom: 20, right: 20, width: 20, height: 20 }, side: 'bottom' }];
  const key = (type: 'keydown' | 'keyup', key: string, repeat = false) => target.dispatchEvent(Object.assign(new Event(type), { key, repeat }));

  beforeEach(() => {
    vi.useFakeTimers();
    target = new EventTarget();
    uninstall = installShortcutHints(target as Window, true, () => measured);
  });
  afterEach(() => { uninstall(); vi.useRealTimers(); });

  it('shows every row’s key while ⌘ is held alone, and hides them on release', () => {
    key('keydown', 'Meta');
    vi.advanceTimersByTime(HINT_HOLD_MS - 1);
    expect(shown()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(shown()).toBe(true);
    expect(shortcutBadges()).toBe(measured);
    key('keydown', 'Meta', true);
    expect(shown()).toBe(true);
    key('keyup', 'Meta');
    expect(shown()).toBe(false);
    expect(shortcutBadges()).toEqual([]);
  });

  it('never flashes on a quick shortcut like ⌘C', () => {
    key('keydown', 'Meta');
    vi.advanceTimersByTime(100);
    key('keydown', 'c');
    vi.advanceTimersByTime(HINT_HOLD_MS * 2);
    expect(shown()).toBe(false);
  });

  it('hides them when another key, a click or leaving the window comes first', () => {
    for (const end of [() => key('keydown', 'b'), () => target.dispatchEvent(new Event('pointerdown')), () => target.dispatchEvent(new Event('blur'))]) {
      key('keydown', 'Meta');
      vi.advanceTimersByTime(HINT_HOLD_MS);
      expect(shown()).toBe(true);
      end();
      expect(shown()).toBe(false);
      key('keyup', 'Meta');
    }
  });

  it('uses Ctrl off a Mac, since the Windows key belongs to Windows', () => {
    expect(isHintModifier({ key: 'Control' }, false)).toBe(true);
    expect(isHintModifier({ key: 'Meta' }, false)).toBe(false);
    expect(isHintModifier({ key: 'Meta' }, true)).toBe(true);
    expect(isHintModifier({ key: 'Control' }, true)).toBe(false);
  });
});

describe('badgeTargets', () => {
  type Fake = { shortcut: string; hidden?: 'aria' | 'faded'; rect?: Partial<DOMRect>; kbd?: boolean; strip?: boolean };
  const element = ({ shortcut, hidden, rect, kbd, strip }: Fake) => ({
    dataset: { shortcut },
    closest: (selector: string) => (hidden === 'aria' && selector.includes('aria-hidden') ? {}
      : strip && selector === '[data-shortcut-side]' ? { dataset: { shortcutSide: 'right' } } : null),
    checkVisibility: () => hidden !== 'faded',
    querySelector: () => (kbd ? { getClientRects: () => [{}] } : null),
    getBoundingClientRect: () => ({ top: 10, left: 10, bottom: 30, right: 40, width: 30, height: 20, ...rect }),
  });
  const root = (...fakes: Fake[]) => ({ querySelectorAll: () => fakes.map(element) }) as unknown as ParentNode;
  const viewport = { width: 1000, height: 800 };

  it('badges what a person can see and reach, under it or beside it in the collapsed rail', () => {
    expect(badgeTargets(root({ shortcut: '\u2318K' }, { shortcut: '\u2303`' }, { shortcut: '\u2318\u21E7C', strip: true }), viewport).map(t => [t.label, t.side]))
      .toEqual([['\u2318K', 'bottom'], ['\u2303`', 'bottom'], ['\u2318\u21E7C', 'right']]);
  });

  it('skips the page behind a dialog, faded and boxless controls, off-screen ones, and keys already shown', () => {
    expect(badgeTargets(root(
      { shortcut: 'a', hidden: 'aria' },
      { shortcut: 'b', hidden: 'faded' },
      { shortcut: 'c', rect: { width: 0, height: 0 } },
      { shortcut: 'd', rect: { top: 900, bottom: 920 } },
      { shortcut: 'e', kbd: true },
      { shortcut: 'kept' },
    ), viewport).map(t => t.label)).toEqual(['kept']);
  });

  it('counts only keys held with \u2318 or \u2303, not Esc or arrows', () => {
    for (const label of ['\u2318K', '\u2318\u21E7B', '\u2303`', '\u2325\u2318B']) expect(isChordLabel(label), label).toBe(true);
    for (const label of ['Esc', '\u2190', 'Enter', '\u21A9', '+', '0']) expect(isChordLabel(label), label).toBe(false);
  });
});
