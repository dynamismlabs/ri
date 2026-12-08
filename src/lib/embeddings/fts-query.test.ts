import { describe, expect, it } from 'vitest';
import { titleMatch, toFtsMatchQuery } from './fts-query';

describe('toFtsMatchQuery', () => {
  it('matches earlier words whole and only the last word as a prefix', () => {
    // A finished "Ri" shouldn't also match "right" and "risk".
    expect(toFtsMatchQuery('Ri launch blo')).toBe('"Ri" "launch" "blo"*');
    expect(toFtsMatchQuery('  roadmap  ')).toBe('"roadmap"*');
  });

  it('drops FTS5 quotes but keeps apostrophes, which FTS5 reads inside a quoted word', () => {
    expect(toFtsMatchQuery('"Maya\'s" plan')).toBe('"Maya\'s" "plan"*');
  });

  it('is empty for a blank search or one with no letters or digits', () => {
    expect(toFtsMatchQuery('   ')).toBe('');
    expect(toFtsMatchQuery('" \' -')).toBe('');
  });
});

describe('titleMatch', () => {
  it('is 3 for the whole title, ignoring case, accents and punctuation', () => {
    expect(titleMatch('Ri launch blockers', 'Ri Launch Blockers')).toBe(3);
    expect(titleMatch('Ri: launch blockers!', 'ri launch blockers')).toBe(3);
    expect(titleMatch('Café menu', 'cafe menu')).toBe(3);
  });

  it('lets the last word be partial, as it is while typing', () => {
    expect(titleMatch('Ri launch blockers', 'ri launch blo')).toBe(3);
    expect(titleMatch('Ri launch blockers', 'ri lau blockers')).toBe(0);
  });

  it('is 2 when the title starts with the search', () => {
    expect(titleMatch('Ri launch blockers for v1', 'Ri launch blockers')).toBe(2);
  });

  it('is 1 when the title holds every word in any order', () => {
    expect(titleMatch('Ri launch blockers', 'launch blockers')).toBe(1);
    expect(titleMatch('Blockers before the Ri launch', 'ri launch blockers')).toBe(1);
  });

  it('is 0 when a word is missing or only inside another word', () => {
    expect(titleMatch('Prioritize launch blockers', 'ri launch')).toBe(0);
    expect(titleMatch('Ri Current Plan', 'Ri launch blockers')).toBe(0);
    expect(titleMatch(null, 'ri')).toBe(0);
    expect(titleMatch('Ri launch blockers', '  ')).toBe(0);
  });
});
