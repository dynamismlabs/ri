/** Ri has quit when its own process exits. Playwright's ElectronApplication 'close' waits for more:
 * it fires when the process's output pipes close, and Chromium's helper processes (renderer, GPU,
 * utility) inherit those pipes. On a slow runner a helper can outlive Ri, and a check that only
 * waits for 'close' then reports a Quit that never finished. These helpers wait for Ri's own exit,
 * fail if Ri itself is still running, and name and end any helper that is still holding on. */
import { execFileSync, type ChildProcess } from 'node:child_process';
import type { ElectronApplication } from 'playwright-core';

/** How long Ri may take to exit after Quit. */
export const EXIT_MS = 30_000;
/** How long Chromium's helpers get to let go of Ri's output after Ri has exited. */
export const HELPER_GRACE_MS = 10_000;

export interface ExitOptions {
  /** What asked Ri to quit, for messages. */
  label?: string;
  timeout?: number;
  grace?: number;
  /** A failure report; helpers that outlive Ri are listed under `lingeringHelpers`. */
  report?: Record<string, unknown>;
  /** Lists the processes still in a process group. Tests stand in for `ps`. */
  group?: (pgid: number) => string[];
}

/** Resolves true when `child` exits within `ms`, false when it is still running. */
export function exitedWithin(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); resolve(true); };
    const timer = setTimeout(() => { child.off('exit', done); resolve(false); }, ms);
    child.once('exit', done);
  });
}

function within(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then(() => true, () => true),
    new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** `ps` rows (`pid pgid elapsed command`) for one process group's members. */
export function groupRows(psOutput: string, pgid: number): string[] {
  return psOutput.split('\n').map(line => line.trim()).filter(line => line.split(/\s+/)[1] === String(pgid))
    .map(line => line.length > 240 ? `${line.slice(0, 240)}…` : line);
}

/** Playwright starts Electron as a process group leader on macOS and Linux, and Chromium's helpers
 * stay in that group, so the group outlives Ri and names whatever is left. Windows has no groups. */
export function processGroup(pgid: number): string[] {
  if (process.platform === 'win32') return [];
  try { return groupRows(execFileSync('ps', ['-A', '-o', 'pid=,pgid=,etime=,command='], { encoding: 'utf8', timeout: 10_000 }), pgid); }
  catch (error) { return [`(ps failed: ${error instanceof Error ? error.message : String(error)})`]; }
}

/** Waits for `child` to exit after a Quit, then for `closed` (Playwright's view of its pipes). */
export async function awaitExit(child: ChildProcess, closed: Promise<unknown>, options: ExitOptions = {}) {
  const { label = 'Quit', timeout = EXIT_MS, grace = HELPER_GRACE_MS, report, group = processGroup } = options;
  const pid = child.pid;
  if (!await exitedWithin(child, timeout)) {
    const left = pid ? group(pid) : [];
    throw new Error(`Ri did not exit within ${timeout / 1000} s of ${label}.${left.length ? ` Its process group:\n${left.join('\n')}` : ''}`);
  }
  if (await within(closed, grace)) return;
  // Ri exited. Whatever still holds its output is one of Chromium's helpers.
  const left = pid ? group(pid) : [];
  console.warn(`::warning::Ri exited after ${label}, but ${left.length || 'no listed'} helper process(es) still held its output ${grace / 1000} s later. Ending them.${left.length ? `\n${left.join('\n')}` : ''}`);
  if (report) ((report.lingeringHelpers ??= []) as unknown[]).push({ label, processes: left });
  if (pid && process.platform !== 'win32') { try { process.kill(-pid, 'SIGKILL'); } catch { /* The group already ended. */ } }
  if (!await within(closed, grace)) throw new Error(`Ri exited after ${label}, but its output never closed, even after ending its helpers.`);
}

/** Runs `trigger` (a Quit) and waits until Ri has exited and Playwright has let go of it. */
export async function viewerExit(app: ElectronApplication, trigger: () => Promise<unknown>, options: ExitOptions = {}) {
  const closed = new Promise<void>(resolve => app.once('close', () => resolve()));
  await trigger();
  await awaitExit(app.process(), closed, options);
}
