// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Published worked examples and cut-out figures for the 4 payment calculators: rent assistance, JobSeeker payment,
// family tax benefit Part B and the age pension. Every input and expected figure is typed from the page named beside
// it, not from the calculators or the command they port. All were read on 23 December 2026.
//
// GUIDE is Services Australia's 'A guide to Australian Government payments', one edition for each rate period:
//   https://www.servicesaustralia.gov.au/sites/default/files/2025-09/co029-2509.pdf (20 September to 31 December 2025)
//   https://www.servicesaustralia.gov.au/sites/default/files/2026-03/co029-2603.pdf (20 March to 30 June 2026)
//   https://www.servicesaustralia.gov.au/sites/default/files/2026-06/co029-2607.pdf (1 July to 19 September 2026)
//   https://www.servicesaustralia.gov.au/sites/default/files/2026-09/co029-2609.pdf (20 September to 31 December 2026)
import assert from 'node:assert/strict';
import test from 'node:test';
import { AGE_PENSION_CIRCUMSTANCES, AGE_PENSION_FACTS, agePension } from '../assets/age-pension.mjs';
import { FTB_PART_B_FACTS, ftbPartB } from '../assets/ftb-part-b.mjs';
import { JOBSEEKER_FACTS, jobseekerPayment } from '../assets/jobseeker-payment.mjs';
import { RENT_ASSISTANCE_FACTS, rentAssistance } from '../assets/rent-assistance.mjs';

const stated = (facts, value = true) => Object.fromEntries(facts.map(([key]) => [key, value]));
/** Dollars and cents text as whole cents, so amounts add and compare exactly. */
const cents = (text) => Math.round(Number(text) * 100);
/** An amount less some cents, as the calculators' decimal text. */
const less = (text, by) => ((cents(text) - by) / 100).toFixed(2);

const rent = (date, situation, fortnightly_rent) => rentAssistance({ date, situation, fortnightly_rent,
  facts: stated(RENT_ASSISTANCE_FACTS), year: '2026-27', scope_confirmed: true }).rent_assistance;

const jobseeker = (date, situation, more = {}) => jobseekerPayment({ date, situation, pharmaceutical_allowance: false,
  ordinary_income: '0.00', partner: situation === 'partnered' ? 'not_receiving' : 'none', partner_income: '0.00',
  facts: stated(JOBSEEKER_FACTS), year: '2026-27', scope_confirmed: true, ...more });

const partB = (year, relationship, youngest_child_age, own, partner = '0.00', grandparent = false) => ftbPartB({ relationship, youngest_child_age,
  adjusted_taxable_income: own, partner_adjusted_taxable_income: partner, income_support: false, grandparent, energy_supplement: false,
  facts: stated(FTB_PART_B_FACTS), year, scope_confirmed: true }).amounts;

// The facts about a remote area child and a rate before November 1986 are inputs only where another fact is true.
const pensionFacts = { ...stated(AGE_PENSION_FACTS), ...stated(AGE_PENSION_CIRCUMSTANCES.filter(([, , needs]) => needs === null), false) };
const pension = ([date, year], relationship, homeowner, more = {}) => agePension({ date, year, relationship, homeowner, ordinary_income: '0.00',
  financial_assets: '0.00', assets: '0.00', facts: pensionFacts, scope_confirmed: true, ...more }).rate;

