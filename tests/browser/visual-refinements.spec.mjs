// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from '@playwright/test';
import { resultText, waitForCalculator } from './calculator-ready.mjs';
import { projectKind } from './project-kind.mjs';

// Guards for the 5 October 2026 visual refinement pass: result rows that still
// read as the old sentence, the split calculator view, thicker link underlines,
// no synthesised bold, and the spacing, alignment and target fixes it made.
// The same day's review of the live result added the title underline, figure
// table and phone changelog checks.

const results = [
  ['gst', { amount: '1100', inclusive: true }, 1,
    'Inputs: amount $1,100.00, includes GST. Excluding GST: $1,000.00. GST: $100.00. Including GST: $1,100.00.'],
  ['gst', { amount: '250.5', inclusive: false }, 1,
    'Inputs: amount $250.50, excludes GST. Excluding GST: $250.50. GST: $25.05. Including GST: $275.55.'],
  ['business-use', { cost: '2000', percent: '35' }, 0,
    'Inputs: eligible cost $2,000.00, business use 35%. Business-use share: $700.00.'],
  ['margin', { sales: '15000', cost: '9000' }, null,
    'Inputs: sales $15,000.00, direct cost $9,000.00. Gross profit: $6,000.00. Margin: 40.00%. Markup: 66.67%.'],
  ['break-even', { fixed: '12000', price: '80', variable: '50' }, 1,
    'Inputs: fixed costs $12,000.00, selling price $80.00 per unit, variable cost $50.00 per unit. Contribution per unit: $30.00. Break-even: 400 whole units, or $32,000.00 in sales.'],
  ['hourly', { cost: '60000', profit: '30000', hours: '1200' }, 0,
    'Inputs: annual costs $60,000.00, target profit $30,000.00, 1,200 billable hours. Required hourly rate before GST: $75.00.'],
  ['variance', { actual: '10500', budget: '10000', kind: 'cost' }, 0,
    'Inputs: actual $10,500.00, budget $10,000.00, figure type cost. Actual minus budget: $500.00. Difference as a share of absolute budget: 5.00%. Unfavourable.'],
  ['variance', { actual: '10000', budget: '10000', kind: 'income' }, 0,
    'Inputs: actual $10,000.00, budget $10,000.00, figure type income. Actual minus budget: $0.00. Difference as a share of absolute budget: 0.00%. On budget.'],
  ['loan', { amount: '50000', rate: '7.5', payments: '60', balloon: '0' }, 0,
    'Inputs: amount financed $50,000.00, 7.5% annual nominal rate, 60 monthly payments in arrears, no balloon, starting 1 July 2026; working out the payment. Monthly payment: $1,001.90. Last payment, 1 July 2031: $1,001.72. Number of payments: 60. Amount financed: $50,000.00. Annual nominal rate: 7.5%. Balloon, due 1 July 2031: $0.00. Total paid, with the balloon: $60,113.82. Total interest: $10,113.82. The last payment is $1,001.72, not $1,001.90: it is what the balance needs after each period’s interest is rounded to the cent.'],
  ['staff', { wages: '80000', super: '9600', other: '2500' }, 0,
    'Inputs: wages $80,000.00, super $9,600.00, other costs $2,500.00. Annual staff cost: $92,100.00. Monthly average: $7,675.00.'],
];

test('calculator results show labelled rows and keep the exact sentence text', async ({ page }) => {
  for (const [name, fields, principal, sentence] of results) {
    await page.goto(`/tools/business-calculators/${name}/`);
    const form = page.locator(`#${name} form`);
    for (const [field, value] of Object.entries(fields)) {
      const control = form.locator(`[name="${field}"]`);
      if (typeof value === 'boolean') await control.setChecked(value);
      else if (await control.evaluate((element) => element.tagName === 'SELECT')) await control.selectOption(value);
      else await control.fill(value);
    }
    await form.getByRole('button', { name: 'Calculate', exact: true }).click();
    const output = form.locator('output');
    await expect(output).toHaveAttribute('aria-atomic', 'true');
    expect(await resultText(output), name).toBe(sentence);
    const rows = output.locator('.result-row');
    const labels = [...sentence.matchAll(/(?:^|\. )([^.:]+): /g)].map(([, label]) => label).slice(1);
    await expect(rows.locator('.result-label')).toHaveText(labels);
    await expect(output.locator('.result-row--principal')).toHaveCount(principal === null ? 0 : 1);
    if (principal !== null) await expect(rows.nth(principal)).toHaveClass(/result-row--principal/);
  }
});

