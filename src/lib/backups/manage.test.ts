import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PlaceError, addCloudPlace, addFolderPlace, confirmPlaces, findPlace, removePlace, setPlaceKeep } from './manage';
import { validateRemote } from './places';
import { THIS_COMPUTER_ID, defaultPlace, readBackupSettings, readBackupStatus, recordBackupRun } from './state';

const FAKE_RCLONE = path.join(__dirname, 'test', 'fake-rclone.mjs');
let tmp: string;
let root: string;
let saved: Record<string, string | undefined>;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-backup-manage-'));
  root = path.join(tmp, 'ri');
  fs.mkdirSync(root);
  saved = { RI_ROOT: process.env.RI_ROOT, RI_RCLONE: process.env.RI_RCLONE, FAKE_RCLONE_REMOTES: process.env.FAKE_RCLONE_REMOTES };
  process.env.RI_ROOT = root;
  process.env.RI_RCLONE = FAKE_RCLONE;
  process.env.FAKE_RCLONE_REMOTES = 'b2,r2';
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('places', () => {
  it('start as this computer, not yet chosen', () => {
    expect(readBackupSettings()).toMatchObject({ places: [{ id: THIS_COMPUTER_ID, kind: 'folder', path: null }], placeChosen: false });
  });

  it('take folders, once each, and count adding one as choosing', () => {
    const drive = path.join(tmp, 'Drive', 'Ri Backups');
    fs.mkdirSync(path.dirname(drive), { recursive: true });
    const { place } = addFolderPlace(drive, { label: 'Backup Drive' });
    expect(place).toMatchObject({ kind: 'folder', path: drive, label: 'Backup Drive' });
    expect(addFolderPlace(drive).place.id).toBe(place.id);
    // The folder beside the Home is this computer, whichever way it's named.
    expect(addFolderPlace(defaultPlace(root)).place.id).toBe(THIS_COMPUTER_ID);
    expect(readBackupSettings()).toMatchObject({ placeChosen: true });
    expect(readBackupSettings().places.map((p) => p.label)).toEqual(['This computer', 'Backup Drive']);
  });

  it('refuse a folder that would never work', () => {
    expect(() => addFolderPlace(path.join(root, 'b'))).toThrow(PlaceError);
    expect(() => addFolderPlace(path.join(tmp, 'Volumes', 'Gone', 'Ri Backups'))).toThrow(/connect it first/);
  });

  it('take cloud storage that rclone has set up, and say why not otherwise', async () => {
    const { place } = await addCloudPlace('b2:my-ri-backups');
    expect(place).toMatchObject({ kind: 'cloud', remote: 'b2:my-ri-backups', label: 'b2:my-ri-backups' });
    expect((await addCloudPlace('b2:my-ri-backups')).place.id).toBe(place.id);
    await expect(addCloudPlace('s3:bucket')).rejects.toThrow('rclone has no remote named s3. It has b2:, r2:.');
    await expect(addCloudPlace('not a remote')).rejects.toThrow(/like b2:my-ri-backups/);
    process.env.RI_RCLONE = path.join(tmp, 'no-rclone-here');
    await expect(addCloudPlace('b2:x')).rejects.toThrow(/rclone isn't installed/);
  });

  it('remove any place but the last, forgetting its status', async () => {
    const { place } = await addCloudPlace('r2:ri');
    recordBackupRun({ startedAt: 'a', finishedAt: 'b', ok: true, by: 'schedule', name: 'ri-20261208-033000', places: [{ id: place.id, label: 'r2:ri', ok: true }] });
    expect(readBackupStatus().places?.[place.id]).toBeDefined();
    removePlace(THIS_COMPUTER_ID);
    expect(() => removePlace(place.id)).toThrow(/need somewhere to go/);
    // This computer can come back.
    addFolderPlace(null);
    removePlace(place.id);
    expect(readBackupSettings().places.map((p) => p.id)).toEqual([THIS_COMPUTER_ID]);
    expect(readBackupStatus().places?.[place.id]).toBeUndefined();
  });

  it('can keep their own number of backups, and go back to the shared one', () => {
    expect(setPlaceKeep(THIS_COMPUTER_ID, 30).places[0]).toMatchObject({ keep: 30 });
    expect(setPlaceKeep(THIS_COMPUTER_ID, null).places[0]).not.toHaveProperty('keep');
    expect(() => setPlaceKeep(THIS_COMPUTER_ID, 0)).toThrow(/whole number/);
    expect(() => setPlaceKeep('gone', 3)).toThrow(/gone/);
  });

  it('can be kept as they are on purpose', () => {
    expect(confirmPlaces()).toMatchObject({ placeChosen: true, places: [{ id: THIS_COMPUTER_ID }] });
  });

  it('are found by number, name, folder or remote', async () => {
    await addCloudPlace('b2:bucket');
    expect(findPlace('1')?.id).toBe(THIS_COMPUTER_ID);
    expect(findPlace('2')?.kind).toBe('cloud');
    expect(findPlace('this computer')?.id).toBe(THIS_COMPUTER_ID);
    expect(findPlace(defaultPlace(root))?.id).toBe(THIS_COMPUTER_ID);
    expect(findPlace('b2:bucket')?.kind).toBe('cloud');
    expect(findPlace('3')).toBeNull();
  });
});

describe('validateRemote', () => {
  it('wants a remote rclone knows and a path', () => {
    expect(validateRemote(' b2:bucket/ri ', ['b2:'])).toEqual({ ok: true, remote: 'b2:bucket/ri' });
    expect(validateRemote('b2:', ['b2:'])).toEqual({ ok: true, remote: 'b2:' });
    expect(validateRemote('/Users/me', ['b2:'])).toMatchObject({ ok: false });
    expect(validateRemote('s3:x', [])).toMatchObject({ ok: false, reason: expect.stringMatching(/rclone config/) });
  });
});
