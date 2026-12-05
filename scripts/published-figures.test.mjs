// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Every dollar figure a calculator page states in its title, lead or description, or its
// llms.txt entry states before the worked example, is a rule figure (a threshold, cap, fee
// or rounding step) the page's engine must apply. Each is bound here to that engine: either
// a value it returns for a boundary case's call, or a boundary its answer flips at within a
// cent either side. A figure without a binding, or a binding without the figure, fails.
// The worked examples are checked elsewhere: build_calculator_examples renders them from
// the boundary cases the Node suites run, and build_llms_full copies each page's lead and
// example into llms-full.txt.

/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename, xss/no-mixed-html -- every
   key is a case id, engine name or field path from the repository's own case files, every path a fixed data file or
   page, and page HTML is only read for its text, never rendered */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as calculations from '../assets/business-calculators.mjs';
import { concessionalCatchUp } from '../assets/concessional-catch-up.mjs';
import { division293Tax } from '../assets/division-293.mjs';
import { essDiscount } from '../assets/ess-discount.mjs';
import { governmentSuperAmounts } from '../assets/government-super.mjs';
import { lodgmentRequired } from '../assets/lodgment-required.mjs';
import { pensionMinimum } from '../assets/pension-minimum.mjs';
import { salaryPackaging } from '../assets/salary-packaging.mjs';
import { soleTraderSetAside } from '../assets/sole-trader.mjs';
import { workExpenses } from '../assets/work-expenses.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const CASES = { ...JSON.parse(read('_data/calculator_cases.json')), ...JSON.parse(read('_data/individual_tax_cases.json')) };
const EXAMPLES = JSON.parse(read('_data/calculator_examples.json'));
// The individual suites run projections of these engines; the full results carry their rates.
const ENGINES = { concessionalCatchUp, division293Tax, essDiscountAmounts: essDiscount, governmentSuperAmounts,
  lodgmentRequiredCases: lodgmentRequired, pensionMinimumAmounts: pensionMinimum, salaryPackaging, soleTraderSetAside,
  workExpenses };

const at = (value, path) => path.split('.').reduce((v, key) => v?.[key], value);
const put = (value, path, given) => {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((v, key) => v[key], value)[last] = given;
};
/** The engine's result for boundary case `row` of `slug`, with `patch` paths of its first argument replaced. */
const run = (slug, row, patch = {}) => {
  const { function: name, rows } = CASES[slug];
  const call = structuredClone(rows[row].call);
  for (const [path, given] of Object.entries(patch)) put(call[0], path, given);
  return (ENGINES[name] ?? calculations[rows[row].function ?? name])(...call);
};
/** The figure is what the engine returns at `path`. */
const value = (slug, row, path, patch) => (figure) => Number(at(run(slug, row, patch), path)) === figure;
/** The figure is the input the page opens on. */
const opens = (slug, path) => (figure) => Number(at(CASES[slug].rows[0].call, path)) === figure;
/** `holds` changes between a step (a cent, or a dollar for a whole-dollar field) below and above the
 * figure, entered at `field` as `input(figure)`. Without `holds`, the engine accepts one side and refuses
 * the other. */
const edge = (slug, row, field, holds, { patch = {}, input = (x) => x, step = 0.01 } = {}) => (figure) => {
  const side = (x) => {
    const given = { ...patch, [field]: step < 1 ? input(x).toFixed(2) : String(input(x)) };
    if (holds) return holds(run(slug, row, given));
    try {
      run(slug, row, given);
      return 'accepted';
    } catch {
      return 'refused';
    }
  };
  return side(figure - step) !== side(figure + step);
};
const both = (...checks) => (figure) => checks.every((check) => check(figure));
const positive = (path) => (result) => Number(at(result, path)) > 0;
const partYear = (months) => Number(run('lodgment-required', 1, { residency: { status: 'part_year', months } }).tests.part_year_limit);
const pension = (balance) => run('pension-minimum', 0, { account_balance: String(balance) }).amounts;

