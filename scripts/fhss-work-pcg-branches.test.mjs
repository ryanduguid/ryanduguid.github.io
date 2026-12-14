// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// FHSS refusals and the contribution estimate's form rows, the car work expense methods and the PCG
// 2021/4 allocation result, then the payday super tool's optional answers and the mode field check: cases the
// pages' opening examples and the engine suites do not reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fhss } from '../assets/fhss.mjs';
import { fhssResult } from '../assets/fhss-result.mjs';
import { workExpensesResult } from '../assets/work-expenses-result.mjs';
import { workExpenses } from '../assets/work-expenses.mjs';
import { pcgAllocationResult } from '../assets/pcg-2021-4.mjs';
import * as calculate from '../assets/business-calculators.mjs';
import { calculatorTools, fhssTools } from '../assets/webmcp-tools.mjs';
import { LAST_SIC_DAY } from '../assets/fhss-contributions.mjs';
import { checkModeFields } from '../assets/webmcp-business-b-payroll.mjs';
import { aud, formReader } from './form-fields.mjs';

const stated = { scopeConfirmed: true, mode: 'stated', determinationDate: '2025-06-20', concessional: '8500',
  nonConcessional: '5000', associatedEarnings: '850', withholdingBasis: 'unable', debtOffset: '0' };
const estimate = (contributions, extra = {}) => ({ scopeConfirmed: true, mode: 'estimate', determinationDate: '2024-12-15',
  determinationRequested: '2024-12-01', contributions, withholdingBasis: 'unable', ...extra });
const paid = (date, amount = '1500', kind = 'personal') => ({ date, amount, kind });

test('FHSS refuses a basis that is neither a determination nor an estimate', () => {
  assert.throws(() => fhss({ ...stated, mode: 'guess' }), { code: 'fhss.basis_invalid' });
});

test('FHSS refuses a determination before 1 July 2018', () => {
  assert.throws(() => fhss({ ...stated, determinationDate: '2018-06-30' }), { code: 'period.unsupported',
    message: 'Use a determination date from 1 July 2018.' });
});

test('FHSS refuses release amounts that do not fit the determination', () => {
  assert.throws(() => fhss({ ...stated, requestedAmount: '14351' }), { code: 'fhss.request_exceeds_maximum' });
  assert.throws(() => fhss({ ...stated, releaseRequestDate: '2025-06-19' }), { code: 'fhss.release_before_determination' });
  assert.throws(() => fhss({ ...stated, actualRelease: '10000' }), { code: 'fhss.actual_requires_determination' });
  assert.throws(() => fhss({ ...stated, withholdingBasis: 'actual', withholdingAmount: '14351', releaseRequestDate: '2025-07-01',
    actualRelease: '14350' }), { code: 'fhss.withholding_exceeds_release' });
  assert.throws(() => fhss({ ...stated, debtOffset: '14000' }), { code: 'fhss.debt_exceeds_net_release' });
});

test('FHSS contribution estimates refuse dates, amounts and rows it cannot count', () => {
  const refused = [
    [[paid('2020-7-15')], 'input.date_invalid'],
    [[paid('2020-07-15', '-5')], 'input.amount_invalid'],
    [[], 'fhss.contributions_invalid'],
    [[{ ...paid('2020-07-15'), note: 'x' }], 'fhss.contributions_invalid'],
    [[paid('2017-06-30')], 'fhss.contribution_out_of_period'],
    [[paid('2020-07-15', '1500', 'spouse')], 'fhss.contribution_kind_invalid'],
    [[paid('2020-07-15', '0')], 'input.amount_invalid'],
  ];
  for (const [contributions, code] of refused) {
    assert.throws(() => fhss(estimate(contributions)), { code }, JSON.stringify(contributions));
  }
  const elevenYears = Array.from({ length: 11 }, (_, i) => ({ financial_year: `${2013 + i}-${String(14 + i).padStart(2, '0')}`, amount: '1' }));
  assert.throws(() => fhss(estimate([paid('2020-07-15')], { deductions: elevenYears })), { code: 'fhss.deductions_invalid' });
  assert.throws(() => fhss(estimate([paid('2020-07-15')], { deductions: 'none' })), { code: 'fhss.deductions_invalid' });
  assert.throws(() => fhss(estimate([paid('2020-07-15')], { determinationRequested: '2018-06-30' })),
    { code: 'fhss.determination_requested_invalid' });
  assert.throws(() => fhss(estimate([paid('2020-07-15')], { deductions: [{ financial_year: '2019-20', amount: '1' }] })),
    { code: 'fhss.deductions_invalid', message: "The deduction for 2019-20 exceeds this year's personal contributions." });
});

