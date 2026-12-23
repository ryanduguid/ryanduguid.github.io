// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { readFile } from 'node:fs/promises';

import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { resultText, waitForCalculator } from './calculator-ready.mjs';
import { observePageHealth } from './health.mjs';

// The figure in a form's result row with this exact label.
const row = (form, label) => form.locator('output .result-row').filter({ has: form.page().getByText(label, { exact: true }) }).locator('strong');

// Each individual tax calculator opens on the ATO's worked example, its first boundary case, already worked.
const CALCULATORS = { 'income-tax': '$510.00', 'take-home-pay': '$60,800.00', 'study-loan': '$2,527.80',
  'sole-trader': '$5,939.00', 'lump-sum-arrears': '$1,688.25', 'division-293': '$750.00', 'income-tests': '$73,810.00',
  'concessional-catch-up': '$97,500.00', 'bonus-withholding': '$641.00',
  'salary-packaging': '$5,291.50', 'novated-lease': '$6,047.48',
  'super-projection': '$539,266.80', fhss: '$14,350.00', 'work-expenses': '$590.00',
  'government-super': '$500.00', 'transfer-balance': '$26.80', 'pension-minimum': '$30,000.00',
  'residency-days': 'Met', 'lodgment-required': 'Yes', 'defined-benefit-income-cap': '$7,500.00',
  'foreign-pension-upp': '$11,217.05', 'scholarship-exemption': 'Yes', 'super-crystallisation': '$178,873.84', 'help-indexation': '$30,840.00', 'ess-discount': '$1,500.00' };

test.describe('before any script runs', () => {
  test.use({ javaScriptEnabled: false });
  test('every individual tax calculator arrives with its worked example', async ({ page }) => {
    for (const [id, principal] of Object.entries(CALCULATORS)) {
      await page.goto(`/tools/individual-tax/${id}/`);
      const output = page.locator(`#${id} output`);
      await expect(output.locator('.result-example'), id).toHaveText(
        'Fictional example: the first boundary case below. Change the inputs and calculate your own.');
      await expect(output.locator('.result-row--principal strong'), id).toHaveText(principal);
    }
  });
});

for (const id of Object.keys(CALCULATORS)) {
  test(`${id} keeps its served example at load, Calculate agrees, and an edit replaces it`, async ({ page }) => {
    const response = await page.goto(`/tools/individual-tax/${id}/`);
    const served = (await response.text()).match(/<output aria-live="polite" data-example>([\s\S]*?)<\/output>/)[1];
    const form = page.locator(`#${id} form`);
    const output = form.locator('output');
    await waitForCalculator(form);
    expect(await output.evaluate((element) => element.innerHTML)).toBe(served);
    const example = await output.evaluate((element) => {
      const copy = element.cloneNode(true);
      copy.querySelector('.result-example').remove();
      return copy.textContent;
    });
    if (id === 'government-super') await form.locator('#government-super-scope').selectOption('yes');
    if (id === 'fhss') {
      await form.locator('#fhss-scope').selectOption('yes');
      await form.locator('input[name=withholding-basis][value=unable]').check();
      await form.locator('#fhss-debt-offset').fill('0');
    }
    if (id === 'work-expenses') await form.locator('#work-expenses-scope').selectOption('yes');
    await form.getByRole('button', { name: id === 'scholarship-exemption' ? 'Check' : 'Calculate', exact: true }).click();
    await expect(output.locator('.result-example')).toHaveCount(0);
    expect(await resultText(output)).toBe(example);
    await page.reload();
    await waitForCalculator(form);
    if (id === 'residency-days') await form.locator('input[type=date]').first().fill('2025-07-02');
    else if (id === 'scholarship-exemption') await form.locator('input[name=full-time][value=no]').check();
    else await form.locator('input[type=number], input[inputmode=decimal]').first().fill('1');
    await expect(output).toHaveText('Enter the inputs and calculate.');
  });
}

test('FHSS separates the actual partial release and income year and works offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/fhss/');
  const form = page.locator('#fhss form');
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  const row = (label) => form.locator('output .result-row').filter({ has: page.getByText(label, { exact: true }) }).locator('strong');
  await waitForCalculator(form);
  await context.setOffline(true);
  await calculate.click();
  await expect(form.locator('#fhss-scope')).toBeFocused();
  await form.locator('#fhss-scope').selectOption('no');
  await form.locator('input[name=withholding-basis][value=actual]').check();
  await form.locator('#fhss-withholding').fill('340');
  await calculate.click();
  await expect(form.locator('output')).toHaveText('Confirm the scope conditions before calculating.');
  await form.locator('#fhss-scope').selectOption('yes');
  await form.locator('#fhss-non-concessional').fill('10000');
  await form.locator('#fhss-earnings').fill('1500');
  await form.locator('#fhss-requested').fill('15000');
  await form.locator('#fhss-release-requested').fill('2025-07-01');
  await form.locator('#fhss-actual').fill('12000');
  await calculate.click();
  await expect(row('Actual gross release')).toHaveText('$12,000.00');
  await expect(row('Assessable FHSS released amount')).toHaveText('$2,000.00');
  await expect(row('Income year of the release request')).toHaveText('2025-26');
  await expect(row('Amount paid to you')).toHaveText('Unknown');
  await expect(form.getByRole('button', { name: 'Print working' })).toBeVisible();
  await form.locator('#fhss-debt-offset').fill('1000');
  await expect(form.getByRole('button', { name: 'Print working' })).toBeHidden();
  await calculate.click();
  await expect(row('Amount paid to you')).toHaveText('$10,660.00');
});

test('FHSS switches to the ledger, keeps the discrepancy on printed working and stops at the verified quarter', async ({ page }) => {
  await page.goto('/tools/individual-tax/fhss/');
  const form = page.locator('#fhss form');
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await waitForCalculator(form);
  await form.locator('#fhss-scope').selectOption('yes');
  await form.getByRole('radio', { name: 'Contribution ledger estimate' }).check();
  await expect(form.locator('#fhss-concessional')).toBeDisabled();
  await form.locator('#fhss-determined').fill('2024-01-02');
  await form.locator('#fhss-determination-requested').fill('2024-01-02');
  await form.locator('#fhss-contributions').fill('2024-01-01,7000,personal\n2024-01-02,7000,personal');
  await form.locator('input[name=withholding-basis][value=unable]').check();
  await calculate.click();
  await expect(form.locator('.result-row--principal strong')).toHaveText('$14,004.00');
  await expect(form.locator('table[data-results] tbody tr')).toHaveCount(2);
  await form.locator('#fhss-contributions').fill('2024-01-01,7000,employer_voluntary\n2024-01-02,10000,personal');
  await form.locator('#fhss-deductions').fill('2023-24,1000.00');
  await calculate.click();
  const working = form.locator('table[data-results]');
  await expect(working.locator('tbody tr')).toHaveCount(3);
  await expect(working.getByRole('row').filter({
    has: page.getByRole('rowheader', { name: '2024-01-01 · Salary sacrifice', exact: true }),
  })).toContainText('$6,000.00');
  await page.emulateMedia({ media: 'print' });
  await expect(form.locator('output')).toContainText(/\$7,859.*\$5,190.*difference remains unresolved/);
  await expect(form.locator('output')).toBeVisible();
  await expect(working).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  const requested = form.locator('#fhss-determination-requested');
  await form.locator('#fhss-determined').fill('2027-03-31');
  await requested.fill('2027-03-31');
  await calculate.click();
  await expect(form.locator('.result-row--principal strong')).toHaveText(/^\$[\d,]+\.\d\d$/);
  await expect(working).toBeVisible();
  await requested.fill('2027-04-01');
  await calculate.click();
  await expect(requested).toBeFocused();
  await expect(requested).toHaveAttribute('aria-invalid', 'true');
  await requested.fill('2027-03-31');
  await form.locator('#fhss-determined').fill('2027-04-01');
  await calculate.click();
  await expect(form.locator('output')).toContainText('through 31 March 2027');
  await expect(form.locator('table[data-results]')).toBeHidden();
  await form.getByRole('radio', { name: 'ATO determination' }).check();
  await form.locator('#fhss-release-requested').fill('2027-04-01');
  await calculate.click();
  await expect(form.locator('.result-row--principal strong')).toHaveText('$14,350.00');
});

