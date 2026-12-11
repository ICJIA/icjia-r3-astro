import { test, expect, type Page } from '@playwright/test';

test('/contact/ renders the custom contact page', async ({ page }) => {
  const response = await page.goto('/contact/');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/Contact/);
  await expect(page.getByRole('heading', { level: 1, name: /Contact R3/i })).toBeVisible();
  const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  expect(canonical).toMatch(/\/contact\/$/);
});

test('/contact/ shows the R3 email card and the contact form', async ({ page }) => {
  await page.goto('/contact/');
  await expect(
    page.getByRole('link', { name: 'CJA.R3Questions@illinois.gov' }),
  ).toBeVisible();
  for (const id of [
    '#contact-firstname',
    '#contact-lastname',
    '#contact-email',
    '#contact-phone',
    '#contact-message',
  ]) {
    await expect(page.locator(id)).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear' })).toBeVisible();
});

test('/contact/ form validates required fields (island hydrated)', async ({ page }) => {
  await page.goto('/contact/');
  // Wait for the client:load island JS to settle before interacting.
  await page.waitForLoadState('networkidle');
  const firstname = page.locator('#contact-firstname');
  await firstname.fill('temp');
  await firstname.fill('');
  await firstname.blur();
  // The @blur handler runs validate('firstname') → required-field error appears.
  await expect(page.locator('#contact-firstname-error')).toBeVisible();
  await expect(page.locator('#contact-firstname-error')).toHaveText(/required/i);
});

// ─── Abuse controls and failure handling ─────────────────────────────────
//
// Every test below intercepts BOTH form endpoints, so nothing is ever sent to
// the real R3 database or mail relay. `sent` counts what the form attempted.

const DB = 'https://r3.icjia-api.cloud/api/forms';
const MAIL = 'https://mail.icjia.cloud/internet/r3-nofo';

async function openForm(page: Page, opts: { db?: number; mail?: number } = {}) {
  const sent: { url: string; body: any }[] = [];
  const stub = (url: string, status: number) =>
    page.route(url, async (route) => {
      if (route.request().method() === 'POST') {
        sent.push({ url, body: route.request().postDataJSON() });
      }
      await route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' },
        body: '{}',
      });
    });
  await stub(DB, opts.db ?? 200);
  await stub(MAIL, opts.mail ?? 200);
  // Fake clock, so the minimum-fill-time and cooldown checks can be crossed
  // without real waiting.
  await page.clock.install();
  await page.goto('/contact/');
  await page.waitForLoadState('networkidle');
  return sent;
}

async function fill(page: Page, over: Partial<Record<string, string>> = {}) {
  const v = {
    firstname: 'Test',
    lastname: 'Person',
    email: 'test.person@example.org',
    phone: '312-555-0100',
    message: 'This is an automated test message.',
    ...over,
  };
  for (const [k, val] of Object.entries(v)) await page.locator(`#contact-${k}`).fill(val as string);
}

const submit = (page: Page) => page.getByRole('button', { name: 'Submit' }).click();
const success = (page: Page) => page.locator('.contact-form__success');
const formError = (page: Page) => page.locator('.contact-form__form-error');

test('a normal submission is sent to both endpoints once', async ({ page }) => {
  const sent = await openForm(page);
  await fill(page);
  await page.clock.fastForward(5000);
  await submit(page);
  await expect(success(page)).toBeVisible();
  expect(sent.map((s) => s.url).sort()).toEqual([MAIL, DB].sort());
  expect(sent.find((s) => s.url === MAIL)?.body).toMatchObject({
    firstname: 'Test',
    email: 'test.person@example.org',
    phone: '312-555-0100',
  });
  // The honeypot never travels with the payload.
  expect(JSON.stringify(sent)).not.toContain('contact_me_by_fax_only');
});

test('the honeypot is invisible and unreachable for people', async ({ page }) => {
  await openForm(page);
  const hp = page.locator('#contact-fax-only');
  await expect(hp).toHaveAttribute('tabindex', '-1');
  await expect(hp).toHaveAttribute('autocomplete', 'off');
  await expect(page.locator('.contact-form__hp')).toHaveAttribute('aria-hidden', 'true');
  await expect(hp).not.toBeInViewport();
  // Tabbing through the whole form never lands on it.
  await page.locator('#contact-firstname').focus();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.id)).not.toBe('contact-fax-only');
  }
});

test('a filled honeypot gets the success screen and sends nothing', async ({ page }) => {
  const sent = await openForm(page);
  await fill(page);
  // What a form-filling bot does: set every input it can find.
  await page.locator('#contact-fax-only').evaluate((el: HTMLInputElement) => {
    el.value = 'https://spam.example/';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.clock.fastForward(5000);
  await submit(page);
  await expect(success(page)).toBeVisible();
  expect(sent).toEqual([]);
});

test('a submission faster than a person can type is held, then goes through', async ({ page }) => {
  const sent = await openForm(page);
  await fill(page);
  await submit(page); // no time has passed on the fake clock
  await expect(formError(page)).toContainText('review your message');
  await expect(success(page)).toHaveCount(0);
  expect(sent).toEqual([]);
  // Nothing typed is lost, and a second try after a moment works.
  await expect(page.locator('#contact-message')).toHaveValue('This is an automated test message.');
  await page.clock.fastForward(5000);
  await submit(page);
  await expect(success(page)).toBeVisible();
  expect(sent.length).toBe(2);
});

test('a second message from the same browser waits out the cooldown', async ({ page }) => {
  const sent = await openForm(page);
  await fill(page);
  await page.clock.fastForward(5000);
  await submit(page);
  await expect(success(page)).toBeVisible();
  expect(sent.length).toBe(2);

  await page.reload();
  await page.waitForLoadState('networkidle');
  await fill(page);
  await page.clock.fastForward(5000);
  await submit(page);
  await expect(formError(page)).toContainText(/Please wait \d+ seconds? before sending another/);
  expect(sent.length).toBe(2);

  await page.clock.fastForward(61_000);
  await submit(page);
  await expect(success(page)).toBeVisible();
  expect(sent.length).toBe(4);
});

test('when both endpoints fail the visitor is told, and keeps what they typed', async ({ page }) => {
  const sent = await openForm(page, { db: 500, mail: 500 });
  await fill(page);
  await page.clock.fastForward(5000);
  await submit(page);
  await expect(formError(page)).toContainText('could not be sent');
  await expect(formError(page)).toContainText('CJA.R3Questions@illinois.gov');
  await expect(success(page)).toHaveCount(0);
  await expect(page.locator('#contact-message')).toHaveValue('This is an automated test message.');
  expect(sent.length).toBe(2);
});

test('one endpoint failing still counts as sent', async ({ page }) => {
  await openForm(page, { db: 500, mail: 200 });
  await fill(page);
  await page.clock.fastForward(5000);
  await submit(page);
  await expect(success(page)).toBeVisible();
});

test('fields carry length caps and reject malformed input', async ({ page }) => {
  const sent = await openForm(page);
  for (const [id, max] of [['firstname', '100'], ['lastname', '100'], ['email', '254'], ['phone', '30'], ['message', '5000']]) {
    await expect(page.locator(`#contact-${id}`)).toHaveAttribute('maxlength', max);
  }
  await fill(page, { phone: 'call me maybe' });
  await page.clock.fastForward(5000);
  await submit(page);
  await expect(page.locator('#contact-phone-error')).toContainText('valid phone number');
  expect(sent).toEqual([]);
});