test('FHSS refuses a marginal withholding basis without a rate from 0% to 45%', () => {
  for (const marginalPercent of [undefined, '46', '12.']) {
    assert.throws(() => fhss({ ...stated, withholdingBasis: 'marginal', marginalPercent }), { code: 'input.fraction_invalid' });
  }
});

const fhssForm = (changes) => formReader(readFileSync('_includes/calculators/fhss.html', 'utf8'), { scope: 'yes', 'withholding-basis': 'unable', 'debt-offset': '0', transition: '',
  mode: 'estimate', 'determination-date': '2024-12-15', 'determination-requested': '2024-12-01', deductions: '', ...changes });

test('the FHSS estimate form lists each contribution and the eligible contribution limits', () => {
  const r = fhssResult(fhssForm({ contributions: '2020-07-15, 1500, employer_voluntary\n\n2021-08-15,2000,personal\r\n' }), aud);
  const rows = new Map(r.rows);
  assert.equal(rows.get('Eligible contribution limit per year'), '$15,000.00');
  assert.equal(rows.get('Total eligible contribution limit'), '$50,000.00');
  assert.equal(rows.get('Concessional component (85%)'), '$1,275.00');
  assert.deepEqual(r.tables['fhss-contributions'].map((row) => row.slice(0, 4)), [
    ['2020-07-15 · Salary sacrifice', 'Concessional', '$1,500.00', '$1,500.00'],
    ['2021-08-15 · Personal', 'Non-concessional', '$2,000.00', '$2,000.00']]);
});

test('the FHSS estimate form refuses a line without a date, amount and kind, and an oversized list', () => {
  assert.throws(() => fhssResult(fhssForm({ contributions: '2020-07-15,1500,personal\n2020-08-15,1500' }), aud),
    { message: 'Contributions, line 2: enter date, amount, kind.' });
  assert.throws(() => fhssResult(fhssForm({ contributions: '2020-07-15,1500,personal', deductions: '2020-21,' }), aud),
    { message: 'Personal deductions, line 1: enter financial_year, amount.' });
  assert.throws(() => fhssResult(fhssForm({ contributions: 'x'.repeat(600001) }), aud), { message: 'Contributions is too long.' });
});

test('the FHSS estimate table orders capped, split and same-day contributions', () => {
  const r = fhssResult(fhssForm({ deductions: '2020-21,400', contributions: [
    '2017-08-01,15000,employer_voluntary', '2017-08-01,100,employer_voluntary', '2020-07-15,1000,personal',
    '2020-07-15,200,employer_voluntary', '2021-08-01,300,employer_voluntary', '2021-08-01,500,personal'].join('\n') }), aud);
  const table = r.tables['fhss-contributions'];
  // The 2017-18 cap leaves nothing for the second same-day payment; the partly deducted personal
  // contribution splits, with its earnings shown once; a same-day personal payment counts first.
  assert.deepEqual(table.map((row) => row.slice(0, 5)), [
    ['2017-08-01 · Salary sacrifice', 'Concessional', '$15,000.00', '$15,000.00', '2017-07-01'],
    ['2017-08-01 · Salary sacrifice', 'Concessional', '$100.00', '$0.00', ''],
    ['2020-07-15 · Personal', 'Non-concessional', '$600.00', '$600.00', '2020-07-01'],
    ['2020-07-15 · Personal', 'Concessional', '$400.00', '$400.00', '2020-07-01'],
    ['2020-07-15 · Salary sacrifice', 'Concessional', '$200.00', '$200.00', '2020-07-01'],
    ['2021-08-01 · Personal', 'Non-concessional', '$500.00', '$500.00', '2021-08-01'],
    ['2021-08-01 · Salary sacrifice', 'Concessional', '$300.00', '$300.00', '2021-08-01']]);
  assert.equal(table[1][5], '$0.00');
  assert.equal(table[3][5], '');
  assert.notEqual(table[2][5], '');
});

