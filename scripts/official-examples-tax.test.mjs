// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Individual, employer, super and capital gains calculators against worked examples and rates that an
// official source publishes. Every input and expected figure is typed from the page named beside it, not
// from the calculators or the engine they are ported from. All pages were read on 23 December 2026.
// Where a page leaves out a fact the calculator needs, the comment says which fact was made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { casualOvertime } from '../assets/casual-overtime.mjs';
import { cgtParcels } from '../assets/cgt-parcels.mjs';
import { cgtRollover } from '../assets/cgt-rollover.mjs';
import { definedBenefitIncomeCap } from '../assets/defined-benefit-income-cap.mjs';
import { downsizer } from '../assets/downsizer.mjs';
import { esic } from '../assets/esic.mjs';
import { essDiscount } from '../assets/ess-discount.mjs';
import { fbtDebtWaiver, fbtResidual } from '../assets/fbt-benefits.mjs';
import { fbtLafha } from '../assets/fbt-lafha.mjs';
import { foreignPensionUpp } from '../assets/foreign-pension-upp.mjs';
import { minorsIncome } from '../assets/minors-income.mjs';
import { netMedicalOffset } from '../assets/net-medical-expenses.mjs';
import { nonCommercialLosses } from '../assets/non-commercial-losses.mjs';
import { portableLslLevy } from '../assets/portable-lsl-levy.mjs';
import { scholarshipExemption } from '../assets/scholarship-exemption.mjs';
import { smsfMemberAllocation } from '../assets/smsf-member-allocation.mjs';
import { smsfTax } from '../assets/smsf-tax.mjs';
import { superCrystallisation } from '../assets/super-crystallisation.mjs';

/** Compares only the named amounts. @param {Record<string, string>} amounts @param {Record<string, number>} expected @param {string} name */
const amountsAre = (amounts, expected, name) => {
  for (const [key, value] of Object.entries(expected)) assert.equal(Number(amounts[key]), value, `${name}: ${key}`);
};

// ATO, LCR 2017/1, examples 2 to 6, all for 2017-18.
// https://www.ato.gov.au/law/view/document?docid=COG/LCR20171/NAT/ATO/00001
// Greg's example does not say how much he received after 1 January 2018, so his $60,000 is made up.
test('defined benefit income cap: ATO examples Greg, Sally, Alastair, Mary and Ann', () => {
  for (const [name, taxed, untaxed, other, firstDay, expected] of [
    ['Greg', '60000', '0', '0', '2018-01-01', { defined_benefit_income_cap: 49590 }],
    ['Sally', '150000', '0', '0', '', { defined_benefit_income_cap: 100000, excess_over_cap: 50000, assessable_income: 25000 }],
    ['Alastair', '60000', '100000', '0', '', { assessable_income: 0, untaxed_offset_before_reduction: 10000, offset_reduction: 6000, untaxed_offset: 4000 }],
    ['Mary', '120000', '0', '0', '2017-09-12', { defined_benefit_income_cap: 80000, assessable_income: 20000 }],
    ['Ann', '40000', '20000', '104000', '2017-09-12', { defined_benefit_income_cap: 0, assessable_income: 20000, untaxed_offset_before_reduction: 2000, untaxed_offset: 0 }],
  ]) {
    amountsAre(definedBenefitIncomeCap({
      year: '2017-18', scope_confirmed: true, tax_free_and_taxed: taxed, untaxed, other_defined_benefit_income: other,
      ...(firstDay ? { first_day: firstDay } : {}),
    }).amounts, expected, name);
  }
});

// ATO, Schedule 13, Tax table for superannuation income streams, part D, examples Fred and Bob, for 2026-27.
// https://www.ato.gov.au/tax-rates-and-codes/schedule-13-tax-table-for-superannuation-income-streams/part-d
test('defined benefit income cap: ATO Schedule 13 examples Fred and Bob', () => {
  for (const [name, taxed, untaxed, offset] of [['Fred', '108000', '34000', 2325], ['Bob', '30000', '180000', 10125]]) {
    amountsAre(definedBenefitIncomeCap({
      year: '2026-27', scope_confirmed: true, tax_free_and_taxed: taxed, untaxed, other_defined_benefit_income: '0',
    }).amounts, { defined_benefit_income_cap: 131250, untaxed_offset: offset }, name);
  }
});

