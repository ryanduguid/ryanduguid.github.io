// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for rent assistance under Social Security Act 1991 Part 3.7 (ss 1070L and 1070Q).
// Imported by assets/webmcp-business-f.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** The fact names an agent passes, in camel case, by the command's names. @param {string} key */
const camel = (key) => key.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());

/** @param {ToolKit} kit
 * @param {Pick<BusinessCalculators, 'rentAssistance' | 'RENT_ASSISTANCE_YEARS' | 'RENT_ASSISTANCE_SITUATIONS' | 'RENT_ASSISTANCE_FACTS'>} calculate */
export function rentAssistanceTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const boolean = (/** @type {string} */ description) => ({ type: /** @type {const} */ ('boolean'), description });
  return tool({
    name: 'calculate_rent_assistance',
    title: 'Rent assistance calculator',
    description: 'One fortnight\'s rent assistance on a day from 1 July 2026 to 19 March 2027 under Social Security Act 1991 Part 3.7 '
      + '(ss 1070L and 1070Q) for a person without dependent children: 75 cents per dollar of rent above the rent threshold (37.5 cents '
      + 'each where a couple both receive it), up to Rate B for the family situation (two-thirds rounded half up to the cent for a single sharer, '
      + 'half where a couple both receive it). From 20 September 2026 the maximum is $223.80 single, $149.20 single sharer and $211.00 couple combined. '
      + 'The single sharer rate does not apply to a person who pays board and lodging, lives in exempt accommodation or a nursing home, or receives disability support pension or carer payment (s 5A(2)); the tool does not ask for the payment, so use single_sharer only where the rate applies. '
      + 'Every fact must be true or the call is refused. Amounts in AUD with at most 2 decimal places.',
    inputSchema: record({
      date: text('date', 'The day the rate is for, YYYY-MM-DD, from 2026-07-01 to 2027-03-19.'),
      situation: choice([...calculate.RENT_ASSISTANCE_SITUATIONS.map(([key]) => key)], 'Family situation under s 1070L and s 1070Q. single_sharer is not for a recipient of disability support pension or carer payment, a boarder or a resident of exempt accommodation or a nursing home (s 5A(2)).'),
      fortnightlyRent: text('trillionCost', 'Fortnightly rent paid or payable in AUD, a couple\'s combined, at most 2 decimal places.'),
      ...Object.fromEntries(calculate.RENT_ASSISTANCE_FACTS.map(([key, words]) => [camel(key), boolean(`Established that ${words}; false when omitted.`)])),
      scopeConfirmed: boolean('Confirmed: the stated scope holds; required true, false refuses.'),
    }, ['date', 'situation', 'fortnightlyRent', 'scopeConfirmed']),
    run(input) {
      const facts = Object.fromEntries(calculate.RENT_ASSISTANCE_FACTS.map(([key]) => [key, input[camel(key)] ?? false]));
      const r = calculate.rentAssistance({ date: input.date, situation: input.situation, fortnightly_rent: input.fortnightlyRent,
        facts, year: calculate.RENT_ASSISTANCE_YEARS[0], scope_confirmed: input.scopeConfirmed });
      return { ...r, source: `${CALCULATORS}rent-assistance/` };
    },
  });
}
