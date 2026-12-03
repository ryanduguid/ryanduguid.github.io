// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for SMSF member earnings and tax allocation under SISR reg 5.03(2), Schedule 7,
// reg 6.01(2) and ITAA 1997 s 307-80(3). Imported by assets/webmcp-business-f.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'SMSF_ALLOCATION_YEARS' | 'SMSF_ACCOUNT_KINDS' | 'SMSF_TRANSACTION_TYPES'>} calculate */
function inputSchema(kit, calculate) {
  const { text, choice, record } = kit;
  const tx = record({
    date: text('date', 'Transaction date as YYYY-MM-DD inside the chosen income year.'),
    type: choice([...calculate.SMSF_TRANSACTION_TYPES], 'Transaction kind.'),
    amount: text('trillionCost', 'Positive transaction amount in AUD, at most 2 decimal places.'),
  }, ['date', 'type', 'amount']);
  const account = record({
    label: { type: 'string', minLength: 1, maxLength: 200, description: 'Member or pension account label.' },
    kind: choice([...calculate.SMSF_ACCOUNT_KINDS], 'Account phase: accumulation, account_based_pension or transition_to_retirement.'),
    openingBalance: text('trillionCost', 'Opening balance on 1 July in AUD, at most 2 decimal places.'),
    age: { type: 'integer', minimum: 0, maximum: 150, description: 'Member age on 1 July (pension and TRIS accounts only).' },
    minimumException: { type: 'boolean', description: 'Optional: true only if the trustee has self-assessed or received ATO approval under the minimum pension payment exception.' },
    transactions: { type: 'array', maxItems: 1000, items: tx, description: 'Optional list of transactions during the year.' },
  }, ['label', 'kind', 'openingBalance']);
  return record({
    incomeYear: choice([...calculate.SMSF_ALLOCATION_YEARS], 'Income year (2024-25 to 2026-27).'),
    accounts: { type: 'array', maxItems: 30, items: account, description: 'From 1 to 30 SMSF member accounts.' },
    netEarnings: text('signedTrillionCost', 'Fund net earnings for the year in AUD (may be negative).'),
    incomeTax: text('signedTrillionCost', 'Fund total income tax for the year in AUD (contributions tax plus earnings tax).'),
    allocationMethod: choice(['daily_weighted_balance'], 'Allocation method; defaults to daily_weighted_balance.'),
    scopeConfirmed: { type: 'boolean', description: 'Optional scope confirmation; false refuses.' },
  }, ['incomeYear', 'accounts', 'netEarnings', 'incomeTax']);
}

/** @param {ToolKit} kit @param {Pick<BusinessCalculators, 'smsfMemberAllocation' | 'SMSF_ALLOCATION_YEARS' | 'SMSF_ACCOUNT_KINDS' | 'SMSF_TRANSACTION_TYPES'>} calculate */
export function smsfMemberAllocationTool(kit, calculate) {
  const { tool, CALCULATORS } = kit;
  return tool({
    name: 'calculate_smsf_member_allocation',
    title: 'SMSF member allocation calculator',
    description: 'Allocate an SMSF\'s net earnings and income tax across 1 to 30 member accounts by daily weighted balance '
      + '(SISR reg 5.03(2)) for 2024-25 to 2026-27. Checks Schedule 7 pension minimums, the 1/12th exception shortfall rule, '
      + 'reg 6.01(2) 10% TRIS maximums and s 307-80(3) retirement-phase ECPI eligibility; allocates 15% contributions tax '
      + 'on concessional contributions and shares remaining earnings tax across taxed accounts. Amounts in AUD.',
    inputSchema: inputSchema(kit, calculate),
    run(input) {
      const accounts = input.accounts.map((/** @type {Record<string, any>} */ a) => ({
        label: a.label,
        kind: a.kind,
        opening_balance: a.openingBalance,
        ...(a.age !== undefined ? { age: a.age } : {}),
        ...(a.minimumException !== undefined ? { minimum_exception: a.minimumException } : {}),
        ...(a.transactions !== undefined ? { transactions: a.transactions } : {}),
      }));
      const r = calculate.smsfMemberAllocation({
        accounts,
        net_earnings: input.netEarnings,
        income_tax: input.incomeTax,
        allocation_method: input.allocationMethod ?? 'daily_weighted_balance',
        year: input.incomeYear,
        scope_confirmed: input.scopeConfirmed ?? true,
      });
      return { ...r, currency: 'AUD', source: `${CALCULATORS}smsf-member-allocation/` };
    },
  });
}
