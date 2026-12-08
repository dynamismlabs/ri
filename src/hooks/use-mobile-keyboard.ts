'use client';

import { useEffect, useState } from 'react';
import { useViewportTier } from './use-viewport-tier';

/**
 * How far the visual viewport has to shrink below the layout viewport (CSS
 * px) to be a keyboard rather than the browser's toolbars moving. Phone
 * keyboards take 250px or more.
 */
const KEYBOARD_SHRINK_PX = 140;

/** Whether the focused element takes typing, so a keyboard can be up for it. */
function isTextEntry(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = (el as HTMLInputElement).type;
  return !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(type);
}

/**
 * A phone's on-screen keyboard shrinks the visual viewport and leaves the
 * layout viewport alone (`use-visual-viewport-bottom.ts`), so a shrink means
 * the keyboard, but only while something that takes typing has focus: a
 * pinch zoom shrinks it too. Focus alone isn't enough either. The composer
 * focuses itself when a chat opens, and a phone shows no keyboard for focus
 * a tap didn't cause.
 */
export function isKeyboardOpen(): boolean {
  const viewport = window.visualViewport;
  if (!viewport) return false;
  return window.innerHeight - viewport.height > KEYBOARD_SHRINK_PX && isTextEntry(document.activeElement);
}

/**
 * Whether the phone's keyboard is up, so secondary chrome (the bottom
 * navigation, the status pills above the message box) can step aside and
 * leave the conversation room while you type. Always false above phone size.
 */
export function useMobileKeyboardOpen(): boolean {
  const tier = useViewportTier();
  const isPhone = tier === 'phone';
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!isPhone) return;

    let frame = 0;
    const evaluate = () => {
      const next = isKeyboardOpen();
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
