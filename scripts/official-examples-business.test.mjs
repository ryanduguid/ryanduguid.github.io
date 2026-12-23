// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Business and state tax calculators against figures an official source published. Each input and expected figure
// was typed from the page or Act named beside it, never from this site or its engine. All were read on
// 23 December 2026, and the Victorian 2027 rates on 24 December 2026. Where a page leaves out a fact the calculator needs, or publishes a rate without an example, the test
// supplies the fact or the amount. The second half works 4 areas again from the legislation and compares generated inputs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alcoholExcise } from '../assets/alcohol-excise.mjs';
import { cgtConcessions } from '../assets/cgt-concessions.mjs';
import { div7aMinimumRepayment } from '../assets/div7a.mjs';
import { esicFigures } from '../assets/esic.mjs';
import { foreignResidentWithholding } from '../assets/foreign-resident-withholding.mjs';
import { insuranceDuty } from '../assets/insurance-duty.mjs';
import { motorVehicleDuty } from '../assets/motor-vehicle-duty.mjs';
import { nrwFigures } from '../assets/non-resident-withholding.mjs';
import { payrollGroupAmounts } from '../assets/payroll-tax-group.mjs';
import { payrollMonthlyAmounts } from '../assets/payroll-tax-monthly.mjs';
import { prepayments } from '../assets/prepayments.mjs';
import { rvfFigures } from '../assets/residential-vacancy-fee.mjs';
import { smsfTax } from '../assets/smsf-tax.mjs';
import { thinCapitalisation } from '../assets/thin-capitalisation.mjs';
import { tradingStock } from '../assets/trading-stock.mjs';
import { vicPropertyTaxes } from '../assets/vic-property-taxes.mjs';

const ATO = 'https://www.ato.gov.au';
const SOURCES = {
  fixedRatio: `${ATO}/businesses-and-organisations/corporate-tax-measures-and-assurance/thin-capitalisation/understanding-thin-capitalisation/how-the-rules-work/fixed-ratio-test`,
  pcg20252: `${ATO}/law/view/document?docid=COG/PCG20252/NAT/ATO/00001`,
  smsf2025: `${ATO}/api/public/content/0-0ca0e83c-0d2f-4739-99d7-084d41f61f72`,
  frcgw: `${ATO}/api/public/content/0-2f5524ea-eb96-464a-b5e5-b3779f4e2379`,
  div7aLoans: `${ATO}/businesses-and-organisations/corporate-tax-measures-and-assurance/private-company-benefits-division-7a-dividends/in-detail/division-7a-loans`,
  td201515: `${ATO}/law/view/pdf/pbr/td2015-015.pdf`,
  prepaid2026: `${ATO}/api/public/content/0-3a8a1b7d-086d-40b2-abfe-55615b4f3528`,
  tradingStock: `${ATO}/businesses-and-organisations/income-deductions-and-concessions/income-and-deductions-for-business/accounting-for-trading-stock/simplified-trading-stock-rules`,
  vacancyFee: `${ATO}/individuals-and-families/investments-and-assets/foreign-investment-in-australia/vacancy-fee-return-for-foreign-owners`,
  esic: `${ATO}/businesses-and-organisations/income-deductions-and-concessions/incentives-and-concessions/tax-incentives-for-innovation/tax-incentives-for-early-stage-investors/calculating-the-early-stage-investor-tax-offset`,
  esicT8: `${ATO}/forms-and-instructions/individual-supplementary-tax-return-2026-instructions/tax-offset-questions-t3-t9-supplementary-tax-return-2026/t8-early-stage-investor-2026`,
  alcoholGuide: `${ATO}/law/view/document?docid=SAV/ALCOHOL/00007`,
  alcoholRemission: `${ATO}/businesses-and-organisations/gst-excise-and-indirect-taxes/excise-on-alcohol/excise-remissions-for-excisable-alcohol/remission-scheme-for-alcohol-manufacturers`,
  nonResidentRates: `${ATO}/individuals-and-families/investments-and-assets/foreign-resident-investments/interest-unfranked-dividends-and-royalties`,
  nswGrouping: 'https://www.revenue.nsw.gov.au/taxes-duties-levies-royalties/payroll-tax/grouping/what-is-payroll-tax-grouping',
  saPayroll: 'https://www.revenuesa.sa.gov.au/forms-and-publications/documents/guides-to-legislation/guide-to-legislation-payroll-tax/2026-27-guide-to-legislation-payroll-tax',
  vicMotor: 'https://www.sro.vic.gov.au/about-us/rates-and-statistics/current-rates/motor-vehicle-duty-current-rates',
  vicInsurance: 'https://www.sro.vic.gov.au/businesses-and-organisations/insurance-duty/understanding-insurance-duty',
  qldInsurance: 'https://qro.qld.gov.au/duties/insurance-duty/rates/',
  vicWindfall: 'https://www.sro.vic.gov.au/owning-property/windfall-gains-tax/understanding-windfall-gains-tax',
  vicVacant: 'https://www.sro.vic.gov.au/about-us/rates-and-statistics/current-rates/vacant-residential-land-tax-current-rates',
};

/** Names the test by the calculator, the source's own name for the example and its address. */
const official = (calculator, example, source, run) => test(`${calculator}: ${example} (${SOURCES[source]})`, run);

// Thin capitalisation -------------------------------------------------------------------------------------------

const thinCall = (changes) => ({ test: 'fixed_ratio', entity_class: 'general_class_investor', plantation_forestry_entity: false,
  special_purpose_entity: false, outward_investor_only: false, associate_inclusive_debt_deductions: '5000000',
  debt_deductions: [{ label: 'Interest', amount: '5000000' }], year: '2025-26', scope_confirmed: true,
  interest_and_equivalent_income: '0', taxable_income: '0', division_40_43_deductions: '0', ...changes });

