/**
 * Places a backup could go that Ri can see from here (docs/backups.md).
 *
 * Cloud drives and external drives all show up as folders, so offering them
 * by name is only a matter of knowing where each app keeps its folder. Each
 * suggestion is `<that folder>/Ri Backups`. Nothing here talks to a provider.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getAppRoot } from '@/lib/config/paths';
import { defaultPlace } from './state';

export type PlaceKind = 'this-computer' | 'icloud' | 'dropbox' | 'google-drive' | 'onedrive' | 'box' | 'drive';

export interface PlaceSuggestion {
  kind: PlaceKind;
  /** What a person calls it: "iCloud Drive", "Dropbox", "Backup Drive". */
  label: string;
  /** The folder backups would go into. */
  path: string;
  /** False for this computer's own disk: it doesn't survive the computer dying. */
  offComputer: boolean;
}

export const BACKUP_FOLDER_NAME = 'Ri Backups';

function isDir(p: string): boolean {
  try {
    return fs.statSync(/* turbopackIgnore: true */ p).isDirectory();
  } catch {
    return false;
  }
}

function children(dir: string): string[] {
  try {
    return fs.readdirSync(/* turbopackIgnore: true */ dir).filter((n) => !n.startsWith('.')).map((n) => path.join(/* turbopackIgnore: true */ dir, n)).filter(isDir);
  } catch {
    return [];
  }
}

