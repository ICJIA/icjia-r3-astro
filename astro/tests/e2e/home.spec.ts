import { test, expect, type Page } from '@playwright/test';

// The hero slot has two states, switched by SHOW_HOMEPAGE_SPLASH in
// src/lib/manualPages.ts: the two-up NOFO splash row while a funding
// opportunity is open, and the single StoryMap band (HomeHero) otherwise.
// These tests read which one was built from the DOM, so they hold in both
// states and do not need editing when the flag is flipped.
async function heroState(page: Page): Promise<'splash' | 'hero'> {
  const splash = await page.locator('.splash-row').count();
  const hero = await page.locator('.home-hero').count();
  expect(splash + hero, 'exactly one hero-slot variant must render').toBe(1);
  return splash === 1 ? 'splash' : 'hero';
}

test('/ renders homepage hero + director letter + news', async ({ page }) => {
  const r = await page.goto('/');
  expect(r?.status()).toBe(200);
  await expect(page).toHaveTitle(/R3/);
  if ((await heroState(page)) === 'splash') {
    await expect(page.locator('.splash-card').first()).toBeVisible();
  } else {
    await expect(page.locator('.home-hero')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: /Learn More About the R3 Program/i }),
    ).toBeVisible();
    // The whole band is one link out to the StoryMap, opened in a new tab.
    const link = page.locator('.home-hero__link');
    await expect(link).toHaveAttribute('href', /^https:\/\//);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
  }
  // Director letter heading is the most reliable prose anchor
  await expect(page.getByRole('heading', { name: /Letter From the Director/i })).toBeVisible();
  // News & Updates heading
  await expect(page.getByRole('heading', { name: /News/i })).toBeVisible();
});

test('/ hero image is a high-priority, locally-optimized LCP image', async ({ page }) => {
  await page.goto('/');
  // The hero-slot image is the LCP element in both states. It must load
  // eagerly at high priority, and — since Phase 7 — be a build-time Astro
  // <Image> webp served from /_astro/ rather than a runtime fetch from the
  // Strapi media host.
  const img =
    (await heroState(page)) === 'splash'
      ? page.locator('.splash-card').first().locator('img.splash-card__img')
      : page.locator('img.home-hero__img');
  await expect(img).toHaveAttribute('loading', 'eager');
  await expect(img).toHaveAttribute('fetchpriority', 'high');
  await expect(img).toHaveAttribute('src', /^\/_astro\/.*\.webp$/);
});
