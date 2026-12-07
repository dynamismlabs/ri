/** Ri has quit when its own process exits. Playwright's ElectronApplication 'close' waits for more:
 * it fires when the process's output pipes close, and Chromium's helper processes (renderer, GPU,
 * utility) inherit those pipes. On a slow runner a helper can outlive Ri, and a check that only
 * waits for 'close' then reports a Quit that never finished. These helpers wait for Ri's own exit,
 * fail if Ri itself is still running, and name and end any helper that is still holding on.
 *
 * Ri itself used to stop partway through exiting: its main process stayed up with its helpers
 * and an unreaped child, its event loop no longer running. Its main thread was in Electron's box
 * for an uncaught error, which Ri no longer shows while quitting (desktop/app-exit.ts). If a Quit
 * hangs again, the failure prints what each of its threads was doing, which is where the cause
 * will show. A Quit that ends Ri by a signal (a crash, or its exit watchdog) fails too. */
import { execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import type { ElectronApplication } from 'playwright-core';

/** How long Ri may take to exit after Quit. */
export const EXIT_MS = 30_000;
/** How long Chromium's helpers get to let go of Ri's output after Ri has exited. */
export const HELPER_GRACE_MS = 10_000;
/** Lines of thread stacks a failure prints. The main thread comes first in both formats. */
const STACK_LINES = 800;

export interface ExitOptions {
  /** What asked Ri to quit, for messages. */
  label?: string;
  timeout?: number;
  grace?: number;
  /** A failure report; helpers that outlive Ri are listed under `lingeringHelpers`. */
  report?: Record<string, unknown>;
  /** Lists the processes still in a process group. Tests stand in for `ps`. */
  group?: (pgid: number) => string[];
  /** Describes what a process's threads are doing. Tests stand in for `sample` and gdb. */
  stacks?: (pid: number) => string;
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

function output(command: string, args: string[]) {
  try { return execFileSync(command, args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (error) {
    const failed = error as { stdout?: string; stderr?: string; message: string };
    return failed.stdout || `(${command} failed: ${(failed.stderr || failed.message).trim().split('\n')[0]})`;
  }
}

/** What each thread of a stuck process is doing. macOS's `sample` reads a process its user owns.
 * Ubuntu lets ptrace reach only a tracer's own descendants, so gdb runs through passwordless sudo,
 * which CI runners have; each thread's name and kernel wait come from /proc either way. */
export function threadStacks(pid: number): string {
  if (process.platform === 'darwin') return output('sample', [String(pid), '2', '-mayDie']);
  if (process.platform !== 'linux') return '';
  const read = (file: string) => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return '?'; } };
  let threads: string[] = [];
  try { threads = fs.readdirSync(`/proc/${pid}/task`); } catch { /* The process has gone. */ }
  const waits = threads.map(tid => `${tid} ${read(`/proc/${pid}/task/${tid}/comm`)} wchan=${read(`/proc/${pid}/task/${tid}/wchan`)}`);
  return [`Threads (id, name, kernel wait):`, ...waits, '', output('sudo', ['-n', 'gdb', '-p', String(pid), '-batch', '-nx', '-ex', 'thread apply all bt 40'])].join('\n');
}

function clip(text: string, lines = STACK_LINES) {
  const all = text.split('\n');
  return all.length > lines ? [...all.slice(0, lines), `… ${all.length - lines} more lines`].join('\n') : text;
}

/** Waits for `child` to exit after a Quit, then for `closed` (Playwright's view of its pipes). */
export async function awaitExit(child: ChildProcess, closed: Promise<unknown>, options: ExitOptions = {}) {
  const { label = 'Quit', timeout = EXIT_MS, grace = HELPER_GRACE_MS, report, group = processGroup, stacks = threadStacks } = options;
  const pid = child.pid;
  if (!await exitedWithin(child, timeout)) {
    const left = pid ? group(pid) : [];
    const threads = pid ? stacks(pid) : '';
    if (threads) console.error(`[viewer-exit] What Ri's threads were doing ${timeout / 1000} s after ${label}:\n${clip(threads)}`);
    throw new Error(`Ri did not exit within ${timeout / 1000} s of ${label}.${left.length ? ` Its process group:\n${left.join('\n')}` : ''}`);
  }
  if (!await within(closed, grace)) {
    // Ri exited. Whatever still holds its output is one of Chromium's helpers.
    const left = pid ? group(pid) : [];
    console.warn(`::warning::Ri exited after ${label}, but ${left.length || 'no listed'} helper process(es) still held its output ${grace / 1000} s later. Ending them.${left.length ? `\n${left.join('\n')}` : ''}`);
    if (report) ((report.lingeringHelpers ??= []) as unknown[]).push({ label, processes: left });
    if (pid && process.platform !== 'win32') { try { process.kill(-pid, 'SIGKILL'); } catch { /* The group already ended. */ } }
    if (!await within(closed, grace)) throw new Error(`Ri exited after ${label}, but its output never closed, even after ending its helpers.`);
  }
  // A Quit ends Ri with an exit code. A signal means it crashed on the way out, or that its exit
  // watchdog ended it after a hang, which its output names (desktop/app-exit.ts).
  if (child.signalCode) throw new Error(`Ri ended with ${child.signalCode} after ${label} instead of exiting.`);
}

/** Runs `trigger` (a Quit) and waits until Ri has exited and Playwright has let go of it. A Quit can
 * end Ri before the call that asked for it returns, and a Ri that stops partway through exiting may
 * never answer it at all, so Ri's exit settles the wait. The call's own error counts only while Ri
 * is still running. */
export async function viewerExit(app: ElectronApplication, trigger: () => Promise<unknown>, options: ExitOptions = {}) {
  const child = app.process();
  const closed = new Promise<void>(resolve => app.once('close', () => resolve()));
  const asked = trigger().then(() => undefined, (error: unknown) => error ?? new Error(`${options.label ?? 'Quit'} failed`));
  const failure = await Promise.race([asked, exitedWithin(child, options.timeout ?? EXIT_MS).then(() => undefined)]);
  if (failure !== undefined && !(await exitedWithin(child, 2_000))) throw failure;
  await awaitExit(child, closed, options);
}
