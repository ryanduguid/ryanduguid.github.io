// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Notes, rows and refusals of the calculator engines that their opening examples and suites do not
// reach: offsets, the surcharge and rebate, residency, pensions, rental property, owner pay, the
// contractor screen, the SG charge, CGT, the franking account, luxury car tax, leases, deferred tax,
// the R&D tax offset, the foreign income tax offset and minors' income.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as calculations from '../assets/business-calculators.mjs';
import { invalidCarerOffset, zoneOffset } from '../assets/individual-offsets.mjs';
import { individualResult } from '../assets/individual-tax-results.mjs';
import { medicareLevySurcharge } from '../assets/income-tax.mjs';
import { residencyDaysResult } from '../assets/residency-days.mjs';
import { pensionMinimumResult } from '../assets/pension-minimum.mjs';
import { rentalPropertyResult } from '../assets/rental-property-result.mjs';
import { deferredTax } from '../assets/deferred-tax.mjs';
import { foreignTaxOffset, parseDate } from '../assets/foreign-income-tax-offset.mjs';
import { minorsIncome } from '../assets/minors-income.mjs';
import { aud, formReader, readCalculatorInclude } from './form-fields.mjs';

const FORMS = new Map([
  ['income-tax', readCalculatorInclude('income-tax', (path) => readFileSync(path, 'utf8'))],
  ...['residency-days', 'pension-minimum', 'rental-property', 'contractor-employee', 'sgc-payday', 'cgt',
    'franking-account', 'luxury-car-tax', 'lease', 'fbt-return'].map((name) => [name, readFileSync(`_includes/calculators/${name}.html`, 'utf8')]), // eslint-disable-line security/detect-non-literal-fs-filename -- name is one of the fixed calculator includes
]);
const page = (name, changes = {}) => formReader(/** @type {string} */ (FORMS.get(name)), changes);
const rowsOf = (/** @type {{rows: string[][]}} */ r) => new Map(r.rows);
const NO_TAX = { year: '2025-26', income: '0', fringe: '0', uncovered: '0', withheld: '0' };

test('the invalid and invalid carer offset refuses a dependant who is neither a spouse nor another relative', () => {
  assert.throws(() => invalidCarerOffset({ year: '2025-26', dependant: 'parent' }), { code: 'invalid_carer_tax_offset.dependant_invalid' });
});

test('the zone offset refuses a dependant’s income or days it cannot count', () => {
  const zone = (dependant) => zoneOffset({ year: '2025-26', area: 'zone_a', days: 365, dependants: [{ kind: 'child', adjusted_taxable_income: '0', ...dependant }] });
  assert.throws(() => zone({ adjusted_taxable_income: 'x' }), { code: 'zone_tax_offset.dependants_invalid',
    message: 'Dependant 1: give the adjusted taxable income as an amount from $0 to $1 billion.' });
  assert.throws(() => zone({ days: 366 }), { code: 'zone_tax_offset.dependants_invalid', message: 'Dependant 1: days must be a whole number from 0 to 365.' });
});

test('the income tax page passes each zone dependant line, with its days, to the zone offset', () => {
  const r = individualResult('income-tax', page('income-tax', { ...NO_TAX, income: '60000', zone: 'zone_a', 'zone-days': '365',
    'zone-dependants': 'Student 0\nchild 1000 100' }), aud);
  const offset = zoneOffset({ year: '2025-26', area: 'zone_a', days: 365, dependants: [{ kind: 'student', adjusted_taxable_income: '0' },
    { kind: 'child', adjusted_taxable_income: '1000', days: 100 }] });
  assert.equal(offset.dependants, 376);
  assert.equal(rowsOf(r).get('Zone tax offset'), aud(offset.offset));
});

test('the Medicare levy surcharge refuses more than 20 dependent children', () => {
  assert.throws(() => medicareLevySurcharge({ year: '2026-27', taxable: 0, fringe: 0, super: 0, losses: 0, spouse: null, children: 21,
    uncoveredDays: 0 }), { message: 'Enter the dependent children as a whole number from 0 to 20.' });
});

