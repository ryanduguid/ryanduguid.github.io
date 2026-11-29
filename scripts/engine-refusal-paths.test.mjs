// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Engine paths no other suite runs, which Node's own coverage merge counted as run: a loan's
// section 26-50 flag that is not a boolean, FHSS personal deductions the estimate refuses, and
// Northern Territory long service leave on an ending other than serious misconduct; the luxury car
// tax and wine equalisation tax pages' rarer lines and the inputs they refuse; the workers compensation
// page's exemption note, credits and each scheme's facts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { borrowingSchedule } from '../assets/borrowing-expenses.mjs';
import { fhssContributionEstimate } from '../assets/fhss-contributions.mjs';
import { longServiceLeave } from '../assets/long-service-leave.mjs';
import { lctInputsText, luxuryCarTax, luxuryCarTaxResult } from '../assets/luxury-car-tax.mjs';
import { wetInputsText, wineEqualisationTax, wineEqualisationTaxResult } from '../assets/wine-equalisation-tax.mjs';
import { workersCompensationResult } from '../assets/workers-compensation.mjs';
import { aud, formReader } from './form-fields.mjs';

test('a loan whose section 26-50 flag is not a boolean is refused as an invalid flag', () => {
  const loan = { borrowing_expenses: '1600.00', loan_start: '2020-07-03', loan_term_end: '2045-07-02', repaid_on: null,
    income_use: '1', section_26_50_applies: 'no' };
  assert.throws(() => borrowingSchedule({ year: '2024-25', loans: [loan] }),
    { code: 'input.flag_invalid', message: 'loan 1: section_26_50_applies must be a boolean.' });
});

test('the FHSS estimate refuses a malformed, repeated, unsupported or excessive personal deduction', () => {
  const contributions = [{ date: '2020-07-15', amount: '1500', kind: 'personal' }];
  const estimate = (deductions) => fhssContributionEstimate(contributions, deductions, '2024-12-01', '2024-12-15');
  const refusals = [
    [[{ financial_year: '2020-21', amount: '1', note: 'x' }], 'Each personal deduction needs a financial year and an amount.'],
    [[{ financial_year: '2016-17', amount: '1' }], 'Use a supported financial year once for each personal deduction.'],
    [[{ financial_year: '2020-21', amount: '1' }, { financial_year: '2020-21', amount: '1' }],
      'Use a supported financial year once for each personal deduction.'],
    [[{ financial_year: '2020-21', amount: '1500.01' }], 'The deduction for 2020-21 exceeds this year\'s personal contributions.'],
  ];
  for (const [deductions, message] of refusals) {
    assert.throws(() => estimate(deductions), { code: 'fhss.deductions_invalid', message }, JSON.stringify(deductions));
  }
});

test('Northern Territory leave on resignation after 16 years is 1.3 weeks for each completed year', () => {
  const ending = (reason) => longServiceLeave({ place: 'AU-NT', start: '2010-01-01', end: '2025-12-31', excluded: '0',
    taken: '0', mode: 'ends', reason, pay: '1500' });
  const resigned = ending('resign');
  assert.equal(resigned.years, 16);
  assert.equal(resigned.weeks, 20.8);
  assert.equal(resigned.value, 31200);
  assert.equal(resigned.rule, '1.3 weeks for each completed year, subsections 10(1) and (3)');
  // Serious misconduct keeps only the completed 10 and 5-year periods: 15 years, not 16.
  assert.equal(ending('misconduct').weeks, 19.5);
});

const lctForm = readFileSync('_includes/calculators/luxury-car-tax.html', 'utf8');
const lctRows = (changes) => luxuryCarTaxResult(formReader(lctForm, changes), aud).rows;

