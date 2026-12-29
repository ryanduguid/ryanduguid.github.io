// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Fair and reasonable allocation of an SMSF's net earnings and income tax across member accounts by daily
// weighted balance (SISR reg 5.03(2)), with Schedule 7 minimum pension checks, reg 6.01(2) TRIS 10% limits and
// s 307-80(3) retirement-phase ECPI status: the `smsf-member-allocation` command of ryanduguid/australian-accounting
// (main at fb4f1cf) ported line for line, with its inputs, 40-digit arithmetic, rounding and refusal codes.

import { field, longDay, parseDate, parseDecimal, readFields, refuse, scope } from './aa-command.mjs';
import { fieldError } from './money.mjs';
import { add, cents, cmp, dec, div, down, halfUp, int, mul, pyDecimal, sub } from './withholding-decimal.mjs';

/** @typedef {import('./withholding-decimal.mjs').Q} Q */

export const SMSF_ALLOCATION_YEARS = ['2024-25', '2025-26', '2026-27'];
export const SMSF_ALLOCATION_METHODS = ['daily_weighted_balance'];
export const SMSF_ACCOUNT_KINDS = ['accumulation', 'account_based_pension', 'transition_to_retirement'];
export const SMSF_TRANSACTION_TYPES = ['concessional_contribution', 'non_concessional_contribution', 'rollover_in',
  'pension_payment', 'lump_sum', 'rollover_out'];
