// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

import { COAL_LSL_PROOF } from '../../scripts/coal-lsl-proof-fixture.mjs';
import { waitForCalculator } from './calculator-ready.mjs';
import { observePageHealth } from './health.mjs';
import { gotoForVisualSnapshot, waitForPendingFonts, waitForVisualFonts } from './visual.mjs';
import { firstScreen, projectKind } from './project-kind.mjs';

async function calculateFormulaB(page, { visualSnapshot = false } = {}) {
  if (visualSnapshot) {
    await gotoForVisualSnapshot(page, '/tools/coal-lsl-levy/');
  } else {
    await page.goto('/tools/coal-lsl-levy/');
    await waitForVisualFonts(page);
  }
  const baseRateBranch = page.getByRole('radio', {
    name: 'A base rate of pay (section 3B(1))',
    exact: true,
  });
  await baseRateBranch.check();
  await expect(baseRateBranch).toBeChecked();
  await page
    .getByRole('spinbutton', { name: 'Base rate of pay', exact: true })
    .fill(COAL_LSL_PROOF.inputs.baseRate);
  await page.getByLabel('Overtime and penalty rates')
    .fill(COAL_LSL_PROOF.inputs.overtimeAndPenalties);
  await page.getByLabel('Allowances, excluding expense reimbursements')
    .fill(COAL_LSL_PROOF.inputs.allowances);
  await page.getByLabel('Salary sacrificed amount')
    .fill(COAL_LSL_PROOF.inputs.salarySacrifice);
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
}

async function unresolvedVisibleMoneyHelp(page) {
  return page.locator('#calc-form input[type="number"]:visible').evaluateAll((inputs) =>
    inputs.flatMap((input) => {
      const tokens = (input.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter(Boolean);
      const unresolved = tokens.filter((token) => !document.getElementById(token));
      return tokens.length < 2 || unresolved.length
        ? [{ id: input.id, tokens, unresolved }]
        : [];
    })
  );
}

// A calculator form's method is dialog, which outside a dialog never submits, so no press
// may start a navigation or send the typed figure. A submission would ask for the next
// page at once; 2 seconds without one is the pass.
async function expectNativeSubmissionBlocked(page, submit) {
  const requests = [];
  page.on('request', (request) => requests.push(request.url() + (request.postData() || '')));
  const url = page.url();
  const navigation = page.waitForEvent('request', {
    predicate: (request) => request.isNavigationRequest(),
    timeout: 2_000,
  }).then(() => 'submitted', (error) => {
    if (error.name !== 'TimeoutError') throw error;
    return 'none';
  });
  await submit();
  expect(await navigation).toBe('none');
  expect(page.url()).toBe(url);
  expect(requests.filter((request) => request.includes(FIGURE))).toEqual([]);
}

const FIGURE = '1234567.89';
const PRIVACY_PAGES = [
  {
    path: '/tools/coal-lsl-levy/',
    module: 'levy-page',
    dependency: 'levy-form',
    button: 'Calculate',
    figure: '#sacrificed',
    fill: (page) => page.locator('#reportingMonth').fill('2026-09'),
  },
  {
    path: '/tools/business-calculators/gst/',
    module: 'accounting-pages',
    initiallyDisabled: true,
    button: 'Calculate',
    figure: '#gst-amount',
    fill: () => undefined,
  },
  {
    path: '/tools/depreciation-rates/',
    module: 'depreciation-rates-page',
    initiallyDisabled: true,
    button: 'Work out the deduction',
    figure: '#dep-cost',
    fill: async (page) => {
      await page.locator('#dep-life').fill('5');
      await page.locator('#dep-start').fill('2026-07-01');
      await page.locator('#dep-year').fill('2027');
    },
  },
];

for (const calculator of PRIVACY_PAGES) {
  const failures = ['scripts disabled', 'module failed', 'module held'];
  if (calculator.dependency) failures.push('dependency failed');
  for (const failure of failures) {
    test.describe(`calculator privacy on ${calculator.path} with ${failure}`, () => {
      test.use({ javaScriptEnabled: failure !== 'scripts disabled' });
      test('sends no figure', async ({ page }) => {
        const module = failure === 'dependency failed' ? calculator.dependency : calculator.module;
        if (failure === 'module held') await page.route(`**/assets/${module}.mjs*`, () => {});
        else if (failure !== 'scripts disabled') {
          await page.route(`**/assets/${module}.mjs*`, (route) => route.abort());
        }
        // A held module keeps DOMContentLoaded waiting, so the test starts once the page arrives.
        const open = () => page.goto(calculator.path, { waitUntil: 'commit' });
        await open();
        const figure = page.locator(calculator.figure);
        await figure.waitFor();
        if (calculator.initiallyDisabled) {
          // The controls stay disabled until the script is ready. Enable them as a script that
          // stopped halfway would, so the form's method alone must stop the submission.
          await expect(figure).toBeDisabled();
          await page.route(`**${calculator.path}`, async (route) => {
            const response = await route.fetch();
            const body = (await response.text()).replaceAll(/<fieldset disabled(?=[ >])/g, '<fieldset');
            await route.fulfill({ response, body });
          });
          await open();
        }
        await calculator.fill(page);
        await figure.fill(FIGURE);
        await expectNativeSubmissionBlocked(page, () =>
          page.getByRole('button', { name: calculator.button, exact: true }).click({ noWaitAfter: true }));
        await expectNativeSubmissionBlocked(page, () => figure.press('Enter', { noWaitAfter: true }));
      });
    });
  }
}

test('a calculator whose script cannot load says so, and Retry recovers it', async ({ page }) => {
  const start = '**/assets/calculator-state.mjs*';
  await page.route(start, (route) => route.abort());
  await page.goto('/tools/business-calculators/gst/');
  const calculate = page.getByRole('button', { name: 'Calculate', exact: true });
  await expect(page.getByText('Calculators could not load.')).toBeVisible();
  await expect(calculate).toBeDisabled();
  await page.unroute(start);
  await page.getByRole('button', { name: 'Retry loading calculators' }).click();
  await expect(calculate).toBeEnabled();
});

test.describe('calculator privacy check', () => {
  test.use({ javaScriptEnabled: false });
  test('sees the figure leave when a form has no dialog method', async ({ page }) => {
    await page.route('**/tools/business-calculators/gst/', async (route) => {
      const response = await route.fetch();
      const body = (await response.text())
        .replaceAll(/<fieldset disabled(?=[ >])/g, '<fieldset')
        .replaceAll('<form method="dialog" ', '<form ');
      await route.fulfill({ response, body });
    });
    await page.goto('/tools/business-calculators/gst/');
    const submitted = page.waitForEvent('request', { predicate: (request) => request.isNavigationRequest() });
    await page.locator('#gst-amount').fill(FIGURE);
    await page.locator('#gst-amount').press('Enter', { noWaitAfter: true });
    expect((await submitted).url()).toContain(`amount=${FIGURE}`);
  });
});

test('calculator privacy: Enter still calculates once the script is ready', async ({ page }) => {
  await page.goto('/tools/business-calculators/gst/');
  const form = page.locator('#gst form');
  await waitForCalculator(form);
  await form.locator('#gst-amount').fill('220');
  await form.locator('#gst-amount').press('Enter');
  await expect(form.locator('output')).toContainText('$20.00');
  expect(new URL(page.url()).search).toBe('');
});

test('calculator privacy blocks direct native submission after normal keyboard calculation', async ({ page }) => {
  await page.goto('/tools/coal-lsl-levy/');
  await page.locator('#reportingMonth').fill('2026-09');
  await page.locator('#baseRate').fill('10000');
  await page.locator('#sacrificed').fill('0');
  await page.locator('#baseRate').press('Enter');
  await expect(page.locator('[data-result-kind="levy"] strong')).toHaveText('$270.00');
  await page.locator('#sacrificed').fill(FIGURE);
  await expectNativeSubmissionBlocked(page, () =>
    page.locator('#calc-form').evaluate((form) => {
      try {
        HTMLFormElement.prototype.submit.call(form);
      } catch (error) {
        // The standard makes this submission do nothing. Firefox refuses it with this exception.
        if (error.name !== 'NS_ERROR_FAILURE') throw error;
      }
    }));
});

test('a negative amount gets the page wording, not the browser validation text', async ({ page }) => {
  await page.goto('/tools/coal-lsl-levy/');
  const field = page.getByRole('spinbutton', { name: 'Base rate of pay', exact: true });
  await field.fill('-5');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page.locator('#calc-form .field-error')).toHaveText('Enter $0.00 or more.');
  await expect(field).toHaveAttribute('aria-describedby', /baseRate-error/);
  await expect(field).toBeFocused();
});

