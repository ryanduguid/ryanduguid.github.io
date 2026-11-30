// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for payroll tax grouping: the group an employer belongs to in one state or territory for
// 2026-27 and the group's single deduction. Imported by assets/webmcp-business-b.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */
/** @typedef {import('./webmcp-tools.mjs').Schema} Schema */

const PLACES = ['nsw', 'vic', 'qld', 'wa', 'sa', 'tas', 'act', 'nt'];
const TESTS = ['board_composition', 'directors_obliged', 'discretionary_object', 'sole_owner', 'board_members', 'director_votes',
  'partnership_capital', 'partnership_profits', 'trust_interests', 'voting_shares'];

const DESCRIPTION = 'The payroll tax group an employer belongs to in one Australian state or territory for 2026-27 and the '
  + 'single deduction the group shares, worked on the group\'s wages and claimed by the designated group employer alone '
  + '(Western Australia: by the group). Groups by related bodies corporate (s 70), common employees (s 71), common control '
  + 'over 50% (s 72, passed along chains), tracing of interests in corporations over 50% (ss 73, 76 to 78) and smaller '
  + 'groups subsumed (s 74), less persons excluded (s 79); Queensland and Western Australia by their own sections. '
  + 'Amounts in AUD. Does not cover part-year employment, the tax itself, exemptions or other years.';

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'payrollTaxGroupStated' | 'PAYROLL_GROUP_YEARS'>} calculate */
export function payrollTaxGroupTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const id = (/** @type {string} */ description) => /** @type {Schema} */ ({ type: 'string', description });
  const ids = (/** @type {number} */ most, /** @type {string} */ description) => /** @type {Schema} */ (
    { type: 'array', maxItems: most, items: id('A person\'s id from persons.'), description });
  const pairs = (/** @type {string} */ what) => /** @type {Schema} */ ({ type: 'array', maxItems: 100,
    items: ids(2, 'The 2 persons\' ids.'), description: `Pairs of persons that ${what}.` });
  const holders = ids(50, 'Ids of the persons who hold the interest together, 1 or more.');
  const flag = (/** @type {string} */ description) => /** @type {Schema} */ ({ type: 'boolean', description });
  return tool({
    name: 'calculate_payroll_tax_group',
    title: 'Payroll tax grouping calculator',
    description: DESCRIPTION,
    inputSchema: record({
      year: choice([...calculate.PAYROLL_GROUP_YEARS], 'Financial year: 2026-27.'),
      jurisdiction: choice(PLACES, 'State or territory, lower case.'),
      employer: id('Id of the employer asking, one of persons.'),
      employedAllYear: flag('Every person paid wages for the whole year; false refuses.'),
      persons: { type: 'array', maxItems: 50, description: 'Each business, 2 to 50, with its wages for the year.',
        items: record({
          id: id('A unique id.'),
          taxableWages: text('trillionCost', 'Taxable wages in the jurisdiction in AUD; nil when omitted.'),
          interstateWages: text('trillionCost', 'Taxable wages in other states and territories in AUD; required for each member of the group, "0" where it paid none.'),
          carriesOnBusiness: flag('Whether it carries on a business, which a control test needs.'),
        }, ['id']) },
      relatedBodiesCorporate: pairs('are related bodies corporate'),
      commonEmployees: pairs('share employees'),
      controllingInterests: { type: 'array', maxItems: 100, description: 'Interests that may give control of a business (s 72).',
        items: record({
          holders,
          business: id('Id of the person carrying on the business.'),
          test: choice(TESTS, 'The s 72(2) test; the percentage tests pass above 50%.'),
          percent: text('rate', 'For a percentage test only: the percent held, above 0 and at most 100.'),
        }, ['holders', 'business', 'test']) },
      votingInterests: { type: 'array', maxItems: 100, description: 'Voting interests in a corporation, traced through chains (ss 73, 76 to 78).',
        items: record({
          holders,
          corporation: id('Id of the corporation.'),
          percent: text('rate', 'The percent of the votes held, above 0 and at most 100.'),
        }, ['holders', 'corporation', 'percent']) },
      exclusions: ids(50, 'Ids the commissioner excluded from the group (s 79).'),
      designatedGroupEmployers: ids(50, 'The designated group employer\'s id; 2 or more refuses.'),
      excessDeductionOrder: ids(50, 'Queensland only: ids taking the excess deduction, in order.'),
      annualCalculationAllowed: flag('Northern Territory only: the commissioner allowed the annual calculation in writing.'),
      scopeConfirmed: flag('Optional scope confirmation; false refuses.'),
    }, ['year', 'jurisdiction', 'employer', 'employedAllYear', 'persons']),
    run(input) {
      /** @type {Record<string, unknown>} */
      const call = { jurisdiction: input.jurisdiction, employer: input.employer, employed_all_year: input.employedAllYear, year: input.year,
        scope_confirmed: input.scopeConfirmed ?? true,
        persons: input.persons.map((/** @type {Record<string, any>} */ p) => ({ id: p.id,
          ...(p.taxableWages === undefined ? {} : { taxable_wages: p.taxableWages }),
          ...(p.interstateWages === undefined ? {} : { interstate_wages: p.interstateWages }),
          ...(p.carriesOnBusiness === undefined ? {} : { carries_on_business: p.carriesOnBusiness }) })) };
      for (const [from, to] of [['relatedBodiesCorporate', 'related_bodies_corporate'], ['commonEmployees', 'common_employees'],
        ['controllingInterests', 'controlling_interests'], ['votingInterests', 'voting_interests'], ['exclusions', 'exclusions'],
        ['designatedGroupEmployers', 'designated_group_employers'], ['excessDeductionOrder', 'excess_deduction_order'],
        ['annualCalculationAllowed', 'annual_calculation_allowed']]) {
        if (input[from] !== undefined) call[to] = input[from];
      }
      return { ...calculate.payrollTaxGroupStated(call), currency: 'AUD', source: `${CALCULATORS}payroll-tax-group/` };
    },
  });
}
