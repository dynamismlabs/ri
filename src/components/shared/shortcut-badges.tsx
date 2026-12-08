'use client';

import { createPortal } from 'react-dom';
import { Kbd } from '@/components/ui/kbd';
import { useShortcutBadges } from '@/lib/client/place-keys';
import { cn } from '@/lib/utils';

/**
 * While ⌘ is held, a key badge under every on-screen control with a ⌘ or ⌃
 * shortcut: search, the scratchpad, the rail's collapse, a chat's terminal
 * and panel, the Board's views. A control joins by naming its key in its
 * `Tip` (`shortcut`). The rail's rows show theirs in line (`RailRowKeys`).
 * Mounted once, by the dashboard.
 */
export function ShortcutBadges() {
  const targets = useShortcutBadges();
  if (!targets.length) return null;
  return createPortal(
    <div aria-hidden data-slot="shortcut-badges" className="pointer-events-none fixed inset-0 z-[100]">
      {targets.map(({ label, rect, side }, index) => (
        <Kbd
          key={index}
          className={cn('absolute border border-border bg-popover text-popover-foreground shadow-sm', side === 'right' ? '-translate-y-1/2' : '-translate-x-1/2')}
          style={side === 'right'
            ? { left: rect.right + 2, top: rect.top + rect.height / 2 }
            : { left: Math.min(Math.max(rect.left + rect.width / 2, 24), window.innerWidth - 24), top: Math.min(rect.bottom - 4, window.innerHeight - 20) }}
        >
          {label}
        </Kbd>
      ))}
    </div>,
    document.body,
  );
}
