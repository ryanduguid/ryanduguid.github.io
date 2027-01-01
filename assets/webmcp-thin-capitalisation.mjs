// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for thin capitalisation under Subdivision 820-AA of the ITAA 1997 for a general class investor,
// or an entity no Subdivision of Division 820 covers. Imported by assets/webmcp-business-f.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** The tool's camelCase inputs and the command's names for them. */
const AMOUNTS = [['averageAustralianAssets', 'average_australian_assets'], ['averageTotalAssets', 'average_total_assets'],
  ['interestAndEquivalentIncome', 'interest_and_equivalent_income'], ['taxableIncome', 'taxable_income'],
  ['division4043Deductions', 'division_40_43_deductions'], ['frankingCredits', 'franking_credits'], ['associateDividends', 'associate_dividends'],
  ['rdNotionalDeductions', 'rd_notional_deductions'], ['forestryDeductions', 'forestry_deductions'],
  ['section70120Deductions', 'section_70_120_deductions'], ['excessTaxEbitdaAmount', 'excess_tax_ebitda_amount'],
  ['grGroupNetThirdPartyInterestExpense', 'gr_group_net_third_party_interest_expense'], ['grGroupNetProfit', 'gr_group_net_profit'],
  ['grGroupAdjustedNetThirdPartyInterestExpense', 'gr_group_adjusted_net_third_party_interest_expense'],
  ['grGroupDepreciationAndAmortisation', 'gr_group_depreciation_and_amortisation']];

