// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { readdirSync, readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import { firstScreen, projectKind } from './project-kind.mjs';

// Budgets for the failures the 26 September 2026 live audit found: the working
// control below the first screen, a phone header that covered a sixth of the
// screen, and body lines of about 90 characters.
const paths = [...readFileSync('sitemap.xml', 'utf8').matchAll(/<loc>https:\/\/duguid\.com\.au([^<]+)<\/loc>/g)]
  .map(([, path]) => path);
const calculators = paths.filter((path) => /^\/tools\/(business-calculators|individual-tax)\/[a-z0-9-]+\/$/.test(path));
// Each calculator page renders its own include, so the sitemap must list one page per include.
const calculatorIncludes = readdirSync('_includes/calculators')
  .filter((name) => name.endsWith('.html') && !name.endsWith('-form.html'))
  .map((name) => name.slice(0, -'.html'.length))
  .sort();
// A fixed 60 seconds for a walk of every page timed out on slow runners once the sitemap passed 150
// pages; each page loaded gets this long instead.
const PAGE_BUDGET = 1_000;
const topics = paths.filter((path) => /^\/tools\/accounting-questions\/[a-z-]+\/$/.test(path));

test('calculator and question pages open on their working control', async ({ page }) => {
  // The shared timeout must cover navigating to every calculator and question page; it grows with them.
  test.setTimeout(PAGE_BUDGET * (calculators.length + topics.length));
  expect(calculators.map((path) => path.split('/').at(-2)).sort()).toEqual(calculatorIncludes);
  expect(topics).toHaveLength(10);
  // Every page is measured before the assertion, so one failure does not hide the rest.
  const overBudget = [];
  for (const path of [...calculators, ...topics]) {
    await page.goto(path);
    const selector = calculators.includes(path) ? 'form[data-calculator] input, form[data-calculator] select' : 'details.question summary';
    const box = await page.locator(selector).first().boundingBox();
    // The whole control, not only its first 44 pixels, ends inside the first screen.
    if (!box) overBudget.push(`${path}: no control`);
    else if (box.y + box.height > firstScreen(page)) overBudget.push(`${path}: ends at ${box.y + box.height}px`);
  }
  expect(overBudget).toEqual([]);
});

test('the header scrolls away on phones and stays one sticky line on wide screens', async ({ page }, testInfo) => {
  await page.goto('/tools/');
  const header = await page.locator('.site-header').evaluate((element) => ({
    position: getComputedStyle(element).position,
    height: element.getBoundingClientRect().height,
  }));
  if (projectKind(testInfo) === 'mobile') {
    expect(header.position).not.toBe('sticky');
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(menu).toBeVisible();
    // The page scrolls smoothly, so without 'instant' the toggle is measured on its way out.
    await page.evaluate(() => window.scrollTo({ top: 1200, behavior: 'instant' }));
    const toggle = await menu.boundingBox();
    expect(toggle.y + toggle.height).toBeLessThanOrEqual(0);
  } else {
    expect(header.position).toBe('sticky');
    // 72px of header plus its 1px rule.
    expect(header.height).toBeLessThanOrEqual(73);
  }
});

test('reading paragraphs stay within about 75 characters a line', async ({ page }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'desktop', 'line length is a wide-screen measure');
  // Like the calculator walk above, this visits every sitemap page, so its timeout grows with the sitemap.
  test.setTimeout(PAGE_BUDGET * paths.length);
  const overWidth = [];
  for (const path of paths) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    const long = await page.evaluate(() => {
      const context = document.createElement('canvas').getContext('2d');
      return [...document.querySelectorAll('main p')]
        .filter((paragraph) => paragraph.offsetParent !== null && paragraph.innerText.trim().length > 160)
        .map((paragraph) => {
          const style = getComputedStyle(paragraph);
          const text = paragraph.innerText.trim();
          context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          return { characters: Math.round(paragraph.clientWidth / (context.measureText(text).width / text.length)), text: text.slice(0, 40) };
        })
        .filter(({ characters }) => characters > 78);
    });
    overWidth.push(...long.map((line) => ({ path, ...line })));
  }
  expect(overWidth).toEqual([]);
});
