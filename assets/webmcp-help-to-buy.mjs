// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for Help to Buy: the Commonwealth's contribution and the entry conditions of the Help to Buy
// Program Directions 2025. Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** The fact names an agent passes, in camel case, by the command's names. @param {string} key */
const camel = (key) => key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());

/** @param {ToolKit} kit
 * @param {Pick<BusinessCalculators, 'helpToBuy' | 'HELP_TO_BUY_YEARS' | 'HELP_TO_BUY_AREAS' | 'HELP_TO_BUY_FACTS'>} calculate */
export function helpToBuyTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const years = calculate.HELP_TO_BUY_YEARS;
  return tool({
    name: 'calculate_help_to_buy',
    title: 'Help to Buy calculator',
    description: 'The Commonwealth\'s Help to Buy contribution, the agreed share of the purchase price to the cent, and the entry '
      + 'conditions of the Help to Buy Program Directions 2025 for an application from 1 July 2025 to 30 June 2027 (applications opened on 5 December 2025), as at 29 November 2026: the area\'s price '
      + 'cap (s 7), a share of 5% to 30% (existing home) or 40% (new home), the contribution and deposit at least 20% of the lender\'s '
      + 'valuation (s 16), a deposit of at least 2% (s 17) and taxable income within the threshold ($100,000 single, $160,000 single '
      + 'parent or joint in 2025-26; $103,000 and $165,000 in 2026-27). With a valuation below the price, also the share Housing Australia '
      + 'may set at settlement (s 25(3)). Every eligibility fact must be true or the call is refused. Whole AUD.',
    inputSchema: record({
      year: choice([...years], `Financial year of the application, ${years[0]} or ${years.at(-1)}.`),
      applicationDate: text('date', 'Day of the application, YYYY-MM-DD, inside the year.'),
      area: choice(calculate.HELP_TO_BUY_AREAS.map(([code]) => code), 'Price cap area (Program Directions s 7).'),
      property: choice(['existing', 'new'], 'An existing home or a new home.'),
      purchasePrice: text('cost', 'Purchase price in whole AUD, 1 to 1,000,000,000.'),
      lenderValuation: text('cost', 'The participating lender\'s valuation in whole AUD, 1 to 1,000,000,000.'),
      deposit: text('cost', 'Your deposit in whole AUD, 0 to 1,000,000,000.'),
      agreedPercentage: text('percent', 'The agreed Commonwealth share in per cent of the price, above 0 and at most 100, at most 2 decimal places.'),
      applicants: choice(['single', 'single_parent', 'joint'], 'One applicant, a single parent or joint applicants.'),
      taxableIncome: text('cost', 'Taxable income on the latest notice of assessment in whole AUD, combined for joint applicants.'),
      ...Object.fromEntries(calculate.HELP_TO_BUY_FACTS.map(([key, words]) => [camel(key),
        { type: /** @type {const} */ ('boolean'), description: `Established that ${words}; false when omitted.` }])),
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['year', 'applicationDate', 'area', 'property', 'purchasePrice', 'lenderValuation', 'deposit', 'agreedPercentage', 'applicants',
      'taxableIncome']),
    run(input) {
      const r = calculate.helpToBuy({ area: input.area, property: input.property, purchase_price: input.purchasePrice,
        agreed_percentage: input.agreedPercentage, deposit: input.deposit, lender_valuation: input.lenderValuation,
        applicants: input.applicants, taxable_income: input.taxableIncome, application_date: input.applicationDate,
        facts: Object.fromEntries(calculate.HELP_TO_BUY_FACTS.map(([key]) => [key, input[camel(key)] ?? false])),
        year: input.year, scope_confirmed: input.scopeConfirmed ?? true });
      return { ...r, source: `${CALCULATORS}help-to-buy/` };
    },
  });
}
