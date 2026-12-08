/**
 * One backup, start to finish, and checking one (docs/backups.md).
 *
 * Runs in its own `ri backup` process, never in the server: copying and
 * hashing a database of many gigabytes would stall every request.
 *
 * 1. A full `createHomeBackup` into a staging folder in the Home's work
 *    folder: a consistent database copy while Ri keeps running, attachments,
 *    persona, skills and config, with a checksum per file.
 * 2. Packed into `<place>/ri-<stamp>.partial`: the database compressed
 *    (`data.db.zst`), the secrets locked with the recovery key
 *    (`secrets.enc`), everything else as it is, and a format-2 manifest.
 * 3. Renamed to `ri-<stamp>` when complete, so a backup cut short is never
 *    taken for one, and only then are this Home's oldest backups past `keep`
 *    removed.
 * 4. The after-backup command, when there is one, sends it on. Its failure
 *    fails the backup, so a cloud copy that stopped working is noticed.
 *
 * Every step's failure ends as a recorded attempt with a message a person
 * can act on, which the server turns into a notification (`schedule.ts`).
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getAppRoot, getAttachmentsDir, getWorkDir } from '@/lib/config/paths';
import {
  BACKUP_MANIFEST,
  PACKED_BACKUP_FORMAT_VERSION,
  SECRETS_PREFIX,
  createHomeBackup,
  isPackedEntry,
  readBackupManifest,
  verifyFilesAgainstManifest,
  type BackupManifest,
} from '@/lib/home/backup';
import { untraced } from '@/lib/utils/untraced';
import { BACKUP_NAME, BACKUP_SUMMARY, PARTIAL_NAME, isOurs, listBackups, readSummary, thisHomeId, type BackupSummary } from './list';
import { codecFor, compressFile, decompressFile, lockSecrets, recoveryKeyId, unlockSecrets, writeCodec } from './pack';
import {
  claimRunning,
  currentKeyId,
  forgetChecks,
  readBackupSettings,
  recordListing,
  readBackupStatus,
  recordBackupCheck,
  recordBackupRun,
  recoveryKeyBytes,
  releaseRunning,
  resolvedPlace,
  type BackupCheckRecord,
  type BackupRunRecord,
} from './state';

const GiB = 1024 ** 3;

export class BackupError extends Error {}

function stamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `ri-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export { BACKUP_SUMMARY, listBackups, type BackupSummary, type ListedBackup } from './list';

/** Free bytes where `target` is, or where it would be made. */
function freeBytes(target: string): number {
  let dir = path.resolve(/* turbopackIgnore: true */ target);
  while (!fs.existsSync(/* turbopackIgnore: true */ dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const stat = fs.statfsSync(/* turbopackIgnore: true */ dir);
  return Number(stat.bavail) * Number(stat.bsize);
}

function folderBytes(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(/* turbopackIgnore: true */ dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(/* turbopackIgnore: true */ dir, e.name);
    if (e.isDirectory()) total += folderBytes(p);
    else if (e.isFile()) total += fs.statSync(/* turbopackIgnore: true */ p).size;
  }
  return total;
}

const gib = (bytes: number) => `${(bytes / GiB).toFixed(1)} GB`;

/**
 * Make the place's folder, or say why it can't be. A place whose parent is
 * gone (a drive that isn't connected, a cloud folder whose app was removed)
 * is never made, or the backup would land on this computer's own disk under
 * a path that looks like the drive.
 */
function ensurePlace(place: string, isDefault: boolean): void {
  if (fs.existsSync(/* turbopackIgnore: true */ place)) {
    if (!fs.statSync(/* turbopackIgnore: true */ place).isDirectory()) throw new BackupError(`${place} is a file, not a folder. Choose another place in Settings, Backups.`);
    return;
  }
  const parent = path.dirname(place);
  if (!isDefault && !fs.existsSync(/* turbopackIgnore: true */ parent)) {
    throw new BackupError(`Can't reach ${parent}. If it's a drive, connect it. If it's a cloud folder, check its app is running and signed in.`);
  }
  fs.mkdirSync(/* turbopackIgnore: true */ place, { recursive: true, mode: 0o700 });
}

/** Move a staged file into the place: a rename on the same disk, a copy otherwise. */
function moveInto(src: string, dest: string): void {
  fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(dest), { recursive: true, mode: 0o700 });
  try {
    fs.renameSync(/* turbopackIgnore: true */ src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    fs.copyFileSync(/* turbopackIgnore: true */ src, dest, fs.constants.COPYFILE_FICLONE);
    fs.chmodSync(/* turbopackIgnore: true */ dest, 0o600);
    fs.rmSync(/* turbopackIgnore: true */ src, { force: true });
  }
}

/** Remove this Home's partial backups older than a day: runs that were cut short. */
function clearStalePartials(place: string, root: string, now: Date): void {
  const id = thisHomeId();
  let names: string[];
  try {
    names = fs.readdirSync(/* turbopackIgnore: true */ place);
  } catch {
    return;
  }
  for (const name of names.filter((n) => PARTIAL_NAME.test(n))) {
    const dir = path.join(/* turbopackIgnore: true */ place, name);
    const summary = readSummary(dir);
    if (!summary || !isOurs(summary, id, root)) continue;
    if (now.getTime() - fs.statSync(/* turbopackIgnore: true */ dir).mtimeMs > 24 * 3600_000) fs.rmSync(/* turbopackIgnore: true */ dir, { recursive: true, force: true });
  }
}

/** Remove all but the newest `keep` of this Home's backups. Returns the names removed. */
export function pruneBackups(place: string, keep: number, root = getAppRoot()): string[] {
  const all = listBackups(place, root);
  const kept = all.slice(0, Math.max(keep, 1));
  const old = all.slice(Math.max(keep, 1));
  for (const backup of old) fs.rmSync(/* turbopackIgnore: true */ backup.dir, { recursive: true, force: true });
  forgetChecks(new Set(kept.map((b) => b.name)));
  recordListing(place, kept);
  return old.map((b) => b.name);
}

/** Run the after-backup command. Resolves with its exit code and the end of what it printed. */
function runAfter(command: string, env: Record<string, string>): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(untraced(command), {
      shell: true,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-4000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (err) => resolve({ code: 127, output: err.message }));
    child.on('close', (code) => resolve({ code: code ?? 1, output }));
  });
}

