import type { CSSProperties } from 'react';

/**
 * A calendar item's color (docs/calendar-view-spec.md, "Calendars and
 * colors"), its own or its calendar's, handed to calendar-event.css as
 * `--event-color`. The stylesheet draws the item from it: a tint of the color
 * as the fill, a fine outline and a bar down the left edge in it, and the
 * words in a deep shade of the same hue (a pale one in dark mode). Without a
 * color the item is a quiet gray.
 */
export function eventColorStyle(color: string | null | undefined): CSSProperties | undefined {
  return color ? ({ '--event-color': color } as CSSProperties) : undefined;
}