/** The folder each app syncs, as installed on this computer. */
function cloudFolders(home: string, platform: NodeJS.Platform): { kind: PlaceKind; label: string; dir: string }[] {
  const found: { kind: PlaceKind; label: string; dir: string }[] = [];
  const add = (kind: PlaceKind, label: string, dir: string | undefined) => {
    if (dir && isDir(dir) && !found.some((f) => f.dir === dir)) found.push({ kind, label, dir });
  };
  // macOS 12.3+ keeps every File Provider app under ~/Library/CloudStorage.
  const cloudStorage = path.join(/* turbopackIgnore: true */ home, 'Library', 'CloudStorage');
  const providers = platform === 'darwin' ? children(cloudStorage) : [];
  const provider = (prefix: string) => providers.filter((p) => path.basename(p).startsWith(prefix));

  if (platform === 'darwin') add('icloud', 'iCloud Drive', path.join(/* turbopackIgnore: true */ home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'));
  if (platform === 'win32') add('icloud', 'iCloud Drive', path.join(/* turbopackIgnore: true */ home, 'iCloudDrive'));

  for (const dir of provider('Dropbox')) add('dropbox', 'Dropbox', dir);
  add('dropbox', 'Dropbox', path.join(/* turbopackIgnore: true */ home, 'Dropbox'));

  for (const account of provider('GoogleDrive-')) {
    const myDrive = children(account).find((p) => /^(My Drive|Mi unidad|Meine Ablage|Mon Drive)$/.test(path.basename(p)));
    add('google-drive', 'Google Drive', myDrive ?? account);
  }
  add('google-drive', 'Google Drive', path.join(/* turbopackIgnore: true */ home, 'Google Drive', 'My Drive'));
  if (platform === 'win32') add('google-drive', 'Google Drive', 'G:\\My Drive');

  for (const dir of provider('OneDrive')) add('onedrive', 'OneDrive', dir);
  if (platform === 'win32') {
    add('onedrive', 'OneDrive', process.env.OneDrive);
    add('onedrive', 'OneDrive', process.env.OneDriveConsumer);
  }
  add('onedrive', 'OneDrive', path.join(/* turbopackIgnore: true */ home, 'OneDrive'));

  for (const dir of provider('Box')) add('box', 'Box', dir);
  add('box', 'Box', path.join(/* turbopackIgnore: true */ home, 'Box'));
  return found;
}

/**
 * The folders mounted under `dir`, from its own listing only. Nothing here
 * opens a mounted drive: this runs on the server's thread, and a drive that
 * has stopped answering hangs any call that reaches it (a hung USB disk on
 * the Mini, 2026-11-10). The startup disk is a link to / in macOS's
 * /Volumes, and macOS's own volumes start with `com.apple.`.
 */
function mountsIn(dir: string): { label: string; dir: string }[] {
  try {
    return fs.readdirSync(/* turbopackIgnore: true */ dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.') && !e.name.startsWith('com.apple.'))
      .map((e) => ({ label: e.name, dir: path.join(/* turbopackIgnore: true */ dir, e.name) }));
  } catch {
    return [];
  }
}

/** Drives plugged in or mounted: external disks and network shares. */
function drives(platform: NodeJS.Platform, volumes = '/Volumes'): { label: string; dir: string }[] {
  if (platform === 'darwin') return mountsIn(volumes);
  if (platform === 'linux') {
    const user = os.userInfo().username;
    return [...mountsIn(path.join('/media', user)), ...mountsIn(path.join('/run/media', user)), ...mountsIn('/mnt')];
  }
  if (platform === 'win32') {
    const system = (process.env.SystemDrive ?? 'C:').toUpperCase();
    return 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('')
      .map((letter) => `${letter}:\\`)
      .filter((dir) => !dir.startsWith(system) && isDir(dir))
      .map((dir) => ({ label: `Drive ${dir.slice(0, 2)}`, dir }));
  }
  return [];
}

/** Every place Ri can offer here: this computer first, then cloud folders, then drives. */
export function suggestPlaces(opts: { home?: string; platform?: NodeJS.Platform; root?: string; volumes?: string } = {}): PlaceSuggestion[] {
  const home = opts.home ?? os.homedir();
  const platform = opts.platform ?? process.platform;
  const out: PlaceSuggestion[] = [
    { kind: 'this-computer', label: 'This computer', path: defaultPlace(opts.root ?? getAppRoot()), offComputer: false },
  ];
  for (const cloud of cloudFolders(home, platform)) {
    out.push({ kind: cloud.kind, label: cloud.label, path: path.join(/* turbopackIgnore: true */ cloud.dir, BACKUP_FOLDER_NAME), offComputer: true });
  }
  for (const drive of drives(platform, opts.volumes)) {
    out.push({ kind: 'drive', label: drive.label, path: path.join(/* turbopackIgnore: true */ drive.dir, BACKUP_FOLDER_NAME), offComputer: true });
  }
  return out;
}

/**
 * Check a folder a person chose, and return it resolved, or why it won't do:
 * it has to be a full path, outside the Home, and its parent has to exist.
 */
export function validatePlace(input: string, root = getAppRoot()): { ok: true; path: string } | { ok: false; reason: string } {
  const trimmed = input.trim();
  const expanded = trimmed === '~' || trimmed.startsWith('~/') ? path.join(/* turbopackIgnore: true */ os.homedir(), trimmed.slice(1)) : trimmed;
  if (!path.isAbsolute(expanded)) return { ok: false, reason: 'Give the full path to a folder.' };
  const resolved = path.resolve(/* turbopackIgnore: true */ expanded);
  const home = path.resolve(/* turbopackIgnore: true */ root);
  if (resolved === home || resolved.startsWith(home + path.sep)) return { ok: false, reason: "Backups can't go inside the Home they back up." };
  if (home.startsWith(resolved + path.sep)) return { ok: false, reason: 'Choose a folder of its own, not one that holds the Home.' };
  if (fs.existsSync(/* turbopackIgnore: true */ resolved) && !isDir(resolved)) return { ok: false, reason: "That's a file, not a folder." };
  if (!isDir(path.dirname(resolved))) return { ok: false, reason: `${path.dirname(resolved)} doesn't exist. If it's a drive, connect it first.` };
  return { ok: true, path: resolved };
}

/**
 * What to call a folder a person added, and whether it survives this
 * computer dying: the suggestion it sits in (iCloud Drive, a drive), or else
 * whether it's on another disk than the Home.
 */
export function describeFolder(folder: string, opts: { root?: string; suggestions?: PlaceSuggestion[] } = {}): { label: string; offComputer: boolean } {
  const root = opts.root ?? getAppRoot();
  const suggestions = opts.suggestions ?? suggestPlaces({ root });
  const match = suggestions
    .filter((s) => s.kind !== 'this-computer')
    .map((s) => ({ s, base: path.dirname(s.path) }))
    .filter(({ base }) => folder === base || folder.startsWith(base + path.sep))
    .sort((a, b) => b.base.length - a.base.length)[0];
  if (match) return { label: match.s.label, offComputer: true };
  let offComputer = false;
  try {
    let existing = folder;
    while (!fs.existsSync(/* turbopackIgnore: true */ existing)) existing = path.dirname(existing);
    offComputer = fs.statSync(/* turbopackIgnore: true */ existing).dev !== fs.statSync(/* turbopackIgnore: true */ root).dev;
  } catch {
    // Unknown: count it as this computer, which only makes Ri warn.
  }
  return { label: path.basename(folder) || folder, offComputer };
}

/** An rclone remote and path, like `b2:my-ri-backups`. The remote must be one rclone has set up. */
export function validateRemote(input: string, remotes: string[]): { ok: true; remote: string } | { ok: false; reason: string } {
  const remote = input.trim();
  const m = /^([A-Za-z0-9_][A-Za-z0-9_\-. ]*):(.*)$/.exec(remote);
  if (!m) return { ok: false, reason: 'Give an rclone remote and a path, like b2:my-ri-backups.' };
  if (!remotes.includes(`${m[1]}:`)) {
    return { ok: false, reason: remotes.length > 0 ? `rclone has no remote named ${m[1]}. It has ${remotes.join(', ')}.` : `rclone has no remote named ${m[1]}. Set one up with rclone config first.` };
  }
  return { ok: true, remote };
}
