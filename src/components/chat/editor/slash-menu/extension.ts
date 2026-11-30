'use client'

import { Extension } from '@tiptap/core'
import { PluginKey } from '@tiptap/pm/state'
import Suggestion, {
  type SuggestionOptions,
  type SuggestionProps,
} from '@tiptap/suggestion'
import { createSuggestionRenderer } from './renderer'
import { rankCommands, type CommandMatch } from './ranking'
import type { SlashCommand } from './types'
import type { ChatAppPrompt } from '@/lib/integrations/app-prompts'

// Each Suggestion plugin needs its own PluginKey — without one they
// all default to `suggestion$` and ProseMirror throws "Adding different
// instances of a keyed plugin" when multiple suggestion menus live in
// the same editor.
const SLASH_MENU_PLUGIN_KEY = new PluginKey('slashMenuSuggestion')

interface SlashMenuOptions {
  /**
   * Getter for the current command list. Wrapped in a closure so the
   * extension always sees the latest TanStack Query data even though its
   * options are frozen at editor-create time.
   */
  getCommands?: () => SlashCommand[]
  /** True while the session/launch slash-command list is still fetching. */
  isLoading?: () => boolean
  /** Picks an app's prompt (`SlashCommand.appPrompt`), after its `/query` is taken out of the draft. */
  onAppPrompt?: () => ((prompt: ChatAppPrompt) => void) | undefined
  /** The menu opened: a chance to list commands again. */
  onOpen?: () => (() => void) | undefined
}

interface SlashMenuStorage {
  refresh: () => void
  open: () => void
}

declare module '@tiptap/core' {
  interface Storage {
    slashMenu: SlashMenuStorage
  }
}

/**
 * Tiptap extension that opens a slash-command popover when the user
 * types `/` at the start of any line or after whitespace inline. Items come from agentex's
 * `discoverSkillCommands` + `reconcileSkillCommands` pipeline (via
 * `useSlashCommands` on the React side).
 *
 * Selection inserts a chip at the caret and stores an explicit skill marker.
 * Plain slash text stays literal. Slashes inside paths and URLs do not open
 * the picker.
 */
export const SlashMenuExtension = Extension.create<SlashMenuOptions, SlashMenuStorage>({
  name: 'slashMenu',

  // Run before the chat composer's Enter→submit keymap so Enter on an
  // open suggestion selects the skill instead of submitting a half-typed
  // "/query" as a regular message. Default Tiptap priority is 100.
  priority: 200,

  addOptions() {
    return { getCommands: undefined, isLoading: undefined, onAppPrompt: undefined, onOpen: undefined }
  },

  addStorage() {
    return { refresh: () => {}, open: () => {} }
  },

  addProseMirrorPlugins() {
    const getCommands = () => this.options.getCommands?.() ?? []
    const isLoading = () => this.options.isLoading?.() ?? false

    const suggestion: Partial<SuggestionOptions<CommandMatch, CommandMatch>> = {
      pluginKey: SLASH_MENU_PLUGIN_KEY,
      char: '/',
      allowSpaces: false,
      startOfLine: false,
      allowedPrefixes: [' ', '\n', '\t'],
      // Account drill-downs in the @ picker contain a whitespace-prefixed slash.
      // Let that menu own its query until it closes or the person dismisses it.
      allow: ({ editor }) => !editor.storage.mentionMenu?.isOpen,
      // All ordering lives in `ranking.ts` — see the tier table there for why
      // a name match can never lose to a description match.
      items: ({ query }: { query: string }) => rankCommands(getCommands(), query),
      command: ({
        editor,
        range,
        props: match,
      }: {
        editor: SuggestionProps<CommandMatch>['editor']
        range: { from: number; to: number }
        props: CommandMatch
      }) => {
        // An app's prompt is text the app writes for the person, not a command the harness runs.
        const prompt = match.command.appPrompt
        if (prompt) {
          editor.chain().focus().deleteRange(range).run()
          this.options.onAppPrompt?.()?.(prompt)
          return
        }
        const after = editor.state.doc.textBetween(
          range.to,
          Math.min(range.to + 1, editor.state.doc.content.size),
          '\n',
          '\uFFFC',
        )
        const chain = editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertSlashChip({
            name: match.command.name,
            ...(match.command.description ? { description: match.command.description } : {}),
          })
        // Keep the existing separator, with the caret after it, so typing
        // arguments cannot become part of the command's name.
        if (/^\s/.test(after)) chain.setTextSelection(range.from + 2)
        else chain.insertContent(' ')
        chain.run()
      },
      render: () => {
        const renderer = createSuggestionRenderer()()
        let current: SuggestionProps<CommandMatch> | null = null
        const withCommands = (props: SuggestionProps<CommandMatch>) => ({
          ...props,
          items: rankCommands(getCommands(), props.query),
          loading: isLoading(),
        })
        // Query data can arrive or change while the caret and query stay put.
        // Tiptap only reruns items when the suggestion itself changes.
        this.storage.refresh = () => {
          if (current) renderer.onUpdate?.(withCommands(current))
        }
        // The + menu explicitly reopens a token previously dismissed with Escape.
        this.storage.open = () => {
          if (current) renderer.onStart?.(withCommands(current))
        }
        return {
          ...renderer,
          onStart: (props) => {
            current = props
            renderer.onStart?.(withCommands(props))
            this.options.onOpen?.()?.()
          },
          onUpdate: (props) => {
            current = props
            renderer.onUpdate?.(withCommands(props))
          },
          onExit: () => {
            current = null
            renderer.onExit?.()
          },
        }
      },
    }

    return [
      Suggestion<CommandMatch, CommandMatch>({
        editor: this.editor,
        ...suggestion,
      }),
    ]
  },
})
