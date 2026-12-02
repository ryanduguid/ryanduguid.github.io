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

async function measureChipFocusOutline(figure, page) {
  await figure.getByRole('button', { name: '0d', exact: true }).focus();
  await page.keyboard.press('Tab');
  return figure.getByRole('button', { name: '15d', exact: true }).evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      focusVisible: el.matches(':focus-visible'),
      outlineColor: cs.outlineColor,
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
    };
  });
}

test('homepage mounts Lumbridge Bklit chart with radio controls, dark/light contrast, and zero CSP/axe issues', async ({ page }) => {
  const checkClean = attachSecurityObservers(page);
  await page.goto('/');
  const root = page.locator('[data-bklit-chart="lumbridge-daily"]');
  await root.scrollIntoViewIfNeeded();
  await expect(root).toHaveAttribute('data-bklit-mounted', 'true');
  await expect(root.locator('[data-bklit-mount] svg').first()).toBeVisible();
  await expect(root.locator('[data-chart-ssr]')).toBeHidden();

  const chartRoot = root.locator('.bklit-chart-root');
  const darkTokens = await chartRoot.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      primary: cs.getPropertyValue('--chart-line-primary').trim().toLowerCase(),
      secondary: cs.getPropertyValue('--chart-line-secondary').trim().toLowerCase(),
    };
  });
  expect(darkTokens).toEqual({ primary: '#fffff0', secondary: '#e7162f' });
  await expect.poll(() => collectSvgStrokes(root)).toEqual(
    expect.arrayContaining(['rgb(255, 255, 240)', 'rgb(255, 156, 145)']),
  );

  // Light theme switch parity (at 45d delay so both positive and negative strokes render)
  const lightRadio = page.locator('input[name="theme-mode"][value="light"]');
  await lightRadio.check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const lightTokens = await chartRoot.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      primary: cs.getPropertyValue('--chart-line-primary').trim().toLowerCase(),
      secondary: cs.getPropertyValue('--chart-line-secondary').trim().toLowerCase(),
    };
  });
  expect(lightTokens).toEqual({ primary: '#0f4b32', secondary: '#000000' });
  await expect.poll(() => collectSvgStrokes(root)).toEqual(
    expect.arrayContaining(['rgb(15, 75, 50)', 'rgb(153, 0, 36)']),
  );

  await root.locator('[data-cash-controls] input[value="0"]').check({ force: true });
  await expect(root).toHaveAttribute('data-state', 'ok');
  await expect(root.locator('[data-cash-min-value]')).toHaveText('$16,800');
  await expect(root.locator('[data-cash-status]')).toContainText('0 days');

  const chartBox = await root.locator('[data-bklit-mount]').boundingBox();
  if (chartBox) {
    await page.mouse.move(chartBox.x + chartBox.width * 0.5, chartBox.y + chartBox.height * 0.5);
  }

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
  await checkClean();
});

test('cash flow case study mounts LumbridgeComparisonChart and retains provenance link', async ({ page }) => {
  const checkClean = attachSecurityObservers(page);
  await page.goto('/examples/profit-vs-cash-flow/');
  const figure = page.locator('[data-bklit-chart="lumbridge-comparison"]');
  await figure.scrollIntoViewIfNeeded();
  await expect(figure).toHaveAttribute('data-bklit-mounted', 'true');
  await expect(figure.locator('[data-bklit-mount] svg').first()).toBeVisible();
  await expect(figure.locator('[data-chart-ssr]')).toBeHidden();

  await expect.poll(() => collectSvgStrokes(figure)).toEqual(
    expect.arrayContaining(['rgb(255, 255, 240)', 'rgb(255, 156, 145)', 'rgb(154, 154, 154)']),
  );
  expect(await measureChipFocusOutline(figure, page)).toEqual({
    focusVisible: true,
    outlineColor: 'rgb(255, 255, 240)',
    outlineStyle: 'solid',
    outlineWidth: '3px',
  });

  await page.locator('input[name="theme-mode"][value="light"]').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(() => collectSvgStrokes(figure)).toEqual(
    expect.arrayContaining(['rgb(15, 75, 50)', 'rgb(153, 0, 36)', 'rgb(96, 96, 96)']),
  );
  expect(await measureChipFocusOutline(figure, page)).toEqual({
    focusVisible: true,
    outlineColor: 'rgb(0, 0, 0)',
    outlineStyle: 'solid',
    outlineWidth: '3px',
  });

  await figure.getByRole('button', { name: 'Daily' }).click();
  await figure.getByRole('button', { name: '0d', exact: true }).click();
  await expect(figure.locator('[data-state="ok"]')).toBeVisible();
  await expect(page.locator('#provenance a[href$="cash-preview.png"]')).toBeVisible();

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
  await checkClean();
});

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
    expect.arrayContaining(['rgb(255, 255, 240)', 'rgb(231, 22, 47)']),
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
  await page.goto('/examples/profit-vs-cash-flow/');
  const forcedFig = page.locator('[data-bklit-chart="lumbridge-comparison"]');
  await forcedFig.scrollIntoViewIfNeeded();
  await expect(forcedFig).toHaveAttribute('data-bklit-mounted', 'true');
  const forcedFocus = await measureChipFocusOutline(forcedFig, page);
  expect(forcedFocus.focusVisible).toBe(true);
  expect(forcedFocus.outlineStyle).toBe('solid');
  expect(forcedFocus.outlineWidth).toBe('3px');
  await context.close();

  const noJsContext = await browser.newContext({ javaScriptEnabled: false });
  const noJsPage = await noJsContext.newPage();
  await noJsPage.goto('/');
  await expect(noJsPage.locator('[data-bklit-chart="lumbridge-daily"] [data-chart-ssr]')).toBeVisible();
  await noJsPage.goto('/examples/profit-vs-cash-flow/');
  await expect(noJsPage.locator('[data-bklit-chart="lumbridge-comparison"] [data-chart-ssr] img')).toBeVisible();
  await noJsContext.close();
});
