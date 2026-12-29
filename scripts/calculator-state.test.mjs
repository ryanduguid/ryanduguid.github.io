// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  GLOBAL_INCOME_YEARS,
  INCOME_YEAR_STORAGE_KEY,
  MAX_FRAGMENT_CHARS,
  MAX_JSON_BYTES,
  SCENARIO_SCHEMA_VERSION,
  buildScenarioJson,
  buildShareFragment,
  extractFormSchema,
  readFormValues,
  applyFormValues,
  getSafeLocalStorage,
  isEmbeddedContext,
  isSensitiveFieldName,
  isValidIsoDate,
  parseScenarioJson,
  parseShareFragment,
  readStoredIncomeYear,
  resolveIncomeYear,
  showsFor,
  validateFieldValue,
  writeStoredIncomeYear,
} from '../assets/calculator-state.mjs';

function formControls(t) {
  class Input {
    constructor(name, type, value, attrs = []) {
      Object.assign(this, { name, type, value, defaultValue: value, attrs, min: '', max: '', step: '', maxLength: -1 });
    }
    getAttribute(key) { return key === 'name' ? this.name : null; }
    hasAttribute(key) { return this.attrs.includes(key); }
    closest() { return null; }
  }
  class Area {}
  class Select {}
  for (const [name, type] of Object.entries({ HTMLInputElement: Input, HTMLSelectElement: Select, HTMLTextAreaElement: Area, CSS: { escape: v => v } })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value: type });
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : Reflect.deleteProperty(globalThis, name));
  }
  const field = (prototype, input) => Object.assign(Object.create(prototype), input, {
    getAttribute: input.getAttribute, hasAttribute: input.hasAttribute, closest: input.closest,
  });
  return { Input, Area, Select, field };
}

test('form metadata preserves numeric limits, labels and the most complete year selector', t => {
  const { Input, Area, Select, field } = formControls(t);
  const select = (name, values) => Object.assign(field(Select.prototype, new Input(name, 'select-one', '')), {
    options: values.map(value => ({ value })),
  });
  const elements = [
    ...['file', 'button', 'submit', 'reset', 'number'].map(type => new Input(type, type, '')),
    new Input('', 'text', ''), new Input('constructor', 'text', ''),
    Object.assign(new Input('amount', 'number', '5'), {
      min: '1', max: '20', step: '0.25', required: true, labels: [{ firstChild: { textContent: ' Amount ' } }],
    }),
    Object.assign(new Input('rate', 'number', ''), { step: 'any', required: true, closest: () => ({}) }),
    Object.assign(new Input('period', 'text', ''), { inputMode: 'numeric', pattern: '[0-9]{4}-[0-9]{2}', maxLength: 7 }),
    new Input('total', 'text', '', ['data-decimal', 'data-no-share']),
    Object.assign(field(Area.prototype, new Input('lines', 'textarea', '')), { maxLength: 40 }),
    select('sale-year', [GLOBAL_INCOME_YEARS[0]]), select('income-year', GLOBAL_INCOME_YEARS), select('empty', []),
  ];
  elements.namedItem = name => elements.find(el => el.name === name);
  const form = { dataset: {}, elements };
  const { calculator, fields, yearField } = extractFormSchema(form);
  assert.equal(calculator, '');
  assert.equal(yearField, 'income-year');
  assert.deepEqual([...fields.keys()], ['number', 'amount', 'rate', 'period', 'total', 'lines', 'sale-year', 'income-year', 'empty']);
  assert.deepEqual(fields.get('amount'), {
    name: 'amount', kind: 'number', min: 1, max: 20, step: 0.25, defaultValue: '5', shareable: true, label: 'Amount', required: true,
  });
  assert.equal(fields.get('rate').required, false);
  assert.equal(fields.get('rate').step, undefined);
  assert.equal(fields.get('period').kind, 'text');
  assert.equal(fields.get('period').maxLength, 7);
  assert.equal(fields.get('period').shareable, true);
  assert.equal(fields.get('total').kind, 'number');
  assert.equal(fields.get('total').shareable, false);
  assert.equal(fields.get('lines').maxLength, 40);
  assert.equal(fields.get('empty').defaultValue, '');
  applyFormValues(form, { fields }, new Map([['file', 'ignored']]));
  assert.equal(elements[0].value, '');
});

