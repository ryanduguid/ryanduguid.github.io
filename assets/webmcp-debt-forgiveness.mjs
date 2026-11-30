// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for commercial debt forgiveness: ITAA 1997 Division 245 for one debtor and one forgiveness income
// year. Imported by assets/webmcp-business-f.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {import('./webmcp-tools.mjs').Schema} Schema */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** A camelCase argument as the command's snake_case field, or nothing when absent. */
const given = (/** @type {Record<string, any>} */ x, /** @type {string} */ key, /** @type {string} */ to) => (x[key] === undefined ? {} : { [to]: x[key] });
/** An item list as the command takes it; an omitted list is empty. */
const items = (/** @type {Array<Record<string, any>> | undefined} */ rows, /** @type {string} */ extra = '') => (rows ?? [])
  .map((x) => ({ label: x.label, amount: x.amount, ...given(x, extra, extra) }));

/** The tool's description for the years it covers. @param {readonly string[]} years */
const describe = (years) => `For one debtor's commercial debts forgiven in one income year from ${years[0]} to ${years.at(-1)}: ITAA 1997 Division 245. `
  + 'Each debt\'s gross forgiven amount is its value less the amount offset (s 245-75), shared equally between debtors and rounded '
  + 'half up to the cent (s 245-77); its net forgiven amount is that less the amounts other provisions bring to account (s 245-85), '
  + 'nil rather than negative, less any amount a creditor under common ownership agreed to forgo (s 245-90). The total net forgiven '
  + 'amount (s 245-105) reduces, in order, tax losses (s 245-115), net capital losses of earlier years (s 245-130), the expenditure in '
  + 'the table in s 245-145 and the cost bases of CGT assets, investments in associates last (ss 245-175 and 245-185); what is left '
  + 'is disregarded (s 245-195). Within each list the items are reduced in the order given, each in full before the next; '
  + 'ss 245-120(1)(b), 245-135(1)(b), 245-150(1)(b) and 245-180(1)(b) also let the taxpayer choose the amount applied to each, so '
  + 'long as the class is reduced as far as it can be, and the class totals are the same either way; the tool returns only the in-order allocation, so for a different split '
  + 'allocate each class total yourself. The caller '
  + 'states which losses, expenditure and assets qualify and the most each may be reduced (for a cost base, s 245-190(3)). Refuses a '
  + 'partnership (Subdivision 245-F), attributable income (s 245-100), and a forgoneByCreditor above nil without '
  + 'section24590Agreement or above the provisional net forgiven amount (s 245-90(2)(a) and (3)(a)). Amounts in AUD.';

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'debtForgiveness' | 'DEBT_FORGIVENESS_YEARS'>} calculate */
export function debtForgivenessTool(kit, calculate) {
  const { tool, text, choice, record, whole, CALCULATORS } = kit;
  const years = calculate.DEBT_FORGIVENESS_YEARS;
  const fact = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('boolean'), description: what });
  const label = { type: /** @type {const} */ ('string'), minLength: 1, maxLength: 80, description: 'Description.' };
  const aud = (/** @type {string} */ what) => text('trillionCost', `${what} in AUD.`);
  const list = (/** @type {Schema} */ item, /** @type {string} */ what) => ({ type: /** @type {const} */ ('array'), maxItems: 200, items: item,
    description: `Up to 200 ${what}, reduced in the order given.` });
  const debt = record({
    label,
    commercialDebt: fact('The debt is a commercial debt (s 245-10(a) to (c)): interest on it has been or can be deducted, could '
      + 'have been had it been payable, or could have been but for a provision that prevents the deduction, other than '
      + 's 8-1(2)(a) to (c).'),
    excluded: fact('Section 245-40 excludes the forgiveness: a waiver that is a fringe benefit, a debt whose amount is assessable to '
      + 'the debtor, a forgiveness under a bankruptcy Act, by will or for natural love and affection, or a tax-related liability or '
      + 'Division 290 civil penalty.'),
    value: aud('Value of the debt when forgiven (ss 245-55 to 245-61)'),
    amountOffset: aud('Amount offset against the debt (s 245-65), 0 when none'),
    debtors: whole(1, 100, 'Number of entities liable for the debt, other than as partners in a partnership (s 245-77), 1 when only this debtor.'),
    assessableIncome: aud('Amount another provision includes in assessable income because of the forgiveness (s 245-85(1)(a))'),
    deductionsReduced: aud('Amount by which another provision, other than Division 727, reduces a deduction because of the forgiveness (s 245-85(1)(b))'),
    costBasesReduced: aud('Amount by which Part 3-1 or 3-3 reduces a cost base because of the forgiveness (s 245-85(1)(c))'),
    forgoneByCreditor: aud('Capital loss or deduction a creditor under common ownership agreed to forgo (s 245-90), at most the '
      + 'provisional net forgiven amount, the net forgiven amount before this reduction (more is refused, s 245-90(2)(a) and (3)(a)),'),
    section24590Agreement: fact('Required true with forgoneByCreditor: the companies were under common ownership from when the debt was '
      + 'incurred until it was forgiven and the agreement meets s 245-90(2) or (3) and (4).'),
  }, ['label', 'commercialDebt', 'excluded', 'value']);
  const item = record({ label, amount: aud('Amount') }, ['label', 'amount']);
  return tool({
    name: 'calculate_debt_forgiveness',
    title: 'Commercial debt forgiveness calculator',
    description: describe(years),
    inputSchema: record({
      year: choice([...years], `Forgiveness income year, ${years[0]} to ${years.at(-1)}.`),
      debts: { type: 'array', maxItems: 200, items: debt, description: 'From 1 to 200 debts forgiven in the year.' },
      taxLosses: list(item, 'tax losses deductible in the year or later (s 245-115)'),
      netCapitalLosses: list(item, 'net capital losses of earlier years (s 245-130)'),
      expenditures: list(record({ label, item: whole(1, 8, 'Row of the table in s 245-145 (1 Division 40, 2 borrowing expenses, '
        + '3 scientific research, 4 Division 355 R&D, 5 advance revenue expenditure, 6 industrial property, 7 Australian films, '
        + '8 capital works).'), amount: aud('Amount') }, ['label', 'item', 'amount']), 'expenditures incurred before the year (s 245-145)'),
      costBases: list(record({ label, amount: aud('Amount the cost base and reduced cost base may be reduced by (s 245-190(3))'),
        associate: fact('An investment in an associate, reduced after the other assets (s 245-185).') }, ['label', 'amount']),
      'CGT assets (s 245-175)'),
      partnership: fact('Optional: the debtor is a partnership (refused, Subdivision 245-F).'),
      attributableIncome: fact('Optional: working out attributable income of a non-resident trust estate or a CFC (refused, s 245-100).'),
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['year', 'debts']),
    run(input) {
      const r = calculate.debtForgiveness({
        debts: input.debts.map((/** @type {Record<string, any>} */ x) => ({ label: x.label, commercial_debt: x.commercialDebt, excluded: x.excluded,
          value: x.value, ...given(x, 'amountOffset', 'amount_offset'), ...given(x, 'debtors', 'debtors'),
          ...given(x, 'assessableIncome', 'assessable_income'), ...given(x, 'deductionsReduced', 'deductions_reduced'),
          ...given(x, 'costBasesReduced', 'cost_bases_reduced'), ...given(x, 'forgoneByCreditor', 'forgone_by_creditor'),
          ...given(x, 'section24590Agreement', 'section_245_90_agreement') })),
        tax_losses: items(input.taxLosses), net_capital_losses: items(input.netCapitalLosses), expenditures: items(input.expenditures, 'item'),
        cost_bases: items(input.costBases, 'associate'), partnership: input.partnership ?? false,
        attributable_income: input.attributableIncome ?? false, year: input.year, scope_confirmed: input.scopeConfirmed ?? true });
      return { ...r, currency: 'AUD', source: `${CALCULATORS}debt-forgiveness/` };
    },
  });
}
