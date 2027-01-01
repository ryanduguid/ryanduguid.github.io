// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The tourist refund scheme for one traveller's purchases from one registered supplier, exported as accompanied
// baggage: the `tourist-refund` command of ryanduguid/australian-accounting (including its threshold ordering from PR #1064),
// with its inputs, conditions and refusal codes in the order the command checks them. The command reads the GST Act
// compilation 96 (C2026C00081) s 168-5, the GST Regulations 2019 compilation 5 (F2025C01015) Division 168, the WET Act
// compilation 32 (C2026C00149) ss 25-5 and 31-10 and the WET Regulations 2019 (F2019L01154) Division 25, read on
// 24 November 2026 and reread on 29 November 2026. The External Territory route (s 168-5(1A)) is not worked.

import { dateArg, field, flag, longDay as day, money, parseDate, parseDecimal, readFields, refuse, scope, shownCents } from './aa-command.mjs';
import { count, fieldError, pageRun, requireFields } from './money.mjs';

export const TOURIST_REFUND_YEARS = ['2025-26', '2026-27'];
/** The GST Regulations compilation read starts on this day. */
const FIRST_DEPARTURE = Date.UTC(2025, 10, 1) / 86400000;
const MAX_ITEMS = 1000;
const ITEM_FIELDS = ['date', 'taxable_supply', 'wine_tax_refunded_or_credited', 'price', 'gst', 'goods', 'wine_tax_borne',
  'tax_invoice', 'partly_consumed'];
const GOODS = ['general', 'wine', 'other_alcohol', 'tobacco'];

const ACQUIRED = 'GST Act s 168-5(1)(a): the traveller made the acquisition';
const REGISTERED = 'GST Regulations reg 168-5.03: the goods were acquired from a registered entity';
const DEPARTING_AS = 'GST Regulations reg 168-5.06: the traveller leaves other than in the course of employment as the person in charge or command of, or a member of the crew of, an aircraft or ship';
const PORT = 'GST Regulations reg 168-5.07: the traveller leaves at an airport or seaport at which the tourist refund scheme is administered';
const BAGGAGE = 'GST Act s 168-5(1)(c) and GST Regulations reg 168-5.08: the goods are exported as accompanied baggage';
const IN_TIME = 'GST Regulations reg 168-5.10(3): the traveller completes compliance with reg 168-5.10(1) or (2) at least 30 minutes (aircraft) or 60 minutes (ship) before the scheduled departure';
const VERIFIED = 'GST Regulations reg 168-5.10(1), (2), (4) and (5): the traveller presented the tax invoice and what an officer requested, or lodged a completed claim with the tax invoice where the facility allows it, and for checked goods holds the tax invoice endorsed as checked in, requested before presenting';
const THRESHOLD = 'GST Regulations reg 168-5.04: the purchase price of one item, or the total for 2 or more items from the same registered entity, is at least $300; items failing a Subdivision 168-A condition do not count, and a total reached only with items exported too late is refused as unsettled';
const TAXABLE = 'GST Act s 168-5(1)(a) and GST Regulations reg 168-5.02: the supply is a taxable supply (a stated fact; its GST can round to nil under s 9-90)';
const GOODS_KIND = 'GST Regulations reg 168-5.02(a) to (c): not tobacco or tobacco products, and not an alcoholic beverage other than wine on which wine tax is taken to have been borne (WET Act s 31-10)';
const NOT_CONSUMED = 'GST Regulations reg 168-5.02(d): the goods are not partly consumed when the traveller leaves';
const INVOICE = 'GST Regulations reg 168-5.05(2): the acquisition is accompanied by a tax invoice';
const SIXTY_DAYS = 'GST Regulations reg 168-5.09: the goods are exported within 60 days after the day on which they were acquired';
const CASH = "The refund is the unrounded statutory amount displayed to the cent under this worksheet's presentation policy, not a verified ABF settlement amount, and is not rounded for cash: regs 168-5.11 and 25-5.04 round a cash payment to the nearest 5 cents, reg 168-5.14 allows cash only at an airport facility for $200 or less including wine tax, and the ABF states that it does not pay TRS refunds in cash.";

/** @typedef {{condition: string, authority: string, met: boolean}} Condition */
/** @param {string} id @param {string} authority @param {boolean} met @returns {Condition} */
const condition = (id, authority, met) => ({ condition: id, authority, met });
/** @param {Condition[]} rows */
const failing = (rows) => rows.filter((row) => !row.met).map((row) => row.condition);

