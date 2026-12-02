'use client';

import { useMemo } from 'react';

import { filterRenderable } from '@/components/chat-ui/chat-transcript';
import type { ChatEventDTO } from '@/lib/api/dto/chat-event';
import { placeBackgroundReports } from '@/lib/executions/main-feed';

import { NestedTranscript } from './execution-event';

/**
 * One subagent's own transcript, for the background list: everything nested
 * under the call that launched it, its own subagents included. Grouped by
 * parent call directly, since the root is known and every child is reachable
 * from it.
 */
export function SubagentTranscript({
  events,
  sessionId,
  callId,
}: {
  events: readonly ChatEventDTO[];
  sessionId: string;
  callId: string;
}) {
  const { byParent, resultByCallId } = useMemo(() => {
    const rows = placeBackgroundReports(filterRenderable([...events]));
    const byParent = new Map<string, ChatEventDTO[]>();
    const resultByCallId = new Map<string, ChatEventDTO>();
    for (const e of rows) {
      if (e.source === 'tool_result' && e.externalToolCallId) resultByCallId.set(e.externalToolCallId, e);
      const parent = e.externalParentToolCallId;
      if (!parent || parent === e.externalToolCallId) continue;
      const list = byParent.get(parent);
      if (list) list.push(e);
      else byParent.set(parent, [e]);
    }
    return { byParent, resultByCallId };
  }, [events]);

  const steps = byParent.get(callId);
  if (!steps?.length) return null;
  return (
    <NestedTranscript
      events={steps}
      sessionId={sessionId}
      resultByCallId={resultByCallId}
      subagentEventsByCallId={byParent}
      ownCallId={callId}
    />
  );
}
