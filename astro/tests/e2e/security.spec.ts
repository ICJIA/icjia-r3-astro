// astro/tests/e2e/security.spec.ts
//
// Blue-team regression guards from the 2026-12-11 red/blue audit
// (docs/red-blue-security-audit-2026-12-11.md). These check the built site
// and its deploy config; the sanitizer itself is covered by the unit suites
// tests/unit/markdown-redteam.test.ts and tests/unit/jsonld.test.ts.

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROUTES = ['/', '/news/', '/news/r3-2022-annual-report/', '/resources/', '/eligibility/', '/search/', '/contact/'];

for (const route of ROUTES) {
  test(`${route} ships no inline event handlers or script-scheme URLs`, async ({ page }) => {
    await page.goto(route);
    const found = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll('*')) {
        for (const a of el.attributes) {
          if (/^on/i.test(a.name)) out.push(`${el.tagName} ${a.name}`);
          if (['href', 'src', 'action', 'formaction'].includes(a.name) && /^\s*(javascript|vbscript|data:text\/html)/i.test(a.value)) {
            out.push(`${el.tagName} ${a.name}=${a.value.slice(0, 40)}`);
          }
        }
      }
      return out;
    });
    expect(found).toEqual([]);
  });

  test(`${route} JSON-LD is valid and cannot close its own script element`, async ({ request }) => {
    const html = await (await request.get(route)).text();
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) {
      expect(() => JSON.parse(b)).not.toThrow();
      expect(b).not.toMatch(/[<>]/);
    }
  });
}

test('CMS-rendered bodies contain no form controls', async ({ page }) => {
  for (const route of ['/', '/eligibility/', '/faqs/', '/resources/single-page/', '/news/r3-2022-annual-report/']) {
    await page.goto(route);
    await expect(page.locator('.markdown-body :is(form, input, button, select, textarea)')).toHaveCount(0);
  }
});

test('external-link warning cannot be skipped by a look-alike hostname', async ({ page }) => {
  await page.goto('/privacy/');
  const dialog = page.locator('dialog.r3-dialog');
  // Wait for the Dialog island (client:idle) to hydrate and start listening.
  await page.waitForFunction(() => !!document.querySelector('astro-island[component-url*="Dialog"]:not([ssr])'));

  const clickInjected = async (href: string) => {
    await page.evaluate((h) => {
      document.querySelector('#rt-link')?.remove();
      const a = Object.assign(document.createElement('a'), { id: 'rt-link', href: h, textContent: 'probe' });
      // Whether or not the site intercepts, never actually leave the page.
      a.addEventListener('click', (e) => e.preventDefault());
      document.querySelector('main')!.prepend(a);
    }, href);
    await page.locator('#rt-link').click();
  };

  // Trusted host: no warning.
  await clickInjected('https://www.illinois.gov/');
  await expect(dialog).not.toHaveAttribute('open', '');

  // Look-alikes that an unanchored /illinois\.gov/ test would have trusted.
  for (const href of ['https://illinois.gov.attacker.example/', 'https://notillinois.gov.example/x', 'https://evil.example/?arcgis.com']) {
    await clickInjected(href);
    await expect(dialog, href).toHaveAttribute('open', '');
    await page.keyboard.press('Escape');
    await expect(dialog).not.toHaveAttribute('open', '');
  }
});

test('netlify.toml CSP names the directives that do not inherit from default-src', () => {
  const toml = readFileSync(fileURLToPath(new URL('../../../netlify.toml', import.meta.url)), 'utf8');
  const csp = toml.match(/Content-Security-Policy\s*=\s*"([^"]+)"/)?.[1] ?? '';
  const directives = Object.fromEntries(
    csp.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...v]) => [name, v.join(' ')]),
  );
  expect(directives['default-src']).toBe("'self'");
  expect(directives['object-src']).toBe("'none'");
  expect(directives['base-uri']).toBe("'self'");
  expect(directives['form-action']).toBe("'self'");
  expect(directives['frame-ancestors']).toBe("'self'");
  expect(csp).not.toMatch(/unsafe-eval/);
  expect(directives['script-src']).not.toMatch(/\*/);
});
