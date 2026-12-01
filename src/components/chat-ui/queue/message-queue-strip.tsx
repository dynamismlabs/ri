'use client';
/**
 * Up next: everything a chat will receive, as a panel on top of the message
 * box (docs/message-queue.md, docs/send-later.md). Messages queued behind
 * the turn, messages waiting for a time (Send later, the usage limit's
 * Continue), a repeating check-in and a schedule's one-time check-in, in the
 * order they go. Each has its controls in place.
 *
 * One rule folds it: the next two show, and the rest wait under "N more
 * later". Opened, it can also show History: what already arrived this way.
 * The home owns all of it, so the panel only shows it and asks for changes.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { AlarmClock, ArrowUp, ChevronDown, ClockArrowUp, Gauge, ListEnd, Loader2, Pause, Pencil, Play, Repeat, Trash2 } from 'lucide-react';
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
import { clockTime, whenAt, whenSentence, whenShort } from './send-later-time';
import { describeRepeat, type RepeatChoice } from './send-later-repeat';

export interface QueueStripMessage {
  id: string;
  content: string;
  attachments: Attachment[];
  /** When the home sends it. Absent or null for a message queued behind the turn. */
  sendAt?: string | null;
  /** It waits out a usage limit, so it goes before the rest. */
  waitsForLimit?: boolean;
}

/** A schedule that sends into this chat: a repeating check-in, or a one-time check-in. */
export interface UpNextSchedule {
  id: string;
  /** What it sends. */
  prompt: string;
  kind: 'at' | 'every' | 'cron';
  intervalSeconds: number | null;
  cronExpression: string | null;
  timezone: string | null;
  /** When it goes next. Null once a one-time check-in has gone. */
  nextRunAt: string | null;
  enabled: boolean;
}

/** Something that already arrived in this chat by time, for History. */
export interface UpNextHistoryItem {
  eventId: string;
  text: string;
  how: 'later' | 'limit' | 'schedule';
  at: string;
}

/** How many show before the rest fold under "N more later". */
export const UP_NEXT_SHOWN = 2;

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

/**
 * A time beside a row's buttons on a wide strip, or under its text on a
 * narrow one. With a picker, it opens it.
 */
function TimeButton({ label, ariaLabel, size, picker, inline }: {
  label: string;
  ariaLabel: string;
  size: 'xs' | 'touch';
  /** The picker that changes it, given the way to close itself. */
  picker?: (close: () => void) => ReactNode;
  inline: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = inline ? (
    <Button type="button" variant="secondary" size={size} disabled={!picker} aria-label={ariaLabel} className="hidden gap-1 tabular-nums @md/queue:inline-flex">
      {label}{picker && <ChevronDown className="size-3" aria-hidden />}
    </Button>
  ) : (
    <InlineAction type="button" purpose="caption" dimmed disabled={!picker} aria-label={ariaLabel} className="flex items-center gap-0.5 self-start tabular-nums @md/queue:hidden">
      {label}{picker && <ChevronDown className="size-3" aria-hidden />}
    </InlineAction>
  );
  if (!picker) return trigger;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent side="top" align="end" padding="xs" className="w-72">{picker(() => setOpen(false))}</PopoverContent>
    </Popover>
  );
}

type Item =
  | { kind: 'message'; key: string; at: string | null; message: QueueStripMessage }
  | { kind: 'schedule'; key: string; at: string | null; schedule: UpNextSchedule };

/** Everything in the order it goes: what waits out a limit and what's queued behind the turn, then by time, then what's paused. */
export function upNextItems(messages: readonly QueueStripMessage[], schedules: readonly UpNextSchedule[]): Item[] {
  const first: Item[] = [];
  const timed: Item[] = [];
  for (const message of messages) {
    const item: Item = { kind: 'message', key: `m:${message.id}`, at: message.sendAt ?? null, message };
    if (!message.sendAt || message.waitsForLimit) first.push(item);
    else timed.push(item);
  }
  const paused: Item[] = [];
  for (const schedule of schedules) {
    const item: Item = { kind: 'schedule', key: `s:${schedule.id}`, at: schedule.enabled ? schedule.nextRunAt : null, schedule };
    if (schedule.enabled && schedule.nextRunAt) timed.push(item);
    else if (!schedule.enabled && schedule.kind !== 'at') paused.push(item);
  }
  timed.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
  return [...first, ...timed, ...paused];
}

function isRepeat(schedule: UpNextSchedule): boolean {
  return schedule.kind === 'every' || schedule.kind === 'cron';
}

/** The fold's words: how many, and when the next of them goes. */
export function foldLabel(rest: readonly Item[]): string {
  const next = rest[0];
  const count = `${rest.length} more later`;
  if (!next) return count;
  if (next.kind === 'message' && !next.at) return `${count} · next after this turn`;
  if (!next.at) return count;
  const repeat = next.kind === 'schedule' && isRepeat(next.schedule) ? `, ${describeRepeat(next.schedule).toLowerCase()}` : '';
  return `${count} · next ${whenAt(next.at)}${repeat}`;
}

