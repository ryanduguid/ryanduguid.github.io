// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { fieldError } from './money.mjs';
import { PACKAGING_YEARS, salaryPackaging } from './salary-packaging.mjs';

const EMPLOYER = /** @type {Record<string, string>} */ ({ charity: 'a public benevolent institution or health promotion charity',
  hospital: 'a public or not-for-profit hospital or public ambulance service' });

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const flag = (/** @type {string} */ name) => value(name) === 'yes';
  let r;
  try {
    r = salaryPackaging({ year: value('year'), residency: value('residency'), employer: value('employer'),
      salary: value('salary'), typeTwo: value('type-two'), typeOne: value('type-one'), meals: value('meals'),
      mealsTypeOne: flag('meals-type-one'), studyLoan: flag('study-loan'), hospitalCover: flag('cover') });
  } catch (error) {
    const { message } = /** @type {Error} */ (error);
    if (!message.startsWith('The benefits packaged')) throw error;
    // The largest of the 3 benefits is the one to change.
    throw fieldError(message, ['type-two', 'type-one', 'meals'].reduce((most, name) => (Number(value(name)) > Number(value(most)) ? name : most)));
  }
  const rows = [['Benefits packaged, at their taxable value', aud(r.packaged)]];
  if (r.grossedTypeOne) rows.push(['Type 1 benefits grossed up under s 5B(1F), to the dollar', aud(r.grossedTypeOne)]);
  rows.push(['Type 2 benefits grossed up under s 5B(1G), to the dollar', aud(r.grossedTypeTwo)],
    [`Cap for ${value('employer') === 'charity' ? 'a charity' : 'a hospital or ambulance service'}`, aud(r.cap)]);
  if (r.grossedMeals) rows.push(['Meal entertainment allowed above the cap, up to $5,000', aud(r.mealAllowance)]);
  rows.push(['Grossed-up amount liable to FBT', aud(r.excess)], ['FBT on it at 47%', aud(r.fbt)],
    ['Reportable fringe benefits amount', aud(r.reportable)],
    ['Tax, levies and study loan without packaging', aud(r.owedBefore)],
    ['Tax, levies and study loan with packaging', aud(r.owedAfter)], ['Tax saved', aud(r.saved)],
    ['Gain after the FBT, if your employer passes it on', aud(r.gain)]);
  const principal = rows.length - 1;
  if (r.room) rows.push(['Room left under the cap, as Type 2 benefits', aud(r.roomTypeTwo)]);
  const notes = [];
  if (r.reportable) {
    notes.push(`Your income statement shows ${aud(r.reportable)} of reportable fringe benefits: it is not taxed, but it counts `
      + 'for the Medicare levy surcharge, study loan repayments and other income tests');
  }
  if (!r.reportable && r.packaged) notes.push('Benefits of $2,000 or less are not reportable');
  const flagText = (/** @type {string} */ name, /** @type {string} */ yes, /** @type {string} */ no) => (flag(name) ? yes : no);
  return { inputs: `${r.year}, ${value('residency') === 'resident' ? 'Australian resident' : 'foreign resident'} employed by `
    + `${EMPLOYER[value('employer')]}, salary ${aud(Number(value('salary')))}, Type 2 benefits ${aud(Number(value('type-two')))}, `
    + `Type 1 benefits ${aud(Number(value('type-one')))}, salary packaged meal entertainment ${aud(Number(value('meals')))} `
    + `(${flagText('meals-type-one', 'Type 1', 'Type 2')}), ${flagText('study-loan', 'with', 'no')} study loan, `
    + `${flagText('cover', 'with', 'without')} private hospital cover`, rows, principal,
  note: notes.length ? notes.join('. ') : undefined };
}

export const engines = { salaryPackaging, packagingYears: PACKAGING_YEARS };
