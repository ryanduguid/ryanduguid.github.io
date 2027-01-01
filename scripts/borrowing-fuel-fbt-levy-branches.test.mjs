// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The borrowing expenses accounting column, the fuel tax credit basic heavy vehicle rows and
// refusals, the FBT loan and meal entertainment forms, the levy's annual salary branch and the
// contractor and employee comparison's super, GST and section 12(3) answers: cases the pages'
// opening examples reach only in the browser, or not at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as calculations from '../assets/business-calculators.mjs';
import { borrowingAccounting, borrowingFormInput, borrowingInputsText, borrowingResult, borrowingSchedule } from '../assets/borrowing-expenses.mjs';
import { fuelTaxCredits, fuelTaxCreditsResult } from '../assets/fuel-tax-credits.mjs';
import { fbtBenefitResult } from '../assets/fbt-benefit-forms.mjs';
import { compute, computeEntry } from '../assets/levy-form.mjs';
import { contractorEmployee, contractorEmployeeResult, contractorFormInput } from '../assets/contractor-employee.mjs';
import { aud, formReader } from './form-fields.mjs';

const borrowingForm = readFileSync('_includes/calculators/borrowing-expenses.html', 'utf8');
const fuelForm = readFileSync('_includes/calculators/fuel-tax-credits.html', 'utf8');
const fbtLoanForm = readFileSync('_includes/calculators/fbt-loan.html', 'utf8');
const fbtMealForm = readFileSync('_includes/calculators/fbt-meal-entertainment.html', 'utf8');

/** Dollars from the pages' money text: '-$1,234.50' is -1234.5. @param {string} text */
const dollars = (text) => Number(text.replace(/[$,]/g, ''));

test('the borrowing accounting column sets each loan’s effective rate and the asked year’s costs beside section 25-25', () => {
  const r = borrowingResult(formReader(borrowingForm, { accounting: 'yes', 'qualifying-1': 'yes' }), aud);
  const rows = new Map(r.rows);
  for (const n of [1, 2]) assert.match(rows.get(`Loan ${n}: effective interest rate (AASB 9)`), /^\d+\.\d{4}% a year$/);
  const asked = r.tables.accounting.find((row) => row[0] === '2024-25');
  assert.deepEqual([rows.get('Accounting borrowing costs for 2024-25'), rows.get('Section 25-25 amount less accounting costs, 2024-25')],
    [asked[2], asked[3]]);
  const deductions = new Map(r.tables.years.map(([year, , deduction]) => [year, deduction]));
  for (const [year, tax, cost, difference] of r.tables.accounting) {
    assert.equal(tax, deductions.get(year) ?? aud(0), year);
    assert.equal(dollars(difference), Math.round((dollars(tax) - dollars(cost)) * 100) / 100, year);
  }
  assert.match(r.note, /Loan 1: a qualifying asset: these borrowing costs, with the interest, are capitalised/);
});

test('a borrowing form with use by year leaves a schedule refusal to the calculation', () => {
  const value = formReader(borrowingForm, { 'start-1': '2030-01-01', 'use-by-year-1': '2024-25 50' });
  assert.deepEqual(borrowingFormInput(value).loans[0].loan_start, '2030-01-01');
  assert.throws(() => borrowingResult(value, aud), { message: /^The money for loan 1 was first borrowed after the /, field: 'start-1' });
});

test('the fuel tax credit basic method shows the public road and other litres at their own rates', () => {
  const r = fuelTaxCreditsResult(formReader(fuelForm, { 'basic-litres': '11430', 'basic-total-km': '32000', 'basic-weight': '32',
    'basic-acquired': '2026-09-30', 'small-claimant': 'yes' }), aud);
  const lines = r.rows.slice(0, -4).reduce((cents, [, credit]) => cents + Math.round(dollars(credit) * 100), 0);
  const total = (lines + 234743 + 21974) / 100;
  assert.deepEqual(r.rows.slice(-4), [
    ['Heavy vehicle: 11,020.8 litres on public roads (31,488 km × 0.35 L/km) at 21.3 cents a litre', '$2,347.43'],
    ['Heavy vehicle: the other 409.2 litres at 53.7 cents a litre', '$219.74'],
    ['Fuel tax credits', aud(total)],
    ['Label 7D on the BAS, in whole dollars', aud(Math.floor(total))]]);
});

