// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { waitForCalculators } from './calculator-ready.mjs';
import { observePageHealth } from './health.mjs';
import { projectKind } from './project-kind.mjs';
import { waitForPendingFonts } from './visual.mjs';

test('the published stylesheet and Markdown editions load from the served site', async ({ page, request }) => {
  await page.goto('/');
  const bundle = await page.locator('link[rel="stylesheet"][href^="/assets/screen.css?"]').getAttribute('href');
  expect(bundle).toMatch(/^\/assets\/screen\.css\?v=[a-f0-9]{16}$/);
  expect((await request.get('/assets/screen.css?v=old')).headers()['content-type']).toContain('text/css');
  expect((await request.get(bundle)).headers()['content-type']).toContain('text/css');
  for (const [route, content] of [
    ['/', /\[Source data\]\(https:\/\/duguid\.com\.au\/assets\/examples\/lumbridge\/sensitivity\.json\)[\s\S]*\\?\$35,957\.55[\s\S]*\(?\\?\$25,160\)?/],
    ['/examples/profit-vs-cash-flow/', /\[Download the Excel example\]\(https:\/\/duguid\.com\.au\/assets\/examples\/lumbridge\/lumbridge\.xlsx\)/],
    ['/tools/business-calculators/margin/', /^\|\s*---\s*\|/m],
    ['/tools/depreciation-rates/', /Every row is in the \[data file\]\(https:\/\/duguid\.com\.au\/tools\/depreciation-rates\/effective-life\.json\)/],
    ['/tools/depreciation-rates/asset/working-dogs/', /\| Effective life \| 8 years \|/],
    ['/tools/ozzit/functions/dates/', /`[^\n`]+\([^\n`]*\)`/],
  ]) {
    const response = await request.get(route + 'index.md');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/^text\/(markdown|plain)\b/);
    const edition = await response.text();
    expect(edition.match(/^# .+/gm)).toHaveLength(1);
    expect(edition).toMatch(content);
    expect(edition).toContain('[Canonical page](https://duguid.com.au' + route + ')');
  }
});

test('page content renders while the view script loads and then restores Machine', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('duguid-view-mode', 'machine'));
  const { promise: pending, resolve: release } = Promise.withResolvers();
  await page.route('**/assets/view-mode.mjs?*', async route => {
    await pending;
    await route.continue();
  });
  await page.goto('/privacy/', { waitUntil: 'commit' });
  try {
    await expect(page.getByRole('heading', { name: 'Privacy and site use', exact: true })).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('radio', { name: 'Machine', exact: true })).toBeChecked();
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('Browser calculations');
});

for (const mode of ['idle', 'keyboard']) {
  test(`the mobile question index keeps its height while the view script loads (${mode})`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 823 });
    const { promise: pending, resolve: release } = Promise.withResolvers();
    await page.route(/\/assets\/(?:view-mode|hub-routes)\.mjs(?:\?.*)?$/, async route => {
      await pending;
      await route.continue();
    });
    await page.goto('/tools/accounting-questions/', { waitUntil: 'commit' });
    const index = page.getByRole('navigation', { name: 'Question topics' });
    const tax = index.getByRole('link', { name: 'Tax returns' });
    const articleTop = () => page.locator('.article-body').evaluate(el => el.getBoundingClientRect().top + window.scrollY);
    let initial;
    try {
      await expect(index).toBeVisible();
      await waitForPendingFonts(page);
      await expect(index.locator('details')).toHaveCount(0);
      initial = await articleTop();
      if (mode === 'keyboard') {
        await index.getByRole('link').first().focus();
        await page.keyboard.press('Tab');
        await expect(tax).toBeFocused();
        await expect(tax).toBeInViewport();
        expect(await articleTop()).toBe(initial);
      }
    } finally {
      release();
    }
    await page.waitForLoadState('load');
    await expect(page.locator('#question-filter')).toBeVisible();
    expect(await articleTop()).toBe(initial);
    if (mode === 'keyboard') {
      await expect(tax).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(index.getByRole('link', { name: 'Deductions' })).toBeFocused();
    } else {
      await index.locator('summary').press('Enter');
      await expect(tax).toBeVisible();
    }
  });
}

test('question topics stay reachable if the view script fails', async ({ page, browserName, isMobile }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.route('**/assets/view-mode.mjs?*', route => route.abort());
  await page.goto('/tools/accounting-questions/');
  const topics = page.getByRole('navigation', { name: 'Question topics' });
  if (browserName === 'webkit' && isMobile) {
    // Mobile WebKit has no mouse wheel.
    await expect(topics).toHaveCSS('overflow-y', 'auto');
    await topics.evaluate(el => el.scrollTo(0, el.scrollHeight));
  } else {
    await topics.hover();
    await page.mouse.wheel(0, 800);
  }
  await expect(topics.getByRole('link').last()).toBeInViewport();
  const link = topics.getByRole('link', { name: 'Tax returns' });
  await link.focus();
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
});

test('mobile view switch stays inside the header and clear of its links', async ({ page }) => {
  for (const width of [288, 320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/privacy/');
    const toggle = await page.getByRole('radiogroup', { name: 'View mode' }).boundingBox();
    const header = await page.locator('.site-header').boundingBox();
    const identity = await page.locator('.site-identity').boundingBox();
    expect(toggle.y).toBeGreaterThanOrEqual(header.y);
    expect(identity.x + identity.width).toBeLessThanOrEqual(toggle.x);
    expect(toggle.x + toggle.width).toBeLessThanOrEqual(width);
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await menu.click();
    const firstLink = await page.getByRole('navigation', { name: 'Primary' }).getByRole('link').first().boundingBox();
    expect(firstLink.y).toBeGreaterThanOrEqual(toggle.y + toggle.height);
    expect(await page.getByRole('radiogroup', { name: 'View mode' }).boundingBox()).toEqual(toggle);
  }
});

test('Tab reaches both switches and all five links without doubling back through the menu', async ({ page }) => {
  await page.goto('/');
  const rowOrder = await page.evaluate(() => CSS.supports('reading-flow: grid-rows'));
  const human = page.getByRole('radio', { name: 'Human', exact: true });
  const theme = page.getByRole('group', { name: 'Colour theme' }).getByRole('button');
  const menu = page.locator('.site-nav-toggle');
  const links = page.locator('.site-nav a');
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(menu).toBeVisible({ visible: width <= 640 });
    const viewFirst = rowOrder && width <= 896;
    await page.locator('.site-identity').focus();
    const controls = [theme.first(), theme.last()];
    if (viewFirst) controls.unshift(human);
    if (width <= 640) controls.push(menu);
    controls.push(...await links.all());
    if (!viewFirst) controls.push(human);
    for (const control of controls) {
      await page.keyboard.press('Tab');
      await expect(control).toBeFocused();
      if (control === menu) await page.keyboard.press('Enter');
    }
    await page.keyboard.press('Tab');
    await expect(page.locator('#tool-search')).toBeFocused();
  }
});

