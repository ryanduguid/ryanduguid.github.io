// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Every dollar figure a calculator page states in its title, heading, lead or description, or its
// llms.txt entry states before the worked example, is a rule figure (a threshold, cap, fee
// or rounding step) the page's engine must apply. Each is bound here to that engine by value,
// label, income year and unit:
// - value: the engine returns exactly it for a boundary case's call, or its answer changes between a
//   cent (or a dollar) below and above it and, at the figure itself, is the answer on the side the
//   page puts the figure ('exceed', 'or less', 'from');
// - label: the words beside every statement of it (its clause, or its whole title, heading, lead,
//   description or llms.txt entry when that states no other figure) match the binding's pattern,
//   and a statement that does not is also reported against each other figure's pattern it matches;
// - income year: each engine call the binding makes is for a year the page states for the figure
//   (in its clause, else its field, else anywhere on the page), where both state one; where its
//   clause or field starts or ends that period ('from 1 July 2026', 'before 1 January 2025',
//   '2021-22 to 2026-27'), the binding must also hold with its engine calls moved into that day's
//   income year on the page's side of the day, and fail with them moved by whole months to the other
//   side, unless the binding records that the figure continues there;
// - unit: '$3 million' is 3000000 and '$3 thousand' 3000.
// Rule figures that are not dollar amounts (cents rates, percentages, day counts, dates) are out of
// scope, as are figures in the page body, its option labels and its faq entries. The worked examples are checked elsewhere: build_calculator_examples renders them from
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

test('published calculator totals match the 3 case registers', () => {
  const total = ['calculator_cases', 'individual_tax_cases', 'tool_calculator_cases']
    .reduce((count, name) => count + Object.keys(JSON.parse(read(`_data/${name}.json`))).length, 0);
  for (const file of ['index.html', 'about/index.html', 'llms.txt']) {
    const claims = [...read(file).matchAll(/(\d+) (?:free Australian |Australian |browser )(?:tax and business )?calculators/g)];
    assert.ok(claims.length, file);
    for (const [, count] of claims) assert.equal(Number(count), total, file);
  }
});
// The individual suites run projections of these engines; the full results carry their rates.
const ENGINES = { concessionalCatchUp, division293Tax, essDiscountAmounts: essDiscount, governmentSuperAmounts,
  lodgmentRequiredCases: lodgmentRequired, pensionMinimumAmounts: pensionMinimum, salaryPackaging, soleTraderSetAside,
  workExpenses };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];
const DAY = 864e5;