test('scenario state includes choices and structured lines and excludes personal fields', t => {
  const { Input, Area, Select, field } = formControls(t);
  const radio = new Input('entity', 'radio', 'company');
  const drawer = { open: false };
  const exempt = Object.assign(new Input('exempt', 'checkbox', 'on'), {
    checked: true, defaultChecked: false, closest: selector => selector === 'details' ? drawer : null,
  });
  const area = new Input('benefits', 'textarea', '2026-01-01 | 100\n2026-01-02 | -90', ['data-share']);
  const choice = field(Select.prototype, new Input('tfn-quoted', 'select-one', 'yes'));
  choice.options = [{ value: 'no' }, { value: 'yes' }];
  const elements = [radio, choice, field(Area.prototype, area), exempt, field(Area.prototype, new Input('accounts', 'textarea', 'private')),
    new Input('born', 'date', '1980-05-01'), new Input('invoice-amount', 'number', '35'), new Input('source', 'text', 'private')];
  elements.namedItem = key => elements.find(el => el.name === key);
  const form = { dataset: { calculator: 'example' }, elements, querySelector: () => radio };
  const year = field(Select.prototype, new Input('year', 'select-one', GLOBAL_INCOME_YEARS[0]));
  year.options = [{ value: '2004-05' }, { value: GLOBAL_INCOME_YEARS[0] }];
  const secondary = field(Select.prototype, new Input('sale-year', 'select-one', GLOBAL_INCOME_YEARS[1]));
  secondary.options = GLOBAL_INCOME_YEARS.map(value => ({ value }));
  const partial = [secondary, year];
  partial.namedItem = key => partial.find(el => el.name === key);
  const limited = extractFormSchema({ ...form, elements: partial });
  assert.equal(limited.yearField, 'year');
  assert.deepEqual(limited.supportedGlobalYears, [GLOBAL_INCOME_YEARS[0]]);
  year.options = [{ value: '2004-05' }];
  assert.equal(extractFormSchema({ ...form, elements: partial }).yearField, 'sale-year');
  const schema = extractFormSchema(form);
  const values = readFormValues(form, schema);
  const { json } = buildScenarioJson(schema, values);
  const { fragment } = buildShareFragment(schema, values);
  const restored = parseScenarioJson(schema, json);
  assert.deepEqual(restored, parseShareFragment(schema, fragment));
  assert.deepEqual(Object.fromEntries(restored), { entity: 'company', 'tfn-quoted': 'yes', benefits: area.value, exempt: true, 'invoice-amount': '35' });
  elements[2].value = '';
  exempt.checked = false;
  applyFormValues(form, schema, restored);
  assert.equal(elements[2].value, area.value);
  assert.equal(exempt.checked, true);
  assert.equal(drawer.open, true);
  elements[2].value = 'private marker';
  elements[2].closest = selector => selector.includes(':disabled') ? {} : null;
  assert.equal(readFormValues(form, schema).has('benefits'), false);
  // An invalid amount blocks a link whilst its field shows, not once the field is hidden; a valid one is kept.
  const amount = elements.namedItem('invoice-amount');
  schema.fields.get('invoice-amount').min = 0;
  amount.value = '-5';
  assert.throws(() => buildShareFragment(schema, readFormValues(form, schema)), /below the allowed minimum/);
  amount.closest = selector => selector.includes('[hidden]') ? {} : null;
  assert.equal(readFormValues(form, schema).has('invoice-amount'), false);
  amount.value = '40';
  assert.equal(readFormValues(form, schema).get('invoice-amount'), '40');
  // A field the form does not hold is left out.
  schema.fields.set('absent', schema.fields.get('invoice-amount'));
  assert.equal(readFormValues(form, schema).has('absent'), false);
});

test('a list of amounts, a life with a fraction and an amount with a comma share as they calculate', t => {
  const { Input } = formControls(t);
  const pageField = (page, name) => {
    const tag = readFileSync(new URL(`../_includes/calculators/${page}.html`, import.meta.url), 'utf8').match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))[0]; // eslint-disable-line security/detect-non-literal-fs-filename, security/detect-non-literal-regexp, security-node/non-literal-reg-expr -- a page include and field named in this test
    const read = attribute => tag.match(new RegExp(` ${attribute}="([^"]*)"`))?.[1]; // eslint-disable-line security/detect-non-literal-regexp, security-node/non-literal-reg-expr -- an attribute named in this test
    return Object.assign(new Input(name, 'text', read('value'), / data-decimal /.test(tag) ? ['data-decimal'] : []),
      { inputMode: read('inputmode') ?? '', pattern: read('pattern') ?? '', maxLength: Number(read('maxlength') ?? -1) });
  };
  const elements = [pageField('div7a-schedule', 'repayments'), pageField('lease', 'effective-life'), pageField('defined-benefit-income-cap', 'untaxed')];
  elements.namedItem = name => elements.find(el => el.name === name);
  const form = { dataset: { calculator: 'example' }, elements };
  const schema = extractFormSchema(form);
  // Each stays a number, which keeps its example value in the list of those left.
  for (const { kind } of schema.fields.values()) assert.equal(kind, 'number');
  const shared = (...entries) => {
    elements.forEach((element, i) => { element.value = entries.at(i); });
    const values = readFormValues(form, schema);
    return [...parseShareFragment(schema, buildShareFragment(schema, values).fragment).values()];
  };
  assert.deepEqual(shared('20000;30000', '6 2/3', '$140,000'), ['20000;30000', '6 2/3', '140000']);
  assert.deepEqual(shared('$20,000; 30,000.50', '6⅔', '0'), ['$20,000; 30,000.50', '6⅔', '0']);
  assert.deepEqual(shared('', '.5', '(500)'), ['', '0.5', '-500']);
  const years = Array(25).fill('1000000.00').join('; ');
  assert.equal(shared(years, '8', '0')[0], years);
  assert.throws(() => shared('a;b', '8', '0'), { field: 'repayments' });
  assert.throws(() => shared('', '8 years', '0'), { field: 'effective-life' });
  assert.throws(() => shared('', '8', '1,40'), { field: 'untaxed' });
});

