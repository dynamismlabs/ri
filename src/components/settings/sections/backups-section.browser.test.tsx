/**
 * Settings, Backups in a real browser: the status line, choosing a place,
 * backing up now, the recovery key, a check and showing a backup in the file
 * manager. The real section runs against an in-page fake of the backups router.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Page } from 'playwright-core';
import { browserFixture } from '@/test/fixtures/browser-fixture';

const shots = process.env.RI_ARTIFACT_SCREENSHOTS ?? path.join(os.tmpdir(), 'ri-backups-section');

let fixture: Awaited<ReturnType<typeof browserFixture>>;
beforeAll(async () => {
  fs.mkdirSync(shots, { recursive: true });
  fixture = await browserFixture(`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {Toaster} from 'sonner';
    import {TipProvider} from '@/components/ui/tip';
    import {BackupsSection} from '@/components/settings/sections/backups-section';
    const q=new URLSearchParams(location.search);
    document.documentElement.classList.toggle('dark',q.get('theme')==='dark');
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}><TipProvider><div data-settings-scroll style={{padding:16,maxWidth:680}}><BackupsSection/></div><Toaster/></TipProvider></QueryClientProvider>);
  `, [{ name: 'backups-state', setup(build) {
    const server = `
      const q=new URLSearchParams(location.search);
      const HOME='/Users/me/ri-backups', ICLOUD='/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Ri Backups';
      // Days from today, so "yesterday" and "tomorrow" read the same whenever this runs.
      const day=(d,h,m)=>{const t=new Date();t.setDate(t.getDate()+d);t.setHours(h,m,0,0);return t.toISOString();};
      const backup=(name,created,bytes,check=null)=>({name,dir:HOME+'/'+name,homeId:'h',root:'/Users/me/ri',createdAt:created,totalBytes:bytes,keyId:'k',check});
      const done={startedAt:day(-1,3,30),finishedAt:day(-1,3,34),ok:true,by:'schedule',bytes:5.2*1024**3,seconds:240,dir:HOME+'/ri-20261207-033000'};
      const has=q.get('backups')==='1';
      export const state=window.backupServer??={calls:[],key:'ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ23-4567-ABCD-EFGH-IJKL-MNOP-QRST',
        places:[{kind:'this-computer',label:'This computer',path:HOME,offComputer:false},{kind:'icloud',label:'iCloud Drive',path:ICLOUD,offComputer:true},{kind:'drive',label:'Backup Drive',path:'/Volumes/Backup Drive/Ri Backups',offComputer:true}],
        overview:{place:HOME,isDefaultPlace:true,placeChosen:false,keep:7,after:null,running:null,lastAttempt:has?done:null,lastSuccess:has?done:null,failingSince:null,nextAt:day(1,3,30),enabled:true,
          backups:has?[backup('ri-20261207-033000',day(-1,3,30),5.2*1024**3),backup('ri-20261206-033000',day(-2,3,30),5.1*1024**3,{at:day(-2,9,0),ok:true,problems:[]})]:[]}};
      export const later=(ms=120)=>new Promise(resolve=>setTimeout(resolve,ms));
      export const HOME_PLACE=HOME;`;
    const stubs: Record<string, string> = {
      '@/test/backup-server': server,
      '@/lib/trpc/client': `
        import {state,later,HOME_PLACE} from '@/test/backup-server';
        const options=(name,fn)=>(input,o={})=>({queryKey:[['backups',name],{type:'query'}],queryFn:fn,...o});
        const view=()=>structuredClone(state.overview);
        export const trpc={backups:{
          overview:{queryKey:()=>[['backups','overview'],{type:'query'}],queryOptions:options('overview',async()=>view())},
          places:{queryOptions:options('places',async()=>structuredClone(state.places))},
          recoveryKey:{queryOptions:options('recoveryKey',async()=>{state.calls.push(['recoveryKey']);return {key:state.key};})}}};
        export const trpcClient={backups:{
          setPlace:{mutate:async({folder})=>{state.calls.push(['setPlace',folder]);await later();
            if(folder&&!folder.startsWith('/'))throw new Error('Give the full path to a folder.');
            if(folder&&folder.startsWith('/Volumes/Gone'))throw new Error("/Volumes/Gone doesn't exist. If it's a drive, connect it first.");
            Object.assign(state.overview,{place:folder??HOME_PLACE,isDefaultPlace:folder===null,placeChosen:true});return view();}},
          setKeep:{mutate:async({keep})=>{state.calls.push(['setKeep',keep]);Object.assign(state.overview,{keep});return view();}},
          setAfter:{mutate:async({command})=>{state.calls.push(['setAfter',command]);Object.assign(state.overview,{after:command});return view();}},
          backUpNow:{mutate:async()=>{state.calls.push(['backUpNow']);const started=new Date().toISOString();
            state.overview.running={pid:1,startedAt:started,kind:'backup',by:'person'};
            setTimeout(()=>{const run={startedAt:started,finishedAt:new Date().toISOString(),ok:true,by:'person',bytes:5.3*1024**3,seconds:2,dir:'x'};
              Object.assign(state.overview,{running:null,lastAttempt:run,lastSuccess:run});
              state.overview.backups.unshift({name:'ri-20261208-100000',dir:'x',homeId:'h',root:'/Users/me/ri',createdAt:started,totalBytes:5.3*1024**3,keyId:'k',check:null});},600);
            return {started:true};}},
          check:{mutate:async({name})=>{state.calls.push(['check',name]);state.overview.running={pid:1,startedAt:new Date().toISOString(),kind:'check',by:'person',target:name};
            setTimeout(()=>{state.overview.running=null;const b=state.overview.backups.find(b=>b.name===name);b.check={at:new Date().toISOString(),ok:true,problems:[]};},600);return {started:true};}},
          reveal:{mutate:async(input,opts)=>{state.calls.push(['reveal',input.name??null,opts?.context?.headers?.['x-ri-host']??null]);return {ok:true};}}}};`,
      '@/lib/api/client': 'export const apiErrorText=error=>error instanceof Error?error.message:String(error);',
      '@/lib/api/fs': "export const clientIsHost=()=>new URLSearchParams(location.search).get('host')!=='0';",
    };
    const filter = new RegExp(`^(?:${Object.keys(stubs).map(key => key.replace(/[/@-]/g, '\\$&')).join('|')})$`);
    build.onResolve({ filter }, args => ({ path: args.path, namespace: 'backups-state' }));
    build.onLoad({ filter: /.*/, namespace: 'backups-state' }, args => ({ loader: 'js', contents: stubs[args.path], resolveDir: process.cwd() }));
  } }], { css: true });
}, 120_000);
afterAll(async () => { await fixture?.close(); });

