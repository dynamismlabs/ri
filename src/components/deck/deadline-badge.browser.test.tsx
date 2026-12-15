import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Page } from 'playwright-core';
import { browserFixture } from '@/test/fixtures/browser-fixture';
import { testTimeouts } from '@/test/fixtures/browser-timeouts';

// The Deck badge end to end (docs/deck-layout.md, "Deadlines badge"): the
// count on the top bar's Deck button and the phone's Deck tab, and handling
// deadlines from the deck's list (hide the badge, move a date, snooze).

let fixture: Awaited<ReturnType<typeof browserFixture>>;
const shots = process.env.RI_ARTIFACT_SCREENSHOTS ?? path.join(os.tmpdir(), 'ri-deadline-badge');

beforeAll(async () => {
  await fs.mkdir(shots, { recursive: true });
  fixture = await browserFixture(`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {TipProvider} from '@/components/ui/tip';
    import {TopHud} from '@/components/dashboard/top-hud';
    import {MobileLayout} from '@/components/mobile/mobile-layout';
    import {MobileTabBar} from '@/components/mobile/mobile-tab-bar';
    import {DeadlineBand} from '@/components/deck/deadline-band';
    const q=new URLSearchParams(location.search);
    document.documentElement.classList.toggle('dark',q.get('theme')==='dark');
    window.picked=[];window.updates=[];window.nav=[];
    const view=q.get('view');
    createRoot(document.getElementById('root')).render(<TipProvider>{view==='phone'
      ?<div className="flex h-dvh flex-col"><MobileLayout/><MobileTabBar/></div>
      :<div className="flex h-dvh flex-col"><TopHud/><div className="flex min-h-0 flex-1"><div className="flex-1"/><div data-testid="deck" className="w-[340px] border-l border-border">{view==='team'?null:<DeadlineBand/>}</div></div></div>}</TipProvider>);
  `, [{ name: 'deadline-badge', setup(build) {
    const stubs: Record<string, string> = {
      '@/hooks/use-tasks': `
        import {useSyncExternalStore} from 'react';
        import {applyDeadlinePatch} from '@/lib/deck/deadline-badge';
        const day=n=>{const d=new Date();d.setDate(d.getDate()+n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');};
        const row=(id,daysUntil,extra={})=>({id,title:id,daysUntil,overdue:daysUntil<0,dueToday:daysUntil===0,hardDeadline:day(daysUntil),status:'todo',areaId:null,parentId:null,blocked:false,blockedOn:null,resurfaceAfter:null,...extra});
        let data=[row('Pay the invoice',-3,{blocked:true,blockedOn:'blocker'}),row('Send the contract',-1,{status:'in_progress'}),row('File the return',0),row('Prepare next week',2)];
        const listeners=new Set();const emit=()=>listeners.forEach(fn=>fn());
        window.deadlineReads=0;window.day=day;
        window.setDeadlines=rows=>{data=rows;emit();};
        window.addDeadline=(id,daysUntil)=>{data=[...data,row(id,daysUntil)];emit();};
        export const useDeadlines=(_,opts={})=>{const on=opts.enabled!==false;if(on)window.deadlineReads++;const rows=useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>data);return {data:on?rows:undefined};};
        export const useUpdateDeadlineTask=()=>async(task,patch)=>{window.updates.push({id:task.id,...patch});data=applyDeadlinePatch(data,task.id,patch);emit();};
      `,
      '@/contexts/dashboard-context': `export const useDashboard=()=>({activeView:{kind:'execution',id:'chat'},mobileTab:'agents',activeSessionId:'chat',goHome:()=>window.nav.push('home'),showPanelTab:tab=>window.nav.push(tab),openExecution:()=>{},openTask:id=>window.picked.push(id),setMobileTab:()=>{},setActiveView:()=>{},setMobileCreateOpen:()=>{}});`,
      '@/components/home/home-context': `const team=()=>new URLSearchParams(location.search).get('view')==='team';export const useOptionalHomeContext=()=>({home:{kind:team()?'team':'personal'},capabilities:{privatePlanning:!team()},viewer:{}});export const useHomeStorageScope=()=>null;`,
      '@/components/team/team-context': `export const useOptionalTeam=()=>null;export const useTeamNav=()=>({show:()=>{}});`,
      '@/hooks/use-agents-tab-work': `export const useAgentsTabWork=()=>({counts:{blocked:0,working:0,unread:0}});`,
      './space-selector': `export const useConnectedTeams=()=>({data:[]});`,
      '@/hooks/use-latest-execution': `export const useLatestExecutionId=()=>null;`,
      './rail-status-pills': `export const RailStatusPills=()=>null;`,
      './rate-limits-pill': `export const RateLimitsPill=()=>null;`,
      './budget-warning-pill': `export const BudgetWarningPill=()=>null;`,
      './create-menu': `import React from 'react';export const CreateMenu=()=> <button>Create</button>;`,
      '@/components/calendar/work/work-hud-pill': `export const WorkHudPill=()=>null;`,
      '@/components/calendar/hud-day-button': `export const HudDayButton=()=>null;`,
      '@/components/desktop/desktop-nav-buttons': `export const DesktopNavButtons=()=>null;`,
      './scratchpad-pad': `export const ScratchpadPad=()=>null;`,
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
      const filter = new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
      build.onResolve({ filter }, (args) => name === './mobile-tab-bar' && !args.importer.includes('mobile-layout') ? undefined : ({ path: name, namespace: 'deadline-badge' }));
      build.onLoad({ filter, namespace: 'deadline-badge' }, () => ({ contents, loader: 'tsx', resolveDir: process.cwd() }));
    }
  } }], { css: true });
}, 90_000);

