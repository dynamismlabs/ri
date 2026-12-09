import { describe, expect, it } from 'vitest';
import { titleMatch, toFtsMatchQuery } from './fts-query';

describe('toFtsMatchQuery', () => {
  it('matches every word as the start of a word, so partial words and other forms still find a record', () => {
    expect(toFtsMatchQuery('blocker launch')).toBe('"blocker"* "launch"*');
    expect(toFtsMatchQuery('  roadmap  ')).toBe('"roadmap"*');
  });

  it('drops FTS5 quotes but keeps apostrophes, which FTS5 reads inside a quoted word', () => {
    expect(toFtsMatchQuery('"Maya\'s" plan')).toBe('"Maya\'s"* "plan"*');
  });

  it('is empty for a blank search or one with no letters or digits', () => {
    expect(toFtsMatchQuery('   ')).toBe('');
    expect(toFtsMatchQuery('" \' -')).toBe('');
  });
});

describe('titleMatch', () => {
  it('is 4 for the whole title, ignoring case, accents and punctuation', () => {
    expect(titleMatch('Ri launch blockers', 'Ri Launch Blockers')).toBe(4);
    expect(titleMatch('Ri: launch blockers!', 'ri launch blockers')).toBe(4);
    expect(titleMatch('Café menu', 'cafe menu')).toBe(4);
  });

  it('lets the last word be partial, as it is while typing', () => {
    expect(titleMatch('Ri launch blockers', 'ri launch blo')).toBe(4);
  });

  it('is 3 when the title starts with the search', () => {
    expect(titleMatch('Ri launch blockers for v1', 'Ri launch blockers')).toBe(3);
  });

  it('is 2 when the title holds every word, in any order', () => {
    expect(titleMatch('Ri launch blockers', 'launch blockers')).toBe(2);
    expect(titleMatch('Blockers before the Ri launch', 'ri launch blockers')).toBe(2);
  });

  it('is 1 when every word only starts a title word, as another form of it does', () => {
    expect(titleMatch('Ri launch blockers', 'blocker launch')).toBe(1);
    expect(titleMatch('Set Amazon tracking on cards', 'amazon track cards')).toBe(1);
    // A short finished word that only starts another word ranks below one that is there whole.
    expect(titleMatch('The right plan', 'ri plan')).toBe(1);
    expect(titleMatch('Ri Current Plan', 'ri plan')).toBe(2);
  });

  it('is 0 when a word is missing', () => {
    expect(titleMatch('Ri Current Plan', 'Ri launch blockers')).toBe(0);
    expect(titleMatch('Prioritize launch blockers', 'ri launch')).toBe(0);
    expect(titleMatch(null, 'ri')).toBe(0);
    expect(titleMatch('Ri launch blockers', '  ')).toBe(0);
  });
});
