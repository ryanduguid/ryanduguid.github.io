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

/** Every leaf element's text inside a chart figure: axis ticks, labels, legend and any open tooltip. */
const leafTexts = (figure) =>
  figure.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => !n.children.length).map((n) => n.textContent.trim()).filter(Boolean));

/** The first number in a table cell or label: '$69,883' is 69883 and '11.51%' is 11.51. */
const firstNumber = (text) => {
  const match = /\d[\d,]*(?:\.\d+)?/.exec(text);
  return match ? Number(match[0].replaceAll(',', '')) : Number.NaN;
};

/** The last body row's cell under a header, in the first table that has that header. */
const lastRowCell = (page, header) =>
  page.evaluate((name) => {
    for (const table of document.querySelectorAll('main table')) {
      const col = [...table.tHead.rows[0].cells].findIndex((th) => th.textContent.trim() === name);
      if (col >= 0) return table.tBodies[0].rows.item(table.tBodies[0].rows.length - 1).cells[col].textContent.trim();
    }
    return null;
  }, header);

/** For each calculator whose series are table columns, the table header each series label plots. */
const plottedColumns = {
  '/tools/business-calculators/loan/': { 'Closing balance': 'Closing balance' },
  '/tools/business-calculators/div7a-schedule/': { 'Closing balance': 'Closing balance', 'Yearly interest': 'Interest' },
  '/tools/business-calculators/tofa-accruals/': { 'Closing tax value': 'Closing balance', 'Interval accrual': 'Accrual' },
  '/tools/business-calculators/deferred-revenue/': { 'Revenue to date': 'Revenue to date', 'Contract liability': 'Contract liability' },
};

/** The y-axis tick values, in the unit each tick prints: '$60k' is 60000, '12%' is 12, '90c' is 90. */
const tickValues = (texts) =>
  texts.flatMap((text) => {
    const match = /^\$?(\d+(?:\.\d+)?)(k?)[%c]?$/.exec(text);
    return match ? [Number(match[1]) * (match[2] ? 1000 : 1)] : [];
  });

/**
 * Moves the pointer onto the first or last plotted point of the chart in a figure; for `bars` bars, onto the centre of the first or last bar.
 * The plot sits 62 to 64px inside the left edge and `right` px inside the right edge: 32 for a calculator chart, 56 for a rate line or area chart and 24 for rate bars.
 */
async function hoverEnd(page, figure, side, { bars = 0, right = 32 } = {}) {
  const chart = figure.locator('[role="img"]').first();
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  // Just above the x axis: inside an area or a bar whatever its height, where the tooltip follows the pointer.
  const y = box.y + box.height - 47;
  const plot = box.width - 62 - right;
  const barX = box.x + 62 + (plot * (side === 'last' ? bars - 0.5 : 0.5)) / bars;
  const x = bars ? barX : side === 'last' ? box.x + box.width - right - 0.02 : box.x + 66;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.move(x, y, { steps: 8 });
}

/** The charted table of a rate page, as the page prints it, with the row in force today if the page marks one. */
const chartedTable = (page) =>
  page.evaluate(() => {
    const figure = document.querySelector('[data-bklit-chart="rate"]');
    const table = document.querySelector('main').querySelectorAll('table')[Number(figure.dataset.rateTableIndex)];
    const labelCol = Number(figure.dataset.rateLabelCol);
    const valueCol = Number(figure.dataset.rateValueCol);
    return {
      text: table.textContent,
      rows: [...table.tBodies[0].rows].map((row) => {
        const cell = row.cells[labelCol].cloneNode(true);
        const current = Boolean(cell.querySelector('.rate-current'));
        cell.querySelector('.rate-current')?.remove();
        return { label: cell.textContent.trim(), value: row.cells[valueCol].textContent.trim(), current };
      }),
    };
  });

const rateRoutes = [
  '/rates/super-guarantee/',
  '/rates/general-interest-charge/',
  '/rates/individual-income-tax/',
  '/rates/study-loan-repayment/',
  '/rates/maximum-contribution-base/',
  '/rates/car-limit/',
  '/rates/cents-per-kilometre/',
  '/rates/div7a-benchmark-rate/',
];

const calculatorRoutes = [
  '/tools/business-calculators/cash/',
  '/tools/individual-tax/super-projection/',
  '/tools/business-calculators/loan/',
  '/tools/business-calculators/div7a-schedule/',
  '/tools/business-calculators/tofa-accruals/',
  '/tools/business-calculators/payday-cashflow/',
  '/tools/business-calculators/deferred-revenue/',
];