// The ATO works in single dollars, which the $2 million exemption would cover, so each figure is taken 100,000 times.
official('Thin capitalisation', 'Example: Fixed ratio test (corporate tax entity), every figure times 100,000', 'fixedRatio', () => {
  const { amounts } = thinCapitalisation(thinCall({ interest_and_equivalent_income: '1000000', taxable_income: '0',
    division_40_43_deductions: '2000000', excess_tax_ebitda_amount: '4000000' }));
  assert.equal(amounts.net_debt_deductions, '4000000.00');
  assert.equal(amounts.tax_ebitda, '10000000.00');
  assert.equal(amounts.fixed_ratio_earnings_limit, '3000000.00');
  assert.equal(amounts.total_disallowed_amount, '1000000.00');
});

// The example states tax EBITDA of $30 million after net debt deductions of $3 million, so taxable income is $27 million.
official('Thin capitalisation', 'paragraph 353, Aus Co', 'pcg20252', () => {
  const { amounts } = thinCapitalisation(thinCall({ associate_inclusive_debt_deductions: '3000000',
    debt_deductions: [{ label: 'Interest', amount: '3000000' }], taxable_income: '27000000' }));
  assert.equal(amounts.tax_ebitda, '30000000.00');
  assert.equal(amounts.fixed_ratio_earnings_limit, '9000000.00');
  assert.equal(amounts.total_disallowed_amount, '0.00');
});

// SMSF tax --------------------------------------------------------------------------------------------------------

const smsfCall = (changes) => ({ complying_fund: true, australian_superannuation_fund: true, assessable_contributions: '0',
  no_tfn_contributions: '0', net_non_arms_length_income: '0', general_expense_non_arms_length_income: '0', segregated_pension_income: '0',
  unsegregated_income: '0', exempt_proportion: '0', segregated_non_current_income: '0', deductions: '0', contribution_deductions: '0',
  non_refundable_offsets: '0', carry_forward_offsets: '0', refundable_offsets: '0', eligible_credits: '0', payg_instalments: '0',
  interest_charge: '0', disregarded_small_fund_assets: false, newly_registered: false, wound_up: false, year: '2024-25',
  scope_confirmed: true, ...changes });
const smsfHas = (changes, expected) => {
  const { amounts } = smsfTax(smsfCall(changes));
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((key) => [key, Number(amounts[key])])), expected);
};

official('SMSF tax', 'Appendix 1 Example 1: assets not segregated', 'smsf2025', () => smsfHas(
  { unsegregated_income: '234200', exempt_proportion: '0.5', refundable_offsets: '62000' },
  { gross_income: 234200, exempt_current_pension_income: 117100, total_assessable_income: 117100, taxable_income: 117100,
    tax_on_taxable_income: 17565, gross_tax: 17565, subtotal_2: 17565, tax_payable: 0, tax_offset_refunds: 44435, supervisory_levy: 259,
    amount_due_or_refundable: -44176 }));
official('SMSF tax', 'Appendix 1 Example 2: assets are segregated', 'smsf2025', () => smsfHas(
  { segregated_pension_income: '200000', segregated_non_current_income: '34200', refundable_offsets: '62000' },
  { gross_income: 234200, exempt_current_pension_income: 200000, total_assessable_income: 34200, tax_on_taxable_income: 5130,
    tax_payable: 0, tax_offset_refunds: 56870, amount_due_or_refundable: -56611 }));
official('SMSF tax', 'Appendix 1 Example 3: SMSF expenses', 'smsf2025', () => smsfHas(
  { unsegregated_income: '60000', exempt_proportion: '0.8', deductions: '100' },
  { exempt_current_pension_income: 48000, total_assessable_income: 12000, taxable_income: 11900 }));
official('SMSF tax', 'calculating B Gross tax (with non-arm’s length income), SMSF BB', 'smsf2025', () => smsfHas(
  { assessable_contributions: '10000', net_non_arms_length_income: '15000', general_expense_non_arms_length_income: '6000',
    // Rent of $23,000 less $8,000 is label U; the other deductions are $4,000 of accounting and $1,000 against contributions.
    deductions: '5000', contribution_deductions: '1000' },
  { taxable_income: 20000, non_arms_length_component: 11000, low_tax_component: 9000, tax_on_taxable_income: 6300, gross_tax: 6300 }));
official('SMSF tax', 'the $2,175 of gross tax (SMSF B) through T2, T3 and T5', 'smsf2025', () => {
  const fund = { unsegregated_income: '14500' };
  smsfHas(fund, { tax_on_taxable_income: 2175, gross_tax: 2175 });
  smsfHas({ ...fund, non_refundable_offsets: '675' }, { subtotal_1: 1500 });
  smsfHas({ ...fund, carry_forward_offsets: '675' }, { subtotal_2: 1500 });
  smsfHas({ ...fund, non_refundable_offsets: '675', refundable_offsets: '500' }, { subtotal_2: 1500, tax_payable: 1000, tax_offset_refunds: 0 });
  smsfHas({ ...fund, non_refundable_offsets: '675', refundable_offsets: '2000' }, { subtotal_2: 1500, tax_payable: 0, tax_offset_refunds: 500 });
  smsfHas({ ...fund, non_refundable_offsets: '175', carry_forward_offsets: '2500' }, { subtotal_1: 2000, subtotal_2: 0, carry_forward_offsets_unused: 500 });
});
official('SMSF tax', 'entitlement to a no-TFN tax offset, the $3,200 SMSF E2 paid for 2023-24', 'smsf2025', () => smsfHas(
  { assessable_contributions: '10000', no_tfn_contributions: '10000', year: '2023-24' }, { no_tfn_contributions_tax: 3200 }));

