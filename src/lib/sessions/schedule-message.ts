/**
 * The header a schedule's message starts with when it lands in a chat
 * (`composeCoalescedContent` in `src/lib/runs/dispatch.ts`): it names the
 * schedule for the person and gives the agent its id. Read here so the DTO
 * can say which schedule sent a message and the transcript can show the
 * message without it. Client-safe.
 */
const SCHEDULE_HEADER = /^\[from trigger (.+) \(([^()\s]+)\)\]\n\n/;

/** Which schedule sent a message, read from its header. */
export function scheduleOrigin(content: string | null | undefined): { name: string; triggerId: string } | null {
  const match = content ? SCHEDULE_HEADER.exec(content) : null;
  return match ? { name: match[1]!, triggerId: match[2]! } : null;
}

/** A schedule's message without its header, as the person reads it. */
export function withoutScheduleHeader(content: string): string {
  return content.replace(SCHEDULE_HEADER, '');
}
