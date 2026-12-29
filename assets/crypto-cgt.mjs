// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Capital gains and losses on crypto assets held in parcels, and the year's net capital gain or loss, for 2025-26 and
// 2026-27: the `cgt-crypto` command of ryanduguid/australian-accounting (main at d1b4ecf, PR 999) ported line for line,
// with its inputs, rounding and refusal codes in the order the command checks them. A sale or a swap is CGT event A1
// (ITAA 1997 s 104-10); a swap's capital proceeds are the market value of the crypto asset received (s 116-20(1)(b))
// and the parcel received is acquired that day at the market value of the one given (s 110-25(2)(b)); a lost or stolen
// asset is CGT event C1 (s 104-20) and an original asset no chain continues ends in CGT event C2 (s 104-25). Parcels
// are matched first in, first out or as selected, and a gain is a discount capital gain when the parcel was held at
// least 12 months, counting neither the day acquired nor the day of the event (s 115-25(1)). The command read ITAA 1997
// compilation 264 and the ATO's crypto asset pages on 29 November 2026.

import { addMonths, field, formatDay, longDay, money, parseDate, parseDecimal, readFields, refuse, scope, shownCents } from './aa-command.mjs';
import { fieldError } from './money.mjs';

export const CRYPTO_CGT_YEARS = ['2025-26', '2026-27'];
const PARAMS = /** @type {const} */ ([['entity', 'raw'], ['identification', 'raw'], ['parcels', 'raw'], ['disposals', 'raw'],
  ['other_discount_capital_gains', 'dec'], ['other_capital_gains', 'dec'], ['other_capital_losses', 'dec'], ['prior_net_capital_losses', 'dec'],
  ['year', 'raw'], ['scope_confirmed', 'raw']]);
/** Section 115-100: the discount percentage as [numerator, denominator]; a company makes no discount capital gain (s 115-10). */
const ENTITIES = new Map([['individual', [1n, 2n]], ['trust', [1n, 2n]], ['complying_superannuation_entity', [1n, 3n]], ['company', [0n, 1n]]]);
const MOST = 1000;
/** Section 118-10(3), in cents. */
const PERSONAL_USE_LIMIT = 1000000n;
/** At or before this day a cost base can be indexed, or the asset is pre-CGT; neither is worked. */
const INDEXATION_LAST_DAY = /** @type {number} */ (parseDate('1999-09-21'));
const UNIT_PLACES = 6;
const UNIT_SCALE = 10n ** BigInt(UNIT_PLACES);

const EVENTS = new Map([
  ['sale', 'CGT event A1: a disposal for money, goods or services (ITAA 1997 s 104-10)'],
  ['swap', 'CGT event A1: a swap for another crypto asset; the capital proceeds are the market value of the crypto asset received, or of the one given '
    + "where that cannot be valued (ITAA 1997 ss 104-10 and 116-20(1)(b); the ATO's 'Crypto to crypto exchange or swap')"],
  ['lost_or_stolen', 'CGT event C1: lost or stolen, at the first compensation or, with none, when the loss was discovered; the capital proceeds are the '
    + "compensation (ITAA 1997 s 104-20; the ATO's 'Loss or theft of crypto assets')"],
  ['chain_split_ended', "CGT event C2: the original asset ended in a chain split that no chain continues (ITAA 1997 s 104-25; the ATO's 'Crypto chain splits')"],
]);
const DISCOUNT = 'discount capital gain: acquired at least 12 months before the event, not counting either day (ITAA 1997 s 115-25(1))';
const NOT_DISCOUNT = "not a discount capital gain: a company's (s 115-10), or acquired less than 12 months before the event (s 115-25(1))";
const LOSS_DISREGARDED = 'capital loss disregarded: a personal use asset (ITAA 1997 s 108-20(1))';
const GAIN_DISREGARDED = 'capital gain disregarded: a personal use asset whose first cost base element is $10,000 or less (ITAA 1997 s 118-10(3))';

/** An amount in cents, with the sign of a zero that Python's Decimal keeps ('-0.00'). @typedef {{c: bigint, nz: boolean}} Amt */
/** @param {bigint} c @returns {Amt} */
const amt = (c) => ({ c, nz: false });
/** @param {Amt} a @param {Amt} b @returns {Amt} */
const add = (a, b) => (a.c === 0n && b.c === 0n ? { c: 0n, nz: a.nz && b.nz } : amt(a.c + b.c));
/** @param {Amt} a @param {Amt} b @returns {Amt} */
const sub = (a, b) => (a.c === 0n && b.c === 0n ? { c: 0n, nz: a.nz && !b.nz } : amt(a.c - b.c));
/** @param {Amt} a */
const shown = (a) => (a.nz && a.c === 0n ? '-0.00' : shownCents(a.c));
/** A non-negative a / b rounded half up. @param {bigint} a @param {bigint} b */
const halfUp = (a, b) => (2n * a + b) / (2n * b);

