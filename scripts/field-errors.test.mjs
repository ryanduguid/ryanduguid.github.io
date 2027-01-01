// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import { globSync, readFileSync } from 'node:fs';
import * as c from '../assets/business-calculators.mjs';
import { typedValue } from '../assets/calculator-state.mjs';
import { cgtParcelsResult } from '../assets/cgt-parcels-page.mjs';
import { dbIncomeCapFormInput, dbIncomeCapResult } from '../assets/defined-benefit-income-cap.mjs';
import { essDiscountResult } from '../assets/ess-discount.mjs';
import { fbtBenefitResult, fbtEvResult } from '../assets/fbt-benefit-forms.mjs';
import { fhssResult } from '../assets/fhss-result.mjs';
import { fieldErrorMessage, pastedNumber, showKeypads } from '../assets/field-errors.mjs';
import { foreignPensionFormInput, foreignPensionResult } from '../assets/foreign-pension-upp.mjs';
import { frcgwFormInput } from '../assets/foreign-resident-withholding.mjs';
import { governmentSuperResult } from '../assets/government-super-result.mjs';
import { helpIndexationResult } from '../assets/help-indexation.mjs';
import { individualResult } from '../assets/individual-tax-results.mjs';
import { lodgmentRequiredResult } from '../assets/lodgment-required.mjs';
import { leaseResult } from '../assets/lease.mjs';
import { pensionMinimumResult } from '../assets/pension-minimum.mjs';
import { rentalPropertyResult } from '../assets/rental-property-result.mjs';
import { residencyDaysResult } from '../assets/residency-days.mjs';
import { crystallisationFormInput } from '../assets/super-crystallisation.mjs';
import { touristRefundResult } from '../assets/tourist-refund.mjs';
import { transferBalanceResult } from '../assets/transfer-balance-result.mjs';
import { workersCompensationResult } from '../assets/workers-compensation.mjs';
import { workExpensesResult } from '../assets/work-expenses-result.mjs';
import { aud, formReader, openingFields, readCalculatorInclude } from './form-fields.mjs';

// A minimal stand-in for an <input>: the message logic reads only type, the
// inputmode attribute, min, max, step and the validity flags. `attribute` is the type
// attribute, which a browser without date or month inputs keeps whilst `type` reads 'text'.
function control({ type = 'number', attribute = type, inputmode, min, max, step, value = '', ...validity }) {
  return {
    type,
    value,
    min,
    max,
    step,
    getAttribute: name => (name === 'inputmode' ? inputmode ?? null : name === 'type' ? attribute : null),
    validity: {
      valueMissing: false,
      badInput: false,
      rangeUnderflow: false,
      rangeOverflow: false,
      stepMismatch: false,
      ...validity,
    },
    validationMessage: 'browser text',
  };
}

test('date limits read as dates, not numbers', () => {
  const early = control({ type: 'date', min: '1900-01-01', max: '9999-10-02', rangeUnderflow: true });
  assert.equal(fieldErrorMessage(early), 'Enter 1 January 1900 or later.');
  const late = control({ type: 'date', min: '1900-01-01', max: '9999-10-02', rangeOverflow: true });
  assert.equal(fieldErrorMessage(late), 'Enter 2 October 9999 or earlier.');
  assert.equal(fieldErrorMessage(control({ type: 'date', valueMissing: true })), 'Enter a date.');
});

