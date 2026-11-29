// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The GST-free share of one tax period's trading sales and trading stock purchases under a food retailer's simplified
// accounting method (GST Act Division 123): the `gst-food-retailer-sam` command of ryanduguid/australian-accounting
// (main at 709311b) ported line for line, with its inputs, conditions, refusal codes and 40-digit arithmetic in the
// order the command checks them. The methods are those of F2017L01274 (business norms, stock purchases and snapshot
// methods), F2025L01055 (supermarkets and convenience stores) and F2026L01275 (restaurants, cafes and caterers), read
// with the GST Act compilation 96 (C2026C00081) on 24 November 2026 and reread on 30 November 2026.

import { dateArg, field, monthsEnd, parseDecimal, readFields, refuse, scope, yearStart } from './aa-command.mjs';

export const GST_FOOD_YEARS = ['2017-18', '2018-19', '2019-20', '2020-21', '2021-22', '2022-23', '2023-24', '2024-25',
  '2025-26', '2026-27'];

/** The optional inputs, in the command's order, with how the command reads each. */
const OPTIONAL = /** @type {const} */ ([['total_sales', 'dec'], ['retailer_type', 'raw'], ['stock_role', 'raw'],
  ['fuel_and_post_sales', 'dec'], ['fuel_and_post_purchases', 'dec'], ['pbs_sales', 'dec'], ['non_pbs_sales', 'dec'],
  ['otc_sales', 'dec'], ['non_pbs_purchases', 'dec'], ['otc_purchases', 'dec'], ['gst_free_purchases', 'dec'],
  ['gst_free_sales', 'dec'], ['purchases_sample', 'raw'], ['first_tax_period_sample', 'raw'], ['sales_sample', 'raw'],
  ['product_lines', 'raw'], ['trading_started', 'raw'], ['method_started', 'raw']]);

export const GST_FOOD_METHODS = ['business_norms', 'stock_purchases_every_period', 'stock_purchases_two_samples',
  'stock_purchases_five_percent', 'snapshot_every_period', 'snapshot_two_samples', 'snapshot_five_percent',
  'supermarket_sales_percentage', 'restaurant_purchases_snapshot'];

/** @typedef {[string, 'true' | 'false' | 'cap', string]} Condition */
/** @type {Condition[]} */
const RETAIL_2017 = [
  ['same_premises_taxable_and_gst_free_food', 'true', 'F2017L01274 s 4(1)(a): sells taxable and GST-free food from the same premises'],
  ['sam_turnover', 'cap', "F2017L01274 s 4(1)(b) and s 8 'SAM turnover': $2 million or less"],
  ['adequate_point_of_sale_equipment', 'false', 'F2017L01274 s 4(1)(c): does not have adequate point-of-sale equipment'],
];
/** @type {Condition} */
const FIVE_PERCENT = ['projected_gst_free_at_most_5_percent', 'true',
  'F2017L01274 s 6(5) or s 7(5): the projected GST-free share is not more than 5% (exactly 5% qualifies)'];
/** @type {Condition} */
const DEFINITION = ['retailer_type_definition_met', 'true',
  'F2017L01274 s 5 and s 8: the business meets every part of the definition of its retailer_type'];
/** @type {Condition[]} */
const SUPERMARKET_CONDITIONS = [
  ['registered_throughout', 'true', 'F2025L01055 s 6(a)'],
  ['mainly_supermarket_or_convenience_range', 'true', 'F2025L01055 s 6(b)'],
  ['converted_taxable_sales_under_5_percent', 'true', 'F2025L01055 s 6(c)'],
  ['gst_turnover', 'cap', 'F2025L01055 s 6(d): GST turnover does not exceed $2 million'],
  ['adequate_point_of_sale_equipment', 'true', 'F2025L01055 s 6(e)'],
  ['mainly_sells_fuel', 'false', 'F2025L01055 s 6(f)'],
  ['section_7_3_goods_left_out', 'true', 'F2025L01055 s 7(3): trading_stock_purchases, gst_free_sales and total_sales leave out goods not held for sale or exchange, goods outside the range commonly sold at supermarkets or convenience stores, goods held in substantially greater quantity or variety and alcoholic beverages'],
];
/** @type {Condition[]} */
const RESTAURANT_CONDITIONS = [
  ['registered_throughout', 'true', 'F2026L01275 s 6(a)'],
  ['restaurant_cafe_or_catering', 'true', 'F2026L01275 s 6(b)'],
  ['gst_turnover', 'cap', 'F2026L01275 s 6(c) and GST Act s 123-7(2): GST turnover does not exceed $2 million'],
];

/** The conditions of `method`. @param {string} method @returns {Condition[]} */
export function gstFoodConditions(method) {
  if (method === 'supermarket_sales_percentage') return SUPERMARKET_CONDITIONS;
  if (method === 'restaurant_purchases_snapshot') return RESTAURANT_CONDITIONS;
  if (method.endsWith('five_percent')) return [...RETAIL_2017, FIVE_PERCENT];
  if (method === 'business_norms') return [...RETAIL_2017, DEFINITION];
  return RETAIL_2017;
}

/** The day each determination commenced (the day after registration). @param {string} method */
const commences = (method) => ({ supermarket_sales_percentage: '2025-09-09', restaurant_purchases_snapshot: '2026-09-24' })[method] ?? '2017-09-28';

