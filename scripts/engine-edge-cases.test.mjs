// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Edge cases of the calculator engines at the limits of their tables and arithmetic: a refinancing of
// a loan with no payment left, a contributions year beyond the interest rate table, and a GST credit
// whose 40-digit product rounds up to a power of ten; the depreciation pools page's other outcomes
// and the amounts, dates and fractions it refuses; and the tax invoice's refusals, its nil-GST RCTI and its
// downloaded invoice without a number at GST-exclusive prices; and the income tax offsets' spouse income, notes and summary;
// and finance schedules at nil interest, at exactly 100% a year and solved for the number of payments; the business days
// page's other places, modes and refusals; the casual and overtime pay page's leave and quarterly rows; and the FBT
// forms' electric car inputs line, missing register fields and unknown valuation rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { borrowingAccounting, borrowingSchedule, gstAnnualApportionment } from '../assets/business-calculators.mjs';
import { RELEASE_YEARS, excessContributions } from '../assets/excess-contributions.mjs';
import { capitalWorks, depreciationPoolsResult, lowValuePool, poolInputsText } from '../assets/depreciation-pools.mjs';
import { paydaySuperCharge, paydaySuperDue, sgcPaydayResult } from '../assets/sgc-payday.mjs';
import { invoiceAsHtml, taxInvoice } from '../assets/tax-invoice.mjs';
import { incomeTaxOptions, optionInputs, optionNotes } from '../assets/income-tax-options.mjs';
import { financeResult, financeSchedule } from '../assets/finance-schedule.mjs';
import * as calculations from '../assets/business-calculators.mjs';
import { businessDays, businessDaysResult, parseHolidays } from '../assets/business-days.mjs';
import { casualOvertime, casualOvertimeResult } from '../assets/casual-overtime.mjs';
import { RULES, fbtBenefitResult, fbtEvResult } from '../assets/fbt-benefit-forms.mjs';
import { PROPERTY_RULES, RESIDUAL_RULES } from '../assets/fbt-benefits.mjs';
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

// ABN Lookup's worked example in 'Format of the ABN', and ASIC's example ACN 004 085 616 with an ABN's check digits.
const invoiceBase = { issuer: 'supplier', supplier_name: 'Example Stationery Pty Ltd', supplier_business_number: '51 824 753 556',
  issued: '2026-11-26', prices: 'inclusive', rounding: 'invoice', lines: [{ description: 'Desk', quantity: '1', unit_price: '110.00', treatment: 'taxable' }] };
const invoice = (more) => taxInvoice({ ...invoiceBase, ...more });

test('the tax invoice refuses an unknown issuer, an overlong name, a missing or impossible date and a malformed ABN', () => {
  assert.throws(() => invoice({ issuer: 'agent' }), { message: 'Choose who issues the invoice.' });
  assert.throws(() => invoice({ supplier_name: 'S'.repeat(201) }), { message: 'Keep the supplier’s name to 200 characters.' });
  for (const issued of [undefined, '2026-13-01']) {
    assert.throws(() => invoice({ issued }), { message: 'Enter the date the invoice is issued.' });
  }
  assert.throws(() => invoice({ supplier_business_number: undefined }), /enter the supplier’s ABN as 11 digits\.$/);
  assert.throws(() => invoice({ recipient_business_number: '123' }), /enter the recipient’s ABN as 11 digits, or leave it blank\.$/);
});

test('an RCTI for a supply priced at nil says no GST is payable by the supplier', () => {
  const r = invoice({ issuer: 'recipient', recipient_name: 'Example Buyer Pty Ltd', recipient_business_number: '53 004 085 616',
    rcti_conditions_met: true, lines: [{ description: 'Sample', quantity: '1', unit_price: '0.00', treatment: 'taxable' }] });
  assert.equal(r.gst, 0);
  assert.deepEqual(r.checks.at(-1), ['GST payable by the supplier (s 29-70(1)(c)(vii))', 'No GST is payable']);
  assert.ok(!r.statements.includes('The GST shown is payable by the supplier.'));
});

test('the downloaded invoice at GST-exclusive prices without a number adds the GST and shows no invoice number', () => {
  const html = invoiceAsHtml(invoice({ prices: 'exclusive' }), aud);
  const cells = [...html.matchAll(/<t[hd][^>]*>([^<]*)<\/t[hd]>/g)].map((m) => m[1]);
  assert.equal(html.match(/<title>([^<]*)<\/title>/)[1], 'Tax invoice');
  assert.equal(html.match(/<p>([^<]*)<\/p>/)[1], 'Date issued: 26 November 2026');
  assert.ok(!html.includes('Invoice number'));
  assert.equal(cells[2], 'Unit price (excluding GST)');
  assert.deepEqual(cells.slice(-6), ['Total excluding GST', '$110.00', 'GST', '$11.00', 'Total price', '$121.00']);
});