const statedForm = (changes) => fhssForm({ mode: 'stated', 'determination-date': '2025-06-20', concessional: '8500',
  'non-concessional': '5000', 'associated-earnings': '850', ...changes });

test('the FHSS estimate request date, its help text and descriptions stop at the last verified SIC day', () => {
  const page = readFileSync('_includes/calculators/fhss.html', 'utf8');
  const input = (name) => page.split('<input').slice(1).map((tag) => tag.split('>')[0]).find((tag) => tag.includes(`name="${name}"`));
  const day = new Date(`${LAST_SIC_DAY}T00:00Z`);
  const longDay = day.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const nextDay = new Date(day.getTime() + 86400000).toISOString().slice(0, 10);
  assert.ok(input('determination-requested').includes(` max="${LAST_SIC_DAY}" `));
  for (const shared of ['determination-date', 'release-request-date']) assert.doesNotMatch(input(shared), / max=/);
  assert.equal(page.split(`determinations through ${longDay}.`).length, 3);
  assert.ok(readFileSync('llms.txt', 'utf8').includes(`SIC quarters through ${longDay}.`));
  const tool = fhssTools({ fhss }).fhss;
  assert.ok(tool.description.includes(`verified SIC rates through ${longDay};`));
  assert.ok(tool.inputSchema.properties.determinationDate.description.includes(`through ${LAST_SIC_DAY} for estimate mode`));
  const ledger = (date) => fhssForm({ contributions: '2024-01-01,7000,personal', 'determination-date': date, 'determination-requested': date });
  assert.match(new Map(fhssResult(ledger(LAST_SIC_DAY), aud).rows).get('Estimated maximum release amount'), /^\$[\d,]+\.\d\d$/);
  assert.throws(() => fhssResult(ledger(nextDay), aud),
    (error) => error.code === 'fhss.rate_unpublished' && error.message.includes(`through ${longDay},`));
  assert.equal(new Map(fhssResult(statedForm({ 'determination-date': nextDay, 'release-request-date': nextDay }), aud).rows)
    .get('Maximum release amount'), '$14,350.00');
});

test('the FHSS determination form reports an actual release and the actual amount withheld', () => {
  const r = fhssResult(statedForm({ 'requested-amount': '12000', 'actual-release': '10000', 'release-request-date': '2025-07-01',
    'withholding-basis': 'actual', 'withholding-amount': '1000' }), aud);
  const rows = new Map(r.rows);
  assert.equal(rows.get('Amount requested'), '$12,000.00');
  assert.equal(rows.get('Actual gross release'), '$10,000.00');
  assert.equal(rows.get('Assessable FHSS released amount'), '$5,000.00');
  assert.equal(rows.get('Income year of the release request'), '2025-26');
  assert.equal(rows.get('PAYG withheld'), '$1,000.00');
  assert.equal(rows.get('Amount paid to you'), '$9,000.00');
  assert.equal(rows.has('Total eligible contribution limit'), false);
  assert.equal(r.inputs, 'Amounts from the ATO determination, determination 2025-06-20 (2024-25), release request 2025-07-01, actual PAYG withholding entered');
  assert.equal(r.note, '');
  assert.deepEqual(r.tables, {});
});