// A decimal in the command's 40-digit context: a sign (kept for nil), a coefficient and an exponent.
/** @typedef {{neg: boolean, c: bigint, e: number}} D */
const PRECISION = 40;
const TEN = 10n;
/** @param {bigint} n */
const digits = (n) => n.toString().length;
/** @param {string} text @returns {D} */
const lit = (text) => {
  const p = /** @type {{negative: boolean, coefficient: bigint, exponent: number}} */ (parseDecimal(text));
  return { neg: p.negative, c: p.coefficient, e: p.exponent };
};
/** `q` plus the fraction `num / den`, rounded half even to an integer. @param {bigint} q @param {bigint} num @param {bigint} den */
const halfEven = (q, num, den) => (2n * num > den || (2n * num === den && q % 2n === 1n) ? q + 1n : q);
/** `x` rounded half even to 40 digits. @param {D} x @returns {D} */
function round(x) {
  const k = digits(x.c) - PRECISION;
  if (k <= 0) return x;
  const scale = TEN ** BigInt(k);
  return { neg: x.neg, c: halfEven(x.c / scale, x.c % scale, scale), e: x.e + k };
}
/** @param {D} a @param {D} b @returns {D} */
const mul = (a, b) => round({ neg: a.neg !== b.neg, c: a.c * b.c, e: a.e + b.e });
/** @param {D} a @param {D} b @returns {D} */
function div(a, b) {
  const s = Math.max(0, PRECISION + 1 + digits(b.c) - digits(a.c));
  const num = a.c * TEN ** BigInt(s);
  const q = num / b.c;
  const r = num % b.c;
  const k = Math.max(0, digits(q) - PRECISION);
  const scale = TEN ** BigInt(k);
  return { neg: a.neg !== b.neg, c: halfEven(q / scale, (q % scale) * b.c + r, scale * b.c), e: a.e - b.e - s + k };
}
/** @param {D} x @param {number} e */
const at = (x, e) => (x.neg ? -1n : 1n) * x.c * TEN ** BigInt(x.e - e);
/** `a - b`. @param {D} a @param {D} b @returns {D} */
function sub(a, b) {
  const e = Math.min(a.e, b.e);
  const n = at(a, e) - at(b, e);
  const zeroSign = a.c === 0n && b.c === 0n && a.neg && !b.neg;
  return round({ neg: n < 0n || (n === 0n && zeroSign), c: n < 0n ? -n : n, e });
}
/** `a + b`. @param {D} a @param {D} b @returns {D} */
const add = (a, b) => sub(a, { ...b, neg: !b.neg });
/** @param {D} a @param {D} b */
const cmp = (a, b) => {
  const e = Math.min(a.e, b.e);
  const [x, y] = [at(a, e), at(b, e)];
  return x > y ? 1 : x < y ? -1 : 0;
};
/** @param {D} x */
const isZero = (x) => x.c === 0n;
/** The amount to the cent, half up, as the command renders it. @param {D} x */
export function cents(x) {
  const k = -2 - x.e;
  let n = x.c;
  if (k < 0) n *= TEN ** BigInt(-k);
  else if (k > 0) {
    const scale = TEN ** BigInt(k);
    n = n / scale + (2n * (n % scale) >= scale ? 1n : 0n);
  }
  return `${x.neg ? '-' : ''}${n / 100n}.${String(n % 100n).padStart(2, '0')}`;
}
/** The decimal as the command prints a stated figure (exponent at most 0). @param {D} x */
function text(x) {
  const places = -x.e;
  const all = String(x.c).padStart(places + 1, '0');
  return `${x.neg ? '-' : ''}${all.slice(0, all.length - places)}${places ? `.${all.slice(all.length - places)}` : ''}`;
}
const ZERO = lit('0');
const HUNDRED = lit('100');

const AMOUNT = 'Amounts must be finite non-negative Decimals, at most 2dp and 1e12.';
/** An amount the command takes, exact. @param {import('./aa-command.mjs').Dec | null} dec @param {string} [message] @returns {D} */
function money(dec, message = AMOUNT) {
  if (!dec || !dec.finite || dec.exponent < -2 || (dec.negative && dec.coefficient > 0n)
    || dec.coefficient * TEN ** BigInt(2 + dec.exponent) > 10n ** 14n) refuse('input.amount_invalid', message);
  return { neg: dec.negative, c: dec.coefficient, e: dec.exponent };
}
/** An optional input as the command passed it: a decimal string parsed, else its raw value. */
/** @typedef {import('./aa-command.mjs').Field} Field */
/** @param {Field} f */
const fieldMoney = (f) => money(f.dec);

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {Record<string, unknown>} fields @param {string} item @param {string} key */
function required(fields, item, key) {
  if (!Object.hasOwn(fields, key)) refuse('input.missing_field', `${item}: ${key} is required`);
  return fields[key];
}
/** A stated amount: a decimal string of at most 32 UTF-8 bytes. @param {Record<string, unknown>} fields @param {string} item @param {string} key */
function amount(fields, item, key) {
  const value = required(fields, item, key);
  const dec = typeof value === 'string' && new TextEncoder().encode(value).length <= 32 ? parseDecimal(value) : null;
  return money(dec, `${item}: ${key} must be a decimal string, finite and non-negative, at most 2dp and 1e12.`);
}
/** @param {Record<string, unknown>} fields @param {string} item @param {string} what @param {readonly string[]} allowed */
function knownKeys(fields, item, what, allowed) {
  const key = Object.keys(fields).sort((a, b) => (a < b ? -1 : 1)).find((k) => !allowed.includes(k));
  if (key !== undefined) refuse('input.field_unknown', `${item}: ${key} is not an input of ${what}`);
}
/** @param {unknown} value @param {string} name @returns {Record<string, unknown>} */
function object(value, name) {
  if (!isObject(value)) refuse('input.not_object', `${name} must be an object of stated facts.`);
  return value;
}

