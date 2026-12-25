// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { TOOL_KIT } from './webmcp-kit.mjs';
import { incomeTaxTool, takeHomePayTool, salaryPackagingTool, novatedLeaseTool, bonusWithholdingTool } from './webmcp-individual-pay.mjs';
import {
  concessionalCatchUpTool, fhssTool, governmentSuperTool, lumpSumArrearsTool, studyLoanTool, workExpensesTool,
} from './webmcp-individual-more.mjs';
import { pensionMinimumTool, transferBalanceTool } from './webmcp-individual-retirement.mjs';
import { residencyDaysTool } from './webmcp-individual-residency.mjs';
import { lodgmentRequiredTool } from './webmcp-individual-lodgment.mjs';
import { dbIncomeCapTool } from './webmcp-individual-db-income-cap.mjs';
import { foreignPensionTool } from './webmcp-individual-foreign-pension.mjs';
import { scholarshipTool } from './webmcp-individual-scholarship.mjs';
import { crystallisationTool } from './webmcp-individual-crystallisation.mjs';
import { helpIndexationTool } from './webmcp-individual-help.mjs';
import { essDiscountTool } from './webmcp-individual-ess.mjs';

export { TOOL_KIT };
export { depreciationTools } from './webmcp-depreciation.mjs';
export { levyTools } from './webmcp-levy.mjs';
export { ozzitTools } from './webmcp-ozzit.mjs';
/** @typedef {import('./webmcp-kit.mjs').Schema} Schema */
/** @typedef {import('./webmcp-kit.mjs').ToolKit} ToolKit */

const { text, choice, whole, record, tool, dollars, dollarsOnly, INDIVIDUAL, INCOME_TEST_INPUTS } = TOOL_KIT;

const SOLE_TRADER_DESCRIPTION = 'What an Australian resident sole trader sets aside in AUD for a full income year: the income '
  + 'tax, Medicare levy, any Medicare levy surcharge and study loan repayment that the business profit adds to any wages, '
  + 'after the small business income tax offset (16% of the share of basic income tax liability on net small business '
  + 'income, at most $1,000), plus the GST on the business income less GST credits when registered, as a share of each '
  + 'invoice and an amount each quarter, month and week, each rounded half up to the cent. It assumes all sales are '
  + 'taxable supplies, the wages were withheld from as though they were the only income, a single person with no '
  + 'dependants, an adult, and a study loan debt at least the repayment; it refuses a business loss and GST credits '
  + `above the GST on income. Sources on ${INDIVIDUAL}sole-trader/.`;