test('the private health insurance rebate refuses a statement line amount that is not money', () => {
  assert.throws(() => individualResult('income-tax', page('income-tax', { ...NO_TAX, phi: 'yes', 'phi-lines': '30 abc 0' }), aud),
    { code: 'private_health_insurance_rebate.lines_invalid', message: 'Line 1’s premiums eligible must be an amount from $0 to $1 billion, to the cent.' });
});

test('the residency days page refuses a day outside 1900 to 2100 and passes on other refusals', () => {
  for (const day of ['1899-12-31', '2101-01-01']) {
    assert.throws(() => residencyDaysResult(page('residency-days', { 'departed-2': day })),
      { code: 'residency_tests.presence_invalid', message: 'Enter each day as a date from 1900 to 2100.' }, day);
  }
  assert.throws(() => residencyDaysResult(page('residency-days', { year: '2015-16' })), { code: 'period.unsupported' });
});

test('the pension minimum page passes on the engine’s refusals', () => {
  assert.throws(() => pensionMinimumResult(page('pension-minimum', { age: '200' }), aud), { code: 'input.age_invalid' });
  assert.throws(() => pensionMinimumResult(page('pension-minimum', { year: '2010-11' }), aud), { code: 'period.unsupported' });
});

test('the rental property page refuses a disposal before acquisition and names a loss beyond other income', () => {
  assert.throws(() => rentalPropertyResult(page('rental-property', { disposed: '2025-07-01' }), aud), { code: 'rental_property.fact_conflict',
    message: 'The day you stopped holding the property must be in the income year and not before you acquired it.' });
  const r = rentalPropertyResult(page('rental-property', { 'other-income': '100' }), aud);
  assert.ok(r.note.endsWith('The loss beyond your other taxable income is a tax loss (Division 36), not worked out here'));
  assert.ok(!rentalPropertyResult(page('rental-property'), aud).note.includes('Division 36'));
});

const LISTO = 'The low income super tax offset, up to $500 back on the contributions tax, is not counted';
test('owner pay results name the low income super tax offset when the salary carries super and taxable income is $37,000 or less', () => {
  const pay = { year: '2026-27', profit: '25000', baseRate: true, salary: '20000', other: '0' };
  assert.ok(calculations.salaryDividendResult(pay, aud).note.endsWith(LISTO));
  assert.ok(!calculations.salaryDividendResult({ ...pay, profit: '200000', salary: '100000' }, aud).note.includes(LISTO));
  const structures = { year: '2026-27', profit: '50000', takenOut: '30000', salary: '30000', baseRate: true, offset: true };
  assert.ok(calculations.soleTraderCompanyResult(structures, aud).note.endsWith(LISTO));
  assert.ok(!calculations.soleTraderCompanyResult({ ...structures, profit: '150000', takenOut: '100000', salary: '60000' }, aud).note.includes(LISTO));
});

test('the contractor screen notes GST registration when an unregistered contractor’s fee reaches $75,000', () => {
  const note = (changes) => calculations.contractorEmployeeResult(page('contractor-employee', changes), aud).note;
  assert.match(note({ rate: '150', gst: 'no', credits: 'no' }), /This engagement alone pays \$75,000 or more a year, so GST registration may be required/);
  assert.doesNotMatch(note({ rate: '150' }), /GST registration/);
});

test('an SG payday with no base shortfall shows the nil shortfall and why', () => {
  const covered = calculations.sgcPaydayResult(page('sgc-payday', { 'on-time': '120', late: '0' }), aud);
  assert.deepEqual([covered.rows.at(-1), covered.principal], [['Base shortfall', '$0.00'], 0]);
  assert.equal(covered.note, 'Contributions received by the due date cover the SG amount, so there is no SG charge for this payday');
  const capped = calculations.sgcPaydayResult(page('sgc-payday', { earlier: '300000' }), aud);
  assert.deepEqual(capped.rows.slice(1), [['SG amount, 12%', '$0.00'], ['Base shortfall', '$0.00']]);
  assert.match(capped.note, /reached the maximum contributions base of \$270,830, so the SG amount is nil$/);
});