export interface RunBackupOptions {
  by: BackupRunRecord['by'];
  now?: Date;
  root?: string;
  /** Progress for a person watching from the terminal. */
  log?: (line: string) => void;
}

/**
 * Back up this Home now, record how it went, and return the record. Never
 * throws for an ordinary failure: the record says what went wrong. Returns
 * null when another backup or check is already running.
 */
export async function runBackup(opts: RunBackupOptions): Promise<BackupRunRecord | null> {
  const mark = claimRunning({ kind: 'backup', by: opts.by });
  if (!mark) return null;
  const started = opts.now ?? new Date();
  const log = opts.log ?? (() => {});
  let record: BackupRunRecord;
  try {
    const result = await backupOnce({ ...opts, now: started, log });
    record = { startedAt: started.toISOString(), finishedAt: new Date().toISOString(), ok: true, by: opts.by, ...result };
  } catch (err) {
    const error = err instanceof BackupError ? err.message : `The backup failed: ${err instanceof Error ? err.message : String(err)}`;
    record = { startedAt: started.toISOString(), finishedAt: new Date().toISOString(), ok: false, by: opts.by, error };
  } finally {
    releaseRunning();
  }
  recordBackupRun(record);
  return record;
}

async function backupOnce(opts: Required<Pick<RunBackupOptions, 'now' | 'log'>> & RunBackupOptions): Promise<Pick<BackupRunRecord, 'dir' | 'bytes' | 'seconds' | 'error'>> {
  const root = path.resolve(/* turbopackIgnore: true */ opts.root ?? getAppRoot());
  const dbPath = path.join(/* turbopackIgnore: true */ root, 'data.db');
  if (!fs.existsSync(/* turbopackIgnore: true */ dbPath)) throw new BackupError(`There's no Home in ${root} to back up.`);
  const settings = readBackupSettings();
  const place = path.resolve(/* turbopackIgnore: true */ resolvedPlace(settings, root));
  if (place === root || place.startsWith(root + path.sep)) {
    throw new BackupError('Backups can\'t go inside the Home they back up. Choose another place in Settings, Backups.');
  }
  ensurePlace(place, settings.place === null);
  clearStalePartials(place, root, opts.now);

  // Room to stage the full copy beside the Home, then to keep the packed one.
  const dbBytes = fs.statSync(/* turbopackIgnore: true */ dbPath).size;
  const attachmentBytes = folderBytes(getAttachmentsDir());
  const stageNeeds = dbBytes + attachmentBytes + GiB;
  const stagingParent = path.join(/* turbopackIgnore: true */ getWorkDir(), 'backup-staging');
  if (freeBytes(stagingParent) < stageNeeds) {
    throw new BackupError(`Not enough free space on this computer to make a backup: it needs about ${gib(stageNeeds)}. Free up some space, then back up again.`);
  }
  const last = readBackupStatus().lastSuccess?.bytes;
  const placeNeeds = (last ?? dbBytes / 2 + attachmentBytes) + GiB / 2;
  if (freeBytes(place) < placeNeeds) {
    throw new BackupError(`Not enough free space in ${place}: a backup needs about ${gib(placeNeeds)}. Free some up, or keep fewer backups.`);
  }

  const name = stamp(opts.now);
  const staging = path.join(/* turbopackIgnore: true */ stagingParent, name);
  const partial = path.join(/* turbopackIgnore: true */ place, `${name}.partial`);
  const final = path.join(/* turbopackIgnore: true */ place, name);
  fs.rmSync(/* turbopackIgnore: true */ staging, { recursive: true, force: true });
  fs.rmSync(/* turbopackIgnore: true */ partial, { recursive: true, force: true });
  try {
    opts.log('Copying the Home...');
    const manifest = await createHomeBackup({ root, outDir: staging });
    if (manifest.database.quickCheck !== 'ok') {
      throw new BackupError(`The copy of your Home's database failed its integrity check (${manifest.database.quickCheck}). The backups you already have were kept.`);
    }

    const keyId = currentKeyId(settings);
    const summary: BackupSummary = { homeId: manifest.database.homeId ?? thisHomeId(), root, createdAt: manifest.createdAt, totalBytes: 0, keyId };
    fs.mkdirSync(/* turbopackIgnore: true */ partial, { recursive: true, mode: 0o700 });
    // Written first, so a run cut short leaves a partial this Home knows as its own.
    fs.writeFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ partial, BACKUP_SUMMARY), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });

    opts.log(`Packing it into ${place}...`);
    const codec = writeCodec();
    const dbFile = `data.db${codec.ext}`;
    const db = await compressFile(path.join(/* turbopackIgnore: true */ staging, 'data.db'), path.join(/* turbopackIgnore: true */ partial, dbFile), codec);
    const packed: NonNullable<BackupManifest['packed']> = { database: { file: dbFile, ...db } };

    const secretEntries = manifest.files.filter((f) => f.path.startsWith(SECRETS_PREFIX));
    if (secretEntries.length > 0) {
      const locked = lockSecrets(
        secretEntries.map((f) => ({ path: f.path, data: fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ staging, ...f.path.split('/'))) })),
        recoveryKeyBytes(settings),
      );
      fs.writeFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ partial, 'secrets.enc'), locked, { mode: 0o600 });
      packed.secrets = { file: 'secrets.enc', size: locked.length, sha256: crypto.createHash('sha256').update(locked).digest('hex'), keyId };
    }

    const final_manifest: BackupManifest = { ...manifest, format: PACKED_BACKUP_FORMAT_VERSION, packed };
    for (const f of manifest.files) {
      if (isPackedEntry(final_manifest, f.path)) continue;
      moveInto(path.join(/* turbopackIgnore: true */ staging, ...f.path.split('/')), path.join(/* turbopackIgnore: true */ partial, ...f.path.split('/')));
    }
    fs.writeFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ partial, BACKUP_MANIFEST), JSON.stringify(final_manifest, null, 2) + '\n', { mode: 0o600 });
    summary.totalBytes = folderBytes(partial);
    fs.writeFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ partial, BACKUP_SUMMARY), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(/* turbopackIgnore: true */ partial, final);

    const removed = pruneBackups(place, settings.keep, root);
    if (removed.length > 0) opts.log(`Removed ${removed.join(', ')} (keeping ${settings.keep}).`);

    const seconds = Math.round((Date.now() - opts.now.getTime()) / 1000);
    const result = { dir: final, bytes: summary.totalBytes, seconds };
    if (settings.after) {
      opts.log(`Running the after-backup command...`);
      const after = await runAfter(settings.after, { RI_BACKUP_DIR: final, RI_BACKUP_PLACE: place, RI_BACKUP_NAME: name });
      if (after.code !== 0) {
        const tail = after.output.trim().split('\n').slice(-3).join(' ').slice(-300);
        throw new BackupError(`Saved to ${place}, but the after-backup command failed (exit ${after.code})${tail ? `: ${tail}` : '.'}`);
      }
    }
    return result;
  } finally {
    fs.rmSync(/* turbopackIgnore: true */ staging, { recursive: true, force: true });
    fs.rmSync(/* turbopackIgnore: true */ partial, { recursive: true, force: true });
  }
}

