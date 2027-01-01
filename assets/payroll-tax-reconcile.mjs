// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { CENTS_CLAUSES, PAYROLL_TAX_2026_27 } from './payroll-tax.mjs';
import { saPhased } from './payroll-tax-group.mjs';
import { field, flag, money, readFields, refuse, scope } from './aa-command.mjs';
import { fiveCentsDown } from './money.mjs';

export const PAYROLL_RECONCILE_YEAR = '2026-27';
export const PAYROLL_RECONCILE_YEARS = [PAYROLL_RECONCILE_YEAR];
export const PAYROLL_RECONCILE_PLACES = ['nsw', 'vic', 'qld', 'wa', 'sa', 'tas', 'act', 'nt'];
export const PAYROLL_RECONCILE_REDUCED = ['nsw', 'vic', 'sa', 'tas', 'act', 'nt'];

/** @type {ReadonlyArray<readonly [string, 'dec' | 'raw']>} */
const PARAMS = [
  ['jurisdiction', 'raw'],
  ['taxable_wages', 'dec'],
  ['australian_wages', 'dec'],
  ['group_member', 'raw'],
  ['employed_all_year', 'raw'],
  ['year', 'raw'],
  ['scope_confirmed', 'raw'],
];
/** @type {ReadonlyArray<readonly [string, 'dec' | 'raw']>} */
const OPTIONAL = [
  ['regional_employer', 'raw'],
  ['periodic_tax', 'dec'],
  ['periodic_levy', 'dec'],
  ['other_refunds', 'dec'],
];

/** @typedef {[bigint, bigint]} Q */
/** The taxable and Australian wages as the formulas take them, the taxable wages the rate applies to and
 * the Australian wages as paid.
 * @typedef {{tax: Q, aus: Q, taxed: Q, paid: Q, negZero: boolean}} Wages */
/** @typedef {{amounts: Record<string, string>, rates: Record<string, string>, taxCents: bigint, levyCents?: bigint, totalCents: bigint}} Worked */

const ZERO = /** @type {Q} */ ([0n, 1n]);
/** @param {bigint} a @param {bigint} b */
const gcd = (a, b) => {
  let [x, y] = [a < 0n ? -a : a, b];
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
};
/** @param {bigint} p @param {bigint} q @returns {Q} */
const qNorm = (p, q) => { const d = gcd(p, q); return [p / d, q / d]; };
/** @param {number | bigint} n @returns {Q} */
const qInt = (n) => [BigInt(n), 1n];
/** @param {Q} a @param {Q} b */
const qAdd = ([a, b], [c, d]) => qNorm(a * d + c * b, b * d);
/** @param {Q} a @param {Q} b */
const qSub = ([a, b], [c, d]) => qNorm(a * d - c * b, b * d);
/** @param {Q} a @param {Q} b */
const qMul = ([a, b], [c, d]) => qNorm(a * c, b * d);
/** @param {Q} a @param {Q} b */
const qDiv = ([a, b], [c, d]) => qNorm(a * d, b * c);
/** @param {Q} a @param {Q} b */
const qCmp = ([a, b], [c, d]) => (a * d < c * b ? -1 : a * d > c * b ? 1 : 0);
/** @param {Q} a @param {Q} b */
const qMin = (a, b) => (qCmp(a, b) <= 0 ? a : b);
/** @param {Q} a @param {Q} b */
const qMax = (a, b) => (qCmp(a, b) >= 0 ? a : b);
/** @param {bigint} c */
const qCents = (c) => qNorm(c, 100n);
/** An amount of at least nil with its cents dropped. @param {Q} v @returns {Q} */
const qWhole = ([p, q]) => [p / q, 1n];
/** @param {string} s */
const qDec = (s) => {
  const [w, f = ''] = s.split('.');
  return qNorm(BigInt(w + f), 10n ** BigInt(f.length));
};
/** @param {string} s */
const qPct = (s) => qDiv(qDec(s), qInt(100));
/** @param {string} s */
const trimZeros = (s) => {
  let out = s;
  while (out.endsWith('0')) out = out.slice(0, -1);
  return out;
};
/** @param {string} s */
const pctText = (s) => {
  const [p, q] = qPct(s);
  const scale = 10n ** 15n;
  return `0.${trimZeros(String((p * scale) / q).padStart(15, '0'))}`;
};