test('an SG payday with only the payday and earnings gives the due date and the SG amount, and asks for the assessment date', () => {
  const only = { payday: '2027-01-14', earnings: '2000', 'next-payday': '', determination: '', earlier: '', 'on-time': '', late: '', received: '', assessment: '' };
  const r = calculations.sgcPaydayResult(page('sgc-payday', only), aud);
  assert.deepEqual([r.rows, r.principal], [[['Fund must receive it by (7 business days after payday)', 'Monday 25 January 2027'],
    ['SG amount, 12%', '$240.00'], ['Base shortfall, from the on-time amount entered', '$240.00']], 0]);
  assert.equal(r.note, 'To work out the charge, enter an assessment date from 26 January 2027');
  assert.equal(r.inputs, 'payday 14 January 2027, the usual 7 business days, qualifying earnings $2,000.00, on time $0.00, late $0.00, no assessment date, '
    + 'no disqualifying ATO assessment or estimate, no approved voluntary disclosure');
  // A blank amount is nil only where the form allows one: the earnings and a late amount's date are still asked for.
  assert.throws(() => calculations.sgcPaydayResult(page('sgc-payday', { ...only, earnings: '' }), aud));
  assert.throws(() => calculations.sgcPaydayResult(page('sgc-payday', { ...only, late: '10' }), aud), /^Error: Enter the day the fund received the late contributions\.$/);
  // A blank amount counts as nil only for the due date alone.
  const refused = (changes, field, words) => assert.throws(() => calculations.sgcPaydayResult(page('sgc-payday', { ...only, ...changes }), aud),
    (error) => error.field === field && words.test(error.message), JSON.stringify(changes));
  refused({ received: '2027-02-10' }, 'late', /^Enter the contributions received late, or 0 if there were none\.$/);
  refused({ 'on-time': '0', assessment: '2027-03-01' }, 'late', /received late/);
  refused({ late: '0', assessment: '2027-03-01' }, 'on-time', /received on time, or 0/);
  refused({ late: '10' }, 'received', /^Enter the day the fund received the late contributions\.$/);
  const charged = calculations.sgcPaydayResult(page('sgc-payday', { ...only, 'on-time': '0', late: '0', assessment: '2027-03-01' }), aud);
  assert.ok(charged.rows.length > 3, JSON.stringify(charged.rows));
});

test('a capital gain shows the current and earlier capital losses applied', () => {
  const rows = rowsOf(calculations.cgtResult(page('cgt', { 'current-losses': '1000', 'prior-losses': '2000' }), () => false, aud));
  assert.deepEqual([rows.get('Capital losses of this year applied'), rows.get('Net capital losses of earlier years applied')], ['$1,000.00', '$2,000.00']);
  assert.equal(rows.get('Net capital gain'), aud((289755 - 3000) / 2));
});

test('a home partly used to produce income shows the floor area share and its days', () => {
  const rows = rowsOf(calculations.cgtResult(page('cgt', { kind: 'home', acquired: '2015-07-01', event: '2025-07-01', purchased: '2015-07-01',
    sold: '2025-08-01', 'moved-in': '2015-07-01', 'part-percent': '20', 'part-from': '2018-07-01', 'part-to': '2025-07-01', market: '600000',
    'improvement-1': '0', 'improvement-1-date': '', buying: '0', 'buying-date': '' }), () => false, aud));
  // 1 July 2018 to 1 July 2025 counted inclusively: 7 years of 365 days, 2 leap days and the last day.
  assert.equal(rows.get('Part used to produce income (section 118-190)'), `20.00% of the floor area for ${(7 * 365 + 2 + 1).toLocaleString('en-AU')} days`);
});

// The form has no earlier-liability field: the page reads the missing field as blank.
const franking = (changes) => calculations.frankingAccountResult(page('franking-account', { 'earlier-liability': '', ...changes }), aud);
test('the franking account uses the offset against the year’s income tax and carries the rest forward', () => {
  const all = rowsOf(franking({ 'tax-before': '1000000', 'offset-forward': '1000' }));
  const total = Number(all.get('Offset used against this year’s income tax'));
  assert.equal(all.get('Offset carried forward'), '0.00');
  const part = rowsOf(franking({ 'tax-before': '50000', 'offset-forward': '1000' }));
  assert.deepEqual([part.get('Offset used against this year’s income tax'), part.get('Offset carried forward')], ['50000.00', (total - 50000).toFixed(2)]);
});

test('the franking account refuses a permitted percentage above 100', () => {
  assert.throws(() => franking({ 'distribution-1-permitted': '101' }),
    { message: 'Distribution 1’s permitted percentage: enter an amount between 0 and 100.' });
});