/** @param {typeof import('./sole-trader.mjs').soleTraderSetAside} soleTraderSetAside @param {string[]} years */
const soleTraderTool = (soleTraderSetAside, years) => tool({
  name: 'calculate_sole_trader_set_aside',
  title: 'Sole trader tax set-aside calculator',
  description: SOLE_TRADER_DESCRIPTION,
  inputSchema: record({
    incomeYear: choice(years, `Income year, ${years.at(-1)} to ${years[0]}.`),
    businessIncome: text('amount', 'Business income for the year excluding GST, in AUD with at most 2 decimal places.'),
    businessExpenses: text('amount', 'Deductible business expenses for the year excluding GST, in AUD; "0" when omitted.'),
    wages: text('amount', 'Salary and wages from a job for the year before tax, in AUD; "0" when omitted.'),
    otherDeductions: text('amount', 'Tax agent fees and gifts claimed, in AUD; "0" when omitted.'),
    personalSuperContributions: text('amount', 'Personal super contributions claimed as a deduction, in AUD; they also '
      + 'count in study loan repayment income and income for surcharge purposes; "0" when omitted.'),
    smallBusinessOffset: { type: 'boolean', description: 'false when the business does not qualify for the small business '
      + 'income tax offset (aggregated turnover of $5 million or more, or personal services income outside a personal '
      + 'services business); true when omitted.' },
    studyLoan: { type: 'boolean', description: 'true when the person has a HELP or other study or training loan.' },
    privateHospitalCover: { type: 'boolean', description: 'false when the person had no private patient hospital cover all year; true when omitted.' },
    registeredForGst: { type: 'boolean', description: 'true when the business is registered for GST; false when omitted.' },
    gstCredits: text('amount', 'GST credits on business purchases for the year, in AUD; "0" when omitted.'),
    invoice: text('amount', 'One invoice as charged, GST included when registered, in AUD; "0" when omitted.'),
  }, ['incomeYear', 'businessIncome']),
  run({ incomeYear, businessIncome, businessExpenses = '0', wages = '0', otherDeductions = '0',
    personalSuperContributions = '0', smallBusinessOffset = true, studyLoan = false, privateHospitalCover = true,
    registeredForGst = false, gstCredits = '0', invoice = '0' }) {
    const r = soleTraderSetAside({ year: incomeYear, income: businessIncome, expenses: businessExpenses, wages,
      deductions: otherDeductions, super: personalSuperContributions, offset: smallBusinessOffset, studyLoan,
      hospitalCover: privateHospitalCover, gst: registeredForGst, credits: gstCredits, invoice });
    return {
      businessProfit: dollars(r.profit), taxableIncome: dollars(r.taxable), smallBusinessIncomeTaxOffset: dollars(r.smallBusinessOffset),
      totalTaxLeviesAndRepayment: dollars(r.total), onWagesAlone: dollars(r.wagesTax), businessTax: dollars(r.businessTax),
      gst: dollars(r.gst), setAsideYear: dollars(r.setAside), setAsideQuarter: dollars(r.quarterly),
      setAsideMonth: dollars(r.monthly), setAsideWeek: dollars(r.weekly), invoiceSharePercent: r.invoiceShare.toFixed(2),
      setAsideFromInvoice: dollars(r.invoice.setAside), currency: 'AUD', source: `${INDIVIDUAL}sole-trader/`,
    };
  },
});

const INCOME_TESTS_DESCRIPTION = 'The income measures that the tax return of one person resident in Australia all year feeds, '
  + 'for 2024-25 to 2026-27, in '
  + 'whole AUD: income for surcharge purposes (Medicare levy surcharge), Division 293 income, rebate income (seniors and '
  + 'pensioners tax offset), repayment income (study and training loans), adjusted taxable income (dependant offsets) and '
  + 'the super co-contribution’s total income, with the reportable fringe benefits total, the adjusted fringe benefits '
  + 'total (section 57A amounts times 0.53, rounded down), total net investment loss and reportable super contributions. '
  + 'Every amount is whole dollars and 0 when omitted. It works the measures only; it does not decide the offsets, '
  + 'surcharge, repayment or co-contribution, a part-year or foreign resident, or the Services Australia income tests. '
  + `Sources on ${INDIVIDUAL}income-tests/.`;

const SUPER_PROJECTION_DESCRIPTION = 'A projection in AUD of one accumulation super account from 2026-27 to a retirement '
  + 'age of 60 to 75, a whole year at a time: employer contributions at their rate of salary up to the $270,830 maximum '
  + 'contribution base, 15% contributions tax on them and on salary sacrifice, after-tax contributions, a steady return '
  + 'after investment fees and tax earned on the opening balance and half the year\'s net flows, dollar and percentage '
  + 'administration fees and insurance premiums less the fund\'s 15% deduction for them; salary, contributions, fees, '
  + 'premiums and the base grow at the wage growth rate after the first year. The present value divides the final balance '
  + 'by (1 + the discount rate) per year (ASIC Instrument 2022/603 s 4: 3.7% by default; retirement at 67 by default). '
  + 'Refuses 2026-27 contributions above the $32,500 concessional or $130,000 non-concessional cap. It does not compute '
  + 'retirement income, the age pension, the low income super tax offset, co-contributions or Division 293 tax. A model '
  + 'on stated assumptions, not a prediction or a recommendation. '
  + `Sources and the reasons for each default on ${INDIVIDUAL}super-projection/.`;

/**
 * The WebMCP descriptor for the super projection calculator.
 * @param {typeof import('./super-projection.mjs').superProjection} superProjection
 */