test('historical /rates/ pages render Bklit charts from HTML tables cleanly', async ({ page }) => {
  test.setTimeout(10_000 * rateRoutes.length);
  const checkClean = attachSecurityObservers(page);
  for (const route of rateRoutes) {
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
  test.setTimeout(10_000 * calculatorRoutes.length);
  const checkClean = attachSecurityObservers(page);
  for (const route of calculatorRoutes) {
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
    expect.arrayContaining(['rgb(229, 228, 226)', 'rgb(231, 22, 47)']),
  );
  await page.getByRole('button', { name: 'Light', exact: true }).click();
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
  await fig.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(fig.locator('details li').first()).toContainText('Age');
  await form.locator('[name="salary"]').fill('-1');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(fig.locator('[role="img"]')).toHaveCount(0);
  await expect(fig.locator('[role="status"]')).toBeVisible();
  await checkClean();
});

test('rate charts plot the figures their own table prints, on an axis that fits them', async ({ page }, testInfo) => {
  const checkClean = attachSecurityObservers(page);
  for (const route of rateRoutes) {
    await page.goto(route);
    const figure = page.locator('[data-bklit-chart="rate"]');
    await figure.scrollIntoViewIfNeeded();
    await expect(figure, route).toHaveAttribute('data-bklit-mounted', 'true');
    await expect(figure.locator('[role="img"]'), route).toBeVisible();
    const table = await chartedTable(page);
    const texts = await leafTexts(figure);
    const label = (await figure.locator('[role="img"]').getAttribute('aria-label')) ?? '';
    expect(texts.join(' | '), route).not.toContain('In force today');

    // No two x labels overlap: they are the leaf texts in the band under the plot.
    const xLabels = await figure.evaluate((el) => {
      const host = el.querySelector('[role="img"]').getBoundingClientRect();
      return [...el.querySelectorAll('*')]
        .filter((n) => !n.children.length && n.textContent.trim() && n.getBoundingClientRect().top > host.bottom - 44 && n.getBoundingClientRect().bottom <= host.bottom + 1)
        .map((n) => ({ text: n.textContent.trim(), left: n.getBoundingClientRect().left, right: n.getBoundingClientRect().right }))
        .sort((a, b) => a.left - b.left);
    });
    expect(xLabels.length, route).toBeGreaterThan(1);
    xLabels.slice(1).forEach((box, i) => expect(box.left, `${route} x labels ${JSON.stringify(xLabels)}`).toBeGreaterThanOrEqual(xLabels[i].right - 0.5));

    // The newest bar keeps its label on a phone, where the axis shows fewer labels.
    if (route === '/rates/super-guarantee/') expect(xLabels.at(-1).text, route).toBe('2025+');

    // The row marked in force today is plotted last, at its own period.
    const current = table.rows.find((row) => row.current);
    if (current && /^\d{4}-\d{2}$/.test(current.label)) expect(label, route).toMatch(new RegExp(`Last ${current.label} `));

    if (await figure.getAttribute('data-rate-mode') === 'brackets') {
      // An x label is a threshold the table prints, never a figure worked out for the chart.
      const printed = new Set(table.text.match(/\d[\d,]*/g).map((n) => n.replaceAll(',', '')));
      const thresholds = texts.filter((text) => /^\$[\d,]+\+?$/.test(text));
      expect(thresholds.length, route).toBeGreaterThan(1);
      expect(new Set(thresholds.map((text) => text.replace('+', ''))).size, `${route} a threshold printed twice: ${thresholds}`).toBe(thresholds.length);
      for (const threshold of thresholds) expect(printed.has(threshold.replace(/[$,+]/g, '')), `${route} ${threshold}`).toBe(true);
    } else {
      // The top y tick is close to the largest figure printed: not far below it (the domain may end between ticks) and not far above.
      const largest = Math.max(...table.rows.map((row) => firstNumber(row.value)));
      const top = Math.max(...tickValues(texts));
      expect(top, route).toBeGreaterThanOrEqual(largest * 0.7);
      expect(top, route).toBeLessThanOrEqual(largest * 2.5);
      // The newest period's tooltip prints the figure its table row prints.
      const newest = current ?? table.rows[0];
      // On a 390px screen the last quarters of a 110-row chart sit about 2px apart, so the pointer may land on the one before.
      const accepted = (testInfo.project.name.startsWith('mobile') ? table.rows.slice(0, 2) : [newest]).map((row) => firstNumber(row.value));
      await expect.poll(async () => {
        // The chart ignores the pointer until its reveal animation ends, so each try moves it again.
        const bars = (await figure.getAttribute('data-rate-style')) === 'bar';
        await hoverEnd(page, figure, 'last', bars ? { bars: table.rows.length, right: 24 } : { right: 56 });
        const seen = await leafTexts(figure);
        return seen.some((text) => accepted.includes(firstNumber(text)) && /[$%c]/.test(text)) ? 'printed' : `${newest.label} ${newest.value}: ${seen.join(' | ')}`;
      }, route).toBe('printed');
    }
  }
  await checkClean();
});

test('cash calculator chart is marked stale after saved inputs load', async ({ page }) => {
  await page.goto('/tools/business-calculators/cash/');
  await waitForCalculators(page);
  const figure = page.locator('[data-bklit-chart="calculator"]');
  await figure.scrollIntoViewIfNeeded();
  await expect(figure).toHaveAttribute('data-bklit-mounted', 'true');
  await expect(figure.locator('.bklit-chart-stale')).toBeHidden();
  const data = { version: 1, currency: 'AUD', startDate: '2026-09-28', opening: '200', buffer: '100', week: '1', amount: '100', delay: '2',
    weeks: Array.from({ length: 13 }, () => ({ receipts: '1000', payments: '300' })) };
  await page.getByLabel('Load inputs (replaces the current forecast)').setInputFiles({
    name: 'scenario.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(page.locator('#cash-file-status')).toContainText('Inputs loaded');
  await expect(figure.locator('.bklit-chart-stale')).toBeVisible();
  await page.locator('#cash form').getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(figure.locator('.bklit-chart-stale')).toBeHidden();
});

test('calculator charts plot figures the page prints once calculated', async ({ page }) => {
  const checkClean = attachSecurityObservers(page);
  for (const route of calculatorRoutes) {
    await page.goto(route);
    await waitForCalculators(page);
    const figure = page.locator('[data-bklit-chart="calculator"]');
    await figure.scrollIntoViewIfNeeded();
    await expect(figure, route).toHaveAttribute('data-bklit-mounted', 'true');
    await page.locator('form[data-calculator]').getByRole('button', { name: 'Calculate', exact: true }).click();
    await expect(figure.locator('.bklit-chart-stale'), route).toBeHidden();
    const printed = (await page.locator('main').innerText()).match(/\d[\d,]*(?:\.\d+)?/g).map((n) => Number(n.replaceAll(',', '')));
    for (const side of ['first', 'last']) {
      // The tooltip names each series in its own row, as a leaf of its own; the legend's names are not leaves.
      const legend = (await figure.locator('.bklit-chart-legend-item').allTextContents()).map((text) => text.trim());
      const amounts = async () => (await leafTexts(figure)).filter((t) => /^[−(-]?\$[\d,]+(?:\.\d+)?\)?$/.test(t));
      await expect.poll(async () => {
        await hoverEnd(page, figure, side);
        return (await leafTexts(figure)).filter((text) => legend.includes(text)).length;
      }, `${route} ${side} tooltip`).toBe(legend.length);
      for (const text of await amounts()) {
        const value = firstNumber(text);
        expect(printed.some((n) => Math.abs(n - value) < (text.includes('.') ? 0.005 : 0.5)), `${route} ${side} ${text}`).toBe(true);
      }
      if (side === 'last') {
        // The last point plots the last row's cell under the series' own header, not a neighbouring column.
        const leaves = await leafTexts(figure);
        for (const [series, header] of Object.entries(plottedColumns[route] ?? {})) {
          const plotted = leaves.slice(leaves.indexOf(series) + 1).find((t) => /^[−(-]?\$[\d,]+(?:\.\d+)?\)?$/.test(t));
          const cell = await lastRowCell(page, header);
          expect(Math.abs(firstNumber(plotted)), `${route} ${series} plots the '${header}' column (${cell})`).toBeCloseTo(Math.abs(firstNumber(cell)), 2);
        }
      }
    }
  }
  await checkClean();
});

test('a second series is dashed as well as coloured, and a chart does not block vertical scrolling', async ({ page }) => {
  await page.goto('/tools/individual-tax/super-projection/');
  await waitForCalculators(page);
  const figure = page.locator('[data-bklit-chart="calculator"]');
  await figure.scrollIntoViewIfNeeded();
  await expect(figure).toHaveAttribute('data-bklit-mounted', 'true');
  await expect.poll(() => figure.locator('[data-bklit-mount] svg path[stroke-dasharray]').count()).toBeGreaterThan(0);
  await expect(figure.locator('.bklit-chart-legend-swatch--dashed')).toHaveCount(1);
  const touch = await figure.locator('.bklit-chart-surface').evaluate((el) => getComputedStyle(el).touchAction);
  expect(touch).toBe('pan-y pinch-zoom');
});

test('under forced colors each legend swatch is a line in the text colour, solid or dashed', async ({ browser }) => {
  const context = await browser.newContext({ forcedColors: 'active' });
  const page = await context.newPage();
  await page.goto('/tools/individual-tax/super-projection/');
  await waitForCalculators(page);
  const figure = page.locator('[data-bklit-chart="calculator"]');
  await figure.scrollIntoViewIfNeeded();
  await expect(figure).toHaveAttribute('data-bklit-mounted', 'true');
  const swatches = figure.locator('.bklit-chart-legend-swatch');
  await expect(swatches).toHaveCount(2);
  const lines = await swatches.evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el);
      return [style.borderTopStyle, style.borderTopWidth, style.borderTopColor === style.color];
    }),
  );
  expect(lines).toEqual([
    ['solid', '2px', true],
    ['dashed', '2px', true],
  ]);
  await context.close();
});

