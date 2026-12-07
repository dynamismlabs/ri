import { spawn } from 'node:child_process';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeOpen, EXIT_BACKSTOP_MS, EXIT_LIMIT_MS, exitWatchdog, finishQuit, liveContents, UNCAUGHT_TITLE, uncaughtErrors } from './app-exit';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/** Like Electron's BrowserWindow: once destroyed, every other property throws. */
function nativeWindow(state: { window?: boolean; page?: boolean } = {}) {
  const page = { id: 7, isDestroyed: () => !!state.page };
  return {
    isDestroyed: () => !!state.window,
    get webContents() {
      if (state.window) throw new TypeError('Object has been destroyed');
      return page;
    },
  };
}

describe('liveContents', () => {
  it('returns the page of an open window', () => {
    expect(liveContents(nativeWindow())?.id).toBe(7);
  });

  it('returns nothing for a destroyed window without reading it, which would throw', () => {
    expect(liveContents(nativeWindow({ window: true }))).toBeUndefined();
    expect(liveContents(undefined)).toBeUndefined();
  });

  it('returns nothing for an open window whose page is gone', () => {
    expect(liveContents(nativeWindow({ page: true }))).toBeUndefined();
  });
});

describe('uncaughtErrors', () => {
  function handler(options: { quitting?: boolean; automated?: boolean } = {}) {
    const log = vi.fn<(line: string) => void>();
    const show = vi.fn<(title: string, content: string) => void>();
    const handle = uncaughtErrors({ quitting: () => !!options.quitting, automated: !!options.automated,
      redact: text => text.replaceAll('secret-token', '[credential redacted]'), log, show });
    return { handle, log, show };
  }
  const destroyed = () => {
    const error = new TypeError('Object has been destroyed');
    error.stack = 'TypeError: Object has been destroyed\n    at Session.<anonymous> (main.cjs:10:5)\n    at secret-token';
    return error;
  };

  it('writes the error to the log as one [desktop] line and shows Electron\'s box to a person', () => {
    const { handle, log, show } = handler();
    handle(destroyed(), 'uncaughtException');
    expect(log).toHaveBeenCalledWith('[desktop] An uncaught error: TypeError: Object has been destroyed | at Session.<anonymous> (main.cjs:10:5) | at [credential redacted]');
    expect(show).toHaveBeenCalledWith(UNCAUGHT_TITLE, 'Uncaught Exception:\nTypeError: Object has been destroyed\n    at Session.<anonymous> (main.cjs:10:5)\n    at [credential redacted]');
  });

  it('never shows the box while quitting, where it would keep Ri from exiting', () => {
    const { handle, log, show } = handler({ quitting: true });
    handle(destroyed(), 'uncaughtException');
    expect(log.mock.calls[0][0]).toMatch(/^\[desktop\] An uncaught error while quitting: TypeError: Object has been destroyed/);
    expect(show).not.toHaveBeenCalled();
  });

  it('only logs in an automated run, where nobody can answer the box', () => {
    const { handle, log, show } = handler({ automated: true });
    handle(new Error('late'), 'uncaughtException');
    expect(log).toHaveBeenCalledOnce();
    expect(show).not.toHaveBeenCalled();
  });

  it('names an unhandled rejection and describes values that are not errors', () => {
    const { handle, log } = handler({ automated: true });
    handle({ reason: 'aborted' }, 'unhandledRejection');
    handle('plain text');
    expect(log.mock.calls.map(call => call[0])).toEqual(['[desktop] An unhandled rejection: {"reason":"aborted"}', '[desktop] An uncaught error: plain text']);
  });

  it('never throws, since a throw from this handler would end Ri at once', () => {
    const handle = uncaughtErrors({ quitting: () => false, automated: false, redact: text => text,
      log: () => { throw new Error('stdout closed'); }, show: () => { throw new Error('no display'); } });
    expect(() => handle(new Error('first'))).not.toThrow();
  });
});

describe('describeOpen', () => {
  it('counts windows, pages and Node resources by kind', () => {
    expect(describeOpen({ windows: 1, pages: 2, resources: ['Timeout', 'PipeWrap', 'Timeout', 'ProcessWrap'] }))
      .toBe('1 window(s), 2 page(s), Node resources: Timeout x2, PipeWrap, ProcessWrap');
    expect(describeOpen({ windows: 0, pages: 0, resources: [] })).toBe('0 window(s), 0 page(s), Node resources: none');
  });
});

