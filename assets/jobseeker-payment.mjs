// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// JobSeeker payment rate a fortnight under Benefit Rate Calculator B (Social Security Act 1991 s 1068,
// compilation 234 of 20 September 2026): the `jobseeker-payment` command of ryanduguid/australian-accounting
// (australian-tax-calculators 2.3.6, src/engine/jobseeker_payment.rs) ported line for line,
// with its inputs, refusal codes and the order it checks them, in the command's 40-digit decimal context
// (withholding-decimal.mjs). The indexed rates are the DSS Social Security Guide's (5.1.8.20 and 5.1.10.20)
// and Services Australia's guides and JobSeeker pages, read on 2 December 2026, for days from 1 July 2026
// to 19 March 2027. Pharmaceutical allowance from 1 January 2027 is DSS's 'Social Security Payment Parameters,
// 1 January 2027 indexation', read on 24 December 2026. A rate above nil that includes pharmaceutical allowance is
// at least that allowance: s 43(4) and (5) of the Social Security (Administration) Act 1999 (compilation 164 of
// 19 September 2026, read 22 December 2026).

import { field, flag, longDay as jobseekerDay, money, parseDate, readFields, refuse, scope } from './aa-command.mjs';
import { add, cents, cmp, dec, div, int, max, mul, q, sub } from './withholding-decimal.mjs';

export const JOBSEEKER_YEARS = ['2026-27'];
export const JOBSEEKER_FIRST = '2026-07-01';
export const JOBSEEKER_LAST = '2027-03-19';

/** The facts every case needs: [key, what it states]. */
export const JOBSEEKER_FACTS = /** @type {const} */ ([
  ['qualified', 'the person qualifies for jobseeker payment, is aged 22 or over and is paid under Benefit Rate Calculator B, not at the rate for a single principal carer exempt from mutual obligation requirements (point 1068-B5)'],
  ['no_working_credit', 'no working credit balance reduces the person\'s employment income (Part 3.1A): this worksheet leaves the working credit out'],
  ['no_rent_assistance', 'no rent assistance is added (step 3 of point 1068-A1; see rent-assistance)'],
  ['assets_within_limit', 'the assets test does not make the payment nil, and no waiting period, preclusion or compensation affects it'],
  ['no_adjustments', 'no pension supplement (Module BA), special employment advance or advance payment deduction, or remote area allowance (step 7 of point 1068-A1) applies'],
  ['energy_fortnightly', 'the person resides and is in Australia (or has been temporarily absent for no more than 6 weeks), is under pension age and is not paid quarterly energy supplement, so Module C adds energy supplement to each fortnight (point 1068-C1 and C3)'],
]);

/** Each family situation: [name, column index in JOBSEEKER_RATES/ENERGY, single principal carer]. */
export const JOBSEEKER_SITUATIONS = /** @type {const} */ ([
  ['single', 0, false],
  ['single_with_child', 1, false],
  ['single_principal_carer', 1, true],
  ['single_55_after_9_months', 1, false],
  ['single_partial_capacity', 1, false],
  ['partnered', 2, false],
]);

export const JOBSEEKER_PARTNERS = ['none', 'not_receiving', 'pension'];

/** Maximum basic rates per fortnight [single no child, single higher Table B, partnered], from each date to JOBSEEKER_LAST. */
export const JOBSEEKER_RATES = /** @type {const} */ ([
  ['2026-07-01', ['808.70', '866.00', '740.30']],
  ['2026-09-20', ['824.90', '883.30', '755.10']],
]);

/** Annual energy supplement by column (SS Guide 5.1.10.20, point 1068-C3 * 26), not indexed. */
const ENERGY = /** @type {const} */ (['228.80', '247.00', '205.40']);
/** Pharmaceutical allowance a fortnight [single, partnered], indexed each 1 January, from each date to JOBSEEKER_LAST. */
const PHARMACEUTICAL = /** @type {const} */ ([
  ['2026-07-01', ['7.00', '3.50']],
  ['2027-01-01', ['7.20', '3.60']],
]);

/** @param {import('./withholding-decimal.mjs').Q} a @param {import('./withholding-decimal.mjs').Q} b */
const min = (a, b) => (cmp(b, a) < 0 ? b : a);
const NIL = int(0);
const FORTNIGHTS = int(26);
const FREE_AREA = int(150);
const BAND_WIDTH = int(106);
const UPPER_THRESHOLD = int(256);

/** The row of a dated table in force on a covered day. @template {readonly [string, readonly string[]]} T
 * @param {readonly T[]} table @param {string} day */
