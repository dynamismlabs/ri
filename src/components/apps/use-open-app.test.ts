import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/mcp-apps/catalog', () => ({ connectedAppsQuery: () => ({ queryKey: ['connected'] }) }));
const { openAppRoute } = await import('./use-open-app');

describe('opening a connected app', () => {
  const app = { id: 'crm', available: true, entrypoints: [{ name: 'open_crm' }, { name: 'open_pipeline' }] };
  it('opens its first screen of its own', () => {
    expect(openAppRoute('crm', [app])).toBe('~connected/crm?open=open_crm');
  });
  it('opens its page when it has no screen, can’t open now, or isn’t listed yet', () => {
    expect(openAppRoute('crm', [{ ...app, entrypoints: [] }])).toBe('~connected/crm');
    expect(openAppRoute('crm', [{ ...app, available: false }])).toBe('~connected/crm');
    expect(openAppRoute('crm', undefined)).toBe('~connected/crm');
  });
});
