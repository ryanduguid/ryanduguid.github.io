// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { SOLE_TRADER_YEARS, soleTraderSetAside } from './sole-trader.mjs';
import { whole } from './individual-format.mjs';
import { fieldError } from './money.mjs';

/** Each amount is within its field's limit, so only the taxable income they give is over the income tax calculator's.
 * @param {Error} error @param {(name: string) => string} value */
function pageRefusal(error, value) {
  if (!error.message.startsWith('Enter a whole number')) return error;
  return fieldError('Enter business income and wages that give a taxable income of no more than $1,000,000,000.',
    Number(value('wages')) > Number(value('income')) ? 'wages' : 'income');
}

/** @param {(name: string) => string} value @param {(amount: number) => string} aud @returns {import('./individual-format.mjs').Result} */
export function result(value, aud) {
  const yes = (/** @type {string} */ name) => value(name) === 'yes';
  const year = value('year');
  let r;
  try {
    r = soleTraderSetAside({ year, income: value('income'), expenses: value('expenses'), wages: value('wages'),
      deductions: value('deductions'), super: value('super'), offset: yes('offset'), studyLoan: yes('study-loan'),
      hospitalCover: yes('cover'), gst: yes('gst'), credits: value('credits'), invoice: value('invoice') });
  } catch (error) {
    throw pageRefusal(/** @type {Error} */ (error), value);
  }
  const wages = Number(value('wages')) > 0;
  const rows = [['Business profit', aud(r.profit)]];
  if (r.deduction) rows.push(['Standard deduction on the wages', aud(r.deduction)]);
  rows.push(['Taxable income', whole(r.taxable)], ['Tax on taxable income', aud(r.tax)], ['Low income tax offset', aud(r.offset)]);
  if (year === '2021-22') rows.push(['Low and middle income tax offset', aud(r.lmito)]);
  rows.push(['Small business income tax offset', aud(r.smallBusinessOffset)], ['Medicare levy', aud(r.medicare)]);
  if (!yes('cover')) rows.push(['Medicare levy surcharge', aud(r.surcharge)]);
  if (yes('study-loan')) rows.push(['Study and training loan repayment', aud(r.studyLoan)]);
  rows.push(['Total tax, levies and repayment', aud(r.total)]);
  if (wages) rows.push(['Less the same on the wages alone', aud(r.wagesTax)]);
  rows.push(['Tax to set aside for the business', aud(r.businessTax)]);
  if (yes('gst')) rows.push(['GST on the business income', aud(r.gstOnIncome)], ['Less GST credits', aud(r.credits)]);
  const principal = rows.length;
  rows.push(['Total to set aside for the year', aud(r.setAside)], ['Each quarter', aud(r.quarterly)],
    ['Each month', aud(r.monthly)], ['Each week', aud(r.weekly)],
    [`Share of each invoice${yes('gst') ? ', GST included,' : ''} to set aside`, `${r.invoiceShare.toFixed(2)}%`],
    [`From an invoice of ${aud(r.invoice.amount)}, set aside`, aud(r.invoice.setAside)]);
  const notes = [`As a PAYG instalment rate, ${r.taxShare.toFixed(2)}% of business income excluding GST covers this `
    + 'year’s tax on it'];
  if (r.instalments) {
    notes.push('A return like this meets 2 of the 3 PAYG instalment entry tests; the ATO works out the third, '
      + 'notional tax, and decides entry');
  }
  if (r.mustRegister) {
    notes.push('Business income of $75,000 or more a year means the business must register for GST, within 21 days of '
      + 'its turnover over 12 months reaching $75,000');
  }
  if (wages) {
    notes.push('This assumes the wages’ withholding covers the tax, levy and any study loan repayment on the wages '
      + 'alone');
  }
  return { inputs: `${year}, business income ${aud(Number(value('income')))} and expenses ${aud(Number(value('expenses')))} `
    + `excluding GST, wages ${aud(Number(value('wages')))}, other deductions ${aud(Number(value('deductions')))}, `
    + `${Number(value('super')) > 0 ? `personal super contributions ${aud(Number(value('super')))}, ` : ''}`
    + `${yes('offset') ? 'qualifies' : 'does not qualify'} for the small business income tax offset, `
    + `${yes('study-loan') ? 'with a' : 'no'} study or training loan, ${yes('cover') ? 'with' : 'no'} private hospital cover, `
    + `${yes('gst') ? `registered for GST with credits of ${aud(Number(value('credits')))}` : 'not registered for GST'}, `
    + `invoice ${aud(Number(value('invoice')))}`, principal, rows, note: notes.join('. ') };
}

export const engines = { soleTraderSetAside, soleTraderYears: SOLE_TRADER_YEARS };
