import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browserFixture } from '@/test/fixtures/browser-fixture';
import { testTimeouts } from '@/test/fixtures/browser-timeouts';

let fixture: Awaited<ReturnType<typeof browserFixture>>;
const shots = process.env.RI_ARTIFACT_SCREENSHOTS ?? path.join(os.tmpdir(), 'ri-deadlines');

beforeAll(async () => {
  await fs.mkdir(shots, { recursive: true });
  fixture = await browserFixture(`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {TipProvider} from '@/components/ui/tip';
    import {TopHud} from '@/components/dashboard/top-hud';
    import {MobileLayout} from '@/components/mobile/mobile-layout';
    import {DeadlineBand} from '@/components/deck/deadline-band';
    const q=new URLSearchParams(location.search);
    document.documentElement.classList.toggle('dark',q.get('theme')==='dark');
    window.picked=[];
    createRoot(document.getElementById('root')).render(<TipProvider><div className="flex h-dvh flex-col">{q.get('view')==='phone'?<MobileLayout/>:q.get('view')==='deck'?<DeadlineBand/>:<TopHud/>}</div></TipProvider>);
  `, [{ name: 'deadline-state', setup(build) {
    const stubs: Record<string, string> = {
      '@/hooks/use-tasks': `
        import {useSyncExternalStore} from 'react';
        const row=(id,daysUntil,extra={})=>({id,title:id,daysUntil,overdue:daysUntil<0,dueToday:daysUntil===0,hardDeadline:daysUntil<0?'2026-12-12':'2026-12-13',status:'todo',areaId:null,parentId:null,blocked:false,blockedOn:null,...extra});
        let data=[row('Pay the invoice',-1,{blocked:true,blockedOn:'blocker'}),row('Send the contract',-1,{status:'in_progress'}),row('File the return',0),row('Prepare next week',1)];
        const listeners=new Set();
        window.deadlineReads=0;
        window.setDeadlines=rows=>{data=rows;listeners.forEach(fn=>fn());};
        window.makeDeadlines=count=>window.setDeadlines([...Array.from({length:count},(_,i)=>row('Deadline '+(i+1),i<count-1?-1:0)),row('Later deadline',1)]);
        export const useDeadlines=()=>{window.deadlineReads++;return {data:useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>data)}};
      `,
      '@/contexts/dashboard-context': `export const useDashboard=()=>({activeView:{kind:'execution',id:'chat'},mobileTab:'agents',activeSessionId:'chat',goHome:()=>{},openExecution:()=>{},openTask:id=>window.picked.push(id)});`,
      '@/components/home/home-context': `export const useOptionalHomeContext=()=>({home:{kind:new URLSearchParams(location.search).has('team')?'team':'personal'}});`,
      '@/components/team/team-context': `export const useOptionalTeam=()=>new URLSearchParams(location.search).has('team')?{}:null;export const useTeamNav=()=>({show:()=>{}});`,
      './space-selector': `export const useConnectedTeams=()=>({data:[]});`,
      '@/hooks/use-latest-execution': `export const useLatestExecutionId=()=>null;`,
      './rail-status-pills': `export const RailStatusPills=()=>null;`,
      './rate-limits-pill': `export const RateLimitsPill=()=>null;`,
      './budget-warning-pill': `export const BudgetWarningPill=()=>null;`,
      './create-menu': `export const CreateMenu=()=>null;`,
      '@/components/calendar/work/work-hud-pill': `export const WorkHudPill=()=>null;`,
      '@/components/calendar/hud-day-button': `export const HudDayButton=()=>null;`,
      '@/components/desktop/desktop-nav-buttons': `export const DesktopNavButtons=()=>null;`,
      '@/components/scratchpad/scratchpad-host': `export const DeckBesideButton=()=>null;export const ScratchpadButton=()=>null;`,
      '@/components/dashboard/content-panel': `export const ContentPanel=()=>null;`,
      '@/components/executions/execution-view': `import React from 'react';export const ExecutionView=()=> <div>Active chat</div>;`,
      '@/components/agents/agent-view': `export const AgentView=()=>null;`,
      '@/components/apps/apps-shell': `export const AppsShell=()=>null;`,
      '@/components/skills/skill-view': `export const SkillView=()=>null;`,
      './mobile-agents-view': `export const MobileAgentsView=()=>null;`,
      './mobile-more-view': `export const MobileMoreView=()=>null;`,
      './mobile-tab-bar': `export const MobileTabBar=()=>null;`,
      './mobile-top-bar': `import React from 'react';export const MobileTopBar=()=> <header>Phone search</header>;`,
      './mobile-create-sheet': `export const MobileCreateSheet=()=>null;`,
      '@/components/workspaces/chat-search-store': `export const openChatSearch=()=>{};`,
    };
    for (const [name, contents] of Object.entries(stubs)) {
      build.onResolve({ filter: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }, () => ({ path: name, namespace: 'deadline-state' }));
      build.onLoad({ filter: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), namespace: 'deadline-state' }, () => ({ contents, loader: 'tsx', resolveDir: process.cwd() }));
    }
  } }], { css: true });
}, 60_000);