/** Refuses unless every condition is met, naming each that is not. @param {unknown} value @param {Condition[]} conditions */
function eligible(value, conditions) {
  const fields = object(value, 'eligibility');
  knownKeys(fields, 'eligibility', 'this method', conditions.map((c) => c[0]));
  const failing = [];
  for (const [key, want, authority] of conditions) {
    let met;
    if (want === 'cap') met = cmp(amount(fields, 'eligibility', key), lit('2000000')) <= 0;
    else {
      const v = required(fields, 'eligibility', key);
      if (typeof v !== 'boolean') refuse('input.flag_invalid', `eligibility: ${key} must be a boolean.`);
      met = v === (want === 'true');
    }
    if (!met) failing.push(`${key} (${authority})`);
  }
  if (failing.length) refuse('gst_food_retailer_sam.not_eligible', `The method is not available: not met: ${failing.join('; ')}.`);
}

/** @typedef {{start: number, end: number, first: number, january: number}} Period */
/** @param {number} y @param {number} m @param {number} d */
const day = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;
/** @param {string} iso */
const isoDay = (iso) => /** @type {number} */ (dateArg(iso, 'date'));
const formatDay = (/** @type {number} */ n) => new Date(n * 86400000).toISOString().slice(0, 10);

/** The tax period inside the financial year. @param {unknown} startValue @param {unknown} endValue @param {string} year @param {string} from */
function period(startValue, endValue, year, from) {
  const y = Number(year.slice(0, 4));
  const [first, last] = [yearStart(y), day(y + 1, 6, 30)];
  const start = dateArg(startValue, 'tax_period_start');
  const end = dateArg(endValue, 'tax_period_end');
  if (!(first <= start && start <= end && end <= last)) {
    refuse('gst_food_retailer_sam.tax_period_invalid', `tax_period_start to tax_period_end must be a period within ${year} (${formatDay(first)} to ${formatDay(last)}).`);
  }
  if (start < isoDay(from)) {
    refuse('gst_food_retailer_sam.method_not_in_force', `The method's determination commenced on ${from}; a choice takes effect from the start of a tax period (GST Act s 123-10(3)), so a tax period starting before then is not worked.`);
  }
  return { start, end, first, january: day(y + 1, 1, 1) };
}
/** Wholly in July to December (true), wholly in January to June (false) or across 31 December (null). @param {Period} p */
const half = (p) => (p.end < p.january ? true : p.start >= p.january ? false : null);

/** @param {Period} p @param {boolean} july @returns {[number, number]} */
function ordinaryWindow(p, july) {
  const y = new Date(p.first * 86400000).getUTCFullYear();
  return july ? [day(y, 6, 1), day(y, 7, 31)] : [day(y, 12, 1), day(y + 1, 1, 31)];
}
/** The 2017 sample window (F2017L01274 ss 6(4) and 7(3)). @param {Period} p @param {boolean} july @param {number | null} started
 * @returns {[number, number]} */
function window(p, july, started) {
  const ordinary = ordinaryWindow(p, july);
  if (started === null) return ordinary;
  const halfStart = july ? p.first : p.january;
  if (started < halfStart) return [Math.max(ordinary[0], started), ordinary[1]];
  if (july) return [started, monthsEnd(started, 2)];
  return refuse('gst_food_retailer_sam.new_business_unsettled', 'F2017L01274 ss 6(4) and 7(3) replace only the first sample period (1 June to 31 July, for July to December) for a business that starts during the year; a business that starts trading in January to June is not worked.');
}

/** @typedef {{gst_free: D, total: D}} Sample */
/** @param {string} name @param {string} why @returns {never} */
const sampleInvalid = (name, why) => refuse('gst_food_retailer_sam.sample_invalid', `${name}: ${why}.`);
/** A sample period's figures, once its dates fall in the window. @param {unknown} value @param {string} name @param {number} days @param {[number, number]} win */
function sample(value, name, days, [low, high]) {
  const fields = object(value, name);
  knownKeys(fields, name, 'a sample', ['start', 'end', 'gst_free', 'total']);
  const date = (/** @type {string} */ key) => {
    const v = required(fields, name, key);
    return dateArg(typeof v === 'string' ? v : '', `${name}.${key}`);
  };
  const start = date('start');
  const end = date('end');
  if (end - start + 1 !== days) sampleInvalid(name, `a sample is ${days} consecutive days counting both ends`);
  if (start < low || end > high) sampleInvalid(name, `the sample must fall within ${formatDay(low)} to ${formatDay(high)}`);
  const gstFree = amount(fields, name, 'gst_free');
  const total = amount(fields, name, 'total');
  if (isZero(total) || cmp(gstFree, total) > 0) sampleInvalid(name, 'total must be more than nil and at least gst_free');
  return { gst_free: gstFree, total };
}

const COMMENCES_2026 = day(2026, 9, 24);
/** @param {Period} p @param {[number, number]} ordinary @param {number} firstEligible @param {boolean} isFirst @param {number | null} started @param {number} m
 * @returns {[number, number]} */