/** @param {Q} v */
const roundCents = ([p, q]) => (2n * p * 100n + q) / (2n * q);
/** @param {bigint} c */
const centsText = (c, negZero = false) => {
  const neg = negZero && c === 0n ? '-' : '';
  return `${neg}${c / 100n}.${String(c % 100n).padStart(2, '0')}`;
};
/** @param {Q} v */
const qMoney = (v, negZero = false) => centsText(roundCents(v), negZero);

/** @param {boolean} needed @param {Map<string, import('./aa-command.mjs').Field>} fields @param {string} name @param {string} why */
function whenField(needed, fields, name, why) {
  if (needed && !fields.has(name)) refuse('input.missing_field', `${name} is required ${why}.`);
  if (!needed && fields.has(name)) refuse('input.field_unknown', `${name} is an input only ${why}`);
  return needed ? field(fields, name) : null;
}

/** @param {Map<string, import('./aa-command.mjs').Field>} fields @param {string} place */
function readPeriodic(fields, place) {
  if (!fields.has('periodic_tax')) {
    whenField(false, fields, 'periodic_levy', 'beside periodic_tax');
    whenField(false, fields, 'other_refunds', 'beside periodic_tax');
    return null;
  }
  const levy = whenField(place === 'qld', fields, 'periodic_levy',
    'for Queensland, beside periodic_tax (Payroll Tax Act 1971 (Qld) s 43H)');
  const refunds = whenField(PAYROLL_RECONCILE_REDUCED.includes(place), fields, 'other_refunds',
    'beside periodic_tax for nsw, vic, sa, tas, act and nt, whose s 83 reduces the annual refund by any other refund of payroll tax made for the year (nil if none)');
  return {
    tax: money(field(fields, 'periodic_tax').dec),
    levy: levy ? money(levy.dec) : 0n,
    otherRefunds: refunds ? money(refunds.dec) : 0n,
  };
}

/** The wages as the Act's formulas take them: in Victoria, Queensland and South Australia the taxable and the
 * interstate wages without their cents. Queensland's s 29(1) applies the rate to the wages less the deduction
 * outside a formula, so there `taxed` keeps its cents.
 * @param {string} place @param {Q} tax @param {Q} paid @param {boolean} negZero @returns {Wages} */
function formulaWages(place, tax, paid, negZero) {
  if (!CENTS_CLAUSES.has(place)) return { tax, aus: paid, taxed: tax, paid, negZero };
  const whole = qWhole(tax);
  return { tax: whole, aus: qAdd(whole, qWhole(qSub(paid, tax))), taxed: place === 'qld' ? tax : whole, paid, negZero };
}

/** @param {Wages} w @param {Q} baseQ */
function baseDeduction(w, baseQ) {
  const ded = qDiv(qMul(qMin(baseQ, w.aus), w.tax), w.aus);
  return { ded, taxableAmount: qSub(w.tax, ded) };
}

/** Victoria's and Queensland's deduction, an amount a formula gives, so its cents are dropped.
 * @param {Wages} w @param {Q} baseQ */
function wholeDeduction(w, baseQ) {
  const ded = qMin(w.taxed, qWhole(qDiv(qMul(baseQ, w.tax), w.aus)));
  return { ded, taxableAmount: qSub(w.taxed, ded) };
}