/** Units as millionths, with the decimal places they were written with. @typedef {{n: bigint, p: number}} Units */
/** @param {Units} a @param {Units} b @returns {Units} */
const less = (a, b) => ({ n: a.n - b.n, p: Math.max(a.p, b.p) });
/** @param {Units} u */
const unitsText = (u) => {
  const whole = u.n / UNIT_SCALE;
  if (!u.p) return String(whole);
  return `${whole}.${String(u.n % UNIT_SCALE).padStart(UNIT_PLACES, '0').slice(0, u.p)}`;
};

/** @param {string} message @returns {never} */
const conflict = (message) => refuse('cgt_parcels.fact_conflict', message);

/** The stated facts of one parcel or disposal, each read once. */
export class Fields {
  /** @param {string} what @param {Record<string, unknown>} fields */
  constructor(what, fields) {
    this.what = what;
    this.fields = fields;
    /** @type {string[]} */
    this.taken = [];
  }

  /** @param {string} key @param {string} expected @returns {never} */
  invalid(key, expected) {
    return refuse('cgt_parcels.fact_invalid', `${this.what}: ${key} must be ${expected}.`);
  }

  /** @param {string} key */
  has(key) {
    this.taken.push(key);
    return Object.hasOwn(this.fields, key);
  }

  /** @param {string} key */
  required(key) {
    if (!Object.hasOwn(this.fields, key)) refuse('cgt_parcels.fact_missing', `${this.what}: ${key} is required.`);
    this.taken.push(key);
    return this.fields[key];
  }

  /** @param {string} key @returns {string} */
  text(key) {
    const value = this.required(key);
    return typeof value === 'string' && value.trim() ? value : this.invalid(key, 'a non-empty string');
  }

  /** @param {string} key @returns {number} */
  date(key) {
    return parseDate(this.required(key)) ?? this.invalid(key, 'a YYYY-MM-DD date from 1900 to 2100');
  }

  /** An amount; nil when an optional one is absent. @param {string} key @param {boolean} optional @returns {Amt} */
  amount(key, optional) {
    if (optional && !this.has(key)) return amt(0n);
    const value = this.required(key);
    const dec = typeof value === 'string' ? parseDecimal(value) : null;
    try {
      return { c: money(dec), nz: dec?.finite === true && dec.negative };
    } catch {
      return this.invalid(key, 'a finite non-negative decimal string, at most 2dp and 1e12');
    }
  }

  /** A number of units: above nil, at most 6dp and 1e12. @param {string} key @returns {Units} */
  units(key) {
    const value = this.required(key);
    const dec = typeof value === 'string' ? parseDecimal(value) : null;
    if (dec?.finite && !dec.negative && dec.exponent >= -UNIT_PLACES) {
      const n = dec.coefficient * 10n ** BigInt(UNIT_PLACES + dec.exponent);
      if (n > 0n && n <= 10n ** 12n * UNIT_SCALE) return { n, p: -dec.exponent };
    }
    return this.invalid(key, 'a decimal string above 0, at most 6dp and 1e12');
  }

