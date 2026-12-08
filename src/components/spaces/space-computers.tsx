'use client';
import { MenuAction } from '@/components/system/menu-action';
import { DropdownMenuLabel, DropdownMenuSeparator } from '@/components/system/menu';
import { openSettings } from '@/components/settings/settings-store';
import { useDevices, type DeviceView } from '@/hooks/use-devices';
import { computerLine, computersThatRunAgents, deviceStatus } from '@/lib/devices/availability';
import { AvailabilityDot } from '@/components/devices/availability-dot';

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

/** My Ri's computers worth a dot, or none when there's only the Home or this is a team's space. */
export function useSpaceComputers(personal: boolean): DeviceView[] {
  const { data } = useDevices({ enabled: personal });
  const computers = personal ? computersThatRunAgents(data ?? []) : [];
  return computers.length > 1 ? computers : [];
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
            leading={<AvailabilityDot availability={availability} />}
            label={device.name}
            description={computerLine(device)}
          />
        );
      })}
    </>
  );
}