/** @param {Wages} w @param {Q} baseQ @param {Q} rateQ @param {(tax: Q) => bigint} [round] the tax in cents */
function oneRate(w, baseQ, rateQ, round = roundCents) {
  const { ded, taxableAmount } = baseDeduction(w, baseQ);
  const tax = qMul(taxableAmount, rateQ);
  const taxCents = round(tax);
  return {
    amounts: {
      australian_deduction: qMoney(baseQ),
      deduction: qMoney(ded, w.negZero),
      taxable_amount: qMoney(taxableAmount),
      payroll_tax: centsText(taxCents),
      total: centsText(taxCents),
    },
    taxCents,
    totalCents: taxCents,
  };
}

/** A surcharge or levy, an amount a formula gives, so its cents are dropped.
 * @param {Wages} w @param {Q} aus the Australian wages in its formula @param {Q[]} thresholds @param {Q} rateQ */
function levyPart(w, aus, thresholds, rateQ) {
  const size = thresholds.reduce((acc, t) => qAdd(acc, qMax(ZERO, qSub(aus, t))), ZERO);
  return qWhole(qDiv(qMul(qMul(w.tax, size), rateQ), aus));
}

/** @param {Wages} w */
function workNsw(w) {
  const cfg = PAYROLL_TAX_2026_27['AU-NSW'];
  const worked = oneRate(w, qDec(cfg.threshold), qPct(cfg.rates[0][1]));
  return { ...worked, rates: { threshold: cfg.threshold, rate: pctText(cfg.rates[0][1]) } };
}

/** @param {Wages} w @param {boolean} regional */
function workVic(w, regional) {
  const cfg = PAYROLL_TAX_2026_27[regional ? 'AU-VIC-REGIONAL' : 'AU-VIC'];
  const [thr, from, phase, rateQ] = [qDec(cfg.threshold), qDec(cfg.phaseOutFrom), qPct(cfg.phaseOutRate), qPct(cfg.rates[0][1])];
  const [first, second, surchargeRate] = [qDec(cfg.surchargeThreshold), qDec(cfg.secondSurchargeThreshold), qPct(cfg.surchargeRate)];
  const baseQ = qMin(thr, qMax(ZERO, qSub(thr, qMul(qMax(ZERO, qSub(w.aus, from)), phase))));
  const { ded, taxableAmount } = wholeDeduction(w, baseQ);
  const taxCents = roundCents(qMul(taxableAmount, rateQ));
  const scCents = roundCents(levyPart(w, w.aus, [first, second], surchargeRate));
  const totalCents = taxCents + scCents + scCents;
  return {
    amounts: {
      australian_deduction: qMoney(baseQ),
      deduction: qMoney(ded, w.negZero),
      taxable_amount: qMoney(taxableAmount),
      payroll_tax: centsText(taxCents),
      mental_health_and_wellbeing_surcharge: centsText(scCents),
      covid_19_debt_temporary_surcharge: centsText(scCents),
      total: centsText(totalCents),
    },
    rates: {
      threshold: cfg.threshold, phase_out_from: cfg.phaseOutFrom, phase_out_rate: pctText(cfg.phaseOutRate),
      rate: pctText(cfg.rates[0][1]), surcharge_threshold: cfg.surchargeThreshold,
      second_surcharge_threshold: cfg.secondSurchargeThreshold, surcharge_rate: pctText(cfg.surchargeRate),
    },
    taxCents,
    totalCents,
  };
}

