import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MessageQueueStrip, foldLabel, queuedMessagePreview, sendNowHint, upNextItems, type UpNextSchedule } from './message-queue-strip';

const file = { fileName: '01a2.png', originalName: 'login screen.png', mimeType: 'image/png', size: 1, uploadedAt: '2026-11-24T00:00:00.000Z' };

describe('queuedMessagePreview', () => {
  it('shows selected skills as readable slash names without exposing their markers', () => {
    expect(queuedMessagePreview('please [[skill:review]] then [[skill:ship]] on /review'))
      .toBe('please /review then /ship on /review');
  });

  it('names files and references the way the message box showed them', () => {
    expect(queuedMessagePreview('Compare [[file:01a2.png]] with [[task:01a2-task]] and [[note:n1]]', [file]))
      .toBe('Compare login screen.png with @task and @note');
    expect(queuedMessagePreview('[[file:missing.pdf]]')).toBe('a file');
  });

  it('keeps a long message to one readable line', () => {
    expect(queuedMessagePreview('First line\n\nsecond **bold** line')).toBe('First line · second bold line');
  });
});

describe('sendNowHint', () => {
  it('says where a message sent now lands', () => {
    expect(sendNowHint(true, false)).toBe('The agent reads it at its next step in this turn');
    expect(sendNowHint(true, true)).toBe('Stops the current turn and sends this one');
    expect(sendNowHint(false, true)).toBe('Sends it now. The rest follow once its turn finishes');
    for (const hint of [sendNowHint(true, false), sendNowHint(true, true), sendNowHint(false, false)]) expect(hint).not.toMatch(/[—;]/);
  });
});

describe('MessageQueueStrip', () => {
  const handlers = { onSendNow: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() };
  const messages = [
    { id: 'a', content: 'then write the tests', attachments: [] },
    { id: 'b', content: 'look at [[file:01a2.png]]', attachments: [file] },
  ];

  it('lists each queued message with Send now, Edit and Delete', () => {
    const html = renderToStaticMarkup(<MessageQueueStrip messages={messages} working sendNowStopsTurn={false} {...handlers} />);
    expect(html).toContain('aria-label="Up next"');
    expect(html).toContain('then write the tests');
    expect(html).toContain('look at login screen.png');
    expect(html.match(/aria-label="Send now"/g)).toHaveLength(2);
    expect(html.match(/aria-label="Edit queued message"/g)).toHaveLength(2);
    expect(html.match(/aria-label="Delete queued message"/g)).toHaveLength(2);
    expect(html).not.toContain('Paused');
  });

  it('waits a moment before saying the queue is paused, so the gap between turns never flashes it', () => {
    // The first render is the instant the chat goes idle.
    const html = renderToStaticMarkup(<MessageQueueStrip messages={messages} working={false} sendNowStopsTurn={false} {...handlers} />);
    expect(html).not.toContain('Paused');
  });

  it('draws nothing for an empty queue', () => {
    expect(renderToStaticMarkup(<MessageQueueStrip messages={[]} working sendNowStopsTurn={false} {...handlers} />)).toBe('');
  });
});

describe('scheduled messages in the strip', () => {
  const handlers = { onSendNow: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(), onReschedule: vi.fn() };
  const inAnHour = new Date(Date.now() + 60 * 60_000);

  it('show a clock and their time, which moves them', () => {
    const html = renderToStaticMarkup(
      <MessageQueueStrip messages={[{ id: 's', content: 'check CI on #212', attachments: [], sendAt: inAnHour.toISOString() }]} working={false} sendNowStopsTurn={false} {...handlers} />,
    );
    expect(html).toContain('data-scheduled');
    expect(html).toContain('lucide-clock-arrow-up');
    expect(html).toContain('Change when it sends');
  });

  it('says why Send now is different for one', () => {
    expect(sendNowHint(false, false, inAnHour.toISOString())).toMatch(/^Sends it now instead of today at|^Sends it now instead of tomorrow at/);
  });
});

