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
// Then the last branches of other engines: refusals, inputs lines and notes, and the table facts that make
// removed fallbacks unreachable (each first home owner grant date has a rule, each study loan table's first band);
// and payroll tax grouping through shared ownership, circular interests and joint holders.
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
import { allocationYears, aud, code, formReader } from './form-fields.mjs';

test('an income variance of zero is on budget', () => {
  assert.deepEqual(calculations.variance('100', '100', 'income'), { difference: 0, percent: 0, effect: 'On budget' });
});

test('GIC uses 366 days in a leap year and 365 across a non-leap century', () => {
  const plan = (start) => calculations.gicPaymentPlan({ debt: '73200', start, count: '2', frequency: 'weekly', assumedRate: '10' });
  assert.equal(plan('2028-02-28').gic, 69.99);
  assert.equal(plan('2099-12-31').gic, 70.18);
});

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
    assert.throws(() => release(year), { code: 'excess_contributions.rate_unpublished', message: /the ATO’s GIC rates run to 2027-03-31/ });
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
    assessment: '2027-06-01', assessed: 'yes', disclosure: 'lodged', disclosed: '2026-09-10' });
  assert.equal(r.inputs, 'payday 30 July 2026, out-of-cycle earnings and an exceptional circumstances determination, regular qualifying '
    + 'earnings paid 6 August 2026, determination made 3 August 2026, qualifying earnings $1,000.00, on time $0.00, late $0.00, '
    + 'assessment 1 June 2027, a disqualifying ATO assessment or estimate, approved voluntary disclosure lodged 10 September 2026');
  // 60% less 35 points for a disclosure lodged 42 days after the payday, once the 31 August due date had passed.
  assert.ok(r.rows.some(([label]) => label === 'Administrative uplift, 25%'));
  assert.equal(r.note, '61 days after March 2027 use the assumed GIC rate of 11.93%');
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
  const unpaid = sgcPage({ regime: 'quarter', wages: '0', ote: '0' });
  assert.deepEqual(unpaid.rows.slice(1), [['Charge percentage after contributions', '12.00%'], ['Individual SG shortfall', '$0.00']]);
  assert.equal(unpaid.note, 'Salary or wages of $0.00 give no individual SG shortfall, so there is no SG charge');
  const noOte = new Map(sgcPage({ regime: 'quarter', ote: '0' }).rows);
  assert.equal(noOte.get('Charge percentage after contributions'), '12.00%');
  assert.equal(noOte.get('Individual SG shortfall'), '$1,440.00');
});

test('a Payday Super due date reached by 2 periods across the part-day scenarios names the latest period', () => {
  // Counting Christmas Eve, the next regular payday's period ends later; not counting it, the
  // first-contribution period moves to the same day, so the day is fixed and either period gives it.
  const { due, rule } = paydaySuperDue({ payday: '2026-12-08', timing: 'first-out-of-cycle', nextPayday: '2026-12-31', determination: '' });
  assert.deepEqual({ due, rule },
    { due: '2027-01-12', rule: 'the latest applicable period, subsection 18C(2)' });
});

test('a day of Payday Super notional earnings in 2028 accrues over 366 days, and in 2027 over 365', () => {
  const pay = { payday: '2026-07-30', timing: 'standard', nextPayday: '', determination: '', earnings: '270830', earlier: '0',
    onTime: '0', late: '0', received: '', assessed: 'no', disclosure: 'none', lodged: '', assumedRate: '11.51' };
  const notional = (assessment) => Math.round(paydaySuperCharge({ ...pay, assessment }).notional * 100);
  // The base shortfall of $32,499.60 has grown by 11.93% through Q1 2027 and 11.51% thereafter; 11.51% / 366 of it on 1 Jan 2028 is $12.00 vs 11.51% / 365 on 31 Dec 2027 ($12.03).
  assert.equal(notional('2028-01-02') - notional('2028-01-01'), 1200);
  assert.equal(notional('2028-01-01') - notional('2027-12-31'), 1203);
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
  // A recipient that issues the invoice must give its ABN, so its refusal does not offer a blank.
  assert.throws(() => invoice({ issuer: 'recipient', recipient_name: 'B', recipient_business_number: '123', rcti_conditions_met: true }),
    /enter the recipient’s ABN as 11 digits\.$/);
  const line = { description: 'Desk', treatment: 'taxable' };
  assert.throws(() => invoice({ lines: [{ ...line, unit_price: '110.00' }] }), { message: 'Enter the quantity on line 1.' });
  assert.throws(() => invoice({ lines: [{ ...line, quantity: '1' }] }), { message: 'Enter the unit price on line 1.' });
});

