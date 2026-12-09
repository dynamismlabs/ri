import { useCallback, useState } from 'react';
import { SEARCH_FILTERS, type SearchFilter } from '@/constants/commands';
import type { SearchType } from '@/lib/api/search';
import { SEARCH_PERIOD_IDS, SEARCH_PERIODS, type SearchPeriod } from '@/lib/search/period';

const EVERY_FILTER = Object.keys(SEARCH_FILTERS) as SearchFilter[];

/**
 * A typed prefix ("task:", ">") picks its filter when this palette offers it,
 * and what follows stays as the query. Null when the text starts with none.
 */
export function takeFilterPrefix(raw: string, offered: readonly SearchFilter[]): { filter: SearchFilter; query: string } | null {
  const text = raw.trimStart();
  const lower = text.toLowerCase();
  for (const filter of offered) {
    for (const prefix of SEARCH_FILTERS[filter].prefixes) {
      if (lower.startsWith(prefix)) return { filter, query: text.slice(prefix.length).trimStart() };
    }
  }
  return null;
}

/** A typed time ("week:") picks that period, and what follows stays as the query. Null when the text starts with none. */
export function takePeriodPrefix(raw: string): { period: SearchPeriod; query: string } | null {
  const text = raw.trimStart();
  const lower = text.toLowerCase();
  for (const period of SEARCH_PERIOD_IDS) {
    const { prefix } = SEARCH_PERIODS[period];
    if (prefix && lower.startsWith(prefix)) return { period, query: text.slice(prefix.length).trimStart() };
  }
  return null;
}

/** Whether a filter lists things with dates, so a period can narrow it. */
export function filterHasDates(filter: SearchFilter): boolean {
  return filter !== 'command' && filter !== 'app';
}

/** Whether a period with no words lists what's new in it. Chats are only found by their words. */
export function listsNewest(filter: SearchFilter, period: SearchPeriod): boolean {
  return period !== 'any' && filterHasDates(filter) && filter !== 'chat';
}

/** The filter one step along the row (Tab is 1, Shift+Tab is -1), wrapping at the ends. */
export function stepFilter(offered: readonly SearchFilter[], current: SearchFilter, step: 1 | -1): SearchFilter {
  const at = offered.indexOf(current);
  if (at < 0) return offered[0] ?? 'all';
  return offered[(at + step + offered.length) % offered.length];
}

/** What a record filter asks the server for, so the results fill up with that type. */
export function searchNarrowing(filter: SearchFilter): { type?: SearchType; kind?: 'decision' } {
  switch (filter) {
    case 'task': case 'note': case 'stream': return { type: filter };
    case 'decision': return { kind: 'decision' };
    default: return {};
  }
}

/** Whether a result or recent item belongs under a filter. Filters that aren't records keep nothing. */
export function keepsRecord(filter: SearchFilter, item: { entityType: string; kind?: string | null }): boolean {
  switch (filter) {
    case 'all': return true;
    case 'task': case 'note': case 'stream': return item.entityType === filter;
    case 'decision': return item.entityType === 'note' && item.kind === 'decision';
    default: return false;
  }
}

/**
 * The palette's filter, its period, and the words typed after them. Typing a
 * prefix moves it into the filter or the period, so the box holds only what is
 * searched for. A filter the palette stops offering (an app disconnected while
 * open) reads as All, and commands and apps have no dates, so there every
 * period reads as any time.
 */
export function usePaletteQuery(offered: readonly SearchFilter[]) {
  const [chosen, setFilter] = useState<SearchFilter>('all');
  const [period, setPeriod] = useState<SearchPeriod>('any');
  const [query, setQuery] = useState('');
  const filter = offered.includes(chosen) ? chosen : 'all';
  /**
   * Start over, from text a caller opened the palette with ("task: "). Any
   * prefix counts here, since a caller may open it before the offered
   * filters have loaded. One that isn't offered then reads as All.
   */
  const reset = useCallback((initial = '') => {
    const taken = takeFilterPrefix(initial, EVERY_FILTER);
    setFilter(taken?.filter ?? 'all');
    setPeriod('any');
    setQuery(taken ? taken.query : initial);
  }, []);
  return {
    filter,
    period: filterHasDates(filter) ? period : 'any' as const,
    query,
    setFilter,
    setPeriod,
    /**
     * The box's text as typed, prefix and all. Leading spaces go, so the space
     * after "task:" doesn't start the search.
     */
    type(raw: string) {
      const narrowed = takeFilterPrefix(raw, offered);
      if (narrowed) setFilter(narrowed.filter);
      const words = narrowed ? narrowed.query : raw.trimStart();
      const dated = filterHasDates(narrowed?.filter ?? filter) ? takePeriodPrefix(words) : null;
      if (dated) setPeriod(dated.period);
      setQuery(dated ? dated.query : words);
    },
    reset,
  };
}
