/**
 * A chat waiting out a provider usage limit (docs/send-later.md).
 *
 * When a turn stops on a limit, the chat records it (`chat_sessions.limit_state`)
 * and, by default, queues "Continue where you left off." for a minute after
 * the reset the provider reported: a scheduled queue row Ri wrote, bound to
 * the failure. The next attempt is the check. If the Continue hits a limit
 * again, the new failure moves it to the new reset, until three limit stops in
 * a row. A turn that finishes normally ends the wait: the Continue goes away
 * and the person's own messages waiting for the reset become ordinary queued
 * messages, which go next.
 *
 * Light on purpose: `executor/apply.ts` calls `noteTurnEndedForLimit` as each
 * turn ends, so this never loads the send path. Sending is the queue's
 * (`message-queue.ts`), which drains as the turn ends and on the scheduler's
 * tick.
 */
import { uuidv7 } from 'uuidv7';
import type { ChatEventRecord } from '@/db/types';
import * as q from '@/lib/db/queries';
import { isChatRateLimitFailure, supportsRateLimitResume } from '@/lib/harness/rate-limit-failure';
import { rateLimitName, rateLimitResetFromEvent } from '@/lib/harness/rate-limit-reset';
import { isImportMirror } from '@/lib/import/mirror';
import { isProgressNote } from '@/lib/executions/progress-note';
import type { ChatLimitState } from './chat-limit-state';
import {
  LIMIT_CONTINUE_MESSAGE,
  MAX_LIMIT_STOPS,
  limitAutoContinueDefault,
  limitResumeAt,
  publishQueue,
} from './queue-view';

/** How far back a turn's end looks for the limit that stopped it. */
const TURN_LOOKBACK = 40;

/** How far a provider's clock may put the failure before the turn's own message. */
const CLOCK_SKEW_MS = 2 * 60_000;

type Chat = NonNullable<ReturnType<typeof q.getChatSession>>;

/** A personal chat whose queue can wait out a limit. Team chats queue turns their own way. */
function limitable(chat: Chat | undefined): chat is Chat {
  if (!chat || chat.status !== 'active' || chat.type === 'content') return false;
  if (chat.surfaceKind === 'team_chat' || chat.surfaceKind === 'result_review') return false;
  return supportsRateLimitResume(chat.harness) && !isImportMirror(chat);
}

/**
 * The limit failure that stopped the turn just ended: the newest limit row
 * among the chat's latest events, provided no answer came after it (then it
 * belongs to an earlier, finished turn) and it isn't older than the turn's own
 * message. A provider's clock can put it a moment before that message, so a
 * little skew is allowed.
 */
function limitFailureOfLastTurn(chatSessionId: string): ChatEventRecord | null {
  let turnStartedAt: number | null = null;
  for (const event of q.listRecentChatEvents(chatSessionId, TURN_LOOKBACK)) {
    if (event.externalParentToolCallId) continue;
    if (isChatRateLimitFailure(event)) {
      const at = Date.parse(event.createdAt);
      return turnStartedAt === null || at >= turnStartedAt - CLOCK_SKEW_MS ? event : null;
    }
    if (event.source === 'agent' && !isProgressNote(event)) return null;
    if (event.source === 'user' && turnStartedAt === null) turnStartedAt = Date.parse(event.createdAt);
  }
  return null;
}

/** Queue Ri's Continue for the limit, unless the person turned it off or the limit keeps stopping it. */
function armContinue(chatSessionId: string, state: ChatLimitState, sendAt: string): void {
  q.addQueuedMessage({
    id: uuidv7(),
    chatSessionId,
    content: LIMIT_CONTINUE_MESSAGE,
    attachments: [],
    draft: null,
    appContext: null,
    apiKeyId: null,
    sendAt,
    limitEventId: state.eventId,
    automatic: true,
  });
}

/** A turn stopped on a usage limit: record it, and move or queue what waits for its reset. */
function startLimit(chat: Chat, failure: ChatEventRecord): void {
  const previous = q.getChatLimitState(chat.id);
  if (previous?.eventId === failure.id) return;
  const state: ChatLimitState = {
    eventId: failure.id,
    resetAt: rateLimitResetFromEvent(failure),
    limit: rateLimitName(failure),
    stops: (previous?.stops ?? 0) + 1,
    at: new Date().toISOString(),
  };
  q.setChatLimitState(chat.id, state);
  const resumeAt = limitResumeAt(state);
  const waiting = q.listLimitBoundMessages(chat.id);
  if (waiting.length > 0) {
    // What already waits (the Continue, or the person's message that took its
    // place) moves to this failure and its reset. An unknown reset leaves
    // their time as it was.
    for (const message of waiting) {
      q.updateQueuedMessage(chat.id, message.id, { limitEventId: state.eventId, sendAt: resumeAt ?? message.sendAt });
    }
  } else if (resumeAt && state.stops < MAX_LIMIT_STOPS && limitAutoContinueDefault()) {
    armContinue(chat.id, state, resumeAt);
  }
  publishQueue(chat.id);
}

