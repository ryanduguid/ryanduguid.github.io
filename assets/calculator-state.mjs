// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Versioned, schema-validated calculator state (fragment # share links and JSON
// scenarios) and global income-year preference persistence. All client figures
// remain on the device: share links encode state in location.hash only, never
// in query strings, and only after explicit user action.

export const SCENARIO_SCHEMA_VERSION = 1;
export const INCOME_YEAR_STORAGE_KEY = 'duguid:income-year';
export const GLOBAL_INCOME_YEARS = Object.freeze(['2025-26', '2026-27']);
export const MAX_JSON_BYTES = 65536;
export const MAX_FRAGMENT_CHARS = 4096;
export const MAX_JSON_DEPTH = 4;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const GLOBAL_YEAR_SET = new Set(GLOBAL_INCOME_YEARS);

// Exclude names, TFNs, ABNs, ACNs, client identifiers and free-text fields from
// shareable state so accidental client PII never enters a share link or export.
const SENSITIVE_NAME_RE = /(?:^|[-_])(tfn|abn|acn|name|client|entity|email|phone|address|supplier|customer|seller|buyer-name|invoice|reference|note|notes|comment|description|source)(?:$|[-_])/i;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const NUMBER_TEXT_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/** @param {string} str */
function isUnsignedDecimal(str) {
  if (!str) return false;
  let seenDot = false;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    if (ch === 46) {
      if (seenDot || i === 0 || i === str.length - 1) return false;
      seenDot = true;
    } else if (ch < 48 || ch > 57) {
      return false;
    }
  }
  return true;
}

// Static literal validators for the structured text patterns used by calculator forms.
/** @type {Map<string, (str: string) => boolean>} */
const ALLOWED_PATTERN_VALIDATORS = new Map([
  ['[A-Za-z]{3}', (str) => /^[A-Za-z]{3}$/.test(str)],
  ['[0-9]{4}-[0-9]{2}', (str) => /^[0-9]{4}-[0-9]{2}$/.test(str)],
  ['\\d+(\\.\\d+)?', isUnsignedDecimal],
]);

/**
 * @typedef {{
 *   name: string,
 *   kind: 'number' | 'radio' | 'select' | 'checkbox' | 'date' | 'text',
 *   min?: number,
 *   max?: number,
 *   step?: number,
 *   minDate?: string,
 *   maxDate?: string,
 *   options?: string[],
 *   pattern?: string,
 *   maxLength?: number,
 *   defaultValue: string | boolean,
 *   shareable: boolean
 * }} FieldSpec
 *
 * @typedef {{
 *   calculator: string,
 *   fields: Map<string, FieldSpec>,
 *   yearField: string | null,
 *   supportedGlobalYears: string[]
 * }} FormSchema
 */

/** @param {string} text */
function hasControlChar(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x08 || code === 0x0B || code === 0x0C || (code >= 0x0E && code <= 0x1F) || code === 0x7F) {
      return true;
    }
  }
  return false;
}

/** @param {string} text */
export function hasInvalidText(text) {
  return typeof text !== 'string' || hasControlChar(text) || LONE_SURROGATE_RE.test(text);
}

/** @param {string} name */
export function isSensitiveFieldName(name) {
  return SENSITIVE_NAME_RE.test(name);
}