export interface CheckResult extends BackupCheckRecord {
  /** Things the check couldn't look at, which aren't problems. */
  notes: string[];
}

/**
 * Read a backup back and prove it would restore: every file's checksum, the
 * database decompressed and matched against the checksum taken before it was
 * packed, and the secrets unlocked with this Home's key and matched too.
 * Nothing is written. A packed database is only hashed as it streams.
 */
export async function checkBackup(dir: string): Promise<CheckResult> {
  const problems: string[] = [];
  const notes: string[] = [];
  let manifest: BackupManifest;
  try {
    manifest = readBackupManifest(dir);
  } catch (err) {
    return { at: new Date().toISOString(), ok: false, problems: [err instanceof Error ? err.message : String(err)], notes };
  }
  problems.push(...verifyFilesAgainstManifest(dir, manifest).problems);
  const expected = new Map(manifest.files.map((f) => [f.path, f.sha256]));

  const dbFile = manifest.packed?.database.file ?? (['data.db.zst', 'data.db.gz'].find((f) => fs.existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, f))) ?? null);
  if (dbFile && !problems.some((p) => p.startsWith(dbFile))) {
    try {
      const { sha256 } = await decompressFile(path.join(/* turbopackIgnore: true */ dir, dbFile), codecFor(path.extname(dbFile)));
      if (sha256 !== expected.get('data.db')) problems.push('The database inside doesn\'t match the one that was backed up.');
    } catch (err) {
      problems.push(`The database inside can't be read: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const secrets = manifest.packed?.secrets;
  if (secrets && !problems.some((p) => p.startsWith(secrets.file))) {
    const settings = readBackupSettings();
    if (secrets.keyId !== currentKeyId(settings)) {
      notes.push("Its secrets are locked with another recovery key, so they weren't checked.");
    } else {
      try {
        const key = recoveryKeyBytes(settings);
        if (recoveryKeyId(key) !== secrets.keyId) throw new Error('key mismatch');
        for (const f of unlockSecrets(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, secrets.file)), key)) {
          if (crypto.createHash('sha256').update(f.data).digest('hex') !== expected.get(f.path)) problems.push(`${f.path} inside the secrets doesn't match.`);
        }
      } catch (err) {
        problems.push(`The secrets can't be opened: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return { at: new Date().toISOString(), ok: problems.length === 0, problems, notes };
}

/** Check a backup in the place by name and record the result for Settings. Null when something else is running. */
export async function runCheck(name: string, opts: { by: BackupRunRecord['by']; root?: string }): Promise<CheckResult | null> {
  if (!BACKUP_NAME.test(name)) throw new BackupError(`${name} isn't a backup name.`);
  const root = opts.root ?? getAppRoot();
  const place = resolvedPlace(readBackupSettings(), root);
  const all = listBackups(place, root);
  recordListing(place, all);
  const backup = all.find((b) => b.name === name);
  if (!backup) throw new BackupError(`There's no backup named ${name} in this Home's backup place.`);
  const mark = claimRunning({ kind: 'check', by: opts.by, target: name });
  if (!mark) return null;
  try {
    const result = await checkBackup(backup.dir);
    recordBackupCheck(name, { at: result.at, ok: result.ok, problems: result.problems });
    return result;
  } finally {
    releaseRunning();
  }
}
