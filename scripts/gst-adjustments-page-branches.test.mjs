// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The GST adjustments page's form reading, wording and result rows on the paths its opening example
// does not take: each worksheet's other outcomes, the optional fields and the fallbacks for an entry
// the page cannot word. Every amount agrees with the australian-accounting v1.4.0 release binary's
// command on the same input. The GST margin scheme page's rows for a valuation and for conditions not met follow,
// then rows and refusals of the company tax, non-commercial losses, PSI, Payday Super cashflow and pension
// minimum pages that other suites do not reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gstFinancialAcquisitionsThreshold } from '../assets/gst-adjustments.mjs';
import { gstAdjustment, gstAdjustmentsResult, gstFormInput, gstInputsText } from '../assets/gst-adjustments-page.mjs';
import { MARGIN_INTERESTS, gstMarginScheme, gstMarginSchemeResult } from '../assets/gst-margin-scheme.mjs';
import { companyTax, companyTaxResult } from '../assets/company-tax.mjs';
import { nonCommercialLosses } from '../assets/non-commercial-losses.mjs';
import { psiDeterminationResult } from '../assets/psi-determination.mjs';
import { CASHFLOW_QUARTERS, cashflowInputsText, paydayCashflow, paydayCashflowResult } from '../assets/payday-cashflow.mjs';
import { pensionMinimum, pensionMinimumResult } from '../assets/pension-minimum.mjs';
import { aud, formReader } from './form-fields.mjs';

const FORM = readFileSync('_includes/calculators/gst-adjustments.html', 'utf8');
const page = (/** @type {Record<string, string>} */ changes) => gstAdjustmentsResult(formReader(FORM, changes), aud);
const shown = (/** @type {Record<string, string>} */ changes) => {
  const r = page(changes);
  return { rows: r.rows, principal: r.principal };
};

test('a worksheet the form does not offer reads as the creditable purpose worksheet', () => {
  assert.equal(gstFormInput(formReader(FORM, { worksheet: 'nonsense' })).worksheet, 'creditable-purpose');
  assert.throws(() => gstAdjustment('nonsense', {}), { code: 'input.field_unknown', message: /nonsense is not a worksheet/ });
});

test('a creditable purpose increase gives a decreasing adjustment, the page’s second amount', () => {
  assert.deepEqual(shown({ 'cp-former': '60', 'cp-actual': '90' }), { rows: [['Adjustment period', '1 of 2'],
    ['Increasing adjustment', '$0.00'], ['Decreasing adjustment', '$90.00']], principal: 2 });
});

test('a period past the last adjustment period, or after a Division 132 disposal, has no adjustment and says why', () => {
  const late = page({ 'cp-attributed': '2015-03-31' });
  assert.deepEqual(late.rows[0], ['Adjustment period', 'none of 2']);
  assert.match(late.note, /^GST Act s 129-20\(2\) and \(3\): the tax period is after the last of the adjustment periods/);
  const ended = page({ 'cp-ended': '2022-03-15', 'cp-disposal': 'yes' });
  assert.deepEqual(ended.rows, [['Adjustment period', 'none of 2'], ['Increasing adjustment', '$0.00'], ['Decreasing adjustment', '$0.00']]);
  assert.ok(ended.inputs.endsWith(', 3 month tax periods, application ended 15 March 2022 by a Division 132 supply'), ended.inputs);
  assert.match(ended.note, /^GST Act s 129-25\(2\): the thing was disposed of with a Division 132 decreasing adjustment/);
  assert.ok(page({ 'cp-ended': '2022-03-15' }).inputs.endsWith(', 3 month tax periods, application ended 15 March 2022'));
});

test('a tax period length that is not a number of months passes as written, and the command refuses it', () => {
  assert.equal(gstFormInput(formReader(FORM, { 'cp-months': 'x' })).input.tax_period_months, 'x');
  assert.throws(() => page({ 'cp-months': 'x' }), { code: 'gst_creditable_purpose_change.tax_period_unsupported' });
});

