'use client';

import { ClipboardCheck, Loader2 } from 'lucide-react';
import { Button } from '@/components/system/button';
import { Tip } from '@/components/ui/tip';
import { usePrepareHandoff, useResultCapabilities } from '@/hooks/use-results';
import type { ChatEventRecord } from '@/lib/api/dto/records';
import { useAuthoringDestination } from './use-authoring-destination';
import { useHandoffPreparation } from './use-handoff-preparation';
import { resultRequestKey } from './request-key';

/**
 * The way back when a chat finished work without handing it off: one quiet
 * button under its final answer (the transcript picks that answer). It asks the
 * chat to hand the work off, it never classifies or packages answers itself.
 */
export function OutputHandoffActions({ event, sessionId }: { event: ChatEventRecord; sessionId: string }) {
  const { data: capabilities } = useResultCapabilities();
  const enabled = capabilities?.handoffsEnabled === true;
  const destination = useAuthoringDestination(sessionId, enabled);
  const prepare = usePrepareHandoff();
  const previousPreparation = useHandoffPreparation(enabled ? sessionId : null, { sourceEventId: event.id });
  const status = previousPreparation?.status ?? prepare.data?.status;
  const active = prepare.isPending || status === 'queued' || status === 'running';
  const retry = status === 'failed' || status === 'cancelled';
  if (!enabled || !event.content?.trim()) return null;
  const reason = previousPreparation?.statusReason ?? prepare.data?.statusReason;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
      <Tip label={destination.reason ?? 'Ask this chat for a handoff: where to try it, screenshots and how to check it'}><Button
        disabled={active || !destination.available}
        onClick={() => prepare.mutate({ requestId: retry ? resultRequestKey('retry-preparation', { sourceEventId: event.id, previousMessageId: prepare.data?.messageId ?? previousPreparation?.event.id }) : `prepare-answer:${event.id}`, sourceChatSessionId: sessionId, sourceEventId: event.id })}
        variant="ghost"
        size="xs"
        className="inline-flex items-center gap-1"
      >
        {active ? <Loader2 className="animate-spin" /> : <ClipboardCheck size={12} />}{retry ? 'Retry handoff' : active ? 'Preparing handoff' : 'Prepare handoff'}
      </Button></Tip>
      {retry && reason && <span className="text-muted-foreground">{reason.replaceAll('_', ' ')}</span>}
    </div>
  );
}
