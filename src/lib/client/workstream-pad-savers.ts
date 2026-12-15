import type { ScratchpadSaver } from '@/lib/client/scratchpad-saver';

/**
 * The workstream pads open in this window, by execution (docs/scratchpad.md,
 * "A workstream's pad"). A message that mentions `@scratchpad` shares the pad
 * as it is on the person's screen, so what the agent gets is what they saw,
 * even while a save is slow or failing. A pad stays here after its panel
 * closes until its last save has landed, since until then the screen was the
 * only place its newest text was.
 */
const open = new Map<string, ScratchpadSaver>();

export function registerWorkstreamPad(executionId: string, saver: ScratchpadSaver): () => void {
  open.set(executionId, saver);
  return () => {
    void saver.flush().catch(() => {}).finally(() => {
      if (open.get(executionId) === saver) open.delete(executionId);
    });
  };
}

/** The pad's text as this window shows it, or undefined when it isn't open here (the stored text is shared then). */
export function visibleWorkstreamPad(executionId: string | null | undefined): string | undefined {
  const saver = executionId ? open.get(executionId) : undefined;
  const view = saver?.snapshot();
  return view?.ready ? view.draft : undefined;
}

/** What a message shares for `@scratchpad`: the open pad's text, only when the message mentions it. */
export function scratchpadToShare(content: string, executionId: string | null | undefined): string | undefined {
  return content.includes('[[scratchpad]]') ? visibleWorkstreamPad(executionId) : undefined;
}
