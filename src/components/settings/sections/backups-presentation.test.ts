import { describe, expect, it } from 'vitest';
import type { PlaceSuggestion } from '@/lib/backups/places';
import type { BackupOverview } from '@/lib/backups/schedule';
import { backupSize, backupStatusLine, backupWhen, keepChoices, placeName } from './backups-presentation';

const NOW = new Date(2026, 11, 8, 10, 0, 0);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

const PLACES: PlaceSuggestion[] = [
  { kind: 'this-computer', label: 'This computer', path: '/Users/me/ri-backups', offComputer: false },
  { kind: 'icloud', label: 'iCloud Drive', path: '/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Ri Backups', offComputer: true },
];

function overview(patch: Partial<BackupOverview> = {}): BackupOverview {
  return {
    place: '/Users/me/ri-backups',
    isDefaultPlace: true,
    placeChosen: false,
    keep: 7,
    after: null,
    running: null,
    lastAttempt: null,
    lastSuccess: null,
    failingSince: null,
    nextAt: at(9, 3, 30),
    backups: [],
    enabled: true,
    ...patch,
  };
}

const run = (patch: Partial<NonNullable<BackupOverview['lastAttempt']>> = {}) => ({
  startedAt: at(8, 3, 30), finishedAt: at(8, 3, 34), ok: true, by: 'schedule' as const, bytes: 5.2 * 1024 ** 3, ...patch,
});

describe('backupWhen', () => {
  it('names nearby days by name and others by date', () => {
    expect(backupWhen(at(8, 3, 30), NOW)).toMatch(/^today at 3:30/);
    expect(backupWhen(at(7, 3, 30), NOW)).toMatch(/^yesterday at 3:30/);
    expect(backupWhen(at(9, 3, 30), NOW)).toMatch(/^tomorrow at 3:30/);
    expect(backupWhen(at(3, 3, 30), NOW)).toMatch(/Dec 3 at 3:30/);
  });
});

describe('backupSize', () => {
  it('reads in GB from a gigabyte, MB below, never 0 MB for a real file', () => {
    expect(backupSize(5.2 * 1024 ** 3)).toBe('5.2 GB');
    expect(backupSize(830 * 1024 ** 2)).toBe('830 MB');
    expect(backupSize(12_000)).toBe('1 MB');
    expect(backupSize(undefined)).toBe('0 MB');
  });
});

describe('placeName', () => {
  it('calls the default place this computer, a known place by its name, and anything else by its folder', () => {
    expect(placeName(overview(), PLACES)).toBe('this computer');
    expect(placeName(overview({ isDefaultPlace: false, place: PLACES[1].path }), PLACES)).toBe('iCloud Drive');
    expect(placeName(overview({ isDefaultPlace: false, place: `${PLACES[1].path}/` }), PLACES)).toBe('iCloud Drive');
    expect(placeName(overview({ isDefaultPlace: false, place: '/Volumes/NAS/ri' }), PLACES)).toBe('/Volumes/NAS/ri');
  });
});

describe('backupStatusLine', () => {
  it('says when, how big and where the last backup went', () => {
    const line = backupStatusLine(overview({ isDefaultPlace: false, place: PLACES[1].path, lastAttempt: run(), lastSuccess: run() }), PLACES, NOW);
    expect(line.tone).toBe('success');
    expect(line.text).toMatch(/^Last backup today at 3:34.*, 5\.2 GB, saved to iCloud Drive\.$/);
  });

  it('puts a failure first, with its reason and when Ri tries again', () => {
    const failed = run({ ok: false, error: "Can't reach /Volumes/Backup. If it's a drive, connect it.", startedAt: at(8, 3, 30), finishedAt: at(8, 3, 31) });
    const line = backupStatusLine(overview({ lastAttempt: failed, lastSuccess: run({ finishedAt: at(7, 3, 34) }), nextAt: at(8, 9, 31) }), PLACES, NOW);
    expect(line.tone).toBe('danger');
    expect(line.text).toMatch(/^The last backup failed today at 3:31.*\. Can't reach \/Volumes\/Backup\. If it's a drive, connect it\. Ri tries again today at 9:31/);
  });

  it('follows a run while it happens', () => {
    expect(backupStatusLine(overview({ running: { pid: 1, startedAt: at(8, 9), kind: 'backup', by: 'person' } }), PLACES, NOW).text).toBe('Backing up now.');
    const backups = [{ name: 'ri-20261208-033000', dir: '/x', homeId: 'h', root: '/r', createdAt: at(8, 3, 30), totalBytes: 1, keyId: 'k', check: null }];
    const checking = backupStatusLine(overview({ backups, running: { pid: 1, startedAt: at(8, 9), kind: 'check', by: 'person', target: 'ri-20261208-033000' } }), PLACES, NOW);
    expect(checking.text).toMatch(/^Checking the backup from today at 3:30/);
  });

  it('says when the first one runs before there are any', () => {
    expect(backupStatusLine(overview(), PLACES, NOW).text).toMatch(/^No backups yet\. The first one runs tomorrow at 3:30.*, or back up now\.$/);
    expect(backupStatusLine(overview({ enabled: false }), PLACES, NOW).text).toBe('Nightly backups are off for this Home.');
  });

  it('never uses a dash or a semicolon', () => {
    const lines = [
      backupStatusLine(overview(), PLACES, NOW),
      backupStatusLine(overview({ lastAttempt: run(), lastSuccess: run() }), PLACES, NOW),
      backupStatusLine(overview({ lastAttempt: run({ ok: false, error: 'Not enough free space.' }) }), PLACES, NOW),
    ];
    for (const line of lines) expect(line.text).not.toMatch(/[—–;]/);
  });
});

describe('keepChoices', () => {
  it('offers the usual counts, and the current one when the terminal set another', () => {
    expect(keepChoices(7)).toEqual([3, 7, 14, 30]);
    expect(keepChoices(5)).toEqual([3, 5, 7, 14, 30]);
  });
});