// Services Australia, 'How much you can get', table 'Rates when paid with income support payments and ABSTUDY':
// https://www.servicesaustralia.gov.au/how-much-rent-assistance-you-can-get
// DSS Social Security Guide 5.1.7.10 has the same figures: https://guides.dss.gov.au/social-security-guide/5/1/7/10
// The July 2026 figures are GUIDE co029-2607 page 37, table 'Paid with an income support payment'.
test('rent assistance starts above each published rent threshold and reaches the maximum at each published rent', () => {
  // [day, situation, rent it starts above, rent for the maximum, maximum].
  for (const [date, situation, threshold, ceiling, maximum] of [
    ['2026-09-20', 'single', '157.80', '456.20', '223.80'],
    ['2026-09-20', 'single_sharer', '157.80', '356.74', '149.20'],
    ['2026-09-20', 'couple', '255.80', '537.14', '211.00'],
    ['2026-09-20', 'illness_separated', '157.80', '456.20', '223.80'],
    ['2026-09-20', 'respite_care', '157.80', '456.20', '223.80'],
    ['2026-09-20', 'partner_in_gaol', '157.80', '456.20', '223.80'],
    ['2026-09-20', 'temporarily_separated', '157.80', '439.14', '211.00'],
    ['2026-07-01', 'single', '154.80', '447.34', '219.40'],
    ['2026-07-01', 'single_sharer', '154.80', '349.83', '146.27'],
    ['2026-07-01', 'couple', '250.80', '526.54', '206.80'],
    ['2026-07-01', 'illness_separated', '154.80', '447.34', '219.40'],
    ['2026-07-01', 'respite_care', '154.80', '447.34', '219.40'],
    ['2026-07-01', 'partner_in_gaol', '154.80', '447.34', '219.40'],
    ['2026-07-01', 'temporarily_separated', '154.80', '430.54', '206.80'],
  ]) {
    const at = `${situation} on ${date}`;
    assert.equal(rent(date, situation, threshold), '0.00', at);
    // 'For every $1 of rent you pay above this amount, you'll get 75c.'
    assert.equal(rent(date, situation, less(threshold, -100)), '0.75', at);
    assert.equal(rent(date, situation, ceiling), maximum, at);
    assert.equal(rent(date, situation, '2000.00'), maximum, at);
    assert.ok(cents(rent(date, situation, less(ceiling, 100))) < cents(maximum), at);
  }
});

// DSS Social Security Guide 5.1.7.10, 'Determining the rate of RA - couple living together': where both are eligible, the
// 'rate of RA payable to each recipient is one half of the total amount otherwise payable', on the couple's total rent.
test('each member of a couple who both receive rent assistance gets half the published combined maximum', () => {
  for (const [date, ceiling, combined] of [['2026-09-20', '537.14', '211.00'], ['2026-07-01', '526.54', '206.80']]) {
    assert.equal(cents(rent(date, 'couple_both_receive', ceiling)) * 2, cents(combined), date);
  }
});

// DSS Social Security Guide 5.5.2.10, 'Single person 22 years & over, no dependents, income over $300 per fortnight', and
// 5.5.2.20, 'Single person 22 years & over, no dependents, income $256 & under per fortnight', rates at 20 September 2026:
// https://guides.dss.gov.au/social-security-guide/5/5/2/10 and https://guides.dss.gov.au/social-security-guide/5/5/2/20
// Both add the maximum rent assistance of $223.80 without stating the rent, so the rent is the published $456.20 that
// earns it. The JobSeeker page works the payment without rent assistance, so the 2 calculators make up the total.
test('JobSeeker payment and rent assistance together give the Guide’s 2 single person examples', () => {
  const assistance = rent('2026-09-20', 'single', '456.20');
  assert.equal(assistance, '223.80');
  for (const [ordinary_income, reduction, total] of [['360.00', '115.40', '942.10'], ['200.00', '25.00', '1032.50']]) {
    const r = jobseeker('2026-09-20', 'single', { ordinary_income });
    assert.equal(r.ordinary_income_reduction, reduction);
    assert.equal(cents(r.max_rate) + cents(assistance), cents('1057.50'));
    assert.equal(cents(r.rate) + cents(assistance), cents(total));
  }
});

// DSS Social Security Guide 5.5.3.30, 'Partnered JSP recipient, partner's income results in nil rate, or partner not on
// income support', rates at 20 September 2026: https://guides.dss.gov.au/social-security-guide/5/5/3/30
test('JobSeeker payment gives the Guide’s example of a partner whose income is over the partner free area', () => {
  const r = jobseeker('2026-09-20', 'partnered', { ordinary_income: '180.00', partner_income: '1500.00' });
  assert.deepEqual([r.max_rate, r.ordinary_income_reduction, r.partner_income_free_area, r.partner_income_reduction, r.rate],
    ['763.00', '15.00', '1440.00', '36.00', '712.00']);
});