test('under a light contrast theme the dark site’s chart lines and labels take the theme’s text colour', async ({ browser, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari has no contrast themes, so WebKit does not force the text colour');
  const context = await browser.newContext({ forcedColors: 'active', colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto('/examples/profit-vs-cash-flow/');
  const theme = await page.locator('body').evaluate((body) => [getComputedStyle(body).color, getComputedStyle(body).backgroundColor]);
  const paint = (locator, property) => locator.evaluateAll((els, name) => [...new Set(els.map((el) => getComputedStyle(el)[name]))], property); // eslint-disable-line security/detect-object-injection -- a CSS property this file names
  const cash = page.locator('.cash-chart').first();
  expect(await paint(cash.locator('.cash-chart__line'), 'stroke')).toEqual([theme[0]]);
  for (const label of ['axis', 'label', 'label--strong', 'label--low']) {
    expect(await paint(cash.locator(`.cash-chart__${label}`), 'fill'), label).toEqual([theme[0]]);
  }
  expect(await paint(cash.locator('.cash-chart__dot:not(.cash-chart__dot--low)'), 'fill')).toEqual([theme[1]]);
  await page.goto('/tools/business-calculators/loan/');
  await waitForCalculators(page);
  const figure = page.locator('[data-bklit-chart="calculator"]');
  await figure.scrollIntoViewIfNeeded();
  await expect(figure).toHaveAttribute('data-bklit-mounted', 'true');
  const line = figure.locator('.bklit-chart-surface svg path[stroke="var(--chart-line-primary)"]');
  await expect(line).not.toHaveCount(0);
  expect(await paint(line, 'stroke')).toEqual([theme[0]]);
  await context.close();
});

test('under a dark contrast theme the light site’s calculator chart line takes the theme’s text colour', async ({ browser }) => {
  const context = await browser.newContext({ forcedColors: 'active', colorScheme: 'dark' });
  const page = await context.newPage();
  await page.goto('/tools/business-calculators/loan/');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await waitForCalculators(page);
  const figure = page.locator('[data-bklit-chart="calculator"]');
  await figure.scrollIntoViewIfNeeded();
  await expect(figure).toHaveAttribute('data-bklit-mounted', 'true');
  const line = figure.locator('.bklit-chart-surface svg path[stroke="var(--chart-line-primary)"]');
  await expect(line).not.toHaveCount(0);
  const text = await page.locator('body').evaluate((body) => getComputedStyle(body).color);
  expect(await line.evaluateAll((els) => [...new Set(els.map((el) => getComputedStyle(el).stroke))])).toEqual([text]);
  await context.close();
});

test('super projection prints the yearly balances its chart plots', async ({ page }) => {
  await page.goto('/tools/individual-tax/super-projection/');
  await waitForCalculators(page);
  const form = page.locator('form[data-calculator="super-projection"]');
  const table = form.locator('table[data-results="schedule"]');
  await expect(table).toBeHidden();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(table).toBeVisible();
  await expect(table.locator('tbody tr').first().locator('th')).toHaveText('Age 31');
  await expect(table.locator('tbody tr').last().locator('th')).toHaveText('Age 67');
  const last = await table.locator('tbody tr').last().locator('td').allTextContents();
  await expect(form.locator('output')).toContainText(last[0]);
  await expect(form.locator('output')).toContainText(last[1]);
});

test('resilience: reduced motion, forced colors and 320px width keep the chart on the page, and paper prints its table instead', async ({ browser }) => {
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
  await expect(rateFig.locator('..')).toBeHidden();
  await expect(page.locator('main table').first()).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  await context.close();
});

test('with JavaScript off a rate page keeps its table and one sentence, and a calculator explains how to get its chart', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/rates/general-interest-charge/');
  const rateFig = page.locator('[data-bklit-chart="rate"]');
  await expect(rateFig.locator('[data-chart-ssr]')).toBeVisible();
  await expect(rateFig.locator('svg')).toHaveCount(0);
  await expect(rateFig).not.toHaveAttribute('data-bklit-mounted', 'true');
  expect(await page.locator('main table').first().locator('tbody tr').count()).toBeGreaterThan(50);
  await page.goto('/tools/business-calculators/cash/');
  const calcFig = page.locator('[data-bklit-chart="calculator"]');
  await expect(calcFig.locator('svg')).toHaveCount(0);
  await expect(calcFig.locator('figcaption')).toBeVisible();
  await expect(calcFig.locator('[data-chart-ssr]')).toBeVisible();
  await context.close();
});
