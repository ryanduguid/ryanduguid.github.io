// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

import { resultText, waitForCalculator } from './calculator-ready.mjs';
import { recordCopies } from './clipboard.mjs';
import { waitForPendingFonts } from './visual.mjs';

test('/tools/ renders the 5-collection spotlight without JS and passes axe', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto('/tools/');
  const cards = page.locator('.tools-spotlight__card');
  await expect(cards).toHaveCount(5);
  await expect(cards.nth(0)).toContainText('110 business planning calculators');
  await expect(cards.nth(1)).toContainText('25 calculators');
  await expect(cards.nth(2)).toContainText('7,430 assets');
  await expect(cards.nth(3)).toContainText('125 prompts');
  await expect(cards.nth(4)).toContainText('199 functions');
  await ctx.close();
});

test('/tools/ and /tools/business-calculators/ pass axe with spotlight and category jump bar', async ({ page }) => {
  for (const path of ['/tools/', '/tools/business-calculators/', '/tools/individual-tax/']) {
    await page.goto(path);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations, path).toEqual([]);
    if (path !== '/tools/') {
      const targets = await page.locator('h2[id^="cat-"]').evaluateAll(nodes => nodes.map(node => '#' + node.id));
      const links = await page.locator('.calc-category-bar a').evaluateAll(nodes => nodes.map(node => node.hash));
      expect(links).toEqual(targets);
      await expect(page.locator('.directory-options summary').first()).toHaveText(`Browse ${targets.length} categories`);
    }
  }
  await page.goto('/tools/business-calculators/');
  await page.locator('#calc-search').fill('division 7a');
  await expect(page.locator('#calc-count')).toContainText('Showing');
});

test('without JavaScript every calculator and the FBT category remain reachable', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/tools/business-calculators/');
  await expect(page.locator('#calc-filter')).toBeHidden();
  await page.locator('.directory-options summary').first().click();
  await page.locator('.calc-category-bar a[href="#cat-fbt"]').click();
  await expect(page).toHaveURL(/#cat-fbt$/);
  await expect(page.locator('#cat-fbt')).toBeInViewport();
  await expect(page.locator('.calculator-list > li:visible')).toHaveCount(110);

  await page.goto('/tools/individual-tax/');
  await expect(page.locator('#calc-filter')).toBeHidden();
  await expect(page.locator('.calculator-list > li:visible')).toHaveCount(25);
  await context.close();
});

for (const hub of [
  { path: '/tools/business-calculators/', count: 110, heading: '#cat-pricing-loans', query: 'division 7a' },
  { path: '/tools/individual-tax/', count: 25, heading: '#cat-tax-pay', query: 'take-home' },
]) {
  test(`${hub.path} keeps its layout steady while hub-routes.mjs loads`, async ({ page }) => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/assets/hub-routes.mjs', async route => {
      await pending;
      await route.continue();
    });
    await page.goto(hub.path, { waitUntil: 'commit' });
    const headingTop = () => page.locator(hub.heading).evaluate(el => el.getBoundingClientRect().top + window.scrollY);
    let initial;
    try {
      await expect(page.locator('#calc-filter')).toBeVisible();
      await expect(page.locator('#calc-search')).toBeDisabled();
      await expect(page.locator('#calc-count')).toHaveText(`Showing all ${hub.count} calculators.`);
      await waitForPendingFonts(page);
      initial = await headingTop();
    } finally {
      release();
    }
    await page.waitForLoadState('load');
    await expect(page.locator('#calc-search')).toBeEnabled();
    expect(await headingTop()).toBe(initial);
    await page.locator('#calc-search').fill(hub.query);
    await expect(page.locator('#calc-count')).toContainText(`of ${hub.count} calculators.`);
  });

  test(`${hub.path} keeps the search input disabled if hub-routes.mjs fails to load`, async ({ page }) => {
    await page.route('**/assets/hub-routes.mjs', route => route.abort());
    await page.goto(hub.path);
    await expect(page.locator('#calc-filter')).toBeVisible();
    await expect(page.locator('#calc-search')).toBeDisabled();
    await expect(page.locator('#calc-count')).toHaveText(`Showing all ${hub.count} calculators.`);
    await expect(page.locator('.calculator-list > li:visible')).toHaveCount(hub.count);
  });
}

