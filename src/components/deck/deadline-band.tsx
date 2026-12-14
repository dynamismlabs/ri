'use client';

import { MetaItem } from '@/components/system/meta';
import { InlineAction } from '@/components/system/inline-action';

import { StatusBadge } from '@/components/system/status-badge';

import { TeamLabel } from '@/components/spaces/team-label';
import { useId, useState } from 'react';
import { CalendarClock, Ban, ChevronRight, Loader2, ListTree } from 'lucide-react';
import { useDeadlines } from '@/hooks/use-tasks';
import { useDashboard } from '@/contexts/dashboard-context';
import { formatLocalDate } from '@/lib/dates';
import type { DeadlineTask } from '@/db/types';
import { ChoiceRow } from '@/components/system/choice-row';

/**
 * Deadline band — the always-on trust floor above the deck.
 *
 * Renders every REAL hard deadline that is overdue or due soon, fetched
 * deterministically from `/api/tasks/deadlines` (no model call). It survives a
 * failed/absent Deck generation, an offline model, and a fresh day with no new
 * deck, so a genuine deadline is always findable on the normal attention
 * surface. Every overdue and due-today row is shown, with upcoming deadlines
 * collapsed until opened. The AI is still free to sequence and triage below.
 * Self-hides when there is nothing with a real deadline.
 */

export function DeadlineBand() {
  const { data: deadlines } = useDeadlines();
  const { openTask } = useDashboard();
  const [upcomingExpanded, setUpcomingExpanded] = useState(false);
  const upcomingId = useId();

  // Nothing to show (and nothing loading on first paint): render nothing.
  if (!deadlines || deadlines.length === 0) return null;

  // Already sorted earliest-deadline-first by the query, so overdue precedes
  // due-today precedes due-soon.
  const urgent = deadlines.filter((d) => d.daysUntil <= 0);
  const upcoming = deadlines.filter((d) => d.daysUntil > 0);
  const overdueCount = deadlines.filter((d) => d.overdue).length;

  return (
    <section className="px-4 pt-3">
      <div data-slot="deadline-head" className="mb-1.5 flex items-center gap-2 px-1">
        <CalendarClock size={12} className="text-amber-600 dark:text-amber-500" />
        <h3 className="text-[10px] font-bold text-amber-600 dark:text-amber-500">
          Deadlines
        </h3>
        <span className="text-[10px] text-muted-foreground">
          {overdueCount > 0 && (
            <span className="font-semibold text-red-600 dark:text-red-400">{overdueCount} late</span>
          )}
          {overdueCount > 0 && deadlines.length - overdueCount > 0 && ' · '}
          {deadlines.length - overdueCount > 0 && `${deadlines.length - overdueCount} upcoming`}
        </span>
        <div className="ml-1 h-px flex-1 bg-border" />
      </div>

      {urgent.length > 0 && (
        <ul className="space-y-1">
          {urgent.map((d) => (
            <DeadlineRow key={d.id} d={d} onOpen={openTask} />
          ))}
        </ul>
      )}
      {upcoming.length > 0 && (
        <div className="mt-1">
          <InlineAction
            purpose="caption"
            aria-expanded={upcomingExpanded}
            aria-controls={upcomingId}
            onClick={() => setUpcomingExpanded((expanded) => !expanded)}
            className="flex w-full items-center gap-1 text-left"
          >
            <ChevronRight size={12} aria-hidden className={upcomingExpanded ? 'rotate-90' : undefined} />
            Upcoming ({upcoming.length})
          </InlineAction>
          <ul id={upcomingId} hidden={!upcomingExpanded} className="mt-1 space-y-1">
            {upcoming.map((d) => (
              <DeadlineRow key={d.id} d={d} onOpen={openTask} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// ─── Row ──────────────────────────────────────────────────────────

/** Late, today or soon: the one fact the row's color says. */
function deadlineUrgency(d: DeadlineTask): 'late' | 'today' | 'soon' {
  return d.overdue ? 'late' : d.dueToday ? 'today' : 'soon';
}

export function DeadlineRow({ d, onOpen }: { d: DeadlineTask; onOpen: (id: string) => void }) {
  return (
    <ChoiceRow asChild surface="plain" density="compact">
    <li className="group flex items-center gap-2">
      <InlineAction  onClick={() => onOpen(d.id)} className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[13.5px] font-medium text-foreground">
          {d.title || 'Untitled'}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
          <DeadlinePill d={d} />
          <TeamLabel teamId={d.sourceTeamId} sourceArea={d.sourceArea} />
          {d.blocked && (
            <StatusBadge tone={"error"} className="inline-flex items-center gap-0.5">
              <Ban size={9} /> Blocked
            </StatusBadge>
          )}
          {d.status === 'in_progress' && (
            <StatusBadge tone={"status-progress"} className="inline-flex items-center gap-0.5">
              <Loader2 size={9} /> In progress
            </StatusBadge>
          )}
          {d.parentId && (
            <span className="inline-flex items-center gap-0.5 text-[9px] text-muted-foreground">
              <ListTree size={9} /> subtask
            </span>
          )}
        </span>
      </InlineAction>
    </li>
    </ChoiceRow>
  );
}

/** The honest late/today/soon pill. Shows relative distance plus the calendar
 * date so "late" always reads as late, never as a neutral date. */
function DeadlinePill({ d }: { d: DeadlineTask }) {
  const date = formatLocalDate(d.hardDeadline) ?? d.hardDeadline;
  let label: string;
  if (d.overdue) {
    const n = Math.abs(d.daysUntil);
    label = `${n} day${n === 1 ? '' : 's'} late`;
  } else if (d.dueToday) {
    label = 'Due today';
  } else {
    label = d.daysUntil === 1 ? 'Due tomorrow' : `Due in ${d.daysUntil} days`;
  }
  return (
    <MetaItem kind="deadline" urgency={deadlineUrgency(d)} className="inline-flex items-center gap-1">
      {label}
      <span>· {date}</span>
    </MetaItem>
  );
}