test('fuel tax credits refuse a line, method or tax period they cannot work', () => {
  const line = { fuel: 'diesel', use: 'other_business', acquired: '2026-09-30', quantity: '1' };
  const method2 = (period, lines = [line]) => ({ year: '2026-27', small_claimant: true, rate_at_period_end: period, lines });
  const heavy = { method: 'basic_heavy_vehicle', fuel: 'diesel', acquired: '2026-09-30', litres: '100', total_km: '1000',
    rigid_truck_gross_weight_tonnes: '32' };
  for (const [input, code, message] of [
    [{ year: '2026-27', lines: [{ ...line, quantity: '-1' }] }, 'fuel_tax_credits.quantity_invalid', /^Line 1: enter the litres as a number of 0 or more/],
    [{ year: '2026-27', lines: [{ ...line, method: 'guess' }] }, 'fuel_tax_credits.method_invalid', /^Line 1: the method must be/],
    [method2('2026-07-01'), 'fuel_tax_credits.period_invalid', /first and last days/],
    [method2({ start: '2026-10-01', end: '2026-09-30' }), 'fuel_tax_credits.fact_conflict', /start on or before it ends/],
    [method2({ start: '2026-10-01', end: '2026-12-31' }), 'fuel_tax_credits.fact_conflict', /^Line 1 was acquired outside the tax period/],
    [method2({ start: '2026-07-01', end: '2026-09-30' }, [{ ...line, fuel: 'lpg' }]), 'fuel_tax_credits.simplified_method_unavailable',
      /covers liquid fuels only \(paragraph 4\(b\)\), not LPG/],
    [{ year: '2026-27', lines: [heavy] }, 'input.missing_field', /^Say whether the business is a small claimant/],
  ]) assert.throws(() => fuelTaxCredits(input), { code, message }, code);
});

/** The form a page include opens with: its data attributes as the browser's dataset. @param {string} include */
const pageForm = (include) => {
  const tag = /** @type {string} */ (include.match(/<form\b[^>]*>/)?.[0]);
  const dataset = Object.fromEntries([...tag.matchAll(/\bdata-([a-z-]+)="([^"]*)"/g)]
    .map(([, name, text]) => [name.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), text]));
  return { dataset };
};

