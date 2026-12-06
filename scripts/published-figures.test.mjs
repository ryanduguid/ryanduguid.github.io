// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Every dollar figure a calculator page states in its title, lead or description, or its
// llms.txt entry states before the worked example, is a rule figure (a threshold, cap, fee
// or rounding step) the page's engine must apply. Each is bound here to that engine by value,
// label, income year and unit:
// - value: the engine returns it for a boundary case's call, or its answer changes a cent (or a
//   dollar) either side of it;
// - label: the words the page puts beside it (its clause, or its whole sentence when that states
//   no other figure) match the binding's pattern, and no other figure's pattern on the page;
// - income year: each engine call the binding makes is for a year the page states for the figure
//   (in its clause, else its sentence, else anywhere on the page), where both state one;
// - unit: '$3 million' is 3000000 and '$3 thousand' 3000.
// A figure without a label pattern is checked by value and income year only (inventory only).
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
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];

const at = (value, path) => path.split('.').reduce((v, key) => v?.[key], value);
const put = (value, path, given) => {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((v, key) => v[key], value)[last] = given;
};
/** The year's parameters a page's form passes its engine: the form's `data-*` attributes, camel-cased. */
const formYear = (slug) => Object.fromEntries([...read(`_includes/calculators/${slug}.html`).match(/<form [^>]*>/)[0]
  .matchAll(/ data-([\w-]+)="([^"]*)"/g)].map(([, name, given]) => [name.replace(/-(\w)/g, (_, c) => c.toUpperCase()), given]));
/** The income year (as its starting calendar year) an engine input is for: its `year`, or its first date's. */
const incomeYear = (input) => {
  const given = input.year ?? Object.values(input).find((v) => /^\d{4}-\d\d-\d\d$/.test(v));
  if (typeof given !== 'string') return undefined;
  return Number(given.slice(0, 4)) - (given.length > 7 && Number(given.slice(5, 7)) < 7 ? 1 : 0);
};
/** The income years of the engine calls the current check has made. */
let years = [];
/** The engine's result for boundary case `row` of `slug`, with `patch` paths of its first argument replaced.
 * An engine taking the year's parameters as its second argument gets those the page's form passes it. */
const run = (slug, row, patch = {}) => {
  const { function: name, rows } = CASES[slug];
  const call = structuredClone(rows[row].call);
  for (const [path, given] of Object.entries(patch)) put(call[0], path, given);
  if (call[1]) {
    const page = formYear(slug);
    const keys = Object.keys(call[1]).filter((key) => key in page);
    assert.ok(keys.length, `${slug}: its form passes none of the engine's year parameters`);
    for (const key of keys) call[1][key] = page[key];
  }
  years.push(incomeYear(call[0]));
  return (ENGINES[name] ?? calculations[rows[row].function ?? name])(...call);
};
/** The figure is what the engine returns at `path`. */
const value = (slug, row, path, patch) => (figure) => Number(at(run(slug, row, patch), path)) === figure;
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

// Each figure: [the pattern its label matches, with the figure as # and any other figure as $; its value check].
const FIGURES = {
  'alcohol-excise': {
    350000: [/remission[^.]*cap/, value('alcohol-excise', 0, 'rates.remission_cap',
      { year: '2022-23', 'lines.0.date': '2022-09-01', 'lines.1.date': '2022-10-15' })],
    400000: [/remission[^.]*cap/, value('alcohol-excise', 0, 'rates.remission_cap')],
  },
  'asic-fees': { 102: [/# within one month/, value('asic-fees', 0, 'amount')], 428: [/# after/, value('asic-fees', 3, 'amount')] },
  'borrowing-expenses': {
    100: [/the # rule/, edge('borrowing-expenses', 4, 'loans.1.borrowing_expenses', (r) => r.deduction === r.borrowingExpenses,
      { input: (x) => x - 60 })],
  },
  'concessional-catch-up': { 500000: [/below a # balance/, edge('concessional-catch-up', 6, 'balance', (r) => r.carriesForward)] },
  'division-293': {
    250000: [/exceed #|the # threshold/,
      edge('division-293', 4, 'taxable', positive('over'), { input: (x) => x - 15000, step: 1 })],
  },
  'division-296': {
    3000000: [/15% above #/, edge('division-296', 2, 'balance', (r) => r.liability)],
    // The share of a balance of twice the threshold above it is half.
    10000000: [/10% more above #/,
      (figure) => run('division-296', 1, { balance: String(2 * figure) }).veryLargePercentage === 50],
  },
  esic: { 200000: [/# cap|capped at #/, value('esic', 0, 'taxOffset', { amount_paid: '5000000' })] },
  'ess-discount': {
    1000: [/# reduction/, value('ess-discount', 0, 'rates.reduction_cap')],
    180000: [/income for the test is #/, value('ess-discount', 0, 'rates.income_test_limit')],
  },
  'fbt-car-parking': { 11.48: [/# threshold/, edge('fbt-car-parking', 1, 'fee', (r) => r.benefit)] },
  'fbt-property': { 1000: [/# (in-house )?reduction/, edge('fbt-property', 1, 'available')] },
  'foreign-resident-withholding': {
    750000: [/12\.5% (from|with the) #/, edge('foreign-resident-withholding', 0, 'market_value', positive('amountPayable'),
      { patch: { acquisition_date: '2024-06-01', year: '2023-24' } })],
  },
  'government-super': {
    10: [/# to \$/, value('government-super', 11, 'amounts.listo')],
    20: [/at least #/, value('government-super', 6, 'amounts.co_contribution')],
    500: [/at most #|\$ to #/,
      both(value('government-super', 0, 'amounts.co_contribution_maximum'), value('government-super', 1, 'amounts.listo'))],
    3000: [/up to #/, value('government-super', 2, 'amounts.spouse_contribution_limit')],
    37000: [/taxable income of #/, edge('government-super', 11, 'taxable_income', positive('amounts.listo'),
      { patch: { assessable_income: '50000' }, step: 1 })],
    40000: [/income under #/, edge('government-super', 2, 'spouse_assessable_income', positive('amounts.spouse_contribution_limit'),
      { step: 1 })],
  },
  'instant-asset-write-off': { 20000: [/cost limit.*# from/, value('instant-asset-write-off', 2, 'rates.cost_limit')] },
  'lodgment-required': {
    395: [/\$ plus # a month for a part-year resident/, (figure) => partYear(2) - partYear(1) === figure],
    416: [/# for a person under 18/, edge('lodgment-required', 1, 'under_18.income_excluding_work', (r) => r.lodgment_required,
      { patch: { taxable_income: '1000', under_18: { income_excluding_work: '0' } } })],
    13464: [/# plus \$ a month for a part-year resident/, (figure) => partYear(1) - (partYear(2) - partYear(1)) === figure],
    18200: [/the # threshold/, edge('lodgment-required', 1, 'taxable_income', (r) => r.lodgment_required)],
  },
  'payroll-tax-reconcile': {
    20: [/# shortfall floor/, edge('payroll-tax-reconcile', 3, 'periodic_tax', positive('adjustment_payable'), { input: (x) => 84375 - x })],
  },
  'pension-minimum': {
    5: [/# rounded up/,
      (figure) => Number(pension(600100).minimum_before_rounding) - Number(pension(600099).minimum_payment) === figure],
    10: [/rounding to #|nearest #/,
      (figure) => Number(pension(600100).minimum_payment) - Number(pension(600099).minimum_payment) === figure],
  },
  prepayments: { 1000: [/excluded expenditure under #/, value('prepayments', 0, 'rates.excluded_below')] },
  'rd-tax-offset': { 150000000: [/the # cap/, value('rd-tax-offset', 4, 'amounts.capped_base')] },
  'salary-packaging': {
    5000: [/# meal entertainment allowance/, value('salary-packaging', 1, 'mealAllowance')],
    17000: [/(FBT|grossed-up) cap/, value('salary-packaging', 2, 'cap')],
    30000: [/(FBT|grossed-up) cap/, value('salary-packaging', 0, 'cap')],
  },
  'smsf-tax': { 259: [/# (supervisory )?levy/, value('smsf-tax', 0, 'rates.levy')] },
  'sole-trader': { 1000: [/tax offset.*at most #/, value('sole-trader', 1, 'smallBusinessOffset')] },
  'tax-invoice': { 1000: [/the # (recipient )?rule/, edge('tax-invoice', 8, 'lines.0.unit_price')] },
  'thin-capitalisation': {
    2000000: [/# and assets exemptions/, edge('thin-capitalisation', 1, 'associate_inclusive_debt_deductions', (r) => r.exempt,
      { patch: { 'debt_deductions.0.amount': '1000000.00' } })],
  },
  'tourist-refund': { 300: [/the # total|at least # including GST/, edge('tourist-refund', 2, 'items.0.price', (r) => r.eligible)] },
  'trading-stock': { 5000: [/the # (rule|choice)|change of # or less/, value('trading-stock', 0, 'rates.simplified_limit')] },
  'wine-equalisation-tax': {
    350000: [/producer rebate.*cap/, value('wine-equalisation-tax', 2, 'cap')],
    400000: [/producer rebate.*cap/, value('wine-equalisation-tax', 0, 'cap')],
  },
  'work-expenses': { 250: [/self-education with the # reduction/, value('work-expenses', 14, 'rates.self_education_reduction')] },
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

const FIGURE = /\$(\d[\d,]*)(\.\d\d)?(?: (thousand|million|billion))?/g;
const UNITS = { thousand: 1e3, million: 1e6, billion: 1e9 };
const amount = ([, whole, cents = '', unit]) => Number(whole.replaceAll(',', '') + cents) * (UNITS[unit] ?? 1);
/** The dollar figures in `text`, as numbers: `$3 million` is 3000000. */
const figures = (text) => [...text.matchAll(FIGURE)].map(amount);
/** `text` with its `at`th figure as `#` and the others as `$`. */
const mark = (text, at) => {
  let n = 0;
  return text.replace(FIGURE, () => (n++ === at ? '#' : '$'));
};

const DATED = /\b(from |to |before )?(?:(\d{4})-\d\d\b|\d{1,2} ([A-Z][a-z]+) (\d{4}))/g;
/** The income years `text` states, as [first, last] starting calendar years: a year, the span of several,
 * or open-ended after 'from' and before 'to' or 'before'. */
function period(text) {
  const found = [...text.matchAll(DATED)].map(([, word, income, month, calendar]) =>
    [word, income ? Number(income) : Number(calendar) - (MONTHS.indexOf(month) < 6 ? 1 : 0)]);
  if (found.length > 1) return span(found.map(([, year]) => [year, year]));
  if (!found.length) return undefined;
  const [[word, year]] = found;
  return [word && word !== 'from ' ? -Infinity : year, word === 'from ' ? Infinity : year];
}
/** The smallest period covering `periods`, ignoring unknown ones. */
function span(periods) {
  const known = periods.filter(Boolean);
  return known.length ? [Math.min(...known.map(([first]) => first)), Math.max(...known.map(([, last]) => last))] : undefined;
}

/** Each figure a page states, where it stands: its clause marked for it, its whole sentence marked when that
 * states no other figure, and the income years its clause, else its sentence, else the page states. */
function occurrences({ text }) {
  const onPage = span(text.map(period));
  return text.flatMap((sentence) => {
    const inSentence = period(sentence) ?? onPage;
    const whole = figures(sentence).length === 1 ? mark(sentence, 0) : '';
    return sentence.split(/[;:()]|[,.]\s/).flatMap((clause) => [...clause.matchAll(FIGURE)].map((found, i) =>
      ({ figure: amount(found), clause: mark(clause, i), whole, years: period(clause) ?? inSentence })));
  });
}

/** What is wrong with the figures `list` states, and how many are bound by label, by a label shared with another
 * figure, or by value only, on how many pages, with how many checked against an income year. */
function problems(list) {
  const wrong = [];
  const counts = { bound: 0, shared: 0, inventory: 0, pages: 0, years: 0 };
  for (const id of Object.keys(FIGURES)) if (!list.some((page) => page.id === id)) wrong.push(`${id}: bound, but no such page`);
  for (const page of list) {
    const found = occurrences(page);
    const bindings = FIGURES[page.id] ?? {};
    for (const figure of new Set(found.map((o) => o.figure))) {
      if (!(figure in bindings)) wrong.push(`${page.id} $${figure}: stated, but has no binding`);
    }
    counts.pages += Number(found.length > 0);
    for (const [key, [label, check]] of Object.entries(bindings)) {
      const figure = Number(key);
      const mine = found.filter((o) => o.figure === figure);
      if (!mine.length) {
        wrong.push(`${page.id} $${figure}: bound, but not stated`);
        continue;
      }
      years = [];
      let held;
      try {
        held = check(figure);
      } catch (error) {
        held = error.message;
      }
      if (held !== true) wrong.push(`${page.id} $${figure}: the engine does not apply it (${held})`);
      const engineYears = [...new Set(years)].filter((year) => year !== undefined);
      const dated = mine.filter((o) => o.years);
      for (const { years: [first, last], clause } of dated) {
        const outside = engineYears.filter((year) => year < first || year > last);
        if (outside.length) {
          wrong.push(`${page.id} $${figure}: the engine applies it in ${outside.map((year) => `${year}-${String(year + 1).slice(2)}`)
            .join(', ')}, outside the years beside it: '${clause}'`);
        }
      }
      counts.years += Number(dated.length > 0 && engineYears.length > 0);
      if (!label) {
        counts.inventory += 1;
        continue;
      }
      const own = (o) => label.test(o.clause) || label.test(o.whole);
      if (!mine.some(own)) wrong.push(`${page.id} $${figure}: no occurrence reads as ${label}`);
      const others = Object.entries(bindings).filter(([other, [pattern]]) => other !== key && pattern);
      for (const o of mine.filter((occurrence) => !own(occurrence))) {
        for (const [other, [pattern]] of others) {
          if (pattern.source !== label.source && pattern.test(o.clause)) {
            wrong.push(`${page.id} $${figure}: reads as the $${other} figure's ${pattern}: '${o.clause}'`);
          }
        }
      }
      counts[others.some(([, [pattern]]) => pattern.source === label.source) ? 'shared' : 'bound'] += 1;
    }
  }
  return { wrong, counts };
}

/** All pages, with `from` replaced by `to` in page `id`'s text. */
function changed(id, from, to) {
  return pages().map((page) => {
    if (page.id !== id) return page;
    const text = page.text.map((part) => part.replace(from, to));
    assert.notDeepEqual(text, page.text, `${id} does not state '${from}'`);
    return { ...page, text };
  });
}
/** Each page's set of figures, all the check compared before labels and years were bound. */
const inventory = (list) => list.map(({ id, text }) => [id, [...new Set(text.flatMap(figures))].sort((a, b) => a - b)]);
/** What is wrong with `list`, without the clause quoted (a built page's text and its source's differ in quoting). */
const faults = (list) => problems(list).wrong.map((fault) => fault.replace(/: '.*'$/, ''));

test('figures reads amounts, thousands and millions', () => {
  assert.deepEqual(figures('$11.48, $1,000, $500, $3 thousand and $3 million.'), [11.48, 1000, 500, 3000, 3000000]);
});

test('period reads a year, a span, and open-ended dates', () => {
  assert.deepEqual([period('for 2026-27'), period('for 2021-22 to 2026-27'), period('from 1 July 2026'),
    period('before 1 January 2025'), period('to 2021-22'), period('no year')],
  [[2026, 2026], [2021, 2026], [2026, Infinity], [-Infinity, 2024], [-Infinity, 2021], undefined]);
});

test('a built page states the same title, lead and description as its source', () => {
  assert.deepEqual(stated('<title>T $1</title><meta name="description" content="D $2" /><p class="lead-note">L $3</p>'),
    ['T $1', 'D $2', 'L $3']);
  assert.deepEqual(stated('---\nlayout: calculator\ntitle: "T $1"\nlead: "L $3"\n---\n<p>$4</p>'), ['"T $1"', '"L $3"']);
});

test('each published rule figure matches its engine by value, label, income year and unit', (t) => {
  const { wrong, counts } = problems(pages());
  t.diagnostic(`${counts.bound} figures bound by value, unit and their own label; ${counts.shared} by value, unit and a `
    + `label they share with another figure on the page; ${counts.inventory} inventory only (no label); on `
    + `${counts.pages} pages; income year compared for ${counts.years} (for the rest, the page or the engine call `
    + 'states none)');
  assert.deepEqual(wrong, []);
});

test('swapping the labels of 2 thresholds fails, though the page keeps the same figures', () => {
  const swapped = changed('division-296', '15% above $3 million, 10% more above $10 million',
    '15% above $10 million, 10% more above $3 million');
  assert.deepEqual(inventory(swapped), inventory(pages()));
  assert.deepEqual(faults(swapped), [
    'division-296 $3000000: no occurrence reads as /15% above #/',
    'division-296 $3000000: reads as the $10000000 figure\'s /10% more above #/',
    'division-296 $10000000: no occurrence reads as /10% more above #/',
    'division-296 $10000000: reads as the $3000000 figure\'s /15% above #/',
  ]);
});

test('moving a figure to a year its engine does not apply it in fails', () => {
  assert.deepEqual(faults(changed('work-expenses', 'education to 2021-22', 'education from 2022-23')),
    ['work-expenses $250: the engine applies it in 2021-22, outside the years beside it']);
});

test('changing a figure\'s unit fails', () => {
  assert.deepEqual(faults(changed('division-296', '$10 million', '$10 thousand')), [
    'division-296 $10000: stated, but has no binding',
    'division-296 $10000000: bound, but not stated',
  ]);
});

test('changing a figure fails', () => {
  assert.deepEqual(faults(changed('asic-fees', '$428 after', '$429 after')),
    ['asic-fees $429: stated, but has no binding', 'asic-fees $428: no occurrence reads as /# after/']);
});
