'use client';

import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useSessionEvents } from '@/hooks/use-execution';
import type { ChatEventDTO } from '@/lib/api/dto/chat-event';
import { sessionsApi } from '@/lib/api/sessions';
import { isPlanRow, planSnapshots, type PlanSnapshot } from '@/lib/executions/plan';

export interface ChatPlan {
  /** The latest plan, or null when the agent never wrote one. */
  current: PlanSnapshot | null;
  /** Every version, oldest first: which step was under way when work started. */
  history: PlanSnapshot[];
}

/** Snapshots from both sources, each row once, oldest first. */
export function mergePlanRows(page: readonly ChatEventDTO[], fetched: readonly ChatEventDTO[]): PlanSnapshot[] {
  const byId = new Map<string, ChatEventDTO>();
  for (const row of fetched) if (isPlanRow(row)) byId.set(row.id, row);
  for (const row of page) if (isPlanRow(row)) byId.set(row.id, row);
  return planSnapshots([...byId.values()]);
}

/**
 * The agent's plan for one chat. New versions arrive on the transcript's live
 * page; the full history is fetched once, since the latest can sit far behind
 * the loaded page while subagents stream their steps.
 */
export function usePlan(sessionId: string): ChatPlan {
  const { data: pageEvents } = useSessionEvents(sessionId);
  const { data: fetched } = useQuery({
    queryKey: ['session', sessionId, 'plan'],
    queryFn: () => sessionsApi.plan(sessionId),
    staleTime: 60_000,
  });
  return useMemo(() => {
    const history = mergePlanRows(pageEvents ?? [], (fetched ?? []) as ChatEventDTO[]);
    return { current: history.at(-1) ?? null, history };
  }, [pageEvents, fetched]);
}
