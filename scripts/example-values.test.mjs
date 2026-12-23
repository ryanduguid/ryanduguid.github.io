// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// assets/example-values.mjs, run against stand-in controls: which example figures it names once a
// visitor has changed part of a calculator, what it calls each one and which may be set to 0.
import assert from 'node:assert/strict';
import test from 'node:test';

import { exampleValues } from '../assets/example-values.mjs';

const format = {
  aud: value => new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(value),
  calendarDate: value => `day ${value}`,
};

/** A stand-in control that still holds its example value unless `now` says otherwise. */
const field = (name, kind, example, { label, now = example, min, group, money, standard, disabled = false, hidden = false } = {}) => ({
  spec: { name, kind, label, min, defaultValue: example },
  name, type: 'text', value: now, defaultValue: example, dataset: { ...(money && { money: '' }), ...(standard !== undefined && { default: standard }) },
  matches: selector => selector === ':disabled' && disabled,
  closest: selector => {
    if (selector === '[hidden]') return hidden ? {} : null;
    return group ? { querySelector: () => ({ textContent: group }) } : null;
  },
});
const choice = (name, type, checked, defaultChecked) => ({
  spec: { name, kind: type, defaultValue: defaultChecked }, name, type, value: '2026-27', checked, defaultChecked,
});

/** Reads the list as text; '-> 0' marks a figure the button would set to 0. */
const listed = (controls, { headings = [], yearField = null, yearFromStorage = false } = {}) => {
  const elements = [...controls, { name: 'not-in-schema', value: 'x' }];
  elements.namedItem = name => elements.find(control => control.name === name);
  const form = { elements, querySelectorAll: () => headings };
  const schema = { calculator: 'test', yearField, supportedGlobalYears: [], fields: new Map(controls.map(({ spec }) => [spec.name, spec])) };
  return exampleValues(form, schema, { yearFromStorage, ...format }).map(({ control, text, canBeZero }) => {
    assert.ok(controls.includes(control));
    return canBeZero ? `${text} -> 0` : text;
  });
};
const edited = field('income', 'number', '90000', { label: 'Taxable income (whole dollars)', now: '85000', min: 0 });

test('changing only income names every other example figure on the income tax form', () => {
  const rest = [
    field('fringe', 'number', '27000', { label: 'Reportable fringe benefits total (whole dollars)', min: 0 }),
    field('uncovered', 'number', '365', { label: 'Days without private patient hospital cover, for you or your spouse', min: 0 }),
    field('withheld', 'number', '21000.50', { label: 'Tax withheld, from your income statements (dollars and cents)', min: 0 }),
  ];
  assert.deepEqual(listed([edited, ...rest]), [
    'Reportable fringe benefits total $27,000 -> 0',
    'Days without private patient hospital cover 365',
    'Tax withheld $21,000.50 -> 0',
  ]);
  assert.deepEqual(listed([{ ...edited, value: '90000' }, ...rest]), [], 'an untouched example needs no notice');
  assert.deepEqual(listed([edited, ...rest.map(control => ({ ...control, value: '1' }))]), [], 'nor does a form with none left');
});

test('zeros, blanks, words, stated defaults and fields out of use are not example figures', () => {
  assert.deepEqual(listed([edited,
    field('zero', 'number', '0.00', { min: 0 }), field('blank', 'number', ''), field('spaces', 'rows', 'x', { now: '' }),
    field('name', 'text', 'Alex'), field('kind', 'select', 'taxable'),
    field('start-date', 'date', '2026-12-22', { standard: '' }),
    field('off', 'number', '5', { disabled: true }), field('unseen', 'number', '6', { hidden: true }),
  ]), []);
});

test('a default on an unused line is named only once the line is in use', () => {
  const line = hours => [edited, field('line-2-hours', 'number', hours, { label: 'Line 2 hours', now: hours }),
    field('line-2-rate', 'number', '200', { label: 'Line 2 rate (%)', standard: 'line-2-hours' })];
  assert.deepEqual(listed(line('')), []);
  assert.deepEqual(listed(line('0')), []);
  assert.deepEqual(listed(line('4')), ['Line 2 hours 4', 'Line 2 rate 200%']);
});

test('a percentage, an age, hours and a rate are named but never set to 0', () => {
  const zeroMinimum = (name, value, label) => field(name, 'number', value, { label, min: 0 });
  assert.deepEqual(listed([edited,
    zeroMinimum('use', '80', 'Taxable use (%)'),
    zeroMinimum('age', '67', 'Age in whole years on the same day'),
    zeroMinimum('hours', '30', 'Ordinary hours at the base rate'),
    zeroMinimum('fx', '0.6785', 'Rate: units of the currency for A$1'),
  ]), ['Taxable use 80%', 'Age in whole years on the same day 67', 'Ordinary hours at the base rate 30', 'Rate: units of the currency for A$1 0.6785']);
});

test('a field marked data-money is a dollar amount without a unit in its label', () => {
  assert.deepEqual(listed([edited, field('event', 'number', '1630000', { label: 'Event 2 amount', min: 0, money: true })]),
    ['Event 2 amount $1,630,000 -> 0']);
});

