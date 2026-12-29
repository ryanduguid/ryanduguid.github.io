// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { fieldError, number } from './money.mjs';

// One corporate tax entity's franking account for an income year from 1 July to 30 June, 2025-26
// or 2026-27, as the franking-account command of australian-tax-calculators keeps it. Read on the
// ATO Legal Database on 19 November 2026: Income Tax Assessment Act 1997 ss 202-60, 202-65,
// 203-20 to 203-55 (the benchmark rule), 204-70 (significant variations), 205-15 and 205-30 (the
// credit and debit tables), 205-40 to 205-50 (franking deficit tax and refunds after the year's
// end), 205-70 (the offset), 214-45 and 214-150 (franking returns and due dates); the Franking Deficit Tax
// and Over-franking Tax Acts 2002, s 5 of each; and the ATO's Franking account tax return 2026
// instructions (published 30 May 2026), whose examples are the tests' vectors.
// Every amount is worked exactly as a fraction and shown half up to the cent.

/** @typedef {'private' | 'public' | 'exempt'} FrankingEntity */
/** @typedef {{date: string, type: string, amount: string, rdPart?: string}} FrankingEvent */
/** @typedef {{date: string, amount: string, credit: string, permitted?: string}} FrankingDistribution */
/** @typedef {{year: string, entity: FrankingEntity, rate: string, opening: string, rdForward: string,
 *   lastBenchmark: string, periodsSince: string, determination: boolean, taxBefore: string, offsetForward: string,
 *   earlierLiability: string, events: readonly FrankingEvent[], distributions: readonly FrankingDistribution[]}} FrankingInput */
/** @template Money @typedef {{date: string, item: string, credit: Money | null, debit: Money | null, balance: Money}} FrankingLine */
/** @template Money @typedef {{date: string, amount: Money, allocated: Money, maximum: Money, credit: Money, percentage: string,
 *   period: string, comparedWith: string | null, overFrankingTax: Money, underFrankingDebit: Money}} FrankingWorked */
/** @typedef {{start: string, end: string, benchmark: string | null, comparedWith: string | null,
 *   threshold: number | null, varies: boolean}} FrankingPeriod */
/** @template Money @typedef {{date: string, taken: false, fdtAdded: null, dueWithReturn: null, dueOtherwise: null,
 *   withinFurtherReturnWindow: false} | {date: string, taken: true, fdtAdded: Money, dueWithReturn: string | null,
 *   dueOtherwise: string, withinFurtherReturnWindow: boolean}} FrankingRefund */
/** @template Money @typedef {{credits: Money, debits: Money, yearEndBalance: Money, closing: Money, fdt: Money, fdtFromRefunds: Money,
 *   reduction: Money, offset: Money, labelK: Money, oft: Money, payable: Money, yearEndRdDeferral: Money, rdCarried: Money,
 *   offsetTotal: Money | null, offsetUsed: Money | null, offsetCarried: Money | null, grossUp: string,
 *   balanceCode: 'S' | 'D', offsetCode: 'F' | 'P' | null, authority: string, variation: boolean,
 *   required: boolean, due: string | null, ledger: FrankingLine<Money>[], distributions: FrankingWorked<Money>[],
 *   periods: FrankingPeriod[], refunds: FrankingRefund<Money>[]}} FrankingResult */

/** The event types the account takes: whether each credits it, its table item and how the page names it.
 * @type {Record<string, {credit: boolean, item: string, label: string}>} */
export const FRANKING_EVENTS = {
  payg_instalment: { credit: true, item: 's 205-15(1) item 1', label: 'PAYG instalment paid' },
  income_tax_paid: { credit: true, item: 's 205-15(1) item 2', label: 'Income tax paid' },
  franked_distribution_received: { credit: true, item: 's 205-15(1) item 3', label: 'Franking credit on a franked distribution received' },
  franked_distribution_flowed_indirectly: { credit: true, item: 's 205-15(1) item 4', label: 'Share of a franking credit through a partnership or trust' },
  tax_offset_refund_excess_paid: { credit: true, item: 's 205-15(1) item 4A', label: 'Excess of a reduced tax offset refund paid' },
  prior_year_refund_fdt: { credit: true, item: 's 205-15(1) item 5', label: 'Additional franking deficit tax from a prior-year refund' },
  exploration_credit: { credit: true, item: 's 205-15(1) item 7', label: 'Franking credit for an exploration credit' },
  dmt_paid: { credit: true, item: 's 205-15(1) item 9', label: 'Australian DMT tax paid' },
  income_tax_refund: { credit: false, item: 's 205-30(1) item 2', label: 'Income tax refund received' },
  linked_distribution: { credit: false, item: 's 205-30(1) item 5', label: 'Linked distribution debit (s 204-15)' },
  tax_exempt_bonus_shares: { credit: false, item: 's 205-30(1) item 6', label: 'Tax-exempt bonus shares debit (s 204-25)' },
  streaming_determination: { credit: false, item: 's 205-30(1) item 7', label: 'Commissioner’s streaming determination' },
  share_capital_tainting: { credit: false, item: 's 205-30(1) item 7A', label: 'Transfer to share capital (s 197-45)' },
  untainting_choice: { credit: false, item: 's 205-30(1) item 7B', label: 'Choice to untaint share capital (s 197-65)' },
  on_market_buy_back: { credit: false, item: 's 205-30(1) item 9', label: 'On-market buy-back' },
  off_market_buy_back: { credit: false, item: 's 205-30(1) item 9A', label: 'Off-market buy-back' },
  selective_capital_reduction: { credit: false, item: 's 205-30(1) item 9B', label: 'Selective reduction of capital' },
  dmt_refund: { credit: false, item: 's 205-30(1) item 14', label: 'Australian DMT tax refund received' },
};