test('a carer with a spouse and another relative as the dependant gives the spouse’s income to the offset', () => {
  const fields = new Map(Object.entries({ 'rebatable-benefit': '0', carer: 'yes', 'carer-case': 'none', 'carer-dependant': 'other',
    'carer-income': '40000', 'carer-dependant-income': '5000', 'carer-days': '', 'carer-spouse-income': '30000', zone: 'none', phi: 'no', fito: 'no' }));
  const o = incomeTaxOptions((name) => fields.get(name) ?? '', true);
  assert.deepEqual(o, { carer: { dependant: 'other', adjusted_taxable_income: '40000', dependant_adjusted_taxable_income: '5000', days: undefined,
    spouse_adjusted_taxable_income: '30000' } });
});

test('the offsets summary names a relative, the days, the spouse’s income and every zone detail', () => {
  const zone = { area: 'zone_a', days: 200, prior_year: '2024-25', prior_days: 50, sole_parent_days: 120, remote_area_allowance: '1500' };
  const carer = { dependant: 'other', dependant_adjusted_taxable_income: '5000', adjusted_taxable_income: '40000', days: 100,
    spouse_adjusted_taxable_income: '30000' };
  assert.equal(optionInputs(() => '', { carer, zone: { ...zone, dependants: [{}, {}] } }, aud),
    ', an invalid or invalid carer dependant who is another relative, with adjusted taxable income of $5,000.00 over 100 days, '
    + 'yours $40,000.00 and your spouse’s $30,000.00, Zone A for 200 days with 2 dependants, 50 days carried from 2024-25, '
    + 'sole parent for 120 days, remote area allowance $1,500.00');
  assert.equal(optionInputs(() => '', { zone: { ...zone, dependants: [{}] } }, aud).split(', ')[1], 'Zone A for 200 days with 1 dependant');
  assert.equal(optionInputs(() => '', { carer: { dependant: 'spouse', dependant_adjusted_taxable_income: '5000', adjusted_taxable_income: '40000' } }, aud),
    ', an invalid or invalid carer dependant who is your spouse, with adjusted taxable income of $5,000.00, yours $40,000.00');
});

test('the zone notes give an overseas forces fraction under half the year and say whether the person resided in the area', () => {
  const note = (zone) => optionNotes({ zone: { offset: 0, ...zone }, beneficiary: 0, carerOffset: 0, zoneOffset: 0 }, false)[0];
  assert.equal(note({ resident: null, days: 200, yearDays: 365, full: 1000 }), 'Overseas forces: the full amount of $1,000');
  assert.equal(note({ resident: null, days: 100, yearDays: 365, full: 1000 }), 'Overseas forces: 100/183 of the full amount of $1,000');
  assert.equal(note({ resident: true, residence: 'for 183 days' }), 'Zone tax offset: a resident of the area, for 183 days');
  assert.equal(note({ resident: false, residence: 'for 20 days' }), 'Zone tax offset: not a resident of the area, for 20 days');
});

const financeTerms = (more) => ({ frequency: 'monthly', timing: 'arrears', balloonKind: 'amount', balloon: '0', start: '2026-07-01', amount: '',
  rate: '', payments: '', payment: '', ...more });

test('at nil interest a percentage balloon is a share of the amount the payments finance, which is capped at $1,000,000,000', () => {
  // 10 payments of $100 repay 80% of the amount: $1,250, with a $250 balloon.
  const s = financeSchedule(financeTerms({ solve: 'amount', rate: '0', payments: '10', payment: '100', balloonKind: 'percent', balloon: '20' }));
  assert.deepEqual([s.amount, s.balloon, s.payments], [1250, 250, 10]);
  assert.throws(() => financeSchedule(financeTerms({ solve: 'amount', rate: '0', payments: '600', payment: '1000000000' })),
    { message: 'The amount financed this gives is over $1,000,000,000. Use a smaller payment or fewer payments.' });
});

test('a balloon a period after the last payment in advance can grow past what the page shows to the cent, and is refused', () => {
  // At 100% a year over 600 months the last payment must cover the balloon's value a period later, about $4.9 x 10^17.
  assert.throws(() => financeSchedule(financeTerms({ solve: 'payment', amount: '72356.37', rate: '100', payments: '600', balloon: '72356.37',
    timing: 'advance' })), { message: 'The payments total more than this page can show to the cent. Use smaller amounts.' });
});

