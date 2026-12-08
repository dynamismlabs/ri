/**
 * Tiny, dependency-free search helpers shared by the entity search
 * (`./search.ts`) and chat/session search (`@/lib/db/queries`). Kept in their
 * own module so `queries.ts` can reuse them without importing the vector/
 * embedding machinery in `./search.ts` / `./embed.ts`.
 */

/** The words of a search, before any FTS5 quoting. Double quotes are FTS5 syntax, so they split words. */
function queryTerms(query: string): string[] {
  return query.replace(/"/g, ' ').trim().split(/\s+/).filter((term) => /[\p{L}\p{N}]/u.test(term));
}

/**
 * Turn a user's free-text query into an FTS5 MATCH expression: each word as a
 * quoted string with a trailing `*`, so a record matches when every word
 * starts one of its words. That finds a word still being typed ("blo" for
 * "blockers") and another form of a finished one ("blocker launch" for
 * "Ri launch blockers"). It also lets "ri" match "right", so ranking judges
 * titles more strictly (`titleMatch`). Returns an empty string for a blank
 * query, which callers treat as "no search."
 */
export function toFtsMatchQuery(query: string): string {
  return queryTerms(query).map((term) => `"${term}"*`).join(' ');
}

/**
 * Normalize an FTS5 `rank` (bm25, more-negative = better) into a 0-1 score,
 * matching what the hybrid merge and chat search both expect.
 */
export function normalizeFtsRank(rank: number): number {
  return Math.abs(rank) / (1 + Math.abs(rank));
}

/** Words as FTS5's default tokenizer sees them: letters and digits, folded case, accents removed. */
function words(text: string): string[] {
  return text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * How closely a record's title matches a search, since people find what
 * they named by its name:
 *
 * - 4: the title is the search
 * - 3: the title starts with the search
 * - 2: the title holds every word
 * - 1: every word starts a word of the title, as another form of it does
 *   ("blocker" in "blockers", "track" in "tracking")
 * - 0: otherwise
 *
 * Above 1, each word is a whole word of the title, so "ri" doesn't count
 * "right". The last word may be partial throughout, since it may still be
 * being typed. Case, accents and punctuation don't count.
 */
export function titleMatch(title: string | null | undefined, query: string): 0 | 1 | 2 | 3 | 4 {
  const want = words(queryTerms(query).join(' '));
  const have = words(title ?? '');
  if (want.length === 0 || have.length === 0) return 0;
  const last = want.length - 1;
  const whole = (word: string | undefined, i: number) => word !== undefined && (i === last ? word.startsWith(want[i]) : word === want[i]);
  if (want.every((_, i) => whole(have[i], i))) return have.length === want.length ? 4 : 3;
  if (want.every((_, i) => have.some((word) => whole(word, i)))) return 2;
  return want.every((term) => have.some((word) => word.startsWith(term))) ? 1 : 0;
}
