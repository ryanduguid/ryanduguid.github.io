// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The payroll tax grouping page's layer over assets/payroll-tax-group.mjs: the command's input from the form,
// how the page writes that input, and the result it shows.

import { FACT_TESTS, payrollTaxGroup } from './payroll-tax-group.mjs';
import { PLACE_NAMES } from './payroll-tax-monthly.mjs';
import { CENTS_CLAUSES } from './payroll-tax.mjs';

const PERSONS_ON_PAGE = ['A', 'B', 'C', 'D'];
const LINKS_ON_PAGE = 4;

/** The command's input from the page's form. @param {(name: string) => string} value */
export function payrollGroupFormInput(value) {
  const persons = PERSONS_ON_PAGE.map((id) => {
    const low = id.toLowerCase();
    /** @type {Record<string, unknown>} */
    const p = { id };
    if (value(`taxable-${low}`).trim() !== '') p.taxable_wages = value(`taxable-${low}`);
    if (value(`interstate-${low}`).trim() !== '') p.interstate_wages = value(`interstate-${low}`);
    if (value(`business-${low}`) !== '') p.carries_on_business = value(`business-${low}`) === 'yes';
    return p;
  });
  /** @type {Record<string, unknown[]>} */
  const links = { related_bodies_corporate: [], common_employees: [], controlling_interests: [], voting_interests: [] };
  for (let n = 1; n <= LINKS_ON_PAGE; n += 1) {
    const [kind, from, to] = [value(`link-${n}`), value(`from-${n}`), value(`to-${n}`)];
    if (kind === 'related') links.related_bodies_corporate.push([from, to]);
    if (kind === 'employees') links.common_employees.push([from, to]);
    if (kind === 'voting') links.voting_interests.push({ holders: [from], corporation: to, percent: value(`percent-${n}`) });
    if (kind === 'control') {
      const test = value(`test-${n}`);
      links.controlling_interests.push({ holders: [from], business: to, test,
        ...(FACT_TESTS.includes(test) ? {} : { percent: value(`percent-${n}`) }) });
    }
  }
  const place = value('jurisdiction');
  /** @type {Record<string, unknown>} */
  const call = { jurisdiction: place, employer: value('employer'), persons, employed_all_year: true, year: '2026-27', scope_confirmed: true };
  for (const [key, list] of Object.entries(links)) if (list.length) call[key] = list;
  if (value('dge') !== '') call.designated_group_employers = [value('dge')];
  if (value('excluded') !== '') call.exclusions = [value('excluded')];
  if (place === 'qld' && value('order') !== '') call.excess_deduction_order = [value('order')];
  if (place === 'nt') call.annual_calculation_allowed = value('allowed') === 'yes';
  return call;
}

/** How the page writes the command's input. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function payrollGroupInputsText(x, aud) {
  const wages = x.persons.filter((/** @type {any} */ p) => p.taxable_wages !== undefined || p.interstate_wages !== undefined)
    .map((/** @type {any} */ p) => `${p.id} ${aud(Number(p.taxable_wages ?? 0))}${p.interstate_wages && Number(p.interstate_wages) > 0
      ? ` (and ${aud(Number(p.interstate_wages))} interstate)` : ''}`);
  const links = [...(x.related_bodies_corporate ?? []).map((/** @type {string[]} */ [a, b]) => `${a} and ${b} related bodies corporate`),
    ...(x.common_employees ?? []).map((/** @type {string[]} */ [a, b]) => `${a} and ${b} share employees`),
    ...(x.controlling_interests ?? []).map((/** @type {any} */ c) => `${c.holders.join(' and ')} controls ${c.business} (${c.test.replaceAll('_', ' ')}${c.percent ? ` ${c.percent}%` : ''})`),
    ...(x.voting_interests ?? []).map((/** @type {any} */ v) => `${v.holders.join(' and ')} holds ${v.percent}% of the votes in ${v.corporation}`)];
  return `${PLACE_NAMES.get(x.jurisdiction)}, 2026-27, wages all year; employer ${x.employer}; taxable wages ${wages.join(', ')}`
    + `; ${links.join('; ')}; designated group employer ${x.designated_group_employers?.[0] ?? 'none'}`
    + `${x.exclusions ? `; ${x.exclusions[0]} excluded` : ''}${x.excess_deduction_order ? `; excess to ${x.excess_deduction_order[0]}` : ''}`
    + `${x.jurisdiction === 'nt' ? `; annual calculation ${x.annual_calculation_allowed ? '' : 'not '}allowed in writing` : ''}`;
}