async function open(params: Record<string, string> = {}, width = 680, theme = 'light'): Promise<Page> {
  const page = await fixture.browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(3000);
  page.on('pageerror', error => { throw error; });
  // Headless Chromium has no clipboard to grant, so keep what's copied.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } });
  });
  await page.goto(`${fixture.url}/?${new URLSearchParams({ theme, ...params })}`);
  await page.getByRole('radiogroup', { name: 'Where backups go' }).waitFor();
  return page;
}

type Server = { calls: unknown[][]; overview: { place: string; placeChosen: boolean } };
const server = (page: Page) => page.evaluate(() => (window as unknown as { backupServer: Server }).backupServer);
const statusLine = (page: Page) => page.getByRole('status').first().textContent();
const checked = (page: Page) => page.getByRole('radiogroup', { name: 'Where backups go' }).locator('[aria-checked="true"]').textContent();

it('says plainly that backups on this computer die with it, and fits light, dark and narrow', async () => {
  for (const [width, theme] of [[680, 'light'], [680, 'dark'], [360, 'light']] as const) {
    const page = await open({}, width, theme);
    try {
      expect(await statusLine(page)).toMatch(/^No backups yet\. The first one runs .*, or back up now\.$/);
      await page.getByText('Your backups stay on this computer. If its disk dies, they go with it.').waitFor();
      expect(await checked(page)).toContain('This computer');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: path.join(shots, `default-${width}-${theme}.png`), fullPage: true });
    } finally { await page.close(); }
  }
});

it('sends backups to a place it offers, and keeping them here counts as a choice', async () => {
  const page = await open({ backups: '1' });
  try {
    expect(await statusLine(page)).toMatch(/^Last backup yesterday at 3:34.*, 5\.2 GB, saved to this computer\.$/);
    await page.getByRole('radio', { name: /iCloud Drive/ }).click();
    await page.getByText('Backups now go to iCloud Drive').waitFor();
    await expect.poll(() => statusLine(page)).toMatch(/saved to iCloud Drive\.$/);
    expect(await page.getByText('Your backups stay on this computer.').count()).toBe(0);
    expect(await checked(page)).toContain('iCloud Drive');
    await page.screenshot({ path: path.join(shots, 'icloud.png'), fullPage: true });

    await page.getByRole('radio', { name: /^This computer/ }).click();
    await expect.poll(async () => (await server(page)).overview).toMatchObject({ place: '/Users/me/ri-backups', placeChosen: true });
    // Chosen now, so the offer to keep them here goes away while the warning stays.
    await page.getByText('Your backups stay on this computer.').waitFor();
    expect(await page.getByRole('button', { name: 'Keep them on this computer' }).count()).toBe(0);
    expect((await server(page)).calls).toEqual([
      ['setPlace', '/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Ri Backups'],
      ['setPlace', null],
    ]);
  } finally { await page.close(); }
});

