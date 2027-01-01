// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from '@playwright/test';

import { waitForCalculator } from './calculator-ready.mjs';
import { recordCopies } from './clipboard.mjs';

const open = async (page, path, kind) => {
  await page.goto(path);
  const form = page.locator(`form[data-calculator="${kind}"]`);
  await waitForCalculator(form);
  return form;
};

// Copies the text from a text area, then pastes it with the keyboard over whatever the field holds.
const paste = async (control, text) => {
  const page = control.page();
  await page.evaluate((data) => {
    const source = document.createElement('textarea');
    source.id = 'paste-source';
    source.value = data;
    document.body.prepend(source);
    source.select();
  }, text);
  await page.keyboard.press('ControlOrMeta+c');
  await page.evaluate(() => document.getElementById('paste-source').remove());
  await control.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+v');
};

test('a pasted negative stays negative, and text that is not a figure is refused', async ({ page }) => {
  const form = await open(page, '/tools/business-calculators/variance/', 'variance');
  const actual = form.locator('[name="actual"]');
  for (const [text, value] of [['(500)', '-500'], ['250.75', '250.75'], ['\u2212500', '-500'], ['($1,250.50)', '-1250.50'], ['$1,250.50', '1250.50'], ['\u2212$1,250.50', '-1250.50']]) {
    await paste(actual, text);
    await expect(actual, text).toHaveValue(value);
  }
  await paste(actual, '1,250.50 CR');
  await expect(actual).toHaveValue('-1250.50');
  await expect(actual).toHaveAttribute('aria-invalid', 'true');
  await expect(form.locator('.field-error')).toHaveText('Not pasted, so this is still -1250.50. Enter a number using digits only.');
  await paste(actual, '1.7.2026');
  await expect(actual).toHaveValue('-1250.50');
  // The result uses the figure still in the field, so the error goes.
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output .result-rows').first()).toBeVisible();
  await expect(form.locator('.field-error')).toHaveCount(0);
  await paste(actual, 'abc');
  await actual.fill('90');
  await expect(form.locator('.field-error')).toHaveCount(0);
});

test('a text field still takes a pasted fraction', async ({ page }) => {
  const form = await open(page, '/tools/business-calculators/lease/', 'lease');
  const life = form.locator('[name="effective-life"]');
  await paste(life, '6 2/3');
  await expect(life).toHaveValue('6 2/3');
  // Dropping either unit would change the figure.
  await paste(life, '96 months');
  await expect(life).toHaveValue('96 months');
  const treaty = await open(page, '/tools/business-calculators/non-resident-withholding/', 'non-resident-withholding').then((other) => other.locator('[name="treaty"]'));
  await paste(treaty, '0.5%');
  await expect(treaty).toHaveValue('0.5%');
  await expect(form.locator('.field-error')).toHaveCount(0);
});

test('the Coal LSL form refuses a pasted fraction', async ({ page }) => {
  await page.goto('/tools/coal-lsl-levy/');
  const base = page.locator('#baseRate');
  await expect(base).toBeEnabled();
  await paste(base, '1/2');
  await expect(page.locator('#baseRate-error')).toHaveText('Not pasted. Enter a number using digits only.');
});

test('the depreciation form reads a pasted amount', async ({ page }) => {
  await page.goto('/tools/depreciation-rates/');
  const cost = page.locator('#dep-cost');
  await expect(cost).toBeEnabled();
  await paste(cost, '$12,000');
  await expect(cost).toHaveValue('12000');
});

test('a figure typed as .5 calculates and is shared as 0.5', async ({ page }) => {
  const copiedText = await recordCopies(page);
  const form = await open(page, '/tools/business-calculators/loan/', 'loan');
  await form.locator('[name="rate"]').fill('.5');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(form.locator('output')).toContainText('0.5%');
  await form.getByRole('button', { name: 'Copy share link', exact: true }).click();
  await expect(form.locator('.calc-utility-status')).toContainText('Share link copied');
  expect(await copiedText()).toContain('f.rate=0.5');
});

test('the depreciation form reads .5 as a cost and as an effective life', async ({ page }) => {
  await page.goto('/tools/depreciation-rates/');
  await page.getByLabel('Effective life (years)').fill('.5');
  await page.getByLabel('Cost (AUD)').fill('.5');
  await page.getByLabel('First used or installed ready for use').fill('2025-07-01');
  await page.getByRole('button', { name: 'Work out the deduction' }).click();
  await expect(page.locator('#deduction-output .result-row').first()).toHaveText('Decline in value for 2025-26$0.50');
  await expect(page.locator('#deduction-output')).toContainText('200% ÷ 0.5 years');
});