function methodStartedWindow(p, ordinary, firstEligible, isFirst, started, m) {
  if (m + 27 <= ordinary[1]) return [m, ordinary[1]];
  if (m >= p.start) {
    if (started !== null && started >= p.start) return [started, Math.max(monthsEnd(started, 2), p.end)];
    return [started === null ? p.start : Math.max(p.start, started), p.end];
  }
  if (!isFirst && m >= firstEligible) {
    const low = started === null ? firstEligible : Math.max(firstEligible, started);
    const high = started !== null && started >= firstEligible && started + 27 > ordinary[1]
      ? Math.max(monthsEnd(started, 2), p.start - 1) : p.start - 1;
    return [low, high];
  }
  return refuse('gst_food_retailer_sam.new_business_unsettled', 'F2026L01275 s 7(d) gives a 4-week sample within the tax period only when the retailer starts using the method during an eligible tax period and paragraphs (a) and (b) cannot apply.');
}
/** @param {Period} p @param {[number, number]} ordinary @param {number} firstEligible @param {boolean} isFirst @param {number} t @returns {[number, number]} */
function tradingStartedWindow(p, ordinary, firstEligible, isFirst, t) {
  if (t + 27 <= ordinary[1]) return [t, ordinary[1]];
  if (t >= p.start || (!isFirst && t >= firstEligible)) return [t, monthsEnd(t, 2)];
  return refuse('gst_food_retailer_sam.new_business_unsettled', 'F2026L01275 s 7(c) gives the first 2 months of trading only when the business starts trading during an eligible tax period and paragraphs (a) and (b) cannot apply.');
}
/** Whether `p` is the first tax period in its half under F2026L01275 s 7, and the 4-week sample window.
 * @param {Period} p @param {boolean} july @param {number | null} started @param {number | null} methodStarted @returns {[boolean, [number, number]]} */
function restaurantPlan(p, july, started, methodStarted) {
  if (started !== null && methodStarted !== null && methodStarted < started) {
    refuse('gst_food_retailer_sam.sample_invalid', 'method_started cannot be before trading_started.');
  }
  const ordinary = ordinaryWindow(p, july);
  const halfStart = july ? p.first : p.january;
  const firstEligible = halfStart < COMMENCES_2026 ? day(2026, 10, 1) : halfStart;
  const isFirst = p.start <= firstEligible || (started !== null && started >= p.start) || (methodStarted !== null && methodStarted >= p.start);
  /** @type {[number, number]} */
  let win;
  if (methodStarted !== null && methodStarted >= halfStart) win = methodStartedWindow(p, ordinary, firstEligible, isFirst, started, methodStarted);
  else if (started !== null && started >= halfStart) win = tradingStartedWindow(p, ordinary, firstEligible, isFirst, started);
  else win = [Math.max(ordinary[0], started ?? ordinary[0], methodStarted ?? ordinary[0]), ordinary[1]];
  return [isFirst, win];
}

/** The optional inputs given, read by name; any left unread is refused. */
class Given {
  /** @param {Map<string, Field>} fields @param {string} method */
  constructor(fields, method) {
    this.items = OPTIONAL.map(([key]) => key).filter((key) => fields.has(key));
    this.fields = fields;
    this.method = method;
    /** @type {Set<string>} */
    this.read = new Set();
  }

  /** @param {string} key @returns {Field | undefined} */
  may(key) {
    this.read.add(key);
    return this.fields.get(key);
  }

  /** @param {string} key @returns {Field} */
  need(key) {
    const found = this.may(key);
    if (!found) refuse('input.missing_field', `${key} is required for method ${this.method}.`);
    return found;
  }

  done() {
    const key = this.items.find((k) => !this.read.has(k));
    if (key !== undefined) refuse('input.field_unknown', `${key} is not an input of method ${this.method} as given.`);
  }
}

/** The day trading started, in the year and on or before the period's end. @param {Field | undefined} given @param {Period} p */
function startedDay(given, p) {
  if (!given) return null;
  const d = dateArg(given.value, 'trading_started');
  if (d < p.first || d > p.end) refuse('gst_food_retailer_sam.sample_invalid', 'trading_started must fall in the financial year, on or before tax_period_end.');
  return d;
}
/** The day the retailer started using the restaurant method (F2026L01275 s 7(d)). @param {Field | undefined} given @param {Period} p */
function methodStartedDay(given, p) {
  if (!given) return null;
  const d = dateArg(given.value, 'method_started');
  if (d < p.first || d < COMMENCES_2026 || d > p.end) {
    refuse('gst_food_retailer_sam.sample_invalid', 'method_started must fall from 2026-09-24 within the financial year, on or before tax_period_end.');
  }
  return d;
}

const NORMS = 'F2017L01274 s 5(1) table: the business norms percentages for GST-free trading sales and GST-free trading acquisitions';
const RURAL = 'F2017L01274 s 5(2): fuel and Australia Post agency amounts deducted, then 22.5% (converter) or 30% (reseller) of sales and 30% of acquisitions';
const PHARMACY_SALES = 'F2017L01274 s 5(3)(a): PBS prescription sales, plus 98% of non-PBS prescription sales and 47.5% of over-the-counter sales';
const PHARMACY_PURCHASES = "F2017L01274 s 5(3)(b), as the ATO reads it ('Pharmacies that also sell food'): 0% of non-PBS prescription and 2% of over-the-counter trading stock purchases";
const EVERY = 'F2017L01274 s 6(3) (and s 7(4)(a)): actual GST-free trading acquisitions; GST-free sales as their share of trading stock acquisitions times total trading sales';
const PURCHASE_SAMPLE = 'F2017L01274 s 6(4) (and s 7(3)(a)): the 4-week sample period percentage of GST-free trading acquisitions';
const SALES_SAMPLE = 'F2017L01274 s 7(3)(b): the 2-week sample period percentage of GST-free trading sales';
const MARKUP = 'F2017L01274 s 6(6)(b) (and s 7(7)): each product line resold GST-free, its GST-free acquisitions with its mark-up';
const SUPERMARKET = 'F2025L01055 s 7(1), input tax credits steps 1 to 7';
const RESTAURANT = "F2026L01275 s 7: the relevant 4-week sample period's proportion of GST-free trading stock acquisitions, then one-eleventh of the rest";
const REST = 'The total less the GST-free part';