test('Back restores this directory search and the matching calculator links together', async ({ page }) => {
  await page.goto('/tools/business-calculators/');
  const field = page.locator('#calc-search');
  const count = page.locator('#calc-count');
  const matches = page.locator('.calculator-list > li:visible');
  const gst = page.locator('.calculator-list a[href="/tools/business-calculators/gst/"]');
  await field.fill('GST');
  await expect(count).toHaveText('Showing 14 of 110 calculators.');
  await gst.click();
  await expect(page).toHaveURL(/\/business-calculators\/gst\/$/);
  await page.goBack();
  await expect(field).toHaveValue('GST');
  await expect(count).toHaveText('Showing 14 of 110 calculators.');
  await expect(matches).toHaveCount(14);
  const last = matches.last().locator('a').first();
  await last.evaluate(link => link.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const linkTop = () => last.evaluate(link => link.getBoundingClientRect().top);
  const position = await linkTop();
  await last.click();
  await expect(page).toHaveURL(/\/business-calculators\/[a-z-]+\/$/);
  await page.goBack();
  await expect(last).toBeInViewport();
  await expect.poll(linkTop).toBeCloseTo(position, 0);
  const categories = page.locator('.directory-options summary').first();
  await expect(categories).toHaveText('Browse matching categories');
  await categories.click();
  for (const link of await page.locator('.calc-category-bar a:visible').all()) {
    await expect(page.locator(await link.getAttribute('href'))).toBeVisible();
  }
  await expect(page).toHaveURL(/\/business-calculators\/$/);
  await page.locator('.calc-category-bar a:visible').first().click();
  await expect(page).toHaveURL(/#cat-/);
  await field.fill('FBT');
  await expect(page.locator('#cat-fbt')).toBeVisible();
  await page.goBack();
  await expect(field).toHaveValue('GST');
  await expect(matches).toHaveCount(14);
  await field.fill('no-matching-calculator-here');
  await expect(page.locator('.calc-category-bar')).toBeHidden();
  await field.clear();
  await expect(page.locator('.calc-category-bar a:visible')).toHaveCount(await page.locator('h2[id^="cat-"]').count());
  await expect(matches).toHaveCount(110);
  await gst.click();
  await expect(page).toHaveURL(/\/business-calculators\/gst\/$/);
  await page.goBack();
  await expect(field).toHaveValue('');
  await expect(count).toHaveText('Showing all 110 calculators.');
  await expect(matches).toHaveCount(110);
});

test('TO-2: fragment share link stays strictly in hash, round-trips state and auto-opens details', async ({ page, context }) => {
  const copiedText = await recordCopies(page);
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);

  await form.locator('#income-tax-income').fill('135000');
  await form.locator('details.calc-refinements > summary').click();
  await form.locator('#income-tax-benefit').fill('1200');
  // Financial inputs must NEVER auto-populate the address bar before explicit user action.
  expect(page.url()).not.toContain('135000');
  expect(page.url()).not.toContain('?');

  await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
  await expect(form.locator('.calc-utility-status')).toContainText('Share link copied');
  const copied = await copiedText();
  const parsedUrl = new URL(copied);
  expect(parsedUrl.search).toBe('');
  expect(parsedUrl.hash).toContain('calc=income-tax');
  expect(parsedUrl.hash).toContain('f.income=135000');
  expect(parsedUrl.hash).toContain('f.rebatable-benefit=1200');

  // Open the copied link in a fresh page: state restores and <details> auto-opens.
  const page2 = await context.newPage();
  await page2.goto(copied);
  const form2 = page2.locator('#income-tax form');
  await waitForCalculator(form2);
  await expect(form2.locator('#income-tax-income')).toHaveValue('135000');
  await expect(form2.locator('details.calc-refinements')).toHaveAttribute('open', '');
  await expect(form2.locator('#income-tax-benefit')).toHaveValue('1200');
  await page2.close();
});

test('TO-2: invalid JSON import is atomic and leaves existing calculator state unchanged', async ({ page }) => {
  await page.goto('/tools/business-calculators/gst/');
  const form = page.locator('form[data-calculator="gst"]');
  await waitForCalculator(form);
  await form.locator('#gst-amount').fill('777.00');

  const fileInput = form.locator('input[type="file"]');
  await fileInput.setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"schemaVersion":1,"calculator":"gst","inputs":{"__proto__":"1","amount":"999"}}'),
  });
  await expect(form.locator('.calc-utility-status')).toContainText('forbidden key');
  await expect(form.locator('#gst-amount')).toHaveValue('777.00');

  await fileInput.setInputFiles({
    name: 'good.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"schemaVersion":1,"calculator":"gst","inputs":{"amount":"440","inclusive":false}}'),
  });
  await expect(form.locator('.calc-utility-status')).toContainText('Scenario loaded');
  await expect(form.locator('#gst-amount')).toHaveValue('440');
  await expect(form.locator('output .result-rows')).toBeVisible();
  await expect(form.locator('.calc-example-actions .field-note')).toBeHidden();
});

