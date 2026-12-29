// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Help to Buy, for an application in 2025-26 or 2026-27: the `help-to-buy` command of ryanduguid/australian-accounting
// (main at 5ede8c7) ported line for line, with its inputs, conditions and refusal codes in the order the command checks
// them. The command reads the Help to Buy Act 2024 (compilation 1, 21 February 2025) and the Help to Buy Program
// Directions 2025 (F2025L00682, as made) ss 7, 8, 16, 17, 19, 21 and 25 on 26 November 2026, and Housing Australia's
// indexed 2026-27 income thresholds; all were reread on 29 November 2026. The command refuses an application day after
// 26 November 2026, the day it read them; on 29 November the Directions were unamended and the thresholds were published
// for 1 July 2026 to 30 June 2027, so the page takes any day of 2025-26 or 2026-27 and states that check instead.

import { field, flag, longDay as day, money, parseDate, readFields, refuse, scope } from './aa-command.mjs';
import { fieldError } from './money.mjs';

export const HELP_TO_BUY_YEARS = ['2025-26', '2026-27'];

/** Program Directions s 7 price caps: [code, area as the page shows it, cap in dollars]. The command's area text has an
 * em dash where these have a colon. */
export const HELP_TO_BUY_AREAS = /** @type {const} */ ([
  ['nsw_capital_regional', 'New South Wales: capital city and regional centre', 1300000n],
  ['nsw_other', 'New South Wales: other', 800000n],
  ['vic_capital_regional', 'Victoria: capital city and regional centre', 950000n],
  ['vic_other', 'Victoria: other', 650000n],
  ['qld_capital_regional', 'Queensland: capital city and regional centre', 1000000n],
  ['qld_other', 'Queensland: other', 700000n],
  ['wa_capital', 'Western Australia: capital city', 850000n],
  ['wa_other', 'Western Australia: other', 600000n],
  ['sa_capital', 'South Australia: capital city', 900000n],
  ['sa_other', 'South Australia: other', 500000n],
  ['tas_capital', 'Tasmania: capital city', 700000n],
  ['tas_other', 'Tasmania: other', 550000n],
  ['act', 'Australian Capital Territory', 1000000n],
  ['nt', 'Northern Territory', 600000n],
  ['jervis_bay_norfolk', 'Jervis Bay Territory and Norfolk Island', 550000n],
  ['christmas_cocos', 'Christmas Island and Cocos (Keeling) Islands', 400000n],
]);

/** Program Directions s 8 thresholds as indexed under s 9, in dollars: year, single, joint;
 * 2025-26 holds the unindexed amounts. */
const THRESHOLDS = /** @type {const} */ ([['2025-26', 100000n, 160000n], ['2026-27', 103000n, 165000n]]);

/** The eligibility facts the command needs stated, in its order. */
export const HELP_TO_BUY_FACTS = /** @type {const} */ ([
  ['citizen', 'every applicant is an Australian citizen aged at least 18 (s 17(a))'],
  ['financial_capacity', 'Housing Australia believes the applicants could not likely buy the property without the arrangement (s 20)'],
  ['principal_residence', "the property will be the applicants' principal place of residence (s 17(c), Sch 1 cl 1.3)"],
  ['no_other_assistance', 'no applicant receives a Commonwealth home buyer guarantee, a shared equity scheme or a State or Territory home ownership loan or guarantee (s 17(d))'],
  ['no_property_interest', 'no applicant holds a disqualifying property interest, or s 18 applies (s 17(e))'],
  ['costs_covered', 'the applicants will cover all other costs of the purchase (s 17(f)(ii))'],
  ['sole_owners', 'the applicants will be the only registered owners on settlement (s 17(g))'],
  ['participating_jurisdiction', 'the property is in a participating State or a Territory (Act s 10)'],
]);