test('a date outside its limits is a range error even when the browser calls it valid', () => {
  // A browser without date inputs leaves rangeUnderflow and rangeOverflow false.
  const early = control({ type: 'date', min: '1900-01-01', max: '9999-10-02', value: '1899-12-31' });
  assert.equal(fieldErrorMessage(early), 'Enter 1 January 1900 or later.');
  const late = control({ type: 'date', min: '1900-01-01', max: '9999-10-02', value: '9999-10-03' });
  assert.equal(fieldErrorMessage(late), 'Enter 2 October 9999 or earlier.');
  const inside = control({ type: 'date', min: '1900-01-01', max: '9999-10-02', value: '2026-09-27' });
  assert.equal(fieldErrorMessage(inside), 'browser text');
  // The same input degraded to a text field keeps the date wording and limits.
  const degraded = control({ type: 'text', attribute: 'date', min: '1900-01-01', max: '9999-10-02', value: '1899-12-31' });
  assert.equal(fieldErrorMessage(degraded), 'Enter 1 January 1900 or later.');
});

test('month limits read as a month and year', () => {
  const month = (fields) => control({ type: 'month', min: '2023-07', max: '2026-12', ...fields });
  assert.equal(fieldErrorMessage(month({ value: '2023-06', rangeUnderflow: true })), 'Enter July 2023 or later.');
  assert.equal(fieldErrorMessage(month({ value: '2027-01', rangeOverflow: true })), 'Enter December 2026 or earlier.');
  assert.equal(fieldErrorMessage(month({ value: '2023-07' })), 'browser text');
  assert.equal(fieldErrorMessage(month({ value: '2026-09' })), 'browser text');
  assert.equal(fieldErrorMessage(month({ valueMissing: true })), 'Enter a month.');
  // A browser without month inputs reports type 'text' and enforces no limit.
  const degraded = control({ type: 'text', attribute: 'month', min: '2023-07', value: '2023-06' });
  assert.equal(fieldErrorMessage(degraded), 'Enter July 2023 or later.');
  degraded.value = '2023-07';
  assert.equal(fieldErrorMessage(degraded), 'browser text');
  const late = control({ type: 'text', attribute: 'month', min: '2023-07', max: '2026-12', value: '2027-01' });
  assert.equal(fieldErrorMessage(late), 'Enter December 2026 or earlier.');
  const blank = control({ type: 'text', attribute: 'month', valueMissing: true });
  assert.equal(fieldErrorMessage(blank), 'Enter a month.');
});

test('money and plain number limits keep their formats', () => {
  const money = control({ inputmode: 'decimal', min: '0', max: '1000000000', rangeUnderflow: true });
  money.labels = [{ textContent: 'Amount (AUD)' }];
  assert.equal(fieldErrorMessage(money), 'Enter $0.00 or more.');
  const tooMuch = control({ inputmode: 'decimal', min: '0', max: '1000000000', rangeOverflow: true });
  tooMuch.labels = money.labels;
  assert.equal(fieldErrorMessage(tooMuch), 'Enter $1,000,000,000.00 or less.');
  const weeks = control({ min: '0', max: '12', rangeOverflow: true });
  assert.equal(fieldErrorMessage(weeks), 'Enter 12 or less.');
  assert.equal(fieldErrorMessage(control({ inputmode: 'decimal', max: '100', rangeOverflow: true })), 'Enter 100 or less.');
});

test('a year limit reads as a year, not an amount', () => {
  const year = { min: '2018', max: '2026' };
  assert.equal(fieldErrorMessage(control({ ...year, rangeUnderflow: true })), 'Enter 2018 or later.');
  assert.equal(fieldErrorMessage(control({ ...year, rangeOverflow: true })), 'Enter 2026 or earlier.');
  // A limit on payments, or one with no upper end, is still a quantity.
  assert.equal(fieldErrorMessage(control({ min: '1', max: '2600', rangeOverflow: true })), 'Enter 2,600 or less.');
  assert.equal(fieldErrorMessage(control({ min: '2000', max: '', rangeUnderflow: true })), 'Enter 2,000 or more.');
});