test('lump sum in arrears gives no offset below the 10% test and refuses a non-resident or a termination payment offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/lump-sum-arrears/');
  const form = page.locator('#lump-sum-arrears form');
  await waitForCalculator(form);
  await context.setOffline(true);
  await form.getByLabel(/^Taxable income of that year/).fill('1000000');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, '10% of normal taxable income less the arrears')).toHaveText('$98,900.00');
  await expect(row(form, 'Lump sum payment in arrears tax offset')).toHaveText('$0.00');
  await form.locator('[name="resident"][value="no"]').check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output')).toHaveText('This calculator works the offset only for a person resident in Australia for the '
    + 'whole of the year of receipt and each recent accrual year, taxed at the resident rates with the full tax-free threshold.');
  await form.locator('[name="resident"][value="yes"]').check();
  await form.locator('[name="other"][value="yes"]').check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output')).toContainText('This calculator does not work the offset when an employment termination payment');
});

test('catch-up carries nothing forward at a $500,000 balance and refuses a defined benefit interest offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/concessional-catch-up/');
  const form = page.locator('#concessional-catch-up form');
  await waitForCalculator(form);
  await context.setOffline(true);
  await form.getByLabel(/^Total super balance on 30 June before the year/).fill('500000');
  await form.getByLabel(/^Concessional contributions for the year so far/).fill('40000');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Concessional cap available')).toHaveText('$30,000.00');
  await expect(row(form, 'Excess concessional contributions')).toHaveText('$10,000.00');
  await expect(row(form, '2019-20 unused cap left, lapses after 2024-25')).toHaveText('$14,000.00');
  await form.locator('[name="defined-benefit"][value="yes"]').check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output')).toHaveText(
    'A defined benefit interest changes what counts as concessional contributions (ITAA 1997 Subdivision 291-C); this calculator does not cover it.');
});

test('a foreign resident pays no Medicare levy or surcharge and gets no offset', async ({ page }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  await form.getByLabel('Foreign resident').check();
  await form.getByLabel('Taxable income (whole dollars)').fill('100000');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Total tax, levies and repayment')).toHaveText('$30,000.00');
  await expect(row(form, 'Amount owing estimate')).toHaveText('$9,000.00');
  await expect(form.locator('output .result-note')).toHaveText(
    'A foreign resident gets no low income tax offset and pays no Medicare levy or surcharge.');
});

test('the income tax form asks about a family only where the Medicare levy depends on it', async ({ page }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  const residency = (value) => form.locator(`input[name="residency"][value="${value}"]`);
  const spouse = (value) => form.locator(`input[name="spouse"][value="${value}"]`);
  const spouseTaxable = form.getByLabel('Spouse’s taxable income for the year (whole dollars)');
  const soleCare = form.getByRole('group', { name: /^Did you have sole care of any of them/ });
  const benefit = form.getByLabel(/^Children for whom Family Tax Benefit was payable/);
  const children = form.getByLabel('Dependent children', { exact: true });
  await form.locator('input[name="year"][value="2025-26"]').check();
  await form.getByLabel('Taxable income (whole dollars)', { exact: true }).fill('45000');
  await form.locator('#income-tax-fringe').fill('0');
  await form.locator('#income-tax-uncovered').fill('0');
  await form.locator('input[name="study-loan"][value="yes"]').check();
  for (const question of [spouseTaxable, soleCare, benefit]) await expect(question).toBeHidden();

  // The spouse's taxable income opens empty and must be answered.
  await spouse('yes').check();
  await expect(spouseTaxable).toHaveValue('');
  await expect(spouseTaxable).toHaveAccessibleDescription(/Enter 0 if your spouse had no taxable income\.$/);
  await children.fill('2');
  await calculate.click();
  await expect(spouseTaxable).toBeFocused();
  await expect(spouseTaxable).toHaveAttribute('aria-invalid', 'true');
  await expect(form.locator('output .result-row')).toHaveCount(0);
  await spouseTaxable.fill('0');
  await calculate.click();
  await expect(row(form, 'Medicare levy')).toHaveText('$0.00');
  await expect(row(form, 'Study and training loan repayment')).toHaveText('$0.00');
  await expect(form.locator('output .result-note')).toContainText('No study or training loan repayment is due for a year in which that reduction applies');
  await expect(soleCare).toBeHidden();

  // No spouse: sole care, then Family Tax Benefit, however the number of children is typed.
  await spouse('no').check();
  await expect(spouseTaxable).toBeHidden();
  for (const typed of ['0', '02']) {
    await children.fill(typed);
    await expect(soleCare).toBeVisible({ visible: typed !== '0' });
  }
  await soleCare.getByLabel('Yes').check();
  await benefit.fill('3');
  await calculate.click();
  await expect(benefit).toBeFocused();
  await expect(benefit).toHaveAccessibleDescription('Enter no more children with Family Tax Benefit than dependent children.');
  const { violations } = await new AxeBuilder({ page }).include('#income-tax').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations).toEqual([]);
  await benefit.fill('2');
  await calculate.click();
  await expect(row(form, 'Medicare levy')).toHaveText('$0.00');

  // Nobody who pays no levy is asked, and an unanswered question does not stop them.
  await soleCare.getByLabel('Yes').evaluate((radio) => { radio.checked = false; });
  await benefit.fill('');
  await form.locator('input[name="study-loan"][value="no"]').check();
  for (const value of ['foreign', 'working-holiday']) {
    await residency(value).check();
    for (const answer of ['no', 'yes']) {
      await spouse(answer).check();
      for (const question of [spouseTaxable, soleCare, benefit]) await expect(question).toBeHidden();
      await expect(form.getByRole('group', { name: 'Medicare levy for a family' })).toBeHidden();
      await calculate.click();
      await expect(row(form, 'Medicare levy')).toHaveText('$0.00');
    }
  }
  await residency('part-year').check();
  await expect(spouseTaxable).toBeVisible();
});

test('the seniors offset question shows its follow-ups, and a link made before it waits for Calculate', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const url = '/tools/individual-tax/income-tax/';
  await page.goto(url);
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  await form.locator('input[name="year"][value="2025-26"]').check();
  for (const [name, value] of [['income', '34000'], ['fringe', '0'], ['uncovered', '0'], ['withheld', '0']]) {
    await form.locator(`#income-tax-${name}`).fill(value);
  }
  await expect(form.locator('input[name="seniors-past-spouse"]').first()).toBeHidden();
  await form.locator('input[name="seniors"][value="yes"]').check();
  await expect(form.locator('#income-tax-spouse-rebate')).toBeHidden();
  await form.locator('input[name="seniors-past-spouse"][value="no"]').check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output')).toContainText('$2,230.00');
  await expect(form.locator('output .result-inputs')).toContainText('eligible for the seniors and pensioners tax offset as a single person');
  await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
  await expect(form.locator('.calc-utility-status')).toContainText('Share link copied');
  const saved = new URLSearchParams(new URL(await page.evaluate(() => navigator.clipboard.readText())).hash.slice(1));
  for (const name of ['f.seniors', 'f.seniors-past-spouse', 'f.seniors-fringe']) saved.delete(name);
  const recipient = await context.newPage();
  await recipient.goto(`${url}#${saved}`);
  const opened = recipient.locator('#income-tax form');
  await waitForCalculator(opened);
  await expect(opened.locator('#income-tax-income')).toHaveValue('34000');
  await expect(opened.locator('output .result-row')).toHaveCount(0);
  await recipient.close();
});

