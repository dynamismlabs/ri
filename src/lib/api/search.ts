import { trpcClient } from '@/lib/trpc/client';
import { rpcQuery } from '@/lib/trpc/request-options';
import type { SearchPeriod } from '@/lib/search/period';

export type SearchMode = 'hybrid' | 'keyword' | 'vector';

/** The types of record a search can be narrowed to. */
export type SearchType = 'task' | 'note' | 'stream';

export type SearchResult = import('@/lib/trpc/router').RouterOutputs['search']['list'][number];

export const searchApi = {
  /**
   * `type` keeps one type of record. `kind` keeps notes of that kind only, and
   * leaves out tasks and stream. `period` keeps records made or changed in it,
   * and with no words lists the newest of them.
   */
  query(q: string, opts?: { mode?: SearchMode; limit?: number; kind?: 'note' | 'decision'; type?: SearchType; period?: SearchPeriod }) {
    return trpcClient.search.list.query({query: rpcQuery({ q, ...opts })});
  },
};
