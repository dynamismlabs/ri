import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOTKEYS, isMacPlatform, matchesHotkey, matchesSendKey } from './commands';

function key(init: Partial<Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>>): KeyboardEvent {
  return { key: '', code: '', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...init } as KeyboardEvent;
}

// Ctrl stands in for \u2318 off a Mac. Node reports the computer it runs on, so say which.
beforeEach(() => { vi.stubGlobal('navigator', { platform: 'Win32' }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('matchesHotkey', () => {
  it.each([
    ['tools', '.', 'Period', HOTKEYS.toggleTools],
    ['terminal', '`', 'Backquote', HOTKEYS.toggleTerminal],
  ] as const)('toggles %s with literal Control on every platform', (_name, character, code, hotkey) => {
    expect(matchesHotkey(key({ key: character, code, ctrlKey: true }), hotkey)).toBe(true);
    expect(matchesHotkey(key({ key: character, code, metaKey: true }), hotkey)).toBe(false);
    expect(matchesHotkey(key({ key: character, code, ctrlKey: true, metaKey: true }), hotkey)).toBe(false);
    expect(matchesHotkey(key({ key: character, code, ctrlKey: true, shiftKey: true }), hotkey)).toBe(false);
    expect(matchesHotkey(key({ key: character, code, ctrlKey: true, altKey: true }), hotkey)).toBe(false);
    expect(matchesHotkey(key({ key: character, code }), hotkey)).toBe(false);
  });

  it('keeps tools off typing, bold, extra modifiers and its former shortcut', () => {
    expect(matchesHotkey(key({ key: '.', code: 'Period' }), HOTKEYS.toggleTools)).toBe(false);
    expect(matchesHotkey(key({ key: '.', code: 'Period', metaKey: true, shiftKey: true }), HOTKEYS.toggleTools)).toBe(false);
    expect(matchesHotkey(key({ key: '.', code: 'Period', ctrlKey: true, altKey: true }), HOTKEYS.toggleTools)).toBe(false);
    expect(matchesHotkey(key({ key: 'b', code: 'KeyB', metaKey: true }), HOTKEYS.toggleTools)).toBe(false);
    expect(matchesHotkey(key({ key: '∫', code: 'KeyB', metaKey: true, altKey: true }), HOTKEYS.toggleTools)).toBe(false);
    expect(matchesHotkey(key({ key: 'b', code: 'KeyB', ctrlKey: true, altKey: true }), HOTKEYS.toggleTools)).toBe(false);
  });

  it('matches Option hotkeys by their physical key, whatever character Option makes', () => {
    const hotkey = { key: 'b', meta: true, alt: true, label: '⌥⌘B' };
    expect(matchesHotkey(key({ key: '∫', code: 'KeyB', metaKey: true, altKey: true }), hotkey)).toBe(true);
    expect(matchesHotkey(key({ key: 'b', code: 'KeyB', ctrlKey: true, altKey: true }), hotkey)).toBe(true);
    expect(matchesHotkey(key({ key: 'b', code: 'KeyB', metaKey: true }), hotkey)).toBe(false);
    expect(matchesHotkey(key({ key: '∫', code: 'KeyB', altKey: true }), hotkey)).toBe(false);
    expect(matchesHotkey(key({ key: 'B', code: 'KeyB', metaKey: true, altKey: true, shiftKey: true }), hotkey)).toBe(false);
    expect(matchesHotkey(key({ key: 'n', code: 'KeyN', metaKey: true, altKey: true }), hotkey)).toBe(false);
  });

  it('leaves hotkeys without Option matching by character, as before', () => {
    expect(matchesHotkey(key({ key: 'k', metaKey: true }), HOTKEYS.search)).toBe(true);
    expect(matchesHotkey(key({ key: 'k', ctrlKey: true }), HOTKEYS.search)).toBe(true);
    expect(matchesHotkey(key({ key: '`', ctrlKey: true }), HOTKEYS.toggleTerminal)).toBe(true);
    expect(matchesHotkey(key({ key: 'K', metaKey: true, shiftKey: true }), HOTKEYS.quickCapture)).toBe(true);
    expect(matchesHotkey(key({ key: 'k', metaKey: true, shiftKey: true }), HOTKEYS.search)).toBe(false);
    expect(matchesHotkey(key({ key: 'k', ctrlKey: true, altKey: true }), HOTKEYS.search)).toBe(false);
  });

  it('gives the rail places \u2318\u21E7 and a letter, and leaves plain \u2318 and a letter to editing', () => {
    const places = [HOTKEYS.newChat, HOTKEYS.searchChats, HOTKEYS.agentBoard, HOTKEYS.taskBoard, HOTKEYS.calendar];
    for (const hotkey of places) {
      const letter = hotkey.key;
      expect(matchesHotkey(key({ key: letter.toUpperCase(), code: `Key${letter.toUpperCase()}`, metaKey: true, shiftKey: true }), hotkey), hotkey.label).toBe(true);
      expect(matchesHotkey(key({ key: letter, code: `Key${letter.toUpperCase()}`, metaKey: true }), hotkey), hotkey.label).toBe(false);
      expect(places.filter(other => matchesHotkey(key({ key: letter.toUpperCase(), metaKey: true, shiftKey: true }), other))).toEqual([hotkey]);
    }
    expect(new Set(places.map(hotkey => hotkey.label)).size).toBe(places.length);
    expect(matchesHotkey(key({ key: 'b', code: 'KeyB', metaKey: true }), HOTKEYS.taskBoard)).toBe(false);
  });

  describe('on a Mac', () => {
    beforeEach(() => { vi.stubGlobal('navigator', { platform: 'MacIntel' }); });

    it('asks for the real \u2318, so Control keeps end of line, delete to end and back a letter', () => {
      expect(isMacPlatform()).toBe(true);
      expect(matchesHotkey(key({ key: 'e', ctrlKey: true }), HOTKEYS.closeView)).toBe(false);
      expect(matchesHotkey(key({ key: 'k', ctrlKey: true }), HOTKEYS.search)).toBe(false);
      expect(matchesHotkey(key({ key: 'B', ctrlKey: true, shiftKey: true }), HOTKEYS.taskBoard)).toBe(false);
      expect(matchesHotkey(key({ key: 'e', metaKey: true }), HOTKEYS.closeView)).toBe(true);
      expect(matchesHotkey(key({ key: 'B', metaKey: true, shiftKey: true }), HOTKEYS.taskBoard)).toBe(true);
      // \u2303\u2318 is the system's (\u2303\u2318F full screen, \u2303\u2318Q lock), not \u2318's.
      expect(matchesHotkey(key({ key: 'k', metaKey: true, ctrlKey: true }), HOTKEYS.search)).toBe(false);
    });

    it('keeps literal Control keys on Control', () => {
      expect(matchesHotkey(key({ key: '.', code: 'Period', ctrlKey: true }), HOTKEYS.toggleTools)).toBe(true);
      expect(matchesHotkey(key({ key: '`', code: 'Backquote', ctrlKey: true }), HOTKEYS.toggleTerminal)).toBe(true);
    });

    it('sends with \u2318\u21A9, not \u2303\u21A9', () => {
      expect(matchesSendKey(key({ key: 'Enter', metaKey: true }), true)).toBe(true);
      expect(matchesSendKey(key({ key: 'Enter', ctrlKey: true }), true)).toBe(false);
    });
  });

  it('takes Ctrl for \u2318 on Windows and Linux', () => {
    expect(isMacPlatform()).toBe(false);
    expect(matchesHotkey(key({ key: 'B', ctrlKey: true, shiftKey: true }), HOTKEYS.taskBoard)).toBe(true);
    expect(matchesHotkey(key({ key: 'e', ctrlKey: true }), HOTKEYS.closeView)).toBe(true);
  });

  it('zooms a preview in with + whether the keyboard types it with Shift or not, and with =', () => {
    const zoomIn = (event: KeyboardEvent) => matchesHotkey(event, HOTKEYS.previewZoomIn) || matchesHotkey(event, HOTKEYS.previewZoomInEquals);
    // US Shift+=, a German keyboard's own + key, the number pad, and = alone.
    expect(zoomIn(key({ key: '+', code: 'Equal', shiftKey: true }))).toBe(true);
    expect(zoomIn(key({ key: '+', code: 'BracketRight' }))).toBe(true);
    expect(zoomIn(key({ key: '+', code: 'NumpadAdd' }))).toBe(true);
    expect(zoomIn(key({ key: '=', code: 'Equal' }))).toBe(true);
    // ⌘+ and ⌘= stay the browser's page zoom.
    expect(zoomIn(key({ key: '=', code: 'Equal', metaKey: true }))).toBe(false);
    expect(zoomIn(key({ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(matchesHotkey(key({ key: '-', code: 'Minus' }), HOTKEYS.previewZoomOut)).toBe(true);
    expect(matchesHotkey(key({ key: '-', code: 'Minus', metaKey: true }), HOTKEYS.previewZoomOut)).toBe(false);
    expect(matchesHotkey(key({ key: '0', code: 'Digit0' }), HOTKEYS.previewZoomFit)).toBe(true);
    expect(matchesHotkey(key({ key: '0', code: 'Digit0', metaKey: true }), HOTKEYS.previewZoomFit)).toBe(false);
  });
});

describe('matchesSendKey', () => {
  const enter = (init: Partial<KeyboardEvent> = {}) => ({ ...key({ key: 'Enter', ...init }), isComposing: init.isComposing ?? false });

  it('sends on Enter from a computer, and keeps Shift+Enter for a new line', () => {
    expect(matchesSendKey(enter(), false)).toBe(true);
    expect(matchesSendKey(enter({ shiftKey: true }), false)).toBe(false);
  });

  it('leaves Enter to add a line on a touch-first device', () => {
    expect(matchesSendKey(enter(), true)).toBe(false);
    expect(matchesSendKey(enter({ shiftKey: true }), true)).toBe(false);
  });

  it('sends on ⌘↩ or Ctrl+Enter on both, for a tablet with a keyboard', () => {
    for (const touchFirst of [true, false]) {
      expect(matchesSendKey(enter({ metaKey: true }), touchFirst)).toBe(true);
      expect(matchesSendKey(enter({ ctrlKey: true }), touchFirst)).toBe(true);
    }
  });

  it('never sends on the Enter that confirms an input method candidate, or on other keys', () => {
    expect(matchesSendKey(enter({ isComposing: true }), false)).toBe(false);
    expect(matchesSendKey(enter({ isComposing: true, metaKey: true }), true)).toBe(false);
    expect(matchesSendKey(enter({ altKey: true }), false)).toBe(false);
    expect(matchesSendKey(key({ key: 'a' }), false)).toBe(false);
  });
});