const FIGURES = {
  'alcohol-excise': {
    350000: value('alcohol-excise', 0, 'rates.remission_cap',
      { year: '2022-23', 'lines.0.date': '2022-09-01', 'lines.1.date': '2022-10-15' }),
    400000: value('alcohol-excise', 0, 'rates.remission_cap'),
  },
  'asic-fees': { 102: value('asic-fees', 0, 'amount'), 428: value('asic-fees', 3, 'amount') },
  'borrowing-expenses': {
    100: edge('borrowing-expenses', 4, 'loans.1.borrowing_expenses', (r) => r.deduction === r.borrowingExpenses,
      { input: (x) => x - 60 }),
  },
  'concessional-catch-up': { 500000: edge('concessional-catch-up', 6, 'balance', (r) => r.carriesForward) },
  'division-293': {
    250000: edge('division-293', 4, 'taxable', positive('over'), { input: (x) => x - 15000, step: 1 }),
  },
  'division-296': { 3000000: opens('division-296', '1.largeThreshold'), 10000000: opens('division-296', '1.veryLargeThreshold') },
  esic: { 200000: value('esic', 0, 'taxOffset', { amount_paid: '5000000' }) },
  'ess-discount': {
    1000: value('ess-discount', 0, 'rates.reduction_cap'),
    180000: value('ess-discount', 0, 'rates.income_test_limit'),
  },
  'fbt-car-parking': { 11.48: opens('fbt-car-parking', '1.threshold') },
  'fbt-property': { 1000: edge('fbt-property', 1, 'available') },
  'foreign-resident-withholding': {
    750000: edge('foreign-resident-withholding', 0, 'market_value', positive('amountPayable'),
      { patch: { acquisition_date: '2024-06-01', year: '2023-24' } }),
  },
  'government-super': {
    10: value('government-super', 11, 'amounts.listo'),
    20: value('government-super', 6, 'amounts.co_contribution'),
    500: both(value('government-super', 0, 'amounts.co_contribution_maximum'), value('government-super', 1, 'amounts.listo')),
    3000: value('government-super', 2, 'amounts.spouse_contribution_limit'),
    37000: edge('government-super', 11, 'taxable_income', positive('amounts.listo'),
      { patch: { assessable_income: '50000' }, step: 1 }),
    40000: edge('government-super', 2, 'spouse_assessable_income', positive('amounts.spouse_contribution_limit'),
      { step: 1 }),
  },
  'instant-asset-write-off': { 20000: value('instant-asset-write-off', 0, 'rates.cost_limit') },
  'lodgment-required': {
    395: (figure) => partYear(2) - partYear(1) === figure,
    416: edge('lodgment-required', 1, 'under_18.income_excluding_work', (r) => r.lodgment_required,
      { patch: { taxable_income: '1000', under_18: { income_excluding_work: '0' } } }),
    13464: (figure) => partYear(1) - (partYear(2) - partYear(1)) === figure,
    18200: edge('lodgment-required', 1, 'taxable_income', (r) => r.lodgment_required),
  },
  'payroll-tax-reconcile': {
    20: edge('payroll-tax-reconcile', 3, 'periodic_tax', positive('adjustment_payable'), { input: (x) => 84375 - x }),
  },
  'pension-minimum': {
    5: (figure) => Number(pension(600100).minimum_before_rounding) - Number(pension(600099).minimum_payment) === figure,
    10: (figure) => Number(pension(600100).minimum_payment) - Number(pension(600099).minimum_payment) === figure,
  },
  prepayments: { 1000: value('prepayments', 0, 'rates.excluded_below') },
  'rd-tax-offset': { 150000000: value('rd-tax-offset', 4, 'amounts.capped_base') },
  'salary-packaging': {
    5000: value('salary-packaging', 1, 'mealAllowance'),
    17000: value('salary-packaging', 2, 'cap'),
    30000: value('salary-packaging', 0, 'cap'),
  },
  'smsf-tax': { 259: value('smsf-tax', 0, 'rates.levy') },
  'sole-trader': { 1000: value('sole-trader', 1, 'smallBusinessOffset') },
  'tax-invoice': { 1000: edge('tax-invoice', 8, 'lines.0.unit_price') },
  'thin-capitalisation': {
    2000000: edge('thin-capitalisation', 1, 'associate_inclusive_debt_deductions', (r) => r.exempt,
      { patch: { 'debt_deductions.0.amount': '1000000.00' } }),
  },
  'tourist-refund': { 300: edge('tourist-refund', 2, 'items.0.price', (r) => r.eligible) },
  'trading-stock': { 5000: value('trading-stock', 0, 'rates.simplified_limit') },
  'wine-equalisation-tax': { 350000: value('wine-equalisation-tax', 2, 'cap'), 400000: value('wine-equalisation-tax', 0, 'cap') },
  'work-expenses': { 250: value('work-expenses', 14, 'rates.self_education_reduction') },
};