test('the page script starts without the field error module, so Retry can load that again', () => {
  const loaded = new Set();
  const walk = (file) => {
    if (loaded.has(file)) return;
    loaded.add(file);
    const source = readFileSync(new URL(`../assets/${file}`, import.meta.url), 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- a module of this repository, listed by this test
    for (const [, next] of source.matchAll(/^(?:import|export|\})[^;]*?from '\.\/([\w-]+\.mjs)';/gm)) walk(next);
  };
  walk('accounting-pages.mjs');
  assert.ok(loaded.has('calculator-state-validate.mjs'));
  assert.ok(!loaded.has('field-errors.mjs'));
});

test('a form marked data-share-shown keeps answers out of use from its links and files', t => {
  const { Input } = formControls(t);
  const elements = [new Input('kind', 'radio', 'other'), new Input('cost', 'number', '60000'), new Input('lct-value', 'number', '250000'),
    new Input('hybrid-new', 'radio', 'yes')];
  elements.namedItem = name => elements.find(el => el.name === name);
  let hidden = elements.slice(2);
  const form = { dataset: { calculator: 'example' }, elements, querySelectorAll: () => hidden,
    querySelector: selector => elements.find(el => selector.includes(`"${el.name}"`)) };
  const schema = extractFormSchema(form);
  const names = () => [...readFormValues(form, schema).keys()].sort();
  assert.deepEqual(names(), ['cost', 'hybrid-new', 'kind', 'lct-value']);
  form.dataset.shareShown = '';
  assert.deepEqual(names(), ['cost', 'kind']);
  assert.doesNotMatch(buildShareFragment(schema, readFormValues(form, schema)).fragment, /250000|hybrid/);
  assert.doesNotMatch(buildScenarioJson(schema, readFormValues(form, schema)).json, /250000|hybrid/);
  // A link made with every answer still restores, and an answer back in use is shared again.
  const all = '#v=1&calc=example&f.kind=other&f.cost=60000&f.lct-value=250000&f.hybrid-new=yes';
  assert.equal(parseShareFragment(schema, all, readFormValues(form, schema)).size, 4);
  hidden = [];
  assert.deepEqual(names(), ['cost', 'hybrid-new', 'kind', 'lct-value']);
});

test('structured rows reject private text before sharing, export or import', () => {
  for (const [name, valid, malformed] of [
    ['benefits', '2026-01-01 | +100.00\n2026-01-02 | -90', '2026-02-29 | -90'],
    ['contributions', '2024-08-15, 1500.00, employer_voluntary\r\n2024-10-10,100,personal', '2024-08-15,1500,private'],
    ['deductions', '2024-25, 500.00', '2024-27,500'],
    ['dated-pay', '2026-01-02 750.25 500', '2026-02-30 750 500'],
    ['phi-lines', '30 1000 0\n\n41 100.50 5', '33 1000 0'],
    ['zone-dependants', 'Child 500\nstudent 1000 366', 'child 10 367'],
  ]) {
    const spec = { name, kind: 'rows', defaultValue: '', shareable: true };
    const schema = { calculator: 'example', fields: new Map([[name, spec]]) };
    const inputs = new Map([[name, valid]]);
    assert.deepEqual(parseScenarioJson(schema, buildScenarioJson(schema, inputs).json), inputs);
    assert.deepEqual(parseShareFragment(schema, buildShareFragment(schema, inputs).fragment), inputs);
    for (const invalid of [malformed, 'private note', valid + '\nprivate note', valid + ',extra', valid + ' private']) {
      inputs.set(name, invalid);
      assert.throws(() => buildShareFragment(schema, inputs), /required format/);
      assert.throws(() => buildScenarioJson(schema, inputs), /required format/);
      const file = { schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'example', inputs: { [name]: invalid } };
      assert.throws(() => parseScenarioJson(schema, JSON.stringify(file)), /required format/);
      assert.throws(() => parseShareFragment(schema, '#v=1&calc=example&f.' + name + '=' + encodeURIComponent(invalid)), /required format/);
    }
  }
  assert.throws(() => validateFieldValue({ kind: 'rows', name: 'unknown' }, '2024-01-01 100 200'), /required format/);
  for (const [name, value] of [
    ['benefits', '2026-01-02|10|'], ['benefits', '2026-01-02|--2'], ['benefits', '2026-01-02|1.234'],
    ['contributions', '2026-01-02,12,personal,'], ['deductions', '2024-25,'], ['deductions', '2024-25,1,'],
    ['dated-pay', '2026-01-02 300'], ['phi-lines', '30 1000'], ['zone-dependants', 'student 1000 200 extra'],
  ]) assert.throws(() => validateFieldValue({ kind: 'rows', name }, value), /required format/);
  assert.throws(() => validateFieldValue({ kind: 'rows', name: 'benefits', required: true }, '  '), /Enter a value/);
});

