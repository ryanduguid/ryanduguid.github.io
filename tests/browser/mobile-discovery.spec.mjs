// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { test, expect } from '@playwright/test';
import { projectKind } from './project-kind.mjs';

test('mobile discovery links have room to tap without horizontal scrolling', async ({ page }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'mobile', 'Mobile layout coverage');
  const routes = [
    ['/', '.home-hero__actions a, .home-tool-preview a, .home-register a'],
    ['/tools/', '.task-routes a, .related > li > a, .collection-entry__title, .collection-entry__links a'],
    ['/tools/ozzit/', '.article-toc a', '.article-toc details'],
    ['/evaluate/manager-review-gate/', '.article-toc a', '.article-toc details'],
    ['/examples/profit-vs-cash-flow/', '.article-toc a', '.article-toc details'],
    ['/tools/depreciation-rates/', '#every-life summary'],
    // Source link rows sit in closed disclosures; at 375px 18 of 28 on this
    // topic page were under 24px high (10 November 2026).
    ['/tools/accounting-questions/gst-bas/', '.question-links > a', 'details.question'],
    ['/tools/ozzit/', '.function-reference > p > a', 'details.function-reference'],
  ];
  for (const width of [320, 390, 640]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [route, selector, closed] of routes) {
      await page.goto(route);
      if (closed) await page.locator(closed).evaluateAll((all) => all.forEach((details) => { details.open = true; }));
      await page.evaluate(() => document.fonts.ready);
      const targets = await page.locator(selector).evaluateAll((links) => links.map((link) => {
        const rect = link.getBoundingClientRect();
        return { text: link.textContent.trim(), width: rect.width, height: rect.height };
      }));
      expect(targets.length, route).toBeGreaterThan(0);
      for (const target of targets) {
        expect(target.height, `${width}px ${route} ${target.text}`).toBeGreaterThanOrEqual(44);
        expect(target.width, `${width}px ${route} ${target.text}`).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth), route)
        .toBeLessThanOrEqual(width);
    }
  }
});

test('task shortcuts work with keyboard and touch', async ({ page }, testInfo) => {
  await page.goto('/tools/');
  const excel = page.locator('.task-routes a[href="/tools/ozzit/"]');
  await excel.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/tools\/ozzit\/$/);
  await page.goBack();
  if (projectKind(testInfo) === 'mobile') await excel.tap();
  else await excel.click();
  await expect(page).toHaveURL(/\/tools\/ozzit\/$/);
  await page.goBack();
  await expect(page.getByRole('navigation', { name: 'Try a worked example' })).toBeVisible();
});

for (const width of [320, 390]) {
  test(`enlarged mobile text keeps the page in view and navigation reachable at ${width}px`, async ({ page }, testInfo) => {
    test.skip(projectKind(testInfo) !== 'mobile', 'Mobile text resizing coverage');
    await page.setViewportSize({ width, height: 844 });
    for (const route of ['/', '/tools/', '/tools/ozzit/', '/evaluate/manager-review-gate/']) {
      await page.goto(route);
      await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%', 'important'));
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), route).toBeLessThanOrEqual(width);
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      const last = page.locator('.site-nav').getByRole('link', { name: 'About', exact: true });
      await last.evaluate((link) => link.scrollIntoView({ block: 'nearest', inline: 'end', behavior: 'instant' }));
      await expect.poll(async () => {
        const position = await last.boundingBox();
        return position.x >= 0 && position.x + position.width <= width;
      }).toBe(true);
      const geometry = await page.evaluate(() => {
        const name = document.querySelector('.site-identity').getBoundingClientRect();
        const mode = document.querySelector('.view-mode').getBoundingClientRect();
        // The links, not the nav box: the nav keeps transparent room around
        // them for focus rings.
        const links = [...document.querySelectorAll('.site-nav a')].map((link) => link.getBoundingClientRect());
        return {
          switchOverlap: name.right > mode.left && name.bottom > mode.top,
          identityBottom: name.bottom,
          navTop: Math.min(...links.map((link) => link.top)),
        };
      });
      expect(geometry.switchOverlap, `${route} site name and view switch overlap`).toBe(false);
      expect(geometry.identityBottom, `${route} site name overlaps navigation`).toBeLessThanOrEqual(geometry.navTop);
    }
  });
}

test('Ozzit module entries fold on mobile, open on deep link or jump click and print in full', async ({ page, browser }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'mobile', 'Mobile layout coverage');
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/tools/ozzit/functions/financial/');
  await page.evaluate(() => document.fonts.ready);
  const foldedHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(foldedHeight).toBeLessThan(15000);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await expect(page.locator('details.function-reference[open]')).toHaveCount(0);

  // Clicking a jump link opens its disclosure, including after manual close.
  const amortise = page.locator('details#oz-amortise');
  await page.locator('.function-index__list a[href="#oz-amortise"]').click();
  await expect(amortise).toHaveAttribute('open', '');
  await amortise.evaluate((el) => { el.open = false; });
  await page.locator('.function-index__list a[href="#oz-amortise"]').click();
  await expect(amortise).toHaveAttribute('open', '');

  // Print with JavaScript on unfolds closed entries, ignores repeated beforeprint and preserves open ones.
  const gst = page.locator('details#oz-gstextract');
  await amortise.evaluate((el) => { el.open = false; });
  await gst.evaluate((el) => { el.open = true; });
  await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    window.dispatchEvent(new Event('beforeprint'));
  });
  await expect(page.locator('details.function-reference:not([open])')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(amortise).not.toHaveAttribute('open', '');
  await expect(gst).toHaveAttribute('open', '');

  // A stray afterprint after printing leaves a newly opened entry open.
  await amortise.evaluate((el) => { el.open = true; });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(amortise).toHaveAttribute('open', '');

  // Hashchange opens a closed entry directly (use a different id from the click check above).
  await gst.evaluate((el) => { el.open = false; });
  await page.evaluate(() => { window.location.hash = '#oz-gstextract'; });
  await expect(gst).toHaveAttribute('open', '');

  // Navigating directly to a fragment opens its entry.
  await page.goto('/tools/ozzit/functions/financial/#oz-yeartodate');
  await expect(page.locator('details#oz-yeartodate')).toHaveAttribute('open', '');

  // Print without JavaScript expands closed entries via ::details-content.
  const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 360, height: 800 } });
  try {
    const printPage = await noJs.newPage();
    await printPage.goto('/tools/ozzit/functions/financial/');
    await printPage.emulateMedia({ media: 'print' });
    const entry = printPage.locator('details#oz-amortise');
    const summaryHeight = await entry.locator('summary').evaluate((el) => el.getBoundingClientRect().height);
    const totalHeight = await entry.evaluate((el) => el.getBoundingClientRect().height);
    expect(totalHeight).toBeGreaterThan(summaryHeight + 40);
  } finally {
    await noJs.close();
  }
});