test('an RCTI whose GST rounds to nil says no GST is payable by the supplier', () => {
  // One-eleventh of a GST-inclusive cent rounds to nil even though the line has a positive amount.
  const r = invoice({ issuer: 'recipient', recipient_name: 'Example Buyer Pty Ltd', recipient_business_number: '53 004 085 616',
    rcti_conditions_met: true, lines: [{ description: 'Sample', quantity: '1', unit_price: '0.01', treatment: 'taxable' }] });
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

test('compounding payment and interest rounding past what the page shows to the cent is refused with a rounding message', () => {
  // At 100% a year over 600 months the rounded level payment falls slightly short each period and compounds past Number.MAX_SAFE_INTEGER cents.
  const msg = 'Rounding the payment and each period’s interest to the cent at this rate and term pushes the total payments past what this page can show to the cent. Use fewer payments or a lower rate.';
  assert.throws(() => financeSchedule(financeTerms({ solve: 'payment', amount: '72356.37', rate: '100', payments: '600', balloon: '72356.37',
    timing: 'advance' })), { message: msg });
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
    '25 December 2026 (Christmas Day), 28 December 2026 (Boxing Day / Boxing Day (observed) / Proclamation Day (observed))'],
  ['Counted as business days, status unresolved', '31 December 2026 (New Year’s Eve evening, NT, SA)']]);
  assert.match(on.note, /^A public holiday throughout any one state or territory is skipped.*ATO’s lodgment and payment tables/);
  const back = businessDaysResult({ mode: 'subtract', place: 'NSW', start: '2026-01-05', end: '', count: '1' }, holidays);
  assert.equal(back.inputs, 'New South Wales, start 5 January 2026, 1 business day back');
  assert.deepEqual(back.rows, [['1 business day before the start', '2 January 2026'], ['Weekday public holidays skipped', 'none']]);
  assert.match(back.note, /^Part-day and regional holidays count as business days.*ATO tax lodgment and payment due dates/);
  // A count needs an end date, and 2 holidays on one day are named once, by the first.
  assert.throws(() => businessDays({ mode: 'count', place: 'VIC', start: '2026-03-02' }, holidays), { message: 'Enter the end date as a date.' });
  const sameDay = [{ date: '2026-03-03', name: 'First', jurisdictions: ['NSW'] }, { date: '2026-03-03', name: 'Second', jurisdictions: ['VIC'] }];
  assert.deepEqual(businessDays({ mode: 'count', place: 'any', start: '2026-03-02', end: '2026-03-04' }, sameDay),
    { days: 1, date: null, skipped: [{ date: '2026-03-03', name: 'First' }] });
});