it("saves another folder, and shows why a folder won't do", async () => {
  const page = await open();
  try {
    await page.getByRole('radio', { name: /Another folder/ }).click();
    const folder = page.getByRole('textbox', { name: 'Folder' });
    await folder.fill('/Volumes/Gone/Ri Backups');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText("/Volumes/Gone doesn't exist. If it's a drive, connect it first.").waitFor();
    await folder.fill('/Volumes/NAS/Ri Backups');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('Backups now go to /Volumes/NAS/Ri Backups').waitFor();
    expect(await checked(page)).toContain('Another folder');
    expect(await folder.inputValue()).toBe('/Volumes/NAS/Ri Backups');
  } finally { await page.close(); }
});

it('backs up now, follows the run, and lists the new backup', async () => {
  const page = await open({ backups: '1' });
  try {
    await page.getByRole('button', { name: 'Back up now' }).click();
    await expect.poll(() => statusLine(page)).toMatch(/^(Starting a backup|Backing up now)\.$/);
    expect(await page.getByRole('button', { name: 'Backing up…' }).isDisabled()).toBe(true);
    await expect.poll(() => statusLine(page), { timeout: 8000 }).toMatch(/^Last backup today at .*, 5\.3 GB, saved to this computer\.$/);
    expect(await page.getByRole('listitem').count()).toBe(3);
    expect(await page.getByRole('button', { name: 'Back up now' }).isEnabled()).toBe(true);
  } finally { await page.close(); }
});

it('checks a backup and says it would restore', async () => {
  const page = await open({ backups: '1' });
  try {
    const newest = page.getByRole('listitem').first();
    await newest.getByRole('button', { name: 'Check' }).click();
    await expect.poll(() => newest.textContent(), { timeout: 8000 }).toMatch(/Checked today at .*, it would restore/);
    // The older one was checked before.
    expect(await page.getByRole('listitem').nth(1).textContent()).toMatch(/Checked \w+, \w+ \d+ at 9:00/);
    expect((await server(page)).calls).toEqual([['check', 'ri-20261207-033000']]);
  } finally { await page.close(); }
});

it('keeps the recovery key hidden until asked, and copies it', async () => {
  const page = await open();
  try {
    expect((await server(page)).calls).toEqual([]);
    expect(await page.getByText('ABCD-EFGH').count()).toBe(0);
    await page.getByRole('button', { name: 'Show' }).click();
    await page.getByText('ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ23-4567-ABCD-EFGH-IJKL-MNOP-QRST').waitFor();
    await page.getByRole('button', { name: 'Copy' }).click();
    await page.getByText('Recovery key copied').waitFor();
    expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe('ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ23-4567-ABCD-EFGH-IJKL-MNOP-QRST');
    await page.getByRole('button', { name: 'Hide' }).click();
    expect(await page.getByText('ABCD-EFGH').count()).toBe(0);
  } finally { await page.close(); }
});

it('keeps how many and the cloud command', async () => {
  const page = await open();
  try {
    await page.getByRole('combobox', { name: 'Keep' }).click();
    await page.getByRole('option', { name: '14 backups' }).click();
    await page.getByRole('button', { name: 'Cloud storage' }).click();
    await page.getByRole('textbox', { name: 'After each backup, run' }).fill('rclone sync "$RI_BACKUP_PLACE" b2:bucket/ri');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('Saved. It runs after the next backup.').waitFor();
    expect(await page.getByRole('link', { name: 'Send backups to cloud storage' }).getAttribute('href')).toBe('https://ri.app/docs/guides/cloud-backups');
    await page.screenshot({ path: path.join(shots, 'cloud.png'), fullPage: true });
    expect((await server(page)).calls).toEqual([['setKeep', 14], ['setAfter', 'rclone sync "$RI_BACKUP_PLACE" b2:bucket/ri']]);
  } finally { await page.close(); }
});

it('shows backups in the file manager only on the computer running Ri', async () => {
  let page = await open({ backups: '1' });
  try {
    await page.getByRole('button', { name: /^(Reveal in Finder|Show in Files|Show in Explorer)$/ }).first().click();
    await page.getByRole('listitem').first().getByRole('button', { name: /^(Reveal in Finder|Show in Files|Show in Explorer)$/ }).click();
    await expect.poll(async () => (await server(page)).calls).toEqual([['reveal', null, '1'], ['reveal', 'ri-20261207-033000', '1']]);
  } finally { await page.close(); }
  page = await open({ backups: '1', host: '0' });
  try {
    expect(await page.getByRole('button', { name: /^(Reveal in Finder|Show in Files|Show in Explorer)$/ }).count()).toBe(0);
  } finally { await page.close(); }
});
