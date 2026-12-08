/**
 * Where backups go and how the last ones went (docs/backups.md).
 *
 * Everything lives in `.config/backups/`, which belongs to this computer:
 * backups never carry it (`CONFIG_MACHINE_LOCAL` in `src/lib/home/backup.ts`),
 * so the recovery key is never inside what it locks, and a Home moved to
 * another computer chooses its own place there.
 *
 *   settings.json  the place, how many to keep, the after-backup command, the key
 *   status.json    the last attempt, the last success, a failing streak, checks
 *   running.json   the backup or check running now, by process id
 *
 * The server only reads these and starts runs. The run itself is a separate
 * `ri backup` process (`schedule.ts`), so all three are files, not memory.
 */

import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, withFileLock } from '@/lib/config/atomic-file';
import { getAppRoot, getConfigDir } from '@/lib/config/paths';
import type { ListedBackup } from './list';
import { newRecoveryKey, parseRecoveryKey, recoveryKeyId } from './pack';

export const DEFAULT_KEEP = 7;
export const MAX_KEEP = 60;

export interface BackupSettings {
  /** The folder backups go into. Null means the default beside the Home (`defaultPlace`). */
  place: string | null;
  /** True once the person has chosen a place, the default included. Get started asks until then. */
  placeChosen: boolean;
  /** How many of this Home's backups to keep in the place. */
  keep: number;
  /** A shell command run after each backup, to send it on (docs: cloud storage). */
  after: string | null;
  /** Locks the Home's secrets inside each backup (`pack.ts`). */
  recoveryKey: string;
}

export interface BackupRunRecord {
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  /** What went wrong, in words a person can act on. */
  error?: string;
  /** The finished backup's folder, when one was written. */
  dir?: string;
  bytes?: number;
  seconds?: number;
  by: 'schedule' | 'person';
}

export interface BackupCheckRecord {
  at: string;
  ok: boolean;
  problems: string[];
}

export interface BackupStatus {
  /** When this Home first looked at backups. The first nightly backup is the next 03:30 after it. */
  firstSeenAt: string;
  lastAttempt?: BackupRunRecord;
  lastSuccess?: BackupRunRecord;
  /** The first failed attempt since the last success, while backups keep failing. */
  failingSince?: string | null;
  /** The `failingSince` a notification already went out for, so a streak notifies once. */
  notifiedFailingSince?: string | null;
  /** Checks by backup folder name. Dropped with the backup. */
  checks?: Record<string, BackupCheckRecord>;
  /**
   * This Home's backups in its place, as the last run found them. The server
   * shows this and never reads the place itself: a drive that stopped
   * answering would hang its one thread. `ri backup` processes keep it current.
   */
  listing?: { place: string; at: string; backups: ListedBackup[] };
}

export interface RunningMark {
  pid: number;
  startedAt: string;
  kind: 'backup' | 'check';
  by: 'schedule' | 'person';
  /** The backup a check is reading. */
  target?: string;
}

export function backupStateDir(): string {
  return path.join(/* turbopackIgnore: true */ getConfigDir(), 'backups');
}

const settingsPath = () => path.join(/* turbopackIgnore: true */ backupStateDir(), 'settings.json');
const statusPath = () => path.join(/* turbopackIgnore: true */ backupStateDir(), 'status.json');
const runningPath = () => path.join(/* turbopackIgnore: true */ backupStateDir(), 'running.json');

/** The default place: a folder beside the Home, `~/ri-backups` for `~/ri`. Same disk, so it guards against mistakes, not a dead disk. */
export function defaultPlace(root = getAppRoot()): string {
  const resolved = path.resolve(/* turbopackIgnore: true */ root);
  return path.join(/* turbopackIgnore: true */ path.dirname(resolved), `${path.basename(resolved)}-backups`);
}

