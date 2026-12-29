// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// GST corrections and credits waiting for a tax invoice, for a later GST return lodged in 2024-25 to 2026-27: the
// `gst-error-correction` and `gst-credit-time-limit` commands of ryanduguid/australian-accounting (main at d1b4ecf)
// ported line for line, with their inputs, conditions and refusal codes in the order the commands check them.
// The commands read the A New Tax System (Goods and Services Tax) (Correcting GST Errors) Determination 2023
// (F2023L01284) ss 4, 6 to 8, the GST Act compilation 96 (C2026C00081) ss 29-10, 29-80, 93-5 to 93-15, the GST
// Regulations 2019 compilation 5 (F2025C01015) reg 29-80.01 and the Taxation Administration Act 1953 Sch 1
// s 155-35, all on 24 November 2026 and reread on 29 November 2026.

import { dateArg, field, flag, formatDay, longDay as day, money, monthsEnd, readFields, refuse, scope } from './aa-command.mjs';
import { fieldError, pageRun, pageWords } from './money.mjs';

export const GST_CORRECTION_YEARS = ['2024-25', '2025-26', '2026-27'];

/** @typedef {{condition: string, authority: string, met: boolean}} Condition */
/** @param {string} id @param {string} authority @param {boolean} met @returns {Condition} */
const condition = (id, authority, met) => ({ condition: id, authority, met });
/** @param {Condition[]} rows */
const failing = (rows) => rows.filter((row) => !row.met).map((row) => row.condition);

/** The last day of a period of `months` months after `day`: it starts the next day (Acts Interpretation Act 1901 s 36(1)
 * item 6) and ends immediately before the same day `months` months on, or at the end of that month where it has no such day
 * (s 2G(2)). 18 months after 28 February 2025 ends on 31 August 2026. @param {number} day @param {number} months */
const monthsAfter = (day, months) => monthsEnd(day + 1, months);

/** Whether `day` falls in the financial year `year`, such as 2025-26. @param {number} day @param {string} year */
function inYear(day, year) {
  const start = Number(year.slice(0, 4));
  return day >= Date.UTC(start, 6, 1) / 86400000 && day <= Date.UTC(start + 1, 5, 30) / 86400000;
}

const RELATES = "F2023L01284 s 4 'error' and s 6(a): a mistake in an earlier tax period's net amount about GST, an input tax credit or an adjustment, not a credit that ceased under Division 93 (s 4(a)) or an amount the Commissioner need not refund under TAA 1953 Sch 1 s 105-65 (s 4(b))";
const STARTED = 'F2023L01284 s 6(b): the earlier tax period started on or after 1 July 2012';
const REVIEW = 'F2023L01284 s 6(c): the later GST return is lodged within the period of review for the earlier assessment (TAA 1953 Sch 1 s 155-35(2): from the day notice of it is first given to the end of 4 years starting the next day)';
const COMPLIANCE = 'F2023L01284 s 6(d): at lodgment the error is not about a matter, or a period, you were notified is subject to a compliance activity, unless the Commissioner has notified you in writing that it can be corrected';
const ONCE = 'F2023L01284 s 6(e): you have not corrected the error, to any extent, in another tax period';
const NOT_RECKLESS = 'F2023L01284 s 7(a): a debit error not the result of recklessness as to, or intentional disregard of, a GST law';
const TIME = "F2023L01284 s 7(b): the debit error is corrected in a GST return lodged within the debit error time limit for your current GST turnover (18 months after the earlier return's due date under $20 million, 12 months otherwise)";
const VALUE = 'F2023L01284 s 7(c): the net sum of the debit errors is less than the debit error value limit for your current GST turnover';
const CORRECTION_NOTE = 'F2023L01284 s 8 provides only that an earlier-period error cannot be corrected by requesting an amendment of an assessment for a later tax period; this worksheet does not amend or revise an earlier assessment or activity statement.';

/** F2023L01284 s 7 table: below each current GST turnover (cents), the months after the earlier return's due date and the
 * debit error value limit. */
const BANDS = /** @type {const} */ ([[2000000000n, 18, '12500'], [10000000000n, 12, '25000'], [50000000000n, 12, '50000'],
  [100000000000n, 12, '100000']]);

/** @param {bigint} turnover @returns {[number, string]} */
function debitLimits(turnover) {
  for (const [below, months, limit] of BANDS) if (turnover < below) return [months, limit];
  return [12, '560000'];
}

