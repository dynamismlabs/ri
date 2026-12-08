"use client";

import { Button } from '@/components/system/button';
/**
 * All-day events pinned above the hour axis: birthdays, OOO, multi-day spans.
 * They never join the busy math (a birthday must not zero out the day) but
 * they absolutely belong in view. Collapses past three chips.
 */

import { useState } from 'react';
import type { CalendarEvent } from '@/lib/calendar/types';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/system/popover';
import { eventColorStyle } from './event-color';
import { EventPopoverContent } from './event-popover';

const VISIBLE = 3;

export function AllDayRow({ events }: { events: CalendarEvent[] }) {
  const [expanded, setExpanded] = useState(false);
  if (events.length === 0) return null;

  const visible = expanded ? events : events.slice(0, VISIBLE);
  const hidden = events.length - VISIBLE;

  return (
    <div className="flex flex-wrap items-center gap-1 px-3 py-1.5 border-b border-border/50">
      {visible.map((e) => (
        <Popover key={e.id}>
          <PopoverTrigger asChild>
            <button
              data-slot="calendar-event"
              data-counted={e.countsAsBusy ? undefined : 'false'}
              type="button"
              className="flex h-5 max-w-[200px] min-w-0 items-center px-1.5 text-left text-[11px] font-medium transition-colors"
              style={eventColorStyle(e.color)}
            >
              <span className="truncate">{e.title}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent padding="none" side="bottom" align="start" className="w-auto">
            <EventPopoverContent event={e} />
          </PopoverContent>
        </Popover>
      ))}
      {!expanded && hidden > 0 && (
        <Button
          type="button"
          onClick={() => setExpanded(true)}
          variant="ghost"
          size="sm"
        >
          +{hidden} more
        </Button>
      )}
    </div>
  );
}