  noneLeft() {
    const key = Object.keys(this.fields).find((k) => !this.taken.includes(k));
    if (key !== undefined) refuse('input.field_unknown', `${this.what}: ${key} is not a fact it takes beside its other facts.`);
  }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The objects of a list of 1 to 1,000. @param {unknown} value @param {string} name @returns {Record<string, unknown>[]} */
function objects(value, name) {
  if (!Array.isArray(value) || !value.length || value.length > MOST || !value.every(isObject)) {
    refuse('cgt_parcels.list_invalid', `${name} must be a list of 1 to ${MOST} objects.`);
  }
  return value;
}

/**
 * @typedef {{id: string, asset: string, acquired: number, units: Units, base: Amt, how: string, firstElement: Amt, personal: boolean,
 *   fromSwap: number | null}} Parcel
 * @typedef {{n: number, asset: string, date: number, units: Units, proceeds: Amt, selling: Amt, event: string,
 *   picks: {parcel: string, units: Units}[] | null}} Disposal
 */

/** A parcel listed, or received in a swap made on `swappedOn`. @param {string} what @param {Record<string, unknown>} fields
 * @param {number | null} swappedOn @returns {Parcel} */
function readHolding(what, fields, swappedOn) {
  const f = new Fields(what, fields);
  const id = f.text('parcel');
  const asset = f.text('asset');
  let acquired = /** @type {number} */ (swappedOn);
  let how = 'swap';
  if (swappedOn === null) {
    acquired = f.date('acquired');
    how = f.text('how');
    if (!['purchase', 'income', 'airdrop', 'chain_split'].includes(how)) f.invalid('how', 'purchase, income, airdrop or chain_split');
  }
  const units = f.units('units');
  let firstElement = amt(0n);
  let base = amt(0n);
  if (how !== 'chain_split') {
    const bought = how === 'purchase' || how === 'swap';
    firstElement = f.amount(bought ? 'acquisition_cost' : 'market_value', false);
    base = add(firstElement, f.amount('incidental_costs', !bought));
  }
  let personal = false;
  if (f.has('personal_use')) {
    const given = fields.personal_use;
    personal = typeof given === 'boolean' ? given : f.invalid('personal_use', 'a JSON boolean');
  }
  f.noneLeft();
  return { id, asset, acquired, units, base, how, firstElement, personal, fromSwap: null };
}

/** @param {Fields} f @returns {{parcel: string, units: Units}[]} */
function readPicks(f) {
  const bad = () => refuse('cgt_parcels.fact_invalid', `${f.what}: parcels must be a non-empty list of objects, each with parcel and units.`);
  const list = f.required('parcels');
  if (!Array.isArray(list) || !list.length) bad();
  /** @type {{parcel: string, units: Units}[]} */
  const picks = [];
  for (const [i, value] of /** @type {unknown[]} */ (list).entries()) {
    if (!isObject(value)) bad();
    const pick = new Fields(`${f.what}, selected parcel ${i + 1}`, /** @type {Record<string, unknown>} */ (value));
    const parcel = pick.text('parcel');
    const units = pick.units('units');
    pick.noneLeft();
    if (picks.some((p) => p.parcel === parcel)) conflict(`${f.what}: parcel ${parcel} is selected twice.`);
    picks.push({ parcel, units });
  }
  return picks;
}

/** A disposal and, for a swap, the parcel it gives. @param {number} n @param {Record<string, unknown>} fields @param {boolean} selected
 * @returns {[Disposal, Parcel | null]} */
function readDealing(n, fields, selected) {
  const f = new Fields(`disposal ${n}`, fields);
  const event = f.text('event');
  if (!EVENTS.has(event)) f.invalid('event', 'sale, swap, lost_or_stolen or chain_split_ended');
  const asset = f.text('asset');
  const date = f.date('date');
  const units = f.units('units');
  const proceeds = f.amount('capital_proceeds', false);
  const selling = f.amount('incidental_costs', false);
  const picks = selected ? readPicks(f) : null;
  let received = null;
  if (event === 'swap') {
    const given = f.required('received');
    if (!isObject(given)) f.invalid('received', 'an object: the parcel of crypto received');
    received = readHolding(`disposal ${n}, received`, /** @type {Record<string, unknown>} */ (given), date);
    received.fromSwap = n;
  }
  f.noneLeft();
  return [{ n, asset, date, units, proceeds, selling, event, picks }, received];
}

/** The first day of a CGT event that leaves an asset acquired on `acquired` held at least 12 months before it, counting
 * neither day (s 115-25(1)); 12 months ending in a February without the starting day end on its last day.
 * @param {number} acquired */
export function discountFrom(acquired) {
  const start = acquired + 1;
  const end = addMonths(start, 12);
  return formatDay(end).slice(8) === formatDay(start).slice(8) ? end : end + 1;
}

/** @param {number} day */
const incomeYear = (day) => {
  const [y, m] = formatDay(day).split('-').map(Number);
  const first = /** @type {number} */ (m) < 7 ? /** @type {number} */ (y) - 1 : /** @type {number} */ (y);
  return `${first}-${String((first + 1) % 100).padStart(2, '0')}`;
};

/** What is left of a parcel or a disposal as its units are matched. */
class Left {
  /** @param {Units} units @param {Amt[]} amounts */
  constructor(units, amounts) {
    this.units = units;
    this.amounts = amounts;
  }