/** @param {string} value */
export function isValidIsoDate(value) {
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

/**
 * Checks whether a parsed JSON value contains forbidden prototype keys or
 * exceeds the maximum nesting depth.
 * @param {unknown} value
 * @param {number} [depth]
 */
function assertSafeJsonTree(value, depth = 0) {
  if (depth > MAX_JSON_DEPTH) throw new Error('Scenario nesting is too deep.');
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string' && hasInvalidText(value)) {
      throw new Error('Scenario contains invalid characters.');
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('Scenario contains a non-finite number.');
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) assertSafeJsonTree(item, depth + 1);
    return;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Scenario contains a forbidden key (${key}).`);
    }
    if (hasInvalidText(key)) throw new Error('Scenario contains an invalid key.');
  }
  for (const [, child] of Object.entries(value)) {
    assertSafeJsonTree(child, depth + 1);
  }
}

/**
 * Inspects raw JSON text before JSON.parse to enforce the byte limit, reject
 * invalid characters and catch forbidden prototype keys even if JSON.parse
 * would otherwise drop or shadow them. Ordinary duplicate keys follow standard
 * JSON.parse last-write-wins semantics.
 * @param {string} text
 */
function assertRawJsonSafe(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Scenario file is empty.');
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_JSON_BYTES) throw new Error('Choose a scenario file under 64 KB.');
  if (hasInvalidText(text)) throw new Error('Scenario contains invalid characters.');
  if (/"(?:__proto__|constructor|prototype)"\s*:/.test(text)) {
    throw new Error('Scenario contains a forbidden key.');
  }
}

/**
 * Parses a decimal string (including JS scientific notation such as 1e-6) into
 * an exact { int: bigint, scale: number } where value === int / 10^scale.
 * @param {string} raw
 */
function parseDecimalParts(raw) {
  let s = raw.trim();
  let sign = 1n;
  if (s.startsWith('-')) {
    sign = -1n;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  let exp = 0;
  const eIdx = s.search(/[eE]/);
  if (eIdx !== -1) {
    exp = Number(s.slice(eIdx + 1));
    s = s.slice(0, eIdx);
  }
  const dot = s.indexOf('.');
  const intPart = dot === -1 ? s : s.slice(0, dot);
  const fracPart = dot === -1 ? '' : s.slice(dot + 1);
  const digits = `${intPart}${fracPart}` || '0';
  let scale = fracPart.length - exp;
  let intVal = BigInt(digits) * sign;
  if (scale < 0) {
    intVal *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { int: intVal, scale };
}

/**
 * Checks HTML numeric step alignment relative to the step base (min ?? 0)
 * using exact BigInt decimal arithmetic without floating-point rounding or
 * safe-integer overflow.
 * @param {string} trimmed
 * @param {number} step
 * @param {number | undefined} min
 */
function isStepAligned(trimmed, step, min) {
  const val = parseDecimalParts(trimmed);
  const base = parseDecimalParts(String(min !== undefined ? min : 0));
  const st = parseDecimalParts(String(step));
  if (st.int <= 0n) return false;
  const scale = Math.max(val.scale, base.scale, st.scale);
  const v = val.int * (10n ** BigInt(scale - val.scale));
  const b = base.int * (10n ** BigInt(scale - base.scale));
  const s = st.int * (10n ** BigInt(scale - st.scale));
  return (v - b) % s === 0n;
}

/** @param {FieldSpec} spec @param {string} str */
function validateNumberField(spec, str) {
  const trimmed = str.trim();
  if (trimmed === '') {
    if (spec.defaultValue === '') return '';
    throw new Error(`Missing number for ${spec.name}.`);
  }
  if (spec.maxLength !== undefined && trimmed.length > spec.maxLength) {
    throw new Error(`Value for ${spec.name} is too long.`);
  }
  if (!NUMBER_TEXT_RE.test(trimmed)) {
    throw new Error(`Invalid number for ${spec.name}.`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) throw new Error(`Non-finite number for ${spec.name}.`);
  if (spec.min !== undefined && num < spec.min) {
    throw new Error(`Value for ${spec.name} is below the allowed minimum (${spec.min}).`);
  }
  if (spec.max !== undefined && num > spec.max) {
    throw new Error(`Value for ${spec.name} exceeds the allowed maximum (${spec.max}).`);
  }
  if (spec.step !== undefined && !isStepAligned(trimmed, spec.step, spec.min)) {
    throw new Error(`Value for ${spec.name} must align with step ${spec.step}.`);
  }
  return trimmed;
}

/** @param {FieldSpec} spec @param {string} str */
function validateDateField(spec, str) {
  if (str === '' && spec.defaultValue === '') return '';
  if (!isValidIsoDate(str)) throw new Error(`Invalid date for ${spec.name}.`);
  if (spec.minDate && str < spec.minDate) {
    throw new Error(`Date for ${spec.name} is before ${spec.minDate}.`);
  }
  if (spec.maxDate && str > spec.maxDate) {
    throw new Error(`Date for ${spec.name} is after ${spec.maxDate}.`);
  }
  return str;
}

/**
 * Validates a single field value against its FieldSpec without silent clamping.
 * Returns the canonical string or boolean value, or throws an Error naming the field.
 * @param {FieldSpec} spec
 * @param {unknown} raw
 * @returns {string | boolean}
 */
export function validateFieldValue(spec, raw) {
  if (spec.kind === 'checkbox') {
    if (typeof raw === 'boolean') return raw;
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
    throw new Error(`Invalid boolean value for ${spec.name}.`);
  }
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw new Error(`Invalid value type for ${spec.name}.`);
  }
  const str = String(raw);
  if (hasInvalidText(str)) throw new Error(`Invalid characters in ${spec.name}.`);
  if (spec.kind === 'radio' || spec.kind === 'select') {
    if (!spec.options || !spec.options.includes(str)) {
      throw new Error(`Unsupported option for ${spec.name}.`);
    }
    return str;
  }
  if (spec.kind === 'number') return validateNumberField(spec, str);
  if (spec.kind === 'date') return validateDateField(spec, str);

  if (spec.maxLength !== undefined && str.length > spec.maxLength) {
    throw new Error(`Value for ${spec.name} is too long.`);
  }
  if (spec.pattern && str !== '') {
    const validator = ALLOWED_PATTERN_VALIDATORS.get(spec.pattern);
    if (!validator || !validator(str)) {
      throw new Error(`Value for ${spec.name} does not match the required format.`);
    }
  }
  return str;
}

/**
 * Validates cross-field invariants that single-field range checks cannot catch.
 * @param {string} calculator
 * @param {Map<string, string | boolean>} staged
 */
export function validateCrossFieldConstraints(calculator, staged) {
  if (calculator === 'super-projection') {
    const age = Number(staged.get('age'));
    const retire = Number(staged.get('retire'));
    if (Number.isFinite(age) && Number.isFinite(retire) && retire <= age) {
      throw new Error('Retirement age must be greater than current age.');
    }
  }
  if (calculator === 'business-days') {
    const start = staged.get('start');
    const end = staged.get('end');
    const mode = staged.get('mode');
    if (mode === 'count' && typeof start === 'string' && typeof end === 'string' && start && end && end < start) {
      throw new Error('End date must not be before start date.');
    }
  }
}

/**
 * Builds the effective field map by combining existing/default values with
 * staged updates so partial imports cannot bypass cross-field validation.
 * @param {FormSchema} schema
 * @param {Map<string, string | boolean>} staged
 * @param {Map<string, string | boolean>} [existing]
 */
function buildEffectiveValues(schema, staged, existing) {
  /** @type {Map<string, string | boolean>} */
  const effective = new Map();
  for (const [name, spec] of schema.fields) {
    effective.set(name, existing && existing.has(name) ? /** @type {string | boolean} */ (existing.get(name)) : spec.defaultValue);
  }
  for (const [name, val] of staged) effective.set(name, val);
  return effective;
}

/** @param {HTMLInputElement} el @param {string} name @returns {FieldSpec} */
function extractInputSpec(el, name) {
  const shareable = !el.hasAttribute('data-no-share') && !isSensitiveFieldName(name);
  if (el.type === 'checkbox') {
    return { name, kind: 'checkbox', defaultValue: el.defaultChecked, shareable };
  }
  if (el.type === 'number') {
    const min = el.min !== '' ? Number(el.min) : undefined;
    const max = el.max !== '' ? Number(el.max) : undefined;
    const step = el.step !== '' && el.step !== 'any' ? Number(el.step) : undefined;
    return {
      name,
      kind: 'number',
      min: Number.isFinite(min) ? min : undefined,
      max: Number.isFinite(max) ? max : undefined,
      step: Number.isFinite(step) ? step : undefined,
      defaultValue: el.defaultValue,
      shareable,
    };
  }
  if (el.type === 'date') {
    return {
      name,
      kind: 'date',
      minDate: el.min || undefined,
      maxDate: el.max || undefined,
      defaultValue: el.defaultValue,
      shareable,
    };
  }
  const structured = el.inputMode === 'numeric' || el.inputMode === 'decimal'
    || ALLOWED_PATTERN_VALIDATORS.has(el.pattern);
  const kind = el.inputMode === 'numeric' || el.inputMode === 'decimal'
    ? (el.pattern === '[0-9]{4}-[0-9]{2}' ? 'text' : 'number')
    : 'text';
  return {
    name,
    kind,
    pattern: el.pattern || undefined,
    maxLength: el.maxLength > 0 ? el.maxLength : 200,
    defaultValue: el.defaultValue,
    shareable: structured && shareable,
  };
}

/** @param {Map<string, FieldSpec>} fields */
function findPrimaryYearField(fields) {
  for (const [name, spec] of fields) {
    if ((spec.kind === 'radio' || spec.kind === 'select')
      && (name === 'year' || (name.endsWith('-year') && !name.includes('prior') && !name.includes('other')))) {
      const opts = spec.options ?? [];
      if (GLOBAL_INCOME_YEARS.every((y) => opts.includes(y))) {
        return { yearField: name, supportedGlobalYears: [...GLOBAL_INCOME_YEARS] };
      }
    }
  }
  return { yearField: null, supportedGlobalYears: [] };
}

/**
 * Builds a strict FormSchema directly from a calculator's HTMLFormElement.
 * @param {HTMLFormElement} form
 * @returns {FormSchema}
 */
export function extractFormSchema(form) {
  const calculator = form.dataset.calculator ?? '';
  /** @type {Map<string, FieldSpec>} */
  const fields = new Map();
  /** @type {Map<string, HTMLInputElement[]>} */
  const radioGroups = new Map();

  for (const el of [...form.elements]) {
    const name = el.getAttribute('name');
    if (!name || FORBIDDEN_KEYS.has(name)) continue;
    if (el instanceof HTMLInputElement) {
      if (el.type === 'file' || el.type === 'submit' || el.type === 'button' || el.type === 'reset') continue;
      if (el.type === 'radio') {
        const list = radioGroups.get(name) ?? [];
        list.push(el);
        radioGroups.set(name, list);
      } else {
        fields.set(name, extractInputSpec(el, name));
      }
    } else if (el instanceof HTMLSelectElement) {
      const options = [...el.options].map((opt) => opt.value);
      const defaultOpt = [...el.options].find((opt) => opt.defaultSelected) ?? el.options[0];
      fields.set(name, {
        name,
        kind: 'select',
        options,
        defaultValue: defaultOpt ? defaultOpt.value : '',
        shareable: !isSensitiveFieldName(name),
      });
    }
  }

  for (const [name, radios] of radioGroups) {
    const options = radios.map((r) => r.value);
    const defaultRadio = radios.find((r) => r.defaultChecked) ?? radios[0];
    fields.set(name, {
      name,
      kind: 'radio',
      options,
      defaultValue: defaultRadio ? defaultRadio.value : '',
      shareable: !isSensitiveFieldName(name),
    });
  }

  return { calculator, fields, ...findPrimaryYearField(fields) };
}

/**
 * Serialises validated, shareable inputs into a privacy-preserving URL fragment
 * (never a query string). Returns { fragment, omittedCount }.
 * @param {FormSchema} schema
 * @param {Map<string, string | boolean>} values
 */
export function buildShareFragment(schema, values) {
  const params = new URLSearchParams();
  params.set('v', String(SCENARIO_SCHEMA_VERSION));
  params.set('calc', schema.calculator);
  /** @type {Map<string, string | boolean>} */
  const validatedMap = new Map();
  let omittedCount = 0;

  for (const [name, spec] of schema.fields) {
    if (!spec.shareable) {
      if (values.has(name) && values.get(name) !== spec.defaultValue) omittedCount += 1;
      continue;
    }
    if (!values.has(name)) continue;
    const validated = validateFieldValue(spec, values.get(name));
    validatedMap.set(name, validated);
    params.set(`f.${name}`, typeof validated === 'boolean' ? (validated ? '1' : '0') : validated);
  }

  validateCrossFieldConstraints(schema.calculator, buildEffectiveValues(schema, validatedMap));
  const fragment = `#${params.toString()}`;
  if (fragment.length > MAX_FRAGMENT_CHARS) {
    throw new Error('Scenario is too large for a share link. Use Export JSON instead.');
  }
  return { fragment, omittedCount };
}

