import { StarterKit } from '@tiptap/starter-kit';

/**
 * The shortcuts the editors give up, so ⌘⇧B opens the Board on Tasks
 * everywhere, writing included (`HOTKEYS.taskBoard`):
 *
 *   - quote's ⌘⇧B. A quote still comes from typing `> `, the /Quote
 *     command or the selection menu.
 *   - bold's `Mod-B`, which ProseMirror runs for ⌘⇧B. ⌘B stays bold, Caps
 *     Lock included: ProseMirror falls back to the key's code for that.
 */
const GIVEN_UP: Record<string, readonly string[]> = { blockquote: ['Mod-Shift-b'], bold: ['Mod-B'] };

export const RiStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) => {
      const keys = GIVEN_UP[extension.name];
      if (!keys) return extension;
      return extension.extend({
        addKeyboardShortcuts() {
          const shortcuts = { ...(this.parent?.() ?? {}) };
          for (const key of keys) delete shortcuts[key];
          return shortcuts;
        },
      });
    });
  },
});
