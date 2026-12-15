// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { waitForCalculator } from './calculator-ready.mjs';
import { observePageHealth } from './health.mjs';
import { projectKind } from './project-kind.mjs';

const sample = '<span data-import-marker>sample</span>';

test('disabled health statement rows stay out of links and exports', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async text => { window.copiedScenario = text; } },
  }));
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  await form.locator('details.calc-refinements > summary').click();
  await form.locator('input[name=phi][value=yes]').check();
  const rows = form.locator('#income-tax-phi-lines');
  await rows.fill('fictional-private-marker');
  await form.getByRole('button', { name: 'Copy share link' }).click();
  await expect(form.locator('.calc-utility-status')).toContainText('required format');
  expect(await page.evaluate(() => window.copiedScenario)).toBeUndefined();
  await form.locator('input[name=phi][value=no]').check();
  await expect(rows).toBeDisabled();
  await form.getByRole('button', { name: 'Copy share link' }).click();
  const link = await page.evaluate(() => window.copiedScenario);
  expect(link).toContain('f.phi=no');
  expect(link).not.toContain('phi-lines');
  expect(link).not.toContain('fictional-private-marker');
  const download = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Export JSON' }).click();
  const stream = await (await download).createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const file = Buffer.concat(chunks).toString();
  expect(JSON.parse(file).inputs.phi).toBe('no');
  expect(file).not.toContain('phi-lines');
  expect(file).not.toContain('fictional-private-marker');
});

test('saved question searches display markup as literal text', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/accounting-questions/?q=' + encodeURIComponent(sample));
  await expect(page.locator('#question-search-context')).toContainText(sample);
  await expect(page.locator('[data-import-marker]')).toHaveCount(0);
  health.assertHealthy();
});

test('invalid preferences, fragments and files do not inject markup or replace inputs', async ({ page }) => {
  const health = observePageHealth(page);
  await page.addInitScript(value => {
    for (const key of ['duguid-theme', 'duguid-view-mode', 'duguid:income-year']) localStorage.setItem(key, value);
  }, sample);
  const hash = new URLSearchParams({ v: '1', calc: 'gst', 'f.amount': '999', ['f.' + sample]: '1' });
  await page.goto('/tools/business-calculators/gst/#' + hash);
  const form = page.locator('form[data-calculator="gst"]');
  const status = form.locator('.calc-utility-status');
  await waitForCalculator(form);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-view-mode', 'human');
  await expect(status).toHaveText('Unsupported or excluded field in share link.');
  await expect(form.locator('#gst-amount')).toHaveValue('110');
  await form.locator('#gst-amount').fill('222');
  await form.locator('input[type="file"]').setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, calculator: 'gst', inputs: { amount: '444', [sample]: '1' } })),
  });
  await expect(status).toHaveText('Unsupported or excluded field in scenario.');
  await expect(form.locator('#gst-amount')).toHaveValue('222');
  await expect(page.locator('[data-import-marker]')).toHaveCount(0);
  health.assertHealthy();
});

for (const theme of ['dark', 'light']) {
  test(`collection cards preserve text contrast on hover, press and focus in ${theme} mode`, async ({ page }, testInfo) => {
    test.skip(projectKind(testInfo) !== 'desktop', 'Hover requires a pointer');
    await page.addInitScript(value => localStorage.setItem('duguid-theme', value), theme);
    await page.goto('/tools/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const card = page.locator('.tools-spotlight__card').first();
    await card.evaluate(el => { el.style.transition = 'none'; });
    const checkContrast = async () => {
      const scan = await new AxeBuilder({ page }).include('.tools-spotlight__card').withRules(['color-contrast']).analyze();
      expect(scan.violations).toEqual([]);
    };
    await card.hover();
    await checkContrast();
    await page.mouse.down();
    try {
      expect(await card.evaluate(el => el.matches(':active'))).toBe(true);
      await checkContrast();
    } finally {
      await page.mouse.move(0, 0);
      await page.mouse.up();
    }
    await page.keyboard.press('Tab');
    await card.focus();
    expect(await card.evaluate(el => el.matches(':focus-visible'))).toBe(true);
    await checkContrast();
  });

  test(`the standalone income tax embed passes axe in ${theme} mode`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('duguid-theme', value), theme);
    await page.goto('/tools/individual-tax/income-tax/embed/');
    await waitForCalculator(page.locator('#income-tax form'));
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(scan.violations).toEqual([]);
  });
}
