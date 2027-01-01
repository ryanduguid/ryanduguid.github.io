// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Consolidation eliminations for a parent and its directly held subsidiaries: the `consolidation-eliminations`
// command of ryanduguid/australian-accounting (main at 709311b) ported line for line, with its inputs, journals and
// refusal codes in the order the command checks them. The command applies AASB 10 (compilation ACOMPnov24_01-26)
// paras 19 to 24 and B86 to B96 and AASB 3 (F2023C00389) paras 18, 19, 32, 34 to 36 and 42, read on 26 November
// 2026. It is accounting consolidation, not the tax consolidation of ITAA 1997 Part 3-90.

import { field, flag, parseDecimal, readFields, refuse, scope } from './aa-command.mjs';

export const CONSOLIDATION_YEARS = ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];
const MOST_SUBSIDIARIES = 20;
const MOST_LINES = 500;
const MOST_ITEMS = 500;
const LONGEST_LABEL = 200;
const NCI = 'Non-controlling interests';
const GOODWILL = 'Goodwill';
const CLASSES = ['asset', 'liability', 'equity', 'income', 'expense'];
const CODE = 'consolidation_eliminations.';

/**
 * A decimal as the command holds one: a sign, a coefficient and an exponent. Sums keep the smaller exponent and
 * products add them, as Python's Decimal does; every value here stays well inside its 40-digit context.
 * @typedef {{neg: boolean, c: bigint, e: number}} D
 */

/** @param {string} text @returns {D} */
const d = (text) => {
  const [whole, fraction = ''] = text.split('.');
  return { neg: false, c: BigInt(`${whole}${fraction}`), e: -fraction.length };
};
const ZERO = d('0');
const ONE = d('1');
/** @param {D} a @param {number} e */
const scaled = (a, e) => (a.neg ? -a.c : a.c) * 10n ** BigInt(a.e - e);
/** @param {bigint} n @param {number} e @param {boolean} zeroNeg @returns {D} */
const make = (n, e, zeroNeg) => ({ neg: n < 0n || (n === 0n && zeroNeg), c: n < 0n ? -n : n, e });
/** @param {D} a @param {D} b */
const add = (a, b) => {
  const e = Math.min(a.e, b.e);
  return make(scaled(a, e) + scaled(b, e), e, a.neg && b.neg);
};
/** Negation; nil stays positive, as in the command. @param {D} a @returns {D} */
const neg = (a) => ({ ...a, neg: a.c !== 0n && !a.neg });
/** @param {D} a @param {D} b */
const sub = (a, b) => add(a, { ...b, neg: !b.neg });
/** @param {D} a @param {D} b @returns {D} */
const mul = (a, b) => ({ neg: a.neg !== b.neg, c: a.c * b.c, e: a.e + b.e });
/** @param {D} a @param {D} b */
const cmp = (a, b) => {
  const e = Math.min(a.e, b.e);
  const diff = scaled(a, e) - scaled(b, e);
  return diff < 0n ? -1 : diff > 0n ? 1 : 0;
};
/** To cents, half away from zero, keeping the sign. @param {D} a @returns {D} */
const cents = (a) => {
  if (a.e >= -2) return { ...a, c: a.c * 10n ** BigInt(a.e + 2), e: -2 };
  const scale = 10n ** BigInt(-2 - a.e);
  return { ...a, c: (2n * a.c + scale) / (2n * scale), e: -2 };
};
/** Python's str() of a decimal with exponent 0 or below. @param {D} a */
export const shown = (a) => {
  const digits = a.c.toString().padStart(1 - a.e, '0');
  const point = digits.length + a.e;
  return `${a.neg ? '-' : ''}${digits.slice(0, point)}${a.e < 0 ? `.${digits.slice(point)}` : ''}`;
};

/** Rust's White_Space, which `trim()` strips from a label. */
const SPACE = /^[\t\n\v\f\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/;

/** @param {string} code @param {string} why @returns {never} */
function bad(code, why) {
  return refuse(CODE + code, why);
}

/** @param {unknown} v @param {string} what @param {readonly string[]} keys @returns {Record<string, unknown>} */
function object(v, what, keys) {
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
    const o = /** @type {Record<string, unknown>} */ (v);
    const own = Object.keys(o);
    if (own.every((k) => keys.includes(k)) && keys.every((k) => own.includes(k))) return o;
  }
  return bad('item_invalid', `${what}: must be an object with exactly ${keys.join(', ')}.`);
}