test('the FHSS determination form leaves unknown withholding open and asks which rules apply', () => {
  const r = fhssResult(statedForm({ 'determination-date': '2024-06-20', 'withholding-basis': 'unknown' }), aud);
  const rows = new Map(r.rows);
  assert.equal(rows.get('Amount assumed requested'), '$14,350.00');
  assert.equal(rows.get('PAYG withheld'), 'Unknown');
  assert.equal(rows.get('Release after withholding'), 'Unknown');
  assert.equal(rows.get('Estimated amount paid to you'), 'Unknown');
  assert.equal(rows.has('FHSS tax if no qualifying contract or recontribution'), false);
  assert.match(r.note, /^The assessable amount uses the assumed gross release\. .* The net release and minimum recontribution need the withholding amount\. Confirm which rules apply/);
});

test('the FHSS determination form estimates marginal withholding on an item 30 release', () => {
  const r = fhssResult(statedForm({ 'determination-date': '2024-06-20', transition: 'item30', 'actual-release': '14350',
    'release-request-date': '2024-07-01', 'withholding-basis': 'marginal', 'marginal-percent': '32.5' }), aud);
  const rows = new Map(r.rows);
  // ($14,350 - $5,000) x (32.5% + 2% - 30%) = $420.75, cents dropped.
  assert.equal(rows.get('Estimated PAYG withholding'), '$420.00');
  assert.equal(rows.get('Estimated amount paid to you'), '$13,930.00');
  assert.match(r.inputs, /, marginal rate plus the ordinary Medicare levy, less the 30% offset \(marginal rate 32\.5%\)$/);
  assert.equal(r.note, 'PAYG withholding is an estimate. Item 30 release: the purchase, recontribution and FHSS tax rules do not apply to this release');
});

const work = (changes) => workExpensesResult(formReader(readFileSync('_includes/calculators/work-expenses.html', 'utf8'), { scope: 'yes', ...changes }), aud);

test('cents per kilometre counts only the first 5,000 business kilometres', () => {
  const capped = work({ method: 'car_cents_per_kilometre', 'business-kilometres': '6000', owned: 'yes' });
  assert.equal(capped.rows[0][1], '5,000 km');
  assert.equal(capped.note, 'Only the first 5,000 business kilometres count (ITAA 1997 s 28-25(2))');
  assert.match(capped.inputs, /, 6,000 business km$/);
  const under = work({ method: 'car_cents_per_kilometre', 'business-kilometres': '4000', owned: 'yes' });
  assert.equal(under.rows[0][1], '4,000 km');
  assert.equal(under.note, undefined);
});

test('the log book method applies the business use percentage to the car expenses', () => {
  const r = work({ method: 'car_log_book', owned: 'yes', 'business-kilometres': '6000', 'total-kilometres': '20000',
    'car-expenses': '10000', 'log-book-weeks': '12', representative: 'yes' });
  assert.deepEqual(r.rows.slice(0, 2), [['Business use percentage', '30.00%'], ['Deduction', '$3,000.00']]);
  assert.equal(r.principal, 2);
  assert.match(r.inputs, /6,000 business km of 20,000 km, expenses \$10,000\.00$/);
});

test('self-education not connected to current employment is not deductible', () => {
  const r = work({ method: 'self_education', employed: 'no', 'category-a': '1000' });
  assert.match(r.note, /^Not deductible: when incurred you were not employed/);
});

const pcgForm = readFileSync('_includes/calculators/pcg-2021-4-allocation.html', 'utf8');
// Each year radio's data, as assets/accounting-pages.mjs passes the checked one.
const pcgYear = (year) => [...pcgForm.matchAll(/name="year" value="([^"]+)" data-scale="([^"]+)" data-base-rate="([^"]+)" data-company-rate="([^"]+)"/g)]
  .map(([, name, scale, baseRate, companyRate]) => ({ name, scale, baseRate, companyRate })).find(({ name }) => name === year);