test('embedded routes and inaccessible window properties isolate preferences', () => {
  const page = { location: { pathname: '/tools/income-tax/' } };
  page.self = page.top = page;
  assert.equal(isEmbeddedContext(page), false);
  assert.equal(isEmbeddedContext({}), false);
  for (const route of ['embed', 'embed/']) {
    assert.equal(isEmbeddedContext({ ...page, location: { pathname: '/tools/income-tax/' + route } }), true);
  }
  assert.equal(isEmbeddedContext({ ...page, top: {} }), true);
  assert.equal(isEmbeddedContext({ ...page, get top() { throw new Error('denied'); } }), true);
  assert.equal(isEmbeddedContext({ ...page, get location() { throw new Error('denied'); } }), true);
});

test('decoded file values and keys are validated before any field is applied', () => {
  const read = text => parseScenarioJson(makeGstSchema(), text);
  assert.throws(() => read('  '), /file is empty/);
  assert.throws(() => read('{"inputs":[{"amount":1e999}]}'), /non-finite number/);
  assert.throws(() => read('{'), /not valid JSON/);
  assert.throws(() => read('[]'), /must contain a JSON object/);
  assert.throws(() => read('{"schemaVersion":1,"calculator":"gst","inputs":[]}'), /inputs must be an object/);
  assert.throws(() => read('{"inputs":{"amount":"\\u0000"}}'), /invalid characters/);
  assert.throws(() => read('{"inputs":{"amount":1e999}}'), /non-finite number/);
  assert.throws(() => read('{"inputs":{"\\u005f_proto__":"bad"}}'), /forbidden key/);
  assert.throws(() => read('{"inputs":{"\\u0000":"bad"}}'), /invalid key/);
  assert.throws(() => parseShareFragment(makeGstSchema(), '#v=1&calc=gst&f.inclusive=maybe'), /Invalid boolean/);
  assert.throws(() => parseShareFragment(makeGstSchema(), '#v=1&calc=gst&f.amount=1\u0000'), /invalid characters/);
});

test('long structured input fits a file when its encoded link exceeds the limit', () => {
  const schema = makeGstSchema();
  schema.fields.set('lines', { name: 'lines', kind: 'text', shareable: true, defaultValue: '' });
  const values = new Map([['lines', '2026-01-01 | 5\n'.repeat(240)]]);
  assert.throws(() => buildShareFragment(schema, values), /Use Export JSON/);
  assert.deepEqual(parseScenarioJson(schema, buildScenarioJson(schema, values).json), values);
});

test('structured text rejects unsupported formats, missing values and excess length', () => {
  const spec = { name: 'units', kind: 'text', pattern: '\\d*\\.?\\d+', required: true, maxLength: 8 };
  for (const value of ['1', '0.50']) assert.equal(validateFieldValue(spec, value), value);
  for (const value of ['.1', '1.', '1.2.3', '3a', '-3']) {
    assert.throws(() => validateFieldValue(spec, value), /required format/);
  }
  assert.throws(() => validateFieldValue({ ...spec, pattern: '.*' }, '3'), /required format/);
  assert.throws(() => validateFieldValue(spec, ''), /Enter a value/);
  assert.throws(() => validateFieldValue(spec, '123456789'), /too long/);
});

test('field validation preserves a non-Error failure from a field accessor', () => {
  const signal = AbortSignal.abort('unavailable');
  const spec = { get kind() { signal.throwIfAborted(); return 'number'; } };
  assert.throws(() => validateFieldValue(spec, '10'), error => error === signal.reason);
});

test('date limits and exponential form bounds are compared exactly', () => {
  const date = { name: 'purchase', kind: 'date', minDate: '2025-07-01', maxDate: '2026-06-30' };
  assert.throws(() => validateFieldValue(date, '2025-06-30'), /before 2025-07-01/);
  assert.throws(() => validateFieldValue(date, '2026-07-01'), /after 2026-06-30/);
  const spec = { name: 'units', kind: 'number', min: 0, max: 1e21, step: 1e-7 };
  const limit = '1000000000000000000000';
  assert.equal(validateFieldValue(spec, limit), limit);
  assert.throws(() => validateFieldValue(spec, limit + '.0000001'), /maximum/);
  assert.throws(() => validateFieldValue(spec, '0.00000001'), /step/);
});