/** @param {unknown} v @param {string} what @returns {string} */
function label(v, what) {
  if (typeof v === 'string' && !SPACE.test(v) && [...v].length <= LONGEST_LABEL) return v;
  return bad('item_invalid', `${what}: must be text of 1 to ${LONGEST_LABEL} characters.`);
}

/** An amount at most 2 places and $1,000,000,000,000, from nil or either side of it. @param {unknown} v @param {string} what @param {boolean} signed @returns {D} */
function amount(v, what, signed) {
  const dec = typeof v === 'string' ? parseDecimal(v) : null;
  if (dec?.finite && dec.exponent >= -2) {
    const value = make(dec.negative ? -dec.coefficient : dec.coefficient, dec.exponent, dec.negative);
    const limit = d('1000000000000');
    if (cmp(value, signed ? neg(limit) : ZERO) >= 0 && cmp(value, limit) <= 0) return value;
  }
  return bad('item_invalid', `${what}: must be a decimal string, at most 2 dp and 1e12${signed ? ' either side of nil' : ', from nil'}.`);
}

/** @param {unknown} given @param {string} what @param {number} least @param {number} most @returns {unknown[]} */
function list(given, what, least, most) {
  if (Array.isArray(given) && given.length >= least && given.length <= most) return given;
  return bad('item_invalid', `${what} must be a list of ${least} to ${most} entries.`);
}

/** @typedef {{account: string, cls: string, amount: D}} Line */
/** @typedef {{ownership: D, investment: string, consideration: D, nci: D, equity: Array<[string, D]>}} Acquisition */
/** @typedef {{name: string, lines: Line[], acquisition: Acquisition | null}} Entity */
/** @typedef {{account: string, cls: string, change: D}} Posting */
/** @typedef {{id: string, authority: string, postings: Posting[]}} Journal */

/** @param {unknown} v @param {string} what @returns {Line} */
function line(v, what) {
  const o = object(v, what, ['account', 'class', 'amount']);
  const account = label(o.account, what);
  const cls = CLASSES.find((c) => c === o.class);
  if (cls === undefined) bad('item_invalid', `${what}: class must be one of ${CLASSES.join(', ')}.`);
  return { account, cls, amount: amount(o.amount, what, true) };
}

/** @param {unknown} v @param {string} name @returns {Line[]} */
function lines(v, name) {
  if (!Array.isArray(v) || v.length < 1 || v.length > MOST_LINES) bad('item_invalid', `${name}: lines must be a list of 1 to ${MOST_LINES} lines.`);
  const read = v.map((l, i) => line(l, `${name} line ${i + 1}`));
  const seen = new Set();
  read.forEach((l) => {
    if (seen.has(l.account) || l.account === NCI || l.account === GOODWILL) {
      bad('account_invalid', `${name}: ${l.account} appears twice or is a name the worksheet keeps for itself (${NCI}, ${GOODWILL}).`);
    }
    seen.add(l.account);
  });
  // Debits (assets and expenses) less credits on their natural sides: nil when the trial balance balances.
  const net = read.reduce((sum, l) => (l.cls === 'asset' || l.cls === 'expense' ? add(sum, l.amount) : sub(sum, l.amount)), ZERO);
  if (net.c !== 0n) bad('unbalanced', `${name}: assets and expenses must equal liabilities, equity and income.`);
  return read;
}

/** @param {unknown} v @param {string} what @returns {D} */
function ownership(v, what) {
  const dec = typeof v === 'string' ? parseDecimal(v) : null;
  if (dec?.finite && dec.exponent >= -6) {
    const r = make(dec.negative ? -dec.coefficient : dec.coefficient, dec.exponent, dec.negative);
    if (cmp(r, ZERO) > 0 && cmp(r, ONE) <= 0) return r;
  }
  return bad('ownership_invalid', `${what}: ownership must be a decimal fraction above 0 and at most 1, at most 6 places.`);
}

