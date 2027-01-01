// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import {
  PAYROLL_RECONCILE_REDUCED, payrollTaxReconcile,
} from './payroll-tax-reconcile.mjs';
import { PLACE_NAMES } from './payroll-tax-monthly.mjs';
import { CENTS_CLAUSES } from './payroll-tax.mjs';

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

/** @param {Record<string, string>} a @param {(n: number) => string} aud @param {string} place
 * @param {string} australian the Australian wages as entered */
function buildRows(a, aud, place, australian) {
  const money = (/** @type {string} */ s) => aud(Number(s));
  const clause = CENTS_CLAUSES.get(place);
  /** @type {[string, string][]} */
  const rows = [];
  if ('whole_taxable_wages' in a) rows.push([`Taxable wages in the formulas, cents dropped (${clause})`, money(a.whole_taxable_wages)]);
  if ('whole_australian_wages' in a) rows.push([`Australian wages in the formulas, cents dropped (${clause})`, money(a.whole_australian_wages)]);
  rows.push(
    ['Australian deduction', money(a.australian_deduction)],
    ['Deduction for jurisdiction', money(a.deduction)],
    ['Taxable amount', money(a.taxable_amount)],
  );
  if ('tax_at_lower_rate' in a) {
    rows.push(['Tax at lower rate (4%)', money(a.tax_at_lower_rate)], ['Tax at higher rate (6.1%)', money(a.tax_at_higher_rate)]);
  }
  rows.push(['Payroll tax', money(a.payroll_tax)]);
  if ('mental_health_and_wellbeing_surcharge' in a) {
    rows.push(['Mental health and wellbeing surcharge', money(a.mental_health_and_wellbeing_surcharge)],
      ['COVID-19 debt temporary surcharge', money(a.covid_19_debt_temporary_surcharge)]);
  }
  if ('mental_health_levy_primary' in a) {
    // The levy drops the cents of the Australian wages as 1 total, which can be $1 above the wages in the formulas.
    const levied = Math.floor(Number(australian));
    const using = Number(a.whole_australian_wages ?? levied) === levied ? '' : `, using Australian wages of ${aud(levied)}`;
    rows.push([`Mental health levy (primary)${using}`, money(a.mental_health_levy_primary)],
      [`Mental health levy (additional)${using}`, money(a.mental_health_levy_additional)]);
  }
  rows.push(['Total annual liability', money(a.total)]);
  if ('periodic_tax' in a) {
    rows.push(['Periodic tax paid or payable', money(a.periodic_tax)],
      ['Adjustment payable', money(a.adjustment_payable)],
      ['Adjustment refund', money(a.adjustment_refund)]);
  }
  if ('annual_levy_amount' in a) {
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
  let a;
  try {
    a = payrollTaxReconcile(call).amounts;
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'payroll_tax.wages_conflict')) throw error;
    throw Object.assign(new Error('Australian wages are the taxable and interstate wages together, so they cannot be less than the taxable wages in the jurisdiction.'), { field: 'australian-wages' });
  }
  const rows = buildRows(a, aud, call.jurisdiction, call.australian_wages);
  let principal = rows.length - 1;
  if ('periodic_tax' in a) {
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
