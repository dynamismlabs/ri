'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { trpc } from '@/lib/trpc/client';
import { mergeRecallHistory, type RecallMessage } from '@/components/chat/editor/history-recall';

/** Load history after the transcript, without holding up the composer or its sends. */
export function useMessageRecall(sessionId: string | null, events: readonly RecallMessage[] | undefined, transcriptReady: boolean) {
  const [readySessionId, setReadySessionId] = useState<string | null>(null);
  useEffect(() => {
    if (!sessionId || !transcriptReady) return;
    const timer = setTimeout(() => setReadySessionId(sessionId), 1_000);
    return () => clearTimeout(timer);
  }, [sessionId, transcriptReady]);

  const { data } = useQuery({
    ...trpc.messageRecall.list.queryOptions({ sessionId: sessionId ?? '' }),
    enabled: !!sessionId && transcriptReady && readySessionId === sessionId,
    staleTime: 60_000,
  });
  return useMemo(() => data ? mergeRecallHistory(data.messages, events ?? [], data.authorMemberId) : [], [data, events]);
}
