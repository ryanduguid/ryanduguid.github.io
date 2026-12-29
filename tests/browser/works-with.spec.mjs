// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

test('software guides reflow and access tables can scroll at narrow widths', async ({ page }) => {
  for (const width of [320, 360, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ['/works-with/', '/works-with/xero/', '/works-with/myob/', '/works-with/claude/']) {
      await page.goto(route);
      await expect(page.locator('h1')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${route} at ${width}px`).toBeLessThanOrEqual(1);
      const tables = page.locator('.table-scroll');
      const count = await tables.count();
      if (width < 768) {
        for (let i = 0; i < count; i += 1) {
          const table = tables.nth(i);
          await table.focus();
          await table.press('ArrowRight');
          await expect.poll(() => table.evaluate(el => el.scrollLeft), { message: `${route} table ${i + 1} scrolls with the keyboard` }).toBeGreaterThan(0);
        }
      }
    }
  }
});

test('software discovery leads from Tools to the Xero setup and credential-free evaluation', async ({ page }) => {
  await page.goto('/tools/');
  await page.getByRole('link', { name: 'Works with Xero, MYOB and Claude', exact: true }).click();
  await expect(page).toHaveURL('/works-with/');
  await page.getByRole('link', { name: 'See Xero setup and access', exact: true }).click();
  await expect(page).toHaveURL('/works-with/xero/');
  await expect(page.getByRole('region', { name: 'Xero exporter access' })).toContainText('No ledger write access.');
  await page.getByRole('link', { name: 'Open the Xero installation and first run guide', exact: true }).click();
  await expect(page).toHaveURL('/tools/xero-trial-balance/#get-it');
  await expect(page.getByRole('heading', { name: 'Get it', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Works with Xero: setup and access', exact: true }).click();
  await page.getByRole('link', { name: 'reproduce the trial balance integrity evaluation', exact: true }).click();
  await expect(page).toHaveURL('/evaluate/xero-trial-balance-integrity/');
  await expect(page.locator('main')).toContainText('fictional');
});

test('MYOB discovery explains local Payday Super CSV profiles, remittance limits and access boundaries', async ({ page }) => {
  await page.goto('/works-with/');
  await page.getByRole('link', { name: 'See MYOB setup and access', exact: true }).click();
  await expect(page).toHaveURL('/works-with/myob/');
  await expect(page.getByRole('region', { name: 'MYOB CSV checker access' })).toContainText('No live MYOB API access');
  await expect(page.locator('#tool')).toContainText('--vendor myob-ar');
  await expect(page.locator('#tool')).toContainText('--vendor myob-business');
  await expect(page.locator('#limits')).toContainText('AT_RISK');
  await expect(page.locator('#limits')).toContainText('unverified against live MYOB payroll exports');
  await page.getByRole('link', { name: 'Open the Payday Super installation and CSV example guide', exact: true }).click();
  await expect(page).toHaveURL('/tools/payday-super/#try-example');
  await page.getByRole('link', { name: 'Works with MYOB: Payday Super CSV profiles and access boundaries', exact: true }).click();
  await expect(page).toHaveURL('/works-with/myob/');
  await page.getByRole('link', { name: 'reproduce the Payday Super timing evaluation', exact: true }).click();
  await expect(page).toHaveURL('/evaluate/payday-super-evidence/');
  await expect(page.locator('main')).toContainText('fictional');
});

test('Claude discovery distinguishes local MCP from skills and reaches the existing installer', async ({ page }) => {
  await page.goto('/works-with/');
  await page.getByRole('link', { name: 'See Claude setup and access', exact: true }).click();
  await expect(page).toHaveURL('/works-with/claude/');
  await expect(page.getByRole('region', { name: 'Claude accounting routes and access' })).toContainText('It has no Xero connection');
  await expect(page.locator('#choose')).toContainText('https://duguid.com.au/mcp');
  await expect(page.locator('#choose').getByRole('link', { name: 'when it stops answering' })).toHaveAttribute('href', '#connector-dates');
  await expect(page.getByRole('heading', { name: 'When the connector stops answering' })).toHaveAttribute('id', 'connector-dates');
  await expect(page.locator('#choose')).toContainText('local stdio server');
  await expect(page.locator('#choose')).toContainText('do not disable the agent’s other tools');
  await expect(page.locator('#quickstart').getByRole('link', { name: 'Aus Accounting in Claude’s directory' })).toHaveAttribute('href', 'https://claude.ai/directory/connectors/aus-accounting');
  await expect(page.locator('#quickstart')).toContainText('arguments.facts');
  await expect(page.locator('#quickstart')).toContainText('calculate_tax_worksheet');
  await expect(page.locator('#quickstart')).toContainText('A$100.00');
  await expect(page.locator('#quickstart')).toContainText('A$1,000.00');
  await expect(page.locator('#quickstart')).toContainText('source link');
  await expect(page.locator('#quickstart')).toContainText('"year":"2024-25"');
  await expect(page.locator('#quickstart')).toContainText('validation refusal');
  await expect(page.locator('#quickstart')).toContainText('direct HTTP inspection');
  await expect(page.locator('#quickstart')).toContainText('calc_payday_super_deadline refuses from 31 March 2027 00:00 UTC (11 am AEDT)');
  await expect(page.locator('#quickstart')).toContainText('the other 13 tools keep answering until 30 June 2027 00:00 UTC (10 am AEST, serve-until=2027-06-30), when all 14 stop');
  const fixtureText = await page.locator('#gst-quickstart-fixture').textContent();
  const fixture = JSON.parse(fixtureText ?? '{}');
  expect(fixture).toEqual({
    kind: 'gst',
    scope_confirmed: true,
    year: '2025-26',
    amount: '1100.00',
    gst_inclusive: true,
  });
  await expect(page.locator('#setup')).toContainText('manual pinned stdio setup');
  await expect(page.locator('#setup')).toContainText('not an MCPB bundle');
  await expect(page.getByRole('region', { name: 'Claude accounting pairing and trust boundaries' })).toContainText('Xero MCP configured with verified read-only scopes/tool access, or an authorised CSV export');
  await expect(page.getByRole('region', { name: 'Claude accounting pairing and trust boundaries' })).toContainText('This does not guarantee end-to-end local processing.');
  await expect(page.getByRole('region', { name: 'Claude accounting pairing and trust boundaries' })).toContainText('TPB(GS) 55/2026');
  await page.getByRole('link', { name: 'installation guide', exact: true }).first().click();
  await expect(page).toHaveURL('/tools/australian-tax-ai-agents/#install');
  await page.locator('label[for="adopt-claude"]').click();
  await expect(page.getByRole('region', { name: 'Claude Code install command' })).toContainText('claude mcp add aus-accounting');
  await page.getByRole('link', { name: 'Works with Claude: MCP and skills', exact: true }).click();
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Works with', exact: true }).click();
  await expect(page).toHaveURL('/works-with/');
});

test('hosted GST quickstart fixture verifies 2025-26 output and 2024-25 refusal contract', async ({ page, request }) => {
  await page.goto('/works-with/claude/');
  const fixture = JSON.parse((await page.locator('#gst-quickstart-fixture').textContent()) ?? '{}');
  expect(fixture).toEqual({
    kind: 'gst',
    scope_confirmed: true,
    year: '2025-26',
    amount: '1100.00',
    gst_inclusive: true,
  });

  if (process.env.VERIFY_HOSTED_MCP === '1') {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
      'User-Agent': 'duguid-site-verify/1.0',
    };
    const okRes = await request.post('https://duguid.com.au/mcp', {
      headers,
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'calculate_tax_worksheet', arguments: { facts: fixture } },
      },
    });
    expect(okRes.status()).toBe(200);
    const { version } = JSON.parse(readFileSync('.well-known/mcp/server-card.json', 'utf8'));
    expect(okRes.headers()['x-connector-release']).toContain(`aus-accounting-connector/v${version};`);
    expect(okRes.headers()['x-connector-release']).toMatch(/commit=[0-9a-f]{40};/);
    expect(okRes.headers()['x-connector-release']).toContain('serve-until=2027-06-30');
    const okPayload = JSON.parse((await okRes.json()).result.content[0].text);
    expect(okPayload.ok).toBe(true);
    expect(okPayload.amounts).toEqual({ gst: '100.00', exclusive: '1000.00', inclusive: '1100.00' });
    expect(okPayload.sources).toContain('https://smallbusiness.taxsuperandyou.gov.au/goods-and-services-tax/fast-facts');

    const badRes = await request.post('https://duguid.com.au/mcp', {
      headers,
      data: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'calculate_tax_worksheet', arguments: { facts: { ...fixture, year: '2024-25' } } },
      },
    });
    expect(badRes.status()).toBe(200);
    const badJson = await badRes.json();
    expect(badJson.result.isError).toBe(true);
    expect(badJson.result.content[0].text).toContain("Input should be '2025-26'");
  }
});

test('software guides and setup links remain available without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/works-with/');
    for (const [label, route, setupLabel] of [
      ['See Xero setup and access', '/works-with/xero/', 'Open the Xero installation and first run guide'],
      ['See MYOB setup and access', '/works-with/myob/', 'Open the Payday Super installation and CSV example guide'],
      ['See Claude setup and access', '/works-with/claude/', 'installation guide'],
    ]) {
      await page.getByRole('link', { name: label, exact: true }).click();
      await expect(page).toHaveURL(route);
      await expect(page.getByRole('link', { name: setupLabel, exact: true }).first()).toBeVisible();
      await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Works with', exact: true }).click();
    }
  } finally {
    await context.close();
  }
});
