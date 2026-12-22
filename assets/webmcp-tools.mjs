// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { businessCohortATools } from './webmcp-business-a.mjs';
import { businessCohortBTools } from './webmcp-business-b.mjs';
import { businessCohortCTools } from './webmcp-business-c.mjs';
import { businessCohortDTools } from './webmcp-business-d.mjs';
import { businessCohortETools } from './webmcp-business-e.mjs';
import { businessS6Tools } from './webmcp-business-s6.mjs';
import { businessS8Tools } from './webmcp-business-s8.mjs';
import { stateDutyTools } from './webmcp-state-duties.mjs';
import { casualOvertimeTool } from './webmcp-casual-overtime.mjs';
import { contractorEmployeeTool } from './webmcp-contractor-employee.mjs';
import { esicTool, vacancyFeeTool } from './webmcp-esic-vacancy.mjs';
import { cgtParcelsTool } from './webmcp-cgt-parcels.mjs';
import { paydayCashflowTool } from './webmcp-payday-cashflow.mjs';
import { portableLslLevyTool } from './webmcp-portable-lsl-levy.mjs';
import { taxInvoiceTools } from './webmcp-tax-invoice.mjs';
import { businessS1Tools } from './webmcp-business-s1.mjs';
import { businessCohortFTools } from './webmcp-business-f.mjs';
import { cryptoCgtTool } from './webmcp-crypto-cgt.mjs';
import { nonResidentWithholdingTool } from './webmcp-non-resident-withholding.mjs';
import { endorsementReviewTool } from './webmcp-endorsement-review.mjs';
import { identifierCheckTool } from './webmcp-abn-acn-check.mjs';
import { TOOL_KIT } from './webmcp-core.mjs';
import { coreTools } from './webmcp-business-base.mjs';
export { coreTools };
export * from './webmcp-core.mjs';

/** Tools keyed by the `data-calculator` name of the form whose page registers them.
 * @param {Pick<typeof import('./business-calculators.mjs'), 'gst' | 'div7aMinimumRepayment' | 'financeSchedule' | 'interestByIncomeYear'
 *   | 'lease' | 'breakEven' | 'companyTax' | 'foreignSurcharge' | 'firbApplicationFee' | 'longServiceLeave'
 *   | 'fuelTaxCredits' | 'borrowingSchedule' | 'BORROWING_YEARS'
 *   | 'asicFee' | 'ASIC_FEES' | 'atoPenaltiesInterest' | 'ATO_PENALTY_YEARS' | 'businessUse' | 'fixedFee' | 'fixedFeeQuote'
 *   | 'frankingAccount' | 'FRANKING_EVENTS' | 'gicPaymentPlan' | 'gstMarginScheme' | 'hourlyRate'
 *   | 'luxuryCarTax' | 'LCT_YEARS' | 'LCT_THRESHOLDS' | 'margin' | 'objectionDeadline' | 'variance'
 *   | 'vehicleClass' | 'wineEqualisationTax' | 'WET_YEARS'
 *   | 'cashForecast' | 'cashWeekDates' | 'lowValuePool' | 'smallBusinessPool' | 'capitalWorks' | 'POOL_YEARS'
 *   | 'div7aSchedule' | 'firstHomeOwnerGrant' | 'firstHomeDuty' | 'FHOG' | 'FHOG_FIRST' | 'FHOG_LAST' | 'FHOG_HOMES'
 *   | 'paygInstalment' | 'payrollTax' | 'payrollTaxGroupStated' | 'PAYROLL_GROUP_YEARS' | 'payrollTaxMonthly' | 'PAYROLL_MONTHLY_YEARS' | 'PAYROLL_MONTHLY_PLACES' | 'PAYROLL_MONTHLY_MONTHS' | 'payrollTaxReconcile' | 'PAYROLL_RECONCILE_PLACES' | 'PAYROLL_RECONCILE_YEARS' | 'salaryDividend' | 'paydaySuperCharge' | 'quarterlySgCharge' | 'staffCost'
 *   | 'capitalGain' | 'cgtConcessions' | 'pcgRisk' | 'pcgAllocation' | 'psiDetermination' | 'RENTAL_YEARS'
 *   | 'rentalProperty' | 'SBT_YEARS' | 'superBenefitTax' | 'SWH_FIRST_DAY' | 'superWithholding' | 'DASP_YEARS'
 *   | 'daspTax' | 'unusedLeave' | 'WC_SCHEMES' | 'workersCompensation'
 *   | 'businessDays' | 'businessDaysResult' | 'division296' | 'fbtCar' | 'fbtEvExemption' | 'fbtCarParking' | 'fbtExpensePayment'
 *   | 'fbtLoan' | 'fbtMealEntertainment' | 'fbtProperty' | 'landTaxYear' | 'terminationPayment' | 'landTransferDuty'
 *   | 'rdTaxOffset' | 'RD_YEARS' | 'gstAdjustment' | 'percentFraction' | 'GST_WORKSHEETS' | 'GST_ADJUSTMENT_YEARS' | 'gstCorrection'
 *   | 'GST_CORRECTION_YEARS'
 *   | 'helpToBuy' | 'HELP_TO_BUY_YEARS' | 'HELP_TO_BUY_AREAS' | 'HELP_TO_BUY_FACTS'
 *   | 'homeGuarantee' | 'HOME_GUARANTEE_YEARS' | 'HOME_GUARANTEE_STREAMS' | 'HOME_GUARANTEE_AREAS'
 *   | 'HOME_GUARANTEE_FIRST_FACTS' | 'HOME_GUARANTEE_FAMILY_FACTS' | 'HOME_GUARANTEE_LOAN_FACTS'
 *   | 'agePension' | 'agePensionYear' | 'AGE_PENSION_FACTS' | 'AGE_PENSION_CIRCUMSTANCES'
 *   | 'jobseekerPayment' | 'JOBSEEKER_YEARS' | 'JOBSEEKER_FACTS' | 'JOBSEEKER_SITUATIONS' | 'JOBSEEKER_PARTNERS'
 *   | 'deferredTax' | 'DEFERRED_TAX_YEARS' | 'soleTraderCompany' | 'SOLE_TRADER_COMPANY_YEARS' | 'casualOvertime'
 *   | 'contractorEmployee' | 'CONTRACTOR_YEARS' | 'paydayCashflow' | 'taxInvoice' | 'TREATMENTS' | 'MAX_LINES'
 *   | 'trustStreaming' | 'TRUST_STREAMING_ROWS' | 'touristRefund' | 'TOURIST_REFUND_YEARS'
 *   | 'gstFoodRetailer' | 'GST_FOOD_METHODS' | 'GST_FOOD_YEARS'
 *   | 'deferredRevenue' | 'DEFERRED_REVENUE_YEARS' | 'impairmentTest' | 'IMPAIRMENT_TEST_YEARS'
 *   | 'tofaAccruals' | 'TOFA_YEARS' | 'TOFA_ELECTIONS' | 'TOFA_ENTITIES'
 *   | 'businessCapitalExpenditure' | 'BLACKHOLE_YEARS'
 *   | 'companyTaxStatement' | 'fbtDebtWaiver' | 'fbtHousing' | 'fbtLafha' | 'fbtResidual' | 'fbtReturn' | 'ITEM_23' | 'FBT_EMPLOYER_KINDS'
 *   | 'fbtInstalment' | 'FBT_REASONS'
 *   | 'instantAssetWriteOff' | 'IAWO_YEARS' | 'leaveProvisions' | 'LEAVE_YEARS'
 *   | 'smsfTax' | 'SMSF_YEARS'
 *   | 'tradingStock' | 'TRADING_STOCK_YEARS' | 'prepayments' | 'PREPAYMENT_YEARS' | 'alcoholExcise' | 'ALCOHOL_YEARS'
 *   | 'consolidationEliminations' | 'CONSOLIDATION_YEARS' | 'thinCapitalisation' | 'THIN_CAPITALISATION_YEARS'
 *   | 'thinCapitalisationFinancialAdi' | 'THIN_CAPITALISATION_FINANCIAL_ADI_YEARS'
 *   | 'rentAssistance' | 'RENT_ASSISTANCE_YEARS' | 'RENT_ASSISTANCE_SITUATIONS' | 'RENT_ASSISTANCE_FACTS'
 *   | 'ftbPartB' | 'FTB_PART_B_YEARS'
 *   | 'cryptoCgt' | 'CRYPTO_CGT_YEARS' | 'debtForgiveness' | 'DEBT_FORGIVENESS_YEARS'
 *   | 'cgtRollover' | 'CGT_ROLLOVER_YEARS' | 'bookToTax' | 'BOOK_TO_TAX_YEARS'
 *   | 'smsfMemberAllocation' | 'SMSF_ALLOCATION_YEARS' | 'SMSF_ACCOUNT_KINDS' | 'SMSF_TRANSACTION_TYPES'
 *   | 'foreignResidentWithholding' | 'FRCGW_YEARS' | 'partnershipNetIncome' | 'trustLossTests'
 *   | 'motorVehicleDuty' | 'insuranceDuty' | 'INSURANCE_CLASSES' | 'vicPropertyTaxes'
 *   | 'nonResidentWithholding' | 'NRW_YEARS'
 *   | 'endorsementReview' | 'ENDORSEMENT_WORKSHEETS' | 'identifierCheck' | 'IDENTIFIER_KINDS'
 *   | 'esic' | 'ESIC_YEARS' | 'residentialVacancyFee' | 'RVF_YEARS' | 'portableLslLevy' | 'PLSL_YEARS'
 *   | 'cgtParcels'>} calculate */
