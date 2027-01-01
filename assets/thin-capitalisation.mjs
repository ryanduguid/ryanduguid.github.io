// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Thin capitalisation for a general class investor: the `thin-capitalisation` command of
// ryanduguid/australian-accounting (main at e10377e, after f6c04c5) ported line for line for ITAA 1997 Subdivision 820-AA, with its
// inputs, steps and refusal codes in the order the command checks them. The command reads ITAA 1997 compilation 268
// (C2026C00471): the fixed ratio test (ss 820-50(1)(a), 820-51(1) and 820-52), the group ratio test (ss 820-50(1)(b),
// 820-51(2) and 820-53 to 820-55), the third party debt test (ss 820-50(1)(c) and 820-427A), each deduction's share
// (s 820-50(2)), the special deduction (ss 820-56 to 820-59) and the exemptions (ss 820-35, 820-37 and 820-39), read
// again on 30 November 2026. A financial entity or ADI that no exemption covers takes Subdivisions 820-B to 820-E,
// which this page refuses rather than works.

import { field, flag, money as moneyCheck, parseDecimal, readFields, refuse, scope } from './aa-command.mjs';
import { fieldError } from './money.mjs';

export const THIN_CAPITALISATION_YEARS = ['2023-24', '2024-25', '2025-26', '2026-27'];
const MOST_DEDUCTIONS = 200;
const PREC = 40;

// A decimal as Python's Decimal holds it, worked in the command's 40-digit context.
/** @typedef {{neg: boolean, c: bigint, e: number}} D */
/** @param {string} text @returns {D} */
const lit = (text) => {
  const [whole, frac = ''] = text.split('.');
  return { neg: false, c: BigInt(whole + frac), e: -frac.length };
};
const ZERO = lit('0');
const ten = (/** @type {number} */ n) => 10n ** BigInt(n);
/** Rounded to the context, a half to even. @param {boolean} neg @param {bigint} c @param {number} e @returns {D} */
function fix(neg, c, e) {
  const digits = String(c).length;
  if (digits <= PREC) return { neg, c, e };
  const drop = digits - PREC;
  const unit = ten(drop);
  let q = c / unit;
  const rest = 2n * (c % unit);
  if (rest > unit || (rest === unit && q % 2n === 1n)) q += 1n;
  return String(q).length > PREC ? { neg, c: q / 10n, e: e + drop + 1 } : { neg, c: q, e: e + drop };
}
/** @param {D} a @param {D} b @returns {D} */
function add(a, b) {
  const e = Math.min(a.e, b.e);
  const sa = a.c * ten(a.e - e) * (a.neg ? -1n : 1n);
  const sb = b.c * ten(b.e - e) * (b.neg ? -1n : 1n);
  const sum = sa + sb;
  if (sum === 0n) return { neg: a.neg && b.neg && a.c === 0n && b.c === 0n, c: 0n, e };
  return fix(sum < 0n, sum < 0n ? -sum : sum, e);
}
/** @param {D} a @param {D} b */
const sub = (a, b) => add(a, { ...b, neg: !b.neg });
/** @param {D} a @param {D} b */
const mul = (a, b) => (a.c === 0n || b.c === 0n ? { neg: a.neg !== b.neg, c: 0n, e: a.e + b.e } : fix(a.neg !== b.neg, a.c * b.c, a.e + b.e));
/** Python's division in the context: exact quotients take the ideal exponent. @param {D} a @param {D} b @returns {D} */
function div(a, b) {
  const neg = a.neg !== b.neg;
  if (a.c === 0n) return { neg, c: 0n, e: a.e - b.e };
  const shift = String(b.c).length - String(a.c).length + PREC + 1;
  let e = a.e - b.e - shift;
  // Inputs hold at most 15 digits and a product at most 30, so the shift is never negative.
  const [num, den] = [a.c * ten(shift), b.c];
  let c = num / den;
  if (num % den !== 0n) {
    if (c % 5n === 0n) c += 1n;
  } else {
    while (e < a.e - b.e && c % 10n === 0n) {
      c /= 10n;
      e += 1;
    }
  }
  return fix(neg, c, e);
}
/** @param {D} a @param {D} b @returns {number} */
function cmp(a, b) {
  const d = sub(a, b);
  return d.c === 0n ? 0 : d.neg ? -1 : 1;
}
/** @param {D} v */
const max0 = (v) => (cmp(v, ZERO) > 0 ? v : ZERO);
/** To the cent, a half away from nil, keeping the sign of nil. @param {D} v @returns {D} */
function cents(v) {
  if (v.e >= -2) return { neg: v.neg, c: v.c * ten(v.e + 2), e: -2 };
  const unit = ten(-2 - v.e);
  return { neg: v.neg, c: (2n * v.c + unit) / (2n * unit), e: -2 };
}
/** Python's str() of a decimal. @param {D} v @returns {string} */
export function decText(v) {
  const digits = String(v.c);
  const left = v.e + digits.length;
  const dot = v.e <= 0 && left > -6 ? left : 1;
  let body;
  if (dot <= 0) body = `0.${'0'.repeat(-dot)}${digits}`;
  else if (dot >= digits.length) body = digits + '0'.repeat(dot - digits.length);
  else body = `${digits.slice(0, dot)}.${digits.slice(dot)}`;
  const exp = left === dot ? '' : `E${left - dot >= 0 ? '+' : ''}${left - dot}`;
  return `${v.neg ? '-' : ''}${body}${exp}`;
}
/** @param {D} v */
const shown = (v) => decText(cents(v));
/** @param {D[]} values */
const total = (values) => values.reduce((sum, v) => add(sum, v), ZERO);