  /** The share of what is left that `units` take, in cents, or all of it for the last units (ss 112-30 and 116-40).
   * @param {Units} units @returns {Amt[]} */
  take(units) {
    const all = units.n === this.units.n;
    const taken = this.amounts.map((left) => (all ? left : { c: halfUp(left.c * units.n, this.units.n), nz: left.nz && left.c === 0n }));
    this.amounts = this.amounts.map((left, i) => sub(left, /** @type {Amt} */ (taken[i])));
    this.units = less(this.units, units);
    return taken;
  }
}

/**
 * @typedef {{disposal: number, parcel: Parcel, date: number, units: Units, proceeds: Amt, costBase: Amt, reducedCostBase: Amt, gain: Amt,
 *   loss: Amt, discount: boolean, counted: boolean, event: string, personalUse: {disregarded: string, why: string} | null}} Piece
 */

/** The units of each parcel a disposal takes: those selected, or the earliest acquired still held.
 * @param {Parcel[]} parcels @param {Disposal} d @param {number[]} order @param {Left[]} held @returns {[number, Units][]} */
function takes(parcels, d, order, held) {
  const what = `disposal ${d.n}`;
  /** @type {[number, Units][]} */
  const out = [];
  if (d.picks) {
    let total = { n: 0n, p: 0 };
    for (const pick of d.picks) {
      const i = parcels.findIndex((p) => p.id === pick.parcel);
      if (i < 0) conflict(`${what}: no parcel is named ${pick.parcel}.`);
      const parcel = /** @type {Parcel} */ (parcels[i]);
      const left = /** @type {Left} */ (held[i]);
      if (parcel.asset !== d.asset) conflict(`${what}: parcel ${parcel.id} is of ${parcel.asset}, not ${d.asset}.`);
      if (parcel.acquired > d.date) conflict(`${what}: parcel ${parcel.id} was acquired after the disposal.`);
      if (pick.units.n > left.units.n) {
        refuse('cgt_parcels.units_not_held', `${what}: parcel ${parcel.id} has ${unitsText(left.units)} units left, fewer than the ${unitsText(pick.units)} selected.`);
      }
      total = { n: total.n + pick.units.n, p: Math.max(total.p, pick.units.p) };
      out.push([i, pick.units]);
    }
    if (total.n !== d.units.n) conflict(`${what}: the selected parcels' units add up to ${unitsText(total)}, not the ${unitsText(d.units)} disposed of.`);
    return out;
  }
  let wanted = d.units;
  for (const i of order) {
    const parcel = /** @type {Parcel} */ (parcels[i]);
    const left = /** @type {Left} */ (held[i]);
    if (wanted.n === 0n || parcel.acquired > d.date) break;
    if (parcel.asset !== d.asset || left.units.n === 0n) continue;
    const units = left.units.n < wanted.n ? left.units : wanted;
    wanted = less(wanted, units);
    out.push([i, units]);
  }
  if (wanted.n !== 0n) {
    refuse('cgt_parcels.units_not_held', `${what}: ${unitsText(d.units)} units of ${d.asset} are disposed of, ${unitsText(wanted)} more than the parcels acquired by then still hold.`);
  }
  return out;
}

/** A personal use asset's gain or loss that is disregarded, taken out of the piece. @param {Piece} piece */
function personalUse(piece) {
  if (!piece.parcel.personal) return;
  if (piece.loss.c) {
    piece.personalUse = { disregarded: shown(piece.loss), why: LOSS_DISREGARDED };
    piece.loss = amt(0n);
  } else if (piece.gain.c && piece.parcel.firstElement.c <= PERSONAL_USE_LIMIT) {
    piece.personalUse = { disregarded: shown(piece.gain), why: GAIN_DISREGARDED };
    piece.gain = amt(0n);
  }
}

/** The year's steps, ITAA 1997 s 102-5(1) steps 1 to 3 and 5, as the command's amounts; the discount is worked as a fraction.
 * @param {Piece[]} pieces @param {Amt[]} others @param {bigint[]} fraction @param {Parcel[]} parcels @param {number} first */
function amounts(pieces, others, fraction, parcels, first) {
  const counted = pieces.filter((p) => p.counted);
  const sum = (/** @type {Amt[]} */ list) => amt(list.reduce((a, b) => a + b.c, 0n));
  const min = (/** @type {Amt} */ a, /** @type {Amt} */ b) => (b.c < a.c ? b : a);
  const pdg = sum(counted.filter((p) => p.discount && p.gain.c).map((p) => p.gain));
  const pog = sum(counted.filter((p) => !p.discount && p.gain.c).map((p) => p.gain));
  const pl = sum(counted.map((p) => p.loss));
  const [otherDiscount, otherGains, otherLosses, prior] = /** @type {[Amt, Amt, Amt, Amt]} */ (others);
  const [numerator, denominator] = /** @type {[bigint, bigint]} */ (fraction);
  const dg = add(pdg, otherDiscount);
  const og = add(pog, otherGains);
  const cl = add(pl, otherLosses);
  const lo = min(og, cl);
  const ld = min(dg, sub(cl, lo));
  const po = min(sub(og, lo), prior);
  const pd = min(sub(dg, ld), sub(prior, po));
  const left = sub(sub(dg, ld), pd);
  const whole = left.c * numerator;
  const discount = { c: halfUp(whole, denominator), nz: left.c === 0n && left.nz };
  const kept = add(sub(sub(og, lo), po), left);
  const netLoss = sub(sub(cl, lo), ld);
  const values = {
    parcel_discount_gains: pdg, parcel_other_gains: pog, parcel_losses: pl, discount_gains: dg, other_gains: og, total_capital_gains: add(dg, og),
    capital_losses: cl, losses_applied_to_other_gains: lo, losses_applied_to_discount_gains: ld, prior_losses_applied_to_other_gains: po,
    prior_losses_applied_to_discount_gains: pd, discount,
    net_capital_gain: whole ? amt(halfUp(kept.c * denominator - whole, denominator)) : sub(kept, discount), net_capital_loss: netLoss,
    net_capital_losses_carried_forward: sub(sub(add(netLoss, prior), po), pd),
    ordinary_income: sum(parcels.filter((p) => p.how === 'income' && p.acquired >= first).map((p) => p.firstElement)),
  };
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, shown(v)]));
}

