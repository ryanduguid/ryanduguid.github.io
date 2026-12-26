// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { TOOL_KIT } from './webmcp-kit.mjs';

const { text, choice, whole, record, tool, centsText } = TOOL_KIT;

/**
 * WebMCP descriptor for the depreciation rates page's decline in value calculator.
 * @param {Pick<typeof import('./depreciation-rates.mjs'), 'parseCents' | 'parseLife' | 'parseUse' | 'rates' | 'schedule'>} depreciation
 */
export function depreciationTools({ parseCents, parseLife, parseUse, rates, schedule }) {
  return {
    declineInValue: tool({
      name: 'calculate_decline_in_value',
      title: 'Depreciating asset decline in value calculator',
      description: 'Decline in value in AUD of one depreciating asset for each income year from the year it was first used '
        + 'or installed ready for use to the year asked for, by prime cost (section 40-75 ITAA 1997) or diminishing '
        + 'value (section 40-72, 200%), and the deduction for its taxable use, each rounded half up to the cent. '
        + 'Income years end on 30 June. It assumes the asset is held all of each later year with no second element '
        + 'of cost, and does not cover assets first held before 10 May 2006, pools or immediate write-offs.',
      inputSchema: record({
        cost: text('cost', 'Cost in AUD with at most 2 decimal places, for example "1500".'),
        effectiveLife: text('life', 'Effective life in years: whole years, a decimal or a fraction as the determination prints it, for example "10", "7.5" or "6 2/3".'),
        startDate: text('date', 'Day the asset was first used or installed ready for use, as YYYY-MM-DD, on or after 2006-05-10.'),
        incomeYearEnding: whole(2007, 2300, 'Last income year to work out, by the year in which it ends on 30 June, for example 2027 for 2026-27.'),
        method: choice(['prime-cost', 'diminishing-value'], 'prime-cost or diminishing-value.'),
        taxableUse: text('percent', 'Taxable use in per cent from 0 to 100 with at most 2 decimal places; "100" when omitted.'),
      }, ['cost', 'effectiveLife', 'startDate', 'incomeYearEnding', 'method']),
      run({ cost, effectiveLife, startDate, incomeYearEnding, method, taxableUse = '100' }) {
        const life = parseLife(effectiveLife);
        const lines = schedule({
          cost: parseCents(cost), life, start: startDate, yearEnd: incomeYearEnding, method, use: parseUse(taxableUse),
        });
        return {
          method, rate: method === 'prime-cost' ? rates(life).primeCost : rates(life).diminishingValue,
          years: lines.map((line) => ({
            incomeYear: `${line.yearEnd - 1}-${String(line.yearEnd % 100).padStart(2, '0')}`, daysHeld: line.days,
            openingValue: centsText(line.opening), declineInValue: centsText(line.decline), deduction: centsText(line.deduction),
            closingValue: centsText(line.closing),
          })),
          currency: 'AUD', source: 'https://duguid.com.au/tools/depreciation-rates/#deduction',
        };
      },
    }),
  };
}
