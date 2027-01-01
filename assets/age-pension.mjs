// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The age pension rate a fortnight under Pension Rate Calculator A (Social Security Act 1991 s 1064, compilation 234
// of 20 September 2026): the `age-pension` command of ryanduguid/australian-accounting (main at 415d87b,
// packages/australian-tax-calculators/src/engine/age_pension.rs) ported line for line, with its inputs, refusal codes
// and the order it checks them, in the command's 40-digit decimal context (withholding-decimal.mjs). The amounts are
// the DSS Social Security Guide's (5.1.8.10, 5.2.2.10, 5.2.8.10, 5.1.9.10, 4.4.1.10 and 4.10.3) and Services Australia's, reread on 30
// November 2026, for each day from 20 September 2025 to 19 March 2027. A rate those tests leave above nil is at least the
// minimum daily rate of s 43(5AA) and (5AB) of the Social Security (Administration) Act 1999 (compilation 164 of 19 September
// 2026, read 22 December 2026; compilations 162 and 163, in force from 20 September 2025, have the same s 43). The command
// also gives the disability support pension and carer payment rates through this calculator; their own facts differ, so
// the page works the age pension.

import { field, flag, longDay as agePensionDay, money, parseDate, readFields, refuse, scope } from './aa-command.mjs';
import { add, cents, cmp, dec, div, down, int, max, mul, q, sub } from './withholding-decimal.mjs';

export const AGE_PENSION_YEARS = ['2025-26', '2026-27'];
export const AGE_PENSION_FIRST = '2025-09-20';
export const AGE_PENSION_LAST = '2027-03-19';

/** The facts every case needs, then the one a couple needs: [key, what it states]. */
export const AGE_PENSION_FACTS = /** @type {const} */ ([
  ['in_australia', 'the person resides in Australia and is in Australia, or has been temporarily absent for no more than 6 weeks (SS Guide 5.1.8.10: the energy supplement and pension supplement are in the maximum rate)'],
  ['not_blind', 'the person is not permanently blind (Pension Rate Calculator A, s 1064, not B)'],
  ['not_transitional', 'the person is not paid a transitional rate (Schedule 1A clause 146)'],
  ['no_rent_assistance', 'the person receives no rent assistance (step 3 of the method statement)'],
  ['partner_pensioner', 'the partner also receives age pension and the couple are not illness separated, in respite care or apart because the partner is imprisoned'],
]);

/** The circumstances stated true or false: [key, what it is, the key whose truth makes it an input, why the command
 * does not work it when true]. */
export const AGE_PENSION_CIRCUMSTANCES = /** @type {const} */ ([
  ['underage_de_facto', 'underage_de_facto: the person is in a de facto relationship in which either is under the age of consent (s 1064(4))', null,
    's 1064(4) limits the rate to the one payable were the other person the partner, which needs that person\'s income and assets'],
  ['advance_deduction', 'advance_deduction: a special employment advance deduction (Part 3.16B) or advance payment deduction (Part 3.16A) applies', null,
    's 1064-A1 step 12(a) and (b) subtract the advance deductions, whose amounts Services Australia sets'],
  ['armed_services_payment', 'armed_services_payment: the person is an armed services widow or widower receiving a Veterans\' Entitlements Act Part II or IV pension at a rate under s 30(1), or the MRCA s 234(1)(b) weekly amount or s 236(5) lump sum (s 1064(5) to (7))', null, null],
  ['rate_before_november_1986', 'rate_before_november_1986: an armed services widow (s 1064(5)(c); not a widower under (6)) has received that pension continuously since before 1 November 1986 and was then receiving a pension of the same type at a rate above $3,247.40 a year (s 1064(5)(c))',
    'armed_services_payment', 's 1064(5)(c) limits the rate to the one received immediately before 1 November 1986'],
  ['remote_area', 'remote_area: the person\'s usual place of residence is in the remote area and the person is physically present there (s 14, s 1064-H1)', null, null],
  ['remote_area_child', 'remote_area_child: the person has an FTB child or regular care child, counting a partner\'s under s 1064-H5 to H7', 'remote_area',
    's 1064-H2 adds an additional remote area allowance for each FTB child and regular care child'],
  ['pension_supplement_election', 'pension_supplement_election: an election under s 1061VA(1) to receive the minimum pension supplement amount quarterly is in force (s 1064-BA2); it makes the energy supplement quarterly too (s 915)', null, null],
  ['quarterly_energy_supplement', 'quarterly_energy_supplement: quarterly energy supplement is payable to the person (s 1064-C2)', null, null],
]);

