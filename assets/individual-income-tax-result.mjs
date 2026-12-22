// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { INCOME_TAX_YEARS, daysInYear } from './income-tax.mjs';
import { taxEstimate } from './tax-estimate.mjs';
import { incomeTaxOptions, optionInputs, optionNotes, optionRows } from './income-tax-options.mjs';
import { RESIDENCY, NOT_RESIDENT, whole, count, settle } from './individual-format.mjs';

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
  const r = taxEstimate({ year: value('year'), residency: value('residency'), taxable: value('income'),
    fringe: value('fringe'), super: value('super'), losses: value('losses'), foreign: value('foreign'), studyLoan: loan,
    uncoveredDays: value('uncovered'), spouse: spouse ? value('spouse-income') : null, children: value('children'),
    spouseTaxable: spouse ? value('spouse-taxable') : undefined,
    soleCare: soleCare === 'yes' ? benefitChildren : soleCare === 'no' ? null : undefined,
    withheld: value('withheld'), offsets, partYear, netLabour });
  const [before, after, refundable] = offsets ? optionRows(r, aud) : [[], [], []];
  const rows = [...(partYear ? [['Tax-free threshold', aud(Number(r.threshold))]] : []), ['Tax on taxable income', aud(r.tax)],
    ...(r.wato === undefined ? [] : [['Working Australians tax offset', aud(r.wato)]]), ...before, ['Low income tax offset', aud(r.offset)]];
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
  const surcharge = [...levy, resident ? `Income for surcharge purposes ${whole(r.surchargeIncome)}${spouse ? ' and the spouse’s' : ''} ${threshold}`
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
      + (netLabour === undefined ? '' : `, net labour income ${aud(Number(netLabour))}`)
      + (offsets ? optionInputs(value, offsets, aud) : ''),
    principal: rows.length - 1, rows, callout, note: surcharge };
}

export const engines = { taxEstimate, incomeYears: INCOME_TAX_YEARS };