describe('Up next', () => {
  const handlers = { onSendNow: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(), onPauseSchedule: vi.fn(), onDeleteSchedule: vi.fn(), onEditSchedule: vi.fn() };
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const repeat: UpNextSchedule = { id: 'r', prompt: 'Check on progress and keep going', kind: 'every', intervalSeconds: 3600, cronExpression: null, timezone: null, nextRunAt: at(30), enabled: true };
  const checkIn: UpNextSchedule = { id: 'c', prompt: 'Verify staging', kind: 'at', intervalSeconds: null, cronExpression: null, timezone: null, nextRunAt: at(20), enabled: true };
  const queued = { id: 'q', content: 'then update the changelog', attachments: [] };
  const later = { id: 'l', content: 'write the release notes', attachments: [], sendAt: at(60 * 24 * 3) };

  it('lists everything in the order it goes: queued first, then by time', () => {
    const order = upNextItems([later, queued], [repeat, checkIn]).map((item) => item.key);
    expect(order).toEqual(['m:q', 's:c', 's:r', 'm:l']);
  });

  it('leaves out a paused repeat, which won\'t arrive: it lives in Schedules', () => {
    const paused = { ...repeat, id: 'p', enabled: false };
    expect(upNextItems([], [paused])).toEqual([]);
    const html = renderToStaticMarkup(<MessageQueueStrip messages={[queued]} schedules={[paused]} working={false} sendNowStopsTurn={false} {...handlers} />);
    expect(html).not.toContain('Paused');
    expect(html).not.toContain('Up next</span>');
  });

  it("leaves a one-time check-in that already went out of it", () => {
    expect(upNextItems([], [{ ...checkIn, nextRunAt: null }])).toEqual([]);
  });

  it('shows the next two and folds the rest under one rule: later', () => {
    const html = renderToStaticMarkup(<MessageQueueStrip messages={[queued, later]} schedules={[repeat, checkIn]} working={false} sendNowStopsTurn={false} {...handlers} />);
    expect(html).toContain('then update the changelog');
    expect(html).toContain('Verify staging');
    expect(html).not.toContain('write the release notes');
    expect(html).toMatch(/2 more later · next (tomorrow )?at /);
    expect(html).toContain(', every hour');
  });

  it('names what a row is: a repeat with Pause, a check-in that can be cancelled', () => {
    const html = renderToStaticMarkup(<MessageQueueStrip messages={[]} schedules={[repeat, checkIn]} working={false} sendNowStopsTurn={false} {...handlers} />);
    expect(html).toContain('data-schedule="repeat"');
    expect(html).toContain('Every hour, next');
    expect(html).toContain('aria-label="Pause"');
    expect(html).toContain('A scheduled check-in');
    expect(html).toContain('aria-label="Cancel check-in"');
    expect(html).toContain('Up next');
  });

  it("lets a check-in's time be moved, and says so", () => {
    const html = renderToStaticMarkup(<MessageQueueStrip messages={[]} schedules={[checkIn]} working={false} sendNowStopsTurn={false} {...handlers} onMoveCheckIn={vi.fn()} />);
    expect(html).toMatch(/aria-label="Goes [^"]+\. Change when it goes"/);
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*aria-label="Goes/);
  });

  it('keeps a plain queue looking as it did: no heading', () => {
    const html = renderToStaticMarkup(<MessageQueueStrip messages={[queued]} working={false} sendNowStopsTurn={false} {...handlers} />);
    expect(html).not.toContain('Up next</span>');
  });

  it('words the fold for what goes next', () => {
    expect(foldLabel(upNextItems([queued, { ...queued, id: 'q2' }], []))).toBe('2 more later · next after this turn');
  });

  it('collapses into a compact status pill on phones without rendering expanded rows inline', () => {
    const html = renderToStaticMarkup(
      <MessageQueueStrip messages={[later]} schedules={[repeat, checkIn]} working={false} sendNowStopsTurn={false} presentation="pill" {...handlers} />,
    );
    expect(html).toContain('aria-label="Up next: 3 up next"');
    expect(html).toContain('>3 up next<');
    expect(html).not.toContain('data-slot="message-queue"');
    expect(html).not.toContain('A scheduled check-in');

    const withQueued = renderToStaticMarkup(
      <MessageQueueStrip messages={[queued, later]} schedules={[checkIn]} working sendNowStopsTurn={false} presentation="pill" {...handlers} />,
    );
    expect(withQueued).toContain('aria-label="Up next: 1 queued · 2 later"');
    expect(withQueued).toContain('data-tone="working"');
  });
});
