'use client';
/**
 * The line a provider's usage limit leaves in the transcript
 * (docs/send-later.md). On the chat's current limit it carries the controls:
 *
 * - "Continue when it resets", a checkbox, on by default: Ri's Continue is a
 *   scheduled message in the queue strip, and the box shows whether it's
 *   there. Unchecking takes it away and becomes the default for next time.
 * - When the provider didn't say when it resets: Pick a time.
 * - Once the reset has passed with nothing waiting: Continue, now.
 * - When the wait is long and another engine is signed in: Switch to it, in
 *   a new chat in the same folder.
 *
 * Earlier limits in the transcript are the plain line.
 */
import { createContext, useContext, useId, useState } from 'react';
import { ArrowRightLeft, Gauge, Loader2 } from 'lucide-react';
import { Button } from '@/components/system/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/system/popover';
import { StatusBadge } from '@/components/system/status-badge';
import { Checkbox } from '@/components/ui/checkbox';
import { SendLaterPicker } from '@/components/chat-ui/queue/send-later-picker';
import { engineName, whenAt } from '@/components/chat-ui/queue/send-later-time';
import { useSession } from '@/hooks/use-execution';
import { useChatCapabilities } from '@/components/chat-ui/chat-capabilities';
import { useHarnessConnections } from '@/hooks/use-harness-connection';
import { useContinueAfterLimit, useMessageQueue, useSetLimitAutoContinue, type ChatLimit } from '@/hooks/use-message-queue';
import { useStillBefore } from '@/hooks/use-still-before';
import { useTouchFirst } from '@/hooks/use-touch-first';
import type { ChatEventDTO } from '@/lib/api/dto/chat-event';
import type { HarnessId } from '@/lib/harness/registry';

/**
 * Starts a new chat on another engine in this chat's folder, its box
 * prefilled. Given by the chat's column. Without it the line offers no switch.
 */
export const LimitSwitchContext = createContext<((harness: HarnessId, draft: string) => void) | null>(null);

/** A wait at least this long offers switching engine. */
const LONG_WAIT_MS = 2 * 60 * 60_000;

/** Engines worth offering instead, in order. */
const SWITCH_ORDER: readonly HarnessId[] = ['claude', 'codex', 'antigravity', 'cursor', 'opencode'];

/** "Claude's 5-hour limit stopped this turn." */
export function limitHeadline(limit: Pick<ChatLimit, 'harness' | 'limit'>): string {
  return `${engineName(limit.harness)}'s ${limit.limit ?? 'usage limit'} stopped this turn.`;
}

/** What the person is told about the reset. */
export function resetSentence(limit: Pick<ChatLimit, 'harness' | 'resetAt'>, resetAhead: boolean, now = new Date()): string {
  if (!limit.resetAt) return `${engineName(limit.harness)} didn't say when it resets.`;
  return resetAhead ? `It resets ${whenAt(limit.resetAt, now)}.` : `It reset ${whenAt(limit.resetAt, now)}.`;
}

export function LimitLine({ event }: { event: Pick<ChatEventDTO, 'id' | 'sessionId' | 'content'> }) {
  const capabilities = useChatCapabilities();
  const { data } = useMessageQueue(event.sessionId, capabilities.messageQueue !== false);
  const limit = data?.limit?.eventId === event.id ? data.limit : null;
  if (!limit) {
    return (
      <div className="flex">
        <StatusBadge tone="warning">{event.content ?? 'Usage limit reached'}</StatusBadge>
      </div>
    );
  }
  return <CurrentLimitLine sessionId={event.sessionId} limit={limit} waiting={(data?.messages ?? []).filter((message) => message.waitsForLimit)} />;
}

