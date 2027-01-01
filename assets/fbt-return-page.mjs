// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The FBT return page's forms: how their fields become the engines' inputs, and how the results read.
// The engines are assets/fbt-return.mjs and assets/fbt-instalment.mjs.

import { fbtReturn, ITEM_23 } from './fbt-return.mjs';
import { fbtInstalment } from './fbt-instalment.mjs';
import { fieldError, requireFields } from './money.mjs';

/** The benefit rows the form offers. */
export const FBT_RETURN_ROWS = 6;
const KIND_TEXT = { taxable: 'a taxable employer', rebatable: 'a rebatable employer', public_benevolent_institution: 'a public benevolent institution',
  health_promotion_charity: 'a health promotion charity', public_hospital: 'a public hospital', not_for_profit_hospital: 'a not-for-profit hospital',
  public_ambulance_service: 'a public ambulance service' };
const ITEM_TEXT = [['14A', 'Item 14A, type 1 aggregate grossed up, to the dollar'], ['14B', 'Item 14B, type 2 aggregate grossed up, to the dollar'],
  ['14C', 'Item 14C, aggregate non-exempt amount, to the dollar'], ['15', 'Item 15, fringe benefits taxable amount'], ['16', 'Item 16, tax on the taxable amount at 47%'],
  ['17', 'Item 17, aggregate non-rebatable amount'], ['18', 'Item 18, rebate'], ['19', 'Item 19, amount of tax payable'], ['20', 'Item 20, instalments reported'],
  ['21', 'Item 21, payment due'], ['22', 'Item 22, credit due to you']];

/** @param {(name: string) => string} value */
export function fbtFormInput(value) {
  /** @type {Record<string, unknown>} */
  const input = { year_ended: Number(value('year')) };
  const kind = value('kind');
  if (kind !== 'taxable') input.employer_kind = kind;
  if (kind === 'rebatable') {
    requireFields(value, [['rebatable-days', 'the rebatable days in the year'], ['employer-days', 'the employer days in the year']]);
    input.rebatable_days = Number(value('rebatable-days'));
    input.employer_days = Number(value('employer-days'));
  }
  if (value('instalments').trim()) input.instalments_reported = value('instalments').trim();
  const benefits = [];
  for (let n = 1; n <= FBT_RETURN_ROWS; n += 1) {
    const field = (/** @type {string} */ name) => value(`b${n}-${name}`).trim();
    if (!field('employee')) {
      // Benefit 1 is not optional: a blank employee there would drop its amounts from the return.
      if (n === 1) requireFields(value, [['b1-employee', 'the employee for benefit 1']]);
      continue;
    }
    requireFields(value, [[`b${n}-gross`, `the gross taxable value of benefit ${n}`], [`b${n}-taxable`, `the taxable value of benefit ${n}`]]);
    /** @type {Record<string, unknown>} */
    const b = { employee: field('employee'), label: field('label'), gst_type: field('type'), excluded: field('excluded') === 'yes',
      gross_taxable_value: field('gross'), taxable_value: field('taxable') };
    if (field('contribution') !== '') b.employee_contribution = field('contribution');
    const extra = field('extra');
    if (extra === 'packaged') b.entertainment = 'salary_packaged';
    if (extra === 'not-packaged') b.entertainment = 'not_salary_packaged';
    if (extra === 'ev') Object.assign(b, { electric_car_exempt: true, reportable_taxable_value: field('reportable') });
    benefits.push(b);
  }
  input.benefits = benefits;
  return input;
}

