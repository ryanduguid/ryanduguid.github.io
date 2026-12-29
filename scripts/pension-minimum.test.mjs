// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The pension minimum page against the ATO's 'Income stream (pension) rules and payments' (last updated
// 30 April 2026, read 24 November 2026), SISR Schedule 7, and the `pension-minimum` command of
// ryanduguid/australian-accounting on every case of its differential fixture.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { code } from './form-fields.mjs';
import { PENSION_MINIMUM_YEARS, pensionMinimum, pensionMinimumFormInput, pensionMinimumResult } from '../assets/pension-minimum.mjs';

const fixture = createRequire(import.meta.url)('./pension-minimum-engine-differential.json');
// Every runner (check_site, mutation-check and `node --test scripts/`) starts in the site's root.
const page = readFileSync('_includes/calculators/pension-minimum.html', 'utf8');
const aud = (v) => v.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
/** A form's value reader over the given fields. */
const ask = (fields) => (name) => new Map(Object.entries(fields)).get(name) ?? '';
const minimum = (year, balance, age, days) => pensionMinimum({ account_balance: balance, age, days, year, scope_confirmed: true }).amounts;

test('the page agrees with the australian-accounting command on every differential case', () => {
  for (const c of fixture.cases) {
    let got;
    try {
      const r = pensionMinimum(c.call);
      got = { amounts: r.amounts, rates: r.rates };
    } catch (error) {
      if (!error.code) throw error;
      got = { refused: error.code };
    }
    assert.deepEqual(got, c.refused ? { refused: c.refused } : { amounts: c.amounts, rates: c.rates }, c.source);
  }
  assert.equal(fixture.cases.length, 1847);
  assert.ok(page.includes('agrees with the command on 1,847 test cases'));
});

test('the factors, the first year, the last 30 days and rounding to $10', () => {
  // Each band's factor on $100,000 held all year (2023-24 onwards).
  assert.deepEqual([64, 65, 74, 75, 80, 85, 90, 95].map((age) => minimum('2025-26', '100000', age, 365).minimum_payment),
    ['4000.00', '5000.00', '5000.00', '6000.00', '7000.00', '9000.00', '11000.00', '14000.00']);
  // The ATO's Thavi: $250,000 at 66 from 1 January, 181 days; at 2024-25's 5%, $6,198.63 paid as $6,200.
  assert.deepEqual(minimum('2024-25', '250000', 66, 181), { account_balance_used: '250000.00', minimum_before_rounding: '6198.63', minimum_payment: '6200.00' });
  assert.equal(minimum('2025-26', '250000', 66, 30).minimum_payment, '0.00');
  assert.equal(minimum('2025-26', '250000', 66, 31).minimum_payment, '1060.00');
  assert.deepEqual([minimum('2025-26', '100125', 60, 365).minimum_payment, minimum('2025-26', '100124.99', 60, 365).minimum_payment], ['4010.00', '4000.00']);
  assert.equal(minimum('2027-28', '300000', 80, 366).minimum_payment, '21000.00');
  assert.equal(code(() => minimum('2026-27', '300000', 80, 366)), 'input.day_count_invalid');
  assert.equal(code(() => minimum('2026-27', '1e3', 80, 365)), 'input.decimal_unreadable');
  assert.equal(code(() => minimum('2026-27', 'Infinity', 80, 365)), 'input.amount_invalid');
  assert.equal(code(() => minimum('2026-27', '1000', '80', 365)), 'input.age_invalid');
});

test('a negative zero balance keeps its sign, except in the nil of the last 30 days', () => {
  const zero = (days, balance = '-0') => pensionMinimum({ account_balance: balance, age: 70, days, year: '2025-26', scope_confirmed: true,
    transition_to_retirement: true }).amounts;
  assert.deepEqual(zero(365), { account_balance_used: '-0.00', minimum_before_rounding: '-0.00', minimum_payment: '-0.00', maximum_payment: '-0.00' });
  assert.deepEqual(zero(200, '-0.0'), zero(365));
  assert.deepEqual(zero(30), { account_balance_used: '-0.00', minimum_before_rounding: '0.00', minimum_payment: '0.00', maximum_payment: '-0.00' });
  assert.deepEqual(zero(365, '0'), { account_balance_used: '0.00', minimum_before_rounding: '0.00', minimum_payment: '0.00', maximum_payment: '0.00' });
  assert.ok(fixture.cases.filter((c) => c.source.startsWith('seeded negative zero')).length > 200);
});