/** A page's title, lead and description: from its front matter in the repository, or from the built page
 * check_site runs this in. */
const stated = (page) => (page.startsWith('---\n')
  ? [...page.split('\n---\n', 1)[0].matchAll(/^(?:title|lead|description): (.*)$/gm)]
  : [...page.matchAll(/<title>([^<]*)<\/title>|<meta name="description" content="([^"]*)"|<p class="lead-note">([^<]*)<\/p>/g)])
  .map(([, ...parts]) => parts.find((part) => part !== undefined));

/** Each page with a worked example, as build_calculator_examples finds them: its id and the text whose
 * figures it states (its title, lead and description, and its llms.txt entry before the example). */
function pages() {
  const entries = read('llms.txt').split('\n');
  return [['calculator_cases', 'business-calculators/'], ['individual_tax_cases', 'individual-tax/'], ['tool_calculator_cases', '']]
    .flatMap(([file, section]) => Object.keys(JSON.parse(read(`_data/${file}.json`))).map((id) => {
      // The 2 standalone tool pages take their own layout, so only their llms.txt entries are read.
      const text = section ? stated(read(`tools/${section}${id}/index.html`)) : [];
      assert.ok(!section || text.length === 3, `tools/${section}${id}/index.html: title, lead and description`);
      const line = entries.findLast((entry) => entry.includes(`](https://duguid.com.au/tools/${section}${id}/): `));
      const example = ` ${EXAMPLES[id]}`;
      assert.ok(line?.endsWith(example), `llms.txt: no entry ending in the worked example for ${id}`);
      return { id, text: [...text, line.slice(0, -example.length)] };
    }));
}

/** The dollar figures in `text`, as numbers: `$3 million` is 3000000. */
function figures(text) {
  return [...text.matchAll(/\$(\d[\d,]*)(\.\d\d)?( million)?/g)]
    .map(([, whole, cents = '', million]) => Number(whole.replaceAll(',', '') + cents) * (million ? 1e6 : 1));
}

test('figures reads amounts, thousands and millions', () => {
  assert.deepEqual(figures('$11.48, $1,000, $500, and $3 million.'), [11.48, 1000, 500, 3000000]);
});

test('a built page states the same title, lead and description as its source', () => {
  assert.deepEqual(stated('<title>T $1</title><meta name="description" content="D $2" /><p class="lead-note">L $3</p>'),
    ['T $1', 'D $2', 'L $3']);
  assert.deepEqual(stated('---\nlayout: calculator\ntitle: "T $1"\nlead: "L $3"\n---\n<p>$4</p>'), ['"T $1"', '"L $3"']);
});

test('each published rule figure is the one its calculator applies', () => {
  const stated = {};
  for (const { id, text } of pages()) {
    const found = [...new Set(text.flatMap(figures))].sort((a, b) => a - b);
    if (found.length) stated[id] = found;
  }
  const bound = Object.fromEntries(Object.entries(FIGURES).map(([id, checks]) => [id, Object.keys(checks).map(Number)
    .sort((a, b) => a - b)]));
  assert.deepEqual(stated, bound, 'a stated figure needs a binding in FIGURES, and a binding a stated figure');
  const wrong = [];
  for (const [id, checks] of Object.entries(FIGURES)) {
    for (const [figure, check] of Object.entries(checks)) {
      let held;
      try {
        held = check(Number(figure));
      } catch (error) {
        held = error.message;
      }
      if (held !== true) wrong.push(`${id} $${figure}: ${held}`);
    }
  }
  assert.deepEqual(wrong, [], 'the engine does not apply these figures');
});