// Rationals of BigInts, so 3/7 of a distribution stays exact.
/** @typedef {{n: bigint, d: bigint}} Q */
const gcd = (/** @type {bigint} */ a, /** @type {bigint} */ b) => { while (b) [a, b] = [b, a % b]; return a; };
/** Every denominator is above nil: a product of denominators, a power of 10 or 100, or `div` by a rate, a gross-up or a
 * maximum credit, each above nil. So the greatest common divisor is at least 1.
 * @param {bigint} n @param {bigint} [d] @returns {Q} */
const q = (n, d = 1n) => {
  const g = gcd(n < 0n ? -n : n, d);
  return { n: n / g, d: d / g };
};
const ZERO = q(0n);
const add = (/** @type {Q} */ a, /** @type {Q} */ b) => q(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (/** @type {Q} */ a, /** @type {Q} */ b) => q(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (/** @type {Q} */ a, /** @type {Q} */ b) => q(a.n * b.n, a.d * b.d);
const div = (/** @type {Q} */ a, /** @type {Q} */ b) => q(a.n * b.d, a.d * b.n);
const cmp = (/** @type {Q} */ a, /** @type {Q} */ b) => { const x = a.n * b.d - b.n * a.d; return x > 0n ? 1 : x < 0n ? -1 : 0; };
const min = (/** @type {Q} */ a, /** @type {Q} */ b) => (cmp(a, b) < 0 ? a : b);
const neg = (/** @type {Q} */ a) => q(-a.n, a.d);
const deficit = (/** @type {Q} */ balance) => (balance.n < 0n ? neg(balance) : ZERO);
/** Hundredths, half away from zero. @param {Q} a */
const hundredths = (a) => {
  const magnitude = (2n * (a.n < 0n ? -a.n : a.n) * 100n + a.d) / (2n * a.d);
  return a.n < 0n ? -magnitude : magnitude;
};
/** An exact decimal amount or percentage, rounded to 2 places. @param {Q} a */
const twoPlaces = (a) => {
  const h = hundredths(a);
  const magnitude = h < 0n ? -h : h;
  return `${h < 0n ? '-' : ''}${magnitude / 100n}.${String(magnitude % 100n).padStart(2, '0')}`;
};
/** A decimal string as a rational. @param {string} text */
const exact = (text) => {
  const [whole, fraction = ''] = text.replace(/[$,]/g, '').replace('-', '').split('.');
  const value = q(BigInt(whole + fraction), 10n ** BigInt(fraction.length));
  return text.trim().startsWith('-') ? neg(value) : value;
};

/** An amount of AUD, the field named in any refusal. @param {string} label @param {string} text @param {number} [floor] */
function money(label, text, floor = 0) {
  try {
    number(text, { min: floor, max: 1e12, money: true });
  } catch (error) {
    throw new Error(`${label}: ${/** @type {Error} */ (error).message[0].toLowerCase()}${/** @type {Error} */ (error).message.slice(1)}`);
  }
  return exact(text.trim());
}

const DAY = 86400000;
/** @param {string} iso */
const dayOf = (iso) => Date.parse(`${iso}T00:00:00Z`) / DAY;
/** @param {number} n */
const isoOf = (n) => new Date(n * DAY).toISOString().slice(0, 10);
/** `iso` moved by `months`, on the same day or the month's last. @param {string} iso @param {number} months */
function addMonths(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}
/** A real YYYY-MM-DD date from `first` to `last`, or null. @param {string} text @param {string} first @param {string} last */
function dateIn(text, first, last) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const n = dayOf(text);
  return Number.isFinite(n) && isoOf(n) === text && text >= first && text <= last ? text : null;
}
/** A day as '1 July 2025'. @param {string} iso */
export const plainDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU',
  { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A percentage from 0 to 100, to 2 places. @param {string} label @param {string} text */
function percentage(label, text) {
  try {
    number(text, { min: 0, max: 100 });
  } catch (error) {
    throw new Error(`${label}: ${/** @type {Error} */ (error).message[0].toLowerCase()}${/** @type {Error} */ (error).message.slice(1)}`);
  }
  return exact(text.trim());
}

const DIST_DEBIT = 's 205-30(1) item 1: franking credit on a distribution';
const UNDER_FRANKING = 's 205-30(1) item 3: franked below the benchmark (s 203-50(1)(b))';
const FDT_CREDIT = 's 205-15(1) item 5: last year’s franking deficit tax';

/** The checked facts that do not vary by event. @param {FrankingInput} input */
function facts(input) {
  if (!['2025-26', '2026-27'].includes(input.year)) throw new Error('Choose the income year: 2025-26 or 2026-27.');
  if (!['private', 'public', 'exempt'].includes(input.entity)) throw new Error('Choose the kind of entity.');
  if (!['25', '30'].includes(input.rate)) throw new Error('Choose the corporate tax rate for imputation purposes: 25% or 30%.');
  const end = Number(input.year.slice(0, 4)) + 1;
  const rate = q(BigInt(input.rate), 100n);
  return { start: `${end - 1}-07-01`, end: `${end}-06-30`, private: input.entity === 'private',
    exempt: input.entity === 'exempt', rate, grossUp: div(sub(q(1n), rate), rate) };
}

/** @param {FrankingEvent} e @param {number} n @param {ReturnType<typeof facts>} f */
function event(e, n, f) {
  const kind = FRANKING_EVENTS[e.type];
  if (!kind || !Object.hasOwn(FRANKING_EVENTS, e.type)) throw new Error(`Event ${n}: choose what it is.`);
  const refund = e.type === 'income_tax_refund';
  // s 205-50(2): a refund received within 3 months after the year's end can be taken back into the year.
  const last = refund ? addMonths(f.end, 3) : f.end;
  const date = dateIn(e.date, f.start, last);
  if (!date) {
    throw new Error(`Event ${n}: enter a date from ${plainDay(f.start)} to ${plainDay(last)}${refund ? ', the 3 months after the year’s end included for a refund' : ''}.`);
  }
  const amount = money(`Event ${n}`, e.amount);
  if (!amount.n) throw new Error(`Event ${n}: enter an amount above nil.`);
  if (e.rdPart !== undefined && typeof e.rdPart !== 'string') throw new Error(`Event ${n}: enter the R&D part as a decimal amount.`);
  const given = e.rdPart?.trim();
  if (given && !refund) throw new Error(`Event ${n}: an R&D part is for an income tax refund only.`);
  const rdPart = given ? money(`Event ${n}’s R&D part`, given) : ZERO;
  if (cmp(rdPart, amount) > 0) throw new Error(`Event ${n}: the R&D part is more than the refund.`);
  return { date, type: e.type, kind, amount, rdPart };
}

/** @param {FrankingDistribution} x @param {number} n @param {ReturnType<typeof facts>} f */
function distribution(x, n, f) {
  const date = dateIn(x.date, f.start, f.end);
  if (!date) throw new Error(`Distribution ${n}: enter a date from ${plainDay(f.start)} to ${plainDay(f.end)}.`);
  const amount = money(`Distribution ${n}`, x.amount);
  if (!amount.n) throw new Error(`Distribution ${n}: enter the frankable distribution, above nil.`);
  const allocated = money(`Distribution ${n}’s franking credit`, x.credit);
  if (x.permitted !== undefined && typeof x.permitted !== 'string') throw new Error(`Distribution ${n}: enter a decimal percentage.`);
  const permitted = x.permitted?.trim()
    ? percentage(`Distribution ${n}’s permitted percentage`, x.permitted) : null;
  return { date, amount, allocated, permitted };
}

/** @typedef {ReturnType<typeof facts>} Facts */
/** @typedef {{start: string, end: string, benchmark: Q | null}} Period */
/** @typedef {{maximum: Q, credit: Q, pct: Q, period: number, reference: Q | null, over: Q, under: Q}} Worked */
/** @typedef {{date: string, item: string, credit: boolean, cls: 'credit' | 'trigger' | 'refund' | 'other', amount: Q}} Line */
/** @typedef {{before: Q, forward: Q, earlier: boolean | null}} IncomeTax */

/** ss 202-60, 202-65 and 203-50: one distribution's credit and percentage, and what the benchmark of its
 * franking period, set by the first (s 203-30), makes of it.
 * @param {ReturnType<typeof distribution>} dist @param {number} i @param {Period[]} periods @param {Facts} f
 * @returns {Worked} */
function workDistribution(dist, i, periods, f) {
  const maximum = div(dist.amount, f.grossUp);
  const credit = min(dist.allocated, maximum);
  const pct = min(mul(div(dist.allocated, maximum), q(100n)), q(100n));
  const period = periods.findIndex((p) => dist.date >= p.start && dist.date <= p.end);
  let reference = /** @type {Q | null} */ (null);
  let differential = ZERO;
  const set = periods[period].benchmark;
  if (!set) {
    if (dist.permitted) {
      throw new Error(`Distribution ${i + 1}: a permitted percentage is for a distribution after the first in its franking period, whose franking percentage sets the benchmark (s 203-30).`);
    }
    periods[period].benchmark = pct;
  } else if (!f.exempt) {
    reference = dist.permitted ?? set;
    differential = sub(pct, reference);
  }
  const consequence = div(mul(dist.amount, differential.n < 0n ? neg(differential) : differential), mul(q(100n), f.grossUp));
  const over = differential.n > 0n ? consequence : ZERO;
  const under = differential.n < 0n ? consequence : ZERO;
  return { maximum, credit, pct, period, reference, over, under };
}

/** Each distribution under the benchmark rule, in its franking period.
 * @param {ReturnType<typeof distribution>[]} dists @param {Facts} f */
function benchmarkRule(dists, f) {
  const second = addMonths(f.start, 6);
  // s 203-45: a private company's franking period is its income year; otherwise each half (s 203-40(2)).
  /** @type {Period[]} */
  const periods = f.private ? [{ start: f.start, end: f.end, benchmark: null }]
    : [{ start: f.start, end: isoOf(dayOf(second) - 1), benchmark: null }, { start: second, end: f.end, benchmark: null }];
  const worked = dists.map((dist, i) => workDistribution(dist, i, periods, f));
  return { periods, worked };
}

/** The sum of the credits less the debits, from `opening`. @param {Q} opening @param {{credit: boolean, amount: Q}[]} lines */
const balanceOf = (opening, lines) => lines.reduce((sum, l) => (l.credit ? add(sum, l.amount) : sub(sum, l.amount)), opening);

/** The earlier benchmark, if one was given. @param {FrankingInput} input */
function lastBenchmark(input) {
  if (input.lastBenchmark.trim() === '') {
    if (input.periodsSince.trim()) throw new Error('Enter the last benchmark as well.');
    return null;
  }
  const since = Number(input.periodsSince);
  if (!/^\d+$/.test(input.periodsSince.trim()) || since < 1 || since > 1000) {
    throw new Error('Enter the franking periods from the one after the last benchmark’s to this year’s first, counted: a whole number from 1.');
  }
  return { pct: percentage('Last benchmark', input.lastBenchmark), since };
}

/** The income tax facts s 205-70 applies the offset to, if any were given.
 * @param {FrankingInput} input @param {Facts} f @returns {IncomeTax | null} */
function incomeTax(input, f) {
  if (!input.taxBefore.trim() && !input.offsetForward.trim()) {
    if (input.earlierLiability.trim()) throw new Error('Enter the income tax before this offset and the offset brought forward as well.');
    return null;
  }
  const before = money('Income tax before this offset', input.taxBefore);
  const forward = money('Offset brought forward', input.offsetForward);
  if (f.private && !['yes', 'no'].includes(input.earlierLiability)) {
    throw new Error('Say whether the private company had an income tax liability for an earlier income year (s 205-70(5)(c)).');
  }
  return { before, forward, earlier: f.private ? input.earlierLiability === 'yes' : null };
}

/** One event's line, with the R&D deferral applied: s 205-15(4) reduces a PAYG instalment or income tax
 * paid by the deferral left, and under s 205-30(2)(b) a refund's R&D part debits nothing and joins it.
 * @param {ReturnType<typeof event>} e @param {Q} rdPool @returns {{line: Line, rdPool: Q}} */
function eventLine(e, rdPool) {
  let { amount } = e;
  let item = `${e.kind.item}: ${e.kind.label}`;
  if (['payg_instalment', 'income_tax_paid'].includes(e.type) && rdPool.n) {
    const reduction = min(rdPool, amount);
    amount = sub(amount, reduction);
    rdPool = sub(rdPool, reduction);
    item += `, less ${twoPlaces(reduction)} under s 205-15(4)`;
  }
  if (e.type === 'income_tax_refund') {
    amount = sub(amount, e.rdPart);
    rdPool = add(rdPool, e.rdPart);
    if (e.rdPart.n) item += `, less its R&D part ${twoPlaces(e.rdPart)} under s 205-30(2)(b)`;
  }
  const cls = e.kind.credit ? 'credit' : e.type === 'income_tax_refund' ? 'refund'
    : ['linked_distribution', 'tax_exempt_bonus_shares'].includes(e.type) ? 'trigger' : 'other';
  return { line: { date: e.date, item, credit: e.kind.credit, cls, amount }, rdPool };
}

/** The year's lines in date order (on one day, events as given, then distributions), opening with the
 * credit for last year's franking deficit tax when the year opens in deficit.
 * @param {Q} opening @param {ReturnType<typeof event>[]} events @param {ReturnType<typeof distribution>[]} dists
 * @param {Worked[]} worked @param {Facts} f @param {Q} rdPool */
function yearLines(opening, events, dists, worked, f, rdPool) {
  /** @type {Line[]} */
  const lines = [];
  if (opening.n < 0n) lines.push({ date: f.start, item: FDT_CREDIT, credit: true, cls: 'credit', amount: neg(opening) });
  const order = [...events.map((e, i) => ({ date: e.date, group: 0, i })).filter((o) => o.date <= f.end),
    ...dists.map((x, i) => ({ date: x.date, group: 1, i }))]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.group - b.group || a.i - b.i));
  for (const { date, group, i } of order) {
    if (group === 0) {
      const next = eventLine(events[i], rdPool);
      rdPool = next.rdPool;
      lines.push(next.line);
      continue;
    }
    const w = worked[i];
    if (w.credit.n) lines.push({ date, item: DIST_DEBIT, credit: false, cls: 'trigger', amount: w.credit });
    if (w.under.n) lines.push({ date, item: UNDER_FRANKING, credit: false, cls: 'trigger', amount: w.under });
  }
  return { lines, rdPool };
}