/** A decimal as the command holds it: sign, coefficient and exponent (at most 0).
 * @typedef {{negative: boolean, coefficient: bigint, exponent: number}} Exact */

/** Python's str() of a decimal with an exponent of at most 0. @param {Exact} x */
function exactText({ negative, coefficient, exponent }) {
  const places = -exponent;
  const digits = String(coefficient).padStart(places + 1, '0');
  const whole = digits.slice(0, digits.length - places);
  return `${negative ? '-' : ''}${whole}${places ? `.${digits.slice(digits.length - places)}` : ''}`;
}

/** `x` in units of 10^-5 dollars. @param {Exact} x */
const fifths = (x) => (x.negative ? -1n : 1n) * x.coefficient * 10n ** BigInt(5 + x.exponent);

/**
 * @typedef {{date: number, price: Exact, cents: bigint, gst: Exact, taxable_supply: boolean, goods: string,
 *   wine_tax_borne: boolean, tax_invoice: boolean, partly_consumed: boolean}} Item
 */

/** @param {Record<string, unknown>} fields @param {string} item @param {string} key */
function required(fields, item, key) {
  if (!Object.hasOwn(fields, key)) refuse('input.missing_field', `${item}: ${key} is required`);
  return fields[key];
}

/** @param {Record<string, unknown>} fields @param {string} item @param {string} key */
function boolean(fields, item, key) {
  const value = required(fields, item, key);
  if (typeof value !== 'boolean') refuse('input.flag_invalid', `${item}: ${key} must be a boolean.`);
  return value;
}

/** An item's amount, kept exact. @param {Record<string, unknown>} fields @param {string} item @param {string} key
 * @returns {[Exact, bigint]} */
function amount(fields, item, key) {
  const value = required(fields, item, key);
  // The command counts UTF-8 bytes, so a space such as U+00A0 counts twice.
  const dec = typeof value === 'string' && new TextEncoder().encode(value).length <= 32 ? parseDecimal(value) : null;
  const cents = money(dec, `${item}: ${key} must be a decimal string, finite and non-negative, at most 2dp and 1e12.`);
  const exact = /** @type {{negative: boolean, coefficient: bigint, exponent: number}} */ (dec);
  return [{ negative: exact.negative, coefficient: exact.coefficient, exponent: exact.exponent }, cents];
}

/** `wine_tax_borne`: required with wine, with no wine tax refunded or credited; both refused with other goods.
 * @param {Record<string, unknown>} fields @param {string} item @param {string} goods */
function wineTaxBorne(fields, item, goods) {
  if (goods !== 'wine') {
    const key = ['wine_tax_borne', 'wine_tax_refunded_or_credited'].find((k) => Object.hasOwn(fields, k));
    if (key !== undefined) refuse('tourist_refund.item_invalid', `${item}: ${key} is taken only with goods wine.`);
    return false;
  }
  if (boolean(fields, item, 'wine_tax_refunded_or_credited')) {
    refuse('tourist_refund.wine_tax_reduced', `${item}: wine tax refunded or credited, or the basis of a wine tax credit entitlement, reduces the wine tax borne (WET Act s 31-10(2) and (3)); how that meets reg 25-5.03's amount is not settled by the sources read.`);
  }
  return boolean(fields, item, 'wine_tax_borne');
}

/** One item's facts, checked in the command's order. @param {unknown} value @param {number} n @param {number} departure
 * @returns {Item} */
function readItem(value, n, departure) {
  const name = `item ${n}`;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) refuse('tourist_refund.item_invalid', `${name} must be an object.`);
  const fields = /** @type {Record<string, unknown>} */ (value);
  const extra = Object.keys(fields).sort((a, b) => (a < b ? -1 : 1)).find((key) => !ITEM_FIELDS.includes(key));
  if (extra !== undefined) refuse('input.field_unknown', `${name}: ${extra} is not an input of an item`);
  const goods = required(fields, name, 'goods');
  if (typeof goods !== 'string' || !GOODS.includes(goods)) refuse('tourist_refund.fact_invalid', `${name}: goods must be one of ${GOODS.join(', ')}.`);
  const date = parseDate(required(fields, name, 'date'));
  if (date === null) refuse('input.date_invalid', `${name}: date must be a YYYY-MM-DD date from 1900 to 2100.`);
  const [price, cents] = amount(fields, name, 'price');
  const [gst, gstCents] = amount(fields, name, 'gst');
  const item = { date, price, cents, gst, taxable_supply: boolean(fields, name, 'taxable_supply'), goods,
    wine_tax_borne: wineTaxBorne(fields, name, goods), tax_invoice: boolean(fields, name, 'tax_invoice'),
    partly_consumed: boolean(fields, name, 'partly_consumed') };
  if (date > departure) refuse('tourist_refund.date_invalid', `${name}: date is after departure_date.`);
  if (!item.taxable_supply && gstCents !== 0n) refuse('tourist_refund.item_invalid', `${name}: gst is above nil on a supply stated not to be taxable.`);
  // GST Act ss 9-70, 9-75 and 9-90: at most one eleventh of the price, rounded half up to the cent.
  const share = (2n * cents + 11n) / 22n;
  if (gstCents > share) {
    refuse('tourist_refund.gst_exceeds_price_share', `${name}: gst ${exactText(gst)} is more than one eleventh of the price ${exactText(price)} (${shownCents(share * 1000n, 5)}), outside the supported basis: an ordinary taxable supply at that price bears at most that (GST Act ss 9-70, 9-75 and 9-90); special valuation rules (s 9-99) and invoice-level allocations are not worked.`);
  }
  return item;
}

