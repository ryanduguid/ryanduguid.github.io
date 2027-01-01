// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from 'node:fs';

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

const loanAddress = (inputs) => '/tools/business-calculators/loan/#' + new URLSearchParams({ v: '1', calc: 'loan', 'f.solve': 'payment',
  'f.amount': '111111', 'f.rate': '7.5', 'f.payments': '60', 'f.balloon': '18000', 'f.balloon-kind': 'amount', 'f.frequency': 'monthly',
  'f.timing': 'arrears', 'f.start': '2026-07-01', ...inputs });

test('a second share link opened in the same tab replaces the first, and back returns to it', async ({ page }) => {
  await page.goto(loanAddress({}));
  const form = page.locator('#loan form');
  const output = form.locator('output');
  await expect(output).toContainText('amount financed $111,111.00');
  await page.goto(loanAddress({ 'f.amount': '222222' }));
  await expect(output).toContainText('amount financed $222,222.00');
  await expect(form.locator('[name=amount]')).toHaveValue('222222');
  await page.goBack();
  await expect(output).toContainText('amount financed $111,111.00');
  // A link to a heading is no scenario, so it leaves the visitor's own figures alone.
  await form.locator('[name=amount]').fill('333333');
  await page.evaluate(() => { location.hash = '#main'; });
  await expect(output).toContainText('Previous result. Inputs changed.');
  await expect(form.locator('[name=amount]')).toHaveValue('333333');
  // Back from that heading returns to the scenario already open, so the figures stay.
  await page.goBack();
  await expect.poll(() => new URL(page.url()).hash).toContain('calc=');
  await expect(form.locator('[name=amount]')).toHaveValue('333333');
  await expect(output).toContainText('Previous result. Inputs changed.');
});

for (const button of ['Clear all inputs', 'Reload the example']) {
  test(`a share link opens again after '${button}'`, async ({ page }) => {
    await page.goto(loanAddress({}));
    const form = page.locator('#loan form');
    await expect(form.locator('output')).toContainText('amount financed $111,111.00');
    await form.getByRole('button', { name: button, exact: true }).click();
    await expect(form.locator('[name=amount]')).not.toHaveValue('111111');
    await page.goto(loanAddress({}));
    await expect(form.locator('output')).toContainText('amount financed $111,111.00');
    await expect(form.locator('[name=amount]')).toHaveValue('111111');
  });
}

test('the address of a shared scenario follows a new result, and an address without one stays as it was', async ({ page }) => {
  const form = page.locator('#loan form');
  const output = form.locator('output');
  const amount = form.locator('[name=amount]');
  const calculate = () => form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await page.goto(loanAddress({}));
  await expect(output).toContainText('amount financed $111,111.00');
  const opened = await page.evaluate(() => history.length);
  await amount.fill('222222');
  await calculate();
  await expect(output).toContainText('amount financed $222,222.00');
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('f.amount')).toBe('222222');
  expect(await page.evaluate(() => history.length)).toBe(opened);
  await page.reload();
  await expect(output).toContainText('amount financed $222,222.00');

  // Inputs that no link can hold leave the page's own address, not the earlier figures.
  await page.evaluate(() => { URLSearchParams.prototype.toString = () => 'x'.repeat(100_000); });
  await calculate();
  await expect.poll(() => new URL(page.url()).hash).toBe('');

  await page.goto('/tools/business-calculators/loan/?from=test');
  await waitForCalculator(form);
  for (const hash of ['', '#main', '#v=1&calc=gst']) {
    await page.evaluate((next) => history.replaceState(null, '', location.pathname + location.search + next), hash);
    await amount.fill('333333');
    await calculate();
    await expect(output).toContainText('amount financed $333,333.00');
    expect(page.url()).toMatch(new RegExp(`/loan/\\?from=test${hash}$`)); // eslint-disable-line security/detect-non-literal-regexp, security-node/non-literal-reg-expr -- a fixed fragment from this test
  }
});

