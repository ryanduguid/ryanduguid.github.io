// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { CAP, CATCH_UP_YEARS, concessionalCatchUp } from './concessional-catch-up.mjs';
import { fieldError } from './money.mjs';
import { downsizer, downsizerFormArgs, downsizerFormPart, readDownsizerForm } from './downsizer.mjs';

/** The earlier years the catch-up form asks about, from 2018-19 to the year before the latest it works. */
const CATCH_UP_EARLIER = Object.keys(CAP).filter((year) => year < '2026-27').sort((a, b) => a.localeCompare(b));

/** The command's result; a refusal that asks for a year's balance marks it.
 * @param {Parameters<typeof concessionalCatchUp>} args */
function catchUp(...args) {
  try {
    return concessionalCatchUp(...args);
  } catch (error) {
    const refused = /** @type {Error} */ (error);
    const [, year] = /^(\d{4}-\d{2})’s concessional contributions exceed its \$/.exec(refused.message) ?? [];
    throw Object.assign(refused, year ? { field: `balance-${year}` } : {});
  }
}

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const earlier = [];
  for (const year of CATCH_UP_EARLIER) {
    const [contributions, balance] = [value(`contributions-${year}`).trim(), value(`balance-${year}`).trim()];
    if (contributions === '' && balance !== '') throw fieldError(`Enter ${year}’s concessional contributions, or clear its balance.`, `contributions-${year}`);
    if (contributions !== '') earlier.push({ year, contributions, ...(balance === '' ? {} : { balance }) });
  }
  const proposed = value('proposed').trim();
  const year = value('year');
  const juneQuarter = year === '2026-27' ? value('june-quarter').trim() : '';
  const given = downsizerFormArgs(value);
  // The command reads the downsizer inputs before it checks the catch-up, and works the downsizer after it.
  const r = catchUp({ year, balance: value('balance'), concessional: value('concessional'),
    ...(juneQuarter === '' ? {} : { juneQuarter }), ...(proposed === '' ? {} : { proposed }), definedBenefit: value('defined-benefit') === 'yes', earlier },
  () => given && readDownsizerForm(given, year));
  const rows = [['General concessional cap', aud(r.cap)], ['Unused cap from the previous 5 years', aud(r.unusedCarried)],
    ['Concessional cap available', aud(r.available)], ['Carried-forward cap applied', aud(r.carryForwardApplied)],
    ['Cap left after this year’s contributions', aud(r.remaining)], ['Excess concessional contributions', aud(r.excess)]];
  if (r.counted !== undefined) {
    rows.splice(3, 0, ['June 2026 quarter super left out of the cap', aud(/** @type {number} */ (r.disregarded))], ['Contributions that count towards the cap', aud(r.counted)]);
  }
  if (r.withProposal !== null) {
    rows.push(['Contributions with the proposed one', aud(r.withProposal)],
      ...(typeof r.countedWithProposal === 'number' ? [['Of those, contributions that count towards the cap', aud(r.countedWithProposal)]] : []),
      ['Excess with the proposed contribution', aud(/** @type {number} */ (r.excessWithProposal))]);
  }
  for (const row of r.years) rows.push([`${row.year} unused cap left, lapses after ${row.expiresAtEndOf}`, aud(row.remaining)]);
  const downsized = downsizerFormPart(given, year, aud);
  rows.push(...downsized.rows);
  const notes = Object.entries(r.earlierApplied).map(([to, from]) => `${to}’s excess used `
    + Object.entries(from).map(([source, amount]) => `${aud(amount)} of ${source}’s unused cap`).join(' and '));
  notes.push(r.carriesForward ? 'Unused cap applies earliest year first, and only to contributions above the general cap'
    : 'With a total super balance of $500,000 or more on 30 June before the year, no unused cap increases this year’s; '
      + 'the unused amounts still lapse after 5 years');
  if (r.disregarded || r.disregardedWithProposal) {
    notes.push('Section 291-25 of the Income Tax (Transitional Provisions) Act 1997 leaves June 2026 quarter super out up to the amount '
      + 'above the general cap, before any unused cap applies');
  } else if (year === '2026-27' && juneQuarter === '' && Number(value('concessional')) + Number(proposed) > r.cap) {
    notes.push('If an employer paid super for the June 2026 quarter between 1 and 28 July 2026, enter it: some of it may not count towards the cap');
  }
  if (proposed === '' && r.furtherBeforeExcess !== undefined && r.furtherBeforeExcess > r.remaining) {
    notes.push(`More of the June 2026 quarter super can be left out if further contributions go over the general cap, so ${aud(r.furtherBeforeExcess)} `
      + 'more could go in with no excess');
  }
  notes.push(...downsized.notes);
  return { inputs: `${year}, total super balance ${aud(Number(value('balance')))}, concessional contributions `
    + `${aud(Number(value('concessional')))}${juneQuarter === '' ? '' : `, June 2026 quarter super paid in July ${aud(Number(juneQuarter))}`}${proposed === '' ? '' : `, proposed ${aud(Number(proposed))}`}, earlier years `
    + earlier.map((e) => `${e.year} ${aud(Number(e.contributions))}`).join(', ') + downsized.inputs, principal: 2, rows,
  note: notes.join('. ') };
}

export const engines = { concessionalCatchUp, catchUpYears: CATCH_UP_YEARS, downsizer };
