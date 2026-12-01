/**
 * What a chat waiting out a provider usage limit keeps on its row
 * (`chat_sessions.limit_state`, docs/send-later.md). Its own module so the
 * schema can name it without loading the limit's logic.
 */
export interface ChatLimitState {
  /** The `rate_limit` failure row that stopped the turn. */
  eventId: string;
  /** When the limit resets, as the provider reported it. Null when it didn't say. */
  resetAt: string | null;
  /** The limit's name, e.g. "5-hour limit" or "weekly limit". Null when unknown. */
  limit: string | null;
  /** Limit stops in a row with no turn finished in between. */
  stops: number;
  /** When this limit was recorded. */
  at: string;
  /**
   * The limit line's checkbox, for this chat's wait: off takes Ri's Continue
   * away and keeps it away through later limits in the same wait. Absent
   * means the Settings default (`user_state.limit_auto_continue`).
   */
  autoContinue?: boolean;
}
