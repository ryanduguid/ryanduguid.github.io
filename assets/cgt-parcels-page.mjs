// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The CGT page's share parcels form: reading its lines into the `cgt-parcels` input, and the rows
// its result shows. cgt-parcels.mjs works the result out.
import { longDay } from './aa-command.mjs';
import { cgtParcels, PARCEL_YEARS } from './cgt-parcels.mjs';
import { formAmount } from './form-amount.mjs';

export { PARCEL_YEARS };

/** How the result names each input the command names. */
const WORDS = new Map([['acquisition_cost', 'the purchase cost'], ['incidental_costs', 'the buying or selling costs'],
  ['ownership_costs', 'the costs of owning'], ['capital_expenditure', 'the capital improvements'], ['title_costs', 'the title costs'],
  ['capital_proceeds', 'the sale proceeds'], ['units', 'the number of units'], ['acquired', 'the purchase date'],
  ['date', 'the sale date'], ['security', 'the code'], ['parcel', 'the parcel name']]);

/** A refusal of the page's input. @param {string} message @param {string} [field] @returns {never} */
function refused(message, field) {
  throw Object.assign(new Error(message), { code: 'cgt_parcels.page_input', field });
}

/** The command's refusal in the page's words: its parcel or disposal number as the form's line, and the input
 * a fact refusal names as the form names it. @param {string} message */
export function inPageWords(message) {
  return message.replace(/^parcel (\d+)/, 'Parcel line $1').replace(/^disposal (\d+)/, 'Sale line $1')
    .replace(/^([^:]*: )(\w+) (must be|is required)/, (_, head, key, tail) => `${head}${WORDS.get(key) ?? key} ${tail}`);
}

/** Non-blank lines split on spaces. @param {string} text */
const lines = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => line.split(/\s+/));

/** Parcel lines: name, code, purchase date, units, cost, buying costs, then optionally costs of owning,
 * improvements and title costs. @param {string} text */
export function parcelLines(text) {
  return lines(text).map((entries, i) => {
    if (entries.length < 6 || entries.length > 9) {
      refused(`Parcel line ${i + 1}: enter a name, the code, the purchase date, the units, the purchase cost and the buying costs, `
        + 'then optionally the costs of owning, the capital improvements and the title costs, separated by spaces.', 'parcel-lines');
    }
    const [parcel, security, acquired, units, cost, incidental, owning, improvements, title] = entries;
    return { parcel, security, acquired, units, acquisition_cost: cost, incidental_costs: incidental,
      ...(entries.length > 6 ? { ownership_costs: owning } : {}),
      ...(entries.length > 7 ? { capital_expenditure: improvements } : {}), ...(entries.length > 8 ? { title_costs: title } : {}) };
  });
}

/** Sale lines: code, sale date, units, proceeds, selling costs, then for selected parcels each parcel:units.
 * @param {string} text @param {boolean} selected */
export function saleLines(text, selected) {
  return lines(text).map((entries, i) => {
    const [security, date, units, proceeds, selling, ...picks] = entries;
    if (entries.length < 5 || (selected ? picks.length === 0 : picks.length > 0)) {
      refused(`Sale line ${i + 1}: enter the code, the sale date, the units, the sale proceeds and the selling costs`
        + `${selected ? ', then each parcel sold as name:units' : ''}, separated by spaces.`, 'sale-lines');
    }
    const sale = { security, date, units, capital_proceeds: proceeds, incidental_costs: selling };
    return selected ? { ...sale, parcels: picks.map((pick) => {
      const at = pick.lastIndexOf(':');
      if (at < 1) refused(`Sale line ${i + 1}: enter each parcel sold as name:units, such as A:100.`, 'sale-lines');
      return { parcel: pick.slice(0, at), units: pick.slice(at + 1) };
    }) } : sale;
  });
}