/** @param {Wages} w */
function workQld(w) {
  const cfg = PAYROLL_TAX_2026_27['AU-QLD'];
  const [k, taper] = [qDec(cfg.threshold), qDec(cfg.taperPer)];
  const baseQ = qMax(ZERO, qSub(k, qDiv(qMax(ZERO, qSub(w.aus, k)), taper)));
  // The rate turns on the wages as paid (s 10(2)); the levy takes the Australian wages as 1 total (s 43I).
  const rateRaw = qCmp(w.paid, qDec(cfg.rates[1][0])) > 0 ? cfg.rates[1][1] : cfg.rates[0][1];
  const total = qWhole(w.paid);
  const { ded, taxableAmount } = wholeDeduction(w, baseQ);
  const taxCents = roundCents(qMul(taxableAmount, qPct(rateRaw)));
  const pLevyCents = roundCents(levyPart(w, total, [qDec(cfg.levyThreshold)], qPct(cfg.levyRate)));
  const aLevyCents = roundCents(levyPart(w, total, [qDec(cfg.additionalLevyThreshold)], qPct(cfg.additionalLevyRate)));
  const totalCents = taxCents + pLevyCents + aLevyCents;
  return {
    amounts: {
      australian_deduction: qMoney(baseQ),
      deduction: qMoney(ded, w.negZero),
      taxable_amount: qMoney(taxableAmount),
      payroll_tax: centsText(taxCents),
      mental_health_levy_primary: centsText(pLevyCents),
      mental_health_levy_additional: centsText(aLevyCents),
      total: centsText(totalCents),
    },
    rates: {
      threshold: cfg.threshold, rate: pctText(rateRaw), levy_threshold: cfg.levyThreshold,
      levy_rate: pctText(cfg.levyRate), additional_levy_threshold: cfg.additionalLevyThreshold,
      additional_levy_rate: pctText(cfg.additionalLevyRate),
    },
    taxCents,
    levyCents: pLevyCents + aLevyCents,
    totalCents,
  };
}

/** @param {Wages} w */
function workWa(w) {
  const cfg = PAYROLL_TAX_2026_27['AU-WA'];
  const [thr, upper] = [qDec(cfg.threshold), qDec(cfg.upperThreshold)];
  const baseQ = qMax(ZERO, qSub(thr, qDiv(qMul(qMax(ZERO, qSub(w.aus, thr)), thr), qSub(upper, thr))));
  const worked = oneRate(w, baseQ, qPct(cfg.rates[0][1]));
  return { ...worked, rates: { threshold: cfg.threshold, upper_threshold: cfg.upperThreshold, rate: pctText(cfg.rates[0][1]) } };
}

/** @param {Wages} w */
function workSa(w) {
  const cfg = PAYROLL_TAX_2026_27['AU-SA'];
  const [thr, maxDed, fullAbove, fullQ] = [qDec(cfg.threshold), qDec(cfg.deduction), qDec(cfg.fullRateAbove), qPct(cfg.rates[0][1])];
  const { ded, taxableAmount } = baseDeduction(w, maxDed);
  let rateQ = ZERO;
  let rateStr = '0';
  if (qCmp(w.aus, fullAbove) > 0) {
    rateQ = fullQ;
    rateStr = pctText(cfg.rates[0][1]);
  } else if (qCmp(w.aus, thr) > 0) {
    rateQ = qMul(qDiv(qSub(w.aus, thr), qSub(fullAbove, thr)), fullQ);
    rateStr = saPhased(qSub(w.aus, thr), 0);
  }
  const taxCents = roundCents(qMul(taxableAmount, rateQ));
  return {
    amounts: {
      australian_deduction: qMoney(maxDed),
      deduction: qMoney(ded, w.negZero),
      taxable_amount: qMoney(taxableAmount),
      payroll_tax: centsText(taxCents),
      total: centsText(taxCents),
    },
    rates: { threshold: cfg.threshold, maximum_deduction: cfg.deduction, full_rate: pctText(cfg.rates[0][1]), rate: rateStr },
    taxCents,
    totalCents: taxCents,
  };
}