// DSS Social Security Guide 5.5.3.50, 'Partnered allowance recipient, partner receiving pension', rates at 20 September
// 2026: https://guides.dss.gov.au/social-security-guide/5/5/3/50
test('JobSeeker payment gives the Guide’s example of a partner who receives a pension', () => {
  const r = jobseeker('2026-09-20', 'partnered', { partner: 'pension', partner_income: '670.00' });
  assert.deepEqual([r.ordinary_income, r.ordinary_income_reduction, r.max_rate, r.rate], ['335.00', '100.40', '763.00', '662.60']);
});

// Services Australia, 'Income test for JobSeeker Payment', 'Maximum income before your payment reduces to $0':
// https://www.servicesaustralia.gov.au/income-test-for-jobseeker-payment
// The totals and the July 2026 figures are GUIDE co029-2609 and co029-2607, page 21 ('Typical total rate') and page 51
// (Module D). The guide marks the totals that include pharmaceutical allowance; the third column follows those marks.
// The January 2027 limits are DSS's 1 January 2027 rates list, 'JobSeeker Payment, Income limits', and its totals add that
// list's allowance: https://www.dss.gov.au/income-support-payments/resource/indexation-rates-january-2027
test('JobSeeker payment pays each published total and reaches nil at each published income limit', () => {
  for (const [date, situation, pharmaceutical_allowance, total, limit] of [
    ['2026-09-20', 'single', false, '833.70', '1557.17'],
    ['2026-09-20', 'single_with_child', false, '892.80', '1655.67'],
    ['2026-09-20', 'single_principal_carer', true, '899.80', '2399.50'],
    ['2026-09-20', 'single_55_after_9_months', true, '899.80', '1667.34'],
    ['2026-09-20', 'single_partial_capacity', true, '899.80', '1667.34'],
    ['2026-09-20', 'partnered', false, '763.00', '1439.34'],
    ['2026-07-01', 'single', false, '817.50', '1530.17'],
    ['2026-07-01', 'single_with_child', false, '875.50', '1626.84'],
    ['2026-07-01', 'single_principal_carer', true, '882.50', '2356.25'],
    ['2026-07-01', 'single_55_after_9_months', true, '882.50', '1638.50'],
    ['2026-07-01', 'single_partial_capacity', true, '882.50', '1638.50'],
    ['2026-07-01', 'partnered', false, '748.20', '1414.67'],
    ['2027-01-01', 'single_principal_carer', true, '900.00', '2400.00'],
    ['2027-01-01', 'single_55_after_9_months', true, '900.00', '1667.67'],
    ['2027-01-01', 'single_partial_capacity', true, '900.00', '1667.67'],
  ]) {
    const rate = (ordinary_income) => jobseeker(date, situation, { pharmaceutical_allowance, ordinary_income }).rate;
    const at = `${situation} on ${date}`;
    assert.equal(rate('150.00'), total, at);
    assert.equal(rate(limit), '0.00', at);
    assert.ok(cents(rate(less(limit, 100))) > 0, at);
  }
});

// The same page, 'Maximum income per fortnight if you're partnered': $2,711.67 less the partner's income where the partner
// gets no pension and the person's own income is under $150, and $2,878.68 of combined income where the partner gets one.
// The partner income free area from 1 July 2026 is GUIDE co029-2607 page 54 (Module I, 'Partner aged 22 or over').
test('JobSeeker payment reaches nil at the published partner and combined income limits', () => {
  const rate = (more) => jobseeker('2026-09-20', 'partnered', more).rate;
  assert.equal(rate({ partner_income: '2711.67' }), '0.00');
  assert.ok(cents(rate({ partner_income: '2710.67' })) > 0);
  for (const own of ['0.00', '1000.00']) {
    const partner_income = less('2878.68', cents(own));
    assert.equal(rate({ partner: 'pension', ordinary_income: own, partner_income }), '0.00');
    assert.ok(cents(rate({ partner: 'pension', ordinary_income: own, partner_income: less(partner_income, 100) })) > 0);
  }
  for (const [date, free, total] of [['2026-09-20', '1440.00', '763.00'], ['2026-07-01', '1415.00', '748.20']]) {
    assert.equal(jobseeker(date, 'partnered', { partner_income: free }).rate, total);
    assert.ok(cents(jobseeker(date, 'partnered', { partner_income: less(free, -100) }).rate) < cents(total));
  }
});