test('an entity neither small nor in business gives its turnover and the optional extents, and is not eligible', () => {
  const r = page({ worksheet: 'annual-apportionment', 'aa-small': 'no', 'aa-business': 'no', 'aa-turnover': '3000000', 'aa-input-taxed': '80',
    'aa-consideration': '50', 'aa-elected': 'no' });
  assert.deepEqual(r.rows, [['Credit without annual apportionment (s 11-30)', '$5.00'], ['Credit with annual apportionment (s 131-40)', '$5.00'],
    ['Increasing adjustment (s 131-55)', '$0.00']]);
  assert.equal(r.inputs, '2021-22 annual apportionment; not a small business entity, not carrying on a business, GST turnover $3,000,000.00, '
    + 'not paying by instalments, not with annual tax periods, election not made, GST $100.00, creditable purpose 10%, not for input taxed '
    + 'supplies 80%, consideration provided 50%, not a car, not reduced credit');
  assert.match(r.note, /^The entity is not eligible to make an annual apportionment election \(GST Act s 131-5\)/);
  const input = gstFormInput(formReader(FORM, { worksheet: 'annual-apportionment', 'aa-elected': 'no' })).input;
  assert.equal(gstAdjustment('annual-apportionment', input).outcome, 'eligible, no election');
});

test('financial acquisitions within 10% of the next 12 months’ credits do not exceed the threshold', () => {
  assert.deepEqual(shown({ worksheet: 'financial-acquisitions', 'fat-future-financial': '100000' }), { rows: [
    ['10% of the past 12 months’ total credits', '$110,000.00'], ['10% of the next 12 months’ total credits', '$122,000.00'],
    ['Financial acquisitions threshold', 'Not exceeded']], principal: 2 });
});

test('a going concern sold to a recipient neither registered nor required to be is not GST-free', () => {
  const r = page({ worksheet: 'going-concern', 'gc-registration': 'neither' });
  assert.deepEqual(r.rows, [['Supply of a going concern', 'Not GST-free under s 38-325']]);
  assert.ok(r.inputs.includes(', recipient neither registered nor required to be, '), r.inputs);
  assert.deepEqual(page({ worksheet: 'going-concern' }).rows, [['Supply of a going concern', 'GST-free']]);
});

test('second-hand goods: a taxable supply to you gives no Subdivision 66-A credit; the default gives one eleventh, capped', () => {
  const none = page({ worksheet: 'second-hand-goods', 'shg-consideration': '200', 'shg-supply': 'taxable' });
  assert.deepEqual([none.rows, none.principal], [[['Input tax credit (s 66-10)', 'None under Subdivision 66-A']], 0]);
  assert.ok(none.inputs.includes('consideration $200.00, for sale or exchange, not animals or plants, supply to you taxable,'), none.inputs);
  assert.ok(!none.inputs.includes('GST on the resupply'), none.inputs);
  const credit = page({ worksheet: 'second-hand-goods' });
  assert.deepEqual([credit.rows, credit.principal], [[['One eleventh of the consideration', '$500.00'], ['Input tax credit (s 66-10)', '$300.00']], 1]);
  assert.ok(credit.inputs.includes('supply to you neither taxable nor GST-free') && credit.inputs.endsWith(', GST on the resupply $300.00'), credit.inputs);
});