test('optional blanks round-trip and required fields report their visible label', () => {
  const schema = makeGstSchema();
  schema.fields.set('day', { name: 'day', kind: 'date', defaultValue: '2026-01-01', shareable: true });
  const values = new Map([['amount', ''], ['day', '']]);
  assert.deepEqual(parseScenarioJson(schema, buildScenarioJson(schema, values).json), values);
  assert.deepEqual(parseShareFragment(schema, buildShareFragment(schema, values).fragment), values);
  Object.assign(schema.fields.get('amount'), { required: true, label: 'Amount (AUD)' });
  assert.throws(() => buildScenarioJson(schema, values), { field: 'amount', message: 'Missing number for Amount (AUD).' });
});

test('malformed numbers fail before conversion and file keys never appear in errors', () => {
  const schema = makeGstSchema();
  for (const value of ['1'.repeat(60000) + 'x', '+1', '1.', '.5', 9007199254740992]) {
    assert.throws(() => parseScenarioJson(schema, JSON.stringify({ schemaVersion: 1, calculator: 'gst', inputs: { amount: value } })), /Invalid/);
  }
  assert.throws(() => parseShareFragment(schema, '#v=1&calc=gst&f.%E2%80%AEspoof=1'), error => !error.message.includes('spoof'));
  assert.throws(() => parseScenarioJson(schema, '{"spoof":1}'), error => !error.message.includes('spoof'));
  assert.throws(() => parseShareFragment(schema, '#v=1&calc=gst&f.amount=1000000000.00000000001'), /maximum/);
  schema.fields.set('lines', { name: 'lines', kind: 'text', shareable: true, defaultValue: '' });
  assert.throws(() => buildScenarioJson(schema, new Map([['lines', 'é'.repeat(33000)]])), /64 KB/);
});

/** @returns {import('../assets/calculator-state.mjs').FormSchema} */
function makeIncomeTaxSchema() {
  return {
    calculator: 'income-tax',
    yearField: 'year',
    supportedGlobalYears: [...GLOBAL_INCOME_YEARS],
    fields: new Map([
      ['year', { name: 'year', kind: 'radio', options: ['2026-27', '2025-26', '2024-25', '2020-21'], defaultValue: '2026-27', shareable: true }],
      ['residency', { name: 'residency', kind: 'radio', options: ['resident', 'foreign', 'working-holiday', 'part-year'], defaultValue: 'resident', shareable: true }],
      ['income', { name: 'income', kind: 'number', min: 0, max: 1000000000, step: 1, defaultValue: '90000', shareable: true }],
      ['fringe', { name: 'fringe', kind: 'number', min: 0, max: 1000000000, step: 1, defaultValue: '27000', shareable: true }],
      ['uncovered', { name: 'uncovered', kind: 'number', min: 0, max: 366, step: 1, defaultValue: '365', shareable: true }],
      ['study-loan', { name: 'study-loan', kind: 'radio', options: ['no', 'yes'], defaultValue: 'no', shareable: true }],
      ['client-name', { name: 'client-name', kind: 'text', maxLength: 100, defaultValue: '', shareable: false }],
    ]),
  };
}

/** @returns {import('../assets/calculator-state.mjs').FormSchema} */
function makeGstSchema() {
  return {
    calculator: 'gst',
    yearField: null,
    supportedGlobalYears: [],
    fields: new Map([
      ['amount', { name: 'amount', kind: 'number', min: 0, max: 1000000000, step: 0.01, defaultValue: '110', shareable: true }],
      ['inclusive', { name: 'inclusive', kind: 'checkbox', defaultValue: true, shareable: true }],
    ]),
  };
}

/** @returns {import('../assets/calculator-state.mjs').FormSchema} */
function makeSuperProjectionSchema() {
  return {
    calculator: 'super-projection',
    yearField: null,
    supportedGlobalYears: [],
    fields: new Map([
      ['age', { name: 'age', kind: 'number', min: 18, max: 75, step: 1, defaultValue: '35', shareable: true }],
      ['retire', { name: 'retire', kind: 'number', min: 55, max: 85, step: 1, defaultValue: '67', shareable: true }],
    ]),
  };
}

/** @returns {import('../assets/calculator-state.mjs').FormSchema} */
function makeBusinessDaysSchema() {
  return {
    calculator: 'business-days',
    yearField: null,
    supportedGlobalYears: [],
    fields: new Map([
      ['mode', { name: 'mode', kind: 'radio', options: ['count', 'add', 'subtract'], defaultValue: 'count', shareable: true }],
      ['start', { name: 'start', kind: 'date', minDate: '2026-01-01', maxDate: '2027-12-31', defaultValue: '2026-12-21', shareable: true }],
      ['end', { name: 'end', kind: 'date', minDate: '2026-01-01', maxDate: '2027-12-31', defaultValue: '2027-01-04', shareable: true }],
      ['count', { name: 'count', kind: 'number', min: 1, max: 500, step: 1, defaultValue: '10', shareable: true }],
    ]),
  };
}