/** WET Regulations reg 25-5.03: 29% of half the GST-inclusive price paid, exact; nil unless the item is wine on which
 * wine tax was borne (the command works it for any wine). @param {Item} item @returns {Exact} */
function wineTax(item) {
  if (item.goods !== 'wine' || !item.wine_tax_borne) return { negative: false, coefficient: 0n, exponent: 0 };
  const { negative, coefficient, exponent } = item.price;
  const [half, at] = coefficient % 2n === 0n ? [coefficient / 2n, exponent] : [coefficient * 5n, exponent - 1];
  return { negative, coefficient: half * 29n, exponent: at - 2 };
}

/** The departure day, on or after 1 November 2025 and inside `year`. @param {unknown} value @param {string} year */
function departureDay(value, year) {
  const day = dateArg(value, 'departure_date');
  if (day < FIRST_DEPARTURE) {
    refuse('tourist_refund.departure_not_covered', 'A departure before 1 November 2025 is not covered: only the GST Regulations 2019 compilation 5, in force from that day, was read.');
  }
  const start = Number(year.slice(0, 4));
  if (day < Date.UTC(start, 6, 1) / 86400000 || day > Date.UTC(start + 1, 5, 30) / 86400000) {
    refuse('tourist_refund.departure_outside_year', `departure_date must fall in ${year}.`);
  }
  return day;
}

/**
 * @typedef {{item: number, qualifies: boolean, failing_conditions: string[], wine_tax_borne: string}} ItemRow
 * @typedef {{year: string, eligible: boolean, failing_conditions: string[], conditions: Condition[], items: ItemRow[],
 *   amounts: {qualifying_price: string, gst_refund: string, wine_tax_refund: string, total_refund: string},
 *   notes: string[]}} TouristRefundResult
 */

/** GST Act s 168-5(1) and WET Act s 25-5(1): the conditions and the refund, from the command's call.
 * @param {Record<string, unknown>} call @returns {TouristRefundResult} */