test('the Machine option says what it shows, beyond its tooltip', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('radio', { name: 'Machine', exact: true }))
    .toHaveAccessibleDescription('Shows the agent-readable text of this page.');
});

test('view mode defaults to Human and preserves the page when switching back', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/');
  const human = page.getByRole('radio', { name: 'Human', exact: true });
  const machine = page.getByRole('radio', { name: 'Machine', exact: true });
  await expect(human).toBeChecked();
  await expect(page.locator('main, [role="main"]')).toHaveCount(1);
  await page.locator('#adopt').scrollIntoViewIfNeeded();
  // On phones the switch scrolls away with the header, so a reader switches from
  // wherever the switch is in view; that position is the one that must survive.
  await machine.scrollIntoViewIfNeeded();
  const originalScroll = await page.evaluate(() => scrollY);
  await machine.check();
  const view = page.getByRole('main', { name: 'Machine view' });
  await expect(page.getByRole('main')).toHaveCount(1);
  await expect(view).toContainText('Source: https://duguid.com.au/');
  await expect(view).toContainText('Tools for Australian accountants');
  await expect(view).toContainText('$35,957.55');
  await expect(view).toContainText('($25,160)');
  await expect(view).toContainText('Source data');
  await expect(view).toContainText('https://duguid.com.au/examples/profit-vs-cash-flow/');
  await expect(view).toContainText('Nothing here is accounting, tax, legal or financial advice.');
  await expect(view).toContainText('Ryan Duguid, ABN 59 834 031 764');
  // The motto is a sign-off, not a footer note, so the page text leaves it out.
  await expect(view).not.toContainText(/fide fiducia/i);
  await expect(page.locator('#main')).toBeHidden();
  await expect(view).toContainText('This browser remembers your choice.');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  if (await menu.isVisible()) await menu.click();
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Tools' })).toBeVisible();
  if (await menu.isVisible()) await menu.click();
  await expect(page.locator('.site-header')).toBeVisible();
  expect(await page.locator('.site-header').evaluate((el) => el.inert)).toBe(false);
  await expect(page.getByRole('group', { name: 'Colour theme' })).toBeVisible();
  await human.check();
  await expect(page.locator('main, [role="main"]')).toHaveCount(1);
  await expect(page.locator('#machine-view')).toHaveCount(1);
  await expect(page.locator('#machine-view')).toBeHidden();
  await expect(page.locator('#machine-view')).not.toHaveAttribute('role', 'main');
  await expect(human).toBeFocused();
  await expect(page.locator('#main')).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(originalScroll);
  health.assertHealthy();
});

test('view controls remain usable without ResizeObserver', async ({ page }) => {
  const health = observePageHealth(page);
  await page.addInitScript(() => {
    delete window.ResizeObserver;
    localStorage.setItem('duguid-view-mode', 'machine');
  });
  await page.goto('/about/');
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('About Ryan Duguid');
  await page.getByRole('radio', { name: 'Human', exact: true }).check();
  await expect(page.getByRole('heading', { name: 'About Ryan Duguid', exact: true })).toBeVisible();
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await page.setViewportSize({ width: 320, height: 1000 });
  await page.getByRole('link', { name: 'See my accounting work samples' }).click();
  await expect.poll(() => page.evaluate(() => {
    const target = document.querySelector('#work-samples').getBoundingClientRect();
    return target.top >= document.querySelector('.site-header').getBoundingClientRect().bottom;
  })).toBe(true);
  health.assertHealthy();
});

test('enlarged header text keeps navigation clear of the view switch', async ({ page }) => {
  test.setTimeout(60_000);
  for (const width of [320, 390, 640, 641, 896, 897, 960, 1280]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/about/');
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    if (width <= 640) await menu.click();
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await page.evaluate(() => document.fonts.ready);
    const toggle = await page.getByRole('radiogroup', { name: 'View mode' }).boundingBox();
    const themeToggle = await page.getByRole('group', { name: 'Colour theme' }).boundingBox();
    const links = await page.locator('.site-header a').evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect();
      return { label: element.textContent, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }));
    const hits = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    expect(hits(themeToggle, toggle), `${width}px: theme vs view overlap`).toBe(false);
    for (const link of links) {
      expect(hits(link, toggle), `${width}px: ${link.label} vs view`).toBe(false);
      expect(hits(link, themeToggle), `${width}px: ${link.label} vs theme`).toBe(false);
      expect(link.x + link.width, `${width}px: ${link.label}`).toBeLessThanOrEqual(width + 1);
    }
    const nav = page.getByRole('navigation', { name: 'Primary' });
    expect(await nav.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.getByRole('radio', { name: 'Machine', exact: true }).check();
    await expect(page.getByRole('main', { name: 'Machine view' })).toBeVisible();
    await page.getByRole('radio', { name: 'Human', exact: true }).check();
    if (width <= 640) await menu.click();
    await expect(nav).toBeVisible();
    await page.getByRole('link', { name: 'See my accounting work samples' }).click();
    await expect.poll(() => page.evaluate(() => {
      const target = document.querySelector('#work-samples').getBoundingClientRect();
      const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
      return target.top >= document.querySelector('.site-header').getBoundingClientRect().bottom
        && Math.abs(target.top - padding) < 2;
    }), { timeout: 15_000 }).toBe(true);
    expect(await page.locator('.about-header > .lead-note').evaluate(element => element.clientWidth)).toBeGreaterThan(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  }
});