const TYPES = ['cake_shop', 'continental_delicatessen', 'convenience_store', 'fresh_fish_shop', 'health_food_shop', 'hot_bread_shop',
  'rural_convenience_store', 'pharmacy'];
/** (type, sales norm, purchases norm) of F2017L01274 s 5(1) and (2). */
const NORM_TABLE = new Map([['cake_shop', ['2', '95']], ['continental_delicatessen', ['85', '90']], ['convenience_store converter', ['22.5', '30']],
  ['convenience_store reseller', ['30', '30']], ['fresh_fish_shop', ['35', '98']], ['health_food_shop', ['35', '35']], ['hot_bread_shop', ['50', '75']],
  ['rural_convenience_store converter', ['22.5', '30']], ['rural_convenience_store reseller', ['30', '30']]]);

/** @typedef {{id: string, authority: string, value: D}} Step */
/** @typedef {{steps: Step[], rates: Array<[string, string]>}} Worked */
/** @param {string} id @param {string} authority @param {D} value @returns {Step} */
const step = (id, authority, value) => ({ id, authority, value });
/** @param {string} what @returns {never} */
const exceeds = (what) => refuse('gst_food_retailer_sam.amount_exceeds_total', `${what}.`);
/** @param {string} what @returns {never} */
const nil = (what) => refuse('gst_food_retailer_sam.total_nil', `${what} must be more than nil for this method.`);
/** `a x n / 100`. @param {D} a @param {D} n */
const percent = (a, n) => div(mul(a, n), HUNDRED);
/** `a x b / c`. @param {D} a @param {D} b @param {D} c */
const share = (a, b, c) => div(mul(a, b), c);

/** @param {Given} given @param {string[]} allowed */
function role(given, allowed) {
  const value = given.need('stock_role').value;
  if (typeof value === 'string' && ['converter', 'reseller'].includes(value) && allowed.includes(value)) return value;
  return refuse('gst_food_retailer_sam.stock_role_invalid', `stock_role must be ${allowed.join(' or ')} for method ${given.method} (F2017L01274 s 6(1) and s 8: the stock purchases methods are for resellers only).`);
}
/** @param {Given} given */
const salesOf = (given) => fieldMoney(given.need('total_sales'));

/** The sales pair then the purchases pair. @param {[D, Step] | null} sales @param {D} purchases @param {Step} free */
function pairs(sales, purchases, free) {
  const steps = [];
  if (sales) steps.push(sales[1], step('other_sales', REST, sub(sales[0], sales[1].value)));
  steps.push(free, step('other_purchases', REST, sub(purchases, free.value)));
  return steps;
}
/** Actual GST-free trading stock purchases, at most the total. @param {Given} given @param {D} purchases */
function actual(given, purchases) {
  const free = fieldMoney(given.need('gst_free_purchases'));
  if (cmp(free, purchases) > 0) exceeds('gst_free_purchases cannot exceed trading_stock_purchases');
  return step('gst_free_purchases', EVERY, free);
}
/** @param {Given} given @param {Period} p @returns {[number, number]} */
function halfWindow(given, p) {
  const july = half(p);
  if (july === null) {
    refuse('gst_food_retailer_sam.tax_period_spans_halves', 'Each sample period percentage applies to tax periods in July to December or in January to June (F2017L01274 s 6(4) and s 7(3)); a tax period running across 31 December is not worked.');
  }
  return window(p, july, startedDay(given.may('trading_started'), p));
}
/** @param {string} name @param {Sample} s @returns {Array<[string, string]>} */
const sampleRates = (name, s) => [[`${name}_gst_free`, text(s.gst_free)], [`${name}_total`, text(s.total)]];
/** @param {Given} given @param {D} sales @param {[number, number]} win @param {Array<[string, string]>} rates */
function salesFromSample(given, sales, win, rates) {
  const s = sample(given.need('sales_sample').value, 'sales_sample', 14, win);
  rates.push(...sampleRates('sales_sample', s));
  return step('gst_free_sales', SALES_SAMPLE, share(sales, s.gst_free, s.total));
}
/** @param {Given} given @param {string} key @param {D} purchases @param {[number, number]} win @param {Array<[string, string]>} rates
 * @returns {[Step, Sample]} */
function sampleShare(given, key, purchases, win, rates) {
  const s = sample(given.need(key).value, key, 28, win);
  rates.push(...sampleRates(key, s));
  return [step('gst_free_purchases', PURCHASE_SAMPLE, share(purchases, s.gst_free, s.total)), s];
}

/** @param {string} m @param {Given} given @param {Period} p @param {D} purchases @returns {Worked} */
function every(m, given, p, purchases) {
  const sales = salesOf(given);
  const free = actual(given, purchases);
  /** @type {Array<[string, string]>} */
  const rates = [];
  let freeSales;
  if (m === 'stock_purchases_every_period') {
    role(given, ['reseller']);
    given.done();
    if (isZero(purchases)) nil('trading_stock_purchases');
    freeSales = step('gst_free_sales', EVERY, share(sales, free.value, purchases));
  } else {
    const win = halfWindow(given, p);
    freeSales = salesFromSample(given, sales, win, rates);
    given.done();
  }
  return { steps: pairs([sales, freeSales], purchases, free), rates };
}
/** @param {string} m @param {Given} given @param {Period} p @param {D} purchases @returns {Worked} */
function samples(m, given, p, purchases) {
  const sales = salesOf(given);
  const stock = m === 'stock_purchases_two_samples';
  if (stock) role(given, ['reseller']);
  const win = halfWindow(given, p);
  /** @type {Array<[string, string]>} */
  const rates = [];
  const [free, s] = sampleShare(given, 'purchases_sample', purchases, win, rates);
  const freeSales = stock ? step('gst_free_sales', PURCHASE_SAMPLE, share(sales, s.gst_free, s.total)) : salesFromSample(given, sales, win, rates);
  given.done();
  return { steps: pairs([sales, freeSales], purchases, free), rates };
}
/** Each product line resold GST-free: its GST-free purchases and mark-up. @param {Given} given @param {Array<[string, string]>} rates
 * @returns {[Step, D]} */
