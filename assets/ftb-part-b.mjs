// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Family Tax Benefit Part B annual rate under Schedule 1 Part 4 of A New Tax System (Family Assistance) Act 1999
// (compilation 124, 1 July 2026) and indexed amounts for 2025-26 and 2026-27: the `ftb-part-b` command of
// ryanduguid/australian-accounting (v2.0.0 at db3ecf5, matching main d6c0f7b).

import { field, flag, money, readFields, refuse, scope, shownCents } from './aa-command.mjs';

export const FTB_PART_B_YEARS = ['2025-26', '2026-27'];

export const FTB_PART_B_RATES = /** @type {const} */ ({
  '2025-26': { standard: ['5040.65', '3518.60'], supplement: '459.90', limit: '120007', freeArea: '6935' },
  '2026-27': { standard: ['5223.15', '3646.35'], supplement: '478.15', limit: '124327', freeArea: '7154' },
});

export const FTB_PART_B_ENERGY = /** @type {const} */ (['73.00', '51.10']);

export const FTB_PART_B_FACTS = /** @type {const} */ ([
  ['whole_year', 'each FTB child was the family\'s FTB child for every day of the year and in its care all the time (no shared care percentage, clauses 31, 31A and 31C)'],
  ['no_parental_leave_pay', 'no parental leave pay was payable to the individual or partner for any day of the year (clause 28C)'],
  ['general_method', 'the Part B rate is worked out under clause 29, not clause 29A (a secondary earner\'s return to paid work)'],
]);

export const FTB_PART_B_SENIOR_SECONDARY = /** @type {const} */ ([
  'senior_secondary',
  'the youngest FTB child, aged 16 or over, is a senior secondary school child (clause 29(3))',
]);

const FTB_FACT_RULES = [
  ...FTB_PART_B_FACTS.map(([key, words]) => [key, words, false]),
  [FTB_PART_B_SENIOR_SECONDARY[0], FTB_PART_B_SENIOR_SECONDARY[1], true],
];

const ALLOWED_FACTS = new Set(FTB_FACT_RULES.map(([key]) => /** @type {string} */ (key)));

/**
 * Parses a fixed decimal rate string into bigint cents.
 * @param {string} text
 */
const toCents = (text) => {
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
};

/**
 * Validates facts against Schedule 1 Part 4 stated scope conditions.
 * @param {unknown} given
 * @param {number} age
 */
function requireFacts(given, age) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) {
    refuse('ftb_part_b.facts_invalid', 'facts must be an object of booleans.');
  }
  const fields = new Map(Object.entries(given));
  const unknown = [...fields.keys()].find((key) => !ALLOWED_FACTS.has(key));
  if (unknown !== undefined) refuse('input.field_unknown', `facts: ${unknown} is not an input of facts`);
  /** @type {string[]} */
  const missing = [];
  for (const [key, words, seniorOnly] of FTB_FACT_RULES) {
    const k = /** @type {string} */ (key);
    const value = fields.get(k);
    if (value !== undefined && typeof value !== 'boolean') refuse('input.flag_invalid', `facts: ${k} must be a boolean.`);
    if ((!seniorOnly || age >= 16) && value !== true) missing.push(/** @type {string} */ (words));
  }
  if (missing.length) {
    refuse('ftb_part_b.facts_not_stated', `Not computed: the worksheet covers only the stated case; not stated: ${missing.join('; ')}.`);
  }
}

/**
 * Reads and checks one Part B call.
 * @param {Record<string, unknown> | null} call
 */
