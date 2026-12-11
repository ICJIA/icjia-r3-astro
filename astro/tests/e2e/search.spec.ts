import { test, expect } from '@playwright/test';

test('/search/ renders search UI', async ({ page }) => {
  const r = await page.goto('/search/');
  expect(r?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: /Search/i })).toBeVisible();
  await expect(page.locator('input[type="search"]')).toBeVisible();
});

test('typing a query produces matches', async ({ page }) => {
  await page.goto('/search/');
  // Wait for the index fetch to complete
  await expect(page.locator('.search__count')).toContainText(/\d+ pages, .* indexed\./, { timeout: 10_000 });
  await page.locator('input[type="search"]').fill('R3');
  await expect(page.locator('.search__results li').first()).toBeVisible({ timeout: 5_000 });
});

test('filter chips narrow results', async ({ page }) => {
  await page.goto('/search/');
  await expect(page.locator('.search__count')).toContainText(/\d+ pages, .* indexed\./, { timeout: 10_000 });
  await page.locator('input[type="search"]').fill('R3');
  // give Fuse a moment to compute
  await page.waitForTimeout(300);
  const totalBefore = await page.locator('.search__results li').count();
  // Chips are All / Pages / News / Resources / Research / PDFs (there is no
  // FAQs type — FAQs are indexed as part of their page).
  const chip = page.getByRole('button', { name: /^News \(\d+\)/ });
  await expect(chip).toBeEnabled();
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  const totalAfter = await page.locator('.search__results li').count();
  expect(totalAfter).toBeGreaterThan(0);
  expect(totalAfter).toBeLessThanOrEqual(totalBefore);
  // Every remaining row is a News result.
  const labels = await page.locator('.search__results .search__type').allTextContents();
  expect(labels.every((l) => l.trim().startsWith('News'))).toBe(true);
});

test('results contain the words that were typed, not loose fuzzy hits', async ({ page }) => {
  // Regression: the old single-pass fuzzy search answered "domestic" with
  // "Sometimes" and "Fideicomisos" highlighted in unrelated PDFs.
  await page.goto('/search/?q=domestic');
  await expect(page.locator('.search__count')).toContainText(/match|No matches/, { timeout: 10_000 });
  const marks = await page.locator('.search__results mark').allTextContents();
  for (const m of marks) {
    // Accent-insensitive: "doméstica" in the Spanish NOFO is a real hit.
    expect(m.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()).toContain('domestic');
  }
});

test('a typo falls back to close matches and says so', async ({ page }) => {
  await page.goto('/search/?q=eligibilty');
  await expect(page.locator('.search__count')).toContainText(/No exact matches .* Showing \d+ close match/, {
    timeout: 10_000,
  });
  await expect(page.locator('.search__results li').first()).toContainText(/Eligibility/);
});
