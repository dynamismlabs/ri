'use client';

import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useSessionEvents } from '@/hooks/use-execution';
import { sessionsApi } from '@/lib/api/sessions';
import { latestPlan, type PlanSnapshot } from '@/lib/executions/plan';

/**
 * The agent's plan for one chat, or null when it never wrote one. New versions
 * arrive on the transcript's live page. The latest is also fetched once, since
 * it can sit far behind the loaded page while subagents stream their steps.
 */
export function usePlan(sessionId: string): PlanSnapshot | null {
  const { data: pageEvents } = useSessionEvents(sessionId);
  const { data: fetched } = useQuery({
    queryKey: ['session', sessionId, 'plan'],
    queryFn: () => sessionsApi.plan(sessionId),
    staleTime: 60_000,
  });
  return useMemo(() => latestPlan([...(fetched ?? []), ...(pageEvents ?? [])]), [pageEvents, fetched]);
}
