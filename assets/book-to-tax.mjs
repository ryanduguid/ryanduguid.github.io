// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// A company's accounting profit reconciled to taxable income, ported from the `book-to-tax` command of
// ryanduguid/australian-accounting (packages/australian-tax-calculators/src/engine/book_to_tax.rs at f8195c1). Accounting
// profit (AASB 112 para 5) moves to net income through the permanent and temporary differences the preparer states (AASB 112
// paras 5 and 17; the ATO's Company tax return 2025 instructions, worksheet 2); the company's tax losses then come off under
// ITAA 1997 ss 36-10 and 36-17 (read 1 December 2026 on the ATO's legal database): first against net exempt income, then as
// much of the excess of assessable income over deductions as the company chooses. Amounts keep Python's Decimal exponents
// and signed nil, as the command's messages and lines print them; every amount has at most 2 places, so the sums are exact.

import { field, flag, money, parseDecimal, readFields, refuse, scope } from './aa-command.mjs';

export const BOOK_TO_TAX_YEARS = ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];
const MOST = 500;
/** Rust's `char::is_whitespace` (Unicode White_Space), which the command trims from a label. */
const BLANK = /^[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/;

/** A decimal of at most 2 places: a signed coefficient, its exponent and, for nil, its sign.
 * @typedef {{i: bigint, e: number, neg: boolean}} Num */

/** A finite decimal, as parseDecimal gives one. @typedef {{negative: boolean, coefficient: bigint, exponent: number}} Finite */
/** @param {Finite} dec @returns {Num} */
const fromDec = (dec) => ({ i: dec.negative ? -dec.coefficient : dec.coefficient, e: dec.exponent, neg: dec.negative });
/** @type {Num} */
const ZERO = { i: 0n, e: 0, neg: false };
/** @param {Num} x @param {number} e */
const at = (x, e) => x.i * 10n ** BigInt(x.e - e);
/** Python's sum: exact, the smaller exponent, nil negative only when both terms are negative nil. @param {Num} a @param {Num} b @returns {Num} */
function add(a, b) {
  const e = Math.min(a.e, b.e);
  const i = at(a, e) + at(b, e);
  return { i, e, neg: i < 0n || (i === 0n && a.i === 0n && b.i === 0n && a.neg && b.neg) };
}
/** @param {Num} a @param {Num} b */
const sub = (a, b) => add(a, { i: -b.i, e: b.e, neg: b.i === 0n ? !b.neg : b.i > 0n });
/** @param {Num} a @param {Num} b */
const lt = (a, b) => at(a, Math.min(a.e, b.e)) < at(b, Math.min(a.e, b.e));
/** @param {Num} v */
const max0 = (v) => (v.i < 0n ? ZERO : v);
/** @param {Num} a @param {Num} b */
const lesser = (a, b) => (lt(b, a) ? b : a);

/** Python's str() of the decimal. @param {Num} x */
function show(x) {
  const digits = (x.i < 0n ? -x.i : x.i).toString().padStart(1 - x.e, '0');
  const body = x.e < 0 ? `${digits.slice(0, x.e)}.${digits.slice(x.e)}` : digits;
  return `${x.neg ? '-' : ''}${body}`;
}
/** Rounded to the cent, as the command renders every amount. @param {Num} x */
const cents = (x) => show({ ...x, i: at(x, -2), e: -2 });

/** @param {import('./aa-command.mjs').Dec | null} dec */
function signedMoney(dec) {
  const big = 10n ** 14n;
  const c = dec?.finite && dec.exponent >= -2 ? dec.coefficient * 10n ** BigInt(2 + dec.exponent) : null;
  if (!dec || c === null || c > big) {
    refuse('input.signed_amount_invalid', 'Amounts that may be negative must be finite Decimals, at most 2dp and 1e12 either side of nil.');
  }
  return fromDec(/** @type {Finite} */ (dec));
}

/** @typedef {{label: string, temporary: boolean, add: boolean, amount: Num}} Line */

/** @param {unknown} value @param {number} n @returns {Line} */
function line(value, n) {
  const invalid = (/** @type {string} */ why) => refuse('book_to_tax.adjustment_invalid', why);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(`adjustment ${n} must be an object.`);
  const o = /** @type {Record<string, unknown>} */ (value);
  const keys = ['label', 'difference', 'effect', 'amount'];
  const extra = Object.keys(o).find((k) => !keys.includes(k));
  if (extra !== undefined) invalid(`adjustment ${n}: ${extra} is not taken; give label, difference, effect and amount.`);
  const [label, difference, effect, amount] = keys.map((k) => (Object.hasOwn(o, k) ? o[k] : undefined));
  const dec = typeof amount === 'string' ? parseDecimal(amount) : null;
  let cash = null;
  try {
    if (dec) cash = (money(dec), fromDec(/** @type {Finite} */ (dec)));
  } catch { /* an amount money refuses */ }
  if (typeof label !== 'string' || BLANK.test(label) || [...label].length > 200 || !['permanent', 'temporary'].includes(String(difference))
    || !['add', 'subtract'].includes(String(effect)) || typeof difference !== 'string' || typeof effect !== 'string' || !cash) {
    invalid(`adjustment ${n} needs a label of 1 to 200 characters, difference permanent or temporary, effect add or subtract and an amount from 0, at most 2 dp and 1e12.`);
  }
  return { label: /** @type {string} */ (label), temporary: difference === 'temporary', add: effect === 'add', amount: /** @type {Num} */ (cash) };
}

const EXCLUDED = [
  ['loss_carry_back', 'A tax loss carried back under Division 160 (ITAA 1997 s 36-17(1) note 2) is used in the earlier year and leaves the losses carried forward; this worksheet does not apply the loss carry back choice.'],
  ['excess_franking_offsets', 'With excess franking offsets the company must choose a nil or limited amount of tax losses (ITAA 1997 s 36-17(5)) and its tax loss is worked out under s 36-55; this worksheet does not apply either.'],
  ['subdivision_165_b', 'A company that fails to maintain continuity of ownership and control in the year and does not satisfy the business continuity test works out its taxable income under Subdivision 165-B (ITAA 1997 s 4-15(2) item 1), which this worksheet does not apply.'],
  ['tax_consolidated_group', 'A member of a consolidated group has its taxable income worked out under Part 3-90 (ITAA 1997 s 4-15(2) item 1B), which this worksheet does not apply.'],
];

/** @typedef {{period: string, amounts: Record<string, string>, adjustments: Array<Record<string, string>>,
 *   deferred_tax: Record<string, string>}} BookToTaxResult */

/** The reconciliation, from the command's call. @param {Record<string, unknown>} call @returns {BookToTaxResult} */
export function bookToTax(call) {
  const fields = readFields(call, 'book-to-tax', [['accounting_profit', 'dec'], ['adjustments', 'raw'], ['net_exempt_income', 'dec'],
    ['opening_tax_losses', 'dec'], ['tax_losses_deducted', 'dec'], ['loss_carry_back', 'raw'], ['excess_franking_offsets', 'raw'],
    ['subdivision_165_b', 'raw'], ['tax_consolidated_group', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']],
  [['exempt_shipping_income', 'raw']]);
  const period = scope(fields, BOOK_TO_TAX_YEARS);
  for (const [key, why] of EXCLUDED) if (flag(field(fields, key).value, key)) refuse(`book_to_tax.${key}`, why);
  if (fields.has('exempt_shipping_income') && flag(field(fields, 'exempt_shipping_income').value, 'exempt_shipping_income')) {
    refuse('book_to_tax.exempt_shipping_income', 'Exempt shipping income has 90% disregarded under ITAA 1997 s 36-10(5) when working out a current-year tax loss and s 36-17(4A) when working out earlier tax losses absorbed; this worksheet does not apply either rule.');
  }
  const list = field(fields, 'adjustments').value;
  if (!Array.isArray(list) || list.length > MOST) refuse('book_to_tax.adjustment_invalid', `adjustments must be a list of 0 to ${MOST} objects.`);
  const lines = /** @type {unknown[]} */ (list).map((v, i) => line(v, i + 1));
  const profit = signedMoney(field(fields, 'accounting_profit').dec);
  const [exempt, opening, chosen] = ['net_exempt_income', 'opening_tax_losses', 'tax_losses_deducted'].map((key) => {
    const dec = field(fields, key).dec;
    money(dec);
    return fromDec(/** @type {Finite} */ (dec));
  });
  const [pa, ps, ta, ts] = [[false, true], [false, false], [true, true], [true, false]].map(([temporary, adds]) => lines
    .filter((l) => l.temporary === temporary && l.add === adds).reduce((sum, l) => add(sum, l.amount), ZERO));
  const net = sub(add(sub(add(profit, pa), ps), ta), ts);
  const excess = max0(sub(ZERO, net));
  const left = net.i === 0n ? ZERO : max0(sub(exempt, excess));
  const absorbed = lesser(left, opening);
  // Section 36-17(2) and (3)(b): at most the excess of assessable income over deductions, and the losses net exempt income left.
  const room = lesser(max0(net), sub(opening, absorbed));
  if (lt(room, chosen)) {
    refuse('book_to_tax.losses_deducted_invalid', `tax_losses_deducted, ${show(chosen)}, is more than the company can choose: ${show(room)}, the lesser of the excess of assessable income over deductions and the earlier losses left after net exempt income absorbs them (ITAA 1997 s 36-17(2) and (3)).`);
  }
  const loss = max0(sub(excess, exempt));
  const amounts = Object.fromEntries(/** @type {Array<[string, Num]>} */ ([['permanent_additions', pa], ['permanent_subtractions', ps],
    ['temporary_additions', ta], ['temporary_subtractions', ts], ['net_income_before_tax_losses', net], ['excess_deductions', excess],
    ['net_exempt_income_left', left], ['tax_losses_against_exempt_income', absorbed], ['taxable_income', sub(max0(net), chosen)],
    ['tax_loss_for_year', loss], ['closing_tax_losses', add(sub(sub(opening, absorbed), chosen), loss)],
    ['net_taxable_temporary_difference_change', sub(ts, ta)]]).map(([key, v]) => [key, cents(v)]));
  return { period, amounts,
    adjustments: lines.map((l) => ({ label: l.label, difference: l.temporary ? 'temporary' : 'permanent', effect: l.add ? 'add' : 'subtract',
      amount: show(l.amount) })),
    deferred_tax: { accounting_profit: cents(profit), non_deductible_expenses: amounts.permanent_additions,
      non_assessable_income: amounts.permanent_subtractions, taxable_income: amounts.taxable_income,
      opening_unused_tax_losses: cents(opening), unused_tax_losses: amounts.closing_tax_losses } };
}

/** The command's amounts, for a worked example. @param {Record<string, unknown>} call */
export const bookToTaxAmounts = (call) => bookToTax(call).amounts;

/** The form's adjustments: one a line, label | permanent or temporary | add or subtract | amount. @param {string} text */
const adjustmentRows = (text) => text.split('\n').filter((row) => row.trim() !== '').map((row) => {
  const [label, difference, effect, amount, ...extra] = row.split('|').map((cell) => cell.trim());
  return extra.length ? { label, difference, effect, amount, extra: extra.join(' | ') } : { label, difference, effect, amount };
});

/** The form's input as the command's call. @param {(name: string) => string} value */
export function bookToTaxFormInput(value) {
  const yes = (/** @type {string} */ name) => value(name) === 'yes';
  return { accounting_profit: value('profit'), adjustments: adjustmentRows(value('adjustments')), net_exempt_income: value('exempt'),
    opening_tax_losses: value('opening'), tax_losses_deducted: value('deducted'), loss_carry_back: yes('carry_back'),
    excess_franking_offsets: yes('franking'), subdivision_165_b: yes('continuity'), tax_consolidated_group: yes('consolidated'),
    exempt_shipping_income: yes('shipping'), year: value('year'), scope_confirmed: true };
}

/** Exact AUD currency text from a decimal string of at most 2 places, keeping nil as '$0.00'.
 * @param {string | undefined} text @param {string} minusSign */
function formatAud(text, minusSign) {
  const dec = parseDecimal(text ?? '');
  if (!dec?.finite || dec.exponent < -2) return '$0.00';
  const scaled = dec.coefficient * 10n ** BigInt(2 + dec.exponent);
  if (scaled === 0n) return '$0.00';
  const digits = scaled.toString().padStart(3, '0');
  const raw = digits.slice(0, -2);
  let whole = '';
  for (let i = raw.length; i > 0; i -= 3) whole = `${i > 3 ? ',' : ''}${raw.slice(Math.max(0, i - 3), i)}${whole}`;
  return `${dec.negative ? minusSign : ''}$${whole}.${digits.slice(-2)}`;
}

/** @param {(value: number) => string} aud @returns {(text: string | undefined) => string} */
const audMoney = (aud) => {
  const minusSign = aud?.(-1)?.startsWith('−') ? '−' : '-';
  return (text) => formatAud(text, minusSign);
};

/** How the page writes a call. @param {ReturnType<typeof bookToTaxFormInput>} x @param {(value: number) => string} aud */
export function bookToTaxInputsText(x, aud) {
  const formatted = audMoney(aud);
  const lines = x.adjustments.map((l) => `${l.label} (${l.difference}, ${l.effect}) ${formatted(l.amount)}`);
  return [x.year, `accounting profit ${formatted(x.accounting_profit)}`, ...lines, `net exempt income ${formatted(x.net_exempt_income)}`,
    `earlier tax losses ${formatted(x.opening_tax_losses)}`, `tax losses chosen ${formatted(x.tax_losses_deducted)}`].join('; ');
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function bookToTaxResult(value, aud) {
  const input = bookToTaxFormInput(value);
  const formatted = audMoney(aud);
  let a;
  try {
    a = bookToTax(input).amounts;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'book_to_tax.adjustment_invalid') {
      const item = /^adjustment (\d+)/.exec(error.message);
      throw Object.assign(new Error(item ? `Write reconciling item ${item[1]} as label | permanent or temporary | add or subtract | amount, with a label of up to 200 characters and an amount from 0 to 1,000,000,000,000, to the cent and without commas.`
        : `Enter at most ${MOST} reconciling items.`), { field: 'adjustments' });
    }
    const most = error instanceof Error && 'code' in error && error.code === 'book_to_tax.losses_deducted_invalid' && /choose: ([\d.]+)/.exec(error.message);
    if (!most) throw error;
    throw Object.assign(new Error(`The company can choose at most ${formatted(most[1])}: the lesser of its income after deductions and the earlier losses left after net exempt income.`), { field: 'deducted' });
  }
  return { inputs: bookToTaxInputsText(input, aud), principal: 0,
    rows: [['Taxable income', formatted(a.taxable_income)], ['Net income before tax losses', formatted(a.net_income_before_tax_losses)],
      ['Permanent differences added', formatted(a.permanent_additions)], ['Permanent differences subtracted', formatted(a.permanent_subtractions)],
      ['Temporary differences added', formatted(a.temporary_additions)], ['Temporary differences subtracted', formatted(a.temporary_subtractions)],
      ['Tax losses deducted from net exempt income', formatted(a.tax_losses_against_exempt_income)], ['Tax loss for the year', formatted(a.tax_loss_for_year)],
      ['Tax losses carried forward', formatted(a.closing_tax_losses)],
      ['Change in net taxable temporary differences', formatted(a.net_taxable_temporary_difference_change)]] };
}