test('bad debts: a supplier’s taxable proportion, a recipient’s recovery and an unqualified debt', () => {
  const supplier = page({ worksheet: 'bad-debt', 'bd-qualifies': 'yes', 'bd-attributed': 'yes', 'bd-proportion': '50' });
  assert.deepEqual([supplier.rows, supplier.principal], [[['Full adjustment, 1/11 of the amount', '$50.00'], ['Decreasing adjustment', '$25.00']], 1]);
  assert.ok(supplier.inputs.endsWith(', overdue from 16 April 2021 to 16 April 2022, taxable proportion 50%'), supplier.inputs);
  const recipient = page({ worksheet: 'bad-debt', 'bd-party': 'recipient', 'bd-event': 'recovered', 'bd-qualifies': 'yes', 'bd-prior': 'yes',
    'bd-purpose': '100', 'bd-extent': '25' });
  assert.deepEqual(recipient.rows, [['Full adjustment, 1/11 of the amount', '$50.00'], ['Decreasing adjustment', '$12.50']]);
  assert.equal(recipient.inputs, '2021-22 bad debt; recipient, recovered, $550.00, a creditable acquisition, not cash basis, special rule none, '
    + 'earlier adjustment made, creditable purpose 100%, consideration provided 25%, not reduced credit, not annually apportioned');
  assert.deepEqual(page({ worksheet: 'bad-debt', 'bd-event': 'recovered', 'bd-qualifies': 'yes', 'bd-prior': 'yes' }).rows,
    [['Increasing adjustment', '$50.00']]);
  const unqualified = page({ worksheet: 'bad-debt', 'bd-qualifies': 'no', 'bd-event': 'written_off' });
  assert.deepEqual(unqualified.rows, [['Decreasing adjustment', 'None under Division 21']]);
  assert.equal(unqualified.note, 'Division 21 gives no adjustment on these facts');
  const input = gstFormInput(formReader(FORM, { worksheet: 'bad-debt', 'bd-qualifies': 'no', 'bd-event': 'written_off' })).input;
  assert.deepEqual([gstAdjustment('bad-debt', input).outcome, gstAdjustment('bad-debt', input).amount], ['no adjustment', null]);
});

test('the inputs line writes an entry it cannot read as a percentage, date or word as given, and drops trailing zeros', () => {
  const x = { year: '2021-22', gst_exclusive_value: '3000.00', relates_to_business_finance: false, full_input_tax_credit: '300.00',
    intended_or_former_application: 0.9, actual_application: '1.2.3', application_basis: 'Hours logged', attributed_period_end: 'soon',
    tax_period_months: 3 };
  assert.equal(gstInputsText('creditable-purpose', x, aud), '2021-22 creditable purpose change; GST exclusive value $3,000.00, not business '
    + 'finance, full input tax credit $300.00, intended or former 0.9, actual 1.2.3, basis ‘Hours logged’, attributed to the period ending soon, '
    + '3 month tax periods');
  const fractions = (/** @type {unknown} */ a, /** @type {unknown} */ b) => gstInputsText('creditable-purpose',
    { ...x, intended_or_former_application: a, actual_application: b }, aud).match(/intended or former (.*), actual (.*), basis/)?.slice(1);
  assert.deepEqual(fractions('0.1250', '0.500'), ['12.5%', '50%']);
  assert.deepEqual(fractions('', 'a.5'), ['', 'a.5']);
  const debt = { year: '2025-26', party: 7, event: 'written_off', amount: '1.00', taxable_or_creditable: true, cash_basis: false,
    special_rule: 'second_hand_goods' };
  assert.equal(gstInputsText('bad-debt', debt, aud), '2025-26 bad debt; 7, written off, $1.00, a creditable acquisition, not cash basis, '
    + 'special rule second hand goods');
});

const SALE = { interest: 'freehold', taxable: true, agreed: true, acquired: 'before-2000', associate: false, method: 'valuation',
  price: '660000', basis: 'inclusive', cost: '440000', part: '1', whole: '1', registrationAtTransition: 'yes', valuationDay: '2000-07-01',
  valuationProperty: 'unimproved' };

