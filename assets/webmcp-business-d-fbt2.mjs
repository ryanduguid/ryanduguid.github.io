// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptors for FBT debt waiver, FBT expense payment, FBT property and FBT residual. Imported by assets/webmcp-business-d.mjs.

import { FBT_DEBT_WAIVER_YEARS, FBT_RESIDUAL_YEAR, RESIDUAL_METHODS } from './fbt-benefits.mjs';
import { checkModeFields } from './webmcp-business-c-workforce.mjs';

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

const IN_HOUSE_PROPERTY_METHODS = [
  'in-house-salary-packaging',
  'in-house-trade-price',
  'in-house-public-price',
  'in-house-produced-other',
  'in-house-acquired',
  'in-house-other',
];

const PROPERTY_METHODS = [
  ...IN_HOUSE_PROPERTY_METHODS,
  'external-cost-price',
  'external-expenditure',
  'external-notional-value',
];

const EXPENSE_PAYMENT_METHODS = [
  'external',
  ...IN_HOUSE_PROPERTY_METHODS,
  'in-house-residual-salary-packaging',
  'in-house-residual-public-price',
  'in-house-residual-other',
];

const PRICE_ONLY_METHODS = new Set([
  'in-house-trade-price',
  'in-house-public-price',
  'external-cost-price',
  'external-expenditure',
  'in-house-residual-public-price',
]);

const BOTH_VALUE_METHODS = new Set(['in-house-acquired']);

/**
 * Builds per-method allowed and required field maps for FBT property and expense payment rules.
 * @param {string[]} methods
 */
function buildValuationMaps(methods) {
  /** @type {Map<string, Set<string>>} */
  const allowed = new Map();
  /** @type {Map<string, string[]>} */
  const required = new Map();
  for (const method of methods) {
    if (method === 'external') {
      allowed.set(method, new Set(['incomeUsePercent', 'portionDeduction']));
      required.set(method, []);
      continue;
    }
    const needsPrice = PRICE_ONLY_METHODS.has(method) || BOTH_VALUE_METHODS.has(method);
    const needsNotional = !PRICE_ONLY_METHODS.has(method);
    const hasSection62 = method.startsWith('in-house-') && !method.endsWith('-salary-packaging');
    const req = [...(needsPrice ? ['price'] : []), ...(needsNotional ? ['notionalValue'] : [])];
    allowed.set(method, new Set([...req, ...(hasSection62 ? ['inHouseReductionAvailable'] : [])]));
    required.set(method, req);
  }
  return { allowed, required };
}

const PROPERTY_COMMON = new Set(['method', 'employeeContribution', 'incomeUsePercent', 'contributionDeduction']);
const PROPERTY_MAPS = buildValuationMaps(PROPERTY_METHODS);

const EXPENSE_COMMON = new Set(['method', 'expenditure', 'paidOrReimbursed', 'employeeContribution']);
const EXPENSE_MAPS = buildValuationMaps(EXPENSE_PAYMENT_METHODS);

/**
 * Formats the shared BenefitValue shape returned by fbtProperty and fbtExpensePayment.
 * @param {import('./fbt-benefits.mjs').BenefitValue} r
 * @param {string} method
 * @param {(value: number) => string} dollars
 * @param {string} source
 */
function formatBenefitValue(r, method, dollars, source) {
  const deductible = r.grossDeduction === undefined ? {} : {
    grossDeduction: dollars(r.grossDeduction),
    // fbt-benefits.mjs gives these 4 figures together.
    deductionApplied: dollars(/** @type {number} */ (r.deductionApplied)),
    notionalDeduction: dollars(/** @type {number} */ (r.notionalDeduction)),
    otherwiseDeductibleReduction: dollars(/** @type {number} */ (r.reduction)),
  };
  return {
    fbtYearEnding: '2027-03-31',
    method,
    grossValue: dollars(r.gross),
    ...(r.recipientsPortion === undefined ? {} : { recipientsPortion: dollars(r.recipientsPortion) }),
    contributionApplied: dollars(r.contributionApplied),
    excessContribution: dollars(r.excess),
    valueAfterContribution: dollars(r.valueAfterContribution),
    ...deductible,
    ...(r.inHouseReduction === undefined ? {} : { inHouseReduction: dollars(r.inHouseReduction) }),
    taxableValue: dollars(r.taxableValue),
    currency: 'AUD',
    source,
  };
}

