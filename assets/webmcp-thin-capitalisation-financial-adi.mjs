// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for thin capitalisation of financial entities (non-ADI) and ADIs under Subdivisions 820-B
// to 820-E of the ITAA 1997. Imported by assets/webmcp-business-f.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** The tool's camelCase inputs and the command's names for them. */
const FIELDS = /** @type {const} */ ([
  ['averageAustralianAssets', 'average_australian_assets'],
  ['averageTotalAssets', 'average_total_assets'],
  ['wholeYear', 'whole_year'],
  ['inwardInvestmentVehicle', 'inward_investment_vehicle'],
  ['foreignControlledAustralianEntity', 'foreign_controlled_australian_entity'],
  ['averageDebtCapital', 'average_debt_capital'],
  ['averageAssociateEntityDebt', 'average_associate_entity_debt'],
  ['averagePeAssociateEntityDebt', 'average_pe_associate_entity_debt'],
  ['averageControlledForeignEntityDebt', 'average_controlled_foreign_entity_debt'],
  ['averageBorrowedSecuritiesAmount', 'average_borrowed_securities_amount'],
  ['averageCostFreeDebtCapital', 'average_cost_free_debt_capital'],
  ['averageAssets', 'average_assets'],
  ['averageExcludedEquityInterests', 'average_excluded_equity_interests'],
  ['averageAssociateEntityEquity', 'average_associate_entity_equity'],
  ['averageControlledForeignEntityEquity', 'average_controlled_foreign_entity_equity'],
  ['averageNonDebtLiabilities', 'average_non_debt_liabilities'],
  ['averageZeroCapitalAmount', 'average_zero_capital_amount'],
  ['averageAssociateEntityExcessAmount', 'average_associate_entity_excess_amount'],
  ['averageOnLentAmount', 'average_on_lent_amount'],
  ['averageWorldwideDebt', 'average_worldwide_debt'],
  ['averageWorldwideEquity', 'average_worldwide_equity'],
  ['statementWorldwideDebt', 'statement_worldwide_debt'],
  ['statementWorldwideEquity', 'statement_worldwide_equity'],
  ['statementWorldwideAssets', 'statement_worldwide_assets'],
  ['statementAverageAustralianAssets', 'statement_average_australian_assets'],
  ['auditedConsolidatedStatements', 'audited_consolidated_statements'],
  ['averageAdiEquityCapital', 'average_adi_equity_capital'],
  ['averageInterestFreePeLoans', 'average_interest_free_pe_loans'],
  ['averageRiskWeightedAssets', 'average_risk_weighted_assets'],
  ['averageTier1PrudentialCapitalDeductions', 'average_tier_1_prudential_capital_deductions'],
  ['worldwideCapitalRiskWeightedAssets', 'worldwide_capital_risk_weighted_assets'],
  ['worldwideCapitalTier1PrudentialCapitalDeductions', 'worldwide_capital_tier_1_prudential_capital_deductions'],
  ['groupAverageTier1Capital', 'group_average_tier_1_capital'],
  ['groupAverageRiskWeightedAssets', 'group_average_risk_weighted_assets'],
  ['armLengthCapitalAmount', 'arm_length_capital_amount'],
]);

/** Property builders and phrases the schema parts share. @param {ToolKit} kit */
function schemaWords(kit) {
  const { text } = kit;
  return {
    amount: (/** @type {string} */ what) => text('trillionCost', `${what} in AUD.`),
    signed: (/** @type {string} */ what) => text('signedTrillionCost', `${what} in AUD, negative allowed.`),
    flag: (/** @type {string} */ what) => ({ type: /** @type {const} */ ('boolean'), description: what }),
    financialMad: 'Financial entities under maximum_allowable_debt only',
    adiOnly: 'ADIs under minimum_capital_amount only',
  };
}