function lines(given, rates) {
  const items = given.need('product_lines').value;
  if (!Array.isArray(items)) return refuse('input.not_object', 'product_lines must be a list of 1 to 50 product lines.');
  if (items.length === 0 || items.length > 50) refuse('input.count_invalid', 'product_lines must hold 1 to 50 product lines.');
  let total = ZERO;
  let bought = ZERO;
  items.forEach((item, i) => {
    const name = `product line ${i + 1}`;
    if (!isObject(item)) refuse('input.not_object', `${name} must be an object.`);
    knownKeys(item, name, 'a product line', ['gst_free_purchases', 'markup_percent']);
    const cost = amount(item, name, 'gst_free_purchases');
    const markup = amount(item, name, 'markup_percent');
    total = add(total, div(mul(cost, add(HUNDRED, markup)), HUNDRED));
    bought = add(bought, cost);
    rates.push([`line_${i + 1}_gst_free_purchases`, text(cost)], [`line_${i + 1}_markup_percent`, text(markup)]);
  });
  return [step('gst_free_sales', MARKUP, total), bought];
}
/** @param {string} m @param {Given} given @param {Period} p @param {D} purchases @returns {Worked} */
function five(m, given, p, purchases) {
  const sales = salesOf(given);
  if (m === 'stock_purchases_five_percent') role(given, ['reseller']);
  /** @type {Array<[string, string]>} */
  const rates = [];
  const sampled = m === 'snapshot_five_percent' && given.may('purchases_sample') !== undefined;
  const free = sampled ? sampleShare(given, 'purchases_sample', purchases, halfWindow(given, p), rates)[0] : actual(given, purchases);
  const [freeSales, bought] = lines(given, rates);
  given.done();
  if (!sampled && cmp(bought, free.value) > 0) exceeds("the product lines' gst_free_purchases cannot exceed gst_free_purchases");
  return { steps: pairs([sales, freeSales], purchases, free), rates };
}
/** @param {string} authority @param {D} other */
const credits = (authority, other) => step('trading_stock_input_tax_credits', authority, div(other, lit('11')));
/** @param {Given} given @param {D} purchases @returns {Worked} */
function supermarket(given, purchases) {
  const sales = salesOf(given);
  const free = fieldMoney(given.need('gst_free_sales'));
  given.done();
  if (isZero(sales)) nil('total_sales');
  if (cmp(free, sales) > 0) exceeds('gst_free_sales cannot exceed total_sales');
  const steps = pairs([sales, step('gst_free_sales', SUPERMARKET, free)], purchases,
    step('gst_free_purchases', SUPERMARKET, share(purchases, free, sales)));
  steps.push(credits(SUPERMARKET, /** @type {Step} */ (steps.at(-1)).value));
  return { steps, rates: [] };
}
/** @param {Given} given @param {Period} p @param {D} purchases @returns {Worked} */
function restaurant(given, p, purchases) {
  const started = startedDay(given.may('trading_started'), p);
  const methodStarted = methodStartedDay(given.may('method_started'), p);
  const july = half(p);
  if (july === null) {
    refuse('gst_food_retailer_sam.tax_period_spans_halves', 'F2026L01275 s 7 gives a sample period for a tax period wholly in July to December or wholly in January to June.');
  }
  const [isFirst, win] = restaurantPlan(p, july, started, methodStarted);
  /** @type {Array<[string, string]>} */
  const rates = [];
  if (!isFirst && given.may('purchases_sample') !== undefined) {
    refuse('gst_food_retailer_sam.first_period_sample_required', 'F2026L01275 s 7 applies the GST-free trading stock proportion worked out for the first tax period in the 6-month half to every tax period in that half; pass first_tax_period_sample instead of choosing a separate purchases_sample for a later tax period.');
  }
  const [free] = sampleShare(given, isFirst ? 'purchases_sample' : 'first_tax_period_sample', purchases, win, rates);
  given.done();
  const steps = pairs(null, purchases, { ...free, authority: RESTAURANT });
  steps.push(credits(RESTAURANT, /** @type {Step} */ (steps.at(-1)).value));
  return { steps, rates };
}

