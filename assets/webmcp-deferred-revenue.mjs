// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for the AASB 15 deferred revenue schedule of one performance obligation satisfied over time.
// Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'deferredRevenue' | 'DEFERRED_REVENUE_YEARS'>} calculate */
export function deferredRevenueTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const years = calculate.DEFERRED_REVENUE_YEARS;
  const fact = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('boolean'), description: what });
  const dated = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('array'), maxItems: 500, description: what,
    items: record({ date: text('date', 'Day, YYYY-MM-DD.'), amount: text('trillionCost', 'Amount in AUD, above nil.') }, ['date', 'amount']) });
  return tool({
    name: 'calculate_deferred_revenue',
    title: 'Deferred revenue calculator',
    description: 'For one performance obligation satisfied over time under AASB 15, in 2020-21 to 2026-27: revenue recognised to each '
      + 'period end by days elapsed, by whole months or by milestones reached (paras 39, 40, B14, B15 and B18), and the contract '
      + 'liability, contract asset and receivable from amounts due and payments received (paras 105 to 108). Amounts in AUD, '
      + 'rounded to the cent. Refuses variable consideration, a significant financing component, a changed measure of progress, '
      + 'consideration above the price and a period over 120 months.',
    inputSchema: record({
      year: choice([...years], `Financial year the performance starts in, ${years[0]} to ${years.at(-1)}.`),
      contractAmount: text('trillionCost', 'Transaction price in AUD, above nil.'),
      start: text('date', 'First day of performance, YYYY-MM-DD, inside the year.'),
      end: text('date', 'Last day of performance, YYYY-MM-DD, at most 120 months after the start.'),
      pattern: choice(['daily', 'monthly', 'milestones'], 'Measure of progress: days elapsed, whole months elapsed (start on a '
        + 'month\'s first day, end on a month\'s last day) or milestones reached.'),
      milestones: { type: 'array', maxItems: 100, description: 'Pattern milestones only, required then: 1 to 100 milestones, adding up to the price.',
        items: record({ label: { type: 'string', description: 'Name of the milestone.' }, date: text('date', 'Day reached, YYYY-MM-DD.'),
          amount: text('trillionCost', 'Revenue on reaching it, in AUD.') }, ['label', 'date', 'amount']) },
      periodEnds: { type: 'array', maxItems: 120, items: text('date', 'Period end, YYYY-MM-DD.'),
        description: '1 to 120 period ends, strictly ascending.' },
      billed: dated('Up to 500 amounts falling due, each on its due day.'),
      received: dated('Up to 500 payments received, each on its day.'),
      variableConsideration: fact('The price includes variable consideration (refused).'),
      significantFinancingComponent: fact('The contract has a significant financing component (refused).'),
      estimateChanged: fact('The measure of progress or its estimates changed (refused).'),
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['year', 'contractAmount', 'start', 'end', 'pattern', 'periodEnds', 'billed', 'received', 'variableConsideration',
      'significantFinancingComponent', 'estimateChanged']),
    run(input) {
      const r = calculate.deferredRevenue({ contract_amount: input.contractAmount, start: input.start, end: input.end, pattern: input.pattern,
        ...(input.milestones === undefined ? {} : { milestones: input.milestones }), period_ends: input.periodEnds, billed: input.billed,
        received: input.received, variable_consideration: input.variableConsideration,
        significant_financing_component: input.significantFinancingComponent, estimate_changed: input.estimateChanged, year: input.year,
        scope_confirmed: input.scopeConfirmed ?? true });
      return { ...r, currency: 'AUD', source: `${CALCULATORS}deferred-revenue/` };
    },
  });
}
