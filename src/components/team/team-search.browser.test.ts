import { afterAll, beforeAll, expect, it } from 'vitest';
import { browserFixture } from '@/test/fixtures/browser-fixture';
import { testTimeouts } from '@/test/fixtures/browser-timeouts';
const enabled = process.env.RI_SPACES_BROWSER_TEST === '1';
let fixture: Awaited<ReturnType<typeof browserFixture>>;
beforeAll(async () => {
  if (!enabled) return;
  fixture = await browserFixture(`
    import React from'react';import{createRoot}from'react-dom/client';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';import{TeamSearch}from'./src/components/team/team-search';
    window.selected=[];window.openPanels=[];window.chatReads=[];createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><TeamSearch/></QueryClientProvider>);
  `, [{ name:'team-search-data', setup(b) {
    const modules: Record<string,string> = {
      'team-context': `export const useTeam=()=>({member:{id:'me'}});export const useTeamNav=()=>({panel:'search',openPanel:panel=>window.openPanels.push(panel),openTask:id=>window.selected.push(['task',id]),openNote:id=>window.selected.push(['note',id]),openChat:id=>window.selected.push(['chat',id]),show:id=>window.selected.push(['view',id])});`,
      'use-search': `export const useSearch=(query,mode,kind,type,period)=>({data:query||(query!==null&&period&&period!=='any')?[{id:'task',entityType:'task',title:'Task result',createdAt:'2026-10-20'}, {id:'note',entityType:'note',title:kind==='decision'?'Decision result':'Note result',kind:kind||'note',createdAt:'2026-10-20'}]:[],isFetching:false});`,
      'use-recents': `export const useRecents=()=>({data:[{id:'recent',entityType:'task',title:'Recent shared task',hasBody:false},{id:'recent-note',entityType:'note',title:'Recent shared note',hasBody:true}]});`,
      'use-tasks': `export const useCreateTask=()=>({mutateAsync:async()=>({id:'new-task'})});`,
      'use-notes': `export const useCreateNote=()=>({mutateAsync:async()=>({id:'new-note'})});`,
      'trpc/client': `export const trpc={team:{ai:{searchChats:{queryOptions:input=>({queryKey:['chat-search',input],queryFn:async()=>{window.chatReads.push(input.query);window.chatPeriods=[...(window.chatPeriods??[]),input.period??null];return []}})}}}};`,
      'space-selector': `export const useConnectedTeams=()=>({data:[]});`,
    };
    for(const[name,contents]of Object.entries(modules)){b.onResolve({filter:new RegExp('/'+name+'$')},()=>({path:name,namespace:'search-data'}));b.onLoad({filter:new RegExp('^'+name+'$'),namespace:'search-data'},()=>({contents,loader:'tsx',resolveDir:process.cwd()}));}
  }}]);
},120000);
afterAll(async () => { await fixture?.close(); });
it.skipIf(!enabled)('uses shared prefixes, recents, keyboard commands and Home destinations', async () => {
  const page = await fixture.browser.newPage();testTimeouts(page, 8000);page.on('pageerror', error => console.error(error.message));
  try {
    await page.goto(fixture.url);
    await page.getByText('Recent shared task',{exact:true}).waitFor();
    const search = page.getByRole('combobox');
    await search.fill('task: result');
    await page.getByText('Task result',{exact:true}).waitFor();
    expect(await page.getByText('Note result',{exact:true}).count()).toBe(0);
    await search.fill('decision: result');
    await page.getByText('Decision result',{exact:true}).waitFor();
    expect(await page.getByText('Task result',{exact:true}).count()).toBe(0);
    await search.fill('> create task');
    await page.getByText('Create task',{exact:true}).waitFor();
    await search.press('Enter');
    await expect.poll(() => page.evaluate('window.selected')).toContainEqual(['task','new-task']);
    await page.getByText('Recent shared task',{exact:true}).click();
    await expect.poll(() => page.evaluate('window.selected')).toContainEqual(['task','recent']);
  } finally { await page.close(); }
}, 30_000);


it.skipIf(!enabled)('opens on Tasks from the task entry, filters recent notes and leaves general keyboard search unfiltered', async () => {
  const page = await fixture.browser.newPage();testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    const search = page.getByRole('combobox');
    const filters = page.getByRole('group', { name: 'Search in' });
    await page.getByText('Recent shared note', { exact: true }).waitFor();
    expect(await filters.getByRole('button').allInnerTexts()).toEqual(['All', 'Tasks', 'Notes', 'Decisions', 'Chats', 'Commands']);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('open-search', { detail: { initialQuery: 'task: ' } })));
    await expect.poll(() => filters.locator('[aria-pressed="true"]').innerText()).toBe('Tasks');
    expect(await search.inputValue()).toBe('');
    expect(await page.getByText('Recent shared note', { exact: true }).count()).toBe(0);
    await page.getByText('Recent shared task', { exact: true }).waitFor();
    await search.fill('task: result');
    await page.getByText('Task result', { exact: true }).waitFor();
    expect(await page.getByText('Note result', { exact: true }).count()).toBe(0);
    expect(await page.evaluate('window.chatReads')).toEqual([]);
    // Chats searches the team's chats only, with the same words.
    await filters.getByRole('button', { name: 'Chats' }).click();
    await expect.poll(() => page.evaluate('window.chatReads')).toEqual(['result']);
    expect(await page.getByText('Task result', { exact: true }).count()).toBe(0);
    await page.keyboard.press('ControlOrMeta+k');
    await expect.poll(() => search.inputValue()).toBe('');
    expect(await filters.locator('[aria-pressed="true"]').innerText()).toBe('All');
    await page.getByText('Recent shared note', { exact: true }).waitFor();
    expect(await page.evaluate('window.openPanels')).toEqual(['search', 'search']);
  } finally { await page.close(); }
}, 30_000);

it.skipIf(!enabled)('passes the time to chats only once one is picked, and the Chats filter never claims there is nothing new', async () => {
  const page = await fixture.browser.newPage();testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    const search = page.getByRole('combobox');
    await search.fill('result');
    // A team on an older Ri doesn't know the option, so any time leaves it out. Its results have no changedAt either.
    await page.getByText(/^Oct (19|20)(, \d{4})?$/).first().waitFor();
    await expect.poll(() => page.evaluate('window.chatPeriods')).toEqual([null]);
    await page.getByRole('button', { name: /^Time:/ }).click();
    await page.getByRole('menuitemradio', { name: /Past month/ }).click();
    await expect.poll(() => page.evaluate('window.chatPeriods')).toEqual([null, 'month']);
    await search.fill('');
    await page.getByText('Task result',{exact:true}).waitFor();
    await page.getByRole('button', { name: 'Chats' }).click();
    await page.getByText('Type to search chats',{exact:true}).waitFor();
    expect(await page.getByText(/Nothing new/).count()).toBe(0);
  } finally { await page.close(); }
}, 30_000);
