// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// First Home Guarantee and Family Home Guarantee, for a guarantee issued from 1 October 2025: the `home-guarantee`
// command of ryanduguid/australian-accounting (main at 1c62498) ported line for line, with its inputs, conditions and
// refusal codes in the order the command checks them. The command reads the Housing Australia Investment Mandate
// Direction 2018 (F2018L00994, compilation 20 of 7 February 2026 and compilation 22 of 18 July 2026) s 4A and Part 5A ss
// 29C, 29D, 29F, 29I, 29IB, 44 and 46 on 26 November 2026. The command refuses a day after 26 November 2026, the day it
// read them; compilations 23 and 24, from 27 and 28 November 2026, left section 4A and Part 5A unchanged (read 29 December
// 2026), so the page takes any day from 1 October 2025 to 30 June 2027 within the financial year.

import { field, longDay as day, money, parseDate, readFields, refuse, scope, shownCents } from './aa-command.mjs';

export const HOME_GUARANTEE_YEARS = ['2025-26', '2026-27'];
export const HOME_GUARANTEE_STREAMS = /** @type {const} */ (['first_home', 'family_home']);

const FIRST = '2025-10-01';
const SPLIT = '2026-07-01';

/**
 * Section 29F(1) price caps: [code, area as the page shows it, cap from 1 October 2025, cap from 1 July 2026],
 * 0n where the area is not an item on that day. The command's area text has an em dash where these have a colon.
 */
export const HOME_GUARANTEE_AREAS = /** @type {const} */ ([
  ['nsw_capital_regional', 'New South Wales: capital city and regional centre', 1500000n, 1500000n],
  ['nsw_other', 'New South Wales: other', 800000n, 800000n],
  ['vic_capital_regional', 'Victoria: capital city and regional centre', 950000n, 950000n],
  ['vic_other', 'Victoria: other', 650000n, 650000n],
  ['qld_capital_regional', 'Queensland: capital city and regional centre', 1000000n, 1000000n],
  ['qld_other', 'Queensland: other', 700000n, 700000n],
  ['wa_capital', 'Western Australia: capital city', 850000n, 850000n],
  ['wa_other', 'Western Australia: other', 600000n, 600000n],
  ['sa_capital', 'South Australia: capital city', 900000n, 900000n],
  ['sa_other', 'South Australia: other', 500000n, 500000n],
  ['tas_capital', 'Tasmania: capital city', 700000n, 700000n],
  ['tas_other', 'Tasmania: other', 550000n, 550000n],
  ['act', 'Australian Capital Territory', 1000000n, 1000000n],
  ['nt', 'Northern Territory', 600000n, 0n],
  ['nt_capital', 'Northern Territory: capital city', 0n, 750000n],
  ['nt_other', 'Northern Territory: other', 0n, 600000n],
  ['jervis_bay_norfolk', 'Jervis Bay Territory and Norfolk Island', 550000n, 550000n],
  ['christmas_cocos', 'Christmas Island and Cocos (Keeling) Islands', 400000n, 400000n],
]);

export const HOME_GUARANTEE_FIRST_FACTS = /** @type {const} */ ([
  ['no_property_10_years', 'no borrower has held a freehold interest in real property in Australia, or a relevant interest in land, in the last 10 years (s 29D(1)(a))'],
  ['adult_citizen_or_resident', 'each borrower is at least 18 and an Australian citizen or permanent resident (s 29D(1)(b))'],
]);

export const HOME_GUARANTEE_FAMILY_FACTS = /** @type {const} */ ([
  ['single_with_dependant', 'the borrower is single and a parent or legal guardian of at least one dependent child (s 29D(3)(d), (e), (3A)(e), (f))'],
  ['property_interest_allowed', 'the borrower holds no freehold interest in Australia, or will not within 4 weeks, or is buying out the property the loan is for (s 29D(3)(a), (3A)(a))'],
  ['no_relevant_interest', 'the borrower holds no relevant interest in land (s 29D(3)(aa), (3A)(b))'],
  ['adult_citizen_or_resident', 'the borrower is at least 18 and an Australian citizen or permanent resident (s 29D(3)(b), (3A)(c))'],
]);

export const HOME_GUARANTEE_LOAN_FACTS = /** @type {const} */ ([
  ['eligible_lender', 'the loan is made by an eligible lender (s 29C(2)(a))'],
  ['owner_occupied', 'the property is to be owner-occupied (s 29C(2)(h))'],
  ['principal_and_interest', 'the loan requires scheduled repayments of principal for its full term, apart from interest-only during construction (s 29C(2)(j), (3)(a))'],
  ['term_30_years', 'the loan term is no more than 30 years after any construction (s 29C(2)(k), (3)(b))'],
]);

/** The stream: First Home Guarantee or Family Home Guarantee. @param {unknown} given */
function readStream(given) {
  if (given === 'first_home') return false;
  if (given === 'family_home') return true;
  return refuse('home_guarantee.stream_invalid', 'stream must be first_home or family_home.');
}