/** The amounts indexed on 20 March and 20 September (SS Guide 5.1.8.10; MBR 5.2.2.10, pension supplement 5.2.8.10, deeming 4.4.1.10), each from its day to
 * the next and the last to AGE_PENSION_LAST: [from, MBR a year [single, partnered each], pension supplement a year,
 * minimum pension supplement amount a year (5.2.8.10, read 22 December 2026), deeming rates [below, above the threshold]]. */
export const AGE_PENSION_RATES = /** @type {const} */ ([
  ['2025-09-20', ['28072.20', '21161.40'], ['2207.40', '1664.00'], ['1185.60', '894.40'], ['0.0075', '0.0275']],
  ['2026-03-20', ['28607.80', '21564.40'], ['2249.00', '1695.20'], ['1211.60', '912.60'], ['0.0125', '0.0325']],
  ['2026-09-20', ['29520.40', '22253.40'], ['2293.20', '1729.00'], ['1235.00', '930.80'], ['0.0175', '0.0375']],
]);
/** The energy supplement a year, [single, partnered each] (s 1064-C, not indexed). */
const ENERGY = ['366.60', '275.60'];
/** The amounts indexed on 1 July (SS Guide 4.10.3, 5.2.2.10 and 4.4.1.10): [year, income free area a year [single,
 * couple combined], assets value limits [homeowner, non-homeowner] x [single, couple combined], deeming thresholds]. */
export const AGE_PENSION_YEARLY = /** @type {const} */ ([
  ['2025-26', ['5668', '9880'], [['321500', '481500'], ['579500', '739500']], ['64200', '106200']],
  ['2026-27', ['5876', '10296'], [['333000', '499000'], ['600000', '766000']], ['66800', '110600']],
]);
/** The remote area allowance a year, [single, partnered] (s 1064-H2 Table H, not indexed under s 1191). */
const REMOTE_AREA = ['473.20', '405.60'];
/** The yearly limit of s 1064(5)(d), (6) and (7), not indexed. */
const RATE_LIMIT = '3247.40';

/** @param {string} why @returns {never} */
const notBuilt = (why) => refuse('age_pension.case_not_built', `Not computed: ${why}; this calculator does not work that case.`);
/** @param {import('./withholding-decimal.mjs').Q} a @param {import('./withholding-decimal.mjs').Q} b */
const min = (a, b) => (cmp(b, a) < 0 ? b : a);
const NIL = int(0);
const FORTNIGHTS = int(26);

/** The day's indexed amounts and the year's. @param {unknown} given @param {string} year */
function period(given, year) {
  const day = typeof given === 'string' && parseDate(given) !== null ? given : null;
  if (day === null || day < AGE_PENSION_FIRST || day > AGE_PENSION_LAST) {
    refuse('age_pension.date_uncovered', 'Not computed: date must be a YYYY-MM-DD day from 20 September 2025 to 19 March 2027, the days the indexed rates were read for.');
  }
  const indexed = /** @type {(typeof AGE_PENSION_RATES)[number]} */ ([...AGE_PENSION_RATES].reverse().find((r) => r[0] <= day));
  const start = Number(year.slice(0, 4));
  const yearly = AGE_PENSION_YEARLY.find((y) => y[0] === year && `${start}-07-01` <= day && day <= `${start + 1}-06-30`);
  if (!yearly) refuse('age_pension.date_invalid', `date must be a YYYY-MM-DD day in ${year}.`);
  return { day, indexed, yearly };
}

