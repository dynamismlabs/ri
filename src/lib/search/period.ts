import { parseLocalDate, toDateOnly } from '@/lib/dates';

/** How far back a search looks. A typed prefix ("week:") picks one, like the filters' own. */
export const SEARCH_PERIODS = {
  any: { label: 'Any time', days: null, prefix: null },
  week: { label: 'Past week', days: 7, prefix: 'week:' },
  month: { label: 'Past month', days: 30, prefix: 'month:' },
  year: { label: 'Past year', days: 365, prefix: 'year:' },
} as const;

export type SearchPeriod = keyof typeof SEARCH_PERIODS;
export const SEARCH_PERIOD_IDS = Object.keys(SEARCH_PERIODS) as SearchPeriod[];

export function isSearchPeriod(value: string): value is SearchPeriod {
  return Object.hasOwn(SEARCH_PERIODS, value);
}

/** The instant a period starts, or undefined for any time. */
export function periodStart(period: SearchPeriod, now: Date = new Date()): string | undefined {
  const { days } = SEARCH_PERIODS[period];
  return days === null ? undefined : new Date(now.getTime() - days * 86_400_000).toISOString();
}

/** Thrown for a date that can't be read, naming which one. */
export class InvalidSearchDate extends Error {}

/**
 * The instants between two dates someone asked for. A bare day is the whole
 * day where this Ri runs, so `until: "2026-03-31"` includes March 31. The
 * end is exclusive.
 */
export function searchDates(range: { since?: string; until?: string }): { since?: string; until?: string } {
  return {
    ...(range.since ? { since: instant('since', range.since, 0) } : {}),
    ...(range.until ? { until: instant('until', range.until, 1) } : {}),
  };
}

function instant(name: 'since' | 'until', value: string, addDays: 0 | 1): string {
  const text = value.trim();
  if (toDateOnly(text) === text) {
    const day = parseLocalDate(text)!;
    // A day that doesn't exist ("2026-02-30") rolls over, so check it's the one asked for.
    if (day.getMonth() + 1 === Number(text.slice(5, 7)) && day.getDate() === Number(text.slice(8))) {
      day.setDate(day.getDate() + addDays);
      return day.toISOString();
    }
  } else if (/^\d{4}-\d{2}-\d{2}T/.test(text) && !Number.isNaN(Date.parse(text))) {
    return new Date(text).toISOString();
  }
  throw new InvalidSearchDate(`${name} is a date like 2026-03-01.`);
}