test('an impossible holiday date cannot displace a real holiday in March', () => {
  const rows = [null, '2026-02-30', '2026-03-02'].map(date => ({ date, name: String(date), jurisdictions: ['NSW'] }));
  const question = { mode: 'count', place: 'NSW', start: '2026-02-27', end: '2026-03-03', count: '' };
  assert.deepEqual(businessDays(question, rows), { days: 1, date: null, skipped: [{ date: '2026-03-02', name: '2026-03-02' }] });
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

test('the levy explanation names each branch and the winning formula with its figures', async () => {
  const { explainLevyResult } = await import('../assets/levy-explanation.mjs');
  const flat = (text) => text.replace(/\s+/g, ' ');
  assert.equal(flat(explainLevyResult({ branch: 'pre-2024' })), 'The pre-January-2024 casual method applied this month, before the '
    + 'separate casual loading component existed. There is no greater-of test and no 75 per cent factor.');
  assert.equal(flat(explainLevyResult({ branch: 's 3B(3)(a)' })),
    'Section 3B(3)(a) applies. There is no greater-of test and no 75 per cent factor on this branch.');
  const b = flat(explainLevyResult({ branch: 's 3B(1)', winner: 'B', formulaA: 100000, formulaB: 112550 }));
  assert.match(b, /^Formula B wins this month\. .*75 per cent of the aggregate \(\$1,125\.50\) exceeded base pay plus at-least-monthly bonuses \(\$1,000\.00\)\.$/);
  const a = flat(explainLevyResult({ branch: 's 3B(1)', winner: 'A', formulaA: 100000, formulaB: 90000 }));
  assert.match(a, /^Formula A wins this month\. .*75 per cent of the aggregate \(\$900\.00\) did not exceed base pay plus at-least-monthly bonuses \(\$1,000\.00\)\.$/);
});

test('an income year ending in a century year has 366 days only when the century divides by 400', async () => {
  const { daysInYear } = await import('../assets/income-tax.mjs');
  assert.equal(daysInYear('2099-00'), 365); // 2100 is not a leap year
  assert.equal(daysInYear('1999-00'), 366); // 2000 is
  assert.equal(daysInYear('2027-28'), 366);
  assert.equal(daysInYear('2026-27'), 365);
});

test('a missing text field asks for a value, a blank select for a choice, and a step finer than four places names the count in digits', async () => {
  const { fieldErrorMessage } = await import('../assets/field-errors.mjs');
  const base = { value: '', min: '', max: '', getAttribute: () => null };
  const validity = { valueMissing: false, badInput: false, rangeUnderflow: false, rangeOverflow: false, stepMismatch: false };
  assert.equal(fieldErrorMessage({ ...base, type: 'text', validity: { ...validity, valueMissing: true } }), 'Enter a value.');
  assert.equal(fieldErrorMessage({ ...base, type: 'select-one', validity: { ...validity, valueMissing: true } }), 'Choose an option.');
  assert.equal(fieldErrorMessage({ ...base, type: 'number', validity: { ...validity, valueMissing: true } }), 'Enter an amount.');
  assert.equal(fieldErrorMessage({ ...base, type: 'number', step: '0.00001', validity: { ...validity, stepMismatch: true } }),
    'Use no more than 5 decimal places.');
  assert.equal(fieldErrorMessage({ ...base, type: 'number', step: '0.0001', validity: { ...validity, stepMismatch: true } }),
    'Use no more than four decimal places.');
});

test('ASIC fees: a late fee with a date that is not text is refused, an unknown fee reads as given, and a payment not late has no code', async () => {
  const { asicFee, asicFeeInputsText, asicFeesResult } = await import('../assets/asic-fees.mjs');
  assert.throws(() => asicFee({ fee: 'late-lodgement', due: 20260901, received: '2026-09-01' }), /^Error: Enter a real date as YYYY-MM-DD\.$/);
  assert.equal(asicFeeInputsText({ fee: 'name-reservation' }), 'Reserve a company name, or extend a reservation');
  assert.equal(asicFeeInputsText({ fee: 'renewal' }), 'renewal');
  const fields = { fee: 'late-review-payment', due: '2026-09-15', received: '2026-09-14' };
  const r = asicFeesResult((name) => fields[name] ?? '', aud);
  assert.deepEqual(r.rows, [['Late fee tier', 'Not late: received on or before the due date'], ['Late fee, no GST', '$0.00']]);
  assert.match(r.note, /^Corporations \(Review Fees\) Regulations 2003, Schedule 1 Part 3 items 1 and 2\. A late fee is on top/);
});

test('catch-up concessional contributions refuse earlier years that are not a list, naming the years wanted', async () => {
  const { concessionalCatchUp } = await import('../assets/concessional-catch-up.mjs');
  assert.throws(() => concessionalCatchUp({ year: '2026-27', balance: '0', concessional: '0', definedBenefit: false, earlier: '2025-26' }),
    /^Error: Give the concessional contributions of each year from 2021-22 to 2025-26, and of any years before them back to 2018-19 without a gap; give none for 2026-27 or later\.$/);
});

test('the deferred tax inputs line lists each item and writes an unknown rate as given', async () => {
  const { deferredTaxInputsText } = await import('../assets/deferred-tax.mjs');
  const text = deferredTaxInputsText({ year: '2026-27', base_rate_entity: false, expected_rate: 'standard', opening_expected_rate: 'other',
    items: [{ label: 'Plant', class: 'asset', carrying_amount: '1000', tax_base: '800', opening_carrying_amount: '900', opening_tax_base: '850' }],
    accounting_profit: '5000', taxable_income: '4800' }, aud);
  assert.equal(text, '2026-27, not a base rate entity, rates 30% (opening other); Plant (asset) $1,000.00 on $800.00, opening $900.00 on $850.00; '
    + 'profit $5,000.00, taxable income $4,800.00');
});

test('Division 296: the inputs line names every exception that applies', async () => {
  const { division296Result } = await import('../assets/division-296.mjs');
  const year = { largeThreshold: '3000000', veryLargeThreshold: '10000000', rate: '15', veryLargeRate: '10' };
  const r = division296Result({ balance: '4000000', earnings: '100000', child: true, settlement: true, died: true }, year, aud);
  assert.equal(r.inputs, 'total superannuation balance $4,000,000.00 at 30 June 2027, total superannuation earnings $100,000.00 for 2026-27, '
    + 'a child recipient of a superannuation income stream in the year, a structured settlement contribution made in 2026-27 or earlier, died by 30 June 2027');
});

test('first home owner grant: an unknown place is refused, every place has a rule for each contract date taken, and its inputs line reads it as given', async () => {
  const { FHOG, FHOG_FIRST, FHOG_LAST, firstHomeOwnerGrant, fhogInputsText } = await import('../assets/first-home-owner-grant.mjs');
  assert.throws(() => firstHomeOwnerGrant({ place: 'AU-XX', date: '2026-01-01', home: 'bought', value: '500000', facts: {} }),
    /^Error: Choose a state or territory\.$/);
  for (const [place, { rules }] of Object.entries(FHOG)) {
    for (let day = Date.parse(`${FHOG_FIRST}T00:00:00Z`); day <= Date.parse(`${FHOG_LAST}T00:00:00Z`); day += 86400000) {
      const date = new Date(day).toISOString().slice(0, 10);
      assert.ok(rules.some((r) => r.from <= date && date <= r.to), `${place} ${date}`);
    }
  }
  // The last date taken is the day the first place's last rule ends, so no place is refused a day early or paid a day late.
  assert.equal(FHOG_LAST, Object.values(FHOG).map(({ rules }) => rules[rules.length - 1].to).sort()[0]);
  assert.equal(fhogInputsText({ place: 'AU-XX', date: '2026-01-01', home: 'bought', value: '500000', facts: { person: true, citizen: true, first: true, residence: true } }, aud),
    'AU-XX, contract 1 January 2026, new home bought, total value $500,000.00, every eligibility fact stated');
});

test('land tax refuses a missing rate table, and the levy form reads an absent sacrifice as nil', async () => {
  const { landTaxCents } = await import('../assets/land-tax.mjs');
  const { computeEntry } = await import('../assets/levy-form.mjs');
  assert.throws(() => landTaxCents(100, undefined), /^Error: This jurisdiction’s rate table is not usable\.$/);
  assert.deepEqual(computeEntry({ reportingMonth: '2026-06', branch: 'annual', annualSalary: 10000 }),
    { branch: 's 3B(2)', eligibleWagesCents: 1000000, reportingMonth: '2026-06' });
});

test('lump sum arrears refuse an amount or income year that is not text', async () => {
  const { lumpSumArrears } = await import('../assets/lump-sum-arrears.mjs');
  const given = { year: '2026-27', resident: true, otherAmounts: false, taxable: '50000', gain: '0' };
  assert.throws(() => lumpSumArrears({ ...given, taxable: 50000 }), /^Error: Enter taxable income in whole dollars, from 0 to 1000000000\.$/);
  assert.throws(() => lumpSumArrears({ ...given, accrual: [{ year: 2024, arrears: '1000' }] }),
    /^Error: Write each accrual year as an income year, such as 2023-24\.$/);
});

test('a novated lease refuses an unknown residency, and an exempt car whose costs its taxable value exceeds has no contribution case', async () => {
  const { novatedLease } = await import('../assets/novated-lease.mjs');
  const LEASE = { year: '2026-27', residency: 'resident', salary: '100000', studyLoan: false, hospitalCover: true, kind: 'bev',
    firstUsed: '2022-07-01', commitment: false, saleYear: '2026-27', price: '60000', otherSupply: false, reduced: false, days: '365',
    gstCosts: '15000', otherCosts: '1000' };
  assert.throws(() => novatedLease({ ...LEASE, residency: 'visitor' }), /^Error: Choose an Australian resident or a foreign resident\.$/);
  // Taxable value 20% of $60,000 = $12,000; ten elevenths of it, $10,909.09, exceeds the $1,000 of costs net of GST.
  const r = novatedLease({ ...LEASE, gstCosts: '1100', otherCosts: '0' });
  assert.equal(r.exempt, true);
  assert.equal(r.taxableValue, 12000);
  assert.equal(r.netCosts, 1000);
  assert.equal(r.contribution, null);
});

test('PAYG withholding refuses an unknown pay period, an unknown scale and pay not in whole cents', async () => {
  const { withholding } = await import('../assets/payg-withholding.mjs');
  assert.throws(() => withholding(100000, 'year', 2, false, '2026-27'), /^Error: Choose weekly, fortnightly or monthly pay\.$/);
  assert.throws(() => withholding(100000, 'week', 9, false, '2026-27'), /^Error: Choose scale 2 or scale 3\.$/);
  assert.throws(() => withholding(1000.5, 'week', 2, false, '2026-27'), /^Error: Enter the pay in whole cents\.$/);
  assert.throws(() => withholding(-1, 'week', 2, false, '2026-27'), /^Error: Enter the pay in whole cents\.$/);
});

test('payroll tax rows: Victoria shows both surcharges, and Tasmania leaves out its upper band when nothing reaches it', async () => {
  const { payrollTaxResult } = await import('../assets/payroll-tax.mjs');
  const vic = payrollTaxResult('20000000', '', 'AU-VIC', aud);
  assert.equal(vic.inputs, 'Victoria, taxable wages $20,000,000.00, total Australian wages $20,000,000.00');
  assert.deepEqual(vic.rows.slice(3), [['Mental health and wellbeing surcharge (Sch 1 cl 5 and Sch 2 cl 23)', '$50,000.00'],
    ['COVID-19 debt temporary surcharge (Sch 1 cl 1B)', '$50,000.00'], ['Payroll tax and surcharges', '$1,070,000.00']]);
  // $1,500,000 less the $1,250,000 deduction leaves $250,000, all in the 4% band up to $2,000,000.
  assert.deepEqual(payrollTaxResult('1500000', '1500000', 'AU-TAS', aud).rows, [['Deduction (Payroll Tax Act 2008 (Tas), Sch 1 cl 4)', '$1,250,000.00'],
    ['Taxable amount: wages less the deduction', '$250,000.00'], ['Payroll tax at 4% on $250,000.00 (Sch 1 cl 1 and 4)', '$10,000.00'],
    ['Payroll tax', '$10,000.00']]);
});

test('the private health rebate refuses a line that is not an object or has an unknown field, and residency refuses input that is not an object', async () => {
  const { privateHealthRebate } = await import('../assets/private-health-rebate.mjs');
  const { dayOf, residencyTests } = await import('../assets/residency-days.mjs');
  const given = { year: '2025-26', income_for_surcharge_purposes: '50000' };
  for (const line of [null, [], 'base']) {
    assert.throws(() => privateHealthRebate({ ...given, lines: [line] }), { code: 'private_health_insurance_rebate.lines_invalid', message: 'Line 1 must be an object.' });
  }
  assert.throws(() => privateHealthRebate({ ...given, lines: [{ benefit_code: 30, colour: 'red' }] }),
    { code: 'private_health_insurance_rebate.lines_invalid', message: 'Line 1: colour is not a field of a line.' });
  assert.equal(dayOf(20260101), null);
  for (const input of [null, [], 'year']) assert.throws(() => residencyTests(input), { code: 'input.not_object', message: 'input must be a JSON object' });
});

test('the residency days inputs line says when the person intends to take up residence', async () => {
  const { residencyDaysResult } = await import('../assets/residency-days.mjs');
  const form = readFileSync(new URL('../_includes/calculators/residency-days.html', import.meta.url), 'utf8');
  assert.equal(residencyDaysResult(formReader(form, { 'intends-residence': 'yes' })).inputs, '2025-26 (1 July 2025 to 30 June 2026); 2 periods in '
    + 'Australia; usual place of abode outside Australia: no; intends to take up residence: yes');
});

test('study loan: each banded year’s first band starts a dollar above its minimum, so every income above it has a rate', async () => {
  const { STUDY_LOAN_YEARS, studyLoanRepayment } = await import('../assets/study-loan.mjs');
  for (const [year, table] of Object.entries(STUDY_LOAN_YEARS)) {
    if (table.bands) assert.equal(table.bands[0][0], table.minimum + 1, year);
  }
  // 2024-25: $54,435 is in the 1% band, $544.35.
  const parts = { taxable: '54435', fringe: '0', losses: '0', super: '0', foreign: '0' };
  assert.deepEqual(studyLoanRepayment(parts, '2024-25'), { repaymentIncome: 54435, repayment: 544.35, method: 'percent-of-income' });
});

test('salary against dividends: the largest salary leaves the profit for its super with less than a cent’s salary more to pay', async () => {
  const { law, largestSalary, superGuaranteeOn } = await import('../assets/salary-dividend.mjs');
  for (const [year, baseRate] of [['2025-26', true], ['2026-27', false], ['2023-24', true]]) {
    const y = law(year, baseRate);
    for (const profit of [0, 1, 99, 12345, 1000000, y.cap - 1, y.cap, y.cap + superGuaranteeOn(y.cap, y) - 1, y.cap + superGuaranteeOn(y.cap, y),
      Math.ceil(y.cap * (1000 + y.tenths) / 1000), 50000000]) {
      const salary = largestSalary(profit, y);
      assert.ok(salary + superGuaranteeOn(salary, y) <= profit, `${year} ${profit}`);
      assert.ok(salary + 1 + superGuaranteeOn(salary + 1, y) > profit, `${year} ${profit}`);
    }
  }
});

test('salary against dividends: the note counts Division 293 tax, and the inputs line names the 30% rate', async () => {
  const { salaryDividendResult } = await import('../assets/salary-dividend.mjs');
  const r = salaryDividendResult({ year: '2025-26', profit: '600000', baseRate: false, salary: '300000', other: '0' }, aud);
  assert.equal(r.inputs, '2025-26, company profit before the owner’s pay $600,000.00, company tax at 30%, salary $300,000.00, other taxable income $0.00');
  assert.ok(r.note.includes('Division 293 tax is counted against the super'));
});

test('the PCG allocation without factor 3 scores factors 1 and 2 only', async () => {
  const { pcgAllocationResult } = await import('../assets/pcg-2021-4.mjs');
  const form = readFileSync(new URL('../_includes/calculators/pcg-2021-4-allocation.html', import.meta.url), 'utf8');
  const { scale, baseRate, companyRate } = allocationYears(form)['2020-21'];
  const none = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [[`kind-${i + 1}`, 'none'], [`firm-${i + 1}`, '0'],
    [`deductions-${i + 1}`, '0'], [`other-${i + 1}`, '0']]).flat());
  const value = formReader(form, { ...none, factor3: 'no', gateway1: 'yes', gateway2: 'yes', 'firm-0': '330000', 'kind-1': 'individual', 'firm-1': '270000' });
  const r = pcgAllocationResult(value, { name: '2020-21', scale, baseRate, companyRate }, aud, (share) => `${(share * 100).toFixed(2)}%`);
  assert.deepEqual(r.rows.slice(-4).map(([label]) => label), ['Factor 1: profit entitlement returned by the IPP', 'Factor 2: total effective tax rate',
    'Aggregate score', 'Risk zone']);
  assert.deepEqual(r.rows.slice(0, 2), [['IPP: tax counted, paragraph 85(a)', '$119,167.00'], ['Associate 1: tax counted, paragraph 85(a)', '$92,167.00']]);
});

