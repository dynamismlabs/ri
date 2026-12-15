import type { ScratchpadSaver } from '@/lib/client/scratchpad-saver';

/**
 * What a message that mentions `@scratchpad` shares, taken the moment the
 * person presses Send or Queue (docs/scratchpad.md, "A workstream's pad").
 * Like an attachment, that copy goes with the message from then on: retries
 * send the same copy, and the Home keeps it with the message through the
 * queue and delivery.
 */

/** The workstream pads open in this window, by execution. */
const open = new Map<string, ScratchpadSaver>();

/**
 * Register an open pad. Closing it leaves it here until its last save has
 * landed: a save that failed keeps it here for good, since its text exists
 * only on this screen (and in the browser's retained draft).
 */
export function registerWorkstreamPad(executionId: string, saver: ScratchpadSaver): () => void {
  open.set(executionId, saver);
  return () => {
    void saver.flush().catch(() => {}).finally(() => {
      if (open.get(executionId) === saver && !saver.hasUnsaved()) open.delete(executionId);
    });
  };
}

/** The pad's text as this window shows it, or undefined when it isn't open here. */
export function visibleWorkstreamPad(executionId: string | null | undefined): string | undefined {
  const saver = executionId ? open.get(executionId) : undefined;
  const view = saver?.snapshot();
  return view?.ready ? view.draft : undefined;
}

export interface PadCopySources {
  executionId: string | null | undefined;
  /** The browser key the pad keeps unsent typing under (`useWorkstreamScratchpad`). */
  draftKey: string | null;
  /** The stored pad as this window last loaded it, if it did. */
  loaded: string | null | undefined;
  storage?: () => Pick<Storage, 'getItem'>;
}

/**
 * The copy a message shares for `@scratchpad`, synchronously, as the person
 * presses Send: the open pad, or typing kept from a pad closed before it
 * saved, or the pad as this window loaded it. Undefined for a message
 * without the mention, or when this window has nothing (the Home then shares
 * what's stored as the message arrives).
 */
export function padCopyForSend(content: string, sources: PadCopySources): string | undefined {
  if (!content.includes('[[scratchpad]]')) return undefined;
  const visible = visibleWorkstreamPad(sources.executionId);
  if (visible !== undefined) return visible;
  if (sources.draftKey) {
    try {
      const kept = (sources.storage ?? (() => window.localStorage))().getItem(sources.draftKey);
      const draft = kept ? (JSON.parse(kept) as { draft?: unknown }).draft : undefined;
      if (typeof draft === 'string') return draft;
    } catch { /* Storage off or unreadable: fall through to what was loaded. */ }
  }
  return sources.loaded ?? undefined;
}

/** Copies taken for messages still on their way, by event id, so Retry sends the same one. */
const sending = new Map<string, string>();

export function rememberSentCopy(eventId: string, copy: string | undefined): void {
  if (copy !== undefined) sending.set(eventId, copy);
}

export function sentCopyFor(eventId: string): string | undefined {
  return sending.get(eventId);
}

export function forgetSentCopy(eventId: string): void {
  sending.delete(eventId);
}