/** The command's input from the form. @param {(name: string) => string} value */
export function parcelsInput(value) {
  const selected = value('identification') === 'selected';
  return { entity: value('entity'), identification: value('identification'), parcels: parcelLines(value('parcel-lines')),
    disposals: saleLines(value('sale-lines'), selected),
    other_discount_capital_gains: formAmount(value('other-discount-gains'), 'the other discount capital gains this year', 'other-discount-gains'),
    other_capital_gains: formAmount(value('other-gains'), 'the other capital gains this year', 'other-gains'),
    other_capital_losses: formAmount(value('other-losses'), 'the other capital losses this year', 'other-losses'),
    prior_net_capital_losses: formAmount(value('prior-losses'), 'the net capital losses from earlier years', 'prior-losses'), year: value('year'), scope_confirmed: true };
}

/** @param {string} text */
const wholeAud = (text) => `$${Math.trunc(Number(text)).toLocaleString('en-AU')}`;

/** The result the page shows. @param {(name: string) => string} value @param {(amount: number) => string} aud */
export function cgtParcelsResult(value, aud) {
  const input = parcelsInput(value);
  let r;
  try {
    r = cgtParcels(input);
  } catch (error) {
    if (error instanceof Error && 'code' in error && String(error.code).startsWith('cgt_parcels.')) {
      if (error.message.startsWith('other_discount_capital_gains must')) {
        refused('Enter 0 as the other discount capital gains this year: a company makes no discount capital gain (ITAA 1997 s 115-10).', 'other-discount-gains');
      }
      const words = inPageWords(error.message).replace('a YYYY-MM-DD date from 1900 to 2100', 'a day from 1900 to 2100, such as 2026-02-02')
        .replace(/(?<=was acquired on )[\d-]+/, (day) => longDay(day));
      refused(words, [['Parcel line', 'parcel-lines'], ['Sale line', 'sale-lines']].find(([start]) => words.startsWith(start))?.[1]);
    }
    throw error;
  }
  const a = new Map(Object.entries(r.amounts));
  /** Every amount named here is in the command's result. @param {string} key */
  const got = (key) => /** @type {string} */ (a.get(key));
  const money = (/** @type {string} */ key) => aud(Number(got(key)));
  /** @type {[string, string][]} */
  const rows = r.matches.map((m) => [`Sale ${m.disposal} of ${m.units} ${m.security} from parcel ${m.parcel} (bought ${longDay(m.acquired)})`,
    `${m.counted ? '' : `Sold in ${m.income_year}, outside the year: `}proceeds ${aud(Number(m.capital_proceeds))}, cost base `
    + `${aud(Number(m.cost_base))}, ${m.capital_loss === '0.00' ? `gain ${aud(Number(m.capital_gain))}` : `loss ${aud(Number(m.capital_loss))}`}`
    + `${m.discount && m.counted ? (m.discount.startsWith('discount') ? ', a discount capital gain' : ', no discount') : ''}`]);
  rows.push(['Total current year capital gains (label H)', money('total_capital_gains')], ['Capital losses', money('capital_losses')]);
  const none = r.rates.discount_numerator === '0';
  rows.push([none ? 'CGT discount: none for a company' : `CGT discount of ${r.rates.discount_denominator === '3' ? '33 1/3' : '50'}%`,
    money('discount')]);
  const principal = rows.push(['Net capital gain', money('net_capital_gain')]) - 1;
  rows.push(['Net capital gain (label A), whole dollars', wholeAud(got('net_capital_gain'))]);
  if (got('net_capital_losses_carried_forward') !== '0.00') {
    rows.push(['Net capital losses carried forward (label V), whole dollars', wholeAud(got('net_capital_losses_carried_forward'))]);
  }
  for (const h of r.holdings) rows.push([`Still held: parcel ${h.parcel}, ${h.units} ${h.security}`, `cost base ${aud(Number(h.cost_base))}`]);
  const inputs = `${input.parcels.length} parcel${input.parcels.length === 1 ? '' : 's'} and ${input.disposals.length} sale`
    + `${input.disposals.length === 1 ? '' : 's'}, matched ${input.identification === 'selected' ? 'as selected' : 'first in, first out'}, for ${r.period}`;
  return { inputs, rows, principal, note: 'Each parcel is a separate CGT asset; costs and proceeds are shared between units in proportion, '
    + 'to the cent (sections 112-30 and 116-40)' };
}