afterAll(async () => { await fixture?.close(); });

it.each(['light', 'dark'])('keeps both counts visible with the deck closed and opens the exact task (%s)', async theme => {
  const page = await fixture.browser.newPage({ viewport: { width: 1180, height: 700 } });
  testTimeouts(page, 5_000);
  try {
    await page.goto(`${fixture.url}/?theme=${theme}`);
    const trigger = page.getByRole('button', { name: 'Deadlines: 2 overdue · 1 due today' });
    await trigger.waitFor();
    expect(await trigger.innerText()).toBe('2 overdue · 1 due today');
    await trigger.focus();
    await page.keyboard.press('Enter');
    const list = page.getByRole('dialog', { name: 'Due and overdue tasks' });
    await list.waitFor();
    expect(await list.getByRole('listitem').count()).toBe(3);
    expect(await list.innerText()).toContain('Blocked');
    expect(await list.innerText()).toContain('In progress');
    expect(await list.innerText()).not.toContain('Prepare next week');
    const box = (await list.boundingBox())!;
    await page.screenshot({ path: path.join(shots, `deadlines-${theme}.png`), animations: 'disabled', clip: { x: box.x, y: 0, width: box.width, height: box.y + box.height + 8 } });
    await page.keyboard.press('Escape');
    await list.waitFor({ state: 'hidden' });
    expect(await trigger.evaluate(el => el === document.activeElement)).toBe(true);
    await trigger.click();
    await list.getByRole('button', { name: /File the return/ }).click();
    await list.waitFor({ state: 'hidden' });
    await expect.poll(() => page.evaluate('window.picked')).toEqual(['File the return']);
  } finally { await page.close(); }
});

it('updates counts, removes resolved urgency and reopens closed when new deadlines arrive', async () => {
  const page = await fixture.browser.newPage();
  testTimeouts(page, 5_000);
  try {
    await page.goto(fixture.url);
    await page.getByRole('button', { name: /^Deadlines:/ }).click();
    await page.evaluate('window.setDeadlines([])');
    await page.getByRole('button', { name: /^Deadlines:/ }).waitFor({ state: 'hidden' });
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.evaluate('window.setDeadlines([{id:"future",daysUntil:1,overdue:false}])');
    expect(await page.getByRole('button', { name: /^Deadlines:/ }).count()).toBe(0);
    await page.evaluate('window.makeDeadlines(1)');
    const trigger = page.getByRole('button', { name: 'Deadlines: 1 due today' });
    await trigger.waitFor();
    expect(await trigger.getAttribute('aria-expanded')).toBe('false');
    await trigger.click();
    await page.getByRole('dialog').getByRole('button', { name: /Deadline 1/ }).waitFor();
    await page.evaluate('window.makeDeadlines(10)');
    await page.getByRole('button', { name: 'Deadlines: 9 overdue · 1 due today' }).waitFor();
    expect(await page.getByRole('dialog').getByRole('listitem').count()).toBe(10);
  } finally { await page.close(); }
});