test('every calculator branch and added bonus rejects oversized amounts and recovers', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  for (const branch of ['baseRate', 'annual', 'casual']) {
    await page.locator(`input[name="branch"][value="${branch}"]`).check();
    if (branch === 'casual') await page.locator('#reportingMonth').fill('2026-09');
    for (const field of await page.locator('#calc-form input[type="number"]').all()) {
      await field.fill('1e308');
      await page.getByRole('button', { name: 'Calculate', exact: true }).click();
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toBeFocused();
      await field.fill('0');
      await expect(field).not.toHaveAttribute('aria-invalid', 'true');
    }
  }
  await page.getByRole('button', { name: 'Add a bonus', exact: true }).click();
  const bonus = page.locator('.bonus-amount');
  await bonus.fill('1e308');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(bonus).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Load the fictional example', exact: true }).click();
  await expect(page.locator('[data-result-kind="levy"] strong')).toHaveText(COAL_LSL_PROOF.expected.levy);
  health.assertHealthy();
});

test('oversized calculations and employee totals recover without changing saved rows', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await page.locator('#baseRate').fill('500000000000');
  await page.locator('#sacrificed').fill('500000000000');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page.locator('#result-actions')).toBeHidden();
  await expect(page.locator('#result')).toBeEmpty();
  await expect(page.locator('#result-notice')).toContainText('The total is too large');
  await page.locator('#sacrificed').fill('0');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await page.locator('#add-employee').click();
  await expect(page.locator('#employee-rows tr')).toHaveCount(1);
  await page.locator('#add-employee').click();
  await expect(page.locator('#table-status')).toContainText('No row was added.');
  await expect(page.locator('#employee-rows tr')).toHaveCount(1);
  await expect(page.locator('#employee-total-levy')).toHaveText('$13,500,000,000.00');
  await page.getByRole('button', { name: 'Remove Reference 1', exact: true }).click();
  await page.locator('#add-employee').click();
  await expect(page.locator('#table-status')).toContainText('Reference 1 added');
  health.assertHealthy();
});

// The wide layout's sticky result can sit above the viewport once a reader
// scrolls down to Calculate, so the result heading must come back into view.
test('Calculate focuses the result heading and brings it into view on wide layouts', async ({ page }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'desktop', 'wide viewports run once');
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/tools/coal-lsl-levy/');
    await page.getByRole('button', { name: 'Load the fictional example', exact: true }).click();
    await page.getByRole('button', { name: 'Calculate', exact: true }).click();
    const title = page.locator('#result-title');
    await expect(title, `${viewport.width}px`).toBeFocused();
    await expect(title, `${viewport.width}px`).toBeInViewport();
  }
});

// At 1280 by 720 a Formula B result with bonuses ended 39px below the window
// whilst it stuck, so the explanation stayed out of sight until the form
// scrolled away (10 November 2026). It now scrolls inside itself.
test('the sticky result stays within a 1280 by 720 window and scrolls by keyboard', async ({ page }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'desktop', 'the result sticks on wide layouts only');
  await page.setViewportSize({ width: 1280, height: 720 });
  await calculateFormulaB(page);
  for (const amount of ['100', '200', '300']) {
    await page.locator('#add-bonus').click();
    await page.locator('.bonus-row input[type="number"]').last().fill(amount);
  }
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page.locator('[data-result-kind="formula-b"]')).toBeVisible();

  const result = page.locator('.calculator-result');
  const stuck = [];
  for (const top of [400, 800, 1200]) {
    await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), top);
    const box = await result.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { top: Math.round(rect.top), bottom: rect.bottom, sticky: parseFloat(getComputedStyle(element).top) };
    });
    if (box.top === box.sticky) stuck.push(box.bottom);
  }
  expect(stuck.length, 'the result sticks below the header').toBeGreaterThan(0);
  for (const bottom of stuck) expect(bottom).toBeLessThanOrEqual(720);

  // The result is taller than its box here, so a keyboard user must reach it,
  // by Tab from Calculate, and End must scroll it.
  expect(await result.evaluate((element) => element.scrollHeight > element.clientHeight), 'the result overflows its box')
    .toBe(true);
  await page.getByRole('button', { name: 'Calculate', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(result).toBeFocused();
  const before = await result.evaluate((element) => element.scrollTop);
  await page.keyboard.press('End');
  await expect.poll(() => result.evaluate((element) => element.scrollTop)).toBeGreaterThan(before);
});

test('blank monetary inputs produce an explained zero result', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();

  const result = page.locator('#result');
  await expect(result.locator('[data-result-kind="eligible-wages"]'))
    .toContainText('$0.00');
  await expect(result.locator('[data-result-kind="levy"]')).toContainText('$0.00');
  await expect(result.locator('.result-blank-policy')).toHaveText(
    'All monetary amounts were blank, so the calculator treated each as $0.00.',
  );
  await expect(page.locator('#money-blank-help')).toHaveText(
    'Leave a monetary amount blank to treat it as $0.00.',
  );
  health.assertHealthy();
});

