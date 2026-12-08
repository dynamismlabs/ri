"use client";

/**
 * Now, on an hour grid, in the calendar's red (`--calendar-now`): a line with
 * a dot across today's column, a faint line across the rest of the week, and
 * the time in the gutter. All positioned as a fraction of the track.
 */

/** The marker across today's column. */
export function NowLine({ topPct }: { topPct: number }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 z-20" style={{ top: `${topPct}%` }}>
      <div className="relative -mt-px h-0.5 bg-[var(--calendar-now)]">
        <div className="absolute -top-[3px] -left-1 size-2 rounded-full bg-[var(--calendar-now)]" />
      </div>
    </div>
  );
}

/** The same minute across the other days, faint, so the eye can carry it sideways. */
export function NowAcross({ topPct, className }: { topPct: number; className?: string }) {
  return (
    <div
      aria-hidden
      className={className}
      style={{ top: `${topPct}%`, height: 1, backgroundColor: 'color-mix(in oklab, var(--calendar-now) 35%, transparent)' }}
    />
  );
}

/** The time itself, in the gutter where the hour labels are. */
export function NowTime({ topPct, minute }: { topPct: number; minute: number }) {
  return (
    <span
      className="pointer-events-none absolute right-1 z-20 -translate-y-1/2 rounded-[4px] bg-[var(--calendar-now)] px-1 text-[10px] leading-4 font-semibold tabular-nums text-white"
      style={{ top: `${topPct}%` }}
    >
      {nowClock(minute)}
    </span>
  );
}

/** "8:51": the hour labels beside it already say AM or PM. */
export function nowClock(minute: number): string {
  const h24 = Math.floor(minute / 60) % 24;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(minute % 60).padStart(2, '0')}`;
}

/** Hour labels this close to now hide under its time. */
export const NOW_LABEL_CLEARANCE_MINUTES = 15;
