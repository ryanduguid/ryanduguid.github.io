// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { TOOL_KIT } from './webmcp-core.mjs';

const loaders = new Map();
function cohort(names, load) {
  for (const name of names) loaders.set(name, load);
}

cohort([
  'asic-fees', 'ato-penalties-interest', 'business-use', 'fixed-fee', 'franking-account',
  'gic-payment-plan', 'gst-margin-scheme', 'hourly', 'luxury-car-tax', 'margin', 'objection-deadline',
  'variance', 'vehicle-class', 'wine-equalisation-tax',
], calculate => import('./webmcp-business-a.mjs').then(({ businessCohortATools }) => businessCohortATools(TOOL_KIT, calculate)));
cohort([
  'cash', 'depreciation-pools', 'div7a-schedule', 'first-home-owner-grant', 'payg-instalments',
  'payroll-tax', 'payroll-tax-group', 'payroll-tax-monthly', 'payroll-tax-reconcile', 'salary-dividend',
  'sgc-payday', 'staff',
], calculate => import('./webmcp-business-b.mjs').then(({ businessCohortBTools }) => businessCohortBTools(TOOL_KIT, calculate)));
cohort([
  'cgt', 'cgt-concessions', 'pcg-2021-4', 'pcg-2021-4-allocation', 'psi-determination', 'rental-property',
  'super-benefit-tax', 'unused-leave', 'workers-compensation',
], calculate => import('./webmcp-business-c.mjs').then(({ businessCohortCTools }) => businessCohortCTools(TOOL_KIT, calculate)));
cohort([
  'business-days', 'division-296', 'fbt-car', 'fbt-car-parking', 'fbt-debt-waiver', 'fbt-expense-payment',
  'fbt-housing', 'fbt-lafha', 'fbt-loan', 'fbt-meal-entertainment', 'fbt-property', 'fbt-residual', 'land-tax',
  'termination-payment', 'transfer-duty',
], calculate => import('./webmcp-business-d.mjs').then(({ businessCohortDTools }) => businessCohortDTools(TOOL_KIT, calculate)));
cohort([
  'rd-tax-offset', 'gst-adjustments', 'age-pension', 'jobseeker-payment', 'help-to-buy', 'home-guarantee',
  'gst-corrections', 'deferred-tax', 'sole-trader-company', 'trust-streaming', 'gst-food-retailer',
  'tourist-refund', 'deferred-revenue', 'impairment-test', 'tofa-accruals', 'fbt-return',
  'fbt-instalment',
], calculate => import('./webmcp-business-e.mjs').then(({ businessCohortETools }) => businessCohortETools(TOOL_KIT, calculate)));
cohort([
  'blackhole-expenditure',
], calculate => import('./webmcp-business-s6.mjs').then(({ businessS6Tools }) => businessS6Tools(TOOL_KIT, calculate)));
cohort([
  'foreign-resident-withholding', 'partnership-net-income', 'trust-loss-tests',
], calculate => import('./webmcp-business-s8.mjs').then(({ businessS8Tools }) => businessS8Tools(TOOL_KIT, calculate)));
cohort([
  'tax-invoice',
], calculate => import('./webmcp-tax-invoice.mjs').then(({ taxInvoiceTools }) => taxInvoiceTools(TOOL_KIT, calculate)));
cohort([
  'instant-asset-write-off', 'leave-provisions',
], calculate => import('./webmcp-business-s1.mjs').then(({ businessS1Tools }) => businessS1Tools(TOOL_KIT, calculate)));
cohort([
  'smsf-tax', 'trading-stock', 'prepayments', 'alcohol-excise', 'thin-capitalisation',
  'thin-capitalisation-financial-adi', 'rent-assistance', 'ftb-part-b', 'consolidation-eliminations',
  'debt-forgiveness', 'cgt-rollover', 'book-to-tax', 'smsf-member-allocation',
], calculate => import('./webmcp-business-f.mjs').then(({ businessCohortFTools }) => businessCohortFTools(TOOL_KIT, calculate)));
cohort([
  'motor-vehicle-duty', 'insurance-duty', 'vic-property-taxes',
], calculate => import('./webmcp-state-duties.mjs').then(({ stateDutyTools }) => stateDutyTools(TOOL_KIT, calculate)));

// Load only the selected cohort. Its getters defer the other engines' schemas.
export function businessTool(kind, calculate) {
  switch (kind) {
    case 'casual-overtime':
      return import('./webmcp-casual-overtime.mjs').then(({ casualOvertimeTool }) => casualOvertimeTool(TOOL_KIT, calculate.casualOvertime));
    case 'contractor-employee':
      return import('./webmcp-contractor-employee.mjs').then(({ contractorEmployeeTool }) => contractorEmployeeTool(TOOL_KIT, calculate));
    case 'cgt-parcels':
      return import('./webmcp-cgt-parcels.mjs').then(({ cgtParcelsTool }) => cgtParcelsTool(TOOL_KIT, calculate.cgtParcels));
    case 'payday-cashflow':
      return import('./webmcp-payday-cashflow.mjs').then(({ paydayCashflowTool }) => paydayCashflowTool(TOOL_KIT, calculate.paydayCashflow));
    case 'crypto-cgt':
      return import('./webmcp-crypto-cgt.mjs').then(({ cryptoCgtTool }) => cryptoCgtTool(TOOL_KIT, calculate.cryptoCgt, calculate.CRYPTO_CGT_YEARS));
    case 'non-resident-withholding':
      return import('./webmcp-non-resident-withholding.mjs').then(({ nonResidentWithholdingTool }) => nonResidentWithholdingTool(TOOL_KIT, calculate));
    case 'endorsement-review':
      return import('./webmcp-endorsement-review.mjs').then(({ endorsementReviewTool }) => endorsementReviewTool(TOOL_KIT, calculate));
    case 'abn-acn-check':
      return import('./webmcp-abn-acn-check.mjs').then(({ identifierCheckTool }) => identifierCheckTool(TOOL_KIT, calculate));
    case 'esic':
      return import('./webmcp-esic-vacancy.mjs').then(({ esicTool }) => esicTool(TOOL_KIT, calculate));
    case 'residential-vacancy-fee':
      return import('./webmcp-esic-vacancy.mjs').then(({ vacancyFeeTool }) => vacancyFeeTool(TOOL_KIT, calculate));
    case 'portable-lsl-levy':
      return import('./webmcp-portable-lsl-levy.mjs').then(({ portableLslLevyTool }) => portableLslLevyTool(TOOL_KIT, calculate));
    default: {
      const load = loaders.get(kind);
      const cohortTools = load ? load(calculate) : import('./webmcp-business-base.mjs').then(({ coreTools }) => coreTools(calculate));
      return cohortTools.then(tools => Object.hasOwn(tools, kind) ? Reflect.get(tools, kind) : undefined);
    }
  }
}
