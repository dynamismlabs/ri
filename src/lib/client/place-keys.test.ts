import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { HINT_HOLD_MS, installShortcutHints, isHintModifier, placeKeyBlocked, shortcutHintsShown as shown } from './place-keys';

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
  const key = (type: 'keydown' | 'keyup', key: string, repeat = false) => target.dispatchEvent(Object.assign(new Event(type), { key, repeat }));

  beforeEach(() => {
    vi.useFakeTimers();
    target = new EventTarget();
    uninstall = installShortcutHints(target as Window, true);
  });
  afterEach(() => { uninstall(); vi.useRealTimers(); });

  it('shows every row’s key while ⌘ is held alone, and hides them on release', () => {
    key('keydown', 'Meta');
    vi.advanceTimersByTime(HINT_HOLD_MS - 1);
    expect(shown()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(shown()).toBe(true);
    key('keydown', 'Meta', true);
    expect(shown()).toBe(true);
    key('keyup', 'Meta');
    expect(shown()).toBe(false);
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
