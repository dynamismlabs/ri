import { readAuthConfig, writeAuthConfig } from '@/lib/auth/config-file';
import { ActionError } from '@/lib/actions/types';

/**
 * Gates admit new work only. Saved records and retention always remain available.
 * Both are on unless the person turned them off: handing work over is how a chat
 * finishes, so nothing saved means on.
 */
export function getWorkResultCapabilities() {
  const config = readAuthConfig();
  const handoffsEnabled = config?.handoffsEnabled !== false;
  return { handoffsEnabled, aiReviewEnabled: handoffsEnabled && config?.aiReviewEnabled !== false };
}

export function handoffsEnabled(): boolean {
  return getWorkResultCapabilities().handoffsEnabled;
}

export function aiReviewEnabled(): boolean {
  return getWorkResultCapabilities().aiReviewEnabled;
}

export function assertHandoffsEnabled(): void {
  if (!handoffsEnabled()) throw new ActionError('unsupported', 'Handoffs are disabled. Saved results remain readable.');
}

export function assertAiReviewEnabled(): void {
  if (!aiReviewEnabled()) throw new ActionError('unsupported', 'AI review is disabled. Both handoffs and AI review must be enabled to start a review.');
}

export function setWorkResultCapabilities(input: { handoffsEnabled?: boolean; aiReviewEnabled?: boolean }) {
  writeAuthConfig(input);
  return getWorkResultCapabilities();
}
