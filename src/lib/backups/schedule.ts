/**
 * When backups run, and what the server does about them (docs/backups.md).
 *
 * Every Home backs itself up once a night, at the first 03:30 after its last
 * attempt. A computer asleep or off at 03:30 backs up when it's next running,
 * the way launchd and cron's anacron do. A failed attempt tries again six
 * hours later, or at 03:30 if that comes first, so a drive plugged back in
 * the morning is backed up the same day.
 *
 * The server never runs a backup itself. Its timer starts `ri backup run` as
 * a separate process (the same launcher Ri's chats use, which pins this
 * Home), and reads the result from the status file when it next looks. That
 * keeps the work out of the server's one thread, and a backup running when
 * the server restarts for an update carries on.
 */

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getAppRoot, getDbPath, getTestAppRoot, getWorkDir } from '@/lib/config/paths';
import { ownCliCommand } from '@/lib/executor/session-cli';
import { notify, type NotifyDeps } from '@/lib/notifications/notify';
import { getNotifierUserId } from '@/lib/notifications/user';
import { untraced } from '@/lib/utils/untraced';
import type { ListedBackup } from './list';
import {
  checkKey,
  keepFor,
  placeLocation,
  readBackupSettings,
  readBackupStatus,
  readRunning,
  updateBackupStatus,
  type BackupCheckRecord,
  type BackupPlace,
  type BackupRunRecord,
  type BackupStatus,
  type PlaceStatus,
  type RunningMark,
} from './state';

export const NIGHTLY_HOUR = 3;
export const NIGHTLY_MINUTE = 30;
export const RETRY_AFTER_MS = 6 * 3600_000;

/** The first 03:30, local time, after `after`. */
export function nextNightlySlot(after: Date): Date {
  const slot = new Date(after);
  slot.setHours(NIGHTLY_HOUR, NIGHTLY_MINUTE, 0, 0);
  if (slot.getTime() <= after.getTime()) slot.setDate(slot.getDate() + 1);
  return slot;
}

/** When the next backup is due. */
export function nextBackupAt(status: BackupStatus): Date {
  const last = status.lastAttempt;
  if (!last) return nextNightlySlot(new Date(status.firstSeenAt));
  const slot = nextNightlySlot(new Date(last.startedAt));
  if (last.ok) return slot;
  const retry = new Date(new Date(last.finishedAt).getTime() + RETRY_AFTER_MS);
  return retry < slot ? retry : slot;
}

/** Off for test homes and when `RI_BACKUPS=off`, so smoke runs and throwaway Homes don't write backups. */
export function scheduledBackupsEnabled(): boolean {
  if (process.env.RI_BACKUPS === 'off') return false;
  return path.resolve(/* turbopackIgnore: true */ getAppRoot()) !== path.resolve(/* turbopackIgnore: true */ getTestAppRoot());
}

/** This server's CLI, run directly with Node: no launcher, no shell, so no argument is ever reparsed. */
export type CliCommand = { file: string; args: string[]; env: Record<string, string> };

/** Start `ri backup <args>` on its own. False when this server has no CLI to run. */
export function startBackupProcess(args: string[], command: CliCommand | null = ownCliCommand()): boolean {
  const cli = command;
  if (!cli) return false;
  const logDir = getWorkDir();
  fs.mkdirSync(/* turbopackIgnore: true */ logDir, { recursive: true, mode: 0o700 });
  const logFile = path.join(/* turbopackIgnore: true */ logDir, 'backup.log');
  // One run's output is enough to explain it.
  try {
    if (fs.statSync(/* turbopackIgnore: true */ logFile).size > 1_000_000) fs.rmSync(/* turbopackIgnore: true */ logFile, { force: true });
  } catch {
    // Not there yet.
  }
  const out = fs.openSync(/* turbopackIgnore: true */ logFile, 'a', 0o600);
  try {
    const child = spawn(untraced(cli.file), [...cli.args, 'backup', ...args], {
      // The Home's work folder, never the server's checkout: nothing a backup
      // writes by a relative path may land in code.
      cwd: logDir,
      env: { ...process.env, ...cli.env },
      detached: true,
      stdio: ['ignore', out, out],
      windowsHide: true,
    });
    child.on('error', (err) => console.warn('[backups] could not start a backup', err));
    child.unref();
  } finally {
    fs.closeSync(out);
  }
  return true;
}

export class BackupCliError extends Error {
  constructor(message: string, readonly timedOut = false) {
    super(message);
  }
}

/**
 * Ask `ri backup <args> --json` and read its answer. For work that touches a
 * folder the person chose: a drive that stopped answering hangs whatever
 * reads it, and the server has one thread, so that work happens in a short
 * process the server waits for, and gives up on, instead.
 */
export function askBackupCli<T>(args: string[], timeoutMs: number, command: CliCommand | null = ownCliCommand()): Promise<T> {
  if (!command) return Promise.reject(new BackupCliError("This Ri can't run its backup command here. Use `ri backup` in a terminal."));
  const cwd = getWorkDir();
  fs.mkdirSync(/* turbopackIgnore: true */ cwd, { recursive: true, mode: 0o700 });
  return new Promise((resolve, reject) => {
    execFile(
      untraced(command.file),
      [...command.args, 'backup', ...args, '--json'],
      { cwd, env: { ...process.env, ...command.env }, timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err && (err as { killed?: boolean }).killed) {
          reject(new BackupCliError(`It didn't answer within ${Math.round(timeoutMs / 1000)} seconds.`, true));
          return;
        }
        const line = String(stdout).trim().split('\n').reverse().find((l) => l.startsWith('{'));
        if (!line) {
          reject(new BackupCliError(String(stderr).trim().split('\n').at(-1) || (err ? err.message : 'It gave no answer.')));
          return;
        }
        try {
          resolve(JSON.parse(line) as T);
        } catch {
          reject(new BackupCliError('Its answer was cut short.'));
        }
      },
    );
  });
}

