// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import { loadBusinessCalculators, loadIndividualCalculators } from '../assets/calculator-registry.mjs';
import { businessTool } from '../assets/webmcp-business.mjs';
import { registrar } from '../assets/webmcp-register.mjs';
import * as calculate from '../assets/business-calculators.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import {
  calculatorTools, depreciationTools, fhssTools, governmentSuperTools, individualTaxTools, levyTools, ozzitTools,
  lodgmentRequiredTools, pensionMinimumTools, residencyDaysTools, transferBalanceTools, workExpensesTools,
  crystallisationTools, dbIncomeCapTools, foreignPensionTools, scholarshipTools, helpIndexationTools, essDiscountTools,
} from '../assets/webmcp-tools.mjs';
import { DB_INCOME_CAP_YEARS, definedBenefitIncomeCap } from '../assets/defined-benefit-income-cap.mjs';
import { FOREIGN_PENSION_YEARS, foreignPensionUpp } from '../assets/foreign-pension-upp.mjs';
import { COMMONWEALTH_PAYMENTS, PAYMENT_TYPES, SCHOLARSHIP_YEARS, scholarshipExemption } from '../assets/scholarship-exemption.mjs';
import { superCrystallisation } from '../assets/super-crystallisation.mjs';
import { engines as individualEngines } from '../assets/individual-tax-results.mjs';
import { fhss } from '../assets/fhss-result.mjs';
import { workExpenses, workExpensesYears } from '../assets/work-expenses-result.mjs';
import { governmentSuperAmounts, governmentSuperYears } from '../assets/government-super-result.mjs';
import { PENSION_MINIMUM_YEARS, pensionMinimum } from '../assets/pension-minimum.mjs';
import { MAX_PERIODS, RESIDENCY_YEARS, residencyDays } from '../assets/residency-days.mjs';
import { LODGMENT_YEARS, STATED, lodgmentRequired } from '../assets/lodgment-required.mjs';
import { HELP_INDEXATION_YEARS, MAX_ENTRIES, helpIndexation } from '../assets/help-indexation.mjs';
import { CAUSES, ESS_YEARS, MAX_INTERESTS, essDiscount } from '../assets/ess-discount.mjs';
import { ATO_TABLE_5, CHARGE_YEARS, RELEASE_YEARS, excessContributions } from '../assets/excess-contributions.mjs';
import { GIC_TABLE_END, TBA_KINDS, TBA_YEARS, dayOf, label, transferBalance, yearOf } from '../assets/transfer-balance.mjs';
import * as depreciation from '../assets/depreciation-rates.mjs';
import { computeEntry } from '../assets/levy-form.mjs';
import { levyCents } from '../assets/levy.mjs';
import { DUTY_SCALES } from '../assets/webmcp-business-b.mjs';
import { CONFIRMED_HOLIDAYS, DIVISION_296_YEAR, ETP_YEAR } from '../assets/webmcp-business-d.mjs';
import { FBT_CAR_YEAR, FBT_LOAN_YEAR, FBT_MEAL_YEAR, FBT_PARKING_YEAR } from '../assets/webmcp-business-d-fbt.mjs';
import { LAND_TAX_PLACES } from '../assets/webmcp-business-d-property.mjs';
import { allocationYears, readCalculatorInclude } from './form-fields.mjs';

const readInclude = (name) => readCalculatorInclude(name, (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const without = (/** @type {Record<string, unknown>} */ object, /** @type {string} */ key) =>
  Object.fromEntries(Object.entries(object).filter(([k]) => k !== key));

const tool = calculatorTools(calculate).gst;

test('GST tool is read-only and requires only an amount', () => {
  assert.equal(tool.name, 'calculate_gst');
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(tool.inputSchema.required, ['amount']);
  assert.equal(tool.inputSchema.additionalProperties, false);
});

test('GST tool returns the same cents as the calculator', async () => {
  const inclusive = await tool.execute({ amount: '1100', inclusive: true });
  assert.deepEqual([inclusive.excludingGst, inclusive.gst, inclusive.includingGst], ['1000.00', '100.00', '1100.00']);
  // 0.5 cents of GST rounds up, as on the page.
  const exclusive = await tool.execute({ amount: '0.05' });
  assert.deepEqual([exclusive.excludingGst, exclusive.gst, exclusive.includingGst], ['0.05', '0.01', '0.06']);
});

test('GST tool schema pattern agrees with the calculator on amounts', async () => {
  const pattern = new RegExp(tool.inputSchema.properties.amount.pattern);
  for (const amount of ['0', '12.5', '999999999.99']) {
    assert.ok(pattern.test(amount), amount);
    await tool.execute({ amount });
  }
  for (const amount of ['-1', '1.234', '1e3', '']) {
    assert.equal(pattern.test(amount), false, amount);
    await assert.rejects(tool.execute({ amount }), /amount does not match its description/);
  }
  // The schema stops at nine integer digits, one short of the calculator's 1,000,000,000 ceiling.
  assert.equal(pattern.test('1000000000'), false);
});

test('GST tool refuses a non-boolean inclusive flag', async () => {
  await assert.rejects(tool.execute({ amount: '100', inclusive: 'yes' }), /true or false/);
});

test('GST tool refuses a number, an unknown input or a missing amount rather than converting it', async () => {
  await assert.rejects(tool.execute({ amount: 1100 }), /amount does not match its description/);
  await assert.rejects(tool.execute({ amount: '1100', includesGst: true }), /includesGst is not an input of this tool/);
  await assert.rejects(tool.execute({ inclusive: true }), /amount is required/);
  await assert.rejects(tool.execute('1100'), /input must be an object/);
});

const catalogue = calculatorTools(calculate);
const tools = Object.fromEntries(await Promise.all(Object.keys(catalogue).map(async kind =>
  [kind, await businessTool(kind, await loadBusinessCalculators([kind]))])));
const declineInValue = depreciationTools(depreciation).declineInValue;
const levy = levyTools({ computeEntry, levyCents }).levy;

// A tool whose form sits in another page's include, keyed to that include: the FBT instalment form is on the FBT return page.
const HOSTED_FORMS = new Map([['fbt-instalment', 'fbt-return']]);

test('each business calculator tool is keyed by the form that registers it', () => {
  for (const key of Object.keys(tools)) {
    // The share parcels form sits on the CGT page, so its markup is a part, not a calculator page of its own.
    const folder = key === 'cgt-parcels' ? '' : 'calculators/';
    const form = readFileSync(new URL(`../_includes/${folder}${HOSTED_FORMS.get(key) ?? key}.html`, import.meta.url), 'utf8');
    assert.match(form, new RegExp(`<form method="dialog"(?: class="calculator-split")? data-calculator="${key}"(?: [^>]*)?>`));
  }
});

test('every calculator tool is read-only, refuses unknown inputs and has its own name', () => {
  const all = [...Object.values(tools), declineInValue, levy];
  assert.deepEqual(all.map(t => t.name), ['calculate_gst', 'calculate_div7a_minimum_repayment', 'calculate_loan_schedule',
    'calculate_hire_purchase_schedule', 'calculate_lease_schedule', 'calculate_break_even', 'calculate_company_tax',
    'calculate_foreign_purchaser_surcharges', 'calculate_long_service_leave', 'calculate_fuel_tax_credits',
    'calculate_borrowing_expenses', 'calculate_asic_fee', 'calculate_ato_penalties_interest',
    'calculate_business_use_share', 'calculate_fixed_fee', 'calculate_franking_account', 'calculate_gic_payment_plan',
    'calculate_gst_margin_scheme', 'calculate_hourly_rate', 'calculate_luxury_car_tax', 'calculate_margin_and_markup',
    'calculate_objection_deadline', 'calculate_budget_variance', 'classify_vehicle', 'calculate_wine_equalisation_tax',
    'calculate_cash_forecast', 'calculate_depreciation_pool', 'calculate_div7a_schedule',
    'calculate_first_home_owner_grant', 'calculate_payg_instalment', 'calculate_payroll_tax', 'calculate_payroll_tax_group',
    'calculate_payroll_tax_monthly',
    'calculate_payroll_tax_reconcile',
    'calculate_salary_vs_dividend', 'calculate_sgc_payday', 'calculate_staff_cost',
    'calculate_capital_gains_tax', 'check_small_business_cgt_concessions', 'score_pcg_2021_4_risk',
    'calculate_pcg_2021_4_allocation', 'check_psi_rules', 'calculate_rental_property',
    'calculate_super_benefit_tax', 'calculate_unused_leave_withholding', 'calculate_workers_compensation_premium',
    'calculate_business_days', 'calculate_division_296_tax', 'calculate_fbt_car', 'calculate_fbt_car_parking',
    'calculate_fbt_debt_waiver', 'calculate_fbt_expense_payment', 'calculate_fbt_housing', 'calculate_fbt_lafha', 'calculate_fbt_loan', 'calculate_fbt_meal_entertainment', 'calculate_fbt_property', 'calculate_fbt_residual',
    'calculate_land_tax', 'calculate_termination_payment', 'calculate_transfer_duty',
    'calculate_rd_tax_offset', 'calculate_gst_adjustments', 'calculate_age_pension', 'calculate_jobseeker_payment', 'calculate_help_to_buy', 'calculate_home_guarantee', 'calculate_gst_corrections', 'calculate_deferred_tax', 'calculate_sole_trader_vs_company', 'calculate_trust_streaming', 'calculate_gst_food_retailer_sam', 'calculate_tourist_refund',
    'calculate_deferred_revenue', 'calculate_impairment_test', 'calculate_tofa_accruals',
    'calculate_fbt_return', 'calculate_fbt_instalment', 'calculate_blackhole_expenditure',
    'calculate_foreign_resident_withholding', 'calculate_partnership_net_income', 'check_trust_loss_tests',
    'calculate_casual_overtime_pay', 'calculate_contractor_employee', 'calculate_cgt_share_parcels', 'calculate_payday_super_cashflow', 'check_tax_invoice',
    'calculate_instant_asset_write_off', 'calculate_leave_provisions',
    'calculate_smsf_tax', 'calculate_trading_stock', 'calculate_prepayments', 'calculate_alcohol_excise', 'calculate_thin_capitalisation',
    'calculate_thin_capitalisation_financial_adi', 'calculate_rent_assistance', 'calculate_ftb_part_b',
    'calculate_consolidation_eliminations', 'calculate_debt_forgiveness', 'calculate_cgt_rollover', 'calculate_book_to_tax', 'calculate_smsf_member_allocation', 'calculate_crypto_cgt',
    'calculate_motor_vehicle_duty', 'calculate_insurance_duty', 'calculate_vic_property_taxes',
    'calculate_non_resident_withholding', 'review_dgr_charity_endorsement', 'check_abn_acn_check_digit',
    'calculate_esic_tax_offset', 'calculate_residential_vacancy_fee',
    'calculate_portable_lsl_levy',
    'calculate_decline_in_value', 'calculate_coal_lsl_levy']);
  for (const t of all) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.inputSchema.additionalProperties, false, t.name);
    for (const name of t.inputSchema.required) assert.ok(name in t.inputSchema.properties, `${t.name} ${name}`);
  }
});

test('every calculator tool description names its currency and says the result is general information', () => {
  for (const t of [...Object.values(tools), declineInValue, levy]) {
    assert.match(t.description, /\bAUD\b|Australian dollar/, t.name);
    assert.match(t.description, / General information only, not advice\.$/, t.name);
  }
});

test('the business calculator tools pass the page function the strings its form would', async () => {
  const calls = [];
  const spy = Object.fromEntries(['gst', 'div7aMinimumRepayment', 'financeSchedule', 'interestByIncomeYear', 'breakEven'].map(name =>
    [name, (...args) => { calls.push([name, ...args]); return calculate[name](...args); }]));
  const spied = calculatorTools({ ...calculate, ...spy });
  await spied.div7a.execute({ balance: '1000', benchmarkRate: '8.77', remainingTerm: 1 });
  await spied.loan.execute({ solve: 'payment', amount: '100000', annualRate: '6', payments: 360, startDate: '2026-07-01' });
  await spied['break-even'].execute({ fixedCosts: '1000', pricePerUnit: '30', variableCostPerUnit: '18' });
  await spied.loan.execute({ solve: 'rate', amount: '60000', payment: '948.17', payments: 60, balloon: '30', balloonKind: 'percent',
    frequency: 'monthly', timing: 'advance', startDate: '2026-07-01' });
  // What the form passes: every field as a string, the unused one blank.
  const form = (terms) => ({ solve: 'payment', amount: '', rate: '', payments: '', payment: '', balloon: '0', balloonKind: 'amount',
    frequency: 'monthly', timing: 'arrears', start: '2026-07-01', ...terms });
  assert.deepEqual(calls, [['div7aMinimumRepayment', '1000', '8.77', '1'],
    ['financeSchedule', form({ amount: '100000', rate: '6', payments: '360' })], ['breakEven', '1000', '30', '18'],
    ['financeSchedule', form({ solve: 'rate', amount: '60000', payments: '60', payment: '948.17', balloon: '30', balloonKind: 'percent',
      timing: 'advance' })]]);
});

test('Division 7A tool returns the page worked example', async () => {
  // The page's example: $1,000.00 not repaid at 30 June 2026, 8.77% for 2026-27, 1 year left.
  const r = await tools.div7a.execute({ balance: '1000', benchmarkRate: '8.77', remainingTerm: 1 });
  assert.deepEqual([r.minimumRepayment, r.interest, r.principal, r.currency], ['1087.70', '87.70', '1000.00', 'AUD']);
  assert.equal(r.source, 'https://duguid.com.au/tools/business-calculators/div7a/');
});

test('Division 7A tool names the newest benchmark rate in the rate table', () => {
  const rows = readFileSync(new URL('../rates/div7a-benchmark-rate/div7a-benchmark-rates.csv', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).slice(1).map((line) => line.split(','));
  const [year, rate] = rows[rows.length - 1];
  assert.ok(tools.div7a.description.includes(`${rate} for ${year}`), tools.div7a.description);
});

test('Division 7A tool refuses a term as text, out of range or under another name', async () => {
  const valid = { balance: '1000', benchmarkRate: '8.77', remainingTerm: 1 };
  await assert.rejects(tools.div7a.execute({ ...valid, remainingTerm: '1' }), /remainingTerm must be a whole number from 1 to 25/);
  await assert.rejects(tools.div7a.execute({ ...valid, remainingTerm: 26 }), /from 1 to 25/);
  await assert.rejects(tools.div7a.execute({ ...valid, benchmarkRate: '8.77%' }), /benchmarkRate does not match/);
  const { benchmarkRate, ...withoutRate } = valid;
  await assert.rejects(tools.div7a.execute({ ...withoutRate, rate: benchmarkRate }), /rate is not an input of this tool/);
});

test('loan tool returns the cent-by-cent schedule of the independently checked amortising case', async () => {
  const r = await tools.loan.execute({ solve: 'payment', amount: '100000', annualRate: '6', payments: 360, startDate: '2026-07-01' });
  assert.deepEqual([r.payment, r.lastPayment, r.payments, r.totalInterest, r.balloonRow, r.currency],
    ['599.55', '600.00', 360, '115838.45', null, 'AUD']);
  assert.deepEqual(r.schedule[0], { date: '2026-08-01', opening: '100000.00', payment: '599.55', interest: '500.00',
    principal: '99.55', closing: '99900.45' });
  assert.equal(r.schedule.length, 360);
  assert.equal(r.source, 'https://duguid.com.au/tools/business-calculators/loan/');
});

test('loan tool takes a balloon, payments in advance and any frequency as the page does', async () => {
  // AusCalc's vehicle finance worked example, read 15 November 2026: $954.09 a month; in
  // advance each payment is that divided by 1.00625.
  const terms = { solve: 'payment', amount: '60000', annualRate: '7.5', payments: 60, balloon: '18000', startDate: '2026-07-01' };
  const arrears = await tools.loan.execute(terms);
  assert.deepEqual([arrears.payment, arrears.lastPayment, arrears.totalInterest, arrears.balloonDue],
    ['954.09', '954.35', '15245.66', '2031-07-01']);
  const advance = await tools.loan.execute({ ...terms, timing: 'advance' });
  assert.deepEqual([advance.payment, advance.lastPayment, advance.totalInterest, advance.balloonRow.interest],
    ['948.17', '948.00', '14890.03', '111.80']);
  const weekly = await tools.loan.execute({ ...terms, amount: '10000', annualRate: '5.2', payments: 52, balloon: '0', frequency: 'weekly' });
  assert.deepEqual([weekly.payment, weekly.schedule[0].interest, weekly.schedule[0].date], ['197.45', '10.00', '2026-07-08']);
});

test('loan tool works out the rate, the amount financed and the number of payments', async () => {
  const start = { startDate: '2025-09-15' };
  const rate = await tools.loan.execute({ solve: 'rate', amount: '50000', payment: '850', payments: 60, balloon: '10000', ...start });
  assert.deepEqual([rate.annualRatePercent, rate.lastPayment], ['6.9860', '849.95']);
  const amount = await tools.loan.execute({ solve: 'amount', payment: '954.09', annualRate: '7.5', payments: 60, balloon: '18000', ...start });
  assert.equal(amount.amountFinanced, '59999.81');
  const term = await tools.loan.execute({ solve: 'term', amount: '60000', payment: '1202.28', annualRate: '7.5', ...start });
  assert.deepEqual([term.payments, term.lastPayment], [60, '1202.06']);
});

test('loan tool refuses missing terms, an unknown frequency and a balloon above the amount financed', async () => {
  const valid = { solve: 'payment', amount: '1000', annualRate: '12', payments: 12, startDate: '2026-07-01' };
  await assert.rejects(tools.loan.execute({ ...valid, timing: 'start' }), /timing does not match/);
  await assert.rejects(tools.loan.execute({ ...valid, frequency: 'daily' }), /frequency does not match/);
  await assert.rejects(tools.loan.execute({ ...valid, balloon: 100 }), /balloon does not match/);
  await assert.rejects(tools.loan.execute({ ...valid, balloon: '1000.01' }), /The balloon cannot be more than the amount financed/);
  await assert.rejects(tools.loan.execute({ ...valid, payments: 1.5 }), /payments must be a whole number from 1 to 2600/);
  await assert.rejects(tools.loan.execute({ ...valid, annualRate: '12%' }), /annualRate does not match/);
  const { amount, ...withoutAmount } = valid;
  await assert.rejects(tools.loan.execute(withoutAmount), /amount is required to work out the payment/);
  await assert.rejects(tools.loan.execute({ ...valid, solve: 'rate', payment: '80' }), /no rate of nil or more fits/);
  const { startDate, ...withoutStart } = valid;
  await assert.rejects(tools.loan.execute(withoutStart), /startDate is required/);
});

test('hire purchase tool adds interest by income year, sharing a period across 30 June', async () => {
  const r = await tools['hire-purchase'].execute({ solve: 'payment', amount: '1000', annualRate: '12', payments: 3,
    startDate: '2027-06-15' });
  assert.deepEqual(r.interestByIncomeYear, { '2026-27': '5.33', '2027-28': '14.74' });
  assert.deepEqual([r.payment, r.lastPayment, r.totalInterest], ['340.02', '340.03', '20.07']);
  assert.equal(r.source, 'https://duguid.com.au/tools/business-calculators/hire-purchase/');
  assert.equal((await tools.loan.execute({ solve: 'payment', amount: '1000', annualRate: '12', payments: 3,
    startDate: '2027-06-15' })).interestByIncomeYear, undefined);
  assert.match(tools['hire-purchase'].description, /does not work out GST, the GST credit, the car limit or income tax/);
});

test('lease tool returns the page’s AASB 16 schedule and refuses what the page refuses', async () => {
  // IFRS 16 Illustrative Example 13: CU355,391 and CU420,391.
  const r = await tools.lease.execute({ payment: '50000', payments: 10, frequency: 'annual', timing: 'advance', annualRate: '5',
    startDate: '2026-07-01', incentives: '5000', initialDirectCosts: '20000' });
  assert.deepEqual([r.leaseLiability, r.rightOfUseAsset, r.totalInterest, r.leaseTermEnds], ['355391.08', '420391.08', '94608.92', '2036-07-01']);
  // As in the example's table, the payment made at commencement is not a payment against the liability.
  assert.deepEqual(r.incomeYears[0], { year: '2026-27', interest: '17769.55', payments: '0.00', leaseLiability: '373160.63',
    depreciation: '42039.11', rightOfUseAsset: '378351.97' });
  assert.equal(r.schedule.length, 9);
  assert.equal(r.source, 'https://duguid.com.au/tools/business-calculators/lease/');
  const opening = { payment: '1000', payments: 60, annualRate: '7.5', startDate: '2026-07-01', initialDirectCosts: '500' };
  assert.deepEqual([(await tools.lease.execute(opening)).leaseLiability, (await tools.lease.execute(opening)).shortTermElectionAvailable], ['49905.31', false]);
  const owned = await tools.lease.execute({ ...opening, residual: '5000', ownershipTransfers: true, usefulLifeMonths: 96 });
  assert.equal(owned.depreciatedTo, '2034-07-01');
  await assert.rejects(tools.lease.execute({ ...opening, ownershipTransfers: true }), /Enter the asset’s useful life in months/);
  await assert.rejects(tools.lease.execute({ ...opening, ownershipTransfers: 'yes' }), /ownershipTransfers must be true or false/);
  await assert.rejects(tools.lease.execute({ ...opening, payment: '1,000' }), /payment does not match/);
  await assert.rejects(tools.lease.execute({ ...opening, incentives: '60000' }), /nothing to depreciate/);
  assert.match(tools.lease.description, /does not work out GST or income tax/);
});

test('break-even tool rounds units up as the page does', async () => {
  const r = await tools['break-even'].execute({ fixedCosts: '1000', pricePerUnit: '30', variableCostPerUnit: '18' });
  assert.deepEqual([r.contributionPerUnit, r.units, r.sales], ['12.00', 84, '2520.00']);
});

test('break-even tool refuses grouped digits and a price at or below variable cost', async () => {
  const valid = { fixedCosts: '1000', pricePerUnit: '30', variableCostPerUnit: '18' };
  await assert.rejects(tools['break-even'].execute({ ...valid, fixedCosts: '1,000' }), /fixedCosts does not match/);
  await assert.rejects(tools['break-even'].execute({ ...valid, pricePerUnit: '18' }), /Price must exceed variable cost/);
});

// The ATO's 'Guide to depreciating assets 2026' (read 13 November 2026, as in
// depreciation-rates.test.mjs): a $1,500 photocopier first used 1 July 2025 with a 5 year
// life declines by $600 in 2025-26 under diminishing value and by $300 under prime cost.
test('decline in value tool returns the ATO photocopier example', async () => {
  const input = { cost: '1500', effectiveLife: '5', startDate: '2025-07-01', incomeYearEnding: 2026 };
  const dv = await declineInValue.execute({ ...input, method: 'diminishing-value' });
  assert.equal(dv.rate, '40.00%');
  assert.deepEqual(dv.years, [{ incomeYear: '2025-26', daysHeld: 365, openingValue: '1500.00', declineInValue: '600.00',
    deduction: '600.00', closingValue: '900.00' }]);
  const pc = await declineInValue.execute({ ...input, method: 'prime-cost', taxableUse: '50' });
  assert.equal(pc.rate, '20.00%');
  assert.deepEqual([pc.years[0].declineInValue, pc.years[0].deduction, pc.years[0].closingValue], ['300.00', '150.00', '1200.00']);
});

test('decline in value tool refuses an unknown method, a year as text and a use as a number', async () => {
  const valid = { cost: '1500', effectiveLife: '5', startDate: '2025-07-01', incomeYearEnding: 2026, method: 'prime-cost' };
  await assert.rejects(declineInValue.execute({ ...valid, method: 'straight-line' }), /method does not match/);
  await assert.rejects(declineInValue.execute({ ...valid, incomeYearEnding: '2026' }), /incomeYearEnding must be a whole number/);
  await assert.rejects(declineInValue.execute({ ...valid, taxableUse: 50 }), /taxableUse does not match/);
  await assert.rejects(declineInValue.execute({ ...valid, startDate: '1/7/2025' }), /startDate does not match/);
  await assert.rejects(declineInValue.execute({ ...valid, startDate: '2006-05-09' }), /on or after 10 May 2006/);
});

test('Coal LSL levy tool gives the levy test cases', async () => {
  // Levy test D2: base $6,000, overtime $3,000 and allowances $500 make Formula B, 75% of
  // $9,500, the greater: $7,125.00 of eligible wages and $192.38 of levy (192.375 rounds up).
  const base = await levy.execute({ reportingMonth: '2026-09', branch: 'baseRate', baseRate: '6000', overtime: '3000', allowances: '500' });
  assert.deepEqual([base.section, base.eligibleWages, base.levy, base.greaterOf, base.formulaA, base.formulaB],
    ['s 3B(1)', '7125.00', '192.38', 'B', '6000.00', '7125.00']);
  // 75% of $9,500.01 is $7,125.0075: shown to the cent, rounded half up, whilst the levy uses the exact figure.
  const odd = await levy.execute({ reportingMonth: '2026-09', branch: 'baseRate', baseRate: '6000.01', overtime: '3000', allowances: '500' });
  assert.deepEqual([odd.eligibleWages, odd.formulaA, odd.formulaB, odd.levy], ['7125.01', '6000.01', '7125.01', '192.38']);
  // A quarterly bonus does not count; a monthly one does.
  const bonus = { reportingMonth: '2026-09', branch: 'baseRate', baseRate: '6000' };
  const quarterly = await levy.execute({ ...bonus, bonuses: [{ amount: '1000', frequency: 'quarterly' }] });
  const monthly = await levy.execute({ ...bonus, bonuses: [{ amount: '1000', frequency: 'monthly' }] });
  assert.deepEqual([quarterly.levy, monthly.levy], ['162.00', '189.00']);
  // A casual paid at an all-in rate: the base pay and loading entered beside it are named, not counted.
  const casual = await levy.execute({ reportingMonth: '2026-09', branch: 'casual', casualBasePay: '2000', casualLoading: '500', ordinaryPay: '2500' });
  assert.deepEqual([casual.section, casual.levy, casual.ignored], ['s 3B(3)(b)', '67.50', ['casualBasePay', 'casualLoading']]);
  // Pay entered for another branch is named too.
  const other = await levy.execute({ ...bonus, annualSalary: '100000' });
  assert.deepEqual([other.levy, other.ignored], ['162.00', ['annualSalary']]);
});

test('Coal LSL levy tool refuses pay that the levy would not count at all', async () => {
  const casual = { reportingMonth: '2026-09', branch: 'casual', casualBasePay: '5000', casualLoading: '1250' };
  const uncounted = /none of the pay given in casualBasePay and casualLoading: give ordinaryPay, or set instrumentSpecifiesLoading and loadingQuantifiable to true/;
  for (const extra of [{}, { instrumentSpecifiesLoading: true }, { loadingQuantifiable: true }, { ordinaryPay: '0' }, { sacrificed: '100' },
    { bonuses: [{ amount: '1000', frequency: 'monthly' }] }]) {
    await assert.rejects(levy.execute({ ...casual, ...extra }), uncounted, JSON.stringify(extra));
  }
  const separate = { instrumentSpecifiesLoading: true, loadingQuantifiable: true };
  const counted = await levy.execute({ ...casual, ...separate });
  assert.deepEqual([counted.eligibleWages, counted.levy, counted.ignored], ['6250.00', '168.75', undefined]);
  assert.equal((await levy.execute({ reportingMonth: '2026-09', branch: 'casual', ordinaryPay: '6250' })).levy, '168.75');
  for (const [input, message] of [
    [{ reportingMonth: '2026-09', branch: 'casual', ordinaryPay: '6250', ...separate }, /in ordinaryPay: give casualBasePay and casualLoading/],
    [{ reportingMonth: '2023-12', branch: 'casual', casualLoading: '1250' }, /before 2024 counts none of the pay given in casualLoading: give casualBasePay or ordinaryPay/],
    [{ reportingMonth: '2026-09', branch: 'baseRate', annualSalary: '100000' }, /in annualSalary: give baseRate/],
    [{ reportingMonth: '2026-09', branch: 'annual', overtime: '100' }, /in overtime: give annualSalary/],
    // The branch's own pay left out is asked for, never taken as nil.
    [{ reportingMonth: '2026-09', branch: 'baseRate', overtime: '1000' }, /^Error: The baseRate branch needs baseRate: give the pay for the month, "0" where none was paid\.$/],
    [{ reportingMonth: '2026-09', branch: 'baseRate' }, /baseRate branch needs baseRate/],
    [{ reportingMonth: '2026-09', branch: 'annual', sacrificed: '9000' }, /annual branch needs annualSalary/],
  ]) await assert.rejects(levy.execute(input), message);
  assert.equal((await levy.execute({ reportingMonth: '2026-09', branch: 'baseRate', baseRate: '0', overtime: '1000' })).levy, '20.25');
  // A salary wholly sacrificed is given as nil and still counts, so pay for another branch is only named.
  const wholly = { reportingMonth: '2026-09', branch: 'annual', sacrificed: '9000', allowances: '300' };
  const sacrificed = await levy.execute({ ...wholly, annualSalary: '0' });
  assert.deepEqual([sacrificed.eligibleWages, sacrificed.levy, sacrificed.ignored], ['9000.00', '243.00', ['allowances']]);
  await assert.rejects(levy.execute(wholly), /in allowances: give annualSalary/);
  await assert.rejects(levy.execute({ ...wholly, annualSalary: '0', sacrificed: '0' }), /in allowances: give annualSalary/);
  // Before 2024 the base pay counts whatever the loading answers are.
  assert.equal((await levy.execute({ ...casual, reportingMonth: '2023-12' })).levy, '135.00');
});

test('Coal LSL levy tool refuses an early month, an unknown branch and a malformed bonus', async () => {
  const valid = { reportingMonth: '2026-09', branch: 'baseRate', baseRate: '6000' };
  await assert.rejects(levy.execute({ ...valid, reportingMonth: '2023-06' }), /not supported/);
  await assert.rejects(levy.execute({ ...valid, reportingMonth: '2026-13' }), /reportingMonth does not match/);
  await assert.rejects(levy.execute({ ...valid, branch: 'salary' }), /branch does not match/);
  await assert.rejects(levy.execute({ ...valid, baseRate: '-6000' }), /baseRate does not match/);
  await assert.rejects(levy.execute({ ...valid, bonuses: [{ amount: 1000, frequency: 'monthly' }] }), /amount does not match/);
  await assert.rejects(levy.execute({ ...valid, bonuses: [{ amount: '1000', frequency: 'yearly' }] }), /frequency does not match/);
  await assert.rejects(levy.execute({ ...valid, bonuses: { amount: '1000', frequency: 'monthly' } }), /bonuses must be a list/);
});


const referenceFile = readdirSync(new URL('../assets/', import.meta.url))
  .filter(name => /^ozzit-function-reference-v[\d.]+\.json$/.test(name))
  .sort()
  .at(-1);
const reference = JSON.parse(readFileSync(new URL(`../assets/${referenceFile}`, import.meta.url), 'utf8'));
const lookup = ozzitTools(async () => reference).lookup;

test('Ozzit tool is read-only and requires only a name', () => {
  assert.equal(lookup.name, 'ozzit_function');
  assert.equal(lookup.annotations.readOnlyHint, true);
  assert.deepEqual(lookup.inputSchema.required, ['name']);
  assert.equal(lookup.inputSchema.additionalProperties, false);
});

test('Ozzit tool finds a function however its name is typed', async () => {
  for (const name of ['oz.Amortiseλ', 'Amortise', 'amortiseλ', ' OZ.AMORTISE ']) {
    const found = await lookup.execute({ name });
    assert.equal(found.name, 'oz.Amortiseλ', name);
    assert.equal(found.module, 'Financial');
    assert.ok(found.signature.startsWith('oz.Amortiseλ('));
    assert.equal(found.source, 'https://duguid.com.au/tools/ozzit/functions/financial/#oz-amortise');
    assert.ok(found.parameters.some(p => p.name === 'Principals'));
  }
});

test('Ozzit tool refuses an unknown or empty name', async () => {
  await assert.rejects(lookup.execute({ name: 'NotAFunction' }), /No Ozzit function is named NotAFunction/);
  await assert.rejects(lookup.execute({ name: '  ' }), /function name/);
  await assert.rejects(lookup.execute({}), /function name/);
});

// The company tax page's example (the ATO's Happy Feet income) and Dillmore Manufacture's new company case.
test('company tax tool returns the page worked example and passes the form’s strings', async () => {
  const calls = [];
  const spied = calculatorTools({ ...calculate, companyTax: (input) => (calls.push(input), calculate.companyTax(input)) });
  const r = await spied['company-tax'].execute({ turnover: '104000', assessableIncome: '104000', passiveIncome: '4000',
    taxableIncome: '104000', existedLastYear: true, previousTurnover: '104000', previousAssessableIncome: '104000',
    previousPassiveIncome: '4000', dividend: '30000', frankingPercent: '100', marginalRate: '30' });
  assert.deepEqual([r.baseRateEntity, r.taxRatePercent, r.tax, r.imputationRatePercent, r.maximumFrankingCredit, r.shareholderNet],
    [true, 25, '26000.00', 25, '10000.00', '2000.00']);
  assert.equal(r.source, 'https://duguid.com.au/tools/business-calculators/company-tax/');
  const fresh = await spied['company-tax'].execute({ turnover: '60000000', assessableIncome: '1000000', passiveIncome: '0',
    taxableIncome: '1000000', existedLastYear: false, dividend: '75000', frankingPercent: '50', marginalRate: '0' });
  assert.deepEqual([fresh.taxRatePercent, fresh.imputationRatePercent, fresh.frankingCredit, fresh.shareholderNet], [30, 25, '12500.00', '-12500.00']);
  assert.deepEqual(calls[1].prior, { turnover: '0', assessable: '0', passive: '0' });
  await assert.rejects(spied['company-tax'].execute({ turnover: 104000, assessableIncome: '1', passiveIncome: '0', taxableIncome: '1',
    existedLastYear: false, dividend: '0', frankingPercent: '0', marginalRate: '0' }), /turnover does not match its description/);
});

// The foreign surcharge page's example: Revenue NSW's 9% of $1,000,000 and 5% of $1,200,000.
test('foreign surcharge tool returns the page worked example and refuses what the page refuses', async () => {
  const tool = tools['foreign-surcharge'];
  // The page lists the NSW transitional trust rules as not covered; the tool says so too.
  assert.match(tool.description, /Duties Act 1997 Sch 1 cl 139\(3\) and \(4\); Land Tax Management Act 1956 Sch 2 cl 66\(3\) and \(4\)/);
  const r = await tool.execute({ place: 'AU-NSW', buyer: 'individual', status: 'other', use: 'residential', value: 1000000,
    share: 1000000, landValue: 1200000 });
  assert.deepEqual([r.dutySurchargeRatePercent, r.dutySurcharge, r.landTaxSurcharge, r.currency], [9, '90000.00', '60000.00', 'AUD']);
  assert.match(r.dutyTest, /^Foreign: /);
  const trust = await tool.execute({ place: 'AU-VIC', buyer: 'trust', status: 'citizen', use: 'residential', value: 1000000,
    share: 1000000, landValue: 1000000, largestForeignPercent: '50', foreignPercent: '50', absenteePercent: '50' });
  assert.deepEqual([trust.dutySurcharge, trust.landTaxSurcharge], ['0.00', '20000.00']);
  // Each yes or no answer reaches the engine under its own name, and one the property does not turn on is no when omitted.
  const flags = ['nzResident', 'resides', 'absent', 'home', 'overseas', 'amendable', 'control', 'named'];
  const calls = [];
  const spied = calculatorTools({ ...calculate, foreignSurcharge: (buyer, purchase) => (calls.push(buyer), calculate.foreignSurcharge(buyer, purchase)) });
  const base = { place: 'AU-NSW', buyer: 'company', status: 'citizen', use: 'other', value: 1, share: 1, landValue: 0 };
  await spied['foreign-surcharge'].execute(base);
  await spied['foreign-surcharge'].execute({ ...base, ...Object.fromEntries(flags.map((flag) => [flag, true])) });
  assert.deepEqual(calls.map((buyer) => flags.map((flag) => buyer[flag])), [flags.map(() => false), flags.map(() => true)]);
  await assert.rejects(tool.execute({ place: 'AU-NSW', buyer: 'individual', status: 'partner', use: 'residential', value: 1, share: 1,
    landValue: 0 }), /status does not match its description/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', buyer: 'individual', status: 'other', use: 'residential', value: 1, share: 1,
    landValue: 0, exemption: true }), /exemption is not an input of this tool/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', buyer: 'individual', status: 'other', use: 'residential', value: 1, share: 2,
    landValue: 0 }), /The buyer’s share cannot be worth more than the whole property\./);
  // New South Wales needs the days in Australia for a permanent visa holder, for each surcharge it charges; it never assumes none.
  const permanent = { place: 'AU-NSW', buyer: 'individual', status: 'permanent', use: 'residential', value: 1, share: 1, landValue: 0 };
  for (const status of ['permanent', 'nz']) {
    await assert.rejects(tool.execute({ ...permanent, status }), /: give daysBefore\.$/);
    await assert.rejects(tool.execute({ ...permanent, status, landValue: 1 }), /: give daysBefore and daysToDecember\.$/);
    await assert.rejects(tool.execute({ ...permanent, status, landValue: 1, daysBefore: 365 }), /: give daysToDecember\.$/);
    const counted = await tool.execute({ ...permanent, status, daysBefore: 365 });
    assert.match(counted.dutyTest, /^Not foreign: /);
    assert.equal(counted.landTaxTest, 'Not tested: no taxable land value entered');
    for (const use of ['primary', 'other']) {
      const free = await tool.execute({ ...permanent, status, use, landValue: 1 });
      assert.deepEqual([free.dutySurcharge, free.landTaxSurcharge], ['0.00', '0.00']);
      assert.match(`${free.dutyTest} ${free.landTaxTest}`, /^No surcharge.* No surcharge/);
    }
  }
});

test('foreign surcharge tool asks for each fact the answer turns on', async () => {
  const tool = tools['foreign-surcharge'];
  const call = { place: 'AU-VIC', buyer: 'company', status: 'other', use: 'residential', value: 1000000, share: 1000000, landValue: 500000 };
  const run = (/** @type {Record<string, unknown>} */ change) => tool.execute({ ...call, ...change });
  for (const [change, names] of [
    [{}, 'overseas and foreignPercent and absenteePercent'], [{ overseas: false, foreignPercent: '0' }, 'absenteePercent'],
    [{ landValue: 0 }, 'overseas and foreignPercent'], [{ use: 'other' }, 'overseas and absenteePercent'],
    [{ place: 'AU-NSW', overseas: true }, 'largestForeignPercent and foreignPercent'], [{ place: 'AU-WA', foreignPercent: '0' }, 'overseas'],
    [{ buyer: 'trust' }, 'foreignPercent and absenteePercent'], [{ buyer: 'smsf' }, 'foreignPercent'],
    [{ buyer: 'discretionary' }, 'capitalPercent and named'], [{ buyer: 'discretionary', place: 'AU-NSW' }, 'capitalPercent and amendable'],
    [{ buyer: 'discretionary', landValue: 0 }, 'capitalPercent'], [{ buyer: 'discretionary', use: 'other' }, 'named'],
    [{ buyer: 'discretionary', place: 'AU-QLD' }, 'defaultsPercent'], [{ buyer: 'discretionary', place: 'AU-WA' }, 'control and defaultsPercent'],
    [{ buyer: 'discretionary', place: 'AU-SA' }, 'control and named and defaultsPercent'],
    [{ buyer: 'discretionary', place: 'AU-TAS', use: 'primary' }, 'capitalPercent'], [{ buyer: 'discretionary', place: 'AU-ACT' }, 'named and capitalPercent'],
    [{ buyer: 'individual' }, 'resides and absent'], [{ buyer: 'individual', absent: true }, 'resides'],
    [{ buyer: 'individual', place: 'AU-QLD', resides: false }, 'absent'], [{ buyer: 'individual', status: 'nz', resides: true }, 'nzResident'],
    [{ buyer: 'individual', place: 'AU-ACT', resides: false }, 'home'],
    [{ buyer: 'discretionary', place: 'AU-NSW', amendable: false }, 'capitalPercent'], [{ buyer: 'discretionary', place: 'AU-NSW', capitalPercent: '0' }, 'amendable'],
    [{ buyer: 'discretionary', place: 'AU-SA', control: false, defaultsPercent: '0' }, 'named'],
    [{ buyer: 'discretionary', place: 'AU-ACT', named: true }, 'capitalPercent'], [{ buyer: 'discretionary', place: 'AU-WA', control: true }, 'defaultsPercent'],
    [{ place: 'AU-NSW', foreignPercent: '20' }, 'largestForeignPercent'],
  ]) {
    await assert.rejects(run(change), { message: `The answer turns on facts not given, and none is taken as no or nil: give ${names}.` }, JSON.stringify(change));
  }
  // A stated fact that settles the answer ends the questions, and a place that charges nothing asks none.
  for (const [change, amounts] of [
    [{ overseas: true }, ['80000.00', '20000.00']], [{ overseas: false, foreignPercent: '0', absenteePercent: '0' }, ['0.00', '0.00']],
    [{ buyer: 'individual', resides: false, absent: true }, ['80000.00', '20000.00']], [{ buyer: 'individual', resides: true }, ['80000.00', '0.00']],
    [{ buyer: 'individual', absent: false }, ['80000.00', '0.00']], [{ buyer: 'individual', landValue: 0 }, ['80000.00', '0.00']],
    [{ buyer: 'individual', status: 'citizen' }, ['0.00', '0.00']], [{ place: 'AU-NT' }, ['0.00', '0.00']],
    [{ place: 'AU-ACT', use: 'other' }, ['0.00', '0.00']], [{ buyer: 'individual', place: 'AU-ACT', home: true }, ['0.00', '0.00']],
    [{ buyer: 'discretionary', place: 'AU-NSW', amendable: true }, ['90000.00', '25000.00']],
    [{ buyer: 'discretionary', place: 'AU-NSW', capitalPercent: '100' }, ['90000.00', '25000.00']],
    [{ buyer: 'discretionary', place: 'AU-SA', control: true }, ['70000.00', '0.00']], [{ buyer: 'discretionary', place: 'AU-SA', named: true }, ['70000.00', '0.00']],
    [{ buyer: 'discretionary', place: 'AU-SA', defaultsPercent: '1' }, ['70000.00', '0.00']],
    [{ buyer: 'discretionary', place: 'AU-ACT', named: false }, ['0.00', '0.00']], [{ place: 'AU-NSW', foreignPercent: '0' }, ['0.00', '0.00']],
  ]) {
    const r = await run(change);
    assert.deepEqual([r.dutySurcharge, r.landTaxSurcharge], amounts, JSON.stringify(change));
  }
  // With no land, a land tax test with a fact missing is not worded as an answer, and one with its facts keeps its own words.
  const landTest = async (/** @type {Record<string, unknown>} */ change) => (await run({ landValue: 0, ...change })).landTaxTest;
  const untested = 'Not tested: no taxable land value entered';
  const trust = { buyer: 'discretionary', capitalPercent: '100' };
  assert.deepEqual([await landTest(trust), await landTest({ place: 'AU-QLD', use: 'other' }), await landTest({ buyer: 'individual', place: 'AU-ACT' })],
    [untested, untested, untested]);
  assert.match(await landTest({ ...trust, named: true }), /^Foreign: a specified \(named\) beneficiary is an absentee/);
  assert.match(await landTest({ buyer: 'individual', status: 'citizen' }), /^Not an absentee: an Australian citizen/);
  assert.match(await landTest({ buyer: 'individual', place: 'AU-WA' }), /charges no foreign owner land tax surcharge/);
});

test('foreign surcharge tool uses separate federal consideration and the legal share for an FIRB fee', async () => {
  const tool = tools['foreign-surcharge'];
  const purchase = { place: 'AU-NSW', buyer: 'individual', status: 'other', use: 'residential',
    value: 1200000, share: 600000, landValue: 1200000 };
  const firb = { kind: 'vacant', consideration: 1000000, ownership: 'tenant-in-common', interest: '1/2' };
  const r = await tool.execute({ ...purchase, firb });
  assert.deepEqual([r.dutySurcharge, r.landTaxSurcharge], ['54000.00', '60000.00']);
  assert.deepEqual([r.firb.applicationFee, r.firb.feeYear], ['7800.00', '2026-27']);
  assert.equal(r.firb.wholePropertyFee, '15600.00');
  assert.match(r.firb.notes.join(' '), /regulation 57\(2\)/);
  assert.doesNotMatch(r.firb.notes.join(' '), /payment adjustments/);
  const joint = await tool.execute({ ...purchase, firb: { kind: 'established', consideration: 2000000, ownership: 'joint', interest: '1/1' } });
  assert.equal(joint.firb.applicationFee, '93900.00');
  assert.equal(joint.firb.ownership, 'joint');
  assert.match(joint.firb.notes.join(' '), /generally banned.*same interest on the same day under subsection 113\(1\) of the Foreign Acquisitions and Takeovers Act 1975.*same section of the Fees Imposition Regulations.*in full or in part on a later day.*at the end of that day.*paid towards that one fee on that day/);
  assert.equal((await tool.execute(purchase)).firb, undefined);
  assert.equal((await tool.execute({ ...purchase, firb: { kind: 'none' } })).firb.applicationFee, '0.00');
  await assert.rejects(tool.execute({ ...purchase, firb: { kind: 'none', interest: 'invalid-fraction' } }), /interest/);
  await assert.rejects(tool.execute({ ...purchase, firb: { kind: 'vacant', ownership: 'tenant-in-common', interest: '1/2' } }), /consideration/);
  await assert.rejects(tool.execute({ ...purchase, firb: { kind: 'vacant', consideration: 1000000, interest: '1/2' } }), /ownership/);
  await assert.rejects(tool.execute({ ...purchase, firb: { ...firb, interest: '2/1' } }), /ownership share/);
  await assert.rejects(tool.execute({ ...purchase, firb: { ...firb, ownership: 'joint' } }), /fractional FIRB ownership share/);
  await assert.rejects(tool.execute({ ...purchase, use: 'other', firb }), /fee here is for residential land/);
});

// The long service leave page's example (redundancy after 12 years and 6 months in New South Wales) and
// SafeWork SA's Liam, still employed after 13 years with 10 weeks taken.
test('long service leave tool returns the page worked example and passes the form’s strings', async () => {
  const calls = [];
  const spied = calculatorTools({ ...calculate, longServiceLeave: (input) => (calls.push(input), calculate.longServiceLeave(input)) });
  const tool = spied['long-service-leave'];
  const r = await tool.execute({ place: 'AU-NSW', firstDay: '2014-02-01', lastDay: '2026-07-31', employment: 'ends', reason: 'redundancy',
    weeklyPay: '1500' });
  assert.deepEqual([r.years, r.months, r.days, r.daysCounted, r.weeks, r.weeksLeft, r.value, r.currency, r.next],
    [12, 6, 0, 4564, '10.8333', '10.8333', '16250.00', 'AUD', null]);
  assert.equal(r.rule, 'Pro rata on 3 months for 15 years, any reason, subparagraph 4(2)(a)(ii)');
  assert.equal(r.basis, 'Acts read 19 November 2026; Queensland, South Australia and Tasmania rechecked 24 November 2026. '
    + 'Weeks round half up to 4 decimal places; the value is the exact weeks times the pay, rounded half up to the cent.');
  assert.match(tool.description, /Refuses positive prior leave where 15 years could have been completed by the end of 30 June 2012; undated excluded periods are not deducted for this screen\./);
  assert.equal(r.source, 'https://duguid.com.au/tools/business-calculators/long-service-leave/');
  const liam = await tool.execute({ place: 'AU-SA', firstDay: '2013-01-01', lastDay: '2025-12-31', employment: 'employed',
    takenWeeks: '10', excludedDays: 0, weeklyPay: '1000' });
  assert.deepEqual([liam.weeks, liam.takenWeeks, liam.weeksLeft, liam.value, liam.next], ['16.9000', '10.0000', '6.9000', '6900.00',
    { years: 14, date: '2026-12-31', weeks: '18.2000' }]);
  assert.deepEqual(calls[1], { place: 'AU-SA', start: '2013-01-01', end: '2025-12-31', excluded: '0', taken: '10', mode: 'employed',
    reason: 'redundancy', pay: '1000' });
  const base = { place: 'AU-NSW', firstDay: '2014-02-01', lastDay: '2026-07-31', employment: 'ends', weeklyPay: '1500' };
  await assert.rejects(tool.execute(base), /reason is required when employment ends/);
  await assert.rejects(tool.execute({ ...base, reason: 'sacked' }), /reason does not match its description/);
  await assert.rejects(tool.execute({ ...base, reason: 'resign', weeklyPay: 1500 }), /weeklyPay does not match its description/);
  await assert.rejects(tool.execute({ ...base, place: 'AU-NT', firstDay: '2017-01-01', lastDay: '2025-12-31', reason: 'death' }),
    /subsection 10[(]3[)]/);
});

// The borrowing expenses page's example (the ATO's Peter and Fiona and Max in 2024-25) and a
// refinancing, then refusals.
test('borrowing expenses tool returns the page worked example and a refinancing, and refuses what the page refuses', async () => {
  const tool = calculatorTools(calculate)['borrowing-expenses'];
  const peter = { borrowingExpenses: '1600.00', firstBorrowed: '2020-07-03', contractEnd: '2045-07-02', incomeUse: '1' };
  const r = await tool.execute({ year: '2024-25', loans: [peter,
    { borrowingExpenses: '1670.00', firstBorrowed: '2020-07-17', contractEnd: '2040-07-16', incomeUse: '0.813397' }] });
  assert.deepEqual([r.borrowingExpenses, r.maximumDeduction, r.deduction, r.remainingAfterYear, r.currency],
    ['3270.00', '653.65', '591.36', '16.38', 'AUD']);
  assert.match(r.basis, /remainingAfterYear is before income-use apportionment/);
  assert.match(r.basis, /amounts before any applicable vacant land or residential loss limit/);
  assert.match(r.warnings.join(' '), /s 26-102/);
  assert.deepEqual(r.loans[1].years.at(-1), { incomeYear: '2025-26', remaining: '14.63', daysInYear: 16, daysLeft: 16, maximum: '14.63',
    deduction: '11.90', section26_155: false, projected: false });
  assert.equal(r.source, 'https://duguid.com.au/tools/business-calculators/borrowing-expenses/');
  const refinanced = await tool.execute({ year: '2025-26', loans: [{ borrowingExpenses: '1500.00', firstBorrowed: '2024-09-01',
    contractEnd: '2028-08-31', repaidOn: '2025-12-31', incomeUse: '1' }, { borrowingExpenses: '800.00', firstBorrowed: '2025-12-31', incomeUse: '1', refinances: 1 }] });
  assert.equal(refinanced.deduction, '1268.65');
  await assert.rejects(tool.execute({ year: '2024-25', loans: [{ ...peter, firstBorrowed: '2017-06-30' }] }), /before 1 July 2017/);
  await assert.rejects(tool.execute({ year: '2024-25', loans: [{ ...peter, incomeUse: 1 }] }), /incomeUse does not match its description/);
  await assert.rejects(tool.execute({ year: '2024-25', loans: [{ ...peter, accounting: true }] }), /accounting is not an input of this tool/);
});

const individual = {
  ...individualTaxTools(individualEngines),
  ...fhssTools({ fhss }),
  ...workExpensesTools({ workExpenses, workExpensesYears }),
  ...governmentSuperTools({ governmentSuperAmounts, governmentSuperYears }),
  ...pensionMinimumTools({ pensionMinimum, PENSION_MINIMUM_YEARS }),
  ...transferBalanceTools({ ATO_TABLE_5, CHARGE_YEARS, GIC_TABLE_END, RELEASE_YEARS, TBA_KINDS, TBA_YEARS, dayOf, excessContributions, label, transferBalance, yearOf }),
  ...residencyDaysTools({ MAX_PERIODS, RESIDENCY_YEARS, residencyDays }),
  ...lodgmentRequiredTools({ LODGMENT_YEARS, STATED, lodgmentRequired }),
  ...dbIncomeCapTools({ DB_INCOME_CAP_YEARS, definedBenefitIncomeCap }),
  ...foreignPensionTools({ FOREIGN_PENSION_YEARS, foreignPensionUpp }),
  ...scholarshipTools({ SCHOLARSHIP_YEARS, PAYMENT_TYPES, COMMONWEALTH_PAYMENTS, scholarshipExemption }),
  ...crystallisationTools({ superCrystallisation }),
  ...helpIndexationTools({ HELP_INDEXATION_YEARS, MAX_ENTRIES, helpIndexation }),
  ...essDiscountTools({ CAUSES, ESS_YEARS, MAX_INTERESTS, essDiscount }),
};

test('each individual tax tool is keyed by the form that registers it and is read-only', () => {
  assert.deepEqual(Object.values(individual).map(t => t.name), ['calculate_income_tests', 'estimate_income_tax',
    'calculate_take_home_pay', 'calculate_study_loan_repayment', 'project_super_balance',
    'calculate_sole_trader_set_aside', 'calculate_lump_sum_arrears', 'calculate_division_293_tax',
    'calculate_concessional_catch_up', 'calculate_bonus_withholding', 'calculate_salary_packaging',
    'calculate_novated_lease', 'calculate_fhss_release', 'calculate_work_expenses',
    'calculate_government_super_amounts', 'calculate_pension_minimum', 'calculate_transfer_balance',
    'calculate_residency_days', 'check_lodgment_required', 'calculate_defined_benefit_income_cap', 'calculate_foreign_pension_upp',
    'check_scholarship_exemption', 'calculate_super_crystallisation', 'calculate_help_indexation', 'calculate_ess_discount']);
  for (const [key, t] of Object.entries(individual)) {
    const form = readInclude(key);
    assert.match(form, new RegExp(`<form method="dialog"(?: class="calculator-split")? data-calculator="${key}"(?: [^>]*)?>`));
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.inputSchema.additionalProperties, false, t.name);
    for (const name of t.inputSchema.required) assert.ok(name in t.inputSchema.properties, `${t.name} ${name}`);
    // A day count has no money in it.
    if (!['calculate_residency_days', 'check_scholarship_exemption'].includes(t.name)) assert.match(t.description, /\bAUD\b/, t.name);
    assert.match(t.description, / General information only, not advice\.$/, t.name);
  }
});

test('income tax tool returns the page worked example: the ATO’s Tom with $21,000 withheld', async () => {
  const r = await individual['income-tax'].execute({ incomeYear: '2026-27', residency: 'resident', taxableIncome: 90000,
    reportableFringeBenefits: 27000, daysWithoutHospitalCover: 365, taxWithheld: '21000' });
  assert.deepEqual([r.taxOnTaxableIncome, r.medicareLevy, r.medicareLevySurcharge, r.total, r.refund, r.amountOwing],
    ['17520.00', '1800.00', '1170.00', '20490.00', '510.00', '0.00']);
  const owing = await individual['income-tax'].execute({ incomeYear: '2021-22', residency: 'resident', taxableIncome: 45000 });
  assert.deepEqual([owing.lowIncomeTaxOffset, owing.lowAndMiddleIncomeTaxOffset, owing.refund, owing.amountOwing],
    ['325.00', '1275.00', '0.00', '4392.00']);
  const family = await individual['income-tax'].execute({ incomeYear: '2026-27', residency: 'resident', taxableIncome: 113001,
    spouseIncome: 100000, spouseTaxableIncome: 100000, dependentChildren: 3, daysWithoutHospitalCover: 365 });
  assert.equal(family.medicareLevySurcharge, '1130.01');
  assert.equal(family.workingAustraliansTaxOffset, undefined);
});

// australian-accounting's tests/year_2027_28.rs: $84,300 taxable and $84,000 net labour income in 2027-28.
test('income tax tool applies the 2027-28 working Australians tax offset on net labour income', async () => {
  const tool = individual['income-tax'];
  const noGain = { incomeYear: '2027-28', includesCapitalGain: false };
  const r = await tool.execute({ ...noGain, residency: 'resident', taxableIncome: 84300, netLabourIncome: 84000,
    taxWithheld: '17000' });
  assert.deepEqual([r.taxOnTaxableIncome, r.workingAustraliansTaxOffset, r.lowIncomeTaxOffset, r.medicareLevy,
    r.medicareLevySurcharge, r.total, r.refund], ['15542.00', '250.00', '0.00', '1686.00', '0.00', '16978.00', '22.00']);
  await assert.rejects(tool.execute({ ...noGain, residency: 'resident', taxableIncome: 84300 }), /Enter your net labour income/);
  await assert.rejects(tool.execute({ incomeYear: '2027-28', residency: 'resident', taxableIncome: 84300, netLabourIncome: 84000 }), /Give includesCapitalGain for 2027-28/);
  await assert.rejects(tool.execute({ ...noGain, includesCapitalGain: true, residency: 'resident', taxableIncome: 84300, netLabourIncome: 84000 }), /a minimum tax can apply to a capital gain \(Division 119/);
  const abroad = { incomeYear: '2027-28', residency: 'foreign', taxableIncome: 84300 };
  assert.equal((await tool.execute(abroad)).total, '25290.00');
  assert.deepEqual(await tool.execute({ ...abroad, includesCapitalGain: true }), await tool.execute(abroad));
  await assert.rejects(tool.execute({ ...noGain, residency: 'resident', taxableIncome: 84300, netLabourIncome: 84000,
    daysWithoutHospitalCover: 1 }), /supported only with 0 days without hospital cover/);
  assert.match(tool.description, /working Australians tax offset from 2027-28/);
  assert.match(tool.description, /minimum tax on capital gains from CGT events on or after 1 July 2027 \(ITAA 1997 Division 119\)/);
});

// australian-accounting's personal-tax-estimate test: resident from 15 October 2025, 9 months and 106 days not.
test('income tax tool works a part-year resident with the pro-rated threshold and the reduced levy', async () => {
  const tool = individual['income-tax'];
  const base = { incomeYear: '2025-26', residency: 'part-year', taxableIncome: 60000 };
  const partYear = { monthsResident: 9, nonResidentDays: 106, eligiblePensioner: false };
  const r = await tool.execute({ ...base, partYear });
  assert.deepEqual([r.taxFreeThreshold, r.taxOnTaxableIncome, r.lowIncomeTaxOffset, r.medicareLevy, r.medicareLevySurcharge,
    r.total], ['17016.00', '8977.44', '100.00', '851.51', '0.00', '9728.95']);
  const pensioner = await tool.execute({ ...base, partYear: { ...partYear, eligiblePensioner: true } });
  assert.deepEqual([pensioner.taxFreeThreshold, pensioner.taxOnTaxableIncome], ['18200.00', '8788.00']);
  await assert.rejects(tool.execute(base), /partYear with residency part-year only/);
  await assert.rejects(tool.execute({ ...base, residency: 'resident', partYear }), /partYear with residency part-year only/);
  await assert.rejects(tool.execute({ ...base, incomeYear: '2023-24', partYear }), /covers 2024-25 to 2026-27/);
  await assert.rejects(tool.execute({ ...base, studyLoan: true, partYear }), /full-year resident only/);
  await assert.rejects(tool.execute({ ...base, partYear: { ...partYear, nonResidentDays: 357 } }), /from 0 to 356/);
  assert.doesNotMatch(tool.description, /a part-year residency,/);
});

test('take-home pay tool gives PAYG withholding for a pay in any year and none for a year', async () => {
  const r = await individual['take-home-pay'].execute({ incomeYear: '2026-27', residency: 'resident', salary: '3000',
    payPeriod: 'fortnight', salarySacrifice: '200', studyLoan: true });
  assert.deepEqual(r.paygWithholding, { eachPay: '554.00', studyLoanComponent: '20.00',
    studyLoanComponentBefore24September2025: null, year: '14404.00', refund: '0.00', amountOwing: '212.80' });
  const exact = await individual['take-home-pay'].execute({ incomeYear: '2026-27', residency: 'resident', salary: '3000',
    payPeriod: 'fortnight', salarySacrifice: '200', studyLoan: true, payslipWithheld: '554' });
  assert.equal(exact.paygWithholding.payslipWithheld, '554.00');
  assert.equal(exact.paygWithholding.payslipDifference, '0.00');
  const checked = await individual['take-home-pay'].execute({ incomeYear: '2026-27', residency: 'resident', salary: '3000',
    payPeriod: 'fortnight', salarySacrifice: '200', studyLoan: true, payslipWithheld: '584.50' });
  assert.equal(checked.paygWithholding.payslipWithheld, '584.50');
  assert.equal(checked.paygWithholding.payslipDifference, '30.50');
  const under = await individual['take-home-pay'].execute({ incomeYear: '2026-27', residency: 'resident', salary: '3000',
    payPeriod: 'fortnight', salarySacrifice: '200', studyLoan: true, payslipWithheld: '500' });
  assert.equal(under.paygWithholding.payslipDifference, '-54.00');
  await assert.rejects(individual['take-home-pay'].execute({ incomeYear: '2026-27', residency: 'resident', salary: '3000',
    payPeriod: 'fortnight', payslipWithheld: '-1' }), /payslipWithheld/);
  await assert.rejects(individual['take-home-pay'].execute({ incomeYear: '2026-27', residency: 'resident', salary: '75000',
    payPeriod: 'year', payslipWithheld: '500' }), /payslipWithheld applies only/);
  await assert.rejects(individual['take-home-pay'].execute({ incomeYear: '2026-27', residency: 'working-holiday', salary: '3000',
    payPeriod: 'fortnight', payslipWithheld: '500' }), /payslipWithheld applies only/);
  assert.match(individual['take-home-pay'].description, /refused for an annual salary or a working holiday maker/);
  const late = await individual['take-home-pay'].execute({ incomeYear: '2025-26', residency: 'resident', salary: '3000',
    payPeriod: 'fortnight', studyLoan: true });
  assert.deepEqual(late.paygWithholding, { eachPay: '672.00', studyLoanComponent: '64.00',
    studyLoanComponentBefore24September2025: '106.00', year: '17472.00', refund: '74.00', amountOwing: '0.00' });
  assert.equal(r.takeHomeYear, '58183.20');
  const year = await individual['take-home-pay'].execute({ incomeYear: '2025-26', residency: 'resident', salary: '75000' });
  assert.deepEqual([year.takeHomeYear, year.medicareLevy, year.paygWithholding], ['60212.00', '1500.00', null]);
  const holiday = await individual['take-home-pay'].execute({ incomeYear: '2026-27', residency: 'working-holiday',
    salary: '3000', payPeriod: 'fortnight' });
  assert.equal(holiday.paygWithholding, null);
  assert.match(individual['take-home-pay'].description, /for a working holiday maker it gives none/);
  assert.match(individual['take-home-pay'].description,
    /For 2025-26 every pay takes the study loan component from 24 September 2025, and so do the year's withholding/);
  for (const limit of [/first home super saver/, /family trust distribution tax/, /super lump sum/, /debt still owed/,
    /Medicare levy exemption/, /working holiday maker who is an Australian resident or has other income/]) {
    assert.match(individual['income-tax'].description, limit);
  }
  for (const limit of [/Without datedPay, employer super is an annual estimate/,
    /52, 26 or 12 pays a year; a 53rd weekly or 27th fortnightly pay is not computed by this annualisation/]) {
    assert.match(individual['take-home-pay'].description, limit);
  }
});

test('take-home pay tool reports the dated super contribution basis', async () => {
  const tool = individual['take-home-pay'];
  const input = { incomeYear: '2025-26', residency: 'resident', salary: '260000' };
  const annual = await tool.execute(input);
  assert.equal(annual.superGuarantee, '30000.00');
  assert.ok(!Object.hasOwn(annual, 'superGuaranteeBasis'));
  const datedPay = ['2025-09-30', '2025-10-01', '2026-01-01', '2026-04-01'].map((payday, i) => ({
    payday, grossSalary: i % 2 === 0 ? '70000' : '60000', superEarnings: i % 2 === 0 ? '70000' : '60000',
  }));
  const dated = await tool.execute({ ...input, datedPay });
  assert.equal(dated.superGuarantee, '29400.00');
  assert.equal(dated.superGuaranteeBasis, 'dated-quarterly-earnings');
  assert.equal(dated.division293TaxableContributions, '29400.00');
  assert.equal(dated.takeHomeYear, annual.takeHomeYear);
  await assert.rejects(tool.execute({ ...input, datedPay: [{ ...datedPay[0], grossSalary: 70000 }] }), /grossSalary/);
  await assert.rejects(tool.execute({ ...input, datedPay, includesSuper: true }), /super is paid on top/);
});

// ATO, 'When you must repay your loan' (last updated 13 October 2026, read 19 November 2026): Christina's $73,810.
test('income tests tool returns the page worked example and refuses what the page refuses', async () => {
  const tool = individual['income-tests'];
  const r = await tool.execute({ taxableIncome: 50420, netFinancialInvestmentLoss: 1250, reportableFringeBenefitsOther: 4560,
    exemptForeignEmploymentIncome: 2580, targetForeignIncome: 2580, reportableEmployerSuperContributions: 15000,
    assessableIncome: 50420 });
  assert.deepEqual([r.repaymentIncome, r.incomeForSurchargePurposes, r.division293Income, r.rebateIncome,
    r.adjustedTaxableIncome, r.coContributionTotalIncome, r.source],
  ['73810.00', '71230.00', '56230.00', '71230.00', '73810.00', '69980.00',
    'https://duguid.com.au/tools/individual-tax/income-tests/']);
  const exempt = await tool.execute({ taxableIncome: 40000, assessableIncome: 40000, reportableFringeBenefitsSection57a: 4567 });
  assert.deepEqual([exempt.adjustedFringeBenefitsTotal, exempt.rebateIncome], ['2420.00', '42420.00']);
  assert.equal((await tool.execute({ taxableIncome: 0, childSupportPaid: 1000 })).adjustedTaxableIncome, '-1000.00');
  await assert.rejects(tool.execute({ taxableIncome: 2, assessableIncome: 1 }), /cannot exceed assessable income/);
  await assert.rejects(tool.execute({ taxableIncome: 1.5 }), /taxableIncome must be a whole number/);
  await assert.rejects(tool.execute({ taxableIncome: 1, residency: 'foreign' }), /residency is not an input of this tool/);
  await assert.rejects(tool.execute({}), /taxableIncome is required/);
  assert.match(tool.description, /resident in Australia all year/);
});

test('individual tax tools refuse a year they do not offer, cents of taxable income and an unknown input', async () => {
  const tax = individual['income-tax'];
  await assert.rejects(tax.execute({ incomeYear: '2019-20', residency: 'resident', taxableIncome: 1 }), /incomeYear does not match/);
  await assert.rejects(tax.execute({ incomeYear: '2026-27', residency: 'resident', taxableIncome: 1.5 }), /taxableIncome must be a whole number/);
  await assert.rejects(tax.execute({ incomeYear: '2026-27', residency: 'resident', taxableIncome: '1' }), /taxableIncome must be a whole number/);
  await assert.rejects(tax.execute({ incomeYear: '2026-27', residency: 'resident', taxableIncome: 1, spouse: true }),
    /spouse is not an input of this tool/);
  const pay = individual['take-home-pay'];
  await assert.rejects(pay.execute({ incomeYear: '2020-21', residency: 'resident', salary: '1' }), /incomeYear does not match/);
  await assert.rejects(pay.execute({ incomeYear: '2026-27', residency: 'resident', salary: '1000', salarySacrifice: '1000.01' }),
    /no more than the salary/);
  await assert.rejects(pay.execute({ incomeYear: '2026-27', residency: 'resident', salary: '1', payPeriod: 'quarter' }),
    /payPeriod does not match/);
});

test('super projection tool gives the page’s worked example and refuses what the page refuses', async () => {
  const tool = individual['super-projection'];
  const r = await tool.execute({ age: 30, balance: '50000', salary: 80000 });
  assert.deepEqual([r.yearsProjected, r.balanceAtRetirement, r.presentValue, r.source],
    [37, '2068319.69', '539266.80', 'https://duguid.com.au/tools/individual-tax/super-projection/']);
  const year = await tool.execute({ age: 66, balance: '50000', salary: 80000 });
  assert.deepEqual([year.employerContributionsFirstYear, year.balanceAtRetirement], ['9600.00', '60829.25']);
  assert.equal((await tool.execute({ age: 30, retirementAge: 59, balance: '50000', salary: 80000 })).retirementAge, 60);
  await assert.rejects(tool.execute({ age: 30, retirementAge: 76, balance: '50000', salary: 80000 }), /retirementAge/);
  await assert.rejects(tool.execute({ age: 30, balance: '50000', salary: 80000, salarySacrifice: '30000' }), /\$32,500 cap/);
  await assert.rejects(tool.execute({ age: 30, balance: 50000, salary: 80000 }), /balance/);
  assert.match(tool.description, /not a prediction or a recommendation/);
});

test('salary packaging tool gives the ATO’s FBT example and refuses what the page refuses', async () => {
  const tool = individual['salary-packaging'];
  const ato = await tool.execute({ incomeYear: '2026-27', residency: 'resident', employer: 'charity', salary: 80000,
    typeOneBenefits: '7700', typeTwoBenefits: '9000', mealEntertainment: '3300', mealEntertainmentTypeOne: false });
  assert.deepEqual([ato.grossedUp, ato.mealEntertainmentAllowed, ato.liableToFbt, ato.fbt, ato.reportableFringeBenefits, ato.source],
    ['39226.00', '5000.00', '4226.00', '1986.22', '37735.00', 'https://duguid.com.au/tools/individual-tax/salary-packaging/']);
  const filled = await tool.execute({ incomeYear: '2026-27', residency: 'resident', employer: 'charity', salary: 70000,
    typeTwoBenefits: '15899.93' });
  assert.deepEqual([filled.fbt, filled.gainAfterFbt], ['0.00', '5291.50']);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', residency: 'resident', employer: 'rebatable', salary: 1 }),
    /employer does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2021-22', residency: 'resident', employer: 'charity', salary: 1 }),
    /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', residency: 'resident', employer: 'charity' }), /salary/);
  assert.match(tool.description, /rebatable or ordinary employers/);
  assert.match(tool.inputSchema.properties.employer.description, /predominantly in or supporting its ambulance services/);
});

test('novated lease tool tests the electric car exemption and refuses what the page refuses', async () => {
  const tool = individual['novated-lease'];
  const car = { incomeYear: '2026-27', residency: 'resident', salary: 100000, car: 'bev', firstHeldAndUsed: '2022-07-01',
    firstSaleYear: '2026-27', costPrice: '60000', daysAvailable: 365, costsWithGst: '15000', costsWithoutGst: '1000' };
  const bev = await tool.execute(car);
  assert.deepEqual([bev.exempt, bev.statutoryValue, bev.exemptCase.saving, bev.exemptCase.reportableFringeBenefits,
    bev.employeeContributionMethod.saving, bev.source],
    [true, '12000.00', '6047.48', '22641.00', '1465.69', 'https://duguid.com.au/tools/individual-tax/novated-lease/']);
  const phev = await tool.execute({ ...car, car: 'phev' });
  assert.deepEqual([phev.exempt, phev.exemptCase], [false, null]);
  assert.match(phev.reasonNotExempt, /commitment/);
  assert.equal((await tool.execute({ ...car, car: 'phev', phevCommitment: true, firstSaleYear: '2024-25' })).exempt, true);
  const taxed = { ...car, luxuryCarTaxOnOtherSupply: true };
  assert.match((await tool.execute({ ...taxed, luxuryCarTaxTiming: 'before-all' })).reasonNotExempt, /another supply or an importation/);
  assert.equal((await tool.execute({ ...taxed, luxuryCarTaxTiming: 'after-all' })).exempt, true);
  await assert.rejects(tool.execute(taxed), /one treatment for the year/);
  await assert.rejects(tool.execute({ ...taxed, luxuryCarTaxTiming: 'mixed-or-unknown' }), /one treatment for the year/);
  await assert.rejects(tool.execute({ ...car, luxuryCarTaxTiming: 'before-all' }), /timing needs a taxable first retail sale/);
  await assert.rejects(tool.execute({ ...car, car: 'diesel' }), /car does not match/);
  await assert.rejects(tool.execute({ ...car, costPrice: undefined }), /costPrice/);
  await assert.rejects(tool.execute({ ...car, firstHeldAndUsed: undefined }), /firstHeldAndUsed/);
  const lastDay = { ...car, firstHeldAndUsed: '2027-03-31', daysAvailable: 1 };
  assert.equal((await tool.execute(lastDay)).statutoryValue, '32.88');
  await assert.rejects(tool.execute({ ...lastDay, firstHeldAndUsed: '2027-04-01' }), /no car benefit in the FBT year/);
  assert.match(tool.description, /employee contribution method/);
});

test('bonus withholding tool gives the ATO’s Schedule 5 examples and refuses what the page refuses', async () => {
  const tool = individual['bonus-withholding'];
  const jarrod = await tool.execute({ payPeriod: 'week', residency: 'resident', studyLoan: true, method: 'A', earnings: '1400',
    additionalPayment: '900' });
  assert.deepEqual([jarrod.withheldOnEarnings, jarrod.beforeLimit, jarrod.limit, jarrod.withheldOnAdditionalPayment,
    jarrod.totalWithheld], ['277.00', '364.00', '423.00', '364.00', '641.00']);
  const bradley = await tool.execute({ payPeriod: 'month', residency: 'resident', studyLoan: true, method: 'B', earnings: '7000',
    backPayPays: 2, backPayEach: '800', backPayPayEarnings: '6200', backPayPayWithheld: '1257', additionalPayment: '8800',
    earningsToDate: '19400', paysToDate: 3 });
  assert.deepEqual([bradley.methodBi, bradley.methodBii, bradley.totalWithheld], ['754.00', '4104.00', '6492.00']);
  await assert.rejects(tool.execute({ payPeriod: 'year', residency: 'resident', method: 'A', earnings: '1' }), /payPeriod does not match/);
  await assert.rejects(tool.execute({ payPeriod: 'week', residency: 'working-holiday', method: 'A', earnings: '1' }),
    /residency does not match/);
  await assert.rejects(tool.execute({ payPeriod: 'month', residency: 'resident', method: 'A', earnings: '1', additionalPayment: '1',
    spreadOverPays: 13 }), /between 2 and 12/);
  assert.match(tool.description, /does not compute scales 1, 5 or 6, a payee without a tax file number, a working holiday maker/);
});

test('Division 293 tool gives the ATO’s example and refuses what the page refuses', async () => {
  const tool = individual['division-293'];
  const jan = await tool.execute({ incomeYear: '2026-27', accumulationOnly: true, taxableIncome: 240000,
    concessionalContributions: '15000' });
  assert.deepEqual([jan.division293Income, jan.taxableContributions, jan.division293Tax, jan.source],
    ['240000.00', '5000.00', '750.00', 'https://duguid.com.au/tools/individual-tax/division-293/']);
  const carried = await tool.execute({ incomeYear: '2026-27', accumulationOnly: true, taxableIncome: 210000,
    reportableFringeBenefits: 33000, concessionalContributions: '45000', unusedCapCarriedForward: '20000',
    totalSuperBalanceUnder500k: true });
  assert.deepEqual([carried.unusedCapApplied, carried.excessConcessionalContributions, carried.division293Tax],
    ['12500.00', '0.00', '5700.00']);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', accumulationOnly: false, taxableIncome: 1, concessionalContributions: '1' }),
    /Subdivisions 293-D to 293-F/);
  await assert.rejects(tool.execute({ incomeYear: '2027-28', accumulationOnly: true, taxableIncome: 1, concessionalContributions: '1' }),
    /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', accumulationOnly: true, taxableIncome: 1 }), /concessionalContributions/);
  assert.match(tool.description, /defined benefit interests/);
});

test('sole trader tool returns the page worked example and the GST share of each invoice', async () => {
  const tool = individual['sole-trader'];
  const r = await tool.execute({ incomeYear: '2026-27', businessIncome: '22000', businessExpenses: '2000', wages: '60000',
    invoice: '1000' });
  assert.deepEqual([r.taxableIncome, r.smallBusinessIncomeTaxOffset, r.businessTax, r.setAsideQuarter, r.invoiceSharePercent,
    r.setAsideFromInvoice], ['79000.00', '576.00', '5939.00', '1484.75', '27.00', '269.95']);
  const gst = await tool.execute({ incomeYear: '2026-27', businessIncome: '90000', businessExpenses: '15000',
    registeredForGst: true, gstCredits: '1200', invoice: '1100' });
  assert.deepEqual([gst.gst, gst.setAsideYear, gst.invoiceSharePercent, gst.setAsideFromInvoice],
    ['7800.00', '21320.00', '21.54', '236.89']);
  const none = await tool.execute({ incomeYear: '2026-27', businessIncome: '22000', smallBusinessOffset: false });
  assert.equal(none.smallBusinessIncomeTaxOffset, '0.00');
  // The unit test's 2025-26 case: $10,000 of contributions joins repayment and surcharge income.
  const contributions = await tool.execute({ incomeYear: '2025-26', businessIncome: '110000',
    personalSuperContributions: '10000', studyLoan: true, privateHospitalCover: false });
  assert.deepEqual([contributions.taxableIncome, contributions.businessTax], ['100000.00', '29238.00']);
  for (const limit of [/refuses a business loss/, /all sales are taxable supplies/, /at most \$1,000/]) {
    assert.match(tool.description, limit);
  }
});

test('sole trader tool refuses a year it does not offer, a loss, a number for an amount and an unknown input', async () => {
  const tool = individual['sole-trader'];
  await assert.rejects(tool.execute({ incomeYear: '2020-21', businessIncome: '1' }), /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', businessIncome: '1', businessExpenses: '2' }), /a loss is not worked here/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', businessIncome: 1 }), /businessIncome does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', businessIncome: '1', residency: 'resident' }),
    /residency is not an input of this tool/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', businessIncome: '1', gstCredits: '1' }), /not registered for GST/);
});

test('llms.txt and the agent tooling notes name every calculator tool', () => {
  const names = [...Object.values(tools), declineInValue, levy, ...Object.values(individual)].map(t => t.name);
  const llms = readFileSync(new URL('../llms.txt', import.meta.url), 'utf8');
  const notes = readFileSync(new URL('../docs/agent-tooling.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(llms.includes(`${names.length} read-only calculator tools`), `llms.txt should count ${names.length} tools`);
  const beyondGst = names.length - 1;
  const addedMatch = notes.match(/the (\d+) tools beyond GST were added without it: ([^.]+\.)/);
  assert.ok(addedMatch, 'docs/agent-tooling.md should record the dated tool additions beyond GST');
  assert.equal(Number(addedMatch[1]), beyondGst, `docs/agent-tooling.md should count ${beyondGst} tools beyond GST`);
  const datedCounts = [...addedMatch[2].matchAll(/\b(\d+|one)(?: more)? on \d+ [A-Z][a-z]+/g)]
    .map((m) => (m[1] === 'one' ? 1 : Number(m[1])));
  assert.equal(datedCounts.reduce((a, b) => a + b, 0), beyondGst,
    `docs/agent-tooling.md dated additions (${datedCounts.join(' + ')}) should sum to ${beyondGst}`);
  for (const name of names) {
    assert.ok(llms.includes(`\`${name}\``), `llms.txt ${name}`);
    assert.ok(notes.includes(`\`${name}\``), `docs/agent-tooling.md ${name}`);
  }
});

// The fuel tax credit page's example (from 3 August 2026) and the ATO's Jim by the basic method, then refusals.
test('fuel tax credit tool returns the page worked example and the basic method, and refuses what the page refuses', async () => {
  const tool = calculatorTools(calculate)['fuel-tax-credits'];
  const r = await tool.execute({ year: '2026-27', lines: [{ fuel: 'diesel', use: 'heavy_vehicle_public_road', acquired: '2026-09-15', quantity: '10000' },
    { fuel: 'diesel', use: 'other_business', acquired: '2026-09-15', quantity: '2000' }] });
  assert.deepEqual([r.fuelTaxCredits, r.label7d, r.lines.map((l) => [l.rateCents, l.credit]), r.currency, r.timeLimitLines],
    ['3204.00', '3204', [['21.3', '2130.00'], ['53.7', '1074.00']], 'AUD', null]);
  assert.equal(r.source, 'https://duguid.com.au/tools/business-calculators/fuel-tax-credits/');
  const jim = await tool.execute({ year: '2026-27', smallClaimant: true, lines: [{ method: 'basic_heavy_vehicle', fuel: 'diesel', acquired: '2026-09-30',
    litres: '11430', totalKm: '32000', rigidTruckGrossWeightTonnes: '32' }] });
  assert.deepEqual([jim.fuelTaxCredits, jim.lines[0].publicRoadLitres, jim.lines[0].otherLitres], ['2567.17', '11020.8', '409.2']);
  const base = { year: '2026-27', lines: [{ fuel: 'diesel', use: 'other_business', acquired: '2027-02-01', quantity: '100' }] };
  await assert.rejects(tool.execute(base), /no published rate is held/);
  await assert.rejects(tool.execute({ ...base, lines: [{ ...base.lines[0], quantity: 100 }] }), /quantity does not match its description/);
  await assert.rejects(tool.execute({ ...base, vehicle: 'truck' }), /vehicle is not an input of this tool/);
});

test('study loan tool returns the page worked examples and refuses invalid or unknown inputs', async () => {
  const tool = individual['study-loan'];
  const marginal = await tool.execute({ incomeYear: '2026-27', taxableIncome: 60470, reportableFringeBenefits: 5400,
    totalNetInvestmentLoss: 1330, reportableSuperContributions: 16500, exemptForeignEmploymentIncome: 2680 });
  assert.deepEqual([marginal.repaymentIncome, marginal.compulsoryRepayment, marginal.method, marginal.currency, marginal.source],
    ['86380.00', '2527.80', 'marginal', 'AUD', 'https://duguid.com.au/tools/individual-tax/study-loan/']);
  const branson = await tool.execute({ incomeYear: '2024-25', taxableIncome: 99736 });
  assert.deepEqual([branson.compulsoryRepayment, branson.method], ['5485.48', 'percent-of-income']);
  await assert.rejects(tool.execute({ incomeYear: '2019-20', taxableIncome: 70000 }), /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', taxableIncome: '70000' }), /taxableIncome must be a whole number/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', taxableIncome: 70000, debtBalance: 10000 }), /debtBalance is not an input of this tool/);
});

test('concessional catch-up tool returns Sam’s example, enforces the $500k cap and refuses invalid or unknown inputs', async () => {
  const tool = individual['concessional-catch-up'];
  const earlierYears = [
    { year: '2019-20', contributions: '11000' }, { year: '2020-21', contributions: '12000' },
    { year: '2021-22', contributions: '13000' }, { year: '2022-23', contributions: '14000' },
    { year: '2023-24', contributions: '15000' },
  ];
  const sam = await tool.execute({ incomeYear: '2024-25', totalSuperBalance: '450000', concessionalContributions: '97500', earlierYears });
  assert.deepEqual([sam.generalCap, sam.carriesForward, sam.unusedCapCarriedForward, sam.availableCap, sam.remainingCap,
    sam.excessConcessionalContributions, sam.source],
  ['30000.00', true, '67500.00', '97500.00', '0.00', '0.00', 'https://duguid.com.au/tools/individual-tax/concessional-catch-up/']);
  const over = await tool.execute({ incomeYear: '2024-25', totalSuperBalance: '500000', concessionalContributions: '40000',
    proposedContribution: '5000', earlierYears });
  assert.deepEqual([over.carriesForward, over.availableCap, over.excessConcessionalContributions, over.withProposal, over.excessWithProposal],
    [false, '30000.00', '10000.00', '45000.00', '15000.00']);
  assert.equal(sam.downsizer, null);
  const downsizer = { contribution: '300000', contributionDate: '2025-01-15', age: 67, contractDate: '2024-10-01', settlementDate: '2024-12-01',
    longerPeriodAllowed: false, capitalProceeds: '250000', earlierOwn: '0', earlierFromProceeds: '0', conditionsMet: true };
  const sold = await tool.execute({ incomeYear: '2024-25', totalSuperBalance: '450000', concessionalContributions: '97500', earlierYears, downsizer });
  assert.deepEqual({ ...sold.downsizer, tests: sold.downsizer.tests.map((t) => [t.test, t.met]) }, { eligible: true, covered: '250000.00',
    notCovered: '50000.00', capRemaining: '300000.00', proceedsRemaining: '250000.00',
    tests: [['age', true], ['contract_date', true], ['within_90_days', true], ['stated_conditions', true]] });
  await assert.rejects(tool.execute({ incomeYear: '2024-25', totalSuperBalance: '450000', concessionalContributions: '97500', earlierYears,
    downsizer: { ...downsizer, contributionDate: '2025-07-01' } }), /not in the 2024-25 income year/);
  await assert.rejects(tool.execute({ incomeYear: '2024-25', totalSuperBalance: '450000', concessionalContributions: '30000',
    definedBenefit: true, earlierYears }), /Subdivision 291-C/);
  await assert.rejects(tool.execute({ incomeYear: '2024-25', totalSuperBalance: 450000, concessionalContributions: '30000', earlierYears }),
    /totalSuperBalance does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2024-25', totalSuperBalance: '450000', concessionalContributions: '30000',
    earlierYears, extraField: true }), /extraField is not an input of this tool/);
});

test('lump sum arrears tool returns the page worked example, nil below 10% and refuses invalid or unknown inputs', async () => {
  const tool = individual['lump-sum-arrears'];
  const accrualYears = [
    { year: '2023-24', arrears: 3000, taxableIncome: 30000 }, { year: '2022-23', arrears: 2500, taxableIncome: 17000 },
    { year: '2021-22', arrears: 1400 }, { year: '2020-21', arrears: 1700 },
    { year: '2019-20', arrears: 1400 }, { year: '2018-19', arrears: 1000 },
  ];
  const r = await tool.execute({ receiptYear: '2025-26', taxableIncome: 100000, australianResidentAllYears: true, accrualYears });
  assert.deepEqual([r.totalArrears, r.taxOnArrears, r.notionalTaxTotal, r.offset, r.distantYears.amount, r.recentRatesPercent.average, r.source],
    ['11000.00', '3300.00', '1611.75', '1688.25', '794.75', '14.45', 'https://duguid.com.au/tools/individual-tax/lump-sum-arrears/']);
  const below = await tool.execute({ receiptYear: '2025-26', taxableIncome: 1000000, australianResidentAllYears: true, accrualYears });
  assert.deepEqual([below.thresholdMet, below.offset, below.taxOnArrears], [false, '0.00', null]);
  await assert.rejects(tool.execute({ receiptYear: '2025-26', taxableIncome: 100000, australianResidentAllYears: false, accrualYears }),
    /resident in Australia for the whole/);
  await assert.rejects(tool.execute({ receiptYear: '2025-26', taxableIncome: 100000, australianResidentAllYears: true,
    hasOtherExcludedAmounts: true, accrualYears }), /employment termination payment/);
  await assert.rejects(tool.execute({ receiptYear: '2025-26', taxableIncome: 100000, australianResidentAllYears: true,
    accrualYears, resident: true }), /resident is not an input of this tool/);
});

test('FHSS tool handles stated and estimate modes, serialises JSON cleanly and refuses invalid or unknown inputs', async () => {
  const tool = individual.fhss;
  const stated = await tool.execute({ mode: 'stated', scopeConfirmed: true, determinationDate: '2025-06-20',
    concessional: '8500', nonConcessional: '5000', associatedEarnings: '850', withholdingBasis: 'unable', debtOffset: '0' });
  assert.deepEqual([stated.maximumReleaseAmount, stated.assessableFhssReleasedAmount, stated.taxWithheld, stated.paidToYou,
    stated.fhssTaxOffset, stated.fhssTaxIfNotUsed, stated.recontributionRequired, stated.source],
  ['14350.00', '9350.00', '1589.00', '12761.00', '2805.00', '1870.00', '7761.00', 'https://duguid.com.au/tools/individual-tax/fhss/']);
  const est = await tool.execute({ mode: 'estimate', scopeConfirmed: true, determinationDate: '2024-01-02',
    determinationRequested: '2024-01-02', withholdingBasis: 'unable',
    contributions: [{ date: '2024-01-01', amount: '7000', kind: 'personal' }, { date: '2024-01-02', amount: '7000', kind: 'personal' }] });
  assert.deepEqual([est.maximumReleaseAmount, est.contributions.length, est.contributions[0].counted], ['14004.00', 2, '7000.00']);
  assert.doesNotThrow(() => JSON.stringify(est));
  const split = await tool.execute({ mode: 'estimate', scopeConfirmed: true, determinationDate: '2024-01-02',
    determinationRequested: '2024-01-02', withholdingBasis: 'marginal', marginalPercent: '32.5',
    contributions: [{ date: '2023-09-01', amount: '10000', kind: 'personal' }],
    deductions: [{ financialYear: '2023-24', amount: '4000' }] });
  assert.equal(split.contributions.length, 2);
  assert.equal(split.contributions[0].row, split.contributions[1].row);
  assert.notEqual(split.contributions[0].deemedEarnings, null);
  assert.equal(split.contributions[1].deemedEarnings, null);
  await assert.rejects(tool.execute({ mode: 'stated', scopeConfirmed: false, determinationDate: '2025-06-20',
    concessional: '8500', nonConcessional: '5000', associatedEarnings: '850', withholdingBasis: 'unable' }), /scope conditions/);
  await assert.rejects(tool.execute({ mode: 'stated', scopeConfirmed: true, determinationDate: '2025-06-20',
    concessional: '8500', nonConcessional: '5000', associatedEarnings: '850', withholdingBasis: 'unable',
    contributions: [{ date: '2024-01-01', amount: '7000', kind: 'personal' }] }), /applies only when mode is "estimate"/);
  await assert.rejects(tool.execute({ mode: 'estimate', scopeConfirmed: true, determinationDate: '2024-01-02',
    determinationRequested: '2024-01-02', withholdingBasis: 'unable', concessional: '5000',
    contributions: [{ date: '2024-01-01', amount: '7000', kind: 'personal' }] }), /applies only when mode is "stated"/);
  await assert.rejects(tool.execute({ mode: 'stated', scopeConfirmed: true, determinationDate: '2025-06-20',
    concessional: '8500', nonConcessional: '5000', associatedEarnings: '850', withholdingBasis: 'unable', marginalPercent: '30' }),
  /marginalPercent applies only when withholdingBasis is "marginal"/);
  await assert.rejects(tool.execute({ mode: 'stated', scopeConfirmed: true, determinationDate: '2025-06-20',
    concessional: '8500', nonConcessional: '5000', associatedEarnings: '850', withholdingBasis: 'unable', withholdingAmount: '500' }),
  /withholdingAmount applies only when withholdingBasis is "supplied_estimate" or "actual"/);
  await assert.rejects(tool.execute({ mode: 'stated', scopeConfirmed: true, determinationDate: '2025-06-20',
    concessional: '8500', nonConcessional: '5000', associatedEarnings: '850', withholdingBasis: 'unable', transition: 'ordinary' }),
  /transition applies only to determinations before 2024-09-15/);
  await assert.rejects(tool.execute({ mode: 'stated', scopeConfirmed: true, determinationDate: '2025-06-20',
    concessional: '8500', nonConcessional: '5000', associatedEarnings: '850', withholdingBasis: 'unable', unknownKey: 1 }),
  /unknownKey is not an input of this tool/);
});

test('work expenses tool covers all 4 methods and refuses cross-method, expired or unknown inputs', async () => {
  const tool = individual['work-expenses'];
  const wfh = await tool.execute({ method: 'home_office', incomeYear: '2025-26', scopeConfirmed: true, hours: '843',
    runningExpensesIncurred: true });
  assert.deepEqual([wfh.amounts.fixed_rate_method, wfh.amounts.fixed_rate_return_amount, wfh.higherMethod, wfh.source],
    ['590.10', '590.00', 'fixed_rate', 'https://duguid.com.au/tools/individual-tax/work-expenses/']);
  const cpk = await tool.execute({ method: 'car_cents_per_kilometre', incomeYear: '2025-26', scopeConfirmed: true,
    ownedOrLeased: true, businessKilometres: '2514' });
  assert.deepEqual([cpk.amounts.return_amount, cpk.kilometresDiscarded], ['2212.00', false]);
  const log = await tool.execute({ method: 'car_log_book', incomeYear: '2025-26', scopeConfirmed: true, ownedOrLeased: true,
    businessKilometres: '2514', totalKilometres: '10000', carExpenses: '17275.33', logBookYear: '2025-26', logBookWeeks: 12,
    logBookRepresentative: true });
  assert.deepEqual([log.amounts.business_use_percentage, log.logBookValidTo], ['25.14', '2029-30']);
  const edu = await tool.execute({ method: 'self_education', incomeYear: '2021-22', scopeConfirmed: true,
    connection: 'maintains_or_improves_skills', employedWhenIncurred: true, categoryA: '290', prescribedCourse: true });
  assert.deepEqual([edu.amounts.return_amount, edu.reductionApplies], ['40.00', true]);
  await assert.rejects(tool.execute({ method: 'home_office', incomeYear: '2025-26', scopeConfirmed: true, hours: '843',
    runningExpensesIncurred: true, businessKilometres: '100' }), /is not an input of work-expenses/);
  await assert.rejects(tool.execute({ method: 'car_log_book', incomeYear: '2025-26', scopeConfirmed: true, ownedOrLeased: true,
    businessKilometres: '2514', totalKilometres: '10000', carExpenses: '1000', logBookYear: '2020-21', logBookWeeks: 12,
    logBookRepresentative: true }), /serves that year and the next 4 only/);
  await assert.rejects(tool.execute({ method: 'car_log_book', incomeYear: '2025-26', scopeConfirmed: true, ownedOrLeased: true,
    businessKilometres: '2514', totalKilometres: '10000', carExpenses: '1000', logBookYear: '2025-26', logBookWeeks: 11,
    logBookRepresentative: true }), /logBookWeeks must be a whole number from 12 to 53/);
  await assert.rejects(tool.execute({ method: 'home_office', incomeYear: '2025-26', scopeConfirmed: true, hours: '843',
    runningExpensesIncurred: true, rent: '500' }), /rent is not an input of this tool/);
  const standard = await tool.execute({ method: 'home_office', incomeYear: '2026-27', scopeConfirmed: true, hours: '843',
    runningExpensesIncurred: true, assessableLabourIncome: '50000', otherWorkRelatedDeductions: '200', australianResident: true });
  assert.deepEqual([standard.amounts.standard_deduction, standard.amounts.claiming_adds], ['210.00', '0.00']);
  assert.match(tool.description, /standard deduction/);
});

test('government super tool returns co-contribution, LISTO and spouse offset and refuses invalid or unknown inputs', async () => {
  const tool = individual['government-super'];
  const base = { incomeYear: '2023-24', scopeConfirmed: true, residency: 'full_year_resident', assessableIncome: 35000,
    taxableIncome: 35000, eligibleIncome: '35000', personalContributions: '1040', returnLodged: true, under71: true,
    nonConcessionalWithinCap: 'yes', totalSuperBalanceBelowCap: 'yes' };
  const r = await tool.execute(base);
  assert.deepEqual([r.amounts.co_contribution, r.amounts.co_contribution_paid, r.amounts.listo, r.thresholds.lowerIncomeThreshold, r.source],
    ['500.00', '500.00', '0.00', '43445', 'https://duguid.com.au/tools/individual-tax/government-super/']);
  const withSpouse = await tool.execute({ ...base, incomeYear: '2025-26', assessableIncome: 50000, taxableIncome: 50000,
    eligibleIncome: '50000', personalContributions: '1000', spouse: { contributions: '3000', assessableIncome: '39999',
      nonConcessionalWithinCap: 'yes', totalSuperBalanceBelowCap: 'yes' } });
  assert.deepEqual([withSpouse.amounts.co_contribution, withSpouse.amounts.co_contribution_paid, withSpouse.amounts.spouse_contribution_offset],
    ['416.28', '416.30', '0.18']);
  await assert.rejects(tool.execute({ ...base, temporaryVisaHeld: true }), /New Zealand citizens/);
  await assert.rejects(tool.execute({ ...base, totalSuperBalanceBelowCap: 'unknown' }), /was not given/);
  await assert.rejects(tool.execute({ ...base, residency: 'foreign_resident' }), /whole year only/);
  await assert.rejects(tool.execute({ ...base, superFund: 'example' }), /superFund is not an input of this tool/);
});

test('ASIC fees tool returns standard and late fee worked examples and refuses invalid or mismatched inputs', async () => {
  const tool = tools['asic-fees'];
  const late = await tool.execute({ fee: 'late-review-payment', dueDate: '2026-09-15', receivedDate: '2026-10-15' });
  assert.deepEqual([late.code, late.amount, late.tier, late.firstMonthEnds, late.gstApplies, late.currency, late.source],
    ['LPF1_ETM', '102.00', 'within one month', '2026-10-15', false, 'AUD', 'https://duguid.com.au/tools/business-calculators/asic-fees/']);
  assert.doesNotThrow(() => JSON.stringify(late));
  const reg = await tool.execute({ fee: 'company-share-capital' });
  assert.deepEqual([reg.code, reg.amount, reg.tier, reg.firstMonthEnds], ['I02', '636.00', null, null]);
  await assert.rejects(tool.execute({ fee: 'company-share-capital', dueDate: '2026-09-15' }), /apply only to late-review-payment/);
  await assert.rejects(tool.execute({ fee: 'late-lodgement', dueDate: '2026-09-15' }), /dueDate and receivedDate are required/);
  await assert.rejects(tool.execute({ fee: 'late-payment' }), /fee does not match/);
  await assert.rejects(tool.execute({ fee: 'company-share-capital', gst: true }), /gst is not an input of this tool/);
});

test('ATO penalties and interest tool covers all 6 questions and refuses cross-question or unknown inputs', async () => {
  const tool = tools['ato-penalties-interest'];
  const gic = await tool.execute({ question: 'gic', incomeYear: '2025-26', amount: '10000', dueDate: '2025-11-21', toDate: '2026-06-30' });
  assert.deepEqual([gic.gic, gic.paid, gic.balance, gic.days, gic.currency, gic.source],
    ['676.86', '0.00', '10676.86', 222, 'AUD', 'https://duguid.com.au/tools/business-calculators/ato-penalties-interest/']);
  assert.doesNotThrow(() => JSON.stringify(gic));
  const sic = await tool.execute({ question: 'sic', incomeYear: '2025-26', amount: '10000', dueDate: '2025-11-21', noticeDate: '2026-05-20' });
  assert.equal(sic.days, 180);
  assert.doesNotThrow(() => JSON.stringify(sic));
  const ftl = await tool.execute({ question: 'failure_to_lodge', incomeYear: '2026-27', dueDate: '2026-07-15', givenOn: '2026-08-20', entitySize: 'medium' });
  assert.deepEqual([ftl.penaltyUnits, ftl.multiplier, ftl.basePenaltyAmount, ftl.penalty], [2, 2, '728.00', '1456.00']);
  const stmt = await tool.execute({ question: 'statement_penalty', incomeYear: '2026-27', statementDate: '2026-08-01',
    significantGlobalEntity: false, parts: [{ shortfallAmount: '10000', behaviour: 'recklessness' }] });
  assert.deepEqual([stmt.basePenaltyAmount, stmt.penalty], ['5000.00', '5000.00']);
  const epi = await tool.execute({ question: 'early_payment_interest', incomeYear: '2025-26', amount: '5000',
    liability: 'income_tax', paidOn: '2025-10-01', dueDate: '2025-11-21', fullSelfAssessment: true });
  assert.equal(epi.entitled, true);
  const opi = await tool.execute({ question: 'overpayment_interest', incomeYear: '2025-26',
    payments: [{ date: '2025-10-01', amount: '5000' }], refunded: '2000', refundedOn: '2026-02-01',
    noticeIssued: '2025-10-15', relevantTax: true, decisionToWhichActApplies: true });
  assert.equal(opi.refunded, '2000.00');
  assert.doesNotThrow(() => JSON.stringify(opi));
  await assert.rejects(tool.execute({ question: 'sic', incomeYear: '2025-26', amount: '10000', dueDate: '2025-11-21',
    noticeDate: '2026-05-20', entitySize: 'small' }), /is not an input of sic/);
  await assert.rejects(tool.execute({ question: 'remission', incomeYear: '2025-26' }), /question does not match/);
  await assert.rejects(tool.execute({ question: 'gic', incomeYear: '2025-26', amount: '10000', dueDate: '2025-11-21',
    toDate: '2026-06-30', extra: 1 }), /extra is not an input of this tool/);
});

test('business use tool returns the page worked example and refuses invalid or unknown inputs', async () => {
  const tool = tools['business-use'];
  const r = await tool.execute({ cost: '20.15', businessUsePercent: '50' });
  assert.deepEqual([r.businessUseShare, r.currency, r.source],
    ['10.08', 'AUD', 'https://duguid.com.au/tools/business-calculators/business-use/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ cost: '20.15', businessUsePercent: '101' }), /100/);
  await assert.rejects(tool.execute({ cost: 20.15, businessUsePercent: '50' }), /cost does not match/);
  await assert.rejects(tool.execute({ cost: '20.15', businessUsePercent: '50', gst: true }), /gst is not an input of this tool/);
});

test('fixed fee tool returns the page worked example and refuses invalid or unknown inputs', async () => {
  const tool = tools['fixed-fee'];
  const r = await tool.execute({ hours: '18.5', rate: '95', marginPercent: '40', roundTo: '10', addGst: true, instalments: 12 });
  assert.deepEqual([r.feeBeforeGst, r.gst, r.feeIncludingGst, r.firstInstalment, r.remainingInstalment, r.effectiveHourlyRate, r.currency, r.source],
    ['2930.00', '293.00', '3223.00', '268.62', '268.58', '158.38', 'AUD', 'https://duguid.com.au/tools/business-calculators/fixed-fee/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const once = await tool.execute({ hours: '10', rate: '100' });
  assert.deepEqual([once.feeIncludingGst, once.remainingInstalment], ['1000.00', null]);
  await assert.rejects(tool.execute({ hours: '10', rate: '100', roundTo: '5' }), /roundTo does not match/);
  await assert.rejects(tool.execute({ hours: '10', rate: '100', instalments: 25 }), /instalments must be a whole number/);
  await assert.rejects(tool.execute({ hours: '10', rate: '100', discount: '5' }), /discount is not an input of this tool/);
  const multi = await tool.execute({
    rate: '220', scopeBufferPercent: '5', roundTo: '50', addGst: true, instalments: 12,
    lines: [
      { entity: 'Wattle Pty Ltd', service: 'Company return', hours: '8', complexity: '1.25', occurrences: 1 },
      { entity: 'Wattle Pty Ltd', service: 'Quarterly BAS', hours: '2.5', complexity: '1', occurrences: 4 },
    ],
  });
  assert.equal(multi.feeBeforeGst, '4750.00');
  assert.equal(multi.gst, '475.00');
  assert.equal(multi.feeIncludingGst, '5225.00');
  assert.equal(multi.entities.length, 1);
  assert.equal(multi.entities[0].annualFeeBeforeGst, '4750.00');
  await assert.rejects(
    tool.execute({ rate: '220', hours: '5', lines: [{ hours: '8' }] }),
    /Provide either lines or top-level hours/,
  );
  await assert.rejects(
    tool.execute({ rate: '220', lines: [{ hours: '8', entity: 'x'.repeat(121) }] }),
    /at most 120|120 characters/,
  );
  await assert.rejects(tool.execute({ rate: '220' }), /Enter hours or provide lines/);
  await assert.rejects(tool.execute({ rate: '220', scopeBufferPercent: '10' }), /Enter hours or provide lines/);
  const minimalLine = await tool.execute({ rate: '100', lines: [{ hours: '2' }] });
  assert.deepEqual([minimalLine.feeBeforeGst, minimalLine.remainingInstalment], ['200.00', null]);
  const buffered = await tool.execute({ rate: '100', hours: '2', scopeBufferPercent: '10' });
  assert.equal(buffered.feeBeforeGst, '220.00');
  const scaled = await tool.execute({ rate: '100', hours: '2', complexityFactor: '1.5', occurrences: 4 });
  assert.equal(scaled.feeBeforeGst, '1200.00');
});

test('franking account tool returns the page worked example, handles opening deficits and refuses invalid or unknown inputs', async () => {
  const tool = tools['franking-account'];
  const r = await tool.execute({
    incomeYear: '2025-26', entity: 'public', imputationRatePercent: '30', openingBalance: '10000',
    events: [
      { date: '2025-10-28', type: 'payg_instalment', amount: '125000' },
      { date: '2025-11-15', type: 'income_tax_refund', amount: '60000' },
      { date: '2026-02-28', type: 'payg_instalment', amount: '125000' },
      { date: '2026-03-31', type: 'streaming_determination', amount: '20000' },
      { date: '2026-04-28', type: 'payg_instalment', amount: '250000' },
    ],
    distributions: [{ date: '2025-09-30', amount: '1190000', frankingCredit: '510000' }],
  });
  assert.deepEqual([r.credits, r.debits, r.closingBalance, r.balanceCode, r.frankingDeficitTax, r.offsetReduction,
    r.frankingDeficitTaxOffset, r.labelK, r.frankingTaxPayable, r.dueDate, r.significantVariation, r.source],
  ['500000.00', '590000.00', '-80000.00', 'D', '80000.00', '18000.00', '62000.00', '20000.00', '80000.00',
    '2026-07-31', false, 'https://duguid.com.au/tools/business-calculators/franking-account/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const deficit = await tool.execute({ incomeYear: '2026-27', entity: 'private', imputationRatePercent: '25', openingBalance: '-5000' });
  assert.deepEqual([deficit.credits, deficit.closingBalance], ['5000.00', '0.00']);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', entity: 'trust', imputationRatePercent: '30', openingBalance: '0' }),
    /entity does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', entity: 'public', imputationRatePercent: '30', openingBalance: '0',
    lastBenchmarkPercent: '50' }), /franking periods/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', entity: 'public', imputationRatePercent: '30', openingBalance: '0',
    extra: true }), /extra is not an input of this tool/);
});

test('GIC payment plan tool returns the page worked example and requires assumedAnnualRate after 2026', async () => {
  const tool = tools['gic-payment-plan'];
  const r = await tool.execute({ debt: '20000', startDate: '2026-10-01', instalments: 6, frequency: 'monthly', assumedAnnualRate: '11.93' });
  assert.deepEqual([r.instalment, r.finalInstalment, r.lastDate, r.totalPaid, r.gic, r.assumedDays, r.currency, r.source],
    ['3414.65', '3414.66', '2027-03-01', '20487.91', '487.91', 0, 'AUD', 'https://duguid.com.au/tools/business-calculators/gic-payment-plan/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const noAssumed = await tool.execute({ debt: '1000', startDate: '2026-10-01', instalments: 3, frequency: 'monthly' });
  assert.equal(noAssumed.gic, '9.68');
  await assert.rejects(tool.execute({ debt: '1000', startDate: '2027-02-01', instalments: 4, frequency: 'monthly' }),
    /assumedAnnualRate is required when the plan runs after 2027-03-31/);
  await assert.rejects(tool.execute({ debt: '1000', startDate: '2026-10-01', instalments: 3, frequency: 'quarterly' }),
    /frequency does not match/);
  await assert.rejects(tool.execute({ debt: '1000', startDate: '2026-10-01', instalments: 3, frequency: 'monthly', fee: '10' }),
    /fee is not an input of this tool/);
});

test('GST margin scheme tool returns the page worked example, checks valuation dates and refuses mismatched or unknown inputs', async () => {
  const tool = tools['gst-margin-scheme'];
  const r = await tool.execute({
    interest: 'freehold', taxable: true, agreedInWriting: true, acquired: 'margin',
    method: 'consideration', price: '190000', priceBasis: 'inclusive', cost: '400000', part: '200000', whole: '2000000',
  });
  assert.deepEqual([r.applies, r.acquisitionShare, r.margin, r.marginSchemeGst, r.gstWithoutScheme, r.gstSaving, r.gstPayable, r.currency, r.source],
    [true, '40000.00', '150000.00', '13636.36', '17272.73', '3636.37', '13636.36', 'AUD', 'https://duguid.com.au/tools/business-calculators/gst-margin-scheme/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const val = await tool.execute({
    interest: 'freehold', taxable: true, agreedInWriting: true, acquired: 'before-2000',
    method: 'valuation', price: '500000', priceBasis: 'inclusive', cost: '280000',
    valuationDay: '2000-07-01', registrationAtTransition: 'yes', valuationProperty: 'improved',
  });
  assert.equal(val.marginSchemeGst, '20000.00');
  await assert.rejects(tool.execute({
    interest: 'freehold', taxable: true, agreedInWriting: true, acquired: 'margin',
    method: 'consideration', price: '190000', priceBasis: 'inclusive', cost: '400000', valuationDay: '2000-07-01',
  }), /valuationDay applies only when method is "valuation"/);
  await assert.rejects(tool.execute({
    interest: 'freehold', taxable: true, agreedInWriting: true, acquired: 'margin',
    method: 'consideration', price: '190000', priceBasis: 'inclusive', cost: '400000', part: '1',
  }), /Supply both part and whole/);
  await assert.rejects(tool.execute({
    interest: 'freehold', taxable: true, agreedInWriting: true, acquired: 'margin', buyerIsAssociate: true,
    method: 'consideration', price: '190000', priceBasis: 'inclusive', cost: '400000',
  }), /section 75-13/);
  await assert.rejects(tool.execute({
    interest: 'freehold', taxable: true, agreedInWriting: true, acquired: 'margin',
    method: 'consideration', price: '190000', priceBasis: 'inclusive', cost: '400000', stampDuty: '1000',
  }), /stampDuty is not an input of this tool/);
});

test('hourly rate tool returns the page worked example and refuses invalid or unknown inputs', async () => {
  const tool = tools.hourly;
  const r = await tool.execute({ annualCosts: '20.15', targetProfit: '0', billableHours: '2' });
  assert.deepEqual([r.requiredHourlyRate, r.currency, r.source],
    ['10.08', 'AUD', 'https://duguid.com.au/tools/business-calculators/hourly/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ annualCosts: '20.15', targetProfit: '0', billableHours: '0' }), /0\.01/);
  await assert.rejects(tool.execute({ annualCosts: '20.15', targetProfit: '0', billableHours: '2', gst: true }),
    /gst is not an input of this tool/);
});

test('luxury car tax tool returns the page worked example, handles refunds and refuses invalid or unknown inputs', async () => {
  const tool = tools['luxury-car-tax'];
  const r = await tool.execute({
    incomeYear: '2026-27',
    lines: [{ kind: 'sale', luxuryCarTaxValue: '88000' }, { kind: 'importation', luxuryCarTaxValue: '101500' }],
  });
  assert.deepEqual([r.onSales, r.label1e, r.label1f, r.onImportations, r.threshold, r.fuelEfficientLimit, r.currency, r.source],
    ['2157.30', '2157', '0', '6207.30', '80809.00', '91661.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/luxury-car-tax/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const refund = await tool.execute({
    incomeYear: '2026-27',
    lines: [{ kind: 'refund', suppliedIn: '2026-27', claimant: 'primary_producer', refundEligibleCar: true, lctBorne: '12500' }],
  });
  assert.equal(refund.refunds, '10000.00');
  await assert.rejects(tool.execute({
    incomeYear: '2026-27',
    lines: [{ kind: 'refund', claimant: 'primary_producer', refundEligibleCar: true, lctBorne: '12500' }],
  }), /Line 1: choose the financial year the car was supplied or imported in/);
  await assert.rejects(tool.execute({
    incomeYear: '2026-27',
    lines: [{ kind: 'refund', suppliedIn: '2026-27', claimant: 'primary_producer', refundEligibleCar: true, lctBorne: '5000',
      fuelConsumptionLitresPer100km: '5' }],
  }), /is not an input of a refund/);
  await assert.rejects(tool.execute({ incomeYear: '2018-19', lines: [{ kind: 'sale', luxuryCarTaxValue: '88000' }] }),
    /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', lines: [{ kind: 'sale', luxuryCarTaxValue: '88000' }], extra: 1 }),
    /extra is not an input of this tool/);
});

test('margin and markup tool returns the page worked example, null on zero base and refuses invalid or unknown inputs', async () => {
  const tool = tools.margin;
  const r = await tool.execute({ sales: '100', directCost: '80' });
  assert.deepEqual([r.grossProfit, r.marginPercent, r.markupPercent, r.currency, r.source],
    ['20.00', '20.00', '25.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/margin/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const zeroCost = await tool.execute({ sales: '100', directCost: '0' });
  assert.deepEqual([zeroCost.marginPercent, zeroCost.markupPercent], ['100.00', null]);
  await assert.rejects(tool.execute({ sales: '-100', directCost: '80' }), /sales does not match/);
  await assert.rejects(tool.execute({ sales: '100', directCost: '80', gst: false }), /gst is not an input of this tool/);
});

test('objection deadline tool returns the page worked example, checks amended assessments and refuses mismatched or unknown inputs', async () => {
  const tool = tools['objection-deadline'];
  const r = await tool.execute({ decision: 'assessment', reviewPeriodYears: '2', noticeDate: '2026-11-18' });
  assert.deepEqual([r.rule, r.periodEnds, r.lastDay, r.amendedEnds, r.originalEnds, r.source],
    ['subparagraph 14ZW(1)(aa)(i)', '2028-11-18', '2028-11-20', null, null, 'https://duguid.com.au/tools/business-calculators/objection-deadline/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const amended = await tool.execute({ decision: 'amended', reviewPeriodYears: '2', noticeDate: '2026-11-18', amendedNoticeDate: '2025-11-18',
    firstNoticeDate: '2025-11-18' });
  assert.deepEqual([amended.rule, amended.amendedEnds, amended.originalEnds], ['subsection 14ZW(1BA)', '2027-01-17', '2027-11-18']);
  // A second amendment: (1BA) counts from the assessment amended, (1B) through (1C) from the first.
  const again = { decision: 'amended', noticeDate: '2028-06-01', amendedNoticeDate: '2028-01-10', firstNoticeDate: '2024-03-01' };
  const two = await tool.execute({ ...again, reviewPeriodYears: '2' });
  assert.deepEqual([two.rule, two.originalEnds, two.periodEnds], ['subsection 14ZW(1BA)', '2030-01-10', '2030-01-10']);
  const four = await tool.execute({ ...again, reviewPeriodYears: '4' });
  assert.deepEqual([four.rule, four.originalEnds, four.periodEnds], ['subsection 14ZW(1B)', '2028-03-01', '2028-07-31']);
  await assert.rejects(tool.execute({ decision: 'amended', reviewPeriodYears: '2', noticeDate: '2026-11-18', firstNoticeDate: '2025-11-18' }),
    /amendedNoticeDate is required/);
  await assert.rejects(tool.execute({ decision: 'assessment', noticeDate: '2026-11-18' }), /reviewPeriodYears is required/);
  await assert.rejects(tool.execute({ decision: 'fbt', reviewPeriodYears: '4', noticeDate: '2026-11-18' }), /reviewPeriodYears applies only/);
  await assert.rejects(tool.execute({ decision: 'assessment', reviewPeriodYears: '2', noticeDate: '2026-11-18', firstNoticeDate: '2025-11-18' }),
    /firstNoticeDate applies only/);
  await assert.rejects(tool.execute({ decision: 'ruling', noticeDate: '2026-11-18' }), /decision does not match/);
  await assert.rejects(tool.execute({ decision: 'other', noticeDate: '2026-11-18', state: 'NSW' }), /state is not an input of this tool/);
  // An FBT assessment takes no review period: paragraph 14ZW(1)(aaa) gives 4 years after the notice.
  const fbt = await tool.execute({ decision: 'fbt', noticeDate: '2026-11-18' });
  assert.deepEqual([fbt.rule, fbt.periodEnds, fbt.lastDay], ['paragraph 14ZW(1)(aaa)', '2030-11-18', '2030-11-18']);
});

test('budget variance tool returns the page worked example, supports negative values and refuses invalid or unknown inputs', async () => {
  const tool = tools.variance;
  const r = await tool.execute({ actual: '110', budget: '100', kind: 'income' });
  assert.deepEqual([r.difference, r.percentOfAbsoluteBudget, r.effect, r.currency, r.source],
    ['10.00', '10.00', 'Favourable', 'AUD', 'https://duguid.com.au/tools/business-calculators/variance/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const neg = await tool.execute({ actual: '-110', budget: '-100', kind: 'cost' });
  assert.deepEqual([neg.difference, neg.percentOfAbsoluteBudget, neg.effect], ['-10.00', '-10.00', 'Favourable']);
  const zero = await tool.execute({ actual: '50', budget: '0', kind: 'cost' });
  assert.deepEqual([zero.percentOfAbsoluteBudget, zero.effect], [null, 'Unfavourable']);
  await assert.rejects(tool.execute({ actual: '110', budget: '100', kind: 'expense' }), /kind does not match/);
  await assert.rejects(tool.execute({ actual: '1,100', budget: '100', kind: 'income' }), /actual does not match/);
  await assert.rejects(tool.execute({ actual: '110', budget: '100', kind: 'income', extra: 1 }), /extra is not an input of this tool/);
});

test('vehicle classifier tool returns the page worked example, matches form year limits and refuses invalid or unknown inputs', async () => {
  const tool = tools['vehicle-class'];
  const base = {
    incomeYear: '2026-27', body: 'passenger', seats: 5, grossVehicleMassKg: 3000, kerbWeightKg: 2135,
    price: '75000', gstCredit: 'full', fuelConsumption: 'other', privateUse: 'limited',
  };
  const r = await tool.execute(base);
  assert.deepEqual([r.designedLoadKg, r.isCar, r.designedForPassengers, r.carLimitApplies, r.carLimit, r.gstCredit,
    r.firstElementOfCost, r.luxuryCarTaxStatus, r.luxuryCarTaxThreshold, r.fbtTreatment, r.fbtExemptOnStatedUse, r.source],
  [865, true, true, true, '69883.00', '6353.00', '68647.00', 'under', '80809.00', 'car-benefit', false,
    'https://duguid.com.au/tools/business-calculators/vehicle-class/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const form = readFileSync('_includes/calculators/vehicle-class.html', 'utf8');
  for (const [, year, limit, efficient, other] of form.matchAll(/name="year" value="(\d{4}-\d{2})" data-car-limit="(\d+)" data-fuel-efficient="(\d+)" data-other="(\d+)"/g)) {
    const check = await tool.execute({ ...base, incomeYear: year, fuelConsumption: 'efficient' });
    assert.deepEqual([check.carLimit, check.luxuryCarTaxThreshold], [`${limit}.00`, `${efficient}.00`], year);
    const checkOther = await tool.execute({ ...base, incomeYear: year, fuelConsumption: 'other' });
    assert.equal(checkOther.luxuryCarTaxThreshold, `${other}.00`, year);
  }
  await assert.rejects(tool.execute({ ...base, modified: 'unplated' }), /compliance plate/);
  await assert.rejects(tool.execute({ ...base, body: 'truck' }), /body does not match/);
  await assert.rejects(tool.execute({ ...base, engine: 'diesel' }), /engine is not an input of this tool/);
});

test('wine equalisation tax tool returns the page worked example, supports average wholesale and refuses invalid or unknown inputs', async () => {
  const tool = tools['wine-equalisation-tax'];
  const rc = { producer: true, sourceProductOwned85Percent: true, containerAndTradeMark: true };
  const r = await tool.execute({
    incomeYear: '2026-27',
    dealings: [
      { kind: 'retail_sale', retailPriceIncludingWetAndGst: '20000', rebateConditions: rc },
      { kind: 'wholesale_sale', priceExcludingWetAndGst: '30000', rebateConditions: rc },
      { kind: 'quoted_sale', priceExcludingWetAndGst: '15000', purchaserIntention: 'taxable_dealing', rebateConditions: rc },
      { kind: 'quoted_sale', priceExcludingWetAndGst: '20000', purchaserIntention: 'gst_free_supply', rebateConditions: rc },
      { kind: 'own_use', retailPriceIncludingWetAndGst: '2000', rebateConditions: rc },
    ],
    rebateClaimedEarlierInYear: '0',
    associatedProducer: false,
  });
  assert.deepEqual([r.wineTax, r.label1c, r.rebateBeforeCap, r.rebate, r.label1d, r.cap, r.capLeft, r.currency, r.source],
    ['11890.00', '11890', '16240.00', '16240.00', '16240', '400000.00', '400000.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/wine-equalisation-tax/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const avg = await tool.execute({
    incomeYear: '2026-27',
    dealings: [{
      kind: 'own_use',
      averageWholesale: {
        grapeWine: true, wholesaleShareAtLeast10Percent: true, quantity: '10',
        wholesaleSales: [{ quantity: '100', priceExcludingWetAndGst: '1000' }],
      },
    }],
  });
  assert.deepEqual([avg.wineTax, avg.dealings[0].taxableValue], ['29.00', '100.00']);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', scopeConfirmed: false,
    dealings: [{ kind: 'wholesale_sale', priceExcludingWetAndGst: '100' }] }), /scope conditions/);
  await assert.rejects(tool.execute({ incomeYear: '2022-23',
    dealings: [{ kind: 'wholesale_sale', priceExcludingWetAndGst: '100' }] }), /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27',
    dealings: [{ kind: 'wholesale_sale', priceExcludingWetAndGst: '100' }], extra: true }), /extra is not an input of this tool/);
});

test('cash forecast tool returns the page worked example, supports startDate and refuses invalid or unknown inputs', async () => {
  const tool = tools.cash;
  const weeks = Array.from({ length: 13 }, (_, i) => ({ receipts: i === 12 ? '1000' : '0', payments: '0' }));
  const r = await tool.execute({
    startDate: '2026-07-06', opening: '-50', buffer: '100', weeks,
    delayedReceipt: { week: 13, amount: '600', delayWeeks: 1 },
  });
  assert.deepEqual([r.closingCash, r.lowestBalance, r.fundingGap, r.deferredBeyondWeek13, r.currency, r.source],
    ['350.00', '-50.00', '150.00', '600.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/cash/']);
  assert.deepEqual([r.weeks[0].startDate, r.weeks[0].endDate, r.weeks[12].closing], ['2026-07-06', '2026-07-12', '350.00']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ opening: '0', buffer: '0', weeks: weeks.slice(0, 12) }), /Enter all 13 weeks/);
  await assert.rejects(tool.execute({ opening: '0', buffer: '0', weeks, delayedReceipt: { week: 13, amount: '1001', delayWeeks: 1 } }),
    /cannot exceed that week's receipts/);
  await assert.rejects(tool.execute({ opening: '0', buffer: '0', weeks, extra: 1 }), /extra is not an input of this tool/);
});

test('depreciation pools tool returns all 3 page worked examples and refuses mismatched or unknown inputs', async () => {
  const tool = tools['depreciation-pools'];
  const lvp = await tool.execute({
    worksheet: 'low-value-pool', incomeYear: '2025-26',
    previousClosingPoolBalance: '5000', lowCostAssets: '594', lowValueAssets: '0', secondElementCosts: '0', terminationValues: '0',
  });
  assert.deepEqual([lvp.newAssetsDecline, lvp.poolDecline, lvp.declineInValue, lvp.closingPoolBalance, lvp.currency, lvp.source],
    ['111.38', '1875.00', '1986.38', '3607.62', 'AUD', 'https://duguid.com.au/tools/business-calculators/depreciation-pools/']);
  assert.doesNotThrow(() => JSON.stringify(lvp));
  const sbp = await tool.execute({
    worksheet: 'small-business-pool', incomeYear: '2025-26',
    openingPoolBalance: '100000', additions: '28000', costAdditions: '0', terminationValues: '8000',
  });
  assert.deepEqual([sbp.outcome, sbp.deduction, sbp.closingPoolBalance, sbp.lowPoolValueThreshold],
    ['rated', '34200.00', '85800.00', '20000.00']);
  assert.doesNotThrow(() => JSON.stringify(sbp));
  const cw = await tool.execute({
    worksheet: 'capital-works', incomeYear: '2025-26', constructionExpenditure: '115800', constructionStart: '1991-08-01',
    fourPercentManner: false, daysUsed: 346, taxableUse: '1', undeductedConstructionExpenditure: '20000',
  });
  assert.deepEqual([cw.ratePercent, cw.provision, cw.deduction, cw.limitedToUndeducted], ['2.5', '43-215', '2744.30', false]);
  assert.doesNotThrow(() => JSON.stringify(cw));
  await assert.rejects(tool.execute({
    worksheet: 'low-value-pool', incomeYear: '2025-26', openingPoolBalance: '100',
    previousClosingPoolBalance: '5000', lowCostAssets: '0', lowValueAssets: '0', secondElementCosts: '0', terminationValues: '0',
  }), /openingPoolBalance does not apply/);
  await assert.rejects(tool.execute({
    worksheet: 'capital-works', incomeYear: '2025-26', constructionExpenditure: '115800', constructionStart: '1991-08-01',
    fourPercentManner: true, daysUsed: 346, taxableUse: '1', undeductedConstructionExpenditure: '20000',
  }), /before 27 February 1992/);
  await assert.rejects(tool.execute({ worksheet: 'low-value-pool', incomeYear: '2025-26', extra: 1 }),
    /extra is not an input of this tool/);
});

test('Division 7A schedule tool returns the page worked example, supports custom repayments and refuses invalid or unknown inputs', async () => {
  const tool = tools['div7a-schedule'];
  const r = await tool.execute({ madeDate: '2022-10-01', amount: '100000', termYears: '7', assumedBenchmarkRate: '8.77' });
  assert.deepEqual([r.firstMinimumRepayment, r.totalRepaid, r.totalInterest, r.closingBalance, r.shortfall, r.projectedFrom, r.currency, r.source],
    ['19384.96', '137086.99', '37086.99', '0.00', '0.00', '2027-28', 'AUD', 'https://duguid.com.au/tools/business-calculators/div7a-schedule/']);
  assert.equal(r.years.length, 7);
  assert.doesNotThrow(() => JSON.stringify(r));
  const funded = await tool.execute({
    madeDate: '2022-10-01', amount: '100000', termYears: '7', assumedBenchmarkRate: '8.77',
    repayments: [{ yearNumber: 1, amount: '30000' }], marginalRate: '47', franking: '25',
  });
  assert.equal(funded.years[0].repayment, '30000.00');
  assert.ok(funded.years[0].fundingDividend !== null);
  await assert.rejects(tool.execute({ madeDate: '2022-10-01', amount: '100000', termYears: '7' }),
    /assumedBenchmarkRate is required/);
  await assert.rejects(tool.execute({ madeDate: '2022-10-01', amount: '100000', termYears: '7', assumedBenchmarkRate: '8.77', franking: '25' }),
    /franking applies only when marginalRate is supplied/);
  await assert.rejects(tool.execute({ madeDate: '2022-10-01', amount: '100000', termYears: '7', assumedBenchmarkRate: '8.77', interposedEntity: true }),
    /interposed entity/);
  await assert.rejects(tool.execute({ madeDate: '2022-10-01', amount: '100000', termYears: '7', assumedBenchmarkRate: '8.77', extra: 1 }),
    /extra is not an input of this tool/);
});

test('first home owner grant tool returns the page worked example, matches form duty scales and refuses invalid or unknown inputs', async () => {
  const tool = tools['first-home-owner-grant'];
  const facts = { person: true, citizen: true, first: true, residence: true };
  const r = await tool.execute({ place: 'AU-NSW', contractDate: '2026-08-01', home: 'bought', value: 600000, facts });
  assert.equal(r.capTested, 'the price alone: no grant if the unencumbered value is outside the cap');
  assert.equal(r.rulesRead, '24 December 2026');
  await assert.rejects(tool.execute({ place: 'AU-TAS', contractDate: '2027-07-01', home: 'bought', value: 600000, facts: { ...facts, tas: true } }),
    /30 June 2027, when the first of these grant rules, read on 24 December 2026, ends/);
  assert.deepEqual([r.grant, r.valueCap, r.transferDuty.computed, r.transferDuty.firstHomeBuyerDuty, r.transferDuty.generalDuty, r.currency, r.source],
    ['10000.00', 'up to $600,000', true, '0.00', '21187.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/first-home-owner-grant/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const scalesText = readFileSync('_includes/duty-jurisdictions.html', 'utf8');
  for (const [, place, scaleStr] of scalesText.matchAll(/value="(AU-[A-Z]+)"[^>]*data-scale="([^"]+)"/g)) {
    const scale = scaleStr.split(';').map((row) => row.split(','));
    const extra = place === 'AU-WA' ? { northOf26thParallel: false } : {};
    const check = await tool.execute({
      place, contractDate: '2026-08-01', home: 'established', value: 500000, ...extra, facts,
    });
    const expected = calculate.firstHomeDuty('500000', scale, place, 'established');
    assert.deepEqual([check.transferDuty.firstHomeBuyerDuty, check.transferDuty.generalDuty],
      [expected.duty.toFixed(2), expected.general.toFixed(2)], place);
  }
  // Duty on an unencumbered value above the price, by hand in the page's test: WA s 27(b)(iii), NSW s 21(1), Qld ss 11(7) and 92A(1)(d).
  const duty = async (place, value, capValue, home = 'bought') => (await tool.execute({ place, contractDate: '2026-10-22', home, value, facts,
    ...(capValue ? { capValue } : {}), ...(place === 'AU-WA' ? { northOf26thParallel: false } : {}) })).transferDuty;
  const figures = ({ dutiableValue, firstHomeBuyerDuty, generalDuty }) => [dutiableValue, firstHomeBuyerDuty, generalDuty];
  const over = await duty('AU-WA', 780000, 820000);
  assert.deepEqual([...figures(over), over.concessionApplies], ['820000.00', '33345.50', '33345.50', false]);
  assert.deepEqual(figures(await duty('AU-WA', 820000, 780000)), ['820000.00', '33345.50', '33345.50']);
  assert.deepEqual(figures(await duty('AU-WA', 780000)), ['780000.00', '29070.00', '31285.50']);
  assert.deepEqual(figures(await duty('AU-NSW', 780000, 850000)), ['850000.00', '9796.75', '32437.00']);
  const barred = await duty('AU-QLD', 690000, 730000);
  assert.deepEqual([...figures(barred), barred.concessionApplies], ['730000.00', '18700.00', '25875.00', true]);
  assert.match(barred.reason, /first home concession needs a price of at least the unencumbered value/);
  const priced = await duty('AU-QLD', 730000);
  assert.deepEqual([...figures(priced), priced.concessionApplies, priced.reason], ['730000.00', '0.00', '25875.00', true, null]);
  assert.equal((await duty('AU-NSW', 780000, undefined, 'established')).dutiableValue, '780000.00');
  await assert.rejects(tool.execute({ place: 'AU-NSW', contractDate: '2026-02-30', home: 'bought', value: 600000, facts }),
    /real calendar date/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', contractDate: '2026-08-01', home: 'bought', value: 600000, northOf26thParallel: true, facts }),
    /northOf26thParallel applies only to Western Australia/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', contractDate: '2026-08-01', home: 'bought', value: 600000, facts: { ...facts, person: false } }),
    /Not computed/);
  // NSW s 13B(1)(a): the cap tests the greater of the price and the unencumbered value.
  const nsw = (capValue) => tool.execute({ place: 'AU-NSW', contractDate: '2026-08-01', home: 'bought', value: 590000, capValue, facts });
  assert.equal((await nsw(600000)).grant, '10000.00');
  assert.deepEqual([(await nsw(600001)).grant, (await nsw(600001)).reason], ['0.00', 'the value is over the New South Wales cap']);
  assert.equal((await nsw(600000)).capTested, 'the greater of the total value and the value the cap tests');
  // s 13B(1)(a) with s 13A(2)(b): without the unencumbered value of $600,001 the tool pays on the price, and says so.
  const priceOnly = await tool.execute({ place: 'AU-NSW', contractDate: '2026-08-01', home: 'bought', value: 590000, facts });
  assert.deepEqual([priceOnly.grant, priceOnly.valueCap], ['10000.00', 'up to $600,000']);
  assert.match(priceOnly.capTested, /^the price alone: no grant if the unencumbered value is outside the cap$/);
  // s 13B(1)(b) and (2): land bought for $400,000, worth $380,000, under a $360,000 contract is over $750,000.
  const built = (value, capValue) => tool.execute({ place: 'AU-NSW', contractDate: '2026-08-01', home: 'built', value, capValue,
    facts: { ...facts, contract: true } });
  assert.deepEqual([(await built(760000, 740000)).grant, (await built(760000, 740000)).reason], ['0.00', 'the value is over the New South Wales cap']);
  assert.equal((await built(740000, 750000)).grant, '10000.00');
  assert.equal((await built(740000, 750001)).grant, '0.00');
  assert.match(tool.inputSchema.properties.capValue.description, /greater of its price and its unencumbered value \(NSW section 13B\(2\), WA section 14AC\(5\)\)/);
  assert.match(tool.inputSchema.properties.capValue.description, /made from 22 October 2026 within 12 months after the land was acquired, on the day it was acquired/);
  assert.match(tool.description, /capTested: relay it with the grant/);
  assert.equal((await tool.execute({ place: 'AU-SA', contractDate: '2026-08-01', home: 'bought', value: 600000, facts })).capTested, 'none');
  // Vic s 13(1A): the cap tests the contract price, and a price below the grant limits the grant (Qld s 20(1)).
  const underContract = (place, value, contractPrice, home = 'built') => tool.execute({ place, contractDate: '2026-08-01', home, value, contractPrice, facts });
  const vic = await underContract('AU-VIC', 900000, 750000);
  assert.deepEqual([vic.grant, vic.capTested], ['10000.00', 'the building contract price']);
  const low = await underContract('AU-QLD', 400000, 29999);
  assert.deepEqual([low.grant, low.reason], ['29999.00', 'the grant cannot be more than the consideration']);
  await assert.rejects(underContract('AU-QLD', 400000, 29999, 'bought'), /building contract price is taken only for a home built/);
  await assert.rejects(tool.execute({ place: 'AU-VIC', contractDate: '2026-08-01', home: 'bought', value: 590000, capValue: 600000, facts }),
    /taken only in New South Wales, Queensland and Western Australia/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', contractDate: '2026-08-01', home: 'bought', value: 600000, facts, extra: 1 }),
    /extra is not an input of this tool/);
});

test('PAYG instalments tool returns the page worked example, supports all 4 methods and refuses mismatched or unknown inputs', async () => {
  const tool = tools['payg-instalments'];
  const r = await tool.execute({ method: 'rate', instalmentIncome: '20100', instalmentRatePercent: '1.7' });
  assert.deepEqual([r.calculatedAmount, r.instalmentWholeDollars, r.creditWholeDollars, r.instalmentRatePercent, r.currency, r.source],
    ['341.70', '341', '0', '1.70', 'AUD', 'https://duguid.com.au/tools/business-calculators/payg-instalments/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const varied = await tool.execute({
    method: 'varied-amount', instalmentNumber: 2, estimatedTax: '4000', earlierInstalments: '1500',
  });
  assert.deepEqual([varied.dueToDate, varied.instalmentWholeDollars, varied.creditWholeDollars], ['2000.00', '500', '0']);
  const variedRate = await tool.execute({
    method: 'varied-rate', instalmentIncome: '20000', estimatedTax: '10125', estimatedIncome: '82480',
    previousRatePercent: '15', earlierInstalments: '3000', earlierIncome: '20000',
  });
  assert.equal(variedRate.instalmentRatePercent, '12.27');
  await assert.rejects(tool.execute({ method: 'rate', instalmentIncome: '20100', instalmentRatePercent: '1.7', notifiedAmount: '100' }),
    /notifiedAmount does not apply/);
  await assert.rejects(tool.execute({ method: 'amount' }), /notifiedAmount is required/);
  await assert.rejects(tool.execute({ method: 'annual' }), /method does not match/);
  await assert.rejects(tool.execute({ method: 'amount', notifiedAmount: '500', extra: 1 }), /extra is not an input of this tool/);
});

test('payroll tax tool returns the page worked example, supports interstate wages and refuses invalid or unknown inputs', async () => {
  const tool = tools['payroll-tax'];
  const r = await tool.execute({ place: 'AU-NSW', wages: '1500000' });
  assert.deepEqual([r.incomeYear, r.deduction, r.taxableWages, r.payrollTax, r.total, r.currency, r.source],
    ['2026-27', '1200000.00', '300000.00', '16350.00', '16350.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/payroll-tax/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const vic = await tool.execute({ place: 'AU-VIC', wages: '80000000', australianWages: '150000000' });
  assert.ok(Number(vic.levy) > 0 && Number(vic.extraLevy) > 0);
  await assert.rejects(tool.execute({ place: 'AU-NSW', wages: '2000000', australianWages: '1000000' }), /total Australian wages/);
  await assert.rejects(tool.execute({ place: 'NSW', wages: '1500000' }), /place does not match/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', wages: '1500000', extra: 1 }), /extra is not an input of this tool/);
});

test('sole trader against company tool returns the page worked example and refuses invalid or unknown inputs', async () => {
  const tool = tools['sole-trader-company'];
  const example = { incomeYear: '2026-27', businessProfit: '150000', amountTakenOut: '100000', salary: '60000',
    baseRateEntity: true, smallBusinessOffset: true };
  const r = await tool.execute(example);
  assert.deepEqual([r.soleTrader.totalTax, r.soleTrader.smallBusinessIncomeTaxOffset, r.company.companyTax,
    r.company.frankingCredit, r.company.retainedAfterTax, r.company.topUpTaxOnDividend, r.company.totalTax,
    r.companyLessSoleTraderTax, r.currency, r.source],
  ['38570.00', '1000.00', '20700.00', '13333.33', '22100.00', '3848.23', '34913.23', '-3656.77', 'AUD',
    'https://duguid.com.au/tools/business-calculators/sole-trader-company/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ ...example, salary: '140000', amountTakenOut: '140000' }), /pays its super guarantee/);
  await assert.rejects(tool.execute({ ...example, amountTakenOut: '130000' }), /profit left after company tax/);
  await assert.rejects(tool.execute({ ...example, incomeYear: '2020-21' }), /incomeYear does not match/);
  const { smallBusinessOffset, ...missing } = example;
  await assert.rejects(tool.execute(missing), /smallBusinessOffset/);
  await assert.rejects(tool.execute({ ...example, extra: 1 }), /extra is not an input of this tool/);
});

test('salary against dividends tool returns the page worked example and refuses invalid or unknown inputs', async () => {
  const tool = tools['salary-dividend'];
  const r = await tool.execute({
    incomeYear: '2026-27', companyProfit: '200000', baseRateEntity: true, salary: '100000', otherTaxableIncome: '0',
  });
  assert.deepEqual([r.superGuarantee, r.companyTax, r.dividend, r.frankingCredit, r.ownerTaxableIncome, r.ownerExtraTax,
    r.superTax, r.cashKept, r.superKept, r.totalKept, r.bestSplit.salary, r.bestSplit.totalKept, r.currency, r.source],
  ['12000.00', '22000.00', '66000.00', '22000.00', '187000.00', '32000.00', '1800.00', '134000.00', '10200.00',
    '144200.00', '178571.43', '146463.02', 'AUD', 'https://duguid.com.au/tools/business-calculators/salary-dividend/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ incomeYear: '2026-27', companyProfit: '200000', baseRateEntity: true, salary: '200000' }),
    /pays its super guarantee/);
  await assert.rejects(tool.execute({ incomeYear: '2020-21', companyProfit: '200000', baseRateEntity: true, salary: '100000' }),
    /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', companyProfit: '200000', baseRateEntity: true, salary: '100000', extra: 1 }),
    /extra is not an input of this tool/);
});

test('Payday Super due date and SGC tool returns the page worked example, supports quarterly law and refuses mismatched or unknown inputs', async () => {
  const tool = tools['sgc-payday'];
  const r = await tool.execute({
    regime: 'payday', payday: '2026-07-30', qualifyingEarnings: '1000', receivedLate: '120',
    lateReceiptDate: '2026-08-25', assessmentDate: '2026-12-01',
  });
  assert.deepEqual([r.dueDate, r.sgAmount, r.daysLate, r.businessDaysToReceipt, r.baseShortfall, r.finalShortfall,
    r.notionalEarnings, r.upliftPercent, r.administrativeUplift, r.sgCharge, r.currency, r.source],
  ['2026-08-11', '120.00', 14, 17, '120.00', '0.00', '0.53', 40, '0.21', '0.74', 'AUD',
    'https://duguid.com.au/tools/business-calculators/sgc-payday/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const q = await tool.execute({
    regime: 'quarter', incomeYear: '2025-26', quarter: '1', salaryOrWages: '12000',
    ordinaryTimeEarnings: '10000', contributionsOnTime: '0', statementLodgedDate: '2025-11-20',
  });
  assert.equal(q.regime, 'quarter');
  assert.equal(q.shortfall, '1440.00');
  assert.doesNotThrow(() => JSON.stringify(q));
  await assert.rejects(tool.execute({
    regime: 'payday', payday: '2026-07-30', qualifyingEarnings: '1000', norfolkIsland: true,
  }), /Norfolk Island/);
  await assert.rejects(tool.execute({
    regime: 'payday', payday: '2026-07-30', qualifyingEarnings: '1000', quarter: '1',
  }), /quarter does not apply/);
  await assert.rejects(tool.execute({
    regime: 'payday', payday: '2026-07-30', qualifyingEarnings: '1000', nextPayday: '2026-08-13',
  }), /nextPayday applies only to out-of-cycle/);
  await assert.rejects(tool.execute({
    regime: 'payday', payday: '2026-07-30', qualifyingEarnings: '1000', assessmentDate: '2027-05-01',
  }), /assumedGicRate is required/);
  await assert.rejects(tool.execute({
    regime: 'payday', payday: '2026-07-30', qualifyingEarnings: '1000', extra: 1,
  }), /extra is not an input of this tool/);
});

test('staff cost tool returns the page worked example and refuses invalid or unknown inputs', async () => {
  const tool = tools.staff;
  const r = await tool.execute({ wages: '51.30', superAmount: '0', otherCosts: '0' });
  assert.deepEqual([r.annualCost, r.monthlyAverage, r.currency, r.source],
    ['51.30', '4.28', 'AUD', 'https://duguid.com.au/tools/business-calculators/staff/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ wages: '-51.30' }), /wages does not match/);
  await assert.rejects(tool.execute({ wages: '51.30', extra: 1 }), /extra is not an input of this tool/);
});

test('CGT tool returns the page worked example, supports main residence and refuses invalid or unknown inputs', async () => {
  const tool = tools.cgt;
  const r = await tool.execute({
    entity: 'individual', assetKind: 'investment', purchaseContractDate: '1997-07-01', saleContractDate: '2026-02-01',
    proceeds: '496000', purchasePrice: '144000', buyingCosts: { amount: '20000', date: '1997-07-01' },
    improvements: [{ amount: '30000', date: '2025-10-01' }], sellingCosts: '12500', owningCosts: '0',
    capitalWorksDeductions: '255', currentYearCapitalLosses: '0', priorYearCapitalLosses: '0', otherTaxableIncome: 90000,
  });
  assert.deepEqual([r.method, r.costBase, r.indexedCostBase, r.totalCurrentYearGain, r.discount, r.netCapitalGain,
    r.labelAWholeDollars, r.alternativeMethod.method, r.alternativeMethod.netCapitalGain, r.estimatedExtraTax, r.currency, r.source],
  ['discount', '206245.00', '211493.00', '289755.00', '144877.50', '144877.50', '144877', 'indexation', '284507.00',
    '56942.19', 'AUD', 'https://duguid.com.au/tools/business-calculators/cgt/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const home = await tool.execute({
    entity: 'individual', assetKind: 'home', purchaseContractDate: '2018-01-10', saleContractDate: '2026-02-01',
    proceeds: '850000', purchasePrice: '600000',
    home: { purchaseSettlementDate: '2018-02-15', saleSettlementDate: '2026-03-15', movedInDate: '2018-02-15' },
  });
  assert.equal(home.method, 'exempt');
  assert.equal(home.netCapitalGain, '0.00');
  assert.doesNotThrow(() => JSON.stringify(home));
  await assert.rejects(tool.execute({
    entity: 'individual', assetKind: 'investment', purchaseContractDate: '2020-02-30', saleContractDate: '2026-02-01',
    proceeds: '500000', purchasePrice: '400000',
  }), /as a date/);
  await assert.rejects(tool.execute({
    entity: 'individual', assetKind: 'investment', purchaseContractDate: '2020-07-01', saleContractDate: '2026-02-01',
    proceeds: '500000', purchasePrice: '400000', buyingCosts: { amount: '0', date: '2026-02-30' },
  }), /real calendar date/);
  await assert.rejects(tool.execute({
    entity: 'individual', assetKind: 'investment', purchaseContractDate: '2020-07-01', saleContractDate: '2026-02-01',
    proceeds: '500000', purchasePrice: '400000', improvements: [{ amount: '0', date: '2026-02-30' }],
  }), /real calendar date/);
  await assert.rejects(tool.execute({
    entity: 'company', assetKind: 'investment', purchaseContractDate: '2020-07-01', saleContractDate: '2026-02-01',
    proceeds: '500000', purchasePrice: '400000', otherTaxableIncome: 90000,
  }), /otherTaxableIncome applies only/);
  await assert.rejects(tool.execute({
    entity: 'individual', assetKind: 'home', purchaseContractDate: '2020-07-01', saleContractDate: '2026-02-01',
    proceeds: '500000', purchasePrice: '400000',
  }), /home is required/);
  await assert.rejects(tool.execute({
    entity: 'individual', australianResident: false, assetKind: 'investment', purchaseContractDate: '2020-07-01',
    saleContractDate: '2026-02-01', proceeds: '500000', purchasePrice: '400000',
  }), /residents only/);
  await assert.rejects(tool.execute({
    entity: 'individual', assetKind: 'investment', purchaseContractDate: '2020-07-01', saleContractDate: '2026-02-01',
    proceeds: '500000', purchasePrice: '400000', extra: 1,
  }), /extra is not an input of this tool/);
});

test('small business CGT concessions tool returns the page worked example and refuses invalid or unknown inputs', async () => {
  const tool = tools['cgt-concessions'];
  const base = {
    entity: 'individual', assetKind: 'business', purchaseContractDate: '2014-03-03', saleContractDate: '2026-02-02',
    businessInSaleYear: 'yes', businessInPreviousYear: true, previousYearTurnover: '2150000',
    businessInEarlierYear: true, earlierYearTurnover: '1900000', likelyTurnover: '2100000', actualTurnover: '1950000',
    netAssetValue: '6200000', activeDays: 3000, dateOfBirth: '1975-08-14', retirementChoiceDate: '2026-10-31',
  };
  const r = await tool.execute(base);
  assert.deepEqual([r.basicConditionsMet, r.smallBusinessEntity, r.turnoverRule, r.netAssetValue, r.netAssetsTestMet,
    r.activeAssetTestMet, r.concessions.fifteenYearExemption, r.concessions.fiftyPercentReduction,
    r.concessions.retirementExemption, r.concessions.retirementLimitRemaining, r.concessions.superContributionRequired,
    r.concessions.rollover, r.concessions.replacementPeriod.from, r.concessions.replacementPeriod.to, r.currency, r.source],
  [true, true, 'subsection 328-110(4)', '6200000.00', false, true, false, true, true, '500000.00', true, true,
    '2025-02-02', '2028-02-02', 'AUD', 'https://duguid.com.au/tools/business-calculators/cgt-concessions/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ ...base, saleContractDate: '2026-02-30' }), /as a date/);
  await assert.rejects(tool.execute({ ...base, assetKind: 'share' }), /subsection 152-10\(2\)/);
  await assert.rejects(tool.execute({ ...base, significantIndividualJustBefore: true }), /applies only when entity is a company or trust/);
  await assert.rejects(tool.execute({ ...base, entity: 'company' }), /is required when entity is a company or trust/);
  await assert.rejects(tool.execute({ ...base, extra: 1 }), /extra is not an input of this tool/);
});

test('PCG 2021/4 risk scorer tool returns the page worked example, supports factor 3 and refuses invalid or unknown inputs', async () => {
  const tool = tools['pcg-2021-4'];
  const r = await tool.execute({
    gateway1Passed: true, gateway2Passed: true, profitEntitlement: '600000', returnedByIpp: '330000', taxPaid: '189367',
  });
  assert.deepEqual([r.returnedPercent, r.factor1Score, r.effectiveTaxRatePercent, r.factor2Score, r.factor3Score,
    r.aggregateScore, r.riskZone, r.currency, r.source],
  ['55.00', 4, '31.56', 3, null, 7, 'green', 'AUD', 'https://duguid.com.au/tools/business-calculators/pcg-2021-4/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const f3 = await tool.execute({
    gateway1Passed: true, gateway2Passed: true, profitEntitlement: '600000', returnedByIpp: '330000', taxPaid: '189367',
    includeFactor3: true, ippRemuneration: '360000', commercialBenchmark: '350000',
  });
  assert.deepEqual([f3.factor3Score, f3.aggregateScore, f3.riskZone], [3, 10, 'green']);
  await assert.rejects(tool.execute({
    gateway1Passed: false, gateway2Passed: true, profitEntitlement: '600000', returnedByIpp: '330000', taxPaid: '189367',
  }), /fails Gateway 1/);
  await assert.rejects(tool.execute({
    gateway1Passed: true, gateway2Passed: true, profitEntitlement: '600000', returnedByIpp: '330000', taxPaid: '189367',
    commercialBenchmark: '350000',
  }), /commercialBenchmark applies only/);
  await assert.rejects(tool.execute({
    gateway1Passed: true, gateway2Passed: true, profitEntitlement: '600000', returnedByIpp: '330000', taxPaid: '189367', extra: 1,
  }), /extra is not an input of this tool/);
});

test('PCG 2021/4 allocation tool returns the page worked example, matches form scales and refuses invalid or unknown inputs', async () => {
  const tool = tools['pcg-2021-4-allocation'];
  const r = await tool.execute({
    incomeYear: '2020-21', gateway1Passed: true, gateway2Passed: true,
    ipp: { firmIncome: '330000' }, associates: [{ kind: 'base-rate-company', firmIncome: '270000' }],
  });
  assert.deepEqual([r.ipp.taxCounted, r.ipp.rule, r.associates[0].taxCounted, r.associates[0].rule,
    r.totalFirmIncome, r.totalTaxCounted, r.returnedPercent, r.factor1Score, r.effectiveTaxRatePercent, r.factor2Score,
    r.aggregateScore, r.riskZone, r.currency, r.source],
  ['119167.00', '85(a)', '70200.00', '85(a)', '600000.00', '189367.00', '55.00', 4, '31.56', 3, 7, 'green',
    'AUD', 'https://duguid.com.au/tools/business-calculators/pcg-2021-4-allocation/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const formText = readFileSync('_includes/calculators/pcg-2021-4-allocation.html', 'utf8');
  for (const [year, { scale, baseRate, companyRate }] of Object.entries(allocationYears(formText))) {
    const res = await tool.execute({
      incomeYear: year, gateway1Passed: true, gateway2Passed: true,
      ipp: { firmIncome: '200000' }, associates: [{ kind: 'base-rate-company', firmIncome: '100000' }],
    });
    const expected = calculate.pcgAllocation({
      gateway1: true, gateway2: true, factor3: false, benchmark: '0',
      recipients: [
        { kind: 'individual', firm: '200000', deductions: '0', other: '0' },
        { kind: 'base-rate-company', firm: '100000', deductions: '0', other: '0' },
      ],
    }, { scale, baseRate, companyRate });
    assert.equal(res.totalTaxCounted, expected.tax.toFixed(2), year);
  }
  await assert.rejects(tool.execute({
    incomeYear: '2026-27', gateway1Passed: true, gateway2Passed: true,
    ipp: { firmIncome: '330000' }, associates: [{ kind: 'other', firmIncome: '10000' }],
  }), /cannot tax/);
  await assert.rejects(tool.execute({
    incomeYear: '2026-27', gateway1Passed: true, gateway2Passed: true,
    ipp: { firmIncome: '330000' }, commercialBenchmark: '300000',
  }), /commercialBenchmark applies only/);
  await assert.rejects(tool.execute({
    incomeYear: '2026-27', gateway1Passed: true, gateway2Passed: true, ipp: { firmIncome: '330000' }, extra: 1,
  }), /extra is not an input of this tool/);
});

test('PSI rules checker tool returns the page worked example and refuses invalid or unknown inputs', async () => {
  const tool = tools['psi-determination'];
  const r = await tool.execute({
    earner: 'sole-trader', mainlyPersonalEfforts: true, hasPsbDetermination: false,
    payers: [{ amount: '18000', paidForResult: true, suppliesTools: true, liableForDefects: true }],
  });
  assert.deepEqual([r.rule, r.isPersonalServicesBusiness, r.resultsTestPercent, r.source],
    ['subsection 87-18(1)', true, '100.00', 'https://duguid.com.au/tools/business-calculators/psi-determination/']);
  assert.ok(Array.isArray(r.steps) && r.steps.length >= 3);
  assert.doesNotThrow(() => JSON.stringify(r));
  const notPsi = await tool.execute({ earner: 'sole-trader', mainlyPersonalEfforts: false });
  assert.equal(notPsi.rule, 'subsection 84-5(1)');
  await assert.rejects(tool.execute({
    earner: 'sole-trader', mainlyPersonalEfforts: true,
    payers: [{ amount: '100000' }], paidAsAgent: true, agentPrincipalPayments: '100000', agentCommission: '80000',
  }), /section 87-40/);
  await assert.rejects(tool.execute({
    earner: 'sole-trader', mainlyPersonalEfforts: true, agentCommission: '1000',
  }), /agentCommission applies only/);
  await assert.rejects(tool.execute({
    earner: 'trust', mainlyPersonalEfforts: true,
  }), /earner does not match/);
  await assert.rejects(tool.execute({
    earner: 'sole-trader', mainlyPersonalEfforts: true, extra: 1,
  }), /extra is not an input of this tool/);
});

test('rental property tool returns the page worked example, serialises borrowingLoans and refuses invalid or unknown inputs', async () => {
  const tool = tools['rental-property'];
  const r = await tool.execute({
    incomeYear: '2025-26', ownershipShare: '1', acquiredDate: '2025-07-20', daysAvailable: 346, otherTaxableIncome: 90000,
    income: { rentalIncome: '8500.00', otherRentalIncome: '800.00' },
    expenses: {
      bodyCorporateFees: '500.00', cleaning: '100.00', councilRates: '700.00', gardening: '350.00', insurance: '495.00',
      landTax: '200.00', legalExpenses: '150.00', pestControl: '50.00', repairsAndMaintenance: '1000.00',
      stationeryTelephonePostage: '80.00', travel: '436.00', waterCharges: '350.00', sundry: '95.00',
    },
    rentalOnlyExpenses: { advertisingForTenants: '48.00', propertyAgentFees: '800.00' },
    loans: [{ interest: '14108.00', principalForRental: '170000.00', principalTotal: '209000.00', redrawnInYear: false }],
    borrowingExpenses: '259.62',
    capitalWorks: [{
      constructionExpenditure: '115800.00', kind: 'building', beganDate: '1991-08-01', firstUsedDate: '1992-03-01',
      takenToBeginBefore16September1987: false,
    }],
    depreciatingAssets: [{
      declineInValue: '796.00', acquiredDate: '2025-07-20', firstUsedDate: '2025-07-20',
      heldWhenFirstUsed: true, residenceOrPrivateUse: false, lowValuePool: false,
    }],
  });
  assert.deepEqual([r.grossRent, r.totalDeductions, r.netRent, r.amounts.travel_denied, r.amounts.tax_effect, r.currency, r.source],
    ['9300.00', '20193.33', '-10893.33', '436.00', '3267.90', 'AUD', 'https://duguid.com.au/tools/business-calculators/rental-property/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const withBorrowing = await tool.execute({
    incomeYear: '2025-26', ownershipShare: '1', acquiredDate: '2025-07-01', daysAvailable: 365,
    borrowingLoans: [{ borrowingExpenses: '1000', firstBorrowed: '2025-07-01', contractEnd: '2055-06-30', incomeUse: '1' }],
  });
  assert.equal(withBorrowing.borrowingLoans.length, 1);
  assert.doesNotThrow(() => JSON.stringify(withBorrowing));
  await assert.rejects(tool.execute({
    incomeYear: '2025-26', ownershipShare: '1', acquiredDate: '2025-02-30', daysAvailable: 100,
  }), /YYYY-MM-DD/);
  await assert.rejects(tool.execute({
    incomeYear: '2025-26', ownershipShare: '1', acquiredDate: '2025-07-01', daysAvailable: 365, section26_50Applies: true,
  }), /Section 26-50/);
  await assert.rejects(tool.execute({
    incomeYear: '2025-26', ownershipShare: '1', acquiredDate: '2025-07-01', daysAvailable: 365, extra: 1,
  }), /extra is not an input of this tool/);
});

test('super lump sum tax tool returns all 4 calculations and refuses mismatched or unknown inputs', async () => {
  const tool = tools['super-benefit-tax'];
  const tax = await tool.execute({
    calculation: 'tax', incomeYear: '2026-27', paymentDate: '2026-10-01', recipient: 'member',
    benefit: '300000', interestValue: '300000', interestTaxFreeComponent: '30000', untaxedElement: '80000',
    serviceBeforeJuly1983: false, dateOfBirth: '1964-05-01', terminalMedicalCondition: false,
    disabilitySuperannuationBenefit: false, untaxedPlanCapUsed: '0',
  });
  assert.deepEqual([tax.treatment, tax.taxFreeComponent, tax.taxedElement, tax.untaxedElement, tax.assessableIncome,
    tax.notAssessableIncome, tax.maximumTax, tax.age, tax.preservationAge, tax.currency, tax.source],
  ['aged_60_or_over', '30000.00', '190000.00', '80000.00', '80000.00', '220000.00', '12000.00', 62, 59, 'AUD',
    'https://duguid.com.au/tools/business-calculators/super-benefit-tax/']);
  assert.doesNotThrow(() => JSON.stringify(tax));
  const wh = await tool.execute({
    calculation: 'withholding', incomeYear: '2026-27', paymentDate: '2026-10-01', recipient: 'member',
    benefit: '300000', interestValue: '300000', interestTaxFreeComponent: '30000', untaxedElement: '80000',
    serviceBeforeJuly1983: false, dateOfBirth: '1964-05-01', terminalMedicalCondition: false,
    disabilitySuperannuationBenefit: false, untaxedPlanCapUsed: '0', tfnProvided: true, foreignResident: false,
  });
  assert.equal(wh.withholding, '13600.00');
  assert.doesNotThrow(() => JSON.stringify(wh));
  const stream = await tool.execute({
    calculation: 'stream', incomeYear: '2026-27', paymentDate: '2026-09-01', recipient: 'member', benefit: '1400',
    interestValue: '1400', interestTaxFreeComponent: '300', untaxedElement: '0', dateOfBirth: '1968-01-15',
    disabilitySuperannuationBenefit: true, tfnProvided: true, foreignResident: false, incomeStreamPeriod: 'fortnightly',
    taxFreeThresholdClaimed: true, cappedDefinedBenefit: false,
  });
  assert.deepEqual([stream.treatment, stream.incomeStreamPeriod, stream.amounts.withholding_amount, stream.amounts.tax_offset,
    stream.amounts.offset_adjustment, stream.withholding, stream.age],
  ['income_stream_disability_under_60', 'fortnightly', '60.00', '165.00', '2.40', '2.00', 58]);
  await assert.rejects(tool.execute({
    calculation: 'withholding', incomeYear: '2026-27', paymentDate: '2026-10-01', recipient: 'member',
    benefit: '1000', interestValue: '1000', interestTaxFreeComponent: '0', tfnProvided: true, foreignResident: false,
    incomeStreamPeriod: 'weekly',
  }), /incomeStreamPeriod does not apply/);
  const dasp = await tool.execute({
    calculation: 'dasp', incomeYear: '2026-27', taxFreeComponent: '25000', taxedElement: '17000',
    untaxedElement: '0', workingHolidayMakerContributions: false, unclaimedMoneyRollover: false,
  });
  assert.deepEqual([dasp.payment, dasp.taxedElementTax, dasp.totalTax, dasp.netPayment],
    ['42000.00', '5950.00', '5950.00', '36050.00']);
  assert.doesNotThrow(() => JSON.stringify(dasp));
  await assert.rejects(tool.execute({
    calculation: 'tax', incomeYear: '2026-27', paymentDate: '2026-02-30', recipient: 'death_benefits_dependant',
    benefit: '10000', interestValue: '10000', interestTaxFreeComponent: '0',
  }), /as a date/);
  await assert.rejects(tool.execute({
    calculation: 'tax', incomeYear: '2026-27', paymentDate: '2026-10-01', recipient: 'death_benefits_dependant',
    benefit: '10000', interestValue: '10000', interestTaxFreeComponent: '0', tfnProvided: true,
  }), /tfnProvided does not apply/);
  await assert.rejects(tool.execute({
    calculation: 'dasp', incomeYear: '2026-27', taxFreeComponent: '1000', taxedElement: '1000',
    workingHolidayMakerContributions: false, unclaimedMoneyRollover: false, extra: 1,
  }), /extra is not an input of this tool/);
});

test('unused leave tool returns the page worked example and refuses invalid or unknown inputs', async () => {
  const tool = tools['unused-leave'];
  const r = await tool.execute({
    annualLeave: '0', leaveLoading: '0', longServiceLeave: '22020', accrualStartDate: '1977-01-01', reason: 'normal',
    lslBefore16August1978: '780', lsl16August1978To17August1993: '6420', payee: 'tfn',
    normalGrossEarnings: '1155', payPeriod: 'week',
  });
  assert.deepEqual([r.lumpSumA, r.lumpSumAType, r.lumpSumB, r.lslPre1978Assessable, r.paidLeaveTypeU,
    r.assessableIncome, r.flatWithholding, r.marginalWithholding, r.totalWithholding, r.currency, r.source],
  ['6420.00', 'T', '780.00', '39.00', '14820.00', '21279.00', '2054.00', '4732.00', '6786.00', 'AUD',
    'https://duguid.com.au/tools/business-calculators/unused-leave/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({
    accrualStartDate: '2026-02-30', reason: 'normal', payee: 'no-tfn', annualLeave: '1000',
  }), /began to accrue/);
  await assert.rejects(tool.execute({
    accrualStartDate: '2020-01-01', reason: 'normal', payee: 'no-tfn', annualLeave: '1000', normalGrossEarnings: '1000',
  }), /normalGrossEarnings applies only/);
  await assert.rejects(tool.execute({
    accrualStartDate: '2020-01-01', reason: 'normal', payee: 'tfn', annualLeave: '1000',
  }), /normalGrossEarnings is required/);
  await assert.rejects(tool.execute({
    accrualStartDate: '2020-01-01', reason: 'normal', payee: 'no-tfn', annualLeave: '1000', extra: 1,
  }), /extra is not an input of this tool/);
});

test('workers compensation tool returns the page worked example, supports statutory schemes and refuses mismatched or unknown inputs', async () => {
  const tool = tools['workers-compensation'];
  const nt = await tool.execute({
    place: 'AU-NT', estimatedWages: '400000', ratePercent: '3.5', actualWages: '500000',
  });
  assert.deepEqual([nt.policyYear, nt.premiumBeforeGst, nt.gst, nt.insuranceDuty, nt.estimatedTotal,
    nt.actualTotal, nt.adjustment, nt.currency, nt.source],
  ['2026-27', '14000.00', '1400.00', '0.00', '15400.00', '19250.00', '3850.00', 'AUD',
    'https://duguid.com.au/tools/business-calculators/workers-compensation/']);
  assert.doesNotThrow(() => JSON.stringify(nt));
  const sa = await tool.execute({
    place: 'AU-SA', estimatedWages: '450000', ratePercent: '2', saFirstFullYear: false, saClaimsCosts: '0',
  });
  assert.equal(sa.premiumBeforeGst, '8550.00');
  assert.doesNotThrow(() => JSON.stringify(sa));
  await assert.rejects(tool.execute({
    place: 'AU-NT', estimatedWages: '400000', ratePercent: '3.5', qldPolicyStart: 'q1',
  }), /qldPolicyStart does not apply/);
  await assert.rejects(tool.execute({
    place: 'AU-SA', estimatedWages: '450000', ratePercent: '2', saFirstFullYear: true, saClaimsCosts: '500',
  }), /saClaimsCosts does not apply/);
  await assert.rejects(tool.execute({
    place: 'AU-NSW', estimatedWages: '400000', ratePercent: '2', nswDustDiseasesRatePercent: '0.01', groupedEmployer: true,
  }), /member of a group/);
  await assert.rejects(tool.execute({
    place: 'AU-NT', estimatedWages: '400000', ratePercent: '3.5', extra: 1,
  }), /extra is not an input of this tool/);
});


// The Payday Super cashflow page's example and the ATO's example 3 weekly payday, then refusals.
test('Payday Super cashflow tool returns the page worked example and refuses what the page refuses', async () => {
  const tool = tools['payday-cashflow'];
  const r = await tool.execute({ quarter: '1', payCycle: 'fortnightly', firstPayday: '2026-07-02', earningsPerPayday: '10000' });
  assert.deepEqual([r.paydays.length, r.paydays[2], r.quarterlyDueDate, r.superGuaranteeForQuarter, r.peakExtraWorkingCapital,
    r.peakFrom, r.peakFromIsEarliestPossible, r.peakDays, r.averageDaysEarlier, r.currency, r.source],
  [7, { payday: '2026-07-30', superGuarantee: '1200.00', fundMustReceiveBy: '2026-08-11', dueDateDependsOnPartDayHolidays: false,
    dueDateDependsOnUnresolvedHolidays: false, daysBeforeQuarterlyDueDate: 78, extraWorkingCapital: '3600.00' },
  '2026-10-28', '8400.00', '8400.00', '2026-10-07', true, 21, '64.6',
  'AUD', 'https://duguid.com.au/tools/business-calculators/payday-cashflow/']);
  assert.deepEqual([r.paydays[6].payday, r.paydays[6].fundMustReceiveBy, r.paydays[6].dueDateDependsOnPartDayHolidays,
    r.paydays[6].dueDateDependsOnUnresolvedHolidays], ['2026-09-24', '2026-10-07', false, true]);
  assert.doesNotThrow(() => JSON.stringify(r));
  const december = await tool.execute({ quarter: '2', payCycle: 'weekly', firstPayday: '2026-10-01', earningsPerPayday: '10000' });
  assert.equal(december.peakFromIsEarliestPossible, false);
  assert.deepEqual(december.paydays.filter((p) => p.payday === '2026-10-29' || p.payday >= '2026-12-10')
    .map((p) => [p.fundMustReceiveBy, p.dueDateDependsOnPartDayHolidays, p.dueDateDependsOnUnresolvedHolidays]),
  [['2026-11-09', false, true], ['2026-12-21', false, false], ['2026-12-30', true, true], ['2027-01-07', true, true], ['2027-01-12', false, false]]);
  await assert.rejects(tool.execute({ quarter: '1', payCycle: 'weekly', firstPayday: '2026-07-08', earningsPerPayday: '10000' }),
    /a date in its first 7 days/);
  await assert.rejects(tool.execute({ quarter: '1', payCycle: 'weekly', firstPayday: '2026-07-01', earningsPerPayday: 10000 }),
    /earningsPerPayday does not match its description/);
  await assert.rejects(tool.execute({ quarter: '5', payCycle: 'weekly', firstPayday: '2026-07-01', earningsPerPayday: '1' }),
    /quarter does not match its description/);
  await assert.rejects(tool.execute({ quarter: '1', payCycle: 'weekly', firstPayday: '2026-07-01', earningsPerPayday: '1', extra: 1 }),
    /extra is not an input of this tool/);
});

test('every calculator include in _includes/calculators has a registered WebMCP tool', () => {
  const slugs = readdirSync('_includes/calculators')
    .filter((name) => name.endsWith('.html') && !name.endsWith('-form.html'))
    .map((name) => name.slice(0, -5))
    .sort();
  const registered = [...Object.keys(tools), ...Object.keys(individual)].sort();
  assert.deepEqual(registered.filter((key) => !HOSTED_FORMS.has(key) && key !== 'cgt-parcels'), slugs);
  assert.equal(registered.length, slugs.length + HOSTED_FORMS.size + 1);
  assert.ok(readFileSync('llms.txt', 'utf8').includes(`${registered.length + 2} read-only calculator tools`));
});

// The counts written in prose follow the calculator list: llms.txt states them, and the calculator layout counts the
// hub's cases, so its index.txt mirrors state what the list holds.
test('llms.txt and the calculator pages state the counts the calculator list gives', () => {
  const total = readdirSync('_includes/calculators').filter((name) => name.endsWith('.html') && !name.endsWith('-form.html')).length + 2;
  const business = Object.keys(JSON.parse(readFileSync('_data/calculator_cases.json', 'utf8'))).length;
  const individualCount = Object.keys(JSON.parse(readFileSync('_data/individual_tax_cases.json', 'utf8'))).length;
  for (const file of ['llms.txt', '.well-known/llms.txt']) {
    const llms = readFileSync(file, 'utf8');
    for (const words of [`including ${total} browser tax and business calculators`, `${total + 2} read-only calculator tools`,
      `on the ${business} business calculator pages`, `/tools/business-calculators/): ${business} free browser calculators`,
      `/tools/individual-tax/): ${individualCount} free browser calculators`]) {
      assert.ok(llms.includes(words), `${file}: ${words}`);
    }
  }
  for (const page of ['tourist-refund', 'consolidation-eliminations']) {
    assert.ok(readFileSync(`tools/business-calculators/${page}/index.txt`, 'utf8').includes(`One of the ${business} business calculators`), page);
  }
  assert.ok(readFileSync('tools/individual-tax/fhss/index.txt', 'utf8').includes(`One of the ${individualCount} individual tax calculators`));
  assert.doesNotMatch(readFileSync('_layouts/calculator.html', 'utf8'), /hub_count/);
});

test('blackhole expenditure tool returns the page example and refuses what the page refuses', async () => {
  const tool = tools['blackhole-expenditure'];
  const example = { incomeYear: '2025-26', items: [{ amount: '10000', incurredIn: '2023-24', business: 'current', taxablePurpose: '0.8', exclusions: [], capital: true },
    { amount: '2500', incurredIn: '2025-26', business: 'proposed', carriedOnBy: 'you', withinReasonableTime: true,
      startUpExpense: 'advice_or_services', entityTest: 'small_business_entity', taxablePurpose: '1', exclusions: [], capital: true }] };
  const r = await tool.execute(example);
  assert.deepEqual([r.deduction, r.remainingAfterYear, r.deductibleExpenditure, r.items[1].schedule, r.currency, r.source],
    ['4100.00', '3200.00', '10500.00', [{ income_year: '2025-26', deduction: '2500.00' }], 'AUD',
      'https://duguid.com.au/tools/business-calculators/blackhole-expenditure/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ incomeYear: '2025-26', items: [{ ...example.items[0], exclusions: ['5(a)'] }] }), /Division 40/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', items: [{ ...example.items[0], incurredIn: '2019-20' }] }), /incurredIn does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', items: [{ ...example.items[0], capital: false }] }), /capital expenditure only/);
  for (const fact of ['exclusions', 'capital']) {
    const { [fact]: _omitted, ...without } = example.items[0];
    await assert.rejects(tool.execute({ incomeYear: '2025-26', items: [without] }), new RegExp(`${fact} is required`));
  }
  await assert.rejects(tool.execute({ ...example, extra: 1 }), /extra is not an input of this tool/);
  // s 40-880(6): a right valued only for its effect on goodwill keeps s 40-880(5)(d) from excluding the item.
  const goodwill = await tool.execute({ incomeYear: '2025-26', items: [{ ...example.items[0], exclusions: ['5(d)'], goodwillRight: true }] });
  assert.deepEqual([goodwill.deduction, goodwill.items[0].excluded_by, goodwill.items[0].notes.length], ['1600.00', [], 1]);
});

test('company tax tool sends a chosen prior-year loss deduction to the statement', async () => {
  const company = { turnover: '60000000', assessableIncome: '100000', passiveIncome: '0', taxableIncome: '59000', existedLastYear: true,
    dividend: '0', frankingPercent: '0', marginalRate: '0' };
  // s 36-17: $60,000 of income over deductions, of which the company chooses to deduct $1,000 of its $30,000 loss.
  const r = await tools['company-tax'].execute({ ...company, returnStatement: { incomeYear: '2026-27', deductions: '40000',
    priorYearLosses: [{ lossYear: 2024, amount: '30000', test: 'same_business' }], lossDeductionChosen: '1000' } });
  assert.deepEqual([r.returnStatement.taxable_income.losses_deducted, r.returnStatement.calculation_statement.A], ['1000.00', '59000.00']);
});

test('FBT car tool grosses up at the type 2 rate when no GST credit was claimable', async () => {
  const r = await tools['fbt-car'].execute({ method: 'statutory', costPrice: '60000', laterAccessories: '0', heldBefore1April2022: false,
    daysAvailable: 182, employeeContribution: '1000', gstCreditEntitled: false });
  assert.deepEqual([r.grossUpType, r.taxableValue], [2, '4983.56']);
});

test('FBT return and instalment tools send the engines each stated input and return their labels', async () => {
  const ret = tools['fbt-return'];
  const benefits = [{ employee: 'A', label: '23E', gstType: 'type_1', excluded: false, grossTaxableValue: '20000', taxableValue: '20000',
    entertainment: 'salary_packaged' },
  { employee: 'C', label: '23A', gstType: 'type_1', excluded: false, grossTaxableValue: '0', employeeContribution: '0', taxableValue: '0',
    electricCarExempt: true, reportableTaxableValue: '5000' }];
  const r = await ret.execute({ yearEnded: '2027', employerKind: 'rebatable', rebatableDays: 200, employerDays: 365, instalmentsReported: '1000', benefits });
  const call = { year_ended: 2027, employer_kind: 'rebatable', rebatable_days: 200, employer_days: 365, instalments_reported: '1000', benefits: [
    { employee: 'A', label: '23E', gst_type: 'type_1', excluded: false, gross_taxable_value: '20000', employee_contribution: '0', taxable_value: '20000',
      entertainment: 'salary_packaged' },
    { employee: 'C', label: '23A', gst_type: 'type_1', excluded: false, gross_taxable_value: '0', employee_contribution: '0', taxable_value: '0',
      electric_car_exempt: true, reportable_taxable_value: '5000' }] };
  const direct = calculate.fbtReturn(call);
  assert.deepEqual([r.yearEnded, r.employerKind, r.returnLabels, r.employees, r.capping, r.currency, r.source],
    [direct.year, direct.kind, direct.labels, direct.employees, direct.capping, 'AUD', 'https://duguid.com.au/tools/business-calculators/fbt-return/']);
  assert.equal(r.returnLabels[20], '1000.00');
  const { entertainment: _, ...taxableBenefit } = benefits[0];
  const plain = await ret.execute({ yearEnded: '2026', benefits: [taxableBenefit] });
  assert.equal(plain.employerKind, 'taxable');
  const inst = tools['fbt-instalment'];
  // The command's own case (tests/fbt_instalment.rs): a $8,000 estimate at quarter 2 is $4,000 due, less $5,000 already paid,
  // so nil at 6A and $1,000 at 6B.
  const varied = await inst.execute({ yearEnded: '2027', quarter: 2, estimatedTax: '8000.00', previousInstalments: '5000.00', previousCredits: '0', reasonCode: '31' });
  assert.deepEqual([varied.varied, varied.activityStatementLabels], [true, { F2: '8000.00', F3: '0.00', F4: 31, '6A': '0.00', '6B': '1000.00' }]);
  const ato = await inst.execute({ yearEnded: '2026', quarter: 1, atoInstalment: '2500' });
  assert.deepEqual([ato.varied, ato.activityStatementLabels['6A'], ato.source], [false, '2500.00', 'https://duguid.com.au/tools/business-calculators/fbt-return/']);
});

test('company tax tool works the return statement and the 2026-27 loss carry back when asked, and checks label A', async () => {
  const tool = tools['company-tax'];
  const company = { turnover: '60000000', assessableIncome: '100000', passiveIncome: '0', taxableIncome: '0', existedLastYear: true,
    dividend: '0', frankingPercent: '0', marginalRate: '0' };
  const back = { frankingAccountBalance: '500000', conditionsMet: true,
    carryBacks: [{ lossYear: 2027, earlierYear: 2025, amount: '405000' }, { lossYear: 2027, earlierYear: 2026, amount: '495000' }],
    earlierYears: [{ year: 2025, incomeTaxLiability: '120000', liabilityPreviouslyUsed: '0', netExemptIncome: '5000' },
      { year: 2026, incomeTaxLiability: '210000', liabilityPreviouslyUsed: '0' }] };
  const r = await tool.execute({ ...company, returnStatement: { incomeYear: '2026-27', deductions: '1000000', lossCarryBack: back } });
  assert.deepEqual([r.returnStatement.loss_carry_back.offset, r.returnStatement.calculation_statement.S, r.returnStatement.taxable_income.tax_loss],
    ['268500.00', '-268500.00', '900000.00']);
  assert.equal((await tool.execute(company)).returnStatement, undefined);
  await assert.rejects(tool.execute({ ...company, returnStatement: { incomeYear: '2025-26', deductions: '1000000', lossCarryBack: back } }),
    /no loss carry back tax offset for the claim year ending in 2026/);
  await assert.rejects(tool.execute({ ...company, taxableIncome: '1', returnStatement: { incomeYear: '2026-27', deductions: '100000' } }),
    /taxableIncome must equal the statement's taxable income \(label A\), 0\.00/);
  await assert.rejects(tool.execute({ ...company, returnStatement: { incomeYear: '2026-27' } }), /deductions/);
  // 2020-21 is refused: its 26% base rate would disagree with the tool's own 25% tax figures.
  await assert.rejects(tool.execute({ ...company, returnStatement: { incomeYear: '2020-21', deductions: '100000' } }), /incomeYear does not match/);
  // A loss year and earlier year pair split into 2 entries would round step 3 twice.
  const split = { ...back, carryBacks: [{ lossYear: 2027, earlierYear: 2026, amount: '247500' }, { lossYear: 2027, earlierYear: 2026, amount: '247500' }],
    earlierYears: [back.earlierYears[1]] };
  await assert.rejects(tool.execute({ ...company, returnStatement: { incomeYear: '2026-27', deductions: '1000000', lossCarryBack: split } }),
    /carryBacks lists a loss year and earlier year pair twice/);
});

test('instant asset write-off tool returns Fiona’s computer and Daryl’s ute and refuses a budget day', async () => {
  const tool = tools['instant-asset-write-off'];
  const fiona = await tool.execute({ incomeYear: '2025-26', entity: 'small_business_simplified', acquired: '2025-11-18',
    firstUsed: '2025-11-18', cost: '6800', taxableUse: '0.8' });
  assert.deepEqual([fiona.writtenOff, fiona.taxablePurposeCost, fiona.deduction, fiona.costLimit, fiona.currency, fiona.source],
    [true, '5440.00', '5440.00', '20000', 'AUD', 'https://duguid.com.au/tools/business-calculators/instant-asset-write-off/']);
  const ute = await tool.execute({ incomeYear: '2025-26', entity: 'small_business_simplified', acquired: '2025-07-28',
    firstUsed: '2025-07-28', cost: '40000', taxableUse: '0.4' });
  assert.deepEqual([ute.writtenOff, ute.taxablePurposeCost, ute.deduction], [false, '16000.00', '0.00']);
  await assert.rejects(tool.execute({ incomeYear: '2020-21', entity: 'small_business_simplified', acquired: '2020-10-06',
    firstUsed: '2021-01-01', cost: '50000', taxableUse: '1' }), /7.30 pm on 6 October 2020/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', entity: 'small_business_simplified', acquired: '2025-11-18',
    firstUsed: '2025-11-18', cost: '6800', taxableUse: '0.8', extra: 1 }), /extra is not an input of this tool/);
});

test('leave provisions tool returns the page example and refuses a defined benefit line type and a short-term line with long-term fields', async () => {
  const tool = tools['leave-provisions'];
  const annual = { label: 'Annual leave', leave: 'annual', hours: '152.00', hourlyRate: '45.50', probability: '1', settledWithin12Months: true };
  const lines = [annual,
    { label: 'Long service leave, vested', leave: 'long_service', hours: '400.00', hourlyRate: '52.00', probability: '1', settledWithin12Months: false,
      yearsToSettlement: 2, salaryGrowth: '0.03', discountRate: '0.045', canDeferSettlement: false },
    { label: 'Long service leave, unvested', leave: 'long_service', hours: '120.00', hourlyRate: '38.00', probability: '0.4', settledWithin12Months: false,
      yearsToSettlement: 5, salaryGrowth: '0.035', discountRate: '0.0425', canDeferSettlement: true }];
  const r = await tool.execute({ incomeYear: '2025-26', lines });
  assert.deepEqual([r.annualLeaveProvision, r.longServiceLeaveProvision, r.totalProvision, r.currentProvision, r.nonCurrentProvision, r.source],
    ['6916.00', '21966.49', '28882.49', '27123.16', '1759.33', 'https://duguid.com.au/tools/business-calculators/leave-provisions/']);
  assert.deepEqual(r.lines[2], { label: 'Long service leave, unvested', leave: 'long_service', category: 'other_long_term', valueAtCurrentRate: '4560.00',
    projectedValue: '5415.85', provision: '1759.33', classification: 'non_current' });
  assert.equal(r.lines[0].projectedValue, null);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', lines: [{ ...annual, leave: 'sick' }] }), /leave/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', lines: [{ ...annual, yearsToSettlement: 2 }] }), /yearsToSettlement is for a line not expected/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', lines: [{ ...annual, probability: '0.1234567' }] }), /at most 6 places/);
});

test('business days tool returns the page worked example, matches holiday JSON and refuses mismatched or invalid inputs', async () => {
  const tool = tools['business-days'];
  const holidaysJson = JSON.parse(readFileSync('_data/payday_super_business_days.json', 'utf8'));
  assert.deepEqual(CONFIRMED_HOLIDAYS, calculate.parseHolidays(JSON.stringify(holidaysJson.non_business_days)));
  const r = await tool.execute({ mode: 'count', place: 'NSW', startDate: '2026-12-21', endDate: '2027-01-04' });
  assert.deepEqual([r.businessDays, r.resultDate, r.skippedHolidays.length, r.unresolvedStatusHolidays, r.note, r.source],
    [7, null, 3, null, undefined, 'https://duguid.com.au/tools/business-calculators/business-days/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const anyCount = await tool.execute({ mode: 'count', place: 'any', startDate: '2026-09-25', endDate: '2026-11-03' });
  assert.equal(anyCount.unresolvedStatusHolidays, '28 September 2026 (King’s Birthday, WA), 3 November 2026 (Melbourne Cup Day, VIC)');
  assert.match(anyCount.note, /^A public holiday throughout any one state or territory is skipped.*ATO’s lodgment and payment tables/);
  const anyDec = await tool.execute({ mode: 'count', place: 'any', startDate: '2026-12-23', endDate: '2026-12-31' });
  assert.equal(anyDec.unresolvedStatusHolidays, '24 December 2026 (Christmas Eve evening, NT, QLD, SA), 31 December 2026 (New Year’s Eve evening, NT, SA)');
  const anyLate2027 = await tool.execute({ mode: 'count', place: 'any', startDate: '2027-09-26', endDate: '2027-11-02' });
  assert.equal(anyLate2027.unresolvedStatusHolidays, '27 September 2027 (King’s Birthday, WA), 2 November 2027 (Melbourne Cup Day, VIC)');
  assert.match(tool.description, /counted in 2027 \(27 September, 2 November, and the evenings of 24 and 31 December\)/);
  const anyClean2027 = await tool.execute({ mode: 'count', place: 'any', startDate: '2027-02-01', endDate: '2027-02-05' });
  assert.equal(anyClean2027.unresolvedStatusHolidays, null);
  assert.match(anyClean2027.note, /ATO’s lodgment and payment tables/);
  const anyAdd = await tool.execute({ mode: 'add', place: 'any', startDate: '2026-09-25', businessDays: 1 });
  assert.deepEqual([anyAdd.resultDate, anyAdd.unresolvedStatusHolidays],
    ['2026-09-28', '28 September 2026 (King’s Birthday, WA)']);
  const added = await tool.execute({ mode: 'add', place: 'VIC', startDate: '2026-11-02', businessDays: 1 });
  assert.deepEqual([added.resultDate, added.skippedHolidays.length], ['2026-11-04', 1]);
  await assert.rejects(tool.execute({ mode: 'count', place: 'NSW', startDate: '2026-02-30', endDate: '2026-03-02' }), /as a date/);
  await assert.rejects(tool.execute({ mode: 'count', place: 'NSW', startDate: '2026-12-21', endDate: '2027-01-04', businessDays: 5 }), /does not apply/);
  await assert.rejects(tool.execute({ mode: 'add', place: 'NSW', startDate: '2026-12-21', endDate: '2027-01-04' }), /does not apply/);
  await assert.rejects(tool.execute({ mode: 'count', place: 'NSW', startDate: '2026-12-21', endDate: '2027-01-04', extra: 1 }), /extra is not an input of this tool/);
});

test('Division 296 tool returns EM examples, matches form attributes and refuses invalid or unknown inputs', async () => {
  const tool = tools['division-296'];
  const formText = readFileSync('_includes/calculators/division-296.html', 'utf8');
  const match = formText.match(
    /data-large-threshold="([^"]+)" data-very-large-threshold="([^"]+)" data-rate="([^"]+)" data-very-large-rate="([^"]+)"/,
  );
  assert.ok(match);
  assert.deepEqual(DIVISION_296_YEAR, { largeThreshold: match[1], veryLargeThreshold: match[2], rate: match[3], veryLargeRate: match[4] });
  const jordan = await tool.execute({ totalSuperBalance: '4000000', totalSuperEarnings: '100000' });
  assert.deepEqual([jordan.liability, jordan.shareAboveLargeThresholdPercent, jordan.taxableSuperEarnings, jordan.division296Tax, jordan.currency, jordan.source],
    ['liable', '25.00', '25000.00', '3750.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/division-296/']);
  assert.doesNotThrow(() => JSON.stringify(jordan));
  const kelly = await tool.execute({ totalSuperBalance: '12000000', totalSuperEarnings: '500000' });
  assert.deepEqual([kelly.shareAboveLargeThresholdPercent, kelly.shareAboveVeryLargeThresholdPercent, kelly.taxAt15Percent, kelly.taxAt10Percent, kelly.division296Tax],
    ['75.00', '16.67', '56250.00', '8335.00', '64585.00']);
  const died = await tool.execute({ totalSuperBalance: '12000000', totalSuperEarnings: '500000', diedBy30June2027: true });
  assert.deepEqual([died.liability, died.liable, died.division296Tax], ['died', false, '0.00']);
  await assert.rejects(tool.execute({ totalSuperBalance: '-1', totalSuperEarnings: '100000' }), /totalSuperBalance does not match/);
  await assert.rejects(tool.execute({ totalSuperBalance: '4000000', totalSuperEarnings: '100000', extra: 1 }), /extra is not an input of this tool/);
});

test('FBT car tool returns worked example, checks EV exemption, matches form attributes and refuses mismatched inputs', async () => {
  const tool = tools['fbt-car'];
  const formText = readFileSync('_includes/calculators/fbt-car.html', 'utf8');
  const formMatch = formText.match(/data-year-days="([^"]+)" data-fbt-rate="([^"]+)" data-year-ended="([^"]+)"/);
  const t1 = formText.match(/name="type" value="1" data-gross-up="([^"]+)"/);
  const t2 = formText.match(/name="type" value="2" data-gross-up="([^"]+)"/);
  assert.ok(formMatch && t1 && t2);
  assert.deepEqual(FBT_CAR_YEAR, {
    days: formMatch[1], fbtRate: formMatch[2], ended: formMatch[3], type1GrossUp: t1[1], type2GrossUp: t2[1],
  });
  const r = await tool.execute({
    method: 'statutory', costPrice: '60000', laterAccessories: '0', heldBefore1April2022: false,
    daysAvailable: 182, employeeContribution: '1000', gstCreditEntitled: true,
  });
  assert.deepEqual([r.baseValue, r.statutoryTaxableValue, r.operatingTaxableValue, r.taxableValue, r.grossedUpTaxableValue, r.fbt, r.currency, r.source],
    ['60000.00', '4983.56', null, '4983.56', '10366.88', '4872.43', 'AUD', 'https://duguid.com.au/tools/business-calculators/fbt-car/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const ev = await tool.execute({
    method: 'statutory', costPrice: '60000', daysAvailable: 182, employeeContribution: '1000', gstCreditEntitled: true,
    vehicleKind: 'battery',
    electricCar: {
      currentEmployee: true, firstHeldAndUsed: '2026-04-01', firstRetailSale: '2026-04-01',
      lctValue: '60000', lctOnOtherSupply: false,
    },
  });
  assert.deepEqual([ev.evExemption.exempt, ev.taxableValue, ev.taxableValueBeforeExemption, ev.fbt], [true, '0.00', '4983.56', '0.00']);
  assert.doesNotThrow(() => JSON.stringify(ev));
  await assert.rejects(tool.execute({
    method: 'statutory', costPrice: '60000', daysAvailable: 182, gstCreditEntitled: true, operatingCosts: '10000',
  }), /operatingCosts applies only/);
  await assert.rejects(tool.execute({
    method: 'operating', costPrice: '60000', daysAvailable: 182, gstCreditEntitled: true,
  }), /operatingCosts is required/);
  await assert.rejects(tool.execute({
    method: 'statutory', costPrice: '60000', daysAvailable: 182, gstCreditEntitled: true, vehicleKind: 'battery',
  }), /electricCar is required/);
  await assert.rejects(tool.execute({
    method: 'statutory', costPrice: '60000', daysAvailable: 182, gstCreditEntitled: true, extra: 1,
  }), /extra is not an input of this tool/);
});

test('FBT car parking tool covers methods, matches form attributes and refuses mismatched or unknown inputs', async () => {
  const tool = tools['fbt-car-parking'];
  const formText = readFileSync('_includes/calculators/fbt-car-parking.html', 'utf8');
  const match = formText.match(/data-threshold="([^"]+)" data-year-days="([^"]+)" data-year-ended="([^"]+)"/);
  assert.ok(match);
  assert.deepEqual(FBT_PARKING_YEAR, { threshold: match[1], days: match[2], ended: match[3] });
  const r = await tool.execute({
    method: 'station', firstBusinessDayFee: '12.36', benefits: 22, feePerBenefit: '12.36', employeeContribution: '0',
  });
  assert.deepEqual([r.benefitArises, r.grossTaxableValue, r.taxableValue, r.currency, r.source],
    [true, '271.92', '271.92', 'AUD', 'https://duguid.com.au/tools/business-calculators/fbt-car-parking/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const below = await tool.execute({ method: 'station', firstBusinessDayFee: '11.48', benefits: 22, feePerBenefit: '11.48' });
  assert.deepEqual([below.benefitArises, below.taxableValue], [false, '0.00']);
  await assert.rejects(tool.execute({
    method: 'register', firstBusinessDayFee: '15.00', registerValue: '1250', availabilityDays: 366, registerFirstValidYear: 2027,
  }), /availabilityDays must be a whole number/);
  const regOk = await tool.execute({
    method: 'register', firstBusinessDayFee: '15.00', registerValue: '1250', availabilityDays: 365, registerFirstValidYear: 2027,
  });
  assert.equal(regOk.annualisedRegisterValue, '5416.67');
  await assert.rejects(tool.execute({
    method: 'station', firstBusinessDayFee: '12.36', benefits: 22, feePerBenefit: '12.36', registerValue: '100',
  }), /registerValue does not apply/);
  await assert.rejects(tool.execute({
    method: 'station', firstBusinessDayFee: '12.36', benefits: 22, feePerBenefit: '12.36', extra: 1,
  }), /extra is not an input of this tool/);
});

test('FBT debt waiver tool covers Type 2 gross-up, 2025-26, commercial bad debt and refusals', async () => {
  const tool = tools['fbt-debt-waiver'];
  const def = await tool.execute({ amountWaived: '5000' });
  assert.deepEqual([def.fbtYear, def.fringeBenefit, def.grossUpType, def.grossUpRate, def.fbtRatePercent,
    def.taxableValue, def.grossedUpTaxableValue, def.fbt, def.currency, def.source],
  ['2026-27', true, 2, '1.8868', '47', '5000.00', '9433.96', '4433.96', 'AUD',
    'https://duguid.com.au/tools/business-calculators/fbt-debt-waiver/']);
  assert.doesNotThrow(() => JSON.stringify(def));
  const prev = await tool.execute({ amountWaived: '1000', fbtYear: '2025-26' });
  assert.deepEqual([prev.fbtYear, prev.grossUpType, prev.grossUpRate, prev.taxableValue, prev.grossedUpTaxableValue, prev.fbt],
    ['2025-26', 2, '1.8868', '1000.00', '1886.79', '886.79']);
  const bad = await tool.execute({ amountWaived: '5000', commercialBadDebt: true });
  assert.deepEqual([bad.fringeBenefit, bad.taxableValue, bad.grossedUpTaxableValue, bad.fbt], [false, '0.00', '0.00', '0.00']);
  await assert.rejects(tool.execute({ amountWaived: '0' }), /between 0\.01 and 1000000000/);
  await assert.rejects(tool.execute({ amountWaived: '5000', fbtYear: '2016-17' }), /fbtYear/);
  await assert.rejects(tool.execute({ amountWaived: '5000', gstCreditEntitled: true }), /gstCreditEntitled is not an input of this tool/);
  await assert.rejects(tool.execute({ amountWaived: '5000', extra: 1 }), /extra is not an input of this tool/);
});

test('FBT residual tool covers all 11 regression cases, form attributes and refusals', async () => {
  const tool = tools['fbt-residual'];
  const formText = readFileSync('_includes/calculators/fbt-residual.html', 'utf8');
  const formMatch = formText.match(/data-fbt-rate="([^"]+)" data-year-ended="([^"]+)"/);
  const t1 = formText.match(/name="type" value="1" data-gross-up="([^"]+)"/);
  const t2 = formText.match(/name="type" value="2" data-gross-up="([^"]+)"/);
  assert.ok(formMatch && t1 && t2);
  assert.deepEqual(calculate.FBT_RESIDUAL_YEAR, {
    fbtRate: formMatch[1], ended: formMatch[2], type1GrossUp: t1[1], type2GrossUp: t2[1],
  });
  // Case 1: Eligible in-house public price $1,000, contribution $100 -> $650 taxable, Type 1.
  const c1 = await tool.execute({
    method: 'in-house-public-price', valuationAmount: '1000', employeeContribution: '100', gstCreditEntitled: true,
  });
  assert.deepEqual([c1.provision, c1.grossValue, c1.taxableValue, c1.inHouseReduction, c1.minorBenefitStatus,
    c1.minorBenefitAutoExempt, c1.otherwiseDeductibleApplied, c1.grossUpType, c1.grossUpRate, c1.grossedUpTaxableValue,
    c1.fbt, c1.currency, c1.source],
  ['s 48(a)', '750.00', '650.00', '0.00', 'excluded-in-house', false, false, 1, '2.0802', '1352.14', '635.51', 'AUD',
    'https://duguid.com.au/tools/business-calculators/fbt-residual/']);
  assert.doesNotThrow(() => JSON.stringify(c1));
  // Case 2 & Case 8: Salary-packaged in-house notional value $1,000, contribution $100 -> $900 (100%, no s 62).
  const c2 = await tool.execute({
    method: 'in-house-salary-packaging', valuationAmount: '1000', employeeContribution: '100', gstCreditEntitled: true,
  });
  assert.deepEqual([c2.provision, c2.grossValue, c2.taxableValue, c2.section62Eligible, c2.section62Status, c2.inHouseReduction],
    ['s 48(aa)', '1000.00', '900.00', false, 'excluded-salary-packaging', '0.00']);
  await assert.rejects(tool.execute({
    method: 'in-house-salary-packaging', valuationAmount: '1000', inHouseReductionAvailable: '500', gstCreditEntitled: true,
  }), /subsection 62\(2\)/);
  // Case 3: External arm's-length cost $1,000, contribution $100 -> $900.
  const c3 = await tool.execute({
    method: 'external-cost-price', valuationAmount: '1000', employeeContribution: '100', gstCreditEntitled: true,
  });
  assert.deepEqual([c3.provision, c3.taxableValue, c3.section62Status], ['s 50(a)', '900.00', 'not-applicable-external']);
  await assert.rejects(tool.execute({
    method: 'external-cost-price', valuationAmount: '1000', inHouseReductionAvailable: '100', gstCreditEntitled: true,
  }), /not external benefits/);
  // Case 4: Contributions exceed valuation -> $0 taxable value.
  const c4 = await tool.execute({
    method: 'external-expenditure', valuationAmount: '500', employeeContribution: '600', gstCreditEntitled: false,
  });
  assert.deepEqual([c4.taxableValue, c4.excessContribution, c4.minorBenefitStatus, c4.fbt], ['0.00', '100.00', 'nil-taxable-value', '0.00']);
  // Case 5: External $299.99 -> review-required, NOT auto-exempt.
  const c5 = await tool.execute({ method: 'external-cost-price', valuationAmount: '299.99', gstCreditEntitled: false });
  assert.deepEqual([c5.taxableValue, c5.minorBenefitStatus, c5.minorBenefitAutoExempt, c5.grossedUpTaxableValue, c5.fbt],
    ['299.99', 'review-required', false, '566.02', '266.03']);
  // Case 6: External $300.00 -> above-threshold.
  const c6 = await tool.execute({ method: 'external-cost-price', valuationAmount: '300', gstCreditEntitled: false });
  assert.deepEqual([c6.taxableValue, c6.minorBenefitStatus], ['300.00', 'above-threshold']);
  // Case 7: In-house under $300 -> excluded-in-house.
  const c7 = await tool.execute({ method: 'in-house-public-price', valuationAmount: '200', gstCreditEntitled: true });
  assert.deepEqual([c7.taxableValue, c7.minorBenefitStatus], ['150.00', 'excluded-in-house']);
  // Valid in-year period + s 62 balance.
  const p = await tool.execute({
    method: 'in-house-notional', periodType: 'period', periodStart: '2026-07-01', periodEnd: '2026-09-30',
    valuationAmount: '1000', inHouseReductionAvailable: '400', gstCreditEntitled: false,
  });
  assert.deepEqual([p.provision, p.periodDays, p.inHouseReduction, p.taxableValue, p.grossedUpTaxableValue, p.fbt],
    ['s 49(b)', 92, '400.00', '350.00', '660.38', '310.38']);
  // Case 11: Type 1 vs Type 2 exact gross-up & FBT.
  const gt1 = await tool.execute({ method: 'external-notional', valuationAmount: '1000', gstCreditEntitled: true });
  const gt2 = await tool.execute({ method: 'external-notional', valuationAmount: '1000', gstCreditEntitled: false });
  assert.deepEqual([gt1.grossUpType, gt1.grossUpRate, gt1.grossedUpTaxableValue, gt1.fbt,
    gt2.grossUpType, gt2.grossUpRate, gt2.grossedUpTaxableValue, gt2.fbt],
  [1, '2.0802', '2080.22', '977.70', 2, '1.8868', '1886.79', '886.79']);
  // Case 9: Period crossing 31 March -> explicit refusal.
  await assert.rejects(tool.execute({
    method: 'external-expenditure', periodType: 'period', periodStart: '2027-01-01', periodEnd: '2027-06-30',
    valuationAmount: '1000', gstCreditEntitled: true,
  }), /crosses 31 March \(section 46\)/);
  // Case 10: Specialist airline transport -> explicit refusal.
  await assert.rejects(tool.execute({
    method: 'specialist-airline-transport', valuationAmount: '1000', gstCreditEntitled: true,
  }), /airline transport \(paragraphs 48\(ab\) and 49\(ab\)\)/);
  // Period field mismatches & unknown extra input.
  await assert.rejects(tool.execute({
    method: 'external-cost-price', periodType: 'non-period', periodStart: '2026-07-01', valuationAmount: '1000', gstCreditEntitled: true,
  }), /apply only when periodType is "period"/);
  await assert.rejects(tool.execute({
    method: 'external-cost-price', periodType: 'period', periodStart: '2026-07-01', valuationAmount: '1000', gstCreditEntitled: true,
  }), /periodStart and periodEnd are required/);
  await assert.rejects(tool.execute({
    method: 'external-cost-price', valuationAmount: '1000', gstCreditEntitled: true, extra: 1,
  }), /extra is not an input of this tool/);
});

test('LAFHA tool limits fields to the selected rule and returns Type 2 FBT and standalone RFBA', async () => {
  const tool = tools['fbt-lafha'];
  const period = { method: 'maintains-home', allowance: '23640', accommodationComponent: '14000',
    accommodationExpenses: '14000', foodComponent: '9640', foodExpenses: '9640', adultDays: 280, childDays: 0 };
  const r = await tool.execute(period);
  assert.deepEqual([r.fbtYearEnding, r.provision, r.exemptAccommodation, r.statutoryFoodTotal,
    r.applicableStatutoryFoodTotal, r.exemptFood, r.totalReductions, r.taxableValue, r.grossUpType,
    r.grossUpRate, r.grossedUpTaxableValue, r.fbt, r.rfbaStatus, r.rfbaStandalone, r.currency, r.source],
  ['2027-03-31', 's 31', '14000.00', '1680.00', '1680.00', '7960.00', '21960.00', '1680.00', 2,
    '1.8868', '3169.81', '1489.81', 'at-or-below-threshold', '0.00', 'AUD',
    'https://duguid.com.au/tools/business-calculators/fbt-lafha/']);
  const fifo = await tool.execute({ ...period, ended: '2026', method: 'fly-in-fly-out', normalFoodAmount: '1680' });
  assert.deepEqual([fifo.provision, fifo.fbtYearEnding, fifo.fbt], ['s 31A', '2026-03-31', '0.00']);
  const full = await tool.execute({ method: 'other', allowance: '2000.01' });
  assert.deepEqual([full.provision, full.rfbaStandalone], ['s 31B', '3773.00']);
  await assert.rejects(tool.execute({ ...period, method: 'other' }), /does not apply/);
  await assert.rejects(tool.execute({ method: 'maintains-home', allowance: '100' }), /is required/);
  await assert.rejects(tool.execute({ ...period, allowance: '1' }), /cannot exceed/);
  await assert.rejects(tool.execute({ ...period, adultDays: 0 }), /eligible adult or child days/);
});

test('FBT housing tool covers all 5 methods, HTML factor parity, RFBA boundary, s 58ZC and refusals', async () => {
  const tool = tools['fbt-housing'];
  const formText = readFileSync('_includes/calculators/fbt-housing.html', 'utf8');
  const formMatch = formText.match(/data-fbt-rate="([^"]+)" data-year-ended="([^"]+)" data-year-days="([^"]+)"/);
  const t1 = formText.match(/name="type" value="1" data-gross-up="([^"]+)"/);
  const t2 = formText.match(/name="type" value="2" data-gross-up="([^"]+)"/);
  const htmlFactors = Object.fromEntries([...formText.matchAll(/<option value="([A-Z]+)" data-factor="([^"]+)"/g)].map(([, s, f]) => [s, f]));
  assert.ok(formMatch && t1 && t2);
  assert.deepEqual(calculate.FBT_HOUSING_YEAR, {
    fbtRate: formMatch[1], ended: formMatch[2], days: formMatch[3],
    type1GrossUp: t1[1], type2GrossUp: t2[1], rfbaThreshold: '2000', indexation: htmlFactors,
  });
  // Base year opening example (item 23F example 11, Type 2 default).
  const base = await tool.execute({ method: 'base-year', marketValue: '41600', tenancyDays: 365, employeeContribution: '5200' });
  assert.deepEqual([base.provision, base.exempt, base.statutoryAnnualValue, base.taxableValue, base.grossUpType,
    base.grossUpRate, base.grossedUpTaxableValue, base.fbt, base.rfbaStatus, base.rfbaStandalone, base.currency, base.source],
  ['s 26(1)(c), s 26(2)(a)', false, '41600.00', '36400.00', 2, '1.8868', '68679.25', '32279.25',
    'reportable', '68679.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/fbt-housing/']);
  // Indexed NSW 2026-27 (ATO guide 10.5).
  const idx = await tool.execute({
    method: 'indexed', priorStatutoryAnnualValue: '15745.62', state: 'NSW', baseYearEnded: 2025, tenancyDays: 91,
  });
  assert.deepEqual([idx.state, idx.indexationFactor, idx.statutoryAnnualValue, idx.taxableValue, idx.rfbaStandalone],
    ['NSW', '1.040', '16375.44', '4082.64', '7703.00']);
  // Accommodation business in-house (75%, Type 1) vs RFBA (Type 2 whole dollars).
  const hotel = await tool.execute({
    method: 'accommodation-business', marketValue: '10000.01', inHouse: true, gstCreditEntitled: true,
  });
  assert.deepEqual([hotel.provision, hotel.inHouseFactor, hotel.taxableValue, hotel.grossUpType, hotel.grossedUpTaxableValue, hotel.fbt, hotel.rfbaStandalone],
    ['s 26(1)(b)(iv)', '0.75', '7500.01', 1, '15601.64', '7332.77', '14150.00']);
  // Outside Australia excess contribution floors at nil.
  const out = await tool.execute({ method: 'outside-australia', marketValue: '30000', employeeContribution: '31000' });
  assert.deepEqual([out.provision, out.excessContribution, out.taxableValue, out.rfbaStatus],
    ['s 26(1)(a)', '1000.00', '0.00', 'nil-taxable-value']);
  // Remote area housing exemption (s 58ZC).
  const remote = await tool.execute({ method: 'remote-area-exempt' });
  assert.deepEqual([remote.provision, remote.exempt, remote.taxableValue, remote.grossUpType, remote.grossUpRate, remote.fbt, remote.rfbaStatus, remote.rfbaStandalone],
    ['s 58ZC', true, '0.00', null, null, '0.00', 'exempt-not-reportable', '0.00']);
  // RFBA boundary ($2,000.00 vs $2,000.01).
  const b2000 = await tool.execute({ method: 'base-year', marketValue: '2000', tenancyDays: 365 });
  const b200001 = await tool.execute({ method: 'base-year', marketValue: '2000.01', tenancyDays: 365 });
  assert.deepEqual([b2000.rfbaStatus, b2000.rfbaStandalone, b200001.rfbaStatus, b200001.rfbaStandalone],
    ['at-or-below-threshold', '0.00', 'reportable', '3773.00']);
  // Refusals: 0 days base-year, 10-year base year, mismatched fields, unknown extra field.
  await assert.rejects(tool.execute({ method: 'base-year', marketValue: '41600', tenancyDays: 0 }), /from 1 to 365 under the base year rule/);
  await assert.rejects(tool.execute({
    method: 'indexed', priorStatutoryAnnualValue: '15745.62', state: 'NSW', baseYearEnded: 2017, tenancyDays: 91,
  }), /paragraph 26\(3\)\(c\)/);
  await assert.rejects(tool.execute({ method: 'remote-area-exempt', marketValue: '1000' }), /marketValue does not apply when using "remote-area-exempt"/);
  await assert.rejects(tool.execute({ method: 'base-year', marketValue: '41600', tenancyDays: 365, state: 'NSW' }), /state does not apply when using "base-year"/);
  await assert.rejects(tool.execute({ method: 'outside-australia', marketValue: '30000', extra: 1 }), /extra is not an input of this tool/);
});

test('FBT expense payment tool covers external and in-house examples and refuses mismatched or unknown inputs', async () => {
  const tool = tools['fbt-expense-payment'];
  const ext = await tool.execute({
    method: 'external', expenditure: '500', paidOrReimbursed: '250', employeeContribution: '0',
    incomeUsePercent: '80', portionDeduction: '200',
  });
  assert.deepEqual([ext.grossValue, ext.grossDeduction, ext.notionalDeduction, ext.taxableValue, ext.currency, ext.source],
    ['250.00', '400.00', '200.00', '50.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/fbt-expense-payment/']);
  assert.doesNotThrow(() => JSON.stringify(ext));
  const ih = await tool.execute({
    method: 'in-house-acquired', expenditure: '1000', paidOrReimbursed: '250', price: '800', notionalValue: '1000',
  });
  assert.deepEqual([ih.grossValue, ih.recipientsPortion, ih.taxableValue], ['800.00', '750.00', '50.00']);
  assert.doesNotThrow(() => JSON.stringify(ih));
  await assert.rejects(tool.execute({
    method: 'in-house-acquired', expenditure: '1000', paidOrReimbursed: '250', price: '800', notionalValue: '1000', incomeUsePercent: '50',
  }), /incomeUsePercent does not apply/);
  await assert.rejects(tool.execute({
    method: 'external', expenditure: '500', paidOrReimbursed: '250', price: '500',
  }), /price does not apply/);
  await assert.rejects(tool.execute({
    method: 'external', expenditure: '500', paidOrReimbursed: '250', extra: 1,
  }), /extra is not an input of this tool/);
});

test('FBT loan tool returns worked example, matches form attributes and refuses invalid or unknown inputs', async () => {
  const tool = tools['fbt-loan'];
  const formText = readFileSync('_includes/calculators/fbt-loan.html', 'utf8');
  const match = formText.match(/data-year-days="([^"]+)" data-statutory-rate="([^"]+)"/);
  assert.ok(match);
  assert.deepEqual(FBT_LOAN_YEAR, { days: match[1], rate: match[2] });
  const r = await tool.execute({
    totalDailyBalances: '18250000', interestAccrued: '2000', incomeUsePercent: '60', deductionForAccruedInterest: '1200',
  });
  assert.deepEqual([r.notionalInterest, r.grossTaxableValue, r.grossDeduction, r.notionalDeduction, r.reductionApplied, r.taxableValue, r.currency, r.source],
    ['4135.00', '2135.00', '2481.00', '1281.00', '1281.00', '854.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/fbt-loan/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({
    totalDailyBalances: '18250000', interestAccrued: '1000', deductionForAccruedInterest: '1500',
  }), /cannot be more than that interest/);
  await assert.rejects(tool.execute({ totalDailyBalances: '18250000', extra: 1 }), /extra is not an input of this tool/);
});

test('FBT meal entertainment tool covers split and register methods, matches form attributes and refuses invalid inputs', async () => {
  const tool = tools['fbt-meal-entertainment'];
  const formText = readFileSync('_includes/calculators/fbt-meal-entertainment.html', 'utf8');
  const match = formText.match(/data-year-ended="([^"]+)"/);
  assert.ok(match);
  assert.deepEqual(FBT_MEAL_YEAR, { ended: match[1] });
  const split = await tool.execute({ method: 'split', expenses: '4000' });
  assert.deepEqual([split.taxableValue, split.currency, split.source],
    ['2000.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/fbt-meal-entertainment/']);
  assert.doesNotThrow(() => JSON.stringify(split));
  const reg = await tool.execute({
    method: 'register', expenses: '900', registerBenefits: '1000', registerTotal: '3000', registerFirstValidYear: 2027,
  });
  assert.deepEqual([reg.registerPercent, reg.taxableValue, reg.fiftyFiftySplitComparison], ['33.33', '300.00', '450.00']);
  assert.doesNotThrow(() => JSON.stringify(reg));
  await assert.rejects(tool.execute({
    method: 'register', expenses: '900', registerBenefits: '1000', registerTotal: '3000',
    registerFirstValidYear: 2025, earlierYearExpenses: ['1000', '1201'],
  }), /more than 20% higher/);
  await assert.rejects(tool.execute({
    method: 'split', expenses: '4000', registerTotal: '3000',
  }), /registerTotal does not apply/);
  await assert.rejects(tool.execute({ method: 'split', expenses: '4000', extra: 1 }), /extra is not an input of this tool/);
});

test('FBT property tool returns worked example and refuses mismatched or unknown inputs', async () => {
  const tool = tools['fbt-property'];
  const r = await tool.execute({ method: 'in-house-public-price', price: '900', employeeContribution: '500' });
  assert.deepEqual([r.grossValue, r.contributionApplied, r.valueAfterContribution, r.inHouseReduction, r.taxableValue, r.currency, r.source],
    ['675.00', '500.00', '175.00', '0.00', '175.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/fbt-property/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ method: 'in-house-public-price', price: '900', notionalValue: '900' }), /notionalValue does not apply/);
  await assert.rejects(tool.execute({ method: 'external-cost-price', price: '500', inHouseReductionAvailable: '100' }), /inHouseReductionAvailable does not apply/);
  await assert.rejects(tool.execute({ method: 'in-house-public-price', price: '900', extra: 1 }), /extra is not an input of this tool/);
});

test('land tax tool returns worked examples, matches form scales 1:1 and refuses mismatched or unknown inputs', async () => {
  const tool = tools['land-tax'];
  const formText = readFileSync('_includes/calculators/land-tax.html', 'utf8');
  const seen = [];
  for (const [, tag] of formText.matchAll(/<input type="radio" name="jurisdiction"([^>]+)>/g)) {
    const attrs = new Map(Array.from(tag.matchAll(/(value|data-[a-z-]+)="([^"]+)"/g), ([, k, v]) => [k, v]));
    const code = attrs.get('value');
    assert.ok(code);
    seen.push(code);
    const placeData = LAND_TAX_PLACES.get(code);
    assert.ok(placeData, code);
    assert.equal(placeData.name, attrs.get('data-name'), `${code} name`);
    assert.equal(placeData.scale, attrs.get('data-scale'), `${code} scale`);
    assert.equal(placeData.trustScale, attrs.get('data-trust-scale'), `${code} trustScale`);
    assert.equal(placeData.absenteeScale, attrs.get('data-absentee-scale'), `${code} absenteeScale`);
    assert.equal(placeData.surcharge, attrs.get('data-surcharge'), `${code} surcharge`);
    assert.equal(placeData.absenteeTrust, attrs.get('data-absentee-trust'), `${code} absenteeTrust`);
    assert.equal(placeData.payable, attrs.get('data-payable'), `${code} payable`);
    assert.equal(placeData.surchargeBase, attrs.get('data-surcharge-base'), `${code} surchargeBase`);
    assert.equal(placeData.mrit, attrs.get('data-mrit'), `${code} mrit`);
    assert.equal(placeData.fixed, attrs.get('data-fixed'), `${code} fixed`);
  }
  assert.deepEqual(seen, Array.from(LAND_TAX_PLACES.keys()));
  const nsw = await tool.execute({ place: 'AU-NSW', taxableLandValue: 1100000 });
  assert.deepEqual([nsw.landTax, nsw.total, nsw.currency, nsw.source],
    ['500.00', '500.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/land-tax/']);
  assert.doesNotThrow(() => JSON.stringify(nsw));
  const wa = await tool.execute({ place: 'AU-WA', taxableLandValue: 1500000, perthMetropolitanRegion: true });
  assert.deepEqual([wa.landTax, wa.metropolitanRegionImprovementTax, wa.total], ['6250.00', '1680.00', '7930.00']);
  const act = await tool.execute({ place: 'AU-ACT', taxableLandValue: 600000, foreignOrAbsentee: true });
  assert.deepEqual([act.landTax, act.foreignSurcharge, act.total], ['7418.00', '4500.00', '11918.00']);
  const saNil = await tool.execute({ place: 'AU-SA', taxableLandValue: 936100 });
  assert.deepEqual([saNil.landTax, saNil.total], ['0.00', '0.00']);
  const qldAbs = await tool.execute({ place: 'AU-QLD', taxableLandValue: 350000, foreignOrAbsentee: true });
  assert.equal(qldAbs.foreignSurcharge, '0.03');
  await assert.rejects(tool.execute({ place: 'AU-VIC', taxableLandValue: 1000000, rates: 'trust', foreignOrAbsentee: true }), /section 46IA/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', taxableLandValue: 1100000, foreignOrAbsentee: true }), /surchargeLandValue is required/);
  await assert.rejects(tool.execute({ place: 'AU-VIC', taxableLandValue: 1000000, foreignOrAbsentee: true, surchargeLandValue: 1000000 }), /surchargeLandValue applies only/);
  await assert.rejects(tool.execute({ place: 'AU-NT', taxableLandValue: 1000000 }), /place does not match/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', taxableLandValue: 1100000, extra: 1 }), /extra is not an input of this tool/);
});

// The rates are the same for 2026 and 2027. Each figure is worked from the revenue offices' tables read on 24 December 2026.
test('land tax covers 2026 and 2027 in New South Wales and Victoria, on the page and in WebMCP, with the same result at each bracket edge', async () => {
  const tool = tools['land-tax'];
  assert.match(tool.description, /\(2026 and 2027 land tax years in NSW and Victoria; 2026-27 financial year in Queensland, WA, SA, Tasmania and ACT;/);
  const formText = readFileSync('_includes/calculators/land-tax.html', 'utf8');
  for (const [place, rates, edges] of [
    ['AU-NSW', 'general', [[1075000, '0.00'], [1075001, '100.02'], [6571000, '88036.00'], [6571001, '88036.02']]],
    ['AU-NSW', 'trust', [[1, '0.02'], [6571000, '105136.00'], [6571001, '105136.02']]],
    ['AU-VIC', 'general', [[49999, '0.00'], [50000, '500.00'], [99999, '500.00'], [100000, '975.00'], [299999, '975.00'], [300000, '1350.00'],
      [599999, '2250.00'], [600000, '2250.00'], [999999, '4649.99'], [1000000, '4650.00'], [1799999, '11849.99'], [1800000, '11850.00'],
      [2999999, '31649.98'], [3000000, '31650.00']]],
    ['AU-VIC', 'trust', [[24999, '0.00'], [25000, '82.00'], [49999, '175.75'], [50000, '676.00'], [99999, '863.50'], [100000, '1338.00'],
      [249999, '1900.50'], [250000, '1901.00'], [599999, '4263.49'], [600000, '4263.00'], [999999, '8162.99'], [1000000, '8163.00'],
      [1799999, '18362.99'], [1800000, '18363.00'], [2999999, '31649.39'], [3000000, '31650.00']]],
  ]) {
    const radio = formText.split('\n').find((line) => line.includes(`name="jurisdiction" value="${place}"`));
    const attribute = (name) => radio.split(` data-${name}="`)[1].split('"')[0];
    assert.equal(attribute('period'), '2026 and 2027 land tax years', place);
    const data = { name: attribute('name'), scale: attribute('scale'), trustScale: attribute('trust-scale') };
    for (const [value, expected] of edges) {
      assert.equal(calculate.landTaxYear(String(value), data, { trust: rates === 'trust' }).tax.toFixed(2), expected, `page: ${place} ${rates} ${value}`);
      assert.equal((await tool.execute({ place, taxableLandValue: value, rates })).landTax, expected, `tool: ${place} ${rates} ${value}`);
    }
  }
  // The surcharges: 5% from the first dollar in New South Wales, and 4% of the whole value from $50,000 in Victoria.
  for (const [input, expected] of [
    [{ place: 'AU-NSW', taxableLandValue: 0, surchargeLandValue: 1 }, '0.05'],
    [{ place: 'AU-VIC', taxableLandValue: 49999 }, '0.00'], [{ place: 'AU-VIC', taxableLandValue: 50000 }, '2000.00'],
  ]) assert.equal((await tool.execute({ ...input, foreignOrAbsentee: true })).foreignSurcharge, expected, JSON.stringify(input));
  // A Victorian absentee trust is still refused, by the attribute on the page and in the tool.
  assert.match(formText, /value="AU-VIC"[^>]+data-absentee-trust="unsupported"/);
  await assert.rejects(tool.execute({ place: 'AU-VIC', taxableLandValue: 1000000, rates: 'trust', foreignOrAbsentee: true }), /section 46IA/);
});

test('termination payment tool returns Schedule 11 example 4, matches form attributes and refuses invalid or unknown inputs', async () => {
  const tool = tools['termination-payment'];
  const formText = readFileSync('_includes/calculators/termination-payment.html', 'utf8');
  const match = formText.match(
    /data-year-end="([^"]+)" data-etp-cap="([^"]+)" data-whole-of-income-cap="([^"]+)" data-base-amount="([^"]+)" data-service-amount="([^"]+)" data-rate-under="([^"]+)" data-rate-reached="([^"]+)" data-rate-above="([^"]+)"/,
  );
  assert.ok(match);
  assert.deepEqual(ETP_YEAR, {
    yearEnd: match[1], etpCap: match[2], wholeOfIncomeCap: match[3], baseAmount: match[4],
    serviceAmount: match[5], rateUnder: match[6], rateReached: match[7], rateAbove: match[8],
  });
  const alec = await tool.execute({
    genuineRedundancyPayment: '48000', completedYearsOfService: 5, otherCodeRTaxableComponent: '0',
    codeOTaxableComponent: '17678', otherTaxablePayments: '140000', dateOfBirth: '1996-08-01',
  });
  assert.deepEqual([alec.taxFreeLimit, alec.taxFreeRedundancyPart, alec.codeRTaxableComponent, alec.codeRWithholding,
    alec.wholeOfIncomeCapRemaining, alec.codeOCap, alec.codeOWithholding, alec.totalWithholding,
    alec.reachedPreservationAge, alec.rateWithinCapPercent, alec.currency, alec.source],
  ['47603.00', '47603.00', '397.00', '127.00', '40000.00', '40000.00', '5657.00', '5784.00',
    false, 32, 'AUD', 'https://duguid.com.au/tools/business-calculators/termination-payment/']);
  assert.doesNotThrow(() => JSON.stringify(alec));
  assert.equal(alec.taxFreeOnlyIfLeftBefore, null);
  // 67 within 2026-27 names the birthday; 67 by 30 June 2025 is refused.
  const redundancy = (dateOfBirth) => tool.execute({ genuineRedundancyPayment: '48000', dateOfBirth });
  assert.equal((await redundancy('1960-06-30')).taxFreeOnlyIfLeftBefore, '2027-06-30');
  assert.equal((await redundancy('1958-07-01')).taxFreeOnlyIfLeftBefore, '2025-07-01');
  await assert.rejects(redundancy('1958-06-30'), /already age pension age/);
  await assert.rejects(tool.execute({ dateOfBirth: '1996-02-30' }), /valid date of birth/);
  await assert.rejects(tool.execute({ dateOfBirth: '1996-08-01', extra: 1 }), /extra is not an input of this tool/);
});

test('transfer duty tool returns worked examples, matches duty-jurisdictions.html 1:1 and refuses invalid or unknown inputs', async () => {
  const tool = tools['transfer-duty'];
  const dutyText = readFileSync('_includes/duty-jurisdictions.html', 'utf8');
  const seen = [];
  for (const [, code, scaleText] of dutyText.matchAll(/name="jurisdiction" value="([^"]+)"[^>]*data-scale="([^"]+)"/g)) {
    seen.push(code);
    assert.deepEqual(DUTY_SCALES.get(code), scaleText.split(';').map((row) => row.split(',')), code);
  }
  assert.deepEqual(seen, Array.from(DUTY_SCALES.keys()));
  const nsw = await tool.execute({ place: 'AU-NSW', dutiableValue: 1350000, landUse: 'residential' });
  assert.deepEqual([nsw.generalDuty, nsw.firstHomeBuyerDuty, nsw.nswResidentialPremiumBracket, nsw.currency, nsw.source],
    ['55537.00', null, false, 'AUD', 'https://duguid.com.au/tools/business-calculators/transfer-duty/']);
  assert.doesNotThrow(() => JSON.stringify(nsw));
  const fhb = await tool.execute({ place: 'AU-NSW', dutiableValue: 850000, landUse: 'residential', buyer: 'established' });
  assert.deepEqual([fhb.firstHomeConcessionApplies, fhb.firstHomeBuyerDuty], [true, '9796.75']);
  const premium = await tool.execute({ place: 'AU-NSW', dutiableValue: 4000000, landUse: 'residential' });
  assert.deepEqual([premium.generalDuty, premium.nswResidentialPremiumBracket], ['203237.00', true]);
  const tas = await tool.execute({ place: 'AU-TAS', dutiableValue: 500000, landUse: 'residential', buyer: 'established' });
  assert.deepEqual([tas.firstHomeConcessionApplies, tas.firstHomeBuyerDuty], [false, '18247.50']);
  assert.deepEqual([nsw.landUse, nsw.note], ['residential', null]);
  assert.match(tool.description, /published scales assume residential land.*no duty in SA, and in the ACT no duty up to \$2,100,000 then 5%/);
  // The tool gives what the page's engine gives for each land use.
  for (const [place, scale] of DUTY_SCALES) {
    for (const landUse of ['residential', 'primary', 'other']) {
      const r = await tool.execute({ place, dutiableValue: 3000000, landUse });
      const page = calculate.landTransferDuty('3000000', scale, place, landUse, 'general');
      assert.deepEqual([r.landUse, r.generalDuty, r.note], [landUse, page.duty.toFixed(2), page.note ?? null], `${place} ${landUse}`);
    }
  }
  const act = await tool.execute({ place: 'AU-ACT', dutiableValue: 3000000, landUse: 'other' });
  assert.deepEqual([act.generalDuty, act.bracket], ['150000.00', { over: '2100000', to: null, base: '0', rate: '5', rule: 'whole-value' }]);
  const sa = await tool.execute({ place: 'AU-SA', dutiableValue: 1000000, landUse: 'other' });
  assert.deepEqual([sa.generalDuty, sa.nswResidentialPremiumBracket], ['0.00', false]);
  await assert.rejects(tool.execute({ place: 'AU-NSW', dutiableValue: 5000000, landUse: 'other' }), /ss 32A, 32B and 32C/);
  await assert.rejects(tool.execute({ place: 'AU-SA', dutiableValue: 500000, landUse: 'other', buyer: 'new' }), /First home buyer duty is for a home/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', dutiableValue: 0, landUse: 'residential' }), /dutiableValue must be a whole number/);
  // SA charges no duty on other land, so the use is never assumed.
  await assert.rejects(tool.execute({ place: 'AU-SA', dutiableValue: 1000000 }), /landUse is required/);
  await assert.rejects(tool.execute({ place: 'AU-NSW', dutiableValue: 1350000, extra: 1 }), /extra is not an input of this tool/);
});

test('R&D tax offset tool returns ATO worked examples, covers refundable and clawback tiers and refuses invalid inputs', async () => {
  const tool = tools['rd-tax-offset'];
  const nonRefund = await tool.execute({
    incomeYear: '2021-22', notionalDeductions: '3600000', aggregatedTurnover: '60000000',
    baseRateEntity: false, totalExpenses: '15000000', recoupmentClawback: '2300000', presentYearBaseRateEntity: false,
  });
  assert.deepEqual([nonRefund.refundable, nonRefund.taxOffset, nonRefund.clawbackAmount, nonRefund.adjustedOffset,
    nonRefund.deductionAmount, nonRefund.clawbackIncome, nonRefund.currency, nonRefund.source],
  [false, '1650000.00', '2300000.00', '580500.00', '690000.00', '1265000.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/rd-tax-offset/']);
  assert.doesNotThrow(() => JSON.stringify(nonRefund));
  const refund = await tool.execute({
    incomeYear: '2025-26', notionalDeductions: '100000', aggregatedTurnover: '19999999.99',
    baseRateEntity: true, totalExpenses: '1000000',
  });
  assert.deepEqual([refund.refundable, refund.corporateTaxRatePercent, refund.refundableOffset, refund.nonRefundableOffset],
    [true, 25, '43500.00', '0.00']);
  const belowThreshold = await tool.execute({
    incomeYear: '2024-25', notionalDeductions: '19999.99', rspCrcExpenditure: '5000', aggregatedTurnover: '10000000',
    baseRateEntity: true, totalExpenses: '100000',
  });
  assert.deepEqual([belowThreshold.offsetBase, belowThreshold.taxOffset], ['5000.00', '2175.00']);
  await assert.rejects(tool.execute({
    incomeYear: '2020-21', notionalDeductions: '100000', aggregatedTurnover: '10000000', totalExpenses: '100000',
  }), /incomeYear does not match/);
  await assert.rejects(tool.execute({
    incomeYear: '2024-25', notionalDeductions: '1000', rspCrcExpenditure: '1000.01', aggregatedTurnover: '10000000', totalExpenses: '100000',
  }), /cannot exceed them/);
  await assert.rejects(tool.execute({
    incomeYear: '2024-25', notionalDeductions: '100000', aggregatedTurnover: '10000000', totalExpenses: '100000', recoupmentClawback: '80000.01',
  }), /does not choose between them/);
  await assert.rejects(tool.execute({
    incomeYear: '2024-25', notionalDeductions: '100000', aggregatedTurnover: '10000000', totalExpenses: '100000', scopeConfirmed: false,
  }), /Establish all stated scope conditions/);
  await assert.rejects(tool.execute({
    incomeYear: '2024-25', notionalDeductions: '100000', aggregatedTurnover: '10000000', totalExpenses: '100000', extra: 1,
  }), /extra is not an input of this tool/);
});

test('GST adjustments tool runs all 6 worksheets and refuses mismatched, conditional or scope-barred inputs', async () => {
  const tool = tools['gst-adjustments'];
  const cp = await tool.execute({
    worksheet: 'creditable-purpose', year: '2021-22', gstExclusiveValue: '3000', relatesToBusinessFinance: false,
    fullInputTaxCredit: '300', intendedOrFormerApplicationPercent: '90', actualApplicationPercent: '60',
    applicationBasis: 'Logbook of business use', attributedPeriodEnd: '2021-03-31', taxPeriodMonths: 3,
  });
  assert.deepEqual([cp.outcome, cp.amount, cp.adjustmentPeriod.number, cp.currency, cp.source],
    ['increasing adjustment', '90.00', 1, 'AUD', 'https://duguid.com.au/tools/business-calculators/gst-adjustments/']);
  assert.doesNotThrow(() => JSON.stringify(cp));
  const aa = await tool.execute({
    worksheet: 'annual-apportionment', year: '2025-26', smallBusinessEntity: true, carriesOnBusiness: true,
    instalmentElection: false, annualTaxPeriodElection: false, electionMade: true, gstOnAcquisition: '50',
    creditablePurposePercent: '10',
  });
  assert.deepEqual([aa.outcome, aa.amount], ['increasing adjustment', '45.00']);
  const fat = await tool.execute({
    worksheet: 'financial-acquisitions', year: '2025-26', gstGroup: true, currentFinancialCredits: '3600',
    currentTotalCredits: '69000', futureFinancialCredits: '10200', futureTotalCredits: '99000',
  });
  assert.deepEqual([fat.exceedsThreshold, fat.amount, fat.failingConditions], [true, null, ['future_within_ten_percent']]);
  const gc = await tool.execute({
    worksheet: 'going-concern', year: '2025-26', forConsideration: true, recipientRegistration: 'registered',
    writtenAgreement: 'on_or_before_supply_day', allThingsNecessary: true, carriedOnUntilSupply: true,
  });
  assert.deepEqual([gc.gstFree, gc.outcome], [true, 'GST-free']);
  const shg = await tool.execute({
    worksheet: 'second-hand-goods', year: '2025-26', consideration: '5500', acquiredForSaleOrExchange: true,
    animalsOrPlants: false, supplyToYou: 'neither', imported: false, byWayOfHire: false, resupplyTaxable: true, resupplyGst: '300',
  });
  assert.deepEqual([shg.applies, shg.amount], [true, '300.00']);
  const bd = await tool.execute({
    worksheet: 'bad-debt', year: '2021-22', party: 'supplier', event: 'overdue_12_months', amount: '550',
    taxableOrCreditable: true, cashBasis: false, specialRule: 'none', attributed: true,
    overdueFrom: '2021-04-16', asAt: '2022-04-16',
  });
  assert.deepEqual([bd.applies, bd.direction, bd.amount], [true, 'decreasing', '50.00']);
  await assert.rejects(tool.execute({
    worksheet: 'creditable-purpose', year: '2021-22', gstExclusiveValue: '3000', relatesToBusinessFinance: false,
    fullInputTaxCredit: '300', intendedOrFormerApplicationPercent: '90', actualApplicationPercent: '60',
    applicationBasis: 'Logbook', attributedPeriodEnd: '2021-02-29', taxPeriodMonths: 3,
  }), /attributedPeriodEnd must be/);
  await assert.rejects(tool.execute({
    worksheet: 'creditable-purpose', year: '2021-22', gstExclusiveValue: '3000', relatesToBusinessFinance: false,
    fullInputTaxCredit: '300', intendedOrFormerApplicationPercent: '90', actualApplicationPercent: '60',
    applicationBasis: 'Logbook', attributedPeriodEnd: '2021-03-31', taxPeriodMonths: 3, car: true,
  }), /car does not apply when using "creditable-purpose"/);
  await assert.rejects(tool.execute({
    worksheet: 'going-concern', year: '2025-26', forConsideration: true, recipientRegistration: 'registered',
    writtenAgreement: 'on_or_before_supply_day', allThingsNecessary: true, carriedOnUntilSupply: true, farmLand: true,
  }), /Subdivision 38-O/);
  await assert.rejects(tool.execute({
    worksheet: 'second-hand-goods', year: '2025-26', consideration: '300', acquiredForSaleOrExchange: true,
    animalsOrPlants: false, supplyToYou: 'neither', imported: false, byWayOfHire: false, resupplyTaxable: true, resupplyGst: '10',
  }), /more than \$300/);
  await assert.rejects(tool.execute({
    worksheet: 'bad-debt', year: '2025-26', party: 'supplier', event: 'written_off', amount: '550',
    taxableOrCreditable: true, cashBasis: false, specialRule: 'none', attributed: true, reducedCreditAcquisition: false,
  }), /not an input for this party/);
  await assert.rejects(tool.execute({
    worksheet: 'going-concern', year: '2025-26', forConsideration: true, recipientRegistration: 'registered',
    writtenAgreement: 'on_or_before_supply_day', allThingsNecessary: true, carriedOnUntilSupply: true, extra: 1,
  }), /extra is not an input of this tool/);
});

test('deferred tax tool returns AASB 112 example, supports losses and negative profit and refuses barred items', async () => {
  const tool = tools['deferred-tax'];
  const r = await tool.execute({
    incomeYear: '2025-26',
    items: [
      { label: 'Plant', class: 'asset', carryingAmount: '70000', taxBase: '50000', openingCarryingAmount: '80000', openingTaxBase: '65000' },
      { label: 'Leave provision', class: 'liability', carryingAmount: '12000', taxBase: '0', openingCarryingAmount: '10000', openingTaxBase: '0' },
      { label: 'Prepayment', class: 'asset', carryingAmount: '3000', taxBase: '0', openingCarryingAmount: '2000', openingTaxBase: '0' },
    ],
    accountingProfit: '100000', nonDeductibleExpenses: '4000', taxableIncome: '100000',
  });
  assert.deepEqual([r.deferredTaxLiability, r.deferredTaxAsset, r.netDeferredTaxLiability, r.deferredTaxExpense,
    r.currentTax, r.incomeTaxExpense, r.effectiveTaxRate, r.warnings, r.currency, r.source],
  ['6900.00', '3600.00', '3300.00', '1200.00', '30000.00', '31200.00', '0.3120', [], 'AUD',
    'https://duguid.com.au/tools/business-calculators/deferred-tax/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const loss = await tool.execute({
    incomeYear: '2020-21', baseRateEntity: true, expectedRate: 'standard',
    items: [{ label: 'Asset', class: 'asset', carryingAmount: '1000', taxBase: '1000', openingCarryingAmount: '0', openingTaxBase: '0' }],
    accountingProfit: '-10000', taxableIncome: '0', unusedTaxLosses: '10000',
  });
  assert.deepEqual([loss.applicableRate, loss.deferredTaxAsset, loss.deferredTaxExpense], ['0.26', '3000.00', '-3000.00']);
  await assert.rejects(tool.execute({
    incomeYear: '2025-26', items: [], accountingProfit: '0', taxableIncome: '0',
  }), /Enter 1 to 500 items/);
  await assert.rejects(tool.execute({
    incomeYear: '2025-26',
    items: [{ label: 'Plant', class: 'asset', carryingAmount: '1000', taxBase: '0', openingCarryingAmount: '0', openingTaxBase: '0' }],
    accountingProfit: '1000', taxableIncome: '0', businessCombination: true,
  }), /business combination/);
  await assert.rejects(tool.execute({
    incomeYear: '2025-26',
    items: [{ label: 'Plant', class: 'asset', carryingAmount: '1000', taxBase: '0', openingCarryingAmount: '0', openingTaxBase: '0' }],
    accountingProfit: '1000', taxableIncome: '0', scopeConfirmed: false,
  }), /Establish all stated scope conditions/);
  await assert.rejects(tool.execute({
    incomeYear: '2025-26',
    items: [{ label: 'Plant', class: 'asset', carryingAmount: '1000', taxBase: '0', openingCarryingAmount: '0', openingTaxBase: '0' }],
    accountingProfit: '1000', taxableIncome: '0', extra: 1,
  }), /extra is not an input of this tool/);
});

test('pension minimum tool covers full years, pro-rating, 1 June nil and leap years and refuses invalid dates', async () => {
  const confirmed = individual['pension-minimum'];
  const tool = { execute: (input) => confirmed.execute({ scopeConfirmed: true, ...input }) };
  await assert.rejects(confirmed.execute({ incomeYear: '2026-27', accountBalance: '600000', age: 67 }), /scopeConfirmed is required/);
  const full = await tool.execute({ incomeYear: '2026-27', accountBalance: '600000', age: 67 });
  assert.deepEqual([full.percentageFactorPercent, full.daysCounted, full.daysInYear, full.clause, full.minimumBeforeRounding,
    full.minimumPayment, full.currency, full.source],
  [5, 365, 365, 'cl 1(1)', '30000.00', '30000.00', 'AUD', 'https://duguid.com.au/tools/individual-tax/pension-minimum/']);
  assert.equal(full.maximumPayment, null);
  const ttr = await tool.execute({ incomeYear: '2025-26', accountBalance: '400000', age: 62, startDate: '2026-01-01', transitionToRetirement: true });
  assert.deepEqual([ttr.minimumPayment, ttr.maximumPayment], ['7930.00', '40000.00']);
  assert.doesNotThrow(() => JSON.stringify(full));
  const thavi = await tool.execute({ incomeYear: '2024-25', accountBalance: '250000', age: 66, startDate: '2025-01-01' });
  assert.deepEqual([thavi.daysCounted, thavi.clause, thavi.minimumBeforeRounding, thavi.minimumPayment], [181, 'cl 3', '6198.63', '6200.00']);
  const june = await tool.execute({ incomeYear: '2025-26', accountBalance: '250000', age: 66, startDate: '2026-06-01' });
  assert.deepEqual([june.daysCounted, june.clause, june.minimumPayment], [30, 'cl 4', '0.00']);
  const leap = await tool.execute({ incomeYear: '2027-28', accountBalance: '300000', age: 80, startDate: '2027-07-01' });
  assert.deepEqual([leap.daysCounted, leap.daysInYear, leap.minimumPayment], [366, 366, '21000.00']);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', accountBalance: '600000', age: 67, startDate: '2026-06-30' }), /from 1 July 2026 to 30 June 2027/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', accountBalance: '600000', age: 67, startDate: '2027-02-29' }), /from 1 July 2026 to 30 June 2027/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', accountBalance: '600000', age: 151 }), /age must be a whole number from 0 to 150/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', accountBalance: '600000', age: 67, scopeConfirmed: false }), /Confirm the facts/);
  await assert.rejects(tool.execute({ incomeYear: '2026-27', accountBalance: '600000', age: 67, extra: 1 }), /extra is not an input of this tool/);
});

test('HELP indexation tool returns the page example, the 2025 reduction and the timing of a repayment, and refuses what the command refuses', async () => {
  const confirmed = individual['help-indexation'];
  const tool = { execute: (input) => confirmed.execute({ scopeConfirmed: true, ...input }) };
  await assert.rejects(confirmed.execute({ incomeYear: '2025-26', previousAccumulatedDebt: '30000' }), /scopeConfirmed is required/);
  const page = await tool.execute({ incomeYear: '2025-26', previousAccumulatedDebt: '30000' });
  assert.deepEqual([page.amounts.accumulated_debt, page.rates.indexation_factor, page.indexationDate, page.source],
    ['30840.00', '1.028', '2026-06-01', 'https://duguid.com.au/tools/individual-tax/help-indexation/']);
  const cut = await tool.execute({ incomeYear: '2024-25', previousAccumulatedDebt: '30000', proposedRepayment: '1000',
    currentDebts: [{ incurred: '2024-08-31', amount: '1000' }], voluntaryRepayments: [{ date: '2025-05-01', amount: '500' }] });
  assert.deepEqual([cut.amounts.reduction, cut.amounts.accumulated_debt, cut.rates.reduction_rate], ['5900.00', '25155.00', '0.20']);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', previousAccumulatedDebt: '1', voluntaryRepayments: [{ date: '2026-06-01', amount: '1' }] }),
    { code: 'help_indexation.date_outside_period' });
  await assert.rejects(tool.execute({ incomeYear: '2025-26', previousAccumulatedDebt: '1', scopeConfirmed: false }), { code: 'scope.not_confirmed' });
  await assert.rejects(tool.execute({ incomeYear: '2026-27', previousAccumulatedDebt: '1' }), /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', previousAccumulatedDebt: '1.001' }), /previousAccumulatedDebt does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', previousAccumulatedDebt: '1', locationPreferred: true }), /locationPreferred is not an input/);
});

test('a refusal says what to send and names the tool’s own inputs', async () => {
  await assert.rejects(tools['asic-fees'].execute({ fee: 'Annual review fee' }), /^Error: fee does not match its description: .* Use one of: [\w-]+(?:, [\w-]+){10}\.$/);
  const amount = / Send the number alone, as text, with no dollar sign, commas or units, for example "1500"\.$/;
  await assert.rejects(tool.execute({ amount: '$23,640' }), amount);
  await assert.rejects(tool.execute({ amount: 1100 }), amount);
  await assert.rejects(tools['company-tax'].execute({ turnover: '1', assessableIncome: '1', passiveIncome: '0', taxableIncome: '1', existedLastYear: false,
    dividend: '0', frankingPercent: '$5', marginalRate: '0' }), (error) => /frankingPercent does not match/.test(error.message) && !amount.test(error.message));
  await assert.rejects(tools['fixed-fee'].execute({ rate: '100', hours: '8h' }), amount);
  // The refusal keeps its code, and its names are inputs the tool takes.
  const penalties = tools['ato-penalties-interest'];
  await assert.rejects(penalties.execute({ question: 'failure_to_lodge', incomeYear: '2026-27', dueDate: '2026-07-15', givenOn: '2026-08-20' }),
    { code: 'input.missing_field', message: 'question failure_to_lodge: entitySize is required.' });
  await assert.rejects(penalties.execute({ question: 'overpayment_interest', incomeYear: '2025-26', payments: [{ date: '2025-02-30', amount: '1' }],
    refunded: '1', refundedOn: '2026-01-01', noticeIssued: '2025-12-01', relevantTax: true, decisionToWhichActApplies: true }), /payment 1: date must be a date/);
  await assert.rejects(tools['payroll-tax-monthly'].execute({ year: '2026-27', jurisdiction: 'vic', month: '2026-08', taxableWages: '100000',
    interstateWages: '0', estimatedTaxableWages: '1200000', estimatedInterstateWages: '0', groupMember: false, employedAllYear: true }), /^Error: regionalEmployer is required/);
  await assert.rejects(tools['rental-property'].execute({ incomeYear: '2025-26', ownershipShare: '1', acquiredDate: '2025-07-20', daysAvailable: 346,
    borrowingLoans: [{ borrowingExpenses: '500', firstBorrowed: '2025-02-30', incomeUse: '1' }] }), /firstBorrowed must be/);
  const loan = { borrowingExpenses: '500', firstBorrowed: '2025-08-01', incomeUse: '1' };
  const ess = { incomeYear: '2025-26', scopeConfirmed: true };
  const share = { acquired: '2025-09-01', consideration: '0', conditions: { employed: true, ordinarySharesOnly: true, notShareTradingCompany: true,
    minimumHoldingPeriod: true, tenPercentLimit: true, nonDiscriminatory: true, realRiskOfForfeiture: false, salarySacrifice: false } };
  const june = { year: '2026-27', month: '2027-06', taxableWages: '100000', interstateWages: '0', estimatedTaxableWages: '1200000',
    estimatedInterstateWages: '0', groupMember: false, employedAllYear: true };
  const home = { contractDate: '2026-08-01', home: 'built', facts: { person: true, citizen: true, first: true, residence: true } };
  /** Every input name of a schema, at any depth. @param {Record<string, any>} schema @returns {string[]} */
  const inputs = ({ properties = {}, items }) => [...Object.entries(properties).flatMap(([name, inner]) => [name, ...inputs(inner)]), ...(items ? inputs(items) : [])];
  for (const [refusing, input, message, names, taker = refusing] of /** @type {[any, Record<string, unknown>, string | RegExp, string[], any?][]} */ ([
    [individual['lodgment-required'], { incomeYear: '2025-26', residency: 'part_year', taxableIncome: '15000', dividendsAndFrankingCredits: '0', conditions: [] },
      'part_year needs monthsResident, a whole number from 1 to 12.', ['monthsResident']],
    [tools['first-home-owner-grant'], { ...home, place: 'AU-QLD', value: 300000, facts: { ...home.facts, contract: false } },
      /needs another fact stated: contractPrice, or facts\.contract true where that price is at least the grant\.$/, ['contractPrice', 'facts', 'contract']],
    [tools['first-home-owner-grant'], { ...home, place: 'AU-VIC', value: 900000, facts: { ...home.facts, contract: true } },
      /not the land and building total entered: give contractPrice\.$/, ['contractPrice']],
    [tools['first-home-owner-grant'], { ...home, place: 'AU-VIC', value: 900000 }, /not the land and building total entered: give contractPrice\.$/, ['contractPrice']],
    [tools['trust-loss-tests'], { incomeYear: '2025-26', lossYear: 2026, trustKind: 'fixed' },
      'lossYear 2026 must be earlier than incomeYear, which ends in 2026', ['lossYear', 'incomeYear']],
    [penalties, { question: 'gic', incomeYear: '2025-26', amount: '100', dueDate: '2025-08-01' }, 'question gic: toDate is required.', ['toDate']],
    ...[[tools['borrowing-expenses'], { year: '2025-26', loans: [{ ...loan, contractEnd: '2025-07-01' }] }],
      [tools['rental-property'], { incomeYear: '2025-26', ownershipShare: '1', acquiredDate: '2025-07-20', daysAvailable: 346,
        borrowingLoans: [{ ...loan, contractEnd: '2025-07-01' }] }]].map(([borrower, input]) => [borrower, input,
      'loan 1: contractEnd must be null or a YYYY-MM-DD date no earlier than firstBorrowed.', ['contractEnd', 'firstBorrowed']]),
    [tools['borrowing-expenses'], { year: '2025-26', loans: [{ ...loan, firstBorrowed: '2025-02-30' }] },
      'loan 1: firstBorrowed must be a YYYY-MM-DD date from 1900 to 2100.', ['firstBorrowed']],
    [individual['ess-discount'], { ...ess, interests: [{ ...share, kind: 'share' }] }, 'interest 1: marketValue is required', ['marketValue']],
    [individual['ess-discount'], { ...ess, interests: [{ ...share, kind: 'right', exercisePrice: '1', lastExerciseDay: '2030-01-01', valuation: 'market_value', marketValue: '5' }] },
      'interest 1: shareMarketValue is required', ['shareMarketValue']],
    ...['lowest', 'obsolescence'].map((method) => [tools['trading-stock'], { incomeYear: '2025-26', entity: 'other', openingValue: '40000',
      items: [{ cost: '100', method, ...(method === 'obsolescence' ? { obsolescenceValue: '50' } : {}) }] },
    new RegExp(`${method} needs cost, marketSellingValue and replacementValue\\.$`), ['cost', 'marketSellingValue', 'replacementValue']]),
    [tools['payroll-tax-monthly'], { ...june, jurisdiction: 'nsw' }, /Use calculate_payroll_tax_reconcile with periodicTax and otherRefunds\.$/,
      ['periodicTax', 'otherRefunds'], tools['payroll-tax-reconcile']],
    [tools['payroll-tax-monthly'], { ...june, jurisdiction: 'qld', previousInterstateWagePayer: false }, /Use calculate_payroll_tax_reconcile with periodicTax and periodicLevy\.$/,
      ['periodicTax', 'periodicLevy'], tools['payroll-tax-reconcile']],
  ])) {
    await assert.rejects(refusing.execute(input), { message }, String(message));
    for (const name of names) assert.ok(inputs(taker.inputSchema).includes(name), `${taker.name} takes ${name}`);
  }
  assert.equal(tools['payroll-tax-reconcile'].name, 'calculate_payroll_tax_reconcile');
  // An option keeps its spelling where an input has the same words.
  const { TOOL_KIT } = await import('../assets/webmcp-kit.mjs');
  const invented = TOOL_KIT.tool({ name: 'test_names', title: 'Test', description: 'Names',
    inputSchema: TOOL_KIT.record({ basis: TOOL_KIT.choice(['market_value'], 'Basis.'), marketValue: TOOL_KIT.text('amount', 'Value.'), kept_name: TOOL_KIT.flag('Kept.'),
      keptName: TOOL_KIT.flag('Other.'), otherName: TOOL_KIT.flag('Renamed.') }, []),
    run() { throw new Error('market_value, kept_name, unknown_name and other_name'); } });
  await assert.rejects(invented.execute({}), { message: 'market_value, kept_name, unknown_name and otherName' });
});

test('employee share scheme tool returns the page example, a deferred right and a forfeiture, and refuses what the command refuses', async () => {
  const confirmed = individual['ess-discount'];
  assert.match(confirmed.inputSchema.properties.incomeTest.properties.taxableIncome.description,
    /whole discount included before the \$1,000 reduction and without any assessable first home super saver released amount/);
  const { interests: list, incomeTest: test83A35 } = confirmed.inputSchema.properties;
  // The turnover is the company's and the income test amounts the person's, so neither is described as the parcel's.
  for (const { description } of [list.items.properties.startUp.properties.aggregatedTurnover, ...Object.values(test83A35.properties)]) {
    assert.doesNotMatch(description, /parcel/);
  }
  const tool = { execute: (input) => confirmed.execute({ scopeConfirmed: true, ...input }) };
  await assert.rejects(confirmed.execute({ incomeYear: '2025-26', interests: [] }), /scopeConfirmed is required/);
  const conditions = { employed: true, ordinarySharesOnly: true, notShareTradingCompany: true, minimumHoldingPeriod: true,
    tenPercentLimit: true, nonDiscriminatory: true, realRiskOfForfeiture: false, salarySacrifice: false };
  const incomeTest = { taxableIncome: '90000', reportableFringeBenefitsTotal: '0', reportableSuperContributions: '0', totalNetInvestmentLoss: '0' };
  const shares = { kind: 'share', acquired: '2025-09-01', consideration: '0', marketValue: '2500', conditions: { ...conditions, broadAvailability: true } };
  const page = await tool.execute({ incomeYear: '2025-26', interests: [shares], incomeTest });
  assert.deepEqual([page.amounts.reduction, page.amounts.assessable_discount, page.currency, page.source],
    ['1000.00', '1500.00', 'AUD', 'https://duguid.com.au/tools/individual-tax/ess-discount/']);
  const rights = { kind: 'right', acquired: '2021-09-01', consideration: '0', exercisePrice: '1000', shareMarketValue: '1200',
    lastExerciseDay: '2025-09-01', valuation: 'market_value', marketValue: '300',
    conditions: { ...conditions, realRiskOfForfeiture: true, deferralStated: false },
    startUp: { unlisted: true, incorporatedUnder10Years: true, aggregatedTurnover: '1000000', employerAustralianResident: false },
    deferral: { exercised: '2025-08-01', shareRestrictionsLifted: '2025-08-01', costBase: '1300', taxingPointValue: { date: '2025-08-01', marketValue: '2000' } } };
  const later = await tool.execute({ incomeYear: '2025-26', interests: [rights] });
  assert.deepEqual([later.interests[0].taxing_point_rule, later.interests[0].employment_ended, later.amounts.deferred_amounts],
    ['s 83A-120(7)', undefined, '700.00']);
  const lost = await tool.execute({ incomeYear: '2025-26', interests: [{ kind: 'share', acquired: '2023-09-01',
    forfeiture: { cause: 'ceased_employment', protectsAgainstFall: false, considerationReceived: false, amountIncluded: '400', yearIncluded: '2023-24' } }] });
  assert.deepEqual(lost.forfeitureExclusions, { '2023-24': '400.00' });
  // Facts that do not belong beside a forfeiture are refused, not dropped.
  await assert.rejects(tool.execute({ incomeYear: '2025-26', interests: [{ kind: 'share', acquired: '2023-09-01', conditions: shares.conditions,
    forfeiture: { cause: 'ceased_employment', protectsAgainstFall: false, considerationReceived: false, amountIncluded: '400', yearIncluded: '2023-24' } }] }),
  /conditions cannot be given with forfeiture/);
  // Acquired after 30 June 2022 with no day passed: no cessation fact, no value asked for, the 15-year point.
  const pending = await tool.execute({ incomeYear: '2025-26', interests: [{ ...shares, acquired: '2023-09-01',
    conditions: { ...shares.conditions, realRiskOfForfeiture: true }, deferral: { costBase: '0' } }] });
  assert.deepEqual([pending.interests[0].deferred_taxing_point, pending.interests[0].value_at_taxing_point, pending.amounts.assessable_discount],
    ['2038-08-31', null, '0.00']);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', interests: [{ kind: 'share', acquired: '2025-09-01', consideration: '0',
    marketValue: '2500' }] }), { code: 'input.missing_field', message: /conditions: employed is required/ });
  await assert.rejects(tool.execute({ incomeYear: '2025-26', interests: [shares], scopeConfirmed: false }), { code: 'scope.not_confirmed' });
  await assert.rejects(tool.execute({ incomeYear: '2025-26', interests: [shares] }), { code: 'input.missing_field' });
  await assert.rejects(tool.execute({ incomeYear: '2019-20', interests: [shares] }), /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', interests: [{ ...shares, marketValue: '1.001' }] }), /marketValue does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', interests: [shares], foreignEmployment: true }), /foreignEmployment is not an input/);
});

test('residency day count tool counts broken periods, leap years and the exception, and decides no residency', async () => {
  const tool = individual['residency-days'];
  const page = await tool.execute({ incomeYear: '2025-26', usualPlaceOfAbodeOutsideAustralia: false, intendsToTakeUpResidence: false,
    periods: [{ arrival: '2025-07-01', departure: '2025-09-30' }, { arrival: '2025-11-15', departure: '2026-03-31' }] });
  assert.deepEqual([page.daysInAustralia, page.daysInYear, page.daysNeeded, page.moreThanHalfReached, page.exceptionApplies, page.test183Met,
    page.residencyDecided, page.source], [229, 365, 183, true, false, true, false, 'https://duguid.com.au/tools/individual-tax/residency-days/']);
  assert.doesNotThrow(() => JSON.stringify(page));
  // TR 2023/1 example 5: Conchita, 9 months on holiday with her abode in Mexico.
  const conchita = await tool.execute({ incomeYear: '2025-26', usualPlaceOfAbodeOutsideAustralia: true, intendsToTakeUpResidence: false,
    periods: [{ arrival: '2025-08-01', departure: '2026-04-30' }] });
  assert.deepEqual([conchita.daysInAustralia, conchita.exceptionApplies, conchita.test183Met], [273, true, false]);
  // 2023-24 includes 29 February 2024: 184 days needed; overlaps and days outside the year count once or not at all.
  const leap = await tool.execute({ incomeYear: '2023-24', usualPlaceOfAbodeOutsideAustralia: false, intendsToTakeUpResidence: false,
    periods: [{ arrival: '2023-01-01', departure: '2023-12-31' }, { arrival: '2023-12-01', departure: '2023-12-31' }] });
  assert.deepEqual([leap.daysInYear, leap.daysNeeded, leap.daysInAustralia, leap.test183Met], [366, 184, 184, true]);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', usualPlaceOfAbodeOutsideAustralia: false, intendsToTakeUpResidence: false,
    periods: [{ arrival: '2026-01-02', departure: '2026-01-01' }] }), /ends before it starts/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', usualPlaceOfAbodeOutsideAustralia: false, intendsToTakeUpResidence: false,
    periods: [{ arrival: '2026-02-30', departure: '2026-03-01' }] }), /is not a date/);
  await assert.rejects(tool.execute({ incomeYear: '2027-28', usualPlaceOfAbodeOutsideAustralia: false, intendsToTakeUpResidence: false, periods: [] }),
    /incomeYear does not match/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', usualPlaceOfAbodeOutsideAustralia: false, intendsToTakeUpResidence: false, periods: [],
    scopeConfirmed: false }), /Establish all stated scope conditions/);
  await assert.rejects(tool.execute({ incomeYear: '2025-26', usualPlaceOfAbodeOutsideAustralia: false, intendsToTakeUpResidence: false, periods: [],
    resides: true }), /resides is not an input of this tool/);
});

test('transfer balance tool runs transfer, charge and release modes and refuses mismatched or invalid inputs', async () => {
  const tool = individual['transfer-balance'];
  assert.match(tool.description, /2027-03-31/);
  assert.match(tool.inputSchema.properties.toDate.description, /2027-03-31/);
  const march = await tool.execute({
    calculation: 'transfer', events: [{ date: '2027-03-31', kind: 'new_income_stream', amount: '2200000' }], toDate: '2027-03-31',
  });
  assert.equal(march.notionalEarnings, '32.68');
  const elisabeth = await tool.execute({
    calculation: 'transfer',
    events: [
      { date: '2017-08-02', kind: 'new_income_stream', amount: '1600000' },
      { date: '2019-09-07', kind: 'commutation', amount: '1630000' },
      { date: '2019-10-12', kind: 'new_income_stream', amount: '1640000' },
    ],
    toDate: '2019-12-31',
  });
  assert.deepEqual([elisabeth.incomeYear, elisabeth.transferBalance, elisabeth.transferBalanceCap, elisabeth.excessTransferBalance,
    elisabeth.notionalEarnings, elisabeth.excessTransferBalanceTax, elisabeth.inExcess, elisabeth.currency, elisabeth.source],
  ['2019-20', '1610176.42', '1600000.00', '10176.42', '178.65', '26.80', true, 'AUD', 'https://duguid.com.au/tools/individual-tax/transfer-balance/']);
  assert.doesNotThrow(() => JSON.stringify(elisabeth));
  const charge = await tool.execute({
    calculation: 'concessional_charge', incomeYear: '2020-21', additionalTax: '1000', taxDueDate: '2021-12-01',
  });
  assert.deepEqual([charge.days, charge.excessConcessionalContributionsCharge], [518, '44.17']);
  const release = await tool.execute({
    calculation: 'non_concessional_release', incomeYear: '2024-25', excess: '100000', determinationDate: '2025-09-15',
  });
  assert.deepEqual([release.associatedEarnings, release.totalReleaseAmount, release.associatedEarningsTaxOffset,
    release.atoPublishedTable5AnnualPercent],
  ['14663.00', '112463.55', '2199.45', '11.33']);
  await assert.rejects(tool.execute({
    calculation: 'transfer', events: [{ date: '2017-08-02', kind: 'new_income_stream', amount: '1600000' }], toDate: '2019-02-30',
  }), /valid calendar date/);
  await assert.rejects(tool.execute({
    calculation: 'transfer', events: [{ date: '2017-08-02', kind: 'reversionary_income_stream', amount: '1600000' }], toDate: '2019-12-31',
  }), /kind does not match/);
  await assert.rejects(tool.execute({
    calculation: 'concessional_charge', incomeYear: '2021-22', additionalTax: '1000', taxDueDate: '2022-12-01',
  }), /repealed TAA 1953/);
  await assert.rejects(tool.execute({
    calculation: 'transfer', events: [{ date: '2017-08-02', kind: 'new_income_stream', amount: '1600000' }], toDate: '2019-12-31',
    incomeYear: '2019-20',
  }), /incomeYear does not apply/);
  await assert.rejects(tool.execute({
    calculation: 'non_concessional_release', incomeYear: '2024-25', excess: '0', determinationDate: '2025-09-15',
  }), /above nil/);
  await assert.rejects(tool.execute({
    calculation: 'transfer', events: [{ date: '2017-08-02', kind: 'new_income_stream', amount: '1600000' }], toDate: '2019-12-31', extra: 1,
  }), /extra is not an input of this tool/);
});

test('S8 tools return their page examples and refuse what their pages refuse', async () => {
  const frcgw = tools['foreign-resident-withholding'];
  const sale = { acquisitionDate: '2026-03-15', asset: 'taxable_australian_real_property', marketValue: '1200000', costBaseFirstElement: '1200000',
    optionPayments: '0', salePrice: '1200000', exclusion: 'none', classVariationToNil: false,
    vendors: [{ interest: '50', document: 'none' }, { interest: '50', document: 'variation', rate: '0.05', maximumPrice: '1250000' }] };
  const r = await frcgw.execute(sale);
  assert.deepEqual([r.amountPayable, r.rate, r.incomeYear, r.source], ['120000.00', '0.15', '2025-26', 'https://duguid.com.au/tools/business-calculators/foreign-resident-withholding/']);
  for (const fact of ['optionPayments', 'salePrice', 'exclusion', 'classVariationToNil']) {
    const { [fact]: _omitted, ...without } = sale;
    await assert.rejects(frcgw.execute(without), new RegExp(`${fact} is required`));
  }
  assert.equal((await frcgw.execute({ ...sale, exclusion: 'approved_stock_exchange' })).amountPayable, '0.00');
  assert.equal((await frcgw.execute({ ...sale, acquisitionDate: '2024-06-01', marketValue: '700000' })).nilReason.startsWith('excluded transaction: market value under $750,000'), true);
  await assert.rejects(frcgw.execute({ ...sale, acquisitionDate: '2017-06-30' }), /Unsupported period/);
  await assert.rejects(frcgw.execute({ ...sale, extra: 1 }), /extra is not an input of this tool/);
  const partnership = tools['partnership-net-income'];
  const p = await partnership.execute({ incomeYear: '2025-26', assessableIncome: '250000', deductions: '130000', excludedDeductions: '10000',
    partners: [{ name: 'Alex', residency: 'resident', interestPercentage: '50' }, { name: 'Sam', residency: 'resident', interestPercentage: '30' },
      { name: 'Jo', residency: 'resident', interestPercentage: '20' }] });
  assert.deepEqual([p.netIncome, p.partners.map((x) => x.assessable_income)], ['130000.00', ['65000.00', '39000.00', '26000.00']]);
  await assert.rejects(partnership.execute({ incomeYear: '2025-26', assessableIncome: '1', deductions: '0', partners: [{ name: 'A', residency: 'non_resident', interestPercentage: '100' }] }),
    /non-resident partner/);
  await assert.rejects(partnership.execute({ incomeYear: '2025-26', assessableIncome: '1', deductions: '0', outOfScope: 'foreign_hybrid',
    partners: [{ name: 'A', residency: 'resident', interestPercentage: '100' }] }), /foreign hybrid limited partnership/);
  const trust = tools['trust-loss-tests'];
  const t = await trust.execute({ incomeYear: '2025-26', lossYear: 2023, trustKind: 'non_fixed', incomeDistributedInIncomeYearOr2MonthsAfter: 'yes',
    incomeDistributedIn6EarlierYears: 'yes', previouslyFailedPatternTest: 'no', individualsHadOver50PercentStake: 'no', groupBeganToControl: 'no',
    incomeInjectionScheme: 'no', capitalDistributedInIncomeYearOr2MonthsAfter: 'no',
    testYearDistributions: { income: [[{ individual: 'Ann', percent: '60' }], [{ individual: 'Ann', percent: '55' }]], capital: [[{ individual: 'Ann', percent: '51' }]] } });
  assert.deepEqual([t.deductible, t.patternOfDistributionsWorking.income.total], [true, '55']);
  await assert.rejects(trust.execute({ incomeYear: '2025-26', lossYear: 2023, trustKind: 'non_fixed',
    testYearDistributions: { income: [[{ individual: 'A', percent: '30' }, { individual: 'A', percent: '40' }]] } }), /A appears more than once in one distribution/);
  await assert.rejects(trust.execute({ incomeYear: '2025-26', lossYear: 2026, trustKind: 'fixed' }), /must be earlier than incomeYear, which ends in 2026/);
});

test('motor vehicle duty, insurance duty and Victorian property taxes tools return their pages’ examples and refuse bad input', async () => {
  const car = await tools['motor-vehicle-duty'].execute({ jurisdiction: 'nsw', dutiableValue: '50000', dutyDate: '2026-09-01' });
  assert.deepEqual([car.duty, car.rates.base, car.source], ['1600.00', '1350', 'https://duguid.com.au/tools/business-calculators/motor-vehicle-duty/']);
  await assert.rejects(tools['motor-vehicle-duty'].execute({ jurisdiction: 'qld', dutiableValue: '50000', dutyDate: '2026-09-01' }), /engine is required/);
  assert.match(tools['motor-vehicle-duty'].inputSchema.properties.electric.description, /battery electric vehicle or a plug-in hybrid.*hydrogen fuel cell.*cannot be charged/);
  const cover = await tools['insurance-duty'].execute({ jurisdiction: 'vic', class: 'general', premium: '1000', effectedDate: '2026-09-01' });
  assert.deepEqual([cover.duty, cover.rates.exact_duty], ['100.00', '100']);
  await assert.rejects(tools['insurance-duty'].execute({ jurisdiction: 'vic', class: 'ctp', premium: '1000', effectedDate: '2026-09-01' }), /class in vic/);
  const land = await tools['vic-property-taxes'].execute({ tax: 'windfall_gains', taxYear: '2026', parcels: [{ civBefore: '1000000', civAfter: '1400000' }] });
  assert.deepEqual([land.total, land.amounts.taxable_value_uplift], ['187500.00', '400000.00']);
  const next = await tools['vic-property-taxes'].execute({ tax: 'windfall_gains', taxYear: '2027', parcels: [{ civBefore: '1000000', civAfter: '1400000' }] });
  assert.deepEqual([next.taxYear, next.total], ['2027', '187500.00']);
  await assert.rejects(tools['vic-property-taxes'].execute({ tax: 'windfall_gains', taxYear: '2026', entryDate: '2025-01-01' }), /entryDate is an input only/);
});

test('casual and overtime pay tool returns the page example, Payday Super and quarterly rules, leave loading and refusals', async () => {
  const tool = tools['casual-overtime'];
  const r = await tool.execute({ payday: '2026-07-10', baseRate: '30.00', casualLoadingPercent: '25', ordinaryHours: '30',
    lines: [{ hours: '5', percentOfBaseRate: '150', overtime: false }, { hours: '3', percentOfBaseRate: '175', overtime: true }] });
  assert.deepEqual([r.rules, r.grossPay, r.ordinaryTimeEarnings, r.notOrdinaryTimeEarnings, r.superGuarantee, r.awardApplied, r.currency, r.source],
    ['payday', '1507.50', '1350.00', '157.50', '162.00', false, 'AUD', 'https://duguid.com.au/tools/business-calculators/casual-overtime/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const leave = await tool.execute({ payday: '2026-03-12', baseRate: '40', ordinaryHours: '38', annualLeaveHours: '38',
    leaveLoadingPercent: '17.5', leaveLoadingForLostOvertime: true });
  assert.deepEqual([leave.rules, leave.leaveLoading, leave.grossPay, leave.ordinaryTimeEarnings, leave.superGuarantee],
    ['quarterly', '266.00', '3306.00', '3040.00', '364.80']);
  await assert.rejects(tool.execute({ payday: '2025-06-30', baseRate: '30', ordinaryHours: '1' }), /1 July 2025 to 30 June 2027/);
  await assert.rejects(tool.execute({ payday: '2026-07-01', baseRate: '2708.31', ordinaryHours: '100' }), /annual maximum contribution base of \$270,830/);
  assert.equal((await tool.execute({ payday: '2026-07-01', baseRate: '2708.30', ordinaryHours: '100' })).superGuarantee, '32499.60');
  await assert.rejects(tool.execute({ payday: '2026-07-10', baseRate: '30', ordinaryHours: '1', casualLoadingPercent: '25', annualLeaveHours: '1' }), /not both/);
  await assert.rejects(tool.execute({ payday: '2026-07-10', baseRate: '30', ordinaryHours: '1', extra: 1 }), /extra is not an input of this tool/);
  await assert.rejects(tool.execute({ payday: '2026-07-10', baseRate: '30', ordinaryHours: '1', lines: [{ hours: '1', percentOfBaseRate: '150' }] }), /overtime is required/);
});

test('contractor against employee tool works the page default, section 12(3) and its refusals', async () => {
  const tool = tools['contractor-employee'];
  const base = { incomeYear: '2026-27', hoursPerWeek: '38', salary: '100000', payrollTaxPercent: '5.45', workersCompensationPercent: '1.5',
    contractorHourlyRate: '70', contractorExpenses: '2000' };
  const r = await tool.execute(base);
  assert.deepEqual([r.hoursWorked, r.section12_3Applies, r.employee.cost, r.employee.takeHome, r.contractor.superGuarantee, r.contractor.cost,
    r.contractor.takeHome, r.costDifference, r.currency, r.source],
  [1824, true, '119604.00', '77800.00', '15321.60', '143001.60', '94942.40', '-23397.60', 'AUD', 'https://duguid.com.au/tools/business-calculators/contractor-employee/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const delegated = await tool.execute({ ...base, rightToDelegate: true });
  assert.deepEqual([delegated.section12_3Applies, delegated.section12_3Elements.personal, delegated.contractor.superGuarantee], [false, false, '0.00']);
  await assert.rejects(tool.execute({ ...base, incomeYear: '2020-21' }), /incomeYear/);
  await assert.rejects(tool.execute({ ...base, annualLeaveWeeks: '50', otherLeaveWeeks: '2' }), /fewer than 52 weeks/);
  await assert.rejects(tool.execute({ ...base, awardRate: '30' }), /awardRate is not an input of this tool/);
});

test('the ESIC and vacancy fee tools return their page examples and refuse what their pages refuse', async () => {
  const esic = tools.esic;
  const base = { incomeYear: '2025-26', investor: 'individual', amountPaid: '100000', disclosureExemption: true, incorporatedYear: '2024-25',
    totalExpensesPreviousYear: '300000', assessableIncomePreviousYear: '20000', innovationItems: [1, 6], affiliateOfCompany: false, essInterests: false,
    moreThan30Percent: false, abrRegisteredYear: 'none', expensesThreePriorYears: '0', listed: false, foreignCompany: false, principlesTest: false };
  for (const fact of ['affiliateOfCompany', 'essInterests', 'moreThan30Percent', 'abrRegisteredYear', 'expensesThreePriorYears', 'listed', 'foreignCompany', 'principlesTest']) {
    const { [fact]: _omitted, ...rest } = base;
    await assert.rejects(esic.execute(rest), new RegExp(`^Error: ${fact} is required\\.$`), fact);
  }
  const r = await esic.execute(base);
  assert.deepEqual([r.taxOffset, r.innovationPoints, r.entitled, r.modifiedCgtTreatment, r.source],
    ['20000.00', 125, true, true, 'https://duguid.com.au/tools/business-calculators/esic/']);
  const limited = await esic.execute({ ...base, disclosureExemption: false, otherCompaniesPaid: '0', otherCompaniesExempt: false, amountReceivable: '0' });
  assert.deepEqual([limited.taxOffset, limited.tests.at(-1).met], ['0.00', false]);
  await assert.rejects(esic.execute({ ...base, innovationItems: [9] }), /innovationItems/);
  await assert.rejects(esic.execute({ ...base, extra: 1 }), /extra is not an input of this tool/);
  const { innovationItems: _items, ...noItems } = base;
  assert.equal((await esic.execute(noItems)).innovationPoints, 0);
  const fee = tools['residential-vacancy-fee'];
  const rvf = { incomeYear: '2025-26', vacancyYearStart: '2025-08-01', heldFullVacancyYear: true, residentiallyOccupiedDays: 100,
    returnLodgedOnTime: true, acquisitionBasis: 'notifiable_action', ownership: 'sole', consideration: '1500000', dwellingKind: 'new_or_near_new',
    applicationDate: '2025-05-01' };
  const v = await fee.execute(rvf);
  assert.deepEqual([v.vacancyFeePayable, v.liabilityStatus, v.returnDueDate, v.rates.vacancy_fee_multiplier, v.source],
    ['59000.00', 'liable_vacant', '2026-08-30', '2', 'https://duguid.com.au/tools/business-calculators/residential-vacancy-fee/']);
  const exempt = await fee.execute({ ...rvf, exemption: 'substantial_repairs_or_renovations', ownership: 'tenants_in_common', ownershipShare: '0.5' });
  assert.deepEqual([exempt.vacancyFeePayable, exempt.applicationFeeBase, exempt.liable], ['0.00', '14750.00', false]);
  await assert.rejects(fee.execute({ ...rvf, applicationFeePayable: '13200' }), /not both/);
  await assert.rejects(fee.execute({ ...rvf, residentiallyOccupiedDays: 400 }), /residentiallyOccupiedDays/);
});

// The tax invoice page's example (GSTR 2013/1 example 2), a mixed invoice by the taxable supply rule, an RCTI and refusals.
test('tax invoice tool returns the page example, a mixed invoice and an RCTI, and refuses what the page refuses', async () => {
  const tool = tools['tax-invoice'];
  const base = { supplierName: 'Example Stationery Pty Ltd', supplierAbn: '51 824 753 556', recipientName: 'Jim', issued: '2026-11-26',
    lines: [{ description: 'Pens', quantity: '20', unitPrice: '1.10', treatment: 'taxable' },
      { description: 'Boxes of staples', quantity: '10', unitPrice: '1.10', treatment: 'taxable' },
      { description: 'Staplers', quantity: '4', unitPrice: '38.50', treatment: 'taxable' }] };
  const r = await tool.execute(base);
  assert.deepEqual([r.heading, r.totalPrice, r.gst, r.statements, r.checks.length, r.currency, r.source],
    ['Tax invoice', '187.00', '17.00', ['Each supply is taxable. Total price includes GST.'], 7, 'AUD',
      'https://duguid.com.au/tools/business-calculators/tax-invoice/']);
  assert.doesNotThrow(() => JSON.stringify(r));
  const mixed = await tool.execute({ ...base, rounding: 'supply', pricesIncludeGst: false,
    lines: [{ description: 'Consulting', quantity: '1', unitPrice: '100.05', treatment: 'taxable' },
      { description: 'Postage', quantity: '1', unitPrice: '0.05', treatment: 'taxable' },
      { description: 'Bread', quantity: '1', unitPrice: '4.00', treatment: 'gst-free' }] });
  assert.deepEqual([mixed.gst, mixed.totalPrice, mixed.lines.map((l) => [l.gst, l.markedTaxable])],
    ['10.02', '114.12', [['10.01', true], ['0.01', true], ['0.00', false]]]);
  const rcti = await tool.execute({ ...base, issuedBy: 'recipient', recipientName: 'Example Processor Pty Ltd', recipientAbn: '53 004 085 616',
    rctiConditionsMet: true });
  assert.equal(rcti.heading, 'Recipient created tax invoice');
  assert.ok(rcti.statements.includes('The GST shown is payable by the supplier.'));
  const unregistered = await tool.execute({ ...base, issuedBy: 'unregistered', pricesIncludeGst: false });
  assert.deepEqual([unregistered.heading, unregistered.totalPrice, unregistered.gst, unregistered.statements, unregistered.checks, unregistered.lines[0].treatment],
    ['Invoice', '187.00', '0.00', ['No GST has been charged.'], [], null]);
  await assert.rejects(tool.execute({ ...base, issuedBy: 'recipient', recipientAbn: '53 004 085 616' }), /Determination 2023 allows this RCTI/);
  await assert.rejects(tool.execute({ ...base, supplierAbn: '51 824 753 557' }), /passes the check digit test/);
  const { recipientName: _jim, ...noRecipient } = base;
  await assert.rejects(tool.execute({ ...noRecipient, lines: [{ ...base.lines[2], quantity: '26' }] }), /\$1,000 or more/);
  await assert.rejects(tool.execute({ ...base, lines: [{ ...base.lines[0], unitPrice: 1.1 }] }), /unitPrice does not match its description/);
  await assert.rejects(tool.execute({ ...base, lines: [{ ...base.lines[0], treatment: 'exempt' }] }), /treatment does not match its description/);
  await assert.rejects(tool.execute({ ...base, extra: 1 }), /extra is not an input of this tool/);
  await assert.rejects(tool.execute({ ...base, lines: [base.lines[0], { ...base.lines[1], quantity: '0' }] }),
    { message: 'Enter the quantity on line 2 as an amount between 0.001 and 100000.' });
});

test('trust streaming tool returns the ATO Lang Trust example and the trustee’s s 99A tax, and refuses invalid inputs', async () => {
  const tool = tools['trust-streaming'];
  const lang = await tool.execute({
    otherTrustIncome: '80000', otherNetIncome: '80000', frankedDistributions: '70000', frankingCredits: '30000',
    beneficiaries: [{ name: 'Lucy', kind: 'individual', presentEntitlement: '75000' },
      { name: 'Hannah', kind: 'individual', presentEntitlement: '75000', frankedEntitled: '50000' }],
  });
  assert.deepEqual(lang.beneficiaries.map((b) => [b.frankedShare, b.frankingCredit, b.division6]),
    [[15000, 6428.57, 60000], [55000, 23571.43, 20000]]);
  assert.deepEqual([lang.netIncome, lang.trustee.assessable, lang.currency, lang.source],
    [180000, 0, 'AUD', 'https://duguid.com.au/tools/business-calculators/trust-streaming/']);
  assert.doesNotThrow(() => JSON.stringify(lang));
  const trustee = await tool.execute({ otherTrustIncome: '10000', otherNetIncome: '10000', capitalGain: '200', capitalGainRemaining: '100',
    capitalGainConcessions: 'discount', capitalGainTrustIncome: '200', beneficiaries: [] });
  assert.deepEqual([trustee.trustee.provision, trustee.trustee.assessable, trustee.trustee.tax], ['s 99A(4)', 10200, 4590]);
  await assert.rejects(tool.execute({ otherTrustIncome: '1', otherNetIncome: '1', beneficiaries: [], extra: 1 }), /extra is not an input of this tool/);
  await assert.rejects(tool.execute({ otherTrustIncome: '1', otherNetIncome: '1', beneficiaries: [{ kind: 'partnership', presentEntitlement: '1' }] }),
    /kind does not match/);
  await assert.rejects(tool.execute({ otherTrustIncome: '100', otherNetIncome: '100', beneficiaries: [{ kind: 'individual', presentEntitlement: '101' }] }),
    /cannot exceed the trust/);
});

test('SMSF tax, trading stock, prepaid expenses and alcohol excise tools return their pages’ examples and refuse bad input', async () => {
  const smsf = await tools['smsf-tax'].execute({ incomeYear: '2025-26', assessableContributions: '60000', unsegregatedIncome: '120000',
    exemptProportion: '0.25', deductions: '8000', refundableOffsets: '3000', paygInstalments: '2000' });
  assert.deepEqual([smsf.taxableIncome, smsf.taxPayable, smsf.amountDueOrRefundable, smsf.returnLabels.amount_due_or_refundable, smsf.source],
    ['142000.00', '18300.00', '16559.00', 'S', 'https://duguid.com.au/tools/business-calculators/smsf-tax/']);
  await assert.rejects(tools['smsf-tax'].execute({ incomeYear: '2025-26', deductions: '8000.50' }), /whole dollars/);
  const stock = await tools['trading-stock'].execute({ incomeYear: '2025-26', entity: 'small_business_entity', openingValue: '40000',
    items: [{ cost: '25000', marketSellingValue: '28000', replacementValue: '26000', method: 'cost' },
      { cost: '12000', marketSellingValue: '9000', replacementValue: '11500', method: 'lowest' }] });
  assert.deepEqual([stock.closingValue, stock.deduction, stock.simplifiedAvailable, stock.items[1].method],
    ['34000.00', '6000.00', false, 'market_selling_value']);
  await assert.rejects(tools['trading-stock'].execute({ incomeYear: '2025-26', entity: 'small_business_entity', openingValue: '40000',
    items: [{ cost: '1', method: 'fifo' }] }), /method/);
  const prepaid = await tools.prepayments.execute({ incomeYear: '2025-26', taxpayer: 'other', businessExpenditure: true, expenditure: '24000',
    incurred: '2026-03-01', serviceStart: '2026-03-01', serviceEnd: '2027-02-28' });
  assert.deepEqual([prepaid.treatment, prepaid.deductionThisYear, prepaid.deductionLaterYears, prepaid.eligibleServicePeriod.days],
    ['apportioned_82kzmd', '8021.92', '15978.08', 365]);
  const excise = await tools['alcohol-excise'].execute({ financialYear: '2026-27', lines: [
    { date: '2026-09-01', product: 'beer', volumeLitres: '5000', strengthPercent: '4.8', containerLitres: '50' },
    { date: '2026-10-15', product: 'spirit', volumeLitres: '400', strengthPercent: '40', remission: true }] });
  assert.deepEqual([excise.exciseDuty, excise.netDuty, excise.amounts.remission, excise.returnLines.map((line) => line.subitem)],
    ['25542.67', '7918.67', '17624.00', ['1.11', '3.10']]);
  await assert.rejects(tools['alcohol-excise'].execute({ financialYear: '2026-27', lines: [{ date: '2026-09-01', product: 'wine',
    volumeLitres: '1', strengthPercent: '12' }] }), /product/);
});

test('the S5 tools pass each optional input to their commands', async () => {
  // s 70-45(1): each item at its elected method, an item's missing values left to the command; s 70-35(3): a decrease is deductible.
  const stock = await tools['trading-stock'].execute({ incomeYear: '2025-26', entity: 'small_business_entity', openingValue: '40000', items: [
    { cost: '100', method: 'cost' }, { marketSellingValue: '50', replacementValue: '60', method: 'replacement_value' },
    { cost: '30', marketSellingValue: '20', replacementValue: '25', method: 'obsolescence', obsolescenceValue: '5' }] });
  assert.deepEqual([stock.items.map((item) => item.value), stock.stocktakeValue, stock.deduction], [['100.00', '60.00', '5.00'], '165.00', '39835.00']);
  // s 82KZM(1)(ba): an individual's non-business expenditure for no more than 12 months is deductible when incurred.
  const prepaid = await tools.prepayments.execute({ incomeYear: '2025-26', taxpayer: 'other', individual: true, businessExpenditure: false,
    chose82kzmd: false, expenditure: '24000', incurred: '2026-03-01', serviceStart: '2026-03-01', serviceEnd: '2027-02-28' });
  assert.deepEqual([prepaid.treatment, prepaid.deductionThisYear], ['twelve_month_rule', '24000.00']);
  // Business expenditure left out is false, as the command takes it: a small business entity's 12-month prepayment is still deductible.
  const smallBusiness = await tools.prepayments.execute({ incomeYear: '2025-26', taxpayer: 'small_business_entity', expenditure: '12000',
    incurred: '2026-04-01', serviceStart: '2026-04-01', serviceEnd: '2027-03-31' });
  assert.deepEqual([smallBusiness.treatment, smallBusiness.deductionThisYear], ['twelve_month_rule', '12000.00']);
  // A manufacturer from 1 August 2026 has 334 days' share of the $400,000 cap; duty already paid is refunded on application.
  const excise = await tools['alcohol-excise'].execute({ financialYear: '2026-27', manufacturerFrom: '2026-08-01', dutyPaid: true,
    remissionUsedThisYear: '0', lines: [{ date: '2026-10-15', product: 'spirit', volumeLitres: '400', strengthPercent: '40', remission: true }] });
  assert.deepEqual([excise.rates.remission_cap, excise.amounts.refund, excise.netDuty], ['366027.39', '17624.00', '0.00']);
  await assert.rejects(tools['alcohol-excise'].execute({ financialYear: '2026-27', lines: [{ date: '2026-09-01', product: 'beer',
    volumeLitres: '5000', strengthPercent: '4.8', containerLitres: '50', colour: 'amber' }] }), /colour is not an input/);
  // s 302-60: a death benefit lump sum to a dependant is tax free, so no age is worked out.
  const dependant = await tools['super-benefit-tax'].execute({ calculation: 'withholding', incomeYear: '2026-27', paymentDate: '2026-10-01',
    recipient: 'death_benefits_dependant', benefit: '300000', interestValue: '300000', interestTaxFreeComponent: '30000', untaxedElement: '0',
    tfnProvided: true, foreignResident: false });
  assert.deepEqual([dependant.withholding, 'age' in dependant], ['0.00', false]);
});

test('the non-resident withholding tool returns its page example and refuses what its page refuses', async () => {
  const nrw = tools['non-resident-withholding'];
  const r = await nrw.execute({ incomeYear: '2025-26', paymentType: 'dividend', payment: '10000', frankedAmount: '5000', treatyRate: '0.15' });
  assert.deepEqual([r.withholding, r.netPayment, r.rates.applied_rate, r.source],
    ['750.00', '9250.00', '0.15', 'https://duguid.com.au/tools/business-calculators/non-resident-withholding/']);
  const interest = await nrw.execute({ incomeYear: '2026-27', paymentType: 'interest', payment: '1234.56' });
  assert.deepEqual([interest.paymentUsed, interest.withholding], ['1234.00', '123.00']);
  await assert.rejects(nrw.execute({ incomeYear: '2025-26', paymentType: 'royalty', payment: '100', treatyRate: '0.31' }), /treatyRate must be null/);
  await assert.rejects(nrw.execute({ incomeYear: '2025-26', paymentType: 'interest', payment: '100', extra: 1 }), /extra is not an input of this tool/);
  await assert.rejects(nrw.execute({ incomeYear: '2025-26', paymentType: 'interest', payment: '1000', frankedAmount: '500' }), /frankedAmount is not an input for this paymentType/);
});

test('defined benefit income cap tool works the cap, the excess and the reduced offset', async () => {
  const r = await individual['defined-benefit-income-cap'].execute({ incomeYear: '2025-26', taxFreeAndTaxed: '140000', untaxed: '20000', otherDefinedBenefitIncome: '0' });
  assert.deepEqual([r.cap, r.assessableIncome, r.untaxedOffsetBeforeReduction, r.offsetReduction, r.untaxedOffset], ['125000.00', '7500.00', '2000.00', '3500.00', '0.00']);
  const late = await individual['defined-benefit-income-cap'].execute({ incomeYear: '2023-24', taxFreeAndTaxed: '0', untaxed: '0', otherDefinedBenefitIncome: '0', firstDay: '2024-01-01' });
  assert.equal(late.cap, '59051.00');
  await assert.rejects(individual['defined-benefit-income-cap'].execute({ incomeYear: '2025-26', taxFreeAndTaxed: '1', untaxed: '0', otherDefinedBenefitIncome: '0', firstDay: '2024-07-01' }), /first day in 2025-26/);
});

test('foreign pension tool works s 27H, the UK and Dutch rates and refuses a commuted annuity', async () => {
  const tool = individual['foreign-pension-upp'];
  const r = await tool.execute({ incomeYear: '2025-26', method: 'formula', annuityDerived: '15000', undeductedPurchasePrice: '100000', residualCapitalValue: '20000',
    relevantNumberBasis: 'term_years', relevantNumber: '10', commuted: false, wholeYear: true });
  assert.deepEqual([r.deductibleAmount, r.assessableAmount], ['8000.00', '7000.00']);
  assert.equal((await tool.execute({ incomeYear: '2025-26', method: 'uk_state_pension', annuityDerived: '12000', ukCategory: 'b_widow' })).deductibleAmount, '960.00');
  assert.equal((await tool.execute({ incomeYear: '2025-26', method: 'dutch_svb_fallback', annuityDerived: '8000' })).deductibleAmount, '2000.00');
  await assert.rejects(tool.execute({ incomeYear: '2025-26', method: 'formula', annuityDerived: '15000', undeductedPurchasePrice: '100000', residualCapitalValue: '0',
    relevantNumberBasis: 'term_years', relevantNumber: '10', commuted: true, wholeYear: true }), /commuted/);
  await assert.rejects(tool.execute({ incomeYear: '2024-25', method: 'dutch_svb_fallback', annuityDerived: '8000' }), /2025-26 only/);
});

test('scholarship tool applies item 2.1A and the s 51-35 exceptions and refuses Commonwealth payments', async () => {
  const tool = individual['scholarship-exemption'];
  const facts = { incomeYear: '2025-26', paymentType: 'scholarship', fullTimeStudent: true, employmentCondition: false, labourContractCondition: false, principallyEducational: true,
    commonwealthPayment: 'none', friendlySocietyPlan: false };
  const { commonwealthPayment: _payment, ...noPayment } = facts;
  await assert.rejects(tool.execute({ ...noPayment, paymentType: 'educational_allowance' }), /commonwealthPayment is required/);
  const { friendlySocietyPlan: _plan, ...noPlan } = facts;
  await assert.rejects(tool.execute(noPlan), /friendlySocietyPlan is required/);
  assert.equal((await tool.execute(facts)).exempt, true);
  assert.deepEqual((await tool.execute({ ...facts, employmentCondition: true })).conditionsNotMet, ['no_employment_condition']);
  await assert.rejects(tool.execute({ ...facts, commonwealthPayment: 'education_or_training_payment' }), /Austudy/);
});

test('crystallisation tool works the pre-July 83 component and the crystallised segment', async () => {
  const r = await individual['super-crystallisation'].execute({ eligibleServiceStart: '1975-03-01', interestValue: '500000', concessionalComponent: '0',
    postJune1994InvalidityComponent: '0', cgtExemptComponent: '0', undeductedContributions: '50000', untaxedSource: false, incomeStreamBeforeJuly2007: false });
  for (const fact of ['untaxedSource', 'incomeStreamBeforeJuly2007']) {
    await assert.rejects(individual['super-crystallisation'].execute({ eligibleServiceStart: '1975-03-01', interestValue: '1', concessionalComponent: '0',
      postJune1994InvalidityComponent: '0', cgtExemptComponent: '0', undeductedContributions: '0', [fact === 'untaxedSource' ? 'incomeStreamBeforeJuly2007' : 'untaxedSource']: false }),
    new RegExp(`${fact} is required`), fact);
  }
  assert.deepEqual([r.preJuly83Component, r.crystallisedSegment, r.taxableComponent, r.serviceDays, r.preJuly1983Days], ['128873.84', '178873.84', '321126.16', 11810, 3044]);
  await assert.rejects(individual['super-crystallisation'].execute({ eligibleServiceStart: '1975-03-01', interestValue: '1', concessionalComponent: '0',
    postJune1994InvalidityComponent: '0', cgtExemptComponent: '0', undeductedContributions: '0', untaxedSource: true, incomeStreamBeforeJuly2007: false }), /untaxed source/);
});

test('endorsement review tool gives the worksheet outcome and refuses another worksheet’s answers', async () => {
  const tool = tools['endorsement-review'];
  const answers = { abn_current: true, within_category: true, winding_up_clause: true, in_australia: true, receipts_correct: false };
  const r = await tool.execute({ worksheet: 'dgr_whole', answers });
  assert.deepEqual([r.worksheet, r.status, r.findings.length, r.findings[4].outcome, r.source],
    ['NAT 11685-02.2021 (Worksheet 1)', 'action_needed', 5, 'action_needed', 'https://duguid.com.au/tools/business-calculators/endorsement-review/']);
  const charity = await tool.execute({ worksheet: 'income_tax_exempt_charity',
    answers: { abn_current: false, registered_charity: true, meets_a_test: true, meets_both_conditions: true } });
  assert.equal(charity.status, 'not_entitled');
  assert.doesNotThrow(() => JSON.stringify(r));
  await assert.rejects(tool.execute({ worksheet: 'dgr_fund', answers }), /Answer each question on the worksheet/);
  await assert.rejects(tool.execute({ worksheet: 'dgr', answers }), /worksheet does not match/);
  await assert.rejects(tool.execute({ worksheet: 'dgr_whole', answers: { ...answers, extra: true } }), /extra is not an input/);
  await assert.rejects(tool.execute({ worksheet: 'dgr_whole', answers: { ...answers, in_australia: 'yes' } }), /in_australia must be true or false/);
});

test('ABN and ACN tool checks the digits only and never establishes registration', async () => {
  const tool = tools['abn-acn-check'];
  const GOOD = '51 824 753 556';
  const r = await tool.execute({ identifier: 'abn', number: GOOD });
  assert.deepEqual([r.result, r.checkDigitValid, r.formatted, r.abrRegistrationEstablished, r.gstRegistrationEstablished, r.source],
    ['CHECK_DIGIT_VALID', true, '51 824 753 556', false, false, 'https://duguid.com.au/tools/business-calculators/abn-acn-check/']);
  assert.equal((await tool.execute({ identifier: 'acn', number: '004085617' })).result, 'CHECK_DIGIT_INVALID');
  assert.equal((await tool.execute({ identifier: 'acn', number: '00408561' })).result, 'MALFORMED');
  await assert.rejects(tool.execute({ identifier: 'abn', number: GOOD.replaceAll(' ', '-') }), /number does not match/);
  await assert.rejects(tool.execute({ identifier: 'tfn', number: GOOD }), /identifier does not match/);
  await assert.rejects(tool.execute({ identifier: 'abn', number: '1'.repeat(41) }), /number does not match/);
});

test('portable LSL levy tool returns the page example, the Queensland parts and refuses what the page refuses', async () => {
  const tool = tools['portable-lsl-levy'];
  const base = { incomeYear: '2026-27', jurisdiction: 'vic', scheme: 'community_services', ordinaryWages: '500000' };
  const r = await tool.execute(base);
  assert.deepEqual([r.levy, r.board, r.basis, r.rates.rate, r.source],
    ['8250.00', 'Portable Long Service Authority (Victoria)', 'ordinary_wages', '0.0165', 'https://duguid.com.au/tools/business-calculators/portable-lsl-levy/']);
  const qld = await tool.execute({ incomeYear: '2026-27', jurisdiction: 'qld', scheme: 'construction', projectCost: '200400', partialExemption: false });
  assert.deepEqual([qld.levy, qld.amounts.whs_levy, qld.steps.length], ['1151.00', '250.00', 4]);
  const tas = await tool.execute({ incomeYear: '2026-27', jurisdiction: 'tas', scheme: 'construction', ordinaryWages: '1000', paidOnTime: false });
  assert.equal(tas.levy, '25.00');
  await assert.rejects(tool.execute({ ...base, scheme: 'security', jurisdiction: 'nsw' }), /No portable long service leave scheme/);
  await assert.rejects(tool.execute({ ...base, projectCost: '1' }), /projectCost does not apply/);
  await assert.rejects(tool.execute({ ...base, extra: 1 }), /extra is not an input of this tool/);
});

test('lodgment tool applies the threshold, the exceptions and the due date, and refuses 2026-27', async () => {
  const tool = individual['lodgment-required'];
  const base = { incomeYear: '2025-26', residency: 'whole_year', dividendsAndFrankingCredits: '0', conditions: [] };
  // The conditions must be answered, and each is described in the page's words.
  await assert.rejects(tool.execute({ ...without(base, 'conditions'), taxableIncome: '15000' }), { message: 'conditions is required.' });
  assert.equal((await tool.execute({ ...base, taxableIncome: '15000', conditions: ['payg_withheld'] })).lodgmentRequired, true);
  const labels = [...readInclude('lodgment-required').matchAll(/name="trigger-(\w+)"[^>]*> ([^<]+)</g)];
  assert.deepEqual(labels.map(([, code]) => code), STATED);
  for (const [, code, label] of labels) {
    assert.ok(tool.inputSchema.properties.conditions.description.includes(`${code} (${label[0].toLowerCase()}${label.slice(1)})`), code);
  }
  const under = await tool.execute({ ...base, taxableIncome: '18200' });
  assert.deepEqual([under.lodgmentRequired, under.requiredBy, under.dueDate, under.source],
    [false, [], null, 'https://duguid.com.au/tools/individual-tax/lodgment-required/']);
  const over = await tool.execute({ ...base, taxableIncome: '18200.01' });
  assert.deepEqual([over.lodgmentRequired, over.requiredBy, over.dueDate, over.instrument.id],
    [true, ['subparagraph 6(3)(a)(i)'], '2026-10-31', 'F2026L00618']);
  assert.doesNotThrow(() => JSON.stringify(over));
  // A 'no' names each fact left out that can change it; a 'yes' names none.
  const [young, loan, parent] = [/^under18IncomeExcludingWork, if .* under 18 /, /^studyLoanIncome, if .* debt /, /^childSupportParent, whether /];
  const away = { residency: 'none', taxableAustralianIncome: false };
  for (const [facts, left] of /** @type {[Record<string, unknown>, RegExp[]][]} */ ([
    [{}, [young, parent]], [{ childSupportParent: false }, [young]], [{ under18IncomeExcludingWork: '0', childSupportParent: false }, []],
    [away, [young, loan, parent]], [{ residency: 'part_year', monthsResident: 5 }, [young, loan, parent]], [{ ...away, studyLoanIncome: '1' }, [young, parent]],
  ])) {
    const { lodgmentRequired: required, notStated } = await tool.execute({ ...base, taxableIncome: '10000', ...facts });
    assert.deepEqual([required, notStated.length], [false, left.length], JSON.stringify(facts));
    left.forEach((pattern, i) => assert.match(notStated[i], pattern));
  }
  assert.equal('notStated' in over, false);
  // 2021-22 Notice: a listed payment with taxable income under $21,885 relieves Table B.
  const listed = await tool.execute({ ...base, incomeYear: '2021-22', taxableIncome: '21884.99', listedPaymentOtherAssessableIncome: true });
  assert.deepEqual([listed.lodgmentRequired, listed.exceptionsApplied], [false, ['Table K item (1)']]);
  const part = await tool.execute({ ...base, residency: 'part_year', monthsResident: 5, taxableIncome: '15439.01', conditions: ['business'] });
  assert.deepEqual(part.requiredBy, ['paragraph 6(2)(f)', 'subparagraph 6(3)(a)(ii)']);
  await assert.rejects(tool.execute({ ...base, incomeYear: '2026-27', taxableIncome: '1' }), /incomeYear does not match/);
  await assert.rejects(tool.execute({ ...base, taxableIncome: '1', childSupportParent: true }), /separate instrument for parents/);
  await assert.rejects(tool.execute({ ...base, taxableIncome: '1', conditions: ['lottery'] }), /conditions does not match/);
  await assert.rejects(tool.execute({ ...base, taxableIncome: '1', scopeConfirmed: false }), /Establish all stated scope conditions/);
  await assert.rejects(tool.execute({ ...base, taxableIncome: '1', resides: true }), /resides is not an input of this tool/);
  // The australian-accounting 1.4.0 release: a non-resident with income taxable in Australia lodges under paragraph 6(3)(b), and
  // in 2022-23 a minor's $500 of other income requires a return under Table A item (9).
  const none = await tool.execute({ ...base, residency: 'none', taxableAustralianIncome: true, taxableIncome: '1000' });
  assert.deepEqual(none.requiredBy, ['paragraph 6(3)(b)']);
  const minor = await tool.execute({ ...base, incomeYear: '2022-23', taxableIncome: '1000', under18IncomeExcludingWork: '500' });
  assert.deepEqual(minor.requiredBy, ['Table A item (9)']);
  // Each optional group reaches the command in its own shape.
  const groups = await tool.execute({ ...base, taxableIncome: '1000', studyLoanIncome: '70000',
    workingHolidayMaker: { otherAssessableIncome: true, taxableIncomeExcludingRemainders: '1000' }, sapto: { rebateIncome: '40000', category: 'single' } });
  const direct = lodgmentRequired({ residency: { status: 'whole_year' }, taxable_income: '1000', dividends_and_franking_credits: '0', under_18: null,
    triggers: [], study_loan: { income: '70000' }, working_holiday_maker: { other_assessable_income: true, taxable_income_excluding_remainders: '1000' },
    listed_payment: null, sapto: { rebate_income: '40000', category: 'single' }, child_support_parent: false, year: '2025-26', scope_confirmed: true });
  assert.deepEqual(groups.steps, direct.steps);
  // The working holiday maker and SAPTO groups each add their exception's step, paragraph 7(1)(f) and subsection 7(3).
  assert.deepEqual(groups.steps.slice(2).map((s) => s.step.split(':')[0]), ['Paragraph 7(1)(f)', 'Subsection 7(3)']);
  assert.match(groups.steps[3].finding, /^rebate income \$40000 against less than \$34919: does not apply$/);
});

// A boundary case's call in the tool's camelCase names: the year as incomeYear, every other key camelCased.
const cryptoToolInput = (value) => (Array.isArray(value) ? value.map(cryptoToolInput) : value !== null && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key === 'year' ? 'incomeYear'
    : key.replace(/_(\w)/g, (_, c) => c.toUpperCase()), cryptoToolInput(item)])) : value);

test('crypto CGT tool returns the engine’s figures for every boundary case and refuses the one it refuses', async () => {
  const cases = JSON.parse(readFileSync(new URL('../_data/calculator_cases.json', import.meta.url), 'utf8'))['crypto-cgt'].rows;
  for (const row of cases) {
    const call = row.call[0];
    let expected;
    try { expected = calculate.cryptoCgt(call); } catch (error) {
      await assert.rejects(tools['crypto-cgt'].execute(cryptoToolInput(call)), { message: error.message }, row.case);
      continue;
    }
    const got = await tools['crypto-cgt'].execute(cryptoToolInput(call));
    assert.deepEqual([got.amounts, got.matches, got.holdings], [expected.amounts, expected.matches, expected.holdings], row.case);
  }
  // The ATO's swap example: 20 of 100 Coin A bought for $15,000 swapped for Coin B worth $6,000, under 12 months.
  const swap = await tools['crypto-cgt'].execute(cryptoToolInput(cases[0].call[0]));
  assert.deepEqual([swap.incomeYear, swap.totalCapitalGains, swap.discount, swap.netCapitalGain, swap.holdings[1].cost_base, swap.currency, swap.source],
    ['2025-26', '3000.00', '0.00', '3000.00', '6000.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/crypto-cgt/']);
});

test('crypto CGT tool fills each fact it may leave out and passes each optional one', async () => {
  const base = { incomeYear: '2025-26', entity: 'individual' };
  // A purchase's incidental costs and a disposal's default to 0; held from 1 July 2024, a sale on 2 July 2025 is discounted.
  const held = await tools['crypto-cgt'].execute({ ...base, parcels: [{ parcel: 'P1', asset: 'Coin A', acquired: '2024-07-01', units: '2',
    how: 'purchase', acquisitionCost: '1000' }], disposals: [{ event: 'sale', asset: 'Coin A', date: '2025-07-02', units: '1', capitalProceeds: '900' }] });
  assert.deepEqual([held.totalCapitalGains, held.discount, held.netCapitalGain, held.holdings[0].cost_base], ['400.00', '200.00', '200.00', '500.00']);
  // Staking rewards are income at market value, with no incidental costs unless stated; a chain split's new asset has a nil cost base.
  const income = await tools['crypto-cgt'].execute({ ...base, identification: 'selected', otherCapitalGains: '10', otherCapitalLosses: '5',
    priorNetCapitalLosses: '1', otherDiscountCapitalGains: '0', scopeConfirmed: true,
    parcels: [{ parcel: 'R', asset: 'Coin S', acquired: '2025-08-01', units: '1.5', how: 'income', marketValue: '30', incidentalCosts: '1' },
      { parcel: 'C', asset: 'Coin T', acquired: '2025-08-01', units: '3', how: 'chain_split', personalUse: false }],
    disposals: [{ event: 'sale', asset: 'Coin T', date: '2025-09-01', units: '3', capitalProceeds: '60', incidentalCosts: '2',
      parcels: [{ parcel: 'C', units: '3' }] }] });
  assert.deepEqual([income.ordinaryIncome, income.matches[0].capital_gain, income.netCapitalGain, income.holdings[0].cost_base],
    ['30.00', '58.00', '62.00', '31.00']);
  // A swap's received parcel takes the market value given, with its incidental costs 0 unless stated, and may be personal use.
  const swapped = await tools['crypto-cgt'].execute({ ...base, parcels: [{ parcel: 'P1', asset: 'Coin A', acquired: '2025-07-05', units: '10',
    how: 'airdrop', marketValue: '100' }], disposals: [{ event: 'swap', asset: 'Coin A', date: '2025-08-01', units: '10', capitalProceeds: '150',
    received: { parcel: 'B', asset: 'Coin B', units: '5', acquisitionCost: '150', incidentalCosts: '3', personalUse: true } }] });
  assert.deepEqual([swapped.netCapitalGain, swapped.holdings[0].cost_base], ['50.00', '153.00']);
});

test('crypto CGT tool states its scope, what scopeConfirmed confirms and that an earlier-year disposal is not counted', () => {
  const t = tools['crypto-cgt'];
  for (const text of ['A disposal dated before the income year is matched to parcels but not counted', 'Australian resident throughout',
    'held on capital account', 'trading stock and crypto held in a business, decentralised finance, wrapping, lending, gifts, fees paid in crypto']) {
    assert.ok(t.description.includes(text), text);
  }
  assert.match(t.inputSchema.properties.scopeConfirmed.description, /confirms the scope in the description: an Australian resident, crypto held on capital account/);
});

test('crypto CGT tool refuses malformed, missing, null, wrong-typed, negative and nil input with a plain error', async () => {
  const parcel = { parcel: 'P1', asset: 'Coin A', acquired: '2025-07-05', units: '100', how: 'purchase', acquisitionCost: '15000' };
  const sale = { event: 'sale', asset: 'Coin A', date: '2025-11-15', units: '20', capitalProceeds: '6000' };
  const valid = { incomeYear: '2025-26', entity: 'individual', parcels: [parcel], disposals: [sale] };
  const withParcel = (fields) => ({ ...valid, parcels: [{ ...parcel, ...fields }] });
  const withSale = (fields) => ({ ...valid, disposals: [{ ...sale, ...fields }] });
  const selected = (fields) => ({ ...withSale(fields), identification: 'selected' });
  const received = { parcel: 'B', asset: 'Coin B', units: '100', acquisitionCost: '6000' };
  const rows = [
    [undefined, /incomeYear is required/], [null, /input must be an object/], [[], /input must be an object/],
    ['2025-26', /input must be an object/], [42, /input must be an object/],
    [without(valid, 'incomeYear'), /incomeYear is required/], [without(valid, 'entity'), /entity is required/],
    [without(valid, 'parcels'), /parcels is required/], [without(valid, 'disposals'), /disposals is required/],
    [{ ...valid, wallet: 'x' }, /wallet is not an input of this tool/],
    [{ ...valid, incomeYear: '2024-25' }, /incomeYear does not match/], [{ ...valid, incomeYear: null }, /incomeYear does not match/],
    [{ ...valid, incomeYear: 2025 }, /incomeYear does not match/], [{ ...valid, entity: 'partnership' }, /entity does not match/],
    [{ ...valid, identification: 'last_in_first_out' }, /identification does not match/],
    [{ ...valid, parcels: null }, /parcels must be a list/], [{ ...valid, parcels: {} }, /parcels must be a list/],
    [{ ...valid, parcels: [] }, /parcels must be a list of 1 to 1000 objects/],
    [{ ...valid, parcels: Array(1001).fill(parcel) }, /parcels must be a list of at most 1000 items/],
    [{ ...valid, parcels: [null] }, /parcels must be an object/], [{ ...valid, parcels: ['P1'] }, /parcels must be an object/],
    [{ ...valid, disposals: [] }, /disposals must be a list of 1 to 1000 objects/], [{ ...valid, disposals: [7] }, /disposals must be an object/],
    [withParcel({ units: 100 }), /units does not match/], [withParcel({ units: null }), /units does not match/],
    [withParcel({ units: '-1' }), /units does not match/], [withParcel({ units: '0' }), /units must be a decimal string above 0/],
    [withParcel({ units: '0.0000001' }), /units does not match/], [withParcel({ units: '10000000000000' }), /units does not match/],
    [withParcel({ units: '1000000000001' }), /units must be a decimal string above 0, at most 6dp and 1e12/],
    [withParcel({ acquired: '2025-02-30' }), /acquired must be a YYYY-MM-DD date/], [withParcel({ acquired: '5 July 2025' }), /acquired does not match/],
    [withParcel({ acquired: '1999-09-21' }), /at or before 21 September 1999/],
    [withParcel({ acquired: '2026-07-01' }), /acquired after the 2025-26 income year ended/],
    [{ ...valid, parcels: [without(parcel, 'how')] }, /how is required/],
    [withParcel({ how: 'gift' }), /how does not match/], [withParcel({ wallet: 'cold' }), /wallet is not an input of this tool/],
    [withParcel({ parcel: '  ' }), /parcel must be a non-empty string/], [withParcel({ asset: 7 }), /asset does not match/],
    [withParcel({ acquisitionCost: '-5' }), /acquisitionCost does not match/], [withParcel({ acquisitionCost: null }), /acquisitionCost does not match/],
    [withParcel({ acquisitionCost: 15000 }), /acquisitionCost does not match/], [withParcel({ acquisitionCost: '0.001' }), /acquisitionCost does not match/],
    [withParcel({ acquisitionCost: '9999999999999' }), /acquisitionCost must be a finite non-negative decimal string, at most 2dp and 1e12/],
    [{ ...valid, parcels: [without(parcel, 'acquisitionCost')] }, /acquisitionCost is required/],
    [withParcel({ how: 'income' }), /marketValue is required/], [withParcel({ marketValue: '1' }), /marketValue is not a fact/],
    [withParcel({ how: 'chain_split' }), /acquisitionCost is not a fact/],
    [withParcel({ personalUse: 'yes' }), /personalUse must be true or false/], [withParcel({ personalUse: null }), /personalUse must be true or false/],
    [{ ...valid, disposals: [without(sale, 'capitalProceeds')] }, /capitalProceeds is required/],
    [withSale({ capitalProceeds: '-1' }), /capitalProceeds does not match/],
    [withSale({ incidentalCosts: null }), /incidentalCosts does not match/], [withSale({ event: 'gift' }), /event does not match/],
    [withSale({ units: '0' }), /units must be a decimal string above 0/], [withSale({ units: '101' }), /more than the parcels acquired by then still hold/],
    [withSale({ asset: 'Coin Z' }), /more than the parcels acquired by then still hold/], [withSale({ date: '2026-07-01' }), /after the 2025-26 income year ended/],
    [withSale({ event: 'swap' }), /received is required/], [withSale({ received }), /received is not a fact/],
    [withSale({ event: 'swap', received: null }), /received must be an object/],
    [withSale({ event: 'swap', received: { ...received, units: '0' } }), /received: units must be a decimal string above 0/],
    [withSale({ event: 'swap', received: without(received, 'acquisitionCost') }), /acquisitionCost is required/],
    [withSale({ event: 'swap', received: { ...received, acquired: '2025-11-15' } }), /acquired is not an input of this tool/],
    [withSale({ event: 'swap', received: { ...received, parcel: 'P1' } }), /the name P1 is used twice/],
    [withSale({ parcels: [{ parcel: 'P1', units: '20' }] }), /parcels is not a fact/],
    [{ ...valid, identification: 'selected' }, /parcels is required/],
    [selected({ parcels: [] }), /parcels must be a non-empty list/],
    [selected({ parcels: [{ parcel: 'P9', units: '20' }] }), /no parcel is named P9/],
    [selected({ parcels: [{ parcel: 'P1', units: '10' }] }), /add up to 10, not the 20 disposed of/],
    [selected({ parcels: [{ parcel: 'P1' }] }), /units is required/], [selected({ parcels: [null] }), /parcels must be an object/],
    [{ ...valid, otherCapitalLosses: 5 }, /otherCapitalLosses does not match/],
    [{ ...valid, priorNetCapitalLosses: '-0.01' }, /priorNetCapitalLosses does not match/],
    [{ ...valid, entity: 'company', otherDiscountCapitalGains: '1' }, /must be 0.00 for a company/],
    [{ ...valid, scopeConfirmed: false }, /Establish all stated scope conditions/],
    [{ ...valid, scopeConfirmed: 'true' }, /scopeConfirmed must be true or false/],
  ];
  for (const [input, message] of rows) {
    await assert.rejects(tools['crypto-cgt'].execute(input), (error) => {
      assert.equal(error.constructor, Error, `${message}: ${error.constructor.name}`);
      assert.match(error.message, message);
      return true;
    }, String(message));
  }
  assert.equal((await tools['crypto-cgt'].execute(valid)).netCapitalGain, '3000.00');
});

test('the GST corrections tool works both worksheets with and without their optional facts', async () => {
  const tool = tools['gst-corrections'];
  const debit = await tool.execute({ worksheet: 'error-correction', year: '2025-26', errorKind: 'debit', earlierPeriodStart: '2024-10-01',
    earlierReturnDue: '2025-02-28', lodged: '2025-12-28', currentGstTurnover: '1500000', netDebitErrors: '12500', withinPeriodOfReview: true,
    complianceActivity: false, commissionerPermits: false, alreadyCorrected: false, recklessOrIntentional: false,
    creditCeasedUnderDivision93: false, unrefundableUnderSection10565: false, scopeConfirmed: true });
  assert.deepEqual([debit.may_correct, debit.failing_conditions, debit.debit_error_time_limit, debit.source],
    [false, ['below_value_limit'], '2026-08-31', 'https://duguid.com.au/tools/business-calculators/gst-corrections/']);
  const credit = await tool.execute({ worksheet: 'error-correction', year: '2025-26', errorKind: 'credit', earlierPeriodStart: '2024-10-01',
    earlierReturnDue: '2025-02-28', lodged: '2025-12-28' });
  assert.deepEqual([credit.may_correct, credit.failing_conditions, 'debit_error_time_limit' in credit], [false, ['within_period_of_review'], false]);
  const claim = await tool.execute({ worksheet: 'credit-time-limit', year: '2025-26', supplyValue: '500', returnDue: '2025-10-28',
    taxInvoiceHeldFrom: '2025-09-15', returnGiven: '2025-10-20', assessmentDate: '2025-10-20', earlierAttributableReturnGiven: true,
    section29105Election: true, supplierReviewEndedWithoutInvoice: true, supplierGstAccountedFor: 'full', specialAttribution: false,
    section9310Exception: false, scopeConfirmed: true });
  assert.deepEqual([claim.claimable, claim.entitlement_ends], [true, '2029-10-28']);
  const unheld = await tool.execute({ worksheet: 'credit-time-limit', year: '2025-26', supplyValue: '500', returnDue: '2025-10-28',
    returnGiven: '2025-10-20', assessmentDate: '2025-10-20' });
  assert.deepEqual([unheld.claimable, unheld.failing_conditions], [false, ['tax_invoice_held']]);
  await assert.rejects(tool.execute({ worksheet: 'credit-time-limit', year: '2025-26', supplyValue: '500', returnDue: '2025-10-28',
    returnGiven: '2025-10-20', assessmentDate: '2025-10-20', scopeConfirmed: false }), /scope/);
});

// An agent's arguments are arbitrary JSON: each malformed, missing, null, wrong-typed or negative one is refused
// with a plain Error naming what is wrong, never a TypeError or RangeError from inside the calculator.
test('the GST corrections tool refuses every malformed argument with a plain message', async () => {
  const tool = tools['gst-corrections'];
  const debit = { worksheet: 'error-correction', year: '2025-26', errorKind: 'debit', earlierPeriodStart: '2024-10-01',
    earlierReturnDue: '2025-02-28', lodged: '2025-12-28', currentGstTurnover: '1500000', netDebitErrors: '4000', withinPeriodOfReview: true };
  const credit = { worksheet: 'credit-time-limit', year: '2025-26', supplyValue: '500', returnDue: '2025-10-28',
    taxInvoiceHeldFrom: '2025-09-15', returnGiven: '2025-10-20', assessmentDate: '2025-10-20' };
  assert.equal((await tool.execute(debit)).may_correct, true);
  assert.equal((await tool.execute(credit)).claimable, true);
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], ['debit', /input must be an object/], [7, /input must be an object/],
    [{}, /worksheet is required/], [without(debit, 'year'), /year is required/], [{ ...debit, extra: 1 }, /extra is not an input/],
    ...['worksheet', 'year', 'errorKind', 'supplierGstAccountedFor'].flatMap((key) => [null, 7, 'other', '', true]
      .map((value) => [{ ...(key === 'supplierGstAccountedFor' ? credit : debit), [key]: value }, new RegExp(`${key} does not match`)])),
    ...['earlierPeriodStart', 'earlierReturnDue', 'lodged', 'currentGstTurnover', 'netDebitErrors'].flatMap((key) =>
      [null, 20241001, '-', 'abc', [], {}, '1e3'].map((value) => [{ ...debit, [key]: value }, new RegExp(`${key} does not match`)])),
    ...['supplyValue', 'returnDue', 'taxInvoiceHeldFrom', 'returnGiven', 'assessmentDate'].flatMap((key) =>
      [null, 500, '-1', '', 'not_held'].map((value) => [{ ...credit, [key]: value }, new RegExp(`${key} does not match`)])),
    ...['withinPeriodOfReview', 'complianceActivity', 'specialAttribution', 'scopeConfirmed'].flatMap((key) => [null, 'true', 1, 0]
      .map((value) => [{ ...(key === 'specialAttribution' ? credit : debit), [key]: value }, new RegExp(`${key} must be true or false`)])),
    [{ ...debit, currentGstTurnover: '-1500000' }, /currentGstTurnover does not match/],
    ...['errorKind', 'earlierPeriodStart', 'earlierReturnDue', 'lodged', 'currentGstTurnover', 'netDebitErrors'].map((key) =>
      [without(debit, key), new RegExp(`^${key} is required for the error-correction worksheet[.]$`)]),
    ...['supplyValue', 'returnDue', 'returnGiven', 'assessmentDate'].map((key) =>
      [without(credit, key), new RegExp(`^${key} is required for the credit-time-limit worksheet[.]$`)]),
    [{ ...credit, netDebitErrors: '999999' }, /^netDebitErrors is not an input of the credit-time-limit worksheet\.$/],
    [{ ...debit, supplyValue: '500' }, /^supplyValue is not an input of the error-correction worksheet\.$/],
    [{ ...debit, section9310Exception: false }, /^section9310Exception is not an input of the error-correction worksheet\.$/],
    [{ ...debit, earlierPeriodStart: '2025-02-30' }, /./], [{ ...debit, lodged: '2026-07-01' }, /./],
    [{ ...debit, earlierReturnDue: '2024-09-30' }, /./], [{ ...debit, lodged: '2025-02-27', earlierReturnDue: '2025-02-28' }, /./],
    [{ ...credit, returnGiven: '2025-13-01' }, /./], [{ ...credit, specialAttribution: true }, /./],
    [{ ...credit, section9310Exception: true }, /./], [{ ...debit, scopeConfirmed: false }, /scope/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)} was not refused`);
    assert.equal(error.constructor, Error, `${JSON.stringify(input)}: ${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input));
  }
});

// The worked example's sentence states each fact its answer rests on: the tool, given those facts alone (the year is the
// financial year of the day lodged), gives the sentence's answer.
test('the GST corrections tool gives the worked example’s answer from the facts its sentence states', async () => {
  const sentence = JSON.parse(readFileSync(new URL('../_data/calculator_examples.json', import.meta.url), 'utf8'))['gst-corrections'];
  assert.equal(sentence, 'A $4,000 net debit error from the tax period starting 1 October 2024, whose return was due 28 February 2025, may be '
    + 'corrected in a return lodged 28 December 2025 with $1,500,000 of current GST turnover: the time limit is 31 August 2026. It assumes the '
    + 'return is lodged within the earlier assessment’s period of review, with no compliance activity notified, and that the error was not '
    + 'corrected before, was not reckless or intentional and is neither a credit that ceased under Division 93 nor an amount the Commissioner '
    + 'need not refund under section 105-65.');
  const r = await tools['gst-corrections'].execute({ worksheet: 'error-correction', year: '2025-26', errorKind: 'debit',
    netDebitErrors: '4000', earlierPeriodStart: '2024-10-01', earlierReturnDue: '2025-02-28', lodged: '2025-12-28', currentGstTurnover: '1500000',
    withinPeriodOfReview: true, complianceActivity: false, alreadyCorrected: false, recklessOrIntentional: false,
    creditCeasedUnderDivision93: false, unrefundableUnderSection10565: false });
  assert.deepEqual([r.may_correct, r.debit_error_time_limit], [true, '2026-08-31']);
});

// GST Regulations regs 168-5.04 and 168-5.10(3) and WET Regulations reg 25-5.03, read 29 November 2026.
const trsCall = { year: '2025-26', departureDate: '2026-03-20', departingBy: 'aircraft', minutesBeforeDeparture: 45,
  crewOrInChargeInEmployment: false, trsPort: true, accompaniedBaggage: true, verificationComplied: true, acquiredByTraveller: true,
  supplierRegistered: true, items: [{ date: '2026-03-10', goods: 'general', price: '330.00', gst: '30.00', taxableSupply: true, taxInvoice: true,
    partlyConsumed: false }, { date: '2026-03-10', goods: 'wine', price: '100.00', gst: '9.09', taxableSupply: true, taxInvoice: true,
    partlyConsumed: false, wineTaxBorne: true, wineTaxRefundedOrCredited: false }] };

test('the tourist refund tool works the page example and its failing conditions', async () => {
  const tool = tools['tourist-refund'];
  const r = await tool.execute(trsCall);
  assert.deepEqual([r.eligible, r.amounts, r.currency, r.source], [true, { qualifying_price: '430.00', gst_refund: '39.09',
    wine_tax_refund: '14.50', total_refund: '53.59' }, 'AUD', 'https://duguid.com.au/tools/business-calculators/tourist-refund/']);
  const late = await tool.execute({ ...trsCall, departingBy: 'ship', minutesBeforeDeparture: 59, scopeConfirmed: true });
  assert.deepEqual([late.eligible, late.failing_conditions, late.amounts.total_refund], [false, ['presented_in_time'], '0.00']);
  const unborne = await tool.execute({ ...trsCall, items: [trsCall.items[0], { ...trsCall.items[1], wineTaxBorne: false }] });
  assert.deepEqual([unborne.items[1].failing_conditions, unborne.amounts.total_refund], [['goods_kind'], '30.00']);
});

// An agent's arguments are arbitrary JSON: each malformed, missing, null, wrong-typed, negative, NaN, huge or unknown
// one is refused with a plain Error naming what is wrong, never a TypeError or RangeError from inside the calculator.
test('the tourist refund tool refuses every malformed argument with a plain message', async () => {
  const tool = tools['tourist-refund'];
  const [general, wine] = trsCall.items;
  const withItem = (item) => ({ ...trsCall, items: [item] });
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], ['trs', /input must be an object/], [7, /input must be an object/],
    [{}, /year is required/], [{ ...trsCall, extra: 1 }, /extra is not an input/],
    [JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(trsCall).slice(1)}`), /__proto__ is not an input/],
    ...['year', 'departureDate', 'departingBy', 'minutesBeforeDeparture', 'crewOrInChargeInEmployment', 'trsPort', 'accompaniedBaggage',
      'verificationComplied', 'acquiredByTraveller', 'supplierRegistered', 'items'].map((key) => [without(trsCall, key), new RegExp(`${key} is required`)]),
    ...['year', 'departureDate', 'departingBy'].flatMap((key) => [null, 7, 'other', '', true, []]
      .map((value) => [{ ...trsCall, [key]: value }, new RegExp(`${key} does not match`)])),
    ...[null, '45', -1, 10081, 4.5, Number.NaN, Number.POSITIVE_INFINITY, 1e12, true].map((value) =>
      [{ ...trsCall, minutesBeforeDeparture: value }, /minutesBeforeDeparture must be a whole number from 0 to 10080/]),
    ...['crewOrInChargeInEmployment', 'trsPort', 'verificationComplied', 'scopeConfirmed'].flatMap((key) => [null, 'true', 1, 0]
      .map((value) => [{ ...trsCall, [key]: value }, new RegExp(`${key} must be true or false`)])),
    ...[null, 'items', {}, Array.from({ length: 1001 }, () => general)].map((value) => [{ ...trsCall, items: value }, /items must be a list of at most 1000/]),
    [{ ...trsCall, items: [] }, /items must be a list of 1 to 1000 objects/],
    ...[null, [], 'item', 7].map((value) => [{ ...trsCall, items: [value] }, /items must be an object/]),
    [withItem({ ...general, extra: true }), /extra is not an input/],
    ...['date', 'goods', 'price', 'gst', 'taxableSupply', 'taxInvoice', 'partlyConsumed'].map((key) =>
      [withItem(without(general, key)), new RegExp(`${key} is required`)]),
    ...['price', 'gst'].flatMap((key) => [null, 330, '-330.00', '-0', 'NaN', 'Infinity', '1e3', '330.001', '99999999999999', ' 330']
      .map((value) => [withItem({ ...general, [key]: value }), new RegExp(`${key} does not match`)])),
    ...[null, 20260310, '10/03/2026', ''].map((value) => [withItem({ ...general, date: value }), /date does not match/]),
    ...[null, 'food', ''].map((value) => [withItem({ ...general, goods: value }), /goods does not match/]),
    ...['taxableSupply', 'wineTaxBorne'].flatMap((key) => [null, 'yes', 1]
      .map((value) => [withItem({ ...wine, [key]: value }), new RegExp(`${key} must be true or false`)])),
    [withItem(without(wine, 'wineTaxBorne')), /wineTaxBorne is required/],
    [withItem({ ...general, wineTaxBorne: true }), /wineTaxBorne is taken only with goods wine/],
    [withItem({ ...wine, wineTaxRefundedOrCredited: true }), /wine tax refunded or credited/],
    [withItem({ ...general, gst: '30.01' }), /more than one eleventh/], [withItem({ ...general, date: '2026-02-30' }), /date/],
    [withItem({ ...general, date: '2026-03-21' }), /after departureDate/],
    [{ ...trsCall, departureDate: '2025-10-31' }, /before 1 November 2025/], [{ ...trsCall, departureDate: '2026-07-01' }, /must fall in 2025-26/],
    [{ ...trsCall, items: [{ ...general, date: '2026-01-18' }] }, /not settled/], [{ ...trsCall, scopeConfirmed: false }, /scope/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)?.slice(0, 200)} was not refused`);
    assert.equal(error.constructor, Error, `${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input)?.slice(0, 200));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input)?.slice(0, 200));
  }
  assert.equal(Object.prototype.polluted, undefined);
});

// AASB 15 paras 39, 105 to 108 and B18 and AASB 136 paras 18, 104 and 105, read 30 November 2026: each tool runs the page's
// engine, and every input it declares changes the answer or is refused.
const revenueCall = { year: '2025-26', contractAmount: '12000.00', start: '2025-07-01', end: '2026-06-30', pattern: 'daily',
  periodEnds: ['2025-09-30', '2025-12-31', '2026-03-31'], billed: [{ date: '2025-07-01', amount: '12000.00' }],
  received: [{ date: '2025-07-01', amount: '12000.00' }], variableConsideration: false, significantFinancingComponent: false, estimateChanged: false };
const impairmentCall = { year: '2025-26', cashFlows: ['100'], discountRate: '0.1', fairValueLessCostsOfDisposal: '700',
  assets: [{ label: 'Goodwill', carryingAmount: '200', goodwill: true }, { label: 'Plant', carryingAmount: '600', goodwill: false, floor: '550' },
    { label: 'Building', carryingAmount: '400', goodwill: false }], revalued: false, nonControllingInterest: false };
const outcome = (tool, input) => tool.execute(input).then((r) => JSON.stringify(r), (e) => `refused ${e.code}`);

test('the deferred revenue tool works the page example, and every input changes the answer or is refused', async () => {
  const tool = tools['deferred-revenue'];
  const r = await tool.execute(revenueCall);
  assert.deepEqual([r.amounts.revenue_recognised, r.amounts.contract_liability, r.periods.length, r.currency, r.source],
    ['9008.22', '2991.78', 3, 'AUD', 'https://duguid.com.au/tools/business-calculators/deferred-revenue/']);
  const unpaid = { ...revenueCall, billed: [], received: [] };
  const milestones = [{ label: 'Design', date: '2025-09-15', amount: '4000.00' }, { label: 'Handover', date: '2026-06-30', amount: '8000.00' }];
  for (const [from, change, want] of [
    [revenueCall, { year: '2024-25' }, 'refused deferred_revenue.dates_invalid'],
    [revenueCall, { contractAmount: '24000.00' }], [revenueCall, { start: '2025-07-02' }], [revenueCall, { end: '2026-12-31' }],
    [revenueCall, { pattern: 'monthly' }], [revenueCall, { milestones }, 'refused deferred_revenue.pattern_invalid'],
    [revenueCall, { pattern: 'milestones', milestones }], [revenueCall, { periodEnds: ['2025-09-30'] }],
    [unpaid, { billed: revenueCall.billed }], [unpaid, { received: revenueCall.received }],
    [revenueCall, { variableConsideration: true }, 'refused deferred_revenue.variable_consideration'],
    [revenueCall, { significantFinancingComponent: true }, 'refused deferred_revenue.financing_component'],
    [revenueCall, { estimateChanged: true }, 'refused deferred_revenue.estimate_changed'],
    [revenueCall, { scopeConfirmed: false }, 'refused scope.not_confirmed'],
  ]) {
    const [before, after] = [await outcome(tool, from), await outcome(tool, { ...from, ...change })];
    if (want) assert.equal(after, want, JSON.stringify(change));
    else assert.ok(!after.startsWith('refused') && after !== before, JSON.stringify(change));
  }
  assert.equal(await outcome(tool, { ...revenueCall, scopeConfirmed: true }), await outcome(tool, revenueCall));
});

test('the impairment test tool works the page example, and every input changes the answer or is refused', async () => {
  const tool = tools['impairment-test'];
  const r = await tool.execute(impairmentCall);
  assert.deepEqual([r.amounts.impairment_loss, r.assets.map((a) => a.impairment_loss), r.currency, r.source],
    ['500.00', ['200.00', '50.00', '250.00'], 'AUD', 'https://duguid.com.au/tools/business-calculators/impairment-test/']);
  const [goodwill, plant, building] = impairmentCall.assets;
  for (const [change, want] of [
    [{ year: '2026-27' }], [{ cashFlows: ['900'] }], [{ terminalValue: '1000' }], [{ discountRate: '0.05' }],
    [{ fairValueLessCostsOfDisposal: '800' }], [{ assets: [goodwill, { ...plant, label: 'Machinery' }, building] }],
    [{ assets: [goodwill, { ...plant, carryingAmount: '650' }, building] }], [{ assets: [{ ...goodwill, goodwill: false }, plant, building] }],
    [{ assets: [goodwill, { ...plant, floor: '500' }, building] }],
    [{ revalued: true }, 'refused impairment_test.revalued'], [{ nonControllingInterest: true }, 'refused impairment_test.non_controlling_interest'],
    [{ scopeConfirmed: false }, 'refused scope.not_confirmed'],
  ]) {
    const after = await outcome(tool, { ...impairmentCall, ...change });
    if (want) assert.equal(after, want, JSON.stringify(change));
    else assert.ok(!after.startsWith('refused') && after !== JSON.stringify(r), JSON.stringify(change));
  }
});

// A value outside a schema is refused with a plain Error naming the input; the engine's own refusals keep their code.
test('the deferred revenue and impairment test tools refuse what their schemas or the Standards exclude', async () => {
  const rows = [
    [tools['deferred-revenue'], { ...revenueCall, extra: true }, /extra is not an input/],
    ...['contractAmount', 'periodEnds', 'billed', 'variableConsideration'].map((key) => {
      const { [key]: _gone, ...rest } = revenueCall;
      return [tools['deferred-revenue'], rest, new RegExp(`${key} is required`)];
    }),
    ...[null, 12000, '-1', '1.001', '1e3'].map((value) => [tools['deferred-revenue'], { ...revenueCall, contractAmount: value }, /contractAmount does not match/]),
    [tools['deferred-revenue'], { ...revenueCall, pattern: 'weekly' }, /pattern does not match/],
    [tools['deferred-revenue'], { ...revenueCall, periodEnds: Array(121).fill('2025-09-30') }, /periodEnds must be a list of at most 120/],
    [tools['deferred-revenue'], { ...revenueCall, periodEnds: [] }, /periodEnds must be a list of 1 to 120 entries/],
    [tools['deferred-revenue'], { ...revenueCall, billed: [{ date: '2025-07-01' }] }, /amount is required/],
    [tools['deferred-revenue'], { ...revenueCall, received: [{ date: '2025-07-01', amount: '12000.01' }] }, /refund liability/],
    [tools['deferred-revenue'], { ...revenueCall, start: '2025-02-30' }, /start/],
    [tools['impairment-test'], { ...impairmentCall, assets: [{ label: 'Goodwill', carryingAmount: '200', goodwill: true }] }, /para 81/],
    [tools['impairment-test'], { ...impairmentCall, discountRate: '0' }, /discountRate must be a decimal fraction above 0/],
    [tools['impairment-test'], { ...impairmentCall, discountRate: '0.1234567' }, /at most 6 places/],
    ...['1.5', '10', '-0.1', 0.1].map((value) => [tools['impairment-test'], { ...impairmentCall, discountRate: value }, /discountRate does not match/]),
    [tools['impairment-test'], { ...impairmentCall, cashFlows: [] }, /cashFlows must be a list of 1 to 50/],
    [tools['impairment-test'], { ...impairmentCall, cashFlows: Array(51).fill('1') }, /cashFlows must be a list of at most 50/],
    [tools['impairment-test'], { ...impairmentCall, assets: [{ label: 'Plant', carryingAmount: '600' }] }, /goodwill is required/],
    [tools['impairment-test'], { ...impairmentCall, assets: [{ ...impairmentCall.assets[0], floor: '10' }, impairmentCall.assets[1]] }, /asset 1/],
  ];
  for (const [tool, input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input).slice(0, 200)} was not refused`);
    assert.equal(error.constructor, Error, `${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input).slice(0, 200));
  }
});

// AA's C1 (P Ltd owns 80% of S Ltd), the case the page opens on, as the tool's arguments.
const consolCase = JSON.parse(readFileSync('_data/calculator_cases.json', 'utf8'))['consolidation-eliminations'].rows[0].call[0];
const consolArgs = (() => {
  const [s] = consolCase.subsidiaries;
  const [u] = consolCase.unrealised_profits;
  return { year: consolCase.year, parent: consolCase.parent, subsidiaries: [{ name: s.name, lines: s.lines, ownership: s.ownership,
    investmentAccount: s.investment_account, consideration: s.consideration, nciAtAcquisition: s.nci_at_acquisition,
    equityAtAcquisition: s.equity_at_acquisition }], intraGroupBalances: consolCase.intra_group_balances,
  intraGroupTransactions: consolCase.intra_group_transactions, unrealisedProfits: [{ seller: u.seller, buyer: u.buyer,
    inventoryAccount: u.inventory_account, costOfSalesAccount: u.cost_of_sales_account, profit: u.profit,
    incomeTaxAccount: u.income_tax_account, deferredTaxAccount: u.deferred_tax_account }], taxRate: consolCase.tax_rate,
  acquiredInPeriod: false, fairValueAdjustments: false, previouslyHeldInterest: false, ownershipChanged: false, intraGroupDividends: false };
})();
const consolSub = (change) => ({ ...consolArgs, subsidiaries: [{ ...consolArgs.subsidiaries[0], ...change }] });
const consolUnrealised = (change) => ({ ...consolArgs, unrealisedProfits: [{ ...consolArgs.unrealisedProfits[0], ...change }] });

test('the consolidation eliminations tool returns the page function\'s result for AA\'s C1', async () => {
  const r = await tools['consolidation-eliminations'].execute(consolArgs);
  assert.deepEqual(r, { ...calculate.consolidationEliminations(consolCase), currency: 'AUD',
    source: 'https://duguid.com.au/tools/business-calculators/consolidation-eliminations/' });
  assert.deepEqual([r.amounts.goodwill, r.amounts.profit_attributable_to_non_controlling_interests, r.amounts.non_controlling_interests,
    r.journals.length], ['20000.00', '4900.00', '26900.00', 5]);
});

// Every declared input is read: a change to it moves the result or is refused.
test('every consolidation eliminations tool input changes the result or is refused', async () => {
  const tool = tools['consolidation-eliminations'];
  const base = JSON.stringify(await tool.execute(consolArgs));
  const p = consolArgs.parent;
  const s = consolArgs.subsidiaries[0];
  const changed = {
    year: { ...consolArgs, year: '2024-25' },
    parent: { ...consolArgs, parent: { ...p, name: 'Q Ltd' } },
    subsidiaries: { ...consolArgs, subsidiaries: [consolArgs.subsidiaries[0], { ...consolArgs.subsidiaries[0], name: 'T Ltd' }] },
    'subsidiaries.name': consolSub({ name: 'T Ltd' }),
    'subsidiaries.lines': consolSub({ lines: s.lines.map((l) => (l.account === 'Cash' ? { ...l, account: 'Bank' } : l)) }),
    'subsidiaries.ownership': consolSub({ ownership: '0.75' }),
    'subsidiaries.investmentAccount': consolSub({ investmentAccount: 'Cash' }),
    'subsidiaries.consideration': consolSub({ consideration: '79999.99' }),
    'subsidiaries.nciAtAcquisition': consolSub({ nciAtAcquisition: '20000.01' }),
    'subsidiaries.equityAtAcquisition': consolSub({ equityAtAcquisition: s.equityAtAcquisition.map((e, i) => (i ? e : { ...e, amount: '59999.99' })) }),
    intraGroupBalances: { ...consolArgs, intraGroupBalances: [] },
    intraGroupTransactions: { ...consolArgs, intraGroupTransactions: [] },
    unrealisedProfits: { ...consolArgs, unrealisedProfits: [] },
    'unrealisedProfits.seller': consolUnrealised({ seller: 'P Ltd' }),
    'unrealisedProfits.buyer': consolUnrealised({ buyer: 'S Ltd' }),
    'unrealisedProfits.inventoryAccount': consolUnrealised({ inventoryAccount: 'Cash' }),
    'unrealisedProfits.costOfSalesAccount': consolUnrealised({ costOfSalesAccount: 'Sales' }),
    'unrealisedProfits.profit': consolUnrealised({ profit: '5000.01' }),
    'unrealisedProfits.incomeTaxAccount': consolUnrealised({ incomeTaxAccount: 'Tax on profit' }),
    'unrealisedProfits.deferredTaxAccount': consolUnrealised({ deferredTaxAccount: 'DTA' }),
    taxRate: { ...consolArgs, taxRate: '0.25' },
    acquiredInPeriod: { ...consolArgs, acquiredInPeriod: true },
    fairValueAdjustments: { ...consolArgs, fairValueAdjustments: true },
    previouslyHeldInterest: { ...consolArgs, previouslyHeldInterest: true },
    ownershipChanged: { ...consolArgs, ownershipChanged: true },
    intraGroupDividends: { ...consolArgs, intraGroupDividends: true },
    scopeConfirmed: { ...consolArgs, scopeConfirmed: false },
  };
  const schema = tool.inputSchema.properties;
  const declared = [...Object.keys(schema), ...['subsidiaries', 'unrealisedProfits'].flatMap((list) =>
    Object.keys(schema[list].items.properties).map((key) => `${list}.${key}`))];
  assert.deepEqual(Object.keys(changed).sort(), declared.sort());
  for (const [key, input] of Object.entries(changed)) {
    const out = await tool.execute(input).then((r) => JSON.stringify(r), (e) => `refused: ${e.message}`);
    assert.notEqual(out, base, key);
  }
});

// An agent's arguments are arbitrary JSON: each malformed, missing, null, wrong-typed, out-of-range or unknown one is
// refused with a plain Error naming what is wrong, never a TypeError from inside the calculator.
test('the consolidation eliminations tool refuses every malformed argument with a plain message', async () => {
  const tool = tools['consolidation-eliminations'];
  const [s] = consolArgs.subsidiaries;
  const [line] = consolArgs.parent.lines;
  const parentLine = (change) => ({ ...consolArgs, parent: { ...consolArgs.parent, lines: [{ ...line, ...change }, ...consolArgs.parent.lines.slice(1)] } });
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], ['consol', /input must be an object/], [7, /input must be an object/],
    [{}, /year is required/], [{ ...consolArgs, extra: 1 }, /extra is not an input/],
    [JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(consolArgs).slice(1)}`), /__proto__ is not an input/],
    ...Object.keys(consolArgs).map((key) => [without(consolArgs, key), new RegExp(`${key} is required`)]),
    ...[null, 7, '2019-20', '2027-28', '', true, []].map((value) => [{ ...consolArgs, year: value }, /year does not match/]),
    ...[null, 'P Ltd', [], 7].map((value) => [{ ...consolArgs, parent: value }, /parent must be an object/]),
    [{ ...consolArgs, parent: { ...consolArgs.parent, extra: 1 } }, /extra is not an input/],
    ...['', '   ', 'x'.repeat(201)].map((value) => [{ ...consolArgs, parent: { ...consolArgs.parent, name: value } }, /parent name: must be text of 1 to 200|name does not match/]),
    [{ ...consolArgs, parent: { ...consolArgs.parent, name: 7 } }, /name does not match/],
    ...[null, {}, 'lines', Array.from({ length: 501 }, () => line)].map((value) =>
      [{ ...consolArgs, parent: { ...consolArgs.parent, lines: value } }, /lines must be a list of at most 500/]),
    [{ ...consolArgs, parent: { ...consolArgs.parent, lines: [] } }, /P Ltd: lines must be a list of 1 to 500 lines/],
    ...[null, [], 'line', 7].map((value) => [{ ...consolArgs, parent: { ...consolArgs.parent, lines: [value] } }, /lines must be an object/]),
    ...['account', 'class', 'amount'].map((key) => [parentLine({ [key]: undefined }), new RegExp(`${key} (is required|does not match)`)]),
    ...[null, 'cash', ''].map((value) => [parentLine({ class: value }), /class does not match/]),
    ...[null, 46000, 'NaN', 'Infinity', '1e3', '46000.001', '99999999999999', ' 46000', '--1'].map((value) =>
      [parentLine({ amount: value }), /amount does not match/]),
    [parentLine({ amount: '46000.01' }), /assets and expenses must equal liabilities, equity and income/],
    ...[null, {}, 'S Ltd', Array.from({ length: 21 }, (_, i) => ({ ...s, name: `S${i}` }))].map((value) =>
      [{ ...consolArgs, subsidiaries: value }, /subsidiaries must be a list of at most 20/]),
    [{ ...consolArgs, subsidiaries: [] }, /subsidiaries must be a list of 1 to 20 entries/],
    ...Object.keys(s).map((key) => [{ ...consolArgs, subsidiaries: [without(s, key)] }, new RegExp(`${key} is required`)]),
    ...[null, 0.8, '-0.8', '1.5', '0.8.0', ''].map((value) => [consolSub({ ownership: value }), /ownership does not match/]),
    ...['0', '0.0', '0.8000001'].map((value) => [consolSub({ ownership: value }), /ownership must be a decimal fraction above 0 and at most 1, at most 6 places/]),
    [consolSub({ ownership: '1' }), /nciAtAcquisition must be nil for a wholly owned subsidiary/],
    ...['consideration', 'nciAtAcquisition'].flatMap((key) => [null, 1, '-1', '1.001', 'NaN']
      .map((value) => [consolSub({ [key]: value }), new RegExp(`${key} does not match`)])),
    [consolSub({ equityAtAcquisition: [] }), /equityAtAcquisition must be a list of 1 to 500 entries/],
    [consolSub({ investmentAccount: 'Nope' }), /P Ltd has no asset line Nope/],
    [consolSub({ consideration: '59999.99' }), /bargain purchase/],
    [consolSub({ name: 'P Ltd' }), /P Ltd names 2 entities/],
    ...['intraGroupBalances', 'intraGroupTransactions', 'unrealisedProfits'].flatMap((key) => [null, {}, 'none', 7]
      .map((value) => [{ ...consolArgs, [key]: value }, new RegExp(`${key} must be a list of at most 500`)])),
    [{ ...consolArgs, intraGroupBalances: [{ ...consolArgs.intraGroupBalances[0], receivable: { entity: 'Q', account: 'x' } }] },
      /Q is not the parent or a subsidiary given/],
    [{ ...consolArgs, intraGroupBalances: [{ ...consolArgs.intraGroupBalances[0], amount: '0' }] }, /needs 2 different entities and an amount above nil/],
    [{ ...consolArgs, intraGroupBalances: [{ ...consolArgs.intraGroupBalances[0], receivable: null }] }, /receivable must be an object/],
    ...Object.keys(consolArgs.unrealisedProfits[0]).map((key) =>
      [{ ...consolArgs, unrealisedProfits: [without(consolArgs.unrealisedProfits[0], key)] }, new RegExp(`${key} is required`)]),
    ...[null, 0.3, '1', '1.5', '-0.3', ''].map((value) => [{ ...consolArgs, taxRate: value }, /taxRate does not match|taxRate must be a decimal fraction/]),
    [{ ...consolArgs, taxRate: '0.3000001' }, /taxRate must be a decimal fraction from 0 up to but not including 1, at most 6 places/],
    ...['acquiredInPeriod', 'fairValueAdjustments', 'previouslyHeldInterest', 'ownershipChanged', 'intraGroupDividends', 'scopeConfirmed']
      .flatMap((key) => [null, 'false', 0, 1].map((value) => [{ ...consolArgs, [key]: value }, new RegExp(`${key} must be true or false`)])),
    [{ ...consolArgs, scopeConfirmed: false }, /scope/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)?.slice(0, 200)} was not refused`);
    assert.equal(error.constructor, Error, `${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input)?.slice(0, 200));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input)?.slice(0, 200));
  }
  assert.equal(Object.prototype.polluted, undefined);
});

// ITAA 1997 ss 820-35, 820-50 to 820-56 and 820-427A (compilation 268, C2026C00471), read 30 November 2026.
const tcCall = { year: '2025-26', test: 'fixed_ratio', entityClass: 'general_class_investor', specialPurposeEntity: false,
  outwardInvestorOnly: false, associateInclusiveDebtDeductions: '5000000.00', debtDeductions: [{ label: 'Interest', amount: '5000000.00' }],
  interestAndEquivalentIncome: '1000000.00', taxableIncome: '0.00', division4043Deductions: '2000000.00', excessTaxEbitdaAmount: '4000000.00' };
const tcDefined = (input) => JSON.parse(JSON.stringify(input));
const tcGroup = tcDefined({ ...tcCall, test: 'group_ratio', excessTaxEbitdaAmount: undefined, grGroupNetThirdPartyInterestExpense: '30000000.00',
  grGroupNetProfit: '80000000.00', grGroupAdjustedNetThirdPartyInterestExpense: '20000000.00', grGroupDepreciationAndAmortisation: '5000000.00' });
const tcThird = { year: '2025-26', test: 'third_party_debt', entityClass: 'general_class_investor', specialPurposeEntity: false,
  outwardInvestorOnly: false, associateInclusiveDebtDeductions: '4500000.00', debtDeductions: [{ label: 'Bank', amount: '3500000.00', thirdParty: true },
    { label: 'Related', amount: '1000000.00', thirdParty: false }] };

test('the thin capitalisation tool works the page example and the other 2 tests', async () => {
  const tool = tools['thin-capitalisation'];
  const r = await tool.execute(tcCall);
  assert.deepEqual([r.amounts.total_disallowed_amount, r.amounts.tax_ebitda, r.exemption, r.currency, r.source],
    ['1000000.00', '10000000.00', null, 'AUD', 'https://duguid.com.au/tools/business-calculators/thin-capitalisation/']);
  const group = await tool.execute(tcGroup);
  assert.deepEqual([group.rates.group_ratio.slice(0, 12), group.amounts.group_ratio_earnings_limit], ['0.2857142857', '1714285.71']);
  const third = await tool.execute(tcThird);
  assert.deepEqual(third.debt_deductions.map((d) => d.disallowed), ['777777.78', '222222.22']);
});

// Every input the schema declares reaches the calculation: given on a call that does not have it, or changed, it changes
// the result or is refused, never silently dropped.
test('each thin capitalisation tool input changes the result or is refused', async () => {
  const tool = tools['thin-capitalisation'];
  const run = (input) => tool.execute(tcDefined(input)).then((r) => JSON.stringify(r), (e) => `refused: ${e.message}`);
  const changes = {
    year: [tcCall, '2026-27'], test: [tcCall, 'third_party_debt'], entityClass: [tcCall, 'not_covered'], specialPurposeEntity: [tcCall, true],
    outwardInvestorOnly: [tcCall, true], associateInclusiveDebtDeductions: [tcCall, '2000000.00'],
    debtDeductions: [tcCall, [{ label: 'Loan', amount: '5000000.00' }]], interestAndEquivalentIncome: [tcCall, '0.00'], taxableIncome: [tcCall, '-1.00'],
    division4043Deductions: [tcCall, '0.00'], frankingCredits: [tcCall, '1.00'], associateDividends: [tcCall, '1.00'], rdNotionalDeductions: [tcCall, '1.00'],
    forestryDeductions: [tcCall, '1.00'], section70120Deductions: [tcCall, '1.00'], excessTaxEbitdaAmount: [tcCall, '0.00'],
    frtDisallowedAmounts: [{ ...tcCall, taxableIncome: '10000000.00' }, [{ year: '2024-25', amount: '1.00', available: true }]],
    averageAustralianAssets: [tcCall, '1.00'], averageTotalAssets: [tcCall, '1.00'],
    grGroupNetThirdPartyInterestExpense: [tcGroup, '1.00'], grGroupNetProfit: [tcGroup, '1.00'], grGroupAdjustedNetThirdPartyInterestExpense: [tcGroup, '1.00'],
    grGroupDepreciationAndAmortisation: [tcGroup, '1.00'], grGroupNegativeMemberEbitda: [tcGroup, ['-1.00']], scopeConfirmed: [tcCall, false],
  };
  assert.deepEqual(Object.keys(changes).sort(), Object.keys(tool.inputSchema.properties).sort());
  for (const [key, [base, value]] of Object.entries(changes)) {
    assert.notEqual(await run({ ...base, [key]: value }), await run(base), key);
  }
  assert.match(await run({ ...tcCall, debtDeductions: [{ label: 'Loan', amount: '5000000.00' }] }), /"label":"Loan"/);
  assert.match(await run({ ...tcThird, debtDeductions: [{ ...tcThird.debtDeductions[0], thirdParty: false }, tcThird.debtDeductions[1]] }),
    /"total_disallowed_amount":"4500000.00"/);
});

// s 820-37(1): an outward investor only whose average Australian assets, associates' included, are at least 90% of its
// average total assets is exempt; ss 820-52, 820-56 and 820-60 qualify the inputs the descriptions name.
test('the thin capitalisation tool works s 820-37 and describes each input as the Act and the engine do', async () => {
  const tool = tools['thin-capitalisation'];
  const exempt = await tool.execute(tcDefined({ ...tcCall, outwardInvestorOnly: true, averageAustralianAssets: '90000000.00',
    averageTotalAssets: '100000000.00' }));
  assert.match(exempt.exemption, /^s 820-37\(1\)/);
  assert.deepEqual([exempt.australian_assets_ratio, exempt.amounts.total_disallowed_amount], ['0.9', '0.00']);
  assert.equal(tool.description.split('General information only, not advice.').length, 2);
  const said = (key) => tool.inputSchema.properties[key].description;
  assert.match(said('taxableIncome'), /disregarding Division 820 other than Subdivision 820-EAA \(s 820-52\(1\)\(a\)\) and, for a corporate tax entity, with every earlier year's tax loss deducted \(s 820-52\(1A\)\)/);
  assert.match(said('division4043Deductions'), /other than deductions for the entire amount of an expense/);
  assert.match(said('forestryDeductions'), /forestry establishment and preparation costs, other than for clearing native forests/);
  assert.match(said('excessTaxEbitdaAmount'), /from controlled entities in each of which the entity holds a TC direct control interest of 50% or more/);
  assert.match(said('frtDisallowedAmounts'), /not yet applied under s 820-56/);
  assert.doesNotMatch(JSON.stringify(tool.inputSchema), /from associates/);
  for (const key of ['grGroupNetThirdPartyInterestExpense', 'grGroupDepreciationAndAmortisation']) {
    assert.doesNotMatch(said(key), /negative allowed/, key);
    await assert.rejects(tool.execute(tcDefined({ ...tcGroup, [key]: '-1.00' })), new RegExp(key), key);
  }
});

// An agent's arguments are arbitrary JSON: each malformed, missing, wrong-typed or unknown one, and each input the chosen
// test does not use, is refused with a plain Error naming what is wrong.
test('the thin capitalisation tool refuses every malformed or unused argument with a plain message', async () => {
  const tool = tools['thin-capitalisation'];
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], [7, /input must be an object/],
    [{ ...tcCall, extra: 1 }, /extra is not an input/],
    [JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(tcCall).slice(1)}`), /__proto__ is not an input/],
    ...['year', 'test', 'entityClass', 'specialPurposeEntity', 'outwardInvestorOnly', 'associateInclusiveDebtDeductions', 'debtDeductions']
      .map((key) => [without(tcCall, key), new RegExp(`${key} is required`)]),
    ...['year', 'test', 'entityClass'].flatMap((key) => [null, 7, 'other', ''].map((value) => [{ ...tcCall, [key]: value }, new RegExp(`${key} does not match`)])),
    [{ ...tcCall, test: 'maximum_allowable_debt' }, /test does not match/],
    [{ ...tcCall, entityClass: 'authorised_deposit_taking_institution' }, /entityClass does not match/],
    ...['specialPurposeEntity', 'outwardInvestorOnly', 'scopeConfirmed'].flatMap((key) => [null, 'true', 1]
      .map((value) => [{ ...tcCall, [key]: value }, new RegExp(`${key} must be true or false`)])),
    ...['associateInclusiveDebtDeductions', 'interestAndEquivalentIncome'].flatMap((key) => [null, 5, '-1.00', 'NaN', '1e3', '1.001', '99999999999999']
      .map((value) => [{ ...tcCall, [key]: value }, new RegExp(`${key} does not match`)])),
    ...[null, 0, 'NaN', '1.001', '--1'].map((value) => [{ ...tcCall, taxableIncome: value }, /taxableIncome does not match/]),
    [{ ...tcCall, debtDeductions: [] }, /debtDeductions must be a list of 1 to 200/],
    [{ ...tcCall, debtDeductions: [{ amount: '1.00' }] }, /label is required/],
    [{ ...tcCall, debtDeductions: [{ label: ' ', amount: '1.00' }] }, /needs a label/],
    [{ ...tcCall, debtDeductions: [{ label: 'Loan', amount: '1.00', thirdParty: true }] }, /thirdParty is not used here/],
    [{ ...tcThird, debtDeductions: [{ label: 'Loan', amount: '4500000.00' }] }, /every debt deduction needs thirdParty/],
    [{ ...tcThird, taxableIncome: '0.00' }, /taxableIncome is not used here/],
    [{ ...tcCall, grGroupNetProfit: '1.00' }, /grGroupNetProfit is not used here/],
    [{ ...tcGroup, excessTaxEbitdaAmount: '1.00' }, /excessTaxEbitdaAmount is not used here/],
    [{ ...tcCall, averageTotalAssets: '1.00' }, /averageAustralianAssets and averageTotalAssets is not used here/],
    [{ ...tcCall, outwardInvestorOnly: true }, /averageAustralianAssets and averageTotalAssets are needed/],
    [without(tcCall, 'interestAndEquivalentIncome'), /interestAndEquivalentIncome is needed/],
    [{ ...tcGroup, grGroupNetProfit: '-30000000.00' }, /GR group EBITDA is nil or less/],
    [{ ...tcGroup, grGroupNetThirdPartyInterestExpense: '-1.00' }, /grGroupNetThirdPartyInterestExpense does not match its description/],
    [{ ...tcCall, frtDisallowedAmounts: [{ year: '2025-26', amount: '1.00', available: true }] }, /is not one of the 15 income years/],
    [{ ...tcCall, associateInclusiveDebtDeductions: '50.00', debtDeductions: [{ label: 'Loan', amount: '50.00' }],
      frtDisallowedAmounts: [{ year: '2024-25', amount: '1.00', available: true }] }, /not settled/],
    [{ ...tcCall, associateInclusiveDebtDeductions: '1.00' }, /cannot be less than their total/],
    [{ ...tcCall, scopeConfirmed: false }, /scope/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)?.slice(0, 200)} was not refused`);
    assert.equal(error.constructor, Error, `${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input)?.slice(0, 200));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input)?.slice(0, 200));
  }
  assert.equal(Object.prototype.polluted, undefined);
});

// ITAA 1997 Subdivisions 820-B to 820-E (compilation 268, C2026C00471, and C2026A00061), read 2 December 2026.
const tcFinGlm = {
  scopeConfirmed: true, year: '2025-26', test: 'maximum_allowable_debt', entityClass: 'outward_investing_financial_entity',
  specialPurposeEntity: false, outwardInvestorOnly: false, associateInclusiveDebtDeductions: '50000000.00',
  debtDeductions: [{ label: 'Bonds', amount: '8000000.00' }, { label: 'Loan', amount: '800000.00' }],
  wholeYear: true, inwardInvestmentVehicle: false, averageDebtCapital: '110000000.00',
  averageAssociateEntityDebt: '5000000.00', averageControlledForeignEntityDebt: '9000000.00',
  averageBorrowedSecuritiesAmount: '0.00', averageCostFreeDebtCapital: '0.00', averageAssets: '160000000.00',
  averageExcludedEquityInterests: '5000000.00', averageAssociateEntityEquity: '5000000.00',
  averageControlledForeignEntityEquity: '6000000.00', averageNonDebtLiabilities: '5000000.00',
  averageZeroCapitalAmount: '4000000.00', averageAssociateEntityExcessAmount: '0.00',
  averageOnLentAmount: '35000000.00', averageWorldwideDebt: '120000000.00', averageWorldwideEquity: '40000000.00',
};
const tcFinVehicle = tcDefined({ ...tcFinGlm, inwardInvestmentVehicle: true, averageWorldwideDebt: undefined, averageWorldwideEquity: undefined,
  averageAssets: '140000000.00', averageZeroCapitalAmount: '5000000.00',
  statementWorldwideDebt: '90000000.00', statementWorldwideEquity: '30000000.00',
  statementWorldwideAssets: '120000000.00', statementAverageAustralianAssets: '60000000.00', auditedConsolidatedStatements: true });
const tcFinInward = tcDefined({ ...tcFinVehicle, entityClass: 'inward_investing_financial_entity', inwardInvestmentVehicle: false,
  debtDeductions: [{ label: 'Loan', amount: '6000000.00' }],
  averageControlledForeignEntityDebt: undefined, averageControlledForeignEntityEquity: undefined,
  averageAssets: '120000000.00', averageDebtCapital: '90000000.00', averagePeAssociateEntityDebt: '10000000.00',
  averageAssociateEntityEquity: '2000000.00', averageNonDebtLiabilities: '3000000.00',
  statementWorldwideAssets: '200000000.00', statementAverageAustralianAssets: '100000000.00', auditedConsolidatedStatements: false });
const tcAdiOut = {
  scopeConfirmed: true, year: '2025-26', test: 'minimum_capital_amount', entityClass: 'outward_investing_adi',
  specialPurposeEntity: false, outwardInvestorOnly: false, associateInclusiveDebtDeductions: '50000000.00',
  debtDeductions: [{ label: 'Deposits', amount: '10000000.00' }], wholeYear: true,
  foreignControlledAustralianEntity: false, averageDebtCapital: '200000000.00', averageAdiEquityCapital: '10000000.00',
  averageControlledForeignEntityEquity: '0.00', averageRiskWeightedAssets: '150000000.00',
  averageTier1PrudentialCapitalDeductions: '2000000.00', worldwideCapitalRiskWeightedAssets: '150000000.00',
  worldwideCapitalTier1PrudentialCapitalDeductions: '2000000.00', groupAverageTier1Capital: '14000000.00',
  groupAverageRiskWeightedAssets: '160000000.00', armLengthCapitalAmount: '12000000.00',
};
const tcAdiIn = {
  scopeConfirmed: true, year: '2025-26', test: 'minimum_capital_amount', entityClass: 'inward_investing_adi',
  specialPurposeEntity: false, outwardInvestorOnly: false, associateInclusiveDebtDeductions: '50000000.00',
  debtDeductions: [{ label: 'Branch funding', amount: '5000000.00' }], wholeYear: true,
  averageDebtCapital: '100000000.00', averageAdiEquityCapital: '8000000.00',
  averageInterestFreePeLoans: '200000.00', averageRiskWeightedAssets: '140000000.00', armLengthCapitalAmount: '9000000.00',
};
const tcFinThird = {
  scopeConfirmed: true, year: '2025-26', test: 'third_party_debt', entityClass: 'outward_investing_financial_entity',
  specialPurposeEntity: false, outwardInvestorOnly: false, associateInclusiveDebtDeductions: '4000000.00',
  debtDeductions: [{ label: 'Bank', amount: '3000000.00', thirdParty: true }, { label: 'Associate', amount: '1000000.00', thirdParty: false }],
  wholeYear: true,
};

test('the thin capitalisation financial and ADI tool works all 4 classes, third party debt and exemptions', async () => {
  const tool = tools['thin-capitalisation-financial-adi'];
  const glm = await tool.execute(tcFinGlm);
  assert.deepEqual([glm.amounts.total_disallowed_amount, glm.amounts.maximum_allowable_debt, glm.exemption, glm.currency, glm.source],
    ['100000.00', '94750000.00', null, 'AUD', 'https://duguid.com.au/tools/business-calculators/thin-capitalisation-financial-adi/']);
  const veh = await tool.execute(tcFinVehicle);
  assert.deepEqual([veh.amounts.worldwide_gearing_debt_amount, veh.rates.australian_assets_share], ['80000000.00', '0.5']);
  const inv = await tool.execute(tcFinInward);
  assert.deepEqual([inv.amounts.total_disallowed_amount, inv.amounts.safe_harbour_debt_amount], ['333333.33', '75000000.00']);
  const third = await tool.execute(tcFinThird);
  assert.deepEqual([third.amounts.third_party_earnings_limit, third.amounts.total_disallowed_amount], ['3000000.00', '1000000.00']);
  const adiOut = await tool.execute(tcAdiOut);
  assert.deepEqual([adiOut.amounts.safe_harbour_capital_amount, adiOut.amounts.total_disallowed_amount], ['11000000.00', '50000.00']);
  const adiIn = await tool.execute(tcAdiIn);
  assert.deepEqual([adiIn.amounts.average_equity_capital, adiIn.amounts.total_disallowed_amount], ['8200000.00', '10000.00']);
  const exempt = await tool.execute({ ...tcAdiOut, outwardInvestorOnly: true, averageAustralianAssets: '90000000.00', averageTotalAssets: '100000000.00' });
  assert.match(exempt.exemption, /^s 820-37\(1\)/);
  assert.deepEqual([exempt.australian_assets_ratio, exempt.amounts.total_disallowed_amount], ['0.9', '0.00']);
  assert.equal(adiOut.rates.worldwide_group_capital_ratio, '0.0875');
  const unaudited = { ...tcFinInward, auditedConsolidatedStatements: false };
  for (const k of ['statementWorldwideDebt', 'statementWorldwideEquity', 'statementWorldwideAssets', 'statementAverageAustralianAssets']) delete unaudited[k];
  const bare = await tool.execute(unaudited);
  assert.deepEqual([bare.amounts.total_disallowed_amount, bare.amounts.worldwide_gearing_debt_amount], ['333333.33', undefined]);
  await assert.rejects(tool.execute({ ...tcFinGlm, outwardInvestorOnly: true, averageAustralianAssets: '90000000.00', averageTotalAssets: '100000000.00',
    inwardInvestmentVehicle: true }), /820-37\(1\)\(b\) and 820-185\(2\)/);
});

test('each thin capitalisation financial and ADI tool input changes the result or is refused', async () => {
  const tool = tools['thin-capitalisation-financial-adi'];
  const run = (input) => tool.execute(tcDefined(input)).then((r) => JSON.stringify(r), (e) => `refused: ${e.message}`);
  const changes = {
    year: [tcFinGlm, '2026-27'],
    test: [tcFinGlm, 'third_party_debt'],
    entityClass: [tcFinGlm, 'inward_investing_financial_entity'],
    specialPurposeEntity: [tcFinGlm, true],
    outwardInvestorOnly: [tcFinGlm, true],
    averageAustralianAssets: [tcFinGlm, '1.00'],
    averageTotalAssets: [tcFinGlm, '1.00'],
    associateInclusiveDebtDeductions: [tcFinGlm, '2000000.00'],
    debtDeductions: [tcFinGlm, [{ label: 'Bonds', amount: '8000000.00' }]],
    wholeYear: [tcFinGlm, false],
    inwardInvestmentVehicle: [tcFinGlm, true],
    foreignControlledAustralianEntity: [tcAdiOut, true],
    averageDebtCapital: [tcFinGlm, '108750000.00'],
    averageAssociateEntityDebt: [tcFinGlm, '1.00'],
    averagePeAssociateEntityDebt: [tcFinInward, '1.00'],
    averageControlledForeignEntityDebt: [tcFinGlm, '1.00'],
    averageBorrowedSecuritiesAmount: [tcFinGlm, '1.00'],
    averageCostFreeDebtCapital: [tcFinGlm, '1.00'],
    averageAssets: [tcFinGlm, '159000000.00'],
    averageExcludedEquityInterests: [tcFinGlm, '1.00'],
    averageAssociateEntityEquity: [tcFinGlm, '1.00'],
    averageControlledForeignEntityEquity: [tcFinGlm, '1.00'],
    averageNonDebtLiabilities: [tcFinGlm, '1.00'],
    averageZeroCapitalAmount: [tcFinGlm, '1.00'],
    averageAssociateEntityExcessAmount: [tcFinGlm, '1.00'],
    averageOnLentAmount: [tcFinGlm, '1.00'],
    averageWorldwideDebt: [tcFinGlm, '1.00'],
    averageWorldwideEquity: [tcFinGlm, '0.00'],
    statementWorldwideDebt: [tcFinVehicle, '1.00'],
    statementWorldwideEquity: [tcFinVehicle, '-1.00'],
    statementWorldwideAssets: [tcFinVehicle, '0.00'],
    statementAverageAustralianAssets: [tcFinVehicle, '60000000.01'],
    auditedConsolidatedStatements: [tcFinVehicle, false],
    averageAdiEquityCapital: [tcAdiOut, '11000000.00'],
    averageInterestFreePeLoans: [tcAdiIn, '1.00'],
    averageRiskWeightedAssets: [tcAdiOut, '1.00'],
    averageTier1PrudentialCapitalDeductions: [tcAdiOut, '1.00'],
    worldwideCapitalRiskWeightedAssets: [tcAdiOut, '1.00'],
    worldwideCapitalTier1PrudentialCapitalDeductions: [tcAdiOut, '1.00'],
    groupAverageTier1Capital: [tcAdiOut, '1.00'],
    groupAverageRiskWeightedAssets: [tcAdiOut, '1.00'],
    armLengthCapitalAmount: [tcAdiOut, '9000000.00'],
    scopeConfirmed: [tcFinGlm, false],
  };
  assert.deepEqual(Object.keys(changes).sort(), Object.keys(tool.inputSchema.properties).sort());
  for (const [key, [base, value]] of Object.entries(changes)) {
    assert.notEqual(await run({ ...base, [key]: value }), await run(base), key);
  }
  assert.match(await run({ ...tcFinThird, debtDeductions: [{ label: 'Bank', amount: '3000000.00', thirdParty: false }, tcFinThird.debtDeductions[1]] }),
    /"total_disallowed_amount":"4000000.00"/);
});

test('the thin capitalisation financial and ADI tool refuses malformed, wrong-class or unused arguments', async () => {
  const tool = tools['thin-capitalisation-financial-adi'];
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], [7, /input must be an object/],
    [{ ...tcFinGlm, extra: 1 }, /extra is not an input/],
    [JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(tcFinGlm).slice(1)}`), /__proto__ is not an input/],
    ...['year', 'test', 'entityClass', 'specialPurposeEntity', 'outwardInvestorOnly', 'associateInclusiveDebtDeductions', 'debtDeductions', 'scopeConfirmed']
      .map((key) => [without(tcFinGlm, key), new RegExp(`${key} is required`)]),
    [{ ...tcFinGlm, entityClass: 'general_class_investor' }, /entityClass does not match/],
    [{ ...tcFinGlm, test: 'fixed_ratio' }, /test does not match/],
    [{ ...tcAdiOut, test: 'third_party_debt' }, /An ADI is tested by its minimum capital amount/],
    [{ ...tcFinGlm, wholeYear: false }, /ss 820-120, 820-225, 820-330 or 820-420/],
    [{ ...tcFinGlm, scopeConfirmed: false }, /scope/],
    [without(tcFinGlm, 'averageWorldwideDebt'), /averageWorldwideDebt is needed/],
    [{ ...tcAdiOut, armLengthCapitalAmount: undefined }, /s 820-315/],
    [{ ...tcAdiIn, outwardInvestorOnly: true }, /cannot be true for an inward investing entity/],
    [{ ...tcFinThird, averageAssets: '1.00' }, /averageAssets is not used here/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)?.slice(0, 200)} was not refused`);
    assert.equal(error.constructor, Error, `${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input)?.slice(0, 200));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input)?.slice(0, 200));
  }
  assert.equal(Object.prototype.polluted, undefined);
});

// F2017L01274 ss 4 to 7, F2025L01055 s 7 and F2026L01275 s 7, read 30 November 2026; the ATO's worked examples (Carlo, Valda, Anil), with Anil's 2015 facts moved to 2026.
const samCall = { method: 'business_norms', year: '2025-26', taxPeriodStart: '2025-07-01', taxPeriodEnd: '2025-09-30', tradingStockPurchases: '95000.00',
  totalSales: '120000.00', retailerType: 'hot_bread_shop', eligibility: { samePremisesTaxableAndGstFreeFood: true, samTurnover: '600000.00',
    adequatePointOfSaleEquipment: false, retailerTypeDefinitionMet: true } };
const restaurantFacts = { registeredThroughout: true, restaurantCafeOrCatering: true, gstTurnover: '900000.00' };
const snapshotFacts = { samePremisesTaxableAndGstFreeFood: true, samTurnover: '600000.00', adequatePointOfSaleEquipment: false };

test('the food retailer tool works the page example and reads every input it is given', async () => {
  const tool = tools['gst-food-retailer'];
  // Each input taken on the consideration basis says so, as the page's labels do.
  const props = tool.inputSchema.properties;
  assert.match(props.tradingStockPurchases.description, /, GST included \(total consideration, F2025L01055 s 7\(1\) and F2026L01275 s 7 step 1\)/);
  assert.match(props.totalSales.description, /GST included for supermarket_sales_percentage \(F2025L01055 s 7\(1\) step 3\)/);
  for (const name of ['purchasesSample', 'firstTaxPeriodSample']) {
    assert.equal(props[name].properties.total.description, 'All trading stock purchases in the sample, GST included, more than nil in AUD.');
  }
  assert.doesNotMatch(props.salesSample.properties.total.description, /GST included/);
  const carlo = await tool.execute(samCall);
  assert.deepEqual([carlo.amounts, carlo.currency, carlo.source], [{ gst_free_sales: '60000.00', other_sales: '60000.00', gst_free_purchases: '71250.00',
    other_purchases: '23750.00' }, 'AUD', 'https://duguid.com.au/tools/business-calculators/gst-food-retailer/']);
  const valda = await tool.execute({ method: 'stock_purchases_five_percent', year: '2025-26', taxPeriodStart: '2025-07-01', taxPeriodEnd: '2025-09-30',
    tradingStockPurchases: '24000.00', totalSales: '40000.00', stockRole: 'reseller', gstFreePurchases: '750.00', scopeConfirmed: true,
    eligibility: { ...snapshotFacts, projectedGstFreeAtMost5Percent: true },
    productLines: [{ gstFreePurchases: '300.00', markupPercent: '40' }, { gstFreePurchases: '450.00', markupPercent: '30' }] });
  assert.equal(valda.amounts.gst_free_sales, '1005.00');
  // A later monthly period in the half takes the first tax period's sample: 3 to 30 July 2026, $10,500 of $15,000.
  const anil = await tool.execute({ method: 'restaurant_purchases_snapshot', year: '2026-27', taxPeriodStart: '2026-11-01', taxPeriodEnd: '2026-11-30',
    tradingStockPurchases: '65000.00', eligibility: restaurantFacts,
    firstTaxPeriodSample: { start: '2026-07-03', end: '2026-07-30', gstFree: '10500.00', total: '15000.00' } });
  assert.deepEqual(anil.amounts, { gst_free_purchases: '45500.00', other_purchases: '19500.00', trading_stock_input_tax_credits: '1772.73' });
  // Trading from 1 July 2025: both samples in its first 2 months; 20,000/50,000 of $80,000 and 3,000/12,000 of $100,000.
  const opened = await tool.execute({ method: 'snapshot_two_samples', year: '2025-26', taxPeriodStart: '2025-07-01', taxPeriodEnd: '2025-09-30',
    tradingStockPurchases: '80000.00', totalSales: '100000.00', eligibility: snapshotFacts, tradingStarted: '2025-07-01',
    purchasesSample: { start: '2025-07-01', end: '2025-07-28', gstFree: '20000.00', total: '50000.00' },
    salesSample: { start: '2025-07-01', end: '2025-07-14', gstFree: '3000.00', total: '12000.00' } });
  assert.deepEqual([opened.amounts.gst_free_purchases, opened.amounts.gst_free_sales], ['32000.00', '25000.00']);
  // F2017L01274 s 5(3): PBS $40,000 + 98% of non-PBS $10,000 + 47.5% of OTC $50,000; purchases 0% and 2%.
  const pharmacy = await tool.execute({ ...samCall, retailerType: 'pharmacy', totalSales: '100000.00', tradingStockPurchases: '60000.00',
    pbsSales: '40000.00', nonPbsSales: '10000.00', otcSales: '50000.00', nonPbsPurchases: '10000.00', otcPurchases: '50000.00' });
  assert.deepEqual([pharmacy.amounts.gst_free_sales, pharmacy.amounts.gst_free_purchases], ['73550.00', '1000.00']);
  // F2017L01274 s 5(2): a converter's 22.5% and 30% of what is left after $20,000 and $18,000 of fuel and Australia Post agency.
  const rural = await tool.execute({ ...samCall, retailerType: 'rural_convenience_store', stockRole: 'converter', totalSales: '50000.00',
    tradingStockPurchases: '40000.00', fuelAndPostSales: '20000.00', fuelAndPostPurchases: '18000.00' });
  assert.deepEqual([rural.amounts.gst_free_sales, rural.amounts.gst_free_purchases], ['6750.00', '6600.00']);
  // F2025L01055 ss 6 and 7 (Anita): each supermarket fact reaches the command under its own name, as its refusal shows.
  const supermarketFacts = { registeredThroughout: true, mainlySupermarketOrConvenienceRange: true, convertedTaxableSalesUnder5Percent: true,
    gstTurnover: '1800000.00', adequatePointOfSaleEquipment: true, mainlySellsFuel: false, section7_3GoodsLeftOut: true };
  const anita = { method: 'supermarket_sales_percentage', year: '2025-26', taxPeriodStart: '2025-10-01', taxPeriodEnd: '2025-12-31',
    tradingStockPurchases: '100000.00', totalSales: '200000.00', gstFreeSales: '60000.00', eligibility: supermarketFacts };
  assert.deepEqual((await tool.execute(anita)).amounts, { gst_free_sales: '60000.00', other_sales: '140000.00', gst_free_purchases: '30000.00',
    other_purchases: '70000.00', trading_stock_input_tax_credits: '6363.64' });
  for (const [name, key] of [['mainlySupermarketOrConvenienceRange', 'mainlySupermarketOrConvenienceRange'],
    ['convertedTaxableSalesUnder5Percent', 'convertedTaxableSalesUnder5Percent'], ['mainlySellsFuel', 'mainlySellsFuel'],
    ['section7_3GoodsLeftOut', 'section_7_3_goods_left_out']]) {
    const flipped = { ...anita, eligibility: { ...supermarketFacts, [name]: !supermarketFacts[name] } };
    await assert.rejects(tool.execute(flipped), new RegExp(`not met: ${key} `), name);
  }
  // F2026L01275 s 7(d): a retailer that starts using the method on 1 October 2026 and cannot use a June to July sample takes
  // 4 weeks within the tax period. Anil's July sample is refused once methodStarted says so, and worked without it.
  const anilOctober = { method: 'restaurant_purchases_snapshot', year: '2026-27', taxPeriodStart: '2026-10-01', taxPeriodEnd: '2026-12-31',
    tradingStockPurchases: '65000.00', eligibility: restaurantFacts };
  const inPeriod = await tool.execute({ ...anilOctober, methodStarted: '2026-10-01',
    purchasesSample: { start: '2026-10-01', end: '2026-10-28', gstFree: '10500.00', total: '15000.00' } });
  assert.equal(inPeriod.amounts.trading_stock_input_tax_credits, '1772.73');
  const july = { start: '2026-07-03', end: '2026-07-30', gstFree: '10500.00', total: '15000.00' };
  assert.equal((await tool.execute({ ...anilOctober, purchasesSample: july })).amounts.trading_stock_input_tax_credits, '1772.73');
  await assert.rejects(tool.execute({ ...anilOctober, methodStarted: '2026-10-01', purchasesSample: july }),
    /must fall within 2026-10-01 to 2026-12-31/);
});

// An agent's arguments are arbitrary JSON: each malformed, missing, wrong-typed, NaN, huge or unknown one is refused with a
// plain Error naming what is wrong, and an input the chosen method does not read is refused, not ignored.
test('the food retailer tool refuses every malformed argument with a plain message', async () => {
  const tool = tools['gst-food-retailer'];
  const sample = { start: '2025-07-04', end: '2025-07-31', gstFree: '29400.00', total: '60000.00' };
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], ['sam', /input must be an object/],
    [{ ...samCall, extra: 1 }, /extra is not an input/],
    [JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(samCall).slice(1)}`), /__proto__ is not an input/],
    ...['method', 'year', 'taxPeriodStart', 'taxPeriodEnd', 'tradingStockPurchases', 'eligibility']
      .map((key) => [without(samCall, key), new RegExp(`${key} is required`)]),
    ...['method', 'year', 'retailerType', 'stockRole'].flatMap((key) => [null, 7, 'other', '']
      .map((value) => [{ ...samCall, [key]: value }, new RegExp(`${key} does not match`)])),
    ...['tradingStockPurchases', 'totalSales', 'gstFreeSales', 'pbsSales'].flatMap((key) => [null, 120000, '-1.00', 'NaN', 'Infinity', '1e3',
      '1.001', '99999999999999', ' 1'].map((value) => [{ ...samCall, [key]: value }, new RegExp(`${key} does not match`)])),
    [{ ...samCall, eligibility: { ...samCall.eligibility, samTurnover: 'NaN' } }, /samTurnover does not match/],
    [{ ...samCall, eligibility: { ...samCall.eligibility, other: true } }, /other is not an input/],
    [{ ...samCall, eligibility: { ...samCall.eligibility, samePremisesTaxableAndGstFreeFood: 'yes' } }, /must be true or false/],
    [{ ...samCall, eligibility: without(samCall.eligibility, 'samTurnover') }, /samTurnover is required/],
    [{ ...samCall, eligibility: { ...samCall.eligibility, samTurnover: '2000000.01' } }, /not met: samTurnover/],
    [{ ...samCall, eligibility: { ...samCall.eligibility, gstTurnover: '1.00' } }, /gstTurnover is not an input/],
    [{ ...samCall, taxPeriodStart: '2025-02-30' }, /taxPeriodStart/], [{ ...samCall, taxPeriodEnd: '2026-07-01' }, /within 2025-26/],
    [{ ...samCall, gstFreeSales: '1.00' }, /gstFreeSales is not an input of method business_norms/],
    [{ ...samCall, purchasesSample: sample }, /purchasesSample is not an input of method business_norms/],
    [{ ...samCall, productLines: [] }, /productLines is not an input of method business_norms/],
    ...[null, [], 'sample'].map((value) => [{ ...samCall, purchasesSample: value }, /purchasesSample/]),
    [{ ...samCall, purchasesSample: {} }, /start is required/],
    [{ ...samCall, salesSample: without(sample, 'total') }, /total is required/],
    [{ ...samCall, productLines: Array.from({ length: 51 }, () => ({ gstFreePurchases: '1.00', markupPercent: '1' })) }, /productLines must be a list of at most 50/],
    [{ ...samCall, productLines: [{ gstFreePurchases: '1.00' }] }, /markupPercent is required/],
    [{ ...samCall, tradingStarted: '1 July 2025' }, /tradingStarted does not match/],
    [{ ...samCall, scopeConfirmed: 'true' }, /scopeConfirmed must be true or false/], [{ ...samCall, scopeConfirmed: false }, /scope/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)?.slice(0, 200)} was not refused`);
    assert.equal(error.constructor, Error, `${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input)?.slice(0, 200));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input)?.slice(0, 200));
  }
  assert.equal(Object.prototype.polluted, undefined);
});

test('the age pension tool works the rate from every argument it takes', async () => {
  const tool = tools['age-pension'];
  const base = { date: '2026-10-01', relationship: 'single', homeowner: true, ordinaryIncome: '300', financialAssets: '100000', assets: '400000',
    inAustralia: true, notBlind: true, notTransitional: true, noRentAssistance: true };
  const r = await tool.execute(base);
  assert.deepEqual([r.rate, r.period, r.source], ['1036.70', '2026-27', 'https://duguid.com.au/tools/business-calculators/age-pension/']);
  assert.equal((await tool.execute({ ...base, date: '2026-06-30' })).period, '2025-26');
  assert.equal((await tool.execute({ ...base, homeowner: false })).assets_reduction, '0.00');
  assert.equal((await tool.execute({ ...base, relationship: 'couple', partnerPensioner: true })).max_rate, '933.00');
  await assert.rejects(tool.execute({ ...base, relationship: 'couple' }), /not stated: the partner also receives age pension/);
  assert.equal((await tool.execute({ ...base, ordinaryIncome: '0', financialAssets: '0', assets: '0', remoteArea: true })).rate, '1255.90');
  assert.equal((await tool.execute({ ...base, ordinaryIncome: '0', financialAssets: '0', assets: '0', quarterlyEnergySupplement: true })).rate, '1223.60');
  assert.equal((await tool.execute({ ...base, ordinaryIncome: '0', financialAssets: '0', assets: '0', pensionSupplementElection: true })).rate, '1176.10');
  assert.equal((await tool.execute({ ...base, ordinaryIncome: '0', financialAssets: '0', assets: '0', armedServicesPayment: true })).rate, '124.90');
  // The minimum rate (Social Security (Administration) Act 1999 s 43(5AA)): above nil only, and not under an election.
  const none = { ...base, ordinaryIncome: '0', financialAssets: '0' };
  const raised = await tool.execute({ ...none, assets: '740000' });
  assert.deepEqual([raised.rate_before_minimum, raised.minimum_rate, raised.rate], ['16.70', '61.60', '61.60']);
  assert.equal((await tool.execute({ ...none, assets: '745750' })).rate, '0.00');
  assert.equal((await tool.execute({ ...none, relationship: 'couple', partnerPensioner: true, assets: '1120500' })).rate, '46.40');
  assert.match(tool.description, /s 43\(5AA\), unless an election for a quarterly supplement is in force.*the minimum \$61\.60 and \$46\.40\./);
  await assert.rejects(tool.execute({ ...base, armedServicesPayment: true, rateBeforeNovember1986: true }), /s 1064\(5\)\(c\) limits the rate/);
  await assert.rejects(tool.execute({ ...base, remoteArea: true, remoteAreaChild: true }), /additional remote area allowance/);
  await assert.rejects(tool.execute({ ...base, remoteAreaChild: false }), /remoteAreaChild is an input only where remoteArea is true/);
  await assert.rejects(tool.execute({ ...base, underageDeFacto: true }), /s 1064\(4\)/);
  await assert.rejects(tool.execute({ ...base, advanceDeduction: true }), /advance deductions/);
  await assert.rejects(tool.execute({ ...base, date: '2027-03-20' }), /from 20 September 2025 to 19 March 2027/);
  await assert.rejects(tool.execute({ ...base, financialAssets: '400000.01' }), /Financial assets cannot be more than assets/);
  await assert.rejects(tool.execute({ ...base, notBlind: false }), /not stated: the person is not permanently blind/);
  await assert.rejects(tool.execute({ ...base, scopeConfirmed: false }), /scope/);
});

test('the age pension tool refuses every malformed argument with a plain message', async () => {
  const tool = tools['age-pension'];
  const good = { date: '2026-10-01', relationship: 'single', homeowner: true, ordinaryIncome: '300', financialAssets: '100000', assets: '400000',
    inAustralia: true, notBlind: true, notTransitional: true, noRentAssistance: true };
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], [{}, /date is required/], [{ ...good, extra: 1 }, /extra is not an input/],
    [{ ...good, facts: {} }, /facts is not an input/],
    ...['date', 'relationship', 'homeowner', 'ordinaryIncome', 'financialAssets', 'assets'].map((key) => [without(good, key), new RegExp(`${key} is required`)]),
    ...[null, 7, 'other', ''].map((value) => [{ ...good, relationship: value }, /relationship does not match/]),
    ...['date', 'ordinaryIncome', 'financialAssets', 'assets'].flatMap((key) => [null, 300, '-1', 'abc', [], '1e3']
      .map((value) => [{ ...good, [key]: value }, new RegExp(`${key} does not match`)])),
    ...['homeowner', 'inAustralia', 'remoteArea', 'scopeConfirmed'].flatMap((key) => [null, 'true', 1]
      .map((value) => [{ ...good, [key]: value }, new RegExp(`${key} must be true or false`)])),
    [{ ...good, date: '2026-02-30' }, /from 20 September 2025 to 19 March 2027/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)} was not refused`);
    assert.equal(error.constructor, Error, `${JSON.stringify(input)}: ${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input));
  }
});

test('the JobSeeker payment tool works the rate from every argument it takes and refuses malformed inputs', async () => {
  const tool = tools['jobseeker-payment'];
  const base = { date: '2026-10-01', situation: 'single', pharmaceuticalAllowance: false, ordinaryIncome: '400',
    partner: 'none', partnerIncome: '0', scopeConfirmed: true, qualified: true, noWorkingCredit: true, noRentAssistance: true,
    assetsWithinLimit: true, noAdjustments: true, energyFortnightly: true };
  const r = await tool.execute(base);
  assert.deepEqual([r.rate, r.period, r.source], ['694.30', '2026-27', 'https://duguid.com.au/tools/business-calculators/jobseeker-payment/']);
  assert.equal((await tool.execute({ ...base, date: '2026-09-19', ordinaryIncome: '0' })).max_rate, '817.50');
  assert.equal((await tool.execute({ ...base, situation: 'single_principal_carer', pharmaceuticalAllowance: true })).rate, '799.80');
  assert.equal((await tool.execute({ ...base, situation: 'partnered', partner: 'not_receiving', ordinaryIncome: '0', partnerIncome: '1540' })).rate, '703.00');
  assert.equal((await tool.execute({ ...base, situation: 'partnered', partner: 'pension', ordinaryIncome: '300', partnerIncome: '500' })).rate, '623.60');
  assert.equal((await tool.execute({ ...base, situation: 'single_55_after_9_months', pharmaceuticalAllowance: true, ordinaryIncome: '1660' })).rate, '7.00');
  assert.match(tool.description, /at least that allowance \(Social Security \(Administration\) Act 1999 s 43\(4\)\)/);
  for (const [date, single, partnered] of [['2026-12-31', '840.70', '766.50'], ['2027-01-01', '840.90', '766.60']]) {
    const input = { ...base, date, pharmaceuticalAllowance: true, ordinaryIncome: '0' };
    assert.equal((await tool.execute(input)).rate, single, date);
    assert.equal((await tool.execute({ ...input, situation: 'partnered', partner: 'not_receiving' })).rate, partnered, date);
  }
  await assert.rejects(tool.execute({ ...base, scopeConfirmed: false }), /scope/);
  await assert.rejects(tool.execute(without(base, 'scopeConfirmed')), /scopeConfirmed is required/);
  const { energyFortnightly, ...withoutFact } = base;
  assert.equal(energyFortnightly, true);
  await assert.rejects(tool.execute(withoutFact), /not stated: the person resides and is in Australia/);
  for (const [input, message] of [
    [null, /input must be an object/],
    [{}, /date is required/],
    [{ ...base, extra: 1 }, /extra is not an input/],
    [{ ...base, situation: 'other' }, /situation does not match/],
    [{ ...base, partner: 'benefit' }, /partner does not match/],
    [{ ...base, pharmaceuticalAllowance: 'yes' }, /pharmaceuticalAllowance must be true or false/],
    [{ ...base, ordinaryIncome: '-1' }, /ordinaryIncome does not match/],
    [{ ...base, partnerIncome: 10 }, /partnerIncome does not match/],
    [{ ...base, date: '2026-06-30' }, /from 1 July 2026 to 19 March 2027/],
  ]) {
    await assert.rejects(tool.execute(input), message);
  }
});

test('the Help to Buy tool works the contribution with the facts given or refused when one is omitted', async () => {
  const tool = tools['help-to-buy'];
  const facts = { citizen: true, financialCapacity: true, principalResidence: true, noOtherAssistance: true, noPropertyInterest: true,
    costsCovered: true, soleOwners: true, participatingJurisdiction: true };
  const base = { year: '2026-27', applicationDate: '2026-08-03', area: 'vic_capital_regional', property: 'existing', purchasePrice: '500000',
    lenderValuation: '475000', deposit: '10000', agreedPercentage: '30', applicants: 'single', taxableIncome: '95000', ...facts };
  const r = await tool.execute({ ...base, scopeConfirmed: true });
  assert.deepEqual([r.contribution, r.share_percentage_if_increased, r.eligible, r.source],
    ['150000.00', '31.58', true, 'https://duguid.com.au/tools/business-calculators/help-to-buy/']);
  assert.equal((await tool.execute(base)).eligible, true);
  const { soleOwners, ...withoutOne } = base;
  assert.equal(soleOwners, true);
  await assert.rejects(tool.execute(withoutOne), /not stated: the applicants will be the only registered owners/);
  // Act s 10(1)(a): entry only in a participating State or a Territory; Program Directions s 17(e) and s 18.
  assert.equal(tool.inputSchema.properties.participatingJurisdiction.description,
    'Established that the property is in a participating State or a Territory (Act s 10); false when omitted.');
  await assert.rejects(tool.execute({ ...base, noPropertyInterest: false }), /not stated: no applicant holds a disqualifying property interest, or s 18 applies/);
  assert.equal((await tool.execute({ ...base, applicants: 'single_parent', taxableIncome: '165000' })).eligible, true);
  await assert.rejects(tool.execute({ ...base, scopeConfirmed: false }), /scope/);
});

// An agent's arguments are arbitrary JSON: each malformed, missing, null, wrong-typed, negative or unknown one is refused
// with a plain Error naming what is wrong, never a TypeError or RangeError from inside the calculator.
test('the Help to Buy tool refuses every malformed argument with a plain message', async () => {
  const tool = tools['help-to-buy'];
  const good = { year: '2026-27', applicationDate: '2026-08-03', area: 'vic_capital_regional', property: 'existing', purchasePrice: '700000',
    lenderValuation: '700000', deposit: '14000', agreedPercentage: '30', applicants: 'single', taxableIncome: '95000', citizen: true,
    financialCapacity: true, principalResidence: true, noOtherAssistance: true, noPropertyInterest: true, costsCovered: true,
    soleOwners: true, participatingJurisdiction: true };
  assert.equal((await tool.execute(good)).contribution, '210000.00');
  const required = ['year', 'applicationDate', 'area', 'property', 'purchasePrice', 'lenderValuation', 'deposit', 'agreedPercentage',
    'applicants', 'taxableIncome'];
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], ['help', /input must be an object/], [7, /input must be an object/],
    [{}, /year is required/], [{ ...good, extra: 1 }, /extra is not an input/], [{ ...good, facts: {} }, /facts is not an input/],
    ...required.map((key) => [without(good, key), new RegExp(`${key} is required`)]),
    ...['year', 'area', 'property', 'applicants'].flatMap((key) => [null, 7, 'other', '', true]
      .map((value) => [{ ...good, [key]: value }, new RegExp(`${key} does not match`)])),
    ...['applicationDate', 'purchasePrice', 'lenderValuation', 'deposit', 'agreedPercentage', 'taxableIncome'].flatMap((key) =>
      [null, 700000, '-1', '-', 'abc', [], {}, '1e3'].map((value) => [{ ...good, [key]: value }, new RegExp(`${key} does not match`)])),
    ...['citizen', 'soleOwners', 'participatingJurisdiction', 'scopeConfirmed'].flatMap((key) => [null, 'true', 1, 0]
      .map((value) => [{ ...good, [key]: value }, new RegExp(`${key} must be true or false`)])),
    [{ ...good, applicationDate: '2026-02-30' }, /applicationDate must be a YYYY-MM-DD date in 2026-27/],
    [{ ...good, applicationDate: '2027-07-01' }, /applicationDate must be a YYYY-MM-DD date in 2026-27/],
    [{ ...good, purchasePrice: '0' }, /purchasePrice must be whole dollars from 1/],
    [{ ...good, purchasePrice: '700000.50' }, /whole-dollar purchasePrice/],
    [{ ...good, agreedPercentage: '0' }, /agreedPercentage must be a percentage above 0/],
    [{ ...good, agreedPercentage: '100.01' }, /agreedPercentage must be a percentage above 0/],
    [{ ...good, deposit: '600000' }, /cannot be more than purchasePrice/],
    [{ ...good, citizen: false }, /not stated: every applicant is an Australian citizen/],
    [{ ...good, scopeConfirmed: false }, /scope/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)} was not refused`);
    assert.equal(error.constructor, Error, `${JSON.stringify(input)}: ${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input));
  }
});

// The payroll tax grouping page's worked example and the command's own vectors (tests/payroll_tax_group.rs at 709311b).
const ptgCall = { year: '2026-27', jurisdiction: 'nsw', employer: 'A', employedAllYear: true,
  persons: [{ id: 'A', taxableWages: '2000000', interstateWages: '0' }, { id: 'B', taxableWages: '1000000', interstateWages: '1000000' }],
  relatedBodiesCorporate: [['A', 'B']], designatedGroupEmployers: ['A'] };

test('the payroll tax grouping tool works the page example, and every argument it takes changes the answer', async () => {
  const tool = tools['payroll-tax-group'];
  const run = (/** @type {Record<string, unknown>} */ more) => tool.execute({ ...ptgCall, ...more });
  const codeOf = (/** @type {Record<string, unknown>} */ more) => run(more).then(() => 'none', (e) => e.code);
  const r = await run({});
  assert.deepEqual([r.amounts.group_deduction, r.group, r.designated_group_employer, r.members_liable, r.currency, r.source],
    ['900000.00', ['A', 'B'], 'A', true, 'AUD', 'https://duguid.com.au/tools/business-calculators/payroll-tax-group/']);
  const c = { id: 'C', taxableWages: '1', interstateWages: '0' };
  // Each argument, given, moves the answer away from the example's.
  assert.equal((await run({ jurisdiction: 'vic' })).amounts.group_deduction, '375000.00');
  assert.equal(await codeOf({ employer: 'C', persons: [...ptgCall.persons, c] }), 'payroll_tax_group.not_grouped');
  assert.equal(await codeOf({ employedAllYear: false }), 'payroll_tax_group.part_year');
  assert.equal((await run({ persons: [ptgCall.persons[0], { id: 'B', taxableWages: '1000000', interstateWages: '0' }] })).amounts.group_deduction, '1200000.00');
  assert.deepEqual((await run({ persons: [...ptgCall.persons, c], commonEmployees: [['A', 'C']] })).group, ['A', 'B', 'C']);
  assert.deepEqual((await run({ persons: [{ ...ptgCall.persons[0], carriesOnBusiness: true }, ptgCall.persons[1], { ...c, carriesOnBusiness: true }],
    controllingInterests: [{ holders: ['A'], business: 'C', test: 'voting_shares', percent: '51' }] })).group, ['A', 'B', 'C']);
  assert.equal(await codeOf({ persons: [...ptgCall.persons, c], controllingInterests: [{ holders: ['A'], business: 'C', test: 'sole_owner' }] }),
    'payroll_tax_group.business_unstated');
  assert.deepEqual((await run({ persons: [...ptgCall.persons, c], votingInterests: [{ holders: ['A'], corporation: 'C', percent: '51' }] })).group,
    ['A', 'B', 'C']);
  assert.deepEqual((await run({ persons: [...ptgCall.persons, c], commonEmployees: [['A', 'C']], exclusions: ['C'] })).excluded, ['C']);
  assert.equal((await run({ designatedGroupEmployers: [] })).amounts.group_deduction, '0.00');
  assert.equal(await codeOf({ excessDeductionOrder: ['B'] }), 'payroll_tax_group.excess_order_invalid');
  assert.equal(await codeOf({ annualCalculationAllowed: true }), 'payroll_tax_group.fact_invalid');
  assert.equal(await codeOf({ scopeConfirmed: false }), 'scope.not_confirmed');
  // Omitted taxable wages are nil: C without them answers as C with '0'.
  const withC = (/** @type {Record<string, string>} */ wages) => run({ persons: [...ptgCall.persons, { id: 'C', interstateWages: '0', ...wages }],
    commonEmployees: [['A', 'C']] });
  const omitted = await withC({});
  assert.deepEqual([omitted.group, omitted.amounts], [['A', 'B', 'C'], (await withC({ taxableWages: '0' })).amounts]);
  const qld = await run({ jurisdiction: 'qld', persons: [{ id: 'A', taxableWages: '1000000', interstateWages: '0' }, { id: 'B', taxableWages: '400000', interstateWages: '0' }],
    excessDeductionOrder: ['B'] });
  assert.deepEqual([qld.amounts.group_deduction, qld.excess_shares], ['1285714.00', [{ person: 'B', share: '285714.00' }]]);
  assert.equal((await run({ jurisdiction: 'nt', annualCalculationAllowed: true })).period, '2026-27');
  assert.equal(await codeOf({ jurisdiction: 'nt' }), 'payroll_tax_group.nt_annual_unallowed');
  // A member's interstate wages are required in every place, Victoria included.
  await assert.rejects(run({ jurisdiction: 'vic', persons: [ptgCall.persons[0], { id: 'B', taxableWages: '1000000' }] }),
    { code: 'payroll_tax_group.fact_invalid', message: 'B\'s interstateWages is not stated: Payroll Tax Act 2007 (Vic) Sch 1 cl 1 counts the group\'s actual interstate wages (GIW), so state "0.00" where a member paid none.' });
});

// An agent's arguments are arbitrary JSON: each malformed, missing, wrong-typed or unknown one is refused with a plain
// Error naming what is wrong, never a TypeError from inside the calculator.
test('the payroll tax grouping tool refuses every malformed argument with a plain message', async () => {
  const tool = tools['payroll-tax-group'];
  /** @type {[unknown, RegExp][]} */
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], ['x', /input must be an object/],
    [{ ...ptgCall, extra: 1 }, /extra is not an input/],
    [JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(ptgCall).slice(1)}`), /__proto__ is not an input/],
    ...['year', 'jurisdiction', 'employer', 'employedAllYear', 'persons'].map((key) => /** @type {[unknown, RegExp]} */ ([without(ptgCall, key), new RegExp(`${key} is required`)])),
    ...['year', 'jurisdiction'].flatMap((key) => [null, 7, 'NSW', ''].map((value) => /** @type {[unknown, RegExp]} */ ([{ ...ptgCall, [key]: value }, new RegExp(`${key} does not match`)]))),
    ...[null, 7, []].map((value) => /** @type {[unknown, RegExp]} */ ([{ ...ptgCall, employer: value }, /employer does not match/])),
    ...['employedAllYear', 'annualCalculationAllowed', 'scopeConfirmed'].flatMap((key) => [null, 'true', 1]
      .map((value) => /** @type {[unknown, RegExp]} */ ([{ ...ptgCall, [key]: value }, new RegExp(`${key} must be true or false`)]))),
    ...[null, {}, 'A', Array.from({ length: 51 }, (_, i) => ({ id: String(i) }))]
      .map((value) => /** @type {[unknown, RegExp]} */ ([{ ...ptgCall, persons: value }, /persons must be a list of at most 50/])),
    ...[null, 'A', 7].map((value) => /** @type {[unknown, RegExp]} */ ([{ ...ptgCall, persons: [value] }, /persons must be an object/])),
    [{ ...ptgCall, persons: [{ taxableWages: '1' }] }, /id is required/], [{ ...ptgCall, persons: [{ id: 'A', wages: '1' }] }, /wages is not an input/],
    ...['taxableWages', 'interstateWages'].flatMap((key) => [null, 1, '-1', '1e3', '1.001', 'NaN', '99999999999999']
      .map((value) => /** @type {[unknown, RegExp]} */ ([{ ...ptgCall, persons: [{ id: 'A', [key]: value }] }, new RegExp(`${key} does not match`)]))),
    ...['relatedBodiesCorporate', 'commonEmployees'].flatMap((key) => /** @type {[unknown, RegExp][]} */ ([
      [{ ...ptgCall, [key]: null }, new RegExp(`${key} must be a list`)], [{ ...ptgCall, [key]: [['A', 'B', 'C']] }, /must be a list of at most 2/],
      [{ ...ptgCall, [key]: [[7, 'B']] }, /does not match/]])),
    [{ ...ptgCall, controllingInterests: [{ holders: ['A'], business: 'B' }] }, /test is required/],
    [{ ...ptgCall, controllingInterests: [{ holders: ['A'], business: 'B', test: 'guess' }] }, /test does not match/],
    [{ ...ptgCall, controllingInterests: [{ holders: 'A', business: 'B', test: 'sole_owner' }] }, /holders must be a list/],
    [{ ...ptgCall, votingInterests: [{ holders: ['A'], corporation: 'B' }] }, /percent is required/],
    ...[60, '-1', '1000', '50.00001', 'NaN'].map((value) => /** @type {[unknown, RegExp]} */ (
      [{ ...ptgCall, votingInterests: [{ holders: ['A'], corporation: 'B', percent: value }] }, /percent does not match/])),
    ...['exclusions', 'designatedGroupEmployers', 'excessDeductionOrder'].map((key) => /** @type {[unknown, RegExp]} */ ([{ ...ptgCall, [key]: 'A' }, new RegExp(`${key} must be a list`)])),
    [{ ...ptgCall, employer: 'Z' }, /"Z" is not a person/], [{ ...ptgCall, designatedGroupEmployers: ['A', 'B'] }, /designated group employer/],
    [{ ...ptgCall, votingInterests: [{ holders: ['A'], corporation: 'B', percent: '0' }] }, /percent must be/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)?.slice(0, 200)} was not refused`);
    assert.equal(error.constructor, Error, `${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input)?.slice(0, 200));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input)?.slice(0, 200));
  }
  assert.equal(Object.prototype.polluted, undefined);
});

// ITAA 1997 Division 245 (compilation 268, C2026C00471), read 30 November 2026.
const dfCall = { year: '2025-26', debts: [{ label: 'Loan', commercialDebt: true, excluded: false, value: '100.00', amountOffset: '60.00' }],
  taxLosses: [{ label: '2023-24 tax loss', amount: '25.00' }], netCapitalLosses: [{ label: '2022-23 net capital loss', amount: '10.00' }],
  expenditures: [{ label: 'Plant', item: 1, amount: '3.00' }], costBases: [{ label: 'Shares', amount: '50.00' }] };

test('the debt forgiveness tool works the page example', async () => {
  const r = await tools['debt-forgiveness'].execute(dfCall);
  assert.deepEqual([r.amounts.total_net_forgiven_amount, r.amounts.cost_bases_reduced, r.cost_bases[0].remaining, r.currency, r.source],
    ['40.00', '2.00', '48.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/debt-forgiveness/']);
});

// A debt commercial only under s 245-10(c), the choice of amounts within a class and the s 245-90 cap, each stated to the caller.
test('the debt forgiveness tool states s 245-10(c), the choice of amounts and the refused forgone amount', async () => {
  const tool = tools['debt-forgiveness'];
  const debt = tool.inputSchema.properties.debts.items.properties;
  assert.match(debt.commercialDebt.description, /\(s 245-10\(a\) to \(c\)\).* or could have been but for a provision that prevents the deduction, other than s 8-1\(2\)\(a\) to \(c\)\./);
  assert.match(tool.description, /245-180\(1\)\(b\) also let the taxpayer choose the amount applied to each/);
  assert.match(debt.forgoneByCreditor.description, /at most the provisional net forgiven amount.*more is refused, s 245-90\(2\)\(a\) and \(3\)\(a\)/);
  assert.match(tool.description, /a forgoneByCreditor above nil without section24590Agreement or above the provisional net forgiven amount/);
  const forgo = (amount) => tool.execute({ ...dfCall, debts: [{ ...dfCall.debts[0], forgoneByCreditor: amount, section24590Agreement: true }] });
  assert.equal((await forgo('40.00')).amounts.total_net_forgiven_amount, '0.00');
  await assert.rejects(forgo('40.01'), /forgoneByCreditor 40\.01 is more than the provisional net/);
});

// Every input the schema declares reaches the calculation: given on a call that does not have it, or changed, it changes
// the result or is refused, never silently dropped.
test('each debt forgiveness tool input changes the result or is refused', async () => {
  const tool = tools['debt-forgiveness'];
  const run = (input) => tool.execute(input).then((r) => JSON.stringify(r), (e) => `refused: ${e.message}`);
  const debt = (more) => ({ ...dfCall, debts: [{ ...dfCall.debts[0], ...more }] });
  const changes = { year: [dfCall, '2026-27'], debts: [dfCall, [{ ...dfCall.debts[0], value: '200.00' }]],
    taxLosses: [dfCall, [{ label: 'A', amount: '1.00' }]], netCapitalLosses: [dfCall, []], expenditures: [dfCall, []],
    costBases: [dfCall, [{ label: 'Shares', amount: '1.00', associate: true }]], partnership: [dfCall, true], attributableIncome: [dfCall, true],
    scopeConfirmed: [dfCall, false] };
  assert.deepEqual(Object.keys(changes).sort(), Object.keys(tool.inputSchema.properties).sort());
  for (const [key, [base, value]] of Object.entries(changes)) assert.notEqual(await run({ ...base, [key]: value }), await run(base), key);
  const r = await tool.execute({ year: dfCall.year, debts: dfCall.debts });
  assert.deepEqual([r.amounts.tax_losses_reduced, r.amounts.cost_bases_reduced, r.amounts.unapplied_net_forgiven_amount, r.tax_losses],
    ['0.00', '0.00', '40.00', []]);
  const debtKeys = { label: 'Other', commercialDebt: false, excluded: true, value: '90.00', amountOffset: '0.00', debtors: 2, assessableIncome: '1.00',
    deductionsReduced: '1.00', costBasesReduced: '1.00', forgoneByCreditor: '1.00' };
  assert.deepEqual([...Object.keys(debtKeys), 'section24590Agreement'].sort(),
    Object.keys(tool.inputSchema.properties.debts.items.properties).sort());
  for (const [key, value] of Object.entries(debtKeys)) assert.notEqual(await run(debt({ [key]: value })), await run(dfCall), key);
  assert.notEqual(await run(debt({ forgoneByCreditor: '1.00', section24590Agreement: true })), await run(debt({ forgoneByCreditor: '1.00' })));
  assert.notEqual(await run({ ...dfCall, expenditures: [{ label: 'Plant', item: 8, amount: '3.00' }] }), await run(dfCall));
});

// An agent's arguments are arbitrary JSON: each malformed, missing, wrong-typed or unknown one is refused with a plain Error.
test('the debt forgiveness tool refuses every malformed argument with a plain message', async () => {
  const tool = tools['debt-forgiveness'];
  const debt = (more) => ({ ...dfCall, debts: [{ ...dfCall.debts[0], ...more }] });
  const rows = [
    [null, /input must be an object/], [7, /input must be an object/], [{ ...dfCall, extra: 1 }, /extra is not an input/],
    [{ ...dfCall, year: undefined }, /year is required/], [{ ...dfCall, debts: undefined }, /debts is required/],
    ...[null, 7, '2019-20', ''].map((value) => [{ ...dfCall, year: value }, /year does not match/]),
    [{ ...dfCall, debts: [] }, /debts must be a list of 1 to 200/],
    [debt({ value: '-1.00' }), /value does not match/], [debt({ value: 'NaN' }), /value does not match/], [debt({ value: 5 }), /value does not match/],
    [debt({ debtors: 0 }), /debtors must be a whole number from 1 to 100/], [debt({ debtors: 101 }), /debtors must be a whole number from 1 to 100/],
    [debt({ label: '' }), /label/], [debt({ commercialDebt: 'yes' }), /commercialDebt must be true or false/],
    [debt({ forgoneByCreditor: '1.00' }), /section24590Agreement true/],
    [debt({ forgoneByCreditor: '41.00', section24590Agreement: true }), /provisional net forgiven amount 40\.00/],
    [{ ...dfCall, expenditures: [{ label: 'A', item: 9, amount: '1.00' }] }, /item must be a whole number from 1 to 8/],
    [{ ...dfCall, costBases: [{ label: 'A', amount: '1.00', associate: 'no' }] }, /associate must be true or false/],
    [{ ...dfCall, partnership: true }, /Subdivision 245-F/], [{ ...dfCall, attributableIncome: true }, /s 245-100/],
    [{ ...dfCall, scopeConfirmed: false }, /scope/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input === null || typeof input !== 'object' ? input : JSON.parse(JSON.stringify(input))).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)?.slice(0, 200)} was not refused`);
    assert.equal(error.constructor, Error, `${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input)?.slice(0, 200));
  }
});

// AA's Chris Co loan, the case the TOFA accruals page opens on, as the tool's arguments.
const tofaCase = JSON.parse(readFileSync('_data/calculator_cases.json', 'utf8'))['tofa-accruals'].rows[0].call[0];
const tofaArgs = { year: tofaCase.year, start: tofaCase.start, end: tofaCase.end, intervalMonths: tofaCase.interval_months,
  financialBenefits: tofaCase.financial_benefits, method: tofaCase.method, approximationConfirmed: false, accrualsChosen: true,
  entityType: tofaCase.entity_type, aggregatedTurnover: tofaCase.aggregated_turnover, assets: tofaCase.assets,
  financialAssets: tofaCase.financial_assets, qualifyingSecurity: true, thresholdFailedEarlier: false, division230Election: false, elections: [] };

test('the TOFA accruals tool returns the page function\'s result for the Chris Co loan', async () => {
  const r = await tools['tofa-accruals'].execute(tofaArgs);
  assert.deepEqual(r, { ...calculate.tofaAccruals(tofaCase), currency: 'AUD', source: 'https://duguid.com.au/tools/business-calculators/tofa-accruals/' });
  assert.deepEqual([r.amounts.overall_gain_or_loss, r.rates.rate_of_return_per_interval, r.intervals.length], ['10736.00', '0.200000000000', 4]);
  // An individual omits the s 230-455 figures: a qualifying security over 12 months is inside Division 230.
  const { aggregatedTurnover: _t, assets: _a, financialAssets: _f, ...person } = tofaArgs;
  const own = await tools['tofa-accruals'].execute({ ...person, entityType: 'individual', accrualsChosen: false, scopeConfirmed: true });
  assert.deepEqual([own.division_230_applies, own.amounts.first_income_year_amount], [true, '2000.00']);
});

// Every declared input is read: a change to it moves the result or is refused.
test('every TOFA accruals tool input changes the result or is refused', async () => {
  const tool = tools['tofa-accruals'];
  const base = JSON.stringify(await tool.execute(tofaArgs));
  const small = { aggregatedTurnover: '1000000', assets: '2000000', financialAssets: '500000', qualifyingSecurity: false };
  const changed = {
    year: { ...tofaArgs, year: '2022-23' },
    start: { ...tofaArgs, start: '2021-07-02' },
    end: { ...tofaArgs, end: '2026-06-30' },
    intervalMonths: { ...tofaArgs, intervalMonths: 6 },
    financialBenefits: { ...tofaArgs, financialBenefits: [tofaArgs.financialBenefits[0], { date: '2025-06-30', amount: '20000.00' }] },
    'financialBenefits.date': { ...tofaArgs, financialBenefits: [tofaArgs.financialBenefits[0], { date: '2024-06-30', amount: '20736.00' }] },
    'financialBenefits.amount': { ...tofaArgs, financialBenefits: [{ date: '2021-07-01', amount: '-10000.01' }, tofaArgs.financialBenefits[1]] },
    method: { ...tofaArgs, method: 'straight_line' },
    approximationConfirmed: { ...tofaArgs, method: 'straight_line', approximationConfirmed: true },
    accrualsChosen: { ...tofaArgs, accrualsChosen: false },
    entityType: { ...tofaArgs, entityType: 'individual' },
    aggregatedTurnover: { ...tofaArgs, ...small, aggregatedTurnover: '100000000' },
    assets: { ...tofaArgs, ...small, assets: '300000000' },
    financialAssets: { ...tofaArgs, ...small, financialAssets: '100000000' },
    qualifyingSecurity: { ...tofaArgs, ...small, qualifyingSecurity: true },
    thresholdFailedEarlier: { ...tofaArgs, ...small, thresholdFailedEarlier: true },
    division230Election: { ...tofaArgs, ...small, division230Election: true },
    elections: { ...tofaArgs, elections: ['fair_value'] },
    scopeConfirmed: { ...tofaArgs, scopeConfirmed: false },
  };
  const schema = tool.inputSchema.properties;
  const declared = [...Object.keys(schema), ...Object.keys(schema.financialBenefits.items.properties).map((key) => `financialBenefits.${key}`)];
  assert.deepEqual(Object.keys(changed).sort(), declared.sort());
  const smallBase = JSON.stringify(await tool.execute({ ...tofaArgs, ...small }));
  for (const [key, input] of Object.entries(changed)) {
    const out = await tool.execute(input).then((r) => JSON.stringify(r), (e) => `refused: ${e.message}`);
    // The s 230-455 facts are read against a smaller entity's arrangement, which Division 230 leaves out.
    assert.notEqual(out, ['aggregatedTurnover', 'assets', 'financialAssets', 'qualifyingSecurity', 'thresholdFailedEarlier',
      'division230Election'].includes(key) ? smallBase : base, key);
  }
});

// An agent's arguments are arbitrary JSON: each malformed, missing, null, wrong-typed, out-of-range or unknown one is
// refused with a plain Error naming what is wrong, never a TypeError from inside the calculator.
test('the TOFA accruals tool refuses every malformed argument with a plain message', async () => {
  const tool = tools['tofa-accruals'];
  const withFlow = (item) => ({ ...tofaArgs, financialBenefits: [tofaArgs.financialBenefits[0], item] });
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], ['tofa', /input must be an object/], [7, /input must be an object/],
    [{}, /year is required/], [{ ...tofaArgs, extra: 1 }, /extra is not an input/],
    [JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(tofaArgs).slice(1)}`), /__proto__ is not an input/],
    ...['year', 'start', 'end', 'intervalMonths', 'financialBenefits', 'method', 'approximationConfirmed', 'accrualsChosen', 'entityType',
      'qualifyingSecurity', 'thresholdFailedEarlier', 'division230Election', 'elections'].map((key) => [without(tofaArgs, key), new RegExp(`${key} is required`)]),
    ...['year', 'start', 'end', 'method', 'entityType', 'aggregatedTurnover', 'assets', 'financialAssets'].flatMap((key) =>
      [null, 7, 'company', '', true, [], '-1', '1e3'].map((value) => [{ ...tofaArgs, [key]: value }, new RegExp(`${key} does not match`)])),
    ...[null, '12', 0, 13, 1.5, -1, Number.NaN, true].map((value) =>
      [{ ...tofaArgs, intervalMonths: value }, /intervalMonths must be a whole number from 1 to 12/]),
    ...['approximationConfirmed', 'accrualsChosen', 'qualifyingSecurity', 'thresholdFailedEarlier', 'division230Election', 'scopeConfirmed']
      .flatMap((key) => [null, 'true', 1, 0].map((value) => [{ ...tofaArgs, [key]: value }, new RegExp(`${key} must be true or false`)])),
    ...[null, 'x', {}, Array.from({ length: 362 }, () => tofaArgs.financialBenefits[0])].map((value) =>
      [{ ...tofaArgs, financialBenefits: value }, /financialBenefits must be a list of at most 361/]),
    [{ ...tofaArgs, financialBenefits: [] }, /financialBenefits must be a list of 2 to 361 objects/],
    ...[null, [], 'flow', 7].map((value) => [withFlow(value), /financialBenefits must be an object/]),
    [withFlow({ date: '2025-06-30', amount: '1.00', note: 'x' }), /note is not an input/],
    ...['date', 'amount'].map((key) => [withFlow(without(tofaArgs.financialBenefits[1], key)), new RegExp(`${key} is required`)]),
    ...[null, 20736, '1e3', '20736.001', ' 20736', '+20736', '99999999999999'].map((value) =>
      [withFlow({ date: '2025-06-30', amount: value }), /amount does not match/]),
    [withFlow({ date: '2025-06-30', amount: '0.00' }), /financial benefit 2: needs a YYYY-MM-DD date and a non-zero amount/],
    [withFlow({ date: '2025-02-30', amount: '1.00' }), /financial benefit 2: needs a YYYY-MM-DD date/],
    ...[null, 'x', {}, ['other'], Array.from({ length: 6 }, () => 'hedging')].map((value) =>
      [{ ...tofaArgs, elections: value }, /elections (must be a list of at most 5|does not match)/]),
    [{ ...tofaArgs, elections: ['hedging'] }, /A hedging election displaces or changes the accruals method/],
    [{ ...tofaArgs, entityType: 'individual' }, /An individual's turnover and assets are not tested/],
    [without(tofaArgs, 'assets'), /assets is required for an entity other than an individual/],
    [{ ...tofaArgs, start: '2021-06-30' }, /start must fall in 2021-22/], [{ ...tofaArgs, end: '2025-06-29' }, /start must fall in 2021-22/],
    [{ ...tofaArgs, start: '2021-02-30' }, /start must be a YYYY-MM-DD date/],
    [{ ...tofaArgs, method: 'effective_interest' }, /s 230-140\(3\)/], [{ ...tofaArgs, method: 'straight_line' }, /approximationConfirmed/],
    [{ ...tofaArgs, accrualsChosen: false }, /only if chosen or if s 230-100\(4\) applies/],
    [withFlow({ date: '2025-06-30', amount: '10000.00' }), /net to nil/], [withFlow({ date: '2025-06-30', amount: '2560000.00' }), /-75% or less, or 300% or more/],
    [withFlow({ date: '2023-01-01', amount: '1.00' }), /falls inside an interval/], [{ ...tofaArgs, scopeConfirmed: false }, /scope/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)?.slice(0, 200)} was not refused`);
    assert.equal(error.constructor, Error, `${error.constructor.name} ${error.message}`);
    assert.match(error.message, message, JSON.stringify(input)?.slice(0, 200));
    assert.doesNotMatch(error.message, /undefined|null|NaN|\[object/, JSON.stringify(input)?.slice(0, 200));
  }
  assert.equal(Object.prototype.polluted, undefined);
});

function formatGroupNumber(v) {
  const [head, tail] = String(v).split('.');
  const grouped = head.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return tail === undefined ? grouped : `${grouped}.${tail}`;
}

function assertExampleCondition(sentence, slug, caseObj, cond, words) {
  const lookup = (path) => path.split('.').reduce((cur, part) => (cur == null ? undefined : cur[part]), caseObj);
  if (cond.endsWith('<0')) {
    if (Number(lookup(cond.slice(0, -2))) < 0) assert.ok(sentence.includes(words), `${slug}: ${cond}`);
    return;
  }
  const [path, want] = cond.split('=', 2);
  const val = lookup(path);
  if (JSON.stringify(val) === want || String(val) === want) assert.ok(sentence.includes(words), `${slug}: ${cond}`);
}

function assertWorkedExampleFigures(sentence, slug, calc) {
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const fmtDate = (s) => {
    const m = typeof s === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${Number(m[1])}` : null;
  };
  const caseObj = { ...calc.rows[0] };
  delete caseObj.checked;
  if (calc.checked !== undefined) caseObj.checked = calc.checked;
  for (const [, token] of calc.example.matchAll(/\{([^}]+)\}/g)) {
    const splitAt = token.indexOf(':');
    if (splitAt !== -1) {
      assertExampleCondition(sentence, slug, caseObj, token.slice(0, splitAt), token.slice(splitAt + 1));
      continue;
    }
    const [path, fmt = ''] = token.split('|', 2);
    const v = path.split('.').reduce((cur, part) => (cur == null ? undefined : cur[part]), caseObj);
    assert.notEqual(v, undefined, `${slug}: unresolved {${token}}`);
    if (token === 'checked') assert.ok(sentence.includes(fmtDate(v)), `${slug}: {checked}`);
    else if (token === 'checked|fy') {
      const m = /^(\d{4})-(\d{2})/.exec(String(v));
      const start = Number(m[2]) >= 7 ? Number(m[1]) : Number(m[1]) - 1;
      assert.ok(sentence.includes(`${start}-${String((start + 1) % 100).padStart(2, '0')}`), `${slug}: {checked|fy}`);
    } else if (fmt === 'n') {
      assert.ok(sentence.includes(formatGroupNumber(v)) || sentence.includes(String(v)), `${slug}: {${token}}`);
    } else if (fmt === '%') {
      assert.ok(sentence.includes(`${Number((Number(v) * 100).toFixed(6))}%`), `${slug}: {${token}}`);
    } else if (fmtDate(v)) {
      assert.ok(sentence.includes(fmtDate(v)), `${slug}: {${token}}`);
    } else if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v))) {
      const abs = Math.abs(Number(v));
      const whole = `$${formatGroupNumber(Math.round(abs))}`;
      const cents = `$${formatGroupNumber(abs.toFixed(2))}`;
      const candidates = [Number(v) < 0 ? `(${whole})` : whole, Number(v) < 0 ? `(${cents})` : cents];
      assert.ok(candidates.some((c) => sentence.includes(c)), `${slug}: {${token}}`);
    } else {
      assert.ok(sentence.includes(String(v)), `${slug}: {${token}}`);
    }
  }
}

test('every live calculator has an answer-first worked example pinned to its fixture', () => {
  const includes = readdirSync('_includes/calculators').filter((n) => n.endsWith('.html')).map((n) => n.slice(0, -5));
  // A partial another calculator includes (income-tax-form) is not a calculator itself.
  const partials = new Set(includes.flatMap((n) => [
    ...readFileSync(`_includes/calculators/${n}.html`, 'utf8').matchAll(/\{% include calculators\/([\w-]+)\.html/g),
  ].map((m) => m[1])));
  const expectedSlugs = [
    ...includes.filter((n) => !partials.has(n)),
    'coal-lsl-levy',
    'depreciation-rates',
  ].sort();
  const examples = JSON.parse(readFileSync('_data/calculator_examples.json', 'utf8'));
  const llmsFiles = ['llms.txt', '.well-known/llms.txt'].map((path) => {
    const text = readFileSync(path, 'utf8');
    const found = text.startsWith('## Choose a route\n') ? 0 : text.indexOf('\n## Choose a route\n');
    assert.notEqual(found, -1, `${path}: missing Choose a route section`);
    const routeStart = text.startsWith('## Choose a route\n') ? 0 : found + 1;
    const next = text.indexOf('\n## ', routeStart);
    assert.notEqual(next, -1, `${path}: missing directory heading`);
    return [path, text.slice(next)];
  });
  const seenSlugs = [];
  for (const [file, section] of [
    ['_data/calculator_cases.json', 'business-calculators'],
    ['_data/individual_tax_cases.json', 'individual-tax'],
    ['_data/tool_calculator_cases.json', ''],
  ]) {
    for (const [slug, calc] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) {
      seenSlugs.push(slug);
      assert.equal(typeof calc.example, 'string', `${slug}: missing example template`);
      const sentence = examples[slug];
      assert.equal(typeof sentence, 'string', `${slug}: missing _data/calculator_examples.json entry`);
      assertWorkedExampleFigures(sentence, slug, calc);
      const rel = section ? `${section}/${slug}` : slug;
      const url = `https://duguid.com.au/tools/${rel}/`;
      const suffix = ` ${sentence}`;
      for (const [path, directory] of llmsFiles) {
        const needle = `](${url}): `;
        const at = directory.indexOf(needle);
        assert.notEqual(at, -1, `${path}: missing ${url}`);
        assert.equal(directory.indexOf(needle, at + needle.length), -1, `${path}: duplicate ${url}`);
        const end = directory.indexOf('\n', at);
        const line = directory.slice(at, end === -1 ? directory.length : end);
        assert.ok(line.endsWith(suffix), `${path}: missing example at ${url}`);
        assert.ok(!line.slice(0, -suffix.length).includes(sentence.slice(0, 25)), `${path}: duplicate example at ${url}`);
      }
      const indexTxt = readFileSync(`tools/${rel}/index.txt`, 'utf8');
      assert.ok(indexTxt.includes('## Worked example') && indexTxt.includes(sentence), `tools/${rel}/index.txt`);
    }
  }
  assert.deepEqual(seenSlugs.sort(), expectedSlugs);
  assert.deepEqual(Object.keys(examples).sort(), expectedSlugs);
});

test('standalone tool calculator fixtures match live levy and depreciation engines', async () => {
  const { COAL_LSL_PROOF } = await import('./coal-lsl-proof-fixture.mjs');
  const toolCases = JSON.parse(readFileSync('_data/tool_calculator_cases.json', 'utf8'));

  const levyCall = toolCases['coal-lsl-levy'].rows[0].call[0];
  assert.equal(levyCall.baseRate, COAL_LSL_PROOF.inputs.baseRate);
  assert.equal(levyCall.overtime, COAL_LSL_PROOF.inputs.overtimeAndPenalties);
  assert.equal(levyCall.allowances, COAL_LSL_PROOF.inputs.allowances);
  assert.equal(levyCall.sacrificed, COAL_LSL_PROOF.inputs.salarySacrifice);
  const levyOut = await levy.execute(levyCall);
  assert.deepEqual(
    {
      section: levyOut.section, reportingMonth: levyOut.reportingMonth,
      eligibleWages: levyOut.eligibleWages, levy: levyOut.levy,
      formulaA: levyOut.formulaA, formulaB: levyOut.formulaB,
      greaterOf: levyOut.greaterOf, rate: levyOut.rate,
    },
    toolCases['coal-lsl-levy'].rows[0].result,
  );
  assert.equal(`$${formatGroupNumber(levyOut.eligibleWages)}`, COAL_LSL_PROOF.expected.eligibleWages);
  assert.equal(`$${formatGroupNumber(levyOut.levy)}`, COAL_LSL_PROOF.expected.levy);
  assert.equal(`$${formatGroupNumber(levyOut.formulaA)}`, COAL_LSL_PROOF.expected.formulaA);
  assert.equal(`$${formatGroupNumber(levyOut.formulaB)}`, COAL_LSL_PROOF.expected.formulaB);

  const depCall = toolCases['depreciation-rates'].rows[0].call[0];
  const depOut = await declineInValue.execute(depCall);
  assert.deepEqual(
    { method: depOut.method, rate: depOut.rate, years: depOut.years },
    toolCases['depreciation-rates'].rows[0].result,
  );
});

// ITAA 1997 Subdivisions 126-A, 152-E and 122-A (Compilation No. 268), read 1 December 2026.
const cgtRolloverMarriageArgs = {
  rollover: 'marriage_breakdown', year: '2025-26', scopeConfirmed: true,
  facts: { transferor: 'individual', event: 'A1', eventDate: '2025-11-03', basis: 'court_order', tradingStock: false,
    transferorAcquired: '2012-05-14', costBase: '10000.00', reducedCostBase: '10000.00', assetClass: 'ordinary', capitalProceeds: '25000.00' },
};

test('the CGT roll-overs tool works Subdivisions 126-A, 152-E and 122-A', async () => {
  const tool = tools['cgt-rollover'];
  const mb = await tool.execute(cgtRolloverMarriageArgs);
  const { scopeConfirmed, ...withoutScope } = cgtRolloverMarriageArgs;
  assert.deepEqual(await tool.execute(withoutScope), mb);
  assert.deepEqual([mb.amounts.cost_base, mb.amounts.disregarded_capital_gain, mb.acquired_for_discount, mb.currency, mb.source],
    ['10000.00', '15000.00', '2012-05-14', 'AUD', 'https://duguid.com.au/tools/business-calculators/cgt-rollover/']);

  const sb = await tool.execute({
    rollover: 'small_business', year: '2025-26',
    facts: { basicConditionsMet: true, capitalGain: '25000.00', disregarded: '20000.00', lastCgtEvent: '2025-09-30',
      replacementAssets: [{ label: 'Shop', date: '2026-03-01', firstElementCostBase: '15000.00', incidentalCosts: '1000.00', qualifies: true }] },
  });
  assert.deepEqual([sb.cgt_event, sb.amounts.capital_gain_at_period_end], ['J6', '4000.00']);
  assert.match(sb.warnings.join(' '), /J5 or J6 is not a discount capital gain/);
  const none = await tool.execute({ rollover: 'small_business', year: '2025-26',
    facts: { basicConditionsMet: true, capitalGain: '25000.00', disregarded: '20000.00', lastCgtEvent: '2025-09-30' } });
  assert.deepEqual([none.cgt_event, none.amounts.disregarded_capital_gain, none.replacement_asset_period.to], [null, '20000.00', '2027-09-30']);
  assert.match(none.warnings.join(' '), /No replacement_assets were stated: CGT event J5 or J6 is worked out at the end/);

  const co = await tool.execute({
    rollover: 'wholly_owned_company', year: '2025-26',
    facts: { transferor: 'trustee', case: 'asset', conditionsMet: true, eventDate: '2026-02-01', shares: 3, liabilities: '50000.00',
      assets: [{ label: 'Land', acquired: '2018-03-01', assetClass: 'ordinary', costBase: '300000.00', reducedCostBase: '300000.00',
        marketValue: '400000.00', precluded: false, capitalProceeds: '400000.00' }] },
  });
  assert.deepEqual([co.amounts.cost_base_per_share, co.amounts.disregarded_capital_gain], ['83333.33', '100000.00']);
});

test('the CGT roll-overs tool refuses malformed inputs and out-of-scope roll-overs', async () => {
  const tool = tools['cgt-rollover'];
  for (const [args, pattern] of [
    [{}, /rollover is required/],
    [{ ...cgtRolloverMarriageArgs, extra: 1 }, /extra is not an input/],
    [{ ...cgtRolloverMarriageArgs, rollover: 'scrip_for_scrip' }, /rollover does not match/],
    [{ ...cgtRolloverMarriageArgs, scopeConfirmed: false }, /scope/],
    [{ ...cgtRolloverMarriageArgs, facts: { ...cgtRolloverMarriageArgs.facts, transferorAcquired: '1985-09-19' } }, /20 September 1985/],
    [{ rollover: 'small_business', year: '2025-26',
      facts: { basicConditionsMet: true, capitalGain: '100.00', disregarded: '100.01', lastCgtEvent: '2025-09-30' } }, /at most capitalGain/],
    [{ rollover: 'wholly_owned_company', year: '2025-26',
      facts: { transferor: 'company', case: 'asset', conditionsMet: true, eventDate: '2026-02-01', shares: 1,
        assets: [{ label: 'A', acquired: '2020-01-01', assetClass: 'ordinary', costBase: '1', reducedCostBase: '1', marketValue: '1', precluded: false }] } },
    /one of individual, trustee/],
  ]) await assert.rejects(async () => tool.execute(args), pattern);
});

// AASB 112 paras 5 and 17 and ITAA 1997 ss 4-15, 36-10 and 36-17, read 1 December 2026.
const b2tArgs = { year: '2025-26', accountingProfit: '100000.00', adjustments: [
  { label: 'Entertainment', difference: 'permanent', effect: 'add', amount: '4000.00' },
  { label: 'Depreciation above the accounts', difference: 'temporary', effect: 'subtract', amount: '5000.00' },
  { label: 'Increase in leave provision', difference: 'temporary', effect: 'add', amount: '2000.00' },
  { label: 'Prepayment deducted', difference: 'temporary', effect: 'subtract', amount: '1000.00' }],
netExemptIncome: '0.00', openingTaxLosses: '30000.00', taxLossesDeducted: '30000.00', lossCarryBack: false, excessFrankingOffsets: false,
subdivision165B: false, taxConsolidatedGroup: false, exemptShippingIncome: false };

test('the book-to-tax tool works the page example and hands on the deferred tax inputs', async () => {
  const r = await tools['book-to-tax'].execute(b2tArgs);
  assert.deepEqual([r.amounts.taxable_income, r.amounts.net_taxable_temporary_difference_change, r.deferred_tax.non_deductible_expenses,
    r.deferred_tax.unused_tax_losses, r.currency, r.source],
  ['70000.00', '4000.00', '4000.00', '0.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/book-to-tax/']);
  assert.equal((await tools['book-to-tax'].execute({ ...b2tArgs, scopeConfirmed: true })).amounts.taxable_income, '70000.00');
  const tool = tools['book-to-tax'];
  for (const words of ['Subdivision 165-A', 'in this income year (Subdivision 165-B)', 'ss 36-10(5) and 36-17(4A)', 'outside profit or loss']) {
    assert.ok(tool.description.includes(words), words);
  }
  assert.ok(tool.inputSchema.properties.openingTaxLosses.description.includes('Subdivision 165-A'));
  assert.ok(tool.inputSchema.properties.subdivision165B.description.includes('in this income year'));
  for (const nil of ['-0.00', '-0', '-0.0']) {
    const res = await tool.execute({
      ...b2tArgs,
      accountingProfit: nil,
      adjustments: [{ label: 'Nil', difference: 'temporary', effect: 'add', amount: nil }],
      netExemptIncome: nil,
      openingTaxLosses: nil,
      taxLossesDeducted: nil,
    });
    assert.deepEqual([res.amounts.taxable_income, res.deferred_tax.accounting_profit, res.deferred_tax.opening_unused_tax_losses],
      ['0.00', '-0.00', '-0.00']);
  }
});

test('the book-to-tax tool refuses malformed arguments, negative non-nil amounts and each fact outside the worksheet', async () => {
  const tool = tools['book-to-tax'];
  for (const [args, pattern] of [
    [{}, /year is required/], [{ ...b2tArgs, extra: 1 }, /extra is not an input/],
    [{ ...b2tArgs, exemptShippingIncome: undefined }, /exemptShippingIncome does not match|must be true or false/],
    [{ ...b2tArgs, accountingProfit: '1.001' }, /accountingProfit does not match/],
    [{ ...b2tArgs, adjustments: [{ ...b2tArgs.adjustments[0], difference: 'timing' }] }, /difference/],
    [{ ...b2tArgs, lossCarryBack: true }, /Division 160/], [{ ...b2tArgs, excessFrankingOffsets: true }, /s 36-17\(5\)/],
    [{ ...b2tArgs, subdivision165B: true }, /Subdivision 165-B/], [{ ...b2tArgs, taxConsolidatedGroup: true }, /Part 3-90/],
    [{ ...b2tArgs, exemptShippingIncome: true }, /s 36-10\(5\).*s 36-17\(4A\)/],
    [{ ...b2tArgs, taxLossesDeducted: '30000.01' }, /more than the company can choose: 30000\.00/],
    [{ ...b2tArgs, scopeConfirmed: false }, /scope/],
  ]) await assert.rejects(async () => tool.execute(args), pattern);
  const { exemptShippingIncome: _, ...withoutShipping } = b2tArgs;
  await assert.rejects(async () => tool.execute(withoutShipping), /exemptShippingIncome is required/);
  for (const neg of ['-0.01', '-1', '-0.1']) {
    await assert.rejects(async () => tool.execute({ ...b2tArgs, adjustments: [{ ...b2tArgs.adjustments[0], amount: neg }] }),
      /amount does not match/);
    for (const field of ['netExemptIncome', 'openingTaxLosses', 'taxLossesDeducted']) {
      await assert.rejects(async () => tool.execute({ ...b2tArgs, [field]: neg }), new RegExp(`${field} does not match`));
    }
  }
});

const ptmCase = JSON.parse(readFileSync('_data/calculator_cases.json', 'utf8'))['payroll-tax-monthly'].rows[0].call[0];
const ptmArgs = { year: ptmCase.year, jurisdiction: ptmCase.jurisdiction, month: ptmCase.month, taxableWages: ptmCase.taxable_wages,
  interstateWages: ptmCase.interstate_wages, estimatedTaxableWages: ptmCase.estimated_taxable_wages,
  estimatedInterstateWages: ptmCase.estimated_interstate_wages, groupMember: false, employedAllYear: true };

test('the monthly payroll tax tool matches payrollTaxMonthly across jurisdictions', async () => {
  const r = await tools['payroll-tax-monthly'].execute(ptmArgs);
  assert.deepEqual(r, { ...calculate.payrollTaxMonthly(ptmCase), currency: 'AUD',
    source: 'https://duguid.com.au/tools/business-calculators/payroll-tax-monthly/' });
  const qld = await tools['payroll-tax-monthly'].execute({ ...ptmArgs, jurisdiction: 'qld', taxableWages: '2000000', interstateWages: '0',
    estimatedTaxableWages: '24000000', estimatedInterstateWages: '0', regionalEmployer: false, previousInterstateWagePayer: false,
    statedDeduction: '50000', statedPrimaryThreshold: '700000', statedAdditionalThreshold: '6000000', scopeConfirmed: true });
  assert.deepEqual([qld.amounts.deduction, qld.amounts.mental_health_levy_primary, qld.amounts.total],
    ['50000.00', '3250.00', '99775.00']);
});

test('every monthly payroll tax tool input moves the result or refuses', async () => {
  const tool = tools['payroll-tax-monthly'];
  const qldBase = { ...ptmArgs, jurisdiction: 'qld', taxableWages: '900000', interstateWages: '0', estimatedTaxableWages: '2400000',
    estimatedInterstateWages: '600000', regionalEmployer: false, previousInterstateWagePayer: false };
  const baseOut = JSON.stringify(await tool.execute(qldBase));
  const changed = {
    year: { ...qldBase, year: '2025-26' },
    jurisdiction: { ...qldBase, jurisdiction: 'sa' },
    month: { ...qldBase, month: '2027-06' },
    taxableWages: { ...qldBase, taxableWages: '900001' },
    interstateWages: { ...qldBase, interstateWages: '100' },
    estimatedTaxableWages: { ...qldBase, estimatedTaxableWages: '3600000' },
    estimatedInterstateWages: { ...qldBase, estimatedInterstateWages: '1200000' },
    regionalEmployer: { ...qldBase, regionalEmployer: true },
    previousInterstateWagePayer: { ...qldBase, previousInterstateWagePayer: true },
    statedDeduction: { ...qldBase, statedDeduction: '50000' },
    statedPrimaryThreshold: { ...qldBase, statedPrimaryThreshold: '500000' },
    statedAdditionalThreshold: { ...qldBase, statedAdditionalThreshold: '500000' },
    groupMember: { ...qldBase, groupMember: true },
    employedAllYear: { ...qldBase, employedAllYear: false },
    scopeConfirmed: { ...qldBase, scopeConfirmed: false },
  };
  assert.deepEqual(Object.keys(changed).sort(), Object.keys(tool.inputSchema.properties).sort());
  for (const [key, input] of Object.entries(changed)) {
    const out = await tool.execute(input).then((r) => JSON.stringify(r), (e) => `refused: ${e.message}`);
    assert.notEqual(out, baseOut, key);
  }
});

test('the monthly payroll tax tool refuses invalid or unknown arguments cleanly', async () => {
  const tool = tools['payroll-tax-monthly'];
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], ['nsw', /input must be an object/],
    [{}, /year is required/], [{ ...ptmArgs, extra: 1 }, /extra is not an input/],
    ...['year', 'jurisdiction', 'month', 'taxableWages', 'interstateWages', 'estimatedTaxableWages',
      'estimatedInterstateWages', 'groupMember', 'employedAllYear'].map((k) => [without(ptmArgs, k), new RegExp(`${k} is required`)]),
    ...['year', 'jurisdiction', 'month', 'taxableWages', 'interstateWages', 'estimatedTaxableWages',
      'estimatedInterstateWages', 'statedDeduction', 'statedPrimaryThreshold', 'statedAdditionalThreshold'].map((k) =>
      [{ ...ptmArgs, [k]: 'bad' }, new RegExp(`${k} does not match`)]),
    ...['regionalEmployer', 'previousInterstateWagePayer', 'groupMember', 'employedAllYear', 'scopeConfirmed'].map((k) =>
      [{ ...ptmArgs, [k]: 'yes' }, new RegExp(`${k} must be true or false`)]),
    [{ ...ptmArgs, month: '2027-06' }, /June is not worked in New South Wales/],
    [{ ...ptmArgs, scopeConfirmed: false }, /Establish all stated scope conditions/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, JSON.stringify(input));
    assert.equal(error.constructor, Error);
    assert.match(error.message, message);
  }
});

const smsfAllocArgs = {
  incomeYear: '2025-26',
  accounts: [
    { label: 'Member A', kind: 'account_based_pension', openingBalance: '400000', age: 70,
      transactions: [{ date: '2025-12-31', type: 'pension_payment', amount: '20000' }] },
    { label: 'Member B', kind: 'accumulation', openingBalance: '200000',
      transactions: [{ date: '2025-07-01', type: 'concessional_contribution', amount: '20000' }] },
  ],
  netEarnings: '30000',
  incomeTax: '4500',
};

test('the SMSF member allocation tool returns member rows, checks pensions and refuses bad input', async () => {
  const tool = tools['smsf-member-allocation'];
  const r = await tool.execute(smsfAllocArgs);
  assert.deepEqual([r.period, r.amounts.contributions_tax, r.amounts.earnings_tax, r.amounts.closing_balances, r.currency, r.source],
    ['2025-26', '3000.00', '1500.00', '625500.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/smsf-member-allocation/']);
  assert.deepEqual([r.accounts[0].earnings_taxed, r.accounts[0].pension.minimum_met, r.accounts[1].closing_balance],
    [false, true, '226319.19']);
  const withOptionals = await tool.execute({
    ...smsfAllocArgs,
    allocationMethod: 'daily_weighted_balance',
    scopeConfirmed: true,
    accounts: [
      { label: 'Member A', kind: 'account_based_pension', openingBalance: '400000', age: 70, minimumException: true,
        transactions: [{ date: '2025-12-31', type: 'pension_payment', amount: '19000' }] },
      { label: 'Member B', kind: 'accumulation', openingBalance: '200000' },
    ],
    incomeTax: '1500',
  });
  assert.deepEqual([withOptionals.accounts[0].earnings_taxed, withOptionals.accounts[0].pension.shortfall, withOptionals.accounts[1].earnings_tax],
    [false, '1000.00', '1500.00']);
  for (const [bad, pattern] of [
    [null, /input must be an object/],
    [{}, /incomeYear is required/],
    [{ ...smsfAllocArgs, extra: 1 }, /extra is not an input/],
    [JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(smsfAllocArgs).slice(1)}`), /__proto__ is not an input/],
    [{ ...smsfAllocArgs, accounts: [] }, /1 to 30 member accounts/],
    [{ ...smsfAllocArgs, allocationMethod: 'pro_rata' }, /allocationMethod does not match/],
    [{ ...smsfAllocArgs, accounts: [{ label: 'TTR', kind: 'transition_to_retirement', openingBalance: '200000', age: 64 }] }, /reaches 65/],
    [{ ...smsfAllocArgs, accounts: [{ label: 'Acc', kind: 'accumulation', openingBalance: '100000', age: 60 }] }, /neither age nor minimumException/],
    [{ ...smsfAllocArgs, netEarnings: 'NaN' }, /netEarnings does not match/],
    [{ ...smsfAllocArgs, scopeConfirmed: false }, /Establish all stated scope conditions/],
  ]) {
    await assert.rejects(tool.execute(bad), pattern);
  }
  assert.equal(Object.prototype.polluted, undefined);
});

test('the Home Guarantee Scheme tool tests First Home and Family Home loans and refuses omitted or cross-stream facts', async () => {
  const tool = tools['home-guarantee'];
  const baseFirst = {
    year: '2026-27', stream: 'first_home', issueDate: '2026-08-03', area: 'nsw_capital_regional',
    propertyValue: '1500000.00', loanAmount: '1425000.00', borrowers: 2,
    noProperty10Years: true, adultCitizenOrResident: true, eligibleLender: true, ownerOccupied: true,
    principalAndInterest: true, term30Years: true,
  };
  const firstOut = await tool.execute({ ...baseFirst, scopeConfirmed: true });
  assert.deepEqual([firstOut.eligible, firstOut.price_cap, firstOut.deposit, firstOut.loan_to_value_ratio, firstOut.currency, firstOut.source],
    [true, '1500000.00', '75000.00', '95.00', 'AUD', 'https://duguid.com.au/tools/business-calculators/home-guarantee/']);
  const baseFamily = {
    year: '2026-27', stream: 'family_home', issueDate: '2026-08-03', area: 'sa_other',
    propertyValue: '500000', loanAmount: '490000', borrowers: 1,
    singleWithDependant: true, propertyInterestAllowed: true, noRelevantInterest: true,
    adultCitizenOrResident: true, eligibleLender: true, ownerOccupied: true, principalAndInterest: true, term30Years: true,
  };
  const famOut = await tool.execute(baseFamily);
  assert.deepEqual([famOut.stream, famOut.eligible, famOut.loan_to_value_ratio], ['family_home', true, '98.00']);
  const { noProperty10Years: _, ...withoutFact } = baseFirst;
  await assert.rejects(tool.execute(withoutFact), /not stated: no borrower has held a freehold interest/);
  await assert.rejects(tool.execute({ ...baseFirst, singleWithDependant: true }), /singleWithDependant is not an input of facts/);
  await assert.rejects(tool.execute({ ...baseFamily, noProperty10Years: true }), /noProperty10Years is not an input of facts/);
  await assert.rejects(tool.execute({ ...baseFirst, scopeConfirmed: false }), /scope/);
  for (const [bad, msg] of [
    [null, /input must be an object/],
    [{}, /year is required/],
    [{ ...baseFirst, extra: 1 }, /extra is not an input/],
    [{ ...baseFirst, borrowers: 0 }, /borrowers must be a whole number/],
    [{ ...baseFirst, stream: 'new_home' }, /stream does not match/],
    [{ ...baseFirst, issueDate: '2026-02-30' }, /issueDate must be a YYYY-MM-DD date/],
    [{ ...baseFirst, area: 'nt' }, /Northern Territory is one item/],
  ]) {
    await assert.rejects(tool.execute(bad), msg);
  }
});

const prCase = JSON.parse(readFileSync('_data/calculator_cases.json', 'utf8'))['payroll-tax-reconcile'].rows[0].call[0];
const prArgs = {
  jurisdiction: prCase.jurisdiction,
  taxableWages: prCase.taxable_wages,
  australianWages: prCase.australian_wages,
  groupMember: prCase.group_member,
  employedAllYear: prCase.employed_all_year,
  year: prCase.year,
  scopeConfirmed: true,
  regionalEmployer: prCase.regional_employer,
  periodicTax: prCase.periodic_tax,
  otherRefunds: prCase.other_refunds,
};

test('the annual payroll tax reconciliation WebMCP tool matches the engine and enforces its schema', async () => {
  const tool = tools['payroll-tax-reconcile'];
  const got = await tool.execute(prArgs);
  assert.deepEqual(got, {
    ...calculate.payrollTaxReconcile(prCase),
    currency: 'AUD',
    source: 'https://duguid.com.au/tools/business-calculators/payroll-tax-reconcile/',
  });
  const base = JSON.stringify(got);
  const changed = {
    jurisdiction: { jurisdiction: 'wa', taxableWages: '1104000.00', australianWages: '1104000.00', groupMember: false,
      employedAllYear: true, periodicTax: '7000.00' },
    taxableWages: { ...prArgs, taxableWages: '4100000.00' },
    australianWages: { ...prArgs, australianWages: '4500000.00' },
    groupMember: { ...prArgs, groupMember: true },
    employedAllYear: { ...prArgs, employedAllYear: false },
    year: { ...prArgs, year: '2026-27' },
    scopeConfirmed: { ...prArgs, scopeConfirmed: false },
    regionalEmployer: { ...prArgs, regionalEmployer: true },
    periodicTax: { ...prArgs, periodicTax: '175000.00' },
    periodicLevy: { jurisdiction: 'qld', taxableWages: '1356789.00', australianWages: '1789776.00', groupMember: false,
      employedAllYear: true, periodicTax: '20000.00', periodicLevy: '10.00' },
    otherRefunds: { ...prArgs, periodicTax: '190000.00', otherRefunds: '5000.00' },
  };
  assert.deepEqual(Object.keys(changed).sort(), Object.keys(tool.inputSchema.properties).sort());
  for (const [key, input] of Object.entries(changed)) {
    if (key === 'year') {
      assert.equal((await tool.execute(input)).period, '2026-27');
      continue;
    }
    const out = await tool.execute(input).then((r) => JSON.stringify(r), (e) => `refused: ${e.message}`);
    assert.notEqual(out, base, key);
  }
  const annual = await tool.execute({ jurisdiction: 'nsw', taxableWages: '1500000.00', australianWages: '1500000.00',
    groupMember: false, employedAllYear: true });
  assert.equal(annual.amounts.payroll_tax, '16350.00');
  assert.equal(annual.amounts.periodic_tax, undefined);
});

test('the annual payroll tax reconciliation tool refuses every malformed or out-of-scope input', async () => {
  const tool = tools['payroll-tax-reconcile'];
  const rows = [
    [null, /input must be an object/], [[], /input must be an object/], ['vic', /input must be an object/],
    [{}, /jurisdiction is required/], [{ ...prArgs, extra: 1 }, /extra is not an input/],
    [JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(prArgs).slice(1)}`), /__proto__ is not an input/],
    ...['jurisdiction', 'taxableWages', 'australianWages', 'groupMember', 'employedAllYear'].map((k) => [without(prArgs, k), new RegExp(`${k} is required`)]),
    ...['taxableWages', 'australianWages', 'periodicTax', 'otherRefunds'].flatMap((k) =>
      [null, 100, '-1', '1.001', '1e3', '99999999999999'].map((v) => [{ ...prArgs, [k]: v }, new RegExp(`${k} does not match`)])),
    [{ ...prArgs, jurisdiction: 'nz' }, /jurisdiction does not match/],
    [{ ...prArgs, year: '2025-26' }, /year does not match/],
    ...['groupMember', 'employedAllYear', 'scopeConfirmed', 'regionalEmployer'].flatMap((k) =>
      [null, 'yes', 1].map((v) => [{ ...prArgs, [k]: v }, new RegExp(`${k} must be true or false`)])),
    [without(prArgs, 'regionalEmployer'), /regionalEmployer is required for Victoria/],
    [{ ...prArgs, jurisdiction: 'nsw' }, /regionalEmployer is an input only for Victoria/],
    [{ jurisdiction: 'qld', taxableWages: '1500000', australianWages: '1500000', groupMember: false, employedAllYear: true,
      periodicTax: '1000' }, /periodicLevy is required for Queensland/],
    [{ ...prArgs, periodicLevy: '0' }, /periodicLevy is an input only for Queensland/],
    [{ jurisdiction: 'wa', taxableWages: '1500000', australianWages: '1500000', groupMember: false, employedAllYear: true,
      periodicTax: '1000', otherRefunds: '0' }, /otherRefunds is an input only/],
    [{ ...prArgs, australianWages: '4199999.99' }, /cannot be less than taxableWages/],
    [{ ...prArgs, groupMember: true }, /member of a group is not worked/],
    [{ ...prArgs, employedAllYear: false }, /part of the year is not worked/],
    [{ ...prArgs, scopeConfirmed: false }, /scope/],
  ];
  for (const [input, message] of rows) {
    const error = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(error instanceof Error, `${JSON.stringify(input)} was not refused`);
    assert.match(error.message, message, JSON.stringify(input));
  }
  assert.equal(Object.prototype.polluted, undefined);
});



test('the rent assistance tool works all situations and refuses uncovered or malformed inputs', async () => {
  const tool = tools['rent-assistance'];
  const base = { date: '2026-10-01', situation: 'single', fortnightlyRent: '400.00', scopeConfirmed: true,
    rateCalculator: true, paysPrivateRent: true, noDependentChildren: true, partnerNotVeteran: true };
  const r = await tool.execute(base);
  assert.deepEqual([r.rent_assistance, r.rates.rent_threshold, r.period, r.source],
    ['181.65', '157.80', '2026-27', 'https://duguid.com.au/tools/business-calculators/rent-assistance/']);
  assert.equal((await tool.execute({ ...base, date: '2026-07-01', situation: 'single_sharer', fortnightlyRent: '349.83' })).rent_assistance, '146.27');
  assert.equal((await tool.execute({ ...base, situation: 'couple_both_receive', fortnightlyRent: '400.00' })).rent_assistance, '54.08');
  await assert.rejects(tool.execute({ ...base, noDependentChildren: false }), /not stated: the person has no dependent child/);
  await assert.rejects(tool.execute({ date: '2026-10-01', situation: 'single', fortnightlyRent: '400.00', scopeConfirmed: true }), /not stated:/);
  await assert.rejects(tool.execute({ ...base, scopeConfirmed: false }), /scope/);
  await assert.rejects(tool.execute(without(base, 'scopeConfirmed')), /scopeConfirmed is required/);
  await assert.rejects(tool.execute({ ...base, date: '2026-06-30' }), /from 1 July 2026 to 19 March 2027/);
  for (const [bad, msg] of [
    [null, /input must be an object/],
    [{}, /date is required/],
    [{ ...base, extra: 1 }, /extra is not an input/],
    [{ ...base, situation: 'other' }, /situation does not match/],
    [{ ...base, fortnightlyRent: '-1' }, /fortnightlyRent does not match/],
    [{ ...base, paysPrivateRent: 'yes' }, /paysPrivateRent must be true or false/],
  ]) {
    await assert.rejects(tool.execute(bad), msg);
  }
});


test('calculate_ftb_part_b computes 2025-26 and 2026-27 FTB Part B rates and refuses invalid inputs cleanly', async () => {
  const tool = tools['ftb-part-b'];
  const base = {
    year: '2026-27',
    relationship: 'single',
    youngestChildAge: 4,
    adjustedTaxableIncome: '80000.00',
    incomeSupport: false,
    grandparent: false,
    energySupplement: false,
    scopeConfirmed: true,
    wholeYear: true,
    noParentalLeavePay: true,
    generalMethod: true,
  };
  const single = await tool.execute(base);
  assert.deepEqual(
    [single.period, single.relationship, single.nil_because, single.amounts.part_b_rate, single.source],
    ['2026-27', 'single', null, '5701.30', 'https://duguid.com.au/tools/business-calculators/ftb-part-b/'],
  );
  const couple = await tool.execute({
    ...base,
    relationship: 'couple',
    youngestChildAge: 16,
    adjustedTaxableIncome: '50000.00',
    partnerAdjustedTaxableIncome: '10000.00',
    incomeSupport: true,
    grandparent: true,
    energySupplement: true,
    seniorSecondary: true,
  });
  assert.equal(couple.amounts.lower_income, '10000.00');
  assert.equal(couple.amounts.part_b_rate, '3606.40');
  const nil13 = await tool.execute({ ...base, relationship: 'couple', partnerAdjustedTaxableIncome: '0.00', youngestChildAge: 13 });
  assert.equal(nil13.amounts.part_b_rate, '0.00');
  assert.match(nil13.nil_because, /clause 28D/);
  const scopeOff = await tool.execute({ ...base, scopeConfirmed: false }).then(() => null, (e) => e);
  assert.match(scopeOff.message, /Establish all stated scope conditions/);

  const drop = (k) => { const copy = { ...base }; delete copy[k]; return copy; };
  const badInputs = [
    [{ ...base, year: '2024-25' }, /year does not match/],
    [{ ...base, relationship: 'married' }, /relationship does not match/],
    [{ ...base, youngestChildAge: 19 }, /youngestChildAge/],
    [{ ...base, youngestChildAge: 4.5 }, /youngestChildAge/],
    [{ ...base, adjustedTaxableIncome: '-1' }, /adjustedTaxableIncome does not match/],
    [{ ...base, partnerAdjustedTaxableIncome: '1.00' }, /partnerAdjustedTaxableIncome must be 0\.00/],
    [{ ...base, wholeYear: false }, /every day/],
    [{ ...base, noParentalLeavePay: false }, /clause 28C/],
    [{ ...base, generalMethod: false }, /clause 29A/],
    [drop('wholeYear'), /every day/],
    [drop('noParentalLeavePay'), /clause 28C/],
    [drop('generalMethod'), /clause 29A/],
    [{ ...base, wholeYear: undefined }, /wholeYear must be true or false/],
    [{ ...base, youngestChildAge: 16 }, /senior secondary school child/],
    [{ ...base, youngestChildAge: 16, seniorSecondary: false }, /senior secondary school child/],
    [{ ...base, extra: 1 }, /extra is not an input of this tool/],
    // A fact that changes the rate is stated, never defaulted: a couple's partner income and each yes or no fact.
    [{ ...base, relationship: 'couple' }, /partnerAdjustedTaxableIncome is required for a couple/],
    [drop('incomeSupport'), /incomeSupport is required/],
    [drop('grandparent'), /grandparent is required/],
    [drop('energySupplement'), /energySupplement is required/],
    [drop('scopeConfirmed'), /scopeConfirmed is required/],
  ];
  for (const [input, pattern] of badInputs) {
    const err = await tool.execute(input).then(() => null, (e) => e);
    assert.ok(err instanceof Error, JSON.stringify(input));
    assert.match(err.message, pattern, JSON.stringify(input));
  }
  assert.equal(Object.prototype.polluted, undefined);
});

// Fresh-context review findings: each tool says what its page says it does not cover (read 4 December 2026).
test('the JobSeeker, rent assistance and FTB Part B tools state their legal limits', () => {
  assert.match(tools['jobseeker-payment'].inputSchema.properties.partner.description, /under Age Pension age.*not worked/);
  assert.match(tools['rent-assistance'].description, /does not apply to a person who pays board and lodging.*disability support pension or carer payment \(s 5A\(2\)\)/);
  assert.match(tools['rent-assistance'].inputSchema.properties.situation.description, /single_sharer is not for a recipient of disability support pension/);
  const ftb = tools['ftb-part-b'];
  assert.match(ftb.description, /entitled to FTB on 19 September 2016 and continuously since \(clause 29AA\)/);
  assert.match(ftb.description, /does not establish eligibility \(residence, FTB child status or care\), which Services Australia decides/);
  assert.match(ftb.description, /Part-year income support, a youngest child turning 5 or 13 in the year/);
  assert.match(ftb.inputSchema.properties.incomeSupport.description, /every day of the year \(clause 28B\(2\)/);
  assert.match(ftb.inputSchema.properties.youngestChildAge.description, /last day of the income year.*s 22B\(1\)\(a\)\(i\)/);
  assert.match(ftb.inputSchema.properties.energySupplement.description, /19 September 2016 and continuously since/);
});

test('each page can build its descriptor from just its own modules', async () => {
  for (const [kind, expected] of Object.entries(calculatorTools(calculate))) {
    const engines = await loadBusinessCalculators([kind]);
    const actual = await businessTool(kind, new Proxy(engines, {
      get(target, key) {
        assert.ok(Object.hasOwn(target, key), `${kind} needs ${key}`);
        return target[key];
      },
    }));
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)), kind);
  }
  assert.deepEqual(await loadBusinessCalculators(['constructor', '../test']), {});
  assert.equal(await businessTool('constructor', {}), undefined);
  assert.equal(await businessTool('../test', {}), undefined);
  assert.equal((await loadBusinessCalculators(['gst'])).tofaAccruals, undefined);
});

test('the draft registrar takes precedence and keeps legacy tools executable', async () => {
  const manager = { registerTool(descriptor) { return descriptor; } };
  const modern = registrar({ toolManager: manager, document: { modelContext: manager } })(tool);
  assert.equal(modern.name, tool.name);
  assert.equal(modern.naturalLanguageProperties.inputSchema, tool.inputSchema);
  assert.equal(modern.naturalLanguageProperties.annotations.untrustedContentHint, true);
  assert.deepEqual(modern.naturalLanguageProperties.outputSchema, { type: 'object' });
  assert.deepEqual(await modern.execute({ amount: '10' }), await tool.execute({ amount: '10' }));
  assert.equal(registrar({ document: { modelContext: manager } })(tool), tool);
  assert.equal(registrar({ navigator: { modelContext: manager } })(tool), tool);
  assert.equal(registrar({}), null);
});

test('tool input errors stay bounded and Ozzit rejects invalid names', async () => {
  await assert.rejects(tool.execute({ ['x'.repeat(100000)]: 1 }), /That field is not an input/);
  await assert.rejects(lookup.execute(null), /function name/);
  await assert.rejects(lookup.execute({ name: 'x'.repeat(81) }), /name does not match/);
});

test('each individual tax page can build its descriptor without the other result modules', async () => {
  for (const [kind, expected] of Object.entries(individualTaxTools(individualEngines))) {
    const { engines } = await loadIndividualCalculators([kind]);
    assert.equal(JSON.stringify(individualTaxTools(engines)[kind]), JSON.stringify(expected), kind);
  }
});

test('TOFA handles 360 monthly intervals without dropping any results', async () => {
  const end = '2051-06-30';
  const result = await tools['tofa-accruals'].execute({ ...tofaArgs, end, intervalMonths: 1,
    financialBenefits: [{ date: tofaArgs.start, amount: '-1000.00' }, { date: end, amount: '1500.00' }] });
  assert.equal(result.intervals.length, 360);
  assert.equal(result.income_years.length, 30);
});