function superProjectionTool(superProjection) {
  return tool({
    name: 'project_super_balance',
    title: 'Super projection calculator',
    description: SUPER_PROJECTION_DESCRIPTION,
    inputSchema: record({
      age: whole(15, 74, 'Age now in whole years.'),
      retirementAge: whole(15, 75, 'Retirement age in whole years; 67 when omitted; an age under 60, the preservation age, is taken as 60.'),
      balance: text('amount', 'Super balance now in AUD.'),
      salary: whole(0, 1e9, 'Salary for 2026-27 before salary sacrifice, the qualifying earnings the super guarantee is paid on, in whole AUD.'),
      employerRate: text('percent', 'Employer contributions as a per cent of salary, up to 30; "12" (the super guarantee) when omitted.'),
      salarySacrifice: text('amount', 'Salary sacrifice and personal deductible contributions for 2026-27 in AUD; "0" when omitted.'),
      afterTaxContributions: text('amount', 'After-tax contributions for 2026-27 in AUD; "0" when omitted.'),
      returnRate: text('percent', 'Return a year after investment fees and tax on earnings, per cent up to 20; "6.1" when omitted.'),
      adminFee: text('amount', 'Dollar administration fee for 2026-27 in AUD; "59" when omitted.'),
      percentFee: text('percent', 'Administration fee as a per cent of the balance a year, up to 5; "0.11" when omitted.'),
      insurancePremiums: text('amount', 'Insurance premiums for 2026-27 in AUD; "599" when omitted.'),
      wageGrowth: text('percent', 'Wage growth a year, per cent up to 10; "3.7" when omitted.'),
      discountRate: text('percent', 'Present value rate a year, per cent up to 10; "3.7" (ASIC Instrument 2022/603) when omitted.'),
    }, ['age', 'balance', 'salary']),
    run({ age, retirementAge = 67, balance, salary, employerRate = '12', salarySacrifice = '0', afterTaxContributions = '0',
      returnRate = '6.1', adminFee = '59', percentFee = '0.11', insurancePremiums = '599', wageGrowth = '3.7',
      discountRate = '3.7' }) {
      const r = superProjection({ age: String(age), retire: String(retirementAge), balance, salary: String(salary),
        employer: employerRate, sacrifice: salarySacrifice, afterTax: afterTaxContributions, returnRate, percentFee, adminFee,
        insurance: insurancePremiums, growth: wageGrowth, discount: discountRate });
      return {
        yearsProjected: r.years, retirementAge: r.retire, employerContributionsFirstYear: dollars(r.employer),
        concessionalContributionsFirstYear: dollars(r.concessional), contributionsAfterTax: dollars(r.contributed),
        earnings: dollars(r.earnings), feesAndPremiumsAfterDeduction: dollars(r.fees), balanceAtRetirement: dollars(r.balance),
        presentValue: dollars(r.present), currency: 'AUD', source: `${INDIVIDUAL}super-projection/`,
      };
    },
  });
}

const DIVISION_293_DESCRIPTION = 'Division 293 tax in AUD for one individual and income year (ITAA 1997 Division 293), '
  + 'for contributions to accumulation interests only. Division 293 income is taxable income less any assessable first '
  + 'home super saver released amount, plus income on which family trust distribution tax was paid, the reportable '
  + 'fringe benefits total and total net investment loss, less a super lump sum taxed element at the zero rate. Low tax '
  + 'contributions are the concessional contributions less excess concessional contributions over the year\'s cap, '
  + 'raised by unused cap carried forward when the total super balance just before the year was under $500,000. For 2026-27, '
  + 'juneQuarterSuperPaidInJuly2026 is left out of that excess (IT(TP)A 1997 s 291-25) and still counts as a low tax contribution. '
  + 'Taxable contributions are the lesser of the low tax contributions and the amount by which they plus Division 293 '
  + 'income exceed $250,000; the tax is 15% of them. It does not compute defined benefit interests, constitutionally '
  + 'protected funds, Commonwealth judges\' pensions, contributions the Commissioner disregarded or reallocated, or '
  + `interest, deferral or release from super. Sources on ${INDIVIDUAL}division-293/.`;

