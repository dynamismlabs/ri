import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorktreesFolderSettings } from '@/lib/workspaces/worktrees-folder';

const fixtures = vi.hoisted(() => ({
  settings: null as unknown as WorktreesFolderSettings,
  set: vi.fn(),
  success: vi.fn(),
  field: null as null | { value: string; placeholder?: string; error?: ReactNode; onChange: (event: { target: { value: string } }) => void },
}));

vi.mock('@/lib/trpc/client', () => ({
  trpc: { worktreesFolder: { settings: {
    queryOptions: () => ({ queryKey: ['worktrees-folder'], queryFn: () => fixtures.settings }),
    queryKey: () => ['worktrees-folder'],
  } } },
  trpcClient: { worktreesFolder: { set: { mutate: fixtures.set } } },
}));
vi.mock('sonner', () => ({ toast: { success: fixtures.success } }));
vi.mock('@/components/system/field', () => ({
  Field: (props: NonNullable<typeof fixtures.field>) => {
    fixtures.field = props;
    return createElement('output', { 'data-error': props.error ? String(props.error) : '' }, props.value);
  },
}));
vi.mock('@/components/system/button', () => ({
  Button: ({ children, ...props }: { children: ReactNode; disabled?: boolean; type?: 'submit' | 'button'; onClick?: () => void }) =>
    createElement('button', props, children),
}));

import { WorktreesFolderSetting } from './worktrees-folder-setting';

const OWN = '/Users/me/ri/.work/worktrees';
const DRIVE = '/Volumes/Dev/worktrees';

let root: Root;
let container: HTMLElement;
let client: QueryClient;

beforeEach(() => {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  fixtures.settings = { folder: OWN, defaultFolder: OWN, chosen: false, available: true, problem: null };
  fixtures.set.mockReset();
  fixtures.success.mockReset();
  fixtures.field = null;
});

afterEach(async () => {
  await flush();
  await act(async () => root.unmount());
  client.clear();
  vi.unstubAllGlobals();
});

/** React Query tells components about changes on a timer. */
async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function mount() {
  client.setQueryData(['worktrees-folder'], fixtures.settings);
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(WorktreesFolderSetting))));
  await flush();
}
const buttons = () => [...container.querySelectorAll('button')];
const button = (text: string) => buttons().find((b) => b.textContent === text);
async function type(value: string) {
  await act(async () => fixtures.field!.onChange({ target: { value } }));
  await flush();
}
async function submit() {
  const form = container.querySelector('form')!;
  await act(async () => { form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
}

describe('Worktrees folder setting', () => {
  it("shows Ri's own folder as the default, with nothing to save", async () => {
    await mount();
    expect(fixtures.field?.value).toBe('');
    expect(fixtures.field?.placeholder).toBe(OWN);
    expect(button('Save')?.disabled).toBe(true);
    expect(button("Use Ri's own folder")).toBeUndefined();
  });

  it('saves a folder that was typed', async () => {
    fixtures.set.mockResolvedValue({ folder: DRIVE, defaultFolder: OWN, chosen: true, available: true, problem: null });
    await mount();
    await type(DRIVE);
    expect(button('Save')?.disabled).toBe(false);
    await submit();
    expect(fixtures.set).toHaveBeenCalledWith({ folder: DRIVE });
    expect(fixtures.success).toHaveBeenCalledWith(`New chats put their worktrees in ${DRIVE}`);
    expect(fixtures.field?.value).toBe(DRIVE);
    expect(button("Use Ri's own folder")).toBeDefined();
  });

  it("says why Ri couldn't use the folder", async () => {
    fixtures.set.mockRejectedValue(new Error(`Ri couldn't make ${DRIVE}. If it's on an external drive, connect the drive and try again.`));
    await mount();
    await type(DRIVE);
    await submit();
    expect(container.querySelector('output')?.getAttribute('data-error')).toContain('connect the drive');
    expect(fixtures.success).not.toHaveBeenCalled();
    // Typing again clears it.
    await type('/Volumes/Other/worktrees');
    expect(container.querySelector('output')?.getAttribute('data-error')).toBe('');
  });

  it('warns when the chosen folder is not there, and Save makes it again', async () => {
    fixtures.settings = { folder: DRIVE, defaultFolder: OWN, chosen: true, available: false, problem: 'missing' };
    fixtures.set.mockResolvedValue({ folder: DRIVE, defaultFolder: OWN, chosen: true, available: true, problem: null });
    await mount();
    expect(fixtures.field?.value).toBe(DRIVE);
    expect(container.querySelector('output')?.getAttribute('data-error')).toContain('Connect its drive, or press Save to make it again');
    // The same folder can be saved again, since that makes it.
    expect(button('Save')?.disabled).toBe(false);
    await submit();
    expect(fixtures.set).toHaveBeenCalledWith({ folder: DRIVE });
    expect(container.querySelector('output')?.getAttribute('data-error')).toBe('');
    expect(button('Save')?.disabled).toBe(true);
  });

  it("says when the folder's drive isn't responding", async () => {
    fixtures.settings = { folder: DRIVE, defaultFolder: OWN, chosen: true, available: false, problem: 'unresponsive' };
    await mount();
    expect(container.querySelector('output')?.getAttribute('data-error')).toContain("drive isn't responding");
  });

  it('keeps what is being typed when the settings refresh with the same folder', async () => {
    fixtures.settings = { folder: DRIVE, defaultFolder: OWN, chosen: true, available: true, problem: null };
    await mount();
    await type('/Volumes/Fast/wt');
    await act(async () => client.setQueryData(['worktrees-folder'], { ...fixtures.settings, available: false, problem: 'missing' }));
    await flush();
    expect(fixtures.field?.value).toBe('/Volumes/Fast/wt');
  });

  it("goes back to Ri's own folder", async () => {
    fixtures.settings = { folder: DRIVE, defaultFolder: OWN, chosen: true, available: true, problem: null };
    fixtures.set.mockResolvedValue({ folder: OWN, defaultFolder: OWN, chosen: false, available: true, problem: null });
    await mount();
    await act(async () => button("Use Ri's own folder")!.click());
    await flush();
    expect(fixtures.set).toHaveBeenCalledWith({ folder: null });
    expect(fixtures.success).toHaveBeenCalledWith('New chats put their worktrees in Ri’s own folder');
    expect(fixtures.field?.value).toBe('');
  });
});
