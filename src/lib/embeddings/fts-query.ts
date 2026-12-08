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
 * quoted string, which every record must contain. Only the last word matches
 * as a prefix, since it may still be being typed: "ri launch blo" finds "Ri
 * launch blockers", while a finished "ri" doesn't also match "right" and
 * "risk". Returns an empty string for a blank query, which callers treat as
 * "no search."
 */
export function toFtsMatchQuery(query: string): string {
  const terms = queryTerms(query);
  return terms.map((term, i) => (i === terms.length - 1 ? `"${term}"*` : `"${term}"`)).join(' ');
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
 * How a record's title matches a search, the way people expect to find
 * something they named: 3 when the title is the search, 2 when it starts
 * with it, 1 when it holds every word, 0 otherwise. Case, accents and
 * punctuation don't count, and the last word may be partial, as in
 * `toFtsMatchQuery`.
 */
export function titleMatch(title: string | null | undefined, query: string): 0 | 1 | 2 | 3 {
  const want = words(queryTerms(query).join(' '));
  const have = words(title ?? '');
  if (want.length === 0 || have.length === 0) return 0;
  const last = want.length - 1;
  const fits = (word: string | undefined, i: number) => word !== undefined && (i === last ? word.startsWith(want[i]) : word === want[i]);
  if (want.every((_, i) => fits(have[i], i))) return have.length === want.length ? 3 : 2;
  return want.every((_, i) => have.some((word) => fits(word, i))) ? 1 : 0;
}