/**
 * WebMCP descriptors for the 12 individual tax calculators wired through assets/individual-tax-results.mjs,
 * keyed by the `data-calculator` name of the form whose page registers them.
 * @param {{taxEstimate: typeof import('./tax-estimate.mjs').taxEstimate,
 *   takeHomePay: typeof import('./take-home-pay.mjs').takeHomePay,
 *   studyLoanRepayment: typeof import('./study-loan.mjs').studyLoanRepayment, studyLoanYears: string[],
 *   soleTraderSetAside: typeof import('./sole-trader.mjs').soleTraderSetAside,
 *   lumpSumArrears: typeof import('./lump-sum-arrears.mjs').lumpSumArrears, receiptYears: string[],
 *   division293Tax: typeof import('./division-293.mjs').division293Tax,
 *   incomeTests: typeof import('./income-tests.mjs').incomeTests,
 *   concessionalCatchUp: typeof import('./concessional-catch-up.mjs').concessionalCatchUp, catchUpYears: string[],
 *   downsizer: typeof import('./downsizer.mjs').downsizer,
 *   incomeYears: string[], payYears: string[], soleTraderYears: string[], division293Years: string[],
 *   bonusWithholding: typeof import('./bonus-withholding.mjs').bonusWithholding,
 *   salaryPackaging: typeof import('./salary-packaging.mjs').salaryPackaging,
 *   novatedLease: typeof import('./novated-lease.mjs').novatedLease, packagingYears: string[],
 *   novatedYears: string[], superProjection: typeof import('./super-projection.mjs').superProjection,
 *   withholdingSchedule: typeof import('./withholding-schedules.mjs').withholdingSchedule, withholdingCommands: string[]}} engines
 */
export function individualTaxTools({ taxEstimate, takeHomePay, studyLoanRepayment, studyLoanYears, soleTraderSetAside,
  lumpSumArrears, receiptYears, division293Tax, incomeTests, concessionalCatchUp, catchUpYears, downsizer, incomeYears,
  payYears, soleTraderYears, division293Years, bonusWithholding, salaryPackaging, novatedLease, packagingYears,
  novatedYears, superProjection, withholdingSchedule, withholdingCommands }) {
  return {
    get 'income-tests'() { return incomeTestsTool(incomeTests); },
    get 'income-tax'() { return incomeTaxTool(taxEstimate, incomeYears); },
    get 'take-home-pay'() { return takeHomePayTool(takeHomePay, payYears, withholdingSchedule, withholdingCommands); },
    get 'study-loan'() { return studyLoanTool(TOOL_KIT, studyLoanRepayment, studyLoanYears); },
    get 'super-projection'() { return superProjectionTool(superProjection); },
    get 'sole-trader'() { return soleTraderTool(soleTraderSetAside, soleTraderYears); },
    get 'lump-sum-arrears'() { return lumpSumArrearsTool(TOOL_KIT, lumpSumArrears, receiptYears); },
    get 'division-293'() { return division293Tool({ division293Tax, division293Years }); },
    get 'concessional-catch-up'() { return concessionalCatchUpTool(TOOL_KIT, concessionalCatchUp, catchUpYears, downsizer); },
    get 'bonus-withholding'() { return bonusWithholdingTool(bonusWithholding); },
    get 'salary-packaging'() { return salaryPackagingTool(salaryPackaging, packagingYears); },
    get 'novated-lease'() { return novatedLeaseTool(novatedLease, novatedYears); },
  };
}

/**
 * WebMCP descriptor for the first home super saver calculator.
 * @param {{fhss: typeof import('./fhss.mjs').fhss}} engine
 */
export function fhssTools({ fhss }) {
  return { fhss: fhssTool(TOOL_KIT, fhss) };
}

/**
 * WebMCP descriptor for the work expenses calculator.
 * @param {{workExpenses: typeof import('./work-expenses.mjs').workExpenses, workExpensesYears: string[]}} engine
 */
export function workExpensesTools({ workExpenses, workExpensesYears }) {
  return { 'work-expenses': workExpensesTool(TOOL_KIT, workExpenses, workExpensesYears) };
}

