// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { SUPER_GUARANTEE, takeHomePay } from './take-home-pay.mjs';
import { scheduleResult } from './take-home-schedules.mjs';
import { WITHHOLDING_COMMANDS, withholdingSchedule } from './withholding-schedules.mjs';
import { RESIDENCY, PERIOD, cents, settle } from './individual-format.mjs';
import { fieldError } from './money.mjs';

/** @param {string} text */
function datedPayments(text) {
  if (!text.trim()) return undefined;
  return text.trim().split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const [payday, grossSalary, superEarnings, extra] = line.trim().split(/\s+/);
    if (!superEarnings || extra) throw fieldError('Enter one payday, gross salary and earnings for super per line.', 'dated-pay');
    return { payday, grossSalary, superEarnings };
  });
}

/** @param {ReturnType<typeof takeHomePay>} r
 * @param {import('./take-home-pay.mjs').Pay} pay @param {(amount: number) => string} aud
 * @param {string[][]} rows @param {string[]} notes */
function withholdingDetails(r, pay, aud, rows, notes) {
  const { period, year, studyLoan: loan } = pay;
  if (r.withheld) {
    rows.push([`PAYG withheld each ${period}${loan ? ', with the study loan component' : ''}`, aud(r.withheld.total)],
      [`Pay after withholding each ${period}`, aud(r.withheld.afterWithholding)],
      ['PAYG withheld over the year', aud(r.withheld.year)], settle(r.withheld.refund, aud));
    if (r.withheld.payslipDifference !== undefined) {
      const gap = r.withheld.payslipDifference;
      rows.push([gap ? `Payslip withholds ${gap > 0 ? 'more' : 'less'} than the schedules by` : 'Payslip matches the schedules',
        aud(Math.abs(gap))]);
      if (gap) {
        const extraPay = period !== 'month' ? 'optional extra withholding for a 53-week or 27-fortnight year, ' : '';
        const basis = pay.residency === 'resident'
          ? 'a withholding declaration claiming offsets, a Medicare levy variation, no tax-free threshold, no TFN quoted (47%), '
          : 'no TFN quoted (45%), ';
        notes.push(`A payslip can differ from the schedules for ${basis}${extraPay}other payments in the pay or an extra amount the payee asked for`);
      }
    }
    notes.push(`The take-home rows spread the year’s tax evenly; PAYG withheld is what the ${year} Schedule 1`
      + `${loan ? ' and Schedule 8' : ''} take from each pay, and the refund or amount owing is the difference over the year`);
    if (loan && year === '2025-26' && r.withheld.earlierStudyLoan !== null) {
      notes.push(`Pays before 24 September 2025 had ${aud(r.withheld.earlierStudyLoan)} withheld for the study loan each `
        + `${period} under the earlier Schedule 8, not ${aud(r.withheld.studyLoan)}; the year’s figures use the later one for `
        + 'every pay');
    }
  } else {
    notes.push('The year’s tax on this salary spread evenly, not the amounts an employer withholds each pay');
    if (pay.payslipWithheld !== undefined) {
      notes.push('The payslip check needs a weekly, fortnightly or monthly salary and is not worked for a working holiday maker');
    }
  }
}

/** The salary is within its field's limit, so the year's taxable income is over the income tax calculator's, or the
 * year's sacrifice is over the study loan repayment's. @type {typeof takeHomePay} */
function pagePay(pay) {
  try {
    return takeHomePay(pay);
  } catch (error) {
    if (!(/** @type {Error} */ (error).message.startsWith('Enter a whole number'))) throw error;
    try {
      takeHomePay({ ...pay, studyLoan: false });
    } catch {
      throw fieldError('Enter a salary that gives a taxable income of no more than $1,000,000,000 for the year.', 'salary');
    }
    throw fieldError('Enter a salary sacrifice of no more than $1,000,000,000 for the year.', 'sacrifice');
  }
}

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const included = value('super') === 'included';
  const loan = value('study-loan') === 'yes';
  const covered = value('cover') === 'yes';
  const period = value('period');
  const year = value('year');
  const datedPay = datedPayments(value('dated-pay'));
  const payslipWithheld = value('payslip-withheld').trim() || undefined;
  const pay = { year, residency: value('residency'), salary: value('salary'), period,
    includesSuper: included, sacrifice: value('sacrifice'), studyLoan: loan, hospitalCover: covered, datedPay, payslipWithheld };
  const r = pagePay(pay);
  const superLabel = datedPay ? 'Employer super guarantee from dated earnings' : 'Estimated employer super guarantee';
  const rows = [['Salary for the year', aud(r.salary)], ['Salary sacrificed to super', aud(r.sacrifice)],
    [superLabel, aud(r.superGuarantee)], ['Standard deduction for work-related expenses', aud(r.deduction)],
    ['Income tax less offsets', aud((cents(r.tax) - cents(r.offset) - cents(r.lmito)) / 100)], ['Medicare levy', aud(r.medicare)],
    ['Medicare levy surcharge', aud(r.surcharge)], ['Study and training loan repayment', aud(r.studyLoan)],
    ['Take-home pay for the year', aud(r.net)], ['Each month, a twelfth', aud(r.monthly)],
    ['Each fortnight, a 26th', aud(r.fortnightly)], ['Each week, a 52nd', aud(r.weekly)]];
  const notes = /** @type {string[]} */ ([]);
  if (datedPay) {
    notes.push(`Super uses the supplied earnings ${year < '2026-27' ? 'by quarter' : 'by payday'}; tax and PAYG estimates use the salary and sacrifice inputs`);
  }
  withholdingDetails(r, pay, aud, rows, notes);
  if (r.overCap) {
    notes.push(`Concessional contributions of ${aud(r.concessional)} exceed the year’s cap by ${aud(r.overCap)}: the figures `
      + 'assume unused cap amounts carried forward cover it; if not, Division 291 adds the excess to assessable income, '
      + 'which is not worked here');
  }
  if (r.division293) {
    notes.push(`Division 293 tax applies to ${aud(r.division293)} of taxable contributions (section 293-20), not worked here`);
  }
  const other = scheduleResult(value, aud);
  rows.push(...(other?.rows ?? []));
  if (other) notes.push(other.note);
  const { [period]: interval } = PERIOD;
  return { inputs: `${year}, ${RESIDENCY[value('residency')]}, salary ${aud(Number(value('salary')))} ${interval} `
    + `${included ? 'including' : 'plus'} super, ${aud(Number(value('sacrifice')))} ${interval} sacrificed to super, `
    + `${loan ? 'with a' : 'no'} study or training loan, ${covered ? 'with' : 'no'} private hospital cover`
    + `${payslipWithheld !== undefined ? `, payslip tax withheld ${aud(Number(payslipWithheld.replace(/[$,]/g, '')) || 0)}` : ''}${other?.inputs ?? ''}`, principal: 8,
  rows, note: notes.join('. ') };
}

export const engines = { takeHomePay: pagePay, payYears: Object.keys(SUPER_GUARANTEE), withholdingSchedule, withholdingCommands: WITHHOLDING_COMMANDS };
