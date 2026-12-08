'use client';

import { useEffect, useState } from 'react';
import { useViewportTier } from './use-viewport-tier';

/**
 * Minimum visual-viewport shrink (in CSS px) that indicates a software keyboard
 * is open on iOS/Android rather than browser chrome expanding or collapsing.
 */
const KEYBOARD_SHRINK_PX = 140;

function isComposerEditable(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (!el.closest('[data-slot="chat-composer-card"]')) return false;
  return Boolean(
    el.isContentEditable ||
      el.closest('[contenteditable="true"]') ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'INPUT',
  );
}

function isVisualViewportShrunk(): boolean {
  if (typeof window === 'undefined' || !window.visualViewport) return false;
  return window.innerHeight - window.visualViewport.height > KEYBOARD_SHRINK_PX;
}

/**
 * Whether a phone's software keyboard (or active typing inside the chat
 * composer) is open, so secondary chrome like the bottom nav and status pills
 * can tuck away to keep the transcript readable while replying.
 */
export function useMobileKeyboardOpen(): boolean {
  const tier = useViewportTier();
  const isPhone = tier === 'phone';
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!isPhone || typeof window === 'undefined') return;

    let frame = 0;
    const evaluate = () => {
      const next = isVisualViewportShrunk() || isComposerEditable(document.activeElement);
      setOpen((prev) => (prev === next ? prev : next));
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(evaluate);
    };

    schedule();
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    window.addEventListener('resize', schedule);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [isPhone]);

  return isPhone && open;
}