/**
 * @typedef {{disposal: number, parcel: string, asset: string, acquired: string, date: string, income_year: string, counted: boolean,
 *   units: string, capital_proceeds: string, cost_base: string, reduced_cost_base: string, capital_gain: string, capital_loss: string,
 *   discount: string | null, event: string, personal_use: {disregarded: string, why: string} | null}} MatchRow
 * @typedef {{parcel: string, asset: string, acquired: string, units: string, cost_base: string, reduced_cost_base: string}} HoldingRow
 * @typedef {{period: string, amounts: Record<string, string>, totalCapitalGains: number, capitalLosses: number, discount: number,
 *   netCapitalGain: number, netCapitalLoss: number, carriedForward: number, matches: MatchRow[], holdings: HoldingRow[]}} CryptoCgtResult
 */

/** The command's call read and checked: the year and its first and last days, the entity's discount fraction, the other amounts,
 * the parcels (with those received in swaps) and the disposals. @param {Record<string, unknown>} call */
function readCall(call) {
  const fields = readFields(call, 'cgt-crypto', PARAMS);
  const year = scope(fields, CRYPTO_CGT_YEARS);
  const first = Date.UTC(Number(year.slice(0, 4)), 6, 1) / 86400000;
  const last = addMonths(first, 12) - 1;
  const fraction = ENTITIES.get(/** @type {string} */ (field(fields, 'entity').value));
  if (!fraction) refuse('cgt_parcels.entity_invalid', 'entity must be individual, trust, complying_superannuation_entity or company.');
  const identification = field(fields, 'identification').value;
  if (identification !== 'first_in_first_out' && identification !== 'selected') {
    refuse('cgt_parcels.identification_invalid', 'identification must be first_in_first_out or selected.');
  }
  const others = ['other_discount_capital_gains', 'other_capital_gains', 'other_capital_losses', 'prior_net_capital_losses']
    .map((key) => { const dec = field(fields, key).dec; return { c: money(dec), nz: dec?.finite === true && dec.negative }; });
  const company = field(fields, 'entity').value === 'company';
  if (company && others[0]?.c) {
    conflict('other_discount_capital_gains must be 0.00 for a company, which makes no discount capital gain (ITAA 1997 s 115-10).');
  }
  const parcels = objects(field(fields, 'parcels').value, 'parcels').map((p, i) => readHolding(`parcel ${i + 1}`, p, null));
  /** @type {Disposal[]} */
  const disposals = [];
  for (const [i, d] of objects(field(fields, 'disposals').value, 'disposals').entries()) {
    const [disposal, received] = readDealing(i + 1, d, identification === 'selected');
    if (received) parcels.push(received);
    disposals.push(disposal);
  }
  // Before the parcels, as a swap after the year brings in a parcel acquired after it.
  const late = disposals.find((d) => d.date > last);
  if (late) conflict(`disposal ${late.n}: its contract is after the ${year} income year ended (s 104-10(3)).`);
  for (const [i, parcel] of parcels.entries()) {
    if (parcels.slice(0, i).some((p) => p.id === parcel.id)) conflict(`parcel ${i + 1}: the name ${parcel.id} is used twice.`);
    if (parcel.acquired > last) conflict(`parcel ${i + 1}: it was acquired after the ${year} income year ended.`);
  }
  return { year, first, last, fraction, company, others, parcels, disposals };
}