/** The opening example an include shows: its inputs, rows and principal row. @param {string} include */
const openingExample = (include) => {
  const [, inputs, rows, principal] = /** @type {RegExpMatchArray} */ (include.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"/));
  return { inputs, rows: rows.split(';').map((row) => row.split('|')), principal: Number(principal) };
};

for (const [name, include] of [['FBT loan', fbtLoanForm], ['FBT meal entertainment 50/50 split', fbtMealForm]]) {
  test(`the ${name} form opens on the result its calculation gives`, () => {
    const value = formReader(include);
    const r = fbtBenefitResult(pageForm(include), calculations, { aud, value, money: (field) => aud(Number(value(field))) });
    // The page puts the form's data-period before the inputs.
    assert.deepEqual({ inputs: `${pageForm(include).dataset.period}, ${r.inputs}`, rows: r.rows, principal: r.principal }, openingExample(include));
  });
}

test('the levy’s annual salary branch grosses up the sacrifice and adds only bonuses paid at least monthly', () => {
  const r = computeEntry({ reportingMonth: '2026-06', branch: 'annual', annualSalary: 10000, sacrificed: 500,
    bonuses: [{ amount: 200, frequency: 'monthly' }, { amount: 5000, frequency: 'annually' }] });
  assert.deepEqual(r, { branch: 's 3B(2)', eligibleWagesCents: 1070000, reportingMonth: '2026-06' });
});

test('the levy form reads each bonus row, a blank amount as nil', () => {
  const field = (value) => ({ value });
  const bonus = (amount, frequency) => {
    const parts = new Map([['.bonus-amount', field(amount)], ['.bonus-frequency', field(frequency)]]);
    return { querySelector: (selector) => parts.get(selector) };
  };
  const form = {
    elements: { reportingMonth: field('2026-06'), annualSalary: field('8000') },
    querySelector: () => field('annual'),
    querySelectorAll: (selector) => (selector === '.bonus-row' ? [bonus('300', 'fortnightly'), bonus('', 'weekly')] : []),
  };
  assert.equal(compute(form).eligibleWagesCents, 830000);
});

const loan = (over = {}) => ({ borrowing_expenses: '1600.00', loan_start: '2020-07-03', loan_term_end: '2045-07-02', repaid_on: null,
  income_use: '1', section_26_50_applies: false, ...over });
/** The refusal code a borrowing schedule gives, or 'computed'. @param {any} input */
const scheduleCode = (input) => {
  try {
    borrowingSchedule(input);
  } catch (error) {
    return /** @type {{code?: string}} */ (error).code;
  }
  return 'computed';
};

test('a borrowing schedule refuses inputs and loans it cannot read, naming the loan', () => {
  const one = (over) => scheduleCode({ year: '2024-25', loans: [loan(over)] });
  assert.equal(scheduleCode({ year: '2024-25', loans: [loan()], lender: 'bank' }), 'input.field_unknown');
  assert.equal(scheduleCode({ year: '2024-25', loans: [] }), 'borrowing.loans_invalid');
  assert.equal(scheduleCode({ year: '2024-25', loans: 'one' }), 'borrowing.loans_invalid');
  for (const value of [null, [loan()], 'loan']) assert.equal(scheduleCode({ year: '2024-25', loans: [value] }), 'borrowing.loans_invalid');
  const noRepaid = loan();
  delete noRepaid.repaid_on;
  assert.throws(() => borrowingSchedule({ year: '2024-25', loans: [loan(), noRepaid] }),
    { code: 'borrowing.loan_fact_missing', message: 'loan 2: repaid_on is required.' });
  for (const start of [20200703, '2020-7-3', '1899-12-31', '2101-01-01', '2021-02-30']) assert.equal(one({ loan_start: start }), 'input.date_invalid', String(start));
  for (const refinances of [-1, 1.5, '1']) assert.equal(one({ refinances }), 'borrowing.refinance_invalid', String(refinances));
});

test('a borrowing schedule takes income use by year only as one fraction for each year of the spread', () => {
  const years = { '2020-21': '1', '2021-22': '1', '2022-23': '1', '2023-24': '1', '2024-25': '1', '2025-26': '1' };
  const use = (income_use) => scheduleCode({ year: '2024-25', loans: [loan({ income_use })] });
  assert.equal(use(years), 'computed');
  assert.equal(use({ ...years, '2025-26': '2' }), 'borrowing.income_use_invalid');
  const short = { ...years };
  delete short['2025-26'];
  assert.equal(use({ ...short, '2026-27': '1' }), 'borrowing.income_use_invalid');
  assert.equal(use(short), 'borrowing.income_use_invalid');
  assert.equal(use(['1']), 'borrowing.income_use_invalid');
});

test('other borrowing expenses must be amounts keyed by income year', () => {
  const other = (value) => scheduleCode({ year: '2024-25', loans: [loan()], other_borrowing_expenses: value });
  assert.equal(other({ '2024-25': '10.50' }), 'computed');
  for (const value of [null, ['10'], '10', { '2024-26': '10' }, { '2024': '10' }, { '2024-25': 10 }, { '2024-25': '1e3' }]) {
    assert.equal(other(value), 'borrowing.other_expenses_invalid', JSON.stringify(value));
  }
});

test('the borrowing accounting column refuses facts it cannot work', () => {
  const facts = (over = {}) => ({ amount: '1000', annual_rate: '6', payments: '12', balloon_percent: '0', qualifying_asset: false, ...over });
  const account = (loans, accounting) => {
    const input = { year: '2026-27', loans, accounting };
    return () => borrowingAccounting(input, borrowingSchedule(input));
  };
  const late = loan({ loan_start: '2026-07-01', loan_term_end: null, borrowing_expenses: '999.99' });
  assert.throws(account([late], [facts(), facts()]), { code: 'accounting.facts_invalid' });
  assert.throws(account([late], {}), { code: 'accounting.facts_invalid' });
  assert.throws(account([late], [null]), { code: 'input.flag_invalid', message: 'loan 1: qualifying_asset must be a boolean.' });
  assert.throws(account([late], [facts({ qualifying_asset: 'no' })]), { code: 'input.flag_invalid' });
  assert.throws(account([late], [facts({ lender: 'bank' })]), { code: 'input.field_unknown' });
  // The costs leave a cent borrowed: the payments are worth more than that even at 100% a month.
  assert.throws(account([late], [facts()]), { code: 'accounting.rate_out_of_range' });
  assert.throws(account([{ ...late, borrowing_expenses: '1000.00' }], [facts()]), { code: 'accounting.costs_exceed_amount' });
});

const borrowingField = (changes) => formReader(borrowingForm, { 'expenses-2': '', ...changes });

test('the borrowing form refuses a percentage or a use by year it cannot read', () => {
  assert.throws(() => borrowingFormInput(borrowingField({ 'use-1': 'all' })), { message: 'Loan 1: enter a percentage from 0 to 100.' });
  assert.throws(() => borrowingFormInput(borrowingField({ 'use-1': '100.5' })), { message: 'Loan 1: enter a percentage from 0 to 100.' });
  assert.throws(() => borrowingFormInput(borrowingField({ 'use-by-year-1': '2024-25 half' })), { message: /^Loan 1: write the use by year/ });
});

test('the borrowing page shows a balloon, other expenses, the flagged years and a loan of $100 or less', () => {
  const r = borrowingResult(borrowingField({ year: '2027-28', 'start-1': '2027-07-01', 'term-end-1': '', accounting: 'yes', 'balloon-1': '10',
    'other-amount': '20.00', 'other-year': '2027-28' }), aud);
  assert.match(r.inputs, /^2027-28; loan 1: .* \$300,000\.00 borrowed at 6% over 300 monthly payments with a 10% balloon; other borrowing expenses \$20\.00 in 2027-28$/);
  assert.deepEqual(r.tables.years.map((row) => [row[0], row[3]]),
    [['2027-28', 's 26-155'], ['2028-29', 's 26-155, projected'], ['2029-30', 's 26-155, projected'], ['2030-31', 's 26-155, projected'],
      ['2031-32', 's 26-155, projected']]);
  const whole = borrowingResult(borrowingField({ 'expenses-1': '100.00', 'start-1': '2024-07-01' }), aud);
  assert.deepEqual(whole.tables.loans, [['Loan 1, 2024-25', '$100.00', 'not spread', '$100.00', '100%', '$100.00', '']]);
});

test('the borrowing page gives nil for a year after the loans end, and no note before the warnings begin', () => {
  const after = borrowingResult(borrowingField({ 'start-1': '2020-07-03', 'repaid-1': '2021-06-30', accounting: 'yes' }), aud);
  const rows = new Map(after.rows);
  assert.deepEqual([rows.get('Section 25-25 amount for 2024-25'), rows.get('Accounting borrowing costs for 2024-25'),
    rows.get('Section 25-25 amount less accounting costs, 2024-25')], ['$0.00', '$0.00', '$0.00']);
  // The accounting note writes its own dates in words too.
  assert.doesNotMatch(borrowingResult(borrowingField({ 'repaid-1': '2037-04-15', accounting: 'yes' }), aud).note, /\d{4}-\d{2}-\d{2}/);
  const early = borrowingResult(borrowingField({ year: '2017-18', 'start-1': '2017-07-01', 'term-end-1': '2018-06-30' }), aud);
  assert.equal(early.note, undefined);
  assert.equal(borrowingInputsText({ year: '2017-18', loans: [loan({ loan_start: '2017-07-01' })], accounting: [
    { amount: '1000', annual_rate: '6', payments: '12', balloon_percent: '0', qualifying_asset: false }] }, aud),
  '2017-18; loan 1: $1,600.00 of borrowing expenses from 1 July 2017, contract to 2 July 2045, 100% income use, $1,000.00 borrowed at 6% over 12 monthly payments');
});

// The super guarantee rate for 2025-26 is 12% (the ATO's 'Super guarantee',
// https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/super-guarantee, read 29 November 2026).
// $100,000 salary for 38 hours a week with 4 weeks' annual leave at a 17.5% loading that is not ordinary time earnings and
// 2 weeks' other leave: loading $100,000 x 4/52 x 17.5% = $1,346.15, wages $101,346.15, super $12,000. The contractor at $60
// an hour works 38 x 46 = 1,748 hours for $104,880; every element of s 12(3) holds, so super is 12%, $12,585.60.
test('the contractor and employee comparison counts super in payroll tax and workers compensation only when told to', () => {
  const contractorForm = readFileSync('_includes/calculators/contractor-employee.html', 'utf8');
  const form = (changes) => formReader(contractorForm, { year: '2025-26', hours: '38', salary: '100000',
    'annual-leave': '4', 'other-leave': '2', loading: '17.5', 'loading-qualifying': 'no', 'payroll-rate': '5', 'payroll-super': 'yes',
    'wc-rate': '2', 'wc-super': 'no', rate: '60', 'non-labour': '0', expenses: '0', 'own-super': '0', gst: 'yes', credits: 'no',
    individual: 'yes', delegate: 'no', result: 'no', 'contractor-payroll': 'yes', 'contractor-wc': 'yes', ...changes });
  const result = (changes) => contractorEmployeeResult(form(changes), aud);
  const labourShare = (changes) => contractorEmployee(contractorFormInput(form(changes))).labourShare;
  const rows = (r) => new Map(r.rows);
  // Payroll tax at 5% with super, workers compensation at 2% without: employee $5,667.31 and $2,026.92, cost $121,040.38;
  // contractor $5,873.28 and $2,097.60, plus GST of $10,488 it cannot claim, cost $135,924.48.
  const payrollSuper = result({});
  assert.equal(rows(payrollSuper).get('Employee: payroll tax'), '$5,667.31');
  assert.equal(rows(payrollSuper).get('Employee: workers compensation'), '$2,026.92');
  assert.equal(rows(payrollSuper).get('Contractor: payroll tax'), '$5,873.28');
  assert.equal(rows(payrollSuper).get('Contractor: workers compensation'), '$2,097.60');
  assert.equal(rows(payrollSuper).get('Contractor: GST, not claimable'), '$10,488.00');
  assert.deepEqual(payrollSuper.rows[payrollSuper.principal], ['Cost to the business: employee less contractor', '-$14,884.10']);
  // The other way round, with the GST claimed: employee $5,067.31 and $2,266.92, contractor $5,244.00 and $2,349.31.
  const wcSuper = result({ 'payroll-super': 'no', 'wc-super': 'yes', credits: 'yes' });
  assert.equal(rows(wcSuper).get('Employee: payroll tax'), '$5,067.31');
  assert.equal(rows(wcSuper).get('Employee: workers compensation'), '$2,266.92');
  assert.equal(rows(wcSuper).get('Contractor: payroll tax'), '$5,244.00');
  assert.equal(rows(wcSuper).get('Contractor: workers compensation'), '$2,349.31');
  assert.equal(rows(wcSuper).get('Contractor: GST, claimed back as a credit'), '$10,488.00');
  assert.deepEqual(wcSuper.rows[wcSuper.principal], ['Cost to the business: employee less contractor', '-$4,378.53']);
  // A contract with an entity, for a result: no super, and the note names both failed elements.
  const entity = result({ individual: 'no', result: 'yes' });
  assert.equal(rows(entity).get('Contractor: super guarantee under section 12(3), not owed'), '$0.00');
  assert.match(entity.note, /no super guarantee: the contract is not with the person as an individual; the contract is for a result\. The/);
  // No fee: a labour share of nil, so labour is not more than half the fee, and the employee costs more.
  const nothing = result({ rate: '0', gst: 'no' });
  assert.equal(rows(nothing).get('Contractor: GST, none as not registered'), '$0.00');
  assert.match(nothing.note, /no super guarantee: labour is not more than half the fee\. If labour is still the main thing/);
  assert.deepEqual(nothing.rows[nothing.principal], ['Cost to the business: employee less contractor', '$121,040.38']);
  // The labour share the agent tool reports: all of the fee, exactly half when $52,440 of it is not labour, and nil with no fee.
  assert.deepEqual([labourShare({}), labourShare({ 'non-labour': '52440' }), labourShare({ rate: '0' })], [100, 50, 0]);
});
