// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { RECEIPT_YEARS, lumpSumArrears } from './lump-sum-arrears.mjs';
import { fieldError } from './money.mjs';

/** The form's accrual year slots: the 2 that take each recent year's taxable income and adjustments, then the rest. */
const ARREARS_SLOTS = ['latest', 'before', 'earlier-1', 'earlier-2', 'earlier-3', 'earlier-4'];
const ARREARS_FACTS = /** @type {const} */ ([['taxable', 'taxable'], ['gain', 'gain'], ['rebateYearArrears', 'rebate-year'],
  ['earlierRebateArrears', 'earlier-rebate']]);
const percent = (/** @type {number} */ rate) => `${Number((rate * 100).toFixed(2))}%`;

/** How a refusal of 1 accrual year's own entry reads, and the part of its slot to mark. @type {[RegExp, string][]} */
const YEAR_REFUSALS = [[/^(\S+) is (?:not before the year of receipt|given more than once)/, 'year'], [/^Leave out (\S+)’s net capital gain/, 'gain']];

/** Throws an accrual year's refusal with the field to mark. @param {Error} error @param {{year: string, arrears: string}[]} accrual
 * @param {string[]} slots the slot of each accrual year @returns {never} */
function refuseYear(error, accrual, slots) {
  const { message } = error;
  if (/^Enter the arrears that accrued in |: no arrears accrued in it\.$/.test(message)) {
    throw fieldError(message.replace(' in whole dollars, from 0 to 1000000000.', ', in whole dollars.'),
      `${slots.at(accrual.findIndex(({ arrears }) => Number(arrears) === 0))}-arrears`);
  }
  for (const [pattern, part] of YEAR_REFUSALS) {
    const named = pattern.exec(message)?.[1];
    if (named) throw fieldError(message, `${slots.at(accrual.map(({ year }) => year).lastIndexOf(named))}-${part}`);
  }
  const recent = /^Enter (\S+)’s taxable income: /.exec(message);
  if (recent) {
    const slot = String(slots.at(accrual.findIndex(({ year }) => year === recent[1])));
    // Only the 2 latest accrual years' parts of the form take a taxable income.
    if (slot.startsWith('earlier')) {
      throw fieldError(`Enter ${recent[1]} in one of the 2 latest accrual years, with its taxable income: it is a recent accrual year.`, `${slot}-year`);
    }
    throw fieldError(message, `${slot}-taxable`);
  }
  throw error;
}

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const accrual = [];
  /** @type {string[]} */
  const slots = [];
  for (const slot of ARREARS_SLOTS) {
    const field = (/** @type {string} */ name) => value(`${slot}-${name}`).trim();
    // Only the 2 latest accrual years take their own taxable income and rebate facts.
    const facts = slot.startsWith('earlier') ? []
      : ARREARS_FACTS.map(([key, name]) => [key, field(name)]).filter(([, text]) => text !== '');
    if (field('year') === '' && field('arrears') === '' && facts.length === 0) continue;
    if (field('year') === '') throw fieldError('Enter the income year of each accrual year you fill in, such as 2023-24.', `${slot}-year`);
    slots.push(slot);
    accrual.push({ year: field('year'), arrears: field('arrears'), ...Object.fromEntries(facts) });
  }
  const year = value('year');
  let r;
  try {
    r = lumpSumArrears({ year, resident: value('resident') === 'yes',
      otherAmounts: value('other') !== 'no', taxable: value('taxable'), gain: value('gain'),
      accrual });
  } catch (error) {
    refuseYear(/** @type {Error} */ (error), accrual, slots);
  }
  const rows = [['Total arrears amount', aud(r.total)], ['Normal taxable income', aud(r.normal)],
    ['10% of normal taxable income less the arrears', aud(r.tenPercent)]];
  let note = 'No offset: the total arrears amount is less than 10% of normal taxable income less it';
  if (r.met) {
    rows.push([`Tax on arrears in ${year}`, aud(/** @type {number} */ (r.taxOnArrears))],
      ...r.notional.map(({ year: accrued, amount }) => [`Notional tax for ${accrued}`, aud(amount)]));
    if (r.distant) rows.push(['Notional tax for the distant years', aud(r.distant.amount)]);
    rows.push(['Notional tax on arrears', aud(/** @type {number} */ (r.notionalTotal))]);
    const [latest, before] = r.notional;
    const distant = r.distant?.years ?? [];
    const listed = distant.length > 1 ? `${distant.slice(0, -1).join(', ')} and ${distant.at(-1)}` : distant[0];
    note = r.distant && r.rates ? `${distant.length > 1 ? 'The distant years' : 'The distant year'} ${listed} `
      + `${distant.length > 1 ? 'take' : 'takes'} the average rate on recent arrears, `
      + `${percent(r.rates.average)}: ${percent(r.rates.mostRecent)} for ${latest.year} and ${percent(r.rates.secondMostRecent)} `
      + `for ${before.year}` : 'The notional tax is what the arrears would have added to the tax of the years they accrued in';
    if (r.offset === 0) note += '. Nil: the notional tax is not less than the tax on arrears';
  }
  rows.push(['Lump sum payment in arrears tax offset', aud(r.offset)]);
  const accrued = accrual.map((a) => `${a.year} ${aud(Number(a.arrears))}`
    + `${a.taxable === undefined ? '' : ` on taxable income ${aud(Number(a.taxable))}`}`).join(', ');
  return { inputs: `${year}, taxable income ${aud(Number(value('taxable')))}, net capital gain ${aud(Number(value('gain')))}, `
    + `accrual years ${accrued}`, principal: rows.length - 1, rows, note };
}

export const engines = { lumpSumArrears, receiptYears: RECEIPT_YEARS };
