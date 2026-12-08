import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { suggestPlaces, validatePlace } from './places';

let tmp: string;
let root: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-places-'));
  root = path.join(tmp, 'ri');
  fs.mkdirSync(root);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('validatePlace', () => {
  it('takes a full path whose parent exists, made or not', () => {
    expect(validatePlace(path.join(tmp, 'Ri Backups'), root)).toEqual({ ok: true, path: path.join(tmp, 'Ri Backups') });
  });

  it('refuses a relative path, the Home, a folder inside or holding it, a file, and a missing parent', () => {
    expect(validatePlace('backups', root)).toMatchObject({ ok: false, reason: expect.stringMatching(/full path/) });
    expect(validatePlace(root, root)).toMatchObject({ ok: false, reason: expect.stringMatching(/inside the Home/) });
    expect(validatePlace(path.join(root, 'b'), root)).toMatchObject({ ok: false, reason: expect.stringMatching(/inside the Home/) });
    expect(validatePlace(tmp, root)).toMatchObject({ ok: false, reason: expect.stringMatching(/holds the Home/) });
    fs.writeFileSync(path.join(tmp, 'notes.txt'), '');
    expect(validatePlace(path.join(tmp, 'notes.txt'), root)).toMatchObject({ ok: false, reason: expect.stringMatching(/a file/) });
    expect(validatePlace(path.join(tmp, 'Volumes', 'Drive', 'Ri Backups'), root)).toMatchObject({ ok: false, reason: expect.stringMatching(/connect it first/) });
  });
});

describe('suggestPlaces', () => {
  it('offers this computer first, then the cloud folders installed here, each with a Ri Backups folder', () => {
    const home = path.join(tmp, 'home');
    fs.mkdirSync(path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'), { recursive: true });
    fs.mkdirSync(path.join(home, 'Library', 'CloudStorage', 'GoogleDrive-me@example.com', 'My Drive'), { recursive: true });
    fs.mkdirSync(path.join(home, 'Library', 'CloudStorage', 'Dropbox'), { recursive: true });
    fs.mkdirSync(path.join(home, 'Library', 'CloudStorage', 'OneDrive-Personal'), { recursive: true });

    const places = suggestPlaces({ home, platform: 'darwin', root }).filter((p) => p.kind !== 'drive');
    expect(places.map((p) => [p.kind, p.label, p.offComputer])).toEqual([
      ['this-computer', 'This computer', false],
      ['icloud', 'iCloud Drive', true],
      ['dropbox', 'Dropbox', true],
      ['google-drive', 'Google Drive', true],
      ['onedrive', 'OneDrive', true],
    ]);
    expect(places[0].path).toBe(path.join(tmp, 'ri-backups'));
    expect(places[3].path).toBe(path.join(home, 'Library', 'CloudStorage', 'GoogleDrive-me@example.com', 'My Drive', 'Ri Backups'));
  });

  it("offers drives from /Volumes' own listing, leaving out the startup disk and macOS's volumes", () => {
    const volumes = path.join(tmp, 'Volumes');
    fs.mkdirSync(path.join(volumes, 'Backup Drive'), { recursive: true });
    fs.mkdirSync(path.join(volumes, 'com.apple.TimeMachine.localsnapshots'));
    fs.symlinkSync('/', path.join(volumes, 'Macintosh HD'));
    const home = path.join(tmp, 'empty-home');
    fs.mkdirSync(home);
    expect(suggestPlaces({ home, platform: 'darwin', root, volumes }).filter((p) => p.kind === 'drive')).toEqual([
      { kind: 'drive', label: 'Backup Drive', path: path.join(volumes, 'Backup Drive', 'Ri Backups'), offComputer: true },
    ]);
  });

  it('offers only this computer when nothing else is installed', () => {
    const home = path.join(tmp, 'empty-home');
    fs.mkdirSync(home);
    expect(suggestPlaces({ home, platform: 'linux', root }).filter((p) => p.kind !== 'drive').map((p) => p.kind)).toEqual(['this-computer']);
  });
});
