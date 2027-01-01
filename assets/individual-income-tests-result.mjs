// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { incomeTests } from './income-tests.mjs';

/** Each income test part's form field and how the inputs sentence names it. */
const INCOME_TEST_FIELDS = /** @type {const} */ ([['taxable', 'taxable', 'taxable income'],
  ['fhss', 'fhss', 'assessable FHSS released amount'], ['familyTrust', 'family-trust', 'family trust distribution amounts'],
  ['fringe57a', 'fringe-57a', 'reportable fringe benefits from section 57A employers'],
  ['fringeOther', 'fringe-other', 'reportable fringe benefits from other employers'],
  ['employerSuper', 'employer-super', 'reportable employer super contributions'],
  ['personalSuper', 'personal-super', 'deductible personal super contributions'],
  ['excessConcessional', 'excess-concessional', 'excess concessional contributions'],
  ['financialLoss', 'financial-loss', 'net financial investment loss'], ['rentalLoss', 'rental-loss', 'net rental property loss'],
  ['pensions', 'pensions', 'tax-free government pensions'], ['targetForeign', 'target-foreign', 'target foreign income'],
  ['exemptForeign', 'exempt-foreign', 'exempt foreign employment income'], ['childSupport', 'child-support', 'child support paid'],
  ['assessable', 'assessable', 'assessable income'], ['businessDeductions', 'business-deductions', 'business deductions']]);

/** How a refusal of a part larger than its whole starts, and the field to mark. */
const PART_REFUSALS = [['Taxable income cannot', 'taxable'], ['The assessable FHSS released amount cannot', 'fhss'],
  ['Excess concessional contributions cannot', 'excess-concessional'], ['Exempt foreign employment income cannot', 'exempt-foreign']];

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const inputs = INCOME_TEST_FIELDS.map(([key, field, label]) => ({ key, amount: value(field), label }));
  const parts = /** @type {import('./income-tests.mjs').IncomeTestParts} */ (Object.fromEntries([
    ...inputs.map(({ key, amount }) => [key, amount]), ['resident', value('resident') === 'yes']]));
  let r;
  try {
    r = incomeTests(parts);
  } catch (error) {
    const refused = /** @type {Error} */ (error);
    throw Object.assign(refused, { field: PART_REFUSALS.find(([start]) => refused.message.startsWith(start))?.[1] });
  }
  const given = inputs.filter(({ key, amount }) => key === 'taxable' || Number(amount) !== 0)
    .map(({ amount, label }) => `${label} ${aud(Number(amount))}`);
  return { inputs: `resident all year, ${given.join(', ')}`, principal: 8,
    rows: [['Taxable income without the FHSS amount', aud(r.taxableWithoutFhss)],
      ['Reportable fringe benefits total', aud(r.fringeTotal)], ['Adjusted fringe benefits total', aud(r.adjustedFringe)],
      ['Total net investment loss', aud(r.losses)], ['Reportable super contributions', aud(r.contributions)],
      ['Income for surcharge purposes', aud(r.surchargeIncome)], ['Division 293 income', aud(r.division293Income)],
      ['Rebate income', aud(r.rebateIncome)], ['Repayment income', aud(r.repaymentIncome)],
      ['Adjusted taxable income', aud(r.adjustedTaxableIncome)], ['Co-contribution total income', aud(r.coContributionIncome)]],
    note: r.exemptForeignDiffers ? 'Income for surcharge purposes leaves out exempt foreign employment income, as section 995-1 '
      + 'defines it; the ATO’s surcharge page adds it where taxable income is $1 or more' : undefined };
}

export const engines = { incomeTests };
