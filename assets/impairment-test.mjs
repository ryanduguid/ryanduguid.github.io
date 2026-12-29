// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// An asset's or cash-generating unit's impairment test under AASB 136: the `impairment-test` command of
// ryanduguid/australian-accounting (main at 709311b) ported line for line, with its inputs and refusal codes in the
// order the command checks them and its 40-digit decimal context. Value in use from stated pre-tax cash flows, a
// terminal value and one pre-tax rate (paras 30, 31, 33, 39, 55 and A21); recoverable amount as the higher of that
// and fair value less costs of disposal (para 18); the impairment loss (para 59) allocated to goodwill first and then
// pro rata by carrying amount, no asset below its floor (paras 104 and 105), with any loss left over shown apart (para 108:
// a liability only where another Standard requires it). The paragraphs are those of the AASB 136 compilation no. 4 (27 February 2026), read on 30 November 2026.

import { field, flag, parseDecimal, readFields, refuse, scope } from './aa-command.mjs';
import { percentFraction } from './gst-adjustments-page.mjs';
import { fieldError, requireFields } from './money.mjs';
import { add, cmp, div, halfUp, mul, pyDecimal, q, sub } from './withholding-decimal.mjs';

/** @typedef {import('./withholding-decimal.mjs').Q} Q */

export const IMPAIRMENT_TEST_YEARS = ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];
const MOST_YEARS = 50;
const MOST_ASSETS = 200;
const ZERO = q(0n);
const ONE = q(1n);
const LIMIT = q(10n ** 12n);
/** The white space Rust's `str::trim` removes (Unicode White_Space). */
const BLANK = /^[\t-\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/;

/** A decimal string's value, whether it is negative (a negative zero included) and its text as the command echoes
 * it, or null. @param {unknown} text @param {boolean} signed @returns {{value: Q, negative: boolean, text: string} | null} */
function amount(text, signed) {
  return decAmount(typeof text === 'string' ? parseDecimal(text) : null, signed);
}

/** @param {import('./aa-command.mjs').Dec | null} dec @param {boolean} signed */
function decAmount(dec, signed) {
  if (!dec?.finite || dec.exponent < -2) return null;
  const value = q(dec.negative ? -dec.coefficient : dec.coefficient, 10n ** BigInt(-dec.exponent));
  if (cmp(value, LIMIT) > 0 || cmp(value, q(-(10n ** 12n))) < 0 || (!signed && value.p < 0n)) return null;
  return { value, negative: dec.negative, text: `${dec.negative ? '-' : ''}${pyDecimal(dec.coefficient, dec.exponent)}` };
}

/** A value rounded to the cent, a half up, as Python's str() shows it: a negative zero keeps its sign.
 * @param {Q} a @param {boolean} [negative] */
function cents(a, negative = a.p < 0n) {
  const c = halfUp(a, 2);
  const n = (c.p * 100n) / c.q;
  const abs = n < 0n ? -n : n;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** @param {Q[]} values */
const total = (values) => values.reduce((sum, v) => add(sum, v), ZERO);
/** A cents string as a value. @param {string} text */
const value = (text) => q(BigInt(text.replace('.', '')), 100n);

/** @typedef {{label: string, carrying: Q, negative: boolean, goodwill: boolean, floor: Q}} Asset */

/** @param {unknown} v @param {number} n @returns {Asset} */
function asset(v, n) {
  const wrong = (/** @type {string} */ why) => refuse('impairment_test.asset_invalid', `asset ${n}: ${why}`);
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return wrong('must be an object.');
  const o = new Map(Object.entries(v));
  const label = o.get('label');
  const carrying = amount(o.get('carrying_amount'), false);
  const goodwill = o.get('goodwill');
  const floor = o.has('floor') ? amount(o.get('floor'), false) : undefined;
  if (![...o.keys()].every((k) => ['label', 'carrying_amount', 'goodwill', 'floor'].includes(k))) {
    return wrong('takes label, carrying_amount, goodwill and floor only.');
  }
  const ready = typeof label === 'string' && !BLANK.test(label) && carrying !== null && typeof goodwill === 'boolean';
  if (ready && goodwill && floor !== undefined) return wrong('goodwill takes no floor; it may be reduced to nil (AASB 136 para 104(a)).');
  if (!ready || floor === null) {
    return wrong('needs a label, a carrying_amount in AUD from 0, goodwill true or false and, optionally, a floor in AUD from 0.');
  }
  return { label, carrying: carrying.value, negative: carrying.negative, goodwill, floor: floor?.value ?? ZERO };
}

/** @param {unknown} given @returns {Asset[]} */
function assets(given) {
  if (!Array.isArray(given) || given.length < 1 || given.length > MOST_ASSETS) {
    refuse('impairment_test.asset_invalid', `assets must be a list of 1 to ${MOST_ASSETS} objects.`);
  }
  const all = given.map((v, i) => asset(v, i + 1));
  if (all.filter((a) => a.goodwill).length > 1 || all.every((a) => a.carrying.p === 0n)) {
    refuse('impairment_test.asset_invalid', 'assets may hold one goodwill line and must carry an amount above nil in total.');
  }
  if (all.every((a) => a.goodwill)) {
    refuse('impairment_test.asset_invalid', 'Goodwill does not generate cash flows independently (AASB 136 para 81): list the unit\'s other assets beside the goodwill line.');
  }
  return all;
}

/** Shares of `rest` for the non-goodwill assets by carrying amount, none below its floor, the excess passed pro rata
 * to the others (para 105): the shares, which assets reached their floor, and what is left.
 * @param {Asset[]} all @param {Q} rest @returns {[Q[], boolean[], Q]} */
function proRata(all, rest) {
  const caps = all.map((a) => {
    const cap = sub(a.carrying, a.floor);
    return a.goodwill || cmp(cap, ZERO) <= 0 ? ZERO : cap;
  });
  const share = all.map(() => ZERO);
  const capped = all.map(() => false);
  let active = all.map((_, i) => i).filter((i) => cmp(/** @type {Q} */ (caps[i]), ZERO) > 0);
  for (;;) {
    const left = sub(rest, total(share));
    if (cmp(left, ZERO) <= 0) return [share, capped, ZERO];
    if (active.length === 0) return [share, capped, left];
    const base = total(active.map((i) => /** @type {Asset} */ (all[i]).carrying));
    const next = active.map((i) => add(/** @type {Q} */ (share[i]), div(mul(left, /** @type {Asset} */ (all[i]).carrying), base)));
    const over = active.filter((i, k) => cmp(/** @type {Q} */ (next[k]), /** @type {Q} */ (caps[i])) >= 0);
    if (over.length === 0) {
      active.forEach((i, k) => { share[i] = /** @type {Q} */ (next[k]); });
      return [share, capped, ZERO];
    }
    for (const i of over) {
      share[i] = /** @type {Q} */ (caps[i]);
      capped[i] = true;
    }
    active = active.filter((i) => !over.includes(i));
  }
}

/** The loss's allocation in cents (para 104), and what is left once every asset is at its floor (para 108).
 * @param {Asset[]} all @param {Q} loss @returns {[string[], string]} */
function allocate(all, loss) {
  const out = all.map(() => '0.00');
  let rest = loss;
  const g = all.findIndex((a) => a.goodwill);
  if (g >= 0) {
    const carrying = /** @type {Asset} */ (all[g]).carrying;
    const take = cmp(loss, carrying) < 0 ? loss : carrying;
    rest = sub(rest, take);
    // A take equal to a carrying amount typed as a negative zero keeps its sign, as the command prints it.
    out[g] = cents(take, take === carrying && /** @type {Asset} */ (all[g]).negative);
  }
  const [share, capped, left] = proRata(all, rest);
  let [running, shown] = [ZERO, ZERO];
  all.forEach((a, i) => {
    if (a.goodwill) return;
    if (capped[i]) {
      out[i] = cents(/** @type {Q} */ (share[i]));
      return;
    }
    running = add(running, /** @type {Q} */ (share[i]));
    const now = value(cents(running));
    out[i] = cents(sub(now, shown));
    shown = now;
  });
  return [out, cents(left)];
}

/**
 * @typedef {{year: string, amounts: Record<string, string>, years: {year: number, cash_flow: string, present_value: string}[],
 *   terminal_present_value: string, assets: {label: string, goodwill: boolean, carrying_amount: string, impairment_loss: string,
 *   carrying_amount_after: string}[]}} ImpairmentTestResult
 */

/** AASB 136 for one asset or cash-generating unit at stated figures, from the command's call.
 * @param {Record<string, unknown>} call @returns {ImpairmentTestResult} */
export function impairmentTest(call) {
  const fields = readFields(call, 'impairment-test', [['cash_flows', 'raw'], ['discount_rate', 'dec'], ['assets', 'raw'], ['revalued', 'raw'],
    ['non_controlling_interest', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']],
  [['terminal_value', 'dec'], ['fair_value_less_costs_of_disposal', 'dec']]);
  const given = (/** @type {string} */ key) => field(fields, key).value;
  const year = scope(fields, IMPAIRMENT_TEST_YEARS);
  if (flag(given('revalued'), 'revalued')) {
    refuse('impairment_test.revalued', 'A revalued asset\'s impairment loss is a revaluation decrease under its own Standard (AASB 136 para 60), which this worksheet does not apply.');
  }
  const all = assets(given('assets'));
  if (flag(given('non_controlling_interest'), 'non_controlling_interest') && all.some((a) => a.goodwill)) {
    refuse('impairment_test.non_controlling_interest', 'A unit with goodwill and a non-controlling interest is tested under AASB 136 Appendix C (goodwill grossed up where the non-controlling interest is measured at its proportionate share, and the loss allocated between the parent and that interest), which this worksheet does not apply.');
  }
  const list = given('cash_flows');
  const flows = Array.isArray(list) && list.length >= 1 && list.length <= MOST_YEARS ? list.map((v) => amount(v, true)) : [null];
  if (flows.includes(null)) {
    refuse('impairment_test.cash_flows_invalid', `cash_flows must be a list of 1 to ${MOST_YEARS} decimal strings, at most 2 dp and 1e12 either side of nil.`);
  }
  const decimal = (/** @type {string} */ key, /** @type {boolean} */ signed) => {
    const read = decAmount(field(fields, key).dec, signed);
    if (!read) {
      refuse(signed ? 'input.signed_amount_invalid' : 'input.amount_invalid', signed
        ? 'Amounts that may be negative must be finite Decimals, at most 2dp and 1e12 either side of nil.'
        : 'Amounts must be finite non-negative Decimals, at most 2dp and 1e12.');
    }
    return read;
  };
  const terminal = fields.has('terminal_value') ? decimal('terminal_value', true) : { value: ZERO, negative: false };
  const rateDec = field(fields, 'discount_rate').dec;
  const rate = rateDec?.finite && rateDec.exponent >= -6 ? q(rateDec.negative ? -rateDec.coefficient : rateDec.coefficient, 10n ** BigInt(-rateDec.exponent)) : null;
  if (!rate || cmp(rate, ZERO) <= 0 || cmp(rate, ONE) > 0) {
    refuse('impairment_test.rate_invalid', 'discount_rate must be a decimal fraction above 0 and at most 1 (100%), at most 6 places: the stated pre-tax rate (AASB 136 para 55). The bounds are this worksheet\'s, not the Standard\'s.');
  }
  const fairRead = fields.has('fair_value_less_costs_of_disposal') ? decimal('fair_value_less_costs_of_disposal', false) : null;
  const fair = fairRead?.value ?? null;
  // Paras 31(b), 33 and 39: each year's flow over (1 + rate) to the year, in the command's 40-digit context.
  const onePlus = add(ONE, rate);
  let factor = ONE;
  const read = /** @type {{value: Q, negative: boolean, text: string}[]} */ (flows);
  const pv = read.map((flow) => {
    factor = mul(factor, onePlus);
    return div(flow.value, factor);
  });
  const tv = div(terminal.value, factor);
  const viuText = cents(add(tv, total(pv)));
  const viu = value(viuText);
  const fairWins = fair && cmp(fair, viu) > 0;
  const recoverable = fairWins ? fair : viu;
  const carrying = total(all.map((a) => a.carrying));
  const gap = sub(carrying, recoverable);
  const loss = cmp(gap, ZERO) > 0 ? gap : ZERO;
  const [losses, unallocated] = allocate(all, loss);
  const goodwill = total(all.flatMap((a, i) => (a.goodwill ? [value(/** @type {string} */ (losses[i]))] : [])));
  const amounts = { value_in_use: viuText, ...(fair ? { fair_value_less_costs_of_disposal: cents(fair, fairRead?.negative) } : {}),
    recoverable_amount: fairWins ? cents(fair, fairRead?.negative) : viuText, carrying_amount: cents(carrying), impairment_loss: cents(loss), goodwill_impairment: cents(goodwill),
    other_assets_impairment: cents(sub(sub(loss, goodwill), value(unallocated))), unallocated };
  return { year, amounts,
    years: read.map((flow, t) => ({ year: t + 1, cash_flow: flow.text, present_value: cents(/** @type {Q} */ (pv[t]), flow.negative) })),
    terminal_present_value: cents(tv, terminal.negative),
    assets: all.map((a, i) => ({ label: a.label, goodwill: a.goodwill, carrying_amount: cents(a.carrying, a.negative), impairment_loss: /** @type {string} */ (losses[i]),
      // A negative zero less a nil loss stays a negative zero; less a negative zero loss it is nil.
      carrying_amount_after: cents(sub(value(cents(a.carrying)), value(/** @type {string} */ (losses[i]))), a.negative && losses[i] === '0.00') })) };
}

/** The boundary cases' function: the year and the amounts. @param {Record<string, unknown>} call */
export function impairmentTestAmounts(call) {
  const { year, amounts } = impairmentTest(call);
  return { year, ...amounts };
}

/** The rows the page offers. */
const FORM_YEARS = [1, 2, 3, 4, 5];
const FORM_ASSETS = [1, 2, 3];

/** The command's call from the page's form; an asset row left blank is left out, as are the blank years after
 * the last cash flow. A blank year before it is a flow of nil, so the later years keep their place.
 * @param {(name: string) => string} value */
export function impairmentTestFormInput(value) {
  const optional = (/** @type {string} */ key, /** @type {string} */ name) => (value(name) === '' ? {} : { [key]: value(name) });
  const rows = FORM_ASSETS.filter((n) => value(`label-${n}`) !== '');
  requireFields(value, rows.map((n) => [`carrying-${n}`, `the carrying amount of asset ${n}`]));
  const flows = FORM_YEARS.map((n) => value(`flow-${n}`));
  while (flows.at(-1) === '') flows.pop();
  return { cash_flows: flows.map((flow) => flow || '0'),
    ...optional('terminal_value', 'terminal'), discount_rate: percentFraction(value('rate')), ...optional('fair_value_less_costs_of_disposal', 'fair'),
    assets: rows.map((n) => ({ label: value(`label-${n}`), carrying_amount: value(`carrying-${n}`),
      goodwill: value(`goodwill-${n}`) === 'yes', ...optional('floor', `floor-${n}`) })),
    revalued: value('revalued') === 'yes', non_controlling_interest: value('nci') === 'yes', year: value('year'), scope_confirmed: true };
}

/** How the page writes a call. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function impairmentTestInputsText(x, aud) {
  const flows = x.cash_flows.map((/** @type {string} */ f) => aud(Number(f))).join(', ');
  const assetsText = x.assets.map((/** @type {Record<string, any>} */ a) => `${a.label}${a.goodwill ? ' (goodwill)' : ''} ${aud(Number(a.carrying_amount))}`
    + `${a.floor === undefined ? '' : ` floor ${aud(Number(a.floor))}`}`).join('; ');
  return `${x.year}; cash flows ${flows}${x.terminal_value === undefined ? '' : `, terminal value ${aud(Number(x.terminal_value))}`}`
    + ` at ${Number((Number(x.discount_rate) * 100).toPrecision(12))}%${x.fair_value_less_costs_of_disposal === undefined ? ''
      : `; fair value less costs of disposal ${aud(Number(x.fair_value_less_costs_of_disposal))}`}; ${assetsText}`;
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function impairmentTestResult(value, aud) {
  const input = impairmentTestFormInput(value);
  let r;
  try {
    r = impairmentTest(input);
  } catch (error) {
    const { message } = /** @type {Error} */ (error);
    const [, at] = /^asset (\d): goodwill takes no floor/.exec(message) ?? [];
    // The command counts only the assets with a name.
    const rows = FORM_ASSETS.filter((row) => value(`label-${row}`) !== '');
    if (message.startsWith('assets may hold one goodwill line')) {
      const goodwill = rows.filter((row) => value(`goodwill-${row}`) === 'yes');
      throw goodwill.length > 1 ? fieldError('Choose Yes for ‘Goodwill’ on 1 asset only.', `goodwill-${goodwill.at(-1)}`)
        : fieldError('Enter a carrying amount above $0 for at least 1 asset.', `carrying-${rows[0]}`);
    }
    if (!at) throw error;
    const n = rows[Number(at) - 1];
    throw Object.assign(new Error(`Clear the floor of asset ${n}: goodwill takes no floor, as it may be reduced to nil (AASB 136 para 104(a)).`), { field: `floor-${n}` });
  }
  const money = (/** @type {string | undefined} */ text) => aud(Number(text));
  return { inputs: impairmentTestInputsText(input, aud), principal: 0,
    rows: [['Impairment loss', money(r.amounts.impairment_loss)], ['Recoverable amount', money(r.amounts.recoverable_amount)],
      ['Value in use', money(r.amounts.value_in_use)], ['Carrying amount', money(r.amounts.carrying_amount)],
      ['Goodwill impairment', money(r.amounts.goodwill_impairment)], ['Other assets impairment', money(r.amounts.other_assets_impairment)],
      ['Loss left once every asset is at its floor', money(r.amounts.unallocated)]],
    tables: { years: [...r.years.map((y) => [`Year ${y.year}`, money(y.cash_flow), money(y.present_value)]),
      ['Terminal value', money(/** @type {{terminal_value?: string}} */ (input).terminal_value ?? '0'), money(r.terminal_present_value)]],
    assets: r.assets.map((a) => [a.label, money(a.carrying_amount), money(a.impairment_loss), money(a.carrying_amount_after)]) } };
}