const at = (value, path) => path.split('.').reduce((v, key) => v?.[key], value);
const put = (value, path, given) => {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((v, key) => v[key], value)[last] = given;
};
const iso = (time) => new Date(time).toISOString().slice(0, 10);
/** The income year, as its starting calendar year, of an income year ('2026-27') or a day ('2026-07-01'). */
const yearOf = (given) => Number(given.slice(0, 4)) - (given.length > 7 && Number(given.slice(5, 7)) < 7 ? 1 : 0);
const yearLabel = (year) => `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
/** The year's parameters a page's form passes its engine: the form's `data-*` attributes, camel-cased. */
const formYear = (slug) => Object.fromEntries([...read(`_includes/calculators/${slug}.html`).match(/<form [^>]*>/)[0]
  .matchAll(/ data-([\w-]+)="([^"]*)"/g)].map(([, name, given]) => [name.replace(/-(\w)/g, (_, c) => c.toUpperCase()), given]));
/** Form parameters, and engines, a test puts in place of the page's, by page. */
const forms = new Map();
const engines = new Map();
/** The income year an engine input is for: its `year`, or its first date's. */
const incomeYear = (input) => {
  const given = input.year ?? Object.values(input).find((v) => /^\d{4}-\d\d-\d\d$/.test(v));
  return typeof given === 'string' ? yearOf(given) : undefined;
};
/** The income years of the engine calls the current check has made, how many calls it placed by a day (they
 * have a date or a year) and how many of those it changed. */
let years = [];
let placed = 0;
let moves = 0;
/** Where the current check's engine calls go: none, or by the first (or `last`) day of a period the page states. */
let moved;
/** `date` a whole number of calendar months later, on the same day of the month or, where there is none, the last. */
function addMonths(date, months) {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  const [year, month] = [Math.floor(total / 12), total % 12];
  const day = Math.min(Number(date.slice(8)), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  return iso(Date.UTC(year, month, day));
}
/** `input` placed by `day`, its income years moving with its dates. Not `across` it: moved into the income year
 * of `day` by whole years (its earliest date for a first day, latest for a last, else its year), then by the days
 * that put that date on `day` where it would fall before a first day or after a last one. `across` it: moved by
 * the fewest whole months that put its latest date before a first day (earliest after a last), or into the
 * income year before (after) for a year alone. Whole months keep a 'within one month' or a month count as it was;
 * an engine call placed only by its year is in the day's income year, not on the day. */
function move(input, { day, last, across }) {
  const text = JSON.stringify(input);
  const dates = [...text.matchAll(/"(\d{4}-\d\d-\d\d)"/g)].map(([, date]) => date).sort();
  if (!dates.length && !input.year) return input;
  placed += 1;
  const from = Boolean(last) === Boolean(across) ? dates[0] : dates.at(-1);
  let months = 0;
  let days = 0;
  let by;
  if (!from) {
    by = yearOf(day) - yearOf(input.year) + (across ? (last ? 1 : -1) : 0);
  } else if (across) {
    months = 12 * (Number(day.slice(0, 4)) - Number(from.slice(0, 4))) + Number(day.slice(5, 7)) - Number(from.slice(5, 7));
    while (last ? addMonths(from, months) <= day : addMonths(from, months) >= day) months += last ? 1 : -1;
    by = yearOf(addMonths(from, months)) - yearOf(from);
  } else {
    by = yearOf(day) - yearOf(from);
    months = 12 * by;
    const anchor = addMonths(from, months);
    if (last ? anchor > day : anchor < day) days = (Date.parse(day) - Date.parse(anchor)) / DAY;
  }
  const result = text.replace(/"(\d{4}-\d\d-\d\d)"/g, (_, date) => `"${iso(Date.parse(addMonths(date, months)) + days * DAY)}"`)
    .replace(/"(\d{4})-(\d\d)"/g, (whole, start, end) =>
      (Number(end) === (Number(start) + 1) % 100 ? `"${yearLabel(Number(start) + by)}"` : whole));
  if (!across && result !== text) moves += 1;
  return JSON.parse(result);
}
/** The engine's result for boundary case `row` of `slug`, with `patch` paths of its first argument replaced.
 * An engine taking the year's parameters as its second argument gets those the page's form passes it, and
 * its income year is the form's FBT year where the form states one. */
const run = (slug, row, patch = {}) => {
  const { function: name, rows } = CASES[slug];
  const call = structuredClone(rows[row].call);
  for (const [path, given] of Object.entries(patch)) put(call[0], path, given);
  if (moved) call[0] = move(call[0], moved);
  let year = incomeYear(call[0]);
  if (call[1]) {
    const page = { ...formYear(slug), ...forms.get(slug) };
    const keys = Object.keys(call[1]).filter((key) => key in page);
    assert.ok(keys.length, `${slug}: its form passes none of the engine's year parameters`);
    for (const key of keys) call[1][key] = page[key];
    year ??= page.yearEnded ? Number(page.yearEnded) - 1 : undefined;
  }
  years.push(year);
  return (engines.get(slug) ?? ENGINES[name] ?? calculations[rows[row].function ?? name])(...call);
};
/** The figure is what the engine returns at `path`. */
const value = (slug, row, path, patch) => (figure) => Number(at(run(slug, row, patch), path)) === figure;
/** The answer changes between a step (a cent, or a dollar for a whole-dollar field) below and above the figure,
 * entered at `field` as `input(figure)`, and at the figure is the answer on the side `on` ('below' or 'above')
 * names. The answer is `holds(result)`, or without `holds` whether the engine accepts the input or refuses it. */
const edge = (slug, row, field, on, { holds, patch = {}, input = (x) => x, step = 0.01 } = {}) => (figure) => {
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
  const [below, exact, above] = [figure - step, figure, figure + step].map(side);
  return below !== above && exact === (on === 'below' ? below : above);
};
const both = (...checks) => (figure) => checks.every((check) => check(figure));
const positive = (path) => (result) => Number(at(result, path)) > 0;
const partYear = (months) => Number(run('lodgment-required', 1, { residency: { status: 'part_year', months } }).tests.part_year_limit);
const pension = (balance) => run('pension-minimum', 0, { account_balance: String(balance) }).amounts;