/** Each disposal matched in date order to the parcels it takes, as pieces with their gain or loss, and what each parcel still holds.
 * @param {Parcel[]} parcels @param {Disposal[]} disposals @param {boolean} company @param {number} first @param {number} last */
function match(parcels, disposals, company, first, last) {
  const held = parcels.map((p) => new Left(p.units, [p.base]));
  const order = parcels.map((_, i) => i).sort((a, b) => /** @type {Parcel} */ (parcels[a]).acquired - /** @type {Parcel} */ (parcels[b]).acquired);
  /** @type {Piece[]} */
  const pieces = [];
  for (const d of [...disposals].sort((a, b) => a.date - b.date || a.n - b.n)) {
    const sale = new Left(d.units, [d.proceeds, d.selling]);
    for (const [i, units] of takes(parcels, d, order, held)) {
      const parcel = /** @type {Parcel} */ (parcels[i]);
      const [base] = /** @type {Left} */ (held[i]).take(units);
      const [proceeds, selling] = /** @type {[Amt, Amt]} */ (sale.take(units));
      const reducedCostBase = add(/** @type {Amt} */ (base), selling);
      const costBase = add(reducedCostBase, amt(0n));
      const counted = d.date >= first && d.date <= last;
      if (counted && parcel.acquired <= INDEXATION_LAST_DAY) {
        refuse('cgt_parcels.indexation_or_pre_cgt', `parcel ${parcel.id} was acquired on ${formatDay(parcel.acquired)}, at or before 21 September 1999: `
          + 'its cost base can be indexed (ITAA 1997 ss 114-1 and 114-10), or it is a pre-CGT asset whose gain or loss is disregarded (s 104-10(5)(a)), '
          + 'and this worksheet does not work either.');
      }
      const gain = proceeds.c - costBase.c;
      const loss = reducedCostBase.c - proceeds.c;
      pieces.push({ disposal: d.n, parcel, date: d.date, units, proceeds, costBase, reducedCostBase, gain: amt(gain > 0n ? gain : 0n),
        loss: amt(loss > 0n ? loss : 0n), discount: !company && d.date >= discountFrom(parcel.acquired), counted, event: d.event, personalUse: null });
    }
  }
  for (const piece of pieces) {
    const swap = piece.parcel.fromSwap;
    if (swap !== null && piece.date === piece.parcel.acquired && piece.disposal <= swap) {
      conflict(`disposal ${piece.disposal}: it takes units of parcel ${piece.parcel.id}, which disposal ${swap} receives in a swap on the same day; list the swap first.`);
    }
    personalUse(piece);
  }
  return { pieces, held };
}

/** The capital gains and losses on crypto asset parcels and the year's net capital gain or loss, from the command's call.
 * @param {Record<string, unknown>} call @returns {CryptoCgtResult} */
export function cryptoCgt(call) {
  const { year, first, last, fraction, company, others, parcels, disposals } = readCall(call);
  const { pieces, held } = match(parcels, disposals, company, first, last);
  const shownAmounts = amounts(pieces, others, fraction, parcels, first);
  const number = (/** @type {string} */ key) => Number(shownAmounts[key]);
  return {
    period: year,
    amounts: shownAmounts,
    totalCapitalGains: number('total_capital_gains'), capitalLosses: number('capital_losses'), discount: number('discount'),
    netCapitalGain: number('net_capital_gain'), netCapitalLoss: number('net_capital_loss'), carriedForward: number('net_capital_losses_carried_forward'),
    matches: pieces.map((p) => ({
      disposal: p.disposal, parcel: p.parcel.id, asset: p.parcel.asset, acquired: formatDay(p.parcel.acquired), date: formatDay(p.date),
      income_year: incomeYear(p.date), counted: p.counted, units: unitsText(p.units), capital_proceeds: shown(p.proceeds), cost_base: shown(p.costBase),
      reduced_cost_base: shown(p.reducedCostBase), capital_gain: shown(p.gain), capital_loss: shown(p.loss),
      discount: p.gain.c ? (p.discount ? DISCOUNT : NOT_DISCOUNT) : null, event: /** @type {string} */ (EVENTS.get(p.event)), personal_use: p.personalUse,
    })),
    holdings: parcels.flatMap((p, i) => {
      const left = /** @type {Left} */ (held[i]);
      if (left.units.n === 0n) return [];
      const [base] = /** @type {[Amt]} */ (left.amounts);
      return [{ parcel: p.id, asset: p.asset, acquired: formatDay(p.acquired), units: unitsText(left.units), cost_base: shown(add(base, amt(0n))),
        reduced_cost_base: shown(base) }];
    }),
  };
}

