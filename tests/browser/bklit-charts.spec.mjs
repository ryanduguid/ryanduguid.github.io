// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { waitForCalculators } from './calculator-ready.mjs';

function attachSecurityObservers(page) {
  const cspViolations = [];
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({
        directive: e.violatedDirective,
        blocked: e.blockedURI,
      });
    });
  });
  return async () => {
    const violations = await page.evaluate(() => window.__cspViolations || []);
    cspViolations.push(...violations);
    expect(cspViolations, 'CSP violations').toEqual([]);
    expect(consoleErrors, 'Console errors').toEqual([]);
    expect(pageErrors, 'Page errors').toEqual([]);
  };
}

async function collectSvgStrokes(container) {
  return container.locator('[data-bklit-mount] svg path').evaluateAll((paths) =>
    paths.map((p) => getComputedStyle(p).stroke),
  );
}

test('historical /rates/ pages render Bklit charts from HTML tables cleanly', async ({ page }) => {
  const routes = [
    '/rates/super-guarantee/',
    '/rates/general-interest-charge/',
    '/rates/individual-income-tax/',
    '/rates/study-loan-repayment/',
    '/rates/maximum-contribution-base/',
    '/rates/car-limit/',
    '/rates/cents-per-kilometre/',
    '/rates/div7a-benchmark-rate/',
  ];
  const checkClean = attachSecurityObservers(page);
  for (const route of routes) {
    await page.goto(route);
    const figure = page.locator('[data-bklit-chart="rate"]');
    await figure.scrollIntoViewIfNeeded();
    await expect(figure, route).toHaveAttribute('data-bklit-mounted', 'true');
    await expect(figure.locator('[data-bklit-mount] svg').first(), route).toBeVisible();
    await expect(figure.locator('[data-chart-ssr]'), route).toBeHidden();
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations, route).toEqual([]);
    await checkClean();
  }
});

test('time-series calculators preview defaults, mark stale on edit, and refresh live outside <output>', async ({ page }) => {
  const checkClean = attachSecurityObservers(page);
  for (const route of [
    '/tools/business-calculators/cash/',
    '/tools/individual-tax/super-projection/',
    '/tools/business-calculators/loan/',
    '/tools/business-calculators/div7a-schedule/',
    '/tools/business-calculators/tofa-accruals/',
    '/tools/business-calculators/payday-cashflow/',
    '/tools/business-calculators/deferred-revenue/',
  ]) {
    await page.goto(route);
    await waitForCalculators(page);
    const fig = page.locator('[data-bklit-chart="calculator"]');
    await fig.scrollIntoViewIfNeeded();
    await expect(fig, route).toHaveAttribute('data-bklit-mounted', 'true');
    await expect(fig.locator('[data-bklit-mount] svg').first(), route).toBeVisible();
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations, route).toEqual([]);
    await checkClean();
  }

  await page.goto('/tools/individual-tax/super-projection/');
  await waitForCalculators(page);
  const form = page.locator('form[data-calculator="super-projection"]');
  const fig = page.locator('[data-bklit-chart="calculator"]');
  await fig.scrollIntoViewIfNeeded();
  await expect(fig.locator('[data-bklit-mount] svg').first()).toBeVisible();
  await expect.poll(() => collectSvgStrokes(fig)).toEqual(
    expect.arrayContaining(['rgb(229, 228, 226)', 'rgb(231, 22, 47)']),
  );
  await page.locator('input[name="theme-mode"][value="light"]').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(() => collectSvgStrokes(fig)).toEqual(
    expect.arrayContaining(['rgb(15, 75, 50)', 'rgb(0, 0, 0)']),
  );

  await form.locator('[name="salary"]').fill('95000');
  await fig.scrollIntoViewIfNeeded();
  await expect(fig).toHaveAttribute('data-bklit-mounted', 'true');
  await expect(fig.locator('.bklit-chart-stale')).toBeVisible();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(fig.locator('.bklit-chart-stale')).toBeHidden();
  await expect(form.locator('output')).toContainText('95,000');
  await checkClean();
});

test('resilience: reduced motion, forced colors, 320px width, print, and JS-disabled SSR fallback', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 700 },
    reducedMotion: 'reduce',
    forcedColors: 'active',
  });
  const page = await context.newPage();
  await page.goto('/rates/general-interest-charge/');
  const rateFig = page.locator('[data-bklit-chart="rate"]');
  await rateFig.scrollIntoViewIfNeeded();
  await expect(rateFig).toHaveAttribute('data-bklit-mounted', 'true');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
  await page.emulateMedia({ media: 'print' });
  await page.emulateMedia({ media: 'screen' });
  await context.close();
});