// Foreign resident capital gains withholding ----------------------------------------------------------------------

const incomeYear = (iso) => {
  const first = Number(iso.slice(0, 4)) - (iso.slice(5) < '07-01' ? 1 : 0);
  return `${first}-${String((first + 1) % 100).padStart(2, '0')}`;
};
const NONE = { document: 'none' };
const CERTIFICATE = { document: 'clearance_certificate' };
const frcgwCall = (date, price, vendors, changes = {}) => ({ payment: 'capital_gains', acquisition_date: date,
  asset: 'taxable_australian_real_property', market_value: price, cost_base_first_element: price, option_payments: '0', sale_price: price,
  vendors, exclusion: null, class_variation_to_nil: false, year: incomeYear(date), scope_confirmed: true, ...changes });
const withheld = (...args) => {
  const r = foreignResidentWithholding(frcgwCall(...args));
  return [Number(r.amounts.amount_payable), ...r.vendors.map((v) => Number(v.amount))];
};
const half = (document) => ({ interest: '50', ...document });

official('Foreign resident withholding', 'contract signed before 1 January 2025, Jane and Toni', 'frcgw', () => {
  assert.equal(withheld('2024-12-16', '1200000', [{ interest: '100', ...NONE }])[0], 150000);
  assert.equal(withheld('2025-01-02', '1200000', [{ interest: '100', ...NONE }])[0], 180000);
});
official('Foreign resident withholding', '15% withheld from sale, Willow and Stanley', 'frcgw',
  () => assert.deepEqual(withheld('2025-01-08', '600000', [half(CERTIFICATE), half(NONE)]), [45000, 0, 45000]));
official('Foreign resident withholding', 'no withholding, Maisie and Max, and the note without certificates', 'frcgw', () => {
  assert.equal(withheld('2025-01-14', '650000', [half(CERTIFICATE), half(CERTIFICATE)])[0], 0);
  assert.deepEqual(withheld('2025-01-14', '650000', [half(NONE), half(NONE)]), [97500, 48750, 48750]);
});
official('Foreign resident withholding', 'joint owners and a variation to 5%, Zac and Jen', 'frcgw', () => {
  assert.deepEqual(withheld('2025-02-01', '1000000', [half(NONE), half(CERTIFICATE)]), [75000, 75000, 0]);
  assert.deepEqual(withheld('2025-02-01', '1000000', [half({ document: 'variation', rate: '0.05', maximum_price: '1000000' }), half(CERTIFICATE)]),
    [25000, 25000, 0]);
});
official('Foreign resident withholding', 'multiple foreign resident vendors, Kim', 'frcgw', () => {
  const third = { interest: '1', ...NONE };
  assert.deepEqual(withheld('2025-01-11', '1300000', [third, third, third]), [195000, 65000, 65000, 65000]);
});

// Division 7A -----------------------------------------------------------------------------------------------------

// The page takes the benchmark rate as an input, so the ATO's earlier rates work. The ATO rounds to the dollar.
official('Division 7A repayment', 'minimum yearly repayment, 2015 and 2016', 'div7aLoans', () => {
  assert.equal(Math.round(div7aMinimumRepayment('55000', '5.95', '7').repayment), 9835);
  assert.equal(Math.round(div7aMinimumRepayment('50430', '5.45', '6').repayment), 10079);
});
official('Division 7A repayment', 'TD 2015/15 example, $100,000', 'td201515',
  () => assert.equal(Math.round(div7aMinimumRepayment('100000', '5.45', '7').repayment), 17565));

// Prepayments -----------------------------------------------------------------------------------------------------

const prepaid = (changes) => prepayments({ taxpayer: 'small_business_entity', individual: false, business_expenditure: true, chose_82kzmd: false,
  agreement_date: changes.incurred, exclusion: 'none', tax_shelter: false, year: '2025-26', scope_confirmed: true, ...changes })
  .schedule.map((row) => [row.year, Math.round(Number(row.deduction))]).filter(([, amount]) => amount);

// The guide's Martin example is left out: it counts 182 days from 1 January to 30 June 2026, which has 181, and its $572 is not
// $1,250 x 182 / 396 ($574.49) or $1,250 x 181 / 396 ($571.34).
official('Prepayments', 'eligible service period greater than 12 months, Tom Pty Ltd', 'prepaid2026', () => assert.deepEqual(
  prepaid({ expenditure: '15000', incurred: '2026-05-31', service_start: '2026-06-01', service_end: '2027-06-30' }),
  [['2025-26', 1139], ['2026-27', 13861]]));
official('Prepayments', '12 months or less but ending after the next income year, Noel Pty Ltd', 'prepaid2026', () => assert.deepEqual(
  prepaid({ expenditure: '10200', incurred: '2026-06-30', service_start: '2026-07-15', service_end: '2027-07-14' }),
  [['2026-27', 9809], ['2027-28', 391]]));

// Trading stock ---------------------------------------------------------------------------------------------------

const stock = (opening, closing, choice) => tradingStock({ entity: 'small_business_entity', opening_value: opening,
  items: [{ cost: closing, market_selling_value: closing, replacement_value: closing, method: 'cost' }], estimated_closing_value: closing,
  simplified_choice: choice, year: '2025-26', scope_confirmed: true });

official('Trading stock', 'trading stock estimate, Colin', 'tradingStock', () => {
  const r = stock('6800', '7820', true);
  assert.deepEqual([r.simplifiedAvailable, r.assessableIncrease, r.closingValue], [true, 0, 6800]);
});
official('Trading stock', 'value of trading stock changes, Joel', 'tradingStock', () => {
  assert.equal(stock('5600', '8000', true).assessableIncrease, 0);
  const more = stock('5600', '12000', false);
  assert.deepEqual([more.simplifiedAvailable, more.assessableIncrease], [false, 6400]);
});

