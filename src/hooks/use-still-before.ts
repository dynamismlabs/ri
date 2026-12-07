'use client';
import { useEffect, useState } from 'react';

/**
 * Whether a time is still ahead, re-rendering the moment it passes. For a
 * wait that ends on its own, like a usage limit's reset (docs/send-later.md).
 * Null is never ahead.
 */
export function useStillBefore(iso: string | null | undefined): boolean {
  const target = iso ? Date.parse(iso) : NaN;
  // The target this component has seen pass, so a new target starts ahead.
  // Read once on mount, so a time already past never shows as ahead.
  const [passed, setPassed] = useState<number | null>(() => (Number.isFinite(target) && target <= Date.now() ? target : null));
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    // setTimeout holds at most about 24.8 days. A longer wait checks again then.
    const wait = Math.min(Math.max(0, target - Date.now()), 2_147_000_000);
    const timer = setTimeout(() => {
      if (Date.now() >= target) setPassed(target);
      else setPassed(null);
    }, wait);
    return () => clearTimeout(timer);
  }, [target]);
  return Number.isFinite(target) && passed !== target;
}
