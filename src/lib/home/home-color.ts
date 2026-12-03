/**
 * A Home's color (docs/homes-spec.md §3.2): what its mark sits on in the
 * space selector, so My Ri and each team read apart at a glance, most of all
 * on the phone, where the selector is the mark alone.
 *
 * Each Home picks its own (`home.color`): its owner for My Ri, a team's owner
 * for everyone in the team. In My Ri a person can pick their own color for a
 * team (`team_connections.color_override`), which wins over the team's. With
 * neither, the mark keeps its plain look.
 *
 * The palette is the coordinator's (src/lib/coordinator/look.ts): every color
 * there is checked for a readable initial. Pure, so client and server share it.
 */

import { z } from 'zod/v4';
import { COORDINATOR_COLORS, isCoordinatorColor } from '@/lib/coordinator/look';

export const HOME_COLORS = COORDINATOR_COLORS;

/** A palette color, stored lowercase, or null for none. */
export function homeColor(value: unknown): string | null {
  return isCoordinatorColor(value) ? value.toLowerCase() : null;
}

/** A write's color: one from the palette, or null to clear it. */
export const homeColorInput = z
  .string()
  .refine(isCoordinatorColor, 'Pick one of the palette colors.')
  .transform((value) => value.toLowerCase())
  .nullable();

/** The color a Home's mark shows: this person's own pick, then the Home's, then none. */
export function spaceColor(override: string | null | undefined, own: string | null | undefined): string | null {
  return homeColor(override) ?? homeColor(own);
}

/** The palette's name for a color, for labels read aloud. */
export function homeColorLabel(color: string | null | undefined): string | null {
  const hex = homeColor(color);
  return hex ? (HOME_COLORS.find((c) => c.hex === hex)?.label ?? null) : null;
}