/** s 205-50(2): add the deemed refunds to the FDT working, carrying the adjusted balance forward.
 * @param {Q} balance @param {Line[]} lines @param {ReturnType<typeof event>[]} events @param {Facts} f @param {Q} rdPool */
function lateRefunds(balance, lines, events, f, rdPool) {
  /** @type {{date: string, added: Q | null}[]} */
  const refunds = [];
  for (const e of events.filter((x) => x.date > f.end).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const debit = sub(e.amount, e.rdPart);
    const after = sub(balance, debit);
    if (!debit.n || after.n >= 0n) {
      refunds.push({ date: e.date, added: null });
      continue;
    }
    rdPool = add(rdPool, e.rdPart);
    lines.push({ date: f.end, item: `s 205-30(1) item 2: income tax refund received ${plainDay(e.date)}, taken to be received just before the year’s end (s 205-50(2))`,
      credit: false, cls: 'refund', amount: debit });
    refunds.push({ date: e.date, added: sub(deficit(after), deficit(balance)) });
    balance = after;
  }
  return { refunds, rdPool, balance };
}

/** Conditional return and payment dates under ss 214-45 and 214-150(4).
 * @template Money @param {{date: string, added: Q | null}[]} refunds @param {string | null} due
 * @param {(amount: Q) => Money} aud @returns {FrankingRefund<Money>[]} */
