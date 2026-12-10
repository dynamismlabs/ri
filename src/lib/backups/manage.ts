/**
 * Adding and removing the places backups go, for Settings and `ri backup`
 * alike (docs/backups.md). Each change marks the choice made, which is what
 * Get started waits for.
 */

import path from 'node:path';
import { getAppRoot } from '@/lib/config/paths';
import { rcloneRemotes } from './cloud';
import { describeFolder, suggestPlaces, validatePlace, validateRemote } from './places';
import {
  MAX_KEEP,
  THIS_COMPUTER_ID,
  defaultPlace,
  forgetPlace,
  newPlaceId,
  readBackupSettings,
  thisComputerPlace,
  updateBackupSettings,
  type BackupPlace,
  type BackupSettings,
} from './state';

export class PlaceError extends Error {}

function samePath(a: string, b: string): boolean {
  return path.resolve(/* turbopackIgnore: true */ a) === path.resolve(/* turbopackIgnore: true */ b);
}

/** Add a folder place, or this computer's folder when `folder` is null. Adding one that's there already changes nothing. */
export function addFolderPlace(folder: string | null, opts: { label?: string } = {}): { place: BackupPlace; settings: BackupSettings } {
  const root = getAppRoot();
  if (folder === null) {
    const existing = readBackupSettings().places.find((p) => p.id === THIS_COMPUTER_ID);
    const settings = updateBackupSettings((s) => ({ places: existing ? s.places : [thisComputerPlace(), ...s.places], placeChosen: true }));
    return { place: existing ?? thisComputerPlace(), settings };
  }
  const checked = validatePlace(folder, root);
  if (!checked.ok) throw new PlaceError(checked.reason);
  if (samePath(checked.path, defaultPlace(root))) return addFolderPlace(null);
  const current = readBackupSettings().places.find((p) => p.kind === 'folder' && p.path !== null && samePath(p.path, checked.path));
  if (current) return { place: current, settings: updateBackupSettings({ placeChosen: true }) };
  const described = describeFolder(checked.path, { root, suggestions: suggestPlaces({ root }) });
  const place: BackupPlace = { id: newPlaceId(), kind: 'folder', path: checked.path, label: opts.label?.trim() || described.label, offComputer: described.offComputer };
  const settings = updateBackupSettings((s) => ({ places: [...s.places, place], placeChosen: true }));
  return { place, settings };
}

/** Add an rclone remote and path as a cloud place. rclone must be installed and know the remote. */
export async function addCloudPlace(remote: string, opts: { label?: string } = {}): Promise<{ place: BackupPlace; settings: BackupSettings }> {
  const rclone = await rcloneRemotes();
  if (!rclone.installed) throw new PlaceError("rclone isn't installed on this computer. Install it and set up a remote first (guide: Send backups to cloud storage).");
  const checked = validateRemote(remote, rclone.remotes);
  if (!checked.ok) throw new PlaceError(checked.reason);
  const current = readBackupSettings().places.find((p) => p.kind === 'cloud' && p.remote === checked.remote);
  if (current) return { place: current, settings: updateBackupSettings({ placeChosen: true }) };
  const place: BackupPlace = { id: newPlaceId(), kind: 'cloud', remote: checked.remote, label: opts.label?.trim() || checked.remote };
  const settings = updateBackupSettings((s) => ({ places: [...s.places, place], placeChosen: true }));
  return { place, settings };
}

/** Stop sending backups to a place. Its backups stay where they are. The last place can't go. */
export function removePlace(id: string): BackupSettings {
  const settings = readBackupSettings();
  if (!settings.places.some((p) => p.id === id)) throw new PlaceError('That place is already gone.');
  if (settings.places.length === 1) throw new PlaceError('Backups need somewhere to go. Add another place before removing this one.');
  const next = updateBackupSettings((s) => ({ places: s.places.filter((p) => p.id !== id), placeChosen: true }));
  forgetPlace(id);
  return next;
}

/** How many backups one place keeps, or null to follow the settings' number. */
export function setPlaceKeep(id: string, keep: number | null): BackupSettings {
  if (keep !== null && (!Number.isInteger(keep) || keep < 1 || keep > MAX_KEEP)) throw new PlaceError(`Give a whole number from 1 to ${MAX_KEEP}.`);
  if (!readBackupSettings().places.some((p) => p.id === id)) throw new PlaceError('That place is gone.');
  return updateBackupSettings((s) => ({
    places: s.places.map((p) => {
      if (p.id !== id) return p;
      const rest = { ...p };
      delete rest.keep;
      return keep === null ? rest : { ...rest, keep };
    }),
  }));
}

/** Keep the places as they are, and count it as choosing (Get started's "Keep them on this computer"). */
export function confirmPlaces(): BackupSettings {
  return updateBackupSettings({ placeChosen: true });
}

/** A place by id, or by what a person typed: its folder, its remote, its label, or its number in the list. */
export function findPlace(input: string, settings = readBackupSettings()): BackupPlace | null {
  const n = Number(input);
  if (Number.isInteger(n) && n >= 1 && n <= settings.places.length) return settings.places[n - 1];
  const root = getAppRoot();
  return settings.places.find((p) =>
    p.id === input
    || p.label.toLowerCase() === input.toLowerCase()
    || (p.kind === 'cloud' && p.remote === input)
    || (p.kind === 'folder' && path.isAbsolute(input) && samePath(p.path ?? defaultPlace(root), input)),
  ) ?? null;
}
