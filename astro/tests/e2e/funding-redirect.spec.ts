// astro/tests/e2e/funding-redirect.spec.ts
//
// r3.illinois.gov has no /funding/ content page — the URL is a legacy one
// that redirects to the homepage. Since v1.0.8 that redirect is an edge 301
// in netlify.toml, not an Astro `redirects` entry (which emitted a
// meta-refresh HTML page). Netlify's redirect engine does not run under
// `astro preview`, so there is no way to follow the redirect here; instead
// this guards the two things that make it work in production:
//
//   1. the 301 rule is still present in netlify.toml, and
//   2. the build emits no /funding/ page that could shadow or replace it.

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const NETLIFY_TOML = fileURLToPath(new URL('../../../netlify.toml', import.meta.url));

/** Pull every `[[redirects]]` table out of netlify.toml as key → raw value. */
function readRedirects(): Record<string, string>[] {
  const toml = readFileSync(NETLIFY_TOML, 'utf8');
  return toml
    .split(/^\[\[redirects\]\]\s*$/m)
    .slice(1)
    .map((block) => {
      // A block ends at the next table header of any kind.
      const body = block.split(/^\[/m)[0];
      const rule: Record<string, string> = {};
      for (const m of body.matchAll(/^\s*([a-z_]+)\s*=\s*(.+?)\s*$/gim)) {
        rule[m[1]] = m[2].replace(/^"|"$/g, '');
      }
      return rule;
    });
}

test('netlify.toml 301s /funding to the homepage', () => {
  const rule = readRedirects().find((r) => r.from === '/funding');
  expect(rule, 'no [[redirects]] rule with from = "/funding"').toBeTruthy();
  expect(rule?.to).toBe('/');
  expect(rule?.status).toBe('301');
  // `force` makes the rule win even if a /funding/ file is ever emitted.
  expect(rule?.force).toBe('true');
});

test('/funding/ is not a built page', async ({ request }) => {
  const r = await request.get('/funding/', { maxRedirects: 0 });
  // Under `astro preview` the path simply does not exist. A 200 here would
  // mean the build started emitting a content (or meta-refresh) page again.
  expect(r.status()).toBe(404);
});