test('saved Machine mode follows the current page and synchronises other tabs', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Machine', exact: true }).check();
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Machine', exact: true })).toBeChecked();
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('Source: https://duguid.com.au/');
  await page.goto('/about/');
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('Source: https://duguid.com.au/about/');
  await page.goto('/privacy/');
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('Human or Machine view and Dark or Light theme');
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('duguid:income-year');
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement');
  const other = await context.newPage();
  await other.goto('/tools/');
  await expect(other.getByRole('radio', { name: 'Machine', exact: true })).toBeChecked();
  await other.getByRole('radio', { name: 'Human', exact: true }).check();
  await expect(page.locator('input[name="view-mode"][value="human"]')).toBeChecked();
  await expect(page.locator('#main')).toBeVisible();
});

test('view mode works with keyboard, narrow screens and forced colours', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/tools/accounting-questions/');
  const human = page.getByRole('radio', { name: 'Human', exact: true });
  const machine = page.getByRole('radio', { name: 'Machine', exact: true });
  await human.focus();
  await page.keyboard.press('ArrowRight');
  await expect(machine).toBeChecked();
  await expect(machine).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(human).toBeChecked();
  await expect(human).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(machine).toBeFocused();
  const view = page.getByRole('main', { name: 'Machine view' });
  await expect(view).toContainText('Source: https://duguid.com.au/tools/accounting-questions/');
  expect(await view.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (await page.evaluate(() => CSS.supports('reading-flow: grid-rows'))) {
    for (const control of ['Dark', 'Light', 'Menu']) {
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: control, exact: true })).toBeFocused();
    }
  }
  await page.keyboard.press('Tab');
  await expect(view).toBeFocused();
  await page.keyboard.press('PageDown');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations.filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
  await page.emulateMedia({ forcedColors: 'active' });
  await machine.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('input[name="view-mode"][value="human"]')).toBeChecked();
  await expect(page.locator('#main')).toBeVisible();
});

test('storage denial does not prevent switching views', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
  });
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await page.getByRole('radio', { name: 'Machine', exact: true }).check();
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('Source: https://duguid.com.au/tools/coal-lsl-levy/');
  await page.getByRole('radio', { name: 'Human', exact: true }).check();
  await expect(page.locator('#main')).toBeVisible();
  health.assertHealthy();
});

test('text download failures offer a working way back and can be retried', async ({ page }) => {
  await page.route('**/index.txt', route => route.fulfill({ status: 503, body: 'Unavailable' }));
  await page.goto('/');
  await page.getByRole('radio', { name: 'Machine', exact: true }).check();
  await expect(page.getByRole('status')).toContainText('Page text could not be loaded.');
  await expect(page.getByRole('link', { name: 'Open full text' })).toHaveAttribute('href', '/llms-full.txt');
  await page.getByRole('button', { name: 'Back to Human view' }).click();
  await expect(page.getByRole('radio', { name: 'Human', exact: true })).toBeFocused();
  await expect(page.locator('#main')).toBeVisible();
  await page.unroute('**/index.txt');
  await page.getByRole('radio', { name: 'Machine', exact: true }).check();
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('Source: https://duguid.com.au/');
});

test('Human content stays usable when JavaScript is disabled', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL, viewport: { width: 320, height: 844 } });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('#main')).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'View mode' })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Machine-readable index', exact: true })).toBeVisible();
  const links = page.locator('.site-nav a');
  await expect(page.locator('.site-nav-toggle')).toBeHidden();
  await expect(links).toHaveCount(5);
  await page.locator('.site-identity').focus();
  for (const link of await links.all()) {
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    const box = await link.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  await page.goto('/tools/accounting-questions/');
  const topics = page.getByRole('navigation', { name: 'Question topics' });
  await expect(topics.getByRole('link', { name: 'Tax returns' })).toBeVisible();
  await context.close();
});

test('saved Machine mode renders the unindexed not-found page without a text download', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/');
  await page.getByRole('radio', { name: 'Machine', exact: true }).check();
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('Source: https://duguid.com.au/');
  let textRequests = 0;
  await page.route('**/index.txt', route => {
    textRequests += 1;
    return route.abort();
  });
  await page.goto('/404.html');
  await expect(page.getByRole('main', { name: 'Machine view' })).toContainText('No page at this address.');
  expect(textRequests).toBe(0);
  await page.getByRole('radio', { name: 'Human', exact: true }).check();
  await expect(page.getByRole('link', { name: 'Home', exact: true })).toBeVisible();
  health.assertHealthy();
});

test('machine-view status text stays out of ordinary extraction but loads at runtime', async ({ page, request }) => {
  const delivered = await (await request.get('/')).text();
  expect(delivered).not.toContain('Loading page text');
  expect(delivered).not.toContain('Page text could not be loaded');
  expect(delivered).toMatch(/<section[^>]*id="machine-view"[^>]*data-nosnippet/);

  await page.goto('/');
  const extracted = await page.evaluate(() => document.body.innerText);
  for (const status of ['Loading page text', 'Page text could not be loaded']) {
    expect(extracted).not.toContain(status);
  }

  const { promise: pending, resolve: release } = Promise.withResolvers();
  await page.route('**/index.txt', async (route) => {
    await pending;
    await route.continue();
  });
  await page.getByRole('radio', { name: 'Machine', exact: true }).check();
  const view = page.getByRole('main', { name: 'Machine view' });
  await expect(view.getByRole('status')).toContainText('Loading page text');
  await expect(view.locator('.machine-view__text')).toHaveAttribute('aria-busy', 'true');
  release();
  await expect(view.getByRole('status')).toHaveText('Page text loaded.');
  await expect(view).toContainText('Source: https://duguid.com.au/');
});

test('the view switch stays in the header and leaves footer links unobscured', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  const index = await page.getByRole('link', { name: 'Machine-readable index', exact: true }).boundingBox();
  const toggle = await page.getByRole('radiogroup', { name: 'View mode' }).boundingBox();
  expect(index.y + index.height < toggle.y || toggle.y + toggle.height < index.y).toBe(true);
  await expect(page.locator('.view-mode')).not.toHaveCSS('position', 'fixed');
});