test('casual pay the selected branch cannot use is named, not silently dropped', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await page.getByRole('radio', {
    name: 'As a casual (section 3B(3))',
    exact: true,
  }).check();
  // Both loading checkboxes keep their unchecked default, which selects
  // s 3B(3)(b). That branch reads neither field filled in below.
  await page.getByLabel('Reporting month', { exact: true }).fill('2026-08');
  await page.getByRole('spinbutton', { name: 'Base rate pay', exact: true }).fill('1800');
  await page.getByRole('spinbutton', { name: 'Casual loading', exact: true }).fill('450');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();

  const result = page.locator('#result');
  await expect(result.locator('[data-result-kind="eligible-wages"]')).toContainText('$0.00');
  await expect(result.locator('[data-result-kind="levy"]')).toContainText('$0.00');
  await expect(result.locator('.result-blank-policy')).toHaveText(
    'Not counted on the section 3B(3)(b) branch: Base rate pay, Casual loading. '
    + 'The reporting month and the two casual loading answers select which pay fields apply.',
  );
  health.assertHealthy();
});

test('a casual salary sacrifice does not make a counted figure read as dropped', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await page.getByRole('radio', { name: 'As a casual (section 3B(3))', exact: true }).check();
  // Both boxes ticked selects s 3B(3)(a), which reads base rate pay and the
  // loading. The sacrifice field sits outside the branch fields and applies to
  // the base rate of pay, so every figure below reaches the total and the page
  // must name nothing as not counted.
  await page.getByRole('checkbox', {
    name: 'An industrial instrument specifies a casual loading',
    exact: true,
  }).check();
  await page.getByRole('checkbox', {
    name: 'That loading can be quantified separately from the ordinary rate',
    exact: true,
  }).check();
  await page.getByLabel('Reporting month', { exact: true }).fill('2026-08');
  await page.getByRole('spinbutton', { name: 'Base rate pay', exact: true }).fill('1800');
  await page.getByRole('spinbutton', { name: 'Casual loading', exact: true }).fill('450');
  await page.getByLabel('Salary sacrificed amount').fill('100');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();

  const result = page.locator('#result');
  await expect(result.locator('[data-result-kind="eligible-wages"]')).toContainText('$2,350.00');
  await expect(result.locator('.result-blank-policy')).toHaveCount(0);

  // The mirror case on s 3B(3)(b), where the sacrifice grosses up the all-in
  // ordinary rate instead and base rate pay is the field left blank.
  await page.getByRole('checkbox', {
    name: 'An industrial instrument specifies a casual loading',
    exact: true,
  }).uncheck();
  await page.getByRole('checkbox', {
    name: 'That loading can be quantified separately from the ordinary rate',
    exact: true,
  }).uncheck();
  await page.getByRole('spinbutton', { name: 'Base rate pay', exact: true }).fill('');
  await page.getByRole('spinbutton', { name: 'Casual loading', exact: true }).fill('');
  await page.getByRole('spinbutton', { name: 'All-in ordinary rate pay', exact: true }).fill('2250');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();

  await expect(result.locator('[data-result-kind="eligible-wages"]')).toContainText('$2,350.00');
  await expect(result.locator('.result-blank-policy')).toHaveCount(0);
  health.assertHealthy();
});

test('a pre-2024 casual month names the all-in rate it discards', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await page.getByRole('radio', { name: 'As a casual (section 3B(3))', exact: true }).check();
  // Before 2024 there is one pay figure, so the all-in rate typed alongside the
  // base rate is thrown away and has to be named.
  await page.getByLabel('Reporting month', { exact: true }).fill('2023-12');
  await page.getByRole('spinbutton', { name: 'Base rate pay', exact: true }).fill('1800');
  await page.getByRole('spinbutton', { name: 'All-in ordinary rate pay', exact: true }).fill('2250');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();

  const result = page.locator('#result');
  await expect(result.locator('[data-result-kind="eligible-wages"]')).toContainText('$1,800.00');
  await expect(result.locator('.result-blank-policy')).toHaveText(
    'Not counted on the pre-2024 branch: All-in ordinary rate pay. '
    + 'The reporting month and the two casual loading answers select which pay fields apply.',
  );
  health.assertHealthy();
});

test('visible monetary controls resolve common and field-specific help', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await page.getByRole('button', { name: 'Add a bonus', exact: true }).click();

  for (const branch of [
    'A base rate of pay (section 3B(1))',
    'An annual salary (section 3B(2))',
    'As a casual (section 3B(3))',
  ]) {
    await page.getByRole('radio', { name: branch, exact: true }).check();
    expect(await unresolvedVisibleMoneyHelp(page), branch).toEqual([]);
  }

  const specificHelpIds = await page
    .locator('#calc-form input[type="number"]:visible')
    .evaluateAll((inputs) => inputs.map((input) =>
      input.getAttribute('aria-describedby').split(/\s+/).find((id) => id !== 'money-blank-help')
    ));
  expect(new Set(specificHelpIds).size).toBe(specificHelpIds.length);
  health.assertHealthy();
});

test('reporting month is required on every branch and refuses pre-July-2023 months', async ({ page }) => {
  const health = observePageHealth(page);
  await page.clock.setFixedTime(new Date('2026-12-15T00:00:00Z'));
  await page.goto('/tools/coal-lsl-levy/');

  // The month sits outside the branch templates, so every branch carries it,
  // and it arrives prefilled with the current month.
  const month = page.getByLabel('Reporting month', { exact: true });
  await expect(month).toBeVisible();
  await expect(month).toHaveValue('2026-12');

  // A cleared month fails visibly on the base-rate branch, not silently.
  await month.fill('');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(month).toBeFocused();
  await expect(month).toHaveAttribute('aria-invalid', 'true');
  const describedBy = (await month.getAttribute('aria-describedby')).split(/\s+/);
  const errorId = describedBy.find((id) => id.endsWith('-error'));
  expect(errorId).toBeTruthy();
  await expect(page.locator(`#${errorId}`)).toHaveAttribute('role', 'alert');
  await expect(page.locator(`#${errorId}`)).toBeVisible();
  await expect(page.locator(`#${errorId}`)).toHaveText('Enter a month.');

  // The casual branch exposes the same shared field, not its own copy.
  await page.getByRole('radio', {
    name: 'As a casual (section 3B(3))',
    exact: true,
  }).check();
  await expect(page.locator('input#reportingMonth')).toHaveCount(1);

  // June 2023 predates the verified rate row. The form's min constraint
  // refuses it at the field (the engine refuses it independently; the node
  // suite covers that message), and no levy row is rendered.
  await month.fill('2023-06');
  await page.getByRole('spinbutton', {
    name: 'All-in ordinary rate pay',
    exact: true,
  }).fill('10000');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(month).toBeFocused();
  await expect(month).toHaveAttribute('aria-invalid', 'true');
  const juneDescribedBy = (await month.getAttribute('aria-describedby')).split(/\s+/);
  const juneErrorId = juneDescribedBy.find((id) => id.endsWith('-error'));
  expect(juneErrorId).toBeTruthy();
  await expect(page.locator(`#${juneErrorId}`)).toBeVisible();
  // The limit reads as a month; it once read 'Enter NaN or more.'
  await expect(page.locator(`#${juneErrorId}`)).toHaveText('Enter July 2023 or later.');
  await expect(page.locator('[data-result-kind="levy"]')).toHaveCount(0);

  // The boundary month itself is supported and prices at 2.7%.
  await month.fill('2023-07');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page.locator('[data-result-kind="levy"]')).toContainText('$270.00');
  await expect(page.locator('[data-result-kind="reporting-month"]'))
    .toContainText('July 2023');
  health.assertHealthy();
});

