// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import { globSync, readFileSync } from 'node:fs';
import { cgtParcelsResult } from '../assets/cgt-parcels-page.mjs';
import { dbIncomeCapFormInput } from '../assets/defined-benefit-income-cap.mjs';
import { fieldErrorMessage, pastedNumber, showKeypads } from '../assets/field-errors.mjs';
import { foreignPensionFormInput } from '../assets/foreign-pension-upp.mjs';
import { frcgwFormInput } from '../assets/foreign-resident-withholding.mjs';
import { crystallisationFormInput } from '../assets/super-crystallisation.mjs';
import { formReader } from './form-fields.mjs';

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