test('the franking account refuses missing lists and a distribution outside the year or of nil', () => {
  const input = calculations.frankingInput(page('franking-account', { 'earlier-liability': '' }));
  const refused = (changes, message) => assert.throws(() => calculations.frankingAccount({ ...input, ...changes }), { message });
  refused({ events: null }, 'Supply event and distribution lists.');
  refused({ distributions: 'none' }, 'Supply event and distribution lists.');
  const outside = 'Distribution 1: enter a date from 1 July 2025 to 30 June 2026.';
  refused({ distributions: [{ amount: '700', credit: '300' }] }, outside);
  refused({ distributions: [{ date: '2026-07-01', amount: '700', credit: '300' }] }, outside);
  refused({ distributions: [{ date: '2025-09-30', amount: '0', credit: '0' }] }, 'Distribution 1: enter the frankable distribution, above nil.');
});

test('the franking account debits franking below the benchmark and shows the benchmark compared with', () => {
  // s 203-50(1)(b) (https://www.ato.gov.au/law/view/document?docid=PAC/19970038/203-55): the first $700 distribution franked
  // 100% sets the benchmark, so a second franked 50% ($150) gives an under-franking debit of $150; against a last benchmark
  // of 50%, 1 period back, 100% varies by more than 20 points (s 204-70).
  const r = franking({ 'distribution-1-date': '2025-09-30', 'distribution-1-amount': '700', 'distribution-1-credit': '300',
    'distribution-2-date': '2025-10-30', 'distribution-2-amount': '700', 'distribution-2-credit': '150', 'last-benchmark': '50', 'periods-since': '1' });
  assert.deepEqual(r.tables.distributions, [['30 September 2025', '700.00', '300.00', '100.00%', 'Sets it', '0.00', '0.00'],
    ['30 October 2025', '700.00', '150.00', '50.00%', '100.00%', '0.00', '150.00']]);
  assert.equal(rowsOf(r).get('Significant variation in the benchmark (s 204-70)'), 'Yes: disclose it');
});

test('the franking account takes back only a late refund that puts the account in deficit, whatever order they are entered in', () => {
  // s 205-50(2) (https://www.ato.gov.au/law/view/document?docid=PAC/19970038/205-50): refunds within 3 months after 30 June are
  // taken in date order; $300 on 15 July twice leaves $1,000 of credits in surplus, and $1,200 on 1 August takes it to a $200 deficit.
  const blank = Object.fromEntries([2, 3, 4, 5].flatMap((i) => [[`event-${i}-amount`, ''], [`event-${i}-date`, '']]));
  const refund = (i, date, amount) => ({ [`event-${i}-type`]: 'income_tax_refund', [`event-${i}-date`]: date, [`event-${i}-amount`]: amount });
  const r = franking({ ...blank, opening: '0', 'event-1-amount': '1000', 'distribution-1-amount': '', 'distribution-1-date': '',
    'distribution-1-credit': '', ...refund(2, '2026-08-01', '1200'), ...refund(3, '2026-07-15', '300'), ...refund(4, '2026-07-15', '300') });
  assert.deepEqual(r.tables.ledger.at(-1), ['30 June 2026', 's 205-30(1) item 2: income tax refund received 1 August 2026, taken to be received '
    + 'just before the year’s end (s 205-50(2))', '', '1200.00', '-200.00']);
  assert.equal(rowsOf(r).get('Franking deficit tax (label B)'), '200.00');
});

test('luxury car tax rows name change of use adjustments and refunds', () => {
  const rows = (changes) => calculations.luxuryCarTaxResult(page('luxury-car-tax', changes), aud).rows.slice(2, 4);
  assert.deepEqual(rows({ 'kind-3': 'change_of_use_decreasing', 'on-supply-3': '5000', 'kind-4': 'refund', 'claimant-4': 'primary_producer',
    'eligible-4': 'yes', 'borne-4': '12000', 'supplied-4': '2026-27' }), [
    ['Line 3: change of use, decreasing adjustment of the tax payable on the supply', '$5,000.00'],
    ['Line 4: refund to a primary producer, the lesser of $12,000.00 borne and $10,000', '$10,000.00']]);
  assert.deepEqual(rows({ 'kind-3': 'change_of_use_increasing', 'value-3': '120000', 'supplied-3': '2026-27', 'kind-4': 'refund',
    'claimant-4': 'tourism_operator', 'eligible-4': 'no', 'borne-4': '3000', 'supplied-4': '2026-27' }), [
    ['Line 3: change of use, increasing adjustment of the tax on the supply at $120,000.00, threshold $80,809 for 2026-27, $39,191.00 over', '$11,757.30'],
    ['Line 4: refund to a tourism operator, not a refund-eligible car, so nil', '$0.00']]);
});

