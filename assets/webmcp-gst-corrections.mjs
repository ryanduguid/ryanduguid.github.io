// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for GST corrections: correcting an earlier error in a later return (F2023L01284) and the
// time limit on an input tax credit (GST Act ss 29-10 and 93-5). Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** Each worksheet's arguments, and those it needs (a debit error also needs its turnover and net sum). @type {Record<string, string[]>} */
const ARGUMENTS = {
  'error-correction': ['errorKind', 'earlierPeriodStart', 'earlierReturnDue', 'lodged', 'currentGstTurnover', 'netDebitErrors', 'withinPeriodOfReview',
    'complianceActivity', 'commissionerPermits', 'alreadyCorrected', 'recklessOrIntentional', 'creditCeasedUnderDivision93', 'unrefundableUnderSection10565'],
  'credit-time-limit': ['supplyValue', 'returnDue', 'taxInvoiceHeldFrom', 'returnGiven', 'assessmentDate', 'earlierAttributableReturnGiven',
    'section29105Election', 'supplierReviewEndedWithoutInvoice', 'supplierGstAccountedFor', 'specialAttribution', 'section9310Exception'],
};
/** @type {Record<string, string[]>} */
const NEEDED = { 'error-correction': ['errorKind', 'earlierPeriodStart', 'earlierReturnDue', 'lodged'],
  'credit-time-limit': ['supplyValue', 'returnDue', 'returnGiven', 'assessmentDate'] };

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'gstCorrection' | 'GST_CORRECTION_YEARS'>} calculate */
export function gstCorrectionsTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const years = calculate.GST_CORRECTION_YEARS;
  const fact = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('boolean'), description: `${what}; false when omitted.` });
  return tool({
    name: 'calculate_gst_corrections',
    title: 'GST corrections calculator',
    description: 'For a later GST return lodged in 2024-25 to 2026-27, one of 2 tests with each condition and its authority. '
      + '"error-correction": whether an error in an earlier tax period may be corrected in the later return under the Correcting GST '
      + 'Errors Determination 2023 (F2023L01284) ss 6 and 7, with a debit error\'s time limit (18 months after the earlier return\'s due '
      + 'date under $20 million current GST turnover, 12 months otherwise) and value limit ($12,500 to $560,000 by turnover). '
      + '"credit-time-limit": whether an input tax credit can be claimed in the return (tax invoice held when given unless the supply is '
      + '$75 or less, attribution, the 4 years of GST Act s 93-5 and the supplier\'s period of review under s 93-15). It works no amount of GST; amounts in AUD.',
    inputSchema: record({
      worksheet: choice(['error-correction', 'credit-time-limit'], 'Which test to work.'),
      year: choice([...years], `Financial year the later return is lodged or given in, ${years[0]} to ${years.at(-1)}.`),
      errorKind: choice(['debit', 'credit'], 'error-correction: a debit error (GST underpaid or refund overpaid) or a credit error.'),
      earlierPeriodStart: text('date', 'error-correction: first day of the tax period with the error, YYYY-MM-DD.'),
      earlierReturnDue: text('date', 'error-correction: due date of that period\'s return, YYYY-MM-DD.'),
      lodged: text('date', 'error-correction: day the later return is lodged, YYYY-MM-DD, inside the year.'),
      currentGstTurnover: text('trillionCost', 'error-correction, debit: current GST turnover in AUD; for a member of a GST group, the group\'s (GST Act s 188-15(2)).'),
      netDebitErrors: text('signedCost', 'error-correction, debit: net sum of the debit errors being corrected in AUD.'),
      withinPeriodOfReview: fact('error-correction: lodged within the period of review of the earlier assessment'),
      complianceActivity: fact('error-correction: notified the matter or period is subject to a compliance activity'),
      commissionerPermits: fact('error-correction: the Commissioner notified in writing that it can be corrected'),
      alreadyCorrected: fact('error-correction: already corrected, to any extent, in another tax period'),
      recklessOrIntentional: fact('error-correction, debit: the result of recklessness or intentional disregard of a GST law'),
      creditCeasedUnderDivision93: fact('error-correction: a credit that ceased under Division 93'),
      unrefundableUnderSection10565: fact('error-correction: an amount the Commissioner need not refund under TAA 1953 Sch 1 s 105-65'),
      supplyValue: text('trillionCost', 'credit-time-limit: value of the supply in AUD.'),
      returnDue: text('date', 'credit-time-limit: due date of the return for the period the credit would first be attributable to, YYYY-MM-DD.'),
      taxInvoiceHeldFrom: text('date', 'credit-time-limit: day the tax invoice was first held, YYYY-MM-DD; omit when not held.'),
      returnGiven: text('date', 'credit-time-limit: day the return claiming the credit is given, YYYY-MM-DD, inside the year.'),
      assessmentDate: text('date', 'credit-time-limit: day of the assessment taking the credit into account, YYYY-MM-DD.'),
      earlierAttributableReturnGiven: fact('credit-time-limit: an earlier return the credit was attributable to has been given'),
      section29105Election: fact('credit-time-limit: a s 29-10(5) election moves the credit to this return'),
      supplierReviewEndedWithoutInvoice: fact('credit-time-limit: the supplier\'s period of review ended without you holding a tax invoice'),
      supplierGstAccountedFor: choice(['none', 'partial', 'full'], 'credit-time-limit: GST on the supply taken into account in the supplier\'s assessment; "none" when omitted.'),
      specialAttribution: fact('credit-time-limit: a Commissioner\'s attribution determination applies (refused)'),
      section9310Exception: fact('credit-time-limit: a s 93-10(4) or (5) exception applies (refused)'),
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['worksheet', 'year']),
    run(input) {
      const { worksheet } = input;
      const foreign = Object.entries(ARGUMENTS).filter(([name]) => name !== worksheet).flatMap(([, names]) => names)
        .find((name) => Object.hasOwn(input, name));
      if (foreign) throw new Error(`${foreign} is not an input of the ${worksheet} worksheet.`);
      const missing = [...NEEDED[worksheet], ...(input.errorKind === 'debit' ? ['currentGstTurnover', 'netDebitErrors'] : [])]
        .find((name) => !Object.hasOwn(input, name));
      if (missing) throw new Error(`${missing} is required for the ${worksheet} worksheet.`);
      const scope = input.scopeConfirmed ?? true;
      if (input.worksheet === 'credit-time-limit') {
        const r = calculate.gstCorrection('credit-time-limit', { supply_value: input.supplyValue, return_due: input.returnDue,
          tax_invoice_held_from: input.taxInvoiceHeldFrom ?? 'not_held', return_given: input.returnGiven, assessment_date: input.assessmentDate,
          earlier_attributable_return_given: input.earlierAttributableReturnGiven ?? false, section_29_10_5_election: input.section29105Election ?? false,
          supplier_review_ended_without_invoice: input.supplierReviewEndedWithoutInvoice ?? false,
          supplier_gst_accounted_for: input.supplierGstAccountedFor ?? 'none', special_attribution: input.specialAttribution ?? false,
          section_93_10_exception: input.section9310Exception ?? false, year: input.year, scope_confirmed: scope });
        return { ...r, source: `${CALCULATORS}gst-corrections/` };
      }
      const debit = input.errorKind === 'debit';
      const r = calculate.gstCorrection('error-correction', { error_kind: input.errorKind, earlier_period_start: input.earlierPeriodStart,
        earlier_return_due: input.earlierReturnDue, lodged: input.lodged, current_gst_turnover: debit ? input.currentGstTurnover : '0',
        net_debit_errors: debit ? input.netDebitErrors : '0', within_period_of_review: input.withinPeriodOfReview ?? false,
        compliance_activity: input.complianceActivity ?? false, commissioner_permits: input.commissionerPermits ?? false,
        already_corrected: input.alreadyCorrected ?? false, reckless_or_intentional: input.recklessOrIntentional ?? false,
        credit_ceased_under_division_93: input.creditCeasedUnderDivision93 ?? false,
        unrefundable_under_section_105_65: input.unrefundableUnderSection10565 ?? false, year: input.year, scope_confirmed: scope });
      return { ...r, source: `${CALCULATORS}gst-corrections/` };
    },
  });
}