function ftbCase(call) {
  const fields = readFields(call, 'ftb-part-b', [
    ['relationship', 'raw'], ['youngest_child_age', 'raw'], ['adjusted_taxable_income', 'dec'],
    ['partner_adjusted_taxable_income', 'dec'], ['income_support', 'raw'], ['grandparent', 'raw'],
    ['energy_supplement', 'raw'], ['facts', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw'],
  ]);
  const year = /** @type {'2025-26' | '2026-27'} */ (scope(fields, FTB_PART_B_YEARS));
  const relationship = field(fields, 'relationship').value;
  if (relationship !== 'single' && relationship !== 'couple') {
    refuse('ftb_part_b.relationship_invalid', 'relationship must be single or couple.');
  }
  const age = field(fields, 'youngest_child_age').value;
  if (typeof age !== 'number' || !Number.isSafeInteger(age) || age < 0 || age > 18) {
    refuse(
      'ftb_part_b.age_invalid',
      'youngest_child_age must be a whole number from 0 to 18: an FTB child for Part B is under 16, or 16 to 18 in senior secondary school (clause 29(3)).',
    );
  }
  const incomeSupport = flag(field(fields, 'income_support').value, 'income_support');
  const grandparent = flag(field(fields, 'grandparent').value, 'grandparent');
  const energySupplement = flag(field(fields, 'energy_supplement').value, 'energy_supplement');
  requireFacts(field(fields, 'facts').value, age);
  const own = money(field(fields, 'adjusted_taxable_income').dec);
  const partner = money(field(fields, 'partner_adjusted_taxable_income').dec);
  if (relationship === 'single' && partner !== 0n) {
    refuse('ftb_part_b.partner_income_single', 'partner_adjusted_taxable_income must be 0.00 for a single individual.');
  }
  return { year, relationship, age, incomeSupport, grandparent, energySupplement, own, partner };
}

/** The reason Part B is nil, or null when it is payable.
 * @param {ReturnType<typeof ftbCase>} c @param {bigint} higher @param {string} limit */
function nilReason(c, higher, limit) {
  if (c.relationship === 'couple' && c.age >= 13 && !c.grandparent) {
    return "a member of a couple whose youngest FTB child has turned 13, not that child's grandparent or great-grandparent (clause 28D)";
  }
  if (!c.incomeSupport && higher > toCents(limit)) {
    return 'the higher adjusted taxable income is more than the income limit and neither member receives an income support payment (clause 28B; Schedule 3 clause 3(2)(a))';
  }
  return null;
}

/** A couple's rate: the maximum less 1 cent in 5 of the lower income above the free area.
 * @param {bigint} maximumCents @param {bigint} lower @param {string} freeArea */
function coupleRate(maximumCents, lower, freeArea) {
  const freeAreaCents = toCents(freeArea);
  const excess = lower > freeAreaCents ? lower - freeAreaCents : 0n;
  const reduction = (excess + 2n) / 5n;
  return maximumCents > reduction ? maximumCents - reduction : 0n;
}

/**
 * Computes annual Family Tax Benefit Part B matching `ftb-part-b`.
 * @param {Record<string, unknown> | null} call
 */
export function ftbPartB(call) {
  const c = ftbCase(call);
  const { year, relationship, age, own, partner } = c;
  const schedule = FTB_PART_B_RATES[year]; // eslint-disable-line security/detect-object-injection -- year is checked against this module's own list
  const bracket = age < 5 ? 0 : 1;
  const standardRate = schedule.standard[bracket]; // eslint-disable-line security/detect-object-injection -- bracket is 0 or 1
  const energy = c.energySupplement ? FTB_PART_B_ENERGY[bracket] : '0'; // eslint-disable-line security/detect-object-injection -- bracket is 0 or 1
  const maximumCents = toCents(standardRate) + toCents(schedule.supplement) + toCents(energy);
  const higher = own >= partner ? own : partner;
  const lower = own <= partner ? own : partner;
  const nilBecause = nilReason(c, higher, schedule.limit);

  /** @type {{ maximum_rate: string, lower_income?: string, part_b_rate: string }} */
  const amounts = { maximum_rate: shownCents(maximumCents), part_b_rate: '0.00' };
  if (nilBecause === null) {
    if (relationship === 'single') {
      amounts.part_b_rate = shownCents(maximumCents);
    } else {
      amounts.lower_income = shownCents(lower);
      amounts.part_b_rate = shownCents(coupleRate(maximumCents, lower, schedule.freeArea));
    }
  }
  return {
    period: year,
    relationship,
    nil_because: nilBecause,
    amounts,
    rates: {
      standard_rate: standardRate,
      supplement: schedule.supplement,
      energy_supplement: energy,
      income_limit: schedule.limit,
      income_free_area: schedule.freeArea,
    },
  };
}

/**
 * Flattened FTB Part B result for boundary-case assertions and worked examples.
 * @param {Record<string, unknown> | null} call
 */
export function ftbPartBAmounts(call) {
  const r = ftbPartB(call);
  return { ...r.amounts, ...r.rates, nil_because: r.nil_because, period: r.period };
}

/**
 * Extracts engine input from DOM or test form field reader.
 * @param {(name: string) => string} value
 */
export function ftbPartBFormInput(value) {
  const relationship = value('relationship');
  const rawAge = value('age').trim();
  const age = /^-?\d+(\.\d+)?$/.test(rawAge) ? Number(rawAge) : rawAge; // eslint-disable-line security/detect-unsafe-regex -- anchored, with no repetition over overlapping characters: linear
  const ageNum = typeof age === 'number' && Number.isSafeInteger(age) ? age : 0;
  return {
    relationship,
    youngest_child_age: age,
    adjusted_taxable_income: value('income'),
    partner_adjusted_taxable_income: relationship === 'couple' ? value('partner-income') : '0.00',
    income_support: value('income-support') === 'yes',
    grandparent: value('grandparent') === 'yes',
    energy_supplement: value('energy-supplement') === 'yes',
    facts: {
      whole_year: value('whole-year') === 'yes',
      no_parental_leave_pay: value('no-plp') === 'yes',
      general_method: value('general-method') === 'yes',
      ...(ageNum >= 16 ? { senior_secondary: value('senior-secondary') === 'yes' } : {}),
    },
    year: value('year'),
    scope_confirmed: true,
  };
}

/**
 * Formats an FTB Part B input summary sentence.
 * @param {ReturnType<typeof ftbPartBFormInput>} x
 * @param {(value: number) => string} aud
 */
export function ftbPartBInputsText(x, aud) {
  const who = x.relationship === 'couple'
    ? `couple, adjusted taxable income ${aud(Number(x.adjusted_taxable_income))} and partner ${aud(Number(x.partner_adjusted_taxable_income))}`
    : `single, adjusted taxable income ${aud(Number(x.adjusted_taxable_income))}`;
  const flags = [
    x.income_support ? 'income support' : 'no income support',
    x.grandparent ? 'grandparent' : 'not grandparent',
  ];
  if (x.energy_supplement) flags.push('energy supplement');
  return `${x.year}; youngest FTB child age ${x.youngest_child_age}; ${who}; ${flags.join(', ')}`;
}

/**
 * Renders rows and working table for the FTB Part B calculator page.
 * @param {(name: string) => string} value
 * @param {(value: number) => string} aud
 */
export function ftbPartBResult(value, aud) {
  const input = ftbPartBFormInput(value);
  const r = ftbPartB(input);
  /** @param {string} text */
  const rateNum = (text) => aud(Number(text));
  const rows = [
    ['Annual FTB Part B rate', rateNum(r.amounts.part_b_rate)],
    ['Maximum rate (with supplement)', rateNum(r.amounts.maximum_rate)],
    ['Standard rate', rateNum(r.rates.standard_rate)],
    ['FTB Part B supplement', rateNum(r.rates.supplement)],
    ['Energy supplement', rateNum(r.rates.energy_supplement)],
  ];
  if (r.amounts.lower_income !== undefined) {
    rows.push(['Lower earner adjusted taxable income', rateNum(r.amounts.lower_income)]);
    const excess = toCents(r.amounts.lower_income) - toCents(r.rates.income_free_area);
    rows.push(['Income test reduction (20%)', aud(Number(shownCents(excess > 0n ? (excess + 2n) / 5n : 0n)))]);
  }
  const working = [
    ['Standard rate', rateNum(r.rates.standard_rate), 'Schedule 1 clause 30'],
    ['FTB Part B supplement', rateNum(r.rates.supplement), 'Schedule 1 clause 31A'],
    ['Energy supplement', rateNum(r.rates.energy_supplement), 'Schedule 1 clause 31B'],
    ['Primary earner income limit', rateNum(r.rates.income_limit), 'Schedule 1 clause 28B'],
    ['Secondary earner free area', rateNum(r.rates.income_free_area), 'Schedule 1 clause 33'],
  ];
  if (r.nil_because) {
    rows.push(['Why the rate is nil', r.nil_because]);
  }
  return {
    inputs: ftbPartBInputsText(input, aud),
    rows,
    principal: 0,
    note: 'Services Australia reconciles family tax benefit after the year on lodged incomes; the FTB Part B supplement is paid only after reconciliation',
    tables: { working },
  };
}
