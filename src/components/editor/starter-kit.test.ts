import { describe, expect, it } from 'vitest';
import { getExtensionField, resolveExtensions, type AnyExtension } from '@tiptap/core';
import { StarterKit } from '@tiptap/starter-kit';
import { RiStarterKit } from './starter-kit';

/** The keys each extension binds, as the editor would read them. */
function shortcuts(kit: AnyExtension): Record<string, string[]> {
  return Object.fromEntries(resolveExtensions([kit]).map((extension) => {
    const add = getExtensionField<(() => Record<string, unknown>) | undefined>(extension, 'addKeyboardShortcuts', { name: extension.name, options: extension.options, storage: extension.storage } as never);
    return [extension.name, Object.keys(add?.() ?? {})];
  }));
}

describe('RiStarterKit', () => {
  it('keeps quotes and ⌘B bold, and leaves ⌘⇧B to the Board', () => {
    const keys = shortcuts(RiStarterKit.configure({ heading: false }));
    expect(keys.blockquote).toEqual([]);
    expect(keys.bold).toEqual(['Mod-b']);
    expect(keys.heading).toBeUndefined();
  });

  it('differs from StarterKit only there', () => {
    const plain = shortcuts(StarterKit);
    const ri = shortcuts(RiStarterKit);
    expect(plain.blockquote).toEqual(['Mod-Shift-b']);
    expect(plain.bold).toEqual(['Mod-b', 'Mod-B']);
    expect({ ...ri, blockquote: plain.blockquote, bold: plain.bold }).toEqual(plain);
  });
});