test('unused leave refuses an accrual day that is not text, and words the withholding with and without the $300 limit or marginal amounts', async () => {
  const { unusedLeave, unusedLeaveResult } = await import('../assets/unused-leave.mjs');
  const form = readFileSync(new URL('../_includes/calculators/unused-leave.html', import.meta.url), 'utf8');
  const leave = (changes) => unusedLeaveResult(formReader(form, { 'accrual-start': '2000-01-01', 'lsl-1978': '0', 'lsl-1993': '0',
    'long-service': '0', ...changes }), aud);
  assert.throws(() => unusedLeave({ payee: 'tfn', period: 'week', earnings: '1155', reason: 'normal', accrualStart: 20000101 }),
    /^Error: Enter the day the leave began to accrue, from 1 January 1900 to 30 June 2027\.$/);
  // Genuine redundancy: post-1993 annual leave is all lump sum A, type R, withheld at 32%.
  const redundancy = leave({ annual: '1000', reason: 'genuine-redundancy' });
  assert.deepEqual(redundancy.rows.slice(-3), [['Withheld at 32% from lump sum A, to the nearest dollar', '$320.00'],
    ['Withheld from $0.00 at marginal rates', '$0.00'], ['Total to withhold from the leave', '$320.00']]);
  assert.equal(redundancy.note, 'Nothing is paid at marginal rates, so all the withholding is 32% of lump sum A');
  // $100 over 52 pays is $1 a pay, under $300, so the marginal withholding is limited to 32%.
  const small = leave({ annual: '100', earnings: '400' });
  assert.deepEqual(small.rows.at(-2), ['Withheld from $100.00 at marginal rates, limited to 32% under $300', '$0.00']);
});