test('only a dollar amount whose own minimum allows 0 can be set to 0', () => {
  assert.deepEqual(listed([edited,
    field('opening', 'number', '-50', { label: 'Opening balance (AUD)', min: -100 }),
    field('price', 'number', '30', { label: 'Contract price (AUD)', min: 0.01 }),
    field('reference', 'number', '12 345', { label: 'Reference' }),
    field('start', 'date', '2026-07-01', { label: 'Start date' }),
    field('lines', 'rows', 'Cash | 1\nStock | 2\n', { label: 'Trial balance: account | amount' }),
    field('sale', 'rows', 'ABC 1', { label: 'Sales (one per line)' }),
  ]), ['Opening balance -$50 -> 0', 'Contract price $30', 'Reference 12 345', 'Start date day 2026-07-01', 'Trial balance 2 lines', 'Sales 1 line']);
});

test('names drop the unit and a trailing clause but keep what tells fields apart', () => {
  const label = text => listed([edited, field('one', 'number', '7.5', { label: text })])[0];
  assert.equal(label('Annual nominal interest rate (%)'), 'Annual nominal interest rate 7.5%');
  assert.equal(label('Employer contributions, per cent of salary'), 'Employer contributions 7.5%');
  assert.equal(label('Rate for today’s dollars, the present value (per cent a year)'), 'Rate for today’s dollars 7.5%');
  assert.equal(label('Gross vehicle mass (kg)'), 'Gross vehicle mass (kg) 7.5');
  assert.equal(label('Pension received, in Australian dollars'), 'Pension received $7.50');
  assert.equal(label('Rate: units of the currency for A$1, as the ATO publishes it'), 'Rate: units of the currency for A$1, as the ATO publishes it 7.5');
  assert.equal(label('Effective life for tax (years, such as 8 or 6 2/3)'), 'Effective life for tax (years, such as 8 or 6 2/3) 7.5');
  assert.equal(label('Last day of the contract (optional)'), 'Last day of the contract 7.5');
  assert.equal(label('Of which, deductions (AUD)'), 'Of which, deductions $7.50');
  assert.equal(label(undefined), 'one 7.5', 'a field without a label uses its name');
});

test('a repeated label takes the wording, legend or heading that tells it apart', () => {
  const amount = (name, options) => field(name, 'number', '10', { label: 'Amount (AUD)', ...options });
  const turnover = (name, rest) => field(name, 'number', '10', { label: `Aggregated turnover, ${rest} (AUD)` });
  assert.deepEqual(listed([edited, turnover('a', 'previous year'), turnover('b', 'the year before')]),
    ['Aggregated turnover, previous year $10', 'Aggregated turnover, the year before $10']);
  assert.deepEqual(listed([edited, amount('a', { group: 'Loan 1' }), amount('b', { group: ' Loan 2 (optional)' })]),
    ['Loan 1: Amount $10', 'Loan 2: Amount $10']);
  const headings = [['Benefit 1', 4], ['Benefit 2', 4], ['Later', 2]]
    .map(([textContent, position]) => ({ textContent, compareDocumentPosition: () => position }));
  assert.deepEqual(listed([edited, amount('a'), amount('b')], { headings }), ['Benefit 2: Amount (1) $10', 'Benefit 2: Amount (2) $10']);
  assert.deepEqual(listed([edited, amount('a'), amount('b')]), ['Amount (1) $10', 'Amount (2) $10'], 'fields alike in every way are numbered');
  const carrying = (name, when, group) => field(name, 'number', '10', { label: `Carrying amount, ${when} (AUD)`, group });
  assert.deepEqual(listed([edited, carrying('a', 'end', 'Item 1'), carrying('b', 'start', 'Item 1'), carrying('c', 'end', 'Item 2'), carrying('d', 'start', 'Item 2')]), [
    'Item 1: Carrying amount, end $10', 'Item 1: Carrying amount, start $10', 'Item 2: Carrying amount, end $10', 'Item 2: Carrying amount, start $10']);
});

test('a choice counts as a change, except an income year this device had saved', () => {
  const fringe = field('fringe', 'number', '27000', { label: 'Fringe benefits (AUD)' });
  const years = [choice('year', 'radio', true, false), choice('year', 'radio', false, true)];
  assert.deepEqual(listed([...years, fringe], { yearField: 'year' }), ['Fringe benefits $27,000']);
  assert.deepEqual(listed([...years, fringe], { yearField: 'year', yearFromStorage: true }), []);
  assert.deepEqual(listed([edited, ...years, fringe], { yearField: 'year', yearFromStorage: true }), ['Fringe benefits $27,000']);
  assert.deepEqual(listed([choice('agreed', 'checkbox', true, false), fringe]), ['Fringe benefits $27,000']);
  assert.deepEqual(listed([choice('agreed', 'checkbox', true, true), fringe]), []);
  assert.deepEqual(listed([{ ...choice('place', 'select', undefined, 'NSW'), value: 'VIC' }, fringe]), ['Fringe benefits $27,000']);
});
