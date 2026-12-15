// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from '@playwright/test';

test('the published directory contains unique local destinations from each collection', async ({ request }) => {
  const response = await request.get('/assets/directory.json');
  expect(response.ok()).toBe(true);
  const rows = await response.json();
  const paths = rows.map(([path]) => path);
  expect(new Set(paths).size).toBe(rows.length);
  expect(paths.every(path => /^\/(?!\/)/.test(path) && !path.includes('\\'))).toBe(true);
  expect(paths).toEqual(expect.arrayContaining([
    '/tools/individual-tax/study-loan/',
    '/tools/business-calculators/div7a/',
    '/tools/ozzit/functions/financial/#oz-yeartodate',
    '/tools/accounting-questions/investments-local/#q100',
    '/rates/study-loan-repayment/',
    '/tools/depreciation-rates/',
    '/tools/coal-lsl-levy/',
  ]));
});

test('enabling search keeps the first tools in place', async ({ page }) => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/assets/tool-filter.mjs*', async route => {
    await pending;
    await route.continue();
  });
  const navigation = page.goto('/tools/', { waitUntil: 'commit' });
  const links = page.locator('.task-routes');
  const top = () => links.evaluate(el => el.getBoundingClientRect().top);
  let before;
  try {
    await navigation;
    await expect(links).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    before = await top();
  } finally {
    release();
  }
  await expect(page.locator('#tool-search')).toBeVisible();
  expect(await top()).toBeCloseTo(before, 0);
});

test('directory search matches aliases across collections without sending the query', async ({ page }) => {
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto('/tools/');
  const search = page.locator('#tool-search');
  await search.fill('HECS');
  const results = page.locator('#directory-results');
  await expect(results.locator('a[href="/tools/individual-tax/study-loan/"]')).toBeVisible();
  await expect(results.locator('a[href="/rates/study-loan-repayment/"]')).toBeVisible();
  await page.getByRole('radio', { name: 'Browser' }).check();
  await expect(results.locator('a[href="/rates/study-loan-repayment/"]')).toHaveCount(0);
  await expect(results.locator('a[href="/tools/individual-tax/study-loan/"]')).toBeVisible();
  await search.fill('Div7A');
  await expect(results.locator('a[href="/tools/business-calculators/div7a/"]')).toBeVisible();
  expect(requests.filter(url => /hecs|div7a/i.test(url))).toEqual([]);
  expect(new URL(page.url()).search).toBe('');
});

test('an empty hub result offers the matching calculator in another collection', async ({ page }) => {
  await page.goto('/tools/business-calculators/#main');
  await page.locator('#calc-search').fill('HECS');
  await expect(page.locator('#directory-results a[href="/tools/individual-tax/study-loan/"]')).toBeVisible();
  await page.locator('#calc-search').fill('LCT');
  await expect(page.locator('#luxury-car-tax')).toBeVisible();
  await expect(page.locator('#directory-results a')).toHaveCount(0);
  await expect(page).toHaveURL(/\/tools\/business-calculators\/#main$/);
});

test('a question section stays put and the question finder crosses topic boundaries', async ({ page }) => {
  await page.goto('/tools/accounting-questions/#getting-started');
  await page.locator('#all-questions').fill('income tax bill');
  await expect(page.locator('#directory-results a[href="/tools/accounting-questions/general-tax/#q1"]')).toBeVisible();
  await expect(page).toHaveURL(/\/tools\/accounting-questions\/#getting-started$/);
});

test('the missing page offers local search and recovers when the index is unavailable', async ({ page }) => {
  await page.route('**/assets/directory.json', route => route.fulfill({ status: 503 }));
  await page.goto('/404.html');
  await page.locator('#tool-search').fill('stamp duty');
  await expect(page.locator('#directory-status')).toContainText('unavailable');
  await expect(page.locator('.links a[href="/tools/business-calculators/"]')).toBeVisible();
  await page.unroute('**/assets/directory.json');
  await page.locator('#tool-search').fill('WorkCover');
  await expect(page.locator('#directory-results a[href="/tools/business-calculators/workers-compensation/"]')).toBeVisible();
});