/** @param {Record<string, unknown>} o @param {string} name @returns {Acquisition} */
function acquisition(o, name) {
  const own = ownership(o.ownership, name);
  const nci = amount(o.nci_at_acquisition, `${name} nci_at_acquisition`, false);
  if ((cmp(own, ONE) === 0) !== (nci.c === 0n)) {
    bad('nci_invalid', `${name}: nci_at_acquisition must be nil for a wholly owned subsidiary and above nil otherwise (AASB 3 para 19).`);
  }
  const given = o.equity_at_acquisition;
  if (!Array.isArray(given) || given.length < 1 || given.length > MOST_LINES) {
    bad('item_invalid', `${name}: equity_at_acquisition must be a list of 1 to ${MOST_LINES} entries.`);
  }
  /** @type {Array<[string, D]>} */
  const equity = given.map((e, i) => {
    const what = `${name} equity_at_acquisition ${i + 1}`;
    const item = object(e, what, ['account', 'amount']);
    return [label(item.account, what), amount(item.amount, what, true)];
  });
  const investment = label(o.investment_account, `${name} investment_account`);
  return { ownership: own, investment, consideration: amount(o.consideration, `${name} consideration`, false), nci, equity };
}

/** @param {unknown} given @returns {Entity} */
function parent(given) {
  const o = object(given, 'parent', ['name', 'lines']);
  const name = label(o.name, 'parent name');
  return { name, lines: lines(o.lines, name), acquisition: null };
}

/** @param {unknown} given @returns {Entity[]} */
function subsidiaries(given) {
  const keys = ['name', 'lines', 'ownership', 'investment_account', 'consideration', 'nci_at_acquisition', 'equity_at_acquisition'];
  return list(given, 'subsidiaries', 1, MOST_SUBSIDIARIES).map((v, i) => {
    const o = object(v, `subsidiary ${i + 1}`, keys);
    const name = label(o.name, `subsidiary ${i + 1} name`);
    const read = lines(o.lines, name);
    return { name, lines: read, acquisition: acquisition(o, name) };
  });
}

/** The group's entities with what each elimination has taken from each line so far. */
class Group {
  /** @param {Entity[]} all */
  constructor(all) {
    this.entities = all;
    this.used = all.map((e) => e.lines.map(() => ZERO));
    /** @type {Journal[]} */
    this.journals = [];
  }

  /** @param {string} name */
  entity(name) {
    const i = this.entities.findIndex((e) => e.name === name);
    if (i < 0) bad('entity_unknown', `${name} is not the parent or a subsidiary given.`);
    return i;
  }

  /** @param {number} e @param {string} account @param {string} cls */
  has(e, account, cls) {
    const entity = /** @type {Entity} */ (this.entities[e]);
    if (!entity.lines.some((l) => l.account === account && l.cls === cls)) bad('account_invalid', `${entity.name} has no ${cls} line ${account}.`);
  }

  /** Takes `take` from an entity's line of `cls`, its natural side down. @param {number} e @param {string} account @param {string} cls @param {D} take @returns {Posting} */
  take(e, account, cls, take) {
    const entity = /** @type {Entity} */ (this.entities[e]);
    const used = /** @type {D[]} */ (this.used[e]);
    const i = entity.lines.findIndex((l) => l.account === account && l.cls === cls);
    if (i < 0) bad('account_invalid', `${entity.name} has no ${cls} line ${account}.`);
    const left = sub(/** @type {Line} */ (entity.lines[i]).amount, /** @type {D} */ (used[i]));
    const wanted = cents(take);
    if (cmp(left, wanted) < 0 && cmp(wanted, ZERO) > 0) {
      bad('exceeds_line', `${entity.name}'s ${account} holds ${shown(left)} left to eliminate, less than ${shown(wanted)}.`);
    }
    used[i] = add(/** @type {D} */ (used[i]), wanted);
    return { account, cls, change: neg(wanted) };
  }
}

/** AASB 10 para B86(b) with AASB 3 para 32: the investment against equity at acquisition. @param {Group} g @param {number} s */
function investment(g, s) {
  const entity = /** @type {Entity} */ (g.entities[s]);
  const acq = /** @type {Acquisition} */ (entity.acquisition);
  let net = ZERO;
  /** @type {Posting[]} */
  const postings = [];
  acq.equity.forEach(([account, value], k) => {
    net = add(net, value);
    if (acq.equity.slice(0, k).some(([a]) => a === account)) bad('account_invalid', `${entity.name}: equity_at_acquisition names ${account} twice.`);
    g.has(s, account, 'equity');
    postings.push({ account, cls: 'equity', change: neg(value) });
  });
  const goodwill = sub(add(acq.consideration, acq.nci), net);
  if (cmp(goodwill, ZERO) < 0) {
    bad('bargain_purchase', `${entity.name}: net assets at acquisition exceed consideration and the non-controlling interest, a bargain purchase recognised only after the reassessment of AASB 3 paras 34 to 36, which this worksheet does not apply.`);
  }
  postings.push(g.take(0, acq.investment, 'asset', acq.consideration));
  if (goodwill.c !== 0n) postings.push({ account: GOODWILL, cls: 'asset', change: goodwill });
  if (acq.nci.c !== 0n) postings.push({ account: NCI, cls: 'equity', change: acq.nci });
  g.journals.push({ id: `${entity.name}: investment and equity at acquisition`, authority: 'AASB 10 para B86(b); AASB 3 paras 19 and 32', postings });
  return goodwill;
}

