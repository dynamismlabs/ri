/**
 * Words for Settings, Backups (docs/backups.md): when a backup happened, how
 * big it is, where it went, the one line at the top that says whether
 * backups are working, and each place's own line. Pure, so the section and
 * its tests share them.
 */

import type { PlaceSuggestion } from '@/lib/backups/places';
import { THIS_COMPUTER_ID } from '@/lib/backups/constants';
import type { BackupOverview, PlaceOverview } from '@/lib/backups/schedule';

export type BackupTone = 'neutral' | 'success' | 'warning' | 'danger';

export interface BackupStatusLine {
  tone: BackupTone;
  text: string;
}

const DAY_MS = 24 * 3600_000;

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "today at 3:30 AM", "yesterday at 3:30 AM", "tomorrow at 3:30 AM", or "Mon, Dec 7 at 3:30 AM". */
export function backupWhen(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((startOfDay(date) - startOfDay(now)) / DAY_MS);
  if (days === 0) return `today at ${time}`;
  if (days === -1) return `yesterday at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  const day = date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
  return `${day} at ${time}`;
}

/** The same moment with a capital, for the start of a line or a list row. */
export function backupWhenTitle(iso: string, now: Date = new Date()): string {
  const text = backupWhen(iso, now);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "5.2 GB", "830 MB", "1 MB". */
export function backupSize(bytes: number | undefined | null): string {
  if (!bytes || bytes <= 0) return '0 MB';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** "A", "A and B", "A, B and C". */
export function listWords(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** A reason as a sentence: its own last stop kept, one added when it has none. */
function sentence(reason: string | undefined): string {
  const text = (reason ?? '').trim();
  return !text || /[.!?]\)?$/.test(text) ? text : `${text}.`;
}

/** "1 backup", "3 backups". */
export function backupCount(n: number): string {
  return `${n} ${n === 1 ? 'backup' : 'backups'}`;
}

/** What to call a place in a sentence: "this computer" for the folder beside the Home, else its name. */
function sentenceName(place: Pick<PlaceOverview, 'label' | 'isThisComputer'>): string {
  return place.isThisComputer ? 'this computer' : place.label;
}

/** The places a run reached, by name, in the order Settings lists them. */
function reached(overview: BackupOverview, run: NonNullable<BackupOverview['lastSuccess']>): string[] {
  const ok = new Set((run.places ?? []).filter((p) => p.ok).map((p) => p.id));
  const named = overview.places.filter((p) => ok.has(p.id)).map(sentenceName);
  // A place removed since keeps its name from the run.
  const gone = (run.places ?? []).filter((p) => p.ok && !overview.places.some((q) => q.id === p.id)).map((p) => p.label);
  const all = [...named, ...gone];
  return all.length > 0 ? all : overview.places.map(sentenceName);
}

/** The one line at the top of Settings, Backups, about the last run across every place. */
export function backupStatusLine(overview: BackupOverview, now: Date = new Date()): BackupStatusLine {
  const running = overview.running;
  if (running?.kind === 'backup') return { tone: 'neutral', text: 'Backing up now.' };
  if (running?.kind === 'check') {
    const [placeId, name] = (running.target ?? '').split('/');
    const place = overview.places.find((p) => p.id === placeId);
    const backup = place?.backups.find((b) => b.name === name);
    return {
      tone: 'neutral',
      text: backup && place ? `Checking the backup from ${backupWhen(backup.createdAt, now)} in ${sentenceName(place)}.` : 'Checking a backup.',
    };
  }
  const last = overview.lastAttempt;
  if (last && !last.ok) {
    const retry = overview.enabled ? ` Ri tries again ${backupWhen(overview.nextAt, now)}.` : '';
    const places = last.places ?? [];
    const name = (p: { id: string; label: string }) => sentenceName({ label: p.label, isThisComputer: p.id === THIS_COMPUTER_ID });
    const missed = places.filter((p) => !p.ok).map(name);
    const saved = places.filter((p) => p.ok).map(name);
    // Each place's row says why it missed, so the top line only says which.
    const text = missed.length === 0
      ? `The last backup failed ${backupWhen(last.finishedAt, now)}. ${sentence(last.error)}`
      : saved.length > 0
        ? `The last backup ${backupWhen(last.finishedAt, now)} reached ${listWords(saved)}, but not ${listWords(missed)}.`
        : `The last backup ${backupWhen(last.finishedAt, now)} didn't reach ${listWords(missed)}.`;
    return { tone: 'danger', text: `${text}${retry}`.replace(/\s+/g, ' ').trim() };
  }
  const success = overview.lastSuccess;
  if (success) {
    return {
      tone: 'success',
      text: `Last backup ${backupWhen(success.finishedAt, now)}, ${backupSize(success.bytes)}, saved to ${listWords(reached(overview, success))}.`,
    };
  }
  if (!overview.enabled) return { tone: 'neutral', text: 'Nightly backups are off for this Home.' };
  return { tone: 'neutral', text: `No backups yet. The first one runs ${backupWhen(overview.nextAt, now)}, or back up now.` };
}

/** One place's own line: its last result there, and how many backups it holds. */
export function placeStatusLine(place: PlaceOverview, now: Date = new Date()): BackupStatusLine {
  const count = place.backups.length > 0 ? ` ${backupCount(place.backups.length)} here.` : '';
  const attempt = place.lastAttempt;
  if (attempt && !attempt.ok) {
    return { tone: 'danger', text: `Missed ${backupWhen(attempt.at, now)}. ${sentence(attempt.error)}${count}`.replace(/\s+/g, ' ').trim() };
  }
  if (place.lastSuccess) return { tone: 'success', text: `Saved ${backupWhen(place.lastSuccess.at, now)}.${count}` };
  if (place.backups.length > 0) return { tone: 'neutral', text: count.trim() };
  return { tone: 'neutral', text: 'No backups here yet.' };
}

function samePath(a: string, b: string): boolean {
  const trim = (p: string) => p.replace(/[/\\]+$/, '');
  return trim(a) === trim(b);
}

/** The suggestions not yet among the places, so Add a place only offers new ones. */
export function unaddedSuggestions(suggestions: readonly PlaceSuggestion[] | undefined, places: readonly PlaceOverview[]): PlaceSuggestion[] {
  return (suggestions ?? []).filter((s) => {
    if (s.kind === 'this-computer') return !places.some((p) => p.isThisComputer);
    return !places.some((p) => p.kind === 'folder' && samePath(p.location, s.path));
  });
}

/** An rclone remote (`b2:`) and a path in it, as one cloud place: `b2:my-ri-backups`. */
export function cloudRemote(remote: string, folder: string): string {
  const base = remote.endsWith(':') ? remote : `${remote}:`;
  // As typed, apart from a trailing slash: a leading one means a path from the
  // root on SFTP, and a bucket name has none.
  return `${base}${folder.trim().replace(/(.)\/+$/, '$1')}`;
}

/** The keep choices, with the current one included when someone set another with `ri backup keep`. */
export function keepChoices(current: number): number[] {
  const base = [3, 7, 14, 30];
  return base.includes(current) ? base : [...base, current].sort((a, b) => a - b);
}