const PARCELS_ON_PAGE = 3;
const HOW_WORDS = new Map([['purchase', 'bought'], ['income', 'received as income'], ['airdrop', 'airdropped'], ['chain_split', 'from a chain split']]);
const ENTITY_WORDS = new Map([['individual', 'a resident individual'], ['trust', 'a trust'], ['complying_superannuation_entity', 'a complying super fund'],
  ['company', 'a company']]);

/** The command's refusals the form's own checks leave reachable, in the page's words. */
const PAGE_REFUSALS = new Map([
  ['cgt_parcels.units_not_held', { message: 'The parcels bought on or before the date of the sale or swap hold fewer units than it disposes of.', field: 'units' }],
]);

/** The form's inputs checked in the page's words before the command's call: the date in the chosen income year, units to at most
 * 6 decimal places, and a price for each dated parcel. @param {(name: string) => string} value */
function checkForm(value) {
  const date = parseDate(value('date'));
  if (date === null) throw new Error('Enter the date of the sale or swap.');
  const year = value('year');
  if (incomeYear(date) !== year) {
    throw fieldError(`The sale or swap on ${longDay(formatDay(date))} is in the ${incomeYear(date)} income year, not ${year}: choose the year it is in. `
      + `The page works ${CRYPTO_CGT_YEARS.join(' and ')}.`, CRYPTO_CGT_YEARS.includes(incomeYear(date)) ? 'year' : 'date');
  }
  const units = (/** @type {string} */ name, /** @type {string} */ what) => {
    const dec = parseDecimal(value(name));
    if (!(dec?.finite && !dec.negative && dec.exponent >= -UNIT_PLACES && dec.coefficient > 0n
      && dec.coefficient <= 10n ** BigInt(12 - dec.exponent))) {
      throw fieldError(`Enter ${what} above 0 and up to 1 trillion, to at most ${UNIT_PLACES} decimal places.`, name);
    }
  };
  const dollars = (/** @type {string} */ name, /** @type {string} */ what, /** @type {boolean} */ needed) => {
    if (!needed && !value(name)) return;
    try { money(parseDecimal(value(name))); } catch { throw fieldError(`Enter ${what} in dollars and cents, from $0 up to $1 trillion.`, name); }
  };
  units('units', 'the units disposed of');
  dollars('proceeds', 'the sale price or the market value of the crypto received', true);
  dollars('selling', 'the fees on the sale or swap', false);
  if (value('event') === 'swap') units('received-units', 'the units of the crypto received');
  dollars('losses', 'other capital losses', false);
  dollars('prior', 'net capital losses from earlier years', false);
  let dated = 0;
  for (let n = 1; n <= PARCELS_ON_PAGE; n += 1) {
    if (value(`acquired-${n}`) === '') continue;
    dated += 1;
    if (parseDate(value(`acquired-${n}`)) === null) throw new Error(`Enter the date parcel ${n} was bought, or leave it blank.`);
    units(`units-${n}`, `parcel ${n}’s units`);
    dollars(`cost-${n}`, `parcel ${n}’s price paid`, true);
    dollars(`fees-${n}`, `parcel ${n}’s fees on buying`, false);
  }
  if (!dated) throw fieldError('Enter the date at least one parcel was bought.', 'acquired-1');
}

/** The form's input as the command's call: a resident individual's parcels of one crypto asset, first in first out, and one sale or swap.
 * A number typed with no digit before the point, as a number input passes '.5', reads as '0.5'.
 * @param {(name: string) => string} typed */
export function cryptoCgtFormInput(typed) {
  const value = (/** @type {string} */ name) => typed(name).trim().replace(/^(-?)\.(?=\d)/, (_, sign) => `${sign}0.`);
  checkForm(value);
  const amount = (/** @type {string} */ name) => value(name) || '0';
  const parcels = [];
  for (let n = 1; n <= PARCELS_ON_PAGE; n += 1) {
    if (value(`acquired-${n}`) === '') continue;
    parcels.push({ parcel: `Parcel ${n}`, asset: 'Coin A', acquired: value(`acquired-${n}`), units: value(`units-${n}`), how: 'purchase',
      acquisition_cost: amount(`cost-${n}`), incidental_costs: amount(`fees-${n}`) });
  }
  const event = value('event');
  const disposal = { event, asset: 'Coin A', date: value('date'), units: value('units'), capital_proceeds: amount('proceeds'),
    incidental_costs: amount('selling'), ...(event === 'swap' ? { received: { parcel: 'Received', asset: 'Coin B', units: value('received-units'),
      acquisition_cost: amount('proceeds'), incidental_costs: '0' } } : {}) };
  return { entity: 'individual', identification: 'first_in_first_out', parcels, disposals: [disposal], other_discount_capital_gains: '0',
    other_capital_gains: '0', other_capital_losses: amount('losses'), prior_net_capital_losses: amount('prior'), year: value('year'), scope_confirmed: true };
}