test('a payment worth exactly the amount financed at 100% a year solves to that rate, with a note on how it was found', () => {
  const r = financeResult(financeTerms({ solve: 'rate', frequency: 'annual', amount: '100', payment: '200', payments: '1' }), aud);
  assert.equal(r.inputs, 'amount financed $100.00, 1 annual payment of $200.00 in arrears, no balloon, starting 1 July 2026; working out the rate');
  assert.deepEqual(r.rows[4], ['Annual nominal rate', '100.0000%']);
  assert.equal(r.principal, 4);
  assert.match(r.note, /^The rate is the annual nominal rate at which the payments and balloon, discounted, equal the amount financed, found by bisection/);
});

test('solving for the number of payments leaves the count out of the payments and has no note when the last payment is level', () => {
  const r = financeResult(financeTerms({ solve: 'term', amount: '1000', rate: '0', payment: '100', balloonKind: 'percent', balloon: '10' }), aud);
  assert.equal(r.inputs, 'amount financed $1,000.00, 0% annual nominal rate, monthly payments of $100.00 in arrears, '
    + 'balloon 10% of the amount financed, starting 1 July 2026; working out the number of payments');
  assert.deepEqual([r.rows[2], r.principal, r.note], [['Number of payments', '9'], 2, undefined]);
});

const holidays = parseHolidays(JSON.stringify(JSON.parse(readFileSync('_data/payday_super_business_days.json', 'utf8')).non_business_days));

// Thursday 24 December 2026, 3 business days on in any state: Friday 25 December and Monday 28 December are
// skipped, so Tuesday 29, Wednesday 30 and Thursday 31 December. Monday 5 January 2026 less 1 is Friday 2 January.
test('the business days page counts on and back in words, for any state, and names each holiday skipped', () => {
  const on = businessDaysResult({ mode: 'add', place: 'any', start: '2026-12-24', end: '', count: '3' }, holidays);
  assert.equal(on.inputs, 'any state or territory, start 24 December 2026, 3 business days on');
  assert.deepEqual(on.rows, [['3 business days after the start', '31 December 2026'], ['Weekday public holidays skipped',
    '25 December 2026 (Christmas Day), 28 December 2026 (Boxing Day / Boxing Day (observed) / Proclamation Day (observed))']]);
  assert.match(on.note, /^A public holiday throughout any one state or territory is skipped/);
  const back = businessDaysResult({ mode: 'subtract', place: 'NSW', start: '2026-01-05', end: '', count: '1' }, holidays);
  assert.equal(back.inputs, 'New South Wales, start 5 January 2026, 1 business day back');
  assert.deepEqual(back.rows, [['1 business day before the start', '2 January 2026'], ['Weekday public holidays skipped', 'none']]);
  assert.match(back.note, /^Part-day and regional holidays count as business days/);
  // A count needs an end date, and 2 holidays on one day are named once, by the first.
  assert.throws(() => businessDays({ mode: 'count', place: 'VIC', start: '2026-03-02' }, holidays), { message: 'Enter the end date as a date.' });
  const sameDay = [{ date: '2026-03-03', name: 'First', jurisdictions: ['NSW'] }, { date: '2026-03-03', name: 'Second', jurisdictions: ['VIC'] }];
  assert.deepEqual(businessDays({ mode: 'count', place: 'any', start: '2026-03-02', end: '2026-03-04' }, sameDay),
    { days: 1, date: null, skipped: [{ date: '2026-03-03', name: 'First' }] });
});

