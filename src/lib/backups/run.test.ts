/**
 * A whole backup on real files: a small Home with a live WAL database,
 * packed into a place, checked, restored, pruned, and the ways it fails.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readBackupManifest, restoreHomeBackup } from '@/lib/home/backup';
import { BACKUP_SUMMARY, checkBackup, listBackups, pruneBackups, runBackup, runCheck } from './run';
import { backupOverview } from './schedule';
import { claimRunning, defaultPlace, readBackupSettings, readBackupStatus, releaseRunning, updateBackupSettings } from './state';

let tmp: string;
let root: string;
let place: string;
let savedRoot: string | undefined;

function write(rel: string, content: string | Buffer) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

function seedHome(homeId = 'home-1') {
  fs.mkdirSync(root, { recursive: true });
  const db = new Database(path.join(root, 'data.db'));
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE home (id TEXT PRIMARY KEY); CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT);`);
  db.prepare('INSERT INTO home VALUES (?)').run(homeId);
  const insert = db.prepare('INSERT INTO tasks VALUES (?, ?)');
  for (let i = 0; i < 50; i++) insert.run(`t${i}`, `Task ${i} ${'x'.repeat(200)}`);
  write('attachments/019a.png', crypto.randomBytes(2048));
  write('MEMORY.md', '# memory');
  write('.config/config.json', '{"localToken":"ri_live_secret"}');
  write('.config/integrations/key', 'sealing-key');
  write('.config/machine.json', JSON.stringify({ version: 1, homeId, deviceId: 'd1' }));
  return db;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-backup-run-'));
  root = path.join(tmp, 'ri');
  place = path.join(tmp, 'place');
  savedRoot = process.env.RI_ROOT;
  process.env.RI_ROOT = root;
});
afterEach(() => {
  process.env.RI_ROOT = savedRoot;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('runBackup', () => {
  it('packs the Home into its place: database compressed, secrets locked, nothing in the clear', async () => {
    const db = seedHome();
    updateBackupSettings({ place, placeChosen: true });
    const record = await runBackup({ by: 'person' });
    db.close();
    expect(record).toMatchObject({ ok: true, by: 'person' });
    const [backup] = listBackups(place);
    expect(backup.dir).toBe(record!.dir);
    expect(backup.homeId).toBe('home-1');

    const files = fs.readdirSync(backup.dir).sort();
    expect(files).toEqual(expect.arrayContaining(['data.db.zst', 'secrets.enc', 'manifest.json', BACKUP_SUMMARY, 'attachments', 'MEMORY.md']));
    expect(files).not.toContain('data.db');
    expect(files).not.toContain('.config');
    const everything = fs.readdirSync(backup.dir, { recursive: true }).map(String);
    for (const f of everything) {
      const p = path.join(backup.dir, f);
      if (fs.statSync(p).isFile()) expect(fs.readFileSync(p).includes(Buffer.from('ri_live_secret'))).toBe(false);
    }

    const manifest = readBackupManifest(backup.dir);
    expect(manifest.format).toBe(2);
    expect(manifest.packed?.secrets?.keyId).toBe(backup.keyId);
    // The backup settings themselves never travel.
    expect(manifest.skipped.find((s) => s.entry === '.config/backups')?.reason).toMatch(/this machine/);
    expect(readBackupStatus()).toMatchObject({ lastSuccess: { ok: true }, failingSince: null });
  });

  it('checks clean, and restores everything with the key or all but the secrets without it', async () => {
    seedHome().close();
    updateBackupSettings({ place, placeChosen: true });
    const record = await runBackup({ by: 'person' });
    const check = await checkBackup(record!.dir!);
    expect(check).toMatchObject({ ok: true, problems: [], notes: [] });

    const withKey = path.join(tmp, 'restored');
    await expect(restoreHomeBackup({ backupDir: record!.dir!, root: withKey, recoveryKey: readBackupSettings().recoveryKey }))
      .resolves.toMatchObject({ secretsLeftOut: false });
    expect(fs.readFileSync(path.join(withKey, '.config/config.json'), 'utf8')).toContain('ri_live_secret');
    const restored = new Database(path.join(withKey, 'data.db'), { readonly: true });
    expect((restored.prepare('SELECT count(*) AS n FROM tasks').get() as { n: number }).n).toBe(50);
    restored.close();

    const withoutKey = path.join(tmp, 'restored-no-key');
    await expect(restoreHomeBackup({ backupDir: record!.dir!, root: withoutKey })).resolves.toMatchObject({ secretsLeftOut: true });
    expect(fs.existsSync(path.join(withoutKey, '.config'))).toBe(false);
    expect(fs.existsSync(path.join(withoutKey, 'data.db'))).toBe(true);
  });

  it('refuses another key before writing anything', async () => {
    seedHome().close();
    updateBackupSettings({ place, placeChosen: true });
    const record = await runBackup({ by: 'person' });
    const target = path.join(tmp, 'restored');
    const other = 'ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ23-4567-ABCD-EFGH-IJKL-MNOP-QRST';
    await expect(restoreHomeBackup({ backupDir: record!.dir!, root: target, recoveryKey: other })).rejects.toThrow(/belongs to different backups/);
    await expect(restoreHomeBackup({ backupDir: record!.dir!, root: target, recoveryKey: 'nope' })).rejects.toThrow(/isn't a recovery key/);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('finds a damaged database inside a backup', async () => {
    seedHome().close();
    updateBackupSettings({ place, placeChosen: true });
    const record = await runBackup({ by: 'person' });
    const zst = path.join(record!.dir!, 'data.db.zst');
    const bytes = fs.readFileSync(zst);
    bytes[Math.floor(bytes.length / 2)] ^= 0xff;
    fs.writeFileSync(zst, bytes);
    const check = await checkBackup(record!.dir!);
    expect(check.ok).toBe(false);
    expect(check.problems.join('\n')).toMatch(/data\.db\.zst: checksum mismatch/);
  });

  it('records a check by name for Settings', async () => {
    seedHome().close();
    updateBackupSettings({ place, placeChosen: true });
    const record = await runBackup({ by: 'person' });
    const name = path.basename(record!.dir!);
    await expect(runCheck(name, { by: 'person' })).resolves.toMatchObject({ ok: true });
    expect(readBackupStatus().checks?.[name]).toMatchObject({ ok: true, problems: [] });
    await expect(runCheck('ri-20200101-000000', { by: 'person' })).rejects.toThrow(/no backup named/);
  });

  it('goes beside the Home by default, and never inside it', async () => {
    seedHome().close();
    const record = await runBackup({ by: 'schedule' });
    expect(record).toMatchObject({ ok: true });
    expect(path.dirname(record!.dir!)).toBe(defaultPlace(root));

    updateBackupSettings({ place: path.join(root, 'backups') });
    const inside = await runBackup({ by: 'schedule' });
    expect(inside).toMatchObject({ ok: false, error: expect.stringMatching(/can't go inside the Home/) });
  });

  it("fails, without making the folder, when a chosen place can't be reached", async () => {
    seedHome().close();
    const unplugged = path.join(tmp, 'Volumes', 'Backup Drive', 'Ri Backups');
    updateBackupSettings({ place: unplugged, placeChosen: true });
    const record = await runBackup({ by: 'schedule' });
    expect(record).toMatchObject({ ok: false, error: expect.stringMatching(/Can't reach .*Backup Drive.*connect it/) });
    expect(fs.existsSync(path.dirname(unplugged))).toBe(false);
    expect(readBackupStatus()).toMatchObject({ failingSince: record!.startedAt });

    // Plugged back in: the streak ends.
    fs.mkdirSync(path.dirname(unplugged), { recursive: true });
    const again = await runBackup({ by: 'schedule', now: new Date(Date.now() + 1000) });
    expect(again).toMatchObject({ ok: true });
    expect(readBackupStatus()).toMatchObject({ failingSince: null });
  });

  it('runs the after-backup command with the new backup, and fails when it does', async () => {
    seedHome().close();
    const seen = path.join(tmp, 'seen.txt');
    updateBackupSettings({ place, placeChosen: true, after: `printf '%s %s' "$RI_BACKUP_NAME" "$RI_BACKUP_PLACE" > '${seen}'` });
    const record = await runBackup({ by: 'schedule' });
    expect(record).toMatchObject({ ok: true });
    expect(fs.readFileSync(seen, 'utf8')).toBe(`${path.basename(record!.dir!)} ${place}`);

    updateBackupSettings({ after: 'echo "bucket not found" >&2; exit 3' });
    const failed = await runBackup({ by: 'schedule', now: new Date(Date.now() + 2000) });
    expect(failed).toMatchObject({ ok: false, error: expect.stringMatching(/Saved to .*after-backup command failed \(exit 3\): bucket not found/) });
    // The local copy is still there.
    expect(listBackups(place)).toHaveLength(2);
  });

  it("doesn't start while another backup or check runs", async () => {
    seedHome().close();
    expect(claimRunning({ kind: 'check', by: 'person', target: 'x' })).not.toBeNull();
    try {
      await expect(runBackup({ by: 'person' })).resolves.toBeNull();
    } finally {
      releaseRunning();
    }
  });
});

describe('backupOverview', () => {
  it('shows what the last run found, never reading the place, and a new place starts empty until a run or a live look', async () => {
    seedHome().close();
    updateBackupSettings({ place, placeChosen: true });
    const record = await runBackup({ by: 'person' });
    expect(backupOverview().backups.map((b) => b.dir)).toEqual([record!.dir]);

    // Gone from the place behind Ri's back: the server still shows the last run's list.
    fs.rmSync(record!.dir!, { recursive: true });
    expect(backupOverview().backups).toHaveLength(1);
    expect(backupOverview({ live: true }).backups).toHaveLength(0);
    expect(backupOverview().backups).toHaveLength(0);

    updateBackupSettings({ place: path.join(tmp, 'elsewhere') });
    expect(backupOverview().backups).toEqual([]);
  });
});

describe('pruneBackups', () => {
  it("keeps the newest of this Home's and never touches anything else in the place", async () => {
    seedHome().close();
    updateBackupSettings({ place, placeChosen: true, keep: 2 });
    const t0 = Date.now();
    const names: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await runBackup({ by: 'schedule', now: new Date(t0 + i * 1000) });
      names.push(path.basename(r!.dir!));
    }
    // Another Home's backup and the person's own folders share the place.
    const other = path.join(place, 'ri-20000101-000000');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, BACKUP_SUMMARY), JSON.stringify({ homeId: 'someone-else', root: '/elsewhere', createdAt: '', totalBytes: 0, keyId: null }));
    fs.writeFileSync(path.join(other, 'manifest.json'), '{}');
    fs.mkdirSync(path.join(place, 'photos'));

    expect(listBackups(place).map((b) => b.name)).toEqual([names[2], names[1]]);
    expect(pruneBackups(place, 1)).toEqual([names[1]]);
    expect(fs.existsSync(other)).toBe(true);
    expect(fs.existsSync(path.join(place, 'photos'))).toBe(true);
  });
});
