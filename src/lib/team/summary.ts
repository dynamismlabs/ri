/** The team as its members see it, and as an invitation names it. Server only. */

import { getDevice, getHome, getUserState, listMembers } from '@/lib/db/queries';
import type { UserStateRecord } from '@/db/types';
import { homeColor } from '@/lib/home/home-color';

export interface TeamSummary {
  id: string;
  name: string;
  members: number;
  /** The computer the team runs on, as its host named it, so people know where it lives. */
  hostedOn: string | null;
  /** Older Teams may omit their logo from the member summary. */
  logo?: UserStateRecord['coordinatorImage'];
  /** The team's own color (src/lib/home/home-color.ts). Older Teams omit it. */
  color?: string | null;
}

export function teamSummary(): TeamSummary {
  const team = getHome();
  if (!team || team.kind !== 'team') throw new Error('This is not a team space.');
  return { id: team.id, name: team.name, members: listMembers().length, logo: getUserState()?.coordinatorImage ?? null, color: homeColor(team.color), hostedOn: getDevice(team.hostDeviceId)?.name ?? null };
}