/**
 * Tell the person once when backups start failing: a notification on the
 * first failed attempt of a streak, which the next success ends. Kept in the
 * status file, so it holds across restarts and never repeats.
 */
export async function notifyIfFailing(status: BackupStatus, deps: NotifyDeps = {}): Promise<void> {
  const last = status.lastAttempt;
  if (!last || last.ok || !status.failingSince || status.notifiedFailingSince === status.failingSince) return;
  await notify(
    {
      type: 'system.backup_failed',
      userId: getNotifierUserId(),
      dedupeKey: `system.backup_failed:${status.failingSince}`,
      title: 'Backup failed',
      body: `${last.error ?? 'The last backup failed.'} Ri tries again in a few hours. Settings, Backups has the details.`,
      url: '/?settings=backups',
    },
    {},
    deps,
  );
  const failingSince = status.failingSince;
  updateBackupStatus((s) => ({ ...s, notifiedFailingSince: failingSince }));
}

/** One look from the server's timer: notify about a failure, start a backup that's due. */
export async function tickBackups(now: Date = new Date(), deps: NotifyDeps = {}): Promise<'started' | 'idle'> {
  if (!scheduledBackupsEnabled() || !fs.existsSync(/* turbopackIgnore: true */ getDbPath())) return 'idle';
  const status = readBackupStatus(now);
  await notifyIfFailing(status, deps);
  if (readRunning()) return 'idle';
  if (now < nextBackupAt(status)) return 'idle';
  return startBackupProcess(['run', '--scheduled']) ? 'started' : 'idle';
}

/** The timer the server starts at boot. Looks every ten minutes. */
export function startBackupTimer(run: (work: () => Promise<unknown>) => Promise<unknown>): () => void {
  const look = () => void run(() => tickBackups()).catch((err) => console.warn('[backups] check failed', err));
  const first = setTimeout(look, 60_000);
  const interval = setInterval(look, 10 * 60_000);
  first.unref?.();
  interval.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(interval);
  };
}

export interface PlaceOverview {
  id: string;
  kind: BackupPlace['kind'];
  label: string;
  /** The folder, or the rclone remote and path. */
  location: string;
  /** The folder beside the Home that every Home starts with. */
  isThisComputer: boolean;
  /** True when it survives this computer dying. Cloud storage always does. */
  offComputer: boolean;
  /** How many it keeps. */
  keep: number;
  /** True when that's its own number rather than the settings' one. */
  ownKeep: boolean;
  lastAttempt: NonNullable<PlaceStatus['lastAttempt']> | null;
  lastSuccess: NonNullable<PlaceStatus['lastSuccess']> | null;
  /** This Home's backups there as the last run found them, newest first. */
  backups: (ListedBackup & { check: BackupCheckRecord | null })[];
}

export interface BackupOverview {
  places: PlaceOverview[];
  /** This Home's own folder inside every place, once the first backup has named it. */
  homeFolder: string | null;
  /** True when no place survives this computer dying. */
  onlyThisComputer: boolean;
  placeChosen: boolean;
  keep: number;
  running: RunningMark | null;
  lastAttempt: BackupRunRecord | null;
  /** The last run that reached every place. */
  lastSuccess: BackupRunRecord | null;
  /** When backups have been failing since, while they are. */
  failingSince: string | null;
  nextAt: string;
  /** False for test homes and `RI_BACKUPS=off`. */
  enabled: boolean;
}

/**
 * Everything Settings and `ri backup status` show, from small files in the
 * Home only. Each place shows the backups the last run found there: the
 * server never reads a place itself (a hung drive would freeze it, a bucket
 * is a network call). `ri backup status` refreshes them first (`run.ts`).
 */
export function backupOverview(): BackupOverview {
  const settings = readBackupSettings();
  const status = readBackupStatus();
  const places = settings.places.map((place): PlaceOverview => {
    const s = status.places?.[place.id];
    return {
      id: place.id,
      kind: place.kind,
      label: place.label,
      location: placeLocation(place),
      isThisComputer: place.kind === 'folder' && place.path === null,
      offComputer: place.kind === 'cloud' || place.offComputer,
      keep: keepFor(place, settings),
      ownKeep: place.keep !== undefined,
      lastAttempt: s?.lastAttempt ?? null,
      lastSuccess: s?.lastSuccess ?? null,
      backups: (s?.listing?.backups ?? []).map((b) => ({ ...b, check: status.checks?.[checkKey(place.id, b.name)] ?? null })),
    };
  });
  return {
    places,
    homeFolder: settings.homeFolder ?? null,
    onlyThisComputer: !places.some((p) => p.offComputer),
    placeChosen: settings.placeChosen,
    keep: settings.keep,
    running: readRunning(),
    lastAttempt: status.lastAttempt ?? null,
    lastSuccess: status.lastSuccess ?? null,
    failingSince: status.failingSince ?? null,
    nextAt: nextBackupAt(status).toISOString(),
    enabled: scheduledBackupsEnabled(),
  };
}