function refundDates(refunds, due, aud) {
  return refunds.map((/** @returns {FrankingRefund<Money>} */ ({ date, added }) => {
    if (!added) return { date, taken: false, fdtAdded: null, dueWithReturn: null, dueOtherwise: null, withinFurtherReturnWindow: false };
    const day = dayOf(date);
    const dueWithReturn = due && date <= due ? due : null;
    return { date, taken: true, fdtAdded: aud(added), dueWithReturn, dueOtherwise: isoOf(day + 14),
      withinFurtherReturnWindow: Boolean(dueWithReturn && dayOf(dueWithReturn) - day < 14) };
  })).sort((a, b) => Number(b.taken) - Number(a.taken));
}

/** s 205-70(2) step 1 by the ATO's method: the tax less 30% of the part attributable to item 1, 2, 3, 5 and
 * 6 debits when that part exceeds 10% of the year's credits; whole without an item 1, 3, 5 or 6 debit
 * (code F), for a private company meeting s 205-70(5) (code P) or under a Commissioner's determination.
 * @param {{fdt: Q, trigger: boolean, opening: Q, credits: Q, attributable: Q, determination: boolean, f: Facts, tax: IncomeTax | null}} a */
function currentOffset({ fdt, trigger, opening, credits, attributable, determination, f, tax }) {
  let reduction = ZERO;
  let code = /** @type {'F' | 'P' | null} */ (null);
  let authority;
  if (!fdt.n) {
    authority = 'No franking deficit tax, so no offset for the year (s 205-70(1)(a))';
  } else if (!trigger) {
    code = 'F';
    authority = 'No item 1, 3, 5 or 6 debit, so the offset is the whole franking deficit tax (s 205-70(2) step 1 and (8))';
  } else {
    const part = deficit(sub(add(opening.n > 0n ? opening : ZERO, credits), attributable));
    if (cmp(part, mul(credits, q(1n, 10n))) <= 0) {
      authority = 'The part of the deficit attributable to item 1, 2, 3, 5 and 6 debits is not more than 10% of the year’s credits, so the offset is not reduced (s 205-70(2) step 1)';
    } else if (determination) {
      authority = 'The Commissioner determined the excess was due to events outside the entity’s control, so the offset is not reduced (s 205-70(6))';
    } else if (f.private && !tax) {
      throw new Error('The offset reduction applies unless section 205-70(5) does, which turns on the private company’s income tax: enter its income tax before this offset, the offset brought forward and whether it had an earlier liability.');
    } else if (f.private && tax && tax.earlier === false && tax.before.n > 0n && cmp(tax.before, mul(fdt, q(9n, 10n))) >= 0) {
      code = 'P';
      authority = 'A private company’s first year of income tax liability, at least 90% of the deficit, so the offset is not reduced (s 205-70(5))';
    } else {
      reduction = mul(part, q(3n, 10n));
      authority = 'The part of the deficit attributable to item 1, 2, 3, 5 and 6 debits exceeds 10% of the year’s credits, so 30% of it comes off the offset (s 205-70(2) step 1)';
    }
  }
  return { reduction, code, authority };
}