function CurrentLimitLine({ sessionId, limit, waiting }: {
  sessionId: string;
  limit: ChatLimit;
  waiting: { id: string; sendAt: string | null; automatic: boolean }[];
}) {
  const setAutoContinue = useSetLimitAutoContinue(sessionId);
  const continueNow = useContinueAfterLimit(sessionId);
  const switchEngine = useContext(LimitSwitchContext);
  const { data: chat } = useSession(sessionId);
  const touch = useTouchFirst();
  const checkboxId = useId();
  const [picking, setPicking] = useState(false);
  const resetAhead = useStillBefore(limit.resetAt);
  const longWait = useStillBefore(limit.resetAt ? new Date(Date.parse(limit.resetAt) - LONG_WAIT_MS).toISOString() : null);
  const next = waiting[0];
  const nextAhead = useStillBefore(next?.sendAt);
  const continuing = waiting.length > 0;
  // Offer another engine while the wait is long, or of unknown length.
  const offerSwitch = !!switchEngine && (limit.resetAt ? longWait : !continuing);
  const candidates = SWITCH_ORDER.filter((harness) => harness !== limit.harness);
  const connections = useHarnessConnections(candidates, offerSwitch);
  const other = connections.find(({ connection }) => connection.connected && !connection.metered)?.harness ?? null;
  const busy = setAutoContinue.isPending || continueNow.isPending;

  const picker = (
    <Popover open={picking} onOpenChange={setPicking}>
      <PopoverTrigger asChild>
        <Button type="button" variant="secondary" size="xs" disabled={busy}>Pick a time</Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" padding="xs" className="w-72">
        <SendLaterPicker
          title="Continue at"
          touch={touch}
          autoFocus={!touch}
          onPick={(at) => {
            setPicking(false);
            setAutoContinue.mutate({ on: true, at: at.toISOString() });
          }}
        />
      </PopoverContent>
    </Popover>
  );

  let control;
  if (limit.resetAt && (resetAhead || (continuing && nextAhead))) {
    // A known reset ahead: the checkbox says whether the Continue waits for it.
    const label = continuing && next?.sendAt && limit.resumeAt && next.sendAt !== limit.resumeAt
      ? `Continue ${whenAt(next.sendAt)}`
      : 'Continue when it resets';
    control = (
      <label htmlFor={checkboxId} className="flex cursor-pointer items-center gap-2 text-[12.5px] text-foreground">
        <Checkbox
          id={checkboxId}
          checked={continuing}
          disabled={busy}
          onCheckedChange={(checked) => setAutoContinue.mutate({ on: checked === true })}
        />
        {label}
      </label>
    );
  } else if (!limit.resetAt && !continuing) {
    control = picker;
  } else if (!limit.resetAt && continuing && next?.sendAt) {
    control = (
      <label htmlFor={checkboxId} className="flex cursor-pointer items-center gap-2 text-[12.5px] text-foreground">
        <Checkbox id={checkboxId} checked disabled={busy} onCheckedChange={() => setAutoContinue.mutate({ on: false })} />
        Continue {whenAt(next.sendAt)}
      </label>
    );
  } else if (!continuing) {
    // The reset has passed and nothing is waiting: carry on now.
    control = (
      <Button type="button" variant="secondary" size="xs" disabled={busy} onClick={() => continueNow.mutate()}>
        {continueNow.isPending && <Loader2 className="size-3 animate-spin" />}
        Continue
      </Button>
    );
  } else {
    // Its time came: the queue sends it as soon as the chat is free.
    control = <span className="text-[12px] text-muted-foreground">Continuing now</span>;
  }

  return (
    <div data-slot="limit-line" role="status" className="flex flex-col gap-2 rounded-xl border border-border bg-card px-3 py-2.5">
      <p className="flex items-start gap-2 text-[12.5px] leading-5 text-foreground">
        <Gauge size={14} aria-hidden className="mt-0.5 shrink-0 text-(--attention)" />
        <span>{limitHeadline(limit)} {resetSentence(limit, resetAhead)}</span>
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pl-6">
        {control}
        {offerSwitch && other && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => switchEngine?.(other, switchDraft(limit, sessionId, chat?.label ?? null))}
          >
            <ArrowRightLeft className="size-3" aria-hidden />
            Switch to {engineName(other)}
          </Button>
        )}
      </div>
      {!limit.retrying && !continuing && limit.resetAt && resetAhead && (
        <p className="pl-6 text-[11.5px] text-muted-foreground">
          Ri stopped retrying after {limit.stops} limits in a row.
        </p>
      )}
      {continuing && next?.sendAt && !next.automatic && nextAhead && (
        <p className="pl-6 text-[11.5px] text-muted-foreground">
          Your message goes {whenAt(next.sendAt)}, in place of the Continue.
        </p>
      )}
    </div>
  );
}

/**
 * The new chat's first message, for the person to send or change. It names
 * the stopped chat by its address, so the agent can read it with its chat
 * tools before carrying on.
 */
export function switchDraft(limit: Pick<ChatLimit, 'harness' | 'limit'>, sessionId: string, label: string | null): string {
  const name = label?.trim() ? `"${label.trim()}" (session:${sessionId})` : `session:${sessionId}`;
  return `Continue the work from the chat ${name}, which ${engineName(limit.harness)}'s ${limit.limit ?? 'usage limit'} stopped. Read its recent messages first.`;
}
