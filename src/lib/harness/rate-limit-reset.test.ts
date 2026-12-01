/**
 * Where a usage limit's reset comes from (docs/send-later.md): the provider's
 * own failure. Fixtures follow what each provider really sends.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blockingRateLimitReset, rateLimitName, rateLimitResetFromEvent } from './rate-limit-reset';
import { isChatRateLimitFailure } from './rate-limit-failure';

const savedTz = process.env.TZ;
beforeEach(() => { process.env.TZ = 'America/Denver'; });
afterEach(() => { process.env.TZ = savedTz; });

/** Claude's limited turn ends with this assistant message (a real stored row's shape). */
function claudeLimit(resetsAt: number | undefined, text = "You've hit your limit · resets 11pm (America/Denver)", rateLimitType = 'five_hour') {
  return {
    source: 'agent',
    content: text,
    createdAt: '2026-11-27T05:28:00.000Z',
    raw: {
      providerType: 'claude',
      raw: { type: 'assistant', error: 'rate_limit', api_error_params: { rate_limit_info: { status: 'rejected', ...(resetsAt ? { resetsAt } : {}), rateLimitType } } },
    },
  };
}

/** Codex 0.171's `error` notification. `TurnError` has no reset field. */
function codexError(message: string, codexErrorInfo: unknown = 'usageLimitExceeded', createdAt = '2026-11-27T18:00:00.000Z') {
  return {
    source: 'error',
    content: message,
    createdAt,
    raw: { providerType: 'codex', raw: { method: 'error', params: { willRetry: false, error: { message, codexErrorInfo, additionalDetails: null } } } },
  };
}

describe('Claude', () => {
  it('reads resetsAt (Unix seconds) and names the window', () => {
    const event = claudeLimit(Date.parse('2026-11-27T06:41:00.000Z') / 1000);
    expect(isChatRateLimitFailure(event)).toBe(true);
    expect(rateLimitResetFromEvent(event)).toBe('2026-11-27T06:41:00.000Z');
    expect(rateLimitName(event)).toBe('5-hour limit');
    expect(rateLimitName(claudeLimit(1, 'x', 'seven_day'))).toBe('weekly limit');
    expect(rateLimitName(claudeLimit(1, 'x', 'seven_day_opus'))).toBe('weekly Opus limit');
  });

  it('falls back to "resets 11pm (America/Denver)" in its text', () => {
    expect(rateLimitResetFromEvent(claudeLimit(undefined))).toBe('2026-11-27T06:00:00.000Z');
  });

  it('is only a failure when Claude marks the message as one', () => {
    const plain = { ...claudeLimit(1), raw: { providerType: 'claude', raw: { type: 'assistant' } } };
    expect(isChatRateLimitFailure(plain)).toBe(false);
  });
});

describe('Codex', () => {
  it('reads "try again at 3:15 PM." as that day in this machine\'s time (review R5)', () => {
    const event = codexError("You've hit your usage limit. Upgrade to Pro (https://openai.com/chatgpt/pricing) or try again at 3:15 PM.");
    expect(isChatRateLimitFailure(event)).toBe(true);
    // 18:00Z is 11:00 AM in Denver, so 3:15 PM is the same afternoon.
    expect(rateLimitResetFromEvent(event)).toBe('2026-11-27T22:15:00.000Z');
  });

  it('reads a dated "try again at Nov 28th, 2026 3:15 PM."', () => {
    const event = codexError("You've hit your usage limit. Try again at Nov 28th, 2026 3:15 PM.");
    expect(rateLimitResetFromEvent(event)).toBe('2026-11-28T22:15:00.000Z');
  });

  it('takes a clock time already passed today as tomorrow\'s', () => {
    const event = codexError("You've hit your usage limit. Try again at 9:05 AM.");
    expect(rateLimitResetFromEvent(event)).toBe('2026-11-28T16:05:00.000Z');
  });

  it('has no reset for "Try again later." unless the runner stored one from the live session', () => {
    const later = codexError("You've hit your usage limit. Try again later.");
    expect(rateLimitResetFromEvent(later)).toBeNull();
    expect(rateLimitResetFromEvent({ ...later, raw: { ...later.raw, resetAt: '2026-11-28T01:00:00.000Z' } })).toBe('2026-11-28T01:00:00.000Z');
  });

  it('never treats the per-minute rateLimitExceeded as a usage stop', () => {
    expect(isChatRateLimitFailure(codexError('Rate limit reached for requests per min. Try again in 20s.', 'rateLimitExceeded'))).toBe(false);
    expect(isChatRateLimitFailure(codexError('Rate limit reached.', { rateLimitExceeded: null }))).toBe(false);
    expect(isChatRateLimitFailure(codexError("You've hit your usage limit.", { usageLimitExceeded: { resetsInSeconds: null } }))).toBe(true);
  });

  it('ignores an error Codex is still retrying', () => {
    const retrying = codexError("You've hit your usage limit.");
    (retrying.raw.raw.params as { willRetry: boolean }).willRetry = true;
    expect(isChatRateLimitFailure(retrying)).toBe(false);
  });
});

describe('a live session\'s usage reading', () => {
  it('gives the latest reset among exhausted windows, and nothing when one has none', () => {
    expect(blockingRateLimitReset({ buckets: [
      { usedPercent: 100, resetAt: '2026-11-27T23:00:00.000Z' },
      { usedPercent: 100, resetAt: '2026-11-29T09:00:00.000Z' },
      { usedPercent: 40, resetAt: '2026-11-27T20:00:00.000Z' },
    ] })).toBe('2026-11-29T09:00:00.000Z');
    expect(blockingRateLimitReset({ buckets: [{ usedPercent: 100 }] })).toBeNull();
    expect(blockingRateLimitReset({ buckets: [{ usedPercent: 20, resetAt: '2026-11-27T23:00:00.000Z' }] })).toBeNull();
    expect(blockingRateLimitReset(null)).toBeNull();
  });
});

describe('the runner\'s own rows', () => {
  it('counts a rate_limit row only when written as a failure', () => {
    expect(isChatRateLimitFailure({ source: 'rate_limit', toolIsError: true, content: 'Quota exhausted', raw: { providerType: 'antigravity' } })).toBe(true);
    expect(isChatRateLimitFailure({ source: 'rate_limit', content: 'Rate limit: exceeded', raw: { type: 'rate_limit' } })).toBe(false);
    expect(isChatRateLimitFailure({ source: 'rate_limit', toolIsError: true, content: 'x', externalParentToolCallId: 'sub' })).toBe(false);
  });
});
