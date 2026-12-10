/**
 * The plan box at the end of the chat (docs/chat-sessions.md, "The plan box"),
 * drawn by the real component in a real browser: whether you need to reply,
 * then the plan, the subagents and the commands left running in their own
 * sections, blue only on what is running, and a subagent opening beside the
 * chat.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Page } from 'playwright-core';
import { browserFixture } from '@/test/fixtures/browser-fixture';

let fixture: Awaited<ReturnType<typeof browserFixture>>;
beforeAll(async () => {
  fixture = await browserFixture(`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {TipProvider} from './src/components/ui/tip';
    import {trpc} from './src/lib/trpc/client';
    import {PlanBox} from './src/components/chat-ui/activity/plan-box';
    const params=new URLSearchParams(location.search);
    document.documentElement.classList.toggle('dark',params.get('theme')==='dark');
    const ago=(m)=>new Date(Date.now()-m*60000).toISOString();
    const titles=['Find why late events land on the next day','Group events by your local day','Run the calendar tests and open the PR','Review the fix','Fold in what the reviews find','Hand PR #412 to you'];
    const plan=(id,m,under)=>({id,createdAt:ago(m),source:'system',content:'plan',raw:{steps:titles.map((title,i)=>({id:String(i+1),title,activeTitle:null,status:i<under?'completed':i===under?'in_progress':'pending'})),explanation:null}});
    const task=(id,m,fields)=>({id:id+'-'+m,createdAt:ago(m),source:'system',content:'background_task',raw:{type:'background_task',providerType:'claude',status:'running',parentTaskId:null,backgrounded:true,...fields}});
    const state=params.get('state');
    const events=state==='empty'?[]:state==='stopped'?[plan('p3',4,3)]:[
      plan('p1',9,0),plan('p2',7,2),
      task('preview',5,{phase:'started',taskId:'preview',taskType:'process',description:'Preview server'}),
      plan('p3',4,3),
      task('bugs',4,{phase:'started',taskId:'bugs',taskType:'subagent',description:'Review the diff for bugs'}),
      task('spec',4,{phase:'started',taskId:'spec',taskType:'subagent',description:params.has('long')?'Check every date, time zone and daylight saving rule in the week view against the spec we agreed on':'Check the date math against the spec'}),
      task('helper',3,{phase:'started',taskId:'helper',taskType:'subagent',description:'A helper of the reviewer',parentTaskId:'bugs'}),
      task('foreground',3,{phase:'started',taskId:'fg',taskType:'process',description:'pnpm test',backgrounded:false}),
      task('bugs',2,{phase:'progress',taskId:'bugs',description:'Reading week-view.tsx'}),
    ];
    const live=state==='empty'||state==='stopped'?[]:['preview','bugs','spec','helper','fg'];
    const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
    client.setQueryData(['session','chat-a','events'],events);
    client.setQueryData(['session','chat-a','plan'],events.filter(e=>e.content==='plan'));
    const turnStatus=params.has('silent')?null:{needsYou:params.has('needs'),line:params.has('needs')?'Pick one':'Waiting on the reviews, nothing needed',at:ago(1)};
    client.setQueryData(['session','chat-a'],{id:'chat-a',harness:'claude',turnStatus});
    client.setQueryData(['session','chat-a','pending-input'],params.has('approval')?[{kind:'permission',requestId:'r',sessionId:'chat-a',toolUseId:'t',toolName:'Bash',input:{},createdAt:ago(0)}]:[]);
    client.setQueryData(trpc.sessions.runtimeStatusGet.queryKey({params:{id:'chat-a'}}),{running:false,backgroundTasks:live.length>0,backgroundTaskIds:live,canStop:true,activeTurnId:null});
    createRoot(document.getElementById('root')).render(
      <QueryClientProvider client={client}><TipProvider>
        <main className="bg-background text-foreground" style={{maxWidth:720,padding:24}}>
          <p data-testid="chat">The reply above the box.</p>
          <PlanBox sessionId="chat-a" isRunning={params.has('running')}/>
        </main>
      </TipProvider></QueryClientProvider>);
  `, [], { css: true });
}, 120_000);
afterAll(async () => { await fixture?.close(); });

async function open(query = ''): Promise<Page> {
  const page = await fixture.browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${fixture.url}/?${query}`);
  await page.locator('[data-testid="chat"]').waitFor();
  return page;
}

const box = '[data-slot="plan-box"]';

/** Computed color of the first match inside the box. */
const colorOf = (page: Page, selector: string) => page.locator(box).locator(selector).first().evaluate((el) => getComputedStyle(el).color);

it('says whether you need to reply, then keeps the plan, the subagents and the commands apart', async () => {
  const page = await open();
  try {
    await page.locator(box).waitFor();
    const text = (await page.locator(box).innerText()).replace(/\s+/g, ' ');
    const order = ['No reply needed. The agent continues when its subagents finish.', 'Plan 3 of 6 done', 'Find why late events land on the next day', 'Review the fix', 'Hand PR #412 to you', 'Subagents', 'Review the diff for bugs', 'Reading week-view.tsx', 'Check the date math against the spec', 'Background commands', 'Preview server'];
    const at = order.map((part) => text.indexOf(part));
    expect(at, text).toEqual([...at].sort((a, b) => a - b));
    expect(at[0]).toBe(0);
    // Its foreground command and a reviewer's helper are not listed.
    expect(text).not.toContain('pnpm test');
    expect(text).not.toContain('A helper of the reviewer');
    for (const name of ['Plan', 'Subagents', 'Background commands']) expect(await page.locator(box).getByRole('region', { name, exact: true }).count()).toBe(1);
    expect(await page.locator(box).getByRole('region', { name: 'Background commands' }).getByRole('button', { name: 'Stop' }).isVisible()).toBe(true);
    // One left edge: the names line up with the plan's steps.
    const left = (name: string) => page.locator(box).getByText(name).last().evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return Math.round([...r.getClientRects()].at(-1)!.left); });
    expect(await left('Review the diff for bugs')).toBe(await left('Review the fix'));
    expect(await left('Preview server')).toBe(await left('Review the fix'));
  } finally { await page.close(); }
});

