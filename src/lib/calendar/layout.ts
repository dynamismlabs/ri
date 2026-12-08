/**
 * Pure view math for the calendar surfaces (strip, day view, week view).
 * No React, no fetching — everything here is unit-testable geometry.
 */
import { minutesToLabel, parseHhMm } from '@/lib/deck/calendar';
import type { CalendarDay, CalendarEvent } from './types';

export const MAX_EVENT_COLUMNS = 3;

export interface MinuteWindow {
  startMinute: number;
  endMinute: number;
}

/**
 * Time renders as FRACTIONS of the visible range, never as pixel math: a
 * minute's position is a percentage of the track, and the track's height is
 * `calc(<hours> * var(--hour-h))` with the hour scale set once in rem by the
 * surface. JS stays in minutes; CSS owns every length.
 */
export function minutePct(minute: number, bounds: MinuteWindow): number {
  const span = bounds.endMinute - bounds.startMinute;
  if (span <= 0) return 0;
  return ((minute - bounds.startMinute) / span) * 100;
}

export function windowPct(
  window: MinuteWindow,
  bounds: MinuteWindow,
): { topPct: number; heightPct: number } {
  const span = bounds.endMinute - bounds.startMinute;
  if (span <= 0) return { topPct: 0, heightPct: 0 };
  return {
    topPct: minutePct(window.startMinute, bounds),
    heightPct: Math.max(0, ((window.endMinute - window.startMinute) / span) * 100),
  };
}

/** The whole-hour marks inside a bounds range (for gridlines and labels). */
export function hourMarks(bounds: MinuteWindow): number[] {
  const out: number[] = [];
  for (let m = bounds.startMinute; m <= bounds.endMinute; m += 60) out.push(m);
  return out;
}

/** CSS height expression for a time track: hours × the surface's hour scale. */
export function trackHeight(bounds: MinuteWindow): string {
  return `calc(${(bounds.endMinute - bounds.startMinute) / 60} * var(--hour-h))`;
}

/**
 * A timed event's minute window on a local date, clamped to [0, 1440].
 * Null when the event doesn't touch that day or has unparseable times.
 */
