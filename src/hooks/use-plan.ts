'use client';

import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useSessionEvents } from '@/hooks/use-execution';
import { sessionsApi } from '@/lib/api/sessions';
import { planForPage, type PlanSnapshot } from '@/lib/executions/plan';

/**
 * The agent's plan for one chat, or null when it never wrote one. New versions
 * arrive on the transcript's live page. Refresh the latest on a fresh
 * connection too, since it can sit far behind the loaded page.
 */
export function usePlan(sessionId: string): PlanSnapshot | null {
  const { data: pageEvents } = useSessionEvents(sessionId);
  const { data: fetched } = useQuery({
    queryKey: ['session', sessionId, 'plan'],
    queryFn: () => sessionsApi.plan(sessionId),
    staleTime: 60_000,
  });
  return useMemo(() => planForPage(pageEvents ?? [], fetched), [pageEvents, fetched]);
}
