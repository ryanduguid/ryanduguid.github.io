// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { DIVISION_293_YEARS, division293Tax } from './division-293.mjs';

/** How each refusal that 1 entry answers starts, and the form's field to mark. */
const FIELD_REFUSALS = [['From 2024-25 nobody under 60', 'lump-sum'], ['The zero-rate lump sum', 'lump-sum'], ['Super for the June 2026 quarter', 'june-quarter']];

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const balanceUnder = value('balance-under') === 'yes';
  const juneQuarter = value('year') === '2026-27' ? value('june-quarter').trim() : '';
  const input = { year: value('year'), interests: value('interests'), taxable: value('taxable'),
    fringe: value('fringe'), losses: value('losses'), trust: value('trust'), fhss: value('fhss'), lumpSum: value('lump-sum'),
    concessional: value('concessional'), juneQuarter, unused: value('unused'), balanceUnder };
  let r;
  try {
    r = division293Tax(input);
  } catch (error) {
    const refused = /** @type {Error & { field?: string }} */ (error);
    refused.field ??= FIELD_REFUSALS.find(([start]) => refused.message.startsWith(start))?.[1];
    throw refused;
  }
  const rows = [['Division 293 income: income for surcharge purposes less reportable super contributions', aud(r.income)],
    ['Concessional contributions', aud(r.concessional)], [`Concessional contributions cap for ${r.year}`, aud(r.cap)]];
  if (r.disregarded !== undefined) rows.push(['June 2026 quarter super left out of the cap', aud(r.disregarded)]);
  if (r.carried) rows.push(['Unused cap carried forward that raises it', aud(r.carried)]);
  rows.push(['Excess concessional contributions', aud(r.excess)], ['Low tax contributions: the contributions less the excess', aud(r.low)],
    ['Division 293 income plus low tax contributions', aud(r.combined)], ['Amount over the $250,000 threshold', aud(r.over)],
    ['Taxable contributions: the lesser of the low tax contributions and that amount', aud(r.taxable)],
    ['Division 293 tax at 15%', aud(r.tax)]);
  const principal = rows.length - 1;
  if (r.room) rows.push(['Room left under the $250,000 threshold', aud(r.room)]);
  const notes = [];
  if (r.excess) {
    notes.push(`The ${aud(r.excess)} excess is not taxed here: it is in your assessable income instead (section 291-15), `
      + 'so the taxable income entered should include it');
    if (r.year === '2026-27' && juneQuarter === '') {
      notes.push('If an employer paid super for the June 2026 quarter between 1 and 28 July 2026, enter it: some of it may not be an excess');
    }
  }
  if (!balanceUnder && Number(value('unused')) > 0 && r.concessional > r.cap) {
    notes.push('Unused cap does not carry forward with a total super balance of $500,000 or more just before the year');
  }
  if (r.tax) notes.push('The ATO assesses it on a separate notice, payable 21 days after it is given (section 293-65)');
  if (r.disregarded) {
    notes.push(`The ${aud(r.disregarded)} left out of the cap (section 291-25 of the Income Tax (Transitional Provisions) Act 1997) is not an excess, `
      + 'and Division 293 still counts it because the fund is taxed on it (section 293-30)');
  }
  const amount = (/** @type {string} */ name) => aud(Number(value(name)));
  return { inputs: `${r.year}, accumulation interests only, taxable income ${amount('taxable')}, reportable fringe benefits `
    + `${amount('fringe')}, total net investment loss ${amount('losses')}, family trust distribution tax income ${amount('trust')}, `
    + `assessable FHSS released amount ${amount('fhss')}, zero-rate super lump sum ${amount('lump-sum')}, concessional `
    + `contributions ${amount('concessional')}${juneQuarter === '' ? '' : `, June 2026 quarter super paid in July ${aud(Number(juneQuarter))}`}, unused cap carried forward ${amount('unused')}`
    + `${Number(value('unused')) > 0 ? `, total super balance ${balanceUnder ? 'under $500,000' : '$500,000 or more'}` : ''}`,
  rows, principal, note: notes.length ? notes.join('. ') : undefined };
}

export const engines = { division293Tax, division293Years: DIVISION_293_YEARS };