test('June 2026 quarter super is asked for in 2026-27 only, and a 2027-28 capital gain gives no result', async ({ page }) => {
  await page.goto('/tools/individual-tax/division-293/');
  const form = page.locator('#division-293 form');
  await waitForCalculator(form);
  const june = form.locator('#division-293-june-quarter');
  await form.locator('input[name="year"][value="2025-26"]').check();
  await expect(june).toBeHidden();
  await form.locator('input[name="year"][value="2026-27"]').check();
  await june.fill('10000');
  await form.locator('#division-293-taxable').fill('300000');
  await form.locator('#division-293-concessional').fill('40000');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output')).toContainText('$6,000.00');
  await page.goto('/tools/individual-tax/income-tax/');
  const income = page.locator('#income-tax form');
  await waitForCalculator(income);
  await expect(income.locator('input[name="capital-gain"]').first()).toBeHidden();
  await income.locator('input[name="year"][value="2027-28"]').check();
  await income.locator('input[name="capital-gain"][value="yes"]').check();
  await income.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(income).toContainText('it gives no 2027-28 result with a capital gain');
  await expect(income.locator('output .result-row')).toHaveCount(0);
  await expect(income.locator('input[name="capital-gain"][value="yes"]')).toBeFocused();
});

test('a link made before a question existed calculates on opening, unless its year asks that question', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  for (const [slug, question, year, asking] of [['income-tax', 'capital-gain', '2025-26', '2027-28'],
    ['division-293', 'june-quarter', '2025-26', '2026-27'], ['concessional-catch-up', 'june-quarter', '2024-25', '2026-27']]) {
    const url = `/tools/individual-tax/${slug}/`;
    const form = page.locator(`#${slug} form`);
    await page.goto(url);
    await waitForCalculator(form);
    await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
    await expect(form.locator('.calc-utility-status')).toContainText('Share link copied');
    const saved = new URLSearchParams(new URL(await page.evaluate(() => navigator.clipboard.readText())).hash.slice(1));
    saved.delete(`f.${question}`);
    for (const [asked, rows] of [[year, true], [asking, false]]) {
      saved.set('f.year', asked);
      await page.goto('about:blank');
      await page.goto(`${url}#${saved}`);
      await waitForCalculator(form);
      await expect(form.locator('.calc-utility-status')).toContainText('Shared scenario loaded');
      expect(await form.locator('output .result-row').count() > 0, `${slug} ${asked}`).toBe(rows);
    }
  }
});

test('a saved scenario keeps the spouse’s taxable income, and one made before the question asks for it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const url = '/tools/individual-tax/income-tax/';
  await page.goto(url);
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  const spouseTaxable = form.locator('#income-tax-spouse-taxable');
  await form.locator('input[name="spouse"][value="yes"]').check();
  await spouseTaxable.fill('23000');
  await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
  await expect(form.locator('.calc-utility-status')).toContainText('Share link copied');
  const link = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  const saved = new URLSearchParams(link.hash.slice(1));
  expect(saved.get('f.spouse-taxable')).toBe('23000');
  await form.getByRole('button', { name: 'Clear all inputs', exact: true }).click();
  await expect(spouseTaxable).toBeHidden();
  await expect(spouseTaxable).toHaveValue('');

  const inputs = Object.fromEntries([...saved].filter(([key]) => key.startsWith('f.')).map(([key, value]) => [key.slice(2), value]));
  const load = (values) => form.locator('input[type="file"]').setInputFiles({ name: 'scenario.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, calculator: 'income-tax', inputs: values })) });
  const { 'spouse-taxable': taxable, ...before } = inputs;
  await load(before);
  await expect(form.locator('.calc-utility-status')).toContainText('Scenario loaded');
  await calculate.click();
  await expect(spouseTaxable).toBeFocused();
  await load(inputs);
  await expect(spouseTaxable).toHaveValue(taxable);
  await calculate.click();
  await expect(form.locator('output .result-inputs')).toContainText('spouse’s taxable income $23,000.00');
  await page.emulateMedia({ media: 'print' });
  await expect(form.locator('output .result-inputs')).toBeVisible();
  await page.emulateMedia({ media: null });

  // A file made before the family questions existed keeps no answer from the person entered before it.
  await spouseTaxable.fill('120000');
  await load(before);
  await expect(spouseTaxable).toHaveValue('');
  await calculate.click();
  await expect(spouseTaxable).toBeFocused();
  await form.locator('input[name="spouse"][value="no"]').check();
  await form.locator('#income-tax-children').fill('2');
  await form.locator('input[name="sole-care"][value="yes"]').check();
  await form.locator('#income-tax-ftb-children').fill('2');
  await load({ ...before, spouse: 'no', children: '2' });
  await expect(form.locator('input[name="sole-care"]:checked')).toHaveCount(0);
  await expect(form.locator('#income-tax-ftb-children')).toHaveValue('');

  // An invalid answer to a question that is now hidden does not stop the file.
  await form.locator('input[name="spouse"][value="yes"]').check();
  await spouseTaxable.fill('-5');
  await form.locator('input[name="spouse"][value="no"]').check();
  await form.locator('input[name="sole-care"][value="no"]').check();
  const exported = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const file = JSON.parse(await readFile(await (await exported).path(), 'utf8'));
  expect(file.inputs).not.toHaveProperty('spouse-taxable');
  await expect(form.locator('.calc-utility-status')).toContainText('Scenario exported as JSON.');

  // A link made before the question existed.
  saved.delete('f.spouse-taxable');
  const recipient = await context.newPage();
  await recipient.goto(`${url}#${saved}`);
  const opened = recipient.locator('#income-tax form');
  await waitForCalculator(opened);
  await expect(opened.locator('#income-tax-spouse-taxable')).toHaveValue('');
  await opened.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(opened.locator('#income-tax-spouse-taxable')).toBeFocused();
  await expect(opened.locator('output .result-row')).toHaveCount(0);
  await recipient.close();
});

test('a foreign resident keeps the fixed zone offset and is refused zone dependants on both main and embed routes', async ({ page }) => {
  for (const route of ['/tools/individual-tax/income-tax/', '/tools/individual-tax/income-tax/embed/']) {
    await page.goto(route);
    const form = page.locator('#income-tax form');
    await waitForCalculator(form);
    await form.locator('input[name="year"][value="2025-26"]').check();
    await form.locator('input[name="residency"][value="foreign"]').check();
    await form.locator('#income-tax-income').fill('40000');
    await form.locator('#income-tax-fringe').fill('0');
    await form.locator('#income-tax-uncovered').fill('0');
    await form.locator('#income-tax-withheld').fill('0');
    await form.locator('details.calc-refinements summary').click();
    await form.locator('input[name="zone"][value="zone_a"]').check();
    await form.locator('#income-tax-zone-days').fill('183');
    await form.getByRole('button', { name: 'Calculate', exact: true }).click();
    await expect(row(form, 'Zone tax offset'), route).toHaveText('$338.00');
    await expect(row(form, 'Amount owing estimate'), route).toHaveText('$11,662.00');
    await form.locator('#income-tax-zone-dependants').fill('child 0');
    await form.getByRole('button', { name: 'Calculate', exact: true }).click();
    await expect(form.locator('output'), route).toContainText('ITAA 1997 s 961-5(1)(b)');
    await form.locator('input[name="residency"][value="resident"]').check();
    await form.getByRole('button', { name: 'Calculate', exact: true }).click();
    await expect(row(form, 'Zone tax offset'), route).toHaveText('$526.00');
    await expect(row(form, 'Amount owing estimate'), route).toHaveText('$3,187.00');
  }
});

test('a part-year resident gets the pro-rated threshold and a reduced Medicare levy', async ({ page }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  await form.getByLabel('Part-year resident').check();
  await form.locator('[name="year"][value="2025-26"]').check();
  await form.getByLabel('Taxable income (whole dollars)').fill('60000');
  await form.getByLabel('Months in which you were a resident (1 to 12)').fill('9');
  await form.getByLabel('Days in the year you were not a resident').fill('106');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Tax-free threshold')).toHaveText('$17,016.00');
  await expect(row(form, 'Medicare levy')).toHaveText('$851.51');
});

test('the private health insurance rebate refunds at nil income, the zone questions follow the area, and a loading is refused offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#income-tax form');
  await waitForCalculator(form);
  await context.setOffline(true);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  // G1: nil income in 2025-26, $1,000 of premiums under code 30 and no rebate received: 24.288% is refunded.
  await form.locator('input[name=year][value="2025-26"]').check();
  await form.getByLabel('Taxable income (whole dollars)').fill('0');
  await form.getByLabel('Reportable fringe benefits total (whole dollars)').fill('0');
  await form.locator('details.calc-refinements > summary').click();
  await expect(form.locator('#income-tax-phi-lines')).toBeHidden();
  await form.locator('input[name=phi][value=yes]').check();
  await form.locator('#income-tax-phi-lines').fill('30 1000 0');
  await calculate.click();
  await expect(row(form, 'Private health insurance tax offset, refundable')).toHaveText('$242.88');
  // Overseas forces asks only for the days; a zone also asks about residence.
  await form.locator('input[name=zone][value=overseas_forces]').check();
  await expect(form.locator('#income-tax-zone-days')).toBeVisible();
  await expect(form.locator('#income-tax-zone-allowance')).toBeHidden();
  await form.locator('input[name=zone][value=zone_a]').check();
  await expect(form.locator('#income-tax-zone-allowance')).toBeVisible();
  await form.locator('input[name=zone][value=none]').check();
  await expect(form.locator('#income-tax-zone-days')).toBeHidden();
  await form.locator('input[name=phi-loading][value=yes]').check();
  await calculate.click();
  await expect(form.locator('output')).toContainText('Lifetime health cover loading is outside the rebate');
});

