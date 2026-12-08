/**
 * Cloud storage places, through rclone (docs/backups.md).
 *
 * rclone reaches Backblaze B2, Cloudflare R2, Amazon S3, Google Cloud
 * Storage, SFTP and dozens more with one set of commands, and its remotes are
 * set up once with `rclone config` (guide: Send backups to cloud storage).
 * A cloud place is a remote and a path, `b2:my-ri-backups`. Ri uploads each
 * backup into this Home's own folder there, `<remote>/<Home folder>/<name>/`,
 * its summary last, so a backup without `ri-backup.json` was cut short. It
 * lists and removes only inside that folder, and only backups whose summary
 * names this Home or that rclone says have none.
 *
 * Only `ri backup` processes upload, list and remove. The server only asks
 * which remotes exist, off its thread.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { untraced } from '@/lib/utils/untraced';
import { BACKUP_NAME, BACKUP_SUMMARY, isOurs, type BackupSummary, type ListedBackup } from './list';

export class CloudError extends Error {}

/** rclone on this computer: `RI_RCLONE` (a stand-in in tests), then the PATH, then where installers put it. */
export function findRclone(): string | null {
  const override = process.env.RI_RCLONE;
  if (override) return fs.existsSync(/* turbopackIgnore: true */ override) ? override : null;
  const exe = process.platform === 'win32' ? 'rclone.exe' : 'rclone';
  const dirs = [
    ...(process.env.PATH ?? '').split(path.delimiter),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    path.join(/* turbopackIgnore: true */ os.homedir(), 'bin'),
    path.join(/* turbopackIgnore: true */ os.homedir(), '.local', 'bin'),
  ].filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(/* turbopackIgnore: true */ dir, exe);
    try {
      fs.accessSync(/* turbopackIgnore: true */ candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Not here.
    }
  }
  return null;
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(binary: string, args: string[], timeoutMs?: number): Promise<RunResult> {
  // A stand-in written in JavaScript (tests) runs with this Node.
  const [file, argv] = /\.m?js$/.test(binary) ? [process.execPath, [binary, ...args]] : [binary, args];
  return new Promise((resolve) => {
    execFile(untraced(file), argv, { maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/** The last useful line rclone printed, without its timestamp and level. */
function lastError(stderr: string): string {
  const lines = stderr.trim().split('\n').map((l) => l.replace(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} (ERROR|NOTICE|CRITICAL|Failed to \w+)\s*:?\s*/, '').trim()).filter(Boolean);
  return (lines.at(-1) ?? '').slice(0, 300);
}

async function rclone(args: string[], what: string): Promise<string> {
  const binary = findRclone();
  if (!binary) throw new CloudError('rclone isn\'t installed on this computer. Install it, then back up again.');
  const result = await run(binary, args);
  if (result.code !== 0) {
    const detail = lastError(result.stderr);
    throw new CloudError(`Couldn't ${what}${detail ? `: ${detail}` : '.'}`);
  }
  return result.stdout;
}

/** `remote:path` joined with a child, whatever the remote's path ends with. */
export function remoteJoin(remote: string, child: string): string {
  return remote.endsWith(':') || remote.endsWith('/') ? `${remote}${child}` : `${remote}/${child}`;
}

/** What rclone has set up here, for Settings. Never throws. */
export async function rcloneRemotes(): Promise<{ installed: boolean; remotes: string[] }> {
  const binary = findRclone();
  if (!binary) return { installed: false, remotes: [] };
  const result = await run(binary, ['listremotes'], 10_000);
  if (result.code !== 0) return { installed: true, remotes: [] };
  return { installed: true, remotes: result.stdout.split('\n').map((l) => l.trim()).filter((l) => l.endsWith(':')) };
}

/** Upload a packed backup folder as `<remote>/<name>`, its summary last. */
export async function uploadBackup(dir: string, remote: string, name: string): Promise<void> {
  const target = remoteJoin(remote, name);
  await rclone(['copy', dir, target, '--exclude', `/${BACKUP_SUMMARY}`], `upload to ${remote}`);
  await rclone(['copyto', path.join(/* turbopackIgnore: true */ dir, BACKUP_SUMMARY), remoteJoin(target, BACKUP_SUMMARY)], `upload to ${remote}`);
}

/** `ri-YYYYMMDD-HHMMSS` as the local time it names. */
function stampTime(name: string): number {
  const m = /^ri-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(name);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0;
}

export interface RemoteListing {
  /** This Home's finished backups, newest first. */
  backups: ListedBackup[];
  /** Backups rclone says have no summary, started over a day ago: uploads cut short. */
  abandoned: string[];
}

/** rclone's answer for a file that isn't there, as opposed to one it couldn't read. */
function notFound(result: RunResult): boolean {
  return result.code === 3 || result.code === 4 || /not found|doesn't exist|does not exist|no such file/i.test(result.stderr);
}

/**
 * This Home's backups at `remote`, its own folder in a cloud place, where
 * everything is this Home's. A remote path that doesn't exist yet has none.
 * A summary rclone can't read (a network blip, an expired key) fails the
 * listing: only one rclone says isn't there marks an upload cut short, so a
 * read error can never get a good backup removed.
 */
export async function listRemoteBackups(remote: string, id: string | null, root: string, now = new Date()): Promise<RemoteListing> {
  const binary = findRclone();
  if (!binary) throw new CloudError('rclone isn\'t installed on this computer. Install it, then back up again.');
  const listed = await run(binary, ['lsf', '--dirs-only', remote]);
  // 3: the directory doesn't exist, so nothing has been backed up there yet.
  if (listed.code === 3) return { backups: [], abandoned: [] };
  if (listed.code !== 0) throw new CloudError(`Couldn't list ${remote}: ${lastError(listed.stderr)}`);
  const names = listed.stdout.split('\n').map((l) => l.trim().replace(/\/$/, '')).filter((n) => BACKUP_NAME.test(n)).sort().reverse();
  const backups: ListedBackup[] = [];
  const abandoned: string[] = [];
  for (const name of names) {
    const summary = await run(binary, ['cat', remoteJoin(remoteJoin(remote, name), BACKUP_SUMMARY)]);
    if (summary.code !== 0) {
      if (!notFound(summary)) throw new CloudError(`Couldn't read ${name} in ${remote}: ${lastError(summary.stderr)}`);
      if (now.getTime() - stampTime(name) > 24 * 3600_000) abandoned.push(name);
      continue;
    }
    let parsed: BackupSummary;
    try {
      parsed = JSON.parse(summary.stdout) as BackupSummary;
    } catch {
      continue;
    }
    if (isOurs(parsed, id, root)) backups.push({ ...parsed, name, dir: remoteJoin(remote, name) });
  }
  return { backups, abandoned };
}

/** The folders at `remote`. None when it doesn't exist yet. */
export async function listRemoteFolders(remote: string): Promise<string[]> {
  const binary = findRclone();
  if (!binary) throw new CloudError('rclone isn\'t installed on this computer.');
  const listed = await run(binary, ['lsf', '--dirs-only', remote]);
  if (listed.code === 3) return [];
  if (listed.code !== 0) throw new CloudError(`Couldn't list ${remote}: ${lastError(listed.stderr)}`);
  return listed.stdout.split('\n').map((l) => l.trim().replace(/\/$/, '')).filter(Boolean);
}

/** Remove one backup folder at `remote`. */
export async function removeRemoteBackup(remote: string, name: string): Promise<void> {
  if (!BACKUP_NAME.test(name)) throw new CloudError(`${name} isn't a backup name.`);
  await rclone(['purge', remoteJoin(remote, name)], `remove ${name} from ${remote}`);
}
