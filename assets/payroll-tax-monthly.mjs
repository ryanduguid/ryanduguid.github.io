// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Monthly and periodic payroll tax return liability for 2026-27 across all 8 Australian states and
// territories, for one non-grouped employer that pays or is liable to pay wages for the whole year:
// the `payroll-tax-monthly` command of ryanduguid/australian-accounting (2.3.5), ported to
// run in the browser with the command's own validation and refusal order. Amounts are exact fractions
// rounded half up to cents, where the command's 40-digit decimals can take an exact half cent under it.

import { field, flag, money, readFields, refuse, scope } from './aa-command.mjs';
import { fieldError, fiveCentsDown } from './money.mjs';
import { CENTS_CLAUSES } from './payroll-tax.mjs';
import { saPhased } from './payroll-tax-group.mjs';
import { cents, cmp, dec, down, exact, int, max, q } from './withholding-decimal.mjs';

/** @typedef {import('./withholding-decimal.mjs').Q} Q */
/** @typedef {import('./aa-command.mjs').Field} Field */

const { add, div, mul, sub } = exact;
export const PAYROLL_MONTHLY_YEARS = ['2026-27'];
export const PAYROLL_MONTHLY_PLACES = ['nsw', 'vic', 'qld', 'wa', 'sa', 'tas', 'act', 'nt'];
export const PAYROLL_MONTHLY_MONTHS = [
  '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
  '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06',
];

