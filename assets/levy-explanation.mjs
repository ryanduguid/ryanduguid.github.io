// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

export const money = (cents) =>
  (cents / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });

/** Cents as a two-decimal dollar string, rounded half up to the cent first (toFixed alone rounds the binary value, so a half cent can drop). */
export const centsText = (cents) => (Math.round(cents) / 100).toFixed(2);

export function explainLevyResult(result) {
  if (result.branch === 'pre-2024') {
    return `The pre-January-2024 casual method applied this month, before the
            separate casual loading component existed. There is no greater-of
            test and no 75 per cent factor.`;
  }
  if (result.branch !== 's 3B(1)') {
    // Branches arrive as 's 3B(2)' or 's 3B(3)(a)'/'(b)'; strip the 's ' so the
    // prose reads 'Section 3B(2)', matching the branch row rendered beside it.
    return `Section ${result.branch.slice(2)} applies. There is no greater-of test and no
            75 per cent factor on this branch.`;
  }
  return result.winner === 'B'
    ? `Formula B wins this month. Overtime, penalty rates and allowances reached
       the levy base only because 75 per cent of the aggregate (${money(result.formulaB)})
       exceeded base pay plus at-least-monthly bonuses (${money(result.formulaA)}).`
    : `Formula A wins this month. Overtime, penalty rates and allowances did not
       affect the levy at all, because 75 per cent of the aggregate
       (${money(result.formulaB)}) did not exceed base pay plus at-least-monthly
       bonuses (${money(result.formulaA)}).`;
}
