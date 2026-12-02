// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for the age pension rate under Pension Rate Calculator A (Social Security Act 1991 s 1064).
// Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** The fact names an agent passes, in camel case, by the command's names. @param {string} key */
const camel = (key) => key.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());

/** @param {ToolKit} kit
 * @param {Pick<BusinessCalculators, 'agePension' | 'agePensionYear' | 'AGE_PENSION_FACTS' | 'AGE_PENSION_CIRCUMSTANCES'>} calculate */
export function agePensionTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const boolean = (/** @type {string} */ description) => ({ type: /** @type {const} */ ('boolean'), description });
  return tool({
    name: 'calculate_age_pension',
    title: 'Age pension calculator',
    description: 'One fortnight\'s age pension for a single person or each member of a couple who both receive it, on a day from 20 September '
      + '2025 to 19 March 2027, under Pension Rate Calculator A (Social Security Act 1991 s 1064): the maximum rate (MBR, pension supplement '
      + 'and energy supplement) less the larger of the income test reduction (ordinary income plus deemed income from financial assets, '
      + 'ss 1076, 1077, 1081 and 1082) and the assets test reduction. From 20 September 2026 the maximum is $1,237.70 single and $933.00 each for a couple. '
      + 'Every fact must be true or the call is refused; a circumstance left out is taken as not applying, and one the calculator does not work '
      + 'is refused with its provision. Amounts in AUD with at most 2 decimal places.',
    inputSchema: record({
      date: text('date', 'The day the rate is for, YYYY-MM-DD, from 2025-09-20 to 2027-03-19; it also sets the financial year.'),
      relationship: choice(['single', 'couple'], 'single, or couple: a couple who both receive age pension.'),
      homeowner: boolean('Whether the person or couple own their home (s 1064-G3).'),
      ordinaryIncome: text('cost', 'Ordinary income a fortnight after any work bonus, a couple\'s combined.'),
      financialAssets: text('cost', 'Financial assets to be deemed, a couple\'s combined.'),
      assets: text('cost', 'All assessable assets, the financial assets included, a couple\'s combined.'),
      ...Object.fromEntries(calculate.AGE_PENSION_FACTS.map(([key, words]) => [camel(key), boolean(`Established that ${words}; false when omitted.`)])),
      ...Object.fromEntries(calculate.AGE_PENSION_CIRCUMSTANCES.map(([key, words, under]) => [camel(key),
        boolean(`${words.slice(key.length + 2)}${under ? `; an input only where ${camel(under)} is true` : ''}; false when omitted.`)])),
      scopeConfirmed: boolean('Optional scope confirmation; false refuses.'),
    }, ['date', 'relationship', 'homeowner', 'ordinaryIncome', 'financialAssets', 'assets']),
    run(input) {
      /** @type {Record<string, unknown>} */
      const facts = Object.fromEntries(calculate.AGE_PENSION_FACTS.map(([key]) => [key, input[camel(key)] ?? false]));
      for (const [key, , under] of calculate.AGE_PENSION_CIRCUMSTANCES) {
        // A child circumstance goes in when its parent is true or when the agent gave it, so the command refuses it then.
        if (under === null || facts[under] === true || input[camel(key)] !== undefined) facts[key] = input[camel(key)] ?? false;
      }
      const r = calculate.agePension({ date: input.date, relationship: input.relationship, homeowner: input.homeowner,
        ordinary_income: input.ordinaryIncome, financial_assets: input.financialAssets, assets: input.assets, facts,
        year: calculate.agePensionYear(input.date), scope_confirmed: input.scopeConfirmed ?? true });
      return { ...r, source: `${CALCULATORS}age-pension/` };
    },
  });
}
