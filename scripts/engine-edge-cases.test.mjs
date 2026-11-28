// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Edge cases of the calculator engines at the limits of their tables and arithmetic: a refinancing of
// a loan with no payment left, a contributions year beyond the interest rate table, and a GST credit
// whose 40-digit product rounds up to a power of ten; the depreciation pools page's other outcomes
// and the amounts, dates and fractions it refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { borrowingAccounting, borrowingSchedule, gstAnnualApportionment } from '../assets/business-calculators.mjs';
import { RELEASE_YEARS, excessContributions } from '../assets/excess-contributions.mjs';
import { capitalWorks, depreciationPoolsResult, lowValuePool, poolInputsText } from '../assets/depreciation-pools.mjs';
import { aud, formReader } from './form-fields.mjs';

test('a same-lender refinancing of a loan whose payments have all fallen due is refused, not compared', () => {
  // Loan 1 borrows on 3 July 2020 with 24 monthly payments, the last on 3 July 2022.
  const account = (start) => {
    const loan = (over) => ({ borrowing_expenses: '1600.00', loan_start: '2020-07-03', loan_term_end: '2045-07-02', repaid_on: null,
      income_use: '1', section_26_50_applies: false, ...over });
    const input = { year: '2022-23', loans: [loan({ repaid_on: start }), loan({ borrowing_expenses: '900.00', loan_start: start, refinances: 1 })],
      accounting: [{ amount: '300000', annual_rate: '6', payments: '24', balloon_percent: '0', qualifying_asset: false },
        { amount: '290000', annual_rate: '3', payments: '300', balloon_percent: '0', qualifying_asset: false, same_lender: true, lender_fees: '900' }] };
    return borrowingAccounting(input, borrowingSchedule(input));
  };
  // A day before the last payment, that payment remains, so the 10% test has a figure to compare.
  assert.ok(Number.isFinite(account('2022-07-02')[1].test.change));
  for (const start of ['2022-07-03', '2023-03-15']) {
    assert.throws(() => account(start), { code: 'accounting.refinanced_loan_paid', message: /^loan 2: Loan 1’s last payment falls on or before this loan’s start/ });
  }
});

test('a non-concessional release for a year the base interest rates do not cover is refused', () => {
  const release = (year) => excessContributions({ question: 'non_concessional_release', year, scope_confirmed: true, excess: '1000',
    determination_date: `${year.slice(0, 4)}-09-15` }, [...RELEASE_YEARS, '2026-27', '2012-13']);
  // 2026-27 runs to 30 June 2027, past the GIC table; 2012-13 is before the proxy rate's first year.
  for (const year of ['2026-27', '2012-13']) {
    assert.throws(() => release(year), { code: 'excess_contributions.rate_unpublished', message: /the ATO’s GIC rates run to 2026-12-31/ });
  }
  assert.equal(release('2025-26').year, '2025-26');
  assert.throws(() => excessContributions({ question: 'non_concessional_release', year: '2026-27', scope_confirmed: true }), { code: 'period.unsupported' });
});

test('a GST credit whose product rounds half even up to a power of ten keeps 40 digits and gives the whole credit', () => {
  // $1.00 times 0.(40 nines)5 is 0.(40 nines)5 exactly: 41 significant digits whose last is a tie, and
  // 40 nines is odd, so it rounds up to 1.000... and carries into a 41st digit, which the rounding drops.
  const purpose = `0.${'9'.repeat(40)}5`;
  const r = gstAnnualApportionment({ small_business_entity: true, carries_on_business: true, instalment_election: false,
    annual_tax_period_election: false, election_made: true, gst_on_acquisition: '1.00', creditable_purpose: purpose, car: false,
    reduced_credit_acquisition: false, year: '2025-26', scope_confirmed: true });
  assert.deepEqual(r.amounts, { credit_without_annual_apportionment: '1.00', annual_apportionment_credit: '1.00', increasing_adjustment: '0.00' });
  // One digit short of the tie rounds down to 40 nines, still $1.00 to the cent.
  const below = gstAnnualApportionment({ small_business_entity: true, carries_on_business: true, instalment_election: false,
    annual_tax_period_election: false, election_made: false, gst_on_acquisition: '1000000000000.00', creditable_purpose: `0.${'9'.repeat(40)}4`,
    car: false, reduced_credit_acquisition: false, year: '2025-26', scope_confirmed: true });
  assert.equal(below.amounts.credit_without_annual_apportionment, '1000000000000.00');
});

