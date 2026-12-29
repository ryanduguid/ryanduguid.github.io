// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Commercial debt forgiveness, ITAA 1997 Division 245 (compilation 268, C2026C00471, read 30 November 2026), ported from the
// `debt-forgiveness` command of ryanduguid/australian-accounting (packages/australian-tax-calculators/src/engine/
// debt_forgiveness.rs at b42b765). Each debt's gross forgiven amount is its value less the amount offset (s 245-75), shared
// equally between debtors and rounded half up to the cent (s 245-77); its net forgiven amount is that less the amounts other
// provisions bring to account (s 245-85), nil rather than negative, less any amount a creditor under common ownership agreed
// to forgo (s 245-90). The total (s 245-105) reduces, in order and each class only to the extent of the amounts in it, tax
// losses (s 245-115), net capital losses of earlier years (s 245-130), the expenditure in the table in s 245-145 and the cost
// bases of CGT assets, investments in associates last (ss 245-175 and 245-185); the rest is disregarded (s 245-195). Every
// amount is whole cents, so the command's decimal arithmetic is exact here in BigInt cents.

import { field, flag, parseDecimal, readFields, refuse, scope, shownCents } from './aa-command.mjs';
import { fieldError } from './money.mjs';

export const DEBT_FORGIVENESS_YEARS = ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];
const MOST = 200;
const DEBT_KEYS = ['label', 'commercial_debt', 'excluded', 'value', 'amount_offset', 'debtors', 'assessable_income', 'deductions_reduced',
  'cost_bases_reduced', 'forgone_by_creditor', 'section_245_90_agreement'];
