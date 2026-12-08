"use client";

/**
 * The calendar's items, drawn the same everywhere (calendar-event.css): a
 * meeting on an hour grid, an all-day chip and a deadline chip. Each is a
 * tint of its color with a fine outline and a bar down the left edge.
 */

import { Flag } from 'lucide-react';
import { cn } from '@/lib/utils';
import { eventTitleLines, windowPct, type MinuteWindow, type PlacedEvent } from '@/lib/calendar/layout';
import { formatClock, formatTimeRange } from '@/lib/calendar/dates';
import type { CalendarEvent } from '@/lib/calendar/types';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/system/popover';
import { Tip } from '@/components/ui/tip';
import { eventColorStyle } from './event-color';
import { EventPopoverContent } from './event-popover';

/** How far a meeting drawn over another sits in from its left edge: enough to show the bar and a little of the card beneath. */
const NEST_INDENT_PX = 10;

/**
 * A meeting on an hour grid (week and Day). Its title sits at the top edge,
 * where it starts, and wraps over as many lines as its height holds, with
 * its time below. Too short for that, the start time follows the title on
 * one line. Overlapping meetings share the width (`column`, `columns`), and a
 * meeting spreads over the columns free for its whole time (`span`). One that
 * starts below another's words is drawn over it a step in (`depth`), with a
 * ring in the pane's color so the two edges stay apart. A small gap keeps
 * neighbors and back-to-back meetings apart.
 */
export function EventCard({
  placed,
  bounds,
  hourRem,
  side = 'right',
}: {
  placed: PlacedEvent;
  bounds: MinuteWindow;
  /** The grid's `--hour-h`, in rem: how tall an hour is, so the title knows its lines. */
  hourRem: number;
  side?: 'left' | 'right';
}) {
  const { event, column, columns, span, depth } = placed;
  const indent = depth * NEST_INDENT_PX;
  const { topPct, heightPct } = windowPct(placed, bounds);
  // Covered lower down, its words keep to the part above the card on top.
  const shown = (placed.coveredFrom ?? placed.endMinute) - placed.startMinute;
  const lines = eventTitleLines(shown, hourRem, { covered: placed.coveredFrom !== null });
  const declined = event.rsvp === 'declined';
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          data-slot="calendar-event"
          data-counted={event.countsAsBusy ? undefined : 'false'}
          data-placed=""
          type="button"
          className={cn(
            'absolute z-10 flex min-h-4 flex-col overflow-hidden px-1.5 text-left transition-colors',
            // One line fits even a 15-minute meeting; two get room to breathe.
            lines === 0 ? 'pt-px' : 'py-[3px]',
          )}
          style={{
            top: `${topPct}%`,
            height: `calc(${heightPct}% - 2px)`,
            left: `calc(${(column / columns) * 100}% + ${indent}px)`,
            width: `calc(${(span / columns) * 100}% - ${indent + 3}px)`,
            ...eventColorStyle(event.color),
          }}
        >
          {lines === 0 ? (
            <span className="truncate text-[11px] leading-[13px]">
              <span className={cn('font-medium', declined && 'line-through')}>{event.title}</span>{' '}
              <span className="tabular-nums opacity-75">{formatClock(event.start)}</span>
            </span>
          ) : (
            <>
              <span
                className={cn('text-[12px] font-medium leading-[15px]', declined && 'line-through')}
                style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden' }}
              >
                {event.title}
              </span>
              <span className="truncate text-[11px] leading-[14px] tabular-nums opacity-75">
                {formatTimeRange(event.start, event.end)}
              </span>
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent padding="none" side={side} align="start" className="w-auto">
        <EventPopoverContent event={event} />
      </PopoverContent>
    </Popover>
  );
}

/** An all-day event as a chip in a day's header, its calendar on hover. */
export function AllDayChip({ event }: { event: CalendarEvent }) {
  return (
    <Tip label={event.calendar ? `${event.title} (${event.calendar.name})` : event.title}>
      <span
        data-slot="calendar-event"
        data-counted={event.countsAsBusy ? undefined : 'false'}
        className="flex h-5 min-w-0 shrink-0 items-center px-1.5 text-[11px] font-medium"
        style={eventColorStyle(event.color)}
      >
        <span className="truncate">{event.title}</span>
      </span>
    </Tip>
  );
}

/** A task due that day, in the calendar items' shape. Opens the task. */
export function DeadlineChip({ title, onOpen, className }: { title: string; onOpen: () => void; className?: string }) {
  return (
    <Tip label={`Due: ${title}`}>
      <button
        data-slot="calendar-event"
        data-kind="deadline"
        type="button"
        onClick={onOpen}
        className={cn('flex h-5 min-w-0 shrink-0 items-center gap-1 px-1.5 text-left text-[11px] font-medium transition-colors', className)}
      >
        <Flag size={10} className="shrink-0" aria-hidden />
        <span className="truncate">{title}</span>
      </button>
    </Tip>
  );
}
