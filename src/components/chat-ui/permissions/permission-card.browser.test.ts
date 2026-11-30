import { afterAll, beforeAll, expect, it } from 'vitest';
import { browserFixture } from '@/test/fixtures/browser-fixture';

let fixture: Awaited<ReturnType<typeof browserFixture>>;
beforeAll(async () => {
  fixture = await browserFixture(`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {PermissionCard} from './src/components/chat-ui/permissions/permission-card';
    createRoot(document.getElementById('root')).render(<main style={{maxWidth:600,margin:'20px auto',padding:16}}>
      <PermissionCard sessionId="chat" pending={{kind:'permission',requestId:'permission',sessionId:'chat',toolUseId:'tool',toolName:'Bash',input:{command:'pnpm test'},title:'Run the tests',description:null,createdAt:''}}/>
    </main>);
  `, [{ name: 'permission-card-state', setup(build) {
    build.onResolve({ filter: /^@\/hooks\/use-execution$/ }, () => ({ path: 'permission-state', namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'tsx', resolveDir: process.cwd(), contents: `
      import {useState} from 'react';
      const params=new URLSearchParams(location.search);
      export const useSession=()=>({data:{harness:params.get('harness')||'claude',permissionMode:'ask',surfaceKind:params.has('review')?'result_review':null}});
      export function useResolvePendingInput(){
        const [variables,setVariables]=useState();
        return {isPending:!!variables,isError:false,variables,mutate(value){window.lastPermissionAnswer=value;setVariables(value)}};
      }
    ` }));
  } }], { css: true });
}, 120_000);
afterAll(async () => { await fixture?.close(); });

for (const width of [360, 960]) {
  it(`names the harness and mode and enables Auto with one click at ${width}px`, async () => {
    const page = await fixture.browser.newPage({ viewport: { width, height: 800 } });
    try {
      await page.goto(fixture.url);
      await page.getByText('Claude Code requests permission', { exact: true }).waitFor();
      expect(await page.getByText('Current mode: Ask', { exact: true }).isVisible()).toBe(true);
      expect(await page.getByRole('button', { name: 'Allow once', exact: true }).isVisible()).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.getByRole('button', { name: 'Turn on Auto', exact: true }).click();
      expect(await page.evaluate(() => (window as unknown as {lastPermissionAnswer: unknown}).lastPermissionAnswer))
        .toEqual({ requestId: 'permission', body: { allow: true, enableAutoMode: true } });
      expect(await page.getByRole('button', { name: 'Turning on Auto…' }).isDisabled()).toBe(true);
      expect(await page.getByRole('button', { name: 'Allow once', exact: true }).isDisabled()).toBe(true);
    } finally { await page.close(); }
  });
}

it('keeps allowing once separate from Auto and keeps assigned reviews locked', async () => {
  const page = await fixture.browser.newPage();
  try {
    await page.goto(`${fixture.url}/?harness=codex`);
    await page.getByText('Codex requests permission', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Allow once', exact: true }).click();
    expect(await page.evaluate(() => (window as unknown as {lastPermissionAnswer: unknown}).lastPermissionAnswer))
      .toEqual({ requestId: 'permission', body: { allow: true } });
    await page.goto(fixture.url);
    await page.getByRole('button', { name: 'Deny', exact: true }).click();
    await page.getByRole('textbox', { name: 'Reason for declining' }).fill('Use Read instead');
    await page.getByRole('button', { name: 'Send deny', exact: true }).click();
    expect(await page.evaluate(() => (window as unknown as {lastPermissionAnswer: unknown}).lastPermissionAnswer))
      .toEqual({ requestId: 'permission', body: { allow: false, message: 'Use Read instead' } });
    await page.goto(`${fixture.url}/?review`);
    await page.getByRole('button', { name: 'Allow once', exact: true }).waitFor();
    expect(await page.getByRole('button', { name: 'Turn on Auto', exact: true }).count()).toBe(0);
  } finally { await page.close(); }
});