// The super guarantee is 12% from 1 July 2025 (the ATO's 'Super guarantee',
// https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/super-guarantee). At $30 an hour,
// paid 30 June 2026 under the quarterly rules: $30 ordinary, $45 at 150%, $30 of leave and its 17.5% loading of $5.25 for lost
// overtime, $110.25 gross; the loading is not ordinary time earnings, so $105 and super of $12.60. Paid 1 July 2026: 30 hours
// $900, 5 at 150% $225, 3 overtime hours at 175% $157.50, 2 hours of leave $60 and its loading $10.50, $1,353 gross; less
// the overtime, $1,195.50 of qualifying earnings and super of $143.46.
test('the casual and overtime pay page shows leave and its loading, and names the rules each payday falls under', () => {
  const coHtml = readFileSync('_includes/calculators/casual-overtime.html', 'utf8');
  const result = (changes) => casualOvertimeResult(formReader(coHtml, changes), aud);
  const quarterly = result({ payday: '2026-06-30', casual: '0', ordinary: '1', leave: '1', 'leave-loading': '17.5', 'leave-overtime': 'yes',
    'line1-hours': '1', 'line2-hours': '' });
  assert.equal(quarterly.inputs, 'payday 30 June 2026; base rate $30.00 an hour; 1 ordinary hour; 1 hour at 150%, ordinary hours; '
    + '1 hour of annual leave with 17.5% loading for lost overtime');
  assert.deepEqual(quarterly.rows, [['Ordinary hours at the base rate', '$30.00'], ['1 hour at 150%, ordinary hours', '$45.00'],
    ['Annual leave at the base rate', '$30.00'], ['Leave loading, for lost overtime, not ordinary time earnings', '$5.25'],
    ['Gross pay', '$110.25'], ['Ordinary time earnings', '$105.00'], ['Super guarantee at 12% of ordinary time earnings', '$12.60']]);
  assert.equal(quarterly.note, 'Paid by 30 June 2026: the quarterly super guarantee rules apply to this pay');
  const payday = result({ payday: '2026-07-01', casual: '0', leave: '2', 'leave-loading': '17.5', 'leave-overtime': 'no' });
  assert.deepEqual(payday.rows.slice(3), [['Annual leave at the base rate', '$60.00'], ['Leave loading', '$10.50'], ['Gross pay', '$1,353.00'],
    ['Qualifying earnings, the ordinary time earnings in this pay', '$1,195.50'], ['Super guarantee at 12% of qualifying earnings', '$143.46']]);
  assert.match(payday.note, /^Paid from 1 July 2026: under Payday Super/);
  // An agent passing a number, not text, is refused as any other unreadable rate.
  assert.throws(() => casualOvertime({ payday: '2026-07-10', base_rate: 30, casual_loading: '0', ordinary_hours: '0', lines: [], leave_hours: '0',
    leave_loading: '0', leave_loading_overtime: false }), { message: 'Enter the base hourly rate in dollars from 0.01 to 10000, with no more than 2 decimal places.' });
});

test('the FBT forms state a plug-in hybrid’s answers, a sale after the year and refuse a missing register year or unknown rule', () => {
  const fields = { kind: 'plug-in-hybrid', 'current-employee': 'no', 'first-used': '2024-07-01', 'first-sale': '2027-07-01', 'lct-value': '60000',
    'other-supply': 'yes', 'hybrid-committed': 'yes', 'hybrid-new': 'yes', 'hybrid-exempt-before': 'yes' };
  const ev = () => fbtEvResult({ dataset: { yearEnded: '2027' } }, calculations, { aud: String, value: (name) => fields[name], money: (name) => fields[name] });
  assert.equal(ev().inputs, 'plug-in hybrid electric car for a former or future employee, first held and used 1 July 2024, first sold at retail '
    + '1 July 2027 after the FBT year, so after every benefit in it, luxury car tax on another sale or an import before the benefit, '
    + 'committed before 1 April 2025, a new commitment since, an exempt car benefit before 1 April 2025');
  Object.assign(fields, { 'hybrid-committed': 'no', 'hybrid-new': 'no', 'hybrid-exempt-before': 'no' });
  assert.match(ev().inputs, /, not committed before 1 April 2025, no new commitment since, no exempt car benefit before 1 April 2025$/);
  // A register first valid in a year the form has no field for reads that year's expenses as blank, which is refused.
  const meal = { method: 'register', expenses: '1000', 'register-benefits': '400', 'register-total': '1000', 'first-year': '2026' };
  const form = { dataset: { calculator: 'fbt-meal-entertainment', yearEnded: '2027' }, elements: { namedItem: () => null } };
  assert.throws(() => fbtBenefitResult(form, calculations, { aud: String, value: (name) => meal[name], money: String }),
    { message: 'Enter a number using digits only.' });
  // A rule outside the table is refused by the engine before the inputs line names it.
  const values = { method: 'in-house-bogus', price: '10', notional: '10', contribution: '0', 'income-use': '0', 'contribution-deduction': '0',
    available: '1000', expenditure: '10', paid: '0', 'portion-deduction': '0' };
  for (const calculator of ['fbt-property', 'fbt-expense-payment']) {
    assert.throws(() => fbtBenefitResult({ dataset: { calculator } }, calculations, { aud: String, value: (name) => values[name], money: String }),
      { message: 'Choose a valuation rule.' }, calculator);
  }
});

test('every valuation rule the FBT engine accepts has a name and price field on the form', () => {
  assert.deepEqual(Object.keys({ ...PROPERTY_RULES, ...RESIDUAL_RULES }).sort(), Object.keys(RULES).sort());
});