test('a lease residual is paid with GST and claimed back in the comparison', () => {
  const value = page('lease');
  const terms = Object.fromEntries(['payment', 'payments', 'frequency', 'timing', 'rate', 'start', 'residual', 'prepaid', 'incentives', 'direct',
    'restoration', 'ownership', 'life'].map((name) => [name, value(name)]));
  const purchase = { price: value('price'), gst: value('gst'), hpRate: value('hp-rate'), life: value('effective-life'), method: value('method'),
    taxRate: value('tax-rate'), car: value('car') };
  const without = calculations.leaseComparison(terms, purchase).lease;
  const residual = calculations.leaseComparison({ ...terms, residual: '10000' }, purchase).lease;
  assert.deepEqual([residual.cash - without.cash, residual.credits - without.credits, residual.taxValue], [11000, 1000, 10000]);
});

test('early payment and overpayment interest refuse a day before the base interest rates begin', () => {
  const { cases } = JSON.parse(readFileSync('scripts/ato-penalties-interest-engine-differential.json', 'utf8'));
  const call = (question) => cases.find((c) => !c.refused && c.call.question === question).call;
  const refusal = { code: 'ato_interest_penalties.rate_unpublished',
    message: 'No base interest rate is published for 1 January 1998: the rates run from 1 July 1999 to 31 March 2027.' };
  assert.throws(() => calculations.atoPenaltiesInterest({ ...call('early_payment_interest'), paid_on: '1998-01-01', notice_issued: '1998-01-01' }), refusal);
  assert.throws(() => calculations.atoPenaltiesInterest({ ...call('overpayment_interest'), payments: [{ paid_on: '1998-01-01', amount: '5000' }],
    notice_issued: '1998-01-01' }), refusal);
});

test('deferred tax refuses a decimal of more than 8,192 bytes', () => {
  const { cases } = JSON.parse(readFileSync('scripts/deferred-tax-engine-differential.json', 'utf8'));
  const { call } = cases.find((c) => !c.refused);
  assert.throws(() => deferredTax({ ...call, unused_tax_losses: '1'.repeat(8193) }), { code: 'input.decimal_too_long' });
});

test('the lease page writes a single short payment, prepaid and restoration amounts, and its commencement entries', () => {
  const r = calculations.leaseResult(page('lease', { payments: '1', prepaid: '100', restoration: '200' }), aud);
  assert.equal(r.inputs, '1 monthly payment of $1,000.00 in arrears, 7.5% a year discount rate, $100.00 paid before commencement, '
    + 'initial direct costs $500.00, restoration $200.00, commencing 1 July 2026');
  assert.match(r.note, /^The lease term is 12 months or less, so unless the lease contains a purchase option, paragraphs 5 and 6/);
  assert.deepEqual(r.tables.commencement, [['Debit right-of-use asset', '$1,793.79'], ['Credit lease liability', '$993.79'],
    ['Credit provision for restoration', '$200.00'], ['Credit bank: paid at or before commencement, less incentives', '$600.00']]);
});

test('the lease page shows a residual paid in advance, ownership passing and incentives above what was paid', () => {
  const r = calculations.leaseResult(page('lease', { ownership: 'yes', life: '120', incentives: '1500', direct: '0', residual: '5000',
    timing: 'advance' }), aud);
  assert.match(r.inputs, /^60 monthly payments of \$1,000\.00 in advance, .*, ownership transfers, useful life 120 months$/);
  assert.deepEqual(r.tables.schedule.at(-1), ['Residual', '1 July 2031', '$4,968.96', '$5,000.00', '$31.04', '$4,968.96', '$0.00']);
  assert.equal(rowsOf(r).get('Right-of-use asset depreciated straight line to'), '1 July 2036');
  assert.deepEqual(r.tables.commencement.at(-1), ['Debit bank: incentives received, less what was paid', '$500.00']);
  // An incentive equal to the payment made at commencement leaves nothing for the bank.
  const even = calculations.leaseResult(page('lease', { timing: 'advance', direct: '0', incentives: '1000' }), aud);
  assert.deepEqual(even.tables.commencement.map(([entry]) => entry), ['Debit right-of-use asset', 'Credit lease liability']);
});

