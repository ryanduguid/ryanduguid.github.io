// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The revenue recognised and the contract balances at each period end for one performance obligation under AASB 15:
// the `deferred-revenue` command of ryanduguid/australian-accounting (main at 709311b) ported line for line, with its
// inputs and refusal codes in the order the command checks them. Progress is time elapsed by day or by whole month
// (AASB 15 paras 39, 40, B14 and B18) or milestones reached (para B15); consideration paid or due against revenue
// gives the contract liability or the contract asset, and what is billed and unpaid the receivable (paras 105 to 108).
// The paragraphs are those of the AASB 15 compilation no. 8 (31 December 2022), read on 30 November 2026.

import { fieldError, requireFields } from './money.mjs';
import { addMonths, civil, dateArg, field, flag, formatDay, longDay as day, money, parseDate, parseDecimal, readFields, refuse, scope, shownCents } from './aa-command.mjs';

export const DEFERRED_REVENUE_YEARS = ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];
const MOST_MONTHS = 120;
const MOST_PERIOD_ENDS = 120;
const MOST_MILESTONES = 100;
const MOST_CONSIDERATION = 500;
/** The white space Rust's `str::trim` removes (Unicode White_Space). */
const BLANK = /^[\t-\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/;

/** A dated amount in cents: a milestone (which also needs a label of at most 200 characters), a billing or a receipt.
 * @param {unknown} v @param {string} code @param {string} what @param {number} n @returns {[number, bigint]} */
function dated(v, code, what, n) {
  const labelled = what === 'milestone';
  const bad = () => refuse(code, `${what} ${n}: needs ${labelled ? 'a label, ' : ''}a YYYY-MM-DD date and an amount above 0, at most 2 dp, and nothing else.`);
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return bad();
  const o = new Map(Object.entries(v));
  const day = parseDate(o.get('date'));
  const text = o.get('amount');
  const dec = typeof text === 'string' ? parseDecimal(text) : null;
  let amount = null;
  if (dec) {
    try {
      amount = money(dec);
    } catch {
      amount = null;
    }
  }
  const label = o.get('label');
  const hasLabel = typeof label === 'string' && !BLANK.test(label) && [...label].length <= 200;
  const known = [...o.keys()].every((k) => k === 'date' || k === 'amount' || (k === 'label' && labelled));
  if (day === null || amount === null || amount === 0n || !known || hasLabel !== labelled) return bad();
  return [day, amount];
}

/** @param {unknown} given @param {string} code @param {string} what @param {number} most @param {number} least @returns {unknown[]} */
function list(given, code, what, most, least) {
  if (!Array.isArray(given) || given.length < least || given.length > most) refuse(code, `${what} must be a list of ${least} to ${most} entries.`);
  return given;
}

/** The amounts dated on or before `through`. @param {[number, bigint][]} items @param {number} through */
const total = (items, through) => items.reduce((sum, [day, amount]) => (day <= through ? sum + amount : sum), 0n);

/** Whole calendar months from `start` (a month's first day) ended by `day`. @param {number} start @param {number} day */
function monthsEnded(start, day) {
  const [sy, sm] = civil(start);
  const [y, m] = civil(day);
  return y * 12 + m - (sy * 12 + sm) + (civil(day + 1)[2] === 1 ? 1 : 0);
}

/** `amount` cents times `done` of `whole`, half up to the cent. @param {bigint} amount @param {number} done @param {number} whole */
function share(amount, done, whole) {
  const n = amount * BigInt(Math.min(Math.max(done, 0), whole));
  return (2n * n + BigInt(whole)) / (2n * BigInt(whole));
}

/** @param {bigint} a @param {bigint} b */
const larger = (a, b) => (a > b ? a : b);

/**
 * @typedef {{period_end: string, revenue_in_period: string, revenue_to_date: string, billed_to_date: string,
 *   received_to_date: string, receivable: string, contract_liability: string, contract_asset: string}} DeferredRevenuePeriod
 * @typedef {{year: string, amounts: {contract_amount: string, revenue_recognised: string, revenue_not_yet_recognised: string,
 *   receivable: string, contract_liability: string, contract_asset: string}, periods: DeferredRevenuePeriod[]}} DeferredRevenueResult
 */

/** The milestones a pattern takes (none for daily or monthly), refusing a pattern the call does not fit.
 * @param {unknown} pattern @param {{value: unknown} | undefined} given @param {number} start @param {number} end @param {bigint} amount
 * @returns {[number, bigint][] | null} */
function patternMilestones(pattern, given, start, end, amount) {
  /** @type {[number, bigint][] | null} */
  let milestones = null;
  if (pattern === 'milestones' && given !== undefined) {
    const code = 'deferred_revenue.milestones_invalid';
    milestones = list(given.value, code, 'milestones', MOST_MILESTONES, 1).map((v, i) => dated(v, code, 'milestone', i + 1));
    if (milestones.some(([day]) => day < start || day > end) || total(milestones, end) !== amount) {
      refuse(code, 'Each milestone must fall in the performance period, and the milestones must sum to contract_amount.');
    }
  } else if (pattern === 'milestones') {
    refuse('deferred_revenue.pattern_invalid', 'pattern milestones needs milestones.');
  } else if ((pattern === 'daily' || pattern === 'monthly') && given !== undefined) {
    refuse('deferred_revenue.pattern_invalid', 'milestones is taken only with pattern milestones.');
  } else if (pattern === 'monthly') {
    if (civil(start)[2] !== 1 || civil(end + 1)[2] !== 1) {
      refuse('deferred_revenue.month_boundary', 'pattern monthly needs start on a month\'s first day and end on a month\'s last day.');
    }
  } else if (pattern !== 'daily') {
    refuse('deferred_revenue.pattern_invalid', 'pattern must be daily, monthly or milestones.');
  }
  return milestones;
}

/** Refuses the 3 facts this worksheet does not measure. @param {(key: string) => unknown} value */
function unsupported(value) {
  if (flag(value('variable_consideration'), 'variable_consideration')) {
    refuse('deferred_revenue.variable_consideration', 'Variable consideration is estimated and constrained under AASB 15 paras 50 to 59, which this worksheet does not apply.');
  }
  if (flag(value('significant_financing_component'), 'significant_financing_component')) {
    refuse('deferred_revenue.financing_component', 'A significant financing component adjusts the price under AASB 15 paras 60 to 65, which this worksheet does not apply.');
  }
  if (flag(value('estimate_changed'), 'estimate_changed')) {
    refuse('deferred_revenue.estimate_changed', 'A change in the measure of progress or its estimates is accounted for prospectively, in the period of the change and future periods (AASB 15 para 43; AASB 108 paras 36 to 38), which this worksheet does not model.');
  }
}

/** The period end days, 1 to MOST_PERIOD_ENDS, strictly ascending. @param {unknown} given @returns {number[]} */
function periodEnds(given) {
  const endsCode = 'deferred_revenue.period_ends_invalid';
  const ends = list(given, endsCode, 'period_ends', MOST_PERIOD_ENDS, 1).map(parseDate);
  if (ends.some((day, i) => day === null || (i > 0 && /** @type {number} */ (ends[i - 1]) >= day))) {
    refuse(endsCode, `period_ends must be 1 to ${MOST_PERIOD_ENDS} YYYY-MM-DD dates, strictly ascending.`);
  }
  return /** @type {number[]} */ (ends);
}

/** AASB 15 for one performance obligation's stated pattern of progress, from the command's call.
 * @param {Record<string, unknown>} call @returns {DeferredRevenueResult} */
export function deferredRevenue(call) {
  const fields = readFields(call, 'deferred-revenue', [['contract_amount', 'dec'], ['start', 'raw'], ['end', 'raw'], ['pattern', 'raw'],
    ['period_ends', 'raw'], ['billed', 'raw'], ['received', 'raw'], ['variable_consideration', 'raw'],
    ['significant_financing_component', 'raw'], ['estimate_changed', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']],
  [['milestones', 'raw']]);
  const value = (/** @type {string} */ key) => field(fields, key).value;
  const year = scope(fields, DEFERRED_REVENUE_YEARS);
  unsupported(value);
  const amount = money(field(fields, 'contract_amount').dec);
  if (amount === 0n) refuse('deferred_revenue.amount_invalid', 'contract_amount must be above 0.');
  const start = dateArg(value('start'), 'start');
  const end = dateArg(value('end'), 'end');
  const first = Number(year.slice(0, 4));
  if (end < start || end >= addMonths(start, MOST_MONTHS) || start < Date.UTC(first, 6, 1) / 86400000 || start > Date.UTC(first + 1, 5, 30) / 86400000) {
    refuse('deferred_revenue.dates_invalid', `end must be on or after start and the period at most ${MOST_MONTHS} months, with start in ${year}.`);
  }
  const milestones = patternMilestones(value('pattern'), fields.has('milestones') ? field(fields, 'milestones') : undefined, start, end, amount);
  const pattern = value('pattern');
  const ends = periodEnds(value('period_ends'));
  const consideration = (/** @type {string} */ what) => {
    const code = 'deferred_revenue.consideration_invalid';
    const read = list(value(what), code, what, MOST_CONSIDERATION, 0).map((v, i) => dated(v, code, what, i + 1));
    if (total(read, Infinity) > amount) {
      refuse(code, `${what} above contract_amount needs a refund liability (AASB 15 para 55), which this worksheet does not measure.`);
    }
    return read;
  };
  const billed = consideration('billed');
  const received = consideration('received');
  const toDate = (/** @type {number} */ day) => (milestones ? total(milestones, day)
    : pattern === 'daily' ? share(amount, day - start + 1, end - start + 1)
      : share(amount, monthsEnded(start, day), monthsEnded(start, end)));
  let before = 0n;
  const periods = /** @type {number[]} */ (ends).map((day) => {
    const revenue = toDate(day);
    const [bill, paid] = [total(billed, day), total(received, day)];
    const dueOrPaid = larger(bill, paid);
    const row = { period_end: formatDay(day), revenue_in_period: shownCents(revenue - before), revenue_to_date: shownCents(revenue),
      billed_to_date: shownCents(bill), received_to_date: shownCents(paid), receivable: shownCents(larger(bill - paid, 0n)),
      contract_liability: shownCents(larger(dueOrPaid - revenue, 0n)), contract_asset: shownCents(larger(revenue - dueOrPaid, 0n)) };
    before = revenue;
    return row;
  });
  const last = /** @type {DeferredRevenuePeriod} */ (periods.at(-1));
  return { year, amounts: { contract_amount: shownCents(amount), revenue_recognised: last.revenue_to_date,
    revenue_not_yet_recognised: shownCents(amount - toDate(/** @type {number} */ (ends.at(-1)))), receivable: last.receivable,
    contract_liability: last.contract_liability, contract_asset: last.contract_asset }, periods };
}

/** The boundary cases' function: the year and the amounts at the last period end. @param {Record<string, unknown>} call */
export function deferredRevenueAmounts(call) {
  const { year, amounts } = deferredRevenue(call);
  return { year, ...amounts };
}

/** The rows the page offers for each list. */
const FORM_ROWS = { ends: [1, 2, 3, 4], milestones: [1, 2, 3], money: [1, 2] };

/** The command's call from the page's form; a row with no date is left out.
 * @param {(name: string) => string} value */
export function deferredRevenueFormInput(value) {
  // The command refuses a dated row whose amount is blank or nil.
  const amount = (/** @type {string} */ name, /** @type {string} */ words) => {
    if (Number(value(name)) === 0) throw Object.assign(new Error(`Enter ${words}, above 0.`), { field: name });
    return value(name);
  };
  const dated = (/** @type {string} */ kind, /** @type {string} */ what) => FORM_ROWS.money.filter((n) => value(`${kind}-date-${n}`) !== '')
    .map((n) => ({ date: value(`${kind}-date-${n}`), amount: amount(`${kind}-amount-${n}`, `the amount of ${what} ${n}`) }));
  const yes = (/** @type {string} */ name) => value(name) === 'yes';
  const pattern = value('pattern');
  return { contract_amount: value('amount'), start: value('start'), end: value('end'), pattern,
    ...(pattern === 'milestones' ? { milestones: FORM_ROWS.milestones.filter((n) => value(`milestone-date-${n}`) !== '')
      .map((n) => ({ label: value(`milestone-label-${n}`), date: value(`milestone-date-${n}`), amount: amount(`milestone-amount-${n}`, `the revenue for milestone ${n}`) })) } : {}),
    period_ends: FORM_ROWS.ends.map((n) => value(`period-end-${n}`)).filter((day) => day !== ''),
    billed: dated('billed', 'invoice'), received: dated('received', 'payment'), variable_consideration: yes('variable'),
    significant_financing_component: yes('financing'), estimate_changed: yes('changed'), year: value('year'), scope_confirmed: true };
}


/** How the page writes a call. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function deferredRevenueInputsText(x, aud) {
  const paid = (/** @type {string} */ what, /** @type {{date: string, amount: string}[]} */ rows) => (rows.length
    ? `${what} ${rows.map((r) => `${aud(Number(r.amount))} on ${day(r.date)}`).join(' and ')}` : `nothing ${what}`);
  const milestones = x.milestones ? ` (${x.milestones.map((/** @type {Record<string, string>} */ m) => `${m.label} ${day(m.date)} ${aud(Number(m.amount))}`).join(', ')})` : '';
  return `${x.year}; ${aud(Number(x.contract_amount))} from ${day(x.start)} to ${day(x.end)}, ${x.pattern}${milestones}; `
    + `period ends ${x.period_ends.map(day).join(', ')}; ${paid('billed', x.billed)}; ${paid('received', x.received)}`;
}

/** Throws a refusal in the page's words, with the field to mark, or as it is where they already serve.
 * @param {unknown} error @param {(name: string) => string} value @param {Record<string, any>} input @returns {never} */
function refusedInPage(error, value, input) {
  const { code, message } = /** @type {Error & { code?: string }} */ (error);
  if (code === 'deferred_revenue.dates_invalid') {
    const first = Number(input.year.slice(0, 4));
    throw input.start < `${first}-07-01` || input.start > `${first + 1}-06-30`
      ? fieldError(`Enter a first day of performance in ${input.year}, or choose the financial year the performance starts in.`, 'start')
      : fieldError(`Enter a last day of performance on or after the first day, for a performance of at most ${MOST_MONTHS} months.`, 'end');
  }
  if (code === 'deferred_revenue.month_boundary') {
    throw input.start.endsWith('-01')
      ? fieldError('Enter a last day of performance that is the last day of a month, or measure progress by day.', 'end')
      : fieldError('Enter a first day of performance that is the first day of a month, or measure progress by day.', 'start');
  }
  if (code === 'deferred_revenue.period_ends_invalid') {
    requireFields(value, [['period-end-1', 'the first period end']]);
    const ends = FORM_ROWS.ends.filter((n) => value(`period-end-${n}`) !== '');
    const n = ends.find((row, i) => i > 0 && value(`period-end-${row}`) <= value(`period-end-${ends[i - 1]}`));
    throw fieldError(`Enter the period ends in date order: period end ${n} must be after the one before it.`, `period-end-${n}`);
  }
  const over = /^(billed|received) above/.exec(message);
  if (over) {
    const n = FORM_ROWS.money.filter((row) => value(`${over[1]}-date-${row}`) !== '').at(-1);
    throw fieldError(`Enter ${over[1] === 'billed' ? 'invoices' : 'payments'} that add up to no more than the contract price: more than that needs a refund liability (AASB 15 paragraph 55), which this calculator does not measure.`, `${over[1]}-amount-${n}`);
  }
  if (code !== 'deferred_revenue.milestones_invalid') throw error;
  const rows = FORM_ROWS.milestones.filter((n) => value(`milestone-date-${n}`) !== '');
  if (!rows.length) throw Object.assign(new Error('Enter at least 1 milestone: its name, the day it is reached and its revenue.'), { field: 'milestone-date-1' });
  requireFields(value, rows.map((n) => [`milestone-label-${n}`, `a name for milestone ${n}`]));
  throw Object.assign(new Error('Each milestone must fall from the first to the last day of performance, and the revenue of the milestones must add up to the contract price.'),
    { field: `milestone-amount-${rows[0]}` });
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function deferredRevenueResult(value, aud) {
  const input = deferredRevenueFormInput(value);
  let r;
  try {
    r = deferredRevenue(input);
  } catch (error) {
    refusedInPage(error, value, input);
  }
  const money = (/** @type {string} */ text) => aud(Number(text));
  return { inputs: deferredRevenueInputsText(input, aud), principal: 0,
    rows: [['Revenue recognised to date', money(r.amounts.revenue_recognised)], ['Contract liability', money(r.amounts.contract_liability)],
      ['Contract asset', money(r.amounts.contract_asset)], ['Receivable', money(r.amounts.receivable)],
      ['Revenue not yet recognised', money(r.amounts.revenue_not_yet_recognised)]],
    tables: { periods: r.periods.map((p) => [day(p.period_end), money(p.revenue_in_period), money(p.revenue_to_date),
      money(p.contract_liability), money(p.contract_asset), money(p.receivable)]) } };
}