// The command's input checks.
/** A finite decimal, as every caller has checked. @param {import('./aa-command.mjs').Dec} dec @returns {D} */
const fromDec = (dec) => {
  const d = /** @type {{negative: boolean, coefficient: bigint, exponent: number}} */ (dec);
  return { neg: d.negative, c: d.coefficient, e: d.exponent };
};
/** `money`: a decimal from nil to $1e12 with at most 2 places. @param {import('./aa-command.mjs').Field} f */
function money(f) {
  moneyCheck(typeof f.value === 'string' ? f.dec : null);
  return fromDec(/** @type {import('./aa-command.mjs').Dec} */ (f.dec));
}
/** `signed_money`: as money, either side of nil. @param {import('./aa-command.mjs').Field} f */
function signedMoney(f) {
  const dec = typeof f.value === 'string' ? f.dec : null;
  const v = dec?.finite ? fromDec(dec) : null;
  if (!v || v.e < -2 || cmp({ ...v, neg: false }, lit('1000000000000')) > 0) {
    refuse('input.signed_amount_invalid', 'Amounts that may be negative must be finite Decimals, at most 2dp and 1e12 either side of nil.');
  }
  return v;
}
/** A decimal string inside a list, read as money, or null. @param {unknown} value */
function textAmount(value) {
  if (typeof value !== 'string') return null;
  const dec = parseDecimal(value);
  if (!dec) return null;
  try {
    moneyCheck(dec);
  } catch {
    return null;
  }
  return fromDec(dec);
}
/** @param {unknown} value */
const signedText = (value) => {
  if (typeof value !== 'string') return null;
  const dec = parseDecimal(value);
  if (!dec?.finite) return null;
  const v = fromDec(dec);
  return v.e < -2 || cmp({ ...v, neg: false }, lit('1000000000000')) > 0 ? null : v;
};

/** @param {string} why @returns {never} */
function fact(why) {
  return refuse('thin_capitalisation.fact_invalid', why);
}
/** @param {string} key @param {string} why @returns {never} */
function notUsed(key, why) {
  return refuse('thin_capitalisation.input_not_used', `${key} is not used here: ${why}.`);
}
/** @param {string} why @returns {never} */
function missing(why) {
  return refuse('thin_capitalisation.input_missing', why);
}

const SUBTRACTED = ['franking_credits', 'associate_dividends', 'rd_notional_deductions'];
const ADDED = ['division_40_43_deductions', 'forestry_deductions', 'section_70_120_deductions', 'excess_tax_ebitda_amount'];
const GR_GROUP = ['gr_group_net_third_party_interest_expense', 'gr_group_net_profit', 'gr_group_adjusted_net_third_party_interest_expense',
  'gr_group_depreciation_and_amortisation', 'gr_group_negative_member_ebitda'];
/** Subdivision 820-AA's inputs other than s 820-37's. */
const AA = ['interest_and_equivalent_income', 'taxable_income', ...SUBTRACTED, ...ADDED, 'frt_disallowed_amounts', ...GR_GROUP];
/** The inputs of Subdivisions 820-B to 820-E. */
const OLDER = ['whole_year', 'inward_investment_vehicle', 'foreign_controlled_australian_entity', 'average_debt_capital',
  'average_associate_entity_debt', 'average_pe_associate_entity_debt', 'average_controlled_foreign_entity_debt',
  'average_borrowed_securities_amount', 'average_cost_free_debt_capital', 'average_assets', 'average_excluded_equity_interests',
  'average_associate_entity_equity', 'average_controlled_foreign_entity_equity', 'average_non_debt_liabilities',
  'average_zero_capital_amount', 'average_associate_entity_excess_amount', 'average_on_lent_amount', 'average_worldwide_debt',
  'average_worldwide_equity', 'statement_worldwide_debt', 'statement_worldwide_equity', 'statement_worldwide_assets',
  'statement_average_australian_assets', 'audited_consolidated_statements', 'average_adi_equity_capital',
  'average_interest_free_pe_loans', 'average_risk_weighted_assets', 'average_tier_1_prudential_capital_deductions',
  'worldwide_capital_risk_weighted_assets', 'worldwide_capital_tier_1_prudential_capital_deductions', 'group_average_tier_1_capital',
  'group_average_risk_weighted_assets', 'arm_length_capital_amount'];
const SIGNED = ['average_worldwide_equity', 'statement_worldwide_equity', 'statement_worldwide_assets', 'taxable_income',
  'gr_group_net_third_party_interest_expense', 'gr_group_net_profit', 'gr_group_adjusted_net_third_party_interest_expense'];