/**
 * Parses and strictly validates a URL fragment (#v=1&calc=...&f.name=...).
 * Returns null if the fragment is empty or not a calculator state fragment
 * (e.g. a normal heading anchor like #worked-example).
 * Throws an Error if it IS a state fragment but fails any validation check.
 * @param {FormSchema} schema
 * @param {string} hash
 * @param {Map<string, string | boolean>} [existingValues]
 * @returns {Map<string, string | boolean> | null}
 */
export function parseShareFragment(schema, hash, existingValues) {
  if (typeof hash !== 'string' || !hash.startsWith('#')) return null;
  const raw = hash.slice(1);
  if (!raw || !/(?:^|&)calc=/.test(raw)) return null;
  if (hash.length > MAX_FRAGMENT_CHARS) {
    throw new Error('Share link is too long and was ignored.');
  }
  if (hasInvalidText(raw)) {
    throw new Error('Share link contains invalid characters.');
  }

  // Reject duplicate keys deterministically before trusting URLSearchParams.get.
  const seen = new Set();
  const params = new URLSearchParams(raw);
  for (const [key] of params.entries()) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error('Share link contains a forbidden key.');
    if (seen.has(key)) throw new Error(`Share link contains a duplicate parameter (${key}).`);
    seen.add(key);
  }

  const version = params.get('v');
  if (version !== String(SCENARIO_SCHEMA_VERSION)) {
    throw new Error('Unsupported share link schema version.');
  }
  const calc = params.get('calc');
  if (calc !== schema.calculator) {
    throw new Error('This share link is for a different calculator.');
  }

  /** @type {Map<string, string | boolean>} */
  const staged = new Map();
  for (const [key, val] of params.entries()) {
    if (key === 'v' || key === 'calc') continue;
    if (!key.startsWith('f.')) throw new Error(`Unknown share link parameter (${key}).`);
    const fieldName = key.slice(2);
    if (FORBIDDEN_KEYS.has(fieldName)) throw new Error('Share link contains a forbidden field.');
    const spec = schema.fields.get(fieldName);
    if (!spec || !spec.shareable) {
      throw new Error(`Unsupported or excluded field in share link (${fieldName}).`);
    }
    staged.set(fieldName, validateFieldValue(spec, val));
  }

  validateCrossFieldConstraints(schema.calculator, buildEffectiveValues(schema, staged, existingValues));
  return staged;
}

