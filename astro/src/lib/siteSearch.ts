// astro/src/lib/siteSearch.ts
//
// Query logic for the /search/ island (components/Search.vue), kept out of
// the component so it can be unit-tested against a fixture index.
//
// Two passes, in order:
//
//   1. EXACT — every word of the query must appear, as typed, somewhere in
//      the row's title or body. Case and accents are ignored ("domestic"
//      finds "doméstica"), and a word may be the start or middle of a longer
//      one ("applic" finds "application"). Words can be split across title
//      and body.
//
//   2. CLOSE — only when pass 1 finds nothing, and only for queries of four
//      or more characters: each word is fuzzy-matched against individual
//      words in the index, so a typo ("eligibilty") still lands.
//
// Why not one fuzzy pass: a single fuzzy match of the whole query against
// 100 KB of PDF text finds *something* within the error budget almost every
// time. With the old settings "domestic" returned "Sometimes" and
// "fideicomisos" as its top hits. Exact-first means a result is on the page
// because the words are there; fuzzy is the fallback, and says so.

import Fuse, { type Expression, type FuseResult, type IFuseOptions } from 'fuse.js';

export interface SearchRow {
  type: 'pages' | 'news' | 'resources' | 'hubArticles' | 'pdf';
  id: string;
  title: string;
  path: string;
  rawText: string;
  postDate?: string;
}

export type SearchMode = 'exact' | 'close';

export interface SearchOutcome {
  mode: SearchMode;
  results: FuseResult<SearchRow>[];
}

const KEYS = ['title', 'rawText'] as const;

const BASE: IFuseOptions<SearchRow> = {
  keys: [...KEYS],
  ignoreLocation: true,
  ignoreDiacritics: true,
  minMatchCharLength: 2,
  includeMatches: true,
};

/** Shortest query the close-match fallback will run for. Below this a typo
 * budget covers most of the word and the matches are noise. */
export const CLOSE_MATCH_MIN_LENGTH = 4;

/** Split a query into words. Double quotes are dropped: they delimit the
 * exact-match token in Fuse's extended syntax and would corrupt it. */
export function tokenize(query: string): string[] {
  return query.replace(/"/g, ' ').trim().split(/\s+/).filter(Boolean);
}

/** Build the pass-1 query: AND across words, OR across fields. `'"word"` is
 * Fuse's include-match operator — a literal substring test, no fuzziness. */
export function exactExpression(tokens: string[]): Expression {
  return {
    $and: tokens.map((t) => ({
      $or: KEYS.map((key) => ({ [key]: `'"${t}"` })),
    })),
  };
}

export function createSiteSearch(rows: SearchRow[]): (query: string) => SearchOutcome {
  const exact = new Fuse(rows, { ...BASE, useExtendedSearch: true });
  const close = new Fuse(rows, {
    ...BASE,
    // Per-word fuzzy matching; every word must match (AND). 0.2 allows one
    // slip in a 5–9 letter word and two in a longer one.
    useTokenSearch: true,
    tokenMatch: 'all',
    threshold: 0.2,
  });

  return (query: string): SearchOutcome => {
    const tokens = tokenize(query);
    if (tokens.length === 0) return { mode: 'exact', results: [] };

    const hits = exact.search(exactExpression(tokens));
    if (hits.length > 0) return { mode: 'exact', results: hits };

    if (tokens.join(' ').length < CLOSE_MATCH_MIN_LENGTH) {
      return { mode: 'exact', results: [] };
    }
    return { mode: 'close', results: close.search(tokens.join(' ')) };
  };
}
