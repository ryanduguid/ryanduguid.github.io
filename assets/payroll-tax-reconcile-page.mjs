// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import {
  PAYROLL_RECONCILE_REDUCED, payrollTaxReconcile,
} from './payroll-tax-reconcile.mjs';

export const PLACE_NAMES = new Map([
  ['nsw', 'New South Wales'],
  ['vic', 'Victoria'],
  ['qld', 'Queensland'],
  ['wa', 'Western Australia'],
  ['sa', 'South Australia'],
  ['tas', 'Tasmania'],
  ['act', 'the Australian Capital Territory'],
  ['nt', 'the Northern Territory'],
]);

/** The command's amounts map for boundary cases. @param {Record<string, any>} call */
export function payrollReconcileAmounts(call) {
  return payrollTaxReconcile(call).amounts;
}

/** The command's input from the page's form. @param {(name: string) => string} value */
export function payrollReconcileFormInput(value) {
  const place = value('jurisdiction');
  /** @type {Record<string, any>} */
  const call = {
    jurisdiction: place,
    taxable_wages: value('taxable-wages').trim(),
    australian_wages: value('australian-wages').trim(),
    group_member: value('group-member') === 'yes',
    employed_all_year: value('employed-all-year') === 'yes',
    year: value('year'),
    scope_confirmed: true,
  };
  if (place === 'vic') call.regional_employer = value('regional-employer') === 'yes';
  const pt = value('periodic-tax').trim();
  if (pt !== '') {
    call.periodic_tax = pt;
    if (place === 'qld') call.periodic_levy = value('periodic-levy').trim() || '0.00';
    if (PAYROLL_RECONCILE_REDUCED.includes(place)) call.other_refunds = value('other-refunds').trim() || '0.00';
  } else if (place === 'qld' && value('periodic-levy').trim() !== '') {
    call.periodic_levy = value('periodic-levy').trim();
  }
  return call;
}

/** Format the inputs summary sentence for the page and case tests.
 * @param {Record<string, any>} x @param {(n: number) => string} aud */
export function payrollReconcileInputsText(x, aud) {
  const place = PLACE_NAMES.get(x.jurisdiction) ?? x.jurisdiction;
  const flags = [
    x.regional_employer ? ', regional employer' : '',
    x.group_member ? ', group member' : '',
    x.employed_all_year ? ', wages all year' : ', part-year wages',
  ].join('');
  const parts = [
    `${place}, ${x.year}${flags}`,
    `taxable wages ${aud(Number(x.taxable_wages))}`,
    `Australian wages ${aud(Number(x.australian_wages))}`,
  ];
  if (x.periodic_tax !== undefined) parts.push(`periodic tax ${aud(Number(x.periodic_tax))}`);
  if (x.periodic_levy !== undefined) parts.push(`periodic levy ${aud(Number(x.periodic_levy))}`);
  if (x.other_refunds !== undefined) parts.push(`other refunds ${aud(Number(x.other_refunds))}`);
  return parts.join('; ');
}

/** @param {Record<string, string>} a @param {(n: number) => string} aud */
function buildRows(a, aud) {
  const money = (/** @type {string} */ s) => aud(Number(s));
  /** @type {[string, string][]} */
  const rows = [
    ['Australian deduction', money(a.australian_deduction)],
    ['Deduction for jurisdiction', money(a.deduction)],
    ['Taxable amount', money(a.taxable_amount)],
  ];
  if (a.tax_at_lower_rate !== undefined) {
    rows.push(['Tax at lower rate (4%)', money(a.tax_at_lower_rate)], ['Tax at higher rate (6.1%)', money(a.tax_at_higher_rate)]);
  }
  rows.push(['Payroll tax', money(a.payroll_tax)]);
  if (a.mental_health_and_wellbeing_surcharge !== undefined) {
    rows.push(['Mental health and wellbeing surcharge', money(a.mental_health_and_wellbeing_surcharge)],
      ['COVID-19 debt temporary surcharge', money(a.covid_19_debt_temporary_surcharge)]);
  }
  if (a.mental_health_levy_primary !== undefined) {
    rows.push(['Mental health levy (primary)', money(a.mental_health_levy_primary)],
      ['Mental health levy (additional)', money(a.mental_health_levy_additional)]);
  }
  rows.push(['Total annual liability', money(a.total)]);
  if (a.periodic_tax !== undefined) {
    rows.push(['Periodic tax paid or payable', money(a.periodic_tax)],
      ['Adjustment payable', money(a.adjustment_payable)],
      ['Adjustment refund', money(a.adjustment_refund)]);
  }
  if (a.annual_levy_amount !== undefined) {
    rows.push(['Annual levy amount', money(a.annual_levy_amount)],
      ['Periodic levy paid or payable', money(a.periodic_levy)],
      ['Levy adjustment payable', money(a.levy_adjustment_payable)],
      ['Levy adjustment refund', money(a.levy_adjustment_refund)]);
  }
  return rows;
}

/** @param {(name: string) => string} value @param {(n: number) => string} aud */
export function payrollTaxReconcileResult(value, aud) {
  const call = payrollReconcileFormInput(value);
  const { amounts: a } = payrollTaxReconcile(call);
  const rows = buildRows(a, aud);
  let principal = rows.length - 1;
  if (a.periodic_tax !== undefined) {
    const label = Number(a.adjustment_refund) > 0 && Number(a.adjustment_payable) === 0
      ? 'Adjustment refund' : 'Adjustment payable';
    principal = rows.findIndex(([k]) => k === label);
  }
  let note = 'Any refund under s 83 is reduced by other payroll tax refunds already made for the year';
  if (call.jurisdiction === 'act') {
    note = 'Under Payroll Tax Act 2011 (ACT) s 83(3), a shortfall payable under $20.00 is determined to be $0.00, and any refund under s 83(5) is reduced by other refunds already made';
  } else if (call.jurisdiction === 'qld') {
    note = 'Under Payroll Tax Act 1971 (Qld) ss 30 and 31 and 43J to 43K, Queensland reconciles annual payroll tax and the mental health levy separately without deducting prior refunds from either';
  } else if (call.jurisdiction === 'wa') {
    note = 'Under Pay-roll Tax Assessment Act 2002 (WA) s 16, Western Australia reconciles progressive return periods against the annual liability without deducting other refunds separately';
  }
  return { inputs: payrollReconcileInputsText(call, aud), principal, rows, note };
}
