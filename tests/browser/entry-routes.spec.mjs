// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from '@playwright/test';
import { projectKind } from './project-kind.mjs';

test('public pages omit external reviewer requests', async ({ page }) => {
  for (const path of ['/', '/contact/', '/evaluate/', '/evidence/', '/privacy/', '/examples/profit-vs-cash-flow/']) {
    await page.goto(path);
    await expect(page.locator('a[href*="independent-review"], a[href*="trial-response-template"]')).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText(/External review status|Review the Lumbridge case|independent review/i);
  }
});

test('the fabricated workbook sample remains available', async ({ request }) => {
  const pack = await request.get('/assets/examples/lumbridge/lumbridge-sample-pack.zip');
  expect(pack.status()).toBe(200);
  expect(pack.headers()['content-type']).toContain('zip');
  expect((await pack.body()).byteLength).toBeGreaterThan(10000);
});

// The five starting routes, as Tools and llms.txt state them. The homepage
// hero already opens the cash case, so its task list starts at the second route.
const startingRoutes = [
  ["Understand why profit and cash differ", "/examples/profit-vs-cash-flow/", 'a.button[download][href$="/lumbridge.xlsx"]'],
  ["Use accounting functions in Excel", "/tools/ozzit/", 'a.button[href$="/ozzit.xlsx"]'],
  ["Review a month-end close", "/tools/monthly-close-controls/", 'a[download][href$="/monthly-close/exceptions.csv"]'],
  ["Calculate a Coal LSL levy", "/tools/coal-lsl-levy/", '#calc-form'],
  ["Check a BAS pack before manager review", "/tools/workpaper-review-gate/", '#worked-example a[download][href$="/review-gate/findings.csv"]'],
];

test('starting routes lead to the promised activity on both pages', async ({ page }) => {
  for (const [source, container, routes] of [
    ['/', 'Starting routes', startingRoutes.slice(1)],
    ['/tools/', 'Try a worked example', startingRoutes],
  ]) {
    await page.goto(source);
    const nav = page.getByRole('navigation', { name: container });
    await expect(nav.getByRole('link', { name: /^Understand why profit and cash differ/ })).toHaveCount(source === '/' ? 0 : 1);
    for (const [label, href] of routes) {
      await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) }))
        .toHaveAttribute('href', href);
    }
  }
  for (const [, href, activity] of startingRoutes) {
    const response = await page.goto(href);
    expect(response.status(), href).toBe(200);
    await expect(page).toHaveURL(href);
    await expect(page.locator(activity)).toBeVisible();
  }
});

test('homepage hero BAS link opens the worked example below the sticky header', async ({ page }, testInfo) => {
  await page.setViewportSize(
    projectKind(testInfo) === 'mobile'
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
  );

  for (const mode of ['keyboard', 'click']) {
    await page.goto('/');
    const link = page
      .getByRole('navigation', { name: 'Common tasks' })
      .getByRole('link', { name: 'See a worked BAS pack', exact: true });
    await expect(link).toHaveAttribute('href', '/tools/workpaper-review-gate/#worked-example');
    if (mode === 'keyboard') {
      await link.focus();
      await expect(link).toBeFocused();
      await page.keyboard.press('Enter');
    } else {
      await link.click();
    }

    await expect(page).toHaveURL(/\/tools\/workpaper-review-gate\/#worked-example$/);
    const section = page.locator('#worked-example');
    const heading = section.getByRole('heading', { level: 2, name: 'Inspect a fictional BAS pack', exact: true });
    await expect(heading).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    await expect.poll(() => page.evaluate(async () => {
      const y1 = window.scrollY;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const y2 = window.scrollY;
      const header = document.querySelector('.site-header').getBoundingClientRect();
      const target = document.querySelector('#worked-example h2').getBoundingClientRect();
      return {
        settled: Math.abs(y2 - y1) < 1,
        clearOfHeader: target.top >= Math.max(0, header.bottom),
        inViewport: target.bottom <= window.innerHeight,
      };
    })).toEqual({ settled: true, clearOfHeader: true, inViewport: true });

    await expect(section.locator('a[download][href$="/review-gate/findings.csv"]')).toBeVisible();
    await expect(section.locator('a[download][href$="/review-gate/readiness-summary.md"]')).toBeVisible();
    await expect(section).toContainText('MISSING_ARTEFACT');
    await expect(section).toContainText('2 controls that did not run');
    await expect(section).toContainText('A human still decides whether the file is acceptable.');
  }
});