test('a lease whose rounded interest leaves the last period negative is refused', () => {
  const terms = { payment: '1.01', payments: '360', frequency: 'monthly', timing: 'arrears', rate: '0.1', start: '2026-07-01', residual: '0',
    prepaid: '0', incentives: '0', direct: '0', restoration: '0', ownership: 'no', life: '' };
  assert.throws(() => calculations.lease(/** @type {any} */ (terms)), { message: /leaves the last period with negative interest/ });
});

const rdForm = readFileSync('_includes/calculators/rd-tax-offset.html', 'utf8');
const rd = (changes) => calculations.rdTaxOffsetResult(formReader(rdForm, changes), aud);

test('the R&D tax offset page shows a refundable offset, the excess above $150 million and the base under $20,000', () => {
  const big = rd({ turnover: '1000000', notional: '200000000', recoupment: '0' });
  assert.deepEqual([big.rows, big.principal], [[['Offset base: the notional deductions', '$200,000,000.00'],
    ['At 48.5%, the corporate tax rate plus 18.5 points, up to $150 million', '$72,750,000.00'], ['Above $150 million, at 30%', '$15,000,000.00'],
    ['Tax offset, refundable', '$87,750,000.00']], 3]);
  assert.equal(big.note, 'Aggregated turnover under $20 million and no exempt entity control: item 1, a refundable offset (section 67-30)');
  assert.deepEqual(rd({ turnover: '1000000', notional: '15000', 'rsp-crc': '10000', recoupment: '0' }).rows[0],
    ['Offset base: research service provider and CRC expenditure, the total being under $20,000', '$10,000.00']);
});

test('the R&D tax offset reads amounts as the command does: Python whitespace stripped, and no more than 8 KiB', () => {
  const input = calculations.rdFormInput(formReader(rdForm));
  const spaced = calculations.rdTaxOffset({ ...input, notional_deductions: `\u3000 ${input.notional_deductions}\t\u2029` });
  assert.deepEqual(spaced.amounts, calculations.rdTaxOffset(input).amounts);
  assert.throws(() => calculations.rdTaxOffset({ ...input, total_expenses: '1'.repeat(8193) }), { code: 'input.decimal_too_long' });
});

/** The code and message an engine call is refused with, or 'computed'. @param {() => unknown} call */
const refusal = (call) => {
  try {
    call();
  } catch (error) {
    return `${error.code}: ${error.message}`;
  }
  return 'computed';
};

