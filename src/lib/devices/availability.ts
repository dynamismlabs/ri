import { formatCompactRelative } from '@/lib/utils/relative-time';
import type { DeviceView } from './contracts';

/**
 * Whether a computer that runs agents can take work right now, as one dot
 * and a few words. Every place that shows it (the space menu's Computers,
 * Settings, Devices) reads it from here, so they never disagree.
 *
 * - The Home is online whenever anyone can ask: the list came from it.
 * - Asleep only when the computer said so. Silence is offline, never asleep
 *   (docs/homes-spec.md §3.5).
 * - An old worker the Home can't send work to needs an update, connected
 *   or not.
 */
export type DeviceAvailability = 'online' | 'asleep' | 'offline' | 'update';

export interface DeviceStatus {
  availability: DeviceAvailability;
  label: string;
}

type StatusInput = Pick<DeviceView, 'isHome' | 'runsAgents' | 'lastSeenAt' | 'worker'>;

/** Null for a device that doesn't run agents: a phone or a browser is a window, with nothing to be available for. */
export function deviceStatus(device: StatusInput): DeviceStatus | null {
  if (device.isHome) return device.runsAgents ? { availability: 'online', label: 'Online' } : null;
  const worker = device.worker;
  if (!worker?.enrolled) return null;
  if (worker.compatibility?.state === 'update-required') {
    return { availability: 'update', label: worker.compatibility.reason ?? 'Needs an update' };
  }
  if (worker.connected) return { availability: 'online', label: 'Online' };
  if (worker.reportedState === 'asleep') return { availability: 'asleep', label: 'Asleep' };
  return { availability: 'offline', label: offlineLabel(device.lastSeenAt) };
}

function offlineLabel(lastSeenAt: string | null): string {
  const ago = formatCompactRelative(lastSeenAt);
  if (!ago) return 'Offline';
  if (ago === 'now') return 'Offline, seen just now';
  // "2h" reads as "2h ago". A date past four weeks ("Mar 12") stands alone.
  return /^\d/.test(ago) ? `Offline, last seen ${ago} ago` : `Offline, last seen ${ago}`;
}

/**
 * The computers worth a dot: the Home and every computer that runs agents,
 * Home first, then in the order they were added. Revoked ones are gone.
 */
export function computersThatRunAgents<T extends Pick<DeviceView, 'isHome' | 'runsAgents' | 'status'>>(devices: readonly T[]): T[] {
  const computers = devices.filter((d) => d.status === 'active' && d.runsAgents);
  return [...computers.filter((d) => d.isHome), ...computers.filter((d) => !d.isHome)];
}
