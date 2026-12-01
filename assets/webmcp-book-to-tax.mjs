// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for the book-to-tax reconciliation: AASB 112 paras 5 and 17 and ITAA 1997 ss 4-15, 36-10 and 36-17.
// Imported by assets/webmcp-business-f.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'bookToTax' | 'BOOK_TO_TAX_YEARS'>} calculate */
export function bookToTaxTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const years = calculate.BOOK_TO_TAX_YEARS;
  const fact = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('boolean'), description: `${what} True refuses.` });
  return tool({
    name: 'calculate_book_to_tax',
    title: 'Book-to-tax calculator',
    description: `A company's accounting profit for one income year, ${years[0]} to ${years.at(-1)}, reconciled to taxable income: `
      + 'the stated profit-or-loss permanent and temporary differences entered on this worksheet (AASB 112 paras 5 and 17, not '
      + 'balance-sheet temporary differences outside profit or loss such as other comprehensive income revaluations or business '
      + 'combinations) give net income before tax losses (ITAA 1997 s 4-15); eligible earlier tax losses (Subdivision 165-A and '
      + 'other loss recoupment rules) come off net exempt income first and then as much of the excess of assessable income over '
      + 'deductions as the company chooses (s 36-17(2) to (4)); an excess of deductions above net exempt income is the year\'s tax '
      + 'loss (s 36-10). Also returns the losses carried forward, the change in net taxable temporary differences from those '
      + 'profit-or-loss items and the deferred tax worksheet inputs. Does not test Subdivision 165-A or other loss recoupment '
      + 'restrictions; enter only eligible earlier losses. Refuses a loss carry back, excess franking offsets, failing the '
      + 'continuity tests in this income year (Subdivision 165-B), a consolidated group member and net exempt income that includes '
      + 'exempt shipping income (ss 36-10(5) and 36-17(4A)). Amounts in AUD as decimal text; an amount may read \'-0.00\'.',
    inputSchema: record({
      year: choice([...years], `Income year, ${years[0]} to ${years.at(-1)}.`),
      accountingProfit: text('signedTrillionCost', 'Accounting profit before tax expense in AUD; a loss is negative.'),
      adjustments: { type: 'array', maxItems: 500, description: 'Up to 500 profit-or-loss reconciling items; [] when none.',
        items: record({ label: { type: 'string', minLength: 1, maxLength: 200, description: 'What the item is.' },
          difference: choice(['permanent', 'temporary'], 'A permanent difference never reverses; a temporary one does.'),
          effect: choice(['add', 'subtract'], 'Whether it adds to or subtracts from accounting profit.'),
          amount: text('signedNilTrillionCost', 'The amount in AUD, from 0.') }, ['label', 'difference', 'effect', 'amount']) },
      netExemptIncome: text('signedNilTrillionCost', 'Net exempt income (s 36-20) in AUD.'),
      openingTaxLosses: text('signedNilTrillionCost', 'Eligible earlier tax losses not yet used and available for deduction under Subdivision 165-A and other loss recoupment rules, in AUD.'),
      taxLossesDeducted: text('signedNilTrillionCost', 'Tax losses the company chooses to deduct from the excess of assessable income over deductions (s 36-17(2) and (3)(b)), in AUD.'),
      lossCarryBack: fact('The company carries a loss back under Division 160.'),
      excessFrankingOffsets: fact('The company has excess franking offsets (s 36-17(5)).'),
      subdivision165B: fact('The company fails continuity of ownership and the business continuity test in this income year (Subdivision 165-B).'),
      taxConsolidatedGroup: fact('The company is a member of a consolidated group (Part 3-90).'),
      exemptShippingIncome: fact('Net exempt income includes exempt shipping income (ITAA 1997 s 36-10(5) and s 36-17(4A)).'),
      scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
    }, ['year', 'accountingProfit', 'adjustments', 'netExemptIncome', 'openingTaxLosses', 'taxLossesDeducted', 'lossCarryBack',
      'excessFrankingOffsets', 'subdivision165B', 'taxConsolidatedGroup', 'exemptShippingIncome']),
    run(input) {
      const r = calculate.bookToTax({ accounting_profit: input.accountingProfit, adjustments: input.adjustments,
        net_exempt_income: input.netExemptIncome, opening_tax_losses: input.openingTaxLosses, tax_losses_deducted: input.taxLossesDeducted,
        loss_carry_back: input.lossCarryBack, excess_franking_offsets: input.excessFrankingOffsets, subdivision_165_b: input.subdivision165B,
        tax_consolidated_group: input.taxConsolidatedGroup, exempt_shipping_income: input.exemptShippingIncome,
        year: input.year, scope_confirmed: input.scopeConfirmed ?? true });
      return { ...r, currency: 'AUD', source: `${CALCULATORS}book-to-tax/` };
    },
  });
}