const PARAMS = /** @type {const} */ ([
  ['jurisdiction', 'raw'], ['month', 'raw'], ['taxable_wages', 'dec'], ['interstate_wages', 'dec'],
  ['estimated_taxable_wages', 'dec'], ['estimated_interstate_wages', 'dec'],
  ['group_member', 'raw'], ['employed_all_year', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw'],
]);
const OPTIONAL = /** @type {const} */ ([
  ['regional_employer', 'raw'], ['previous_interstate_wage_payer', 'raw'],
  ['stated_deduction', 'dec'], ['stated_primary_threshold', 'dec'], ['stated_additional_threshold', 'dec'],
]);

const MONTH_DAYS = new Map([
  ['2026-07', 31], ['2026-08', 31], ['2026-09', 30], ['2026-10', 31], ['2026-11', 30], ['2026-12', 31],
  ['2027-01', 31], ['2027-02', 28], ['2027-03', 31], ['2027-04', 30], ['2027-05', 31], ['2027-06', 30],
]);
const ACT_BANDS = /** @type {const} */ ([
  ['1666666.66', '0.0675'], ['4166666.66', '0.0685'], ['8333333.33', '0.0735'], ['12500000', '0.0785'],
]);
const NIL = int(0);
const YEAR_DAYS = int(365);

/** @param {Q} a @param {Q} b */
const min = (a, b) => (cmp(a, b) <= 0 ? a : b);
/** @param {Q} x */
const aboveNil = (x) => max(NIL, x);
/** @param {Map<string, Field>} fields @param {string} key @returns {Q} */
const moneyQ = (fields, key) => q(money(field(fields, key).dec), 100n);
/** @param {Field | undefined} entry @returns {Q | null} */
const optMoneyQ = (entry) => (entry === undefined ? null : q(money(entry.dec), 100n));

/** @param {boolean} needed @param {Field | undefined} entry @param {string} key @param {string} why */
function when(needed, entry, key, why) {
  if (needed && entry === undefined) refuse('input.missing_field', `${key} is required ${why}.`);
  if (!needed && entry !== undefined) refuse('input.field_unknown', `${key} is an input only ${why}.`);
  return entry;
}

/** @param {Map<string, Field>} fields @param {string} place @param {string} month */
function checkUnsupported(fields, place, month) {
  if (flag(field(fields, 'group_member').value, 'group_member')) {
    refuse('payroll_tax_monthly.grouped', 'A member of a group is not worked: each Act sets a group\'s monthly deduction on the group\'s wages, and only the designated group employer claims it.');
  }
  if (!flag(field(fields, 'employed_all_year').value, 'employed_all_year')) {
    refuse('payroll_tax_monthly.part_year', 'An employer that paid wages for only part of the year is not worked: Queensland and Western Australia scale the month\'s deduction by the days wages were paid, and South Australia\'s annualised wages count the days in the year wages were paid.');
  }
  if (place === 'qld' && month === '2027-06') {
    refuse('payroll_tax_monthly.last_period', 'June is the last periodic return period of the year in Queensland, for which no periodic liability or periodic levy liability arises (Payroll Tax Act 1971 (Qld) ss 20(2A) and 43F(4)): the annual return works out June\'s payroll tax and levy. Use payroll-tax with periodic_tax and periodic_levy.');
  }
  if (place === 'nsw' && month === '2027-06') {
    refuse('payroll_tax_monthly.last_period', 'June is not worked in New South Wales: Revenue NSW\'s \'Calculate and pay your monthly payroll tax return\' (last updated 26 October 2026, read on 27 November 2026) says the month of June is incorporated into the annual return, which settles the year under Payroll Tax Act 2007 (NSW) s 83. Use payroll-tax with periodic_tax and other_refunds.');
  }
}

/** @param {Map<string, Field>} fields @param {string} place @param {number} days */
function readMonth(fields, place, days) {
  const tw = moneyQ(fields, 'taxable_wages');
  const iw = moneyQ(fields, 'interstate_wages');
  const etw = moneyQ(fields, 'estimated_taxable_wages');
  const eiw = moneyQ(fields, 'estimated_interstate_wages');
  if ((CENTS_CLAUSES.has(place) ? down(etw) : etw).p === 0n) {
    refuse('payroll_tax_monthly.estimate_invalid', 'estimated_taxable_wages must be more than nil, and in Victoria, Queensland and South Australia at least $1, as their formulas disregard cents: each Act shares the deduction, or sets the rate, on the year\'s estimated wages.');
  }
  const local = iw.p === 0n;
  const regEntry = when(place === 'vic' || place === 'qld', fields.get('regional_employer'), 'regional_employer',
    'for Victoria and Queensland (Payroll Tax Act 2007 (Vic) s 3A and Payroll Tax Act 1971 (Qld) ss 10, 14 and 29)');
  const regional = regEntry === undefined ? false : flag(regEntry.value, 'regional_employer');
  const prevEntry = when(place === 'qld' && local, fields.get('previous_interstate_wage_payer'), 'previous_interstate_wage_payer',
    'for Queensland when the month has no interstate wages (Payroll Tax Act 1971 (Qld) s 18)');
  const previous = prevEntry === undefined ? false : flag(prevEntry.value, 'previous_interstate_wage_payer');
  const stated = readStatedDeduction(fields, place, iw, eiw);
  const thresholds = readThresholds(fields, place);
  const etwExp = /** @type {{exponent: number}} */ (field(fields, 'estimated_taxable_wages').dec).exponent;
  const eiwExp = /** @type {{exponent: number}} */ (field(fields, 'estimated_interstate_wages').dec).exponent;
  return { days: int(days), tw, taxed: tw, iw, etw, eiw, paid: add(etw, eiw), local, regional, previous, stated, thresholds,
    saExp: Math.min(0, etwExp, eiwExp) };
}

/** Where the Act drops cents, takes them off the wages its formulas use, and gives a step for each amount that had
 * any. Queensland's rate applies to the wages less the deduction outside a formula (s 20(1)(b)), so there `taxed`
 * keeps its cents, and its formulas take the estimated wages as 1 total (ss 17, 43C and 43D), dropped once.
 * @param {string} place @param {ReturnType<typeof readMonth>} m @returns {{m: ReturnType<typeof readMonth>, dropped: [string, Q][]}} */
function dropCents(place, m) {
  if (!CENTS_CLAUSES.has(place)) return { m, dropped: [] };
  const [tw, etw] = [down(m.tw), down(m.etw)];
  const eiw = place === 'qld' ? sub(down(m.paid), etw) : down(m.eiw);
  /** @type {[string, Q, Q][]} */
  const wages = [['whole_taxable_wages', tw, m.tw], ['whole_estimated_taxable_wages', etw, m.etw],
    ['whole_estimated_interstate_wages', eiw, m.eiw]];
  return { m: { ...m, tw, etw, eiw, taxed: place === 'qld' ? m.tw : tw },
    dropped: wages.filter(([, whole, stated]) => cmp(whole, stated) !== 0).map(([id, whole]) => [id, whole]) };
}

/** @param {Map<string, Field>} fields @param {string} place @param {Q} iw @param {Q} eiw */
function readStatedDeduction(fields, place, iw, eiw) {
  const needed = place === 'nt' || (place === 'wa' && !(iw.p === 0n && eiw.p === 0n));
  const allowed = needed || place === 'qld' || place === 'sa' || ((place === 'vic' || place === 'act') && iw.p !== 0n);
  const entry = fields.get('stated_deduction');
  if (needed || !allowed) {
    when(needed, entry, 'stated_deduction', needed ? 'in the Northern Territory, and in Western Australia with interstate wages'
      : 'in the Northern Territory, Queensland and South Australia, and in Western Australia, Victoria and the ACT with interstate wages');
  }
  return optMoneyQ(entry);
}

/** @param {Map<string, Field>} fields @param {string} place @returns {[Q | null, Q | null]} */
function readThresholds(fields, place) {
  const p = fields.get('stated_primary_threshold');
  const a = fields.get('stated_additional_threshold');
  if (place !== 'qld') {
    when(false, p, 'stated_primary_threshold', 'for Queensland (Payroll Tax Act 1971 (Qld) ss 43C to 43F)');
    when(false, a, 'stated_additional_threshold', 'for Queensland (Payroll Tax Act 1971 (Qld) ss 43C to 43F)');
  }
  return [optMoneyQ(p), optMoneyQ(a)];
}

/** @typedef {{steps: [string, Q][], charges: number, rates: Record<string, string>}} Worked */
/** The charges' total. Only the payroll tax can have a part of a cent, as a surcharge or levy is in whole dollars, so
 * rounding the total gives the sum of the amounts shown. @param {Worked} worked @returns {Worked} */
function totalled(worked) {
  const charged = worked.steps.slice(worked.steps.length - worked.charges);
  const sum = charged.reduce((acc, [, v]) => add(acc, v), NIL);
  return { ...worked, steps: [...worked.steps, ['total', sum]] };
}

/** @param {ReturnType<typeof readMonth>} m @returns {Worked} */
function workNsw(m) {
  if (m.iw.p !== 0n || m.eiw.p !== 0n) {
    refuse('payroll_tax_monthly.interstate_unworked', 'A New South Wales employer that pays interstate wages in the year is not worked: Payroll Tax Act 2007 (NSW) Sch 2 cl 3 annualises only the taxable wages, and says nothing of the interstate wages Sch 1 cll 4 and 5 share the threshold by.');
  }
  const annualised = div(mul(m.tw, YEAR_DAYS), m.days);
  const taxable = aboveNil(sub(annualised, int(1200000)));
  const annualTax = mul(taxable, dec('0.0545'));
  const tax = div(mul(annualTax, m.days), YEAR_DAYS);
  return {
    steps: [['annualised_wages', annualised], ['taxable_amount', taxable], ['annual_payroll_tax', annualTax], ['payroll_tax', tax]],
    charges: 1,
    rates: { threshold: '1200000', rate: '0.0545', days_in_month: String(m.days.p), days_in_year: '365' },
  };
}

/** @param {ReturnType<typeof readMonth>} m @returns {Worked} */
function workTas(m) {
  if (m.iw.p !== 0n || m.eiw.p !== 0n) {
    refuse('payroll_tax_monthly.interstate_unworked', 'A Tasmanian employer that pays interstate wages in the year is not worked: Payroll Tax Act 2008 (Tas) Sch 2 cl 3 annualises only the taxable wages, and says nothing of the interstate wages Sch 1 cl 4 shares the threshold by.');
  }
  const annualised = div(mul(m.tw, YEAR_DAYS), m.days);
  const lower = mul(aboveNil(sub(min(annualised, int(2000000)), int(1250000))), dec('0.04'));
  const higher = mul(aboveNil(sub(annualised, int(2000000))), dec('0.061'));
  const annualTax = add(lower, higher);
  const tax = div(mul(annualTax, m.days), YEAR_DAYS);
  return {
    steps: [['annualised_wages', annualised], ['tax_at_lower_rate', lower], ['tax_at_higher_rate', higher], ['annual_payroll_tax', annualTax], ['payroll_tax', tax]],
    charges: 1,
    rates: { threshold: '1250000', top_bracket: '2000000', lower_rate: '0.04', higher_rate: '0.061', days_in_month: String(m.days.p), days_in_year: '365' },
  };
}

/** An amount by the employer's share of estimated wages.
 * @param {ReturnType<typeof readMonth>} m @param {Q} amount */
const shared = (m, amount) => div(mul(amount, m.etw), add(m.etw, m.eiw));

/** Victoria. Each amount a formula gives but the tax loses its cents. @param {ReturnType<typeof readMonth>} m @returns {Worked} */
function workVic(m) {
  const clause5 = down(min(int(83333), aboveNil(sub(int(83333), mul(div(sub(m.etw, int(3000000)), int(12)), dec('0.5'))))));
  /** @type {[string, Q][]} */
  const steps = m.local ? [] : [['clause_5_amount', clause5]];
  let deduction = clause5;
  if (!m.local) {
    if (m.stated !== null) {
      deduction = down(m.stated);
      if (cmp(deduction, clause5) > 0) {
        refuse('payroll_tax_monthly.deduction_above_cap', 'stated_deduction cannot be more than the cl 5(1) amount for the month, each without its cents (Payroll Tax Act 2007 (Vic) Sch 2 cl 6(4) and (5) and cl 23).');
      }
    } else {
      const cap = shared(m, int(83333));
      const tapered = aboveNil(sub(cap, mul(div(sub(m.etw, shared(m, int(3000000))), int(12)), dec('0.5'))));
      deduction = down(min(clause5, min(tapered, cap)));
    }
  }
  const taxable = aboveNil(sub(m.tw, deduction));
  const rate = m.regional ? '0.012125' : '0.0485';
  const tax = mul(taxable, dec(rate));
  const surcharge = vicSurcharge(m);
  return {
    steps: [...steps, ['deduction', deduction], ['taxable_amount', taxable], ['payroll_tax', tax],
      ['mental_health_and_wellbeing_surcharge', surcharge], ['covid_19_debt_temporary_surcharge', surcharge]],
    charges: 3,
    rates: { base_deductible_amount: '83333', phase_out_threshold: '3000000', phase_out_rate: '0.5', rate, surcharge_rate: '0.005' },
  };
}

/** @param {ReturnType<typeof readMonth>} m */
function vicSurcharge(m) {
  let surcharge = NIL;
  if (m.local) {
    if (cmp(m.tw, int(8333333)) > 0) surcharge = sub(mul(m.tw, dec('0.01')), int(45833));
    else if (cmp(m.tw, int(833333)) > 0) surcharge = mul(sub(m.tw, int(833333)), dec('0.005'));
  } else if (cmp(m.paid, int(100000000)) > 0) {
    surcharge = sub(mul(m.tw, dec('0.01')), mul(add(shared(m, int(833333)), shared(m, int(8333333))), dec('0.005')));
  } else if (cmp(m.paid, int(10000000)) > 0) {
    surcharge = mul(sub(m.tw, shared(m, int(833333))), dec('0.005'));
  }
  // Less than $1 below nil is cents alone, which clause 23 disregards.
  surcharge = down(surcharge);
  if (surcharge.p < 0n) {
    refuse('payroll_tax_monthly.surcharge_negative', 'The month\'s taxable wages are below the employer\'s share of the surcharge threshold, so Payroll Tax Act 2007 (Vic) Sch 2 cl 4(4)\'s formula gives $1 or more below nil, and the clause does not say how a negative surcharge is treated.');
  }
  return surcharge;
}

/** Queensland. Each amount a formula gives but the tax loses its cents. @param {ReturnType<typeof readMonth>} m @returns {Worked} */
function workQld(m) {
  if (m.regional) {
    refuse('payroll_tax_monthly.regional_discount', 'A Queensland regional employer is not worked: the 1% discount on the rate (Payroll Tax Act 1971 (Qld) s 10A) turns on where its principal place of employment and employees are, which this worksheet does not take.');
  }
  const ppt = down(m.thresholds[0] ?? div(shared(m, int(10000000)), int(12)));
  const apt = down(m.thresholds[1] ?? div(shared(m, int(100000000)), int(12)));
  const rate = cmp(add(m.taxed, m.iw), int(541666)) > 0 ? '0.0495' : '0.0475';
  const deduction = qldDeduction(m);
  const taxable = aboveNil(sub(m.taxed, deduction));
  const tax = mul(taxable, dec(rate));
  const levy1 = down(mul(aboveNil(sub(m.tw, ppt)), dec('0.0025')));
  const levy2 = down(mul(aboveNil(sub(m.tw, apt)), dec('0.005')));
  return {
    steps: [['primary_periodic_threshold', ppt], ['additional_periodic_threshold', apt], ['deduction', deduction], ['taxable_amount', taxable],
      ['payroll_tax', tax], ['mental_health_levy_primary', levy1], ['mental_health_levy_additional', levy2]],
    charges: 3,
    rates: { maximum_monthly_deduction: '108333', rate, levy_rate: '0.0025', additional_levy_rate: '0.005' },
  };
}

/** @param {ReturnType<typeof readMonth>} m */
function qldDeduction(m) {
  if (m.stated !== null) return m.stated;
  if (m.local && !m.previous) {
    return down(aboveNil(sub(int(108333), div(sub(m.tw, int(108333)), int(7)))));
  }
  const est = add(m.etw, m.eiw);
  return down(aboveNil(shared(m, sub(int(108333), div(sub(div(est, int(12)), int(108333)), int(7))))));
}

/** @param {ReturnType<typeof readMonth>} m @returns {Worked} */
function workWa(m) {
  let deduction;
  if (m.iw.p === 0n && m.eiw.p === 0n) {
    deduction = cmp(m.tw, int(83333)) <= 0 ? m.tw : cmp(m.tw, int(625000)) >= 0 ? NIL
      : sub(int(83333), mul(sub(m.tw, int(83333)), div(int(1000000), int(6500000))));
  } else {
    deduction = /** @type {Q} */ (m.stated);
    if (cmp(deduction, m.tw) > 0) {
      refuse('payroll_tax_monthly.nomination_above_wages', 'stated_deduction is more than the month\'s WA taxable wages, and Pay-roll Tax Assessment Act 2002 (WA) s 15(1) applies the rate to the difference between them without saying how a negative difference is treated.');
    }
  }
  const taxable = aboveNil(sub(m.tw, deduction));
  const tax = mul(taxable, dec('0.055'));
  return {
    steps: [['deduction', deduction], ['taxable_amount', taxable], ['payroll_tax', tax]],
    charges: 1,
    rates: { monthly_threshold: '83333', upper_threshold: '7500000', rate: '0.055' },
  };
}

/** @param {ReturnType<typeof readMonth>} m @returns {Worked} */
function workSa(m) {
  let deduction;
  if (m.stated !== null) {
    if (cmp(m.stated, int(50000)) > 0) {
      refuse('payroll_tax_monthly.deduction_above_cap', 'stated_deduction cannot be more than the prescribed amount, $50,000 (Payroll Tax Act 2009 (SA) Sch 2 cll 2, 6(4) and 6(5)).');
    }
    deduction = down(m.stated);
  } else {
    deduction = down(shared(m, int(50000)));
  }
  const tarw = add(m.etw, m.eiw);
  let rateText = '0';
  let rateQ = NIL;
  if (cmp(tarw, int(1700000)) > 0) {
    rateText = '0.0495';
    rateQ = dec('0.0495');
  } else if (cmp(tarw, int(1500000)) > 0) {
    const over = sub(tarw, int(1500000));
    rateQ = mul(div(over, int(200000)), dec('0.0495'));
    rateText = saPhased([over.p, over.q], m.saExp);
  }
  const taxable = aboveNil(sub(m.tw, deduction));
  const tax = mul(taxable, rateQ);
  return {
    steps: [['deduction', deduction], ['taxable_amount', taxable], ['payroll_tax', tax]],
    charges: 1,
    rates: { prescribed_amount: '50000', threshold: '1500000', full_rate: '0.0495', rate: rateText },
  };
}

/** @param {ReturnType<typeof readMonth>} m @returns {Worked} */
function workAct(m) {
  const monthly = dec('145833.33');
  let deduction = monthly;
  if (!m.local) {
    if (m.stated !== null) {
      if (cmp(m.stated, monthly) > 0) {
        refuse('payroll_tax_monthly.deduction_above_cap', 'stated_deduction cannot be more than the s 2.3(1) amount, $145,833.33 (Payroll Tax Act 2011 (ACT) Sch 2 s 2.4(5) and (6); DI2026-151 s 5(b)).');
      }
      deduction = m.stated;
    } else {
      deduction = shared(m, monthly);
    }
  }
  const taxable = aboveNil(sub(m.tw, deduction));
  const totalWages = add(m.tw, m.iw);
  let rate = '0';
  if (cmp(totalWages, monthly) <= 0) {
    if (cmp(m.tw, deduction) > 0) {
      refuse('payroll_tax_monthly.rate_unset', 'DI2026-151 Table 2 sets no monthly rate for total wages of $145,833.33 or less, yet the month\'s taxable wages are more than the deductible amount.');
    }
  } else {
    rate = ACT_BANDS.find(([to]) => cmp(totalWages, dec(to)) <= 0)?.[1] ?? '0.0875';
  }
  const tax = mul(taxable, dec(rate));
  return {
    steps: [['deduction', deduction], ['taxable_amount', taxable], ['payroll_tax', tax]],
    charges: 1,
    rates: { monthly_threshold: '145833.33', rate },
  };
}

/** @param {ReturnType<typeof readMonth>} m @returns {Worked} */
function workNt(m) {
  if (cmp(add(m.etw, m.eiw), int(100000000)) >= 0) {
    refuse('payroll_tax_monthly.rate_unsettled', 'The year\'s estimated taxable and interstate wages reach $100,000,000, and Payroll Tax Act 2009 (NT) s 7A(2) sets 6.5% on the wages paid or payable for the year, not on an estimate, so the month\'s rate is not settled.');
  }
  const deduction = /** @type {Q} */ (m.stated);
  const cap = div(int(2500000), int(12));
  if (cmp(deduction, cap) > 0) {
    refuse('payroll_tax_monthly.deduction_above_cap', 'stated_deduction cannot be more than the threshold amount over 12, $208,333.33 (Payroll Tax Act 2009 (NT) Sch 2 cll 6(1) and 7(2)).');
  }
  const taxable = aboveNil(sub(m.tw, deduction));
  const exactTax = mul(taxable, dec('0.055'));
  const tax = q(fiveCentsDown(exactTax.p * 100n, exactTax.q), 100n);
  return {
    steps: [['deduction', deduction], ['taxable_amount', taxable], ['payroll_tax', tax]],
    charges: 1,
    rates: { threshold: '2500000', rate: '0.055' },
  };
}

const WORKERS = new Map([
  ['nsw', workNsw], ['vic', workVic], ['qld', workQld], ['wa', workWa],
  ['sa', workSa], ['tas', workTas], ['act', workAct], ['nt', workNt],
]);

/** The command's result for a call, or a thrown refusal with its code. @param {Record<string, unknown> | null} call */
export function payrollTaxMonthly(call) {
  const fields = readFields(call, 'payroll-tax-monthly', PARAMS, OPTIONAL);
  const period = scope(fields, PAYROLL_MONTHLY_YEARS);
  const place = field(fields, 'jurisdiction').value;
  if (typeof place !== 'string' || !PAYROLL_MONTHLY_PLACES.includes(place)) {
    refuse('payroll_tax_monthly.jurisdiction_invalid', 'jurisdiction must be nsw, vic, qld, wa, sa, tas, act or nt.');
  }
  const month = field(fields, 'month').value;
  const days = typeof month === 'string' ? MONTH_DAYS.get(month) : undefined;
  if (days === undefined) {
    refuse('payroll_tax_monthly.month_invalid', 'month must be a month of 2026-27, from 2026-07 to 2027-06.');
  }
  checkUnsupported(fields, place, /** @type {string} */ (month));
  const { m, dropped } = dropCents(place, readMonth(fields, place, days));
  const worker = /** @type {(m: ReturnType<typeof readMonth>) => Worked} */ (WORKERS.get(place));
  const worked = totalled(worker(m));
  return {
    period,
    amounts: Object.fromEntries([...dropped, ...worked.steps].map(([id, v]) => [id, cents(v)])),
    rates: worked.rates,
  };
}

/** Flat amounts object for the site's boundary cases. @param {Record<string, unknown>} call */
export function payrollMonthlyAmounts(call) {
  return payrollTaxMonthly(call).amounts;
}

export const PLACE_NAMES = new Map([
  ['nsw', 'New South Wales'], ['vic', 'Victoria'], ['qld', 'Queensland'], ['wa', 'Western Australia'],
  ['sa', 'South Australia'], ['tas', 'Tasmania'], ['act', 'the Australian Capital Territory'], ['nt', 'the Northern Territory'],
]);
const MONTH_NAMES = new Map([
  ['2026-07', 'July 2026'], ['2026-08', 'August 2026'], ['2026-09', 'September 2026'], ['2026-10', 'October 2026'],
  ['2026-11', 'November 2026'], ['2026-12', 'December 2026'], ['2027-01', 'January 2027'], ['2027-02', 'February 2027'],
  ['2027-03', 'March 2027'], ['2027-04', 'April 2027'], ['2027-05', 'May 2027'], ['2027-06', 'June 2027'],
]);
const STEP_LABELS = new Map([
  ['annualised_wages', 'Annualised wages'],
  ['whole_taxable_wages', 'Taxable wages in the formulas, cents dropped'],
  ['whole_estimated_taxable_wages', 'Estimated taxable wages in the formulas, cents dropped'],
  ['whole_estimated_interstate_wages', 'Estimated interstate wages in the formulas, cents dropped'],
  ['whole_estimated_australian_wages', 'Estimated Australian wages in the formulas, cents dropped'],
  ['clause_5_amount', 'Victorian-only deduction cap (clauses 5 and 23)'],
  ['primary_periodic_threshold', 'Mental health levy primary periodic threshold'],
  ['additional_periodic_threshold', 'Mental health levy additional periodic threshold'],
  ['deduction', 'Monthly deduction'],
  ['taxable_amount', 'Taxable amount'],
  ['annual_payroll_tax', 'Annual payroll tax on annualised wages'],
  ['tax_at_lower_rate', 'Tax at lower rate (4%)'],
  ['tax_at_higher_rate', 'Tax at higher rate (6.1%)'],
  ['payroll_tax', 'Payroll tax'],
  ['mental_health_and_wellbeing_surcharge', 'Mental health and wellbeing surcharge'],
  ['covid_19_debt_temporary_surcharge', 'COVID-19 debt temporary surcharge'],
  ['mental_health_levy_primary', 'Mental health levy, primary amount'],
  ['mental_health_levy_additional', 'Mental health levy, additional amount'],
  ['total', 'Total payroll tax payable'],
]);

/** @param {string} raw */
const isZeroText = (raw) => {
  const s = raw.trim();
  const parts = s.split('.');
  return s === '' || (parts.length <= 2 && parts.every((p) => p !== '' && p === '0'.repeat(p.length)));
};

/** Build the command call from the browser form inputs. @param {(name: string) => string} value */
export function payrollMonthlyFormInput(value) {
  const jurisdiction = value('jurisdiction');
  const interstate = value('interstate');
  const estInterstate = value('estimated-interstate');
  const localMonth = isZeroText(interstate);
  const waInterstate = !(localMonth && isZeroText(estInterstate));
  const allowsDeduction = jurisdiction === 'nt' || jurisdiction === 'qld' || jurisdiction === 'sa'
    || (jurisdiction === 'wa' && waInterstate) || ((jurisdiction === 'vic' || jurisdiction === 'act') && !localMonth);
  /** @type {Record<string, unknown>} */
  const call = {
    jurisdiction,
    month: value('month'),
    taxable_wages: value('taxable'),
    interstate_wages: interstate,
    estimated_taxable_wages: value('estimated-taxable'),
    estimated_interstate_wages: estInterstate,
    group_member: value('group-member') === 'yes',
    employed_all_year: value('all-year') !== 'no',
    year: '2026-27',
    scope_confirmed: true,
  };
  if (jurisdiction === 'vic' || jurisdiction === 'qld') call.regional_employer = value('regional') === 'yes';
  if (jurisdiction === 'qld' && localMonth) call.previous_interstate_wage_payer = value('previous-interstate') === 'yes';
  if ((jurisdiction === 'nsw' || jurisdiction === 'qld') && call.month === '2027-06') {
    throw Object.assign(new Error('Choose a month from July to May: New South Wales and Queensland work out June in the annual return. Use the annual payroll tax reconciliation calculator.'), { field: 'month' });
  }
  const stated = value('stated-deduction').trim();
  if (stated === '' && (jurisdiction === 'nt' || (jurisdiction === 'wa' && waInterstate))) {
    throw Object.assign(new Error('Enter the monthly deduction: it is required in the Northern Territory, and in Western Australia with interstate wages.'), { field: 'stated-deduction' });
  }
  const estimate = Number(value('estimated-taxable'));
  if (estimate === 0 || (CENTS_CLAUSES.has(jurisdiction) && estimate < 1)) {
    throw Object.assign(new Error('Enter estimated full-year taxable wages above $0, or of at least $1 in Victoria, Queensland or South Australia.'), { field: 'estimated-taxable' });
  }
  if (allowsDeduction && stated !== '') call.stated_deduction = stated;
  if (jurisdiction === 'qld') {
    const pt = value('primary-threshold').trim();
    const at = value('additional-threshold').trim();
    if (pt !== '') call.stated_primary_threshold = pt;
    if (at !== '') call.stated_additional_threshold = at;
  }
  return call;
}

/** Human-readable inputs summary matching calculator_cases.json.
 * @param {ReturnType<typeof payrollMonthlyFormInput>} x @param {(value: number) => string} aud */
export function payrollMonthlyInputsText(x, aud) {
  const place = PLACE_NAMES.get(/** @type {string} */ (x.jurisdiction)) ?? String(x.jurisdiction);
  const month = MONTH_NAMES.get(/** @type {string} */ (x.month)) ?? String(x.month);
  const parts = [
    `${place}, ${month}`,
    `taxable wages ${aud(Number(x.taxable_wages))}`,
    `interstate wages ${aud(Number(x.interstate_wages))}`,
    `estimated taxable wages ${aud(Number(x.estimated_taxable_wages))}`,
    `estimated interstate wages ${aud(Number(x.estimated_interstate_wages))}`,
  ];
  if (x.regional_employer) parts.push('regional employer');
  if (x.previous_interstate_wage_payer) parts.push('interstate wages earlier in year');
  if (x.stated_deduction !== undefined) parts.push(`stated deduction ${aud(Number(x.stated_deduction))}`);
  if (x.stated_primary_threshold !== undefined) parts.push(`primary levy threshold ${aud(Number(x.stated_primary_threshold))}`);
  if (x.stated_additional_threshold !== undefined) parts.push(`additional levy threshold ${aud(Number(x.stated_additional_threshold))}`);
  return parts.join(', ');
}

/** The month worked, a refused deduction named as the form names it, with its field. @param {ReturnType<typeof payrollMonthlyFormInput>} input */
function monthlyInPageWords(input) {
  try {
    return payrollTaxMonthly(input);
  } catch (error) {
    const { message } = /** @type {Error} */ (error);
    if (!message.startsWith('stated_deduction ')) throw error;
    throw fieldError(message.replace('stated_deduction', 'The monthly deduction'), 'stated-deduction');
  }
}

/** Render result rows for assets/accounting-pages.mjs. @param {(name: string) => string} value @param {(v: number) => string} aud */
export function payrollMonthlyResult(value, aud) {
  const input = payrollMonthlyFormInput(value);
  const r = monthlyInPageWords(input);
  const entries = Object.entries(r.amounts);
  if (input.jurisdiction === 'qld') {
    // Queensland's formulas take the estimated wages as 1 total, so its rows show that total, not the interstate part of it.
    const interstate = entries.findIndex(([id]) => id === 'whole_estimated_interstate_wages');
    if (interstate >= 0) entries.splice(interstate, 1);
    const cents = Math.round(Number(input.estimated_taxable_wages) * 100) + Math.round(Number(input.estimated_interstate_wages) * 100);
    if (cents % 100 !== 0) {
      entries.splice(entries.findIndex(([id]) => !id.startsWith('whole_')), 0, ['whole_estimated_australian_wages', String(Math.floor(cents / 100))]);
    }
  }
  /** @type {[string, string][]} */
  const rows = entries.map(([id, text]) => [`${STEP_LABELS.get(id)}${id.startsWith('whole_')
    ? ` (${CENTS_CLAUSES.get(/** @type {string} */ (input.jurisdiction))})` : ''}`, aud(Number(text))]);
  return {
    inputs: payrollMonthlyInputsText(input, aud),
    rows,
    principal: rows.length - 1,
    note: 'Periodic return calculation for 2026-27 for one employer outside a group paying wages all year, before any exemption or rebate',
  };
}
