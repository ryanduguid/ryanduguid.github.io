// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Division 7, Fringe Benefits Tax Assessment Act 1986. The caller determines
// eligibility and supplies only expenses accepted under s 31G.
import { fieldError, number, ratioCents } from './money.mjs';
import { fbtGrossUp, standaloneRfba } from './fbt-benefits.mjs';

export const FBT_LAFHA_METHODS = ['maintains-home', 'fly-in-fly-out', 'other'];
export const FBT_LAFHA_YEARS = ['2026', '2027'];
export const FBT_LAFHA_YEAR = { ended: '2027', fbtRate: '47' };

// TD 2025/2 and TD 2026/2, tables 1 to 4. These weekly amounts guide
// substantiation. They are separate from the statutory food amounts in s 136.
const AUSTRALIA = new Map([['2026', [341, 171, 86]], ['2027', [353, 177, 89]]]);
const OVERSEAS = [173, 237, 319, 392, 528, 656];

/** Food and drink reference in AUD. Group 0 is Australia, 1 to 6 are overseas.
 * @param {string} ended @param {string} adults @param {string} children
 * @param {string} days @param {string} [costGroup] */
export function lafhaReasonableFood(ended, adults, children, days, costGroup = '0') {
  const rates = AUSTRALIA.get(ended);
  if (!rates) throw new Error('Choose the FBT year ending in 2026 or 2027.');
  const additional = number(adults, { min: 1, max: 1000, integer: true }) - 1;
  const kids = number(children, { max: 1000, integer: true });
  const period = number(days, { min: 1, max: 365, integer: true });
  const group = number(costGroup, { max: 6, integer: true });
  const weekly = group === 0
    ? (rates[0] + rates[1] * additional + rates[2] * kids) * 100
    : OVERSEAS[group - 1] * (4 + 2 * additional + kids) * 25;
  return Number(ratioCents(BigInt(weekly * period), 7n)) / 100;
}

/**
 * @typedef {{method: string, allowance: string, accommodationComponent?: string,
 *   accommodationExpenses?: string, foodComponent?: string, foodExpenses?: string,
 *   normalFoodAmount?: string, adultDays?: string, childDays?: string}} LafhaInput
 */

/** @param {unknown} v */
const cents = (v) => BigInt(Math.round(number(v, { money: true }) * 100));
/** @param {unknown} v */
const days = (v) => BigInt(number(v, { max: 1000000, integer: true }));
/** @param {bigint} v */
const dollars = (v) => Number(v) / 100;
/** @param {bigint} x @param {bigint} y */
const cap = (x, y) => x < y ? x : y;
/** @param {bigint} x @param {bigint} y */
const excess = (x, y) => x > y ? x - y : 0n;

/** @param {LafhaInput} input @param {bigint} allowance */
function reductions(input, allowance) {
  if (input.method === 'other') {
    return { provision: 's 31B', accommodation: 0n, statutory: 0n, applicable: 0n, food: 0n };
  }
  const rent = cents(input.accommodationComponent);
  const meals = cents(input.foodComponent);
  if (rent + meals > allowance) {
    throw fieldError('The accommodation and food components together cannot exceed the allowance.', 'allowance');
  }
  // $42 and $21 per week are exactly $6 and $3 per eligible person-day.
  const statutory = days(input.adultDays) * 600n + days(input.childDays) * 300n;
  const applicable = excess(statutory, cents(input.normalFoodAmount ?? '0'));
  const food = cap(excess(meals, applicable), cents(input.foodExpenses));
  if (food > 0n && statutory === 0n) {
    throw new Error('Enter eligible adult or child days to claim a food reduction.');
  }
  return {
    provision: input.method === 'maintains-home' ? 's 31' : 's 31A',
    accommodation: cap(rent, cents(input.accommodationExpenses)),
    statutory, applicable, food,
  };
}

/** One allowance for one qualifying period. Supply a separate period if the rule changes.
 * @param {LafhaInput} input @param {{ended: string, fbtRate: string}} [year] */
export function fbtLafha(input, year = FBT_LAFHA_YEAR) {
  if (!FBT_LAFHA_METHODS.includes(input.method)) throw new Error('Choose a LAFHA valuation rule.');
  if (!FBT_LAFHA_YEARS.includes(year.ended) || year.fbtRate !== '47') {
    throw new Error('Use the 47% rate for the FBT year ending in 2026 or 2027.');
  }
  const allowance = cents(input.allowance);
  const r = reductions(input, allowance);
  const total = r.accommodation + r.food;
  const taxable = allowance - total;
  return {
    provision: r.provision,
    exemptAccommodation: dollars(r.accommodation),
    statutoryFoodTotal: dollars(r.statutory),
    applicableStatutoryFoodTotal: dollars(r.applicable),
    exemptFood: dollars(r.food),
    totalReductions: dollars(total),
    taxableValue: dollars(taxable),
    ...fbtGrossUp(taxable, '2', year.fbtRate),
    ...standaloneRfba(taxable, 4700n),
  };
}
