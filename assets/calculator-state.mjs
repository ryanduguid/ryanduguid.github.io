// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Versioned, schema-validated calculator state (fragment # share links and JSON
// scenarios) and global income-year preference persistence. All client figures
// remain on the device: share links encode state in location.hash only, never
// in query strings, and only after explicit user action.

import {
  ALLOWED_PATTERN_VALIDATORS,
  FORBIDDEN_KEYS,
  MAX_JSON_BYTES,
  MAX_JSON_DEPTH,
  assertRawJsonSafe,
  assertSafeJsonTree,
  hasInvalidText,
  isSensitiveFieldName,
  isValidIsoDate,
  pastedNumber,
  validateFieldValue,
} from './calculator-state-validate.mjs';

export {
  MAX_JSON_BYTES,
  MAX_JSON_DEPTH,
  hasInvalidText,
  isSensitiveFieldName,
  isValidIsoDate,
  validateFieldValue,
};

export const SCENARIO_SCHEMA_VERSION = 1;
export const INCOME_YEAR_STORAGE_KEY = 'duguid:income-year';
export const GLOBAL_INCOME_YEARS = Object.freeze(['2025-26', '2026-27']);
export const MAX_FRAGMENT_CHARS = 4096;

const GLOBAL_YEAR_SET = new Set(GLOBAL_INCOME_YEARS);

/**
 * @typedef {import('./calculator-state-validate.mjs').FieldSpec} FieldSpec
 * @typedef {{
 *   calculator: string,
 *   fields: Map<string, FieldSpec>,
 *   yearField: string | null,
 *   supportedGlobalYears: string[]
 * }} FormSchema
 */

/**
 * Validates cross-field invariants that single-field range checks cannot catch.
 * @param {string} calculator
 * @param {Map<string, string | boolean>} staged
 */
