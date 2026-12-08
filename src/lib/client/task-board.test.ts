import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { boardFromSearch, boardKeyBlocked, openBoard, openTaskBoard, closeTaskBoard, clearBoardFocus, syncBoardFromUrl, toggleBoard, BOARD_VIEW_KEY } from './task-board';
import { viewFromSearchParams, viewKey } from './active-view';

const storage = new Map<string, string>();
let url: URL;
beforeEach(() => {
  url = new URL('http://localhost/executions/example?keep=yes#context');
  storage.clear();
  vi.stubGlobal('window', {
    get location() { return { href: url.href, search: url.search }; },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    history: { replaceState: (_state: unknown, _title: string, next: string) => { url = new URL(next, url); } },
  });
  syncBoardFromUrl();
});
afterEach(() => { closeTaskBoard(); vi.unstubAllGlobals(); });

describe('Board entry contract', () => {
  it('defaults the general entry to Agent Activity and remembers explicit Tasks', () => {
    openBoard();
    expect(url.searchParams.get('board')).toBe('activity');
    expect(url.searchParams.get('keep')).toBe('yes');
    expect(url.hash).toBe('#context');
    closeTaskBoard();
    openTaskBoard();
    expect(storage.get(BOARD_VIEW_KEY)).toBe('tasks');
    closeTaskBoard();
    openBoard();
    expect(url.searchParams.get('board')).toBe('tasks');
  });
  it('opens over an app without moving it, since the Board closes when the view changes', () => {
    url = new URL('http://localhost/apps/finance/views/view-1?period=October');
    const view = () => viewKey(viewFromSearchParams(url.searchParams, url.pathname));
    const before = view();
    openBoard({ focusBucket: 'unread' });
    expect(url.searchParams.get('board')).toBe('activity');
    expect(view()).toBe(before);
    closeTaskBoard();
    expect(url.search).toBe('?period=October');
  });
  it('preserves legacy Tasks links and validates activity focus', () => {
    expect(boardFromSearch('?board=1')).toEqual({ open: true, view: 'tasks', focusBucket: null });
    expect(boardFromSearch('?board=activity&boardFocus=unread')?.focusBucket).toBe('unread');
    expect(boardFromSearch('?board=tasks&boardFocus=unread')?.focusBucket).toBeNull();
    expect(boardFromSearch('?board=activity&boardFocus=invalid')?.focusBucket).toBeNull();
    expect(boardFromSearch('?other=1')).toBeNull();
  });
  it('restores a linked view on reload and lets HUD expansion override the remembered view', () => {
    url.searchParams.set('board', 'tasks');
    syncBoardFromUrl();
    expect(storage.get(BOARD_VIEW_KEY)).toBe('tasks');
    openBoard({ focusBucket: 'needsApproval' });
    expect(url.searchParams.get('board')).toBe('activity');
    expect(url.searchParams.get('boardFocus')).toBe('needsApproval');
    clearBoardFocus();
    expect(url.searchParams.has('boardFocus')).toBe(false);
    closeTaskBoard();
    expect(url.searchParams.has('board')).toBe(false);
    expect(url.searchParams.get('keep')).toBe('yes');
  });
});

describe('Board keys', () => {
  const board = () => new URLSearchParams(url.search).get('board');

  it('open the Board on their own view, switch to it, and close it when it already shows', () => {
    toggleBoard('activity');
    expect(board()).toBe('activity');
    toggleBoard('tasks');
    expect(board()).toBe('tasks');
    expect(storage.get(BOARD_VIEW_KEY)).toBe('tasks');
    toggleBoard('tasks');
    expect(board()).toBeNull();
    // Closed, a key still opens its own view, not the one the rail remembers.
    toggleBoard('activity');
    expect(board()).toBe('activity');
    toggleBoard('activity');
    expect(board()).toBeNull();
    expect(url.searchParams.get('keep')).toBe('yes');
  });

  it('close a Board the HUD opened on one bucket of Agent Activity', () => {
    openBoard({ focusBucket: 'working' });
    toggleBoard('activity');
    expect(board()).toBeNull();
    expect(url.searchParams.has('boardFocus')).toBe(false);
  });
});

describe('boardKeyBlocked', () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    <div id="composer" class="ProseMirror" contenteditable="true"></div>
    <div class="xterm"><textarea id="terminal"></textarea></div>
    <div role="dialog" data-kind="board"><button id="in-board"></button></div>
    <div role="dialog" data-kind="calendar"><button id="in-calendar"></button></div>
    <div role="dialog" data-kind="slideout"><button id="slideout-close"></button><div id="note-body" class="ProseMirror" contenteditable="true"></div></div>
    <div role="dialog" data-slot="dialog-content"><input id="in-settings"></div>
    <div role="alertdialog"><button id="in-confirm"></button></div>
  </body></html>`);
  // Tiptap's editor on the element: the chat box has neither bold nor quote, a note has both.
  Object.assign(document.getElementById('composer')!, { editor: { schema: { marks: {}, nodes: { paragraph: {} } } } });
  Object.assign(document.getElementById('note-body')!, { editor: { schema: { marks: { bold: {} }, nodes: { blockquote: {} } } } });
  const press = (target: string | null, keys: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; defaultPrevented?: boolean } = {}) => ({
    metaKey: !keys.ctrlKey, ctrlKey: false, shiftKey: false, defaultPrevented: false, ...keys,
    target: target ? document.getElementById(target) : document.body,
  }) as unknown as KeyboardEvent;

  it('opens the Board from the page and the windows it replaces', () => {
    for (const target of [null, 'in-board', 'in-calendar', 'slideout-close']) {
      expect(boardKeyBlocked(press(target), true), String(target)).toBe(false);
      expect(boardKeyBlocked(press(target, { shiftKey: true }), true), String(target)).toBe(false);
    }
  });

  it('opens it from the chat box, which ProseMirror marks handled though it has no bold', () => {
    expect(boardKeyBlocked(press('composer', { defaultPrevented: true }), true)).toBe(false);
    expect(boardKeyBlocked(press('composer', { shiftKey: true }), true)).toBe(false);
    expect(boardKeyBlocked(press('composer', { ctrlKey: true, defaultPrevented: true }), false)).toBe(false);
  });

  it('leaves bold and quote to an editor that has them, like a note', () => {
    expect(boardKeyBlocked(press('note-body', { defaultPrevented: true }), true)).toBe(true);
    expect(boardKeyBlocked(press('note-body', { shiftKey: true }), true)).toBe(true);
  });

  it('leaves the key to anything else that took it', () => {
    expect(boardKeyBlocked(press(null, { defaultPrevented: true }), true)).toBe(true);
  });

  it('asks a Mac for the real Command key, so Control+B still moves the caret', () => {
    expect(boardKeyBlocked(press('composer', { ctrlKey: true }), true)).toBe(true);
  });

  it('leaves Control to the terminal, and takes Command there on a Mac', () => {
    expect(boardKeyBlocked(press('terminal', { ctrlKey: true }), false)).toBe(true);
    expect(boardKeyBlocked(press('terminal'), true)).toBe(false);
  });

  it('stays out of other windows, which the Board would open under', () => {
    expect(boardKeyBlocked(press('in-settings'), true)).toBe(true);
    expect(boardKeyBlocked(press('in-confirm'), true)).toBe(true);
  });
});
