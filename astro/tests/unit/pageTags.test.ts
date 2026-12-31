import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

describe('the accessibility report', () => {
  // The report is a file that a script writes: both must have the tags, or the next report loses them.
  for (const path of ['src/pages/documentation/accessibility/index.astro', 'scripts/generate-a11y-report.mjs'])
    it(`has its page tags in ${path}`, () => {
      const text = read(path);
      for (const tag of ['rel="canonical" href="https://r3.illinois.gov/documentation/accessibility/"', 'property="og:title"', 'property="og:description"', 'property="og:image"', 'application/ld+json'])
        expect(text).toContain(tag);
    });

  it('has structured data that can be read', () => {
    const json = /<script is:inline type="application\/ld\+json">(.*?)<\/script>/.exec(read('src/pages/documentation/accessibility/index.astro'))![1]!;
    expect(JSON.parse(json).dateModified).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
});

it('llms.txt lists its pages as links', () => {
  const links = [...read('public/llms.txt').matchAll(/^- \[[^\]]+\]\(https:\/\/r3\.illinois\.gov\/[^)]*\)/gm)];
  expect(links.length).toBeGreaterThanOrEqual(8);
});