test('the net medical expenses offset works for a 2018-19 return beside the income tax calculator offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#net-medical-expenses form');
  await waitForCalculator(form);
  await context.setOffline(true);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await calculate.click();
  await expect(row(form, 'Net medical expenses tax offset')).toHaveText('$1,524.60');
  // A spouse's income is asked for only when married on 30 June, and counts with your own.
  await expect(form.getByLabel('Your spouse’s adjusted taxable income for rebates (dollars and cents)')).toBeHidden();
  await form.locator('input[name=nme-spouse][value=yes]').check();
  await form.getByLabel('Your adjusted taxable income for rebates (dollars and cents)').fill('100000');
  await form.getByLabel('Your spouse’s adjusted taxable income for rebates (dollars and cents)').fill('80001');
  await calculate.click();
  await expect(row(form, 'Net medical expenses tax offset')).toHaveText('$439.10');
  await expect(row(form, 'Threshold, family')).toHaveText('$180,000');
  await expect(form.locator('.sources-applied')).toBeVisible();
});

test('foreign income converts beside the income tax calculator, and the offset asks only for its limit method’s figures, offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const fx = page.locator('#foreign-income-conversion form');
  await waitForCalculator(fx);
  await context.setOffline(true);
  await fx.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(fx, 'Australian dollars')).toHaveText('$8,843.04');
  // Each kind asks for its own dates.
  await expect(fx.getByLabel('Date derived')).toBeVisible();
  await fx.locator('input[name=fx-kind][value=deduction]').check();
  await expect(fx.getByLabel('Date derived')).toBeHidden();
  await expect(fx.getByLabel('Date it became deductible')).toBeVisible();
  const form = page.locator('#income-tax form');
  await form.locator('details.calc-refinements > summary').click();
  await expect(form.locator('#income-tax-fito-paid')).toBeHidden();
  await form.locator('input[name=fito][value=yes]').check();
  await expect(form.locator('#income-tax-fito-income')).toBeHidden();
  await form.locator('input[name=fito-method][value=worked]').check();
  await expect(form.locator('#income-tax-fito-income')).toBeVisible();
  await expect(form.locator('#income-tax-fito-payable')).toBeHidden();
  await form.locator('#income-tax-fito-paid').fill('5000');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Foreign income tax offset')).toHaveText('$2,970.00');
});

test('a minor’s unearned income is taxed beside the income tax calculator, with each ground’s facts asked only for it, offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/income-tax/');
  const form = page.locator('#minors-income form');
  await waitForCalculator(form);
  await context.setOffline(true);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await calculate.click();
  await expect(row(form, 'Basic income tax')).toHaveText('$385.44');
  await expect(form.locator('input[name=mi-ft-4][value=yes]')).toBeHidden();
  await form.getByLabel('Excepted person').selectOption('full_time_occupation');
  await expect(form.locator('input[name=mi-dependent][value=yes]')).toBeHidden();
  await form.locator('input[name=mi-ft-4][value=yes]').check();
  await calculate.click();
  await expect(row(form, 'Basic income tax')).toHaveText('$385.44');
  await form.locator('input[name=mi-ft-4][value=no]').check();
  await calculate.click();
  await expect(row(form, 'Basic income tax')).toHaveText('$0.00');
  await form.getByLabel('Excepted person').selectOption('none');
  await form.getByLabel('Taxable income (whole dollars)', { exact: true }).fill('30000');
  await form.getByLabel('Employment income (dollars and cents)', { exact: true }).fill('28000');
  await form.getByLabel('Other assessable income (dollars and cents)', { exact: true }).fill('2000');
  await calculate.click();
  await expect(row(form, 'Basic income tax')).toHaveText('$2,468.00');
  await expect(form.locator('.sources-applied')).toBeVisible();
});

test('the sole trader page says whether a non-commercial loss is deferred, asking for an estimate only in a part year, offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/sole-trader/');
  const form = page.locator('#non-commercial-losses form');
  await waitForCalculator(form);
  await context.setOffline(true);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await calculate.click();
  await expect(row(form, 'Deferred')).toHaveText('$1,000.00');
  const estimate = form.locator('#ncl-estimate');
  const otherIncome = form.locator('#ncl-other-income');
  await expect(estimate).toBeHidden();
  await expect(otherIncome).toBeHidden();
  await form.locator('input[name=ncl-part-year][value=yes]').check();
  await form.locator('#ncl-income').fill('8000');
  await estimate.fill('22000');
  await calculate.click();
  await expect(row(form, 'Deductible this year')).toHaveText('$2,000.00');
  await form.locator('input[name=ncl-part-year][value=no]').check();
  await expect(estimate).toBeHidden();
  await form.locator('input[name=ncl-activity][value=primary_production]').check();
  await otherIncome.fill('39999.99');
  await calculate.click();
  await expect(row(form, 'Deferred')).toHaveText('$0.00');
  await expect(form.locator('.sources-applied')).toBeVisible();
});

test('income tests count section 57A benefits at 53% and refuse a person not resident all year offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/income-tests/');
  const form = page.locator('#income-tests form');
  await waitForCalculator(form);
  await context.setOffline(true);
  await form.getByLabel(/^Reportable fringe benefits from employers exempt under section 57A/).fill('4567');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Adjusted fringe benefits total')).toHaveText('$6,980.00');
  await expect(row(form, 'Rebate income')).toHaveText('$73,650.00');
  await form.locator('[name="resident"][value="no"]').check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output')).toHaveText(
    'This calculator works the measures only for a person resident in Australia for the whole year.');
});

