'use client';
import type { CSSProperties } from 'react';
import { MenuAction } from '@/components/system/menu-action';

import { IconButton } from '@/components/system/icon-button';
import { Button } from '@/components/system/button';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown, House, Palette, Plus, Settings, User, UserPlus } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/system/menu';

import { currentSpaceId, spacePath, spaceApiBase, spacePlaceKey } from '@/lib/spaces/document';
import { myRiClient } from '@/lib/spaces/my-ri-client';
import { teamDisplayName } from '@/lib/home/team-display-name';
import { myRiContextKey, teamConnectionsKey, teamIdentityKey } from '@/lib/spaces/client-cache';
import { spaceColor } from '@/lib/home/home-color';
import { SpaceGlyph, SpaceMark, spaceMarkLook } from './space-mark';
import { SpaceComputers, useSpaceComputers } from './space-computers';
import { useOptionalHomeContext } from '@/components/home/home-context';
import { restoredHomeNavigation } from '@/lib/home/navigation';
import { useCoordinatorIdentity } from '@/hooks/use-user-state';

/**
 * The compact space selector (docs/homes-spec.md §3.2, P7.1): My Ri and the
 * teams this Ri is connected to, My Ri's computers with a dot for whether each
 * is online, plus Join a team and Create a team. It shows once a team is
 * connected or My Ri has a second computer. Choosing a space opens it as its own page,
 * back where it was last left on this screen, and changes nothing else:
 * running work keeps its owner and terminal, and other screens keep their
 * place.
 */

export function useConnectedTeams(enabled = true) {
  return useQuery({
    enabled,
    queryKey: teamConnectionsKey(),
    queryFn: () => myRiClient.spaces.list.query(),
    staleTime: 60_000,
  });
}

function openSpace(target: string | null) {
  const here = currentSpaceId();
  if (target === here) return;
  let url = target ? spacePath(target) : '/';
  try {
    sessionStorage.setItem(spacePlaceKey(here), window.location.pathname + window.location.search);
    const saved = sessionStorage.getItem(spacePlaceKey(target));
    url = restoredHomeNavigation(target, saved) ?? url;
  } catch {
    // Without session storage a space opens at its start.
  }
  window.location.assign(url);
}

function openTeamsSettings() {
  if (currentSpaceId()) {
    window.location.assign('/?settings=teams');
    return;
  }
  void import('@/components/settings/settings-store').then(({ openSettings }) => openSettings('teams'));
}

function createTeam() {
  const connection = window.riDesktop?.connection;
  if (connection) void connection('create-team');
  else openTeamsSettings();
}

/** Menu entries read only their own logo. The selected Team already has its
 * live identity, and another Team's image is served through its own file store. */
export function ConnectedTeamMark({ id, name, selected = false, currentLogo = null, color, size }: { id: string; name: string; selected?: boolean; currentLogo?: string | null; color: string | null; size?: number }) {
  const identity = useQuery({
    queryKey: teamIdentityKey(id),
    queryFn: () => myRiClient.spaces.identity.query({ id }),
    enabled: !selected,
    staleTime: 60_000,
    retry: false,
  });
  const imageUrl = selected ? currentLogo : identity.data?.logoFileName ? `${spaceApiBase(id)}/attachments/${identity.data.logoFileName}` : null;
  return <SpaceMark name={name} imageUrl={imageUrl} color={color} size={size} />;
}

/** A button drawn as the mark takes its fill, a shade deeper while pressed or open. */
function markFill(look: ReturnType<typeof spaceMarkLook>): CSSProperties | undefined {
  if (!look.solid) return undefined;
  return {
    '--control-fill': look.fill,
    '--control-ink': look.ink,
    '--button-hover-fill': `color-mix(in oklab, ${look.fill} 85%, var(--t1))`,
  } as CSSProperties;
}