/** What the page calls each amount. */
const ROWS = new Map([['taxable_wages', 'Group taxable wages in the jurisdiction (GTW)'], ['interstate_wages', 'Group interstate wages (GIW)'],
  ['australian_wages', 'Group Australian wages (GTW + GIW)'], ['whole_taxable_wages', 'GTW in the formulas, cents dropped'],
  ['whole_australian_wages', 'Australian wages in the formulas, cents dropped'], ['australian_deduction', 'Deduction on the group’s Australian wages'],
  ['deduction', 'That deduction shared by GTW over the Australian wages'], ['group_deduction', 'The group’s single deduction'],
  ['dge_deduction', 'Taken by the designated group employer, up to its wages (s 45)'], ['excess_deduction', 'Excess deduction (s 45)'],
  ['excess_unshared', 'Excess no member takes (s 48(2))'], ['top_bracket_deduction', 'Top bracket share the designated group employer also deducts (Sch 1 cl 9B(2))']]);

/** The choice to mark for a refusal, by code. */
const CHOICE_FIELDS = new Map([['payroll_tax_group.dge_not_member', 'dge'], ['payroll_tax_group.exclusion_barred', 'excluded']]);

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function payrollGroupResult(value, aud) {
  const input = payrollGroupFormInput(value);
  let r;
  try {
    r = payrollTaxGroup(input);
  } catch (error) {
    const { code = '', message } = /** @type {Error & { code?: string }} */ (error);
    if (code === 'payroll_tax_group.not_grouped') {
      throw Object.assign(new Error(`Person ${input.employer} is not a member of a group on these facts: use the payroll tax calculator.`), { field: 'employer' });
    }
    if (code === 'payroll_tax_group.excess_order_invalid') {
      throw Object.assign(new Error('Queensland’s excess deduction needs a designated group employer, and can go only to another member of its group that has Queensland taxable wages (Payroll Tax Act 1971 (Qld) s 46).'), { field: 'order' });
    }
    if (code === 'payroll_tax_group.excess_unnominated') {
      throw Object.assign(new Error('The group deduction is more than the designated group employer’s wages, and no one is nominated for the excess deduction: that employer nominates the members who share it (Payroll Tax Act 1971 (Qld) s 46), or the commissioner determines them (s 47).'), { field: 'order' });
    }
    if (code === 'payroll_tax_group.percent_invalid') {
      const n = [1, 2, 3, 4].find((link) => (value(`link-${link}`) === 'voting' || (value(`link-${link}`) === 'control' && !FACT_TESTS.includes(value(`test-${link}`))))
        && Number(value(`percent-${link}`)) === 0);
      if (n) throw Object.assign(new Error(`Enter the percent for link ${n}, above 0 and at most 100.`), { field: `percent-${n}` });
    }
    const [, alone] = /^([A-D]) holds a controlling interest alone/.exec(message) ?? [];
    if (alone) {
      throw Object.assign(new Error(`Choose Yes or No for whether person ${alone} carries on a business: it holds a controlling interest alone, so that decides the group.`), { field: `business-${alone.toLowerCase()}` });
    }
    const [, list, person] = /^(related_bodies_corporate|common_employees) names "([A-D])" twice/.exec(message) ?? [];
    if (list) {
      const kind = list === 'common_employees' ? 'employees' : 'related';
      const n = [1, 2, 3, 4].find((link) => value(`link-${link}`) === kind && value(`from-${link}`) === value(`to-${link}`));
      throw Object.assign(new Error(`Link ${n} joins person ${person} to person ${person}: choose 2 different persons.`), { field: `to-${n}` });
    }
    const unstated = /^([A-D])'s interstate_wages is not stated/.exec(message);
    if (!unstated) throw Object.assign(/** @type {Error} */ (error), { field: CHOICE_FIELDS.get(code) });
    throw Object.assign(new Error(`Enter person ${unstated[1]}’s taxable wages in other states and territories, or 0.`), { field: `interstate-${unstated[1].toLowerCase()}` });
  }
  /** @type {[string, string][]} */
  const rows = Object.entries(r.amounts).map(([id, amount]) => [`${ROWS.get(id)}${id.startsWith('whole_')
    ? ` (${CENTS_CLAUSES.get(/** @type {string} */ (input.jurisdiction))})` : ''}`, aud(Number(amount))]);
  for (const { person, share } of r.excess_shares ?? []) rows.push([`Excess taken by ${person} (s 48(2))`, aud(Number(share))]);
  const principal = rows.findIndex(([label]) => label === ROWS.get('group_deduction'));
  const bases = r.bases.map((b) => `${b.persons.join(', ')} by ${b.basis} (${b.provision})`).join('; ');
  const claim = r.designated_group_employer === null ? (input.jurisdiction === 'wa' ? 'the group deducts it (s 17(3A))' : 'no designated group employer, so no member deducts')
    : `${r.designated_group_employer} is the designated group employer and alone deducts it`;
  const liable = r.members_liable === false ? '; no member is liable for the year' : '';
  return { inputs: payrollGroupInputsText(input, aud), rows, principal,
    note: `The group is ${r.group.join(', ')}: ${bases}. ${claim}${liable}` };
}