/** The circumstances, once the facts are stated: each needed one read, refusing one unstated or one not worked.
 * @param {Map<string, unknown>} fields */
function circumstances(fields) {
  /** @type {Map<string, boolean>} */
  const stated = new Map();
  const missing = [];
  for (const [key, text, under] of AGE_PENSION_CIRCUMSTANCES) {
    if (under !== null && stated.get(under) !== true) {
      if (fields.has(key)) refuse('input.field_unknown', `facts: ${key} is an input only where ${under} is true.`);
      continue;
    }
    const value = fields.get(key);
    if (value === undefined) missing.push(text);
    else if (typeof value === 'boolean') stated.set(key, value);
    else refuse('input.flag_invalid', `facts: ${key} must be a boolean.`);
  }
  if (missing.length) refuse('age_pension.facts_not_stated', `Not computed: facts must state each circumstance true or false; not stated: ${missing.join('; ')}.`);
  const refused = AGE_PENSION_CIRCUMSTANCES.find(([key, , , why]) => why !== null && stated.get(key) === true);
  if (refused) notBuilt(/** @type {string} */ (refused[3]));
  const is = (/** @type {string} */ key) => stated.get(key) === true;
  if (is('armed_services_payment') && is('pension_supplement_election')) {
    notBuilt('s 1064(5) to (7) limit the pension rate and s 1061VA pays the minimum pension supplement amount quarterly; how the limit meets the quarterly amount is not settled here');
  }
  return { limited: is('armed_services_payment'), remote: is('remote_area'), election: is('pension_supplement_election'),
    quarterly: is('quarterly_energy_supplement') };
}

/** The facts object: every fact needed stated true, then the circumstances. @param {unknown} given @param {boolean} couple */
function facts(given, couple) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) refuse('age_pension.facts_invalid', 'facts must be an object of booleans.');
  const fields = new Map(Object.entries(given));
  const known = /** @type {string[]} */ ([...AGE_PENSION_FACTS, ...AGE_PENSION_CIRCUMSTANCES].map(([key]) => key));
  const unknown = [...fields.keys()].find((key) => !known.includes(key));
  if (unknown !== undefined) refuse('input.field_unknown', `facts: ${unknown} is not an input of facts`);
  const missing = [];
  for (const [key, words] of AGE_PENSION_FACTS.slice(0, couple ? 5 : 4)) {
    const value = fields.get(key);
    if (value === undefined || value === false) missing.push(words);
    else if (value !== true) refuse('input.flag_invalid', `facts: ${key} must be a boolean.`);
  }
  if (missing.length) refuse('age_pension.facts_not_stated', `Not computed: the worksheet covers only the stated case; not stated: ${missing.join('; ')}.`);
  return circumstances(fields);
}

/**
 * @typedef {{period: string, date: string, relationship: 'single' | 'couple', homeowner: boolean, rates_from: string,
 *   rates: Record<string, string>, max_rate: string, deemed_income: string, income_reduction: string,
 *   assets_reduction: string, provisional_rate?: string, remote_area_allowance?: string, rate_before_minimum?: string,
 *   minimum_rate?: string, rate: string}} AgePensionResult
 */

/** @typedef {import('./withholding-decimal.mjs').Q} Q */
/** The worked steps in order, each a [name, amount]: the rate from the larger reduction, then the remote area allowance,
 * the yearly limit and the minimum daily rate where they apply. @param {{maximum: Q, deemed: Q, incomeReduction: Q,
 * assetsReduction: Q, pension: Q, reduction: Q, remote: Q | null, rateLimit: Q | null, unreduced: Q, floor: Q | null}} w
 * @returns {[string, Q][]} */
