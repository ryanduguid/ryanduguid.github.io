// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from '@playwright/test';
import { directoryRows, ranked, words } from '../../assets/directory-search.mjs';
import { waitForPendingFonts } from './visual.mjs';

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

// Searches with 1 obvious page. A new page or description must not push that page down.
test('an obvious search puts the obvious page first', async ({ request }) => {
  const rows = directoryRows(await (await request.get('/assets/directory.json')).json());
  const first = Object.fromEntries(Object.entries({
    'bas': '/tools/bas-due-dates/',
    'gst': '/tools/business-calculators/gst/',
    'gst 2026-27': '/tools/business-calculators/gst/',
    'first home': '/tools/business-calculators/first-home-owner-grant/',
    'debt': '/tools/business-calculators/debt-forgiveness/',
    'income tax': '/tools/individual-tax/income-tax/',
    'tax rates 2026-27': '/rates/individual-income-tax/',
    'take home pay': '/tools/individual-tax/take-home-pay/',
    'super guarantee': '/rates/super-guarantee/',
    'company tax': '/tools/business-calculators/company-tax/',
    'div 7a': '/tools/business-calculators/div7a/',
    'stamp duty': '/tools/business-calculators/transfer-duty/',
    'land tax': '/tools/business-calculators/land-tax/',
    'capital gains tax': '/tools/business-calculators/cgt/',
    'depreciation': '/tools/depreciation-rates/',
    'cents per km': '/rates/cents-per-kilometre/',
    'hecs': '/tools/individual-tax/study-loan/',
    'payroll tax': '/tools/business-calculators/payroll-tax/',
    'december quarter bas': '/tools/bas-due-dates/',
    'when is super due': '/tools/business-calculators/sgc-payday/',
    'company tax return due date': '/tools/bas-due-dates/',
    'smsf annual return due date': '/tools/bas-due-dates/',
    'trust resolution': '/tools/accounting-questions/company-compliance/#q86',
    'made redundant': '/tools/business-calculators/termination-payment/',
    'pay rise': '/tools/individual-tax/take-home-pay/',
    'franked dividend': '/tools/business-calculators/company-tax/',
    'rental loss': '/tools/business-calculators/rental-property/',
    'invoice template': '/tools/business-calculators/tax-invoice/',
    'selling shares': '/tools/business-calculators/cgt/',
    'late bas': '/tools/business-calculators/ato-penalties-interest/',
    'complete bas': '/tools/accounting-questions/gst-bas/#q36',
    'first employee': '/tools/business-calculators/staff/',
  }).map(([query, href]) => [query, [ranked(rows, words(query))[0]?.href, href]]));
  expect(Object.fromEntries(Object.entries(first).map(([query, [got]]) => [query, got])))
    .toEqual(Object.fromEntries(Object.entries(first).map(([query, [, href]]) => [query, href])));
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
    await waitForPendingFonts(page);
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