async function calculateCashForecast(page) {
  await page.goto('/tools/business-calculators/cash/');
  const form = page.locator('#cash form');
  await waitForCalculator(form);
  const data = { version: 1, currency: 'AUD', startDate: '2026-09-28', opening: '200.00', buffer: '100',
    week: '1', amount: '100', delay: '2', weeks: Array.from({ length: 13 }, () => ({ receipts: '1000', payments: '300' })) };
  await page.getByLabel('Load inputs (replaces the current forecast)').setInputFiles({
    name: 'inputs.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  return form;
}

test('the cash forecast result keeps its sentence and stays one column', async ({ page }) => {
  const form = await calculateCashForecast(page);
  expect(await resultText(form.locator('output'))).toBe(
    'Inputs: week 1 from 28 Sept 2026, opening cash $200.00, buffer $100.00, receipt of $100.00 in week 1 delayed 2 weeks. Closing cash: $9,300.00. Lowest opening or weekly closing balance: $200.00. Funding gap to the buffer: $0.00. Receipts deferred beyond week 13: $0.00.'
  );
  expect(await form.evaluate((element) => getComputedStyle(element).display)).not.toBe('grid');
});

test('the eight compact calculators put the result beside the inputs on wide screens only', async ({ page }, testInfo) => {
  const names = ['gst', 'business-use', 'margin', 'break-even', 'hourly', 'variance', 'loan', 'staff'];
  for (const name of names) {
    await page.goto(`/tools/business-calculators/${name}/`);
    const layout = await page.locator(`#${name} form`).evaluate((form) => {
      const fieldset = form.querySelector('fieldset').getBoundingClientRect();
      const output = form.querySelector('output').getBoundingClientRect();
      return { split: form.classList.contains('calculator-split'), beside: output.left > fieldset.right, above: output.top >= fieldset.bottom };
    });
    expect(layout.split, name).toBe(true);
    if (projectKind(testInfo) === 'desktop') expect(layout.beside, name).toBe(true);
    else expect(layout.above, name).toBe(true);
  }
});

// Red #E7162F reaches 4.55:1 on black, above the 3:1 non-text minimum;
// crimson #990024 reached 2.38:1 (Ryan, 4 November 2026).
// On the homepage red marks what to press, so its links take the neutral rule, 3.34:1.
test('ordinary links carry a red underline at least 2px thick, and homepage links a neutral one', async ({ page }) => {
  for (const [path, selector, colour] of [
    ['/about/', 'main p a', 'rgb(231, 22, 47)'],
    ['/', '.case-key a', 'rgb(96, 96, 96)'],
    ['/', '.home-tool-preview__entry li a', 'rgb(96, 96, 96)'],
  ]) {
    await page.goto(path);
    const underline = await page.locator(selector).first().evaluate((link) => {
      const style = getComputedStyle(link);
      return { colour: style.textDecorationColor, thickness: parseFloat(style.textDecorationThickness) };
    });
    expect(underline.colour, `${path} ${selector}`).toBe(colour);
    expect(underline.thickness, `${path} ${selector}`).toBeGreaterThanOrEqual(2);
  }
});

test('the checked setup tab and the targeted changelog row are marked in red', async ({ page }) => {
  await page.goto('/tools/australian-tax-ai-agents/');
  const tab = page.locator('.adopt-input:checked + .adopt-tab').first();
  await expect(tab).toHaveCSS('border-top-color', 'rgb(231, 22, 47)');
  await page.goto('/changelog/');
  const id = await page.locator('.changelog-section tbody tr[id]').first().getAttribute('id');
  await page.goto(`/changelog/#${id}`);
  const mark = await page.locator(`[id="${id}"] > th`).evaluate((element) => getComputedStyle(element).textDecorationColor);
  expect(mark).toBe('rgb(231, 22, 47)');
});

test('no text asks for a bold the shipped mono face does not have', async ({ page }) => {
  for (const path of ['/', '/about/', '/rates/super-guarantee/', '/tools/business-calculators/gst/', '/changelog/']) {
    await page.goto(path);
    const synthesised = await page.evaluate(() => [...document.querySelectorAll('body *')]
      .filter((element) => [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()))
      .filter((element) => {
        const style = getComputedStyle(element);
        return style.fontFamily.startsWith('"Spline Sans Mono"') && Number(style.fontWeight) > 400;
      })
      .map((element) => `${element.tagName}: ${element.textContent.trim().slice(0, 30)}`));
    expect(synthesised, path).toEqual([]);
    expect(await page.evaluate(() => getComputedStyle(document.body).fontSynthesisWeight), path).toBe('none');
  }
});

test('page edges and gaps that the visual evaluation found touching', async ({ page }, testInfo) => {
  await page.goto('/tools/accounting-questions/gst-bas/');
  const byline = await page.evaluate(() => ({
    rule: document.querySelector('.byline').getBoundingClientRect().left,
    content: document.querySelector('.accounting-content').getBoundingClientRect().left,
  }));
  expect(byline.rule).toBeGreaterThanOrEqual(byline.content - 0.5);

  await page.goto('/tools/');
  const toolsGaps = await page.evaluate(() => {
    const routes = document.querySelector('.task-routes').getBoundingClientRect();
    const note = document.querySelector('.tools-spotlight').getBoundingClientRect();
    const heading = document.querySelector('.tool-contributions h2').getBoundingClientRect();
    const list = document.querySelector('.tool-contributions ul').getBoundingClientRect();
    const contributions = document.querySelector('.tool-contributions').getBoundingClientRect();
    const nextSection = document.querySelector('.tool-contributions + .more-index h2').getBoundingClientRect();
    return {
      afterRoutes: note.top - routes.bottom,
      beforeHeading: heading.top - document.querySelector('.collection-layout').getBoundingClientRect().bottom,
      beforeList: list.top - heading.bottom,
      afterList: nextSection.top - contributions.bottom,
    };
  });
  expect(toolsGaps.afterRoutes).toBeGreaterThanOrEqual(16);
  expect(toolsGaps.beforeHeading).toBeGreaterThanOrEqual(24);
  expect(toolsGaps.beforeList).toBeGreaterThanOrEqual(12);
  expect(toolsGaps.afterList).toBeGreaterThanOrEqual(16);

  // Every heading divider rule (border-bottom) on /tools/ keeps at least 16px
  // (--space-4) clearance above the line and before the content block below it,
  // and all three .more-index headings keep 24px (--space-5) below their rule.
  const headingRules = await page.evaluate(() => {
    const firstTextTop = (el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        if (rect.height > 0) return rect.top;
      }
      return el.getBoundingClientRect().top;
    };
    const results = [];
    for (const [selector, contentSelector] of [
      ['.task-routes > h2', 'a > strong'],
      ['.collection-group > header', 'h3'],
      ['.more-index > h2', null],
    ]) {
      for (const el of document.querySelectorAll(selector)) {
        const style = getComputedStyle(el);
        const borderBottom = parseFloat(style.borderBottomWidth);
        const paddingBottom = parseFloat(style.paddingBottom);
        const next = el.nextElementSibling;
        const content = contentSelector ? next.querySelector(contentSelector) : next;
        const rect = el.getBoundingClientRect();
        results.push({
          label: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 48),
          borderBottom,
          paddingBottom,
          gapToNextContent: content.getBoundingClientRect().top - rect.bottom,
          gapToNextText: firstTextTop(next) - rect.bottom,
          isMoreIndex: el.matches('.more-index > h2'),
        });
      }
    }
    const moreLinkGaps = [...document.querySelectorAll('.more-index > p + .more-index__links')].map((links) => ({
      label: links.closest('.more-index').querySelector('h2').textContent.trim(),
      gap: links.getBoundingClientRect().top - links.previousElementSibling.getBoundingClientRect().bottom,
    }));
    const rowLinks = [...document.querySelectorAll('.adoption-links > a, .more-index__links a')].map((link) => {
      const style = getComputedStyle(link);
      return {
        label: link.textContent.trim().slice(0, 48),
        paddingTop: parseFloat(style.paddingTop),
        paddingBottom: parseFloat(style.paddingBottom),
      };
    });
    return { results, moreLinkGaps, rowLinks };
  });
  // Firefox places boxes on fractions of a pixel, so a 16px gap can measure 15.99998px.
  expect(headingRules.results.filter((r) => r.isMoreIndex)).toHaveLength(3);
  for (const rule of headingRules.results) {
    expect(rule.borderBottom, `${rule.label} border-bottom`).toBeGreaterThan(0);
    expect(rule.paddingBottom, `${rule.label} padding above rule`).toBeGreaterThanOrEqual(16);
    expect(rule.gapToNextContent, `${rule.label} clearance below rule`).toBeGreaterThanOrEqual(16 - 0.5);
    if (rule.isMoreIndex) {
      expect(rule.gapToNextContent, `${rule.label} margin below rule`).toBeGreaterThanOrEqual(24 - 0.5);
      expect(rule.gapToNextText, `${rule.label} text clearance below rule`).toBeGreaterThanOrEqual(24 - 0.5);
    }
  }
  expect(headingRules.moreLinkGaps).toHaveLength(2);
  for (const item of headingRules.moreLinkGaps) {
    expect(item.gap, `${item.label} paragraph-to-links gap`).toBeGreaterThanOrEqual(16 - 0.5);
  }
  expect(headingRules.rowLinks.length).toBeGreaterThan(0);
  for (const link of headingRules.rowLinks) {
    expect(link.paddingTop, `${link.label} padding-top`).toBeGreaterThanOrEqual(16);
    expect(link.paddingBottom, `${link.label} padding-bottom`).toBeGreaterThanOrEqual(16);
  }

  await page.goto('/changelog/');
  // A row is as tall as its longest cell, so count the date's own text lines.
  const dateLines = await page.locator('.changelog-section tbody th').evaluateAll((cells) => cells.slice(0, 5).map((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
  }));
  expect(dateLines).toEqual([1, 1, 1, 1, 1]);
  if (projectKind(testInfo) === 'mobile') {
    // On a phone a one-line date beside the change had squeezed it into about
    // 18 characters a line; the date sits above the change, which keeps the row.
    const share = await page.locator('.changelog-section tbody tr').first().evaluate((row) => (
      row.querySelector('td').getBoundingClientRect().width / row.getBoundingClientRect().width));
    expect(share).toBeGreaterThanOrEqual(0.6);
    // One long command name in any row had widened the whole table, so every
    // change ran off the right edge.
    const sideways = await page.locator('.changelog-section .table-scroll').evaluateAll((regions) => regions
      .map((region) => region.scrollWidth - region.clientWidth));
    expect(sideways).toEqual([0, 0]);
    // WebKit can drop table semantics from stacked cells, so each hand-written
    // row names its roles, as the cash example's stacked table does.
    const unnamed = await page.locator('.changelog-section tbody tr').evaluateAll((rows) => rows
      .filter((row) => row.getAttribute('role') !== 'row' || [...row.children]
        .some((cell) => cell.getAttribute('role') !== (cell.matches('th') ? 'rowheader' : 'cell')))
      .map((row) => row.id));
    expect(unnamed).toEqual([]);
  }

  // The address is in the first screen of an ordinary 1280 by 800 laptop.
  if (projectKind(testInfo) === 'desktop') {
    await page.goto('/contact/');
    const mail = await page.locator('main a[href^="mailto:"]').first().boundingBox();
    expect(mail.y + mail.height).toBeLessThanOrEqual(800);
  }
});

