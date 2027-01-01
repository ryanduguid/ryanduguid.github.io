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

/**
 * @typedef {{
 *   name: string,
 *   required?: boolean,
 *   label?: string,
 *   kind: 'number' | 'radio' | 'select' | 'checkbox' | 'date' | 'text' | 'rows',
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

// Accounts write a loss as '(1,250.50)', and results here print U+2212 for a minus. A browser drops
// what a number field cannot hold, so either one would arrive as a positive amount. A unit is dropped
// only if the field's label names it: '5 years' is not 5 monthly payments.
/** @param {string} text @param {string} [label] */
export function pastedNumber(text, label = '') {
  if (text.length > 200) return null;
  const last = text.match(/[a-z]{2,}|%/gi)?.at(-1) ?? '';
  const unit = text.trim().endsWith(last) ? last.toLowerCase() : '';
  if (unit && unit !== 'aud' && !label.toLowerCase().replace('dollars and cents', 'dollars').replace(/per ?cent(age)?/g, '%').split(/[^a-z%]+/).includes(unit)) return null;
  const value = text.trim().slice(0, -unit.length || undefined).trim()
    .replace(/^AUD\s*|^AU?(?=\$)/i, '')
    .replace(/\s+/g, ' ').replace(/([-+\u2212\u2013$(]) | (?=\))/g, '$1')
    .replace(/^\$\(/, '($')
    .replace(/^\((.+)\)$/, '-$1')
    .replace(/^(\$?)[-\u2212\u2013]/, '-$1')
    .replace(/^\+(?=[$\d.])/, '');
  const parts = value.replace(/^-?\$?/, '').replace(/^\./, '0.').split('.', 3);
  if (parts.length > 2 || (parts.length === 2 && !/^\d+$/.test(parts[1]))) return null;
  const [first, ...groups] = parts[0].split(',');
  if (!/^\d+$/.test(first) || (groups.length && first.length > 3) || groups.some(group => !/^\d{3}$/.test(group))) return null;
  return value.replace(/[$,]/g, '').replace(/^-?(?=\.)/, '$&0');
}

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
  ['\\d*\\.?\\d+', isUnsignedDecimal],
  ['[0-9.,;$\\s]*', (str) => /^[0-9.,;$\s]*$/.test(str)],
  ['[0-9.\\/\\s\\u00BD\\u2153\\u2154]*', (str) => /^[0-9./\s\u00BD\u2153\u2154]*$/.test(str)],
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
  return typeof text !== 'string' || hasControlChar(text) || /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(text) || LONE_SURROGATE_RE.test(text);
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
  const digits = `${intPart}${fracPart}`;
  let scale = fracPart.length - exp;
  let intVal = BigInt(digits) * sign;
  if (scale < 0) {
    intVal *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { int: intVal, scale };
}

/**
 * Scale bounds and step to the input's exact decimal precision.
 * @param {string} trimmed
 * @param {FieldSpec} spec
 */
function scaledNumbers(trimmed, spec) {
  const parts = [trimmed, spec.min ?? 0, spec.max ?? 0, spec.step ?? 1].map(value => parseDecimalParts(String(value)));
  const scale = Math.max(...parts.map(part => part.scale));
  return parts.map(part => part.int * (10n ** BigInt(scale - part.scale)));
}

/** @param {FieldSpec} spec @param {string} str */
function validateNumberField(spec, str) {
  const trimmed = str.trim();
  if (trimmed === '') {
    if (!spec.required) return '';
    throw new Error(`Missing number for ${spec.name}.`);
  }
  if (spec.maxLength !== undefined && trimmed.length > spec.maxLength) {
    throw new Error(`Value for ${spec.name} is too long.`);
  }
  if (trimmed.length > 200 || !isUnsignedDecimal(trimmed.replace(/^-/, ''))) {
    throw new Error(`Invalid number for ${spec.name}.`);
  }
  const [num, min, max, step] = scaledNumbers(trimmed, spec);
  if (spec.min !== undefined && num < min) {
    throw new Error(`Value for ${spec.name} is below the allowed minimum (${spec.min}).`);
  }
  if (spec.max !== undefined && num > max) {
    throw new Error(`Value for ${spec.name} exceeds the allowed maximum (${spec.max}).`);
  }
  if (spec.step !== undefined && (step <= 0n || (num - min) % step !== 0n)) {
    throw new Error(`Value for ${spec.name} must align with step ${spec.step}.`);
  }
  return trimmed;
}

/** @param {FieldSpec} spec @param {string} str */
function validateDateField(spec, str) {
  if (str === '' && !spec.required) return '';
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
  try {
    return checkValue(spec, raw);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw Object.assign(new Error(error.message.replace(spec.name, () => spec.label || spec.name)), { field: spec.name });
  }
}

/** @param {string} text */
function isRowAmount(text) {
  return isUnsignedDecimal(text) && (!text.includes('.') || text.length - text.indexOf('.') <= 3);
}

// Sharing is available before Calculate. Accept only the documented columns,
// even when a textarea is marked data-share. The engine checks tax eligibility.
/** @param {string} name @param {string} row */
function validRow(name, row) {
  if (name === 'benefits') {
    const cells = row.split('|', 3);
    return cells.length === 2 && isValidIsoDate(cells[0].trim()) && isRowAmount(cells[1].trim().replace(/^[+-]/, ''));
  }
  if (name === 'contributions' || name === 'deductions') {
    const cells = row.split(',', 4).map(cell => cell.trim());
    if (cells.length !== (name === 'contributions' ? 3 : 2)) return false;
    const [date, amount, kind] = cells;
    if (!isRowAmount(amount)) return false;
    if (name === 'contributions') return isValidIsoDate(date) && (kind === 'personal' || kind === 'employer_voluntary');
    return /^\d{4}-\d{2}$/.test(date) && (Number(date.slice(0, 4)) + 1) % 100 === Number(date.slice(-2));
  }
  const cells = row.split(/\s+/, 4);
  const [first, second, third] = cells;
  if (cells.length < 2 || cells.length > 3 || !isRowAmount(second)) return false;
  if (name === 'dated-pay') return cells.length === 3 && isValidIsoDate(first) && isRowAmount(third);
  if (name === 'phi-lines') return cells.length === 3 && /^(30|31|35|36|40|41)$/.test(first) && isRowAmount(third);
  return name === 'zone-dependants' && /^(child|student)$/i.test(first)
    && (cells.length === 2 || (/^\d{1,3}$/.test(third) && Number(third) <= 366));
}

/** @param {FieldSpec} spec @param {unknown} raw */
function checkValue(spec, raw) {
  if (spec.kind === 'checkbox') {
    if (typeof raw === 'boolean') return raw;
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
    throw new Error(`Invalid boolean value for ${spec.name}.`);
  }
  if (typeof raw !== 'string') {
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
  if (spec.kind === 'number' && !spec.pattern) return validateNumberField(spec, str);
  if (spec.kind === 'date') return validateDateField(spec, str);

  if (spec.maxLength !== undefined && str.length > spec.maxLength) {
    throw new Error(`Value for ${spec.name} is too long.`);
  }
  if (spec.required && !str) throw new Error(`Enter a value for ${spec.name}.`);
  if (spec.kind === 'rows') {
    if (spec.required && !str.trim()) throw new Error(`Enter a value for ${spec.name}.`);
    for (const line of str.split(/\r?\n/)) {
      if (line.trim() && !validRow(spec.name, line.trim())) {
        throw new Error(`Value for ${spec.name} does not match the required format.`);
      }
    }
  }
  if (spec.pattern && str !== '') {
    const validator = ALLOWED_PATTERN_VALIDATORS.get(spec.pattern);
    if (!validator || !validator(str)) {
      throw new Error(`Value for ${spec.name} does not match the required format.`);
    }
  }
  return str;
}