const ADDS = new Set(['concessional_contribution', 'non_concessional_contribution', 'rollover_in']);
const PARAMS = /** @type {const} */ ([['accounts', 'raw'], ['net_earnings', 'dec'], ['income_tax', 'dec'],
  ['allocation_method', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
const ACCOUNT_KEYS = new Set(['label', 'kind', 'opening_balance', 'age', 'minimum_exception', 'transactions']);
const TX_KEYS = new Set(['date', 'type', 'amount']);
const BLANK = /^[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/;
const ZERO = int(0);
const LIMIT = 10n ** 14n;
const RATE_15 = dec('0.15');
const TTR_MAX_RATE = dec('0.10');
const TWELVE = int(12);
const TEN = int(10);

const BASE_WARNINGS = [
  'Operator-confirmed facts and scope; eligibility is not independently verified.',
  'Worksheet only, not advice, an assessment or a lodgment. Obtain human review.',
  "The allocation method is the trustee's, under the fund's deed and SISR reg 5.03(2); daily weighted balances are one fair and "
  + 'reasonable method, not the only one. Contributions tax and earnings tax are shared from the fund\'s stated tax, which the worksheet '
  + 'does not check.',
];

/** @param {unknown} v @returns {Map<string, unknown> | null} */
const asObject = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? new Map(Object.entries(v)) : null);

/** Non-negative decimal string `<= 1e12` with at most 2 places, preserving its rendered scale.
 * @param {unknown} v @returns {{ value: Q, text: string, zero: boolean, negative: boolean } | null} */
function parseAmount(v) {
  const parsed = typeof v === 'string' ? parseDecimal(v) : null;
  if (!parsed?.finite || parsed.exponent < -2) return null;
  if (parsed.negative && parsed.coefficient > 0n) return null;
  if (parsed.coefficient * 10n ** BigInt(2 + parsed.exponent) > LIMIT) return null;
  const text = `${parsed.negative ? '-' : ''}${pyDecimal(parsed.coefficient, parsed.exponent)}`;
  const value = div(int(parsed.coefficient), int(10n ** BigInt(-parsed.exponent)));
  return { value, text, zero: parsed.coefficient === 0n, negative: parsed.negative };
}

/** Signed decimal `[-1e12, 1e12]` with at most 2 places from `readFields`. @param {import('./aa-command.mjs').Field} f */
function signedMoney(f) {
  const parsed = f.dec;
  if (!parsed?.finite || parsed.exponent < -2 || parsed.coefficient * 10n ** BigInt(2 + parsed.exponent) > LIMIT) {
    refuse('input.signed_amount_invalid', 'Amounts must be finite Decimals, at most 2dp and 1e12 either side of nil.');
  }
  const signed = parsed.negative ? -parsed.coefficient : parsed.coefficient;
  return div(int(signed), int(10n ** BigInt(-parsed.exponent)));
}

/** Date bounds `[Y-07-01, (Y+1)-06-30]` for `year`. @param {string} year */
function yearBounds(year) {
  const startYear = Number(year.slice(0, 4));
  const start = /** @type {number} */ (parseDate(`${startYear}-07-01`));
  const end = /** @type {number} */ (parseDate(`${startYear + 1}-06-30`));
  return { start, end, length: end - start + 1 };
}

/** @param {unknown} given @param {{ start: number, end: number }} span */
function parseTransactions(given, span) {
  if (given === undefined) return [];
  if (!Array.isArray(given) || given.length > 1000) {
    refuse('smsf_member_allocation.transaction_invalid', 'transactions must be a list of at most 1000.');
  }
  return given.map((item, idx) => {
    const o = asObject(item);
    const n = idx + 1;
    const keysOk = o !== null && [...o.keys()].every((k) => TX_KEYS.has(k));
    const dateRaw = o?.get('date');
    const day = parseDate(dateRaw);
    const kind = o?.get('type');
    const amt = parseAmount(o?.get('amount'));
    if (!keysOk || day === null || day < span.start || day > span.end || typeof kind !== 'string'
      || !SMSF_TRANSACTION_TYPES.includes(kind) || !amt || amt.zero) {
      refuse('smsf_member_allocation.transaction_invalid', `transaction ${n}: needs a YYYY-MM-DD date in the year, a known type and an `
        + 'amount above 0, at most 2 dp and 1e12, and nothing else.');
    }
    return { day, date: /** @type {string} */ (dateRaw), kind, amount: amt.value };
  });
}

/** @param {unknown} given @param {{ start: number, end: number }} span */
function parseAccounts(given, span) {
  if (!Array.isArray(given) || given.length === 0 || given.length > 30) {
    refuse('smsf_member_allocation.account_invalid', 'accounts must be a list of 1 to 30 member accounts.');
  }
  return given.map((item, idx) => {
    const o = asObject(item);
    const n = idx + 1;
    const keysOk = o !== null && [...o.keys()].every((k) => ACCOUNT_KEYS.has(k));
    const label = o?.get('label');
    const kind = o?.get('kind');
    const opening = parseAmount(o?.get('opening_balance'));
    if (!keysOk || typeof label !== 'string' || BLANK.test(label) || typeof kind !== 'string'
      || !SMSF_ACCOUNT_KINDS.includes(kind) || !opening) {
      refuse('smsf_member_allocation.account_invalid', `account ${n}: needs label, kind (accumulation, account_based_pension or `
        + 'transition_to_retirement), opening_balance (at most 2 dp, 0 to 1e12), age and minimum_exception for a pension only, '
        + 'and nothing else.');
    }
    const accum = kind === 'accumulation';
    let age = null;
    let minimumException = false;
    if (accum) {
      if (o.has('age') || o.has('minimum_exception')) {
        refuse('smsf_member_allocation.account_invalid', `account ${n}: accumulation accounts take neither age nor minimum_exception.`);
      }
    } else {
      const ageRaw = o.get('age');
      const excRaw = o.get('minimum_exception');
      const excOk = excRaw === undefined || typeof excRaw === 'boolean';
      if (typeof ageRaw !== 'number' || !Number.isSafeInteger(ageRaw) || ageRaw < 0 || ageRaw > 150 || !excOk) {
        refuse('smsf_member_allocation.account_invalid', `account ${n}: a pension needs a whole age from 0 to 150 and, if stated, a `
          + 'boolean minimum_exception.');
      }
      age = ageRaw;
      minimumException = excRaw ?? false;
      if (kind === 'transition_to_retirement' && age >= 64) {
        refuse('smsf_member_allocation.transition_reaches_65', `account ${n}: a member aged ${age} on 1 July reaches 65 during the year `
          + '(ITAA 1997 s 307-80(3)); work the exempt and taxed parts of the year outside this worksheet.');
      }
    }
    const txs = parseTransactions(o.get('transactions'), span);
    return { label, kind, accum, opening: opening.value, openingText: opening.text, openingZero: opening.zero,
      openingNegZero: opening.zero && opening.negative, age, minimumException, txs };
  });
}

/** Total of transactions of `kind` for an account. @param {{ kind: string, amount: Q }[]} txs @param {string} kind @returns {Q} */
const sumKind = (txs, kind) => txs.reduce((acc, t) => (t.kind === kind ? add(acc, t.amount) : acc), ZERO);

/** Allocate `total` across `weights` by cumulative HalfUp cents so member shares sum to `total`, preserving Python `-0.00`.
 * @param {Q} total @param {Q[]} weights @returns {{ value: Q, text: string }[]} */
function shares(total, weights) {
  const whole = weights.reduce((acc, w) => add(acc, w), ZERO);
  if (cmp(total, ZERO) === 0 || cmp(whole, ZERO) === 0) return weights.map(() => ({ value: ZERO, text: '0.00' }));
  const negTotal = cmp(total, ZERO) < 0;
  let running = ZERO;
  let before = ZERO;
  let beforeNegZero = false;
  return weights.map((w) => {
    running = add(running, w);
    const uptoNegZero = cmp(running, ZERO) === 0 && negTotal;
    const upto = halfUp(div(mul(total, running), whole), 2);
    const part = sub(upto, before);
    const partNegZero = cmp(upto, ZERO) === 0 && cmp(before, ZERO) === 0 && uptoNegZero && !beforeNegZero;
    before = upto;
    beforeNegZero = uptoNegZero;
    return { value: part, text: partNegZero ? '-0.00' : cents(part) };
  });
}

/** @param {number} age */
function pensionFactor(age) {
  if (age >= 95) return '0.14';
  if (age >= 90) return '0.11';
  if (age >= 85) return '0.09';
  if (age >= 80) return '0.07';
  if (age >= 75) return '0.06';
  if (age >= 65) return '0.05';
  return '0.04';
}

/**
 * @typedef {{account_balance_used: string, percentage_factor: string, minimum_payment: string, pension_payments: string,
 *   shortfall: string, one_twelfth_of_minimum: string, minimum_met: boolean, minimum_exception_stated: boolean,
 *   maximum_payment?: string, maximum_exceeded?: boolean}} SmsfPensionSummary
 * @typedef {{label: string, kind: string, opening_balance: string, concessional_contribution: string,
 *   non_concessional_contribution: string, rollover_in: string, pension_payment: string, lump_sum: string,
 *   rollover_out: string, weighted_balance: string, earnings: string, contributions_tax: string,
 *   earnings_taxed: boolean, earnings_tax: string, closing_balance: string, pension?: SmsfPensionSummary}} SmsfAccountRow
 * @typedef {{period: string, amounts: Record<string, string>, rates: Record<string, string>,
 *   accounts: SmsfAccountRow[], warnings: string[]}} SmsfAllocationResult
 * @typedef {ReturnType<typeof parseAccounts>[number]} SmsfParsedAccount
 */

/** @param {SmsfParsedAccount} a @param {string[]} warnings @returns {{ exempt: boolean, pension?: SmsfPensionSummary }} */
function checkPension(a, warnings) {
  if (a.accum) return { exempt: false };
  const factorText = pensionFactor(/** @type {number} */ (a.age));
  const minimum = mul(halfUp(div(mul(a.opening, dec(factorText)), TEN), 0), TEN);
  const ttrMax = a.kind === 'transition_to_retirement' ? down(mul(a.opening, TTR_MAX_RATE), 2) : null;
  const paid = sumKind(a.txs, 'pension_payment');
  const shortfall = cmp(paid, minimum) < 0 ? sub(minimum, paid) : ZERO;
  const met = cmp(shortfall, ZERO) === 0;
  const over = ttrMax !== null && cmp(paid, ttrMax) > 0;
  if (!met || over) {
    warnings.push(`${a.label} did not meet the pension standards for the year: under the ATO's 'Income stream (pension) rules and payments' `
      + 'the income stream is taken to have ceased at the start of the year for income tax purposes, its payments are not super income '
      + 'stream benefits, the fund cannot claim exempt current pension income on it for this or later years and there are transfer '
      + 'balance account consequences, so this worksheet charges it earnings tax. For an account-based pension the Commissioner\'s '
      + 'exception may apply (an honest mistake giving an underpayment of no more than one-twelfth of the minimum, or matters outside '
      + "the trustee's control, with a catch-up payment): state minimum_exception only once the trustee has self-assessed it or the ATO has "
      + 'allowed it.');
  }
  return {
    exempt: a.kind === 'account_based_pension' && (met || a.minimumException),
    pension: {
      account_balance_used: a.openingText,
      percentage_factor: factorText,
      minimum_payment: cents(minimum),
      pension_payments: cents(paid),
      shortfall: cents(shortfall),
      one_twelfth_of_minimum: cents(halfUp(div(minimum, TWELVE), 2)),
      minimum_met: met,
      minimum_exception_stated: a.minimumException,
      ...(ttrMax !== null ? { maximum_payment: cents(ttrMax), maximum_exceeded: over } : {}),
    },
  };
}

/** @param {SmsfParsedAccount} a @param {{ start: number, end: number, length: number }} span @param {string[]} warnings */
function evaluateAccount(a, span, warnings) {
  if (!a.accum && a.openingZero) {
    refuse('smsf_member_allocation.pension_not_whole_year', `${a.label}: a pension account must run for the whole year (opening_balance `
      + 'above 0 and closing above 0 on every day).');
  }
  const moves = [...a.txs].sort((x, y) => x.day - y.day);
  let balance = a.opening;
  moves.forEach((m, i) => {
    const adds = ADDS.has(m.kind);
    if ((adds && !a.accum) || (m.kind === 'pension_payment' && a.accum)) {
      const message = a.accum
        ? `${a.label}: a pension_payment is allowed only from a pension account.`
        : `${a.label}: ${m.kind} is not allowed into a pension account.`;
      refuse('smsf_member_allocation.transaction_not_allowed', message);
    }
    balance = adds ? add(balance, m.amount) : sub(balance, m.amount);
    const lastToday = i + 1 === moves.length || moves[i + 1].day !== m.day;
    if (lastToday) {
      if (cmp(balance, ZERO) < 0) {
        refuse('smsf_member_allocation.balance_negative', `${a.label}: balance falls below 0 on ${m.date}; check the transactions and `
          + 'losses.');
      }
      if (!a.accum && cmp(balance, ZERO) === 0) {
        refuse('smsf_member_allocation.pension_not_whole_year', `${a.label}: a pension account must run for the whole year (opening_balance `
          + 'above 0 and closing above 0 on every day).');
      }
    }
  });
  const weightedNumerator = moves.reduce((sum, m) => {
    const term = mul(m.amount, int(span.end - m.day + 1));
    return ADDS.has(m.kind) ? add(sum, term) : sub(sum, term);
  }, mul(a.opening, int(span.length)));
  const weight = div(weightedNumerator, int(span.length));
  const weightNegZero = cmp(weight, ZERO) === 0 && a.openingNegZero && moves.length === 0;
  const { exempt, pension } = checkPension(a, warnings);
  return { a, weight, weightNegZero, taxed: !exempt, pension };
}

/** @param {ReturnType<typeof evaluateAccount>} w @param {{ value: Q, text: string }} earnShare
 * @param {Q} contribTax @param {{ value: Q, text: string }} taxShare @returns {{ closing: Q, row: SmsfAccountRow }} */
function buildAccountRow(w, earnShare, contribTax, taxShare) {
  const a = w.a;
  const conc = sumKind(a.txs, 'concessional_contribution');
  const nonConc = sumKind(a.txs, 'non_concessional_contribution');
  const rollIn = sumKind(a.txs, 'rollover_in');
  const pen = sumKind(a.txs, 'pension_payment');
  const lump = sumKind(a.txs, 'lump_sum');
  const rollOut = sumKind(a.txs, 'rollover_out');
  const closing = sub(sub(sub(sub(sub(add(add(add(add(a.opening, conc), nonConc), rollIn), earnShare.value), pen), lump), rollOut),
    contribTax), taxShare.value);
  if (cmp(closing, ZERO) < 0) {
    refuse('smsf_member_allocation.balance_negative', `${a.label}: closing balance falls below 0 after earnings and tax (${cents(closing)}).`);
  }
  return {
    closing,
    row: {
      label: a.label,
      kind: a.kind,
      opening_balance: a.openingText,
      concessional_contribution: cents(conc),
      non_concessional_contribution: cents(nonConc),
      rollover_in: cents(rollIn),
      pension_payment: cents(pen),
      lump_sum: cents(lump),
      rollover_out: cents(rollOut),
      weighted_balance: w.weightNegZero ? '-0.00' : cents(w.weight),
      earnings: earnShare.text,
      contributions_tax: cents(contribTax),
      earnings_taxed: w.taxed,
      earnings_tax: taxShare.text,
      closing_balance: cents(closing),
      ...(w.pension ? { pension: w.pension } : {}),
    },
  };
}

/** @param {ReturnType<typeof evaluateAccount>[]} worked @param {Q} earnings @param {Q} tax */
function allocateFundShares(worked, earnings, tax) {
  const weights = worked.map((w) => w.weight);
  if (cmp(earnings, ZERO) !== 0 && weights.every((w) => cmp(w, ZERO) === 0)) {
    refuse('smsf_member_allocation.no_balance', 'Every account has a daily weighted balance of 0, so non-zero net_earnings cannot be '
      + 'allocated.');
  }
  const earned = shares(earnings, weights);
  const contribsTax = worked.map(({ a }) => halfUp(mul(sumKind(a.txs, 'concessional_contribution'), RATE_15), 2));
  const ctTotal = contribsTax.reduce((acc, c) => add(acc, c), ZERO);
  const restTax = sub(tax, ctTotal);
  const taxedWeights = worked.map((w) => (w.taxed ? w.weight : ZERO));
  if (cmp(restTax, ZERO) !== 0 && taxedWeights.every((w) => cmp(w, ZERO) === 0)) {
    refuse('smsf_member_allocation.tax_unallocable', 'income_tax after contributions tax is non-zero, but every account is either tax-exempt '
      + 'or has a daily weighted balance of 0.');
  }
  if (cmp(restTax, ZERO) < 0 && worked.some((w) => !w.taxed && cmp(w.weight, ZERO) !== 0)) {
    refuse('smsf_member_allocation.refund_with_retirement_phase', 'income_tax is below contributions_tax, leaving negative earnings tax '
      + 'alongside a tax-exempt retirement-phase pension account: check whether the refund belongs to refundable tax offsets on exempt '
      + 'income rather than to taxed accounts alone.');
  }
  return { earned, contribsTax, ctTotal, restTax, earnTax: shares(restTax, taxedWeights) };
}

/** Allocate an SMSF's net earnings and income tax across its member accounts for the year.
 * @param {Record<string, unknown>} call @returns {SmsfAllocationResult} */
export function smsfMemberAllocation(call) {
  const fields = readFields(call, 'smsf-member-allocation', PARAMS);
  const year = scope(fields, SMSF_ALLOCATION_YEARS);
  if (field(fields, 'allocation_method').value !== 'daily_weighted_balance') {
    refuse('smsf_member_allocation.method_unsupported', 'allocation_method must be daily_weighted_balance: this worksheet shares earnings '
      + 'by daily weighted balance (SISR reg 5.03(2)).');
  }
  const span = yearBounds(year);
  const accounts = parseAccounts(field(fields, 'accounts').value, span);
  const earnings = signedMoney(field(fields, 'net_earnings'));
  const tax = signedMoney(field(fields, 'income_tax'));

  /** @type {string[]} */
  const warnings = [...BASE_WARNINGS];
  const worked = accounts.map((a) => evaluateAccount(a, span, warnings));
  const { earned, contribsTax, ctTotal, restTax, earnTax } = allocateFundShares(worked, earnings, tax);
  const built = worked.map((w, i) => buildAccountRow(w, earned[i], contribsTax[i], earnTax[i]));
  const sumOpen = worked.reduce((acc, w) => add(acc, w.a.opening), ZERO);
  const sumClose = built.reduce((acc, b) => add(acc, b.closing), ZERO);

  return {
    period: year,
    amounts: {
      net_earnings: cents(earnings),
      income_tax: cents(tax),
      contributions_tax: cents(ctTotal),
      earnings_tax: cents(restTax),
      opening_balances: cents(sumOpen),
      closing_balances: cents(sumClose),
    },
    rates: { contributions_tax_rate: '0.15', days_in_year: String(span.length) },
    accounts: built.map((b) => b.row),
    warnings,
  };
}

/** A text area's lines split on '|', skipping blank lines and preserving missing/extra cells for engine validation.
 * @param {string} text */
const splitRows = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean)
  .map((row) => row.split('|').map((cell) => cell.trim()));

/** @param {string} text */
const parseAgeCell = (text) => (/^-?\d+$/.test(text) ? Number(text) : text);

/** @param {string} text */
const parseBoolCell = (text) => (text === 'yes' || text === 'true' ? true : text === 'no' || text === 'false' ? false : text);

/** The form's input as the command's call. @param {(name: string) => string} value */
export function smsfMemberAllocationFormInput(value) {
  const byLabel = new Map();
  const accounts = splitRows(value('accounts')).map((cells, idx) => {
    const [label, kind, opening_balance, ageCell = '', excCell = '', ...extra] = cells;
    /** @type {Record<string, unknown>} */
    const account = { label, kind, opening_balance, transactions: [] };
    if (ageCell !== '') account.age = parseAgeCell(ageCell);
    if (excCell !== '') account.minimum_exception = parseBoolCell(excCell);
    if (extra.length) account.extra = extra.join(' | ');
    if (byLabel.has(label)) {
      throw Object.assign(new Error(`account ${idx + 1}: label '${label}' is already used by another account, so its transactions could not be routed.`),
        { code: 'smsf_member_allocation.account_invalid', field: 'accounts' });
    }
    byLabel.set(label, account);
    return account;
  });
  splitRows(value('transactions')).forEach((cells, idx) => {
    const [target, date, type, amount, ...extra] = cells;
    const owner = byLabel.get(target);
    if (!owner) {
      throw Object.assign(new Error(`transaction ${idx + 1}: account '${target}' is not in the accounts list.`),
        { code: 'smsf_member_allocation.transaction_invalid', field: 'transactions' });
    }
    const tx = extra.length ? { date, type, amount, extra: extra.join(' | ') } : { date, type, amount };
    /** @type {unknown[]} */ (owner.transactions).push(tx);
  });
  return {
    accounts,
    net_earnings: value('net-earnings'),
    income_tax: value('income-tax'),
    allocation_method: value('method'),
    year: value('year'),
    scope_confirmed: true,
  };
}

/** @param {Record<string, unknown>} call */
export function smsfMemberAllocationAmounts(call) {
  return smsfMemberAllocation(call).amounts;
}

const KIND_WORDS = new Map([
  ['accumulation', 'accumulation'],
  ['account_based_pension', 'account-based pension'],
  ['transition_to_retirement', 'TRIS'],
]);

/** How the page writes the command's input. @param {ReturnType<typeof smsfMemberAllocationFormInput>} x @param {(v: number) => string} aud */
export function smsfMemberAllocationInputsText(x, aud) {
  const txCount = x.accounts.reduce((sum, a) => sum + /** @type {unknown[]} */ (a.transactions).length, 0);
  const parts = x.accounts.map((a) => `${a.label} (${KIND_WORDS.get(/** @type {string} */ (a.kind)) ?? a.kind}, `
    + `${aud(Number(a.opening_balance) || 0)})`).join(', ');
  return `${x.year}; ${x.accounts.length} ${x.accounts.length === 1 ? 'account' : 'accounts'} (${parts}); `
    + `${txCount} ${txCount === 1 ? 'transaction' : 'transactions'}; net earnings ${aud(Number(x.net_earnings) || 0)}, `
    + `income tax ${aud(Number(x.income_tax) || 0)}`;
}

/** A refusal in the page's words, with the field to mark. @param {Error & { code?: string }} error
 * @param {ReturnType<typeof smsfMemberAllocationFormInput>} input @param {(v: number) => string} aud */
function pageRefusal(error, input, aud) {
  const { code, message } = error;
  if (code === 'smsf_member_allocation.balance_negative') {
    return Object.assign(error, { message: message.replace(/\((-\d+\.\d{2})\)\.$/, (_, closing) => `(${aud(Number(closing))}).`)
      .replace(/ on (\d{4}-\d{2}-\d{2});/, (_, iso) => ` on ${longDay(iso)};`) });
  }
  if (/^transaction \d+: needs/.test(message)) {
    const first = Number(input.year.slice(0, 4));
    return fieldError(`Write each transaction as account label | date | type | amount, with a date in the ${input.year} income year (${first}-07-01 to ${first + 1}-06-30), a type this page lists and an amount above 0, to the cent.`, 'transactions');
  }
  if (code === 'smsf_member_allocation.account_invalid' && message.startsWith('account ')) {
    return Object.assign(error, { message: `Write ${message.slice(0, message.indexOf(':'))} as label | kind | opening | age on 1 July | minimum exception, with a kind this page lists and an opening balance of 0 or more, to the cent. Give a whole age from 0 to 150 for a pension only, with yes as the minimum exception where one applies.`, field: 'accounts' });
  }
  const [, account, age] = /^account (\d+): a member aged (\d+) on 1 July reaches 65/.exec(message) ?? [];
  if (Number(age) >= 65) {
    return fieldError(`Account ${account}: a member aged ${age} on 1 July has reached 65, so the TRIS is in the retirement phase (ITAA 1997 s 307-80(3)). Enter it as account_based_pension.`, 'accounts');
  }
  if (code === 'smsf_member_allocation.pension_not_whole_year') {
    const label = message.slice(0, message.indexOf(': a pension account must'));
    const opensAtNil = input.accounts.some((a) => a.label === label && Number(a.opening_balance) === 0);
    return fieldError(`${label}: a pension account must run for the whole year, with an opening balance above 0 and a balance above 0 at the end of every day.`, opensAtNil ? 'accounts' : 'transactions');
  }
  if (code === 'smsf_member_allocation.transaction_not_allowed') return Object.assign(error, { field: 'transactions' });
  if (code === 'smsf_member_allocation.no_balance') {
    return fieldError('Every account has a weighted balance of 0, so the net earnings cannot be shared.', 'accounts');
  }
  if (code === 'smsf_member_allocation.tax_unallocable') {
    return fieldError('The income tax differs from the contributions tax, but no account can take the difference: each is tax-exempt or has a weighted balance of 0.', 'income-tax');
  }
  if (code === 'smsf_member_allocation.refund_with_retirement_phase') {
    return fieldError('The fund income tax is less than the contributions tax, which leaves a refund beside a tax-exempt pension account. Check whether the refund belongs to refundable tax offsets on exempt income rather than to the taxed accounts alone.', 'income-tax');
  }
  return error;
}

/** The page's result. @param {(name: string) => string} value @param {(v: number) => string} aud */
export function smsfMemberAllocationResult(value, aud) {
  const input = smsfMemberAllocationFormInput(value);
  let r;
  try {
    r = smsfMemberAllocation(input);
  } catch (error) {
    throw pageRefusal(/** @type {Error} */ (error), input, aud);
  }
  const money = (/** @type {string} */ text) => aud(Number(text) || 0);
  /** @type {[string, string][]} */
  const rows = [
    ['Opening member balances', money(r.amounts.opening_balances)],
    ['Fund net earnings', money(r.amounts.net_earnings)],
    ['Contributions tax (15% on concessional)', money(r.amounts.contributions_tax)],
    ['Earnings tax allocated', money(r.amounts.earnings_tax)],
    ['Closing member balances', money(r.amounts.closing_balances)],
  ];
  const accountRows = r.accounts.map((a) => {
    const pensionNote = a.pension
      ? (a.pension.minimum_met
        ? (a.pension.maximum_exceeded ? `Over TTR max ${money(/** @type {string} */ (a.pension.maximum_payment))}` : `Min ${money(a.pension.minimum_payment)} met`)
        : (a.pension.minimum_exception_stated ? `Exception (min ${money(a.pension.minimum_payment)})` : `Shortfall ${money(a.pension.shortfall)}`))
      : 'Taxed';
    return [
      a.label,
      /** @type {string} */ (KIND_WORDS.get(a.kind)),
      money(a.opening_balance),
      money(a.weighted_balance),
      money(a.earnings),
      money(a.contributions_tax),
      a.earnings_taxed ? money(a.earnings_tax) : 'Exempt ($0.00)',
      money(a.closing_balance),
      pensionNote,
    ];
  });
  const pensionAlerts = r.warnings.slice(3);
  return {
    inputs: smsfMemberAllocationInputsText(input, aud),
    rows,
    principal: 4,
    ...(pensionAlerts.length ? { note: pensionAlerts.join(' ').replace(/\.$/, '') } : {}),
    tables: { accounts: accountRows },
  };
}