test('a share link that cannot be used says so in the result, in place of the example', async ({ page }) => {
  // A year kept on the device changes the form after the link is refused.
  await page.addInitScript(() => localStorage.setItem('duguid:income-year', '2025-26'));
  for (const [address, id, reason] of [
    [loanAddress({ 'f.amount': '99999999999' }), 'loan', 'Value for Amount financed (AUD) exceeds the allowed maximum (1000000000).'],
    [loanAddress({ 'f.gone': '1' }), 'loan', 'Unsupported or excluded field in share link.'],
    ['/tools/individual-tax/income-tax/#v=1&calc=income-tax&f.gone=1', 'income-tax', 'Unsupported or excluded field in share link.'],
  ]) {
    await page.goto(address);
    const form = page.locator(`#${id} form`);
    await waitForCalculator(form);
    await expect(form.locator('output')).toHaveText(`This shared link could not be opened. ${reason}`);
    await expect(form.locator('.calc-utility-status')).toHaveText(reason);
    await form.getByRole('button', { name: 'Calculate', exact: true }).click();
    await expect(form).toHaveAttribute('data-calculated', 'true');
    await expect(form.locator('output')).not.toContainText('could not be opened');
  }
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

const INCOME_TAX = '/tools/individual-tax/income-tax/';
const incomeTax = async (page, path = INCOME_TAX) => {
  await page.goto(path);
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  return { form, notice: form.locator('.example-values'), calculate: () => form.getByRole('button', { name: 'Calculate', exact: true }).click() };
};

test('every calculator names the example figures left after an edit, and Set these to 0 keeps a result', async ({ page }) => {
  const paths = [...readFileSync('sitemap.xml', 'utf8').matchAll(/<loc>https:\/\/duguid\.com\.au(\/tools\/(?:business-calculators|individual-tax)\/[a-z0-9-]+\/)<\/loc>/g)]
    .map(([, path]) => path);
  test.setTimeout(3_000 * paths.length);
  expect(paths.length).toBeGreaterThan(100);
  const problems = [];
  let listed = 0;
  let zeroedForms = 0;
  let refusedForms = 0;
  for (const path of paths) {
    await page.goto(path);
    await waitForCalculator(page.locator('form[data-calculator]').first());
    const results = await page.evaluate(() => {
      const figures = (form) => [...form.elements].filter((control) => (['number', 'date'].includes(control.type)
          || (control.type === 'text' && ['numeric', 'decimal'].includes(control.inputMode)))
        && !control.matches(':disabled') && !control.closest('[hidden]')
        && control.value && Number(control.value) !== 0
        // A default the page sets out, or one for a line left blank, is not an example.
        && (control.dataset.default === undefined
          || (control.dataset.default !== '' && Number(form.elements.namedItem(control.dataset.default).value) !== 0))
        && control.value === control.defaultValue);
      const isDollars = (control) => control.dataset.money !== undefined
        || /\bAUD\b|dollars(?!.*per cent)/.test(control.labels[0].textContent);
      const calculated = (form) => { form.requestSubmit(); return form.dataset.calculated === 'true'; };
      return [...document.querySelectorAll('form[data-calculator]')].map((form) => {
        const name = form.dataset.calculator;
        // Facts the page leaves for the visitor are answered, as its own tests do.
        for (const select of form.querySelectorAll('select[name="scope"], select[name^="fact-"]')) select.value = 'yes';
        for (const radio of form.querySelectorAll('[name="withholding-basis"][value="unable"]')) radio.checked = true;
        // The first amount whose edit the calculator accepts, or the first 2 where they must agree.
        const amounts = figures(form).filter((control) => control.type === 'number');
        const edited = [...amounts.map((control) => [control]), amounts.slice(0, 2)].find((controls) => {
          for (const change of [1, -1]) {
            for (const control of controls) control.value = String(Number(control.defaultValue) + change);
            if (controls.length && form.checkValidity() && calculated(form)) return true;
          }
          for (const control of controls) control.value = control.defaultValue;
          return false;
        });
        const left = figures(form);
        if (!edited) return { name, expected: 0, missing: left.filter((control) => control.type === 'number').map((control) => control.name) };
        const notice = (form.querySelector('.example-values')?.textContent ?? '').replaceAll(',', '');
        const missing = left.filter((control) => {
          const value = control.type === 'date' ? control.value.slice(0, 4) : control.value.replace(/\.0+$/, '');
          const label = control.labels[0].firstChild.textContent.trim().split(/[,(]/)[0].trim();
          return !notice.includes(value) || !notice.includes(label);
        }).map((control) => control.name);
        const extra = left.length === 0 && notice !== '' && !notice.includes(' line');
        const button = form.querySelector('.example-values button');
        if (!button) return { name, expected: left.length, missing, extra };
        button.click();
        const zeroed = left.filter((control) => control.value === '0');
        const refused = (form.querySelector('.example-values')?.textContent ?? '').includes('cannot use 0 for all');
        const faults = [];
        if (form.dataset.calculated !== 'true' || !form.querySelector('output .result-row')) faults.push('no result after the button');
        if (form.querySelector('[aria-invalid]')) faults.push('a field error after the button');
        if (document.activeElement !== form.querySelector('output')) faults.push('focus is not on the result');
        if (refused === zeroed.length > 0) faults.push('a refusal that changed amounts, or neither');
        faults.push(...zeroed.filter((control) => !isDollars(control)).map((control) => `${control.name} set to 0`));
        return { name, expected: left.length, missing, extra, faults, refused };
      });
    });
    for (const { name, expected, missing, extra, faults = [], refused } of results) {
      listed += expected;
      if (refused === false) zeroedForms += 1;
      if (refused) refusedForms += 1;
      problems.push(...faults.map((fault) => `${path} ${name}: ${fault}`));
      if (missing.length || extra) problems.push(`${path} ${name}: ${extra ? 'an empty list is shown' : missing.join(', ')}`);
    }
  }
  expect(problems).toEqual([]);
  expect(listed).toBeGreaterThan(400);
  expect(zeroedForms).toBeGreaterThan(60);
  expect(refusedForms).toBeGreaterThan(5);
});

test('Set these to 0 clears the untouched dollar amounts, recalculates and keeps keyboard focus', async ({ page }) => {
  const { form, notice, calculate } = await incomeTax(page);
  await calculate();
  await expect(notice).toHaveCount(0);
  await form.locator('[name=income]').fill('85000');
  await calculate();
  await expect(form.locator('output')).toContainText('$2,160.00');
  await expect(notice).toContainText('Example values still in the form: Reportable fringe benefits total $27,000, '
    + 'Days without private patient hospital cover 365, Tax withheld $21,000.');
  // The figures come first in the one live region, so they are read first.
  expect(await form.locator('output').evaluate((output) => output.lastElementChild.className)).toBe('example-values');
  const scan = await new AxeBuilder({ page }).include('.example-values').analyze();
  expect(scan.violations).toEqual([]);
  await notice.getByRole('button', { name: 'Set these to 0' }).focus();
  await page.keyboard.press('Enter');
  await expect(form.locator('output')).toBeFocused();
  await expect(form.locator('output')).toContainText('$17,720.00');
  for (const name of ['fringe', 'withheld']) await expect(form.locator(`[name=${name}]`)).toHaveValue('0');
  // Days are not dollars, so they stay and stay named.
  await expect(form.locator('[name=uncovered]')).toHaveValue('365');
  await expect(notice).toHaveText('Example values still in the form: Days without private patient hospital cover 365.');

  await page.goto('/tools/individual-tax/study-loan/');
  const loan = page.locator('#study-loan form');
  await waitForCalculator(loan);
  await loan.locator('[name=taxable]').fill('80000');
  await loan.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(loan.locator('output .result-row--principal')).toContainText('$5,457.30');
  // A figure entered since the result is the visitor's, so the button leaves it alone.
  await loan.locator('[name=fringe]').fill('100');
  await loan.getByRole('button', { name: 'Set these to 0' }).click();
  await expect(loan.locator('[name=fringe]')).toHaveValue('100');
  await loan.locator('[name=fringe]').fill('0');
  await loan.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(loan.locator('output .result-row--principal')).toContainText('$1,570.80');
  await expect(loan.locator('.example-values')).toHaveCount(0);
});

test('Set these to 0 leaves ages and percentages, and puts amounts back where 0 gives no result', async ({ page }) => {
  await page.goto('/tools/individual-tax/pension-minimum/');
  const pension = page.locator('#pension-minimum form');
  await waitForCalculator(pension);
  await pension.locator('[name=balance]').fill('500000');
  await pension.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(pension.locator('output')).toContainText('$25,000.00');
  await expect(pension.locator('.example-values')).toContainText('Age in whole years on the same day 67');
  await expect(pension.locator('.example-values button')).toHaveCount(0);

  await page.goto('/tools/business-calculators/break-even/');
  const form = page.locator('#break-even form');
  await waitForCalculator(form);
  await form.locator('[name=fixed]').fill('2000');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  const rows = form.locator('output .result-row');
  const before = await rows.allTextContents();
  await form.getByRole('button', { name: 'Set these to 0' }).click();
  const notice = form.locator('.example-values');
  await expect(notice).toHaveText('Example values still in the form: Selling price per unit $30, Variable cost per unit $18. '
    + 'This calculator cannot use 0 for all of the dollar amounts, so none changed.');
  await expect(notice.getByRole('button')).toHaveCount(0);
  await expect(form.locator('output')).toBeFocused();
  await expect(form.locator('.field-error')).toHaveCount(0);
  expect(await rows.allTextContents()).toEqual(before);
  await expect(form.locator('[name=price]')).toHaveValue('30');
  // The next calculation offers the button again.
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(notice.getByRole('button', { name: 'Set these to 0' })).toBeVisible();
  // A field the visitor left invalid keeps its own error, and no example amount changes.
  await form.locator('[name=fixed]').fill('');
  await form.getByRole('button', { name: 'Set these to 0' }).click();
  await expect(form.locator('[name=fixed]')).toBeFocused();
  await expect(form.locator('.field-error')).toHaveCount(1);
  await expect(form.locator('[name=price]')).toHaveValue('30');
});

test('stated defaults and unused lines are not called example values, and no 2 names match', async ({ page }) => {
  await page.goto('/tools/individual-tax/super-projection/');
  const projection = page.locator('#super-projection form');
  await waitForCalculator(projection);
  await projection.locator('[name=balance]').fill('60000');
  await projection.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(projection.locator('.example-values')).toContainText(/^Example values still in the form: Your age now \(whole years\) 30, Salary for 2026-27 before salary sacrifice: your qualifying earnings \$80,000\./);

  await page.goto('/tools/business-calculators/casual-overtime/');
  const overtime = page.locator('#casual-overtime form');
  await waitForCalculator(overtime);
  await overtime.locator('[name=ordinary]').fill('20');
  await overtime.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(overtime.locator('.example-values')).toContainText('Line 2 rate 175%');
  await expect(overtime.locator('.example-values')).not.toContainText('Line 3 rate');
  await overtime.locator('[name=line3-hours]').fill('2');
  await overtime.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(overtime.locator('.example-values')).toContainText('Line 3 rate 200%');
  await expect(overtime.locator('.example-values')).not.toContainText('Line 4 rate');

  await page.goto('/tools/business-calculators/deferred-tax/');
  const tax = page.locator('#deferred-tax form');
  await waitForCalculator(tax);
  await tax.locator('[name=profit]').fill('110000');
  await tax.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(tax.locator('.example-values')).toContainText('Item 1: Carrying amount, end $70,000');
  await expect(tax.locator('.example-values')).toContainText('Item 1: Carrying amount, start $80,000');
});

test('the example notice follows year changes made by radio, in another tab and before the page is ready', async ({ page, context }) => {
  let { form, notice, calculate } = await incomeTax(page);
  // A year chosen in another tab is not an edit here.
  const other = await incomeTax(await context.newPage());
  await other.form.locator('input[name=year][value="2025-26"]').check();
  await expect(form.locator('.calc-utility-status')).toContainText('Income year updated to 2025-26 from another tab.');
  await calculate();
  await expect(form).toHaveAttribute('data-calculated', 'true');
  await expect(notice).toHaveCount(0);

  // With 2025-26 now saved, choosing another year by its radio alone is an edit.
  ({ form, notice, calculate } = await incomeTax(page));
  await expect(form.locator('.calc-utility-status')).toContainText('Using the income year saved on this device (2025-26).');
  await form.locator('input[name=year][value="2024-25"]').check();
  await expect(form.locator('.calc-utility-status')).toBeEmpty();
  await calculate();
  await expect(notice).toContainText('Tax withheld $21,000');

  // So is a scenario file that changes only a year applied from storage.
  const exported = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Export JSON' }).click();
  const scenario = readFileSync(await (await exported).path());
  ({ form, notice, calculate } = await incomeTax(page));
  await expect(form.locator('.calc-utility-status')).toContainText('Using the income year saved on this device (2025-26).');
  await form.locator('.calc-utility-file input').setInputFiles({ name: 'scenario.json', mimeType: 'application/json', buffer: scenario });
  await expect(form.locator('.calc-utility-status')).toContainText('Scenario loaded');
  await calculate();
  await expect(notice).toContainText('Tax withheld $21,000');

  // So is a year chosen while the calculator is still loading. This needs a new page: WebKit can give
  // the page above its modules from memory, where a route cannot hold them.
  const loading = await context.newPage();
  form = loading.locator('#income-tax form');
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await loading.route('**/assets/field-errors.mjs*', async (route) => { await held; await route.continue(); });
  await loading.goto(INCOME_TAX, { waitUntil: 'commit' });
  await expect(form.locator('output')).toContainText('Loading calculator');
  await form.locator('input[name=year][value="2025-26"]').check();
  await expect(form.locator('output')).toHaveText('Loading calculator…Enter the inputs and calculate.');
  release();
  await waitForCalculator(form);
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('.example-values')).toContainText('Tax withheld $21,000');
});

test('the SGC notice names only the figures of the chosen law, and links and files keep both sides', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.copiedScenario = text; } } }));
  const url = '/tools/business-calculators/sgc-payday/';
  await page.goto(url);
  const form = page.locator('#sgc-payday form');
  await waitForCalculator(form);
  const notice = form.locator('.example-values');
  const principal = form.locator('output .result-row--principal');
  const status = form.locator('.calc-utility-status');
  const field = (name) => form.locator(`[name="${name}"]`);
  const calculate = () => form.getByRole('button', { name: 'Calculate', exact: true }).click();
  const visibleGroups = () => form.locator('fieldset[data-show-field]:visible').evaluateAll((groups) => groups.map((group) => ({
    legend: group.querySelector('legend').textContent, fields: [...group.querySelectorAll('input')].filter((input) => input.checkVisibility()).length })));

  await expect(field('disclosed')).toBeHidden();
  await expect(field('wages')).toBeHidden();
  expect((await visibleGroups()).map(({ legend }) => legend)).toEqual(['Payday Super: one payday']);
  await field('earnings').fill('1100');
  await calculate();
  await expect(notice).toContainText('Example values still in the form: Payday 30 July 2026');
  for (const unused of ['Salary or wages', 'Ordinary time earnings', 'SGC statement lodged', 'Disclosure date']) await expect(notice).not.toContainText(unused);
  await form.getByLabel('Lodged in the approved form', { exact: true }).check();
  await expect(field('disclosed')).toBeVisible();
  await calculate();
  await expect(notice).toContainText('Disclosure date 25 Aug 2026');
  for (const { legend, fields } of await visibleGroups()) expect(fields, legend).toBeGreaterThan(0);

  await form.getByLabel('Quarterly, 2022-23 to 2025-26').check();
  await expect(field('payday')).toBeHidden();
  expect((await visibleGroups()).map(({ legend }) => legend)).toEqual(['Quarterly: one quarter']);
  await calculate();
  await expect(principal).toHaveText('SG charge for the quarter: $1,519.18.');
  await expect(notice).toHaveText(/^Example values still in the form: Salary or wages \$12,000, Ordinary time earnings \$10,000, SGC statement lodged 20 Nov 2025\./);
  const scan = await new AxeBuilder({ page }).include('#sgc-payday').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(scan.violations).toEqual([]);

  // A link and a file hold both sides, so each reopens on the result it was saved from.
  await form.getByRole('button', { name: 'Copy share link' }).click();
  await expect(status).toContainText('Share link copied');
  const link = await page.evaluate(() => window.copiedScenario);
  const exported = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Export JSON' }).click();
  const scenario = readFileSync(await (await exported).path());
  const load = (buffer) => form.locator('.calc-utility-file input').setInputFiles({ name: 'scenario.json', mimeType: 'application/json', buffer });
  await form.getByRole('button', { name: 'Set these to 0' }).click();
  await expect(form.locator('output .result-note')).toHaveText('Salary or wages of $0.00 give no individual SG shortfall, so there is no SG charge.');
  await form.getByRole('button', { name: 'Reload the example' }).click();
  await expect(field('payday')).toBeVisible();
  await expect(field('wages')).toBeHidden();
  await load(scenario);
  await expect(status).toHaveText('Scenario loaded and calculated.');
  await expect(principal).toHaveText('SG charge for the quarter: $1,519.18.');
  await page.goto('about:blank');
  await page.goto(link);
  await expect(principal).toHaveText('SG charge for the quarter: $1,519.18.');
  await expect(field('payday')).toBeHidden();
  await form.getByLabel('Payday Super, 2026-27').check();
  await expect(field('earnings')).toHaveValue('1100');
  await expect(field('disclosed')).toBeVisible();
  await calculate();
  await expect(principal).toContainText('SG charge for the payday');
  const payday = JSON.parse(scenario);
  payday.inputs.regime = 'payday';
  await form.getByLabel('Quarterly, 2022-23 to 2025-26').check();
  await load(Buffer.from(JSON.stringify(payday)));
  await expect(status).toHaveText('Scenario loaded and calculated.');
  await expect(principal).toContainText('SG charge for the payday');
  await expect(field('wages')).toBeHidden();
});

