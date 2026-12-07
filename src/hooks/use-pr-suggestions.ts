'use client';

import { useMemo } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHomeStorageScope } from '@/components/home/home-context';
import { useSessionEvents, useUpdateSession } from '@/hooks/use-execution';
import { useOpenablePr } from '@/hooks/use-execution-actions';
import type { ChatSessionWithExecution } from '@/lib/api/dto/records';
import { recentPrCandidates } from '@/lib/executions/pr-candidates';
import { homeStorageIdentity } from '@/lib/home/document-scope';
import { trpc } from '@/lib/trpc/client';
import type { RouterOutputs } from '@/lib/trpc/router';

export type SuggestedPr = NonNullable<RouterOutputs['sessions']['prSuggestionGet']['pr']>;

export function usePrSuggestions(session: ChatSessionWithExecution, isGit: boolean) {
  const qc = useQueryClient();
  const scope = useHomeStorageScope();
  const knownPr = useOpenablePr(session);
  const eligible = isGit && session.prNumber == null && !knownPr && session.status !== 'archived' && !!session.executionId;
  const { data: events } = useSessionEvents(eligible ? session.id : null);
  const candidates = useMemo(() => recentPrCandidates(events ?? []), [events]);
  const storageKey = homeStorageIdentity(`ri.pr-suggestions.dismissed:${session.executionId ?? session.id}`, scope);
  const dismissKey = ['pr-suggestions-dismissed', storageKey] as const;
  // Shared by the desktop/phone headers and sibling chats, and kept on reload.
  const { data: dismissed } = useQuery<string[]>({
    queryKey: dismissKey,
    queryFn: () => readDismissed(storageKey),
    initialData: () => readDismissed(storageKey),
    staleTime: Infinity,
    enabled: false,
  });
  const lookups = useQueries({ queries: candidates.map(candidate => ({
    ...trpc.sessions.prSuggestionGet.queryOptions({ params: { id: session.id }, number: candidate.number, ...(candidate.repo ? { repo: candidate.repo } : {}) }),
    enabled: eligible && !dismissed.includes(String(candidate.number)),
    staleTime: 10 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  })) });
  const prs = new Map<number, SuggestedPr>();
  if (eligible) for (const lookup of lookups) {
    const pr = lookup.data?.pr;
    if (pr && !dismissed.includes(String(pr.number))) prs.set(pr.number, pr);
  }
  const update = useUpdateSession();

  function dismiss(pr: SuggestedPr) {
    const next = [...new Set([...readDismissed(storageKey), ...dismissed, String(pr.number)])].slice(-100);
    qc.setQueryData(dismissKey, next);
    try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep it dismissed in this page. */ }
  }

  return {
    prs: [...prs.values()],
    dismiss,
    link: (pr: SuggestedPr) => update.mutate({ id: session.id, prNumber: pr.number }, { onSuccess: () => dismiss(pr) }),
    pending: update.isPending,
    error: update.error ? 'Could not link this PR. Try again.' : null,
  };
}

function readDismissed(key: string): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter((n): n is string => typeof n === 'string').slice(-100) : [];
  } catch { return []; }
}