const CAP = 'Program Directions s 21(b) and s 7: the purchase price does not exceed the area\'s price cap';
const LIMITS = 's 16(1): 5% to 30% of the purchase price for an existing dwelling, 5% to 40% for a new home';
const TWENTY = 's 16(2): the contribution and deposit together at least 20% of the lender\'s valuation';
const DEPOSIT = 's 17(f)(i): a deposit of at least 2% of the purchase price';
const INCOME = 's 19: taxable income on the latest notice of assessment (combined for joint applicants) no more than the threshold for the financial year of application';

/** Cents as the command's amount text, such as 210000.00. @param {bigint} cents */
const text = (cents) => `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;

/** Whole dollars from `least` to $1,000,000,000, in cents. @param {import('./aa-command.mjs').Field} given
 * @param {string} name @param {bigint} least */
function dollars(given, name, least) {
  const cents = money(given.dec);
  if (cents % 100n !== 0n) refuse('input.amount_not_whole_dollars', `Supply established whole-dollar ${name}.`);
  if (cents < least * 100n || cents > 100000000000n) {
    refuse('help_to_buy.value_invalid', `${name} must be whole dollars from ${least} to 1,000,000,000.`);
  }
  return cents;
}

/** A percentage above 0 and at most 100 with at most 2 places, in hundredths of a per cent, with the text the command
 * gives back for it. @param {import('./aa-command.mjs').Field} given @returns {[bigint, string]} */
function percentage(given) {
  const hundredths = money(given.dec);
  if (hundredths <= 0n || hundredths > 10000n) {
    refuse('help_to_buy.percentage_invalid', 'agreed_percentage must be a percentage above 0 and at most 100.');
  }
  // The decimal as the command writes it back: its own number of places, without leading zeros.
  const dec = /** @type {{coefficient: bigint, exponent: number}} */ (given.dec);
  const digits = String(dec.coefficient).padStart(1 - dec.exponent, '0');
  return [hundredths, dec.exponent ? `${digits.slice(0, dec.exponent)}.${digits.slice(dec.exponent)}` : digits];
}

/** The application date inside the year. @param {unknown} given @param {string} year */
function applicationDate(given, year) {
  const start = Number(year.slice(0, 4));
  const [first, last] = [`${start}-07-01`, `${start + 1}-06-30`];
  const day = typeof given === 'string' && parseDate(given) !== null ? given : null;
  if (day !== null && first <= day && day <= last) return day;
  return refuse('help_to_buy.date_invalid', `application_date must be a YYYY-MM-DD date in ${year}.`);
}

/** Every eligibility fact stated true, refusing an unknown key or a value that is not a boolean. @param {unknown} given */
function facts(given) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) refuse('help_to_buy.facts_invalid', 'facts must be an object of booleans.');
  const keys = HELP_TO_BUY_FACTS.map(([key]) => key);
  const unknown = Object.keys(given).find((key) => !keys.includes(/** @type {any} */ (key)));
  if (unknown !== undefined) refuse('input.field_unknown', `facts: ${unknown} is not an input of facts`);
  const stated = new Map(Object.entries(given));
  const missing = [];
  for (const [key, words] of HELP_TO_BUY_FACTS) {
    const value = stated.get(key);
    if (value === undefined || value === false) missing.push(words);
    else if (value !== true) refuse('input.flag_invalid', `facts: ${key} must be a boolean.`);
  }
  if (missing.length) refuse('help_to_buy.facts_not_stated', `Not computed: the arrangement needs every eligibility fact stated; not stated: ${missing.join('; ')}.`);
}

/** @typedef {{condition: string, provision: string, met: boolean}} Condition */
/**
 * @typedef {{year: string, area: string, area_code: string, property: 'new' | 'existing',
 *   applicants: 'single' | 'single_parent' | 'joint', application_date: string, price_cap: string, contribution: string,
 *   minimum_contribution: string, minimum_deposit: string, income_threshold: string, share_percentage: string,
 *   share_percentage_if_increased: string | null, eligible: boolean, conditions_not_met: string[],
 *   conditions: Condition[]}} HelpToBuyResult
 */

/** Help to Buy Program Directions ss 16, 17, 19, 21 and 25: the Commonwealth's contribution and each entry condition,
 * from the command's call. @param {Record<string, unknown>} call @returns {HelpToBuyResult} */
export function helpToBuy(call) {
  const fields = readFields(call, 'help-to-buy', [['area', 'raw'], ['property', 'raw'], ['purchase_price', 'dec'],
    ['agreed_percentage', 'dec'], ['deposit', 'dec'], ['lender_valuation', 'dec'], ['applicants', 'raw'], ['taxable_income', 'dec'],
    ['application_date', 'raw'], ['facts', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
  const year = scope(fields, HELP_TO_BUY_YEARS);
  const code = field(fields, 'area').value;
  const area = HELP_TO_BUY_AREAS.find(([c]) => c === code);
  if (!area) refuse('help_to_buy.area_invalid', `area must be one of ${HELP_TO_BUY_AREAS.map(([c]) => c).join(', ')}.`);
  const property = field(fields, 'property').value;
  if (property !== 'new' && property !== 'existing') refuse('help_to_buy.property_invalid', 'property must be new or existing.');
  const price = dollars(field(fields, 'purchase_price'), 'purchase_price', 1n);
  const [agreed, share] = percentage(field(fields, 'agreed_percentage'));
  const deposit = dollars(field(fields, 'deposit'), 'deposit', 0n);
  const valuation = dollars(field(fields, 'lender_valuation'), 'lender_valuation', 1n);
  const applicants = field(fields, 'applicants').value;
  if (applicants !== 'single' && applicants !== 'single_parent' && applicants !== 'joint') {
    refuse('help_to_buy.applicants_invalid', 'applicants must be single, single_parent or joint.');
  }
  const income = dollars(field(fields, 'taxable_income'), 'taxable_income', 0n);
  const date = applicationDate(field(fields, 'application_date').value, year);
  facts(field(fields, 'facts').value);
  // s 16: the agreed percentage of the purchase price, to the cent, half up.
  const contribution = (price * agreed + 5000n) / 10000n;
  if (deposit + contribution > price) {
    refuse('help_to_buy.deposit_exceeds_price', 'deposit and the Commonwealth\'s contribution together cannot be more than purchase_price.');
  }
  const most = property === 'new' ? 4000n : 3000n;
  const fifth = valuation / 5n;
  const minimum = fifth > deposit ? fifth - deposit : 0n;
  const minDeposit = price / 50n;
  // s 25(3) item 1: with a valuation below the price, Housing Australia may increase the share to one worth the
  // contribution at settlement, in hundredths of a per cent, half up.
  const increased = valuation < price ? (2n * contribution * 10000n + valuation) / (2n * valuation) : null;
  // scope() admits only the years THRESHOLDS lists.
  const [, single, joint] = /** @type {typeof THRESHOLDS[number]} */ (THRESHOLDS.find(([y]) => y === year));
  const limit = applicants === 'single' ? single : joint;
  const conditions = [
    { condition: 'price_within_cap', provision: CAP, met: price <= area[2] * 100n },
    { condition: 'percentage_within_limits', provision: LIMITS, met: agreed >= 500n && agreed <= most },
    { condition: 'deposit_with_contribution_20_percent', provision: TWENTY, met: contribution >= minimum },
    { condition: 'deposit_at_least_2_percent', provision: DEPOSIT, met: deposit >= minDeposit },
    { condition: 'income_test', provision: INCOME, met: income <= limit * 100n },
  ];
  return { year, area: area[1].replace(': ', '\u2014'), area_code: area[0], property, applicants, application_date: date, price_cap: text(area[2] * 100n),
    contribution: text(contribution), minimum_contribution: text(minimum), minimum_deposit: text(minDeposit),
    income_threshold: text(limit * 100n), share_percentage: share,
    share_percentage_if_increased: increased === null ? null : text(increased), eligible: conditions.every((c) => c.met),
    conditions_not_met: conditions.filter((c) => !c.met).map((c) => c.condition), conditions };
}

const APPLICANTS = { single: 'single applicant', single_parent: 'single parent', joint: 'joint applicants' };

/** The form's name for a fact. @param {string} key */
const factField = (key) => `fact-${key.replaceAll('_', '-')}`;

/** Refuses a fact answered No in the page's words, marking the first. The command takes a No and a blank alike as not
 * stated, which suits only the blank. @param {(name: string) => string} value */
function refuseNo(value) {
  const no = HELP_TO_BUY_FACTS.filter(([key]) => value(factField(key)) === 'no');
  if (!no.length) return;
  // Financial capacity is Housing Australia's belief (s 20), so a No leaves it not established.
  const said = (/** @type {string} */ how, /** @type {typeof no} */ facts) => (facts.length
    ? ` ${how} on the answers given: ${facts.map(([, words]) => words).join('; ')}.` : '');
  throw fieldError(`Not computed: the arrangement needs every condition met.${said('Not met', no.filter(([key]) => key !== 'financial_capacity'))}`
    + said('Not established', no.filter(([key]) => key === 'financial_capacity')), factField(no[0][0]));
}

/** The command's call from the page's form. @param {(name: string) => string} value */
export function helpToBuyFormInput(value) {
  refuseNo(value);
  return { area: value('area'), property: value('property'), purchase_price: value('price'), agreed_percentage: value('share'),
    deposit: value('deposit'), lender_valuation: value('valuation'), applicants: value('applicants'), taxable_income: value('income'),
    application_date: value('date'),
    facts: Object.fromEntries(HELP_TO_BUY_FACTS.map(([key]) => [key, value(factField(key)) === 'yes'])),
    year: value('year'), scope_confirmed: true };
}

/** How the page writes the input. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function helpToBuyInputsText(x, aud) {
  const area = HELP_TO_BUY_AREAS.find(([c]) => c === x.area)?.[1] ?? x.area;
  return `${x.year} ${APPLICANTS[/** @type {keyof typeof APPLICANTS} */ (x.applicants)] ?? x.applicants}; ${x.property} home in ${area}, `
    + `price ${aud(Number(x.purchase_price))}, lender’s valuation ${aud(Number(x.lender_valuation))}, deposit ${aud(Number(x.deposit))}, `
    + `agreed share ${x.agreed_percentage}%, taxable income ${aud(Number(x.taxable_income))}, applied ${day(x.application_date)}`;
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function helpToBuyResult(value, aud) {
  const input = helpToBuyFormInput(value);
  const r = helpToBuy(input);
  /** @type {[string, string][]} */
  const rows = [['Commonwealth contribution', aud(Number(r.contribution))], ['Eligible on these figures', r.eligible ? 'Yes' : 'No'],
    ['Price cap for the area', aud(Number(r.price_cap))], ['Least contribution for 20% with the deposit', aud(Number(r.minimum_contribution))],
    ['Least deposit (2% of the price)', aud(Number(r.minimum_deposit))], ['Income threshold', aud(Number(r.income_threshold))]];
  if (r.share_percentage_if_increased !== null) rows.push(['Share Housing Australia may set at settlement', `${r.share_percentage_if_increased}%`]);
  rows.push(['Conditions not met', r.conditions_not_met.length ? r.conditions_not_met.map((c) => c.replaceAll('_', ' ')).join('; ') : 'None']);
  return { inputs: helpToBuyInputsText(input, aud), rows, principal: 0,
    note: 'Housing Australia decides the agreed percentage, financial capacity and any share increase; the calculator works only the stated figures',
    tables: { conditions: r.conditions.map((c) => [c.provision, c.met ? 'Met' : 'Not met']) } };
}