// Vacancy fee -----------------------------------------------------------------------------------------------------

official('Vacancy fee', 'calculating the vacancy fee, Myeong', 'vacancyFee', () => {
  const fee = (start, year) => rvfFigures({ vacancy_year_start: start, held_full_vacancy_year: true, residentially_occupied_days: 0,
    return_lodged_on_time: true, exemption: null, acquisition_basis: 'notifiable_action', ownership: 'sole', application_fee_waiver: 'none',
    vacancy_fee_waiver_or_remission: false, year, scope_confirmed: true, application_fee_payable: '13200' }).vacancyFee;
  assert.equal(fee('2022-08-01', '2022-23'), 13200);
  assert.equal(fee('2023-08-01', '2023-24'), 13200);
  assert.equal(fee('2024-08-01', '2024-25'), 26400);
});

// Early stage investor offset -------------------------------------------------------------------------------------

const investor = (year, paid, carried, changes = {}) => {
  const first = Number(year.slice(0, 4));
  return esicFigures({ investor: 'individual', affiliate_of_company: false, ess_interests: false, more_than_30_percent: false, amount_paid: paid,
    non_cash_benefit: '0', disclosure_exemption: true, incorporated_year: incomeYear(`${first}-01-01`), abr_registered_year: 'none',
    expenses_three_prior_years: '0', total_expenses_previous_year: '300000', assessable_income_previous_year: '20000',
    accelerating_commercialisation_grant: '0', rd_clawback_income: '0', listed: false, foreign_company: false, innovation_items: [1, 6],
    principles_test: false, other_offsets: '0', carried_forward_offsets: carried, year, scope_confirmed: true, ...changes }).taxOffset;
};
official('Early stage investor offset', 'the $200,000 cap, Savannah and Jason', 'esic', () => {
  assert.equal(investor('2016-17', '4000000', '0'), 200000);
  assert.equal(investor('2017-18', '950000', '50000'), 150000);
});
// The page takes 1 company at a time, so the second takes the first's offset as already claimed.
official('Early stage investor offset', 'current year offset with an amount carried forward, Alex', 'esicT8', () => {
  const first = investor('2025-26', '500000', '60000');
  const second = investor('2025-26', '250000', '60000', { other_offsets: String(first) });
  assert.deepEqual([first, second, first + second], [100000, 40000, 140000]);
});

// Alcohol excise --------------------------------------------------------------------------------------------------

official('Alcohol excise', 'Example 6M, Bottler’s Gin', 'alcoholGuide', () => {
  const r = alcoholExcise({ lines: [{ date: '2025-02-10', product: 'spirit', volume_litres: '840', strength_percent: '37.2' }], year: '2024-25', scope_confirmed: true });
  assert.equal(r.exciseDuty, 32586.44);
});
official('Alcohol excise', 'pro-rata remission cap for a licence from 30 October 2026', 'alcoholRemission', () => {
  const r = alcoholExcise({ lines: [{ date: '2026-11-10', product: 'spirit', volume_litres: '20000', strength_percent: '40', remission: true }],
    year: '2026-27', scope_confirmed: true, remission_used_this_year: '0', manufacturer_from: '2026-10-30', duty_paid: false });
  assert.equal(Math.round(r.exciseDuty - r.netDuty), 267397);
});

// Interest, dividends and royalties to non-residents --------------------------------------------------------------

// Published rates, not a worked example: none for an income year the page offers was found.
official('Non-resident withholding', 'tax rates for foreign residents, non-treaty countries', 'nonResidentRates', () => {
  const payment = (type, more = {}) => nrwFigures({ payment_type: type, payment: '1000', year: '2025-26', scope_confirmed: true, treaty_rate: null,
    exempt: false, already_withheld: '0', ...more }).withholding;
  assert.equal(payment('interest'), 100);
  assert.equal(payment('dividend', { franked_amount: '0', conduit_foreign_income: '0' }), 300);
  assert.equal(payment('royalty'), 300);
});

// Payroll tax -----------------------------------------------------------------------------------------------------

official('Payroll tax for a group', 'Calculating group liability', 'nswGrouping', () => {
  const r = payrollGroupAmounts({ jurisdiction: 'nsw', employer: 'A', persons: [{ id: 'A', taxable_wages: '500000', interstate_wages: '800000' },
    { id: 'B', taxable_wages: '100000', interstate_wages: '600000' }], employed_all_year: true, year: '2026-27', scope_confirmed: true,
  related_bodies_corporate: [['A', 'B']], designated_group_employers: ['A'] });
  assert.equal(Number(r.group_deduction), 360000);
});
const southAustralia = (estimated, interstate, month) => Number(payrollMonthlyAmounts({ jurisdiction: 'sa', month: '2027-03', taxable_wages: month,
  interstate_wages: '0', estimated_taxable_wages: estimated, estimated_interstate_wages: interstate, group_member: false, employed_all_year: true,
  year: '2026-27', scope_confirmed: true }).total);
official('Payroll tax by month', 'Non-group, M.Ployer Pty Ltd, wages in South Australia only', 'saPayroll',
  () => assert.equal(southAustralia('4200000', '0', '350000'), 14850));
official('Payroll tax by month', 'Non-group, M.Ployer Pty Ltd, wages in South Australia and Victoria', 'saPayroll',
  () => assert.equal(southAustralia('500000', '1500000', '40000'), 1361.25));

// Duties and property taxes ---------------------------------------------------------------------------------------

