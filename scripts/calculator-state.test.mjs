// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GLOBAL_INCOME_YEARS,
  INCOME_YEAR_STORAGE_KEY,
  MAX_FRAGMENT_CHARS,
  MAX_JSON_BYTES,
  SCENARIO_SCHEMA_VERSION,
  buildScenarioJson,
  buildShareFragment,
  getSafeLocalStorage,
  isSensitiveFieldName,
  isValidIsoDate,
  parseScenarioJson,
  parseShareFragment,
  readStoredIncomeYear,
  resolveIncomeYear,
  writeStoredIncomeYear,
} from '../assets/calculator-state.mjs';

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
});

test('cross-field constraints, step alignment, maxLength and ISO calendar date validation', () => {
  assert.equal(isValidIsoDate('2026-02-28'), true);
  assert.equal(isValidIsoDate('2026-02-29'), false);
  assert.equal(isValidIsoDate('2024-02-29'), true);

  const superSchema = makeSuperProjectionSchema();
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
