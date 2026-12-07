/**
 * A chat's usage-limit wait (`chat_sessions.limit_state`, docs/send-later.md):
 * set when a turn stops on a provider limit, cleared when a turn finishes.
 */
import { eq } from 'drizzle-orm';
import { getDb } from './index';
import { chatSessions } from './schema';
import type { ChatLimitState } from '@/lib/sessions/chat-limit-state';

export function getChatLimitState(chatSessionId: string): ChatLimitState | null {
  const row = getDb().select({ limitState: chatSessions.limitState }).from(chatSessions)
    .where(eq(chatSessions.id, chatSessionId))
    .get();
  return row?.limitState ?? null;
}

export function setChatLimitState(chatSessionId: string, state: ChatLimitState | null): void {
  getDb().update(chatSessions).set({ limitState: state }).where(eq(chatSessions.id, chatSessionId)).run();
}