/** Para B86(b): each investment line is eliminated in full, so it must carry the consideration. @param {Group} g */
function investmentsEliminated(g) {
  const parent = /** @type {Entity} */ (g.entities[0]);
  for (const s of g.entities.slice(1)) {
    const account = /** @type {Acquisition} */ (s.acquisition).investment;
    const i = parent.lines.findIndex((l) => l.account === account);
    const carried = /** @type {Line} */ (parent.lines[i]).amount;
    if (cmp(carried, /** @type {D} */ (/** @type {D[]} */ (g.used[0])[i])) !== 0) {
      bad('investment_not_eliminated', `${account} carries ${shown(carried)}, not the consideration of the subsidiaries it holds; eliminating it in full (AASB 10 para B86(b)) needs the carrying amount at the consideration, which this worksheet does not reconcile.`);
    }
  }
}

/** Paras 22 and B94: the non-controlling interest's share of each equity line's movement since acquisition. @param {Group} g @param {number} s */
function nciSince(g, s) {
  const e = /** @type {Entity} */ (g.entities[s]);
  const acq = /** @type {Acquisition} */ (e.acquisition);
  const share = sub(ONE, acq.ownership);
  if (share.c === 0n) return;
  /** @type {Posting[]} */
  const postings = [];
  let total = ZERO;
  for (const l of e.lines.filter((x) => x.cls === 'equity')) {
    const at = acq.equity.find(([a]) => a === l.account)?.[1] ?? ZERO;
    const part = cents(mul(sub(l.amount, at), share));
    if (part.c !== 0n) {
      total = add(total, part);
      postings.push({ account: l.account, cls: 'equity', change: neg(part) });
    }
  }
  if (postings.length) {
    postings.push({ account: NCI, cls: 'equity', change: total });
    g.journals.push({ id: `${e.name}: non-controlling interest in equity since acquisition`, authority: 'AASB 10 paras 22 and B94', postings });
  }
}

/** Para B86(c): stated intra-group pairs eliminated in full. @param {Group} g @param {unknown} given @param {string} what @param {[[string, string], [string, string]]} keys */
function pairs(g, given, what, keys) {
  list(given, what, 0, MOST_ITEMS).forEach((v, i) => {
    const item = `${what} ${i + 1}`;
    const o = object(v, item, [keys[0][0], keys[1][0], 'amount']);
    const value = amount(o.amount, item, false);
    const [a, b] = keys.map(([key]) => {
      const side = object(o[key], `${item} ${key}`, ['entity', 'account']);
      return [label(side.entity, item), label(side.account, item)];
    });
    const [ea, eb] = [g.entity(/** @type {string[]} */ (a)[0]), g.entity(/** @type {string[]} */ (b)[0])];
    if (ea === eb || value.c === 0n) bad('item_invalid', `${item}: needs 2 different entities and an amount above nil.`);
    const postings = [g.take(ea, /** @type {string[]} */ (a)[1], keys[0][1], value), g.take(eb, /** @type {string[]} */ (b)[1], keys[1][1], value)];
    g.journals.push({ id: item, authority: 'AASB 10 para B86(c)', postings });
  });
}

/** @param {Field} f @returns {D} */
function taxRate(f) {
  const dec = f.dec;
  if (dec?.finite && dec.exponent >= -6) {
    const r = make(dec.negative ? -dec.coefficient : dec.coefficient, dec.exponent, dec.negative);
    if (cmp(r, ZERO) >= 0 && cmp(r, ONE) < 0) return r;
  }
  return bad('tax_rate_invalid', 'tax_rate must be a decimal fraction from 0 up to but not including 1, at most 6 places: the stated rate for the deferred tax on eliminated unrealised profit (AASB 112), 0 where none is recognised.');
}
/** @typedef {import('./aa-command.mjs').Field} Field */