// Register titles are underlined at rest and wrap in narrow columns. At the
// 1.08 heading leading an 8px offset ran through the next line's letters, so
// the offset plus a 2px stroke must fit between this line's baseline and the
// next line's ascenders, about 0.8em below the next baseline in Besley.
test('register title underlines stay clear of the next line', async ({ page }) => {
  for (const path of ['/tools/', '/rates/', '/evaluate/']) {
    await page.goto(path);
    const crowded = await page.locator('.collection-entry__title').evaluateAll((titles) => titles.map((title) => {
      const style = getComputedStyle(title);
      const fontSize = parseFloat(style.fontSize);
      const room = parseFloat(style.lineHeight) - 0.8 * fontSize;
      return { text: title.textContent.trim(), clear: parseFloat(style.textUnderlineOffset) + 2 <= room };
    }).filter(({ clear }) => !clear).map(({ text }) => text));
    expect(crowded, path).toEqual([]);
  }
});

// Tables that compare figures right-align every value column so the cents and
// thousands line up; dates after an amount stay on one line. The money columns
// of the cash forecast and Coal LSL employee tables were left-aligned until
// 10 November 2026.
test('figure comparison tables right-align their values', async ({ page }) => {
  for (const path of ['/examples/profit-vs-cash-flow/', '/evaluate/']) {
    await page.goto(path);
    const table = page.locator('table.facts--figures');
    await expect(table).toHaveCount(1);
    const misaligned = await table.evaluate((element) => [...element.querySelectorAll('th, td')]
      .filter((cell) => cell.cellIndex > 0 && getComputedStyle(cell).textAlign !== 'right')
      .map((cell) => cell.textContent.trim()));
    expect(misaligned, path).toEqual([]);
    await expect(table.locator('.nowrap', { hasText: '7 October' })).toHaveCount(1);
  }

  // Every cell, header and total included, in the named money columns. A name
  // with no column is reported, not skipped, so a renamed header fails.
  const notRight = (table, columns) => table.evaluate((element, names) => {
    const headers = [...element.tHead.rows[0].cells].map((cell) => cell.textContent.trim());
    const missing = names.filter((name) => !headers.includes(name)).map((name) => `no ${name} column`);
    const indexes = names.map((name) => headers.indexOf(name)).filter((index) => index >= 0);
    return missing.concat([...element.rows].flatMap((row) => indexes.map((index) => row.cells[index]))
      .filter((cell) => getComputedStyle(cell).textAlign !== 'right').map((cell) => cell.textContent.trim()));
  }, columns);

  await calculateCashForecast(page);
  const cash = page.locator('#cash-results');
  await expect(cash.locator('tbody tr')).toHaveCount(13);
  expect(await notRight(cash, ['Opening', 'Receipts', 'Payments', 'Closing'])).toEqual([]);

  await page.goto('/tools/coal-lsl-levy/');
  await page.getByRole('radio', { name: 'A base rate of pay (section 3B(1))', exact: true }).check();
  await page.getByRole('spinbutton', { name: 'Base rate of pay', exact: true }).fill('1000');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await page.getByLabel('Employee reference', { exact: true }).fill('EMP-001');
  await page.getByRole('button', { name: 'Add to monthly table', exact: true }).click();
  const employees = page.locator('#employee-table');
  await expect(employees.locator('tbody tr')).toHaveCount(1);
  expect(await notRight(employees, ['Eligible wages', 'Levy'])).toEqual([]);
});

