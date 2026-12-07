import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

await vi.hoisted(async () => {
  const { parseHTML } = await import('linkedom');
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
});

const mocks = vi.hoisted(() => ({ list: vi.fn(), identity: vi.fn(), personal: vi.fn(), logo: null as string | null, assign: vi.fn(), settings: vi.fn(), home: null as { home: { id: string; kind: 'personal' | 'team'; name: string; color?: string | null } } | null }));
vi.mock('@/lib/spaces/my-ri-client', () => ({ myRiClient: { spaces: { list: { query: mocks.list }, identity: { query: mocks.identity }, personalContext: { query: mocks.personal } } } }));
vi.mock('@/lib/spaces/client-cache', () => ({ teamConnectionsKey: () => ['teams'], teamIdentityKey: (id: string) => ['team-identity', id], myRiContextKey: () => ['my-ri'] }));
vi.mock('@/hooks/use-user-state', () => ({ useCoordinatorIdentity: () => ({ imageUrl: mocks.logo }) }));
vi.mock('@/components/home/home-context', () => ({ useOptionalHomeContext: () => mocks.home }));
import { SpaceSelector } from './space-selector';

let root: Root;
let qc: QueryClient;
let storage: Map<string, string>;
const teamId = 'team-fixture';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.home = null;
  mocks.logo = null;
  mocks.identity.mockResolvedValue({ logoFileName: null });
  mocks.personal.mockResolvedValue({ home: { id: 'my-ri', kind: 'personal', name: 'Trey', color: null } });
  const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  for (const name of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'CustomEvent', 'Event', 'MutationObserver']) {
    vi.stubGlobal(name, name === 'window' ? window : name === 'document' ? document : window[name as keyof typeof window]);
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({ display: element.style.display || 'block', visibility: 'visible', position: 'static', direction: 'ltr', overflow: 'visible', overflowX: 'visible', overflowY: 'visible', getPropertyValue: () => '' }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { pathname: `/space/${teamId}`, search: '?view=notes', assign: mocks.assign } });
  document.documentElement.dataset.riSpace = teamId;
  storage = new Map([['ri:space-nav:my-ri', '/?view=tasks']]);
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  mocks.list.mockResolvedValue([{ id: teamId, name: 'Team Huffine', status: 'active' }]);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await settle();
  qc.clear();
  vi.unstubAllGlobals();
});
async function settle() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); }
async function render(variant: 'wide' | 'collapsed' | 'phone') {
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, createElement(SpaceSelector, { variant, onOpenSettings: mocks.settings }))));
  await settle();
}
async function openMenu() {
  const trigger = document.querySelector<HTMLButtonElement>('[aria-label$="Switch space"]')!;
  expect(trigger).not.toBeNull();
  await act(async () => trigger.dispatchEvent(Object.assign(new window.Event('pointerdown', { bubbles: true }), { button: 0, ctrlKey: false, pointerType: 'mouse' })));
  await settle();
}

it.each(['wide', 'collapsed', 'phone'] as const)('switches back to My Ri from the %s selector', async variant => {
  await render(variant);
  await openMenu();
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent === 'My Ri');
  expect(item, document.body.innerHTML).toBeDefined();
  await act(async () => item!.click());
  expect(mocks.assign).toHaveBeenCalledWith('/?view=tasks');
  expect(storage.get(`ri:space-nav:${teamId}`)).toBe(`/space/${teamId}?view=notes`);
});

it.each(['wide', 'collapsed', 'phone'] as const)('shows only the authenticated standalone Home in the %s selector', async variant => {
  delete document.documentElement.dataset.riSpace;
  mocks.home = { home: { id: 'canonical-team', kind: 'team', name: 'Team Huffine' } };
  await render(variant);
  expect(mocks.list).not.toHaveBeenCalled();
  await openMenu();
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map(item => {
    const text = item.cloneNode(true) as HTMLElement;
    text.querySelectorAll('[aria-hidden]').forEach(child => child.remove());
    return text.textContent?.trim();
  })).toEqual(['Team Huffine', 'Team settings']);
  expect(document.body.textContent).not.toMatch(/My Ri|Join a team|Create a team/);
  await act(async () => items[1]!.click());
  expect(mocks.settings).toHaveBeenCalledOnce();
  expect(mocks.assign).not.toHaveBeenCalled();
});

it('keeps personal Ri without connected teams free of setup controls', async () => {
  delete document.documentElement.dataset.riSpace;
  mocks.home = { home: { id: 'personal', kind: 'personal', name: 'My Ri' } };
  mocks.list.mockResolvedValue([]);
  await render('wide');
  expect(document.querySelector('[aria-label$="Switch space"]')).toBeNull();
});