const victorianCar = (value) => motorVehicleDuty({ jurisdiction: 'vic', vehicle_class: 'passenger', dutiable_value: value, duty_date: '2026-09-01',
  year: '2026-27', scope_confirmed: true, green_car: false, primary_producer: false }).duty;
// $8.40 to $80,809, $10.40 to $100,000, $14 to $150,000 and $18 above, for each $200 or part.
official('Motor vehicle duty', 'rates from 1 July 2026 for other passenger cars, at each cut-out', 'vicMotor', () => {
  for (const [value, units, rate] of [['80809', 405, 8.4], ['80810', 405, 10.4], ['100000', 500, 10.4], ['100001', 501, 14],
    ['150000', 750, 14], ['150001', 751, 18]]) assert.equal(victorianCar(value), Math.round(units * rate * 100) / 100, value);
});
const insured = (jurisdiction, kind, premium) => insuranceDuty({ jurisdiction, class: kind, premium, effected_date: '2026-09-01', year: '2026-27',
  scope_confirmed: true }).duty;
official('Insurance duty', 'Example calculation on a $500 non-business premium, gross premium $577.50', 'vicInsurance',
  () => assert.equal(insured('vic', 'general', '577.50'), 57.75));
official('Insurance duty', 'class 1 and class 2 general insurance at 9% of the premium including GST', 'qldInsurance',
  () => ['class_1', 'class_2'].forEach((kind) => assert.equal(insured('qld', kind, '1100'), 99)));

const windfall = (uplift) => vicPropertyTaxes({ tax: 'windfall_gains', year: '2026', scope_confirmed: true,
  parcels: [{ civ_before: '1000000', civ_after: String(1000000 + uplift) }] }).total;
official('Windfall gains tax', 'uplifts of $400,000 and $600,000', 'vicWindfall', () => {
  assert.equal(windfall(400000), 187500);
  assert.equal(windfall(600000), 300000);
});
official('Vacant residential land tax', '1%, 2% and 3% of capital improved value by years liable', 'vicVacant', () => {
  const vacant = (previous, before, year = '2026') => vicPropertyTaxes({ tax: 'vacant_residential_land', year, scope_confirmed: true,
    capital_improved_value: '500000', residential_land: 'vacant_home', new_residential_concession: false, liable_previous_tax_year: previous,
    liable_tax_year_before: before }).total;
  assert.deepEqual([vacant(false, false), vacant(true, false), vacant(true, true)], [5000, 10000, 15000]);
  assert.deepEqual([vacant(false, false, '2027'), vacant(true, false, '2027'), vacant(true, true, '2027')], [5000, 10000, 15000]);
});

// Separate calculations from the legislation ----------------------------------------------------------------------

