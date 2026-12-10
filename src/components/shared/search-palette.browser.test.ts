import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Page } from 'playwright-core';
import { browserFixture } from '@/test/fixtures/browser-fixture';
import { testTimeouts } from '@/test/fixtures/browser-timeouts';

let fixture: Awaited<ReturnType<typeof browserFixture>>;
beforeAll(async () => {
  // The palette as a Home uses it: the shared filter state, and results that a
  // filter narrows. Records come from a fixed list, not a server.
  fixture = await browserFixture(`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {TipProvider} from '@/components/ui/tip';
    import {SearchPalette} from '@/components/shared/search-palette';
    import {keepsRecord,usePaletteQuery} from '@/lib/client/search-query';
    import {periodStart} from '@/lib/search/period';
    const daysAgo=n=>new Date(Date.now()-n*86400000).toISOString();
    const filters=['all','task','note','decision','stream','command'];
    const records=[
      {id:'t1',entityType:'task',title:'Plan the offsite',description:'Book the rooms and the train',createdAt:daysAgo(2),changedAt:daysAgo(2)},
      {id:'n1',entityType:'note',kind:'note',title:'Offsite venues',body:'x',createdAt:'2025-01-02T18:00:00.000Z',changedAt:daysAgo(3)},
      {id:'d1',entityType:'note',kind:'decision',title:'Offsite in March',body:'x',createdAt:'2025-03-04T18:00:00.000Z',changedAt:'2025-03-04T20:00:00.000Z'},
      {id:'s1',entityType:'stream',rawText:'offsite idea from the walk',createdAt:daysAgo(20),changedAt:daysAgo(20)},
    ];
    function App(){
      const palette=usePaletteQuery(filters);
      const words=palette.query.trim();
      const since=periodStart(palette.period);
      const shown=palette.filter==='command'?[]:records.filter(r=>keepsRecord(palette.filter,r)&&(!since||r.changedAt>=since)&&JSON.stringify(r).toLowerCase().includes(words.toLowerCase()));
      return <SearchPalette open onOpenChange={()=>{}} query={palette.query} onQueryChange={palette.type}
        filters={filters} filter={palette.filter} onFilterChange={palette.setFilter} period={palette.period} onPeriodChange={palette.setPeriod}
        searchQuery={palette.filter==='command'?'':words} results={shown} searching={false} onSelect={()=>{}}
        beforeResults={palette.filter==='command'?<p>Command list</p>:null}/>;
    }
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><TipProvider><App/></TipProvider></QueryClientProvider>);
  `, [{ name: 'search-palette-data', setup(b) {
    // TeamLabel reads connected teams. No team here.
    b.onResolve({ filter: /\/space-selector$/ }, () => ({ path: 'space-selector', namespace: 'search-palette-data' }));
    b.onLoad({ filter: /^space-selector$/, namespace: 'search-palette-data' }, () => ({ contents: 'export const useConnectedTeams=()=>({data:[]});', loader: 'tsx', resolveDir: process.cwd() }));
  } }], { css: true });
}, 120_000);
afterAll(async () => { await fixture?.close(); });

const pressed = (page: Page) => page.getByRole('group', { name: 'Search in' }).locator('[aria-pressed="true"]').innerText();
const titles = async (page: Page) => (await page.locator('[cmdk-item]').allInnerTexts()).map((text) => text.split('\n')[0]);

it('lists every filter across the top and narrows the results to the one chosen', async () => {
  const page = await fixture.browser.newPage();
  testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    const row = page.getByRole('group', { name: 'Search in' });
    await row.waitFor();
    expect(await row.getByRole('button').allInnerTexts()).toEqual(['All', 'Tasks', 'Notes', 'Decisions', 'Stream', 'Commands']);
    expect(await pressed(page)).toBe('All');

    const search = page.getByRole('combobox');
    await search.fill('offsite');
    await expect.poll(() => titles(page)).toEqual(['Plan the offsite', 'Offsite venues', 'Offsite in March', 'offsite idea from the walk']);

    // A click picks the filter and puts the cursor back in the box, words kept.
    await row.getByRole('button', { name: 'Decisions' }).click();
    expect(await pressed(page)).toBe('Decisions');
    await expect.poll(() => titles(page)).toEqual(['Offsite in March']);
    expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await search.inputValue()).toBe('offsite');
    await row.getByRole('button', { name: 'Notes' }).click();
    // Decisions are notes, so Notes shows both.
    await expect.poll(() => titles(page)).toEqual(['Offsite venues', 'Offsite in March']);

    await row.getByRole('button', { name: 'Commands' }).click();
    await page.getByText('Command list').waitFor();
    expect(await search.getAttribute('placeholder')).toBe('Type a command...');
  } finally { await page.close(); }
}, 30_000);