test('the luxury car tax page writes each kind of line it works', () => {
  const rows = lctRows({ 'kind-1': 'sale', 'value-1': '100000', 'rating-1': '3', 'earlier-1': '500',
    'kind-2': 'price_adjustment', 'supplied-2': '2026-27', 'value-2': '90809', 'attributed-2': '3000',
    'kind-3': 'change_of_use_increasing', 'supplied-3': '2026-27', 'value-3': '90809', 'earlier-3': '1000',
    'kind-4': 'change_of_use_decreasing', 'on-supply-4': '700' });
  assert.deepEqual(rows.slice(0, 4), [
    ['Line 1: sale at $100,000.00, fuel-efficient car limit $91,661 for 2026-27, $8,339.00 over, tax $2,501.70, less $500.00 already payable on the car', '$2,001.70'],
    ['Line 2: price adjustment, corrected value $90,809.00, threshold $80,809 for 2026-27, $10,000.00 over, corrected tax $3,000.00 against $3,000.00 attributed: no adjustment', '$0.00'],
    ['Line 3: change of use, increasing adjustment of the tax on the supply at $90,809.00, threshold $80,809 for 2026-27, $10,000.00 over, less $1,000.00 already payable on the car', '$2,000.00'],
    ['Line 4: change of use, decreasing adjustment of the tax payable on the supply', '$700.00']]);
  const more = lctRows({ 'kind-1': 'refund', 'supplied-1': '2026-27', 'claimant-1': 'tourism_operator', 'eligible-1': 'no', 'borne-1': '5000',
    'kind-2': 'price_adjustment', 'supplied-2': '2026-27', 'value-2': '90809', 'earlier-2': '1000', 'attributed-2': '1500',
    'kind-3': 'price_adjustment', 'supplied-3': '2026-27', 'value-3': '90809', 'attributed-3': '3500' });
  assert.deepEqual(more.slice(0, 3), [['Line 1: refund to a tourism operator, not a refund-eligible car, so nil', '$0.00'],
    ['Line 2: price adjustment, corrected value $90,809.00, threshold $80,809 for 2026-27, $10,000.00 over, corrected tax $2,000.00 after $1,000.00 already payable on the car against $1,500.00 attributed: increasing adjustment', '$500.00'],
    ['Line 3: price adjustment, corrected value $90,809.00, threshold $80,809 for 2026-27, $10,000.00 over, corrected tax $3,000.00 against $3,500.00 attributed: decreasing adjustment', '$500.00']]);
});

test('luxury car tax refuses an unknown input and a car with no rating answer, and writes an unknown claimant plainly', () => {
  const sale = { kind: 'sale', luxury_car_tax_value: '88000', fuel_consumption_litres_per_100km: null };
  assert.throws(() => luxuryCarTax(/** @type {any} */ ({ year: '2026-27', lines: [sale], period: 'June' })),
    { code: 'input.field_unknown', message: 'period is not an input.' });
  assert.throws(() => luxuryCarTax({ year: '2026-27', lines: [{ kind: 'sale', luxury_car_tax_value: '88000' }] }),
    { code: 'input.missing_field', message: 'Line 1: enter the combined fuel consumption rating, or none.' });
  assert.match(lctInputsText({ year: '2026-27', lines: [{ kind: 'refund', claimant: 'dealer' }] }, aud), /, to a claimant$/);
});

const wetForm = readFileSync('_includes/calculators/wine-equalisation-tax.html', 'utf8');
const wholesale = { kind: 'wholesale_sale', price_excluding_wet_and_gst: '100.00' };
/** The code and message a WET input is refused with, or ['computed']. @param {unknown[]} dealings @param {Record<string, unknown>} [more] */
const wetRefusal = (dealings, more = {}) => {
  try {
    wineEqualisationTax(/** @type {any} */ ({ year: '2026-27', dealings, ...more }));
  } catch (error) {
    return [/** @type {any} */ (error).code, /** @type {Error} */ (error).message];
  }
  return ['computed'];
};

test('wine equalisation tax refuses each malformed input, dealing and rebate claim', () => {
  assert.deepEqual(wetRefusal([wholesale], { period: 'June' }), ['input.field_unknown', 'The input: period is not an input of wine-equalisation-tax.']);
  assert.deepEqual(wetRefusal([{ kind: 'wholesale_sale' }]), ['input.missing_field', 'Dealing 1: price_excluding_wet_and_gst is required.']);
  for (const price of [100, '1'.repeat(33)]) {
    assert.deepEqual(wetRefusal([{ ...wholesale, price_excluding_wet_and_gst: price }]),
      ['input.amount_invalid', 'Dealing 1: enter the price excluding WET and GST in dollars and cents, from 0 to 1,000,000,000,000.']);
  }
  assert.equal(wetRefusal([wholesale, 'sale'])[1], 'Dealing 2: a dealing must be an object.');
  assert.equal(wetRefusal([{ ...wholesale, rebate_conditions: true }])[1], 'Dealing 1: the rebate conditions must be an object.');
  const retail = { kind: 'retail_sale', retail_price_including_wet_and_gst: '200.00' };
  assert.equal(wetRefusal([{ ...retail, average_wholesale: 'yes' }])[1], 'Dealing 1: the average wholesale price facts must be an object.');
  const average = { grape_wine: true, wholesale_share_at_least_10_percent: true, quantity: '1',
    wholesale_sales: [{ quantity: '1', price_excluding_wet_and_gst: '90.00' }] };
  assert.equal(wetRefusal([{ ...retail, average_wholesale: average }])[0], 'computed');
  assert.equal(wetRefusal([{ ...retail, average_wholesale: { ...average, wholesale_sales: [null] } }])[1],
    'Dealing 1: each wholesale sale must be an object.');
  const met = { producer: true, source_product_owned_85_percent: true, container_and_trade_mark: true };
  assert.deepEqual(wetRefusal([{ ...wholesale, rebate_conditions: met }], { rebate_claimed_earlier_in_year: '0' }),
    ['input.missing_field', 'A producer rebate claim needs whether the producer is in an associated group.']);
});