test('fragment share round-trips income-tax and gst schemas and stays strictly in hash', () => {
  const incomeSchema = makeIncomeTaxSchema();
  const values = new Map([
    ['year', '2025-26'],
    ['residency', 'resident'],
    ['income', '125000'],
    ['fringe', '0'],
    ['uncovered', '365'],
    ['study-loan', 'yes'],
    ['client-name', 'Jane Citizen'],
  ]);
  const { fragment, omittedCount } = buildShareFragment(incomeSchema, values);
  assert.ok(fragment.startsWith('#'));
  assert.ok(!fragment.includes('?'));
  assert.ok(!fragment.includes('Jane'));
  assert.equal(omittedCount, 1);

  const parsed = parseShareFragment(incomeSchema, fragment);
  assert.ok(parsed);
  assert.equal(parsed.get('year'), '2025-26');
  assert.equal(parsed.get('income'), '125000');
  assert.equal(parsed.get('study-loan'), 'yes');
  assert.equal(parsed.has('client-name'), false);

  const gstSchema = makeGstSchema();
  const gstFrag = buildShareFragment(gstSchema, new Map([['amount', '550.50'], ['inclusive', false]]));
  const gstParsed = parseShareFragment(gstSchema, gstFrag.fragment);
  assert.equal(gstParsed?.get('amount'), '550.50');
  assert.equal(gstParsed?.get('inclusive'), false);
});

test('non-state heading anchors return null from parseShareFragment', () => {
  const schema = makeIncomeTaxSchema();
  assert.equal(parseShareFragment(schema, ''), null);
  assert.equal(parseShareFragment(schema, '#worked-example'), null);
  assert.equal(parseShareFragment(schema, '#boundary-cases'), null);
});

test('sensitive field names are excluded from shareable state', () => {
  for (const name of ['tfn', 'abn', 'acn', 'client-name', 'supplier-abn', 'invoice-number', 'fx-source', 'email', 'notes']) {
    assert.equal(isSensitiveFieldName(name), true, `expected ${name} to be sensitive`);
  }
  for (const name of ['income', 'year', 'fringe', 'uncovered', 'study-loan', 'amount', 'inclusive']) {
    assert.equal(isSensitiveFieldName(name), false, `expected ${name} not to be sensitive`);
  }
});

test('JSON scenario round-trip and strict rejection of malicious/invalid payloads', () => {
  const schema = makeIncomeTaxSchema();
  const { json, omittedCount } = buildScenarioJson(schema, new Map([
    ['year', '2025-26'],
    ['income', '140000'],
    ['client-name', 'Redacted Client'],
  ]));
  assert.equal(omittedCount, 1);
  assert.ok(!json.includes('Redacted Client'));
  const parsed = parseScenarioJson(schema, json);
  assert.equal(parsed.get('year'), '2025-26');
  assert.equal(parsed.get('income'), '140000');

  // Prototype pollution at top level and nested inside inputs
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","__proto__":{"polluted":true},"inputs":{}}'), /forbidden key/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"__proto__":"1"}}'), /forbidden key/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"constructor":"1"}}'), /forbidden key/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"prototype":"1"}}'), /forbidden key/);

  // Excessive nesting
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"a":{"b":{"c":{"d":{"e":1}}}}}}'), /nesting is too deep/);

  // Oversized payload
  assert.throws(() => parseScenarioJson(schema, `{"schemaVersion":1,"calculator":"income-tax","inputs":{"income":"${'1'.repeat(MAX_JSON_BYTES)}"}}`), /under 64 KB/);

  // Invalid Unicode (lone surrogate and NUL)
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"income":"100\uD800"}}'), /invalid characters/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"income":"100\u0000"}}'), /invalid characters/);

  // Unsupported schema version & calculator mismatch
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":2,"calculator":"income-tax","inputs":{}}'), /schema version/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"gst","inputs":{}}'), /different calculator/);

  // Unknown or excluded key
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"unknown":"1"}}'), /Unsupported or excluded field/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"client-name":"Bob"}}'), /Unsupported or excluded field/);

  // Out-of-range numbers MUST be rejected, never silently clamped
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"uncovered":"400"}}'), /exceeds the allowed maximum/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"income":"-5"}}'), /below the allowed minimum/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"income":"NaN"}}'), /Invalid number/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"income":"Infinity"}}'), /Invalid number/);
  assert.throws(() => parseScenarioJson(schema, '{"schemaVersion":1,"calculator":"income-tax","inputs":{"income":"1e500"}}'), /Invalid number/);
});