const inForce = (table, day) => /** @type {T} */ ([...table].reverse().find((row) => row[0] <= day));

/** @param {unknown} given */
function period(given) {
  const day = typeof given === 'string' && parseDate(given) !== null ? given : null;
  if (day === null || day < JOBSEEKER_FIRST || day > JOBSEEKER_LAST) {
    refuse('jobseeker_payment.date_uncovered', 'Not computed: date must be a YYYY-MM-DD day from 1 July 2026 to 19 March 2027, the days the indexed rates were read for.');
  }
  return { day, indexed: inForce(JOBSEEKER_RATES, day) };
}

/** @param {unknown} given @param {boolean} partnered @param {bigint} income */
function partnerStatus(given, partnered, income) {
  if (typeof given !== 'string' || !JOBSEEKER_PARTNERS.includes(given)) {
    refuse('jobseeker_payment.partner_invalid', 'partner must be none, not_receiving (aged 22 or over and under Age Pension age, receiving no social security payment) or pension; a partner receiving a benefit, under 22 or of Age Pension age and receiving no payment is not worked here (point 1068-G9(a) and (c)).');
  }
  const single = given === 'none';
  if (partnered === single || (single && income !== 0n)) {
    refuse('jobseeker_payment.partner_inconsistent', 'partner must be none, with partner_income 0.00, for a single situation, and not_receiving or pension for partnered.');
  }
  return /** @type {'none' | 'not_receiving' | 'pension'} */ (given);
}

/** @param {unknown} given */
function facts(given) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) refuse('jobseeker_payment.facts_invalid', 'facts must be an object of booleans.');
  const fields = new Map(Object.entries(given));
  const known = /** @type {string[]} */ (JOBSEEKER_FACTS.map(([key]) => key));
  const unknown = [...fields.keys()].find((key) => !known.includes(key));
  if (unknown !== undefined) refuse('input.field_unknown', `facts: ${unknown} is not an input of facts`);
  const missing = [];
  for (const [key, words] of JOBSEEKER_FACTS) {
    const value = fields.get(key);
    if (value === undefined || value === false) missing.push(words);
    else if (value !== true) refuse('input.flag_invalid', `facts: ${key} must be a boolean.`);
  }
  if (missing.length) refuse('jobseeker_payment.facts_not_stated', `Not computed: the worksheet covers only the stated case; not stated: ${missing.join('; ')}.`);
}

/** Partner income free area (point 1068-G9(b) and G9B): the partner income at which partnered rate reaches nil, rounded up to whole dollars.
 * @param {import('./withholding-decimal.mjs').Q} partnerMbr @param {import('./withholding-decimal.mjs').Q} partnerEnergy */
function partnerFreeAreaAmount(partnerMbr, partnerEnergy) {
  const rate = add(partnerMbr, div(partnerEnergy, FORTNIGHTS));
  const cutOut = add(UPPER_THRESHOLD, div(sub(rate, int(53)), dec('0.6')));
  return int((cutOut.p + cutOut.q - 1n) / cutOut.q);
}

/**
 * @typedef {{period: string, date: string, situation: (typeof JOBSEEKER_SITUATIONS)[number][0],
 *   partner: 'none' | 'not_receiving' | 'pension', rates_from: string, rates: Record<string, string>,
 *   max_rate: string, ordinary_income?: string, partner_income_free_area?: string,
 *   partner_income_reduction?: string, ordinary_income_reduction: string, rate_before_minimum?: string,
 *   rate: string}} JobseekerResult
 */

/** Reads and checks one JobSeeker Payment call.
 * @param {Record<string, unknown>} call */