/** An amount that may be negative, in cents: a finite decimal of at most 2 places and $1,000,000,000,000 either side of nil.
 * @param {import('./aa-command.mjs').Dec | null} dec */
function signedMoney(dec) {
  if (!dec?.finite || dec.exponent < -2 || dec.coefficient * 10n ** BigInt(2 + dec.exponent) > 10n ** 14n) {
    refuse('input.signed_amount_invalid', 'Amounts that may be negative must be finite Decimals, at most 2dp and 1e12 either side of nil.');
  }
  const cents = dec.coefficient * 10n ** BigInt(2 + dec.exponent);
  return dec.negative ? -cents : cents;
}

/**
 * @typedef {{year: string, may_correct: boolean, failing_conditions: string[], conditions: Condition[],
 *   debit_error_time_limit?: string, debit_error_value_limit?: string, note: string}} ErrorCorrectionResult
 */

/** F2023L01284 ss 6 and 7: whether an error in an earlier tax period may be corrected in the later GST return, with each
 * condition, from the command's call. @param {Record<string, unknown>} call @returns {ErrorCorrectionResult} */
export function gstErrorCorrection(call) {
  // A credit error takes no turnover or net debit errors, so the command reads neither as a decimal.
  const credit = call?.error_kind === 'credit';
  const fields = readFields(call, 'gst-error-correction', [['error_kind', 'raw'], ['earlier_period_start', 'raw'],
    ['earlier_return_due', 'raw'], ['lodged', 'raw'], ['current_gst_turnover', credit ? 'raw' : 'dec'],
    ['net_debit_errors', credit ? 'raw' : 'dec'], ['within_period_of_review', 'raw'], ['compliance_activity', 'raw'],
    ['commissioner_permits', 'raw'], ['already_corrected', 'raw'], ['reckless_or_intentional', 'raw'],
    ['credit_ceased_under_division_93', 'raw'], ['unrefundable_under_section_105_65', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
  const year = scope(fields, GST_CORRECTION_YEARS);
  const kind = field(fields, 'error_kind').value;
  if (kind !== 'debit' && kind !== 'credit') refuse('gst_error_correction.fact_invalid', 'error_kind must be one of credit, debit.');
  const started = dateArg(field(fields, 'earlier_period_start').value, 'earlier_period_start');
  const due = dateArg(field(fields, 'earlier_return_due').value, 'earlier_return_due');
  const lodged = dateArg(field(fields, 'lodged').value, 'lodged');
  if (!inYear(lodged, year)) refuse('gst_error_correction.lodged_outside_year', `lodged must fall in ${year}.`);
  if (due < started || lodged < due) {
    refuse('gst_error_correction.dates_invalid', 'earlier_return_due must not be before earlier_period_start, nor lodged before earlier_return_due.');
  }
  let debit = null;
  if (kind === 'debit') {
    const [months, limit] = debitLimits(money(field(fields, 'current_gst_turnover').dec));
    debit = { timeLimit: monthsAfter(due, months), valueLimit: limit, net: signedMoney(field(fields, 'net_debit_errors').dec),
      reckless: flag(field(fields, 'reckless_or_intentional').value, 'reckless_or_intentional') };
  }
  const yes = (/** @type {string} */ name) => flag(field(fields, name).value, name);
  const notified = yes('compliance_activity');
  const permits = yes('commissioner_permits');
  const division93 = yes('credit_ceased_under_division_93');
  const section10565 = yes('unrefundable_under_section_105_65');
  const rows = [condition('relates_to_gst', RELATES, !division93 && !section10565),
    condition('period_started_from_1_july_2012', STARTED, started >= Date.UTC(2012, 6, 1) / 86400000),
    condition('within_period_of_review', REVIEW, yes('within_period_of_review')),
    condition('no_compliance_activity', COMPLIANCE, !notified || permits),
    condition('not_already_corrected', ONCE, !yes('already_corrected'))];
  if (debit) {
    rows.push(condition('not_reckless', NOT_RECKLESS, !debit.reckless), condition('within_time_limit', TIME, lodged <= debit.timeLimit),
      condition('below_value_limit', VALUE, debit.net < BigInt(debit.valueLimit) * 100n));
  }
  const failed = failing(rows);
  return { year, may_correct: failed.length === 0, failing_conditions: failed, conditions: rows,
    ...(debit ? { debit_error_time_limit: formatDay(debit.timeLimit), debit_error_value_limit: debit.valueLimit } : {}), note: CORRECTION_NOTE };
}

const INVOICE = 'GST Act s 29-10(3): a tax invoice is held when the GST return is given, unless the supply\'s value is $75 or less (s 29-80(1) and GST Regulations reg 29-80.01); without one the credit is not attributable to that period and moves to the first later return given whilst holding it';
const ATTRIBUTION = 'GST Act s 29-10(1) to (5): this return is the earliest tax period to which the credit (with a tax invoice where required) is attributable, not preceded by an earlier attributable return or an intervening return given whilst holding the tax invoice, unless a valid s 29-10(5) election moved attribution to it';
const FOUR_YEARS = 'GST Act s 93-5(1): the credit is taken into account in an assessment within 4 years after the day the GST return was required for the tax period it would be attributable to, apart from s 29-10(3)';
const SUPPLIER = 'GST Act s 93-15: entitlement is not barred after the supplier\'s period of review ended without you holding a tax invoice, because that period has not ended without one or GST on the related supply was accounted for in full in the supplier\'s assessment';
const CREDIT_NOTE = 'An election under GST Act s 29-10(5) cannot be revoked or amended (s 29-10(6)) and remains subject to Division 93. Where only part of the GST on the related supply was not taken into account in the supplier\'s assessment after the supplier\'s period of review ended without a tax invoice, GST Act s 93-15 ceases entitlement only to that extent.';

/**
 * @typedef {{year: string, claimable: boolean, tax_invoice_needed: boolean, entitlement_ends: string, failing_conditions: string[],
 *   conditions: Condition[], note: string}} CreditTimeLimitResult
 */

/** GST Act ss 29-10(3) and 93-5: whether one input tax credit can be claimed in the GST return given on `return_given`, and the
 * day its 4 years end, from the command's call. @param {Record<string, unknown>} call @returns {CreditTimeLimitResult} */
export function gstCreditTimeLimit(call) {
  const fields = readFields(call, 'gst-credit-time-limit', [['supply_value', 'dec'], ['return_due', 'raw'], ['tax_invoice_held_from', 'raw'],
    ['return_given', 'raw'], ['assessment_date', 'raw'], ['earlier_attributable_return_given', 'raw'], ['section_29_10_5_election', 'raw'],
    ['supplier_review_ended_without_invoice', 'raw'], ['supplier_gst_accounted_for', 'raw'], ['special_attribution', 'raw'],
    ['section_93_10_exception', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
  const year = scope(fields, GST_CORRECTION_YEARS);
  const yes = (/** @type {string} */ name) => flag(field(fields, name).value, name);
  if (yes('special_attribution')) {
    refuse('gst_credit_time_limit.special_attribution', 'A Commissioner\'s determination under s 29-25, or one under s 29-10(3) that a tax invoice is not required, sets other rules (s 93-10(1)), which this command does not apply.');
  }
  if (yes('section_93_10_exception')) {
    refuse('gst_credit_time_limit.section_93_10_exception', 'An exception under GST Act s 93-10(4) (amended assessment reversing input-taxed supply treatment) or s 93-10(5) (s 29-70(1B) tax invoice request agreed to after 4 years) preserves entitlement outside the general 4-year rule, which this command does not apply.');
  }
  const due = dateArg(field(fields, 'return_due').value, 'return_due');
  const given = dateArg(field(fields, 'return_given').value, 'return_given');
  const assessed = dateArg(field(fields, 'assessment_date').value, 'assessment_date');
  if (!inYear(given, year)) refuse('gst_credit_time_limit.return_given_outside_year', `return_given must fall in ${year}.`);
  if (assessed < given) refuse('gst_credit_time_limit.dates_invalid', 'assessment_date must not be before return_given.');
  // GST Regulations reg 29-80.01: no tax invoice is needed for a supply of $75 or less.
  const needed = money(field(fields, 'supply_value').dec) > 7500n;
  const heldValue = field(fields, 'tax_invoice_held_from').value;
  const held = heldValue === 'not_held' ? null : dateArg(heldValue, 'tax_invoice_held_from');
  const cutoff = monthsAfter(due, 48);
  const earlier = yes('earlier_attributable_return_given');
  const election = yes('section_29_10_5_election');
  const reviewEnded = yes('supplier_review_ended_without_invoice');
  const accounted = field(fields, 'supplier_gst_accounted_for').value;
  if (accounted !== 'none' && accounted !== 'partial' && accounted !== 'full') {
    refuse('gst_credit_time_limit.fact_invalid', 'supplier_gst_accounted_for must be one of none, partial, full.');
  }
  if (reviewEnded && accounted === 'partial') {
    refuse('gst_credit_time_limit.partial_supplier_gst', 'Where the supplier\'s period of review ended without a tax invoice and only part of the GST on the related supply was taken into account in the supplier\'s assessment, GST Act s 93-15 ceases entitlement only to the extent not taken into account; partial shortfall amounts are not worked by this command.');
  }
  const rows = [condition('tax_invoice_held', INVOICE, !needed || (held !== null && held <= given)),
    condition('attributable_to_return', ATTRIBUTION, !earlier || election), condition('within_4_years', FOUR_YEARS, assessed <= cutoff),
    condition('supplier_entitlement_not_barred', SUPPLIER, !reviewEnded || accounted === 'full')];
  const failed = failing(rows);
  return { year, claimable: failed.length === 0, tax_invoice_needed: needed, entitlement_ends: formatDay(cutoff), failing_conditions: failed,
    conditions: rows, note: CREDIT_NOTE };
}

/** The 2 worksheets, by the page's radio value. */
export const GST_CORRECTION_WORKSHEETS = ['error-correction', 'credit-time-limit'];

/** One worksheet's result. @param {string} worksheet @param {Record<string, unknown>} input */
export function gstCorrection(worksheet, input) {
  if (worksheet === 'credit-time-limit') return gstCreditTimeLimit(input);
  if (worksheet === 'error-correction') return gstErrorCorrection(input);
  throw new Error('Choose what to work out.');
}

/** The conditions not met, in words. @param {string[]} ids */
const unmet = (ids) => (ids.length ? ids.map((id) => id.replaceAll('_', ' ')).join('; ') : 'None');

/** The command's call from the page's form. @param {(name: string) => string} value */
export function gstCorrectionsFormInput(value) {
  const yes = (/** @type {string} */ name) => value(name) === 'yes';
  const worksheet = value('worksheet');
  const year = value('year');
  if (worksheet === 'credit-time-limit') {
    const held = value('ctl-held-from').trim();
    return { worksheet, input: { supply_value: value('ctl-supply'), return_due: value('ctl-due'), tax_invoice_held_from: held === '' ? 'not_held' : held,
      return_given: value('ctl-given'), assessment_date: value('ctl-assessed'), earlier_attributable_return_given: yes('ctl-earlier'),
      section_29_10_5_election: yes('ctl-election'), supplier_review_ended_without_invoice: yes('ctl-review-ended'),
      supplier_gst_accounted_for: value('ctl-supplier-gst'), special_attribution: yes('ctl-special'), section_93_10_exception: yes('ctl-exception'),
      year, scope_confirmed: true } };
  }
  const debit = value('ec-kind') === 'debit';
  return { worksheet, input: { error_kind: value('ec-kind'), earlier_period_start: value('ec-start'), earlier_return_due: value('ec-due'),
    lodged: value('ec-lodged'), current_gst_turnover: debit ? value('ec-turnover') : '0', net_debit_errors: debit ? value('ec-net') : '0',
    within_period_of_review: yes('ec-review'), compliance_activity: yes('ec-compliance'), commissioner_permits: yes('ec-permits'),
    already_corrected: yes('ec-corrected'), reckless_or_intentional: debit && yes('ec-reckless'), credit_ceased_under_division_93: yes('ec-division-93'),
    unrefundable_under_section_105_65: yes('ec-105-65'), year, scope_confirmed: true } };
}

/** How the page writes a worksheet's input. @param {string} worksheet @param {Record<string, any>} x @param {(value: number) => string} aud */
export function gstCorrectionsInputsText(worksheet, x, aud) {
  if (worksheet === 'credit-time-limit') {
    return `${x.year} credit time limit; supply value ${aud(Number(x.supply_value))}, return due ${day(x.return_due)}, `
      + `${x.tax_invoice_held_from === 'not_held' ? 'no tax invoice held' : `tax invoice held from ${day(x.tax_invoice_held_from)}`}, `
      + `return given ${day(x.return_given)}, assessed ${day(x.assessment_date)}; `
      + `${x.earlier_attributable_return_given ? 'an earlier attributable return given' : 'no earlier attributable return'}, `
      + `${x.section_29_10_5_election ? 'a' : 'no'} section 29-10(5) election, supplier’s period of review `
      + `${x.supplier_review_ended_without_invoice ? `ended without a tax invoice and its GST accounted for ${x.supplier_gst_accounted_for === 'full' ? 'in full' : 'nil'}` : 'not ended without a tax invoice'}`;
  }
  const debit = x.error_kind === 'debit';
  return `${x.year} ${x.error_kind} error; earlier period from ${day(x.earlier_period_start)}, return due ${day(x.earlier_return_due)}, `
    + `corrected in a return lodged ${day(x.lodged)}`
    + `${debit ? `, current GST turnover ${aud(Number(x.current_gst_turnover))}, net debit errors ${aud(Number(x.net_debit_errors))}` : ''}; `
    + `${x.within_period_of_review ? 'within' : 'outside'} the period of review, `
    + `${x.compliance_activity ? `compliance activity notified${x.commissioner_permits ? ' and correction permitted in writing' : ''}` : 'no compliance activity notified'}, `
    + `${x.already_corrected ? 'already corrected' : 'not corrected before'}, `
    + `${debit ? `${x.reckless_or_intentional ? '' : 'not '}reckless or intentional, ` : ''}`
    + `${x.credit_ceased_under_division_93 ? 'a' : 'not a'} credit ceased under Division 93, `
    + `${x.unrefundable_under_section_105_65 ? 'an' : 'not an'} amount kept under section 105-65`;
}

/** The field each refusal marks, with the page's words for one that names the command's own inputs. */
const PAGE_REFUSALS = new Map([
  ['gst_error_correction.lodged_outside_year', ['Enter a day in {year} for the later return, or choose the financial year it is lodged in.', 'ec-lodged']],
  ['gst_error_correction.dates_invalid', ['Enter 3 days in order: the first day of the tax period with the error, the due date of that period’s return and the day the later return is lodged.', 'ec-due']],
  ['gst_credit_time_limit.return_given_outside_year', ['Enter a day in {year} for the return claiming the credit, or choose the financial year it is given in.', 'ctl-given']],
  ['gst_credit_time_limit.dates_invalid', ['Enter an assessment day on or after the day the return claiming the credit is given.', 'ctl-assessed']],
  ['gst_credit_time_limit.special_attribution', ['', 'ctl-special']],
  ['gst_credit_time_limit.section_93_10_exception', ['', 'ctl-exception']],
  ['gst_credit_time_limit.partial_supplier_gst', ['', 'ctl-supplier-gst']],
]);

/** A worksheet worked, with a refusal in the page's words.
 * @template T @param {(input: Record<string, unknown>) => T} work @param {Record<string, any>} input @returns {T} */
function worked(work, input) {
  try {
    return pageRun(() => work(input));
  } catch (error) {
    const { code, message } = /** @type {Error & { code: string }} */ (error);
    const found = PAGE_REFUSALS.get(code);
    throw found ? fieldError((found[0] || message).replace('{year}', input.year), found[1]) : error;
  }
}

/** The page's result for the chosen worksheet. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function gstCorrectionsResult(value, aud) {
  const { worksheet, input } = gstCorrectionsFormInput(value);
  /** @type {[string, string][]} */
  const rows = [];
  let principal = 0;
  let note = '';
  /** @type {Condition[]} */
  let conditions = [];
  if (worksheet === 'credit-time-limit') {
    const r = worked(gstCreditTimeLimit, input);
    rows.push(['Entitlement ends (4 years after the due date)', day(r.entitlement_ends)], ['Claim the credit in this return', r.claimable ? 'Yes' : 'No'],
      ['Tax invoice needed', r.tax_invoice_needed ? 'Yes, the supply is over $75' : 'No, the supply is $75 or less'], ['Conditions not met', unmet(r.failing_conditions)]);
    principal = 1;
    ({ note, conditions } = r);
  } else {
    const r = worked(gstErrorCorrection, input);
    const answer = /** @type {[string, string]} */ (['Correct in the later GST return', r.may_correct ? 'Yes' : 'No']);
    if (r.debit_error_time_limit && r.debit_error_value_limit) {
      rows.push(['Debit error time limit', day(r.debit_error_time_limit)], answer, ['Debit error value limit (less than)', aud(Number(r.debit_error_value_limit))]);
      principal = 1;
    } else {
      rows.push(answer);
    }
    rows.push(['Conditions not met', unmet(r.failing_conditions)]);
    ({ note, conditions } = r);
  }
  return { inputs: gstCorrectionsInputsText(worksheet, input, aud), rows, principal, note: pageWords(note.replace(/\.$/, '')),
    tables: { conditions: conditions.map((c) => [c.authority, c.met ? 'Met' : 'Not met']) } };
}