export function SpaceSelector({ variant, onOpenSettings, onOpenAccount }: { variant: 'wide' | 'collapsed' | 'phone'; onOpenSettings?: () => void; onOpenAccount?: () => void }) {
  const home = useOptionalHomeContext();
  const identity = useCoordinatorIdentity();
  const currentLogo = home?.home.kind === 'team' ? identity.imageUrl : null;
  const here = currentSpaceId();
  const standalone = home?.home.kind === 'team' && !here ? home.home : null;
  const connected = useConnectedTeams(!standalone);
  // In a team's space, My Ri's own color comes from My Ri.
  const myRi = useQuery({
    enabled: !!here,
    queryKey: myRiContextKey(),
    queryFn: () => myRiClient.spaces.personalContext.query(),
    staleTime: 60_000,
    retry: false,
  });
  const teams = standalone ? [] : (connected.data ?? []).filter((t) => t.status === 'active');
  const computers = useSpaceComputers(!standalone && !here);
  if (!standalone && !here && teams.length === 0 && computers.length === 0) return null;
  const currentName = standalone?.name ?? (here ? teamDisplayName(here, connected.data) : null);
  const label = currentName ?? 'My Ri';
  // The open team's own color is read live. Others are as My Ri last read them.
  const teamColor = (team: (typeof teams)[number]) =>
    spaceColor(team.colorOverride, team.id === here && home?.home.color !== undefined ? home.home.color : team.teamColor);
  const myRiColor = here ? spaceColor(null, myRi.data?.home.color) : spaceColor(null, home?.home.color);
  const currentTeam = here ? teams.find((t) => t.id === here) : undefined;
  const currentColor = standalone ? spaceColor(null, standalone.color) : currentTeam ? teamColor(currentTeam) : here ? spaceColor(null, home?.home.color) : myRiColor;

  // On the phone and the folded rail the button is the mark itself, at the
  // height of the controls beside it. The menu names every space.
  const mark = { name: currentName, imageUrl: currentLogo, color: currentColor };
  const look = spaceMarkLook(mark);
  const markSize = variant === 'phone' ? 40 : 28;
  const trigger =
    variant === 'collapsed' || variant === 'phone' ? (
      <IconButton
        type="button"
        label={`Space: ${label}. Switch space`}
        tooltip={`Space: ${label}`}
        variant={look.solid || variant === 'phone' ? 'secondary' : 'ghost'}
        size={variant === 'phone' ? 'touch' : 'sm'}
        data-space-color={look.color ?? undefined}
        style={markFill(look)}
      >
        <SpaceGlyph {...mark} size={markSize} ink={look.solid ? look.ink : undefined} />
      </IconButton>
    ) : (
      <Button
        type="button"
        aria-label={`Space: ${label}. Switch space`}
        variant="secondary"
        size="sm"
        className="flex w-full min-w-0 items-center gap-2"
      >
        <SpaceMark name={currentName} imageUrl={currentLogo} color={currentColor} />
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        <ChevronsUpDown size={12} className="flex-shrink-0 text-muted-foreground" />
      </Button>
    );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" side={variant === 'phone' ? 'bottom' : 'top'} className="w-56">
        {standalone ? <MenuAction kind="menu" className="gap-2">
          <SpaceMark name={standalone.name} imageUrl={currentLogo} color={currentColor} />
          <span className="min-w-0 flex-1 truncate">{standalone.name}</span>
          <Check size={14} />
        </MenuAction> : <MenuAction kind="menu" onSelect={() => openSpace(null)} className="gap-2">
          <SpaceMark name={null} color={myRiColor} />
          <span className="flex-1">My Ri</span>
          {!here && <Check size={14} />}
        </MenuAction>}
        {teams.map((team) => (
          <MenuAction kind="menu" key={team.id} onSelect={() => openSpace(team.id)} className="gap-2">
            <ConnectedTeamMark id={team.id} name={teamDisplayName(team.id, connected.data)} selected={here === team.id} currentLogo={currentLogo} color={teamColor(team)} />
            <span className="min-w-0 flex-1 truncate">{teamDisplayName(team.id, connected.data)}</span>
            {here === team.id && <Check size={14} />}
          </MenuAction>
        ))}
        <SpaceComputers computers={computers} />
        {onOpenAccount && <><DropdownMenuSeparator /><MenuAction kind="menu" onSelect={onOpenAccount} className="gap-2"><User size={14} className="text-muted-foreground" />Your account</MenuAction>
          {standalone && <MenuAction kind="menu" onSelect={onOpenAccount} className="gap-2"><House size={14} className="text-muted-foreground" />Connect to My Ri</MenuAction>}</>}
        <DropdownMenuSeparator />
        {standalone ? <MenuAction kind="menu" onSelect={onOpenSettings} className="gap-2">
          <Settings size={14} className="text-muted-foreground" /> Team settings
        </MenuAction> : <><MenuAction kind="menu" onSelect={openTeamsSettings} className="gap-2">
          <Palette size={14} className="text-muted-foreground" /> Colors
        </MenuAction>
        <MenuAction kind="menu" onSelect={openTeamsSettings} className="gap-2">
          <UserPlus size={14} className="text-muted-foreground" /> Join a team
        </MenuAction>
        <MenuAction kind="menu" onSelect={createTeam} className="gap-2">
          <Plus size={14} className="text-muted-foreground" /> Create a team
        </MenuAction></>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
