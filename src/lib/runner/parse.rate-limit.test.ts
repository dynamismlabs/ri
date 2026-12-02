/**
 * A provider's usage-limit stop becomes a `rate_limit` row written as a
 * failure, which starts the chat's limit wait (docs/send-later.md). Other
 * rate-limit traffic stays what it was.
 */
import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '@agentex/agent';
import { parseStreamEvent } from './parse';

const event = (value: Record<string, unknown>) => value as unknown as StreamEvent;

describe('limit stops', () => {
  it("turns Claude's limit message into a failure row, keeping its reset in raw", () => {
    const row = parseStreamEvent('chat', event({
      type: 'assistant',
      providerType: 'claude',
      text: "You've hit your limit · resets 11pm (America/Denver)",
      raw: { type: 'assistant', error: 'rate_limit', api_error_params: { rate_limit_info: { status: 'rejected', resetsAt: 1764219660, rateLimitType: 'five_hour' } } },
    }));
    expect(row).toMatchObject({ source: 'rate_limit', role: 'system', toolIsError: true, content: "You've hit your limit · resets 11pm (America/Denver)" });
    expect((row?.raw as { raw: { api_error_params: unknown } }).raw.api_error_params).toBeTruthy();
  });

  it("turns Codex's final usage-limit error into a failure row", () => {
    const row = parseStreamEvent('chat', event({
      type: 'unknown',
      providerType: 'codex',
      raw: { method: 'error', params: { willRetry: false, error: { message: "You've hit your usage limit. Try again at 3:15 PM.", codexErrorInfo: 'usageLimitExceeded' } } },
    }));
    expect(row).toMatchObject({ source: 'rate_limit', toolIsError: true, content: "You've hit your usage limit. Try again at 3:15 PM." });
  });

  it("leaves Codex's per-minute throttle an ordinary error", () => {
    const row = parseStreamEvent('chat', event({
      type: 'unknown',
      providerType: 'codex',
      raw: { method: 'error', params: { willRetry: false, error: { message: 'Rate limit reached for requests per min.', codexErrorInfo: 'rateLimitExceeded' } } },
    }));
    expect(row).toMatchObject({ source: 'error' });
  });

  it('leaves ordinary Claude replies alone', () => {
    const row = parseStreamEvent('chat', event({ type: 'assistant', providerType: 'claude', text: 'Done.', raw: { type: 'assistant' } }));
    expect(row).toMatchObject({ source: 'agent', role: 'assistant' });
  });

  it('shows no throttle pill while extra usage carries the chat', () => {
    expect(parseStreamEvent('chat', event({ type: 'rate_limit', providerType: 'claude', status: 'exceeded', isUsingOverage: true }))).toBeNull();
    expect(parseStreamEvent('chat', event({ type: 'rate_limit', providerType: 'claude', status: 'exceeded' }))).toMatchObject({ source: 'rate_limit' });
  });
});