const percent = (share) => (share === null ? 'none' : `${(share * 100).toFixed(2)}%`);
const allocation = (changes) => {
  const none = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [[`kind-${i + 1}`, 'none'], [`firm-${i + 1}`, '0'],
    [`deductions-${i + 1}`, '0'], [`other-${i + 1}`, '0']]).flat());
  return pcgAllocationResult(formReader(pcgForm, { ...none, ...changes }), pcgYear('2020-21'), aud, percent);
};

test('the PCG allocation scores all 3 factors against a benchmark', () => {
  const r = allocation({ factor3: 'yes', benchmark: '200000', 'firm-0': '330000', 'kind-1': 'base-rate-company', 'firm-1': '270000',
    'deductions-1': '1000', 'other-1': '500' });
  assert.match(r.inputs, /^2020-21 rates, gateways 1 and 2 passed, IPP: firm income \$330,000\.00; associate 1, company \(base rate entity\): firm income \$270,000\.00, firm-related deductions \$1,000\.00, other income less other deductions \$500\.00; remuneration against a commercial benchmark of \$200,000\.00, all 3 factors$/);
  const labels = r.rows.map(([label]) => label);
  assert.ok(labels.includes('Factor 3: IPP’s firm income as a share of the benchmark'));
  assert.equal(r.rows.at(-1)[0], 'Risk zone');
  assert.equal(r.principal, r.rows.length - 1);
  assert.equal(r.note, undefined);
});

test('an IPP returning the whole entitlement is low risk with no other factor scored', () => {
  const r = allocation({ factor3: 'no', 'firm-0': '300000' });
  assert.equal(r.rows.at(-1)[1], 'Green: low risk');
  assert.ok(!r.rows.some(([label]) => label.startsWith('Factor 2')));
  assert.match(r.inputs, /; factors 1 and 2$/);
  assert.equal(r.note, 'The IPP returns the whole entitlement, so paragraph 81 makes the arrangement low risk with no other factor scored');
});

test('the shortcut method before 2022-23, a home without a dedicated office and the 2026-27 rate note', () => {
  const shortcut = work({ method: 'home_office', year: '2021-22', dedicated: 'no' });
  assert.ok(shortcut.rows.some(([label]) => label === 'Shortcut method, 843 hours at 80c'));
  assert.deepEqual(shortcut.rows.slice(-2), [['Higher method', 'Shortcut'], ['Higher method, cents disregarded', '$674.00']]);
  assert.match(shortcut.inputs, /, no dedicated home office$/);
  assert.match(work({ method: 'home_office', year: '2026-27' }).note, /The 70c for 2026-27 is PCG 2023\/1 Table 1’s rate from 1 July 2024/);
});

test('self-education before 2022-23 for a course that is not prescribed has no $250 reduction', () => {
  const r = work({ method: 'self_education', year: '2021-22', prescribed: 'no', 'category-a': '1000' });
  assert.equal(r.note, 'No $250 reduction: the course is not a prescribed course of education');
});

const logBook = (changes) => workExpenses({ method: 'car_log_book', year: '2025-26', scope_confirmed: true, reimbursed: false,
  allowance_received: false, owned_or_leased: true, business_kilometres: '1', total_kilometres: '3', car_expenses: '0.15',
  log_book_year: '2025-26', log_book_weeks: '12', log_book_representative: true, ...changes });

test('a log book shows its exact business use percentage and deduction half up to the cent', () => {
  // 1 km of 800 is exactly 0.125%, shown half up as 0.13; 2 of 3 is 66.66…7%. A third of 15 cents is 5 cents and a third
  // of 25 cents 8.33 cents, shown as 0.08; nil business kilometres give nil.
  assert.deepEqual(logBook({ total_kilometres: '800' }).amounts, { business_use_percentage: '0.13', deduction: '0.00', return_amount: '0.00' });
  assert.equal(logBook({ business_kilometres: '2' }).amounts.business_use_percentage, '66.67');
  assert.deepEqual(logBook({}).amounts, { business_use_percentage: '33.33', deduction: '0.05', return_amount: '0.00' });
  assert.deepEqual(logBook({ car_expenses: '0.25' }).amounts, { business_use_percentage: '33.33', deduction: '0.08', return_amount: '0.00' });
  assert.deepEqual(logBook({ business_kilometres: '0' }).amounts, { business_use_percentage: '0.00', deduction: '0.00', return_amount: '0.00' });
});