// A part-year resident's tax-free threshold for the worked foreign income tax offset limit is $13,464 plus $4,736 for each
// month of residency over 12 (Income Tax Rates Act 1986 s 20(1)): resident from 17 April 2026, 3 months, $14,648. At the
// 2025-26 resident rate of 16% from $18,201 to $45,000 (https://www.ato.gov.au/tax-rates-and-codes/tax-rates-australian-residents),
// $30,000 of taxable income bears ($30,000 - $14,648) x 16% = $2,456.32.
test('the foreign income tax offset refuses unknown, missing and malformed inputs, and a residency period that is not an object', () => {
  const worked = { year: '2025-26', foreign_tax_paid: '2000.00', nane_foreign_tax: '0.00', limit_method: 'worked', taxable_income: '30000',
    disregarded_income: '10000.00', disregarded_deductions: '0.00', medicare_levy: '0.00', medicare_levy_assumed: '0.00',
    residency_periods: [{ from: '2026-04-17', to: '2026-06-30' }] };
  const { steps } = foreignTaxOffset(worked);
  assert.deepEqual([steps.tax_free_threshold, steps.basic_income_tax], [14648, 2456.32]);
  const code = (input) => refusal(() => foreignTaxOffset(input));
  for (const bad of [null, '1', []]) assert.equal(code(bad), 'input.not_object: input must be a JSON object');
  assert.equal(code({ ...worked, offset: '1' }), 'input.field_unknown: offset is not an input of foreign-income-tax-offset');
  const { year: _year, ...noYear } = worked;
  assert.equal(code(noYear), 'input.missing_field: year is required');
  assert.equal(code({ ...worked, residency_periods: worked.residency_periods[0] }),
    'foreign_income_tax_offset.residency_periods_invalid: residency_periods: must be a list of objects with from and to.');
  for (const period of [null, ['2026-04-17', '2026-06-30'], '2026-04-17']) {
    assert.equal(code({ ...worked, residency_periods: [period] }),
      'foreign_income_tax_offset.residency_periods_invalid: residency_periods: period 1 must be an object with from and to.', String(period));
  }
  assert.equal(code({ ...worked, eligible_pensioner: 'yes' }), 'input.flag_invalid: eligible_pensioner must be true or false.');
  // Dates are text in the form YYYY-MM-DD only: a list holding one is not.
  assert.deepEqual([parseDate(['2026-04-17']), parseDate('17 April 2026'), parseDate('2026-04-17')], [null, null, 20560]);
});

// A prescribed minor's $1,000 of eligible taxable income in 2025-26, with no ordinary tax on it, bears 66% of the excess
// over $416 (Income Tax Rates Act 1986 s 13(2)), $385.44, under 45% of $1,000.
test('the minors’ income engine refuses amounts that are not text, text over 8,192 bytes and a ground that is not text', () => {
  const call = (extra = {}) => ({ year: '2025-26', taxable_income: '1000', residency: 'resident', under_18_on_30_june: true,
    excepted_person: 'none', excepted_income: [], trust_shares: [], other_assessable_income: '1000', deductions_exclusive: '0',
    deductions_related: '0', apportionable_deductions: '0', special_income_component: false, ...extra });
  assert.deepEqual([minorsIncome(call()).rule, minorsIncome(call()).taxEligible], ['resident_cap', 38544]);
  const code = (extra) => refusal(() => minorsIncome(call(extra)));
  const invalid = 'input.amount_invalid: Amounts must be finite non-negative Decimals, at most 2dp and 1e12.';
  assert.equal(code({ taxable_income: 1000 }), invalid);
  assert.equal(code({ deductions_related: 0 }), invalid);
  // An object is refused as an amount, not read as the unreadable text it would print as.
  assert.equal(code({ taxable_income: {} }), invalid);
  assert.equal(code({ other_assessable_income: '1'.repeat(8193) }), 'input.decimal_too_long: Decimal input exceeds 8192 bytes.');
  // 8,192 bytes are read: 1,000 written with 8,188 leading zeros.
  assert.equal(minorsIncome(call({ other_assessable_income: `${'0'.repeat(8188)}1000` })).total, 38544);
  assert.equal(code({ excepted_person: 5 }),
    'minors_income.excepted_person_invalid: excepted_person must be none or a ground of ITAA 1936 s 102AC(2).');
});

// ATO, 'Making a voluntary disclosure for Payday Super': a statement is invalid unless it is lodged after the due date for
// the payday has passed and before the assessment.
test('a Payday Super disclosure counts only from the day after the due date', () => {
  const result = (changes) => calculations.sgcPaydayResult(page('sgc-payday', { late: '0', disclosure: 'lodged', ...changes }), aud);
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
  for (const label of ['23C', '23D', '23J']) {
    const form = { 'b1-label': label, 'b1-gross': '5000', 'b1-taxable': '5000', 'b2-employee': '', 'b3-employee': '', 'b4-employee': '' };
    assert.throws(() => calculations.fbtReturnResult(page('fbt-return', { ...form, 'b1-type': 'type_1' }), aud),
      (error) => { assert.deepEqual([error.message, error.field], ['Set the GST type of benefit 1 to Type 2: loan, debt waiver and board benefits are always Type 2.', 'b1-type']); return true; });
    assert.ok(calculations.fbtReturnResult(page('fbt-return', { ...form, 'b1-type': 'type_2' }), aud).rows.some((row) => row.includes('$9,434.00')), label);
  }
});
