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
  await expect(page.getByRole('navigation', { name: 'Start with what you came to do' })).toBeVisible();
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