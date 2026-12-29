// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { superProjection, superProjectionSchedule } from './super-projection.mjs';

/** The refusal with the form's field to mark. @param {unknown} error @param {(name: string) => string} value */
function projectionRefusal(error, value) {
  const refused = /** @type {Error & { field?: string }} */ (error);
  if (refused.message.startsWith('Your concessional contributions')) refused.field = Number(value('sacrifice')) > 0 ? 'sacrifice' : 'employer';
  if (refused.message.startsWith('Your after-tax contributions')) refused.field = 'after-tax';
  return refused;
}

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const input = { age: value('age'), retire: value('retire'), balance: value('balance'), salary: value('salary'),
    employer: value('employer'), sacrifice: value('sacrifice'), afterTax: value('after-tax'), returnRate: value('return'),
    percentFee: value('percent-fee'), adminFee: value('admin-fee'), insurance: value('insurance'), growth: value('growth'),
    discount: value('discount') };
  let r;
  try {
    r = superProjection(input);
  } catch (error) {
    throw projectionRefusal(error, value);
  }
  const rate = (/** @type {string} */ name) => `${Number(value(name))}%`;
  const rows = [[`Years projected, from age ${value('age')} to ${r.retire}`, String(r.years)],
    ['Employer contributions in 2026-27', aud(r.employer)],
    ['Concessional contributions in 2026-27, within the $32,500 cap', aud(r.concessional)],
    ['Contributions paid in, less the 15% contributions tax', aud(r.contributed)],
    ['Investment earnings, after investment fees and tax', aud(r.earnings)],
    ['Administration fees and insurance premiums, less the fund’s tax deduction', aud(r.fees)],
    [`Balance at ${r.retire} in future dollars`, aud(r.balance)],
    [`Balance at ${r.retire} at its present value, discounted at ${rate('discount')} a year to today’s dollars`, aud(r.present)]];
  return { inputs: `Age ${value('age')}, retiring at ${r.retire}, super balance ${aud(Number(value('balance')))}, salary `
    + `${aud(Number(value('salary')))}, employer contributions ${rate('employer')} of salary, salary sacrifice `
    + `${aud(Number(value('sacrifice')))} and after-tax contributions ${aud(Number(value('after-tax')))} a year, return `
    + `${rate('return')} after investment fees and tax, administration fees ${aud(Number(value('admin-fee')))} and `
    + `${rate('percent-fee')} of the balance, insurance premiums ${aud(Number(value('insurance')))} a year, wages growing `
    + `${rate('growth')} a year`, rows, principal: rows.length - 1,
  note: 'A model on the assumptions shown, not a prediction. It is not intended to be relied on for a decision about a '
    + 'financial product: consider getting advice from an Australian financial services licensee before making any '
    + 'financial decision' };
}

export const engines = { superProjection, superProjectionSchedule };
