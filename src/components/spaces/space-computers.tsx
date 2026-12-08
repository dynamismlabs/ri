'use client';
import { MenuAction } from '@/components/system/menu-action';
import { DropdownMenuLabel, DropdownMenuSeparator } from '@/components/system/menu';
import { openSettings } from '@/components/settings/settings-store';
import { useDevices, type DeviceView } from '@/hooks/use-devices';
import { computersThatRunAgents, deviceStatus, type DeviceAvailability } from '@/lib/devices/availability';
import { cn } from '@/lib/utils';

/**
 * Your computers in the space menu, each with a dot saying whether it can take
 * work right now: the Home first, marked Home, then every computer that runs
 * agents. Phones and browsers are windows, so they get no row.
 *
 * It shows once there are two computers. With only the Home, the one dot is
 * always green while you can see it, so it says nothing. It's My Ri's list,
 * so a team's space shows none.
 *
 * Presence is live: a worker connecting, dropping or saying it's asleep
 * publishes `device_updated`, which refreshes the shared devices cache.
 */

const DOT: Record<DeviceAvailability, string> = {
  online: 'bg-emerald-500',
  asleep: 'bg-muted-foreground/40',
  offline: 'bg-muted-foreground/40',
  update: 'bg-amber-500',
};

/** My Ri's computers worth a dot, or none when there's only the Home or this is a team's space. */
export function useSpaceComputers(personal: boolean): DeviceView[] {
  const { data } = useDevices({ enabled: personal });
  const computers = personal ? computersThatRunAgents(data ?? []) : [];
  return computers.length > 1 ? computers : [];
}

function subline(device: DeviceView): string {
  const parts = [device.isHome ? 'Home' : (deviceStatus(device)?.label ?? '')];
  if (device.isThisDevice) parts.push('This computer');
  return parts.filter(Boolean).join(' · ');
}

export function SpaceComputers({ computers }: { computers: DeviceView[] }) {
  if (computers.length === 0) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Computers</DropdownMenuLabel>
      {computers.map((device) => {
        const availability = deviceStatus(device)?.availability ?? 'offline';
        return (
          <MenuAction
            kind="menu"
            key={device.id}
            onSelect={() => openSettings('devices')}
            data-availability={availability}
            className="gap-2"
            leading={<span className={cn('size-2 flex-shrink-0 rounded-full', DOT[availability])} aria-hidden />}
            label={device.name}
            description={subline(device)}
          />
        );
      })}
    </>
  );
}
