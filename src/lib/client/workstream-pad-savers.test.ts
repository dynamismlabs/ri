import { describe, expect, it } from 'vitest';
import type { ScratchpadSaver } from '@/lib/client/scratchpad-saver';
import { forgetSentCopy, padCopyForSend, registerWorkstreamPad, rememberSentCopy, sentCopyFor, visibleWorkstreamPad } from './workstream-pad-savers';

function saver(draft: string, opts: { flush?: () => Promise<void>; ready?: boolean; unsaved?: () => boolean } = {}) {
  return {
    flush: opts.flush ?? (async () => {}),
    hasUnsaved: opts.unsaved ?? (() => false),
    snapshot: () => ({ ready: opts.ready ?? true, draft }),
  } as unknown as ScratchpadSaver;
}

const storage = (items: Record<string, string>) => () => ({ getItem: (key: string) => items[key] ?? null });
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('the copy a message shares for @scratchpad, taken as Send is pressed', () => {
  it('is the open pad as the window shows it, typing not yet saved included, and nothing without the mention', () => {
    const unregister = registerWorkstreamPad('exec-1', saver('Typed but not saved yet'));
    const sources = { executionId: 'exec-1', draftKey: 'key-1', loaded: 'Stored', storage: storage({ 'key-1': JSON.stringify({ draft: 'Kept', base: '' }) }) };
    expect(padCopyForSend('Look at [[scratchpad]]', sources)).toBe('Typed but not saved yet');
    expect(padCopyForSend('No mention', sources)).toBeUndefined();
    unregister();
  });

  it("falls back to a closed pad's unsaved typing kept in the browser, then to the pad as this window loaded it", () => {
    const kept = { executionId: 'exec-none', draftKey: 'key-2', loaded: 'Stored', storage: storage({ 'key-2': JSON.stringify({ draft: 'Deleted the line, not saved yet', base: 'Old' }) }) };
    expect(padCopyForSend('[[scratchpad]]', kept)).toBe('Deleted the line, not saved yet');
    expect(padCopyForSend('[[scratchpad]]', { ...kept, storage: storage({}) })).toBe('Stored');
    expect(padCopyForSend('[[scratchpad]]', { ...kept, storage: storage({}), loaded: '' })).toBe('');
    // Nothing in this window: the Home shares what's stored as the message arrives.
    expect(padCopyForSend('[[scratchpad]]', { ...kept, storage: storage({}), loaded: undefined })).toBeUndefined();
  });

  it('is nothing from a pad still loading', () => {
    const unregister = registerWorkstreamPad('exec-2', saver('', { ready: false }));
    expect(visibleWorkstreamPad('exec-2')).toBeUndefined();
    unregister();
  });
});

describe('a closed pad', () => {
  it('stays the source until its last save lands', async () => {
    let land!: () => void;
    const landed = new Promise<void>((resolve) => { land = resolve; });
    let unsaved = true;
    const unregister = registerWorkstreamPad('exec-3', saver('Deleted the secret line', { flush: () => landed, unsaved: () => unsaved }));
    unregister();
    expect(visibleWorkstreamPad('exec-3')).toBe('Deleted the secret line');
    unsaved = false;
    land();
    await settle();
    expect(visibleWorkstreamPad('exec-3')).toBeUndefined();
  });

  it('stays the source for good when its last save failed, since only this screen has its text', async () => {
    const unregister = registerWorkstreamPad('exec-4', saver('Unsaved edit', { flush: async () => { throw new Error('offline'); }, unsaved: () => true }));
    unregister();
    await settle();
    expect(visibleWorkstreamPad('exec-4')).toBe('Unsaved edit');
    registerWorkstreamPad('exec-4', saver('Reopened'))();
    await settle();
  });

  it('gives way to a newer mount of the same pad', async () => {
    const unregisterOlder = registerWorkstreamPad('exec-5', saver('older'));
    const unregisterNewer = registerWorkstreamPad('exec-5', saver('newer'));
    unregisterOlder();
    await settle();
    expect(visibleWorkstreamPad('exec-5')).toBe('newer');
    unregisterNewer();
  });
});

describe('a retried send', () => {
  it('sends the copy taken when it was first sent, until it lands', () => {
    rememberSentCopy('event-1', 'What I saw at the first press');
    rememberSentCopy('event-2', undefined);
    expect(sentCopyFor('event-1')).toBe('What I saw at the first press');
    expect(sentCopyFor('event-2')).toBeUndefined();
    forgetSentCopy('event-1');
    expect(sentCopyFor('event-1')).toBeUndefined();
  });
});