test('casual month typed into the text fallback fails visibly, not silently', async ({ page }) => {
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await page.getByRole('radio', {
    name: 'As a casual (section 3B(3))',
    exact: true,
  }).check();
  // Firefox and Safari on desktop have no native month input, so the control
  // takes the text state and required alone cannot catch a bad format.
  const month = page.getByLabel('Reporting month', { exact: true });
  await month.evaluate((input) => { input.type = 'text'; });
  await month.fill('January 2024');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();

  await expect(month).toBeFocused();
  await expect(month).toHaveAttribute('aria-invalid', 'true');
  const describedBy = (await month.getAttribute('aria-describedby')).split(/\s+/);
  const errorId = describedBy.find((id) => id.endsWith('-error'));
  expect(errorId).toBeTruthy();
  await expect(page.locator(`#${errorId}`)).toBeVisible();

  await month.fill('2026-08');
  await page
    .getByRole('spinbutton', { name: 'All-in ordinary rate pay', exact: true })
    .fill('5000');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page.locator('#result').locator('[data-result-kind="eligible-wages"]'))
    .toContainText('$5,000.00');
  await expect(page.locator('.result-why')).toContainText('Section 3B(3)(b) applies');
  health.assertHealthy();
});

test('Print working calls the browser print command', async ({ page }) => {
  const health = observePageHealth(page);
  await page.addInitScript(() => {
    window.__printCalls = 0;
    window.print = () => { window.__printCalls += 1; };
  });
  await calculateFormulaB(page);
  await page.getByRole('button', { name: 'Print working', exact: true }).click();
  expect(await page.evaluate(() => window.__printCalls)).toBe(1);
  health.assertHealthy();
});

test('the calculator still works offline once the page has loaded', async ({ page, context }) => {
  // The method list invites readers to disconnect and calculate; this keeps that true.
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await waitForVisualFonts(page);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Load the fictional example', exact: true }).click();
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page.locator('[data-result-kind="eligible-wages"]'))
    .toContainText(COAL_LSL_PROOF.expected.eligibleWages);
  await expect(page.locator('[data-result-kind="levy"]')).toContainText(COAL_LSL_PROOF.expected.levy);
  health.assertHealthy();
});

test('printing and the monthly table recalculate from edited inputs', async ({ page }) => {
  const health = observePageHealth(page);
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await page.goto('/tools/coal-lsl-levy/');
  const baseRate = page.getByRole('spinbutton', { name: 'Base rate of pay', exact: true });
  await baseRate.fill('5000');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page.locator('[data-result-kind="eligible-wages"]')).toContainText('$5,000.00');

  await baseRate.fill('7000');
  await page.getByRole('button', { name: 'Print working', exact: true }).click();
  await expect(page.locator('[data-result-kind="eligible-wages"]')).toContainText('$7,000.00');

  await baseRate.fill('9000');
  await page.getByRole('button', { name: 'Add to monthly table', exact: true }).click();
  // Label, branch, reporting month, then eligible wages.
  await expect(page.locator('#employee-rows tr td').nth(3)).toHaveText('$9,000.00');
  await expect(page.locator('[data-result-kind="eligible-wages"]')).toContainText('$9,000.00');
  health.assertHealthy();
});

test('print media keeps the working and hides interactive records', async ({ page }) => {
  const health = observePageHealth(page);
  await calculateFormulaB(page);
  await page.emulateMedia({ media: 'print' });

  await expect(page.getByText('A base rate of pay (section 3B(1))', { exact: true }))
    .toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Base rate of pay', exact: true }))
    .toBeVisible();
  await expect(page.locator('[data-result-kind="formula-b"]')).toBeVisible();
  await expect(page.locator('[data-result-kind="eligible-wages"]')).toBeVisible();
  await expect(page.locator('[data-result-kind="levy"]')).toBeVisible();
  await expect(page.getByText('Published 24 August 2026. Last reviewed 23 November 2026.'))
    .toBeVisible();
  await expect(page.locator('.calculator-method')).toContainText('Boundary');
  await expect(page.locator('.site-header')).toBeHidden();
  await expect(page.locator('.article-crumb')).toBeHidden();
  await expect(page.locator('button:visible')).toHaveCount(0);
  await expect(page.getByLabel('Employee reference', { exact: true })).toBeHidden();
  await expect(page.locator('#employee-table')).toBeHidden();
  // The printed working keeps the footer's advice boundary and ends with a blank sign-off.
  await expect(page.locator('.site-footer__legal')).toContainText('not a registered tax or BAS agent');
  await expect(page.locator('.site-footer__legal')).toBeVisible();
  await expect(page.locator('.site-footer__links')).toBeHidden();
  expect(await page.locator('.site-footer__inner').evaluate((element) =>
    getComputedStyle(element, '::after').content)).toContain('Review date:');
  health.assertHealthy();
});