test('a 2026-27 fortnightly pay shows PAYG withheld beside the year spread evenly', async ({ page }) => {
  await page.goto('/tools/individual-tax/take-home-pay/');
  const form = page.locator('#take-home-pay form');
  await waitForCalculator(form);
  await form.getByLabel('2026-27').check();
  await form.getByLabel('A fortnight').check();
  await form.getByLabel(/^Salary for each pay period/).fill('3000');
  await form.getByLabel(/^Salary sacrificed to super/).fill('200');
  await form.locator('input[name="study-loan"][value="yes"]').check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'PAYG withheld each fortnight, with the study loan component')).toHaveText('$554.00');
  await expect(row(form, 'Pay after withholding each fortnight')).toHaveText('$2,246.00');
  await expect(row(form, 'Amount owing estimate')).toHaveText('$212.80');
  await expect(form.locator('output .result-row--principal strong')).toHaveText('$58,183.20');
});

test('take-home pay checks a payslip’s tax withheld against the schedules', async ({ page }) => {
  await page.goto('/tools/individual-tax/take-home-pay/');
  const form = page.locator('#take-home-pay form');
  await waitForCalculator(form);
  await form.getByLabel('2021-22').check();
  await form.getByLabel('A fortnight').check();
  await form.getByLabel(/^Salary for each pay period/).fill('3000');
  const payslip = form.locator('#take-home-payslip');
  await payslip.fill('670');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'PAYG withheld each fortnight')).toHaveText('$670.00');
  await expect(row(form, 'Payslip matches the schedules')).toHaveText('$0.00');
  await payslip.fill('700.50');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Payslip withholds more than the schedules by')).toHaveText('$30.50');
  await expect(form.locator('output .result-note')).toContainText('53-week or 27-fortnight year');
  await payslip.fill('600');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Payslip withholds less than the schedules by')).toHaveText('$70.00');
  await page.setViewportSize({ width: 320, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow).toBe(false);
});

test('take-home pay shows only the chosen schedule’s questions and works Schedule 14 beside the year offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/take-home-pay/');
  const form = page.locator('#take-home-pay form');
  await waitForCalculator(form);
  const agreed = form.locator('fieldset[data-show-values="sch14"]');
  await expect(agreed).toBeHidden();
  await context.setOffline(true);
  await form.getByLabel('2026-27').check();
  await form.getByLabel('A fortnight').check();
  await form.locator('details.calc-refinements > summary').click();
  await form.locator('input[name="withholding-schedule"][value="sch14"]').check();
  await expect(agreed).toBeVisible();
  await expect(form.locator('fieldset[data-show-values="sch6"]')).toBeHidden();
  await form.locator('#take-home-ws-payment').fill('1299.30');
  await form.locator('#take-home-ws-offsets').fill('1645');
  await form.locator('#take-home-ws-additional').fill('20');
  await form.locator('input[name="ws-exemption"][value="full"]').check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Schedule 14: amount to withhold')).toHaveText('$43.00');
});

test('take-home pay uses the supplied salary dates for super', async ({ page }) => {
  await page.goto('/tools/individual-tax/take-home-pay/');
  const form = page.locator('#take-home-pay form');
  await waitForCalculator(form);
  await form.getByLabel('2025-26').check();
  await form.getByLabel(/^Salary for each pay period/).fill('260000');
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await calculate.click();
  await expect(form.locator('output')).toContainText('Estimated employer super guarantee');
  await expect(form.locator('output')).toContainText('$30,000.00');
  await form.getByText('Use dated earnings for super', { exact: true }).click();
  const payments = form.getByLabel('Dated payments (optional)', { exact: true });
  await payments.fill('2025-09-30 70000 70000\n2025-10-01 60000 60000\n2026-01-01 70000 70000\n2026-04-01 60000 60000');
  await calculate.click();
  await expect(form.locator('output')).toContainText('Employer super guarantee from dated earnings');
  await expect(form.locator('output')).toContainText('$29,400.00');
  await expect(form.locator('output')).toContainText('tax and PAYG estimates use the salary and sacrifice inputs');
  await payments.fill('2025-09-30 70000 70000');
  await calculate.click();
  await expect(form.locator('output')).toContainText('Dated gross payments must add up to the salary for the year.');
});

test('super projection works one year and refuses salary sacrifice over the cap', async ({ page }) => {
  await page.goto('/tools/individual-tax/super-projection/');
  const form = page.locator('#super-projection form');
  await waitForCalculator(form);
  await form.getByLabel(/^Your age now/).fill('66');
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await calculate.click();
  await expect(row(form, 'Balance at 67 in future dollars')).toHaveText('$60,829.25');
  await expect(form.locator('output .result-row--principal strong')).toHaveText('$58,658.87');
  await expect(form.locator('output')).toContainText('not intended to be relied on');
  await form.getByLabel(/^Salary sacrifice/).fill('25000');
  await calculate.click();
  await expect(form.locator('output')).toContainText('above the $32,500 cap');
});

test('salary packaging works the ATO’s FBT example and the hospital cap', async ({ page }) => {
  await page.goto('/tools/individual-tax/salary-packaging/');
  const form = page.locator('#salary-packaging form');
  await waitForCalculator(form);
  await form.getByLabel(/^Salary for the year/).fill('80000');
  await form.getByLabel(/^Benefits your employer gets no GST credit for/).fill('9000');
  await form.getByLabel(/^Benefits your employer claims a GST credit for/).fill('7700');
  await form.getByLabel(/^Salary packaged meal entertainment/).fill('3300');
  await form.getByLabel('No: Type 2').check();
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await calculate.click();
  await expect(row(form, 'Grossed-up amount liable to FBT')).toHaveText('$4,226.00');
  await expect(row(form, 'FBT on it at 47%')).toHaveText('$1,986.22');
  await form.getByLabel('A public or not-for-profit hospital').check();
  await calculate.click();
  await expect(row(form, 'Cap for a hospital or ambulance service')).toHaveText('$17,000.00');
  await expect(row(form, 'FBT on it at 47%')).toHaveText('$8,096.22');
});

test('novated lease names the exemption condition a plug-in hybrid fails, applies it under a commitment, then refuses it for luxury car tax at another supply', async ({ page }) => {
  await page.goto('/tools/individual-tax/novated-lease/');
  const form = page.locator('#novated-lease form');
  await waitForCalculator(form);
  await form.getByLabel('Plug-in hybrid', { exact: true }).check();
  await form.getByLabel(/^Date the car was first held and used/).fill('2024-07-01');
  await form.getByRole('group', { name: /first retail sale/ }).getByLabel('2024-25').check();
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await calculate.click();
  await expect(row(form, 'Electric car exemption')).toHaveText(/only under a commitment/);
  await expect(form.locator('output .result-row--principal strong')).toHaveText('$1,465.69');
  await form.getByRole('group', { name: /^Plug-in hybrid only/ }).getByLabel('Yes').check();
  await calculate.click();
  await expect(row(form, 'Electric car exemption')).toHaveText('applies');
  await expect(form.locator('output .result-row--principal strong')).toHaveText('$6,047.48');
  await form.getByRole('group', { name: /other supply of the car/ }).getByLabel('Yes').check();
  await calculate.click();
  await expect(form.locator('output')).toContainText('This calculator needs one treatment for the year.');
  await form.getByLabel('After all those benefits').check();
  await calculate.click();
  await expect(row(form, 'Electric car exemption')).toHaveText('applies');
  await form.getByLabel('Before all those benefits').check();
  await calculate.click();
  await expect(row(form, 'Electric car exemption')).toHaveText(/another supply or an importation/);
  await expect(form.locator('output .result-row--principal strong')).toHaveText('$1,465.69');
});