/** @param {ToolKit} kit @param {BusinessCalculators['fbtProperty']} fbtProperty */
export function fbtPropertyTool(kit, fbtProperty) {
  const { text, choice, record, tool, dollars, CALCULATORS } = kit;
  return tool({
    name: 'calculate_fbt_property',
    title: 'FBT property calculator',
    description: 'Taxable value in AUD of one property fringe benefit for the FBT year ending 31 March 2027 under '
      + 'Division 11 of the Fringe Benefits Tax Assessment Act 1986: 6 in-house property rules (s 42(1)) and 3 '
      + 'external property rules (s 43), less employee contributions, the otherwise deductible rule (s 44(1)) and '
      + 'the employee\'s remaining $1,000 in-house reduction (s 62, excluding salary packaging). Refuses fields '
      + 'belonging to another valuation rule and deductions exceeding the employee\'s contribution. Stops at '
      + 'taxable value without gross-up or FBT, and does not cover airline transport, car property benefits or '
      + 'Division 13 exemptions.',
    inputSchema: record({
      method: choice(PROPERTY_METHODS, 'Property valuation rule under s 42(1) or s 43.'),
      price: text('cost', 'Price-based rules and in-house-acquired: lowest trade/public price, arm\'s length purchase price, cost price or third-party expenditure including GST, in AUD.'),
      notionalValue: text('cost', 'Notional-value rules and in-house-acquired: arm\'s length notional value in AUD (s 136(1)).'),
      employeeContribution: text('cost', 'Employee contribution paid for the property in AUD; "0" when omitted.'),
      incomeUsePercent: text('percent', 'Share of use giving the employee a once-only income tax deduction (0 to 100%); "0" when omitted.'),
      contributionDeduction: text('cost', 'Deduction the employee could claim for their contribution in AUD (no more than employeeContribution); "0" when omitted.'),
      inHouseReductionAvailable: text('cost', 'In-house rules other than salary packaging: remaining portion of the employee\'s $1,000 s 62 annual reduction in AUD (0 to 1000); "0" when omitted.'),
    }, ['method']),
    run(input) {
      checkModeFields(input, input.method, PROPERTY_MAPS.allowed, PROPERTY_MAPS.required, PROPERTY_COMMON);
      const {
        method, price = '0', notionalValue = '0', employeeContribution = '0',
        incomeUsePercent = '0', contributionDeduction = '0', inHouseReductionAvailable = '0',
      } = input;
      const r = fbtProperty({
        method, price, notional: notionalValue, contribution: employeeContribution,
        incomeUse: incomeUsePercent, contributionDeduction, available: inHouseReductionAvailable,
      });
      return formatBenefitValue(r, method, dollars, `${CALCULATORS}fbt-property/`);
    },
  });
}