// ATO, TD 2006/54, example 4, Bill, for 2007-08: £80,000 is A$152,000 at 1.90, over 10 years.
// https://www.ato.gov.au/law/view/document?docid=TXD/TD200654/NAT/ATO/00001
test('foreign pension: ATO example of Bill', () => {
  amountsAre(foreignPensionUpp({
    method: 'formula', year: '2007-08', scope_confirmed: true, annuity_derived: '19100', undeducted_purchase_price: '152000',
    residual_capital_value: '0', relevant_number: { basis: 'term_years', years: '10' }, commuted: false, whole_year: true,
  }).amounts, { deductible_amount: 15200, assessable_amount: 3900 }, 'Bill');
});

// ATO, Scholarships, prizes and awards (QC 102699), examples Kirra, Henry, Diego and AAA University.
// https://www.ato.gov.au/api/public/content/0-671ec3f2-78e5-46f6-a31b-e35ecb3bfb5c
// The examples have no year. The rule is the same in every year the calculator offers.
test('scholarship exemption: ATO examples Kirra, Henry, Diego and AAA University', () => {
  for (const [name, facts, unmet] of [
    ['AAA University', {}, []],
    ['Kirra', { full_time_student: false }, ['full_time_student']],
    ['Henry', { employment_condition: true }, ['no_employment_condition']],
    ['Diego', { principally_educational: false }, ['principally_educational']],
  ]) {
    const result = scholarshipExemption({
      year: '2025-26', scope_confirmed: true, payment_type: 'scholarship', commonwealth_payment: 'none', full_time_student: true,
      employment_condition: false, labour_contract_condition: false, principally_educational: true, friendly_society_plan: false, ...facts,
    });
    assert.equal(result.exempt, unmet.length === 0, name);
    assert.deepEqual(result.conditions_not_met, unmet, name);
  }
});

// Explanatory Memorandum, Superannuation Legislation Amendment (Simplification) Bill 2007 (r2690), example 2.7, Bessie.
// https://parlinfo.aph.gov.au/parlInfo/search/display/display.w3p;query=Id:%22legislation/ems/r2690_ems_89bb27d4-8851-4f68-a373-d67a7899b0ea%22
// Her $75,000 untaxed element is disregarded, which leaves $25,000. The example counts 6 of 30 years. The
// calculator counts days, so a service start of 1 July 1977 comes within $1 of the published $5,000.
test('super crystallisation: Explanatory Memorandum example of Bessie', () => {
  const { amounts } = superCrystallisation({
    year: '2006-07', scope_confirmed: true, eligible_service_start: '1977-07-01', interest_value: '25000', concessional_component: '0',
    post_june_1994_invalidity_component: '0', cgt_exempt_component: '0', undeducted_contributions: '15000', untaxed_source: false,
    income_stream_before_july_2007: false,
  });
  assert.ok(Math.abs(Number(amounts.pre_july_83_component) - 5000) < 1, amounts.pre_july_83_component);
  assert.ok(Math.abs(Number(amounts.crystallised_segment) - 20000) < 1, amounts.crystallised_segment);
});

/** @param {string} exercisePrice @param {string} shareValue @param {string} lastDay */
const rightValue = (exercisePrice, shareValue, lastDay) => essDiscount({
  interests: [{
    kind: 'right', acquired: '2025-09-01', consideration: '0', exercise_price: exercisePrice, share_market_value: shareValue,
    last_exercise_day: lastDay, valuation: 'regulations', start_up: null,
    conditions: {
      employed: true, ordinary_shares_only: true, not_share_trading_company: true, minimum_holding_period: true, ten_percent_limit: true,
      non_discriminatory: true, real_risk_of_forfeiture: false, salary_sacrifice: false, deferral_stated: false,
    },
  }],
  income_test: { taxable_income: '90000', reportable_fringe_benefits_total: '0', reportable_super_contributions: '0', total_net_investment_loss: '0' },
  foreign_employment: false, year: '2025-26', scope_confirmed: true,
}).interests[0].valuation;

