// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Inline field errors shared by the Coal LSL calculator and the business
// calculators: one message in the site's own words beside the field that
// failed, announced through role="alert" and linked with aria-describedby.
// Served as an external module so every page can run under a script-src
// 'self' Content Security Policy with no inline script.

let generatedFieldId = 0;

export function ensureControlId(control) {
  if (!control.id) {
    generatedFieldId += 1;
    control.id = `calculator-field-${generatedFieldId}`;
  }
  return control.id;
}

export function describedByTokens(control) {
  return new Set((control.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
}

// A decimal keypad also appears on percentages, months and hours.
export function isMoneyField(control) {
  return control.getAttribute('data-money') !== null || /\bAUD\b|\$/.test(control.labels?.[0]?.textContent ?? '');
}

// Accounts write a loss as '(1,250.50)', and results here print U+2212 for a minus. A browser drops
// what a number field cannot hold, so either one would arrive as a positive amount. A unit is dropped
// only if the field's label names it: '5 years' is not 5 monthly payments.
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

/** Reads a pasted figure as written. A number field that cannot hold it says so; a text field takes the text. */
export function watchPastedNumbers(form) {
  form.addEventListener('paste', event => {
    const control = event.target;
    if (!control.matches('input[type="number"], input[inputmode="decimal"], input[data-decimal], input[data-money]')) return;
    const text = event.clipboardData?.getData('text/plain').trim();
    if (!text || (/^[+-]?[\d.]+$/.test(text) && text.indexOf('.') === text.lastIndexOf('.'))) return;
    // A text field may take a fraction or a term in other units, so it keeps any unit for its form to refuse.
    const digits = pastedNumber(text, control.type === 'number' ? control.labels?.[0]?.textContent : undefined);
    if (digits === null && control.type !== 'number') return;
    event.preventDefault();
    if (digits === null) {
      showFieldError(control, `Not pasted${control.value && `, so this is still ${control.value}`}. Enter a number using digits only.`);
      return;
    }
    control.value = digits;
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Opens a phone's number pad for each number field that takes no minus sign, which the pad may lack. */
export function showKeypads(form) {
  for (const control of form.elements) {
    if (control.type !== 'number' || control.inputMode || !(Number.parseFloat(control.min) >= 0)) continue;
    control.inputMode = Number.isInteger(Number(control.step)) ? 'numeric' : 'decimal';
  }
}

// A browser without date or month inputs reports type 'text' for them, so the
// attribute decides, and the ISO value is then range-checked below.
const CALENDAR_VALUES = { date: /^\d{4}-\d{2}-\d{2}$/, month: /^\d{4}-\d{2}$/ };

function calendarType(control) {
  return Object.keys(CALENDAR_VALUES).find(
    (type) => control.type === type || control.getAttribute('type') === type
  );
}

// A year is written without a thousands comma.
const isYear = ({ min, max }) => Number(min) >= 1900 && max !== '' && Number(max) <= 2100;

function formatBound(control, bound) {
  const calendar = calendarType(control);
  if (calendar) {
    const [year, month, day = 1] = bound.split('-').map(Number);
    const parts = calendar === 'date' ? { day: 'numeric' } : {};
    return new Date(year, month - 1, day).toLocaleDateString('en-AU', {
      ...parts, month: 'long', year: 'numeric',
    });
  }
  if (isYear(control)) return bound;
  const value = Number(bound);
  if (isMoneyField(control)) {
    return value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  }
  return value.toLocaleString('en-AU', { maximumFractionDigits: 15 });
}

// Dates, months and years read "or later" and "or earlier"; amounts read "or more" and "or less".
function rangeMessage(control, bound, direction) {
  const dateWords = { min: 'later', max: 'earlier' };
  const numberWords = { min: 'more', max: 'less' };
  const word = (calendarType(control) || isYear(control) ? dateWords : numberWords)[direction];
  return `Enter ${formatBound(control, bound)} or ${word}.`;
}

// A browser without date or month inputs enforces neither min nor max, so an ISO
// value is compared with the attributes here as well. Returns 'min', 'max' or null.
function dateOutOfRange(control) {
  const calendar = calendarType(control);
  if (!calendar || !CALENDAR_VALUES[calendar].test(control.value)) return null;
  if (control.min && control.value < control.min) return 'min';
  if (control.max && control.value > control.max) return 'max';
  return null;
}

// The browser's own text is locale-dependent and says "select" for a typed
// field, so each validity state maps to the page's wording instead.
export function fieldErrorMessage(control) {
  const validity = control.validity;
  // Firefox keeps a typed '85,000' on screen and reports it as missing too.
  if (validity.badInput) return 'Enter a number using digits only.';
  if (validity.valueMissing) {
    const calendar = calendarType(control);
    if (calendar) return `Enter a ${calendar}.`;
    if (control.type === 'number' || control.inputMode === 'decimal' || isMoneyField(control)) return 'Enter an amount.';
    if (control.type === 'radio') return 'Choose an option.';
    return control.type.startsWith('select') ? 'Choose an option.' : 'Enter a value.';
  }
  if (validity.patternMismatch) {
    if (control.pattern === '[0-9]{4}-[0-9]{2}') return 'Enter an income year such as 2026-27.';
    if (control.pattern === '[A-Za-z]{3}') return 'Enter a 3-letter code.';
    return control.title || 'Use the format shown beside this field.';
  }
  if (validity.tooLong) return `Use at most ${control.maxLength} characters.`;
  if (validity.tooShort) return `Use at least ${control.minLength} characters.`;
  const dateRange = dateOutOfRange(control);
  if (validity.rangeUnderflow || dateRange === 'min') return rangeMessage(control, control.min, 'min');
  if (validity.rangeOverflow || dateRange === 'max') return rangeMessage(control, control.max, 'max');
  if (validity.stepMismatch) {
    if (Number(control.step) === 1) return 'Enter a whole number.';
    // A step of 0.01 or .0001 limits decimal places; say how many in words.
    const places = /^0?\.(0*1)$/.exec(control.step)?.[1].length;
    const words = ['', 'one', 'two', 'three', 'four'];
    if (places === 1) return 'Use no more than one decimal place.';
    if (places) return `Use no more than ${words[places] ?? places} decimal places.`;
    return `Use a multiple of ${control.step}.`;
  }
  return control.validationMessage;
}

export function clearFieldError(control) {
  const id = `${ensureControlId(control)}-error`;
  document.getElementById(id)?.remove();
  control.removeAttribute('aria-invalid');
  const tokens = describedByTokens(control);
  tokens.delete(id);
  if (tokens.size) control.setAttribute('aria-describedby', [...tokens].join(' '));
  else control.removeAttribute('aria-describedby');
}

export function showFieldError(control, text = fieldErrorMessage(control), announce = true) {
  clearFieldError(control);
  const id = `${ensureControlId(control)}-error`;
  const message = document.createElement('p');
  message.id = id;
  message.className = 'field-error';
  if (announce) message.setAttribute('role', 'alert');
  message.textContent = text;
  let anchor = control.closest('label') || control;
  // After every field on the same row, so the message moves none of them.
  const top = anchor.offsetTop;
  for (let next = anchor.nextElementSibling; next && (!next.offsetHeight || next.offsetTop === top || next.className === 'field-error'); next = next.nextElementSibling) anchor = next;
  anchor.insertAdjacentElement('afterend', message);
  control.setAttribute('aria-invalid', 'true');
  const tokens = describedByTokens(control);
  tokens.add(id);
  control.setAttribute('aria-describedby', [...tokens].join(' '));
}

// Mark every invalid field but announce and focus only the first. An earlier refusal goes: another
// field may have settled it.
export function reportFirstInvalid(form) {
  for (const control of form.querySelectorAll('[aria-invalid]')) clearFieldError(control);
  let first;
  const radioGroups = new Set();
  for (const control of form.elements) {
    if (!control.willValidate || (control.validity.valid && dateOutOfRange(control) === null)) continue;
    if (control.type === 'radio') {
      if (radioGroups.has(control.name)) continue;
      radioGroups.add(control.name);
    }
    showFieldError(control, fieldErrorMessage(control), !first);
    first ??= control;
  }
  if (!first) return true;
  for (const drawer of form.querySelectorAll('details')) if (drawer.contains(first)) drawer.open = true;
  first.focus();
  return false;
}