function rateSteps(w) {
  /** @type {[string, Q][]} */
  const steps = [['max_rate', w.maximum], ['deemed_income', w.deemed], ['income_reduction', w.incomeReduction], ['assets_reduction', w.assetsReduction]];
  let rate = w.pension;
  if (w.remote || w.rateLimit) {
    steps.push(['provisional_rate', w.pension]);
    if (w.remote) {
      // s 1064-H1(aa): the allowance is paid where the rate apart from it is above nil, or is nil only because the
      // election took the minimum pension supplement amount and the energy supplement out of the maximum rate.
      const allowance = cmp(w.pension, NIL) > 0 || cmp(w.unreduced, w.reduction) > 0 ? div(w.remote, FORTNIGHTS) : NIL;
      steps.push(['remote_area_allowance', allowance]);
      rate = add(rate, allowance);
    }
    if (w.rateLimit) rate = min(rate, div(w.rateLimit, FORTNIGHTS));
  }
  // Social Security (Administration) Act 1999 s 43(5AA): where 'apart from this subsection, the portion of the instalment
  // corresponding to that day would be less than the person's minimum daily rate, but more than a nil amount', it is
  // increased to that rate. The portion includes any remote area allowance, part of the rate of pension (s 1064-A1 step 12(c)).
  if (w.floor && cmp(rate, NIL) > 0 && cmp(rate, w.floor) < 0) {
    steps.push(['rate_before_minimum', rate], ['minimum_rate', w.floor]);
    rate = w.floor;
  }
  steps.push(['rate', rate]);
  return steps;
}