// Income Tax Assessment (1997 Act) Regulations 2021, tables in ss 83A-315.08 and 83A-315.09, as a percentage of the exercise price.
// https://www.ato.gov.au/law/view/print?DocID=REG/20210206/83A-315.08&PiT=99991231235958
// https://www.ato.gov.au/law/view/print?DocID=REG/20210206/83A-315.09&PiT=99991231235958
// The last row is also the ATO's method for Barry: 10c exercise price, 12c share value, 48 months, 11.4% + 10 × 0.8% = 19.4%.
// https://www.ato.gov.au/businesses-and-organisations/corporate-tax-measures-and-assurance/employee-share-schemes/in-detail/market-value/market-value-of-unlisted-rights-to-acquire-listed-shares-and-stapled-securities
// The ATO dates Barry in 2018, before the calculator's first year, so the acquisition date here is made up.
test('employee share scheme rights: values in the regulations\' tables', () => {
  for (const [exercisePrice, shareValue, tableValue] of [
    ['1000', '1000', 62], ['1000', '1020', 74], ['1000', '1090', 114], ['1000', '1120', 130], ['1000', '1200', 194],
  ]) {
    assert.equal(Number(rightValue(exercisePrice, shareValue, '2029-09-01').table_value), tableValue, shareValue);
  }
  const barry = rightValue('20000', '24000', '2029-09-01');
  assert.deepEqual([barry.table_value, barry.intrinsic_value, barry.value].map(Number), [3880, 4000, 4000]);
});

const minor = (year, residency, taxable, special = taxable, excepted = '') => minorsIncome({
  year, taxable_income: taxable, residency, under_18_on_30_june: true, excepted_person: 'none',
  excepted_income: excepted ? [{ ground: 'deceased_estate', amount: excepted }] : [], trust_shares: [], other_assessable_income: special,
  deductions_exclusive: '0', deductions_related: '0', apportionable_deductions: '0', special_income_component: false,
});

// ATO, Tax rates if you're under 18 years old, resident and foreign resident tables for 2024-25 and 2025-26.
// https://www.ato.gov.au/tax-rates-and-codes/tax-rates-if-you-re-under-18-years-old
test('minors\' income: ATO published rates at each cut-out', () => {
  for (const year of ['2024-25', '2025-26']) {
    for (const [residency, taxable, tax] of [
      ['resident', '416', 0], ['resident', '1307', 588.06], ['resident', '1308', 588.6],
      ['foreign_resident', '416', 124.8], ['foreign_resident', '713', 320.82], ['foreign_resident', '714', 321.3],
    ]) {
      assert.equal(minor(year, residency, taxable).taxEligible, Math.round(tax * 100), `${year} ${residency} ${taxable}`);
    }
  }
});

// ATO, Your income if you are under 18 years old, examples Michael and Alex, for 2025-26. The page works out the split only.
// https://www.ato.gov.au/individuals-and-families/income-deductions-offsets-and-records/income-you-must-declare/your-income-if-you-are-under-18-years-old
test('minors\' income: ATO examples Michael and Alex', () => {
  for (const [name, total, special, excepted] of [['Michael', '25000', '18750', '6250'], ['Alex', '55000', '50000', '5000']]) {
    const result = minor('2025-26', 'resident', total, special, excepted);
    assert.equal(result.eligible, Number(special) * 100, name);
    assert.equal(result.otherIncome, Number(excepted) * 100, name);
  }
});

// ATO, T5 Total net medical expenses, 2019; the 2017 and 2018 pages are at the same address with the year changed in both
// places. The pages have rates and limits but no worked example.
// https://www.ato.gov.au/individuals-and-families/your-tax-return/instructions-to-complete-your-tax-return/paper-tax-return-instructions/2019/supplementary-tax-return/tax-offset-questions-t3-t11/t5-total-net-medical-expenses-for-disability-aids-attendant-care-or-aged-care-2019
// Each case claims $1,000 over the published limit for a single person: 20% up to $90,000 of income and 10% above it.
test('net medical expenses: ATO published limits for 3 years', () => {
  for (const [year, lower, higher] of [['2016-17', 2299, 5423], ['2017-18', 2333, 5504], ['2018-19', 2377, 5609]]) {
    const offset = (expenses, income) => netMedicalOffset({ year, net_medical_expenses: String(expenses), adjusted_taxable_income: income }).offset;
    assert.equal(offset(lower, '90000'), 0, year);
    assert.equal(offset(lower + 1000, '90000'), 200, year);
    assert.equal(offset(higher, '90001'), 0, year);
    assert.equal(offset(higher + 1000, '90001'), 100, year);
  }
});

