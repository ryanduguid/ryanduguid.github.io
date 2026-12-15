// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The result rows of the individual tax calculators, from a form's fields. assets/accounting-pages.mjs
// renders them as it does the business calculators' results.
import { result as incomeTaxResult, engines as incomeTaxResultEngines } from './individual-income-tax-result.mjs';
import { result as takeHomeResult, engines as takeHomeResultEngines } from './individual-take-home-pay-result.mjs';
import { result as studyLoanResult, engines as studyLoanResultEngines } from './individual-study-loan-result.mjs';
import { result as salaryPackagingResult, engines as salaryPackagingResultEngines } from './individual-salary-packaging-result.mjs';
import { result as novatedLeaseResult, engines as novatedLeaseResultEngines } from './individual-novated-lease-result.mjs';
import { result as bonusResult, engines as bonusResultEngines } from './individual-bonus-withholding-result.mjs';
import { result as division293Result, engines as division293ResultEngines } from './individual-division-293-result.mjs';
import { result as lumpSumArrearsResult, engines as lumpSumArrearsResultEngines } from './individual-lump-sum-arrears-result.mjs';
import { result as superProjectionResult, engines as superProjectionResultEngines } from './individual-super-projection-result.mjs';
import { result as soleTraderResult, engines as soleTraderResultEngines } from './individual-sole-trader-result.mjs';
import { result as catchUpResult, engines as catchUpResultEngines } from './individual-concessional-catch-up-result.mjs';
import { result as incomeTestsResult, engines as incomeTestsResultEngines } from './individual-income-tests-result.mjs';
import { foreignIncomeConversionResult } from './foreign-income-conversion.mjs';
import { minorsIncomeResult } from './minors-income.mjs';
import { netMedicalResult } from './net-medical-expenses.mjs';
import { nonCommercialLossesResult } from './non-commercial-losses.mjs';

/** @typedef {import('./individual-format.mjs').Result} Result */

const RESULTS = new Map(/** @type {Array<[string, (value: (name: string) => string, aud: (amount: number) => string) => Result]>} */ ([['income-tax', incomeTaxResult], ['take-home-pay', takeHomeResult], ['study-loan', studyLoanResult],
  ['sole-trader', soleTraderResult], ['lump-sum-arrears', lumpSumArrearsResult], ['division-293', division293Result], ['income-tests', incomeTestsResult], ['concessional-catch-up', catchUpResult],
  ['bonus-withholding', bonusResult], ['salary-packaging', salaryPackagingResult], ['novated-lease', novatedLeaseResult],
  ['super-projection', superProjectionResult], ['net-medical-expenses', netMedicalResult],
  ['foreign-income-conversion', foreignIncomeConversionResult], ['minors-income', minorsIncomeResult],
  ['non-commercial-losses', nonCommercialLossesResult]]));

/** The result of the individual tax calculator `kind`, or undefined for any other form.
 * @param {string} kind the form's data-calculator @param {(name: string) => string} value a field's value
 * @param {(amount: number) => string} aud money as the page writes it */
export function individualResult(kind, value, aud) {
  return RESULTS.get(kind)?.(value, aud);
}

/** The engines and years assets/webmcp-tools.mjs offers as this page's WebMCP tools. */
export const engines = {
  ...incomeTaxResultEngines,
  ...takeHomeResultEngines,
  ...studyLoanResultEngines,
  ...salaryPackagingResultEngines,
  ...novatedLeaseResultEngines,
  ...bonusResultEngines,
  ...division293ResultEngines,
  ...lumpSumArrearsResultEngines,
  ...superProjectionResultEngines,
  ...soleTraderResultEngines,
  ...catchUpResultEngines,
  ...incomeTestsResultEngines,
};