const RAW = ['frt_disallowed_amounts', 'gr_group_negative_member_ebitda', 'whole_year', 'inward_investment_vehicle',
  'foreign_controlled_australian_entity', 'audited_consolidated_statements'];
/** The command's optional inputs in its order: a decimal string read as one, the rest as given. */
const OPTIONAL = /** @type {ReadonlyArray<readonly [string, 'dec' | 'raw']>} */ ([...AA.slice(0, 15), 'average_australian_assets',
  'average_total_assets', ...OLDER].map((key) => [key, RAW.includes(key) ? 'raw' : 'dec']));
const PARAMS = /** @type {const} */ ([['test', 'raw'], ['entity_class', 'raw'], ['plantation_forestry_entity', 'raw'],
  ['special_purpose_entity', 'raw'], ['outward_investor_only', 'raw'], ['associate_inclusive_debt_deductions', 'dec'],
  ['debt_deductions', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);

const TESTS = ['fixed_ratio', 'group_ratio', 'third_party_debt', 'maximum_allowable_debt', 'minimum_capital_amount'];
const CLASSES = ['general_class_investor', 'not_covered', 'outward_investing_financial_entity', 'inward_investing_financial_entity',
  'outward_investing_adi', 'inward_investing_adi'];
const NIL_CARRY = /** @type {const} */ (['frt_disallowed_amounts',
  'a choice under s 820-46(3) or (4) makes every earlier fixed ratio test disallowed amount nil (s 820-58)']);
/** Unicode white space as the command's trim reads it. */
const BLANK = /^[\t-\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/;

/** @typedef {{label: string, amount: D, thirdParty: boolean | undefined}} Deduction */
/** @param {unknown} v @param {number} n @returns {Deduction} */
function deduction(v, n) {
  const wrong = (/** @type {string} */ why) => refuse('thin_capitalisation.debt_deductions_invalid', `debt deduction ${n}: ${why}`);
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return wrong('must be an object.');
  const o = new Map(Object.entries(v));
  if (![...o.keys()].every((k) => ['label', 'amount', 'third_party'].includes(k))) return wrong('takes label, amount and third_party only.');
  const label = o.get('label');
  const amount = textAmount(o.get('amount'));
  const third = o.get('third_party');
  if (typeof label !== 'string' || BLANK.test(label) || !amount || !(third === undefined || typeof third === 'boolean')) {
    return wrong('needs a label, an amount in AUD from 0 and, optionally, third_party true or false.');
  }
  return { label, amount, thirdParty: third };
}

/** @param {unknown} given @param {string} t */
function deductions(given, t) {
  if (!Array.isArray(given) || given.length < 1 || given.length > MOST_DEDUCTIONS) {
    refuse('thin_capitalisation.debt_deductions_invalid', `debt_deductions must be a list of 1 to ${MOST_DEDUCTIONS} objects.`);
  }
  const all = given.map((v, i) => deduction(v, i + 1));
  const marked = all.filter((x) => x.thirdParty !== undefined).length;
  if (t === 'third_party_debt' && marked < all.length) {
    missing('Under the third party debt test every debt deduction needs third_party: whether it is attributable to a debt interest that satisfies the third party debt conditions (s 820-427A(1) to (3)).');
  }
  if (t !== 'third_party_debt' && marked > 0) notUsed('third_party', 'it matters only under the third party debt test (s 820-427A)');
  return all;
}

/** @param {Map<string, import('./aa-command.mjs').Field>} fields @param {string} t @param {boolean} general */
function checkUnused(fields, t, general) {
  const group = 'the GR group figures belong to the group ratio test (s 820-53)';
  const third = 'the third party debt test compares debt deductions with the third party earnings limit alone (s 820-50(1)(c))';
  /** @type {Array<readonly [string, string]>} */
  const unused = { fixed_ratio: GR_GROUP.map((k) => /** @type {const} */ ([k, group])), // eslint-disable-line security/detect-object-injection -- the keys are the fixed field names of this table
    group_ratio: [/** @type {const} */ (['excess_tax_ebitda_amount', 's 820-60 adds it only where no choice is made (fixed ratio test)']), NIL_CARRY],
    third_party_debt: [...['taxable_income', 'interest_and_equivalent_income', ...SUBTRACTED, ...ADDED, ...GR_GROUP].map((k) => /** @type {const} */ ([k, third])),
      NIL_CARRY] }[t] ?? [];
  const byClass = general
    ? OLDER.map((k) => [k, 'it belongs to Subdivisions 820-B to 820-E, which do not apply to a general class investor (ss 820-85(2A), 820-185(2A), 820-300(2A) and 820-395(2A))'])
    : AA.map((k) => [k, 'it belongs to Subdivision 820-AA, which tests only a general class investor (s 820-46)']);
  const hit = [...unused, ...byClass].find(([k]) => fields.has(k));
  if (hit) notUsed(hit[0], hit[1]);
}

/** @param {Map<string, import('./aa-command.mjs').Field>} fields @param {string} key */
const optionalAmount = (fields, key) => (fields.has(key) ? (SIGNED.includes(key) ? signedMoney : money)(field(fields, key)) : null);
/** @param {Map<string, import('./aa-command.mjs').Field>} fields @param {string} key @param {string} why */
const required = (fields, key, why) => optionalAmount(fields, key) ?? missing(`${key} is needed: ${why}.`);

/** @param {Map<string, import('./aa-command.mjs').Field>} fields @param {boolean} outward */
function assetsRatio(fields, outward) {
  const aus = optionalAmount(fields, 'average_australian_assets');
  const all = optionalAmount(fields, 'average_total_assets');
  if (!outward) {
    if (!aus && !all) return null;
    return notUsed('average_australian_assets and average_total_assets', 's 820-37 applies only to an entity that would be an outward investing financial entity (non-ADI) and not an inward investing one (outward_investor_only)');
  }
  if (!aus || !all) return missing('average_australian_assets and average_total_assets are needed for an outward investor (s 820-37(1)(c)).');
  if (cmp(all, ZERO) > 0 && cmp(all, aus) >= 0) return div(aus, all);
  return fact('average_total_assets must be above nil and not less than average_australian_assets.');
}

/** Which provision keeps Subdivision 820-AA from disallowing anything, with s 820-37's ratio.
 * @param {Map<string, import('./aa-command.mjs').Field>} fields @param {boolean} general @param {D} own */
function exemption(fields, general, own) {
  const associates = money(field(fields, 'associate_inclusive_debt_deductions'));
  if (cmp(associates, own) < 0) fact("associate_inclusive_debt_deductions includes the entity's own debt deductions, so cannot be less than their total.");
  const special = flag(field(fields, 'special_purpose_entity').value, 'special_purpose_entity');
  const outward = flag(field(fields, 'outward_investor_only').value, 'outward_investor_only');
  const ratio = assetsRatio(fields, outward);
  let reason = null;
  if (!general) reason = 's 820-46(2): not a general class investor, and no other Subdivision of Division 820 covers the entity';
  else if (special) reason = 's 820-39(1): a special purpose entity meeting s 820-39(3) throughout the year';
  else if (cmp(associates, lit('2000000')) <= 0) reason = 's 820-35: debt deductions of the entity and its associate entities of $2 million or less';
  else if (ratio && cmp(ratio, lit('0.9')) >= 0) reason = "s 820-37(1): average Australian assets at least 90% of average total assets, associates' included";
  return { reason, ratio };
}

/** @param {Map<string, import('./aa-command.mjs').Field>} fields */
function taxEbitdaInputs(fields) {
  const taxable = required(fields, 'taxable_income', 'tax EBITDA starts from it (s 820-52(1)(a))');
  /** @type {Array<[string, D]>} */
  const lines = [];
  for (const name of [...SUBTRACTED, ...ADDED]) {
    const v = name === 'division_40_43_deductions'
      ? required(fields, name, 'tax EBITDA adds it (s 820-52(1)(c)(ii)); state 0.00 if none')
      : optionalAmount(fields, name);
    if (v) lines.push([name, v]);
  }
  return { taxable, lines };
}

/** @param {{taxable: D, lines: Array<[string, D]>}} inputs @param {D} ndd */
function taxEbitda({ taxable, lines }, ndd) {
  let value = taxable;
  for (const [name, v] of lines) if (SUBTRACTED.includes(name)) value = sub(value, v);
  value = add(value, ndd);
  for (const [name, v] of lines) if (ADDED.includes(name)) value = add(value, v);
  return max0(value);
}

/** @param {unknown} given */
function negativeMembers(given) {
  const bad = () => fact(`gr_group_negative_member_ebitda must be a list of at most ${MOST_DEDUCTIONS} decimal strings below nil: each GR group member's entity EBITDA that is less than zero (s 820-55(3)).`);
  if (given === undefined) return [];
  if (!Array.isArray(given) || given.length > MOST_DEDUCTIONS) return bad();
  return given.map((v) => {
    const x = signedText(v);
    return x && cmp(x, ZERO) < 0 ? x : bad();
  });
}

/** @param {Map<string, import('./aa-command.mjs').Field>} fields */
function grGroup(fields) {
  const why = "the group ratio test needs the GR group's figures (ss 820-53 to 820-55)";
  const [expense, profit, adjusted, da] = GR_GROUP.slice(0, 4).map((key) => required(fields, key, why));
  const negatives = negativeMembers(field(fields, GR_GROUP[4]).value);
  if (cmp(expense, ZERO) < 0) {
    refuse('thin_capitalisation.group_ratio_negative', 'A GR group net third party interest expense below nil gives a negative group ratio and earnings limit; whether s 820-50(1)(b) then disallows more than the net debt deductions is not settled by the sources read, so the worksheet does not decide it.');
  }
  const ebitda = negatives.reduce((left, v) => sub(left, v), add(add(profit, adjusted), da));
  if (cmp(ebitda, ZERO) <= 0) {
    refuse('thin_capitalisation.gr_group_ebitda_not_positive', 'The GR group EBITDA is nil or less, so the group ratio test cannot be chosen (s 820-46(3)(b)).');
  }
  return { expense, ebitda };
}

/** The first calendar year of an income year written as 2024-25, or null. @param {unknown} year */
function startOf(year) {
  const m = typeof year === 'string' ? /^(\d{4})-(\d{2})$/.exec(year) : null;
  return m && (Number(m[1]) + 1) % 100 === Number(m[2]) ? Number(m[1]) : null;
}

/** @typedef {{year: string, start: number, amount: D, available: boolean}} Carried */
/** Earlier fixed ratio test disallowed amounts, earliest first (s 820-56(3)(a)). @param {unknown} given @param {string} year */
function carried(given, year) {
  const wrong = (/** @type {string} */ why) => refuse('thin_capitalisation.carry_forward_invalid', why);
  const now = /** @type {number} */ (startOf(year));
  if (given === undefined) return [];
  if (!Array.isArray(given) || given.length > 15) return wrong('frt_disallowed_amounts must be a list of at most 15 objects.');
  /** @type {Carried[]} */
  const out = [];
  given.forEach((v, i) => {
    const o = v !== null && typeof v === 'object' && !Array.isArray(v) ? new Map(Object.entries(v)) : null;
    const known = o !== null && [...o.keys()].every((k) => ['year', 'amount', 'available'].includes(k));
    const y = o?.get('year');
    const start = startOf(y);
    const amount = textAmount(o?.get('amount'));
    const available = o?.get('available');
    if (!known || start === null || !amount || typeof available !== 'boolean') {
      wrong(`entry ${i + 1}: needs year (as 2024-25), amount in AUD from 0 and available true or false, and nothing else.`);
    }
    const c = { year: /** @type {string} */ (y), start: /** @type {number} */ (start), amount: /** @type {D} */ (amount), available: /** @type {boolean} */ (available) };
    if (c.start < 2023 || c.start >= now || now - c.start > 15) {
      wrong(`entry ${i + 1}: ${c.year} is not one of the 15 income years before ${year} from 2023-24, the first year of the fixed ratio test (s 820-56(2)(b)).`);
    }
    if (out.some((x) => x.start === c.start)) wrong(`entry ${i + 1}: ${c.year} is given twice.`);
    out.push(c);
  });
  return out.sort((a, b) => a.start - b.start);
}

/** The special deduction and each amount's application (s 820-56). @param {D} limit @param {D} ndd @param {Carried[]} list */
function applyCarried(limit, ndd, list) {
  const room = max0(sub(limit, ndd));
  const sum = total(list.filter((c) => c.available).map((c) => c.amount));
  const special = cmp(room, sum) < 0 ? room : sum;
  let left = special;
  const rows = list.map((c) => {
    const applied = !c.available ? ZERO : cmp(left, c.amount) < 0 ? left : c.amount;
    left = sub(left, applied);
    return { year: c.year, amount: shown(c.amount), available: c.available, applied: shown(applied), remaining: shown(sub(c.amount, applied)) };
  });
  return { special, rows };
}

/** Each deduction's share of the disallowed amount (s 820-50(2)), in cents rounded cumulatively.
 * @param {Deduction[]} items @param {D} disallowed @param {D} dd */
function shares(items, disallowed, dd) {
  const whole = cents(disallowed);
  let running = ZERO;
  let before = lit('0.00');
  return items.map((x) => {
    let share = lit('0.00');
    if (dd.c !== 0n) {
      running = add(running, x.amount);
      const now = cents(div(mul(whole, running), dd));
      share = sub(now, before);
      before = now;
    }
    const amount = cents(x.amount);
    return { label: x.label, amount: decText(amount), ...(x.thirdParty === undefined ? {} : { third_party: x.thirdParty }),
      disallowed: decText(share), allowed: decText(sub(amount, share)) };
  });
}

/** The test and the entity class, each refused unless the other allows it. @param {Map<string, import('./aa-command.mjs').Field>} fields */
function testAndClass(fields) {
  const t = field(fields, 'test').value;
  if (typeof t !== 'string' || !TESTS.includes(t)) fact(`test must be ${TESTS.slice(0, -1).join(', ')} or ${TESTS.at(-1)}.`);
  const c = field(fields, 'entity_class').value;
  if (typeof c !== 'string' || !CLASSES.includes(c)) fact(`entity_class must be ${CLASSES.slice(0, -1).join(', ')} or ${CLASSES.at(-1)}.`);
  const general = c === 'general_class_investor' || c === 'not_covered';
  const financial = c.includes('financial');
  if (general && !['fixed_ratio', 'group_ratio', 'third_party_debt'].includes(t)) fact('test must be fixed_ratio, group_ratio or third_party_debt.');
  if (financial && !['maximum_allowable_debt', 'third_party_debt'].includes(t)) {
    fact('A financial entity (non-ADI) is tested by its maximum allowable debt (s 820-90 or 820-190) or, by a choice under s 820-85(2C) or 820-185(2C), the third party debt test: test must be maximum_allowable_debt or third_party_debt.');
  }
  if (!general && !financial && t !== 'minimum_capital_amount') {
    fact('An ADI is tested by its minimum capital amount (s 820-305 or 820-400): test must be minimum_capital_amount.');
  }
  return { t, c, general };
}

/**
 * The fixed ratio or group ratio test (ss 820-51(1) and (2)): pushes its steps and returns the rates, the disallowed
 * amount and, for the fixed ratio test, the earlier disallowed amounts applied under s 820-56.
 * @param {Map<string, import('./aa-command.mjs').Field>} fields @param {string} t @param {string} year @param {D} dd
 * @param {Array<[string, D]>} steps
 */
function ratioTest(fields, t, year, dd, steps) {
  const interest = required(fields, 'interest_and_equivalent_income', 'net debt deductions subtract it (s 820-50(3)(b)); state 0.00 if none');
  const inputs = taxEbitdaInputs(fields);
  const group = t === 'group_ratio' ? grGroup(fields) : null;
  const list = group ? [] : carried(field(fields, 'frt_disallowed_amounts').value, year);
  const ndd = sub(dd, interest);
  const ebitda = taxEbitda(inputs, ndd);
  steps.push(['net_debt_deductions', ndd], ['tax_ebitda', ebitda]);
  let limit;
  /** @type {Record<string, string>} */
  let rates;
  if (group) {
    const groupRatio = div(group.expense, group.ebitda);
    // Divide last (engine f6c04c5): the product of 2 two-place amounts is exact, so a half cent stays one.
    limit = div(mul(group.expense, ebitda), group.ebitda);
    steps.push(['gr_group_ebitda', group.ebitda], ['group_ratio_earnings_limit', limit]);
    rates = { group_ratio: decText(groupRatio) };
  } else {
    limit = mul(lit('0.3'), ebitda);
    steps.push(['fixed_ratio_earnings_limit', limit]);
    rates = { fixed_ratio: '0.3' };
  }
  const disallowed = max0(sub(ndd, limit));
  if (group) return { rates, disallowed, carriedRows: undefined };
  const applied = applyCarried(limit, ndd, list);
  steps.push(['total_disallowed_amount', disallowed], ['allowed_debt_deductions', sub(dd, cents(disallowed))], ['special_deduction', applied.special]);
  return { rates, disallowed, carriedRows: applied.rows };
}

export {
  ZERO, lit, add, sub, mul, div, cents, cmp, max0, shown, total, fact, notUsed, missing, OLDER, PARAMS, OPTIONAL,
  deductions, checkUnused, required, optionalAmount, exemption, shares, testAndClass, DEDUCTION_ROWS,
};

/**
 * The thin capitalisation command for one entity and one income year, as the command returns it: the amounts by step,
 * the rates, the test, the exemption and each debt deduction's share.
 * @param {Record<string, unknown>} call
 */
export function thinCapitalisation(call) {
  const fields = readFields(call, 'thin-capitalisation', PARAMS, OPTIONAL);
  const year = scope(fields, THIN_CAPITALISATION_YEARS);
  const { t, c, general } = testAndClass(fields);
  if (flag(field(fields, 'plantation_forestry_entity').value, 'plantation_forestry_entity')) {
    refuse('thin_capitalisation.plantation_forestry', 'An Australian plantation forestry entity stays under Division 820 as it stood before the 2024 amendments (Treasury Laws Amendment (Making Multinationals Pay Their Fair Share—Integrity and Transparency) Act 2024 Schedule 2 item 146), which this worksheet does not apply.');
  }
  const items = deductions(field(fields, 'debt_deductions').value, t);
  checkUnused(fields, t, general);
  const dd = total(items.map((x) => x.amount));
  if (c.startsWith('inward') && flag(field(fields, 'outward_investor_only').value, 'outward_investor_only')) {
    fact('outward_investor_only cannot be true for an inward investing entity (s 820-37(1)(b)).');
  }
  const { reason, ratio } = exemption(fields, c !== 'not_covered', dd);
  if (!reason && !general) {
    refuse('thin_capitalisation.older_rules_not_on_page', 'A financial entity or ADI that no exemption covers is tested under Subdivisions 820-B to 820-E, which this page does not work.');
  }
  if (reason && fields.has('frt_disallowed_amounts')) {
    refuse('thin_capitalisation.carry_forward_unsettled', 'Whether s 820-56 allows a deduction for earlier fixed ratio test disallowed amounts in a year Subdivision 820-AA disallows nothing is not settled by the sources read, so the worksheet does not decide it.');
  }
  /** @type {Array<[string, D]>} */
  const steps = [['debt_deductions', dd]];
  /** @type {Record<string, string>} */
  let rates = {};
  let carriedRows;
  let disallowed = ZERO;
  if (reason) {
    rates = { de_minimis_threshold: '2000000', assets_threshold: '0.9' };
  } else if (t === 'third_party_debt') {
    const limit = total(items.filter((x) => x.thirdParty === true).map((x) => x.amount));
    disallowed = max0(sub(dd, limit));
    steps.push(['third_party_earnings_limit', limit]);
  } else {
    ({ rates, disallowed, carriedRows } = ratioTest(fields, t, year, dd, steps));
  }
  if (!steps.some(([id]) => id === 'total_disallowed_amount')) {
    steps.push(['total_disallowed_amount', disallowed], ['allowed_debt_deductions', sub(dd, cents(disallowed))]);
  }
  return { year, amounts: Object.fromEntries(steps.map(([id, v]) => [id, shown(v)])), rates, test: t, exemption: reason,
    ...(ratio ? { australian_assets_ratio: decText(ratio) } : {}), debt_deductions: shares(items, disallowed, dd),
    ...(carriedRows ? { frt_disallowed_amounts: carriedRows } : {}) };
}

/** The amounts a boundary case on the page states. @param {Record<string, unknown>} call */
export function thinCapitalisationAmounts(call) {
  const { amounts, exemption } = thinCapitalisation(call);
  return { ...amounts, exempt: exemption !== null };
}

const DEDUCTION_ROWS = [1, 2, 3];
const CARRY_ROWS = [1, 2, 3];
const TEST_NAMES = new Map([['fixed_ratio', 'fixed ratio test'], ['group_ratio', 'group ratio test'], ['third_party_debt', 'third party debt test']]);
/** The page's optional lines of tax EBITDA and the group ratio test's figures, with their form names. */
const EBITDA_FORM = [['franking_credits', 'franking'], ['associate_dividends', 'associate-dividends'], ['rd_notional_deductions', 'rd'],
  ['forestry_deductions', 'forestry'], ['section_70_120_deductions', 's70-120']];
const GROUP_FORM = [['gr_group_net_third_party_interest_expense', 'gr-expense'], ['gr_group_net_profit', 'gr-profit'],
  ['gr_group_adjusted_net_third_party_interest_expense', 'gr-adjusted'], ['gr_group_depreciation_and_amortisation', 'gr-da']];
const INPUT_WORDS = [['interest_and_equivalent_income', 'interest income'], ['taxable_income', 'taxable income'],
  ['division_40_43_deductions', 'Division 40 and 43 deductions'], ['franking_credits', 'franking credits'],
  ['associate_dividends', 'associate dividends'], ['rd_notional_deductions', 'R&D notional deductions'],
  ['forestry_deductions', 'forestry deductions'], ['section_70_120_deductions', 'section 70-120 deductions'],
  ['excess_tax_ebitda_amount', 'excess tax EBITDA amount'], ['gr_group_net_third_party_interest_expense', 'GR group net third party interest expense'],
  ['gr_group_net_profit', 'GR group net profit'], ['gr_group_adjusted_net_third_party_interest_expense', 'adjusted net third party interest expense'],
  ['gr_group_depreciation_and_amortisation', 'GR group depreciation and amortisation']];
const RESULT_WORDS = [['net_debt_deductions', 'Net debt deductions'], ['tax_ebitda', 'Tax EBITDA'],
  ['fixed_ratio_earnings_limit', 'Fixed ratio earnings limit'], ['gr_group_ebitda', 'GR group EBITDA'],
  ['group_ratio_earnings_limit', 'Group ratio earnings limit'], ['third_party_earnings_limit', 'Third party earnings limit'],
  ['special_deduction', 'Special deduction for earlier disallowed amounts']];

/** The command's call from the page's form: the chosen test's own inputs, a row or optional line left blank left out.
 * @param {(name: string) => string} value */
export function thinCapitalisationFormInput(value) {
  const t = value('test');
  const outward = value('outward') === 'yes';
  /** @type {Record<string, unknown>} */
  const call = { test: t, entity_class: value('class'), plantation_forestry_entity: false, special_purpose_entity: value('special') === 'yes',
    outward_investor_only: outward, associate_inclusive_debt_deductions: value('associates'),
    debt_deductions: DEDUCTION_ROWS.filter((n) => value(`amount-${n}`) !== '').map((n) => ({ label: value(`label-${n}`) || `Debt deduction ${n}`,
      amount: value(`amount-${n}`), ...(t === 'third_party_debt' ? { third_party: value(`third-${n}`) === 'yes' } : {}) })),
    year: value('year'), scope_confirmed: true };
  if (outward) Object.assign(call, { average_australian_assets: value('australian-assets'), average_total_assets: value('total-assets') });
  if (t === 'third_party_debt') return call;
  Object.assign(call, { interest_and_equivalent_income: value('interest'), taxable_income: value('taxable'),
    division_40_43_deductions: value('division-40-43') });
  for (const [key, name] of EBITDA_FORM) if (value(name) !== '') call[key] = value(name); // eslint-disable-line security/detect-object-injection -- key is a fixed name from EBITDA_FORM
  if (t === 'group_ratio') {
    for (const [key, name] of GROUP_FORM) call[key] = value(name); // eslint-disable-line security/detect-object-injection -- key is a fixed name from GROUP_FORM
    if (value('gr-negative') !== '') call.gr_group_negative_member_ebitda = [value('gr-negative')];
    return call;
  }
  if (value('excess') !== '') call.excess_tax_ebitda_amount = value('excess');
  const carriedRows = CARRY_ROWS.filter((n) => value(`frt-amount-${n}`) !== '')
    .map((n) => ({ year: value(`frt-year-${n}`), amount: value(`frt-amount-${n}`), available: value(`frt-available-${n}`) === 'yes' }));
  if (carriedRows.length) call.frt_disallowed_amounts = carriedRows;
  return call;
}

/** How the page writes a call. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function thinCapitalisationInputsText(x, aud) {
  const money = (/** @type {string} */ key) => aud(Number(x[key])); // eslint-disable-line security/detect-object-injection -- key is a fixed input name
  const items = x.debt_deductions.map((/** @type {Record<string, any>} */ d) => `${d.label} ${aud(Number(d.amount))}`
    + `${d.third_party === undefined ? '' : d.third_party ? ' (third party debt)' : ' (not third party debt)'}`);
  const parts = [x.year, TEST_NAMES.get(x.test),
    x.entity_class === 'not_covered' ? 'not a general class investor and not covered by another Subdivision' : 'a general class investor',
    x.special_purpose_entity ? 'a special purpose entity' : 'not a special purpose entity',
    x.outward_investor_only ? `outward investor only, average Australian assets ${money('average_australian_assets')} of ${money('average_total_assets')}`
      : 'not an outward investor only',
    `debt deductions ${items.join(', ')}`, `debt deductions with associates ${money('associate_inclusive_debt_deductions')}`];
  for (const [key, words] of INPUT_WORDS) if (x[key] !== undefined) parts.push(`${words} ${money(key)}`); // eslint-disable-line security/detect-object-injection -- key is a fixed input name
  for (const v of x.gr_group_negative_member_ebitda ?? []) parts.push(`negative member EBITDA ${aud(Number(v))}`);
  for (const c of x.frt_disallowed_amounts ?? []) parts.push(`${c.year} disallowed ${aud(Number(c.amount))}${c.available ? '' : ' (not available)'}`);
  return parts.join('; ');
}

/** The associates' debt deductions, the assets, the outward investor's answer and a worldwide average refused in the page's words; any
 * other refusal as it stands. @param {unknown} error @returns {never} */
export function associatesRefusal(error) {
  const { message } = /** @type {Error} */ (error);
  const [, part] = /^average_worldwide_(debt|equity) is needed/.exec(message) ?? [];
  if (part) throw Object.assign(new Error(`Enter the average worldwide ${part}: the worldwide gearing debt amount uses both the debt and the equity.`), { field: `ww-${part}` });
  if (message.startsWith('average_total_assets must')) throw fieldError('Enter average total assets above nil and no less than the average Australian assets.', 'total-assets');
  const [, sections] = /^outward_investor_only cannot be true for .* \((ss? .*)\)\.$/.exec(message) ?? [];
  if (sections) throw fieldError(`An inward investing entity or an inward investment vehicle (financial) is not an outward investor only: choose No (${sections}).`, 'outward');
  if (!message.startsWith('associate_inclusive_debt_deductions includes')) throw error;
  throw Object.assign(new Error('The debt deductions of the entity and its associate entities include the entity’s own, so they cannot be less than the total of its debt deductions.'), { field: 'associates' });
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function thinCapitalisationResult(value, aud) {
  const input = thinCapitalisationFormInput(value);
  let r;
  try {
    r = thinCapitalisation(input);
  } catch (error) {
    const [, at, why] = /^entry (\d): (.* is not one of the 15 income years before .*)$/.exec(/** @type {Error} */ (error).message) ?? [];
    if (!at) return associatesRefusal(error);
    // The command counts only the rows with an amount.
    const n = CARRY_ROWS.filter((row) => value(`frt-amount-${row}`) !== '')[Number(at) - 1];
    throw Object.assign(new Error(`Earlier disallowed amount ${n}: ${why}`), { field: `frt-year-${n}` });
  }
  const money = (/** @type {string} */ text) => aud(Number(text));
  const a = new Map(Object.entries(r.amounts));
  /** @type {Array<[string, string]>} */
  const rows = [['Debt deductions disallowed', money(r.amounts.total_disallowed_amount)],
    ['Debt deductions allowed', money(r.amounts.allowed_debt_deductions)], ['Debt deductions', money(r.amounts.debt_deductions)]];
  for (const [key, words] of RESULT_WORDS) if (a.has(key)) rows.push([words, money(/** @type {string} */ (a.get(key)))]);
  if (r.rates.group_ratio) rows.push(['Group ratio', `${(Number(r.rates.group_ratio) * 100).toFixed(4)}%`]);
  rows.push(['Exemption', r.exemption ?? 'None']);
  return { inputs: thinCapitalisationInputsText(input, aud), principal: 0, rows,
    tables: { deductions: r.debt_deductions.map((d) => [d.label, money(d.amount), money(d.disallowed), money(d.allowed)]),
      ...(r.frt_disallowed_amounts?.length
        ? { carried: r.frt_disallowed_amounts.map((c) => [c.year, money(c.amount), money(c.applied), money(c.remaining)]) } : {}) } };
}