it('spins a step only while the agent works, and turns blue only what is running', async () => {
  const spinner = '[aria-label="Plan"] svg.animate-spin';
  const working = await open('running');
  try {
    await working.locator(box).waitFor();
    expect(await working.locator(spinner).count()).toBe(1);
  } finally { await working.close(); }
  // The turn is over, or a question waits: the step is where it left off, and the subagents are still running.
  for (const query of ['', 'needs', 'running&approval']) {
    const page = await open(query);
    try {
      await page.locator(box).waitFor();
      expect(await page.locator(spinner).count(), query).toBe(0);
      const blue = await colorOf(page, '[aria-label="Subagents"] svg');
      expect(await colorOf(page, '[aria-label="Background commands"] svg')).toBe(blue);
      const plan = await page.locator(box).locator('[aria-label="Plan"] svg').evaluateAll((els) => els.map((el) => getComputedStyle(el).color));
      expect(plan).not.toContain(blue);
    } finally { await page.close(); }
  }
});

it('draws two inks: bright for now and what is running, muted for the rest', async () => {
  for (const theme of ['light', 'dark']) {
    const page = await open(`theme=${theme}`);
    try {
      await page.locator(box).waitFor();
      // Each step's text carries a hidden status word for screen readers ("Done: …"), so match by substring.
      const step = (name: string) => page.locator(box).locator('li', { hasText: name }).first().evaluate((el) => getComputedStyle(el).color);
      const current = await step('Review the fix');
      const done = await step('Find why late events land on the next day');
      expect(await step('Hand PR #412 to you')).toBe(done);
      expect(current).not.toBe(done);
      expect(await colorOf(page, 'h3')).toBe(done);
      expect(await page.locator(box).getByText('Review the diff for bugs', { exact: true }).evaluate((el) => getComputedStyle(el).color)).toBe(current);
      expect(await page.locator(box).getByText('Preview server', { exact: true }).evaluate((el) => getComputedStyle(el).color)).toBe(current);
      // A frame on the pane color: no gray fill behind the work.
      const fill = await page.locator(box).evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(fill).toBe(await page.locator('main').evaluate((el) => getComputedStyle(el).backgroundColor));
    } finally { await page.close(); }
  }
});

it('never says no reply is needed unless the agent said so, nor beside an approval or while it works', async () => {
  for (const [query, first] of [['needs', 'Waiting on you.'], ['approval', 'Waiting on you.'], ['silent', 'The agent continues when its subagents finish.'], ['running', 'Plan']]) {
    const page = await open(query);
    try {
      await page.locator(box).waitFor();
      const text = await page.locator(box).innerText();
      expect(text).not.toContain('No reply needed');
      expect(text.startsWith(first!), `${query}: ${text.slice(0, 60)}`).toBe(true);
    } finally { await page.close(); }
  }
});

it('goes away once nothing runs and the agent needs nothing, even with a step it forgot to check off', async () => {
  const page = await open('state=stopped');
  try {
    await page.waitForTimeout(300);
    expect(await page.locator(box).count()).toBe(0);
  } finally { await page.close(); }
  // Said nothing: the plan stays, showing where it got to.
  const silent = await open('state=stopped&silent');
  try {
    await silent.locator(box).waitFor();
    expect(await silent.locator(box).innerText()).toContain('3 of 6 done');
  } finally { await silent.close(); }
});

it('shows nothing when no work is in flight', async () => {
  const page = await open('state=empty');
  try {
    await page.waitForTimeout(300);
    expect(await page.locator(box).count()).toBe(0);
  } finally { await page.close(); }
});

it('opens a subagent beside the chat, leaving the chat readable', async () => {
  const page = await open();
  try {
    await page.locator(box).getByText('Review the diff for bugs', { exact: true }).click();
    const sheet = page.locator('[data-slot="sheet-content"]');
    await sheet.waitFor();
    expect(await sheet.innerText()).toContain('Review the diff for bugs');
    expect(await page.locator('[data-slot="sheet-overlay"]').count()).toBe(0);
    // A click in the chat leaves it open.
    await page.locator('[data-testid="chat"]').click();
    await page.waitForTimeout(200);
    expect(await sheet.isVisible()).toBe(true);
  } finally { await page.close(); }
});

it('fits a phone: rows a finger can hit, and a long name that never pushes past the box', async () => {
  const context = await fixture.browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  try {
    await page.goto(`${fixture.url}/?long`);
    await page.locator(box).waitFor();
    const rows = await page.locator(box).locator('button').filter({ hasText: /Review the diff|Check every date|Preview server/ }).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(rows).toHaveLength(3);
    for (const height of rows) expect(height).toBeGreaterThanOrEqual(38);
    const fits = await page.locator(box).evaluate((el) => {
      const right = el.getBoundingClientRect().right;
      return { inside: [...el.querySelectorAll('*')].every((child) => child.getBoundingClientRect().right <= right), page: document.documentElement.scrollWidth };
    });
    expect(fits).toEqual({ inside: true, page: 390 });
    // What it's doing would be cut to a letter here, so the name gets the room.
    expect(await page.locator(box).getByText('Reading week-view.tsx').isVisible()).toBe(false);
  } finally { await context.close(); }
});
