// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Low-level validation, exact BigInt decimal step alignment and JSON safety
// helpers for calculator scenario state (imported by calculator-state.mjs).

export const MAX_JSON_BYTES = 65536;
export const MAX_JSON_DEPTH = 4;

export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Exclude names, TFNs, ABNs, ACNs, client identifiers and free-text fields from
// shareable state so accidental client PII never enters a share link or export.
const SENSITIVE_NAME_RE = /(?:^|[-_])(tfn|abn|acn|name|client|entity|email|phone|address|supplier|customer|seller|buyer-name|invoice|reference|note|notes|comment|description|source)(?:$|[-_])/i;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const NUMBER_TEXT_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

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
 */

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
export const ALLOWED_PATTERN_VALIDATORS = new Map([
  ['[A-Za-z]{3}', (str) => /^[A-Za-z]{3}$/.test(str)],
  ['[0-9]{4}-[0-9]{2}', (str) => /^[0-9]{4}-[0-9]{2}$/.test(str)],
  ['\\d+(\\.\\d+)?', isUnsignedDecimal],
]);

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
export function assertSafeJsonTree(value, depth = 0) {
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
export function assertRawJsonSafe(text) {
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