/** The issue date inside the year and from 1 October 2025. @param {unknown} given @param {string} year */
function issueDate(given, year) {
  const start = Number(year.slice(0, 4));
  const [first, last] = [`${start}-07-01`, `${start + 1}-06-30`];
  const day = typeof given === 'string' && parseDate(given) !== null ? given : null;
  if (day !== null && first <= day && day <= last) {
    if (day >= FIRST) return day;
    refuse('home_guarantee.date_uncovered',
      'Not computed: issue_date must be from 1 October 2025, when the current caps began, to 30 June 2027.');
  }
  return refuse('home_guarantee.date_invalid', `issue_date must be a YYYY-MM-DD date in ${year}.`);
}

/** The area's price cap in whole dollars on `date`. @param {unknown} given @param {string} date */
function readCap(given, date) {
  const later = date >= SPLIT;
  const found = HOME_GUARANTEE_AREAS.find(([code]) => code === given);
  if (found) {
    const cap = later ? found[3] : found[2];
    if (cap > 0n) return /** @type {const} */ ([found[0], found[1], cap]);
    refuse('home_guarantee.area_invalid',
      'The Northern Territory is one item (nt) for a guarantee issued before 1 July 2026 and 2 (nt_capital, nt_other) from that day (s 29F(1) items 14 and 14A).');
  }
  return refuse('home_guarantee.area_invalid',
    `area must be one of ${HOME_GUARANTEE_AREAS.map(([code]) => code).join(', ')}.`);
}

/** A whole number of borrowers of at least 1. @param {unknown} given */
function readBorrowers(given) {
  if (typeof given === 'number' && Number.isSafeInteger(given) && given >= 1) return given;
  return refuse('home_guarantee.borrowers_invalid', 'borrowers must be a whole number of at least 1.');
}

/** The facts needed for the chosen stream. @param {boolean} family */
const neededFacts = (family) => [...(family ? HOME_GUARANTEE_FAMILY_FACTS : HOME_GUARANTEE_FIRST_FACTS), ...HOME_GUARANTEE_LOAN_FACTS];

/** Every eligibility fact stated true, refusing an unknown key or non-boolean. @param {unknown} given @param {boolean} family */
function readFacts(given, family) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) {
    refuse('home_guarantee.facts_invalid', 'facts must be an object of booleans.');
  }
  const needed = neededFacts(family);
  const keys = new Set(needed.map(([key]) => String(key)));
  const unknown = Object.keys(given).find((key) => !keys.has(key));
  if (unknown !== undefined) refuse('input.field_unknown', `facts: ${unknown} is not an input of facts`);
  const stated = new Map(Object.entries(given));
  const missing = [];
  for (const [key, words] of needed) {
    const value = stated.get(key);
    if (value === undefined || value === false) missing.push(words);
    else if (value !== true) refuse('input.flag_invalid', `facts: ${key} must be a boolean.`);
  }
  if (missing.length) {
    refuse('home_guarantee.facts_not_stated',
      `Not computed: the guarantee needs every eligibility fact stated; not stated: ${missing.join('; ')}.`);
  }
}

/**
 * Unrounded ratio test against (80, top]: before 1 July 2026 'between' does not settle exact endpoints.
 * @param {bigint} loan @param {bigint} value @param {bigint} top @param {boolean} later
 */
function ratioBand(loan, value, top, later) {
  const scaled = loan * 100n;
  const at80 = scaled === 80n * value;
  const atTop = scaled === top * value;
  if ((at80 || atTop) && !later) {
    const end = at80 ? 80 : top;
    refuse('home_guarantee.ratio_boundary',
      `Not computed: before 1 July 2026 s 29C(2)(i) and (2B)(c) required a ratio 'between' 80 and ${top} per cent, which does not settle a ratio of exactly ${end}.`);
  }
  return scaled > 80n * value && scaled <= top * value;
}

/** @typedef {{condition: string, provision: string, met: boolean}} Condition */
/**
 * @typedef {{year: string, stream: 'first_home' | 'family_home', area: string, area_code: string, issue_date: string,
 *   price_cap: string, deposit: string, loan_to_value_ratio: string, eligible: boolean, conditions_not_met: string[],
 *   conditions: Condition[]}} HomeGuaranteeResult
 */

/** Housing Australia Investment Mandate Direction 2018 ss 29C, 29D and 29F: price cap, loan-to-value and borrower tests,
 * from the command's call. @param {Record<string, unknown>} call @returns {HomeGuaranteeResult} */