/**
 * Serialises validated, shareable inputs into a versioned JSON scenario object.
 * @param {FormSchema} schema
 * @param {Map<string, string | boolean>} values
 */
export function buildScenarioJson(schema, values) {
  /** @type {Array<[string, string | boolean]>} */
  const entries = [];
  /** @type {Map<string, string | boolean>} */
  const validatedMap = new Map();
  let omittedCount = 0;

  for (const [name, spec] of schema.fields) {
    if (!spec.shareable) {
      if (values.has(name) && values.get(name) !== spec.defaultValue) omittedCount += 1;
      continue;
    }
    if (!values.has(name)) continue;
    const validated = validateFieldValue(spec, values.get(name));
    validatedMap.set(name, validated);
    entries.push([name, validated]);
  }

  validateCrossFieldConstraints(schema.calculator, buildEffectiveValues(schema, validatedMap));
  return {
    json: JSON.stringify({
      schemaVersion: SCENARIO_SCHEMA_VERSION,
      calculator: schema.calculator,
      inputs: Object.fromEntries(entries),
    }, null, 2),
    omittedCount,
  };
}

/**
 * Parses and strictly validates a versioned JSON scenario string.
 * Atomic: returns a fresh Map only if every check passes; throws otherwise.
 * @param {FormSchema} schema
 * @param {string} text
 * @param {Map<string, string | boolean>} [existingValues]
 * @returns {Map<string, string | boolean>}
 */
