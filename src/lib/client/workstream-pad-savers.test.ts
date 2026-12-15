import { describe, expect, it, vi } from 'vitest';
import type { ScratchpadSaver } from '@/lib/client/scratchpad-saver';
import { flushWorkstreamPad, registerWorkstreamPad } from './workstream-pad-savers';

const saver = (flush: () => Promise<void>) => ({ flush }) as unknown as ScratchpadSaver;

describe('flushWorkstreamPad', () => {
  it("sends the open pad's unsent typing before a message that mentions it goes out", async () => {
    const flush = vi.fn(async () => {});
    const unregister = registerWorkstreamPad('exec-1', saver(flush));
    await flushWorkstreamPad('exec-1');
    expect(flush).toHaveBeenCalledTimes(1);
    unregister();
    await flushWorkstreamPad('exec-1');
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("never holds the message when the pad's save fails, or when no pad is open", async () => {
    const unregister = registerWorkstreamPad('exec-2', saver(async () => { throw new Error('offline'); }));
    await expect(flushWorkstreamPad('exec-2')).resolves.toBeUndefined();
    unregister();
    await expect(flushWorkstreamPad(null)).resolves.toBeUndefined();
    await expect(flushWorkstreamPad('nothing-open')).resolves.toBeUndefined();
  });

  it('keeps the newer pad when an older mount unregisters late', async () => {
    const older = vi.fn(async () => {});
    const newer = vi.fn(async () => {});
    const unregisterOlder = registerWorkstreamPad('exec-3', saver(older));
    const unregisterNewer = registerWorkstreamPad('exec-3', saver(newer));
    unregisterOlder();
    await flushWorkstreamPad('exec-3');
    expect([older.mock.calls.length, newer.mock.calls.length]).toEqual([0, 1]);
    unregisterNewer();
  });
});
