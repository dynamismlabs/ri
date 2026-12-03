'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { ChatEventDTO } from '@/lib/api/dto/chat-event';
import { sessionsApi } from '@/lib/api/sessions';
import { launchRowsToShow, missingLaunchIds } from '@/lib/executions/main-feed';

/**
 * The launch rows of subagents whose steps are on the loaded page while the
 * launch itself is further back. The transcript draws them above the page, so
 * those steps render inside their subagent instead of in the main feed.
 *
 * Keyed on the ids the page misses, which only change as the page does, and
 * keeps the last answer while a new one loads so the steps don't flicker
 * back into the feed.
 */
export function useSubagentLaunches(sessionId: string, events: readonly ChatEventDTO[] | undefined): ChatEventDTO[] {
  const missing = useMemo(() => missingLaunchIds(events ?? []), [events]);
  const { data } = useQuery({
    queryKey: ['session', sessionId, 'subagent-launches', missing.join(',')],
    queryFn: () => sessionsApi.toolCalls(sessionId, missing),
    enabled: missing.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  return useMemo(() => {
    if (!data?.length || missing.length === 0) return [];
    const loaded = new Set((events ?? []).map((e) => e.id));
    return launchRowsToShow(data, loaded);
  }, [data, events, missing.length]);
}