const poolForm = readFileSync('_includes/calculators/depreciation-pools.html', 'utf8');
const pool = (changes) => depreciationPoolsResult(formReader(poolForm, changes), aud);

test('the depreciation pools page shows the outcomes its opening example does not reach', () => {
  assert.match(pool({ worksheet: 'unknown' }).inputs, /^2025-26 low-value pool;/);
  assert.deepEqual(pool({ 'lvp-termination': '10000' }).rows.slice(-2),
    [['Closing pool balance', '$0.00'], ['Assessable income: termination values above the balance', '$6,392.38']]);
  const small = (changes) => pool({ worksheet: 'small-business-pool', ...changes });
  const written = small({ opening: '10000', additions: '0', 'sbp-termination': '0' });
  assert.deepEqual([written.rows, written.principal], [[['Low pool value amount', '$10,000.00'],
    ['Low pool value deduction, the whole amount', '$10,000.00'], ['Closing pool balance', '$0.00']], 1]);
  assert.deepEqual(small({ 'sbp-termination': '200000' }).rows, [['Low pool value amount', '-$72,000.00'], ['Deduction', '$0.00'],
    ['Assessable income', '$72,000.00'], ['Closing pool balance', '$0.00']]);
  assert.match(small({ year: '2021-22' }).note, /2021-22 has no low pool value limit: any amount above zero is written off$/);
  const limited = pool({ worksheet: 'capital-works', undeducted: '100' });
  assert.deepEqual([limited.rows[2], limited.note], [['Capital works deduction', '$100.00'],
    'Worked under section 43-215. Limited to the undeducted construction expenditure']);
});

test('the capital works inputs text writes each taxable use and start date as given', () => {
  const x = { year: '2025-26', construction_expenditure: '1000', construction_start: '1991-02-30', four_percent_manner: true, days_used: 10,
    undeducted_construction_expenditure: '0' };
  const use = (taxable_use) => poolInputsText('capitalWorks', { ...x, taxable_use }, aud).match(/taxable use (.*), undeducted/)[1];
  assert.deepEqual([use('1'), use('0.12345'), use('0.5000'), use(0.25), use('')], ['100%', '12.345%', '50%', '25%', '']);
  assert.match(poolInputsText('capitalWorks', { ...x, taxable_use: '1' }, aud), /, begun 1991-02-30, used in the 4% manner, 10 days used,/);
});

test('the depreciation pools refuse an amount, date or taxable use they cannot read', () => {
  const lvp = { year: '2025-26', previous_closing_pool_balance: '0', low_cost_assets: '0', low_value_assets: '0', second_element_costs: '0',
    termination_values: '0' };
  for (const amount of [5000, '1'.repeat(33)]) {
    assert.throws(() => lowValuePool({ ...lvp, previous_closing_pool_balance: amount }), { code: 'input.amount_invalid' });
  }
  const works = { year: '2025-26', construction_expenditure: '115800', construction_start: '1991-08-01', four_percent_manner: false,
    days_used: 346, taxable_use: '1', undeducted_construction_expenditure: '20000' };
  assert.equal(capitalWorks(works).deduction, 2744.3);
  for (const start of [19910801, '1991-8-1']) assert.throws(() => capitalWorks({ ...works, construction_start: start }), { code: 'input.date_invalid' });
  for (const use of [1, `0.${'0'.repeat(64)}`, '1.5']) assert.throws(() => capitalWorks({ ...works, taxable_use: use }), { code: 'input.fraction_invalid' });
});