/** The tool's input schema. @param {ToolKit} kit @param {readonly string[]} years */
function inputSchema(kit, years) {
  const { text, choice, record, flag: fact } = kit;
  const amount = (/** @type {string} */ what) => text('trillionCost', `${what} in AUD.`);
  const signed = (/** @type {string} */ what) => text('signedTrillionCost', `${what} in AUD, negative allowed.`);
  const fixedOrGroup = 'Fixed ratio and group ratio tests only, required there';
  const optional = 'Fixed ratio and group ratio tests only, optional';
  const groupOnly = 'Group ratio test only, required there';
  return record({
    year: choice([...years], `Income year, ${years[0]} to ${years.at(-1)}.`),
    test: choice(['fixed_ratio', 'group_ratio', 'third_party_debt'], 'The test: fixed_ratio unless a choice is made under s 820-46(3) or (4).'),
    entityClass: choice(['general_class_investor', 'not_covered'],
      'general_class_investor, or not_covered: not a general class investor and no other Subdivision of Division 820 covers it.'),
    specialPurposeEntity: fact('A special purpose entity meeting s 820-39(3) throughout the year.'),
    outwardInvestorOnly: fact('An outward investor only, not an inward investing entity (s 820-37(1)(b)).'),
    averageAustralianAssets: amount("Outward investors only, required there: average Australian assets, associates' included"),
    averageTotalAssets: amount("Outward investors only, required there: average total assets, associates' included"),
    associateInclusiveDebtDeductions: amount('Debt deductions of the entity and all its associate entities, before any disallowance under Subdivision 820-EAA (s 820-35), at least its own total'),
    debtDeductions: { type: 'array', maxItems: 200, description: 'From 1 to 200 debt deductions for the year.',
      items: record({ label: { type: 'string', minLength: 1, maxLength: 80, description: 'What the debt deduction is.' },
        amount: amount('Amount'),
        thirdParty: fact('Third party debt test only, required there: attributable to a debt interest meeting the third party debt conditions.') },
      ['label', 'amount']) },
    interestAndEquivalentIncome: amount(`${fixedOrGroup}: interest, amounts like interest and amounts another entity directly incurs in obtaining or maintaining its debt finance, in assessable income (s 820-50(3)(b))`),
    taxableIncome: signed(`${fixedOrGroup}: taxable income or a tax loss (negative), disregarding Division 820 other than Subdivision 820-EAA (s 820-52(1)(a)) and, for a corporate tax entity, with every earlier year's tax loss deducted (s 820-52(1A)); a trust or partnership uses net income (s 820-52(4), (6A) and (7)) and an associate entity beneficiary, AMIT member or partner applies s 820-52(6), (6B) and (8)`),
    division4043Deductions: amount(`${fixedOrGroup}: Division 40 and 43 deductions other than deductions for the entire amount of an expense (s 820-52(1)(c)(ii))`),
    frankingCredits: amount(`${optional}: franking credits`),
    associateDividends: amount(`${optional}: dividends from associate entities`),
    rdNotionalDeductions: amount(`${optional}: R&D notional deductions`),
    forestryDeductions: amount(`${optional}: general deductions for forestry establishment and preparation costs, other than for clearing native forests (s 820-52(1)(c)(i))`),
    section70120Deductions: amount(`${optional}: deductions under s 70-120 (s 820-52(1)(c)(iii))`),
    excessTaxEbitdaAmount: amount('Fixed ratio test only, optional: excess tax EBITDA amount under s 820-60(3), from controlled entities in each of which the entity holds a TC direct control interest of 50% or more'),
    frtDisallowedAmounts: { type: 'array', maxItems: 15, description: "Fixed ratio test only, optional: each earlier year's fixed ratio test disallowed amount not yet applied under s 820-56.",
      items: record({ year: text('incomeYear', 'Income year, 2023-24 onwards and before the year.'), amount: amount('Amount'),
        available: fact('Still available: not made nil by s 820-58 or 820-59.') }, ['year', 'amount', 'available']) },
    grGroupNetThirdPartyInterestExpense: amount(`${groupOnly}: GR group net third party interest expense`),
    grGroupNetProfit: signed(`${groupOnly}: GR group net profit`),
    grGroupAdjustedNetThirdPartyInterestExpense: signed(`${groupOnly}: adjusted net third party interest expense`),
    grGroupDepreciationAndAmortisation: amount(`${groupOnly}: GR group depreciation and amortisation`),
    grGroupNegativeMemberEbitda: { type: 'array', maxItems: 200, items: signed('Below nil'),
      description: "Group ratio test only, optional: each GR group member's entity EBITDA below nil (s 820-55(3))." },
    scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
  }, ['year', 'test', 'entityClass', 'specialPurposeEntity', 'outwardInvestorOnly', 'associateInclusiveDebtDeductions', 'debtDeductions']);
}

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'thinCapitalisation' | 'THIN_CAPITALISATION_YEARS'>} calculate */
export function thinCapitalisationTool(kit, calculate) {
  const { tool, CALCULATORS } = kit;
  const years = calculate.THIN_CAPITALISATION_YEARS;
  return tool({
    name: 'calculate_thin_capitalisation',
    title: 'Thin capitalisation calculator',
    description: `For an income year from ${years[0]} to ${years.at(-1)}: how much of a general class investor's debt deductions `
      + 'Subdivision 820-AA of the ITAA 1997 disallows, under the fixed ratio test (30% of tax EBITDA, s 820-51(1)), the group ratio '
      + 'test (s 820-51(2)) or the third party debt test (s 820-427A), with the exemptions of ss 820-35 ($2 million with associates), '
      + '820-37 (outward investor with 90% Australian assets) and 820-39 (special purpose entity), each debt deduction\'s share '
      + '(s 820-50(2)) and the special deduction for earlier fixed ratio test disallowed amounts (s 820-56). Amounts in AUD. Does not '
      + 'cover financial entities, ADIs, plantation forestry entities or Subdivision 820-EAA: debt deductions are after any '
      + 'Subdivision 820-EAA disallowance. An input another test does not use is refused.',
    inputSchema: inputSchema(kit, years),
    run(input) {
      /** @type {Record<string, unknown>} */
      const call = { test: input.test, entity_class: input.entityClass, plantation_forestry_entity: false,
        special_purpose_entity: input.specialPurposeEntity, outward_investor_only: input.outwardInvestorOnly,
        associate_inclusive_debt_deductions: input.associateInclusiveDebtDeductions,
        debt_deductions: input.debtDeductions.map((/** @type {Record<string, any>} */ d) => ({ label: d.label, amount: d.amount,
          ...(d.thirdParty === undefined ? {} : { third_party: d.thirdParty }) })),
        year: input.year, scope_confirmed: input.scopeConfirmed ?? true };
      for (const [name, key] of AMOUNTS) if (input[name] !== undefined) call[key] = input[name];
      if (input.frtDisallowedAmounts !== undefined) call.frt_disallowed_amounts = input.frtDisallowedAmounts;
      if (input.grGroupNegativeMemberEbitda !== undefined) call.gr_group_negative_member_ebitda = input.grGroupNegativeMemberEbitda;
      return { ...calculate.thinCapitalisation(call), currency: 'AUD', source: `${CALCULATORS}thin-capitalisation/` };
    },
  });
}