/** @param {Given} given @param {D} purchases @returns {Worked} */
function businessNorms(given, purchases) {
  const kind = given.need('retailer_type').value;
  if (typeof kind !== 'string' || !TYPES.includes(kind)) refuse('gst_food_retailer_sam.retailer_type_invalid', `retailer_type must be one of ${TYPES.join(', ')}.`);
  if (kind === 'pharmacy') return pharmacy(given, purchases);
  const key = kind.includes('convenience') ? `${kind} ${role(given, ['converter', 'reseller'])}` : kind;
  const sales = salesOf(given);
  const [s, p] = /** @type {[string, string]} */ (NORM_TABLE.get(key));
  const rates = /** @type {Array<[string, string]>} */ ([['sales_norm_percent', s], ['purchases_norm_percent', p]]);
  if (kind === 'rural_convenience_store') {
    const fuelSales = fieldMoney(given.need('fuel_and_post_sales'));
    const fuelPurchases = fieldMoney(given.need('fuel_and_post_purchases'));
    given.done();
    if (cmp(fuelSales, sales) > 0 || cmp(fuelPurchases, purchases) > 0) {
      exceeds('fuel_and_post_sales and fuel_and_post_purchases cannot exceed total_sales and trading_stock_purchases');
    }
    const freeSales = step('gst_free_sales', RURAL, percent(sub(sales, fuelSales), lit(s)));
    return { steps: pairs([sales, freeSales], purchases, step('gst_free_purchases', RURAL, percent(sub(purchases, fuelPurchases), lit(p)))), rates };
  }
  given.done();
  return { steps: pairs([sales, step('gst_free_sales', NORMS, percent(sales, lit(s)))], purchases, step('gst_free_purchases', NORMS, percent(purchases, lit(p)))), rates };
}
/** A pharmacy's components, which must add up to the totals. @param {Given} given @param {D} purchases @returns {Worked} */
function pharmacy(given, purchases) {
  const sales = salesOf(given);
  const [pbs, nonPbs, otc, nonPbsP, otcP] = ['pbs_sales', 'non_pbs_sales', 'otc_sales', 'non_pbs_purchases', 'otc_purchases']
    .map((key) => fieldMoney(given.need(key)));
  given.done();
  if (cmp(add(add(pbs, nonPbs), otc), sales) !== 0 || cmp(add(nonPbsP, otcP), purchases) !== 0) {
    refuse('gst_food_retailer_sam.components_unbalanced', 'pbs_sales, non_pbs_sales and otc_sales must add up to total_sales, and non_pbs_purchases and otc_purchases to trading_stock_purchases: s 5(3)(b) gives no norm for any other purchase.');
  }
  const freeSales = step('gst_free_sales', PHARMACY_SALES, add(add(pbs, percent(nonPbs, lit('98'))), percent(otc, lit('47.5'))));
  const free = step('gst_free_purchases', PHARMACY_PURCHASES, percent(otcP, lit('2')));
  return { steps: pairs([sales, freeSales], purchases, free),
    rates: [['non_pbs_sales_norm_percent', '98'], ['otc_sales_norm_percent', '47.5'], ['non_pbs_purchases_norm_percent', '0'], ['otc_purchases_norm_percent', '2']] };
}

/**
 * @typedef {{year: string, method: string, amounts: Record<string, string>, rates: Record<string, string>,
 *   steps: Array<{id: string, authority: string, amount: string}>}} GstFoodResult
 */

