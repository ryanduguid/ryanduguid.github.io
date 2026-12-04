// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// One fortnight's rent assistance under Social Security Act 1991 Part 3.7 (compilation 234 of 20 September 2026)
// for a person without dependent children under Pension Rate Calculator A (s 1070L) or Benefit Rate Calculator B
// (s 1070Q): the `rent-assistance` command of ryanduguid/australian-accounting (main at d6c0f7b8,
// packages/australian-tax-calculators/src/engine/rent_assistance.rs) ported line for line in its 40-digit decimal
// context (withholding-decimal.mjs). Thresholds and maximum rates are DSS Social Security Guide 5.1.7.10 and 5.2.6.10
// and Services Australia's rent assistance pages and guide, read 2 December 2026.

import { field, money, parseDate, readFields, refuse, scope } from './aa-command.mjs';
import { cents, cmp, dec, div, int, max, mul, q, sub } from './withholding-decimal.mjs';

export const RENT_ASSISTANCE_YEARS = ['2026-27'];
export const RENT_ASSISTANCE_FIRST = '2026-07-01';
export const RENT_ASSISTANCE_LAST = '2027-03-19';

/** The 4 scope facts every case must state true: [key, what it states]. */
export const RENT_ASSISTANCE_FACTS = /** @type {const} */ ([
  ['rate_calculator', "the person's payment is worked out under Pension Rate Calculator A (age pension, disability support pension at 21 or over, carer payment) or Benefit Rate Calculator B (jobseeker payment), and the person meets that payment's specific requirement (ss 1070D and 1070H)"],
  ['pays_private_rent', 'the person pays or is liable to pay rent, other than Government rent, for premises in Australia, and is neither an aged care resident nor an ineligible homeowner (s 1070C)'],
  ['no_dependent_children', 'the person has no dependent child: rent assistance for a family with children is paid with family tax benefit Part A (A New Tax System (Family Assistance) Act 1999 Schedule 1 clauses 38B to 38H)'],
  ['partner_not_veteran', 'no partner receives a service pension, income support supplement or a veteran payment (s 1070L items 4 to 6)'],
]);

/** The thresholds then the maximum rates per fortnight, each [single, couple], from each date to the next,
 * and the last to RENT_ASSISTANCE_LAST. */
export const RENT_ASSISTANCE_RATES = /** @type {const} */ ([
  ['2026-07-01', [['154.80', '250.80'], ['219.40', '206.80']]],
  ['2026-09-20', [['157.80', '255.80'], ['223.80', '211.00']]],
]);

/** Each family situation: [key, threshold index, maximum index, share rule, table item, shown label]. */
export const RENT_ASSISTANCE_SITUATIONS = /** @type {const} */ ([
  ['single', 0, 0, 'whole', 's 1070L item 1, s 1070Q item 1', 'Single'],
  ['single_sharer', 0, 0, 'sharer', 's 1070L(2) and s 1070Q(2): two-thirds of rate B, to the nearest cent, 0.5 cent up', 'Single sharer'],
  ['couple', 1, 1, 'whole', 's 1070L item 2, s 1070Q item 2', 'Couple (one receives rent assistance)'],
  ['couple_both_receive', 1, 1, 'half', 's 1070L item 3, s 1070Q item 3: rate A x 3/8, half rate B', 'Each member of a couple who both receive it'],
  ['illness_separated', 0, 0, 'whole', 's 1070L item 7, s 1070Q item 4', 'Couple separated by illness'],
  ['respite_care', 0, 0, 'whole', 's 1070L item 8, s 1070Q item 5', 'Partner in respite care'],
  ['temporarily_separated', 0, 1, 'whole', 's 1070L item 9, s 1070Q item 6', 'Couple temporarily separated'],
  ['partner_in_gaol', 0, 0, 'whole', 's 1070L item 10, s 1070Q item 7', 'Partner in prison'],
]);

const NIL = int(0);
/** @param {import('./withholding-decimal.mjs').Q} a @param {import('./withholding-decimal.mjs').Q} b */
const min = (a, b) => (cmp(b, a) < 0 ? b : a);

/** The day's rate row from 1 July 2026 to 19 March 2027. @param {unknown} given */
function period(given) {
  const day = typeof given === 'string' && parseDate(given) !== null ? given : null;
  if (day === null || day < RENT_ASSISTANCE_FIRST || day > RENT_ASSISTANCE_LAST) {
    refuse('rent_assistance.date_uncovered', 'Not computed: date must be a YYYY-MM-DD day from 1 July 2026 to 19 March 2027, the days the indexed rates were read for.');
  }
  const indexed = /** @type {(typeof RENT_ASSISTANCE_RATES)[number]} */ ([...RENT_ASSISTANCE_RATES].reverse().find((row) => row[0] <= day));
  return { day, indexed };
}

/** Check every fact in `facts`: an object of booleans with all 4 stated true. @param {unknown} given */
function readFacts(given) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) {
    refuse('rent_assistance.facts_invalid', 'facts must be an object of booleans.');
  }
  const fields = new Map(Object.entries(given));
  const known = /** @type {string[]} */ (RENT_ASSISTANCE_FACTS.map(([key]) => key));
  const unknown = [...fields.keys()].find((key) => !known.includes(key));
  if (unknown !== undefined) refuse('input.field_unknown', `facts: ${unknown} is not an input of facts`);
  const missing = [];
  for (const [key, words] of RENT_ASSISTANCE_FACTS) {
    const value = fields.get(key);
    if (value === undefined || value === false) missing.push(words);
    else if (value !== true) refuse('input.flag_invalid', `facts: ${key} must be a boolean.`);
  }
  if (missing.length) {
    refuse('rent_assistance.facts_not_stated', `Not computed: the worksheet covers only the stated case; not stated: ${missing.join('; ')}.`);
  }
}