test('monthly table explains aggregate rounding and downloads a sourced CSV', async ({ page }) => {
  const health = observePageHealth(page);
  await page.clock.setFixedTime(new Date('2026-12-15T00:00:00Z'));
  await calculateFormulaB(page);
  await page.getByRole('spinbutton', { name: 'Base rate of pay', exact: true }).fill('6000.20');
  await page.getByLabel('Overtime and penalty rates').fill('0');
  await page.getByLabel('Allowances, excluding expense reimbursements').fill('0');
  await page.getByLabel('Salary sacrificed amount').fill('0');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await page.getByLabel('Employee reference', { exact: true }).fill('EMP-001');
  await page.getByRole('button', { name: 'Add to monthly table', exact: true }).click();
  await expect(page.locator('#employee-rows tr')).toHaveCount(1);
  await expect(page.locator('#employee-rows tr')).toContainText('EMP-001');
  const status = page.locator('#table-status');
  await expect(status).toHaveText('EMP-001 added to the monthly table, 1 row.');
  expect((await status.boundingBox()).height).toBeGreaterThan(1);

  await page.getByLabel('Employee reference', { exact: true }).fill('=SUM("1",2)');
  await page.getByRole('button', { name: 'Add to monthly table', exact: true }).click();
  await expect(page.locator('#employee-rows tr td:nth-child(5)')).toHaveText(['$162.01', '$162.01']);
  await expect(page.locator('#employee-total-wages')).toHaveText('$12,000.40');
  await expect(page.locator('#employee-total-levy')).toHaveText('$324.01');

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV', exact: true }).click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  let csv = '';
  for await (const chunk of stream) csv += chunk.toString('utf8');
  expect(download.suggestedFilename()).toBe('coal-lsl-levy.csv');
  expect(csv).toContain('Estimate only, not advice.');
  expect(csv).toContain('Label,Branch,Reporting month,Eligible wages,Eligible wages (exact),Levy');
  expect(csv).toContain('Currency,AUD\n');
  expect(csv).toContain('Levy rate,2.7%\n');
  expect(csv).toContain('Rate applies from,2023-07\n');
  expect(csv).toContain('Rate reviewed,2026-11-05\n');
  expect(csv).toContain('Rate source,https://www.legislation.gov.au/F2018L00217/latest/text\n');
  expect(csv).toContain(
    'Eligible wages (exact) is the calculation basis to four decimal places; the displayed two-decimal column is not.\n',
  );
  const currentMonth = '2026-12';
  expect(csv).toContain(`EMP-001,s 3B(1),${currentMonth},6000.20,6000.2000,162.01\n`);
  expect(csv).toContain(`"\'=SUM(""1"",2)",s 3B(1),${currentMonth},6000.20,6000.2000,162.01\n`);
  expect(csv).toContain(`Total,,${currentMonth},12000.40,12000.4000,324.01`);
  const rounding = page.locator('#employee-rounding-note');
  await expect(rounding).toBeVisible();
  await expect(rounding).toContainText('combined eligible wages and rounded once');
  await expect(rounding).toContainText('may differ from the sum of the displayed row levies');
  expect(csv).toContain(`Rounding,${await rounding.textContent()}\n`);
  health.assertHealthy();
});

test('monthly table automatic references avoid existing labels after removal', async ({ page }) => {
  const health = observePageHealth(page);
  await calculateFormulaB(page);
  const add = page.getByRole('button', { name: 'Add to monthly table', exact: true });
  const labels = page.locator('#employee-rows tr td:first-child');
  for (let index = 0; index < 3; index += 1) await add.click();
  await expect(labels).toHaveText(['Reference 1', 'Reference 2', 'Reference 3']);
  await page.getByRole('button', { name: 'Remove Reference 1', exact: true }).click();
  await add.click();
  await expect(labels).toHaveText(['Reference 2', 'Reference 3', 'Reference 4']);

  await page.getByLabel('Employee reference', { exact: true }).fill('Reference 5');
  await add.click();
  await add.click();
  await expect(labels).toHaveText([
    'Reference 2', 'Reference 3', 'Reference 4', 'Reference 5', 'Reference 6',
  ]);
  health.assertHealthy();
});

test('monthly table automatic references skip a typed label in any case', async ({ page }) => {
  const health = observePageHealth(page);
  await calculateFormulaB(page);
  const add = page.getByRole('button', { name: 'Add to monthly table', exact: true });
  await page.getByLabel('Employee reference', { exact: true }).fill('reference 2');
  await add.click();
  await add.click();
  await expect(page.locator('#employee-rows tr td:first-child')).toHaveText(['reference 2', 'Reference 3']);
  health.assertHealthy();
});

test('monthly table asks before leaving only while rows are not downloaded', async ({ page }) => {
  const health = observePageHealth(page);
  // A cancelled synthetic beforeunload shows whether the page would ask.
  const wouldAsk = () => page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  await calculateFormulaB(page);
  expect(await wouldAsk()).toBe(false);
  const add = page.getByRole('button', { name: 'Add to monthly table', exact: true });
  await add.click();
  expect(await wouldAsk()).toBe(true);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV', exact: true }).click();
  await download;
  expect(await wouldAsk()).toBe(false);
  await add.click();
  expect(await wouldAsk()).toBe(true);
  const removeButtons = page.locator('#employee-rows button[data-remove]');
  while (await removeButtons.count()) await removeButtons.first().click();
  expect(await wouldAsk()).toBe(false);
  health.assertHealthy();
});

test('monthly table refuses a repeated employee reference', async ({ page }) => {
  const health = observePageHealth(page);
  await calculateFormulaB(page);
  const add = page.getByRole('button', { name: 'Add to monthly table', exact: true });
  const reference = page.getByLabel('Employee reference', { exact: true });
  await reference.fill('AUDIT-001');
  await add.click();
  await expect(page.locator('#employee-rows tr')).toHaveCount(1);
  const wagesAfterFirst = await page.locator('#employee-total-wages').textContent();

  // A different case is still the same reference.
  await reference.fill('audit-001');
  await add.click();
  await expect(page.locator('#employee-rows tr')).toHaveCount(1);
  await expect(page.locator('#employee-total-wages')).toHaveText(wagesAfterFirst);
  await expect(page.locator('#table-status')).toHaveText(
    'AUDIT-001 is already in the monthly table. Remove that row to replace it, or enter a different reference. No row was added.',
  );
  await expect(reference).toBeFocused();
  await expect(reference).toHaveValue('audit-001');

  // Removing the row lets the same reference be entered again.
  await page.getByRole('button', { name: 'Remove AUDIT-001', exact: true }).click();
  await reference.fill('AUDIT-001');
  await add.click();
  await expect(page.locator('#employee-rows tr')).toHaveCount(1);
  health.assertHealthy();
});

test('calculates a Formula B levy without browser errors', async ({ page }) => {
  const health = observePageHealth(page);

  await calculateFormulaB(page);

  const result = page.locator('#result');
  await expect(result.locator('[data-result-kind="formula-b"]'))
    .toContainText(COAL_LSL_PROOF.expected.formulaB);
  await expect(result.locator('[data-result-kind="eligible-wages"]'))
    .toContainText(COAL_LSL_PROOF.expected.eligibleWages);
  await expect(result.locator('[data-result-kind="levy"]'))
    .toContainText(COAL_LSL_PROOF.expected.levy);
  await expect(result.locator('[data-result-kind="branch"]'))
    .toContainText(COAL_LSL_PROOF.expected.branch);
  await expect(result.locator('.result-why'))
    .toContainText(COAL_LSL_PROOF.expected.explanation);
  await expect.poll(() => page.evaluate(() => (
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  ))).toBeLessThanOrEqual(0);
  health.assertHealthy();
});