test('the margin scheme page words a whole sale whose margin an approved valuation sets', () => {
  // s 75-10(3) (https://www.ato.gov.au/law/view/document?docid=PAC/19990055/75-10): the margin is the $660,000 price less the
  // $440,000 valuation, $220,000, and GST is 1/11 of it, $20,000, against 1/11 of the price, $60,000.
  const r = gstMarginSchemeResult(SALE, aud);
  assert.equal(r.inputs, 'A freehold interest in land (paragraph 75-5(1)(a)); agreed in writing: yes; acquired, or contracted to acquire, before '
    + '1 July 2000 (GSTR 2006/8 paragraph 39A); price $660,000.00 GST-inclusive; approved valuation $440,000.00 as at 2000-07-01');
  const rows = new Map(r.rows);
  assert.deepEqual([rows.get('Approved valuation'), rows.get('Margin (subsection 75-10(3))'), rows.get('GST under the margin scheme, 1/11 of the margin'),
    rows.get('GST the margin scheme saves')], ['$440,000.00', '$220,000.00', '$20,000.00', '$40,000.00']);
});

test('the margin scheme page names each condition not met and charges GST on the whole price', () => {
  // s 75-5(1) and (1A) (https://www.ato.gov.au/law/view/document?docid=PAC/19990055/75-5): without an eligible interest and a
  // written agreement the scheme cannot apply, so GST is 1/11 of the $190,000 price, $17,272.73.
  const r = gstMarginSchemeResult({ ...SALE, interest: 'other', agreed: false, acquired: 'margin', method: 'consideration', price: '190000',
    cost: '100000' }, aud);
  assert.match(r.inputs, /; agreed in writing: no; /);
  const rows = new Map(r.rows);
  assert.deepEqual([rows.get(MARGIN_INTERESTS.other), rows.get('Agreed in writing with the buyer (subsections 75-5(1) and (1A))'),
    rows.get('GST on the sale, 1/11 of the GST-inclusive price')], ['Condition not met', 'Condition not met', '$17,272.73']);
  assert.throws(() => gstMarginScheme({ ...SALE, part: '0' }), { message: 'Enter this sale’s part and the whole as more than 0.' });
  assert.throws(() => gstMarginScheme({ ...SALE, whole: '0' }), { message: 'Enter this sale’s part and the whole as more than 0.' });
});

const year = (turnover, assessable, passive) => ({ turnover, assessable, passive });
const COMPANY = { ...year('1000000', '1000000', '100000'), taxable: '100000', existed: true, prior: year('1000000', '1000000', '100000'),
  dividend: '7500', franking: '100', marginal: '0' };
// Section 23AA: passive income over 80% of assessable income fails the base rate entity test on its own,
// and with turnover at $50 million or more fails both; nil assessable income has no passive share to state.
test('the company tax page words a failed passive income test, both tests failed and nil assessable income', () => {
  const passive = companyTaxResult({ ...COMPANY, ...year('1000000', '1000000', '900000') }, aud);
  assert.deepEqual(passive.rows[0], ['Company tax rate: 30%', 'Not a base rate entity: base rate entity passive income is over 80% of '
    + 'assessable income (paragraph 23AA(a)), with passive income 90.00% of assessable income']);
  // 30% of $100,000; the previous year passes, so the dividend is franked at 25%: $7,500 x 25/75 = $2,500.
  assert.deepEqual([passive.rows[1][1], passive.rows[4][1]], ['$30,000.00', '$2,500.00']);
  assert.equal(companyTax({ ...COMPANY, ...year('50000000', '1000000', '900000') }).entity, 'both');
  const nil = companyTaxResult({ ...COMPANY, ...year('1000000', '0', '0') }, aud);
  assert.match(nil.inputs, /^this year aggregated turnover \$1,000,000\.00, assessable income \$0\.00, base rate entity passive income \$0\.00, taxable income/);
  assert.doesNotMatch(nil.rows[0][1], /with passive income/);
  assert.match(companyTaxResult({ ...COMPANY, existed: false }, aud).inputs, /; previous year the company did not exist; dividend /);
});

