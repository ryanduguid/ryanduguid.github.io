// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for the Home Guarantee Scheme (First Home Guarantee and Family Home Guarantee).
// Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** @param {string} key */
const camel = (key) => key.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());

/**
 * @param {ToolKit} kit
 * @param {Pick<BusinessCalculators, 'homeGuarantee' | 'HOME_GUARANTEE_YEARS' | 'HOME_GUARANTEE_STREAMS'
 *   | 'HOME_GUARANTEE_AREAS' | 'HOME_GUARANTEE_FIRST_FACTS' | 'HOME_GUARANTEE_FAMILY_FACTS'
 *   | 'HOME_GUARANTEE_LOAN_FACTS'>} calculate
 */
export function homeGuaranteeTool(kit, calculate) {
  const { tool, text, choice, whole, record, CALCULATORS } = kit;
  const years = calculate.HOME_GUARANTEE_YEARS;
  const sharedKeys = new Set([...calculate.HOME_GUARANTEE_LOAN_FACTS.map(([k]) => String(k)), 'adult_citizen_or_resident']);
  const firstOnly = calculate.HOME_GUARANTEE_FIRST_FACTS.filter(([k]) => !sharedKeys.has(k));
  const familyOnly = calculate.HOME_GUARANTEE_FAMILY_FACTS.filter(([k]) => !sharedKeys.has(k));
  const allFacts = [
    ...firstOnly.map(([key, words]) => /** @type {const} */ ([key, `${words} (first_home only)`])),
    ...familyOnly.map(([key, words]) => /** @type {const} */ ([key, `${words} (family_home only)`])),
    ['adult_citizen_or_resident', 'each borrower is at least 18 and an Australian citizen or permanent resident (s 29D(1)(b), (3)(b), (3A)(c))'],
    ...calculate.HOME_GUARANTEE_LOAN_FACTS,
  ];
  return tool({
    name: 'calculate_home_guarantee',
    title: 'Home Guarantee Scheme calculator',
    description: 'First Home Guarantee (s 29I) and Family Home Guarantee (s 29IB) eligibility checks under Part 5A of the Housing '
      + 'Australia Investment Mandate Direction 2018 for a guarantee issued from 1 October 2025 to 30 June 2027 (no income caps or '
      + 'place limits; titled Australian Government 5% Deposit Scheme from 1 October 2025), as at 2 December 2026: property value within '
      + 'the s 29F(1) area cap (Northern Territory split into nt_capital $750,000 and nt_other $600,000 from 1 July 2026 under s 46), '
      + 'unrounded loan-to-value ratio above 80% and at most 95% (98% for family_home; exact 80%, 95% or 98% refused before 1 July 2026), '
      + 'borrower count (at most 2 for first_home, 1 for family_home) and deposit. Every required eligibility fact must be true or the '
      + 'call is refused. Amounts in AUD.',
    inputSchema: record({
      year: choice([...years], `Financial year of issue, ${years[0]} or ${years.at(-1)}.`),
      stream: choice([...calculate.HOME_GUARANTEE_STREAMS], 'Guarantee stream: first_home (s 29I) or family_home (s 29IB).'),
      issueDate: text('date', 'Day Housing Australia approved the guarantee (s 44(2)), YYYY-MM-DD, inside the year and from 1 October 2025.'),
      area: choice(calculate.HOME_GUARANTEE_AREAS.map(([code]) => code),
        'Price cap area (s 29F(1) and s 4A): nt before 1 July 2026, nt_capital or nt_other from that day.'),
      propertyValue: text('trillionCost', 'Residential property value in AUD, above 0 and at most 1,000,000,000,000 (at most 2 decimal places).'),
      loanAmount: text('trillionCost', 'Home loan amount in AUD, from 0 to 1,000,000,000,000 (at most 2 decimal places).'),
      borrowers: whole(1, 20, 'Number of borrowers under the loan agreement (1 to 20).'),
      ...Object.fromEntries(allFacts.map(([key, words]) => [camel(key),
        { type: /** @type {const} */ ('boolean'), description: `Established that ${words}; false when omitted.` }])),
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['year', 'stream', 'issueDate', 'area', 'propertyValue', 'loanAmount', 'borrowers']),
    run(input) {
      const streamFacts = input.stream === 'family_home'
        ? [...calculate.HOME_GUARANTEE_FAMILY_FACTS, ...calculate.HOME_GUARANTEE_LOAN_FACTS]
        : [...calculate.HOME_GUARANTEE_FIRST_FACTS, ...calculate.HOME_GUARANTEE_LOAN_FACTS];
      /** @type {Record<string, unknown>} */
      const facts = Object.fromEntries(streamFacts.map(([key]) => [key, input[camel(key)] ?? false]));
      for (const [key] of [...firstOnly, ...familyOnly]) {
        if (input[camel(key)] !== undefined && !(key in facts)) facts[key] = input[camel(key)];
      }
      const r = calculate.homeGuarantee({
        stream: input.stream, area: input.area, issue_date: input.issueDate, property_value: input.propertyValue,
        loan_amount: input.loanAmount, borrowers: input.borrowers, facts, year: input.year,
        scope_confirmed: input.scopeConfirmed ?? true,
      });
      return { ...r, currency: 'AUD', source: `${CALCULATORS}home-guarantee/` };
    },
  });
}
