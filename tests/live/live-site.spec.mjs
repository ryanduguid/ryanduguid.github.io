// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// What the checks before a deploy cannot see: whether the published calculators still answer, the
// depreciation pages still show their figures and the certificates still have time to run.
// Every figure is fictional and each run makes about 30 ordinary page loads.
import { readFileSync } from 'node:fs';
import { connect } from 'node:tls';
import { expect, test } from '@playwright/test';

const result = (page) => page.locator('form output').first();
const calculate = (page) => page.getByRole('button', { name: 'Calculate', exact: true }).first().click();

test('the GST calculator answers', async ({ page }) => {
  await page.goto('/tools/business-calculators/gst/');
  await page.getByLabel('Amount (AUD)').fill('550');
  await calculate(page);
  await expect(result(page)).toContainText('$50.00');
});

test('the income tax calculator answers', async ({ page }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await form.locator('input[name="year"][value="2025-26"]').check();
  await form.locator('input[name="residency"][value="foreign"]').check();
  await form.getByLabel('Taxable income (whole dollars)', { exact: true }).fill('100000');
  await calculate(page);
  await expect(result(page)).toContainText('$30,000.00');
});

test('the Payday Super calculator answers', async ({ page }) => {
  await page.goto('/tools/business-calculators/sgc-payday/');
  await page.getByLabel('Payday', { exact: true }).fill('2026-08-06');
  await calculate(page);
  await expect(result(page)).toContainText('Monday 17 August 2026');
});

test('the Coal LSL levy calculator answers', async ({ page }) => {
  await page.goto('/tools/coal-lsl-levy/');
  await page.locator('#reportingMonth').fill('2026-09');
  await page.locator('#baseRate').fill('10000');
  await page.locator('#sacrificed').fill('0');
  await calculate(page);
  await expect(page.locator('[data-result-kind="levy"] strong')).toHaveText('$270.00');
});

test('the depreciation finder answers', async ({ page }) => {
  await page.goto('/tools/depreciation-rates/?q=fridges');
  await expect(page.locator('#finder-results').getByRole('rowheader', { name: /^Refrigerators/ }).first()).toBeVisible();
});

test('20 depreciation pages show their asset, a life and the prime cost rate for it', async ({ request }) => {
  const read = (name) => JSON.parse(readFileSync(new URL(`../../tools/depreciation-rates/${name}`, import.meta.url), 'utf8'));
  // Pages for 1 row, whose key ends with the asset as the determination words it.
  const rows = read('effective-life-pages.json').pages.filter(({ key }) => key.length > 2 && key[0] !== 'N');
  // A different 20 each day, spread over the tables, so every page is read about once a year.
  const day = Math.floor(Date.now() / 86_400_000);
  const step = Math.floor(rows.length / 20);
  for (let index = 0; index < 20; index += 1) {
    const { key, url } = rows[index * step + (day % step)];
    const response = await request.get(url);
    expect(response.status(), url).toBe(200);
    const text = (await response.text()).replace(/<[^>]*>/g, ' ').replace(/&#39;|&rsquo;/g, '’').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&').replace(/\s+/g, ' ');
    expect(text, url).toContain(key.at(-1).replace(/'/g, '’').split(/[\s(,]/)[0]);
    // '5 years', or '12 1/2 years' and '1/2 years' as the determination prints a part year.
    const [life, whole = 0, top = 0, bottom = 1] = / has an effective life of (?:(\d+) )?(?:(\d)\/(\d) )?years? /.exec(text) ?? [];
    expect(life, `${url} states a life`).toBeTruthy();
    expect(text, `${url} prime cost rate`).toContain(`Prime cost rate ${(100 / (Number(whole) + top / bottom)).toFixed(2)}%`);
  }
});

// GitHub Pages serves the site and Cloudflare stands in front of it, each with its own certificate.
// Both renew with about 30 days left, so under 21 days means a renewal has failed.
for (const [name, host] of [['visitors reach', 'duguid.com.au'], ['GitHub Pages holds', 'ryanduguid.github.io']]) {
  test(`the certificate ${name} has 21 days left`, async () => {
    const expires = await new Promise((resolve, reject) => {
      const socket = connect({ host, port: 443, servername: 'duguid.com.au', timeout: 20_000 }, () => {
        resolve(new Date(socket.getPeerCertificate().valid_to));
        socket.end();
      });
      socket.on('error', reject).on('timeout', () => socket.destroy(new Error(`${host} did not answer`)));
    });
    expect(Math.floor((expires.getTime() - Date.now()) / 86_400_000), `expires ${expires.toISOString()}`).toBeGreaterThanOrEqual(21);
  });
}
