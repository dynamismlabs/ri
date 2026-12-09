import { describe, expect, it } from 'vitest';
import { InvalidSearchDate, isSearchPeriod, periodStart, searchDates } from './period';

describe('search periods', () => {
  it('counts back from now, and any time has no start', () => {
    const now = new Date('2026-12-09T21:00:00.000Z');
    expect(periodStart('any', now)).toBeUndefined();
    expect(periodStart('week', now)).toBe('2026-12-02T21:00:00.000Z');
    expect(periodStart('year', now)).toBe('2025-12-09T21:00:00.000Z');
    expect(isSearchPeriod('month')).toBe(true);
    expect(isSearchPeriod('decade')).toBe(false);
    expect(isSearchPeriod('toString')).toBe(false);
  });

  it('reads a bare day as that whole local day, and an instant as itself', () => {
    expect(searchDates({ since: '2026-03-01', until: '2026-03-31' })).toEqual({
      since: new Date(2026, 2, 1).toISOString(),
      until: new Date(2026, 3, 1).toISOString(),
    });
    expect(searchDates({ since: '2026-03-01T09:30:00Z' })).toEqual({ since: '2026-03-01T09:30:00.000Z' });
    expect(searchDates({})).toEqual({});
  });

  it('refuses what isn’t a date, naming it', () => {
    for (const since of ['last week', '2026-02-30', '2026-13-01', '03/01/2026', '2026']) {
      expect(() => searchDates({ since }), since).toThrow(InvalidSearchDate);
    }
    expect(() => searchDates({ until: 'soon' })).toThrow('until is a date like 2026-03-01.');
  });
});