afterAll(async () => { await fixture?.close(); });

async function open(view: string, theme = 'light', width = 1280): Promise<Page> {
  const page = await fixture.browser.newPage({ viewport: { width, height: 760 } });
  testTimeouts(page, 5_000);
  await page.goto(`${fixture.url}/?view=${view}&theme=${theme}`);
  return page;
}

const deckButton = (page: Page) => page.locator('[data-slot="top-hud"]').getByRole('button', { name: /^Deck/ });
const ink = (page: Page, selector: string) => page.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor);
async function probe(page: Page, token: string) {
  return page.evaluate((value) => {
    const el = document.createElement('div');
    el.style.background = value;
    document.body.append(el);
    const color = getComputedStyle(el).backgroundColor;
    el.remove();
    return color;
  }, token);
}

it.each(['light', 'dark'])('puts the count on the Deck button, last in its group, with no deadlines chip (%s)', async (theme) => {
  const page = await open('hud', theme);
  try {
    const deck = deckButton(page);
    await deck.waitFor();
    expect(await deck.getAttribute('aria-label')).toBe('Deck, 2 overdue, 1 due today');
    const badge = deck.locator('[data-slot="deadline-count"]');
    expect(await badge.innerText()).toBe('3');
    expect(await ink(page, '[data-slot="deadline-count"]')).toBe(await probe(page, 'var(--danger)'));
    expect(await page.getByRole('button', { name: /^Deadlines:/ }).count()).toBe(0);
    // Deck sits after Scratchpad, at the group's end, and widens so the badge clears the icon.
    const order = await page.locator('.ri-button-group button').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
    expect(order.at(-1)).toBe('Deck, 2 overdue, 1 due today');
    expect(order.at(-2)).toBe('Scratchpad');
    const button = (await deck.boundingBox())!;
    const icon = (await deck.locator('svg').boundingBox())!;
    const count = (await badge.boundingBox())!;
    expect(button.width).toBeGreaterThanOrEqual(39);
    expect(count.x).toBeGreaterThanOrEqual(icon.x + icon.width - 1);
    const group = (await page.locator('.ri-button-group').boundingBox())!;
    await page.screenshot({ path: path.join(shots, `deck-badge-${theme}.png`), animations: 'disabled', clip: { x: group.x - 260, y: 0, width: group.width + 380, height: 44 } });
  } finally { await page.close(); }
});

it('turns amber when only due-today tasks count, and goes away with nothing due', async () => {
  const page = await open('hud');
  try {
    await deckButton(page).waitFor();
    await page.evaluate('window.setDeadlines([])');
    await page.evaluate(`window.addDeadline('Today only',0)`);
    await page.locator('[data-slot="deadline-count"]').waitFor();
    expect(await ink(page, '[data-slot="deadline-count"]')).toBe(await probe(page, 'var(--warning-ink)'));
    expect(await deckButton(page).getAttribute('aria-label')).toBe('Deck, 1 due today');
    await page.evaluate('window.setDeadlines([])');
    await page.getByRole('button', { name: 'Deck', exact: true }).waitFor();
    expect(await page.locator('[data-slot="deadline-count"]').count()).toBe(0);
  } finally { await page.close(); }
});

