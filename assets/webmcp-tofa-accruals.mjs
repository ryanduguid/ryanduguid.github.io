// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for the TOFA accruals method: ITAA 1997 s 230-455 (whether Division 230 applies) and
// ss 230-100, 230-130, 230-135 and 230-170 (spreading a sufficiently certain overall gain or loss).
// Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'tofaAccruals' | 'TOFA_YEARS' | 'TOFA_ELECTIONS' | 'TOFA_ENTITIES'>} calculate */
export function tofaAccrualsTool(kit, calculate) {
  const { tool, text, choice, record, whole, CALCULATORS } = kit;
  const years = calculate.TOFA_YEARS;
  const fact = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('boolean'), description: what });
  const figure = (/** @type {string} */ what) => text('trillionCost', `${what} in AUD at the end of the income year before the one `
    + 'the arrangement starts in, or of the start year if the entity came into existence in it '
    + '(s 230-455(2) to (4)); assets and financial assets valued under s 230-455(5). Omit for an individual.');
  return tool({
    name: 'calculate_tofa_accruals',
    title: 'TOFA accruals calculator',
    description: 'For one financial arrangement started in 2020-21 to 2026-27: whether ITAA 1997 Division 230 applies (s 230-455(1), '
      + 'on the stated entity kind, turnover and assets, qualifying security status, an earlier failed test and a s 230-455(7) '
      + 'election) and, where the accruals method applies to a sufficiently certain overall gain or loss (s 230-100(2) and (4)), the '
      + 'gain or loss spread over the arrangement\'s life by compounding accruals at the one rate of return per interval, or by '
      + 'straight line over days where stated to approximate them (s 230-135(2)), each interval\'s accrual and its allocation to '
      + 'income years by days (s 230-170). Intervals are equal whole months, at most 12; each benefit falls on the start or an '
      + 'interval\'s last day. Refuses elective methods, the effective interest method, shorter first or last intervals and '
      + 'benefits that change sign more than once. Does not test the other Subdivision 230-H exceptions, or whether the '
      + 'arrangement is a financial arrangement or a qualifying security: the caller states those. Amounts in AUD. Amounts and the rate are decimal text as the command prints it: '
      + 'an amount may read \'-0.00\' and the rate \'-0E-12\' or \'2.50000E-7\'.',
    inputSchema: record({
      year: choice([...years], `Income year the arrangement starts in, ${years[0]} to ${years.at(-1)}.`),
      start: text('date', 'Day the taxpayer starts to have the arrangement, YYYY-MM-DD, inside the year.'),
      end: text('date', 'Last day of its life, YYYY-MM-DD: the last day of a whole number of intervals from the start.'),
      intervalMonths: whole(1, 12, 'Length of each interval in months (s 230-135(4)).'),
      financialBenefits: { type: 'array', maxItems: 361, description: 'From 2 to 361 sufficiently certain financial benefits.',
        items: record({ date: text('date', 'The start day or an interval\'s last day, YYYY-MM-DD.'),
          amount: text('signedTrillionCost', 'Received positive, provided negative, in AUD; not nil.') }, ['date', 'amount']) },
      method: choice(['compounding', 'straight_line', 'effective_interest'], 'How the gain or loss is spread; effective_interest refuses.'),
      approximationConfirmed: fact('A straight line\'s results approximate compounding accruals over this life (s 230-135(2)(b)).'),
      accrualsChosen: fact('The accruals method is chosen for the overall gain or loss (s 230-100(2)(c)).'),
      entityType: choice([...calculate.TOFA_ENTITIES], 'The s 230-455(1)(a) kind of taxpayer.'),
      aggregatedTurnover: figure('Aggregated turnover'),
      assets: figure('Value of assets'),
      financialAssets: figure('Value of financial assets'),
      qualifyingSecurity: fact('The arrangement is a qualifying security.'),
      thresholdFailedEarlier: fact('A taxpayer other than an individual failed its s 230-455 test for an earlier year (s 230-455(9)).'),
      division230Election: fact('A s 230-455(7) election covers the arrangement.'),
      elections: { type: 'array', maxItems: 5, items: choice([...calculate.TOFA_ELECTIONS], 'An elective tax-timing method.'),
        description: 'Elective methods chosen; [] when none. Any refuses.' },
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['year', 'start', 'end', 'intervalMonths', 'financialBenefits', 'method', 'approximationConfirmed', 'accrualsChosen', 'entityType',
      'qualifyingSecurity', 'thresholdFailedEarlier', 'division230Election', 'elections']),
    run(input) {
      const figures = [['aggregated_turnover', input.aggregatedTurnover], ['assets', input.assets], ['financial_assets', input.financialAssets]]
        .filter(([, v]) => v !== undefined);
      const r = calculate.tofaAccruals({ start: input.start, end: input.end, interval_months: input.intervalMonths,
        financial_benefits: input.financialBenefits, method: input.method, approximation_confirmed: input.approximationConfirmed,
        accruals_chosen: input.accrualsChosen, entity_type: input.entityType, ...Object.fromEntries(figures),
        qualifying_security: input.qualifyingSecurity, threshold_failed_earlier: input.thresholdFailedEarlier,
        division_230_election: input.division230Election, elections: input.elections, year: input.year,
        scope_confirmed: input.scopeConfirmed ?? true });
      return { ...r, currency: 'AUD', source: `${CALCULATORS}tofa-accruals/` };
    },
  });
}