test('the tax agent dates keep a readable condition column, so no row is mostly blank', async ({ page }) => {
  await page.goto('/tools/bas-due-dates/');
  const table = page.getByRole('region', { name: /^Lodgment and payment dates for returns/ }).locator('table');
  const { condition, tallest } = await table.evaluate((node) => ({
    condition: node.rows[1].cells[3].offsetWidth,
    tallest: Math.max(...[...node.rows].map((row) => row.offsetHeight)),
  }));
  expect(condition).toBeGreaterThanOrEqual(280);
  // The tallest row was over 640px with narrow columns.
  expect(tallest).toBeLessThan(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
});

// A focused radio or checkbox kept a 1px outline (10 November 2026): the shared
// control rule was as specific as the global 3px focus ring and came later.
test('radios and checkboxes reached by keyboard take the 3px focus ring', async ({ page }) => {
  const ring = (control) => control.evaluate((element) => {
    const style = getComputedStyle(element);
    return `${style.outlineStyle} ${style.outlineWidth}`;
  });
  // Leave each control and come back to it with the keyboard.
  const tabBackTo = async (control) => {
    await control.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
  };

  await page.goto('/tools/coal-lsl-levy/');
  await tabBackTo(page.getByRole('radio', { name: 'A base rate of pay (section 3B(1))', exact: true }));
  const branch = page.locator('#calc-form input[type="radio"]:focus-visible');
  await expect(branch).toHaveCount(1);
  expect(await ring(branch)).toBe('solid 3px');

  await page.goto('/tools/accounting-questions/gst-bas/');
  const question = page.locator('details.question').first();
  await question.locator('summary').click();
  const checkbox = question.getByRole('checkbox');
  await expect(checkbox).toBeVisible();
  await tabBackTo(checkbox);
  await expect(checkbox).toBeFocused();
  expect(await ring(checkbox)).toBe('solid 3px');

  // A Tools filter chip draws the ring around its label; its radio stays thin.
  await page.goto('/tools/');
  await tabBackTo(page.locator('.tool-filter input[type="radio"]:checked'));
  const chip = page.locator('.tool-filter input[type="radio"]:focus-visible');
  await expect(chip).toHaveCount(1);
  expect(await ring(chip)).toBe('solid 1px');
  expect(await ring(chip.locator('xpath=ancestor::label'))).toBe('solid 3px');
});

test.describe('on a touch tablet', () => {
  test.use({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });

  test('standalone links reach 44px and the homepage chart takes the full width', async ({ page }) => {
    await page.goto('/');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const chart = await page.locator('.case-preview').evaluate((figure) => figure.getBoundingClientRect().width);
    const shell = await page.locator('.home-hero').evaluate((hero) => hero.getBoundingClientRect().width);
    expect(chart).toBeGreaterThan(shell * 0.8);
    for (const [path, selector] of [
      ['/', '.home-tool-preview__entry li a'],
      ['/', '.site-footer__nav a'],
      ['/rates/', '#excel > summary'],
      ['/tools/', '.collection-entry__links a'],
      ['/tools/ozzit/', '.article-actions > a:not(.button)'],
      ['/evidence/', '.credential-card__links a'],
      ['/404.html', '.page-404 .links a'],
    ]) {
      await page.goto(path);
      const height = await page.locator(selector).first().evaluate((link) => link.getBoundingClientRect().height);
      expect(height, `${path} ${selector}`).toBeGreaterThanOrEqual(44);
    }
  });
});

// A flex link with text and an element child becomes several flex items, and
// the spaces between them collapse ("Review amonth-endclose"). Links that the
// 44px rule makes flex keep their content in one item.
test('links set as flex targets keep their text in one item', async ({ page }) => {
  const paths = ['/', '/tools/', '/tools/company-tax-franking/', '/evidence/', '/about/', '/tools/ozzit/'];
  for (const path of paths) {
    await page.goto(path);
    const split = await page.evaluate(() => [...document.querySelectorAll('a')].filter((link) => {
      if (!getComputedStyle(link).display.includes('flex')) return false;
      return [...link.childNodes].filter((node) => (node.nodeType === 3 ? node.textContent.trim() !== ''
        : node.nodeType === 1 && !['none'].includes(getComputedStyle(node).display)
          && !['absolute', 'fixed'].includes(getComputedStyle(node).position))).length > 1;
    }).map((link) => link.textContent.trim().slice(0, 40)));
    expect(split, path).toEqual([]);
  }
});
