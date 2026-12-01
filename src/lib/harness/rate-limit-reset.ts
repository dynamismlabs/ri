/**
 * When a provider's usage limit resets, read from the failure itself
 * (docs/send-later.md). The provider's error is the source: Ri doesn't
 * re-read usage before sending, because the next attempt is the check.
 *
 * - Claude puts `resetsAt` (Unix seconds) and `rateLimitType` in the
 *   assistant message's `api_error_params.rate_limit_info`, and says
 *   "resets 2:40pm (America/Denver)" in its text.
 * - Codex's `TurnError` has no reset field. Its text says "try again at
 *   3:15 PM." (the same day) or "try again at Nov 28th, 2026 3:15 PM.", in
 *   the local time of the machine running Codex, or "Try again later.".
 * - Antigravity passes only text, usually without a time.
 */
import { Cron } from 'croner';
import { normalizeTimestamp } from '@/lib/utils/timestamps';
import { rateLimitRecord as object } from './rate-limit-failure';

type FailureEvent = { raw?: unknown; content?: string | null; createdAt: string };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function timestamp(value: unknown): string | null {
  const ms = typeof value === 'number' ? value * 1000 : typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** The provider's structured limit details: Claude's `rate_limit_info`. */
function claudeLimitInfo(raw: unknown): Record<string, unknown> {
  return object(object(object(object(raw).raw).api_error_params).rate_limit_info);
}

/**
 * Codex's "try again at 3:15 PM." (that day, or the next if the time has
 * passed) or "try again at Nov 28th, 2026 3:15 PM.", in this machine's local
 * time, which is the machine running Codex for a chat on the Home. Codex
 * writes it in its own machine's zone, so a chat on a connected device in
 * another zone is off by the difference. The next attempt is the check, so a
 * Continue that goes early meets the limit again and moves to the new reset.
 */
function codexTryAgainAt(text: string, observedAt: string): string | null {
  const match = text.match(/try again at\s+(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}),?\s+)?(\d{1,2}):(\d{2})\s*([AP])\.?M\.?/i);
  if (!match) return null;
  const hour12 = Number(match[4]);
  const minute = Number(match[5]);
  if (hour12 < 1 || hour12 > 12 || minute > 59) return null;
  const hour = (hour12 % 12) + (match[6].toUpperCase() === 'P' ? 12 : 0);
  if (match[1]) {
    const month = MONTHS.indexOf(match[1].toLowerCase());
    if (month < 0) return null;
    const at = new Date(Number(match[3]), month, Number(match[2]), hour, minute);
    return Number.isFinite(at.getTime()) ? at.toISOString() : null;
  }
  const observed = new Date(observedAt);
  const at = new Date(observed);
  at.setHours(hour, minute, 0, 0);
  // A clock time already behind the failure means tomorrow's.
  if (at.getTime() < observed.getTime() - 60_000) at.setDate(at.getDate() + 1);
  return at.toISOString();
}

/** Absolute provider timestamps first, then unambiguous relative waits or clock times. Null when it didn't say. */
export function rateLimitResetFromEvent(event: FailureEvent): string | null {
  const observedAt = normalizeTimestamp(event.createdAt);
  const raw = object(event.raw);
  const native = object(raw.raw);
  const params = object(native.params);
  const error = object(params.error);
  const apiError = object(native.api_error_params);
  const claudeLimit = claudeLimitInfo(event.raw);
  for (const value of [raw.resetAt, claudeLimit.resetsAt, native.resetAt, error.resetsAt, error.resetAt, apiError.resets_at, apiError.reset_at]) {
    const at = timestamp(value);
    if (at) return at;
  }
  const text = event.content ?? '';
  const iso = text.match(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})\b/);
  if (iso && Number.isFinite(Date.parse(iso[0]))) return new Date(iso[0]).toISOString();
  const codex = codexTryAgainAt(text, observedAt);
  if (codex) return codex;
  const wait = text.match(/(?:try again|retry|resets?) in\s+((?:\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\s*(?:,|and)?\s*)+)/i);
  if (wait) {
    let ms = 0;
    for (const part of wait[1].matchAll(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)/gi)) {
      ms += Number(part[1]) * (/^h/i.test(part[2]) ? 3_600_000 : /^m/i.test(part[2]) ? 60_000 : 1000);
    }
    const reset = new Date(Date.parse(observedAt) + ms);
    if (ms > 0 && Number.isFinite(reset.getTime())) return reset.toISOString();
  }
  // Claude's text: "resets 2:40pm (America/Denver)" or "resets Nov 29 at 9am (UTC)".
  const clock = text.match(/resets?\s+(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})\s+at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([A-Za-z_]+\/[A-Za-z_/]+|UTC)\)/i);
  if (clock) {
    const hour = Number(clock[3]);
    const minute = Number(clock[4] ?? 0);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    try {
      const month = clock[1] ? MONTHS.indexOf(clock[1].toLowerCase()) + 1 : '*';
      return new Cron(`${minute} ${hour % 12 + (clock[5].toLowerCase() === 'pm' ? 12 : 0)} ${clock[2] ?? '*'} ${month} *`, { timezone: clock[6] })
        .nextRun(new Date(observedAt))?.toISOString() ?? null;
    } catch { /* An unknown zone: ask for a time rather than guess. */ }
  }
  return null;
}

const CLAUDE_LIMITS: Record<string, string> = {
  five_hour: '5-hour limit',
  seven_day: 'weekly limit',
  seven_day_opus: 'weekly Opus limit',
  seven_day_sonnet: 'weekly Sonnet limit',
};

/** The limit's name for the limit line, e.g. "5-hour limit". Null when the provider didn't say which. */
export function rateLimitName(event: FailureEvent): string | null {
  const type = claudeLimitInfo(event.raw).rateLimitType;
  return typeof type === 'string' ? CLAUDE_LIMITS[type] ?? null : null;
}

type UsageWindow = { usedPercent?: number; resetAt?: string; enforcement?: { allowed?: boolean; status?: string } };

/**
 * The latest reset among a usage reading's exhausted windows, or null when
 * none is exhausted or one that is has no reset (then nobody knows).
 */
export function blockingRateLimitReset(snapshot: { buckets?: readonly UsageWindow[] } | null | undefined): string | null {
  const times: number[] = [];
  for (const window of snapshot?.buckets ?? []) {
    const exhausted = window.usedPercent !== undefined ? window.usedPercent >= 100
      : window.enforcement?.allowed === false || /^(?:exceeded|blocked|limited|rejected)$/i.test(window.enforcement?.status ?? '');
    if (!exhausted) continue;
    const at = window.resetAt ? Date.parse(window.resetAt) : NaN;
    if (!Number.isFinite(at)) return null;
    times.push(at);
  }
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}