const HISTORY_ICONS = { later: ClockArrowUp, limit: Gauge, schedule: Repeat } as const;
const HISTORY_WORDS = { later: 'Sent', limit: 'After the limit,', schedule: 'From a schedule,' } as const;

export function MessageQueueStrip({
  messages,
  schedules = [],
  history = [],
  working,
  sendNowStopsTurn,
  busyId,
  onSendNow,
  onEdit,
  onDelete,
  onReschedule,
  onPauseSchedule,
  onRepeatSchedule,
  onEditSchedule,
  onDeleteSchedule,
  onShowHistory,
  onMoveCheckIn,
  limit,
}: {
  messages: readonly QueueStripMessage[];
  /** Schedules that send into this chat. */
  schedules?: readonly UpNextSchedule[];
  /** What already arrived by time, newest first. */
  history?: readonly UpNextHistoryItem[];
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
  onPauseSchedule?: (schedule: UpNextSchedule, paused: boolean) => void;
  /** Change how often a repeating check-in goes. */
  onRepeatSchedule?: (schedule: UpNextSchedule, repeat: RepeatChoice) => void;
  /** Everything else about a schedule, in the Schedules window. */
  onEditSchedule?: (schedule: UpNextSchedule) => void;
  onDeleteSchedule?: (schedule: UpNextSchedule) => void;
  /** Bring a History item's message into view. */
  onShowHistory?: (eventId: string) => void;
  /** Move a one-time check-in to another time. */
  onMoveCheckIn?: (schedule: UpNextSchedule, at: Date) => void;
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
  const touch = useTouchFirst();
  const size = touch ? 'touch' : 'xs';
  const [open, setOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const items = upNextItems(messages, schedules);
  if (items.length === 0) return null;
  const folds = items.length > UP_NEXT_SHOWN;
  const shown = folds && !open ? items.slice(0, UP_NEXT_SHOWN) : items;
  // The pure queue looks as it always did. Anything timed, or anything in
  // History, gives the panel its heading.
  const titled = folds || history.length > 0 || items.some((item) => item.at || item.kind === 'schedule');
  const viewingHistory = showHistory && history.length > 0;

  const messageRow = (message: QueueStripMessage) => {
    const preview = queuedMessagePreview(message.content, message.attachments) || 'Message';
    const busy = busyId === message.id;
    const sendAt = message.sendAt ?? null;
    const timeButton = (inline: boolean) => sendAt && (
      <TimeButton
        inline={inline}
        size={size}
        label={whenShort(sendAt)}
        ariaLabel={`Sends ${whenSentence(sendAt)}. Change when it sends`}
        picker={onReschedule ? (close) => (
          <SendLaterPicker title="Change when it sends" limit={limit} touch={touch} autoFocus={!touch}
            onPick={(at) => { close(); onReschedule(message, at); }} />
        ) : undefined}
      />
    );
    return (
      <li key={message.id} className="ri-message-queue-row" data-busy={busy || undefined} data-scheduled={sendAt ? '' : undefined}>
        {sendAt ? <ClockArrowUp aria-hidden className="size-3.5 shrink-0 text-(--t3)" /> : <ListEnd aria-hidden className="size-3.5 shrink-0 text-(--t3)" />}
        <span className="flex min-w-0 flex-1 flex-col">
          <Tip label={preview} onlyWhenTextHidden>
            <span className="min-w-0 truncate">{preview}</span>
          </Tip>
          {timeButton(false)}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {timeButton(true)}
          <Tip label={sendNowHint(working, sendNowStopsTurn, sendAt)}>
            <Button type="button" variant="ghost" size={size} disabled={busy} onClick={() => onSendNow(message)} aria-label="Send now" className="gap-1">
              {busy ? <Loader2 className="size-3 animate-spin" /> : <ArrowUp className="size-3" />}
              {/* A narrow strip (a phone, a slim panel) keeps its room for the message. */}
              <span className="hidden @md/queue:inline">Send now</span>
            </Button>
          </Tip>
          <IconButton type="button" size={size} label="Edit queued message" tooltip="Edit in the message box" disabled={busy} onClick={() => onEdit(message)}>
            <Pencil className="size-3" />
          </IconButton>
          <IconButton type="button" size={size} label="Delete queued message" tooltip="Remove from the queue" disabled={busy} onClick={() => onDelete(message)}>
            <Trash2 className="size-3" />
          </IconButton>
        </span>
      </li>
    );
  };

  const scheduleRow = (schedule: UpNextSchedule) => {
    const repeat = isRepeat(schedule);
    const preview = queuedMessagePreview(schedule.prompt) || 'Check-in';
    const when = !schedule.enabled ? 'Paused'
      : repeat ? `${describeRepeat(schedule)}${schedule.nextRunAt ? `, next ${clockTime(schedule.nextRunAt)}` : ''}`
      : schedule.nextRunAt ? whenShort(schedule.nextRunAt) : '';
    const timeButton = (inline: boolean) => when && (
      <TimeButton
        inline={inline}
        size={size}
        label={when}
        ariaLabel={repeat ? `${describeRepeat(schedule)}. Change how often it goes` : `Goes ${schedule.nextRunAt ? whenSentence(schedule.nextRunAt) : ''}. Change when it goes`}
        picker={repeat ? (onRepeatSchedule ? (close) => (
          <SendLaterPicker title="Change how often" touch={touch} autoFocus={false}
            onRepeat={(next) => { close(); onRepeatSchedule(schedule, next); }} />
        ) : undefined) : onMoveCheckIn ? (close) => (
          <SendLaterPicker title="Change when it goes" touch={touch} autoFocus={!touch}
            onPick={(at) => { close(); onMoveCheckIn(schedule, at); }} />
        ) : undefined}
      />
    );
    return (
      <li key={schedule.id} className="ri-message-queue-row" data-schedule={repeat ? 'repeat' : 'once'}>
        {repeat ? <Repeat aria-hidden className="size-3.5 shrink-0 text-(--t3)" /> : <AlarmClock aria-hidden className="size-3.5 shrink-0 text-(--t3)" />}
        <span className="flex min-w-0 flex-1 flex-col">
          <Tip label={preview} onlyWhenTextHidden>
            <span className="min-w-0 truncate">{preview}</span>
          </Tip>
          {!repeat && <span className="text-[11px] text-(--t3)">A scheduled check-in</span>}
          {timeButton(false)}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {timeButton(true)}
          {repeat && onPauseSchedule && (
            <Button type="button" variant="ghost" size={size} onClick={() => onPauseSchedule(schedule, schedule.enabled)} aria-label={schedule.enabled ? 'Pause' : 'Resume'} className="gap-1">
              {schedule.enabled ? <Pause className="size-3" /> : <Play className="size-3" />}
              <span className="hidden @md/queue:inline">{schedule.enabled ? 'Pause' : 'Resume'}</span>
            </Button>
          )}
          {onEditSchedule && (
            <IconButton type="button" size={size} label="Edit schedule" tooltip="Edit in Schedules" onClick={() => onEditSchedule(schedule)}>
              <Pencil className="size-3" />
            </IconButton>
          )}
          {onDeleteSchedule && (
            <IconButton type="button" size={size} label={repeat ? 'Delete schedule' : 'Cancel check-in'} tooltip={repeat ? 'Stop repeating' : 'Cancel this check-in'} onClick={() => onDeleteSchedule(schedule)}>
              <Trash2 className="size-3" />
            </IconButton>
          )}
        </span>
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-3xl px-5">
      <section aria-label="Up next" data-slot="message-queue" className="ri-message-queue @container/queue mx-3">
        {titled && (
          <div className="flex items-center justify-between gap-2 px-3 pt-1.5">
            <span className="text-[11px] font-semibold text-(--t3)">{viewingHistory ? 'History' : 'Up next'}</span>
            <span className="flex items-center gap-1">
              {history.length > 0 && (
                <Button type="button" variant="ghost" size="xs" aria-pressed={viewingHistory} onClick={() => { setShowHistory(!viewingHistory); setOpen(true); }}>
                  {viewingHistory ? 'Up next' : 'History'}
                </Button>
              )}
              {folds && open && !viewingHistory && (
                <Button type="button" variant="ghost" size="xs" onClick={() => setOpen(false)}>Fold</Button>
              )}
            </span>
          </div>
        )}
        {paused && !viewingHistory && (
          <p role="status" className="ri-message-queue-note">
            Paused. Send one now, and the rest follow.
          </p>
        )}
        {viewingHistory ? (
          <ol className="ri-message-queue-list">
            {history.map((item) => {
              const Icon = HISTORY_ICONS[item.how];
              return (
                <li key={item.eventId} className="ri-message-queue-row">
                  <Icon aria-hidden className="size-3.5 shrink-0 text-(--t4)" />
                  <Tip label={item.text} onlyWhenTextHidden>
                    <span className="min-w-0 flex-1 truncate">{item.text}</span>
                  </Tip>
                  <span className="shrink-0 text-[11.5px] text-(--t3) tabular-nums">{HISTORY_WORDS[item.how]} {whenShort(item.at)}</span>
                  {onShowHistory && (
                    <Button type="button" variant="ghost" size={size} onClick={() => onShowHistory(item.eventId)}>Show</Button>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <ol className="ri-message-queue-list">
            {shown.map((item) => item.kind === 'message' ? messageRow(item.message) : scheduleRow(item.schedule))}
          </ol>
        )}
        {folds && !open && !viewingHistory && (
          <div className="ri-message-queue-fold">
            <InlineAction type="button" purpose="caption" dimmed className="flex w-full items-center gap-1.5 text-left" onClick={() => setOpen(true)}>
              <ChevronDown className="size-3" aria-hidden />
              {foldLabel(items.slice(UP_NEXT_SHOWN))}
            </InlineAction>
          </div>
        )}
      </section>
    </div>
  );
}