/**
 * A turn finished normally, so the chat is past its limit: the wait ends.
 * Ri's Continue goes away, and the person's messages that were waiting for the
 * reset become ordinary queued messages, which the queue sends next.
 */
function endLimit(chatSessionId: string): void {
  const state = q.getChatLimitState(chatSessionId);
  const waiting = q.listLimitBoundMessages(chatSessionId);
  if (!state && waiting.length === 0) return;
  if (state) q.setChatLimitState(chatSessionId, null);
  for (const message of waiting) {
    if (message.automatic) q.removeQueuedMessage(chatSessionId, message.id);
    else q.updateQueuedMessage(chatSessionId, message.id, { limitEventId: null, sendAt: null });
  }
  publishQueue(chatSessionId);
}

/**
 * A turn ended. A normal finish ends any limit wait. A failure with a usage
 * limit in it starts one (or moves it to the new reset). A stopped turn or
 * another failure changes nothing.
 */
export function noteTurnEndedForLimit(chatSessionId: string, outcome: { finished: boolean; stopped: boolean }): void {
  if (outcome.finished) {
    endLimit(chatSessionId);
    return;
  }
  if (outcome.stopped) return;
  const chat = q.getChatSession(chatSessionId);
  if (!limitable(chat)) return;
  const failure = limitFailureOfLastTurn(chatSessionId);
  if (failure) startLimit(chat, failure);
}

/** When the chat's limit wait ends: the Continue's time, or a minute after the reset. Null when there's no wait. */
export function limitWaitUntil(chatSessionId: string): string | null {
  const state = q.getChatLimitState(chatSessionId);
  if (!state) return null;
  const waiting = q.listLimitBoundMessages(chatSessionId)[0];
  return waiting?.sendAt ?? limitResumeAt(state);
}

/**
 * A message the person queues while the chat waits out a limit takes the
 * wait's place: the first one replaces Ri's Continue and goes at its time.
 * Returns the time and binding it should take, or null to queue it as usual.
 */
export function takeLimitPlace(chatSessionId: string, now = Date.now()): { sendAt: string; limitEventId: string } | null {
  const state = q.getChatLimitState(chatSessionId);
  if (!state) return null;
  const waiting = q.listLimitBoundMessages(chatSessionId);
  if (waiting.some((message) => !message.automatic)) return null;
  const continueMessage = waiting.find((message) => message.automatic);
  const sendAt = continueMessage?.sendAt ?? limitResumeAt(state);
  if (!sendAt || Date.parse(sendAt) <= now) return null;
  if (continueMessage) q.removeQueuedMessage(chatSessionId, continueMessage.id);
  return { sendAt, limitEventId: state.eventId };
}

/**
 * The limit line's checkbox, "Continue when it resets". On queues Ri's
 * Continue for the reset (or `at`, a time the person picked when the provider
 * didn't say). Off takes the Continue away, and a message of the person's that
 * was waiting for the reset stays queued without a time. Either way the choice
 * becomes the default for the next limit.
 */
export function setLimitAutoContinue(chatSessionId: string, on: boolean, at?: string): void {
  q.updateUserState({ limitAutoContinue: on });
  const state = q.getChatLimitState(chatSessionId);
  if (!state) return;
  const waiting = q.listLimitBoundMessages(chatSessionId);
  if (on) {
    const sendAt = at ?? limitResumeAt(state);
    if (!sendAt) return;
    if (waiting.length > 0) {
      for (const message of waiting) q.updateQueuedMessage(chatSessionId, message.id, { sendAt });
    } else {
      armContinue(chatSessionId, state, sendAt);
    }
  } else {
    for (const message of waiting) {
      if (message.automatic) q.removeQueuedMessage(chatSessionId, message.id);
      else q.updateQueuedMessage(chatSessionId, message.id, { limitEventId: null, sendAt: null });
    }
  }
  publishQueue(chatSessionId);
}

/**
 * The limit line's Continue, once the reset has passed with nothing waiting:
 * Ri's Continue, due now. The caller drains the queue to send it.
 */
export function queueContinueNow(chatSessionId: string): void {
  const state = q.getChatLimitState(chatSessionId);
  if (!state) return;
  if (q.listLimitBoundMessages(chatSessionId).length === 0) armContinue(chatSessionId, state, new Date().toISOString());
  publishQueue(chatSessionId);
}