test('the co-contribution and spouse offset pass on the income tests’ refusals with their codes', async () => {
  const { createRequire } = await import('node:module');
  const { governmentSuperAmounts } = await import('../assets/government-super.mjs');
  const fixture = createRequire(import.meta.url)('./government-super-engine-differential.json');
  const person = (extra) => ({ ...fixture.defaults, taxable_income: '50000', assessable_income: '50000', eligible_income: '50000',
    year: '2025-26', ...extra });
  assert.throws(() => governmentSuperAmounts(person({ assessable_fhss_released_amount: '60000' })), { code: 'income_tests.components_inconsistent',
    message: 'The assessable FHSS released amount cannot exceed assessable income, which includes it.' });
  assert.throws(() => governmentSuperAmounts(person({ taxable_income: '50000.5' })), { code: 'input.amount_invalid',
    message: 'Enter each amount in whole dollars, 0 if none.' });
});

test('the contractor and employee tool takes its defaults when only the required inputs are given', async () => {
  const { calculatorTools } = await import('../assets/webmcp-tools.mjs');
  const r = await calculatorTools(calculations)['contractor-employee'].execute({ incomeYear: '2025-26', hoursPerWeek: '38', salary: '80000',
    contractorHourlyRate: '60' });
  // 4 weeks' annual leave and no other leave: 38 hours × 48 weeks = 1,824 hours at $60 is $109,440; SG at 12%, GST registered,
  // and the s 12(3) screen met by default (an individual, no right to delegate, not for a result).
  assert.deepEqual([r.hoursWorked, r.weeksWorked, r.section12_3Applies, r.labourSharePercent], [1824, 48, true, 100]);
  assert.deepEqual([r.employee.superGuarantee, r.employee.payrollTax, r.employee.workersCompensation, r.employee.takeHome],
    ['9600.00', '0.00', '0.00', '63612.00']);
  assert.deepEqual([r.contractor.fee, r.contractor.gst, r.contractor.unclaimableGst, r.contractor.superGuarantee, r.contractor.cost],
    ['109440.00', '10944.00', '0.00', '13132.80', '122572.80']);
});

