'use client';
/**
 * The messages waiting in a chat's queue (docs/message-queue.md), as a panel
 * on top of the message box. Each one can be sent now, taken back into the
 * message box to edit, or deleted. The home sends them in order once each
 * turn finishes, so the panel only shows them and asks for changes. A
 * message waiting for a time (Send later, or the Continue for a usage
 * limit's reset, docs/send-later.md) shows its time, which moves it.
 */
import { useEffect, useState } from 'react';
import { ArrowUp, ChevronDown, ClockArrowUp, ListEnd, Loader2, Pencil, Trash2 } from 'lucide-react';
import type { Attachment } from '@/db/types';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/system/icon-button';
import { Tip } from '@/components/ui/tip';
import { displaySkillReferences } from '@/lib/agent-skills/parse-invocation';
import { parseEntitySegments } from '@/lib/entity-refs/parse-markers';
import { messagePreview } from '@/lib/utils/message-preview';
import { useTouchFirst } from '@/hooks/use-touch-first';
import { InlineAction } from '@/components/system/inline-action';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/system/popover';
import type { HarnessId } from '@/lib/harness/registry';
import { SendLaterPicker } from './send-later-picker';
import { whenSentence, whenShort } from './send-later-time';

export interface QueueStripMessage {
  id: string;
  content: string;
  attachments: Attachment[];
  /** When the home sends it. Absent or null for a message queued behind the turn. */
  sendAt?: string | null;
}

/**
 * A queued message as one line: its files by name and its references by
 * kind, the way the message box showed them as chips.
 */
export function queuedMessagePreview(content: string, attachments: readonly Attachment[] = []): string {
  const names = new Map(attachments.map((attachment) => [attachment.fileName, attachment.originalName]));
  const flat = parseEntitySegments(displaySkillReferences(content)).map((segment) => {
    if (segment.kind === 'text') return segment.text;
    const { marker } = segment;
    if (marker.kind === 'file') return names.get(marker.fileName) || 'a file';
    if (marker.kind === 'remote') return `@${marker.recordKind}`;
    return `@${marker.kind}`;
  }).join('');
  return messagePreview(flat, 240) ?? '';
}

/** What Send now does, for its tooltip: where the message lands depends on the chat and its harness. */
export function sendNowHint(working: boolean, stopsTurn: boolean, sendAt?: string | null): string {
  if (sendAt) return `Sends it now instead of ${whenSentence(sendAt)}`;
  if (!working) return 'Sends it now. The rest follow once its turn finishes';
  return stopsTurn
    ? 'Stops the current turn and sends this one'
    : 'The agent reads it at its next step in this turn';
}

/**
 * Paused only once the chat has stayed idle a moment: between one turn
 * finishing and the home sending the next queued message, the chat is idle
 * for a few milliseconds, and the note shouldn't flash.
 */
export const PAUSED_AFTER_MS = 1500;

function usePaused(working: boolean): boolean {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    // Cleared at once when the chat works again, so the next idle moment starts the wait afresh.
    const timer = setTimeout(() => setPaused(!working), working ? 0 : PAUSED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [working]);
  return paused && !working;
}

