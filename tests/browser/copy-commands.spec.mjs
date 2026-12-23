// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from '@playwright/test';

test('copy reports pending work and prevents overlapping clipboard requests', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => new Promise((resolve, reject) => {
        window.finishCopy = resolve;
        window.failCopy = reject;
      }) },
    });
  });
  await page.goto('/tools/australian-tax-ai-agents/#install');
  await page.locator('label[for="adopt-claude"]').click();
  const copy = page.getByRole('button', { name: 'Copy: claude code install command' });
  const status = copy.locator('..').getByRole('status');
  for (const outcome of ['success', 'failure']) {
    await copy.click();
    await expect(status).toHaveText('Copying command...');
    await expect(copy).toBeDisabled();
    await page.evaluate(result => {
      if (result === 'success') window.finishCopy();
      else window.failCopy(new Error('Clipboard denied'));
    }, outcome);
    await expect(copy).toBeEnabled();
    await expect(status).toHaveText(outcome === 'success'
      ? 'Copied to clipboard.' : 'Copy unavailable. Select the command and copy it manually.');
  }
});

test('install commands report copy success and denial without changing the action', async ({ page }) => {
  // Keep the operating-system clipboard untouched and exercise both permission outcomes.
  await page.addInitScript(() => {
    window.copiedCommands = [];
    window.denyCopy = false;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          if (window.denyCopy) throw new DOMException('Permission denied', 'NotAllowedError');
          window.copiedCommands.push(text);
        },
      },
    });
  });
  await page.goto('/tools/australian-tax-ai-agents/#install');
  await page.locator('label[for="adopt-claude"]').click();
  const command = page.getByRole('region', { name: 'Claude Code install command' });
  const wrap = command.locator('..');
  const copy = wrap.getByRole('button', { name: 'Copy: claude code install command' });
  const status = wrap.getByRole('status');

  await copy.focus();
  await page.keyboard.press('Enter');
  await expect(status).toContainText('Copied');
  await expect(copy).toHaveText('Copy');
  await expect(copy).toBeFocused();
  expect(await page.evaluate(() => window.copiedCommands)).toEqual([
    'claude mcp add aus-accounting -- uvx --from aus-accounting-mcp==0.17.2 aus-accounting-mcp',
  ]);

  await page.evaluate(() => { window.denyCopy = true; });
  await copy.click();
  await expect(status).toContainText('Select the command and copy it manually');
  await expect(command).toBeVisible();
  await expect(copy).toHaveText('Copy');

  await page.evaluate(() => { window.denyCopy = false; });
  await copy.click();
  await expect(status).toContainText('Copied');
  expect(await page.evaluate(() => window.copiedCommands)).toHaveLength(2);
});

test('copy controls remain usable at narrow widths', async ({ page }) => {
  await page.goto('/tools/australian-tax-ai-agents/#install');
  await page.locator('label[for="adopt-claude"]').click();
  const copy = page.getByRole('button', { name: 'Copy: claude code install command' });
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const box = await copy.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
});

test('install commands stay selectable when the clipboard API is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await page.goto('/tools/australian-tax-ai-agents/#install');
  await page.locator('label[for="adopt-claude"]').click();
  const command = page.getByRole('region', { name: 'Claude Code install command' });
  await expect(command).toBeVisible();
  await command.focus();
  await expect(command).toBeFocused();
  await expect(page.getByRole('button', { name: /Copy:/ })).toHaveCount(0);
});

test('rate query copies its full text and keeps a manual fallback', async ({ page }) => {
  await page.addInitScript(() => {
    window.copiedQuery = null;
    window.denyCopy = false;
    Object.defineProperty(navigator, 'clipboard', {
      value: { async writeText(text) {
        if (window.denyCopy) throw new DOMException('Permission denied', 'NotAllowedError');
        window.copiedQuery = text;
      } },
    });
  });
  await page.goto('/rates/');
  await page.locator('#excel summary').click();
  const query = page.getByRole('region', { name: 'Power Query import for super guarantee rates' });
  const copy = page.getByRole('button', { name: 'Copy: power query import for super guarantee rates' });
  const status = query.locator('..').getByRole('status');
  await copy.focus();
  await page.keyboard.press('Enter');
  await expect(status).toHaveText('Copied to clipboard.');
  expect(await page.evaluate(() => window.copiedQuery)).toBe((await query.textContent()).trim());
  await expect(copy).toBeFocused();

  await page.evaluate(() => { window.denyCopy = true; });
  await copy.click();
  await expect(status).toContainText('copy it manually');
  await expect(query).toBeVisible();

});

test('rate query stays selectable when clipboard access is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await page.goto('/rates/');
  await page.locator('#excel summary').click();
  await expect(page.getByRole('button', { name: 'Copy: power query import for super guarantee rates' })).toHaveCount(0);
  const query = page.getByRole('region', { name: 'Power Query import for super guarantee rates' });
  await query.focus();
  await expect(query).toBeFocused();
});