/** s 204-70(1): each benchmark against the last, by more than 20 points for each franking period after
 * that one up to and including this one; s 204-70(2) leaves out an entity the rule does not apply to.
 * @param {Period[]} periods @param {{pct: Q, since: number} | null} last @param {Facts} f */
function variations(periods, last, f) {
  let variation = false;
  let previous = last ? { pct: last.pct, at: -last.since } : null;
  /** @type {FrankingPeriod[]} */
  const rows = [];
  for (const [k, p] of periods.entries()) {
    /** @type {FrankingPeriod} */
    const row = { start: p.start, end: p.end, benchmark: p.benchmark ? twoPlaces(p.benchmark) : null, comparedWith: null, threshold: null, varies: false };
    if (p.benchmark) {
      if (previous) {
        const gap = sub(p.benchmark, previous.pct);
        row.comparedWith = twoPlaces(previous.pct);
        row.threshold = 20 * (k - previous.at);
        row.varies = !f.exempt && cmp(gap.n < 0n ? neg(gap) : gap, q(BigInt(row.threshold))) > 0;
        variation ||= row.varies;
      }
      previous = { pct: p.benchmark, at: k };
    }
    rows.push(row);
  }
  return { variation, rows };
}

/** The account line by line with its running balance. @template Money
 * @param {Q} opening @param {Line[]} lines @param {(amount: Q) => Money} aud @returns {FrankingLine<Money>[]} */
