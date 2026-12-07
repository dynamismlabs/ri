'use client';

/**
 * A catalog app's updates (docs/personal-apps.md "The catalog"). Discover lists the catalog
 * (layout-review/catalog.ts), and each added app's page offers its update.
 */
import { useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import { trpc, trpcClient } from '@/lib/trpc/client';
import { ensureAppBuilderChat } from './new-app-dialog';

/**
 * Update an app added from the catalog (docs/personal-apps.md "The catalog"). When the person
 * changed the app, Ri opens a change and this asks the builder to merge the update there first.
 */
export function useCatalogUpdate(sourceId: string | null, onDone?: (mode: 'current' | 'switch' | 'merge' | 'moved', movedTo?: string) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const update = await trpcClient.appBuilds.updateFromCatalog.mutate({ id: sourceId!, returnTo: `${window.location.pathname}${window.location.search}` });
      if (update.mode === 'merge') {
        const chat = await ensureAppBuilderChat(sourceId!);
        await trpcClient.sessions.messagesPost.mutate({ params: { id: chat.id }, body: { id: uuidv7(), content: update.message } });
      }
      // A renamed app moved to its new one, which is installing: its page is the new app's.
      return { mode: update.mode, movedTo: update.mode === 'moved' ? update.source.id : undefined };
    },
    onSuccess: ({ mode, movedTo }) => onDone?.(mode, movedTo),
    onSettled: () => queryClient.invalidateQueries({ queryKey: trpc.appBuilds.pathKey() }),
  });
}

/** One catalog app's update, where the app has one. */
export function useCatalogApp(sourceId: string | null | undefined) {
  const catalog = useQuery({ ...trpc.appBuilds.catalog.queryOptions(undefined, { staleTime: 60_000 }), enabled: !!sourceId });
  return catalog.data?.apps.find((app) => app.sourceId === sourceId) ?? null;
}

/**
 * Update to … on an app's card or source panel asks the app's page to start the update, so the page,
 * which says what happens and handles how it ends (a notice, a merge in the builder chat, a rename's
 * move), starts it from its first frame. A request the page didn't take within a short while lapses.
 */
const ASK_LAPSES_MS = 30_000;
const asked = new Map<string, number>();
const askListeners = new Set<() => void>();
const askChanged = () => { for (const listener of askListeners) listener(); };
export function askCatalogUpdate(sourceId: string) { asked.set(sourceId, Date.now()); askChanged(); }
/**
 * Whether this app's update was asked for, and `take`, which clears the request and says whether it's
 * still fresh, so it starts once, and never from a request long gone.
 */
export function useAskedCatalogUpdate(sourceId: string | null) {
  const pending = useSyncExternalStore(
    (listener) => { askListeners.add(listener); return () => { askListeners.delete(listener); }; },
    () => !!sourceId && asked.has(sourceId),
    () => false,
  );
  const take = () => {
    const at = sourceId ? asked.get(sourceId) : undefined;
    if (at === undefined) return false;
    asked.delete(sourceId!);
    askChanged();
    return Date.now() - at < ASK_LAPSES_MS;
  };
  return { pending, take };
}
