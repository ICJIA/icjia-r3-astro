import { describe, expect, it } from 'vitest';
import { createSiteSearch, tokenize, type SearchRow } from '../../src/lib/siteSearch';

const row = (id: string, title: string, rawText: string, type: SearchRow['type'] = 'pages'): SearchRow => ({
  type,
  id,
  title,
  path: `/${id}/`,
  rawText,
});

// A long filler body: the old single-pass fuzzy search found "close enough"
// substrings in exactly this kind of text.
const FILLER =
  'Question I have logged into Amplifund to view the R3 application. Sometimes it says "this NOFO;" sometimes it says "the NOFO." ';

const ROWS: SearchRow[] = [
  row('eligibility', 'Eligibility', 'Eligible applicants include nonprofit organizations and units of local government.'),
  row('qa', 'QA Updates and Response', FILLER.repeat(40), 'pdf'),
  row(
    'nofo-es',
    'R3 Service Delivery NOFO (PDF, Spanish)',
    'Desarrollo económico: un marco de discusión. Fideicomisos benéficos PEW. Prevención de la violencia doméstica.',
    'pdf',
  ),
  row('narrative-es', 'Program Narrative (PDF, Spanish)', 'Consulte el NOFO para conocer los requisitos.', 'pdf'),
  row('collab', 'Collaboratives', 'Groups of two or more organizations that apply under one application.'),
  row('violence', 'Violence Prevention: Basic Ideas', 'An overview of violence prevention programs.', 'hubArticles'),
];

const search = createSiteSearch(ROWS);
const ids = (q: string) => search(q).results.map((r) => r.item.id);

describe('tokenize', () => {
  it('splits on whitespace and drops double quotes', () => {
    expect(tokenize('  grant   "application" ')).toEqual(['grant', 'application']);
    expect(tokenize('   ')).toEqual([]);
  });
});

describe('site search — exact pass', () => {
  it('does not return loose fuzzy hits ("domestic" is not "Sometimes" or "Fideicomisos")', () => {
    const out = search('domestic');
    expect(out.mode).toBe('exact');
    // The one real hit: "doméstica" in the Spanish NOFO, accent ignored.
    expect(out.results.map((r) => r.item.id)).toEqual(['nofo-es']);
  });

  it('ignores case and accents', () => {
    expect(ids('ECONOMICO')).toEqual(['nofo-es']);
  });

  it('matches part of a longer word', () => {
    expect(ids('applic')).toEqual(expect.arrayContaining(['eligibility', 'qa', 'collab']));
  });

  it('requires every word, but lets them fall in different fields', () => {
    // "spanish" is only in the titles; "nofo" is in one title and one body.
    expect(ids('nofo spanish').sort()).toEqual(['narrative-es', 'nofo-es']);
    expect(ids('nofo collaboratives')).toEqual([]);
  });

  it('reports rawText match positions for the snippet', () => {
    const hit = search('violencia').results[0];
    const m = hit.matches?.find((x) => x.key === 'rawText');
    expect(m?.indices.length).toBeGreaterThan(0);
    const [start, end] = m!.indices[0];
    expect(hit.item.rawText.slice(start, end + 1).toLowerCase()).toBe('violencia');
  });

  it('survives quotes and punctuation in the query', () => {
    expect(() => search('a.b "c (x')).not.toThrow();
    expect(ids('"eligibility"')).toEqual(['eligibility']);
  });

  it('returns nothing for an empty query', () => {
    expect(search('   ')).toEqual({ mode: 'exact', results: [] });
  });
});

describe('site search — close-match fallback', () => {
  it('catches a typo when there is no exact hit', () => {
    const out = search('eligibilty');
    expect(out.mode).toBe('close');
    expect(out.results[0].item.id).toBe('eligibility');
  });

  it('is not used when the exact pass found something', () => {
    expect(search('eligibility').mode).toBe('exact');
  });

  it('does not run for very short queries', () => {
    expect(search('zq')).toEqual({ mode: 'exact', results: [] });
  });

  it('still returns nothing for a word that is nowhere near the index', () => {
    expect(search('xyzzyplugh').results).toEqual([]);
  });
});