it.each([360, 390])('stays visible in a phone chat with no top bar or open deck (%ipx)', async width => {
  const page = await fixture.browser.newPage({ viewport: { width, height: 780 }, isMobile: true, hasTouch: true });
  testTimeouts(page, 5_000);
  try {
    await page.goto(`${fixture.url}/?view=phone`);
    await page.getByText('Active chat', { exact: true }).waitFor();
    expect(await page.getByText('Phone search', { exact: true }).count()).toBe(0);
    const trigger = page.getByRole('button', { name: 'Deadlines: 2 overdue · 1 due today' });
    await trigger.waitFor();
    expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await trigger.tap();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: path.join(shots, `deadlines-phone-${width}.png`), animations: 'disabled', clip: { x: 0, y: 0, width, height: box.y + box.height + 8 } });
    await dialog.getByRole('button', { name: /Pay the invoice/ }).tap();
    await expect.poll(() => page.evaluate('window.picked')).toEqual(['Pay the invoice']);
  } finally { await page.close(); }
});

it.each(['hud', 'phone'])('keeps private deadline data out of team views (%s)', async view => {
  const page = await fixture.browser.newPage();
  testTimeouts(page, 5_000);
  try {
    await page.goto(`${fixture.url}/?view=${view}&team=1`);
    await page.locator(view === 'phone' ? 'text=Active chat' : 'header').waitFor();
    expect(await page.getByRole('button', { name: /^Deadlines:/ }).count()).toBe(0);
    expect(await page.evaluate('window.deadlineReads')).toBe(0);
  } finally { await page.close(); }
});

it('shows every urgent deadline while upcoming deadlines can be expanded and collapsed', async () => {
  const page = await fixture.browser.newPage({ viewport: { width: 390, height: 780 } });
  testTimeouts(page, 5_000);
  try {
    await page.goto(`${fixture.url}/?view=deck`);
    await page.getByRole('heading', { name: 'Deadlines' }).waitFor();
    await page.evaluate('window.makeDeadlines(10)');
    await page.getByRole('button', { name: /Deadline 10/ }).waitFor();
    expect(await page.getByRole('button', { name: /^Deadline \d/ }).count()).toBe(10);
    expect(await page.getByRole('button', { name: /more overdue or due today/ }).count()).toBe(0);
    const upcoming = page.getByRole('button', { name: 'Upcoming (1)', exact: true });
    await upcoming.waitFor();
    expect(await upcoming.getAttribute('aria-expanded')).toBe('false');
    expect(await page.getByRole('button', { name: /Later deadline/ }).count()).toBe(0);
    expect(await page.getByRole('listitem').count()).toBe(10);
    await upcoming.click();
    await page.getByRole('button', { name: /Later deadline/ }).waitFor();
    await page.getByRole('button', { name: /Later deadline/ }).click();
    expect(await page.evaluate('window.picked')).toEqual(['Later deadline']);
    await upcoming.click();
    expect(await upcoming.getAttribute('aria-expanded')).toBe('false');
    expect(await page.getByRole('button', { name: /Later deadline/ }).count()).toBe(0);
    await page.evaluate('window.makeDeadlines(0)');
    await upcoming.waitFor();
    expect(await upcoming.getAttribute('aria-expanded')).toBe('false');
    expect(await page.getByRole('listitem').count()).toBe(0);
    await upcoming.click();
    await page.getByRole('button', { name: /Later deadline/ }).waitFor();
    expect(await page.getByRole('listitem').count()).toBe(1);
    await page.evaluate('window.setDeadlines([])');
    await page.getByRole('heading', { name: 'Deadlines' }).waitFor({ state: 'hidden' });
  } finally { await page.close(); }
});