export function parseScenarioJson(schema, text, existingValues) {
  assertRawJsonSafe(text);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Scenario file is not valid JSON.');
  }
  assertSafeJsonTree(parsed);

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Scenario file must contain a JSON object.');
  }

  const topKeys = Object.getOwnPropertyNames(parsed);
  for (const k of topKeys) {
    if (k !== 'schemaVersion' && k !== 'calculator' && k !== 'inputs') {
      throw new Error(`Unexpected top-level key in scenario (${k}).`);
    }
  }

  if (parsed.schemaVersion !== SCENARIO_SCHEMA_VERSION) {
    throw new Error('Unsupported scenario schema version.');
  }
  if (parsed.calculator !== schema.calculator) {
    throw new Error('This scenario file is for a different calculator.');
  }
  if (!parsed.inputs || typeof parsed.inputs !== 'object' || Array.isArray(parsed.inputs)) {
    throw new Error('Scenario inputs must be an object.');
  }

  /** @type {Map<string, string | boolean>} */
  const staged = new Map();
  for (const fieldName of Object.getOwnPropertyNames(parsed.inputs)) {
    if (FORBIDDEN_KEYS.has(fieldName)) throw new Error('Scenario contains a forbidden field.');
  }
  for (const [fieldName, rawValue] of Object.entries(parsed.inputs)) {
    const spec = schema.fields.get(fieldName);
    if (!spec || !spec.shareable) {
      throw new Error(`Unsupported or excluded field in scenario (${fieldName}).`);
    }
    staged.set(fieldName, validateFieldValue(spec, rawValue));
  }

  validateCrossFieldConstraints(schema.calculator, buildEffectiveValues(schema, staged, existingValues));
  return staged;
}