/**
 * WebMCP descriptor for the government super amounts calculator.
 * @param {{governmentSuperAmounts: typeof import('./government-super.mjs').governmentSuperAmounts, governmentSuperYears: string[]}} engine
 */
export function governmentSuperTools({ governmentSuperAmounts, governmentSuperYears }) {
  return { 'government-super': governmentSuperTool(TOOL_KIT, governmentSuperAmounts, governmentSuperYears) };
}

/**
 * WebMCP descriptor for the account-based pension minimum payment calculator.
 * @param {import('./webmcp-individual-retirement.mjs').PensionEngine} engine
 */
export function pensionMinimumTools(engine) {
  return { 'pension-minimum': pensionMinimumTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the transfer balance account and excess contributions calculator.
 * @param {import('./webmcp-individual-retirement.mjs').TransferBalanceEngine} engine
 */
export function transferBalanceTools(engine) {
  return { 'transfer-balance': transferBalanceTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the 183-day residency day count.
 * @param {import('./webmcp-individual-residency.mjs').ResidencyEngine} engine
 */
export function residencyDaysTools(engine) {
  return { 'residency-days': residencyDaysTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the defined benefit income cap.
 * @param {import('./webmcp-individual-db-income-cap.mjs').DbIncomeCapEngine} engine
 */
export function dbIncomeCapTools(engine) {
  return { 'defined-benefit-income-cap': dbIncomeCapTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the foreign pension undeducted purchase price.
 * @param {import('./webmcp-individual-foreign-pension.mjs').ForeignPensionEngine} engine
 */
export function foreignPensionTools(engine) {
  return { 'foreign-pension-upp': foreignPensionTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the scholarship exemption check.
 * @param {import('./webmcp-individual-scholarship.mjs').ScholarshipEngine} engine
 */
export function scholarshipTools(engine) {
  return { 'scholarship-exemption': scholarshipTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for super crystallisation at 30 June 2007.
 * @param {import('./webmcp-individual-crystallisation.mjs').CrystallisationEngine} engine
 */
export function crystallisationTools(engine) {
  return { 'super-crystallisation': crystallisationTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the HELP indexation calculator.
 * @param {import('./webmcp-individual-help.mjs').HelpIndexationEngine} engine
 */
export function helpIndexationTools(engine) {
  return { 'help-indexation': helpIndexationTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the 'do I need to lodge' test.
 * @param {import('./webmcp-individual-lodgment.mjs').LodgmentEngine} engine
 */
export function lodgmentRequiredTools(engine) {
  return { 'lodgment-required': lodgmentRequiredTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the employee share scheme discount calculator.
 * @param {import('./webmcp-individual-ess.mjs').EssDiscountEngine} engine
 */
export function essDiscountTools(engine) {
  return { 'ess-discount': essDiscountTool(TOOL_KIT, engine) };
}

/** The WebMCP descriptor for the income tests calculator.
 * @param {typeof import('./income-tests.mjs').incomeTests} incomeTests */
function incomeTestsTool(incomeTests) {
  return tool({
    name: 'calculate_income_tests',
    title: 'Income tests calculator',
    description: INCOME_TESTS_DESCRIPTION,
    inputSchema: record(Object.fromEntries(INCOME_TEST_INPUTS.map(([name, , description]) => [name, dollarsOnly(description)])),
      ['taxableIncome']),
    run(input) {
      const parts = Object.fromEntries(INCOME_TEST_INPUTS.map(([name, key]) => [key, String(input[name] ?? 0)])); // eslint-disable-line security/detect-object-injection -- name is a fixed input name from INCOME_TEST_INPUTS
      const r = incomeTests(/** @type {import('./income-tests.mjs').IncomeTestParts} */ ({ ...parts, resident: true }));
      return {
        incomeForSurchargePurposes: dollars(r.surchargeIncome), division293Income: dollars(r.division293Income),
        rebateIncome: dollars(r.rebateIncome), repaymentIncome: dollars(r.repaymentIncome),
        adjustedTaxableIncome: dollars(r.adjustedTaxableIncome), coContributionTotalIncome: dollars(r.coContributionIncome),
        reportableFringeBenefitsTotal: dollars(r.fringeTotal), adjustedFringeBenefitsTotal: dollars(r.adjustedFringe),
        totalNetInvestmentLoss: dollars(r.losses), reportableSuperContributions: dollars(r.contributions),
        currency: 'AUD', source: `${INDIVIDUAL}income-tests/`,
      };
    },
  });
}

/** The WebMCP descriptor for the Division 293 tax calculator.
 * @param {{division293Tax: typeof import('./division-293.mjs').division293Tax, division293Years: string[]}} engines */
function division293Tool({ division293Tax, division293Years }) {
  return tool({
    name: 'calculate_division_293_tax',
    title: 'Division 293 tax calculator',
    description: DIVISION_293_DESCRIPTION,
    inputSchema: record({
      incomeYear: choice(division293Years, `Income year, ${division293Years.at(-1)} to ${division293Years[0]}.`),
      accumulationOnly: { type: 'boolean', description: 'true when every contribution is to an accumulation interest; false refuses.' },
      taxableIncome: whole(0, 1e9, 'Taxable income in whole AUD, including any excess concessional contributions assessed.'),
      reportableFringeBenefits: dollarsOnly('Reportable fringe benefits total.'),
      totalNetInvestmentLoss: dollarsOnly('Total net investment loss, financial and rental.'),
      familyTrustDistributionIncome: dollarsOnly('Income on which family trust distribution tax was paid.'),
      assessableFhssReleasedAmount: dollarsOnly('Assessable first home super saver released amount in taxable income.'),
      zeroRateLumpSum: dollarsOnly('Taxable component of a super lump sum taxed at 0% (s 301-20(3)), received from preservation age to under 60: 2023-24 and earlier only.'),
      concessionalContributions: text('amount', 'Concessional contributions for the financial year in AUD with at most 2 decimal places.'),
      juneQuarterSuperPaidInJuly2026: text('amount', 'Optional, 2026-27 only: the part of concessionalContributions that an employer made between 1 and '
        + '28 July 2026 for the June 2026 quarter as super guarantee or because an industrial instrument required it, without salary sacrifice, in AUD.'),
      unusedCapCarriedForward: text('amount', 'Unapplied unused concessional cap from the previous 5 years in AUD; "0" when omitted.'),
      totalSuperBalanceUnder500k: { type: 'boolean', description: 'true when the total super balance just before the year was under $500,000; false when omitted.' },
    }, ['incomeYear', 'accumulationOnly', 'taxableIncome', 'concessionalContributions']),
    run({ incomeYear, accumulationOnly, taxableIncome, reportableFringeBenefits = 0, totalNetInvestmentLoss = 0,
      familyTrustDistributionIncome = 0, assessableFhssReleasedAmount = 0, zeroRateLumpSum = 0, concessionalContributions,
      juneQuarterSuperPaidInJuly2026, unusedCapCarriedForward = '0', totalSuperBalanceUnder500k = false }) {
      const r = division293Tax({ year: incomeYear, interests: accumulationOnly ? 'accumulation' : 'other',
        taxable: String(taxableIncome), fringe: String(reportableFringeBenefits), losses: String(totalNetInvestmentLoss),
        trust: String(familyTrustDistributionIncome), fhss: String(assessableFhssReleasedAmount), lumpSum: String(zeroRateLumpSum),
        concessional: concessionalContributions, juneQuarter: juneQuarterSuperPaidInJuly2026, unused: unusedCapCarriedForward, balanceUnder: totalSuperBalanceUnder500k });
      return {
        division293Income: dollars(r.income), concessionalContributionsCap: dollars(r.cap), unusedCapApplied: dollars(r.carried),
        juneQuarterSuperLeftOut: dollars(r.disregarded ?? 0), excessConcessionalContributions: dollars(r.excess), lowTaxContributions: dollars(r.low), overThreshold: dollars(r.over),
        taxableContributions: dollars(r.taxable), division293Tax: dollars(r.tax), roomUnderThreshold: dollars(r.room),
        currency: 'AUD', source: `${INDIVIDUAL}division-293/`,
      };
    },
  });
}
