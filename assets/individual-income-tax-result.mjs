// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { INCOME_TAX_YEARS, SENIORS_LEVY_THRESHOLDS, daysInYear } from './income-tax.mjs';
import { taxEstimate } from './tax-estimate.mjs';
import { incomeTaxOptions, optionInputs, optionNotes, optionRows } from './income-tax-options.mjs';
import { RESIDENCY, NOT_RESIDENT, whole, count, settle } from './individual-format.mjs';

const STATUS = /** @type {Record<string, string>} */ ({ single: 'a single person', couple: 'one of a couple',
  illness_separated: 'one of a couple living apart because of illness' });

/** The form's answers about the seniors and pensioners tax offset, or undefined for a person who does not claim it.
 * @param {(name: string) => string} value @param {boolean} spouse @returns {import('./tax-estimate.mjs').Seniors | undefined} */
function seniorsAnswers(value, spouse) {
  if (value('seniors') !== 'yes') return undefined;
  const fringe57a = value('seniors-fringe');
  if (!spouse) {
    const past = value('seniors-past-spouse');
    if (past === 'yes') {
      throw Object.assign(new Error('The seniors and pensioners tax offset is not worked out for a year in which you had a spouse for only part of it. '
        + 'Use the ATO’s calculator.'), { field: 'seniors-past-spouse' });
    }
    if (past !== 'no') throw new Error('Say whether you had a spouse at any time in the year: the seniors and pensioners tax offset depends on it.');
    return { status: 'single', fringe57a };
  }
  const illness = value('seniors-illness');
  if (!['yes', 'no'].includes(illness)) throw new Error('Say whether you and your spouse had to live apart because of illness.');
  const eligible = value('spouse-seniors');
  return { status: illness === 'yes' ? 'illness_separated' : 'couple', fringe57a, spouseRebate: value('spouse-rebate'),
    spouseEligible: eligible === '' ? undefined : eligible === 'yes',
    spouseExemptPension: eligible === 'yes' ? value('spouse-exempt-pension') : undefined };
}

/** What the result says about the offset. @param {Record<string, any>} r
 * @param {string} year @param {boolean} spouse @param {boolean} spouseEligible @param {(amount: number) => string} aud */
function seniorsNotes(r, year, spouse, spouseEligible, aud) {
  const c = r.seniorsClaim;
  const test = spouse ? `half of your and your spouse’s rebate income, ${aud(c.tested)},` : `rebate income of ${whole(c.rebateIncome)}`;
  const notes = [];
  if (c.tested >= c.cutOut) {
    notes.push(`No seniors and pensioners tax offset: ${test} is not below the cut-out of ${whole(c.cutOut)}`);
  } else {
    notes.push(`Seniors and pensioners tax offset of ${whole(c.offset)}: ${test} is below the cut-out of ${whole(c.cutOut)}, and the offset falls by `
      + `12.5 cents for each dollar of your own rebate income, ${whole(c.rebateIncome)}, above ${whole(c.threshold)}`
      + (c.transferred > 0 && c.offset > 0 ? `. Your spouse’s unused ${aud(c.transferred)} was added to yours before that fall` : ''));
  }
  notes.push(c.offset >= 1 ? `The Medicare levy uses the higher threshold for that offset, ${whole(SENIORS_LEVY_THRESHOLDS[year][0])}` // eslint-disable-line security/detect-object-injection -- the estimate has checked the year
    : 'The Medicare levy uses the ordinary thresholds, as the higher ones need at least $1 of that offset');
  if (r.seniors < c.offset) notes.push(`${aud(c.offset - r.seniors)} of the offset is more than your tax and is not refunded${spouseEligible
    ? '. Some may pass to your spouse, which this result does not work out' : ''}`);
  if (year >= '2026-27') notes.push(`The ${year} offset thresholds are worked out from the law: the ATO had published them only to 2025-26 when checked on 23 December 2026`);
  return notes;
}

