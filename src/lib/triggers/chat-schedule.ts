/**
 * Scheduling from inside a chat (docs/send-later.md): Send later's Repeat
 * makes a schedule that sends a message into this chat
 * (`target_kind: "session"`), which keeps its history and picks up where it
 * left off. A fresh chat on every run is made in the Schedules window.
 */

import type { CreateTriggerPayload } from '@/lib/api/triggers';

/** The message a repeat starts with when the box is empty. The chat can pause its own schedule. */
export const CHECK_IN_MESSAGE = 'Check on progress and keep going. When the work is done, pause this schedule.';

function shorten(text: string, max = 60): string {
  const line = text.trim().split('\n')[0]!.trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/**
 * A repeating message from the message box (Send later's Repeat,
 * docs/send-later.md): a schedule that sends `prompt` into this chat, in the
 * person's time zone.
 */
export function chatRepeatInput(
  chatId: string,
  prompt: string,
  repeat: { kind: 'every'; intervalSeconds: number } | { kind: 'cron'; cronExpression: string },
  timezone: string,
): CreateTriggerPayload {
  const text = prompt.trim();
  return {
    name: shorten(text) || 'Repeating message',
    prompt: text,
    targetKind: 'session',
    targetSessionId: chatId,
    kind: repeat.kind,
    intervalSeconds: repeat.kind === 'every' ? repeat.intervalSeconds : null,
    cronExpression: repeat.kind === 'cron' ? repeat.cronExpression : null,
    runAt: null,
    timezone,
  };
}
