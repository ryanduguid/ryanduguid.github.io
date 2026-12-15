// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The HTML example and the interactive result use the same field order.
/** @param {HTMLFormElement} form @param {Record<string, Function>} calculate
 * @param {{aud: Function, value: Function, money: Function}} format */
export function lafha(form, calculate, { aud, value, money }) {
  const method = value('method');
  const ended = value('ended');
  const rate = form.dataset.fbtRate;
  const full = method === 'other';
  const period = { method, allowance: value('allowance') };
  const r = calculate.fbtLafha(full ? period : {
    ...period, accommodationComponent: value('accommodation-component'),
    accommodationExpenses: value('accommodation-expenses'), foodComponent: value('food-component'),
    foodExpenses: value('food-expenses'), normalFoodAmount: value('normal-food-amount'),
    adultDays: value('adult-days'), childDays: value('child-days'),
  }, { ended, fbtRate: rate });
  const inputs = 'Year ending 31 March ' + ended + ', allowance ' + money('allowance') + ', ' + r.provision
    + (full ? '' : ', accommodation ' + money('accommodation-component') + ', accepted rent ' + money('accommodation-expenses')
      + ', food ' + money('food-component') + ', accepted food ' + money('food-expenses')
      + ', normal food already deducted ' + money('normal-food-amount') + ', adult days ' + value('adult-days')
      + ', child days ' + value('child-days'));
  const rows = [
    ['Allowance paid', money('allowance')],
    ...(full ? [] : [
      ['Exempt accommodation', aud(r.exemptAccommodation)],
      ['Statutory food total', aud(r.statutoryFoodTotal)],
      ['Statutory food amount still to deduct', aud(r.applicableStatutoryFoodTotal)],
      ['Exempt food', aud(r.exemptFood)],
    ]),
    ['Total reductions', aud(r.totalReductions)],
    ['Taxable value', aud(r.taxableValue)],
    ['Grossed-up taxable value (Type 2)', aud(r.grossedUp)],
    ['FBT at ' + rate + '%', aud(r.fbt)],
    ['Standalone reportable amount', aud(r.rfba)],
  ];
  const note = (full ? 'Section 31B taxes the full allowance. ' : 'Check the declaration, period and expense records. ')
    + 'Combine all reportable benefits for this employee before applying the $2,000 threshold';
  return { inputs, rows, principal: rows.length - 2, note };
}