test('the WET page shows a rebate over the cap and a dealing without a rebate claim', () => {
  const r = wineEqualisationTaxResult(formReader(wetForm, { earlier: '399000', 'rebate-2': 'no' }), aud);
  const rows = new Map(r.rows);
  assert.equal(rows.get('Producer rebate within the cap'), '$1,000.00');
  assert.match(rows.get('Rebate over the cap, not claimable'), /^\$\d[\d,]*\.\d\d$/);
  assert.equal(r.tables.dealings[1][6], 'Not claimed');
  assert.equal(wetInputsText(/** @type {any} */ ({ year: '2026-27', dealings: [{ kind: 'gift', purchaser_intention: 'resale' }] }), aud),
    '2026-27; dealing 1: gift, quote states resale');
});

// The workers compensation premium, another charge on the wages an employer declares. NSW, from icare's 'Premium calculation
// for small employers' (https://www.icare.nsw.gov.au/workers-compensation/employers/new-policy/premium-calculation-for-small-employers):
// $7,500 at a 4% WIC rate is $300, GST $30, and a dust diseases rate of 0.02% (GST included) adds $1.50: $331.50. The NT
// premium is the insurer's rate on wages plus GST (NT WorkSafe's 'Understanding workers compensation premiums',
// https://worksafe.nt.gov.au/forms-and-resources/bulletins/understanding-workers-compensation-premiums-northern-territory):
// $400,000 at 3.5% is $14,000 plus $1,400 GST, $15,400; on actual wages of $300,000, $11,550, a credit of $3,850.
test('the workers compensation page notes the NSW exemption, a credit on lower actual wages and each scheme’s facts', () => {
  const form = readFileSync('_includes/calculators/workers-compensation.html', 'utf8');
  const result = (changes) => workersCompensationResult(formReader(form, { actual: '', ...changes }), aud);
  const exempt = /^Wages of \$7,500 or less with no apprentice or trainee, outside a group: the employer may be exempt/;
  const small = result({ jurisdiction: 'AU-NSW', wages: '7500', rate: '4', dust: '0.02', reward: '0' });
  assert.deepEqual(small.rows[small.principal], ['Premium payable on the estimated wages', '$331.50']);
  assert.match(small.note, exempt);
  assert.doesNotMatch(result({ jurisdiction: 'AU-NSW', wages: '7500.01', rate: '4', dust: '0.02', reward: '0' }).note, exempt);
  const lower = result({ jurisdiction: 'AU-NT', actual: '300000' });
  assert.deepEqual(lower.rows.slice(lower.principal), [['Premium payable on the estimated wages', '$15,400.00'],
    ['Premium payable on the actual wages', '$11,550.00'], ['Adjustment: a credit, actual less estimate', '$3,850.00']]);
  assert.match(lower.inputs, /, rate 3\.5%, actual wages \$300,000\.00$/);
  const estimateOnly = result({ jurisdiction: 'AU-NT' });
  assert.equal(estimateOnly.rows.length, estimateOnly.principal + 1);
  assert.equal(estimateOnly.inputs, 'Northern Territory, estimated wages $400,000.00, rate 3.5%');
  // Each scheme's own facts in the inputs sentence.
  const inputs = (changes) => result(changes).inputs;
  assert.match(inputs({ jurisdiction: 'AU-QLD', rate: '1.5', apprentice: '50000', 'qld-start': 'q1' }),
    /, policy commencing from 1 July to 30 September 2026, apprentice wages \$50,000\.00$/);
  assert.match(inputs({ jurisdiction: 'AU-QLD', rate: '1.5', apprentice: '0', 'qld-start': 'q1' }), /2026$/);
  assert.match(inputs({ jurisdiction: 'AU-VIC', 'vic-employer': 'new', buyout: 'yes' }), /, a new employer registered 365 days, excess bought out$/);
  assert.match(inputs({ jurisdiction: 'AU-VIC', 'vic-employer': 'small', buyout: 'no' }), /, a small employer registered 365 days$/);
  assert.match(inputs({ jurisdiction: 'AU-SA', 'first-year': 'yes' }), /, first full financial year registered$/);
  assert.match(inputs({ jurisdiction: 'AU-SA', 'first-year': 'no', claims: '1000' }), /, claims costs \$1,000\.00$/);
  // Apprentice wages where the scheme has no deduction are refused; Victoria's message also covers exempt pay.
  assert.throws(() => result({ jurisdiction: 'AU-WA', apprentice: '1000' }),
    { message: 'There is no apprentice deduction for Western Australia here: enter 0 apprentice wages.' });
  assert.throws(() => result({ jurisdiction: 'AU-VIC', apprentice: '1000' }), { message: 'There is no apprentice deduction for Victoria here: '
    + 'enter 0 apprentice wages, and leave exempt apprentice and trainee pay out of the remuneration.' });
});
