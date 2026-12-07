/**
 * A catalog app's page through an update (docs/personal-apps.md "Updates"): what it says and which
 * button is primary before the click, from the click, while the kit's steps run and once it's done.
 */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  source: null as Record<string, unknown> | null,
  listing: null as Record<string, unknown> | null,
  mutate: vi.fn(),
  settle: null as null | (() => void),
}));

vi.mock('@/components/chat/harness-chat', () => ({ HarnessChatSession: () => null }));
vi.mock('./new-app-dialog', () => ({ ensureAppBuilderChat: async () => ({ id: 'builder-chat' }) }));
vi.mock('./app-catalog', async (importOriginal) => {
  const { useState } = await import('react');
  const actual = await importOriginal<typeof import('./app-catalog')>();
  return {
    // The card's request to start an update, as it is.
    askCatalogUpdate: actual.askCatalogUpdate, useAskedCatalogUpdate: actual.useAskedCatalogUpdate,
    useCatalogApp: () => h.listing,
    // Pending from the click until the test settles it, as Ri fetches and checks the version.
    useCatalogUpdate: () => {
      const [isPending, setPending] = useState(false);
      return { isPending, mutate: () => { h.mutate(); setPending(true); h.settle = () => setPending(false); } };
    },
  };
});
vi.mock('./app-status', () => ({ AppStatusLine: () => null }));
vi.mock('./allow-app', () => ({ useAllowApp: () => ({ dialog: null, checking: false, allow: async () => {} }) }));
vi.mock('./use-open-app', () => ({ useOpenApp: () => () => {} }));
vi.mock('@/components/system/confirm-dialog', () => ({ useConfirm: () => () => {} }));
vi.mock('sonner', () => ({ toast: { error: () => {} } }));
vi.mock('@/lib/trpc/client', () => ({
  trpc: {
    appBuilds: {
      get: { queryOptions: () => ({ queryKey: ['source'], queryFn: async () => h.source }) },
      status: { queryOptions: () => ({ queryKey: ['status'], queryFn: async () => ({ computer: 'AI Mac Mini' }) }) },
      pathKey: () => ['appBuilds'],
    },
    personalApps: { get: { queryOptions: () => ({ queryKey: ['personalApp'], queryFn: async () => ({ ri: { status: 'connected', serverId: 'server-1' } }) }) } },
  },
  trpcClient: {},
}));

const bloom = (over: Record<string, unknown> = {}) => ({
  id: 'bloom-source', name: 'Bloom', folder: '/apps/bloom', createdByRi: true, catalogId: 'bloom', catalogVersion: 'v0.1.5',
  url: 'http://127.0.0.1:4310/mcp', connected: true, personalAppId: 'app-1', changeFolder: null, job: null, ...over,
});

let client: QueryClient;
let cleanup: () => Promise<void>;

const heading = () => document.querySelector('h2')?.textContent ?? '';
const text = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');
const buttons = () => [...document.querySelectorAll('button')].map((button) => button.textContent?.trim() ?? '');
const primary = () => [...document.querySelectorAll('button.ri-button--primary')].map((button) => button.textContent?.trim() ?? '');
const refetch = () => act(async () => { await client.refetchQueries({ queryKey: ['source'] }); });

beforeEach(async () => {
  notifyManager.setScheduler(queueMicrotask);
  const dom = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  h.source = bloom();
  h.listing = { name: 'Bloom', version: 'v0.1.6', updateAvailable: true, renamedFrom: null, description: 'Your garden, season by season.' };
  h.mutate.mockReset();
  h.settle = null;
  const { AppBuildPage } = await import('./app-build-page');
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(document.getElementById('root')!);
  cleanup = () => act(async () => { root.unmount(); client.clear(); });
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(AppBuildPage, { sourceId: 'bloom-source', navigate: () => {} }))));
  await vi.waitFor(() => expect(heading()).not.toBe(''));
});

