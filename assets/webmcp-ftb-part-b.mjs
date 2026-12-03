// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for Family Tax Benefit Part B: annual rate, supplement, energy supplement and income limits
// under Schedule 1 Part 4 of A New Tax System (Family Assistance) Act 1999 for 2025-26 and 2026-27.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** @param {ToolKit} kit
 * @param {Pick<BusinessCalculators, 'ftbPartB' | 'FTB_PART_B_YEARS'>} calculate */
export function ftbPartBTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const years = calculate.FTB_PART_B_YEARS;
  return tool({
    name: 'calculate_ftb_part_b',
    title: 'Family Tax Benefit Part B calculator',
    description: 'Annual Family Tax Benefit Part B rate for 2025-26 or 2026-27 under A New Tax System (Family Assistance) Act 1999 Schedule 1 Part 4: '
      + 'standard rate by youngest child age (under 5 or 5 to 18), FTB Part B supplement (paid only after Services Australia reconciliation) and '
      + 'grandfathered energy supplement; nil if neither member receives income support and higher adjusted taxable income exceeds $120,007 (2025-26) '
      + 'or $124,327 (2026-27), or for a non-grandparent couple whose youngest child is 13 or over; otherwise a couple’s maximum rate is reduced by '
      + '20% of lower earner adjusted taxable income over $6,935 (2025-26) or $7,154 (2026-27). Amounts in AUD with at most 2 decimal places.',
    inputSchema: record({
      year: choice([...years], `Income year of the rate, ${years[0]} or ${years[1]}.`),
      relationship: choice(['single', 'couple'], 'Relationship status throughout the income year: single or couple.'),
      youngestChildAge: { type: /** @type {const} */ ('integer'), minimum: 0, maximum: 18, description: 'Age of the youngest FTB child in whole years, 0 to 18.' },
      adjustedTaxableIncome: text('cost', 'Your adjusted taxable income for the income year in AUD, at most 2 decimal places, 0 or more.'),
      partnerAdjustedTaxableIncome: text('cost', 'Partner adjusted taxable income in AUD, required for a couple; must be "0" or omitted when single.'),
      incomeSupport: { type: /** @type {const} */ ('boolean'), description: 'Whether you or your partner received an income support payment; required.' },
      grandparent: { type: /** @type {const} */ ('boolean'), description: 'Whether caring as the child’s grandparent or great-grandparent; required.' },
      energySupplement: { type: /** @type {const} */ ('boolean'), description: 'Whether eligible for grandfathered energy supplement Part B; required.' },
      wholeYear: { type: /** @type {const} */ ('boolean'), description: 'Confirmed: every FTB child was in full-time care all year with no shared care percentage; required true.' },
      noParentalLeavePay: { type: /** @type {const} */ ('boolean'), description: 'Confirmed: no parental leave pay was payable for any day of the year (clause 28C); required true.' },
      generalMethod: { type: /** @type {const} */ ('boolean'), description: 'Confirmed: rate worked out under clause 29 general method, not clause 29A; required true.' },
      seniorSecondary: { type: /** @type {const} */ ('boolean'), description: 'Required true when youngestChildAge is 16 to 18: child is a senior secondary school child (clause 29(3)).' },
      scopeConfirmed: { type: /** @type {const} */ ('boolean'), description: 'Confirmed: the stated scope holds; required true, false refuses.' },
    }, ['year', 'relationship', 'youngestChildAge', 'adjustedTaxableIncome', 'incomeSupport', 'grandparent', 'energySupplement', 'scopeConfirmed']),
    run(input) {
      if (input.relationship === 'couple' && input.partnerAdjustedTaxableIncome === undefined) {
        throw new Error('partnerAdjustedTaxableIncome is required for a couple.');
      }
      const r = calculate.ftbPartB({
        relationship: input.relationship,
        youngest_child_age: input.youngestChildAge,
        adjusted_taxable_income: input.adjustedTaxableIncome,
        // Only a single person's nil partner income is implied.
        partner_adjusted_taxable_income: input.partnerAdjustedTaxableIncome ?? '0.00',
        income_support: input.incomeSupport,
        grandparent: input.grandparent,
        energy_supplement: input.energySupplement,
        facts: {
          whole_year: input.wholeYear ?? false,
          no_parental_leave_pay: input.noParentalLeavePay ?? false,
          general_method: input.generalMethod ?? false,
          ...(input.seniorSecondary === undefined ? {} : { senior_secondary: input.seniorSecondary }),
        },
        year: input.year,
        scope_confirmed: input.scopeConfirmed,
      });
      return { ...r, source: `${CALCULATORS}ftb-part-b/` };
    },
  });
}