test('a file saved before the land use question loads as residential over other land', async ({ page }) => {
  await page.goto('/tools/business-calculators/transfer-duty/');
  const form = page.locator('#transfer-duty form');
  await waitForCalculator(form);
  await form.getByLabel('South Australia').check();
  await form.getByLabel('Dutiable value (whole dollars)').fill('1000000');
  const exported = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Export JSON' }).click();
  const before = JSON.parse(readFileSync(await (await exported).path()));
  expect(before.inputs.use).toBe('residential');
  delete before.inputs.use;
  await form.getByLabel('Commercial, industrial or other').check();
  await form.locator('.calc-utility-file input').setInputFiles({ name: 'scenario.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(before)) });
  await expect(form.locator('.calc-utility-status')).toContainText('Scenario loaded. Check the inputs and calculate.');
  await expect(form.getByLabel('Residential, vacant residential land included')).toBeChecked();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output .result-row--principal')).toHaveText('General transfer duty, residential land: $48,830.00.');
});

test('a scenario or cash file loaded after Clear all inputs is compared with the example again', async ({ page }) => {
  const { form, notice, calculate } = await incomeTax(page);
  await form.locator('[name=income]').fill('85000');
  const exported = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Export JSON' }).click();
  const scenario = readFileSync(await (await exported).path());
  await form.getByRole('button', { name: 'Clear all inputs' }).click();
  await form.locator('.calc-utility-file input').setInputFiles({ name: 'scenario.json', mimeType: 'application/json', buffer: scenario });
  await expect(form.locator('[name=income]')).toHaveValue('85000');
  await calculate();
  await expect(notice).toContainText('Tax withheld $21,000');

  await page.goto('/tools/business-calculators/cash/');
  const cash = page.locator('#cash form');
  await waitForCalculator(cash);
  await cash.locator('[name=opening]').fill('200');
  const saved = page.waitForEvent('download');
  await cash.locator('#save-cash').click();
  const inputs = readFileSync(await (await saved).path());
  await cash.getByRole('button', { name: 'Clear all inputs' }).click();
  await cash.locator('#load-cash').setInputFiles({ name: 'cash.json', mimeType: 'application/json', buffer: inputs });
  await expect(cash.locator('#cash-file-status')).toContainText('Inputs loaded.');
  await cash.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(cash.locator('.example-values')).toContainText('Receipt to delay $600');
  await expect(cash.locator('.example-values')).toContainText('Week 13 receipts $1,000');
  // The forecast starts today, which is no example.
  await expect(cash.locator('.example-values')).not.toContainText('First day of week 1');
});

test('the example notice follows clearing, reloading, saved years, scenarios and conditional fields', async ({ page }) => {
  let { form, notice, calculate } = await incomeTax(page);
  // Clear all inputs leaves only the visitor's figures, even one that matches the example.
  await form.getByRole('button', { name: 'Clear all inputs' }).click();
  await form.locator('input[type=number]:enabled').evaluateAll((inputs) => { for (const input of inputs) input.value = '0'; });
  await form.locator('[name=withheld]').fill('21000');
  await calculate();
  await expect(form).toHaveAttribute('data-calculated', 'true');
  await expect(notice).toHaveCount(0);
  await form.getByRole('button', { name: 'Reload the example' }).click();
  await calculate();
  await expect(notice).toHaveCount(0);
  // Choosing a year is an edit; the same year applied from storage on the next visit is not.
  await form.locator('input[name=year][value="2025-26"]').check();
  await calculate();
  await expect(notice).toContainText('Taxable income $90,000');
  ({ form, notice, calculate } = await incomeTax(page));
  await expect(form.locator('.calc-utility-status')).toContainText('Using the income year saved on this device (2025-26).');
  await calculate();
  await expect(form).toHaveAttribute('data-calculated', 'true');
  await expect(notice).toHaveCount(0);
  await form.locator('[name=income]').fill('85000');
  await calculate();
  await expect(notice).toContainText('Tax withheld $21,000');
  // A scenario file that still carries example figures says so too.
  const saved = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Export JSON' }).click();
  const file = await (await saved).path();
  await page.reload();
  await waitForCalculator(form);
  await form.locator('.calc-utility-file input').setInputFiles({ name: 'scenario.json', mimeType: 'application/json', buffer: readFileSync(file) });
  await expect(form.locator('.calc-utility-status')).toContainText('Scenario loaded');
  await expect(form.locator('[name=income]')).toHaveValue('85000');
  await calculate();
  await expect(notice).toContainText('Tax withheld $21,000');

  // So does a share link, and an amount that cannot be 0 keeps its value and stays named.
  await page.goto('/tools/business-calculators/loan/');
  const loan = page.locator('#loan form');
  await waitForCalculator(loan);
  await page.goto('/tools/business-calculators/loan/#' + new URLSearchParams({ v: '1', calc: 'loan', 'f.amount': '70000' }));
  await expect(loan.locator('.calc-utility-status')).toContainText('Shared scenario loaded.');
  await loan.getByRole('button', { name: 'Calculate', exact: true }).click();
  const loanNotice = loan.locator('.example-values');
  await expect(loanNotice).toContainText('Number of payments 60, Balloon or residual due at the end of the term $18,000,');
  await expect(loanNotice).toContainText('Only dollar amounts that can be 0 will change.');
  await loanNotice.getByRole('button', { name: 'Set these to 0' }).click();
  await expect(loan.locator('[name=payments]')).toHaveValue('60');
  await expect(loan.locator('[name=balloon]')).toHaveValue('0');
  await expect(loanNotice).toContainText('Example values still in the form: Annual nominal interest rate 7.5%, Number of payments 60, Start date');
  await expect(loanNotice.getByRole('button')).toHaveCount(0);
});

test('a long example list opens in place and prints in full, and the embed shows the notice', async ({ page }) => {
  await page.goto('/tools/business-calculators/company-tax/');
  const form = page.locator('#company-tax form');
  await waitForCalculator(form);
  await form.locator('[name=turnover]').fill('200000');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  const notice = form.locator('.example-values');
  await expect(notice).toContainText('and 3 more.');
  await expect(notice).toContainText('marginal tax rate 30%');
  const drawer = notice.locator('details');
  // Opening the list moves nothing above it and announces nothing.
  await expect(drawer).toHaveAttribute('aria-live', 'off');
  const offset = () => notice.evaluate((element) => element.getBoundingClientRect().top - element.closest('output').getBoundingClientRect().top);
  const before = await offset();
  await notice.locator('summary').click();
  await expect(drawer).toHaveAttribute('open');
  expect(await offset()).toBeCloseTo(before, 1);
  await notice.locator('summary').click();
  await page.emulateMedia({ media: 'print' });
  await expect(notice).toBeVisible();
  await expect(notice.getByRole('button')).toHaveCount(0);
  // Its own control is hidden on paper, so the closed drawer has height only if the list prints.
  await expect(drawer.locator('summary')).toBeHidden();
  expect((await drawer.boundingBox()).height).toBeGreaterThan(10);
  await page.emulateMedia({ media: 'screen' });

  const embed = await incomeTax(page, INCOME_TAX + 'embed/');
  await embed.form.locator('[name=income]').fill('85000');
  await embed.calculate();
  await expect(embed.notice).toContainText('Reportable fringe benefits total $27,000');
});