describe('exitWatchdog', () => {
  it('starts the backstop at once, then names what is open and ends Ri at the limit', () => {
    vi.useFakeTimers();
    const log = vi.fn<(line: string) => void>();
    const kill = vi.fn();
    const backstop = vi.fn<(ms: number, line: string) => void>();
    exitWatchdog({ describe: () => '1 window(s)', log, kill, backstop });
    expect(backstop).toHaveBeenCalledWith(EXIT_BACKSTOP_MS, expect.stringMatching(/^\[desktop\] Ri was still running 10 s after exiting and its main thread did not answer/));
    vi.advanceTimersByTime(EXIT_LIMIT_MS - 1);
    expect(kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(log).toHaveBeenCalledWith('[desktop] Ri was still running 5 s after exiting. Still open: 1 window(s). Ending Ri now.');
    expect(kill).toHaveBeenCalledOnce();
  });

  it('ends Ri even when it cannot say what is open or start the backstop', () => {
    vi.useFakeTimers();
    const log = vi.fn<(line: string) => void>();
    const kill = vi.fn();
    exitWatchdog({ describe: () => { throw new Error('gone'); }, log, kill, backstop: () => { throw new Error('no threads'); }, limitMs: 100 });
    expect(log).toHaveBeenCalledWith('[desktop] Could not start the exit backstop: no threads');
    vi.advanceTimersByTime(100);
    expect(log).toHaveBeenLastCalledWith('[desktop] Ri was still running 0.1 s after exiting. Still open: unknown (gone). Ending Ri now.');
    expect(kill).toHaveBeenCalledOnce();
  });
});

describe('finishQuit', () => {
  it('runs each stage, logs the exit, and arms the watchdog once app.exit returns', () => {
    const order: string[] = [];
    finishQuit({ code: 1,
      stages: [['release the viewer session', () => order.push('release')], ['close the window', () => order.push('destroy')]],
      log: line => order.push(line), watchdog: () => order.push('watchdog'), exit: code => order.push(`exit ${code}`) });
    expect(order).toEqual(['release', 'destroy', '[desktop] Exiting (code 1)', 'exit 1', 'watchdog']);
  });

  // Before Electron's main loop runs, app.exit ends the process on the spot, and a backstop
  // worker still running then would crash it. A throw stands in for a call that never returns.
  it('starts no watchdog when app.exit does not return', () => {
    const watchdog = vi.fn();
    const ended = new Error('the process ended');
    expect(() => finishQuit({ code: 0, stages: [], log: () => {}, watchdog, exit: () => { throw ended; } })).toThrow(ended);
    expect(watchdog).not.toHaveBeenCalled();
  });

  it('names a stage that throws and still exits', () => {
    const log = vi.fn<(line: string) => void>();
    const exit = vi.fn();
    const destroy = vi.fn();
    finishQuit({ code: 0, log, exit, watchdog: () => { throw new Error('no timers'); },
      stages: [['close the local page', () => { throw new TypeError('Object has been destroyed'); }], ['close the window', destroy]] });
    expect(log.mock.calls.map(call => call[0])).toEqual([
      expect.stringMatching(/^\[desktop\] Could not close the local page while quitting: TypeError: Object has been destroyed/),
      '[desktop] Exiting (code 0)',
      expect.stringMatching(/^\[desktop\] Could not watch the exit: Error: no timers/),
    ]);
    expect(destroy).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
  });
});

/** Runs app-exit's real backstop in a Node process of its own, since it ends the process it runs in. */
function runBackstop(body: string) {
  const helper = path.resolve('desktop/app-exit.ts');
  const script = `const { startExitBackstop } = require(${JSON.stringify(helper)}); ${body}`;
  const child = spawn(process.execPath, ['--import', 'tsx', '-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const started = Date.now();
  return new Promise<{ code: number | null; signal: NodeJS.Signals | null; stderr: string; ms: number }>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal, stderr, ms: Date.now() - started }));
  });
}

describe('startExitBackstop', () => {
  it('ends the process while its main thread is held, as by a native dialog', async () => {
    // Atomics.wait blocks the main thread the way -[NSAlert runModal] did: no timer of its own can run.
    const result = await runBackstop(`startExitBackstop(300, '[desktop] backstop fired'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000); console.error('main thread woke');`);
    expect(result.stderr).toContain('[desktop] backstop fired');
    expect(result.stderr).not.toContain('main thread woke');
    if (process.platform !== 'win32') expect(result.signal).toBe('SIGKILL');
    expect(result.ms).toBeLessThan(15_000);
  }, 30_000);

  it('keeps nothing alive when the process exits first', async () => {
    const result = await runBackstop(`startExitBackstop(20000, '[desktop] backstop fired');`);
    expect(result).toMatchObject({ code: 0, signal: null });
    expect(result.stderr).not.toContain('backstop fired');
    expect(result.ms).toBeLessThan(15_000);
  }, 30_000);
});