test('calculator orientation and result render as an inspectable ledger', async ({ page }) => {
  const health = observePageHealth(page);
  await page.clock.setFixedTime(new Date('2026-12-15T00:00:00Z'));
  await calculateFormulaB(page);

  const method = page.locator('.calculator-method');
  await expect(method).toContainText('2.7%');
  await expect(method).toContainText('5 November 2026');
  await expect(method).toContainText('Section 3B branch test');
  await expect(method).toContainText('Estimate only');
  // Below the result, the method list keeps the shell's left edge, as the form does.
  const [methodBox, formBox] = await Promise.all([
    method.boundingBox(),
    page.locator('#calc-form').boundingBox(),
  ]);
  expect(Math.abs(methodBox.x - formBox.x)).toBeLessThanOrEqual(1);

  const result = page.locator('#result');
  await expect(result).toContainText('as at 5 November 2026');
  const rows = result.locator('.result-row');
  await expect(rows).toHaveCount(7);
  await expect(result.locator('[data-result-kind="reporting-month"]'))
    .toContainText('December 2026');
  await expect(result.locator('[data-result-kind="eligible-wages"]'))
    .toContainText(COAL_LSL_PROOF.expected.eligibleWages);
  await expect(result.locator('[data-result-kind="levy"]'))
    .toContainText(COAL_LSL_PROOF.expected.levy);
  await expect(result.locator('[data-result-kind="branch"]'))
    .toContainText(COAL_LSL_PROOF.expected.branch);
  await expect(result.locator('[data-result-kind="formula-a"]'))
    .toContainText(COAL_LSL_PROOF.expected.formulaA);
  await expect(result.locator('[data-result-kind="formula-b"]'))
    .toContainText(COAL_LSL_PROOF.expected.formulaB);
  expect(await rows.first().evaluate((element) =>
    getComputedStyle(element).display
  )).toBe('grid');
  expect(await result.locator('[data-result-kind="levy"] strong')
    .evaluate((element) => ({
      numeric: getComputedStyle(element).fontVariantNumeric,
      whiteSpace: getComputedStyle(element).whiteSpace,
    }))).toEqual({ numeric: 'tabular-nums', whiteSpace: 'nowrap' });
  expect(await result.locator('.result-why').evaluate((element) =>
    getComputedStyle(element).borderTopStyle
  )).toBe('solid');
  await expect(result.locator('.result-why'))
    .toContainText(COAL_LSL_PROOF.expected.explanation);
  health.assertHealthy();
});

test('calculator example is available within the initial mobile viewport', async ({ page }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'mobile', 'mobile contract only');
  const health = observePageHealth(page);
  await page.goto('/tools/coal-lsl-levy/');
  await waitForVisualFonts(page);
  const example = await page.locator('#load-example').boundingBox();
  const viewport = page.viewportSize();
  expect(example).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(example.y + example.height).toBeLessThanOrEqual(firstScreen(page));
  health.assertHealthy();
});

test('edited results stay marked until a valid recalculation', async ({ page }) => {
  await page.goto('/tools/coal-lsl-levy/');
  const notice = page.locator('#result-notice');
  await page.locator('#baseRate').fill('8000');
  await expect(notice).toBeEmpty();
  await page.locator('#load-example').click();
  await expect(notice).toBeEmpty();
  await expect(page.locator('#result')).toContainText('Fictional example for September 2026.');
  await page.locator('#baseRate').fill('-1');
  await expect(notice).toHaveText('Inputs changed. Calculate again.');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(notice).toBeVisible();
  await expect(page.locator('#baseRate')).toBeFocused();
  // A refused recalculation must not leave the previous figures on screen.
  await expect(page.locator('[data-result-kind="levy"]')).toHaveCount(0);
  await expect(page.locator('#result-actions')).toBeHidden();
  await page.locator('#baseRate').fill('8000');
  await expect(notice).toHaveText('Inputs changed. Calculate again.');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(notice).toBeEmpty();
  await expect(page.locator('[data-result-kind="levy"] strong')).toHaveText('$232.88');
  await expect(page.locator('#result')).not.toContainText('Fictional example');
  await page.locator('#baseRate').fill('9000');
  await page.locator('#load-example').click();
  await expect(notice).toBeEmpty();
  await expect(page.locator('[data-result-kind="levy"] strong')).toHaveText('$192.38');
});

test('bonus and branch changes mark the previous result for recalculation', async ({ page }) => {
  await calculateFormulaB(page);
  const notice = page.locator('#result-notice');
  const calculate = page.getByRole('button', { name: 'Calculate', exact: true });
  await page.locator('#add-bonus').click();
  await expect(notice).toHaveText('Inputs changed. Calculate again.');
  await page.locator('.bonus-row input').fill('100');
  await calculate.click();
  await expect(notice).toBeEmpty();
  await page.locator('.bonus-row select').selectOption('quarterly');
  await expect(notice).toHaveText('Inputs changed. Calculate again.');
  await calculate.click();
  await expect(notice).toBeEmpty();
  await page.getByRole('button', { name: 'Remove bonus 1', exact: true }).click();
  await expect(notice).toHaveText('Inputs changed. Calculate again.');
  await calculate.click();
  await page.locator('input[value="annual"]').check();
  await expect(notice).toHaveText('Inputs changed. Calculate again.');
  await calculate.click();
  await expect(notice).toBeEmpty();
});

test('bonus controls keep keyboard focus through additions and removals', async ({ page }) => {
  await page.goto('/tools/coal-lsl-levy/');
  const add = page.getByRole('button', { name: 'Add a bonus', exact: true });
  const amounts = page.locator('.bonus-row input[type="number"]');
  for (let index = 0; index < 3; index += 1) {
    await add.focus();
    await add.press('Enter');
    await expect(amounts.nth(index)).toBeFocused();
    await amounts.nth(index).fill(String((index + 1) * 100));
  }
  await page.getByRole('button', { name: 'Remove bonus 2', exact: true }).press('Enter');
  await expect(amounts.nth(1)).toBeFocused();
  await expect(amounts.nth(1)).toHaveValue('300');
  await page.getByRole('button', { name: 'Remove bonus 2', exact: true }).press('Enter');
  await expect(amounts.first()).toBeFocused();
  await page.getByRole('button', { name: 'Remove bonus 1', exact: true }).press('Enter');
  await expect(add).toBeFocused();
});

test('monthly table removal keeps focus in the remaining work', async ({ page }) => {
  await calculateFormulaB(page);
  const reference = page.getByLabel('Employee reference', { exact: true });
  for (const label of ['EMP-001', 'EMP-002', 'EMP-003']) {
    await reference.fill(label);
    await page.getByRole('button', { name: 'Add to monthly table', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Remove EMP-002', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Remove EMP-003', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Remove EMP-003', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Remove EMP-001', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Remove EMP-001', exact: true }).press('Enter');
  await expect(reference).toBeFocused();
  await expect(page.locator('#employee-table-wrap')).toBeHidden();
});

test('mobile calculations move keyboard focus to the result', async ({ page }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'mobile', 'stacked result only');
  await calculateFormulaB(page);
  await expect(page.getByRole('heading', { name: 'Result', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Load the fictional example', exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Result', exact: true })).toBeFocused();
});

test('mobile result scrolling keeps touch targets clear of the sticky header', async ({ page }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'mobile', 'stacked result only');
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await calculateFormulaB(page);
    for (const action of ['calculation', 'example']) {
      if (action === 'example') await page.locator('#load-example').click();
      await expect(page.getByRole('heading', { name: 'Result', exact: true })).toBeFocused();
      await expect(page.getByRole('heading', { name: 'Result', exact: true })).toBeInViewport();
      const audit = await new AxeBuilder({ page }).withRules(['target-size']).analyze();
      expect(audit.violations, `touch targets after ${action} at ${width}px`).toEqual([]);
    }
  }
});