test('calculator engines reject malformed flags, income, counts and inherited keys', async () => {
  const { gstMarginScheme, foreignSurcharge, nonResidentWithholding, businessDays } = await import('../assets/business-calculators.mjs');
  const { withholding } = await import('../assets/payg-withholding.mjs');
  const { medicareLevySurcharge } = await import('../assets/income-tax.mjs');
  const { privateHealthRebate } = await import('../assets/private-health-rebate.mjs');
  const { carFirstUseDate } = await import('../assets/fbt-ev-exemption.mjs');
  for (const field of ['agreed', 'taxable', 'associate']) {
    assert.throws(() => gstMarginScheme({ taxable: true, agreed: true, associate: false, [field]: 'false' }), /true or false/);
  }
  for (const children of [null, 1.5, -1, 'abc', {}, Number.MAX_VALUE]) {
    assert.throws(() => privateHealthRebate({ year: '2025-26', income_for_surcharge_purposes: '800000',
      dependent_children: children }), /whole number of dependent children/);
  }
  for (const taxable of [NaN, Infinity, undefined, 1e308]) {
    assert.throws(() => medicareLevySurcharge({ year: '2026-27', uncoveredDays: 100, children: 0, taxable,
      fringe: 0, super: 0, losses: 0, spouse: null }), /whole dollars/);
  }
  const payment = { year: '2025-26', scope_confirmed: true, payment: '100', payment_type: 'interest' };
  for (const key of ['constructor', '__proto__', 'toString']) {
    assert.throws(() => foreignSurcharge({}, { place: key }), /state or territory/);
    assert.throws(() => withholding(50000, 'week', key, false, '2026-27'), /scale 2 or scale 3/);
    assert.throws(() => nonResidentWithholding({ ...payment, payment_type: key }), { code: 'non_resident_withholding.payment_type_invalid' });
  }
  for (const value of [[], ['5'], {}]) {
    assert.throws(() => nonResidentWithholding({ ...payment, payment: value }), { code: 'input.amount_invalid' });
  }
  assert.throws(() => businessDays({ mode: 'count', place: 'any' }, [{ date: '2026-03-09' }]), /holiday table/);
  assert.throws(() => carFirstUseDate('2026-03-09', -Infinity), /year the FBT period ends/);
});

test('out-of-range months and days receive the calculator date messages', async () => {
  const { div7aSchedule, paydayCashflow } = await import('../assets/business-calculators.mjs');
  for (const date of ['2026-13-01', '0000-00-00', '2026-01-32']) {
    assert.throws(() => casualOvertime({ payday: date }), /Enter a payday/);
    assert.throws(() => div7aSchedule({ made: date, lodgment: false, refinanced: false, interposed: false }), /date the loan was made/);
    assert.throws(() => paydayCashflow({ quarter: '1', cycle: 'weekly', firstPayday: date, earnings: '10' }), /first payday/);
  }
});

test('invalid file rows, dates and absent arguments receive ordinary input errors', async () => {
  const { asicFee, cashForecast, indexationFactor } = await import('../assets/business-calculators.mjs');
  const { bonusWithholding } = await import('../assets/bonus-withholding.mjs');
  const { division293Tax } = await import('../assets/division-293.mjs');
  assert.throws(() => cashForecast('100', Array(13).fill(null), '0'), /13 weeks/);
  assert.throws(() => indexationFactor(NaN), /date of expenditure/);
  assert.throws(() => parseHolidays('{'), /holiday table/);
  assert.throws(() => invoice({ supplier_business_number: 0 }), /supplier’s ABN/);
  assert.throws(() => invoice({ recipient_business_number: 0 }), /recipient’s ABN/);
  for (const missing of [null, undefined]) {
    assert.throws(() => asicFee(missing), /Choose a fee/);
    assert.throws(() => bonusWithholding(missing), /Choose weekly/);
    assert.throws(() => division293Tax(missing), /Choose an income year/);
  }
});

test('medical and foreign income offsets require decimal strings', async () => {
  const { netMedicalOffset } = await import('../assets/net-medical-expenses.mjs');
  const { foreignTaxOffset } = await import('../assets/foreign-income-tax-offset.mjs');
  for (const value of [10000, 0.1, ['5'], {}]) {
    assert.throws(() => netMedicalOffset({ year: '2018-19', net_medical_expenses: value, adjusted_taxable_income: '90000' }),
      { code: 'input.decimal_unreadable' });
    assert.throws(() => foreignTaxOffset({ year: '2025-26', foreign_tax_paid: value, nane_foreign_tax: '0', limit_method: 'default' }),
      { code: 'input.decimal_unreadable' });
  }
});

