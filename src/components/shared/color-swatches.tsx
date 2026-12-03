'use client';

import type { CSSProperties } from 'react';
import { Tip } from '@/components/ui/tip';
import { COORDINATOR_COLORS } from '@/lib/coordinator/look';
import { cn } from '@/lib/utils';

/**
 * The palette as a row of swatches, one of them picked: the coordinator's
 * look and every Home's color. The first swatch is `null`, whatever "no pick"
 * means where it's used (the theme, the team's own color, the plain mark).
 */
export function ColorSwatches({
  value,
  onPick,
  none,
  label = 'Color',
  disabled,
  className,
}: {
  value: string | null;
  onPick: (color: string | null) => void;
  /** The `null` choice: its name and what it looks like. */
  none: { label: string; fill: string };
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const current = value?.toLowerCase() ?? null;
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} className={cn('flex flex-wrap items-center gap-1.5', disabled && 'pointer-events-none opacity-40', className)}>
      <Swatch label={none.label} selected={current === null} disabled={disabled} onClick={() => onPick(null)} style={{ backgroundColor: none.fill, border: '1px solid var(--border)' }} />
      {/* The default stands apart from the palette, even when it's one of its colors. */}
      <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
      {COORDINATOR_COLORS.map((c) => (
        <Swatch key={c.hex} label={c.label} selected={current === c.hex} disabled={disabled} onClick={() => onPick(c.hex)} style={{ backgroundColor: c.hex }} />
      ))}
    </div>
  );
}

function Swatch({ label, selected, disabled, onClick, style }: { label: string; selected: boolean; disabled?: boolean; onClick: () => void; style: CSSProperties }) {
  return (
    <Tip label={label}>
      <button
        data-native-action="ri-color-swatch"
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        style={style}
        className={cn(
          'size-5 rounded-full ring-offset-2 ring-offset-background transition-shadow pointer-coarse:size-7',
          selected ? 'ring-2 ring-foreground/70' : 'hover:ring-2 hover:ring-foreground/25',
        )}
      />
    </Tip>
  );
}