for (const [path, kind] of [
  ['/tools/individual-tax/scholarship-exemption/', 'scholarship-exemption'],
  ['/tools/business-calculators/endorsement-review/', 'endorsement-review'],
  ['/tools/business-calculators/trust-loss-tests/', 'trust-loss-tests'],
]) {
  test(`${kind} gives no answer from a cleared form`, async ({ page }) => {
    const form = await open(page, path, kind);
    const output = form.locator('output');
    const submit = form.locator('button[type="submit"]');
    await form.getByRole('button', { name: 'Clear all inputs' }).click();
    await submit.click();
    await expect(output).toHaveText('Enter the inputs and calculate.');
    await expect(form.locator('.field-error').first()).toHaveText('Choose an option.');
    await form.getByRole('button', { name: 'Reload the example' }).click();
    await expect(form.locator('.field-error')).toHaveCount(0);
    await submit.click();
    await expect(output.locator('.result-rows').first()).toBeVisible();
  });
}

test('a cleared Payday Super form gives the due date from the payday and the earnings alone', async ({ page }) => {
  const form = await open(page, '/tools/business-calculators/sgc-payday/', 'sgc-payday');
  const field = (name) => form.locator(`[name="${name}"]`);
  const calculate = () => form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await form.getByRole('button', { name: 'Clear all inputs' }).click();
  await expect(field('assessment')).toHaveValue('');
  await expect(field('assumed-rate')).not.toHaveValue('');
  await expect(field('next-payday')).toBeHidden();
  await expect(field('determination')).toBeHidden();
  await field('payday').fill('2027-01-14');
  await field('earnings').fill('2000');
  await calculate();
  await expect(form.locator('output .result-row--principal')).toHaveText('Fund must receive it by (7 business days after payday): Monday 25 January 2027.');
  await expect(form.locator('.field-error')).toHaveCount(0);
  // Each date shows, and is asked for, only with the timing that uses it.
  await form.getByLabel('Out of cycle, ATO determination').check();
  await expect(field('next-payday')).toBeVisible();
  await expect(field('determination')).toBeVisible();
  await calculate();
  await expect(form.locator('.field-error')).toHaveCount(2);
  await form.getByLabel('Out of cycle', { exact: true }).check();
  await expect(field('determination')).toBeHidden();
});

test('a refused field loses its error once another field settles it', async ({ page }) => {
  const form = await open(page, '/tools/business-calculators/fbt-car/', 'fbt-car');
  const cost = form.locator('[name="cost"]');
  const submit = form.locator('button[type="submit"]');
  await cost.fill('0');
  await submit.click();
  await expect(cost).toHaveAttribute('aria-invalid', 'true');
  await form.locator('[name="method"][value="statutory"]').check();
  await submit.click();
  await expect(form.locator('output .result-rows').first()).toBeVisible();
  await expect(cost).not.toHaveAttribute('aria-invalid');
  await expect(form.locator('.field-error')).toHaveCount(0);
});

test('fields in a table keep a whole date, amount or choice in view without overlapping', async ({ page }) => {
  for (const kind of ['franking-account', 'psi-determination', 'pcg-2021-4-allocation', 'cgt']) {
    const form = await open(page, `/tools/business-calculators/${kind}/`, kind);
    const faults = await form.evaluate((element) => {
      for (const section of element.querySelectorAll('details')) section.open = true;
      const found = [];
      let checked = 0;
      for (const row of element.querySelectorAll('.table-scroll tr')) {
        const boxes = [...row.querySelectorAll('td > .field > :is(select, input:not([type="checkbox"], [type="radio"]))')]
          .map((control) => [control.name, control.getBoundingClientRect()]).filter(([, box]) => box.width > 0);
        checked += boxes.length;
        boxes.forEach(([name, box], index) => {
          if (box.width < 150) found.push(`${name} is ${Math.round(box.width)}px wide`);
          const control = element.elements.namedItem(name);
          if (control instanceof HTMLSelectElement) {
            const whole = control.cloneNode(true);
            whole.style.cssText = 'position: absolute; width: max-content';
            control.after(whole);
            if (whole.getBoundingClientRect().width > box.width + 1) found.push(`${name} cuts off a choice`);
            whole.remove();
          }
          if (boxes[index + 1]?.[1].left < box.right) found.push(`${name} overlaps ${boxes[index + 1][0]}`);
        });
      }
      return checked ? found : ['no table fields found'];
    });
    expect(faults, kind).toEqual([]);
  }
});

test('the payroll grouping sections scroll inside their own region', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const form = await open(page, '/tools/business-calculators/payroll-tax-group/', 'payroll-tax-group');
  await form.getByRole('button', { name: 'Calculate', exact: true }).click();
  await form.locator('.sources-applied > details').evaluate((element) => { element.open = true; });
  await expect(page.getByRole('region', { name: 'Grouping sections in each Act' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the common questions heading stands clear of the first question', async ({ page }) => {
  await page.goto('/tools/business-calculators/gst/');
  const gap = await page.locator('#common-questions').evaluate((heading) =>
    heading.nextElementSibling.querySelector('h3').getBoundingClientRect().top - heading.getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(12);
});