export function touristRefund(call) {
  const fields = readFields(call, 'tourist-refund', [['departure_date', 'raw'], ['departing_by', 'raw'],
    ['crew_or_in_charge_in_employment', 'raw'], ['trs_port', 'raw'], ['accompanied_baggage', 'raw'],
    ['minutes_before_departure', 'raw'], ['verification_complied', 'raw'], ['acquired_by_traveller', 'raw'],
    ['supplier_registered', 'raw'], ['items', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
  const year = scope(fields, TOURIST_REFUND_YEARS);
  const departure = departureDay(field(fields, 'departure_date').value, year);
  const list = field(fields, 'items').value;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_ITEMS) {
    refuse('tourist_refund.item_invalid', `items must be a list of 1 to ${MAX_ITEMS} objects.`);
  }
  const items = list.map((value, i) => readItem(value, i + 1, departure));
  // Each item against Subdivision 168-A and reg 168-5.09; the price of those meeting 168-A whatever their export date.
  /** @type {ItemRow[]} */
  const rows = [];
  /** @type {Array<[Item, Exact]>} */
  const qualifying = [];
  let acquisitionPrice = 0n;
  items.forEach((item, i) => {
    const goodsOk = item.goods === 'general' || (item.goods === 'wine' && item.wine_tax_borne);
    const itemFailing = failing([condition('taxable_supply', TAXABLE, item.taxable_supply),
      condition('goods_kind', GOODS_KIND, goodsOk), condition('not_partly_consumed', NOT_CONSUMED, !item.partly_consumed),
      condition('tax_invoice', INVOICE, item.tax_invoice), condition('within_60_days', SIXTY_DAYS, departure - item.date <= 60)]);
    if (itemFailing.every((f) => f === 'within_60_days')) acquisitionPrice += item.cents;
    const borne = wineTax(item);
    rows.push({ item: i + 1, qualifies: itemFailing.length === 0, failing_conditions: itemFailing, wine_tax_borne: exactText(borne) });
    if (itemFailing.length === 0) qualifying.push([item, borne]);
  });
  // Reg 168-5.04's total, refused when only the items exported too late would bring it to $300.
  const price = qualifying.reduce((sum, [item]) => sum + item.cents, 0n);
  const met = price >= 30000n;
  const by = field(fields, 'departing_by').value;
  if (by !== 'aircraft' && by !== 'ship') refuse('tourist_refund.fact_invalid', 'departing_by must be one of aircraft, ship.');
  const minutes = field(fields, 'minutes_before_departure').value;
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 0 || minutes > 10080) {
    refuse('tourist_refund.fact_invalid', 'minutes_before_departure must be an integer from 0 to 10,080.');
  }
  const conditions = [
    condition('acquired_by_traveller', ACQUIRED, flag(field(fields, 'acquired_by_traveller').value, 'acquired_by_traveller')),
    condition('supplier_registered', REGISTERED, flag(field(fields, 'supplier_registered').value, 'supplier_registered')),
    condition('not_crew_or_in_charge', DEPARTING_AS,
      !flag(field(fields, 'crew_or_in_charge_in_employment').value, 'crew_or_in_charge_in_employment')),
    condition('trs_port', PORT, flag(field(fields, 'trs_port').value, 'trs_port')),
    condition('accompanied_baggage', BAGGAGE, flag(field(fields, 'accompanied_baggage').value, 'accompanied_baggage')),
    condition('verification_complied', VERIFIED, flag(field(fields, 'verification_complied').value, 'verification_complied')),
    condition('presented_in_time', IN_TIME, minutes >= (by === 'aircraft' ? 30 : 60)),
    condition('purchase_threshold', THRESHOLD, met),
  ];
  const failingConditions = failing(conditions);
  // Unsettled only when it decides the claim: another failed condition refuses it whatever the $300 reading (the command
  // reads the departure facts and the other conditions first, as here).
  if (failingConditions.length === 1 && !met && acquisitionPrice >= 30000n) {
    refuse('tourist_refund.threshold_unsettled', "The items meeting Subdivision 168-A reach $300 only with items exported more than 60 days after acquisition; whether those count towards reg 168-5.04's $300 is not settled by the sources read, so the command does not decide it.");
  }
  const eligible = failingConditions.length === 0;
  const paid = eligible ? qualifying : [];
  const gst = paid.reduce((sum, [item]) => sum + fifths(item.gst), 0n);
  const wine = paid.reduce((sum, [, borne]) => sum + fifths(borne), 0n);
  return {
    year, eligible, failing_conditions: failingConditions, conditions, items: rows,
    amounts: { qualifying_price: shownCents(price * 1000n, 5), gst_refund: shownCents(gst, 5), wine_tax_refund: shownCents(wine, 5),
      total_refund: shownCents(gst + wine, 5) },
    notes: [CASH],
  };
}

/** The refund's figures and whether it is payable: what a boundary case on the page states. @param {Record<string, unknown>} call */
export function touristRefundAmounts(call) {
  const { eligible, amounts } = touristRefund(call);
  return { eligible, ...amounts };
}

/** The item rows the page offers. */
const FORM_ITEMS = [1, 2, 3];
/** The conditions not met, in words. @param {string[]} ids */
const unmet = (ids) => (ids.length ? ids.map((id) => id.replaceAll('_', ' ')).join('; ') : 'None');

/** The financial year holding a YYYY-MM-DD day; the first year read for any other text, so its date refusal shows.
 * @param {string} iso */
function yearOf(iso) {
  const parts = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso);
  if (!parts) return TOURIST_REFUND_YEARS[0];
  const start = Number(parts[1]) - (Number(parts[2]) < 7 ? 1 : 0);
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The command's call from the page's form, its year taken from the departure day; an item row with no goods chosen is
 * left out. @param {(name: string) => string} value */
export function touristRefundFormInput(value) {
  const yes = (/** @type {string} */ name) => value(name) === 'yes';
  const minutes = value('minutes');
  const items = FORM_ITEMS.filter((n) => value(`goods-${n}`) !== '').map((n) => {
    const goods = value(`goods-${n}`);
    requireFields(value, [[`date-${n}`, `the day item ${n} was bought`], [`price-${n}`, `the price of item ${n}`],
      [`gst-${n}`, `the GST on the tax invoice for item ${n}, or 0`]]);
    return { date: value(`date-${n}`), price: value(`price-${n}`), gst: value(`gst-${n}`), goods, taxable_supply: yes(`taxable-${n}`),
      tax_invoice: yes(`invoice-${n}`), partly_consumed: yes(`consumed-${n}`),
      ...(goods === 'wine' ? { wine_tax_borne: yes(`borne-${n}`), wine_tax_refunded_or_credited: yes(`reduced-${n}`) } : {}) };
  });
  return { departure_date: value('departure'), departing_by: value('by'), crew_or_in_charge_in_employment: yes('crew'), trs_port: yes('port'),
    accompanied_baggage: yes('baggage'), minutes_before_departure: /^\d{1,5}$/.test(minutes) ? Number(minutes) : minutes,
    verification_complied: yes('verified'), acquired_by_traveller: yes('acquired'), supplier_registered: yes('registered'),
    year: yearOf(value('departure')), scope_confirmed: true, items };
}

/** How the page writes a call. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function touristRefundInputsText(x, aud) {
  const items = x.items.map((/** @type {Record<string, any>} */ item, /** @type {number} */ i) => `item ${i + 1} ${item.goods.replace('_', ' ')} `
    + `bought ${day(item.date)}, ${aud(Number(item.price))} with ${aud(Number(item.gst))} GST`);
  return `${x.year}; leaving by ${x.departing_by} on ${day(x.departure_date)}, at the TRS facility ${count(x.minutes_before_departure, 'minute')} before departure; `
    + items.join('; ');
}