test('calculator examples can be cleared and restored, and previous figures are marked once', async ({ page }) => {
  await page.goto('/tools/business-calculators/gst/');
  const form = page.locator('form[data-calculator="gst"]');
  await waitForCalculator(form);
  const amount = form.locator('#gst-amount');
  const marker = form.locator('.calc-example-actions .field-note');
  await expect(marker).toBeVisible();
  await form.getByRole('button', { name: 'Clear all inputs' }).click();
  await expect(amount).toHaveValue('');
  await expect(marker).toBeHidden();
  await form.getByRole('button', { name: 'Reload the example' }).click();
  await expect(amount).toHaveValue('110');
  await expect(marker).toBeVisible();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  const previous = await form.locator('output .result-rows').textContent();
  await amount.fill('440');
  await amount.fill('550');
  await expect(marker).toBeHidden();
  await expect(form.locator('output.is-stale .result-rows')).toHaveText(previous);
  await expect(form.locator('output.is-stale > strong')).toHaveCount(1);
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output')).not.toHaveClass(/is-stale/);
  await expect(form.locator('output .result-rows')).not.toHaveText(previous);
});

test('clearing shared inputs prevents their restoration without discarding other anchors', async ({ page }) => {
  const path = '/tools/business-calculators/gst/?from=directory';
  await page.goto(path + '#v=1&calc=gst&f.amount=789&f.inclusive=1');
  const form = page.locator('form[data-calculator="gst"]');
  const amount = form.locator('#gst-amount');
  const clear = form.getByRole('button', { name: 'Clear all inputs' });
  await waitForCalculator(form);
  await expect(amount).toHaveValue('789');
  await clear.click();
  await expect(amount).toHaveValue('');
  await expect(page).toHaveURL(path);
  await page.reload();
  await waitForCalculator(form);
  await expect(amount).toHaveValue('110');
  await page.goto(path + '#gst');
  await clear.click();
  await expect(page).toHaveURL(path + '#gst');
});

test('structured lines, entity selections and cleared optional amounts survive a link', async ({ page, context }) => {
  const copiedText = await recordCopies(page);
  await page.goto('/tools/business-calculators/tofa-accruals/');
  const form = page.locator('form[data-calculator="tofa-accruals"]');
  await waitForCalculator(form);
  const lines = '2021-07-01 | -10000.00\n2022-06-30 | 10500.00';
  await form.locator('[name="benefits"]').fill(lines);
  await form.locator('[name="entity"]').selectOption('individual');
  await form.locator('[name="turnover"]').clear();
  await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
  await expect(form.locator('.calc-utility-status')).toContainText('Share link copied');
  const link = await copiedText();
  const recipient = await context.newPage();
  await recipient.goto(link);
  await expect(recipient.locator('[name="benefits"]')).toHaveValue(lines);
  await expect(recipient.locator('[name="entity"]')).toHaveValue('individual');
  await expect(recipient.locator('[name="turnover"]')).toHaveValue('');
  await recipient.close();
});