/** The properties every class takes. @param {ToolKit} kit @param {readonly string[]} years @param {ReturnType<typeof schemaWords>} w */
function commonProperties(kit, years, w) {
  const { choice, record } = kit;
  const { amount, flag } = w;
  return {
    year: choice([...years], `Income year, ${years[0]} to ${years.at(-1)}, starting on or after 1 July 2023.`),
    test: choice(['maximum_allowable_debt', 'third_party_debt', 'minimum_capital_amount'],
      'maximum_allowable_debt or third_party_debt (ss 820-85(2C), 820-185(2C)) for a financial entity; minimum_capital_amount for an ADI.'),
    entityClass: choice(['outward_investing_financial_entity', 'inward_investing_financial_entity', 'outward_investing_adi', 'inward_investing_adi'],
      'Entity class under Subdivisions 820-B to 820-E.'),
    specialPurposeEntity: flag('A special purpose entity meeting s 820-39(3) throughout the year.'),
    outwardInvestorOnly: flag('An outward investor only, not an inward investing entity or an inward investment vehicle (financial) at any time in the year (ss 820-37(1)(b), 820-185(2)); refused with inwardInvestmentVehicle true.'),
    averageAustralianAssets: amount("Outward investors using s 820-37 only: average Australian assets, associates' included"),
    averageTotalAssets: amount("Outward investors using s 820-37 only: average total assets, associates' included"),
    associateInclusiveDebtDeductions: amount('Debt deductions of the entity and all its associate entities, at least its own total'),
    debtDeductions: {
      type: /** @type {const} */ ('array'),
      minItems: 1,
      maxItems: 200,
      description: 'From 1 to 200 debt deductions for the year.',
      items: record({
        label: { type: 'string', minLength: 1, maxLength: 80, description: 'What the debt deduction is.' },
        amount: amount('Amount'),
        thirdParty: flag('Third party debt test only, required there: attributable to a debt interest meeting the third party debt conditions.'),
      }, ['label', 'amount']),
    },
    wholeYear: flag('Non-exempt entities: true when in the class for all of the income year; false refuses part-year rules (ss 820-120, 820-225, 820-330, 820-420).'),
  };
}

/** The amounts and flags each class or test uses. @param {ReturnType<typeof schemaWords>} w */
function classProperties(w) {
  const { amount, signed, flag, financialMad, adiOnly } = w;
  return {
    inwardInvestmentVehicle: flag(`${financialMad}: true if an inward investment vehicle (financial) for all or any part of the year (ss 820-90, 820-190).`),
    foreignControlledAustralianEntity: flag(`${adiOnly}, outward ADI: true if a foreign controlled Australian entity (s 820-320(1)).`),
    averageDebtCapital: amount(`${financialMad} and ${adiOnly}: average debt capital`),
    averageAssociateEntityDebt: amount(`${financialMad}: average associate entity debt`),
    averagePeAssociateEntityDebt: amount(`${financialMad}, inward investor (non-vehicle) only: average associate entity debt attributable to Australian permanent establishments`),
    averageControlledForeignEntityDebt: amount(`${financialMad}, outward financial entity only: average controlled foreign entity debt`),
    averageBorrowedSecuritiesAmount: amount(`${financialMad}: average borrowed securities amount`),
    averageCostFreeDebtCapital: amount(`${financialMad}: average cost-free debt capital`),
    averageAssets: amount(`${financialMad}: average assets (or Australian investments for an inward investor)`),
    averageExcludedEquityInterests: amount(`${financialMad}: average excluded equity interests`),
    averageAssociateEntityEquity: amount(`${financialMad}: average associate entity equity`),
    averageControlledForeignEntityEquity: amount(`${financialMad} and ${adiOnly}, outward entity only: average controlled foreign entity equity`),
    averageNonDebtLiabilities: amount(`${financialMad}: average non-debt liabilities`),
    averageZeroCapitalAmount: amount(`${financialMad}: average zero-capital amount`),
    averageAssociateEntityExcessAmount: amount(`${financialMad}: average associate entity excess amount`),
    averageOnLentAmount: amount(`${financialMad}: average on-lent amount`),
    averageWorldwideDebt: amount(`${financialMad}, outward non-vehicle optional: average worldwide debt`),
    averageWorldwideEquity: signed(`${financialMad}, outward non-vehicle optional: average worldwide equity`),
    statementWorldwideDebt: amount(`${financialMad}, outward vehicle or inward optional: statement worldwide debt`),
    statementWorldwideEquity: signed(`${financialMad}, outward vehicle or inward optional: statement worldwide equity`),
    statementWorldwideAssets: signed(`${financialMad}, outward vehicle or inward optional: statement worldwide assets`),
    statementAverageAustralianAssets: amount(`${financialMad}, outward vehicle or inward optional: statement average Australian assets`),
    auditedConsolidatedStatements: flag(`${financialMad}, outward vehicle or inward: audited consolidated financial statements exist. Required with the statement worldwide figures; false alone is allowed and leaves the worldwide gearing debt amount unavailable (ss 820-90(3)(b), 820-190(2)(b))`),
    averageAdiEquityCapital: amount(`${adiOnly}: average ADI equity capital`),
    averageInterestFreePeLoans: amount(`${adiOnly}, inward ADI only: average interest-free PE loans`),
    averageRiskWeightedAssets: amount(`${adiOnly}: average risk-weighted assets (and capitalised software intangibles for outward ADIs)`),
    averageTier1PrudentialCapitalDeductions: amount(`${adiOnly}, outward ADI only: average tier 1 prudential capital deductions`),
    worldwideCapitalRiskWeightedAssets: amount(`${adiOnly}, outward non-foreign-controlled ADI optional: worldwide capital risk-weighted assets`),
    worldwideCapitalTier1PrudentialCapitalDeductions: amount(`${adiOnly}, outward non-foreign-controlled ADI optional: worldwide capital tier 1 prudential capital deductions`),
    groupAverageTier1Capital: amount(`${adiOnly}, outward non-foreign-controlled ADI optional: group average tier 1 capital`),
    groupAverageRiskWeightedAssets: amount(`${adiOnly}, outward non-foreign-controlled ADI optional: group average risk-weighted assets`),
    armLengthCapitalAmount: amount(`${adiOnly}, optional: stated arm's length capital amount (s 820-315 or s 820-410); omitted if equity meets other amounts, refused on shortfall`),
    scopeConfirmed: { type: /** @type {const} */ ('boolean'), description: 'Confirmed: the stated scope holds; required true, false refuses.' },
  };
}

