'use client';

import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { useDeadlines } from '@/hooks/use-tasks';
import { useDashboard } from '@/contexts/dashboard-context';
import { DeadlineRow } from '@/components/deck/deadline-band';
import { ChipButton } from '@/components/system/chip-button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/system/popover';
import { cn } from '@/lib/utils';
import type { DeadlineTask } from '@/db/types';

/** A real deadline must be noticeable even when the deck is closed. */
export function DeadlinesPill({ variant = 'hud' }: { variant?: 'hud' | 'phone' }) {
  // Share the deck's live query and invalidation, including the midnight poll.
  const { data: deadlines } = useDeadlines();
  const urgent = deadlines?.filter((deadline) => deadline.daysUntil <= 0) ?? [];
  return urgent.length > 0 ? <UrgentDeadlinesPill deadlines={urgent} variant={variant} /> : null;
}

function UrgentDeadlinesPill({ deadlines, variant }: { deadlines: DeadlineTask[]; variant: 'hud' | 'phone' }) {
  const { openTask } = useDashboard();
  const [open, setOpen] = useState(false);
  const overdue = deadlines.filter((deadline) => deadline.overdue).length;
  const dueToday = deadlines.length - overdue;

  const summary = [overdue > 0 && `${overdue} overdue`, dueToday > 0 && `${dueToday} due today`].filter(Boolean).join(' · ');

  return (
    <div className={variant === 'phone' ? 'shrink-0 px-3 pb-2' : 'shrink-0'}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <ChipButton
            type="button"
            aria-label={`Deadlines: ${summary}`}
            size={variant === 'phone' ? 'touch' : 'compact'}
            tone="status"
            status={overdue > 0 ? 'danger' : 'warning'}
            className={cn('whitespace-nowrap', variant === 'phone' && 'w-full justify-start')}
          >
            <CalendarClock size={12} />
            <span>{summary}</span>
          </ChipButton>
        </PopoverTrigger>
        <PopoverContent padding="sm" align="start" className="w-80 max-w-[calc(100vw-1.5rem)]" aria-label="Due and overdue tasks">
          <h2 className="px-1 pb-2 text-xs font-medium">Due and overdue</h2>
          <ul className="max-h-[min(28rem,60dvh)] space-y-1 overflow-y-auto">
            {deadlines.map((deadline) => (
              <DeadlineRow key={deadline.id} d={deadline} onOpen={(id) => {
                setOpen(false);
                // Restore the popover's focus before the task captures its opener.
                requestAnimationFrame(() => openTask(id));
              }} />
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  );
}