test('every number field whose limits read as years asks for one, on every calculator page', () => {
  const years = [];
  for (const file of globSync(['_includes/**/*.html', 'tools/*/index.html', 'tools/*/*/index.html'], { cwd: new URL('..', import.meta.url) })) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- a page of this repository, found by the glob above
    for (const [tag] of source.matchAll(/<input\b[^>]*type="number"[^>]*>/g)) {
      const read = (name) => tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? ''; // eslint-disable-line security/detect-non-literal-regexp, security-node/non-literal-reg-expr -- an attribute named in this test
      const message = fieldErrorMessage(control({ min: read('min'), max: read('max'), rangeOverflow: true }));
      if (/earlier\.$/.test(message)) years.push(`${read('name')}: ${message}`);
      else assert.doesNotMatch(read('name'), /^(?:first-|base-)?year(?:-ended)?$/, `${file}: ${message}`);
    }
  }
  // A built copy of the site holds each form twice, in its include and its page.
  assert.deepEqual([...new Set(years)].sort(), ['base-year-ended: Enter 2026 or earlier.', 'first-year: Enter 2027 or earlier.', 'year: Enter 2300 or earlier.']);
});

test('a number field that takes no minus sign opens a number pad, with a decimal point where cents fit', () => {
  const pad = (field) => {
    const input = { type: 'number', inputMode: '', min: '0', step: '', ...field };
    showKeypads({ elements: [input] });
    return input.inputMode;
  };
  assert.equal(pad({ step: '1' }), 'numeric');
  assert.equal(pad({}), 'numeric');
  assert.equal(pad({ min: '0.01', step: '.01' }), 'decimal');
  assert.equal(pad({ step: 'any' }), 'decimal');
  // A minus sign may be needed, the page has chosen already, or the field is not a number.
  for (const field of [{ min: '-100' }, { min: '' }, { type: 'text' }]) assert.equal(pad(field), '');
  assert.equal(pad({ inputMode: 'decimal', step: '1' }), 'decimal');
});