test('TO-3: the income year chosen persists across multi-year calculators, syncs tabs and skips single-year/embed', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);

  // One year picker: the form's own. A note says that the choice carries.
  await expect(form.getByRole('button', { name: /^20\d\d-\d\d$/ })).toHaveCount(0);
  await expect(form.locator('.calc-year-note')).toHaveText('A choice of 2025-26 or 2026-27 carries across calculators on this device.');
  await form.getByRole('radio', { name: '2025-26', exact: true }).check();
  expect(await page.evaluate(() => localStorage.getItem('duguid:income-year'))).toBe('2025-26');

  // Second multi-year calculator picks up persisted preference.
  const tab2 = await context.newPage();
  await tab2.goto('/tools/individual-tax/take-home-pay/');
  const form2 = tab2.locator('#take-home-pay form');
  await waitForCalculator(form2);
  await expect(form2.locator('input[name="year"][value="2025-26"]')).toBeChecked();

  // Switch back to 2026-27 on tab 1: tab 2 syncs via storage event while preserving entered salary.
  await form2.locator('#take-home-salary').fill('88000');
  await form.getByRole('radio', { name: '2026-27', exact: true }).check();
  await expect(form2.locator('input[name="year"][value="2026-27"]')).toBeChecked();
  await expect(form2.locator('#take-home-salary')).toHaveValue('88000');
  await tab2.close();

  // A single-year calculator has no year to carry.
  await page.goto('/tools/business-calculators/gst/');
  const gstForm = page.locator('form[data-calculator="gst"]');
  await waitForCalculator(gstForm);
  await expect(gstForm.locator('.calc-year-note')).toHaveCount(0);

  // Embedded calculator stays isolated (no utility bar, keeps default year).
  await page.goto('/tools/individual-tax/income-tax/embed/');
  const embedForm = page.locator('#income-tax form');
  await waitForCalculator(embedForm);
  await expect(embedForm.locator('.calc-utility-bar')).toHaveCount(0);
});

test('TC-2: MLS break-even callout shows on surcharge and hides when covered', async ({ page }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  await expect(form.locator('output .result-callout')).toContainText('$97.50 a month');

  await form.locator('#income-tax-uncovered').fill('180');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output .result-callout')).toContainText('180 uncovered days');
  await expect(form.locator('output .result-callout')).toContainText('$97.50 a month');

  await form.locator('#income-tax-uncovered').fill('0');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output .result-callout')).toHaveCount(0);
});

test('TO-2: a share link recalculates when it holds every field in use', async ({ page }) => {
  const copiedText = await recordCopies(page);
  // Each has a field the form was not using, or a question it had not needed answered.
  for (const url of ['/tools/individual-tax/income-tax/', '/tools/business-calculators/first-home-owner-grant/',
    '/tools/business-calculators/franking-account/', '/tools/business-calculators/cgt-rollover/']) {
    await page.goto(url);
    const form = page.locator('form[data-calculator]').first();
    await waitForCalculator(form);
    await form.getByRole('button', { name: 'Calculate', exact: true }).click();
    await expect(form).toHaveAttribute('data-calculated', 'true');
    const result = await resultText(form.locator('output'));
    await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
    await expect(form.locator('.calc-utility-status')).toContainText('Share link copied');
    const link = await copiedText();
    await page.goto('about:blank');
    await page.goto(link);
    await expect(form.locator('.calc-utility-status')).toHaveText('Shared scenario loaded and calculated.');
    expect(await resultText(form.locator('output'))).toBe(result);
  }
});

