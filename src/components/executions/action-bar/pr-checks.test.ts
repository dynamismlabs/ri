import { describe, expect, it } from 'vitest';

import { checksSummary } from './pr-checks';

describe('checksSummary', () => {
  it('reads passing, failing and running checks the same way', () => {
    expect(checksSummary({ state: 'passing', total: 4, passed: 4, failed: 0, pending: 0 })).toBe('All 4 checks passed');
    expect(checksSummary({ state: 'failing', total: 4, passed: 2, failed: 2, pending: 0 })).toBe('2 of 4 checks failing');
    expect(checksSummary({ state: 'pending', total: 4, passed: 2, failed: 0, pending: 2 })).toBe('2 of 4 checks running');
  });

  it('says one check in the singular', () => {
    expect(checksSummary({ state: 'passing', total: 1, passed: 1, failed: 0, pending: 0 })).toBe('1 check passed');
    expect(checksSummary({ state: 'failing', total: 1, passed: 0, failed: 1, pending: 0 })).toBe('1 of 1 check failing');
    expect(checksSummary({ state: 'pending', total: 1, passed: 0, failed: 0, pending: 1 })).toBe('1 of 1 check running');
  });
});