/** @param {ToolKit} kit @param {BusinessCalculators['fbtExpensePayment']} fbtExpensePayment */
export function fbtExpensePaymentTool(kit, fbtExpensePayment) {
  const { text, choice, record, tool, dollars, CALCULATORS } = kit;
  return tool({
    name: 'calculate_fbt_expense_payment',
    title: 'FBT expense payment calculator',
    description: 'Taxable value in AUD of one expense payment fringe benefit for the FBT year ending 31 March 2027 '
      + 'under Division 5 of the Fringe Benefits Tax Assessment Act 1986: external payment or reimbursement (s 23) '
      + 'with the otherwise deductible rule (s 24(1)), or an in-house property or residual expense payment (s 22A) '
      + 'less the recipient\'s portion (s 136(1)) and remaining $1,000 s 62 in-house reduction (excluding salary '
      + 'packaging). Refuses mismatched rule fields, otherwise deductible inputs on in-house expense payments '
      + '(s 24(1)(b)(i)) and payments exceeding the employee\'s expenditure. Stops at taxable value without gross-up '
      + 'or FBT.',
    inputSchema: record({
      method: choice(EXPENSE_PAYMENT_METHODS, '"external" (s 23) or one of the 9 in-house property or residual valuation rules (s 22A).'),
      expenditure: text('cost', 'Employee\'s expenditure before any reimbursement, in AUD.'),
      paidOrReimbursed: text('cost', 'Employer\'s payment or reimbursement of that expenditure, in AUD (no more than expenditure).'),
      employeeContribution: text('cost', 'Employee contribution towards the employer\'s payment in AUD; "0" when omitted.'),
      incomeUsePercent: text('percent', 'External only: share of the expenditure giving a once-only deduction (0 to 100%); "0" when omitted.'),
      portionDeduction: text('cost', 'External only: employee\'s deduction for the recipient\'s portion they bore in AUD; "0" when omitted.'),
      price: text('cost', 'In-house price rules and in-house-acquired: lowest or arm\'s length price including GST, in AUD.'),
      notionalValue: text('cost', 'In-house notional-value rules and in-house-acquired: arm\'s length notional value in AUD.'),
      inHouseReductionAvailable: text('cost', 'In-house rules other than salary packaging: remaining portion of the employee\'s $1,000 s 62 reduction in AUD (0 to 1000); "0" when omitted.'),
    }, ['method', 'expenditure', 'paidOrReimbursed']),
    run(input) {
      checkModeFields(input, input.method, EXPENSE_MAPS.allowed, EXPENSE_MAPS.required, EXPENSE_COMMON);
      const {
        method, expenditure, paidOrReimbursed, employeeContribution = '0', incomeUsePercent = '0',
        portionDeduction = '0', price = '0', notionalValue = '0', inHouseReductionAvailable = '0',
      } = input;
      const r = fbtExpensePayment({
        method, expenditure, paid: paidOrReimbursed, contribution: employeeContribution,
        incomeUse: incomeUsePercent, portionDeduction, price, notional: notionalValue,
        available: inHouseReductionAvailable,
      });
      return formatBenefitValue(r, method, dollars, `${CALCULATORS}fbt-expense-payment/`);
    },
  });
}

/** @param {ToolKit} kit @param {BusinessCalculators['fbtDebtWaiver']} fbtDebtWaiver */
export function fbtDebtWaiverTool(kit, fbtDebtWaiver) {
  const { text, choice, flag, record, tool, dollars, CALCULATORS } = kit;
  return tool({
    name: 'calculate_fbt_debt_waiver',
    title: 'FBT debt waiver calculator',
    description: 'Taxable value, Type 2 grossed-up taxable value and FBT in AUD for one debt waiver fringe benefit under '
      + 'Division 3 (sections 14 and 15) of the Fringe Benefits Tax Assessment Act 1986 for FBT years 2017-18 to 2026-27 '
      + '(47% FBT rate; Type 2 gross-up worked at exact 1 ÷ 0.53, published as 1.8868, because under section 149A and '
      + 'ATO FBT guide chapter 8 section 8.2 GST does not affect debt waiver fringe benefits). Under section 15, the '
      + 'taxable value is the full amount of the payment or repayment waived, with no recipient\'s contribution reduction '
      + 'and no otherwise deductible rule. Assumes a non-exempt employment-related debt waiver and does not assess the '
      + 'section 58P minor benefits exemption (qualifying infrequent and irregular benefits under $300, as recognised in '
      + 'TD 2008/11 paragraph 14). A genuine commercial bad debt written off solely for commercial reasons is not '
      + 'a debt waiver fringe benefit (returns nil taxable value and FBT). Refuses non-positive, invalid or unsupported '
      + 'FBT year inputs.',
    inputSchema: record({
      amountWaived: text('cost', 'Amount of the debt payment or repayment waived by the employer, in AUD (more than 0, up to 1,000,000,000).'),
      fbtYear: choice(FBT_DEBT_WAIVER_YEARS, 'FBT year (1 April to 31 March), from "2017-18" to "2026-27"; "2026-27" when omitted.'),
      commercialBadDebt: flag('True if the debt was written off solely as a genuine commercial bad debt (not in respect of employment), giving nil FBT. False when omitted.'),
    }, ['amountWaived']),
    run({ amountWaived, fbtYear = '2026-27', commercialBadDebt = false }) {
      const r = fbtDebtWaiver({ waived: amountWaived, fbtYear, commercialBadDebt });
      return {
        fbtYear,
        fringeBenefit: r.fringeBenefit,
        grossUpType: 2,
        grossUpRate: '1.8868',
        fbtRatePercent: '47',
        taxableValue: dollars(r.taxableValue),
        grossedUpTaxableValue: dollars(r.grossedUp),
        fbt: dollars(r.fbt),
        currency: 'AUD',
        source: `${CALCULATORS}fbt-debt-waiver/`,
      };
    },
  });
}

