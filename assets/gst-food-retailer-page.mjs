// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The food retailer calculator page: the form's fields read as the `gst-food-retailer-sam` command's call, the inputs
// as the page writes them, and the result shown. The engine is assets/gst-food-retailer.mjs.

import { longDay } from './aa-command.mjs';
import { gstFoodConditions, gstFoodRetailer } from './gst-food-retailer.mjs';
import { requireFields } from './money.mjs';

const METHOD_WORDS = { business_norms: 'business norms', stock_purchases_every_period: 'stock purchases, every tax period',
  stock_purchases_two_samples: 'stock purchases, 2 samples a year', stock_purchases_five_percent: 'stock purchases, 5% GST-free',
  snapshot_every_period: 'snapshot, every tax period', snapshot_two_samples: 'snapshot, 2 samples a year',
  snapshot_five_percent: 'snapshot, 5% GST-free', supermarket_sales_percentage: 'sales percentage',
  restaurant_purchases_snapshot: 'purchases snapshot' };
const STEP_WORDS = { gst_free_sales: 'GST-free sales', other_sales: 'Other sales', gst_free_purchases: 'GST-free purchases',
  other_purchases: 'Other purchases', trading_stock_input_tax_credits: 'Trading stock input tax credits' };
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

const inWords = (/** @type {string} */ text) => text.replace(/\d{4}-\d{2}-\d{2}/g, (iso) => longDay(iso));

/** A refusal in the page's words where the command names its own input. @param {unknown} error @param {(name: string) => string} value */
function foodRefusal(error, value) {
  const { code, message } = /** @type {Error & { code?: string }} */ (error);
  const say = (/** @type {string} */ words, /** @type {string} */ field) => Object.assign(new Error(words), { code, field });
  const [, part, item] = /^(\w+)_sample(?:\.|: )(start|end|gst_free|total) must be /.exec(message) ?? [];
  if (part) {
    const [of, prefix, goods] = part === 'sales' ? ['sales', 'ss', 'trading sales'] : ['purchases', 'ps', 'trading stock purchases'];
    requireFields(value, [[`${prefix}-start`, `the first day of the ${of} sample`], [`${prefix}-end`, `the last day of the ${of} sample`],
      [`${prefix}-free`, `the GST-free ${goods} in the ${of} sample`], [`${prefix}-total`, `all ${goods} in the ${of} sample`]]);
    if (item === 'total') return say(`Enter all ${goods} in the ${of} sample, above $0 and at least the GST-free amount.`, `${prefix}-total`);
  }
  if (message.startsWith('Enter gst free purchases')) requireFields(value, [['free-purchases', 'the GST-free trading stock purchases in the tax period']]);
  if (message.startsWith('product_lines must')) requireFields(value, [['line-1-cost', 'the GST-free purchases of at least 1 product line']]);
  const [, nth] = /^product line (\d): markup_percent must/.exec(message) ?? [];
  if (nth) {
    const n = [1, 2].filter((line) => value(`line-${line}-cost`) !== '')[Number(nth) - 1];
    return say(`Enter the mark-up of line ${n} as a number, with at most 2 decimal places.`, `line-${n}-markup`);
  }
  const [, first, last] = /^tax_period_start to tax_period_end must be a period within \S{7} \((\S{10}) to (\S{10})\)/.exec(message) ?? [];
  if (first) {
    return say(inWords(message.replace('tax_period_start to tax_period_end must be a period', 'Enter a tax period')),
      value('start') < first || value('start') > last ? 'start' : 'end');
  }
  const [, sampled, low, high] = /^(\w+)_sample: the sample must fall within (\S{10}) to (\S{10})\.$/.exec(message) ?? [];
  if (low) {
    const prefix = sampled === 'sales' ? 'ss' : 'ps';
    const start = value(`${prefix}-start`);
    return say(inWords(message.replace(`${sampled}_sample`, `${prefix === 'ss' ? 'Sales' : 'Purchases'} sample`)), `${prefix}-${start < low || start > high ? 'start' : 'end'}`);
  }
  const [, commenced] = / determination commenced on (\S{10});/.exec(message) ?? [];
  // Where the year ended before the determination commenced, no day in it will do.
  if (commenced > `20${value('year').slice(5)}-06-30`) return say(`${inWords(message)} Choose a later financial year and a tax period within it.`, 'year');
  if (commenced) return say(inWords(message), 'start');
  if (message.startsWith('stock_role must')) return say('Choose ‘Reseller’: the stock purchases methods are for resellers only (F2017L01274 s 6(1) and s 8).', 'stock-role');
  const [, unmet] = /^The method is not available: not met: (.*)$/.exec(message) ?? [];
  if (unmet) {
    const needs = unmet.slice(0, -1).split(/; (?=\w+ \(F)/).map((need) => need.slice(need.indexOf('(') + 1, -1)).join('; ');
    return say(`The method is not available, as it needs each of these: ${needs.replace('its retailer_type', 'its kind of retailer')}.`,
      unmet.split(' ')[0].replaceAll('_', '-'));
  }
  return /[a-z]_[a-z]/.test(message) ? Object.assign(new Error(words(message).replace(/^./, (c) => c.toUpperCase())), { code }) : error;
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function gstFoodResult(value, aud) {
  const input = gstFoodFormInput(value);
  let r;
  try {
    r = gstFoodRetailer(input);
  } catch (error) {
    throw foodRefusal(error, value);
  }
  const label = (/** @type {string} */ id) => STEP_WORDS[/** @type {keyof typeof STEP_WORDS} */ (id)];
  return { inputs: gstFoodInputsText(input, aud), principal: 0,
    note: 'Each figure is rounded to the cent; a method applies from the start of the tax period specified in the notice choosing it, made in the approved form (GST Act s 123-10)',
    rows: r.steps.map((s) => [label(s.id), aud(Number(s.amount))]),
    tables: { steps: r.steps.map((s) => [`${label(s.id)}: ${s.authority}`, aud(Number(s.amount))]),
      rates: Object.entries(r.rates).map(([key, v]) => [words(key), key.endsWith('_percent') ? `${v}%` : aud(Number(v))]) } };
}
