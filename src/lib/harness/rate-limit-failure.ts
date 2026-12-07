/**
 * Which chat events are a provider's usage limit stopping a turn
 * (docs/send-later.md). The runner rewrites such an event as a `rate_limit`
 * row with `toolIsError` (`src/lib/runner/parse.ts`), and a turn that ends
 * with one starts the chat's limit wait (`src/lib/sessions/chat-limit.ts`).
 *
 * Only actual failures count. Usage warnings and account-usage updates are
 * information, and a short per-minute throttle the harness retries on its own
 * isn't a stop.
 */
import type { HarnessId } from './registry';

/** Harnesses whose limit stops Ri recognizes. */
export function supportsRateLimitResume(harness: HarnessId): boolean {
  return harness === 'claude' || harness === 'codex' || harness === 'antigravity';
}

export function rateLimitRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Words a provider uses when a usage or quota limit stops it. */
export function isRateLimitFailure(text: string): boolean {
  return /\b(?:rate[_ -]?limit|usage[_ -]?limit|usageLimitExceeded|resource[_ -]exhausted|too many requests|quota.{0,25}(?:exceeded|exhausted)|you['’]ve (?:hit|reached) your (?:[\w-]+\s+)?limit)/i.test(text);
}

/** Codex's words for a usage stop, as opposed to a per-minute throttle. */
function isCodexUsageText(text: string): boolean {
  return /\busage[_ -]?limit\b|you['’]ve (?:hit|reached) your (?:[\w-]+\s+)?limit/i.test(text);
}

type Event = { source: string; content?: string | null; raw?: unknown; externalParentToolCallId?: string | null; toolIsError?: boolean | null };

/** Codex's error kind: a string (`"usageLimitExceeded"`) or a one-key object (`{ "usageLimitExceeded": … }`). */
function codexErrorKind(info: unknown): string | null {
  if (typeof info === 'string') return info;
  const keys = Object.keys(rateLimitRecord(info));
  return keys.length === 1 ? keys[0] : null;
}

/** Only actual provider errors. Account-usage notifications and normal assistant text never count. */
export function isChatRateLimitFailure(event: Event): boolean {
  if (event.externalParentToolCallId) return false;
  // Written as a failure by the runner. Throttle notices are `rate_limit` rows
  // too, without `toolIsError`: they render as pills and stop nothing.
  if (event.source === 'rate_limit') return event.toolIsError === true;
  const envelope = rateLimitRecord(event.raw);
  const native = rateLimitRecord(envelope.raw);
  // Claude: the assistant message it ends a limited turn with.
  if (event.source === 'agent') return envelope.providerType === 'claude' && native.error === 'rate_limit';
  if (event.source !== 'error') return false;
  // Codex: the app-server's `error` notification, once it has stopped retrying.
  if (native.method === 'error') {
    const params = rateLimitRecord(native.params);
    if (params.willRetry === true) return false;
    const error = rateLimitRecord(params.error);
    const kind = codexErrorKind(error.codexErrorInfo);
    // `rateLimitExceeded` is the short per-minute limit, not a usage stop.
    if (kind) return kind === 'usageLimitExceeded';
    return isCodexUsageText(event.content ?? '');
  }
  return envelope.providerType === 'claude' && isRateLimitFailure(event.content ?? '');
}
