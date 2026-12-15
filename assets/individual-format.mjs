// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

/** @typedef {{inputs: string, rows: string[][], principal: number, callout?: string, note?: string}} Result */

export const RESIDENCY = /** @type {Record<string, string>} */ ({ resident: 'Australian resident', foreign: 'foreign resident',
  'working-holiday': 'working holiday maker', 'part-year': 'Australian resident for part of the year' });
export const NOT_RESIDENT = /** @type {Record<string, string>} */ ({
  foreign: 'A foreign resident gets no low income tax offset and pays no Medicare levy or surcharge',
  'working-holiday': 'Working holiday maker rates apply to all of this taxable income, taken as a foreign resident’s: '
    + 'no low income tax offset and no Medicare levy or surcharge',
  'part-year': 'The Medicare levy surcharge is not worked out for a part-year resident',
});
export const PERIOD = /** @type {Record<string, string>} */ ({ year: 'a year', month: 'a month', fortnight: 'a fortnight', week: 'a week' });
export const whole = (/** @type {number} */ value) => `$${value.toLocaleString('en-AU')}`;
export const cents = (/** @type {number} */ value) => Math.round(value * 100);
export const count = (/** @type {number} */ n, /** @type {string} */ noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
/** A refund or an amount owing, by its sign. @param {number} value @param {(amount: number) => string} aud */
export const settle = (value, aud) => [value < 0 ? 'Amount owing estimate' : 'Refund estimate', aud(Math.abs(value))];