/** Mulberry32, so every run draws the same inputs. */
function seeded(seed) {
  let s = seed;
  const next = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const upTo = (n) => Math.floor(next() * (n + 1));
  return { upTo, chance: (p) => next() < p, pick: (list) => list[upTo(list.length - 1)] };
}
/** Whole cents as a decimal string. */
const text = (c) => `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
/** n / d to the nearest whole number, a half away from nil. */
function nearest(n, d) {
  const [a, b] = [n < 0n ? -n : n, d];
  const q = (2n * a + b) / (2n * b);
  return Number(n < 0n ? -q : q);
}
const inCents = (amount) => Math.round(Number(amount) * 100);

// ITAA 1997 ss 820-35, 820-37, 820-50 to 820-56 and 820-427A, compilation of 27 August 2026:
// https://www.legislation.gov.au/C2004A05138/2026-08-27/2026-08-27/text/original/epub/OEBPS/document_9/document_9.html
// Every amount is in cents. The limit is kept as a fraction, top / bottom, until the last step.
function thinFromAct(x) {
  const dd = x.deductions.reduce((sum, item) => sum + item.amount, 0);
  const exempt = x.associates <= 200_000_000 || (x.outward && 10 * x.australian >= 9 * x.total);
  if (exempt) return { exempt, disallowed: 0, special: null };
  if (x.test === 'third_party_debt') return { exempt, disallowed: x.deductions.filter((item) => !item.third).reduce((sum, item) => sum + item.amount, 0), special: null };
  const net = dd - x.interest;
  const ebitda = Math.max(0, x.taxable - x.less + net + x.plus);
  const [top, bottom] = x.test === 'fixed_ratio' ? [3n, 10n]
    : [BigInt(x.group.expense), BigInt(x.group.profit + x.group.adjusted + x.group.depreciation + x.group.lossMaker)];
  const over = BigInt(net) * bottom - BigInt(ebitda) * top;
  const disallowed = over > 0n ? nearest(over, bottom) : 0;
  let special = null;
  const applied = {};
  if (x.test === 'fixed_ratio') {
    let room = over < 0n ? -over : 0n;
    special = 0n;
    for (const earlier of [...x.earlier].sort((a, b) => a.year.localeCompare(b.year))) {
      const wanted = earlier.available ? BigInt(earlier.amount) * bottom : 0n;
      const used = wanted < room ? wanted : room;
      room -= used;
      applied[earlier.year] = nearest(used, bottom);
      special += used;
    }
    special = nearest(special, bottom);
  }
  return { exempt, disallowed, special, applied };
}

test('thin capitalisation agrees with Subdivision 820-AA on 400 generated entities', () => {
  const r = seeded(820);
  const seen = { exempt: 0, disallowed: 0, special: 0, group: 0, third: 0 };
  for (let i = 0; i < 400; i += 1) {
    const kind = r.pick(['fixed_ratio', 'fixed_ratio', 'group_ratio', 'third_party_debt']);
    const deductions = Array.from({ length: 1 + r.upTo(2) }, (_, n) => ({ label: `Item ${n + 1}`, amount: r.upTo(400_000_000), third: r.chance(0.5) }));
    const dd = deductions.reduce((sum, item) => sum + item.amount, 0);
    const outward = r.chance(0.2);
    const total = 1_000_000_000 + r.upTo(1_000_000_000);
    const list = Array.from({ length: 6 }, () => (r.chance(0.4) ? r.upTo(100_000_000) : 0));
    const [franking, dividends, rd, forestry, s70, excess] = list;
    const depreciation = r.upTo(300_000_000);
    const fixed = kind === 'fixed_ratio';
    const x = { test: kind, deductions, associates: Math.max(dd, r.pick([dd, 200_000_000, 200_000_001])), outward, total,
      australian: r.pick([Math.ceil(total * 0.9), Math.floor(total * 0.9) - 1, r.upTo(total)]), interest: r.upTo(150_000_000),
      taxable: r.upTo(3_000_000_000) - 600_000_000, less: franking + dividends + rd, plus: depreciation + forestry + s70 + (fixed ? excess : 0),
      group: { expense: r.upTo(900_000_000), profit: r.upTo(4_000_000_000), adjusted: r.upTo(900_000_000), depreciation: 1 + r.upTo(500_000_000), lossMaker: r.upTo(90_000_000) },
      earlier: fixed && r.chance(0.6) ? [{ year: '2025-26', amount: r.upTo(90_000_000), available: r.chance(0.8) },
        { year: '2023-24', amount: r.upTo(90_000_000), available: r.chance(0.8) }] : [] };
    const expected = thinFromAct(x);
    // The page leaves open whether s 820-56 applies in an exempt year, so none is carried there.
    if (expected.exempt) x.earlier = [];
    const third = kind === 'third_party_debt';
    const call = { test: kind, entity_class: 'general_class_investor', plantation_forestry_entity: false, special_purpose_entity: false,
      outward_investor_only: outward, associate_inclusive_debt_deductions: text(x.associates), year: '2026-27', scope_confirmed: true,
      debt_deductions: deductions.map((item) => ({ label: item.label, amount: text(item.amount), ...(third ? { third_party: item.third } : {}) })),
      ...(outward ? { average_australian_assets: text(x.australian), average_total_assets: text(total) } : {}),
      ...(third ? {} : { interest_and_equivalent_income: text(x.interest), taxable_income: text(x.taxable), franking_credits: text(franking),
        associate_dividends: text(dividends), rd_notional_deductions: text(rd), division_40_43_deductions: text(depreciation),
        forestry_deductions: text(forestry), section_70_120_deductions: text(s70) }),
      ...(fixed ? { excess_tax_ebitda_amount: text(excess) } : {}),
      ...(x.earlier.length ? { frt_disallowed_amounts: x.earlier.map((e) => ({ ...e, amount: text(e.amount) })) } : {}),
      ...(kind === 'group_ratio' ? { gr_group_net_third_party_interest_expense: text(x.group.expense), gr_group_net_profit: text(x.group.profit),
        gr_group_adjusted_net_third_party_interest_expense: text(x.group.adjusted), gr_group_depreciation_and_amortisation: text(x.group.depreciation),
        ...(x.group.lossMaker ? { gr_group_negative_member_ebitda: [text(-x.group.lossMaker)] } : {}) } : {}) };
    const got = thinCapitalisation(call);
    const why = JSON.stringify(call);
    assert.equal(got.exemption !== null, expected.exempt, why);
    assert.equal(inCents(got.amounts.total_disallowed_amount), expected.disallowed, why);
    assert.equal(inCents(got.amounts.allowed_debt_deductions), dd - expected.disallowed, why);
    if (expected.special !== null) assert.equal(inCents(got.amounts.special_deduction), expected.special, why);
    // Section 820-56(3): the earliest year's amount is used first.
    for (const row of got.frt_disallowed_amounts ?? []) assert.equal(inCents(row.applied), expected.applied[row.year], why);
    // Section 820-50(2): each deduction bears the disallowed amount in proportion, here to the cent.
    got.debt_deductions.forEach((row, n) => assert.ok(!dd || Math.abs(inCents(row.disallowed) - (deductions[n].amount * expected.disallowed) / dd) <= 1, why));
    assert.equal(got.debt_deductions.reduce((sum, row) => sum + inCents(row.disallowed), 0), expected.disallowed, why);
    if (expected.exempt) seen.exempt += 1;
    if (expected.disallowed) seen.disallowed += 1;
    if (expected.special) seen.special += 1;
    if (expected.disallowed && kind === 'group_ratio') seen.group += 1;
    if (expected.disallowed && third) seen.third += 1;
  }
  assert.ok(Object.values(seen).every((n) => n >= 20), JSON.stringify(seen));
});

// ITAA 1997 ss 295-385, 295-390, 295-545(2A) and 295-610 (document_6 of the same compilation); Income Tax Rates Act 1986
// ss 26(1) and 29: 15% and 45%, and 32% more on no-TFN contributions. Whole dollars in, ten-thousandths of a dollar inside.
function smsfFromAct(x) {
  const exempt = x.segregated + Math.floor((x.unsegregated * x.perMille) / 1000);
  const assessable = x.contributions + x.nali + x.segregated + x.unsegregated + x.nonCurrent - exempt;
  const taxable = assessable > x.deductions ? assessable - x.deductions : 0;
  const withoutContributions = taxable - x.contributions + x.contributionDeductions;
  const component = Math.min(x.nali + x.expense, Math.max(0, withoutContributions));
  const gross = component * 4500 + (taxable - component) * 1500 + x.noTfn * 3200;
  // Offsets come off in turn: only the refundable ones can pay out.
  const afterFixed = Math.max(0, Math.max(0, gross - x.nonRefundable * 10000) - x.carried * 10000);
  const net = afterFixed - x.refundable * 10000;
  const levy = 259 + (x.isNew === x.wound ? 0 : x.isNew ? 259 : -259);
  return { taxable, component, gross, due: net + (levy + x.interest - x.credits - x.instalments) * 10000 };
}

test('SMSF tax agrees with Division 295 on 400 generated funds', () => {
  const r = seeded(295);
  let capped = 0;
  for (let i = 0; i < 400; i += 1) {
    const some = (most, p = 0.5) => (r.chance(p) ? r.upTo(most) : 0);
    const contributions = some(120000, 0.8);
    const x = { contributions, noTfn: r.chance(0.3) ? r.upTo(contributions) : 0, nali: some(40000), expense: some(10000, 0.3), segregated: some(90000, 0.3),
      unsegregated: some(200000, 0.8), perMille: r.upTo(1000), nonCurrent: some(50000, 0.3), nonRefundable: some(5000, 0.3), carried: some(5000, 0.3),
      refundable: some(30000), credits: some(2000, 0.3), instalments: some(15000), interest: some(500, 0.2), isNew: r.chance(0.2), wound: r.chance(0.2) };
    x.deductions = some(80000, 0.8);
    x.contributionDeductions = r.upTo(Math.min(x.deductions, contributions));
    const expected = smsfFromAct(x);
    const { amounts } = smsfTax(smsfCall({ assessable_contributions: String(contributions), no_tfn_contributions: String(x.noTfn),
      net_non_arms_length_income: String(x.nali), general_expense_non_arms_length_income: String(x.expense), segregated_pension_income: String(x.segregated),
      unsegregated_income: String(x.unsegregated), exempt_proportion: String(x.perMille / 1000), segregated_non_current_income: String(x.nonCurrent),
      deductions: String(x.deductions), contribution_deductions: String(x.contributionDeductions), non_refundable_offsets: String(x.nonRefundable),
      carry_forward_offsets: String(x.carried), refundable_offsets: String(x.refundable), eligible_credits: String(x.credits),
      payg_instalments: String(x.instalments), interest_charge: String(x.interest), newly_registered: x.isNew, wound_up: x.wound, year: '2026-27' }));
    const why = JSON.stringify(x);
    assert.equal(Number(amounts.taxable_income), expected.taxable, why);
    assert.equal(Number(amounts.non_arms_length_component), expected.component, why);
    assert.equal(inCents(amounts.gross_tax) * 100, expected.gross, why);
    assert.equal(inCents(amounts.amount_due_or_refundable) * 100, expected.due, why);
    if (x.nali + x.expense > expected.component) capped += 1;
  }
  assert.ok(capped >= 20, String(capped));
});

// TAA 1953 Schedule 1 ss 14-200(3), 14-210(2), 14-215(1)(a) and 14-235, read at
// https://www.ato.gov.au/law/view/document?docid=PAC/19530001/Sch1-14-200 and its neighbours. In cents and hundredths of a per cent.
function withheldFromAct(x) {
  const recent = x.date >= '2025-01-01';
  if (!recent && x.market < 75_000_000) return 0;
  const full = recent ? 1500 : 1250;
  const base = BigInt(x.price - x.option);
  if (x.vendors.every((v) => v.document === 'none')) return nearest(base * BigInt(full), 10000n);
  const shares = BigInt(x.vendors.reduce((sum, v) => sum + v.interest, 0));
  return x.vendors.reduce((sum, v) => {
    const rate = v.document === 'none' || (v.document === 'variation' && x.price > v.maximum) ? full : v.document === 'variation' ? v.rate : 0;
    return sum + nearest(base * BigInt(v.interest) * BigInt(rate), shares * 10000n);
  }, 0);
}

test('foreign resident withholding agrees with Subdivision 14-D on 400 generated sales', () => {
  const r = seeded(14200);
  const seen = { nil: 0, varied: 0 };
  for (let i = 0; i < 400; i += 1) {
    const date = r.pick(['2017-07-01', '2024-06-30', '2024-12-31', '2025-01-01', '2025-07-01', '2027-06-30']);
    const price = r.pick([74_999_999, 75_000_000, 20_000_000 + r.upTo(300_000_000)]);
    const option = r.chance(0.3) ? r.upTo(2_000_000) : 0;
    const vendors = Array.from({ length: 1 + r.upTo(2) }, () => ({ interest: 1 + r.upTo(99), document: r.pick(['none', 'none', 'variation', 'clearance_certificate']),
      rate: r.upTo(1250), maximum: r.chance(0.7) ? price + r.upTo(1_000_000) : price - option - 1 - r.upTo(1_000_000) }));
    const x = { date, price, market: price, option, vendors };
    const expected = withheldFromAct(x);
    const [paid] = withheld(date, text(price), vendors.map((v) => ({ interest: String(v.interest), document: v.document,
      ...(v.document === 'variation' ? { rate: (v.rate / 10000).toFixed(4), maximum_price: text(v.maximum) } : {}) })), { option_payments: text(option) });
    assert.equal(inCents(paid), expected, JSON.stringify(x));
    if (!expected) seen.nil += 1;
    if (vendors.some((v) => v.document === 'variation')) seen.varied += 1;
  }
  assert.ok(seen.nil >= 20 && seen.varied >= 20, JSON.stringify(seen));
});

// ITAA 1997 ss 104-190(1A), 152-10, 152-15, 152-35, 152-105, 152-110, 152-205, 152-305, 152-320 and 152-325 (documents 3 and 4 of
// the same compilation) and s 328-110 (document 7) at $2 million. Dates are compared as year, month and day, not as day counts.
const parts = (iso) => iso.split('-').map(Number);
const before = (a, b) => (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) < 0;
const plusYears = ([y, m, d], n) => [y + n, m, d];
/** The Julian day number of a Gregorian date. */
const julian = ([y, m, d]) => {
  const a = Math.trunc((m - 14) / 12);
  return Math.trunc((1461 * (y + 4800 + a)) / 4) + Math.trunc((367 * (m - 2 - 12 * a)) / 12) - Math.trunc((3 * Math.trunc((y + 4900 + a) / 100)) / 4) + d - 32075;
};
function concessionsFromAct(x) {
  const [acquired, event, born, choice] = [x.acquired, x.event, x.born, x.choice].map(parts);
  const ceased = x.ceased ? parts(x.ceased) : null;
  const under = (dollars) => Number(dollars) < 2_000_000;
  const twoLargeYears = x.previousBusiness === 'yes' && x.earlierBusiness === 'yes' && !under(x.previous) && !under(x.earlier);
  const small = x.business === 'yes' && ((x.previousBusiness === 'yes' && under(x.previous)) || (under(x.likely) && !twoLargeYears) || under(x.actual));
  const end = ceased && (x.extension === 'yes' || !before(ceased, plusYears(event, -1))) ? ceased : event;
  const days = julian(end) - julian(acquired) + 1;
  const long = before(plusYears(acquired, 15), event);
  const activeEnough = long ? Number(x.active) >= 2746 : Number(x.active) >= days / 2;
  const basic = (small || Number(x.netAssets) <= 6_000_000 || x.passive !== 'none') && activeEnough;
  const old = !before(event, plusYears(born, 55));
  const individual = x.entity === 'individual';
  const significant = individual || x.significant === 'yes';
  const exempt = basic && long && ((old && x.retiring === 'yes') || x.incapacitated === 'yes') && significant && (individual || x.fifteen === 'yes');
  const others = basic && !exempt;
  const retirement = others && significant && Number(x.used) < 500_000;
  return { testDays: days, smallBusiness: small, activeAsset: activeEnough, basic, fifteenYear: exempt, reduction: others, rollover: others, retirement,
    superContribution: retirement && before(choice, plusYears(born, 55)) };
}

test('small business CGT concessions agree with Division 152 on 600 generated sales', () => {
  const r = seeded(152);
  const seen = {};
  const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const day = (from, to) => iso(from + r.upTo(to - from), 1 + r.upTo(11), 1 + r.upTo(27));
  const yes = (p = 0.5) => (r.chance(p) ? 'yes' : 'no');
  const turnover = () => r.pick(['1999999.99', '2000000', '2000000.01', '900000', '5000000']);
  for (let i = 0; i < 600; i += 1) {
    const event = day(2021, 2026);
    const [y, m, d] = parts(event);
    // Near the 15th and 55th anniversaries in half of the cases; the page refuses the 15th anniversary itself.
    const near = (years, shift) => iso(y - years, m, Math.min(28, Math.max(1, d + shift)));
    const acquired = r.chance(0.5) ? near(15, r.pick([-3, -1, 1, 3])) : day(1990, 2019);
    if (acquired.slice(5) === event.slice(5) && Number(acquired.slice(0, 4)) === y - 15) continue;
    const born = r.chance(0.5) ? near(55, r.pick([-1, 0, 1])) : day(1945, 1985);
    const ceased = r.chance(0.3) ? r.pick([iso(y - 1, m, d), day(y - 3, y - 2), event]) : '';
    if (ceased && ceased < acquired) continue;
    const business = ceased ? 'no' : yes(0.8);
    const x = { entity: r.pick(['individual', 'company', 'trust']), partnership: 'no', asset: 'business', acquired, event, business,
      previousBusiness: yes(0.8), previous: turnover(), earlierBusiness: yes(0.8), earlier: turnover(), likely: turnover(), actual: turnover(),
      netAssets: r.pick(['6000000', '6000000.01', '100000', '9000000']), passive: business === 'no' ? r.pick(['none', 'affiliate']) : 'none',
      ceased, extension: ceased ? yes() : 'no', born, retiring: yes(0.7), incapacitated: yes(0.1), significant: yes(0.8), fifteen: yes(0.8),
      choice: iso(y + 1, 7, 1), used: r.pick(['0', '499999.99', '500000']), active: '0' };
    const { testDays } = concessionsFromAct(x);
    const longHeld = before(plusYears(parts(acquired), 15), parts(event));
    // From 2,736 to 2,745 days the page refuses: whether they reach 7.5 years turns on the months they span.
    x.active = String(Math.min(testDays, longHeld ? r.pick([2735, 2746, 4000, 5475]) : r.pick([Math.ceil(testDays / 2), Math.ceil(testDays / 2) - 1, testDays])));
    if (longHeld && Number(x.active) > 2735 && Number(x.active) < 2746) continue;
    const expected = concessionsFromAct(x);
    const got = cgtConcessions(x);
    assert.deepEqual(Object.fromEntries(Object.keys(expected).map((key) => [key, got[key]])), expected, JSON.stringify(x));
    assert.deepEqual([got.replacementFrom, got.replacementTo], [iso(y - 1, m, d), iso(y + 2, m, d)]);
    seen.cases = (seen.cases ?? 0) + 1;
    for (const key of ['basic', 'fifteenYear', 'retirement', 'superContribution']) if (expected[key]) seen[key] = (seen[key] ?? 0) + 1;
  }
  assert.ok(seen.cases >= 400 && ['basic', 'fifteenYear', 'retirement', 'superContribution'].every((key) => seen[key] >= 20), JSON.stringify(seen));
});