// GUIDE co029-2509 and co029-2607: page 4, 'Family situation, per fortnight, per year' (the yearly amounts include the end of
// year supplement), and page 5, 'Annual income limits above which Family Tax Benefit Part B may not be paid'. Services
// Australia, 'Income test for FTB Part B', has the same 2026-27 limits:
// https://www.servicesaustralia.gov.au/income-test-for-family-tax-benefit-part-b
test('family tax benefit Part B pays each published yearly maximum and stops at each published income limit', () => {
  // [year, age, yearly maximum, higher earner limit, lower earner free area, lower earner limit].
  for (const [year, age, maximum, higher, free, lower] of [
    ['2026-27', 4, '5701.30', '124327.00', '7154.00', '35661.00'],
    ['2026-27', 5, '4124.50', '124327.00', '7154.00', '27777.00'],
    ['2025-26', 4, '5500.55', '120007.00', '6935.00', '34438.00'],
    ['2025-26', 5, '3978.50', '120007.00', '6935.00', '26828.00'],
  ]) {
    const at = `${year}, youngest child ${age}`;
    const over = less(higher, -100);
    assert.equal(partB(year, 'single', age, higher).part_b_rate, maximum, at);
    assert.equal(partB(year, 'single', age, over).part_b_rate, '0.00', at);
    assert.equal(partB(year, 'couple', age, higher, free).part_b_rate, maximum, at);
    assert.equal(partB(year, 'couple', age, over, free).part_b_rate, '0.00', at);
    assert.ok(cents(partB(year, 'couple', age, higher, less(lower, 100)).part_b_rate) > 0, at);
    assert.equal(partB(year, 'couple', age, higher, lower).part_b_rate, '0.00', at);
  }
});

// DSS Family Assistance Guide 3.1.9.20, the example of Damien, who earns $7,500, and Genevieve, the primary carer, who
// earns $25,500: Part B 'is calculated on Damien's income of $7,500'. The Guide gives no rate for them.
// https://guides.dss.gov.au/family-assistance-guide/3/1/9/20
test('family tax benefit Part B tests the lower earner’s income whichever partner claims, as in the Guide’s example', () => {
  const [damien, genevieve] = [partB('2026-27', 'couple', 4, '7500.00', '25500.00'), partB('2026-27', 'couple', 4, '25500.00', '7500.00')];
  assert.equal(damien.lower_income, '7500.00');
  assert.deepEqual(genevieve, damien);
});

// DSS Family Assistance Guide 3.6.3, Note A: the rate 'is nil if a recipient is a member of a couple and their youngest child
// is 13 years or older unless they are a grandparent or great-grandparent'.
// https://guides.dss.gov.au/family-assistance-guide/3/6/3
test('family tax benefit Part B stops for a couple when the youngest child turns 13, unless a grandparent', () => {
  const rate = (relationship, age, grandparent) => partB('2026-27', relationship, age, '50000.00', '0.00', grandparent).part_b_rate;
  assert.deepEqual([rate('couple', 12, false), rate('couple', 13, false), rate('couple', 13, true), rate('single', 13, false)],
    ['4124.50', '0.00', '4124.50', '4124.50']);
});

// [day, year] for each rate period of the age pension page.
const SEPTEMBER_2025 = ['2025-09-20', '2025-26'];
const MARCH_2026 = ['2026-03-20', '2025-26'];
const JULY_2026 = ['2026-07-01', '2026-27'];
const SEPTEMBER_2026 = ['2026-09-20', '2026-27'];