test('novated lease accepts first use on 31 March and refuses first use on 1 April offline', async ({ page, context }) => {
  await page.goto('/tools/individual-tax/novated-lease/');
  const form = page.locator('#novated-lease form');
  await waitForCalculator(form);
  await context.setOffline(true);
  await form.getByRole('group', { name: 'Income year' }).getByLabel('2025-26').check();
  await form.getByLabel(/^Days of private use or availability/).fill('1');
  const date = form.getByLabel(/^Date the car was first held and used/);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await date.fill('2026-03-31');
  await calculate.click();
  await expect(form.locator('output')).toContainText('$32.88');
  await date.fill('2026-04-01');
  await calculate.click();
  await expect(form.locator('output')).toContainText('The car was first held and used after 31 March 2026');
});

test('Method B works a back payment over 2 years by B(i) and B(ii), as the ATO’s example 4 does', async ({ page }) => {
  await page.goto('/tools/individual-tax/bonus-withholding/');
  const form = page.locator('#bonus-withholding form');
  await waitForCalculator(form);
  await form.getByLabel('Monthly').check();
  await form.getByLabel(/^Gross earnings this pay/).fill('7000');
  await form.getByLabel('Method B: B(i) for back pay').check();
  await form.getByLabel(/^Bonus, commission or other additional payment/).fill('8800');
  for (const [label, amount] of [[/^Earlier pays this year it covers/, '2'], [/^Back payment for each/, '800'],
    [/^Earnings each of those pays/, '6200'], [/^Withheld from each of those pays/, '1257'],
    [/^Normal earnings this year to date/, '19400'], [/^Pays this year to date/, '3']]) {
    await form.getByLabel(label).fill(amount);
  }
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Less what was withheld, times 2 pays (B(i) steps 4 and 5)')).toHaveText('$754.00');
  await expect(row(form, 'Withheld from the payment, the lesser (B(ii) step 10)')).toHaveText('$4,104.00');
  await expect(form.locator('output .result-row--principal strong')).toHaveText('$6,492.00');
});

test('Division 293 leaves out the excess over the cap until unused cap carried forward covers it', async ({ page }) => {
  await page.goto('/tools/individual-tax/division-293/');
  const form = page.locator('#division-293 form');
  await waitForCalculator(form);
  await form.getByLabel(/^Taxable income/).fill('210000');
  await form.getByLabel(/^Reportable fringe benefits/).fill('33000');
  await form.getByLabel(/^Concessional contributions/).fill('45000');
  await form.getByLabel(/^Unused concessional cap/).fill('20000');
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await calculate.click();
  await expect(row(form, 'Excess concessional contributions')).toHaveText('$12,500.00');
  await expect(form.locator('output .result-row--principal strong')).toHaveText('$3,825.00');
  await form.getByLabel('Under $500,000').check();
  await calculate.click();
  await expect(row(form, 'Unused cap carried forward that raises it')).toHaveText('$12,500.00');
  await expect(form.locator('output .result-row--principal strong')).toHaveText('$5,700.00');
  await form.getByLabel('A defined benefit interest').check();
  await calculate.click();
  await expect(form.locator('output')).toContainText('Subdivisions 293-D to 293-F');
});

test('a GST-registered sole trader with no job keeps one share of each invoice for tax and GST', async ({ page }) => {
  await page.goto('/tools/individual-tax/sole-trader/');
  const form = page.locator('#sole-trader form');
  await waitForCalculator(form);
  await form.getByLabel(/^Business income for the year/).fill('90000');
  await form.getByLabel(/^Deductible business expenses/).fill('15000');
  await form.getByLabel(/^Wages from a job/).fill('0');
  await form.locator('input[name="gst"][value="yes"]').check();
  await form.getByLabel(/^GST credits for the year/).fill('1200');
  await form.getByLabel(/^One invoice, GST included/).fill('1100');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'Small business income tax offset')).toHaveText('$1,000.00');
  await expect(row(form, 'GST on the business income')).toHaveText('$9,000.00');
  await expect(row(form, 'Share of each invoice, GST included, to set aside')).toHaveText('21.54%');
  await expect(row(form, 'From an invoice of $1,100.00, set aside')).toHaveText('$236.89');
  await expect(form.locator('output .result-row--principal strong')).toHaveText('$21,320.00');
});

test('a 2025-26 fortnightly pay with a loan shows both Schedule 8 components', async ({ page }) => {
  await page.goto('/tools/individual-tax/take-home-pay/');
  const form = page.locator('#take-home-pay form');
  await waitForCalculator(form);
  await form.getByLabel('2025-26').check();
  await form.getByLabel('A fortnight').check();
  await form.getByLabel(/^Salary for each pay period/).fill('3000');
  await form.locator('input[name="study-loan"][value="yes"]').check();
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(row(form, 'PAYG withheld each fortnight, with the study loan component')).toHaveText('$672.00');
  await expect(row(form, 'Refund estimate')).toHaveText('$74.00');
  await expect(form.locator('output .result-note')).toContainText('Pays before 24 September 2025 had $106.00 withheld');
});