function ledgerRows(opening, lines, aud) {
  let running = opening;
  return lines.map((l) => {
    running = l.credit ? add(running, l.amount) : sub(running, l.amount);
    return { date: l.date, item: l.item, credit: l.credit ? aud(l.amount) : null, debit: l.credit ? null : aud(l.amount), balance: aud(running) };
  });
}

/** Each distribution's working, in AUD. @template Money
 * @param {ReturnType<typeof distribution>[]} dists @param {Worked[]} worked @param {Period[]} periods
 * @param {(amount: Q) => Money} aud @returns {FrankingWorked<Money>[]} */
function distributionRows(dists, worked, periods, aud) {
  return dists.map((x, i) => ({ date: x.date, amount: aud(x.amount), allocated: aud(x.allocated), maximum: aud(worked[i].maximum),
    credit: aud(worked[i].credit), percentage: twoPlaces(worked[i].pct), period: periods[worked[i].period].start,
    comparedWith: worked[i].reference ? twoPlaces(/** @type {Q} */ (worked[i].reference)) : null,
    overFrankingTax: aud(worked[i].over), underFrankingDebit: aud(worked[i].under) }));
}

/**
 * The franking account for one income year: its lines and balance, franking deficit tax and its offset, the
 * benchmark rule's over-franking tax and debits, the significant variation test and the franking return's
 * amounts and due date.
 * @template Money @param {FrankingInput} input money and percentages as decimal strings, dates as YYYY-MM-DD
 * @param {(amount: Q) => Money} aud @returns {FrankingResult<Money>}
 */
function calculateFrankingAccount(input, aud) {
  if (typeof input.determination !== 'boolean') throw new Error('Say whether a Commissioner’s determination applies.');
  if (!Array.isArray(input.events) || !Array.isArray(input.distributions)) throw new Error('Supply event and distribution lists.');
  const f = facts(input);
  const opening = money('Opening balance', input.opening, -1e12);
  const last = lastBenchmark(input);
  const events = input.events.map((e, i) => event(e, i + 1, f));
  const dists = input.distributions.map((x, i) => distribution(x, i + 1, f));
  for (let i = 1; i < dists.length; i += 1) {
    if (dists[i].date < dists[i - 1].date) {
      throw new Error(`Distribution ${i + 1}: enter the distributions in date order; the first in a franking period sets its benchmark (s 203-30).`);
    }
  }
  const tax = incomeTax(input, f);
  const { periods, worked } = benchmarkRule(dists, f);
  const year = yearLines(opening, events, dists, worked, f, money('R&D deferral brought forward', input.rdForward));
  const { lines } = year;
  const yearEndBalance = balanceOf(opening, lines);
  const beforeRefunds = deficit(yearEndBalance);
  const { refunds, rdPool, balance: closing } = lateRefunds(yearEndBalance, lines, events, f, year.rdPool);

  const trigger = lines.some((l) => l.cls === 'trigger' && l.amount.n);
  const sum = (/** @type {(l: Line) => boolean} */ keep) => lines.filter(keep).reduce((t, l) => add(t, l.amount), ZERO);
  const credits = sum((l) => l.credit);
  const attributable = sum((l) => l.cls === 'trigger' || l.cls === 'refund');
  const labelK = sum((l) => l.cls === 'other' || (!trigger && l.cls === 'refund'));
  const fdt = deficit(closing);
  const { reduction, code, authority } = currentOffset({ fdt, trigger, opening, credits, attributable, determination: input.determination, f, tax });
  const offset = sub(fdt, reduction);
  const oft = worked.reduce((t, w) => add(t, w.over), ZERO);
  const { variation, rows } = variations(periods, last, f);

  const required = Boolean(fdt.n || oft.n || variation);
  // s 214-150(1): the last day of the month after the year's end.
  const due = isoOf(dayOf(addMonths(isoOf(dayOf(f.end) + 1), 1)) - 1);
  const annualDue = beforeRefunds.n || oft.n || variation ? due : null;
  const total = tax ? add(offset, tax.forward) : null;
  const used = tax && total ? min(total, tax.before) : null;
  const balanceCode = closing.n < 0n ? 'D' : 'S';
  return {
    credits: aud(credits), debits: aud(sum((l) => !l.credit)), yearEndBalance: aud(yearEndBalance), closing: aud(closing),
    fdt: aud(fdt), fdtFromRefunds: aud(sub(fdt, beforeRefunds)), reduction: aud(reduction), offset: aud(offset), labelK: aud(labelK),
    oft: aud(oft), payable: aud(add(fdt, oft)), yearEndRdDeferral: aud(year.rdPool), rdCarried: aud(rdPool),
    offsetTotal: total ? aud(total) : null, offsetUsed: used ? aud(used) : null, offsetCarried: total && used ? aud(sub(total, used)) : null,
    grossUp: (Number((f.grossUp.n * 10000n * 2n + f.grossUp.d) / (2n * f.grossUp.d)) / 10000).toFixed(4),
    balanceCode, offsetCode: code, authority, variation, required, due: annualDue,
    ledger: ledgerRows(opening, lines, aud), distributions: distributionRows(dists, worked, periods, aud),
    periods: rows, refunds: refundDates(refunds, annualDue, aud),
  };
}

