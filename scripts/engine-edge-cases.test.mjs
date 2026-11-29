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
import { paydaySuperCharge, paydaySuperDue, sgcPaydayResult } from '../assets/sgc-payday.mjs';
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

const sgcPage = (changes) => sgcPaydayResult(formReader(readFileSync('_includes/calculators/sgc-payday.html', 'utf8'), changes), aud);

test('an SGC payday past the interest table, with a determination, a disclosure and an assessment that disqualifies', () => {
  const r = sgcPage({ timing: 'out-of-cycle-exceptional', 'next-payday': '2026-08-06', determination: '2026-08-03', late: '0',
    assessment: '2027-03-01', assessed: 'yes', disclosure: 'lodged', disclosed: '2026-08-20' });
  assert.equal(r.inputs, 'payday 30 July 2026, out-of-cycle earnings and an exceptional circumstances determination, regular qualifying '
    + 'earnings paid 6 August 2026, determination made 3 August 2026, qualifying earnings $1,000.00, on time $0.00, late $0.00, '
    + 'assessment 1 March 2027, a disqualifying ATO assessment or estimate, approved voluntary disclosure lodged 20 August 2026');
  // 60% less 40 points for a disclosure lodged 21 days after the payday.
  assert.ok(r.rows.some(([label]) => label === 'Administrative uplift, 20%'));
  assert.equal(r.note, '59 days after December 2026 use the assumed GIC rate of 11.51%');
});

test('an SGC payday assessed the day after the due date has no notional earnings, and a day late is 1 day', () => {
  const rows = (changes) => new Map(sgcPage(changes).rows);
  assert.equal(rows({ late: '0', assessment: '2026-08-12' }).get('Notional earnings'), '$0.00');
  const dayLate = rows({ received: '2026-08-12' });
  assert.equal(dayLate.get('Late contributions received'), 'Wednesday 12 August 2026, 1 day late');
  assert.ok(dayLate.has('Notional earnings, 1 day to 12 August 2026'));
});

test('a quarterly SGC is nil when contributions meet the charge percentage, and takes 12% of wages with no OTE', () => {
  const covered = sgcPage({ regime: 'quarter', contributions: '1200' });
  assert.deepEqual(covered.rows.slice(1), [['Charge percentage after contributions', '0.00%'], ['Individual SG shortfall', '$0.00']]);
  assert.equal(covered.note, 'Contributions counted for the quarter bring the charge percentage to nil, so there is no SG charge');
  const noOte = new Map(sgcPage({ regime: 'quarter', ote: '0' }).rows);
  assert.equal(noOte.get('Charge percentage after contributions'), '12.00%');
  assert.equal(noOte.get('Individual SG shortfall'), '$1,440.00');
});

test('a Payday Super due date reached by 2 periods across the part-day scenarios names the latest period', () => {
  // Counting Christmas Eve, the next regular payday's period ends later; not counting it, the
  // first-contribution period moves to the same day, so the day is fixed and either period gives it.
  assert.deepEqual(paydaySuperDue({ payday: '2026-12-08', timing: 'first-out-of-cycle', nextPayday: '2026-12-31', determination: '' }),
    { due: '2027-01-12', rule: 'the latest applicable period, subsection 18C(2)' });
});

test('a day of Payday Super notional earnings in 2028 accrues over 366 days, and in 2027 over 365', () => {
  const pay = { payday: '2026-07-30', timing: 'standard', nextPayday: '', determination: '', earnings: '270830', earlier: '0',
    onTime: '0', late: '0', received: '', assessed: 'no', disclosure: 'none', lodged: '', assumedRate: '11.51' };
  const notional = (assessment) => Math.round(paydaySuperCharge({ ...pay, assessment }).notional * 100);
  // The base shortfall of $32,499.60 has grown to $38,128.87 by 31 December 2027; 11.51% / 366 of it is $11.99.
  assert.equal(notional('2028-01-02') - notional('2028-01-01'), 1199);
  assert.equal(notional('2028-01-01') - notional('2027-12-31'), 1202);
});
