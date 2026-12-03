// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for 2026-27 annual payroll tax reconciliation across all 8 Australian jurisdictions.
// Imported by assets/webmcp-business-b.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** @param {ToolKit} kit
 * @param {Pick<BusinessCalculators, 'payrollTaxReconcile' | 'PAYROLL_RECONCILE_PLACES' | 'PAYROLL_RECONCILE_YEARS'>} calculate */
export function payrollTaxReconcileTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const flag = (/** @type {string} */ description) => ({ type: /** @type {const} */ ('boolean'), description });
  return tool({
    name: 'calculate_payroll_tax_reconcile',
    title: 'Annual payroll tax reconciliation calculator',
    description: 'Annual 2026-27 payroll tax liability and reconciliation against periodic returns for one ungrouped employer employing all year '
      + 'in nsw, vic, qld, wa, sa, tas, act or nt. Applies each Act\'s threshold, interstate apportionment, tapered deduction, phased or tiered rate, '
      + 'Victoria\'s regional rate (with regionalEmployer), Victoria\'s mental health and COVID-19 surcharges, Queensland\'s mental health levy '
      + '(settled separately alongside periodicLevy), ACT\'s $20 shortfall floor under s 83(3), and s 83 reduction by prior otherRefunds where applicable '
      + '(nsw, vic, sa, tas, act, nt). Refuses group members and part-year employers. Amounts in AUD as decimal text.',
    inputSchema: record({
      jurisdiction: choice([...calculate.PAYROLL_RECONCILE_PLACES], 'Australian state or territory: nsw, vic, qld, wa, sa, tas, act or nt.'),
      taxableWages: text('trillionCost', 'Taxable wages in the jurisdiction for 2026-27 in AUD (0 to 1000000000000, max 2 decimal places).'),
      australianWages: text('trillionCost', 'Total Australian wages (taxable plus interstate wages) for 2026-27 in AUD (>= taxableWages).'),
      groupMember: flag('Whether the employer is a member of a payroll tax group; true refuses.'),
      employedAllYear: flag('Whether the employer paid or was liable to pay wages on every day of the year; false refuses.'),
      year: choice([...calculate.PAYROLL_RECONCILE_YEARS], 'Financial year; 2026-27.'),
      scopeConfirmed: flag('Optional scope confirmation; false refuses.'),
      regionalEmployer: flag('Whether the employer is a regional employer; required for vic, refused for other jurisdictions.'),
      periodicTax: text('trillionCost', 'Payroll tax (and any surcharge) paid or payable on periodic returns for the year in AUD; omit for annual liability only.'),
      periodicLevy: text('trillionCost', 'Mental health levy paid or payable on Queensland periodic returns in AUD; required with periodicTax in qld, refused elsewhere.'),
      otherRefunds: text('trillionCost', 'Other payroll tax refunds already made for the year in AUD; required with periodicTax in nsw, vic, sa, tas, act and nt, refused for qld and wa.'),
    }, ['jurisdiction', 'taxableWages', 'australianWages', 'groupMember', 'employedAllYear']),
    run(input) {
      /** @type {Record<string, unknown>} */
      const call = {
        jurisdiction: input.jurisdiction,
        taxable_wages: input.taxableWages,
        australian_wages: input.australianWages,
        group_member: input.groupMember,
        employed_all_year: input.employedAllYear,
        year: input.year ?? calculate.PAYROLL_RECONCILE_YEARS[0],
        scope_confirmed: input.scopeConfirmed ?? true,
      };
      if (input.regionalEmployer !== undefined) call.regional_employer = input.regionalEmployer;
      if (input.periodicTax !== undefined) call.periodic_tax = input.periodicTax;
      if (input.periodicLevy !== undefined) call.periodic_levy = input.periodicLevy;
      if (input.otherRefunds !== undefined) call.other_refunds = input.otherRefunds;
      return {
        ...calculate.payrollTaxReconcile(call),
        currency: 'AUD',
        source: `${CALCULATORS}payroll-tax-reconcile/`,
      };
    },
  });
}