/** Rate A, maximum rate and payable rent assistance under s 1070L or s 1070Q.
 * @param {'whole' | 'sharer' | 'half'} share
 * @param {import('./withholding-decimal.mjs').Q} rent
 * @param {import('./withholding-decimal.mjs').Q} threshold
 * @param {import('./withholding-decimal.mjs').Q} rateB */
function working(share, rent, threshold, rateB) {
  let rateA = mul(max(sub(rent, threshold), NIL), dec('0.75'));
  let maximum = rateB;
  if (share === 'sharer') {
    maximum = dec(cents(div(mul(rateB, int(2)), int(3))));
  } else if (share === 'half') {
    rateA = div(rateA, int(2));
    maximum = div(rateB, int(2));
  }
  const paid = min(rateA, maximum);
  return { rateA, maximum, paid };
}

/**
 * @typedef {{period: string, date: string, situation: (typeof RENT_ASSISTANCE_SITUATIONS)[number][0],
 *   table_item: string, rates_from: string, rates: {rent_threshold: string, rate_b: string},
 *   rate_a: string, maximum_rate: string, rent_assistance: string}} RentAssistanceResult
 */

/** One fortnight's rent assistance under SSA Part 3.7, from the command's call.
 * @param {Record<string, unknown>} call @returns {RentAssistanceResult} */
export function rentAssistance(call) {
  const fields = readFields(call, 'rent-assistance', [['date', 'raw'], ['situation', 'raw'], ['fortnightly_rent', 'dec'],
    ['facts', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
  const year = scope(fields, RENT_ASSISTANCE_YEARS);
  const { day, indexed } = period(field(fields, 'date').value);
  const situationRow = RENT_ASSISTANCE_SITUATIONS.find(([name]) => name === field(fields, 'situation').value);
  if (!situationRow) {
    refuse('rent_assistance.situation_invalid', 'situation must be single, single_sharer, couple, couple_both_receive, illness_separated, respite_care, temporarily_separated or partner_in_gaol.');
  }
  const rent = q(money(field(fields, 'fortnightly_rent').dec), 100n);
  readFacts(field(fields, 'facts').value);
  const [name, at, top, share, item] = situationRow;
  const threshold = dec(indexed[1][0][at]); // eslint-disable-line security/detect-object-injection -- at is a column from this module's own situation list
  const rateB = dec(indexed[1][1][top]); // eslint-disable-line security/detect-object-injection -- top is a column from this module's own situation list
  const { rateA, maximum, paid } = working(share, rent, threshold, rateB);
  return { period: year, date: day, situation: name, table_item: item, rates_from: indexed[0],
    rates: { rent_threshold: cents(threshold), rate_b: cents(rateB) }, rate_a: cents(rateA),
    maximum_rate: cents(maximum), rent_assistance: cents(paid) };
}

/** The command's call from the page's form. @param {(name: string) => string} value */
export function rentAssistanceFormInput(value) {
  const yes = (/** @type {string} */ key) => value(key.replaceAll('_', '-')) === 'yes';
  const facts = Object.fromEntries(RENT_ASSISTANCE_FACTS.map(([key]) => [key, yes(key)]));
  return { date: value('date'), situation: value('situation'), fortnightly_rent: value('fortnightly-rent'),
    facts, year: RENT_ASSISTANCE_YEARS[0], scope_confirmed: true };
}

const longDate = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** @param {string} iso */
export const rentAssistanceDay = (iso) => longDate.format(new Date(`${iso}T00:00:00Z`));

/** How the page writes the input. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function rentAssistanceInputsText(x, aud) {
  const row = RENT_ASSISTANCE_SITUATIONS.find(([key]) => key === x.situation);
  const who = row ? row[5] : String(x.situation);
  return `${who}, ${rentAssistanceDay(x.date)}; fortnightly rent ${aud(Number(x.fortnightly_rent))}`;
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function rentAssistanceResult(value, aud) {
  const input = rentAssistanceFormInput(value);
  const r = rentAssistance(input);
  const moneyText = (/** @type {string} */ text) => aud(Number(text));
  const annual = moneyText(cents(mul(dec(r.rent_assistance), int(26))));
  /** @type {[string, string][]} */
  const rows = [
    [r.situation === 'couple_both_receive' ? 'Rent assistance a fortnight, each member' : 'Rent assistance a fortnight', moneyText(r.rent_assistance)],
    ['Rent threshold a fortnight', moneyText(r.rates.rent_threshold)],
    ['Rate A (over threshold)', moneyText(r.rate_a)],
    ['Maximum rate a fortnight', moneyText(r.maximum_rate)],
    ['Provision', r.table_item],
    ['Rates applied', `from ${rentAssistanceDay(r.rates_from)} (${r.period})`],
  ];
  const workingRows = [
    ['Rent threshold a fortnight', 's 1070T', moneyText(r.rates.rent_threshold)],
    ['Rate B a fortnight', 's 1070L(2) and s 1070Q(2)', moneyText(r.rates.rate_b)],
    ['Rate A over threshold', 's 1070L(2) and s 1070Q(2)', r.situation === 'couple_both_receive' ? '37.5 cents per dollar (half of 75%)' : '75 cents per dollar'],
    ['Annual pension addition', 's 1070A(b)', `${annual} a year (26 fortnights)`],
  ];
  return { inputs: rentAssistanceInputsText(input, aud), rows, principal: 0,
    note: 'Services Australia decides whether rent is paid and how much counts; thresholds and rates change on 20 March and 20 September',
    tables: { working: workingRows } };
}
