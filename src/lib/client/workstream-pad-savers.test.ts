import { describe, expect, it } from 'vitest';
import type { ScratchpadSaver } from '@/lib/client/scratchpad-saver';
import { registerWorkstreamPad, scratchpadToShare, visibleWorkstreamPad } from './workstream-pad-savers';

function saver(draft: string, flush: () => Promise<void> = async () => {}, ready = true) {
  return { flush, snapshot: () => ({ ready, draft }) } as unknown as ScratchpadSaver;
}

describe('the pad a message shares', () => {
  it("is the open pad's text as the window shows it, only for a message that mentions it", () => {
    const unregister = registerWorkstreamPad('exec-1', saver('Typed but not saved yet'));
    expect(scratchpadToShare('Look at [[scratchpad]]', 'exec-1')).toBe('Typed but not saved yet');
    expect(scratchpadToShare('No mention', 'exec-1')).toBeUndefined();
    // Not open here: the server shares what's stored.
    expect(scratchpadToShare('Look at [[scratchpad]]', 'exec-other')).toBeUndefined();
    expect(visibleWorkstreamPad(null)).toBeUndefined();
    unregister();
  });

  it('is nothing while the pad is still loading', () => {
    const unregister = registerWorkstreamPad('exec-2', saver('', async () => {}, false));
    expect(visibleWorkstreamPad('exec-2')).toBeUndefined();
    unregister();
  });

  it("stays the closed pad's text until its last save has landed", async () => {
    let land!: () => void;
    const landed = new Promise<void>((resolve) => { land = resolve; });
    const unregister = registerWorkstreamPad('exec-3', saver('Deleted the secret line', () => landed));
    unregister();
    expect(visibleWorkstreamPad('exec-3')).toBe('Deleted the secret line');
    land();
    await landed;
    await new Promise((resolve) => setTimeout(resolve));
    expect(visibleWorkstreamPad('exec-3')).toBeUndefined();
  });

  it('keeps a newer mount when an older one finishes closing', async () => {
    const unregisterOlder = registerWorkstreamPad('exec-4', saver('older'));
    const unregisterNewer = registerWorkstreamPad('exec-4', saver('newer'));
    unregisterOlder();
    await new Promise((resolve) => setTimeout(resolve));
    expect(visibleWorkstreamPad('exec-4')).toBe('newer');
    unregisterNewer();
  });
});
