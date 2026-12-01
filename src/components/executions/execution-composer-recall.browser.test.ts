/** Real composer with a slow background history response and a transcript containing only tool output. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browserFixture } from '@/test/fixtures/browser-fixture';

let fixture: Awaited<ReturnType<typeof browserFixture>>;
beforeAll(async () => {
  fixture = await browserFixture(`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {TipProvider} from './src/components/ui/tip';
    import {WorkContext} from './src/contexts/work-context';
    import {ExecutionComposer} from './src/components/executions/execution-composer';
    const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:60000}}});
    const eventsKey=['session','chat-recall','events'];
    const event=(id,content,source='user')=>({id,content,source,role:source==='user'?'user':'tool',createdAt:'2026-11-30T00:00:00.000Z',senderSessionId:null,authorMemberId:null});
    client.setQueryData(eventsKey,[event('tool','tool output','tool_result')]);
    window.__sends=[];
    window.__toolOutput=()=>client.setQueryData(eventsKey,old=>[...old,event('tool-2','more output','tool_result')]);
    const navigation={openAgent(){},openExecution(){},openTask(){},openNote(){},goHome(){}};
    const activity={activeSessionId:null,streamingSessionIds:new Set(),backgroundSessionIds:new Set(),pendingInputSessionIds:new Set(),setActiveExecutionId(){},setSessionStreaming(){}};
    createRoot(document.getElementById('root')).render(
      <QueryClientProvider client={client}><TipProvider><WorkContext navigation={navigation} activity={activity}>
        <main style={{width:720,padding:20}}>
          <ExecutionComposer sessionId="chat-recall" autoFocus={false} permissionMode="auto_all" harness={null} model={null} effort={null}
            onSend={text=>{window.__sends.push(text);client.setQueryData(eventsKey,old=>[...old,event('sent',text)]);}}/>
        </main>
      </WorkContext></TipProvider></QueryClientProvider>);
  `, [], { css: true });
}, 120_000);
afterAll(async () => { await fixture?.close(); });

it('keeps typing and sending available while history loads, then recalls unloaded messages and restores the draft', async () => {
  const page = await fixture.browser.newPage({ viewport: { width: 1000, height: 700 } });
  let finish!: () => void;
  let requests = 0;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/trpc/messageRecall.list**', async route => {
    requests++;
    await pending;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ result: { data: {
      authorMemberId: null,
      messages: [{ id: 'older', content: 'previous message', createdAt: '2026-11-29T00:00:00.000Z', role: 'user', source: 'user', senderSessionId: null, authorMemberId: null }],
    } } }) });
  });
  try {
    await page.goto(fixture.url);
    const editor = page.locator('.ProseMirror[contenteditable="true"]');
    await editor.waitFor();
    await expect.poll(() => requests).toBe(1);
    await editor.click();
    await page.keyboard.type('sent while recall loads');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __sends: string[] }).__sends)).toEqual(['sent while recall loads']);
    expect(await editor.textContent()).toBe('');

    finish();
    await page.waitForResponse(response => response.url().includes('messageRecall.list'));
    await page.keyboard.type('unfinished thought');
    // The response lands before React renders the list into the editor, so
    // press again until it has. Until then ↑ only rests on the first line.
    await expect.poll(async () => {
      await page.keyboard.press('ArrowUp');
      return editor.textContent();
    }).toBe('sent while recall loads');
    await page.keyboard.press('ArrowUp');
    expect(await editor.textContent()).toBe('previous message');
    await page.keyboard.press('ArrowDown');
    expect(await editor.textContent()).toBe('sent while recall loads');
    await page.keyboard.press('ArrowDown');
    expect(await editor.textContent()).toBe('unfinished thought');

    await page.evaluate(() => (window as unknown as { __toolOutput(): void }).__toolOutput());
    expect(requests).toBe(1);
  } finally { finish(); await page.close(); }
});