/** A scheduled message's time: it opens the picker that moves it. */
function SendAtButton({ message, size, limit, onReschedule, inline }: {
  message: QueueStripMessage & { sendAt: string };
  size: 'xs' | 'touch';
  limit?: { harness: HarnessId; resumeAt: string | null; limit: string | null } | null;
  onReschedule?: (message: QueueStripMessage, at: Date) => void;
  /** Beside the buttons on a wide strip, or under the text on a narrow one. */
  inline: boolean;
}) {
  const [open, setOpen] = useState(false);
  const touch = size === 'touch';
  const label = whenShort(message.sendAt);
  const trigger = inline ? (
    <Button type="button" variant="secondary" size={size} disabled={!onReschedule} aria-label={`Sends ${whenSentence(message.sendAt)}. Change when it sends`} className="hidden gap-1 tabular-nums @md/queue:inline-flex">
      {label}<ChevronDown className="size-3" aria-hidden />
    </Button>
  ) : (
    <InlineAction type="button" purpose="caption" dimmed disabled={!onReschedule} aria-label={`Sends ${whenSentence(message.sendAt)}. Change when it sends`} className="flex items-center gap-0.5 self-start tabular-nums @md/queue:hidden">
      {label}<ChevronDown className="size-3" aria-hidden />
    </InlineAction>
  );
  if (!onReschedule) return trigger;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent side="top" align="end" padding="xs" className="w-72">
        <SendLaterPicker
          title="Change when it sends"
          limit={limit}
          touch={touch}
          autoFocus={!touch}
          onPick={(at) => {
            setOpen(false);
            onReschedule(message, at);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function MessageQueueStrip({
  messages,
  working,
  sendNowStopsTurn,
  busyId,
  onSendNow,
  onEdit,
  onDelete,
  onReschedule,
  limit,
}: {
  messages: readonly QueueStripMessage[];
  /** The chat is working now. Otherwise the queue is holding for the person. */
  working: boolean;
  /** The chat's harness can't take a message mid-turn, so Send now stops the turn first. */
  sendNowStopsTurn: boolean;
  /** A message whose change is on its way to the home. */
  busyId?: string | null;
  onSendNow: (message: QueueStripMessage) => void;
  onEdit: (message: QueueStripMessage) => void;
  onDelete: (message: QueueStripMessage) => void;
  /** Move a scheduled message to another time. */
  onReschedule?: (message: QueueStripMessage, at: Date) => void;
  /**
   * The usage limit the chat waits out, for the picker's "When Claude
   * resets". While it waits, the queue isn't paused: it waits for the reset.
   */
  limit?: { harness: HarnessId; resumeAt: string | null; limit: string | null } | null;
}) {
  const held = usePaused(working);
  // A held queue is worth saying only with a message that waits on it, and
  // not while a usage limit's line says what the chat waits for.
  const paused = held && !limit && messages.some((message) => !message.sendAt);
  // Room for a finger on a phone, as the composer's own buttons have.
  const size = useTouchFirst() ? 'touch' : 'xs';
  if (messages.length === 0) return null;
  return (
    <div className="mx-auto max-w-3xl px-5">
      <section aria-label="Queued messages" data-slot="message-queue" className="ri-message-queue @container/queue mx-3">
        {paused && (
          <p role="status" className="ri-message-queue-note">
            Paused. Send one now, and the rest follow.
          </p>
        )}
        <ol className="ri-message-queue-list">
          {messages.map((message) => {
            const preview = queuedMessagePreview(message.content, message.attachments) || 'Message';
            const busy = busyId === message.id;
            const scheduled = message.sendAt ? { ...message, sendAt: message.sendAt } : null;
            return (
              <li key={message.id} className="ri-message-queue-row" data-busy={busy || undefined} data-scheduled={scheduled ? '' : undefined}>
                {scheduled
                  ? <ClockArrowUp aria-hidden className="size-3.5 shrink-0 text-(--t3)" />
                  : <ListEnd aria-hidden className="size-3.5 shrink-0 text-(--t3)" />}
                <span className="flex min-w-0 flex-1 flex-col">
                  <Tip label={preview} onlyWhenTextHidden>
                    <span className="min-w-0 truncate">{preview}</span>
                  </Tip>
                  {scheduled && <SendAtButton message={scheduled} size={size} limit={limit} onReschedule={onReschedule} inline={false} />}
                </span>
                <span className="flex shrink-0 items-center gap-0.5">
                  {scheduled && <SendAtButton message={scheduled} size={size} limit={limit} onReschedule={onReschedule} inline />}
                  <Tip label={sendNowHint(working, sendNowStopsTurn, message.sendAt)}>
                    <Button
                      type="button"
                      variant="ghost"
                      size={size}
                      disabled={busy}
                      onClick={() => onSendNow(message)}
                      aria-label="Send now"
                      className="gap-1"
                    >
                      {busy ? <Loader2 className="size-3 animate-spin" /> : <ArrowUp className="size-3" />}
                      {/* A narrow strip (a phone, a slim panel) keeps its room for the message. */}
                      <span className="hidden @md/queue:inline">Send now</span>
                    </Button>
                  </Tip>
                  <IconButton
                    type="button"
                    size={size}
                    label="Edit queued message"
                    tooltip="Edit in the message box"
                    disabled={busy}
                    onClick={() => onEdit(message)}
                  >
                    <Pencil className="size-3" />
                  </IconButton>
                  <IconButton
                    type="button"
                    size={size}
                    label="Delete queued message"
                    tooltip="Remove from the queue"
                    disabled={busy}
                    onClick={() => onDelete(message)}
                  >
                    <Trash2 className="size-3" />
                  </IconButton>
                </span>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