it('loads an unselected Team logo from its own attachment store while viewing personal Ri', async () => {
  delete document.documentElement.dataset.riSpace;
  mocks.home = { home: { id: 'personal', kind: 'personal', name: 'My Ri' } };
  mocks.logo = '/api/attachments/personal-agent.png';
  mocks.identity.mockResolvedValue({ logoFileName: 'company.svg' });
  await render('wide');
  expect(mocks.identity).not.toHaveBeenCalled();
  await openMenu();
  expect(mocks.identity).toHaveBeenCalledWith({ id: teamId });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('Team Huffine'))!;
  expect(item.querySelector('img')?.getAttribute('src')).toBe(`/api/space/${teamId}/attachments/company.svg`);
  expect(document.querySelector('[aria-label$="Switch space"] img')).toBeNull();
});

it('uses the selected Team live logo and loads other Teams independently', async () => {
  mocks.home = { home: { id: teamId, kind: 'team', name: 'Team Huffine' } };
  mocks.logo = `/api/space/${teamId}/attachments/current.svg`;
  mocks.list.mockResolvedValue([{ id: teamId, name: 'Team Huffine', status: 'active' }, { id: 'other', name: 'Other Team', status: 'active' }]);
  mocks.identity.mockResolvedValue({ logoFileName: 'other.svg' });
  await render('wide');
  await openMenu();
  expect(mocks.identity).toHaveBeenCalledTimes(1);
  expect(mocks.identity).toHaveBeenCalledWith({ id: 'other' });
  const sources = [...document.querySelectorAll<HTMLImageElement>('[role="menuitem"] img')].map(image => image.getAttribute('src'));
  expect(sources).toEqual([mocks.logo, '/api/space/other/attachments/other.svg']);
});

it.each(['no logo', 'offline'] as const)('keeps the Team selectable with initials when it has %s', async state => {
  delete document.documentElement.dataset.riSpace;
  if (state === 'offline') mocks.identity.mockRejectedValue(new Error('Offline'));
  await render('wide');
  await openMenu();
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('Team Huffine'))!;
  expect(item.querySelector('img')).toBeNull();
  expect(item.querySelector('[aria-hidden]')?.textContent).toBe('T');
  await act(async () => item.click());
  expect(mocks.assign).toHaveBeenCalledWith(`/space/${teamId}`);
});

it("draws each space in its color: My Ri's from My Ri, the open team's live, others as last read, a personal pick over all", async () => {
  mocks.home = { home: { id: teamId, kind: 'team', name: 'Team Huffine', color: '#2fb67c' } };
  mocks.personal.mockResolvedValue({ home: { id: 'my-ri', kind: 'personal', name: 'Trey', color: '#8b6cf0' } });
  mocks.list.mockResolvedValue([
    { id: teamId, name: 'Team Huffine', status: 'active', teamColor: '#e8664f', colorOverride: null },
    { id: 'other', name: 'Other Team', status: 'active', teamColor: '#22b5c9', colorOverride: '#f2a93b' },
  ]);
  await render('phone');
  const trigger = document.querySelector<HTMLElement>('[aria-label$="Switch space"]')!;
  // On the phone the button is the mark, filled with the color. The menu names every space.
  expect(trigger.getAttribute('aria-label')).toBe('Space: Team Huffine. Switch space');
  expect(trigger.textContent).toBe('T');
  expect(trigger.getAttribute('data-space-color')).toBe('#2fb67c');
  expect(trigger.style.getPropertyValue('--control-fill')).toBe('#2fb67c');
  expect(trigger.querySelector('[data-space-color]')).toBeNull();
  await openMenu();
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.slice(0, 3).map(item => item.querySelector('[data-space-color]')?.getAttribute('data-space-color') ?? null)).toEqual(['#8b6cf0', '#2fb67c', '#f2a93b']);
  expect(mocks.personal).toHaveBeenCalledOnce();
  // Colors opens My Ri's Settings, Teams, where they're picked.
  const colors = items.find(item => item.textContent?.trim() === 'Colors')!;
  await act(async () => colors.click());
  expect(mocks.assign).toHaveBeenCalledWith('/?settings=teams');
});

it("keeps the plain marks, and asks My Ri nothing, when nobody picked a color", async () => {
  delete document.documentElement.dataset.riSpace;
  mocks.home = { home: { id: 'personal', kind: 'personal', name: 'My Ri', color: null } };
  await render('wide');
  await openMenu();
  expect(document.querySelectorAll('[data-space-color]')).toHaveLength(0);
  expect(mocks.personal).not.toHaveBeenCalled();
});