test('parseShareFragment rejects duplicate parameters, oversized hashes, bad versions and bad options', () => {
  const schema = makeIncomeTaxSchema();
  assert.throws(() => parseShareFragment(schema, '#v=1&calc=income-tax&f.income=90000&f.income=100000'), /duplicate parameter/);
  assert.throws(() => parseShareFragment(schema, '#v=99&calc=income-tax&f.income=90000'), /schema version/);
  assert.throws(() => parseShareFragment(schema, '#v=1&calc=gst&f.amount=100'), /different calculator/);
  assert.throws(() => parseShareFragment(schema, '#v=1&calc=income-tax&f.year=1999-00'), /Unsupported option/);
  assert.throws(() => parseShareFragment(schema, `#v=1&calc=income-tax&f.income=${'9'.repeat(MAX_FRAGMENT_CHARS)}`), /too long/);
  assert.throws(() => parseShareFragment(schema, '#v=1&calc=income-tax&__proto__=1'), /forbidden key/);
  assert.throws(() => parseShareFragment(schema, '#v=1&calc=income-tax&extra=1'), /Unknown share link parameter/);
  assert.throws(() => parseShareFragment(schema, '#v=1&calc=income-tax&f.constructor=1'), /forbidden field/);
  assert.throws(() => parseShareFragment(schema, '#v=1&calc=income-tax&f.income=1%00'), /Invalid characters/);
});

test('cross-field constraints, step alignment, maxLength and ISO calendar date validation', () => {
  assert.equal(isValidIsoDate('2026-02-28'), true);
  assert.equal(isValidIsoDate('2026-02-29'), false);
  assert.equal(isValidIsoDate('2024-02-29'), true);
  for (const bad of ['2026-1-01', '2026-00-01', '2026-13-01', '2026-01-00', '2026-01-32']) {
    assert.equal(isValidIsoDate(bad), false);
  }

  const superSchema = makeSuperProjectionSchema();
  assert.throws(() => parseShareFragment(superSchema, '#v=1&calc=super-projection&f.retire=60',
    new Map([['age', '62']])), /Retirement age must be greater/);
  assert.throws(
    () => parseScenarioJson(superSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'super-projection', inputs: { age: '65', retire: '60' } })),
    /Retirement age must be greater than current age/,
  );
  // Partial import with only age > default retire (67) must also reject.
  assert.throws(
    () => parseScenarioJson(superSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'super-projection', inputs: { age: '70' } })),
    /Retirement age must be greater than current age/,
  );
  // Serialisation must also enforce cross-field constraints.
  assert.throws(
    () => buildShareFragment(superSchema, new Map([['age', '70'], ['retire', '65']])),
    /Retirement age must be greater than current age/,
  );
  assert.throws(
    () => buildScenarioJson(superSchema, new Map([['age', '70'], ['retire', '65']])),
    /Retirement age must be greater than current age/,
  );
  // Step alignment rejects fractional whole-year age and out-of-step monetary values.
  assert.throws(
    () => parseScenarioJson(superSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'super-projection', inputs: { age: '30.5' } })),
    /must align with step 1/,
  );
  const gstSchema = makeGstSchema();
  assert.throws(
    () => parseScenarioJson(gstSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'gst', inputs: { amount: '10.123' } })),
    /must align with step 0\.01/,
  );
  // Exact BigInt decimal step checks: reject sub-cent fractional tail, accept large & trailing-zero decimals.
  assert.throws(
    () => parseScenarioJson(gstSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'gst', inputs: { amount: '10.120000001' } })),
    /must align with step 0\.01/,
  );
  assert.equal(
    parseScenarioJson(gstSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'gst', inputs: { amount: '536880368.80000000' } })).get('amount'),
    '536880368.80000000',
  );
  assert.equal(
    parseScenarioJson(gstSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'gst', inputs: { amount: '999999999.99' } })).get('amount'),
    '999999999.99',
  );
  assert.equal(
    parseScenarioJson(gstSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'gst', inputs: { amount: '10.1000' } })).get('amount'),
    '10.1000',
  );
  // maxLength enforced on numeric-text fields.
  const limitedSchema = {
    calculator: 'limited',
    yearField: null,
    supportedGlobalYears: [],
    fields: new Map([['code', { name: 'code', kind: 'number', min: 0, max: 999999, maxLength: 4, defaultValue: '10', shareable: true }]]),
  };
  assert.throws(
    () => parseScenarioJson(limitedSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'limited', inputs: { code: '12345' } })),
    /too long/,
  );

  const daysSchema = makeBusinessDaysSchema();
  assert.throws(
    () => parseScenarioJson(daysSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'business-days', inputs: { mode: 'count', start: '2026-07-10', end: '2026-07-01' } })),
    /End date must not be before start date/,
  );
  // Partial import supplying only end before default start (2026-12-21) rejects in count mode.
  assert.throws(
    () => parseScenarioJson(daysSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'business-days', inputs: { end: '2026-07-01' } })),
    /End date must not be before start date/,
  );
  // Serialisation also rejects reversed count dates.
  assert.throws(
    () => buildShareFragment(daysSchema, new Map([['mode', 'count'], ['start', '2026-07-10'], ['end', '2026-07-01']])),
    /End date must not be before start date/,
  );
  assert.throws(
    () => parseScenarioJson(daysSchema, JSON.stringify({ schemaVersion: SCENARIO_SCHEMA_VERSION, calculator: 'business-days', inputs: { mode: 'count', start: '2026-02-30', end: '2026-07-01' } })),
    /Invalid date/,
  );
});

