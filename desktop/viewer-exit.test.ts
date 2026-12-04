import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { awaitExit, exitedWithin, groupRows, processGroup } from './viewer-exit';

const posix = process.platform !== 'win32';
const started: ChildProcess[] = [];

/** A stand-in for Electron: a group leader whose own child inherits its output, like a Chromium helper. */
function leader(helperMs: number, leaderMs = 0) {
  const helper = `setTimeout(() => {}, ${helperMs})`;
  const script = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(helper)}], { stdio: 'inherit' }); setTimeout(() => process.exit(0), ${leaderMs});`;
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'], detached: posix });
  started.push(child);
  return { child, closed: once(child, 'close') };
}

afterEach(() => {
  for (const child of started.splice(0)) if (child.pid && posix) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }
  vi.restoreAllMocks();
});

describe('groupRows', () => {
  it('keeps only the members of one process group', () => {
    const ps = ['  101   101   00:05 /Applications/Ri.app/Contents/MacOS/Ri', '  102   101   00:04 Ri Helper (Renderer) --type=renderer', '  103   999   00:04 unrelated 101', ''].join('\n');
    expect(groupRows(ps, 101)).toEqual(['101   101   00:05 /Applications/Ri.app/Contents/MacOS/Ri', '102   101   00:04 Ri Helper (Renderer) --type=renderer']);
  });
});

describe('awaitExit', () => {
  it('returns once the app exits and its output closes', async () => {
    const { child, closed } = leader(0);
    await awaitExit(child, closed, { timeout: 10_000, grace: 10_000 });
    expect(child.exitCode).toBe(0);
  });

  it('fails when the app itself is still running, naming its group', async () => {
    const { child, closed } = leader(0, 60_000);
    await expect(awaitExit(child, closed, { label: 'menu Quit', timeout: 300, group: () => ['1 1 00:01 Ri'] }))
      .rejects.toThrow(/Ri did not exit within 0.3 s of menu Quit\. Its process group:\n1 1 00:01 Ri/);
  });

  it.skipIf(!posix)('names and ends a helper that holds the output after the app exits', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const report: Record<string, unknown> = {};
    const { child, closed } = leader(60_000);
    expect(await exitedWithin(child, 10_000)).toBe(true);
    // The group still has the helper in it, which is what keeps 'close' from firing.
    expect(processGroup(child.pid!).some(row => row.includes('setTimeout'))).toBe(true);
    await awaitExit(child, closed, { label: 'Quit', grace: 500, report });
    expect(processGroup(child.pid!)).toEqual([]);
    expect(warn.mock.calls[0][0]).toMatch(/^::warning::Ri exited after Quit, but 1 helper process\(es\) still held its output/);
    expect(report.lingeringHelpers).toEqual([{ label: 'Quit', processes: [expect.stringContaining('setTimeout')] }]);
  });
});
