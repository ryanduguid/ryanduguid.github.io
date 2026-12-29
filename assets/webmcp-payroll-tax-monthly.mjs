// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for monthly and periodic payroll tax returns across all 8 Australian states
// and territories for 2026-27. Imported by assets/webmcp-business-b.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {import('./webmcp-tools.mjs').Schema} Schema */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

const OPTIONAL_FIELDS = /** @type {const} */ ([
  ['regionalEmployer', 'regional_employer'],
  ['previousInterstateWagePayer', 'previous_interstate_wage_payer'],
  ['statedDeduction', 'stated_deduction'],
  ['statedPrimaryThreshold', 'stated_primary_threshold'],
  ['statedAdditionalThreshold', 'stated_additional_threshold'],
]);

const DESCRIPTION = 'Monthly or periodic payroll tax return payable in AUD for 2026-27 in any Australian state or territory, '
  + 'for one employer outside a payroll tax group that pays or is liable to pay wages for the whole year: annualises taxable '
  + 'wages over days in New South Wales and Tasmania, works the apportioned or nominated deduction and Victoria\'s surcharges or '
  + 'Queensland\'s mental health levy, and returns every step amount, rounded half up to cents or in whole dollars where the Act drops cents, with the rates applied. Refuses '
  + 'June in New South Wales and Queensland (use the annual payroll tax calculator with periodic payments), interstate '
  + 'employers in New South Wales and Tasmania, grouped or part-year employers, NT estimates of $100 million or more, '
  + 'negative Victorian surcharges and ACT returns where Table 2 sets no rate. Planning estimate only, before any '
  + 'exemption or rebate.';

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'payrollTaxMonthly' | 'PAYROLL_MONTHLY_YEARS' | 'PAYROLL_MONTHLY_PLACES' | 'PAYROLL_MONTHLY_MONTHS'>} calculate */
export function payrollTaxMonthlyTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const flag = (/** @type {string} */ description) => /** @type {Schema} */ ({ type: 'boolean', description });
  return tool({
    name: 'calculate_payroll_tax_monthly',
    title: 'Payroll tax monthly return calculator',
    names: [[/Use payroll-tax with periodic_tax and other_refunds/, 'Use calculate_payroll_tax_reconcile with periodicTax and otherRefunds'],
      [/Use payroll-tax with periodic_tax and periodic_levy/, 'Use calculate_payroll_tax_reconcile with periodicTax and periodicLevy']],
    description: DESCRIPTION,
    inputSchema: record({
      year: choice([...calculate.PAYROLL_MONTHLY_YEARS], 'Financial year: 2026-27.'),
      jurisdiction: choice([...calculate.PAYROLL_MONTHLY_PLACES], 'State or territory, lower case.'),
      month: choice([...calculate.PAYROLL_MONTHLY_MONTHS], 'Return month in 2026-27, from 2026-07 to 2027-06; June refuses in nsw and qld.'),
      taxableWages: text('trillionCost', 'Taxable wages in the jurisdiction for the month in AUD, at most 2 decimal places.'),
      interstateWages: text('trillionCost', 'Interstate wages for the month in AUD, at most 2 decimal places; "0" when none.'),
      estimatedTaxableWages: text('trillionCost', 'Estimated taxable wages in the jurisdiction for the whole of 2026-27 in AUD; must be above nil.'),
      estimatedInterstateWages: text('trillionCost', 'Estimated interstate wages for the whole of 2026-27 in AUD; "0" when none.'),
      regionalEmployer: flag('Victoria and Queensland only: whether the employer qualifies as a regional employer.'),
      previousInterstateWagePayer: flag('Queensland only when interstateWages is nil: whether interstate wages were paid or payable earlier in 2026-27.'),
      statedDeduction: text('trillionCost', 'Nominated or Commissioner-determined monthly deduction in AUD; required in NT and interstate WA.'),
      statedPrimaryThreshold: text('trillionCost', 'Queensland only: Commissioner-determined primary periodic threshold for the mental health levy in AUD.'),
      statedAdditionalThreshold: text('trillionCost', 'Queensland only: Commissioner-determined additional periodic threshold for the mental health levy in AUD.'),
      groupMember: flag('Whether the employer is a member of a payroll tax group; true refuses.'),
      employedAllYear: flag('Whether the employer pays or is liable to pay wages for the whole of 2026-27; false refuses.'),
      scopeConfirmed: flag('Optional scope confirmation; false refuses.'),
    }, ['year', 'jurisdiction', 'month', 'taxableWages', 'interstateWages', 'estimatedTaxableWages',
      'estimatedInterstateWages', 'groupMember', 'employedAllYear']),
    run(input) {
      /** @type {Record<string, unknown>} */
      const call = {
        jurisdiction: input.jurisdiction,
        month: input.month,
        taxable_wages: input.taxableWages,
        interstate_wages: input.interstateWages,
        estimated_taxable_wages: input.estimatedTaxableWages,
        estimated_interstate_wages: input.estimatedInterstateWages,
        group_member: input.groupMember,
        employed_all_year: input.employedAllYear,
        year: input.year,
        scope_confirmed: input.scopeConfirmed ?? true,
      };
      for (const [from, to] of OPTIONAL_FIELDS) {
        if (input[from] !== undefined) call[to] = input[from]; // eslint-disable-line security/detect-object-injection -- keys come from this module's own field lists
      }
      return { ...calculate.payrollTaxMonthly(call), currency: 'AUD', source: `${CALCULATORS}payroll-tax-monthly/` };
    },
  });
}
