/**
 * The plan box at the end of the chat (docs/chat-sessions.md, "The plan box"),
 * drawn by the real component in a real browser: the plan with each subagent
 * under the step it works for, the "no reply needed" line, a command left
 * running, two inks only, and a subagent opening beside the chat.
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
    const events=state==='empty'?[]:[
      plan('p1',9,0),plan('p2',7,2),
      task('preview',5,{phase:'started',taskId:'preview',taskType:'process',description:'Preview server'}),
      plan('p3',4,3),
      task('bugs',4,{phase:'started',taskId:'bugs',taskType:'subagent',description:'Review the diff for bugs'}),
      task('spec',4,{phase:'started',taskId:'spec',taskType:'subagent',description:params.has('long')?'Check every date, time zone and daylight saving rule in the week view against the spec we agreed on':'Check the date math against the spec'}),
      task('helper',3,{phase:'started',taskId:'helper',taskType:'subagent',description:'A helper of the reviewer',parentTaskId:'bugs'}),
      task('foreground',3,{phase:'started',taskId:'fg',taskType:'process',description:'pnpm test',backgrounded:false}),
      task('bugs',2,{phase:'progress',taskId:'bugs',description:'Reading week-view.tsx'}),
    ];
    const live=state==='empty'?[]:['preview','bugs','spec','helper','fg'];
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

it('shows the plan, each subagent under the step it works for, and that no reply is needed', async () => {
  const page = await open();
  try {
    await page.locator(box).waitFor();
    const text = (await page.locator(box).innerText()).replace(/\s+/g, ' ');
    expect(text).toContain('Find why late events land on the next day');
    expect(text).toContain('Hand PR #412 to you');
    // Both reviewers sit right under "Review the fix", in order, before the next step.
    const review = text.indexOf('Review the fix');
    const bugs = text.indexOf('Review the diff for bugs');
    const spec = text.indexOf('Check the date math against the spec');
    const next = text.indexOf('Fold in what the reviews find');
    expect(review).toBeGreaterThan(-1);
    expect(review < bugs && bugs < spec && spec < next).toBe(true);
    expect(text).toContain('Reading week-view.tsx');
    expect(text).toContain('No reply needed. The agent continues when they finish.');
    // A command the agent left running, with Stop. Its foreground command and a reviewer's helper are not listed.
    expect(text).toContain('Preview server');
    expect(text).not.toContain('pnpm test');
    expect(text).not.toContain('A helper of the reviewer');
    expect(await page.locator(box).getByRole('button', { name: 'Stop' }).isVisible()).toBe(true);
  } finally { await page.close(); }
});

it('draws two inks: bright for the step under way and its subagents, muted for the rest', async () => {
  for (const theme of ['light', 'dark']) {
    const page = await open(`theme=${theme}`);
    try {
      await page.locator(box).waitFor();
      // Each step's text carries a hidden status word for screen readers ("Under way: …"), so match by substring.
      const color = (name: string) => page.locator(box).locator('li', { hasText: name }).first().evaluate((el) => getComputedStyle(el.firstElementChild as Element).color);
      const underWay = await color('Review the fix');
      const done = await color('Find why late events land on the next day');
      const toCome = await color('Hand PR #412 to you');
      const subagent = await page.locator(box).getByText('Review the diff for bugs', { exact: true }).evaluate((el) => getComputedStyle(el).color);
      expect(done).toBe(toCome);
      expect(underWay).not.toBe(done);
      expect(subagent).toBe(underWay);
      // A frame on the pane color: no gray fill behind the steps.
      const fill = await page.locator(box).evaluate((el) => getComputedStyle(el).backgroundColor);
      const page_ = await page.locator('main').evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(fill).toBe(page_);
    } finally { await page.close(); }
  }
});

it('never says no reply is needed unless the agent said so, nor beside an approval or while it works', async () => {
  for (const query of ['needs', 'running', 'silent', 'approval']) {
    const page = await open(query);
    try {
      await page.locator(box).waitFor();
      expect(await page.locator(box).innerText()).not.toContain('No reply needed');
    } finally { await page.close(); }
  }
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