test('an amount a page cannot read marks its own field', () => {
  for (const [path, read, change, names] of [
    ['cgt-parcels', (value) => cgtParcelsResult(value, String), {}, ['other-discount-gains', 'other-gains', 'other-losses', 'prior-losses']],
    ['calculators/defined-benefit-income-cap', dbIncomeCapFormInput, {}, ['tax-free-and-taxed', 'untaxed', 'other']],
    ['calculators/foreign-pension-upp', foreignPensionFormInput, { method: 'formula' }, ['annuity', 'price', 'residual', 'total']],
    ['calculators/foreign-resident-withholding', frcgwFormInput, {}, ['market-value', 'price', 'option', 'sale-price']],
    ['calculators/super-crystallisation', crystallisationFormInput, {}, ['interest', 'concessional', 'invalidity', 'cgt', 'undeducted']],
  ]) {
    const source = readFileSync(new URL(`../_includes/${path}.html`, import.meta.url), 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- an include named in this test
    for (const name of names) {
      assert.throws(() => read(formReader(source, { ...change, [name]: 'zzz' })), { field: name, message: /^For .*: Enter a number using digits only\.$/ }, `${path} ${name}`);
    }
  }
});

test('each living-away-from-home figure is required, so a blank one is marked', () => {
  // The fieldset that section 31B does not use is disabled, so its blanks do not count.
  const source = readFileSync(new URL('../_includes/calculators/fbt-lafha.html', import.meta.url), 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- a fixed page include
  const figures = [...source.matchAll(/<input[^>]*type="number"[^>]*>/g)].map(([tag]) => tag);
  assert.equal(figures.length, 8);
  for (const tag of figures) assert.match(tag, / required \/>$/);
});

test('pasted amounts preserve precision and refuse malformed digit grouping', () => {
  assert.equal(pastedNumber(' -$1,234.560 '), '-1234.560');
  assert.equal(pastedNumber('85,000'), '85000');
  assert.equal(pastedNumber('-$1,234,567.89'), '-1234567.89');
  for (const text of ['1234,567', ',123', '123,', '$1.2.', '123.', '$1,234.5,6', '1,23', '1e6', '1.2.3']) assert.equal(pastedNumber(text), null);
});

test('a pasted negative keeps its sign however it is written', () => {
  for (const text of ['(1,250.50)', '($1,250.50)', '$(1,250.50)', '$ (1,250.50)', '( 1,250.50 )', '\u2212$1,250.50', '\u22121,250.50', '\u20131,250.50', '- $1,250.50', '$-1,250.50', '$\u22121,250.50']) {
    assert.equal(pastedNumber(text), '-1250.50', text);
  }
  assert.equal(pastedNumber('(500)'), '-500');
  assert.equal(pastedNumber('\u2212.5'), '-0.5');
  for (const text of ['(-5)', '(\u22125)', '(500', '500)', '()', '1,250.50 CR']) assert.equal(pastedNumber(text), null, text);
});

test('pasted text loses a unit but never becomes a different figure', () => {
  assert.equal(pastedNumber('7.5%', 'Interest rate (% a year)'), '7.5');
  assert.equal(pastedNumber('7.5%', 'Business use percentage'), '7.5');
  assert.equal(pastedNumber('7.5%', 'Investment return (per cent)'), '7.5');
  assert.equal(pastedNumber('38 hours', 'Hours a week'), '38');
  for (const text of ['$1,250.50 AUD', 'AUD 1,250.50', 'A$1,250.50', 'AU$1,250.50', '+1,250.50', '+ $1,250.50']) assert.equal(pastedNumber(text), '1250.50', text);
  assert.equal(pastedNumber('$.10'), '0.10');
  for (const [text, label] of [['5 years', 'Number of payments'], ['96 months', 'Effective life (years)'], ['0.8%', 'Your interest as a decimal, such as 0.5'], ['50 cents', 'Tax withheld (dollars and cents)'], ['years', 'Years']]) assert.equal(pastedNumber(text, label), null, text);
  for (const text of ['$1.2m', '5k', '+-5', '1/2', '100\t200', '100\n200', '100 200', '9'.repeat(201)]) assert.equal(pastedNumber(text), null, text);
});

test('pattern and length errors describe the field constraints', () => {
  assert.equal(fieldErrorMessage({ ...control({ type: 'text', patternMismatch: true }), pattern: '[A-Za-z]{3}' }), 'Enter a 3-letter code.');
  assert.equal(fieldErrorMessage({ ...control({ patternMismatch: true }), pattern: '[0-9]{4}-[0-9]{2}' }), 'Enter an income year such as 2026-27.');
  const reference = { ...control({ type: 'text', patternMismatch: true }), pattern: '[0-9]{6}' };
  assert.equal(fieldErrorMessage({ ...reference, title: 'Enter a 6-digit reference.' }), 'Enter a 6-digit reference.');
  assert.equal(fieldErrorMessage(reference), 'Use the format shown beside this field.');
  assert.equal(fieldErrorMessage({ ...control({ tooLong: true }), maxLength: 10 }), 'Use at most 10 characters.');
  assert.equal(fieldErrorMessage({ ...control({ tooShort: true }), minLength: 2 }), 'Use at least 2 characters.');
});

test('step messages name decimal places or whole numbers', () => {
  assert.equal(fieldErrorMessage(control({ step: '.01', stepMismatch: true })), 'Use no more than two decimal places.');
  assert.equal(fieldErrorMessage(control({ step: '.0001', stepMismatch: true })), 'Use no more than four decimal places.');
  assert.equal(fieldErrorMessage(control({ step: '0.1', stepMismatch: true })), 'Use no more than one decimal place.');
  assert.equal(fieldErrorMessage(control({ step: '1', stepMismatch: true })), 'Enter a whole number.');
});

test('step and fallback messages are unchanged', () => {
  assert.equal(fieldErrorMessage(control({ step: '0.01', stepMismatch: true })), 'Use no more than two decimal places.');
  assert.equal(fieldErrorMessage(control({ step: '5', stepMismatch: true })), 'Use a multiple of 5.');
  assert.equal(fieldErrorMessage(control({ badInput: true })), 'Enter a number using digits only.');
  // Firefox reports a typed '85,000' as both.
  assert.equal(fieldErrorMessage(control({ badInput: true, valueMissing: true })), 'Enter a number using digits only.');
  assert.equal(fieldErrorMessage(control({})), 'browser text');
});

// The calculators that assets/accounting-pages.mjs does not call as `c.result(value, aud)`, with its arguments:
// `v` reads a field, `yes` a yes or no field, `checked` a checkbox, `data` the chosen radio's data and `form` the form.
const scale = (radio) => radio.scale.split(';').map((row) => row.split(','));
const finance = (kind) => ({ v }) => c.financeResult({ solve: v('solve'), amount: v('amount'), rate: v('rate'), payments: v('payments'),
  payment: v('payment'), balloon: v('balloon'), balloonKind: v('balloon-kind'), frequency: v('frequency'), timing: v('timing'),
  start: v('start') }, aud, kind === 'loan' ? null : v('agreement'));
// Jekyll writes this table into the business days form's data-holidays.
const HOLIDAYS = JSON.parse(readFileSync(new URL('../_data/payday_super_business_days.json', import.meta.url), 'utf8')).non_business_days; // eslint-disable-line security/detect-non-literal-fs-filename -- a fixed file of this repository
const OWN_CALLS = new Map(Object.entries({
  loan: finance('loan'),
  'hire-purchase': finance('hire-purchase'),
  lease: ({ v }) => c.leaseResult(v, aud),
  'vehicle-class': ({ v, data }) => {
    const year = data('year');
    return c.vehicleClass(Object.fromEntries(['body', 'seats', 'gvm', 'kerb', 'payload', 'accessories', 'modified', 'cost', 'credit', 'fuel', 'use']
      .map((name) => [name, v(name)])), { carLimit: year.carLimit, fuelEfficientThreshold: year.fuelEfficient, otherThreshold: year.other });
  },
  'pcg-2021-4': ({ v, yes }) => c.pcgRisk({ gateway1: yes('gateway1'), gateway2: yes('gateway2'), entitlement: v('entitlement'),
    returned: v('returned'), tax: v('tax'), factor3: yes('factor3'), remuneration: v('remuneration'), benchmark: v('benchmark') }),
  'pcg-2021-4-allocation': ({ v, data }) => c.pcgAllocationResult(v, { name: v('year'), ...data('year') }, aud, String),
  'payg-instalments': ({ v }) => c.paygInstalment({ method: v('method'), notified: v('notified'), instalment: v('instalment'),
    estimatedTax: v('estimated-tax'), earlier: v('earlier'), credits: v('credits'), income: v('income'), rate: v('rate'),
    estimatedIncome: v('estimated-income'), earlierIncome: v('earlier-income'), previousRate: v('previous-rate') }),
  'payroll-tax': ({ v }) => c.payrollTaxResult(v('wages'), v('australian'), v('jurisdiction'), aud),
  'lodgment-required': ({ v, checked }) => lodgmentRequiredResult(v, checked),
  'psi-determination': ({ v, checked }) => c.psiDeterminationResult(v, checked, aud),
  'franking-account': ({ v }) => c.frankingAccountResult(v, aud),
  'defined-benefit-income-cap': ({ v }) => dbIncomeCapResult(v),
  'fbt-car': ({ v, yes, form }) => [c.fbtCar({ method: v('method'), cost: v('cost'), accessories: v('accessories'), reduced: yes('reduced'),
    days: v('days'), costs: v('costs'), businessUse: v('business-use'), contribution: v('contribution') },
  { days: form.dataset.yearDays, type: v('type'), fbtRate: form.dataset.fbtRate }), fbtEvResult(form, c, { aud, value: v, money: v })],
  'residency-days': ({ v }) => residencyDaysResult(v),
  'trust-loss-tests': ({ v }) => c.trustLossResult(v),
  'salary-dividend': ({ v, yes }) => c.salaryDividendResult({ year: v('year'), profit: v('profit'), baseRate: yes('base-rate'),
    salary: v('salary'), other: v('other') }, aud),
  'government-super': ({ v }) => governmentSuperResult(v, aud),
  'help-indexation': ({ v }) => helpIndexationResult(v, aud),
  'break-even': ({ v }) => c.breakEven(v('fixed'), v('price'), v('variable')),
  'cgt-rollover': ({ v }) => c.cgtRolloverResult(v, aud),
  'company-tax': ({ v, yes }) => {
    const year = (prefix) => ({ turnover: v(`${prefix}turnover`), assessable: v(`${prefix}assessable`), passive: v(`${prefix}passive`) });
    return c.companyTaxPageResult({ ...year(''), taxable: v('taxable'), existed: yes('existed'), prior: year('prior-'),
      dividend: v('dividend'), franking: v('franking'), marginal: v('marginal') }, v, aud, c.companyTaxResult);
  },
  'objection-deadline': ({ v }) => c.objectionDeadline(v('decision'), v('group'), v('notice'), v('first'), v('amended')),
  'foreign-pension-upp': ({ v }) => foreignPensionResult(v),
  'pension-minimum': ({ v }) => pensionMinimumResult(v, aud),
  'div7a-schedule': ({ v, yes }) => c.div7aScheduleResult({ made: v('made'), amount: v('amount'), term: v('term'), assumedRate: v('assumed-rate'),
    repayments: v('repayments'), marginalRate: v('marginal-rate'), franking: v('franking'), lodgment: yes('lodgment'),
    refinanced: yes('refinanced'), interposed: yes('interposed') }, aud),
  'foreign-surcharge': ({ v, yes, radios }) => c.foreignSurchargeResult({ type: v('buyer'), status: v('status'), daysBefore: v('days-before'),
    daysDecember: v('days-december'), nzResident: yes('nz-resident'), resides: yes('resides'), absent: yes('absent'), home: yes('home'),
    overseas: yes('overseas'), largest: v('largest'), combined: v('combined'), absentee: v('absentee'), capital: v('capital'), amendable: yes('amendable'),
    control: yes('control'), named: yes('named'), defaults: v('defaults'), exemption: yes('exemption') },
  { place: v('jurisdiction'), use: v('use'), value: v('value'), share: v('share'), land: v('land') },
  Object.fromEntries(radios('jurisdiction').map(([place, radio]) => [place,
    v('use') === 'residential' ? c.transferDuty(v('value'), scale(radio)).duty : null])),
  { kind: v('firb'), consideration: v('firb-consideration'), ownership: v('firb-ownership'),
    interest: v('firb-ownership') === 'tenant-in-common' ? v('firb-interest') : undefined }, aud),
  'business-days': ({ v }) => c.businessDaysResult({ mode: v('mode'), place: v('place'), start: v('start'), end: v('end'),
    count: v('count') }, c.parseHolidays(JSON.stringify(HOLIDAYS))),
  'land-tax': ({ v, yes, checked, data }) => c.landTaxYear(v('value'), data('jurisdiction'),
    { trust: v('owner') === 'trust', foreign: yes('foreign'), surchargeValue: v('surcharge-value'), metro: checked('metro') }),
  'sole-trader-company': ({ v, yes }) => c.soleTraderCompanyResult({ year: v('year'), profit: v('profit'), takenOut: v('taken-out'),
    salary: v('salary'), baseRate: yes('base-rate'), offset: yes('offset') }, aud),
  'first-home-owner-grant': ({ v, checked, data }) => c.firstHomeOwnerGrantResult(v, checked, scale(data('jurisdiction')), c.firstHomeDuty, aud),
  'transfer-balance': ({ v }) => transferBalanceResult(v, aud),
  'work-expenses': ({ v }) => workExpensesResult(v, aud),
  cash: ({ v }) => c.cashForecast(v('opening'), Array.from({ length: 13 }, (_, i) => ({ receipts: v(`receipts-${i + 1}`), payments: v(`payments-${i + 1}`) })),
    v('buffer'), { week: v('week'), amount: v('amount'), delay: v('delay') }),
  cgt: ({ v, checked }) => c.cgtResult(v, checked, aud),
  'ess-discount': ({ v }) => essDiscountResult(v, aud),
  fhss: ({ v }) => fhssResult(v, aud),
  'gst-margin-scheme': ({ v, yes }) => c.gstMarginSchemeResult({ interest: v('interest'), taxable: yes('taxable'), agreed: yes('agreed'),
    acquired: v('acquired'), associate: yes('associate'), method: v('method'), price: v('price'), basis: v('basis'), cost: v('cost'),
    part: v('part'), whole: v('whole'), valuationDay: v('valuation-day'), registrationAtTransition: v('registration-at-transition'),
    valuationProperty: v('valuation-property'), registrationEffectiveDay: v('registration-effective-day'),
    registrationApplicationDay: v('registration-application-day') }, aud),
}));

test('a number field reads in digits however it is typed', () => {
  const read = (value, type = 'number') => typedValue({ type, inputMode: '', pattern: '', value });
  assert.deepEqual(['1e5', '1.5E+3', '-2e2', '5e-3', '.5', '-.5', '1250.50', ''].map((value) => read(value)),
    ['100000', '1500', '-200', '0.005', '0.5', '-0.5', '1250.50', '']);
  assert.equal(read('1e5', 'text'), '1e5');
});

test('answers write a count of 1 and a stated fact in words', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- the site's own files
  const run = (result, name, changes) => result(formReader(readCalculatorInclude(name, read), changes), aud);
  assert.match(run(leaseResult, 'lease', { ownership: 'yes', life: '1' }).inputs, /, useful life 1 month$/);
  assert.match(run(leaseResult, 'lease', { ownership: 'yes', life: '120' }).inputs, /, useful life 120 months$/);
  assert.match(run(leaseResult, 'lease', { ownership: 'yes', life: ' 012 ' }).inputs, /, useful life 12 months$/);
  assert.match(run(touristRefundResult, 'tourist-refund', { minutes: '1' }).inputs, /, at the TRS facility 1 minute before departure; /);
  const oneDay = run(rentalPropertyResult, 'rental-property', { acquired: '2026-06-30', days: '1', 'asset-decline-1': '', 'asset-decline-2': '' });
  assert.match(oneDay.tables.deductions.find(([label]) => label.startsWith('Capital works 1'))[0], / 2\.5% for 1 day, /);
  const victoria = (changes) => run(workersCompensationResult, 'workers-compensation', { jurisdiction: 'AU-VIC', apprentice: '0', actual: '', ...changes }).inputs;
  assert.match(victoria({ 'vic-employer': 'new', days: '1', buyout: 'yes' }), /, a new employer registered 1 day, excess bought out$/);
  assert.match(victoria({ 'vic-employer': 'small', days: '365', buyout: 'no' }), /, a small employer registered 365 days$/);
  const scheduleNote = (key, changes) => run((value, money) => individualResult('take-home-pay', value, money), 'take-home-pay',
    { 'withholding-schedule': key, 'ws-payment': '100', ...changes }).note;
  const noAbn = (changes) => scheduleNote('noabn', { 'ws-gst': '0', 'ws-supply': '100', ...changes });
  assert.match(noAbn({ 'ws-supply': '50' }), /No ABN quoted is not worked: The total of all payments for the supply is less than this payment without its GST$/);
  assert.match(noAbn({ 'ws-gst': '200' }), /No ABN quoted is not worked: The GST included in the payment is more than the payment$/);
  assert.match(scheduleNote('sch3', { 'ws-week': '3', 'ws-day': '13' }), /Schedule 3 is not worked: enter performances on the day from 1 to 3, the performances in the week$/);
  assert.match(scheduleNote('sch10', { 'ws-cir': '101' }), /Schedule 10 is not worked: enter a Commissioner’s instalment rate from 0 to 100$/);
});

test('each refusal in refusal-fields.json marks its field', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- the site's own files
  const page = read('assets/accounting-pages.mjs');
  const simple = new Map([...page.matchAll(/\['([\w-]+)', \(c, v, a\) => c\.(\w+)\(v, a\)\]/g)].map(([, calc, name]) => [calc, name]));
  const forms = new Map(globSync('_includes/**/*.html', { cwd: new URL('..', import.meta.url) }).map(read)
    .map((html) => html.replace(/\{% include ([\w/-]+\.html)[^%]*%\}/g, (_, path) => read(`_includes/${path}`)))
    .flatMap((html) => [...html.matchAll(/<form\b[^>]*data-calculator="([^"]+)"/g)].map(([, calc]) => [calc, html])));
  const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]; // eslint-disable-line security/detect-non-literal-regexp, security-node/non-literal-reg-expr -- the name is an attribute this file names
  const dataset = (tag) => Object.fromEntries([...tag.matchAll(/\sdata-([a-z\d-]+)="([^"]*)"/g)]
    .map(([, key, value]) => [key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value]));
  for (const { calc, change, field, message } of JSON.parse(read('scripts/refusal-fields.json'))) {
    const markup = forms.get(calc);
    const tags = [...markup.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)].map(([tag]) => tag);
    const named = (name) => tags.filter((tag) => attribute(tag, 'name') === name);
    for (const name of Object.keys(change)) assert.ok(named(name).length, `${calc} has no field named ${name}`);
    // A radio group with no choice made reads as ''.
    const fields = new Map([...openingFields(markup), ...Object.entries(change)]);
    const v = (name) => {
      const [tag] = named(name);
      return typedValue({ type: attribute(tag, 'type'), inputMode: attribute(tag, 'inputmode'), pattern: attribute(tag, 'pattern'), value: fields.get(name) ?? '' });
    };
    const checked = (name) => change[name] ?? /\schecked\b/.test(named(name)[0]); // eslint-disable-line security/detect-object-injection -- the names come from refusal-fields.json and the page
    const radios = (name) => named(name).map((tag) => [attribute(tag, 'value'), dataset(tag)]);
    const form = { dataset: dataset(markup.match(/<form\b[^>]*>/)[0]), elements: { namedItem: (name) => named(name)[0] ?? null } };
    const run = () => {
      if (simple.has(calc)) return c[simple.get(calc)](v, aud);
      const own = OWN_CALLS.get(calc);
      if (own) return own({ v, checked, radios, form, yes: (name) => v(name) === 'yes', data: (name) => new Map(radios(name)).get(v(name)) });
      return individualResult(calc, v, aud) ?? fbtBenefitResult(form, c, { aud, value: v, money: (name) => aud(Number(v(name))) });
    };
    const row = `${calc} ${JSON.stringify(change)}`;
    let error;
    try { run(); } catch (thrown) { error = thrown; }
    assert.equal(error?.constructor, Error, `${row}: ${error?.stack ?? 'no refusal'}`);
    // The page writes a range's limits with thousands separators, as inputMessage does here.
    const text = error.message.replace(/between (-?\d+) and (-?\d+)\.$/, (_, low, high) =>
      `between ${Number(low).toLocaleString('en-AU')} and ${Number(high).toLocaleString('en-AU')}.`);
    assert.ok(text.includes(message), `${row}: '${text}' lacks '${message}'`);
    assert.equal(error.field, field ?? undefined, `${row}: ${text}`);
  }
});