/** @param {FrankingInput} input @returns {FrankingResult<number>} money in AUD */
export function frankingAccount(input) {
  return calculateFrankingAccount(input, (amount) => Number(hundredths(amount)) / 100);
}

const ENTITY_TEXT = { private: 'a private company', public: 'a company that is not a private company',
  exempt: 'a listed public company or its 100% subsidiary (s 203-20)' };
export const FRANKING_EVENT_ROWS = 8;
export const FRANKING_DISTRIBUTION_ROWS = 4;

/** The numbers of the rows with anything entered. @param {(name: string) => string} value
 * @param {string} kind @param {number} rows @param {string[]} parts */
const enteredRows = (value, kind, rows, parts) => Array.from({ length: rows }, (_, i) => i + 1)
  .filter((n) => parts.some((part) => value(`${kind}-${n}-${part}`).trim() !== ''));
/** @param {(name: string) => string} value */
const eventRows = (value) => enteredRows(value, 'event', FRANKING_EVENT_ROWS, ['date', 'amount', 'rd']);
/** @param {(name: string) => string} value */
const distributionRowsEntered = (value) => enteredRows(value, 'distribution', FRANKING_DISTRIBUTION_ROWS, ['date', 'amount', 'credit', 'permitted']);

/** The engine's input from the form's fields: the rows with anything entered, in order.
 * @param {(name: string) => string | undefined} field the form's value for a field
 * @returns {FrankingInput} */
export function frankingInput(field) {
  const value = (/** @type {string} */ name) => field(name) ?? '';
  const events = eventRows(value).map((n) => ({ date: value(`event-${n}-date`), type: value(`event-${n}-type`),
    amount: value(`event-${n}-amount`), rdPart: value(`event-${n}-rd`) }));
  const distributions = distributionRowsEntered(value).map((n) => ({ date: value(`distribution-${n}-date`),
    amount: value(`distribution-${n}-amount`), credit: value(`distribution-${n}-credit`), permitted: value(`distribution-${n}-permitted`) }));
  return /** @type {FrankingInput} */ ({ year: value('year'), entity: value('entity'), rate: value('rate'), opening: value('opening'),
    rdForward: value('rd-forward'), lastBenchmark: value('last-benchmark'), periodsSince: value('periods-since'),
    determination: value('determination') === 'yes', taxBefore: value('tax-before'), offsetForward: value('offset-forward'),
    earlierLiability: value('earlier-liability'), events, distributions });
}

/** Due dates that are not business days: a payment moves to the next business day (TAA 1953 s 8AAZMB). Monday
 * 2 August 2027 is a public holiday throughout the Northern Territory, Picnic Day. */
const PAYABLE_LATER = new Map([['2027-07-31', ', a Saturday, so payable by Tuesday 3 August 2027 (TAA 1953 s 8AAZMB)']]);

/** @param {FrankingRefund<string> & {taken: true}} refund */
function refundLabel(refund) {
  const separate = plainDay(refund.dueOtherwise);
  const withReturn = refund.dueWithReturn
    ? `${plainDay(refund.dueWithReturn)} if included in the outstanding return or ` : '';
  const further = refund.withinFurtherReturnWindow ? ' or you choose a further return under s 214-45(2)' : '';
  return `Of it, from the refund received ${plainDay(refund.date)}, due ${withReturn}${separate} if no return is outstanding${further} (s 214-150(4))`;
}

/** What a refusal of an event or distribution holds, and the part of the row to mark: the first that matches. */
const ROW_PARTS = [['R&D part', 'rd'], ['franking credit', 'credit'], ['permitted percentage', 'permitted'], ['date', 'date'], ['', 'amount']];
/** How a refusal of a fact outside those rows starts, and the field to mark. */
const FACT_REFUSALS = [['Enter the franking periods', 'periods-since'], ['Enter the last benchmark', 'last-benchmark'],
  ['Income tax before this offset: ', 'tax-before'], ['Enter the income tax before this offset', 'tax-before'],
  ['Offset brought forward: ', 'offset-forward'], ['Say whether the private company', 'earlier-liability']];

