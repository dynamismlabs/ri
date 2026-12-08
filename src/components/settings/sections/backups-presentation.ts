/**
 * Words for Settings, Backups (docs/backups.md): when a backup happened, how
 * big it is, where it went, and the one line at the top that says whether
 * backups are working. Pure, so the section and its tests share them.
 */

import type { PlaceSuggestion } from '@/lib/backups/places';
import type { BackupOverview } from '@/lib/backups/schedule';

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

function samePath(a: string, b: string): boolean {
  const trim = (p: string) => p.replace(/[/\\]+$/, '');
  return trim(a) === trim(b);
}

/** The suggestion a place is, when it's one Ri offered. */
export function matchingPlace(place: string, places: readonly PlaceSuggestion[] | undefined): PlaceSuggestion | null {
  return places?.find((p) => samePath(p.path, place)) ?? null;
}

/** What to call the place in a sentence: "iCloud Drive", "this computer", or its folder. */
export function placeName(overview: Pick<BackupOverview, 'place' | 'isDefaultPlace'>, places: readonly PlaceSuggestion[] | undefined): string {
  if (overview.isDefaultPlace) return 'this computer';
  const known = matchingPlace(overview.place, places);
  return known ? known.label : overview.place;
}

/** The one line at the top of Settings, Backups. */
export function backupStatusLine(
  overview: BackupOverview,
  places: readonly PlaceSuggestion[] | undefined,
  now: Date = new Date(),
): BackupStatusLine {
  const running = overview.running;
  if (running?.kind === 'backup') return { tone: 'neutral', text: 'Backing up now.' };
  if (running?.kind === 'check') {
    const target = overview.backups.find((b) => b.name === running.target);
    return { tone: 'neutral', text: target ? `Checking the backup from ${backupWhen(target.createdAt, now)}.` : 'Checking a backup.' };
  }
  const last = overview.lastAttempt;
  if (last && !last.ok) {
    const retry = overview.enabled ? ` Ri tries again ${backupWhen(overview.nextAt, now)}.` : '';
    return { tone: 'danger', text: `The last backup failed ${backupWhen(last.finishedAt, now)}. ${last.error ?? ''}${retry}`.replace(/\s+/g, ' ').trim() };
  }
  const success = overview.lastSuccess;
  if (success) {
    const where = placeName(overview, places);
    return {
      tone: 'success',
      text: `Last backup ${backupWhen(success.finishedAt, now)}, ${backupSize(success.bytes)}, saved to ${where}.`,
    };
  }
  if (!overview.enabled) return { tone: 'neutral', text: 'Nightly backups are off for this Home.' };
  return { tone: 'neutral', text: `No backups yet. The first one runs ${backupWhen(overview.nextAt, now)}, or back up now.` };
}

/** The keep choices, with the current one included when someone set another with `ri backup keep`. */
export function keepChoices(current: number): number[] {
  const base = [3, 7, 14, 30];
  return base.includes(current) ? base : [...base, current].sort((a, b) => a - b);
}