// No worked example has rates this calculator covers: DSS Social Security Guide 5.5.1.10 and 5.5.1.20 use 20 September 2000
// rates and the income test that ended on 20 September 2009. These are the published totals and limits instead.
// GUIDE page 13 ('Typical total rate') and Module C (page 51 of co029-2509 and co029-2603, page 50 of co029-2607 and co029-2609).
// Services Australia has the September 2026 figures at https://www.servicesaustralia.gov.au/how-much-age-pension-you-can-get
// and https://www.servicesaustralia.gov.au/income-test-for-age-pension
test('the age pension pays each published total up to the free area and reaches nil at each published income cut-off', () => {
  // [period, relationship, total, free area, cut-off]; a couple's total is for each and its incomes are combined.
  for (const [period, relationship, total, free, cutOff] of [
    [SEPTEMBER_2025, 'single', '1178.70', '218.00', '2575.40'], [SEPTEMBER_2025, 'couple', '888.50', '380.00', '3934.00'],
    [MARCH_2026, 'single', '1200.90', '218.00', '2619.80'], [MARCH_2026, 'couple', '905.20', '380.00', '4000.80'],
    [JULY_2026, 'single', '1200.90', '226.00', '2627.80'], [JULY_2026, 'couple', '905.20', '396.00', '4016.80'],
    [SEPTEMBER_2026, 'single', '1237.70', '226.00', '2701.40'], [SEPTEMBER_2026, 'couple', '933.00', '396.00', '4128.00'],
  ]) {
    const rate = (ordinary_income) => pension(period, relationship, true, { ordinary_income });
    const at = `${relationship} on ${period[0]}`;
    assert.equal(rate(free), total, at);
    assert.equal(rate(cutOff), '0.00', at);
    assert.ok(cents(rate(less(cutOff, 100))) > 0, at);
  }
});

// GUIDE Module A, 'Assets test for pensions' (page 49 of co029-2509 and co029-2603, page 48 of co029-2607 and co029-2609).
// Services Australia has the September 2026 figures at https://www.servicesaustralia.gov.au/assets-test-for-age-pension
test('the age pension pays in full at each published assets limit and reaches nil at each published assets cut-off', () => {
  // [period, relationship, total, [homeowner limit, cut-off], [non-homeowner limit, cut-off]]; a couple's assets are combined.
  for (const [period, relationship, total, ...limits] of [
    [SEPTEMBER_2025, 'single', '1178.70', ['321500', '714500'], ['579500', '972500']],
    [SEPTEMBER_2025, 'couple', '888.50', ['481500', '1074000'], ['739500', '1332000']],
    [MARCH_2026, 'single', '1200.90', ['321500', '722000'], ['579500', '980000']],
    [MARCH_2026, 'couple', '905.20', ['481500', '1085000'], ['739500', '1343000']],
    [JULY_2026, 'single', '1200.90', ['333000', '733500'], ['600000', '1000500']],
    [JULY_2026, 'couple', '905.20', ['499000', '1102500'], ['766000', '1369500']],
    [SEPTEMBER_2026, 'single', '1237.70', ['333000', '745750'], ['600000', '1012750']],
    [SEPTEMBER_2026, 'couple', '933.00', ['499000', '1121000'], ['766000', '1388000']],
  ]) {
    for (const [i, [limit, cutOff]] of limits.entries()) {
      const rate = (assets) => pension(period, relationship, i === 0, { assets });
      const at = `${relationship} ${i === 0 ? 'homeowner' : 'non-homeowner'} on ${period[0]}`;
      assert.equal(rate(limit), total, at);
      assert.equal(rate(cutOff), '0.00', at);
      assert.ok(cents(rate(String(Number(cutOff) - 1))) > 0, at);
    }
  }
});

// GUIDE co029-2609 page 40: the pension supplement 'can't be less than the minimum Pension Supplement, unless their income or
// assets reach a level that would reduce their total pension payment to nil'. DSS Social Security Guide 5.1.9.10 gives the
// minimum as $1,235.00 a year single and $930.80 for each member of a couple, $47.50 and $35.80 a fortnight:
// https://guides.dss.gov.au/social-security-guide/5/1/9/10
// The energy supplement of $14.10 and $10.60 is Services Australia's (how-much-age-pension-you-can-get). No page read
// publishes the total: section 43(5AA) and (5AB) of the Social Security (Administration) Act 1999, as age-pension.mjs records
// it, adds the 2 amounts for the least a part pension can be.
test('a part age pension just under the published cut-offs is the minimum supplement plus the energy supplement', () => {
  for (const [relationship, supplement, energy, income, assets] of [
    ['single', '47.50', '14.10', '2700.40', '745749'], ['couple', '35.80', '10.60', '4127.00', '1120999'],
  ]) {
    for (const more of [{ ordinary_income: income }, { assets }]) {
      assert.equal(cents(pension(SEPTEMBER_2026, relationship, true, more)), cents(supplement) + cents(energy), `${relationship} ${JSON.stringify(more)}`);
    }
  }
});