it('hides the badge on this device until a time, and brings it back when another task comes due', async () => {
  const page = await open('hud');
  try {
    await page.getByRole('button', { name: 'Hide badge', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Hide the Deck badge' });
    await panel.waitFor();
    const box = (await panel.boundingBox())!;
    await page.screenshot({ path: path.join(shots, 'hide-picker.png'), animations: 'disabled', clip: { x: box.x - 20, y: 40, width: 1280 - box.x + 20, height: box.y + box.height - 20 } });
    await panel.getByRole('button', { name: '1 hour' }).click();
    await panel.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Deck', exact: true }).waitFor();
    expect(await page.locator('[data-slot="deadline-count"]').count()).toBe(0);
    const hidden = page.getByRole('button', { name: /^Until .*: the Deck badge is hidden\. Change or show it$/ });
    await hidden.waitFor();
    expect(await hidden.innerText()).toMatch(/^Until /);
    const stored = JSON.parse((await page.evaluate(`localStorage.getItem('ri.deck.deadlineBadgeHide')`)) as string);
    expect(stored.taskIds.sort()).toEqual(['File the return', 'Pay the invoice', 'Send the contract']);
    expect(Date.parse(stored.until) - Date.now()).toBeGreaterThan(55 * 60_000);
    expect(await page.evaluate('window.updates')).toEqual([]);
    // The hidden state fits the narrow column beside the page.
    const column = (await page.getByTestId('deck').boundingBox())!;
    const control = (await hidden.boundingBox())!;
    expect(control.x + control.width).toBeLessThanOrEqual(column.x + column.width - 16);
    await page.screenshot({ path: path.join(shots, 'badge-hidden.png'), animations: 'disabled', clip: { x: 900, y: 0, width: 380, height: 120 } });

    // A task that wasn't counted when it was hidden brings the badge back at once.
    await page.evaluate(`window.addDeadline('New today',0)`);
    await page.getByRole('button', { name: 'Deck, 2 overdue, 2 due today' }).waitFor();
    await page.getByRole('button', { name: 'Hide badge', exact: true }).waitFor();

    // A typed time works too, and Show now undoes it.
    await page.getByRole('button', { name: 'Hide badge', exact: true }).click();
    const field = page.getByRole('textbox', { name: 'Hide the badge until' });
    await field.fill('soonish');
    await page.getByText('Not a time ahead').waitFor();
    await field.fill('2h');
    await page.getByText(/^Until .* · Enter to hide$/).waitFor();
    await field.press('Enter');
    await page.getByRole('button', { name: 'Deck', exact: true }).waitFor();
    await page.getByRole('button', { name: /: the Deck badge is hidden/ }).click();
    await page.getByRole('button', { name: 'Show now' }).click();
    await page.getByRole('button', { name: 'Deck, 2 overdue, 2 due today' }).waitFor();
    expect(await page.evaluate(`localStorage.getItem('ri.deck.deadlineBadgeHide')`)).toBeNull();
  } finally { await page.close(); }
});

it('snoozes a deadline from its row: off the badge, listed last and dimmed with its day', async () => {
  const page = await open('hud');
  try {
    const row = page.getByRole('listitem').filter({ hasText: 'File the return' });
    await row.hover();
    const snooze = row.getByRole('button', { name: 'Snooze' });
    const opacity = () => snooze.evaluate((el) => getComputedStyle(el).opacity);
    await expect.poll(opacity).toBe('1');
    await page.getByRole('listitem').filter({ hasText: 'Pay the invoice' }).hover();
    await expect.poll(opacity).toBe('0');
    await row.hover();
    await snooze.click();
    const picker = page.getByRole('dialog');
    await picker.getByRole('button', { name: /^Tomorrow/ }).waitFor();
    const box = (await picker.boundingBox())!;
    await page.screenshot({ path: path.join(shots, 'snooze-picker.png'), animations: 'disabled', clip: { x: 930, y: 40, width: 350, height: box.y + box.height - 20 } });
    await picker.getByRole('button', { name: /^Tomorrow/ }).click();
    await picker.waitFor({ state: 'hidden' });
    expect(await page.evaluate('window.updates')).toEqual([{ id: 'File the return', resurfaceAfter: await page.evaluate('window.day(1)') }]);
    await page.getByRole('button', { name: 'Deck, 2 overdue' }).waitFor();
    const rows = await page.locator('[data-testid="deck"] ul').first().locator('li').allInnerTexts();
    expect(rows.at(-1)).toContain('File the return');
    expect(rows.at(-1)).toMatch(/Snoozed until \w{3}, \w{3} \d+/);
    const snoozed = page.locator('li[data-snoozed]');
    expect(await snoozed.count()).toBe(1);
    expect(await snoozed.getByRole('button', { name: /^Snoozed until .*\. Change it$/ }).evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    await page.screenshot({ path: path.join(shots, 'deadlines-snoozed.png'), animations: 'disabled', clip: { x: 930, y: 40, width: 350, height: 330 } });
  } finally { await page.close(); }
});

it('moves a deadline from its date, and the rest of the row still opens the task', async () => {
  const page = await open('hud');
  try {
    const row = page.getByRole('listitem').filter({ hasText: 'Pay the invoice' });
    // The row's own text sits under the open-the-task layer: a click there opens it.
    await row.getByText('Blocked').click({ force: true });
    await row.getByText('Pay the invoice').click();
    expect(await page.evaluate('window.picked')).toEqual(['Pay the invoice', 'Pay the invoice']);
    await row.getByRole('button', { name: /^Deadline .*\. Move it$/ }).click();
    const picker = page.getByRole('dialog');
    await picker.getByRole('button', { name: /^Next week/ }).waitFor();
    // A late date opens on this month, ready to pick what's ahead.
    const month = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    await picker.getByText(month).waitFor();
    await picker.getByRole('button', { name: /^Next week/ }).click();
    await picker.waitFor({ state: 'hidden' });
    const [update] = (await page.evaluate('window.updates')) as { id: string; hardDeadline: string }[];
    expect(update.id).toBe('Pay the invoice');
    expect(new Date(`${update.hardDeadline}T12:00`).getDay()).toBe(1);
    await page.getByRole('button', { name: 'Deck, 1 overdue, 1 due today' }).waitFor();
    expect(await page.getByRole('button', { name: 'Upcoming (2)' }).count()).toBe(1);
    expect(await page.evaluate('window.picked')).toEqual(['Pay the invoice', 'Pay the invoice']);
  } finally { await page.close(); }
});

it('opens Home on the deck from a tablet, where there is no column beside', async () => {
  const page = await open('hud', 'light', 900);
  try {
    const deck = deckButton(page);
    await deck.waitFor();
    expect(await deck.getAttribute('aria-pressed')).toBeNull();
    await deck.click();
    expect(await page.evaluate('window.nav')).toEqual(['home', 'deck']);
  } finally { await page.close(); }
});

it.each([360, 390])('moves the phone count onto the Deck tab, with no row above the page (%ipx)', async (width) => {
  const page = await fixture.browser.newPage({ viewport: { width, height: 780 }, isMobile: true, hasTouch: true });
  testTimeouts(page, 5_000);
  try {
    await page.goto(`${fixture.url}/?view=phone`);
    await page.getByText('Active chat', { exact: true }).waitFor();
    const tab = page.getByRole('button', { name: 'Deck, 2 overdue, 1 due today' });
    await tab.waitFor();
    expect(await tab.innerText()).toContain('3');
    expect(await page.getByRole('button', { name: /^Deadlines:/ }).count()).toBe(0);
    const bar = (await page.getByRole('navigation', { name: 'Home' }).boundingBox())!;
    await page.screenshot({ path: path.join(shots, `phone-deck-tab-${width}.png`), animations: 'disabled', clip: { x: 0, y: bar.y - 8, width, height: bar.height + 8 } });
  } finally { await page.close(); }
});

it('keeps private deadline data out of a team', async () => {
  const page = await open('team');
  try {
    await page.locator('[data-slot="top-hud"]').waitFor();
    expect(await page.locator('[data-slot="deadline-count"]').count()).toBe(0);
    expect(await page.evaluate('window.deadlineReads')).toBe(0);
  } finally { await page.close(); }
});