/** The field to mark for a refusal, by code; an item's takes the item's number. */
const REFUSED_FIELDS = new Map([['period.unsupported', 'departure'], ['tourist_refund.departure_not_covered', 'departure'],
  ['tourist_refund.item_invalid', 'gst'], ['tourist_refund.gst_exceeds_price_share', 'gst']]);

/** A refusal with the field to mark, an item numbered by its row on the page rather than its place among those sent.
 * @param {unknown} error @param {(name: string) => string} value @param {(value: number) => string} aud @returns {never} */
function touristRefusal(error, value, aud) {
  const refused = /** @type {Error & { code: string }} */ (error);
  const field = REFUSED_FIELDS.get(refused.code);
  if (refused.code === 'period.unsupported') throw fieldError(`Enter a departure day from 1 November 2025 to 30 June 20${TOURIST_REFUND_YEARS[TOURIST_REFUND_YEARS.length - 1].slice(-2)}.`, 'departure');
  const [, place, why] = /^item (\d): (.*)$/.exec(refused.message) ?? [];
  if (!place) throw Object.assign(refused, { field });
  const n = FORM_ITEMS.filter((row) => value(`goods-${row}`) !== '')[Number(place) - 1];
  if (refused.code === 'tourist_refund.date_invalid') throw fieldError(`Enter the day item ${n} was bought, on or before the departure day.`, `date-${n}`);
  const words = why.replace(/^gst (\S+) is more than one eleventh of the price (\S+) \((\S+)\)/, (_, gst, price, most) =>
    `the GST of ${aud(Number(gst))} is more than one eleventh of the price of ${aud(Number(price))} (${aud(Number(most))})`).replace(/^gst is/, 'the GST is');
  throw Object.assign(refused, { message: `Item ${n}: ${words}`, field: field && `${field}-${n}` });
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function touristRefundResult(value, aud) {
  const input = touristRefundFormInput(value);
  let r;
  try {
    r = pageRun(() => touristRefund(input));
  } catch (error) {
    return touristRefusal(error, value, aud);
  }
  const money = (/** @type {string} */ text) => aud(Number(text));
  return { inputs: touristRefundInputsText(input, aud), principal: 0, note: r.notes.join(' ').replace(/\.$/, ''),
    rows: [['Total refund', money(r.amounts.total_refund)], ['GST refund', money(r.amounts.gst_refund)],
      ['Wine tax refund', money(r.amounts.wine_tax_refund)], ['Price of the qualifying items', money(r.amounts.qualifying_price)],
      ['Conditions not met', unmet(r.failing_conditions)]],
    tables: { conditions: r.conditions.map((c) => [c.authority, c.met ? 'Met' : 'Not met']),
      items: r.items.map((row) => [`Item ${row.item}`, row.qualifies ? 'Yes' : 'No', unmet(row.failing_conditions), money(row.wine_tax_borne)]) } };
}