// Each figure: [the pattern every statement of it matches, with the figure as # and any other figure as $;
// its value check; true where the day the page starts or ends it is a rule's, and the figure also holds across it].
const FIGURES = {
  'alcohol-excise': {
    350000: [/remission[^.]*cap/, value('alcohol-excise', 0, 'rates.remission_cap',
      { year: '2022-23', 'lines.0.date': '2022-09-01', 'lines.1.date': '2022-10-15' })],
    400000: [/remission[^.]*cap/, value('alcohol-excise', 0, 'rates.remission_cap')],
  },
  'asic-fees': {
    102: [/# within one month|# or \$ late fee tier/, value('asic-fees', 0, 'amount')],
    428: [/# after|\$ or # late fee tier/, value('asic-fees', 3, 'amount')],
  },
  'borrowing-expenses': {
    100: [/the # rule/, edge('borrowing-expenses', 4, 'loans.1.borrowing_expenses', 'below',
      { holds: (r) => r.deduction === r.borrowingExpenses, input: (x) => x - 60 })],
  },
  'concessional-catch-up': {
    500000: [/below a # balance/, edge('concessional-catch-up', 6, 'balance', 'above', { holds: (r) => r.carriesForward })],
  },
  'division-293': {
    250000: [/exceed #|the # threshold/,
      edge('division-293', 4, 'taxable', 'below', { holds: positive('over'), input: (x) => x - 15000, step: 1 })],
  },
  'division-296': {
    3000000: [/(^|15% )above #/, edge('division-296', 2, 'balance', 'below', { holds: (r) => r.liability })],
    // A balance of 1.28 times the threshold has exactly 21.875% of it above the threshold, which rounds half up
    // to 21.88% (s 296-45(3)), and a cent less rounds down, so the share moves at the threshold to the cent.
    10000000: [/(and|10% more) above #/, edge('division-296', 1, 'balance', 'above',
      { holds: (r) => r.veryLargePercentage, input: (x) => 1.28 * x })],
  },
  esic: { 200000: [/# cap|capped at #/, value('esic', 0, 'taxOffset', { amount_paid: '5000000' })] },
  'ess-discount': {
    1000: [/# reduction/, value('ess-discount', 0, 'amounts.reduction')],
    180000: [/income for the test is #/,
      edge('ess-discount', 0, 'income_test.taxable_income', 'below', { holds: positive('amounts.reduction') })],
  },
  'fbt-car-parking': { 11.48: [/# threshold/, edge('fbt-car-parking', 1, 'fee', 'below', { holds: (r) => r.benefit })] },
  'fbt-housing': {
    2000: [/# RFBA threshold/, edge('fbt-housing', 7, 'marketValue', 'below', { holds: (r) => r.rfbaStatus === 'reportable' })],
  },
  'fbt-property': { 1000: [/# (in-house )?reduction/, edge('fbt-property', 1, 'available', 'below')] },
  'fbt-residual': {
    300: [/under # review/, edge('fbt-residual', 5, 'amount', 'above', { holds: (r) => r.minorBenefitStatus === 'review-required' })],
    1000: [/# cap/, edge('fbt-residual', 0, 'available', 'below')],
  },
  'foreign-resident-withholding': {
    750000: [/12\.5% (from|with the) #/, edge('foreign-resident-withholding', 0, 'market_value', 'above',
      { holds: positive('amountPayable'), patch: { acquisition_date: '2024-06-01', year: '2023-24' } })],
  },
  'government-super': {
    10: [/# to \$/, value('government-super', 11, 'amounts.listo')],
    20: [/at least #/, value('government-super', 6, 'amounts.co_contribution')],
    500: [/at most #|\$ to #/,
      both(value('government-super', 0, 'amounts.co_contribution_maximum'), value('government-super', 1, 'amounts.listo'))],
    3000: [/up to #/, value('government-super', 2, 'amounts.spouse_contribution_limit')],
    37000: [/taxable income of #/, edge('government-super', 11, 'taxable_income', 'below',
      { holds: positive('amounts.listo'), patch: { assessable_income: '50000' }, step: 1 })],
    // Both the spouse's income test and the taper of the limit end at the figure.
    40000: [/income under #/, both(...['spouse_contribution_offset', 'spouse_contribution_limit'].map((amount) =>
      edge('government-super', 2, 'spouse_assessable_income', 'above', { holds: positive(`amounts.${amount}`), step: 1 })))],
  },
  // The 2026 rule starts on 1 July 2026 with the $20,000 limit the 2023-24 to 2025-26 rule had.
  'instant-asset-write-off': {
    20000: [/cost limit from the dates, # from/, edge('instant-asset-write-off', 2, 'cost', 'above', { holds: (r) => r.written }), true],
  },
  'lodgment-required': {
    395: [/\$ plus # a month for a part-year resident/, (figure) => partYear(2) - partYear(1) === figure],
    // Under 18, either the other income or the dividends over the figure.
    416: [/# for a person under 18/, both(...['under_18.income_excluding_work', 'dividends_and_franking_credits'].map((field) =>
      edge('lodgment-required', 1, field, 'below', { holds: (r) => r.lodgment_required,
        patch: { taxable_income: '1000', under_18: { income_excluding_work: '0' } } })))],
    13464: [/# plus \$ a month for a part-year resident/, (figure) => partYear(1) - (partYear(2) - partYear(1)) === figure],
    // Dividends, a whole-year resident's taxable income and the cap on a part-year resident's limit
    // (13,464 plus 12 months of 395 is 18,204).
    18200: [/the # threshold/, both(
      edge('lodgment-required', 1, 'taxable_income', 'below', { holds: (r) => r.lodgment_required }),
      edge('lodgment-required', 1, 'dividends_and_franking_credits', 'below',
        { holds: (r) => r.lodgment_required, patch: { taxable_income: '1000' } }),
      (figure) => partYear(12) === figure)],
  },
  'payroll-tax-reconcile': {
    20: [/# shortfall floor/, edge('payroll-tax-reconcile', 3, 'periodic_tax', 'above',
      { holds: positive('adjustment_payable'), input: (x) => 84375 - x })],
  },
  'pension-minimum': {
    5: [/# rounded up/,
      (figure) => Number(pension(600100).minimum_before_rounding) - Number(pension(600099).minimum_payment) === figure],
    10: [/rounding to #|nearest #/,
      (figure) => Number(pension(600100).minimum_payment) - Number(pension(600099).minimum_payment) === figure],
  },
  prepayments: { 1000: [/excluded expenditure under #/, edge('prepayments', 0, 'expenditure', 'above',
    { holds: (r) => r.treatment === 'excluded_expenditure' })] },
  'rd-tax-offset': { 150000000: [/the # cap/, value('rd-tax-offset', 4, 'amounts.capped_base')] },
  'salary-packaging': {
    5000: [/# meal entertainment allowance/, value('salary-packaging', 1, 'mealAllowance')],
    17000: [/(FBT|grossed-up) cap/, value('salary-packaging', 2, 'cap')],
    30000: [/(FBT|grossed-up) cap/, value('salary-packaging', 0, 'cap')],
  },
  'smsf-tax': { 259: [/# (supervisory )?levy/, value('smsf-tax', 0, 'amounts.supervisory_levy')] },
  'sole-trader': { 1000: [/tax offset[^.]*at most #/, value('sole-trader', 1, 'smallBusinessOffset')] },
  'tax-invoice': { 1000: [/the # (recipient )?rule/, edge('tax-invoice', 8, 'lines.0.unit_price', 'above')] },
  'thin-capitalisation': {
    2000000: [/# and assets exemptions|after the #, assets threshold/, edge('thin-capitalisation', 1,
      'associate_inclusive_debt_deductions', 'below', { holds: (r) => r.exempt, patch: { 'debt_deductions.0.amount': '1000000.00' } })],
  },
  'tourist-refund': {
    300: [/the # total|at least # including GST/, edge('tourist-refund', 2, 'items.0.price', 'above', { holds: (r) => r.eligible })],
  },
  'trading-stock': { 5000: [/the # (rule|choice)|change of # or less/, edge('trading-stock', 0, 'estimated_closing_value', 'below',
    { holds: (r) => r.simplifiedAvailable, input: (x) => 40000 + x })] },
  'wine-equalisation-tax': {
    350000: [/producer rebate.*cap/, value('wine-equalisation-tax', 2, 'cap')],
    400000: [/producer rebate.*cap/, value('wine-equalisation-tax', 0, 'cap')],
  },
  'work-expenses': { 250: [/self-education with the # reduction/, value('work-expenses', 14, 'amounts.reduction')] },
};

const FIELDS = /^(?:title|heading|lead|description): (.*)$/gm;
const HEAD_DESCRIPTION = /\sdescription="([^"]*)"/g;
const TAGS = /<title>([^<]*)<\/title>|<meta name="description" content="([^"]*)"|<p class="lead-note">([^<]*)<\/p>|<h1>([^<]*)<\/h1>/g;
/** A page's title, heading, lead and description: from its front matter, or its HTML where it has none there (a
 * standalone tool page, or the built page check_site runs this in). */
const stated = (page) => {
  const [, front = '', body = page] = page.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
  const fields = [...front.matchAll(FIELDS)];
  if (fields.length) return fields.map(([, value]) => value);
  const start = body.indexOf('{% include site-head.html ');
  const end = start === -1 ? -1 : body.indexOf('%}', start);
  const head = end === -1 ? [] : [...body.slice(start, end).matchAll(HEAD_DESCRIPTION)].map(([, value]) => value);
  return [...head, ...[...body.matchAll(TAGS)].map(([, ...parts]) => parts.find((part) => part !== undefined))];
};

/** Each page with a worked example, as build_calculator_examples finds them: its id and the text whose
 * figures it states (its title, heading, lead and description, and its llms.txt entry before the example). */
function pages() {
  const entries = read('llms.txt').split('\n');
  return [['calculator_cases', 'business-calculators/'], ['individual_tax_cases', 'individual-tax/'], ['tool_calculator_cases', '']]
    .flatMap(([file, section]) => Object.keys(JSON.parse(read(`_data/${file}.json`))).map((id) => {
      const html = read(`tools/${section}${id}/index.html`);
      const text = stated(html);
      // A standalone tool page has no front matter, and one of them no lead at all.
      assert.ok(text.length >= (section || html.includes('<p class="lead-note">') ? 4 : 3),
        `tools/${section}${id}/index.html: title, heading, lead and description`);
      const line = entries.findLast((entry) => entry.includes(`](https://duguid.com.au/tools/${section}${id}/): `));
      const example = ` ${EXAMPLES[id]}`;
      assert.ok(line?.endsWith(example), `llms.txt: no entry ending in the worked example for ${id}`);
      return { id, text: [...text, line.slice(0, -example.length)] };
    }));
}

const FIGURE = /\$(\d[\d,]*)(\.\d\d|\.\d)?(?: (thousand|million|billion))?/g;
const UNITS = { thousand: 1e3, million: 1e6, billion: 1e9 };
const amount = ([, whole, decimals = '', unit]) => Number(whole.replaceAll(',', '') + decimals) * (UNITS[unit] ?? 1);
/** The dollar figures in `text`, as numbers: `$3 million` is 3000000. */
const figures = (text) => [...text.matchAll(FIGURE)].map(amount);
/** `text` with its `at`th figure as `#` and the others as `$`. */
const mark = (text, at) => {
  let n = 0;
  return text.replace(FIGURE, () => (n++ === at ? '#' : '$'));
};

const DATED = /\b(from |to |before )?(?:(\d{4})-\d\d\b|(\d{1,2}) ([A-Z][a-z]+) (\d{4}))/g;
/** The first and last days a date or income year covers: open after 'from', and before 'to' or 'before',
 * which ends on the day before. */
function days([, word, income, date, month, calendar]) {
  const [first, last] = income ? [`${income}-07-01`, `${Number(income) + 1}-06-30`]
    : Array(2).fill(iso(Date.UTC(Number(calendar), MONTHS.indexOf(month), Number(date))));
  if (word === 'from ') return [first, null];
  if (word === 'to ') return [null, last];
  return word === 'before ' ? [null, iso(Date.parse(first) - DAY)] : [first, last];
}
/** The smallest period covering `periods`, ignoring unknown ones. */
function span(periods) {
  const known = periods.filter(Boolean);
  if (!known.length) return undefined;
  const firsts = known.map(({ first }) => first).sort();
  const lasts = known.map(({ last }) => last).sort();
  return { first: firsts.includes(null) ? null : firsts[0], last: lasts.includes(null) ? null : lasts.at(-1), ends: [] };
}
/** The period `text` states, from its `first` to its `last` day (null where open), and the `ends` it starts
 * or ends it on (`{ day, last }`): a date after 'from', 'to' or 'before', or the first and last of several. */
function period(text) {
  const found = [...text.matchAll(DATED)];
  if (found.length > 1) {
    const { first, last } = span(found.map(days).map(([from, to]) => ({ first: from ?? to, last: to ?? from })));
    return { first, last, ends: [{ day: first }, { day: last, last: true }] };
  }
  if (!found.length) return undefined;
  const [first, last] = days(found[0]);
  return { first, last, ends: found[0][1] ? [first ? { day: first } : { day: last, last: true }] : [] };
}
/** A period's first and last income years. */
const incomeYears = ({ first, last }) => [first ? yearOf(first) : -Infinity, last ? yearOf(last) : Infinity];

/** Each figure a page states, where it stands: its clause marked for it, its whole field (title, heading, lead,
 * description or llms.txt entry) marked when that states no other figure, the period its clause, else its field,
 * else the page states, and the days its clause, or a field stating one date, starts or ends that period on. A
 * field stating several dates gives the calculator's span, which a figure may cover only part of: the wine
 * equalisation tax page's '$350,000 or $400,000 cap' shares its llms.txt entry's 2023-24 to 2027-28. */
function occurrences({ text }) {
  const onPage = span(text.map(period));
  return text.flatMap((field) => {
    const inField = period(field);
    const fieldEnds = [...field.matchAll(DATED)].length === 1 ? inField.ends : [];
    const whole = figures(field).length === 1 ? mark(field, 0) : '';
    return field.split(/[;:()]|[,.]\s/).flatMap((clause) => {
      const inClause = period(clause);
      return [...clause.matchAll(FIGURE)].map((found, i) => ({ figure: amount(found), clause: mark(clause, i), whole,
        years: inClause ?? inField ?? onPage, ends: inClause?.ends ?? fieldEnds }));
    });
  });
}

/** The check's answer for `figure`, or the error it throws, with its engine calls moved to `to`. */
function checked(check, figure, to) {
  years = [];
  moved = to;
  try {
    return check(figure);
  } catch (error) {
    return error.message;
  } finally {
    moved = undefined;
  }
}

/** What is wrong with page `id`'s figure `key`, stated at `mine`, given its bindings. */
function bindingFaults(id, key, mine, bindings) {
  const [label, check, continues = false] = bindings[key];
  const name = `${id} $${key}`;
  const wrong = [];
  const held = checked(check, Number(key));
  if (held !== true) wrong.push(`${name}: the engine does not apply it (${held})`);
  const engineYears = [...new Set(years)].filter((year) => year !== undefined);
  for (const { years: range, clause } of mine.filter((o) => o.years)) {
    const [first, last] = incomeYears(range);
    const outside = engineYears.filter((year) => year < first || year > last);
    if (outside.length) {
      wrong.push(`${name}: the engine applies it in ${outside.map(yearLabel).join(', ')}, outside the years beside it: '${clause}'`);
    }
  }
  moves = 0;
  let ends = 0;
  for (const end of new Map(mine.flatMap((o) => o.ends).map((end) => [`${end.day}${end.last}`, end])).values()) {
    const where = end.last ? `up to ${end.day}, where the page ends it` : `from ${end.day}, where the page starts it`;
    placed = 0;
    const there = checked(check, Number(key), end);
    if (!placed) continue;
    ends = 1;
    if (there !== true) wrong.push(`${name}: the engine does not apply it ${where} (${there})`);
    const across = `${end.last ? 'after' : 'before'} ${end.day}, where the page ${end.last ? 'ends' : 'starts'} it`;
    if ((checked(check, Number(key), { ...end, across: true }) === true) !== continues) {
      wrong.push(`${name}: the engine ${continues ? 'does not also apply' : 'also applies'} it ${across}`);
    }
  }
  const own = (o) => label.test(o.clause) || label.test(o.whole);
  for (const o of mine.filter((occurrence) => !own(occurrence))) {
    wrong.push(`${name}: does not read as ${label}: '${o.clause}'`);
    for (const [other, [pattern]] of Object.entries(bindings)) {
      if (pattern.source !== label.source && pattern.test(o.clause)) {
        wrong.push(`${name}: reads as the $${other} figure's ${pattern}: '${o.clause}'`);
      }
    }
  }
  const shared = Object.entries(bindings).some(([other, [pattern]]) => other !== key && pattern.source === label.source);
  return { wrong, shared, dated: Number(mine.some((o) => o.years) && engineYears.length > 0), ends, moved: Number(moves > 0) };
}

/** What is wrong with the figures `list` states, and how many are bound by their own label or by a label shared
 * with another figure, on how many pages, with how many checked against an income year and moved to a day the
 * page starts or ends it on. */
function problems(list) {
  const wrong = [];
  const counts = { bound: 0, shared: 0, pages: 0, years: 0, ends: 0, moved: 0 };
  for (const id of Object.keys(FIGURES)) if (!list.some((page) => page.id === id)) wrong.push(`${id}: bound, but no such page`);
  for (const page of list) {
    const found = occurrences(page);
    const bindings = FIGURES[page.id] ?? {};
    for (const figure of new Set(found.map((o) => o.figure))) {
      if (!(figure in bindings)) wrong.push(`${page.id} $${figure}: stated, but has no binding`);
    }
    counts.pages += Number(found.length > 0);
    for (const key of Object.keys(bindings)) {
      const mine = found.filter((o) => o.figure === Number(key));
      if (!mine.length) {
        wrong.push(`${page.id} $${key}: bound, but not stated`);
        continue;
      }
      const result = bindingFaults(page.id, key, mine, bindings);
      wrong.push(...result.wrong);
      counts[result.shared ? 'shared' : 'bound'] += 1;
      counts.years += result.dated;
      counts.ends += result.ends;
      counts.moved += result.moved;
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
/** What is wrong with the published pages whilst `replaced` (`forms` or `engines`) gives page `id` `given`. */
function withFault(replaced, id, given) {
  replaced.set(id, given);
  try {
    return faults(pages());
  } finally {
    replaced.delete(id);
  }
}
/** Engine `name` from `assets/<file>.mjs` with `from` replaced by `to` in its source. */
async function mutant(file, name, from, to) {
  const source = read(`assets/${file}.mjs`);
  assert.ok(source.includes(from), `${file} does not state '${from}'`);
  // A data: module resolves no relative import, so each becomes the file's URL.
  const code = source.replace(from, to)
    .replace(/from '\.\/([\w-]+\.mjs)'/g, (_, imported) => `from '${new URL(`../assets/${imported}`, import.meta.url)}'`);
  // eslint-disable-next-line no-unsanitized/method -- the module is this repository's own engine with one constant changed
  return (await import(`data:text/javascript,${encodeURIComponent(code)}`))[name];
}

test('figures reads amounts, decimals before a unit, thousands and millions', () => {
  assert.deepEqual(figures('$11.48, $1,000, $500, $3 thousand, $3 million, $1.5 million and $0.5 billion.'),
    [11.48, 1000, 500, 3000, 3000000, 1500000, 500000000]);
});

test('period reads a year, a span, and open-ended dates, ending the day before a date after before', () => {
  const read = (text) => {
    const found = period(text);
    return found && [found.first, found.last, incomeYears(found), found.ends.map(({ day, last }) => `${last ? 'to' : 'from'} ${day}`)];
  };
  assert.deepEqual([read('for 2026-27'), read('for 2021-22 to 2026-27'), read('from 1 July 2026'),
    read('before 1 January 2025'), read('before 1 July 2024'), read('to 2021-22'), read('no year')], [
    ['2026-07-01', '2027-06-30', [2026, 2026], []],
    ['2021-07-01', '2027-06-30', [2021, 2026], ['from 2021-07-01', 'to 2027-06-30']],
    ['2026-07-01', null, [2026, Infinity], ['from 2026-07-01']],
    [null, '2024-12-31', [-Infinity, 2024], ['to 2024-12-31']],
    [null, '2024-06-30', [-Infinity, 2023], ['to 2024-06-30']],
    [null, '2022-06-30', [-Infinity, 2021], ['to 2022-06-30']],
    undefined,
  ]);
});

test('a page states its title, heading, lead and description, from its front matter or its HTML', () => {
  assert.deepEqual(stated('<title>T $1</title><meta name="description" content="D $2" /><h1>H $4</h1><p class="lead-note">L $3</p>'),
    ['T $1', 'D $2', 'H $4', 'L $3']);
  assert.deepEqual(stated('---\nlayout: calculator\ntitle: "T $1"\nheading: "H $4"\nlead: "L $3"\n---\n<p>$5</p>'),
    ['"T $1"', '"H $4"', '"L $3"']);
  assert.deepEqual(stated('---\ntool: x\n---\n<title>T $1</title><h1>H $4</h1>'), ['T $1', 'H $4']);
  assert.deepEqual(
    stated('---\ntool: x\n---\n{% include site-head.html title="T $1" description="D 2.7% $2" %}<title>T $1</title><h1>H $4</h1><input title="X $9" />'),
    ['D 2.7% $2', 'T $1', 'H $4'],
  );
});

test('each published rule figure matches its engine by value, label, income year and unit', (t) => {
  const { wrong, counts } = problems(pages());
  t.diagnostic(`${counts.bound} figures bound by value, unit and their own label; ${counts.shared} by value, unit and a `
    + `label they share with another figure on the page; on ${counts.pages} pages; income year compared for `
    + `${counts.years} (for the rest, the page or the engine call states none); ${counts.ends} also checked in the income `
    + `year of the day the page starts or ends them (${counts.moved} with their calls moved there) and across that day`);
  assert.deepEqual(wrong, []);
});

test('swapping the labels of 2 thresholds fails, though the page keeps the same figures', () => {
  const swapped = changed('division-296', '15% above $3 million, 10% more above $10 million',
    '15% above $10 million, 10% more above $3 million');
  assert.deepEqual(inventory(swapped), inventory(pages()));
  assert.deepEqual(faults(swapped), [
    'division-296 $3000000: does not read as /(^|15% )above #/',
    'division-296 $3000000: reads as the $10000000 figure\'s /(and|10% more) above #/',
    'division-296 $10000000: does not read as /(and|10% more) above #/',
    'division-296 $10000000: reads as the $3000000 figure\'s /(^|15% )above #/',
  ]);
});

test('a wrong label fails in any one statement of a figure, though another statement reads correctly', () => {
  assert.deepEqual(faults(changed('foreign-resident-withholding', '12.5% from $750,000 before 1 January 2025, then 15%',
    '15% from $750,000 before 1 January 2025, then 12.5%')),
  ['foreign-resident-withholding $750000: does not read as /12\\.5% (from|with the) #/']);
  assert.deepEqual(faults(changed('asic-fees', 'the $102 or $428 late fee tier', 'the $428 or $102 late fee tier')), [
    'asic-fees $102: does not read as /# within one month|# or \\$ late fee tier/',
    'asic-fees $102: reads as the $428 figure\'s /# after|\\$ or # late fee tier/',
    'asic-fees $428: does not read as /# after|\\$ or # late fee tier/',
    'asic-fees $428: reads as the $102 figure\'s /# within one month|# or \\$ late fee tier/',
  ]);
  assert.deepEqual(faults(changed('fbt-car-parking', 'The $11.48 threshold test', 'The $11.48 cap test')),
    ['fbt-car-parking $11.48: does not read as /# threshold/']);
});

test('moving a figure to a year its engine does not apply it in fails', () => {
  assert.deepEqual(faults(changed('work-expenses', 'education to 2021-22', 'education from 2022-23')),
    ['work-expenses $250: the engine applies it in 2021-22, outside the years beside it',
      'work-expenses $250: the engine does not apply it from 2022-07-01, where the page starts it (prescribed_course is not '
        + 'an input of work-expenses with method self_education in 2022-23.)',
      'work-expenses $250: the engine also applies it before 2022-07-01, where the page starts it']);
});

test('moving the day a page starts or ends a figure on fails where the engine disagrees on either side of it', () => {
  assert.deepEqual(faults(changed('instant-asset-write-off', '$20,000 from 1 July 2026', '$20,000 from 1 July 2019')),
    ['instant-asset-write-off $20000: the engine does not apply it from 2019-07-01, where the page starts it (Choose an '
      + 'income year from 2020-21 to 2026-27.)',
    'instant-asset-write-off $20000: the engine does not also apply it before 2019-07-01, where the page starts it']);
  assert.deepEqual(faults(changed('foreign-resident-withholding', 'before 1 January 2025', 'before 1 January 2026')),
    ['foreign-resident-withholding $750000: the engine does not apply it up to 2025-12-31, where the page ends it (false)']);
  assert.deepEqual(faults(changed('asic-fees', 'fees from 1 July 2026', 'fees from 1 September 2026')),
    ['asic-fees $102: the engine also applies it before 2026-09-01, where the page starts it']);
});

test('changing a figure\'s unit fails', () => {
  assert.deepEqual(faults(changed('division-296', '$10 million', '$10 thousand')), [
    'division-296 $10000: stated, but has no binding',
    'division-296 $10000000: bound, but not stated',
  ]);
});

test('changing a figure fails, in a heading and on a standalone tool page too', () => {
  assert.deepEqual(faults(changed('asic-fees', '$428 after', '$429 after')), ['asic-fees $429: stated, but has no binding']);
  assert.deepEqual(faults(changed('asic-fees', 'ASIC fees calculator', 'ASIC fees calculator: $999 late fee')),
    ['asic-fees $999: stated, but has no binding']);
  assert.deepEqual(faults(changed('depreciation-rates', 'Depreciation rates: ATO', '$999 depreciation rates: ATO')),
    ['depreciation-rates $999: stated, but has no binding']);
});

test('a binding refuses the cent or dollar either side of its figure', () => {
  for (const [id, figure, step] of [['fbt-car-parking', 11.48, 0.01], ['division-293', 250000, 1],
    ['foreign-resident-withholding', 750000, 0.01], ['division-296', 3000000, 0.01], ['division-296', 10000000, 0.01],
    ['asic-fees', 428, 1]]) {
    const check = FIGURES[id][figure][1];
    assert.deepEqual([checked(check, figure - step), checked(check, figure), checked(check, figure + step)],
      [false, true, false], `${id} $${figure}`);
  }
});

test('an engine applying a threshold a cent from the page\'s fails', () => {
  assert.deepEqual(withFault(forms, 'fbt-car-parking', { threshold: '11.47' }),
    ['fbt-car-parking $11.48: the engine does not apply it (false)']);
  assert.deepEqual(withFault(forms, 'division-296', { largeThreshold: '2999999.99' }),
    ['division-296 $3000000: the engine does not apply it (false)']);
  assert.deepEqual(withFault(forms, 'division-296', { veryLargeThreshold: '10000000.01' }),
    ['division-296 $10000000: the engine does not apply it (false)']);
  assert.deepEqual(withFault(forms, 'division-296', { veryLargeThreshold: '9999999.99' }),
    ['division-296 $10000000: the engine does not apply it (false)']);
});

test('an engine whose calculation applies another figure fails, though its result still shows the page\'s elsewhere', async () => {
  for (const [id, name, from, to, figure] of [['smsf-tax', 'smsfTax', 'LEVY = 259n', 'LEVY = 260n', 259],
    ['prepayments', 'prepayments', 'EXCLUDED_BELOW = 100000n', 'EXCLUDED_BELOW = 100100n', 1000],
    ['trading-stock', 'tradingStock', 'LIMIT = 500000n', 'LIMIT = 500100n', 5000],
    ['government-super', 'governmentSuperAmounts', 'SPOUSE_LIMIT = 40000n', 'SPOUSE_LIMIT = 39999n', 40000]]) {
    assert.deepEqual(withFault(engines, id, await mutant(id, name, from, to)),
      [`${id} $${figure}: the engine does not apply it (false)`], id);
  }
});