/** @param {Wages} w */
function workTas(w) {
  const cfg = PAYROLL_TAX_2026_27['AU-TAS'];
  const [thr, top, lowQ, highQ] = [qDec(cfg.threshold), qDec(cfg.rates[1][0]), qPct(cfg.rates[0][1]), qPct(cfg.rates[1][1])];
  const { ded, taxableAmount } = baseDeduction(w, thr);
  const middle = qSub(qMin(w.aus, top), qMin(w.aus, thr));
  const firstCents = roundCents(qDiv(qMul(qMul(w.tax, middle), lowQ), w.aus));
  const secondCents = roundCents(qDiv(qMul(qMul(w.tax, qMax(ZERO, qSub(w.aus, top))), highQ), w.aus));
  const taxCents = firstCents + secondCents;
  return {
    amounts: {
      australian_deduction: qMoney(thr),
      deduction: qMoney(ded, w.negZero),
      taxable_amount: qMoney(taxableAmount),
      tax_at_lower_rate: centsText(firstCents),
      tax_at_higher_rate: centsText(secondCents),
      payroll_tax: centsText(taxCents),
      total: centsText(taxCents),
    },
    rates: {
      threshold: cfg.threshold, top_bracket: cfg.rates[1][0],
      lower_rate: pctText(cfg.rates[0][1]), higher_rate: pctText(cfg.rates[1][1]),
    },
    taxCents,
    totalCents: taxCents,
  };
}

/** @param {Wages} w */
function workAct(w) {
  const cfg = PAYROLL_TAX_2026_27['AU-ACT'];
  let rateRaw = cfg.rates[cfg.rates.length - 1][1];
  for (let i = 1; i < cfg.rates.length; i += 1) {
    if (qCmp(w.aus, qDec(cfg.rates[i][0])) <= 0) { rateRaw = cfg.rates[i - 1][1]; break; }
  }
  const worked = oneRate(w, qDec(cfg.threshold), qPct(rateRaw));
  return { ...worked, rates: { threshold: cfg.threshold, rate: pctText(rateRaw) } };
}

/** @param {Wages} w */
function workNt(w) {
  const cfg = PAYROLL_TAX_2026_27['AU-NT'];
  const [thr, taper] = [qDec(cfg.threshold), qDec(cfg.taperPer)];
  const baseQ = qMax(ZERO, qSub(thr, qDiv(qMax(ZERO, qSub(w.aus, thr)), taper)));
  const rateRaw = qCmp(w.aus, qDec(cfg.rates[1][0])) > 0 ? cfg.rates[1][1] : cfg.rates[0][1];
  const worked = oneRate(w, baseQ, qPct(rateRaw), ([p, q]) => fiveCentsDown(p * 100n, q));
  return { ...worked, rates: { threshold: cfg.threshold, rate: pctText(rateRaw) } };
}

/** @param {string} place @param {Wages} w @param {boolean} regional @returns {Worked} */
function workYear(place, w, regional) {
  const fns = new Map(/** @type {ReadonlyArray<readonly [string, (v: Wages) => Worked]>} */ ([
    ['nsw', (v) => workNsw(v)], ['vic', (v) => workVic(v, regional)], ['qld', (v) => workQld(v)], ['wa', (v) => workWa(v)],
    ['sa', (v) => workSa(v)], ['tas', (v) => workTas(v)], ['act', (v) => workAct(v)], ['nt', (v) => workNt(v)],
  ]));
  const fn = /** @type {(v: Wages) => Worked} */ (fns.get(place));
  if (w.aus[0] !== 0n) return fn(w);
  const model = fn({ tax: ZERO, aus: qInt(1), taxed: ZERO, paid: qInt(1), negZero: false });
  const amounts = Object.fromEntries(Object.keys(model.amounts).map((k) => [k, '0.00']));
  return { amounts, rates: model.rates, taxCents: 0n, levyCents: 0n, totalCents: 0n };
}

/** @param {bigint} annual @param {bigint} paid @param {bigint | null} smallThreshold @param {bigint} otherRefunds */
function settlePair(annual, paid, smallThreshold, otherRefunds) {
  let payable = annual > paid ? annual - paid : 0n;
  if (smallThreshold !== null && payable < smallThreshold) payable = 0n;
  const excess = paid > annual ? paid - annual : 0n;
  const refund = excess > otherRefunds ? excess - otherRefunds : 0n;
  return { payable, refund };
}

/** What is left to pay or get back, after the periodic amounts.
 * @param {string} place @param {ReturnType<typeof workYear>} worked @param {NonNullable<ReturnType<typeof readPeriodic>>} periodic
 * @returns {Record<string, string>} */