for (const [id, name, input, expected] of [
  ['income-tax', 'estimate_income_tax', { incomeYear: '2026-27', residency: 'resident', taxableIncome: 90000,
    reportableFringeBenefits: 27000, daysWithoutHospitalCover: 365, taxWithheld: '21000' }, { refund: '510.00' }],
  ['take-home-pay', 'calculate_take_home_pay', { incomeYear: '2025-26', residency: 'resident', salary: '75000' },
    { takeHomeYear: '60212.00' }],
  ['salary-packaging', 'calculate_salary_packaging', { incomeYear: '2026-27', residency: 'resident', employer: 'charity',
    salary: 80000, typeOneBenefits: '7700', typeTwoBenefits: '9000', mealEntertainment: '3300', mealEntertainmentTypeOne: false },
    { fbt: '1986.22' }],
  ['novated-lease', 'calculate_novated_lease', { incomeYear: '2026-27', residency: 'resident', salary: 100000, car: 'bev',
    firstHeldAndUsed: '2026-04-01', firstSaleYear: '2025-26', costPrice: '60000', daysAvailable: 365, costsWithGst: '15000',
    costsWithoutGst: '1000' }, { statutoryValue: '12000.00' }],
  ['bonus-withholding', 'calculate_bonus_withholding', { payPeriod: 'fortnight', residency: 'resident', method: 'B',
    earnings: '1800', additionalPayment: '2480', earningsToDate: '18000', paysToDate: 10 }, { totalWithheld: '992.00' }],
  ['sole-trader', 'calculate_sole_trader_set_aside', { incomeYear: '2026-27', businessIncome: '22000', businessExpenses: '2000',
    wages: '60000', invoice: '1000' }, { setAsideYear: '5939.00' }],
  ['division-293', 'calculate_division_293_tax', { incomeYear: '2026-27', accumulationOnly: true, taxableIncome: 300000,
    concessionalContributions: '25000' }, { division293Tax: '3750.00' }],
  ['income-tests', 'calculate_income_tests', { taxableIncome: 90000, reportableFringeBenefitsOther: 27000, assessableIncome: 90000 },
    { incomeForSurchargePurposes: '117000.00' }],
  ['super-projection', 'project_super_balance', { age: 66, balance: '50000', salary: 80000 }, { balanceAtRetirement: '60829.25' }],
  ['study-loan', 'calculate_study_loan_repayment', { incomeYear: '2026-27', taxableIncome: 60470, reportableFringeBenefits: 5400,
    totalNetInvestmentLoss: 1330, reportableSuperContributions: 16500, exemptForeignEmploymentIncome: 2680 },
  { compulsoryRepayment: '2527.80' }],
  ['concessional-catch-up', 'calculate_concessional_catch_up', { incomeYear: '2024-25', totalSuperBalance: '450000',
    concessionalContributions: '97500', earlierYears: [
      { year: '2019-20', contributions: '11000' }, { year: '2020-21', contributions: '12000' },
      { year: '2021-22', contributions: '13000' }, { year: '2022-23', contributions: '14000' },
      { year: '2023-24', contributions: '15000' },
    ] }, { availableCap: '97500.00' }],
  ['lump-sum-arrears', 'calculate_lump_sum_arrears', { receiptYear: '2025-26', taxableIncome: 100000,
    australianResidentAllYears: true, accrualYears: [
      { year: '2023-24', arrears: 3000, taxableIncome: 30000 }, { year: '2022-23', arrears: 2500, taxableIncome: 17000 },
      { year: '2021-22', arrears: 1400 }, { year: '2020-21', arrears: 1700 },
      { year: '2019-20', arrears: 1400 }, { year: '2018-19', arrears: 1000 },
    ] }, { offset: '1688.25' }],
  ['fhss', 'calculate_fhss_release', { mode: 'stated', scopeConfirmed: true, determinationDate: '2025-06-20',
    concessional: '8500', nonConcessional: '5000', associatedEarnings: '850', withholdingBasis: 'unable', debtOffset: '0' },
  { maximumReleaseAmount: '14350.00' }],
  ['work-expenses', 'calculate_work_expenses', { method: 'home_office', incomeYear: '2025-26', scopeConfirmed: true,
    hours: '843', runningExpensesIncurred: true }, { amounts: { fixed_rate_return_amount: '590.00' } }],
  ['government-super', 'calculate_government_super_amounts', { incomeYear: '2023-24', scopeConfirmed: true,
    residency: 'full_year_resident', assessableIncome: 35000, taxableIncome: 35000, eligibleIncome: '35000',
    personalContributions: '1040', returnLodged: true, under71: true, nonConcessionalWithinCap: 'yes',
    totalSuperBalanceBelowCap: 'yes' }, { amounts: { co_contribution_paid: '500.00' } }],
  ['lodgment-required', 'check_lodgment_required', { incomeYear: '2025-26', residency: 'whole_year', taxableIncome: '18200.01',
    dividendsAndFrankingCredits: '0' }, { lodgmentRequired: true, dueDate: '2026-10-31' }],
  ['pension-minimum', 'calculate_pension_minimum', { incomeYear: '2026-27', accountBalance: '600000', age: 67, scopeConfirmed: true },
    { minimumPayment: '30000.00' }],
  ['transfer-balance', 'calculate_transfer_balance', { calculation: 'concessional_charge', incomeYear: '2020-21',
    additionalTax: '1000', taxDueDate: '2021-12-01' }, { excessConcessionalContributionsCharge: '44.17' }],
  ['residency-days', 'calculate_residency_days', { incomeYear: '2025-26', usualPlaceOfAbodeOutsideAustralia: false,
    intendsToTakeUpResidence: false, periods: [{ arrival: '2025-07-01', departure: '2025-09-30' },
      { arrival: '2025-11-15', departure: '2026-03-31' }] }, { daysInAustralia: 229, test183Met: true }],
  ['help-indexation', 'calculate_help_indexation', { incomeYear: '2025-26', previousAccumulatedDebt: '30000', scopeConfirmed: true },
    { indexationDate: '2026-06-01' }],
  ['ess-discount', 'calculate_ess_discount', { incomeYear: '2025-26', scopeConfirmed: true, interests: [{ kind: 'share', acquired: '2025-09-01',
    consideration: '0', marketValue: '2500', conditions: { employed: true, ordinarySharesOnly: true, notShareTradingCompany: true,
      minimumHoldingPeriod: true, tenPercentLimit: true, nonDiscriminatory: true, realRiskOfForfeiture: false, salarySacrifice: false,
      broadAvailability: true } }], incomeTest: { taxableIncome: '90000', reportableFringeBenefitsTotal: '0',
    reportableSuperContributions: '0', totalNetInvestmentLoss: '0' } }, { incomeYear: '2025-26' }],
]) {
  test(`${id} registers ${name} where the browser offers modelContext`, async ({ page }) => {
    await page.addInitScript(() => {
      window.registeredTools = [];
      Object.defineProperty(document, 'modelContext', {
        value: { registerTool: async (tool) => { window.registeredTools.push(tool); } },
      });
    });
    await page.goto(`/tools/individual-tax/${id}/`);
    await page.waitForFunction(() => window.registeredTools.length === 1);
    const result = await page.evaluate(async (args) => {
      const [tool] = window.registeredTools;
      return { name: tool.name, readOnly: tool.annotations.readOnlyHint, output: await tool.execute(args) };
    }, input);
    expect(result).toMatchObject({ name, readOnly: true, output: expected });
  });
}

test('work expenses switches method and year, shows only their inputs and refuses an expired log book', async ({ page }) => {
  await page.goto('/tools/individual-tax/work-expenses/');
  const form = page.locator('#work-expenses form');
  const output = form.locator('output');
  const row = (label) => output.locator('.result-row').filter({ hasText: label }).locator('strong');
  await waitForCalculator(form);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  // Unconfirmed figures are refused, and the select takes focus.
  await calculate.click();
  await expect(form.locator('#work-expenses-scope')).toBeFocused();
  await form.locator('#work-expenses-scope').selectOption('yes');
  // 2021-22 shows the dedicated home office question; the 52c rate, the shortcut and actual cost all appear.
  await form.locator('input[name=year][value="2021-22"]').check();
  await expect(form.locator('input[name=dedicated][value=yes]')).toBeVisible();
  await form.locator('#work-expenses-hours').fill('1000');
  await form.locator('#work-expenses-phone').fill('120');
  await calculate.click();
  await expect(row('Fixed rate method')).toHaveText('$640.00');
  await expect(row('Higher method, cents disregarded')).toHaveText('$800.00');
  // Johan's 2,514 km at 88c in 2025-26.
  await form.locator('input[name=year][value="2025-26"]').check();
  await form.locator('input[name=method][value=car_cents_per_kilometre]').check();
  await expect(form.locator('#work-expenses-hours')).toBeHidden();
  await expect(form.locator('#work-expenses-total-kilometres')).toBeHidden();
  await calculate.click();
  await expect(row('Deduction, cents disregarded')).toHaveText('$2,212.00');
  // A log book from 2020-21 does not serve 2025-26 (s 28-115(2)).
  await form.locator('input[name=method][value=car_log_book]').check();
  await form.locator('#work-expenses-log-book-year').fill('2020-21');
  await calculate.click();
  await expect(output).toContainText('serves that year and the next 4 only');
  // Self-education in 2021-22 asks whether the course is prescribed and takes category E.
  await form.locator('input[name=method][value=self_education]').check();
  await form.locator('input[name=year][value="2021-22"]').check();
  await expect(form.locator('#work-expenses-category-e')).toBeVisible();
  await calculate.click();
  await expect(row('Deduction, cents disregarded')).toHaveText('$40.00');
});

test('transfer balance shows the account’s tables, and the charge and the release on request', async ({ page }) => {
  await page.goto('/tools/individual-tax/transfer-balance/');
  const form = page.locator('#transfer-balance form');
  const output = form.locator('output');
  await waitForCalculator(form);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await calculate.click();
  await expect(output.locator('.result-row--principal strong')).toHaveText('$26.80');
  const periods = form.locator('table[data-results="tba-periods"]');
  await expect(periods).toBeVisible();
  await expect(periods.locator('tbody tr').first().locator('td').last()).toHaveText('$26.80');
  await expect(form.locator('table[data-results="tba-ledger"] tbody tr').nth(1).locator('td').last()).toHaveText('−$30,000.00');
  // A 4th event: $20,000 commuted on 1 November 2019 leaves no excess at the last day.
  await form.locator('#transfer-balance-event-4-date').fill('2019-11-01');
  await form.locator('#transfer-balance-event-4-kind').selectOption('commutation');
  await form.locator('#transfer-balance-event-4-amount').fill('20000');
  await calculate.click();
  await expect(output.locator('.result-row').filter({ has: page.getByText('Excess transfer balance', { exact: true }) }).locator('strong')).toHaveText('$0.00');
  await form.locator('[name="calc"][value="charge"]').check();
  await expect(form.locator('#transfer-balance-event-1-date')).toBeHidden();
  await calculate.click();
  await expect(output.locator('.result-row--principal strong')).toHaveText('$44.17');
  await form.locator('[name="calc"][value="release"]').check();
  await calculate.click();
  await expect(output.locator('.result-row--principal strong')).toHaveText('$112,463.55');
  await form.locator('#transfer-balance-release-year').selectOption('2020-21');
  await form.locator('#transfer-balance-determination-date').fill('2020-06-30');
  await calculate.click();
  await expect(output).toContainText('on or after 1 July of the contributions year');
});

