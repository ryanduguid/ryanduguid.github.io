// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Test helper: the fields a calculator form opens with, as the browser reads them.

/** Year radio data sent to the allocation engine, independent of attribute order. */
export function allocationYears(form) {
  const years = {};
  for (const [tag] of form.matchAll(/<input\b[^>]*>/g)) {
    const attrs = Object.fromEntries([...tag.matchAll(/\s([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]));
    if (attrs.name !== 'year') continue;
    const { value, 'data-scale': scale, 'data-base-rate': baseRate, 'data-company-rate': companyRate } = attrs;
    if (!value || !scale || !baseRate || !companyRate) throw new Error(`Incomplete PCG year input: ${tag}`);
    years[value] = { scale, baseRate, companyRate };
  }
  if (!Object.keys(years).length) throw new Error('No PCG year inputs found');
  return years;
}

/** Each input's value (a radio only when checked), each textarea's text and each select's selected
 * or first option, from the text of an `_includes/calculators/` form. @param {string} form */
export const openingFields = (form) => {
  /** @type {Map<string, string>} */
  const fields = new Map();
  for (const [tag] of form.matchAll(/<input\b[^>]*>/g)) {
    const name = tag.match(/\bname="([^"]+)"/)?.[1];
    if (name && /\btype="radio"/.test(tag) && !/\bchecked\b/.test(tag)) continue;
    if (name) fields.set(name, tag.match(/\bvalue="([^"]*)"/)?.[1] ?? '');
  }
  for (const [, name, text] of form.matchAll(/<textarea\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g)) fields.set(name, text);
  for (const [, name, body] of form.matchAll(/<select\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    if (fields.has(name)) continue;
    const options = [...body.matchAll(/<option\b([^>]*)>/g)].map(([, attributes]) => attributes);
    fields.set(name, (options.find((a) => /\bselected\b/.test(a)) ?? options[0])?.match(/\bvalue="([^"]*)"/)?.[1] ?? '');
  }
  return fields;
};

/** A form value reader over the opening fields with `changes`, refusing a name the form lacks.
 * @param {string} form @param {Record<string, string>} [changes] */
export const formReader = (form, changes = {}) => {
  const fields = new Map([...openingFields(form), ...Object.entries(changes)]);
  return (/** @type {string} */ name) => {
    if (!fields.has(name)) throw new Error(`The form has no field named ${name}`);
    return /** @type {string} */ (fields.get(name));
  };
};

/** Read an `_includes/calculators/<name>.html` fragment, expanding any nested calculator includes.
 * @param {string} name @param {(path: string) => string} read */
export const readCalculatorInclude = (name, read) => read(`_includes/calculators/${name}.html`)
  .replace(/\{%\s*include\s+(calculators\/[a-z0-9-]+\.html)(?:%\}|\s[^%]*%\})/g, (_, rel) => read(`_includes/${rel}`));

/** Money as the pages write it. @param {number} value */
export const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });

/** Run a calculation and return its refusal code, or `'computed'` when it succeeds.
 * @param {() => unknown} run */
export const code = (run) => {
  try {
    run();
  } catch (error) {
    return error.code;
  }
  return 'computed';
};