const business = (facts) => nonCommercialLosses({
  year: '2025-26', activity: 'other', assessable_income: '15000', deductions: '20000', brought_forward: '0', part_year: false,
  earlier_years: [null, null, null, null], real_property_value: '0', other_assets_value: '0', taxable_income: '0', business_losses: '0',
  assessable_fhss_released_amount: '0', reportable_fringe_benefits: '0', reportable_super_contributions: '0', total_net_investment_loss: '0',
  net_exempt_income: '0', ...facts,
});

// ATO, How to defer your losses, example Michael. The example has no year.
// https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/losses/non-commercial-losses/how-to-defer-your-losses
test('non-commercial losses: ATO example of Michael, who has exempt income', () => {
  assert.equal(business({ business_losses: '5000', net_exempt_income: '3000' }).deferred, 200000);
});

// ATO, The income requirement, examples Alex, Fred and Joe. Amounts are in cents.
// https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/losses/non-commercial-losses/offset-or-defer-the-loss-individuals-or-sole-traders/the-income-requirement
test('non-commercial losses: ATO income requirement examples Alex, Fred and Joe', () => {
  for (const [name, facts, total] of [
    ['Alex', { taxable_income: '200000', assessable_fhss_released_amount: '20000', business_losses: '6000' }, 186000],
    ['Fred', { taxable_income: '49000', reportable_super_contributions: '1000' }, 50000],
    ['Joe', { taxable_income: '155000', total_net_investment_loss: '10000' }, 165000],
  ]) {
    const result = business(facts);
    assert.equal(result.requirementTotal, total * 100, name);
    assert.equal(result.requirementMet, true, name);
  }
});

const sale = (facts) => downsizer({
  downsizer_contribution: '300000', downsizer_contribution_date: '2024-10-01', downsizer_age: 70, downsizer_contract_date: '2024-07-10',
  downsizer_settlement_date: '2024-08-01', downsizer_longer_period_allowed: false, downsizer_capital_proceeds: '400000',
  downsizer_earlier_own: '0', downsizer_earlier_from_proceeds: '0', downsizer_conditions_met: true, ...facts,
}, '2024-25');

// ATO, Downsizer super contributions, examples Bruce and Betty, John and Fatima, Ben and Rebecca.
// https://www.ato.gov.au/individuals-and-families/super-for-individuals-and-families/super/growing-and-keeping-track-of-your-super/how-to-save-more-in-your-super/downsizer-super-contributions
// The couples' ages and dates, Ben's proceeds and the contract dates are made up.
test('downsizer contributions: ATO examples', () => {
  const betty = sale({});
  amountsAre(betty.amounts, { downsizer_covered: 300000, downsizer_not_covered: 0 }, 'Betty');
  const bruce = { downsizer_earlier_from_proceeds: '300000' };
  amountsAre(sale({ ...bruce, downsizer_contribution: '100000' }).amounts, { downsizer_covered: 100000, downsizer_not_covered: 0 }, 'Bruce');
  amountsAre(sale({ ...bruce, downsizer_contribution: '100001' }).amounts, { downsizer_covered: 100000, downsizer_not_covered: 1 }, 'Bruce, over by $1');
  amountsAre(sale({ downsizer_capital_proceeds: '600000', downsizer_earlier_from_proceeds: '300000' }).amounts, { downsizer_covered: 300000 }, 'Fatima');
  const ben = { downsizer_age: 77, downsizer_contribution_date: '2025-02-01', downsizer_capital_proceeds: '1000000' };
  assert.equal(sale({ ...ben, downsizer_longer_period_allowed: true }).eligible, true, 'Ben, with the extension');
  assert.equal(sale(ben).eligible, false, 'Ben, without the extension');
  assert.equal(sale({ downsizer_age: 54 }).eligible, false, 'Rebecca');
});