/** One tax period under the chosen method, from the command's call. @param {Record<string, unknown>} call @returns {GstFoodResult} */
export function gstFoodRetailer(call) {
  const fields = readFields(call, 'gst-food-retailer-sam', [['method', 'raw'], ['tax_period_start', 'raw'], ['tax_period_end', 'raw'],
    ['trading_stock_purchases', 'dec'], ['eligibility', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']], OPTIONAL);
  const year = scope(fields, GST_FOOD_YEARS);
  const method = field(fields, 'method').value;
  if (typeof method !== 'string' || !GST_FOOD_METHODS.includes(method)) {
    refuse('gst_food_retailer_sam.method_invalid', `method must be one of ${GST_FOOD_METHODS.join(', ')}; the determination for government entities selling food in prisons and detention institutions (F2025L00997) is not worked.`);
  }
  const p = period(field(fields, 'tax_period_start').value, field(fields, 'tax_period_end').value, year, commences(method));
  eligible(field(fields, 'eligibility').value, gstFoodConditions(method));
  const purchases = fieldMoney(field(fields, 'trading_stock_purchases'));
  const given = new Given(fields, method);
  let worked;
  if (method === 'business_norms') worked = businessNorms(given, purchases);
  else if (method.endsWith('every_period')) worked = every(method, given, p, purchases);
  else if (method.endsWith('two_samples')) worked = samples(method, given, p, purchases);
  else if (method.endsWith('five_percent')) worked = five(method, given, p, purchases);
  else if (method === 'supermarket_sales_percentage') worked = supermarket(given, purchases);
  else worked = restaurant(given, p, purchases);
  const steps = worked.steps.map((s) => ({ id: s.id, authority: s.authority, amount: cents(s.value) }));
  return { year, method, amounts: Object.fromEntries(steps.map((s) => [s.id, s.amount])), rates: Object.fromEntries(worked.rates), steps };
}

/** The tax period's figures: what a boundary case on the page states. @param {Record<string, unknown>} call */
export function gstFoodAmounts(call) {
  return gstFoodRetailer(call).amounts;
}

const METHOD_WORDS = { business_norms: 'business norms', stock_purchases_every_period: 'stock purchases, every tax period',
  stock_purchases_two_samples: 'stock purchases, 2 samples a year', stock_purchases_five_percent: 'stock purchases, 5% GST-free',
  snapshot_every_period: 'snapshot, every tax period', snapshot_two_samples: 'snapshot, 2 samples a year',
  snapshot_five_percent: 'snapshot, 5% GST-free', supermarket_sales_percentage: 'sales percentage',
  restaurant_purchases_snapshot: 'purchases snapshot' };
const STEP_WORDS = { gst_free_sales: 'GST-free sales', other_sales: 'Other sales', gst_free_purchases: 'GST-free purchases',
  other_purchases: 'Other purchases', trading_stock_input_tax_credits: 'Trading stock input tax credits' };
const longDate = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** @param {string} iso */
const longDay = (iso) => longDate.format(new Date(`${iso}T00:00:00Z`));
/** @param {string} key */
const words = (key) => key.replaceAll('_', ' ').replace(/\b(gst|sam|pbs|otc)\b/g, (s) => s.toUpperCase()).replaceAll('GST free', 'GST-free')
  .replace('section 7 3', 'section 7(3)').replace('5 percent', '5%');

/** The command's call from the page's form: only the inputs the chosen method reads, as the command refuses any other.
 * @param {(name: string) => string} value */
export function gstFoodFormInput(value) {
  const method = value('method');
  const has = (/** @type {string} */ name) => value(name) !== '';
  const sample = (/** @type {string} */ prefix) => ({ start: value(`${prefix}-start`), end: value(`${prefix}-end`), gst_free: value(`${prefix}-free`),
    total: value(`${prefix}-total`) });
  const restaurant = method === 'restaurant_purchases_snapshot';
  /** @type {Record<string, unknown>} */
  const call = { method, tax_period_start: value('start'), tax_period_end: value('end'), trading_stock_purchases: value('purchases'),
    eligibility: Object.fromEntries(gstFoodConditions(method).map(([key, want]) => {
      const given = value(key.replaceAll('_', '-'));
      return [key, want === 'cap' ? given : given === 'yes'];
    })), year: value('year'), scope_confirmed: true };
  if (!restaurant) call.total_sales = value('sales');
  if (method === 'business_norms') {
    const type = value('type');
    call.retailer_type = type;
    if (type.includes('convenience')) call.stock_role = value('type-role');
    if (type === 'rural_convenience_store') Object.assign(call, { fuel_and_post_sales: value('fuel-sales'), fuel_and_post_purchases: value('fuel-purchases') });
    if (type === 'pharmacy') {
      Object.assign(call, { pbs_sales: value('pbs'), non_pbs_sales: value('non-pbs'), otc_sales: value('otc'), non_pbs_purchases: value('non-pbs-purchases'),
        otc_purchases: value('otc-purchases') });
    }
  }
  if (method.startsWith('stock_purchases')) call.stock_role = value('stock-role');
  const sampled = method.endsWith('two_samples') || restaurant || (method === 'snapshot_five_percent' && has('ps-total'));
  if (sampled) call[restaurant && value('sample-of') === 'first' ? 'first_tax_period_sample' : 'purchases_sample'] = sample('ps');
  else if (method.endsWith('every_period') || method.endsWith('five_percent')) call.gst_free_purchases = value('free-purchases');
  if (method === 'snapshot_every_period' || method === 'snapshot_two_samples') call.sales_sample = sample('ss');
  if (method.endsWith('five_percent')) {
    call.product_lines = [1, 2].filter((n) => has(`line-${n}-cost`))
      .map((n) => ({ gst_free_purchases: value(`line-${n}-cost`), markup_percent: value(`line-${n}-markup`) }));
  }
  if (method === 'supermarket_sales_percentage') call.gst_free_sales = value('free-sales');
  if ((sampled || method === 'snapshot_every_period') && has('trading-started')) call.trading_started = value('trading-started');
  if (restaurant && has('method-started')) call.method_started = value('method-started');
  return call;
}

/** How the page writes a call: every input it sends. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function gstFoodInputsText(x, aud) {
  const money = (/** @type {string} */ v) => aud(Number(v));
  const sampleText = (/** @type {Record<string, string>} */ s) => `${longDay(s.start)} to ${longDay(s.end)}, ${money(s.gst_free)} GST-free of ${money(s.total)}`;
  const parts = [x.year, `${METHOD_WORDS[/** @type {keyof typeof METHOD_WORDS} */ (x.method)]}, ${longDay(x.tax_period_start)} to ${longDay(x.tax_period_end)}`];
  for (const [key, v] of Object.entries(x)) {
    if (['method', 'tax_period_start', 'tax_period_end', 'eligibility', 'year', 'scope_confirmed'].includes(key)) continue;
    if (key.endsWith('_sample')) parts.push(`${words(key)} ${sampleText(v)}`);
    else if (key === 'product_lines') {
      parts.push(...v.map((/** @type {Record<string, string>} */ line, /** @type {number} */ i) => `product line ${i + 1} ${money(line.gst_free_purchases)} at ${line.markup_percent}% mark-up`));
    } else if (key.endsWith('_started')) parts.push(`${words(key)} ${longDay(v)}`);
    else if (['retailer_type', 'stock_role'].includes(key)) parts.push(words(v));
    else parts.push(`${words(key)} ${money(v)}`);
  }
  const facts = Object.entries(x.eligibility).map(([key, v]) => `${words(key)} ${typeof v === 'boolean' ? (v ? 'yes' : 'no') : money(v)}`);
  return `${parts.join('; ')}; eligibility: ${facts.join(', ')}`;
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function gstFoodResult(value, aud) {
  const input = gstFoodFormInput(value);
  const r = gstFoodRetailer(input);
  const label = (/** @type {string} */ id) => STEP_WORDS[/** @type {keyof typeof STEP_WORDS} */ (id)];
  return { inputs: gstFoodInputsText(input, aud), principal: 0,
    note: 'Each figure is rounded to the cent; a method applies only from the start of a tax period after it is chosen by notice in the approved form (GST Act s 123-10)',
    rows: r.steps.map((s) => [label(s.id), aud(Number(s.amount))]),
    tables: { steps: r.steps.map((s) => [`${label(s.id)}: ${s.authority}`, aud(Number(s.amount))]),
      rates: Object.entries(r.rates).map(([key, v]) => [words(key), key.endsWith('_percent') ? `${v}%` : aud(Number(v))]) } };
}