const RESIDUAL_S62_ELIGIBLE = new Set(['in-house-public-price', 'in-house-notional']);

/** Validates conditional period and section 62 fields on the FBT residual WebMCP input.
 * @param {Record<string, unknown>} input */
function checkResidualToolInput(input) {
  const method = /** @type {string} */ (input.method);
  const periodType = /** @type {string} */ (input.periodType ?? 'non-period');
  if (periodType === 'non-period' && (input.periodStart !== undefined || input.periodEnd !== undefined)) {
    throw new Error('periodStart and periodEnd apply only when periodType is "period".');
  }
  if (periodType === 'period' && (input.periodStart === undefined || input.periodEnd === undefined)) {
    throw new Error('periodStart and periodEnd are required when periodType is "period".');
  }
  if (input.inHouseReductionAvailable !== undefined && !RESIDUAL_S62_ELIGIBLE.has(method)) {
    if (method === 'in-house-salary-packaging') {
      throw new Error('inHouseReductionAvailable is not available for a salary-packaged in-house residual benefit (subsection 62(2)).');
    }
    throw new Error('inHouseReductionAvailable applies only to eligible in-house residual fringe benefits, not external benefits (section 62).');
  }
}

/** @param {ToolKit} kit @param {BusinessCalculators['fbtResidual']} fbtResidual */
export function fbtResidualTool(kit, fbtResidual) {
  const { text, choice, flag, record, tool, dollars, CALCULATORS } = kit;
  return tool({
    name: 'calculate_fbt_residual',
    title: 'FBT residual fringe benefits calculator',
    description: 'Taxable value, grossed-up taxable value and FBT in AUD for one residual fringe benefit for the FBT '
      + 'year ending 31 March 2027 under Division 12 (sections 45 to 52) of the Fringe Benefits Tax Assessment Act 1986 '
      + '(Compilation No. 97, C2026C00332, 1 July 2026): in-house non-period (s 48) and period (s 49) rules distinguishing '
      + '75% lowest public price, 75% fallback notional value and 100% salary-packaged notional value, and external '
      + 'non-period (s 50) and period (s 51) rules (with ss 50(b) and 51(b) limited to arm\'s length expenditure to a '
      + 'provider other than the employer or an associate; non-arm\'s length or associate cases use external-notional). Uses '
      + '47% FBT rate and exact statutory Type 1 (s 5B(1B), published as 2.0802, where the employer or provider is entitled '
      + 'to GST credits for providing the benefit, not merely GST on an invoice) or Type 2 (s 5B(1C), published as 1.8868) '
      + 'gross-up. Explicitly refuses airline transport and specialist concessions ("specialist-airline-transport", ss 48(ab) '
      + 'and 49(ab)) and continuous period spans crossing 31 March (s 46); regular billing-period benefits (s 46(2) and '
      + 's 149(1)(b)) are valued as non-period in the FBT year payment becomes due and payable without splitting across 31 '
      + 'March. Flags external benefits strictly under $300 for s 58P minor benefits review without exempting automatically, '
      + 'marks in-house benefits as ineligible for s 58P (s 58P(1)(c)), applies an optional remaining annual s 62 balance '
      + 'up to $1,000 for eligible in-house benefits outside salary packaging only (default "0"; refused for external and '
      + 'salary-packaged benefits under s 62(2)), and excludes the s 52 otherwise deductible rule and ss 47 and 47A exemptions.',
    inputSchema: record({
      method: choice(RESIDUAL_METHODS, 'Residual valuation rule under ss 48-51 (external-expenditure requires arm\'s length expenditure to a provider other than the employer or an associate; use external-notional for non-arm\'s length or associate cases), or "specialist-airline-transport" (explicitly refused).'),
      periodType: choice(['non-period', 'period'], '"non-period" (ss 48, 50; also use for s 46(2) and s 149(1)(b) regular billing-period benefits in the FBT year payment becomes due and payable without splitting across 31 March) or "period" (ss 46, 49, 51, continuous period wholly within 2026-27); "non-period" when omitted.'),
      valuationAmount: text('cost', 'Base valuation amount for the chosen rule (lowest public price, arm\'s length cost/expenditure or notional value, including GST) in AUD (more than 0, up to 1,000,000,000). For period benefits, enter the value for the selected dates only: periodStart and periodEnd validate the FBT year and do not scale or apportion the amount.'),
      employeeContribution: text('cost', 'Employee contribution paid for the residual benefit in AUD; "0" when omitted.'),
      inHouseReductionAvailable: text('cost', 'Eligible in-house rules outside salary packaging only: independently established unused balance of the employee\'s $1,000 s 62 annual aggregate reduction in AUD (0 to 1000); "0" when omitted. Refused for external or salary-packaged benefits.'),
      gstCreditEntitled: flag('True if the employer or provider is entitled to GST credits in respect of providing the benefit (Type 1 gross-up, 2.0802; not merely whether an invoice includes GST); false for Type 2 gross-up (1.8868).'),
      periodStart: text('date', 'Period benefits only: start date in YYYY-MM-DD (must fall wholly within 2026-04-01 to 2027-03-31; spans crossing 31 March are refused under s 46).'),
      periodEnd: text('date', 'Period benefits only: end date in YYYY-MM-DD (must fall wholly within 2026-04-01 to 2027-03-31; spans crossing 31 March are refused under s 46).'),
    }, ['method', 'valuationAmount', 'gstCreditEntitled']),
    run(input) {
      if (input.method !== 'specialist-airline-transport') checkResidualToolInput(input);
      const {
        method, periodType = 'non-period', valuationAmount, employeeContribution = '0',
        inHouseReductionAvailable = '0', gstCreditEntitled, periodStart, periodEnd,
      } = input;
      const r = fbtResidual({
        method, periodType, amount: valuationAmount, contribution: employeeContribution,
        available: inHouseReductionAvailable, type: gstCreditEntitled ? '1' : '2',
        ...(periodType === 'period' ? { periodStart, periodEnd } : {}),
      }, FBT_RESIDUAL_YEAR);
      return {
        fbtYearEnding: `${FBT_RESIDUAL_YEAR.ended}-03-31`,
        method,
        periodType,
        provision: r.provision,
        inHouse: r.inHouse,
        ...(r.periodDays === undefined ? {} : { periodDays: r.periodDays }),
        grossValue: dollars(r.gross),
        contributionApplied: dollars(r.contributionApplied),
        excessContribution: dollars(r.excess),
        valueAfterContribution: dollars(r.valueAfterContribution),
        section62Eligible: r.section62Eligible,
        section62Status: r.section62Status,
        inHouseReduction: dollars(r.inHouseReduction),
        taxableValue: dollars(r.taxableValue),
        minorBenefitStatus: r.minorBenefitStatus,
        minorBenefitAutoExempt: false,
        otherwiseDeductibleApplied: false,
        grossUpType: gstCreditEntitled ? 1 : 2,
        grossUpRate: gstCreditEntitled ? FBT_RESIDUAL_YEAR.type1GrossUp : FBT_RESIDUAL_YEAR.type2GrossUp,
        fbtRatePercent: FBT_RESIDUAL_YEAR.fbtRate,
        grossedUpTaxableValue: dollars(r.grossedUp),
        fbt: dollars(r.fbt),
        currency: 'AUD',
        source: `${CALCULATORS}fbt-residual/`,
      };
    },
  });
}
