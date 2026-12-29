// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { periodOf, australianToday, toTabSeparated } from '../assets/rate-tables.mjs';
import { foreignIncomeConversion, foreignIncomeConversionResult } from '../assets/foreign-income-conversion.mjs';
import { code as refusal } from './form-fields.mjs';

// A foreign amount translated at a rate the person states (ITAA 1997 s 960-50(6) item 6(b), the day it is derived):
// NZ$1,000 at 1.1 NZD to A$1 is A$909.0909..., A$909.09 to the cent.
test('a stated exchange rate translates a foreign amount and each malformed item is refused with its code', () => {
  const item = { kind: 'ordinary_income', currency: 'NZD', amount: '1000', rate: '1.1', basis: 'specific', rate_source: 'RBA',
    derived: '2024-03-01', rate_date: '2024-03-01' };
  const convert = (change, extra = {}) => foreignIncomeConversion({ year: '2023-24', items: [{ ...item, ...change }], ...extra });
  assert.equal(convert({}).items[0].aud, 909.09);
  for (const key of ['amount', 'rate', 'derived', 'rate_date', 'currency']) {
    const rest = Object.fromEntries(Object.entries(item).filter(([name]) => name !== key));
    assert.equal(refusal(() => foreignIncomeConversion({ year: '2023-24', items: [rest] })), 'input.missing_field', key);
  }
  // An amount must be text of at most 32 characters, spaces included.
  assert.equal(refusal(() => convert({ amount: 1000 })), 'input.amount_invalid');
  assert.equal(refusal(() => convert({ amount: '1000'.padStart(33) })), 'input.amount_invalid');
  assert.equal(convert({ amount: '1000'.padStart(32) }).items[0].aud, 909.09);
  for (const kind of [6, ['ordinary_income'], { toString: () => 'ordinary_income' }]) {
    assert.equal(refusal(() => convert({ kind })), 'foreign_income_conversion.kind_invalid');
  }
  assert.equal(refusal(() => convert({}, { extra: 1 })), 'input.field_unknown');
  // The page's form refuses a kind it does not list before it reads any date.
  const form = new Map(Object.entries({ 'fx-kind': 'gift', 'fx-year': '2023-24', 'fx-currency': 'nzd', 'fx-amount': '1000', 'fx-rate': '1.1',
    'fx-source': 'RBA', 'fx-basis': 'specific', 'fx-rate-date': '2024-03-01' }));
  assert.equal(refusal(() => foreignIncomeConversionResult((name) => form.get(name) ?? '', String)), 'foreign_income_conversion.kind_invalid');
  // A refusal of the rate's dates drops the command's names and marks the field.
  const page = (change) => () => foreignIncomeConversionResult((name) => ({ ...Object.fromEntries(form), 'fx-kind': 'ordinary_income', 'fx-derived': '2024-03-01', ...change })[name] ?? '', String); // eslint-disable-line security/detect-object-injection -- name is one of the form's own fields
  const period = ' (an average is of the rates during a period not exceeding 12 months, used for amounts relating to that period).';
  assert.throws(page({ 'fx-basis': 'average', 'fx-from': '2024-03-02', 'fx-to': '2024-03-01' }),
    { message: `The last day of the averaging period is before its first day${period}`, field: 'fx-to' });
  assert.throws(page({ 'fx-basis': 'average', 'fx-from': '2023-01-01', 'fx-to': '2024-03-01' }),
    { message: `The averaging period is longer than 12 months${period}`, field: 'fx-to' });
  // The amount is received, so translated, on 1 March: a period that starts after that starts too late, and one that ends before it ends too early.
  const missed = { message: `The averaging period does not contain the day the amount is translated on${period}` };
  assert.throws(page({ 'fx-basis': 'average', 'fx-derived': '2024-03-20', 'fx-received': '2024-03-01', 'fx-from': '2024-03-02', 'fx-to': '2024-03-31' }), { ...missed, field: 'fx-from' });
  assert.throws(page({ 'fx-basis': 'average', 'fx-from': '2024-02-01', 'fx-to': '2024-02-29' }), { ...missed, field: 'fx-to' });
  for (const [kind, day, words] of [['ordinary_income', 'fx-derived', 'ordinary income'], ['statutory_income', 'fx-included', 'statutory income'],
    ['deduction', 'fx-deductible', 'a deduction'], ['depreciating_asset_cost', 'fx-held', 'a depreciating asset’s cost'], ['cgt_event', 'fx-event', 'a CGT amount'],
    ['foreign_tax_paid', 'fx-tax-paid', 'foreign income tax paid']]) {
    assert.throws(page({ 'fx-kind': kind, [day]: '2024-03-01', 'fx-rate-date': '2024-03-02' }), { field: 'fx-rate-date',
      message: `The rate is for 2024-03-02, but the rule for ${words} translates at the rate applicable on 2024-03-01. State that day's rate, or an average rate.` });
  }
});

test('row headers map to the dates they cover', () => {
  assert.deepEqual(periodOf('2026-27'), ['2026-07-01', '2027-06-30']);
  assert.deepEqual(periodOf('1999-00'), ['1999-07-01', '2000-06-30']);
  assert.deepEqual(periodOf('31 March 2027'), ['2026-04-01', '2027-03-31']);
  assert.deepEqual(periodOf('1 July 2024 to 30 June 2025'), ['2024-07-01', '2025-06-30']);
  assert.deepEqual(periodOf(' 1 July 2025\n onwards '), ['2025-07-01', '9999-12-31']);
});