// The command refuses an amount that is not text, and text longer than 8,192 bytes, before reading it.
test('the non-commercial losses calculation refuses amounts that are not text or too long', () => {
  const call = (extra) => ({ year: '2025-26', activity: 'other', assessable_income: '9000', deductions: '10000', brought_forward: '0',
    part_year: false, earlier_years: [null, null, null, null], real_property_value: '0', other_assets_value: '0', taxable_income: '50000',
    business_losses: '1000', assessable_fhss_released_amount: '0', reportable_fringe_benefits: '0', reportable_super_contributions: '0',
    total_net_investment_loss: '0', net_exempt_income: '0', ...extra });
  assert.throws(() => nonCommercialLosses(call({ deductions: 10000 })), { code: 'input.amount_invalid' });
  // A list is not text either, even one whose only item would be unreadable text.
  assert.throws(() => nonCommercialLosses(call({ deductions: ['x'] })), { code: 'input.amount_invalid' });
  assert.throws(() => nonCommercialLosses(call({ taxable_income: 50000 })), { code: 'input.signed_amount_invalid' });
  assert.throws(() => nonCommercialLosses(call({ deductions: '1'.repeat(8193) })), { code: 'input.decimal_too_long' });
});

const PSI_FORM = readFileSync('_includes/calculators/psi-determination.html', 'utf8');
test('the PSI page restates ticked payer answers, an apprentice, premises, an agent and income not mainly for personal effort', () => {
  const ticked = ['associate-1', 'offer-1', 'premises-times', 'premises-clients'];
  const r = psiDeterminationResult(formReader(PSI_FORM, { apprentice: 'yes', agent: 'yes', commission: '500', principal: '2000' }),
    (name) => ticked.includes(name), aud);
  assert.match(r.inputs, /; payer 1 \$18,000\.00, ticked: an associate, won by a public offer; principal work by others \$0\.00, an apprentice; /);
  assert.match(r.inputs, /; business premises conditions: at all times, separate from payers’ premises; an agent paid \$500\.00 in commission or performance fees of \$2,000\.00 from the principal$/);
  assert.equal(psiDeterminationResult(formReader(PSI_FORM, { mainly: 'no' }), () => false, aud).inputs,
    'Received by the individual as a contractor, not mainly a reward for personal efforts or skills');
  // A PSB determination settles it (s 87-60), so the payer and business tests are not restated.
  assert.equal(psiDeterminationResult(formReader(PSI_FORM, { determination: 'yes' }), () => false, aud).inputs,
    'Received by the individual as a contractor, mainly a reward for personal efforts or skills, a PSB determination');
});

const CASHFLOW_FORM = readFileSync('_includes/calculators/payday-cashflow.html', 'utf8');
const cashflow = (changes) => paydayCashflowResult(formReader(CASHFLOW_FORM, changes), aud);
test('the cashflow page names one or more paydays whose due date turns on an unresolved holiday', () => {
  const fortnightly = cashflow({ quarter: '2', cycle: 'fortnightly', 'first-payday': '2026-10-08' });
  assert.equal(fortnightly.note, 'Earliest possible date for the 17 December 2026 payday: 24 December 2026 and 31 December 2026 '
    + 'have unresolved status');
  assert.deepEqual(fortnightly.rows.at(-2), ['Peak held', '12 January 2027 to 27 January 2027, 16 days']);
  assert.equal(cashflow({ quarter: '2', cycle: 'weekly', 'first-payday': '2026-10-01' }).note,
    'Earliest possible dates for the 29 October 2026, 17 December 2026 and 24 December 2026 paydays: 3 November 2026, '
    + '24 December 2026 and 31 December 2026 have unresolved status');
  assert.equal(cashflow({ quarter: '1', cycle: 'fortnightly', 'first-payday': '2026-07-02' }).note, 'Earliest possible date for the 24 September 2026 payday: 28 September 2026 has unresolved status');
  // An exported reader given a quarter the page does not offer states it as given.
  assert.match(cashflowInputsText({ quarter: 'Q9', cycle: 'weekly', firstPayday: '2026-07-02', earnings: '1000' }, aud), /^Q9, paid weekly from 2 July 2026,/);
});

