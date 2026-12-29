// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for consolidation eliminations under AASB 10 paras B86 to B96 and AASB 3 paras 19 and 32.
// Imported by assets/webmcp-business-f.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** The tool's input schema. @param {ToolKit} kit @param {readonly string[]} years */
function inputSchema(kit, years) {
  const { text, choice, record } = kit;
  const name = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('string'), minLength: 1, maxLength: 200, description: what });
  const fact = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('boolean'), description: `${what}; true refuses.` });
  const line = record({ account: name('Account name, unique in the entity.'),
    class: choice(['asset', 'liability', 'equity', 'income', 'expense'], 'Class of the account.'),
    amount: text('signedTrillionCost', 'Balance in AUD on the class\'s natural side.') }, ['account', 'class', 'amount']);
  const lines = { type: /** @type {const} */ ('array'), maxItems: 500, items: line, description: 'From 1 to 500 trial balance lines that balance.' };
  const at = (/** @type {string} */ what) => record({ entity: name('Parent or subsidiary name.'), account: name(what) }, ['entity', 'account']);
  const pairs = (/** @type {string} */ first, /** @type {string} */ second, /** @type {string} */ what) => ({ type: /** @type {const} */ ('array'), maxItems: 500,
    items: record({ [first]: at(`The ${first} account.`), [second]: at(`The ${second} account.`), amount: text('trillionCost', 'Amount in AUD above nil.') },
      [first, second, 'amount']), description: what });
  const subsidiary = record({ name: name('Subsidiary name.'), lines,
    ownership: text('share', 'Parent\'s share, a fraction above 0 and at most 1, at most 6 places.'),
    investmentAccount: name('Parent\'s asset line holding the investment, eliminated in full.'),
    consideration: text('trillionCost', 'Consideration paid in AUD.'),
    nciAtAcquisition: text('trillionCost', 'Non-controlling interest at acquisition in AUD; "0" when wholly owned.'),
    equityAtAcquisition: { type: 'array', maxItems: 500, description: 'The subsidiary\'s equity lines at acquisition.',
      items: record({ account: name('Equity account.'), amount: text('signedTrillionCost', 'Amount in AUD.') }, ['account', 'amount']) } },
  ['name', 'lines', 'ownership', 'investmentAccount', 'consideration', 'nciAtAcquisition', 'equityAtAcquisition']);
  return record({
    year: choice([...years], `Financial year, ${years[0]} to ${years.at(-1)}.`),
    parent: record({ name: name('Parent name.'), lines }, ['name', 'lines']),
    subsidiaries: { type: 'array', maxItems: 20, items: subsidiary, description: 'From 1 to 20 directly held subsidiaries.' },
    intraGroupBalances: pairs('receivable', 'payable', 'Intra-group receivables and payables to eliminate; [] when none.'),
    intraGroupTransactions: pairs('income', 'expense', 'Intra-group income and expenses to eliminate; [] when none.'),
    unrealisedProfits: { type: 'array', maxItems: 500, description: 'Unrealised profit in a buyer\'s closing inventory; [] when none.',
      items: record({ seller: name('Selling entity.'), buyer: name('Buying entity.'), inventoryAccount: name('Buyer\'s inventory line.'),
        costOfSalesAccount: name('Seller\'s cost of sales line.'), profit: text('trillionCost', 'Unrealised profit in AUD above nil.'),
        incomeTaxAccount: name('Seller\'s tax expense or tax income line; give the line at 0.00 where the seller recorded no tax.'), deferredTaxAccount: name('Deferred tax asset line to post.') },
      ['seller', 'buyer', 'inventoryAccount', 'costOfSalesAccount', 'profit', 'incomeTaxAccount', 'deferredTaxAccount']) },
    taxRate: text('share', 'Tax rate on eliminated unrealised profit, a fraction from 0 up to but not including 1: '
      + 'the buyer\'s expected rate (AASB 112 para 47); 0 within a tax consolidated group (para 11).'),
    acquiredInPeriod: fact('A subsidiary was acquired during the year'),
    fairValueAdjustments: fact('Acquisition-date fair values differ from carrying amounts'),
    previouslyHeldInterest: fact('Control was achieved in stages'),
    ownershipChanged: fact('The parent\'s share changed without loss of control'),
    intraGroupDividends: fact('Dividends were paid within the group'),
    scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
  }, ['year', 'parent', 'subsidiaries', 'intraGroupBalances', 'intraGroupTransactions', 'unrealisedProfits', 'taxRate', 'acquiredInPeriod',
    'fairValueAdjustments', 'previouslyHeldInterest', 'ownershipChanged', 'intraGroupDividends']);
}

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'consolidationEliminations' | 'CONSOLIDATION_YEARS'>} calculate */
export function consolidationEliminationsTool(kit, calculate) {
  const { tool, CALCULATORS } = kit;
  return tool({
    name: 'calculate_consolidation_eliminations',
    title: 'Consolidation eliminations calculator',
    description: 'Consolidated accounts for a parent and up to 20 directly held subsidiaries from their stated trial balances under '
      + 'AASB 10 paras B86 to B96 and AASB 3 paras 19 and 32, for 2020-21 to 2026-27: the elimination journals (investment against '
      + 'equity at acquisition with goodwill and the non-controlling interest; the non-controlling interest in equity since; '
      + 'intra-group balances, income and expenses; unrealised profit in closing inventory with deferred tax at a stated rate), '
      + 'the consolidated lines, goodwill, profit attributed to the owners and the non-controlling interests, and total assets '
      + 'and liabilities. Accounting consolidation, not tax consolidation. Refuses acquisitions during the year, fair value '
      + 'adjustments, step acquisitions, ownership changes, intra-group dividends and bargain purchases. Amounts in AUD.',
    inputSchema: inputSchema(kit, calculate.CONSOLIDATION_YEARS),
    run(input) {
      // The schema check has already made every list a list and every item an object.
      const r = calculate.consolidationEliminations({ parent: input.parent,
        subsidiaries: input.subsidiaries.map((/** @type {Record<string, any>} */ s) => ({ name: s.name, lines: s.lines,
          ownership: s.ownership, investment_account: s.investmentAccount, consideration: s.consideration, nci_at_acquisition: s.nciAtAcquisition,
          equity_at_acquisition: s.equityAtAcquisition })),
        intra_group_balances: input.intraGroupBalances, intra_group_transactions: input.intraGroupTransactions,
        unrealised_profits: input.unrealisedProfits.map((/** @type {Record<string, any>} */ u) => ({
          seller: u.seller, buyer: u.buyer, inventory_account: u.inventoryAccount, cost_of_sales_account: u.costOfSalesAccount, profit: u.profit,
          income_tax_account: u.incomeTaxAccount, deferred_tax_account: u.deferredTaxAccount })),
        tax_rate: input.taxRate, acquired_in_period: input.acquiredInPeriod, fair_value_adjustments: input.fairValueAdjustments,
        previously_held_interest: input.previouslyHeldInterest, ownership_changed: input.ownershipChanged,
        intra_group_dividends: input.intraGroupDividends, year: input.year, scope_confirmed: input.scopeConfirmed ?? true });
      return { ...r, currency: 'AUD', source: `${CALCULATORS}consolidation-eliminations/` };
    },
  });
}