test('calculator result and employee table do not overflow at 320 CSS pixels', async ({ page }) => {
  const health = observePageHealth(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await calculateFormulaB(page);
  await expect.poll(() => page.evaluate(() => (
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  ))).toBeLessThanOrEqual(0);
  const levy = page.locator('[data-result-kind="levy"] strong');
  await expect(levy).toContainText(COAL_LSL_PROOF.expected.levy);
  expect(await levy.evaluate((element) => element.scrollWidth))
    .toBeLessThanOrEqual(await levy.evaluate((element) => element.clientWidth));
  await page.getByLabel('Employee reference', { exact: true }).fill('EMP-001');
  await page.getByRole('button', { name: 'Add to monthly table', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  ))).toBeLessThanOrEqual(0);
  const tableLevy = page.locator('#employee-rows td').nth(3);
  const levyLines = await tableLevy.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getClientRects().length;
  });
  expect(levyLines).toBe(1);
  health.assertHealthy();
});

test('Formula B result matches the mobile visual baseline', async ({ page, browserName }, testInfo) => {
  test.skip(projectKind(testInfo) !== 'mobile' || browserName !== 'chromium', 'the committed baseline is a mobile Chromium render');
  test.skip(process.platform !== 'win32', 'the committed Formula B baseline is a Windows render');
  const health = observePageHealth(page);
  // The form defaults its reporting month to today, and the baseline shows
  // October 2026: 15 October 2026 at 10:00 in Sydney.
  await page.clock.setFixedTime(new Date('2026-10-14T23:00:00Z'));

  await calculateFormulaB(page, { visualSnapshot: true });
  const result = page.locator('#result');
  await expect(result).toContainText('Formula B wins this month');
  await waitForVisualFonts(page);

  await expect(result).toHaveScreenshot(
    'calculator-formula-b-result-mobile.png',
    {
      animations: 'disabled',
      caret: 'hide',
      maxDiffPixelRatio: 0.01,
    },
  );
  health.assertHealthy();
});

test('editing during the GST engine download keeps the new amount', async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/assets/business-core.mjs', async route => {
    await held;
    await route.continue();
  });
  await page.goto('/tools/business-calculators/gst/', { waitUntil: 'domcontentloaded' });
  const form = page.locator('form[data-calculator="gst"]');
  try {
    await expect(form.locator('output')).toContainText('Loading calculator');
    await expect(form.locator('[type="submit"]')).toBeDisabled();
    await form.getByLabel('Amount (AUD)').fill('220');
  } finally {
    release();
  }
  await waitForCalculator(form);
  await form.locator('[type="submit"]').click();
  await expect(form.locator('output')).toContainText('GST: $20.00');
});