function jobseekerCase(call) {
  const fields = readFields(call, 'jobseeker-payment', [
    ['date', 'raw'], ['situation', 'raw'], ['pharmaceutical_allowance', 'raw'],
    ['ordinary_income', 'dec'], ['partner', 'raw'], ['partner_income', 'dec'],
    ['facts', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw'],
  ]);
  const year = scope(fields, JOBSEEKER_YEARS);
  const { day, indexed } = period(field(fields, 'date').value);
  const sit = JOBSEEKER_SITUATIONS.find(([name]) => name === field(fields, 'situation').value);
  if (!sit) {
    refuse('jobseeker_payment.situation_invalid', 'situation must be single, single_with_child, single_principal_carer, single_55_after_9_months, single_partial_capacity or partnered.');
  }
  const [situation, column, carer] = sit;
  const pharmaceutical = flag(field(fields, 'pharmaceutical_allowance').value, 'pharmaceutical_allowance');
  const ownCents = money(field(fields, 'ordinary_income').dec);
  const partnerIncomeCents = money(field(fields, 'partner_income').dec);
  const status = partnerStatus(field(fields, 'partner').value, column === 2, partnerIncomeCents);
  facts(field(fields, 'facts').value);
  return { year, day, indexed, situation, column, carer, pharmaceutical, ownCents, partnerIncomeCents, status };
}

/** The income the ordinary test uses and the partner income reduction, by partner status.
 * @param {'none' | 'not_receiving' | 'pension'} status
 * @param {import('./withholding-decimal.mjs').Q} own @param {import('./withholding-decimal.mjs').Q} partnerIncome
 * @param {import('./withholding-decimal.mjs').Q} partnerMbr @param {import('./withholding-decimal.mjs').Q} partnerEnergy */
function partnerAdjustment(status, own, partnerIncome, partnerMbr, partnerEnergy) {
  if (status === 'pension') {
    const income = div(add(own, partnerIncome), int(2));
    return { income, halvedIncome: income, reduction: NIL };
  }
  if (status === 'not_receiving') {
    const freeArea = partnerFreeAreaAmount(partnerMbr, partnerEnergy);
    const reduction = mul(max(sub(partnerIncome, freeArea), NIL), dec('0.6'));
    return { income: own, freeArea, reduction };
  }
  return { income: own, reduction: NIL };
}

/** Benefit Rate Calculator B for JobSeeker Payment, from the command's call.
 * @param {Record<string, unknown>} call @returns {JobseekerResult} */
export function jobseekerPayment(call) {
  const c = jobseekerCase(call);
  const { column, status, indexed } = c;
  const own = q(c.ownCents, 100n);
  const partnerIncome = q(c.partnerIncomeCents, 100n);
  const mbr = dec(indexed[1][column]); // eslint-disable-line security/detect-object-injection -- column is 0, 1 or 2 from this module's own list
  const energyAnnual = dec(ENERGY[column]); // eslint-disable-line security/detect-object-injection -- column is 0, 1 or 2 from this module's own list
  const energyFortnight = div(energyAnnual, FORTNIGHTS);
  const pharma = c.pharmaceutical ? dec(inForce(PHARMACEUTICAL, c.day)[1][column === 2 ? 1 : 0]) : NIL; // eslint-disable-line security/detect-object-injection -- the index is 0 or 1
  const partnerMbr = dec(indexed[1][2]);
  const partnerEnergy = dec(ENERGY[2]);

  const maxRate = add(add(mbr, energyFortnight), pharma);
  const { income, halvedIncome, freeArea, reduction: partnerReduction } = partnerAdjustment(
    status, own, partnerIncome, partnerMbr, partnerEnergy,
  );
  const ordinaryReduction = c.carer
    ? mul(max(sub(income, FREE_AREA), NIL), dec('0.4'))
    : add(
      mul(min(max(sub(income, FREE_AREA), NIL), BAND_WIDTH), dec('0.5')),
      mul(max(sub(income, UPPER_THRESHOLD), NIL), dec('0.6')),
    );
  const paid = max(sub(maxRate, add(ordinaryReduction, partnerReduction)), NIL);
  // Social Security (Administration) Act 1999 s 43(4): with pharmaceutical allowance in the rate, a day's portion 'less than
  // the person's minimum daily rate, but more than a nil amount' is increased to that rate, 1/14 of the allowance
  // (s 43(5)(a)(i)). The facts keep out a pension supplement, the other added amount.
  const raised = cmp(paid, NIL) > 0 && cmp(paid, pharma) < 0;

  return {
    period: c.year,
    date: c.day,
    situation: c.situation,
    partner: status,
    rates_from: indexed[0],
    rates: {
      maximum_basic_rate: cents(mbr),
      energy_supplement_per_year: cents(energyAnnual),
      energy_supplement_a_fortnight: cents(energyFortnight),
      partnered_maximum_basic_rate: cents(partnerMbr),
      partnered_energy_per_year: cents(partnerEnergy),
      pharmaceutical_allowance: cents(pharma),
      ordinary_income_free_area: '150.00',
    },
    max_rate: cents(maxRate),
    ...(halvedIncome !== undefined ? { ordinary_income: cents(halvedIncome) } : {}),
    ...(freeArea !== undefined
      ? { partner_income_free_area: cents(freeArea), partner_income_reduction: cents(partnerReduction) }
      : {}),
    ordinary_income_reduction: cents(ordinaryReduction),
    ...(raised ? { rate_before_minimum: cents(paid) } : {}),
    rate: cents(raised ? pharma : paid),
  };
}

/** @param {(name: string) => string} value */
export function jobseekerFormInput(value) {
  const yes = (/** @type {string} */ key) => value(key.replaceAll('_', '-')) === 'yes';
  const stated = Object.fromEntries(JOBSEEKER_FACTS.map(([key]) => [key, yes(key)]));
  return {
    date: value('date'),
    situation: value('situation'),
    pharmaceutical_allowance: value('pharmaceutical-allowance') === 'yes',
    ordinary_income: value('ordinary-income'),
    partner: value('partner'),
    partner_income: value('partner-income'),
    facts: stated,
    year: JOBSEEKER_YEARS[0],
    scope_confirmed: true,
  };
}

export { jobseekerDay };

const SITUATION_LABELS = new Map([
  ['single', 'Single, no dependent children'],
  ['single_with_child', 'Single, with dependent children'],
  ['single_principal_carer', 'Single principal carer'],
  ['single_55_after_9_months', 'Single, 55 or over after 9 months on payment'],
  ['single_partial_capacity', 'Single, partial capacity to work under 15 hours a week'],
  ['partnered', 'Partnered'],
]);

/** How the page writes the input. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function jobseekerInputsText(x, aud) {
  const sit = SITUATION_LABELS.get(x.situation);
  const pharma = x.pharmaceutical_allowance ? ', pharmaceutical allowance' : '';
  const partnerPart = x.partner === 'pension'
    ? `, partner receiving a pension with income ${aud(Number(x.partner_income))} a fortnight`
    : x.partner === 'not_receiving'
      ? `, partner not receiving a payment with income ${aud(Number(x.partner_income))} a fortnight`
      : '';
  return `${sit}${pharma}, ${jobseekerDay(x.date)}; own ordinary income ${aud(Number(x.ordinary_income))} a fortnight${partnerPart}`;
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function jobseekerResult(value, aud) {
  const input = jobseekerFormInput(value);
  let r;
  try {
    r = jobseekerPayment(input);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'jobseeker_payment.partner_inconsistent')) throw error;
    const [message, field] = input.situation === 'partnered' ? ['Choose the partner’s payment: ‘None (single)’ is for a single person.', 'partner']
      : input.partner === 'none' ? ['Enter 0 for a single person.', 'partner-income'] : ['Choose ‘None (single)’ for a single person.', 'partner'];
    throw Object.assign(new Error(message), { field });
  }
  const fmt = (/** @type {string} */ text) => aud(Number(text));
  /** @type {[string, string][]} */
  const rows = [
    ['JobSeeker payment a fortnight', fmt(r.rate)],
    ['Maximum rate a fortnight', fmt(r.max_rate)],
  ];
  if (r.ordinary_income !== undefined) {
    rows.push(['Halved combined ordinary income a fortnight', fmt(r.ordinary_income)]);
  }
  if (r.partner_income_free_area !== undefined && r.partner_income_reduction !== undefined) {
    rows.push(['Partner income free area a fortnight', fmt(r.partner_income_free_area)]);
    rows.push(['Partner income reduction', fmt(r.partner_income_reduction)]);
  }
  rows.push(['Ordinary income reduction', fmt(r.ordinary_income_reduction)]);
  if (r.rate_before_minimum !== undefined) rows.push(['Rate before the minimum', fmt(r.rate_before_minimum)]);
  rows.push(['Rates applied', `indexed ${jobseekerDay(r.rates_from)}, for ${r.period}`]);
  /** @type {string[][]} */
  const working = [
    ['Maximum basic rate a fortnight', 's 1068-B1 Table B', fmt(r.rates.maximum_basic_rate)],
    ['Energy supplement a fortnight (per year / 26)', 's 1068-C3', `${fmt(r.rates.energy_supplement_a_fortnight)} (${fmt(r.rates.energy_supplement_per_year)} a year)`],
    ['Pharmaceutical allowance a fortnight', 's 1068-D10', fmt(r.rates.pharmaceutical_allowance)],
    ['Ordinary income free area a fortnight', 's 1068-G12', fmt(r.rates.ordinary_income_free_area)],
  ];
  if (r.partner_income_free_area !== undefined) {
    working.push(['Partner income free area a fortnight', 's 1068-G9(b) and G9B', fmt(r.partner_income_free_area)]);
  }
  if (r.rate_before_minimum !== undefined) {
    working.push(['Minimum rate a fortnight', 'Social Security (Administration) Act 1999 s 43(4) and (5)', fmt(r.rate)]);
  }
  return {
    inputs: jobseekerInputsText(input, aud),
    rows,
    principal: 0,
    note: 'Services Australia works the rate from its own records; the calculator works only the stated figures',
    tables: { working },
  };
}