test('colour theme defaults to pure black regardless of OS preference and switches to Light Mode', async ({ page, context }) => {
  const health = observePageHealth(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const light = page.getByRole('button', { name: 'Light', exact: true });
  const dark = page.getByRole('button', { name: 'Dark', exact: true });
  await expect(dark).toHaveAttribute('aria-pressed', 'true');
  await expect(light).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#000000');
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
  const darkChart = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.className = 'bklit-chart-root';
    document.body.append(probe);
    try {
      const chartCs = getComputedStyle(probe);
      return {
        chartSecondary: chartCs.getPropertyValue('--chart-line-secondary').trim().toLowerCase(),
        chart2: chartCs.getPropertyValue('--chart-2').trim().toLowerCase(),
      };
    } finally {
      probe.remove();
    }
  });
  expect(['', '#e7162f']).toContain(darkChart.chartSecondary);
  expect(['', '#e7162f']).toContain(darkChart.chart2);

  await light.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(light).toHaveAttribute('aria-pressed', 'true');
  await expect(dark).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(229, 228, 226)');
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#e5e4e2');
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'light');
  expect(await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const probe = document.createElement('div');
    probe.className = 'bklit-chart-root';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const radio = document.createElement('input');
    radio.type = 'radio';
    document.body.append(probe, checkbox, radio);
    try {
      const chartCs = getComputedStyle(probe);
      const deficit = document.querySelector('.cash-chart__deficit');
      const negLine = document.querySelector('.cash-chart__neg-line');
      return {
        stamp: cs.getPropertyValue('--colour-stamp').trim().toLowerCase(),
        stampStrong: cs.getPropertyValue('--colour-stamp-strong').trim().toLowerCase(),
        stroke: cs.getPropertyValue('--colour-stroke').trim().toLowerCase(),
        alert: cs.getPropertyValue('--colour-alert').trim().toLowerCase(),
        chartSecondary: chartCs.getPropertyValue('--chart-line-secondary').trim().toLowerCase(),
        chart2: chartCs.getPropertyValue('--chart-2').trim().toLowerCase(),
        checkboxAccent: getComputedStyle(checkbox).accentColor,
        radioAccent: getComputedStyle(radio).accentColor,
        deficitFill: deficit ? getComputedStyle(deficit).fill : null,
        negLineStroke: negLine ? getComputedStyle(negLine).stroke : null,
      };
    } finally {
      probe.remove();
      checkbox.remove();
      radio.remove();
    }
  })).toEqual({
    stamp: '#0f4b32',
    stampStrong: '#000000',
    stroke: '#0f4b32',
    alert: '#990024',
    chartSecondary: '#000000',
    chart2: '#000000',
    checkboxAccent: 'rgb(15, 75, 50)',
    radioAccent: 'rgb(15, 75, 50)',
    deficitFill: 'rgb(153, 0, 36)',
    negLineStroke: 'rgb(153, 0, 36)',
  });

  await page.reload();
  await expect(light).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(229, 228, 226)');
  await page.goto('/about/');
  await expect(light).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.about-portrait')).toHaveCSS('background-color', 'rgb(0, 0, 0)');

  const other = await context.newPage();
  await other.goto('/tools/');
  await expect(other.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await other.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(dark).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  health.assertHealthy();
});

async function headerLayout(page) {
  return page.locator('.site-header, .site-identity, .site-nav-toggle, .site-nav a, .theme-mode, .view-mode, #main')
    .evaluateAll((nodes) => nodes.map((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    }));
}

test('a stored Light Mode choice paints before the view script runs and the switch never shifts the header', async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('duguid-theme', 'light'));
  const { promise: pending, resolve: release } = Promise.withResolvers();
  await page.route('**/assets/view-mode.mjs?*', async route => {
    await pending;
    await route.continue();
  });
  await page.goto('/privacy/', { waitUntil: 'commit' });
  const mobile = projectKind(testInfo) === 'mobile';
  const menu = page.locator('.site-nav-toggle');
  const first = page.locator('.site-nav a').first();
  let before;
  try {
    await expect(page.getByRole('heading', { name: 'Privacy and site use', exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(229, 228, 226)');
    await expect(page.locator('.theme-mode')).toBeHidden();
    await expect(page.locator('.view-mode')).toBeHidden();
    await waitForPendingFonts(page);
    if (mobile) {
      await page.locator('.site-identity').focus();
      await page.keyboard.press('Tab');
      await expect(menu).toBeFocused();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await expect(first).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).toBeFocused();
      await expect(first).toBeHidden();
      await page.keyboard.press('Space');
      await expect(first).toBeVisible();
    }
    before = await headerLayout(page);
  } finally {
    release();
  }
  expect(await headerLayout(page)).toEqual(before);
  await expect(page.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.view-mode')).toBeVisible();
  if (mobile) {
    await expect(first).toBeVisible();
    await menu.click();
    await expect(first).toBeHidden();
  }
});

test('another tab can change and clear preferences without reopening Menu or taking focus', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/privacy/');
  const other = await context.newPage();
  await other.goto('/privacy/');
  const menu = page.locator('.site-nav-toggle');
  const identity = page.locator('.site-identity');
  await page.bringToFront();
  await menu.click();
  await identity.focus();
  await other.evaluate(() => {
    localStorage.setItem('duguid-theme', 'light');
    localStorage.setItem('duguid-view-mode', 'machine');
  });
  await expect(page.locator('[data-theme-value="light"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#machine-view')).toBeVisible();
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(identity).toBeFocused();
  await other.evaluate(() => localStorage.clear());
  await expect(page.locator('[data-theme-value="dark"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#main')).toBeVisible();
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(identity).toBeFocused();
  await other.close();
});