/** Para B86(c): stated unrealised profit in a buyer's closing inventory, with its stated tax effect; gives each
 * seller's after-tax unrealised profit. @param {Group} g @param {unknown} given @param {D} rate */
function unrealised(g, given, rate) {
  const keys = ['seller', 'buyer', 'inventory_account', 'cost_of_sales_account', 'profit', 'income_tax_account', 'deferred_tax_account'];
  const afterTax = g.entities.map(() => ZERO);
  list(given, 'unrealised_profits', 0, MOST_ITEMS).forEach((v, i) => {
    const item = `unrealised profit ${i + 1}`;
    const o = object(v, item, keys);
    const profit = amount(o.profit, item, false);
    const seller = g.entity(label(o.seller, item));
    const buyer = g.entity(label(o.buyer, item));
    const deferred = label(o.deferred_tax_account, item);
    if (seller === buyer || profit.c === 0n || deferred === NCI || deferred === GOODWILL) {
      bad('item_invalid', `${item}: needs a seller and a buyer that differ, a profit above nil and a deferred tax account other than ${NCI} or ${GOODWILL}.`);
    }
    const cos = label(o.cost_of_sales_account, item);
    g.has(seller, cos, 'expense');
    const inventory = label(o.inventory_account, item);
    const postings = [{ account: cos, cls: 'expense', change: profit }, g.take(buyer, inventory, 'asset', profit)];
    const tax = cents(mul(profit, rate));
    if (tax.c !== 0n) {
      const expense = label(o.income_tax_account, item);
      postings.push(g.take(seller, expense, 'expense', tax), { account: deferred, cls: 'asset', change: tax });
    }
    g.journals.push({ id: item, authority: 'AASB 10 para B86(c); AASB 112', postings });
    afterTax[seller] = add(/** @type {D} */ (afterTax[seller]), sub(profit, tax));
  });
  return afterTax;
}

/** @typedef {{account: string, cls: string, combined: D, eliminations: D}} Row */

/** Para B86(a): like lines combined, then the journals posted, sorted by class. @param {Group} g @returns {Row[]} */
function rows(g) {
  /** @type {Map<string, Row>} */
  const out = new Map();
  /** @param {string} account @param {string} cls */
  const row = (account, cls) => {
    let r = out.get(account);
    if (r && r.cls !== cls) {
      bad('class_conflict', `${account} is given with more than one class; like items combine only with like (AASB 10 para B86(a)).`);
    }
    if (!r) {
      r = { account, cls, combined: ZERO, eliminations: ZERO };
      out.set(account, r);
    }
    return r;
  };
  for (const l of g.entities.flatMap((e) => e.lines)) {
    const r = row(l.account, l.cls);
    r.combined = add(r.combined, l.amount);
  }
  for (const p of g.journals.flatMap((j) => j.postings)) {
    const r = row(p.account, p.cls);
    r.eliminations = add(r.eliminations, p.change);
  }
  return [...out.values()].sort((a, b) => CLASSES.indexOf(a.cls) - CLASSES.indexOf(b.cls));
}

/** Income less expenses. @param {Array<[string, D]>} items */
const profit = (items) => items.reduce((net, [cls, v]) => (cls === 'income' ? add(net, v) : cls === 'expense' ? sub(net, v) : net), ZERO);
/** @param {Row[]} all @param {string} cls @param {string} skip */
const sum = (all, cls, skip) => all.filter((r) => r.cls === cls && r.account !== skip).reduce((t, r) => add(add(t, r.combined), r.eliminations), ZERO);

/** Para B94: each partly owned subsidiary's profit, less its own after-tax unrealised profit, times the
 * non-controlling share. @param {Group} g @param {D[]} afterTax */
function nciProfit(g, afterTax) {
  let total = ZERO;
  g.entities.forEach((e, i) => {
    if (!e.acquisition) return;
    const own = profit(e.lines.map((l) => [l.cls, l.amount]));
    total = add(total, cents(mul(sub(own, /** @type {D} */ (afterTax[i])), sub(ONE, e.acquisition.ownership))));
  });
  return total;
}

/** One posting as a debit or a credit: a rise in an asset or expense, or a fall in anything else, is a debit.
 * @param {Posting} p */