/** Rust's `char::is_whitespace` (Unicode White_Space), which the command trims from a label. */
const BLANK = /^[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/;

/** An amount in whole cents; `negative` keeps the sign of a zero entered as '-0.00', which the command shows.
 * @typedef {{cents: bigint, negative: boolean}} Cash */

/** An amount inside a debt or an item: a decimal string from 0 to $1,000,000,000,000 with at most 2 places, else null.
 * @param {unknown} value @returns {Cash | null} */
function cash(value) {
  const dec = typeof value === 'string' ? parseDecimal(value) : null;
  if (!dec?.finite || dec.exponent < -2) return null;
  const cents = dec.coefficient * 10n ** BigInt(2 + dec.exponent);
  return (dec.negative && cents > 0n) || cents > 10n ** 14n ? null : { cents, negative: dec.negative };
}

/** @param {Cash} x */
const text = (x) => `${x.negative ? '-' : ''}${shownCents(x.cents)}`;
/** @param {bigint} cents @returns {Cash} */
const plain = (cents) => ({ cents, negative: false });
/** An object's own field, or undefined. @param {Record<string, unknown>} o @param {string} key */
const own = (o, key) => (Object.hasOwn(o, key) ? o[key] : undefined);
/** An optional amount: nil when absent. @param {Record<string, unknown>} o @param {string} key */
const optional = (o, key) => (Object.hasOwn(o, key) ? cash(o[key]) : plain(0n));
/** @param {unknown} v */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @returns {v is string} */
const isLabel = (v) => typeof v === 'string' && !BLANK.test(v);

/** A decimal as Python's `str` writes one the command read (at most 2 places, no exponent). @param {unknown} value */
function decimalText(value) {
  const dec = /** @type {{coefficient: bigint, exponent: number}} */ (parseDecimal(/** @type {string} */ (value)));
  const digits = String(dec.coefficient).padStart(1 - dec.exponent, '0');
  return dec.exponent === 0 ? digits : `${digits.slice(0, dec.exponent)}.${digits.slice(dec.exponent)}`;
}

/** @typedef {{label: string, applies: boolean, value: Cash, offset: Cash, debtors: number, brought: bigint, forgone: Cash,
 *   forgoneText: string}} Debt */

/** One debt's fields, or null when one is missing or malformed. @param {Record<string, unknown>} o @returns {[Debt, boolean] | null} */
function readDebt(o) {
  const label = own(o, 'label');
  const commercial = own(o, 'commercial_debt');
  const excluded = own(o, 'excluded');
  const debtors = Object.hasOwn(o, 'debtors') ? o.debtors : 1;
  const agreed = Object.hasOwn(o, 'section_245_90_agreement') ? o.section_245_90_agreement : false;
  const brought = ['assessable_income', 'deductions_reduced', 'cost_bases_reduced'].map((key) => optional(o, key));
  const [value, offset, forgone] = [Object.hasOwn(o, 'value') ? cash(o.value) : null, optional(o, 'amount_offset'),
    optional(o, 'forgone_by_creditor')];
  if (!isLabel(label) || typeof commercial !== 'boolean' || typeof excluded !== 'boolean' || typeof agreed !== 'boolean'
    || !Number.isInteger(debtors) || Number(debtors) < 1 || Number(debtors) > 100 || brought.includes(null) || !value || !offset || !forgone) {
    return null;
  }
  return [{ label, applies: commercial && !excluded, value, offset, debtors: Number(debtors),
    brought: brought.reduce((sum, x) => sum + /** @type {Cash} */ (x).cents, 0n), forgone,
    forgoneText: forgone.cents > 0n ? decimalText(o.forgone_by_creditor) : '' }, agreed];
}

/** @param {unknown} v @param {number} n @returns {Debt} */
function debt(v, n) {
  const wrong = (/** @type {string} */ why) => refuse('debt_forgiveness.debt_invalid', `debt ${n}: ${why}`);
  if (!isObject(v)) return wrong('must be an object.');
  const o = /** @type {Record<string, unknown>} */ (v);
  if (!Object.keys(o).every((key) => DEBT_KEYS.includes(key))) return wrong(`takes ${DEBT_KEYS.join(', ')} only.`);
  const read = readDebt(o);
  if (!read) {
    return wrong('needs a label, commercial_debt and excluded true or false and a value in AUD from 0; optionally amount_offset, '
      + 'assessable_income, deductions_reduced, cost_bases_reduced and forgone_by_creditor in AUD from 0, section_245_90_agreement true '
      + 'or false and debtors a whole number from 1 to 100.');
  }
  const [x, agreed] = read;
  if (!agreed && x.forgone.cents > 0n) {
    refuse('debt_forgiveness.forgone_not_eligible', `debt ${n} (${x.label}): forgone_by_creditor needs section_245_90_agreement true, the `
      + 'stated fact that debtor and creditor are companies under common ownership from when the debt was incurred until it was forgiven '
      + '(s 245-90(1)), that the creditor would otherwise have a capital loss or a deduction under s 8-1 or s 25-35 of at least the agreed '
      + 'amount (s 245-90(2) and (3)) and that the agreement meets s 245-90(4).');
  }
  return x;
}

/** @typedef {{label: string, amount: Cash, tag: number}} Item */

/** An item's tag: 0 for none, the s 245-145 row for expenditure, 1 for an investment in an associate; null when malformed.
 * @param {string | null} tag @param {Record<string, unknown>} o */
function tagOf(tag, o) {
  if (tag === null || (tag === 'associate' && !Object.hasOwn(o, tag))) return 0;
  const given = own(o, tag);
  if (tag === 'item') return Number.isInteger(given) && Number(given) >= 1 && Number(given) <= 8 ? Number(given) : null;
  return typeof given === 'boolean' ? Number(given) : null;
}

const TAG_NEEDS = { item: ', and item a whole number from 1 to 8 (the row of the table in s 245-145)',
  associate: ', and optionally associate true or false (s 245-185)' };

/** @param {unknown} given @param {string} name @param {'item' | 'associate' | null} tag @returns {Item[]} */
function items(given, name, tag) {
  if (!Array.isArray(given) || given.length > MOST) refuse('debt_forgiveness.item_invalid', `${name}: must be a list of at most ${MOST} objects.`);
  return /** @type {unknown[]} */ (given).map((v, i) => {
    const o = isObject(v) ? /** @type {Record<string, unknown>} */ (v) : null;
    const known = o !== null && Object.keys(o).every((key) => key === 'label' || key === 'amount' || key === tag);
    const amount = o && Object.hasOwn(o, 'amount') ? cash(o.amount) : null;
    const tagged = o ? tagOf(tag, o) : null;
    if (!known || !o || !isLabel(o.label) || !amount || tagged === null) {
      refuse('debt_forgiveness.item_invalid', `${name}: entry ${i + 1}: needs a label and an amount in AUD from 0${tag ? TAG_NEEDS[tag] : ''}, `
        + 'and nothing else.');
    }
    return { label: o.label, amount, tag: tagged };
  });
}

/** One debt's gross forgiven amount, its share for this debtor and its net forgiven amount, in cents. @param {Debt} x */
function netOf(x) {
  const gross = x.applies && x.value.cents > x.offset.cents ? x.value.cents - x.offset.cents : 0n;
  const share = (2n * gross + BigInt(x.debtors)) / (2n * BigInt(x.debtors));
  const provisional = share > x.brought ? share - x.brought : 0n;
  if (x.forgone.cents > provisional) {
    refuse('debt_forgiveness.forgone_exceeds_provisional', `${x.label}: forgone_by_creditor ${x.forgoneText} is more than the provisional net `
      + `forgiven amount ${shownCents(provisional)}; s 245-90(2)(a) and (3)(a) cap the amount a creditor may agree to forgo at it.`);
  }
  return { gross, share, net: provisional - x.forgone.cents };
}

/** One class's reduction: the lesser of what is left and the class's total, taken from its items in order (ss 245-120,
 * 245-135, 245-150 and 245-180). @param {bigint} left @param {Item[]} list */
function reduce(left, list) {
  const sum = list.reduce((total, x) => total + x.amount.cents, 0n);
  const applied = left < sum ? left : sum;
  let rest = applied;
  const each = list.map((x) => {
    const take = rest < x.amount.cents ? plain(rest) : x.amount;
    rest -= take.cents;
    return take;
  });
  return { applied, each };
}

/** @typedef {{label: string, amount: string, reduced_by: string, remaining: string, item?: number, associate?: boolean}} ItemRow
 * @typedef {{year: string, amounts: Record<string, string>, debts: Array<Record<string, string | number | boolean>>,
 *   tax_losses: ItemRow[], net_capital_losses: ItemRow[], expenditures: ItemRow[], cost_bases: ItemRow[]}} DebtForgivenessResult */

/** Division 245 for one debtor and one forgiveness income year, from the command's call.
 * @param {Record<string, unknown>} call @returns {DebtForgivenessResult} */
export function debtForgiveness(call) {
  const fields = readFields(call, 'debt-forgiveness', [['debts', 'raw'], ['tax_losses', 'raw'], ['net_capital_losses', 'raw'],
    ['expenditures', 'raw'], ['cost_bases', 'raw'], ['partnership', 'raw'], ['attributable_income', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
  const year = scope(fields, DEBT_FORGIVENESS_YEARS);
  if (flag(field(fields, 'partnership').value, 'partnership')) {
    refuse('debt_forgiveness.partnership', "A partnership's unapplied net forgiven amount passes to its partners (Subdivision 245-F), which this worksheet does not apply.");
  }
  if (flag(field(fields, 'attributable_income').value, 'attributable_income')) {
    refuse('debt_forgiveness.attributable_income', 'Subdivision 245-E does not apply in working out the attributable income of a non-resident trust estate or a CFC (s 245-100).');
  }
  const list = field(fields, 'debts').value;
  if (!Array.isArray(list) || list.length < 1 || list.length > MOST) refuse('debt_forgiveness.debt_invalid', `debts must be a list of 1 to ${MOST} objects.`);
  const debts = /** @type {unknown[]} */ (list).map((v, i) => debt(v, i + 1));
  const losses = items(field(fields, 'tax_losses').value, 'tax_losses', null);
  const capital = items(field(fields, 'net_capital_losses').value, 'net_capital_losses', null);
  const spend = items(field(fields, 'expenditures').value, 'expenditures', 'item');
  const bases = items(field(fields, 'cost_bases').value, 'cost_bases', 'associate');
  const worked = debts.map(netOf);
  // Section 245-185: investments in associates after the other assets.
  const ordered = [...bases.filter((x) => x.tag === 0), ...bases.filter((x) => x.tag === 1)];
  const sum = (/** @type {bigint[]} */ terms) => terms.reduce((total, t) => total + t, 0n);
  const total = sum(worked.map((w) => w.net));
  let left = total;
  const reductions = [losses, capital, spend, ordered].map((class_) => {
    const r = reduce(left, class_);
    left -= r.applied;
    return r;
  });
  const [tl, ncl, ex, cb] = /** @type {Array<{applied: bigint, each: Cash[]}>} */ (reductions);
  const rows = (/** @type {Item[]} */ class_, /** @type {Cash[]} */ each, /** @type {'item' | 'associate' | null} */ key) => class_.map((x, i) => {
    const take = /** @type {Cash} */ (each[i]);
    return { label: x.label, amount: text(x.amount), reduced_by: text(take), remaining: shownCents(x.amount.cents - take.cents),
      ...(key === 'item' ? { item: x.tag } : key === 'associate' ? { associate: x.tag === 1 } : {}) };
  });
  return {
    year,
    amounts: { gross_forgiven_amount: shownCents(sum(worked.map((w) => w.share))), brought_to_account: shownCents(sum(debts.map((x) => x.brought))),
      forgone_by_creditors: shownCents(sum(debts.map((x) => x.forgone.cents))), total_net_forgiven_amount: shownCents(total),
      tax_losses_reduced: shownCents(tl.applied), net_capital_losses_reduced: shownCents(ncl.applied), expenditure_reduced: shownCents(ex.applied),
      cost_bases_reduced: shownCents(cb.applied), unapplied_net_forgiven_amount: shownCents(left) },
    debts: debts.map((x, i) => {
      const w = /** @type {{gross: bigint, share: bigint, net: bigint}} */ (worked[i]);
      return { label: x.label, division_245_applies: x.applies, value: text(x.value), amount_offset: text(x.offset),
        gross_forgiven_amount: shownCents(w.gross), debtors: x.debtors, gross_forgiven_amount_share: shownCents(w.share),
        brought_to_account: shownCents(x.brought), forgone_by_creditor: text(x.forgone), net_forgiven_amount: shownCents(w.net) };
    }),
    tax_losses: rows(losses, tl.each, null), net_capital_losses: rows(capital, ncl.each, null), expenditures: rows(spend, ex.each, 'item'),
    cost_bases: rows(ordered, cb.each, 'associate'),
  };
}

/** The total and its application: what a boundary case on the page states. @param {Record<string, unknown>} call */
export const debtForgivenessAmounts = (call) => debtForgiveness(call).amounts;

/** The command's call from the page's form. Debt 1 is always sent; a later debt or an item row is sent when its amount is
 * entered, its description defaulting to the row's name. @param {(name: string) => string} value */
export function debtForgivenessFormInput(value) {
  const yes = (/** @type {string} */ name) => value(name) === 'yes';
  const given = (/** @type {string} */ name) => value(name) !== '';
  const label = (/** @type {string} */ name, /** @type {string} */ fallback) => value(name) || fallback;
  const amounts = (/** @type {number} */ n) => Object.fromEntries([['amount_offset', 'offset'], ['assessable_income', 'income'],
    ['deductions_reduced', 'deductions'], ['cost_bases_reduced', 'bases']].filter(([, name]) => given(`${name}-${n}`))
    .map(([key, name]) => [key, value(`${name}-${n}`)]));
  const debts = [1, 2].filter((n) => n === 1 || given(`value-${n}`)).map((n) => {
    const debtors = value(`debtors-${n}`);
    return { label: label(`debt-label-${n}`, `Debt ${n}`), commercial_debt: yes(`commercial-${n}`), excluded: yes(`excluded-${n}`),
      value: value(`value-${n}`), ...amounts(n), debtors: /^\d{1,3}$/.test(debtors) ? Number(debtors) : debtors,
      ...(given(`forgone-${n}`) ? { forgone_by_creditor: value(`forgone-${n}`), section_245_90_agreement: yes(`agreement-${n}`) } : {}) };
  });
  const list = (/** @type {string} */ prefix, /** @type {string} */ name, /** @type {(n: number) => object} */ more = () => ({})) => [1, 2]
    .filter((n) => given(`${prefix}-amount-${n}`))
    .map((n) => ({ label: label(`${prefix}-label-${n}`, `${name} ${n}`), ...more(n), amount: value(`${prefix}-amount-${n}`) }));
  return { debts, tax_losses: list('tl', 'Tax loss'), net_capital_losses: list('ncl', 'Net capital loss'),
    expenditures: list('ex', 'Expenditure', (n) => ({ item: Number(value(`ex-item-${n}`)) })),
    cost_bases: list('cb', 'Asset', (n) => ({ associate: yes(`cb-associate-${n}`) })),
    partnership: yes('partnership'), attributable_income: yes('attributable'), year: value('year'), scope_confirmed: true };
}

/** How the page writes a call. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function debtForgivenessInputsText(x, aud) {
  const money = (/** @type {unknown} */ v) => aud(Number(v));
  const debts = x.debts.map((/** @type {Record<string, any>} */ d) => {
    const parts = [`debt ${d.label}${d.commercial_debt ? '' : ' (not a commercial debt)'}${d.excluded ? ' (excluded, s 245-40)' : ''} ${money(d.value)}`];
    if (d.amount_offset !== undefined) parts.push(`amount offset ${money(d.amount_offset)}`);
    if (d.debtors !== 1) parts.push(`${d.debtors} debtors`);
    for (const [key, words] of [['assessable_income', 'assessable income'], ['deductions_reduced', 'deductions reduced'],
      ['cost_bases_reduced', 'cost bases reduced']]) if (d[key] !== undefined) parts.push(`${words} ${money(d[key])}`);
    if (d.forgone_by_creditor !== undefined) {
      parts.push(`forgone by the creditor ${money(d.forgone_by_creditor)}${d.section_245_90_agreement ? ' under a s 245-90 agreement' : ''}`);
    }
    return parts.join(', ');
  });
  const lists = [['tax_losses', 'tax loss'], ['net_capital_losses', 'net capital loss'], ['expenditures', 'expenditure'], ['cost_bases', 'cost base']]
    .flatMap(([key, words]) => x[key].map((/** @type {Record<string, any>} */ i) => `${words} ${i.label}${i.item ? ` (item ${i.item})` : ''}`
      + `${i.associate ? ' (an investment in an associate)' : ''} ${money(i.amount)}`));
  const facts = [x.partnership ? 'a partnership' : '', x.attributable_income ? 'working out attributable income' : ''].filter(Boolean);
  return [x.year, ...facts, ...debts, ...lists].join('; ');
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function debtForgivenessResult(value, aud) {
  const input = debtForgivenessFormInput(value);
  let r;
  try {
    r = debtForgiveness(input);
  } catch (error) {
    const { code, message } = /** @type {Error & { code?: string }} */ (error);
    if (code === 'debt_forgiveness.forgone_exceeds_provisional') {
      const n = input.debts.findIndex((debt) => message.startsWith(`${debt.label}: forgone_by_creditor ${debt.forgone_by_creditor} `)) + 1;
      throw fieldError(message.replace(/forgone_by_creditor \S+/, 'the capital loss or deduction forgone'), `forgone-${n}`);
    }
    if (code !== 'debt_forgiveness.forgone_not_eligible') throw error;
    const n = message.charAt('debt '.length);
    throw fieldError(`Choose Yes for ‘The agreement meets s 245-90’ for debt ${n}, or clear the capital loss or deduction forgone: it counts only where `
      + 'debtor and creditor are companies under common ownership from when the debt was incurred until it was forgiven (s 245-90(1)), the '
      + 'creditor would otherwise have a capital loss or a deduction under s 8-1 or s 25-35 of at least the agreed amount (s 245-90(2) and (3)) '
      + 'and the agreement meets s 245-90(4).', `agreement-${n}`);
  }
  const money = (/** @type {string | number | boolean | undefined} */ v) => aud(Number(v));
  const a = r.amounts;
  const reductions = [['Tax loss', r.tax_losses], ['Net capital loss', r.net_capital_losses], ['Expenditure', r.expenditures], ['Cost base', r.cost_bases]]
    .flatMap(([kind, rows]) => /** @type {ItemRow[]} */ (rows).map((row) => [`${kind}: ${row.label}`, money(row.amount), money(row.reduced_by),
      money(row.remaining)]));
  return { inputs: debtForgivenessInputsText(input, aud), principal: 0,
    rows: [['Total net forgiven amount', money(a.total_net_forgiven_amount)], ['Tax losses reduced', money(a.tax_losses_reduced)],
      ['Net capital losses reduced', money(a.net_capital_losses_reduced)], ['Expenditure reduced', money(a.expenditure_reduced)],
      ['Cost bases reduced', money(a.cost_bases_reduced)], ['Left over and disregarded', money(a.unapplied_net_forgiven_amount)]],
    tables: { debts: r.debts.map((d) => [String(d.label), d.division_245_applies ? 'Yes' : 'No', money(d.gross_forgiven_amount_share),
      money(d.brought_to_account), money(d.forgone_by_creditor), money(d.net_forgiven_amount)]), reductions } };
}