test('pension minimum pro-rates a first year from the start day and refuses a day outside the year', async ({ page }) => {
  await page.goto('/tools/individual-tax/pension-minimum/');
  const form = page.locator('#pension-minimum form');
  const output = form.locator('output');
  await waitForCalculator(form);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  await form.locator('[name="year"][value="2024-25"]').check();
  await form.locator('#pension-minimum-balance').fill('250000');
  await form.locator('#pension-minimum-age').fill('66');
  await form.locator('#pension-minimum-started').fill('2025-01-01');
  await calculate.click();
  await expect(output.locator('.result-row--principal strong')).toHaveText('$6,200.00');
  await expect(output).toContainText('181 of 365');
  await form.locator('#pension-minimum-started').fill('2025-07-01');
  await calculate.click();
  await expect(output).toHaveText('Enter a start day from 1 July 2024 to 30 June 2025, or leave it blank.');
});

test('government super shows the spouse inputs on request and refuses a temporary visa and an unknown balance', async ({ page }) => {
  await page.goto('/tools/individual-tax/government-super/');
  const form = page.locator('#government-super form');
  const output = form.locator('output');
  const row = (label) => output.locator('.result-row').filter({ has: page.getByText(label, { exact: true }) }).locator('strong');
  await waitForCalculator(form);
  const calculate = form.getByRole('button', { name: 'Calculate', exact: true });
  // Unconfirmed answers are refused, and the select takes focus.
  await calculate.click();
  await expect(form.locator('#government-super-scope')).toBeFocused();
  await form.locator('#government-super-scope').selectOption('yes');
  // The taper: $50,000 in 2025-26 and $1,000 of personal contributions give $416.28, paid as $416.30.
  await form.locator('input[name=year][value="2025-26"]').check();
  for (const id of ['assessable', 'taxable', 'eligible']) await form.locator(`#government-super-${id}`).fill('50000');
  await form.locator('#government-super-personal').fill('1000');
  await calculate.click();
  await expect(row('Super co-contribution')).toHaveText('$416.28');
  await expect(row('Co-contribution paid, up to 5 cents')).toHaveText('$416.30');
  // The spouse's inputs appear only on request: $39,999 of spouse income leaves 18% of $1.
  await expect(form.locator('#government-super-spouse-assessable')).toBeHidden();
  await form.locator('input[name=spouse][value=yes]').check();
  await form.locator('#government-super-spouse-assessable').fill('39999');
  await calculate.click();
  await expect(row('Spouse contribution tax offset')).toHaveText('$0.18');
  // A balance answer of not known that decides the co-contribution is refused.
  await form.locator('input[name=balance][value=unknown]').check();
  await calculate.click();
  await expect(output).toContainText('was not given');
  await form.locator('input[name=balance][value=yes]').check();
  await form.locator('input[name=visa][value=yes]').check();
  await calculate.click();
  await expect(output).toContainText('New Zealand citizens');
});

test('the income tax embed route computes the same tax, stays unindexed, omits site nav and links to the full calculator', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/individual-tax/income-tax/embed/');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
  await expect(page.locator('.site-header')).toHaveCount(0);
  await expect(page.locator('nav[aria-label="Primary"]')).toHaveCount(0);
  await expect(page.locator('.article-crumb')).toHaveCount(0);
  await expect(page.locator('section.business-calculator')).toHaveCount(1);

  const form = page.locator('#income-tax form');
  const output = form.locator('output');
  await waitForCalculator(form);
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(output.locator('.result-row--principal strong')).toHaveText('$510.00');

  await form.locator('#income-tax-income').fill('120000');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(output.locator('.result-row--principal strong')).not.toHaveText('$510.00');

  const footer = page.locator('footer.site-footer');
  await expect(footer).toContainText('Ryan Duguid is not a registered tax or BAS agent.');
  const canonicalLink = footer.locator('a[href="https://duguid.com.au/tools/individual-tax/income-tax/"]');
  const sources = page.locator('#income-tax a[href^="https://"]:not([href^="https://duguid.com.au/"])');
  expect(await sources.count()).toBeGreaterThan(0);
  await expect(sources.and(page.locator(':not([target="_blank"][rel~="noopener"][rel~="noreferrer"])'))).toHaveCount(0);
  const related = page.locator('#income-tax a[href^="https://duguid.com.au/"]');
  await expect(related).toHaveCount(3);
  await expect(related.and(page.locator(':not([target="_top"][rel~="noopener"])'))).toHaveCount(0);
  await expect(canonicalLink).toHaveAttribute('target', '_top');
  await expect(canonicalLink).toHaveAttribute('rel', /\bnoopener\b/);

  // Frame parity: load inside an iframe element on a framing host page without frame-src 'none'.
  await page.route('**/embed-host.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html><body><iframe title="Income tax embed" src="/tools/individual-tax/income-tax/embed/"></iframe></body></html>',
  }));
  await page.goto('/embed-host.html');
  const frame = page.frameLocator('iframe[title="Income tax embed"]');
  await expect(frame.locator('#income-tax input').first()).toBeEnabled();
  await frame.locator('#income-tax form').getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(frame.locator('#income-tax output .result-row--principal strong')).toHaveText('$510.00');
  health.assertHealthy();
});

test('the income tax calculator page publishes a copyable https-only iframe embed snippet with zero axe violations', async ({ page }) => {
  await page.addInitScript(() => {
    window.__copiedEmbedTexts = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.__copiedEmbedTexts.push(text);
        },
      },
    });
  });
  const health = observePageHealth(page);
  await page.goto('/tools/individual-tax/income-tax/');
  await waitForCalculator(page.locator('#income-tax form'));

  const section = page.locator('section[aria-labelledby="embed-calculator"]');
  await expect(section).toBeVisible();
  await expect(section.locator('#embed-calculator')).toHaveText('Embed this calculator');
  await expect(section).toContainText('https:');
  await expect(section).toContainText('frame-ancestors https:');

  const pre = section.locator('pre.copyable');
  await expect(pre).toBeVisible();
  const snippet = await pre.locator('code').textContent();
  expect(snippet).toContain('<iframe');
  expect(snippet).toContain('src="https://duguid.com.au/tools/individual-tax/income-tax/embed/"');
  expect(snippet).toContain('title="Income tax calculator"');
  expect(snippet).toContain('width="100%"');
  expect(snippet).toContain('height="920"');
  expect(snippet).toContain('loading="lazy"');
  expect(snippet).toContain('</iframe>');

  const copyButton = section.locator('.copy-wrap button.copy-button');
  await expect(copyButton).toBeVisible();
  await expect(copyButton).toHaveText('Copy');
  await expect(copyButton).toHaveAttribute('aria-label', 'Copy: income tax calculator iframe embed snippet');
  await copyButton.click();
  await expect(section.locator('.copy-wrap .copy-status')).toHaveText('Copied to clipboard.');
  const copied = await page.evaluate(() => window.__copiedEmbedTexts);
  expect(copied).toEqual([snippet.trim()]);

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
  health.assertHealthy();
});
