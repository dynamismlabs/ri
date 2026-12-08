'use client';

import { forwardRef, useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ChipButton } from '@/components/system/chip-button';
import { cn } from '@/lib/utils';

export type StatusPillTone = 'neutral' | 'warning' | 'danger' | 'success' | 'working';

interface ScrollEdges {
  left: boolean;
  right: boolean;
}

function readEdges(el: HTMLElement): ScrollEdges {
  return {
    left: el.scrollLeft > 1,
    right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
  };
}

function edgeFadeStyle(edges: ScrollEdges): React.CSSProperties | undefined {
  if (!edges.left && !edges.right) return undefined;
  const stops = [
    edges.left ? 'transparent 0, #000 24px' : '#000 0',
    edges.right ? '#000 calc(100% - 24px), transparent 100%' : '#000 100%',
  ].join(', ');
  const mask = `linear-gradient(to right, ${stops})`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Single horizontal row of contextual status pills directly above the phone
 * composer. Collapses to 0px when empty (`:empty`) or while the software
 * keyboard is open, and never wraps vertically.
 */
export function MobileStatusShelf({
  children,
  hidden = false,
  className,
}: {
  children: ReactNode;
  hidden?: boolean;
  className?: string;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState<ScrollEdges>({ left: false, right: false });

  const updateEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const next = readEdges(el);
    setEdges((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const frame = requestAnimationFrame(updateEdges);
    if (typeof ResizeObserver === 'undefined' && typeof MutationObserver === 'undefined') {
      return () => cancelAnimationFrame(frame);
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateEdges) : null;
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(updateEdges) : null;
    ro?.observe(el);
    mo?.observe(el, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [updateEdges, hidden]);

  if (hidden) return null;

  return (
    <div
      ref={scrollRef}
      data-slot="mobile-status-shelf"
      aria-label="Chat status"
      onScroll={updateEdges}
      style={edgeFadeStyle(edges)}
      className={cn('no-scrollbar mx-auto w-full max-w-3xl touch-pan-x', className)}
    >
      {children}
    </div>
  );
}

export type StatusShelfPillProps = Omit<ComponentProps<typeof ChipButton>, 'tone' | 'status' | 'mode' | 'size'> & {
  tone?: StatusPillTone;
};

/** Tactile status pill built on the system ChipButton, for `MobileStatusShelf`. */
export const StatusShelfPill = forwardRef<HTMLButtonElement, StatusShelfPillProps>(
  function StatusShelfPill({ tone = 'neutral', className, type = 'button', ...props }, ref) {
    return (
      <ChipButton
        ref={ref}
        type={type}
        size="compact"
        {...(tone === 'neutral' ? { tone: 'neutral' as const } : { tone: 'status' as const, status: tone })}
        data-tone={tone !== 'neutral' ? tone : undefined}
        className={cn('flex-shrink-0', className)}
        {...props}
      />
    );
  },
);