function settlement(place, worked, periodic) {
  if (place === 'qld') {
    const taxSettle = settlePair(worked.taxCents, periodic.tax, null, 0n);
    const levySettle = settlePair(/** @type {bigint} */ (worked.levyCents), periodic.levy, null, 0n);
    return {
      periodic_tax: centsText(periodic.tax), adjustment_payable: centsText(taxSettle.payable),
      adjustment_refund: centsText(taxSettle.refund), annual_levy_amount: centsText(/** @type {bigint} */ (worked.levyCents)),
      periodic_levy: centsText(periodic.levy), levy_adjustment_payable: centsText(levySettle.payable),
      levy_adjustment_refund: centsText(levySettle.refund),
    };
  }
  const s = settlePair(worked.totalCents, periodic.tax, place === 'act' ? 2000n : null, periodic.otherRefunds);
  return {
    periodic_tax: centsText(periodic.tax),
    adjustment_payable: centsText(s.payable),
    adjustment_refund: centsText(s.refund),
  };
}

/** @param {Record<string, unknown>} call */
export function payrollTaxReconcile(call) {
  const fields = readFields(call, 'payroll-tax', PARAMS, OPTIONAL);
  const year = scope(fields, PAYROLL_RECONCILE_YEARS);
  const place = field(fields, 'jurisdiction').value;
  if (typeof place !== 'string' || !PAYROLL_RECONCILE_PLACES.includes(place)) {
    refuse('payroll_tax.jurisdiction_invalid', 'jurisdiction must be nsw, vic, qld, wa, sa, tas, act or nt.');
  }
  const regionalArg = whenField(place === 'vic', fields, 'regional_employer', 'for Victoria (Payroll Tax Act 2007 (Vic) s 3A)');
  const regional = regionalArg ? flag(regionalArg.value, 'regional_employer') : false;
  if (flag(field(fields, 'group_member').value, 'group_member')) {
    refuse('payroll_tax.grouped', "A member of a group is not worked: each jurisdiction tests its threshold, rate and any surcharge or levy on the group's Australian wages, and only one member claims the deduction (Revenue NSW: 'Only one group member can claim the payroll tax threshold in NSW'; the Queensland Revenue Office: 'only the designated group employer (DGE) can claim a deduction').");
  }
  if (!flag(field(fields, 'employed_all_year').value, 'employed_all_year')) {
    refuse('payroll_tax.part_year', 'An employer that paid wages for only part of the year is not worked: each jurisdiction reduces its threshold by the days it paid or was liable to pay wages over the days in the year (Revenue NSW: $1,200,000 x (184 / 365) = $604,931.51 for 184 days).');
  }
  const taxField = field(fields, 'taxable_wages');
  const taxCents = money(taxField.dec);
  const ausCents = money(field(fields, 'australian_wages').dec);
  if (ausCents < taxCents) {
    refuse('payroll_tax.wages_conflict', 'australian_wages, the taxable and interstate wages together, cannot be less than taxable_wages.');
  }
  const periodic = readPeriodic(fields, place);
  const negZero = Boolean(taxField.dec?.finite && taxField.dec.negative && taxCents === 0n);
  const [tax, paid] = [qCents(taxCents), qCents(ausCents)];
  const wages = formulaWages(place, tax, paid, negZero);
  const worked = workYear(place, wages, regional);
  /** @type {Record<string, string>} */
  const amounts = {
    ...(qCmp(wages.tax, tax) === 0 ? {} : { whole_taxable_wages: qMoney(wages.tax) }),
    ...(qCmp(wages.aus, paid) === 0 ? {} : { whole_australian_wages: qMoney(wages.aus) }),
    ...worked.amounts,
  };
  if (!periodic) return { period: year, amounts, rates: worked.rates };
  Object.assign(amounts, settlement(place, worked, periodic));
  return { period: year, amounts, rates: worked.rates };
}
