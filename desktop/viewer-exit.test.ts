import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ElectronApplication } from 'playwright-core';
import { awaitExit, exitedWithin, groupRows, processGroup, viewerExit } from './viewer-exit';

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

  it.skipIf(!posix)('fails when the app ends by a signal instead of exiting', async () => {
    const child = spawn(process.execPath, ['-e', "process.kill(process.pid, 'SIGSEGV')"], { stdio: ['ignore', 'pipe', 'pipe'] });
    started.push(child);
    await expect(awaitExit(child, once(child, 'close'), { label: 'Quit', timeout: 10_000, grace: 10_000 }))
      .rejects.toThrow('Ri ended with SIGSEGV after Quit instead of exiting.');
  });

  it('fails when the app itself is still running, naming its group and printing its threads', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { child, closed } = leader(0, 60_000);
    const stacks = vi.fn(() => 'Thread 1 (main): uv_run');
    await expect(awaitExit(child, closed, { label: 'menu Quit', timeout: 300, group: () => ['1 1 00:01 Ri'], stacks }))
      .rejects.toThrow(/Ri did not exit within 0.3 s of menu Quit\. Its process group:\n1 1 00:01 Ri/);
    expect(stacks).toHaveBeenCalledWith(child.pid);
    expect(error).toHaveBeenCalledWith("[viewer-exit] What Ri's threads were doing 0.3 s after menu Quit:\nThread 1 (main): uv_run");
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

/** Just enough of Playwright's ElectronApplication: its process, and 'close' when its output closes. */
const electronApp = (child: ChildProcess) => ({ process: () => child, once: (_event: 'close', listener: () => void) => child.once('close', listener) }) as unknown as ElectronApplication;
const never = () => new Promise<never>(() => {});

describe('viewerExit', () => {
  it('finishes when the app exits even though the Quit call never answers', async () => {
    // A Ri that exits mid-call, or stops partway through exiting, may never answer the evaluate that asked.
    const { child } = leader(0, 200);
    await viewerExit(electronApp(child), never, { timeout: 10_000 });
    expect(child.exitCode).toBe(0);
  });

  it("reports the Quit call's own error at once while the app keeps running", async () => {
    const { child } = leader(0, 60_000);
    const started = Date.now();
    await expect(viewerExit(electronApp(child), () => Promise.reject(new Error('Missing or disabled native command: ri-quit')), { timeout: 20_000 }))
      .rejects.toThrow('Missing or disabled native command: ri-quit');
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('fails within its limits when the app neither answers nor exits', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { child } = leader(0, 60_000);
    await expect(viewerExit(electronApp(child), never, { label: 'Quit', timeout: 300, group: () => [], stacks: () => 'stuck' }))
      .rejects.toThrow('Ri did not exit within 0.3 s of Quit.');
  });
});