test('TO-2: the sender and the reader of a share link learn which inputs it omits', async ({ page }) => {
  const copiedText = await recordCopies(page);
  await page.goto('/tools/business-calculators/abn-acn-check/');
  const form = page.locator('form[data-calculator="abn-acn-check"]');
  const status = form.locator('.calc-utility-status');
  await waitForCalculator(form);
  await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
  await expect(status).toContainText('Share link copied');
  await expect(status).toContainText('Links and files omit ABN or ACN, digits and spaces only.');
  const link = await copiedText();
  await page.goto('about:blank');
  await page.goto(link);
  await expect(status).toContainText('Shared scenario loaded. Check the inputs and calculate.');
  await expect(status).toContainText('Links and files omit ABN or ACN, digits and spaces only.');
});

test('TO-2: cash calculator excludes both Copy share link and generic JSON controls', async ({ page }) => {
  await page.goto('/tools/business-calculators/cash/');
  const form = page.locator('form[data-calculator="cash"]');
  await waitForCalculator(form);
  await expect(form.getByRole('button', { name: 'Copy share link' })).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'Export JSON' })).toHaveCount(0);
  await expect(form.locator('.calc-utility-bar')).toHaveCount(0);
});

test('TO-2: ABN/ACN checker excludes identifier digits from share links and JSON exports', async ({ page }) => {
  const copiedText = await recordCopies(page);
  await page.goto('/tools/business-calculators/abn-acn-check/');
  const form = page.locator('form[data-calculator="abn-acn-check"]');
  await waitForCalculator(form);
  await form.locator('#abn-acn-check-number').fill('51824753556');

  await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
  const copied = await copiedText();
  expect(copied).not.toContain('51824753556');
  expect(copied).not.toContain('f.number=');

  const downloadPromise = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const dl = await downloadPromise;
  const stream = await dl.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const exported = Buffer.concat(chunks).toString('utf8');
  expect(exported).not.toContain('51824753556');
  expect(exported).not.toContain('"number"');
});

test('TO-2: unavailable clipboard shows selectable read-only share URL', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  await page.goto('/tools/business-calculators/gst/');
  const form = page.locator('form[data-calculator="gst"]');
  await waitForCalculator(form);
  await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
  const fallback = form.locator('input.calc-share-fallback');
  await expect(fallback).toBeVisible();
  await expect(fallback).toHaveAttribute('readonly', '');
  expect(await fallback.inputValue()).toContain('#v=1&calc=gst');
});

test('TO-2: rejected clipboard writeText shows selectable read-only share URL', async ({ page }) => {
  await page.addInitScript(() => {
    window.__clipboardCalls = 0;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: () => {
          window.__clipboardCalls += 1;
          return Promise.reject(new Error('NotAllowedError'));
        },
      },
      configurable: true,
    });
  });
  await page.goto('/tools/business-calculators/gst/');
  const form = page.locator('form[data-calculator="gst"]');
  await waitForCalculator(form);
  await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
  const fallback = form.locator('input.calc-share-fallback');
  await expect(fallback).toBeVisible();
  await expect(fallback).toHaveAttribute('readonly', '');
  expect(await fallback.inputValue()).toContain('#v=1&calc=gst');
  expect(await page.evaluate(() => window.__clipboardCalls)).toBe(1);
});

test('TO-3: partial fragment without year still honours persisted localStorage year on fresh load', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  await page.evaluate(() => localStorage.setItem('duguid:income-year', '2025-26'));
  const freshPage = await context.newPage();
  await freshPage.goto('/tools/individual-tax/income-tax/#v=1&calc=income-tax&f.income=145000');
  const form = freshPage.locator('#income-tax form');
  await waitForCalculator(form);
  await expect(form.locator('#income-tax-income')).toHaveValue('145000');
  await expect(form.locator('input[name="year"][value="2025-26"]')).toBeChecked();
  await freshPage.close();
});

test('TO-3: throwing localStorage getter does not interrupt year switching or calculation', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Blocked', 'SecurityError'); },
      configurable: true,
    });
  });
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  await form.getByRole('radio', { name: '2025-26', exact: true }).check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output .result-inputs')).toContainText('2025-26');
  await form.getByRole('radio', { name: '2026-27', exact: true }).check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output .result-inputs')).toContainText('2026-27');
});