// ATO, How to calculate your CGT, example 'working out CGT for multiple assets', Rhi.
// https://www.ato.gov.au/individuals-and-families/investments-and-assets/capital-gains-tax/calculating-your-cgt/how-to-calculate-your-cgt
// The property's $70,000 gain is the other discount gain. The example has no year or share dates, so those are made up.
test('CGT parcels: ATO example of Rhi', () => {
  amountsAre(cgtParcels({
    entity: 'individual', identification: 'first_in_first_out',
    parcels: [{ parcel: 'P1', security: 'Shares', acquired: '2023-07-03', units: '1000', acquisition_cost: '10000', incidental_costs: '0', ownership_costs: '0' }],
    disposals: [{ security: 'Shares', date: '2026-05-01', units: '1000', capital_proceeds: '5500', incidental_costs: '0' }],
    other_discount_capital_gains: '70000', other_capital_gains: '0', other_capital_losses: '0', prior_net_capital_losses: '0',
    year: '2025-26', scope_confirmed: true,
  }).amounts, { capital_losses: 4500, total_capital_gains: 70000, net_capital_gain: 32750 }, 'Rhi');
});

// ATO, Calculating CGT on a rollover asset, example Sergio and Nina.
// https://www.ato.gov.au/individuals-and-families/investments-and-assets/capital-gains-tax/relationship-breakdown-and-capital-gains-tax/calculating-cgt-on-a-rollover-asset
// The page gives 1 cost base, so the lower reduced cost base is made up.
test('CGT rollover: ATO example of Sergio and Nina', () => {
  const { amounts, acquired_for_discount: discountFrom } = cgtRollover({
    rollover: 'marriage_breakdown', year: '2025-26', scope_confirmed: true,
    facts: {
      transferor: 'individual', event: 'A1', event_date: '2026-04-01', basis: 'court_order', trading_stock: false,
      transferor_acquired: '1996-01-01', cost_base: '162500', reduced_cost_base: '160000', asset_class: 'ordinary',
    },
  });
  assert.equal(Number(amounts.cost_base) + 162500, 325000, 'Sergio\'s half and Nina\'s own half');
  assert.equal(Number(amounts.reduced_cost_base), 160000);
  assert.equal(discountFrom, '1996-01-01');
});

// ATO, Small business roll-over, examples Luke and Nicky. The page gives months, so the days are made up.
// https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/incentives-and-concessions/small-business-cgt-concessions/small-business-roll-over
test('CGT rollover: ATO small business examples Luke and Nicky', () => {
  const rollover = (facts) => cgtRollover({
    rollover: 'small_business', year: '2020-21', scope_confirmed: true, facts: { basic_conditions_met: true, ...facts },
  });
  // With no asset listed the calculator leaves the end of the period unworked, so Luke lists 1 that does not qualify.
  const luke = rollover({
    capital_gain: '80000', disregarded: '80000', last_cgt_event: '2020-09-15',
    replacement_assets: [{ label: 'None', date: '2022-09-01', first_element_cost_base: '0', incidental_costs: '0', qualifies: false }],
  });
  assert.deepEqual([luke.cgt_event, Number(luke.amounts.capital_gain_at_period_end)], ['J5', 80000]);
  assert.match(luke.cgt_event_date, /^2022-09-/);
  const nicky = rollover({
    capital_gain: '700000', disregarded: '700000', last_cgt_event: '2020-10-15',
    replacement_assets: [
      { label: 'Premises', date: '2021-11-15', first_element_cost_base: '300000', incidental_costs: '0', qualifies: true },
      { label: 'Improvements', date: '2021-11-30', first_element_cost_base: '150000', incidental_costs: '0', qualifies: true },
    ],
  });
  assert.deepEqual([nicky.cgt_event, Number(nicky.amounts.amount_incurred), Number(nicky.amounts.capital_gain_at_period_end)], ['J6', 450000, 250000]);
  assert.match(nicky.cgt_event_date, /^2022-10-/);
});