test('theme and view switches flank the navigation and stay in reach at all widths', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const themeBox = await page.getByRole('group', { name: 'Colour theme' }).boundingBox();
  const viewBox = await page.getByRole('radiogroup', { name: 'View mode' }).boundingBox();
  const toolsBox = await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Tools', exact: true }).boundingBox();
  const headerBox = await page.locator('.site-header').boundingBox();
  await expect(page.getByRole('button', { name: 'Display', exact: true })).toHaveCount(0);
  await expect(page.locator('.theme-mode button')).toHaveText(['Dark', 'Light']);
  await expect(page.locator('.view-mode label')).toHaveText(['Human', 'Machine']);
  expect(themeBox.x + themeBox.width).toBeLessThan(toolsBox.x);
  expect(viewBox.x).toBeGreaterThan(toolsBox.x + toolsBox.width);
  expect(themeBox.y).toBeCloseTo(viewBox.y, 0);
  expect(themeBox.height).toBeCloseTo(viewBox.height, 0);
  expect(headerBox.height).toBeLessThanOrEqual(73);

  const dark = page.getByRole('button', { name: 'Dark', exact: true });
  await page.emulateMedia({ forcedColors: 'active' });
  await dark.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(dark).toBeFocused();
  await expect(page.locator('.theme-mode__option:focus-visible')).toHaveCSS('outline-style', 'solid');
  await expect(page.locator('.theme-mode__option:focus-visible')).toHaveCSS('outline-width', '3px');
  await page.emulateMedia({ forcedColors: 'none' });

  for (const width of [288, 320, 360, 390, 480, 481, 640, 641, 768, 896, 897, 960, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator('.site-nav-toggle')).toBeVisible({ visible: width <= 640 });
    await expect(page.locator('.site-nav')).toBeVisible({ visible: width > 640 });
    await expect(page.locator('.theme-mode')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.view-mode')).toBeInViewport({ ratio: 1 });
    if (width > 896) {
      expect(await page.locator('.site-header').evaluate(el => el.getBoundingClientRect().height), `${width}px header height`).toBeLessThanOrEqual(73);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const label of ['Light', 'Dark']) {
      const box = await page.locator('.theme-mode__option', { hasText: label }).boundingBox();
      expect(box.height, `${width}px ${label} height`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${width}px ${label} width`).toBeGreaterThanOrEqual(44);
    }
    const overlap = await page.evaluate(() => {
      const themeRect = document.querySelector('.theme-mode').getBoundingClientRect();
      const viewRect = document.querySelector('.view-mode').getBoundingClientRect();
      const links = [...document.querySelectorAll('.site-header a, .site-nav-toggle')].filter((el) => el.getClientRects().length).map(el => el.getBoundingClientRect());
      const hits = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      return hits(themeRect, viewRect) || links.some(link => hits(themeRect, link) || hits(viewRect, link));
    });
    expect(overlap, `${width}px overlap`).toBe(false);
  }
});

test('Light Mode works with keyboard, storage denial, JS disabled, print, and passes axe across key routes', async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(60_000);
  await page.goto('/');
  const light = page.getByRole('button', { name: 'Light', exact: true });
  await light.focus();
  await page.keyboard.press('Enter');
  await expect(light).toHaveAttribute('aria-pressed', 'true');

  // A calculator's submit button fades from its disabled colours as the form enables;
  // without motion the scan cannot sample a blend of the two.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const route of ['/', '/tools/', '/rates/super-guarantee/', '/tools/coal-lsl-levy/', '/tools/business-calculators/margin/', '/about/', '/evidence/', '/privacy/', '/examples/profit-vs-cash-flow/']) {
    await page.goto(route);
    await waitForCalculators(page);
    const scan = await new AxeBuilder({ page }).analyze();
    const violations = scan.violations.map(({ id, impact, nodes }) => `${id} (${impact}): ${nodes[0]?.target}`);
    expect(violations, `${route} Light Mode axe violations`).toEqual([]);
  }

  await page.goto('/');
  await expect(page.locator('.home-hero__actions a.button')).toHaveCSS('color', 'rgb(229, 228, 226)');
  if (projectKind(testInfo) === 'desktop') {
    await page.locator('.site-nav a').first().hover();
    await expect(page.locator('.site-nav a').first()).toHaveCSS('color', 'rgb(229, 228, 226)');
  }
  await page.goto('/evaluate/manager-review-gate/');
  await expect(page.locator('.is-pass > th').first()).toHaveCSS('color', 'rgb(229, 228, 226)');

  await page.getByRole('radio', { name: 'Machine', exact: true }).check();
  await expect(page.getByRole('main', { name: 'Machine view' })).toHaveCSS('background-color', 'rgb(229, 228, 226)');
  await page.getByRole('radio', { name: 'Human', exact: true }).check();

  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.theme-mode')).toBeHidden();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(0, 0, 0)');
  await page.emulateMedia({ media: 'screen' });

  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(229, 228, 226)');

  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const noJsPage = await context.newPage();
  await noJsPage.goto('/');
  await noJsPage.setViewportSize({ width: 320, height: 700 });
  await expect(noJsPage.locator('.site-nav-toggle')).toBeHidden();
  await expect(noJsPage.locator('.theme-mode')).toBeHidden();
  await expect(noJsPage.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  await expect(noJsPage.getByRole('group', { name: 'Colour theme' })).toBeHidden();
  await expect(noJsPage.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await context.close();
});

test('theme toggle causes zero scroll displacement on click, Enter and Space when scrolled down', async ({ page }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'desktop', 'sticky header stays on screen during scroll');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/evidence/');
  await page.evaluate(() => window.scrollTo({ top: 640, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(640);

  const settleScroll = () => page.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(window.scrollY), 80)));
  }));

  const light = page.getByRole('button', { name: 'Light', exact: true });
  const dark = page.getByRole('button', { name: 'Dark', exact: true });

  await light.click();
  await expect(light).toHaveAttribute('aria-pressed', 'true');
  expect(await settleScroll()).toBe(640);

  await dark.focus();
  await page.keyboard.press('Enter');
  await expect(dark).toHaveAttribute('aria-pressed', 'true');
  expect(await settleScroll()).toBe(640);

  await light.focus();
  await page.keyboard.press('Space');
  await expect(light).toHaveAttribute('aria-pressed', 'true');
  expect(await settleScroll()).toBe(640);
});

test('both switches retain focus when zoom changes the header layout', async ({ page }) => {
  await page.setViewportSize({ width: 980, height: 850 });
  await page.goto('/tools/');
  for (const control of [page.getByRole('button', { name: 'Light' }), page.getByRole('radio', { name: 'Human' })]) {
    await control.focus();
    for (const width of [768, 390, 980]) {
      await page.setViewportSize({ width, height: 850 });
      await expect(control).toBeFocused();
    }
  }
});

test('the first press outside Menu activates the intended control', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/tools/coal-lsl-levy/');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const example = page.getByRole('button', { name: 'Load the fictional example' });
  if (isMobile) await example.tap();
  else await example.click();
  await expect(page.locator('#result-actions')).toBeVisible();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
});

test('changing layout moves focus only when the header hides the active control', async ({ page }) => {
  await page.setViewportSize({ width: 980, height: 850 });
  await page.goto('/tools/');
  const menu = page.locator('.site-nav-toggle');
  const about = page.locator('.site-nav a[href="/about/"]');
  await about.focus();
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(menu).toBeFocused();
  await page.setViewportSize({ width: 768, height: 850 });
  await expect(page.locator('.site-nav a').first()).toBeFocused();
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(about).toBeVisible();
  await about.focus();
  await page.setViewportSize({ width: 980, height: 850 });
  await expect(about).toBeFocused();
});

test('compact mobile navigation expands, closes with Escape, and back-to-top returns to top', async ({ page }) => {
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/evidence/');
    const header = page.locator('.site-header');
    const toggle = page.getByRole('button', { name: 'Menu', exact: true });
    const nav = page.getByRole('navigation', { name: 'Primary' });

    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();
    const collapsedHeight = await header.evaluate((el) => el.getBoundingClientRect().height);
    expect(collapsedHeight, `${width}px collapsed mobile header`).toBeLessThanOrEqual(108);

    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(nav).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(nav.getByRole('link').first()).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();
    await expect(toggle).toBeFocused();

    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await expect(nav.getByRole('link').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
  }

  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const backToTop = page.locator('.site-footer__nav a[href="#top"]');
  await expect(backToTop).toBeVisible();
  await backToTop.click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/evidence/');
    const links = await page.locator('.article-toc a[href^="#"]').evaluateAll((all) => all.map((el) => el.getAttribute('href')));
    const lastHref = links.at(-1);
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await expect(page.locator(`.article-toc a[href="${lastHref}"]`)).toHaveAttribute('aria-current', 'location');
    await expect(page.locator('.article-toc a[aria-current="location"]')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test('mobile links and view controls work when the theme bootstrap fails', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.route('**/assets/theme-boot.mjs?*', route => route.abort());
  await page.goto('/evidence/');
  await expect(page.locator('.site-nav-toggle')).toBeHidden();
  const links = page.locator('#primary-nav a');
  await expect(links.first()).toBeVisible();
  await links.first().focus();
  await page.keyboard.press('Tab');
  await expect(links.nth(1)).toBeFocused();
  for (const theme of ['light', 'dark']) {
    const button = page.locator(`[data-theme-value="${theme}"]`);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  }
  await page.getByRole('radio', { name: 'Machine', exact: true }).check();
  await expect(page.getByRole('main', { name: 'Machine view' })).toBeVisible();
});

test('mobile primary navigation remains operable and unclipped when view-mode.mjs fails', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('duguid-theme', 'light'));
  for (const width of [320, 390]) {
    const { promise: pending, resolve: abort } = Promise.withResolvers();
    await page.route('**/assets/view-mode.mjs?*', async (route) => {
      await pending;
      await route.abort();
    }, { times: 1 });
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/evidence/', { waitUntil: 'commit' });
    const menu = page.locator('.site-nav-toggle');
    let before;
    try {
      await expect(page.locator('#main')).toBeVisible();
      await waitForPendingFonts(page);
      before = await headerLayout(page);
    } finally {
      abort();
    }
    await page.waitForLoadState('load');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('.theme-mode')).toBeHidden();
    await expect(page.locator('.view-mode')).toBeHidden();
    expect(await headerLayout(page)).toEqual(before);
    await menu.press('Enter');
    const nav = page.getByRole('navigation', { name: 'Primary' });
    await expect(nav).toBeVisible();
    const links = nav.locator('a');
    const count = await links.count();
    expect(count).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < count; i += 1) {
      const link = links.nth(i);
      await expect(link).toBeVisible();
      const box = await link.boundingBox();
      expect(box, `${width}px nav link ${i} box`).not.toBeNull();
      expect(box.x, `${width}px nav link ${i} x`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${width}px nav link ${i} right`).toBeLessThanOrEqual(width);
      expect(box.height, `${width}px nav link ${i} height`).toBeGreaterThan(0);
    }
    expect(await nav.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await links.first().press('Escape');
    await expect(menu).toBeFocused();
    await menu.press('Space');
    await page.setViewportSize({ width: 960, height: 844 });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await page.setViewportSize({ width, height: 844 });
    await menu.click();
    await links.first().evaluate((link) => link.addEventListener('click', (event) => event.preventDefault(), { once: true }));
    await links.first().click();
    await expect(nav).toBeHidden();
  }
});

test('IntersectionObserver scroll-spy tracks active sections deterministically without URL or live-region churn', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const route of ['/evidence/', '/tools/ozzit/', '/tools/ai-governance-accounting-firms/', '/tools/payday-super/']) {
    await page.goto(route);
    await expect(page.locator('.article-toc a[aria-current="location"]')).toHaveCount(1);

    await page.evaluate(() => {
      window.__s3PushCalls = 0;
      window.__s3LiveMutations = 0;
      const origPush = history.pushState.bind(history);
      const origReplace = history.replaceState.bind(history);
      history.pushState = (...args) => { window.__s3PushCalls += 1; return origPush(...args); };
      history.replaceState = (...args) => { window.__s3PushCalls += 1; return origReplace(...args); };
      const observer = new MutationObserver((records) => {
        for (const r of records) {
          if (r.target instanceof Element && r.target.closest('[aria-live]')) window.__s3LiveMutations += 1;
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    });

    const initialUrl = page.url();
    const localLinks = await page.locator('.article-toc a[href^="#"]').evaluateAll((links) =>
      links.map((el) => ({ href: el.getAttribute('href'), text: el.textContent.trim() })));
    expect(localLinks.length, route).toBeGreaterThan(2);

    const midHref = localLinks[Math.floor(localLinks.length / 2)].href;
    await page.evaluate((id) => {
      const target = document.getElementById(id.slice(1));
      const y = target.getBoundingClientRect().top + window.scrollY - 85;
      window.scrollTo({ top: y, behavior: 'instant' });
    }, midHref);
    await expect(page.locator(`.article-toc a[href="${midHref}"]`)).toHaveAttribute('aria-current', 'location');
    await expect(page.locator('.article-toc a[aria-current="location"]')).toHaveCount(1);

    const lastHref = localLinks.at(-1).href;
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await expect(page.locator(`.article-toc a[href="${lastHref}"]`)).toHaveAttribute('aria-current', 'location');
    await expect(page.locator('.article-toc a[aria-current="location"]')).toHaveCount(1);

    for (const hidden of [true, false]) {
      await page.evaluate(({ href, hidden }) => {
        document.getElementById(href.slice(1)).hidden = hidden;
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      }, { href: lastHref, hidden });
      const expected = hidden ? localLinks.at(-2).href : lastHref;
      await expect(page.locator('.article-toc a[aria-current="location"]')).toHaveAttribute('href', expected);
    }

    if (route === '/tools/payday-super/') {
      await expect(page.locator('.article-toc a[href="/evaluate/payday-super-evidence/"]')).not.toHaveAttribute('aria-current', 'location');
    }

    expect(page.url()).toBe(initialUrl);
    expect(await page.evaluate(() => ({ push: window.__s3PushCalls, live: window.__s3LiveMutations }))).toEqual({ push: 0, live: 0 });
  }

  // Stationary-viewport reflow updates aria-current without scrolling or header resizing.
  await page.goto('/tools/ozzit/');
  const links = await page.locator('.article-toc a[href^="#"]').evaluateAll((all) => all.map((el) => el.getAttribute('href')));
  const firstHref = links[0];
  const secondHref = links[1];
  await page.evaluate((id) => {
    document.documentElement.style.overflowAnchor = 'none';
    const second = document.getElementById(id.slice(1));
    const y = second.getBoundingClientRect().top + window.scrollY - 85;
    window.scrollTo({ top: y, behavior: 'instant' });
  }, secondHref);
  await expect(page.locator(`.article-toc a[href="${secondHref}"]`)).toHaveAttribute('aria-current', 'location');

  const beforeReflow = await page.evaluate(() => ({
    y: window.scrollY,
    header: document.querySelector('.site-header').getBoundingClientRect().height,
  }));
  await page.evaluate((id) => {
    window.__s3ReflowScrolls = 0;
    window.addEventListener('scroll', () => { window.__s3ReflowScrolls += 1; }, { passive: true });
    const first = document.getElementById(id.slice(1));
    const spacer = document.createElement('p');
    spacer.style.marginBlock = '120px 240px';
    spacer.textContent = 'Expanded content block';
    first.append(spacer);
  }, firstHref);
  await expect(page.locator(`.article-toc a[href="${firstHref}"]`)).toHaveAttribute('aria-current', 'location');
  expect(await page.evaluate(() => ({
    y: window.scrollY,
    header: document.querySelector('.site-header').getBoundingClientRect().height,
    scrolls: window.__s3ReflowScrolls,
  }))).toEqual({ ...beforeReflow, scrolls: 0 });

  // Height-neutral internal reflow (#main height unchanged) updates aria-current on heading-targeted sections.
  await page.goto('/evidence/');
  const evidenceLinks = await page.locator('.article-toc a[href^="#"]').evaluateAll((all) => all.map((el) => el.getAttribute('href')));
  const evFirst = evidenceLinks[0];
  const evSecond = evidenceLinks[1];
  const evThird = evidenceLinks[2];
  await page.evaluate((thirdId) => {
    document.documentElement.style.overflowAnchor = 'none';
    const thirdSection = document.getElementById(thirdId.slice(1)).closest('section');
    const pad = document.createElement('div');
    pad.id = 's3-neutral-pad';
    pad.style.height = '300px';
    thirdSection.append(pad);
  }, evThird);
  await page.evaluate((secondId) => {
    const second = document.getElementById(secondId.slice(1));
    const y = second.getBoundingClientRect().top + window.scrollY - 85;
    window.scrollTo({ top: y, behavior: 'instant' });
  }, evSecond);
  await expect(page.locator(`.article-toc a[href="${evSecond}"]`)).toHaveAttribute('aria-current', 'location');
  const beforeNeutral = await page.evaluate(() => ({
    y: window.scrollY,
    mainHeight: document.querySelector('#main').getBoundingClientRect().height,
  }));
  await page.evaluate((firstId) => {
    window.__s3NeutralScrolls = 0;
    window.addEventListener('scroll', () => { window.__s3NeutralScrolls += 1; }, { passive: true });
    const firstSection = document.getElementById(firstId.slice(1)).closest('section');
    const growth = document.createElement('div');
    growth.style.height = '300px';
    firstSection.append(growth);
    document.getElementById('s3-neutral-pad').style.height = '0px';
  }, evFirst);
  await expect(page.locator(`.article-toc a[href="${evFirst}"]`)).toHaveAttribute('aria-current', 'location');
  expect(await page.evaluate(() => ({
    y: window.scrollY,
    mainHeight: document.querySelector('#main').getBoundingClientRect().height,
    scrolls: window.__s3NeutralScrolls,
  }))).toEqual({ ...beforeNeutral, scrolls: 0 });
});

test('TOC scroll-spy reaches every section including the second-last heading and honours TOC clicks', async ({ page }) => {
  const routes = ['/about/', '/privacy/', '/evidence/'];
  const viewports = [
    { width: 1440, height: 900 },
    { width: 1280, height: 900 },
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ];
  // Mobile WebKit paints a desktop viewport at 3 device pixels per CSS pixel, so a sweep took up to
  // 8 seconds and the 12 sweeps ran past a fixed 60. The limit grows with the sweeps instead.
  test.setTimeout(10_000 * routes.length * viewports.length);

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const route of routes) {
      await page.goto(route);
      await page.evaluate(() => document.fonts.ready);

      const { expectedHrefs, visited } = await page.evaluate(async () => {
        const links = [...document.querySelectorAll('.article-toc a[href^="#"]')];
        const hrefs = links.map((el) => el.getAttribute('href'));
        const targets = hrefs.map((href) => document.getElementById(decodeURIComponent(href.slice(1))));
        const header = document.querySelector('.site-header');
        const sticky = header && getComputedStyle(header).position === 'sticky';
        const stickyBottom = sticky ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
        const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        const docTops = targets.map((el) => el.getBoundingClientRect().top + window.scrollY);
        const ys = new Set([0, maxScroll]);
        const step = Math.max(40, Math.floor(maxScroll / 25));
        for (let y = 0; y <= maxScroll; y += step) ys.add(y);
        // Add dense steps across the bottom ramp zone so every short tail section is sampled.
        const rampBase = Math.max(0, maxScroll - Math.min(maxScroll, window.innerHeight));
        const rampStep = Math.max(12, Math.floor((maxScroll - rampBase) / 20));
        for (let y = rampBase; y <= maxScroll; y += rampStep) ys.add(y);
        // Sample right past each heading's threshold too.
        for (const top of docTops) {
          const threshold = (sticky ? stickyBottom : 0) + 32;
          ys.add(Math.max(0, Math.min(maxScroll, Math.ceil(top - threshold) + 4)));
        }
        const sortedYs = [...ys].sort((a, b) => a - b);
        const seen = [];
        for (const y of sortedYs) {
          window.scrollTo({ top: y, behavior: 'instant' });
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const active = document.querySelector('.article-toc a[aria-current="location"]')?.getAttribute('href') ?? null;
          if (active && seen.at(-1) !== active) seen.push(active);
        }
        return { expectedHrefs: hrefs, visited: seen };
      });

      expect(expectedHrefs.length, `${route} @ ${viewport.width}x${viewport.height}`).toBeGreaterThan(3);
      expect(visited, `${route} @ ${viewport.width}x${viewport.height}`).toEqual(expectedHrefs);
    }
  }

  // Clicking tail and reachable TOC links keeps them highlighted through smooth scroll,
  // releases when scrolling away, and updates cleanly after a breakpoint resize.
  const settledAtAnchor = (href) => page.evaluate((id) => {
    const target = document.getElementById(id.slice(1));
    const rootPad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const targetMargin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const goalY = Math.max(0, Math.min(maxScroll, target.getBoundingClientRect().top + window.scrollY - rootPad - targetMargin));
    return Math.abs(window.scrollY - goalY) <= 4;
  }, href);

  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [route, anchorHref] of [
    ['/about/', '#citing'],
    ['/privacy/', '#hosting'],
    ['/privacy/', '#ato-canary'],
    ['/evidence/', '#human-accountability-and-refusals'],
  ]) {
    await page.goto(route);
    await page.locator(`.article-toc a[href="${anchorHref}"]`).click();
    await expect.poll(() => settledAtAnchor(anchorHref)).toBe(true);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page.locator(`.article-toc a[href="${anchorHref}"]`)).toHaveAttribute('aria-current', 'location');
    await expect(page.locator('.article-toc a[aria-current="location"]')).toHaveCount(1);

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const firstHref = await page.locator('.article-toc a[href^="#"]').first().getAttribute('href');
    await expect(page.locator(`.article-toc a[href="${firstHref}"]`)).toHaveAttribute('aria-current', 'location');
  }

  // Stationary breakpoint resize after settling on /privacy/#ato-canary releases the stale
  // pin when layout shifts #ato-canary away from its destination and tracks the visible section.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/privacy/');
  await page.locator('.article-toc a[href="#ato-canary"]').click();
  await expect.poll(() => settledAtAnchor('#ato-canary')).toBe(true);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator('.article-toc a[href="#ato-canary"]')).toHaveAttribute('aria-current', 'location');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator('.article-toc a[aria-current="location"]')).toHaveCount(1);
  const afterResize = await page.evaluate(() => {
    const active = document.querySelector('.article-toc a[aria-current="location"]')?.getAttribute('href') ?? null;
    const canary = document.getElementById('ato-canary');
    const rootPad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const targetMargin = parseFloat(getComputedStyle(canary).scrollMarginTop) || 0;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const nextTargetY = Math.max(0, Math.min(maxScroll, canary.getBoundingClientRect().top + window.scrollY - rootPad - targetMargin));
    const header = document.querySelector('.site-header');
    const threshold = (header ? Math.max(0, header.getBoundingClientRect().bottom) : 0) + 32;
    const links = [...document.querySelectorAll('.article-toc a[href^="#"]')];
    const entries = links.map((a) => ({
      href: a.getAttribute('href'),
      top: document.getElementById(a.getAttribute('href').slice(1)).getBoundingClientRect().top,
    }));
    let effectiveThreshold = threshold;
    if (maxScroll > 0) {
      const lastDocTop = window.scrollY + entries.at(-1).top;
      const overflow = lastDocTop - (maxScroll + threshold);
      if (overflow > 0) {
        const rampSpan = Math.min(maxScroll, Math.max(overflow * 2, window.innerHeight));
        const rampStart = maxScroll - rampSpan;
        if (window.scrollY > rampStart) {
          effectiveThreshold = threshold + overflow * Math.min(1, (window.scrollY - rampStart) / rampSpan);
        }
      }
    }
    let expected = entries[0].href;
    if (window.scrollY > 0 && document.documentElement.scrollHeight > window.innerHeight
      && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
      expected = entries.at(-1).href;
    } else {
      for (const entry of entries) {
        if (entry.top <= effectiveThreshold) expected = entry.href;
      }
    }
    return { active, expected, stillAtCanary: Math.abs(window.scrollY - nextTargetY) <= 4 };
  });
  expect(afterResize.active).toBe(afterResize.stillAtCanary ? '#ato-canary' : afterResize.expected);
});