/** A refusal with the field to mark, an event or distribution numbered by its row on the page rather than its place
 * among those entered. @param {unknown} error @param {(name: string) => string} value @returns {never} */
function frankingRefusal(error, value) {
  const refused = /** @type {Error} */ (error);
  const [, kind, place, why] = /^(Event|Distribution) (\d)(.*)$/.exec(refused.message) ?? [];
  if (kind) {
    const n = (kind === 'Event' ? eventRows : distributionRowsEntered)(value)[Number(place) - 1];
    const [, part] = /** @type {string[]} */ (ROW_PARTS.find(([words]) => why.includes(words)));
    throw fieldError(`${kind} ${n}${why}`, `${kind.toLowerCase()}-${n}-${part}`);
  }
  throw Object.assign(refused, { field: FACT_REFUSALS.find(([start]) => refused.message.startsWith(start))?.[1] });
}

/** The page's inputs, rows, note and tables.
 * @param {(name: string) => string | undefined} value the form's value for a field
 * @param {(amount: string) => string} audText exact decimal AUD as the page writes it */
export function frankingAccountResult(value, audText) {
  const input = frankingInput(value);
  const { events, distributions } = input;
  let r;
  try {
    r = calculateFrankingAccount(input, twoPlaces);
  } catch (error) {
    return frankingRefusal(error, (name) => value(name) ?? '');
  }
  const count = (/** @type {number} */ n, /** @type {string} */ noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  const inputs = `${input.year}, ${ENTITY_TEXT[input.entity]}, ${input.rate}% corporate tax rate for imputation purposes, opening balance `
    + `${audText(twoPlaces(exact(input.opening)))}, ${count(events.length, 'event')}, ${count(distributions.length, 'distribution')}`;
  const taken = r.refunds.filter((x) => x.taken);
  const nonzero = (/** @type {string} */ amount) => amount !== '0.00';
  const rows = [['Franking credits for the year (label A)', audText(r.credits)], ['Franking debits for the year', audText(r.debits)],
    [`Closing balance${taken.length ? ' for the tax working' : ''}, code ${r.balanceCode}`, audText(r.closing)]];
  if (taken.length) rows.push(['Actual 30 June balance for next year’s opening', audText(r.yearEndBalance)]);
  rows.push(['Franking deficit tax (label B)', audText(r.fdt)]);
  if (taken.length) rows.push(['Of it, from refunds after the year’s end (label F, on a further return only)', audText(r.fdtFromRefunds)]);
  rows.push([`Franking deficit tax offset (label C)${r.offsetCode ? `, code ${r.offsetCode}` : ''}`, audText(r.offset)]);
  if (nonzero(r.reduction)) rows.push(['Offset reduction, 30% of the attributable part', audText(r.reduction)]);
  if (nonzero(r.labelK)) rows.push(['Debits not subject to the reduction (label K)', audText(r.labelK)]);
  rows.push(['Over-franking tax (label D)', audText(r.oft)]);
  const principal = rows.length;
  const due = r.due ? `, due ${plainDay(r.due)}${PAYABLE_LATER.get(r.due) ?? ''}${taken.length ? ' for any tax before the refunds below' : ''}` : '';
  rows.push([`Franking tax payable (label E)${due}`, audText(r.payable)]);
  for (const x of taken) rows.push([refundLabel(x), audText(x.fdtAdded)]);
  if (r.offsetUsed !== null && r.offsetCarried !== null) {
    rows.push(['Offset used against this year’s income tax', audText(r.offsetUsed)],
      ['Offset carried forward', audText(r.offsetCarried)]);
  }
  if (nonzero(r.yearEndRdDeferral) || taken.length && nonzero(r.rdCarried)) {
    rows.push(['Actual 30 June R&D deferral for next year (s 205-15(4))', audText(r.yearEndRdDeferral)]);
  }
  rows.push(['Significant variation in the benchmark (s 204-70)', r.variation ? 'Yes: disclose it' : 'No']);
  const lodgment = taken.length ? '. Refund dates assume the ordinary annual deadline. Check what was outstanding when each refund arrived and any different deadline. A refund date on a weekend or public holiday moves to the next business day (TAA 1953 s 8AAZMB)' : '';
  const note = `${r.authority}. ${r.required ? 'A franking return is needed for the year' : 'No franking return is needed: no franking deficit tax, over-franking tax or significant variation'}${lodgment}`;
  const ledger = r.ledger.map((l) => [plainDay(l.date), l.item, l.credit === null ? '' : audText(l.credit), l.debit === null ? '' : audText(l.debit), audText(l.balance)]);
  const worked = r.distributions.map((x) => [plainDay(x.date), audText(x.amount), audText(x.credit), `${x.percentage}%`,
    x.comparedWith === null ? 'Sets it' : `${x.comparedWith}%`, audText(x.overFrankingTax), audText(x.underFrankingDebit)]);
  return { inputs, rows, principal, note, tables: { ledger, distributions: worked } };
}