test('a log book without its year or weeks, and an answer that is not yes or no, are refused', () => {
  assert.throws(() => logBook({ log_book_year: undefined }), { code: 'work_expenses.fact_invalid', message: 'Enter the log book’s income year as YYYY-YY.' });
  assert.throws(() => logBook({ log_book_weeks: undefined }), { code: 'work_expenses.fact_invalid', message: 'Enter the log book’s weeks as a whole number.' });
  assert.throws(() => logBook({ reimbursed: 'no' }), { code: 'input.flag_invalid', message: 'Answer yes or no: reimbursed.' });
});

const tools = calculatorTools(calculate);
const PAY = { regime: 'payday', payday: '2026-07-30', qualifyingEarnings: '1000' };
const LATE = { ...PAY, receivedLate: '120', lateReceiptDate: '2026-09-01', assessmentDate: '2026-10-01' };
// The 12% SG of $120 on $1,000, due 11 August 2026 and received 21 days late: notional earnings at the
// published GIC rate for July to September 2026 (11.43%, compounding daily over the 21 days from
// 12 August to 1 September) are $120 x ((1 + 0.1143/365)^21 - 1) = $0.7916, so $0.79. The uplift is 40% ($0.32) with no
// disqualifying assessment, and 25% ($0.20) with a voluntary disclosure lodged before the assessment.
test('the payday super tool passes the assessment and disclosure answers to the charge', async () => {
  const plain = await tools['sgc-payday'].execute(LATE);
  assert.deepEqual([plain.notionalEarnings, plain.upliftPercent, plain.administrativeUplift, plain.sgCharge], ['0.79', 40, '0.32', '1.11']);
  const disclosed = await tools['sgc-payday'].execute({ ...LATE, disqualifyingAssessment: true, voluntaryDisclosureDate: '2026-09-15' });
  assert.deepEqual([disclosed.upliftPercent, disclosed.administrativeUplift, disclosed.sgCharge], [25, '0.20', '0.99']);
  // A late receipt with no assessment date is refused by the engine, not read as some date.
  const { assessmentDate, ...undated } = LATE;
  assert.equal(assessmentDate, '2026-10-01');
  await assert.rejects(tools['sgc-payday'].execute(undated), { message: 'Enter the assessment date from 12 August 2026 to 30 June 2031.' });
});

// SGAA s 19: a $1,200 shortfall (12% of $10,000, nothing contributed), nominal interest at 10% for the 150
// days from 1 July to 28 November 2025, $1,200 x 10% x 150/365 = $49.32, and the $20 administration component.
test('the quarterly SGC tool reads omitted contributions as nil', async () => {
  const r = await tools['sgc-payday'].execute({ regime: 'quarter', incomeYear: '2025-26', quarter: '1', salaryOrWages: '10000',
    ordinaryTimeEarnings: '10000', statementLodgedDate: '2025-11-28' });
  assert.deepEqual([r.shortfall, r.nominalInterest, r.administrationComponent, r.sgCharge], ['1200.00', '49.32', '20.00', '1269.32']);
});

// The exported field check: a mode with no entry in the maps allows only the common fields and needs none.
test('the mode field check allows only common fields for a mode it has no entry for', () => {
  assert.doesNotThrow(() => checkModeFields({ regime: 'other' }, 'other', new Map(), new Map(), new Set(['regime'])));
  assert.throws(() => checkModeFields({ regime: 'other', payday: '2026-07-30' }, 'other', new Map(), new Map(), new Set(['regime'])),
    { message: 'payday does not apply when using "other".' });
});
