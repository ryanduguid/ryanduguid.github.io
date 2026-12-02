// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for the AASB 136 impairment test of one asset or cash-generating unit.
// Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'impairmentTest' | 'IMPAIRMENT_TEST_YEARS'>} calculate */
export function impairmentTestTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const years = calculate.IMPAIRMENT_TEST_YEARS;
  const fact = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('boolean'), description: what });
  return tool({
    name: 'calculate_impairment_test',
    title: 'Impairment test calculator',
    description: 'For one asset or cash-generating unit under AASB 136, in 2020-21 to 2026-27: value in use as the stated cash flows '
      + 'and terminal value discounted at one pre-tax rate (paras 30, 31, 33, 39, 55 and A21), the recoverable amount as the higher of that '
      + 'and fair value less costs of disposal (para 18), the impairment loss (para 59) and its allocation to goodwill first, then pro '
      + 'rata by carrying amount, no asset going below its floor (paras 104 and 105). Amounts in AUD, rounded to the cent. Refuses a '
      + 'revalued asset, goodwill alone and goodwill with a non-controlling interest.',
    inputSchema: record({
      year: choice([...years], `Financial year of the test, ${years[0]} to ${years.at(-1)}.`),
      cashFlows: { type: 'array', maxItems: 50, items: text('signedTrillionCost', 'Net cash flow in AUD, negative for an outflow.'),
        description: '1 to 50 yearly cash flows, the first a year after the test.' },
      terminalValue: text('signedTrillionCost', 'Optional value at the end of the last year, in AUD, discounted with it.'),
      discountRate: text('share', 'Pre-tax discount rate as a fraction above 0 and at most 1, at most 6 places: "0.1" is 10%.'),
      fairValueLessCostsOfDisposal: text('trillionCost', 'Optional fair value less costs of disposal in AUD.'),
      assets: { type: 'array', maxItems: 200, description: '1 to 200 assets of the unit, at most one of them goodwill.',
        items: record({ label: { type: 'string', description: 'Name of the asset.' },
          carryingAmount: text('trillionCost', 'Carrying amount in AUD.'),
          goodwill: fact('This line is goodwill.'),
          floor: text('trillionCost', 'Optional: the highest of its fair value less costs of disposal, value in use and nil, in AUD; not for goodwill.'),
        }, ['label', 'carryingAmount', 'goodwill']) },
      revalued: fact('The asset is carried at a revalued amount (refused).'),
      nonControllingInterest: fact('The unit has a non-controlling interest (refused when a goodwill line is present).'),
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['year', 'cashFlows', 'discountRate', 'assets', 'revalued', 'nonControllingInterest']),
    run(input) {
      const optional = (/** @type {string} */ key, /** @type {unknown} */ value) => (value === undefined ? {} : { [key]: value });
      const r = calculate.impairmentTest({ cash_flows: input.cashFlows, ...optional('terminal_value', input.terminalValue),
        discount_rate: input.discountRate, ...optional('fair_value_less_costs_of_disposal', input.fairValueLessCostsOfDisposal),
        assets: input.assets.map((/** @type {Record<string, any>} */ a) => ({ label: a.label, carrying_amount: a.carryingAmount,
          goodwill: a.goodwill, ...optional('floor', a.floor) })),
        revalued: input.revalued, non_controlling_interest: input.nonControllingInterest, year: input.year,
        scope_confirmed: input.scopeConfirmed ?? true });
      return { ...r, currency: 'AUD', source: `${CALCULATORS}impairment-test/` };
    },
  });
}
