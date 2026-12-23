// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Each calculator opens on a filled-in example. Once a visitor changes part of it, this lists the
// example figures still in the form, so the result can name what they did not enter.

const FIGURES = new Set(['number', 'date', 'rows']);

// Unlike isMoneyField in field-errors.mjs, a '$' in the label is not enough: a rate may be 'for A$1' or 'per $100'.
const isMoney = (control, label) => control.dataset.money !== undefined || /\bAUD\b|\bdollars(?: and cents)?(?:\)|$)/.test(label);
const isPercent = label => /[(,] ?(?:%|per cent)/.test(label);

/** A label without its unit or, for pasted rows, its column guide. */
function fullName(control, label, kind) {
  if (kind === 'rows') return label.split(/: | \(/, 1)[0];
  return isMoney(control, label) || isPercent(label) ? label.split(' (', 1)[0] : label.replace(' (optional)', '');
}

/** The first clause of a name, where that still says what the field is. @param {string} name */
function shortName(name) {
  const [clause] = name.split(', ', 1);
  const openBracket = clause.lastIndexOf('(') > clause.lastIndexOf(')');
  return clause.length < 12 || clause.includes(':') || openBracket ? name : clause;
}

/** A control's value as the result writes it: $27,000, 7.5%, a date or a count of pasted lines. */
function figure(control, label, kind, { aud, calendarDate }) {
  const { value } = control;
  if (kind === 'rows') {
    const lines = value.trim().split('\n').length;
    return `${lines} line${lines === 1 ? '' : 's'}`;
  }
  if (kind === 'date') return calendarDate(value);
  if (isMoney(control, label)) return aud(Number(value)).replace(/\.00$/, '');
  return isPercent(label) ? `${value}%` : value;
}

/** The legend or heading over a field whose label repeats on the form, such as 'Loan 2'. */
function groupName(form, control) {
  const heading = control.closest('fieldset fieldset')?.querySelector('legend')
    ?? [...form.querySelectorAll('h2, h3')].findLast(node => node.compareDocumentPosition(control) & 4); // DOCUMENT_POSITION_FOLLOWING
  return heading ? `${heading.textContent.trim().replace(/ \(optional\)$/, '')}: ` : '';
}

// A value marked data-default is one the page sets out as its default, or one that changes nothing
// whilst the field the marker names is blank or 0.
const isDefault = (form, { dataset }) => dataset.default !== undefined
  && !(dataset.default && Number(form.elements.namedItem(dataset.default).value));

const isEdited = (control, spec) => control.type === 'radio' || control.type === 'checkbox'
  ? control.checked !== control.defaultChecked
  : control.value !== spec.defaultValue;

/**
 * Lists the fields in use that still hold a non-zero example value, or nothing while the whole form
 * is the example. No 2 share a name. `canBeZero` marks a dollar amount whose own limits allow 0.
 * @param {HTMLFormElement} form
 * @param {import('./calculator-state.mjs').FormSchema} schema
 * @param {{ yearFromStorage: boolean, aud: (value: number) => string, calendarDate: (value: string) => string }} options
 *   yearFromStorage: the income year came from this device's saved choice, not an edit here.
 */
export function exampleValues(form, schema, { yearFromStorage, ...format }) {
  const controls = [...form.elements].filter(control => schema.fields.has(control.name));
  const edited = controls.some(control => !(yearFromStorage && control.name === schema.yearField)
    && isEdited(control, schema.fields.get(control.name)));
  if (!edited) return [];
  const figures = controls.map(control => ({ control, ...schema.fields.get(control.name) })).filter(({ kind }) => FIGURES.has(kind))
    .map(({ control, kind, label = control.name, min }) => {
      const long = fullName(control, label, kind);
      const short = shortName(long);
      const group = groupName(form, control);
      return { control, kind, label, min, names: [short, long, group + short, group + long] };
    });
  // The shortest name no other figure shares; fields alike in label and group are numbered.
  const nameOf = ({ control, names }) => names.find((name, i) => figures.filter(other => other.names.at(i) === name).length === 1)
    ?? `${names[3]} (${figures.filter(other => other.names[3] === names[3]).findIndex(other => other.control === control) + 1})`;
  return figures.filter(({ control }) => !isDefault(form, control)
    && control.value === control.defaultValue && Number(control.value) !== 0
    && !control.matches(':disabled') && !control.closest('[hidden]'))
    .map(item => {
      const { control, kind, label, min } = item;
      return { control, text: `${nameOf(item)} ${figure(control, label, kind, format)}`, canBeZero: kind === 'number' && min <= 0 && isMoney(control, label) };
    });
}