/** How the page writes the return's input. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function fbtInputsText(x, aud) {
  const kind = x.employer_kind ?? 'taxable';
  const head = `FBT year ended 31 March ${x.year_ended}, ${KIND_TEXT[/** @type {'taxable'} */ (kind)]}` // eslint-disable-line security/detect-object-injection -- keys come from this module's own constant table or a checked choice
    + `${kind === 'rebatable' ? `, rebatable on ${x.rebatable_days} of ${x.employer_days} days` : ''}`
    + `${x.instalments_reported === undefined ? '' : `, instalments reported ${aud(Number(x.instalments_reported))}`}`;
  const benefits = x.benefits.map((/** @type {Record<string, any>} */ b) => `${b.employee} ${b.label} type ${b.gst_type.slice(-1)}`
    + ` ${aud(Number(b.taxable_value))}${b.excluded ? ' excluded' : ''}${b.entertainment === 'salary_packaged' ? ' salary packaged entertainment' : ''}`
    + `${b.electric_car_exempt ? ` exempt electric car, ${aud(Number(b.reportable_taxable_value))} reportable` : ''}`);
  return `${head}; ${benefits.join('; ')}`;
}

/** A refusal of one benefit in the page's words, with the field to mark; any other refusal as it stands.
 * @param {unknown} error @param {(name: string) => string} value @returns {never} */
function benefitRefusal(error, value) {
  const [, at, why] = /^benefits\[(\d)\][:.] ?(.*)$/.exec(/** @type {Error} */ (error).message) ?? [];
  if (!at) throw error;
  // The return holds only the benefits with an employee.
  const n = Array.from({ length: FBT_RETURN_ROWS }, (_, i) => i + 1).filter((row) => value(`b${row}-employee`).trim())[Number(at)];
  const label = value(`b${n}-label`);
  const law = why.slice(why.indexOf(': ') + 2);
  /** @type {[string, string, string][]} how the engine's words start, the page's words and the field */
  const words = [
    ['excluded must be true', `Set ‘Excluded from reporting’ to Yes for benefit ${n}: category ${label} is always excluded.`, 'excluded'],
    ['only a car fringe benefit', `Benefit ${n} cannot be an exempt electric car in category ${label}: only a car fringe benefit (23A or 23B) can be.`, 'extra'],
    ['an exempt electric car is not composed', `This calculator does not work benefit ${n} as an exempt electric car for a section 57A employer: section 135Q(1)(c) counts the car as if it were a fringe benefit, and no ATO example shows how it meets the cap.`, 'extra'],
    ['an exempt electric car’s taxable value is nil', `Enter 0 as the taxable value of benefit ${n}: an exempt electric car’s taxable value is nil (FBTAA s 8A), and its notional taxable value goes in its own field.`, 'taxable'],
    ['reportable_taxable_value', `Enter the notional taxable value of the electric car in benefit ${n}.`, 'reportable'],
    ['the employee contribution and taxable value', `The employee contribution and taxable value of benefit ${n} together exceed its gross taxable value.`, 'gross'],
    ['entertainment is an input only', `Choose ‘Nothing more’ for benefit ${n}: the meal entertainment choices are only for a rebatable employer or one under section 57A.`, 'extra'],
    ['entertainment cannot be salary_packaged', `Benefit ${n} cannot be salary packaged entertainment: category ${label} holds only benefits outside a salary packaging arrangement or car parking.`, 'extra'],
    ['entertainment salary_packaged needs', `Set ‘Excluded from reporting’ to No for benefit ${n}: ${law}`, 'excluded'],
    ['entertainment not_salary_packaged needs', `Set ‘Excluded from reporting’ to Yes for benefit ${n}: ${law}`, 'excluded'],
  ];
  const [, message, field] = words.find(([start]) => why.startsWith(start)) ?? [];
  throw message ? Object.assign(new Error(message), { field: `b${n}-${field}` }) : error;
}

/** The return page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function fbtReturnResult(value, aud) {
  const input = fbtFormInput(value);
  // Chapters 8 and 13 of the ATO's guide for employers: loans (23C), debt waivers (23D) and board (23J) are always type 2.
  for (let n = 1; n <= FBT_RETURN_ROWS; n += 1) {
    if (value(`b${n}-employee`).trim() && ['23C', '23D', '23J'].includes(value(`b${n}-label`)) && value(`b${n}-type`) === 'type_1') {
      throw fieldError(`Set the GST type of benefit ${n} to Type 2: loan, debt waiver and board benefits are always Type 2.`, `b${n}-type`);
    }
  }
  let r;
  try {
    r = fbtReturn(input);
  } catch (error) {
    return benefitRefusal(error, value);
  }
  const a = (/** @type {string} */ text) => aud(Number(text));
  const rows = ITEM_TEXT.filter(([item]) => item in r.labels).map(([item, label]) => [label, a(r.labels[item])]); // eslint-disable-line security/detect-object-injection -- keys come from this module's own constant table
  const principal = rows.findIndex(([label]) => label.startsWith('Item 19'));
  for (const row of r.item23) {
    rows.push([`Item ${row.label}, ${ITEM_23.find(([l]) => l === row.label)?.[1].toLowerCase()}, taxable value`, a(row.taxable)]);
  }
  for (const e of r.employees.filter((x) => Number(x.reportable) > 0)) rows.push([`${e.employee}: reportable fringe benefits amount`, a(e.reportable)]);
  const caps = r.capping;
  if (caps) for (const e of caps.employees) rows.push([`${e.employee}: grossed-up amount over the ${a(caps.cap)} cap`, a(e.over)]);
  const note = r.warnings[0] ?? (r.capping ? 'Benefits each employee receives are capped as FBTAA s 5B(1E) or s 65J(2B) applies; excluded meal entertainment and car parking are disregarded'
    : 'Type 1 benefits are grossed up by the exact s 5B formulas, about 2.0802, and type 2 about 1.8868, so items 14A and 14B can be a few dollars above a figure worked at those rounded rates; a reportable amount appears only above $2,000 of an employee’s benefits that are not excluded');
  return { inputs: fbtInputsText(input, aud), rows, principal, note };
}

/** @param {(name: string) => string} value */
export function fbtInstalmentFormInput(value) {
  /** @type {Record<string, unknown>} */
  const input = { quarter: Number(value('quarter')), year_ended: Number(value('instalment-year')) };
  if (value('vary') === 'no') {
    input.ato_instalment = value('ato-instalment');
    return input;
  }
  Object.assign(input, { estimated_tax: value('estimate'), reason_code: Number(value('reason')) });
  if (input.quarter !== 1) {
    if (value('previous').trim() !== '') input.previous_instalments = value('previous').trim();
    if (value('credits').trim() !== '') input.previous_credits = value('credits').trim();
  }
  return input;
}

/** The instalment form's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function fbtInstalmentResult(value, aud) {
  const input = fbtInstalmentFormInput(value);
  requireFields(value, input.estimated_tax === undefined ? [['ato-instalment', 'the ATO instalment amount at F1']] : [['estimate', 'the estimated FBT for the year at F2']]);
  if (input.estimated_tax !== undefined && input.quarter !== 1) requireFields(value, [['previous', 'the instalments for the year that fell due before this one, or 0']]);
  let r;
  try {
    r = fbtInstalment(input);
  } catch (error) {
    if (!/** @type {Error} */ (error).message.startsWith('previous_credits exceed')) throw error;
    throw fieldError('Enter credits claimed at 6B of no more than the instalments for the year that fell due before this one: a section 112A credit is at most the instalments paid before it, less earlier credits (FBTAA ss 111(1) and 112(1)).', 'credits');
  }
  const a = (/** @type {unknown} */ text) => aud(Number(text));
  const inputs = `quarter ${r.quarter} of the FBT year ended 31 March ${r.year}, `
    + (r.varied ? `estimate ${a(input.estimated_tax)}, reason code ${input.reason_code}${input.previous_instalments === undefined ? ''
      : `, earlier instalments ${a(input.previous_instalments)} less credits ${a(input.previous_credits ?? '0')}`}` : `ATO instalment ${a(input.ato_instalment)}`);
  const rows = r.varied
    ? [['Label F2, estimated FBT for the year', a(r.labels.F2)], ['Label F3, varied instalment', a(r.labels.F3)], ['Label 6A, FBT instalment', a(r.labels['6A'])],
      ['Label 6B, credit from varying', a(r.labels['6B'])]]
    : [['Label F1, ATO instalment amount', a(r.labels.F1)], ['Label 6A, FBT instalment', a(r.labels['6A'])]];
  const note = r.varied ? `Estimate times ${r.quarter} quarter${r.quarter === 1 ? '' : 's'} of the year, less earlier instalments net of credits (FBTAA s 111(1))`
    : 'Not varied: 6A is the F1 amount (FBTAA s 104)';
  return { inputs, rows, principal: r.varied ? 2 : 1, note };
}