export function calculatorTools(calculate) {
  return {
    ...coreTools(calculate),
    ...businessCohortATools(TOOL_KIT, calculate),
    ...businessCohortBTools(TOOL_KIT, calculate),
    ...businessCohortCTools(TOOL_KIT, calculate),
    ...businessCohortDTools(TOOL_KIT, calculate),
    ...businessCohortETools(TOOL_KIT, calculate),
    ...businessS6Tools(TOOL_KIT, calculate),
    ...businessS8Tools(TOOL_KIT, calculate),
    'casual-overtime': casualOvertimeTool(TOOL_KIT, calculate.casualOvertime),
    'contractor-employee': contractorEmployeeTool(TOOL_KIT, calculate),
    'cgt-parcels': cgtParcelsTool(TOOL_KIT, calculate.cgtParcels),
    'payday-cashflow': paydayCashflowTool(TOOL_KIT, calculate.paydayCashflow),
    ...taxInvoiceTools(TOOL_KIT, calculate),
    ...businessS1Tools(TOOL_KIT, calculate),
    ...businessCohortFTools(TOOL_KIT, calculate),
    'crypto-cgt': cryptoCgtTool(TOOL_KIT, calculate.cryptoCgt, calculate.CRYPTO_CGT_YEARS),
    ...stateDutyTools(TOOL_KIT, calculate),
    'non-resident-withholding': nonResidentWithholdingTool(TOOL_KIT, calculate),
    'endorsement-review': endorsementReviewTool(TOOL_KIT, calculate),
    'abn-acn-check': identifierCheckTool(TOOL_KIT, calculate),
    esic: esicTool(TOOL_KIT, calculate),
    'residential-vacancy-fee': vacancyFeeTool(TOOL_KIT, calculate),
    'portable-lsl-levy': portableLslLevyTool(TOOL_KIT, calculate),
  };
}