/** The estimate, its refusal marking the field it is about. @param {Parameters<typeof taxEstimate>[0]} input @param {(name: string) => string} value */
function estimated(input, value) {
  try {
    return taxEstimate(input);
  } catch (error) {
    const { message } = /** @type {Error} */ (error);
    if (message.startsWith('Enter the days without hospital cover')) Object.assign(/** @type {Error} */ (error), { field: 'uncovered' });
    if (message.startsWith('Enter the days you were not a resident')) Object.assign(/** @type {Error} */ (error), { field: 'non-resident-days' });
    if (message.startsWith('The sole parent days must')) Object.assign(/** @type {Error} */ (error), { field: 'zone-sole-days' });
    if (message.startsWith('Continuous residence and the first day apply only with days')) {
      Object.assign(/** @type {Error} */ (error), { field: value('zone-continuous') === 'yes' ? 'zone-continuous' : 'zone-first-day' });
    }
    throw error;
  }
}

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const spouse = value('spouse') === 'yes';
  const loan = value('study-loan') === 'yes';
  const resident = value('residency') === 'resident';
  const offsets = incomeTaxOptions(value, spouse);
  const partYear = value('residency') === 'part-year' ? { months: Number(value('part-year-months')),
    nonResidentDays: Number(value('non-resident-days')), eligiblePensioner: value('eligible-pensioner') === 'yes' } : undefined;
  const netLabour = resident && value('year') >= '2027-28' ? value('net-labour') : undefined;
  const children = Number(value('children'));
  // A person with no spouse and a child is asked about sole care; a non-resident pays no levy to reduce.
  const levied = resident || partYear !== undefined;
  const soleCare = levied && !spouse && children > 0 ? value('sole-care') : '';
  const benefitChildren = soleCare === 'yes' ? value('ftb-children') : '';
  const spouseTaxable = levied && spouse ? Number(value('spouse-taxable')) : 0;
  const seniors = seniorsAnswers(value, spouse);
  const r = estimated({ year: value('year'), residency: value('residency'), taxable: value('income'),
    fringe: value('fringe'), super: value('super'), losses: value('losses'), foreign: value('foreign'), studyLoan: loan,
    uncoveredDays: value('uncovered'), spouse: spouse ? value('spouse-income') : null, children: value('children'),
    spouseTaxable: spouse ? value('spouse-taxable') : undefined,
    soleCare: soleCare === 'yes' ? benefitChildren : soleCare === 'no' ? null : undefined,
    withheld: value('withheld'), offsets, partYear, netLabour, seniors, capitalGain: value('capital-gain') === 'yes' }, value);
  const [before, after, refundable] = offsets ? optionRows(r, aud) : [[], [], []];
  const rows = [...(partYear ? [['Tax-free threshold', aud(Number(r.threshold))]] : []), ['Tax on taxable income', aud(r.tax)],
    ...(r.wato === undefined ? [] : [['Working Australians tax offset', aud(r.wato)]]),
    ...(r.seniors === undefined ? [] : [['Seniors and pensioners tax offset', aud(r.seniors)]]), ...before, ['Low income tax offset', aud(r.offset)]];
  if (['2020-21', '2021-22'].includes(value('year'))) rows.push(['Low and middle income tax offset', aud(r.lmito)]);
  rows.push(...after, ['Medicare levy', aud(r.medicare)], ['Medicare levy surcharge', aud(r.surcharge)]);
  if (loan) rows.push(['Study and training loan repayment', aud(r.studyLoan)]);
  rows.push(...refundable, ['Total tax, levies and repayment', aud(r.assessed)], ['Tax withheld', aud(r.withheld)], settle(r.refund, aud));
  const threshold = r.surchargeThreshold === null ? 'with no day without cover: no surcharge, the year’s thresholds not yet published'
    : `against a ${spouse || children ? 'family' : 'singles'} threshold of ${whole(r.surchargeThreshold)}: `
      + (r.surchargeRate ? `${r.surchargeRate}% for the days without cover` : 'no surcharge');
  const family = r.familyReduction;
  const levy = family ? [`Medicare levy family reduction applied: family taxable income of ${whole(family.income)}`
    + `${spouse ? `, with your spouse’s ${whole(spouseTaxable)},` : ''} is `
    + (family.income <= family.threshold ? `not above the family threshold of ${whole(family.threshold)}, so no levy is payable`
      : `above the family threshold of ${whole(family.threshold)} but in the range where the levy is reduced, here from ${aud(family.before)}`),
  ...(loan ? ['No study or training loan repayment is due for a year in which that reduction applies'] : [])] : [];
  const surcharge = [...(seniors ? seniorsNotes(r, value('year'), spouse, spouse && value('spouse-seniors') === 'yes', aud) : []), ...levy, resident ? `Income for surcharge purposes ${whole(r.surchargeIncome)}${spouse ? ' and the spouse’s' : ''} ${threshold}`
    : NOT_RESIDENT[value('residency')],
  ...(offsets ? optionNotes(r, spouse) : [])].join('. ');
  const uncoveredDays = Number(value('uncovered'));
  const yearDays = daysInYear(value('year'));
  let callout;
  if (resident && r.surcharge > 0 && uncoveredDays > 0) {
    const fullYearSurcharge = uncoveredDays === yearDays
      ? r.surcharge
      : Math.round((r.surcharge * yearDays / uncoveredDays) * 100) / 100;
    const monthlyMls = Math.round((fullYearSurcharge / 12) * 100) / 100;
    callout = uncoveredDays === yearDays
      ? `MLS break-even: private hospital cover under ${aud(monthlyMls)} a month (${aud(r.surcharge)} a year) costs less than this surcharge before any rebate or excess`
      : `MLS break-even: for ${count(uncoveredDays, 'uncovered day')}, this ${aud(r.surcharge)} surcharge equals ${aud(monthlyMls)} a month (${aud(fullYearSurcharge)} a year annualised) before any rebate or excess`;
  }
  return {
    inputs: `${value('year')}, ${RESIDENCY[value('residency')]}, taxable income ${aud(Number(value('income')))}, `
      + `reportable fringe benefits ${aud(Number(value('fringe')))}, reportable super contributions ${aud(Number(value('super')))}, `
      + `total net investment loss ${aud(Number(value('losses')))}, `
      + `${loan ? `a study or training loan with exempt foreign employment income ${aud(Number(value('foreign')))}` : 'no study or training loan'}, `
      + `${count(Number(value('uncovered')), 'day')} without private hospital cover, `
      + `${spouse ? `a spouse with income for surcharge purposes of ${aud(Number(value('spouse-income')))}` : 'no spouse'} and `
      + `${children === 1 ? '1 dependent child' : `${children || 'no'} dependent children`}, tax withheld ${aud(Number(value('withheld')))}`
      + (partYear ? `, ${count(partYear.months, 'month')} as a resident and ${count(partYear.nonResidentDays, 'day')} not, `
        + `${partYear.eligiblePensioner ? 'an' : 'not an'} eligible pensioner` : '')
      + (levied && spouse ? `, spouse’s taxable income ${aud(spouseTaxable)}` : '')
      + (soleCare === 'yes' ? `, sole care with Family Tax Benefit for ${benefitChildren} of them` : soleCare === 'no' ? ', no sole care of them' : '')
      + (seniors ? `, eligible for the seniors and pensioners tax offset as ${STATUS[seniors.status]}`
        + (Number(value('fringe')) > 0 ? `, with ${aud(Number(seniors.fringe57a))} of the fringe benefits from a section 57A employer` : '')
        + (spouse ? `, spouse’s rebate income ${aud(Number(seniors.spouseRebate))}, spouse ${seniors.spouseEligible
          ? `also eligible, with exempt pension income of ${aud(Number(seniors.spouseExemptPension))}` : 'not eligible'}` : '') : '')
      + (netLabour === undefined ? '' : `, net labour income ${aud(Number(netLabour))}`)
      + (offsets ? optionInputs(value, offsets, aud) : ''),
    principal: rows.length - 1, rows, callout, note: surcharge };
}

export const engines = { taxEstimate, incomeYears: INCOME_TAX_YEARS };