/**
 * Deterministic income-year resolution precedence:
 * 1. Valid explicit scenario/share year
 * 2. Supported persisted localStorage preference (if not embedded)
 * 3. Calculator default
 * @param {{
 *   supportedYears: string[],
 *   scenarioYear?: string | null,
 *   storedYear?: string | null,
 *   defaultYear: string,
 *   embedded?: boolean
 * }} opts
 */
export function resolveIncomeYear({ supportedYears, scenarioYear, storedYear, defaultYear, embedded = false }) {
  const supported = new Set(supportedYears);
  if (scenarioYear && supported.has(scenarioYear)) {
    return { year: scenarioYear, source: 'scenario' };
  }
  if (!embedded && storedYear && GLOBAL_YEAR_SET.has(storedYear) && supported.has(storedYear)) {
    return { year: storedYear, source: 'storage' };
  }
  return { year: defaultYear, source: 'default' };
}

/**
 * Returns window.localStorage safely, catching SecurityError if property access
 * itself throws in a restricted browser or iframe context.
 * @param {{ localStorage?: Storage }} [win]
 * @returns {Storage | null}
 */
export function getSafeLocalStorage(win = window) {
  try {
    return win?.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Reads the persisted global income year from storage safely.
 * Returns null if storage is blocked, empty or contains an unsupported value.
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 * @returns {string | null}
 */
export function readStoredIncomeYear(storage) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(INCOME_YEAR_STORAGE_KEY);
    return raw && GLOBAL_YEAR_SET.has(raw) ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Persists a supported global income year to storage safely.
 * Returns true if persisted, false if rejected or storage is blocked.
 * @param {Pick<Storage, 'setItem'> | null | undefined} storage
 * @param {string} year
 * @returns {boolean}
 */
export function writeStoredIncomeYear(storage, year) {
  if (!storage || !GLOBAL_YEAR_SET.has(year)) return false;
  try {
    storage.setItem(INCOME_YEAR_STORAGE_KEY, year);
    return true;
  } catch {
    return false;
  }
}

/**
 * Detects whether the calculator is running inside an embedded context where
 * global site preferences and share/export controls must stay isolated.
 * @param {Window} [win]
 */
export function isEmbeddedContext(win = window) {
  try {
    if (win.self !== win.top) return true;
  } catch {
    return true;
  }
  try {
    const path = win.location?.pathname ?? '';
    if (path.endsWith('/embed/') || path.endsWith('/embed')) return true;
  } catch {
    return true;
  }
  return false;
}

/**
 * Reads current field values from a calculator form into a Map.
 * @param {HTMLFormElement} form
 * @param {FormSchema} schema
 * @returns {Map<string, string | boolean>}
 */
export function readFormValues(form, schema) {
  /** @type {Map<string, string | boolean>} */
  const values = new Map();
  for (const [name, spec] of schema.fields) {
    if (spec.kind === 'radio') {
      const checked = form.querySelector(`input[type="radio"][name="${CSS.escape(name)}"]:checked`);
      if (checked instanceof HTMLInputElement) values.set(name, checked.value);
    } else if (spec.kind === 'checkbox') {
      const box = form.elements.namedItem(name);
      if (box instanceof HTMLInputElement) values.set(name, box.checked);
    } else {
      const el = form.elements.namedItem(name);
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) values.set(name, el.value);
    }
  }
  return values;
}

/**
 * Atomically applies a validated Map of field values to a form, opening any
 * enclosing <details> whose fields received non-default values.
 * @param {HTMLFormElement} form
 * @param {FormSchema} schema
 * @param {Map<string, string | boolean>} staged
 */
export function applyFormValues(form, schema, staged) {
  for (const [name, val] of staged) {
    const spec = schema.fields.get(name);
    if (!spec) continue;
    /** @type {Element | null} */
    let targetEl = null;
    if (spec.kind === 'radio') {
      const radio = form.querySelector(`input[type="radio"][name="${CSS.escape(name)}"][value="${CSS.escape(String(val))}"]`);
      if (radio instanceof HTMLInputElement) {
        radio.checked = true;
        targetEl = radio;
      }
    } else if (spec.kind === 'checkbox') {
      const box = form.elements.namedItem(name);
      if (box instanceof HTMLInputElement) {
        box.checked = Boolean(val);
        targetEl = box;
      }
    } else {
      const el = form.elements.namedItem(name);
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) {
        el.value = String(val);
        targetEl = el;
      }
    }
    if (targetEl && val !== spec.defaultValue) {
      const drawer = targetEl.closest('details');
      if (drawer) drawer.open = true;
    }
  }
}