// ATO, exempt current pension income examples, last updated 3 July 2024. The page works in whole dollars.
// https://www.ato.gov.au/api/public/content/0-83624740-7155-48e1-a732-e7dcbaa88a62
// The columns are exempt income, tax, refundable offsets left and the amount due after the $259 levy.
test('SMSF tax: the ATO\'s 2 part-year exempt current pension income examples', () => {
  for (const [name, segregated, unsegregated, proportion, ...expected] of [
    ['segregated, part year', '100000', '134200', '0', 100000, 20130, 41870, -41611],
    ['not segregated, part year', '0', '244200', '0.375', 91575, 22894, 39106, -38847],
  ]) {
    const { amounts } = smsfTax({
      complying_fund: true, australian_superannuation_fund: true, assessable_contributions: '0', no_tfn_contributions: '0',
      net_non_arms_length_income: '0', general_expense_non_arms_length_income: '0', segregated_pension_income: segregated,
      unsegregated_income: unsegregated, exempt_proportion: proportion, segregated_non_current_income: '0', deductions: '0',
      contribution_deductions: '0', non_refundable_offsets: '0', carry_forward_offsets: '0', refundable_offsets: '62000',
      eligible_credits: '0', payg_instalments: '0', interest_charge: '0', disregarded_small_fund_assets: false,
      newly_registered: false, wound_up: false, year: '2023-24', scope_confirmed: true,
    });
    assert.deepEqual(['exempt_current_pension_income', 'tax_on_taxable_income', 'tax_offset_refunds', 'amount_due_or_refundable']
      .map((key) => Math.round(Number(amounts[key]))), expected, name);
  }
});

// ATO, SMSF annual return 2025 instructions, example 'calculating closing account balance', for 2024-25.
// https://www.ato.gov.au/print/section/0ca0e83c-0d2f-4739-99d7-084d41f61f72
// Earnings before tax are $5,000 + $2,000 − $1,000 audit fee − $259 levy. The contribution date is made up.
test('SMSF member allocation: ATO closing account balance example', () => {
  amountsAre(smsfMemberAllocation({
    accounts: [{ label: 'Member', kind: 'accumulation', opening_balance: '50000', transactions: [{ date: '2024-07-01', type: 'concessional_contribution', amount: '12000' }] }],
    net_earnings: '5741', income_tax: '2500', allocation_method: 'daily_weighted_balance', year: '2024-25', scope_confirmed: true,
  }).amounts, { closing_balances: 65241 }, 'Member');
});

// ATO, Calculating the early stage investor tax offset, example Georgia Co.
// https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/incentives-and-concessions/tax-incentives-for-innovation/tax-incentives-for-early-stage-investors/calculating-the-early-stage-investor-tax-offset
// The page takes each company as qualifying, so the facts that make it qualify are made up.
test('early stage investor offset: ATO example of Georgia Co', () => {
  for (const [name, year, paid, others, carriedForward, offset] of [
    ['Georgia Co, once affiliates use the cap', '2016-17', '2000000', '200000', '0', 0],
  ]) {
    const { amounts } = esic({
      investor: 'company', affiliate_of_company: false, ess_interests: false, more_than_30_percent: false, amount_paid: paid,
      non_cash_benefit: '0', disclosure_exemption: true, incorporated_year: '2015-16', abr_registered_year: 'none',
      expenses_three_prior_years: '0', total_expenses_previous_year: '300000', assessable_income_previous_year: '20000',
      accelerating_commercialisation_grant: '0', rd_clawback_income: '0', listed: false, foreign_company: false, innovation_items: [1, 6],
      principles_test: false, other_offsets: others, carried_forward_offsets: carriedForward, year, scope_confirmed: true,
    });
    assert.equal(Number(amounts.tax_offset), offset, name);
  }
});

// Queensland Building and Construction Commission, Calculating the premium: $200,000 excluding GST at 0.575%.
// https://www.qbcc.qld.gov.au/running-business/home-warranty-insurance-obligations/calculating-premium
// The page's other example, $202,396, rounds the total to $1,164. Section 72(2) of the Building and Construction
// Industry (Portable Long Service Leave) Act 1991 (Qld) rounds each of the 3 levies, which gives $708 + $202 + $253 = $1,163.
// https://www.legislation.qld.gov.au/view/whole/html/inforce/current/act-1991-090
test('portable long service leave levy: Queensland example', () => {
  const levy = (cost) => portableLslLevy({ jurisdiction: 'qld', scheme: 'construction', year: '2026-27', scope_confirmed: true, project_cost: cost, partial_exemption: false }).amounts;
  amountsAre(levy('200000'), { levy: 1150 }, '$200,000');
  amountsAre(levy('202396'), { lsl_levy: 708, training_levy: 202, whs_levy: 253, levy: 1163 }, '$202,396');
});