export function resolvedPlace(settings: BackupSettings, root = getAppRoot()): string {
  return settings.place ?? defaultPlace(root);
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    // A file cut short or hand-edited badly: start over rather than stop backing up.
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

function normalizeSettings(raw: Partial<BackupSettings> | null): BackupSettings | null {
  if (!raw || typeof raw.recoveryKey !== 'string' || !parseRecoveryKey(raw.recoveryKey)) return null;
  const keep = Number.isInteger(raw.keep) ? Math.min(Math.max(raw.keep!, 1), MAX_KEEP) : DEFAULT_KEEP;
  return {
    place: typeof raw.place === 'string' && raw.place ? raw.place : null,
    placeChosen: raw.placeChosen === true,
    keep,
    after: typeof raw.after === 'string' && raw.after.trim() ? raw.after : null,
    recoveryKey: raw.recoveryKey,
  };
}

/** The settings, made with a new recovery key the first time anything asks. */
export function readBackupSettings(): BackupSettings {
  const existing = normalizeSettings(readJson<Partial<BackupSettings>>(settingsPath()));
  if (existing) return existing;
  return withFileLock(settingsPath(), () => {
    const again = normalizeSettings(readJson<Partial<BackupSettings>>(settingsPath()));
    if (again) return again;
    const fresh: BackupSettings = { place: null, placeChosen: false, keep: DEFAULT_KEEP, after: null, recoveryKey: newRecoveryKey() };
    atomicWriteFile(settingsPath(), JSON.stringify(fresh, null, 2) + '\n');
    return fresh;
  });
}

/** Change some settings. The recovery key never changes here: backups already locked with it would stop opening. */
export function updateBackupSettings(patch: Partial<Omit<BackupSettings, 'recoveryKey'>>): BackupSettings {
  readBackupSettings();
  return withFileLock(settingsPath(), () => {
    const current = normalizeSettings(readJson<Partial<BackupSettings>>(settingsPath()))!;
    const next = normalizeSettings({ ...current, ...patch, recoveryKey: current.recoveryKey })!;
    atomicWriteFile(settingsPath(), JSON.stringify(next, null, 2) + '\n');
    return next;
  });
}

export function recoveryKeyBytes(settings: BackupSettings): Buffer {
  return parseRecoveryKey(settings.recoveryKey)!;
}

export function currentKeyId(settings: BackupSettings): string {
  return recoveryKeyId(recoveryKeyBytes(settings));
}

export function readBackupStatus(now: Date = new Date()): BackupStatus {
  const existing = readJson<BackupStatus>(statusPath());
  if (existing?.firstSeenAt) return existing;
  return updateBackupStatus((s) => s, now);
}

/** Read, change and write the status under its lock. */
export function updateBackupStatus(change: (status: BackupStatus) => BackupStatus, now: Date = new Date()): BackupStatus {
  return withFileLock(statusPath(), () => {
    const current = readJson<BackupStatus>(statusPath());
    const base: BackupStatus = current?.firstSeenAt ? current : { firstSeenAt: now.toISOString() };
    const next = change(base);
    atomicWriteFile(statusPath(), JSON.stringify(next, null, 2) + '\n');
    return next;
  });
}

/** Record a finished attempt: last attempt, last success, and the failing streak. */
export function recordBackupRun(run: BackupRunRecord): BackupStatus {
  return updateBackupStatus((s) => ({
    ...s,
    lastAttempt: run,
    lastSuccess: run.ok ? run : s.lastSuccess,
    failingSince: run.ok ? null : (s.failingSince ?? run.startedAt),
  }));
}

export function recordBackupCheck(name: string, check: BackupCheckRecord): BackupStatus {
  return updateBackupStatus((s) => ({ ...s, checks: { ...s.checks, [name]: check } }));
}

/** Record what's in the place now, for the server to show. */
export function recordListing(place: string, backups: ListedBackup[]): void {
  updateBackupStatus((s) => ({ ...s, listing: { place, at: new Date().toISOString(), backups } }));
}

/** Drop the checks of backups no longer in the place. */
export function forgetChecks(keepNames: Set<string>): void {
  updateBackupStatus((s) => ({
    ...s,
    checks: Object.fromEntries(Object.entries(s.checks ?? {}).filter(([name]) => keepNames.has(name))),
  }));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** What's running now, or null. A mark left by a process that's gone counts as nothing. */
export function readRunning(): RunningMark | null {
  const mark = readJson<RunningMark>(runningPath());
  return mark && alive(mark.pid) ? mark : null;
}

/** Mark this process as running a backup or check. Null when another one already is. */
export function claimRunning(mark: Omit<RunningMark, 'pid' | 'startedAt'>): RunningMark | null {
  fs.mkdirSync(backupStateDir(), { recursive: true, mode: 0o700 });
  const full: RunningMark = { ...mark, pid: process.pid, startedAt: new Date().toISOString() };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(/* turbopackIgnore: true */ runningPath(), JSON.stringify(full) + '\n', { flag: 'wx', mode: 0o600 });
      return full;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      if (readRunning()) return null;
      // Left by a run that died: clear it and try once more.
      fs.rmSync(/* turbopackIgnore: true */ runningPath(), { force: true });
    }
  }
  return null;
}

export function releaseRunning(): void {
  const mark = readJson<RunningMark>(runningPath());
  if (mark?.pid === process.pid) fs.rmSync(/* turbopackIgnore: true */ runningPath(), { force: true });
}