test('calculator look: the answer leads, fields line up and hidden questions stay hidden', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  const box = locator => locator.boundingBox();
  expect((await box(form)).x).toBeCloseTo((await box(page.locator('h1'))).x, 0);
  // The answer is above its working and its inputs line, though the markup keeps the order of the working.
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form).toHaveAttribute('data-calculated', 'true');
  const answer = await box(form.locator('output .result-row--principal'));
  expect(answer.y).toBeLessThan((await box(form.locator('output .result-row:not(.result-row--principal)').first())).y);
  expect(answer.y).toBeLessThan((await box(form.locator('output > .result-inputs').first())).y);
  // Fields that share a row line up on their controls, whatever their labels wrap to.
  const bottom = async id => { const b = await box(form.locator(id)); return b.y + b.height; };
  expect(await bottom('#income-tax-income')).toBeCloseTo(await bottom('#income-tax-fringe'), 0);
  // The sources open on request, and print shows them either way, then folds them again.
  const sources = form.locator('.sources-applied');
  await expect(sources.locator('li').first()).toBeHidden();
  await sources.locator('summary').click();
  await expect(sources.locator('li').first()).toBeVisible();
  await sources.locator('summary').click();
  await expect(sources.locator('li').first()).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect(sources.locator('li').first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(sources.locator('li').first()).toBeHidden();
  // On a laptop the result is taller than the window: Calculate still shows its answer, clear of the header.
  await page.setViewportSize({ width: 1280, height: 720 });
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  const header = await box(page.locator('.site-header'));
  const shown = await box(form.locator('output .result-row--principal strong'));
  expect(shown.y).toBeGreaterThanOrEqual(header.y + header.height);
  expect(shown.y + shown.height).toBeLessThanOrEqual(720);
  await page.setViewportSize({ width: 1440, height: 900 });

  // The dedicated home office question applies to 2020-21 and 2021-22 only.
  await page.goto('/tools/individual-tax/work-expenses/');
  const expenses = page.locator('form[data-calculator]');
  await waitForCalculator(expenses);
  const office = expenses.getByRole('group', { name: 'A dedicated home office' });
  await expect(office).toBeHidden();
  // An error message moves later fields down, never up past an earlier question.
  await expenses.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(expenses.locator('.form-grid > .field-error').first()).toBeVisible();
  expect(await expenses.locator('.form-grid').first().evaluate(grid => {
    const tops = [...grid.children].filter(child => child.getClientRects().length).map(child => child.getBoundingClientRect());
    return tops.filter((rect, index) => index && rect.bottom <= tops[index - 1].top).length;
  })).toBe(0);
  await expenses.getByRole('radio', { name: '2021-22', exact: true }).check();
  await expect(office).toBeVisible();

  // Each group's fields sit under its own heading, with each label over its control.
  await page.goto('/tools/business-calculators/tourist-refund/');
  const refund = page.locator('form[data-calculator]');
  await waitForCalculator(refund);
  const [first, second] = await Promise.all(['Item 1', 'Item 2 (optional)'].map(name => box(refund.getByRole('group', { name, exact: true }).locator('select').first())));
  expect(first.y).toBeCloseTo(second.y, 0);

  // A field beside a tall group starts level with it, not at its foot.
  await page.goto('/tools/individual-tax/government-super/');
  const eligible = page.getByLabel('Income from employment or a business');
  const taxable = page.getByRole('group', { name: 'Income from your return (whole dollars)', exact: true }).getByLabel('Taxable income');
  expect((await box(eligible)).x).toBeLessThan((await box(taxable)).x);
  expect((await box(eligible)).y).toBeLessThan((await box(taxable)).y);

  // The question lists keep their wide column.
  await page.goto('/tools/accounting-questions/');
  expect((await box(page.locator('.question-concern-group').first())).width).toBeGreaterThan(900);
});
