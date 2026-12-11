// JSON-LD is written into the page with `set:html`, i.e. unescaped. These
// tests pin the serializer that makes that safe and fail if any template goes
// back to a bare JSON.stringify.

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { jsonLdString, newsArticleSchema } from '../../src/lib/schemas';

const HOSTILE = 'Annual report</script><script>window.__xss = 1</script><!-- & \u2028';

describe('jsonLdString', () => {
  it('leaves nothing the HTML parser can act on', () => {
    const out = jsonLdString({ headline: HOSTILE });
    expect(out).not.toMatch(/[<>&\u2028\u2029]/);
  });

  it('round-trips to the same data', () => {
    const schema = newsArticleSchema({
      title: HOSTILE,
      description: 'a < b && c > d',
      canonicalURL: 'https://r3.illinois.gov/news/x/?a=1&b=2',
      datePublished: '2026-01-01',
      dateModified: '2026-01-02',
    });
    expect(JSON.parse(jsonLdString(schema))).toEqual(schema);
  });

  it('a hostile title cannot open a second script element', () => {
    const html = `<script type="application/ld+json">${jsonLdString({ headline: HOSTILE })}</script>`;
    const doc = new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
    expect(doc.querySelectorAll('script').length).toBe(1);
    // …whereas the raw form does, which is the bug this replaces.
    const raw = `<script type="application/ld+json">${JSON.stringify({ headline: HOSTILE })}</script>`;
    const rawDoc = new JSDOM(`<!doctype html><body>${raw}</body>`).window.document;
    expect(rawDoc.querySelectorAll('script').length).toBe(2);
  });
});

describe('templates', () => {
  // Vitest runs from the astro/ project root. (import.meta.url is not a
  // file: URL under the happy-dom environment, so it cannot be used here.)
  const SRC = join(process.cwd(), 'src');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : /\.(astro|vue)$/.test(f) ? [p] : [];
    });

  it('never write JSON into the page with a bare JSON.stringify', () => {
    const offenders = walk(SRC).filter((f) => /set:html=\{\s*JSON\.stringify/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('only use set:html for sanitized markdown or escaped JSON-LD', () => {
    // Every set:html must visibly consume renderMarkdown() output (directly,
    // or via a variable assigned from it in the same file) or jsonLdString().
    const offenders: string[] = [];
    for (const f of walk(SRC)) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/set:html=\{([^}]+)\}/g)) {
        const expr = m[1].trim();
        if (/^jsonLdString\(/.test(expr) || /^renderMarkdown\(/.test(expr)) continue;
        const assigned = new RegExp(`\\b${expr}\\b\\s*=[^=][^;]*renderMarkdown\\(`).test(text);
        if (!assigned) offenders.push(`${f.replace(SRC, 'src')}: set:html={${expr}}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
