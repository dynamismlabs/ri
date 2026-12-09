/**
 * When backups are due, and the one notification a failing streak gets,
 * through the real database and notify() pipeline with a fake adapter.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NotificationChannelAdapter } from '@/lib/notifications/types';
import { nextBackupAt, nextNightlySlot, notifyIfFailing, scheduledBackupsEnabled, tickBackups } from './schedule';
import { readBackupStatus, recordBackupRun, type BackupStatus } from './state';

const local = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min);

describe('nextNightlySlot', () => {
  it('is 03:30 the same night before it, and the next night after it', () => {
    expect(nextNightlySlot(local(2026, 12, 8, 1, 0))).toEqual(local(2026, 12, 8, 3, 30));
    expect(nextNightlySlot(local(2026, 12, 8, 3, 30))).toEqual(local(2026, 12, 9, 3, 30));
    expect(nextNightlySlot(local(2026, 12, 8, 22, 0))).toEqual(local(2026, 12, 9, 3, 30));
  });
});

describe('nextBackupAt', () => {
  const base: BackupStatus = { firstSeenAt: local(2026, 12, 7, 15, 0).toISOString() };
  const run = (start: Date, ok: boolean) => ({ startedAt: start.toISOString(), finishedAt: new Date(start.getTime() + 60_000).toISOString(), ok, by: 'schedule' as const });

  it('first runs the night after Ri first looked', () => {
    expect(nextBackupAt(base)).toEqual(local(2026, 12, 8, 3, 30));
  });

  it('runs nightly after a success, and a laptop asleep at 03:30 catches up when it wakes', () => {
    const status = { ...base, lastAttempt: run(local(2026, 12, 8, 3, 30), true) };
    expect(nextBackupAt(status)).toEqual(local(2026, 12, 9, 3, 30));
    // Asleep until 09:00 on the 10th: already due.
    expect(local(2026, 12, 10, 9, 0) >= nextBackupAt(status)).toBe(true);
  });

  it('tries again six hours after a failure, or at 03:30 when that comes first', () => {
    expect(nextBackupAt({ ...base, lastAttempt: run(local(2026, 12, 8, 3, 30), false) })).toEqual(local(2026, 12, 8, 9, 31));
    expect(nextBackupAt({ ...base, lastAttempt: run(local(2026, 12, 8, 23, 0), false) })).toEqual(local(2026, 12, 9, 3, 30));
  });
});

describe('scheduled backups', () => {
  let saved: { root?: string; flag?: string };
  beforeEach(() => {
    saved = { root: process.env.RI_ROOT, flag: process.env.RI_BACKUPS };
  });
  afterEach(() => {
    process.env.RI_ROOT = saved.root;
    if (saved.flag === undefined) delete process.env.RI_BACKUPS;
    else process.env.RI_BACKUPS = saved.flag;
  });

  it('are off for the test home and RI_BACKUPS=off', () => {
    expect(scheduledBackupsEnabled()).toBe(true);
    process.env.RI_BACKUPS = 'off';
    expect(scheduledBackupsEnabled()).toBe(false);
    delete process.env.RI_BACKUPS;
    process.env.RI_ROOT = path.join(os.homedir(), 'ri-test');
    expect(scheduledBackupsEnabled()).toBe(false);
  });

  it("don't start for a folder with no Home in it", async () => {
    process.env.RI_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-no-home-'));
    await expect(tickBackups(new Date(Date.now() + 7 * 86_400_000))).resolves.toBe('idle');
  });
});

describe('notifyIfFailing', () => {
  const TEST_DB = path.join(os.tmpdir(), `ri-backup-notify-test-${process.pid}.db`);
  const removeDb = () => { for (const s of ['', '-wal', '-shm']) fs.rmSync(TEST_DB + s, { force: true }); };
  let savedRoot: string | undefined;

  beforeEach(() => {
    removeDb();
    process.env.RI_DB_PATH = TEST_DB;
    savedRoot = process.env.RI_ROOT;
    process.env.RI_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-backup-notify-'));
  });
  afterEach(() => {
    delete process.env.RI_DB_PATH;
    process.env.RI_ROOT = savedRoot;
    removeDb();
  });

  it('tells the person once per failing streak, and again after a success and a new failure', async () => {
    const { getDb, resetDb } = await import('@/lib/db');
    resetDb();
    getDb();
    const queries = await import('@/lib/db/queries');
    queries.createNotificationChannel({ userId: 'local', kind: 'integration', providerId: 'test', config: {}, events: ['system.backup_failed'] });
    const sent: { title: string; body: string }[] = [];
    const adapter: NotificationChannelAdapter = {
      kind: 'integration',
      providerId: 'test',
      async deliver(_channel, rendered) {
        sent.push({ title: rendered.title, body: rendered.body });
        return { providerMessageId: `m${sent.length}` };
      },
    };
    const deps = { resolveAdapter: () => adapter };
    const fail = (at: number) => recordBackupRun({ startedAt: new Date(at).toISOString(), finishedAt: new Date(at + 1000).toISOString(), ok: false, by: 'schedule', error: "Can't reach /Volumes/Backup Drive." });

    await notifyIfFailing(readBackupStatus(), deps);
    expect(sent).toHaveLength(0);

    await notifyIfFailing(fail(1_000_000), deps);
    await notifyIfFailing(fail(2_000_000), deps);
    await notifyIfFailing(readBackupStatus(), deps);
    expect(sent).toEqual([{ title: 'Backup failed', body: expect.stringContaining("Can't reach /Volumes/Backup Drive.") }]);

    recordBackupRun({ startedAt: new Date(3_000_000).toISOString(), finishedAt: new Date(3_001_000).toISOString(), ok: true, by: 'schedule' });
    await notifyIfFailing(readBackupStatus(), deps);
    await notifyIfFailing(fail(4_000_000), deps);
    expect(sent).toHaveLength(2);
    resetDb();
  });
});