function shownPosting(p) {
  const up = cmp(p.change, ZERO) > 0;
  const size = shown(up ? p.change : neg(p.change));
  const debit = (p.cls === 'asset' || p.cls === 'expense') === up;
  return { account: p.account, class: p.cls, debit: debit ? size : '0.00', credit: debit ? '0.00' : size };
}

/**
 * Runs `consolidation-eliminations` on a call shaped as the command's JSON input.
 * @param {Record<string, unknown> | null} call
 */
export function consolidationEliminations(call) {
  const fields = readFields(call, 'consolidation-eliminations', [['parent', 'raw'], ['subsidiaries', 'raw'],
    ['intra_group_balances', 'raw'], ['intra_group_transactions', 'raw'], ['unrealised_profits', 'raw'], ['tax_rate', 'dec'],
    ['acquired_in_period', 'raw'], ['fair_value_adjustments', 'raw'], ['previously_held_interest', 'raw'],
    ['ownership_changed', 'raw'], ['intra_group_dividends', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
  const year = scope(fields, CONSOLIDATION_YEARS);
  /** @type {Array<[string, string]>} */
  const excluded = [
    ['acquired_in_period', 'A subsidiary acquired during the period is consolidated only from the date control is obtained (AASB 10 paras 20 and B88), which needs its results split at that date; this worksheet does not apply that.'],
    ['fair_value_adjustments', 'Identifiable assets and liabilities measured at acquisition-date fair values other than their carrying amounts (AASB 3 para 18) need adjustments and their later depreciation (AASB 10 para B88), which this worksheet does not apply.'],
    ['previously_held_interest', 'A business combination achieved in stages remeasures the previously held interest (AASB 3 paras 32(a)(iii) and 42), which this worksheet does not apply.'],
    ['ownership_changed', 'A change in ownership without loss of control is an equity transaction (AASB 10 paras 23 and B96), which this worksheet does not apply.'],
    ['intra_group_dividends', "Intra-group dividends, and the non-controlling interest's share of them, are eliminated under AASB 10 para B86(c) by entries this worksheet does not make."],
  ];
  for (const [key, why] of excluded) if (flag(field(fields, key).value, key)) bad(key, why);
  const rate = taxRate(field(fields, 'tax_rate'));
  const all = [parent(field(fields, 'parent').value), ...subsidiaries(field(fields, 'subsidiaries').value)];
  all.forEach((e, i) => {
    if (all.slice(0, i).some((o) => o.name === e.name)) bad('item_invalid', `${e.name} names 2 entities.`);
  });
  const g = new Group(all);
  let goodwill = ZERO;
  for (let s = 1; s < all.length; s += 1) {
    goodwill = add(goodwill, investment(g, s));
    nciSince(g, s);
  }
  investmentsEliminated(g);
  pairs(g, field(fields, 'intra_group_balances').value, 'intra-group balance', [['receivable', 'asset'], ['payable', 'liability']]);
  pairs(g, field(fields, 'intra_group_transactions').value, 'intra-group transaction', [['income', 'income'], ['expense', 'expense']]);
  const afterTax = unrealised(g, field(fields, 'unrealised_profits').value, rate);
  const table = rows(g);
  const consolidated = profit(table.map((r) => [r.cls, add(r.combined, r.eliminations)]));
  const nciShare = nciProfit(g, afterTax);
  const owners = sub(consolidated, nciShare);
  const ownersEquity = sum(table, 'equity', NCI);
  const amounts = {
    goodwill,
    consolidated_profit: consolidated,
    profit_attributable_to_owners: owners,
    profit_attributable_to_non_controlling_interests: nciShare,
    non_controlling_interests: add(sub(sum(table, 'equity', ''), ownersEquity), nciShare),
    equity_attributable_to_owners: add(ownersEquity, owners),
    total_assets: sum(table, 'asset', ''),
    total_liabilities: sum(table, 'liability', ''),
  };
  return {
    period: year,
    amounts: Object.fromEntries(Object.entries(amounts).map(([k, v]) => [k, shown(cents(v))])),
    journals: g.journals.map((j) => ({ journal: j.id, authority: j.authority, lines: j.postings.map(shownPosting) })),
    lines: table.map((r) => ({ account: r.account, class: r.cls, combined: shown(r.combined), eliminations: shown(r.eliminations), consolidated: shown(add(r.combined, r.eliminations)) })),
  };
}

/** The consolidated figures: what a boundary case on the page states. @param {Record<string, unknown>} call */
export const consolidationAmounts = (call) => consolidationEliminations(call).amounts;

/** A text area's lines, each split on '|' into trimmed cells; blank lines are skipped. @param {string} text */
const cells = (text) => text.split('\n').filter((row) => row.trim() !== '').map((row) => row.split('|').map((cell) => cell.trim()));
/** Each line's cells as an object with `keys`, a missing cell as undefined so the command refuses it.
 * @param {string} text @param {string[]} keys */
const records = (text, keys) => cells(text).map((row) => Object.fromEntries(keys.map((key, i) => [key, row[i]])));

/** The call the form describes: the parent and one subsidiary. @param {(name: string) => string} value */
export function consolidationFormInput(value) {
  const parentName = value('parent-name').trim();
  const subName = value('sub-name').trim();
  const owned = value('ownership');
  const pair = (/** @type {string} */ name, /** @type {[string, string]} */ [first, second]) => records(value(name), ['a', 'b', 'c', 'd', 'amount'])
    .map((r) => ({ [first]: { entity: r.a, account: r.b }, [second]: { entity: r.c, account: r.d }, amount: r.amount }));
  return {
    parent: { name: parentName, lines: records(value('parent-lines'), ['account', 'class', 'amount']) },
    subsidiaries: [{ name: subName, lines: records(value('sub-lines'), ['account', 'class', 'amount']), ownership: owned,
      investment_account: value('investment').trim(), consideration: value('consideration'), nci_at_acquisition: value('nci'),
      equity_at_acquisition: records(value('equity'), ['account', 'amount']) }],
    intra_group_balances: pair('balances', ['receivable', 'payable']),
    intra_group_transactions: pair('transactions', ['income', 'expense']),
    unrealised_profits: records(value('unrealised'), ['seller', 'buyer', 'inventory_account', 'cost_of_sales_account', 'profit',
      'income_tax_account', 'deferred_tax_account']),
    tax_rate: value('tax-rate'),
    acquired_in_period: value('acquired-in-period') === 'yes',
    fair_value_adjustments: value('fair-value') === 'yes',
    previously_held_interest: value('previously-held') === 'yes',
    ownership_changed: value('ownership-changed') === 'yes',
    intra_group_dividends: value('dividends') === 'yes',
    year: value('year'),
    scope_confirmed: true,
  };
}

/** The number of items with its noun, plural unless 1. @param {readonly unknown[]} items @param {string} noun */
const some = (items, noun) => `${items.length} ${noun}${items.length === 1 ? '' : 's'}`;

/** How the page writes a call. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function consolidationInputsText(x, aud) {
  const s = x.subsidiaries[0];
  const owned = /** @type {import('./aa-command.mjs').Dec & {finite: true}} */ (parseDecimal(s.ownership));
  const percent = shown(mul({ neg: false, c: owned.coefficient, e: owned.exponent }, d('100'))).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return `${x.year}; ${x.parent.name} holds ${percent}% of ${s.name}, bought for ${aud(Number(s.consideration))} with `
    + `${aud(Number(s.nci_at_acquisition))} of non-controlling interest; ${some(x.intra_group_balances, 'intra-group balance')}, `
    + `${some(x.intra_group_transactions, 'intra-group transaction')}, ${some(x.unrealised_profits, 'unrealised profit')} at a tax rate of ${x.tax_rate}`;
}

/** The field a refusal is about, from the entries that bring it back; undefined for any other.
 * @param {string} message @param {ReturnType<typeof consolidationFormInput>} x */
function namingField(message, x) {
  const refused = (/** @type {Record<string, unknown>} */ call) => {
    try { consolidationEliminations(call); } catch (error) { return /** @type {Error} */ (error).message === message; }
    return false;
  };
  // The command takes the investment first, then each list in this order.
  /** @type {Record<string, unknown>} */
  let call = { ...x, intra_group_balances: [], intra_group_transactions: [], unrealised_profits: [] };
  if (!refused(call)) {
    /** @type {[string, object][]} */
    const lists = [['balances', { intra_group_balances: x.intra_group_balances }],
      ['transactions', { intra_group_transactions: x.intra_group_transactions }], ['unrealised', { unrealised_profits: x.unrealised_profits }]];
    return lists.find(([, list]) => { call = { ...call, ...list }; return refused(call); })?.[0];
  }
  const [parentName, sub] = [x.parent.name, x.subsidiaries[0]];
  if (message === `${parentName} has no asset line ${sub.investment_account}.`) return 'investment';
  if (message.startsWith(`${parentName}'s ${sub.investment_account} holds `)) return 'consideration';
  return message.startsWith(`${sub.name} has no equity line `) ? 'equity' : undefined;
}

/** The page's words for a refusal that names the command's fields, and the field to mark; null for any other.
 * @param {string} message @param {ReturnType<typeof consolidationFormInput>} x
 * @returns {[string, string] | null} */
function pageRefusal(message, x) {
  if (message.startsWith('tax_rate must') || message.startsWith('Enter tax rate in digits')) {
    return ['Enter the tax rate on eliminated unrealised profit as a fraction of 0 or more and less than 1, with at most 6 decimal places, such as 0.3.', 'tax-rate'];
  }
  if (message.includes('nci_at_acquisition')) {
    return ['Enter the non-controlling interest at acquisition: 0 for a wholly owned subsidiary, or an amount above 0 for any other (AASB 3 para 19).', 'nci'];
  }
  if (message.includes(': ownership must be')) {
    return ['Enter the parent’s share of the subsidiary as a fraction above 0 and at most 1, with at most 6 decimal places, such as 0.8.', 'ownership'];
  }
  const subName = x.subsidiaries[0].name;
  // How the command starts a row's refusal, the text area, its title, and what its text cells and its figure are.
  const areas = [[`${x.parent.name} line`, 'parent-lines', 'the parent’s trial balance', 'the account', 'amount'],
    [`${subName} line`, 'sub-lines', 'the subsidiary’s trial balance', 'the account', 'amount'],
    [`${subName} equity_at_acquisition`, 'equity', 'the subsidiary’s equity at acquisition', 'the account', 'amount'],
    ['intra-group balance', 'balances', 'the intra-group balances', 'each entity and account', 'amount'],
    ['intra-group transaction', 'transactions', 'the intra-group income and expenses', 'each entity and account', 'amount'],
    ['unrealised profit', 'unrealised', 'the unrealised profit in closing inventory', 'each entity and account', 'profit']];
  for (const [start, name, title, text, figure] of areas) {
    const row = message.startsWith(`${start} `) ? /^(\d+): (.*)$/s.exec(message.slice(start.length + 1)) : null;
    const where = `on line ${row?.[1]} of ${title}`;
    if (row?.[2].startsWith('class must')) return [`Enter the class ${where} as asset, liability, equity, income or expense.`, name];
    if (row?.[2].startsWith('must be text')) return [`Enter ${text} ${where}, in up to ${LONGEST_LABEL} characters.`, name];
    if (row?.[2].startsWith('must be a decimal')) {
      return [`Enter the ${figure} ${where} to the cent and without commas, such as 1250.50, `
        + `${row[2].endsWith('either side of nil.') ? 'up to 1,000,000,000,000 either side of 0' : 'from 0 to 1,000,000,000,000'}.`, name];
    }
  }
  if (message.includes('equity_at_acquisition')) return [message.replace('equity_at_acquisition', 'equity at acquisition'), 'equity'];
  const field = namingField(message, x);
  return field ? [message, field] : null;
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function consolidationResult(value, aud) {
  const input = consolidationFormInput(value);
  let r;
  try {
    r = consolidationEliminations(input);
  } catch (error) {
    const words = pageRefusal(/** @type {Error} */ (error).message, input);
    throw words ? Object.assign(new Error(words[0]), { field: words[1] }) : error;
  }
  const a = r.amounts;
  const money = (/** @type {string} */ text) => aud(Number(text));
  return { inputs: consolidationInputsText(input, aud), principal: 0,
    rows: [['Consolidated profit', money(a.consolidated_profit)], ['Profit attributable to owners of the parent', money(a.profit_attributable_to_owners)],
      ['Profit attributable to non-controlling interests', money(a.profit_attributable_to_non_controlling_interests)],
      ['Goodwill', money(a.goodwill)], ['Non-controlling interests', money(a.non_controlling_interests)],
      ['Equity attributable to owners of the parent', money(a.equity_attributable_to_owners)], ['Total assets', money(a.total_assets)],
      ['Total liabilities', money(a.total_liabilities)]],
    tables: { journals: r.journals.flatMap((j) => j.lines.map((l) => [j.journal, l.account, money(l.debit), money(l.credit)])),
      lines: r.lines.map((l) => [l.account, l.class, money(l.combined), money(l.eliminations), money(l.consolidated)]) } };
}
