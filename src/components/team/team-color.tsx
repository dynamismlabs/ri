'use client';

import { ColorSwatches } from '@/components/shared/color-swatches';
import { SpaceMark } from '@/components/spaces/space-mark';
import { useHomeContext } from '@/components/home/home-context';
import { useCoordinatorIdentity } from '@/hooks/use-user-state';
import { useSetHomeColor } from '@/hooks/use-home-color';
import { homeColor } from '@/lib/home/home-color';

/**
 * The team's color (src/lib/home/home-color.ts): its mark in everyone's space
 * switcher, beside the logo. The owner picks it. Each person can still pick
 * their own for the team in My Ri.
 */
export function TeamColor() {
  const home = useHomeContext();
  const { imageUrl } = useCoordinatorIdentity();
  const setColor = useSetHomeColor();
  const canManage = home.capabilities.administerMembers;
  const color = homeColor(home.home.color);
  return (
    <div className="flex items-start gap-3">
      <SpaceMark name={home.home.name} imageUrl={imageUrl} color={color} size={32} />
      <div className="min-w-0 space-y-1.5">
        <p className="text-xs font-medium">Team color</p>
        <p className="text-xs text-muted-foreground">Shown on the team&apos;s mark in everyone&apos;s space switcher, so the team stands apart from My Ri and other teams. Each person can still pick their own color for it in My Ri.</p>
        {canManage && <ColorSwatches label="Team color" value={color} onPick={(next) => setColor.mutate(next)} none={{ label: 'No color', fill: 'var(--primary)' }} />}
      </div>
    </div>
  );
}
