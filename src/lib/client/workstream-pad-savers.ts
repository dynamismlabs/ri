import type { ScratchpadSaver } from '@/lib/client/scratchpad-saver';

/**
 * The savers of the workstream pads open in this window, by execution
 * (docs/scratchpad.md, "A workstream's pad"). A message that mentions
 * `@scratchpad` sends the pad's unsent typing first, so the agent reads what
 * the person sees rather than the text from before their last keystrokes.
 */
const open = new Map<string, ScratchpadSaver>();

export function registerWorkstreamPad(executionId: string, saver: ScratchpadSaver): () => void {
  open.set(executionId, saver);
  return () => { if (open.get(executionId) === saver) open.delete(executionId); };
}

/** Send what's unsent on a workstream's open pad. A save that fails doesn't hold the message: it keeps retrying on its own. */
export async function flushWorkstreamPad(executionId: string | null | undefined): Promise<void> {
  const saver = executionId ? open.get(executionId) : undefined;
  if (saver) await saver.flush().catch(() => {});
}
