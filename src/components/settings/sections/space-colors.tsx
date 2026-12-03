'use client';

import { Card } from '@/components/system/card';
import { ColorSwatches } from '@/components/shared/color-swatches';
import { useOptionalHomeContext } from '@/components/home/home-context';
import { SpaceMark } from '@/components/spaces/space-mark';
import { ConnectedTeamMark, useConnectedTeams } from '@/components/spaces/space-selector';
import { useSetHomeColor, useSetTeamColor } from '@/hooks/use-home-color';
import { homeColor, homeColorLabel, spaceColor } from '@/lib/home/home-color';
import { teamDisplayName } from '@/lib/home/team-display-name';
import type { RouterOutputs } from '@/lib/trpc/router';

type Connection = RouterOutputs['spaces']['list'][number];

/**
 * A color for My Ri and for each team (src/lib/home/home-color.ts), so the
 * space selector's mark tells them apart at a glance. A team's owner picks
 * its color for everyone, and a pick here wins over it for this person only.
 */
export function SpaceColors({ teams }: { teams: Connection[] }) {
  const home = useOptionalHomeContext();
  const all = useConnectedTeams();
  const setMine = useSetHomeColor();
  const setTeam = useSetTeamColor();
  const mine = homeColor(home?.home.color);
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-[12px] font-medium">Colors</h3>
        <p className="mt-1 text-xs text-muted-foreground">A color for each space, so you can tell them apart at a glance in the space switcher. A team&apos;s owner can give it a color for everyone. Your pick here only changes how it looks to you.</p>
      </div>
      <Card as="ul" padding="none" className="divide-y">
        <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3">
          <SpaceMark name={null} color={mine} size={24} />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">My Ri</span>
          <ColorSwatches label="Color for My Ri" value={mine} onPick={(color) => setMine.mutate(color)} none={{ label: 'No color', fill: 'var(--muted)' }} />
        </li>
        {teams.map((team) => {
          const name = teamDisplayName(team.id, all.data);
          const theirs = homeColorLabel(team.teamColor);
          return (
            <li key={team.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3">
              <ConnectedTeamMark id={team.id} name={name} color={spaceColor(team.colorOverride, team.teamColor)} size={24} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
              <ColorSwatches
                label={`Color for ${name}`}
                value={homeColor(team.colorOverride)}
                onPick={(color) => setTeam.mutate({ id: team.id, color })}
                none={{ label: theirs ? `The team's color, ${theirs}` : "The team's color", fill: homeColor(team.teamColor) ?? 'var(--primary)' }}
              />
            </li>
          );
        })}
      </Card>
    </section>
  );
}

