import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { trpc } from '@/lib/trpc/client';
import { rpcQuery } from '@/lib/trpc/request-options';
import { searchApi, type SearchMode, type SearchType } from '@/lib/api/search';
import type { SearchPeriod } from '@/lib/search/period';

/**
 * Cross-entity search (tasks, notes, stream) behind the ⌘K palette.
 *
 * `keepPreviousData` keeps the last query's hits on screen while the next query
 * is in flight, so refining a search ("proj" → "project") updates the list in
 * place instead of flashing empty between keystrokes. Callers should still defer
 * the input value (useDeferredValue) so we fire one request per settle, not one
 * per keystroke.
 *
 * `type`, `kind` and `period` narrow on the server, so a filtered search fills
 * its limit with matching records rather than whatever survives from the top
 * mixed hits. A period with no words lists what's new in it. Pass null for a
 * search that shouldn't run.
 */
export function useSearch(query: string | null, mode?: SearchMode, kind?: 'note' | 'decision', type?: SearchType, period: SearchPeriod = 'any') {
  const trimmed = query?.trim() ?? '';
  const narrowing = { ...(kind ? { kind } : {}), ...(type ? { type } : {}), ...(period !== 'any' ? { period } : {}) };
  return useQuery({
    queryKey: trpc.search.list.queryKey({ query: rpcQuery({ q: trimmed, mode, ...narrowing }) }),
    queryFn: () => searchApi.query(trimmed, { mode, ...narrowing }),
    enabled: query !== null && (trimmed.length > 0 || period !== 'any'),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}
