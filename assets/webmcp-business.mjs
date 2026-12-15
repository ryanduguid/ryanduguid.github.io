// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { TOOL_KIT, coreTools } from './webmcp-core.mjs';

// Build just the selected descriptor. Cohort getters defer the other engines' schemas.
export async function businessTool(kind, calculate) {
  switch (kind) {
    case 'asic-fees':
    case 'ato-penalties-interest':
    case 'business-use':
    case 'fixed-fee':
    case 'franking-account':
    case 'gic-payment-plan':
    case 'gst-margin-scheme':
    case 'hourly':
    case 'luxury-car-tax':
    case 'margin':
    case 'objection-deadline':
    case 'variance':
    case 'vehicle-class':
    case 'wine-equalisation-tax':
      return (await import('./webmcp-business-a.mjs')).businessCohortATools(TOOL_KIT, calculate)[kind];
    case 'cash':
    case 'depreciation-pools':
    case 'div7a-schedule':
    case 'first-home-owner-grant':
    case 'payg-instalments':
    case 'payroll-tax':
    case 'payroll-tax-group':
    case 'payroll-tax-monthly':
    case 'payroll-tax-reconcile':
    case 'salary-dividend':
    case 'sgc-payday':
    case 'staff':
      return (await import('./webmcp-business-b.mjs')).businessCohortBTools(TOOL_KIT, calculate)[kind];
    case 'cgt':
    case 'cgt-concessions':
    case 'pcg-2021-4':
    case 'pcg-2021-4-allocation':
    case 'psi-determination':
    case 'rental-property':
    case 'super-benefit-tax':
    case 'unused-leave':
    case 'workers-compensation':
      return (await import('./webmcp-business-c.mjs')).businessCohortCTools(TOOL_KIT, calculate)[kind];
    case 'business-days':
    case 'division-296':
    case 'fbt-car':
    case 'fbt-car-parking':
    case 'fbt-debt-waiver':
    case 'fbt-expense-payment':
    case 'fbt-loan':
    case 'fbt-meal-entertainment':
    case 'fbt-property':
    case 'fbt-residual':
    case 'land-tax':
    case 'termination-payment':
    case 'transfer-duty':
      return (await import('./webmcp-business-d.mjs')).businessCohortDTools(TOOL_KIT, calculate)[kind];
    case 'rd-tax-offset':
    case 'gst-adjustments':
    case 'age-pension':
    case 'jobseeker-payment':
    case 'help-to-buy':
    case 'home-guarantee':
    case 'gst-corrections':
    case 'deferred-tax':
    case 'sole-trader-company':
    case 'trust-streaming':
    case 'gst-food-retailer':
    case 'tourist-refund':
    case 'deferred-revenue':
    case 'impairment-test':
    case 'tofa-accruals':
    case 'fbt-return':
    case 'fbt-instalment':
      return (await import('./webmcp-business-e.mjs')).businessCohortETools(TOOL_KIT, calculate)[kind];
    case 'blackhole-expenditure':
      return (await import('./webmcp-business-s6.mjs')).businessS6Tools(TOOL_KIT, calculate)[kind];
    case 'foreign-resident-withholding':
    case 'partnership-net-income':
    case 'trust-loss-tests':
      return (await import('./webmcp-business-s8.mjs')).businessS8Tools(TOOL_KIT, calculate)[kind];
    case 'casual-overtime':
      return (await import('./webmcp-casual-overtime.mjs')).casualOvertimeTool(TOOL_KIT, calculate.casualOvertime);
    case 'contractor-employee':
      return (await import('./webmcp-contractor-employee.mjs')).contractorEmployeeTool(TOOL_KIT, calculate);
    case 'cgt-parcels':
      return (await import('./webmcp-cgt-parcels.mjs')).cgtParcelsTool(TOOL_KIT, calculate.cgtParcels);
    case 'payday-cashflow':
      return (await import('./webmcp-payday-cashflow.mjs')).paydayCashflowTool(TOOL_KIT, calculate.paydayCashflow);
    case 'tax-invoice':
      return (await import('./webmcp-tax-invoice.mjs')).taxInvoiceTools(TOOL_KIT, calculate)[kind];
    case 'instant-asset-write-off':
    case 'leave-provisions':
      return (await import('./webmcp-business-s1.mjs')).businessS1Tools(TOOL_KIT, calculate)[kind];
    case 'smsf-tax':
    case 'trading-stock':
    case 'prepayments':
    case 'alcohol-excise':
    case 'thin-capitalisation':
    case 'thin-capitalisation-financial-adi':
    case 'rent-assistance':
    case 'ftb-part-b':
    case 'consolidation-eliminations':
    case 'debt-forgiveness':
    case 'cgt-rollover':
    case 'book-to-tax':
    case 'smsf-member-allocation':
      return (await import('./webmcp-business-f.mjs')).businessCohortFTools(TOOL_KIT, calculate)[kind];
    case 'crypto-cgt':
      return (await import('./webmcp-crypto-cgt.mjs')).cryptoCgtTool(TOOL_KIT, calculate.cryptoCgt, calculate.CRYPTO_CGT_YEARS);
    case 'motor-vehicle-duty':
    case 'insurance-duty':
    case 'vic-property-taxes':
      return (await import('./webmcp-state-duties.mjs')).stateDutyTools(TOOL_KIT, calculate)[kind];
    case 'non-resident-withholding':
      return (await import('./webmcp-non-resident-withholding.mjs')).nonResidentWithholdingTool(TOOL_KIT, calculate);
    case 'endorsement-review':
      return (await import('./webmcp-endorsement-review.mjs')).endorsementReviewTool(TOOL_KIT, calculate);
    case 'abn-acn-check':
      return (await import('./webmcp-abn-acn-check.mjs')).identifierCheckTool(TOOL_KIT, calculate);
    case 'esic':
      return (await import('./webmcp-esic-vacancy.mjs')).esicTool(TOOL_KIT, calculate);
    case 'residential-vacancy-fee':
      return (await import('./webmcp-esic-vacancy.mjs')).vacancyFeeTool(TOOL_KIT, calculate);
    case 'portable-lsl-levy':
      return (await import('./webmcp-portable-lsl-levy.mjs')).portableLslLevyTool(TOOL_KIT, calculate);
    default: {
      const tools = coreTools(calculate);
      return Object.hasOwn(tools, kind) ? tools[kind] : undefined;
    }
  }
}