test('headers in no known form mark nothing', () => {
  for (const label of ['2026-28', '2026', '30 June 2027', '1 Juli 2025 onwards', 'Income year']) {
    assert.equal(periodOf(label), null, label);
  }
});

test('today is the Canberra date, not the reader clock', () => {
  // 30 June 2026 at 14:30 UTC is 1 July 2026 at 00:30 in Canberra.
  assert.equal(australianToday(new Date('2026-06-30T14:30:00Z')), '2026-07-01');
  assert.equal(australianToday(new Date('2026-06-30T13:59:00Z')), '2026-06-30');
  // Daylight saving: 31 March 2027 at 13:30 UTC is 1 April 2027 at 00:30 AEDT.
  assert.equal(australianToday(new Date('2027-03-31T13:30:00Z')), '2027-04-01');
});

test('copied rows paste one value per cell', () => {
  assert.equal(
    toTabSeparated([['Income year', 'Car limit'], ['2026-27', '$69,883'], ['A\tsplit\n cell', ' x ']]),
    'Income year\tCar limit\n2026-27\t$69,883\nA split cell\tx',
  );
});

test('every rate table row header on a page loading the script is in a known form', () => {
  const pages = readdirSync('rates', { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(`rates/${entry.name}/index.html`))
    .map((entry) => `rates/${entry.name}/index.html`)
    // A source page sets the flag; the layout turns it into the script on a rendered page.
    .filter((page) => /\/assets\/rate-tables\.mjs|^rate_figures: true$/m.test(readFileSync(page, 'utf8')));
  assert.ok(pages.length >= 6, `expected the 6 rate pages, found ${pages.length}`);
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    // Attribute order and quoting vary, so match the way the browser reads them.
    const tables = [...html.matchAll(/<table\b[^>]*\brate-figures\b[^>]*>([\s\S]*?)<\/table>/g)];
    assert.ok(tables.length > 0, `${page} has no rate table`);
    for (const [, table] of tables) {
      const body = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/.exec(table)?.[1] ?? '';
      // The script reads each header's text, so markup inside a header is dropped here too.
      for (const [, cell] of body.matchAll(/<th\b[^>]*\bscope\s*=\s*["']?row\b[^>]*>([\s\S]*?)<\/th>/g)) {
        const label = cell.split(/<[^>]*>/).join('');
        assert.notEqual(periodOf(label), null, `${page}: ${label}`);
      }
    }
  }
});

// SIC is the base interest rate plus 3 points and GIC the base plus 7 (Taxation Administration Act 1953, Schedule 1, s 280-105, and s 8AAD).
test('the pages that state a SIC rate give the latest GIC rate less 4 points', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\s+/g, ' '); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed pages of this repository
  const [names, ...rows] = readFileSync(new URL('../rates/general-interest-charge/general-interest-charge-rates.csv', import.meta.url), 'utf8') // eslint-disable-line security/detect-non-literal-fs-filename -- a fixed file of this repository
    .trim().split(/\r?\n/).map((line) => line.split(','));
  const [now, before] = rows.map((cells) => {
    const row = Object.fromEntries(names.map((name, i) => [name, cells[i]])); // eslint-disable-line security/detect-object-injection -- the index comes from the map over the header
    const annual = Math.round(Number(row.annual_rate_percent) * 100) - 400;
    const year = Number(row.quarter_start.slice(0, 4));
    const start = new Date(`${row.quarter_start}T00:00:00Z`);
    const month = (date) => date.toLocaleDateString('en-AU', { month: 'long', timeZone: 'UTC' });
    return {
      annual: `${(annual / 100).toFixed(2)}%`,
      daily: `${(annual / 100 / (year % 4 === 0 ? 366 : 365)).toFixed(8)}%`,
      quarter: `${month(start)} to ${month(new Date(`${row.quarter_end}T00:00:00Z`))} ${year}`,
    };
  });
  assert.deepEqual([now.annual, now.daily, before.annual, before.daily], ['7.93%', '0.02172603%', '7.51%', '0.02057534%'], 'as the ATO lists them');
  const page = read('rates/general-interest-charge/index.html');
  assert.ok(page.includes(`<strong>${now.annual} a year (${now.daily} a day) for ${now.quarter}.</strong>`));
  assert.ok(page.includes(`For ${before.quarter} the rate was ${before.annual} a year (${before.daily} a day). The SIC rate`));
  assert.ok(read('rates/index.html').includes(`shortfall interest charge (SIC) is 4 points lower, at ${now.annual}.`));
  assert.ok(read('_includes/calculators/ato-penalties-interest.html').includes(`(${now.annual} a year for ${now.quarter})`));
});

// Excel reads a CSV as UTF-8 only where the file starts with the marker EF BB BF.
test('the Ozzit function index and the daily calendar open in Excel with every character right', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url)); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed files of this repository
  const { tag } = JSON.parse(read('scripts/release_record.json')).components.ozzit.documented;
  assert.match(read(`assets/ozzit-functions-${tag}.csv`).toString('utf8'), /^\uFEFFfunction,.*\noz\.\w+λ,/);
  assert.ok(read('tools/payday-super/business-days/payday-super-business-days-v2.csv').every((byte) => byte < 128));
});