/** The tool's input schema. @param {ToolKit} kit @param {readonly string[]} years */
function inputSchema(kit, years) {
  const w = schemaWords(kit);
  return kit.record({ ...commonProperties(kit, years, w), ...classProperties(w) }, ['year', 'test', 'entityClass', 'specialPurposeEntity', 'outwardInvestorOnly', 'associateInclusiveDebtDeductions', 'debtDeductions', 'scopeConfirmed']);
}

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'thinCapitalisationFinancialAdi' | 'THIN_CAPITALISATION_FINANCIAL_ADI_YEARS'>} calculate */
export function thinCapitalisationFinancialAdiTool(kit, calculate) {
  const { tool, CALCULATORS } = kit;
  const years = calculate.THIN_CAPITALISATION_FINANCIAL_ADI_YEARS;
  return tool({
    name: 'calculate_thin_capitalisation_financial_adi',
    title: 'Thin capitalisation calculator for financial entities and ADIs',
    description: `For an income year from ${years[0]} to ${years.at(-1)}: how much of a financial entity's (non-ADI) or ADI's debt `
      + 'deductions Subdivisions 820-B to 820-E of the ITAA 1997 disallow, under the maximum allowable debt test (ss 820-90, 820-190), '
      + 'third party debt test choice (ss 820-85(2C), 820-185(2C), 820-427A) or ADI minimum capital amount test (ss 820-305, 820-400), '
      + 'with the exemptions of ss 820-35, 820-37 and 820-39 and each debt deduction\'s share. Amounts in AUD. Works income years starting on '
      + 'or after 1 July 2023 only. A financial entity (s 995-1(1)) is an entity other than an ADI that is a registered corporation carrying '
      + 'on a business of providing finance (not mainly for its associates) and deriving all or substantially all of its profits from it, a '
      + 'securitisation vehicle, or a financial services licensee (or an entity exempt from licensing) dealing in securities or derivatives '
      + '(not mainly with its associates); any other entity is a general class investor (s 820-46(2)) and belongs on the thin capitalisation '
      + 'tool, not this one. Every amount must exclude what is attributable to overseas permanent establishments; an inward investor '
      + '(financial) states only the associate entity debt and equity, non-debt liabilities, zero-capital amount and on-lent amount that '
      + 'arise because of its Australian investments; an inward ADI states only debt deductions attributable to its Australian permanent '
      + 'establishment that are not allowable OB deductions, and average debt without the debt capital giving rise to allowable OB '
      + 'deductions. Does not work general class investors, part-year periods, arm\'s length judgements, Australian plantation forestry '
      + 'entities (Schedule 2 item 146) or Subdivision 820-EAA (income years starting on or after 1 July 2024): debt deductions are after '
      + 'any Subdivision 820-EAA disallowance. Unless an exemption applies, an input another class or test does not use is refused.',
    inputSchema: inputSchema(kit, years),
    run(input) {
      /** @type {Record<string, unknown>} */
      const call = {
        test: input.test,
        entity_class: input.entityClass,
        plantation_forestry_entity: false,
        special_purpose_entity: input.specialPurposeEntity,
        outward_investor_only: input.outwardInvestorOnly,
        associate_inclusive_debt_deductions: input.associateInclusiveDebtDeductions,
        debt_deductions: input.debtDeductions.map((/** @type {Record<string, any>} */ d) => ({
          label: d.label,
          amount: d.amount,
          ...(d.thirdParty === undefined ? {} : { third_party: d.thirdParty }),
        })),
        year: input.year,
        scope_confirmed: input.scopeConfirmed,
      };
      for (const [name, key] of FIELDS) if (input[name] !== undefined) call[key] = input[name]; // eslint-disable-line security/detect-object-injection -- name and key come from this tool's own field list
      return {
        ...calculate.thinCapitalisationFinancialAdi(call),
        currency: 'AUD',
        source: `${CALCULATORS}thin-capitalisation-financial-adi/`,
      };
    },
  });
}