it('moves along the filters with Tab and Shift+Tab, and Backspace at the start goes back to All', async () => {
  const page = await fixture.browser.newPage();
  testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    const search = page.getByRole('combobox');
    await search.waitFor();
    await search.focus();
    await page.keyboard.press('Tab');
    expect(await pressed(page)).toBe('Tasks');
    expect(await search.getAttribute('placeholder')).toBe('Search tasks...');
    await page.keyboard.press('Tab');
    expect(await pressed(page)).toBe('Notes');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    expect(await pressed(page)).toBe('All');
    // Wraps from the first to the last.
    await page.keyboard.press('Shift+Tab');
    expect(await pressed(page)).toBe('Commands');
    // Tab never leaves the box.
    expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);

    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.type('plan');
    // Backspace deletes text as usual while there is text before the cursor.
    await page.keyboard.press('Backspace');
    expect(await search.inputValue()).toBe('pla');
    expect(await pressed(page)).toBe('Tasks');
    // The cursor at the start of the words (cmdk keeps Home for the list).
    await search.evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 0));
    await page.keyboard.press('Backspace');
    expect(await pressed(page)).toBe('All');
    expect(await search.inputValue()).toBe('pla');
  } finally { await page.close(); }
}, 30_000);

it('turns a typed prefix into its filter, so the box holds only the words', async () => {
  const page = await fixture.browser.newPage();
  testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    const search = page.getByRole('combobox');
    await search.waitFor();
    await search.focus();
    await page.keyboard.type('task: plan');
    expect(await pressed(page)).toBe('Tasks');
    expect(await search.inputValue()).toBe('plan');
    await expect.poll(() => titles(page)).toEqual(['Plan the offsite']);
    await search.fill('');
    await page.keyboard.type('>');
    expect(await pressed(page)).toBe('Commands');
    expect(await search.inputValue()).toBe('');
  } finally { await page.close(); }
}, 30_000);

it('scrolls the filters sideways on a phone with touch-sized choices, inside the dialog', async () => {
  const page = await fixture.browser.newPage({ viewport: { width: 360, height: 740 } });
  testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    const row = page.getByRole('group', { name: 'Search in' });
    await row.waitFor();
    const layout = await page.evaluate(() => {
      const scroller = document.querySelector('[data-slot="search-filters"] .ri-segment-scroller')!;
      const dialog = document.querySelector('[data-slot="dialog-content"]')!.getBoundingClientRect();
      const option = document.querySelector('[data-slot="search-filters"] .ri-segment-option')!.getBoundingClientRect();
      const footer = getComputedStyle(document.querySelector('[data-slot="search-footer"]')!).display;
      const time = document.querySelector('[aria-label^="Time:"]')!.getBoundingClientRect();
      return { timeInside: time.right <= dialog.right && time.height >= 36, overflows: scroller.scrollWidth > scroller.clientWidth, inside: dialog.right <= window.innerWidth && dialog.left >= 0, optionHeight: option.height, pageScrolls: document.documentElement.scrollWidth > window.innerWidth, footer };
    });
    // Key hints mean nothing on a touch screen, so they stay off.
    expect(layout).toEqual({ timeInside: true, overflows: true, inside: true, optionHeight: 36, pageScrolls: false, footer: 'none' });
    // The last filter is still reachable by scrolling the row.
    await row.getByRole('button', { name: 'Commands' }).click();
    expect(await pressed(page)).toBe('Commands');
  } finally { await page.close(); }
}, 30_000);

it('shows each record\u2019s latest day, with the year when it isn\u2019t this one, and when an edited record was made', async () => {
  const page = await fixture.browser.newPage();
  testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    await page.getByRole('combobox').fill('offsite');
    const row = (title: string) => page.locator('[cmdk-item]', { hasText: title });
    const day = (title: string) => row(title).locator('[data-slot="search-day"]').innerText();
    await row('Plan the offsite').waitFor();
    expect(await day('Plan the offsite')).toMatch(/^[A-Z][a-z]{2} \d{1,2}(, \d{4})?$/);
    expect(await day('Offsite in March')).toBe('Mar 4, 2025');
    // Edited long after it was made: the edit leads, and the record still says it's old.
    expect(await day('Offsite venues')).toMatch(/^Edited [A-Z][a-z]{2} \d{1,2}/);
    expect(await row('Offsite venues').innerText()).toContain('Created Jan 2, 2025');
    expect(await row('Plan the offsite').innerText()).not.toContain('Created');
  } finally { await page.close(); }
}, 30_000);

