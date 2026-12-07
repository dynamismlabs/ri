/** Ri's last steps after Quit, and what keeps a late error from stopping them.
 *
 * Electron shows a main-process error that nothing caught in a native error box
 * (`process.on('uncaughtException')` in Electron's lib/browser/init.ts). On macOS that box is
 * `-[NSAlert runModal]`: no task, timer or child exit runs on the main thread until someone
 * answers it, and app.exit cannot finish while it is open, because Chromium holds back the
 * quit of its run loop while a modal window is up. A Quit that met one never ended. Gate run
 * 47542054934 sampled Ri 30 s after Quit with its main thread in that box.
 *
 * The error came from a destroyed window. Every property of one throws "Object has been
 * destroyed", and the hooks on its session still run for requests the page made just before it
 * closed, after the window is gone. So Ri reads its window through `liveContents`, writes an
 * uncaught error to its output and never shows the box while quitting (`uncaughtErrors`), and
 * ends itself if it is somehow still running a few seconds after app.exit (`exitWatchdog`). */
import fs from 'node:fs';
import { Worker } from 'node:worker_threads';

interface Destroyable { isDestroyed(): boolean }

/** A window's page while the window and the page are both open, else undefined. Reads nothing
 * else from a destroyed window, since that throws. */
export function liveContents<T extends Destroyable>(window: (Destroyable & { readonly webContents: T }) | undefined): T | undefined {
  if (!window || window.isDestroyed()) return undefined;
  const contents = window.webContents;
  return contents.isDestroyed() ? undefined : contents;
}

/** The title and first line of Electron's own box for an uncaught main-process error. */
export const UNCAUGHT_TITLE = 'A JavaScript error occurred in the main process';
const UNCAUGHT_HEADING = 'Uncaught Exception:';

function describeError(error: unknown) {
  if (error instanceof Error) return error.stack || `${error.name}: ${error.message}`;
  try { return typeof error === 'string' ? error : JSON.stringify(error) ?? String(error); }
  catch { return String(error); }
}

/** One line, so the smoke runs' relay (which passes on `[desktop]` lines) carries the stack too. */
function oneLine(text: string) {
  return text.split('\n').map(line => line.trim()).filter(Boolean).join(' | ');
}

/** Ri's handler for an error nothing caught, in place of Electron's. It writes the error to Ri's
 * output, where a smoke run's log shows it, and shows Electron's box only to a person who can
 * answer it: never while Ri is quitting, and never in an automated run. */
export function uncaughtErrors(deps: {
  quitting(): boolean;
  /** An automated run (`RI_DESKTOP_SMOKE`): nobody is there to answer a box. */
  automated: boolean;
  redact(text: string): string;
  log(line: string): void;
  show(title: string, content: string): void;
}) {
  return (error: unknown, origin?: string) => {
    try {
      const detail = deps.redact(describeError(error));
      const quitting = deps.quitting();
      const kind = origin === 'unhandledRejection' ? 'An unhandled rejection' : 'An uncaught error';
      deps.log(`[desktop] ${kind}${quitting ? ' while quitting' : ''}: ${oneLine(detail)}`);
      if (quitting || deps.automated) return;
      deps.show(UNCAUGHT_TITLE, `${UNCAUGHT_HEADING}\n${detail}`);
    } catch {
      // A throw from this handler would end Ri on the spot, without its Quit.
    }
  };
}

/** How long Ri may still be running after app.exit before it names what is open and ends itself. */
export const EXIT_LIMIT_MS = 5_000;
/** When a thread of its own ends Ri, for a main thread that cannot run even that check. */
export const EXIT_BACKSTOP_MS = 10_000;

/** What is still open, for the line Ri writes when it has not exited in time. */
export function describeOpen(open: { windows: number; pages: number; resources: string[] }) {
  const counts = new Map<string, number>();
  for (const resource of open.resources) counts.set(resource, (counts.get(resource) ?? 0) + 1);
  const resources = [...counts].map(([name, count]) => count > 1 ? `${name} x${count}` : name).join(', ') || 'none';
  return `${open.windows} window(s), ${open.pages} page(s), Node resources: ${resources}`;
}