/** @param {number} depth @param {string} lowerPct */
function ptgDiamondCall(depth, lowerPct) {
  const persons = [{ id: 'top', taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true }];
  const voting = [];
  for (let i = 0; i < depth; i += 1) {
    const a = `a${i}`;
    const b = `b${i}`;
    const m = `m${i}`;
    persons.push(
      { id: a, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true },
      { id: b, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true },
      { id: m, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true },
    );
    const prev = i === 0 ? 'top' : `m${i - 1}`;
    voting.push(
      { holders: [prev], corporation: a, percent: '60' },
      { holders: [prev], corporation: b, percent: '60' },
      { holders: [a], corporation: m, percent: lowerPct },
      { holders: [b], corporation: m, percent: lowerPct },
    );
  }
  return {
    jurisdiction: 'nsw',
    employer: 'top',
    persons,
    voting_interests: voting,
    employed_all_year: true,
    year: '2026-27',
    scope_confirmed: true,
  };
}

test('payroll-tax-group handles deep diamond voting DAGs without exponential blowup', () => {
  for (const depth of [14, 16, 25]) {
    const under = calculations.payrollTaxGroup(ptgDiamondCall(depth, '40'));
    assert.deepEqual(under.group, ['top', 'a0', 'b0']);

    const over = calculations.payrollTaxGroup(ptgDiamondCall(depth, '45'));
    assert.equal(over.group.length, 3 * depth + 1);
    assert.equal(over.amounts.taxable_wages, `${(3 * depth + 1) * 100000}.00`);
  }
});

test('payroll-tax-group keeps exact rational boundary around 50% indirect voting interest', () => {
  const base = {
    jurisdiction: 'nsw',
    employer: 'top',
    persons: ['top', 'a', 'b', 'target'].map((id) => ({
      id, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true,
    })),
    employed_all_year: true,
    year: '2026-27',
    scope_confirmed: true,
  };
  const exactHalf = calculations.payrollTaxGroup({
    ...base,
    voting_interests: [
      { holders: ['top'], corporation: 'a', percent: '100' },
      { holders: ['top'], corporation: 'b', percent: '100' },
      { holders: ['a'], corporation: 'target', percent: '25' },
      { holders: ['b'], corporation: 'target', percent: '25' },
    ],
  });
  assert.deepEqual(exactHalf.group, ['top', 'a', 'b']);

  const justOverHalf = calculations.payrollTaxGroup({
    ...base,
    voting_interests: [
      { holders: ['top'], corporation: 'a', percent: '100' },
      { holders: ['top'], corporation: 'b', percent: '100' },
      { holders: ['a'], corporation: 'target', percent: '25' },
      { holders: ['b'], corporation: 'target', percent: '25.01' },
    ],
  });
  assert.deepEqual(justOverHalf.group, ['top', 'a', 'b', 'target']);
});

test('payroll-tax-group preserves cycle errors across self-loops, disconnected cycles and exclusions', () => {
  const make = (/** @type {string[]} */ ids, /** @type {Record<string, unknown>[]} */ voting, /** @type {string[]} */ exclusions = []) => ({
    jurisdiction: 'nsw',
    employer: ids[0],
    persons: ids.map((id) => ({
      id, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true,
    })),
    voting_interests: voting,
    exclusions,
    employed_all_year: true,
    year: '2026-27',
    scope_confirmed: true,
  });

  assert.equal(code(() => calculations.payrollTaxGroup(make(['a', 'b'], [{ holders: ['a'], corporation: 'a', percent: '60' }]))), 'payroll_tax_group.interest_cycle');
  assert.equal(code(() => calculations.payrollTaxGroup(make(
    ['a', 'b', 'x', 'y'],
    [
      { holders: ['a'], corporation: 'b', percent: '60' },
      { holders: ['x'], corporation: 'y', percent: '60' },
      { holders: ['y'], corporation: 'x', percent: '60' },
    ],
  ))), 'payroll_tax_group.interest_cycle');

  const broken = calculations.payrollTaxGroup(make(
    ['a', 'b', 'x'],
    [
      { holders: ['a'], corporation: 'b', percent: '60' },
      { holders: ['b'], corporation: 'x', percent: '60' },
      { holders: ['x'], corporation: 'b', percent: '60' },
    ],
    ['x'],
  ));
  assert.deepEqual(broken.group, ['a', 'b']);
  assert.deepEqual(broken.excluded, ['x']);
});

test('payroll-tax-group traces joint holders through downstream single-holder diamonds', () => {
  const res = calculations.payrollTaxGroup({
    jurisdiction: 'nsw',
    employer: 'top',
    persons: ['h1', 'h2', 'top', 'a', 'b', 'm'].map((id) => ({
      id, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true,
    })),
    voting_interests: [
      { holders: ['h1', 'h2'], corporation: 'top', percent: '60' },
      { holders: ['top'], corporation: 'a', percent: '60' },
      { holders: ['top'], corporation: 'b', percent: '60' },
      { holders: ['a'], corporation: 'm', percent: '45' },
      { holders: ['b'], corporation: 'm', percent: '45' },
    ],
    employed_all_year: true,
    year: '2026-27',
    scope_confirmed: true,
  });
  assert.deepEqual(res.group, ['h1', 'h2', 'top', 'a', 'b', 'm']);
});