export function homeGuarantee(call) {
  const fields = readFields(call, 'home-guarantee', [['stream', 'raw'], ['area', 'raw'], ['issue_date', 'raw'],
    ['property_value', 'dec'], ['loan_amount', 'dec'], ['borrowers', 'raw'], ['facts', 'raw'], ['year', 'raw'],
    ['scope_confirmed', 'raw']]);
  const year = scope(fields, HOME_GUARANTEE_YEARS);
  const family = readStream(field(fields, 'stream').value);
  const date = issueDate(field(fields, 'issue_date').value, year);
  const [code, area, limit] = readCap(field(fields, 'area').value, date);
  const value = money(field(fields, 'property_value').dec);
  const loan = money(field(fields, 'loan_amount').dec);
  if (value <= 0n) refuse('home_guarantee.value_invalid', 'property_value must be above 0.');
  const borrowers = readBorrowers(field(fields, 'borrowers').value);
  readFacts(field(fields, 'facts').value, family);
  const top = family ? 98n : 95n;
  const inBand = ratioBand(loan, value, top, date >= SPLIT);
  const lvrHundredths = (2n * loan * 10000n + value) / (2n * value);
  const ratio = `${lvrHundredths / 100n}.${String(lvrHundredths % 100n).padStart(2, '0')}`;
  const borrowerRule = family ? 's 29C(2B)(a): a single borrower' : 's 29C(2)(b): no more than 2 borrowers';
  const ratioRule = family
    ? 's 29C(2B)(c): a loan-to-value ratio above 80% and no more than 98%'
    : 's 29C(2)(i): a loan-to-value ratio above 80% and no more than 95%';
  /** @type {Condition[]} */
  const conditions = [
    { condition: 'price_within_cap', provision: "s 29C(2)(g) and s 29F(1): the property's value does not exceed the area's price cap",
      met: value <= limit * 100n },
    { condition: 'loan_to_value_ratio', provision: ratioRule, met: inBand },
    { condition: 'borrowers', provision: borrowerRule, met: borrowers <= (family ? 1 : 2) },
  ];
  return {
    year, stream: family ? 'family_home' : 'first_home', area: area.replace(': ', '\u2014'), area_code: code,
    issue_date: date, price_cap: shownCents(limit * 100n), deposit: shownCents(value - loan),
    loan_to_value_ratio: ratio, eligible: conditions.every((c) => c.met),
    conditions_not_met: conditions.filter((c) => !c.met).map((c) => c.condition), conditions,
  };
}

const STREAMS = { first_home: 'First Home Guarantee', family_home: 'Family Home Guarantee' };

/** The command's call from the page's form. @param {(name: string) => string} value */
export function homeGuaranteeFormInput(value) {
  const stream = value('stream');
  const needed = neededFacts(stream === 'family_home');
  return {
    stream, area: value('area'), issue_date: value('date'), property_value: value('value'), loan_amount: value('loan'),
    borrowers: Number(value('borrowers')),
    facts: Object.fromEntries(needed.map(([key]) => [key, value(`fact-${key.replaceAll('_', '-')}`) === 'yes'])),
    year: value('year'), scope_confirmed: true,
  };
}

/** How the page writes the input. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function homeGuaranteeInputsText(x, aud) {
  const stream = STREAMS[/** @type {keyof typeof STREAMS} */ (x.stream)] ?? x.stream;
  const area = HOME_GUARANTEE_AREAS.find(([c]) => c === x.area)?.[1] ?? x.area;
  return `${x.year} ${stream}; ${area}, property value ${aud(Number(x.property_value))}, loan ${aud(Number(x.loan_amount))}, `
    + `${x.borrowers} ${x.borrowers === 1 ? 'borrower' : 'borrowers'}, issued ${day(x.issue_date)}`;
}

/** The refusals the form can reach, in the page's words with the field to mark. @param {{year: string, area: string}} input */
const pageRefusals = ({ year, area }) => new Map([
  ['home_guarantee.date_invalid', { field: 'date',
    message: `Enter a day Housing Australia approved the guarantee in the ${year} financial year, or choose the financial year it is in.` }],
  ['home_guarantee.area_invalid', { field: 'area', message: `${area === 'nt' ? 'Choose the Northern Territory’s capital city or other area for a guarantee approved from'
    : 'Choose ‘Northern Territory (before 1 July 2026)’ for a guarantee approved before'} 1 July 2026 (s 29F(1) items 14 and 14A).` }],
]);

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function homeGuaranteeResult(value, aud) {
  const input = homeGuaranteeFormInput(value);
  let r;
  try {
    r = homeGuarantee(input);
  } catch (error) {
    const refused = /** @type {Error & { code: string }} */ (error);
    throw Object.assign(refused, pageRefusals(input).get(refused.code));
  }
  /** @type {[string, string][]} */
  const rows = [
    ['Loan-to-value ratio', `${r.loan_to_value_ratio}%`],
    ['Eligible on these figures', r.eligible ? 'Yes' : 'No'],
    ['Deposit', aud(Number(r.deposit))],
    ['Price cap for the area', aud(Number(r.price_cap))],
    ['Conditions not met', r.conditions_not_met.length ? r.conditions_not_met.map((c) => c.replaceAll('_', ' ')).join('; ') : 'None'],
  ];
  return {
    inputs: homeGuaranteeInputsText(input, aud), rows, principal: 0,
    note: 'Housing Australia and the lender decide each guarantee; the price cap tests the property value, and Housing Australia also tests the purchase price',
    tables: { conditions: r.conditions.map((c) => [c.provision, c.met ? 'Met' : 'Not met']) },
  };
}