/** Writes a line straight to stderr, which needs no event loop and survives an immediate kill. */
export function writeLine(line: string) {
  try { fs.writeSync(2, `${line}\n`); } catch { /* No stderr, as in a GUI launch on Windows. */ }
}

const BACKSTOP_SOURCE = `
const { workerData } = require('node:worker_threads');
setTimeout(() => {
  try { require('node:fs').writeSync(2, workerData.line + '\\n'); } catch {}
  process.kill(workerData.pid, 'SIGKILL');
}, workerData.ms);
`;

/** Ends this process after `ms` from a worker thread, which keeps its own event loop and runs
 * while the main thread is held by a native dialog. Chromium's shutdown stops it with the rest of
 * Node. Start it only once app.exit has returned (`finishQuit`): before Electron's main loop runs,
 * as in a second instance that quits at launch, app.exit ends the process on the spot, and a
 * worker still running then crashes it with SIGSEGV. */
export function startExitBackstop(ms: number, line: string) {
  const worker = new Worker(BACKSTOP_SOURCE, { eval: true, workerData: { ms, line, pid: process.pid } });
  worker.on('error', error => writeLine(`[desktop] The exit backstop stopped: ${error.message}`));
  worker.unref();
  return worker;
}

export interface ExitWatchdog {
  /** What is still open, read on the main thread when the limit passes. */
  describe(): string;
  log(line: string): void;
  /** Ends this process at once. */
  kill(): void;
  /** Ends this process after `ms` even if the main thread cannot run (`startExitBackstop`). */
  backstop(ms: number, line: string): void;
  limitMs?: number;
  backstopMs?: number;
}

/** After app.exit, a process that is still running either has a main thread that still runs, which
 * names what is open and ends Ri at the limit, or one that is held, which the backstop ends later. */
export function exitWatchdog(deps: ExitWatchdog) {
  const limit = deps.limitMs ?? EXIT_LIMIT_MS;
  const backstop = deps.backstopMs ?? EXIT_BACKSTOP_MS;
  try {
    deps.backstop(backstop, `[desktop] Ri was still running ${backstop / 1000} s after exiting and its main thread did not answer, as when a native dialog holds it. Ending Ri now.`);
  } catch (error) {
    deps.log(`[desktop] Could not start the exit backstop: ${error instanceof Error ? error.message : String(error)}`);
  }
  const timer = setTimeout(() => {
    let open: string;
    try { open = deps.describe(); } catch (error) { open = `unknown (${error instanceof Error ? error.message : String(error)})`; }
    deps.log(`[desktop] Ri was still running ${limit / 1000} s after exiting. Still open: ${open}. Ending Ri now.`);
    deps.kill();
  }, limit);
  timer.unref?.();
  return timer;
}

/** The end of Quit, once the backend has stopped: each stage in order, a stage that throws named
 * and passed over, then app.exit and the watchdog. app.exit returns only when it leaves the exit
 * to Chromium's shutdown, which can be held up, so the watchdog starts after it. When Electron's
 * main loop has not started, app.exit ends the process at once and the watchdog never starts,
 * which is what a worker thread needs (`startExitBackstop`). Nothing runs on this thread between
 * the two, so nothing can hold it before the watchdog is armed. */
export function finishQuit(steps: {
  code: number;
  stages: [description: string, run: () => void][];
  exit(code: number): void;
  log(line: string): void;
  watchdog(): void;
}) {
  for (const [description, run] of steps.stages) {
    try { run(); }
    catch (error) { steps.log(`[desktop] Could not ${description} while quitting: ${oneLine(describeError(error))}`); }
  }
  steps.log(`[desktop] Exiting (code ${steps.code})`);
  steps.exit(steps.code);
  try { steps.watchdog(); }
  catch (error) { steps.log(`[desktop] Could not watch the exit: ${oneLine(describeError(error))}`); }
}