// The 7 business days after a payday end well before the 28th of the month after the quarter, so no
// count of days the page states is ever 1: it always says 'days'.
test('every payday and peak in each quarter, cycle and first payday is more than 1 day before the quarterly date', () => {
  const spans = { weekly: 7, fortnightly: 14, monthly: 28 };
  let least = Infinity;
  for (const quarter of Object.keys(CASHFLOW_QUARTERS)) {
    for (const [cycle, span] of Object.entries(spans)) {
      for (let i = 0; i < span; i += 1) {
        const firstPayday = new Date(Date.parse(`${CASHFLOW_QUARTERS[quarter].from}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
        const r = paydayCashflow({ quarter, cycle, firstPayday, earnings: '1000' });
        least = Math.min(least, r.peakDays, ...r.paydays.map((p) => p.daysEarlier));
      }
    }
  }
  assert.ok(least > 1, `least ${least}`);
});

test('payday cashflow propagates an unsupported deadline calendar', (t) => {
  const original = CASHFLOW_QUARTERS[4];
  CASHFLOW_QUARTERS[4] = { ...original, from: '2027-07-01', to: '2027-07-31' };
  t.after(() => { CASHFLOW_QUARTERS[4] = original; });
  assert.throws(
    () => paydayCashflow({ quarter: '4', cycle: 'weekly', firstPayday: '2027-07-01', earnings: '1000' }),
    /Enter a payday from/,
  );
});

const PENSION_FORM = readFileSync('_includes/calculators/pension-minimum.html', 'utf8');
const pension = (changes) => pensionMinimumResult(formReader(PENSION_FORM, changes), aud);
// SIS Regulations Schedule 7: 5% under 75; a pension starting on or after 1 June needs nothing (cl 4);
// one starting on 29 February 2028 counts 123 of 2027-28's 366 days (cl 3): $600,000 x 5% x 123/366 =
// $10,081.97, $10,080 to the nearest $10.
test('the pension minimum page works a leap year, a June start and refuses an unreadable start or input', () => {
  assert.deepEqual(pension({ year: '2027-28', started: '2028-02-29' }).rows.slice(2),
    [['Days counted', '123 of 366'], ['Minimum before rounding', '$10,081.97'], ['Minimum annual payment, to the nearest $10', '$10,080.00']]);
  assert.deepEqual(pension({ year: '2027-28', started: '' }).rows[2], ['Days counted', 'All 366']);
  assert.equal(pension({ started: '2027-06-01' }).note, 'Nothing is required for a pension starting on or after 1 June, in the last 30 days of the year');
  assert.throws(() => pension({ started: 'x' }), { code: 'input.day_count_invalid' });
  for (const given of [null, [], 'x']) assert.throws(() => pensionMinimum(given), { code: 'input.not_object' }, String(given));
  assert.throws(() => pensionMinimum({ account_balance: '1'.repeat(8193), age: 70, days: 365, year: '2025-26', scope_confirmed: true }),
    { code: 'input.decimal_too_long' });
});

// A decimal that reads as infinity or NaN is not a finite amount, so the amount check refuses it.
test('the GST adjustment engine refuses an infinite or not-a-number amount', () => {
  for (const text of ['Infinity', '-inf', 'NaN', ' sNaN12 ']) {
    assert.throws(() => gstFinancialAcquisitionsThreshold({ current_financial_credits: text, current_total_credits: '1.00',
      future_financial_credits: '0.00', future_total_credits: '1.00', gst_group: false, year: '2025-26', scope_confirmed: true }),
    { code: 'input.amount_invalid' }, text);
  }
});