it('keeps what was made or changed in a period, says when that leaves nothing, and goes back to any time', async () => {
  const page = await fixture.browser.newPage();
  testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    const search = page.getByRole('combobox');
    const time = page.getByRole('button', { name: /^Time:/ });
    await search.fill('offsite');
    expect(await time.innerText()).toBe('Any time');
    await time.click();
    expect(await page.getByRole('menuitemradio').count()).toBe(4);
    await page.getByRole('menuitemradio', { name: /Past week/ }).click();
    await expect.poll(() => titles(page)).toEqual(['Plan the offsite', 'Offsite venues']);
    expect(await time.innerText()).toBe('Past week');
    // Choosing puts the cursor back in the box, words kept.
    await expect.poll(() => search.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await search.inputValue()).toBe('offsite');

    await search.fill('walk');
    await page.getByText('No results for \u201cwalk\u201d in the past week').waitFor();
    await page.getByRole('button', { name: 'Search any time' }).click();
    await expect.poll(() => titles(page)).toEqual(['offsite idea from the walk']);
    expect(await time.innerText()).toBe('Any time');
  } finally { await page.close(); }
}, 30_000);

it('takes a period from the keyboard, lists what\u2019s new with no words, and leaves commands alone', async () => {
  const page = await fixture.browser.newPage();
  testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    const search = page.getByRole('combobox');
    const time = page.getByRole('button', { name: /^Time:/ });
    await search.waitFor();
    await search.focus();
    await page.keyboard.type('task: week: ');
    expect(await pressed(page)).toBe('Tasks');
    expect(await time.innerText()).toBe('Past week');
    expect(await search.inputValue()).toBe('');
    await expect.poll(() => titles(page)).toEqual(['Plan the offsite']);
    await page.getByText('Past week', { exact: true }).first().waitFor();
    // Backspace at the start takes off the kind, then the time.
    await page.keyboard.press('Backspace');
    expect(await pressed(page)).toBe('All');
    expect(await time.innerText()).toBe('Past week');
    await page.keyboard.press('Backspace');
    expect(await time.innerText()).toBe('Any time');

    // Commands have no dates: no menu, and the words stay words.
    await page.keyboard.type('>week: x');
    expect(await pressed(page)).toBe('Commands');
    expect(await search.inputValue()).toBe('week: x');
    expect(await time.count()).toBe(0);
  } finally { await page.close(); }
}, 30_000);

it('keeps the time menu\u2019s keys out of the results: arrows move in it and Escape closes only it', async () => {
  const page = await fixture.browser.newPage();
  testTimeouts(page, 8000);
  try {
    await page.goto(fixture.url);
    const search = page.getByRole('combobox');
    await search.fill('offsite');
    const selected = () => page.locator('[cmdk-item][data-selected="true"]').innerText();
    // Radix moves focus between items a moment after the key.
    const onChoice = (name: string) => expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toContain(name);
    await expect.poll(selected).toContain('Plan the offsite');
    const time = page.getByRole('button', { name: /^Time:/ });
    await time.focus();
    await page.keyboard.press('Enter');
    await onChoice('Any time');
    await page.getByRole('menu').waitFor();
    await page.keyboard.press('ArrowDown');
    await onChoice('Past week');
    await page.keyboard.press('ArrowDown');
    await onChoice('Past month');
    expect(await selected()).toContain('Plan the offsite');
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'detached' });
    expect(await page.getByRole('dialog').count()).toBe(1);
    expect(await selected()).toContain('Plan the offsite');
    expect(await time.innerText()).toBe('Any time');
    await expect.poll(() => search.evaluate((el) => el === document.activeElement)).toBe(true);
    await time.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menu').waitFor();
    await onChoice('Any time');
    await page.keyboard.press('ArrowDown');
    await onChoice('Past week');
    await page.keyboard.press('Enter');
    await expect.poll(() => time.innerText()).toBe('Past week');
    expect(await page.getByRole('dialog').count()).toBe(1);
  } finally { await page.close(); }
}, 30_000);