test('year review reports coverage for the next 60 days without changing supported periods', () => {
  const review = fileURLToPath(new URL('./income-year-review.mjs', import.meta.url));
  const report = day => JSON.parse(execFileSync(process.execPath, [review, day], { encoding: 'utf8', timeout: 15000 }));
  const boundary = report('2027-05-02');
  assert.equal(boundary.horizon, '2027-07-01');
  assert.equal(boundary.year, '2027-28');
  assert.equal(boundary.sharedYearAvailable, GLOBAL_INCOME_YEARS.includes(boundary.year));
  const rollover = report('2027-07-01');
  assert.equal(rollover.year, boundary.year);
  assert.deepEqual(rollover.reviewYearLists, boundary.reviewYearLists);
  assert.ok(rollover.reviewYearLists.some(item => item.name === 'CHARGE_YEARS'));
  assert.ok(rollover.reviewYearChoices.length > 0);
  assert.ok(rollover.reviewDateLimits.some(item => item.until < rollover.asOf));
  assert.ok(rollover.reviewDateLimits.every(item => item.until < rollover.horizon));
});

test('TO-3 income-year resolution enforces deterministic precedence and embedded isolation', () => {
  // 1. Explicit scenario year wins over localStorage and default
  assert.deepEqual(
    resolveIncomeYear({ supportedYears: ['2025-26', '2026-27', '2024-25'], scenarioYear: '2024-25', storedYear: '2025-26', defaultYear: '2026-27' }),
    { year: '2024-25', source: 'scenario' },
  );

  // 2. Supported persisted localStorage wins over default
  assert.deepEqual(
    resolveIncomeYear({ supportedYears: ['2025-26', '2026-27'], storedYear: '2025-26', defaultYear: '2026-27' }),
    { year: '2025-26', source: 'storage' },
  );

  // 3. Single-year calculator never silently switches to persisted year
  assert.deepEqual(
    resolveIncomeYear({ supportedYears: ['2026-27'], storedYear: '2025-26', defaultYear: '2026-27' }),
    { year: '2026-27', source: 'default' },
  );

  // 4. Embedded calculator ignores persisted global preference
  assert.deepEqual(
    resolveIncomeYear({ supportedYears: ['2025-26', '2026-27'], storedYear: '2025-26', defaultYear: '2026-27', embedded: true }),
    { year: '2026-27', source: 'default' },
  );
});

test('TO-3 storage helpers survive blocked storage and reject corrupted values', () => {
  const blocked = {
    getItem() { throw new Error('SecurityError: storage blocked'); },
    setItem() { throw new Error('QuotaExceededError'); },
  };
  assert.equal(readStoredIncomeYear(blocked), null);
  assert.equal(getSafeLocalStorage({}), null);
  assert.equal(readStoredIncomeYear(null), null);
  assert.equal(writeStoredIncomeYear(blocked, '2025-26'), false);

  const mem = new Map();
  const mockStorage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => { mem.set(k, v); },
  };
  assert.equal(writeStoredIncomeYear(mockStorage, '2019-20'), false);
  assert.equal(writeStoredIncomeYear(mockStorage, '__proto__'), false);
  assert.equal(writeStoredIncomeYear(mockStorage, '2025-26'), true);
  assert.equal(readStoredIncomeYear(mockStorage), '2025-26');

  // Corrupted storage entry is ignored
  mem.set(INCOME_YEAR_STORAGE_KEY, '2018-19');
  assert.equal(readStoredIncomeYear(mockStorage), null);

  // Throwing localStorage property getter is caught safely
  const throwingWin = {};
  Object.defineProperty(throwingWin, 'localStorage', {
    get() { throw new Error('SecurityError: access denied'); },
  });
  assert.equal(getSafeLocalStorage(throwingWin), null);
});

test('a typed number shows a conditional fieldset however it is written, and every served value still shows its own', () => {
  assert.deepEqual(['2', '02', '2.0', '20', '0', '00', '', '21', '-1', 'x'].map((value) => showsFor('1 2 20', value)),
    [true, true, true, true, false, false, false, false, false, false]);
  const folder = new URL('../_includes/calculators/', import.meta.url);
  const lists = readdirSync(folder).flatMap((file) => [...readFileSync(new URL(file, folder), 'utf8') // eslint-disable-line security/detect-non-literal-fs-filename -- the calculator includes this folder lists
    .matchAll(/data-show-values="([^"]*)"/g)].map(([, values]) => values));
  assert.ok(lists.length > 100, String(lists.length));
  for (const values of lists) for (const value of values.split(' ')) assert.equal(showsFor(values, value), true, `${value} in ${values}`);
});
