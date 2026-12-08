import type { DeviceAvailability } from '@/lib/devices/availability';
import { cn } from '@/lib/utils';

const DOT: Record<DeviceAvailability, string> = {
  online: 'bg-emerald-500',
  asleep: 'bg-muted-foreground/40',
  offline: 'bg-muted-foreground/40',
  update: 'bg-amber-500',
};

/**
 * Whether a computer can take work, as a dot: green online, gray asleep or
 * offline, amber when it needs an update. Decorative: the words beside it
 * (`deviceStatus`) say the same for screen readers.
 */
export function AvailabilityDot({ availability, className }: { availability: DeviceAvailability; className?: string }) {
  return <span data-availability-dot={availability} className={cn('size-2 flex-shrink-0 rounded-full', DOT[availability], className)} aria-hidden />;
}