export function eventWindowOnDate(e: CalendarEvent, date: string): MinuteWindow | null {
  const dayStart = new Date(`${date}T00:00:00`);
  if (Number.isNaN(dayStart.getTime())) return null;
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const s = new Date(e.start.includes('T') ? e.start : `${e.start}T00:00:00`);
  const en = new Date(e.end.includes('T') ? e.end : `${e.end}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(en.getTime())) return null;
  if (en <= dayStart || s >= dayEnd) return null;

  const startMinute = Math.round(
    (Math.max(s.getTime(), dayStart.getTime()) - dayStart.getTime()) / 60000,
  );
  const endMinute = Math.round(
    (Math.min(en.getTime(), dayEnd.getTime()) - dayStart.getTime()) / 60000,
  );
  if (endMinute <= startMinute) return null;
  return { startMinute, endMinute };
}

// ─── Day view: overlap packing ──────────────────────────────────

export interface PlacedEvent {
  event: CalendarEvent;
  startMinute: number;
  endMinute: number;
  /** 0-based column within the overlap cluster. */
  column: number;
  /** Total rendered columns in the cluster (≤ MAX_EVENT_COLUMNS). */
  columns: number;
  /** Columns it fills from its own: 1, or more when the ones to its right are free for its whole time. */
  span: number;
  /** How many meetings in its column it's drawn over: each one indents it a step. */
  depth: number;
  /** The minute the first meeting drawn over it starts, or null: its words keep to the part above. */
  coveredFrom: number | null;
}

export interface OverflowGroup {
  startMinute: number;
  endMinute: number;
  events: CalendarEvent[];
}

export interface PackedDay {
  placed: PlacedEvent[];
  overflow: OverflowGroup[];
}

/** One item as `packWindows` places it. */
export interface PlacedWindow<T> {
  item: T;
  startMinute: number;
  endMinute: number;
  column: number;
  columns: number;
  span: number;
  depth: number;
  coveredFrom: number | null;
}

type Entry<T> = { item: T; window: MinuteWindow };

function overlaps(a: MinuteWindow, b: MinuteWindow): boolean {
  return a.startMinute < b.endMinute && b.startMinute < a.endMinute;
}

/**
 * Greedy interval packing: sort by start, place each item in the first
 * column free at its start. Clusters (connected overlap components) wider
 * than `maxColumns` collapse their extra items into one overflow group
 * (rendered as a "+N" chip in the last column). Generic over the item, so
 * any timed thing can pack the same way.
 *
 * Each item then spreads right across the columns nobody else uses during
 * its time (`span`), the way Google Calendar and Notion Calendar draw a
 * week. Without it a three-hour meeting stays a third wide for its whole
 * length because a fifteen-minute one once sat two columns over.
 *
 * `canNest(under, over)` lets a later item be drawn over an earlier one
 * instead of beside it (`under` never starts after `over`). Such an item
 * goes into the column of the latest-starting item it can be drawn over, a
 * `depth` deeper, so it sits inside the one it happens during. It covers
 * only that column's items, each a step in so their edge stays in view, and
 * spreads only into columns empty for its whole time. Without `canNest`,
 * overlapping items always sit side by side.
 */
export function packWindows<T>(
  entries: ReadonlyArray<Entry<T>>,
  maxColumns = MAX_EVENT_COLUMNS,
  canNest?: (under: Entry<T>, over: Entry<T>) => boolean,
): {
  placed: Array<PlacedWindow<T>>;
  overflow: Array<{ startMinute: number; endMinute: number; items: T[] }>;
} {
  const windows = [...entries].sort(
    (a, b) => a.window.startMinute - b.window.startMinute || b.window.endMinute - a.window.endMinute,
  );

  interface Working extends Entry<T> {
    column: number;
    cluster: number;
    depth: number;
  }

  /** Two items that must not cover each other: they overlap, and neither may be drawn over the other. */
  const clash = (a: Entry<T>, b: Entry<T>): boolean => {
    if (!overlaps(a.window, b.window)) return false;
    const [under, over] = a.window.startMinute <= b.window.startMinute ? [a, b] : [b, a];
    return !(canNest?.(under, over) ?? false);
  };

  const working: Working[] = [];
  // Each column's items in the current cluster, reset per cluster.
  let columns: Working[][] = [];
  let clusterId = -1;
  let clusterMaxEnd = -1;

  for (const entry of windows) {
    const { window } = entry;
    if (window.startMinute >= clusterMaxEnd) {
      // New cluster — nothing currently open overlaps this item.
      clusterId += 1;
      columns = [];
      clusterMaxEnd = window.endMinute;
    } else {
      clusterMaxEnd = Math.max(clusterMaxEnd, window.endMinute);
    }
    // Columns it may go in: empty for its time, or holding only items it
    // may be drawn over. It prefers going inside the latest-starting one.
    const fits = columns
      .map((items, c) => ({ c, under: items.filter((w) => overlaps(w.window, window)) }))
      .filter(({ under }) => !under.some((w) => clash(w, entry)));
    const latestStart = (under: Working[]) => Math.max(...under.map((w) => w.window.startMinute));
    const inside = fits
      .filter(({ under }) => under.length > 0)
      .sort((a, b) => latestStart(b.under) - latestStart(a.under) || a.c - b.c)[0];
    let column = inside?.c ?? fits.find(({ under }) => under.length === 0)?.c ?? -1;
    if (column === -1) {
      column = columns.length;
      columns.push([]);
    }
    const under = columns[column].filter((w) => overlaps(w.window, window));
    const depth = under.length > 0 ? Math.max(...under.map((w) => w.depth)) + 1 : 0;
    const placedItem: Working = { ...entry, column, cluster: clusterId, depth };
    columns[column].push(placedItem);
    working.push(placedItem);
  }

  const placed: Array<PlacedWindow<T>> = [];
  const overflow: Array<{ startMinute: number; endMinute: number; items: T[] }> = [];
  const byCluster = new Map<number, Working[]>();
  for (const w of working) {
    const list = byCluster.get(w.cluster) ?? [];
    list.push(w);
    byCluster.set(w.cluster, list);
  }

  for (const members of byCluster.values()) {
    const totalColumns = Math.max(...members.map((m) => m.column)) + 1;
    const columnCount = Math.min(totalColumns, maxColumns);
    // Overflowing cluster: all but the last column render, the rest collapse
    // into one "+N" chip, which then holds the last column for its window.
    const fits = totalColumns <= maxColumns;
    const visible = fits ? members : members.filter((m) => m.column < maxColumns - 1);
    const hidden = fits ? [] : members.filter((m) => m.column >= maxColumns - 1);
    // Spreading never covers another column's item, even one it could be
    // drawn over: that one's edge would vanish beneath it.
    const blocks: Array<(m: Working, column: number) => boolean> = [
      (m, c) => visible.some((o) => o !== m && o.column === c && overlaps(o.window, m.window)),
    ];
    if (hidden.length > 0) {
      const group = {
        startMinute: Math.min(...hidden.map((m) => m.window.startMinute)),
        endMinute: Math.max(...hidden.map((m) => m.window.endMinute)),
      };
      overflow.push({ ...group, items: hidden.map((m) => m.item) });
      blocks.push((m, c) => c === maxColumns - 1 && overlaps(group, m.window));
    }
    const spans = new Map<Working, number>();
    for (const m of visible) {
      let span = 1;
      for (let c = m.column + 1; c < columnCount; c++) {
        if (blocks.some((blocked) => blocked(m, c))) break;
        span += 1;
      }
      spans.set(m, span);
    }
    // Overlapping items share width only within a column (spreading stops
    // at any overlap), where the later one is drawn over the earlier.
    const shareWidth = (a: Working, b: Working) =>
      a.column < b.column + spans.get(b)! && b.column < a.column + spans.get(a)!;
    for (const m of visible) {
      const over = visible.filter(
        (o) => o.window.startMinute > m.window.startMinute && overlaps(o.window, m.window) && shareWidth(o, m),
      );
      placed.push({
        item: m.item,
        startMinute: m.window.startMinute,
        endMinute: m.window.endMinute,
        column: m.column,
        columns: columnCount,
        span: spans.get(m)!,
        depth: m.depth,
        coveredFrom: over.length > 0 ? Math.min(...over.map((o) => o.window.startMinute)) : null,
      });
    }
  }

  // Later starts last, so a meeting drawn over another comes after it.
  placed.sort((a, b) => a.startMinute - b.startMinute || a.column - b.column);
  overflow.sort((a, b) => a.startMinute - b.startMinute);
  return { placed, overflow };
}

/**
 * Meetings only: `packWindows` over a day's timed events. Given the grid's
 * hour height (`hourRem`), a meeting that starts below the words of one it
 * overlaps is drawn over that one, indented, instead of beside it
 * (`eventWordsMinutes`). One that would cover a title stays beside it.
 */
export function packColumns(events: CalendarEvent[], date: string, hourRem?: number): PackedDay {
  const entries = events
    .map((event) => ({ item: event, window: eventWindowOnDate(event, date) }))
    .filter((x): x is { item: CalendarEvent; window: MinuteWindow } => x.window != null);
  const canNest =
    hourRem === undefined
      ? undefined
      : (under: Entry<CalendarEvent>, over: Entry<CalendarEvent>) =>
          over.window.startMinute - under.window.startMinute >=
          eventWordsMinutes(under.window.endMinute - under.window.startMinute, hourRem);
  const { placed, overflow } = packWindows(entries, MAX_EVENT_COLUMNS, canNest);
  return {
    placed: placed.map(({ item, ...rest }) => ({ event: item, ...rest })),
    overflow: overflow.map(({ items, ...rest }) => ({ events: items, ...rest })),
  };
}

// ─── Event cards ────────────────────────────────────────────────

/** A card's title line and time line (12px and 11px type). */
const TITLE_LINE_PX = 15;
const TIME_LINE_PX = 14;
/** Its outline and padding, top and bottom, and the gap below it. */
const CARD_CHROME_PX = 10;
/** Only its outline and top padding, when another card covers its lower part. */
const COVERED_CHROME_PX = 4;
/** How far down a card its first words reach: the one-line card's single
 *  13px line, or a title line and a time line, each under the outline and top padding. */
const ONE_LINE_WORDS_PX = 1 + 1 + 13;
const TWO_LINE_WORDS_PX = 1 + 3 + TITLE_LINE_PX + TIME_LINE_PX;

/**
 * How many lines of title a meeting's card holds above its time line on an
 * hour grid, from the minutes it shows and the grid's hour height
 * (`--hour-h`, in rem). 0 when two lines don't fit: the title and start time
 * then share one. With `covered`, the minutes run to where another card is
 * drawn over it, and no bottom padding or gap is needed. A line clamp needs a
 * count, so this is the one place the cards meet pixels.
 */
export function eventTitleLines(
  minutes: number,
  hourRem: number,
  { covered = false, remPx = 16 }: { covered?: boolean; remPx?: number } = {},
): number {
  const inner = (minutes / 60) * hourRem * remPx - (covered ? COVERED_CHROME_PX : CARD_CHROME_PX);
  if (inner < TITLE_LINE_PX + TIME_LINE_PX) return 0;
  return Math.max(1, Math.floor((inner - TIME_LINE_PX) / TITLE_LINE_PX));
}

/**
 * How many minutes of a meeting's card its words fill at the top: its title
 * and time, or the single line of a short one. A meeting that starts at least
 * this far in can be drawn over it without hiding them. A title that wraps
 * keeps its first line in view and may lose its time under the one on top.
 */
export function eventWordsMinutes(minutes: number, hourRem: number, remPx = 16): number {
  const px = eventTitleLines(minutes, hourRem, { remPx }) === 0 ? ONE_LINE_WORDS_PX : TWO_LINE_WORDS_PX;
  return (px / (hourRem * remPx)) * 60;
}

/** A span of instants as a minute window on a local date, clamped to the day. */
export function instantWindowOnDate(startIso: string, endIso: string, date: string): MinuteWindow | null {
  const dayStart = new Date(`${date}T00:00:00`).getTime();
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  if (!Number.isFinite(dayStart) || !Number.isFinite(s) || !Number.isFinite(e)) return null;
  const startMinute = Math.max(0, Math.round((s - dayStart) / 60000));
  const endMinute = Math.min(1440, Math.round((e - dayStart) / 60000));
  return endMinute > startMinute ? { startMinute, endMinute } : null;
}

// ─── Axis bounds ────────────────────────────────────────────────

/**
 * Calendar viewports span the whole day. Workday bounds are a WORK-capacity
 * input (deck sizing, free-minute math) — they must never clamp what the
 * calendar shows, because the calendar holds a life, not a shift. The
 * scrollable track covers midnight to midnight and `landingTopMinute`
 * decides where the viewport lands.
 */
export const FULL_DAY_BOUNDS: MinuteWindow = { startMinute: 0, endMinute: 1440 };

/** The viewport's morning anchor — a civil 7 AM, not the 9:00 workday
 *  setting (the viewport is a life concept; workday bounds are a deck one). */
const MORNING_ANCHOR = 7 * 60;
/** Show a little runway above an early first event. */
const FIRST_EVENT_PAD = 15;
/** Keep at least this much of the recent past above the now line. */
const PAST_PAD = 30;
/** Today must always show now plus this much future. */
const LOOKAHEAD = 120;

/**
 * The minute that should sit at the TOP of a time surface when it opens.
 * Worked backward from the reading: mornings anchor at 7 AM (or just above
 * an earlier first event) so the day reads from its start; once now + 2h of
 * lookahead no longer fits the visible window, the frame slides down exactly
 * far enough. Guards: now never lands above the frame (early riser), a
 * browsed day whose events all live later frames its first event with an
 * hour of context, and the frame clamps to the day's end.
 *
 * `viewportMinutes` is how much of the day the scroller can show at once —
 * measured from the rendered elements, never a constant.
 */
export function landingTopMinute(opts: {
  days: CalendarDay[];
  today: string;
  now: Date;
  viewportMinutes: number;
}): number {
  const { days, today, now, viewportMinutes } = opts;

  const starts = days.flatMap((d) =>
    d.events
      .map((e) => eventWindowOnDate(e, d.date))
      .filter((w): w is MinuteWindow => w != null)
      .map((w) => w.startMinute),
  );
  const firstEvent = starts.length > 0 ? Math.min(...starts) : null;

  let top =
    firstEvent != null
      ? Math.min(MORNING_ANCHOR, firstEvent - FIRST_EVENT_PAD)
      : MORNING_ANCHOR;

  if (days.some((d) => d.date === today)) {
    const nowMinute = now.getHours() * 60 + now.getMinutes();
    // Slide down just enough to keep now + lookahead in frame...
    top = Math.max(top, nowMinute + LOOKAHEAD - viewportMinutes);
    // ...but never past now itself (keep a little recent past visible).
    top = Math.min(top, Math.max(0, nowMinute - PAST_PAD));
  } else if (firstEvent != null && firstEvent > top + viewportMinutes) {
    // The browsed day happens later (an evening-only day): frame its start.
    top = firstEvent - 60;
  }

  return Math.max(0, Math.min(top, 1440 - viewportMinutes));
}

// ─── Strip segments ─────────────────────────────────────────────

export interface StripSegment {
  /** Percentages across the workday track, clamped to [0, 100]. */
  startPct: number;
  widthPct: number;
  label: string;
  /** Tooltip copy: title plus the unclamped time range. */
  detail: string;
  /** True when the underlying interval spilled past a workday edge. */
  clamped: boolean;
}

/**
 * The compact strip's proportional busy segments over workday bounds.
 * Commitments only — the deck is a stack, not a schedule.
 */
export function stripSegments(
  day: CalendarDay | undefined,
  workday: { start: string; end: string },
): StripSegment[] {
  const wdStart = parseHhMm(workday.start);
  const wdEnd = parseHhMm(workday.end);
  const span = wdEnd - wdStart;
  if (span <= 0 || !day) return [];

  const segments: StripSegment[] = [];
  for (const e of day.events) {
    if (!e.countsAsBusy) continue;
    const w = eventWindowOnDate(e, day.date);
    if (!w) continue;
    const start = Math.max(w.startMinute, wdStart);
    const end = Math.min(w.endMinute, wdEnd);
    if (end <= start) continue;
    segments.push({
      startPct: ((start - wdStart) / span) * 100,
      widthPct: ((end - start) / span) * 100,
      label: e.title,
      detail: `${e.title} · ${minutesToLabel(w.startMinute)} to ${minutesToLabel(w.endMinute)}`,
      clamped: w.startMinute < wdStart || w.endMinute > wdEnd,
    });
  }
  return segments.sort((a, b) => a.startPct - b.startPct);
}