// ATO, Super guarantee employer obligations course, module 4, examples Amanda and Kylie, for 2025-26.
// https://www.ato.gov.au/businesses-and-organisations/super-for-employers/quarterly-super-to-30-june-2026/super-guarantee-employer-obligations-online-course/module-4-calculating-super-guarantee
// ATO, What payments are qualifying earnings, example Amir, from 1 July 2026.
// https://www.ato.gov.au/businesses-and-organisations/super-for-employers/paying-super-on-payday/what-payments-are-qualifying-earnings
// The pages give dollar totals. The hours and hourly rates that reach them, and dates other than Amir's, are made up.
// Amanda's $50 overtime bonus is left out, so her overtime here is the $200 alone.
test('casual overtime: super in ATO examples Amanda, Kylie and Amir', () => {
  const overtime = [{ hours: '4', percent: '200', overtime: true }];
  for (const [name, payday, rate, hours, lines, earnings, superGuarantee] of [
    ['Amanda', '2025-09-15', '25', '120', overtime, 3000, 360],
    ['Kylie', '2025-09-15', '80', '100', [], 8000, 960],
    ['Amir', '2026-07-10', '40', '75', [], 3000, 360],
  ]) {
    const result = casualOvertime({
      payday, base_rate: rate, casual_loading: '0', ordinary_hours: hours, lines, leave_hours: '0', leave_loading: '0', leave_loading_overtime: false,
    });
    assert.deepEqual([result.ote, result.superGuarantee], [earnings, superGuarantee], name);
  }
});

// ATO, Fringe benefits tax return 2026 instructions, item 23, examples 9 (debt waiver), 12 (living away from home) and 16 (residual).
// https://www.ato.gov.au/forms-and-instructions/fringe-benefits-tax-return-2026-instructions/item-23-fringe-benefit-categories-for-fbt-return-2026
const FBT_2026 = { fbtRate: '47', ended: '2026' };
const lafha = (allowance, room, food, spent, normal, adultDays) => fbtLafha({
  method: 'maintains-home', allowance, accommodationComponent: room, accommodationExpenses: room, foodComponent: food,
  foodExpenses: spent, normalFoodAmount: normal, adultDays, childDays: '0',
}, FBT_2026);

test('FBT debt waiver and residual benefits: ATO return examples 9 and 16', () => {
  assert.equal(fbtDebtWaiver({ waived: '500', fbtYear: '2025-26', commercialBadDebt: false }).taxableValue, 500);
  // The calculator leaves out the otherwise deductible rule, so the amount is the 25% private share of the $8,000 bills.
  assert.equal(fbtResidual({ method: 'external-notional', periodType: 'non-period', amount: '2000', contribution: '0', available: '0', type: '1' }, FBT_2026).taxableValue, 2000);
});

// The 12-month rule stops the reduction after 40 weeks, so the components are the first 40 weeks (280 days) only.
test('FBT living away from home: ATO return example 12', () => {
  const result = lafha('30732', '14000', '9640', '9640', '0', '280');
  assert.deepEqual([result.exemptAccommodation, result.exemptFood, result.taxableValue], [14000, 7960, 8772]);
});

// ATO, Fringe benefits tax: a guide for employers, chapter 11, the $933, $900, $630 and $730 weekly allowances.
// https://www.ato.gov.au/law/view/document?DocID=SAV%2FFBTGEMP%2F00012
// The $730 example accepts the Commissioner's reasonable $233 as the food spending.
test('FBT living away from home: ATO guide examples', () => {
  for (const [allowance, room, food, spent, normal, exemptFood, taxable] of [
    ['933', '700', '233', '233', '42', 233, 0], ['900', '500', '320', '260', '0', 260, 140],
    ['630', '350', '200', '200', '42', 200, 80], ['730', '350', '300', '233', '0', 233, 147],
  ]) {
    const result = lafha(allowance, room, food, spent, normal, '7');
    assert.deepEqual([result.exemptFood, result.taxableValue], [exemptFood, taxable], `$${allowance}`);
  }
});