test('payroll-tax-group stops at an excluded corporation and adds the interests of separate chains', () => {
  const group = (/** @type {string[]} */ ids, /** @type {[string, string, string][]} */ links, /** @type {string[]} */ exclusions = []) =>
    calculations.payrollTaxGroup({
      jurisdiction: 'nsw',
      employer: ids[0],
      persons: ids.map((id) => ({ id, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true })),
      voting_interests: links.map(([holder, corporation, percent]) => ({ holders: [holder], corporation, percent })),
      exclusions,
      employed_all_year: true,
      year: '2026-27',
      scope_confirmed: true,
    }).group;
  assert.deepEqual(group(['a', 'b', 'x'], [['a', 'b', '100'], ['b', 'x', '100']], ['x']), ['a', 'b']);
  assert.deepEqual(group(['a', 'r', 's', 'p', 'q', 't'], [['a', 'r', '50'], ['a', 's', '50'], ['r', 'p', '40'], ['r', 'q', '40'],
    ['s', 'p', '40'], ['s', 'q', '40'], ['p', 't', '100'], ['q', 't', '100']]), ['a', 'r', 's', 'p', 'q', 't']);
});

// ATO, 'Making a voluntary disclosure for Payday Super': a statement is invalid unless it is lodged after the due date for
// the payday has passed and before the assessment.
test('a Payday Super disclosure counts only from the day after the due date', () => {
  const result = (changes) => sgcPage({ late: '0', disclosure: 'lodged', ...changes });
  const uplift = (r) => r.rows.find(([label]) => label.startsWith('Administrative uplift'))[0];
  for (const disclosed of ['2026-07-30', '2026-08-11']) {
    assert.throws(() => result({ disclosed }), { message: 'Enter the day the approved voluntary disclosure statement was lodged from 12 August 2026 to 30 November 2026. One lodged on any other day does not count: choose ‘None’.', field: 'disclosed' });
  }
  assert.equal(uplift(result({ disclosed: '2026-08-12' })), 'Administrative uplift, 0%');
  assert.equal(uplift(result({ disclosure: 'none' })), 'Administrative uplift, 40%');
  assert.throws(() => result({ assessment: '2026-08-12', disclosed: '2026-08-12' }), (error) => error.field === 'disclosure' && /leave no such day/.test(error.message));
  // With 1 valid day the message names it, and advice to change the assessment date leaves room for a disclosure.
  assert.throws(() => result({ assessment: '2026-08-13', disclosed: '2026-08-13' }), { message: /was lodged as 12 August 2026\. One lodged/ });
  assert.match(result({ received: '', assessment: '2026-08-11' }).note, /enter an assessment date from 13 August 2026/);
  assert.match(result({ received: '', assessment: '2026-08-11', disclosure: 'none' }).note, /enter an assessment date from 12 August 2026/);
  // The payday of 22 December 2026 has 3 possible due dates, 5 to 7 January 2027. On $1 of earnings no interest is due by
  // 9 January, so only a statement lodged between those dates, which counts for some of them, makes the charge differ.
  const small = (disclosed) => result({ payday: '2026-12-22', earnings: '1', received: '', assessment: '2027-01-09', disclosed });
  assert.equal(uplift(small('2027-01-08')), 'Administrative uplift, 0%');
  assert.match(small('2027-01-06').note, /The charge is not worked out, because it is not the same on every possible due date/);
});

// ATO, Fringe benefits tax: a guide for employers, chapters 8 and 13: loans, debt waivers and board are always grossed up at the type 2 rate.
test('the FBT return page refuses a type 1 loan, debt waiver or board benefit', () => {
  const fbtForm = readFileSync('_includes/calculators/fbt-return.html', 'utf8');
  for (const label of ['23C', '23D', '23J']) {
    const form = { 'b1-label': label, 'b1-gross': '5000', 'b1-taxable': '5000', 'b2-employee': '', 'b3-employee': '', 'b4-employee': '' };
    assert.throws(() => calculations.fbtReturnResult(formReader(fbtForm, { ...form, 'b1-type': 'type_1' }), aud),
      (error) => { assert.deepEqual([error.message, error.field], ['Set the GST type of benefit 1 to Type 2: loan, debt waiver and board benefits are always Type 2.', 'b1-type']); return true; });
    assert.ok(calculations.fbtReturnResult(formReader(fbtForm, { ...form, 'b1-type': 'type_2' }), aud).rows.some((row) => row.includes('$9,434.00')), label);
  }
});

// australian-tax-calculators 2.3.8 (29 December 2026): 7, 1 and 10 of 18 parts of $371,736.60 leave 1 cent and 3 equal remainders,
// which working precision cuts at different places. The cent goes to the first vendor.
test('an odd cent of foreign resident withholding goes to the first of the vendors with equal remainders', () => {
  const { vendors, amounts } = calculations.foreignResidentWithholding({ payment: 'capital_gains', acquisition_date: '2026-03-15',
    asset: 'taxable_australian_real_property', market_value: '2478244', cost_base_first_element: '2478244', option_payments: '0', sale_price: '2478244',
    vendors: ['7', '1', '10'].map((interest) => ({ interest, document: 'none' })), exclusion: null, class_variation_to_nil: false, year: '2025-26',
    scope_confirmed: true });
  assert.deepEqual(vendors.map((vendor) => vendor.amount), ['144564.24', '20652.03', '206520.33']);
  assert.equal(amounts.amount_payable, '371736.60');
});
