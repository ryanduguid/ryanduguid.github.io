// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { count } from './money.mjs';
import { NOVATED_YEARS, novatedLease } from './novated-lease.mjs';

const CAR = /** @type {Record<string, string>} */ ({ bev: 'battery electric car', fcev: 'hydrogen fuel cell car',
  phev: 'plug-in hybrid', other: 'petrol, diesel or hybrid car' });

/** The refusal with the form's field to mark. @param {unknown} error @param {(name: string) => string} value */
function leaseRefusal(error, value) {
  const refused = /** @type {Error & { field?: string }} */ (error);
  if (refused.message.startsWith('The car was first held and used after')) refused.field = 'first-used';
  if (/^(?:Say whether luxury car tax|The luxury car tax timing|The taxable first retail sale) /.test(refused.message)) refused.field = 'lct-timing';
  if (refused.message.startsWith('The car’s costs cannot exceed')) {
    refused.field = Number(value('gst-costs')) >= Number(value('other-costs')) ? 'gst-costs' : 'other-costs';
  }
  return refused;
}

/** What the visitor should know or check. @param {ReturnType<typeof novatedLease>} r @param {(name: string) => string} value
 * @param {(amount: number) => string} aud @param {string} firstUsed */
function leaseNote(r, value, aud, firstUsed) {
  const starts = Number(value('year').slice(0, 4));
  const notes = r.exemptCase?.reportable
    ? [`The exempt car’s ${aud(r.exemptCase.reportable)} reportable amount is not taxed, but it counts for the Medicare levy `
      + 'surcharge, study loan repayments and other income tests']
    : [];
  // s 9(2)(a) counts from the day the employer first held the car, which can come before the day it was first used.
  if (value('reduced') === 'yes' && value('first-used') >= `${starts - 4}-04-01`) {
    notes.push(`Your employer can have held a car first used on ${firstUsed} for more than 4 years before 1 April ${starts} only if it held the car unused first, so check that answer`);
  }
  return notes.join('. ') || undefined;
}

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const flag = (/** @type {string} */ name) => value(name) === 'yes';
  const input = { year: value('year'), residency: value('residency'), salary: value('salary'), studyLoan: flag('study-loan'),
    hospitalCover: flag('cover'), kind: value('kind'), firstUsed: value('first-used'), commitment: flag('commitment'),
    saleYear: value('sale-year'), price: value('price'), otherSupply: flag('other-supply'), lctTiming: value('lct-timing'),
    reduced: flag('reduced'),
    days: value('days'), gstCosts: value('gst-costs'), otherCosts: value('other-costs') };
  let r;
  try {
    r = novatedLease(input);
  } catch (error) {
    throw leaseRefusal(error, value);
  }
  const days = count(value('days'), 'day');
  const rows = [[`Statutory formula value for ${days}`, aud(r.taxableValue)],
    [`Luxury car tax threshold for fuel-efficient cars, ${value('sale-year')}`, aud(r.threshold)],
    ['Electric car exemption', r.exempt ? 'applies' : `does not apply: ${r.reason}`],
    ['Yearly car costs', aud(r.costs)], ['The same less the GST credits your employer claims', aud(r.netCosts)],
    ['Tax, levies and study loan paying the costs from after-tax pay', aud(r.owedWithout)]];
  let principal = 0;
  if (r.exemptCase) {
    rows.push(['Exempt: all from pre-tax salary', aud(r.exemptCase.preTax)],
      ['Exempt: reportable fringe benefits amount', aud(r.exemptCase.reportable)],
      ['Exempt: tax, levies and study loan', aud(r.exemptCase.owed)], ['Exempt: saving', aud(r.exemptCase.saving)]);
    principal = rows.length - 1;
  }
  if (r.contribution) {
    rows.push([`${r.exempt ? 'Were it not exempt' : 'Employee contribution method'}: after-tax contribution`, aud(r.contribution.postTax)],
      [`${r.exempt ? 'Were it not exempt' : 'Employee contribution method'}: from pre-tax salary`, aud(r.contribution.preTax)],
      [`${r.exempt ? 'Were it not exempt' : 'Employee contribution method'}: tax, levies and study loan`, aud(r.contribution.owed)],
      [`${r.exempt ? 'Were it not exempt' : 'Employee contribution method'}: saving`, aud(r.contribution.saving)]);
    if (!r.exempt) principal = rows.length - 1;
  }
  const firstUsed = new Date(value('first-used')).toLocaleDateString('en-AU', { dateStyle: 'long', timeZone: 'UTC' });
  return { inputs: `${r.year}, ${value('residency') === 'resident' ? 'Australian resident' : 'foreign resident'}, salary `
    + `${aud(Number(value('salary')))}, ${CAR[value('kind')]} first held and used on ${firstUsed}`
    + `${value('kind') === 'phev' ? `, ${flag('commitment') ? 'with' : 'without'} a commitment from before 1 April 2025` : ''}, `
    + `first sold in ${value('sale-year')} for ${aud(Number(value('price')))}, `
    + `${flag('other-supply') ? 'luxury car tax payable at another supply or importation, ' : ''}${flag('reduced') ? 'held over 4 years, ' : ''}`
    + `available ${days}, costs with GST ${aud(Number(value('gst-costs')))} and without ${aud(Number(value('other-costs')))}, `
    + `${flag('study-loan') ? 'with' : 'no'} study loan, ${flag('cover') ? 'with' : 'without'} private hospital cover`, rows, principal,
    note: leaseNote(r, value, aud, firstUsed) };
}

export const engines = { novatedLease, novatedYears: NOVATED_YEARS };
