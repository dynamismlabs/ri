import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SendLaterPicker } from './send-later-picker';

describe('SendLaterPicker', () => {
  const pick = { onPick: vi.fn(), onRepeat: vi.fn() };

  it('offers three times, a box and Repeat, with History kept outside the picker', () => {
    const html = renderToStaticMarkup(<SendLaterPicker {...pick} autoFocus={false} />);
    for (const text of ['In 1 hour', 'Tomorrow morning', 'Type a time', '>Repeat<']) expect(html).toContain(text);
    expect(html).not.toContain('>History<');
    expect(html).not.toContain('hold the send button');
  });

  it('teaches the phone shortcut when it opens from the + menu on a touch screen', () => {
    const html = renderToStaticMarkup(<SendLaterPicker {...pick} touch holdTip autoFocus={false} />);
    expect(html).toContain('Next time, hold the send button.');
  });

  it('offers no History where it changes a time', () => {
    const html = renderToStaticMarkup(<SendLaterPicker title="Change when it sends" onPick={vi.fn()} autoFocus={false} />);
    expect(html).not.toContain('>History<');
    expect(html).not.toContain('>Repeat<');
  });
});