afterEach(async () => {
  await cleanup?.();
  notifyManager.setScheduler(cb => setTimeout(cb, 0));
  vi.unstubAllGlobals();
});

it('leads with the update, says which version runs now, and makes Update the one primary button', async () => {
  await vi.waitFor(() => expect(heading()).toBe('Bloom has an update'));
  expect(text()).toContain('v0.1.6 is available. You have v0.1.5, running on AI Mac Mini.');
  expect(text()).not.toContain('Bloom is ready');
  expect(text()).not.toContain('v0.1.6 is running');
  expect(primary()).toEqual(['Update to v0.1.6']);
  expect(buttons()).toEqual(expect.arrayContaining(['Open app', 'Open Bloom']));
  expect(buttons().filter((label) => label.startsWith('Update to'))).toHaveLength(1);
});

it('shows the update under way from the click, through its steps, then done on the new version without a reload', async () => {
  await vi.waitFor(() => expect(primary()).toEqual(['Update to v0.1.6']));
  await act(async () => (document.querySelector('button.ri-button--primary') as HTMLButtonElement).click());
  expect(h.mutate).toHaveBeenCalledOnce();

  // Ri fetches and checks the version before the kit's job starts.
  await vi.waitFor(() => expect(heading()).toBe('Updating Bloom to v0.1.6'));
  expect(buttons().some((label) => label.startsWith('Update to') || label === 'Open Bloom')).toBe(false);

  // The kit's steps run.
  h.source = bloom({ job: { id: 'job-1', kind: 'change', state: 'running', steps: [{ step: 'resolve', status: 'passed' }, { step: 'test', status: 'started' }] } });
  await refetch();
  await act(async () => h.settle!());
  expect(heading()).toBe('Updating Bloom to v0.1.6');
  expect(text()).toContain('the Bloom you have keeps running until the new version passes its checks.');
  expect(buttons().some((label) => label.startsWith('Update to'))).toBe(false);

  // It switched over. Ri recorded v0.1.6 before the job ended. The catalog listing, read before, still offers it.
  h.source = bloom({ catalogVersion: 'v0.1.6', job: { id: 'job-1', kind: 'change', state: 'done', steps: [{ step: 'switch', status: 'passed' }], result: { outcome: 'switched', message: 'Switched.' } } });
  await refetch();
  await vi.waitFor(() => expect(heading()).toBe('Bloom is updated'));
  expect(text()).toContain('Done. Bloom v0.1.6 is running on AI Mac Mini, and Ri can use it.');
  expect(buttons().some((label) => label.startsWith('Update to'))).toBe(false);
  expect(primary()).toEqual(['Open app', 'Open Bloom']);
});

it('says a failed update changed nothing and offers Try again', async () => {
  h.source = bloom({ job: { id: 'job-1', kind: 'change', state: 'failed', steps: [{ step: 'test', status: 'failed' }], result: { outcome: 'checks_failed', message: 'Tests failed.' } } });
  await refetch();
  await vi.waitFor(() => expect(heading()).toBe('Bloom wasn’t updated'));
  expect(text()).toContain('Nothing changed: the Bloom you had is still running. Tests failed.');
  expect(buttons()).toEqual(expect.arrayContaining(['Try again', 'Ask the builder to fix it']));
});

it('starts an update asked for on the app\'s card, once, and not one asked for another app', async () => {
  const { askCatalogUpdate } = await import('./app-catalog');
  await vi.waitFor(() => expect(heading()).toBe('Bloom has an update'));
  await act(async () => askCatalogUpdate('another-source'));
  expect(h.mutate).not.toHaveBeenCalled();
  await act(async () => askCatalogUpdate('bloom-source'));
  await vi.waitFor(() => expect(heading()).toBe('Updating Bloom to v0.1.6'));
  expect(h.mutate).toHaveBeenCalledOnce();
  // Finished starting: the request was taken, so it doesn't start again.
  await act(async () => h.settle!());
  await refetch();
  expect(h.mutate).toHaveBeenCalledOnce();
});