/** Pension Rate Calculator A, from the command's call. @param {Record<string, unknown>} call @returns {AgePensionResult} */
export function agePension(call) {
  const fields = readFields(call, 'age-pension', [['date', 'raw'], ['relationship', 'raw'], ['homeowner', 'raw'], ['ordinary_income', 'dec'],
    ['financial_assets', 'dec'], ['assets', 'dec'], ['facts', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
  const year = scope(fields, AGE_PENSION_YEARS);
  const { day, indexed, yearly } = period(field(fields, 'date').value, year);
  const relationship = field(fields, 'relationship').value;
  if (relationship !== 'single' && relationship !== 'couple') refuse('age_pension.relationship_invalid', 'relationship must be single or couple.');
  const i = relationship === 'couple' ? 1 : 0;
  const homeowner = flag(field(fields, 'homeowner').value, 'homeowner');
  const c = facts(field(fields, 'facts').value, i === 1);
  const [income, financial, assets] = ['ordinary_income', 'financial_assets', 'assets'].map((key) => q(money(field(fields, key).dec), 100n));
  if (cmp(financial, assets) > 0) {
    refuse('age_pension.assets_inconsistent', 'Financial assets cannot be more than assets, which include them (s 1118 and Division 1B of Part 3.10).');
  }
  const mbr = dec(indexed[1][i]);
  const supplement = dec(indexed[2][i]);
  const minimum = dec(indexed[3][i]); // eslint-disable-line security/detect-object-injection -- the index is this module's own rate period
  const energy = dec(ENERGY[i]); // eslint-disable-line security/detect-object-injection -- the index is this module's own rate period
  const threshold = dec(yearly[3][i]);
  const [lower, upper] = indexed[4].map(dec);
  const freeArea = div(dec(yearly[1][i]), FORTNIGHTS);
  const yearLimit = dec(yearly[2][homeowner ? 0 : 1][i]);
  const remote = c.remote ? dec(REMOTE_AREA[i]) : null;
  const rateLimit = c.limited ? dec(RATE_LIMIT) : null;
  // The energy supplement is not in the rate where quarterly energy supplement is payable (s 1064-C2), as it is 'for each day
  // for which an election by the person under subsection 915A(1) or 1061VA(1) is in force' (Social Security Act 1991 s 915,
  // compilation 236 of 18 December 2026, read 22 December 2026; the same on 20 September 2025).
  const fortnightlyEnergy = !c.election && !c.quarterly;
  // The minimum daily rate is 1/364 of the total of the minimum pension supplement amount and the energy supplement (s 43(5AB)),
  // and none applies on a day an election under s 915A(1) or 1061VA(1) is in force (s 43(5AA)(c)), the only days quarterly
  // energy supplement is payable.
  const floor = fortnightlyEnergy ? div(add(minimum, energy), FORTNIGHTS) : null;

  const full = add(mbr, supplement);
  const unelected = div(add(full, energy), FORTNIGHTS);
  const elected = c.election ? sub(full, minimum) : full;
  const maximum = fortnightlyEnergy ? unelected : div(elected, FORTNIGHTS);
  const deemed = div(add(mul(min(financial, threshold), lower), mul(max(sub(financial, threshold), NIL), upper)), FORTNIGHTS);
  const incomeReduction = mul(max(sub(add(income, deemed), freeArea), NIL), dec(i ? '0.25' : '0.5'));
  const [held, limit] = i ? [div(assets, int(2)), div(yearLimit, int(2))] : [assets, yearLimit];
  const blocks = down(div(max(sub(held, limit), NIL), int(250)));
  const assetsReduction = div(mul(blocks, dec('19.5')), FORTNIGHTS);
  const reduction = max(incomeReduction, assetsReduction);
  const pension = max(sub(maximum, reduction), NIL);
  const steps = rateSteps({ maximum, deemed, incomeReduction, assetsReduction, pension, reduction, remote, rateLimit, unreduced: c.election ? unelected : maximum, floor });
  /** @type {Record<string, string>} */
  const rates = { mbr: indexed[1][i], pension_supplement: indexed[2][i], deeming_threshold: yearly[3][i], lower_deeming_rate: indexed[4][0], // eslint-disable-line security/detect-object-injection -- the index is this module's own rate period
    upper_deeming_rate: indexed[4][1], income_free_area: cents(freeArea), assets_value_limit: cents(limit) };
  if (fortnightlyEnergy) rates.energy_supplement = ENERGY[i]; // eslint-disable-line security/detect-object-injection -- the index is this module's own rate period
  if (c.election || steps.some(([id]) => id === 'minimum_rate')) rates.minimum_pension_supplement = indexed[3][i]; // eslint-disable-line security/detect-object-injection -- the index is this module's own rate period
  if (remote) rates.remote_area_allowance = REMOTE_AREA[i];
  if (rateLimit) rates.rate_limit = RATE_LIMIT;
  return /** @type {AgePensionResult} */ ({ period: year, date: day, relationship, homeowner, rates_from: indexed[0], rates,
    ...Object.fromEntries(steps.map(([id, value]) => [id, cents(value)])) });
}

/** The financial year a day falls in, or the last supported year for text that is not a day, so the date check
 * reports it. @param {string} day */
export function agePensionYear(day) {
  if (parseDate(day) === null) return /** @type {string} */ (AGE_PENSION_YEARS.at(-1));
  const y = Number(day.slice(0, 4));
  const first = Number(day.slice(5, 7)) >= 7 ? y : y - 1;
  return `${first}-${String((first + 1) % 100).padStart(2, '0')}`;
}

/** The command's call from the page's form. @param {(name: string) => string} value */
export function agePensionFormInput(value) {
  const yes = (/** @type {string} */ key) => value(key.replaceAll('_', '-')) === 'yes';
  /** @type {Record<string, boolean>} */
  const stated = Object.fromEntries(AGE_PENSION_FACTS.map(([key]) => [key, yes(key)]));
  for (const [key, , under] of AGE_PENSION_CIRCUMSTANCES) if (under === null || stated[under]) stated[key] = yes(key);
  const date = value('date');
  return { date, relationship: value('relationship'), homeowner: value('homeowner') === 'yes', ordinary_income: value('income'),
    financial_assets: value('financial'), assets: value('assets'), facts: stated, year: agePensionYear(date), scope_confirmed: true };
}

export { agePensionDay };
/** The circumstances stated true, as the page names them. */
const SHOWN = { underage_de_facto: 'an under-age de facto relationship', advance_deduction: 'an advance deduction',
  armed_services_payment: 'the armed services rate limit', remote_area: 'remote area allowance',
  pension_supplement_election: 'the minimum pension supplement election', quarterly_energy_supplement: 'quarterly energy supplement' };

/** How the page writes the input. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function agePensionInputsText(x, aud) {
  const who = x.relationship === 'couple' ? 'Each member of a couple' : 'Single';
  const extras = Object.entries(SHOWN).filter(([key]) => x.facts[key] === true).map(([, words]) => words);
  return `${who}, ${x.homeowner ? 'homeowner' : 'non-homeowner'}, ${agePensionDay(x.date)}; ordinary income ${aud(Number(x.ordinary_income))} a fortnight, `
    + `financial assets ${aud(Number(x.financial_assets))}, assets ${aud(Number(x.assets))}${extras.length ? `; with ${extras.join(', ')}` : ''}`;
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function agePensionResult(value, aud) {
  const input = agePensionFormInput(value);
  let r;
  try {
    r = agePension(input);
  } catch (error) {
    const refused = /** @type {Error & { code: string }} */ (error);
    throw Object.assign(refused, refused.code === 'age_pension.assets_inconsistent' ? { field: 'financial' } : {});
  }
  const money = (/** @type {string | undefined} */ text) => aud(Number(text));
  /** @type {[string, string][]} */
  const rows = [[r.relationship === 'couple' ? 'Age pension a fortnight, each member' : 'Age pension a fortnight', money(r.rate)],
    ['Maximum rate a fortnight', money(r.max_rate)], ['Deemed income a fortnight', money(r.deemed_income)],
    ['Income test reduction', money(r.income_reduction)], ['Assets test reduction', money(r.assets_reduction)]];
  if (r.remote_area_allowance !== undefined) rows.push(['Remote area allowance', money(r.remote_area_allowance)]);
  const raised = r.minimum_rate !== undefined;
  if (raised) rows.push(['Rate before the minimum', money(r.rate_before_minimum)], ['Minimum rate a fortnight', money(r.minimum_rate)]);
  rows.push(['Rates applied', `indexed ${agePensionDay(r.rates_from)}, limits and thresholds for ${r.period}`]);
  const percent = (/** @type {string} */ rate) => `${(Number(rate) * 100).toFixed(2)}%`;
  /** @type {string[][]} */
  const working = [['MBR a year', 's 1064-B1', money(r.rates.mbr)], ['Pension supplement a year', 's 1064-BA', money(r.rates.pension_supplement)]];
  if (r.rates.energy_supplement) working.push(['Energy supplement a year', 's 1064-C', money(r.rates.energy_supplement)]);
  if (r.rates.minimum_pension_supplement) {
    working.push([...(raised ? ['Minimum pension supplement a year', 'Social Security (Administration) Act 1999 s 43(5AB)']
      : ['Minimum pension supplement taken out a year', 's 1064-BA4']), money(r.rates.minimum_pension_supplement)]);
  }
  working.push(['Deeming threshold', 's 1081', money(r.rates.deeming_threshold)],
    ['Deeming rates, below and above the threshold', 's 1082', `${percent(r.rates.lower_deeming_rate)} and ${percent(r.rates.upper_deeming_rate)}`],
    ['Income free area a fortnight', 's 1064-E4', money(r.rates.income_free_area)],
    [r.relationship === 'couple' ? 'Assets value limit, each member' : 'Assets value limit', 's 1064-G3', money(r.rates.assets_value_limit)]);
  if (r.rates.remote_area_allowance) working.push(['Remote area allowance a year', 's 1064-H2', money(r.rates.remote_area_allowance)]);
  if (r.rates.rate_limit) working.push(['Rate limit a year', 's 1064(5)(d), (6) and (7)', money(r.rates.rate_limit)]);
  return { inputs: agePensionInputsText(input, aud), rows, principal: 0,
    note: `Services Australia works the rate from its own records; the calculator works only the stated figures${input.facts.pension_supplement_election
      ? '. The minimum pension supplement election makes the energy supplement quarterly as well (section 915), so this fortnightly rate leaves both out' : ''}`,
    tables: { working } };
}