// Each page once moved for its own reason: its buttons, the list of inputs that a link omits, the
// loading line, the first line of its result, its download button or the fields that its opening answers show. The fonts are
// optional, so a slow first visit keeps the fallback font, whose narrower buttons can take fewer rows.
for (const path of ['business-calculators/gst', 'business-calculators/div7a', 'business-calculators/abn-acn-check', 'business-calculators/cash', 'business-calculators/cgt', 'business-calculators/loan',
  'individual-tax/division-293', 'individual-tax/income-tax', 'individual-tax/sole-trader', 'coal-lsl-levy',
]) for (const [width, font] of [[390, ''], [390, ' in the fallback font'], [1280, '']]) test(`the ${path} page does not move when its calculator loads at ${width} pixels${font}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  if (font) await page.route('**/*.woff2', route => route.abort());
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/assets/field-errors.mjs', async route => {
    await held;
    await route.continue();
  });
  const levy = path === 'coal-lsl-levy';
  const loading = page.locator('main output [data-loading]');
  const tops = () => page.evaluate(() => [...document.querySelectorAll('main [type="submit"], main output, main [data-csv], main h2, footer')]
    .map(element => element.getBoundingClientRect().top + window.scrollY));
  let before;
  try {
    await page.goto(`/tools/${path}/`, { waitUntil: 'commit' });
    if (!levy) await expect(loading.first()).toBeVisible();
    await expect(page.locator('footer')).toBeAttached();
    await waitForPendingFonts(page);
    before = await tops();
  } finally {
    release();
  }
  if (levy) await expect(page.locator('#reportingMonth')).not.toHaveValue('');
  else {
    await expect(loading).toHaveCount(0);
    await expect(page.locator('main .calc-example-actions').first()).toBeVisible();
  }
  const after = await tops();
  expect(after).toHaveLength(before.length);
  after.forEach((top, index) => expect(Math.abs(top - before[index])).toBeLessThan(3)); // eslint-disable-line security/detect-object-injection -- both lists come from the page the site built
});

test('the Coal LSL form keeps an amount typed before its script loads and blanks it on a change of branch', async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/assets/field-errors.mjs', async route => {
    await held;
    await route.continue();
  });
  const base = page.locator('#baseRate');
  try {
    await page.goto('/tools/coal-lsl-levy/', { waitUntil: 'commit' });
    await base.fill('6000');
  } finally {
    release();
  }
  await expect(page.locator('#reportingMonth')).not.toHaveValue('');
  await expect(base).toHaveValue('6000');
  await page.getByRole('radio', { name: 'An annual salary (section 3B(2))', exact: true }).check();
  await expect(base).toHaveCount(0);
  await expect(page.locator('#annualSalary')).toBeVisible();
  await page.getByRole('radio', { name: 'A base rate of pay (section 3B(1))', exact: true }).check();
  await expect(base).toHaveValue('');
});

function stubModelContext(host = 'document') {
  window.registeredTools = [];
  Object.defineProperty(window[host], 'modelContext', {
    value: { registerTool: async tool => { window.registeredTools.push(tool); } },
  });
}

test('GST page registers a read-only WebMCP tool only where the browser offers modelContext', async ({ page }) => {
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto('/tools/business-calculators/gst/');
  await waitForCalculator(page.locator('form[data-calculator="gst"]'));
  expect(requests.some(url => url.endsWith('/assets/webmcp-core.mjs'))).toBe(false);

  expect(requests.some(url => /assets\/(business-calculators|tofa-accruals)\.mjs/.test(url))).toBe(false);
  await page.addInitScript(stubModelContext, 'navigator');
  await page.reload();
  await page.waitForFunction(() => window.registeredTools.length === 1);
  const result = await page.evaluate(async () => {
    const [tool] = window.registeredTools;
    return { name: tool.name, readOnly: tool.annotations.readOnlyHint,
      output: await tool.execute({ amount: '1100', inclusive: true }) };
  });
  expect(result).toMatchObject({ name: 'calculate_gst', readOnly: true,
    output: { excludingGst: '1000.00', gst: '100.00', includingGst: '1100.00' } });
});

for (const [path, name, input, expected] of [
  ['/tools/business-calculators/div7a/', 'calculate_div7a_minimum_repayment',
    { balance: '1000', benchmarkRate: '8.77', remainingTerm: 1 }, { minimumRepayment: '1087.70' }],
  ['/tools/business-calculators/borrowing-expenses/', 'calculate_borrowing_expenses',
    { year: '2024-25', loans: [{ borrowingExpenses: '1600.00', firstBorrowed: '2020-07-03', contractEnd: '2045-07-02', incomeUse: '1' }] },
    { deduction: '319.83' }],
  ['/tools/business-calculators/long-service-leave/', 'calculate_long_service_leave',
    { place: 'AU-NSW', firstDay: '2014-02-01', lastDay: '2026-07-31', employment: 'ends', reason: 'redundancy', weeklyPay: '1500' },
    { weeks: '10.8333', value: '16250.00' }],
  ['/tools/business-calculators/lease/', 'calculate_lease_schedule',
    { payment: '1000', payments: 60, annualRate: '7.5', startDate: '2026-07-01', initialDirectCosts: '500' },
    { leaseLiability: '49905.31', rightOfUseAsset: '50405.31' }],
  ['/tools/business-calculators/fuel-tax-credits/', 'calculate_fuel_tax_credits',
    { year: '2026-27', lines: [{ fuel: 'diesel', use: 'other_business', acquired: '2026-09-15', quantity: '2000' }] }, { fuelTaxCredits: '1074.00' }],
  ['/tools/business-calculators/foreign-surcharge/', 'calculate_foreign_purchaser_surcharges',
    { place: 'AU-NSW', buyer: 'individual', status: 'other', use: 'residential', value: 1200000, share: 600000, landValue: 1200000,
      firb: { kind: 'vacant', consideration: 1000000, ownership: 'tenant-in-common', interest: '1/2' } },
    { dutySurcharge: '54000.00', firb: { applicationFee: '7800.00', wholePropertyFee: '15600.00', feeYear: '2026-27', ownership: 'tenant-in-common' } }],
  ['/tools/depreciation-rates/', 'calculate_decline_in_value',
    { cost: '1500', effectiveLife: '5', startDate: '2025-07-01', incomeYearEnding: 2026, method: 'prime-cost' }, { rate: '20.00%' }],
  ['/tools/coal-lsl-levy/', 'calculate_coal_lsl_levy',
    { reportingMonth: '2026-09', branch: 'baseRate', baseRate: '6000' }, { levy: '162.00' }],
]) {
  test(`${path} registers ${name} where the browser offers modelContext`, async ({ page }) => {
    await page.addInitScript(stubModelContext);
    await page.goto(path);
    await page.waitForFunction(() => window.registeredTools.length === 1);
    const result = await page.evaluate(async input => {
      const [tool] = window.registeredTools;
      return { name: tool.name, readOnly: tool.annotations.readOnlyHint, output: await tool.execute(input) };
    }, input);
    expect(result).toMatchObject({ name, readOnly: true, output: expected });
  });
}

test('a failing WebMCP registration leaves the GST calculator working', async ({ page }) => {
  const errors = [];
  const warnings = [];
  page.on('pageerror', error => errors.push(error.message));
  // Firefox's message text names an Error argument only as JSHandle@object, so read each argument.
  page.on('console', message => {
    if (message.type() === 'warning') {
      warnings.push(Promise.all(message.args().map(arg => arg.evaluate(value => String(value)))));
    }
  });
  await page.addInitScript(() => {
    Object.defineProperty(document, 'modelContext', {
      value: { registerTool: () => { window.registrationAttempted = true; throw new TypeError('unsupported'); } },
    });
  });
  await page.goto('/tools/business-calculators/gst/');
  await page.waitForFunction(() => window.registrationAttempted);
  await page.getByRole('spinbutton', { name: 'Amount (AUD)' }).fill('110');
  await page.getByRole('checkbox', { name: 'Amount includes GST' }).uncheck();
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.locator('form[data-calculator="gst"] output')).toContainText('GST: $11.00');
  expect(errors).toEqual([]);
  const texts = (await Promise.all(warnings)).map(parts => parts.join(' '));
  expect(texts.some(text => text.includes('WebMCP tool registration failed') && text.includes('unsupported'))).toBe(true);
});

test('Ozzit module pages register a read-only WebMCP lookup only where the browser offers modelContext', async ({ page }) => {
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto('/tools/ozzit/functions/financial/');
  await expect(page.locator('#oz-gstextract')).toBeAttached();
  expect(requests.some(url => url.endsWith('/assets/webmcp-core.mjs'))).toBe(false);

  await page.addInitScript(stubModelContext);
  await page.reload();
  await page.waitForFunction(() => window.registeredTools.length === 1);
  const result = await page.evaluate(async () => {
    const [tool] = window.registeredTools;
    return { name: tool.name, readOnly: tool.annotations.readOnlyHint, output: await tool.execute({ name: 'GSTExtract' }) };
  });
  expect(result).toMatchObject({ name: 'ozzit_function', readOnly: true,
    output: { name: 'oz.GSTExtractλ', module: 'Financial', source: 'https://duguid.com.au/tools/ozzit/functions/financial/#oz-gstextract' } });
});

test('the Ozzit WebMCP lookup retries the reference after a failed load', async ({ page }) => {
  let failures = 1;
  await page.route('**/assets/ozzit-function-reference-*.json', route =>
    failures-- > 0 ? route.fulfill({ status: 503, body: '' }) : route.continue());
  await page.addInitScript(stubModelContext);
  await page.goto('/tools/ozzit/functions/financial/');
  await page.waitForFunction(() => window.registeredTools.length === 1);
  const result = await page.evaluate(async () => {
    const [tool] = window.registeredTools;
    const first = await tool.execute({ name: 'GSTExtract' }).then(() => 'resolved', error => error.message);
    return { first, second: (await tool.execute({ name: 'GSTExtract' })).name };
  });
  expect(result).toEqual({ first: 'Ozzit reference returned HTTP 503', second: 'oz.GSTExtractλ' });
});

test('Coal LSL levy renders the fixture-driven worked example section', async ({ page }) => {
  await page.goto('/tools/coal-lsl-levy/');
  const section = page.locator('section[aria-labelledby="worked-example"]');
  await expect(section.locator('#worked-example')).toHaveText('Worked example');
  await expect(section).toContainText(COAL_LSL_PROOF.expected.eligibleWages);
  await expect(section).toContainText(COAL_LSL_PROOF.expected.levy);
  await expect(section).toContainText(COAL_LSL_PROOF.expected.formulaA);
  await page.locator('#reportingMonth').fill('2023-06');
  await page.locator('#load-example').click();
  await expect(page.locator('#reportingMonth')).toHaveValue('2026-09');
  await expect(page.locator('#result')).toContainText('September 2026');
  await expect(page.locator('[data-result-kind="levy"] strong')).toHaveText(COAL_LSL_PROOF.expected.levy);
});