/** How the page writes the command's input. @param {any} x @param {(value: number) => string} aud */
export function cryptoCgtInputsText(x, aud) {
  const a = (/** @type {string} */ text) => aud(Number(text));
  const parcels = x.parcels.map((/** @type {any} */ p) => `${p.units} ${p.asset} ${HOW_WORDS.get(p.how)} ${longDay(p.acquired)}`
    + `${p.how === 'chain_split' ? '' : ` for ${a(p.acquisition_cost ?? p.market_value)}`}${Number(p.incidental_costs ?? 0) ? ` plus ${a(p.incidental_costs)}` : ''}`
    + `${p.personal_use ? ', for personal use' : ''}`);
  const disposals = x.disposals.map((/** @type {any} */ d) => (d.event === 'swap'
    ? `swapped ${d.units} ${d.asset} on ${longDay(d.date)} for ${d.received.units} ${d.received.asset} worth ${a(d.capital_proceeds)}`
    : d.event === 'sale' ? `sold ${d.units} ${d.asset} on ${longDay(d.date)} for ${a(d.capital_proceeds)}`
      : `${d.units} ${d.asset} ${d.event === 'lost_or_stolen' ? 'lost or stolen' : 'ended in a chain split'} on ${longDay(d.date)}, proceeds ${a(d.capital_proceeds)}`)
    + `${Number(d.incidental_costs) ? ` less ${a(d.incidental_costs)}` : ''}`);
  const others = [['other_capital_losses', 'other capital losses'], ['prior_net_capital_losses', 'prior net capital losses']]
    .filter(([key]) => Number(x[/** @type {string} */ (key)])).map(([key, words]) => `${words} ${a(x[/** @type {string} */ (key)])}`);
  return [x.year, ENTITY_WORDS.get(x.entity), ...parcels, ...disposals, ...others].join('; ');
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function cryptoCgtResult(value, aud) {
  const input = cryptoCgtFormInput(value);
  /** @type {CryptoCgtResult} */
  let r;
  try {
    r = cryptoCgt(input);
  } catch (error) {
    const { code, message } = /** @type {Error & { code: string }} */ (error);
    const [, late] = /^parcel (\d): it was acquired after/.exec(message) ?? [];
    if (late) {
      const { parcel } = input.parcels[Number(late) - 1];
      throw fieldError(`${parcel} was bought after the ${input.year} income year ended.`, `acquired-${parcel.slice(-1)}`);
    }
    const [, early] = /^parcel Parcel (\d) was acquired on /.exec(message) ?? [];
    if (early) throw fieldError(`Parcel ${early} was bought on or before 21 September 1999, so it is outside this page: its cost base can be indexed, or it is a pre-CGT asset.`, `acquired-${early}`);
    throw Object.assign(/** @type {Error} */ (error), PAGE_REFUSALS.get(code), { code: undefined });
  }
  const a = (/** @type {string} */ text) => aud(Number(text));
  /** @type {[string, string][]} */
  const rows = r.matches.map((m) => [`${m.units} from ${m.parcel.toLowerCase()} (${longDay(m.acquired)}), `
    + `${m.date >= formatDay(discountFrom(/** @type {number} */ (parseDate(m.acquired)))) ? 'held over 12 months' : 'held 12 months or less'}: ${Number(m.capital_loss) ? 'capital loss' : 'capital gain'}`, a(Number(m.capital_loss) ? m.capital_loss : m.capital_gain)]);
  rows.push(['Capital losses applied, before the discount', a(String(Number(r.amounts.losses_applied_to_other_gains) + Number(r.amounts.losses_applied_to_discount_gains)
    + Number(r.amounts.prior_losses_applied_to_other_gains) + Number(r.amounts.prior_losses_applied_to_discount_gains)))],
  ['CGT discount (50%)', a(r.amounts.discount)]);
  const principal = rows.push(r.netCapitalLoss || !r.netCapitalGain && r.carriedForward
    ? ['Net capital losses carried forward', a(r.amounts.net_capital_losses_carried_forward)] : ['Net capital gain', a(r.amounts.net_capital_gain)]) - 1;
  const received = r.holdings.find((h) => h.parcel === 'Received');
  const note = received ? `The ${received.units} ${received.asset} received are held from ${longDay(received.acquired)} with a cost base of ${a(received.cost_base)}`
    : 'Parcels are matched first in, first out';
  return { inputs: cryptoCgtInputsText(input, aud), rows, principal, note };
}