test('a transition to retirement income stream adds the 10% maximum, down to the cent and not pro-rated', () => {
  const ttr = (balance, days, flag = true) => pensionMinimum({ account_balance: balance, age: 62, days, year: '2025-26', scope_confirmed: true,
    transition_to_retirement: flag });
  assert.deepEqual(ttr('400000.00', 181).amounts, { account_balance_used: '400000.00', minimum_before_rounding: '7934.25', minimum_payment: '7930.00',
    maximum_payment: '40000.00' });
  assert.deepEqual([ttr('0.09', 365).amounts.maximum_payment, ttr('123456.78', 30).amounts.maximum_payment, ttr('-0', 365).amounts.maximum_payment],
    ['0.00', '12345.67', '-0.00']);
  assert.equal('maximum_payment' in ttr('1000', 365, false).amounts, false);
  assert.equal(code(() => ttr('1000', 365, 'true')), 'input.flag_invalid');
  assert.equal(code(() => ttr('x', 365, null)), 'input.decimal_unreadable');
  assert.equal(code(() => ttr('-1', 365, null)), 'input.flag_invalid');
});

test('the 10% maximum ends at 65: shown at 64, left out at 65 and 66', () => {
  const page = (age, ttr = 'yes', started = '') => pensionMinimumResult(ask({ year: '2026-27', balance: '600000', age, started, ttr }), aud);
  const maximum = ['Transition to retirement maximum, 10% of the balance', '$60,000.00'];
  assert.deepEqual([page('63').rows.at(-1), page('63').note], [maximum, 'The whole year from 1 July; $5 rounds up']);
  assert.deepEqual([page('64').rows.at(-1), page('64').note],
    [maximum, 'The whole year from 1 July; $5 rounds up. The 10% maximum ends on the member’s 65th birthday']);
  for (const age of ['65', '66']) {
    const r = page(age);
    assert.deepEqual(r.rows, page(age, 'no').rows, age);
    assert.equal(r.note, 'The whole year from 1 July; $5 rounds up. No 10% maximum applies, because the member has reached 65');
  }
  assert.match(page('65', 'yes', '2027-06-15').note, /in the last 30 days of the year\. No 10% maximum applies/);
  // Another pension has no maximum to end, and the command's own answer still carries one at 65.
  assert.equal(page('65', 'no').note, 'The whole year from 1 July; $5 rounds up');
});

test('the form counts the days from the start day to 30 June', () => {
  const input = (fields) => pensionMinimumFormInput(ask({ year: '2027-28', balance: '1000', age: '70', ...fields }));
  assert.equal(input({ started: '' }).days, 366);
  assert.equal(input({ started: '2028-01-01' }).days, 182);
  assert.equal(input({ started: '2028-06-30' }).days, 1);
  assert.equal(input({ started: '2027-06-30' }).days, 367);
  assert.equal(input({ age: '' }).age, '');
  const years = [...page.matchAll(/name="year" value="([^"]+)"/g)].map(([, y]) => y);
  assert.deepEqual(years, [...PENSION_MINIMUM_YEARS].reverse());
  const shown = pensionMinimumResult(ask({ year: '2024-25', balance: '250000', age: '66', started: '2025-01-01' }), aud);
  assert.deepEqual(shown.rows[shown.principal], ['Minimum annual payment, to the nearest $10', '$6,200.00']);
  assert.deepEqual(shown.rows[2], ['Days counted', '181 of 365']);
  assert.match(shown.note, /^Pro-rated from the start day, 1 January 2025/);
  assert.equal(shown.rows.length, 5);
  const ttr = pensionMinimumResult(ask({ year: '2024-25', balance: '250000', age: '60', started: '', ttr: 'yes' }), aud);
  assert.deepEqual(ttr.rows.at(-1), ['Transition to retirement maximum, 10% of the balance', '$25,000.00']);
  assert.match(ttr.inputs, /; held on 1 July; transition to retirement$/);
  assert.equal('transition_to_retirement' in input({ ttr: 'no' }), false);
  const late = ask({ year: '2025-26', balance: '1000', age: '70', started: '2026-07-01' });
  assert.throws(() => pensionMinimumResult(late, aud), { code: 'input.day_count_invalid', message: 'Enter a start day from 1 July 2025 to 30 June 2026, or leave it blank.' });
});