function validateCrossFieldConstraints(calculator, staged) {
  if (calculator === 'super-projection') {
    const age = Number(staged.get('age'));
    const retire = Number(staged.get('retire'));
    if (Number.isFinite(age) && Number.isFinite(retire) && retire <= age) {
      throw Object.assign(new Error('Retirement age must be greater than current age.'), { field: 'retire' });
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
  const shareable = !el.hasAttribute('data-no-share');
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
  const numeric = el.inputMode === 'numeric' || el.inputMode === 'decimal' || el.hasAttribute('data-decimal');
  const structured = numeric || ALLOWED_PATTERN_VALIDATORS.has(el.pattern);
  const kind = numeric
    ? (el.pattern === '[0-9]{4}-[0-9]{2}' ? 'text' : 'number')
    : 'text';
  return {
    name,
    kind,
    pattern: el.pattern || undefined,
    maxLength: el.maxLength > 0 ? el.maxLength : 200,
    defaultValue: el.defaultValue,
    shareable: structured && shareable && !isSensitiveFieldName(name),
  };
}

/** @param {Map<string, FieldSpec>} fields */
function findPrimaryYearField(fields) {
  let candidate = null;
  for (const [name, spec] of fields) {
    if ((spec.kind === 'radio' || spec.kind === 'select')
      && (name === 'year' || (name.endsWith('-year') && !name.includes('prior') && !name.includes('other')))) {
      // Both extraction paths supply options, even for an empty select.
      const opts = /** @type {string[]} */ (spec.options);
      const supportedGlobalYears = GLOBAL_INCOME_YEARS.filter(year => opts.includes(year));
      if (supportedGlobalYears.length) {
        const match = { yearField: name, supportedGlobalYears };
        // A year for an optional calculation must not displace the main income year.
        if (name === 'year') return match;
        if (!candidate || supportedGlobalYears.length > candidate.supportedGlobalYears.length) candidate = match;
      }
    }
  }
  return candidate ?? { yearField: null, supportedGlobalYears: [] };
}

/** @param {HTMLSelectElement} el @param {string} name @returns {FieldSpec} */
function extractSelectSpec(el, name) {
  const options = [...el.options];
  const defaultOpt = options.find(opt => opt.defaultSelected) ?? options[0];
  return {
    name, kind: 'select', options: options.map(opt => opt.value),
    defaultValue: defaultOpt ? defaultOpt.value : '',
    shareable: !el.hasAttribute('data-no-share'),
  };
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
    } else if (el instanceof HTMLTextAreaElement) {
      fields.set(name, {
        name, kind: 'rows', defaultValue: el.defaultValue,
        maxLength: el.maxLength > 0 ? el.maxLength : MAX_JSON_BYTES,
        shareable: el.hasAttribute('data-share') && !el.hasAttribute('data-no-share') && !isSensitiveFieldName(name),
      });
    } else if (el instanceof HTMLSelectElement) {
      fields.set(name, extractSelectSpec(el, name));
    }
  }

  for (const [name, radios] of radioGroups) {
    const options = radios.map((r) => r.value);
    const defaultRadio = radios.find((r) => r.defaultChecked) ?? radios[0];
    fields.set(name, {
      name,
      kind: 'radio',
      options,
      defaultValue: defaultRadio.value,
      shareable: !radios.some(r => r.hasAttribute('data-no-share')),
    });
  }

  for (const [name, spec] of fields) {
    const control = form.elements.namedItem(name);
    if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) {
      spec.label = control.labels?.[0]?.firstChild?.textContent?.trim() || name;
      // The form checks conditional requirements when their branch is active.
      spec.required = control.required && !control.closest('[data-show-field], [data-solve]');
    }
    if (spec.kind === 'date' && /(?:^|[-_])(?:born|dob|birth|birthdate)(?:$|[-_])/i.test(name)) spec.shareable = false;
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
    if (seen.has(key)) throw new Error('Share link contains a duplicate parameter.');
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
    if (!key.startsWith('f.')) throw new Error('Unknown share link parameter.');
    const fieldName = key.slice(2);
    if (FORBIDDEN_KEYS.has(fieldName)) throw new Error('Share link contains a forbidden field.');
    const spec = schema.fields.get(fieldName);
    if (!spec || !spec.shareable) {
      throw new Error('Unsupported or excluded field in share link.');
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
  const json = JSON.stringify({
    schemaVersion: SCENARIO_SCHEMA_VERSION,
    calculator: schema.calculator,
    inputs: Object.fromEntries(entries),
  }, null, 2);
  assertRawJsonSafe(json);
  return { json, omittedCount };
}

/**
 * Parses and strictly validates a versioned JSON scenario string.
 * Atomic: returns a fresh Map only if every check passes; throws otherwise.
 * @param {FormSchema} schema
 * @param {string} text
 * @returns {Map<string, string | boolean>}
 */
export function parseScenarioJson(schema, text) {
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
      throw new Error('Unexpected top-level key in scenario.');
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
  // assertSafeJsonTree has already checked every decoded key, including inputs.
  for (const [fieldName, rawValue] of Object.entries(parsed.inputs)) {
    const spec = schema.fields.get(fieldName);
    if (!spec || !spec.shareable) {
      throw new Error('Unsupported or excluded field in scenario.');
    }
    staged.set(fieldName, validateFieldValue(spec, rawValue));
  }

  validateCrossFieldConstraints(schema.calculator, buildEffectiveValues(schema, staged));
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
 * Whether a field's value is one of the space-separated values that show a conditional fieldset. A typed number is
 * compared as the number it is, so 02 shows what 2 shows.
 * @param {string} showValues @param {string} value
 */
export const showsFor = (showValues, value) => showValues.split(' ')
  .includes(value !== '' && Number.isFinite(Number(value)) ? String(Number(value)) : value);

/** @param {FieldSpec} spec @param {string} value */
function isValidValue(spec, value) {
  try {
    validateFieldValue(spec, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * A control's value, with the 0 that a typed '.5' leaves out and the calculators need, and 1e5 in digits.
 * @param {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement} control
 */
export function typedValue(control) {
  const { inputMode, type, value } = control;
  // A number field accepts 1e5, and only some calculators read it.
  if (type === 'number' && /e/i.test(value)) return String(Number(value));
  return type === 'number' || inputMode === 'decimal' || control.pattern ? value.replace(/^-?(?=\.)/, '$&0') : value;
}

/**
 * Reads current field values from a calculator form into a Map. A field out of use is left out if it holds pasted rows,
 * or a value its limits refuse: neither the calculation nor the visitor sees it, so it must not stop a link or file.
 * A form marked data-share-shown leaves out every field of a set that is not on show.
 * @param {HTMLFormElement} form
 * @param {FormSchema} schema
 * @returns {Map<string, string | boolean>}
 */
export function readFormValues(form, schema) {
  /** @type {Map<string, string | boolean>} */
  const values = new Map();
  const unused = form.dataset.shareShown === undefined ? null
    : new Set([...form.querySelectorAll('[data-show-field][hidden] [name]')].map(el => el.getAttribute('name')));
  for (const [name, spec] of schema.fields) {
    if (unused?.has(name)) continue;
    if (spec.kind === 'radio') {
      const checked = form.querySelector(`input[type="radio"][name="${CSS.escape(name)}"]:checked`);
      if (checked instanceof HTMLInputElement) values.set(name, checked.value);
    } else if (spec.kind === 'checkbox') {
      const box = form.elements.namedItem(name);
      if (box instanceof HTMLInputElement) values.set(name, box.checked);
    } else {
      const el = form.elements.namedItem(name);
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue;
      if (el.closest(':disabled, [hidden]') && (el instanceof HTMLTextAreaElement || !isValidValue(spec, el.value))) continue;
      const typed = typedValue(el);
      // '$140,000' works in a calculation, so a link or file takes it as 140000.
      values.set(name, spec.kind === 'number' ? pastedNumber(typed) ?? typed : typed);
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
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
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
