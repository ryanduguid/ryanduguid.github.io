// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import * as aaCommand from '../assets/aa-command.mjs';
import * as calculations from '../assets/business-calculators.mjs';
import { useFraction, usePercent } from '../assets/instant-asset-write-off.mjs';
import * as aa from '../assets/aa-port.mjs';
import { DIVISION_296_LIABILITY } from '../assets/division-296.mjs';
import { PAYROLL_TAX_2026_27 } from '../assets/payroll-tax.mjs';
import { gst, businessUse, margin, breakEven, hourlyRate, variance, financeSchedule, interestByIncomeYear,
  staffCost, cashForecast, div7aMinimumRepayment, transferDuty, firstHomeDuty } from '../assets/business-calculators.mjs';
import { EV_EXEMPT_NOTE, fbtBenefitResult, fbtEvResult } from '../assets/fbt-benefit-forms.mjs';
import { FUEL_EFFICIENT_THRESHOLDS } from '../assets/fbt-ev-exemption.mjs';
import { COMPANY_TAX_LAW } from '../assets/company-tax.mjs';
import { fbtMoney } from '../assets/fbt-return.mjs';
import { FBT_RETURN_ROWS } from '../assets/fbt-return-page.mjs';
import { FOREIGN_SURCHARGES } from '../assets/foreign-surcharge.mjs';
import { BUSINESS_DAY_PLACES, BUSINESS_DAYS_COVERAGE, STATE_ONLY_HOLIDAYS } from '../assets/business-days.mjs';
import './aa-ports.test.mjs';
import { ENDORSEMENT_QUESTIONS } from '../assets/endorsement-review.mjs';

test('finite-decimal calculations round half cents up without binary drift', () => {
  assert.equal(businessUse('20.15', '50').share, 10.08);
  assert.equal(businessUse('4.27', '50').share, 2.14);
  assert.equal(businessUse('999999999.99', '99.99').share, 999899999.99);
  assert.equal(hourlyRate('20.15', '0', '2').rate, 10.08);
  assert.equal(hourlyRate('1000000000', '1000000000', '0.01').rate, 200000000000);
  assert.equal(staffCost('51.30', '0', '0').monthly, 4.28);
  assert.equal(finance({ amount: '20.15', rate: '0', payments: '2', balloon: '0' }).payment, 10.08);
  assert.equal(finance({ amount: '201.50', rate: '60', payments: '12', balloon: '0' }).rows[0].interest, 10.08);
});

// A finance schedule's terms: the page's opening example, $60,000.00 at 7.5% over 60 monthly
// payments in arrears from 1 July 2026 with an $18,000.00 balloon, changed as a case needs.
const OPENING_TERMS = { solve: 'payment', amount: '60000', rate: '7.5', payments: '60', payment: '1000', balloon: '18000',
  balloonKind: 'amount', frequency: 'monthly', timing: 'arrears', start: '2026-07-01' };
/** @param {Partial<typeof OPENING_TERMS>} changes */
const finance = (changes = {}) => financeSchedule({ ...OPENING_TERMS, ...changes });
/** The payment and the first row's interest and principal, in AUD. */
const firstSplit = (r) => ({ payment: r.payment, firstInterest: r.rows[0].interest, firstPrincipal: r.rows[0].principal });

test('a 30-year loan matches its cent-by-cent schedule: $599.55 a month and a last payment of $600.00', () => {
  const r = finance({ amount: '100000', rate: '6', payments: '360', balloon: '0' });
  assert.deepEqual(firstSplit(r), { payment: 599.55, firstInterest: 500, firstPrincipal: 99.55 });
  assert.deepEqual([r.finalPayment, r.totalInterest, r.rows.at(-1).closing], [600, 115838.45, 0]);
});

// Two-payment cases use P = B(1+r)^2/(2+r); longer terms use independent
// high-precision sums of discounted payments. Each result rounds separately, except the
// first principal: the rounded payment less the rounded interest, so the 3 add up.
for (const [[amount, rate, payments], expected] of [
  [['1000000000', '2.4788', '2'], { payment: 501549782.82, firstInterest: 2065666.67, firstPrincipal: 499484116.15 }],
  [['1000000000', '2.4789', '2'], { payment: 501549845.36, firstInterest: 2065750, firstPrincipal: 499484095.36 }],
  [['18.76', '1.28', '2'], { payment: 9.40, firstInterest: 0.02, firstPrincipal: 9.38 }],
  [['100.50', '12', '2'], { payment: 51.01, firstInterest: 1.01, firstPrincipal: 50 }],
  [['827222772.08', '56.9526', '297'], { payment: 39260447.40, firstInterest: 39260406.37, firstPrincipal: 41.03 }],
  [['1000000000', '0.0001', '600'], { payment: 1666708.40, firstInterest: 83.33, firstPrincipal: 1666625.07 }],
  [['1000000000', '100', '600'], { payment: 83333333.33, firstInterest: 83333333.33, firstPrincipal: 0 }],
]) {
  test(`a loan rounds its payment and first interest to the nearest cent for ${amount} / ${rate} / ${payments}`, () => {
    const r = finance({ amount, rate, payments, balloon: '0' });
    assert.deepEqual(firstSplit(r), expected);
    assert.equal(r.rows.at(-1).closing, 0);
  });
}

test('every row adds up, the balances run on and the schedule closes on the balloon', () => {
  // The generator is mulberry32. Each case is checked to the cent in integer arithmetic.
  let seed = 20261118;
  const next = (n) => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const c = (value) => Math.round(value * 100);
  const frequencies = ['weekly', 'fortnightly', 'monthly', 'quarterly', 'annual'];
  for (let i = 0; i < 600; i += 1) {
    const frequency = frequencies[next(5)];
    const amount = `${1 + next(10000000)}.${String(next(100)).padStart(2, '0')}`;
    const terms = { amount, rate: `${next(30)}.${String(next(10000)).padStart(4, '0')}`, frequency,
      payments: String(1 + next({ weekly: 520, fortnightly: 260, monthly: 120, quarterly: 40, annual: 10 }[frequency])),
      balloon: String(next(2) ? 0 : Math.floor(Number(amount) * next(50) / 100)), timing: next(2) ? 'arrears' : 'advance' };
    const label = JSON.stringify(terms);
    const r = finance(terms);
    let opening = c(r.amount);
    for (const row of r.rows) {
      assert.equal(c(row.opening), opening, label);
      assert.equal(c(row.interest) + c(row.principal), c(row.payment), label);
      assert.equal(c(row.opening) + c(row.interest) - c(row.payment), c(row.closing), label);
      opening = c(row.closing);
    }
    assert.ok(r.rows.slice(0, -1).every((row) => row.payment === r.payment), label);
    const last = r.balloonRow ?? r.rows.at(-1);
    assert.equal(c(last.closing), 0, label);
    if (terms.timing === 'arrears') assert.equal(c(r.rows.at(-1).closing), c(r.balloon), label);
    const interest = [...r.rows, ...(r.balloonRow ? [r.balloonRow] : [])].reduce((sum, row) => sum + c(row.interest), 0);
    assert.equal(interest, c(r.totalInterest), label);
    assert.equal(c(r.totalPaid), c(r.amount) + c(r.totalInterest), label);
  }
});

// Worked by hand: $1,000 at 12% a year is 1% a month. The payment is 1,000 x 0.01 x 1.01^3 /
// (1.01^3 - 1) = 10.30301 / 0.030301 = 340.0221..., so $340.02. Interest is 1% of each opening
// balance, half up: $10.00; 669.98 x 1% = 6.6998, $6.70; 336.66 x 1% = 3.3666, $3.37. The last
// payment is the balance and its interest, 336.66 + 3.37 = $340.03, and total interest $20.07.
test('a 3-payment loan matches the schedule worked by hand', () => {
  const r = finance({ amount: '1000', rate: '12', payments: '3', balloon: '0' });
  assert.deepEqual(r.rows.map(({ opening, payment, interest, principal, closing }) => [opening, payment, interest, principal, closing]), [
    [1000, 340.02, 10, 330.02, 669.98], [669.98, 340.02, 6.70, 333.32, 336.66], [336.66, 340.03, 3.37, 336.66, 0]]);
  assert.deepEqual(r.rows.map((row) => row.date), ['2026-08-01', '2026-09-01', '2026-10-01']);
  assert.deepEqual([r.totalInterest, r.balloonRow], [20.07, null]);
});

// Present value: the payments and balloon discounted at the rate. The australian-accounting
// hire-purchase-schedule command (australian-tax-calculators 1.0.0) gave this agreement an
// implicit monthly rate of 0.0058216536166952, a nominal 6.98598% a year, on 18 November 2026.
test('the solved rate discounts the payments and balloon back to the amount financed', () => {
  const r = finance({ solve: 'rate', amount: '50000', payment: '850', payments: '60', balloon: '10000', start: '2025-09-15' });
  assert.equal(r.rate, 6.986);
  const v = 1 / (1 + 0.0058216536166952);
  let worth = 10000 * v ** 60;
  for (let k = 1; k <= 60; k += 1) worth += 850 * v ** k;
  assert.ok(Math.abs(worth - 50000) < 0.005, String(worth));
  // The schedule keeps $850.00 to the last payment, which takes the cents of rounding.
  assert.deepEqual([r.payment, r.finalPayment, r.totalInterest], [850, 849.95, 10999.95]);
  // At the page's own 7.5% the schedule's payments, discounted, come back to $60,000.00 within half a
  // cent a payment: each period's interest is rounded once, and the last payment takes the rest.
  const own = finance();
  const w = 1 / (1 + 0.075 / 12);
  const flows = [...own.rows.map((row, k) => [row.payment, k + 1]), [own.balloon, 60]];
  assert.ok(Math.abs(flows.reduce((sum, [paid, k]) => sum + paid * w ** k, 0) - 60000) <= 0.005 * 60);
});

test('each frequency divides the annual rate by its payments a year and steps its dates', () => {
  // The first interest is the amount times the rate over the payments a year: $10,000 at 5.2% is
  // $10.00 a week and $20.00 a fortnight; at 8% a quarter is $200.00; at 10% a year $1,000.00.
  const cases = [['weekly', '5.2', '52', 10, ['2026-07-08', '2027-06-30']], ['fortnightly', '5.2', '26', 20, ['2026-07-15', '2027-06-30']],
    ['monthly', '12', '12', 100, ['2026-08-01', '2027-07-01']], ['quarterly', '8', '8', 200, ['2026-10-01', '2028-07-01']],
    ['annual', '10', '3', 1000, ['2027-07-01', '2029-07-01']]];
  for (const [frequency, rate, payments, first, dates] of cases) {
    const r = finance({ amount: '10000', rate, payments, balloon: '0', frequency });
    assert.equal(r.rows[0].interest, first, frequency);
    assert.deepEqual([r.rows[0].date, r.rows.at(-1).date], dates, frequency);
  }
  // A month-end start keeps to the month's last day where a month is shorter.
  assert.deepEqual(finance({ start: '2027-01-31', payments: '3', balloon: '0' }).rows.map((row) => row.date),
    ['2027-02-28', '2027-03-31', '2027-04-30']);
  // Each frequency stops at 50 years of payments.
  assert.throws(() => finance({ frequency: 'weekly', payments: '2601' }), /between 1 and 2600/);
  assert.throws(() => finance({ frequency: 'annual', payments: '51' }), /between 1 and 50/);
});

test('in advance the first payment carries no interest and the balloon falls a period after the last', () => {
  const arrears = finance();
  const advance = finance({ timing: 'advance' });
  assert.deepEqual(firstSplit(arrears), { payment: 954.09, firstInterest: 375, firstPrincipal: 579.09 });
  assert.deepEqual(firstSplit(advance), { payment: 948.17, firstInterest: 0, firstPrincipal: 948.17 });
  // 954.09 / 1.00625 = 948.16..., rounded half up from the exact payment.
  assert.deepEqual([advance.rows[0].date, advance.rows.at(-1).date, advance.balloonDate], ['2026-07-01', '2031-06-01', '2031-07-01']);
  assert.deepEqual([arrears.rows.at(-1).date, arrears.balloonDate], ['2031-07-01', '2031-07-01']);
  // The last payment leaves the balloon's value a month earlier, 18,000 / 1.00625 = 17,888.20; the
  // balloon row's interest is the other $111.80.
  assert.deepEqual([advance.rows.at(-1).closing, advance.balloonRow.interest, advance.balloonRow.payment], [17888.2, 111.8, 18000]);
  assert.deepEqual([arrears.balloonRow.opening, arrears.balloonRow.interest], [18000, 0]);
});

test('a balloon equal to the amount financed leaves interest only, and nil interest divides the balance', () => {
  const only = finance({ amount: '1000', rate: '12', payments: '12', balloon: '1000' });
  assert.ok(only.rows.every((row) => row.payment === 10 && row.principal === 0 && row.closing === 1000));
  assert.equal(only.totalInterest, 120);
  // In advance each payment is 1% discounted a month: 1,000 x 0.01 / 1.01 = 9.90.
  assert.equal(finance({ amount: '1000', rate: '12', payments: '12', balloon: '1000', timing: 'advance' }).payment, 9.9);
  assert.deepEqual(firstSplit(finance({ amount: '1200', rate: '0', payments: '12', balloon: '200', timing: 'advance' })),
    { payment: 83.33, firstInterest: 0, firstPrincipal: 83.33 });
  const nil = finance({ amount: '1200', rate: '0', payments: '12', balloon: '1200' });
  assert.deepEqual([nil.payment, nil.totalInterest, nil.balloonRow.payment], [0, 0, 1200]);
});

test('a percentage balloon is that share of the amount financed, rounded half up to the cent', () => {
  assert.deepEqual([finance({ balloon: '30', balloonKind: 'percent' }).balloon, finance().payment], [18000, 954.09]);
  assert.equal(finance({ amount: '100.05', balloon: '10', balloonKind: 'percent', payments: '1' }).balloon, 10.01);
  assert.throws(() => finance({ balloon: '100.01', balloonKind: 'percent' }), /between 0 and 100/);
});

test('the missing element: the amount financed, the number of payments and the rate', () => {
  // The amount financed is the payments and balloon discounted at 7.5%, rounded half up.
  assert.equal(finance({ solve: 'amount', payment: '954.09' }).amount, 59999.81);
  // With a percentage balloon the balloon is a share of the amount being found. A refusal here
  // is a wrong answer too, so it is compared rather than thrown.
  const attempt = (changes) => { try { return finance(changes); } catch (error) { return { refused: error.message }; } };
  const share = attempt({ solve: 'amount', payment: '954.09', balloon: '30', balloonKind: 'percent' });
  assert.deepEqual([share.amount, share.balloon], [59999.76, 17999.93]);
  // $1,202.28 a month repays $60,000.00 at 7.5% in 60 payments, the last $1,202.06.
  const term = finance({ solve: 'term', payment: '1202.28', balloon: '0' });
  assert.deepEqual([term.payments, term.finalPayment], [60, 1202.06]);
  // A payment a cent short of the 60-payment level needs a 61st payment for the cents left over.
  assert.deepEqual([finance({ solve: 'term', payment: '954.09' }).payments, finance({ solve: 'term', payment: '954.09' }).finalPayment], [61, 112.76]);
  assert.equal(finance({ solve: 'rate', amount: '1200', payment: '100', payments: '12', balloon: '0' }).rate, 0);
  assert.equal(finance({ solve: 'rate', amount: '10000', payment: '200', payments: '52', balloon: '0', frequency: 'weekly' }).rate, 7.7509);
});

test('the missing element is refused where no answer exists', () => {
  assert.throws(() => finance({ solve: 'rate', amount: '1000', payment: '80', payments: '12', balloon: '0' }),
    { message: 'The payments and balloon add up to less than the amount financed, so no rate of nil or more fits.' });
  assert.throws(() => finance({ solve: 'rate', amount: '1000', payment: '200', payments: '12', balloon: '0' }),
    { message: 'These payments need a rate above 100% a year, which this page does not work.' });
  assert.throws(() => finance({ solve: 'term', payment: '375' }),
    { message: 'The payment does not cover a period’s interest, so the balance never falls to the balloon.' });
  assert.throws(() => finance({ solve: 'term', payment: '375.01', frequency: 'annual', rate: '0.0001', balloon: '0' }),
    { message: 'The payment does not reach the balloon within 50 payments, 50 years.' });
  assert.throws(() => finance({ solve: 'amount', rate: '0', payment: '10', balloon: '100', balloonKind: 'percent' }),
    { message: 'At nil interest a 100% balloon leaves the payments nothing to repay, so no amount fits.' });
  // $0.01 at 100% a year over 600 months grows past what the page can show to the cent.
  // At 4.27% a month over 498 months a half cent of rounding grows about a billionfold, so the
  // last payment cannot take it.
  assert.throws(() => finance({ amount: '893155987.49', rate: '51.2498', payments: '498', balloon: '0' }),
    { message: 'Rounding each period’s interest to the cent at this rate and term stops the schedule closing on the balloon. Use fewer payments, a lower rate or a larger amount.' });
});

test('income-year interest shares a period across 30 June by days', () => {
  // Monthly from 15 June 2027: the first payment's $375.00 accrues 15 June to 15 July, 16 days
  // before 1 July of 30: 375 x 16 / 30 = $200.00 in 2026-27 and $175.00 in 2027-28.
  const terms = { ...OPENING_TERMS, start: '2027-06-15' };
  const years = interestByIncomeYear(terms);
  assert.equal(years['2026-27'], 200);
  const r = financeSchedule(terms);
  assert.equal(Object.values(years).reduce((sum, value) => sum + Math.round(value * 100), 0), Math.round(r.totalInterest * 100));
  // Starting on 1 July, no period runs across 30 June.
  assert.deepEqual(Object.keys(interestByIncomeYear(OPENING_TERMS)), ['2026-27', '2027-28', '2028-29', '2029-30', '2030-31']);
  // In advance from 1 June 2026 the first payment carries no interest; the second, on 1 July, carries
  // June's: (60,000 - 948.17) x 7.5% / 12 = $369.07, all of it in 2025-26.
  const advance = { ...OPENING_TERMS, timing: 'advance', start: '2026-06-01' };
  assert.equal(interestByIncomeYear(advance)['2025-26'], 369.07);
});

// The 3-payment schedule above, as the hire purchase page sets it out from 15 June 2027.
test('the hire purchase result sets out the income years, the journal and the CSV', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const terms = { ...OPENING_TERMS, amount: '1000', rate: '12', payments: '3', balloon: '0', start: '2027-06-15' };
  const result = calculations.financeResult(terms, aud, 'hire-purchase');
  assert.deepEqual(result.tables.years, [['2026-27', '$5.33'], ['2027-28', '$14.74']]);
  // Each payment debits the liability with its principal and interest expense with its interest.
  assert.deepEqual(result.tables.journal, [['15 July 2027', '1', '$330.02', '$10.00', '$340.02'],
    ['15 Aug 2027', '2', '$333.32', '$6.70', '$340.02'], ['15 Sept 2027', '3', '$336.66', '$3.37', '$340.03'],
    ['Total', '', '$1,000.00', '$20.07', '$1,020.07']]);
  const csv = result.csv.split('\r\n');
  assert.equal(csv[2], 'Agreement,hire purchase');
  assert.ok(csv.includes('2027-07-15,1,330.02,10.00,340.02'));
  assert.ok(csv.includes('Date,Payment,Debit Hire purchase liability,Debit interest expense,Credit bank'));
  assert.ok(csv.includes('2027-28,14.74'));
  assert.equal(calculations.financeResult(terms, aud, 'chattel-mortgage').csv.split('\r\n')
    .find((line) => line.startsWith('Date,Payment,')), 'Date,Payment,Debit Chattel mortgage loan,Debit interest expense,Credit bank');
  // The loan page shows the schedule alone.
  assert.deepEqual(Object.keys(calculations.financeResult(terms, aud).tables), ['schedule']);
  assert.throws(() => calculations.financeResult(terms, aud, 'lease'), { message: 'Choose hire purchase or a chattel mortgage.' });
});

test('cash calendar uses complete weeks across leap days and year boundaries', () => {
  const dates = calculations.cashWeekDates('2028-02-28');
  assert.equal(dates.length, 13);
  assert.deepEqual(dates[0], { start: '2028-02-28', end: '2028-03-05' });
  assert.deepEqual(dates[1], { start: '2028-03-06', end: '2028-03-12' });
  assert.deepEqual(calculations.cashWeekDates('2026-12-28')[0], { start: '2026-12-28', end: '2027-01-03' });
  for (const date of ['', '2026-02-29', '2026-13-01', '9999-12-01']) {
    assert.throws(() => calculations.cashWeekDates(date));
  }
});

test('cash file validation rejects an invalid scenario before accepting inputs', () => {
  const data = { version: 1, currency: 'AUD', startDate: '2026-09-28', opening: '200', buffer: '100',
    week: '1', amount: '100', delay: '2', weeks: Array.from({ length: 13 }, () => ({ receipts: '1000', payments: '300' })) };
  const parse = changes => calculations.parseCashScenario(JSON.stringify({ ...data, ...changes }));
  assert.deepEqual(parse({}), data);
  for (const change of [{ version: 2 }, { currency: 'USD' }, { weeks: [] }, { startDate: '2026-02-29' },
    { opening: '1e20' }, { amount: '1001' }, { delay: '1.5' }]) assert.throws(() => parse(change));
  assert.throws(() => calculations.parseCashScenario('null'));
  assert.throws(() => calculations.parseCashScenario('{'));
  assert.throws(() => calculations.parseCashScenario(' '.repeat(65537)));
});

test('accepted cash amounts are ready for number fields after loading', () => {
  const data = { version: 1, currency: 'AUD', startDate: '2026-09-28', opening: '-200.00', buffer: '100',
    week: '1', amount: '100', delay: '2', weeks: Array.from({ length: 13 }, () => ({ receipts: '1000', payments: '300' })) };
  const padded = structuredClone(data);
  for (const key of ['opening', 'buffer', 'week', 'amount', 'delay']) padded[key] = ` \t${data[key]}\n\u00a0`;
  for (const row of padded.weeks) {
    row.receipts = ` \t${row.receipts}\n\u00a0`;
    row.payments = ` \t${row.payments}\n\u00a0`;
  }
  assert.deepEqual(calculations.parseCashScenario(JSON.stringify(padded)), data);
  const written = { ...structuredClone(data), opening: '-$1,200.00', buffer: '$100' };
  for (const row of written.weeks) row.receipts = '$1,000';
  assert.deepEqual(calculations.parseCashScenario(JSON.stringify(written)), { ...data, opening: '-1200.00' });
});

test('money accepts a leading dollar sign and grouped thousands, and nothing looser', () => {
  assert.deepEqual(gst('$85,000', false), gst('85000', false));
  assert.deepEqual(gst(' $1,234,567.89 ', true), gst('1234567.89', true));
  assert.equal(variance('-$1,080', '-$1,000', 'income').difference, -80);
  assert.equal(hourlyRate('80,000', '0', '1,600').rate, 50);
  for (const value of ['8,5000', '85,00', ',000', '1,,000', '1,000,', '$', '$$5', '$-5', '$ 5', '5$', '$1e3', '1,000e3']) {
    assert.throws(() => gst(value, false), /Enter a number using digits only\./, value);
  }
  assert.throws(() => gst('$1,000.001', false), /no more than 2 decimal places/);
  assert.throws(() => businessUse('100', '$50'), /Enter a number using digits only\./);
  assert.throws(() => finance({ payments: '$12' }), /Enter a number using digits only\./);
});

test('GST extracts a component instead of adding another ten per cent', () => {
  assert.deepEqual(gst('110.00', true), { net: 100, gst: 10, gross: 110 });
  assert.deepEqual(gst('100.05', false), { net: 100.05, gst: 10.01, gross: 110.06 });
  assert.deepEqual(gst('0.05', true), { net: 0.05, gst: 0, gross: 0.05 });
});

test('business use apportions the supplied eligible cost and rejects impossible shares', () => {
  assert.equal(businessUse('1200', '25').share, 300);
  assert.throws(() => businessUse('1200', '101'));
});

test('margin uses revenue as denominator and markup uses cost', () => {
  assert.deepEqual(margin('150', '100'), { profit: 50, margin: 33.33, markup: 50 });
  assert.deepEqual(margin('0', '100'), { profit: -100, margin: null, markup: -100 });
  assert.equal(margin('100', '0').markup, null);
});

test('percentages round exact ties half away from zero, whatever the amounts', () => {
  // Each pair is the same exact 1.005% margin; float division showed 1.00% for one, 1.01% for the other.
  assert.equal(margin('200', '197.99').margin, 1.01);
  assert.equal(margin('1000', '989.95').margin, 1.01);
  assert.equal(margin('202.01', '200').markup, 1.01);
  assert.equal(margin('197.99', '200').markup, -1.01);
  assert.equal(variance('2004.10', '2000', 'cost').percent, 0.21);
  assert.equal(variance('1995.90', '2000', 'cost').percent, -0.21);
  assert.equal(variance('-1995.90', '-2000', 'income').percent, 0.21);
  // Either side of a tie: 1.004% rounds down and 1.006% rounds up.
  assert.equal(margin('1000', '989.96').margin, 1);
  assert.equal(margin('1000', '989.94').margin, 1.01);
});

test('a percentage that rounds to zero is never negative zero', () => {
  for (const value of [margin('100000', '100000.01').margin, margin('100000.01', '100000.02').markup,
    variance('99999.99', '100000', 'income').percent]) {
    assert.ok(Object.is(value, 0), `expected +0, got ${value}`);
  }
});

test('break-even rounds units up and refuses non-positive contributions', () => {
  assert.deepEqual(breakEven('1000', '30', '18'), { contribution: 12, units: 84, sales: 2520 });
  const refusal = { message: 'Price must exceed variable cost per unit to reach break-even.' };
  assert.throws(() => breakEven('1000', '18', '18'), refusal);
  assert.throws(() => breakEven('1000', '17', '18'), refusal);
  assert.throws(() => breakEven('1000000000', '1000000000', '999999999.99'));
});

// Worked by hand: 18.5 hours x $95 / (1 - 40%) = $2,929.1666..., up to the next $10 is
// $2,930; GST $293; $3,223 / 12 = $268.5833... rounds down to $268.58, 11 of which are
// $2,954.38, so the first is $3,223 - $2,954.38 = $268.62; $2,930 / 18.5 = $158.378... is
// $158.38 an hour. 12 hours at $180 is $2,160, up to the next $50 is $2,200, with GST $2,420:
// $201.66 a month after a first of $201.74; $2,200 / 12 hours = $183.33.
test('a fixed fee comes from hours at a rate or a cost and margin, rounded up to the step', () => {
  assert.deepEqual(calculations.fixedFee('18.5', '95', '40', '10', true, '12'),
    { fee: 2930, gst: 293, total: 3223, first: 268.62, instalment: 268.58, effectiveRate: 158.38 });
  assert.deepEqual(calculations.fixedFee('12', '180', '0', '50', true, '12'),
    { fee: 2200, gst: 220, total: 2420, first: 201.74, instalment: 201.66, effectiveRate: 183.33 });
  // Exactly on a step stays there; 1 cent over goes to the next step.
  assert.equal(calculations.fixedFee('10', '100', '0', '100', false, '1').fee, 1000);
  assert.equal(calculations.fixedFee('10', '100.01', '0', '100', false, '1').fee, 1100);
  // A margin is a share of the fee: $120 at 45% is $218.1818..., up to $218.19.
  assert.equal(calculations.fixedFee('1', '120', '45', '0.01', false, '1').fee, 218.19);
  assert.equal(calculations.fixedFee('1', '120', '45', '0.01', true, '1').gst, 21.82);
});

test('fixed fee instalments add up to the fee to the cent, the first carrying the cents left over', () => {
  for (const total of ['0.01', '1', '10.13', '330', '999.99', '3223', '1234567.89']) {
    for (const count of [1, 2, 3, 7, 11, 12, 13, 23, 24]) {
      const result = calculations.fixedFee('1', total, '0', '0.01', false, String(count));
      const [whole, first, each] = [result.total, result.first, result.instalment].map((value) => Math.round(value * 100));
      assert.equal(whole, Math.round(Number(total) * 100));
      assert.equal(first + each * (count - 1), whole, `${total} over ${count}`);
      assert.ok(first - each >= 0 && first - each < count, `${total} over ${count}`);
      // After any number of months the client has paid at least that many months' even share.
      for (let paid = 1; paid <= count; paid += 1) assert.ok((first + each * (paid - 1)) * count >= whole * paid);
    }
  }
});

test('fixed fee refuses a full margin, an unknown step, an instalment count outside 1 to 24 and a fee over $1 billion', () => {
  const refuse = (args, message) => assert.throws(() => calculations.fixedFee(...args), { message });
  refuse(['10', '100', '100', '10', true, '12'], 'Enter an amount between 0 and 99.99.');
  refuse(['10', '100', '0', '5', true, '12'], 'Choose a rounding step.');
  for (const count of ['0', '25', '1.5']) refuse(['10', '100', '0', '10', true, count], 'Enter a whole number between 1 and 24.');
  refuse(['8784', '1000000', '99.99', '10', false, '1'], 'The fee is over $1,000,000,000. Use smaller amounts.');
  assert.equal(calculations.fixedFee('1', '909090909.09', '0', '0.01', true, '1').total, 1000000000);
  refuse(['1', '909090909.1', '0', '0.01', true, '1'], 'The fee is over $1,000,000,000. Use smaller amounts.');
});

test('hourly pricing uses billable hours and annual target profit', () => {
  assert.equal(hourlyRate('80000', '20000', '1000').rate, 100);
  assert.throws(() => hourlyRate('80000', '20000', '0'));
});

test('a required hourly rate rounds up so the hours cover costs and profit', () => {
  // $100 over 3 hours is 33.333...: the nearest cent, 33.33, would recover $99.99.
  assert.equal(hourlyRate('100', '0', '3').rate, 33.34);
  assert.equal(hourlyRate('100000', '0', '2999').rate, 33.35);
  assert.ok(hourlyRate('100000', '0', '2999').rate * 2999 >= 100000);
});

test('exponent notation asks for digits rather than blaming decimal places', () => {
  assert.throws(() => hourlyRate('1e3', '0', '10'), /Enter a number using digits only\./);
  assert.throws(() => hourlyRate('100.005', '0', '10'), /no more than 2 decimal places/);
});

test('variance changes favourability for costs and keeps zero budget undefined', () => {
  assert.deepEqual(variance('120', '100', 'income'), { difference: 20, percent: 20, effect: 'Favourable' });
  assert.equal(variance('120', '100', 'cost').effect, 'Unfavourable');
  assert.equal(variance('20', '0', 'cost').percent, null);
  assert.equal(variance('-80', '-100', 'income').percent, 20);
  assert.throws(() => variance('1', '1', 'anything'));
});

test('a finance schedule refuses a balloon above the amount financed and an unknown choice', () => {
  assert.throws(() => finance({ amount: '1000', balloon: '1000.01' }), { message: 'The balloon cannot be more than the amount financed.' });
  assert.throws(() => finance({ timing: 'start' }), { message: 'Choose payments in arrears or in advance.' });
  assert.throws(() => finance({ frequency: 'daily' }), { message: 'Choose how often payments fall.' });
  assert.throws(() => finance({ solve: 'balloon' }), { message: 'Choose what to work out.' });
  assert.throws(() => finance({ balloonKind: 'share' }), { message: 'Choose a balloon in dollars or as a percentage.' });
  assert.throws(() => finance({ balloon: '-1' }), /between 0 and/);
  assert.throws(() => finance({ payments: '1.5' }));
  assert.throws(() => finance({ amount: '0' }), /between 0.01 and/);
  assert.throws(() => finance({ start: '2026-02-29' }), { message: 'Enter a start date from 1 January 1900 to 31 December 2099.' });
});

test('staff cost adds supplied amounts without double-counting paid leave', () => {
  assert.deepEqual(staffCost('80000', '9600', '4000'), { annual: 93600, monthly: 7800 });
});

test('cash delay creates a temporary gap, preserving the end balance on receipt', () => {
  const rows = Array.from({ length: 13 }, () => ({ receipts: '0', payments: '100' }));
  rows[0].receipts = '1000';
  const result = cashForecast('200', rows, '100', { week: 1, amount: '1000', delay: 2 });
  assert.equal(result.rows[0].closing, 100);
  assert.equal(result.rows[1].closing, 0);
  assert.equal(result.rows[2].receipts, 1000);
  assert.equal(result.closing, -100);
  assert.equal(result.minimum, -100);
  assert.equal(result.funding, 200);
  assert.equal(result.deferred, 0);
});

test('cash funding counts the opening balance when every week rises', () => {
  // The lowest point is the opening balance itself, before any week's receipts.
  const rows = Array.from({ length: 13 }, () => ({ receipts: '50', payments: '0' }));
  const result = cashForecast('20', rows, '100');
  assert.equal(result.minimum, 20);
  assert.equal(result.funding, 80);
});

test('cash keeps out-of-horizon receipts visible and includes opening deficits', () => {
  const rows = Array.from({ length: 13 }, () => ({ receipts: '0', payments: '0' }));
  rows[12].receipts = '1000';
  const result = cashForecast('-50', rows, '100', { week: 13, amount: '600', delay: 1 });
  assert.equal(result.closing, 350);
  assert.equal(result.deferred, 600);
  assert.equal(result.funding, 150);
  assert.throws(() => cashForecast('0', rows, '0', { week: 13, amount: '1001', delay: 1 }));
  assert.throws(() => cashForecast('0', rows.slice(1), '0'));
  assert.equal(cashForecast('0', rows, '0', { week: 13, amount: '0', delay: 13 }).closing, 1000);
  const landing = cashForecast('0', rows, '0', { week: 12, amount: '0', delay: 1 });
  assert.equal(landing.deferred, 0);
  rows[11].receipts = '700';
  const lastWeek = cashForecast('0', rows, '0', { week: 12, amount: '700', delay: 1 });
  assert.equal(lastWeek.deferred, 0);
  assert.equal(lastWeek.closing, 1700);
});

// The boundary cases each calculator page shows are data this test runs, so a page
// cannot state a result the engine does not return.
const shownCases = JSON.parse(readFileSync(new URL('../_data/calculator_cases.json', import.meta.url), 'utf8'));
// A calculator's include with the shared jurisdiction radios in place, as Jekyll renders it.
const calculatorInclude = (page) => readFileSync(new URL(`../_includes/calculators/${page}.html`, import.meta.url), 'utf8')
  .replace('{% include duty-jurisdictions.html %}', readFileSync(new URL('../_includes/duty-jurisdictions.html', import.meta.url), 'utf8'))
  .replace('{% include finance-fields.html %}', readFileSync(new URL('../_includes/finance-fields.html', import.meta.url), 'utf8'));
// Each land tax jurisdiction's data as its radio in the land tax include holds it, keyed as the
// browser's dataset keys it (data-trust-scale becomes trustScale): its name, scales (from, base,
// rate, over, rule for each band) and fixed charge.
const landTaxHtml = readFileSync(new URL('../_includes/calculators/land-tax.html', import.meta.url), 'utf8');
const landTaxRadios = [...landTaxHtml.matchAll(/<input type="radio" name="jurisdiction" value="([^"]+)"((?: data-[a-z-]+="[^"]*")+)(?: checked)? \/> ([^<]+)<\/label>/g)]
  .map(([, code, attributes, label]) => ({ code, label, data: Object.fromEntries([...attributes.matchAll(/data-([a-z-]+)="([^"]*)"/g)]
    .map(([, key, value]) => [key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value])) }));
const landTaxPlaces = Object.fromEntries(landTaxRadios.map((radio) => [radio.code, radio]));
const landTaxArgs = ([value, place, choices]) => [value, landTaxPlaces[place].data, choices];
// Each jurisdiction's transfer duty scale as rates/transfer-duty/transfer-duty-rates.csv holds it:
// over, to, base, rate, rule for each bracket. No cell in that table is quoted.
const PLACES = { 'AU-NSW': 'New South Wales', 'AU-VIC': 'Victoria', 'AU-QLD': 'Queensland',
  'AU-WA': 'Western Australia', 'AU-SA': 'South Australia', 'AU-TAS': 'Tasmania',
  'AU-ACT': 'Australian Capital Territory', 'AU-NT': 'Northern Territory' };
const transferDutyScales = (() => {
  const [header, ...lines] = readFileSync(new URL('../rates/transfer-duty/transfer-duty-rates.csv', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).map((line) => (assert.ok(!line.includes('"')), line.split(',')));
  const column = (name) => header.indexOf(name);
  const scales = {};
  for (const cells of lines) {
    (scales[cells[column('jurisdiction')]] ??= []).push(
      ['value_over', 'value_to', 'base_amount', 'rate_percent', 'rule'].map((name) => cells[column(name)]));
  }
  return scales;
})();
// A boundary case names its jurisdiction; the engine takes that jurisdiction's scale.
const engineArgs = (name, call) => (name === 'identifierCheck' ? [call[1], call[0]] : name === 'transferDuty' ? [call[0], transferDutyScales[call[1]]]
  : name === 'firstHomeDuty' ? [call[0], transferDutyScales[call[1]], call[1], call[2]]
  : name === 'landTaxYear' ? landTaxArgs(call)
  : name === 'businessDays' ? [call[0], businessDayHolidays]
  : name === 'pcgAllocation' ? [call[0], pcgYears[call[1]]] : call);
const dollars = (value) => `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString('en-AU',
  { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// How each result reads on a page, so a value shown under the wrong label fails.
const LABELS = { net: 'exclusive', gst: 'GST', gross: 'inclusive', share: 'business share', profit: 'profit',
  contribution: 'contribution', sales: 'sales', rate: 'rate', difference: 'difference', payment: 'payment',
  firstInterest: 'first interest', firstPrincipal: 'first principal', totalInterest: 'total interest',
  annual: 'annual', monthly: 'monthly', closing: 'closing', minimum: 'minimum', funding: 'funding',
  deferred: 'deferred', repayment: 'repayment', interest: 'interest', principal: 'principal',
  fee: 'fee', total: 'total', first: 'first instalment', instalment: 'each later instalment', effectiveRate: 'effective rate', duty: 'duty' };
Object.assign(LABELS, { baseValue: 'base value', statutory: 'statutory formula value', operating: 'operating cost value',
  taxableValue: 'taxable value', grossedUp: 'grossed-up value', fbt: 'FBT', general: 'general duty' });
Object.assign(LABELS, { final: 'final instalment', totalPaid: 'total paid', gic: 'GIC' });
// PCG 2021/4 results are scores, a zone and percentages of the entitlement or the benchmark.
const PCG_SHOWN = { returned: (v) => `returned ${v.toFixed(2)}%`, taxRate: (v) => `tax rate ${v.toFixed(2)}%`,
  benchmarkShare: (v) => `${v.toFixed(2)}% of benchmark`, factor1: (v) => `factor 1 score ${v}`,
  factor2: (v) => `factor 2 score ${v}`, factor3: (v) => `factor 3 score ${v}`,
  total: (v) => (v === null ? 'no aggregate' : `aggregate ${v}`), zone: (v) => `${v} zone` };
// A date as the objection deadline page writes it: 'Saturday 18 November 2028'.
const longDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU',
  { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shownField = (field, value, labels = LABELS) => {
  if (typeof labels[field] === 'function') return labels[field](value);
  if (field === 'effect' || field === 'rule') return value;
  if (field === 'instalmentRate') return `instalment rate ${value.toFixed(2)}%`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${labels[field]} ${longDay(value)}`;
  if (field === 'units') return `${value} units`;
  // An income year's total, keyed 2026-27.
  if (/^\d{4}-\d{2}$/.test(field)) return `${field} ${dollars(value)}`;
  if (field === 'percent') return value === null ? 'no percentage' : `${value.toFixed(2)}%`;
  if (field === 'margin' || field === 'markup') return value === null ? `no ${field}` : `${field} ${value.toFixed(2)}%`;
  return `${labels[field]} ${dollars(value)}`;
};
Object.assign(LABELS, { periodEnds: 'period ends', lastDay: 'last day', amendedEnds: '60 days after the amended notice',
  originalEnds: 'original period ends' });
Object.assign(LABELS, { amount: 'amount', credit: 'credit', due: 'due by this instalment' });
// Fields an engine shows its own way, by engine: a label, or a function that writes the value.
const ENGINE_LABELS = { paygInstalment: { instalment: 'instalment' }, pcgRisk: PCG_SHOWN,
  financeSchedule: { finalPayment: 'last payment', amount: 'amount financed', payments: (v) => `${v} payments`,
    rate: (v) => `rate ${v.toFixed(4)}%` },
  gicPaymentPlan: { instalment: 'instalment', lastDate: (v) => `last instalment ${v}`,
    assumedDays: (v) => `${v} ${v === 1 ? 'day' : 'days'} at the assumed rate` } };
// The vehicle classifier's results are answers, a load in kg and money.
const kgs = (value) => `${Number(value).toLocaleString('en-AU')} kg`;
ENGINE_LABELS.vehicleClass = { load: (v) => `load ${kgs(v)}`, car: (v) => (v ? 'a car' : 'not a car'),
  passengers: (v) => (v === null ? 'passenger design not decided' : v ? 'designed for passengers' : 'not designed for passengers'),
  carLimit: (v) => (v === null ? 'car limit not decided' : v ? 'car limit applies' : 'no car limit'),
  capApplies: (v) => (v === null ? 'GST credit cap not decided' : v ? 'GST credit cap applies' : 'no GST credit cap'),
  credit: (v) => (v === null ? 'GST credit not decided' : `GST credit ${dollars(v)}`), cost: (v) => `cost ${dollars(v)}`,
  luxury: (v) => ({ 'not-a-car': 'not a car for LCT', under: 'LCT cannot apply', over: 'LCT can apply',
    commercial: 'a commercial vehicle for LCT', undetermined: 'LCT not decided' })[v],
  over: (v) => `${dollars(v)} over the LCT threshold`,
  fbt: (v) => ({ '47(6)': 'FBT subsection 47(6)', '8(2)(a)(i)': 'FBT paragraph 8(2)(a)(i)', '8(2)(a)(ii)': 'FBT paragraph 8(2)(a)(ii)',
    'car-benefit': 'a car fringe benefit' })[v],
  exempt: (v) => (v ? 'exempt on the stated use' : 'not exempt') };
// The vehicle classifier's years, as its form's radios carry them; a test below binds them to their sources.
const vehicleYears = Object.fromEntries([...readFileSync(new URL('../_includes/calculators/vehicle-class.html', import.meta.url), 'utf8')
  .matchAll(/name="year" value="([^"]+)" data-car-limit="(\d+)" data-fuel-efficient="(\d+)" data-other="(\d+)"/g)]
  .map(([, year, carLimit, fuelEfficientThreshold, otherThreshold]) => [year, { carLimit, fuelEfficientThreshold, otherThreshold }]));
const VEHICLE_BODIES = { passenger: 'Passenger body', 'single-cab': 'Single cab ute', 'dual-cab': 'Dual cab ute', van: 'Panel van',
  other: 'Another body', motorcycle: 'Motor cycle' };

test('every business calculator shows its boundary cases', () => {
  const pages = readdirSync(new URL('../tools/business-calculators/', import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  assert.deepEqual(Object.keys(shownCases).sort(), pages);
});

// How each calculator's arguments read as a page's input, so a displayed input cannot
// describe anything but the arguments its row runs.
const INPUTS = {
  gst: (amount, inclusive) => `${dollars(amount)} ${inclusive ? 'including' : 'excluding'} GST`,
  businessUse: (amount, percent) => `${dollars(amount)} at ${percent}%`,
  margin: (sales, cost) => `Sales ${dollars(sales)}, cost ${dollars(cost)}`,
  breakEven: (fixed, price, variable) =>
    `Fixed ${dollars(fixed)}, price ${dollars(price)}, variable ${dollars(variable)}`,
  hourlyRate: (costs, profit, hours) => `Costs ${dollars(costs)}, profit ${dollars(profit)}, ${hours} hours`,
  fixedFee: (hours, rate, margin, roundTo, addGst, instalments) => `${hours} ${hours === '1' ? 'hour' : 'hours'} at `
    + `${dollars(rate)} an hour, ${margin}% margin, rounded up to ${roundTo === '0.01' ? 'the cent' : `$${roundTo}`}, `
    + `${addGst ? 'GST added' : 'no GST'}, ${instalments} ${instalments === '1' ? 'instalment' : 'instalments'}`,
  variance: (actual, budget, kind) => `Actual ${dollars(actual)}, budget ${dollars(budget)}, ${kind}`,
  // The field being worked out is not used, so the input leaves it out.
  financeSchedule: (t) => [t.solve !== 'amount' && `${dollars(t.amount)} financed`, t.solve !== 'rate' && `${t.rate}% a year`,
    `${t.solve === 'term' ? '' : `${t.payments} `}${t.frequency} payments${t.timing === 'advance' ? ' in advance' : ''}`,
    t.solve !== 'payment' && `${dollars(t.payment)} each`,
    t.balloon !== '0' && `balloon ${t.balloonKind === 'percent' ? `${t.balloon}%` : dollars(t.balloon)}`, `from ${t.start}`]
    .filter(Boolean).join(', ')
    + `; working out the ${{ payment: 'payment', amount: 'amount financed', term: 'number of payments', rate: 'rate' }[t.solve]}`,
  interestByIncomeYear: (t) => INPUTS.financeSchedule(t),
  staffCost: (wages, superannuation, other) =>
    `Wages ${dollars(wages)}, super ${dollars(superannuation)}, other ${dollars(other)}`,
  div7aMinimumRepayment: (balance, rate, term) => `${dollars(balance)} at ${rate}% over ${term} ${term === '1' ? 'year' : 'years'}`,
  transferDuty: (value, place) => `${PLACES[place]}, ${dollars(value)}`,
  firstHomeDuty: (value, place, home) => `${PLACES[place]}, ${dollars(value)}, first home buyer, ${home} home`,
  fbtCar: (car, year) => `${car.method === 'operating' ? `Operating cost ${dollars(car.costs)} at ${car.businessUse}% business use; `
    : 'Statutory formula; '}cost price ${dollars(car.cost)}${car.accessories === '0' ? '' : ` plus ${dollars(car.accessories)} accessories`}`
    + `${car.reduced ? ', held 4 years' : ''}, ${car.days} of ${year.days} days, contributions ${dollars(car.contribution)}, Type ${year.type} gross-up`,
  pcgRisk: (a) => `${a.gateway1 && a.gateway2 ? 'Gateways passed' : `Gateway ${a.gateway1 ? 2 : 1} failed`}; entitlement `
    + `${dollars(a.entitlement)}, returned ${dollars(a.returned)}, tax ${dollars(a.tax)}`
    + `${a.factor3 ? `, remuneration ${dollars(a.remuneration)} against ${dollars(a.benchmark)}` : ''}`,
  gicPaymentPlan: (p) => `${dollars(p.debt)} from ${p.start}, ${p.count} ${p.frequency} `
    + `${p.count === '1' ? 'instalment' : 'instalments'}, ${p.assumedRate}% assumed after the table`,
  vehicleClass: (v, y) => `${VEHICLE_BODIES[v.body]}, ${v.seats} ${v.seats === '1' ? 'seat' : 'seats'}, gross vehicle mass ${kgs(v.gvm)}`
    + `${v.kerb === '0' ? '' : `, kerb weight ${kgs(v.kerb)}`}${v.payload === '0' ? '' : `, payload ${kgs(v.payload)}`}`
    + `${v.accessories === '0' ? '' : `, accessories at supply ${kgs(v.accessories)}`}`
    + `${{ no: '', plated: ', modified, manufacturer’s figures', unplated: ', modified, manufacturer’s figures unknown' }[v.modified]}`
    + `, ${Object.keys(vehicleYears).find((year) => JSON.stringify(vehicleYears[year]) === JSON.stringify(y))}, price ${dollars(Number(v.cost))}`
    + `${v.credit === 'none' ? ', no GST credit' : ''}${v.fuel === 'efficient' ? ', fuel-efficient' : ''}`
    + `${v.use === 'other' ? ', private use more than limited' : ''}`,
  cashForecast: (opening, weeks, buffer, delayed) => {
    const week = weeks.findIndex(({ receipts }) => receipts !== '0');
    assert.ok(weeks.every(({ receipts, payments }, index) => payments === '0' && (index === week || receipts === '0')));
    assert.equal(delayed.week, week + 1);
    return `Opening ${dollars(opening)}, buffer ${dollars(buffer)}, ${dollars(weeks[week].receipts)} received in `
      + `week ${week + 1}, ${dollars(delayed.amount)} of it delayed ${delayed.delay} week`;
  },
  objectionDeadline: (decision, group, notice, first, amended) => {
    const date = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU',
      { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const kind = { assessment: 'Income tax assessment', amended: 'Amended income tax assessment', fbt: 'FBT assessment',
      'amended-fbt': 'Amended FBT assessment', other: 'Other decision' }[decision];
    return `${kind}${decision === 'assessment' || decision === 'amended' ? `, ${group} years` : ''}, notice ${date(notice)}`
      + `${decision.startsWith('amended') ? `, notice of the assessment amended ${date(amended)}, first notice ${date(first)}` : ''}`;
  },
  paygInstalment: (f) => ({
    amount: `Instalment amount ${dollars(f.notified)}`,
    'varied-amount': `Varied amount, instalment ${f.instalment}; estimated tax ${dollars(f.estimatedTax)}, `
      + `earlier instalments ${dollars(f.earlier)}, credits ${dollars(f.credits)}`,
    rate: `Instalment income ${dollars(f.income)} at ${f.rate}%`,
    'varied-rate': `Varied rate from estimated tax ${dollars(f.estimatedTax)} on ${dollars(f.estimatedIncome)}; `
      + `instalment income ${dollars(f.income)}, previous quarter’s rate ${f.previousRate}%; earlier instalments ${dollars(f.earlier)}, `
      + `credits ${dollars(f.credits)}, on ${dollars(f.earlierIncome)}`,
  })[f.method],
};
Object.assign(INPUTS, { landTaxYear: (value, place, { trust, foreign, surchargeValue, metro } = {}) =>
  `${PLACES[place]}${trust ? ', trust rates' : ''}${foreign ? ', foreign or absentee owner' : ''}, ${dollars(value)}`
    + `${surchargeValue ? `, surcharge value ${dollars(surchargeValue)}` : ''}${metro ? ', Perth metropolitan region' : ''}` });
Object.assign(ENGINE_LABELS, { landTaxYear: { tax: 'land tax', surcharge: 'surcharge', mrit: 'MRIT', total: 'total' } });
const wholeDollars = (value) => `$${Number(value).toLocaleString('en-AU')}`;
const PEER_INPUTS = {
  margin: (sales, cost) => `${wholeDollars(sales)} total revenue and ${wholeDollars(cost)} cost of goods sold`,
  breakEven: (fixed, price, variable) => `${wholeDollars(fixed)} fixed costs, a ${wholeDollars(price)} price and `
    + `${wholeDollars(variable)} variable cost a unit, which is a ${(price - variable) / price * 100}% gross profit margin`,
  financeSchedule: (t) => (assert.equal(t.frequency, 'monthly'),
    `$${Number(t.amount).toLocaleString('en-AU')} at ${t.rate}% over ${t.payments / 12} years, repaid monthly, no fees`),
};

// peer_result and verdict are dated manual observations of the official calculator. This
// binds the published verdict to the recorded observation; it does not reread the official site.
// whole: the official calculator shows whole dollars, so this calculator's cents are rounded to compare.
const PEER_READINGS = {
  gst: { form: /^GST \$(\d+\.\d{2}), price including GST \$(\d+\.\d{2})$/,
    own: (result) => [result.gst, result.gross], verdict: 'Both give the same cents on this input' },
  financeSchedule: { form: /^repayments of \$([\d,]+) a month, total repayments \$([\d,]+)$/,
    own: (result) => [result.payment, result.totalPaid], whole: true,
    verdict: 'Moneysmart shows whole dollars, and the 2 agree to the dollar on this input' },
  // Business Queensland's calculators dropped the cents of each amount entered on 13 November 2026
  // (20.99 less 13 gave a gross profit of 7), so these inputs and results are whole dollars.
  margin: { form: /^a gross profit of \$([\d,]+) and a gross profit margin of (\d+\.\d{2})%$/,
    own: (result) => [result.profit, result.margin],
    verdict: 'Business Queensland ignored the cents in amounts entered, so this input is in whole dollars; '
      + 'the 2 agree on it' },
  breakEven: { form: /^a break-even point of \$([\d,]+)$/, own: (result) => [result.sales],
    verdict: 'Business Queensland ignored the cents in amounts entered and does not round up to a whole unit, '
      + 'so this input is in whole dollars and breaks even on a whole unit; the 2 agree on it' },
};
const assertPeerReading = (name, peer, result) => {
  const { form, own, whole, verdict } = PEER_READINGS[name];
  assert.match(peer.peer_result, form);
  assert.deepEqual(peer.peer_result.match(form).slice(1).map((figure) => Number(figure.replaceAll(',', ''))),
    own(result, peer.call).map((figure) => (whole ? Math.round(figure) : figure)));
  assert.equal(peer.verdict, verdict);
};

const assertShown = (actual, { result, output }, labels = LABELS) => {
  const fields = Object.entries(result);
  for (const [field, value] of fields) assert.equal(actual[field], value, field);
  assert.equal(output.replace(/ on the \S+ borrowed$/, '').toLowerCase(),
    fields.map(([field, value]) => shownField(field, value, labels)).join(', ').toLowerCase());
};

// The FBT car parking, loan and meal entertainment cases: how each call and result reads.
Object.assign(INPUTS, {
  fbtLoan: (l, y) => `Daily balances ${dollars(l.balances)}, accrued ${dollars(l.accrued)}, income use ${l.incomeUse}%, `
    + `deduction ${dollars(l.deduction)}, at ${y.rate}%`,
  fbtMealEntertainment: (x) => (x.method === 'split' ? `50/50 split, expenses ${dollars(x.expenses)}`
    : `Register, expenses ${dollars(x.expenses)}, ${dollars(x.registerBenefits)} of ${dollars(x.registerTotal)}, `
      + `first valid ${x.firstYear}${x.earlier.length ? `, earlier years ${x.earlier.map(dollars).join(' and ')}` : ''}`),
  fbtCarParking: (p, y) => `${{ station: `Station, ${p.benefits} at ${dollars(p.each)}`,
    market: `Market value, ${p.benefits} at ${dollars(p.each)}`,
    average: `Average cost, ${p.benefits} at fees ${dollars(p.firstFee)} and ${dollars(p.lastFee)}`,
    register: `Register, ${dollars(p.registerValue)} over ${p.days} days, first valid ${p.firstYear}`,
    spaces: `Spaces, ${p.spaces} at ${dollars(p.rate)} for ${p.spaceDays} days, employees ${p.employeesStart} and `
      + `${p.employeesEnd}, spaces ${p.spacesStart} and ${p.spacesEnd}` }[p.method]}`
    + `${p.method === 'register' ? '' : `, contributions ${dollars(p.contribution)}`}; fee ${dollars(p.fee)} against ${dollars(y.threshold)}`,
  fbtProperty: (p) => `${p.method}, price ${dollars(p.price)}, notional value ${dollars(p.notional)}, contribution `
    + `${dollars(p.contribution)}, income use ${p.incomeUse}%, deduction ${dollars(p.contributionDeduction)}, in-house reduction `
    + `left ${dollars(p.available)}`,
  fbtExpensePayment: (e) => `${e.method}, expenditure ${dollars(e.expenditure)}, paid ${dollars(e.paid)}, contribution `
    + `${dollars(e.contribution)}, income use ${e.incomeUse}%, deduction ${dollars(e.portionDeduction)}, price ${dollars(e.price)}, `
    + `notional value ${dollars(e.notional)}, in-house reduction left ${dollars(e.available)}`,
});
const BENEFIT_LABELS = { gross: 'value before contributions', recipientsPortion: 'recipient’s portion',
  contributionApplied: 'contribution applied', excess: 'excess contribution', valueAfterContribution: 'value after the contribution',
  grossDeduction: 'gross deduction', deductionApplied: 'deduction applied', notionalDeduction: 'notional deduction',
  reduction: 'reduction', inHouseReduction: 'in-house reduction' };
Object.assign(ENGINE_LABELS, {
  fbtLoan: { notional: 'notional interest', gross: 'gross taxable value', grossDeduction: 'gross deduction',
    notionalDeduction: 'notional deduction', reduction: 'reduction' },
  fbtMealEntertainment: { registerPercent: (v) => `register percentage ${v.toFixed(2)}%` },
  fbtCarParking: { benefit: (v) => (v ? 'benefit arises' : 'no benefit arises'), gross: 'gross taxable value',
    contributionApplied: 'contributions applied', excess: 'excess contributions', average: 'average cost',
    annual: 'annual value', statutoryBenefit: 'total statutory benefit' },
  fbtProperty: BENEFIT_LABELS,
  fbtExpensePayment: BENEFIT_LABELS,
});
// The electric cars exemption cases: the car's facts and the verdict with the threshold it applied.
Object.assign(INPUTS, {
  fbtEvExemption: (e, y) => `${{ battery: 'Battery electric', 'fuel-cell': 'Hydrogen fuel cell electric', 'plug-in-hybrid': 'Plug-in hybrid' }[e.vehicle]}, `
    + `${e.currentEmployee ? 'current' : 'former or future'} employee, first held and used ${e.firstUsed}, first retail sale ${e.firstSale} `
    + `at ${dollars(e.lctValue)}${e.otherSupply ? ', LCT on another supply' : ''}`
    + `${e.hybrid ? `, ${e.hybrid.committed ? 'committed' : 'not committed'} before 1 April 2025, ${e.hybrid.newCommitment ? 'a' : 'no'} new commitment, `
      + `${e.hybrid.exemptBefore ? 'an' : 'no'} exempt benefit before 1 April 2025` : ''}; FBT year ending 31 March ${y.ended}`,
});
ENGINE_LABELS.fbtEvExemption = { exempt: (v) => (v ? 'exempt' : 'not exempt'), saleYear: (v) => `sale in ${v}`,
  threshold: (v) => (v === null ? 'after the FBT year' : `threshold ${dollars(v)}`) };
// The ASIC fees page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { asicFee: (x) => calculations.asicFeeInputsText(x) });
Object.assign(INPUTS, { atoPenaltiesInterest: (x) => calculations.atoPenaltiesInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { atoPenaltiesInterest: { gic: 'GIC', balance: 'balance owing', sic: 'SIC', penalty: 'penalty',
  interestPayable: 'interest payable' } });
Object.assign(ENGINE_LABELS, { asicFee: { amount: (v) => `fee ${dollars(v)}`, code: (v) => `ASIC code ${v}`, tier: (v) => v,
  firstMonthEnds: (v) => `first month ends ${longDay(v)}` } });

// The depreciation pools page's rows (its tests are with the page's other tests below).
const poolAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
Object.assign(INPUTS, Object.fromEntries(['lowValuePool', 'smallBusinessPool', 'capitalWorks']
  .map((name) => [name, (x) => calculations.poolInputsText(name, x, poolAud)])));
Object.assign(ENGINE_LABELS, {
  lowValuePool: { declineInValue: (v) => `decline in value ${dollars(v)}`, closingPoolBalance: (v) => `closing pool balance ${dollars(v)}`,
    assessableExcess: (v) => `assessable excess ${dollars(v)}` },
  smallBusinessPool: { deduction: (v) => `deduction ${dollars(v)}`, assessableIncome: (v) => `assessable income ${dollars(v)}`,
    closingPoolBalance: (v) => `closing pool balance ${dollars(v)}` },
  capitalWorks: { deduction: (v) => `deduction ${dollars(v)}` },
});

// The wine equalisation tax page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { wineEqualisationTax: (x) => calculations.wetInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { wineEqualisationTax: { wineTax: (v) => `wine tax ${dollars(v)}`, label1c: (v) => `label 1C ${dollars(v)}`,
  rebate: (v) => `producer rebate ${dollars(v)}`, label1d: (v) => `label 1D ${dollars(v)}` } });

// The rental property page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { rentalProperty: (x) => calculations.rentalInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { rentalProperty: { grossRent: (v) => `gross rent ${dollars(v)}`,
  totalDeductions: (v) => `total deductions ${dollars(v)}`, netRent: (v) => `net rent ${dollars(v)}` } });

// The FBT return page's rows: the return's totals for its call.
Object.assign(INPUTS, { fbtReturnTotals: (x) => calculations.fbtInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { fbtReturnTotals: { taxableAmount: 'fringe benefits taxable amount', payable: 'tax payable',
  due: 'payment due', credit: 'credit due' } });

// The R&D tax offset page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { rdTaxOffset: (x) => calculations.rdInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
// The blackhole expenditure page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { businessCapitalExpenditure: (x) => calculations.blackholeInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { businessCapitalExpenditure: { totalDeduction: 'deduction', deductibleExpenditure: 'deductible expenditure',
  remaining: 'left for later years' } });

Object.assign(ENGINE_LABELS, { rdTaxOffset: { taxOffset: 'R&D tax offset', refundableOffset: 'refundable',
  nonRefundableOffset: 'non-refundable', clawbackIncome: 'included in assessable income' } });

// The instant asset write-off page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { instantAssetWriteOff: (x) => calculations.iawoInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { instantAssetWriteOff: { taxablePurposeCost: 'taxable purpose proportion', deduction: 'deduction',
  written: (v) => (v ? 'written off' : 'not written off') } });

// The leave provisions page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { leaveProvisions: (x) => calculations.leaveInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { leaveProvisions: { total: 'total leave provisions', current: 'current', nonCurrent: 'non-current' } });

// The GST adjustments page's rows (its tests are with the page's other tests below): a worksheet and its input.
Object.assign(INPUTS, { gstAdjustment: (worksheet, x) => calculations.gstInputsText(worksheet, x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { gstAdjustment: { outcome: (v) => v, amount: (v) => dollars(v) } });
Object.assign(INPUTS, { agePension: (x) => calculations.agePensionInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { agePension: { rate: (v) => `rate ${dollars(Number(v))}`, max_rate: (v) => `maximum ${dollars(Number(v))}`,
  income_reduction: (v) => `income test reduction ${dollars(Number(v))}`, assets_reduction: (v) => `assets test reduction ${dollars(Number(v))}` } });
Object.assign(INPUTS, { helpToBuy: (x) => calculations.helpToBuyInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { helpToBuy: { contribution: (v) => `contribution ${dollars(Number(v))}`,
  eligible: (v) => (v ? 'eligible' : 'not eligible'), share_percentage_if_increased: (v) => `share at settlement ${v}%` } });
Object.assign(INPUTS, { homeGuarantee: (x) => calculations.homeGuaranteeInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { homeGuarantee: { loan_to_value_ratio: (v) => `loan-to-value ratio ${v}%`,
  eligible: (v) => (v ? 'eligible' : 'not eligible'), deposit: (v) => `deposit ${dollars(Number(v))}`,
  price_cap: (v) => `price cap ${dollars(Number(v))}` } });
Object.assign(INPUTS, { gstCorrection: (worksheet, x) => calculations.gstCorrectionsInputsText(worksheet, x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
// The GST corrections rows write a date without its weekday, as the page does.
const plainDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
Object.assign(ENGINE_LABELS, { gstCorrection: { may_correct: (v) => (v ? 'may be corrected' : 'may not be corrected'),
  debit_error_time_limit: (v) => `time limit ${plainDay(v)}`, claimable: (v) => (v ? 'claimable' : 'not claimable'),
  tax_invoice_needed: (v) => (v ? 'tax invoice needed' : 'no tax invoice needed'), entitlement_ends: (v) => `entitlement ends ${plainDay(v)}` } });

// The deferred tax page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { deferredTax: (x) => calculations.deferredTaxInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { deferredTax: { deferredTaxLiability: 'deferred tax liability', deferredTaxAsset: 'deferred tax asset',
  deferredTaxExpense: 'deferred tax expense', currentTax: 'current tax', incomeTaxExpense: 'income tax expense' } });

const s9Aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
Object.assign(INPUTS, { motorVehicleDuty: (x) => calculations.motorVehicleDutyInputsText(x, s9Aud),
  insuranceDuty: (x) => calculations.insuranceDutyInputsText(x, s9Aud), vicPropertyTaxes: (x) => calculations.vicPropertyInputsText(x, s9Aud) });
// The casual and overtime pay page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { casualOvertime: (x) => calculations.casualOvertimeInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { casualOvertime: { grossPay: 'gross pay', ote: 'ordinary time earnings', superGuarantee: 'super guarantee' } });
// The contractor against employee page's rows (its tests are with the page's other tests below).
Object.assign(INPUTS, { contractorEmployee: (x) => calculations.contractorInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { contractorEmployee: { employeeCost: 'employee cost', contractorSuperGuarantee: 'section 12(3) super guarantee',
  contractorCost: 'contractor cost', costDifference: 'difference', employeeTakeHome: 'employee take-home', contractorTakeHome: 'contractor take-home' } });
// The Payday Super cashflow page's rows (its tests are with the SGC page's below).
Object.assign(INPUTS, { paydayCashflow: (x) => calculations.cashflowInputsText(x, dollars) });
Object.assign(ENGINE_LABELS, { paydayCashflow: { quarterlyDue: (v) => `quarterly date ${longDay(v)}`, total: (v) => `quarter ${dollars(v)}`,
  peak: (v) => `peak ${dollars(v)}`, peakFrom: (v) => `peak from ${longDay(v)}`,
  averageDaysEarlier: (v) => `${v.toFixed(1)} days earlier on average` } });
// The trust streaming page's rows (its tests are with the page's other tests below): beneficiary n's figures are b<n>...
Object.assign(INPUTS, { trustStreaming: (x) => calculations.trustStreamingInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { trustStreaming: { netIncome: 'net income', trusteeAssessable: 'trustee assessed under s 99A',
  trusteeTax: 'trustee’s tax at 45%', trusteeTaxAfterOffset: 'trustee’s income tax after the offset (before the Medicare levy)',
  ...Object.fromEntries([1, 2, 3, 4].flatMap((n) => [['Division6', 'Division 6 share'], ['AttributableGain', 'attributable gain'],
    ['ExtraCapitalGain', 'extra capital gain'], ['AttributableFranked', 'attributable franked distribution'], ['FrankingCredit', 'franking credit'],
    ['Assessable', 'assessable']].map(([field, words]) => [`b${n}${field}`, `beneficiary ${n} ${words}`]))) } });
// The SMSF tax, trading stock, prepaid expenses and alcohol excise pages' rows (their tests are at the end of this file).
Object.assign(INPUTS, { smsfTax: (x) => calculations.smsfInputsText(x, (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })),
  tradingStock: (x) => calculations.tradingStockInputsText(x, (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })),
  prepayments: (x) => calculations.prepaymentsInputsText(x, (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })),
  alcoholExcise: (x) => calculations.alcoholInputsText(x, (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { smsfTax: { taxableIncome: 'taxable income', taxPayable: 'tax payable', amountDue: 'amount due or refundable' },
  tradingStock: { closingValue: 'closing value', assessableIncrease: 'assessable increase', deduction: 'deduction' },
  prepayments: { deductionNow: 'deduction in the expenditure year', deductionLater: 'deduction in later years' },
  alcoholExcise: { exciseDuty: 'excise duty', netDuty: 'net duty' } });
Object.assign(INPUTS, { gstFoodAmounts: (x) => calculations.gstFoodInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { gstFoodAmounts: { gst_free_sales: 'GST-free sales', other_sales: 'other sales', gst_free_purchases: 'GST-free purchases',
  other_purchases: 'other purchases', trading_stock_input_tax_credits: 'trading stock input tax credits' } });
Object.assign(INPUTS, { thinCapitalisationAmounts: (x) => calculations.thinCapitalisationInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { thinCapitalisationAmounts: { exempt: (v) => (v ? 'exempt' : 'not exempt'), debt_deductions: 'debt deductions',
  net_debt_deductions: 'net debt deductions', tax_ebitda: 'tax EBITDA', fixed_ratio_earnings_limit: 'fixed ratio earnings limit',
  gr_group_ebitda: 'GR group EBITDA', group_ratio_earnings_limit: 'group ratio earnings limit', third_party_earnings_limit: 'third party earnings limit',
  total_disallowed_amount: 'disallowed', allowed_debt_deductions: 'allowed', special_deduction: 'special deduction' } });
// The crypto CGT page's rows (its tests are at the end of this file).
Object.assign(INPUTS, { cryptoCgt: (x) => calculations.cryptoCgtInputsText(x, (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { cryptoCgt: { totalCapitalGains: 'total capital gains', capitalLosses: 'capital losses', discount: 'discount',
  netCapitalGain: 'net capital gain', netCapitalLoss: 'net capital loss', carriedForward: 'net capital losses carried forward' } });
Object.assign(INPUTS, { debtForgivenessAmounts: (x) => calculations.debtForgivenessInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { debtForgivenessAmounts: { gross_forgiven_amount: 'gross forgiven amount', brought_to_account: 'brought to account',
  forgone_by_creditors: 'forgone by creditors', total_net_forgiven_amount: 'total net forgiven amount', tax_losses_reduced: 'tax losses reduced',
  net_capital_losses_reduced: 'net capital losses reduced', expenditure_reduced: 'expenditure reduced', cost_bases_reduced: 'cost bases reduced',
  unapplied_net_forgiven_amount: 'left over' } });
Object.assign(INPUTS, { bookToTaxAmounts: (x) => calculations.bookToTaxInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { bookToTaxAmounts: { permanent_additions: 'permanent additions',
  permanent_subtractions: 'permanent subtractions',
  temporary_additions: 'temporary additions',
  temporary_subtractions: 'temporary subtractions',
  net_income_before_tax_losses: 'net income before tax losses',
  excess_deductions: 'excess deductions',
  net_exempt_income_left: 'net exempt income left',
  tax_losses_against_exempt_income: 'losses against net exempt income',
  taxable_income: 'taxable income',
  tax_loss_for_year: 'tax loss for the year',
  closing_tax_losses: 'losses carried forward',
  net_taxable_temporary_difference_change: 'temporary difference change' } });
Object.assign(INPUTS, { touristRefundAmounts: (x) => calculations.touristRefundInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { touristRefundAmounts: { eligible: (v) => (v ? 'eligible' : 'not eligible'), qualifying_price: 'qualifying price',
  gst_refund: 'GST refund', wine_tax_refund: 'wine tax refund', total_refund: 'total refund' } });
const audText = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
Object.assign(INPUTS, { deferredRevenueAmounts: (x) => calculations.deferredRevenueInputsText(x, audText),
  impairmentTestAmounts: (x) => calculations.impairmentTestInputsText(x, audText) });
Object.assign(ENGINE_LABELS, { deferredRevenueAmounts: { revenue_recognised: 'revenue recognised to date', contract_liability: 'contract liability',
  contract_asset: 'contract asset', receivable: 'receivable' },
impairmentTestAmounts: { impairment_loss: 'impairment loss', recoverable_amount: 'recoverable amount', goodwill_impairment: 'goodwill impairment',
  other_assets_impairment: 'other assets impairment', unallocated: 'loss left once every asset is at its floor' } });

// The consolidation eliminations page's rows (its tests are at the end of this file).
Object.assign(INPUTS, { consolidationAmounts: (x) => calculations.consolidationInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { consolidationAmounts: { goodwill: 'goodwill', consolidated_profit: 'consolidated profit',
  profit_attributable_to_owners: 'owners’ share of profit', profit_attributable_to_non_controlling_interests: 'non-controlling interests’ share of profit',
  non_controlling_interests: 'non-controlling interests', equity_attributable_to_owners: 'owners’ equity', total_assets: 'total assets',
  total_liabilities: 'total liabilities' } });
// The payroll tax grouping page's rows (its tests are at the end of this file).
const ptgAud = (/** @type {string} */ v) => Number(v).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
Object.assign(INPUTS, { payrollGroupAmounts: (x) => calculations.payrollGroupInputsText(x, (value) => value.toLocaleString('en-AU',
  { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { payrollGroupAmounts: { group: (v) => `group ${v}`, australian_deduction: (v) => `deduction on Australian wages ${ptgAud(v)}`,
  group_deduction: (v) => `group deduction ${ptgAud(v)}`, dge_deduction: (v) => `designated group employer’s deduction ${ptgAud(v)}`,
  excess_deduction: (v) => `excess ${ptgAud(v)}`, top_bracket_deduction: (v) => `top bracket deduction ${ptgAud(v)}`,
  taxable_wages: (v) => `taxable wages ${ptgAud(v)}`, australian_wages: (v) => `Australian wages ${ptgAud(v)}` } });
const tofaAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
Object.assign(INPUTS, { cgtRolloverAmounts: (x) => calculations.cgtRolloverInputsText(x,
  (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })) });
Object.assign(ENGINE_LABELS, { cgtRolloverAmounts: { cost_base: 'cost base', reduced_cost_base: 'reduced cost base',
  disregarded_capital_gain: 'disregarded capital gain', disregarded_capital_loss: 'disregarded capital loss',
  capital_gain: 'capital gain', remaining_capital_gain: 'remaining capital gain', amount_incurred: 'amount incurred',
  capital_gain_at_period_end: 'capital gain at period end', shares_cost_base: 'shares cost base',
  shares_reduced_cost_base: 'shares reduced cost base', cost_base_per_share: 'cost base per share',
  reduced_cost_base_per_share: 'reduced cost base per share' } });
Object.assign(INPUTS, { tofaAmounts: (x) => calculations.tofaInputsText(x, tofaAud),
  smsfMemberAllocationAmounts: (x) => calculations.smsfMemberAllocationInputsText(x, tofaAud) });
Object.assign(ENGINE_LABELS, { tofaAmounts: { provided: 'provided', received: 'received', overall_gain_or_loss: 'overall gain or loss',
  first_income_year_amount: 'first income year', rate_of_return_per_interval: (v) => `rate of return ${v} per interval`,
  division_230_applies: (v) => (v ? 'Division 230 applies' : 'Division 230 does not apply') },
smsfMemberAllocationAmounts: { net_earnings: 'net earnings', income_tax: 'income tax', contributions_tax: 'contributions tax',
  earnings_tax: 'earnings tax', opening_balances: 'opening balances', closing_balances: 'closing balances' } });
Object.assign(INPUTS, { payrollMonthlyAmounts: (x) => calculations.payrollMonthlyInputsText(x, tofaAud) });
Object.assign(ENGINE_LABELS, { payrollMonthlyAmounts: {
  annualised_wages: (v) => `annualised wages ${ptgAud(v)}`, clause_5_amount: (v) => `clause 5 cap ${ptgAud(v)}`,
  primary_periodic_threshold: (v) => `primary levy threshold ${ptgAud(v)}`, additional_periodic_threshold: (v) => `additional levy threshold ${ptgAud(v)}`,
  deduction: (v) => `deduction ${ptgAud(v)}`, taxable_amount: (v) => `taxable amount ${ptgAud(v)}`,
  annual_payroll_tax: (v) => `annual payroll tax ${ptgAud(v)}`, tax_at_lower_rate: (v) => `lower-bracket tax ${ptgAud(v)}`,
  tax_at_higher_rate: (v) => `higher-bracket tax ${ptgAud(v)}`, payroll_tax: (v) => `payroll tax ${ptgAud(v)}`,
  mental_health_and_wellbeing_surcharge: (v) => `mental health surcharge ${ptgAud(v)}`,
  covid_19_debt_temporary_surcharge: (v) => `COVID-19 debt surcharge ${ptgAud(v)}`,
  mental_health_levy_primary: (v) => `primary mental health levy ${ptgAud(v)}`,
  mental_health_levy_additional: (v) => `additional mental health levy ${ptgAud(v)}`,
  total: (v) => `total payable ${ptgAud(v)}` } });
Object.assign(INPUTS, { payrollReconcileAmounts: (x) => calculations.payrollReconcileInputsText(x, tofaAud) });
Object.assign(ENGINE_LABELS, { payrollReconcileAmounts: {
  australian_deduction: (v) => `deduction on Australian wages ${tofaAud(Number(v))}`,
  deduction: (v) => `jurisdiction deduction ${tofaAud(Number(v))}`,
  taxable_amount: (v) => `taxable amount ${tofaAud(Number(v))}`,
  payroll_tax: (v) => `payroll tax ${tofaAud(Number(v))}`,
  mental_health_and_wellbeing_surcharge: (v) => `mental health surcharge ${tofaAud(Number(v))}`,
  covid_19_debt_temporary_surcharge: (v) => `COVID-19 debt surcharge ${tofaAud(Number(v))}`,
  tax_at_lower_rate: (v) => `lower-rate tax ${tofaAud(Number(v))}`,
  tax_at_higher_rate: (v) => `higher-rate tax ${tofaAud(Number(v))}`,
  mental_health_levy_primary: (v) => `primary levy ${tofaAud(Number(v))}`,
  mental_health_levy_additional: (v) => `additional levy ${tofaAud(Number(v))}`,
  total: (v) => `annual liability ${tofaAud(Number(v))}`,
  periodic_tax: (v) => `periodic tax ${tofaAud(Number(v))}`,
  adjustment_payable: (v) => `adjustment payable ${tofaAud(Number(v))}`,
  adjustment_refund: (v) => `adjustment refund ${tofaAud(Number(v))}`,
  annual_levy_amount: (v) => `annual levy ${tofaAud(Number(v))}`,
  periodic_levy: (v) => `periodic levy ${tofaAud(Number(v))}`,
  levy_adjustment_payable: (v) => `levy payable ${tofaAud(Number(v))}`,
  levy_adjustment_refund: (v) => `levy refund ${tofaAud(Number(v))}`,
} });
Object.assign(INPUTS, { endorsementReview: calculations.endorsementInputsText, identifierCheck: (number, kind) => calculations.identifierInputsText(kind, number) });
Object.assign(ENGINE_LABELS, { endorsementReview: { status: (v) => `status ${v.replaceAll('_', ' ')}` },
  identifierCheck: { result: (v) => v.replaceAll('_', ' '), formatted: (v) => (v === null ? 'not formatted' : `formatted ${v}`) } });

for (const [page, { function: name, peer, rows }] of Object.entries(shownCases)) {
  if (peer) {
    test(`${page} official comparison states what this calculator returns`, () => {
      assert.match(peer.url, /^https:\/\/(moneysmart\.gov\.au|www\.business\.qld\.gov\.au)\//);
      assert.match(peer.checked, /^\d{1,2} [A-Z][a-z]+ \d{4}$/);
      assert.equal((PEER_INPUTS[name] ?? INPUTS[name])(...peer.call), peer.input);
      assertShown(calculations[name](...peer.call), peer);
      assertPeerReading(name, peer, calculations[name](...peer.call));
    });
  }
  for (const row of rows) {
    test(`${page} boundary case returns what its page shows: ${row.case}`, () => {
      // A row may name another engine of the same calculator.
      const engine = row.function ?? name;
      assert.equal(INPUTS[engine](...row.call), row.input);
      if (row.refused) {
        assert.throws(() => calculations[engine](...engineArgs(engine, row.call)), { message: row.refused });
        // A refusal opening with a name the call gives (an entity's, say) keeps its capital.
        const named = [...JSON.stringify(row.call).matchAll(/"name":"([^"]+)"/g)].some(([, n]) => row.refused.startsWith(n));
        assert.equal(row.output, `Refused: ${named ? row.refused[0] : row.refused[0].toLowerCase()}${row.refused.slice(1, -1)}`);
        return;
      }
      // An assertion, not the engine's own throw, so a boundary the engine wrongly refuses fails as a test.
      let shown;
      assert.doesNotThrow(() => { shown = calculations[engine](...engineArgs(engine, row.call)); }, row.case);
      assertShown(shown, row, { ...LABELS, ...ENGINE_LABELS[engine] });
    });
  }
}

// The published fixtures of the div7a-loan-review rule in ryanduguid/australian-accounting at
// 3d48f51d40350bee627eb8194a4406b800e2f8d7, packages/div7a-loan-review/evaluation/div7a_myr/
// expected_results.json: the 3 hand-worked scenarios, ROUND_HALF_UP to cents.
for (const [id, balance, rate, term, required] of [
  ['myr_met_exact', '100000.00', '8.77', '5', 25556.00],
  ['myr_short_by_1000', '250000.00', '8.27', '7', 48462.41],
  ['rising_benchmark', '48500.00', '8.77', '3', 19081.67],
]) {
  test(`Division 7A repayment matches the div7a-loan-review fixture ${id}`, () => {
    assert.equal(div7aMinimumRepayment(balance, rate, term).repayment, required);
  });
}

// ATO, 'Loans by private companies', read 13 November 2026 ('Last updated 2 July 2026'):
// https://www.ato.gov.au/businesses-and-organisations/corporate-tax-measures-and-assurance/private-company-benefits-division-7a-dividends/in-detail/division-7a-loans
// 2015: '55,000 × 0.0595 = 3272.5' ... '3272.5 ÷ 0.332742732 = 9835 (when rounded to the closest dollar)'.
// 2016: '50,430 × 0.0545 = 2748.435' ... '2748.435 ÷ 0.27268843 = $10,079 (when rounded to the closest dollar)'.
test('Division 7A repayment agrees with the ATO worked examples', () => {
  for (const [balance, rate, term, step1, dollarsShown] of [['55000', '5.95', '7', 3272.5, 9835], ['50430', '5.45', '6', 2748.44, 10079]]) {
    const result = div7aMinimumRepayment(balance, rate, term);
    assert.equal(result.interest, step1);
    assert.equal(Math.round(result.repayment), dollarsShown);
    assert.equal(Math.round((result.interest + result.principal) * 100), Math.round(result.repayment * 100));
  }
});

test('Division 7A repayment takes a remaining term of 1 to 25 whole years and a positive rate', () => {
  assert.deepEqual(div7aMinimumRepayment('1000', '8.77', '25'), { repayment: 99.92, interest: 87.7, principal: 12.22 });
  for (const term of ['0', '26', '2.5']) {
    assert.throws(() => div7aMinimumRepayment('1000', '8.77', term), { message: 'Enter a whole number between 1 and 25.' });
  }
  assert.throws(() => div7aMinimumRepayment('1000', '0', '7'), { message: 'Enter an amount between 0.01 and 100.' });
});

// The year selector offers only the years the site's rate table holds, at its rates.
test('Division 7A years and rates are the rate table rows, newest first', () => {
  const table = readFileSync(new URL('../rates/div7a-benchmark-rate/div7a-benchmark-rates.csv', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).slice(1).map((line) => line.split(',').slice(0, 2)).reverse();
  const html = readFileSync(new URL('../_includes/calculators/div7a.html', import.meta.url), 'utf8');
  const options = [...html.matchAll(/<option value="([^"]+)" data-rate="([^"]+)">([^<]+)<\/option>/g)]
    .map(([, year, rate, label]) => (assert.equal(label, `${year} (${rate}%)`), [year, rate]));
  assert.equal(options.length, (html.match(/<option\b/g) ?? []).length);
  assert.deepEqual(options, table);
});

// Each jurisdiction's radio carries exactly its rows of the rate table, in the table's order.
test('transfer duty and foreign surcharge radios carry the rate table rows for all 8 jurisdictions', () => {
  for (const page of ['transfer-duty', 'foreign-surcharge']) {
    const html = calculatorInclude(page);
    const radios = [...html.matchAll(/<input type="radio" name="jurisdiction" value="([^"]+)" data-name="([^"]+)" data-scale="([^"]+)"(?: checked)? \/> ([^<]+)<\/label>/g)]
      .map(([, code, name, scale, label]) => (assert.equal(label, name), assert.equal(PLACES[code], name),
        [code, scale.split(';').map((row) => row.split(','))]));
    assert.equal(radios.length, (html.match(/name="jurisdiction"/g) ?? []).length);
    assert.equal((html.match(/name="jurisdiction"[^>]* checked /g) ?? []).length, 1);
    assert.deepEqual(Object.fromEntries(radios), transferDutyScales);
    assert.deepEqual(radios.map(([code]) => code), Object.keys(PLACES));
  }
});

// Worked by hand from the scales read on 15 November 2026: at the top of a band the lower band
// applies, so WA $725,000 is $11,115 + 3,650 x $4.75 and NSW $103,000 is $525 + 650 x $1.75.
test('transfer duty at the top of a band uses that band and rejects a broken table', () => {
  assert.equal(transferDuty('725000', transferDutyScales['AU-WA']).duty, 28452.5);
  assert.equal(transferDuty('725001', transferDutyScales['AU-WA']).duty, 28458.15);
  assert.equal(transferDuty('103000', transferDutyScales['AU-NSW']).duty, 1662.5);
  // NT: (0.06571441 x 525^2) + 15 x 525 = 25,987.53425625, then 4.95% of the whole value.
  assert.equal(transferDuty('525000', transferDutyScales['AU-NT']).duty, 25987.53);
  assert.equal(transferDuty('525001', transferDutyScales['AU-NT']).duty, 25987.55);
  // Duties Act 2000 (Vic) s 28(1), read 24 November 2026: to the nearest whole dollar, 50 cents down.
  // $350 + 2.4% of $1 is $350.024, so $350; 1.4% of $25 is $0.35, so nil; 1.4% of $50 is $0.70, so $1.
  assert.equal(transferDuty('25001', transferDutyScales['AU-VIC']).duty, 350);
  assert.equal(transferDuty('25', transferDutyScales['AU-VIC']).duty, 0);
  assert.equal(transferDuty('50', transferDutyScales['AU-VIC']).duty, 1);
  // 1.4% of $2,125 is $29.75, up to $30; 1.4% of $2,175 is $30.45, down to $30; 1.4% of $2,250 is
  // exactly $31.50, which s 28(1) takes down to $31.
  assert.equal(transferDuty('2125', transferDutyScales['AU-VIC']).duty, 30);
  assert.equal(transferDuty('2175', transferDutyScales['AU-VIC']).duty, 30);
  assert.equal(transferDuty('2250', transferDutyScales['AU-VIC']).duty, 31);
  // 1.4% of $393 is $5.502: over 50 cents, so $6, though it is $5.50 to the cent.
  assert.equal(transferDuty('393', transferDutyScales['AU-VIC']).duty, 6);
  // 5.5% of $960,010 is $52,800.55, to $52,801; the premium band's $110,000 + 6.5% of $10 is $110,000.65, to $110,001.
  assert.equal(transferDuty('960010', transferDutyScales['AU-VIC']).duty, 52801);
  assert.equal(transferDuty('2000010', transferDutyScales['AU-VIC']).duty, 110001);
  assert.throws(() => transferDuty('0', transferDutyScales['AU-NSW']), { message: 'Enter a whole number between 1 and 1000000000.' });
  const nsw = transferDutyScales['AU-NSW'];
  for (const broken of [[], nsw.slice(1), nsw.slice(0, -1), [...nsw.slice(0, 2), ...nsw.slice(3)],
    nsw.map((row, index) => (index ? row : [...row.slice(0, 4), 'per-cent']))]) {
    assert.throws(() => transferDuty('1000', broken), { message: 'This jurisdiction’s rate table is not usable.' });
  }
  // A band ending part way through a dollar, or at or below where it starts, is refused even
  // for a value in a band that is still well formed.
  for (const broken of [[['0', '1000.5', '0', '1', 'excess'], ['1000.5', '', '10', '2', 'excess']],
    [['0', '1000', '0', '1', 'excess'], ['1000', '1000', '10', '2', 'excess'], ['1000', '', '10', '3', 'excess']],
    [['0', '5000', '0', '1', 'excess'], ['5000', '3000', '50', '2', 'excess'], ['3000', '', '10', '3', 'excess']]]) {
    for (const value of ['500', '2000', '9000']) {
      assert.throws(() => transferDuty(value, broken), { message: 'This jurisdiction’s rate table is not usable.' },
        `${JSON.stringify(broken)} ${value}`);
    }
  }
});

// First home buyers, from the sources read on 16 November 2026. New South Wales: the NSW
// Government's 2026-27 reduced rate table ($850,000 to $990,000) and Revenue NSW's First Home
// Buyers Assistance calculator (the rest), which rounds the concession to the cent, so
// $38,991.065 gives $38,991.06, and keeps the $20 minimum. Queensland: the Queensland Revenue
// Office's examples. The other figures are worked by hand in the comments.
test('first home buyer duty matches the revenue offices’ figures either side of each threshold', () => {
  const duty = (value, place, home = 'established') => firstHomeDuty(value, transferDutyScales[place], place, home);
  for (const [value, expected] of [['800000', 0], ['850000', 9796.75], ['900000', 19593.5], ['950000', 29390.25],
    ['990000', 37227.65], ['999000', 38991.06], ['997000', 38599.19], ['800001', 20], ['850050', 9808.8],
    ['999999', 39186.85], ['1000000', 39187]]) {
    assert.equal(duty(value, 'AU-NSW').duty, expected, value);
    assert.equal(duty(value, 'AU-NSW', 'new').duty, expected, value);
  }
  // By hand: $709,999 is the home concession rate's $10,150 + 1,700 x $4.50 less $17,350, and
  // $710,000 the same $17,800 less $15,615; from $800,000 only the home concession rate applies.
  for (const [value, expected] of [['650000', 0], ['700000', 0], ['709999', 450], ['710000', 2185], ['730000', 6555],
    ['799999', 20115], ['800000', 21850], ['850000', 24100]]) {
    assert.equal(duty(value, 'AU-QLD').duty, expected, value);
  }
  // By hand: Victoria's general duty on $600,001 is $31,070.06, $31,070 to the dollar (s 28(1)), times
  // $1 / $150,000, and on $700,000 $37,070 times 100,000 / 150,000. Western Australia: $16.15 for each $100, or part.
  for (const [value, expected] of [['600000', 0], ['600001', 0.21], ['700000', 24713.33], ['750000', 40070], ['750001', 40070]]) {
    assert.equal(duty(value, 'AU-VIC').duty, expected, value);
  }
  for (const [value, expected] of [['600000', 0], ['600001', 16.15], ['700000', 16150], ['800000', 32300], ['800001', 32320.65]]) {
    assert.equal(duty(value, 'AU-WA').duty, expected, value);
  }
  for (const [place, home] of [['AU-QLD', 'new'], ['AU-SA', 'new'], ['AU-ACT', 'established'], ['AU-ACT', 'new']]) {
    assert.deepEqual(duty('3000000', place, home), { duty: 0, general: transferDuty('3000000', transferDutyScales[place]).duty,
      concession: true }, place);
  }
  for (const [place, home] of [['AU-SA', 'established'], ['AU-TAS', 'established'], ['AU-TAS', 'new'], ['AU-NT', 'new']]) {
    const general = transferDuty('500000', transferDutyScales[place]).duty;
    assert.deepEqual(duty('500000', place, home), { duty: general, general, concession: false }, place);
  }
  assert.throws(() => duty('500000', 'AU-NSW', 'vacant'), { message: 'Choose an established or a new home.' });
  assert.throws(() => firstHomeDuty('500000', transferDutyScales['AU-NSW'], 'NSW', 'new'), { message: 'Choose a state or territory.' });
  assert.throws(() => duty('500000.50', 'AU-NSW'), { message: 'Enter a whole number between 1 and 1000000000.' });
});

// The FBT car form passes the checked option's gross-up type and the form's days and FBT rate;
// the FBT car test below binds those, and each option's published rate, to this row of the table.
const fbtRow = readFileSync(new URL('../rates/fbt-rate/fbt-rates.csv', import.meta.url), 'utf8')
  .trim().split(/\r?\n/).map((line) => line.split(',')).find(([ending]) => ending === '2027-03-31');
const fbtDays = String((Date.parse(fbtRow[0]) - Date.parse(`${Number(fbtRow[0].slice(0, 4)) - 1}${fbtRow[0].slice(4)}`)) / 86400000);
const fbtYear = { 1: { days: fbtDays, type: '1', fbtRate: fbtRow[1] }, 2: { days: fbtDays, type: '2', fbtRate: fbtRow[1] } };
// ATO, 'Fringe benefits tax – a guide for employers', chapter 7 (current document 22 November 2024),
// read 15 November 2026: https://www.ato.gov.au/law/view/document?docid=SAV/FBTGEMP/00008
// Example 28: '$60,000 × 0.2 = $12,000', '2,184,000 ÷ 365 = $5,983', '$5,983 - $1,000 = $4,983'.
// Example 31: '$19,580 × 25% = $4,895', '$4, 895 - $2,000 = $2,895 (taxable value)'.
// Example 23: a $39,000 car 'may be reduced by $13,000', and $4,000 of later accessories join the base value.
const fbtInputs = (fields) => ({ method: 'statutory', cost: '0', accessories: '0', reduced: false, days: '365',
  costs: '0', businessUse: '0', contribution: '0', ...fields });
test('FBT car values agree with the ATO guide’s worked examples', () => {
  const example28 = calculations.fbtCar(fbtInputs({ cost: '60000', days: '182', contribution: '1000' }), fbtYear[1]);
  // The guide leaves out the cents of $5,983.56 at step 4.
  assert.equal(Math.trunc(example28.statutory + 1000), 5983);
  assert.equal(Math.trunc(example28.taxableValue), 4983);
  const example31 = fbtInputs({ method: 'operating', cost: '100000', costs: '19580', businessUse: '75', contribution: '2000' });
  assert.equal(calculations.fbtCar(example31, fbtYear[1]).taxableValue, 2895);
  const example23 = calculations.fbtCar(fbtInputs({ cost: '39000', accessories: '4000', reduced: true }), fbtYear[1]);
  assert.equal(example23.baseValue, 39000 - 13000 + 4000);
});

// Worked by hand from FBTAA s 5B(1B): $4,983.56 × 0.57 ÷ 0.27401 = $10,366.8803..., so $10,366.88,
// and 47% of the exact amount is $4,872.4337..., so $4,872.43 (2.0802 would give $10,366.80 and
// $4,872.40). An operating cost of 1 cent at 50% business use is exactly half a cent, so 1 cent.
test('FBT car values round half up; the gross-up and FBT follow s 5B(1B) and (1C) exactly', () => {
  const opening = calculations.fbtCar(fbtInputs({ cost: '60000', days: '182', contribution: '1000' }), fbtYear[1]);
  assert.deepEqual([opening.grossedUp, opening.fbt], [10366.88, 4872.43]);
  const half = calculations.fbtCar(fbtInputs({ method: 'operating', cost: '1000', costs: '0.01', businessUse: '50' }), fbtYear[1]);
  assert.deepEqual([half.operating, half.taxableValue], [0.01, 0.01]);
  assert.equal(calculations.fbtCar(fbtInputs({ cost: '0.01', reduced: true }), fbtYear[1]).baseValue, 0.01);
});

// Cent boundaries, each the same as australian-accounting's fbt command (reviewed in #761) gives
// on its main at e1f5bee9. The smallest taxable values whose cent the 4-place rates get wrong:
// $2.93 of Type 1 is 293 × 570 ÷ 274.01 = 609.503 cents, so $6.10 (2.0802 gives 609.499, $6.09),
// FBT 286.467 cents, $2.86; $12.50 of Type 2 is 1,250 × 100 ÷ 53 = 2,358.491 cents, so $23.58
// (1.8868 gives exactly 2,358.5, $23.59), FBT 1,108.491 cents, $11.08 ($11.09 from $23.59).
// $2,895.00 of Type 2 is 546,226.4 cents and FBT 256,726.4 cents, where 1.8868 gives $5,462.29.
test('FBT car grosses up by the s 5B formulas at cent boundaries, not the 4-place rates', () => {
  const value = (cents, type) => calculations.fbtCar(fbtInputs({ method: 'operating', cost: '100000', costs: cents,
    businessUse: '0' }), fbtYear[type]);
  const pair = (r) => [r.grossedUp, r.fbt];
  assert.deepEqual(pair(value('2.93', '1')), [6.1, 2.86]);
  assert.deepEqual(pair(value('12.50', '2')), [23.58, 11.08]);
  assert.deepEqual(pair(value('2895', '2')), [5462.26, 2567.26]);
  assert.throws(() => calculations.fbtCar(fbtInputs({}), { ...fbtYear[1], type: '3' }), { message: 'Choose a gross-up type.' });
});

test('FBT car refuses an unknown method, a missing answer and out-of-range figures', () => {
  assert.throws(() => calculations.fbtCar(fbtInputs({ method: 'logbook' }), fbtYear[1]), { message: 'Choose a valuation method.' });
  assert.throws(() => calculations.fbtCar(fbtInputs({ reduced: 'yes' }), fbtYear[1]), { message: 'Say whether the car was held for 4 years.' });
  assert.throws(() => calculations.fbtCar(fbtInputs({ method: 'operating', businessUse: '100.01' }), fbtYear[1]),
    { message: 'Enter an amount between 0 and 100.' });
  assert.throws(() => calculations.fbtCar(fbtInputs({ days: '1.5' }), fbtYear[1]), { message: 'Enter a whole number between 0 and 365.' });
  // Nil operating costs would give nil FBT under the operating cost method.
  assert.throws(() => calculations.fbtCar(fbtInputs({ method: 'operating', cost: '60000', businessUse: '20' }), fbtYear[1]),
    { message: 'Enter the car’s operating costs for the year to use the operating cost method.' });
  assert.equal(calculations.fbtCar(fbtInputs({ days: '366' }), { ...fbtYear[1], days: '366' }).statutory, 0);
});

// The form's gross-up options, days and FBT rate are the rate table's row for the year ending 31 March 2027.
test('FBT car rates are the rate table row for the FBT year ending 31 March 2027', () => {
  const html = readFileSync(new URL('../_includes/calculators/fbt-car.html', import.meta.url), 'utf8');
  const options = [...html.matchAll(/<input type="radio" name="type" value="(\d)" data-gross-up="([^"]+)"/g)];
  assert.deepEqual(options.map(([, type, rate]) => [type, rate]), [['1', fbtRow[2]], ['2', fbtRow[3]]]);
  assert.ok(html.includes(`data-year-days="${fbtDays}" data-fbt-rate="${fbtRow[1]}"`));
  assert.equal(fbtDays, '365');
});

// ATO, 'Fringe benefits tax return 2026' (NAT 1067), item 14, read 15 November 2026: 'Calculated
// fringe benefits taxable amounts (whole dollars only)', and the benefits table 'WHOLE DOLLARS ONLY'.
// The calculator keeps cents, so the page must say a return can differ.
test('FBT car page says the FBT return takes whole dollars', () => {
  const html = readFileSync(new URL('../_includes/calculators/fbt-car.html', import.meta.url), 'utf8');
  assert.match(html, /FBT return for the year ending 31 March 2026, read 15 November 2026, asks for whole dollars/);
});

// ATO, chapter 7 of the guide for employers, read 15 November 2026: 'This guide is being reviewed as a
// result of a recent court decision', naming SEPL Pty Ltd as trustee of the SFT Trust v Commissioner
// of Taxation [2026] FCAFC 36, judgment date 27 March 2026 in the decision impact statement.
test('FBT car page dates the review of the ATO guide chapter it applies', () => {
  const html = readFileSync(new URL('../_includes/calculators/fbt-car.html', import.meta.url), 'utf8');
  assert.match(html, /On 15 November 2026 chapter 7 of the ATO’s guide said it was being reviewed after the Full Federal Court’s decision of 27 March 2026 in SEPL Pty Ltd as trustee of the SFT Trust v Commissioner of Taxation \[2026\] FCAFC 36/);
});

// The electric cars exemption: Fringe Benefits Tax Assessment Act 1986 s 8A (Compilation No. 97, 1 July 2026)
// and the Treasury Laws Amendment (Electric Car Discount) Act 2022 as made, Schedule 1 item 7(2) and Schedule 2
// item 5, read 19 November 2026 at https://www.legislation.gov.au/C2004A03280/latest/text and
// https://www.legislation.gov.au/C2022A00086/asmade/text. The ATO's 'Electric cars exemption' (last updated
// 1 April 2026) and 'FBT on plug-in hybrid electric vehicles' (last updated 14 March 2025), read the same day,
// give the worked examples: Shelly's car first used on 1 April 2022 is not exempt; John's, held from 15 June 2022
// and first used on 5 July 2022, is; GHI Co's $85,000 car was above 2022-23's threshold; Simon's plug-in hybrid
// lease from 1 April 2024 to 31 March 2027 stays exempt; Tony's break in the novation is a new commitment.
// The boundary cases' Cleancut example is a published FBT worked example (¶3-045, reviewed 30 June 2026): a $72,000
// car before GST, $79,200 with it, first held and used on 1 July 2025, under 2025-26's $91,387 threshold, is exempt.
const evFacts = (fields) => ({ vehicle: 'battery', currentEmployee: true, firstUsed: '2026-04-01', firstSale: '2026-04-01',
  lctValue: '60000', otherSupply: false, ...fields });
const evYear = { ended: '2027' };
const unmet = (r) => r.conditions.filter((c) => !c.met).map((c) => c.condition);
test('the electric cars exemption names each condition and fails on any one of them', () => {
  const cleancut = calculations.fbtEvExemption(evFacts({}), evYear);
  assert.deepEqual(cleancut.conditions.map((c) => c.condition),
    ['current-employee', 'zero-or-low-emissions', 'first-held-and-used', 'first-sale', 'other-supply']);
  assert.equal(cleancut.exempt, true);
  assert.equal(calculations.fbtEvExemption(evFacts({ vehicle: 'fuel-cell' }), evYear).exempt, true);
  assert.deepEqual(unmet(calculations.fbtEvExemption(evFacts({ currentEmployee: false }), evYear)), ['current-employee']);
  assert.deepEqual(unmet(calculations.fbtEvExemption(evFacts({ otherSupply: true }), evYear)), ['other-supply']);
  // Schedule 1 item 7(2): the earliest time a person both held and used the car is at or after the start of 1 July 2022.
  assert.deepEqual(unmet(calculations.fbtEvExemption(evFacts({ firstUsed: '2022-06-30', firstSale: '2022-06-30' }), evYear)),
    ['first-held-and-used']);
  assert.equal(calculations.fbtEvExemption(evFacts({ firstUsed: '2022-07-01', firstSale: '2022-06-30' }), evYear).exempt, true);
  const all = calculations.fbtEvExemption(evFacts({ currentEmployee: false, firstUsed: '2022-01-01', firstSale: '2022-01-01',
    lctValue: '90000', otherSupply: true }), evYear);
  assert.deepEqual(unmet(all), ['current-employee', 'first-held-and-used', 'first-sale', 'other-supply']);
});

test('the electric cars exemption takes a plug-in hybrid only under Schedule 2 item 5(2)', () => {
  const hybrid = (committed, newCommitment, exemptBefore) => calculations.fbtEvExemption(evFacts({ vehicle: 'plug-in-hybrid',
    firstUsed: '2024-06-01', firstSale: '2024-06-01', hybrid: { committed, newCommitment, exemptBefore } }), evYear);
  assert.deepEqual(hybrid(true, false, true).conditions.map((c) => c.condition), ['current-employee', 'hybrid-committed',
    'hybrid-no-new-commitment', 'hybrid-exempt-before', 'first-held-and-used', 'first-sale', 'other-supply']);
  assert.equal(hybrid(true, false, true).exempt, true);
  assert.deepEqual(unmet(hybrid(false, false, true)), ['hybrid-committed']);
  assert.deepEqual(unmet(hybrid(true, true, true)), ['hybrid-no-new-commitment']);
  assert.deepEqual(unmet(hybrid(true, false, false)), ['hybrid-exempt-before']);
});

// The ATO's 'Luxury car tax rate and thresholds' (last updated 1 June 2026), read 19 November 2026:
// https://www.ato.gov.au/tax-rates-and-codes/luxury-car-tax-rate-and-thresholds, fuel-efficient vehicles.
test('the fuel-efficient threshold is the ATO table’s for the financial year of the first retail sale', () => {
  assert.deepEqual(Object.entries(FUEL_EFFICIENT_THRESHOLDS), [['2012-13', 75375], ['2013-14', 75375], ['2014-15', 75375],
    ['2015-16', 75375], ['2016-17', 75526], ['2017-18', 75526], ['2018-19', 75526], ['2019-20', 75526], ['2020-21', 77565],
    ['2021-22', 79659], ['2022-23', 84916], ['2023-24', 89332], ['2024-25', 91387], ['2025-26', 91387], ['2026-27', 91661]]);
  // A sale on 30 June falls in the year ending then; one on 1 July, in the next.
  assert.equal(calculations.fbtEvExemption(evFacts({ firstUsed: '2025-06-30', firstSale: '2025-06-30' }), evYear).saleYear, '2024-25');
  assert.equal(calculations.fbtEvExemption(evFacts({ firstSale: '2026-07-01' }), evYear).threshold, 91661);
  assert.equal(calculations.fbtEvExemption(evFacts({ firstSale: '2012-07-01', firstUsed: '2022-07-01' }), evYear).threshold, 75375);
  // LCT Act s 25-1(1): luxury car tax falls on a value above the threshold, so the threshold itself pays none.
  assert.equal(calculations.fbtEvExemption(evFacts({ lctValue: '91387.00', firstSale: '2025-07-01' }), evYear).exempt, true);
  assert.equal(calculations.fbtEvExemption(evFacts({ lctValue: '91387.01', firstSale: '2025-07-01' }), evYear).exempt, false);
  // s 8A(1)(c) counts luxury car tax payable before the benefit: a first retail sale after the FBT year,
  // in 2026-27 or a later year the table does not hold, comes after every benefit in it.
  // These facts settle the year, so a refusal here is a wrong result.
  const settled = (fields) => {
    let result;
    assert.doesNotThrow(() => { result = calculations.fbtEvExemption(evFacts(fields), evYear); }, JSON.stringify(fields));
    return result;
  };
  for (const firstSale of ['2027-04-01', '2027-07-01']) {
    const later = settled({ lctValue: '200000', firstSale });
    assert.equal(later.exempt, true, firstSale);
    assert.equal(later.threshold, null, firstSale);
  }
  assert.equal(settled({ lctValue: '200000', firstUsed: '2027-03-31', firstSale: '2027-03-31' }).exempt, false);
  // An after-year sale settles only that sale: luxury car tax on an earlier supply or import still fails s 8A(1)(c).
  assert.deepEqual(unmet(calculations.fbtEvExemption(evFacts({ firstSale: '2027-04-01', otherSupply: true }), evYear)), ['other-supply']);
  // No benefit comes before the car is first held and used, so a sale before the year, or on or before that day, precedes them all.
  assert.equal(calculations.fbtEvExemption(evFacts({ firstUsed: '2025-01-01', firstSale: '2026-03-31', lctValue: '200000' }), evYear).exempt, false);
  assert.equal(settled({ firstUsed: '2026-07-01', firstSale: '2026-07-01', lctValue: '200000' }).exempt, false);
  // A sale within the year after that day may fall between benefits; under the threshold it fails nothing.
  assert.equal(calculations.fbtEvExemption(evFacts({ firstUsed: '2026-04-01', firstSale: '2026-07-01', lctValue: '91661' }), evYear).exempt, true);
});

test('the electric cars exemption refuses facts it cannot decide or that contradict the year', () => {
  const refuses = (fields, message) => assert.throws(() => calculations.fbtEvExemption(evFacts(fields), evYear), { message });
  refuses({ vehicle: 'diesel' }, 'Choose a battery electric, hydrogen fuel cell electric or plug-in hybrid car.');
  refuses({ hybrid: { committed: true, newCommitment: false, exemptBefore: true } }, 'Answer the plug-in hybrid questions for a plug-in hybrid only.');
  refuses({ vehicle: 'plug-in-hybrid' }, 'Answer the plug-in hybrid questions for a plug-in hybrid only.');
  refuses({ vehicle: 'plug-in-hybrid', hybrid: { committed: 'yes', newCommitment: false, exemptBefore: true } }, 'Answer each yes or no question.');
  refuses({ otherSupply: 'no' }, 'Answer each yes or no question.');
  refuses({ firstUsed: '2026-02-30' }, 'Enter the date the car was first held and used as a calendar date.');
  refuses({ firstSale: '1 July 2026' }, 'Enter the date of the car’s first retail sale as a calendar date.');
  refuses({ firstUsed: '2027-04-01' }, 'The car was first held and used after 31 March 2027, so it gave no car benefit in the FBT year.');
  refuses({ firstUsed: '2026-04-01', firstSale: '2026-04-02', lctValue: '91661.01' }, 'Luxury car tax on a first retail sale within the FBT year, '
    + 'after the car was first held and used, does not affect a benefit provided before the sale (section 8A(1)(c)), so this calculator '
    + 'cannot give one result for the year.');
  refuses({ firstUsed: '2025-01-01', firstSale: '2026-04-01', lctValue: '200000' }, /^Luxury car tax on a first retail sale within the FBT year/);
  refuses({ firstSale: '2012-06-30' }, 'This calculator takes a first retail sale from 1 July 2012, the years the ATO’s luxury car tax table lists.');
  refuses({ vehicle: 'plug-in-hybrid', firstUsed: '2025-04-01', hybrid: { committed: true, newCommitment: false, exemptBefore: true } },
    'A car first held and used from 1 April 2025 cannot have given an exempt car benefit before that day.');
  assert.throws(() => calculations.fbtEvExemption(evFacts({}), { ended: '2025' }), { message: 'Enter a whole number between 2026 and 2100.' });
});

// The form reads the exemption's facts by name and, for an exempt car, the FBT car result sets the taxable
// value, the gross-up and FBT to nil and shows the value before the exemption as reportable (s 135P(3)).
test('the FBT car form passes the electric car facts and says what an exempt car still reports', () => {
  const fields = { kind: 'battery', 'current-employee': 'yes', 'first-used': '2026-07-01', 'first-sale': '2026-07-01',
    'lct-value': '60000', 'other-supply': 'no', 'hybrid-committed': 'no', 'hybrid-new': 'no', 'hybrid-exempt-before': 'no' };
  const value = (name) => fields[name];
  const form = { dataset: { yearEnded: '2027' } };
  const result = () => fbtEvResult(form, calculations, { aud: String, value, money: value });
  assert.equal(result().exempt, true);
  assert.equal(result().rows.at(-1).join(': '), 'Electric cars exemption, section 8A: applies');
  assert.match(result().inputs, /^battery electric car for a current employee, first held and used 1 July 2026, first sold at retail 1 July 2026 /);
  fields.kind = 'plug-in-hybrid';
  assert.deepEqual(result().rows.filter(([, met]) => met === 'not met').map(([label]) => label),
    ['Committed before 1 April 2025 for a period that began before then and includes the benefit, Schedule 2 item 5(2)(b)',
      'An exempt car benefit with the car before 1 April 2025, Schedule 2 item 5(2)(d) and (e)']);
  fields.kind = 'other';
  assert.equal(result(), null);
  assert.match(EV_EXEMPT_NOTE, /subsection 135P\(3\)\), reported when the employee’s total for the year is more than \$2,000, unless the car is a pooled or shared car/);
  const html = readFileSync(new URL('../_includes/calculators/fbt-car.html', import.meta.url), 'utf8');
  assert.ok(html.includes('data-year-ended="2027"'));
  for (const name of Object.keys(fields)) assert.match(html, new RegExp(`name="${name}"`), name);
});

// The values each form opens with, read from its include: an input's value or
// checked state, the checked radio's value, and a select's selected option (else its first).
const formDefaults = (html) => {
  const fields = {};
  for (const [tag] of html.matchAll(/<input\b[^>]*>/g)) {
    const name = tag.match(/\bname="([^"]+)"/)?.[1];
    // A radio group opens on its checked button.
    if (name && /\btype="radio"/.test(tag) && !/\bchecked\b/.test(tag)) continue;
    if (name) fields[name] = /\btype="checkbox"/.test(tag) ? /\bchecked\b/.test(tag) : tag.match(/\bvalue="([^"]*)"/)?.[1];
  }
  for (const [, name, body] of html.matchAll(/<select\b[^>]*\bname="([^"]+)"[^>]*>(.*?)<\/select>/gs)) {
    const options = [...body.matchAll(/<option\b([^>]*)>/g)].map(([, attributes]) => attributes);
    fields[name] = (options.find((attributes) => /\bselected\b/.test(attributes)) ?? options[0]).match(/\bvalue="([^"]*)"/)[1];
  }
  // A text area opens on its content.
  for (const [, name, body] of html.matchAll(/<textarea\b[^>]*\bname="([^"]+)"[^>]*>(.*?)<\/textarea>/gs)) fields[name] = body;
  return fields;
};
// The Division 7A form passes the chosen year's rate from its option; the test above binds the
// options to this table.
const div7aRates = Object.fromEntries(
  readFileSync(new URL('../rates/div7a-benchmark-rate/div7a-benchmark-rates.csv', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).slice(1).map((line) => line.split(',').slice(0, 2)));
// How assets/accounting-pages.mjs passes each form's fields to its calculation.
const FORM_CALLS = {
  gst: (f) => [f.amount, f.inclusive],
  businessUse: (f) => [f.cost, f.percent],
  margin: (f) => [f.sales, f.cost],
  breakEven: (f) => [f.fixed, f.price, f.variable],
  hourlyRate: (f) => [f.cost, f.profit, f.hours],
  fixedFee: (f) => [f.hours, f.rate, f.margin, f.round, f.gst, f.instalments],
  variance: (f) => [f.actual, f.budget, f.kind],
  financeSchedule: (f) => [{ solve: f.solve, amount: f.amount, rate: f.rate, payments: f.payments, payment: f.payment,
    balloon: f.balloon, balloonKind: f['balloon-kind'], frequency: f.frequency, timing: f.timing, start: f.start }],
  div7aMinimumRepayment: (f) => [f.balance, div7aRates[f.year], f.term],
  // The radio's scale is bound to the rate table by its own test, so the call names the jurisdiction.
  transferDuty: (f) => [f.value, f.jurisdiction],
  fbtCar: (f) => [{ method: f.method, cost: f.cost, accessories: f.accessories, reduced: f.reduced === 'yes', days: f.days,
    costs: f.costs, businessUse: f['business-use'], contribution: f.contribution }, fbtYear[f.type]],
  pcgRisk: (f) => [{ gateway1: f.gateway1 === 'yes', gateway2: f.gateway2 === 'yes', entitlement: f.entitlement,
    returned: f.returned, tax: f.tax, factor3: f.factor3 === 'yes', remuneration: f.remuneration, benchmark: f.benchmark }],
  gicPaymentPlan: (f) => [{ debt: f.debt, start: f.start, count: f.count, frequency: f.frequency, assumedRate: f.assumedRate }],
  vehicleClass: (f) => [{ body: f.body, seats: f.seats, gvm: f.gvm, kerb: f.kerb, payload: f.payload, accessories: f.accessories,
    modified: f.modified,
    cost: f.cost, credit: f.credit, fuel: f.fuel, use: f.use }, vehicleYears[f.year]],
  staffCost: (f) => [f.wages, f.super, f.other],
  cashForecast: (f) => [f.opening,
    Array.from({ length: 13 }, (_, i) => ({ receipts: f[`receipts-${i + 1}`], payments: f[`payments-${i + 1}`] })),
    f.buffer, { week: Number(f.week), amount: f.amount, delay: Number(f.delay) }],
  objectionDeadline: (f) => [f.decision, f.group, f.notice, f.first, f.amended],
  paygInstalment: (f) => [{ method: f.method, notified: f.notified, instalment: f.instalment, estimatedTax: f['estimated-tax'],
    earlier: f.earlier, credits: f.credits, income: f.income, rate: f.rate, estimatedIncome: f['estimated-income'],
    earlierIncome: f['earlier-income'], previousRate: f['previous-rate'] }],
};
// The radio's scales are read by the tests below, so the call names the jurisdiction; the choices
// a row leaves at the form's opening values are left out.
Object.assign(FORM_CALLS, { landTaxYear: (f) => {
  const choices = Object.entries({ trust: f.owner === 'trust', foreign: f.foreign === 'yes',
    surchargeValue: f['surcharge-value'], metro: f.metro }).filter(([, chosen]) => chosen);
  return choices.length ? [f.value, f.jurisdiction, Object.fromEntries(choices)] : [f.value, f.jurisdiction];
} });

// The year each FBT benefit form passes, from its include's data attributes; a test below binds
// them to the ATO's rates page.
const fbtBenefitYear = (page) => Object.fromEntries([...readFileSync(new URL(`../_includes/calculators/${page}.html`,
  import.meta.url), 'utf8').match(/<form [^>]*>/)[0].matchAll(/data-([a-z-]+)="([^"]*)"/g)]
  .map(([, key, value]) => [key.replace(/-(\w)/g, (_, c) => c.toUpperCase()), value]));
Object.assign(FORM_CALLS, {
  fbtCarParking: (f) => {
    const { threshold, yearDays, yearEnded } = fbtBenefitYear('fbt-car-parking');
    return [{ method: f.method, fee: f.fee, benefits: f.benefits, each: f.each, firstFee: f['first-fee'], lastFee: f['last-fee'],
      registerValue: f['register-value'], days: f.days, firstYear: f['first-year'], rate: f.rate, spaceDays: f['space-days'],
      spaces: f.spaces, employeesStart: f['employees-start'], employeesEnd: f['employees-end'], spacesStart: f['spaces-start'],
      spacesEnd: f['spaces-end'], contribution: f.contribution }, { threshold, days: yearDays, ended: yearEnded }];
  },
  fbtLoan: (f) => {
    const { yearDays, statutoryRate } = fbtBenefitYear('fbt-loan');
    return [{ balances: f.balances, accrued: f.accrued, incomeUse: f['income-use'], deduction: f.deduction },
      { days: yearDays, rate: statutoryRate }];
  },
  fbtMealEntertainment: (f) => {
    const { yearEnded } = fbtBenefitYear('fbt-meal-entertainment');
    const earlier = [];
    for (let year = Number(f['first-year']); year < Number(yearEnded); year += 1) earlier.push(f[`earlier-${year}`]);
    return [{ method: f.method, expenses: f.expenses, registerBenefits: f['register-benefits'], registerTotal: f['register-total'],
      firstYear: f['first-year'], earlier }, { ended: yearEnded }];
  },
  fbtProperty: (f) => [{ method: f.method, price: f.price, notional: f.notional, contribution: f.contribution,
    incomeUse: f['income-use'], contributionDeduction: f['contribution-deduction'], available: f.available }],
  fbtExpensePayment: (f) => [{ method: f.method, expenditure: f.expenditure, paid: f.paid, contribution: f.contribution,
    incomeUse: f['income-use'], portionDeduction: f['portion-deduction'], price: f.price, notional: f.notional, available: f.available }],
});
Object.assign(FORM_CALLS, { asicFee: (f) => [calculations.asicFeeFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { atoPenaltiesInterest: (f) => [calculations.atoPenaltiesFormInput((name) => f[name] ?? '')] });

Object.assign(FORM_CALLS, { gstFoodAmounts: (f) => [calculations.gstFoodFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { lowValuePool: (f) => [calculations.poolFormInput((name) => f[name] ?? '').input] });

Object.assign(FORM_CALLS, { wineEqualisationTax: (f) => [calculations.wetFormInput((name) => f[name] ?? '')] });

Object.assign(FORM_CALLS, { rentalProperty: (f) => [calculations.rentalFormInput((name) => f[name] ?? '')] });

Object.assign(FORM_CALLS, { fbtReturnTotals: (f) => [calculations.fbtFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { casualOvertime: (f) => [calculations.casualOvertimeFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { leaveProvisions: (f) => [calculations.leaveFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { instantAssetWriteOff: (f) => [calculations.iawoFormInput((name) => f[name] ?? '')] });

Object.assign(FORM_CALLS, { rdTaxOffset: (f) => [calculations.rdFormInput((name) => f[name] ?? '')] });

Object.assign(FORM_CALLS, { businessCapitalExpenditure: (f) => [calculations.blackholeFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { contractorEmployee: (f) => [calculations.contractorFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { endorsementReview: (f) => calculations.endorsementFormInput((name) => f[name] ?? ''),
  identifierCheck: (f) => calculations.identifierFormInput((name) => f[name] ?? '').reverse() });

Object.assign(FORM_CALLS, { agePension: (f) => [calculations.agePensionFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { gstCorrection: (f) => {
  const { worksheet, input } = calculations.gstCorrectionsFormInput((name) => f[name] ?? '');
  return [worksheet, input];
} });
Object.assign(FORM_CALLS, { helpToBuy: (f) => [calculations.helpToBuyFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { homeGuarantee: (f) => [calculations.homeGuaranteeFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { gstAdjustment: (f) => {
  const { worksheet, input } = calculations.gstFormInput((name) => f[name] ?? '');
  return [worksheet, input];
} });

Object.assign(FORM_CALLS, { deferredTax: (f) => [calculations.deferredTaxFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { paydayCashflow: (f) => [{ quarter: f.quarter, cycle: f.cycle, firstPayday: f['first-payday'],
  earnings: f.earnings }] });

Object.assign(FORM_CALLS, { trustStreaming: (f) => [calculations.trustStreamingFormInput((name) => f[name] ?? '')] });

Object.assign(FORM_CALLS, { smsfTax: (f) => [calculations.smsfFormInput((name) => f[name] ?? '')],
  tradingStock: (f) => [calculations.tradingStockFormInput((name) => f[name] ?? '')],
  prepayments: (f) => [calculations.prepaymentsFormInput((name) => f[name] ?? '')],
  alcoholExcise: (f) => [calculations.alcoholFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { thinCapitalisationAmounts: (f) => [calculations.thinCapitalisationFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { cryptoCgt: (f) => [calculations.cryptoCgtFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { bookToTaxAmounts: (f) => [calculations.bookToTaxFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { debtForgivenessAmounts: (f) => [calculations.debtForgivenessFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { touristRefundAmounts: (f) => [calculations.touristRefundFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { deferredRevenueAmounts: (f) => [calculations.deferredRevenueFormInput((name) => f[name] ?? '')],
  impairmentTestAmounts: (f) => [calculations.impairmentTestFormInput((name) => f[name] ?? '')] });

const htbConfirmed = Object.fromEntries(calculations.HELP_TO_BUY_FACTS.map(([key]) => [`fact-${key.replaceAll('_', '-')}`, 'yes']));
const hgConfirmed = Object.fromEntries([...calculations.HOME_GUARANTEE_FIRST_FACTS, ...calculations.HOME_GUARANTEE_LOAN_FACTS]
  .map(([key]) => [`fact-${key.replaceAll('_', '-')}`, 'yes']));
const hgFamilyConfirmed = Object.fromEntries([...calculations.HOME_GUARANTEE_FAMILY_FACTS, ...calculations.HOME_GUARANTEE_LOAN_FACTS]
  .map(([key]) => [`fact-${key.replaceAll('_', '-')}`, 'yes']));
Object.assign(FORM_CALLS, { payrollGroupAmounts: (f) => [calculations.payrollGroupFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { cgtRolloverAmounts: (f) => [calculations.cgtRolloverFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { payrollMonthlyAmounts: (f) => [calculations.payrollMonthlyFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { payrollReconcileAmounts: (f) => [calculations.payrollReconcileFormInput((name) => f[name] ?? '')] });
Object.assign(FORM_CALLS, { tofaAmounts: (f) => [calculations.tofaFormInput((name) => f[name] ?? '')],
  smsfMemberAllocationAmounts: (f) => [calculations.smsfMemberAllocationFormInput((name) => f[name] ?? '')] });

Object.assign(FORM_CALLS, { motorVehicleDuty: (f) => [calculations.motorVehicleDutyFormInput((name) => f[name] ?? '')],
  insuranceDuty: (f) => [calculations.insuranceDutyFormInput((name) => f[name] ?? '')],
  vicPropertyTaxes: (f) => [calculations.vicPropertyFormInput((name) => f[name] ?? '')] });

for (const [page, { function: name, rows: [first] }] of Object.entries(shownCases)) {
  test(`${page} opens on its first boundary case as the fictional example`, () => {
    const html = calculatorInclude(page);
    assert.equal(first.refused, undefined);
    const fields = formDefaults(html);
    const withFacts = name === 'helpToBuy' ? { ...fields, ...htbConfirmed }
      : (name === 'homeGuarantee' ? { ...fields, ...hgConfirmed } : fields);
    assert.deepEqual(FORM_CALLS[name](withFacts), first.call);
    assert.equal(html.match(/\{% include calculator-example\.html /g)?.length, 1);
  });
}

test('blank, non-finite, over-precise and unsafe amounts cannot become a zero result', () => {
  for (const value of ['', ' ', 'NaN', 'Infinity', '1e10', '100.001', '-1', '1000000001', null]) {
    assert.throws(() => gst(value, false), String(value));
  }
});

// Taxation Administration Act 1953 s 14ZW (Compilation No. 227, 1 October 2026) and Acts
// Interpretation Act 1901 s 36 (Compilation No. 39, 28 March 2026), both read 15 November 2026:
// https://www.legislation.gov.au/C1953A00001/latest/text and https://www.legislation.gov.au/C1901A00002/latest/text
// s 36(2) example: 'If a person has until 31 March to make an application and 31 March is a
// Saturday, the application may be made on Monday 2 April.' 31 March 2029 is a Saturday.
test('objection deadline moves a weekend last day as the Acts Interpretation Act example does', () => {
  const act = calculations.objectionDeadline('other', '2', '2029-01-30', '2029-01-30');
  assert.deepEqual([act.periodEnds, act.lastDay], ['2029-03-31', '2029-04-02']);
  // Worked by hand: notice on Wednesday 18 November 2026; the 2 years start on 19 November 2026
  // and end on Saturday 18 November 2028, so subsection 36(2) allows Monday 20 November 2028.
  assert.equal(calculations.objectionDeadline('assessment', '2', '2026-11-18', '2026-11-18').lastDay, '2028-11-20');
});

test('objection periods are 2 or 4 years, 60 days, or the later of an amendment’s 2 dates', () => {
  const on = (decision, group, notice, first = notice, amended = first) => calculations.objectionDeadline(decision, group, notice, first, amended).periodEnds;
  assert.equal(on('assessment', '2', '2027-06-15'), '2029-06-15');
  assert.equal(on('assessment', '4', '2027-06-15'), '2031-06-15');
  assert.equal(on('fbt', '2', '2027-06-15'), '2031-06-15');
  assert.equal(on('other', '4', '2027-06-15'), '2027-08-14');
  // 60 days after 31 December 2027 run through a 29-day February to 29 February 2028.
  assert.equal(on('other', '2', '2027-12-31'), '2028-02-29');
  // The later date wins either way round; a first notice on the amended notice's day is allowed.
  assert.equal(on('amended', '4', '2027-06-15', '2024-01-10'), '2028-01-10');
  assert.equal(on('amended', '2', '2027-06-15', '2024-01-10'), '2027-08-14');
  assert.equal(on('amended-fbt', '2', '2027-06-15', '2027-06-15'), '2031-06-15');
  assert.equal(on('amended-fbt', '2', '2027-06-15', '2024-01-10'), '2028-01-10');
  assert.equal(on('amended-fbt', '2', '2027-06-15', '2023-01-10'), '2027-08-14');
  assert.equal(calculations.objectionDeadline('amended-fbt', '2', '2027-06-15', '2027-06-15', '2027-06-15').rule, 'subsection 14ZW(1B)');
});

// TAA 1953 s 14ZW, compilation 227, read on the ATO legal database 26 November 2026: (1BA)(c) runs
// '2 years after notice of the assessment ... that has been amended by the amended assessment', and
// (1C) moves that notice to the first assessment's 'For the purposes of paragraph (1B)(c)' only.
test('a second amendment counts (1BA) from the assessment amended and (1B) from the first assessment', () => {
  // First assessment 1 March 2024, amended 10 January 2028, amended again 1 June 2028.
  const again = (decision, group) => calculations.objectionDeadline(decision, group, '2028-06-01', '2024-03-01', '2028-01-10');
  assert.deepEqual(Object.values(again('amended', '2')), ['subsection 14ZW(1BA)', '2030-01-10', '2030-01-10', '2028-07-31', '2030-01-10']);
  // 4 years from 1 March 2024 end on 1 March 2028, so the 60 days after the latest notice win.
  assert.deepEqual(Object.values(again('amended', '4')), ['subsection 14ZW(1B)', '2028-07-31', '2028-07-31', '2028-07-31', '2028-03-01']);
  assert.equal(again('amended-fbt', '2').originalEnds, '2028-03-01');
  assert.throws(() => calculations.objectionDeadline('amended', '2', '2028-06-01', '2024-03-01', '2028-06-02'),
    { message: 'The notice of the assessment amended cannot be later than the amended assessment’s.' });
  assert.throws(() => calculations.objectionDeadline('amended', '2', '2028-06-01', '2028-01-11', '2028-01-10'),
    { message: 'The first assessment’s notice cannot be later than the notice of the assessment amended.' });
  assert.throws(() => calculations.objectionDeadline('amended', '2', '2028-06-01', '2028-01-10'),
    { message: 'Enter a date from 1 January 1900 to 31 December 9989.' });
});

test('objection deadline refuses an unknown decision or item and an impossible date', () => {
  assert.throws(() => calculations.objectionDeadline('ruling', '2', '2026-11-18', '2026-11-18'),
    { message: 'Choose the decision objected to.' });
  assert.throws(() => calculations.objectionDeadline('assessment', '3', '2026-11-18', '2026-11-18'),
    { message: 'Choose whether item 1, 2, 3 or 3A applies.' });
  for (const notice of ['2026-02-29', '2026-13-01', '18/11/2026', '', '1899-12-31', '9990-01-01']) {
    assert.throws(() => calculations.objectionDeadline('other', '2', notice, notice),
      { message: 'Enter a date from 1 January 1900 to 31 December 9989.' }, notice);
  }
  assert.equal(calculations.objectionDeadline('other', '2', '9989-12-31', '').periodEnds, '9990-03-01');
});

// The ATO's worked examples, read 15 November 2026:
// https://www.ato.gov.au/forms-and-instructions/payg-instalments-how-to-complete-your-activity-statement
//   (last updated 9 January 2023): Sophia, '$20,100 × 1.7% = $341.70', 'She enters 341 at both T11 and 5A';
//   Bill, rate 10% then varied to 5%, $10,000 a quarter: '($10,000 x 5%) = instalment payment of $500', 5B $500.
// https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/payg-instalments/calculate-your-payg-instalments
//   (last updated 9 March 2022): Julie Co, '$106,000 × 11% = $11,660'.
// https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/payg-instalments/how-to-vary-your-payg-instalments
//   (last updated 23 June 2026): example 1, Cari, '$14,000 × 75% = $10,500', '$10,500 − ($5,000 + $5,000) = $500',
//   '$14,000 − ($5,000 + $5,000 + $500) = $3,500'; example 2, Harmander, '($10,125 ÷ $82,480) × 100 = 12.27%'.
const instalment = (fields) => calculations.paygInstalment({ method: 'rate', notified: '0', instalment: '1', estimatedTax: '0',
  earlier: '0', credits: '0', income: '0', rate: '0', estimatedIncome: '0', earlierIncome: '0', previousRate: '0', ...fields });
test('PAYG instalments agree with the ATO’s worked examples', () => {
  const sophia = instalment({ income: '20100', rate: '1.7' });
  assert.deepEqual([sophia.amount, sophia.instalment], [341.7, 341]);
  assert.equal(instalment({ income: '106000', rate: '11' }).instalment, 11660);
  assert.equal(instalment({ method: 'varied-amount', instalment: '3', estimatedTax: '14000', earlier: '10000' }).instalment, 500);
  assert.equal(instalment({ method: 'varied-amount', instalment: '4', estimatedTax: '14000', earlier: '10500' }).instalment, 3500);
  assert.equal(instalment({ method: 'varied-rate', estimatedTax: '10125', estimatedIncome: '82480', rate: '16.84' }).instalmentRate, 12.27);
  const bill = instalment({ method: 'varied-rate', estimatedTax: '500', estimatedIncome: '10000', income: '10000', previousRate: '10',
    earlier: '1000', earlierIncome: '10000' });
  assert.deepEqual([bill.instalmentRate, bill.instalment, bill.credit], [5, 500, 500]);
});

// Section 45-215(1)(b) in Schedule 1 to the Taxation Administration Act 1953, Compilation No. 227 (1 October 2026),
// read 24 November 2026: the credit needs a varied rate 'lower than the instalment rate you used to work out the amount
// of your instalment for the previous instalment quarter'. Once the Commissioner gives a new rate at T2, that differs
// from the previous quarter's rate, and section 45-205(2) Note 2 keeps a chosen rate even then.
const PREVIOUS_RATE_REFUSED = 'Enter the rate used for the previous quarter as a per cent from 0 to 100, with no more than 2 decimal places.';
test('PAYG instalments compare a varied rate with the previous quarter’s rate, not T2', () => {
  const varied = { method: 'varied-rate', estimatedTax: '800', estimatedIncome: '10000', income: '10000', earlier: '1000',
    earlierIncome: '10000' };
  // 8% against 10% used last quarter: $1,000 − $10,000 × 8% = $200, whatever the new rate at T2.
  assert.equal(instalment({ ...varied, rate: '5', previousRate: '10' }).credit, 200);
  assert.equal(instalment({ ...varied, rate: '10', previousRate: '5' }).credit, 0);
  assert.equal(instalment({ ...varied, previousRate: '8' }).credit, 0);
  assert.throws(() => instalment({ ...varied, previousRate: '100.01' }), { message: PREVIOUS_RATE_REFUSED });
  assert.throws(() => instalment({ ...varied, previousRate: '' }), { message: PREVIOUS_RATE_REFUSED });
});

// Neither the Act nor the ATO rounds a step: s 45-410(2) takes '25% of the estimate', s 45-110 multiplies by the rate and
// s 45-215 step 3 multiplies earlier income by the rate. Only the activity statement drops cents. 25% of $399.99 is
// $99.9975, so the instalment is $99; rounding that share to $100.00 first gave $100.
test('PAYG instalments work each step unrounded and drop cents only from the instalment and credit', () => {
  const first = instalment({ method: 'varied-amount', instalment: '1', estimatedTax: '399.99' });
  assert.deepEqual([first.due, first.amount, first.instalment, first.credit], [99.99, 99.99, 99, 0]);
  const second = instalment({ method: 'varied-amount', instalment: '2', estimatedTax: '0.01', earlier: '100' });
  assert.deepEqual([second.due, second.amount, second.instalment, second.credit], [0, -99.99, 0, 99]);
  const rate = instalment({ income: '399.99', rate: '25' });
  assert.deepEqual([rate.amount, rate.instalment], [99.99, 99]);
  // $1,000 less $0.04 × 10% ($0.004) leaves $999.996, a $999 credit; rounding $0.004 to nil first gave $1,000.
  const credit = instalment({ method: 'varied-rate', estimatedTax: '1000', estimatedIncome: '10000', income: '0',
    previousRate: '20', earlier: '1000', earlierIncome: '0.04' });
  assert.deepEqual([credit.instalmentRate, credit.credit], [10, 999]);
});

test('PAYG instalments read only the fields of the chosen method', () => {
  const unused = { notified: 'x', instalment: 'x', estimatedTax: 'x', earlier: 'x', credits: 'x', estimatedIncome: 'x', earlierIncome: 'x',
    previousRate: 'x' };
  assert.equal(instalment({ ...unused, income: '1000', rate: '10' }).instalment, 100);
  assert.equal(instalment({ ...unused, method: 'amount', notified: '99.99' }).instalment, 99);
  // A higher varied rate reads no earlier figures, as no credit can arise.
  assert.equal(instalment({ ...unused, method: 'varied-rate', estimatedTax: '30', estimatedIncome: '100', income: '1000',
    rate: 'x', previousRate: '10' }).instalment, 300);
});

test('PAYG instalments refuse what the activity statement cannot hold', () => {
  assert.throws(() => instalment({ method: 'annual' }), { message: 'Choose how this instalment is worked out.' });
  assert.throws(() => instalment({ method: 'varied-amount', instalment: '1', earlier: '1' }),
    { message: 'The first instalment of the year has no earlier instalments.' });
  assert.throws(() => instalment({ method: 'varied-amount', instalment: '5' }), { message: 'Enter a whole number between 1 and 4.' });
  assert.throws(() => instalment({ method: 'varied-amount', instalment: '2', earlier: '100', credits: '101' }),
    { message: 'Earlier credits cannot exceed the earlier instalments.' });
  assert.throws(() => instalment({ method: 'varied-rate', estimatedTax: '101', estimatedIncome: '100', rate: '10' }),
    { message: 'Estimated tax cannot exceed estimated instalment income.' });
  assert.throws(() => instalment({ income: '100', rate: '100.01' }), { message: 'Enter an amount between 0 and 100.' });
  assert.throws(() => instalment({ income: '100', rate: '1.005' }), { message: 'Enter a number with no more than 2 decimal places.' });
  // Nil estimated income varies the rate to nil, as the ATO allows.
  assert.equal(instalment({ method: 'varied-rate', income: '100', rate: '10' }).instalmentRate, 0);
});

// https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/payg-instalments/how-to-vary-your-payg-instalments
//   (last updated 23 June 2026, read 23 November 2026), varying the rate, step 3: 'If your estimated instalment
//   income (step 2) is zero, you can also vary your instalment rate to zero. You don't need to calculate your
//   estimated tax.'
test('PAYG instalments vary the rate to nil on nil estimated income, whatever tax is entered', () => {
  for (const estimatedTax of ['500', 'x']) {
    const nil = instalment({ method: 'varied-rate', estimatedTax, income: '1000', previousRate: '10' });
    assert.deepEqual([nil.instalmentRate, nil.instalment, nil.credit], [0, 0, 0]);
  }
});

// Section 45-410 in Schedule 1 to the Taxation Administration Act 1953, Compilation No. 227 (1 October 2026),
// read 23 November 2026: subsection (3) works the second instalment as '50% of the estimate' less the earlier
// instalment and adds back no credit; subsection (4) adds back the credit for the second quarter. The first
// quarter's 25% is never negative, and a section 45-215 credit needs a previous quarter, so no credit exists
// before the second instalment.
test('PAYG instalments add back credits only from the third instalment', () => {
  const refused = { message: 'The first and second instalments of the year add back no credits.' };
  assert.throws(() => instalment({ method: 'varied-amount', instalment: '2', estimatedTax: '1000', earlier: '250', credits: '1' }), refused);
  // The first has no earlier instalments for a credit to come from.
  assert.throws(() => instalment({ method: 'varied-amount', instalment: '1', estimatedTax: '1000', credits: '1' }),
    { message: 'Earlier credits cannot exceed the earlier instalments.' });
  // The second instalment may itself fall below nil and give the credit the third adds back.
  const second = instalment({ method: 'varied-amount', instalment: '2', estimatedTax: '1000', earlier: '600' });
  assert.deepEqual([second.due, second.amount, second.instalment, second.credit], [500, -100, 0, 100]);
  // s 45-410(4) and (5) add back credits 'you were entitled to claim'; s 45-215 step 2 takes those 'you have claimed'.
  const page = calculatorInclude('payg-instalments');
  assert.ok(page.includes('For a varied amount, earlier credits are those you were entitled to claim for earlier quarters, claimed or not; for a varied rate, those you claimed.'));
  assert.ok(page.includes('add back any credits you were entitled to claim for earlier instalments, claimed or not'));
  assert.ok(!page.includes('credits claimed at 5B'));
  let third;
  assert.doesNotThrow(() => { third = instalment({ method: 'varied-amount', instalment: '3', estimatedTax: '1000', earlier: '600', credits: '100' }); });
  assert.deepEqual([third.due, third.amount, third.instalment, third.credit], [750, 250, 250, 0]);
});

// The PSI rules checker. Part 2-42 of the Income Tax Assessment Act 1997, Compilation No. 268
// (1 October 2026), and Taxation Ruling TR 2022/3, both read 17 November 2026:
// https://www.legislation.gov.au/C2004A05138/latest/text
// https://www.ato.gov.au/law/view/document?docid=TXR/TR20223/NAT/ATO/00001
// The ATO's pages under https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/personal-services-income
// read the same day: 'Self-assessing as a PSB', 'Results test', 'Unrelated clients test', 'Employment test' and
// 'Business premises test' (each last updated 23 November 2022), and 'PSI – obtaining work through an agency'
// (last updated 23 November 2022).
const PSI_FLAGS = ['associate', 'offer', 'result', 'tools', 'defects'];
const PSI_PREMISES = ['times', 'mainly', 'exclusive', 'private', 'clients'];
const psiPayer = (amount, ...flags) => ({ amount, ...Object.fromEntries(PSI_FLAGS.map((flag) => [flag, flags.includes(flag)])) });
const psiPremises = (...on) => Object.fromEntries(PSI_PREMISES.map((key) => [key, on.includes(key)]));
const ALL_PREMISES = psiPremises(...PSI_PREMISES);
const RESULT_TEST = ['result', 'tools', 'defects'];
const psiAnswers = (fields = {}) => ({ earner: 'sole-trader', mainly: true, determination: false, agent: false,
  commission: '0', principal: '0', others: '0', apprentice: false, premises: psiPremises(), ...fields,
  payers: [...(fields.payers ?? []), ...Array(5 - (fields.payers ?? []).length).fill(psiPayer('0'))] });
const psi = (fields) => calculations.psiDetermination(psiAnswers(fields));
const psiStep = (result, start) => result.steps.find(([label]) => label.startsWith(start))?.[1];

Object.assign(INPUTS, {
  psiDetermination: (a) => [
    { 'sole-trader': 'Sole trader', entity: 'Entity', employee: 'Employee', religious: 'Religious practitioner' }[a.earner],
    ...(a.mainly ? [] : ['not mainly personal efforts or skills']),
    ...(a.determination ? ['determination in force'] : []),
    `payers ${a.payers.filter((p) => p.amount !== '0').map((p) => {
      const on = PSI_FLAGS.filter((flag) => p[flag]);
      const notes = [...(on.length ? [on.join(', ')] : []), ...(p.same ? [`same payer as payer ${p.same}`] : [])];
      return `${dollars(Number(p.amount))}${notes.length ? ` (${notes.join('; ')})` : ''}`;
    }).join(', ') || 'none'}`,
    ...(a.others === '0' ? [] : [`others’ principal work ${dollars(Number(a.others))}`]),
    ...(a.apprentice ? ['an apprentice'] : []),
    ...(PSI_PREMISES.some((key) => a.premises[key])
      ? [`premises: ${PSI_PREMISES.filter((key) => a.premises[key]).join(', ')}`] : []),
    ...(a.agent ? [`agent, ${dollars(Number(a.commission))} commission of ${dollars(Number(a.principal))}`] : []),
  ].join('; '),
});
Object.assign(FORM_CALLS, {
  psiDetermination: (f) => [{ earner: f.earner, mainly: f.mainly === 'yes', determination: f.determination === 'yes',
    payers: Array.from({ length: 5 }, (_, i) => ({ amount: f[`amount-${i + 1}`],
      ...Object.fromEntries(PSI_FLAGS.map((flag) => [flag, f[`${flag}-${i + 1}`]])),
      ...(f[`same-${i + 1}`] ? { same: Number(f[`same-${i + 1}`]) } : {}) })),
    agent: f.agent === 'yes', commission: f.commission, principal: f.principal, others: f.others,
    apprentice: f.apprentice === 'yes', premises: Object.fromEntries(PSI_PREMISES.map((key) => [key, f[`premises-${key}`]])) }],
});
Object.assign(ENGINE_LABELS, {
  psiDetermination: { results: (v) => `results test ${v.toFixed(2)}%`, source: (v) => `largest payer ${v.toFixed(2)}%`,
    unrelated: (v) => `${v} unrelated by public offer`, employment: (v) => `others’ work ${v.toFixed(2)}%` },
});

const PSB = 'a personal services business, so Divisions 85 and 86 do not apply';
const ONE_SOURCE = 'not a personal services business unless a determination is in force, so Division 85 applies';
const NOT_PSB = 'not a personal services business, so Division 85 applies';

// Section 87-18; TR 2022/3 paragraph 77 and examples 17 to 21 (paragraphs 195 to 209); ATO 'Results test'.
// Each example states which of the 3 conditions hold; the amounts are this test's, as the examples give none
// that matter. Examples 17 and 19 (and the ATO's Louise and Joseph) are for one payer; the PSI rules
// then apply without a determination (subsection 87-15(3)).
test('PSI results test reproduces TR 2022/3 examples 17 to 21 and the ATO’s results test examples', () => {
  // Example 17 (Consultant Co, hourly, department's equipment, no rectification) and the ATO's Louise.
  const consultant = psi({ earner: 'entity', payers: [psiPayer('120000')] });
  assert.equal(psiStep(consultant, 'Subsection 87-18(3)'), '0.00%, under 75%: not met');
  assert.deepEqual([consultant.rule, consultant.effect], ['subsection 87-15(3)',
    'not a personal services business unless a determination is in force, so Division 86 applies']);
  // Example 18: fixed price for a product to specification, own equipment, must rectify.
  const product = psi({ earner: 'entity', payers: [psiPayer('150000', ...RESULT_TEST)] });
  assert.deepEqual([product.rule, product.effect, product.psb], ['subsection 87-18(3)', PSB, true]);
  // Example 19: Mick Smith Pty Ltd, $75 an hour capped at $210,000, none of the conditions.
  const mick = psi({ earner: 'entity', payers: [psiPayer('210000')] });
  assert.deepEqual([mick.rule, mick.results, mick.source], ['subsection 87-15(3)', 0, 100]);
  // Examples 20 (Joe, ducts) and 21 (John, a board report): all 3 conditions, sole traders.
  for (const amount of ['18000', '25000']) {
    assert.deepEqual([psi({ payers: [psiPayer(amount, ...RESULT_TEST)] }).rule], ['subsection 87-18(1)']);
  }
  // ATO: Dave invoices for fixing his mistakes, so DaveCo fails the third condition.
  assert.equal(psi({ earner: 'entity', payers: [psiPayer('90000', 'result', 'tools')] }).results, 0);
  // ATO: Joseph is paid by the hour, so JoCo fails the first condition.
  assert.equal(psi({ earner: 'entity', payers: [psiPayer('90000', 'tools', 'defects')] }).results, 0);
});

// Section 87-20; TR 2022/3 paragraphs 97 to 108 and examples 22 to 26 (paragraphs 210 to 223).
test('PSI unrelated clients test reproduces TR 2022/3 examples 22 to 26', () => {
  // Example 22: Kevin, his brother's company (an associate) and 2 companies from his website; none
  // pays more than 80%. Equal thirds are this test's figures.
  const kevin = psi({ payers: [psiPayer('30000', 'associate'), psiPayer('30000', 'offer'), psiPayer('30000', 'offer')] });
  assert.deepEqual([kevin.rule, kevin.effect, kevin.unrelated, kevin.source], ['section 87-20', PSB, 2, 33.33]);
  // Example 23: Debart's word-of-mouth clients do not count; with one advertised client it has 1.
  assert.equal(psi({ earner: 'entity', payers: [psiPayer('40000', 'offer'), psiPayer('40000')] }).unrelated, 1);
  // Example 24: Ian, 70% from Rock Pty Ltd won by advertising, 30% through a labour hire firm.
  const ian = psi({ payers: [psiPayer('70', 'offer'), psiPayer('30')] });
  assert.deepEqual([ian.source, ian.unrelated, ian.rule, ian.effect], [70, 1, 'subsection 87-15(1)', NOT_PSB]);
  // Example 25: Sonya, one advertised contract and Big Bank, won by her advertising but paid through
  // Management Specialists, which is the payer for the 80% rule. Halves are this test's figures.
  assert.equal(psi({ payers: [psiPayer('50000', 'offer'), psiPayer('50000', 'offer')] }).rule, 'section 87-20');
  // Example 26: Mike, 2 unrelated companies by word of mouth in a niche industry: your answer is an offer.
  assert.equal(psi({ payers: [psiPayer('60000', 'offer'), psiPayer('60000', 'offer')] }).unrelated, 2);
});

// Section 87-25; TR 2022/3 paragraphs 109 to 128 and examples 27, 29, 30 and 31 (paragraphs 224 to 245).
// Example 28 gives no figures and conditions its conclusion on the 20% threshold, so it is not a case here.
test('PSI employment test reproduces TR 2022/3 examples 27, 29, 30 and 31', () => {
  // Example 27: Nan's contract administration is not principal work, so nothing counts.
  assert.equal(psiStep(psi({ payers: [psiPayer('180000')] }), 'Section 87-25'),
    '0.00%, under 20%, no apprentice for half the year: not met');
  // Example 29: Jack, $120,000 for his own work and $36,000 charged for Tom's: '23%'. Big Mining Co is
  // his only client, so the 80% rule still needs a determination.
  const jack = psi({ payers: [psiPayer('156000')], others: '36000' });
  assert.equal(jack.employment, 23.07);
  assert.match(psiStep(jack, 'Section 87-25'), /: met$/);
  assert.deepEqual([jack.rule, jack.effect], ['subsection 87-15(3)', ONE_SOURCE]);
  // Example 30: Jodie, $100,000 and $40,000 billed, Ian's work $22,000 and $4,000: '19%', not met,
  // though 22% on the larger contract.
  const jodie = psi({ payers: [psiPayer('100000'), psiPayer('40000')], others: '26000' });
  assert.deepEqual([jodie.employment, jodie.source, jodie.rule], [18.57, 71.42, 'subsection 87-15(1)']);
  // Example 31: Joe has apprentices for 7 months of the year.
  const joe = psi({ payers: [psiPayer('60000'), psiPayer('40000')], apprentice: true });
  assert.match(psiStep(joe, 'Section 87-25'), /0\.00%, under 20%, an apprentice for at least half the year: met$/);
  assert.deepEqual([joe.rule, joe.effect], ['section 87-25', PSB]);
});

// Section 87-30; TR 2022/3 paragraphs 129 to 148, examples 32 to 37 (paragraphs 246 to 256) and 39
// (paragraphs 261 to 265); ATO 'Business premises test', John from 1 February.
test('PSI business premises test reproduces TR 2022/3 examples 32 to 37 and 39', () => {
  const premises = (...on) => psi({ payers: [psiPayer('60000'), psiPayer('40000')], premises: psiPremises(...on) });
  const without = (missing) => premises(...PSI_PREMISES.filter((key) => key !== missing));
  // Examples 33, 35 and 37 (Col, Norm, Robbo Enterprises) and the ATO's John, who held an office for all
  // 5 months he traded (paragraph 135).
  assert.deepEqual([premises(...PSI_PREMISES).rule, premises(...PSI_PREMISES).effect], ['section 87-30', PSB]);
  // Example 32: Byte uses the premises 90% for retail. Example 34: Dale has no exclusive use.
  // Example 36: Melanie's office is above the family's entertainment room. Example 39: Penny and Jill
  // lacked exclusive, separate premises for 4 months.
  for (const missing of ['mainly', 'exclusive', 'private', 'times', 'clients']) {
    assert.equal(psiStep(without(missing), 'Section 87-30'), 'No: not met', missing);
    assert.equal(without(missing).rule, 'subsection 87-15(1)', missing);
  }
});

// Subsection 87-15(3) and section 87-35. The Act's examples to subsections 87-35(1) and (2): 60% from a
// State department and 40% from a State-owned corporation; 70% from Treasury and 30% from the ATO.
// The ATO's Binglei: $70,000 from ABC Pty Ltd and $30,000 from its subsidiary, one payer. The ATO's agency
// examples: Erica, 100% from one agency; Alan and Simon, 50% from each of 2 agencies.
test('PSI 80% rule reproduces the Act’s section 87-35 examples and the ATO’s', () => {
  const state = psi({ payers: [psiPayer('60000', 'offer'), psiPayer('40000', 'offer')] });
  assert.deepEqual([state.source, psiStep(state, 'Subsection 87-15(3)')], [60, '60.00%, under 80%']);
  assert.equal(psi({ payers: [psiPayer('70000'), psiPayer('30000')] }).source, 70);
  const binglei = psi({ payers: [psiPayer('100000')] });
  assert.deepEqual([binglei.source, binglei.rule], [100, 'subsection 87-15(3)']);
  const erica = psi({ earner: 'entity', payers: [psiPayer('150000')] });
  assert.deepEqual([erica.source, erica.results, erica.rule], [100, 0, 'subsection 87-15(3)']);
  const alan = psi({ earner: 'entity', payers: [psiPayer('50000'), psiPayer('50000')] });
  assert.deepEqual([alan.source, alan.unrelated, alan.rule], [50, 0, 'subsection 87-15(1)']);
  // The results test applies 'regardless of how much of your personal services income is paid from one
  // source' (section 87-1): one payer and all 3 conditions met.
  assert.equal(psi({ payers: [psiPayer('100000', ...RESULT_TEST)] }).rule, 'subsection 87-18(1)');
});

// Section 87-40 and TR 2022/3 example 40 (paragraph 266), also on the ATO's 'Self-assessing as a PSB'
// page: Chris, $70,000 commission and a $30,000 retainer, 70%, cannot use the agent rules.
test('PSI agent rule reproduces TR 2022/3 example 40 and refuses an agent it may apply to', () => {
  const chris = psi({ agent: true, commission: '70000', principal: '100000', payers: [psiPayer('100000')] });
  assert.equal(psiStep(chris, 'Paragraph 87-40(2)(c)'), '70.00%, under 75%: the agent rules do not apply');
  assert.equal(chris.rule, 'subsection 87-15(3)');
  assert.throws(() => psi({ agent: true, commission: '75000', principal: '100000', payers: [psiPayer('100000')] }),
    /section 87-40 may treat the principal’s customers as the sources/);
  // The results test comes first and does not depend on the agent rules.
  assert.equal(psi({ agent: true, commission: '75000', principal: '100000',
    payers: [psiPayer('100000', ...RESULT_TEST)] }).rule, 'subsection 87-18(1)');
  for (const [commission, principal] of [['1', '0'], ['100.01', '100']]) {
    assert.throws(() => psi({ agent: true, commission, principal, payers: [psiPayer('100')] }),
      { message: 'Enter the principal’s payments and the part of them that is commission or performance fees.' });
  }
});

// Section 84-5, subsection 85-35(1), subsection 87-15(1) and TR 2022/3 example 41 (paragraphs 267 to 269):
// The JB Trust meets the results test for Jason, though Part IVA may still apply, which the page notes.
test('PSI steps stop at the first decisive section and name each section', () => {
  // Section 84-5 example 2 (Trux) and TR 2022/3 examples 4 to 6: mainly from an asset, goods or a business structure.
  const trux = psi({ mainly: false, payers: [psiPayer('100')] });
  assert.deepEqual([trux.rule, trux.effect, trux.psb], ['subsection 84-5(1)',
    'not personal services income, so Part 2-42 does not apply', null]);
  assert.equal(psi({ earner: 'employee', payers: [psiPayer('100')] }).rule, 'subsection 85-35(1)');
  assert.equal(psi({ determination: true, payers: [psiPayer('100')] }).rule, 'paragraph 87-15(1)(a)');
  const jason = psi({ earner: 'entity', payers: [psiPayer('120000', ...RESULT_TEST)] });
  assert.deepEqual([jason.rule, jason.effect, jason.steps.length], ['subsection 87-18(3)', PSB, 3]);
  const all = psi({ payers: [psiPayer('50', 'offer'), psiPayer('50', 'offer')], others: '20', premises: ALL_PREMISES });
  assert.equal(all.rule, 'sections 87-20, 87-25 and 87-30');
  assert.equal(all.steps.length, 7);
  for (const [label] of all.steps) assert.match(label, /^(Section|Subsection|Paragraph) 8[4-7]-\d+/);
});

test('PSI shares compare exact cents and show 2 places rounded down', () => {
  // 2 in 3 is 66.666...%, shown 66.66%; a share of 79.999...% is under 80%.
  assert.equal(psi({ payers: [psiPayer('2'), psiPayer('1')] }).source, 66.66);
  const near = psi({ payers: [psiPayer('7999999.99', 'offer'), psiPayer('2000000.01', 'offer')] });
  assert.deepEqual([near.source, near.rule], [79.99, 'section 87-20']);
  assert.equal(psi({ payers: [psiPayer('8000000', 'offer'), psiPayer('2000000', 'offer')] }).rule, 'subsection 87-15(3)');
  // 74.999...% fails the results test, 19.999...% fails the employment test.
  assert.equal(psi({ payers: [psiPayer('7499999.99', ...RESULT_TEST), psiPayer('2500000.01')] }).rule, 'subsection 87-15(1)');
  assert.equal(psi({ payers: [psiPayer('60'), psiPayer('40')], others: '19.99' }).employment, 19.99);
});

test('PSI refuses what it cannot work through', () => {
  assert.throws(() => calculations.psiDetermination({ ...psiAnswers(), earner: 'trust' }), { message: 'Choose who receives the income.' });
  assert.throws(() => calculations.psiDetermination({ ...psiAnswers(), payers: Array(6).fill(psiPayer('1')) }),
    { message: 'Enter up to 5 payers.' });
  assert.throws(() => psi({ payers: [psiPayer('1000000000'), psiPayer('0.01')] }),
    { message: 'The PSI from all payers together cannot exceed $1,000,000,000.' });
  assert.throws(() => psi({ payers: [psiPayer('-1')] }), { message: 'Enter an amount between 0 and 1000000000.' });
  assert.throws(() => psi({ payers: [psiPayer('100')], others: '100.01' }),
    { message: 'The market value of principal work by others cannot exceed the PSI entered.' });
});

// Subsections 85-35(1) and (2), 87-15(3) and 87-40(2), ITAA 1997 Compilation No. 268, read 22 November 2026,
// as the psi-test command of ryanduguid/australian-accounting (PR 792) applies them.
test('PSI puts a religious practitioner’s payment under subsection 85-35(2), apart from an employee’s', () => {
  const religious = psi({ earner: 'religious', payers: [psiPayer('100')] });
  assert.deepEqual([religious.rule, religious.effect, religious.psb], ['subsection 85-35(2)',
    'a payment to a religious practitioner, so the PSI rules do not apply', null]);
  assert.deepEqual(religious.steps.at(-1), ['Subsection 85-35(2): a payment to a religious practitioner', 'Yes, as you answered']);
  const employee = psi({ earner: 'employee', payers: [psiPayer('100')] });
  assert.deepEqual(employee.steps.at(-1), ['Subsection 85-35(1): received as an employee or office holder', 'Yes, as you answered']);
});

test('PSI counts the rows of one payer as one source and one unrelated client', () => {
  const same = (payer, row) => ({ ...payer, same: row });
  // The results test counts each row's income; the 80% rule counts the payer's rows together.
  const contracts = psi({ payers: [psiPayer('80', ...RESULT_TEST), same(psiPayer('20'), 1)] });
  assert.deepEqual([contracts.rule, contracts.results], ['subsection 87-18(1)', 80]);
  const short = psi({ payers: [psiPayer('74', ...RESULT_TEST), same(psiPayer('26'), 1)] });
  assert.deepEqual([short.rule, short.results, short.source], ['subsection 87-15(3)', 74, 100]);
  // A chain of rows is one payer: row 3 names row 2, which names row 1.
  const chain = psi({ payers: [psiPayer('40', 'offer'), same(psiPayer('20', 'offer'), 1), same(psiPayer('20', 'offer'), 2),
    psiPayer('20', 'offer')] });
  assert.deepEqual([chain.source, chain.unrelated, chain.rule], [80, 2, 'subsection 87-15(3)']);
  const apart = psi({ payers: [psiPayer('50', 'offer'), same(psiPayer('25', 'offer'), 1), psiPayer('25', 'offer')] });
  assert.deepEqual([apart.source, apart.unrelated, apart.rule], [75, 2, 'section 87-20']);
  for (const row of [0, 2, 1.5, '1']) {
    assert.throws(() => psi({ payers: [psiPayer('50'), same(psiPayer('50'), row)] }),
      { message: 'Payer 2 can be the same payer as an earlier row only.' });
  }
});

// Paragraph 87-20(1)(a) and the client labels of australian-accounting #930 (psi_test.clients_invalid and
// psi_test.clients_needed): the command's rules, over the rows with PSI.
test('PSI client labels count unrelated clients apart from payers, on every row or none', () => {
  const row = (amount, fields) => ({ ...psiPayer(amount, 'offer'), ...fields });
  // 2 payers that are each an associate of a third share its payer, but are 2 clients.
  const two = psi({ payers: [row('40', { client: 'A' }), row('30', { same: 1, client: 'B' }), row('30', { same: 1, client: 'B' })] });
  assert.deepEqual([two.source, two.unrelated], [100, 2]);
  const apart = psi({ payers: [row('50', { client: 'A' }), row('25', { same: 1, client: 'B' }), row('25', { client: 'C' })] });
  assert.deepEqual([apart.unrelated, apart.rule], [3, 'section 87-20']);
  // Without labels, 2 rows of one payer won by offers decide nothing until labelled.
  const message = /^The unrelated clients test decides the outcome/;
  assert.throws(() => psi({ payers: [row('50'), row('25', { same: 1 }), psiPayer('25')] }), { message });
  // Another test met, or 80% from one payer, settles it without labels.
  const settled = (answers) => {
    try {
      return psi(answers).rule;
    } catch (error) {
      return error.message;
    }
  };
  assert.equal(settled({ payers: [row('50'), row('25', { same: 1 }), psiPayer('25')], apprentice: true }), 'section 87-25');
  assert.equal(settled({ payers: [row('50'), row('25', { same: 1 }), psiPayer('25')], premises: ALL_PREMISES }), 'section 87-30');
  assert.equal(settled({ payers: [row('80'), row('20', { same: 1 })] }), 'subsection 87-15(3)');
  // One row won by an offer is not the case the labels settle.
  assert.equal(settled({ payers: [row('50'), psiPayer('50', 'associate')] }), 'subsection 87-15(1)');
  assert.throws(() => psi({ payers: [row('50', { client: 'A' }), row('50')] }),
    { message: 'Give every payer a client label for the unrelated clients test, or none.' });
  // A blank row is not a payer, so it needs no label.
  assert.equal(psi({ payers: [row('50', { client: 'A' }), row('50', { client: 'B' })] }).unrelated, 2);
  assert.throws(() => psi({ payers: [row('50', { client: 'A' }), row('50', { client: 'A' })] }),
    { message: 'Payer 2: rows with one client label are one entity or its associates, so they are the same payer.' });
  for (const client of ['', 'x'.repeat(101), 7]) {
    assert.throws(() => psi({ payers: [row('50', { client })] }), { message: 'Payer 1: a client label is 1 to 100 characters.' });
  }
  assert.equal(psi({ payers: [row('100', { client: '😀'.repeat(100) })] }).unrelated, 1);
  // The labels are checked before the earlier steps can stop, as the command checks its payers.
  assert.throws(() => psi({ mainly: false, payers: [row('50', { client: 'A' }), row('50')] }),
    { message: 'Give every payer a client label for the unrelated clients test, or none.' });
});

// The command this page ports, run on the same cases: see the fixture's engine line. Each refusal is
// matched to the command's code by the start of the page's message.
const PSI_CODES = [['Enter the principal', 'psi_test.agent_payments_invalid'], ['At least 75%', 'psi_test.agent_rules'],
  ['Enter the PSI', 'psi_test.no_psi'], ['The market value', 'psi_test.others_exceed_psi'],
  ['Give every payer', 'psi_test.clients_invalid'], ['The unrelated clients test', 'psi_test.clients_needed'],
  ['Enter up to', 'psi_test.payers_invalid']];
const psiCode = (call) => {
  try {
    calculations.psiDetermination(call);
  } catch (error) {
    if (/^Payer \d+: rows with one client label/.test(error.message)) return 'psi_test.clients_invalid';
    if (/^Payer \d+: a client label/.test(error.message)) return 'psi_test.payers_invalid';
    return (PSI_CODES.find(([start]) => error.message.startsWith(start)) ?? [null, error.message])[1];
  }
  return null;
};
test('PSI agrees with the australian-accounting psi-test command on every differential case', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./psi-test-engine-differential.json', import.meta.url), 'utf8'));
  assert.ok(cases.length > 300);
  const fixed = (v) => (v === null ? null : v.toFixed(2));
  const reached = new Set();
  for (const { case: source, call, refused, ...want } of cases) {
    reached.add(refused ?? want.rule);
    assert.equal(psiCode(call), refused ?? null, source);
    if (refused) continue;
    const r = calculations.psiDetermination(call);
    assert.deepEqual({ rule: r.rule, effect: r.effect.replaceAll('’', '\''), psb: r.psb, results: fixed(r.results),
      source: fixed(r.source), unrelated: r.unrelated, employment: fixed(r.employment) }, want, source);
  }
  for (const outcome of ['psi_test.clients_invalid', 'psi_test.clients_needed', 'psi_test.payers_invalid', 'section 87-20']) {
    assert.ok(reached.has(outcome), outcome);
  }
});

test('PSI checks an agent’s payments before any outcome, and the 75% rule after the results test', () => {
  const agent = (fields) => psi({ agent: true, commission: '100.01', principal: '100', payers: [psiPayer('100')], ...fields });
  const message = 'Enter the principal’s payments and the part of them that is commission or performance fees.';
  for (const fields of [{}, { determination: true }, { mainly: false }, { earner: 'employee' }, { earner: 'religious' }]) {
    assert.throws(() => agent(fields), { message }, JSON.stringify(fields));
  }
  assert.equal(psi({ agent: true, commission: '75', principal: '100', payers: [psiPayer('100', ...RESULT_TEST)] }).rule,
    'subsection 87-18(1)');
  // The commission and the principal's payments do not count without an agent.
  assert.equal(psi({ commission: '100.01', principal: '0', determination: true, payers: [psiPayer('100')] }).rule,
    'paragraph 87-15(1)(a)');
});

test('PSI form passes a row’s payer to the steps and the inputs line', () => {
  const html = readFileSync(new URL('../_includes/calculators/psi-determination.html', import.meta.url), 'utf8');
  assert.equal(html.match(/<select name="same-1"/), null);
  for (let row = 2; row <= 5; row++) {
    const options = html.match(new RegExp(`<select name="same-${row}">(.*?)</select>`))[1];
    assert.deepEqual([...options.matchAll(/value="(\d*)"/g)].map(([, value]) => value),
      ['', ...Array.from({ length: row - 1 }, (_, i) => String(i + 1))]);
  }
  // Subsection 85-35(2) covers only payments section 12-47 of Schedule 1 to the TAA 1953 describes.
  assert.match(html, /<input type="radio" name="earner" value="religious" \/> The individual, as a religious practitioner paid by an enterprise for work in their vocation as a member of a religious institution</);
  assert.match(html, /done as a member of a religious institution \(subsection 85-35\(2\) and section 12-47 of Schedule 1 to the Taxation Administration Act 1953\); check any other PSI they earn as a contractor\./);
  // Linked rows are one payer for section 87-20 unless every payer with PSI has a client label.
  assert.match(html, /so 2 payers that are each an associate of a third, but not of each other, can count as 2 clients \(paragraph 87-20\(1\)\(a\)\)\./);
  for (let row = 1; row <= 5; row++) assert.match(html, new RegExp(`<input name="client-${row}" type="text" maxlength="100"`));
  const labelled = { ...formDefaults(html), 'amount-1': '40', 'offer-1': true, 'client-1': ' A ', 'amount-2': '30', 'offer-2': true,
    'same-2': '1', 'client-2': 'B', 'amount-3': '30', 'client-3': 'C', 'result-1': false, 'tools-1': false, 'defects-1': false };
  const clients = calculations.psiDeterminationResult((name) => labelled[name], (name) => labelled[name], String);
  assert.match(clients.inputs, /payer 1 40, client A, ticked: won by a public offer; payer 2 30, same payer as payer 1, client B, ticked: won by a public offer;/);
  assert.equal(clients.rows[0][1], `Section 87-20: ${PSB}`);
  const fields = { ...formDefaults(html), 'amount-1': '74', 'amount-2': '26', 'same-2': '1' };
  const view = calculations.psiDeterminationResult((name) => fields[name], (name) => fields[name], String);
  assert.match(view.inputs, /; payer 2 26, same payer as payer 1, ticked: none;/);
  assert.equal(view.rows[0][1], `Subsection 87-15(3): ${ONE_SOURCE}`);
  const religious = calculations.psiDeterminationResult((name) => ({ ...fields, earner: 'religious' })[name],
    (name) => fields[name], String);
  assert.equal(religious.inputs, 'Received by the individual as a religious practitioner, mainly a reward for personal efforts or skills');
});

test('PSI page states its consequences, sources and the expense allocation it leaves out', () => {
  const html = readFileSync(new URL('../_includes/calculators/psi-determination.html', import.meta.url), 'utf8');
  const fields = formDefaults(html);
  const view = calculations.psiDeterminationResult((name) => fields[name], (name) => fields[name],
    (value) => `$${value.toLocaleString('en-AU', { minimumFractionDigits: 2 })}`);
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]+)" rows="([^"]+)" principal="(\d+)" note="([^"]+)" %\}/);
  assert.deepEqual([view.inputs, view.rows.map((row) => row.join('|')).join(';'), String(view.principal), view.note],
    example.slice(1));
  assert.match(view.note, /^The PSI is still reported in the tax return, and Part IVA can still apply/);
  // Without liability for defects the results test fails, so the Division 85 or 86 consequences show.
  const noDefects = (name) => name !== 'defects-1' && fields[name];
  const soleTrader = calculations.psiDeterminationResult((name) => fields[name], noDefects, String);
  assert.match(soleTrader.note, /^Division 85 stops a deduction an employee could not claim \(section 85-10\)/);
  const entity = calculations.psiDeterminationResult((name) => ({ ...fields, earner: 'entity' })[name], noDefects, String);
  assert.match(entity.note, /^Section 86-15 puts the entity’s PSI, less the deductions section 86-20 allows/);
  assert.match(html, /Compilation No\. 268 of 1 October 2026, read 22 November 2026/);
  assert.match(html, /which replaced TR 2001\/7 and TR 2001\/8 \(paragraph 30\)/);
  assert.match(html, /The checker does not allocate expenses across PSI, business income and other income\./);
  assert.match(html, /so any split is practice rather than law/);
});

// Redundancy and ETP withholding. Schedule 11, 'Tax table for employment termination payments', in the
// Taxation Administration (Withholding Schedules) Instrument 2026 (F2026L00716, in force, no later
// replacement), read on legislation.gov.au 15 November 2026, and on the ATO's page (last updated
// 17 June 2026), read 15 November 2026 at 12:13 AEDT:
// https://www.ato.gov.au/tax-rates-and-codes/payg-withholding-schedule-11-tax-table-for-employment-termination-payments
// 'The ETP cap amount for the 2026–27 income year is $270,000'; 'The whole-of-income cap amount for the
// 2026–27 income year is $180,000'; note 1: 'The tax-free base limit for the 2026–27 income year is $13,598
// plus $6,801 for each completed year of service'; Table A: 32% under preservation age and 17% at or over
// it up to the cap, 47% above it; preservation age 'by the end of the income year'.
const SCHEDULE_11 = { yearEnd: '2027-06-30', etpCap: '270000', wholeOfIncomeCap: '180000', baseAmount: '13598',
  serviceAmount: '6801', rateUnder: '32', rateReached: '17', rateAbove: '47' };
const etpHtml = readFileSync(new URL('../_includes/calculators/termination-payment.html', import.meta.url), 'utf8');
// The form's data attributes, as assets/accounting-pages.mjs passes them in form.dataset.
const etpYear = Object.fromEntries([...etpHtml.match(/<form [^>]*>/)[0].matchAll(/ data-([a-z-]+)="([^"]*)"/g)]
  .filter(([, name]) => name !== 'calculator')
  .map(([, name, value]) => [name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value]));
const noEtp = { redundancy: '0', years: '0', excluded: '0', nonExcluded: '0', other: '0', born: '1996-08-01' };
const etp = (fields, year = etpYear) => calculations.terminationPayment({ ...noEtp, ...fields }, year);
const longDate = (iso) => new Date(`${iso}T00:00:00Z`)
  .toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
Object.assign(LABELS, { taxFreeLimit: 'tax-free limit', taxFree: 'tax-free part', excluded: 'code R taxable component',
  excludedWithholding: 'withheld from code R', wholeOfIncomeCap: 'whole-of-income cap left', cap: 'code O cap',
  nonExcludedWithholding: 'withheld from code O', withholding: 'total withheld' });
Object.assign(INPUTS, { terminationPayment: (payment, year) => {
  assert.deepEqual(year, SCHEDULE_11);
  return `Redundancy payment ${dollars(payment.redundancy)} after ${payment.years} ${payment.years === '1' ? 'year' : 'years'}, `
    + `other code R ${dollars(payment.excluded)}, code O ${dollars(payment.nonExcluded)}, other payments ${dollars(payment.other)}, `
    + `born ${longDate(payment.born)}`;
} });
Object.assign(FORM_CALLS, { terminationPayment: (f) => [{ redundancy: f.redundancy, years: f.years, excluded: f.excluded,
  nonExcluded: f['non-excluded'], other: f.other, born: f.born }, etpYear] });

test('the ETP form carries Schedule 11’s caps, amounts and rates for 2026-27', () => {
  assert.deepEqual(etpYear, SCHEDULE_11);
});

// Example 1 gives only the ETP, the part of a genuine redundancy payment over its limit, so it is
// entered as a code R amount. Ages are those the examples give.
test('ETP withholding agrees with Schedule 11’s 4 examples', () => {
  // Example 1, Lloyd, 41: 'BigBiz withholds $14,400 from Lloyd’s ETP. This is 32% of ... $45,000.'
  assert.equal(etp({ excluded: '45000', born: '1985-01-01' }).withholding, 14400);
  // Example 2, Jane, 50, paid $84,000: whole-of-income cap '$96,000'; 'SmallBiz withholds $3,200'.
  const jane = etp({ nonExcluded: '10000', other: '84000', born: '1976-01-01' });
  assert.deepEqual([jane.wholeOfIncomeCap, jane.cap, jane.withholding], [96000, 96000, 3200]);
  // Example 3, Chris, paid $50,000 of leave and $50,000 of wages: '$25,600 ($80,000 × 32%) plus
  // $18,800 ($40,000 × 47%)', '$44,400'.
  const chris = etp({ nonExcluded: '120000', other: '100000' });
  assert.deepEqual([chris.cap, chris.withholding], [80000, 44400]);
  // Example 4, Alec, 30, paid $140,000: '$48,000 less $47,603 due to the 5 years of service', 'withholds
  // $127 (32% of $397)', then the gratuity's cap is the $40,000 whole-of-income cap, below 'the ETP cap of
  // $269,603', and 'withholds ... $5,657 from the $17,678 gratuity part'.
  const alec = etp({ redundancy: '48000', years: '5', nonExcluded: '17678', other: '140000' });
  assert.deepEqual([alec.taxFreeLimit, alec.taxFree, alec.excluded, alec.excludedWithholding, alec.wholeOfIncomeCap,
    alec.cap, alec.nonExcludedWithholding, alec.withholding, alec.reached, alec.rate],
  [47603, 47603, 397, 127, 40000, 40000, 5657, 5784, false, 32]);
});

// Schedule 11's table: born before 1 July 1960, 55; each later year from 1 July, a year more; after
// 30 June 1964, 60. Each row's first and last birthday reaches its age on that birthday, not the day before.
test('preservation age follows Schedule 11’s table and counts if reached by the year’s last day', () => {
  for (const [born, age] of [['1950-01-01', 55], ['1960-06-30', 55], ['1960-07-01', 56], ['1961-06-30', 56],
    ['1961-07-01', 57], ['1962-07-01', 58], ['1963-07-01', 59], ['1964-06-30', 59], ['1964-07-01', 60], ['1996-08-01', 60]]) {
    const birthday = `${Number(born.slice(0, 4)) + age}${born.slice(4)}`;
    const dayBefore = new Date(Date.parse(`${birthday}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    assert.equal(etp({ born }, { ...etpYear, yearEnd: birthday }).reached, true, born);
    assert.equal(etp({ born }, { ...etpYear, yearEnd: dayBefore }).reached, false, born);
  }
  assert.deepEqual([etp({ born: '1967-06-30' }).rate, etp({ born: '1967-07-01' }).rate], [17, 32]);
});

// Worked by hand: each part rounds on its own, so $1.57 of each at 32% ($0.5024) withholds $1 twice,
// where their $3.14 together would withhold $1; 17% of $26.47 is $4.4999, so $4.
test('ETP withholding rounds each part to the nearest dollar, 50 cents up', () => {
  assert.deepEqual([etp({ excluded: '1.57', nonExcluded: '1.57' }).withholding, etp({ nonExcluded: '3.14' }).withholding], [2, 1]);
  assert.equal(etp({ nonExcluded: '26.47', born: '1960-06-30' }).withholding, 4);
  // Over the cap: $10,000 of other payments leave a $170,000 cap; $200,000 is $54,400 + $14,100.
  assert.equal(etp({ nonExcluded: '200000', other: '10000' }).withholding, 54400 + 14100);
  // Other payments over $180,000 leave no whole-of-income cap, so all of code O is at 47%.
  const over = etp({ nonExcluded: '1000', other: '200000' });
  assert.deepEqual([over.wholeOfIncomeCap, over.cap, over.withholding], [0, 0, 470]);
});

test('ETP withholding refuses an impossible date of birth and years of service outside 0 to 150', () => {
  for (const born of ['', '1996-02-30', '1899-12-31', '2027-07-01', '1 August 1996']) {
    assert.throws(() => etp({ born }), { message: 'Enter a valid date of birth from 1900 to the end of the income year.' }, born);
  }
  assert.equal(etp({ born: '2027-06-30' }).reached, false);
  for (const years of ['-1', '151', '2.5']) {
    assert.throws(() => etp({ years }), { message: 'Enter a whole number between 0 and 150.' }, years);
  }
  assert.equal(etp({ redundancy: '1000000', years: '150' }).taxFreeLimit, 13598 + 150 * 6801);
});

// PCG 2021/4, read 15 November 2026 (updated guideline of 19 June 2024):
// https://www.ato.gov.au/law/view/document?docid=COG/PCG20214/NAT/ATO/00001
// Each case study in the appendix: entitlement, amount the IPP returns, the tax of every recipient
// on the firm income as its effective tax rate formula adds them, the guideline's 2 percentages,
// its scores and its zone. Case study 2's 54.5% is rounded to one place there.
const PCG_CASE_STUDIES = [
  ['1 Nicolas', '600000', '330000', [119167, 70200], [55, 31.56], [4, 3], 7, 'green'],
  ['2 Donald', '880000', '480000', [186667, 83200, 16467], [54.5, 32.54], [4, 3], 7, 'green'],
  ['3 Hilary', '250000', '162500', [45192, 22750], [65, 27.18], [3, 4], 7, 'green'],
  ['4 Bernie', '500000', '325000', [116916, 49817], [65, 33.35], [3, 3], 6, 'green'],
  ['5 Frank', '500000', '300000', [105666, 52000], [60, 31.53], [4, 3], 7, 'green'],
  ['8 Maria', '600000', '360000', [132667, 51667, 15600], [60, 33.32], [4, 3], 7, 'green'],
  ['9 David', '600000', '300000', [105667, 78000], [50, 30.61], [4, 3], 7, 'green'],
  ['10 Astrid', '400000', '200000', [60667, 40567, 13000], [50, 28.56], [4, 4], 8, 'amber'],
  ['11 Yan', '400000', '300000', [105667, 26000], [75, 32.92], [3, 3], 6, 'green'],
  ['12 Benjamin', '600000', '300000', [105667, 52000, 22967], [50, 30.11], [4, 3], 7, 'green'],
];
const pcgArrangement = (fields) => ({ gateway1: true, gateway2: true, entitlement: '1000', returned: '0', tax: '0',
  factor3: false, remuneration: '0', benchmark: '0', ...fields });
for (const [name, entitlement, returned, taxes, [share, rate], [factor1, factor2], total, zone] of PCG_CASE_STUDIES) {
  test(`PCG 2021/4 scores case study ${name} as the guideline does`, () => {
    const tax = String(taxes.reduce((sum, amount) => sum + amount, 0));
    const result = calculations.pcgRisk(pcgArrangement({ entitlement, returned, tax }));
    assert.equal(Math.trunc(result.returned * 10) / 10, share);
    assert.deepEqual([result.taxRate, result.factor1, result.factor2, result.total, result.zone],
      [rate, factor1, factor2, total, zone]);
    assert.equal(result.factor3, null);
  });
}

// Case study 7: '($360,000 ÷ $350,000) × 100 = 103%', a factor 3 score of 3, aggregate 10, green on all 3.
// Case study 6: Felix returns all of his $65,000, so he is green with no other factor (paragraphs 81, 154).
test('PCG 2021/4 scores case studies 7 and 6, which use factor 3 and the whole entitlement', () => {
  assert.deepEqual(calculations.pcgRisk(pcgArrangement({ entitlement: '600000', returned: '360000',
    tax: String(132667 + 51667 + 15600), factor3: true, remuneration: '360000', benchmark: '350000' })),
  { returned: 60, factor1: 4, taxRate: 33.32, factor2: 3, benchmarkShare: 102.86, factor3: 3, total: 10, zone: 'green' });
  assert.deepEqual(calculations.pcgRisk(pcgArrangement({ entitlement: '65000', returned: '65000', tax: '11592' })),
    { returned: 100, factor1: 1, taxRate: null, factor2: null, benchmarkShare: null, factor3: null, total: null, zone: 'green' });
});

// Table 1 at paragraph 76, band by band: each boundary percentage of $100, one cent above it and,
// where the band includes its boundary, one cent below. Written from the table, not the engine.
const PCG_BOUNDARIES = {
  factor1: [['90.01', 1], ['90', 2], ['75.01', 2], ['75', 3], ['60.01', 3], ['60', 4], ['50', 4], ['49.99', 5],
    ['25.01', 5], ['25', 6], ['0', 6]],
  factor2: [['40.01', 1], ['40', 2], ['35.01', 2], ['35', 3], ['30', 3], ['29.99', 4], ['25.01', 4], ['25', 5],
    ['20.01', 5], ['20', 6], ['0', 6]],
  factor3: [['200.01', 1], ['200', 2], ['150.01', 2], ['150', 3], ['100.01', 3], ['100', 4], ['90.01', 4],
    ['90', 5], ['70.01', 5], ['70', 6], ['0', 6]],
};
for (const [factor, cases] of Object.entries(PCG_BOUNDARIES)) {
  test(`PCG 2021/4 ${factor} changes score at each boundary in Table 1`, () => {
    for (const [percent, score] of cases) {
      const fields = { factor1: { returned: percent, tax: '30' }, factor2: { returned: '55', tax: percent },
        factor3: { returned: '55', tax: '30', factor3: true, remuneration: percent, benchmark: '100' } }[factor];
      assert.equal(calculations.pcgRisk(pcgArrangement({ entitlement: '100', ...fields }))[factor], score, percent);
    }
  });
}

// Table 2 at paragraph 78: every aggregate either side of each zone boundary.
test('PCG 2021/4 zones follow Table 2 for 2 factors and for all 3', () => {
  for (const [fields, total, zone] of [
    [{ returned: '55', tax: '31' }, 7, 'green'], [{ returned: '55', tax: '28' }, 8, 'amber'],
    [{ returned: '40', tax: '28' }, 9, 'red'], [{ returned: '10', tax: '0' }, 12, 'red'],
    [{ returned: '55', tax: '31', factor3: true, remuneration: '120' }, 10, 'green'],
    [{ returned: '55', tax: '31', factor3: true, remuneration: '95' }, 11, 'amber'],
    [{ returned: '55', tax: '31', factor3: true, remuneration: '80' }, 12, 'amber'],
    [{ returned: '55', tax: '31', factor3: true, remuneration: '50' }, 13, 'red'],
    [{ returned: '95', tax: '45', factor3: true, remuneration: '250' }, 3, 'green'],
  ]) {
    const result = calculations.pcgRisk(pcgArrangement({ entitlement: '100', benchmark: '100', ...fields }));
    assert.deepEqual([result.total, result.zone], [total, zone], JSON.stringify(fields));
  }
});

test('PCG 2021/4 refuses a failed gateway and figures it cannot score', () => {
  for (const [fields, message] of [
    [{ gateway1: false }, 'The arrangement fails Gateway 1, so PCG 2021/4 gives it no risk score.'],
    [{ gateway1: false, gateway2: false }, 'The arrangement fails Gateway 1, so PCG 2021/4 gives it no risk score.'],
    [{ gateway2: false }, 'The arrangement fails Gateway 2, so PCG 2021/4 gives it no risk score.'],
    [{ gateway1: 'yes' }, 'The arrangement fails Gateway 1, so PCG 2021/4 gives it no risk score.'],
    [{ entitlement: '0' }, 'Enter a profit entitlement above nil.'],
    [{ returned: '1000.01' }, 'The amount returned cannot exceed the profit entitlement.'],
    [{ tax: '1000.01' }, 'The tax cannot exceed the firm income.'],
    [{ factor3: true, remuneration: '10' }, 'Enter a commercial benchmark above nil.'],
    [{ tax: '-1' }, 'Enter an amount between 0 and 1000000000.'],
    [{ factor3: 'false' }, 'Factor 3 must be true or false.'],
    [{ factor3: undefined }, 'Factor 3 must be true or false.'],
  ]) {
    assert.throws(() => calculations.pcgRisk(pcgArrangement(fields)), { message }, JSON.stringify(fields));
  }
});

// PCG 2021/4 allocation, with each recipient's tax worked out (assets/pcg-2021-4.mjs). The guideline
// as updated 19 June 2024, read 17 November 2026 at the URL above. Paragraph 122: the case studies
// use 2020-21 rates; footnote 7: a corporate taxpayer is a base rate entity at 26%. Every figure
// below is the guideline's own, from its text or the alt text of its effective tax rate formulas.
const pcgAllocationHtml = readFileSync(new URL('../_includes/calculators/pcg-2021-4-allocation.html', import.meta.url), 'utf8');
// Each year radio's data, as assets/accounting-pages.mjs passes the checked one.
const pcgYears = Object.fromEntries([...pcgAllocationHtml.matchAll(
  /name="year" value="([^"]+)" data-scale="([^"]+)" data-base-rate="([^"]+)" data-company-rate="([^"]+)"/g)]
  .map(([, year, scale, baseRate, companyRate]) => [year, { scale, baseRate, companyRate }]));
const PCG_WHO = { individual: 'individual', 'base-rate-company': 'base rate company', company: 'company', other: 'other',
  none: 'not used' };
Object.assign(INPUTS, { pcgAllocation: (a, year) => [`${year} rates`,
  a.gateway1 && a.gateway2 ? 'gateways passed' : `Gateway ${a.gateway1 ? 2 : 1} failed`,
  ...a.recipients.flatMap((r, i) => (r.kind === 'none' && [r.firm, r.deductions, r.other].every((v) => v === '0') ? []
    : [`${i ? `associate ${i} ${PCG_WHO[r.kind]}` : 'IPP'} ${dollars(r.firm)}`
      + `${r.deductions === '0' ? '' : ` less ${dollars(r.deductions)} firm deductions`}${r.other === '0' ? '' : `, other ${dollars(r.other)}`}`])),
  ...(a.factor3 ? [`benchmark ${dollars(a.benchmark)}`] : [])].join('; ') });
Object.assign(FORM_CALLS, { pcgAllocation: (f) => [{ gateway1: f.gateway1 === 'yes', gateway2: f.gateway2 === 'yes',
  factor3: f.factor3 === 'yes', benchmark: f.benchmark, recipients: Array.from({ length: 6 }, (_, i) => ({
    kind: i ? f[`kind-${i}`] : 'individual', firm: f[`firm-${i}`], deductions: f[`deductions-${i}`], other: f[`other-${i}`] })) },
f.year] });
Object.assign(ENGINE_LABELS, { pcgAllocation: { ...PCG_SHOWN, firmIncome: 'firm income', tax: 'tax counted' } });

const pcgRecipient = ([kind, firm, other = '0', deductions = '0']) => ({ kind, firm, deductions, other });
const pcgAllocate = (recipients, fields = {}, year = '2020-21') => calculations.pcgAllocation({ gateway1: true,
  gateway2: true, factor3: false, benchmark: '0', ...fields, recipients: recipients.map(pcgRecipient) }, pcgYears[year]);

// Each case study: its recipients (the IPP first), the tax the guideline gives each, its effective
// tax rate, scores, aggregate and zone. Case study 4 counts Bernie's and Jane's $20,225 shares of the rental loss
// as other income less deductions; the guideline disregards them (paragraph 144), and paragraph 85(a) does too.
const PCG_ALLOCATED = [
  ['1 Nicolas', [['individual', '330000'], ['base-rate-company', '270000']], [119167, 70200], 31.56, [4, 3], 7, 'green'],
  ['2 Donald', [['individual', '480000'], ['base-rate-company', '320000'], ['individual', '80000']],
    [186667, 83200, 16467], 32.54, [4, 3], 7, 'green'],
  ['3 Hilary', [['individual', '162500'], ['base-rate-company', '87500']], [45192, 22750], 27.18, [3, 4], 7, 'green'],
  ['4 Bernie', [['individual', '325000', '-20225'], ['individual', '175000', '-20225']], [116916, 49817], 33.35, [3, 3], 6, 'green'],
  ['5 Frank', [['individual', '300000'], ['base-rate-company', '200000']], [105666, 52000], 31.53, [4, 3], 7, 'green'],
  ['8 Maria', [['individual', '360000'], ['individual', '180000'], ['base-rate-company', '60000']],
    [132667, 51667, 15600], 33.32, [4, 3], 7, 'green'],
  ['9 David', [['individual', '300000'], ['base-rate-company', '300000']], [105667, 78000], 30.61, [4, 3], 7, 'green'],
  ['10 Astrid', [['individual', '200000'], ['individual', '150000'], ['base-rate-company', '50000']],
    [60667, 40567, 13000], 28.56, [4, 4], 8, 'amber'],
  ['11 Yan', [['individual', '300000'], ['base-rate-company', '100000']], [105667, 26000], 32.92, [3, 3], 6, 'green'],
  ['12 Benjamin', [['individual', '300000'], ['individual', '100000'], ['base-rate-company', '200000']],
    [105667, 22967, 52000], 30.11, [4, 3], 7, 'green'],
];
for (const [name, recipients, taxes, rate, [factor1, factor2], total, zone] of PCG_ALLOCATED) {
  test(`PCG 2021/4 allocation works out case study ${name}’s tax and scores as the guideline does`, () => {
    const result = pcgAllocate(recipients);
    // The 2020-21 scale gives $116,917 on Bernie's $325,000 and $105,667 on Frank's $300,000, as it
    // does for David, Yan and Benjamin; the guideline prints each $1 less, with the same rate.
    const printed = { '4 Bernie': [1, 0], '5 Frank': [1, 0] }[name] ?? taxes.map(() => 0);
    assert.deepEqual(result.recipients.map((one) => one.tax), taxes.map((tax, i) => tax + printed[i]));
    assert.deepEqual([result.taxRate, result.factor1, result.factor2, result.total, result.zone],
      [rate, factor1, factor2, total, zone]);
  });
}

// Case study 7: Jacinta, her spouse and a company; '($360,000 ÷ $350,000) × 100 = 103%', a factor 3
// score of 3 and an aggregate of 10, green on all 3. Case study 6: Felix returns all $65,000 and pays
// $11,592, green with no other factor (paragraphs 81, 152 to 154).
test('PCG 2021/4 allocation scores case study 7 on all 3 factors and case study 6 on the whole entitlement', () => {
  const jacinta = pcgAllocate([['individual', '360000'], ['individual', '180000'], ['base-rate-company', '60000']],
    { factor3: true, benchmark: '350000' });
  assert.deepEqual(jacinta.recipients.map((one) => one.tax), [132667, 51667, 15600]);
  assert.deepEqual([jacinta.taxRate, jacinta.benchmarkShare, jacinta.factor3, jacinta.total, jacinta.zone],
    [33.32, 102.86, 3, 10, 'green']);
  const felix = pcgAllocate([['individual', '65000']]);
  assert.deepEqual([felix.recipients[0].tax, felix.factor1, felix.total, felix.zone], [11592, 1, null, 'green']);
});

// Example 4 (paragraphs 87 to 93): the IPP's $240,667 on $600,000; associate 1 $22,967; associate 2
// $33,850 under 85(b) ($40,567 less $6,717); associates 3 and 4 $22,967 under 85(a), as (b) gives
// $6,717 and nil; associate 5 $22,967 under both. '... multiply by 100 equals 33.3%'.
test('PCG 2021/4 allocation follows example 4 recipient by recipient', () => {
  const result = pcgAllocate([['individual', '600000'], ['individual', '100000'], ['individual', '100000', '50000'],
    ['individual', '100000', '-50000'], ['individual', '100000', '-100000'], ['individual', '100000']]);
  assert.deepEqual(result.recipients, [{ tax: 240667, rule: '85(a)' }, { tax: 22967, rule: '85(a)' },
    { tax: 33850, rule: '85(b)' }, { tax: 22967, rule: '85(a)' }, { tax: 22967, rule: '85(a)' }, { tax: 22967, rule: '85(a)' }]);
  assert.deepEqual([result.firmIncome, result.tax, Math.round(result.taxRate * 10) / 10], [1100000, 366385, 33.3]);
});

// Example 5 (paragraph 94): $600,000 from the firm, a $40,000 firm-related interest deduction and $50,000
// of other income. Under 85(a) the tax on $560,000 is $222,667; under 85(b) it is $245,167 less $6,717,
// $238,450, which counts. Example 6 (paragraphs 98 and 99): $60,667 on a $200,000 salary, 30.33%, and
// $14,842 on a $75,000 salary, 19.79%; its FBT is outside this calculator.
test('PCG 2021/4 allocation follows examples 5 and 6', () => {
  assert.deepEqual(pcgAllocate([['individual', '600000', '50000', '40000']]).recipients, [{ tax: 238450, rule: '85(b)' }]);
  assert.deepEqual(pcgAllocate([['individual', '600000', '0', '40000']]).recipients, [{ tax: 222667, rule: '85(a)' }]);
  for (const [salary, tax, rate] of [['200000', 60667, 30.33], ['75000', 14842, 19.79]]) {
    const ipp = pcgAllocate([['individual', salary]]);
    assert.equal(ipp.recipients[0].tax, tax);
    assert.equal(Math.round(tax / Number(salary) * 10000) / 100, rate);
  }
});

// The site's individual income tax table, rows 'resident_tax' for each year the form offers. Company
// rates: ATO 'Tax rates 2011–12 to 2020–21' (26%) and 'Tax rates 2022–23' to 'Tax rates 2025–26' (25%),
// read 17 November 2026; for 2026-27, Income Tax Rates Act 1986 s 23(2), Compilation No. 66 (1 July 2026),
// read 17 November 2026: 'if the company is a base rate entity for a year of income—25%; or otherwise—30%'.
test('PCG 2021/4 allocation years carry the site’s resident scales and the company rates', () => {
  const rows = readFileSync(new URL('../rates/individual-income-tax/individual-income-tax-rates.csv', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).map((line) => line.split(',')).filter(([, component]) => component === 'resident_tax');
  assert.deepEqual(Object.keys(pcgYears), ['2026-27', '2025-26', '2024-25', '2023-24', '2022-23', '2020-21']);
  for (const [year, { scale, baseRate, companyRate }] of Object.entries(pcgYears)) {
    assert.equal(scale, rows.filter(([income]) => income === year).map(([, , from, , base, rate]) => `${from},${base},${rate}`)
      .join(';'), year);
    assert.deepEqual([baseRate, companyRate], [year === '2020-21' ? '26' : '25', '30'], year);
  }
});

// Worked by hand on the 2020-21 scale: $45,000.02 is 2 cents into the 32.5% band, 0.65 cents, so 1 cent;
// $45,000.01 gives 0.325 cents, so none. A company at 30% on $0.05 owes 1.5 cents, so 2 cents.
test('PCG 2021/4 allocation rounds each tax half up to the cent and counts nil on a firm loss', () => {
  const tax = (recipients) => pcgAllocate(recipients).recipients.map((one) => one.tax);
  assert.deepEqual(tax([['individual', '45000.02']]), [5092.01]);
  assert.deepEqual(tax([['individual', '45000.01']]), [5092]);
  assert.deepEqual(tax([['individual', '1'], ['company', '0.05']]), [0, 0.02]);
  assert.deepEqual(tax([['individual', '100'], ['individual', '100', '0', '200']]), [0, 0]);
});

test('PCG 2021/4 allocation refuses recipients and figures it cannot use', () => {
  const ipp = ['individual', '300000'];
  for (const [recipients, message, year = '2020-21'] of [
    [[['base-rate-company', '300000']], 'The IPP is an individual.'],
    [[ipp, ['trust', '1']], 'Choose who each associate is.'],
    [[ipp, ['toString', '1']], 'Choose who each associate is.'],
    [[ipp, ['none', '0', '-1']], 'Associate 1 is marked not used but has amounts; choose who it is or set them to 0.'],
    [[ipp, ipp, ipp, ['other', '0']], 'Associate 3 is a recipient this calculator cannot tax; work out its tax yourself '
      + 'and enter the total in the PCG 2021/4 risk scorer.'],
    [[], 'Enter the IPP and up to 5 associates.'],
    [Array(7).fill(ipp), 'Enter the IPP and up to 5 associates.'],
    [[['individual', '600000000'], ['individual', '400000000.01']],
      'The firm income of all recipients together cannot exceed $1,000,000,000.'],
    [[['individual', '0']], 'Enter a profit entitlement above nil.'],
    [[['individual', '1', '-1000000000.01']], 'Enter an amount between -1000000000 and 1000000000.'],
    [[ipp], 'This income year’s tax rates are not usable.', '2021-22'],
  ]) {
    assert.throws(() => pcgAllocate(recipients, {}, year), { message }, JSON.stringify(recipients));
  }
  const year = pcgYears['2026-27'];
  for (const broken of [{ ...year, scale: year.scale.replace('0,0,0;', '') }, { ...year, scale: '0,0,0;100,0,15;50,0,30' },
    { ...year, scale: year.scale.replace(',15;', ',15.125;') }, { ...year, baseRate: '' }, { ...year, companyRate: '101' }]) {
    assert.throws(() => calculations.pcgAllocation({ gateway1: true, gateway2: true, factor3: false, benchmark: '0',
      recipients: [pcgRecipient(ipp)] }, broken), { message: 'This income year’s tax rates are not usable.' }, JSON.stringify(broken));
  }
});

// General interest charge, Taxation Administration Act 1953 ss 8AAC and 8AAD (Compilation No. 227,
// 1 October 2026), read 15 November 2026: https://www.legislation.gov.au/C1953A00001/latest/text
// A day's rate is the annual rate divided by the days in the calendar year, applied to the debt and
// the GIC still unpaid at the end of the day.
//
// $1,000 by 3 monthly instalments from 1 October 2026, worked by hand at 11.51% (October to December
// 2026, 365 days): one day's growth g = 1 + 0.1151 / 365 = 1.000315342466. The instalments fall on
// 1 October, 1 November (31 days later) and 1 December (30 days later), so an equal instalment P
// clears the debt when 1000 x g^61 = P x (g^61 + g^30 + 1), and P = 1000 x 1.019414 / 3.028907 =
// 336.5616: $336.56, rounded down to the cent.
//   1 October:  1000.00 - 336.56 = 663.44, which grows by g^31 = 1.009822 to 669.9563 on 1 November.
//   1 November: 669.9563 - 336.56 = 333.3963, which grows by g^30 = 1.009504 to 336.5648 on 1 December.
//   1 December: the final instalment pays 336.5648, which is $336.56.
// Total paid 336.56 + 336.56 + 336.56 = $1,009.68, so the plan costs $9.68 of GIC over paying now.
test('GIC on 3 monthly instalments matches the hand-worked example', () => {
  const g = 1 + 0.1151 / 365;
  const exact = 1000 * g ** 61 / (g ** 61 + g ** 30 + 1);
  assert.equal(Math.floor(exact * 100) / 100, 336.56);
  const second = (1000 - 336.56) * g ** 31 - 336.56;
  assert.equal(Math.round(second * g ** 30 * 100) / 100, 336.56);
  assert.deepEqual(calculations.gicPaymentPlan({ debt: '1000', start: '2026-10-01', count: '3', frequency: 'monthly',
    assumedRate: '11.51' }), { instalment: 336.56, final: 336.56, totalPaid: 1009.68, gic: 9.68, lastDate: '2026-12-01',
    assumedDays: 0 });
});

// The rate table CSV is the ATO's list, read 15 November 2026 from
// https://www.ato.gov.au/tax-rates-and-codes/general-interest-charge-rates (last updated 4 September 2026).
const GIC_SOURCE = 'https://www.ato.gov.au/tax-rates-and-codes/general-interest-charge-rates';
const gicCsv = readFileSync(new URL('../rates/general-interest-charge/general-interest-charge-rates.csv', import.meta.url), 'utf8')
  .trim().split(/\r?\n/);
const gicRows = gicCsv.slice(1).map((line) => Object.fromEntries(line.split(',').map((cell, i) => [gicCsv[0].split(',')[i], cell])));
test('GIC rate CSV: contiguous quarters from July 1999, each daily rate from its annual rate, each with its source', () => {
  assert.equal(gicCsv[0], 'quarter_start,quarter_end,annual_rate_percent,daily_rate_percent,source_url,checked_at');
  const oldest = [...gicRows].reverse();
  assert.equal(oldest[0].quarter_start, '1999-07-01');
  oldest.forEach((row, i) => {
    const start = new Date(`${row.quarter_start}T00:00:00Z`);
    assert.equal(start.getUTCDate(), 1, row.quarter_start);
    assert.equal(start.getUTCMonth() % 3, 0, row.quarter_start);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3, 0)).toISOString().slice(0, 10);
    assert.equal(row.quarter_end, end, row.quarter_start);
    if (i > 0) assert.equal(Date.parse(row.quarter_start) - Date.parse(oldest[i - 1].quarter_end), 86400000);
    // The ATO's daily rate is the annual rate over the days in the calendar year to 8 places; in 13
    // quarters its last place is 1 away from the nearest rounding, never more.
    const year = start.getUTCFullYear();
    const days = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 366 : 365;
    assert.match(row.annual_rate_percent, /^\d{1,2}\.\d{2}$/);
    assert.match(row.daily_rate_percent, /^0\.\d{8}$/);
    const [annual, daily] = [Math.round(Number(row.annual_rate_percent) * 100), Number(row.daily_rate_percent.slice(2))];
    assert.ok(Math.abs(daily * days - annual * 1000000) < 1.5 * days, row.quarter_start);
    assert.equal(row.source_url, GIC_SOURCE);
    assert.equal(row.checked_at, '2026-11-15');
  });
  // The rate page says 13 quarters differ from the nearest rounding.
  assert.equal(gicRows.filter((row) => {
    const year = Number(row.quarter_start.slice(0, 4));
    const days = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 366 : 365;
    return Number(row.daily_rate_percent.slice(2)) !== Math.round(Math.round(Number(row.annual_rate_percent) * 100) * 1000000 / days);
  }).length, 13);
  // The latest 2 quarters, as the ATO page states them.
  assert.deepEqual(gicRows.slice(0, 2).map((row) => [row.quarter_start, row.annual_rate_percent, row.daily_rate_percent]),
    [['2026-10-01', '11.51', '0.03153425'], ['2026-07-01', '11.43', '0.03131507']]);
});

test('the GIC engine uses the CSV rates, and the pages name the month its table ends', () => {
  assert.deepEqual(calculations.GIC_QUARTERS, [...gicRows].reverse().map((row) => [row.quarter_start, row.annual_rate_percent]));
  const end = new Date(`${gicRows[0].quarter_end}T00:00:00Z`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const html = readFileSync(new URL('../_includes/calculators/gic-payment-plan.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../assets/accounting-pages.mjs', import.meta.url), 'utf8');
  const named = [...html.matchAll(/after (\w+ \d{4})/g), ...script.matchAll(/after (\w+ \d{4})/g)].map((m) => m[1]);
  assert.equal(named.length, 6);
  assert.ok(named.every((month) => month === end), named.join(', '));
  assert.match(html, new RegExp(`up to ${new Date(`${gicRows[0].quarter_end}T00:00:00Z`).toLocaleDateString('en-AU',
    { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} comes from`));
});

// The rate page's example: $10,000 unpaid for the 92 days of October to December 2026 at 11.51%.
test('the GIC rate page example compounds 92 days of the October to December 2026 rate', () => {
  const grown = (1000000n * 3651151n ** 92n * 2n + 3650000n ** 92n) / (2n * 3650000n ** 92n);
  assert.equal(grown, 1029432n);
  const page = readFileSync(new URL('../rates/general-interest-charge/index.html', import.meta.url), 'utf8');
  assert.match(page, /grows\s+to \$10,294\.32: \$294\.32 of GIC/);
});

test('GIC instalments fall on the same day each month, or the last day of a shorter month', () => {
  const plan = (start, count, frequency) => calculations.gicPaymentPlan({ debt: '100', start, count, frequency, assumedRate: '11.51' });
  assert.equal(plan('2026-01-31', '2', 'monthly').lastDate, '2026-02-28');
  assert.equal(plan('2026-01-31', '3', 'monthly').lastDate, '2026-03-31');
  assert.equal(plan('2026-08-31', '5', 'monthly').lastDate, '2026-12-31');
  assert.equal(plan('2026-12-31', '2', 'fortnightly').lastDate, '2027-01-14');
  assert.equal(plan('2026-12-31', '2', 'fortnightly').assumedDays, 13);
});

test('GIC payment plan refuses inputs it cannot work', () => {
  const plan = { debt: '1000', start: '2026-10-01', count: '3', frequency: 'monthly', assumedRate: '11.51' };
  for (const [fields, message] of [
    [{ start: '2026-02-30' }, 'Enter a start date from 1999-07-01 to 2099-12-31.'],
    [{ start: '2100-01-01' }, 'Enter a start date from 1999-07-01 to 2099-12-31.'],
    [{ start: '1 October 2026' }, 'Enter a start date from 1999-07-01 to 2099-12-31.'],
    [{ count: '2.5' }, 'Enter a whole number between 1 and 120.'],
    [{ count: '0' }, 'Enter a whole number between 1 and 120.'],
    [{ frequency: 'quarterly' }, 'Choose weekly, fortnightly or monthly.'],
    [{ assumedRate: '0' }, 'Enter an amount between 0.01 and 100.'],
    [{ debt: '-1' }, 'Enter an amount between 0 and 1000000000.'],
  ]) {
    assert.throws(() => calculations.gicPaymentPlan({ ...plan, ...fields }), { message }, JSON.stringify(fields));
  }
});

// Division 296, read 17 November 2026 on the Federal Register of Legislation: ITAA 1997 ss 296-30
// and 296-35 (compilation 268, 1 October 2026), https://www.legislation.gov.au/C2004A05138/latest/text:
// 'for the 2026‑27 income year—$3,000,000' and '$10,000,000'; the Superannuation (Building a Stronger
// and Fairer Super System) Imposition Act 2026 s 5, https://www.legislation.gov.au/C2026A00009/asmade/text:
// '15% of the person’s taxable superannuation earnings' and '10% of the person’s very large
// superannuation balance earnings component'.
const DIVISION_296_LAW = { largeThreshold: '3000000', veryLargeThreshold: '10000000', rate: '15', veryLargeRate: '10' };
const division296Html = readFileSync(new URL('../_includes/calculators/division-296.html', import.meta.url), 'utf8');
// The form's data attributes, as assets/accounting-pages.mjs passes them in form.dataset.
const division296Year = Object.fromEntries([...division296Html.match(/<form [^>]*>/)[0].matchAll(/ data-([a-z-]+)="([^"]*)"/g)]
  .filter(([, name]) => name !== 'calculator')
  .map(([, name, value]) => [name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value]));
const noException = { child: false, settlement: false, died: false };
const division296 = (balance, earnings, flags = {}) =>
  calculations.division296({ balance, earnings, ...noException, ...flags }, DIVISION_296_LAW);
const DIVISION_296_SHOWN = { 'not-above': 'not liable: balance not above $3,000,000', 'no-earnings': 'not liable: earnings not above nil',
  liable: 'liable', 'rounds-to-nil': 'liable, share rounds to nil', child: 'not liable: child recipient',
  settlement: 'not liable: structured settlement', died: 'not liable: died' };
Object.assign(INPUTS, { division296: (member, year) => {
  assert.deepEqual(year, DIVISION_296_LAW);
  const flags = { child: 'child recipient', settlement: 'structured settlement', died: 'died by 30 June 2027' };
  return `Balance ${dollars(member.balance)}, earnings ${dollars(member.earnings)}`
    + Object.keys(flags).filter((flag) => member[flag]).map((flag) => `, ${flags[flag]}`).join('');
} });
Object.assign(FORM_CALLS, { division296: (f) => [{ balance: f.balance, earnings: f.earnings, child: f.child === 'yes',
  settlement: f.settlement === 'yes', died: f.died === 'yes' }, division296Year] });
Object.assign(ENGINE_LABELS, { division296: { liability: (v) => DIVISION_296_SHOWN[v],
  percentage: (v) => `${v.toFixed(2)}% above $3,000,000`, veryLargePercentage: (v) => `${v.toFixed(2)}% above $10,000,000`,
  taxable: 'taxable earnings', component: (v) => `very large component ${dollars(v)}`,
  tax: '15% tax', veryLargeTax: '10% tax', total: 'Division 296 tax' } });

test('the Division 296 form carries the 2026-27 thresholds and rates of the Acts', () => {
  assert.deepEqual(division296Year, DIVISION_296_LAW);
});

// The Explanatory Memorandum to the Treasury Laws Amendment (Building a Stronger and Fairer Super System)
// Bill 2026, read 17 November 2026 on ParlInfo (r7437): example 1.1, Jordan, '$4 million', '$100,000',
// '25 per cent', '$25,000', '$3,750'; example 1.2, Kelly, '$12 million', '$500,000', '75 per cent',
// '16.67 per cent', '$375,000', '$83,350', '$56,250', '$8,335', '$64,585'.
test('Division 296 tax agrees with the Explanatory Memorandum’s examples 1.1 and 1.2', () => {
  assert.deepEqual(division296('4000000', '100000'), { liability: 'liable', percentage: 25, veryLargePercentage: 0,
    taxable: 25000, component: 0, tax: 3750, veryLargeTax: 0, total: 3750 });
  assert.deepEqual(division296('12000000', '500000'), { liability: 'liable', percentage: 75, veryLargePercentage: 16.67,
    taxable: 375000, component: 83350, tax: 56250, veryLargeTax: 8335, total: 64585 });
});

// ss 296-40(3) and 296-45(3): 'rounded to 2 decimal places (rounding up if the third decimal place is 5
// or more)'. $150 over $3 million is 0.004999...% and $150.01 is 0.005000...%; $500.02 over $10 million
// is 0.004999...% and $500.03 is 0.005000...%; $32 million is 90.625% and 68.75% exactly.
test('Division 296 shares round to 2 places, up from a third decimal place of 5', () => {
  assert.equal(division296('3000150', '100000').percentage, 0);
  assert.equal(division296('3000150', '100000').liability, 'rounds-to-nil');
  assert.equal(division296('3000150.01', '100000').percentage, 0.01);
  assert.equal(division296('10000500.02', '100000').veryLargePercentage, 0);
  assert.deepEqual(division296('10000500.03', '100000'), { liability: 'liable', percentage: 70, veryLargePercentage: 0.01,
    taxable: 70000, component: 10, tax: 10500, veryLargeTax: 1, total: 10501 });
  const tie = division296('32000000', '100000');
  assert.deepEqual([tie.percentage, tie.veryLargePercentage, tie.total], [90.63, 68.75, 20469.5]);
});

test('Division 296 balances must be greater than each threshold, not equal to it', () => {
  for (const balance of ['0', '2999999.99', '3000000']) assert.equal(division296(balance, '100000').liability, 'not-above', balance);
  for (const balance of ['9999999.99', '10000000', '10000000.01']) {
    const result = division296(balance, '100000');
    assert.deepEqual([result.percentage, result.veryLargePercentage, result.total], [70, 0, 10500], balance);
  }
});

// Each amount stays exact and rounds half up to the cent once: 25% of $0.38 is $0.095 and its tax
// $0.01425; $12 million and $0.04 give taxes of $0.0045 and $0.000667, a total of $0.01.
test('Division 296 amounts round to the cent only when shown', () => {
  assert.deepEqual(division296('4000000', '0.38'), { liability: 'liable', percentage: 25, veryLargePercentage: 0,
    taxable: 0.1, component: 0, tax: 0.01, veryLargeTax: 0, total: 0.01 });
  const small = division296('12000000', '0.04');
  assert.deepEqual([small.tax, small.veryLargeTax, small.total], [0, 0, 0.01]);
  assert.equal(division296('6000000', '0.20').total, 0.02);
});

test('Division 296 earnings of nil or less give no tax, and the very large component keeps their sign', () => {
  // Subsection 296-45(1) has no 'greater than nil' condition: 16.67% of the earnings, whatever their sign.
  const components = { 0: 0, '-0': 0, '-50000': -8335, '-1000000000': -166700000 };
  for (const [earnings, component] of Object.entries(components)) {
    const result = division296('12000000', earnings);
    assert.deepEqual([result.liability, result.taxable, result.component, result.tax, result.veryLargeTax, result.total],
      ['no-earnings', 0, component, 0, 0, 0], earnings);
  }
  assert.equal(division296('10000000.01', '-50000').component, 0);
});

test('each Division 296 exception removes the liability, and death makes the balance nil', () => {
  assert.deepEqual(division296('4000000', '100000', { child: true }), { liability: 'child', percentage: 25,
    veryLargePercentage: 0, taxable: 25000, component: 0, tax: 0, veryLargeTax: 0, total: 0 });
  assert.equal(division296('4000000', '100000', { settlement: true }).liability, 'settlement');
  assert.equal(division296('4000000', '100000', { settlement: true }).taxable, 25000);
  assert.deepEqual(division296('12000000', '500000', { died: true }), { liability: 'died', percentage: 0,
    veryLargePercentage: 0, taxable: 0, component: 0, tax: 0, veryLargeTax: 0, total: 0 });
  assert.equal(division296('4000000', '100000', { child: true, died: true }).liability, 'child');
  assert.equal(division296('4000000', '100000', { child: true, died: true }).taxable, 0);
});

test('Division 296 refuses an unanswered exception and figures it cannot work', () => {
  assert.throws(() => division296('4000000', '100000', { died: 'no' }), { message: 'Answer each question about the exceptions.' });
  assert.throws(() => division296('4000000', '100000', { child: undefined }), { message: 'Answer each question about the exceptions.' });
  for (const [balance, earnings, message] of [['-0.01', '0', 'Enter an amount between 0 and 1000000000.'],
    ['1000000000.01', '0', 'Enter an amount between 0 and 1000000000.'], ['4000000.001', '0', 'Enter a number with no more than 2 decimal places.'],
    ['4000000', '-1000000000.01', 'Enter an amount between -1000000000 and 1000000000.'], ['4000000', 'NaN', 'Enter a number using digits only.']]) {
    assert.throws(() => division296(balance, earnings), { message }, `${balance} ${earnings}`);
  }
});

test('the Division 296 page opens on the result its calculation gives for the form’s inputs', () => {
  const example = division296Html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const result = calculations.division296Result({ balance: '4000000', earnings: '100000', ...noException }, division296Year, aud);
  assert.equal(result.inputs, example[1]);
  assert.equal(result.rows.map((row) => row.join('|')).join(';'), example[2]);
  assert.equal(String(result.principal), example[3]);
  assert.equal(result.note, example[4]);
  assert.equal(result.note, DIVISION_296_LIABILITY.liable);
});

// Division 7A loan schedule. ITAA 1936 ss 109E and 109N (compilation 193, 1 October 2026), read
// 17 November 2026 at https://www.legislation.gov.au/C1936A00027/latest/text; the ATO's benchmark
// rate table (last updated 1 July 2026), read 17 November 2026 at
// https://www.ato.gov.au/tax-rates-and-codes/division-7a-benchmark-interest-rate: '2027 | 8.77%',
// '2026 | 8.37%', '2025 | 8.77%', '2024 | 8.27%', '2023 | 4.77%', '2022 | 4.52%', each income year
// ending 30 June.
// The portable LSL levy page's boundary cases (its tests are at the end of this file).
Object.assign(INPUTS, { plslFigures: (x) => calculations.plslInputsText(x, dollars) });
Object.assign(ENGINE_LABELS, { plslFigures: { levy: (v) => `levy payable ${dollars(v)}` } });
Object.assign(FORM_CALLS, { plslFigures: (f) => [calculations.plslFormInput((name) => f[name] ?? '')] });
const { DIV7A_PUBLISHED_RATES } = await import('../assets/div7a.mjs');
const div7aScheduleHtml = readFileSync(new URL('../_includes/calculators/div7a-schedule.html', import.meta.url), 'utf8');
const scheduleLoan = { made: '2022-10-01', amount: '100000', term: '7', assumedRate: '8.77', repayments: '', marginalRate: '',
  franking: 'unfranked', lodgment: false, refinanced: false, interposed: false };
const schedule = (fields = {}) => calculations.div7aSchedule({ ...scheduleLoan, ...fields });
Object.assign(INPUTS, { div7aSchedule: (loan) => `Made ${loan.made}, ${dollars(loan.amount)}, ${loan.term} years, `
  + `${loan.assumedRate}% assumed, repayments '${loan.repayments}'`
  + ['lodgment', 'refinanced', 'interposed'].filter((flag) => loan[flag]).map((flag) => `, ${flag}`).join('') });
Object.assign(FORM_CALLS, { div7aSchedule: (f) => [{ made: f.made, amount: f.amount, term: f.term, assumedRate: f['assumed-rate'],
  repayments: f.repayments, marginalRate: f['marginal-rate'], franking: f.franking, lodgment: f.lodgment === 'yes',
  refinanced: f.refinanced === 'yes', interposed: f.interposed === 'yes' }] });
Object.assign(ENGINE_LABELS, { div7aSchedule: { firstMinimum: 'first minimum', totalRepaid: 'repaid', totalInterest: 'interest',
  lastYear: (v) => `last year ${v}`, closing: 'not repaid', shortfall: 'shortfall',
  projectedFrom: (v) => (v === null ? 'no projected year' : `projected from ${v}`) } });

test('the Division 7A schedule’s published rates are the ATO’s, the site’s rate table rows and the page’s list', () => {
  assert.deepEqual(DIV7A_PUBLISHED_RATES.map(([year, rate]) => [year, rate]), [['2021-22', '4.52'], ['2022-23', '4.77'],
    ['2023-24', '8.27'], ['2024-25', '8.77'], ['2025-26', '8.37'], ['2026-27', '8.77']]);
  for (const [year, rate] of DIV7A_PUBLISHED_RATES) {
    assert.equal(div7aRates[year], rate, year);
    assert.ok(div7aScheduleHtml.includes(`${rate}% for ${year}`), year);
  }
  // A year the site's table adds after 2026-27 must join the schedule's rates.
  assert.equal(Object.keys(div7aRates).sort().at(-1), DIV7A_PUBLISHED_RATES.at(-1)[0]);
  assert.equal(div7aScheduleHtml.includes('<select'), false);
});

test('each Division 7A schedule year is the s 109E(6) minimum on the balance the year before carries', () => {
  const { years } = schedule();
  assert.deepEqual(years.map((row) => [row.year, row.rate, row.projected, row.remainingTerm]), [['2023-24', 8.27, false, 7],
    ['2024-25', 8.77, false, 6], ['2025-26', 8.37, false, 5], ['2026-27', 8.77, false, 4], ['2027-28', 8.77, true, 3],
    ['2028-29', 8.77, true, 2], ['2029-30', 8.77, true, 1]]);
  let opening = 100000;
  for (const row of years) {
    const single = div7aMinimumRepayment(String(row.opening), String(row.rate), String(row.remainingTerm));
    assert.deepEqual([row.opening, row.minimum], [opening, single.repayment], row.year);
    assert.equal(Math.round((row.repayment - row.interest) * 100) / 100, row.principal, row.year);
    assert.equal(Math.round((row.opening - row.principal) * 100) / 100, row.closing, row.year);
    opening = row.closing;
  }
  // In the last year the minimum is the balance and a full year's interest, more than repaying the
  // loan on 30 June needs, as that day carries no balance; the blank entry repays it and no more.
  const last = years.at(-1);
  assert.ok(last.repayment < last.minimum);
  assert.deepEqual([last.closing, last.shortfall], [0, 0]);
});

// 'Loans by private companies' works interest 'annually in arrears by reference to the daily
// balance', a repayment reducing the balance from its day, and says: 'The amount of the loan repaid
// during an income year is obtained by deducting the interest from the actual repayments made during
// the year.' Worked by hand: 2023-24 holds 29 February, so 365 days at $100,000 and 8.27% are
// $8,247.40 and 30 June at $80,615.04 is $18.22; 2024-25 at $88,880.66 and 8.77% is $7,773.48 for
// 364 days and then $20.15 on $83,880.66 or $18.95 on $78,880.66.
test('a Division 7A repayment on 30 June leaves that day on the reduced balance, and meets the interest first', () => {
  const [first, short] = schedule({ repayments: '; 5000' }).years;
  assert.deepEqual([first.interest, first.principal, first.closing], [8265.62, 11119.34, 88880.66]);
  // The ATO's amount not repaid is the opening balance plus the interest less the repayments,
  // so the $2,793.63 of interest that $5,000 leaves unpaid adds to the balance.
  assert.deepEqual([short.opening, short.interest, short.repayment, short.principal, short.closing, short.shortfall],
    [88880.66, 7793.63, 5000, -2793.63, 91674.29, 14677.59]);
  const [, partial] = schedule({ repayments: '; 10000' }).years;
  assert.deepEqual([partial.interest, partial.principal, partial.closing], [7792.43, 2207.57, 86673.09]);
  // With no repayment the whole year is one period: 8.27% of $100,000, all of it unpaid.
  const [none] = schedule({ repayments: '0' }).years;
  assert.deepEqual([none.interest, none.principal, none.closing], [8270, -8270, 108270]);
  // $8.01 at 40%: the interest rounds to $3.21 over a $3.20 minimum, so meeting the minimum leaves
  // a cent unpaid, the next minimum is $3.21 and a second $3.20 falls a cent short.
  const tiny = schedule({ made: '2027-01-15', amount: '8.01', term: '25', assumedRate: '40', repayments: '3.20; 3.20' });
  assert.deepEqual(tiny.years.map((row) => [row.minimum, row.principal, row.closing, row.shortfall]),
    [[3.2, -0.01, 8.02, 0], [3.21, -0.01, 8.03, 0.01]]);
});

test('a Division 7A repayment a cent short of the minimum is the shortfall, and the schedule stops', () => {
  const minimum = schedule().years[1].minimum;
  const short = schedule({ repayments: `; ${(minimum - 0.01).toFixed(2)}` });
  assert.deepEqual([short.years.length, short.lastYear, short.shortfall, short.projectedFrom], [2, '2024-25', 0.01, null]);
  const met = schedule({ repayments: `; ${minimum.toFixed(2)}` });
  assert.deepEqual([met.years.length, met.shortfall], [7, 0]);
  // A nil repayment in the first year falls short by the whole minimum.
  assert.equal(schedule({ repayments: '0' }).shortfall, 19384.96);
});

test('a larger Division 7A repayment lowers the later minimums and can end the loan early', () => {
  const minimums = schedule().years.map((row) => row.minimum);
  const extra = schedule({ repayments: '40000' }).years.map((row) => row.minimum);
  assert.equal(extra[0], minimums[0]);
  for (let k = 1; k < 7; k += 1) assert.ok(extra[k] < minimums[k], String(k));
  // $50,000 leaves $58,258.70; 364 days at 8.77% add $5,095.29, so $63,353.99 repays it.
  const early = schedule({ repayments: '50000; 63353.99' });
  assert.deepEqual([early.years.length, early.closing, early.shortfall, early.lastYear], [2, 0, 0, '2024-25']);
  assert.throws(() => schedule({ repayments: '50000; 63354' }), { message: 'The 2024-25 repayment is more than $63,353.99, which repays the loan on 30 June.' });
  // Repaying in full is no shortfall, even below a minimum: subsection 109E(1)(b) needs the loan unpaid.
  const full = schedule({ repayments: '108247.40' });
  assert.deepEqual([full.years.length, full.closing, full.shortfall], [1, 0, 0]);
});

test('only the Division 7A years after 2026-27 move with the assumed rate', () => {
  const [base, higher] = [schedule(), schedule({ assumedRate: '10' })];
  assert.deepEqual(higher.years.slice(0, 4), base.years.slice(0, 4));
  assert.deepEqual(higher.years.slice(4).map((row) => row.rate), [10, 10, 10]);
  assert.ok(higher.totalInterest > base.totalInterest);
});

test('a Division 7A loan takes 7 or 25 years from the year after the one it was made in', () => {
  const secured = schedule({ made: '2027-01-15', term: '25', amount: '500000' });
  assert.deepEqual([secured.years.length, secured.years[0].year, secured.lastYear, secured.projectedFrom],
    [25, '2027-28', '2051-52', '2027-28']);
  assert.deepEqual(secured.years.map((row) => row.remainingTerm), Array.from({ length: 25 }, (_, k) => 25 - k));
  // 30 June ends the income year; 1 July starts the next.
  assert.equal(schedule({ made: '2023-06-30' }).years[0].year, '2023-24');
  assert.equal(schedule({ made: '2023-07-01' }).years[0].year, '2024-25');
  assert.equal(schedule({ made: '2020-07-01' }).years[0].rate, 4.52);
  assert.equal(schedule({ made: '2027-06-30' }).years[0].year, '2027-28');
});

// D x (1 - m) = R unfranked; D x (1 - m) / (1 - c) = R franked at the corporate rate c.
test('the dividend that funds a Division 7A repayment is rounded up to the cent', () => {
  const funding = (marginalRate, franking) => schedule({ marginalRate, franking }).years[0].funding;
  assert.equal(schedule().years[0].funding, null);
  assert.equal(funding('0', 'unfranked'), 19384.96);
  assert.equal(funding('30', '30'), 19384.96);
  assert.equal(funding('25', '25'), 19384.96);
  // 1,938,496 / 0.53 = 3,657,539.62... cents; x 0.7 = 2,560,277.73... cents.
  assert.equal(funding('47', 'unfranked'), 36575.40);
  assert.equal(funding('47', '30'), 25602.78);
  // 1,938,496 x 0.7 = 1,356,947.2 cents with no tax to pay.
  assert.equal(funding('0', '30'), 13569.48);
});

test('the Division 7A schedule refuses what its sources do not cover', () => {
  for (const flag of ['lodgment', 'refinanced', 'interposed']) {
    assert.throws(() => schedule({ [flag]: 'no' }), { message: 'Answer each question about the loan.' }, flag);
    assert.throws(() => schedule({ [flag]: true }), { message: /^This page does not work / }, flag);
  }
  for (const [fields, message] of [[{ made: '1997-12-03' }, /subsection 109D\(5\)/], [{ made: '2020-06-30' }, /from 1 July 2020/],
    [{ made: '2027-07-01' }, /to 30 June 2027/], [{ made: '2022-02-30' }, /^Enter the date the loan was made\.$/],
    [{ made: '' }, /^Enter the date the loan was made\.$/], [{ term: '10' }, /^Choose a 7-year or 25-year term\.$/],
    [{ franking: 'toString' }, /^Choose unfranked/], [{ amount: '0' }, /^Enter an amount between 0.01 and/],
    [{ marginalRate: '100' }, /^Enter an amount between 0 and 99.99\.$/], [{ assumedRate: '0' }, /^Enter an amount between 0.01 and 100\.$/],
    [{ repayments: '1;1;1;1;1;1;1;1' }, /no more than 7 repayments/], [{ repayments: '-1' }, /^Enter an amount between 0 and/],
    [{ repayments: '108247.41' }, /more than \$108,247\.40, which repays the loan on 30 June\.$/], [{ repayments: '50000; 63353.99; 1' }, /repaid in 2024-25/]]) {
    assert.throws(() => schedule(fields), { message }, JSON.stringify(fields));
  }
  assert.equal(schedule({ repayments: '108247.40' }).closing, 0);
});

test('the Division 7A schedule page opens on the result its calculation gives for the form’s inputs', () => {
  const example = div7aScheduleHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const result = calculations.div7aScheduleResult(scheduleLoan, aud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note],
    example.slice(1, 5));
  assert.deepEqual(result.table.map((row) => row[1]), ['8.27%', '8.77%', '8.37%', '8.77%', '8.77% assumed', '8.77% assumed', '8.77% assumed']);
  assert.equal(div7aScheduleHtml.match(/<th scope="col">/g).length, result.table[0].length);
  const short = calculations.div7aScheduleResult({ ...scheduleLoan, repayments: '; 10000' }, aud);
  assert.equal(short.principal, 4);
  assert.match(short.note, /^The 2024-25 repayment falls short of the minimum, so subsection 109E\(1\)/);
});

// ATO, 'Fringe benefits tax - rates and thresholds' (last updated 20 May 2026), read 17 November 2026:
// https://www.ato.gov.au/tax-rates-and-codes/fringe-benefits-tax-rates-and-thresholds
// Table 9, car parking threshold, '31 March 2027 $11.48'; Table 10, statutory or benchmark interest
// rate, '31 March 2027 8.27%'. The FBT year from 1 April 2026 to 31 March 2027 has 365 days.
test('FBT benefit forms carry the ATO’s rate and threshold for the year ending 31 March 2027', () => {
  assert.deepEqual(fbtBenefitYear('fbt-car-parking'), { calculator: 'fbt-car-parking', threshold: '11.48', yearDays: '365', yearEnded: '2027' });
  assert.deepEqual(fbtBenefitYear('fbt-loan'), { calculator: 'fbt-loan', yearDays: '365', statutoryRate: '8.27' });
  assert.deepEqual(fbtBenefitYear('fbt-meal-entertainment'), { calculator: 'fbt-meal-entertainment', yearEnded: '2027' });
  assert.equal((Date.parse('2027-03-31') - Date.parse('2026-03-31')) / 86400000, 365);
  const include = (page) => readFileSync(new URL(`../_includes/calculators/${page}.html`, import.meta.url), 'utf8');
  assert.match(include('fbt-car-parking'), /threshold for the year ending 31 March 2027 is \$11\.48, from Table 9 of <a href="https:\/\/www\.ato\.gov\.au\/tax-rates-and-codes\/fringe-benefits-tax-rates-and-thresholds">/);
  assert.match(include('fbt-loan'), /rate of 8\.27% for the FBT year ending 31 March 2027, from Table 10 of <a href="https:\/\/www\.ato\.gov\.au\/tax-rates-and-codes\/fringe-benefits-tax-rates-and-thresholds">/);
});

// ATO, 'Fringe benefits tax - a guide for employers', chapter 8, read 17 November 2026:
// https://www.ato.gov.au/law/view/document?docid=SAV/FBTGEMP/00009 (statutory interest rate 5.65%).
// 8.5: '$2,825 ($50,000 × 5.65%)' less '$2,500 ($50,000 × 5%)', 'The difference of $325'.
// 8.8: 'Example – rate set without regard to employee's use of loan', '$825 - $495 = $330'; 'with regard
// to employee's use', '$1,695 - $282.50 = $1,412.50', '$825 - $1,412.50 = 0'.
test('FBT loan agrees with the guide’s worked examples at their 5.65% rate', () => {
  const at = (accrued, use, deduction) => calculations.fbtLoan({ balances: '18250000', accrued, incomeUse: use, deduction },
    { days: '365', rate: '5.65' });
  assert.deepEqual([at('2500', '0', '0').notional, at('2500', '0', '0').taxableValue], [2825, 325]);
  assert.deepEqual(at('2000', '60', '1200'), { notional: 2825, gross: 825, grossDeduction: 1695, notionalDeduction: 495,
    reduction: 495, taxableValue: 330 });
  assert.equal(at('2000', '60', '282.50').taxableValue, 0);
});

// FBTAA ss 42(1), 44(1) and 62, Compilation No. 97, read 19 November 2026: '75% of the lowest price at which
// that property was so sold to a member of the public'; s 62(1) reduces an employee's in-house total by
// '$1,000'; s 62(2) 'does not apply to an in-house fringe benefit provided under a salary packaging
// arrangement'. The forms name only the figures the chosen rule reads and the notes the result rests on.
test('FBT property and expense payment forms show the rule’s figures and the notes they rest on', () => {
  const run = (calculator, fields) => {
    const value = (name) => fields[name] ?? '0';
    return fbtBenefitResult({ dataset: { calculator } }, calculations, { aud: String, value, money: (name) => `$${value(name)}` });
  };
  const desk = run('fbt-property', { method: 'in-house-public-price', price: '900', contribution: '500', available: '1000' });
  assert.equal(desk.inputs, 'in-house made and sold to the public, 75% of the lowest public price, lowest public price $900, '
    + 'employee contribution $500, 0% income use, deduction for the contribution $0, in-house reduction left $1000');
  assert.deepEqual(desk.rows.slice(-2), [['In-house reduction, section 62', '175'], ['Taxable value', '0']]);
  assert.equal(desk.principal, desk.rows.length - 1);
  assert.match(desk.note, /^The \$1,000 in-house reduction in section 62 is for all of the employee’s in-house fringe benefits/);
  const packaged = run('fbt-property', { method: 'in-house-salary-packaging', notional: '2000', available: '1000', 'income-use': '50' });
  assert.equal(packaged.inputs.startsWith('in-house under salary packaging, the notional value, notional value $2000, employee'), true);
  assert.equal(packaged.rows.some(([label]) => label.startsWith('In-house reduction')), false);
  assert.match(packaged.note, /^The otherwise deductible reduction needs the employee’s declaration .*\(paragraph 44\(1\)\(c\)\)/);
  assert.equal(run('fbt-property', { method: 'external-cost-price', price: '50' }).note, undefined);
  const bought = run('fbt-property', { method: 'in-house-acquired', price: '500', notional: '750' });
  assert.match(bought.inputs, /arm’s length purchase price \$500, notional value \$750, employee contribution \$0, .*, in-house reduction left \$0$/);
  // Guide 9.3: s 22A values the retailer's sale to the employee, goods it bought: the lesser of its cost and the notional value.
  const petrol = run('fbt-expense-payment', { method: 'in-house-acquired', expenditure: '1000', paid: '250', price: '800',
    notional: '1000' });
  assert.deepEqual(petrol.rows.map(([label]) => label), ['In-house value', 'Recipient’s portion', 'Recipient’s portion applied',
    'Excess portion', 'Value after the portion', 'In-house reduction, section 62', 'Taxable value']);
  assert.equal(petrol.rows.at(-1)[1], '50');
  const reimbursed = run('fbt-expense-payment', { method: 'external', expenditure: '500', paid: '250', 'income-use': '80',
    'portion-deduction': '200' });
  assert.equal(reimbursed.rows.at(-1)[1], '50');
  assert.match(reimbursed.note, /evidence paragraph 24\(1\)\(c\) asks for, .*\(paragraph 24\(1\)\(e\)\)$/);
  // The field note's RD: the employee bore $500 − ($250 − $50) = $300, 80% of it $240; GD $400 less $240 is $160 off $200.
  const contributed = run('fbt-expense-payment', { method: 'external', expenditure: '500', paid: '250', contribution: '50',
    'income-use': '80', 'portion-deduction': '240' });
  assert.equal(contributed.rows.at(-1)[1], '40');
  assert.throws(() => run('fbt-property', { method: 'in-house-airline' }), { message: 'Choose a valuation rule.' });
  assert.throws(() => run('fbt-expense-payment', { method: 'external-cost-price' }), { message: 'Choose a valuation rule.' });
});

// s 19(1)(ba): RD above GD leaves no notional deduction, so the value is not increased. Worked by hand at
// 8.27%: notional interest $4,135.00 less $4,000.00 accrued is $135.00; GD is 10% of $4,135.00, $413.50.
test('FBT loan: a deduction for accrued interest above the gross deduction adds nothing', () => {
  const r = calculations.fbtLoan({ balances: '18250000', accrued: '4000', incomeUse: '10', deduction: '4000' }, { days: '365', rate: '8.27' });
  assert.deepEqual([r.gross, r.grossDeduction, r.notionalDeduction, r.reduction, r.taxableValue], [135, 413.5, 0, 0, 135]);
});

// s 18: the daily balances at the statutory rate are divided by the days in the year. Worked by hand:
// $18,300,000 of daily balances at 8.27% over a 366-day year is $4,135.00; over 365 days, $4,146.33.
test('FBT loan divides by the days in its FBT year', () => {
  const at = (days) => calculations.fbtLoan({ balances: '18300000', accrued: '0', incomeUse: '0', deduction: '0' }, { days, rate: '8.27' });
  assert.deepEqual([at('366').notional, at('365').notional], [4135, 4146.33]);
});

// ATO, 'Fringe benefits tax - a guide for employers', chapter 16, read 17 November 2026:
// https://www.ato.gov.au/law/view/document?docid=SAV/FBTGEMP/00017
// Example 12: on 1 April 2022 stations charged $5.50 and $10, 'more than the car parking threshold of
// $9.72', so 'Qstore can use the lower rate of $5.50'. Example 15: car park A '$18.50 ((17 + 20) ÷ 2)',
// car park B '$12.50 ((10 + 15) ÷ 2)', B's lowest first business day fee being $10. Example 17
// (1 October 2019 to 31 March 2020): '$2,500 × (52 ÷ 12) = $10,833.33', '183 ÷ 366', '$5,416.67'.
// Example 18 (2022-23): '$4,535.08 × (3 ÷ 4) = $3,401.31', '$30 × 26 weeks × 3 employees = $2,340',
// '$1,061.31'. Examples 17 and 18 say benefits arose, so a fee above the threshold is supplied for each.
// ATO historical rates and thresholds (last updated 1 April 2026), read 17 November 2026: 31 March 2020, $8.95.
test('FBT car parking agrees with the guide’s examples at their own years’ thresholds', () => {
  const y2023 = { threshold: '9.72', days: '365', ended: '2023' };
  const base = { method: 'station', fee: '10', benefits: '1', each: '0', firstFee: '0', lastFee: '0', registerValue: '0', days: '0',
    firstYear: '2023', rate: '0', spaceDays: '1', spaces: '1', employeesStart: '0', employeesEnd: '0', spacesStart: '0',
    spacesEnd: '0', contribution: '0' };
  const park = (fields, year = y2023) => calculations.fbtCarParking({ ...base, ...fields }, year);
  assert.equal(park({ each: '5.50' }).taxableValue, 5.5);
  assert.equal(park({ method: 'average', fee: '17', firstFee: '17', lastFee: '20' }).average, 18.5);
  assert.equal(park({ method: 'average', fee: '10', firstFee: '10', lastFee: '15' }).average, 12.5);
  // Car park B's facts in the year ending 31 March 2027: $10 is not above $11.48, so no benefit arises.
  assert.deepEqual(park({ method: 'average', fee: '10', firstFee: '10', lastFee: '15' },
    { threshold: '11.48', days: '365', ended: '2027' }), { benefit: false, gross: 0, taxableValue: 0 });
  const register = park({ method: 'register', fee: '9', registerValue: '2500', days: '183', firstYear: '2020' },
    { threshold: '8.95', days: '366', ended: '2020' });
  assert.deepEqual([register.annual, register.taxableValue], [10833.33, 5416.67]);
  const spaces = park({ method: 'spaces', rate: '10', spaceDays: '182', spaces: '4', employeesStart: '3', employeesEnd: '3',
    spacesStart: '4', spacesEnd: '4', contribution: '2340' });
  assert.deepEqual([spaces.statutoryBenefit, spaces.gross, spaces.taxableValue], [4535.08, 3401.31, 1061.31]);
});

test('FBT benefits refuse inputs they cannot work', () => {
  const year = { threshold: '11.48', days: '365', ended: '2027' };
  const base = { method: 'station', fee: '12', benefits: '1', each: '12', firstFee: '0', lastFee: '0', registerValue: '0', days: '0',
    firstYear: '2027', rate: '0', spaceDays: '1', spaces: '1', employeesStart: '0', employeesEnd: '0', spacesStart: '0',
    spacesEnd: '0', contribution: '0' };
  for (const [fields, message] of [
    [{ method: 'actual' }, 'Choose a valuation method.'],
    [{ benefits: '1.5' }, 'Enter a whole number between 0 and 1000000.'],
    [{ method: 'register', days: '366' }, 'Enter a whole number between 0 and 365.'],
    [{ method: 'register', firstYear: '2028' }, 'The register must have been first valid for an FBT year ending 31 March 2023 to 2027.'],
    [{ method: 'spaces', spaceDays: '0' }, 'Enter a whole number between 1 and 365.'],
    [{ method: 'spaces', employeesStart: '2.5' }, 'Enter a whole number between 0 and 1000000.'],
  ]) {
    assert.throws(() => calculations.fbtCarParking({ ...base, ...fields }, year), { message }, JSON.stringify(fields));
  }
  // Inputs are checked whether or not a benefit arises.
  assert.throws(() => calculations.fbtCarParking({ ...base, fee: '1', benefits: '-1' }, year),
    { message: 'Enter a whole number between 0 and 1000000.' });
  const meal = { method: 'register', expenses: '100', registerBenefits: '1', registerTotal: '2', firstYear: '2026', earlier: ['100'] };
  for (const [fields, message] of [
    [{ method: 'actual' }, 'Choose a valuation method.'],
    [{ registerTotal: '0', registerBenefits: '0' }, 'The register’s meal entertainment must be more than nil and at least its fringe benefits.'],
    [{ registerBenefits: '3' }, 'The register’s meal entertainment must be more than nil and at least its fringe benefits.'],
    [{ earlier: [] }, 'Enter the expenses of each FBT year from the register’s first valid year to the year before this one.'],
  ]) {
    assert.throws(() => calculations.fbtMealEntertainment({ ...meal, ...fields }, { ended: '2027' }), { message }, JSON.stringify(fields));
  }
  assert.throws(() => calculations.fbtLoan({ balances: '1', accrued: '0', incomeUse: '100.01', deduction: '0' }, { days: '365', rate: '8.27' }),
    { message: 'Enter an amount between 0 and 100.' });
  assert.throws(() => calculations.fbtLoan({ balances: '1', accrued: '0', incomeUse: '0', deduction: '0' }, { days: '365', rate: '0' }),
    { message: 'Enter an amount between 0.01 and 100.' });
});

// The engines the FBT pages port, run on the same cases: see the fixture's engine line.
test('FBT benefits agree with the australian-accounting engines on every differential case', () => {
  const fixture = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')).cases;
  const cases = [...fixture('./fbt-engine-differential.json'), ...fixture('./fbt-property-expense-engine-differential.json')];
  assert.ok(cases.length > 330);
  for (const name of ['fbtProperty', 'fbtExpensePayment']) assert.ok(cases.filter((c) => c.name === name).length > 75, name);
  for (const { name, source, call, amounts, refused } of cases) {
    if (refused) {
      assert.throws(() => calculations[name](...call), Error, `${source}: the engine refused, ${refused}`);
      continue;
    }
    let result;
    assert.doesNotThrow(() => { result = calculations[name](...call); }, source);
    assert.deepEqual(Object.fromEntries(Object.keys(amounts).map((k) => [k, result[k].toFixed(2)])), amounts, source);
  }
});

// FBTAA s 39GF(3), Compilation No. 97, read 17 November 2026: a register 'ceases to be valid at the end of
// that FBT year if the number of car parking fringe benefits ... increases by more than 10% on any day in
// that FBT year'. The calculator cannot see daily counts, so a register kept before this year carries the
// condition in its result; one kept this year has no earlier year to check.
test('FBT car parking register results name the 10% rule they do not check', () => {
  const fields = { method: 'register', fee: '12.36', 'register-value': '2500', days: '183', 'first-year': '2025', contribution: '0' };
  const form = { dataset: { calculator: 'fbt-car-parking', threshold: '11.48', yearDays: '365', yearEnded: '2027' } };
  const value = (name) => fields[name] ?? '0';
  const result = () => fbtBenefitResult(form, calculations, { aud: String, value, money: value });
  assert.equal(result().note, 'Valid only if the number of car parking fringe benefits did not rise by more than 10% '
    + 'on any day in the years ending 31 March 2025 to 2026 (subsection 39GF(3)), which this calculator does not check');
  assert.equal(result().rows.at(-1)[1], '5416.67');
  fields['first-year'] = '2027';
  assert.equal(result().note, undefined);
  fields.method = 'station';
  fields['first-year'] = '2025';
  assert.equal(result().note, undefined);
  assert.throws(() => fbtBenefitResult({ dataset: { calculator: 'fbt-boat' } }, calculations, {}), { message: 'Unknown calculator.' });
});

// FBTAA ss 39C, 39D and 39DA reduce each benefit by its own recipients contribution, so a total taken off
// several benefits is right only where none was overpaid: 2 benefits of $10 with $20 paid for one leave $10,
// where the total gives $0. The result says so whenever contributions come off. s 39FB(6): the reduction for
// fewer employees than spaces applies only to representative numbers, which the calculator cannot see.
test('FBT car parking results name the contribution and spaces conditions they do not check', () => {
  const fields = { method: 'station', fee: '12', benefits: '2', each: '10', contribution: '20' };
  const form = { dataset: { calculator: 'fbt-car-parking', threshold: '11.48', yearDays: '365', yearEnded: '2027' } };
  const value = (name) => fields[name] ?? '0';
  const result = () => fbtBenefitResult(form, calculations, { aud: String, value, money: value });
  const total = 'Contributions come off in total: if one benefit’s contribution was more than its value, '
    + 'the excess does not reduce other benefits, so value that benefit separately';
  assert.equal(result().note, total);
  Object.assign(fields, { 'first-fee': '10', 'last-fee': '10' });
  for (const method of ['market', 'average']) {
    fields.method = method;
    assert.equal(result().note, total, method);
  }
  Object.assign(fields, { method: 'station', each: '0', contribution: '5' });
  assert.deepEqual([result().rows.at(-2)[1], result().note], ['5', total]);
  fields.fee = '11.48';
  assert.equal(result().note, 'No car parking benefit arises: the first business day fee is not more than the $11.48 threshold');
  Object.assign(fields, { fee: '12', each: '10', contribution: '0' });
  assert.equal(result().note, undefined);
  Object.assign(fields, { method: 'spaces', rate: '10', 'space-days': '182', spaces: '4', 'employees-start': '3',
    'employees-end': '3', 'spaces-start': '4', 'spaces-end': '4', contribution: '2340' });
  assert.equal(result().note, 'The reduction for fewer employees than spaces applies only if both numbers are '
    + 'representative (subsection 39FB(6)), which this calculator does not check');
  assert.equal(result().rows.at(-1)[1], '1061.31');
  Object.assign(fields, { 'employees-start': '4', 'employees-end': '4' });
  assert.equal(result().note, undefined);
});

// From 2^46 dollars (about $70.37 trillion) a Number cannot hold every cent: 71,000 benefits at
// $1,000,000,000 less 1 cent would show as $70,999,999,999,999.98, so it is refused.
test('FBT benefits refuse a result too large to show to the cent', () => {
  const parking = { method: 'station', fee: '12', benefits: '1000000', each: '1000000000', firstFee: '0', lastFee: '0',
    registerValue: '0', days: '0', firstYear: '2027', rate: '0', spaceDays: '1', spaces: '1', employeesStart: '0',
    employeesEnd: '0', spacesStart: '0', spacesEnd: '0', contribution: '0.01' };
  assert.throws(() => calculations.fbtCarParking(parking, { threshold: '11.48', days: '365', ended: '2027' }),
    { message: 'The result is too large to work to the cent: enter smaller amounts.' });
  const year = { threshold: '11.48', days: '365', ended: '2027' };
  assert.throws(() => calculations.fbtCarParking({ ...parking, benefits: '71000' }, year),
    { message: 'The result is too large to work to the cent: enter smaller amounts.' });
  assert.equal(calculations.fbtCarParking({ ...parking, benefits: '70000' }, year).taxableValue.toFixed(2), '69999999999999.99');
  // 2^17 benefits at 2^29 dollars total exactly 2^46 dollars, the largest total taken.
  const cap = { ...parking, benefits: '131072', each: '536870912', contribution: '0' };
  let shown;
  assert.doesNotThrow(() => { shown = calculations.fbtCarParking(cap, year).taxableValue.toFixed(2); });
  assert.equal(shown, '70368744177664.00');
});

// The meal form passes each earlier year's expenses oldest first, so the 20% rule compares the right years:
// $1,300 after a $1,000 first year ends the register; $1,000 after a $1,300 first year does not.
test('FBT meal entertainment form passes the earlier years oldest first', () => {
  const fields = { method: 'register', expenses: '900', 'register-benefits': '1000', 'register-total': '3000',
    'first-year': '2025', 'earlier-2025': '1000', 'earlier-2026': '1300' };
  const form = { dataset: { calculator: 'fbt-meal-entertainment', yearEnded: '2027' },
    elements: { namedItem: (name) => (name in fields ? { value: fields[name] } : null) } };
  const value = (name) => fields[name] ?? '0';
  const result = () => fbtBenefitResult(form, calculations, { aud: String, value, money: value });
  assert.throws(result, { message: /ceased to be valid at the end of the FBT year ending 31 March 2026/ });
  Object.assign(fields, { 'earlier-2025': '1300', 'earlier-2026': '1000' });
  assert.deepEqual(result().rows.slice(0, 2), [['Register percentage', '33.33%'], ['Taxable value', '300']]);
});

// ATO, 'Luxury car tax rate and thresholds' (QC38161, last updated 1 June 2026), read 16 November 2026:
// https://www.ato.gov.au/tax-rates-and-codes/luxury-car-tax-rate-and-thresholds
// '2026-27 $91,661 $80,809' and '2025–26 $91,387 $80,567' (fuel-efficient vehicles, other vehicles).
const LCT_THRESHOLDS = { '2026-27': ['91661', '80809'], '2025-26': ['91387', '80567'] };
test('the vehicle classifier’s years are the car limit table’s rows and the ATO’s LCT thresholds', () => {
  const limits = Object.fromEntries(readFileSync(new URL('../rates/car-limit/car-limit.csv', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).slice(1).map((line) => line.split(',').slice(0, 2)));
  assert.deepEqual(Object.keys(vehicleYears), ['2026-27', '2025-26']);
  for (const [year, { carLimit, fuelEfficientThreshold, otherThreshold }] of Object.entries(vehicleYears)) {
    assert.equal(carLimit, limits[year], year);
    assert.deepEqual([fuelEfficientThreshold, otherThreshold], LCT_THRESHOLDS[year], year);
  }
});

// ITAA 1997 s 40-230(1), read 16 November 2026 (https://www.ato.gov.au/law/view/document?docid=PAC/19970038/40-230):
// 'The first element of the cost of a car designed mainly for carrying passengers'; s 995-1: a car carries 'a load of
// less than 1 tonne'. A ute or van at exactly 1 tonne is not a car, and a car not designed mainly for carrying
// passengers is outside the limit whatever its body, so the car limit table must not tie utes and vans to the load alone.
test('the car limit table names the vehicles section 40-230 reaches', () => {
  const page = readFileSync(new URL('../rates/car-limit/index.html', import.meta.url), 'utf8');
  // check_site runs this against the rendered page, where the FAQ is HTML rather than front matter.
  const answer = page.match(/A car designed mainly for carrying passengers \(section 40-230\)\.[^"<]+/)?.[0] ?? '';
  assert.match(answer, /less than 1 tonne and fewer than 9 passengers \(section 995-1\), so a ute or van designed to carry 1 tonne or more/);
  assert.match(answer, /a car not designed mainly for carrying passengers/);
});

const vehicle = (fields) => ({ body: 'passenger', seats: '5', gvm: '3000', kerb: '2135', payload: '0', accessories: '0',
  modified: 'no', cost: '75000', credit: 'full', fuel: 'other', use: 'limited', ...fields });
// ATO, 'Instant asset write-off for eligible businesses' (last updated 28 August 2026), read 16 November 2026:
// https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/depreciation-and-capital-expenses-and-allowances/simpler-depreciation-for-small-business/instant-asset-write-off
// '$69,674 ÷ 11 = $6,334', '($75,000 − $6,334 = $68,666)' and, not registered, 'the car limit ($69,674 in 2025–26)'.
// ATO, 'Car thresholds from 1 July' (QC 107449, published 9 June 2026), read 16 November 2026:
// 'For 2026–27, the most GST credit you can claim is $6,353 (that is, 1/11 × $69,883)'.
test('the GST credit cap and the car limit agree with the ATO’s worked examples', () => {
  const registered = calculations.vehicleClass(vehicle({}), vehicleYears['2025-26']);
  assert.deepEqual([registered.credit, registered.cost], [6334, 68666]);
  assert.equal(calculations.vehicleClass(vehicle({ credit: 'none' }), vehicleYears['2025-26']).cost, 69674);
  assert.equal(calculations.vehicleClass(vehicle({ cost: '200000' }), vehicleYears['2026-27']).credit, 6353);
});

// TD 2006/40, read 16 November 2026: https://www.ato.gov.au/law/view/document?docid=TXD/TD200640/NAT/ATO/00001
// Example 1: '$77,000 is reduced by the input tax credit of $5,182 (1/11 of $57,009) ... to $71,818', then to
// '$57,009'. Example 2: '$60,000 ... reduced by the input tax credit of $5,182 ... to $54,818'. The
// determination leaves out the cents of 1/11 of $57,009, $5,182.636..., which rounds to $5,182.64.
test('the car limit applies after the GST credit, as TD 2006/40’s 2 examples show', () => {
  const year = { carLimit: '57009', fuelEfficientThreshold: '91661', otherThreshold: '80809' };
  const first = calculations.vehicleClass(vehicle({ cost: '77000' }), year);
  assert.deepEqual([Math.trunc(first.credit), first.credit, first.cost], [5182, 5182.64, 57009]);
  const second = calculations.vehicleClass(vehicle({ cost: '60000' }), year);
  assert.deepEqual([second.cost, 60000 - Math.trunc(second.credit)], [54817.36, 54818]);
});

// MT 2024 (consolidated 22 October 2008), read 16 November 2026:
// https://www.ato.gov.au/law/view/document?docid=MTR/MT2024/NAT/ATO/00001
// Paragraph 17: 'a gross vehicle weight of 2,000 kgs, a basic kerb weight of 1,400 kgs, and ... a designed seating
// capacity of five ... the total load capacity is 600 kgs of which the majority, 340 kgs, would be absorbed'.
// FBT guide for employers, chapter 7, example 19: 1,950 kg and 1,400 kg with 5 seats is 'designed principally for
// carrying passengers'. LCTD 2023/1, read 16 November 2026, example 5: 5 seats and a 960 kg load, '340 kg' against
// '960 kg × 0.5 = 480 kg', so the Commissioner will not review it as a luxury car. TD 94/19's 4-wheel drive
// wagon with 5 seats and 865 kg 'is designed principally for carrying passengers'.
test('the design tests agree with MT 2024, the FBT guide, LCTD 2023/1 and TD 94/19', () => {
  const year = vehicleYears['2026-27'];
  for (const [fields, passengers, fbt] of [
    [{ body: 'dual-cab', gvm: '2000', kerb: '1400' }, true, 'car-benefit'],
    [{ body: 'dual-cab', gvm: '1950', kerb: '1400' }, true, 'car-benefit'],
    [{ body: 'dual-cab', gvm: '3000', kerb: '2040' }, false, '8(2)(a)(ii)'],
    [{ body: 'passenger', gvm: '3000', kerb: '2135' }, true, 'car-benefit'],
  ]) {
    const result = calculations.vehicleClass(vehicle(fields), year);
    assert.deepEqual([result.passengers, result.fbt], [passengers, fbt], JSON.stringify(fields));
  }
  assert.equal(calculations.vehicleClass(vehicle({ body: 'dual-cab', gvm: '3000', kerb: '2040', cost: '85000' }), year).luxury,
    'commercial');
  // LCTD 2023/1 paragraphs 52 and 53: the ATO will not review a cargo or delivery van as a luxury car.
  const van = calculations.vehicleClass(vehicle({ body: 'van', seats: '3', gvm: '3000', kerb: '2100', cost: '90000' }), year);
  assert.equal(van.luxury, 'commercial');
  // TD 94/19 leaves a body other than a dual cab to its appearance, marketing and specifications, and no ATO
  // source says whether a single cab ute or panel van is designed mainly for carrying passengers: the car limit
  // is left undecided, whilst FBT's paragraph 8(2)(a)(i) covers both without asking.
  for (const body of ['single-cab', 'van']) {
    const result = calculations.vehicleClass(vehicle({ body, seats: '3', gvm: '3000', kerb: '2100', cost: '90000' }), year);
    assert.deepEqual([result.car, result.passengers, result.carLimit, result.cost, result.fbt], [true, null, null, null, '8(2)(a)(i)'], body);
  }
});

// ITAA 1997 s 40-230(1), read 17 November 2026 (https://www.ato.gov.au/law/view/document?docid=PAC/19970038/40-230),
// reaches 'a car designed mainly for carrying passengers'. MT 2024 paragraphs 14 to 16 set the dual cab test for FBT's
// subsection 8(2), TD 94/19 confines that method to dual cabs, and TD 2006/39 paragraph 7 carries only MT 2033's
// modification reasoning to s 40-230 (each read 17 November 2026). No ATO ruling applies MT 2024's test to the car
// limit, so a dual cab's car limit is not decided here, whatever its FBT answer. Section 40-230 only reduces a cost
// above the limit, so a cost after the credit within the limit is given either way.
test('a dual cab’s car limit is not decided here, whatever MT 2024 says for FBT', () => {
  const year = vehicleYears['2026-27'];
  for (const [gvm, kerb, passengers, fbt] of [['2000', '1400', true, 'car-benefit'], ['3000', '2040', false, '8(2)(a)(ii)']]) {
    const result = calculations.vehicleClass(vehicle({ body: 'dual-cab', gvm, kerb, cost: '50000' }), year);
    assert.deepEqual([result.passengers, result.fbt, result.carLimit, result.cost], [passengers, fbt, null, 45454.55], kerb);
  }
  // Without a credit, a price over the $69,883 limit leaves the cost undecided; at the limit it is the price.
  const uncredited = (cost) => calculations.vehicleClass(vehicle({ body: 'dual-cab', cost, credit: 'none' }), year).cost;
  assert.deepEqual([uncredited('69883'), uncredited('69883.01')], [69883, null]);
  assert.equal(calculations.vehicleClass(vehicle({ body: 'van', seats: '3', gvm: '3000', kerb: '2100', cost: '60000' }), year).cost,
    54545.45);
});

// GST Act s 69-10(4)(a), read 17 November 2026 (https://www.ato.gov.au/law/view/document?docid=PAC/19990055/69-10),
// lifts the cap only for 'a car that is not a luxury car because of subsection 25-1(2)' of the LCT Act, whose
// paragraph (c) asks whether a commercial vehicle is 'designed for the principal purpose of carrying passengers'.
// LCTD 2023/1 paragraphs 53, 55 and 58 say only when the ATO will not apply compliance resources, and paragraph 59
// says the simplified method 'does not affect the determination of the principal purpose' (read 17 November 2026).
// So above the car limit a van's or ute's GST credit is not decided here.
test('the ATO’s LCT compliance approach does not lift the GST credit cap', () => {
  const year = vehicleYears['2026-27'];
  for (const fields of [{ body: 'van', seats: '3', gvm: '3000', kerb: '2100' }, { body: 'dual-cab', gvm: '3000', kerb: '2040' }]) {
    const over = calculations.vehicleClass(vehicle({ ...fields, cost: '90000' }), year);
    assert.deepEqual([over.luxury, over.capApplies, over.credit], ['commercial', null, null], fields.body);
    // Within the car limit the credit is the GST in the price, capped or not.
    assert.equal(calculations.vehicleClass(vehicle({ ...fields, cost: '60000' }), year).credit, 5454.55, fields.body);
  }
  // Section 69-10 reaches only a car: a van carrying 1 tonne takes the whole GST as its credit.
  const truck = calculations.vehicleClass(vehicle({ body: 'van', seats: '3', gvm: '3000', kerb: '2000', cost: '90000' }), year);
  assert.deepEqual([truck.car, truck.capApplies, truck.credit], [false, false, 8181.82]);
});

// LCTD 2023/1, read 17 November 2026: paragraph 55 takes the simplified method's load carrying capacity as 'the
// difference between the GVM and the unladen mass', with 'all options fitted', and paragraph 56 adds 'If the
// vehicle has been fitted with accessories at the time of supply, then the weight of those accessories must be
// taken into account'. MT 2024 paragraph 11's basic kerb weight is without them, so they come off the load for
// luxury car tax only.
test('accessories fitted at supply come off the load for LCTD 2023/1’s simplified method only', () => {
  const year = vehicleYears['2026-27'];
  // 5 seats are 340 kg: a 690 kg load is more than twice that, 690 kg less 20 kg of accessories is not.
  const ute = (accessories) => calculations.vehicleClass(vehicle({ body: 'dual-cab', kerb: '2310', cost: '90000', accessories }), year);
  assert.deepEqual([ute('0').luxury, ute('20').luxury], ['commercial', 'undetermined']);
  assert.deepEqual([ute('20').load, ute('20').passengers, ute('20').fbt], [690, false, '8(2)(a)(ii)']);
  for (const [accessories, message] of [['690', 'The accessories fitted at supply must weigh less than the designed load.'],
    ['1.5', 'Enter a whole number between 0 and 100000.'], ['', 'Enter a number using digits only.']]) {
    assert.throws(() => ute(accessories), { message }, accessories);
  }
});

// Each test turns on one edge: a load of 1 tonne (s 995-1) or 2 tonnes (LCT Act s 27-1), 9 seats, MT 2024's
// 'exceeds the remaining load', LCTD 2023/1's 'less than 50%', a price over the threshold or the car limit.
test('the vehicle classifier changes its answer at each edge the law sets', () => {
  const year = vehicleYears['2026-27'];
  const at = (fields) => calculations.vehicleClass(vehicle(fields), year);
  assert.deepEqual([at({ kerb: '2001' }).car, at({ kerb: '2000' }).car], [true, false]);
  assert.deepEqual([at({ kerb: '1001', cost: '90000' }).luxury, at({ kerb: '1000', cost: '90000' }).luxury], ['over', 'not-a-car']);
  assert.deepEqual([at({ seats: '8' }).car, at({ seats: '9' }).car, at({ seats: '9' }).fbt], [true, false, '47(6)']);
  // 5 seats are 340 kg: a 679 kg load leaves 339 kg, 680 kg leaves 340 kg.
  assert.deepEqual([at({ body: 'dual-cab', kerb: '2321' }).passengers, at({ body: 'dual-cab', kerb: '2320' }).passengers], [true, false]);
  // LCTD 2023/1's simplified method needs 340 kg below half the load: 681 kg is, 680 kg is not.
  assert.deepEqual([at({ body: 'dual-cab', kerb: '2319', cost: '90000' }).luxury, at({ body: 'dual-cab', kerb: '2320', cost: '90000' }).luxury],
    ['commercial', 'undetermined']);
  assert.deepEqual([at({ fuel: 'efficient', cost: '91661' }).luxury, at({ fuel: 'efficient', cost: '91661.01' }).over], ['under', 0.01]);
  assert.deepEqual([at({ cost: '80809.01' }).luxury, at({ cost: '80809.01', fuel: 'efficient' }).luxury], ['over', 'under']);
  // At the car limit the GST in the price is already 1/11 of it; a cent over, the cap holds the credit.
  assert.deepEqual([at({ cost: '69883' }).credit, at({ cost: '69883.01' }).credit], [6353, 6353]);
  assert.deepEqual([at({ cost: '69883' }).cost, at({ cost: '69883.11' }).cost], [63530, 63530.11]);
  // An undecided LCT design leaves the credit undecided only above the car limit.
  assert.deepEqual([at({ body: 'dual-cab', kerb: '2320', cost: '69883' }).credit, at({ body: 'dual-cab', kerb: '2320', cost: '69883.01' }).credit],
    [6353, null]);
  assert.equal(at({ body: 'motorcycle', seats: '1', gvm: '400', kerb: '220' }).car, false);
});

test('a stated payload stands alone or agrees with the mass and kerb weight', () => {
  const year = vehicleYears['2026-27'];
  assert.equal(calculations.vehicleClass(vehicle({ kerb: '0', payload: '865' }), year).load, 865);
  assert.equal(calculations.vehicleClass(vehicle({ payload: '865' }), year).load, 865);
});

// The page takes private use as the user's statement and never concludes it: the statement moves only the exemption.
test('the stated private use changes only whether an eligible vehicle is exempt', () => {
  const year = vehicleYears['2026-27'];
  for (const fields of [{ body: 'van', seats: '3' }, { seats: '9' }, { body: 'passenger' }]) {
    const limited = calculations.vehicleClass(vehicle({ ...fields, use: 'limited' }), year);
    const other = calculations.vehicleClass(vehicle({ ...fields, use: 'other' }), year);
    assert.deepEqual({ ...limited, exempt: null }, { ...other, exempt: null }, JSON.stringify(fields));
    assert.deepEqual([limited.exempt, other.exempt], [limited.fbt !== 'car-benefit', false], JSON.stringify(fields));
  }
});

test('the vehicle classifier refuses a specification it cannot classify', () => {
  const year = vehicleYears['2026-27'];
  for (const [fields, message] of [
    [{ kerb: '3000' }, 'The kerb weight and the payload must each be less than the gross vehicle mass.'],
    [{ kerb: '0', payload: '3000' }, 'The kerb weight and the payload must each be less than the gross vehicle mass.'],
    [{ kerb: '0' }, 'Enter the kerb weight or the payload.'],
    [{ payload: '866' }, 'The payload is not the gross vehicle mass less the kerb weight: check the specification.'],
    [{ modified: 'unplated' }, 'A modified vehicle is classified on its manufacturer’s figures from the compliance plate; '
      + 'without them this page cannot classify it.'],
    [{ body: 'other' }, 'Whether this body was designed principally to carry passengers turns on its appearance, '
      + 'marketing and specifications (TD 94/19), which this page does not weigh.'],
    [{ body: 'bus' }, 'Choose the body type.'],
    [{ modified: 'yes' }, 'Say whether the vehicle was modified.'],
    [{ credit: 'part' }, 'Say whether a full GST credit is claimed.'],
    [{ fuel: 'hybrid' }, 'Choose the fuel consumption.'],
    [{ use: 'minor' }, 'Choose the private use you state.'],
    [{ seats: '0' }, 'Enter a whole number between 1 and 99.'],
    [{ seats: '5.5' }, 'Enter a whole number between 1 and 99.'],
    [{ gvm: '2500.5' }, 'Enter a whole number between 1 and 100000.'],
    [{ cost: '0' }, 'Enter a price above nil.'],
  ]) {
    assert.throws(() => calculations.vehicleClass(vehicle(fields), year), { message }, JSON.stringify(fields));
  }
  // A body other than a passenger body, ute, van or motor cycle is classified once it is not a car.
  assert.equal(calculations.vehicleClass(vehicle({ body: 'other', kerb: '1000' }), year).fbt, '47(6)');
  assert.equal(calculations.vehicleClass(vehicle({ body: 'other', kerb: '1500', cost: '90000' }), year).luxury, 'undetermined');
});

// One radio for each of the 7 states and territories that levy land tax, in the transfer duty
// order; the page says the Northern Territory has none.
test('land tax radios carry a scale for each of the 7 jurisdictions that levy land tax', () => {
  assert.equal(landTaxRadios.length, (landTaxHtml.match(/name="jurisdiction"/g) ?? []).length);
  // One checked radio for each group: the jurisdiction, the rates and a foreign or absentee owner.
  assert.equal((landTaxHtml.match(/ checked /g) ?? []).length, 3);
  assert.deepEqual(landTaxRadios.map(({ code }) => code), Object.keys(PLACES).filter((code) => code !== 'AU-NT'));
  for (const { code, label, data } of landTaxRadios) {
    assert.equal(label, data.name);
    assert.equal(PLACES[code], data.name);
  }
  // Which jurisdiction has which rule, as read on 16 November 2026.
  const holding = (key) => landTaxRadios.filter(({ data }) => key in data).map(({ code }) => code);
  assert.deepEqual(holding('fixed'), ['AU-ACT']);
  assert.deepEqual(holding('trustScale'), ['AU-NSW', 'AU-VIC', 'AU-QLD', 'AU-SA']);
  assert.deepEqual(holding('absenteeScale'), ['AU-QLD']);
  assert.deepEqual(holding('surcharge'), ['AU-NSW', 'AU-VIC', 'AU-QLD', 'AU-TAS', 'AU-ACT']);
  assert.deepEqual(holding('absenteeTrust'), ['AU-VIC']);
  assert.deepEqual(holding('payable'), ['AU-SA', 'AU-TAS']);
  assert.deepEqual(holding('surchargeBase'), ['AU-NSW', 'AU-TAS']);
  assert.deepEqual(holding('mrit'), ['AU-WA']);
  assert.deepEqual(landTaxRadios.flatMap(({ data }) => Object.keys(data)).filter((key, index, keys) => keys.indexOf(key) === index).sort(),
    ['absenteeScale', 'absenteeTrust', 'fixed', 'mrit', 'name', 'payable', 'scale', 'surcharge', 'surchargeBase', 'trustScale']);
  assert.equal(landTaxPlaces['AU-ACT'].data.fixed, '1778');
  assert.match(landTaxHtml, /The Northern Territory has no land tax\./);
  // Each scale's land tax year, SA's s 6 rule and Tas's s 7 rounding are stated on the page.
  assert.match(landTaxHtml, /the 2026 calendar year in New South Wales and Victoria, and the 2026-27 financial year in Queensland, Western Australia, South Australia, Tasmania and the Australian Capital Territory\./);
  assert.match(landTaxHtml, /under section 6 of the Land Tax Act 1936 \(SA\) no land tax is payable where the calculated amount is under \$20/);
  assert.match(landTaxHtml, /section 7 of the Land Tax Rating Act 2000 \(Tas\)/);
  // The indexes describe what the page computes: trust rates and surcharges, not only the general scale.
  for (const index of ['../llms.txt', '../.well-known/llms.txt', '../tools/business-calculators/index.html']) {
    const entry = readFileSync(new URL(index, import.meta.url), 'utf8').split('\n').find((line) => line.includes('/land-tax/'));
    assert.match(entry, /at the general or trust rates, with a foreign or absentee owner surcharge and WA.s metropolitan region improvement tax where chosen, before any exemption\./, index);
  }
});

// Worked by hand from the rates read on 16 November 2026: each surcharge and MRIT starts at its
// first value, and a refused choice is named rather than taxed at another scale.
test('land tax applies trust rates, surcharges and MRIT from their first value and refuses what it cannot compute', () => {
  const year = (value, place, choices) => calculations.landTaxYear(...landTaxArgs([value, place, choices]));
  const parts = ({ tax, surcharge, mrit, total }) => [tax, surcharge, mrit, total];
  for (const [value, place, choices, expected] of [
    // NSW special trust: 1.6% from the first dollar, 2% above $6,571,000.
    ['1', 'AU-NSW', { trust: true }, [0.02, 0, 0, 0.02]], ['6571000', 'AU-NSW', { trust: true }, [105136, 0, 0, 105136]],
    ['6571001', 'AU-NSW', { trust: true }, [105136.02, 0, 0, 105136.02]],
    // NSW surcharge: 5% of the surcharge value even with no land tax.
    ['0', 'AU-NSW', { foreign: true, surchargeValue: '500000' }, [0, 25000, 0, 25000]],
    // Victorian trust surcharge rates: $82 from $25,000, and 1.1072% of $1,199,999 is 13,286.388928 dollars.
    ['24999', 'AU-VIC', { trust: true }, [0, 0, 0, 0]], ['25000', 'AU-VIC', { trust: true }, [82, 0, 0, 82]],
    ['2999999', 'AU-VIC', { trust: true }, [31649.39, 0, 0, 31649.39]],
    // Victorian absentee owner surcharge: 4% of the whole value from $50,000 at general rates; absentee trusts are refused under s 46IA.
    ['49999', 'AU-VIC', { foreign: true }, [0, 0, 0, 0]], ['50000', 'AU-VIC', { foreign: true }, [500, 2000, 0, 2500]],
    // Queensland: the absentee rates and 3.0c per $1 over $349,999 (Land Tax Act 2010 Schs 2 and 3); a foreign company or trustee pays the company rates.
    ['349999', 'AU-QLD', { foreign: true }, [0, 0, 0, 0]],
    ['350000', 'AU-QLD', { foreign: true }, [1450, 0.03, 0, 1450.03]],
    ['10000000', 'AU-QLD', { foreign: true }, [175000, 289500.03, 0, 464500.03]],
    ['10000000', 'AU-QLD', { trust: true, foreign: true }, [187500, 289500.03, 0, 477000.03]],
    // WA MRIT: nil to $300,000, then 0.14 cents a dollar, so $4 over is 0.56 cents, which rounds to 1 cent.
    ['300000', 'AU-WA', { metro: true }, [0, 0, 0, 0]], ['300004', 'AU-WA', { metro: true }, [300, 0, 0.01, 300.01]],
    // South Australian trust rates: $125 plus 50 cents for each $100 or part over $25,000.
    ['25000', 'AU-SA', { trust: true }, [0, 0, 0, 0]], ['25001', 'AU-SA', { trust: true }, [125.5, 0, 0, 125.5]],
    ['936001', 'AU-SA', { trust: true }, [4681, 0, 0, 4681]],
    // Tasmania: 2% of the surcharge value, rounded to 10 cents (s 7), up to the taxable land value.
    ['600000', 'AU-TAS', { foreign: true, surchargeValue: '0' }, [3237.5, 0, 0, 3237.5]],
    ['125011', 'AU-TAS', {}, [50, 0, 0, 50]],
    ['125012', 'AU-TAS', {}, [50.1, 0, 0, 50.1]],
    ['125100', 'AU-TAS', {}, [50.4, 0, 0, 50.4]],
    ['500003', 'AU-TAS', {}, [1737.5, 0, 0, 1737.5]],
    ['500004', 'AU-TAS', {}, [1737.6, 0, 0, 1737.6]],
    ['400000', 'AU-TAS', { foreign: true, surchargeValue: '400000' }, [1287.5, 8000, 0, 9287.5]],
    // South Australia s 6: calculated land tax under $20 is nil; $20.00 is payable.
    ['936001', 'AU-SA', {}, [0, 0, 0, 0]],
    ['939900', 'AU-SA', {}, [0, 0, 0, 0]],
    ['939901', 'AU-SA', {}, [20, 0, 0, 20]],
    // The ACT: 0.75% of $1 is 0.75 cents, so 1 cent.
    ['1', 'AU-ACT', { foreign: true }, [1778.01, 0.01, 0, 1778.02]],
  ]) {
    assert.deepEqual(parts(year(value, place, choices)), expected, `${place} ${value} ${JSON.stringify(choices)}`);
  }
  for (const [place, choices, message] of [
    ['AU-WA', { trust: true }, 'This calculator has no trust rates for Western Australia.'],
    ['AU-TAS', { trust: true }, 'This calculator has no trust rates for Tasmania.'],
    ['AU-SA', { foreign: true }, 'This calculator has no foreign or absentee owner rates for South Australia.'],
    ['AU-WA', { foreign: true }, 'This calculator has no foreign or absentee owner rates for Western Australia.'],
    ['AU-NSW', { metro: true }, 'The metropolitan region improvement tax applies only in Western Australia.'],
    ['AU-NSW', { foreign: true }, 'Enter the surcharge value as a whole number between 0 and 1000000000.'],
    ['AU-VIC', { trust: true, foreign: true }, 'A Victorian absentee trust’s surcharge turns on its absentee beneficiaries’ interests (section 46IA of the Land Tax Act 2005 (Vic)), which this calculator does not take.'],
    ['AU-TAS', { foreign: true, surchargeValue: '1.5' }, 'Enter the surcharge value as a whole number between 0 and 1000000000.'],
    ['AU-TAS', { foreign: true, surchargeValue: '1000001' }, 'Surcharge value cannot exceed the taxable land value in Tasmania: the foreign investor land tax applies to residential general land, part of the owner’s taxable land.'],
  ]) {
    assert.throws(() => year('1000000', place, choices), { message }, `${place} ${JSON.stringify(choices)}`);
  }
  assert.throws(() => year('125008', 'AU-TAS', { foreign: true, surchargeValue: '2' }),
    { message: 'Rounding the land tax and the foreign investor land tax to 10 cents each gives a different total from rounding their sum; which section 7 of the Land Tax Rating Act 2000 (Tas) requires is unsettled.' });
  assert.throws(() => calculations.landTaxYear('1000000', { ...landTaxPlaces['AU-NSW'].data, payable: 'unknown' }),
    { message: 'This jurisdiction’s rate table is not usable.' });
});

// Worked by hand from the scales read on 16 November 2026: a band applies from its first value.
test('land tax applies a band from its first value, adds the ACT fixed charge and rejects a broken table', () => {
  const tax = (value, place) => calculations.landTaxYear(...landTaxArgs([value, place])).tax;
  for (const [value, place, expected] of [
    // Victoria: nil below $50,000, a flat $500, then $975 to $299,999 and $1,350 + 0.3% from $300,000.
    ['49999', 'AU-VIC', 0], ['50000', 'AU-VIC', 500], ['299999', 'AU-VIC', 975], ['300010', 'AU-VIC', 1350.03],
    // Queensland: $600,000 itself pays $500.
    ['599999', 'AU-QLD', 0], ['600000', 'AU-QLD', 500],
    // Western Australia: nil to $300,000, then a flat $300 to $420,000.
    ['300000', 'AU-WA', 0], ['300001', 'AU-WA', 300], ['420000', 'AU-WA', 300], ['420001', 'AU-WA', 300],
    // New South Wales: $100 + 1.6% of $1 above the threshold, and 2% above the premium threshold.
    ['1075001', 'AU-NSW', 100.02], ['6571000', 'AU-NSW', 88036], ['6571001', 'AU-NSW', 88036.02],
    // South Australia: $1 over a band's threshold is a whole $100 at that band's rate.
    ['1504001', 'AU-SA', 2841], ['3504001', 'AU-SA', 36002.4],
    // Tasmania: $125,000 itself pays $50, and $500,000 pays $1,737.50.
    ['124999', 'AU-TAS', 0], ['125000', 'AU-TAS', 50], ['500000', 'AU-TAS', 1737.5],
    // The ACT: the $1,778 fixed charge at any value, and 0.54% of $1 is 0.54 cents, so 1 cent.
    ['0', 'AU-ACT', 1778], ['1', 'AU-ACT', 1778.01], ['150000', 'AU-ACT', 2588], ['2000001', 'AU-ACT', 24878.01],
  ]) {
    assert.equal(tax(value, place), expected, `${place} ${value}`);
  }
  const nswData = landTaxPlaces['AU-NSW'].data;
  const nsw = nswData.scale.split(';').map((row) => row.split(','));
  const withScale = (rows) => ({ ...nswData, scale: rows.map((row) => row.join(',')).join(';') });
  assert.throws(() => calculations.landTaxYear('-1', nswData), { message: 'Enter a whole number between 0 and 1000000000.' });
  for (const broken of [[], nsw.slice(1), [nsw[0], nsw[2], nsw[1]], [nsw[0], ['1075001', '100', '1.6', '1075002', 'excess']],
    [nsw[0], ['1075000.5', '100', '1.6', '1075000', 'excess']], [nsw[0], ['1075001', '100', '1.6', '1075000', 'whole-value']],
    [nsw[0], ['1075001', '100', '1.60001', '1075000', 'excess']],
    // A malformed base or an extra field is refused in any band, not only the one a value falls in.
    [nsw[0], ['1075001', 'bad', '1.6', '1075000', 'excess'], nsw[2]], [nsw[0], nsw[1], ['6571001', '88036.001', '2', '6571000', 'excess']],
    [nsw[0], ['1075001', '100', '1.6', '1075000', 'excess', 'extra'], nsw[2]], [['0', '0', '0', '0', 'excess', ''], nsw[1], nsw[2]],
    // A rate over 100% or a base over the helpers' $1,000,000,000 is refused in any band too.
    [nsw[0], ['1075001', '100', '101', '1075000', 'excess'], nsw[2]], [nsw[0], ['1075001', '1000000001', '1.6', '1075000', 'excess'], nsw[2]]]) {
    for (const value of ['500', '2000000', '9000000']) {
      assert.throws(() => calculations.landTaxYear(value, withScale(broken)), { message: 'This jurisdiction’s rate table is not usable.' },
        `${JSON.stringify(broken)} ${value}`);
    }
  }
  for (const choice of ['trust', 'foreign', 'metro']) {
    for (const flag of ['false', 0, null]) {
      assert.throws(() => calculations.landTaxYear('2000000', nswData, { [choice]: flag }),
        { message: 'Trust rates, a foreign or absentee owner and the metropolitan region must each be true or false.' }, `${choice} ${flag}`);
    }
  }
});

// Payroll tax for 2026-27. The engine's table must be the page's data file, row for row: each
// item is a figure, and each 'rate' row a rate with the Australian wages it applies above.
const payrollTaxCsv = readFileSync(new URL('../tools/business-calculators/payroll-tax/payroll-tax-rates.csv', import.meta.url), 'utf8');
const payrollTaxHtml = readFileSync(new URL('../_includes/calculators/payroll-tax.html', import.meta.url), 'utf8');
const payrollTax = (wages, australian, place) => calculations.payrollTax(wages, australian, place);
const PAYROLL_TAX_PLACES = { ...PLACES, 'AU-VIC-REGIONAL': 'Victoria, regional employer' };
Object.assign(INPUTS, { payrollTax: (wages, australian, place) =>
  `${PAYROLL_TAX_PLACES[place]}, wages ${dollars(Number(wages))}, Australian wages ${dollars(Number(australian || wages))}` });
Object.assign(FORM_CALLS, { payrollTax: (f) => [f.wages, f.australian, f.jurisdiction] });
Object.assign(ENGINE_LABELS, { payrollTax: { deduction: 'deduction', taxable: 'taxable amount', tax: 'payroll tax',
  levy: 'first surcharge or levy', extraLevy: 'second surcharge or levy', total: 'total' } });

test('the payroll tax table is the page’s data file, with a source and dates for every figure', () => {
  const [header, ...lines] = payrollTaxCsv.trim().split(/\r?\n/).map((line) => (assert.ok(!line.includes('"')), line.split(',')));
  assert.deepEqual(header, ['employer', 'item', 'value', 'wages_over', 'in_force_from', 'provision', 'notes', 'source_url', 'checked_at']);
  const law = {};
  for (const [employer, item, value, over, from, provision, , url, checked] of lines) {
    assert.match(from, /^\d{4}-\d{2}-\d{2}$/, `${employer} ${item}`);
    assert.ok(from <= '2026-07-01' && provision && /^https:\/\//.test(url), `${employer} ${item}`);
    assert.equal(checked, employer === 'AU-NSW' ? '2026-11-20' : '2026-11-17');
    const entry = (law[employer] ??= employer === 'AU-VIC-REGIONAL' ? { ...law['AU-VIC'], rates: [] } : { rates: [] });
    if (item === 'rate') entry.rates.push([over, value]);
    else entry[item.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
  }
  const nsw = lines.filter(([employer]) => employer === 'AU-NSW');
  assert.deepEqual(nsw.map(([, item, , , from]) => [item, from]), [
    ['threshold', '2020-07-01'], ['rate', '2022-07-01'],
  ]);
  assert.deepEqual(law, PAYROLL_TAX_2026_27);
  const radios = [...payrollTaxHtml.matchAll(/<input type="radio" name="jurisdiction" value="([^"]+)"/g)].map(([, code]) => code);
  assert.deepEqual(radios, Object.keys(PAYROLL_TAX_2026_27));
});

// Published examples, read 17 November 2026. Revenue NSW, thresholds and rates: 'NSW wages
// (employed for 365 days) $1,500,000 ... Payroll tax calculated on $300,000'; '$1,200,000 x
// ($900,000 ÷ $3,000,000) = $360,000'.
test('payroll tax agrees with Revenue NSW’s examples', () => {
  assert.deepEqual(payrollTax('1500000', '', 'AU-NSW'), payrollTax('1500000', '1500000', 'AU-NSW'));
  assert.deepEqual([payrollTax('1500000', '', 'AU-NSW').taxable, payrollTax('1500000', '', 'AU-NSW').tax], [300000, 16350]);
  assert.equal(payrollTax('900000', '3000000', 'AU-NSW').deduction, 360000);
});

// SRO Victoria, payroll tax surcharges, example 2 (2025-26, the same thresholds): $80 million in
// Victoria and $70 million in NSW give thresholds of '$5,333,333.33' and '$53,333,333.33'; each
// surcharge is 0.5% of Victorian wages above each. Threshold and phase-out rate, example 1, says
// the full-year Victoria-only deduction is '$5 million minus their wage bill multiplied by the
// phase-out rate': here ($5,000,000 - $4,200,000) x 50% = $400,000, and $3,800,000 at 4.85%.
test('payroll tax agrees with the Victorian State Revenue Office’s examples', () => {
  const surcharge = Math.round(((80000000 - 5333333.33) * 0.005 + (80000000 - 53333333.33) * 0.005) * 100) / 100;
  const big = payrollTax('80000000', '150000000', 'AU-VIC');
  assert.deepEqual([big.deduction, big.tax, big.levy, big.extraLevy], [0, 3880000, surcharge, surcharge]);
  assert.equal(big.total, 3880000 + 2 * surcharge);
  assert.deepEqual([payrollTax('4200000', '', 'AU-VIC').deduction, payrollTax('4200000', '', 'AU-VIC').tax], [400000, 184300]);
  assert.equal(payrollTax('4200000', '', 'AU-VIC-REGIONAL').tax, 46075);
});

// Queensland Revenue Office, payroll tax deductions (example image AD-July-2023.png): Queensland
// wages $1,356,789 and Australian wages $1,789,776 give an annual deduction of $932,460 to the dollar.
test('payroll tax agrees with the Queensland Revenue Office’s deduction example', () => {
  const qld = payrollTax('1356789', '1789776', 'AU-QLD');
  assert.equal(Math.round(qld.deduction), 932460);
  assert.deepEqual([qld.deduction, qld.taxable, qld.tax], [932459.64, 424329.36, 20155.64]);
});

// RevenueWA, payroll tax employer guide (updated 2 June 2026): annual wages of $1,104,000 give
// '$6,600'. Its local example ($1,200,000: deduction '$969,231', tax '$12,692.30') and interstate
// example ($1,000,000 in WA of $4,000,000: '$134,616', '$47,596.12') round the deduction to the
// dollar first; the Act sets no rounding, so this calculator keeps the cents.
test('payroll tax agrees with RevenueWA’s examples', () => {
  assert.deepEqual(payrollTax('1104000', '', 'AU-WA'), payrollTax('1104000', '1104000', 'AU-WA'));
  assert.deepEqual([payrollTax('1104000', '', 'AU-WA').deduction, payrollTax('1104000', '', 'AU-WA').tax], [984000, 6600]);
  assert.deepEqual([payrollTax('1200000', '', 'AU-WA').deduction, payrollTax('1200000', '', 'AU-WA').tax], [969230.77, 12692.31]);
  assert.deepEqual([payrollTax('1000000', '4000000', 'AU-WA').deduction, payrollTax('1000000', '4000000', 'AU-WA').tax],
    [134615.38, 47596.15]);
});

// RevenueSA, Guide to Legislation 2026-27 (version 2026-27.01): '$800,000' of '$1,600,000' gives a
// deduction of '$300,000' and '$500,000' of '$2,000,000' '$150,000'. Sch 1 cl 5(2) gives 2.475% at
// $1,600,000; the guide's rate table cuts it to 2.47%.
test('payroll tax agrees with RevenueSA’s deduction examples and the Act’s phased rate', () => {
  assert.deepEqual([payrollTax('500000', '2000000', 'AU-SA').deduction, payrollTax('500000', '2000000', 'AU-SA').tax], [150000, 17325]);
  const phased = payrollTax('800000', '1600000', 'AU-SA');
  assert.deepEqual([phased.deduction, phased.tax, phased.lines[0].rate], [300000, 12375, '2.475%']);
  assert.equal(payrollTax('1560000', '', 'AU-SA').lines[0].rate, '1.485%');
  assert.equal(payrollTax('1512345.67', '', 'AU-SA').lines[0].rate, 'about 0.3056%');
});

// SRO Tasmania, annual adjustment return guideline (2025-26, the same thresholds and rates):
// example 1, $2,400,000 in Tasmania only, '$30,000' + '$24,400' = '$54,400'; example 2,
// $2,400,000 of $3,000,000, '$24,000' + '$48,800' = '$72,800'.
test('payroll tax agrees with the Tasmanian State Revenue Office’s examples', () => {
  const only = payrollTax('2400000', '', 'AU-TAS');
  assert.deepEqual([only.lines.map((line) => line.amount), only.tax], [[30000, 24400], 54400]);
  const shared = payrollTax('2400000', '3000000', 'AU-TAS');
  assert.deepEqual([shared.deduction, shared.lines.map((line) => [line.on, line.amount]), shared.tax],
    [1000000, [[600000, 24000], [800000, 48800]], 72800]);
});

// No numeric example is published by the ACT Revenue Office or, on a page that could be read, the
// Territory Revenue Office; these are worked by hand from the Acts. ACT: $3,000,000 less $1,750,000
// at 6.75% is $84,375; $25,000,000 of $30,000,000 has a deduction of $1,458,333.33 and 6.85% on
// $23,541,666.67 is $1,612,604.17. NT: $3,000,000 has a deduction of $2,500,000 less half of
// $500,000, $2,250,000, and 5.5% of $750,000 is $41,250.
test('payroll tax in the ACT and the Northern Territory agrees with examples worked from the Acts', () => {
  assert.deepEqual([payrollTax('3000000', '', 'AU-ACT').deduction, payrollTax('3000000', '', 'AU-ACT').tax], [1750000, 84375]);
  assert.deepEqual([payrollTax('25000000', '30000000', 'AU-ACT').deduction, payrollTax('25000000', '30000000', 'AU-ACT').tax],
    [1458333.33, 1612604.17]);
  assert.deepEqual([payrollTax('3000000', '', 'AU-NT').deduction, payrollTax('3000000', '', 'AU-NT').tax], [2250000, 41250]);
});

test('payroll tax thresholds, tapers and rate bands meet at their edges', () => {
  const tax = (wages, place, all = '') => payrollTax(wages, all, place);
  // South Australia's threshold is not its deduction: no tax to $1,500,000, a $600,000 deduction.
  for (const [place, threshold, deduction = threshold] of [['AU-NSW', '1200000'], ['AU-VIC', '1000000'], ['AU-QLD', '1300000'],
    ['AU-WA', '1000000'], ['AU-SA', '1500000', '600000'], ['AU-TAS', '1250000'], ['AU-ACT', '1750000'], ['AU-NT', '2500000']]) {
    assert.deepEqual([tax(threshold, place).deduction, tax(threshold, place).total], [Number(deduction), 0], place);
    assert.equal(tax('0', place, '0').total, 0, place);
  }
  // Each deduction reaches nil: Victoria at $5m, Queensland at $10.4m, WA at $7.5m, NT at $7.5m.
  for (const [place, wages] of [['AU-VIC', '5000000'], ['AU-QLD', '10400000'], ['AU-WA', '7500000'], ['AU-NT', '7500000']]) {
    assert.equal(tax(wages, place).deduction, 0, place);
    assert.ok(tax(String(Number(wages) - 7), place).deduction > 0, place);
  }
  assert.equal(tax('3000000', 'AU-VIC').deduction, 1000000);
  assert.deepEqual([tax('6500000', 'AU-QLD').lines[0].rate, tax('6500000.01', 'AU-QLD').lines[0].rate], ['4.75%', '4.95%']);
  assert.deepEqual([tax('20000000', 'AU-ACT').lines[0].rate, tax('20000000.01', 'AU-ACT').lines[0].rate], ['6.75%', '6.85%']);
  assert.deepEqual([tax('150000000', 'AU-ACT').lines[0].rate, tax('150000000.01', 'AU-ACT').lines[0].rate], ['7.85%', '8.75%']);
  assert.deepEqual([tax('99999999.99', 'AU-NT').lines[0].rate, tax('100000000', 'AU-NT').lines[0].rate], ['5.5%', '6.5%']);
  assert.deepEqual([tax('1500000.01', 'AU-SA').tax, tax('1700000', 'AU-SA').lines[0].rate, tax('1700000.01', 'AU-SA').lines[0].rate],
    [0, '4.95%', '4.95%']);
  assert.deepEqual([tax('1200000', 'AU-SA').deduction, tax('1200000', 'AU-SA').lines[0].rate, tax('1200000', 'AU-SA').total],
    [600000, '0%', 0]);
  assert.deepEqual([tax('500000', 'AU-SA').deduction, tax('500000', 'AU-SA').total], [500000, 0]);
  assert.deepEqual(tax('2000000', 'AU-TAS').lines.map((line) => line.on), [750000, 0]);
  // 0.25% of $400 above $10m is $1; nothing above $100m until wages pass it.
  assert.deepEqual([tax('10000000', 'AU-QLD').levy, tax('10000400', 'AU-QLD').levy, tax('100000000', 'AU-QLD').extraLevy], [0, 1, 0]);
  // Victoria above $100m: 0.5% of $90,000,100 and of $100, $450,000.50 + $0.50.
  assert.deepEqual([tax('10000000', 'AU-VIC').levy, tax('100000100', 'AU-VIC').levy], [0, 450001]);
});

test('payroll tax refuses wages it cannot work', () => {
  for (const [wages, australian, place, message] of [
    ['-1', '', 'AU-NSW', 'Enter an amount between 0 and 100000000000.'],
    ['1000', '-1', 'AU-NSW', 'Enter an amount between 0 and 100000000000.'],
    ['100000000000.01', '', 'AU-NSW', 'Enter an amount between 0 and 100000000000.'],
    ['', '', 'AU-NSW', 'Enter a number using digits only.'],
    ['NaN', '', 'AU-NSW', 'Enter a number using digits only.'],
    ['1500000.001', '', 'AU-NSW', 'Enter a number with no more than 2 decimal places.'],
    ['2000000', '1999999.99', 'AU-NSW', 'Enter total Australian wages of at least the wages in the state or territory.'],
    ['1500000', '', 'AU-VIC-METRO', 'Choose a state or territory.'],
    ['1500000', '', 'toString', 'Choose a state or territory.'],
  ]) {
    assert.throws(() => payrollTax(wages, australian, place), { message }, `${wages} ${australian} ${place}`);
  }
});

test('the payroll tax page opens on the result its calculation gives for the form’s inputs', () => {
  const example = payrollTaxHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const fields = formDefaults(payrollTaxHtml);
  const result = calculations.payrollTaxResult(fields.wages, fields.australian, fields.jurisdiction, aud);
  assert.equal(result.inputs, example[1]);
  assert.equal(result.rows.map((row) => row.join('|')).join(';'), example[2]);
  assert.equal(String(result.principal), example[3]);
  assert.equal(result.note, example[4]);
});

// Company tax and franking, foreign purchaser surcharges and business days: how each call and
// result reads on its page, and how each form passes its fields.
const SURCHARGE_STATUS = { citizen: 'Australian citizen', permanent: 'permanent visa', nz: 'New Zealand citizen on a special category visa',
  other: 'temporary visa or none', partner: 'partner or retirement visa' };
const SURCHARGE_ANSWERS = { nzResident: 'resides 6 months', resides: 'ordinarily resident', absent: 'away', home: 'lives there',
  amendable: 'deed amendable', control: 'foreign trustee or appointor', named: 'foreign named beneficiary', exemption: 'exemption sought' };
const BUSINESS_DAY_PLACE_NAMES = { ...Object.fromEntries(Object.entries(PLACES).map(([code, name]) => [code.slice(3), name])),
  any: 'Any state or territory' };
Object.assign(INPUTS, {
  companyTax: (i) => `Turnover ${dollars(i.turnover)}, passive income ${dollars(i.passive)} of ${dollars(i.assessable)}, taxable income `
    + `${dollars(i.taxable)}; ${i.existed ? `last year turnover ${dollars(i.prior.turnover)}, passive income ${dollars(i.prior.passive)} of `
    + `${dollars(i.prior.assessable)}` : 'no previous year'}; dividend ${dollars(i.dividend)} franked ${i.franking}%, marginal rate ${i.marginal}%`,
  foreignSurcharge: (b, p) => {
    const interests = `foreign ${b.largest}% largest and ${b.combined}% together${b.absentee === '0' ? '' : `, absentee ${b.absentee}%`}`;
    const who = { individual: `individual, ${SURCHARGE_STATUS[b.status]}, ${b.daysBefore} and ${b.daysDecember} days in Australia`,
      company: `company${b.overseas ? ' incorporated overseas' : ''}, ${interests}`, trust: `fixed trust, ${interests}`,
      smsf: `SMSF, ${interests}`, discretionary: `discretionary trust, ${b.capital}% of capital and ${b.defaults}% in default to foreign persons` }[b.type];
    const answers = Object.entries(SURCHARGE_ANSWERS).filter(([flag]) => b[flag]).map(([, text]) => `, ${text}`).join('');
    return `${PLACES[p.place]}, ${who}${answers}; ${p.use} property ${dollars(p.value)}${p.share === p.value ? '' : `, share ${dollars(p.share)}`}, `
      + `land ${dollars(p.land)}`;
  },
  businessDays: (q) => `${BUSINESS_DAY_PLACE_NAMES[q.place]}, ${q.mode === 'count' ? `${longDay(q.start)} to ${longDay(q.end)}`
    : `${q.count} business ${q.count === '1' ? 'day' : 'days'} ${q.mode === 'add' ? 'after' : 'before'} ${longDay(q.start)}`}`,
});
Object.assign(FORM_CALLS, {
  companyTax: (f) => [{ turnover: f.turnover, assessable: f.assessable, passive: f.passive, taxable: f.taxable, existed: f.existed === 'yes',
    prior: { turnover: f['prior-turnover'], assessable: f['prior-assessable'], passive: f['prior-passive'] }, dividend: f.dividend,
    franking: f.franking, marginal: f.marginal }],
  foreignSurcharge: (f) => [{ type: f.buyer, status: f.status, daysBefore: f['days-before'], daysDecember: f['days-december'],
    ...Object.fromEntries(Object.keys(SURCHARGE_ANSWERS).map((flag) => [flag, f[flag.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)] === 'yes'])),
    overseas: f.overseas === 'yes', largest: f.largest, combined: f.combined, absentee: f.absentee, capital: f.capital, defaults: f.defaults },
  { place: f.jurisdiction, use: f.use, value: f.value, share: f.share, land: f.land }],
  businessDays: (f) => [{ mode: f.mode, place: f.place, start: f.start, end: f.end, count: f.count }],
});
Object.assign(ENGINE_LABELS, {
  companyTax: { rate: (v) => `tax rate ${v}%`, tax: 'tax', imputationRate: (v) => `franking rate ${v}%`, maximum: 'maximum franking credit',
    credit: 'franking credit', net: (v) => (v < 0 ? `refund ${dollars(-v)}` : `tax left to pay ${dollars(v)}`) },
  foreignSurcharge: { dutyRate: (v) => (v === null ? 'no duty surcharge' : `duty surcharge rate ${v}%`), duty: 'duty surcharge',
    land: 'land tax surcharge' },
  businessDays: { days: (v) => `${v} business ${v === 1 ? 'day' : 'days'}`, date: (v) => `date ${longDay(v)}` },
});
const businessDayRows = JSON.parse(readFileSync(new URL('../_data/payday_super_business_days.json', import.meta.url), 'utf8')).non_business_days;
const businessDayHolidays = calculations.parseHolidays(JSON.stringify(businessDayRows));

// The GST margin scheme: how each call and result reads on its page, and how its form passes its fields.
const MARGIN_WHAT = { freehold: 'Freehold', stratum: 'Stratum unit', lease: 'Long-term lease', other: 'Not land, a unit or a long-term lease' };
const MARGIN_HOW = { margin: 'bought under the margin scheme', untaxed: 'bought in a sale not taxable',
  'before-2000': 'held since before 1 July 2000', 'full-gst': 'bought with GST on the whole price', special: 'acquired under section 75-11' };
const counted = (value) => Number(value).toLocaleString('en-AU');
Object.assign(INPUTS, {
  gstMarginScheme: (i) => `${MARGIN_WHAT[i.interest]}${i.taxable ? '' : ', not a taxable sale'}${i.agreed ? '' : ', no written agreement'}, `
    + `${MARGIN_HOW[i.acquired]}${i.associate ? ', sold to an associate' : ''}; price ${dollars(i.price)} GST-${i.basis}, `
    + `${i.method === 'valuation' ? 'valuation' : 'cost'} ${dollars(i.cost)}${i.valuationDay ? ` as at ${i.valuationDay}` : ''}`
    + `${i.part === i.whole ? '' : `, ${counted(i.part)} of ${counted(i.whole)}`}`,
});
Object.assign(FORM_CALLS, {
  gstMarginScheme: (f) => [{ interest: f.interest, taxable: f.taxable === 'yes', agreed: f.agreed === 'yes', acquired: f.acquired,
    associate: f.associate === 'yes', method: f.method, price: f.price, basis: f.basis, cost: f.cost, part: f.part, whole: f.whole,
    ...(f.method === 'valuation' ? { valuationDay: f['valuation-day'], registrationAtTransition: f['registration-at-transition'],
      valuationProperty: f['valuation-property'],
      registrationEffectiveDay: f['registration-effective-day'], registrationApplicationDay: f['registration-application-day'] } : {}) }],
});
Object.assign(ENGINE_LABELS, {
  gstMarginScheme: { applies: (v) => (v ? 'margin scheme can apply' : 'margin scheme cannot apply'), share: (v) => `cost share ${dollars(v)}`,
    consideration: (v) => `GST-inclusive price ${dollars(v)}`, margin: (v) => `margin ${dollars(v)}`,
    schemeGst: (v) => `margin scheme GST ${dollars(v)}`, basicGst: (v) => `GST on the whole price ${dollars(v)}`,
    saving: (v) => `saved ${dollars(v)}`, gst: (v) => `GST payable ${dollars(v)}` },
});

test('the GST margin scheme requires an approved valuation as at the statutory day', () => {
  const input = { interest: 'freehold', taxable: true, agreed: true, acquired: 'before-2000', associate: false,
    method: 'valuation', price: '660000', basis: 'inclusive', cost: '440000', part: '1', whole: '1' };
  const atTransition = { ...input, registrationAtTransition: 'yes', valuationDay: '2000-07-01', valuationProperty: 'unimproved' };
  assert.throws(() => calculations.gstMarginScheme(input), /registered or required/);
  assert.throws(() => calculations.gstMarginScheme({ ...atTransition, valuationDay: '' }), /valuation date/);
  assert.throws(() => calculations.gstMarginScheme({ ...atTransition, valuationDay: '2000-07-02' }), /2000-07-01/);
  assert.equal(calculations.gstMarginScheme(atTransition).gst, 20000);
  assert.equal(calculations.gstMarginScheme({ ...atTransition, valuationProperty: 'improved' }).gst, 20000);
  assert.throws(() => calculations.gstMarginScheme({ ...atTransition, valuationProperty: 'unimproved-government' }), /item 4/);

  const lateRegistration = { ...atTransition, registrationAtTransition: 'applied-later', valuationDay: '2003-04-30',
    registrationEffectiveDay: '2003-05-01', registrationApplicationDay: '2003-04-30' };
  assert.equal(calculations.gstMarginScheme(lateRegistration).gst, 20000);
  assert.throws(() => calculations.gstMarginScheme({ ...lateRegistration, valuationDay: '2003-05-01' }), /2003-04-30/);
  assert.throws(() => calculations.gstMarginScheme({ ...lateRegistration, registrationEffectiveDay: '' }), /date GST registration took effect/);
  assert.throws(() => calculations.gstMarginScheme({ ...lateRegistration, registrationApplicationDay: '2003-02-30' }), /date you applied/);
  assert.throws(() => calculations.gstMarginScheme({ ...lateRegistration, registrationEffectiveDay: '2000-07-01' }), /after 1 July 2000/);
  assert.throws(() => calculations.gstMarginScheme({ ...lateRegistration, registrationApplicationDay: '', valuationDay: '2003-05-01' }), /date you applied/);
  assert.throws(() => calculations.gstMarginScheme({ ...lateRegistration, valuationProperty: '' }), /improvements on 1 July 2000/);
  assert.throws(() => calculations.gstMarginScheme({ ...lateRegistration, valuationProperty: 'improved' }), /items 2 and 3/);
  const noApplication = { ...lateRegistration, registrationAtTransition: 'no-application', valuationDay: '2003-05-01' };
  assert.throws(() => calculations.gstMarginScheme(noApplication), /clear the application date/);
  assert.equal(calculations.gstMarginScheme({ ...noApplication, registrationApplicationDay: '' }).gst, 20000);
  assert.equal(calculations.gstMarginScheme({ ...lateRegistration, registrationApplicationDay: '2003-05-02', valuationDay: '2003-05-01' }).gst, 20000);
  assert.equal(calculations.gstMarginScheme({ ...input, method: 'consideration', cost: '220000' }).gst, 40000);
});

test('the GST margin scheme page opens on GSTR 2006/8 Example 6 as its calculation gives it', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const html = calculatorInclude('gst-margin-scheme');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/).slice(1);
  const r = calculations.gstMarginSchemeResult(FORM_CALLS.gstMarginScheme(formDefaults(html))[0], aud);
  assert.deepEqual([r.inputs, r.rows.map((row) => row.join('|')).join(';'), String(r.principal), r.note], example);
  assert.equal(r.rows[r.principal][1], '$13,636.36');
});

// GSTR 2006/8 Example 14 (paragraph 145): GST-inclusive price = ((E - C) / 10) + E, so the GST on a
// GST-exclusive price is 1/11 of the margin on the price it gives, to the cent either way.
test('a GST-exclusive price adds GST that is 1/11 of the margin on the price it makes', () => {
  const input = { interest: 'freehold', taxable: true, agreed: true, acquired: 'margin', associate: false, method: 'consideration',
    basis: 'exclusive', part: '1', whole: '1' };
  for (const [price, cost] of [['96364', '60000'], ['100000.05', '100000'], ['250000.01', '0'], ['900000000000.07', '1']]) {
    const exclusive = calculations.gstMarginScheme({ ...input, price, cost });
    const inclusive = calculations.gstMarginScheme({ ...input, basis: 'inclusive', price: exclusive.consideration.toFixed(2), cost });
    assert.equal(inclusive.schemeGst, exclusive.schemeGst, price);
  }
});

// Section 75-15 takes the exact proportion and s 9-90 rounds only the GST, as PR 740's command does: a share rounded
// to the cent first would move each of these GSTs by a cent.
test('the margin scheme GST on a lot is worked from the exact share and rounded once', () => {
  const input = { interest: 'freehold', taxable: true, agreed: true, acquired: 'margin', associate: false, method: 'consideration' };
  const inclusive = calculations.gstMarginScheme({ ...input, basis: 'inclusive', price: '863124.48', cost: '135641.61', part: '289', whole: '306' });
  assert.deepEqual([inclusive.share, inclusive.schemeGst], [128105.97, 66819.87]);
  const exclusive = calculations.gstMarginScheme({ ...input, basis: 'exclusive', price: '684719.36', cost: '80630.34', part: '781', whole: '4306' });
  assert.deepEqual([exclusive.share, exclusive.schemeGst], [14624.31, 67009.5]);
  // The margin shown is the exact one rounded: $1.00 less half of 1 cent is $0.995, so $1.00, not $1.00 less a rounded cent.
  const tiny = calculations.gstMarginScheme({ ...input, basis: 'inclusive', price: '1', cost: '0.01', part: '1', whole: '2' });
  assert.deepEqual([tiny.share, tiny.margin, tiny.schemeGst], [0.01, 1, 0.09]);
});

test('the margin scheme leaves the buyer without an input tax credit and says so', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const call = FORM_CALLS.gstMarginScheme(formDefaults(calculatorInclude('gst-margin-scheme')))[0];
  assert.match(calculations.gstMarginSchemeResult(call, aud).note, /cannot claim an input tax credit .*section 75-20/);
  const ineligible = calculations.gstMarginSchemeResult({ ...call, acquired: 'full-gst' }, aud);
  assert.deepEqual(ineligible.rows[ineligible.principal], ['GST on the sale, 1/11 of the GST-inclusive price', '$17,272.73']);
  // PR 740's command names s 11-5: only a buyer making a creditable acquisition can claim the credit.
  assert.match(ineligible.note, /creditable acquisition \(section 11-5: .*can claim an input tax credit/);
  // A part acquired with GST on the whole price is refused with s 75-22, as the command refuses it.
  assert.throws(() => calculations.gstMarginScheme({ ...call, acquired: 'special' }), /section 75-22/);
});

test('the company tax law is the Income Tax Rates Act’s, and the page states it', () => {
  assert.deepEqual(COMPANY_TAX_LAW, { threshold: '50000000', passiveLimit: '80', baseRate: '25', rate: '30' });
  const html = readFileSync(new URL('../_includes/calculators/company-tax.html', import.meta.url), 'utf8');
  assert.match(html, /25% for a base rate entity and 30% otherwise, where a base rate entity has no more than 80% of its assessable income as base rate entity passive income and aggregated turnover of less than \$50 million/);
  assert.match(html, /Compilation No\. 66, 1 July 2026/);
});

// ATO, Allocating franking credits, example 2, read 18 November 2026: Dillmore Manufacture franks
// a $100,000 distribution at 30% and shows '$42,857.75' from a gross-up rate rounded to 2.3333.
// Section 202-60 gives $100,000 x 30/70 = $42,857.142857..., so the exact credit is $42,857.14.
test('a franking credit never exceeds the section 202-60 maximum, which is exact to the cent', () => {
  const dillmore = calculations.companyTax({ turnover: '45000000', assessable: '45000000', passive: '0', taxable: '0', existed: true,
    prior: { turnover: '52000000', assessable: '52000000', passive: '0' }, dividend: '100000', franking: '100', marginal: '0' });
  assert.deepEqual([dillmore.rate, dillmore.imputationRate, dillmore.maximum], [25, 30, 42857.14]);
  let seed = 20261118;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  const year = { turnover: '1', assessable: '1', passive: '0' };
  for (let i = 0; i < 500; i += 1) {
    const dividend = (next() / 100).toFixed(2);
    const franking = (next() % 10001 / 100).toFixed(2);
    for (const prior of [year, { ...year, turnover: '50000000' }]) {
      const r = calculations.companyTax({ ...year, taxable: '0', existed: true, prior, dividend, franking, marginal: '0' });
      // Whole cents: the maximum is the exact figure rounded down, and the credit is no more than it.
      const exact = Number(dividend) * 100 * r.imputationRate / (100 - r.imputationRate);
      assert.equal(Math.round(r.maximum * 100), Math.floor(exact + 1e-6), `${dividend}`);
      assert.ok(r.credit <= r.maximum, `${dividend} ${franking}`);
      assert.equal(r.net, -r.credit);
    }
  }
});

test('company tax refuses an unanswered question and figures it cannot work', () => {
  const happy = { turnover: '104000', assessable: '104000', passive: '4000' };
  const input = { ...happy, taxable: '104000', existed: true, prior: happy, dividend: '30000', franking: '100', marginal: '30' };
  assert.throws(() => calculations.companyTax({ ...input, existed: 'yes' }), { message: 'Say whether the company existed in the previous income year.' });
  assert.throws(() => calculations.companyTax({ ...input, prior: { ...happy, passive: '104000.01' } }),
    { message: 'Base rate entity passive income cannot be more than assessable income.' });
  for (const field of ['franking', 'marginal']) assert.throws(() => calculations.companyTax({ ...input, [field]: '100.01' }), field);
  for (const field of ['taxable', 'dividend']) assert.throws(() => calculations.companyTax({ ...input, [field]: '-0.01' }), field);
  assert.throws(() => calculations.companyTax({ ...input, dividend: '1.001' }), { message: 'Enter a number with no more than 2 decimal places.' });
  // A company that did not exist last year ignores last year's figures, however malformed.
  assert.equal(calculations.companyTax({ ...input, existed: false, prior: { turnover: '', assessable: '', passive: '' } }).imputation, 'new');
});

test('each foreign owner land tax surcharge scale is the land tax calculator’s', () => {
  for (const [code, law] of Object.entries(FOREIGN_SURCHARGES)) {
    assert.equal(law.land, landTaxPlaces[code]?.data.surcharge, code);
    if (code === 'AU-VIC') {
      assert.equal(law.trustLand, '0,0,0,0,excess;25000,0,4,0,excess');
      assert.equal(landTaxPlaces[code]?.data.absenteeTrust, 'unsupported');
    } else {
      assert.equal(law.trustLand, undefined, code);
    }
    assert.equal(law.name, PLACES[code]);
  }
});

const noAnswers = { type: 'individual', status: 'other', daysBefore: '0', daysDecember: '0', nzResident: false, resides: false, absent: false,
  home: false, overseas: false, largest: '0', combined: '0', absentee: '0', capital: '0', amendable: false, control: false, named: false, defaults: '0',
  exemption: false };
const surcharge = (buyer, place, use = 'residential') => calculations.foreignSurcharge({ ...noAnswers, ...buyer },
  { place, use, value: '1000000', share: '1000000', land: '1000000' });

// Each jurisdiction's test of a discretionary trust, as its revenue office states it (sources on the page).
test('each jurisdiction tests a discretionary trust its own way', () => {
  const trust = (answers) => ({ type: 'discretionary', ...answers });
  for (const [place, answers, foreign] of [
    ['AU-NSW', {}, false], ['AU-NSW', { capital: '0.01' }, true], ['AU-NSW', { amendable: true }, true],
    ['AU-VIC', { capital: '50' }, false], ['AU-VIC', { capital: '50.01' }, true],
    ['AU-QLD', { defaults: '49.99', capital: '100' }, false], ['AU-QLD', { defaults: '50' }, true],
    ['AU-WA', { defaults: '49.99' }, false], ['AU-WA', { control: true }, true], ['AU-WA', { defaults: '50' }, true],
    ['AU-SA', { capital: '100' }, false], ['AU-SA', { defaults: '0.01' }, true], ['AU-SA', { named: true }, true], ['AU-SA', { control: true }, true],
    ['AU-TAS', { capital: '49.99', defaults: '100' }, false], ['AU-TAS', { capital: '50' }, true]]) {
    assert.equal(surcharge(trust(answers), place).duty > 0, foreign, `${place} ${JSON.stringify(answers)}`);
  }
  // Victoria's land tax looks at named beneficiaries; the ACT's at a named person's most possible share.
  assert.equal(surcharge(trust({ capital: '100' }), 'AU-VIC').land, 0);
  assert.equal(surcharge(trust({ named: true }), 'AU-VIC').land, 40000);
  assert.equal(surcharge(trust({ capital: '100' }), 'AU-ACT').land, 0);
  assert.equal(surcharge(trust({ named: true, capital: '49.99' }), 'AU-ACT').land, 0);
  assert.equal(surcharge(trust({ named: true, capital: '50' }), 'AU-ACT').land, 7500);
});

test('each jurisdiction tests an individual, a company and a super fund its own way', () => {
  // Victoria: a New Zealand citizen is foreign for duty unless resident 6 months; a complying fund never pays the absentee surcharge.
  assert.equal(surcharge({ status: 'nz' }, 'AU-VIC').duty, 80000);
  assert.equal(surcharge({ status: 'nz', nzResident: true }, 'AU-VIC').duty, 0);
  assert.equal(surcharge({ type: 'smsf', largest: '100', combined: '100', absentee: '100' }, 'AU-VIC').land, 0);
  assert.equal(surcharge({ type: 'smsf', largest: '100', combined: '100' }, 'AU-VIC').duty, 80000);
  // Victoria's absentee owner surcharge starts at $25,000 of land for a trust and $50,000 for anyone else.
  const vicLand = (buyer) => calculations.foreignSurcharge({ ...noAnswers, ...buyer },
    { place: 'AU-VIC', use: 'residential', value: '40000', share: '40000', land: '40000' }).land;
  assert.deepEqual([vicLand({ type: 'trust', largest: '100', combined: '100', absentee: '100' }), vicLand({ absent: true })], [1600, 0]);
  // SRO Victoria, Absentee fixed trusts, example 1 (read 18 November 2026): Clara, an absentee, holds half of the
  // ABC Fixed Trust's $1 million of land, so the surcharge is $500,000 x 4% = $20,000.
  assert.equal(surcharge({ type: 'trust', largest: '50', combined: '50', absentee: '50' }, 'AU-VIC').land, 20000);
  // Victoria's land tax counts absentee interests, not foreign ones: foreign owners who live here are no absentees.
  const resident = (type) => surcharge({ type, largest: '60', combined: '60', absentee: '0' }, 'AU-VIC');
  assert.deepEqual([resident('company').duty, resident('company').land, resident('trust').duty, resident('trust').land], [80000, 0, 80000, 0]);
  assert.equal(surcharge({ type: 'company', largest: '0', combined: '0', absentee: '50.01' }, 'AU-VIC').land, 40000);
  // A fixed trust wholly foreign held, a quarter for absentees, pays on that quarter of the land.
  assert.equal(surcharge({ type: 'trust', largest: '100', combined: '100', absentee: '25' }, 'AU-VIC').land, 10000);
  // Queensland's land tax surcharge on an individual is the absentee test, on 30 June.
  assert.equal(surcharge({ absent: false }, 'AU-QLD').land, 0);
  assert.equal(surcharge({ absent: true }, 'AU-QLD').land, 19500.03);
  assert.equal(surcharge({ absent: true, resides: true }, 'AU-QLD').land, 0);
  // A company: 50% or more in Queensland, more than 50% in Victoria, 20% for one person in NSW.
  const company = (combined, largest = combined) => ({ type: 'company', largest, combined });
  assert.deepEqual(['AU-NSW', 'AU-VIC', 'AU-QLD'].map((place) => surcharge(company('50'), place).duty > 0), [true, false, true]);
  assert.deepEqual(['AU-NSW', 'AU-VIC', 'AU-QLD'].map((place) => surcharge(company('39.99', '19.99'), place).duty > 0), [false, false, false]);
  assert.equal(surcharge(company('40', '10'), 'AU-NSW').duty, 90000);
  // Western Australia and South Australia levy no land tax surcharge; the Northern Territory neither surcharge.
  assert.deepEqual(['AU-WA', 'AU-SA', 'AU-NT'].map((place) => surcharge({}, place).land), [0, 0, 0]);
  assert.equal(surcharge({}, 'AU-NT').landTest, 'The Northern Territory charges no foreign owner land tax surcharge, and no land tax');
  assert.equal(surcharge({}, 'AU-ACT').dutyTest, 'The Australian Capital Territory charges no foreign purchaser duty');
  assert.equal(surcharge({}, 'AU-NSW', 'primary').dutyTest, 'No surcharge: New South Wales charges it on residential property only');
});

test('foreign surcharges refuse what each Commissioner decides and answers they cannot use', () => {
  const purchase = { place: 'AU-NSW', use: 'residential', value: '1000000', share: '1000000', land: '1000000' };
  for (const [buyer, change, message] of [
    [{ nzResident: 'no' }, {}, 'Answer each yes or no question.'],
    [{ largest: '30', combined: '20' }, {}, 'The largest foreign interest cannot be more than all foreign interests together.'],
    [{}, { share: '1000001' }, 'The buyer’s share cannot be worth more than the whole property.'],
    [{}, { place: 'AU' }, 'Choose a state or territory.'], [{}, { use: 'farm' }, 'Choose what the property is used for.'],
    [{ type: 'partnership' }, {}, 'Choose who is buying.'], [{ status: 'resident' }, {}, 'Choose the individual’s citizenship or visa.']]) {
    assert.throws(() => calculations.foreignSurcharge({ ...noAnswers, ...buyer }, { ...purchase, ...change }), { message }, message);
  }
  for (const days of ['367', '-1', '200.5']) assert.throws(() => surcharge({ daysBefore: days }, 'AU-NSW'), days);
  // A partner visa is refused only for an individual: a company's status answer is not used.
  assert.equal(surcharge({ type: 'company', status: 'partner' }, 'AU-NSW').duty, 0);
});

test('provisional public holidays fall outside the business days coverage, and the state-only days are not in the table', () => {
  const { until } = BUSINESS_DAYS_COVERAGE;
  const provisional = businessDayRows.filter((row) => row.provisional);
  assert.ok(provisional.length > 0);
  for (const row of provisional) {
    assert.ok(row.date > until, row.date);
  }
  for (const { date, jurisdictions } of STATE_ONLY_HOLIDAYS) {
    assert.ok(!businessDayRows.some((row) => row.date === date && row.jurisdictions.some((place) => jurisdictions.includes(place))), date);
  }
  assert.deepEqual(businessDayHolidays.map(({ date }) => date), businessDayRows.filter((row) => !row.provisional).map(({ date }) => date));
  assert.deepEqual(Object.keys(BUSINESS_DAY_PLACES), [...new Set(businessDayRows.flatMap(({ jurisdictions }) => jurisdictions))].sort());
});

test('the calendar records Tasmania’s Easter Sunday public holiday from 2027', () => {
  // Statutory Holidays Act 2000 (Tas), s 4(da), inserted on 9 October 2026.
  const tasmanianEasterSunday = (date) => businessDayRows.find((row) => row.date === date && row.name === 'Easter Sunday')
    .jurisdictions.includes('TAS');
  assert.equal(tasmanianEasterSunday('2026-04-05'), false);
  assert.equal(tasmanianEasterSunday('2027-03-28'), true);
  assert.equal(tasmanianEasterSunday('2028-04-16'), true);
});

test('Victoria and national business days cover the confirmed 2027 Grand Final holiday', () => {
  const count = (place, start, end) =>
    calculations.businessDays({ mode: 'count', place, start, end, count: '1' }, businessDayHolidays);
  for (const place of ['VIC', 'any']) {
    assert.equal(count(place, '2027-08-31', '2027-09-01').days, 1);
    assert.equal(count(place, '2027-09-23', '2027-09-24').days, 1);
    const grandFinal = count(place, '2027-09-30', '2027-10-01');
    assert.equal(grandFinal.days, 0);
    assert.deepEqual(grandFinal.skipped, [{ date: '2027-10-01', name: 'Friday before the AFL Grand Final' }]);
    const forward = calculations.businessDays({
      mode: 'add', place, start: '2027-09-30', end: '2027-09-30', count: '1',
    }, businessDayHolidays);
    assert.equal(forward.date, place === 'VIC' ? '2027-10-04' : '2027-10-05');
    assert.equal(count(place, '2027-12-30', '2027-12-31').days, 1);
    assert.throws(() => count(place, '2027-12-31', '2028-01-01'), { message: /to 31 December 2027/ });
  }
  assert.equal(count('NSW', '2027-09-30', '2027-10-01').days, 1);
  assert.equal(count('VIC', '2027-11-01', '2027-11-02').days, 0);
  assert.equal(count('any', '2027-11-01', '2027-11-02').days, 1);
});

test('business days refuse an unusable table, an impossible date and a count they cannot work', () => {
  for (const text of ['{}', '[{"date":"2026-1-1","name":"x","jurisdictions":[],"provisional":false}]', '[{"date":"2026-01-01"}]']) {
    assert.throws(() => calculations.parseHolidays(text), { message: 'The public holiday table is not usable.' }, text);
  }
  const days = (question) => calculations.businessDays({ mode: 'count', place: 'NSW', start: '2026-11-18', end: '2026-11-18', count: '1',
    ...question }, businessDayHolidays);
  assert.throws(() => days({ start: '2026-02-29' }), { message: 'Enter the start date as a date.' });
  assert.throws(() => days({ end: '18/11/2026' }), { message: 'Enter the end date as a date.' });
  assert.throws(() => days({ mode: 'add', count: '0' }));
  assert.throws(() => days({ mode: 'add', count: '1.5' }));
  assert.throws(() => days({ place: 'AU-NSW' }), { message: 'Choose a state or territory.' });
  assert.throws(() => days({ mode: 'sum' }), { message: 'Choose what to work out.' });
  assert.throws(() => days({ start: '2025-12-31' }), { message: /^This page has public holidays from 1 January 2026 to 31 December 2027/ });
  // Melbourne Cup Day is not a holiday throughout Victoria in the table, so 'any' does not skip it.
  assert.equal(days({ place: 'any', start: '2026-11-02', end: '2026-11-04' }).days, 2);
  // The last covered day counts, and a count back stops at the first covered day.
  assert.equal(days({ start: '2027-12-30', end: '2027-12-31' }).days, 1);
  assert.equal(days({ mode: 'subtract', start: '2026-01-05', count: '1' }).date, '2026-01-02');
  assert.throws(() => days({ mode: 'subtract', start: '2026-01-02', count: '1' }));
  // A count and its reverse agree, and the holidays skipped are listed in date order either way.
  const on = days({ mode: 'add', start: '2026-12-21', count: '10' });
  assert.equal(days({ end: on.date, start: '2026-12-21' }).days, 10);
  assert.equal(days({ mode: 'subtract', start: on.date, count: '10' }).date, '2026-12-21');
  assert.deepEqual(on.skipped.map(({ date }) => date), ['2026-12-25', '2026-12-28', '2027-01-01']);
  assert.deepEqual(days({ mode: 'subtract', start: on.date, count: '10' }).skipped.map(({ date }) => date), ['2026-12-25', '2026-12-28', '2027-01-01']);
});

test('the company tax, foreign surcharge, business days, loan and hire purchase pages open on the result their calculations give', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const example = (page) => calculatorInclude(page).match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/).slice(1);
  const shown = (result) => [result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note];
  const opening = (page) => FORM_CALLS[shownCases[page].function](formDefaults(calculatorInclude(page)))[0];
  assert.deepEqual(shown(calculations.companyTaxResult(opening('company-tax'), aud)), example('company-tax'));
  const fields = formDefaults(calculatorInclude('foreign-surcharge'));
  const [buyer, purchase] = FORM_CALLS.foreignSurcharge(fields);
  assert.deepEqual(shown(calculations.foreignSurchargeResult(buyer, purchase, surchargeGenerals(purchase.value),
    { kind: fields.firb, consideration: fields['firb-consideration'], ownership: fields['firb-ownership'] }, aud)), example('foreign-surcharge'));
  assert.deepEqual(shown(calculations.businessDaysResult(opening('business-days'), businessDayHolidays)), example('business-days'));
  assert.deepEqual(shown(calculations.financeResult(opening('loan'), aud)), example('loan'));
  assert.deepEqual(shown(calculations.financeResult(opening('hire-purchase'), aud, formDefaults(calculatorInclude('hire-purchase')).agreement)),
    example('hire-purchase'));
});

// The SGC and Payday Super page: how each call and result reads.
const sgcHtml = readFileSync(new URL('../_includes/calculators/sgc-payday.html', import.meta.url), 'utf8');
const plainDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU',
  { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
Object.assign(INPUTS, {
  paydaySuperCharge: (x) => {
    const timing = { standard: '7 business days', first: '20 business days for a first contribution',
      'out-of-cycle': `out of cycle, next regular payday ${plainDate(x.nextPayday)}`,
      exceptional: `determination made ${plainDate(x.determination)}`,
      'first-out-of-cycle': `20 business days for a first contribution, out of cycle, next regular payday ${plainDate(x.nextPayday)}`,
      'out-of-cycle-exceptional': `out of cycle, next regular payday ${plainDate(x.nextPayday)}, determination made ${plainDate(x.determination)}` }[x.timing];
    const charge = x.late === '0' && x.onTime !== '0' ? [] : [
      ...(x.late === '0' ? [] : [`late ${dollars(Number(x.late))} received ${plainDate(x.received)}`]),
      `assessed ${plainDate(x.assessment)}`, `${x.assessed === 'yes' ? 'an' : 'no'} earlier ATO-initiated assessment`,
      x.disclosure === 'lodged' ? `disclosure lodged ${plainDate(x.lodged)}` : 'no disclosure',
      ...(x.assessment > '2027-01-01' ? [`GIC ${x.assumedRate}% assumed after 2026`] : [])];
    return [`Payday ${plainDate(x.payday)}`, timing, `earnings ${dollars(Number(x.earnings))}`,
      ...(x.earlier === '0' ? [] : [`${dollars(Number(x.earlier))} earlier in 2026-27`]),
      `on time ${dollars(Number(x.onTime))}`, ...charge].join('; ');
  },
  quarterlySgCharge: (x) => `Quarter ${x.quarter} of ${x.year}; salary or wages ${dollars(Number(x.wages))}; `
    + `ordinary time earnings ${dollars(Number(x.ote))}; contributions ${dollars(Number(x.contributions))}; lodged ${plainDate(x.lodged)}`,
});
Object.assign(FORM_CALLS, { paydaySuperCharge: (f) => [{ payday: f.payday, timing: f.timing, nextPayday: f['next-payday'],
  determination: f.determination, earnings: f.earnings, earlier: f.earlier, onTime: f['on-time'], late: f.late, received: f.received,
  assessment: f.assessment, assessed: f.assessed, disclosure: f.disclosure, lodged: f.disclosed, assumedRate: f['assumed-rate'] }] });
Object.assign(ENGINE_LABELS, {
  paydaySuperCharge: { due: (v) => `due ${longDay(v)}`, rule: (v) => v, sgAmount: (v) => `SG amount ${dollars(v)}`,
    base: (v) => `base shortfall ${dollars(v)}`, final: (v) => `final shortfall ${dollars(v)}`,
    days: (v) => `${v} days of notional earnings`, assumedDays: (v) => `${v} days at the assumed rate`,
    notional: (v) => `notional earnings ${dollars(v)}`, upliftPercent: (v) => `uplift ${v}%`, uplift: (v) => `uplift ${dollars(v)}`,
    charge: (v) => `SG charge ${dollars(v)}` },
  quarterlySgCharge: { payable: (v) => `payable ${longDay(v)}`, chargePercent: (v) => `charge percentage ${v.toFixed(2)}%`,
    shortfall: (v) => `shortfall ${dollars(v)}`, days: (v) => `${v} days`, interest: (v) => `nominal interest ${dollars(v)}`,
    administration: (v) => `administration component ${dollars(v)}`, charge: (v) => `SG charge ${dollars(v)}` },
});

test('Payday Super due dates count business days from the site’s calendar, to its last verified day', () => {
  const csv = readFileSync(new URL('../tools/payday-super/business-days/payday-super-business-days-v2.csv', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).slice(1).map((line) => line.split(',', 4));
  const calendar = JSON.parse(readFileSync(new URL('../_data/payday_super_business_days.json', import.meta.url), 'utf8'));
  assert.equal(calculations.CALENDAR_END, calendar.verified_until);
  assert.deepEqual(csv.filter(([, , , reason]) => reason === 'FULL_DAY_PUBLIC_HOLIDAY').map(([day]) => day),
    calculations.NON_BUSINESS_WEEKDAYS);
  assert.deepEqual(csv.filter(([, , status]) => status === 'UNKNOWN').map(([day]) => day),
    calendar.unresolved_part_days.map(({ date }) => date));
  const due = (payday, timing = 'standard', nextPayday = '', determination = '') =>
    calculations.paydaySuperDue({ payday, timing, nextPayday, determination }).due;
  // 3 August 2026 (NT Picnic Day) is not a business day; a weekend is not either.
  assert.equal(due('2026-07-23'), '2026-08-04');
  assert.equal(due('2026-07-24'), '2026-08-05');
  assert.equal(due('2027-06-30', 'first'), '2027-07-28');
  assert.throws(() => due('2027-06-30', 'out-of-cycle', '2027-08-24'),
    { message: 'That due date falls after 31 August 2027, where the business day calendar ends.' });
  assert.throws(() => due('2026-09-03', 'out-of-cycle', '2026-09-03'), { message: 'The next regular payday must be after the out-of-cycle payday.' });
  for (const timing of ['weekly', '__proto__', 'constructor', 'toString']) {
    assert.throws(() => due('2026-09-03', timing), { message: 'Choose how long the fund has to receive the contribution.' }, timing);
  }
  // Where more than one longer period applies, the fund has to the end of the latest (ATO LCR 2026/2
  // Example 9). An out-of-cycle bonus on Friday 7 August 2026 under a determination made on 7 August:
  // item 3 runs to 4 September; with the next regular payday on 10 September, item 2 runs to 21 September.
  const both = (next) => calculations.paydaySuperDue({ payday: '2026-08-07', timing: 'out-of-cycle-exceptional', nextPayday: next,
    determination: '2026-08-07' });
  assert.deepEqual(both('2026-09-10'), { due: '2026-09-21',
    rule: '7 business days after the next regular payday, subsection 18C(2) item 2' });
  assert.deepEqual(both('2026-08-10'), { due: '2026-09-04',
    rule: 'the later of 20 business days after payday and after the determination, subsection 18C(2) item 3' });
  // A new employee's first pay is a bonus paid out of cycle on 9 July 2026: item 1 runs to 7 August,
  // and item 2 to 7 business days after the next regular payday when that is later.
  assert.equal(due('2026-07-09', 'first-out-of-cycle', '2026-07-16'), '2026-08-07');
  assert.equal(due('2026-07-09', 'first-out-of-cycle', '2026-08-06'), '2026-08-17');
  for (const day of ['2026-02-30', '30/07/2026', '', '2027-07-01']) {
    assert.throws(() => due(day), { message: 'Enter a payday from 1 July 2026 to 30 June 2027.' }, day);
  }
});

test('Payday Super withholds deadlines that depend on part-day holidays', () => {
  const due = (payday, timing = 'standard', nextPayday = '', determination = '') =>
    calculations.paydaySuperDue({ payday, timing, nextPayday, determination }).due;
  assert.equal(due('2026-12-14'), '2026-12-23');
  assert.throws(() => due('2026-12-15'), /part-day holidays.*24 December 2026.*29 December 2026/);
  assert.throws(() => due('2026-12-21'), /part-day holidays.*4 January 2027.*5 January 2027.*6 January 2027/);
  assert.throws(() => due('2026-12-24'), /part-day holidays.*7 January 2027.*8 January 2027/);
  assert.equal(due('2026-12-31'), '2027-01-12');
  assert.throws(() => due('2026-12-01', 'first'), /part-day holidays.*31 December 2026.*4 January 2027.*5 January 2027/);
  assert.throws(() => due('2026-12-01', 'out-of-cycle', '2026-12-21'), /part-day holidays.*6 January 2027/);
  assert.throws(() => due('2026-12-01', 'exceptional', '', '2026-12-09'), /part-day holidays/);
  assert.equal(due('2026-12-21', 'out-of-cycle', '2027-01-08'), '2027-01-19');
});

test('Payday Super preserves an invariant charge and omits an ambiguous business-day count', () => {
  const inputs = { payday: '2026-12-14', timing: 'standard', nextPayday: '', determination: '',
    earnings: '1000', earlier: '0', onTime: '0', late: '120', received: '2026-12-24',
    assessment: '2027-02-01', assessed: 'no', disclosure: 'none', lodged: '', assumedRate: '11.51' };
  const result = calculations.paydaySuperCharge(inputs);
  assert.deepEqual([result.due, result.businessDays, result.daysLate, result.days], ['2026-12-23', null, 1, 1]);
  assert.deepEqual([result.notional, result.charge], [0.04, 0.06]);
  for (const received of ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07']) {
    assert.throws(() => calculations.paydaySuperCharge({ ...inputs, payday: '2026-12-21', received }),
      /part-day holidays.*4 January 2027.*6 January 2027/);
  }
});

// ATO, 'Making a voluntary disclosure for Payday Super' (last updated 1 July 2026), read 18 November
// 2026, Juliet: '$24.74' of notional earnings on $3,600 paid 25 days late and '$49.65 (based on 50
// days)', both at the 10% the example assumes.
test('notional earnings compound daily as the ATO’s Juliet example does', () => {
  const tenPercent = (days) => Array.from({ length: days }, () => [1000, 365]);
  assert.equal(calculations.compoundedEarnings(360000, tenPercent(25)), 2474);
  assert.equal(calculations.compoundedEarnings(360000, tenPercent(50)), 4965);
  assert.equal(calculations.compoundedEarnings(360000, []), 0);
  // Juliet's funds received the contributions on 10 December, 25 days after the 15 November due
  // date, and the 25 days include that day. The same count here, due 16 November 2026.
  const juliet = calculations.paydaySuperCharge({ payday: '2026-11-05', timing: 'standard', nextPayday: '', determination: '',
    earnings: '1000', earlier: '0', onTime: '0', late: '120', received: '2026-12-11', assessment: '2027-02-01', assessed: 'no',
    disclosure: 'none', lodged: '', assumedRate: '11.51' });
  assert.deepEqual([juliet.due, juliet.days, juliet.earningsTo, juliet.assumedDays], ['2026-11-16', 25, '2026-12-11', 0]);
});

// ATO, LCR 2026/3 Payday Super: calculation and assessment of the superannuation guarantee charge
// (5 August 2026), read 18 November 2026, paragraphs 176 to 181: at an assumed 10%, William's $510
// for 48 days gives '$6.75', Ella's $460 for the 19 days to and including the receipt day '$2.40',
// Kai's $750 for 48 days '$9.93', each rounded to the cent, and the uplift is '40% × ($1,160 +
// $19.08) = $471.63'.
test('notional earnings and the uplift round per employee as LCR 2026/3’s Employer Co example does', () => {
  const tenPercent = (days) => Array.from({ length: days }, () => [1000, 365]);
  assert.equal(calculations.compoundedEarnings(51000, tenPercent(48)), 675);
  assert.equal(calculations.compoundedEarnings(46000, tenPercent(19)), 240);
  assert.equal(calculations.compoundedEarnings(75000, tenPercent(48)), 993);
  assert.equal(675 + 240 + 993, 1908);
  // The same count through the engine: due 11 August 2026, receipt on 30 August is the 19th day.
  const ella = calculations.paydaySuperCharge({ payday: '2026-07-30', timing: 'standard', nextPayday: '', determination: '',
    earnings: '5500', earlier: '0', onTime: '200', late: '460', received: '2026-08-30', assessment: '2026-09-29', assessed: 'no',
    disclosure: 'none', lodged: '', assumedRate: '11.51' });
  assert.deepEqual([ella.due, ella.base, ella.final, ella.days], ['2026-08-11', 460, 0, 19]);
});

test('the Payday Super form identifies the statutory facts needed for its inputs', () => {
  const html = calculatorInclude('sgc-payday');
  assert.match(html, /Next scheduled payday \(only if regular qualifying earnings were paid that day\)/);
  assert.match(html, /if the employer actually paid regular qualifying earnings that day/);
  assert.match(html, /positive assessment still in force on payday/);
  assert.match(html, /positive, unrevoked SGC estimate/);
  assert.match(html, /initiated by the ATO or prompted by an invalid section 33 disclosure/);
  assert.match(html, /Approved voluntary disclosure before the assessment day/);
});

// Regulation 13D counts from the payday: the 30-day period starting on it ends on day 29. Earnings
// of $6,500 on 6 August 2026 give an SG amount of $780, due 17 August; $540 arrived on 2 September.
test('the administrative uplift falls by the regulation 13C and 13D points, to nil at most', () => {
  const base = { payday: '2026-08-06', timing: 'standard', nextPayday: '2026-08-06', determination: '2026-08-06', earnings: '6500',
    earlier: '0', onTime: '0', late: '540', received: '2026-09-02', assessment: '2027-06-30', assessed: 'yes', disclosure: 'lodged',
    lodged: '2026-08-06', assumedRate: '11.51' };
  for (const [lodged, percent] of [['2026-09-04', 20], ['2026-09-05', 25], ['2026-10-04', 25], ['2026-10-05', 30],
    ['2026-12-03', 30], ['2026-12-04', 45], ['2027-06-29', 45]]) {
    assert.equal(calculations.paydaySuperCharge({ ...base, lodged }).upliftPercent, percent, lodged);
  }
  assert.equal(calculations.paydaySuperCharge({ ...base, disclosure: 'none' }).upliftPercent, 60);
  assert.equal(calculations.paydaySuperCharge({ ...base, assessed: 'no' }).upliftPercent, 0);
  assert.equal(calculations.paydaySuperCharge({ ...base, assessed: 'no', lodged: '2026-12-04' }).upliftPercent, 25);
  const r = calculations.paydaySuperCharge({ ...base, assessed: 'no', disclosure: 'none' });
  assert.equal(r.uplift, Math.round((r.final + r.notional) * 40) / 100);
  assert.equal(r.charge, Math.round((r.final + r.notional + r.uplift) * 100) / 100);
  assert.throws(() => calculations.paydaySuperCharge({ ...base, assessed: 'maybe' }),
    { message: 'Choose whether a disqualifying ATO assessment or estimate applies for this payday.' });
  assert.throws(() => calculations.paydaySuperCharge({ ...base, disclosure: 'yes' }),
    { message: 'Choose whether an approved voluntary disclosure statement was lodged before the assessment day.' });
});

// The Payday Super cashflow page's schedule (its rows' reading is set beside the deferred tax page's).
const cashflow = (more) => calculations.paydayCashflow({ quarter: '1', cycle: 'fortnightly', firstPayday: '2026-07-02', earnings: '10000', ...more });

// ATO, 'Payment deadlines for Payday Super' (last updated 29 September 2026), read 26 November 2026:
// example 3, weekly pay on 10 December 2026, due 21 December 2026; example 4, fortnightly pay on
// 3 September 2026, due 14 September 2026.
test('Payday Super cashflow due dates are the SGC page’s, and match the ATO’s worked examples', () => {
  const weekly = cashflow({ quarter: '2', cycle: 'weekly', firstPayday: '2026-10-01' });
  assert.equal(weekly.paydays.find((p) => p.payday === '2026-12-10').due, '2026-12-21');
  const fortnightly = cashflow({ firstPayday: '2026-07-09' });
  assert.equal(fortnightly.paydays.find((p) => p.payday === '2026-09-03').due, '2026-09-14');
  for (const [quarter, from] of [['1', '2026-07-01'], ['2', '2026-10-01'], ['3', '2027-01-01'], ['4', '2027-04-01']]) {
    for (const cycle of ['weekly', 'fortnightly', 'monthly']) {
      for (const p of cashflow({ quarter, cycle, firstPayday: from }).paydays.filter((row) => !row.partDay)) {
        assert.equal(p.due, calculations.paydaySuperDue({ payday: p.payday, timing: 'standard', nextPayday: '', determination: '' }).due);
      }
    }
  }
});

test('Payday Super cashflow takes the earliest due date where a part-day holiday leaves it open', () => {
  const r = cashflow({ quarter: '2', cycle: 'weekly', firstPayday: '2026-10-01' });
  assert.deepEqual(r.paydays.filter((p) => p.partDay).map((p) => [p.payday, p.due]), [['2026-12-17', '2026-12-30'], ['2026-12-24', '2027-01-07']]);
  for (const p of r.paydays.filter((row) => row.partDay)) {
    assert.throws(() => calculations.paydaySuperDue({ payday: p.payday, timing: 'standard', nextPayday: '', determination: '' }),
      (error) => error.message.includes(`Possible dates are ${plainDate(p.due)} `) || error.message.includes(`Possible dates are ${plainDate(p.due)},`));
  }
});

test('Payday Super cashflow compares with 28 days after each quarter, none a weekend or calendar holiday', () => {
  for (const [quarter, { to, due }] of Object.entries(calculations.CASHFLOW_QUARTERS)) {
    const day = Date.parse(`${due}T00:00:00Z`);
    assert.equal(day - Date.parse(`${to}T00:00:00Z`), 28 * 86400000, quarter);
    assert.ok(![0, 6].includes(new Date(day).getUTCDay()) && !calculations.NON_BUSINESS_WEEKDAYS.includes(due), due);
  }
});

test('Payday Super cashflow builds the extra working capital payday by payday to the quarter’s total', () => {
  const r = cashflow({ earnings: '4321.07', firstPayday: '2026-07-09' });
  assert.deepEqual(r.paydays.map((p) => p.payday), ['2026-07-09', '2026-07-23', '2026-08-06', '2026-08-20', '2026-09-03', '2026-09-17']);
  assert.ok(r.paydays.every((p, i) => p.sg === 518.53 && p.ahead === Math.round(518.53 * (i + 1) * 100) / 100));
  assert.deepEqual([r.total, r.peak, r.peakFrom, r.peakDays], [3111.18, 3111.18, '2026-09-29', 29]);
  // (each payday's days earlier, weighted by its amount) / the quarter's total, to one decimal place.
  const days = r.paydays.map((p) => p.daysEarlier);
  assert.equal(r.averageDaysEarlier, Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10);
  assert.deepEqual(cashflow({ quarter: '3', cycle: 'monthly', firstPayday: '2027-01-31' }).paydays.map((p) => p.payday),
    ['2027-01-31', '2027-02-28', '2027-03-31']);
  assert.equal(cashflow({ cycle: 'weekly', firstPayday: '2026-07-07' }).paydays.length, 13);
  for (const [more, message] of [[{ quarter: '5' }, 'Choose a quarter of 2026-27.'], [{ cycle: 'daily' }, 'Choose weekly, fortnightly or monthly pay.'],
    [{ firstPayday: '2026-06-30' }, 'Enter the first payday of the quarter: a date in its first 14 days.'],
    [{ firstPayday: '2026-07-15' }, 'Enter the first payday of the quarter: a date in its first 14 days.'],
    [{ cycle: 'monthly', firstPayday: '2026-08-01' }, 'Enter the first payday of the quarter: a date in its first month.'],
    [{ firstPayday: '2026-02-30' }, 'Enter the first payday of the quarter: a date in its first 14 days.']]) {
    assert.throws(() => cashflow(more), { message }, JSON.stringify(more));
  }
  for (const earnings of ['', 'abc', '-1', '1e3', '100.001', '1000000001']) assert.throws(() => cashflow({ earnings }), Error, earnings);
});

// A retried page load can reach payday-cashflow.mjs through sgc-payday.mjs before that module has run.
test('Payday Super cashflow loads when sgc-payday.mjs is the first module imported', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['--input-type=module', '-e',
    "const m = await import('./assets/sgc-payday.mjs'); const c = await import('./assets/payday-cashflow.mjs'); "
    + "process.stdout.write(String(c.paydayCashflow({ quarter: '2', cycle: 'weekly', firstPayday: '2026-10-01', earnings: '1' }).paydays.length))"],
  { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(out, '14');
});

test('the Payday Super cashflow page opens on the result its calculation gives', () => {
  const html = calculatorInclude('payday-cashflow');
  const [inputs, rows, principal] = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" %\}/).slice(1);
  const fields = formDefaults(html);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const r = calculations.paydayCashflowResult((name) => fields[name] ?? '', aud);
  assert.deepEqual([r.inputs, r.rows.map((row) => row.join('|')).join(';'), String(r.principal), r.note], [inputs, rows, principal, undefined]);
  const december = { ...fields, quarter: '2', cycle: 'weekly', 'first-payday': '2026-10-01' };
  assert.equal(calculations.paydayCashflowResult((name) => december[name] ?? '', aud).note,
    'For the 17 December 2026 and 24 December 2026 paydays, the due date depends on whether 24 or 31 December, part-day holidays, '
    + 'are business days; the date shown is the earliest possible');
});

test('the SGC page refuses malformed, nil and out-of-range money instead of reading it as nil', () => {
  const pay = { payday: '2026-07-30', timing: 'standard', nextPayday: '2026-07-30', determination: '2026-07-30', earnings: '1000',
    earlier: '0', onTime: '0', late: '120', received: '2026-08-25', assessment: '2026-12-01', assessed: 'no', disclosure: 'none',
    lodged: '2026-07-30', assumedRate: '11.51' };
  for (const field of ['earnings', 'earlier', 'onTime', 'late']) {
    for (const value of ['', 'abc', '-1', '1e3', '100.001', '1000000001']) {
      assert.throws(() => calculations.paydaySuperCharge({ ...pay, [field]: value }), Error, `${field} ${value}`);
    }
  }
  assert.throws(() => calculations.paydaySuperCharge({ ...pay, earnings: '0' }),
    { message: 'Enter the qualifying earnings paid on the payday, above nil.' });
  for (const rate of ['0', '100.01', '']) assert.throws(() => calculations.paydaySuperCharge({ ...pay, assumedRate: rate }), Error, rate);
  const quarter = { year: '2025-26', quarter: '1', wages: '12000', ote: '10000', contributions: '0', lodged: '2025-11-20' };
  for (const field of ['wages', 'ote', 'contributions']) {
    for (const value of ['', 'abc', '-1', '100.001']) {
      assert.throws(() => calculations.quarterlySgCharge({ ...quarter, [field]: value }), Error, `${field} ${value}`);
    }
  }
  assert.throws(() => calculations.quarterlySgCharge({ ...quarter, year: '2021-22' }), { message: 'Choose the income year of the quarter.' });
  assert.throws(() => calculations.quarterlySgCharge({ ...quarter, quarter: '5' }), { message: 'Choose the quarter.' });
});

test('the SGC page opens on the result its calculation gives for the form’s inputs, and cites each source with its date', () => {
  const example = sgcHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const fields = formDefaults(sgcHtml);
  const result = calculations.sgcPaydayResult((name) => fields[name], aud);
  assert.equal(result.inputs, example[1]);
  assert.equal(result.rows.map((row) => row.join('|')).join(';'), example[2]);
  assert.equal(String(result.principal), example[3]);
  assert.equal(result.note, example[4]);
  for (const cited of ['(Compilation No. 78, 1 July 2026), read 18 November 2026', '(Compilation No. 8, 1 July 2026), read 18 November 2026',
    '(last updated 29 September 2026), read 18 November 2026', '(last updated 17 April 2026), read 18 November 2026',
    '(last updated 4 September 2026), read 18 November 2026', '(Compilation No. 77)', '(Compilation No. 7)']) {
    assert.ok(sgcHtml.includes(cited), cited);
  }
  // The quarterly form opens on one of the Imogen example's 30 employees.
  const quarter = calculations.sgcPaydayResult((name) => ({ ...fields, regime: 'quarter' })[name], aud);
  assert.equal(quarter.rows.at(-1).join('|'), 'SG charge for the quarter|$1,519.18');
});

// The foreign surcharge page's general duty in each jurisdiction, as its radios' scales give it.
const surchargeGenerals = (value) => Object.fromEntries(Object.keys(PLACES).map((place) => [place, transferDuty(value, transferDutyScales[place]).duty]));
Object.assign(INPUTS, {
  firbFee: (kind, consideration) => `${{ none: 'No FIRB application', vacant: 'Residential land without an established dwelling',
    established: 'An established dwelling' }[kind]}, consideration ${dollars(consideration)}`,
});

test('the FIRB fee follows Guidance Note 10’s steps and examples for 2026-27', () => {
  const fee = (kind, consideration) => calculations.firbFee(kind, consideration).fee;
  // Guidance Note 10 (version 12), examples 2 and 3: $2 million of residential land.
  assert.equal(fee('vacant', '2000000'), 31300);
  assert.equal(fee('established', '2000000'), 93900);
  // The schedule of fees (version 8): each step, the $75,000 lower fee and the cap above $40 million.
  for (const [consideration, vacant, established] of [['1', 4600, 13800], ['74999', 4600, 13800], ['75000', 15600, 46800],
    ['1000000', 15600, 46800], ['1000001', 31300, 93900], ['3000000', 62600, 187800], ['3000001', 93900, 281700],
    ['40000000', 1220700, 3662100], ['40000001', 1245500, 3736500], ['1000000000', 1245500, 3736500]]) {
    assert.deepEqual([fee('vacant', consideration), fee('established', consideration)], [vacant, established], consideration);
  }
  assert.equal(fee('none', '2000000'), 0);
  assert.throws(() => fee('commercial', '2000000'), { message: 'Choose whether a FIRB application is made, and for which kind of residential land.' });
  for (const consideration of ['0', '', '1.5', '-1', '1000000001']) assert.throws(() => fee('vacant', consideration), Error, consideration);
});

test('the foreign surcharge page compares every jurisdiction and adds the FIRB fee to the upfront total', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const [buyer, purchase] = FORM_CALLS.foreignSurcharge(formDefaults(calculatorInclude('foreign-surcharge')));
  const result = (kind, change = {}, firb = {}) => calculations.foreignSurchargeResult(
    buyer, { ...purchase, ...change }, surchargeGenerals(change.value ?? purchase.value),
    { kind, consideration: '1000000', ownership: 'sole', ...firb }, aud);
  const vacant = result('vacant');
  assert.deepEqual(vacant.tables.places.map((row) => row[0]), Object.values(PLACES));
  // Each row is that jurisdiction's own general duty and surcharge, with the one FIRB fee.
  for (const [i, place] of Object.keys(PLACES).entries()) {
    const general = transferDuty(purchase.value, transferDutyScales[place]).duty;
    const surcharge = calculations.foreignSurcharge(buyer, { ...purchase, place }).duty;
    assert.deepEqual(vacant.tables.places[i], [PLACES[place], aud(general), aud(surcharge), aud(Math.round((general + surcharge + 15600) * 100) / 100)]);
  }
  assert.deepEqual(vacant.tables.places[0], ['New South Wales', '$39,187.00', '$90,000.00', '$144,787.00']);
  assert.deepEqual(vacant.tables.places[7].slice(2), ['$0.00', aud(transferDuty(purchase.value, transferDutyScales['AU-NT']).duty + 15600)]);
  // Without an application there is no fee row and the total is the duty and surcharge.
  const none = result('none');
  assert.equal(none.rows.some(([label]) => label.startsWith('FIRB')), false);
  assert.deepEqual(none.rows.find(([label]) => label.startsWith('Upfront total')), ['Upfront total: general duty and duty surcharge', '$129,187.00']);
  // An established dwelling's fee is tripled, and the result names the ban.
  const established = result('established');
  assert.deepEqual(established.rows.find(([label]) => label.startsWith('FIRB')), ['FIRB application fee for 2026-27', '$46,800.00']);
  assert.match(established.note, /From 1 April 2025 to 30 June 2029 foreign persons are generally banned from buying established dwellings/);
  // A buyer of a share pays that share of the fee on the whole property (Guidance Note 10, tenants in
  // common rule): half of $125,200 on $5 million, and half of $31,300 on $1.2 million, not the $15,600
  // a $600,000 purchase alone would pay.
  const offeredTo = { share: '600000', value: '1200000' };
  const firbOn = (consideration, interest) => result('vacant', offeredTo,
    { consideration, ownership: 'tenant-in-common', interest }).rows.find(([label]) => label.startsWith('FIRB'))[1];
  assert.equal(firbOn('5000000', '1/2'), '$62,600.00');
  assert.equal(firbOn('1200000', '1/2'), '$15,650.00');
  assert.equal(firbOn('1000000', '1/2'), '$7,800.00');
  assert.equal(firbOn('3', '1/3'), '$1,533.33');
  // ATO's Sara buys one-quarter of a $1.5m new dwelling and pays one-quarter of $31,300.
  assert.equal(firbOn('1500000', '1/4'), '$7,825.00');
  const joint = result('vacant', offeredTo, { ownership: 'joint' });
  assert.deepEqual(joint.rows.find(([label]) => label.startsWith('FIRB')),
    ['FIRB application fee for 2026-27 before payment adjustments', '$15,600.00']);
  assert.match(joint.note, /same interest on the same day under subsection 113\(1\) of the Foreign Acquisitions and Takeovers Act 1975.*same section of the Fees Imposition Regulations.*in full or in part on a later day.*at the end of that day.*paid towards that one fee on that day/);
  const inCommon = result('vacant', offeredTo, { ownership: 'tenant-in-common', interest: '1/2' });
  assert.match(inCommon.note, /ownership under regulation 57\(2\)/);
  assert.doesNotMatch(inCommon.note, /payment adjustments/);
  assert.doesNotMatch(vacant.note, /joint tenants/);
  // Not residential: no general duty, no comparison, and no residential land fee.
  const generals = Object.fromEntries(Object.keys(PLACES).map((place) => [place, null]));
  const other = calculations.foreignSurchargeResult(buyer, { ...purchase, use: 'other' }, generals, { kind: 'none' }, aud);
  assert.equal(other.tables.places, undefined);
  assert.equal(other.rows.some(([label]) => label.startsWith('Upfront total')), false);
  assert.throws(() => calculations.foreignSurchargeResult(buyer, { ...purchase, use: 'other' }, generals, { kind: 'vacant' }, aud),
    { message: 'The FIRB fee here is for residential land; agricultural and commercial land have their own fee steps.' });
});

// The CGT page: how each call and result reads.
const cgtHtml = readFileSync(new URL('../_includes/calculators/cgt.html', import.meta.url), 'utf8');
const cgtPlain = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU',
  { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const CGT_WHO = { individual: 'Individual', trust: 'Trust', super: 'Complying super fund', company: 'Company' };
const CGT_KIND = { investment: 'investment', equity: 'shares or units held at least 10%', home: 'home', personal: 'personal use asset' };
const CGT_METHOD = { discount: 'discount method', indexation: 'indexation method', other: 'other method', loss: 'a capital loss',
  exempt: 'fully exempt', nil: 'no gain or loss' };
Object.assign(INPUTS, {
  capitalGain: (x) => {
    const money = (v) => dollars(Number(v));
    const costs = [`price ${money(x.price)}`, Number(x.buying.amount) && `buying ${money(x.buying.amount)} on ${cgtPlain(x.buying.date)}`,
      ...x.improvements.filter((c) => Number(c.amount)).map((c) => `cost ${money(c.amount)} on ${cgtPlain(c.date)}`),
      Number(x.selling) && `selling ${money(x.selling)}`, Number(x.owning) && `owning ${money(x.owning)}`,
      Number(x.works) && `capital works ${money(x.works)}`].filter(Boolean);
    const parts = [`${CGT_WHO[x.entity]}${x.resident === 'yes' ? '' : ', not resident'}, ${CGT_KIND[x.kind]}`,
      `bought ${cgtPlain(x.acquired)}, sold ${cgtPlain(x.event)} for ${money(x.proceeds)}`, costs.join(', ')];
    if (Number(x.currentLosses) || Number(x.priorLosses)) parts.push(`losses ${money(x.currentLosses)} this year, ${money(x.priorLosses)} earlier`);
    if (x.entity === 'individual') parts.push(`other income ${money(x.income)}`);
    if (x.kind === 'home') {
      const h = x.home;
      parts.push(`settled ${cgtPlain(h.purchased)} and ${cgtPlain(h.sold)}, moved in ${cgtPlain(h.movedIn)}`
        + `${h.practicable === 'yes' ? '' : ', not as soon as practicable'}`, ...h.away.filter((a) => a.from)
        .map((a) => `away ${cgtPlain(a.from)} to ${cgtPlain(a.to)}${a.rented ? ', rented' : ''}${a.choose ? ', chosen' : ''}`));
      if (Number(h.partPercent)) parts.push(`${h.partPercent}% used for income ${cgtPlain(h.partFrom)} to ${cgtPlain(h.partTo)}`);
      if (Number(h.market)) parts.push(`market value ${money(h.market)}`);
      if (h.exclusions !== 'none') parts.push('an excluded case');
    }
    return parts.join('; ');
  },
});
Object.assign(FORM_CALLS, { capitalGain: (f) => [calculations.cgtEventOf((name) => f[name], (name) => f[name])] });
Object.assign(ENGINE_LABELS, {
  capitalGain: { method: (v) => CGT_METHOD[v], costBase: 'cost base', indexedCostBase: 'indexed cost base',
    reducedCostBase: 'reduced cost base', gain: 'capital gain', loss: 'capital loss', discount: 'discount', net: 'net capital gain',
    labelA: (v) => `label A $${v.toLocaleString('en-AU')}`, carried: 'losses carried forward',
    ownershipDays: (v) => `${v.toLocaleString('en-AU')} ownership days`,
    nonMainDays: (v) => `${v.toLocaleString('en-AU')} non-main residence days`, partDays: (v) => `${v.toLocaleString('en-AU')} part-use days`,
    incomeTime: (v) => (v ? `taken to be acquired ${cgtPlain(v)}` : 'section 118-192 does not apply'), tax: 'extra tax' },
});
const cgtBase = () => structuredClone(shownCases.cgt.rows[0].call[0]);
/** A call the CGT page must work, not refuse: a refusal fails an assertion. @param {() => any} call */
const cgtWorks = (call) => {
  try {
    return call();
  } catch (error) {
    return assert.fail(`refused: ${error.message}`);
  }
};

// ATO, Guide to capital gains tax 2026, 'How to work out your capital gain or capital loss' (last
// updated 30 May 2026), read 19 November 2026: example 12, '68.7 ÷ 63.8 = 1.077'; example 13,
// '68.7 ÷ 59.0 = 1.164' and '68.7 ÷ 59.3 = 1.159'. Appendix 2 (published 30 May 2026): the
// September 1985 quarter is the first, 39.7, and the September 1999 quarter the last, 68.7.
test('indexation factors are the ATO’s, from the September 1985 quarter to September 1999', () => {
  assert.equal(calculations.indexationFactor('1995-03-15'), 1077n);
  assert.equal(calculations.indexationFactor('1991-06-24'), 1164n);
  assert.equal(calculations.indexationFactor('1991-09-30'), 1159n);
  assert.equal(calculations.indexationFactor('1985-07-01'), 1730n);
  assert.equal(calculations.indexationFactor('1999-06-30'), 1009n);
  assert.equal(calculations.indexationFactor('1999-07-01'), 1000n);
  assert.equal(calculations.indexationFactor('2025-10-01'), 1000n);
  assert.deepEqual([calculations.CPI[1985], calculations.CPI[1990][3], calculations.CPI[1991][0], calculations.CPI[1999]],
    [[0, 0, 397, 405], 590, 589, [678, 681, 687, 0]]);
  assert.throws(() => calculations.indexationFactor('1985-06-30'),
    { message: 'The CPI index numbers start at the September 1985 quarter: enter a later date of expenditure.' });
});

test('the 12 months for the discount leave out the day bought and the day sold, and 29 February moves to 1 March', () => {
  const held = (acquired, event) => calculations.capitalGain({ ...cgtBase(), acquired, event, buying: { amount: '0', date: '' },
    improvements: [{ amount: '0', date: '' }, { amount: '0', date: '' }], works: '0' }).method;
  assert.equal(held('2025-02-02', '2026-02-03'), 'discount');
  assert.equal(held('2025-02-02', '2026-02-02'), 'other');
  // Acquired 28 February 2023: the 12 months run from 1 March 2023 to 29 February 2024.
  assert.equal(held('2023-02-28', '2024-02-29'), 'other');
  assert.equal(held('2023-02-28', '2024-03-01'), 'discount');
  // Acquired 29 February 2024: from 1 March 2024 to 28 February 2025.
  assert.equal(held('2024-02-29', '2025-02-28'), 'other');
  assert.equal(held('2024-02-29', '2025-03-01'), 'discount');
});

// Section 118-145(2) and the ATO's examples 77 and 79: 6 years for each absence while the home is
// rented, unlimited while it is not, and a new 6 years after moving back in.
test('the 6 years a rented home can stay the main residence run per absence, across its rows', () => {
  const sale = (away, market = '0') => calculations.capitalGain({ ...cgtBase(), kind: 'home', acquired: '2000-01-10', event: '2026-05-01',
    proceeds: '900000', price: '400000', buying: { amount: '0', date: '' }, improvements: [{ amount: '0', date: '' }, { amount: '0', date: '' }],
    selling: '0', works: '0', home: { ...cgtBase().home, purchased: '2000-02-10', sold: '2026-05-29', movedIn: '2000-02-10', market,
      away: [...away, ...Array.from({ length: 4 - away.length }, () => ({ from: '', to: '', rented: false, choose: false }))] } });
  const rented = (from, to, choose = true) => ({ from, to, rented: true, choose });
  // Example 79: 2 absences, each with 6 years rented and 2 vacant, 2 years home between them.
  const lana = sale([rented('2002-05-29', '2008-05-28'), { from: '2008-05-29', to: '2010-05-28', rented: false, choose: true },
    rented('2012-05-29', '2018-05-28'), { from: '2018-05-29', to: '2020-05-28', rented: false, choose: true }], '500000');
  assert.deepEqual([lana.method, lana.nonMainDays], ['exempt', 0]);
  // The 6 years run to the sixth anniversary inclusive, as the ATO's example 72 counts them, and its
  // example 80 counts a day fewer, so rent ending on the anniversary is refused, in one row or across
  // an absence's rows. The day before is within both counts; a day after is over under both, section
  // 118-192 then starts the ownership period at the first rent, and the result notes the count.
  const boundary = /examples 72 and 80 count the 6 years a rented home can stay the main residence a day apart/;
  const vacant = (from, to) => ({ from, to, rented: false, choose: true });
  assert.throws(() => sale([rented('2002-05-29', '2008-05-29'), vacant('2008-05-30', '2010-05-28'), vacant('2011-01-01', '2011-06-30')],
    '500000'), boundary);
  assert.throws(() => sale([rented('2002-05-29', '2005-05-28'), vacant('2005-05-29', '2006-05-28'), rented('2006-05-29', '2009-05-29')],
    '500000'), boundary);
  const within = cgtWorks(() => sale([rented('2002-05-29', '2008-05-28'), vacant('2008-05-29', '2010-05-28')], '500000'));
  assert.deepEqual([within.method, within.nonMainDays, within.sixYears], ['exempt', 0, false]);
  const over = cgtWorks(() => sale([rented('2002-05-29', '2008-05-30'), vacant('2008-05-31', '2010-05-28')], '500000'));
  assert.deepEqual([over.nonMainDays, over.incomeTime, over.ownershipDays, over.sixYears], [1, '2002-05-29', 8767, true]);
  // From 29 February the anniversary is 28 February or 1 March, so rent ending on either is refused.
  const leap = (to, back) => sale([rented('2004-02-29', to), vacant(back, '2012-05-28')], '500000');
  for (const [to, back] of [['2010-02-28', '2010-03-01'], ['2010-03-01', '2010-03-02']]) assert.throws(() => leap(to, back), boundary, to);
  assert.deepEqual([cgtWorks(() => leap('2010-02-27', '2010-02-28')).nonMainDays, cgtWorks(() => leap('2010-03-02', '2010-03-03')).nonMainDays],
    [0, 2]);
  // Rows that do not follow on are separate absences, each with its own 6 years.
  const apart = sale([rented('2002-05-29', '2008-05-28'), rented('2008-05-30', '2014-05-28')], '500000');
  assert.equal(apart.nonMainDays, 0);
  // Not choosing makes every day away a non-main residence day.
  const unchosen = sale([rented('2002-05-29', '2004-05-28', false)], '500000');
  assert.deepEqual([unchosen.nonMainDays, unchosen.incomeTime], [731, '2002-05-29']);
  assert.throws(() => sale([rented('2000-02-10', '2001-02-09')]),
    { message: 'Absence 1 must start after the home became the main residence and end by settlement of the sale.' });
  assert.throws(() => sale([rented('2002-05-29', '2004-05-28'), rented('2004-05-28', '2005-05-28')]),
    { message: 'Enter the absences in date order, without overlaps.' });
  assert.throws(() => sale([rented('2002-05-29', '2002-05-28')]), { message: 'Absence 1 must end on or after the day it starts.' });
  assert.throws(() => sale([rented('2002-05-29', '2026-05-29'), rented('2010-01-01', '2011-01-01')]),
    { message: 'Enter the absences in date order, without overlaps.' });
  assert.throws(() => sale([rented('2002-05-29', '2026-05-29')]),
    { message: 'Enter the market value when the home was first used to produce income (section 118-192).' });
});

// Section 118-190(3): use to produce income during a chosen absence is ignored only for a part not
// so used just before the move; ATO example 81's surgery stays taxable. Section 118-192 needs the
// home fully exempt until first used to produce income (ATO examples 68 and 69: not when used so
// from purchase), and a first use on 20 August 1996 turns on the time.
test('part use, and when section 118-192 applies to the home', () => {
  const sale = (home) => calculations.capitalGain({ ...cgtBase(), kind: 'home', acquired: '1994-01-10', event: '2025-05-01', proceeds: '600000',
    price: '200000', buying: { amount: '0', date: '' }, improvements: [{ amount: '0', date: '' }, { amount: '0', date: '' }], selling: '0',
    works: '0', home: { ...cgtBase().home, purchased: '1994-02-10', sold: '2025-05-29', movedIn: '1994-02-10', ...home } });
  const surgery = cgtWorks(() => sale({ partPercent: '25', partFrom: '1994-02-10', partTo: '2025-05-29',
    away: [{ from: '2019-07-01', to: '2025-05-29', rented: true, choose: true }, ...cgtBase().home.away.slice(1)] }));
  assert.deepEqual([surgery.incomeTime, surgery.partDays, surgery.gain], [null, 11432, 100000]);
  // Part use that began during a chosen absence is ignored for it (subsection 118-190(3)): refused.
  const away = [{ from: '2019-07-01', to: '2022-06-30', rented: false, choose: true }, ...cgtBase().home.away.slice(1)];
  for (const partFrom of ['2019-07-01', '2022-06-30']) {
    assert.throws(() => sale({ partPercent: '25', partFrom, partTo: '2025-05-29', market: '450000', away }), /subsection 118-190\(3\)/, partFrom);
  }
  assert.equal(sale({ partPercent: '25', partFrom: '2022-07-01', partTo: '2025-05-29', market: '450000', away }).incomeTime, '2022-07-01');
  // Part use that began past the 6 years of a rented absence is not under the choice, so it is worked.
  const pastSix = [{ from: '2010-01-01', to: '2025-05-29', rented: true, choose: true }, ...cgtBase().home.away.slice(1)];
  assert.equal(cgtWorks(() => sale({ partPercent: '25', partFrom: '2018-01-01', partTo: '2025-05-29', market: '450000', away: pastSix })).incomeTime,
    '2010-01-01');
  assert.equal(sale({ partPercent: '25', partFrom: '2019-07-01', partTo: '2025-05-29', market: '450000',
    away: [{ ...away[0], choose: false }, ...away.slice(1)] }).incomeTime, '2019-07-01');
  const later = sale({ partPercent: '25', partFrom: '2010-01-01', partTo: '2025-05-29', market: '450000' });
  assert.deepEqual([later.incomeTime, later.ownershipDays, later.partDays, later.gain], ['2010-01-01', 5628, 5628, 37500]);
  assert.throws(() => sale({ partPercent: '25', partFrom: '1996-08-20', partTo: '2025-05-29', market: '300000' }),
    { message: 'Whether section 118-192 applies to first use to produce income on 20 August 1996 turns on whether it began after '
      + '7.30 pm: this page cannot tell.' });
  const early = sale({ partPercent: '25', partFrom: '1996-08-19', partTo: '2025-05-29', market: '300000' });
  // $400,000 × 25% × 10,511 ÷ 11,432 days.
  assert.deepEqual([early.incomeTime, early.partDays, early.gain], [null, 10511, 91943.67]);
  // Moving in late, not as soon as practicable, means it was not fully exempt before the first use.
  const late = sale({ movedIn: '1995-02-10', practicable: 'no', partPercent: '25', partFrom: '2010-01-01', partTo: '2025-05-29', market: '450000' });
  assert.deepEqual([late.incomeTime, late.nonMainDays], [null, 365]);
  // A cost spent before the first use is in the market value that replaces the cost base.
  const improved = sale({ partPercent: '25', partFrom: '2010-01-01', partTo: '2025-05-29', market: '450000' });
  const withCost = calculations.capitalGain({ ...cgtBase(), kind: 'home', acquired: '1994-01-10', event: '2025-05-01', proceeds: '600000',
    price: '200000', buying: { amount: '0', date: '' }, improvements: [{ amount: '50000', date: '2005-03-01' }, { amount: '0', date: '' }],
    selling: '0', works: '0', home: { ...cgtBase().home, purchased: '1994-02-10', sold: '2025-05-29', movedIn: '1994-02-10', partPercent: '25',
      partFrom: '2010-01-01', partTo: '2025-05-29', market: '450000' } });
  assert.deepEqual([withCost.costBase, withCost.gain], [improved.costBase, improved.gain]);
  assert.throws(() => sale({ partPercent: '25', partFrom: '1994-02-09', partTo: '2025-05-29' }),
    { message: 'Enter the part used to produce income within the ownership period, from settlement to settlement.' });
  assert.throws(() => sale({ movedIn: '1994-02-09' }),
    { message: 'Enter the day you moved in from settlement of the purchase to settlement of the sale.' });
  assert.throws(() => sale({ exclusions: 'some' }), /does not work out a home on more than 2 hectares/);
  assert.throws(() => sale({ purchased: '1994-01-09' }), { message: 'Each settlement must be on or after its contract.' });
});

test('the CGT page refuses malformed, out-of-range and missing figures instead of reading them as nil', () => {
  for (const field of ['proceeds', 'price', 'selling', 'owning', 'works', 'currentLosses', 'priorLosses']) {
    for (const value of ['', 'abc', '-1', '1e3', '100.001', '1000000001']) {
      assert.throws(() => calculations.capitalGain({ ...cgtBase(), [field]: value }), Error, `${field} ${value}`);
    }
  }
  for (const value of ['', '90000.5', '-1']) assert.throws(() => calculations.capitalGain({ ...cgtBase(), income: value }), Error, value);
  assert.throws(() => calculations.capitalGain({ ...cgtBase(), acquired: '2026-02-30' }), { message: 'Enter the date of the purchase contract as a date.' });
  assert.throws(() => calculations.capitalGain({ ...cgtBase(), event: '2020-06-30' }), { message: 'Enter a sale contract from 1 July 2020 to 30 June 2027.' });
  assert.throws(() => calculations.capitalGain({ ...cgtBase(), acquired: '2026-02-01' }), { message: 'The sale contract must come after the purchase contract.' });
  assert.throws(() => calculations.capitalGain({ ...cgtBase(), entity: 'partnership' }), { message: 'Choose who made the capital gain or loss.' });
  assert.throws(() => calculations.capitalGain({ ...cgtBase(), improvements: [{ amount: '100', date: '' }, { amount: '0', date: '' }] }),
    { message: 'Enter the date of the improvement or title cost 1 as a date.' });
  assert.throws(() => calculations.capitalGain({ ...cgtBase(), improvements: [{ amount: '100', date: '1997-06-30' }, { amount: '0', date: '' }] }),
    { message: 'Enter the date of the improvement or title cost 1 from 1 July 1997 to 1 February 2026.' });
  assert.throws(() => calculations.capitalGain({ ...cgtBase(), works: '300000' }),
    { message: 'Capital works deductions cannot exceed the amounts spent on the asset.' });
  // Costs of owning are in the cost base unindexed and not in the reduced cost base (subsection 110-55(2)).
  const owned = calculations.capitalGain({ ...cgtBase(), owning: '1000' });
  assert.deepEqual([owned.costBase, owned.indexedCostBase, owned.reducedCostBase], [207245, 212493, 206245]);
  // A company gets no discount, so section 115-45 does not matter to its shares.
  const company = { ...cgtBase(), entity: 'company' };
  assert.deepEqual(cgtWorks(() => calculations.capitalGain({ ...company, kind: 'equity' })), calculations.capitalGain(company));
  for (const entity of ['individual', 'trust', 'super']) {
    assert.throws(() => calculations.capitalGain({ ...cgtBase(), entity, kind: 'equity' }), /section 115-45/, entity);
  }
  // Unused losses of this year and earlier years are both carried forward, with a capital loss.
  const antonio = shownCases.cgt.rows.find((row) => row.case.startsWith('ATO example 14')).call[0];
  assert.equal(calculations.capitalGain({ ...antonio, currentLosses: '1000', priorLosses: '400' }).carried, 3900);
  // When both methods leave nil, the one carrying more losses forward wins.
  const val = shownCases.cgt.rows.find((row) => row.case.startsWith('ATO example 13')).call[0];
  const both = calculations.capitalGain({ ...val, currentLosses: '200000' });
  assert.deepEqual([both.method, both.net, both.carried], ['indexation', 0, 38213]);
  // Capital works deductions on an asset acquired before 13 May 1997 come out of the reduced cost base
  // only, unless they can be on an improvement after 30 June 1999 (subsection 110-45(1A)).
  const before = calculations.capitalGain({ ...cgtBase(), acquired: '1997-05-12', buying: { amount: '20000', date: '1997-05-12' },
    improvements: [{ amount: '30000', date: '1999-06-30' }, { amount: '0', date: '' }] });
  assert.deepEqual([before.costBase, before.reducedCostBase], [206500, 206245]);
  assert.throws(() => calculations.capitalGain({ ...cgtBase(), acquired: '1997-05-12', buying: { amount: '20000', date: '1997-05-12' } }),
    /subsection 110-45\(1A\)/);
});

test('the CGT page opens on the result its calculation gives for the form’s inputs, and cites each source with its date', () => {
  const example = cgtHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const fields = formDefaults(cgtHtml);
  const result = calculations.cgtResult((name) => fields[name], (name) => fields[name], aud);
  assert.equal(result.inputs, example[1]);
  assert.equal(result.rows.map((row) => row.join('|')).join(';'), example[2]);
  assert.equal(String(result.principal), example[3]);
  assert.equal(result.note, example[4]);
  for (const cited of ['as at 21 May 2026 (Compilation No. 264), read 19 November 2026', '(Act No. 49 of 2026, read 19 November 2026)',
    '(Guide to capital gains tax 2026, last updated 30 May 2026), read 19 November 2026', '(published 30 May 2026), read 19 November 2026',
    '(last updated 30 May 2026), read 19 November 2026', 'label H of $289,755 and label A of $144,877',
    'A company, not a life insurance company or listed investment company']) {
    assert.ok(cgtHtml.includes(cited), cited);
  }
  // A home: example 72's figures as the page shows them.
  const roya = shownCases.cgt.rows.find((row) => row.case.startsWith('ATO example 72')).call[0];
  const flat = { entity: 'individual', resident: 'yes', kind: 'home', acquired: roya.acquired, event: roya.event, proceeds: roya.proceeds,
    price: roya.price, buying: '0', 'buying-date': '', 'improvement-1': '0', 'improvement-1-date': '', 'improvement-2': '0',
    'improvement-2-date': '', selling: roya.selling, owning: '0', works: '0', 'current-losses': '0', 'prior-losses': '0', income: '90000',
    purchased: roya.home.purchased, sold: roya.home.sold, 'moved-in': roya.home.movedIn, practicable: 'yes', exclusions: 'none',
    'away-1-from': '1997-09-29', 'away-1-to': '2024-09-29', 'away-1-rented': true, 'away-1-choose': true, 'part-percent': '0',
    'part-from': '', 'part-to': '', market: '340000' };
  const home = calculations.cgtResult((name) => flat[name] ?? '', (name) => flat[name] === true, aud);
  assert.deepEqual(home.rows.slice(4, 7), [['Ownership period, settlement to settlement', '9,863 days, 7,671 not the main residence'],
    ['Home first used to produce income (section 118-192)', 'Applies: taken to be acquired on 29 September 1997 for $340,000.00'],
    ['Capital gain before the main residence exemption', '$200,000.00']]);
});

// The small business CGT concessions checker: how each call and result reads.
const concessionsHtml = readFileSync(new URL('../_includes/calculators/cgt-concessions.html', import.meta.url), 'utf8');
const concessionDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU',
  { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const CONCESSION_WHO = { individual: 'Individual', company: 'Company', trust: 'Trust' };
const CONCESSION_BUSINESS = { yes: 'business', 'winding-up': 'winding up', no: 'no business' };
Object.assign(INPUTS, {
  cgtConcessions: (x) => {
    const money = (v) => dollars(Number(v));
    const turnover = (business, amount) => (business === 'yes' ? money(amount) : 'none');
    const parts = [`${CONCESSION_WHO[x.entity]}${x.asset === 'share' ? ', a share or trust interest' : ''}`
      + `${x.partnership === 'yes' ? ', a partnership asset' : ''}`, `bought ${concessionDate(x.acquired)}, sold ${concessionDate(x.event)}`,
    `${CONCESSION_BUSINESS[x.business]}, turnover ${turnover(x.previousBusiness, x.previous)} previous, `
      + `${turnover(x.earlierBusiness, x.earlier)} before, ${money(x.likely)} likely, ${money(x.actual)} actual`,
    `net assets ${money(x.netAssets)}${x.passive === 'none' ? '' : `, passively held (${x.passive})`}`,
    `active ${x.active} days${x.ceased ? `, ceased ${concessionDate(x.ceased)}${x.extension === 'yes' ? ' with a longer period allowed' : ''}` : ''}`,
    `born ${concessionDate(x.born)}${x.retiring === 'yes' ? ', retiring' : ''}${x.incapacitated === 'yes' ? ', incapacitated' : ''}`];
    if (x.entity !== 'individual') parts.push(`significant individual ${x.significant}, for 15 years ${x.fifteen}`);
    parts.push(`choice ${concessionDate(x.choice)}${Number(x.used) ? `, ${money(x.used)} already chosen` : ''}`);
    return parts.join('; ');
  },
});
Object.assign(FORM_CALLS, { cgtConcessions: (f) => [calculations.cgtConcessionsAnswersOf((name) => f[name])] });
Object.assign(ENGINE_LABELS, {
  cgtConcessions: { basic: (v) => `basic conditions ${v ? 'met' : 'not met'}`,
    turnoverRule: (v) => (v ? `a CGT small business entity by ${v}` : 'not a CGT small business entity'),
    netAssets: (v) => `net asset value test ${v ? 'met' : 'not met'}`, testDays: (v) => `${v.toLocaleString('en-AU')}-day test period`,
    activeAsset: (v) => `active asset test ${v ? 'met' : 'not met'}`,
    fifteenYear: (v) => `15-year exemption ${v ? 'available' : 'not available'}`,
    reduction: (v) => `50% reduction ${v ? 'applies' : 'does not apply'}`,
    retirement: (v) => `retirement exemption ${v ? 'available' : 'not available'}`,
    superContribution: (v) => (v ? 'contributed to super' : 'no super contribution'), retirementLimit: 'limit left',
    rollover: (v) => `roll-over ${v ? 'available' : 'not available'}`, replacementTo: 'replacement asset period to' },
});
const concessionAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
const concessionsBase = () => structuredClone(shownCases['cgt-concessions'].rows[0].call[0]);
const concessionRow = (x, label) => calculations.cgtConcessionsResult((name) => ({ ...concessionsFields(), ...x })[name], concessionAud)
  .rows.find(([start]) => start.startsWith(label))?.[1];
const concessionsFields = () => formDefaults(concessionsHtml);

test('the concessions page opens on a cited example whose rows the example tag can split', () => {
  const view = calculations.cgtConcessionsResult((name) => concessionsFields()[name], concessionAud);
  const tag = concessionsHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="0"/);
  assert.equal(tag[2], view.rows.map((row) => row.join('|')).join(';'));
  for (const [label, finding] of view.rows) assert.doesNotMatch(`${label}${finding}`, /[;|]/, label);
  assert.equal(view.rows[0].join('|'), 'Concessions open|50% active asset reduction, retirement exemption and roll-over (Division 152)');
  assert.match(concessionsHtml, /Compilation No\. 264\), read 19 November 2026/);
  assert.match(concessionsHtml, /Schedule 1 item 82/);
  // The explanation gives the band the engine refuses, as the 2,735 and 2,746 day cases bound it.
  assert.match(concessionsHtml, /7\.5 years is 2,736 to 2,746 days, [^<]*a total from 2,736 to 2,745 is refused/);
});

// Subsection 152-10(1AA) and section 328-110 (Compilation No. 264, read 19 November 2026): each
// route to a CGT small business entity, the subsection (3) bar and the partnership's own test.
test('the concessions rows name the turnover rule, the 2-year bar and a failed basic condition', () => {
  assert.equal(concessionRow({}, 'CGT small business entity'),
    'Aggregated turnover for the year, at its end, $1,950,000.00, under $2,000,000 (subsection 328-110(4)): met');
  assert.equal(concessionRow({ previous: '2200000', earlier: '2300000', likely: '1800000', actual: '2100000' }, 'CGT small business entity'),
    'No aggregated turnover under $2,000,000 that counts: the likely turnover does not after 2 years at $2,000,000 or more '
    + '(subsection 328-110(3)): not met');
  assert.equal(concessionRow({ business: 'no' }, 'CGT small business entity'),
    'No business carried on in the income year (paragraph 328-110(1)(a)): not met');
  assert.equal(concessionRow({ partnership: 'yes', 'previous-business': 'no' }, 'Partnership a CGT small business entity'),
    'Aggregated turnover for the year, at its end, $1,950,000.00, under $2,000,000 (subsection 328-110(4)): met');
  assert.equal(concessionRow({ 'previous-business': 'no', likely: '1999999.99' }, 'CGT small business entity'),
    'Likely aggregated turnover for the year $1,999,999.99, under $2,000,000 (subparagraph 328-110(1)(b)(ii)): met');
  assert.equal(concessionRow({ actual: '2000000', active: '2000' }, 'Basic conditions'),
    'Not met: none of the 4 tests in paragraph 152-10(1)(c) and the active asset test (paragraph 152-10(1)(d))');
  assert.equal(concessionRow({ active: '2000' }, 'Basic conditions'), 'Not met: the active asset test (paragraph 152-10(1)(d))');
});

// Sections 152-305 and 152-325: an individual under 55 contributes to super; a company or trust
// pays its stakeholders within 7 days, into super for one under 55.
// Subparagraph 152-35(2)(b)(ii): the 12 months run back from the CGT event, so a business that
// ceased on 29 February 2024 did not cease in the 12 months before 1 March 2025.
test('the active asset test period ends at a cessation in the 12 months before the CGT event', () => {
  const ended = (ceased) => calculations.cgtConcessions({ ...concessionsBase(), acquired: '2014-03-03', event: '2025-03-01',
    ceased, extension: 'no', active: '2000' });
  const leap = ended('2024-02-29');
  assert.deepEqual([leap.testTo, leap.testDays, leap.activeAsset], ['2025-03-01', 4017, false]);
  const within = ended('2024-03-01');
  assert.deepEqual([within.testTo, within.testDays, within.activeAsset], ['2024-03-01', 3652, true]);
  // From 29 February the replacement asset period takes the narrower reading of each end (subsection 104-190(1A)).
  const leapSale = calculations.cgtConcessions({ ...concessionsBase(), acquired: '2014-03-03', event: '2024-02-29' });
  assert.deepEqual([leapSale.replacementFrom, leapSale.replacementTo], ['2023-03-01', '2026-02-28']);
  // Winding up a business carries it on for the CGT small business entity test (subsection 328-110(5)).
  assert.equal(calculations.cgtConcessions({ ...concessionsBase(), business: 'winding-up' }).smallBusiness, true);
});

test('the retirement exemption row gives each entity its conditions and the limit left', () => {
  assert.equal(concessionRow({}, 'Retirement exemption'), 'Available: up to $500,000.00 of the gain left after the 50% reduction '
    + '(section 152-320), with the exempt amount contributed to a complying super fund or RSA at the later of the choice and '
    + 'receiving the proceeds, each instalment in turn, as the individual is under 55 just before the choice (subsections '
    + '152-305(1) and (1A))');
  assert.equal(concessionRow({ entity: 'company', significant: 'yes', used: '125000.50' }, 'Retirement exemption'),
    'Available: up to $374,999.50 for this stakeholder, counted as their percentage of what the company or trust disregards '
    + '(subsections 152-320(1) and (2)), with the lesser of the proceeds received and the exempt amount paid to its CGT '
    + 'concession stakeholders within 7 days of the later of the choice and receiving the proceeds, each instalment in turn '
    + '(subsections 152-325(2), (4) and (5)), with the payment contributed to a complying super fund or RSA, telling its '
    + 'trustee or provider, as the individual is under 55 just before the payment (subsection 152-325(7))');
  // A company or trust can give its exempt amount to another stakeholder, even a nil percentage to this one.
  assert.equal(concessionRow({ entity: 'company', significant: 'yes', used: '500000' }, 'Retirement exemption'),
    'Not available for this stakeholder, whose $500,000 limit is used up; another CGT concession stakeholder with limit '
    + 'left can take a percentage of the exempt amount (subsections 152-315(2) and (5))');
  assert.equal(concessionRow({ entity: 'trust' }, 'Retirement exemption'),
    'Not available: no significant individual just before the CGT event (paragraph 152-305(2)(b))');
  assert.equal(concessionRow({ used: '500000' }, 'Retirement exemption'), 'Not available: the $500,000 limit is used up (section 152-320)');
  const fifteen = { acquired: '2005-06-30', active: '7523', born: '1962-05-20', retiring: 'yes' };
  assert.equal(concessionRow(fifteen, 'Retirement exemption'), 'Not needed: the 15-year exemption disregards the whole gain (section 152-330)');
  assert.equal(concessionRow(fifteen, '50% active asset reduction'), 'Not needed: the 15-year exemption disregards the whole gain (section 152-215)');
  assert.equal(concessionRow({ entity: 'company', ...fifteen }, '15-year exemption'), 'Not available, as these are not met: a significant '
    + 'individual for a total of 15 years of ownership (paragraph 152-110(1)(c)) and a significant individual just before the CGT '
    + 'event (paragraph 152-110(1)(d))');
});

test('the retirement exemption uses the age at choice or stakeholder payment', () => {
  for (const entity of ['individual', 'company', 'trust']) {
    for (const [choice, contributionRequired] of [['2026-01-14', true], ['2026-01-15', false], ['2026-01-16', false]]) {
      // Subsection 152-305(1) uses the individual’s choice. Subsection 152-325(7) uses the stakeholder payment.
      const result = calculations.cgtConcessions({
        ...concessionsBase(), entity, event: '2026-01-13', born: '1971-01-15', significant: 'yes', choice,
      });
      assert.deepEqual([result.retirement, result.superContribution], [true, contributionRequired], entity + ' ' + choice);
    }
  }
});

test('the 15-year exemption uses the age at the CGT event', () => {
  for (const entity of ['individual', 'company', 'trust']) {
    for (const [event, exempt] of [['2026-01-14', false], ['2026-01-15', true], ['2026-01-16', true]]) {
      // Paragraphs 152-105(d) and 152-110(1)(d) apply to an otherwise eligible retiring individual.
      const result = calculations.cgtConcessions({
        ...concessionsBase(), entity, acquired: '2008-01-01', event, active: '6000', born: '1971-01-15',
        retiring: 'yes', significant: 'yes', fifteen: 'yes', choice: '2026-01-18',
      });
      assert.equal(result.fifteenYear, exempt, entity + ' ' + event);
    }
  }
});

test('the concessions engine refuses malformed answers with a reason', () => {
  const refuses = (fields, message) => assert.throws(() => calculations.cgtConcessions({ ...concessionsBase(), ...fields }), { message });
  refuses({ entity: 'partnership' }, 'Choose who made the capital gain.');
  refuses({ partnership: 'yes', passive: 'affiliate' }, 'Subsections 152-10(1A) and (1B) are for an asset that is not your interest in '
    + 'an asset of a partnership you are a partner in: choose one or the other.');
  refuses({ passive: 'affiliate' }, /paragraphs 152-10\(1A\)\(b\) and \(1B\)\(c\)/);
  refuses({ passive: 'partnership', business: 'winding-up' }, /answer No to a business carried on/);
  refuses({ event: '2020-06-30' }, 'Enter a sale contract from 1 July 2020 to 30 June 2027.');
  refuses({ acquired: '2026-02-02' }, 'The sale contract must come after the purchase contract.');
  refuses({ acquired: '2026-02-30' }, 'Enter the date of the purchase contract as a date.');
  refuses({ business: 'maybe' }, 'Choose whether a business was carried on in the income year.');
  refuses({ previous: '-1' }, 'Enter an amount between 0 and 1000000000.');
  refuses({ ceased: '2013-01-01' }, 'Enter the day the business ceased from the purchase to the sale contract.');
  refuses({ active: '4356' }, 'The days active cannot exceed the 4,355 days of the test period.');
  refuses({ active: '3000.5' }, 'Enter a whole number between 0 and 100000.');
  refuses({ born: '2026-02-02' }, 'The date of birth must come before the sale contract.');
  refuses({ choice: '2026-02-01' }, 'The choice is made on or after the sale contract.');
  refuses({ used: '500000.01' }, 'The CGT exempt amounts already chosen cannot exceed the $500,000 limit (section 152-320).');
  refuses({ entity: 'company', significant: '' }, 'Choose whether there was a significant individual just before the CGT event.');
});

// The unused leave page: how each call and result reads. Its figures come from Schedule 7 for payments
// from 1 July 2026 and the ATO's examples, read 19 November 2026.
const leaveHtml = readFileSync(new URL('../_includes/calculators/unused-leave.html', import.meta.url), 'utf8');
const LEAVE_REASONS = { normal: 'normal termination', 'genuine-redundancy': 'genuine redundancy',
  'early-retirement': 'early retirement scheme', invalidity: 'invalidity' };
const LEAVE_PAYEES = { tfn: 'TFN, scale 2', 'tfn-foreign': 'foreign resident with a TFN, scale 3', 'no-tfn': 'no TFN',
  'no-tfn-foreign': 'foreign resident with no TFN' };
const LEAVE_PERIODS = { week: 'a week', fortnight: 'a fortnight', month: 'a month' };
const leavePart = (text, words) => (text === '' ? '' : ` (${dollars(Number(text))} ${words})`);
Object.assign(INPUTS, {
  unusedLeave: (x) => [`Annual leave ${dollars(Number(x.annual))}${leavePart(x.annualBefore1993, 'before 18 August 1993')}`,
    `loading ${dollars(Number(x.loading))}${leavePart(x.loadingBefore1993, 'before 18 August 1993')}`,
    `long service leave ${dollars(Number(x.longService))}${leavePart(x.lslBefore1978, 'before 16 August 1978')}`
      + `${leavePart(x.lsl1978To1993, '16 August 1978 to 17 August 1993')}`,
    `accrued from ${plainDate(x.accrualStart)}`, LEAVE_REASONS[x.reason], LEAVE_PAYEES[x.payee],
    ...(x.payee.startsWith('tfn') ? [`${dollars(Number(x.earnings))} ${LEAVE_PERIODS[x.period]}`] : [])].join(', '),
});
Object.assign(FORM_CALLS, { unusedLeave: (f) => [{ annual: f.annual, loading: f.loading, longService: f['long-service'],
  accrualStart: f['accrual-start'], reason: f.reason, annualBefore1993: f['annual-1993'], loadingBefore1993: f['loading-1993'],
  lslBefore1978: f['lsl-1978'], lsl1978To1993: f['lsl-1993'], payee: f.payee, earnings: f.earnings, period: f.period }] });
Object.assign(ENGINE_LABELS, {
  unusedLeave: { capped: (v) => `lump sum A ${dollars(v)}`, lumpSumAType: (v) => `type ${v}`, lumpSumB: (v) => `lump sum B ${dollars(v)}`,
    unusedLeave: (v) => `paid leave type U ${dollars(v)}`, assessable: (v) => `assessable ${dollars(v)}`,
    flat: (v) => `32% part ${dollars(v)}`, marginalWithheld: (v) => `marginal rate part ${dollars(v)}`,
    withholding: (v) => `withhold ${dollars(v)}` },
});
const leave = { annual: '0', loading: '0', longService: '0', accrualStart: '2000-01-01', reason: 'normal', annualBefore1993: '',
  loadingBefore1993: '', lslBefore1978: '', lsl1978To1993: '', payee: 'tfn', earnings: '1155', period: 'week' };
const norman = { ...leave, longService: '22020', lslBefore1978: '780', lsl1978To1993: '6420', accrualStart: '1977-01-01' };

test('unused leave reproduces Schedule 7’s example for Norman step by step', () => {
  const r = calculations.unusedLeave(norman);
  // 5% of $780 is $39; $6,420 × 32% is $2,054.40; ($39 + $14,820) ÷ 52 is $285.75, so $285; $1,155 withholds
  // $188 and $1,440 $279, so ($279 − $188) × 52 is $4,732; $2,054 + $4,732 is $6,786.
  assert.deepEqual([r.lslPre1978Assessable, r.flat, r.marginalAmount, r.marginal?.onEarnings, r.marginal?.share,
    r.marginal?.withShare, r.marginalWithheld, r.withholding], [39, 2054, 14859, 188, 285, 279, 4732, 6786]);
  assert.deepEqual([r.lslPre1978NotAssessable, r.assessable, r.capped, r.lumpSumA, r.lumpSumB, r.unusedLeave, r.lumpSumAType],
    [741, 21279, 6420, 6420, 780, 14820, 'T']);
});

test('unused leave keeps the parts of the ATO’s examples that do not depend on their 2014-15 tax tables', () => {
  // Matt (example 8): $80,000 with $3,852 before 16 August 1978, $31,407 to 17 August 1993 and $44,741 after.
  const matt = calculations.unusedLeave({ ...leave, longService: '80000', lslBefore1978: '3852', lsl1978To1993: '31407',
    accrualStart: '1977-01-01', earnings: '1200' });
  assert.deepEqual([matt.lslPre1978Assessable, matt.flat, matt.marginalAmount, matt.marginal?.share], [192.6, 10050, 44933.6, 864]);
  // Mark (example 4): $4,000 after 17 August 1993 over 52 weeks is $76.
  assert.equal(calculations.unusedLeave({ ...leave, annual: '4000', earnings: '1000' }).marginal?.share, 76);
  // Sali (example 9): all $16,000 before 16 August 1978; 5% is $800, $15 a week.
  const sali = calculations.unusedLeave({ ...leave, longService: '16000', lslBefore1978: '16000', lsl1978To1993: '0',
    accrualStart: '1972-01-01', earnings: '2400' });
  assert.deepEqual([sali.lslPre1978Assessable, sali.marginal?.share, sali.capped], [800, 15, 0]);
});

test('unused leave withholds 32% to the nearest dollar, 50 cents up, and limits a small normal payment to 32%', () => {
  const capped = (amount) => calculations.unusedLeave({ ...leave, annual: amount, reason: 'invalidity' }).withholding;
  // $1.57 × 32% is $0.5024, so $1; $1.56 is $0.4992, so nil.
  assert.deepEqual([capped('1.57'), capped('1.56')], [1, 0]);
  // On $3,000 a week, $299.99 is $5 a week; under $300 the lesser of the marginal amount and 32% ($96) is withheld.
  const under = calculations.unusedLeave({ ...leave, annual: '299.99', earnings: '3000' });
  assert.deepEqual([under.marginal?.beforeLimit, under.marginal?.limited, under.marginalWithheld], [104, true, 96]);
  const at = calculations.unusedLeave({ ...leave, annual: '300', earnings: '3000' });
  assert.deepEqual([at.marginal?.limited, at.marginalWithheld], [false, at.marginal?.beforeLimit]);
  // A capped payment on a genuine redundancy is not limited, however small.
  assert.equal(calculations.unusedLeave({ ...leave, annual: '100', reason: 'genuine-redundancy' }).marginal?.limited, false);
});

test('without a TFN unused leave withholds 47%, or 45% for a foreign resident, from the whole payment, cents ignored', () => {
  const noTfn = (fields) => calculations.unusedLeave({ ...leave, payee: 'no-tfn', earnings: '', period: '', ...fields });
  // $1,002 × 47% is $470.94, so $470; $1,002.99 is $471.4053, so $471.
  assert.deepEqual([noTfn({ annual: '1002' }).withholding, noTfn({ annual: '1002.99' }).withholding], [470, 471]);
  // Norman's $22,020, the 95% of his pre-16 August 1978 leave included: 45% is $9,909.
  const foreign = calculations.unusedLeave({ ...norman, payee: 'no-tfn-foreign' });
  assert.deepEqual([foreign.withholding, foreign.noTfnRate, foreign.flat, foreign.lumpSumB], [9909, 45, null, 780]);
  // No $300 limit applies, and pre-16 August 1978 leave may join a small payment.
  assert.equal(noTfn({ annual: '100', longService: '1000', lslBefore1978: '1000', lsl1978To1993: '0', annualBefore1993: '0',
    loadingBefore1993: '0', accrualStart: '1970-01-01' }).withholding, 517);
});

test('unused leave needs each part from the day before its date and not after it', () => {
  const run = (accrualStart, fields = {}) => calculations.unusedLeave({ ...leave, annual: '6000', longService: '9000', accrualStart, ...fields });
  assert.throws(() => run('1993-08-17'), { message: /^Enter the annual leave for employment before 18 August 1993: / });
  assert.doesNotThrow(() => run('1993-08-18'));
  assert.throws(() => run('1993-08-18', { annualBefore1993: '1' }), { message: /^The leave accrued from 18 August 1993, so none of it is annual leave/ });
  assert.equal(run('1993-08-18', { annualBefore1993: '0' }).capped, 0);
  const from1978 = { annualBefore1993: '0', loadingBefore1993: '0', lsl1978To1993: '0' };
  assert.throws(() => run('1978-08-15', from1978), { message: /^Enter the long service leave for the period before 16 August 1978: / });
  assert.doesNotThrow(() => run('1978-08-16', from1978));
  assert.throws(() => run('1978-08-16', { ...from1978, lslBefore1978: '1' }), { message: /so none of it is long service leave for the period before 16 August 1978/ });
  // A genuine redundancy caps every part from 16 August 1978, so only the 1978 part is needed.
  const redundancy = run('1970-01-01', { reason: 'genuine-redundancy', lslBefore1978: '1000' });
  assert.deepEqual([redundancy.capped, redundancy.lumpSumAType, redundancy.unusedLeave], [14000, 'R', 0]);
});

test('unused leave refuses what it cannot work out', () => {
  const refuses = (fields, message) => assert.throws(() => calculations.unusedLeave({ ...leave, ...fields }), { message }, JSON.stringify(fields));
  refuses({ payee: 'whm' }, 'Choose whether the employee gave a TFN and is a foreign resident.');
  refuses({ period: 'quarter' }, 'Choose weekly, fortnightly or monthly pay.');
  refuses({ earnings: '' }, 'Normal gross earnings: enter a number using digits only.');
  refuses({ reason: 'death' }, 'Choose the reason the employment ended.');
  for (const accrualStart of ['', '2026-02-30', '1899-12-31', '2027-07-01', '1 July 2000']) {
    refuses({ accrualStart }, 'Enter the day the leave began to accrue, from 1 January 1900 to 30 June 2027.');
  }
  for (const [field, label] of [['annual', 'Annual leave'], ['loading', 'Leave loading'], ['longService', 'Long service leave']]) {
    for (const value of ['', '-1', '1.001', 'abc']) assert.throws(() => calculations.unusedLeave({ ...leave, [field]: value }), { message: new RegExp(`^${label}: `) });
  }
  refuses({ longService: '5000', lslBefore1978: '3000', lsl1978To1993: '2500', accrualStart: '1970-01-01', annualBefore1993: '0',
    loadingBefore1993: '0' }, 'The long service leave before 16 August 1978 and from then to 17 August 1993 together are more than the long service leave.');
  refuses({ annual: '100', longService: '1000', lslBefore1978: '1000', lsl1978To1993: '0', annualBefore1993: '0', loadingBefore1993: '0',
    accrualStart: '1970-01-01' }, /^A post-17 August 1993 payment under \$300 has at most 32% of it withheld/);
});

test('unused leave agrees with australian-tax-calculators 1.0.0 on every recorded case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./unused-leave-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /^australian-tax-calculators 1\.0\.0 .*commit 6ac566682829731d52a1b4456708a0b9d29b5695/);
  assert.ok(cases.length >= 250);
  const toCents = (text) => {
    const [whole, fraction = ''] = text.split('.');
    const digits = `${fraction}000`;
    return (Number(whole) * 100 + Number(digits.slice(0, 2)) + (Number(digits[2]) >= 5 ? 1 : 0)) / 100;
  };
  for (const { source, call, amounts, lump_sum_a_type: type, refused } of cases) {
    if (refused) {
      assert.throws(() => calculations.unusedLeave(call), Error, source);
      continue;
    }
    const r = calculations.unusedLeave(call);
    const mine = { annual_leave_capped: r.annualCapped, annual_leave_marginal: r.annualMarginal, long_service_leave_pre_1978: r.lslPre1978,
      long_service_leave_pre_1978_assessable: r.lslPre1978Assessable, long_service_leave_pre_1978_not_assessable: r.lslPre1978NotAssessable,
      long_service_leave_capped: r.lslCapped, long_service_leave_marginal: r.lslMarginal, assessable_income: r.assessable,
      offset_capped_income: r.capped, withholding: r.withholding, lump_sum_a: r.lumpSumA, lump_sum_b: r.lumpSumB,
      unused_leave_on_termination: r.unusedLeave, qualifying_earnings: 0,
      ...(r.marginal ? { flat_rate_withholding: r.flat, marginal_rate_amount: r.marginalAmount, withholding_on_earnings: r.marginal.onEarnings,
        marginal_amount_per_period: r.marginal.share, withholding_on_earnings_and_share: r.marginal.withShare,
        marginal_withholding_before_limit: r.marginal.beforeLimit, marginal_withholding: r.marginalWithheld } : {}) };
    assert.deepEqual(mine, Object.fromEntries(Object.entries(amounts).map(([key, value]) => [key, toCents(value)])), source);
    assert.equal(r.lumpSumAType, type, source);
  }
});

test('the unused leave page opens on Norman’s result and cites each source with its date', () => {
  const example = leaveHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const fields = formDefaults(leaveHtml);
  const result = calculations.unusedLeaveResult((name) => fields[name], aud);
  assert.equal(result.inputs, example[1]);
  assert.equal(result.rows.map((row) => row.join('|')).join(';'), example[2]);
  assert.equal(String(result.principal), example[3]);
  assert.equal(result.note, example[4]);
  assert.equal(result.rows.at(-1).join('|'), 'Total to withhold from the leave|$6,786.00');
  for (const cited of ['read on the ATO Legal Database 19 November 2026', '(published 17 June 2026, for payments from 1 July 2026), read 19 November 2026',
    '(both last updated 1 May 2020), read 19 November 2026', '(last updated 12 November 2025), read 19 November 2026']) {
    assert.ok(leaveHtml.includes(cited), cited);
  }
  // Without a TFN the form needs no earnings, and the result says why the whole payment counts.
  const noTfn = calculations.unusedLeaveResult((name) => ({ ...fields, payee: 'no-tfn', earnings: '' })[name], aud);
  assert.equal(noTfn.rows.at(-1).join('|'), 'To withhold: 47% of the payment, cents ignored|$10,349.00');
});

// The long service leave page: how each call and result reads, and the Acts' thresholds a day
// either side.
const lslHtml = readFileSync(new URL('../_includes/calculators/long-service-leave.html', import.meta.url), 'utf8');
Object.assign(INPUTS, { longServiceLeave: (x) => `${PLACES[x.place]}, ${plainDate(x.start)} to ${plainDate(x.end)}`
  + `${x.excluded === '0' ? '' : `, ${x.excluded} days excluded`}, `
  + `${x.mode === 'ends' ? `ends by ${calculations.lslReasonText(x.place, x.reason)}` : 'still employed'}${x.taken === '0' ? '' : `, ${x.taken} weeks taken`}, `
  + `pay ${dollars(Number(x.pay))} a week` });
Object.assign(FORM_CALLS, { longServiceLeave: (f) => [{ place: f.jurisdiction, start: f.start, end: f.end, excluded: f.excluded,
  taken: f.taken, mode: f.mode, reason: f.reason, pay: f.pay }] });
Object.assign(ENGINE_LABELS, { longServiceLeave: { weeks: (v) => `${v.toFixed(4)} weeks`, balance: (v) => `${v.toFixed(4)} weeks left`,
  value: 'payment' } });
const lsl = (change) => calculations.longServiceLeave({ place: 'AU-NSW', start: '2016-01-01', end: '2025-12-31', excluded: '0',
  taken: '0', mode: 'employed', reason: 'redundancy', pay: '1500', ...change });

test('the long service leave page opens on the result its calculation gives, and cites each Act with its version and date read', () => {
  const example = lslHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const fields = formDefaults(lslHtml);
  const result = calculations.longServiceLeaveResult((name) => fields[name], aud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  for (const cited of ['(version for 1 July 2025 to date), read 19 November 2026', '(Authorised Version No. 006, as at 12 December 2025), read 19 November 2026',
    '(reprint current from 1 January 2026), read 19 November 2026','(official version 04-m0-00, as at 31 January 2025), read 19 November 2026',
    '(version of 1 July 2017), read 19 November 2026', '(version current from 10 December 2018), read 19 November 2026',
    '(republication R29, effective 19 November 2025), read 19 November 2026', '(reprint as in force at 14 October 2015), read 19 November 2026',
    '(last updated 13 May 2026), read the same day', '(last updated 3 October 2024), read 19 November 2026',
    'Business Queensland tables</a>, read 19 November 2026', 'Guide to long service leave</a>, read 19 November 2026',
    'Acts read 19 November 2026; Queensland, South Australia and Tasmania rechecked 24 November 2026',
    'Refuses positive prior leave where 15 years could have been completed by the end of 30 June 2012; undated excluded periods are not deducted for this screen']) {
    assert.ok(lslHtml.includes(cited), cited);
  }
  const radios = [...lslHtml.matchAll(/name="jurisdiction" value="([^"]+)"(?: checked)? \/> ([^<]+)</g)].map(([, code, name]) => [code, name]);
  assert.deepEqual(radios, Object.entries(calculations.LSL_ACTS).map(([code, { name }]) => [code, name]));
  const reasons = [...lslHtml.matchAll(/name="reason" value="([^"]+)"/g)].map(([, code]) => code);
  assert.deepEqual(reasons, Object.keys(calculations.LSL_REASONS));
});

test('long service leave becomes available on the day each Act’s qualifying period completes, not the day before', () => {
  // Each Act's full entitlement at its qualifying period: 8 2/3 weeks for 10 years in NSW, Qld, WA
  // and Tas; 13 weeks in SA and the NT; 1/60th of 2,557 days in Victoria; 7 × 1/5 of a month in the ACT.
  for (const [place, years, weeks, value] of [['AU-NSW', 10, 8.6667, 13000], ['AU-VIC', 7, 6.0881, 9132.14], ['AU-QLD', 10, 8.6667, 13000.05],
    ['AU-WA', 10, 8.6667, 13000], ['AU-SA', 10, 13, 19500], ['AU-TAS', 10, 8.6667, 13000], ['AU-ACT', 7, 6.0667, 9100], ['AU-NT', 10, 13, 19500]]) {
    const last = `${2015 + years}-12-31`;
    assert.deepEqual([lsl({ place, end: `${2015 + years}-12-30` }).weeks, lsl({ place, end: last }).weeks, lsl({ place, end: last }).value],
      [0, weeks, value], place);
  }
  // The ACT guidelines' 7 years at $560 a week: the exact 91/15 weeks, not the rounded 6.0667, times the pay.
  assert.equal(lsl({ place: 'AU-ACT', end: '2022-12-31', pay: '560' }).value, 3397.33);
  // Pro rata from 5 years in NSW and the ACT and 7 elsewhere, for a redundancy.
  for (const [place, years] of [['AU-NSW', 5], ['AU-QLD', 7], ['AU-WA', 7], ['AU-SA', 7], ['AU-TAS', 7], ['AU-ACT', 5], ['AU-NT', 7], ['AU-VIC', 7]]) {
    const ends = (end) => lsl({ place, end, mode: 'ends' }).weeks;
    assert.equal(ends(`${2015 + years}-12-30`), 0, place);
    assert.ok(ends(`${2015 + years}-12-31`) > 0, place);
  }
});

test('long service leave service counts completed months from a day a later month lacks to that month’s last day', () => {
  // 29 February 2016: 10 years complete with 28 February 2026, and 15 with 28 February 2031.
  const leap = lsl({ start: '2016-02-29', end: '2026-02-28' });
  assert.deepEqual([leap.years, leap.months, leap.days, leap.weeks, leap.next], [10, 0, 0, 8.6667, { years: 15, date: '2031-02-28', weeks: 13 }]);
  assert.equal(lsl({ start: '2016-02-29', end: '2026-02-27' }).years, 9);
  // 31 January: a month completes with 28 February.
  assert.deepEqual(['months', 'days'].map((f) => lsl({ start: '2025-01-31', end: '2025-02-28' })[f]), [1, 0]);
  assert.deepEqual(['months', 'days'].map((f) => lsl({ start: '2025-01-31', end: '2025-02-27' })[f]), [0, 28]);
});

test('long service leave gives the next amount’s date, moved on by excluded days, while employment continues', () => {
  const at = (change) => calculations.longServiceLeaveResult((name) => ({ jurisdiction: 'AU-NSW', start: '2014-02-01', end: '2026-07-31',
    excluded: '0', taken: '0', mode: 'employed', reason: 'redundancy', pay: '1500', ...change })[name], String);
  assert.equal(at({}).note, '15 years of service completes on 31 January 2029, when the leave to take becomes 13.0000 weeks, if no more days are excluded');
  assert.equal(at({ excluded: '30' }).note, '15 years of service completes on 2 March 2029, when the leave to take becomes 13.0000 weeks, if no more days are excluded');
  assert.equal(at({ jurisdiction: 'AU-VIC' }).note, 'Leave accrues continuously from here under the Long Service Leave Act 2018 (Vic)');
  assert.equal(at({ jurisdiction: 'AU-SA' }).note.slice(0, 41), '13 years of service completes on 31 Janua');
  assert.equal(at({ mode: 'ends' }).note, undefined);
  assert.deepEqual(at({ taken: '2.5' }).rows.slice(2, 4), [['Less leave already taken or paid', '2.5000 weeks'], ['Weeks the employee can take now', '6.1667 weeks']]);
  // 8 2/3 less 2.5 weeks is 37/6 weeks: $9,250.00, not 6.1667 × $1,500.
  assert.equal(lsl({ end: '2026-07-31', start: '2014-02-01', taken: '2.5' }).value, 9250);
});

test('long service leave refuses malformed input instead of returning nil leave', () => {
  for (const [change, message] of [[{ place: 'AU-XX' }, 'Choose the state or territory whose Act applies.'],
    [{ mode: 'maybe' }, 'Choose whether the employee is still employed or employment ends.'],
    [{ mode: 'ends', reason: '' }, 'Choose why employment ends.'],
    [{ start: '2025-02-30' }, 'Enter the first day of service from 23 June 1990 to 31 December 2099.'],
    [{ start: '1990-06-22' }, 'Enter the first day of service from 23 June 1990 to 31 December 2099.'],
    [{ end: '2100-01-01' }, 'Enter the day to work it out at from 23 June 1990 to 31 December 2099.'],
    [{ end: '2026-7-31' }, 'Enter the day to work it out at from 23 June 1990 to 31 December 2099.'],
    [{ pay: '1000000.01' }, 'Enter weekly pay of no more than $1,000,000.'],
    [{ excluded: '3653' }, 'Excluded days must be fewer than the days from the first day to the last.']]) {
    assert.throws(() => lsl(change), { message }, JSON.stringify(change));
  }
  for (const [field, value] of [['excluded', '1.5'], ['excluded', '-1'], ['excluded', ''], ['taken', '1.00001'], ['taken', '-1'],
    ['taken', 'abc'], ['pay', '-1'], ['pay', '100.001'], ['pay', '']]) {
    assert.throws(() => lsl({ [field]: value }), Error, `${field} ${value}`);
  }
  assert.equal(lsl({ excluded: '3652', end: '2025-12-31' }).counted, 1);
});

test('long service leave keeps the fixed amounts and exclusions the Acts state', () => {
  // Queensland, paragraph 95(2)(a): 8.6667 weeks to take from 10 years until 15, not a proportion of 12½ years.
  assert.equal(lsl({ place: 'AU-QLD', start: '2014-01-01', end: '2026-06-30' }).weeks, 8.6667);
  // South Australia, subsection 5(4): nothing under 10 years after dismissal for serious and wilful misconduct.
  assert.equal(lsl({ place: 'AU-SA', start: '2018-01-01', end: '2025-12-31', mode: 'ends', reason: 'misconduct' }).weeks, 0);
  assert.equal(lsl({ place: 'AU-SA', start: '2018-01-01', end: '2025-12-31', mode: 'ends', reason: 'performance' }).weeks, 10.4);
});

test('Queensland counts a part year’s days over 364 and flags an unfair dismissal under 10 years', () => {
  // Business Queensland: 18 years, 3 months, 2 weeks and 2 days is 15.8548 weeks (16/364 of a year, not 16/365.25).
  assert.equal(lsl({ place: 'AU-QLD', start: '2007-01-01', end: '2025-04-16' }).weeks, 15.8548);
  assert.equal(lsl({ place: 'AU-QLD', start: '2007-01-01', end: '2025-04-16', mode: 'ends', reason: 'resign' }).weeks, 15.8548);
  // Other Acts keep days over 365.25: WorkSafe Tasmania's 13 years, 6 months and 14 days is 13.5383 years.
  assert.equal(lsl({ place: 'AU-TAS', start: '2012-01-01', end: '2025-07-14', mode: 'ends', reason: 'resign' }).weeks, 11.7332);
  // Subparagraph 95(4)(c)(iii) pays for an unfair dismissal, which the calculator cannot decide: the row says so.
  for (const reason of ['performance', 'misconduct']) {
    const r = lsl({ place: 'AU-QLD', start: '2017-01-01', end: '2025-12-31', mode: 'ends', reason });
    assert.deepEqual([r.weeks, r.rule.endsWith('unless the dismissal was unfair, which subparagraph 95(4)(c)(iii) pays for and this calculator does not decide')], [0, true], reason);
  }
  assert.ok(!lsl({ place: 'AU-QLD', start: '2017-01-01', end: '2025-12-31', mode: 'ends', reason: 'resign' }).rule.includes('unfair'));
});

test('long service leave words each Act’s misconduct test and states the conditions it cannot decide', () => {
  // 9 years of service, or 6 in the ACT, whose full period is 7 years.
  const ends = (place, reason) => lsl({ place, start: place === 'AU-ACT' ? '2020-01-01' : '2017-01-01', end: '2025-12-31', mode: 'ends', reason });
  const shown = (place, reason) => calculations.longServiceLeaveResult((name) => ({ jurisdiction: place, start: '2017-01-01', end: '2025-12-31',
    excluded: '0', taken: '0', mode: 'ends', reason, pay: '1500' })[name], String).inputs;
  // NSW s 4(2)(a)(iii), SA s 5(4)(a), Tas s 8(3)(d) and ACT s 11C(1)(a)(iv) withhold pro rata only for serious and wilful
  // misconduct, so a serious but not wilful dismissal is the dismissal short of it, which pays.
  for (const place of ['AU-NSW', 'AU-SA', 'AU-TAS', 'AU-ACT']) {
    assert.deepEqual([ends(place, 'misconduct').weeks, ends(place, 'misconduct').rule.startsWith(
      `Under ${calculations.LSL_ACTS[place].full} years, dismissal for serious and wilful misconduct does not qualify`)], [0, true], place);
    assert.ok(ends(place, 'performance').weeks > 0, place);
    assert.ok(shown(place, 'performance').includes('ends by dismissal for conduct, capacity or performance short of serious and wilful misconduct,'), place);
  }
  // WA s 8(3) and NT s 10(2) say serious misconduct, without 'wilful'.
  for (const place of ['AU-WA', 'AU-NT']) {
    assert.ok(!ends(place, 'misconduct').rule.includes('wilful'), place);
    assert.ok(shown(place, 'misconduct').includes('ends by dismissal for serious misconduct,'), place);
  }
  // The form's labels, shared by all 8 Acts, carry the same distinction.
  const wilful = '(serious and wilful misconduct in New South Wales, South Australia, Tasmania and the Australian Capital Territory)</label>';
  for (const label of [`value="performance" /> Dismissal for conduct, capacity or performance short of serious misconduct ${wilful}`,
    `value="misconduct" /> Dismissal for serious misconduct ${wilful}`]) {
    assert.ok(lslHtml.includes(label), label);
  }
  assert.ok(ends('AU-SA', 'resign').weeks > 0);
});

test('long service leave refuses the endings and transitions an Act leaves to facts the page does not ask', () => {
  // Qld s 95(4)(d): a fixed term ending before 10 years pays only on 2 facts the page does not take. Under 7 years nothing is payable either way.
  assert.throws(() => lsl({ place: 'AU-QLD', start: '2017-01-01', end: '2025-12-31', mode: 'ends', reason: 'fixed-term' }),
    { message: /^Under 10 years, paragraph 95\(4\)\(d\) pays on a fixed term ending only if/ });
  assert.equal(lsl({ place: 'AU-QLD', start: '2020-01-01', end: '2025-12-31', mode: 'ends', reason: 'fixed-term' }).weeks, 0);
  assert.equal(lsl({ place: 'AU-QLD', start: '2015-01-01', end: '2025-12-31', mode: 'ends', reason: 'fixed-term' }).weeks, 9.5334);
  // SA s 5(4)(b): leaving without the required notice may or may not be an unlawful termination by the worker.
  assert.throws(() => lsl({ place: 'AU-SA', start: '2018-01-01', end: '2025-06-30', mode: 'ends', reason: 'no-notice' }),
    { message: /^Under 10 years, paragraph 5\(4\)\(b\) pays nothing if the worker unlawfully terminated the contract/ });
  assert.equal(lsl({ place: 'AU-SA', start: '2013-01-01', end: '2025-06-30', mode: 'ends', reason: 'no-notice' }).weeks, 15.6);
  // Tas Schedule 3 cl 2(4): leave taken may have used up an entitlement under the Act before 1 July 2012, which
  // s 8(2)(a) gave only on 15 years; undated excluded periods are not deducted for this screen.
  for (const mode of ['employed', 'ends']) {
    for (const [excluded, taken] of [['0', '1'], ['1', '0.0001']]) {
      assert.throws(() => lsl({ place: 'AU-TAS', start: '1997-07-01', end: '2025-12-31', excluded, taken, mode }),
        { message: /^Tasmania’s Schedule 3 clause 2\(4\) gives no new leave.*Refuses positive prior leave where 15 years could have been completed by the end of 30 June 2012; undated excluded periods are not deducted for this screen\./ },
        `${mode} excluded=${excluded}`);
    }
    for (const [start, excluded, taken] of [['1997-07-02', '0', '1'], ['1997-07-02', '1', '0.0001'], ['2012-06-30', '0', '1']]) {
      assert.doesNotThrow(() => assert.equal(lsl({ place: 'AU-TAS', start, end: '2025-12-31', excluded, taken, mode }).taken, Number(taken)),
        `${mode} ${start} excluded=${excluded}`);
    }
  }
  assert.equal(lsl({ place: 'AU-TAS', start: '1997-07-01', end: '2025-12-31' }).years, 28);
  assert.equal(lsl({ place: 'AU-NSW', start: '1997-07-01', end: '2025-12-31', taken: '1' }).taken, 1);
});

test('Queensland pays the 8.6667 weeks subsection 95(2) and (7) state, not 8 2/3', () => {
  // Business Queensland's 18 years, 3 months and 16 days: 15.8548 weeks either way, $23,782.23 on the Act's figure.
  assert.equal(lsl({ place: 'AU-QLD', start: '2007-01-01', end: '2025-04-16' }).value, 23782.23);
  const later = lsl({ place: 'AU-QLD', start: '2010-01-01', end: '2026-06-30' });
  assert.deepEqual([later.weeks, later.value], [14.3001, 21450.08]);
  // Pro rata at 8 years for a redundancy: 8 × 8.6667 / 10 weeks.
  const redundancy = lsl({ place: 'AU-QLD', start: '2018-01-01', end: '2025-12-31', mode: 'ends' });
  assert.deepEqual([redundancy.weeks, redundancy.value, redundancy.rule], [6.9334, 10400.04, 'Pro rata on 8.6667 weeks for 10 years, subsection 95(4)']);
  const twelve = lsl({ place: 'AU-QLD', start: '2014-01-01', end: '2025-12-31' });
  assert.deepEqual([twelve.value, twelve.next], [13000.05, { years: 15, date: '2028-12-31', weeks: 13.0001 }]);
  // Exact entitlement at 15 years is 13.00005 weeks (rounded 13.0001): taken 13.0001 must refuse rather than pay -$0.07.
  for (const mode of ['employed', 'ends']) {
    for (const [pay, value] of [['1500', 0.08], ['1000000', 50]]) {
      const ok = lsl({ place: 'AU-QLD', start: '2011-01-01', end: '2025-12-31', taken: '13', pay, mode });
      assert.deepEqual([ok.weeks, ok.taken, ok.balance, ok.value], [13.0001, 13, 0.0001, value], `${mode} ${pay}`);
      assert.throws(() => lsl({ place: 'AU-QLD', start: '2011-01-01', end: '2025-12-31', taken: '13.0001', pay, mode }),
        { message: /Leave taken or paid is more than this entitlement/ }, `${mode} ${pay} excess`);
    }
  }
});

// The franking account page: how each call and result reads. Its rules come from ITAA 1997 Division 205,
// ss 202-60 to 204-70 and the ATO's Franking account tax return 2026 instructions, read 19 November 2026.
const frankingHtml = readFileSync(new URL('../_includes/calculators/franking-account.html', import.meta.url), 'utf8');
const FRANKING_ENTITY = { public: 'not a private company', private: 'private company', exempt: 'exempt from the benchmark rule' };
Object.assign(INPUTS, {
  frankingAccount: (x) => [`${x.year}, ${FRANKING_ENTITY[x.entity]}, ${x.rate}%, opening ${dollars(Number(x.opening))}`,
    ...(Number(x.rdForward) ? [`R&D deferral ${dollars(Number(x.rdForward))}`] : []),
    ...(x.lastBenchmark ? [`last benchmark ${x.lastBenchmark}% ${x.periodsSince} periods before`] : []),
    ...(x.determination ? ['Commissioner’s determination'] : []),
    ...(x.taxBefore || x.offsetForward ? [`income tax ${dollars(Number(x.taxBefore))}, offset brought forward ${dollars(Number(x.offsetForward))}`
      + `${x.earlierLiability ? `, ${x.earlierLiability === 'yes' ? 'an' : 'no'} earlier liability` : ''}`] : []),
    ...x.events.map((e) => `${plainDate(e.date)} ${calculations.FRANKING_EVENTS[e.type]?.label ?? e.type} ${dollars(Number(e.amount))}`
      + `${e.rdPart ? ` (R&D ${dollars(Number(e.rdPart))})` : ''}`),
    ...x.distributions.map((d) => `${plainDate(d.date)} distribution ${dollars(Number(d.amount))} franked ${dollars(Number(d.credit))}`
      + `${d.permitted ? ` (permitted ${d.permitted}%)` : ''}`)].join(', '),
});
Object.assign(FORM_CALLS, { frankingAccount: (f) => [calculations.frankingInput((name) => f[name])] });
Object.assign(ENGINE_LABELS, {
  frankingAccount: { closing: (v) => `closing balance ${dollars(v)}`, fdt: (v) => `franking deficit tax ${dollars(v)}`,
    offset: (v) => `offset ${dollars(v)}`, oft: (v) => `over-franking tax ${dollars(v)}`,
    offsetCode: (v) => (v === null ? 'no offset code' : `code ${v}`), variation: (v) => (v ? 'significant variation' : 'no significant variation') },
});
const franking = { year: '2025-26', entity: 'public', rate: '30', opening: '0', rdForward: '0', lastBenchmark: '', periodsSince: '',
  determination: false, taxBefore: '', offsetForward: '', earlierLiability: '', events: [], distributions: [] };
const fev = (date, type, amount, rdPart = '') => ({ date, type, amount, rdPart });
const fdist = (date, amount, credit, permitted = '') => ({ date, amount, credit, permitted });
const ekw = { ...franking, opening: '10000', events: [fev('2025-10-28', 'payg_instalment', '125000'), fev('2025-11-15', 'income_tax_refund', '60000'),
  fev('2026-02-28', 'payg_instalment', '125000'), fev('2026-03-31', 'streaming_determination', '20000'), fev('2026-04-28', 'payg_instalment', '250000')],
distributions: [fdist('2025-09-30', '1190000', '510000')] };

test('franking account reproduces the ATO’s example 4 for EKW Ltd line by line', () => {
  const r = calculations.frankingAccount(ekw);
  // Credits $500,000; the item 1 and 2 debits ($510,000 and $60,000) less the $10,000 opening and the credits leave
  // $60,000 attributable, over 10% of the credits, so 30% of it ($18,000) comes off the $80,000.
  assert.deepEqual([r.credits, r.debits, r.closing, r.fdt, r.reduction, r.offset, r.labelK, r.payable, r.due],
    [500000, 590000, -80000, 80000, 18000, 62000, 20000, 80000, '2026-07-31']);
  assert.deepEqual(r.ledger.map((l) => l.balance), [-500000, -375000, -435000, -310000, -330000, -80000]);
  assert.deepEqual([r.balanceCode, r.offsetCode, r.required, r.variation], ['D', null, true, false]);
});

test('franking account keeps the offset whole at exactly 10% and reduces it a cent over', () => {
  const at = (payg) => calculations.frankingAccount({ ...franking, events: [fev('2025-10-28', 'payg_instalment', payg)],
    distributions: [fdist('2025-09-30', '1283333.34', '550000')] });
  assert.deepEqual([at('500000').fdt, at('500000').reduction], [50000, 0]);
  // $499,999.99 of credits: the $50,000.01 part is over $49,999.999, so 30% of it, $15,000.003, comes off.
  assert.deepEqual([at('499999.99').fdt, at('499999.99').reduction, at('499999.99').offset], [50000.01, 15000, 35000.01]);
});

test('franking account works Salomon Pty Ltd’s over-franking tax on the exact maximum credit', () => {
  const r = calculations.frankingAccount({ ...franking, entity: 'private', opening: '1000',
    distributions: [fdist('2025-08-01', '700', '120'), fdist('2026-03-01', '500', '214.29')] });
  // $500 × 60% ÷ (70/30) is $128.571…; the $214.29 allocated is capped at $214.2857…
  assert.deepEqual([r.oft, r.grossUp, r.closing], [128.57, '2.3333', 665.71]);
  assert.deepEqual([r.distributions[1].percentage, r.distributions[1].comparedWith, r.distributions[1].credit], ['100.00', '40.00', 214.29]);
  assert.equal(r.periods.length, 1);
});

test('franking account counts 20 points for each franking period since the last benchmark', () => {
  const acolmal = calculations.frankingAccount({ ...franking, entity: 'private', opening: '1000', lastBenchmark: '50', periodsSince: '2',
    distributions: [fdist('2025-08-01', '700', '300')] });
  assert.deepEqual([acolmal.periods[0].threshold, acolmal.variation, acolmal.required, acolmal.due], [40, true, true, '2026-07-31']);
  const small = calculations.frankingAccount({ ...franking, entity: 'private', opening: '1000', lastBenchmark: '60', periodsSince: '1',
    distributions: [fdist('2025-08-01', '700', '135')] });
  assert.deepEqual([small.periods[0].benchmark, small.variation, small.required, small.due], ['45.00', false, false, null]);
});

test('franking account takes back a refund received after the year’s end only when it creates a deficit', () => {
  assert.throws(() => calculations.frankingAccount({ ...franking, events: [fev('2026-10-01', 'income_tax_refund', '1')] }),
    { message: /^Event 1: enter a date from 1 July 2025 to 30 September 2026/ });
  const r = calculations.frankingAccount({ ...franking, events: [fev('2025-10-28', 'payg_instalment', '5000'),
    fev('2026-08-15', 'income_tax_refund', '20000'), fev('2026-09-30', 'income_tax_refund', '1000', '1000')] });
  assert.deepEqual([r.fdt, r.fdtFromRefunds, r.offsetCode], [15000, 15000, 'F']);
  assert.deepEqual([r.yearEndBalance, r.closing, r.required, r.due], [5000, -15000, true, null]);
  assert.deepEqual(r.refunds.map((x) => [x.date, x.taken, x.dueOtherwise, x.dueWithReturn]),
    [['2026-08-15', true, '2026-08-29', null], ['2026-09-30', false, null, null]]);
});

test('franking account rolls actual balances into next year and credits additional FDT on the refund date', () => {
  const refund = fev('2026-07-18', 'income_tax_refund', '200', '40');
  const first = calculations.frankingAccount({ ...franking, opening: '100', events: [refund] });
  assert.deepEqual([first.yearEndBalance, first.closing, first.yearEndRdDeferral, first.rdCarried, first.fdtFromRefunds],
    [100, -60, 0, 40, 60]);

  const second = calculations.frankingAccount({ ...franking, year: '2026-27',
    opening: String(first.yearEndBalance), rdForward: String(first.yearEndRdDeferral),
    events: [fev('2026-07-15', 'payg_instalment', '30'), refund,
      fev(refund.date, 'prior_year_refund_fdt', String(first.fdtFromRefunds)), fev('2026-07-20', 'income_tax_paid', '50')] });
  assert.deepEqual(second.ledger.map((x) => [x.date, x.credit, x.debit, x.balance]), [
    ['2026-07-15', 30, null, 130], ['2026-07-18', null, 160, -30], ['2026-07-18', 60, null, 30], ['2026-07-20', 10, null, 40],
  ]);
  assert.equal(second.yearEndRdDeferral, 0);
});

test('franking account keeps only the refunds that increase deficit and applies the 14-day window', () => {
  const r = calculations.frankingAccount({ ...franking, ...ekw, events: [...ekw.events,
    fev('2026-07-18', 'income_tax_refund', '20'), fev('2026-07-17', 'income_tax_refund', '10'),
    fev('2026-07-31', 'income_tax_refund', '30'), fev('2026-08-01', 'income_tax_refund', '40')] });
  assert.deepEqual(r.refunds.map((x) => [x.date, x.dueWithReturn, x.dueOtherwise, x.withinFurtherReturnWindow, x.fdtAdded]), [
    ['2026-07-17', '2026-07-31', '2026-07-31', false, 10],
    ['2026-07-18', '2026-07-31', '2026-08-01', true, 20],
    ['2026-07-31', '2026-07-31', '2026-08-14', true, 30],
    ['2026-08-01', null, '2026-08-15', false, 40],
  ]);
  assert.deepEqual([r.yearEndBalance, r.closing, r.fdtFromRefunds], [-80000, -80100, 100]);
});

test('franking account defers a refund’s R&D part as RI Pty Ltd’s example 2 does', () => {
  const year = (rdForward, events) => calculations.frankingAccount({ ...franking, opening: '50000', rdForward, events });
  const first = year('0', [fev('2025-10-01', 'income_tax_refund', '45000', '45000')]);
  assert.deepEqual([first.debits, first.rdCarried], [0, 45000]);
  const second = year('45000', [fev('2025-12-01', 'income_tax_paid', '30000')]);
  assert.deepEqual([second.credits, second.rdCarried], [0, 15000]);
  const third = year('15000', [fev('2025-12-01', 'income_tax_paid', '36000')]);
  assert.deepEqual([third.credits, third.rdCarried], [21000, 0]);
});

test('franking account refuses what it cannot work out', () => {
  const refuses = (fields, message) => assert.throws(() => calculations.frankingAccount({ ...franking, ...fields }), { message }, JSON.stringify(fields));
  refuses({ year: '2027-28' }, 'Choose the income year: 2025-26 or 2026-27.');
  refuses({ rate: '27.5' }, 'Choose the corporate tax rate for imputation purposes: 25% or 30%.');
  refuses({ entity: 'trust' }, 'Choose the kind of entity.');
  refuses({ opening: '1.001' }, /^Opening balance: /);
  refuses({ events: [fev('2025-07-01', 'dpt_paid', '1')] }, 'Event 1: choose what it is.');
  refuses({ events: [fev('2025-07-01', 'constructor', '1')] }, 'Event 1: choose what it is.');
  refuses({ events: [fev('2025-07-01', 'payg_instalment', '0')] }, 'Event 1: enter an amount above nil.');
  refuses({ events: [fev('2025-07-01', 'payg_instalment', '1', '1')] }, 'Event 1: an R&D part is for an income tax refund only.');
  refuses({ events: [fev('2025-07-01', 'income_tax_refund', '1', '2')] }, 'Event 1: the R&D part is more than the refund.');
  refuses({ distributions: [fdist('2025-09-01', '1', '0'), fdist('2025-08-01', '1', '0')] }, /^Distribution 2: enter the distributions in date order/);
  refuses({ distributions: [fdist('2025-09-01', '1', '0', '50')] }, /^Distribution 1: a permitted percentage is for a distribution after the first/);
  refuses({ periodsSince: '1' }, 'Enter the last benchmark as well.');
  refuses({ earlierLiability: 'yes' }, /^Enter the income tax before this offset/);
  refuses({ determination: 'no' }, /^Say whether a Commissioner’s determination/);
  refuses({ events: [fev('2025-07-01', 'income_tax_refund', '10', 1)] }, /^Event 1: enter the R&D part as a decimal amount/);
  refuses({ distributions: [fdist('2025-09-01', '1', '0', 50)] }, /^Distribution 1: enter a decimal percentage/);
  refuses({ lastBenchmark: '60', periodsSince: '' }, /^Enter the franking periods from the one after the last benchmark’s/);
  refuses({ taxBefore: '1', offsetForward: '' }, /^Offset brought forward: /);
  refuses({ entity: 'private', taxBefore: '1', offsetForward: '0' }, /^Say whether the private company had an income tax liability/);
});

test('franking account agrees with the franking-account command on every recorded case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./franking-account-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /^australian-tax-calculators 1\.0\.0 .*commit 7caa54d24f5811d2cd4c610aec8933efaf83bfbe/);
  assert.ok(cases.length >= 260);
  for (const { source, call, refused, amounts, rates, balances, percentages } of cases) {
    if (refused) {
      assert.throws(() => calculations.frankingAccount(call), Error, source);
      continue;
    }
    const r = calculations.frankingAccount(call);
    const mine = { opening_balance: Number(call.opening), credits: r.credits, debits: r.debits, closing_balance: r.closing,
      franking_deficit_tax: r.fdt, fdt_from_refunds_after_year_end: r.fdtFromRefunds, fdt_offset_reduction: r.reduction,
      offsetable_fdt: r.offset, debits_not_subject_to_reduction: r.labelK, over_franking_tax: r.oft, franking_tax_payable: r.payable,
      rd_deferred_debit_carried_forward: r.rdCarried,
      ...(r.offsetTotal === null ? {} : { fdt_offset_total: r.offsetTotal, fdt_offset_used: r.offsetUsed, fdt_offset_carried_forward: r.offsetCarried }) };
    assert.deepEqual(mine, Object.fromEntries(Object.entries(amounts).map(([key, value]) => [key, Number(value)])), source);
    // The command reports the ordinary date even when only a later refund creates the obligation.
    const refundOnly = r.fdt > 0 && r.fdt === r.fdtFromRefunds && !r.oft && !r.variation;
    assert.deepEqual({ balance_code: r.balanceCode, offset_code: r.offsetCode ?? 'none', significant_variation: String(r.variation),
      return_required: String(r.required), return_due: r.due ?? 'none' }, refundOnly ? { ...rates, return_due: 'none' } : rates, source);
    assert.deepEqual(r.ledger.map((l) => l.balance), balances.map(Number), source);
    assert.deepEqual(r.distributions.map((x) => x.percentage), percentages, source);
  }
});

const frankingAud = (value) => new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(value).replace(/^-/, '−');

test('the franking account page opens on EKW Ltd’s result and cites each source with its date', () => {
  const example = frankingHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const fields = formDefaults(frankingHtml);
  const result = calculations.frankingAccountResult((name) => fields[name], frankingAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note],
    example.slice(1, 5).map((text) => text.replaceAll('&amp;', '&')));
  assert.equal(result.rows[result.principal].join('|'), 'Franking tax payable (label E), due 31 July 2026|$80,000.00');
  assert.equal(result.tables.ledger.length, 6);
  for (const cited of ['read on the ATO Legal Database 19 November 2026', 'read on the Federal Register of Legislation 19 November 2026',
    '(published 30 May 2026), read 19 November 2026']) {
    assert.ok(frankingHtml.includes(cited), cited);
  }
  // Each event type the engine takes is one the form offers.
  const selects = [...frankingHtml.matchAll(/<select name="event-\d+-type">(.*?)<\/select>/gs)];
  assert.equal(selects.length, 8);
  for (const [, select] of selects) {
    const offered = [...select.matchAll(/value="([a-z_]+)"/g)].map((m) => m[1]);
    assert.deepEqual(offered, Object.keys(calculations.FRANKING_EVENTS));
  }
});

test('the franking account page dates tax from a refund after the year’s end under s 214-150(4)', () => {
  const blank = Object.fromEntries([3, 4, 5].flatMap((i) => ['date', 'amount', 'rd'].map((k) => [`event-${i}-${k}`, ''])));
  const page = (overrides) => {
    const fields = { ...formDefaults(frankingHtml), ...blank, opening: '0', 'event-1-type': 'payg_instalment', 'event-1-date': '2025-10-28',
      'event-1-amount': '5000', 'event-1-rd': '', 'event-2-type': 'income_tax_refund', 'event-2-amount': '20000', 'event-2-rd': '',
      'distribution-1-date': '', 'distribution-1-amount': '', 'distribution-1-credit': '', 'distribution-1-permitted': '', ...overrides };
    return calculations.frankingAccountResult((name) => fields[name], frankingAud).rows.map((row) => row.join('|'));
  };
  // No return outstanding: the whole tax is the refund's, due 14 days after it.
  const late = page({ 'event-2-date': '2026-08-15', 'event-2-rd': '100' });
  assert.ok(late.includes('Franking tax payable (label E)|$14,900.00'), late.join('\n'));
  assert.ok(late.includes('Actual 30 June balance for next year’s opening|$5,000.00'), late.join('\n'));
  assert.ok(late.includes('Actual 30 June R&D deferral for next year (s 205-15(4))|$0.00'), late.join('\n'));
  assert.ok(late.includes('Of it, from the refund received 15 August 2026, due 29 August 2026 if no return is outstanding (s 214-150(4))|$14,900.00'), late.join('\n'));
  // A deficit before the refund leaves a return outstanding, whose due date the refund's tax may take.
  const outstanding = page({ 'event-2-date': '2026-07-15', 'distribution-1-date': '2025-09-30', 'distribution-1-amount': '14000',
    'distribution-1-credit': '6000' });
  assert.ok(outstanding.includes('Franking tax payable (label E), due 31 July 2026 for any tax before the refunds below|$21,000.00'), outstanding.join('\n'));
  assert.ok(outstanding.includes('Of it, from the refund received 15 July 2026, due 31 July 2026 if included in the outstanding return or 29 July 2026 if no return is outstanding (s 214-150(4))|$20,000.00'),
    outstanding.join('\n'));
  const inWindow = page({ 'event-2-date': '2026-07-18', 'distribution-1-date': '2025-09-30', 'distribution-1-amount': '14000',
    'distribution-1-credit': '6000' });
  assert.ok(inWindow.includes('Of it, from the refund received 18 July 2026, due 31 July 2026 if included in the outstanding return or 1 August 2026 if no return is outstanding or you choose a further return under s 214-45(2) (s 214-150(4))|$20,000.00'),
    inWindow.join('\n'));
});

test('the franking account page passes exact decimals to its money formatter', () => {
  const fields = { ...formDefaults(frankingHtml), opening: '1000000000000' };
  for (let i = 1; i <= 8; i += 1) {
    fields[`event-${i}-type`] = 'payg_instalment';
    fields[`event-${i}-date`] = '2025-10-28';
    fields[`event-${i}-amount`] = '1000000000000';
  }
  fields['distribution-1-amount'] = '0.02';
  fields['distribution-1-credit'] = '1';
  const result = calculations.frankingAccountResult((name) => fields[name], (value) => {
    assert.equal(typeof value, 'string');
    return frankingAud(value);
  });
  assert.deepEqual(result.rows.find(([label]) => label === 'Closing balance, code S'), ['Closing balance, code S', '$8,999,999,999,999.99']);
});

// Salary against dividends: how each call and result reads, how the form passes its fields, and the
// page's example worked by hand. 2026-27, a base rate entity, $200,000 of profit, $100,000 of salary:
// super guarantee 12% of $100,000 = $12,000; company tax 25% of $88,000 = $22,000; dividend $66,000
// with a credit of $66,000 x 25/75 = $22,000; taxable income $100,000 + $66,000 + $22,000 less the
// $1,000 standard deduction = $187,000; tax $31,020 + 37% of $52,000 = $50,260 and the Medicare levy
// $3,740, $54,000 less the $22,000 credit = $32,000; cash $166,000 - $32,000 = $134,000; super
// $12,000 less 15% = $10,200. All salary: $178,571.43 and $21,428.57 of super guarantee use the
// profit; taxable income $177,571, tax $31,020 + 37% of $42,571 = $46,771.27 and levy $3,551.42, so
// cash $128,248.74, and super $21,428.57 less $3,214.29 = $18,214.28. All dividends: company tax
// $50,000, taxable income $200,000, tax $55,870 and levy $4,000 less the $50,000 credit = $9,870.
const { SALARY_DIVIDEND_YEARS } = await import('../assets/salary-dividend.mjs');
const salaryDividendHtml = readFileSync(new URL('../_includes/calculators/salary-dividend.html', import.meta.url), 'utf8');
const ownerPay = { year: '2026-27', profit: '200000', baseRate: true, salary: '100000', other: '0' };
Object.assign(INPUTS, {
  salaryDividend: (p) => `${p.year}, profit ${dollars(Number(p.profit))}, ${p.baseRate ? '25%' : '30%'} company, salary `
    + `${dollars(Number(p.salary))}, other income ${dollars(Number(p.other))}`,
});
Object.assign(FORM_CALLS, {
  salaryDividend: (f) => [{ year: f.year, profit: f.profit, baseRate: f['base-rate'] === 'yes', salary: f.salary, other: f.other }],
});
Object.assign(ENGINE_LABELS, {
  salaryDividend: { superGuarantee: 'super guarantee', companyTax: 'company tax', dividend: 'dividend', credit: 'franking credit',
    taxable: 'taxable income',
    ownerTax: (v) => (v < 0 ? `owner’s refund ${dollars(-v)}` : `owner’s tax ${dollars(v)}`), superTax: 'super tax', cash: 'cash kept',
    superNet: 'super kept', kept: 'kept in all', allSalary: 'all salary keeps', allDividends: 'all dividends keep',
    bestSalary: 'best salary', bestKept: 'best keeps' },
});

test('salary against dividends works the page’s example, all salary and all dividends as by hand', () => {
  const r = calculations.salaryDividend(ownerPay);
  assert.deepEqual([r.superGuarantee, r.companyTax, r.dividend, r.credit, r.taxable, r.ownerTax, r.cash, r.superTax, r.superNet, r.kept],
    [12000, 22000, 66000, 22000, 187000, 32000, 134000, 1800, 10200, 144200]);
  assert.deepEqual([r.largest, r.allSalary, r.allDividends], [178571.43, 146463.02, 140130]);
  const all = calculations.salaryDividend({ ...ownerPay, salary: '178571.43' });
  assert.deepEqual([all.superGuarantee, all.companyTax, all.taxable, all.ownerTax, all.cash, all.superTax, all.superNet],
    [21428.57, 0, 177571, 50322.69, 128248.74, 3214.29, 18214.28]);
  const none = calculations.salaryDividend({ ...ownerPay, salary: '0' });
  assert.deepEqual([none.companyTax, none.taxable, none.ownerTax, none.cash], [50000, 200000, 9870, 140130]);
});

test('salary against dividends counts Division 293 tax and stops the super guarantee at the year’s base', () => {
  // Taxable income $566,500 and $32,499.60 of super guarantee exceed $250,000 by more than the
  // contributions, so Division 293 taxes all $32,499.60 at 15%: $4,874.94 (section 293-20).
  const r = calculations.salaryDividend({ ...ownerPay, profit: '600000', salary: '270830' });
  assert.deepEqual([r.superGuarantee, r.division293, r.superTax], [32499.6, 4874.94, 9749.88]);
  assert.equal(calculations.salaryDividend({ ...ownerPay, profit: '600000', salary: '300000' }).superGuarantee, 32499.6);
  // 2025-26: 4 quarters of $62,500 is the base; above it a salary adds no super guarantee.
  assert.equal(calculations.salaryDividend({ ...ownerPay, year: '2025-26', profit: '400000', salary: '260000' }).superGuarantee, 30000);
  assert.equal(calculations.salaryDividend({ ...ownerPay, year: '2024-25', salary: '100000' }).superGuarantee, 11500);
});

test('salary against dividends finds a best split no worse than all salary, all dividends or the split entered', () => {
  for (const [year, profit, baseRate, other] of [['2026-27', '30000', true, '0'], ['2025-26', '24000', true, '0'],
    ['2021-22', '41000', false, '0'], ['2024-25', '38000', true, '12000'], ['2026-27', '900000', false, '50000']]) {
    for (const salary of ['0', '5000', '20000']) {
      const r = calculations.salaryDividend({ year, profit, baseRate, salary, other });
      for (const kept of [r.allSalary, r.allDividends, r.kept]) assert.ok(r.bestKept >= kept - 1, `${year} ${profit} ${salary}`);
      assert.equal(calculations.salaryDividend({ year, profit, baseRate, salary: String(r.bestSalary), other }).kept, r.bestKept);
    }
  }
});

test('salary against dividends refuses what it does not cover', () => {
  assert.throws(() => calculations.salaryDividend({ ...ownerPay, year: '2020-21' }), { message: 'Choose an income year from 2021-22 to 2026-27.' });
  assert.throws(() => calculations.salaryDividend({ ...ownerPay, baseRate: 'yes' }), { message: 'Say whether the company is a base rate entity.' });
  assert.throws(() => calculations.salaryDividend({ ...ownerPay, salary: '178571.44' }),
    { message: 'Enter a salary of no more than $178,571.43: the profit also pays its super guarantee.' });
  assert.throws(() => calculations.salaryDividend({ ...ownerPay, other: '-1' }), { message: 'Enter an amount between 0 and 1000000000.' });
});

test('the salary against dividends page offers each year the engine covers and opens on its example', () => {
  const years = [...salaryDividendHtml.matchAll(/name="year" value="([^"]+)"/g)].map(([, year]) => year);
  assert.deepEqual(years, SALARY_DIVIDEND_YEARS);
  assert.deepEqual(SALARY_DIVIDEND_YEARS, ['2026-27', '2025-26', '2024-25', '2023-24', '2022-23', '2021-22']);
  const example = salaryDividendHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const result = calculations.salaryDividendResult(ownerPay, aud);
  assert.equal(result.inputs, example[1]);
  assert.equal(result.rows.map((row) => row.join('|')).join(';'), example[2]);
  assert.equal(String(result.principal), example[3]);
  assert.equal(result.note, example[4]);
  for (const cited of ['(last updated 17 April 2026), read 19 November 2026', '(last updated 4 September 2026), read 19 November 2026',
    'last updated 24 August 2026, read 19 November 2026', 'paragraph 26(1)(a) of the Income Tax Rates Act 1986, read 19 November 2026']) {
    assert.ok(salaryDividendHtml.includes(cited), cited);
  }
});

test('salary against dividends charges the owner only the extra tax over other income, and rounds the credit down', () => {
  // $40,000 of other income alone: 15% of $21,800 = $3,270, less the $575 low income tax offset,
  // plus the $800 levy = $3,495. With the $37,500 dividend and $12,500 credit, taxable income is
  // $90,000: $4,020 + 30% of $45,000 = $17,520 and the $1,800 levy, less the credit, $6,820; the
  // extra tax is $6,820 - $3,495 = $3,325.
  const other = calculations.salaryDividend({ ...ownerPay, profit: '50000', salary: '0', other: '40000' });
  assert.deepEqual([other.taxable, other.ownerTax, other.cash], [90000, 3325, 34175]);
  // At 30%, $100,000.01 leaves a $70,000.01 dividend: 3/7 of it is $30,000.0043, so $30,000.00.
  const odd = calculations.salaryDividend({ ...ownerPay, profit: '100000.01', baseRate: false, salary: '0' });
  assert.deepEqual([odd.companyTax, odd.dividend, odd.credit], [30000, 70000.01, 30000]);
});

// Sole trader against company: how each call and result reads, how the form passes its fields, and the
// page's example worked by hand. 2026-27, $150,000 of profit. As a sole trader: tax $4,020 + 30% of
// $90,000 + 37% of $15,000 = $36,570, no low income tax offset, the offset 16% of $36,570 capped at
// $1,000, and the $3,000 levy: $38,570. Through a base rate entity paying $60,000 of salary: super
// guarantee $7,200, company tax 25% of $82,800 = $20,700, a $40,000 dividend with a $13,333.33
// credit, $22,100 retained. Tax on the salary less the $1,000 standard deduction, $59,000: $8,220
// less the $115 low income tax offset plus the $1,180 levy = $9,285. Taxable income $112,333: $24,219.90
// and the $2,246.66 levy, less $9,285 and the credit = $3,848.23 of top-up. Super tax 15% of $7,200 =
// $1,080. Company total $20,700 + $9,285 + $3,848.23 + $1,080 = $34,913.23, $3,656.77 less.
const { SOLE_TRADER_COMPANY_YEARS } = await import('../assets/sole-trader-company.mjs');
const soleTraderCompanyHtml = calculatorInclude('sole-trader-company');
const structures = { year: '2026-27', profit: '150000', takenOut: '100000', salary: '60000', baseRate: true, offset: true };
Object.assign(INPUTS, {
  soleTraderCompany: (s) => `${s.year}, profit ${dollars(Number(s.profit))}, taken out ${dollars(Number(s.takenOut))}, salary `
    + `${dollars(Number(s.salary))}, ${s.baseRate ? '25%' : '30%'} company, ${s.offset ? 'with' : 'without'} the offset`,
});
Object.assign(FORM_CALLS, {
  soleTraderCompany: (f) => [{ year: f.year, profit: f.profit, takenOut: f['taken-out'], salary: f.salary,
    baseRate: f['base-rate'] === 'yes', offset: f.offset === 'yes' }],
});
Object.assign(ENGINE_LABELS, {
  soleTraderCompany: { soleTotal: 'sole trader tax', smallBusinessOffset: 'small business offset', companyTax: 'company tax',
    credit: 'franking credit', retained: 'kept in the company', salaryTax: 'owner’s salary tax', superTax: 'super tax',
    companyTotal: 'company structure tax',
    topUp: (v) => (v < 0 ? `refund on the dividend ${dollars(-v)}` : `top-up tax ${dollars(v)}`),
    difference: (v) => (v === 0 ? 'totals equal' : v < 0 ? `company less by ${dollars(-v)}` : `company more by ${dollars(v)}`) },
});

test('sole trader against company works the page’s example as by hand', () => {
  const r = calculations.soleTraderCompany(structures);
  assert.deepEqual([r.soleTaxable, r.soleTax, r.soleOffsets, r.smallBusinessOffset, r.soleMedicare, r.soleTotal, r.soleKept],
    [150000, 36570, 0, 1000, 3000, 38570, 111430]);
  assert.deepEqual([r.companyRate, r.superGuarantee, r.companyTaxable, r.companyTax, r.dividend, r.credit, r.retained,
    r.ownerTaxable, r.salaryTax, r.topUp, r.superTax, r.division293, r.companyTotal, r.cash, r.superKept, r.difference],
  [25, 7200, 82800, 20700, 40000, 13333.33, 22100, 112333, 9285, 3848.23, 1080, 0, 34913.23, 86866.77, 6120, -3656.77]);
  assert.deepEqual([r.largestSalary, r.largestTakenOut], [133928.57, 122100]);
});

test('sole trader against company taxes the sole trader on the whole profit, whatever is taken out', () => {
  for (const takenOut of ['60000', '100000', '122100']) {
    assert.equal(calculations.soleTraderCompany({ ...structures, takenOut }).soleTotal, 38570);
  }
  // Without the offset the sole trader pays the $1,000 back.
  assert.equal(calculations.soleTraderCompany({ ...structures, offset: false }).soleTotal, 39570);
  // Every dollar paid out and franked at the company's own rate with no salary and no offset: the
  // credit hands back the company tax, so the 2 totals are equal.
  const paidOut = calculations.soleTraderCompany({ year: '2021-22', profit: '90000', takenOut: '63000', salary: '0',
    baseRate: false, offset: false });
  assert.equal(paidOut.difference, 0);
});

test('sole trader against company refuses what it does not cover', () => {
  assert.throws(() => calculations.soleTraderCompany({ ...structures, year: '2020-21' }),
    { message: 'Choose an income year from 2021-22 to 2026-27.' });
  assert.throws(() => calculations.soleTraderCompany({ ...structures, baseRate: 'yes' }),
    { message: 'Say whether the company is a base rate entity.' });
  assert.throws(() => calculations.soleTraderCompany({ ...structures, offset: 'yes' }),
    { message: 'Say whether the business qualifies for the small business income tax offset.' });
  assert.throws(() => calculations.soleTraderCompany({ ...structures, salary: '133928.58', takenOut: '133928.58' }),
    { message: 'Enter a salary of no more than $133,928.57: the profit also pays its super guarantee.' });
  assert.throws(() => calculations.soleTraderCompany({ ...structures, takenOut: '59999.99' }),
    { message: 'Enter an amount taken out of at least the salary: the rest is the dividend.' });
  assert.throws(() => calculations.soleTraderCompany({ ...structures, takenOut: '122100.01' }),
    { message: 'Enter an amount taken out of no more than $122,100.00: the salary and the profit left after company tax.' });
  assert.throws(() => calculations.soleTraderCompany({ ...structures, profit: '-1' }), { message: 'Enter an amount between 0 and 1000000000.' });
});

test('the sole trader against company page offers each year the engine covers and opens on its example', () => {
  const years = [...soleTraderCompanyHtml.matchAll(/name="year" value="([^"]+)"/g)].map(([, year]) => year);
  assert.deepEqual(years, SOLE_TRADER_COMPANY_YEARS);
  const example = soleTraderCompanyHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const result = calculations.soleTraderCompanyResult(structures, aud);
  assert.equal(result.inputs, example[1]);
  assert.equal(result.rows.map((row) => row.join('|')).join(';'), example[2]);
  assert.equal(String(result.principal), example[3]);
  assert.equal(result.note, example[4]);
  for (const leftOut of ['personal services income', 'Division 7A', 'small business CGT concessions', 'state taxes',
    'the cost of running a company']) {
    assert.ok(soleTraderCompanyHtml.includes(leftOut), leftOut);
  }
  for (const cited of ['328-360', '328-357', '(last updated 7 May 2025, read 26 November 2026)',
    '(last updated 4 September 2026), read 26 November 2026']) {
    assert.ok(soleTraderCompanyHtml.includes(cited), cited);
  }
});

// The AASB 16 lease page: how its call and results read.
const leaseHtml = calculatorInclude('lease');
const LEASE_EXTRAS = [['residual', 'residual'], ['prepaid', 'paid before commencement'], ['incentives', 'incentives'],
  ['direct', 'initial direct costs'], ['restoration', 'restoration']];
Object.assign(INPUTS, {
  lease: (t) => [`${t.payments} ${t.frequency} payments of ${dollars(Number(t.payment))}${t.timing === 'advance' ? ' in advance' : ''}`,
    `${t.rate}% a year`, ...LEASE_EXTRAS.filter(([k]) => Number(t[k]) !== 0).map(([k, w]) => `${w} ${dollars(Number(t[k]))}`), `from ${t.start}`,
    t.ownership === 'yes' ? `ownership transfers${t.life ? `, useful life ${t.life} months` : ''}` : t.life ? `useful life ${t.life} months` : '']
    .filter(Boolean).join(', '),
});
Object.assign(FORM_CALLS, {
  lease: (f) => [{ payment: f.payment, payments: f.payments, frequency: f.frequency, timing: f.timing, rate: f.rate, start: f.start,
    residual: f.residual, prepaid: f.prepaid, incentives: f.incentives, direct: f.direct, restoration: f.restoration,
    ownership: f.ownership, life: f.life }],
});
Object.assign(ENGINE_LABELS, {
  lease: { liability: 'lease liability', cost: 'right-of-use asset', shortTerm: (v) => (v ? 'short term' : 'not short term') },
});
const LEASE_TERMS = FORM_CALLS.lease(formDefaults(leaseHtml))[0];
const leaseOf = (changes = {}) => calculations.lease({ ...LEASE_TERMS, ...changes });
const PURCHASE = { price: '50000', gst: 'credit', hpRate: '7.5', life: '8', method: 'diminishing-value', taxRate: '25', car: 'no' };
const compare = (terms = {}, purchase = {}) => calculations.leaseComparison({ ...LEASE_TERMS, ...terms }, { ...PURCHASE, ...purchase });
// A calculation the test expects to work: a refusal fails the assertion, not the test run.
const worked = (run) => {
  let result;
  assert.doesNotThrow(() => { result = run(); });
  return result;
};

test('the lease page opens on the result its calculation gives for the form’s inputs', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const example = leaseHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const fields = formDefaults(leaseHtml);
  const result = calculations.leaseResult((name) => fields[name], aud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.deepEqual(Object.keys(result.tables), ['years', 'schedule', 'commencement', 'comparison']);
  assert.equal(calculations.leaseResult((name) => ({ ...fields, compare: 'no' })[name], aud).tables.comparison, undefined);
});

test('the lease engine reproduces IFRS 16 Example 13 to the currency unit, year by year', () => {
  // Illustrative Examples accompanying IFRS 16, Example 13 (IE5 as amended in 2020): CU50,000 a year
  // in advance for 10 years at 5%, initial direct costs CU20,000, an incentive CU5,000. The example
  // rounds each year to the whole CU; the engine rounds to the cent, so each figure is within 1 CU.
  const r = worked(() => leaseOf({ payment: '50000', payments: '10', frequency: 'annual', timing: 'advance', rate: '5', incentives: '5000', direct: '20000' }));
  assert.deepEqual([r.liability, r.cost], [355391.08, 420391.08]);
  const ie = [[17770, 373161, 378352], [16158, 339319, 336313], [14466, 303785, 294274], [12689, 266474, 252235],
    [10823, 227297, 210196], [8865, 186162, 168157]];
  ie.forEach(([interest, liability, asset], i) => {
    const year = r.years[i];
    for (const [got, want] of [[year.interest, interest], [year.liability, liability], [year.asset, asset], [year.depreciation, 42039]]) {
      assert.ok(Math.abs(got - want) <= 1, `${year.year}: ${got} against ${want}`);
    }
  });
  // Over the whole term the depreciation is the cost and the liability closes on nil.
  assert.equal(Math.round(r.years.reduce((sum, year) => sum + year.depreciation * 100, 0)), 42039108);
  assert.equal(r.years.at(-1).liability, 0);
});

test('a residual on a lease paid in advance falls a period after the last payment', () => {
  // Paid monthly in advance from 1 July 2026, the 60th payment falls on 1 June 2031 and the residual at the end of the term.
  const r = worked(() => leaseOf({ timing: 'advance', residual: '10000' }));
  assert.deepEqual(r.rows.slice(-2).map(({ date, payment }) => [date, payment]), [['2031-06-01', 1000], ['2031-07-01', 10000]]);
  assert.equal(r.end, '2031-07-01');
});

test('a residual value guarantee above the payments’ present value is measured, not refused', () => {
  // AASB 16 paragraph 27(c) includes the amount expected to be payable under a residual value
  // guarantee and sets no limit on it. 12 monthly payments of $100 in arrears at 6% and a $50,000
  // guarantee: $1,161.89 of payments and $47,095.27 of residual, $48,257.16 as australian-accounting's
  // lessee-lease command gives it; the last row pays the guarantee and closes the liability on nil.
  const r = worked(() => leaseOf({ payment: '100', payments: '12', frequency: 'monthly', timing: 'arrears', rate: '6', residual: '50000' }));
  assert.equal(r.liability, 48257.16);
  assert.deepEqual([r.rows.at(-1).payment, r.rows.at(-1).closing, r.years.at(-1).liability], [50100, 0, 0]);
  assert.equal(Math.round(r.totalInterest * 100), 120000 + 5000000 - 4825716);
});

test('the lease engine depreciates over the useful life when ownership transfers or the life is shorter', () => {
  assert.equal(leaseOf().depreciationEnd, '2031-07-01');
  assert.equal(leaseOf({ residual: '5000', ownership: 'yes', life: '96' }).depreciationEnd, '2034-07-01');
  assert.equal(leaseOf({ life: '36' }).depreciationEnd, '2029-07-01');
  // A longer life without ownership transferring leaves the lease term as the period.
  assert.equal(leaseOf({ life: '96' }).depreciationEnd, '2031-07-01');
  assert.equal(leaseOf({ payment: '2000', payments: '12', rate: '6' }).shortTerm, true);
  assert.equal(leaseOf({ payment: '2000', payments: '12', rate: '6', residual: '100', ownership: 'yes', life: '60' }).shortTerm, false);
  // Appendix A excludes only a lease with a purchase option: a residual value guarantee alone leaves it short-term.
  assert.equal(leaseOf({ payment: '2000', payments: '12', rate: '6', residual: '100' }).shortTerm, true);
  assert.equal(leaseOf({ payments: '13' }).shortTerm, false);
  for (const [changes, message] of [[{ payments: '0' }, 'Enter a whole number between 1 and 600.'], [{ life: '1.5' }, 'Enter a whole number between 1 and 600.'],
    [{ ownership: 'maybe' }, 'Choose whether ownership transfers or a purchase option is reasonably certain.']]) {
    assert.throws(() => leaseOf(changes), { message }, JSON.stringify(changes));
  }
});

test('the lease comparison times each GST credit as the ATO’s hire purchase and leasing guidance does', () => {
  // ATO, GST and hire purchase and leasing: a $220 monthly lease payment carries a $20 credit in the
  // period it is paid; a hire purchase entered into after 1 July 2012 gives one-eleventh of all its
  // payments as a credit in the period of the first payment.
  const melinda = worked(() => compare({ payment: '200', payments: '36' }, { price: '6000' }));
  // Paid monthly in arrears from 1 July 2026: 11 payments in 2026-27 and the 36th on 1 July 2029.
  assert.deepEqual(melinda.lease.years.map((y) => y.credits), [220, 240, 240, 20]);
  assert.deepEqual(melinda.lease.years.map((y) => y.cash), [2420, 2640, 2640, 220]);
  const c = worked(() => compare());
  assert.equal(c.hirePurchase.years[0].credits, Math.round(c.hirePurchase.cash * 100 / 11) / 100);
  assert.ok(c.hirePurchase.years.slice(1).every((y) => y.credits === 0));
  assert.deepEqual([c.buy.years[0].cash, c.buy.years[0].credits], [55000, 5000]);
  assert.deepEqual([c.lease.net, c.hirePurchase.net, c.buy.net], [45000, 47306.02, 39720.66]);
  // Section 27-5: a claimed credit is not deductible, so the lease deducts the GST-exclusive payments.
  assert.equal(c.lease.deductions, 60000);
  // Without a credit, the GST paid is part of each deduction; with no GST charged, nothing is added.
  const noCredit = compare({}, { gst: 'no-credit' });
  assert.deepEqual([noCredit.lease.credits, noCredit.lease.deductions, noCredit.buy.cash], [0, 66000, 55000]);
  const none = compare({}, { gst: 'none' });
  assert.deepEqual([none.lease.cash, none.lease.credits, none.buy.cash], [60000, 0, 50000]);
  // Every income year from commencement to the last payment is shown, so a payment on 1 July 2031 counts.
  assert.equal(c.lastYear, '2031-32');
  assert.equal(c.lease.years.reduce((sum, y) => sum + y.cash * 100, 0), 6600000);
});

test('the lease comparison refuses a car above the car limit and inputs it cannot read', () => {
  assert.throws(() => compare({}, { car: 'yes' }), /Division 242/);
  for (const [purchase, message] of [[{ car: '' }, 'Choose whether the asset is a car above the car limit.'], [{ gst: 'some' }, 'Choose how GST applies.'],
    [{ method: 'straight' }, 'Choose prime cost or diminishing value.']]) {
    assert.throws(() => compare({}, purchase), { message }, JSON.stringify(purchase));
  }
  for (const purchase of [{ price: '-1' }, { price: '' }, { taxRate: '100.01' }, { hpRate: 'abc' }, { life: '0' }]) {
    assert.throws(() => compare({}, purchase), Error, JSON.stringify(purchase));
  }
});

// The workers compensation premium page: how each call and result reads, each scheme's published
// examples and the edges of its method.
const wcHtml = readFileSync(new URL('../_includes/calculators/workers-compensation.html', import.meta.url), 'utf8');
Object.assign(INPUTS, { workersCompensation: (x) => [`${PLACES[x.place]}, wages ${dollars(Number(x.wages))} at ${x.rate}%`,
  x.apprentice !== '0' && `apprentice wages ${dollars(Number(x.apprentice))}`,
  x.place === 'AU-NSW' && `dust diseases ${x.dust}%, reward ${x.reward}%`,
  x.place === 'AU-VIC' && `${x.vicEmployer} employer, ${x.days} days${x.buyout === 'yes' ? ', excess bought out' : ''}`,
  x.place === 'AU-QLD' && `policy from ${x.qldStart}`,
  x.place === 'AU-SA' && (x.firstYear === 'yes' ? 'first full year' : `claims ${dollars(Number(x.claims))}`),
  x.group === 'yes' && 'a member of a group',
  x.actual !== '' && `actual wages ${dollars(Number(x.actual))}`].filter(Boolean).join(', ') });
Object.assign(FORM_CALLS, { workersCompensation: (f) => [{ place: f.jurisdiction, wages: f.wages, rate: f.rate, apprentice: f.apprentice,
  actual: f.actual, group: f.group, dust: f.dust, reward: f.reward, vicEmployer: f['vic-employer'], days: f.days, buyout: f.buyout,
  qldStart: f['qld-start'], firstYear: f['first-year'], claims: f.claims }] });
Object.assign(ENGINE_LABELS, { workersCompensation: { premium: 'premium before GST', total: 'payable', actualTotal: 'payable on actual wages',
  adjustment: 'adjustment' } });
const wc = (change) => calculations.workersCompensation({ place: 'AU-NT', wages: '400000', rate: '3.5', apprentice: '0', actual: '', group: 'no',
  dust: '0', reward: '0', vicEmployer: 'new', days: '365', buyout: 'no', qldStart: 'q1', firstYear: 'no', claims: '0', ...change });
// A refusal where a result is due fails as an assertion, so the mutation check counts it as caught.
const ok = (change) => {
  try {
    return wc(change);
  } catch (error) {
    return assert.fail(`${JSON.stringify(change)} was refused: ${error.message}`);
  }
};

test('the workers compensation page opens on the result its calculation gives, names every scheme and cites each source with the date read', () => {
  const example = wcHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
  const fields = formDefaults(wcHtml);
  const result = calculations.workersCompensationResult((name) => fields[name], aud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  const radios = [...wcHtml.matchAll(/name="jurisdiction" value="([^"]+)"(?: checked)? \/> ([^<]+)</g)].map(([, code, name]) => [code, name]);
  assert.deepEqual(radios, Object.entries(calculations.WC_SCHEMES).map(([code, { name }]) => [code, name]));
  for (const cited of ['Guidelines 2026</a>, for policies issued or renewed from 4 pm on 30 June 2026, read 19 November 2026',
    '(updated 9 November 2026)', 'and the values WorkSafe set in Gazette S 284 of 2 June 2026, both read 19 November 2026',
    '(Queensland Government Gazette No. 43, 26 June 2026), read 19 November 2026', '(reprint current from 22 October 2026), read 19 November 2026',
    'Your premium explained</a>, read 19 November 2026', '(last updated 21 March 2025), read 19 November 2026',
    'suggested reasonable premium rates for 2026/27, each read 19 November 2026']) {
    assert.ok(wcHtml.includes(cited), cited);
  }
});

test('workers compensation matches each scheme’s published worked figures', () => {
  // NT WorkSafe's bulletin: $400,000 × 3.50% = $14,000 + $1,400 GST; $500,000 actual gives $19,250, $3,850 more.
  assert.deepEqual(['total', 'actualTotal', 'adjustment'].map((k) => ok({ actual: '500000' })[k]), [15400, 19250, 3850]);
  // ReturnToWorkSA's 3 examples, before GST and the WHS fee.
  for (const [wages, rate, claims, premium] of [['450000', '2', '0', 8550], ['450000', '2', '2500', 9900], ['1000000', '6', '5000', 56000]]) {
    assert.equal(ok({ place: 'AU-SA', wages, rate, claims }).premium, premium, `${wages} ${claims}`);
  }
  // icare's Rob's Restaurant: $1,200,000 at 2.250% is an APP of $27,000; the 7.5% reward takes $2,025 off.
  const rob = ok({ place: 'AU-NSW', wages: '1200000', rate: '2.25', reward: '7.5' });
  assert.deepEqual([rob.lines[0][1], rob.lines[1][1], rob.premium], [2700000n, -202500n, 24975]);
});

test('workers compensation applies each scheme’s thresholds, rounding and minimums at their edges', () => {
  // SIRA Guidelines 2026 clause 6.7: a basic tariff premium that does not exceed $30,000 is a small employer's.
  assert.equal(ok({ place: 'AU-NSW', wages: '1000000', rate: '3' }).premium, 30000);
  assert.throws(() => wc({ place: 'AU-NSW', wages: '1000000.17', rate: '3' }), /\$30,000\.01 is more than \$30,000/);
  // icare's $240 minimum: $12,000 at 2% is exactly $240 and stands; a cent of premium less is refused.
  assert.equal(ok({ place: 'AU-NSW', wages: '12000', rate: '2' }).premium, 240);
  assert.throws(() => wc({ place: 'AU-NSW', wages: '11999.5', rate: '2' }), /\$239\.99 is below icare’s minimum premium of \$240/);
  // NSW: the dust diseases rate already includes GST; an apprentice incentive is refused, as icare does not
  // say whether it comes off before or after GST.
  const nsw = ok({ place: 'AU-NSW', wages: '500000', rate: '2', dust: '0.044' });
  assert.deepEqual([nsw.premium, nsw.gst, nsw.total], [10000, 1000, 11220]);
  // ReturnToWorkSA's discount bands: 5% under $10,000 up to 30% at $1,000,000, each from its lower bound.
  for (const [base, band] of [['9999.99', 5], ['10000', 10], ['49999.99', 10], ['50000', 15], ['99999.99', 15], ['100000', 20],
    ['499999.99', 20], ['500000', 25], ['999999.99', 25], ['1000000', 30]]) {
    const { lines } = ok({ place: 'AU-SA', wages: String(Number(base) * 50), rate: '2' });
    assert.equal(lines[1][0], `Less discount at ${band}% for a base premium in its band`, base);
  }
  // Claims costs are capped at 3 × D × BP, $1,350 on a $9,000 base premium; the premium rounds down to the dollar.
  assert.equal(ok({ place: 'AU-SA', wages: '450000', rate: '2', claims: '1350' }).premium, 9900);
  assert.equal(ok({ place: 'AU-SA', wages: '450000', rate: '2', claims: '1349.99' }).premium, 9899);
  assert.equal(ok({ place: 'AU-SA', wages: '1000', rate: '2' }).premium, 200);
  assert.equal(ok({ place: 'AU-SA', wages: '450000', rate: '2', firstYear: 'yes', claims: 'not read' }).premium, 9000);
  // Premiums Order (No. 34) clauses 9 and 11: 2% of $150,000 less 2% of $15,500; the $400 minimum below that.
  assert.equal(ok({ place: 'AU-VIC', wages: '150000', rate: '2' }).premium, 2690);
  assert.equal(ok({ place: 'AU-VIC', wages: '150000', rate: '2', days: '73' }).premium, 2938);
  // Clause 6(4): the deductible of $84.931507 is $84.93 before it comes off, so $2,915.07, not $2,915.06.
  assert.equal(ok({ place: 'AU-VIC', wages: '150000', rate: '2', days: '100' }).premium, 2915.07);
  assert.equal(ok({ place: 'AU-VIC', wages: '35499', rate: '2' }).premium, 400);
  assert.equal(ok({ place: 'AU-VIC', wages: '35501', rate: '2' }).premium, 400.02);
  // Clause 6(6): remuneration to the nearest dollar.
  assert.equal(ok({ place: 'AU-VIC', wages: '150000.49', rate: '2' }).premium, 2690);
  assert.equal(ok({ place: 'AU-VIC', wages: '150000.50', rate: '2' }).premium, 2690.02);
  // Clause 10: the buy-out is 0.1 of the WorkCover premium.
  assert.equal(ok({ place: 'AU-VIC', wages: '150000', rate: '2', buyout: 'yes' }).premium, 2959);
  // Queensland: 5% duty on the premium and its GST (DA356.1), and section 4.1's minimums by quarter, including both.
  const qld = ok({ place: 'AU-QLD', wages: '500000', rate: '1.343' });
  assert.deepEqual([qld.premium, qld.gst, qld.duty, qld.total], [6715, 671.5, 369.33, 7755.83]);
  for (const [qldStart, minimum] of [['q1', 200], ['q2', 150], ['q3', 100], ['q4', 50]]) {
    assert.equal(ok({ place: 'AU-QLD', wages: '1000', rate: '1.343', qldStart }).total, minimum, qldStart);
  }
  // A premium of $181.31 is under $200 alone, but $209.41 with GST and duty, so no minimum applies.
  assert.equal(ok({ place: 'AU-QLD', wages: '13500', rate: '1.343' }).total, 209.41);
});

test('workers compensation tests the exact NSW premium, takes Victoria’s N ÷ 365 to 6 places and refuses an SA band gap', () => {
  // icare: the APP is wages × the WIC rate, unrounded at the $30,000 test. $1,000,000.01 at 3% is $30,000.0003.
  assert.throws(() => wc({ place: 'AU-NSW', wages: '1000000.01', rate: '3' }),
    { message: /^The average performance premium \(wages × WIC rate, before rounding to \$30,000\.00\) is more than \$30,000/ });
  assert.throws(() => wc({ place: 'AU-NSW', wages: '1000000', rate: '3', actual: '1000000.01' }), { message: /^On the actual wages, the average performance premium/ });
  // Premiums Order (No. 34) clause 6(1): 1 ÷ 365 is 0.002740 to 6 places, so 7.123% × $15,500 × 0.002740 is a
  // deductible of $3.03 (the exact fraction gives $3.02), a WorkCover premium of $10,681.47 and $11,749.62 with GST.
  const vic = ok({ place: 'AU-VIC', wages: '150000', rate: '7.123', days: '1' });
  assert.deepEqual([vic.lines[1][1], vic.premium, vic.gst, vic.total], [-303n, 10681.47, 1068.15, 11749.62]);
  // ReturnToWorkSA: its table's 'under $10k' and its calculator's $9,999.99 disagree only on a base premium between them.
  for (const [wages, edge] of [['499999.75', '$9,999.99 and below $10,000.00'], ['2499999.75', '$49,999.99 and below $50,000.00']]) {
    assert.throws(() => wc({ place: 'AU-SA', wages, rate: '2' }), (error) => error.message.startsWith(`The base premium is above ${edge}:`), wages);
  }
  assert.equal(ok({ place: 'AU-SA', wages: '499999.75', rate: '2', firstYear: 'yes' }).premium, 9999);
});

test('workers compensation refuses what only the insurer decides and malformed input instead of guessing', () => {
  const rate = 'Enter the rate as a percentage from 0.0001% to 100%, to no more than 4 decimal places.';
  for (const [change, message] of [[{ place: 'AU-CTH' }, 'Choose the state or territory whose scheme insures the workers.'],
    [{ group: 'maybe' }, 'Choose whether the employer is a member of a group.'],
    [{ place: 'AU-VIC', vicEmployer: 'other' }, /performance-rated premium/],
    [{ place: 'AU-QLD', qldStart: 'existing' }, /simplified or experience-based model/],
    [{ place: 'AU-SA', group: 'yes' }, /group’s wages or premiums together/],
    [{ place: 'AU-QLD', apprentice: '400000.01' }, 'Apprentice wages are part of the wages: enter no more than the wages.'],
    [{ place: 'AU-NSW', apprentice: '0.01' }, /Error: icare discounts the apprentice incentive ‘after premium payable is calculated’/],
    [{ place: 'AU-QLD', actual: '400000' }, /Error: WorkCover Queensland Notice \(No\. 1\) of 2026 sets no year-end adjustment/],
    [{ place: 'AU-VIC', wages: '0.49' }, /Error: The remuneration rounds to \$0, and clause 11’s deductible divides by it/],
    [{ place: 'AU-WA', apprentice: '1' }, 'There is no apprentice deduction for Western Australia here: enter 0 apprentice wages.'],
    [{ rate: '0' }, rate], [{ rate: '1.00001' }, rate], [{ rate: '' }, rate],
    [{ wages: '' }, 'Enter the estimated wages in dollars and cents, from $0 to $10,000,000,000.'],
    [{ actual: '-1' }, 'Enter the actual wages in dollars and cents, from $0 to $10,000,000,000.'],
    [{ place: 'AU-NSW', dust: '' }, 'Enter the dust diseases rate as a percentage from 0% to 10%, to no more than 4 decimal places.'],
    [{ place: 'AU-VIC', days: '366' }, 'Enter the days in 2026-27 the employer is registered, from 1 to 365.'],
    [{ place: 'AU-SA', claims: '' }, 'Enter the claims costs in dollars and cents, from $0 to $10,000,000,000.'],
    [{ place: 'AU-NSW', wages: '1000000', rate: '2', actual: '1600000' }, /Error: On the actual wages, the average performance premium of \$32,000\.00/]]) {
    assert.throws(() => wc(change), message instanceof RegExp ? message : { message }, JSON.stringify(change));
  }
  // 50 cents of Victorian remuneration rounds to $1 (clause 6(6)), so clause 11 divides and the $400 minimum applies.
  assert.equal(wc({ place: 'AU-VIC', wages: '0.5' }).premium, 400);
  // A group does not change a privately set rate × wages, and only the chosen scheme's own answers are read.
  assert.equal(wc({ group: 'yes' }).total, 15400);
  assert.equal(wc({ dust: 'x', days: 'x', claims: 'x', vicEmployer: 'x', qldStart: 'x', firstYear: 'x' }).total, 15400);
});

// ATO Key superannuation rates and thresholds, Table 21, read 19 November 2026: Norfolk Island's
// transitional rate is 11% for 2026-27 and 7% to 10% for 2022-23 to 2025-26.
test('the SGC page refuses Norfolk Island salary or wages under either law rather than apply the general rate', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const fields = formDefaults(sgcHtml);
  assert.equal(fields['norfolk-island'], 'no');
  for (const regime of ['payday', 'quarter']) {
    assert.throws(() => calculations.sgcPaydayResult((name) => ({ ...fields, regime, 'norfolk-island': 'yes' })[name], aud),
      { message: 'Norfolk Island salary or wages have a lower transitional super guarantee rate (7% to 10% for 2022-23 to '
        + '2025-26, 11% for 2026-27), which this calculator does not apply.' }, regime);
    assert.throws(() => calculations.sgcPaydayResult((name) => ({ ...fields, regime, 'norfolk-island': undefined })[name], aud),
      { message: 'Say whether any of the pay is Norfolk Island salary or wages.' }, regime);
  }
  assert.ok(sgcHtml.includes('(Table 21, read 19 November 2026)'));
});

// The borrowing expenses page: how each call and result reads, section 25-25 against the ATO's
// and the command's cases, the accounting column against an independent effective rate, and the
// command it ports, run on the same cases.
const borrowHtml = readFileSync(new URL('../_includes/calculators/borrowing-expenses.html', import.meta.url), 'utf8');
const borrowAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
Object.assign(INPUTS, { borrowingSchedule: (x) => calculations.borrowingInputsText(x, borrowAud) });
Object.assign(FORM_CALLS, { borrowingSchedule: (f) => [calculations.borrowingFormInput((name) => f[name] ?? '')] });
Object.assign(ENGINE_LABELS, { borrowingSchedule: { borrowingExpenses: 'borrowing expenses', maximumDeduction: 'maximum deduction', deduction: 'deduction',
  remainingAfterYear: 'unapportioned costs remaining' } });
const borrowLoan = (over = {}) => ({ borrowing_expenses: '1600.00', loan_start: '2020-07-03', loan_term_end: '2045-07-02', repaid_on: null,
  income_use: '1', section_26_50_applies: false, ...over });
const borrowRows = (r, n) => r.loans[n - 1].rows.map((row) => [row.income_year, (Number(row.remaining) / 100).toFixed(2),
  (Number(row.maximum) / 100).toFixed(2), (Number(row.deduction) / 100).toFixed(2), row.days, row.left]);

test('a mixed-use loan shows remaining costs before apportionment', () => {
  const fields = { year: '2024-25', 'expenses-1': '1826.00', 'start-1': '2024-07-01', 'term-end-1': '2034-06-30',
    'repaid-1': '2026-03-31', 'use-1': '75', 'use-by-year-1': '2025-26 50' };
  const result = calculations.borrowingResult((name) => fields[name] ?? '', borrowAud);
  assert.deepEqual(result.rows.slice(2), [
    ['Unapportioned costs after 2024-25', '$1,461.00'],
    ['Section 25-25 amount for 2024-25', '$273.75'],
  ]);
  assert.deepEqual(result.tables.years[1], ['2025-26', '$1,461.00', '$730.50', '']);
  assert.match(result.note, /s 26-102.*ongoing costs of borrowing to acquire the land/);
  assert.doesNotMatch(result.note, /26-155/);
});

const borrowCode = (input) => {
  try {
    calculations.borrowingSchedule(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};

// The fuel tax credit page: how each call and result reads, the ATO's rates for each period, the
// small claimant methods and the command it ports, run on the same cases.
const ftcHtml = readFileSync(new URL('../_includes/calculators/fuel-tax-credits.html', import.meta.url), 'utf8');
const ftcAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
Object.assign(INPUTS, { fuelTaxCredits: (x) => calculations.fuelInputsText(x, ftcAud) });
Object.assign(FORM_CALLS, { fuelTaxCredits: (f) => [calculations.fuelFormInput((name) => f[name] ?? '')] });
Object.assign(ENGINE_LABELS, { fuelTaxCredits: { total: 'fuel tax credits', label7d: (v) => `label 7D ${dollars(v)}` } });
const ftcLine = (fuel, use, acquired, quantity) => ({ fuel, use, acquired, quantity });
const ftc = (year, lines, more = {}) => calculations.fuelTaxCredits({ year, lines, ...more });
const ftcCode = (input) => {
  try {
    calculations.fuelTaxCredits(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};

test('the borrowing expenses page opens on the result its calculation gives, and dates its sources', () => {
  const example = borrowHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(borrowHtml);
  const result = calculations.borrowingResult((name) => fields[name] ?? '', borrowAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  for (const cited of ['section 25-25</a> of the Income Tax Assessment Act 1997 at the ATO’s legal database, read 19 November 2026',
    '(last updated 22 May 2026), read 19 November 2026', 'section 26-155</a>, read 19 November 2026',
    '/aasb-9-feb-2025">compilation 6</a> covers periods beginning from January to June 2026',
    '/aasb-9-feb-2025-0">Compilation 7</a>, checked on 20 November 2026, covers periods beginning from July to December 2026',
    'AASB’s list of versions and amendments</a> for your reporting period',
    '/aasb-123-mar-2020">AASB 123 Borrowing Costs</a> (compilation 2)']) {
    assert.ok(borrowHtml.includes(cited), cited);
  }
});

// The ATO's Peter and Fiona and Max, 'Borrowing expenses' (last updated 22 May 2026), read
// 19 November 2026, as the command's tests give each year.
test('borrowing expenses give every year of the ATO’s Peter and Fiona and Max by days', () => {
  const r = calculations.borrowingSchedule({ year: '2024-25', loans: [borrowLoan(),
    borrowLoan({ borrowing_expenses: '1670.00', loan_start: '2020-07-17', loan_term_end: '2040-07-16', income_use: '0.813397' })] });
  assert.deepEqual(borrowRows(r, 1), [['2020-21', '1600.00', '318.07', '318.07', 363, 1826], ['2021-22', '1281.93', '319.83', '319.83', 365, 1463],
    ['2022-23', '962.10', '319.82', '319.82', 365, 1098], ['2023-24', '642.28', '320.70', '320.70', 366, 733],
    ['2024-25', '321.58', '319.83', '319.83', 365, 367], ['2025-26', '1.75', '1.75', '1.75', 2, 2]]);
  assert.deepEqual(borrowRows(r, 2), [['2020-21', '1670.00', '319.18', '259.62', 349, 1826], ['2021-22', '1350.82', '333.82', '271.53', 365, 1477],
    ['2022-23', '1017.00', '333.82', '271.53', 365, 1112], ['2023-24', '683.18', '334.73', '272.27', 366, 747],
    ['2024-25', '348.45', '333.82', '271.53', 365, 381], ['2025-26', '14.63', '14.63', '11.90', 16, 16]]);
  assert.equal(r.loans[0].to, '2025-07-02');
});

test('a loan’s period ends at its contract, a repayment or 5 years, and years from 2027-28 are flagged', () => {
  const ben = calculations.borrowingSchedule({ year: '2027-28', loans: [borrowLoan({ borrowing_expenses: '3600.00', loan_start: '2025-09-01',
    loan_term_end: '2029-08-31' })] });
  assert.deepEqual(ben.loans[0].rows.map((row) => [row.days, row.left, row.section_26_155, row.projected]),
    [[303, 1461, false, false], [365, 1158, false, false], [366, 793, true, false], [365, 427, true, true], [62, 62, true, true]]);
  assert.match(ben.warnings.join(' '), /s 26-155\(1\)/);
  assert.deepEqual(ben.schedule.map((row) => [row.income_year, row.section_26_155, row.projected]),
    [['2025-26', false, false], ['2026-27', false, false], ['2027-28', true, false], ['2028-29', true, true], ['2029-30', true, true]]);
  // Refinanced on 31 December 2025: loan 1 deducts what remains that year, loan 2 spreads over its own 5 years.
  const refinanced = calculations.borrowingSchedule({ year: '2025-26', loans: [borrowLoan({ borrowing_expenses: '1500.00', loan_start: '2024-09-01',
    loan_term_end: '2028-08-31', repaid_on: '2025-12-31' }), borrowLoan({ borrowing_expenses: '800.00', loan_start: '2025-12-31', loan_term_end: null, refinances: 1 })] });
  assert.deepEqual(borrowRows(refinanced, 1).at(-1), ['2025-26', '1188.91', '1188.91', '1188.91', 184, 184]);
  assert.deepEqual(borrowRows(refinanced, 2)[0], ['2025-26', '800.00', '79.74', '79.74', 182, 1826]);
  assert.equal(refinanced.loans[0].refinancedBy, 2);
  // A 29 February start: 5 years end on 28 February 2029.
  assert.equal(calculations.borrowingSchedule({ year: '2023-24', loans: [borrowLoan({ loan_start: '2024-02-29', loan_term_end: null })] }).loans[0].to, '2029-02-28');
});

test('the $100 rule counts every loan first drawn in the year and the other borrowing expenses', () => {
  const loans = [borrowLoan({ borrowing_expenses: '60.00', loan_start: '2025-08-01', loan_term_end: '2028-07-31' }),
    borrowLoan({ borrowing_expenses: '40.00', loan_start: '2026-02-01', loan_term_end: null })];
  const whole = calculations.borrowingSchedule({ year: '2025-26', loans });
  assert.deepEqual([whole.deduction, whole.loans[1].spread], [100, 'not spread: $100 or less (s 25-25(6))']);
  const spread = calculations.borrowingSchedule({ year: '2025-26', loans, other_borrowing_expenses: { '2025-26': '0.01' } });
  assert.equal(spread.loans[0].spread, 'spread over the period of the loan (s 25-25(4))');
  // Nil income use in the first year is not the $100 test's use: the expenses are still spread.
  assert.equal(calculations.borrowingSchedule({ year: '2025-26', loans: [{ ...loans[0], income_use: '0' }] }).loans[0].rows.length > 1, true);
});

test('borrowing expenses refuse what section 25-25 as read does not cover', () => {
  const at = (year, over) => borrowCode({ year, loans: [borrowLoan(over)] });
  assert.equal(at('2024-25', { loan_start: '2017-06-30' }), 'borrowing.loan_before_2017_18');
  assert.equal(at('2028-29', {}), 'period.unsupported');
  assert.equal(at('2019-20', { loan_start: '2020-07-03' }), 'borrowing.loan_starts_after_year');
  assert.equal(at('2024-25', { section_26_50_applies: true }), 'borrowing.s26_50_denied');
  assert.equal(at('2024-25', { income_use: '1.5' }), 'borrowing.income_use_invalid');
  assert.equal(at('2024-25', { borrowing_expenses: '12.345' }), 'input.amount_invalid');
  assert.equal(at('2024-25', { lender: 'bank' }), 'input.field_unknown');
});

// The effective interest rate and each year's amortisation, from an independent Decimal solve of
// the same monthly cash flows at 40 digits, 19 November 2026.
test('the accounting column amortises the costs at the effective interest rate and adds up to them', () => {
  const account = (loan, facts, year = '2026-27') => {
    const input = { year, loans: [loan], accounting: [{ annual_rate: '6', balloon_percent: '0', qualifying_asset: false, ...facts }] };
    return calculations.borrowingAccounting(input, calculations.borrowingSchedule(input))[0];
  };
  for (const [loan, facts, rate, firstYears] of [
    [borrowLoan(), { amount: '300000', payments: '300' }, '6.2274223332', [72.66, 74.44, 75.69]],
    [borrowLoan({ borrowing_expenses: '1500.00', loan_start: '2025-07-01', loan_term_end: '2030-06-30' }), { amount: '100000', payments: '60' },
      '6.8354893170', [495.76, 411.61, 314.39]],
    [borrowLoan({ borrowing_expenses: '1670.00', loan_start: '2020-07-17', loan_term_end: '2040-07-16' }), { amount: '209000', payments: '240' },
      '6.2732820936', [102.43, 108.05, 108.57]]]) {
    const a = account(loan, facts);
    assert.equal(a.effectiveAnnualRate.toFixed(10), rate);
    assert.deepEqual(a.years.slice(0, 3).map((y) => y.cost), firstYears);
    assert.equal(Math.round(a.years.reduce((s, y) => s + y.cost, 0) * 100), Math.round(Number(loan.borrowing_expenses) * 100));
    assert.equal(a.years.at(-1).unamortised, 0);
  }
  // Repaid early: what is left is written off in that year (AASB 9 para 3.3.3).
  const early = account(borrowLoan({ repaid_on: '2023-03-15' }), { amount: '300000', payments: '300' });
  assert.deepEqual([early.years.at(-1).first, early.years.at(-1).unamortised], [2022, 0]);
  assert.match(early.notes.join(' '), /written off in profit or loss \(para 3\.3\.3\)/);
  assert.match(account(borrowLoan(), { amount: '300000', payments: '300', qualifying_asset: true }).notes[0], /AASB 123 paras 8 and 17 to 25/);
});

test('a refinancing with the same lender takes the 10% test, and under 10% is refused', () => {
  const loans = (term) => [borrowLoan({ repaid_on: '2023-03-15' }), borrowLoan({ borrowing_expenses: '900.00', loan_start: '2023-03-15', loan_term_end: term, refinances: 1 })];
  // The $900 is all paid to the lender unless `fees` says otherwise (null: not given).
  const facts = (amount, rate, payments, lender, fees = '900') => [{ amount: '300000', annual_rate: '6', payments: '300', balloon_percent: '0', qualifying_asset: false },
    { amount, annual_rate: rate, payments, balloon_percent: '0', qualifying_asset: false, ...(lender === undefined ? {} : { same_lender: lender }),
      ...(fees === null ? {} : { lender_fees: fees }) }];
  const account = (term, accounting) => {
    const input = { year: '2024-25', loans: loans(term), accounting };
    return calculations.borrowingAccounting(input, calculations.borrowingSchedule(input));
  };
  const substantial = account('2048-03-14', facts('290000', '3', '300', true))[1];
  assert.ok(substantial.test.change >= 0.1);
  assert.deepEqual([substantial.years[0].first, substantial.years[0].cost, substantial.years.slice(1).every((y) => y.cost === 0)], [2022, 900, true]);
  assert.match(substantial.notes[0], /para B3\.3\.6A/);
  assert.match(account('2048-03-14', facts('290000', '5', '300', false))[1].notes[0], /another lender/);
  assert.throws(() => account('2042-07-02', facts('288000', '6', '232', true)), { code: 'accounting.modification_out_of_scope' });
  // Either side of 10%: 4.8% a year differs by 9.41% and is refused, 4.6% by 11.22% and is not.
  assert.throws(() => account('2048-03-14', facts('290000', '4.8', '300', true)), { message: /differ by 9\.41%, under 10%/ });
  assert.equal(account('2048-03-14', facts('290000', '4.6', '300', true))[1].test.change.toFixed(4), '0.1122');
  assert.throws(() => account('2048-03-14', facts('290000', '5', '300')), { code: 'input.flag_invalid' });
  // At 4.75%, $900 paid to the lender or on its behalf leaves the terms 9.86% apart.
  // The same amount paid to a broker for the borrower's own account leaves them 10.18% apart.
  assert.throws(() => account('2048-03-14', facts('290000', '4.75', '300', true)), { message: /differ by 9\.86%, under 10%/ });
  const change = (fees) => {
    try {
      return account('2048-03-14', facts('290000', '4.75', '300', true, fees))[1].test.change.toFixed(4);
    } catch (error) {
      return error.code;
    }
  };
  assert.deepEqual([change('0'), change('450')], ['0.1018', '0.1002']);
  const receiptFacts = facts('290000', '4.75', '300', true);
  receiptFacts[1].lender_fees_received = '500';
  const net = account('2048-03-14', receiptFacts)[1];
  assert.equal(net.test.change.toFixed(6), '0.100390');
  assert.deepEqual([net.years[0].cost, net.years[0].unamortised], [400, 0]);

  receiptFacts[1].lender_fees_received = '1200';
  const netReceipt = account('2048-03-14', receiptFacts)[1];
  assert.equal(netReceipt.test.change.toFixed(6), '0.102854');
  assert.deepEqual([netReceipt.years[0].cost, netReceipt.years[0].unamortised], [-300, 0]);
  for (const received of ['-1', '1.001', '1000000000000.01']) {
    receiptFacts[1].lender_fees_received = received;
    assert.throws(() => account('2048-03-14', receiptFacts), { code: 'input.amount_invalid' });
  }
  for (const fees of [null, '900.01']) {
    assert.throws(() => account('2048-03-14', facts('290000', '4.6', '300', true, fees)), { code: 'accounting.lender_fees_invalid' });
  }
});

test('the borrowing expenses form reads use by year and needs the loans in order', () => {
  const fields = formDefaults(borrowHtml);
  const input = (change) => calculations.borrowingFormInput((name) => {
    assert.ok(Object.hasOwn(fields, name), `No borrowing expenses form control named ${name}`);
    return ({ ...fields, ...change })[name] ?? '';
  });
  assert.deepEqual(input({ 'use-by-year-1': '2022-23 50, 2023-24 50, 2024-25 0, 2025-26 50' }).loans[0].income_use,
    { '2020-21': '1', '2021-22': '1', '2022-23': '0.5', '2023-24': '0.5', '2024-25': '0', '2025-26': '0.5' });
  assert.throws(() => input({ 'use-by-year-1': '2019-20 50' }), { message: 'Loan 1: 2019-20 is not an income year of the loan’s period.' });
  assert.throws(() => input({ 'expenses-2': '', 'expenses-3': '100' }), { message: 'Fill in loan 2 before loan 3.' });
  assert.equal(input({ accounting: 'yes' }).accounting.length, 2);
  assert.deepEqual(input({ accounting: 'yes', 'refinances-2': '1', 'lender-2': 'same', 'lender-fees-2': '500' }).accounting[1],
    { amount: '209000', annual_rate: '6', payments: '240', balloon_percent: '0', qualifying_asset: false, same_lender: true, lender_fees: '500' });
  const sameLender = { accounting: 'yes', 'refinances-2': '1', 'lender-2': 'same', 'lender-fees-2': '900', 'lender-fees-received-2': '500' };
  assert.equal(input(sameLender).accounting[1].lender_fees_received, '500');
  assert.equal(input({ ...sameLender, 'lender-2': 'other' }).accounting[1].lender_fees_received, undefined);
});

// The command this page ports, run on the same cases: see the fixture's engine line.
test('borrowing expenses agree with the australian-accounting command on every differential case', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./borrowing-expenses-engine-differential.json', import.meta.url), 'utf8'));
  assert.ok(cases.length > 200);
  const text = (cents) => (Number(cents) / 100).toFixed(2);
  for (const { source, call, amounts, loans, refused } of cases) {
    if (refused) {
      assert.equal(borrowCode(call), refused, source);
      continue;
    }
    const r = calculations.borrowingSchedule(call);
    assert.deepEqual({ borrowing_expenses: r.borrowingExpenses.toFixed(2), maximum_deduction: r.maximumDeduction.toFixed(2),
      deduction: r.deduction.toFixed(2), remaining_expenditure_after_year: r.remainingAfterYear.toFixed(2) }, amounts, source);
    assert.deepEqual(r.loans.map((l) => l.rows.map((row) => `${row.income_year} ${text(row.remaining)} ${row.days ?? '-'}/${row.left ?? '-'} `
      + `${text(row.maximum)} ${text(row.deduction)}${row.section_26_155 ? ' s26-155' : ''}${row.projected ? ' projected' : ''}`)), loans, source);
  }
});

test('the fuel tax credit page opens on the result its calculation gives, and names the average price source', () => {
  const example = ftcHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(ftcHtml);
  const result = calculations.fuelTaxCreditsResult((name) => fields[name] ?? '', ftcAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.ok(ftcHtml.includes('<a href="https://aip.com.au/pricing/pump-prices-retail/">'));
  for (const cited of ['(last updated 29 July 2026)', '2022-23</a> (27 June 2024)', '2024-25</a> (29 January 2025)', '2025-26</a> (28 April 2026)',
    '(last updated 2 June 2021), both read 19 November 2026', 'PCG 2016/2</a>, read 19 November 2026']) {
    assert.ok(ftcHtml.includes(cited), cited);
  }
});

// The liquid fuel rates in cents a litre, heavy vehicle on a public road and all other business uses,
// typed from the ATO's year pages (QC69964, QC72768, QC102637, QC105117 and QC107638), read
// 19 November 2026, apart from the module's table.
const ATO_LIQUID = [['2022-07-01', '0', '22.1'], ['2022-08-01', '0', '23.0'], ['2022-09-29', '18.8', '46.0'], ['2023-02-01', '20.5', '47.7'],
  ['2023-07-01', '18.9', '47.7'], ['2023-08-01', '20.0', '48.8'], ['2024-02-05', '20.8', '49.6'], ['2024-07-01', '19.1', '49.6'],
  ['2024-08-05', '20.1', '50.6'], ['2025-02-03', '20.3', '50.8'], ['2025-07-01', '18.4', '50.8'], ['2025-08-04', '19.2', '51.6'],
  ['2026-02-02', '20.2', '52.6'], ['2026-04-01', '20.6', '20.6'], ['2026-07-01', '20.2', '36.6'], ['2026-08-03', '21.3', '53.7']];
const yearOf = (iso) => (Number(iso.slice(5, 7)) >= 7 ? `${iso.slice(0, 4)}-${String(Number(iso.slice(2, 4)) + 1).padStart(2, '0')}`
  : `${Number(iso.slice(0, 4)) - 1}-${iso.slice(2, 4)}`);
const dayBefore = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

test('each fuel tax credit period takes the ATO’s rate from its first day to its last', () => {
  assert.deepEqual(calculations.FTC_PERIODS.map((p) => [p.from, p.heavy[0], p.other[0]]), ATO_LIQUID);
  const ends = [...ATO_LIQUID.slice(1).map(([from]) => dayBefore(from)), '2027-01-31'];
  ATO_LIQUID.forEach(([from, heavy, other], i) => {
    for (const day of [from, ends[i]]) {
      const r = ftc(yearOf(day), [ftcLine('diesel', 'heavy_vehicle_public_road', day, '100'), ftcLine('petrol', 'other_business', day, '100')]);
      assert.deepEqual(r.lines.map((l) => l.credit), [Number(heavy), Number(other)], day);
    }
  });
  // 192 rates in all: 6 rows in 2 uses for each of the 16 periods, each from an ATO page.
  assert.equal(calculations.FTC_PERIODS.flatMap((p) => [...p.heavy, ...p.other]).length, 192);
  assert.ok(calculations.FTC_PERIODS.every((p) => /^QC\d+$/.test(p.page) && /^Table \d$/.test(p.table)));
});

test('gaseous fuels, blends and B100 take their own rows, LNG and CNG by the kilogram', () => {
  for (const [fuel, use, day, credit] of [['lng_cng', 'other_business', '2026-09-01', 36.8], ['lng_cng', 'heavy_vehicle_public_road', '2026-07-15', 3.2],
    ['lng_cng', 'heavy_vehicle_public_road', '2026-09-01', 0], ['lpg', 'other_business', '2026-09-01', 17.5], ['e10', 'other_business', '2023-03-01', 47.7],
    ['b100', 'other_business', '2023-07-01', 12.7], ['e85', 'heavy_vehicle_public_road', '2026-05-01', 8.87]]) {
    assert.equal(ftc(yearOf(day), [ftcLine(fuel, use, day, '100')]).lines[0].credit, credit, `${fuel} ${day}`);
  }
  assert.equal(ftc('2026-27', [ftcLine('lng_cng', 'other_business', '2026-09-01', '1')]).lines[0].unit, 'kilograms');
});

test('fuel tax credit lines round half up to the cent and label 7D drops the cents', () => {
  const r = ftc('2026-27', [ftcLine('e85', 'other_business', '2026-10-01', '300'), ftcLine('diesel', 'other_business', '2026-10-01', '1001')]);
  assert.deepEqual([r.lines[0].credit, r.lines[1].credit, r.total, r.label7d], [69.05, 537.54, 606.59, 606]);
  // 0.0001 litre at 53.7 cents is 0.00537 cents: nothing.
  assert.equal(ftc('2026-27', [ftcLine('diesel', 'other_business', '2026-10-01', '0.0001')]).total, 0);
});

test('the basic method splits a heavy vehicle’s diesel and takes each rigid truck class’s rate', () => {
  const vehicle = { method: 'basic_heavy_vehicle', fuel: 'diesel', acquired: '2026-09-30', litres: '11430' };
  const jim = { ...vehicle, total_km: '32000', rigid_truck_gross_weight_tonnes: '32' };
  const l = ftc('2026-27', [jim], { small_claimant: true }).lines[0];
  assert.deepEqual([l.publicRoadKm, l.litresPerKm, l.publicRoadLitres, l.otherLitres, l.publicRoadCredit, l.otherCredit, l.credit],
    ['31488', '0.35', '11020.8', '409.2', 2347.43, 219.74, 2567.17]);
  // Actual kilometres and the engine's diagnostic rate, PCG 2021/2 paragraph 9.
  const actual = ftc('2026-27', [{ ...vehicle, public_road_km: '20000', litres_per_km: '0.493' }], { small_claimant: true }).lines[0];
  assert.deepEqual([actual.publicRoadLitres, actual.otherLitres], ['9860', '1570']);
  for (const [weight, rate] of [['4.501', '0.18'], ['12', '0.18'], ['12.001', '0.23'], ['16.5', '0.23'], ['24', '0.28'], ['30', '0.32'], ['30.001', '0.35']]) {
    const truck = { ...vehicle, public_road_km: '100', rigid_truck_gross_weight_tonnes: weight };
    assert.equal(ftc('2026-27', [truck], { small_claimant: true }).lines[0].litresPerKm, rate, weight);
  }
  assert.equal(ftcCode({ year: '2026-27', lines: [{ ...jim, rigid_truck_gross_weight_tonnes: '4.5' }], small_claimant: true }), 'fuel_tax_credits.simplified_method_unavailable');
  assert.equal(ftcCode({ year: '2026-27', lines: [{ ...jim, total_km: '40000' }], small_claimant: true }), 'fuel_tax_credits.fact_conflict');
});

test('PCG 2016/2 Method 1 works out litres from the cost, and Method 2 spans indexation only', () => {
  const fromCost = (cost) => ({ method: 'litres_from_cost', fuel: 'diesel', use: 'other_business', acquired: '2026-09-30', cost, average_price_cents_per_litre: '245.9' });
  const r = ftc('2026-27', [fromCost('2459.00'), fromCost('100.00')], { small_claimant: true });
  assert.deepEqual(r.lines.map((l) => [l.quantity, l.credit]), [['1000.0000', 537], ['40.6669', 21.84]]);
  const across = (start, end, day) => ftcCode({ year: yearOf(day), lines: [ftcLine('diesel', 'other_business', day, '1000')], small_claimant: true,
    rate_at_period_end: { start, end } });
  assert.equal(ftc('2025-26', [ftcLine('diesel', 'other_business', '2026-01-10', '1000')], { small_claimant: true,
    rate_at_period_end: { start: '2026-01-01', end: '2026-03-31' } }).total, 526);
  for (const [start, end, day] of [['2022-07-01', '2022-09-30', '2022-07-10'], ['2026-01-01', '2026-06-30', '2026-01-10'], ['2026-07-01', '2026-09-30', '2026-07-10']]) {
    assert.equal(across(start, end, day), 'fuel_tax_credits.simplified_method_unavailable', start);
  }
  // A period that starts on the change day spans no change; one ending after 31 January 2027 has no rate.
  assert.equal(across('2026-04-01', '2026-06-30', '2026-05-01'), 'computed');
  assert.equal(across('2027-01-01', '2027-03-31', '2027-01-10'), 'fuel_tax_credits.rate_unpublished');
  assert.equal(across('2023-01-01', '2023-03-31', '2023-01-10'), 'computed');
});

test('fuel tax credits retain purchase dates when the requested period has one rate for the fuel and use', () => {
  for (const [fuel, use, start, acquired, end, expected] of [
    ['diesel', 'other_business', '2025-03-01', '2025-03-03', '2025-03-31', 50.8],
    ['b100', 'other_business', '2025-01-01', '2025-01-06', '2025-03-31', 15.2],
    ['e85', 'heavy_vehicle_public_road', '2025-01-01', '2025-01-06', '2025-03-31', 0],
  ]) {
    const r = ftc('2024-25', [ftcLine(fuel, use, acquired, '100')], { small_claimant: true,
      rate_at_period_end: { start, end } });
    assert.equal(r.total, expected, fuel);
    assert.equal(r.lines[0].rateDay, acquired, fuel);
    assert.match(r.warnings.join(' '), /did not change.*acquisition dates/);
    assert.doesNotMatch(r.warnings.join(' '), /Method 2/);
  }
});

test('an indexed credit selects the period-end rate for the entire request', () => {
  const r = ftc('2024-25', [
    ftcLine('b100', 'other_business', '2025-01-03', '100'),
    { method: 'basic_heavy_vehicle', fuel: 'diesel', acquired: '2025-01-06', litres: '100',
      public_road_km: '100', litres_per_km: '0.3' },
  ], { small_claimant: true, rate_at_period_end: { start: '2025-01-01', end: '2025-03-31' } });
  assert.deepEqual(r.lines.map(({ rateDay }) => rateDay), ['2025-03-31', '2025-03-31']);
  assert.equal(r.total, 56.85);
  assert.match(r.warnings.join(' '), /Method 2/);
});

test('a line acquired more than 4 years before the return is flagged under subsection 47-5(2) and kept', () => {
  const lines = [ftcLine('diesel', 'other_business', '2022-11-19', '100'), ftcLine('diesel', 'other_business', '2023-01-05', '100')];
  assert.deepEqual(ftc('2022-23', lines, { return_date: '2026-11-19' }).timeLimitLines, []);
  const late = ftc('2022-23', lines, { return_date: '2026-11-20' });
  assert.deepEqual([late.timeLimitLines, late.total], [[1], 92]);
  assert.match(late.warnings.join(' '), /subsection 47-5\(2\).*Linfox/);
  // Section 47-10 relieves only subsection 47-5(1), so it is no exception to this warning.
  assert.doesNotMatch(late.warnings.join(' '), /47-10/);
  assert.equal(ftcCode({ year: '2022-23', lines, return_date: '2022-11-18' }), 'fuel_tax_credits.fact_conflict');
});

test('the fuel tax credit form passes the small claimant answer only with a simplified method', () => {
  const fields = formDefaults(ftcHtml);
  const input = (change) => calculations.fuelFormInput((name) => ({ ...fields, ...change })[name] ?? '');
  assert.equal(input({}).small_claimant, undefined);
  assert.equal(input({ 'small-claimant': 'yes' }).small_claimant, undefined);
  assert.equal(input({ 'quantity-2': '', 'cost-2': '100', 'price-2': '200', 'small-claimant': 'yes' }).small_claimant, true);
  assert.deepEqual(input({ 'basic-litres': '100', 'basic-acquired': '2026-09-01', 'basic-public-km': '10', 'basic-per-km': '0.3' }).lines[2],
    { method: 'basic_heavy_vehicle', fuel: 'diesel', acquired: '2026-09-01', litres: '100', public_road_km: '10', litres_per_km: '0.3' });
  assert.throws(() => input({ 'cost-1': '100' }), { message: 'Line 1: enter the litres, or the cost and the average price, not both.' });
  assert.throws(() => input({ 'quantity-1': '' }), { message: 'Line 1: enter the quantity, or the cost and the average price.' });
  assert.equal(ftcCode(input({ 'fuel-1': '', 'fuel-2': '' })), 'fuel_tax_credits.lines_invalid');
});

// The command this page ports, run on the same cases: see the fixture's engine line.
test('fuel tax credits agree with the australian-accounting command on every differential case', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./fuel-tax-credits-engine-differential.json', import.meta.url), 'utf8'));
  assert.ok(cases.length > 200);
  for (const { source, call, amounts, refused } of cases) {
    if (refused) {
      assert.equal(ftcCode(call), refused, source);
      continue;
    }
    const r = calculations.fuelTaxCredits(call);
    assert.deepEqual({ fuel_tax_credits: r.total.toFixed(2), label_7d: `${r.label7d}.00`, lines: r.lines.map((l) => l.credit.toFixed(2)),
      time_limit_lines: r.timeLimitLines?.map(String) ?? null }, amounts, source);
  }
});

// The depreciation pools page: the ATO's worked examples, each year's low pool value threshold, the rounding the
// commands use, the form's narrowing of their input and the commands this page ports.
const poolHtml = readFileSync(new URL('../_includes/calculators/depreciation-pools.html', import.meta.url), 'utf8');
const lowPool = (year, previous, lowCost, lowValue = '0', second = '0', termination = '0') => calculations.lowValuePool({ year,
  previous_closing_pool_balance: previous, low_cost_assets: lowCost, low_value_assets: lowValue, second_element_costs: second,
  termination_values: termination });
const sbPool = (year, opening, additions = '0', cost = '0', termination = '0') => calculations.smallBusinessPool({ year,
  opening_pool_balance: opening, additions, cost_additions: cost, termination_values: termination });
const works = (year, expenditure, start, four, days, use, undeducted) => calculations.capitalWorks({ year,
  construction_expenditure: expenditure, construction_start: start, four_percent_manner: four, days_used: days, taxable_use: use,
  undeducted_construction_expenditure: undeducted });
const poolCode = (run) => {
  try {
    run();
  } catch (error) {
    return error.code;
  }
  return 'computed';
};

test('the depreciation pools page opens on the ATO’s John and dates its sources', () => {
  const example = poolHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(poolHtml);
  const result = calculations.depreciationPoolsResult((name) => fields[name] ?? '', poolAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  for (const cited of ['Low-value pool</a> (last updated 26 June 2025)', 'Guide to depreciating assets 2026</a> (John’s printer), read 22 November 2026',
    'Small business pool calculations</a> (last updated 16 June 2025)', 'LCR 2021/3</a> (example 13), read 22 November 2026',
    '($20,000 for income years ending 1 July 2023 to 30 June 2026)', '(no limit for income years ending 6 October 2020 to 30 June 2023)',
    'Treasury Laws Amendment (Tax Reform No. 2) Act 2026</a> ($20,000 for income years ending on or after 1 July 2026)']) {
    assert.ok(poolHtml.includes(cited), cited);
  }
  assert.deepEqual(calculations.POOL_YEARS, [...poolHtml.match(/<select name="year"[^>]*>(.*?)<\/select>/s)[1].matchAll(/value="([^"]+)"/g)]
    .map(([, year]) => year).reverse());
});

// Guide to depreciating assets 2026: John's $594 printer into a pool closing at $5,000 ('$111', '$1,875', '$1,986',
// '$3,608'); the ATO's 'Low-value pool' examples 2 and 3 ('$1,353', '$300', '$1,955'), read 22 November 2026.
test('the low-value pool follows the ATO’s examples and rounds the decline once', () => {
  const john = lowPool('2025-26', '5000.00', '594.00');
  assert.deepEqual([john.newAssetsDecline, john.poolDecline, john.declineInValue, john.closingPoolBalance], [111.38, 1875, 1986.38, 3607.62]);
  const sale = lowPool('2021-22', '3608.00', '0', '0', '0', '300.00');
  assert.deepEqual([sale.declineInValue, sale.closingBeforeDisposals, sale.closingPoolBalance, sale.assessableExcess], [1353, 2255, 1955, 0]);
  const mixed = lowPool('2026-27', '1000.00', '0', '800.00', '400.00');
  assert.deepEqual([mixed.newAssetsDecline, mixed.poolDecline, mixed.declineInValue, mixed.closingPoolBalance], [75, 675, 750, 1450]);
  const excess = lowPool('2023-24', '1000.00', '0', '0', '0', '1000.00');
  assert.deepEqual([excess.closingPoolBalance, excess.assessableExcess], [0, 375]);
  // 0.1875 and 0.375 of a cent each round to nil, but their sum, 0.5625 of a cent, rounds to 1 cent.
  const cent = lowPool('2025-26', '0.01', '0.01');
  assert.deepEqual([cent.newAssetsDecline, cent.poolDecline, cent.declineInValue, cent.closingBeforeDisposals], [0, 0, 0.01, 0.01]);
  assert.deepEqual([lowPool('2022-23', '1', '0').warnings.length, lowPool('2023-24', '1', '0').warnings.length], [1, 0]);
});

// ATO 'Small business pool calculations', example 2 (Loretta), the s 328-210 example (Cassidy's Gardens) and LCR 2021/3
// example 13, read 22 November 2026.
test('the small business pool follows the ATO’s examples and each year’s low pool value threshold', () => {
  const loretta = sbPool('2025-26', '100000.00', '28000.00', '0', '8000.00');
  assert.deepEqual([loretta.lowPoolValueAmount, loretta.poolDeduction, loretta.newAssetDeduction, loretta.deduction, loretta.closingPoolBalance],
    [120000, 30000, 4200, 34200, 85800]);
  const cassidy = sbPool('2024-25', '28500.00', '16800.00', '0', '29600.00');
  assert.deepEqual([cassidy.outcome, cassidy.lowPoolValueDeduction, cassidy.closingPoolBalance], ['written_off', 15700, 0]);
  assert.deepEqual([sbPool('2020-21', '200000.00').deduction, sbPool('2022-23', '1000000.00').outcome], [200000, 'written_off']);
  for (const year of calculations.POOL_YEARS) {
    const full = ['2020-21', '2021-22', '2022-23'].includes(year);
    assert.equal(sbPool(year, '19999.99').outcome, 'written_off', year);
    assert.equal(sbPool(year, '20000.00').outcome, full ? 'written_off' : 'rated', year);
    assert.equal(sbPool(year, '20000.00').threshold, full ? null : 20000, year);
  }
  const below = sbPool('2026-27', '10000.00', '0', '0', '15000.00');
  assert.deepEqual([below.outcome, below.deduction, below.assessableIncome, below.closingPoolBalance], ['below_zero', 0, 5000, 0]);
  const over = sbPool('2026-27', '1000000.00', '0', '0', '950000.00');
  assert.deepEqual([over.deduction, over.assessableIncome, over.closingPoolBalance], [300000, 250000, 0]);
  // Each deduction is rounded to the cent before they are added: 6,000.015, 0.015 and 0.015 make 6,000.06, not 6,000.05.
  const cents = sbPool('2026-27', '20000.05', '0.10', '0.10');
  assert.deepEqual([cents.poolDeduction, cents.newAssetDeduction, cents.costAdditionDeduction, cents.deduction], [6000.02, 0.02, 0.02, 6000.06]);
  assert.equal(poolCode(() => sbPool('2020-21', '0', '1000.00', '0', '1000.00')), 'depreciation_small_business_pool.backing_business_investment');
  assert.equal(sbPool('2021-22', '0', '1000.00', '0', '1000.00').deduction, 150);
});

// ATO 'Rental properties 2026', example 29: '$115,800 × 346/365 × 2.5% = $2,744', read 22 November 2026.
test('capital works follow the ATO’s example 29 and count days over 365', () => {
  const example = works('2025-26', '115800.00', '1991-08-01', false, 346, '1', '20000.00');
  assert.deepEqual([example.rateAmount, example.deduction, example.provision, example.rate], [2744.3, 2744.3, '43-215', '2.5']);
  assert.equal(Math.round(example.deduction), 2744);
  assert.equal(works('2023-24', '365000.00', '2010-01-01', false, 366, '1', '300000.00').deduction, 9150);
  const four = works('2026-27', '1000000.00', '2024-01-01', true, 365, '0.5', '900000.00');
  assert.deepEqual([four.rateAmount, four.reducedAmount, four.provision, four.rate], [40000, 20000, '43-210', '4']);
  const limited = works('2025-26', '100000.00', '1990-01-01', false, 365, '1', '1000.00');
  assert.deepEqual([limited.rateAmount, limited.deduction, limited.limited], [2500, 1000, true]);
  // Works begun on 1 January 2025 can be used for at most the 181 days to 30 June 2025, and none in the year before.
  assert.equal(works('2024-25', '100.00', '2025-01-01', false, 181, '1', '100.00').deduction, 1.24);
  assert.equal(poolCode(() => works('2024-25', '100.00', '2025-01-01', false, 182, '1', '100.00')), 'input.day_count_invalid');
  assert.equal(poolCode(() => works('2023-24', '100.00', '2025-01-01', false, 1, '1', '100.00')), 'input.day_count_invalid');
  assert.equal(poolCode(() => works('2025-26', '100.00', '2000-01-01', false, 366, '1', '100.00')), 'input.day_count_invalid');
  for (const [start, four, code] of [['1987-09-15', false, 'capital_works.begun_before_16_september_1987'], ['1987-09-16', false, 'computed'],
    ['1992-02-26', true, 'capital_works.four_percent_before_27_february_1992'], ['1992-02-27', true, 'computed'], ['2023-02-29', false, 'input.date_invalid']]) {
    assert.equal(poolCode(() => works('2025-26', '100.00', start, four, 365, '1', '100.00')), code, start);
  }
  assert.equal(works('2025-26', '100.00', '1992-02-26', false, 365, '1', '100.00').provision, '43-215');
  assert.equal(works('2025-26', '100.00', '1992-02-27', false, 365, '1', '100.00').provision, '43-210');
  assert.equal(poolCode(() => works('2025-26', '100.00', '2000-01-01', false, 365, '1.0001', '100.00')), 'input.fraction_invalid');
  assert.equal(poolCode(() => works('2025-26', '100.00', '2000-01-01', false, 365, '0.123456789012345678901', '100.00')), 'capital_works.precision_exceeded');
  assert.equal(poolCode(() => works('2025-26', '100.00', '2000-01-01', false, 365, '1', '100.01')), 'capital_works.undeducted_above_expenditure');
});

test('the depreciation pools worksheets refuse what the commands refuse', () => {
  const base = { year: '2025-26', previous_closing_pool_balance: '1', low_cost_assets: '0', low_value_assets: '0', second_element_costs: '0', termination_values: '0' };
  const code = (input) => poolCode(() => calculations.lowValuePool(input));
  assert.equal(code(base), 'computed');
  assert.equal(code({ ...base, scope_confirmed: true }), 'computed');
  assert.equal(code({ ...base, scope_confirmed: false }), 'scope.not_confirmed');
  assert.equal(code({ ...base, pool: '1' }), 'input.field_unknown');
  const { termination_values: _, ...missing } = base;
  assert.equal(code(missing), 'input.missing_field');
  for (const year of ['2019-20', '2027-28']) assert.equal(code({ ...base, year }), 'period.unsupported', year);
  for (const amount of ['-1.00', '1.001', '1000000000000.01']) assert.equal(code({ ...base, low_cost_assets: amount }), 'input.amount_invalid', amount);
  assert.equal(code({ ...base, low_cost_assets: '1000000000000.00' }), 'computed');
});

test('the depreciation pools form passes each worksheet’s fields and reads them back', () => {
  const fields = formDefaults(poolHtml);
  const input = (more) => calculations.poolFormInput((name) => ({ ...fields, ...more })[name] ?? '');
  assert.deepEqual(input({}), { worksheet: 'lowValuePool', input: { previous_closing_pool_balance: '5000', low_cost_assets: '594',
    low_value_assets: '0', second_element_costs: '0', termination_values: '0', year: '2025-26' } });
  assert.deepEqual(input({ worksheet: 'small-business-pool' }).input, { opening_pool_balance: '100000', additions: '28000',
    cost_additions: '0', termination_values: '8000', year: '2025-26' });
  const worksIn = input({ worksheet: 'capital-works' });
  assert.deepEqual(worksIn.input, { construction_expenditure: '115800', construction_start: '1991-08-01', four_percent_manner: false,
    days_used: 346, taxable_use: '1.0000', undeducted_construction_expenditure: '20000', year: '2025-26' });
  for (const [use, fraction] of [['50', '0.5000'], ['12.34', '0.1234'], ['0', '0.0000'], ['100.01', '1.0001'], ['abc', ''], ['1.234', '']]) {
    assert.equal(input({ worksheet: 'capital-works', use }).input.taxable_use, fraction, use);
  }
  assert.equal(input({ worksheet: 'capital-works', days: '3.5' }).input.days_used, '3.5');
  const result = (more) => calculations.depreciationPoolsResult((name) => ({ ...fields, ...more })[name] ?? '', poolAud);
  const sb = result({ worksheet: 'small-business-pool' });
  assert.deepEqual([sb.rows[sb.principal], sb.note], [['Deduction', '$34,200.00'],
    'The low pool value threshold for 2025-26 is $20,000: an amount above zero and below it is written off']);
  const cw = result({ worksheet: 'capital-works', use: '50', manner: 'no' });
  assert.equal(cw.inputs, '2025-26 capital works; construction expenditure $115,800.00, begun 1 August 1991, not used in the 4% manner, '
    + '346 days used, taxable use 50%, undeducted construction expenditure $20,000.00');
  assert.deepEqual([cw.rows[1], cw.rows[2], cw.note], [['Reduced to the taxable use of 50%', '$1,372.15'], ['Capital works deduction', '$1,372.15'],
    'Worked under section 43-215']);
  assert.throws(() => result({ worksheet: 'capital-works', use: '101' }), { message: 'Enter the taxable use from 0% to 100%.' });
  assert.match(result({ year: '2021-22' }).note, /^2020-21 to 2022-23 are temporary full expensing years/);
});

// The commands this page ports, run on the same cases: see the fixture's engine line.
test('depreciation pools agree with the australian-accounting commands on every differential case', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./depreciation-pools-engine-differential.json', import.meta.url), 'utf8'));
  assert.ok(cases.length > 300);
  const run = { 'depreciation-low-value-pool': calculations.lowValuePool, 'depreciation-small-business-pool': calculations.smallBusinessPool,
    'capital-works': calculations.capitalWorks };
  const f = (v) => Number(v).toFixed(2);
  for (const { source, command, call, amounts, rates, refused } of cases) {
    if (refused) {
      assert.equal(poolCode(() => run[command](call)), refused, source);
      continue;
    }
    const r = run[command](call);
    const mine = {
      'depreciation-low-value-pool': () => ({ new_assets_decline: r.newAssetsDecline, pool_decline: r.poolDecline, decline_in_value: r.declineInValue,
        closing_before_disposals: r.closingBeforeDisposals, closing_pool_balance: r.closingPoolBalance, assessable_excess: r.assessableExcess }),
      'depreciation-small-business-pool': () => ({ low_pool_value_amount: r.lowPoolValueAmount, low_pool_value_deduction: r.lowPoolValueDeduction,
        pool_deduction: r.poolDeduction, new_asset_deduction: r.newAssetDeduction, cost_addition_deduction: r.costAdditionDeduction,
        deduction: r.deduction, assessable_income: r.assessableIncome, closing_pool_balance: r.closingPoolBalance }),
      'capital-works': () => ({ rate_amount: r.rateAmount, reduced_amount: r.reducedAmount, deduction: r.deduction }),
    }[command]();
    assert.deepEqual(Object.fromEntries(Object.entries(mine).map(([key, value]) => [key, f(value)])), amounts, source);
    if (command === 'depreciation-small-business-pool') assert.equal(String(r.threshold ?? 'none'), rates.low_pool_value_threshold, source);
    if (command === 'capital-works') assert.equal(Number(rates.rate) * 100, Number(r.rate), source);
  }
});

// The wine equalisation tax page: how each call and result reads, the ATO's and the Library's worked
// examples, the cap by year, the form's narrowing of the command's input and the command it ports.
const wetHtml = readFileSync(new URL('../_includes/calculators/wine-equalisation-tax.html', import.meta.url), 'utf8');
const wetAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const wet = (year, dealings, more = {}) => calculations.wineEqualisationTax({ year, dealings, ...more });
const wetCode = (input) => {
  try {
    calculations.wineEqualisationTax(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};
const wetMet = { producer: true, source_product_owned_85_percent: true, container_and_trade_mark: true };
const wetSale = (price, more = {}) => ({ kind: 'wholesale_sale', price_excluding_wet_and_gst: price, ...more });
const wetRetail = (price, more = {}) => ({ kind: 'retail_sale', retail_price_including_wet_and_gst: price, ...more });
const wetRow = (r, n) => { const d = r.dealings[n]; return [d.taxableValue, d.wineTax, d.gst, d.priceIncludingWetAndGst]; };

test('the WET page opens on the ATO’s rebate table and dates its sources', () => {
  const example = wetHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(wetHtml);
  const result = calculations.wineEqualisationTaxResult((name) => fields[name] ?? '', wetAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.deepEqual(result.tables.dealings.map((row) => row.at(-1)), ['$2,900.00', '$8,700.00', '$4,350.00', '$0.00', '$290.00']);
  for (const cited of ['raised the cap from $350,000 to $400,000 for assessable dealings on or after 1 July 2026, read on the Federal Register of Legislation 22 November 2026',
    '(29% of the taxable value)', 'Producer rebate</a> (last updated 30 June 2026)', 'Instructions for completing your BAS</a> (last updated 14 September 2026), read 22 November 2026']) {
    assert.ok(wetHtml.includes(cited), cited);
  }
});

// QC22750 (Alison: $120.00, WET $34.80, GST $15.48, $170.28), QC22751 (Happy Valley: $140 a dozen, $70.00
// and $20.30; a tasting bottle, $1.69), WETR 2009/1 examples 15 and 16 and para 159, and QC22751's Good
// Wines ($83 average, WET $24.07, GST $17.27), read 22 November 2026.
test('WET follows the ATO’s wholesale, half retail and average wholesale examples', () => {
  const alison = wet('2026-27', [wetSale('120.00'), wetSale('600.00')]);
  assert.deepEqual([wetRow(alison, 0), wetRow(alison, 1), alison.wineTax, alison.label1c], [[120, 34.8, 15.48, 170.28], [600, 174, 77.4, 851.4], 208.8, 208]);
  const valley = wet('2025-26', [wetRetail('140.00'), { kind: 'own_use', retail_price_including_wet_and_gst: '11.67' }, wetRetail('22.00'), wetRetail('150.00')]);
  assert.deepEqual(valley.dealings.map((d) => [d.taxableValue, d.wineTax]), [[70, 20.3], [5.84, 1.69], [11, 3.19], [75, 21.75]]);
  assert.deepEqual([valley.dealings[1].gst, valley.dealings[2].gst, valley.wineTax, valley.label1c], [null, 2, 46.93, 46]);
  const average = { grape_wine: true, wholesale_share_at_least_10_percent: true, quantity: '1',
    wholesale_sales: [{ quantity: '7', price_excluding_wet_and_gst: '560.00' }, { quantity: '3', price_excluding_wet_and_gst: '270.00' }] };
  const good = wet('2024-25', [wetRetail('190.00', { average_wholesale: average }), { kind: 'own_use', average_wholesale: average }]);
  assert.deepEqual([wetRow(good, 0), good.dealings[1].wineTax, good.dealings[0].method], [[83, 24.07, 17.27, 190], 24.07, 'average_wholesale_price']);
  // The Library's hamper (¶22-280) and $25.99 retail: $12.995 rounds up to $13.00.
  const hamper = wet('2026-27', [{ kind: 'own_use_purchased_under_quote', purchase_price_excluding_gst: '100.00' }, wetSale('150.00'), wetRetail('25.99')]);
  assert.deepEqual([hamper.dealings.map((d) => d.wineTax), hamper.dealings[2].taxableValue, hamper.label1c], [[29, 43.5, 3.77], 13, 76]);
});

// QC22758's table (last updated 2 July 2026), less its blend row, and the cap: $350,000 to 30 June 2026,
// $400,000 from 1 July 2026 (s 19-15(2); Act No. 12 of 2026 Sch 6; QC22756).
test('the producer rebate follows the ATO’s table and stops at the year’s cap', () => {
  const claim = (d) => ({ ...d, rebate_conditions: wetMet });
  const quoted = (price, intention) => claim({ kind: 'quoted_sale', price_excluding_wet_and_gst: price, purchaser_intention: intention });
  const table = wet('2026-27', [claim(wetRetail('20000')), claim(wetSale('30000')), quoted('15000', 'taxable_dealing'), quoted('20000', 'gst_free_supply'),
    claim({ kind: 'own_use', retail_price_including_wet_and_gst: '2000' })], { rebate_claimed_earlier_in_year: '0', associated_producer: false });
  assert.deepEqual(table.dealings.map((d) => [d.wineTax, d.rebate.amount]), [[2900, 2900], [8700, 8700], [0, 4350], [0, 0], [290, 290]]);
  assert.deepEqual([table.wineTax, table.rebate, table.label1c, table.label1d, table.cap, table.dealings[3].rebate.liable], [11890, 16240, 11890, 16240, 400000, false]);
  assert.deepEqual(calculations.WET_YEARS.map((year) => wetRebateCapOf(year)), [350000, 350000, 350000, 400000, 400000]);
  for (const [year, earlier] of [['2025-26', '340000'], ['2026-27', '390000'], ['2027-28', '390000']]) {
    const r = wet(year, [claim(wetSale('50000'))], { rebate_claimed_earlier_in_year: earlier, associated_producer: false });
    assert.deepEqual([r.rebateBeforeCap, r.rebate, r.rebateOverCap, r.label1d], [14500, 10000, 4500, 10000], year);
  }
  const full = wet('2023-24', [claim(wetSale('50000'))], { rebate_claimed_earlier_in_year: '350000', associated_producer: false });
  assert.deepEqual([full.cap, full.rebate, full.capLeft], [350000, 0, 0]);
  const over = wet('2026-27', [claim(wetSale('100'))], { rebate_claimed_earlier_in_year: '410000', associated_producer: true });
  assert.match(over.warnings.join(' '), /section 19-25/);
  assert.match(over.warnings.join(' '), /associated producer shares the \$400,000 cap/);
  const unmet = wet('2026-27', [{ ...wetSale('1000'), rebate_conditions: { ...wetMet, container_and_trade_mark: false } }],
    { rebate_claimed_earlier_in_year: '0', associated_producer: false });
  assert.deepEqual([unmet.wineTax, unmet.rebate, unmet.dealings[0].rebate.allMet], [290, 0, false]);
});
const wetRebateCapOf = (year) => wet(year, [wetSale('1')]).cap;

test('WET refuses what the command refuses, with its codes', () => {
  const average = (grape, share, more = {}) => wetRetail('10.00', { average_wholesale: { grape_wine: grape, wholesale_share_at_least_10_percent: share,
    quantity: '1', wholesale_sales: [{ quantity: '1', price_excluding_wet_and_gst: '5.00' }], ...more } });
  assert.equal(wetCode({ year: '2022-23', dealings: [wetSale('1.00')] }), 'period.unsupported');
  assert.equal(wetCode({ year: '2026-27', dealings: [average(false, true)] }), 'wine_equalisation_tax.method_unavailable');
  assert.equal(wetCode({ year: '2026-27', dealings: [average(true, false)] }), 'wine_equalisation_tax.method_unavailable');
  assert.equal(wetCode({ year: '2026-27', dealings: [average(true, true, { quantity: '0' })] }), 'wine_equalisation_tax.quantity_invalid');
  assert.equal(wetCode({ year: '2026-27', dealings: [average(true, true, { wholesale_sales: [] })] }), 'wine_equalisation_tax.dealing_invalid');
  assert.equal(wetCode({ year: '2026-27', dealings: [] }), 'wine_equalisation_tax.dealings_invalid');
  assert.equal(wetCode({ year: '2026-27', dealings: [{ kind: 'export' }] }), 'wine_equalisation_tax.kind_invalid');
  assert.equal(wetCode({ year: '2026-27', dealings: [{ kind: 'quoted_sale', price_excluding_wet_and_gst: '1.00', purchaser_intention: 'export' }] }),
    'wine_equalisation_tax.intention_invalid');
  assert.equal(wetCode({ year: '2026-27', dealings: [wetSale('1.005')] }), 'input.amount_invalid');
  assert.equal(wetCode({ year: '2026-27', dealings: [{ kind: 'retail_sale' }] }), 'input.missing_field');
  assert.equal(wetCode({ year: '2026-27', dealings: [{ ...wetSale('1.00'), rebate_conditions: wetMet }] }), 'input.missing_field');
  assert.equal(wetCode({ year: '2026-27', dealings: [wetSale('1.00')], rebate_claimed_earlier_in_year: '0', associated_producer: false }), 'input.field_unknown');
  assert.equal(wetCode({ year: '2026-27', dealings: [{ kind: 'own_use_purchased_under_quote', purchase_price_excluding_gst: '1.00', rebate_conditions: wetMet }],
    rebate_claimed_earlier_in_year: '0', associated_producer: false }), 'input.field_unknown');
  assert.equal(wetCode({ year: '2026-27', dealings: [{ ...wetSale('1.00'), rebate_conditions: { ...wetMet, producer: 'yes' } }],
    rebate_claimed_earlier_in_year: '0', associated_producer: false }), 'input.flag_invalid');
  for (const scope of [false, 'yes']) {
    assert.equal(wetCode({ year: '2026-27', dealings: [wetSale('1.00')], scope_confirmed: scope }), 'scope.not_confirmed');
  }
  assert.equal(calculations.wineEqualisationTax({ year: '2026-27', dealings: [wetSale('100.00')], scope_confirmed: true }).wineTax, 29);
  // From 2^46 dollars a JavaScript number can miss a cent, so the page refuses: $70,368,744,177,664.00 exactly, $70,368,744,177,664.01
  // just past it and $333,333,333,333,333.33 well past it; $70,368,744,177,663.99 just below it shows to the cent. The page and the
  // refusal state that limit.
  const near = (quantity) => ({ kind: 'own_use', average_wholesale: { grape_wine: true, wholesale_share_at_least_10_percent: true, quantity,
    wholesale_sales: [{ quantity: '10000000000.0000', price_excluding_wet_and_gst: '1000000000000.00' }] } });
  const limit = (2 ** 46).toLocaleString('en-AU');
  assert.ok(wetHtml.includes(`A value or total of $${limit} or more is refused`), limit);
  assert.throws(() => calculations.wineEqualisationTax({ year: '2026-27', dealings: [near('703687441776.6400')] }),
    (error) => error.code === 'input.amount_invalid' && error.message.includes(`only below $${limit};`));
  assert.equal(wetCode({ year: '2026-27', dealings: [near('703687441776.6401')] }), 'input.amount_invalid');
  const below = calculations.wineEqualisationTax({ year: '2026-27', dealings: [near('703687441776.6399')] }).dealings[0];
  assert.equal(below.taxableValue.toFixed(2), '70368744177663.99');
  const huge = { kind: 'own_use', average_wholesale: { grape_wine: true, wholesale_share_at_least_10_percent: true, quantity: '0.1',
    wholesale_sales: [{ quantity: '0.0003', price_excluding_wet_and_gst: '1000000000000' }] } };
  assert.equal(wetCode({ year: '2026-27', dealings: [huge] }), 'input.amount_invalid');
  const most = calculations.wineEqualisationTax({ year: '2026-27', dealings: Array(6).fill(wetSale('1000000000000.00')) });
  assert.deepEqual([most.wineTax, most.label1c], [1740000000000, 1740000000000]);
});

test('the WET form shares one set of wholesale sales and rebate answers, and passes rebate inputs only with a claim', () => {
  const fields = formDefaults(wetHtml);
  const input = (change) => calculations.wetFormInput((name) => ({ ...fields, ...change })[name] ?? '');
  assert.deepEqual(input({}).dealings.length, 5);
  assert.deepEqual([input({}).rebate_claimed_earlier_in_year, input({}).associated_producer], ['0', false]);
  const none = input({ 'rebate-1': 'no', 'rebate-2': 'no', 'rebate-3': 'no', 'rebate-4': 'no', 'rebate-5': 'no' });
  assert.deepEqual([none.rebate_claimed_earlier_in_year, none.associated_producer, none.dealings[0].rebate_conditions], [undefined, undefined, undefined]);
  const averaged = input({ 'method-1': 'average', 'quantity-1': '2', 'method-5': 'average', 'quantity-5': '1', 'sale-quantity-1': '10',
    'sale-price-1': '800', 'sale-quantity-3': '5', 'sale-price-3': '450' });
  assert.deepEqual(averaged.dealings[0].average_wholesale.wholesale_sales, [{ quantity: '10', price_excluding_wet_and_gst: '800' },
    { quantity: '5', price_excluding_wet_and_gst: '450' }]);
  assert.equal(averaged.dealings[0].retail_price_including_wet_and_gst, '20000');
  assert.equal(averaged.dealings[4].retail_price_including_wet_and_gst, undefined);
  assert.equal(calculations.wineEqualisationTax(averaged).dealings[0].taxableValue, 166.67);
  const unmet = input({ container: 'no' });
  assert.ok(unmet.dealings.every((d) => d.rebate_conditions.container_and_trade_mark === false));
  assert.equal(calculations.wineEqualisationTax(unmet).rebate, 0);
  assert.equal(input({ 'kind-6': 'wholesale_sale', 'price-6': '100' }).dealings.length, 6);
  // A dealing switched to own use of wine bought under quote keeps its 'Claimed' answer, which the form leaves out.
  const bought = input({ 'kind-1': 'own_use_purchased_under_quote', 'price-1': '100', 'rebate-1': 'yes' });
  assert.equal(bought.dealings[0].rebate_conditions, undefined);
  const worked = calculations.wineEqualisationTax(bought);
  assert.deepEqual([worked.dealings[0].taxableValue, worked.dealings[0].wineTax, worked.dealings[0].rebate], [100, 29, null]);
});

// The command this page ports, run on the same cases: see the fixture's engine line.
test('wine equalisation tax agrees with the australian-accounting command on every differential case', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./wine-equalisation-tax-engine-differential.json', import.meta.url), 'utf8'));
  assert.ok(cases.length > 250);
  const f = (v) => (v === null ? null : Number(v).toFixed(2));
  for (const { source, call, amounts, refused } of cases) {
    if (refused) {
      assert.equal(wetCode(call), refused, source);
      continue;
    }
    const r = calculations.wineEqualisationTax(call);
    const { dealings, ...totals } = amounts;
    assert.deepEqual({ wine_tax: f(r.wineTax), label_1c: `${r.label1c}.00`, producer_rebate_before_cap: f(r.rebateBeforeCap),
      producer_rebate: f(r.rebate), rebate_over_cap: f(r.rebateOverCap), label_1d: `${r.label1d}.00`, producer_rebate_cap: String(r.cap) }, totals, source);
    assert.deepEqual(r.dealings.map((d) => [d.taxableValue, d.wineTax, d.gst, d.priceIncludingWetAndGst, d.rebate ? d.rebate.amount : null].map(f)),
      dealings.map((row) => row.map(f)), source);
  }
});

// The rental property page: its example, the ATO's Rental properties guide 2026 worked examples (Examples
// 12, 21, 23, 29, 33 and 34, read 22 November 2026), Division 43's rate table, its refusals, the form's
// reading and the australian-accounting command it ports.
const rentalHtml = readFileSync(new URL('../_includes/calculators/rental-property.html', import.meta.url), 'utf8');
const rentalAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }).replace(/^-/, '−');
const rentalBase = { year: '2025-26', ownership_share: '1', acquired: '2020-07-01', disposed: null, days_available: 365,
  section_26_50_applies: false, income: {}, expenses: {}, rental_only_expenses: {}, loans: [], borrowing_loans: [], capital_works: [],
  depreciating_assets: [] };
const rental = (change) => calculations.rentalProperty({ ...rentalBase, ...change });
const rentalCode = (change) => {
  try {
    rental(change);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};
const rentalLoan = (interest, rentalPart, total, redrawn = false) => ({ interest, principal_for_rental: rentalPart, principal_total: total,
  redrawn_in_year: redrawn });
const rentalWorks = (cost, kind, began, firstUsed, taken) => ({ construction_expenditure: cost, kind, began, first_used: firstUsed,
  ...(taken === undefined ? {} : { taken_to_begin_before_16_september_1987: taken }) });
const rentalAsset = (decline, acquired, firstUsed, held, privateUse, more = {}) => ({ decline_in_value: decline, acquired,
  first_used: firstUsed, held_when_first_used: held, residence_or_private_use: privateUse, low_value_pool: false, ...more });

test('the rental property page opens on the guide’s Example 33 worksheet and dates its sources', () => {
  const example = rentalHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(rentalHtml);
  const result = calculations.rentalPropertyResult((name) => fields[name] ?? '', rentalAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.deepEqual(result.rows.map((row) => row[1]), ['$9,300.00', '$20,193.33', '−$10,893.33', '$17,788.00', '$14,520.10', '$3,267.90']);
  assert.ok(result.tables.deductions.some(([line, amount]) => line.startsWith('Capital works 1: building begun 1 August 1991, 2.5% for 346 days')
    && amount === '$2,744.30'));
  for (const cited of ['Rental properties guide 2026</a> (NAT 1729-06.2026)', 'read on the ATO Legal Database 22 November 2026',
    'href="/tools/business-calculators/borrowing-expenses/"', 'counts both its first and last day (section 43-230(2))',
    'rests on the guide’s Table 1, not on a provision read']) {
    assert.ok(rentalHtml.includes(cited), cited);
  }
});

test('rental property follows the guide’s Examples 34, 12, 29 and 33 to the cent', () => {
  const ex34 = { days_available: 330, income: { rental_income: '50000.00' }, expenses: { sundry: '37000.00' },
    rental_only_expenses: { property_agent_fees: '3000.00' } };
  assert.deepEqual([rental(ex34).totalDeductions, rental(ex34).netRent], [36452.05, 13547.95]);
  const half = rental({ ...ex34, ownership_share: '0.5' });
  assert.deepEqual([half.amounts.gross_rent, half.amounts.sundry, half.amounts.property_agent_fees, half.netRent], [25000, 16726.03, 1500, 6773.97]);
  assert.equal(rental({ loans: [rentalLoan('14108.00', '170000.00', '209000.00')] }).amounts.interest, 11475.41);
  assert.equal(rental({ loans: [rentalLoan('7054.00', '170000.00', '209000.00')] }).amounts.interest, 5737.7);
  const works = rental({ acquired: '2025-07-20', days_available: 346, capital_works: [rentalWorks('115800.00', 'building', '1991-08-01', '1992-03-01', false)] });
  assert.deepEqual([works.amounts.capital_works, works.capitalWorks[0].daysUsed, works.capitalWorks[0].rate], [2744.3, 346, '0.025']);
  const travel = rental({ expenses: { travel: '436.00' } });
  assert.deepEqual([travel.amounts.travel, travel.amounts.travel_denied, travel.totalDeductions], [0, 436, 0]);
  // Example 33 with the borrowing expenses schedule run on Example 20's loan drawn 17 July 2025.
  const fields = formDefaults(rentalHtml);
  const input = calculations.rentalFormInput((name) => fields[name] ?? '');
  delete input.borrowing_expenses;
  input.borrowing_loans = [{ borrowing_expenses: '1670.00', loan_start: '2025-07-17', loan_term_end: '2045-07-16', repaid_on: null,
    income_use: '0.8133971291866028708133971291866028708134', section_26_50_applies: false }];
  const r = calculations.rentalProperty(input);
  assert.deepEqual([r.amounts.borrowing_expenses, r.totalDeductions, r.netRent, r.amounts.taxable_income_with_rental, r.amounts.tax_effect],
    [259.62, 20193.33, -10893.33, 79107, 3267.9]);
});

test('rental property applies Division 43’s rates and limit and section 40-27', () => {
  const rate = (began, taken, kind = 'building') => rentalCode({ capital_works: [rentalWorks('1000.00', kind, began, began, taken)] }) !== 'computed' ? null : rental({ capital_works: [rentalWorks('1000.00', kind, began, began, taken)] }).capitalWorks[0].rate;
  assert.deepEqual([rate('1979-08-21'), rate('1985-07-18'), rate('1987-09-15'), rate('1987-09-16', false), rate('1987-09-16', true),
    rate('1992-02-26', undefined, 'structural_improvement'), rate('1992-02-27', undefined, 'structural_improvement')], [null, '0.04', '0.04', '0.025', '0.04', null, '0.025']);
  assert.equal(rental({ capital_works: [rentalWorks('100000.00', 'building', '1985-10-01', '1986-01-01')] }).amounts.capital_works, 0);
  assert.equal(rental({ capital_works: [rentalWorks('100000.00', 'building', '1985-10-01', '2000-12-01')] }).amounts.capital_works, 1610.96);
  const assets = rental({ acquired: '2025-08-20', days_available: 315, depreciating_assets: [rentalAsset('300.00', '2025-08-20', '2025-08-20', true, false),
    rentalAsset('500.00', '2025-08-20', '2015-01-01', false, false, { new_premises_exception: false }), rentalAsset('150.00', '2025-08-20', '2019-01-01', false, true)] });
  assert.deepEqual(assets.assets.map((a) => [a.deduction, a.why === null]), [[300, true], [0, false], [0, false]]);
  assert.equal(rental({ depreciating_assets: [rentalAsset('400.00', '2024-05-01', '2024-01-01', false, false, { new_premises_exception: true })] })
    .amounts.decline_in_value, 400);
  const may2017 = (first) => rental({ depreciating_assets: [rentalAsset('1000.00', '2017-05-08', first, true, true, { deductible_in_2016_17: false })] });
  assert.deepEqual([may2017('2017-07-01').amounts.decline_in_value, may2017('2017-05-10').amounts.decline_in_value], [1000, 0]);
  assert.equal(rental({ depreciating_assets: [rentalAsset('100.00', '2026-01-01', '2026-01-01', true, false)] }).amounts.decline_in_value, 100);
  // Exactly half a cent through a recurring third: the command's 28-digit context lands just below it, as the command gives.
  const third = (interest, rentalPart, disposed) => rental({ disposed, days_available: 3, loans: [rentalLoan(interest, rentalPart, '3.00')] }).amounts.interest;
  assert.deepEqual([third('0.17', '2.00', '2025-07-04'), third('0.04', '1.00', '2025-07-08')], [0.08, 0]);
});

test('rental property refuses what the command refuses', () => {
  const works = (began, taken) => ({ capital_works: [rentalWorks('1000.00', 'building', began, '1990-01-01', taken)] });
  assert.equal(rentalCode({ section_26_50_applies: true }), 'rental_property.s26_50_denied');
  assert.equal(rentalCode({ loans: [rentalLoan('1.00', '1.00', '2.00', true)] }), 'rental_property.interest_redraw');
  assert.equal(rentalCode({ loans: [rentalLoan('1.00', '3.00', '2.00')] }), 'rental_property.fact_conflict');
  assert.equal(rentalCode(works('1979-08-22')), 'rental_property.works_intended_use');
  assert.equal(rentalCode(works('1985-07-17')), 'rental_property.works_intended_use');
  assert.equal(rentalCode({ capital_works: [rentalWorks('1000.00', 'building', '2010-01-01', '2011-01-01')] }), 'input.missing_field');
  assert.equal(rentalCode({ depreciating_assets: [rentalAsset('1.00', '2017-05-09', '2017-05-09', true, false)] }), 'rental_property.asset_acquired_9_may_2017');
  assert.equal(rentalCode({ days_available: 181, depreciating_assets: [rentalAsset('1.00', '2026-01-01', '2026-01-01', true, false)] }), 'rental_property.days_unclear');
  assert.equal(rentalCode({ depreciating_assets: [rentalAsset('1.00', '2025-07-01', '2026-07-01', true, false)] }), 'rental_property.fact_conflict');
  assert.equal(rentalCode({ year: '2023-24', days_available: 366, other_taxable_income: '1' }), 'rental_property.tax_effect_year');
  assert.equal(rentalCode({ other_taxable_income: '1.50' }), 'input.amount_not_whole_dollars');
  assert.equal(rentalCode({ year: '2027-28' }), 'period.unsupported');
  assert.equal(rentalCode({ days_available: 366 }), 'rental_property.fact_conflict');
  assert.equal(rentalCode({ ownership_share: '0' }), 'rental_property.fact_invalid');
  assert.equal(rentalCode({ expenses: { mortgage: '1.00' } }), 'input.field_unknown');
  assert.equal(rentalCode({ income: { rental_income: '1.005' } }), 'input.amount_invalid');
  assert.equal(rentalCode({ borrowing_expenses: '1.00' }), 'input.field_unknown');
  // Totals of 2^46 dollars or more cannot be shown to the cent as JavaScript numbers.
  const loans = (n) => Array.from({ length: n }, () => rentalLoan('1000000000000', '1.00', '1.00'));
  assert.equal(rental({ loans: loans(70) }).amounts.interest, 70e12);
  assert.equal(rentalCode({ loans: loans(71) }), 'input.amount_invalid');
});

test('the rental property form leaves out blank items and unanswered questions', () => {
  const fields = { ...formDefaults(rentalHtml), 'works-contract-1': '', 'asset-new-1': 'no', 'borrowing': '', days: '12.5',
    'loan-interest-2': '10', 'loan-rental-2': '1', 'loan-total-2': '2', disposed: '2026-06-01', 'other-income': '' };
  const input = calculations.rentalFormInput((name) => {
    assert.ok(Object.hasOwn(fields, name), `No rental property form control named ${name}`);
    return fields[name] ?? '';
  });
  assert.equal('taken_to_begin_before_16_september_1987' in input.capital_works[0], false);
  assert.equal(input.depreciating_assets[0].new_premises_exception, false);
  assert.equal('deductible_in_2016_17' in input.depreciating_assets[0], false);
  assert.deepEqual([input.borrowing_expenses, input.days_available, input.disposed, input.loans.length, input.capital_works.length,
    input.depreciating_assets.length, 'other_taxable_income' in input], ['0', '12.5', '2026-06-01', 2, 1, 1, false]);
  assert.deepEqual([input.expenses.travel, input.rental_only_expenses.property_agent_fees], ['436.00', '800.00']);
  assert.equal('scope_confirmed' in input, false);
});

// The scope select's answer goes to the engine, and a year before 2024-25 is worked without the effect on tax.
test('the rental property form sends the scope answer and drops the effect on tax before 2024-25', () => {
  const read = (more) => (name) => ({ ...formDefaults(rentalHtml), ...more })[name] ?? '';
  assert.equal(calculations.rentalFormInput(read({ scope: 'yes' })).scope_confirmed, true);
  assert.equal(rentalCode(calculations.rentalFormInput(read({ scope: 'no' }))), 'scope.not_confirmed');
  const early = read({ year: '2023-24', acquired: '2020-07-01', days: '366', scope: 'yes', 'asset-decline-1': '', 'asset-decline-2': '' });
  assert.equal('other_taxable_income' in calculations.rentalFormInput(early), false);
  const shown = calculations.rentalPropertyResult(early, rentalAud);
  assert.equal(shown.rows.length, 3);
  assert.match(shown.note, /The effect on tax is worked from 2024-25 only/);
});

// The command this page ports, run on the same cases: see the fixture's engine line.
test('rental property agrees with the australian-accounting command on every differential case', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./rental-property-engine-differential.json', import.meta.url), 'utf8'));
  assert.ok(cases.length > 250);
  const f = (v) => (v === null || v === undefined ? null : Number(v).toFixed(2));
  for (const c of cases) {
    if (c.refused) {
      assert.equal(rentalCode(c.call), c.refused, c.source);
      continue;
    }
    assert.equal(rentalCode(c.call), 'computed', c.source);
    const r = calculations.rentalProperty(c.call);
    assert.deepEqual(Object.fromEntries(Object.entries(r.amounts).map(([k, v]) => [k, f(v)])),
      Object.fromEntries(Object.entries(c.amounts).map(([k, v]) => [k, f(v)])), c.source);
    assert.deepEqual(r.loans.map((l) => f(l.deduction)), c.loans.map(f), c.source);
    assert.deepEqual(r.capitalWorks.map((w) => [w.rate, w.usePeriodDays, f(w.undeducted), w.daysUsed, f(w.deduction)]),
      c.capital_works.map((w) => [w[0], w[1] ?? null, f(w[2]), w[3] ?? null, f(w[4])]), c.source);
    assert.deepEqual(r.assets.map((a) => [f(a.deduction), a.why !== null]), c.depreciating_assets.map((a) => [f(a[0]), a[1]]), c.source);
  }
});

// The ASIC fees page: its example, its fee table against the engine, the late fee month counted under
// the Acts Interpretation Act 1901 s 2G(1) and s 36(1) item 6, and its refusals. Amounts are ASIC's fee
// data read 22 November 2026 (SHA-256 03281f57...866da); the Rust oracle types them separately.
const asicHtml = readFileSync(new URL('../_includes/calculators/asic-fees.html', import.meta.url), 'utf8');
const asicAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const asicLate = (due, received, fee = 'late-review-payment') => calculations.asicFee({ fee, due, received });

test('the ASIC fees page opens on a payment exactly one month late and dates its sources', () => {
  const example = asicHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(asicHtml);
  const result = calculations.asicFeesResult((name) => fields[name] ?? '', asicAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  for (const cited of ['(Compilation No. 11), Schedule 1 Part 3 items 1 and 2', '(Compilation No. 41), Schedule 2 item 14, read 22 November 2026',
    'sections 2G and 36 of the', 'Both pages say GST does not apply to ASIC fees.', 'GST does not apply to ASIC fees.</p>']) {
    assert.ok(asicHtml.includes(cited), cited);
  }
});

test('the ASIC fees table and the form state the engine’s amounts and codes', () => {
  const table = [...asicHtml.matchAll(/<tr><th scope="row">([^<]+)<\/th><td>([^<]+)<\/td><td>\$([\d,]+)<\/td>/g)]
    .map(([, name, code, amount]) => [name, code.replace(', ', ' or '), Number(amount.replace(',', ''))]);
  const fixed = Object.entries(calculations.ASIC_FEES).filter(([, fee]) => fee.amount !== null);
  for (const [key, fee] of fixed) {
    assert.ok(table.some(([name, code, amount]) => name === fee.name && code === fee.code && amount === fee.amount), key);
    assert.match(asicHtml, new RegExp(`<option value="${key}"`), key);
  }
  const late = table.filter(([name]) => name.startsWith('Late'));
  assert.deepEqual(late.map(([, code, amount]) => [code, amount]), [['LPF1_ETM', 102], ['LPF2_ETM', 428], ['LPF1_ETM', 102], ['LPF2_ETM', 428]]);
  assert.deepEqual(calculations.ASIC_LATE_FEES, { within: 102, beyond: 428 });
  assert.equal(table.length, fixed.length + late.length);
  // Corporations (Fees) Regulations 2001 (Compilation No. 41) Sch 2 item 1(a) covers company registration I01/I02.
  assert.equal(calculations.ASIC_FEES['company-share-capital'].item, 'Corporations (Fees) Regulations 2001, Schedule 2 item 1(a)(i)');
  assert.equal(calculations.ASIC_FEES['company-no-share-capital'].item, 'Corporations (Fees) Regulations 2001, Schedule 2 item 1(a)(ii)');
  assert.match(asicHtml, /Corporations \(Fees\) Regulations 2001, Schedule 2 item 1\(a\)\(i\)/);
  assert.match(asicHtml, /Schedule 2 item 1\(a\)\(ii\)/);
  assert.doesNotMatch(asicHtml, /Schedule 1 item 1\(a\)/);
});

test('ASIC late fees count the month from the day after the due date, for every due date in 2026-27', () => {
  // s 2G(1): a month starting on day d ends before day d of the next month, or at its end if it has none.
  const iso = (time) => new Date(time).toISOString().slice(0, 10);
  const day = 86400000;
  for (let due = Date.UTC(2026, 5, 1); due <= Date.UTC(2027, 5, 30); due += day) {
    const start = new Date(due + day);
    const length = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 2, 0)).getUTCDate();
    const ends = start.getUTCDate() <= length ? Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, start.getUTCDate()) - day
      : Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, length);
    assert.equal(iso(calculations.firstMonthEnds(due / day) * day), iso(ends), iso(due));
  }
  // A month-end due date: the month runs to the end of the next month, not to the same day number.
  assert.deepEqual([asicLate('2026-11-30', '2026-12-31').amount, asicLate('2027-04-30', '2027-05-31').firstMonthEnds], [102, '2027-05-31']);
  assert.equal(asicLate('2026-09-30', '2026-10-30').firstMonthEnds, '2026-10-31');
});

test('ASIC late fees refuse what the page does not decide', () => {
  const refused = (call) => {
    try {
      calculations.asicFee(call);
    } catch (error) {
      return error.message;
    }
    return 'computed';
  };
  for (const date of ['', '2026-02-30', '2026-9-15', '15/09/2026', 'NaN', '1899-12-31']) {
    assert.equal(refused({ fee: 'late-lodgement', due: date, received: '2026-10-01' }), 'Enter a real date as YYYY-MM-DD.', date);
    assert.equal(refused({ fee: 'late-lodgement', due: '2026-09-15', received: date }), 'Enter a real date as YYYY-MM-DD.', date);
  }
  for (const fee of ['', 'late', 'toString', '__proto__']) assert.equal(refused({ fee }), 'Choose a fee.', fee);
  // The boundaries themselves compute: the due date is not late and the month's last day is within it.
  for (const received of ['2026-09-15', '2026-10-15']) {
    assert.equal(refused({ fee: 'late-review-payment', due: '2026-09-15', received }), 'computed', received);
  }
  // A Sunday due date refuses payments to the Wednesday after it; the Thursday is late.
  assert.match(refused({ fee: 'late-review-payment', due: '2026-08-16', received: '2026-08-19' }), /^The due date is a Saturday or Sunday/);
  assert.equal(refused({ fee: 'late-review-payment', due: '2026-08-16', received: '2026-08-20' }), 'computed');
  assert.deepEqual(asicLate('2026-08-16', '2026-08-20').amount, 102);
  // A Saturday month end refuses payments to the Wednesday after it (31 October 2026 is a Saturday).
  assert.match(refused({ fee: 'late-review-payment', due: '2026-09-30', received: '2026-11-04' }), /^The first month after the due date ends/);
  assert.equal(refused({ fee: 'late-review-payment', due: '2026-09-30', received: '2026-11-05' }), 'computed');
  assert.deepEqual(asicLate('2026-09-30', '2026-11-05').amount, 428);
  // A Saturday due date that moves to Wednesday 3 March 2027 would end the first month as late as
  // Wednesday 7 April (3 April is a Saturday), so a receipt from 28 March to 7 April is refused.
  assert.equal(asicLate('2027-02-27', '2027-03-27').amount, 102);
  assert.match(refused({ fee: 'late-review-payment', due: '2027-02-27', received: '2027-04-01' }), /^The due date is a Saturday or Sunday, so the first month/);
  assert.match(refused({ fee: 'late-review-payment', due: '2027-02-27', received: '2027-04-07' }), /^The due date is a Saturday or Sunday, so the first month/);
  assert.equal(refused({ fee: 'late-review-payment', due: '2027-02-27', received: '2027-04-08' }), 'computed');
  assert.equal(asicLate('2027-02-27', '2027-04-08').amount, 428);
  // A due date and a received date either side of 1 July are refused.
  assert.match(refused({ fee: 'late-review-payment', due: '2026-06-30', received: '2026-07-01' }), /^This page holds ASIC’s 2026-27 amounts/);
  // Fixed fees ignore the dates.
  assert.equal(calculations.asicFee({ fee: 'business-name-3', due: 'x', received: 'y' }).amount, 108);
  const blank = calculations.asicFeesResult((name) => ({ fee: 'review-public', due: '', received: '' })[name] ?? '', asicAud);
  assert.deepEqual(blank.rows, [['ASIC fee, no GST', '$1,591.00']]);
});

// The luxury car tax page: how each call and result reads, its form, the thresholds the site's
// other car pages hold and the command it ports, run on the same cases.
const lctHtml = readFileSync(new URL('../_includes/calculators/luxury-car-tax.html', import.meta.url), 'utf8');
Object.assign(INPUTS, { luxuryCarTax: (x) => calculations.lctInputsText(x, ftcAud) });
Object.assign(FORM_CALLS, { luxuryCarTax: (f) => [calculations.lctFormInput((name) => f[name] ?? '')] });
Object.assign(ENGINE_LABELS, { luxuryCarTax: { onSales: 'luxury car tax on sales', increasing: 'increasing adjustments',
  decreasing: 'decreasing adjustments', label1e: (v) => `label 1E ${dollars(v)}`, label1f: (v) => `label 1F ${dollars(v)}`,
  onImportations: 'on importations', refunds: 'refunds' } });
const lctCode = (input) => {
  try {
    calculations.luxuryCarTax(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};
const lctForm = (change = {}) => {
  const fields = { ...formDefaults(lctHtml), ...change };
  return calculations.lctFormInput((name) => fields[name] ?? '');
};

test('the luxury car tax page opens on the result its calculation gives, and dates its sources', () => {
  const example = lctHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" %\}/);
  const fields = formDefaults(lctHtml);
  const result = calculations.luxuryCarTaxResult((name) => fields[name] ?? '', ftcAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note],
    [...example.slice(1), undefined]);
  assert.equal(result.rows[result.principal][0], 'Label 1E on the BAS, in whole dollars');
  assert.equal((lctHtml.match(/read 22 November 2026/g) ?? []).length, 6);
  const years = [...lctHtml.match(/<select name="year"[^>]*>(.*?)<\/select>/s)[1].matchAll(/value="([^"]+)"/g)].map(([, y]) => y);
  assert.deepEqual(years, [...calculations.LCT_YEARS].reverse());
  const supplied = [...lctHtml.match(/<select name="supplied-1"[^>]*>(.*?)<\/select>/s)[1].matchAll(/value="([^"]*)"/g)].map(([, y]) => y);
  assert.deepEqual(supplied, ['', ...calculations.LCT_THRESHOLDS.map(([y]) => y).reverse()]);
});

// QC38161's table is held once here; the vehicle classifier, the novated lease and the electric
// car FBT pages hold their own copies of some years.
test('luxury car tax thresholds agree with every other copy on the site', async () => {
  const table = Object.fromEntries(calculations.LCT_THRESHOLDS.map(([y, efficient, general]) => [y, { efficient, general }]));
  const { FUEL_EFFICIENT_THRESHOLD } = await import('../assets/novated-lease.mjs');
  for (const [year, limit] of [...Object.entries(FUEL_EFFICIENT_THRESHOLD), ...Object.entries(FUEL_EFFICIENT_THRESHOLDS)]) {
    assert.equal(table[year].efficient, limit, year);
  }
  const vehicle = readFileSync(new URL('../_includes/calculators/vehicle-class.html', import.meta.url), 'utf8');
  const radios = [...vehicle.matchAll(/name="year" value="([^"]+)" data-car-limit="\d+" data-fuel-efficient="(\d+)" data-other="(\d+)"/g)];
  assert.ok(radios.length >= 2);
  for (const [, year, efficient, general] of radios) assert.deepEqual(table[year], { efficient: Number(efficient), general: Number(general) }, year);
});

test('the luxury car tax form sends only the fields each line’s kind takes', () => {
  assert.deepEqual(lctForm({ 'earlier-2': '50', 'attributed-1': '9', 'borne-1': '1' }).lines, [
    { kind: 'sale', luxury_car_tax_value: '88000', fuel_consumption_litres_per_100km: null },
    { kind: 'importation', luxury_car_tax_value: '101500', fuel_consumption_litres_per_100km: null }]);
  // The item 4(2) answer goes only where it decides the rating; a blank one there is refused.
  assert.equal(lctForm({ 'rating-1': '5', 'used-before-1': 'yes' }).lines[0].used_before_1_july_2025, true);
  assert.equal(lctForm({ 'rating-1': '8', 'used-before-1': 'yes' }).lines[0].used_before_1_july_2025, undefined);
  assert.equal(lctForm({ year: '2024-25', 'rating-1': '5', 'used-before-1': 'no' }).lines[0].used_before_1_july_2025, undefined);
  assert.equal(lctCode(lctForm({ 'rating-1': '5' })), 'input.missing_field');
  // An adjustment's supply year is never assumed.
  const adjustment = { 'kind-3': 'price_adjustment', 'value-3': '90000', 'attributed-3': '0' };
  assert.equal(lctCode(lctForm(adjustment)), 'input.missing_field');
  assert.deepEqual(lctForm({ ...adjustment, 'supplied-3': '2024-25', 'earlier-3': '' }).lines[2], { kind: 'price_adjustment', supplied_in: '2024-25',
    corrected_luxury_car_tax_value: '90000', fuel_consumption_litres_per_100km: null, previously_attributed_lct: '0' });
  const refund = { 'kind-1': 'refund', 'supplied-1': '2025-26', 'claimant-1': 'primary_producer', 'eligible-1': 'no', 'borne-1': '5' };
  assert.deepEqual(lctForm({ ...refund, 'kind-2': 'change_of_use_decreasing', 'on-supply-2': '10' }).lines,
    [{ kind: 'refund', supplied_in: '2025-26', claimant: 'primary_producer', refund_eligible_car: false, lct_borne: '5' },
      { kind: 'change_of_use_decreasing', lct_payable_on_supply: '10' }]);
  // A refund's claimant, eligibility and supply year are never assumed, as the command's are not (AA #930).
  assert.equal(lctCode(lctForm({ ...refund, 'claimant-1': '' })), 'input.missing_field');
  assert.equal(lctCode(lctForm({ ...refund, 'eligible-1': '' })), 'input.missing_field');
  assert.equal(lctForm({ ...refund, 'supplied-1': '' }).lines[0].supplied_in, undefined);
  assert.throws(() => calculations.luxuryCarTax(lctForm({ ...refund, 'supplied-1': '' })),
    { code: 'input.missing_field', message: 'Line 1: choose the financial year the car was supplied or imported in.' });
  assert.equal(calculations.luxuryCarTax(lctForm({ ...refund, 'claimant-1': 'tourism_operator', 'eligible-1': 'yes' })).refunds, 5);
  // Lines fill in order, so the command's line numbers are the form's.
  assert.throws(() => lctForm({ 'kind-1': '' }), { message: 'Fill line 1 before line 2.' });
  assert.throws(() => lctForm({ 'kind-1': '', 'kind-2': '' }), { message: 'Choose what at least one line is.' });
});

test('a luxury car tax price adjustment states its corrected tax after the earlier tax, and an unchanged one no adjustment', () => {
  const fields = { ...formDefaults(lctHtml), 'kind-2': 'price_adjustment', 'supplied-2': '2026-27', 'value-2': '88000', 'earlier-2': '1000',
    'attributed-2': '1157.30' };
  const [text, amount] = calculations.luxuryCarTaxResult((name) => fields[name] ?? '', ftcAud).rows[1];
  assert.equal(text, 'Line 2: price adjustment, corrected value $88,000.00, threshold $80,809 for 2026-27, $7,191.00 over, '
    + 'corrected tax $1,157.30 after $1,000.00 already payable on the car against $1,157.30 attributed: no adjustment');
  assert.equal(amount, '$0.00');
});

test('luxury car tax rounds half up to the cent and drops the cents at 1E and 1F', () => {
  const sale = (value) => ({ kind: 'sale', luxury_car_tax_value: value, fuel_consumption_litres_per_100km: null });
  // $0.05 over is $0.015 of tax, $0.02; $0.01 over is $0.003, nil.
  const r = calculations.luxuryCarTax({ year: '2026-27', lines: [sale('80809.05'), sale('80809.01'), sale('80809.00')] });
  assert.deepEqual(r.lines.map((l) => l.payable), [0.02, 0, 0]);
  const labels = calculations.luxuryCarTax({ year: '2026-27', lines: [sale('80812.30'), { kind: 'change_of_use_decreasing', lct_payable_on_supply: '1.99' }] });
  assert.deepEqual([labels.onSales, labels.label1e, labels.decreasing, labels.label1f], [0.99, 0, 1.99, 1]);
});

// The command this page ports, run on the same cases: see the fixture's engine line.
test('luxury car tax agrees with the australian-accounting command on every differential case', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./luxury-car-tax-engine-differential.json', import.meta.url), 'utf8'));
  assert.ok(cases.length > 300);
  assert.match(lctHtml, new RegExp(`the ATO’s examples and ${cases.length} test cases`));
  const fixed = (v) => v.toFixed(2);
  for (const { source, call, amounts, refused } of cases) {
    if (refused) {
      assert.equal(lctCode(call), refused, source);
      continue;
    }
    const r = calculations.luxuryCarTax(call);
    assert.deepEqual({ lct_on_sales: fixed(r.onSales), increasing_adjustments: fixed(r.increasing), decreasing_adjustments: fixed(r.decreasing),
      label_1e: fixed(r.label1e), label_1f: fixed(r.label1f), lct_on_importations: fixed(r.onImportations), refunds: fixed(r.refunds),
      lines: r.lines.map((l) => [l.threshold === undefined ? null : String(l.threshold), l.kind === 'price_adjustment'
        ? (l.decreasing === undefined ? fixed(l.increasing) : `-${fixed(l.decreasing)}`)
        : fixed({ sale: l.payable, importation: l.tax, change_of_use_increasing: l.increasing, change_of_use_decreasing: l.decreasing, refund: l.refund }[l.kind])]),
      rates: [String(r.threshold), String(r.fuelEfficientLimit)], warnings: r.warnings.length > 0 }, amounts, source);
  }
});

// The first home owner grant page: how each call and result reads, its form, and the duty it
// shows beside the grant, which is the transfer duty calculator's own figure.
const fhogHtml = calculatorInclude('first-home-owner-grant');
Object.assign(INPUTS, { firstHomeOwnerGrant: (x) => calculations.fhogInputsText(x, dollars) });
Object.assign(FORM_CALLS, { firstHomeOwnerGrant: (f) => [calculations.fhogFormInput((name) => f[name] ?? '', (name) => f[name] === true)] });
Object.assign(ENGINE_LABELS, { firstHomeOwnerGrant: { grant: (v) => `grant ${dollars(v)}`, reason: (v) => v } });
// The tests below state the facts only some transactions need unless they test them.
const fhogResult = (change = {}, facts = {}) => {
  const fields = { ...formDefaults(fhogHtml), 'wa-location': 'south', 'fact-contract': true, 'fact-nt': true, 'fact-tas': true, ...change };
  const scale = transferDutyScales[fields.jurisdiction];
  return calculations.firstHomeOwnerGrantResult((name) => fields[name] ?? '', (name) => facts[name] ?? fields[name] === true, scale,
    calculations.firstHomeDuty, ftcAud);
};

test('the first home owner grant page opens on the result its calculation gives, and dates its sources', () => {
  const example = fhogHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" %\}/);
  const result = fhogResult();
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal)], example.slice(1));
  assert.equal((fhogHtml.match(/read 22 November 2026/gi) ?? []).length, 8);
  const date = fhogHtml.match(/<input id="first-home-owner-grant-date"[^>]*>/)[0];
  assert.match(date, new RegExp(`min="${calculations.FHOG_FIRST}" max="${calculations.FHOG_LAST}"`));
  assert.deepEqual(Object.keys(calculations.FHOG).sort(), Object.keys(PLACES).sort());
  assert.deepEqual([...fhogHtml.matchAll(/name="fact-([a-z]+)"/g)].map(([, f]) => f), [...calculations.FHOG_FACTS, ...calculations.FHOG_CASE_FACTS]);
  assert.deepEqual([...fhogHtml.matchAll(/name="home" value="([a-z]+)"/g)].map(([, h]) => h), [...calculations.FHOG_HOMES]);
});

test('the first home owner grant page gives no result for a contract date not on the calendar', () => {
  // A browser without a date picker passes the typed text; the page shows the thrown message in place of a result.
  assert.throws(() => fhogResult({ date: '2026-02-30' }), { message: 'Not computed: 2026-02-30 is not a calendar date.' });
});

test('the first home owner grant shows the transfer duty calculator’s first home buyer figures beside it', () => {
  const duty = (result) => result.rows.filter(([label]) => /duty/.test(label)).map((row) => row.join('|'));
  // NSW 2026-27 reduced rate table: $9,796.75 on $850,000; general duty $32,437.
  assert.deepEqual(duty(fhogResult({ value: '850000' })), ['Transfer duty for an eligible first home buyer|$9,796.75',
    'General transfer duty on the same value|$32,437.00']);
  assert.equal(fhogResult({ value: '850000' }).rows[0][1], '$0.00: the value is over the New South Wales cap');
  // By hand on the duty page: $24,713.33 in Victoria and $16,150 in Western Australia on $700,000; QRO's $6,555 on $730,000.
  assert.equal(duty(fhogResult({ jurisdiction: 'AU-VIC', date: '2025-09-01', value: '700000' }))[0], 'Transfer duty for an eligible first home buyer|$24,713.33');
  assert.equal(duty(fhogResult({ jurisdiction: 'AU-WA', value: '700000' }))[0], 'Transfer duty for an eligible first home buyer|$16,150.00');
  const qld = fhogResult({ jurisdiction: 'AU-QLD', date: '2025-10-01', home: 'established', value: '730000' });
  assert.equal(qld.rows[0][1], '$0.00: the grant is for a new home only');
  assert.equal(duty(qld)[0], 'Transfer duty for an eligible first home buyer|$6,555.00');
  assert.equal(duty(fhogResult({ jurisdiction: 'AU-NT', date: '2026-09-01', value: '1200000' }))[0],
    'Transfer duty for an eligible first home buyer|no concession for this home, so general duty applies');
  // A built home's duty falls on the land; a contract before the duty rates' first day gets the grant alone.
  assert.match(duty(fhogResult({ home: 'built', date: '2025-08-01', value: '750000' }))[0], /^Transfer duty\|not computed: duty on a building contract/);
  for (const [place, date, from] of [['AU-NSW', '2026-06-30', '1 July 2026'], ['AU-WA', '2026-05-06', '7 May 2026'], ['AU-TAS', '2026-06-30', '1 July 2026'],
    ['AU-ACT', '2026-06-30', '1 July 2026']]) {
    const r = fhogResult({ jurisdiction: place, date });
    assert.equal(r.rows.length, 4, place);
    assert.match(r.rows[3][1], new RegExp(`cover contracts from ${from}$`), place);
  }
  for (const place of ['AU-VIC', 'AU-QLD', 'AU-SA', 'AU-NT']) assert.equal(fhogResult({ jurisdiction: place, date: '2025-07-01' }).rows.length, 5, place);
  assert.equal(fhogResult({ jurisdiction: 'AU-WA', date: '2026-05-07' }).rows.length, 5);
});

test('the first home owner grant refuses an unstated fact and a date outside the sources, and pays NSW the lesser of the consideration', () => {
  for (const fact of calculations.FHOG_FACTS) {
    assert.throws(() => fhogResult({}, { [`fact-${fact}`]: false }), /^Error: Not computed: the grant and the first home buyer duty need every eligibility fact stated/);
  }
  assert.throws(() => calculations.firstHomeOwnerGrant({ place: 'AU-NSW', date: '2026-08-01', home: 'bought', value: '500000' }), /not stated: every applicant/);
  for (const date of ['2025-06-30', '2026-11-23', '', '2026-8-1']) assert.throws(() => fhogResult({ date }), /choose a contract date from 1 July 2025 to 22 November 2026/, date);
  // NSW s 18(4): no more than the consideration, which s 13(7)(a) makes the purchase price. The australian-accounting
  // command first-home-owner-grant still refuses a NSW consideration below the grant.
  assert.equal(fhogResult({ value: '9999' }).rows[0][1], '$9,999.00: the grant cannot be more than the consideration');
  assert.equal(fhogResult({ value: '10000' }).rows[0][1], '$10,000.00');
  // Tasmania's section 18(1) gives the lesser of the consideration and the amount.
  const tasmania = () => fhogResult({ jurisdiction: 'AU-TAS', value: '19999' }).rows[0][1];
  assert.doesNotThrow(tasmania);
  assert.equal(tasmania(), '$19,999.00: the grant cannot be more than the consideration');
  assert.equal(fhogResult({ jurisdiction: 'AU-QLD', value: '29999' }).rows[0][1], '$29,999.00: the grant cannot be more than the consideration');
  assert.equal(fhogResult({ jurisdiction: 'AU-QLD', value: '30000' }).rows[0][1], '$30,000.00');
  assert.equal(fhogResult({ jurisdiction: 'AU-SA', value: '14999' }).rows[0][1], '$14,999.00: the grant cannot be more than the consideration');
  // The ACT has no grant, so a value below any amount still gives nil.
  assert.equal(fhogResult({ jurisdiction: 'AU-ACT', value: '1' }).rows[0][1], '$0.00: the Australian Capital Territory has paid none since 1 July 2019');
  assert.throws(() => fhogResult({ value: '600000.50' }), { message: 'Enter a whole number between 1 and 1000000000.' });
  assert.throws(() => fhogResult({ home: 'vacant' }), { message: 'Choose a home bought, built or established.' });
});

// Where the Victorian, Western Australian and Northern Territory Acts, read 24 November 2026, give what the
// page refused or paid nil for (found comparing australian-accounting PR 836's command over 8,640 cases).
const fhogGrant = (change) => fhogResult(change).rows[0][1];
test('the first home owner grant pays $10,000 for an NT established home bought from 1 July to 30 September 2025', () => {
  // NT s 13(1)(a)(iii) and s 18(3D)(b): an established home bought from 1 October 2024 to 30 September 2025
  // gets $10,000; s 13(1)(a)(iv): a new home only from 1 October 2025. The replacement fact still applies.
  assert.equal(fhogGrant({ jurisdiction: 'AU-NT', date: '2025-07-01', home: 'established', value: '500000' }), '$10,000.00');
  assert.equal(fhogGrant({ jurisdiction: 'AU-NT', date: '2025-09-30', home: 'established', value: '500000' }), '$10,000.00');
  assert.equal(fhogGrant({ jurisdiction: 'AU-NT', date: '2025-09-30', home: 'established', value: '10001' }), '$10,000.00');
  assert.equal(fhogGrant({ jurisdiction: 'AU-NT', date: '2025-10-01', home: 'established', value: '500000' }), '$0.00: the grant is for a new home only');
  assert.equal(fhogGrant({ jurisdiction: 'AU-NT', date: '2025-09-30', value: '500000' }), '$50,000.00');
  assert.throws(() => fhogResult({ jurisdiction: 'AU-NT', date: '2025-08-01', home: 'established', 'fact-nt': false }), /replaces none signed before 1 October 2024/);
});

test('the first home owner grant pays the lesser of the consideration and the amount in Victoria, Western Australia and the NT', () => {
  // Vic s 18(1A), WA s 19(2CA) and NT s 18(1).
  for (const change of [{ jurisdiction: 'AU-VIC' }, { jurisdiction: 'AU-WA', 'wa-location': 'north' }, { jurisdiction: 'AU-NT' },
    { jurisdiction: 'AU-NT', date: '2025-08-01', home: 'established' }]) {
    assert.doesNotThrow(() => fhogGrant({ ...change, value: '8000' }), JSON.stringify(change));
    assert.equal(fhogGrant({ ...change, value: '8000' }), '$8,000.00: the grant cannot be more than the consideration', JSON.stringify(change));
  }
  assert.equal(fhogGrant({ jurisdiction: 'AU-NT', value: '49999' }), '$49,999.00: the grant cannot be more than the consideration');
});

// NSW s 13B(1) and (2), Qld s 5(6) to (8) and WA s 14AC(2) and (3) test the cap on a value that can differ from the
// consideration, which still limits the grant (NSW s 18(4), Qld s 20(1), WA s 19(2CA)). The vectors are australian-accounting PR 836's
// (head b81fa1c1, the_cap_value_is_kept_apart_from_the_consideration), all dated 1 August 2026.
test('the first home owner grant tests the Qld and WA caps on the value given, and limits the grant to the consideration', () => {
  const lesser = 'the grant cannot be more than the consideration';
  const qld = (home, value, cap) => fhogGrant({ jurisdiction: 'AU-QLD', home, value: String(value), 'cap-value': String(cap) });
  const wa = (home, value, cap) => fhogGrant({ jurisdiction: 'AU-WA', 'wa-location': 'south', home, value: String(value), 'cap-value': String(cap) });
  // A value above the price raises no grant above the consideration.
  assert.equal(qld('bought', 20000, 100000), `$20,000.00: ${lesser}`);
  assert.equal(wa('bought', 5000, 100000), `$5,000.00: ${lesser}`);
  // Qld s 5(7): a price under $750,000 on a home and land valued at $750,000 or more.
  assert.equal(qld('bought', 700000, 750000), '$0.00: the value is $750,000 or more');
  assert.equal(qld('bought', 700000, 749999), '$30,000.00');
  // A home bought is tested on the greater of the price and the value.
  assert.equal(qld('bought', 750000, 600000), '$0.00: the value is $750,000 or more');
  assert.equal(wa('bought', 800001, 700000), '$0.00: the value is over the Western Australia cap');
  assert.equal(wa('bought', 700000, 800001), '$0.00: the value is over the Western Australia cap');
  assert.equal(wa('bought', 700000, 800000), '$10,000.00');
  // A home built is tested on the value given alone: the contract and the land's value.
  assert.equal(qld('built', 760000, 740000), '$30,000.00');
  assert.equal(qld('built', 700000, 750000), '$0.00: the value is $750,000 or more');
  assert.equal(wa('built', 820000, 800000), '$10,000.00');
  assert.equal(wa('built', 700000, 800001), '$0.00: the value is over the Western Australia cap');
  // NSW s 13B(1)(a): a home bought is tested on the greater of the price and the unencumbered value, either side of
  // $600,000 by each measure; s 13B(1)(b) and (2): a home built on the contract plus the land at the greater of its price
  // and its unencumbered value, so on the greater of the total value and the value the cap tests, against $750,000.
  const nsw = (home, value, cap) => fhogGrant({ home, value: String(value), 'cap-value': String(cap) });
  const overNsw = '$0.00: the value is over the New South Wales cap';
  assert.doesNotThrow(() => nsw('bought', 590000, 600001), 'New South Wales takes the value the cap tests');
  assert.equal(nsw('bought', 590000, 600000), '$10,000.00');
  assert.equal(nsw('bought', 590000, 600001), overNsw);
  assert.equal(nsw('bought', 600000, 590000), '$10,000.00');
  assert.equal(nsw('bought', 600001, 590000), overNsw);
  assert.equal(nsw('bought', 5000, 100000), `$5,000.00: ${lesser}`);
  // Land bought for $400,000 and worth $380,000, under a $360,000 contract: $760,000 by s 13B(2) is over $750,000.
  assert.equal(nsw('built', 760000, 740000), overNsw);
  assert.equal(nsw('built', 750000, 740000), '$10,000.00');
  assert.equal(nsw('built', 750001, 740000), overNsw);
  assert.equal(nsw('built', 740000, 750000), '$10,000.00');
  assert.equal(nsw('built', 740000, 750001), overNsw);
  assert.equal(nsw('built', 700000, 750001), overNsw);
  // Without a value the total value is tested, as before.
  assert.equal(fhogGrant({ jurisdiction: 'AU-QLD', value: '20000' }), `$20,000.00: ${lesser}`);
  // Elsewhere the value is refused; it must be a whole number of dollars. The australian-accounting command
  // first-home-owner-grant also refuses it in New South Wales, whose s 13B the page follows, as the page says.
  assert.throws(() => fhogResult({ jurisdiction: 'AU-VIC', 'cap-value': '700000' }),
    /the value the cap tests is taken only in New South Wales, Queensland and Western Australia; clear it for Victoria/);
  for (const cap of ['0', '1000000001', '700000.50', '-1']) {
    assert.throws(() => fhogResult({ jurisdiction: 'AU-QLD', 'cap-value': cap }), { message: 'Enter a whole number between 1 and 1000000000.' }, cap);
  }
  assert.match(fhogResult({ jurisdiction: 'AU-QLD', 'cap-value': '700000' }).inputs, /total value \$600,000\.00, value the cap tests \$700,000\.00, /);
  assert.match(fhogHtml, /The cap tests the greater of the price and the unencumbered value of the home and land, or for a home built the contract and the land’s value; enter that value where it differs\./);
  assert.match(fhogHtml, /for a home built, the contract plus the land at the greater of its price and its unencumbered value \(section 13B\(2\)\)/);
  assert.match(fhogHtml, /command <code>first-home-owner-grant<\/code> still refuses a New South Wales value the cap tests and a New South Wales consideration below the grant/);
});

test('the first home owner grant says which amounts the cap tested, so a price alone never reads as within the cap', () => {
  const capRow = (change) => Object.fromEntries(fhogResult(change).rows)['Value cap'];
  const tested = (change) => capRow(change).split(', tested on ')[1];
  const priceAlone = 'the price alone: no grant if the unencumbered value is outside the cap';
  // NSW s 13B(1)(a) with s 13A(2)(b): $590,000 paid for a home worth $600,001 unencumbered gets nil; without that value
  // the grant shows, but beside the caveat.
  assert.equal(fhogGrant({ value: '590000' }), '$10,000.00');
  assert.equal(tested({ value: '590000' }), priceAlone);
  assert.equal(tested({ jurisdiction: 'AU-QLD' }), priceAlone);
  assert.equal(tested({ jurisdiction: 'AU-WA' }), priceAlone);
  assert.equal(tested({ value: '590000', 'cap-value': '600000' }), 'the greater of the total value and the value the cap tests');
  assert.equal(tested({ home: 'built', value: '740000', 'cap-value': '750000' }), 'the greater of the total value and the value the cap tests');
  assert.equal(tested({ home: 'built', value: '740000' }), 'the total value alone: no grant if the contract plus the greater of the land’s price and its unencumbered value is outside the cap');
  const qldBuilt = 'the total value alone: no grant if the contract plus the land’s value is outside the cap';
  assert.equal(tested({ jurisdiction: 'AU-QLD', home: 'built' }), qldBuilt);
  assert.equal(tested({ jurisdiction: 'AU-WA', home: 'built' }), qldBuilt);
  assert.equal(tested({ jurisdiction: 'AU-QLD', home: 'built', 'cap-value': '700000' }), 'the value the cap tests');
  assert.equal(tested({ jurisdiction: 'AU-QLD', 'cap-value': '700000' }), 'the greater of the total value and the value the cap tests');
  assert.equal(tested({ jurisdiction: 'AU-VIC' }), 'the total value');
  assert.equal(tested({ jurisdiction: 'AU-VIC', home: 'built', 'contract-price': '300000' }), 'the building contract price');
  // An over-cap result still says what was tested; no cap, no row.
  assert.equal(tested({ value: '600001' }), priceAlone);
  assert.equal(capRow({ value: '590000' }), `up to $600,000, tested on ${priceAlone}`);
  for (const change of [{ jurisdiction: 'AU-SA' }, { jurisdiction: 'AU-NT' }, { jurisdiction: 'AU-ACT' }, { home: 'established' }]) {
    assert.equal(tested(change), undefined, JSON.stringify(change));
    assert.equal(capRow(change), 'none', JSON.stringify(change));
  }
});

test('the first home owner grant does not test a Victorian home built against $750,000 of land and building', () => {
  // Vic s 13(1A) and (7)(b): for a home built the cap is on the building work's consideration alone, so a land
  // and building total over $750,000 is not computed; a total within it is, and a home bought keeps the cap.
  assert.throws(() => fhogResult({ jurisdiction: 'AU-VIC', home: 'built', value: '750001' }), /the Victorian cap applies to the consideration for the building work/);
  assert.equal(fhogGrant({ jurisdiction: 'AU-VIC', home: 'built', value: '750000' }), '$10,000.00');
  assert.equal(fhogGrant({ jurisdiction: 'AU-VIC', value: '750001' }), '$0.00: the value is over the Victoria cap');
});

// A home built's consideration is the total payable for the building work (Qld schedule 'consideration' (b),
// WA s 14AB(b), NSW, Vic, SA and Tas s 13(7)(b), NT s 13(8)(b)), and each Act read pays the lesser of it and the
// amount (NSW s 18(4), read 30 November 2026; Qld s 20(1), Vic s 18(1A), WA s 19(2CA), SA, Tas and NT s 18(1), read
// 24 November 2026).
test('the first home owner grant pays a home built its contract price when that is below the grant', () => {
  const priced = (place, price, change = {}) => fhogResult({ jurisdiction: place, home: 'built', value: '400000', 'contract-price': String(price),
    'fact-contract': false, ...change }).rows[0][1];
  const paid = (place, price, expected, change = {}) => {
    assert.doesNotThrow(() => priced(place, price, change), `${place} ${price}`);
    assert.equal(priced(place, price, change), expected, `${place} ${price}`);
  };
  const lesser = (n) => `$${n.toLocaleString('en-AU')}.00: the grant cannot be more than the consideration`;
  const paying = [['AU-NSW', 10000], ['AU-QLD', 30000], ['AU-VIC', 10000], ['AU-WA', 10000], ['AU-SA', 15000], ['AU-TAS', 20000], ['AU-NT', 50000]];
  for (const [place, amount] of paying) {
    paid(place, 1, lesser(1));
    paid(place, amount - 1, lesser(amount - 1));
    paid(place, amount, `$${amount.toLocaleString('en-AU')}.00`);
    paid(place, amount + 1, `$${amount.toLocaleString('en-AU')}.00`);
  }
  paid('AU-TAS', 29999, lesser(29999), { date: '2026-06-01' });
  paid('AU-ACT', 5000, '$0.00: the Australian Capital Territory has paid none since 1 July 2019');
  // Vic s 13(1A): the cap tests the contract price, so $900,000 of land and building is computed with it.
  paid('AU-VIC', 750000, '$10,000.00', { value: '900000' });
  paid('AU-VIC', 750001, '$0.00: the value is over the Victoria cap', { value: '900000' });
  // The land and contract total still meets the NSW, Qld and WA caps.
  paid('AU-NSW', 400000, '$0.00: the value is over the New South Wales cap', { value: '750001' });
  paid('AU-QLD', 20000, '$0.00: the value is $750,000 or more', { value: '750000' });
  paid('AU-WA', 5000, '$0.00: the value is over the Western Australia cap', { value: '800001' });
  assert.match(fhogResult({ home: 'built', 'contract-price': '300000' }).inputs, /building contract price \$300,000\.00, /);
  assert.throws(() => priced('AU-SA', 400001), /cannot be more than the total value, which includes it/);
  assert.throws(() => priced('AU-SA', 5000, { home: 'bought' }), /taken only for a home built/);
  assert.throws(() => priced('AU-SA', 5000, { 'fact-contract': true }), /below the \$15,000 grant, so it is not at least the grant as stated/);
  paid('AU-SA', 15000, '$15,000.00', { 'fact-contract': true });
  // Review S2: the value the Qld and WA caps test includes the contract price, so it cannot be lower.
  assert.throws(() => priced('AU-QLD', 750000, { value: '900000', 'cap-value': '749999' }), /more than the value the cap tests, which includes it/);
  assert.throws(() => priced('AU-WA', 800001, { value: '900000', 'cap-value': '800000' }), /more than the value the cap tests, which includes it/);
  // Review S1: the Northern Territory pays on the amount actually paid, and the field says so.
  assert.match(fhogHtml, /home built only; NT: the amount actually paid\)<input id="first-home-owner-grant-contract-price"/);
  // Review I1: a total that is all contract price, and the same total without the price.
  paid('AU-SA', 5000, lesser(5000), { value: '5000' });
  assert.throws(() => fhogResult({ jurisdiction: 'AU-SA', home: 'built', value: '5000' }), /cannot hold a building contract price of at least the grant/);
  assert.throws(() => priced('AU-SA', '5000.50'), { message: 'Enter a whole number between 1 and 1000000000.' });
  assert.match(fhogHtml, /<input id="first-home-owner-grant-contract-price" name="contract-price" type="number"[^>]* min="1" max="1000000000" step="1"/);
});

// Review findings S1 to S4 and G2 on PR 705: the facts a transaction turns on are asked for, never assumed.
test('the first home owner grant asks for the facts a home built, Western Australia, the NT and Tasmania turn on', () => {
  const defaults = formDefaults(fhogHtml);
  assert.equal(defaults['wa-location'], undefined);
  for (const fact of calculations.FHOG_CASE_FACTS) assert.equal(defaults[`fact-${fact}`], false, fact);
  // S1: $100,000 of land and a $20,000 building contract is not a $30,000 Queensland grant.
  assert.throws(() => fhogResult({ jurisdiction: 'AU-QLD', date: '2025-10-01', home: 'built', value: '120000', 'fact-contract': false }),
    /needs another fact stated: the building contract price is at least the grant/);
  assert.throws(() => fhogResult({ jurisdiction: 'AU-SA', home: 'built', value: '14999' }), /cannot hold a building contract price of at least the grant/);
  assert.equal(fhogResult({ jurisdiction: 'AU-QLD', date: '2025-10-01', home: 'built', value: '120000' }).rows[0][1], '$30,000.00');
  assert.equal(fhogResult({ jurisdiction: 'AU-QLD', date: '2025-10-01', value: '20000' }).rows[0][1], '$20,000.00: the grant cannot be more than the consideration');
  // S2: Western Australia needs the location; north of the 26th parallel takes the $1,000,000 cap.
  assert.throws(() => fhogResult({ jurisdiction: 'AU-WA', 'wa-location': '' }), /choose where the Western Australian home is/);
  const north = fhogResult({ jurisdiction: 'AU-WA', 'wa-location': 'north', value: '950000' });
  assert.deepEqual(north.rows.slice(0, 2).map((row) => row[1]), ['$10,000.00',
    'up to $1,000,000, tested on the price alone: no grant if the unencumbered value is outside the cap']);
  assert.match(north.inputs, /north of the 26th parallel/);
  assert.equal(fhogResult({ jurisdiction: 'AU-WA', 'wa-location': 'south', value: '950000' }).rows[0][1], '$0.00: the value is over the Western Australia cap');
  // S4 and section 18M(3) of the Tasmanian Act: a replacement contract is not stated away.
  assert.throws(() => fhogResult({ jurisdiction: 'AU-NT', 'fact-nt': false }), /replaces none signed before 1 October 2024/);
  assert.throws(() => fhogResult({ jurisdiction: 'AU-TAS', 'fact-tas': false }), /completes within 24 months or a period the Commissioner extends, and replaces no transaction for the same property, between or benefiting substantially the same parties, entered into before 1 July 2025 \(for a 2025-26 contract\) or 1 July 2026 \(for a 2026-27 contract\)/);
  // S6 (round 7) and sections 18L(2), (3) and 18M(2), (3): an extended completion period and a replacement
  // of a transaction entered into on or after the period's 1 July are stated as meeting the condition, so the grant
  // follows. The checkbox points to the rule, which keeps the Act's word 'transaction'.
  assert.match(fhogHtml, /Tasmania only: meets the completion and replacement conditions below</);
  assert.match(fhogHtml, /Tasmania: [^<]*completed within 24 months, or a period the Commissioner extends, and not replace a transaction for the same property, between or benefiting substantially the same parties, entered before 1 July 2025 for a 2025-26 contract or 1 July 2026 for a 2026-27 contract\.</);
  assert.equal(fhogResult({ jurisdiction: 'AU-NT', home: 'established', 'fact-nt': false }).rows[0][1], '$0.00: the grant is for a new home only');
  // S3: the prior ownership rules keep each jurisdiction's own period.
  assert.match(fhogHtml, /Western Australia: none owned residential property on or after 1 July 2000 and lived in it for a continuous 6 months or more beginning on or after 1 July 2004\./);
  assert.match(fhogHtml, /Tasmania: none owned a residential property before 1 July 2000, or owned and lived in one for more than 6 months after 1 July 2000\./);
  // G2: duty shows only from a date the transfer duty calculator's general scale and first home buyer rules both cover.
  const scaleFrom = {};
  for (const line of readFileSync(new URL('../rates/transfer-duty/transfer-duty-rates.csv', import.meta.url), 'utf8').trim().split('\n').slice(1)) {
    const [place, from] = line.split(',');
    if (!(scaleFrom[place] >= from)) scaleFrom[place] = from;
  }
  const concessionFrom = { 'AU-QLD': '2025-05-01', 'AU-WA': '2026-05-07', 'AU-SA': '2025-02-13', 'AU-TAS': '2026-07-01', 'AU-ACT': '2026-07-01' };
  for (const place of Object.keys(calculations.FHOG)) {
    const floor = [calculations.FHOG_FIRST, scaleFrom[place], concessionFrom[place] ?? ''].sort().at(-1);
    assert.equal(calculations.DUTY_FROM[place], floor, place);
  }
});

test('first home owner grant amounts and caps change on the days their sources give', () => {
  const grant = (place, date, home, value, north = false) => calculations.firstHomeOwnerGrant({ place, date, home, value, north,
    facts: { person: true, citizen: true, first: true, residence: true, contract: true, nt: true, tas: true } }).grant;
  assert.deepEqual([grant('AU-TAS', '2025-07-01', 'bought', '900000'), grant('AU-TAS', '2026-06-30', 'built', '900000'),
    grant('AU-TAS', '2026-07-01', 'bought', '900000')], [30000, 30000, 20000]);
  assert.deepEqual([grant('AU-WA', '2026-05-06', 'built', '750000'), grant('AU-WA', '2026-05-06', 'built', '750001'),
    grant('AU-WA', '2026-05-07', 'built', '800000'), grant('AU-WA', '2026-05-07', 'built', '800001'),
    grant('AU-WA', '2026-05-06', 'bought', '1000000', true), grant('AU-WA', '2026-05-07', 'bought', '1000001', true)], [10000, 0, 10000, 0, 10000, 0]);
  assert.deepEqual([grant('AU-NSW', '2026-08-01', 'built', '750000'), grant('AU-NSW', '2026-08-01', 'built', '750001'),
    grant('AU-NSW', '2026-08-01', 'bought', '600000'), grant('AU-NSW', '2026-08-01', 'bought', '600001')], [10000, 0, 10000, 0]);
  // North of the 26th parallel counts only in Western Australia.
  assert.equal(grant('AU-NSW', '2026-08-01', 'bought', '950000', true), 0);
  assert.deepEqual([grant('AU-QLD', '2025-07-01', 'built', '749999'), grant('AU-QLD', '2026-11-22', 'built', '750000')], [30000, 0]);
  assert.deepEqual([grant('AU-SA', '2025-07-01', 'bought', '1000000000'), grant('AU-NT', '2025-07-01', 'built', '1000000000')], [15000, 50000]);
  for (const place of Object.keys(calculations.FHOG)) assert.equal(grant(place, '2026-08-01', 'established', '500000'), 0, place);
});

// The super lump sum tax page: how each call and result reads, its form and the command it ports,
// run on the same cases.
const sbtHtml = readFileSync(new URL('../_includes/calculators/super-benefit-tax.html', import.meta.url), 'utf8');
Object.assign(INPUTS, { superBenefitTax: (x) => calculations.sbtInputsText(x, ftcAud) });
Object.assign(FORM_CALLS, { superBenefitTax: (f) => [calculations.sbtFormInput((name) => f[name] ?? '')] });
Object.assign(ENGINE_LABELS, { superBenefitTax: { maximumTax: (v) => `most tax ${dollars(v)}`, assessable: (v) => `assessable ${dollars(v)}`,
  notAssessable: (v) => `not assessable ${dollars(v)}` } });
const sbtCode = (input) => {
  try {
    calculations.superBenefitTax(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};
const sbtForm = (change = {}) => {
  const fields = { ...formDefaults(sbtHtml), ...change };
  return calculations.sbtFormInput((name) => fields[name] ?? '');
};

test('the super lump sum tax page opens on the result its calculation gives, and dates its sources', () => {
  const example = sbtHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const fields = formDefaults(sbtHtml);
  const result = calculations.superBenefitTaxResult((name) => fields[name] ?? '', ftcAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.equal(result.rows[result.principal][0], 'Most income tax on the lump sum, before Medicare levy');
  assert.equal((sbtHtml.match(/read 22 November 2026/g) ?? []).length, 6);
  const years = [...sbtHtml.match(/<select name="year"[^>]*>(.*?)<\/select>/s)[1].matchAll(/value="([^"]+)"/g)].map(([, y]) => y);
  assert.deepEqual(years, [...calculations.SBT_YEARS].reverse());
  assert.deepEqual(Object.keys(calculations.SBT_UNTAXED_PLAN_CAP), calculations.SBT_YEARS);
});

test('the super lump sum tax form sends only the facts the member’s treatment uses', () => {
  // Chloe, 62: no low rate cap; the untaxed element brings the plan cap and the pre-1983 answer.
  assert.deepEqual(sbtForm(), { benefit: '300000', interest_value: '300000', interest_tax_free_component: '30000', untaxed_element: '80000',
    recipient: 'member', payment_date: '2026-10-01', year: '2026-27', scope_confirmed: true, service_before_july_1983: false,
    date_of_birth: '1964-05-01', terminal_medical_condition: false, disability_superannuation_benefit: false, untaxed_plan_cap_used: '0' });
  // At preservation age and under 60, the low rate cap and the other lump sums answer go too; a blank one is asked for.
  const tony = { year: '2021-22', paid: '2021-07-25', born: '1963-03-01', benefit: '350000', interest: '350000', 'interest-free': '100000', untaxed: '' };
  assert.deepEqual(sbtForm(tony), { benefit: '350000', interest_value: '350000', interest_tax_free_component: '100000', untaxed_element: '0',
    recipient: 'member', payment_date: '2021-07-25', year: '2021-22', scope_confirmed: true, date_of_birth: '1963-03-01',
    terminal_medical_condition: false, disability_superannuation_benefit: false, low_rate_cap_used: '0', other_lump_sums_this_year: false });
  assert.equal(calculations.superBenefitTax(sbtForm(tony)).maximumTax, 3750);
  assert.equal(sbtCode(sbtForm({ ...tony, 'low-used': '' })), 'input.missing_field');
  assert.equal(sbtCode(sbtForm({ ...tony, others: '' })), 'input.missing_field');
  // A terminal medical condition or a closing balance under $200 is wholly tax free: no low rate cap.
  assert.equal(sbtForm({ ...tony, terminal: 'yes' }).low_rate_cap_used, undefined);
  assert.equal(sbtCode(sbtForm({ ...tony, terminal: 'yes' })), 'computed');
  assert.equal(sbtForm({ ...tony, benefit: '150', interest: '150', 'interest-free': '0' }).low_rate_cap_used, undefined);
  // A death benefit sends none of the member's facts; the pre-1983 answer goes with an untaxed element only, never assumed.
  assert.deepEqual(Object.keys(sbtForm({ recipient: 'non_dependant' })).sort(), ['benefit', 'interest_tax_free_component', 'interest_value',
    'payment_date', 'recipient', 'scope_confirmed', 'service_before_july_1983', 'untaxed_element', 'year']);
  assert.equal(sbtCode(sbtForm({ service: '' })), 'input.missing_field');
  assert.equal(sbtCode(sbtForm({ 'plan-used': '' })), 'input.missing_field');
  assert.equal(sbtForm({ untaxed: '0' }).service_before_july_1983, undefined);
});

// The command this page ports, run on the same cases: see the fixture's engine line.
test('super lump sum tax agrees with the australian-accounting command on every differential case', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./super-benefit-tax-engine-differential.json', import.meta.url), 'utf8'));
  assert.ok(cases.length > 500);
  assert.match(sbtHtml, new RegExp(`the ATO’s examples and ${cases.length} test cases`));
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort());
  for (const { source, call, amounts, rates, treatment, refused } of cases) {
    if (refused) {
      assert.equal(sbtCode(call), refused, source);
      continue;
    }
    const r = calculations.superBenefitTax(call);
    const a = { tax_free_component: r.taxFree, taxable_component: r.taxable, taxed_element: r.taxed, untaxed_element: r.untaxed };
    if (r.caps.untaxedPlanCapLeft !== undefined) a.untaxed_plan_cap_left = r.caps.untaxedPlanCapLeft;
    if (r.caps.lowRateCapLeft !== undefined) a.low_rate_cap_left = r.caps.lowRateCapLeft;
    for (const p of r.parts) Object.assign(a, { [p.id]: p.amount, [`${p.id}_tax`]: p.tax });
    if (r.caps.lowRateCapCounted !== undefined) a.low_rate_cap_counted = r.caps.lowRateCapCounted;
    if (r.caps.untaxedPlanCapCounted !== undefined) a.untaxed_plan_cap_counted = r.caps.untaxedPlanCapCounted;
    Object.assign(a, { assessable_amount: r.assessable, non_assessable_non_exempt: r.notAssessable, maximum_tax: r.maximumTax });
    assert.deepEqual({ amounts: sorted(Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.toFixed(2)]))), rates: sorted(r.rates), treatment: r.treatment },
      { amounts: sorted(amounts), rates: sorted(rates), treatment }, source);
  }
});

test('a member reaches 60 and preservation age on the birthday itself', () => {
  const call = { benefit: '1000', interest_value: '1000', interest_tax_free_component: '0', untaxed_element: '0', recipient: 'member',
    payment_date: '2021-03-01', date_of_birth: '1961-03-01', terminal_medical_condition: false, disability_superannuation_benefit: false,
    year: '2020-21', scope_confirmed: true };
  assert.equal(sbtCode(call), 'computed');
  assert.equal(calculations.superBenefitTax(call).treatment, 'aged_60_or_over');
  assert.equal(sbtCode({ ...call, payment_date: '2021-02-28' }), 'input.missing_field');
});

test('the super lump sum tax form leaves the low rate cap out on the 60th birthday', () => {
  const sixty = { year: '2020-21', paid: '2021-03-01', born: '1961-03-01', untaxed: '0' };
  assert.equal(sbtForm(sixty).low_rate_cap_used, undefined);
  assert.equal(sbtCode(sbtForm(sixty)), 'computed');
  assert.equal(sbtForm({ ...sixty, paid: '2021-02-28' }).low_rate_cap_used, '0');
});

// The ATO penalties and interest page: its example, the command it ports, the form's narrowing of the command's input,
// the SIC and credit rates read from the one GIC table, the penalty unit by date and the refusals. The rules and vectors
// are the build 7 spec of 22 November 2026 (ATO GIC and SIC rate pages, last updated 4 September 2026; Penalty units,
// last updated 26 June 2026; TAA 1953 Sch 1 ss 284-90, 284-225 and 286-80; Overpayments Act ss 8A to 12E).
const atoHtml = readFileSync(new URL('../_includes/calculators/ato-penalties-interest.html', import.meta.url), 'utf8');
const atoAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const ato = calculations.atoPenaltiesInterest;
const atoCode = (input) => {
  try {
    ato(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};
const atoFields = (more) => { const fields = { ...formDefaults(atoHtml), ...more }; return (name) => fields[name] ?? ''; };

test('the ATO penalties page opens on spec G9 and dates its sources', () => {
  const example = atoHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const result = calculations.atoPenaltiesInterestResult(atoFields({}), atoAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.deepEqual(result.tables.working, [['21 November 2025 to 31 December 2025', '41 days', '10.61% a year'],
    ['1 January 2026 to 31 March 2026', '90 days', '10.65% a year'], ['1 April 2026 to 30 June 2026', '91 days', '10.96% a year']]);
  for (const cited of ['General interest charge (GIC) rates</a> (last updated 4 September 2026)', 'Penalty units</a> (last updated 26 June 2026), read 22 November 2026',
    'Credit interest rates and calculation</a> (last updated 19 June 2026), read 22 November 2026', 'each the GIC rate less 4 percentage points']) {
    assert.ok(atoHtml.includes(cited), cited);
  }
});

test('ATO penalties and interest agree with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./ato-penalties-interest-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /89dd76fb54f9057f317323c723e209082ad35dfb/);
  assert.ok(cases.length > 650);
  const f = (v) => v.toFixed(2);
  const stretches = (xs) => xs.map((s) => ({ from: s.from, to: s.to, days: s.days, annual_rate_percent: f(s.rate), ...(s.assumed ? { assumed: true } : {}) }));
  const part = (p) => ({ part: p.part, behaviour: p.behaviour,
    ...(p.penaltyUnits !== undefined ? { penalty_units: String(p.penaltyUnits), penalty_unit: String(p.penaltyUnit) } : {
      shortfall_amount: f(p.shortfallAmount), ...(p.acceptedWayAmount ? { accepted_way_amount: f(p.acceptedWayAmount) } : {}),
      ...(p.aboveThreshold === null ? {} : { above_reasonably_arguable_threshold: p.aboveThreshold }), base_percentage: String(p.basePercentage) }),
    base_penalty_amount: f(p.basePenaltyAmount), increase_percent: String(p.increasePercent), reduction: p.reduction, disclosure: p.disclosure, penalty: f(p.penalty) });
  const shape = {
    gic: (r) => ({ amounts: { gic: f(r.gic), paid: f(r.paid), balance: f(r.balance) },
      rates: r.assumedRate === null ? {} : { assumed_annual_rate_percent: f(r.assumedRate) }, days: r.days, stretches: stretches(r.stretches), assumed_days: r.assumedDays }),
    sic: (r) => ({ amounts: { sic: f(r.sic) }, rates: {}, days: r.days, ...(r.firstDay ? { first_day: r.firstDay, last_day: r.lastDay } : {}), stretches: stretches(r.stretches) }),
    failure_to_lodge: (r) => ({ amounts: { base_penalty_amount: f(r.basePenaltyAmount), penalty: f(r.penalty) }, rates: { size_multiplier: String(r.multiplier) },
      days_late: r.daysLate, penalty_units: r.penaltyUnits, periods: r.periods.map((p) => ({ from: p.from, penalty_unit: String(p.unit) })) }),
    statement_penalty: (r) => ({ amounts: { base_penalty_amount: f(r.basePenaltyAmount), penalty: f(r.penalty) },
      rates: { penalty_unit: String(r.penaltyUnit), ...(r.threshold === null ? {} : { reasonably_arguable_threshold: f(r.threshold) }) }, parts: r.parts.map(part) }),
    early_payment_interest: (r) => ({ amounts: { interest: f(r.interest), interest_payable: f(r.interestPayable) }, rates: {}, days_early: r.daysEarly,
      entitled: r.entitled, days: r.days, ...(r.firstDay ? { first_day: r.firstDay, last_day: r.lastDay } : {}), stretches: stretches(r.stretches) }),
    overpayment_interest: (r) => ({ amounts: { refunded: f(r.refunded), interest: f(r.interest), interest_payable: f(r.interestPayable) }, rates: {},
      attribution: r.attribution.map((a) => ({ paid_on: a.paidOn, attributed: f(a.attributed), first_day: a.firstDay, last_day: a.lastDay, days: a.days,
        stretches: stretches(a.stretches) })) }),
  };
  let refused = 0;
  for (const { source, call, result, refused: code } of cases) {
    if (code) {
      refused += 1;
      assert.equal(atoCode(call), code, source);
      continue;
    }
    const r = ato(call);
    assert.deepEqual(shape[r.question](r), result, source);
  }
  assert.ok(refused > 60);
});

test('the ATO penalties form passes each question’s fields as the command takes them', () => {
  const call = (question, more = {}) => calculations.atoPenaltiesFormInput(atoFields({ question, ...more }));
  assert.deepEqual(call('sic'), { question: 'sic', year: '2025-26', amount: '10000', due_date: '2024-11-21', notice_date: '2025-09-01' });
  assert.deepEqual(call('failure_to_lodge'), { question: 'failure_to_lodge', year: '2026-27', due_date: '2026-06-10', given_on: '2026-08-01', size: 'medium' });
  assert.deepEqual(call('statement_penalty'), { question: 'statement_penalty', year: '2025-26', statement_date: '2026-03-15', significant_global_entity: false,
    parts: [{ shortfall_amount: '15000', behaviour: 'intentional_disregard' }, { shortfall_amount: '2000', behaviour: 'failure_to_take_reasonable_care' }] });
  assert.deepEqual(call('statement_penalty', { 'st-behaviour-2': '', 'st-shortfall-1': '', 'st-nra-1': 'yes', 'st-tax': '900', 'st-disclosure-1': 'before_examination',
    'st-increase-1': 'yes', 'st-accepted-1': '5', 'st-trust': 'yes', 'st-sge': 'yes' }), { question: 'statement_penalty', year: '2025-26', statement_date: '2026-03-15',
    significant_global_entity: true, trust_or_partnership: true, income_tax_payable: '900',
    parts: [{ shortfall_amount: null, behaviour: 'intentional_disregard', not_reasonably_arguable: true, accepted_way_amount: '5', increase: true, disclosure: 'before_examination' }] });
  assert.deepEqual(call('statement_penalty', { 'st-behaviour-2': '', 'st-disclosure-1': 'before_examination' }).other_disclosed_before_examination, '0');
  assert.deepEqual(call('early_payment_interest'), { question: 'early_payment_interest', year: '2025-26', amount: '1926', liability: 'income_tax',
    paid_on: '2025-11-03', due_date: '2025-11-21', full_self_assessment: false, notice_issued: '2025-10-29' });
  assert.equal(call('early_payment_interest', { 'ep-fsa': 'yes' }).notice_issued, undefined);
  assert.deepEqual(call('overpayment_interest').payments, [{ paid_on: '2024-12-01', amount: '3000' }, { paid_on: '2025-03-01', amount: '3000' }]);
  assert.deepEqual(call('gic', { 'gic-paid-on-2': '2026-01-05', 'gic-paid-2': '100', 'gic-assumed': '9' }),
    { question: 'gic', year: '2025-26', amount: '10000', due_date: '2025-11-21', to: '2026-06-30', payments: [{ date: '2026-01-05', amount: '100' }], assumed_annual_rate: '9' });
  // Each question's opening fields give its spec vector.
  const first = (question) => calculations.atoPenaltiesInterestResult(atoFields({ question }), atoAud).rows[0][1];
  assert.deepEqual(['sic', 'failure_to_lodge', 'statement_penalty', 'early_payment_interest', 'overpayment_interest'].map(first),
    ['$575.45', '$1,388.00', '$11,750.00', '$3.62', '$86.51']);
  assert.throws(() => calculations.atoPenaltiesInterestResult(atoFields({ question: 'scheme_penalty' }), atoAud), { code: 'ato_interest_penalties.scheme_penalty' });
});

test('the year is the financial year of the last date, from 2020-21 to 2027-28', () => {
  const code = (more) => atoCode(calculations.atoPenaltiesFormInput(atoFields(more)));
  assert.equal(code({ 'gic-to': '2020-06-30', 'gic-due': '2020-06-01' }), 'period.unsupported');
  assert.equal(code({ 'gic-to': '2020-07-01', 'gic-due': '2020-06-01' }), 'computed');
  assert.equal(code({ 'gic-to': '2028-06-30', 'gic-assumed': '11.51' }), 'computed');
  assert.equal(code({ 'gic-to': '2028-07-01', 'gic-assumed': '11.51' }), 'period.unsupported');
  assert.equal(code({ 'gic-to': '' }), 'period.unsupported');
  assert.equal(atoCode({ question: 'gic', year: '2026-27', amount: '1', due_date: '2026-01-01', to: '2026-06-30' }), 'ato_interest_penalties.year_mismatch');
});

test('SIC and the base interest rate come from the GIC table less 4 and 7 points', () => {
  const sicDay = (day) => ato({ question: 'sic', year: '2026-27', amount: '100', due_date: day, notice_date: '2027-01-01' }).stretches[0].rate;
  // The ATO's SIC page: 7.51% for October to December 2026, 6.65% for January to March 2026 and 8.63% for April to June 2005.
  assert.deepEqual([sicDay('2026-10-01'), sicDay('2026-01-01'), sicDay('2005-04-01')], [7.51, 6.65, 8.63]);
  assert.equal(atoCode({ question: 'sic', year: '2026-27', amount: '100', due_date: '2005-03-31', notice_date: '2026-07-01' }), 'ato_interest_penalties.rate_unpublished');
  assert.equal(atoCode({ question: 'sic', year: '2026-27', amount: '100', due_date: '2026-12-31', notice_date: '2027-01-02' }), 'ato_interest_penalties.rate_unpublished');
  const base = ato({ question: 'early_payment_interest', year: '2026-27', amount: '100', liability: 'income_tax', paid_on: '2026-09-01',
    due_date: '2026-10-31', full_self_assessment: true }).stretches.map((s) => s.rate);
  // The ATO's credit interest page: 4.43% for July to September 2026; October to December is the GIC rate 11.51% less 7.
  assert.deepEqual(base, [4.43, 4.51]);
});

test('the penalty unit is the ATO table’s value at the start of each 28-day period', () => {
  assert.deepEqual(calculations.PENALTY_UNITS.map(([from, unit]) => `${from} ${unit}`), ['2012-12-28 170', '2015-07-31 180', '2017-07-01 210',
    '2020-07-01 222', '2023-01-01 275', '2023-07-01 313', '2024-11-07 330', '2026-07-01 364']);
  const ftl = (due, given, size = 'small') => ato({ question: 'failure_to_lodge', year: '2026-27', due_date: due, given_on: given, size });
  assert.deepEqual(ftl('2026-06-10', '2026-08-01', 'medium').periods.map((p) => p.unit), [330, 364]);
  assert.deepEqual([ftl('2026-07-01', '2026-07-29').penalty, ftl('2026-07-01', '2026-07-30').penalty, ftl('2025-07-01', '2027-06-30').penalty], [364, 728, 1650]);
  assert.equal(atoCode({ question: 'failure_to_lodge', year: '2026-27', due_date: '2012-12-27', given_on: '2026-07-01', size: 'small' }), 'ato_interest_penalties.penalty_unit_unpublished');
  assert.equal(atoCode({ question: 'failure_to_lodge', year: '2026-27', due_date: '2017-06-30', given_on: '2026-07-01', size: 'significant_global' }), 'ato_interest_penalties.sge_before_2017');
});

test('the ATO penalties page refuses figures a JavaScript number cannot hold to the cent', () => {
  const big = { question: 'gic', year: '2027-28', amount: '1000000000000', due_date: '1999-07-01', to: '2028-06-30', assumed_annual_rate: '100' };
  assert.equal(atoCode(big), 'input.amount_invalid');
  assert.equal(atoCode({ ...big, amount: '1000000000000.01' }), 'input.amount_invalid');
  assert.equal(ato({ ...big, assumed_annual_rate: '1', amount: '1000000000000' }).gic > 0, true);
  const parts = Array.from({ length: 100 }, () => ({ shortfall_amount: '1000000000000', behaviour: 'intentional_disregard', increase: true }));
  assert.equal(atoCode({ question: 'statement_penalty', year: '2025-26', statement_date: '2026-03-15', significant_global_entity: true, parts }), 'input.amount_invalid');
  assert.equal(atoCode({ question: 'statement_penalty', year: '2025-26', statement_date: '2026-03-15', significant_global_entity: true, parts: parts.slice(0, 1) }), 'computed');
});

// The R&D tax offset page: its example, the command it ports, the spec's vectors and boundaries and the refusals. The rules
// and vectors are the build 10 spec of 22 November 2026 (ITAA 1997 ss 355-100, 355-115 and 355-440 to 355-450 on the ATO's
// legal database; the ATO's 'Calculate the clawback adjustment' and 'Clawback of feedstock adjustments', last updated 13 May 2026).
const rdHtml = readFileSync(new URL('../_includes/calculators/rd-tax-offset.html', import.meta.url), 'utf8');
const rdAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const rdBase = { notional_deductions: '0.00', rsp_crc_expenditure: '0.00', aggregated_turnover: '10000000.00', exempt_entity_controlled: false,
  base_rate_entity: true, total_expenses: '0.00', recoupment_clawback: '0.00', feedstock_revenue: '0.00', feedstock_expenditure: '0.00',
  present_year_base_rate_entity: true, year: '2024-25', scope_confirmed: true };
const rd = (more) => calculations.rdTaxOffset({ ...rdBase, ...more });
const rdCode = (input) => {
  try {
    calculations.rdTaxOffset(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};
const rdFour = (r) => ['tax_offset', 'adjusted_offset', 'deduction_amount', 'clawback_income'].map((key) => r.amounts[key]);

test('the R&D tax offset page opens on the ATO’s Company V and dates its sources', () => {
  const example = rdHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(rdHtml);
  const result = calculations.rdTaxOffsetResult((name) => fields[name] ?? '', rdAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';').replaceAll('R&D', 'R&amp;D'), String(result.principal), result.note],
    example.slice(1));
  for (const cited of ['Rates of R&amp;D tax incentive offset</a> (last updated 13 May 2026)', 'Clawback of feedstock adjustments</a> (both last updated 13 May 2026), read 22 November 2026',
    'PAC/19970038/355-100', 'PAC/19970038/355-450', 'PAC/19860107/23', 'C2020A00092']) {
    assert.ok(rdHtml.includes(cited), cited);
  }
});

test('the R&D tax offset agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./rd-tax-offset-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /58076d30b6dc9aa4a0a8135c322770b257871481/);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 68);
  assert.equal(cases.length, 368);
  let refused = 0;
  for (const { source, call, period, amounts, rates, refused: code } of cases) {
    if (code) {
      refused += 1;
      assert.equal(rdCode(call), code, source);
      continue;
    }
    const r = calculations.rdTaxOffset(call);
    assert.deepEqual({ period: r.year, amounts: r.amounts, rates: r.rates }, { period, amounts, rates }, source);
    assert.deepEqual(Object.keys(r.amounts), Object.keys(amounts), source);
  }
  assert.equal(refused, 82);
});

test('the R&D tax offset reproduces the ATO’s clawback examples', () => {
  // Calculate the clawback adjustment: Company Y in 2023-24 and 2024-25, its alternative, L, J and J recalculated.
  for (const [year, notional, clawback, expected] of [['2023-24', '350000.00', '150000.00', ['152250.00', '87000.00', '37500.00', '111000.00']],
    ['2024-25', '150000.00', '50000.00', ['65250.00', '43500.00', '12500.00', '37000.00']],
    ['2023-24', '1000000.00', '300000.00', ['435000.00', '304500.00', '75000.00', '222000.00']],
    ['2024-25', '1500000.00', '100000.00', ['652500.00', '609000.00', '25000.00', '74000.00']],
    ['2023-24', '700000.00', '250000.00', ['304500.00', '195750.00', '62500.00', '185000.00']],
    ['2023-24', '400000.00', '200000.00', ['174000.00', '87000.00', '50000.00', '148000.00']],
    ['2023-24', '400000.00', '50000.00', ['174000.00', '152250.00', '12500.00', '37000.00']]]) {
    assert.deepEqual(rdFour(rd({ year, notional_deductions: notional, recoupment_clawback: clawback })), expected, `${year} ${notional}`);
  }
  // Across the tier split and across the cap at 30% (spec b10, changes after review round 1).
  const thirty = { aggregated_turnover: '60000000.00', base_rate_entity: false, present_year_base_rate_entity: false };
  assert.deepEqual(rdFour(rd({ ...thirty, notional_deductions: '300000.00', total_expenses: '10000000.00', recoupment_clawback: '150000.00' })),
    ['123500.00', '57750.00', '45000.00', '69166.67']);
  assert.deepEqual(rdFour(rd({ ...thirty, notional_deductions: '160000000.00', total_expenses: '2000000000.00', recoupment_clawback: '20000000.00' })),
    ['69550000.00', '61900000.00', '6000000.00', '5500000.00']);
  // A 25% offset year clawed back in a 30% present year divides by 30%.
  assert.equal(rd({ notional_deductions: '1000000.00', recoupment_clawback: '500000.00', present_year_base_rate_entity: false }).amounts.clawback_income, '308333.33');
});

test('the R&D tax offset turns at $20,000, $20 million, 2% of total expenses and $150 million', () => {
  assert.equal(rd({ notional_deductions: '20000.00' }).amounts.tax_offset, '8700.00');
  assert.equal(rd({ notional_deductions: '19999.99' }).amounts.tax_offset, '0.00');
  assert.equal(rd({ notional_deductions: '100000.00', total_expenses: '1000000.00', aggregated_turnover: '19999999.99' }).refundableOffset, 43500);
  assert.equal(rd({ notional_deductions: '100000.00', total_expenses: '1000000.00', aggregated_turnover: '20000000.00' }).nonRefundableOffset, 39900);
  const at2 = rd({ notional_deductions: '200000.00', total_expenses: '10000000.00', aggregated_turnover: '60000000.00', base_rate_entity: false });
  assert.deepEqual([at2.amounts.premium_tier_1, at2.amounts.premium_tier_2, at2.taxOffset], ['17000.00', '0.00', 77000]);
  const cap = rd({ year: '2025-26', notional_deductions: '150000000.00', aggregated_turnover: '19000000.00' });
  assert.deepEqual([cap.taxOffset, cap.amounts.excess_offset], [65250000, '0.00']);
  assert.equal(rd({ notional_deductions: '150000000.00', total_expenses: '2000000000.00', aggregated_turnover: '60000000.00', base_rate_entity: false }).taxOffset, 66550000);
  assert.deepEqual(['2021-22', '2026-27', '2020-21', '2027-28'].map((year) => rdCode({ ...rdBase, year })), ['computed', 'computed', 'period.unsupported', 'period.unsupported']);
});

test('the R&D tax offset refuses as the command does, in its order', () => {
  assert.equal(rdCode({ ...rdBase, turnover: '1' }), 'input.field_unknown');
  const missing = { ...rdBase, year: '2020-21' };
  delete missing.total_expenses;
  assert.equal(rdCode(missing), 'input.missing_field');
  assert.equal(rdCode({ ...rdBase, total_expenses: '1e3', year: '2020-21' }), 'input.decimal_unreadable');
  assert.equal(rdCode({ ...rdBase, scope_confirmed: false, notional_deductions: '-1' }), 'scope.not_confirmed');
  for (const value of ['-0.01', '1.001', 'NaN', '-Infinity', '1000000000000.01', 5]) {
    assert.equal(rdCode({ ...rdBase, notional_deductions: value }), 'input.amount_invalid', String(value));
  }
  assert.equal(rdCode({ ...rdBase, notional_deductions: '-0' }), 'computed');
  assert.equal(rdCode({ ...rdBase, base_rate_entity: 'yes' }), 'input.flag_invalid');
  assert.equal(rdCode({ ...rdBase, notional_deductions: '1000.00', rsp_crc_expenditure: '1000.01' }), 'rd_tax_offset.threshold_expenditure_above_total');
  assert.equal(rdCode({ ...rdBase, notional_deductions: '100000.00', feedstock_expenditure: '100000.01' }), 'rd_tax_offset.feedstock_expenditure_above_total');
  assert.equal(rdCode({ ...rdBase, notional_deductions: '100000.00', recoupment_clawback: '100000.01' }), 'rd_tax_offset.clawback_above_total');
  assert.equal(rdCode({ ...rdBase, notional_deductions: '100000.00', recoupment_clawback: '80000.01' }), 'rd_tax_offset.clawback_below_threshold');
  assert.equal(rdCode({ ...rdBase, notional_deductions: '100000.00', recoupment_clawback: '80000.00' }), 'computed');
});

// The GST adjustments page: its example, the 6 commands it ports, the spec's vectors and boundaries, the refusals and the
// form. The rules and vectors are the build 13 spec of 22 November 2026 (GST Act compilations 96 and 82 on the Federal
// Register of Legislation; GSTR 2000/24, GSTR 2003/9, GSTR 2002/5, GSTD 2012/6 and GSTR 2000/2).
const gstHtml = readFileSync(new URL('../_includes/calculators/gst-adjustments.html', import.meta.url), 'utf8');
const gstAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const gstCommands = { 'gst-creditable-purpose-change': calculations.gstCreditablePurposeChange,
  'gst-annual-apportionment': calculations.gstAnnualApportionment, 'gst-financial-acquisitions-threshold': calculations.gstFinancialAcquisitionsThreshold,
  'gst-going-concern': calculations.gstGoingConcern, 'gst-second-hand-goods': calculations.gstSecondHandGoods, 'gst-bad-debt': calculations.gstBadDebt };
const gstCode = (command, input) => {
  try {
    gstCommands[command](input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};
const gstCp = (more) => ({ gst_exclusive_value: '3000.00', relates_to_business_finance: false, full_input_tax_credit: '300.00',
  intended_or_former_application: '0.90', actual_application: '0.60', application_basis: 'Hours logged', attributed_period_end: '2021-03-31',
  tax_period_months: 3, year: '2021-22', scope_confirmed: true, ...more });
const gstAa = (more) => ({ small_business_entity: true, carries_on_business: true, instalment_election: false, annual_tax_period_election: false,
  election_made: true, gst_on_acquisition: '100.00', creditable_purpose: '0.10', car: false, reduced_credit_acquisition: false, year: '2025-26',
  scope_confirmed: true, ...more });
const gstBd = (more) => ({ party: 'supplier', event: 'written_off', amount: '550.00', taxable_or_creditable: true, cash_basis: false, special_rule: 'none',
  attributed: true, year: '2025-26', scope_confirmed: true, ...more });
const gstShg = (more) => ({ consideration: '5500.00', acquired_for_sale_or_exchange: true, animals_or_plants: false, supply_to_you: 'neither', imported: false,
  by_way_of_hire: false, resupply_taxable: true, divided_for_resupply: false, valuable_metal: false, leased_before_sale: false, year: '2025-26',
  scope_confirmed: true, ...more });

test('the GST adjustments page opens on GSTR 2000/24’s Bill and dates its sources', () => {
  const example = gstHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(gstHtml);
  const result = calculations.gstAdjustmentsResult((name) => fields[name] ?? '', gstAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  for (const cited of ['C2004A00446/2026-01-01/2026-01-01/text/original/epub/OEBPS/document_1', 'C2004A00446/2026-01-01/2026-01-01/text/original/epub/OEBPS/document_2',
    'C2004A00446/2020-04-01/2020-04-01/text/original/epub/OEBPS/document_1', 'C2004A00446/2020-04-01/2020-04-01/text/original/epub/OEBPS/document_2',
    'F2019L00417', 'GSTR200024', 'GSTR20039', 'GSTR20025', 'GSTD20126', 'GSTR20002', 'annual-private-apportionment-of-gst/eligibility',
    'read 22 November 2026']) {
    assert.ok(gstHtml.includes(cited), cited);
  }
});

test('the GST adjustments agree with the australian-accounting commands on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./gst-adjustments-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /58076d30b6dc9aa4a0a8135c322770b257871481/);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 268);
  assert.equal(cases.length, 568);
  let refused = 0;
  for (const { source, command, call, refused: code, ...want } of cases) {
    if (code) {
      refused += 1;
      assert.equal(gstCode(command, call), code, source);
      continue;
    }
    assert.deepEqual(gstCommands[command](call), want, source);
  }
  assert.equal(refused, 236);
  for (const command of Object.keys(gstCommands)) assert.ok(cases.some((c) => c.command === command && !c.refused), command);
});

test('the GST adjustments work the spec’s vectors', () => {
  // GSTR 2000/24's Elizabeth, paras 75 to 78: a $2,400 full credit, 90% intended, 50% actual.
  assert.equal(calculations.gstCreditablePurposeChange(gstCp({ full_input_tax_credit: '2400.00', actual_application: '0.50' })).amounts.increasing_adjustment, '960.00');
  // Farmco, paras 30, 31 and 36: $100,000 gives 5 adjustment periods, the first ending 30 June 2022; the 6th is none.
  const farmco = (year) => calculations.gstCreditablePurposeChange(gstCp({ gst_exclusive_value: '100000.00', year })).adjustment_period;
  assert.deepEqual(farmco('2021-22'), { is_adjustment_period: true, number: 1, of: 5, first: 'the tax period ending 30 June 2022' });
  assert.equal(farmco('2025-26').number, 5);
  assert.equal(farmco('2026-27').is_adjustment_period, false);
  // Isabelle, para 42: destroyed on 15 March 2022, so the quarter to 30 June 2022 is the last.
  const isabelle = (year) => calculations.gstCreditablePurposeChange(gstCp({ gst_exclusive_value: '10000.00', attributed_period_end: '2020-09-30',
    ended_on: '2022-03-15', year })).adjustment_period.is_adjustment_period;
  assert.deepEqual([isabelle('2021-22'), isabelle('2022-23')], [true, false]);
  // The section 131-55 example after a $10 Division 19 and a $60 Division 21 adjustment: $50 at 10%, increasing $45.
  assert.equal(calculations.gstAnnualApportionment(gstAa({ gst_on_acquisition: '50.00' })).amounts.increasing_adjustment, '45.00');
  // GSTR 2003/9's ABC group, examples 13 and 14: the future test exceeds at more than $9,900.
  const abc = calculations.gstFinancialAcquisitionsThreshold({ current_financial_credits: '3600.00', current_total_credits: '69000.00',
    future_financial_credits: '10200.00', future_total_credits: '99000.00', gst_group: true, year: '2025-26', scope_confirmed: true });
  assert.deepEqual([abc.exceeds_threshold, abc.failing_conditions], [true, ['future_within_ten_percent']]);
  assert.match(abc.conditions[0].authority, /^GST Act s 189-5\(2\)\(a\)/);
  // GSTR 2000/2's Y, para 72: $4,400 with 25% of the consideration provided, increasing $100.
  assert.equal(calculations.gstBadDebt(gstBd({ party: 'recipient', amount: '4400.00', consideration_extent: '0.25', reduced_credit_acquisition: false,
    annual_apportionment: false })).amounts.increasing_adjustment, '100.00');
  // Second-hand goods resold for $8,800: the 1/11 of $500 is under the $800 GST.
  assert.equal(calculations.gstSecondHandGoods(gstShg({ resupply_gst: '800.00' })).amounts.input_tax_credit, '500.00');
});

test('the GST adjustments turn at their thresholds', () => {
  const cp = (value, finance) => calculations.gstCreditablePurposeChange(gstCp({ gst_exclusive_value: value, relates_to_business_finance: finance }));
  assert.deepEqual(['1000.00', '1000.01'].map((v) => cp(v, false).amounts.increasing_adjustment), ['0.00', '90.00']);
  assert.deepEqual(['10000.00', '10000.01'].map((v) => cp(v, true).amounts.increasing_adjustment), ['0.00', '90.00']);
  const periods = (value, finance) => cp(value, finance).rates.adjustment_periods;
  assert.deepEqual([periods('5000.00', false), periods('5000.01', false), periods('499999.99', false), periods('500000.00', false)], ['2', '5', '5', '10']);
  assert.deepEqual([periods('50000.00', true), periods('50000.01', true)], ['1', '5']);
  const turnover = (amount) => calculations.gstAnnualApportionment(gstAa({ small_business_entity: false, carries_on_business: false,
    gst_turnover: amount, election_made: false })).eligible;
  assert.deepEqual([turnover('2000000.00'), turnover('2000000.01')], [true, false]);
  const fat = (financial, total) => calculations.gstFinancialAcquisitionsThreshold({ current_financial_credits: financial, current_total_credits: total,
    future_financial_credits: '0.00', future_total_credits: '0.00', gst_group: false, year: '2025-26', scope_confirmed: true }).exceeds_threshold;
  assert.deepEqual([fat('150000.00', '1500000.00'), fat('150000.01', '1500000.10'), fat('100.00', '1000.00'), fat('100.01', '1000.00')],
    [false, true, false, true]);
  const shg = (consideration) => calculations.gstSecondHandGoods(gstShg({ consideration, ...(Number(consideration) > 300 ? { resupply_gst: '1.00' } : {}) }));
  assert.deepEqual([shg('300.00').amounts, shg('300.01').amounts], [{ input_tax_credit: '27.27' }, { one_eleventh_of_consideration: '27.27', input_tax_credit: '1.00' }]);
  const overdue = (asAt) => calculations.gstBadDebt(gstBd({ event: 'overdue_12_months', overdue_from: '2024-02-29', as_at: asAt })).applies;
  assert.deepEqual([overdue('2025-02-27'), overdue('2025-02-28')], [false, true]);
  assert.deepEqual(['2020-21', '2026-27', '2019-20', '2027-28'].map((year) => gstCode('gst-going-concern', { for_consideration: true,
    recipient_registration: 'registered', written_agreement: 'none', all_things_necessary: true, carried_on_until_supply: true, farm_land: false,
    part_outside_arrangement: false, year, scope_confirmed: true })), ['computed', 'computed', 'period.unsupported', 'period.unsupported']);
});

test('the GST adjustments refuse as the commands do, in their order', () => {
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ surplus: '1', year: '2019-20' })), 'input.field_unknown');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ gst_exclusive_value: '1e3', scope_confirmed: false })), 'input.decimal_unreadable');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ gst_exclusive_value: '\u2028 3000 \u0085' })), 'computed');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ gst_exclusive_value: '\ufeff3000' })), 'input.decimal_unreadable');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ gst_exclusive_value: 'é'.repeat(4097) })), 'input.decimal_too_long');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ scope_confirmed: false, year: '2019-20' })), 'scope.not_confirmed');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ actual_application: '1.01' })), 'input.fraction_invalid');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ application_basis: ' ' })), 'gst_creditable_purpose_change.basis_missing');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ tax_period_months: '3' })), 'gst_creditable_purpose_change.tax_period_unsupported');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ attributed_period_end: '2021-03-30' })), 'gst_creditable_purpose_change.period_end_invalid');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ division_132_disposal: true })), 'input.missing_field');
  assert.equal(gstCode('gst-creditable-purpose-change', gstCp({ ended_on: '2022-05-01', year: '2021-22' })), 'gst_creditable_purpose_change.last_period_unsettled');
  for (const [more, code] of [[{ car: true, gst_on_acquisition: '-1' }, 'gst_annual_apportionment.car'],
    [{ reduced_credit_acquisition: true }, 'gst_annual_apportionment.reduced_credit_acquisition'],
    [{ carries_on_business: false }, 'gst_annual_apportionment.fact_conflict'],
    [{ gst_turnover: '1.00' }, 'input.field_unknown'],
    [{ creditable_purpose: '0.50', non_input_taxed_extent: '0.40' }, 'gst_annual_apportionment.fact_conflict'],
    [{ creditable_purpose: '1' }, 'gst_annual_apportionment.not_partly_creditable'],
    [{ small_business_entity: false, instalment_election: true }, 'gst_annual_apportionment.election_status_unsettled']]) {
    assert.equal(gstCode('gst-annual-apportionment', gstAa(more)), code, JSON.stringify(more));
  }
  assert.equal(gstCode('gst-financial-acquisitions-threshold', { current_financial_credits: '2.00', current_total_credits: '1.00',
    future_financial_credits: '0.00', future_total_credits: '0.00', gst_group: false, year: '2025-26', scope_confirmed: true }),
  'gst_financial_acquisitions_threshold.fact_conflict');
  assert.equal(gstCode('gst-second-hand-goods', gstShg({ divided_for_resupply: true, leased_before_sale: true })), 'gst_second_hand_goods.divided_for_resupply');
  assert.equal(gstCode('gst-second-hand-goods', gstShg({})), 'input.missing_field');
  assert.equal(gstCode('gst-second-hand-goods', gstShg({ consideration: '300.00', resupply_gst: '1.00' })), 'input.field_unknown');
  assert.equal(gstCode('gst-second-hand-goods', gstShg({ imported: true, consideration: '300.00', resupply_gst: '1.00' })), 'computed');
  for (const [more, code] of [[{ special_rule: 'debt_assigned', cash_basis: true, event: 'recovered' }, 'gst_bad_debt.special_rule'],
    [{ event: 'recovered', cash_basis: true }, 'gst_bad_debt.accounting_basis_changed'],
    [{ party: 'recipient', reduced_credit_acquisition: true, annual_apportionment: false }, 'gst_bad_debt.reduced_credit_acquisition'],
    [{ taxable_proportion: '0' }, 'gst_bad_debt.fact_conflict'],
    [{ creditable_purpose: '0.5' }, 'input.field_unknown'],
    [{ event: 'overdue_12_months', overdue_from: '2024-02-01', as_at: '2024-01-31' }, 'gst_bad_debt.dates_invalid'],
    [{ event: 'recovered' }, 'input.missing_field'], [{ event: 'recovered', prior_adjustment: true }, 'input.field_unknown']]) {
    assert.equal(gstCode('gst-bad-debt', gstBd(more)), code, JSON.stringify(more));
  }
});

test('the GST adjustments form sends each worksheet’s inputs and leaves out the ones it does not take', () => {
  const fields = formDefaults(gstHtml);
  const form = (more) => calculations.gstFormInput((name) => ({ ...fields, ...more })[name] ?? '');
  assert.equal(form({ 'cp-former': '12.5' }).input.intended_or_former_application, '0.125');
  assert.equal(form({ 'cp-former': '100' }).input.intended_or_former_application, '1.00');
  assert.equal(form({ 'cp-former': 'x' }).input.intended_or_former_application, '');
  assert.deepEqual([form({ 'cp-ended': '2022-03-15', 'cp-disposal': 'yes' }).input.ended_on, form({}).input.ended_on], ['2022-03-15', undefined]);
  const aa = (more) => form({ worksheet: 'annual-apportionment', ...more }).input;
  assert.deepEqual([aa({}).gst_turnover, aa({ 'aa-small': 'no', 'aa-business': 'no', 'aa-turnover': '100' }).gst_turnover], [undefined, '100']);
  assert.deepEqual([aa({}).consideration_extent, aa({ 'aa-consideration': '50' }).consideration_extent], [undefined, '0.50']);
  const shg = (more) => form({ worksheet: 'second-hand-goods', ...more }).input.resupply_gst;
  assert.deepEqual([shg({}), shg({ 'shg-consideration': '300' })], ['300', undefined]);
  const bd = (more) => form({ worksheet: 'bad-debt', ...more }).input;
  assert.deepEqual(Object.keys(bd({ 'bd-party': 'recipient', 'bd-event': 'recovered' })).filter((k) => !['party', 'event', 'amount',
    'taxable_or_creditable', 'cash_basis', 'special_rule', 'year', 'scope_confirmed'].includes(k)), ['prior_adjustment', 'reduced_credit_acquisition', 'annual_apportionment']);
  assert.deepEqual([bd({}).overdue_from, bd({ 'bd-event': 'written_off' }).overdue_from], ['2021-04-16', undefined]);
  for (const worksheet of calculations.GST_WORKSHEETS) {
    const result = calculations.gstAdjustmentsResult((name) => ({ ...fields, worksheet })[name] ?? '', gstAud);
    assert.ok(result.rows.length > 0 && result.note && !/this command/.test(result.note), worksheet);
  }
  assert.throws(() => calculations.gstAdjustment('vat', {}), { code: 'input.field_unknown' });
});

// The deferred tax page: its example, the command it ports, the spec's vectors and boundaries, the refusals and the
// form. The rules and vectors are the build 14 spec of 22 November 2026 (AASB 112, the March 2020 and September 2023
// compilations; Income Tax Rates Act 1986 s 23(2); the ATO's company tax rate pages), its own figures.
const deferredHtml = readFileSync(new URL('../_includes/calculators/deferred-tax.html', import.meta.url), 'utf8');
const deferredAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const dtItem = (label, cls, carrying, base, openingCarrying, openingBase) => ({ label, class: cls, carrying_amount: carrying, tax_base: base,
  opening_carrying_amount: openingCarrying, opening_tax_base: openingBase });
const dtBase = (more) => ({ items: [dtItem('Plant', 'asset', '70000.00', '50000.00', '80000.00', '65000.00'),
  dtItem('Leave provision', 'liability', '12000.00', '0.00', '10000.00', '0.00'), dtItem('Prepayment', 'asset', '3000.00', '0.00', '2000.00', '0.00')],
unused_tax_losses: '0.00', opening_unused_tax_losses: '0.00', unrecognised_deductible: '0.00', opening_unrecognised_deductible: '0.00',
unrecognised_used: '0.00', accounting_profit: '100000.00', non_deductible_expenses: '4000.00', non_assessable_income: '0.00',
taxable_income: '100000.00', tax_offsets: '0.00', base_rate_entity: false, expected_rate: 'standard', opening_expected_rate: 'standard',
business_combination: false, uncertain_tax_treatment: false, tax_consolidated_group: false, outside_profit_or_loss: false, year: '2025-26',
scope_confirmed: true, ...more });
const dtCode = (input) => {
  try {
    calculations.deferredTax(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};

test('the deferred tax page opens on 3 items at 30% and dates its sources', () => {
  const example = deferredHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(deferredHtml);
  const result = calculations.deferredTaxResult((name) => fields[name] ?? '', deferredAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  for (const cited of ['aasb-112-sep-2023', 'AASB112_08-15_COMPmar20_07-21.pdf', 'AASB18_06-24_AppendixD_0.pdf', 'ad-aasb-112-12-12-dec-2012',
    'C2004A03348/2026-07-01', 'tax-rates-201112-to-202021', 'tax-rates-2025-26', 'read 22 November 2026']) {
    assert.ok(deferredHtml.includes(cited), cited);
  }
});

test('the deferred tax worksheet agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./deferred-tax-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /58076d30b6dc9aa4a0a8135c322770b257871481/);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 89);
  assert.equal(cases.length, 389);
  let refused = 0;
  for (const { source, command, call, refused: code, ...want } of cases) {
    assert.equal(command, 'deferred-tax');
    if (code) {
      refused += 1;
      assert.equal(dtCode(call), code, source);
      continue;
    }
    const r = calculations.deferredTax(call);
    assert.deepEqual(Object.fromEntries(Object.keys(want).map((key) => [key, r[key]])), want, source);
    assert.deepEqual(Object.keys(r.amounts), Object.keys(want.amounts), source);
  }
  assert.equal(refused, 166);
});

test('the deferred tax worksheet works the spec’s vectors', () => {
  const v1 = calculations.deferredTax(dtBase({}));
  assert.deepEqual([v1.amounts.taxable_temporary_differences, v1.amounts.deductible_temporary_differences, v1.amounts.net_deferred_tax_liability,
    v1.amounts.origination_and_reversal, v1.rates.effective_tax_rate], ['23000.00', '12000.00', '3300.00', '1200.00', '0.3120']);
  assert.deepEqual(v1.warnings, []);
  // V4: taxable income $1,000 short of what the inputs explain.
  const v4 = calculations.deferredTax(dtBase({ taxable_income: '99000.00' }));
  assert.deepEqual([v4.amounts.taxable_income_difference, v4.amounts.reconciliation_difference], ['-1000.00', '-300.00']);
  assert.deepEqual(v4.warnings, [calculations.DEFERRED_TAX_MISMATCH]);
  // V2 with the losses used: recognition -$1,250 and the used amount's -$3,750 line.
  const v2 = calculations.deferredTax(dtBase({ year: '2024-25', base_rate_entity: true, expected_rate: 'base_rate_entity',
    items: [dtItem('Equipment', 'asset', '40000.00', '30000.00', '50000.00', '45000.00')], unused_tax_losses: '5000.00',
    opening_unused_tax_losses: '20000.00', opening_unrecognised_deductible: '20000.00', unrecognised_used: '15000.00', accounting_profit: '30000.00',
    non_deductible_expenses: '0.00', non_assessable_income: '2000.00', taxable_income: '8000.00' }));
  assert.deepEqual(['rate_change_effect', 'recognition_change_effect', 'origination_and_reversal', 'unrecognised_used_effect', 'reconciliation_difference']
    .map((id) => v2.amounts[id]), ['-250.00', '-1250.00', '1250.00', '-3750.00', '0.00']);
  assert.equal(v2.rates.effective_tax_rate, '0.0583');
  // The spec's rounding vector: each line rounded to the cent leaves 2 cents.
  const cents = calculations.deferredTax(dtBase({ year: '2020-21', base_rate_entity: true, expected_rate: 'base_rate_entity',
    items: [dtItem('Asset', 'asset', '10000.02', '0.00', '0.00', '0.00'), dtItem('Liability', 'liability', '2000.01', '0.00', '0.00', '0.00')],
    accounting_profit: '50000.01', non_deductible_expenses: '1000.01', non_assessable_income: '500.02', taxable_income: '42499.99' }));
  assert.deepEqual([cents.amounts.taxable_income_difference, cents.amounts.reconciliation_difference], ['0.00', '0.02']);
  // V6: a liability's tax base above its carrying amount is taxable.
  assert.equal(calculations.deferredTax(dtBase({ items: [dtItem('Income', 'liability', '1000.00', '1600.00', '0.00', '0.00')] })).items[0]
    .temporary_difference, '600.00');
});

test('the deferred tax worksheet turns on the year, the rates and a nil profit', () => {
  const rate = (year, bre) => calculations.deferredTax(dtBase({ year, base_rate_entity: bre })).rates.applicable_rate;
  assert.deepEqual([rate('2020-21', true), rate('2021-22', true), rate('2026-27', true), rate('2020-21', false)], ['0.26', '0.25', '0.25', '0.30']);
  assert.deepEqual(['2019-20', '2027-28'].map((year) => dtCode(dtBase({ year }))), ['period.unsupported', 'period.unsupported']);
  assert.equal('effective_tax_rate' in calculations.deferredTax(dtBase({ accounting_profit: '-0' })).rates, false);
  // A nil expense over a loss keeps the quotient's sign, as the command writes it.
  const nil = calculations.deferredTax(dtBase({ items: [dtItem('Cash', 'asset', '1.00', '1.00', '1.00', '1.00')], accounting_profit: '-100.00',
    non_deductible_expenses: '0.00', taxable_income: '0.00' }));
  assert.equal(nil.rates.effective_tax_rate, '-0.0000');
  // The rate change is accepted when the year's rate is the closing rate, or the opening balances are nil.
  const change = { year: '2021-22', expected_rate: 'base_rate_entity' };
  assert.equal(dtCode(dtBase({ ...change, base_rate_entity: true })), 'computed');
  assert.equal(dtCode(dtBase(change)), 'deferred_tax.rate_change_unscheduled');
  assert.equal(dtCode(dtBase({ ...change, items: [dtItem('New', 'asset', '10.00', '0.00', '0.00', '0.00')] })), 'computed');
});

test('the deferred tax worksheet refuses as the command does, in its order', () => {
  assert.equal(dtCode(dtBase({ surplus: '1', year: '2019-20' })), 'input.field_unknown');
  const missing = dtBase({ year: '2019-20' });
  delete missing.tax_offsets;
  assert.equal(dtCode(missing), 'input.missing_field');
  assert.equal(dtCode(dtBase({ taxable_income: '1e3', scope_confirmed: false })), 'input.decimal_unreadable');
  assert.equal(dtCode(dtBase({ scope_confirmed: false, business_combination: true })), 'scope.not_confirmed');
  assert.equal(dtCode(dtBase({ business_combination: true, uncertain_tax_treatment: true, items: [] })), 'deferred_tax.business_combination');
  assert.equal(dtCode(dtBase({ outside_profit_or_loss: true, items: [] })), 'deferred_tax.outside_profit_or_loss');
  for (const items of [[], {}, [{ label: ' ', class: 'asset', carrying_amount: '1', tax_base: '1', opening_carrying_amount: '1', opening_tax_base: '1' }],
    [dtItem('A', 'equity', '1', '1', '1', '1')], [dtItem('A', 'asset', '1.001', '1', '1', '1')], [dtItem('A', 'asset', '-1', '1', '1', '1')],
    [{ ...dtItem('A', 'asset', '1', '1', '1', '1'), note: 'x' }], [dtItem('x'.repeat(201), 'asset', '1', '1', '1', '1')]]) {
    assert.equal(dtCode(dtBase({ items, base_rate_entity: 'yes' })), 'deferred_tax.item_invalid', JSON.stringify(items).slice(0, 60));
  }
  assert.equal(dtCode(dtBase({ items: [dtItem('A', 'asset', ' 1 ', '-0', '1', '1')] })), 'computed');
  assert.equal(dtCode(dtBase({ base_rate_entity: 'yes', expected_rate: 'high' })), 'input.flag_invalid');
  assert.equal(dtCode(dtBase({ expected_rate: 'high' })), 'deferred_tax.expected_rate_invalid');
  assert.equal(dtCode(dtBase({ year: '2020-21', opening_expected_rate: 'base_rate_entity', unused_tax_losses: '-1' })), 'deferred_tax.opening_rate_unscheduled');
  assert.equal(dtCode(dtBase({ unused_tax_losses: '-1', accounting_profit: '1.001' })), 'input.amount_invalid');
  assert.equal(dtCode(dtBase({ accounting_profit: '1.001' })), 'input.signed_amount_invalid');
  assert.equal(dtCode(dtBase({ accounting_profit: '-1000000000000.00' })), 'computed');
  assert.equal(dtCode(dtBase({ unrecognised_used: '0.01', unrecognised_deductible: '99999999' })), 'deferred_tax.unrecognised_used_above_opening');
  assert.equal(dtCode(dtBase({ unrecognised_deductible: '12000.01' })), 'deferred_tax.unrecognised_above_deductible');
  assert.equal(dtCode(dtBase({ unrecognised_deductible: '12000.00' })), 'computed');
  assert.equal(dtCode(dtBase({ tax_offsets: '30000.01' })), 'deferred_tax.offsets_above_tax');
});

test('the deferred tax form sends the rows with a name or an amount, in order', () => {
  const fields = formDefaults(deferredHtml);
  const form = (more) => calculations.deferredTaxFormInput((name) => ({ ...fields, ...more })[name] ?? '');
  assert.deepEqual(form({}).items.map((it) => it.label), ['Plant', 'Leave provision', 'Prepayment']);
  assert.deepEqual(form({ 'item-2-label': '', 'item-2-carrying': '', 'item-2-base': '', 'item-2-opening-carrying': '', 'item-2-opening-base': '',
    'item-4-label': 'Lease' }).items.map((it) => it.label), ['Plant', 'Prepayment', 'Lease']);
  assert.throws(() => calculations.deferredTaxResult((name) => ({ ...fields, 'item-4-carrying': '5' })[name] ?? '', deferredAud),
    { code: 'deferred_tax.item_invalid' });
  const result = calculations.deferredTaxResult((name) => ({ ...fields, 'taxable-income': '99000' })[name] ?? '', deferredAud);
  assert.match(result.note, /do not explain taxable income/);
  assert.deepEqual(result.tables.reconciliation.at(-2), ['Difference left', '-$300.00']);
  assert.deepEqual(result.tables.differences[1], ['Leave provision', 'liability', '-$12,000.00', 'deductible', '-$10,000.00']);
  // A nil expense over a loss is the command's '-0.0000': the page shows 0%, not -0%.
  const nil = { profit: '-50000', 'taxable-income': '0', 'non-deductible': '0', 'item-1-carrying': '0', 'item-1-base': '0',
    'item-1-opening-carrying': '0', 'item-1-opening-base': '0' };
  for (const n of [2, 3]) Object.assign(nil, { [`item-${n}-label`]: '', [`item-${n}-carrying`]: '', [`item-${n}-base`]: '',
    [`item-${n}-opening-carrying`]: '', [`item-${n}-opening-base`]: '' });
  const loss = calculations.deferredTaxResult((name) => ({ ...fields, ...nil })[name] ?? '', deferredAud);
  assert.deepEqual(loss.rows.at(-1), ['Average effective tax rate', '0%']);
});

// The blackhole expenditure page (ITAA 1997 s 40-880, read 26 November 2026) ports the business-capital-expenditure command of
// australian-accounting; the company tax page's optional statement ports the-exchequer-tally's company-tax-statement command.
const AA_MAIN = /^ryanduguid\/australian-accounting at e1f5bee /;
const s6Fixture = (file) => JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url), 'utf8'));

test('blackhole expenditure agrees with the business-capital-expenditure command on every recorded case', () => {
  const { engine, cases } = s6Fixture('blackhole-expenditure-engine-differential.json');
  assert.match(engine, AA_MAIN);
  assert.ok(cases.length >= 360);
  assert.ok(cases.filter((c) => c.source.startsWith('AA test')).length >= 60);
  for (const { source, call, refused, period, amounts, rates, items } of cases) {
    if (refused) {
      assert.throws(() => calculations.businessCapitalExpenditure(call), { code: refused }, source);
      continue;
    }
    const r = calculations.businessCapitalExpenditure(call);
    assert.deepEqual({ period: r.period, amounts: r.amounts, rates: r.rates, items: r.items }, { period, amounts, rates, items }, source);
  }
});

test('the company tax statement agrees with the company-tax-statement command on every recorded case', () => {
  const { engine, cases } = s6Fixture('company-tax-statement-engine-differential.json');
  assert.match(engine, AA_MAIN);
  assert.ok(cases.length >= 390);
  assert.ok(cases.filter((c) => c.source.startsWith('AA test')).length >= 90);
  for (const { source, call, refused, result } of cases) {
    if (refused) {
      assert.throws(() => calculations.companyTaxStatement(call), Error, source);
      continue;
    }
    assert.deepEqual(JSON.parse(JSON.stringify(calculations.companyTaxStatement(call))), result, source);
  }
});

// Edge calls the recorded cases leave out (malformed facts, each refusal and the less common branches), with each
// command's answer from its release build.
test('both engines refuse and answer each edge call as the commands do', () => {
  const fixture = s6Fixture('s40-880-company-statement-edge-cases.json');
  assert.match(fixture.engine, /^ryanduguid\/australian-accounting at 7f3c3eb /);
  const blackhole = fixture['business-capital-expenditure'];
  const statement = fixture['company-tax-statement'];
  assert.ok(blackhole.length >= 60 && statement.length >= 70);
  for (const { source, call, refused, period, amounts, rates, items } of blackhole) {
    if (refused) {
      assert.throws(() => calculations.businessCapitalExpenditure(call), { code: refused }, source);
      continue;
    }
    const r = calculations.businessCapitalExpenditure(call);
    assert.deepEqual({ period: r.period, amounts: r.amounts, rates: r.rates, items: r.items }, { period, amounts, rates, items }, source);
  }
  for (const { source, call, refused, result } of statement) {
    if (refused) {
      assert.throws(() => calculations.companyTaxStatement(call), { message: refused }, source);
      continue;
    }
    assert.deepEqual(JSON.parse(JSON.stringify(calculations.companyTaxStatement(call))), result, source);
  }
});

const blackholeHtml = readFileSync(new URL('../_includes/calculators/blackhole-expenditure.html', import.meta.url), 'utf8');
const blackholeAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });

test('the blackhole expenditure page opens on its example and cites section 40-880 read on 26 November 2026', () => {
  const example = blackholeHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const fields = formDefaults(blackholeHtml);
  const r = calculations.blackholeResult((name) => fields[name] ?? '', blackholeAud);
  assert.deepEqual([r.inputs, r.rows.map((row) => row.join('|')).join(';'), String(r.principal), r.note], example.slice(1));
  assert.match(blackholeHtml, /docid=PAC\/19970038\/40-880">section 40-880 of the <em>Income Tax Assessment Act 1997<\/em><\/a> on the ATO’s legal database, read 26 November 2026/);
  assert.match(blackholeHtml, /<h2>What the blackhole expenditure calculator does not cover<\/h2>/);
});

test('the blackhole page writes an excluded item, another entity’s former business and goodwill, and refuses a bad percentage', () => {
  const fields = formDefaults(blackholeHtml);
  const page = (more) => calculations.blackholeResult((name) => ({ ...fields, ...more })[name] ?? '', blackholeAud);
  // s 40-880(8) excludes item 1, leaving item 2's $2,500 start-up cost.
  const eight = page({ 'item-1-exclusion': '8' });
  assert.match(eight.inputs, /80% taxable purpose, excluded by section 40-880\(8\);/);
  assert.deepEqual(eight.rows[1], ['Item 1: deduction for 2025-26 (excluded, nothing to deduct)', '$0.00']);
  assert.match(eight.note, /^Excluded: item 1 by s 40-880\(8\)/);
  const other = page({ 'item-1-business': 'former', 'item-1-by': 'another_entity', 'item-1-connection': 'yes',
    'item-1-exclusion': '5(d)', 'item-1-goodwill': 'yes' });
  assert.match(other.inputs, /for a former business of another entity, 80% taxable purpose, excluded by section 40-880\(5\)\(d\);/);
  assert.deepEqual(other.rows[1], ['Item 1: deduction for 2025-26 (a fifth a year from 2023-24 to 2027-28)', '$1,600.00']);
  assert.throws(() => page({ 'item-1-purpose': 'abc' }), /Enter the taxable purpose as a percentage from 0 to 100/);
});

test('the blackhole page sends only the facts each item’s answers call for, and its percentages exactly', () => {
  const fields = formDefaults(blackholeHtml);
  const form = (more) => calculations.blackholeFormInput((name) => ({ ...fields, ...more })[name] ?? '');
  assert.deepEqual(form({}).items.map((it) => Object.keys(it).sort()), [
    ['amount', 'business', 'capital', 'exclusions', 'incurred_in', 'taxable_purpose'],
    ['amount', 'business', 'capital', 'carried_on_by', 'entity_test', 'exclusions', 'incurred_in', 'start_up_expense', 'taxable_purpose', 'within_reasonable_time']]);
  assert.equal(form({ 'item-2-amount': '' }).items.length, 1);
  const wind = form({ 'item-1-business': 'wind_up', 'item-1-connection': 'no', 'item-1-exclusion': '5(f)', 'item-1-goodwill': 'yes' }).items[0];
  assert.deepEqual([wind.assessable_income_connection, wind.exclusions, wind.goodwill_right, 'carried_on_by' in wind], [false, ['5(f)'], true, false]);
  for (const [typed, fraction] of [['75', '0.75'], ['100', '1'], ['0', '0'], ['7', '0.07'], ['12.345', '0.12345'], ['100.0', '1']]) {
    assert.equal(calculations.blackholeFormInput((name) => ({ ...fields, 'item-1-purpose': typed })[name] ?? '').items[0].taxable_purpose, fraction);
  }
  assert.throws(() => calculations.blackholeResult((name) => ({ ...fields, 'item-1-amount': '', 'item-2-amount': '' })[name] ?? '', blackholeAud),
    /at least one item/);
});

test('blackhole expenditure spreads, deducts at once, excludes and refuses as section 40-880 does', () => {
  const item = (more) => ({ amount: '1000', incurred_in: '2025-26', capital: true, business: 'current', taxable_purpose: '1', exclusions: [], ...more });
  const run = (year, ...items) => calculations.businessCapitalExpenditure({ items, year, scope_confirmed: true });
  const code = (year, ...items) => {
    try {
      run(year, ...items);
    } catch (error) {
      return error.code;
    }
    return 'computed';
  };
  assert.deepEqual(run('2025-26', item({ amount: '1000', taxable_purpose: '0.3' })).amounts,
    { expenditure: '1000.00', deductible_expenditure: '300.00', deduction: '60.00', remaining_expenditure_after_year: '240.00' });
  assert.equal(run('2027-28', item({ incurred_in: '2022-23' })).amounts.deduction, '0.00');
  assert.equal(run('2026-27', item({ incurred_in: '2022-23' })).amounts.deduction, '200.00');
  const startUp = { business: 'proposed', carried_on_by: 'you', within_reasonable_time: true, start_up_expense: 'advice_or_services' };
  assert.equal(run('2025-26', item({ ...startUp, entity_test: 'covered_by_2b' })).amounts.deduction, '1000.00');
  assert.equal(run('2026-27', item({ ...startUp, entity_test: 'covered_by_2b' })).amounts.deduction, '0.00');
  assert.equal(run('2025-26', item({ ...startUp, within_reasonable_time: false, entity_test: 'covered_by_2b' })).amounts.deduction, '0.00');
  assert.equal(run('2025-26', item({ exclusions: ['5(d)'], goodwill_right: false })).amounts.deduction, '0.00');
  assert.equal(run('2025-26', item({ amount: '1', taxable_purpose: '0.333333333333333333333333333333333333333333' })).items[0].deductible_expenditure,
    '0.3333333333333333333333333333333333333333');
  assert.equal(code('2025-26', item({ exclusions: ['5(f)'], goodwill_right: false })), 'business_capital.cgt_amount');
  assert.equal(code('2025-26', item({ exclusions: ['5(a)'] })), 'business_capital.depreciating_asset_cost');
  assert.equal(code('2025-26', item({ incurred_in: '2019-20' })), 'business_capital.incurred_before_july_2020');
  assert.equal(code('2024-25', item({ incurred_in: '2025-26' })), 'business_capital.incurred_after_year');
  assert.equal(code('2025-26', item({ capital: false })), 'business_capital.not_capital');
  assert.equal(code('2025-26', item({ extra: 1 })), 'input.field_unknown');
  assert.equal(code('2019-20', item({})), 'period.unsupported');
});

const companyHtml = readFileSync(new URL('../_includes/calculators/company-tax.html', import.meta.url), 'utf8');
const companyAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });

test('the company tax page’s statement option adds the return’s labels and checks taxable income against label A', () => {
  const fields = formDefaults(companyHtml);
  assert.equal(fields.statement, 'no');
  const input = { turnover: fields.turnover, assessable: fields.assessable, passive: fields.passive, taxable: fields.taxable, existed: true,
    prior: { turnover: fields['prior-turnover'], assessable: fields['prior-assessable'], passive: fields['prior-passive'] },
    dividend: fields.dividend, franking: fields.franking, marginal: fields.marginal };
  const page = (more, taxable = input.taxable) => calculations.companyTaxPageResult({ ...input, taxable },
    (name) => ({ ...fields, ...more })[name] ?? '', companyAud, calculations.companyTaxResult);
  assert.deepEqual(page({}), calculations.companyTaxResult(input, companyAud));
  const on = page({ statement: 'yes', 'statement-k': '20000' });
  assert.deepEqual(on.rows.slice(-3), [['Tax payable (T5)', '$26,000.00'], ['PAYG instalments (K)', '$20,000.00'], ['Amount due (S)', '$6,000.00']]);
  assert.match(on.inputs, /; calculation statement for 2026-27$/);
  const losses = { statement: 'yes', 'statement-loss-1-year': '2024', 'statement-loss-1-amount': '30000', 'statement-loss-1-test': 'same_business',
    'statement-loss-2-year': '2023', 'statement-loss-2-amount': '9000', 'statement-loss-2-test': 'failed' };
  assert.throws(() => page(losses), /taxable income of \$74,000\.00 \(label A\)/);
  assert.deepEqual(page(losses, '74000').rows.slice(-4, -2), [['Taxable income for 2026-27 (label A)', '$74,000.00'], ['Gross tax at 25% (labels T1 and B)', '$18,500.00']]);
  // The ATO's Division 160 example for 2026-27: a $900,000 loss carried back to 2 years before it, capped by each year's liability.
  const back = { statement: 'yes', 'statement-deductions': '1004000', 'statement-carry-back': 'yes', 'statement-conditions': 'yes', 'statement-balance': '500000',
    'statement-back-1-amount': '405000', 'statement-back-1-liability': '120000', 'statement-back-1-exempt': '5000',
    'statement-back-2-amount': '495000', 'statement-back-2-liability': '210000' };
  const r = page(back, '0');
  assert.deepEqual(r.rows.slice(-5), [['Amount refundable (S)', '$223,750.00'], ['Tax loss for the year (s 36-10)', '$900,000.00'],
    ['Carried back (Division 160)', '$900,000.00'], ['Loss carry back tax offset, in label E', '$223,750.00'], ['Carried forward', '$0.00']]);
  assert.throws(() => page({ ...back, 'statement-year': '2025' }, '0'), /no loss carry back tax offset for the claim year ending in 2025/);
  assert.throws(() => page({ ...back, 'statement-conditions': 'no' }, '0'), /condition corporate_tax_entity_throughout is not stated as true/);
});

test('the company tax page sends a chosen loss deduction and shows the losses net exempt income absorbs', () => {
  const fields = formDefaults(companyHtml);
  const input = { turnover: fields.turnover, assessable: fields.assessable, passive: fields.passive, existed: true,
    prior: { turnover: fields['prior-turnover'], assessable: fields['prior-assessable'], passive: fields['prior-passive'] },
    dividend: fields.dividend, franking: fields.franking, marginal: fields.marginal };
  // s 36-17(3): $5,000 of net exempt income absorbs the first $5,000 of the $30,000 loss; $1,000 more is chosen, so
  // taxable income is $104,000 less $1,000.
  const more = { statement: 'yes', 'statement-exempt': '5000', 'statement-chosen': ' 1000 ', 'statement-loss-1-year': '2024',
    'statement-loss-1-amount': '30000', 'statement-loss-1-test': 'same_business' };
  const value = (name) => ({ ...fields, ...more })[name] ?? '';
  assert.equal(calculations.statementFormInput(value).loss_deduction_chosen, ' 1000 ');
  const r = calculations.companyTaxPageResult({ ...input, taxable: '103000' }, value, companyAud, calculations.companyTaxResult);
  assert.ok(r.rows.some(([label, v]) => label === 'Prior-year losses absorbed by net exempt income (s 36-17)' && v === '$5,000.00'));
  assert.ok(r.rows.some(([label, v]) => label === 'Taxable income for 2026-27 (label A)' && v === '$103,000.00'));
});

test('the company tax statement refuses what its command refuses and works only the carry back years the law covers', () => {
  const company = { financial_year: 2027, aggregated_turnover: '60000000', assessable_income: '100000', passive_income: '0', deductions: '0' };
  const refused = (more) => assert.throws(() => calculations.companyTaxStatement({ ...company, ...more }), Error, JSON.stringify(more));
  for (const fy of [2024, 2025, 2026]) refused({ financial_year: fy, deductions: '200000', loss_carry_back: { franking_account_balance: '1' } });
  refused({ financial_year: 2020 });
  // 2025-26 has no offset under either version, whatever conditions are stated.
  const every = Object.fromEntries([...calculations.CARRY_BACK_CONDITIONS.temporary, ...calculations.CARRY_BACK_CONDITIONS.permanent]
    .map((key) => [key, true]));
  assert.throws(() => calculations.companyTaxStatement({ ...company, financial_year: 2026, deductions: '200000',
    loss_carry_back: { franking_account_balance: '100000', conditions: every, carry_backs: [{ loss_year: 2026, earlier_year: 2025, amount: '1000' }],
      earlier_years: [{ year: 2025, income_tax_liability: '50000', liability_previously_used: '0' }] } }),
  /no loss carry back tax offset for the claim year ending in 2026/);
  refused({ consolidated_group: true });
  refused({ prior_year_losses: [{ loss_year: 2015, amount: '1', test: 'similar_business' }] });
  refused({ prior_year_losses: [{ loss_year: 2025, amount: '1', test: 'part_year' }] });
  refused({ non_refundable_non_carry_forward_offsets: '1', franking_tax_offsets: '2' });
  assert.deepEqual(calculations.CARRY_BACK_CONDITIONS.permanent.length, 7);
  const r = calculations.companyTaxStatement({ ...company, prior_year_losses: [{ loss_year: 2026, amount: '50000', test: 'continuity_of_ownership' }] });
  assert.deepEqual([r.calculation_statement.A, r.taxable_income.prior_year_losses[0].remaining], ['50000.00', '0.00']);
});

// The FBT return and FBT instalment engines against the australian-accounting commands fbt-return and
// fbt-instalment: every call of their tests and 500 seeded calls, each benefit given as its worksheet's amounts.
test('FBT return and instalment engines agree with australian-accounting on every recorded case', () => {
  const [header, ...cases] = readFileSync(new URL('./fbt-return-engine-differential.json', import.meta.url), 'utf8').trim().split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(cases.length, header.cases);
  assert.ok(cases.length >= 700);
  for (const c of cases) {
    const call = JSON.stringify(c.call);
    if (c.expected.refused) {
      assert.throws(() => calculations.fbtInstalment(c.call), (e) => e.code === c.expected.refused, call);
    } else if (c.command === 'fbt-instalment') {
      assert.deepEqual(calculations.fbtInstalment(c.call).labels, c.expected.labels, call);
    } else {
      const r = calculations.fbtReturn(c.call);
      assert.deepEqual(r.labels, c.expected.labels, call);
      assert.deepEqual(r.item23.map(({ category: _, ...row }) => row), c.expected.item23, call);
      assert.deepEqual(r.employees, c.expected.employees, call);
      assert.deepEqual(r.capping, c.expected.capping, call);
      for (const [key, value] of Object.entries(r.amounts)) assert.equal(value, c.expected.amounts[key], `${call} ${key}`);
    }
  }
});

test('FBT return refuses what the command refuses before any worksheet runs', () => {
  const car = { employee: 'A', label: '23A', gst_type: 'type_1', excluded: false, gross_taxable_value: '1000.00', taxable_value: '1000.00' };
  const refused = (input, code) => assert.throws(() => calculations.fbtReturn({ year_ended: 2027, benefits: [car], ...input }),
    (e) => e.code === code, code);
  refused({ year_ended: 2025 }, 'period.unsupported');
  refused({ employer_kind: 'rebatable' }, 'fbt_return.rebatable_days_invalid');
  refused({ rebatable_days: 10, employer_days: 20 }, 'input.field_unknown');
  refused({ employer_kind: 'church' }, 'fbt_return.employer_kind_unsupported');
  refused({ payroll_tax: '1' }, 'input.field_unknown');
  refused({ benefits: [] }, 'input.missing_field');
  refused({ benefits: [{ ...car, label: '23P' }] }, 'fbt_return.exclusion_conflict');
  refused({ benefits: [{ ...car, gst_type: 'type_3' }] }, 'fbt_return.gst_type_missing');
  refused({ benefits: [{ ...car, entertainment: 'salary_packaged' }] }, 'input.field_unknown');
  refused({ employer_kind: 'public_hospital', benefits: [{ ...car, excluded: true, entertainment: 'salary_packaged' }] },
    'fbt_return.entertainment_invalid');
  refused({ employer_kind: 'public_hospital', benefits: [{ ...car, taxable_value: '0.00', electric_car_exempt: true,
    reportable_taxable_value: '900.00' }] }, 'fbt_return.nfp_exempt_car_unsupported');
  refused({ benefits: [{ ...car, employee_contribution: '1.00' }] }, 'fbt_return.amounts_inconsistent');
  refused({ instalments_reported: '1.001' }, 'input.amount_invalid');
  // Each benefit's own checks (the command's input.rs and kind.rs codes; the site adds the 3 for amounts it takes ready-made).
  const nfp = (b) => refused.bind(null, { employer_kind: 'public_hospital', benefits: [{ ...car, ...b }] });
  refused({ benefits: [null] }, 'input.not_object');
  refused({ benefits: [{ ...car, extra: 1 }] }, 'input.field_unknown');
  refused({ benefits: [{ ...car, employee: ' ' }] }, 'input.missing_field');
  refused({ benefits: [{ ...car, employee: 5 }] }, 'input.missing_field');
  refused({ benefits: [{ ...car, label: '23Z' }] }, 'fbt_return.benefit_label_unsupported');
  refused({ benefits: [{ ...car, excluded: 'no' }] }, 'input.flag_invalid');
  refused({ benefits: [{ ...car, electric_car_exempt: 'yes' }] }, 'input.flag_invalid');
  refused({ benefits: [{ ...car, label: '23E', taxable_value: '0.00', electric_car_exempt: true, reportable_taxable_value: '1.00' }] },
    'fbt_return.exempt_car_label');
  refused({ benefits: [{ ...car, electric_car_exempt: true, reportable_taxable_value: '1.00' }] }, 'fbt_return.exempt_car_taxable');
  refused({ benefits: [{ ...car, reportable_taxable_value: '1.00' }] }, 'input.field_unknown');
  refused({ benefits: [{ ...car, gross_taxable_value: 1000 }] }, 'input.amount_invalid');
  nfp({ label: '23N', excluded: true, entertainment: 'salary_packaged' })('fbt_return.entertainment_invalid');
  nfp({ label: '23E', entertainment: 'not_salary_packaged' })('fbt_return.entertainment_invalid');
  nfp({ label: '23E', entertainment: 'packaged' })('fbt_return.entertainment_invalid');
  // Amounts below nil are written with a minus sign, as the command's Decimal writes them.
  assert.deepEqual([fbtMoney(-12345n), fbtMoney(5n)], ['-123.45', '0.05']);
  assert.throws(() => calculations.fbtInstalment({ year_ended: 2027, quarter: 1, ato_instalment: 1000 }), (e) => e.code === 'input.amount_invalid');
});

test('FBT return page writes a rebatable employer\'s days, entertainment and exempt car, and the instalment\'s other forms', () => {
  const fields = formDefaults(readFileSync(new URL('../_includes/calculators/fbt-return.html', import.meta.url), 'utf8'));
  const shown = (v) => `$${v.toFixed(2)}`;
  const form = { ...fields, kind: 'rebatable', 'rebatable-days': '200', 'employer-days': '365', instalments: ' 1000 ' };
  for (let n = 1; n <= FBT_RETURN_ROWS; n += 1) form[`b${n}-employee`] = '';
  Object.assign(form, { 'b1-employee': 'A', 'b1-label': '23E', 'b1-type': 'type_1', 'b1-excluded': 'no', 'b1-gross': '20000', 'b1-contribution': '',
    'b1-taxable': '20000', 'b1-extra': 'packaged', 'b2-employee': 'B', 'b2-label': '23E', 'b2-type': 'type_2', 'b2-excluded': 'yes', 'b2-gross': '300',
    'b2-contribution': '0', 'b2-taxable': '300', 'b2-extra': 'not-packaged', 'b3-employee': 'C', 'b3-label': '23A', 'b3-type': 'type_1',
    'b3-excluded': 'no', 'b3-gross': '0', 'b3-contribution': '0', 'b3-taxable': '0', 'b3-extra': 'ev', 'b3-reportable': '5000' });
  const value = (name) => form[name] ?? '';
  const input = calculations.fbtFormInput(value);
  assert.deepEqual(input, { year_ended: Number(fields.year), employer_kind: 'rebatable', rebatable_days: 200, employer_days: 365,
    instalments_reported: '1000', benefits: [
      { employee: 'A', label: '23E', gst_type: 'type_1', excluded: false, gross_taxable_value: '20000',
        taxable_value: '20000', entertainment: 'salary_packaged' },
      { employee: 'B', label: '23E', gst_type: 'type_2', excluded: true, gross_taxable_value: '300', employee_contribution: '0',
        taxable_value: '300', entertainment: 'not_salary_packaged' },
      { employee: 'C', label: '23A', gst_type: 'type_1', excluded: false, gross_taxable_value: '0', employee_contribution: '0',
        taxable_value: '0', electric_car_exempt: true, reportable_taxable_value: '5000' }] });
  // Benefit 1 is not optional: a blank employee is refused rather than dropping its amounts.
  assert.throws(() => calculations.fbtFormInput((name) => (name === 'b1-employee' ? ' ' : value(name))), /Enter the employee for benefit 1\./);
  const result = calculations.fbtReturnResult(value, shown);
  const r = calculations.fbtReturn(input);
  assert.match(result.inputs, /rebatable on 200 of 365 days, instalments reported \$1000\.00; A 23E type 1 \$20000\.00 salary packaged entertainment; B 23E type 2 \$300\.00 excluded; C 23A type 1 \$0\.00 exempt electric car, \$5000\.00 reportable$/);
  const over = r.capping.employees.map((e) => [`${e.employee}: grossed-up amount over the $${Number(r.capping.cap).toFixed(2)} cap`, `$${Number(e.over).toFixed(2)}`]);
  assert.ok(over.length > 0);
  assert.deepEqual(result.rows.slice(-over.length), over);
  assert.equal(result.note, r.warnings[0] ?? 'Benefits each employee receives are capped as FBTAA s 5B(1E) or s 65J(2B) applies; excluded meal entertainment and car parking are disregarded');
  const instalment = (more) => calculations.fbtInstalmentResult((name) => ({ ...fields, ...more })[name] ?? '', shown);
  const ato = instalment({ vary: 'no', 'ato-instalment': '2500' });
  assert.deepEqual([ato.rows, ato.principal, ato.note], [[['Label F1, ATO instalment amount', '$2500.00'], ['Label 6A, FBT instalment', '$2500.00']], 1,
    'Not varied: 6A is the F1 amount (FBTAA s 104)']);
  assert.match(ato.inputs, /ATO instalment \$2500\.00$/);
  // Quarter 1 varied: a quarter of the estimate, with no earlier instalments to take off (FBTAA s 111(1)).
  const first = instalment({ quarter: '1', vary: 'yes', estimate: '8000', previous: '', credits: '' });
  assert.equal(calculations.fbtInstalmentFormInput((name) => ({ ...fields, quarter: '1', vary: 'yes' })[name] ?? '').previous_instalments, undefined);
  assert.deepEqual([first.rows[2], first.principal], [['Label 6A, FBT instalment', '$2000.00'], 2]);
  assert.match(first.note, /^Estimate times 1 quarter of the year/);
  assert.doesNotMatch(first.inputs, /earlier instalments/);
  const third = calculations.fbtInstalmentFormInput((name) => ({ ...fields, quarter: '3', vary: 'yes', previous: '', credits: '' })[name] ?? '');
  assert.deepEqual([third.previous_instalments, third.previous_credits], [undefined, undefined]);
  assert.throws(() => instalment({ quarter: '3', vary: 'yes', estimate: '28000', reason: '31', previous: ' ', credits: '' }),
    { message: /^previous_instalments is required to vary the second, third or fourth instalment/ });
  assert.ok(instalment({ quarter: '3', vary: 'yes', estimate: '28000', reason: '31', previous: '14000', credits: '' }).inputs
    .endsWith('earlier instalments $14000.00 less credits $0.00'));
  const rebatable = (more) => calculations.fbtReturnResult((name) => ({ ...fields, kind: 'rebatable', ...more })[name] ?? '', shown);
  for (const blank of ['rebatable-days', 'employer-days']) {
    assert.throws(() => rebatable({ [blank]: '' }), { code: 'fbt_return.rebatable_days_invalid' }, blank);
  }
  // $10,000 of type 2 benefits: 10,000 / 0.53 with the cents dropped is $18,867; the ATO's 1.8868 gives $18,868, as the page says.
  const one = { ...fields, kind: 'taxable', 'b1-employee': 'A', 'b1-label': '23E', 'b1-type': 'type_2', 'b1-excluded': 'no', 'b1-gross': '10000',
    'b1-contribution': '0', 'b1-taxable': '10000', 'b1-extra': '' };
  for (let n = 2; n <= FBT_RETURN_ROWS; n += 1) one[`b${n}-employee`] = '';
  const ten = calculations.fbtReturnResult((name) => one[name] ?? '', shown);
  assert.deepEqual(ten.rows.find(([label]) => label.endsWith('reportable fringe benefits amount')), ['A: reportable fringe benefits amount', '$18867.00']);
  assert.match(ten.note, /^Type 1 benefits are grossed up by the exact s 5B formulas, about 2\.0802/);
  assert.ok(calculatorInclude('fbt-return').includes('on $10,000, $18,868 rather than the calculator’s $18,867.'));
});

test('FBT return page reads its forms and writes items 14A to 19, reportable amounts and the instalment', () => {
  const fields = formDefaults(readFileSync(new URL('../_includes/calculators/fbt-return.html', import.meta.url), 'utf8'));
  const shown = (v) => `$${v.toFixed(2)}`;
  const result = calculations.fbtReturnResult((name) => fields[name] ?? '', shown);
  assert.deepEqual(result.rows[result.principal], ['Item 19, amount of tax payable', '$18735.61']);
  assert.ok(result.rows.some(([label, value]) => label === 'A: reportable fringe benefits amount' && value === '$18867.00'));
  const instalment = calculations.fbtInstalmentResult((name) => fields[name] ?? '', shown);
  assert.deepEqual(instalment.rows[instalment.principal], ['Label 6A, FBT instalment', '$1000.00']);
});

// The S8 pages port australian-accounting commands: foreign-resident-withholding (TAA 1953 Sch 1 ss 14-200 to 14-235),
// and solomons-sword's partnership-net-income (ITAA 1936 ss 90 to 92) and trust-loss-tests (ITAA 1936 Sch 2F), read 27 November 2026.
const S8_MAIN = /^ryanduguid\/australian-accounting at 4df634b /;
const s8Fixture = (file) => JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url), 'utf8'));

test('foreign resident capital gains withholding agrees with the foreign-resident-withholding command on every recorded case', () => {
  const { engine, cases } = s8Fixture('foreign-resident-withholding-engine-differential.json');
  const authorities = s8Fixture('foreign-resident-withholding-authorities.json');
  assert.match(engine, S8_MAIN);
  assert.ok(cases.length >= 600);
  assert.ok(cases.filter((c) => c.source.startsWith('AA test')).length >= 300);
  for (const { source, call, refused, message, ...want } of cases) {
    if (refused) {
      assert.throws(() => calculations.foreignResidentWithholding(call), { code: refused, message }, source);
      continue;
    }
    const r = calculations.foreignResidentWithholding(call);
    assert.deepEqual(r.authorities, authorities, source);
    const { authorities: _, ...got } = r;
    assert.deepEqual(got, want, source);
  }
});

for (const [slug, run] of [['partnership-net-income', 'partnershipNetIncome'], ['trust-loss-tests', 'trustLossTests']]) {
  test(`${slug} agrees with the solomons-sword command on every recorded case`, () => {
    const { engine, cases } = s8Fixture(`${slug}-engine-differential.json`);
    assert.match(engine, S8_MAIN);
    assert.ok(cases.length >= 340);
    assert.ok(cases.filter((c) => c.source.startsWith('AA test')).length >= 40);
    for (const { source, call, refused, result } of cases) {
      if (refused) {
        assert.throws(() => calculations[run](call), { message: refused }, source);
        continue;
      }
      assert.deepEqual(calculations[run](call), result, source);
    }
  });
}

// The S8 pages' boundary rows: the form's call, how the page writes it, and the figures each row shows.
const s8Aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
Object.assign(INPUTS, { frcgwFigures: (x) => calculations.frcgwInputsText(x, s8Aud), partnershipNetIncome: (x) => calculations.partnershipInputsText(x, s8Aud),
  trustLossTests: (x) => calculations.trustLossInputsText(x) });
Object.assign(ENGINE_LABELS, {
  frcgwFigures: { withholdingBase: (v) => `withholding base ${dollars(v)}`, amountPayable: (v) => `amount to pay the ATO ${dollars(v)}`,
    nilReason: (v) => (v === null ? 'withholding applies' : `nothing to withhold: ${v}`) },
  partnershipNetIncome: { deductions_counted: (v) => `deductions counted ${dollars(Number(v))}`, net_income: (v) => `net income ${dollars(Number(v))}`,
    partnership_loss: (v) => `partnership loss ${dollars(Number(v))}` },
  trustLossTests: { deductible: (v) => (v === true ? 'prior-year loss deductible' : v === false ? 'prior-year loss not deductible' : 'deductibility not established') },
});
Object.assign(FORM_CALLS, { frcgwFigures: (f) => [calculations.frcgwFormInput((name) => f[name] ?? '')],
  partnershipNetIncome: (f) => [calculations.partnershipFormInput((name) => f[name] ?? '')], trustLossTests: (f) => [calculations.trustLossFormInput((name) => f[name] ?? '')] });

test('the S8 pages put their refusals in the page’s words', () => {
  const frcgwForm = { date: '2026-03-15', asset: 'taxable_australian_real_property', 'market-value': '800000', price: '800000', option: '800001', 'sale-price': '800000', exclusion: 'none',
    'class-nil': 'no', 'vendor-1-interest': '1', 'vendor-1-document': 'none' };
  assert.throws(() => calculations.frcgwResult((name) => frcgwForm[name] ?? '', s8Aud), { message: 'Enter an option fee no more than the purchase price.' });
  assert.throws(() => calculations.frcgwResult((name) => ({ ...frcgwForm, option: '0', 'sale-price': '880000', 'vendor-1-document': 'variation', 'vendor-1-rate': '0.05',
    'vendor-1-maximum': '850000' })[name] ?? '', s8Aud), /whether the maximum includes GST/);
  const frcgw = calculations.frcgwResult((name) => ({ ...frcgwForm, option: '0', 'vendor-1-document': 'variation', 'vendor-1-rate': '0.07', 'vendor-1-maximum': '900000' })[name] ?? '', s8Aud);
  assert.match(frcgw.inputs, / at 7% up to \$900,000\.00$/);
  const partnership = { year: '2026', 'assessable-income': '1000', deductions: '0', scope: 'none', australian: 'no', 'partner-1-name': 'A', 'partner-1-interest': '60',
    'partner-1-residency': 'non_resident', 'partner-2-name': 'B', 'partner-2-interest': '30', 'partner-2-residency': 'resident' };
  assert.throws(() => calculations.partnershipResult((name) => partnership[name] ?? '', s8Aud), /choose Yes for all the income being from Australian sources/);
  assert.throws(() => calculations.partnershipResult((name) => ({ ...partnership, australian: 'yes' })[name] ?? '', s8Aud),
    { message: 'Enter partner interests that total 100%; these total 90%.' });
  assert.throws(() => calculations.trustLossResult((name) => ({ year: '2026', 'loss-year': '2026', kind: 'fixed', excepted: 'none' })[name] ?? 'unknown'),
    { message: 'Choose a loss year earlier than the income year deducting it.' });
});

test('the S8 pages work their own examples from the form', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const frcgwPage = { date: '2026-03-15', asset: 'taxable_australian_real_property', 'market-value': '1200000', price: '1200000',
    option: '0', 'sale-price': '1200000', exclusion: 'none', 'class-nil': 'no', 'vendor-1-interest': '50', 'vendor-1-document': 'none',
    'vendor-2-interest': '50', 'vendor-2-document': 'variation', 'vendor-2-rate': '0.05', 'vendor-2-maximum': '1250000' };
  const frcgw = calculations.frcgwResult((name) => frcgwPage[name] ?? '', aud);
  assert.deepEqual(frcgw.rows[frcgw.principal], ['Amount to pay the ATO at settlement', '$120,000.00']);
  for (const [field, label] of [['market-value', 'the market value'], ['price', 'the purchase price'], ['option', 'the option fee'], ['sale-price', 'the sale price']]) {
    assert.throws(() => calculations.frcgwResult((name) => ({ ...frcgwPage, [field]: ' ' })[name] ?? '', aud), { message: `Enter ${label}, or 0.`, code: 'input.missing_field' });
  }
  assert.throws(() => calculations.frcgwResult((name) => ({ ...frcgwPage, 'vendor-1-interest': '', 'vendor-2-interest': '' })[name] ?? '', aud), /at least one vendor/);
  const partnership = calculations.partnershipResult((name) => ({ year: '2026', 'assessable-income': '1000', deductions: '1500', scope: 'none', australian: 'yes',
    'partner-1-name': 'A', 'partner-1-interest': '50', 'partner-1-residency': 'resident', 'partner-2-name': 'B', 'partner-2-interest': '50',
    'partner-2-residency': 'resident' })[name] ?? '', aud);
  assert.deepEqual(partnership.rows.slice(2), [['Partnership loss (s 90)', '$500.00'], ['A (50%): share of the loss to deduct', '$250.00'], ['B (50%): share of the loss to deduct', '$250.00']]);
  const trust = calculations.trustLossResult((name) => ({ year: '2026', 'loss-year': '2023', kind: 'non_fixed', excepted: 'family_trust', injection: 'unknown' })[name] ?? 'unknown');
  assert.deepEqual(trust.rows.at(-1), ['Prior-year loss deductible under Schedule 2F', 'Not established']);
  assert.match(trust.note, /income injection test/);
});

test('exact decimals read what the command reads, and plain decimals are digits with at most one point between digits', async () => {
  const { parse, isPlainDecimal } = await import('../assets/exact-decimal.mjs');
  const read = (text) => { const x = parse(text); return x && `${x.neg ? '-' : ''}${x.coef}e${x.exp}${x.special ?? ''}`; };
  assert.deepEqual(['1', '+1.50', '-.5', '5.', '1e3', '1.5E-2', ' 7 ', '000.100'].map(read), ['1e0', '150e-2', '-5e-1', '5e0', '1e3', '15e-3', '7e0', '100e-3']);
  assert.deepEqual(['', '.', '+', '-', 'e5', '1e', '1e+', '1e5e5', '1..2', '1.2.3', '+-1', '--1', '1_0', '１', 'x'].map(read), Array(15).fill(null));
  assert.equal(read('-Infinity'), '-0e0inf');
  assert.equal(read('NaN12'), '0e0nan');
  assert.deepEqual(['0', '12', '1.5', '10.25'].map(isPlainDecimal), [true, true, true, true]);
  assert.deepEqual(['', '.', '.5', '5.', '1.2.3', '-1', '1e3', ' 1', '１'].map(isPlainDecimal), Array(9).fill(false));
});

// The motor vehicle duty, insurance duty and Victorian property taxes pages: ports of australian-accounting's
// motor-vehicle-duty, insurance-duty and vic-property-taxes commands, checked against the commands' release build.
const s9Code = (run) => {
  try {
    run();
  } catch (error) {
    return error.code;
  }
  return 'computed';
};
const s9Engines = { 'motor-vehicle-duty': calculations.motorVehicleDuty, 'insurance-duty': calculations.insuranceDuty,
  'vic-property-taxes': calculations.vicPropertyTaxes };
const s9Sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
for (const [command, tests, total, refusals] of [['motor-vehicle-duty', 275, 575, 107], ['insurance-duty', 253, 552, 135], ['vic-property-taxes', 99, 312, 145]]) {
  test(`the ${command} page agrees with the australian-accounting command on every differential case`, () => {
    const { engine, cases } = JSON.parse(readFileSync(new URL(`./${command}-engine-differential.json`, import.meta.url), 'utf8'));
    assert.match(engine, /at 4df634b /);
    assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, tests);
    assert.equal(cases.length, total);
    let refused = 0;
    for (const { source, call, refused: code, ...want } of cases) {
      if (code) {
        refused += 1;
        assert.equal(s9Code(() => s9Engines[command](structuredClone(call))), code, source);
        continue;
      }
      const r = s9Engines[command](structuredClone(call));
      assert.deepEqual({ period: r.year, amounts: s9Sorted(r.amounts), rates: s9Sorted(r.rates) },
        { period: want.period, amounts: s9Sorted(want.amounts), rates: s9Sorted(want.rates) }, source);
    }
    assert.equal(refused, refusals);
  });
}

test('the motor vehicle duty page charges each band edge and the conditional inputs where they belong', () => {
  const base = shownCases['motor-vehicle-duty'].rows[0].call[0];
  const duty = (more) => calculations.motorVehicleDuty({ ...base, ...more }).amounts.duty;
  // New South Wales: $3 for every $100, or part, to $45,000; from $45,001 the higher band, so $45,001 pays $1,350 plus $5.
  assert.deepEqual([duty({ dutiable_value: '45000' }), duty({ dutiable_value: '45001' }), duty({ dutiable_value: '101' })], ['1350.00', '1355.00', '6.00']);
  // Western Australia rounds down to 5 cents; $30,000 is at 3.50%.
  assert.deepEqual([duty({ jurisdiction: 'wa', dutiable_value: '30000' }), duty({ jurisdiction: 'wa', dutiable_value: '1001' })], ['1050.00', '27.50']);
  // The ACT's used vehicles other than AAA pay Category C, and DI2026-154 applies from 1 February 2027.
  const act = { jurisdiction: 'act', emissions_category: 'd', new_vehicle: false, dutiable_value: '30000' };
  assert.deepEqual([duty(act), duty({ ...act, new_vehicle: true }), duty({ ...act, new_vehicle: true, duty_date: '2027-02-01' })],
    ['951.00', '1359.00', '1449.00']);
  assert.equal(duty({ jurisdiction: 'nt', electric: true, dutiable_value: '50001' }), '3.00');
  assert.equal(duty({ jurisdiction: 'sa', dutiable_value: '1' }), '5.00');
  for (const [more, code] of [[{ engine: 'up_to_4_cylinders' }, 'input.field_unknown'], [{ jurisdiction: 'qld' }, 'input.missing_field'],
    [{ dutiable_value: '100.50' }, 'input.amount_not_whole_dollars'], [{ duty_date: '2027-07-01' }, 'motor_vehicle_duty.date_outside_year'],
    [{ vehicle_class: 'motorcycle' }, 'motor_vehicle_duty.vehicle_class_unsupported']]) {
    assert.equal(s9Code(() => calculations.motorVehicleDuty({ ...base, ...more })), code, code);
  }
});

test('the insurance duty page keeps the exact duty and refuses what the Acts leave open', () => {
  const base = shownCases['insurance-duty'].rows[0].call[0];
  const run = (more) => calculations.insuranceDuty({ ...base, ...more });
  assert.deepEqual(run({ premium: '0.05' }).rates, { rate_percent: '10', exact_duty: '0.005' });
  assert.equal(run({ premium: '0.05' }).amounts.duty, '0.01');
  assert.deepEqual(run({ jurisdiction: 'qld', class: 'ctp' }).amounts, { duty: '0.10' });
  assert.deepEqual(run({ jurisdiction: 'act' }).rates.abolished_from, '2017-07-01');
  assert.equal(run({ jurisdiction: 'nsw', class: 'type_c', policy_taken_out: '2018-01-01' }).amounts.duty, '0.00');
  assert.equal(s9Code(() => run({ jurisdiction: 'nt', term_over_one_year: true })), 'insurance_duty.term_unsettled');
  assert.equal(s9Code(() => run({ jurisdiction: 'nt' })), 'input.missing_field');
  assert.equal(s9Code(() => run({ class: 'life' })), 'insurance_duty.class_invalid');
});

test('the Victorian property taxes page applies the year rules, the CIPT transition and the windfall gains bands', () => {
  const [vrlt, , wgt] = shownCases['vic-property-taxes'].rows.map((row) => row.call[0]);
  const run = (base, more) => calculations.vicPropertyTaxes({ ...base, ...more });
  const undeveloped = { ...vrlt, residential_land: 'undeveloped' };
  delete undeveloped.new_residential_concession;
  delete undeveloped.liable_previous_tax_year;
  delete undeveloped.liable_tax_year_before;
  assert.equal(run(undeveloped, {}).amounts.total, '8000.00');
  assert.equal(s9Code(() => run(undeveloped, { year: '2025' })), 'vic_property_taxes.undeveloped_before_2026');
  const cipt = run({ tax: 'commercial_industrial', year: '2026', scope_confirmed: true }, { entry_date: '2028-02-29' });
  assert.deepEqual([cipt.amounts.total, cipt.rates.transition_period_ends, cipt.rates.earliest_possible_tax_year], ['0.00', '2038-02-28', '2039']);
  assert.equal(s9Code(() => run({ tax: 'commercial_industrial', year: '2026', scope_confirmed: true }, { entry_date: '2025-12-31' })),
    'vic_property_taxes.transition_end_unsettled');
  const uplift = (after) => run(wgt, { parcels: [{ civ_before: '0', civ_after: after }, { civ_before: '50000', civ_after: '0' }] }).amounts.wgt;
  assert.deepEqual([uplift('100000'), uplift('499999'), uplift('500000')], ['0.00', '249999.38', '250000.00']);
  // A parcel's value, unlike a top-level field, has no 8,192-byte limit in the command.
  assert.equal(run(wgt, { parcels: [{ civ_before: `${'0'.repeat(9000)}100000`, civ_after: '700000' }] }).amounts.wgt, '300000.00');
  // Titles 1 and 3 filled, title 2 blank: each row keeps the form's title number.
  const form = { tax: 'windfall_gains', year: wgt.year, 'before-1': '100000', 'after-1': '500000', 'before-3': '200000', 'after-3': '500000' };
  const rows = calculations.vicPropertyResult((name) => form[name] ?? '', dollars).rows.map(([label]) => label);
  assert.deepEqual(rows.filter((label) => label.startsWith('Value uplift')), ['Value uplift, title 1', 'Value uplift, title 3']);
});

// The casual and overtime pay page: its example and sources, then the rules it applies. Hand-worked figures; the rules
// are SGAA s 6(1) and s 17A(2) (Compilation No. 78), SGR 2009/2 paras 22, 27, 35, 41 and 42 and draft LCR 2026/D1
// paras 63 and 64, read 26 November 2026.
const coHtml = readFileSync(new URL('../_includes/calculators/casual-overtime.html', import.meta.url), 'utf8');
const coAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const coBase = { payday: '2026-07-10', base_rate: '30.00', casual_loading: '0', ordinary_hours: '0', lines: [], leave_hours: '0',
  leave_loading: '0', leave_loading_overtime: false };
const co = (more) => calculations.casualOvertime({ ...coBase, ...more });
const coRefusal = (more) => {
  try {
    co(more);
  } catch (error) {
    return error.message;
  }
  return 'computed';
};

test('the casual and overtime pay page opens on its first case, names the Fair Work tools and dates its sources', () => {
  const example = coHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(coHtml);
  const result = calculations.casualOvertimeResult((name) => fields[name] ?? '', coAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  for (const cited of ['https://calculate.fairwork.gov.au/', 'https://www.fairwork.gov.au/pay-and-wages/minimum-wages/pay-guides',
    'C2004A04402', 'SGR/SGR20092/NAT/ATO/00001', 'LCR2026D1', '(last updated 2 September 2026)', 'applies no award', 'VID204of2025',
    // Review round 1: no hour counted twice, and only a loading wholly for lost overtime is left out.
    'leaving out hours on the lines below', 'not also counted above', 'The whole loading is paid for overtime']) {
    assert.ok(coHtml.includes(cited), cited);
  }
});

test('casual and overtime pay counts the casual loading and ordinary-hour penalties as ordinary time earnings, not overtime', () => {
  const r = co({ casual_loading: '25', ordinary_hours: '10', lines: [{ hours: '2', percent: '200', overtime: false }, { hours: '2', percent: '200', overtime: true }] });
  assert.deepEqual([r.ordinaryPay, r.casualLoading, r.penaltyPay, r.overtimePay, r.grossPay, r.ote, r.notOte, r.superGuarantee],
    [300, 75, 120, 120, 615, 495, 120, 59.4]);
  assert.equal(co({ ordinary_hours: '1', lines: [{ hours: '1', percent: '150', overtime: true }] }).superGuarantee, 3.6);
});

test('casual and overtime pay switches to qualifying earnings on 1 July 2026 and refuses paydays outside its 2 years', () => {
  assert.deepEqual(['2025-07-01', '2026-06-30', '2026-07-01', '2027-06-30'].map((payday) => co({ payday, ordinary_hours: '1' }).rules),
    ['quarterly', 'quarterly', 'payday', 'payday']);
  for (const payday of ['2025-06-30', '2027-07-01', '2026-02-30', '10/07/2026']) assert.match(coRefusal({ payday }), /1 July 2025 to 30 June 2027/, payday);
});

test('casual and overtime pay refuses ordinary time earnings above the maximum contribution base, one cent over', () => {
  assert.equal(co({ payday: '2026-06-30', base_rate: '625.00', ordinary_hours: '100' }).ote, 62500);
  assert.match(coRefusal({ payday: '2026-06-30', base_rate: '625.01', ordinary_hours: '100' }), /quarterly maximum contribution base of \$62,500/);
  assert.match(coRefusal({ payday: '2026-07-01', base_rate: '2708.31', ordinary_hours: '100' }), /annual maximum contribution base of \$270,830/);
  // One cent over: 7 lines at $1 an hour make $62,500.00, and $0.01 of ordinary pay tips it.
  const tipped = [...Array(6).fill({ hours: '1000', percent: '1000', overtime: false }), { hours: '250', percent: '1000', overtime: false }];
  assert.equal(co({ payday: '2026-06-30', base_rate: '1.00', lines: tipped }).ote, 62500);
  assert.match(coRefusal({ payday: '2026-06-30', base_rate: '1.00', ordinary_hours: '0.01', lines: tipped }), /quarterly maximum/);
  // Overtime does not count towards the base.
  assert.equal(co({ payday: '2026-06-30', base_rate: '625.00', ordinary_hours: '100', lines: [{ hours: '10', percent: '150', overtime: true }] }).overtimePay, 9375);
});

test('casual and overtime pay refuses unreadable rates, hours and lines', () => {
  for (const [more, message] of [[{ base_rate: '0' }, /base hourly rate/], [{ base_rate: '10000.01' }, /base hourly rate/],
    [{ base_rate: '30.001' }, /base hourly rate/], [{ casual_loading: '100.01' }, /casual loading/], [{ ordinary_hours: '-1' }, /ordinary hours/],
    [{ ordinary_hours: '1000.01' }, /ordinary hours/], [{ lines: [{ hours: '0', percent: '150', overtime: true }] }, /hours on line 1/],
    [{ lines: [{ hours: '1', percent: '0', overtime: true }] }, /percentage of the base rate on line 1/],
    [{ lines: [{ hours: '1', percent: '150' }] }, /line 1 is overtime/], [{ lines: Array(9).fill({ hours: '1', percent: '100', overtime: false }) }, /at most 8/],
    [{ leave_loading_overtime: 'no' }, /leave loading/], [{ casual_loading: '25', leave_hours: '1' }, /not both/]]) {
    assert.match(coRefusal(more), message, JSON.stringify(more));
  }
  assert.equal(coRefusal({ ordinary_hours: '1000', lines: Array(8).fill({ hours: '1000', percent: '1000', overtime: true }) }), 'computed');
});

// The contractor against employee page: its example, the section 12(3) elements, hand-worked figures and the refusals.
// SGAA 1992 ss 10A(1)(d) and 12(3) (Compilation No. 78, 1 July 2026) and TR 2023/4 Appendix 2, paragraphs 93 to 111, read 26 November 2026.
const ceHtml = readFileSync(new URL('../_includes/calculators/contractor-employee.html', import.meta.url), 'utf8');
const ceAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const ceBase = calculations.contractorFormInput((name) => formDefaults(ceHtml)[name] ?? '');
const ce = (more) => calculations.contractorEmployee({ ...ceBase, ...more });

test('the contractor against employee page shows its engine’s example and dates its sources', () => {
  const example = ceHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(ceHtml);
  const result = calculations.contractorEmployeeResult((name) => fields[name] ?? '', ceAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.equal(result.rows[result.principal][0], 'Cost to the business: employee less contractor');
  for (const cited of ['C2004A04402', 'TXR/TR20234', 'Compilation No. 78, 1 July 2026', 'C2009A00028', 'Compilation No. 73, 7 July 2026',
    'both read 26 November 2026', 'does not decide whether the person is an employee']) {
    assert.ok(ceHtml.includes(cited), cited);
  }
  assert.doesNotMatch(ceHtml, /not (?:endorsed|affiliated)/);
});

test('contractor against employee works the default by hand', () => {
  const r = ce({});
  // 38 hours for 48 weeks; employee: 12% of $100,000, 5.45% of $112,000 and 1.5% of $100,000.
  assert.equal(r.hoursWorked, 1824);
  assert.deepEqual([r.employeeSuperGuarantee, r.employeePayrollTax, r.employeeWorkersCompensation, r.employeeCost], [12000, 6104, 1500, 119604]);
  // Contractor: 1,824 hours at $70, GST a tenth and claimed back, 12% of the fee under s 12(3).
  assert.deepEqual([r.fee, r.gst, r.gstCost, r.contractorSuperGuarantee, r.contractorCost], [127680, 12768, 0, 15321.6, 143001.6]);
  // 2026-27 resident: on $99,000 after the $1,000 standard deduction, $4,020 + 30% over $45,000 + 2% levy = $22,200;
  // the contractor's $125,680 profit takes no standard deduction: $4,020 + $24,204 + $2,513.60.
  assert.deepEqual([r.employeeTax, r.employeeTakeHome, r.contractorTax, r.contractorTakeHome], [22200, 77800, 30737.6, 94942.4]);
  assert.equal(r.employeeCostPerHour, 65.57);
});

test('contractor against employee applies section 12(3) only when all 4 elements hold', () => {
  for (const more of [{ individual: false }, { delegate: true }, { result: true }, { nonLabour: '63840' }]) {
    const r = ce(more);
    assert.equal(r.section12, false, JSON.stringify(more));
    assert.equal(r.contractorSuperGuarantee, 0);
  }
  // A cent over half the fee is labour: 12% of $63,840.01.
  const over = ce({ nonLabour: '63839.99' });
  assert.deepEqual([over.section12, over.contractorSuperGuarantee], [true, 7660.8]);
  // The share rounds to 50%, so the note states the exact comparison instead.
  assert.match(calculations.contractorEmployeeResult((name) => ({ ...formDefaults(ceHtml), 'non-labour': '63839.99' })[name] ?? '', ceAud).note,
    /labour is more than half the fee/);
  assert.match(calculations.contractorEmployeeResult((name) => ({ ...formDefaults(ceHtml), 'non-labour': '63840' })[name] ?? '', ceAud).note,
    /labour is not more than half the fee\. If labour is still the main thing the contract is for, section 12\(3\) may apply/);
  assert.match(calculations.contractorEmployeeResult((name) => ({ ...formDefaults(ceHtml), delegate: 'yes' })[name] ?? '', ceAud).note,
    /^On these answers the section 12\(3\) screen indicates no super guarantee: the contract gives a right to delegate, subcontract or assign the work\. The super guarantee is still owed if the person is an employee in the ordinary meaning$/);
});

test('contractor against employee caps the super guarantee and loading at the stated rules', () => {
  // The 2026-27 maximum contributions base: 12% of $270,830 = $32,499.60 on both sides.
  const high = ce({ salary: '300000', rate: '200' });
  assert.deepEqual([high.employeeSuperGuarantee, high.contractorSuperGuarantee], [32499.6, 32499.6]);
  // 17.5% on 4 weeks of $100,000: $1,346.15; super on it only when it is ordinary time earnings.
  assert.deepEqual([ce({ loading: '17.5' }).loading, ce({ loading: '17.5' }).employeeSuperGuarantee], [1346.15, 12161.54]);
  assert.equal(ce({ loading: '17.5', loadingQualifying: false }).employeeSuperGuarantee, 12000);
  // GST the business cannot claim joins its cost; an unregistered contractor over $75,000 is told to register.
  assert.equal(ce({ credits: false }).contractorCost, 127680 + 12768 + 15321.6);
  assert.equal(ce({ gst: false }).gstThresholdReached, true);
  assert.equal(ce({ gst: false, rate: '40' }).gstThresholdReached, false);
});

test('contractor against employee refuses what it does not work', () => {
  assert.throws(() => ce({ year: '2020-21' }), /2021-22 to 2026-27/);
  assert.throws(() => ce({ annualLeave: '50', otherLeave: '2' }), /fewer than 52 weeks/);
  assert.throws(() => ce({ nonLabour: '200000' }), /non-labour part/);
  assert.throws(() => ce({ ownSuper: '20000' }), /concessional contributions cap of \$32,500/);
  assert.throws(() => ce({ delegate: 'no' }), /right to delegate/);
  assert.throws(() => ce({ hours: '0' }), /hours worked/);
});

// The ESIC tax offset and residential vacancy fee pages port the esic and residential-vacancy-fee commands of
// australian-accounting; every case the commands' tests and the seeded sweep recorded must agree.
const differential = (name) => JSON.parse(readFileSync(new URL(`./${name}-engine-differential.json`, import.meta.url), 'utf8'));
const portChecked = {
  esic: (r) => ({ esic: r.esic, innovation_points: r.innovation_points, entitled: r.entitled, modified_cgt_treatment: r.modified_cgt_treatment,
    tests: r.tests.map((t) => [t.test, t.met]) }),
  'residential-vacancy-fee': (r) => ({ ...Object.fromEntries(['vacancy_year_start', 'vacancy_year_end', 'days_in_vacancy_year', 'return_required',
    'return_due_date', 'record_retention_until', 'liable', 'liability_status', 'fee_basis', 'exemption_applied'].map((k) => [k, r[k]])),
  ban_note: r.established_dwelling_ban_note !== null }),
};
for (const [name, engine] of [['esic', calculations.esic], ['residential-vacancy-fee', calculations.residentialVacancyFee]]) {
  test(`${name} agrees with the ${name} command on every recorded case`, () => {
    const { cases } = differential(name);
    assert.ok(cases.length >= 170);
    for (const { source, call, refused, message, period, amounts, rates, checked } of cases) {
      if (refused) {
        assert.throws(() => engine(structuredClone(call)), { code: refused, message }, source);
        continue;
      }
      const r = engine(structuredClone(call));
      assert.deepEqual([r.period, r.amounts, r.rates, portChecked[name](r)], [period, amounts, rates, checked], source); // eslint-disable-line security/detect-object-injection -- name is one of the 2 pages
    }
  });
}

test('the ESIC page keeps the sign of a nil amount and words its refusals', () => {
  const form = { paid: '100000', receivable: '', noncash: '0', expenses3: '0', expenses: '300000', income: '20000', grant: '0', clawback: '0',
    items: '1, 6', elsewhere: '0', others: '0', carried: '0', year: '2025-26', investor: 'individual', incorporated: '2024-25', registered: 'none',
    principles: 'no', listed: 'no', foreign: 'no', affiliate: 'no', ess: 'no', thirty: 'no', disclosure: 'yes', elsewhereExempt: 'no' };
  const page = (change) => calculations.esicResult((name) => ({ ...form, ...change })[name] ?? '', dollars);
  assert.deepEqual(page({}).rows[page({}).principal], ['Tax offset', '$20,000.00']);
  assert.deepEqual(page({ expenses: '1000000.01' }).rows.at(-1), ['Test not met', 'total expenses of $1000000.01 in the previous income year, limit $1,000,000']);
  const elsewhere = calculations.esicFormInput((name) => ({ ...form, disclosure: 'no', receivable: '500' })[name] ?? '');
  assert.deepEqual([elsewhere.other_companies_paid, elsewhere.other_companies_exempt, elsewhere.amount_receivable], ['0', false, '500']);
  assert.throws(() => page({ items: '1, x' }), /innovation test items as distinct numbers/);
  assert.throws(() => page({ paid: '1.005' }), { code: 'input.amount_invalid', message: /^For the money paid for the shares: / });
  for (const name of ['expenses3', 'expenses', 'income', 'noncash', 'grant', 'clawback', 'others', 'carried']) {
    assert.throws(() => page({ [name]: ' ' }), { code: 'input.missing_field' }, name);
  }
  assert.throws(() => page({ incorporated: '2021-22', expenses3: '' }), { code: 'input.missing_field', message: 'Enter the expenses in the 3 years before, or 0.' });
  assert.throws(() => page({ disclosure: 'no', elsewhere: '' }), { code: 'input.missing_field' });
  assert.throws(() => page({ incorporated: '2030-31' }), { code: 'esic.incorporation_after_year' });
  const periods = [[null, 'None'], [true, 'True'], [false, 'False'], [2025, '2025'], ['2015-16', "'2015-16'"]].map(([year, shown]) => [
    () => calculations.esic({ ...calculations.esicFormInput((name) => form[name] ?? ''), year }), `Unsupported period ${shown}; supported: 2016-17,`]);
  for (const [run, start] of periods) assert.throws(run, (e) => e.code === 'period.unsupported' && e.message.startsWith(start), start);
  const call = calculations.esicFormInput((name) => form[name] ?? '');
  assert.equal(calculations.esic({ ...call, amount_paid: '-0', non_cash_benefit: '-0' }).amounts.tax_offset, '-0.00');
  assert.equal(calculations.esic({ ...call, innovation_items: [6, 7] }).innovation_points, 50);
  assert.equal(calculations.esic({ ...call, incorporated_year: '2021-22', expenses_three_prior_years: '1000000' }).tests[0].met, true);
  assert.equal(calculations.esic({ ...call, assessable_income_previous_year: '200000' }).tests[2].met, true);
  assert.throws(() => calculations.esic({ ...call, amount_paid: '50000', amount_receivable: '1', disclosure_exemption: false, other_companies_paid: '0',
    other_companies_exempt: true }), { code: 'esic.retail_limit_unsettled' });
  assert.match(calculations.esicInputsText({ ...call, innovation_items: [] }, dollars), /; no innovation items$/);
  assert.throws(() => calculations.esic({ ...call, amount_paid: '1'.repeat(8193) }), { code: 'input.decimal_too_long', message: 'amount_paid: decimal input exceeds 8192 bytes' });
});

test('the shared decimal and date helpers write exponents as Python does and end a period of months on the day before', () => {
  assert.deepEqual([aa.decText({ s: false, c: 1n, e: 3 }), aa.decText({ s: true, c: 12n, e: -9 })], ['1E+3', '-1.2E-8']);
  assert.equal(aa.parseDay(5), null);
  assert.deepEqual(['2025-01-31', '2025-01-15'].map((day) => aa.formatDay(aa.monthsEnd(aa.parseDay(day), 1))), ['2025-02-28', '2025-02-14']);
});

test('the residential vacancy fee page builds the call each fee route needs and words its refusals', () => {
  const form = { start: '2025-08-01', days: '100', fee: '', consideration: '1500000', applied: '2025-05-01', share: '', year: '2025-26', held: 'yes',
    lodged: 'yes', exemption: '', basis: 'notifiable_action', ownership: 'sole', waiver: 'none', from: 'schedule', kind: 'new_or_near_new' };
  const call = (change) => calculations.rvfFormInput((name) => ({ ...form, ...change })[name] ?? '');
  const page = (change) => calculations.rvfResult((name) => ({ ...form, ...change })[name] ?? '', dollars);
  assert.deepEqual(page({}).rows[page({}).principal], ['Vacancy fee payable', '$59,000.00']);
  assert.equal(call({ waiver: 'full', start: '2023-08-01', year: '2023-24' }).dwelling_kind, undefined);
  assert.equal(call({ waiver: 'full' }).consideration, undefined);
  assert.equal(call({ ownership: 'tenants_in_common', share: '0.5' }).ownership_share, '0.5');
  assert.equal(page({ held: 'no' }).rows.length, 5);
  assert.match(calculations.rvfInputsText(call({ held: 'no', lodged: 'no', exemption: 'medical_or_residential_care', waiver: 'full', ownership: 'tenants_in_common', share: '0.5' }), dollars),
    /not held all year; return late; medical or residential care; notified, tenants in common; application fee waived; new or near-new dwelling notified 2025-05-01; share 0.5/);
  assert.equal(call({ days: '1.5' }).residentially_occupied_days, '1.5');
  const fee = (change) => calculations.residentialVacancyFee(call(change));
  assert.equal(fee({ consideration: '2000000' }).rates.tier_multiple, '1');
  assert.equal(fee({ consideration: '1000000000000' }).amounts.whole_property_application_fee, '1171600.00');
  assert.equal(fee({ ownership: 'tenants_in_common', share: '0.12345' }).amounts.application_fee_base, '3641.78');
  assert.equal(fee({ lodged: 'no' }).liability_status, 'deemed_liable_late_return');
  assert.throws(() => page({ days: '400' }), /whole number no more than the days/);
  assert.throws(() => page({ consideration: 'abc' }), /as a number/);
  assert.throws(() => page({ basis: 'other_exemption_certificate' }), { code: 'residential_vacancy_fee.application_fee_invalid' });
  assert.deepEqual(call({ from: 'stated', fee: ' 500 ' }).application_fee_payable, '500');
  const waived = call({ waiver: 'full' });
  const { application_date: _date, ...undated } = waived;
  assert.throws(() => calculations.residentialVacancyFee(undated), { code: 'residential_vacancy_fee.application_date_unsupported' });
  assert.throws(() => calculations.residentialVacancyFee({ ...waived, application_fee_payable: '100' }),
    { code: 'residential_vacancy_fee.application_fee_invalid', message: 'Omit application_fee_payable when application_fee_waiver is full.' });
  assert.match(calculations.residentialVacancyFee(call({ waiver: 'full', basis: 'no_notice_order' })).steps[0].authority, /^Fees Regulations 2020 s 46\(b\)/);
  assert.throws(() => calculations.residentialVacancyFee({ ...call({ waiver: 'full', start: '2023-08-01', year: '2023-24' }), application_date: '2023-01-01' }),
    { code: 'residential_vacancy_fee.application_fee_invalid' });
});

Object.assign(INPUTS, { esicFigures: (x) => calculations.esicInputsText(x, dollars), rvfFigures: (x) => calculations.rvfInputsText(x, dollars) });
Object.assign(ENGINE_LABELS, {
  esicFigures: { offsetBase: (v) => `amount for the issue ${dollars(v)}`, taxOffset: (v) => `tax offset ${dollars(v)}`, points: (v) => `${v} innovation points` },
  rvfFigures: { applicationFeeBase: (v) => `application fee basis ${dollars(v)}`, vacancyFee: (v) => `vacancy fee payable ${dollars(v)}` },
});
Object.assign(FORM_CALLS, { esicFigures: (f) => [calculations.esicFormInput((name) => f[name] ?? '')],
  rvfFigures: (f) => [calculations.rvfFormInput((name) => f[name] ?? '')] });
// The tax invoice generator: GST Act s 29-70(1) (Compilation No. 96, 1 January 2026), the ATO's 'Tax invoices'
// (last updated 18 September 2026), GSTR 2013/1 paragraphs 17 to 38 and the Recipient Created Tax Invoice
// Determination 2023, all read 26 November 2026.
Object.assign(INPUTS, { taxInvoice: (x) => calculations.taxInvoiceInputsText(x) });
Object.assign(ENGINE_LABELS, { taxInvoice: { heading: (v) => v, totalPrice: 'total price' } });
Object.assign(FORM_CALLS, { taxInvoice: (f) => [calculations.taxInvoiceFormInput((name) => f[name] ?? '')] });
const invoiceHtmlSource = readFileSync(new URL('../_includes/calculators/tax-invoice.html', import.meta.url), 'utf8');
const invoiceAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
// ABN Lookup's worked example in 'Format of the ABN', and ASIC's example ACN 004 085 616 with the check digits of an ABN.
const ABR_EXAMPLE = '51 824 753 556';
const ASIC_EXAMPLE = '53 004 085 616';
const invoiceBase = { issuer: 'supplier', supplier_name: 'Example Stationery Pty Ltd', supplier_business_number: ABR_EXAMPLE, issued: '2026-11-26',
  prices: 'inclusive', rounding: 'invoice', lines: [{ description: 'Desk', quantity: '1', unit_price: '110.00', treatment: 'taxable' }] };
const invoice = (more) => calculations.taxInvoice({ ...invoiceBase, ...more });
const invoiceLine = (unit_price, treatment = 'taxable', quantity = '1') => ({ description: 'Item', quantity, unit_price, treatment });

test('the tax invoice page opens on GSTR 2013/1 example 2 and dates its sources', () => {
  const example = invoiceHtmlSource.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(invoiceHtmlSource);
  const result = calculations.taxInvoiceResult((name) => fields[name] ?? '', invoiceAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  for (const cited of ['C2004A00446/2026-01-01/text', '(last updated 18 September 2026)', 'GSTR20131', 'F2023L00785', 'Help/AbnFormat',
    'read 26 November 2026']) {
    assert.ok(invoiceHtmlSource.includes(cited), cited);
  }
});

// The ABN cases of apps/aus-accounting-mcp/tests/test_identifiers.py in ryanduguid/australian-accounting
// (main at 704cbd9e, 26 November 2026), which `validate_abn` must pass: ABR's worked example however it is
// spaced, a wrong digit, a leading zero whose sum still divides by 89, and malformed text never cleaned up.
test('ABN check digits agree with every ABN case australian-accounting tests validate_abn on', () => {
  for (const value of ['51 824 753 556', '51824753556', ' 51 824 753 556 ']) {
    assert.deepEqual(calculations.abnCheck(value), { result: 'CHECK_DIGIT_VALID', formatted: '51 824 753 556' }, value);
  }
  for (const value of ['51 824 753 557', '41 824 753 556', '61 824 753 556']) {
    assert.deepEqual(calculations.abnCheck(value), { result: 'CHECK_DIGIT_INVALID', formatted: value }, value);
  }
  for (const value of ['00000090000', '00 000 000 000']) assert.equal(calculations.abnCheck(value).result, 'CHECK_DIGIT_INVALID', value);
  for (const value of ['\t51824753556', '51824753556\n', '51824753556\r', '\u00a051824753556', '\u200751824753556', '\u202f51824753556',
    '51824753556-', '51824753556A', '51-824-753-556', '5182475355A', '5182475355', '518247535566', '', '   ', '\u0665\u0661824753556']) {
    assert.deepEqual(calculations.abnCheck(value), { result: 'MALFORMED', formatted: null }, JSON.stringify(value));
  }
});

test('ABN check digits follow ABN Lookup’s worked example and every single-digit change fails', () => {
  // 'Subtract 1 from the first (left-most) digit (5) to give 41 824 753 556 ... a total of 534 ... 6 with zero remainder.'
  const digits = [...'51824753556'].map(Number);
  assert.equal(digits.reduce((sum, d, i) => sum + (i ? d : d - 1) * [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19][i], 0), 534);
  for (let i = 0; i < 11; i += 1) {
    for (let d = 0; d < 10; d += 1) {
      if (d === digits[i]) continue;
      const changed = digits.with(i, d).join('');
      assert.equal(calculations.abnCheck(changed).result, 'CHECK_DIGIT_INVALID', changed);
    }
  }
});

test('the recipient’s identity or ABN is needed from a total price of $1,000, including non-taxable lines', () => {
  assert.equal(invoice({ lines: [invoiceLine('999.99')] }).recipientRequired, false);
  assert.throws(() => invoice({ lines: [invoiceLine('1000.00')] }), /recipient’s name or ABN, as the total price is \$1,000 or more/);
  assert.throws(() => invoice({ lines: [invoiceLine('500.00'), invoiceLine('500.00', 'gst-free')] }), /\$1,000 or more/);
  // Prices excluding GST: $909.09 plus $90.91 GST is $1,000.00; $909.08 plus $90.91 is $999.99.
  assert.throws(() => invoice({ prices: 'exclusive', lines: [invoiceLine('909.09')] }), /\$1,000 or more/);
  assert.equal(invoice({ prices: 'exclusive', lines: [invoiceLine('909.08')] }).totalPrice, 999.99);
  assert.equal(invoice({ recipient_business_number: ASIC_EXAMPLE, lines: [invoiceLine('1000.00')] }).recipient.abn, ASIC_EXAMPLE);
  assert.equal(invoice({ recipient_name: 'Jim', lines: [invoiceLine('1000.00')] }).recipient.name, 'Jim');
  // No taxable supply: no tax invoice, so no recipient is needed.
  assert.equal(invoice({ recipient_name: 'Jim', lines: [invoiceLine('5000.00', 'gst-free')] }).recipientRequired, false);
  assert.equal(invoice({ lines: [invoiceLine('5000.00', 'gst-free')] }).heading, 'Invoice');
});

test('GST is one-eleventh or 10%, rounded half up once by the total invoice rule or per line by the taxable supply rule', () => {
  // One line: 55 cents carries exactly 5 cents of GST; 10% of 5 cents is half a cent, which rounds up; of 4 cents, down.
  assert.equal(invoice({ lines: [invoiceLine('0.55')] }).gst, 0.05);
  assert.equal(invoice({ prices: 'exclusive', lines: [invoiceLine('0.05')] }).gst, 0.01);
  assert.equal(invoice({ prices: 'exclusive', lines: [invoiceLine('0.04')] }).gst, 0);
  // 3 lines of 6 cents: 18/11 = 1.64 cents in total, but 6/11 = 0.55 cents rounds to 1 cent on each line.
  const sixes = Array.from({ length: 3 }, () => invoiceLine('0.06'));
  assert.equal(invoice({ lines: sixes }).gst, 0.02);
  assert.equal(invoice({ lines: sixes, rounding: 'supply' }).gst, 0.03);
  // A line's amount is quantity times unit price, rounded half up to the cent: 2.5 at $0.33 is $0.825, so $0.83.
  assert.equal(invoice({ lines: [invoiceLine('0.33', 'taxable', '2.5')] }).lines[0].amount, 0.83);
  // GST-free and input taxed lines carry no GST.
  const mixed = invoice({ lines: [invoiceLine('11.00'), invoiceLine('7.00', 'gst-free'), invoiceLine('3.00', 'input-taxed')] });
  assert.deepEqual([mixed.gst, mixed.totalPrice, mixed.lines.map((l) => [l.marked, l.gst])], [1, 21, [[true, 1], [false, 0], [false, 0]]]);
});

test('the invoice states the extent each supply is taxable in the ATO’s and GSTR 2013/1’s words', () => {
  assert.deepEqual(invoice({}).statements, ['Each supply is taxable. Total price includes GST.']);
  assert.deepEqual(invoice({ prices: 'exclusive' }).statements, ['Each supply is taxable. Prices exclude GST; the GST is added.']);
  assert.deepEqual(invoice({ lines: [invoiceLine('11.00'), invoiceLine('7.00', 'gst-free')] }).statements,
    ['* Taxable supply: the price includes GST.', 'Other supplies are GST-free or input taxed, as marked, and include no GST.']);
  assert.deepEqual(invoice({ lines: [invoiceLine('7.00', 'input-taxed')] }).statements,
    ['No GST: each supply is GST-free or input taxed, and the total price includes no GST.']);
});

test('an RCTI needs both ABNs, the recipient, a taxable line and the Determination, and says who pays the GST', () => {
  const rcti = { issuer: 'recipient', recipient_name: 'Example Processor Pty Ltd', recipient_business_number: ASIC_EXAMPLE, rcti_conditions_met: true };
  const r = invoice(rcti);
  assert.equal(r.heading, 'Recipient created tax invoice');
  assert.equal(r.recipientRequired, true);
  assert.ok(r.statements.includes('The GST shown is payable by the supplier.'));
  assert.equal(r.checks.at(-1)[0], 'GST payable by the supplier (s 29-70(1)(c)(vii))');
  assert.throws(() => invoice({ ...rcti, recipient_business_number: '' }), /recipient’s ABN, which the ATO requires on an RCTI/);
  assert.throws(() => invoice({ ...rcti, recipient_name: '' }), /recipient’s name, as the recipient issues an RCTI/);
  assert.throws(() => invoice({ ...rcti, rcti_conditions_met: false }), /Determination 2023 allows this RCTI/);
  assert.throws(() => invoice({ ...rcti, lines: [invoiceLine('10.00', 'gst-free')] }), /at least one taxable line/);
  assert.throws(() => invoice({ ...rcti, issued: '2023-06-14' }), /in force from 15 June 2023/);
  assert.equal(invoice({ ...rcti, issued: '2023-06-15' }).heading, 'Recipient created tax invoice');
});

test('the tax invoice generator refuses what section 29-70(1) needs and the input lacks, naming each detail', () => {
  assert.throws(() => invoice({ supplier_name: ' ', supplier_business_number: '12' }), /enter the supplier’s name; the supplier’s ABN as 11 digits\./);
  assert.throws(() => invoice({ recipient_business_number: ABR_EXAMPLE.replace(/6$/, '7') }), /recipient ABN that passes the check digit test \(51 824 753 557 fails it\)/);
  assert.throws(() => invoice({ lines: [] }), /at least one line/);
  assert.throws(() => invoice({ lines: Array.from({ length: 21 }, () => invoiceLine('1.00')) }), /no more than 20 lines/);
  assert.throws(() => invoice({ lines: [{ ...invoiceLine('1.00'), description: '' }] }), /Describe what line 1 supplies/);
  assert.throws(() => invoice({ lines: [invoiceLine('1.00', 'exempt')] }), /line 1 is taxable, GST-free or input taxed/);
  assert.throws(() => invoice({ lines: [invoiceLine('1.001')] }), /Line 1: Enter a number with no more than 2 decimal places/);
  assert.throws(() => invoice({ lines: [invoiceLine('-1.00')] }), /Line 1:/);
  assert.throws(() => invoice({ lines: [invoiceLine('1.00', 'taxable', '0')] }), /Line 1:/);
  assert.throws(() => invoice({ issued: '2026-02-30' }), /date the invoice is issued/);
  assert.throws(() => invoice({ issued: '2000-06-30' }), /GST started on 1 July 2000/);
  assert.throws(() => invoice({ prices: 'both' }), /whether prices include GST/);
  assert.throws(() => invoice({ rounding: 'nearest' }), /rounding rule/);
});

test('the downloaded invoice escapes every entered text and loads nothing', () => {
  const r = invoice({ supplier_name: '<script>alert(1)</script> & Co', invoice_number: '"7"',
    lines: [{ ...invoiceLine('11.00'), description: '<img src=x onerror=alert(1)>' }, invoiceLine('7.00', 'gst-free')] });
  const html = calculations.invoiceAsHtml(r, invoiceAud);
  assert.ok(!/<script|<img/i.test(html));
  assert.ok(html.includes('&#60;script&#62;alert(1)&#60;/script&#62; &#38; Co'));
  assert.ok(html.includes("content=\"default-src 'none'; style-src 'unsafe-inline'\""));
  assert.ok(html.includes('<h1>Tax invoice</h1>') && html.includes('Date issued: 26 November 2026'));
  assert.ok(html.includes('* Taxable supply: the price includes GST.'));
});

test('the tax invoice form skips empty rows and reads each line row', () => {
  const fields = { ...formDefaults(invoiceHtmlSource), 'line-2-description': '', 'line-2-quantity': '', 'line-2-price': '',
    'line-5-description': 'Delivery', 'line-5-quantity': '1', 'line-5-price': '9.90', 'line-5-treatment': 'gst-free' };
  const input = calculations.taxInvoiceFormInput((name) => fields[name] ?? '');
  assert.deepEqual(input.lines.map((l) => l.description), ['Pens', 'Staplers', 'Delivery']);
  assert.equal(input.lines[2].treatment, 'gst-free');
  const result = calculations.taxInvoiceResult((name) => fields[name] ?? '', invoiceAud);
  assert.deepEqual(result.tables.lines.map((row) => row[0]), ['* Pens', '* Staplers', 'Delivery']);
  assert.equal(result.tables.checks.length, 7);
});

// The trust streaming page. Its figures are the ATO's worked examples in 'Streaming trust capital gains and franked
// distributions' (read 26 November 2026), which round percentages to 2 places before multiplying; the engine does not.
const trustHtml = calculatorInclude('trust-streaming');
const trustAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const trustZero = { other_trust_income: '0', other_net_income: '0', franked_distributions: '0', franking_credits: '0', franked_deductions: '0',
  capital_gain: '0', capital_gain_remaining: '0', capital_gain_concessions: 'none', capital_gain_trust_income: '0', beneficiaries: [] };
const trustPerson = (name, present, gain = '0', franked = '0', kind = 'individual') => ({ name, kind, present_entitlement: present,
  capital_gain_entitled: gain, franked_entitled: franked });
const trailerpark = (more) => calculations.trustStreaming({ ...trustZero, other_trust_income: '50000', other_net_income: '50000',
  capital_gain: '150000', capital_gain_remaining: '70000', capital_gain_concessions: 'discount', capital_gain_trust_income: '140000',
  beneficiaries: [trustPerson('Ricky', '40000'), trustPerson('Julian', '150000', '110000')], ...more });

test('the trust streaming page opens on its example and dates its sources', () => {
  const example = trustHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(trustHtml);
  const result = calculations.trustStreamingResult((name) => fields[name] ?? '', trustAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  for (const cited of ['PAC/19360027/102UY', 'PAC/19970038/115-225', 'PAC/19970038/207-55', 'PAC/19860107/12', 'rateable-reduction',
    'read 26 November 2026', 'section 100A', 'bucket company', 'family trust']) {
    assert.ok(trustHtml.includes(cited), cited);
  }
});

test('trust streaming matches the ATO Trailerpark Trust steps to the ATO’s rounding', () => {
  const r = trailerpark({});
  assert.deepEqual(r.beneficiaries.map((b) => [b.specificGain, b.adjustedPercentage]), [[0, 55.45], [117857.14, 44.55]]);
  // The ATO shows $17,823 and $132,177, from percentages rounded first.
  assert.deepEqual(r.beneficiaries.map((b) => Math.round(b.gainShare)), [17822, 132178]);
  for (const [got, ato] of r.beneficiaries.map((b, i) => [b.attributableGain, [8316, 61684][i]])) assert.ok(Math.abs(got - ato) <= 1, `${got} ${ato}`);
  assert.deepEqual(r.beneficiaries.map((b) => b.extraCapitalGain), [16633.66, 123366.34]);
  // Every dollar of net income is assessed once: the Division 6 shares, attributable gains, franked amounts and credits.
  const total = r.beneficiaries.reduce((t, b) => t + b.division6 + b.attributableGain + b.attributableFranked + b.frankingCredit, 0);
  assert.equal(Math.round(total * 100) / 100, r.netIncome);
});

test('trust streaming reduces the gain rateably when net income falls short, as the ATO example does', () => {
  const r = trailerpark({ other_trust_income: '-10000', other_net_income: '-10000',
    beneficiaries: [trustPerson('Ricky', '10000'), trustPerson('Julian', '120000', '110000')] });
  assert.deepEqual([r.amounts.reduced, r.amounts.reducedGain, r.amounts.division6ENetIncome], [true, 60000, 0]);
  assert.deepEqual(r.beneficiaries.map((b) => b.adjustedPercentage), [82.35, 17.65]);
  for (const [got, ato] of r.beneficiaries.map((b, i) => [b.attributableGain, [10590, 49410][i]])) assert.ok(Math.abs(got - ato) <= 2, `${got} ${ato}`);
  assert.equal(trailerpark({}).amounts.reduced, false);
});

test('trust streaming reduces a gain and franked distributions together, worked by hand from ss 115-225(3) and 207-37(3)', () => {
  // Trust income $57,000; net income $10,000, $7,000 without credits, short of the $20,000 gain and $7,000 franked
  // distributions, so each is scaled by 7/27. Bea is specifically entitled to half the franked distributions; the rest is
  // shared by adjusted Division 6 percentage over $13,500: Bea 6,500/13,500 and the trustee 7,000/13,500. Bea's share of the
  // distribution is 20/27 and the trustee's 7/27.
  const r = calculations.trustStreaming({ ...trustZero, other_trust_income: '10000', other_net_income: '-20000', franked_distributions: '7000',
    franking_credits: '3000', capital_gain: '40000', capital_gain_remaining: '20000', capital_gain_concessions: 'discount',
    capital_gain_trust_income: '40000', beneficiaries: [trustPerson('Alex', '40000', '40000'), trustPerson('Bea', '10000', '0', '3500', 'company')] });
  assert.deepEqual([r.netIncome, r.amounts.reduced], [10000, true]);
  // Alex: $20,000 x 7/27 = $5,185.19, grossed up to $10,370.37 and halved again by Alex's own discount.
  assert.deepEqual([r.beneficiaries[0].attributableGain, r.beneficiaries[0].extraCapitalGain, r.beneficiaries[0].netCapitalGain],
    [5185.19, 10370.37, 5185.19]);
  // Bea: $7,000 x 7/27 x 20/27 = $1,344.31 and credits $3,000 x 20/27 = $2,222.22, not reduced.
  assert.deepEqual([r.beneficiaries[1].attributableFranked, r.beneficiaries[1].frankingCredit, r.beneficiaries[1].assessable], [1344.31, 2222.22, 3566.53]);
  // Trustee: $7,000 x 7/27 x 7/27 = $470.51 and credits $777.78, s 99A(4A) amount $1,248.29, tax $561.73 less the offset, nil.
  assert.deepEqual([r.trustee.provision, r.trustee.assessable, r.trustee.tax, r.trustee.offset, r.trustee.taxAfterOffset],
    ['s 99A(4A)', 1248.29, 561.73, 777.78, 0]);
  // Division 6E net income is nil, so no Division 6 share; the 3 assessments are the net income.
  assert.deepEqual(r.beneficiaries.map((b) => b.division6), [0, 0]);
  const assessed = r.beneficiaries.reduce((t, b) => t + b.division6 + b.attributableGain + b.attributableFranked + b.frankingCredit, r.trustee.assessable);
  // Each figure is rounded once, so the rounded figures may differ from net income by a cent or 2.
  assert.ok(Math.abs(assessed - r.netIncome) <= 0.02, `${assessed}`);
});

test('trust streaming shares franked distributions and credits as the ATO Lang Trust example does', () => {
  const lang = (more) => calculations.trustStreaming({ ...trustZero, other_trust_income: '80000', other_net_income: '80000',
    franked_distributions: '70000', franking_credits: '30000', beneficiaries: [trustPerson('Lucy', '75000'), trustPerson('Hannah', '75000', '0', '50000')],
    ...more });
  assert.deepEqual(lang({}).beneficiaries.map((b) => [b.adjustedPercentage, b.frankedShare, b.attributableFranked, b.frankingCredit]),
    [[75, 15000, 15000, 6428.57], [25, 55000, 55000, 23571.43]]);
  // Directly relevant deductions reduce the attributable amount and the specific entitlement's net benefit, not the credit's base.
  const net = lang({ franked_deductions: '7000', beneficiaries: [trustPerson('Lucy', '68000'), trustPerson('Hannah', '75000', '0', '50000')] });
  // Hannah's $50,000 of a $63,000 net benefit is $55,555.56 of the gross distribution (s 207-58).
  assert.equal(net.beneficiaries[1].specificFranked, 55555.56);
  assert.equal(Math.round((net.beneficiaries[0].frankingCredit + net.beneficiaries[1].frankingCredit) * 100) / 100, 30000);
  assert.equal(Math.round((net.beneficiaries[0].attributableFranked + net.beneficiaries[1].attributableFranked) * 100) / 100, 63000);
});

test('trust streaming applies Division 6E as the ATO Tudor Trust example does', () => {
  const r = calculations.trustStreaming({ ...trustZero, other_trust_income: '100000', other_net_income: '100000', franked_distributions: '70000',
    franking_credits: '30000', capital_gain: '300000', capital_gain_remaining: '100000', capital_gain_concessions: 'discount',
    capital_gain_trust_income: '300000', beneficiaries: [trustPerson('Henry', '100000'), trustPerson('Anne', '70000', '0', '70000'),
      trustPerson('Jane', '300000', '300000')] });
  assert.deepEqual([r.amounts.trustIncome, r.netIncome, r.amounts.division6EIncome, r.amounts.division6ENetIncome], [470000, 300000, 100000, 100000]);
  assert.deepEqual(r.beneficiaries.map((b) => b.division6), [100000, 0, 0]);
  assert.deepEqual(r.beneficiaries.map((b) => [b.attributableFranked, b.frankingCredit, b.attributableGain]),
    [[0, 0, 0], [70000, 30000, 0], [0, 0, 100000]]);
});

test('the trustee is assessed under section 99A at 45% with its share grossed up and its franking credit offset', () => {
  const alone = calculations.trustStreaming({ ...trustZero, other_trust_income: '10000', other_net_income: '10000', capital_gain: '200',
    capital_gain_remaining: '100', capital_gain_concessions: 'discount', capital_gain_trust_income: '200' });
  assert.deepEqual([alone.trustee.provision, alone.trustee.grossedUpGain, alone.trustee.assessable, alone.trustee.tax], ['s 99A(4)', 200, 10200, 4590]);
  const part = calculations.trustStreaming({ ...trustZero, other_trust_income: '80000', other_net_income: '80000', franked_distributions: '70000',
    franking_credits: '30000', beneficiaries: [trustPerson('Lucy', '75000')] });
  assert.deepEqual([part.trustee.provision, part.trustee.adjustedPercentage, part.trustee.frankingCredit, part.trustee.assessable],
    ['s 99A(4A)', 50, 15000, 90000]);
  assert.deepEqual([part.trustee.tax, part.trustee.offset, part.trustee.taxAfterOffset], [40500, 15000, 25500]);
  const nobody = trailerpark({});
  assert.deepEqual([nobody.trustee.provision, nobody.trustee.assessable], [null, 0]);
});

test('trust streaming grosses up by the concessions and applies the beneficiary’s own discount', () => {
  const kinds = (concessions, kind) => calculations.trustStreaming({ ...trustZero, capital_gain: '400', capital_gain_remaining: '100',
    capital_gain_concessions: concessions, capital_gain_trust_income: '400', beneficiaries: [trustPerson('A', '400', '400', '0', kind)] }).beneficiaries[0];
  assert.deepEqual([kinds('both', 'individual').extraCapitalGain, kinds('both', 'individual').netCapitalGain, kinds('both', 'company').netCapitalGain],
    [400, 100, 200]);
  assert.deepEqual([kinds('discount', 'trust').netCapitalGain, kinds('discount', 'company').netCapitalGain], [100, 200]);
  assert.deepEqual([kinds('small_business', 'company').netCapitalGain, kinds('none', 'individual').netCapitalGain], [100, 100]);
});

test('trust streaming refuses inputs it cannot settle', () => {
  const refused = (more, pattern) => assert.throws(() => calculations.trustStreaming({ ...trustZero, other_trust_income: '100',
    other_net_income: '100', ...more }), pattern);
  refused({ beneficiaries: [trustPerson('A', '50', '0', '60')] }, /part of the present entitlement/);
  refused({ capital_gain: '100', capital_gain_remaining: '0', capital_gain_trust_income: '100' }, /above nil and no more than/);
  refused({ capital_gain: '100', capital_gain_remaining: '101' }, /above nil and no more than/);
  refused({ capital_gain_trust_income: '5' }, /nil for all 3/);
  refused({ franked_distributions: '10', franked_deductions: '11' }, /cannot exceed them/);
  refused({ capital_gain: '100', capital_gain_remaining: '50', capital_gain_trust_income: '100', beneficiaries: [trustPerson('A', '101', '101')] },
    /capital gain in trust income/);
  refused({ capital_gain_concessions: 'indexation' }, /Choose the concessions/);
  refused({ beneficiaries: [{ ...trustPerson('A', '1'), kind: 'partnership' }] }, /choose individual, company or trust/);
  refused({ beneficiaries: Array.from({ length: 5 }, (_, i) => trustPerson(`P${i}`, '1')) }, /at most 4/);
  refused({ other_net_income: '-80', franked_distributions: '70', franking_credits: '30' }, /rateable reduction/);
  // Credits above 30/70 of the distribution rounded to the nearest cent are refused; the rounded limit is accepted.
  refused({ franked_distributions: '70', franking_credits: '30.01' }, /30\/70/);
  refused({ franked_distributions: '100000', franking_credits: '42857.15' }, /30\/70/);
  for (const [franked, credits] of [['70', '30'], ['100000', '42857.14'], ['1', '0.43']]) {
    assert.doesNotThrow(() => calculations.trustStreaming({ ...trustZero, other_trust_income: '100', other_net_income: '100',
      franked_distributions: franked, franking_credits: credits }), `${franked} ${credits}`);
  }
  // A specific entitlement in tax dollars above the beneficiary's present entitlement leaves a negative adjusted percentage.
  refused({ other_trust_income: '0', other_net_income: '0', capital_gain: '150', capital_gain_remaining: '70', capital_gain_concessions: 'discount',
    capital_gain_trust_income: '140', beneficiaries: [trustPerson('A', '110', '110'), trustPerson('B', '30')] }, /below nil, so the adjusted/);
  assert.equal(calculations.trustStreaming({ ...trustZero, other_trust_income: '100', other_net_income: '100' }).trustee.assessable, 100);
  // Trust income below nil with net income above it: nobody is entitled and the trustee is assessed on it all.
  assert.equal(calculations.trustStreaming({ ...trustZero, other_trust_income: '-50', other_net_income: '100' }).trustee.assessable, 100);
});

// The instant asset write-off page: its example, the command it ports, the ATO's examples and the refusals. The
// command read ITAA 1997 ss 40-82 and 328-180, IT(TP)A 1997 ss 328-180 and 328-181 and Act No. 71 of 2026 Sch 2 on
// 23 November 2026; the ATO's 'Instant asset write-off for eligible businesses' (last updated 28 August 2026) was
// read again on 26 November 2026.
const iawoHtml = readFileSync(new URL('../_includes/calculators/instant-asset-write-off.html', import.meta.url), 'utf8');
const iawoAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const iawoBase = { entity: 'small_business_simplified', acquired: '2025-11-18', first_used: '2025-11-18', cost: '6800.00',
  taxable_use: '0.8', year: '2025-26', scope_confirmed: true };
const iawo = (more) => calculations.instantAssetWriteOff({ ...iawoBase, ...more });
const iawoCode = (input) => {
  try {
    calculations.instantAssetWriteOff(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};

test('the instant asset write-off page opens on the ATO’s Fiona and dates its sources', () => {
  const example = iawoHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(iawoHtml);
  const result = calculations.instantAssetWriteOffResult((name) => fields[name] ?? '', iawoAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note],
    example.slice(1));
  for (const cited of ['Instant asset write-off for eligible businesses</a> (last updated 28 August 2026), read 26 November 2026',
    'PAC/19970038/328-180', 'PAC/19970038/40-82', 'PAC/19970040/328-181', 'C2026A00071']) {
    assert.ok(iawoHtml.includes(cited), cited);
  }
});

test('the instant asset write-off agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./instant-asset-write-off-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /77796dbe6fb93a0970502fb9223a87a37d1355f1/);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 66);
  assert.equal(cases.length, 366);
  assert.ok(iawoHtml.includes(`command of Ryan Duguid’s <a href="https://github.com/ryanduguid/australian-accounting">australian-accounting</a> calculators on ${cases.length} test cases`));
  let refused = 0;
  for (const { source, call, amounts, rates, warnings = [], refused: code } of cases) {
    if (code) {
      refused += 1;
      assert.equal(iawoCode(call), code, source);
      continue;
    }
    const r = calculations.instantAssetWriteOff(call);
    assert.deepEqual({ amounts: r.amounts, rates: r.rates, warnings: r.warnings }, { amounts, rates, warnings }, source);
  }
  assert.equal(refused, 116);
});

test('the instant asset write-off takes the ATO’s examples and each limit’s edge', () => {
  // Fiona's $700 printer and Jack's $4,500 welder; Daryl's $40,000 ute goes to the pool.
  assert.equal(iawo({ cost: '700.00', taxable_use: '1' }).deduction, 700);
  assert.equal(iawo({ acquired: '2026-03-12', first_used: '2026-03-12', cost: '4500.00', taxable_use: '1' }).deduction, 4500);
  const ute = iawo({ acquired: '2025-07-28', first_used: '2025-07-28', cost: '40000.00', taxable_use: '0.4' });
  assert.deepEqual([ute.written, ute.taxablePurposeCost, ute.deduction, ute.warnings[0].slice(0, 16)], [false, 16000, 0, 'Not written off:']);
  const late = { acquired: '2026-07-01', first_used: '2026-07-01', year: '2026-27', taxable_use: '1' };
  assert.deepEqual([iawo({ ...late, cost: '19999.99' }).written, iawo({ ...late, cost: '20000.00' }).written], [true, false]);
  const medium = { entity: 'medium_business', acquired: '2019-06-01', first_used: '2020-08-01', year: '2020-21', taxable_use: '1' };
  assert.deepEqual([iawo({ ...medium, cost: '149999.99' }).written, iawo({ ...medium, cost: '150000.00' }).written], [true, false]);
  assert.equal(iawo({ ...medium, acquired: '2019-04-01' }).rule, iawo({ ...medium, acquired: '2019-03-01' }).rule);
  assert.equal(iawoCode({ ...iawoBase, acquired: '2020-10-06', first_used: '2021-01-01', year: '2020-21' }), 'instant_asset_write_off.budget_time_day');
  assert.equal(iawoCode({ ...iawoBase, entity: 'other', acquired: '2021-01-01', first_used: '2021-01-01', year: '2020-21' }), 'instant_asset_write_off.temporary_full_expensing');
  assert.equal(iawoCode({ ...iawoBase, taxable_use: '1.01' }), 'input.fraction_invalid');
});

// The leave provisions page: its example, the command it ports, the form's blank lines and the refusals. The command
// read the AASB 119 and AASB 101 compilations on 23 November 2026; AASB 119 compilation no. 6 (30 June 2026) and
// AASB 101 compilation no. 6 (31 December 2022) on the Federal Register of Legislation were read on 26 November 2026.
const provisionsHtml = readFileSync(new URL('../_includes/calculators/leave-provisions.html', import.meta.url), 'utf8');
const provisionsAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const provisionsCode = (input) => {
  try {
    calculations.leaveProvisions(input);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};

test('the leave provisions page opens on its example and dates its sources', () => {
  const example = provisionsHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(provisionsHtml);
  const result = calculations.leaveProvisionsResult((name) => fields[name] ?? '', provisionsAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note],
    example.slice(1));
  for (const cited of ['F2015L01612/latest/text">AASB 119 Employee Benefits</a> on the Federal Register of Legislation, compilation no. 6 of 30 June 2026',
    'F2015L01626/latest/text">AASB 101 Presentation of Financial Statements</a>, compilation no. 6 of 31 December 2022', 'read 26 November 2026']) {
    assert.ok(provisionsHtml.includes(cited), cited);
  }
});

test('the leave provisions agree with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./leave-provisions-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /77796dbe6fb93a0970502fb9223a87a37d1355f1/);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 47);
  assert.equal(cases.length, 347);
  assert.ok(provisionsHtml.includes(`command of Ryan Duguid’s <a href="https://github.com/ryanduguid/australian-accounting">australian-accounting</a> calculators on ${cases.length} test cases`));
  let refused = 0;
  for (const { source, call, amounts, rates, lines, warnings, refused: code } of cases) {
    if (code) {
      refused += 1;
      assert.equal(provisionsCode(call), code, source);
      continue;
    }
    const r = calculations.leaveProvisions(call);
    assert.deepEqual({ amounts: r.amounts, rates: r.rates, lines: r.lines, warnings: r.warnings }, { amounts, rates, lines, warnings }, source);
  }
  assert.equal(refused, 55);
});

test('the leave provisions form drops blank lines and sends a short-term line without long-term fields', () => {
  const fields = formDefaults(provisionsHtml);
  const input = calculations.leaveFormInput((name) => ({ ...fields, 'line-3-label': ' ', 'line-3-hours': '' })[name] ?? '');
  assert.equal(input.lines.length, 2);
  assert.deepEqual(Object.keys(input.lines[0]), ['label', 'leave', 'hours', 'hourly_rate', 'probability', 'settled_within_12_months']);
  assert.deepEqual([input.lines[1].probability, input.lines[1].salary_growth, input.lines[1].discount_rate, input.lines[1].years_to_settlement],
    ['1.00', '0.03', '0.045', 2]);
  // A percentage typed from the point is that percentage, not a fraction: .5% is 0.005.
  const point = calculations.leaveFormInput((name) => ({ ...fields, 'line-1-probability': '.5' })[name] ?? '');
  assert.equal(point.lines[0].probability, '0.005');
  const base = { lines: input.lines, defined_benefit_plan: false, plan_assets: false, year: '2025-26', scope_confirmed: true };
  assert.equal(provisionsCode({ ...base, plan_assets: true }), 'leave_provisions.plan_assets');
  assert.equal(provisionsCode({ ...base, lines: [] }), 'leave_provisions.line_invalid');
  assert.equal(provisionsCode({ ...base, year: '2019-20' }), 'period.unsupported');
  assert.equal(provisionsCode({ ...base, lines: [{ ...input.lines[1], discount_rate: '0.0000001' }] }), 'leave_provisions.line_invalid');
});

// The SMSF tax, trading stock, prepaid expenses and alcohol excise pages: ports of australian-accounting's smsf-tax,
// trading-stock, prepayments and alcohol-excise commands, checked against the commands' release build on every input
// their tests give them and 300 seeded cases each.
// A refusal where a result is expected fails as an assertion, so a mutant that refuses is caught, not invalid.
const s5Run = (run, note) => {
  try {
    return run();
  } catch (error) {
    return assert.fail(`${note}: refused with ${error.code}`);
  }
};
const s5Code = (run) => {
  try {
    run();
  } catch (error) {
    return error.code;
  }
  return 'computed';
};

const s5Shown = {
  'smsf-tax': (r) => ({ period: r.year, amounts: r.amounts, rates: r.rates }),
  'trading-stock': (r) => ({ period: r.year, amounts: r.amounts, rates: r.rates, items: r.items, simplified_available: r.simplifiedAvailable,
    simplified_chosen: r.simplifiedChosen }),
  prepayments: (r) => ({ period: r.year, amounts: r.amounts, rates: r.rates, treatment: r.treatment, schedule: r.schedule,
    eligible_service_period: r.eligible_service_period }),
  'alcohol-excise': (r) => ({ period: r.year, amounts: r.amounts, rates: r.rates,
    return_lines: r.return_lines.map(({ notices, ...line }) => (assert.ok(notices.length), line)),
    ...(r.part_year_cap ? { part_year_cap: r.part_year_cap } : {}) }),
};
const s5Engines = { 'smsf-tax': calculations.smsfTax, 'trading-stock': calculations.tradingStock, prepayments: calculations.prepayments,
  'alcohol-excise': calculations.alcoholExcise };
for (const [command, tests, total, refusals] of [['smsf-tax', 91, 391, 103], ['trading-stock', 49, 349, 193], ['prepayments', 77, 377, 168],
  ['alcohol-excise', 102, 402, 113]]) {
  test(`the ${command} page agrees with the australian-accounting command on every differential case`, () => {
    const { engine, cases } = JSON.parse(readFileSync(new URL(`./${command}-engine-differential.json`, import.meta.url), 'utf8'));
    assert.match(engine, /at e1f5bee /);
    assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, tests);
    assert.equal(cases.length, total);
    let refused = 0;
    for (const { source, call, refused: code, ...want } of cases) {
      if (code) {
        refused += 1;
        assert.equal(s5Code(() => s5Engines[command](call)), code, source);
        continue;
      }
      const got = s5Shown[command](s5Run(() => s5Engines[command](call), source));
      assert.deepEqual(JSON.parse(JSON.stringify(got)), want, source);
      assert.deepEqual(Object.keys(got.amounts), Object.keys(want.amounts), source);
    }
    assert.equal(refused, refusals);
  });
}

test('the SMSF tax page rounds the actuary’s proportion as the command does, and refuses as it does', () => {
  const base = shownCases['smsf-tax'].rows[0].call[0];
  const smsf = (more) => calculations.smsfTax({ ...base, ...more });
  // floor(120,000 x 0.33333...) with the product first rounded to 40 digits: 40,000 for 41 threes, 39,999 for fewer.
  assert.equal(smsf({ exempt_proportion: `0.${'9'.repeat(45)}` }).amounts.exempt_current_pension_income, '120000.00');
  assert.equal(smsf({ exempt_proportion: `0.${'9'.repeat(20)}` }).amounts.exempt_current_pension_income, '119999.00');
  // A 41-digit product ending in 5 is a tie: half even rounds an odd 40-digit quotient up ($1 x 0.(40 nines)5 is 1.000...0,
  // so $1 is exempt) and leaves an even one ($1 x 0.(39 nines)85 stays under 1, so $0 is exempt), as Python's Decimal does.
  assert.equal(smsf({ unsegregated_income: '1', exempt_proportion: `0.${'9'.repeat(40)}5` }).amounts.exempt_current_pension_income, '1.00');
  assert.equal(smsf({ unsegregated_income: '1', exempt_proportion: `0.${'9'.repeat(39)}85` }).amounts.exempt_current_pension_income, '0.00');
  assert.equal(smsf({ net_non_arms_length_income: '10000', general_expense_non_arms_length_income: '0.01' }).amounts.tax_on_taxable_income, '25800.00');
  assert.equal(smsf({ payg_instalments: '20558.99', refundable_offsets: '0', newly_registered: true }).amounts.amount_due_or_refundable, '1259.01');
  assert.deepEqual([smsf({ wound_up: true }).amounts.levy_adjustment_wound_up, smsf({ wound_up: true, newly_registered: true }).amounts.levy_adjustment_wound_up],
    ['259.00', '0.00']);
  for (const [more, code] of [[{ complying_fund: false }, 'smsf_tax.non_complying'], [{ australian_superannuation_fund: false }, 'smsf_tax.foreign_fund'],
    [{ deductions: '8000.50' }, 'input.amount_not_whole_dollars'], [{ exempt_proportion: '1.01' }, 'smsf_tax.proportion_invalid'],
    [{ no_tfn_contributions: '60001' }, 'smsf_tax.part_exceeds_total'], [{ segregated_pension_income: '1', disregarded_small_fund_assets: true },
      'smsf_tax.disregarded_small_fund_assets'], [{ year: '2019-20' }, 'period.unsupported'], [{ levy: '259' }, 'input.field_unknown']]) {
    assert.equal(s5Code(() => smsf(more)), code, code);
  }
});

test('the trading stock page applies the $5,000 choice and the $50 million entity from 2021-22', () => {
  const base = shownCases['trading-stock'].rows[0].call[0];
  const stock = (more) => calculations.tradingStock({ ...base, ...more });
  assert.equal(s5Run(() => stock({ opening_value: '39000', simplified_choice: true }), 'the $5,000 limit').amounts.estimate_difference, '5000.00');
  assert.equal(s5Code(() => stock({ opening_value: '39000.01', simplified_choice: true })), 'trading_stock.simplified_unavailable');
  assert.equal(stock({ entity: 'medium_business_entity', opening_value: '36000', simplified_choice: true, year: '2021-22' }).deduction, 0);
  assert.equal(s5Code(() => stock({ entity: 'medium_business_entity', opening_value: '36000', simplified_choice: true, year: '2020-21' })),
    'trading_stock.simplified_unavailable');
  assert.deepEqual(stock({ items: [{ cost: '10', market_selling_value: '10', replacement_value: '9', method: 'lowest' }] }).items[0],
    { item: 1, method: 'replacement_value', value: '9.00' });
  assert.equal(s5Code(() => stock({ items: [{ cost: '10', market_selling_value: '10', replacement_value: '9', method: 'obsolescence',
    obsolescence_value: '9' }] })), 'trading_stock.obsolescence_not_below');
  assert.equal(s5Code(() => stock({ items: [{ cost: null, market_selling_value: '10', replacement_value: '9', method: 'cost' }] })),
    'trading_stock.value_missing');
});

test('the prepaid expenses page applies the 12-month rule, the $1,000 exclusion and the 10-year cap', () => {
  const base = shownCases.prepayments.rows[0].call[0];
  const pay = (more) => calculations.prepayments({ ...base, ...more });
  assert.equal(pay({ expenditure: '999.99' }).treatment, 'excluded_expenditure');
  assert.equal(pay({ expenditure: '1000' }).treatment, 'apportioned_82kzmd');
  assert.equal(pay({ taxpayer: 'small_business_entity' }).treatment, 'twelve_month_rule');
  assert.equal(pay({ taxpayer: 'small_business_entity', service_end: '2027-03-01' }).treatment, 'apportioned_82kzm');
  assert.equal(pay({ taxpayer: 'small_business_entity', service_end: '2026-06-30' }).treatment, 'done_in_year');
  const long = pay({ service_end: '2040-02-28' });
  assert.deepEqual([long.eligible_service_period.end, long.schedule.length, long.schedule.reduce((sum, row) => sum + Number(row.deduction) * 100, 0)],
    ['2036-02-29', 11, 2400000]);
  assert.equal(s5Code(() => pay({ chose_82kzmd: true })), 'prepayments.choice_unavailable');
  assert.equal(s5Code(() => pay({ agreement_date: '1999-11-11' })), 'prepayments.agreement_before_cutoff');
  assert.equal(s5Code(() => pay({ incurred: '2026-07-01' })), 'prepayments.dates_invalid');
});

test('the alcohol excise page classifies beer by strength and container and caps the remission', () => {
  const line = { date: '2026-09-01', product: 'beer', volume_litres: '1000', strength_percent: '4.8' };
  const duty = (more, extra = {}) => calculations.alcoholExcise({ lines: [{ ...line, ...more }], year: '2026-27', scope_confirmed: true, ...extra });
  const sub = (more) => s5Run(() => duty(more), 'beer container').return_lines[0].subitem;
  assert.deepEqual([sub({ container_litres: '48.001' }), sub({ container_litres: '48', pressurised_system: true }),
    sub({ container_litres: '48', pressurised_system: false }), sub({ container_litres: '7.999' }), sub({ brew_on_premises: true })],
  ['1.11', '1.11', '1.10', '1.10', '1.16']);
  assert.deepEqual([sub({ strength_percent: '3', container_litres: '1' }), sub({ strength_percent: '3.5', container_litres: '1' })], ['1.1', '1.5']);
  // 1,000 x (4.8 - 1.15) / 100 = 36.5 litres of alcohol at $65.03.
  assert.equal(duty({ container_litres: '1' }).amounts.excise_duty, '2373.59');
  const spirit = { date: '2026-09-01', product: 'spirit', volume_litres: '1000000', strength_percent: '40', remission: true };
  const capped = calculations.alcoholExcise({ lines: [spirit], year: '2026-27', scope_confirmed: true, remission_used_this_year: '0' });
  assert.deepEqual([capped.amounts.remission, capped.amounts.over_cap], ['400000.00', '43660000.00']);
  const late = calculations.alcoholExcise({ lines: [spirit], year: '2026-27', scope_confirmed: true, remission_used_this_year: '0',
    manufacturer_from: '2026-08-01' });
  assert.deepEqual([late.rates.remission_cap, late.part_year_cap], ['366027.39', { manufacturer_from: '2026-08-01', eligible_days: 334 }]);
  assert.equal(s5Code(() => duty({ product: 'wine' })), 'alcohol_excise.not_excisable');
  assert.equal(s5Code(() => duty({ container_litres: '1', date: '2027-02-01' })), 'alcohol_excise.rate_unpublished');
  assert.equal(s5Code(() => duty({ container_litres: '1' }, { duty_paid: true })), 'input.field_unknown');
});

// The 4 pages' results as accounting-pages.mjs shows them: every differential case the form can enter (the form
// gives back the case's call), with each row checked against the australian-accounting command's amounts.
const s5Aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const s5Computed = (name) => JSON.parse(readFileSync(new URL(`./${name}-engine-differential.json`, import.meta.url), 'utf8')).cases
  .filter((c) => !c.refused);
const s5Enterable = (name, formOf, formInput) => s5Computed(name).flatMap((c) => {
  const fields = formOf(c.call);
  const value = (field) => fields[field] ?? '';
  return isDeepStrictEqual(formInput(value), c.call) ? [{ ...c, value }] : [];
});
const s5Row = (result, label) => result.rows.find(([name]) => name === label)?.[1];
const yesNo = (flag) => (flag ? 'yes' : 'no');
// The form's text fields, each keyed by the call's key: a probe value names the field the form reads it from.
const s5Fields = (formInput) => Object.entries(formInput((name) => `@${name}`))
  .flatMap(([key, probe]) => (typeof probe === 'string' && probe.startsWith('@') ? [[key, probe.slice(1)]] : []));

test('the SMSF tax page shows the command’s amounts for every case its form can enter', () => {
  const fields = s5Fields(calculations.smsfFormInput);
  const formOf = (call) => ({ ...Object.fromEntries(fields.map(([key, name]) => [name, call[key]])),
    disregarded: yesNo(call.disregarded_small_fund_assets), 'new-fund': yesNo(call.newly_registered), 'wound-up': yesNo(call.wound_up) });
  const cases = s5Enterable('smsf-tax', formOf, calculations.smsfFormInput);
  const optional = [['Loss (O), carried forward', 'loss'], ['Non-arm’s length component, at 45%', 'non_arms_length_component'],
    ['Tax on no-TFN contributions, at 32% (J)', 'no_tfn_contributions_tax'], ['Tax offset refunds (I)', 'tax_offset_refunds'],
    ['Levy adjustment for a fund wound up (M)', 'levy_adjustment_wound_up'], ['Levy adjustment for a new fund (N)', 'levy_adjustment_new_fund']];
  const seen = new Set();
  for (const { source, call, amounts, value } of cases) {
    const r = calculations.smsfTaxResult(value, s5Aud);
    const due = Number(amounts.amount_due_or_refundable);
    seen.add(due < 0 ? 'refundable' : 'due');
    assert.deepEqual(r.rows[r.principal], [due < 0 ? 'Amount refundable (S)' : 'Amount due (S)', s5Aud(Math.abs(due))], source);
    for (const [label, key] of [['Gross income (W)', 'gross_income'], ['Taxable income (A)', 'taxable_income'], ['Tax payable (T5)', 'tax_payable'],
      ['Supervisory levy (L)', 'supervisory_levy']]) assert.equal(s5Row(r, label), s5Aud(Number(amounts[key])), `${source}: ${label}`);
    for (const [label, key] of optional) {
      assert.equal(s5Row(r, label), Number(amounts[key]) ? s5Aud(Number(amounts[key])) : undefined, `${source}: ${label}`);
      if (Number(amounts[key])) seen.add(key);
    }
    assert.equal(r.note.startsWith('A loss: no tax'), Number(amounts.loss) !== 0, source);
    assert.equal(r.inputs.includes('actuary’s proportion'), Number(call.unsegregated_income) !== 0, source);
    assert.equal(r.inputs.includes('wound up'), call.wound_up, source);
    assert.equal(r.inputs.includes('newly registered'), call.newly_registered, source);
  }
  assert.deepEqual([...seen].sort(), ['due', 'refundable', ...optional.map(([, key]) => key)].sort());
  assert.ok(cases.length >= 200, `${cases.length} cases`);
});

test('the trading stock page shows the command’s values for every case its form can enter', () => {
  const formOf = (call) => ({ entity: call.entity, opening: call.opening_value, estimate: call.estimated_closing_value ?? '',
    choice: yesNo(call.simplified_choice), year: call.year, ...Object.fromEntries(call.items.flatMap((item, i) => [[`cost-${i + 1}`, item.cost],
      [`market-${i + 1}`, item.market_selling_value ?? ''], [`replacement-${i + 1}`, item.replacement_value ?? ''], [`method-${i + 1}`, item.method],
      [`obsolete-${i + 1}`, item.obsolescence_value]])) });
  const cases = s5Enterable('trading-stock', formOf, calculations.tradingStockFormInput);
  const words = { cost: 'cost', market_selling_value: 'market selling value', replacement_value: 'replacement value', obsolescence: 'obsolescence value' };
  const notes = new Set();
  for (const { source, call, amounts, items, simplified_available: available, simplified_chosen: chosen, value } of cases) {
    const r = calculations.tradingStockResult(value, s5Aud);
    assert.deepEqual(r.rows.slice(0, items.length), items.map((item) => [`Item ${item.item} at its ${words[item.method]}`, s5Aud(Number(item.value))]), source);
    assert.equal(s5Row(r, 'Stocktake value'), s5Aud(Number(amounts.stocktake_value)), source);
    assert.equal(s5Row(r, chosen ? 'Closing value, equal to the opening value (section 328-295)' : 'Closing value'), s5Aud(Number(amounts.closing_value)),
      source);
    assert.deepEqual(r.rows[r.principal], Number(amounts.deduction) > 0 ? ['Deduction for the decrease (section 70-35(3))', s5Aud(Number(amounts.deduction))]
      : ['Assessable increase (section 70-35(2))', s5Aud(Number(amounts.assessable_increase))], source);
    const note = chosen ? 'chosen' : available ? 'open' : r.note.endsWith('(section 328-285(1)(a))') ? 'entity' : 'estimate';
    notes.add(note);
    if (note === 'estimate') assert.ok(r.note.includes(`${s5Aud(Number(amounts.estimate_difference))} from the opening value`), source);
    assert.equal(r.inputs.includes(`${call.items.length} ${call.items.length === 1 ? 'item' : 'items'} on hand`), true, source);
    assert.equal(r.inputs.includes('estimated closing value'), call.estimated_closing_value !== null, source);
  }
  assert.deepEqual([...notes].sort(), ['chosen', 'entity', 'estimate', 'open']);
  assert.ok(cases.length >= 100, `${cases.length} cases`);
  assert.equal(calculations.tradingStockInputsText({ year: '2025-26', entity: 'trust', opening_value: '0', items: [{}], estimated_closing_value: null,
    simplified_choice: false }, s5Aud), '2025-26; trust; opening value $0.00; 1 item on hand');
});

test('the prepaid expenses page shows the command’s deductions for every case its form can enter', () => {
  const fields = s5Fields(calculations.prepaymentsFormInput);
  const formOf = (call) => ({ ...Object.fromEntries(fields.map(([key, name]) => [name, call[key]])), individual: yesNo(call.individual),
    business: yesNo(call.business_expenditure), chose: yesNo(call.chose_82kzmd), shelter: yesNo(call.tax_shelter) });
  const cases = s5Enterable('prepayments', formOf, calculations.prepaymentsFormInput);
  const treatments = new Set();
  for (const { source, call, period, amounts, treatment, schedule, eligible_service_period: esp, value } of cases) {
    const r = calculations.prepaymentsResult(value, s5Aud);
    treatments.add(treatment);
    assert.deepEqual(r.rows[0], ['Expenditure', s5Aud(Number(amounts.expenditure))], source);
    assert.deepEqual(r.rows[r.principal], [`Deduction in ${period}`, s5Aud(Number(amounts.deduction_expenditure_year))], source);
    assert.equal(r.principal, esp ? 2 : 1, source);
    if (esp) assert.deepEqual(r.rows[1], [`Eligible service period, ${esp.start} to ${esp.end}`, `${esp.days.toLocaleString('en-AU')} days`], source);
    assert.deepEqual(r.rows.slice(r.principal + 1), schedule.slice(1).map((row) => [`Deduction in ${row.year} (${row.days} days)`, s5Aud(Number(row.deduction))]),
      source);
    assert.ok(/section/.test(r.note) || r.note.endsWith('deductible in full when incurred'), source);
    assert.equal(r.inputs.includes('choosing section 82KZMD'), call.chose_82kzmd, source);
    assert.equal(r.inputs.includes('a tax shelter arrangement'), call.tax_shelter, source);
  }
  assert.deepEqual([...treatments].sort(), ['apportioned_82kzm', 'apportioned_82kzmd', 'apportioned_82kzmf', 'done_in_year', 'excluded_expenditure',
    'not_prepaid', 'twelve_month_rule']);
  const x = { year: '2025-26', expenditure: '1', business_expenditure: false, incurred: 'a', service_start: 'b', service_end: 'c' };
  assert.equal(calculations.prepaymentsInputsText({ ...x, taxpayer: 'other', individual: true }, s5Aud),
    '2025-26; an individual; $1.00 non-business expenditure incurred a for services from b to c');
  assert.ok(calculations.prepaymentsInputsText({ ...x, taxpayer: 'other', individual: false }, s5Aud).includes('; another taxpayer;'));
  assert.ok(calculations.prepaymentsInputsText({ ...x, taxpayer: 'trust' }, s5Aud).includes('; trust;'));
});

test('the alcohol excise page shows the command’s duty for every case its form can enter', () => {
  const formOf = (call) => ({ year: call.year, used: call.remission_used_this_year, 'manufacturer-from': call.manufacturer_from ?? '',
    'duty-paid': yesNo(call.duty_paid), ...Object.fromEntries(call.lines.flatMap((line, i) => [[`date-${i + 1}`, line.date], [`product-${i + 1}`, line.product],
      [`volume-${i + 1}`, line.volume_litres], [`strength-${i + 1}`, line.strength_percent], [`labelled-${i + 1}`, line.labelled_strength_percent ?? ''],
      [`container-${i + 1}`, line.container_litres], [`pressurised-${i + 1}`, line.pressurised_system === undefined ? '' : yesNo(line.pressurised_system)],
      [`remission-${i + 1}`, yesNo(line.remission)]])) });
  const cases = s5Enterable('alcohol-excise', formOf, calculations.alcoholFormInput);
  const seen = new Set();
  for (const { source, amounts, rates, return_lines: lines, value } of cases) {
    const r = calculations.alcoholExciseResult(value, s5Aud);
    assert.deepEqual(r.rows.slice(0, lines.length), lines.map((g) => [`Subitem ${g.subitem}: ${g.litres_of_alcohol_truncated} litres of alcohol at `
      + `$${g.rate_per_litre_of_alcohol}${g.remission ? ', remission claimed' : ''}`, s5Aud(Number(g.duty))]), source);
    assert.equal(s5Row(r, 'Excise duty'), s5Aud(Number(amounts.excise_duty)), source);
    assert.deepEqual(r.rows[r.principal], ['Net duty payable', s5Aud(Number(amounts.net_duty))], source);
    for (const [label, key] of [['Remission under the cap', 'remission'], ['Refund of duty paid, on application', 'refund'],
      ['Duty above the remission cap', 'over_cap']]) {
      const shown = key === 'remission' ? key in amounts : Number(amounts[key]) > 0;
      assert.equal(s5Row(r, label), shown ? s5Aud(Number(amounts[key])) : undefined, `${source}: ${label}`);
      if (shown) seen.add(key);
    }
    assert.equal(r.note.startsWith('Remission cap'), Boolean(rates.remission_cap), source);
    if (rates.remission_cap) assert.ok(r.inputs.includes('remission already used this year'), source);
  }
  assert.deepEqual([...seen].sort(), ['over_cap', 'refund', 'remission']);
  assert.ok(cases.length >= 100, `${cases.length} cases`);
  assert.equal(calculations.alcoholInputsText({ year: '2025-26', lines: [{ volume_litres: '1', product: 'cider', strength_percent: '5',
    date: '2025-08-04' }] }, s5Aud), '2025-26; 1 litres of cider at 5% on 2025-08-04');
});

// The command reader the ported engines share, against Python's Decimal (whitespace stripped, infinities and NaNs
// read as non-finite) and the Acts Interpretation Act 1901 s 2G(2) period of months.
test('the shared command reader reads decimals, fields, amounts and dates as the commands do', () => {
  const code = (run) => {
    try {
      run();
    } catch (error) {
      return error.code;
    }
    return 'computed';
  };
  assert.deepEqual(aaCommand.parseDecimal('\u00a0 -12.50\t\u3000'), { finite: true, negative: true, coefficient: 1250n, exponent: -2 });
  for (const text of ['Infinity', '-inf', 'sNaN12', 'nan']) assert.deepEqual(aaCommand.parseDecimal(text), { finite: false }, text);
  assert.equal(aaCommand.parseDecimal('1e5'), null);
  for (const call of [null, [], 'x']) assert.equal(code(() => aaCommand.readFields(call, 'c', [])), 'input.not_object');
  assert.equal(code(() => aaCommand.readFields({ a: '1'.repeat(8193) }, 'c', [['a', 'dec']])), 'input.decimal_too_long');
  assert.deepEqual(aaCommand.field(new Map(), 'a'), { value: undefined, dec: null });
  assert.equal(code(() => aaCommand.money(null)), 'input.amount_invalid');
  assert.equal(code(() => aaCommand.itemMoney(5, 'm')), 'input.amount_invalid');
  assert.equal(code(() => aaCommand.itemMoney('1'.repeat(33), 'm')), 'input.amount_invalid');
  assert.equal(aaCommand.itemMoney('12.5', 'm'), 1250n);
  for (const text of [20260101, '2026/01/01', '2026-02-29', '1899-12-31']) assert.equal(aaCommand.parseDate(text), null, String(text));
  const day = (text) => aaCommand.formatDay(text);
  assert.equal(day(aaCommand.monthsEnd(aaCommand.parseDate('2026-01-15'), 1)), '2026-02-14');
  assert.equal(day(aaCommand.monthsEnd(aaCommand.parseDate('2026-01-31'), 1)), '2026-02-28');
  assert.equal(day(aaCommand.monthsEnd(aaCommand.parseDate('2024-01-31'), 1)), '2024-02-29');
});

// Refusals and edges the differential cases do not reach, in the commands' order: a number where a decimal string is
// read, a decimal too long, an infinity, a missing field, and Python's negative zero ('-0.00').
test('the S5 and leave engines refuse and show edges as their commands do', () => {
  const code = s5Code;
  const beer = { date: '2026-09-01', product: 'beer', volume_litres: '1000', strength_percent: '4.8', container_litres: '1' };
  const duty = (more) => code(() => calculations.alcoholExcise({ lines: [{ ...beer, ...more }], year: '2026-27', scope_confirmed: true }));
  assert.deepEqual([duty({ volume_litres: 1000 }), duty({ volume_litres: '1'.repeat(33) }), duty({ date: 20260901 })],
    ['alcohol_excise.quantity_invalid', 'alcohol_excise.quantity_invalid', 'input.date_invalid']);
  const asset = { entity: 'small_business_simplified', acquired: '2025-11-18', first_used: '2025-11-18', cost: '6800.00', taxable_use: '1',
    year: '2025-26', scope_confirmed: true };
  const write = (more) => code(() => calculations.instantAssetWriteOff({ ...asset, ...more }));
  assert.deepEqual([write({ cost: 6800 }), write({ cost: '1'.repeat(8193) }), write({ cost: 'Infinity' }), write({ taxable_use: 'NaN' })],
    ['input.amount_invalid', 'input.decimal_too_long', 'input.amount_invalid', 'input.fraction_invalid']);
  const { year, ...noYear } = asset;
  assert.equal(code(() => calculations.instantAssetWriteOff(noYear)), 'input.missing_field', year);
  // The most the command takes: $1,000,000,000,000 at a 26-digit use, 40 digits, rounded half up to the cent.
  const most = calculations.instantAssetWriteOff({ ...asset, cost: '1000000000000', taxable_use: `0.${'9'.repeat(26)}` });
  assert.deepEqual([most.amounts.taxable_purpose_cost, most.written], ['1000000000000.00', false]);
  const value = (fields) => (name) => fields[name] ?? '';
  const page = calculations.instantAssetWriteOffResult(value({ entity: 'small_business_simplified', acquired: '2025-11-18', used: '2025-11-18',
    cost: '25000', use: '100', year: '2025-26' }), s5Aud);
  assert.deepEqual(page.rows[1], ['Instant asset write-off deduction: not written off', '$0.00']);
  assert.deepEqual(['0.8', '0.125', '0.1250', '1', 5, 'part'].map((text) => usePercent(text)), ['80%', '12.5%', '12.5%', '100%', '5', 'part']);
  assert.deepEqual(['', 'part', '.5', '80'].map((text) => useFraction(text)), ['', 'part', '0.005', '0.80']);
  assert.equal(calculations.iawoInputsText({ year: '2025-26', entity: 'trust', acquired: 'soon', first_used: '2025-11-18', cost: '1', taxable_use: '1' },
    s5Aud), '2025-26; trust; first acquired soon, first used 18 November 2025; cost $1.00, taxable use 100%');
  const stock = (more) => calculations.tradingStock({ entity: 'small_business_entity', opening_value: '-0', items: [], estimated_closing_value: '0',
    simplified_choice: false, year: '2025-26', scope_confirmed: true, ...more });
  assert.deepEqual([stock().amounts.opening_value, stock().amounts.estimate_difference], ['-0.00', '0.00']);
  assert.equal(stock({ opening_value: '0', estimated_closing_value: '-0' }).amounts.estimate_difference, '-0.00');
  assert.equal(code(() => stock({ items: [{ cost: '1', market_selling_value: '1', method: 'cost' }] })), 'input.missing_field');
  assert.equal(code(() => stock({ items: [{ cost: '1', market_selling_value: '1', replacement_value: '1', method: 7 }] })), 'trading_stock.method_invalid');
  const prepaid = calculations.prepayments({ ...shownCases.prepayments.rows[0].call[0], expenditure: '-0' });
  assert.deepEqual([prepaid.treatment, prepaid.amounts.expenditure, prepaid.schedule[0].deduction], ['excluded_expenditure', '-0.00', '-0.00']);
  const leaveLine = { label: 'LSL', leave: 'long_service', hours: '1', hourly_rate: '1', probability: '1', settled_within_12_months: false,
    years_to_settlement: 1, salary_growth: '0', discount_rate: '0', can_defer_settlement: true };
  const leave = (more, line = {}) => code(() => calculations.leaveProvisions({ lines: [{ ...leaveLine, ...line }], defined_benefit_plan: false,
    plan_assets: false, year: '2025-26', scope_confirmed: true, ...more }));
  assert.equal(leave({}), 'computed');
  assert.equal(leave({ plan_assets: 'no' }), 'input.flag_invalid');
  assert.equal(code(() => calculations.leaveProvisions({ year: '2025-26' })), 'input.missing_field');
  assert.equal(leave({}, { zeta: 1, beta: 2 }), 'leave_provisions.line_invalid');
  assert.equal(leave({}, { alpha: 1, omega: 2 }), 'leave_provisions.line_invalid');
  assert.match(calculations.leaveInputsText({ year: '2025-26', lines: [leaveLine] }, s5Aud), /, can defer settlement$/);
  assert.equal(calculations.leaveInputsText({ year: '2025-26' }, s5Aud), '2025-26; ');
});

// Checked against the australian-accounting v1.4.0 release build (leave-provisions, instant-asset-write-off and smsf-tax with
// --refusal-json, 27 November 2026): a zero typed as '-0' keeps its sign through a product and its quantize, a total starts
// from 0.00 so it is never '-0.00', and an amount past 40 digits is decimal.invalid_operation.
test('the leave, write-off and SMSF engines show a negative zero and refuse 40-digit cents as their commands do', () => {
  const lsl = { label: 'LSL', leave: 'long_service', hours: '1', hourly_rate: '1', probability: '1', settled_within_12_months: false,
    years_to_settlement: 1, salary_growth: '0', discount_rate: '0', can_defer_settlement: true };
  const leave = (...lines) => calculations.leaveProvisions({ lines, defined_benefit_plan: false, plan_assets: false, year: '2025-26', scope_confirmed: true });
  const shown = (r) => r.lines.map((l) => [l.value_at_current_rate, l.projected_value, l.provision].filter(Boolean));
  const minus = leave({ ...lsl, hourly_rate: '-0' });
  assert.deepEqual([shown(minus), minus.amounts.total_provision, minus.amounts.non_current_provision], [[['-0.00', '-0.00', '-0.00']], '0.00', '0.00']);
  assert.deepEqual(shown(leave({ ...lsl, probability: '-0' })), [['1.00', '1.00', '-0.00']]);
  assert.deepEqual(shown(leave({ ...lsl, hours: '-0', hourly_rate: '-0' })), [['0.00', '0.00', '0.00']]);
  assert.deepEqual(shown(leave({ label: 'AL', leave: 'annual', hours: '-0', hourly_rate: '5', probability: '1', settled_within_12_months: true })),
    [['-0.00', '-0.00']]);
  // The most hours and rate, doubling for 50 years: about 1.1 x 10^41 cents, past the command's 40 digits.
  const most = { ...lsl, hours: '1000000000000', hourly_rate: '1000000000000', salary_growth: '1', years_to_settlement: 50 };
  assert.equal(s5Code(() => leave(most)), 'decimal.invalid_operation');
  assert.equal(s5Code(() => leave({ ...lsl, hours: 'abc' })), 'leave_provisions.line_invalid');
  const asset = { entity: 'small_business_simplified', acquired: '2025-11-18', first_used: '2025-11-18', cost: '-0', taxable_use: '1',
    year: '2025-26', scope_confirmed: true };
  const write = (more) => Object.values(calculations.instantAssetWriteOff({ ...asset, ...more }).amounts);
  assert.deepEqual([write({}), write({ entity: 'other' }), write({ taxable_use: '-0' }), write({ cost: '100', taxable_use: '-0' })],
    [['-0.00', '-0.00'], ['-0.00', '0.00'], ['0.00', '0.00'], ['-0.00', '-0.00']]);
  const fund = calculations.smsfTax({ ...shownCases['smsf-tax'].rows[0].call[0], no_tfn_contributions: '-0' }).amounts;
  assert.deepEqual([fund.no_tfn_contributions_tax, fund.gross_tax], ['-0.00', '21300.00']);
});

test('the thin capitalisation engine agrees with the australian-accounting command on every differential case it works', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./thin-capitalisation-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at e10377e /);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 179);
  assert.equal(cases.length, 521);
  const general = ['general_class_investor', 'not_covered'];
  let [refused, older] = [0, 0];
  for (const { source, call, refused: code, command: _command, ...want } of cases) {
    let got;
    try {
      const { year, ...rest } = calculations.thinCapitalisation(call);
      got = { period: year, ...rest };
    } catch (e) {
      got = { refused: e.code };
    }
    // A financial entity or ADI that no exemption covers takes Subdivisions 820-B to 820-E, which the page refuses.
    if (got.refused === 'thin_capitalisation.older_rules_not_on_page' && !general.includes(call.entity_class)) {
      older += 1;
      continue;
    }
    if (code) refused += 1;
    assert.deepEqual(got, code ? { refused: code } : { exemption: null, ...want }, source);
  }
  assert.deepEqual([refused, older], [294, 56]);
});

// ITAA 1997 compilation 268 (C2026C00471), read 30 November 2026: s 820-35 ('$2 million or less'), s 820-51(1) (30% of tax
// EBITDA), s 820-52(1) (a result below zero is treated as zero), s 820-50(2) (each deduction's share), s 820-53(1) (the group
// ratio), s 820-56 (earlier amounts applied earliest first) and s 820-427A(1) (the third party earnings limit).
const tcBase = (test, deductions, more = {}) => ({ test, entity_class: 'general_class_investor', plantation_forestry_entity: false,
  special_purpose_entity: false, outward_investor_only: false, associate_inclusive_debt_deductions: '50000000.00',
  debt_deductions: deductions, year: '2025-26', scope_confirmed: true, ...more });
const tcLine = (label, amount, third) => ({ label, amount, ...(third === undefined ? {} : { third_party: third }) });
const tcFixed = (more = {}) => tcBase('fixed_ratio', [tcLine('Interest', '5000000.00')], { associate_inclusive_debt_deductions: '5000000.00',
  interest_and_equivalent_income: '1000000.00', taxable_income: '0.00', division_40_43_deductions: '2000000.00',
  excess_tax_ebitda_amount: '4000000.00', ...more });
const tcRefusal = (call) => { try { calculations.thinCapitalisation(call); return null; } catch (e) { return e.code; } };

test('thin capitalisation: the fixed ratio test disallows net debt deductions above 30% of tax EBITDA', () => {
  const r = calculations.thinCapitalisation(tcFixed());
  assert.deepEqual([r.amounts.net_debt_deductions, r.amounts.tax_ebitda, r.amounts.fixed_ratio_earnings_limit, r.amounts.total_disallowed_amount,
    r.amounts.allowed_debt_deductions], ['4000000.00', '10000000.00', '3000000.00', '1000000.00', '4000000.00']);
  assert.equal(r.exemption, null);
});

test('thin capitalisation: debt deductions with associates of $2 million or less are exempt, a cent more are tested', () => {
  const at = calculations.thinCapitalisation(tcBase('fixed_ratio', [tcLine('Interest', '2000000.00')], { associate_inclusive_debt_deductions: '2000000.00',
    interest_and_equivalent_income: '0.00', taxable_income: '1000000.00', division_40_43_deductions: '0.00' }));
  assert.match(at.exemption, /^s 820-35/);
  assert.equal(at.amounts.total_disallowed_amount, '0.00');
  const over = calculations.thinCapitalisation(tcBase('fixed_ratio', [tcLine('Interest', '2000000.00')], { associate_inclusive_debt_deductions: '2000000.01',
    interest_and_equivalent_income: '0.00', taxable_income: '1000000.00', division_40_43_deductions: '0.00' }));
  assert.equal(over.amounts.total_disallowed_amount, '1100000.00');
});

test('thin capitalisation: a negative tax EBITDA counts as nil and earlier amounts apply earliest first', () => {
  const nil = calculations.thinCapitalisation(tcBase('fixed_ratio', [tcLine('Loan', '3000000.00')], { interest_and_equivalent_income: '0.00',
    taxable_income: '-10000000.00', division_40_43_deductions: '1000000.00' }));
  assert.deepEqual([nil.amounts.tax_ebitda, nil.amounts.total_disallowed_amount], ['0.00', '3000000.00']);
  const carried = calculations.thinCapitalisation(tcBase('fixed_ratio', [tcLine('Loan', '3000000.00')], { year: '2026-27',
    interest_and_equivalent_income: '0.00', taxable_income: '10000000.00', division_40_43_deductions: '2000000.00',
    frt_disallowed_amounts: [{ year: '2025-26', amount: '300000.00', available: false }, { year: '2024-25', amount: '800000.00', available: true },
      { year: '2023-24', amount: '1000000.00', available: true }] }));
  assert.equal(carried.amounts.special_deduction, '1500000.00');
  assert.deepEqual(carried.frt_disallowed_amounts.map((c) => [c.year, c.applied, c.remaining]),
    [['2023-24', '1000000.00', '0.00'], ['2024-25', '500000.00', '300000.00'], ['2025-26', '0.00', '300000.00']]);
});

test('thin capitalisation: the group ratio and third party debt tests, with each deduction\'s share', () => {
  const group = calculations.thinCapitalisation(tcBase('group_ratio', [tcLine('Loan A', '4000000.00'), tcLine('Loan B', '2000000.00')], {
    interest_and_equivalent_income: '500000.00', taxable_income: '4000000.00', division_40_43_deductions: '1000000.00',
    gr_group_net_third_party_interest_expense: '30000000.00', gr_group_net_profit: '50000000.00',
    gr_group_adjusted_net_third_party_interest_expense: '30000000.00', gr_group_depreciation_and_amortisation: '20000000.00',
    gr_group_negative_member_ebitda: ['-5000000.00'] }));
  assert.deepEqual([group.amounts.gr_group_ebitda, group.amounts.group_ratio_earnings_limit, group.amounts.total_disallowed_amount],
    ['105000000.00', '3000000.00', '2500000.00']);
  assert.equal(group.rates.group_ratio, '0.2857142857142857142857142857142857142857');
  assert.deepEqual(group.debt_deductions.map((d) => d.disallowed), ['1666666.67', '833333.33']);
  const third = calculations.thinCapitalisation(tcBase('third_party_debt', [tcLine('Bank loan', '3000000.00', true),
    tcLine('Parent loan', '1000000.00', false), tcLine('Swap on the bank loan', '500000.00', true)]));
  assert.deepEqual([third.amounts.third_party_earnings_limit, third.amounts.total_disallowed_amount], ['3500000.00', '1000000.00']);
  assert.deepEqual(third.debt_deductions.map((d) => d.disallowed), ['666666.67', '222222.22', '111111.11']);
});

// australian-accounting f6c04c5, a_half_cent_ratio_amount_rounds_up: s 820-51(2) divides last, so
// 1,000,000 x 20,900.11 / 22,000,000 = 950.005 rounds up to $950.01 (the disallowed 49.995 to $50.00).
test('thin capitalisation: the group ratio earnings limit divides last, so an exact half cent rounds up', () => {
  const r = calculations.thinCapitalisation(tcBase('group_ratio', [tcLine('Loan', '1000.00')], { interest_and_equivalent_income: '0.00',
    taxable_income: '19900.11', division_40_43_deductions: '0.00', gr_group_net_third_party_interest_expense: '1000000.00',
    gr_group_net_profit: '21999800.00', gr_group_adjusted_net_third_party_interest_expense: '100.00',
    gr_group_depreciation_and_amortisation: '100.00', gr_group_negative_member_ebitda: [] }));
  assert.deepEqual([r.amounts.tax_ebitda, r.amounts.group_ratio_earnings_limit, r.amounts.total_disallowed_amount], ['20900.11', '950.01', '50.00']);
});

test('thin capitalisation refuses what it does not decide, each with its code', () => {
  const group = (more) => tcBase('group_ratio', [tcLine('Loan', '6000000.00')], { interest_and_equivalent_income: '0.00', taxable_income: '1.00',
    division_40_43_deductions: '0.00', gr_group_net_third_party_interest_expense: '1.00', gr_group_net_profit: '1.00',
    gr_group_adjusted_net_third_party_interest_expense: '1.00', gr_group_depreciation_and_amortisation: '1.00', ...more });
  for (const [call, code] of [
    [tcFixed({ scope_confirmed: false }), 'scope.not_confirmed'],
    [tcFixed({ year: '2022-23' }), 'period.unsupported'],
    [tcFixed({ test: 'maximum_allowable_debt' }), 'thin_capitalisation.fact_invalid'],
    [tcFixed({ plantation_forestry_entity: true }), 'thin_capitalisation.plantation_forestry'],
    [tcFixed({ debt_deductions: [] }), 'thin_capitalisation.debt_deductions_invalid'],
    [tcFixed({ gr_group_net_profit: '1.00' }), 'thin_capitalisation.input_not_used'],
    [tcFixed({ interest_and_equivalent_income: undefined }), 'thin_capitalisation.input_missing'],
    [tcFixed({ special_purpose_entity: true, frt_disallowed_amounts: [] }), 'thin_capitalisation.carry_forward_unsettled'],
    [tcFixed({ year: '2024-25', frt_disallowed_amounts: [{ year: '2024-25', amount: '1.00', available: true }] }), 'thin_capitalisation.carry_forward_invalid'],
    [group({ gr_group_net_third_party_interest_expense: '-0.01' }), 'thin_capitalisation.group_ratio_negative'],
    [group({ gr_group_net_profit: '-3.00' }), 'thin_capitalisation.gr_group_ebitda_not_positive'],
    [tcFixed({ entity_class: 'outward_investing_financial_entity', test: 'maximum_allowable_debt', associate_inclusive_debt_deductions: '50000000.00',
      interest_and_equivalent_income: undefined, taxable_income: undefined, division_40_43_deductions: undefined, excess_tax_ebitda_amount: undefined }),
    'thin_capitalisation.older_rules_not_on_page'],
    [tcFixed({ taxable_income: '1.234' }), 'input.signed_amount_invalid'],
    [tcFixed({ associate_inclusive_debt_deductions: '-1.00' }), 'input.amount_invalid'],
  ]) assert.equal(tcRefusal(JSON.parse(JSON.stringify(call))), code, code);
});

// The Act's short title as the Federal Register of Legislation gives it (C2024A00023, read 1 December 2026), em dash included.
test('the thin capitalisation forestry refusal names the amending Act by its exact title', () => {
  assert.throws(() => calculations.thinCapitalisation(tcFixed({ plantation_forestry_entity: true })),
    { message: /Treasury Laws Amendment \(Making Multinationals Pay Their Fair Share—Integrity and Transparency\) Act 2024 Schedule 2 item 146/ });
});

const tcAud =(value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const tcForm = () => formDefaults(calculatorInclude('thin-capitalisation'));
const tcPage = (more = {}) => calculations.thinCapitalisationResult((name) => ({ ...tcForm(), ...more })[name] ?? '', tcAud);

test('the thin capitalisation page states the example its form works on arrival', () => {
  const html = calculatorInclude('thin-capitalisation');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" %\}/);
  const result = tcPage();
  // The include escapes the ampersand in 'R&D', as HTML must for the served markup to match the browser's.
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal)],
    example.slice(1).map((text) => text.replaceAll('&amp;', '&')));
  assert.deepEqual(result.rows[0], ['Debt deductions disallowed', '$1,000,000.00']);
  assert.deepEqual(result.tables, { deductions: [['Interest', '$5,000,000.00', '$1,000,000.00', '$4,000,000.00']] });
  // Each form field the fixed ratio test reads, and the shown fieldsets that hold them.
  for (const name of ['year', 'test', 'class', 'special', 'outward', 'associates', 'label-1', 'amount-1', 'interest', 'taxable', 'division-40-43',
    'franking', 'associate-dividends', 'rd', 'forestry', 's70-120', 'excess', 'frt-year-1', 'frt-amount-1', 'frt-available-1']) {
    assert.ok(Object.hasOwn(tcForm(), name), name);
  }
});

test('the thin capitalisation page states every fact it was given, and the earlier years it applied', () => {
  const carried = tcPage({ year: '2026-27', associates: '3000000.00', 'amount-1': '3000000.00', interest: '0.00', taxable: '12000000.00',
    'division-40-43': '0.00', excess: '', 'frt-amount-1': '1000000.00', 'frt-year-2': '2025-26', 'frt-amount-2': '500000.00', 'frt-available-2': 'no' });
  assert.deepEqual(carried.tables.carried, [['2023-24', '$1,000,000.00', '$1,000,000.00', '$0.00'], ['2025-26', '$500,000.00', '$0.00', '$500,000.00']]);
  assert.match(carried.inputs, /; 2023-24 disallowed \$1,000,000\.00; 2025-26 disallowed \$500,000\.00 \(not available\)$/);
  assert.equal(carried.inputs.includes('excess'), false);
  assert.deepEqual(carried.rows.find(([label]) => label.startsWith('Special')), ['Special deduction for earlier disallowed amounts', '$1,000,000.00']);
  const outward = tcPage({ outward: 'yes', 'australian-assets': '90000000.00', 'total-assets': '100000000.00', special: 'no', class: 'not_covered' });
  assert.match(outward.inputs, /^2025-26; fixed ratio test; not a general class investor and not covered by another Subdivision; not a special purpose entity; outward investor only, average Australian assets \$90,000,000\.00 of \$100,000,000\.00;/);
  assert.equal(outward.rows.at(-1)[0], 'Exemption');
  assert.match(outward.rows.at(-1)[1], /^s 820-46\(2\)/);
  const special = tcPage({ special: 'yes' });
  assert.match(special.inputs, /; a special purpose entity;/);
  assert.match(special.rows.at(-1)[1], /^s 820-39\(1\)/);
  assert.equal(special.tables.carried, undefined);
});

// ITAA 1997 compilation 268: s 820-52(1)(a), (1A) and (1)(c), s 820-56(2)(b) ('not already been applied'), s 820-60(1)(d)
// and (2)(a) (controlled entities, a TC direct control interest of 50% or more) and s 820-37(1) (associates' assets).
test('the thin capitalisation page words its inputs as ss 820-37, 820-52, 820-56 and 820-60 do', () => {
  const html = calculatorInclude('thin-capitalisation');
  for (const words of ['disregarding Division 820 other than Subdivision 820-EAA (s 820-52(1)(a)) and, for a corporate tax entity, with every earlier year’s tax loss deducted (s 820-52(1A), AUD)',
    'Division 40 and 43 deductions, other than deductions for the entire amount of an expense (s 820-52(1)(c)(ii), AUD)',
    'forestry establishment and preparation costs, other than for clearing native forests (s 820-52(1)(c)(i)',
    'Excess tax EBITDA amount from controlled entities, in each of which the entity holds a TC direct control interest of 50% or more (s 820-60',
    'Fixed ratio test disallowed amount not yet applied under s 820-56 (AUD)', 'A trust or partnership uses its net income (s 820-52(4), (6A) and (7))',
    'are applied against that excess, earliest first and up to the excess', 'its associates are at least 90% of their average total assets']) {
    assert.ok(html.includes(words), words);
  }
  assert.doesNotMatch(html, /from associates|its average total assets/);
  // The group's interest expense and depreciation are from 0, as the engine reads them.
  for (const name of ['gr-expense', 'gr-da']) assert.match(html, new RegExp(`name="${name}" type="number" inputmode="decimal" min="0"`), name);
  const page = JSON.parse(readFileSync(new URL('../_data/calculator_cases.json', import.meta.url), 'utf8'))['thin-capitalisation'];
  assert.doesNotMatch(page.example, /from associates/);
  assert.match(page.example, /from controlled entities under section 820-60/);
  assert.match(page.example, /Subdivision 820-EAA and, for a corporate tax entity, with every earlier year’s tax loss deducted/);
  assert.doesNotMatch(html, /associate entities are at least 90%/);
  assert.equal(page.rows.some((row) => /ATO/.test(row.case)), false);
});

// 2026-27 can carry fixed ratio test disallowed amounts from 2023-24, 2024-25 and 2025-26 (s 820-56(2)(b)).
test('the thin capitalisation form enters all 3 earlier years a 2026-27 calculation can carry', () => {
  const r = tcPage({ year: '2026-27', associates: '3000000.00', 'amount-1': '3000000.00', interest: '0.00', taxable: '12000000.00',
    'division-40-43': '0.00', excess: '', 'frt-amount-1': '1000000.00', 'frt-amount-2': '800000.00', 'frt-amount-3': '500000.00', 'frt-available-3': 'no' });
  assert.equal(tcForm()['frt-year-3'], '2025-26');
  assert.deepEqual(r.tables.carried, [['2023-24', '$1,000,000.00', '$1,000,000.00', '$0.00'], ['2024-25', '$800,000.00', '$500,000.00', '$300,000.00'],
    ['2025-26', '$500,000.00', '$0.00', '$500,000.00']]);
  assert.deepEqual(r.rows.find(([label]) => label.startsWith('Special')), ['Special deduction for earlier disallowed amounts', '$1,500,000.00']);
});

test('the thin capitalisation page works the group ratio and third party debt tests from the form', () => {
  const group = tcPage({ test: 'group_ratio', associates: '5500000.00', 'amount-1': '4000000.00', 'label-2': 'Guarantee fee', 'amount-2': '1500000.00',
    interest: '0.00', taxable: '5000000.00', 'division-40-43': '0.00', 'gr-expense': '30000000.00', 'gr-profit': '80000000.00',
    'gr-adjusted': '20000000.00', 'gr-da': '5000000.00', 'gr-negative': '-1.00', 'frt-amount-1': '1.00' });
  assert.deepEqual(group.rows.slice(0, 2), [['Debt deductions disallowed', '$2,500,000.03'], ['Debt deductions allowed', '$2,999,999.97']]);
  assert.deepEqual(group.rows.find(([label]) => label === 'Group ratio'), ['Group ratio', '28.5714%']);
  assert.match(group.inputs, /group ratio test; .*GR group net third party interest expense \$30,000,000\.00; .*negative member EBITDA -\$1\.00$/);
  assert.equal(group.inputs.includes('excess'), false);
  assert.equal(group.tables.deductions.length, 2);
  const third = tcPage({ test: 'third_party_debt', associates: '4500000.00', 'amount-1': '3500000.00', 'third-1': 'yes', 'label-2': '', 'amount-2': '1000000.00' });
  assert.deepEqual(third.tables.deductions, [['Interest', '$3,500,000.00', '$777,777.78', '$2,722,222.22'], ['Debt deduction 2', '$1,000,000.00', '$222,222.22', '$777,777.78']]);
  assert.match(third.inputs, /^2025-26; third party debt test; .*debt deductions Interest \$3,500,000\.00 \(third party debt\), Debt deduction 2 \$1,000,000\.00 \(not third party debt\);/);
  assert.equal(/interest income|taxable income/.test(third.inputs), false);
  assert.deepEqual(third.rows.find(([label]) => label.startsWith('Third')), ['Third party earnings limit', '$3,500,000.00']);
});

// The crypto CGT page: its example from the engine, the command's results on every differential case, and the 12-month count.
test('the crypto CGT page opens on the ATO’s swap example and dates its sources', () => {
  const html = calculatorInclude('crypto-cgt');
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const fields = formDefaults(html);
  const r = calculations.cryptoCgtResult((name) => fields[name] ?? '', aud);
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  assert.deepEqual([r.inputs, r.rows.map((row) => row.join('|')).join(';'), String(r.principal), r.note], example.slice(1));
  for (const cited of ['Katrina’s examples; last updated 22 June 2026', 'docid=PAC/19970038/115-25', 'last updated 29 June 2026', 'read 29 November 2026', 'crypto-asset-investments/crypto-chain-splits']) {
    assert.ok(html.includes(cited), cited);
  }
  const sale = { ...fields, event: 'sale', 'acquired-2': '2025-09-01', 'units-2': '50', 'cost-2': '9000', units: '120', proceeds: '30000', selling: '60', prior: '2000',
    date: '2026-07-06', year: '2026-27' };
  const sold = calculations.cryptoCgtResult((name) => sale[name] ?? '', aud);
  assert.deepEqual(sold.rows, [['100 from parcel 1 (2025-07-05), held over 12 months: capital gain', '$9,950.00'],
    ['20 from parcel 2 (2025-09-01), held 12 months or less: capital gain', '$1,390.00'], ['Capital losses applied, before the discount', '$2,000.00'],
    ['CGT discount (50%)', '$4,670.00'], ['Net capital gain', '$4,670.00']]);
  assert.equal(sold.note, 'Parcels are matched first in, first out');
  const lost = calculations.cryptoCgtResult((name) => ({ ...sale, units: '100', proceeds: '1000', prior: '0', 'acquired-2': '' })[name] ?? '', aud);
  assert.deepEqual(lost.rows.at(-1), ['Net capital losses carried forward', '$14,060.00']);
  assert.equal(lost.principal, lost.rows.length - 1);
  assert.match(calculations.cryptoCgtInputsText({ ...calculations.cryptoCgtFormInput((name) => sale[name] ?? ''), other_capital_losses: '5' }, aud),
    /; prior net capital losses \$2,000\.00$|other capital losses \$5\.00; prior net capital losses \$2,000\.00$/);
});

test('crypto CGT agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./crypto-cgt-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /^ryanduguid\/australian-accounting at d1b4ecf /);
  assert.ok(cases.length > 400);
  for (const c of cases) {
    if (c.refused) {
      assert.throws(() => calculations.cryptoCgt(c.call), { code: c.refused }, c.source);
      continue;
    }
    const r = calculations.cryptoCgt(c.call);
    assert.deepEqual({ period: r.period, amounts: r.amounts, matches: r.matches, holdings: r.holdings },
      { period: c.period, amounts: c.amounts, matches: c.matches, holdings: c.holdings }, c.source);
  }
});

test('crypto is discounted from the day after the 12 months that start the day after it was bought', () => {
  const from = (day) => new Date(calculations.cryptoCgtDiscountFrom(Date.parse(day) / 86400000) * 86400000).toISOString().slice(0, 10);
  assert.equal(from('2025-07-01'), '2026-07-02');
  assert.equal(from('2024-02-29'), '2025-03-01');
  assert.equal(from('2024-02-28'), '2025-03-01');
  assert.equal(from('2025-12-31'), '2027-01-01');
});

// The command's refusals the differential leaves out: a number where text is due, a bad or repeated selection, and a
// selected parcel bought after the sale; then the page's words for income, lost and chain split rows, and a gain that
// prior losses use up.
test('crypto CGT refuses a number for an amount or units and a bad selection, and words every event', () => {
  const parcel = { parcel: 'P1', asset: 'Coin A', acquired: '2025-07-05', units: '100', how: 'purchase', acquisition_cost: '15000', incidental_costs: '0' };
  const sale = { event: 'sale', asset: 'Coin A', date: '2025-11-15', units: '20', capital_proceeds: '6000', incidental_costs: '0' };
  const call = (over = {}) => ({ entity: 'individual', identification: 'first_in_first_out', parcels: [parcel], disposals: [sale],
    other_discount_capital_gains: '0', other_capital_gains: '0', other_capital_losses: '0', prior_net_capital_losses: '0', year: '2025-26',
    scope_confirmed: true, ...over });
  const refused = (over, code, message) => assert.throws(() => calculations.cryptoCgt(call(over)), { code, message }, message.source);
  refused({ parcels: [{ ...parcel, acquisition_cost: 15000 }] }, 'cgt_parcels.fact_invalid', /acquisition_cost must be a finite non-negative decimal string/);
  refused({ parcels: [{ ...parcel, units: 100 }] }, 'cgt_parcels.fact_invalid', /units must be a decimal string above 0/);
  const picked = (picks, parcels = [parcel]) => call({ identification: 'selected', parcels, disposals: [{ ...sale, parcels: picks }] });
  assert.throws(() => calculations.cryptoCgt(picked(['P1'])), { code: 'cgt_parcels.fact_invalid', message: /parcels must be a non-empty list of objects/ });
  assert.throws(() => calculations.cryptoCgt(picked([{ parcel: 'P1', units: '10' }, { parcel: 'P1', units: '10' }])),
    { code: 'cgt_parcels.fact_conflict', message: /parcel P1 is selected twice/ });
  assert.throws(() => calculations.cryptoCgt(picked([{ parcel: 'P2', units: '20' }], [parcel, { ...parcel, parcel: 'P2', acquired: '2025-12-01' }])),
    { code: 'cgt_parcels.fact_conflict', message: /parcel P2 was acquired after the disposal/ });
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const words = calculations.cryptoCgtInputsText(call({ parcels: [{ ...parcel, how: 'income', market_value: '40', acquisition_cost: undefined },
    { parcel: 'P2', asset: 'Coin C', acquired: '2025-08-01', units: '3', how: 'chain_split' }],
    disposals: [{ ...sale, event: 'lost_or_stolen' }, { ...sale, event: 'chain_split_ended' }] }), aud);
  assert.equal(words, '2025-26; a resident individual; 100 Coin A received as income 2025-07-05 for $40.00; 3 Coin C from a chain split 2025-08-01; '
    + '20 Coin A lost or stolen on 2025-11-15, proceeds $6,000.00; 20 Coin A ended in a chain split on 2025-11-15, proceeds $6,000.00');
  // A $3,000 gain that $5,000 of prior losses use up: no net capital gain or loss, $2,000 carried forward.
  const form = { year: '2025-26', event: 'sale', date: '2025-11-15', units: '20', proceeds: '6000', prior: '5000', 'acquired-1': '2025-07-05', 'units-1': '100', 'cost-1': '15000' };
  const r = calculations.cryptoCgtResult((name) => form[name] ?? '', aud);
  assert.deepEqual(r.rows[r.principal], ['Net capital losses carried forward', '$2,000.00']);
});

// The page refuses, in its own words, a sale or swap outside the chosen income year, a dated parcel with no price and units
// beyond 6 places; its rows word the holding period from the dates, a loss or nil gain included.
test('the crypto CGT page refuses what it cannot work in its own words and words each holding from its dates', () => {
  const html = calculatorInclude('crypto-cgt');
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const fields = formDefaults(html);
  const result = (over) => calculations.cryptoCgtResult((name) => ({ ...fields, ...over })[name] ?? '', aud);
  const refused = (over, message) => assert.throws(() => result(over), (error) => message.test(error.message) && error.code === undefined, message.source);
  refused({ date: '2025-06-15', 'acquired-1': '2024-07-05' }, /^The sale or swap on 2025-06-15 is in the 2024-25 income year, not 2025-26: choose the year it is in\. The page works 2025-26 and 2026-27\.$/);
  refused({ year: '2026-27' }, /in the 2025-26 income year, not 2026-27/);
  refused({ date: '2026-07-10' }, /in the 2026-27 income year, not 2025-26/);
  refused({ date: '' }, /^Enter the date of the sale or swap\.$/);
  refused({ 'cost-1': '' }, /^Enter parcel 1’s price paid in dollars and cents/);
  for (const units of ['0.1234567', '', '-1', '0', '2000000000000', '1000000000000.000001', 'inf', '.', '-.5']) refused({ units }, /^Enter the units disposed of above 0 and up to 1 trillion, to at most 6 decimal places\.$/);
  refused({ 'received-units': '1.0000001' }, /^Enter the units of the crypto received/);
  refused({ proceeds: '' }, /^Enter the sale price or the market value of the crypto received in dollars and cents/);
  refused({ proceeds: '.' }, /^Enter the sale price or the market value of the crypto received in dollars and cents/);
  // A number input passes '.5' as typed: it reads as 0.5.
  // A refusal is read as its message, so a page that refuses '.5' fails an assertion.
  const rows = (over) => { try { return result({ event: 'sale', ...over }).rows; } catch (error) { return error.message; } };
  assert.match(String(rows({ units: '.5', proceeds: ' .5' })[0]), /^0\.5 from parcel 1 \(2025-07-05\), held 12 months or less: capital loss,/);
  assert.deepEqual(rows({ units: '.5' }), rows({ units: '0.5' }));
  // Exactly 1 trillion units is worked.
  assert.match(String(rows({ units: '1000000000000', 'units-1': '1000000000000' })[0]), /^1000000000000 from parcel 1 \(2025-07-05\), held 12 months or less: capital loss,/);
  refused({ selling: '1.234' }, /^Enter the fees on the sale or swap/);
  refused({ 'acquired-2': '2025-13-01' }, /^Enter the date parcel 2 was bought, or leave it blank\.$/);
  refused({ 'acquired-2': '2025-08-01', 'units-2': '' }, /^Enter parcel 2’s units/);
  refused({ 'acquired-1': '' }, /^Enter the date at least one parcel was bought\.$/);
  refused({ units: '200' }, /^The parcels bought on or before the date of the sale or swap hold fewer units than it disposes of\.$/);
  refused({ 'acquired-1': '1999-09-21' }, /^A parcel bought on or before 21 September 1999 is outside this page/);
  // A refusal the page has no words for keeps the command's.
  assert.throws(() => result({ 'acquired-2': '2026-08-01', 'units-2': '1', 'cost-2': '1' }),
    { code: 'cgt_parcels.fact_conflict', message: 'parcel 2: it was acquired after the 2025-26 income year ended.' });
  // Bought 1 January 2022 and sold on 15 November 2025: held over 12 months, at a loss or at no gain.
  const old = { event: 'sale', 'acquired-1': '2022-01-01', 'received-units': '', losses: '', prior: '' };
  assert.deepEqual(result({ ...old, proceeds: '100' }).rows[0], ['20 from parcel 1 (2022-01-01), held over 12 months: capital loss', '$2,900.00']);
  assert.deepEqual(result({ ...old, proceeds: '3000' }).rows[0], ['20 from parcel 1 (2022-01-01), held over 12 months: capital gain', '$0.00']);
  assert.deepEqual(result({ event: 'sale', proceeds: '100' }).rows[0], ['20 from parcel 1 (2025-07-05), held 12 months or less: capital loss', '$2,900.00']);
  // Units to 6 places are worked; the discount and the net capital gain each round half up, as the page says.
  assert.equal(result({ units: '0.000001', proceeds: '1' }).rows[0][0], '0.000001 from parcel 1 (2025-07-05), held 12 months or less: capital gain');
  const odd = result({ event: 'sale', date: '2026-07-06', year: '2026-27', units: '100', proceeds: '16867.51' });
  assert.deepEqual(odd.rows.slice(-2), [['CGT discount (50%)', '$933.76'], ['Net capital gain', '$933.76']]);
  const page = readFileSync(new URL('../tools/business-calculators/crypto-cgt/index.html', import.meta.url), 'utf8');
  for (const text of ['to at most 6 decimal places', 'acquired that day at the market value of the crypto given', 'docid=CGD/TD33/NAT/ATO/00001',
    'If your records identify the units sold', 'the fees on the sale or swap join the cost base (section 110-25(3))', 'as it applies to 2026-27 and earlier',
    'received at the time of the swap (section 116-20(1)(b)); where the crypto received cannot be valued, the ATO’s guidance', 'non-fungible tokens (NFTs)', '$1,867.51 gives $933.76 and $933.76']) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(!html.includes('at the same value') && !html.includes('come off the proceeds') && !html.includes('where the one received cannot be valued'));
  assert.match(page, /cost base of the market value of the crypto given \(s 110-25\(2\)\(b\)\)/);
  assert.doesNotMatch(page, /title: "Crypto tax calculator/);
});

test('the GST corrections page agrees with the australian-accounting commands on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./gst-corrections-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at d1b4ecf /);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 88);
  assert.equal(cases.length, 408);
  const engines = { 'gst-error-correction': calculations.gstErrorCorrection, 'gst-credit-time-limit': calculations.gstCreditTimeLimit };
  let refused = 0;
  let lawNotCommand = 0;
  for (const { source, command, call, refused: code, command_result: commandSaid, ...want } of cases) {
    if (code) {
      refused += 1;
      assert.throws(() => engines[command](call), { code }, source);
      continue;
    }
    const { year, note, ...got } = engines[command](call);
    assert.ok(note.length > 0, source);
    assert.deepEqual({ period: year, ...got }, want, source);
    if (commandSaid) {
      // The command stops a debit error time limit on the due date's day of the month; from a month's last day the page
      // runs to the later month's end (Acts Interpretation Act 1901 s 2G(2)).
      lawNotCommand += 1;
      assert.equal(new Date(Date.parse(`${call.earlier_return_due}T00:00:00Z`) + 86400000).getUTCDate(), 1, source);
      assert.ok(commandSaid.debit_error_time_limit < want.debit_error_time_limit, source);
    }
  }
  assert.equal(refused, 245);
  assert.equal(lawNotCommand, 14);
});

// F2023L01284 s 6(b), read 29 November 2026: 'the earlier tax period started on or after 1 July 2012'.
test('a GST error from a period starting 1 July 2012 meets the start condition and one from the day before does not', () => {
  const failing = (start) => calculations.gstErrorCorrection({ error_kind: 'credit', earlier_period_start: start,
    earlier_return_due: '2012-08-28', lodged: '2025-12-28', current_gst_turnover: '0', net_debit_errors: '0', within_period_of_review: true,
    compliance_activity: false, commissioner_permits: false, already_corrected: false, reckless_or_intentional: false,
    credit_ceased_under_division_93: false, unrefundable_under_section_105_65: false, year: '2025-26', scope_confirmed: true }).failing_conditions;
  assert.deepEqual(failing('2012-07-01'), []);
  assert.deepEqual(failing('2012-06-30'), ['period_started_from_1_july_2012']);
});

// Acts Interpretation Act 1901 ss 36(1) item 6 and 2G(2), read 29 November 2026: a period of months 'after' a due date
// (F2023L01284 s 7 table; GST Act s 93-5(1)) starts the next day and ends immediately before the same day of the later
// month, or at that month's end where it has no such day.
const financialYear = (iso) => {
  const [y, m] = iso.split('-').map(Number);
  const first = m >= 7 ? y : y - 1;
  return `${first}-${String(first + 1).slice(2)}`;
};
const nextDay = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const gstDebit = (more) => calculations.gstErrorCorrection({ error_kind: 'debit', earlier_period_start: '2023-01-01',
  earlier_return_due: '2025-02-28', lodged: '2025-12-28', current_gst_turnover: '1500000', net_debit_errors: '4000', within_period_of_review: true,
  compliance_activity: false, commissioner_permits: false, already_corrected: false, reckless_or_intentional: false,
  credit_ceased_under_division_93: false, unrefundable_under_section_105_65: false, scope_confirmed: true,
  year: financialYear(more.lodged ?? '2025-12-28'), ...more });

test('a debit error time limit runs to the last day the Acts Interpretation Act 1901 gives and not past it', () => {
  const under = '1500000';
  const over = '20000000';
  for (const [due, turnover, last] of [['2025-02-28', under, '2026-08-31'], ['2025-02-28', over, '2026-02-28'],
    ['2024-02-28', over, '2025-02-28'], ['2024-02-29', over, '2025-02-28'], ['2025-04-30', under, '2026-10-31'],
    ['2025-01-29', under, '2026-07-29'], ['2025-01-30', under, '2026-07-30'], ['2025-01-31', under, '2026-07-31'],
    ['2025-08-28', under, '2027-02-28'], ['2025-08-29', under, '2027-02-28'], ['2025-08-30', under, '2027-02-28'],
    ['2025-08-31', under, '2027-02-28'], ['2024-10-28', under, '2026-04-28']]) {
    const call = { earlier_return_due: due, current_gst_turnover: turnover };
    const onLast = gstDebit({ ...call, lodged: last });
    assert.deepEqual([onLast.debit_error_time_limit, onLast.may_correct], [last, true], `${due} lodged ${last}`);
    assert.deepEqual(gstDebit({ ...call, lodged: nextDay(last) }).failing_conditions, ['within_time_limit'], `${due} lodged the day after ${last}`);
  }
  // 12 months after 28 February 2023 ends on 29 February 2024, a leap day.
  assert.equal(gstDebit({ earlier_return_due: '2023-02-28', current_gst_turnover: over, lodged: '2024-07-01' }).debit_error_time_limit, '2024-02-29');
});

test('an input tax credit’s 4 years run to the last day the Acts Interpretation Act 1901 gives and not past it', () => {
  const credit = (due, assessed) => calculations.gstCreditTimeLimit({ supply_value: '500', return_due: due, tax_invoice_held_from: '2024-01-01',
    return_given: '2025-10-20', assessment_date: assessed, earlier_attributable_return_given: false, section_29_10_5_election: false,
    supplier_review_ended_without_invoice: false, supplier_gst_accounted_for: 'none', special_attribution: false, section_93_10_exception: false,
    year: '2025-26', scope_confirmed: true });
  for (const [due, last] of [['2023-02-28', '2027-02-28'], ['2024-02-28', '2028-02-28'], ['2024-02-29', '2028-02-29'],
    ['2025-01-31', '2029-01-31'], ['2025-04-30', '2029-04-30'], ['2021-10-28', '2025-10-28']]) {
    const onLast = credit(due, last);
    assert.deepEqual([onLast.entitlement_ends, onLast.claimable], [last, true], `${due} assessed ${last}`);
    assert.deepEqual(credit(due, nextDay(last)).failing_conditions, ['within_4_years'], `${due} assessed the day after ${last}`);
  }
});

// The year runs 1 July to 30 June, both days included; s 7(b) sets only a last day, so a return lodged on the earlier
// return's due date is in time; the command takes a net sum up to $1,000,000,000,000 either side of nil, inclusive.
// A refusal is returned as its code, so a mutation that refuses one of these fails an assertion.
test('a GST correction takes 30 June in its year, a return lodged on the due date and a net sum of exactly $1e12', () => {
  const outcome = (run) => {
    try {
      return run();
    } catch (error) {
      return error.code;
    }
  };
  assert.equal(outcome(() => gstDebit({ lodged: '2026-06-30' }).may_correct), true);
  assert.equal(outcome(() => calculations.gstCreditTimeLimit({ supply_value: '500', return_due: '2026-05-28', tax_invoice_held_from: '2026-05-01',
    return_given: '2026-06-30', assessment_date: '2026-06-30', earlier_attributable_return_given: false, section_29_10_5_election: false,
    supplier_review_ended_without_invoice: false, supplier_gst_accounted_for: 'none', special_attribution: false, section_93_10_exception: false,
    year: '2025-26', scope_confirmed: true }).claimable), true);
  assert.equal(outcome(() => gstDebit({ lodged: '2025-02-28' }).may_correct), true);
  assert.deepEqual(outcome(() => gstDebit({ net_debit_errors: '1000000000000' }).failing_conditions), ['below_value_limit']);
  assert.equal(outcome(() => gstDebit({ net_debit_errors: '-1000000000000' }).may_correct), true);
  assert.throws(() => gstDebit({ net_debit_errors: '1000000000000.01' }), { code: 'input.signed_amount_invalid' });
});

test('the GST corrections page states the example its form works on arrival', () => {
  const html = calculatorInclude('gst-corrections');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(html);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const result = calculations.gstCorrectionsResult((name) => fields[name] ?? '', aud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
});

test('the GST corrections page refuses an unknown worksheet and shows each worksheet’s conditions', () => {
  assert.throws(() => calculations.gstCorrection('vat', {}), { message: 'Choose what to work out.' });
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const form = formDefaults(calculatorInclude('gst-corrections'));
  const result = (more) => calculations.gstCorrectionsResult((name) => ({ ...form, ...more })[name] ?? '', aud);
  const debit = result({});
  assert.deepEqual(debit.rows, [['Debit error time limit', '31 August 2026'], ['Correct in the later GST return', 'Yes'],
    ['Debit error value limit (less than)', '$12,500.00'], ['Conditions not met', 'None']]);
  assert.equal(debit.principal, 1);
  assert.equal(debit.tables.conditions.length, 8);
  const credit = result({ 'ec-kind': 'credit', 'ec-review': 'no' });
  assert.deepEqual(credit.rows, [['Correct in the later GST return', 'No'], ['Conditions not met', 'within period of review']]);
  assert.equal(credit.principal, 0);
  assert.match(credit.inputs, /^2025-26 credit error; .*lodged 28 December 2025; outside the period of review, no compliance activity notified, not corrected before, not a credit ceased under Division 93, not an amount kept under section 105-65$/);
  assert.match(result({ 'ec-review': 'yes', 'ec-compliance': 'yes', 'ec-permits': 'yes', 'ec-corrected': 'yes', 'ec-reckless': 'yes',
    'ec-division-93': 'yes', 'ec-105-65': 'yes' }).inputs, /net debit errors \$4,000\.00; within the period of review, compliance activity notified and correction permitted in writing, already corrected, reckless or intentional, a credit ceased under Division 93, an amount kept under section 105-65$/);
  assert.match(result({ 'ec-compliance': 'yes' }).inputs, /; within the period of review, compliance activity notified, not corrected before, not reckless/);
  const late = result({ worksheet: 'credit-time-limit', 'ctl-held-from': '', 'ctl-assessed': '2029-10-29' });
  assert.deepEqual(late.rows, [['Entitlement ends (4 years after the due date)', '28 October 2029'], ['Claim the credit in this return', 'No'],
    ['Tax invoice needed', 'Yes, the supply is over $75'], ['Conditions not met', 'tax invoice held; within 4 years']]);
  assert.equal(late.principal, 1);
  assert.match(late.inputs, /no tax invoice held, .*; no earlier attributable return, no section 29-10\(5\) election, supplier’s period of review not ended without a tax invoice$/);
  const credits = (more) => result({ worksheet: 'credit-time-limit', 'ctl-earlier': 'yes', 'ctl-election': 'yes', 'ctl-review-ended': 'yes', ...more }).inputs;
  assert.match(credits({ 'ctl-supplier-gst': 'full' }), /; an earlier attributable return given, a section 29-10\(5\) election, supplier’s period of review ended without a tax invoice and its GST accounted for in full$/);
  assert.match(credits({}), /its GST accounted for nil$/);
  const small = result({ worksheet: 'credit-time-limit', 'ctl-supply': '75' });
  assert.equal(small.rows[2][1], 'No, the supply is $75 or less');
  assert.match(small.inputs, /tax invoice held from 15 September 2025/);
  assert.doesNotMatch(small.note, /this command/);
});

// A refusal read as a value, so a rule broken in the engine fails an assertion and does not crash the test.
const trsRefusal = (claim) => { try { claim(); return null; } catch (e) { return e.code; } };

test('the tourist refund engine agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./tourist-refund-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at a95e9ea /);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 74);
  assert.equal(cases.length, 482);
  // Stated differences from the command, each tested: the page shows nil wine tax for wine on which wine tax was not
  // borne (the command works 29% of half its price), and refuses the $300 total as unsettled only when it decides the
  // claim, after reading the departure facts (the command refuses before, whatever else fails).
  const wineDiffers = [];
  const unsettledDiffers = [];
  let refused = 0;
  for (const { source, call, refused: code, command: _command, ...want } of cases) {
    if (code === 'tourist_refund.threshold_unsettled' && trsRefusal(() => calculations.touristRefund(call)) !== code) {
      unsettledDiffers.push(source);
      const got = trsRefusal(() => calculations.touristRefund(call)) ?? calculations.touristRefund(call);
      if (typeof got === 'string') assert.equal(got, 'tourist_refund.fact_invalid', source);
      else {
        assert.ok(got.failing_conditions.length > 1 && got.failing_conditions.includes('purchase_threshold'), source);
        assert.equal(got.amounts.total_refund, '0.00', source);
      }
      continue;
    }
    if (code) {
      refused += 1;
      assert.throws(() => calculations.touristRefund(call), { code }, source);
      continue;
    }
    const nil = want.items.map((row, i) => (call.items[i].goods === 'wine' && !call.items[i].wine_tax_borne ? { ...row, wine_tax_borne: '0' } : row));
    if (JSON.stringify(nil) !== JSON.stringify(want.items)) wineDiffers.push(source);
    const { year, ...got } = calculations.touristRefund(call);
    assert.deepEqual({ period: year, ...got }, { ...want, items: nil }, source);
  }
  assert.deepEqual(wineDiffers, ['AA test 27', 'seeded 42', 'seeded 378']);
  assert.equal(unsettledDiffers.length, 16);
  assert.equal(refused, 290);
});

// GST Regulations 2019 (F2025C01015) regs 168-5.04, 168-5.09 and 168-5.10(3), read 29 November 2026: at least $300 from
// one registered entity, exported within 60 days after acquisition, compliance at least 30 minutes (aircraft) or 60
// minutes (ship) before the scheduled departure; WET Regulations 2019 reg 25-5.03: 29% of half the GST-inclusive price.
const trsItem = (date, price, gst, goods = 'general') => ({ date, price, gst, goods, taxable_supply: true, tax_invoice: true,
  partly_consumed: false, ...(goods === 'wine' ? { wine_tax_borne: true, wine_tax_refunded_or_credited: false } : {}) });
const trsClaim = (items, overrides = {}) => calculations.touristRefund({ departure_date: '2026-03-20', departing_by: 'aircraft',
  crew_or_in_charge_in_employment: false, trs_port: true, accompanied_baggage: true, minutes_before_departure: 45,
  verification_complied: true, acquired_by_traveller: true, supplier_registered: true, items, year: '2025-26',
  scope_confirmed: true, ...overrides });

test('the tourist refund threshold is $300 from one supplier: $299.99 fails and $300.00 qualifies', () => {
  assert.equal(trsRefusal(() => trsClaim([trsItem('2026-03-10', '300.00', '27.27')])), null);
  assert.deepEqual(trsClaim([trsItem('2026-03-10', '150.00', '13.64'), trsItem('2026-03-11', '149.99', '13.64')]).failing_conditions,
    ['purchase_threshold']);
  assert.equal(trsClaim([trsItem('2026-03-10', '150.00', '13.64'), trsItem('2026-03-11', '150.00', '13.64')]).amounts.gst_refund, '27.28');
});

test('goods qualify when exported 60 days after acquisition and not 61', () => {
  assert.equal(trsRefusal(() => trsClaim([trsItem('2026-01-19', '330.00', '30.00')])), null);
  assert.deepEqual(trsClaim([trsItem('2026-01-19', '330.00', '30.00')]).failing_conditions, []);
  assert.deepEqual(trsClaim([trsItem('2026-01-18', '330.00', '30.00'), trsItem('2026-03-10', '330.00', '30.00')]).items[0]
    .failing_conditions, ['within_60_days']);
  assert.throws(() => trsClaim([trsItem('2026-01-18', '200.00', '18.18'), trsItem('2026-03-10', '100.00', '9.09')]),
    { code: 'tourist_refund.threshold_unsettled' });
});

test('the claim is made at least 30 minutes before a flight and 60 before a ship', () => {
  const failing = (by, minutes) => trsClaim([trsItem('2026-03-10', '330.00', '30.00')], { departing_by: by,
    minutes_before_departure: minutes }).failing_conditions;
  assert.deepEqual([failing('aircraft', 30), failing('aircraft', 29), failing('ship', 60), failing('ship', 59)],
    [[], ['presented_in_time'], [], ['presented_in_time']]);
});

test('wine refunds 29% of half its GST-inclusive price, and departures start on 1 November 2025', () => {
  const r = trsClaim([trsItem('2026-03-10', '330.00', '30.00'), trsItem('2026-03-10', '100.00', '9.09', 'wine')]);
  assert.deepEqual(r.amounts, { qualifying_price: '430.00', gst_refund: '39.09', wine_tax_refund: '14.50', total_refund: '53.59' });
  assert.equal(r.items[1].wine_tax_borne, '14.5000');
  assert.equal(trsRefusal(() => trsClaim([trsItem('2025-10-01', '330.00', '30.00')], { departure_date: '2025-11-01' })), null);
  assert.equal(trsClaim([trsItem('2025-10-01', '330.00', '30.00')], { departure_date: '2025-11-01' }).eligible, true);
  assert.throws(() => trsClaim([trsItem('2025-10-01', '330.00', '30.00')], { departure_date: '2025-10-31' }),
    { code: 'tourist_refund.departure_not_covered' });
});

// The command reads an item amount only from a decimal string of at most 32 characters.
test('a tourist refund item amount longer than 32 characters is refused', () => {
  assert.throws(() => trsClaim([trsItem('2026-03-10', `330.00${' '.repeat(27)}`, '30.00')]), { code: 'input.amount_invalid' });
  assert.equal(trsClaim([trsItem('2026-03-10', `330.00${' '.repeat(26)}`, '30.00')]).eligible, true);
});

test('the 32-character limit on a tourist refund item amount counts UTF-8 bytes, as the command does', () => {
  assert.throws(() => trsClaim([trsItem('2026-03-10', `330.00${'\u00a0'.repeat(14)}`, '30.00')]), { code: 'input.amount_invalid' });
  assert.equal(trsClaim([trsItem('2026-03-10', `330.00${'\u00a0'.repeat(13)}`, '30.00')]).eligible, true);
});

test('the tourist refund page states the example its form works on arrival', () => {
  const html = calculatorInclude('tourist-refund');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const fields = formDefaults(html);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const result = calculations.touristRefundResult((name) => fields[name] ?? '', aud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.deepEqual(result.rows[0], ['Total refund', '$53.59']);
  assert.deepEqual(result.tables.items, [['Item 1', 'Yes', 'None', '$0.00'], ['Item 2', 'Yes', 'None', '$14.50']]);
  assert.equal(result.tables.conditions.length, 8);
  assert.ok(result.tables.conditions.every(([, met]) => met === 'Met'));
});

test('the tourist refund page leaves out an empty item row and shows each failing condition', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const form = formDefaults(calculatorInclude('tourist-refund'));
  const result = (more) => calculations.touristRefundResult((name) => ({ ...form, ...more })[name] ?? '', aud);
  const general = result({ 'goods-2': '', crew: 'yes', 'consumed-1': 'yes' });
  assert.equal(general.inputs.includes('item 2'), false);
  assert.deepEqual(general.rows.at(-1), ['Conditions not met', 'not crew or in charge; purchase threshold']);
  assert.deepEqual(general.tables.items, [['Item 1', 'No', 'not partly consumed', '$0.00']]);
  assert.deepEqual(general.tables.conditions.map(([, met]) => met), ['Met', 'Met', 'Not met', 'Met', 'Met', 'Met', 'Met', 'Not met']);
  const third = calculations.touristRefundFormInput((name) => ({ ...form, 'goods-3': 'other_alcohol', 'date-3': '2026-03-11', 'price-3': '50.00',
    'gst-3': '4.54', 'taxable-3': 'yes', 'invoice-3': 'yes', 'consumed-3': 'no' })[name] ?? '');
  assert.deepEqual(third.items[2], { date: '2026-03-11', price: '50.00', gst: '4.54', goods: 'other_alcohol', taxable_supply: true, tax_invoice: true,
    partly_consumed: false });
  assert.equal(calculations.touristRefundFormInput((name) => ({ ...form, minutes: '4.5' })[name] ?? '').minutes_before_departure, '4.5');
  assert.throws(() => result({ minutes: '' }), { code: 'tourist_refund.fact_invalid' });
});

test('the tourist refund page shows nil wine tax for wine on which wine tax was not borne, as a stated difference', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const form = formDefaults(calculatorInclude('tourist-refund'));
  const page = calculations.touristRefundResult((name) => ({ ...form, 'borne-2': 'no' })[name] ?? '', aud);
  assert.deepEqual(page.tables.items[1], ['Item 2', 'No', 'goods kind', '$0.00']);
  assert.deepEqual(page.rows[0], ['Total refund', '$30.00']);
  const wine = trsItem('2026-03-10', '100.00', '9.09', 'wine');
  assert.equal(trsClaim([trsItem('2026-03-10', '330.00', '30.00'), { ...wine, wine_tax_borne: false }]).items[1].wine_tax_borne, '0');
  assert.equal(trsClaim([trsItem('2026-03-10', '330.00', '30.00'), wine]).items[1].wine_tax_borne, '14.5000');
});

// GST Regulations reg 168-5.06: crew fail the claim whatever the $300 reading, so late items alone are not refused.
test('crew with only late items fail the crew condition; a claim otherwise met with only late items is refused as unsettled', () => {
  const late = [trsItem('2026-01-18', '330.00', '30.00')];
  const crew = trsClaim(late, { crew_or_in_charge_in_employment: true });
  assert.deepEqual(crew.failing_conditions, ['not_crew_or_in_charge', 'purchase_threshold']);
  assert.equal(crew.amounts.total_refund, '0.00');
  assert.equal(trsRefusal(() => trsClaim(late)), 'tourist_refund.threshold_unsettled');
  assert.equal(trsRefusal(() => trsClaim(late, { departing_by: 'train' })), 'tourist_refund.fact_invalid');
});

test('the tourist refund form takes the financial year from the departure day', () => {
  const form = formDefaults(calculatorInclude('tourist-refund'));
  const year = (departure) => calculations.touristRefundFormInput((name) => ({ ...form, departure })[name] ?? '').year;
  assert.deepEqual([year('2026-06-30'), year('2026-07-01'), year('2099-12-31'), year('')], ['2025-26', '2026-27', '2099-00', '2025-26']);
  assert.equal(Object.hasOwn(form, 'year'), false);
  const blank = calculations.touristRefundFormInput((name) => ({ ...form, departure: '' })[name] ?? '');
  assert.throws(() => calculations.touristRefund(blank), { code: 'input.date_invalid' });
});

// The AASB 15 deferred revenue and AASB 136 impairment test pages: each port against the australian-accounting
// command's recorded answers (main at 709311b), every refusal code included.
for (const [command, port, tests, all, refusals] of [['deferred-revenue', 'deferredRevenue', 82, 485, 362],
  ['impairment-test', 'impairmentTest', 58, 466, 380]]) {
  test(`the ${command} engine agrees with the australian-accounting command on every differential case`, () => {
    const { engine, cases } = JSON.parse(readFileSync(new URL(`./${command}-engine-differential.json`, import.meta.url), 'utf8'));
    assert.match(engine, /at 709311b0ebc76ebd67d61c8f991fd85b645ff2ca /);
    assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, tests);
    assert.equal(cases.length, all);
    let refused = 0;
    for (const { source, call, refused: code, command: _command, ...want } of cases) {
      if (code) {
        refused += 1;
        assert.throws(() => calculations[port](call), { code }, source);
        continue;
      }
      const { year, ...got } = calculations[port](call);
      assert.deepEqual({ period: year, ...got }, want, source);
    }
    assert.equal(refused, refusals);
  });
}

test('the deferred revenue and impairment test pages open on their worked examples', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  for (const [page, result] of [['deferred-revenue', calculations.deferredRevenueResult], ['impairment-test', calculations.impairmentTestResult]]) {
    const html = calculatorInclude(page);
    const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" %\}/);
    const fields = formDefaults(html);
    const r = result((name) => fields[name] ?? '', aud);
    assert.deepEqual([r.inputs, r.rows.map((row) => row.join('|')).join(';'), String(r.principal)], example.slice(1), page);
  }
});

// Each refusal code of the 2 AASB pages by name, at the boundary it guards, from each page's opening case.
const refusalOf = (engine, call) => { try { engine(call); return null; } catch (e) { return e.code; } };
const revenueBase = () => structuredClone(shownCases['deferred-revenue'].rows[0].call[0]);
const impairmentBase = () => structuredClone(shownCases['impairment-test'].rows[0].call[0]);
const monthlyRevenue = (more) => ({ ...revenueBase(), pattern: 'monthly', ...more });
const milestoneRevenue = (milestones) => ({ ...revenueBase(), pattern: 'milestones', milestones });
const { end: _end, ...revenueWithoutEnd } = revenueBase();

test('deferred revenue names the malformed milestone or payment, asking a milestone for its label too', () => {
  assert.throws(() => calculations.deferredRevenue(milestoneRevenue([{ date: 'x', amount: '1.00' }])), { code: 'deferred_revenue.milestones_invalid',
    message: 'milestone 1: needs a label, a YYYY-MM-DD date and an amount above 0, at most 2 dp, and nothing else.' });
  assert.throws(() => calculations.deferredRevenue({ ...revenueBase(), billed: [{ date: 'x', amount: '1.00' }] }), { code: 'deferred_revenue.consideration_invalid',
    message: 'billed 1: needs a YYYY-MM-DD date and an amount above 0, at most 2 dp, and nothing else.' });
});
const { assets: _assets, ...impairmentWithoutAssets } = impairmentBase();

for (const [code, call] of [
  ['scope.not_confirmed', { ...revenueBase(), scope_confirmed: false }],
  ['period.unsupported', { ...revenueBase(), year: '2019-20' }],
  ['input.flag_invalid', { ...revenueBase(), variable_consideration: 'no' }],
  ['input.missing_field', revenueWithoutEnd],
  ['input.field_unknown', { ...revenueBase(), extra: true }],
  ['deferred_revenue.variable_consideration', { ...revenueBase(), variable_consideration: true }],
  ['deferred_revenue.financing_component', { ...revenueBase(), significant_financing_component: true }],
  ['deferred_revenue.estimate_changed', { ...revenueBase(), estimate_changed: true }],
  ['input.amount_invalid', { ...revenueBase(), contract_amount: '12000.001' }],
  ['deferred_revenue.amount_invalid', { ...revenueBase(), contract_amount: '0', billed: [], received: [] }],
  ['input.date_invalid', { ...revenueBase(), start: '2025-02-30' }],
  ['deferred_revenue.dates_invalid', { ...revenueBase(), end: '2025-06-30' }],
  ['deferred_revenue.dates_invalid', { ...revenueBase(), start: '2026-07-01', end: '2026-12-31' }],
  ['deferred_revenue.dates_invalid', monthlyRevenue({ end: '2035-07-31' })],
  ['deferred_revenue.pattern_invalid', { ...revenueBase(), pattern: 'weekly' }],
  ['deferred_revenue.pattern_invalid', { ...revenueBase(), pattern: 'milestones' }],
  ['deferred_revenue.pattern_invalid', { ...revenueBase(), milestones: [{ label: 'All', date: '2026-06-30', amount: '12000.00' }] }],
  ['deferred_revenue.month_boundary', monthlyRevenue({ start: '2025-07-02' })],
  ['deferred_revenue.month_boundary', monthlyRevenue({ end: '2026-06-29' })],
  ['deferred_revenue.milestones_invalid', milestoneRevenue([{ label: 'Half', date: '2026-01-01', amount: '6000.00' }])],
  ['deferred_revenue.milestones_invalid', milestoneRevenue([{ label: 'All', date: '2026-07-01', amount: '12000.00' }])],
  ['deferred_revenue.period_ends_invalid', { ...revenueBase(), period_ends: ['2025-12-31', '2025-09-30'] }],
  ['deferred_revenue.period_ends_invalid', { ...revenueBase(), period_ends: ['2025-09-30', '2025-09-30'] }],
  ['input.decimal_unreadable', { ...revenueBase(), contract_amount: 'abc' }],
  ['input.decimal_too_long', { ...revenueBase(), contract_amount: '1'.repeat(8193) }],
  ['input.not_object', null],
  ['deferred_revenue.consideration_invalid', { ...revenueBase(), billed: [{ date: '2025-07-01', amount: '12000.01' }] }],
  ['deferred_revenue.consideration_invalid', { ...revenueBase(), received: [{ date: '2025-07-01', amount: '6000.00' }, { date: '2025-08-01', amount: '6000.01' }] }],
  // An entry that is not an object: nil, or a list.
  ['deferred_revenue.consideration_invalid', { ...revenueBase(), billed: [null] }],
  ['deferred_revenue.consideration_invalid', { ...revenueBase(), received: [['2025-07-01', '6000.00']] }],
]) {
  test(`the deferred revenue page refuses ${code}: ${JSON.stringify(call).slice(0, 80)}`, () => {
    assert.equal(refusalOf(calculations.deferredRevenue, call), code);
  });
}

for (const [code, call] of [
  ['scope.not_confirmed', { ...impairmentBase(), scope_confirmed: false }],
  ['period.unsupported', { ...impairmentBase(), year: '2027-28' }],
  ['input.flag_invalid', { ...impairmentBase(), revalued: 'no' }],
  ['input.missing_field', impairmentWithoutAssets],
  ['input.field_unknown', { ...impairmentBase(), extra: true }],
  ['impairment_test.revalued', { ...impairmentBase(), revalued: true }],
  ['impairment_test.non_controlling_interest', { ...impairmentBase(), non_controlling_interest: true }],
  ['impairment_test.cash_flows_invalid', { ...impairmentBase(), cash_flows: [] }],
  ['impairment_test.cash_flows_invalid', { ...impairmentBase(), cash_flows: Array(51).fill('1') }],
  ['input.signed_amount_invalid', { ...impairmentBase(), terminal_value: '1.001' }],
  ['input.amount_invalid', { ...impairmentBase(), fair_value_less_costs_of_disposal: '-1' }],
  ['input.decimal_unreadable', { ...impairmentBase(), discount_rate: '' }],
  ['impairment_test.rate_invalid', { ...impairmentBase(), discount_rate: '0' }],
  ['impairment_test.rate_invalid', { ...impairmentBase(), discount_rate: '1.000001' }],
  ['impairment_test.rate_invalid', { ...impairmentBase(), discount_rate: '0.1234567' }],
  ['impairment_test.asset_invalid', { ...impairmentBase(), assets: [impairmentBase().assets[0]] }],
  ['impairment_test.asset_invalid', { ...impairmentBase(), assets: [impairmentBase().assets[0], impairmentBase().assets[0], impairmentBase().assets[1]] }],
  ['impairment_test.asset_invalid', { ...impairmentBase(), assets: [{ ...impairmentBase().assets[0], floor: '10' }, impairmentBase().assets[1]] }],
  ['impairment_test.asset_invalid', { ...impairmentBase(), assets: [] }],
  ['input.decimal_too_long', { ...impairmentBase(), discount_rate: '1'.repeat(8193) }],
  ['input.not_object', null],
]) {
  test(`the impairment test page refuses ${code}: ${JSON.stringify(call).slice(0, 80)}`, () => {
    assert.equal(refusalOf(calculations.impairmentTest, call), code);
  });
}

// The engine prints Python's negative zero ('-0.00') for a tiny negative sum and for a fair value of '-0'; the page does too.
test('the impairment test page keeps the negative zero the engine prints', () => {
  const one = { ...impairmentBase(), cash_flows: ['0', '-0.01'], discount_rate: '1', assets: [{ label: 'A', carrying_amount: '100.00', goodwill: false }] };
  delete one.fair_value_less_costs_of_disposal;
  const a = calculations.impairmentTest(one).amounts;
  assert.deepEqual([a.value_in_use, a.recoverable_amount], ['-0.00', '-0.00']);
  const b = calculations.impairmentTest({ ...one, cash_flows: ['0'], fair_value_less_costs_of_disposal: '-0' }).amounts;
  assert.deepEqual([b.value_in_use, b.fair_value_less_costs_of_disposal, b.recoverable_amount], ['0.00', '-0.00', '0.00']);
});

test('the impairment test page keeps the negative zero of a carrying amount, as the engine prints it', () => {
  const { fair_value_less_costs_of_disposal: _fair, ...base } = impairmentBase();
  const rows = (assets) => calculations.impairmentTest({ ...base, cash_flows: ['100'], discount_rate: '0.1', assets }).assets
    .map((a) => [a.carrying_amount, a.impairment_loss, a.carrying_amount_after]);
  const asset = (label, carrying_amount, goodwill) => ({ label, carrying_amount, goodwill });
  assert.deepEqual(rows([asset('A', '-0', false), asset('B', '10', false)]), [['-0.00', '0.00', '-0.00'], ['10.00', '0.00', '10.00']]);
  assert.deepEqual(rows([asset('G', '-0.00', true), asset('B', '200', false)]), [['-0.00', '-0.00', '0.00'], ['200.00', '109.09', '90.91']]);
  assert.deepEqual(rows([asset('G', '-0', true), asset('B', '10', false)]), [['-0.00', '-0.00', '0.00'], ['10.00', '0.00', '10.00']]);
});

test('the impairment test page cites paragraph 108 for a unit and words Appendix C as C4 and C6 do', () => {
  const html = calculatorInclude('impairment-test');
  assert.match(html, /recognised as a liability only if another Standard requires it \(paragraph 108;/);
  assert.match(html, /104, 105, 108 and A21/);
  assert.match(html, /grossed up where the non-controlling interest is measured at its proportionate share, and allocates between the parent and that interest/);
  assert.doesNotMatch(html, /Appendix C grosses up/);
});

test('the AASB pages accept the boundaries their refusals guard', () => {
  assert.equal(refusalOf(calculations.deferredRevenue, monthlyRevenue({ end: '2035-06-30', period_ends: ['2035-06-30'] })), null);
  assert.equal(calculations.deferredRevenue({ ...revenueBase(), billed: [{ date: '2025-07-01', amount: '12000.00' }] }).amounts.receivable, '0.00');
  assert.equal(refusalOf(calculations.impairmentTest, { ...impairmentBase(), discount_rate: '1' }), null);
  assert.equal(calculations.impairmentTest({ ...impairmentBase(), discount_rate: '1' }).amounts.recoverable_amount, '700.00');
  assert.equal(calculations.impairmentTest({ ...impairmentBase(), discount_rate: '0.000001' }).amounts.value_in_use, '100.00');
  // AASB 136 para 104(b): a $100 loss over 3 equal assets rounds cumulatively, so the cents add up to the loss.
  const three = calculations.impairmentTest({ ...impairmentBase(), cash_flows: ['230'], discount_rate: '0.15', fair_value_less_costs_of_disposal: '200',
    assets: ['X', 'Y', 'Z'].map((label) => ({ label, carrying_amount: '100', goodwill: false })) });
  assert.deepEqual(three.assets.map((a) => a.impairment_loss), ['33.33', '33.34', '33.33']);
});

test('the AASB page forms leave out blank rows, take milestones only with that pattern and refuse a blank rate', () => {
  const revenueForm = formDefaults(calculatorInclude('deferred-revenue'));
  const revenue = (more) => calculations.deferredRevenueFormInput((name) => ({ ...revenueForm, ...more })[name] ?? '');
  assert.deepEqual(revenue({ 'period-end-2': '' }).period_ends, ['2025-09-30', '2026-03-31']);
  assert.deepEqual(revenue({ 'billed-date-1': '' }).billed, []);
  assert.equal(revenue({ 'milestone-date-1': '2026-06-30', 'milestone-label-1': 'All', 'milestone-amount-1': '12000.00' }).milestones, undefined);
  assert.deepEqual(revenue({ pattern: 'milestones', 'milestone-date-1': '2026-06-30', 'milestone-label-1': 'All', 'milestone-amount-1': '12000.00' })
    .milestones, [{ label: 'All', date: '2026-06-30', amount: '12000.00' }]);
  const impairmentForm = formDefaults(calculatorInclude('impairment-test'));
  const impairment = (more) => calculations.impairmentTestFormInput((name) => ({ ...impairmentForm, ...more })[name] ?? '');
  assert.deepEqual(impairment({ 'label-3': '' }).assets.map((a) => a.label), ['Goodwill', 'Plant']);
  assert.deepEqual([impairment({ fair: '' }).fair_value_less_costs_of_disposal, impairment({ terminal: '50' }).terminal_value], [undefined, '50']);
  assert.equal(impairment({ rate: '9.25' }).discount_rate, '0.0925');
  assert.throws(() => calculations.impairmentTestResult((name) => ({ ...impairmentForm, rate: '' })[name] ?? '', audText),
    { code: 'input.decimal_unreadable' });
});

// The consolidation eliminations page's rows: AASB 10 paras B86 to B96 and AASB 3 paras 19 and 32, ported from the
// australian-accounting `consolidation-eliminations` command (main at 709311b).
Object.assign(FORM_CALLS, { consolidationAmounts: (f) => [calculations.consolidationFormInput((name) => f[name] ?? '')] });

// A refusal read as a value, so a rule broken in the engine fails an assertion and does not crash the test.
const consolRefusal = (call) => { try { calculations.consolidationEliminations(call); return null; } catch (e) { return e.code; } };

test('the consolidation eliminations engine agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./consolidation-eliminations-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at 709311b/);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 59);
  const codes = new Set();
  for (const { source, call, refused, message, command: _command, ...want } of cases) {
    if (refused) {
      codes.add(refused);
      assert.equal(consolRefusal(call), refused, source);
      // The command's own refusals carry its words; the shared input and scope checks are the site's.
      if (refused.startsWith('consolidation_eliminations.')) assert.throws(() => calculations.consolidationEliminations(call), { message }, source);
      continue;
    }
    assert.deepEqual(calculations.consolidationEliminations(call), want, source);
  }
  for (const code of ['acquired_in_period', 'fair_value_adjustments', 'previously_held_interest', 'ownership_changed', 'intra_group_dividends',
    'tax_rate_invalid', 'item_invalid', 'account_invalid', 'unbalanced', 'ownership_invalid', 'nci_invalid', 'bargain_purchase', 'exceeds_line',
    'investment_not_eliminated', 'entity_unknown', 'class_conflict']) assert.ok(codes.has(`consolidation_eliminations.${code}`), code);
});

// The case the form opens on, edited: AA's C1.
const consolCall = (f = () => {}) => {
  const v = structuredClone(shownCases['consolidation-eliminations'].rows[0].call[0]);
  f(v);
  return v;
};

test('consolidation eliminations: goodwill and the non-controlling interest follow AASB 3 paras 19 and 32', () => {
  const r = calculations.consolidationEliminations(consolCall());
  assert.equal(r.journals.length, 5);
  assert.deepEqual(r.journals[0].lines.map((l) => [l.account, l.debit, l.credit]), [['Share capital', '60000.00', '0.00'],
    ['Retained earnings', '20000.00', '0.00'], ['Investment in S Ltd', '0.00', '80000.00'], ['Goodwill', '20000.00', '0.00'],
    ['Non-controlling interests', '0.00', '20000.00']]);
  for (const j of r.journals) {
    const total = (side) => j.lines.reduce((t, l) => t + Number(l[side]) * 100, 0);
    assert.equal(total('debit'), total('credit'), j.journal);
  }
  assert.equal(r.lines.find((l) => l.account === 'Deferred tax asset').consolidated, '1500.00');
  // Ownership at its bounds: 6 places, above 0 and at most 1.
  assert.equal(consolRefusal(consolCall((v) => { v.subsidiaries[0].ownership = '0.000001'; })), null);
  assert.equal(consolRefusal(consolCall((v) => { v.subsidiaries[0].ownership = '0.0000001'; })), 'consolidation_eliminations.ownership_invalid');
  assert.equal(consolRefusal(consolCall((v) => { v.subsidiaries[0].ownership = '0'; })), 'consolidation_eliminations.ownership_invalid');
  assert.equal(consolRefusal(consolCall((v) => { v.subsidiaries[0].ownership = '1'; })), 'consolidation_eliminations.nci_invalid');
  // The tax rate from 0 up to but not including 1.
  assert.equal(consolRefusal(consolCall((v) => { v.tax_rate = '0.999999'; })), null);
  assert.equal(consolRefusal(consolCall((v) => { v.tax_rate = '1'; })), 'consolidation_eliminations.tax_rate_invalid');
  assert.equal(consolRefusal(consolCall((v) => { v.tax_rate = 0.3; })), 'consolidation_eliminations.tax_rate_invalid');
  // A negative rate is refused; negative nil is nil.
  assert.equal(consolRefusal(consolCall((v) => { v.tax_rate = '-0.000001'; })), 'consolidation_eliminations.tax_rate_invalid');
  assert.equal(consolRefusal(consolCall((v) => { v.tax_rate = '-0'; })), null);
});

test('consolidation eliminations sums 2 and 3 subsidiaries as the command does', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./consolidation-eliminations-engine-differential.json', import.meta.url), 'utf8'));
  const groups = cases.filter((c) => c.call.subsidiaries?.length > 1);
  assert.deepEqual(groups.map((c) => [c.call.subsidiaries.length, c.amounts?.goodwill ?? c.refused]), [[2, '30000.00'], [2, '30000.00'], [3, '30000.00'],
    [2, 'consolidation_eliminations.investment_not_eliminated']]);
  // S Ltd's $20,000 and T Ltd's $10,000 of goodwill, with T Ltd's NCI bearing none of S Ltd's sale to it.
  const r = calculations.consolidationEliminations(groups[1].call);
  assert.equal(r.amounts.goodwill, '30000.00');
  assert.equal(r.amounts.profit_attributable_to_non_controlling_interests, '8820.00');
  assert.equal(r.lines.find((l) => l.account === 'Investments in subsidiaries').consolidated, '0.00');
});

test('consolidation eliminations keeps the command’s decimal signs, places and labels', () => {
  // Whole-dollar lines combine without places; an elimination posts cents.
  const r = calculations.consolidationEliminations(consolCall((v) => { v.subsidiaries[0].lines[2].amount = '80000'; }));
  assert.deepEqual(r.lines.find((l) => l.account === 'Plant'), { account: 'Plant', class: 'asset', combined: '80000', eliminations: '0', consolidated: '80000' });
  // A negative nil line stays a balanced line; negation of nil is positive.
  assert.equal(consolRefusal(consolCall((v) => { v.parent.lines.push({ account: 'Suspense', class: 'asset', amount: '-0.00' }); })), null);
  // Labels: Rust trims its White_Space (U+0085 included, U+FEFF not) and counts characters, not UTF-16 units.
  assert.equal(consolRefusal(consolCall((v) => { v.parent.name = '\u0085'; })), 'consolidation_eliminations.item_invalid');
  assert.equal(consolRefusal(consolCall((v) => { v.parent.name = '\ufeff'; v.intra_group_balances[0].receivable.entity = '\ufeff';
    v.intra_group_transactions[0].expense.entity = '\ufeff'; v.unrealised_profits[0].buyer = '\ufeff'; })), null);
  assert.equal(consolRefusal(consolCall((v) => { v.subsidiaries[0].lines[0].account = '\u{1f600}'.repeat(200); })), null);
  assert.equal(consolRefusal(consolCall((v) => { v.subsidiaries[0].lines[0].account = 'x'.repeat(201); })), 'consolidation_eliminations.item_invalid');
});

test('consolidation eliminations reads the page’s text areas and lists each journal line', () => {
  const html = calculatorInclude('consolidation-eliminations');
  const fields = formDefaults(html);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const r = calculations.consolidationResult((name) => fields[name] ?? '', aud);
  assert.equal(r.rows[0][1], '$40,500.00');
  assert.deepEqual(r.tables.journals[0], ['S Ltd: investment and equity at acquisition', 'Share capital', '$60,000.00', '$0.00']);
  assert.equal(r.tables.journals[1][0], '');
  assert.deepEqual(r.tables.lines[0], ['Cash', 'asset', '$79,000.00', '$0.00', '$79,000.00']);
  // A line with too few cells reaches the command, which refuses it by its place.
  assert.throws(() => calculations.consolidationResult((name) => (name === 'parent-lines' ? 'Cash | asset' : fields[name] ?? ''), aud),
    { code: 'consolidation_eliminations.item_invalid', message: 'P Ltd line 1: must be a decimal string, at most 2 dp and 1e12 either side of nil.' });
  assert.match(calculations.consolidationInputsText(consolCall((v) => { v.subsidiaries[0].ownership = '0.3333'; }), aud), / holds 33\.33% of S Ltd/);
  // One of each reads in the singular; none or more in the plural.
  assert.match(calculations.consolidationInputsText(consolCall((v) => { v.intra_group_balances = []; v.unrealised_profits.push(v.unrealised_profits[0]); }), aud),
    /; 0 intra-group balances, 1 intra-group transaction, 2 unrealised profits at /);
});

test('consolidation eliminations: an equity account the subsidiary did not have at acquisition is wholly post-acquisition', () => {
  const r = calculations.consolidationEliminations(consolCall((v) => {
    v.subsidiaries[0].lines.push({ account: 'Reserves', class: 'equity', amount: '5000.00' }, { account: 'Land', class: 'asset', amount: '5000.00' });
  }));
  assert.deepEqual(r.journals[1].lines.map((l) => [l.account, l.debit, l.credit]),
    [['Retained earnings', '2000.00', '0.00'], ['Reserves', '1000.00', '0.00'], ['Non-controlling interests', '0.00', '3000.00']]);
});

test('the consolidation eliminations page states what its inputs assume and what it leaves out', () => {
  const html = calculatorInclude('consolidation-eliminations');
  for (const words of ['AASB 112 <em>Income Taxes</em> paragraphs 11, 24 and 47', 'at fair value, or at its proportionate share',
    'members of an Australian tax consolidated group leaves no temporary difference: enter 0', 'the buyer’s rate, not the seller’s',
    'only to the extent that taxable profit is probable', 'one rate serves every unrealised profit', 'unrealised profit in opening inventory',
    'goodwill impairment under AASB 136', 'intra-group losses that may indicate impairment', 'uniform accounting policies or a common reporting date',
    'other comprehensive income']) assert.ok(html.includes(words), words);
  const hub = readFileSync(new URL('../tools/business-calculators/index.html', import.meta.url), 'utf8');
  assert.match(hub, /consolidation-eliminations\/">Consolidation eliminations calculator<\/a> Accounting consolidation under AASB 10, not tax consolidation: a parent’s and a subsidiary’s/);
});

// Each malformed amount is refused with its code: a number for a decimal string, NaN, Infinity, too many places or too large.
test('thin capitalisation refuses a number, NaN, Infinity or an amount out of range wherever an amount is read', () => {
  const group = (negatives) => tcBase('group_ratio', [tcLine('Loan', '6000000.00')], { interest_and_equivalent_income: '0.00',
    taxable_income: '0.00', division_40_43_deductions: '0.00', gr_group_net_third_party_interest_expense: '1.00', gr_group_net_profit: '10.00',
    gr_group_adjusted_net_third_party_interest_expense: '1.00', gr_group_depreciation_and_amortisation: '1.00', gr_group_negative_member_ebitda: negatives });
  const carried = (entry) => tcFixed({ excess_tax_ebitda_amount: undefined, frt_disallowed_amounts: [entry] });
  for (const [call, code] of [
    [tcFixed({ associate_inclusive_debt_deductions: 5000000 }), 'input.amount_invalid'],
    [tcFixed({ associate_inclusive_debt_deductions: 'NaN' }), 'input.amount_invalid'],
    [tcFixed({ taxable_income: 0 }), 'input.signed_amount_invalid'],
    [tcFixed({ taxable_income: 'NaN' }), 'input.signed_amount_invalid'],
    ...[['NaN'], [-1], ['-1000000000000.01'], ['-1.001']].map((v) => [group(v), 'thin_capitalisation.fact_invalid']),
    [carried(null), 'thin_capitalisation.carry_forward_invalid'],
    [carried({ year: 2024, amount: '1.00', available: true }), 'thin_capitalisation.carry_forward_invalid'],
    ...['NaN', 'Infinity'].map((amount) => [tcBase('fixed_ratio', [tcLine('Loan', amount)]), 'thin_capitalisation.debt_deductions_invalid']),
  ]) assert.equal(tcRefusal(JSON.parse(JSON.stringify(call))), code, code);
});

// ITAA 1997 ss 820-56(3) and 820-58: an amount made nil is skipped, and the special deduction goes to the next available year.
test('thin capitalisation applies the special deduction past an earlier amount that is no longer available', () => {
  const r = calculations.thinCapitalisation(JSON.parse(JSON.stringify(tcFixed({ year: '2026-27', associate_inclusive_debt_deductions: '3000000.00', interest_and_equivalent_income: '0.00',
    debt_deductions: [tcLine('Interest', '3000000.00')], taxable_income: '12000000.00', division_40_43_deductions: '0.00', excess_tax_ebitda_amount: undefined,
    frt_disallowed_amounts: [{ year: '2023-24', amount: '1000000.00', available: false }, { year: '2024-25', amount: '500000.00', available: true }] }))));
  assert.equal(r.amounts.special_deduction, '500000.00');
  assert.deepEqual(r.frt_disallowed_amounts.map((c) => [c.year, c.applied, c.remaining]), [['2023-24', '0.00', '1000000.00'], ['2024-25', '500000.00', '0.00']]);
});

test('the food retailer methods engine agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./gst-food-retailer-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at 709311b /);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 114);
  assert.equal(cases.length, 638);
  const refusedCodes = new Set();
  for (const { source, call, refused: code, message, command: _command, ...want } of cases) {
    if (code) {
      refusedCodes.add(code);
      // Messages match the command's but for 2 stated differences: the page ends the 3 sample messages with a full stop (a
      // refused case's 'Refused:' line drops the last character), and an unreadable decimal or unsupported year takes the
      // message of the site's shared reader (assets/aa-command.mjs), so those 2 codes are compared by code alone.
      const shared = code === 'input.decimal_unreadable' || code === 'period.unsupported';
      const sampleStop = code === 'gst_food_retailer_sam.sample_invalid' && /^\w+: /.test(message) ? '.' : '';
      assert.throws(() => calculations.gstFoodRetailer(call), shared ? { code } : { code, message: message + sampleStop }, source);
      continue;
    }
    const { year, amounts, rates } = calculations.gstFoodRetailer(call);
    assert.deepEqual({ period: year, amounts, rates }, want, source);
  }
  // Every refusal the command gives, each reproduced from one of its own recorded cases.
  assert.deepEqual([...refusedCodes].sort(), ['amount_exceeds_total', 'components_unbalanced', 'first_period_sample_required', 'method_invalid',
    'method_not_in_force', 'new_business_unsettled', 'not_eligible', 'retailer_type_invalid', 'sample_invalid', 'stock_role_invalid',
    'tax_period_invalid', 'tax_period_spans_halves', 'total_nil'].map((c) => `gst_food_retailer_sam.${c}`).concat(['input.amount_invalid',
    'input.count_invalid', 'input.date_invalid', 'input.decimal_unreadable', 'input.field_unknown', 'input.flag_invalid', 'input.missing_field',
    'input.not_object', 'period.unsupported', 'scope.not_confirmed']).sort());
});

// F2017L01274 ss 4(1)(b), 5(1) and 6(4), F2025L01055 s 6(d) and F2026L01275 s 7, read 30 November 2026: SAM or GST turnover of
// $2 million or less, the hot bread shop norms (50% of sales, 75% of purchases), the 4-week sample within 1 June to 31 July
// and one-eleventh of the purchases left after the GST-free proportion.
const foodRetail = { same_premises_taxable_and_gst_free_food: true, sam_turnover: '2000000.00', adequate_point_of_sale_equipment: false,
  retailer_type_definition_met: true };
const foodCall = (overrides) => ({ method: 'business_norms', tax_period_start: '2025-07-01', tax_period_end: '2025-09-30', total_sales: '120000.00',
  trading_stock_purchases: '95000.00', retailer_type: 'hot_bread_shop', eligibility: foodRetail, year: '2025-26', scope_confirmed: true, ...overrides });

test('the food retailer methods take $2 million of turnover and refuse a cent more', () => {
  assert.deepEqual(calculations.gstFoodRetailer(foodCall({})).amounts,
    { gst_free_sales: '60000.00', other_sales: '60000.00', gst_free_purchases: '71250.00', other_purchases: '23750.00' });
  assert.throws(() => calculations.gstFoodRetailer(foodCall({ eligibility: { ...foodRetail, sam_turnover: '2000000.01' } })),
    { code: 'gst_food_retailer_sam.not_eligible' });
});

test('the food retailer sample must fall within 1 June to 31 July for July to December', () => {
  const { retailer_type_definition_met: _norms, ...retail } = foodRetail;
  const { retailer_type: _type, ...call } = foodCall({ method: 'stock_purchases_two_samples', stock_role: 'reseller', eligibility: retail });
  const sampled = (start, end) => calculations.gstFoodRetailer({ ...call, purchases_sample: { start, end, gst_free: '29400.00', total: '60000.00' } });
  assert.equal(sampled('2025-07-04', '2025-07-31').amounts.gst_free_purchases, '46550.00');
  assert.throws(() => sampled('2025-07-05', '2025-08-01'), { code: 'gst_food_retailer_sam.sample_invalid' });
});

test('the food retailer page states the example its form works on arrival', () => {
  const html = calculatorInclude('gst-food-retailer');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const fields = formDefaults(html);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const result = calculations.gstFoodResult((name) => fields[name] ?? '', aud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.deepEqual(result.tables.rates, [['sales norm percent', '50%'], ['purchases norm percent', '75%']]);
  assert.equal(result.tables.steps.length, 4);
  // Every eligibility field the form holds is one of the conditions of some method, named as the command names it.
  const conditions = new Set(calculations.GST_FOOD_METHODS.flatMap((m) => calculations.gstFoodConditions(m).map(([key]) => key.replaceAll('_', '-'))));
  for (const name of conditions) assert.ok(name in fields, name);
});

// Each method sends only the inputs it reads (the command refuses any other), so each form path is worked to an answer.
test('the food retailer form sends each method only the inputs it reads', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const form = formDefaults(calculatorInclude('gst-food-retailer'));
  const page = (more) => calculations.gstFoodResult((name) => ({ ...form, ...more })[name] ?? '', aud);
  const call = (more) => calculations.gstFoodFormInput((name) => ({ ...form, ...more })[name] ?? '');
  const rural = page({ type: 'rural_convenience_store', 'fuel-sales': '20000.00', 'fuel-purchases': '18000.00', sales: '50000.00', purchases: '40000.00' });
  assert.deepEqual(rural.rows.map((row) => row[1]), ['$6,750.00', '$43,250.00', '$6,600.00', '$33,400.00']);
  assert.match(rural.inputs, /converter; fuel and post sales \$20,000\.00; fuel and post purchases \$18,000\.00/);
  const pharmacy = page({ type: 'pharmacy', sales: '100000.00', purchases: '60000.00', pbs: '40000.00', 'non-pbs': '10000.00', otc: '50000.00',
    'non-pbs-purchases': '10000.00', 'otc-purchases': '50000.00' });
  assert.deepEqual([pharmacy.rows[0][1], pharmacy.rows[2][1]], ['$73,550.00', '$1,000.00']);
  assert.deepEqual(pharmacy.tables.rates.at(-1), ['OTC purchases norm percent', '2%']);
  assert.equal(call({ type: 'convenience_store', 'type-role': 'reseller' }).stock_role, 'reseller');
  const connie = page({ method: 'stock_purchases_every_period', sales: '219500.00', purchases: '203000.00', 'free-purchases': '99470.00' });
  assert.equal(connie.rows[0][1], '$107,555.00');
  assert.equal(call({ method: 'stock_purchases_every_period', 'stock-role': 'converter' }).stock_role, 'converter');
  const valda = page({ method: 'stock_purchases_five_percent', sales: '40000.00', purchases: '24000.00', 'free-purchases': '750.00',
    'line-1-cost': '300.00', 'line-1-markup': '40', 'line-2-cost': '450.00', 'line-2-markup': '30' });
  assert.equal(valda.rows[0][1], '$1,005.00');
  assert.match(valda.inputs, /product line 1 \$300\.00 at 40% mark-up; product line 2 \$450\.00 at 30% mark-up; .*projected GST-free at most 5% yes/);
  assert.deepEqual(call({ method: 'snapshot_five_percent', 'line-1-cost': '500.00', 'line-1-markup': '60' }).product_lines,
    [{ gst_free_purchases: '500.00', markup_percent: '60' }]);
  const sampled = call({ method: 'snapshot_five_percent', 'ps-start': '2025-06-01', 'ps-end': '2025-06-28', 'ps-free': '1.00', 'ps-total': '2.00',
    'trading-started': '2025-07-01' });
  assert.deepEqual([sampled.purchases_sample.total, sampled.gst_free_purchases, sampled.trading_started], ['2.00', undefined, '2025-07-01']);
  const snapshot = call({ method: 'snapshot_every_period', 'free-purchases': '1.00', 'ss-start': '2025-07-01', 'ss-end': '2025-07-14', 'ss-free': '1.00',
    'ss-total': '2.00', 'trading-started': '2025-07-01' });
  assert.deepEqual([snapshot.gst_free_purchases, snapshot.sales_sample.end, snapshot.trading_started, snapshot.purchases_sample], ['1.00', '2025-07-14', '2025-07-01', undefined]);
  assert.equal(call({ method: 'supermarket_sales_percentage', 'trading-started': '2025-07-01' }).trading_started, undefined);
  const anita = page({ method: 'supermarket_sales_percentage', start: '2025-10-01', end: '2025-12-31', sales: '200000.00', purchases: '100000.00',
    'free-sales': '60000.00', 'adequate-point-of-sale-equipment': 'yes', 'gst-turnover': '1800000.00' });
  assert.deepEqual(anita.rows.at(-1), ['Trading stock input tax credits', '$6,363.64']);
  assert.match(anita.inputs, /section 7\(3\) goods left out yes/);
  const anil = { method: 'restaurant_purchases_snapshot', year: '2026-27', start: '2026-10-01', end: '2026-12-31', purchases: '65000.00',
    'gst-turnover': '900000.00', 'ps-start': '2026-07-03', 'ps-end': '2026-07-30', 'ps-free': '10500.00', 'ps-total': '15000.00' };
  assert.deepEqual(page(anil).rows, [['GST-free purchases', '$45,500.00'], ['Other purchases', '$19,500.00'], ['Trading stock input tax credits', '$1,772.73']]);
  assert.match(page(anil).inputs, /purchases sample 3 July 2026 to 30 July 2026, \$10,500\.00 GST-free of \$15,000\.00/);
  assert.equal(call(anil).total_sales, undefined);
  const later = call({ ...anil, start: '2026-11-01', end: '2026-11-30', 'sample-of': 'first', 'trading-started': '2026-07-01', 'method-started': '2026-10-01' });
  assert.deepEqual([later.purchases_sample, later.first_tax_period_sample.gst_free, later.trading_started, later.method_started],
    [undefined, '10500.00', '2026-07-01', '2026-10-01']);
  assert.match(calculations.gstFoodInputsText(call({ ...anil, 'method-started': '2026-10-01' }), aud), /method started 1 October 2026/);
  assert.deepEqual(Object.keys(call({ method: 'stock_purchases_two_samples' })).filter((k) => k.endsWith('sample')), ['purchases_sample']);
  assert.throws(() => page({ method: 'other' }), { code: 'gst_food_retailer_sam.method_invalid' });
});

// F2026L01275 s 7 (a) to (d), F2017L01274 ss 5(3)(b), 6(5), 7(5) and 8, F2025L01055 ss 6(e) and 7(1), read 30 November 2026.
test('the food retailer page says which sample case, purchases, turnover and share each field means', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const html = calculatorInclude('gst-food-retailer');
  const form = formDefaults(html);
  const page = (more) => calculations.gstFoodResult((name) => ({ ...form, ...more })[name] ?? '', aud);
  const note = (id) => html.match(new RegExp(`<p class="field-note" id="gst-food-retailer-${id}-note">([^<]*)</p>`))?.[1] ?? '';
  // The ATO's example (Anil, dated 2015), its facts moved to 2026: the method for October to December on a July sample under s 7(a), $1,772.73. The day
  // the method started is asked for only in the s 7(d) case, outside the fields for a business new in the year, because a day
  // entered there moves the sample into the tax period and refuses the July one.
  const anil = { method: 'restaurant_purchases_snapshot', year: '2026-27', start: '2026-10-01', end: '2026-12-31', purchases: '65000.00',
    'gst-turnover': '900000.00', 'ps-start': '2026-07-03', 'ps-end': '2026-07-30', 'ps-free': '10500.00', 'ps-total': '15000.00' };
  assert.deepEqual(page(anil).rows.at(-1), ['Trading stock input tax credits', '$1,772.73']);
  assert.throws(() => page({ ...anil, 'method-started': '2026-10-01' }), { message: /must fall within 2026-10-01 to 2026-12-31/ });
  const newBusiness = html.slice(html.indexOf('<legend>A business new in the year'), html.indexOf('<legend>F2026L01275 s 7(d) only'));
  assert.ok(newBusiness.includes('trading-started') && !newBusiness.includes('method-started'));
  assert.match(html, /Day you started using the method, only if you cannot use a June to July or December to January sample/);
  assert.match(note('method-started'), /Leave this blank .*s 7\(a\) or \(b\), as in the ATO’s example .* applies s 7\(d\)/);
  assert.match(html, /enter the day you started using the method only in the s 7\(d\) case/);
  // A pharmacy's purchases that include PBS stock are refused, and the page says so where the pharmacy is chosen.
  assert.throws(() => page({ type: 'pharmacy', sales: '100000.00', purchases: '90000.00', pbs: '40000.00', 'non-pbs': '10000.00', otc: '50000.00',
    'non-pbs-purchases': '10000.00', 'otc-purchases': '50000.00' }), { code: 'gst_food_retailer_sam.components_unbalanced' });
  assert.match(note('pharmacy'), /F2017L01274 s 5\(3\)\(b\), as the ATO reads it, .* refuses purchases that include PBS stock/);
  assert.match(html, /Trading stock purchases in the tax period, GST included \(AUD\)/);
  assert.match(note('purchases'), /GST included, .*F2025L01055 s 7\(1\) step 1, F2026L01275 s 7 step 1/);
  assert.match(note('sam-turnover'), /F2017L01274 s 8: the GST-exclusive trading sales .* pharmacy leaves out PBS .* fuel and Australia Post/);
  assert.match(note('five-percent'), /resell GST-free, as a share of all trading stock purchases \(F2017L01274 s 6\(5\)\).* trading sales \(s 7\(5\)\)/);
  assert.match(note('kind'), /cake shop must not operate as a cafe; a continental delicatessen .* health food shop must not be a converter/);
  // The ATO's example is dated 2015 (method from 1 October 2015, sample 3 to 30 July 2015); the test above moves its facts to
  // 2026, and the note gives no year that is not the ATO's.
  assert.match(note('method-started'), /the ATO’s example \(dated 2015\) of a restaurant using the method for an October to December quarter on a July sample/);
  assert.doesNotMatch(note('method-started'), /\b2026\b/);
  // Every input on the GST-included basis says so: F2025L01055 s 7(1) steps 1 to 3 and F2026L01275 s 7 steps 1 and 2.
  assert.match(html, /Trading sales in the tax period \(AUD; GST included for the sales percentage method\)/);
  assert.match(html, /All trading stock purchases in the sample, GST included \(AUD\)/);
  assert.match(note('purchases'), /4-week sample’s total \(F2026L01275 s 7, steps 1 and 2 of the proportion\) and the sales percentage method’s sales \(F2025L01055 s 7\(1\) steps 2 and 3\) take the same GST-included basis/);
  // The prose names the instrument each statement relies on, and the point-of-sale condition of each method.
  const prose = html.slice(html.indexOf('<h2>How the food retailer'));
  assert.match(prose, /F2017L01274 are for a retailer without adequate point-of-sale equipment \(s 4\(1\)\(c\)\)\. The sales percentage method of F2025L01055 needs adequate point-of-sale equipment \(s 6\(e\)\)/);
  assert.doesNotMatch(html, /the determination’s|restaurant determination|against the determination /);
  assert.match(shownCases['gst-food-retailer'].example, /the definition of a hot bread shop in section 8 of F2017L01274}/);
});

// The age pension page: its example and sources, the command it ports (every differential case), each refusal, the
// rules' vectors and the form. The vectors are AA's tests/age_pension_rules.rs; the rates are the DSS Social Security
// Guide's and Services Australia's, reread 30 November 2026.
const apHtml = readFileSync(new URL('../_includes/calculators/age-pension.html', import.meta.url), 'utf8');
const apAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const apBase = () => structuredClone(shownCases['age-pension'].rows[0].call[0]);
const apNil = (more = {}, stated = {}) => { const c = apBase(); Object.assign(c, { ordinary_income: '0', financial_assets: '0', assets: '0' }, more);
  Object.assign(c.facts, stated); return c; };
const apCode = (call) => {
  try {
    calculations.agePension(call);
  } catch (error) {
    return error.code;
  }
  return 'computed';
};

test('the age pension page opens on its example and dates its rates and sources', () => {
  const example = apHtml.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(apHtml);
  const result = calculations.agePensionResult((name) => fields[name] ?? '', apAud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.equal(result.rows[0][1], '$1,036.70');
  for (const cited of ['C2004A04121', 'compilation 234, in force from 20 September 2026', 'social-security-guide/5/1/8/10',
    'social-security-guide/5/2/2/10', 'social-security-guide/5/2/8/10', 'social-security-guide/5/1/9/10', 'social-security-guide/4/4/1/10', 'social-security-guide/4/10/3', 'how-much-age-pension-you-can-get',
    'income-test-for-age-pension', 'assets-test-for-age-pension', 'read 30 November 2026', '$1,237.70 single and $933.00 each',
    'C2004A04121/2026-09-20/text', 'sections 1076 (a single person), 1077 (a couple), 1081 and 1082', 'sections 1076(3B) and 1077(3B)']) {
    assert.ok(apHtml.includes(cited), cited);
  }
});

test('the age pension agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./age-pension-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /australian-accounting at 709311b/);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 183);
  assert.equal(cases.length, 193);
  let refused = 0;
  for (const { source, call, refused: code, ...want } of cases) {
    if (code) {
      refused += 1;
      assert.equal(apCode(call), code, source);
      continue;
    }
    const { date: _date, relationship: _relationship, homeowner: _homeowner, rates_from: _from, rates: _rates, ...got } = calculations.agePension(call);
    assert.deepEqual(got, want, source);
  }
  assert.equal(refused, 33);
});

test('the age pension works the rules’ vectors', () => {
  const rate = (call) => calculations.agePension(call).rate;
  const limited = { armed_services_payment: true, rate_before_november_1986: false };
  const remote = { remote_area: true, remote_area_child: false };
  const elected = { pension_supplement_election: true };
  assert.equal(rate(apNil()), '1237.70');
  assert.equal(rate(apNil({ relationship: 'couple' })), '933.00');
  assert.equal(rate(apNil({}, remote)), '1255.90');
  assert.equal(rate(apNil({ relationship: 'couple' }, remote)), '948.60');
  assert.equal(rate(apNil({ ordinary_income: '2626.00' }, remote)), '55.90');
  assert.deepEqual([calculations.agePension(apNil({}, elected)).max_rate, rate(apNil({ relationship: 'couple' }, elected))], ['1190.20', '897.20']);
  assert.equal(rate(apNil({ ordinary_income: '2606.30' }, elected)), '0.05');
  assert.equal(rate(apNil({ ordinary_income: '2606.40' }, elected)), '0.00');
  assert.equal(rate(apNil({}, { quarterly_energy_supplement: true })), '1223.60');
  assert.equal(rate(apNil({ relationship: 'couple' }, { quarterly_energy_supplement: true })), '922.40');
  assert.equal(rate(apNil({}, { quarterly_energy_supplement: true, ...elected })), '1176.10');
  // The election is worked from its first read day; a part block of $250 reduces nothing (s 1064-G7).
  assert.equal(apCode(apNil({ date: '2026-09-20' }, elected)), 'computed');
  assert.deepEqual(['333249.99', '333250'].map((assets) => calculations.agePension(apNil({ assets })).assets_reduction), ['0.00', '0.75']);
  assert.equal(rate(apNil({ relationship: 'couple' }, limited)), '124.90');
  assert.equal(rate(apNil({ ordinary_income: '2501.40' }, limited)), '100.00');
  assert.equal(rate(apNil({ ordinary_income: '2481.40' }, { ...limited, ...remote })), '124.90');
  // The election's nil rate still earns the remote area allowance (s 1064-H1(aa)); income above the cut-off does not.
  const nilElected = calculations.agePension(apNil({ ordinary_income: '2626.40' }, { ...elected, ...remote }));
  assert.deepEqual([nilElected.provisional_rate, nilElected.remote_area_allowance, nilElected.rate], ['0.00', '18.20', '18.20']);
  const nil = calculations.agePension(apNil({ ordinary_income: '5000' }, remote));
  assert.deepEqual([nil.provisional_rate, nil.remote_area_allowance, nil.rate], ['0.00', '0.00', '0.00']);
  // Each indexed period, a non-homeowner, a couple's halved assets and both deeming bands.
  const early = calculations.agePension(apNil({ date: '2025-09-20', year: '2025-26', homeowner: false, financial_assets: '64200', assets: '579750' }));
  assert.deepEqual([early.max_rate, early.deemed_income, early.assets_reduction, early.rates.assets_value_limit], ['1178.70', '18.52', '0.75', '579500.00']);
  assert.equal(calculations.agePension(apNil({ date: '2026-03-19', year: '2025-26' })).max_rate, '1178.70');
  assert.equal(calculations.agePension(apNil({ date: '2026-03-20', year: '2025-26' })).max_rate, '1200.90');
  const couple = calculations.agePension(apNil({ relationship: 'couple', date: '2027-03-19', financial_assets: '200000', assets: '600000' }));
  assert.deepEqual([couple.deemed_income, couple.assets_reduction, couple.rates.assets_value_limit, couple.rates.income_free_area],
    ['203.38', '151.50', '249500.00', '396.00']);
});

test('the age pension refuses each case the command refuses, with its code', () => {
  const c = apBase;
  const facts = (more) => { const x = apBase(); Object.assign(x.facts, more); return x; };
  const without = (key) => { const x = apBase(); delete x.facts[key]; return x; };
  for (const [call, code] of [
    [{ ...c(), scope_confirmed: false }, 'scope.not_confirmed'],
    [{ ...c(), year: '2027-28' }, 'period.unsupported'],
    [{ ...c(), date: '2025-09-19', year: '2025-26' }, 'age_pension.date_uncovered'],
    [{ ...c(), date: '2027-03-20' }, 'age_pension.date_uncovered'],
    [{ ...c(), date: 20261001 }, 'age_pension.date_uncovered'],
    [{ ...c(), date: '2026-02-30' }, 'age_pension.date_uncovered'],
    [{ ...c(), date: '2026-06-30' }, 'age_pension.date_invalid'],
    [{ ...c(), relationship: 'partnered' }, 'age_pension.relationship_invalid'],
    [{ ...c(), homeowner: 'yes' }, 'input.flag_invalid'],
    [{ ...c(), facts: null }, 'age_pension.facts_invalid'],
    [{ ...c(), facts: [] }, 'age_pension.facts_invalid'],
    [{ ...c(), facts: 'all' }, 'age_pension.facts_invalid'],
    [facts({ blind: false }), 'input.field_unknown'],
    [facts({ not_blind: false }), 'age_pension.facts_not_stated'],
    [without('in_australia'), 'age_pension.facts_not_stated'],
    [facts({ not_blind: 'true' }), 'input.flag_invalid'],
    [{ ...facts({ partner_pensioner: false }), relationship: 'couple' }, 'age_pension.facts_not_stated'],
    [facts({ partner_pensioner: false }), 'computed'],
    [facts({ rate_before_november_1986: false }), 'input.field_unknown'],
    [facts({ remote_area_child: false }), 'input.field_unknown'],
    [without('remote_area'), 'age_pension.facts_not_stated'],
    [facts({ armed_services_payment: true }), 'age_pension.facts_not_stated'],
    [facts({ quarterly_energy_supplement: 1 }), 'input.flag_invalid'],
    [facts({ underage_de_facto: true }), 'age_pension.case_not_built'],
    [facts({ advance_deduction: true }), 'age_pension.case_not_built'],
    [facts({ armed_services_payment: true, rate_before_november_1986: true }), 'age_pension.case_not_built'],
    [facts({ remote_area: true, remote_area_child: true }), 'age_pension.case_not_built'],
    [{ ...facts({ pension_supplement_election: true }), date: '2026-09-19' }, 'age_pension.case_not_built'],
    [facts({ pension_supplement_election: true, armed_services_payment: true, rate_before_november_1986: false }), 'age_pension.case_not_built'],
    [{ ...c(), ordinary_income: '-1' }, 'input.amount_invalid'],
    [{ ...c(), assets: '1.001' }, 'input.amount_invalid'],
    [{ ...c(), financial_assets: '400000.01' }, 'age_pension.assets_inconsistent'],
    [{ ...c(), financial_assets: '400000.00' }, 'computed'],
    [{ ...c(), extra: true }, 'input.field_unknown'],
    [(() => { const x = c(); delete x.assets; return x; })(), 'input.missing_field'],
    [{ ...c(), assets: 'lots' }, 'input.decimal_unreadable'],
  ]) {
    assert.equal(apCode(call), code, JSON.stringify(call));
  }
  assert.throws(() => calculations.agePension({ ...c(), facts: { ...c().facts, advance_deduction: true } }),
    { message: /step 12\(a\) and \(b\) subtract the advance deductions/ });
});

test('the age pension form derives the year from the day and states only the circumstances that apply', () => {
  const form = formDefaults(apHtml);
  const input = (more) => calculations.agePensionFormInput((name) => ({ ...form, ...more })[name] ?? '');
  assert.deepEqual(input({}), apBase());
  assert.deepEqual([calculations.agePensionYear('2026-06-30'), calculations.agePensionYear('2026-07-01'), calculations.agePensionYear('')],
    ['2025-26', '2026-27', '2026-27']);
  const stated = input({ 'armed-services-payment': 'yes', 'remote-area': 'yes', homeowner: 'no', relationship: 'couple' });
  assert.deepEqual([stated.facts.rate_before_november_1986, stated.facts.remote_area_child, stated.homeowner], [false, false, false]);
  assert.equal('remote_area_child' in input({}).facts, false);
  const result = (more) => calculations.agePensionResult((name) => ({ ...form, ...more })[name] ?? '', apAud);
  const all = result({ relationship: 'couple', homeowner: 'no', 'remote-area': 'yes', 'armed-services-payment': 'yes',
    'quarterly-energy-supplement': 'yes' });
  assert.equal(all.inputs, 'Each member of a couple, non-homeowner, 1 October 2026; ordinary income $300.00 a fortnight, financial assets '
    + '$100,000.00, assets $400,000.00; with the armed services rate limit, remote area allowance, quarterly energy supplement');
  assert.deepEqual(all.rows.map(([label]) => label), ['Age pension a fortnight, each member', 'Maximum rate a fortnight', 'Deemed income a fortnight',
    'Income test reduction', 'Assets test reduction', 'Remote area allowance', 'Rates applied']);
  assert.deepEqual(all.tables.working.map(([label]) => label), ['MBR a year', 'Pension supplement a year', 'Deeming threshold',
    'Deeming rates, below and above the threshold', 'Income free area a fortnight', 'Assets value limit, each member', 'Remote area allowance a year',
    'Rate limit a year']);
  const elected = result({ 'pension-supplement-election': 'yes' });
  assert.equal(elected.tables.working[3][0], 'Minimum pension supplement taken out a year');
  assert.equal(elected.inputs.endsWith('; with the minimum pension supplement election'), true);
  assert.throws(() => result({ 'advance-deduction': 'yes' }), { code: 'age_pension.case_not_built' });
});

// ryanduguid/australian-accounting packages/australian-tax-calculators/tests/gov_schemes.rs at 35e295c: every Help to
// Buy fixture of help_to_buy_follows_the_s_25_example, help_to_buy_tests_each_limit and
// help_to_buy_refuses_what_it_cannot_work, with the same expected figures and codes.
const htbBase = () => ({ area: 'vic_capital_regional', property: 'existing', purchase_price: '700000', agreed_percentage: '30',
  deposit: '14000', lender_valuation: '700000', applicants: 'single', taxable_income: '95000', application_date: '2026-08-03',
  facts: { citizen: true, financial_capacity: true, principal_residence: true, no_other_assistance: true, no_property_interest: true,
    costs_covered: true, sole_owners: true, participating_jurisdiction: true }, year: '2026-27', scope_confirmed: true });

test('the Help to Buy page reproduces the australian-accounting fixtures', () => {
  const run = (changes) => calculations.helpToBuy({ ...htbBase(), ...changes });
  const s25 = run({ purchase_price: '500000', lender_valuation: '475000', deposit: '10000' });
  assert.deepEqual([s25.contribution, s25.share_percentage_if_increased, s25.share_percentage, s25.minimum_contribution, s25.eligible],
    ['150000.00', '31.58', '30', '85000.00', true]);
  const out = run({});
  assert.deepEqual([out.contribution, out.price_cap, out.minimum_deposit, out.share_percentage, out.share_percentage_if_increased, out.eligible],
    ['210000.00', '950000.00', '14000.00', '30', null, true]);
  const failed = (changes) => run(changes).conditions_not_met;
  assert.deepEqual(failed({ area: 'vic_other' }), ['price_within_cap']);
  assert.deepEqual(failed({ agreed_percentage: '30.01' }), ['percentage_within_limits']);
  assert.deepEqual(failed({ agreed_percentage: '40', property: 'new' }), []);
  assert.deepEqual(failed({ agreed_percentage: '4.99', deposit: '200000' }), ['percentage_within_limits']);
  assert.deepEqual(failed({ deposit: '13999' }), ['deposit_at_least_2_percent']);
  assert.deepEqual(failed({ agreed_percentage: '10', deposit: '69999' }), ['deposit_with_contribution_20_percent']);
  assert.deepEqual(failed({ taxable_income: '103001' }), ['income_test']);
  assert.deepEqual(failed({ taxable_income: '103000' }), []);
  assert.deepEqual(failed({ applicants: 'single_parent', taxable_income: '165000' }), []);
  assert.deepEqual(failed({ applicants: 'joint', taxable_income: '165001' }), ['income_test']);
  const earlier = { year: '2025-26', application_date: '2026-06-30' };
  assert.deepEqual(failed({ ...earlier, taxable_income: '100001' }), ['income_test']);
  assert.deepEqual(failed({ ...earlier, applicants: 'joint', taxable_income: '160000' }), []);
  const code = (changes) => { try { run(changes); } catch (e) { return e.code; } return 'none'; };
  assert.deepEqual([{ application_date: '2027-07-01' }, { application_date: '2025-08-01' }, { area: 'nsw' }, { property: 'land' },
    { applicants: 'couple' }, { agreed_percentage: '0' }, { purchase_price: '0' }, { deposit: '490001' }, { facts: { citizen: true } },
    { facts: [] }, { facts: { citizen: 'yes' } }, { facts: { other: true } }].map(code),
  ['help_to_buy.date_invalid', 'help_to_buy.date_invalid', 'help_to_buy.area_invalid', 'help_to_buy.property_invalid',
    'help_to_buy.applicants_invalid', 'help_to_buy.percentage_invalid', 'help_to_buy.value_invalid', 'help_to_buy.deposit_exceeds_price',
    'help_to_buy.facts_not_stated', 'help_to_buy.facts_invalid', 'input.flag_invalid', 'input.field_unknown']);
});

test('the Help to Buy page agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./help-to-buy-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at 5ede8c7 /);
  let refused = 0;
  let wider = 0;
  for (const { source, call, refused: code, ...want } of cases) {
    // The command refuses a day after 26 November 2026, when it read its figures; the page, checked on 29 November,
    // takes the rest of 2026-27, so each such case must end as the same call on 26 November does, its date apart.
    if (code === 'help_to_buy.date_uncovered') {
      wider += 1;
      const outcome = (given) => {
        try {
          const { application_date: _day, ...rest } = calculations.helpToBuy(given);
          return rest;
        } catch (e) { return e.code; }
      };
      assert.ok(call.application_date > '2026-11-26', source);
      assert.deepEqual(outcome(call), outcome({ ...call, application_date: '2026-11-26' }), source);
      continue;
    }
    if (code) {
      refused += 1;
      assert.throws(() => calculations.helpToBuy(call), { code }, source);
      continue;
    }
    const { year, ...got } = calculations.helpToBuy(call);
    assert.deepEqual({ period: year, ...got }, want, source);
  }
  assert.ok(cases.length >= 300 && refused >= 100 && cases.length - refused >= 100 && wider >= 1, `${cases.length} cases, ${refused} refused, ${wider} wider`);
});

// Program Directions s 16(1), s 16(2), s 17(f)(i), s 19 and s 7, read 29 November 2026: each limit on both sides.
test('the Help to Buy limits hold at each boundary', () => {
  const run = (changes) => calculations.helpToBuy({ ...htbBase(), ...changes });
  assert.deepEqual(run({ agreed_percentage: '5', deposit: '200000' }).conditions_not_met, []);
  assert.deepEqual(run({ agreed_percentage: '40.01', property: 'new', deposit: '14000' }).conditions_not_met, ['percentage_within_limits']);
  assert.deepEqual(run({ agreed_percentage: '10', deposit: '70000' }).conditions_not_met, []);
  assert.deepEqual(run({ purchase_price: '950000', lender_valuation: '950000', deposit: '19000' }).conditions_not_met, []);
  assert.deepEqual(run({ purchase_price: '950001', lender_valuation: '950001', deposit: '19001' }).conditions_not_met, ['price_within_cap']);
  assert.deepEqual(run({ applicants: 'single_parent', taxable_income: '165001' }).conditions_not_met, ['income_test']);
  assert.throws(() => run({ deposit: '700000', agreed_percentage: '0.01' }), { code: 'help_to_buy.deposit_exceeds_price' });
  // The deposit and contribution may equal the price, and $1,000,000,000 is the largest amount taken.
  let equal, largest;
  assert.doesNotThrow(() => { equal = run({ deposit: '490000' }); });
  assert.deepEqual(equal.conditions_not_met, []);
  assert.doesNotThrow(() => { largest = run({ purchase_price: '1000000000', lender_valuation: '1000000000', deposit: '20000000' }); });
  assert.deepEqual(largest.conditions_not_met, ['price_within_cap']);
  assert.equal(run({ deposit: '0', agreed_percentage: '30' }).minimum_contribution, '140000.00');
  assert.equal(run({ deposit: '200000' }).minimum_contribution, '0.00');
  // Half a cent rounds up, and the share at settlement rounds half up to 2 places.
  assert.equal(run({ purchase_price: '1', lender_valuation: '1', deposit: '0', agreed_percentage: '0.5' }).contribution, '0.01');
  assert.equal(run({ purchase_price: '400000', lender_valuation: '399999', deposit: '8000' }).share_percentage_if_increased, '30.00');
  assert.equal(run({ agreed_percentage: '030.0' }).share_percentage, '30.0');
  assert.equal(run({ agreed_percentage: '0.50', deposit: '200000' }).share_percentage, '0.50');
  assert.equal(run({ application_date: '2026-11-27' }).application_date, '2026-11-27');
  assert.equal(run({ application_date: '2027-06-30' }).application_date, '2027-06-30');
  assert.throws(() => run({ application_date: '2027-07-01' }), { code: 'help_to_buy.date_invalid' });
  assert.throws(() => run({ application_date: '2026-06-30' }), { code: 'help_to_buy.date_invalid' });
  assert.throws(() => run({ year: '2025-26', application_date: '2025-06-30' }), { code: 'help_to_buy.date_invalid' });
  assert.equal(run({ year: '2025-26', application_date: '2025-07-01' }).income_threshold, '100000.00');
  assert.deepEqual(run({ year: '2025-26', application_date: '2025-07-01', applicants: 'joint', taxable_income: '160001' }).conditions_not_met, ['income_test']);
  assert.throws(() => run({ application_date: 20260803 }), { code: 'help_to_buy.date_invalid' });
  assert.throws(() => run({ purchase_price: '700000.50' }), { code: 'input.amount_not_whole_dollars' });
  assert.throws(() => run({ purchase_price: '1000000001' }), { code: 'help_to_buy.value_invalid' });
  assert.throws(() => run({ agreed_percentage: '100.01' }), { code: 'help_to_buy.percentage_invalid' });
  assert.throws(() => run({ facts: null }), { code: 'help_to_buy.facts_invalid' });
  assert.throws(() => run({ facts: { ...htbBase().facts, sole_owners: false } }), /not stated: the applicants will be the only registered owners/);
});

// Program Directions s 5, s 17(e) and s 18, read 30 November 2026: a disqualifying property interest includes one in the
// home being bought, and only a single parent is excepted.
test('the Help to Buy property interest answer follows s 17(e) and s 18', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const html = calculatorInclude('help-to-buy');
  assert.match(html, />No disqualifying property interest, or the single parent exception applies \(s 18\)</);
  const form = { ...formDefaults(html), ...htbConfirmed };
  const result = (more) => calculations.helpToBuyResult((name) => ({ ...form, ...more })[name] ?? '', aud);
  // A co-owner who is not a single parent, buying out the other owner, holds an interest in this home: No, and is refused.
  assert.throws(() => result({ 'fact-no-property-interest': 'no' }), /not stated: no applicant holds a disqualifying property interest, or s 18 applies/);
  // A single parent selling a home within 4 weeks of settling this one (s 18(2)): Yes, and eligible on the joint threshold.
  const parent = result({ applicants: 'single_parent', income: '165000' });
  assert.deepEqual(parent.rows[1], ['Eligible on these figures', 'Yes']);
});

test('the worked Help to Buy example is separate from the unanswered form', () => {
  const html = calculatorInclude('help-to-buy');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(html);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  for (const name of Object.keys(htbConfirmed)) assert.equal(fields[name], '', name);
  assert.throws(() => calculations.helpToBuyResult((name) => fields[name] ?? '', aud), { code: 'help_to_buy.facts_not_stated' });
  const answered = { ...fields, ...htbConfirmed };
  const result = calculations.helpToBuyResult((name) => answered[name] ?? '', aud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.deepEqual(calculations.helpToBuyFormInput((name) => answered[name] ?? ''), htbBase());
});

test('the Help to Buy page shows the share at settlement and the unmet conditions', () => {
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const form = { ...formDefaults(calculatorInclude('help-to-buy')), ...htbConfirmed };
  const result = (more) => calculations.helpToBuyResult((name) => ({ ...form, ...more })[name] ?? '', aud);
  const lower = result({ price: '500000', valuation: '475000', deposit: '10000' });
  assert.deepEqual(lower.rows.at(-2), ['Share Housing Australia may set at settlement', '31.58%']);
  assert.equal(lower.tables.conditions.length, 5);
  const failing = result({ income: '103001', area: 'vic_other', applicants: 'joint' });
  assert.deepEqual(failing.rows.at(-1), ['Conditions not met', 'price within cap']);
  assert.match(failing.inputs, /^2026-27 joint applicants; existing home in Victoria: other,/);
  assert.equal(failing.rows.length, 7);
  assert.throws(() => result({ 'fact-citizen': 'no' }), { code: 'help_to_buy.facts_not_stated' });
  assert.equal(calculations.helpToBuyInputsText({ ...htbBase(), area: 'mars', applicants: 'trio' }, aud).slice(0, 30), '2026-27 trio; existing home in');
});

const ptgCode = (/** @type {() => unknown} */ run) => {
  try {
    run();
  } catch (error) {
    return /** @type {{code?: string}} */ (error).code;
  }
  return 'accepted';
};
/** A pair of related corporations A and B, A the designated group employer, each with its interstate wages stated. */
const ptgPair = (/** @type {string} */ place, /** @type {string} */ a, /** @type {string} */ b, giw = '0.00', more = {}) => ({
  jurisdiction: place, employer: 'A', persons: [{ id: 'A', taxable_wages: a, interstate_wages: '0.00' }, { id: 'B', taxable_wages: b, interstate_wages: giw }],
  employed_all_year: true, year: '2026-27', scope_confirmed: true, related_bodies_corporate: [['A', 'B']], designated_group_employers: ['A'], ...more });
/** @param {Record<string, unknown>} call @returns {any} */
const ptg = (call) => calculations.payrollTaxGroup(call);

test('the payroll tax grouping page agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./payroll-tax-group-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at 709311b /);
  assert.equal(cases.filter((/** @type {{source: string}} */ c) => c.source.startsWith('AA test')).length, 145);
  assert.equal(cases.length, 771);
  // Stated difference, until the command's fix merges: Payroll Tax Act 2007 (Vic) Sch 1 cl 8, Payroll Tax Act 2009 (SA)
  // Sch 1 cl 8 and Payroll Tax Act 2011 (ACT) Sch 1 s 1.8 free every member of a group with a designated group employer
  // whose taxable and interstate wages are not more than the group threshold amount. The command at 709311b frees no
  // group there, so the page adds members_liable to every answer in those places and differs from the command on
  // exactly these cases, where the page frees the group (the Act's result) and the command refuses or works it.
  const stated = ['AA test 93', 'AA test 99', 'AA test 118', 'AA test 125', 'AA test 127', 'AA test 134', 'seeded 267', 'seeded 547', 'seeded 611'];
  const differed = [];
  let refused = 0;
  for (const { source, call, refused: code, ...want } of cases) {
    const late = ['vic', 'sa', 'act'].includes(call.jurisdiction);
    if (stated.includes(source)) {
      differed.push(source);
      assert.ok(late, source);
      const got = ptg(structuredClone(call));
      assert.deepEqual([got.amounts.group_deduction, got.members_liable], ['0.00', false], source);
      assert.equal(want.members_liable, undefined, source);
      continue;
    }
    if (code) {
      refused += 1;
      assert.equal(ptgCode(() => ptg(structuredClone(call))), code, source);
      continue;
    }
    const got = ptg(structuredClone(call));
    if (late) {
      assert.equal(got.members_liable, true, source);
      delete got.members_liable;
    }
    assert.deepEqual(got, want, source);
    assert.deepEqual(Object.keys(got.amounts), Object.keys(want.amounts), source);
  }
  assert.deepEqual(differed, stated);
  assert.equal(refused, 322);
});

test('the payroll tax grouping page gives the command’s own test answers', () => {
  const amounts = (/** @type {Record<string, unknown>} */ call) => ptg(call).amounts;
  assert.equal(amounts(ptgPair('vic', '1400000.00', '600000.00')).group_deduction, '1000000.00');
  assert.equal(amounts(ptgPair('vic', '3000000.00', '1000000.00')).group_deduction, '500000.00');
  assert.equal(amounts(ptgPair('vic', '1500000.00', '500000.00', '2000000.00')).group_deduction, '250000.00');
  const qld = ptg(ptgPair('qld', '1000000.00', '400000.00', '0.00', { excess_deduction_order: ['B'] }));
  assert.deepEqual([qld.amounts.group_deduction, qld.amounts.dge_deduction, qld.amounts.excess_deduction, qld.amounts.excess_unshared],
    ['1285714.29', '1000000.00', '285714.29', '0.00']);
  assert.deepEqual(qld.excess_shares, [{ person: 'B', share: '285714.29' }]);
  assert.equal(ptgCode(() => ptg(ptgPair('qld', '1000000.00', '400000.00'))), 'payroll_tax_group.excess_unnominated');
  assert.equal(amounts(ptgPair('wa', '800000.00', '700000.00', '0.00', { designated_group_employers: [] })).group_deduction, '923076.92');
  assert.equal(amounts(ptgPair('sa', '1000000.00', '800000.00')).group_deduction, '600000.00');
  assert.equal(amounts(ptgPair('act', '2000000.00', '500000.00')).group_deduction, '1750000.00');
  assert.equal(ptgCode(() => ptg(ptgPair('act', '1000000.00', '1000000.00'))), 'payroll_tax_group.dge_wages_below_deduction');
  const nsw = ptg(ptgPair('nsw', '2000000.00', '1000000.00', '1000000.00'));
  assert.deepEqual([nsw.amounts.group_deduction, nsw.members_liable], ['900000.00', true]);
  // Sch 1 cl 8: exactly the $1,200,000 threshold leaves no member liable; a cent more does not.
  assert.equal(ptg(ptgPair('nsw', '1199999.99', '0.01')).members_liable, false);
  assert.equal(ptg(ptgPair('nsw', '1200000.00', '0.01')).members_liable, true);
  const tas = amounts(ptgPair('tas', '3000000.00', '1000000.00', '1000000.00'));
  assert.deepEqual([tas.group_deduction, tas.top_bracket_deduction], ['1000000.00', '1600000.00']);
  // Sch 1 cl 8(2): the top bracket share applies only above $2,000,000 of Australian wages.
  assert.equal(amounts(ptgPair('tas', '1500000.00', '0.00', '500000.00')).top_bracket_deduction, undefined);
  assert.equal(amounts(ptgPair('tas', '1500000.01', '0.00', '500000.00')).top_bracket_deduction, '1500000.00');
  assert.equal(amounts(ptgPair('tas', '1500000.00', '500000.00')).top_bracket_deduction, undefined);
  // Tracing (s 78(3)): 40% direct and 30% x 50% indirect is 55%; 35% and 15% is exactly 50%, not more.
  const traced = (/** @type {string} */ direct) => ({ jurisdiction: 'vic', employer: 'B', employed_all_year: true, year: '2026-27', scope_confirmed: true,
    persons: [{ id: 'E', taxable_wages: '0' }, { id: 'A', taxable_wages: '300000' }, { id: 'B', taxable_wages: '900000' }],
    voting_interests: [{ holders: ['E'], corporation: 'B', percent: direct }, { holders: ['E'], corporation: 'A', percent: '30' },
      { holders: ['A'], corporation: 'B', percent: '50' }] });
  assert.deepEqual(ptg(traced('40')).group, ['E', 'B']);
  assert.equal(ptgCode(() => ptg(traced('35'))), 'payroll_tax_group.not_grouped');
});

test('the payroll tax grouping page frees a Victorian, South Australian or ACT group at or under its threshold (Sch 1 cl 8; ACT s 1.8)', () => {
  const freed = (/** @type {Record<string, unknown>} */ call) => {
    const r = ptg(call);
    return [r.amounts.group_deduction, r.members_liable];
  };
  for (const [place, at, over] of [['vic', '1000000.00', '1000000.01'], ['sa', '1500000.00', '1500000.01'], ['act', '1750000.00', '1750000.01']]) {
    assert.deepEqual(freed(ptgPair(place, at, '0.00')), ['0.00', false], place);
    assert.equal(ptg(ptgPair(place, over, '0.00')).members_liable, true, place);
  }
  // The review's cases: the command refuses the first 3 and gives SA a deduction with members liable.
  assert.deepEqual(freed(ptgPair('vic', '500000.00', '400000.00')), ['0.00', false]);
  assert.deepEqual(freed(ptgPair('act', '1000000.00', '500000.00')), ['0.00', false]);
  assert.deepEqual(freed(ptgPair('sa', '300000.00', '900000.00')), ['0.00', false]);
  assert.deepEqual(freed(ptgPair('sa', '1000000.00', '400000.00')), ['0.00', false]);
  assert.deepEqual(freed(ptgPair('vic', '0.00', '0.00')), ['0.00', false]);
  // As the command does there, an interstate figure left out counts as nil.
  const blank = { ...ptgPair('vic', '500000.00', '400000.00'), persons: [{ id: 'A', taxable_wages: '500000.00' }, { id: 'B', taxable_wages: '400000.00' }] };
  assert.equal(ptg(blank).members_liable, false);
  // Without a designated group employer the Part (Sch 1 Part 3; ACT Part 1.3) does not apply.
  assert.equal(ptg(ptgPair('vic', '500000.00', '400000.00', '0.00', { designated_group_employers: [] })).members_liable, true);
});

test('the payroll tax grouping page cites each Act’s own grouping sections and states what it leaves out', async () => {
  const { ACTS } = await import('../assets/payroll-tax-group.mjs');
  const html = readFileSync(new URL('../_includes/calculators/payroll-tax-group.html', import.meta.url), 'utf8');
  // The form serves every state and territory, so its labels name no section: Queensland's and Western Australia's differ.
  const form = html.slice(0, html.indexOf('<div class="sources-applied"'));
  assert.doesNotMatch(form, /\(s{1,2} \d/);
  const rows = [...html.matchAll(/<tr><th scope="row">[^<]+<\/th><td>([^<]+)<\/td><td>([^<]+)<\/td><td>([^<]+)<\/td><\/tr>/g)];
  assert.deepEqual(rows.map((r) => r.slice(1)), ACTS.nsw.sections.map((_, i) => ['nsw', 'qld', 'wa'].map((place) => ACTS[place].sections[i])));
  for (const place of ['vic', 'sa', 'tas', 'act', 'nt']) assert.deepEqual(ACTS[place].sections, ACTS.nsw.sections, place);
  // Sch 1 cl 8 (ACT s 1.8) frees a group under the threshold in 6 places, and the page says so for all 6.
  assert.deepEqual(Object.keys(ACTS).filter((place) => ACTS[place].nil), ['nsw', 'vic', 'sa', 'tas', 'act', 'nt']);
  assert.match(html, /Everywhere but Queensland, nothing is payable [^.]+: no member of a group with a designated group employer is liable, and in Western Australia the group’s tax is nil\./);
  assert.match(html, /clauses 7A, 8, 9A\(3\)[^;]+\(Victoria\); clauses 7, 8 and 9\(2\)[^;]+\(South Australia\);[^;]+; sections 1\.7, 1\.8,/);
  // NSW s 74A (illegal phoenix operators) is not worked, so it is listed as not covered.
  assert.match(html.slice(html.indexOf('does not cover')), /<li>in New South Wales, the grouping of a successor with a former entity[^<]+section 74A[^<]+section 79\(8\)\);/);
  // The NSW numbers come from the Parliament's bills, and South Australia's threshold is the one the page applies.
  assert.match(html, /read in the Parliament of New South Wales’s copies of the <a href="https:\/\/files\.parliament\.nsw\.gov\.au\/[^"]+%2F342%2F[^"]+">Payroll Tax Bill 2007<\/a> and, for section 79\(8\), the <a href="https:\/\/files\.parliament\.nsw\.gov\.au\/[^"]+%2F18471%2F[^"]+">Revenue, Fines and Other Legislation Amendment Bill 2023<\/a>, each as introduced\./);
  assert.match(html, /RevenueSA<\/a> \(\$600,000; threshold \$1,500,000\)/);
});

test('the payroll tax grouping page refuses what the command refuses', () => {
  const base = ptgPair('vic', '1400000.00', '600000.00');
  for (const [more, code] of /** @type {[Record<string, unknown>, string][]} */ ([[{ scope_confirmed: false }, 'scope.not_confirmed'],
    [{ year: '2025-26' }, 'period.unsupported'], [{ employed_all_year: 'yes' }, 'input.flag_invalid'], [{ employed_all_year: false }, 'payroll_tax_group.part_year'],
    [{ jurisdiction: 'nz' }, 'payroll_tax_group.jurisdiction_invalid'], [{ annual_calculation_allowed: true }, 'payroll_tax_group.fact_invalid'],
    [{ employer: 'Z' }, 'payroll_tax_group.person_unknown'], [{ exclusions: ['B'] }, 'payroll_tax_group.exclusion_barred'],
    [{ designated_group_employers: ['A', 'B'] }, 'payroll_tax_group.dge_conflict'], [{ excess_deduction_order: ['B'] }, 'payroll_tax_group.excess_order_invalid'],
    [{ related_bodies_corporate: [] }, 'payroll_tax_group.not_grouped'], [{ persons: 'A' }, 'payroll_tax_group.fact_invalid'],
    [{ voting_interests: [{ holders: ['A'], corporation: 'B', percent: 'NaN' }] }, 'decimal.invalid_operation'],
    [{ voting_interests: [{ holders: ['A'], corporation: 'B', percent: '100.01' }] }, 'payroll_tax_group.percent_invalid'],
    [{ controlling_interests: [{ holders: ['A'], business: 'B', test: 'guess' }] }, 'payroll_tax_group.test_invalid'],
    [{ controlling_interests: [{ holders: ['A'], business: 'B', test: 'sole_owner' }] }, 'payroll_tax_group.business_unstated'],
    [{ voting_interests: [{ holders: ['A'], corporation: 'B', percent: '60' }, { holders: ['B'], corporation: 'A', percent: '60' }] }, 'payroll_tax_group.interest_cycle'],
    [{ unknown: 1 }, 'input.field_unknown'], [{ related_bodies_corporate: [['A', 7]] }, 'payroll_tax_group.person_unknown'],
    [{ controlling_interests: [{ holders: ['A'], business: 'B', test: 7 }] }, 'payroll_tax_group.test_invalid']])) {
    assert.equal(ptgCode(() => ptg({ ...base, ...more })), code, code);
  }
  assert.equal(ptgCode(() => ptg(ptgPair('sa', '1', '2', '0.00', { designated_group_employers: [] }))), 'payroll_tax_group.no_dge_unsettled');
  assert.equal(ptgCode(() => ptg(ptgPair('nt', '3000000', '1', '0.00'))), 'payroll_tax_group.nt_annual_unallowed');
});

test('the payroll tax grouping page brings in every business a group’s members together control (s 74(2))', () => {
  const call = ptgPair('vic', '1000000.00', '1000000.00', '0.00', { controlling_interests: ['C', 'D'].map((business) =>
    ({ holders: ['A', 'B'], business, test: 'voting_shares', percent: '60' })) });
  call.persons.push({ id: 'C', taxable_wages: '1.00', interstate_wages: '0.00' }, { id: 'D', taxable_wages: '1.00', interstate_wages: '0.00' });
  const r = ptg(call);
  assert.deepEqual(r.group, ['A', 'B', 'C', 'D']);
  assert.deepEqual(r.bases.map((/** @type {any} */ b) => b.basis), ['related bodies corporate', 'common control', 'smaller groups subsumed']);
});

test('the payroll tax grouping page writes South Australia’s phased rate as the command does', () => {
  // (wages - $1,500,000) / 200000 x 0.0495, as Python's Decimal writes it, then trailing zeros trimmed.
  assert.equal(calculations.saPhased([10000000n, 100n], -2), '0.02475');
  assert.equal(calculations.saPhased([20000000n, 100n], 0), '0.0495');
  assert.equal(calculations.saPhased([1n, 100n], -2), '2.475E-9');
});

test('the payroll tax grouping page’s worked example is the form’s first case, worked by its own function', () => {
  /** @type {Record<string, string>} */
  const form = { jurisdiction: 'nsw', employer: 'A', 'taxable-a': '2000000', 'interstate-a': '0', 'taxable-b': '1000000', 'interstate-b': '1000000',
    'link-1': 'related', 'from-1': 'A', 'to-1': 'B', dge: 'A' };
  const aud = (/** @type {number} */ v) => v.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const on = (/** @type {Record<string, string>} */ more) => (/** @type {string} */ name) => ({ ...form, ...more })[name] ?? '';
  const r = calculations.payrollGroupResult(on({}), aud);
  assert.equal(r.rows[r.principal][1], '$900,000.00');
  assert.match(r.inputs, /^New South Wales, 2026-27, wages all year; employer A; taxable wages A \$2,000,000.00, B \$1,000,000.00 \(and \$1,000,000.00 interstate\)/);
  assert.match(r.note, /A is the designated group employer and alone deducts it$/);
  const q = calculations.payrollGroupResult(on({ jurisdiction: 'qld', 'link-2': 'employees', 'from-2': 'A', 'to-2': 'C', 'taxable-c': '1', 'interstate-c': '0', 'link-3': 'control',
    'from-3': 'A', 'to-3': 'D', 'test-3': 'voting_shares', 'percent-3': '60', 'taxable-d': '5', 'interstate-d': '0', 'business-a': 'yes', 'link-4': 'voting', 'from-4': 'D',
    'to-4': 'C', 'percent-4': '10', order: 'B' }), aud);
  assert.match(q.inputs, /A controls D \(voting shares 60%\); D holds 10% of the votes in C; designated group employer A; excess to B$/);
  const input = calculations.payrollGroupFormInput(on({ jurisdiction: 'nt', allowed: 'yes', excluded: 'B', 'link-1': 'control', 'test-1': 'sole_owner',
    'business-b': 'no' }));
  assert.match(calculations.payrollGroupInputsText(input, aud), /A controls B \(sole owner\); designated group employer A; B excluded; annual calculation allowed in writing$/);
  assert.match(calculations.payrollGroupResult(on({ dge: '', jurisdiction: 'wa' }), aud).note, /the group deducts it/);
  assert.match(calculations.payrollGroupResult(on({ dge: '', jurisdiction: 'vic' }), aud).note, /no designated group employer, so no member deducts$/);
  assert.match(calculations.payrollGroupResult(on({ 'taxable-a': '700000', 'taxable-b': '400000', 'interstate-b': '0' }), aud).note, /no member is liable for the year$/);
  assert.match(calculations.payrollGroupInputsText(calculations.payrollGroupFormInput(on({ jurisdiction: 'nt' })), aud), /annual calculation not allowed in writing$/);
  assert.match(calculations.payrollGroupResult(on({ 'link-2': 'employees', 'from-2': 'A', 'to-2': 'C', 'interstate-c': '5' }), aud).inputs,
    /, C \$0\.00 \(and \$5\.00 interstate\);/);
});

// Every Act's deduction turns on the group's Australian wages, so a blank taken as nil can free a liable group: the
// command refuses the blank only in New South Wales, Tasmania and the Northern Territory, and the page in every place.
test('the payroll tax grouping page refuses a group member whose interstate wages are blank, in every place', () => {
  const aud = (/** @type {number} */ v) => v.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const result = (/** @type {Record<string, string>} */ form) => calculations.payrollGroupResult((/** @type {string} */ name) => (
    { employer: 'A', 'link-1': 'related', 'from-1': 'A', 'to-1': 'B', dge: 'A', 'interstate-a': '0', ...form })[name] ?? '', aud);
  // Victoria, A $600,000 and B $300,000: taken as nil, B's blank frees the group; B's $5,000,000 elsewhere leaves it
  // liable with a nil deduction. South Australia, the ACT and Western Australia likewise.
  for (const [jurisdiction, a, b, deduction] of [['vic', '600000', '300000', '$0.00'], ['sa', '900000', '500000', '$131,250.00'],
    ['act', '1000000', '700000', '$444,029.85'], ['wa', '900000', '500000', '$37,019.23']]) {
    const form = { jurisdiction, 'taxable-a': a, 'taxable-b': b };
    assert.throws(() => result(form), { code: 'payroll_tax_group.fact_invalid',
      message: /^B's taxable wages in other states and territories are not stated: [^:]+ works the group's deduction on its Australian wages, its taxable wages plus its interstate wages, so enter 0 where B paid none\.$/ }, jurisdiction);
    const r = result({ ...form, 'interstate-b': '5000000' });
    assert.equal(r.rows[r.principal][1], deduction, jurisdiction);
    assert.doesNotMatch(r.note, /no member is liable/, jurisdiction);
  }
  for (const jurisdiction of ['nsw', 'qld', 'tas', 'nt']) {
    assert.throws(() => result({ jurisdiction, 'taxable-a': '900000', 'taxable-b': '300000', order: 'B', allowed: 'yes' }),
      { code: 'payroll_tax_group.fact_invalid', message: /^B's / }, jurisdiction);
  }
  // A business outside the group needs no figure.
  assert.equal(result({ jurisdiction: 'vic', 'taxable-a': '600000', 'taxable-b': '300000', 'interstate-b': '0', 'taxable-c': '1' }).rows[0][1],
    '$900,000.00');
});

test('the debt forgiveness engine agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./debt-forgiveness-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at e10377e /);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 54);
  assert.equal(cases.length, 454);
  let refused = 0;
  for (const { source, call, refused: code, message, ...want } of cases) {
    let got;
    try {
      const { year, ...rest } = calculations.debtForgiveness(call);
      got = { period: year, ...rest };
    } catch (e) {
      got = { refused: e.code, message: e.message };
    }
    if (code) refused += 1;
    // The command's own refusals keep its message; the shared input refusals are compared by code.
    const expected = code ? { refused: code, message: code.startsWith('debt_forgiveness.') ? message : got.message } : want;
    assert.deepStrictEqual(got, expected, source);
  }
  assert.equal(refused, 139);
});

// ITAA 1997 compilation 268 (C2026C00471), read 30 November 2026: s 245-75 (value less the amount offset), s 245-77 (an equal
// share), s 245-85 (nil rather than negative), s 245-90(2)(a) and (3)(a) (forgone up to the provisional net forgiven amount),
// ss 245-115 to 245-185 (the order, associates last) and s 245-195 (the rest disregarded).
const dfLoan = (value, offset, more = {}) => ({ label: 'Loan', commercial_debt: true, excluded: false, value, amount_offset: offset, ...more });
const dfCall = (debts, more = {}) => ({ debts, tax_losses: [], net_capital_losses: [], expenditures: [], cost_bases: [], partnership: false,
  attributable_income: false, year: '2025-26', scope_confirmed: true, ...more });
const dfCode = (call) => {
  try {
    calculations.debtForgiveness(call);
  } catch (e) {
    return e.code;
  }
  return 'worked';
};

test('debt forgiveness: the $100 debt settled for $60 reduces each class in order and the cost base keeps the rest', () => {
  const r = calculations.debtForgiveness(dfCall([dfLoan('100.00', '60.00')], { tax_losses: [{ label: 'Loss', amount: '25.00' }],
    net_capital_losses: [{ label: 'Capital', amount: '10.00' }], expenditures: [{ label: 'Plant', item: 1, amount: '3.00' }],
    cost_bases: [{ label: 'Shares', amount: '50.00' }] }));
  assert.deepEqual([r.amounts.tax_losses_reduced, r.amounts.net_capital_losses_reduced, r.amounts.expenditure_reduced, r.amounts.cost_bases_reduced,
    r.amounts.unapplied_net_forgiven_amount], ['25.00', '10.00', '3.00', '2.00', '0.00']);
  assert.deepEqual(r.cost_bases, [{ label: 'Shares', amount: '50.00', reduced_by: '2.00', remaining: '48.00', associate: false }]);
  assert.deepEqual(r.expenditures[0].item, 1);
});

test('debt forgiveness: an offset equal to the value leaves nothing, a cent less leaves a cent', () => {
  const nets = (offset) => calculations.debtForgiveness(dfCall([dfLoan('100.00', offset)])).debts[0].net_forgiven_amount;
  assert.deepEqual([nets('100.00'), nets('99.99'), nets('100.01')], ['0.00', '0.01', '0.00']);
});

test('debt forgiveness: a joint debtor\'s share rounds half up to the cent', () => {
  const share = (value, debtors) => calculations.debtForgiveness(dfCall([dfLoan(value, '0.00', { debtors })])).debts[0].gross_forgiven_amount_share;
  assert.deepEqual([share('0.05', 2), share('0.07', 2), share('1000.00', 3), share('0.01', 3)], ['0.03', '0.04', '333.33', '0.00']);
});

test('debt forgiveness: amounts brought to account beyond the share leave nil, never a negative', () => {
  const r = calculations.debtForgiveness(dfCall([dfLoan('100.00', '0.00', { assessable_income: '150.00' }), dfLoan('40.00', '0.00')]));
  assert.deepEqual([r.debts.map((d) => d.net_forgiven_amount), r.amounts.total_net_forgiven_amount], [['0.00', '40.00'], '40.00']);
});

test('debt forgiveness: a creditor may forgo the provisional net forgiven amount and not a cent more', () => {
  const debt = (forgone) => dfCall([dfLoan('10000.00', '2000.00', { assessable_income: '1000.00', deductions_reduced: '300.00',
    cost_bases_reduced: '200.00', forgone_by_creditor: forgone, section_245_90_agreement: true })]);
  assert.equal(calculations.debtForgiveness(debt('6500.00')).amounts.total_net_forgiven_amount, '0.00');
  assert.equal(calculations.debtForgiveness(debt('1500.00')).amounts.total_net_forgiven_amount, '5000.00');
  assert.throws(() => calculations.debtForgiveness(debt('6500.01')), { code: 'debt_forgiveness.forgone_exceeds_provisional',
    message: 'Loan: forgone_by_creditor 6500.01 is more than the provisional net forgiven amount 6500.00; s 245-90(2)(a) and (3)(a) cap the amount a creditor may agree to forgo at it.' });
  assert.throws(() => calculations.debtForgiveness(debt('6501')), { code: 'debt_forgiveness.forgone_exceeds_provisional',
    message: /^Loan: forgone_by_creditor 6501 is more than the provisional net forgiven amount 6500\.00;/ });
});

test('debt forgiveness: each class only as far as its amounts go, items in the order given, associates last', () => {
  const call = (value) => dfCall([dfLoan(value, '0.00')], { tax_losses: [{ label: 'A', amount: '300.00' }, { label: 'B', amount: '200.00' }],
    net_capital_losses: [{ label: 'C', amount: '100.00' }], expenditures: [{ label: 'D', item: 2, amount: '150.00' }],
    cost_bases: [{ label: 'Associate', amount: '500.00', associate: true }, { label: 'Land', amount: '100.00', associate: false }] });
  const full = calculations.debtForgiveness(call('1000.00'));
  assert.deepEqual(full.cost_bases.map((x) => [x.label, x.reduced_by]), [['Land', '100.00'], ['Associate', '150.00']]);
  assert.deepEqual(full.tax_losses.map((x) => x.reduced_by), ['300.00', '200.00']);
  const part = calculations.debtForgiveness(call('350.00'));
  assert.deepEqual([part.tax_losses.map((x) => x.remaining), part.amounts.net_capital_losses_reduced], [['0.00', '150.00'], '0.00']);
  const over = calculations.debtForgiveness(call('2000.00'));
  assert.equal(over.amounts.unapplied_net_forgiven_amount, '650.00');
});

test('debt forgiveness keeps the sign of a zero entered as -0.00, as the command does', () => {
  const r = calculations.debtForgiveness(dfCall([dfLoan('-0.00', '-0.00', { forgone_by_creditor: '-0.00' })],
    { tax_losses: [{ label: 'A', amount: '-0.00' }] }));
  assert.deepEqual([r.debts[0].value, r.debts[0].amount_offset, r.debts[0].forgone_by_creditor, r.debts[0].net_forgiven_amount],
    ['-0.00', '-0.00', '-0.00', '0.00']);
  assert.deepEqual(r.tax_losses[0], { label: 'A', amount: '-0.00', reduced_by: '-0.00', remaining: '0.00' });
});

test('the debt forgiveness form opens on its first debt and states s 245-10(c) and the choice of amounts', () => {
  const html = calculatorInclude('debt-forgiveness');
  // The phone first screen reaches the first input only when the debtor and year selects follow the lists.
  assert.match(html.match(/<input[^>]*/)[0], /id="debt-forgiveness-debt-label-1"/);
  assert.ok(html.indexOf('id="debt-forgiveness-year"') > html.indexOf('id="debt-forgiveness-cb-amount-2"'));
  const paragraphC = 'could have been but for a provision that prevents the deduction, other than s 8-1(2)(a) to (c) (s 245-10)';
  assert.equal(html.split(paragraphC).length - 1, 3);
  assert.match(html, /Those sections also let you choose the amount applied to each/);
  assert.match(html, /245-120\(1\)\(b\), 245-135\(1\)\(b\), 245-150\(1\)\(b\) and 245-180\(1\)\(b\) let you choose the amount/);
});

test('debt forgiveness refuses what it does not decide, each with the command\'s code', () => {
  const good = dfCall([dfLoan('1.00', '0.00')]);
  for (const [call, code] of [
    [null, 'input.not_object'], [{ ...good, extra: 1 }, 'input.field_unknown'], [{ ...good, year: undefined }, 'input.missing_field'],
    [{ ...good, scope_confirmed: false }, 'scope.not_confirmed'], [{ ...good, year: '2019-20' }, 'period.unsupported'],
    [{ ...good, partnership: 'no' }, 'input.flag_invalid'], [{ ...good, partnership: true }, 'debt_forgiveness.partnership'],
    [{ ...good, attributable_income: true }, 'debt_forgiveness.attributable_income'],
    [{ ...good, debts: [] }, 'debt_forgiveness.debt_invalid'], [{ ...good, debts: Array(201).fill(dfLoan('1.00', '0.00')) }, 'debt_forgiveness.debt_invalid'],
    [{ ...good, debts: ['Loan'] }, 'debt_forgiveness.debt_invalid'], [{ ...good, debts: [{ ...dfLoan('1.00', '0.00'), creditor: 'A' }] }, 'debt_forgiveness.debt_invalid'],
    [{ ...good, debts: [dfLoan('1.001', '0.00')] }, 'debt_forgiveness.debt_invalid'], [{ ...good, debts: [dfLoan('1.00', '0.00', { debtors: 0 })] }, 'debt_forgiveness.debt_invalid'],
    [{ ...good, debts: [dfLoan('1.00', '0.00', { label: '\u0085' })] }, 'debt_forgiveness.debt_invalid'],
    [{ ...good, debts: [dfLoan('1.00', '0.00', { label: '\ufeff' })] }, 'worked'],
    [{ ...good, debts: [dfLoan('2.00', '0.00', { forgone_by_creditor: '1.00' })] }, 'debt_forgiveness.forgone_not_eligible'],
    [{ ...good, tax_losses: 'A' }, 'debt_forgiveness.item_invalid'], [{ ...good, tax_losses: ['A'] }, 'debt_forgiveness.item_invalid'],
    [{ ...good, tax_losses: [{ label: 'A', amount: '1.00', item: 1 }] }, 'debt_forgiveness.item_invalid'],
    [{ ...good, expenditures: [{ label: 'A', amount: '1.00', item: 9 }] }, 'debt_forgiveness.item_invalid'],
    [{ ...good, expenditures: [{ label: 'A', amount: '1.00' }] }, 'debt_forgiveness.item_invalid'],
    [{ ...good, cost_bases: [{ label: 'A', amount: '1.00', associate: 'yes' }] }, 'debt_forgiveness.item_invalid'],
    [{ ...good, cost_bases: [{ label: 'A', amount: 1 }] }, 'debt_forgiveness.item_invalid'],
    [{ ...good, debts: [dfLoan('2.00', '0.00', { forgone_by_creditor: '3.00', section_245_90_agreement: true })] }, 'debt_forgiveness.forgone_exceeds_provisional'],
  ]) assert.equal(dfCode(call === null ? null : JSON.parse(JSON.stringify(call))), code, code);
});

const dfAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const dfForm = () => formDefaults(calculatorInclude('debt-forgiveness'));
const dfPage = (more = {}) => calculations.debtForgivenessResult((name) => ({ ...dfForm(), ...more })[name] ?? '', dfAud);

test('the debt forgiveness page states the example its form works on arrival', () => {
  const html = calculatorInclude('debt-forgiveness');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" %\}/);
  const result = dfPage();
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal)], example.slice(1));
  assert.deepEqual(result.tables.debts, [['Loan', 'Yes', '$40.00', '$0.00', '$0.00', '$40.00']]);
  assert.deepEqual(result.tables.reductions.at(-1), ['Cost base: Shares', '$50.00', '$2.00', '$48.00']);
});

test('the debt forgiveness page sends a second debt and every item row it is given, and states each fact', () => {
  const r = dfPage({ 'value-2': '500.00', 'commercial-2': 'no', 'debtors-2': '2', 'income-1': '5.00', 'deductions-1': '1.00', 'bases-1': '1.00',
    'forgone-1': '3.00', 'agreement-1': 'yes', 'tl-amount-2': '7.00', 'ncl-amount-2': '1.00', 'ex-amount-2': '1.00', 'ex-item-2': '8',
    'cb-amount-2': '9.00', 'cb-associate-2': 'yes', 'cb-label-2': 'Shares in an associate', partnership: 'no', 'excluded-1': 'no' });
  assert.match(r.inputs, /^2025-26; debt Loan \$100\.00, amount offset \$60\.00, assessable income \$5\.00, deductions reduced \$1\.00, cost bases reduced \$1\.00, forgone by the creditor \$3\.00 under a s 245-90 agreement; debt Debt 2 \(not a commercial debt\) \$500\.00, 2 debtors; /);
  assert.match(r.inputs, /tax loss Tax loss 2 \$7\.00; .*expenditure Expenditure 2 \(item 8\) \$1\.00; .*cost base Shares in an associate \(an investment in an associate\) \$9\.00$/);
  assert.deepEqual(r.rows[0], ['Total net forgiven amount', '$30.00']);
  assert.equal(r.tables.debts.length, 2);
  assert.deepEqual(r.tables.reductions.map((row) => row[0]), ['Tax loss: 2023-24 tax loss', 'Tax loss: Tax loss 2', 'Net capital loss: 2022-23 net capital loss',
    'Net capital loss: Net capital loss 2', 'Expenditure: Plant', 'Expenditure: Expenditure 2', 'Cost base: Shares', 'Cost base: Shares in an associate']);
  const excluded = dfPage({ 'excluded-1': 'yes' });
  assert.match(excluded.inputs, /^2025-26; debt Loan \(excluded, s 245-40\) \$100\.00/);
  assert.deepEqual(excluded.tables.debts[0].slice(0, 2), ['Loan', 'No']);
  assert.throws(() => dfPage({ partnership: 'yes' }), { code: 'debt_forgiveness.partnership' });
  assert.throws(() => dfPage({ attributable: 'yes' }), { code: 'debt_forgiveness.attributable_income' });
  assert.match(calculations.debtForgivenessInputsText({ ...calculations.debtForgivenessFormInput((name) => dfForm()[name] ?? ''), partnership: true,
    attributable_income: true }, dfAud), /^2025-26; a partnership; working out attributable income; /);
  assert.equal(calculations.debtForgivenessInputsText(dfCall([dfLoan('2.00', '0.00', { debtors: 1, forgone_by_creditor: '1.00',
    section_245_90_agreement: false })]),
    dfAud), '2025-26; debt Loan $2.00, amount offset $0.00, forgone by the creditor $1.00');
  assert.throws(() => dfPage({ 'debtors-1': 'two' }), { code: 'debt_forgiveness.debt_invalid' });
});

test('the debt forgiveness page cites Division 245 and says what it does not decide', () => {
  const html = calculatorInclude('debt-forgiveness');
  for (const words of ['compilation 268 (C2026C00471), read 30 November 2026', 'investments in associates last (ss 245-175 and 245-185)',
    'Any part left is disregarded (s 245-195)', 'It refuses a partnership', 'rounds half up to the cent (s 245-77)']) assert.ok(html.includes(words), words);
});

// The TOFA accruals page: ITAA 1997 ss 230-100, 230-130, 230-135, 230-170 and 230-455, ported from the
// australian-accounting `tofa-accruals` command (main at 709311b). Its rows read as the command's amounts; its
// INPUTS, ENGINE_LABELS and FORM_CALLS entries are registered beside the other pages', before the generic case tests.

// A refusal read as a value, so a rule broken in the engine fails an assertion and does not crash the test.
const tofaRefusal = (call) => { try { calculations.tofaAccruals(call); return null; } catch (e) { return e.code; } };
const TOFA_CODES = ['entity_type_invalid', 'threshold_input', 'elections_invalid', 'election_not_built', 'interval_invalid', 'term_invalid',
  'benefits_invalid', 'benefit_within_interval', 'accruals_not_chosen', 'approximation_not_confirmed', 'method_not_built', 'method_invalid',
  'rate_not_unique', 'rate_out_of_range', 'no_gain_or_loss'];

test('the TOFA accruals engine agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./tofa-accruals-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at 709311b/);
  assert.deepEqual([cases.length, cases.filter((c) => c.source.startsWith('AA test')).length, cases.filter((c) => c.refused).length], [823, 67, 202]);
  const codes = new Set();
  for (const { source, call, refused, message, command: _command, ...want } of cases) {
    if (refused) {
      codes.add(refused);
      assert.equal(tofaRefusal(call), refused, source);
      // The command's own refusals carry its words; the shared input and scope checks are the site's.
      if (refused.startsWith('tofa_accruals.')) assert.throws(() => calculations.tofaAccruals(call), { message }, source);
      continue;
    }
    let got;
    try { got = calculations.tofaAccruals(call); } catch (e) { assert.fail(`${source}: refused with ${e.code ?? e}`); }
    assert.deepEqual(got, want, source);
  }
  for (const code of TOFA_CODES) assert.ok(codes.has(`tofa_accruals.${code}`), code);
});

// The case the form opens on (AA's Chris Co loan, from the ATO's guide), edited.
const tofaCall = (f = () => {}) => {
  const v = structuredClone(shownCases['tofa-accruals'].rows[0].call[0]);
  f(v);
  return v;
};
const flow = (date, amount) => ({ date, amount });

test('every tofa-accruals refusal is a page refusal: one edit to the opening case each', () => {
  const short = (v) => Object.assign(v, { end: '2022-06-30', financial_benefits: [flow('2021-07-01', '-100.00'), flow('2022-06-30', '110.00')] });
  const edits = {
    entity_type_invalid: (v) => { v.entity_type = 'company'; },
    threshold_input: (v) => { delete v.assets; },
    elections_invalid: (v) => { v.elections = ['other']; },
    election_not_built: (v) => { v.elections = ['hedging']; },
    interval_invalid: (v) => { v.interval_months = 13; },
    term_invalid: (v) => { v.end = '2025-06-29'; },
    benefits_invalid: (v) => { v.financial_benefits[1].amount = '0.00'; },
    benefit_within_interval: (v) => { v.financial_benefits[1].date = '2023-01-01'; },
    accruals_not_chosen: (v) => { v.accruals_chosen = false; },
    approximation_not_confirmed: (v) => { v.method = 'straight_line'; },
    method_not_built: (v) => { v.method = 'effective_interest'; },
    method_invalid: (v) => { v.method = 'Compounding'; },
    rate_not_unique: (v) => { v.financial_benefits.push(flow('2022-06-30', '1.00'), flow('2023-06-30', '-1.00')); },
    rate_out_of_range: (v) => { v.financial_benefits[1].amount = '2560000.00'; },
    no_gain_or_loss: (v) => { v.financial_benefits[1].amount = '10000.00'; },
  };
  assert.deepEqual(Object.keys(edits).sort(), [...TOFA_CODES].sort());
  for (const [code, edit] of Object.entries(edits)) assert.equal(tofaRefusal(tofaCall(edit)), `tofa_accruals.${code}`, code);
  // A smaller entity's 12-month arrangement is outside Division 230, so its method is never read.
  const small = (v) => Object.assign(short(v), { aggregated_turnover: '1000000', assets: '2000000', financial_assets: '500000' });
  assert.equal(calculations.tofaAccruals(tofaCall((v) => { small(v); v.method = 'effective_interest'; })).division_230_applies, false);
  assert.equal(tofaRefusal(tofaCall((v) => { small(v); v.qualifying_security = 'yes'; })), 'input.flag_invalid');
  assert.equal(tofaRefusal(tofaCall((v) => { small(v); v.division_230_election = true; v.method = 'effective_interest'; })),
    'tofa_accruals.method_not_built');
});

// ryanduguid/australian-accounting packages/australian-tax-calculators/tests/gov_schemes.rs at 1c62498:
// Home Guarantee Scheme (First Home Guarantee and Family Home Guarantee), Housing Australia Investment Mandate
// Direction 2018 s 4A and Part 5A ss 29C, 29D, 29F, 29I, 29IB, 44 and 46 (compilation 22 F2026C00787, read 2 December 2026).
const hgFirstFacts = () => ({ no_property_10_years: true, adult_citizen_or_resident: true, eligible_lender: true,
  owner_occupied: true, principal_and_interest: true, term_30_years: true });
const hgFamilyFacts = () => ({ single_with_dependant: true, property_interest_allowed: true, no_relevant_interest: true,
  adult_citizen_or_resident: true, eligible_lender: true, owner_occupied: true, principal_and_interest: true, term_30_years: true });
const hgBase = () => ({ stream: 'first_home', area: 'nsw_capital_regional', issue_date: '2026-08-03',
  property_value: '1500000.00', loan_amount: '1425000.00', borrowers: 2, facts: hgFirstFacts(), year: '2026-27',
  scope_confirmed: true });

test('the Home Guarantee Scheme page reproduces the australian-accounting fixtures', () => {
  const run = (changes) => calculations.homeGuarantee({ ...hgBase(), ...changes });
  const out = run({});
  assert.deepEqual([out.price_cap, out.deposit, out.loan_to_value_ratio, out.eligible], ['1500000.00', '75000.00', '95.00', true]);
  const failed = (changes) => run(changes).conditions_not_met;
  assert.deepEqual(failed({ property_value: '1500000.01', loan_amount: '1400000.00' }), ['price_within_cap']);
  assert.deepEqual(failed({ loan_amount: '1200000.00' }), ['loan_to_value_ratio']);
  assert.deepEqual(failed({ loan_amount: '1425000.01' }), ['loan_to_value_ratio']);
  assert.deepEqual(failed({ borrowers: 3 }), ['borrowers']);
  const family = { stream: 'family_home', facts: hgFamilyFacts(), borrowers: 1,
    property_value: '500000.00', loan_amount: '490000.00', area: 'sa_other' };
  assert.deepEqual(failed(family), []);
  assert.deepEqual(failed({ ...family, borrowers: 2 }), ['borrowers']);
  // NT split before vs from 1 July 2026 (s 29F(1) items 14 and 14A).
  const before = run({ issue_date: '2026-06-30', area: 'nt', year: '2025-26', property_value: '700000.00', loan_amount: '630000.00' });
  assert.deepEqual([before.price_cap, before.conditions_not_met], ['600000.00', ['price_within_cap']]);
  const after = run({ issue_date: '2026-07-01', area: 'nt_capital', year: '2026-27', property_value: '700000.00', loan_amount: '630000.00' });
  assert.deepEqual([after.price_cap, after.eligible], ['750000.00', true]);
  const code = (changes) => { try { run(changes); } catch (e) { return e.code; } return 'none'; };
  assert.deepEqual([
    { issue_date: '2026-07-01', area: 'nt' },
    { issue_date: '2026-06-30', area: 'nt_other', year: '2025-26' },
    { issue_date: '2026-03-02', year: '2025-26' },
    { issue_date: '2026-03-02', year: '2025-26', loan_amount: '1200000.00' },
    { ...family, issue_date: '2026-03-02', year: '2025-26' },
    { issue_date: '2025-09-30', year: '2025-26' },
    { issue_date: '2025-12-01' },
    { stream: 'new_home' },
    { area: 'nowhere' },
    { property_value: '0.00' },
    { borrowers: 0 },
    { facts: { eligible_lender: true } },
    { facts: 'yes' },
    { stream: 'family_home' },
  ].map(code), [
    'home_guarantee.area_invalid', 'home_guarantee.area_invalid', 'home_guarantee.ratio_boundary',
    'home_guarantee.ratio_boundary', 'home_guarantee.ratio_boundary', 'home_guarantee.date_uncovered',
    'home_guarantee.date_invalid', 'home_guarantee.stream_invalid', 'home_guarantee.area_invalid',
    'home_guarantee.value_invalid', 'home_guarantee.borrowers_invalid', 'home_guarantee.facts_not_stated',
    'home_guarantee.facts_invalid', 'input.field_unknown',
  ]);
});

test('the Home Guarantee Scheme page agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./home-guarantee-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /command home-guarantee /);
  let refused = 0;
  let wider = 0;
  for (const { source, call, refused: code, ...want } of cases) {
    if (code === 'home_guarantee.date_uncovered' && typeof call?.issue_date === 'string' && call.issue_date > '2026-11-26') {
      wider += 1;
      const outcome = (given) => {
        try {
          const { issue_date: _day, ...rest } = calculations.homeGuarantee(given);
          return rest;
        } catch (e) { return e.code; }
      };
      assert.deepEqual(outcome(call), outcome({ ...call, issue_date: '2026-11-26' }), source);
      continue;
    }
    if (code) {
      refused += 1;
      assert.throws(() => calculations.homeGuarantee(call), { code }, source);
      continue;
    }
    let got;
    assert.doesNotThrow(() => {
      const { year: _year, ...rest } = calculations.homeGuarantee(call);
      got = rest;
    }, source);
    assert.deepEqual({ period: call.year, ...got }, want, source);
  }
  assert.ok(cases.length >= 300 && refused >= 100 && cases.length - refused >= 100 && wider >= 1,
    `${cases.length} cases, ${refused} refused, ${wider} wider`);
});

test('the worked Home Guarantee Scheme example is separate from the unanswered form and handles all UI branches', () => {
  const html = calculatorInclude('home-guarantee');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)"(?: note="([^"]*)")? %\}/);
  const fields = formDefaults(html);
  const aud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  for (const name of Object.keys(hgConfirmed)) assert.equal(fields[name], '', name);
  assert.throws(() => calculations.homeGuaranteeResult((name) => fields[name] ?? '', aud), { code: 'home_guarantee.facts_not_stated' });
  const answered = { ...fields, ...hgConfirmed };
  const result = calculations.homeGuaranteeResult((name) => answered[name] ?? '', aud);
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  const familyOut = calculations.homeGuaranteeResult((name) => ({ ...fields, ...hgFamilyConfirmed, stream: 'family_home',
    borrowers: '2', value: '500000', loan: '490000', area: 'sa_other' })[name] ?? '', aud);
  assert.equal(familyOut.rows[1][1], 'No');
  assert.equal(familyOut.rows.at(-1)[1], 'borrowers');
  assert.equal(calculations.homeGuaranteeResult((name) => ({ ...answered, borrowers: '1' })[name] ?? '', aud).inputs
    .includes('1 borrower,'), true);
  assert.match(calculations.homeGuaranteeInputsText({ ...hgBase(), stream: 'custom', area: 'mars', borrowers: 2 }, aud),
    /^2026-27 custom; mars,/);
  // Pre-1 July 2026 boundary ratio refuses 80% and 95%/98%, whilst 1 July 2026+ admits >80% to <=top%.
  assert.throws(() => calculations.homeGuarantee({ ...hgBase(), issue_date: '2026-06-30', year: '2025-26' }),
    { code: 'home_guarantee.ratio_boundary' });
  assert.equal(calculations.homeGuarantee({ ...hgBase(), issue_date: '2026-11-27' }).issue_date, '2026-11-27');
  assert.equal(calculations.homeGuarantee({ ...hgBase(), issue_date: '2027-06-30' }).issue_date, '2027-06-30');
  assert.throws(() => calculations.homeGuarantee({ ...hgBase(), issue_date: '2025-09-30', year: '2025-26' }), (err) => err.code === 'home_guarantee.date_uncovered' && /to 30 June 2027\.$/.test(err.message) && !err.message.includes('26 November 2026'));
  assert.equal(calculations.homeGuarantee({ ...hgBase(), property_value: '300000.00', loan_amount: '310000.00' }).deposit, '-10000.00');
  assert.equal(calculations.homeGuarantee({ ...hgBase(), property_value: '500000.00', loan_amount: '450005.00' }).loan_to_value_ratio, '90.00');
});

test('TOFA accruals follow the ATO guide: 20% compounding on the Chris Co loan, 10% on the Iron Co bond', () => {
  const r = calculations.tofaAccruals(tofaCall());
  assert.deepEqual([r.rates.rate_of_return_per_interval, r.intervals.map((i) => i.accrual), r.amounts.overall_gain_or_loss],
    ['0.200000000000', ['2000.00', '2400.00', '2880.00', '3456.00'], '10736.00']);
  assert.deepEqual(r.intervals.map((i) => i.closing_balance), ['12000.00', '14400.00', '17280.00', '0.00']);
  const iron = calculations.tofaAccruals(tofaCall((v) => Object.assign(v, { start: '2021-01-01', end: '2023-12-31', year: '2020-21',
    financial_benefits: [flow('2021-01-01', '-100.00'), flow('2023-12-31', '133.10')] })));
  assert.deepEqual([iron.intervals.map((i) => i.accrual), iron.income_years.map((y) => y.compounding)],
    [['10.00', '11.00', '12.10'], ['4.96', '10.49', '11.55', '6.10']]);
});

test('the TOFA accruals form passes the command the call its fields describe', () => {
  const html = calculatorInclude('tofa-accruals');
  const fields = formDefaults(html);
  assert.deepEqual(FORM_CALLS.tofaAmounts(fields)[0], shownCases['tofa-accruals'].rows[0].call[0]);
  const form = (change) => calculations.tofaFormInput((name) => ({ ...fields, ...change })[name] ?? '');
  const person = form({ entity: 'individual', elective: 'hedging', benefits: '2021-07-01 | -100.00\n\n 2022-06-30|110.00 \n2023-01-01' });
  assert.deepEqual([Object.hasOwn(person, 'assets'), person.elections, person.financial_benefits],
    [false, ['hedging'], [flow('2021-07-01', '-100.00'), flow('2022-06-30', '110.00'), { date: '2023-01-01', amount: undefined }]]);
  assert.equal(tofaRefusal({ ...person, elections: [] }), 'tofa_accruals.benefits_invalid');
  // A third cell is passed on, so the command refuses the row rather than reading its first 2 cells.
  const extra = form({ benefits: '2021-07-01 | -10000.00\n2025-06-30 | 20736.00 | 500' });
  assert.deepEqual(extra.financial_benefits[1], { date: '2025-06-30', amount: '20736.00', extra: '500' });
  assert.equal(tofaRefusal(extra), 'tofa_accruals.benefits_invalid');
  const shown = (r) => [r.inputs, r.rows.map((row) => row.join('|')).join(';'), String(r.principal)];
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" %\}/).slice(1);
  assert.deepEqual(shown(calculations.tofaResult((name) => fields[name] ?? '', tofaAud)), example);
  // Each select offers what the command takes; the interval select every length from 1 to 12 months.
  const options = (name) => [...html.match(new RegExp(`<select name="${name}"[^>]*>(.*?)</select>`, 's'))[1].matchAll(/value="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(options('entity'), calculations.TOFA_ENTITIES);
  assert.deepEqual(options('elective'), ['none', ...calculations.TOFA_ELECTIONS]);
  assert.deepEqual(options('interval').map(Number).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(options('year'), [...calculations.TOFA_YEARS].reverse());
});

test('the TOFA accruals page shows the exclusion, both spreads and each interval', () => {
  const fields = formDefaults(calculatorInclude('tofa-accruals'));
  const page = (change) => calculations.tofaResult((name) => ({ ...fields, ...change })[name] ?? '', tofaAud);
  const out = page({ turnover: '1000000', assets: '2000000', financial: '500000', qualifying: 'no' });
  assert.deepEqual([out.rows, out.principal, out.note], [[['Division 230', 'Does not apply (section 230-455(1))']], 0,
    calculations.tofaAccruals(tofaCall((v) => Object.assign(v, { aggregated_turnover: '1000000', assets: '2000000', financial_assets: '500000',
      qualifying_security: false }))).reason]);
  const line = page({ method: 'straight_line', approximation: 'yes' });
  assert.deepEqual(line.rows.slice(2).map((r) => r[1]), ['$2,682.16', '$2,682.17', '$2,689.51', '$2,682.16']);
  assert.deepEqual(line.tables.years[0], ['2021-22', '$2,000.00', '$2,682.16']);
  const compound = page({});
  assert.deepEqual([compound.tables.intervals[3], compound.tables.years[0]],
    [['4', '2024-07-01 to 2025-06-30', '$17,280.00', '$3,456.00', '$20,736.00', '$0.00'], ['2021-22', '$2,000.00', '']]);
  // The command's '-0.00' for a year's share of a 1 cent loss shows as nil.
  const cent = page({ end: '2051-06-30', benefits: '2021-07-01 | -1000000000.00\n2051-06-30 | 999999999.99' });
  assert.deepEqual([cent.rows[0][1], cent.rows[2]], ['-$0.01', ['Gain or loss for 2021-22', '$0.00']]);
  assert.match(calculations.tofaInputsText({ ...tofaCall(), entity_type: 'trust' }, tofaAud), /^2021-22; trust with aggregated turnover/);
  assert.match(calculations.tofaInputsText(tofaCall((v) => { v.entity_type = 'individual'; v.qualifying_security = false; }), tofaAud),
    /^2021-22; an individual; 2 financial benefits from 2021-07-01 to 2025-06-30 in 12-month intervals; compounding$/);
  assert.deepEqual(calculations.tofaAmounts(tofaCall((v) => Object.assign(v, { aggregated_turnover: '1000000', assets: '2000000',
    financial_assets: '500000', qualifying_security: false }))), { division_230_applies: false });
});

test('the TOFA accruals page states the sections it applies and what it leaves out', () => {
  const html = calculatorInclude('tofa-accruals');
  for (const words of ['section 230-455(1) to (9), compilation 268', 'sections 230-100(2), (4) and (5), 230-105, 230-115 and 230-130(1)',
    'section 230-135(2) to (8)', 'section 230-140(3)', 'section 230-170(1) and (2)', 'subsection (6)(b)', 'Subdivisions 230-C to 230-F',
    'the realisation method (section 230-180)', 'sections 230-185 to 230-200', 'Subdivision 230-G', 'section 230-135(6A)',
    'shorter than the rest', 'It takes up to 361 benefits and 360 intervals.', 'the income year before the one you start to have',
    'section 230-455(5)', 'any of the limits of section 230-455(2) to (4)', 'Division 16E of Part III', 'section 230-450',
    'sections 230-465 to 230-481', 'running balancing adjustments (section 230-175)', 'section 230-100(4)(c)'])
    assert.ok(html.includes(words), words);
});

// ITAA 1997 Subdivisions 126-A, 152-E and 122-A (Compilation No. 268), read 1 December 2026.
const ROLLOVER_CODES = ['not_available', 'pre_cgt', 'facts_invalid', 'rollover_invalid'];

test('the CGT roll-overs engine agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./cgt-rollover-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at fb4f1cf/);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 66);
  assert.equal(cases.length, 506);
  let refused = 0;
  const seen = new Set();
  for (const { source, call, refused: code, message, ...want } of cases) {
    let got;
    try {
      const { warnings: _w, authority: _a, shares_authority: _sa, company_authority: _ca, ...rest } = calculations.cgtRollover(call);
      got = rest;
    } catch (e) {
      got = { refused: e.code, message: e.message };
    }
    if (code) {
      refused += 1;
      seen.add(code);
    }
    const expected = code ? { refused: code, message: code.startsWith('cgt_') ? message : got.message } : want;
    assert.deepStrictEqual(got, expected, source);
  }
  assert.equal(refused, 329);
  for (const code of ROLLOVER_CODES) assert.ok(seen.has(`cgt_rollover.${code}`), code);
});

const mbCall = (facts = {}, year = '2025-26') => ({
  rollover: 'marriage_breakdown', year, scope_confirmed: true,
  facts: { transferor: 'individual', event: 'A1', event_date: '2025-11-03', basis: 'court_order', trading_stock: false,
    transferor_acquired: '2012-05-14', cost_base: '10000.00', reduced_cost_base: '10000.00', asset_class: 'ordinary', ...facts },
});
const sbCall = (facts = {}, year = '2025-26') => ({
  rollover: 'small_business', year, scope_confirmed: true,
  facts: { basic_conditions_met: true, capital_gain: '25000.00', disregarded: '20000.00', last_cgt_event: '2025-09-30', ...facts },
});
const coCall = (facts = {}, year = '2025-26') => ({
  rollover: 'wholly_owned_company', year, scope_confirmed: true,
  facts: { transferor: 'individual', case: 'asset', conditions_met: true, event_date: '2026-02-01', shares: 3,
    assets: [{ label: 'Land', acquired: '2018-03-01', asset_class: 'ordinary', cost_base: '100.00', reduced_cost_base: '50.00',
      market_value: '200.00', precluded: false }], ...facts },
});

test('CGT roll-overs checks warnings, authorities, signed nil, earnout bounds and half-cent share rounding', () => {
  // Creation case: company transferor emits company/trustee warning; individual emits none.
  const d1Ind = calculations.cgtRollover({ rollover: 'marriage_breakdown', year: '2025-26', scope_confirmed: true,
    facts: { transferor: 'individual', event: 'D1', event_date: '2025-11-03', basis: 'court_order', expenditure: '500.00' } });
  assert.deepEqual([d1Ind.warnings, d1Ind.asset_class, d1Ind.amounts], [[], 'ordinary', { cost_base: '500.00', reduced_cost_base: '500.00' }]);
  const f1Co = calculations.cgtRollover({ rollover: 'marriage_breakdown', year: '2025-26', scope_confirmed: true,
    facts: { transferor: 'company', event: 'F1', event_date: '2025-11-03', basis: 'court_order', expenditure: '-0.00' } });
  assert.equal(f1Co.warnings.length, 1);
  assert.match(f1Co.warnings[0], /s 126-15\(2\) to \(4\)/);
  assert.equal(f1Co.amounts.cost_base, '-0.00');

  // Disposal case with pre-1999-09-21 acquisition and trustee transferor carries all 3 marriage_breakdown warnings; loss disregarded.
  const idx = calculations.cgtRollover(mbCall({ transferor: 'trustee', transferor_acquired: '1999-09-21', capital_proceeds: '8000.00',
    reduced_cost_base: '9000.00' }));
  assert.equal(idx.warnings.length, 3);
  assert.deepEqual([idx.amounts.disregarded_capital_gain, idx.amounts.disregarded_capital_loss], ['0.00', '1000.00']);

  // Small business: 29 Feb leap-day anniversary rolls to 1 March in non-leap years; earnout extension capped vs 2y.
  const leap = calculations.cgtRollover(sbCall({ last_cgt_event: '2024-02-29' }, '2023-24'));
  assert.deepEqual(leap.replacement_asset_period, { from: '2023-03-01', to: '2026-03-01' });
  assert.equal(leap.warnings.length, 3);
  const earnShort = calculations.cgtRollover(sbCall({ earnout_latest_due: '2026-06-30' }));
  assert.equal(earnShort.replacement_asset_period.to, '2027-09-30');
  const earnLong = calculations.cgtRollover(sbCall({ earnout_latest_due: '2028-06-30' }));
  assert.equal(earnLong.replacement_asset_period.to, '2028-12-30');
  const fullRep = calculations.cgtRollover(sbCall({ replacement_assets: [
    { label: 'Shop', date: '2025-09-30', first_element_cost_base: '407', qualifies: true },
    { label: 'Fitout', date: '2026-01-15', first_element_cost_base: '20000', fourth_element_expenditure: '500', qualifies: true },
  ] }));
  assert.deepEqual([fullRep.cgt_event, fullRep.amounts.capital_gain_at_period_end, fullRep.replacement_assets[0].amount_incurred,
    fullRep.warnings.length], [null, '0.00', '407', 2]);
  const j5 = calculations.cgtRollover(sbCall({ replacement_assets: [
    { label: 'Other', date: '2026-01-15', first_element_cost_base: '30000.00', qualifies: false },
  ] }));
  assert.deepEqual([j5.cgt_event, j5.amounts.capital_gain_at_period_end, j5.warnings.length], ['J5', '20000.00', 3]);

  // Wholly-owned company: half-cent per-share rounding ($1.00 / 3 = $0.33; $2.00 / 3 = $0.67), reduced floored at 0.00, 1999 indexation + precluded + proceeds warnings.
  const coTie = calculations.cgtRollover(coCall({ liabilities: '-0.00', assets: [
    { label: 'L1', acquired: '1999-09-21', asset_class: 'ordinary', cost_base: '1.00', reduced_cost_base: '2.00',
      market_value: '5.00', precluded: false, capital_proceeds: '-0.00' },
  ] }));
  assert.deepEqual([coTie.amounts.cost_base_per_share, coTie.amounts.reduced_cost_base_per_share], ['0.33', '0.67']);
  assert.equal(coTie.warnings.length, 3);
  const coFloor = calculations.cgtRollover(coCall({ case: 'business', shares: 2, liabilities: '80.00', assets: [
    { label: 'Stock', acquired: '2020-01-01', asset_class: 'ordinary', cost_base: '20.00', reduced_cost_base: '20.00',
      market_value: '20.00', precluded: true },
    { label: 'Land', acquired: '2020-01-01', asset_class: 'ordinary', cost_base: '80.00', reduced_cost_base: '10.00',
      market_value: '100.00', precluded: false },
  ] }));
  assert.deepEqual([coFloor.amounts.shares_cost_base, coFloor.amounts.shares_reduced_cost_base, coFloor.warnings.length], ['20.00', '0.00', 2]);
  assert.throws(() => calculations.cgtRollover(coCall({ liabilities: '100.01' })), { code: 'cgt_rollover.not_available' });
  assert.throws(() => calculations.cgtRollover(coCall({ assets: [
    { label: 'L1', acquired: '1985-09-19', asset_class: 'ordinary', cost_base: '100', reduced_cost_base: '100', market_value: '100', precluded: false },
  ] })), { code: 'cgt_rollover.pre_cgt' });
  assert.throws(() => calculations.cgtRollover(mbCall({ event: 'B1', title_passes: false })), { code: 'cgt_rollover.not_available' });
});

const cgtRoAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const cgtRoForm = () => formDefaults(calculatorInclude('cgt-rollover'));
const cgtRoPage = (more = {}) => calculations.cgtRolloverResult((name) => ({ ...cgtRoForm(), ...more })[name] ?? '', cgtRoAud);

test('the CGT roll-overs page opens on its worked example and handles every branch and table', () => {
  const html = calculatorInclude('cgt-rollover');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/);
  const result = cgtRoPage();
  assert.deepEqual([result.inputs, result.rows.map((r) => r.join('|')).join(';'), String(result.principal), result.note], example.slice(1));
  assert.match(html.match(/<input[^>]*/)[0], /name="rollover"/);

  // Marriage breakdown: agreement basis, B1 event, creation event, and no proceeds.
  const b1 = cgtRoPage({ 'mb-event': 'B1', 'mb-basis': 'financial_agreement', 'mb-proceeds': '', 'mb-cost-base': '-0.00',
    'mb-reduced-cost-base': '0.00' });
  assert.deepEqual([b1.rows.length, b1.rows[0][1]], [5, '$0.00']);
  const d2 = cgtRoPage({ 'mb-event': 'D2', 'mb-basis': 'arbitral_award' });
  assert.equal(d2.rows.length, 5);
  assert.match(d2.inputs, /expenditure \$500\.00$/);

  // Small business: default replacement assets (J6), with earnout + no replacement assets (nil tables).
  const sb = cgtRoPage({ rollover: 'small_business' });
  assert.equal(sb.tables.replacement.length, 2);
  assert.equal(sb.rows[4][1], 'CGT event J6 on 2027-09-30');
  const sbEmpty = cgtRoPage({ rollover: 'small_business', 'sb-replacement-assets': '\n', 'sb-earnout-due': '2028-06-30' });
  assert.deepEqual([sbEmpty.tables, sbEmpty.rows[4][1]], [undefined, 'Not worked: no replacement assets stated']);
  assert.match(sbEmpty.inputs, /earnout due 2028-06-30; 0 replacement assets/);
  const sbOne = cgtRoPage({ rollover: 'small_business', 'sb-replacement-assets': 'Shop | 2026-03-01 | 20000 | | | yes' });
  assert.equal(sbOne.rows[4][1], 'No CGT event J5 or J6 (disregarded gain met)');
  assert.match(sbOne.inputs, /; 1 replacement asset$/);

  // Wholly-owned company: business (precluded + non-precluded) and single asset with proceeds.
  const coBiz = cgtRoPage({ rollover: 'wholly_owned_company' });
  assert.equal(coBiz.tables.company.length, 4);
  assert.equal(coBiz.tables.company[0][1], 'Precluded');
  const coAsset = cgtRoPage({ rollover: 'wholly_owned_company', 'co-case': 'asset', 'co-shares': '1', 'co-liabilities': '',
    'co-assets': 'Land | 2018-03-01 | ordinary | 300000.00 | 300000.00 | 400000.00 | no | 400000.00' });
  assert.deepEqual([coAsset.tables.company[0][5], coAsset.rows[5][1]], ['$100,000.00', '$100,000.00']);
  assert.match(coAsset.inputs, /; 1 share; 1 asset$/);

  // Out-of-scope note coverage on the HTML page and short line defaults.
  assert.throws(() => cgtRoPage({ rollover: 'small_business', 'sb-replacement-assets': 'Shop' }), { code: 'cgt_parcels.fact_invalid' });
  assert.throws(() => cgtRoPage({ rollover: 'wholly_owned_company', 'co-assets': 'Land' }), { code: 'cgt_parcels.fact_invalid' });
  for (const words of ['Compilation No. 268', 'read 1 December 2026', 'Subdivision 126-A', 'Subdivision 152-E', 'Subdivision 122-A',
    'Subdivision 122-B', 'Subdivision 124-M scrip for scrip', 'Division 615 business restructures', 'CGT event J2']) {
    assert.ok(html.includes(words), words);
  }
});

// AASB 112 paras 5 and 17 (compilation 7, F2023C00930) and ITAA 1997 ss 4-15, 36-10 and 36-17, read 1 December 2026.
test('the book-to-tax engine agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./book-to-tax-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at f8195c1 /);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 35);
  assert.equal(cases.length, 150);
  let refused = 0;
  for (const { source, call, refused: code, message, ...want } of cases) {
    let got;
    try {
      got = calculations.bookToTax(call);
    } catch (e) {
      got = { refused: e.code, message: e.message };
    }
    if (code) refused += 1;
    // The command's own refusals keep its message; the shared input refusals are compared by code.
    const expected = code ? { refused: code, message: code.startsWith('book_to_tax.') ? message : got.message } : want;
    assert.deepStrictEqual(got, expected, source);
  }
  assert.equal(refused, 70);
});

const b2tCall = (profit, adjustments, more = {}) => ({ accounting_profit: profit, adjustments, net_exempt_income: '0.00', opening_tax_losses: '0.00',
  tax_losses_deducted: '0.00', loss_carry_back: false, excess_franking_offsets: false, subdivision_165_b: false, tax_consolidated_group: false,
  year: '2025-26', scope_confirmed: true, ...more });
const b2tLine = (difference, effect, amount, label = `${difference} ${effect}`) => ({ label, difference, effect, amount });

test('book-to-tax works s 36-17(3) and (4) and keeps the command\'s exponents and signed nil', () => {
  const a = (call) => calculations.bookToTax(call).amounts;
  // Subsection (4): deductions exceed income by 3,000, net exempt income 5,000 falls to 2,000 and absorbs 2,000 of the losses.
  const four = a(b2tCall('-3000.00', [], { net_exempt_income: '5000.00', opening_tax_losses: '9000.00' }));
  assert.deepEqual([four.excess_deductions, four.net_exempt_income_left, four.tax_losses_against_exempt_income, four.tax_loss_for_year,
    four.closing_tax_losses, four.taxable_income], ['3000.00', '2000.00', '2000.00', '0.00', '7000.00', '0.00']);
  // Nil net income: neither subsection applies, so net exempt income absorbs nothing.
  assert.equal(a(b2tCall('0.00', [], { net_exempt_income: '5000.00', opening_tax_losses: '9000.00' })).tax_losses_against_exempt_income, '0.00');
  const r = calculations.bookToTax(b2tCall('-0.00', [b2tLine('temporary', 'add', '5')], { opening_tax_losses: '-0.00' }));
  assert.deepEqual([r.adjustments[0].amount, r.deferred_tax.accounting_profit, r.deferred_tax.opening_unused_tax_losses], ['5', '-0.00', '-0.00']);
  assert.equal(r.amounts.net_taxable_temporary_difference_change, '-5.00');
  assert.throws(() => calculations.bookToTax(b2tCall('10', [], { opening_tax_losses: '50.0', tax_losses_deducted: '10.01' })),
    { code: 'book_to_tax.losses_deducted_invalid', message: /^tax_losses_deducted, 10\.01, is more than the company can choose: 10, / });
  for (const [key, code] of [['loss_carry_back', 'book_to_tax.loss_carry_back'], ['excess_franking_offsets', 'book_to_tax.excess_franking_offsets'],
    ['subdivision_165_b', 'book_to_tax.subdivision_165_b'], ['tax_consolidated_group', 'book_to_tax.tax_consolidated_group'],
    ['exempt_shipping_income', 'book_to_tax.exempt_shipping_income']]) {
    assert.throws(() => calculations.bookToTax(b2tCall('1.00', [], { [key]: true })), { code });
  }
  assert.equal(a(b2tCall('1.00', [], { exempt_shipping_income: false })).taxable_income, '1.00');
  assert.throws(() => calculations.bookToTax(b2tCall('-100.00', [], { net_exempt_income: '100.00', exempt_shipping_income: true })),
    { code: 'book_to_tax.exempt_shipping_income', message: /s 36-10\(5\).*s 36-17\(4A\)/ });
  assert.throws(() => calculations.bookToTax(b2tCall('1.00', [], { exempt_shipping_income: 'yes' })),
    { code: 'input.flag_invalid', message: 'exempt_shipping_income must be a boolean.' });
  const protoLine = { label: 'Inherited', difference: 'permanent', effect: 'add', amount: '1.00' };
  assert.throws(() => calculations.bookToTax(b2tCall('1.00', [Object.create(protoLine)])), { code: 'book_to_tax.adjustment_invalid' });
  assert.throws(() => calculations.bookToTax(b2tCall('1.00', [Object.assign(Object.create(protoLine), { label: 'Own' })])),
    { code: 'book_to_tax.adjustment_invalid' });
  assert.throws(() => calculations.bookToTax(b2tCall('1.00', [{ ...b2tLine('permanent', 'add', '1.00'), note: 'x', aside: 'y' }])),
    { message: 'adjustment 1: note is not taken; give label, difference, effect and amount.' });
  assert.throws(() => calculations.bookToTax(b2tCall('1.00', [b2tLine('permanent', 'add', '1.00', 'x'.repeat(201))])),
    { code: 'book_to_tax.adjustment_invalid' });
  assert.equal(calculations.bookToTax(b2tCall('1.00', [b2tLine('permanent', 'add', '1.00', 'é'.repeat(200))])).amounts.permanent_additions, '1.00');
});

const b2tAud = (value) => value.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const b2tBrowserAud = (value) => b2tAud(value).replace(/^-/, '−');
const b2tForm = () => formDefaults(calculatorInclude('book-to-tax'));
const b2tPage = (more = {}, aud = b2tAud) => calculations.bookToTaxResult((name) => ({ ...b2tForm(), ...more })[name] ?? '', aud);

test('the book-to-tax page states the example its form works on arrival', () => {
  const html = calculatorInclude('book-to-tax');
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" %\}/);
  const result = b2tPage();
  assert.deepEqual([result.inputs, result.rows.map((row) => row.join('|')).join(';'), String(result.principal)], example.slice(1));
});

test('the book-to-tax page sends each fact and line, and keeps BigInt AUD precision and minus sign conventions', () => {
  for (const [name, code] of [['carry_back', 'loss_carry_back'], ['franking', 'excess_franking_offsets'], ['continuity', 'subdivision_165_b'],
    ['consolidated', 'tax_consolidated_group'], ['shipping', 'exempt_shipping_income']]) {
    assert.throws(() => b2tPage({ [name]: 'yes' }), { code: `book_to_tax.${code}` });
  }
  assert.throws(() => b2tPage({ adjustments: 'Fines | permanent | add | 1.00 | extra' }), { code: 'book_to_tax.adjustment_invalid' });
  const nil = b2tPage({ profit: '-0.00', adjustments: '\n\n', opening: '0.00', deducted: '0.00' });
  assert.equal(nil.inputs, '2025-26; accounting profit $0.00; net exempt income $0.00; earlier tax losses $0.00; tax losses chosen $0.00');
  assert.deepEqual(nil.rows[0], ['Taxable income', '$0.00']);
  // M2: 0.01 + 100 x 1000000000000 exceeds IEEE-754 safe integers; BigInt keeps $...01 instead of Number's $...02.
  const large = b2tPage({
    profit: '0.01',
    adjustments: 'Trillion | permanent | add | 1000000000000\n'.repeat(100),
    opening: '0.00',
    deducted: '0.00',
  });
  assert.deepEqual(large.rows[0], ['Taxable income', '$100,000,000,000,000.01']);
  assert.ok(large.inputs.includes('Trillion (permanent, add) $1,000,000,000,000.00;'));
  const bigLoss = {
    profit: '-0.01',
    adjustments: 'Trillion loss | permanent | subtract | 1000000000000\n'.repeat(100),
    opening: '0.00',
    deducted: '0.00',
  };
  assert.deepEqual(b2tPage(bigLoss, b2tAud).rows[1], ['Net income before tax losses', '-$100,000,000,000,000.01']);
  assert.deepEqual(b2tPage(bigLoss, b2tBrowserAud).rows[1], ['Net income before tax losses', '−$100,000,000,000,000.01']);
  assert.equal(b2tPage({ profit: '-0.01', adjustments: '', opening: '0.00', deducted: '0.00' }, b2tBrowserAud).rows[1][1], '−$0.01');
  assert.equal(calculations.bookToTaxInputsText({
    year: '2025-26',
    accounting_profit: '',
    adjustments: [{ label: 'Short', difference: 'permanent', effect: 'add', amount: '5' }],
    net_exempt_income: '5.5',
    opening_tax_losses: '0',
    tax_losses_deducted: '-0.00',
    loss_carry_back: false,
    excess_franking_offsets: false,
    subdivision_165_b: false,
    tax_consolidated_group: false,
    exempt_shipping_income: false,
    scope_confirmed: true,
  }, undefined), '2025-26; accounting profit $0.00; Short (permanent, add) $5.00; net exempt income $5.50; earlier tax losses $0.00; tax losses chosen $0.00');
  assert.match(calculations.bookToTaxInputsText({ year: '2025-26', accounting_profit: '1', adjustments: [],
    opening_tax_losses: '0', tax_losses_deducted: '0' }, undefined), /; net exempt income \$0\.00;/);
});

test('the book-to-tax page cites its sources and says what it does not cover', () => {
  const html = calculatorInclude('book-to-tax');
  for (const words of ['sections 36-10 and 36-17(2) to (4)', 'sections 36-10(5) and 36-17(4A)', 'Subdivision 165-A',
    'Eligible earlier tax losses not yet used (Subdivision 165-A) (AUD)', 'in this income year (Subdivision 165-B)',
    'AASB 112 <em>Income Taxes</em> paragraphs 5 and 17, compilation 7', 'worksheet 2: other reconciliation items',
    'read 1 December 2026', 'It refuses a loss carried back under Division 160',
    'net exempt income that includes exempt shipping income (sections 36-10(5) and 36-17(4A))',
    'balance-sheet temporary differences outside profit or loss']) assert.ok(html.includes(words), words);
});

const ptmRefusal = (call) => { try { calculations.payrollTaxMonthly(call); return null; } catch (e) { return e.code; } };
const PTM_CODES = ['jurisdiction_invalid', 'month_invalid', 'grouped', 'part_year', 'last_period', 'estimate_invalid',
  'interstate_unworked', 'regional_discount', 'deduction_above_cap', 'surcharge_negative', 'nomination_above_wages',
  'rate_unset', 'rate_unsettled'];

test('the monthly payroll tax engine agrees with australian-accounting on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./payroll-tax-monthly-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at 1c62498c/);
  assert.deepEqual([cases.length, cases.filter((c) => c.refused).length], [588, 208]);
  const codes = new Set();
  for (const { source, call, refused, message, command: _command, ...want } of cases) {
    if (refused) {
      codes.add(refused);
      assert.equal(ptmRefusal(call), refused, source);
      if (refused.startsWith('payroll_tax_monthly.')) assert.throws(() => calculations.payrollTaxMonthly(call), { message }, source);
      continue;
    }
    let got;
    try { got = calculations.payrollTaxMonthly(call); } catch (e) { assert.fail(`${source}: refused with ${e.code ?? e}`); }
    assert.deepEqual(got, want, source);
  }
  for (const code of PTM_CODES) assert.ok(codes.has(`payroll_tax_monthly.${code}`), code);
});

const ptmCall = (over = {}) => ({ ...structuredClone(shownCases['payroll-tax-monthly'].rows[0].call[0]), ...over });

test('every monthly payroll tax refusal code is triggered explicitly with its statutory message', () => {
  const edits = {
    jurisdiction_invalid: { jurisdiction: 'au-nsw' },
    month_invalid: { month: '2026-06' },
    grouped: { group_member: true },
    part_year: { employed_all_year: false },
    last_period: { month: '2027-06' },
    estimate_invalid: { estimated_taxable_wages: '0' },
    interstate_unworked: { interstate_wages: '1' },
    regional_discount: { jurisdiction: 'qld', regional_employer: true, previous_interstate_wage_payer: false },
    deduction_above_cap: { jurisdiction: 'nt', stated_deduction: '208333.34' },
    surcharge_negative: { jurisdiction: 'vic', regional_employer: false, taxable_wages: '100', interstate_wages: '100000',
      estimated_taxable_wages: '10000000', estimated_interstate_wages: '5000000' },
    nomination_above_wages: { jurisdiction: 'wa', taxable_wages: '50000', interstate_wages: '10000',
      estimated_interstate_wages: '120000', stated_deduction: '50000.01' },
    rate_unset: { jurisdiction: 'act', taxable_wages: '100000', interstate_wages: '40000',
      estimated_taxable_wages: '600000', estimated_interstate_wages: '1200000', stated_deduction: '40000' },
    rate_unsettled: { jurisdiction: 'nt', taxable_wages: '5000000', interstate_wages: '4000000',
      estimated_taxable_wages: '60000000', estimated_interstate_wages: '40000000', stated_deduction: '100000' },
  };
  assert.deepEqual(Object.keys(edits).sort(), [...PTM_CODES].sort());
  for (const [code, over] of Object.entries(edits)) assert.equal(ptmRefusal(ptmCall(over)), `payroll_tax_monthly.${code}`, code);
  assert.equal(ptmRefusal(ptmCall({ jurisdiction: 'vic', regional_employer: false, taxable_wages: '150000',
    interstate_wages: '0', stated_deduction: '10000' })), 'input.field_unknown');
  assert.equal(ptmRefusal(ptmCall({ jurisdiction: 'wa', interstate_wages: '1000' })), 'input.missing_field');
  assert.equal(ptmRefusal(ptmCall({ jurisdiction: 'qld', regional_employer: false, previous_interstate_wage_payer: false,
    month: '2027-06' })), 'payroll_tax_monthly.last_period');
  assert.equal(ptmRefusal(ptmCall({ jurisdiction: 'tas', interstate_wages: '0', estimated_interstate_wages: '1' })),
    'payroll_tax_monthly.interstate_unworked');
});

test('the monthly payroll tax form and result match the page example and cover all conditional branches', () => {
  const html = calculatorInclude('payroll-tax-monthly');
  const fields = formDefaults(html);
  assert.deepEqual(FORM_CALLS.payrollMonthlyAmounts(fields)[0], shownCases['payroll-tax-monthly'].rows[0].call[0]);
  const form = (change) => calculations.payrollMonthlyFormInput((name) => ({ ...fields, ...change })[name] ?? '');
  const qldInter = form({ jurisdiction: 'qld', interstate: '10000', 'estimated-interstate': '120000',
    'stated-deduction': '50000', 'primary-threshold': '500000', 'additional-threshold': '5000000', 'previous-interstate': 'yes' });
  assert.equal(Object.hasOwn(qldInter, 'previous_interstate_wage_payer'), false);
  assert.deepEqual([qldInter.stated_deduction, qldInter.stated_primary_threshold, qldInter.stated_additional_threshold],
    ['50000', '500000', '5000000']);
  const qldLocal = form({ jurisdiction: 'qld', interstate: '0', 'previous-interstate': 'yes', 'primary-threshold': '', 'additional-threshold': '' });
  assert.equal(qldLocal.previous_interstate_wage_payer, true);
  assert.equal(Object.hasOwn(qldLocal, 'stated_primary_threshold'), false);
  const waLocal = form({ jurisdiction: 'wa', interstate: '0', 'estimated-interstate': '0', 'stated-deduction': '10000' });
  assert.equal(Object.hasOwn(waLocal, 'stated_deduction'), false);
  const waInter = form({ jurisdiction: 'wa', interstate: '0', 'estimated-interstate': '1000', 'stated-deduction': '10000' });
  assert.equal(waInter.stated_deduction, '10000');

  const shown = (r) => [r.inputs, r.rows.map((row) => row.join('|')).join(';'), String(r.principal), r.note];
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/).slice(1);
  assert.deepEqual(shown(calculations.payrollMonthlyResult((name) => fields[name] ?? '', tofaAud)), example);
  const qldRes = calculations.payrollMonthlyResult((name) => ({ ...fields, jurisdiction: 'qld', taxable: '1000000',
    interstate: '500000', 'estimated-taxable': '12000000', 'estimated-interstate': '6000000' })[name] ?? '', tofaAud);
  assert.equal(qldRes.rows.at(-1)[1], '$50,611.11');
  assert.equal(form({ jurisdiction: 'vic', interstate: '10000', 'stated-deduction': '5000' }).stated_deduction, '5000');
  assert.equal(form({ jurisdiction: 'act', interstate: '10000', 'stated-deduction': '5000' }).stated_deduction, '5000');
  assert.equal(calculations.payrollMonthlyAmounts(ptmCall()).total, '2620.48');
  assert.match(calculations.payrollMonthlyInputsText(ptmCall({ jurisdiction: 'xx', month: '2026-00', regional_employer: true,
    previous_interstate_wage_payer: true, stated_deduction: '50000', stated_primary_threshold: '500000',
    stated_additional_threshold: '5000000' }), tofaAud), /^xx, 2026-00.*regional employer.*earlier in year.*stated deduction/);

  const options = (name) => [...html.match(new RegExp(`<select name="${name}"[^>]*>(.*?)</select>`, 's'))[1]
    .matchAll(/value="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(options('jurisdiction'), calculations.PAYROLL_MONTHLY_PLACES);
  assert.deepEqual(options('month'), calculations.PAYROLL_MONTHLY_MONTHS);
  for (const words of ['thresholds and rates', 'Revenue NSW', 'Payroll Tax Act 2007', 'Payroll Tax Act 1971', 'Pay-roll Tax Assessment Act 2002',
    'Payroll Tax Act 2009', 'Payroll Tax Act 2008', 'Payroll Tax Act 2011', 'DI2026-151', 'Cloudflare',
    '/tools/business-calculators/payroll-tax/', '/tools/business-calculators/payroll-tax-group/']) {
    assert.ok(html.includes(words), words);
  }
});

// The SMSF member allocation page: port of australian-accounting's `smsf-member-allocation` command (fb4f1cf),
// checked against every test case from AA tests and 115 curated seeded cases (plus 598 full differential run on ll).
const smsfAllocRefusal = (call) => { try { calculations.smsfMemberAllocation(call); return null; } catch (e) { return e.code; } };

test('the SMSF member allocation engine agrees with the australian-accounting command on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./smsf-member-allocation-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at fb4f1cf/);
  assert.equal(cases.filter((c) => c.source.startsWith('AA test')).length, 48);
  const codes = new Set();
  for (const { source, call, refused, pension_warnings, ...want } of cases) {
    if (refused) {
      codes.add(refused);
      assert.equal(smsfAllocRefusal(call), refused, source);
      continue;
    }
    const r = calculations.smsfMemberAllocation(call);
    assert.deepEqual(r.warnings.slice(0, 3), [
      'Operator-confirmed facts and scope; eligibility is not independently verified.',
      'Worksheet only, not advice, an assessment or a lodgment. Obtain human review.',
      "The allocation method is the trustee's, under the fund's deed and SISR reg 5.03(2); daily weighted balances are one fair and "
        + "reasonable method, not the only one. Contributions tax and earnings tax are shared from the fund's stated tax, which the worksheet "
        + 'does not check.',
    ]);
    const got = {
      period: r.period,
      amounts: r.amounts,
      rates: r.rates,
      accounts: r.accounts,
      pension_warnings: r.warnings.slice(3).map((w) => w.split(' did not meet ')[0]),
    };
    assert.deepEqual(got, { ...want, pension_warnings }, source);
  }
  for (const code of ['method_unsupported', 'account_invalid', 'transition_reaches_65', 'transaction_invalid',
    'pension_not_whole_year', 'transaction_not_allowed', 'balance_negative', 'no_balance', 'tax_unallocable',
    'refund_with_retirement_phase']) assert.ok(codes.has(`smsf_member_allocation.${code}`), code);
  for (const shared of ['input.not_object', 'input.field_unknown', 'input.missing_field', 'input.decimal_unreadable',
    'input.signed_amount_invalid', 'scope.not_confirmed', 'period.unsupported']) assert.ok(codes.has(shared), shared);
});

test('SMSF member allocation checks limits, rounding ties, 15% tax and signed zeroes across every path', () => {
  const base = shownCases['smsf-member-allocation'].rows[0].call[0];
  const makeCall = (over = {}) => ({ ...structuredClone(base), ...over });
  // 8193-byte decimal refused; 1001 transactions refused; 30 accounts accepted and 31 refused.
  assert.equal(smsfAllocRefusal(makeCall({ net_earnings: '1'.repeat(8193) })), 'input.decimal_too_long');
  assert.equal(smsfAllocRefusal(makeCall({ accounts: [{ label: 'A', kind: 'accumulation', opening_balance: '1000',
    transactions: Array.from({ length: 1001 }, () => ({ date: '2025-07-01', type: 'concessional_contribution', amount: '1' })) }] })),
  'smsf_member_allocation.transaction_invalid');
  const thirty = Array.from({ length: 30 }, (_, i) => ({ label: `M${i + 1}`, kind: 'accumulation', opening_balance: '1000' }));
  assert.equal(calculations.smsfMemberAllocation(makeCall({ accounts: thirty, income_tax: '1000' })).accounts.length, 30);
  assert.equal(smsfAllocRefusal(makeCall({ accounts: [...thirty, { label: 'M31', kind: 'accumulation', opening_balance: '1000' }] })),
    'smsf_member_allocation.account_invalid');
  // NaN in amount_of is refused cleanly; -0.00 preserves signed zero weighted balance.
  assert.equal(smsfAllocRefusal(makeCall({ accounts: [{ label: 'A', kind: 'accumulation', opening_balance: 'NaN' }] })),
    'smsf_member_allocation.account_invalid');
  const negNil = calculations.smsfMemberAllocation(makeCall({
    accounts: [
      { label: 'Nil', kind: 'accumulation', opening_balance: '-0.00' },
      { label: 'Pen', kind: 'account_based_pension', opening_balance: '500000', age: 75,
        transactions: [{ date: '2026-06-01', type: 'pension_payment', amount: '30000' }] },
    ],
    net_earnings: '1000',
    income_tax: '0',
  }));
  assert.deepEqual([negNil.accounts[0].opening_balance, negNil.accounts[0].weighted_balance, negNil.accounts[1].pension.minimum_payment],
    ['-0.00', '-0.00', '30000.00']);
  // All 7 Schedule 7 age brackets and exact $5 half-up $10 rounding.
  const brackets = [[64, '0.04', '4000.00'], [65, '0.05', '5000.00'], [75, '0.06', '6000.00'], [80, '0.07', '7000.00'],
    [85, '0.09', '9000.00'], [90, '0.11', '11000.00'], [95, '0.14', '14000.00']];
  for (const [age, factor, min] of brackets) {
    const r = calculations.smsfMemberAllocation({
      accounts: [{ label: 'P', kind: 'account_based_pension', opening_balance: '100000', age,
        transactions: [{ date: '2026-06-01', type: 'pension_payment', amount: min }] }],
      net_earnings: '5000', income_tax: '0', allocation_method: 'daily_weighted_balance', year: '2025-26', scope_confirmed: true,
    });
    assert.deepEqual([r.accounts[0].pension.percentage_factor, r.accounts[0].pension.minimum_payment, r.accounts[0].earnings_taxed],
      [factor, min, false]);
  }
  // TTR over 10% cap loses pension standards and keeps taxed status.
  const ttrOver = calculations.smsfMemberAllocation({
    accounts: [{ label: 'T', kind: 'transition_to_retirement', opening_balance: '200000', age: 60,
      transactions: [{ date: '2025-12-01', type: 'pension_payment', amount: '20000.01' }] }],
    net_earnings: '10000', income_tax: '1500', allocation_method: 'daily_weighted_balance', year: '2025-26', scope_confirmed: true,
  });
  assert.deepEqual([ttrOver.accounts[0].pension.maximum_payment, ttrOver.accounts[0].pension.maximum_exceeded, ttrOver.accounts[0].earnings_taxed],
    ['20000.00', true, true]);
});

test('the SMSF member allocation form maps text areas, rejects unknown tx accounts and formats every table row', () => {
  const html = calculatorInclude('smsf-member-allocation');
  const fields = formDefaults(html);
  assert.deepEqual(FORM_CALLS.smsfMemberAllocationAmounts(fields)[0], shownCases['smsf-member-allocation'].rows[0].call[0]);
  const shown = (r) => [r.inputs, r.rows.map((row) => row.join('|')).join(';'), String(r.principal)];
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" %\}/).slice(1);
  assert.deepEqual(shown(calculations.smsfMemberAllocationResult((name) => fields[name] ?? '', tofaAud)), example);
  const page = (change) => calculations.smsfMemberAllocationResult((name) => ({ ...fields, ...change })[name] ?? '', tofaAud);
  // Extra columns and unknown account labels in transactions reach refusals cleanly.
  const withAgeOnAcc = calculations.smsfMemberAllocationFormInput((name) => ({ ...fields,
    accounts: 'A | accumulation | 100000 | 55 | no | extra', transactions: '' })[name] ?? '');
  assert.deepEqual(withAgeOnAcc.accounts[0], { label: 'A', kind: 'accumulation', opening_balance: '100000', transactions: [],
    age: 55, minimum_exception: false, extra: 'extra' });
  const cellBranches = calculations.smsfMemberAllocationFormInput((name) => ({ ...fields,
    accounts: 'A | account_based_pension | 100000 | bad | false\nB | account_based_pension | 100000 | 70 | maybe', transactions: '' })[name] ?? '');
  assert.equal(cellBranches.accounts[0].age, 'bad');
  assert.equal(cellBranches.accounts[0].minimum_exception, false);
  assert.equal(cellBranches.accounts[1].minimum_exception, 'maybe');
  const twoZeroNeg = calculations.smsfMemberAllocation({
    accounts: [
      { label: 'A', kind: 'accumulation', opening_balance: '0' },
      { label: 'B', kind: 'accumulation', opening_balance: '0' },
      { label: 'C', kind: 'accumulation', opening_balance: '100' },
    ],
    net_earnings: '-0.01', income_tax: '0', allocation_method: 'daily_weighted_balance', year: '2025-26', scope_confirmed: true,
  });
  assert.deepEqual(twoZeroNeg.accounts.map((a) => a.earnings), ['-0.00', '0.00', '-0.01']);
  assert.throws(() => page({ transactions: 'Unknown | 2025-09-01 | lump_sum | 100' }), { code: 'smsf_member_allocation.transaction_invalid' });
  const txExtra = calculations.smsfMemberAllocationFormInput((name) => ({ ...fields,
    transactions: 'Member A | 2025-12-31 | pension_payment | 20000 | extra\nMember B | 2025-07-01 | concessional_contribution | 20000' })[name] ?? '');
  assert.equal(txExtra.accounts[0].transactions[0].extra, 'extra');
  assert.equal(smsfAllocRefusal(txExtra), 'smsf_member_allocation.transaction_invalid');
  // Exercise shortfall, exception, TTR over-cap and inputsText edge branches on page result.
  const shortfallRes = page({ transactions: 'Member A | 2025-12-31 | pension_payment | 19000\nMember B | 2025-07-01 | concessional_contribution | 20000' });
  assert.equal(shortfallRes.tables.accounts[0][8], 'Shortfall $1,000.00');
  assert.match(shortfallRes.note, /Member A did not meet the pension standards/);
  const excRes = page({ accounts: 'Member A | account_based_pension | 400000 | 70 | yes\nMember B | accumulation | 200000',
    transactions: 'Member A | 2025-12-31 | pension_payment | 19000\nMember B | 2025-07-01 | concessional_contribution | 20000' });
  assert.equal(excRes.tables.accounts[0][8], 'Exception (min $20,000.00)');
  const ttrRes = page({ accounts: 'T | transition_to_retirement | 200000 | 60',
    transactions: 'T | 2025-12-01 | pension_payment | 20001', 'net-earnings': '10000', 'income-tax': '1500' });
  assert.equal(ttrRes.tables.accounts[0][8], 'Over TTR max $20,000.00');
  const nilTax = page({ 'net-earnings': '-0.00', 'income-tax': '3000', transactions: 'Member B | 2025-07-01 | concessional_contribution | 20000\nMember A | 2025-12-31 | pension_payment | 20000' });
  assert.equal(nilTax.rows[1][1], '$0.00');
  // Branch checks on inputsText (1 account singular, 0 transactions plural, unknown kind & unparseable opening fallback).
  assert.match(calculations.smsfMemberAllocationInputsText({ year: '2025-26',
    accounts: [{ label: 'One', kind: 'custom', opening_balance: 'bad', transactions: [] }], net_earnings: '', income_tax: '' }, tofaAud),
  /1 account \(One \(custom, \$0\.00\)\); 0 transactions; net earnings \$0\.00, income tax \$0\.00/);
  const options = [...html.match(/<select name="year"[^>]*>(.*?)<\/select>/s)[1].matchAll(/value="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(options, [...calculations.SMSF_ALLOCATION_YEARS].reverse());
});

test('the SMSF member allocation page cites live legislation and states its bounds', () => {
  const html = calculatorInclude('smsf-member-allocation');
  for (const words of ['regulation 5.03(2), Schedule 7', 'regulation 6.01(2)', 'section 26(1)(a)', 'section 295-160',
    '295-385', '295-390', '307-80', 'read 1 December 2026', 'exception-to-minimum-pension-payment-requirements',
    'up to 30 member accounts', 'aged 64 or over on 1 July']) assert.ok(html.includes(words), words);
});

// Annual payroll tax reconciliation across all 8 Australian jurisdictions, ported from
// ryanduguid/australian-accounting main (1c62498c) payroll-tax command.
const prAud = (value) => Number(value).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const prRefusal = (call) => { try { calculations.payrollTaxReconcile(call); return null; } catch (e) { return e.code; } };

test('the annual payroll tax reconciliation engine agrees with australian-accounting on every differential case', () => {
  const { engine, cases } = JSON.parse(readFileSync(new URL('./payroll-tax-reconcile-engine-differential.json', import.meta.url), 'utf8'));
  assert.match(engine, /at 1c62498c/);
  assert.deepEqual([cases.length, cases.filter((c) => c.source.startsWith('AA test')).length, cases.filter((c) => c.refused).length],
    [728, 109, 63]);
  const codes = new Set();
  for (const { source, call, refused, message, command: _command, ...want } of cases) {
    if (refused) {
      codes.add(refused);
      assert.equal(prRefusal(call), refused, source);
      if (refused.startsWith('payroll_tax.')) assert.throws(() => calculations.payrollTaxReconcile(call), { message }, source);
      continue;
    }
    assert.deepEqual(calculations.payrollTaxReconcile(call), want, source);
  }
  for (const code of ['jurisdiction_invalid', 'grouped', 'part_year', 'wages_conflict']) {
    assert.ok(codes.has(`payroll_tax.${code}`), code);
  }
});

test('SA phased rates and zero-wage reconciliations follow AA Decimal and s 83 rules', () => {
  for (const [wages, rate] of [
    ['1500000.04', '9.90E-9'],
    ['1500000.40', '9.90E-8'],
    ['1500004.04', '9.9990E-7'],
    ['1500010.00', '0.000002475'],
    ['1500010.10', '0.00000249975'],
  ]) {
    const r = calculations.payrollTaxReconcile({
      jurisdiction: 'sa', taxable_wages: wages, australian_wages: wages,
      group_member: false, employed_all_year: true, year: '2026-27', scope_confirmed: true,
    });
    assert.equal(r.rates.rate, rate, wages);
  }
  const qldZero = calculations.payrollTaxReconcile({
    jurisdiction: 'qld', taxable_wages: '0.00', australian_wages: '0.00',
    group_member: false, employed_all_year: true, periodic_tax: '500.00', periodic_levy: '25.00',
    year: '2026-27', scope_confirmed: true,
  });
  assert.deepEqual([qldZero.amounts.adjustment_refund, qldZero.amounts.levy_adjustment_refund], ['500.00', '25.00']);
});

test('the CGT roll-overs and SMSF allocation forms refuse unclear cells and duplicate account labels', () => {
  const sb = (replacement) => calculations.cgtRolloverFormInput((name) => ({ rollover: 'small_business', year: '2026-27',
    'sb-replacement-assets': replacement })[name] ?? '').facts.replacement_assets[0];
  assert.equal(sb('Shop | 2026-03-01 | 15000.00 | | | yes').qualifies, true);
  assert.equal(sb('Shop | 2026-03-01 | 15000.00').qualifies, false);
  assert.equal(sb('Shop | 2026-03-01 | 15000.00 | | | yess').qualifies, 'yess');
  assert.equal(sb('Shop | 2026-03-01 | 15000.00 | | | yes | spare').extra, 'spare');
  const co = calculations.cgtRolloverFormInput((name) => ({ rollover: 'company', year: '2026-27',
    'co-assets': 'Stock | 2010-07-01 | ordinary | 1 | 1 | 1 | maybe | 5 | spare' })[name] ?? '').facts.assets[0];
  assert.deepEqual([co.precluded, co.extra], ['maybe', 'spare']);
  assert.throws(() => calculations.smsfMemberAllocationFormInput((name) => ({
    accounts: 'A | accumulation | 100\nA | accumulation | 200', transactions: 'A | 2026-08-01 | lump_sum | 50' })[name] ?? ''),
  { code: 'smsf_member_allocation.account_invalid' });
});

test('the annual payroll tax reconciliation page opens on Victoria and covers all 8 jurisdictions', () => {
  const html = calculatorInclude('payroll-tax-reconcile');
  assert.match(html.match(/<input[^>]*/)[0], /id="ptr-taxable-wages"/);
  const fields = formDefaults(html);
  assert.deepEqual(FORM_CALLS.payrollReconcileAmounts(fields), shownCases['payroll-tax-reconcile'].rows[0].call);
  const example = html.match(/\{% include calculator-example\.html inputs="([^"]*)" rows="([^"]*)" principal="(\d+)" note="([^"]*)" %\}/).slice(1);
  const open = calculations.payrollTaxReconcileResult((name) => fields[name] ?? '', prAud);
  assert.deepEqual([open.inputs, open.rows.map((row) => row.join('|')).join(';'), String(open.principal), open.note], example);
  const page = (more) => calculations.payrollTaxReconcileResult((name) => ({ ...fields, ...more })[name] ?? '', prAud);
  const over = page({ 'periodic-tax': '190000.00', 'other-refunds': '5000.00' });
  assert.equal(over.principal, over.rows.findIndex(([k]) => k === 'Adjustment refund'));
  assert.equal(over.rows[over.principal][1], '$700.00');
  const vicReg = page({ 'regional-employer': 'yes', 'periodic-tax': '45000.00' });
  assert.match(vicReg.inputs, /regional employer/);
  assert.equal(vicReg.rows[vicReg.principal][1], '$1,075.00');
  const qld = page({ jurisdiction: 'qld', 'taxable-wages': '1356789.00', 'australian-wages': '1789776.00',
    'periodic-tax': '20000.00', 'periodic-levy': '10.00' });
  assert.equal(qld.rows.find(([k]) => k === 'Levy adjustment refund')[1], '$10.00');
  assert.match(qld.note, /ss 30 and 31 and 43J to 43K/);
  assert.equal(calculations.payrollReconcileFormInput((k) => ({ ...fields, jurisdiction: 'qld', 'periodic-levy': '' })[k] ?? '').periodic_levy, '0.00');
  assert.equal(page({ jurisdiction: 'qld', 'periodic-levy': '' }).rows.find(([k]) => k === 'Periodic levy paid or payable')[1], '$0.00');
  assert.equal(page({ jurisdiction: 'nsw', 'other-refunds': '' }).rows.find(([k]) => k === 'Adjustment refund')[1], '$16,500.00');
  assert.match(page({ jurisdiction: 'wa', 'periodic-tax': '7000.00' }).note, /WA\) s 16/);
  assert.match(page({ jurisdiction: 'act', 'taxable-wages': '3000000.00', 'australian-wages': '3000000.00',
    'periodic-tax': '84355.01' }).note, /under \$20\.00/);
  const tasAnnual = page({ jurisdiction: 'tas', 'taxable-wages': '2400000.00', 'australian-wages': '2400000.00', 'periodic-tax': '' });
  assert.equal(tasAnnual.rows[tasAnnual.principal][0], 'Total annual liability');
  assert.equal(tasAnnual.rows.find(([k]) => k === 'Tax at lower rate (4%)')[1], '$30,000.00');
  assert.doesNotMatch(html.match(/<input[^>]*id="ptr-periodic-tax"[^>]*>/)[0], /\brequired\b/);
  const qldAnnual = page({ jurisdiction: 'qld', 'periodic-tax': '' });
  assert.equal(qldAnnual.rows[qldAnnual.principal][0], 'Total annual liability');
  assert.throws(() => page({ jurisdiction: 'qld', 'periodic-tax': '', 'periodic-levy': '5.00' }), { code: 'input.field_unknown' });
  assert.throws(() => page({ 'group-member': 'yes' }), { code: 'payroll_tax.grouped' });
  assert.throws(() => page({ 'employed-all-year': 'no' }), { code: 'payroll_tax.part_year' });
  assert.match(calculations.payrollReconcileInputsText(
    { jurisdiction: 'nz', year: '2026-27', group_member: true, employed_all_year: false, taxable_wages: '1', australian_wages: '1' },
    prAud), /^nz, 2026-27, group member, part-year wages/);
});

test('the annual payroll tax reconciliation page cites all 8 Acts and current review date', () => {
  const html = calculatorInclude('payroll-tax-reconcile');
  for (const words of ['read 2 December 2026', 'Payroll Tax Act 2007</em> (NSW)', 'Payroll Tax Act 2007</em> (Vic)',
    'Payroll Tax Act 1971</em> (Qld)', 'Pay-roll Tax Assessment Act 2002</em> (WA)', 'Payroll Tax Act 2009</em> (SA)',
    'Payroll Tax Act 2008</em> (Tas)', 'Payroll Tax Act 2011</em> (ACT)', 'DI2026-151', 'Payroll Tax Act 2009</em> (NT)']) {
    assert.ok(html.includes(words), words);
  }
});

// The non-resident withholding page ports the non-resident-withholding command of australian-accounting for its
// Subdivision 12-F payment types; every case the command's tests and the seeded sweep recorded must agree.
const nrwFixture = JSON.parse(readFileSync(new URL('./non-resident-withholding-engine-differential.json', import.meta.url), 'utf8'));
const nrwAud = (v) => dollars(v);

test('non-resident withholding agrees with the non-resident-withholding command on every recorded case', () => {
  assert.ok(nrwFixture.cases.length >= 900);
  for (const { source, call, refused, period, amounts, rates } of nrwFixture.cases) {
    if (refused) {
      assert.throws(() => calculations.nonResidentWithholding(structuredClone(call)), { code: refused }, source);
      continue;
    }
    const r = calculations.nonResidentWithholding(structuredClone(call));
    assert.deepEqual([r.period, r.amounts, r.rates], [period, amounts, rates], source);
  }
});

test('non-resident withholding refuses the payment types this page does not cover', () => {
  for (const type of ['mit_fund_payment', 'gaming_junket', 'entertainment_or_sports', 'construction']) {
    assert.throws(() => calculations.nonResidentWithholding({ payment_type: type, payment: '100', year: '2025-26', scope_confirmed: true }),
      { code: 'non_resident_withholding.payment_type_out_of_scope' });
  }
});

test('the non-resident withholding page works its example and words its refusals', () => {
  const form = { year: '2025-26', type: 'dividend', payment: '10000', franked: '5000', cfi: '0', treaty: '0.15', exempt: 'no', already: '0' };
  const r = calculations.nrwResult((name) => form[name] ?? '', nrwAud);
  assert.deepEqual(r.rows[r.principal], ['Amount to withhold', '$750.00']);
  assert.equal(r.inputs, '2025-26; dividend of $10,000.00; franked $5,000.00, conduit foreign income $0.00; treaty rate 15%');
  const royalty = calculations.nrwResult((name) => ({ ...form, type: 'royalty', payment: '999.99', treaty: '' })[name] ?? '', nrwAud);
  assert.deepEqual(royalty.rows[royalty.principal], ['Amount to withhold', '$299.00']);
  assert.throws(() => calculations.nrwResult((name) => ({ ...form, treaty: '0.4' })[name] ?? '', nrwAud), /treaty rate as a decimal/);
  assert.throws(() => calculations.nrwResult((name) => ({ ...form, franked: '20000' })[name] ?? '', nrwAud), /together are no more than the dividend/);
  assert.throws(() => calculations.nrwResult((name) => ({ ...form, already: '20000' })[name] ?? '', nrwAud), /already withheld no more than the payment/);
});

Object.assign(INPUTS, { nrwFigures: (x) => calculations.nrwInputsText(x, nrwAud) });
Object.assign(ENGINE_LABELS, { nrwFigures: { withholdingBase: (v) => `withholding base ${dollars(v)}`,
  withholding: (v) => `amount to withhold ${dollars(v)}`, netPayment: (v) => `net payment ${dollars(v)}` } });
Object.assign(FORM_CALLS, { nrwFigures: (f) => [calculations.nrwFormInput((name) => f[name] ?? '')] });

// The ATO's endorsement review worksheets NAT 74110, NAT 11685 and NAT 11686, read 27 November 2026, as the
// endorsement-review command of ryanduguid/australian-accounting (main 7f3c3eb) answers them.
const ER_KEYS = { income_tax_exempt_charity: ['abn_current', 'registered_charity', 'meets_a_test', 'meets_both_conditions'],
  dgr_whole: ['abn_current', 'within_category', 'winding_up_clause', 'in_australia', 'receipts_correct'],
  dgr_fund: ['abn_current', 'within_category', 'gift_fund_maintained', 'in_australia', 'receipts_correct'] };
const erAnswers = (sheet, ...no) => Object.fromEntries(ER_KEYS[sheet].map((k) => [k, !no.includes(k)]));

test('endorsement review: a no to a condition ends entitlement, a no on receipts needs action, and the worst wins', () => {
  const status = (sheet, ...no) => calculations.endorsementReview(sheet, erAnswers(sheet, ...no)).status;
  for (const sheet of Object.keys(ER_KEYS)) {
    assert.equal(status(sheet), 'continues', sheet);
    for (const key of ER_KEYS[sheet]) assert.equal(status(sheet, key), key === 'receipts_correct' ? 'action_needed' : 'not_entitled', key);
  }
  assert.equal(status('dgr_fund', 'receipts_correct', 'in_australia'), 'not_entitled');
  const r = calculations.endorsementReview('dgr_whole', erAnswers('dgr_whole', 'abn_current'));
  assert.deepEqual(Object.keys(r.findings[0]), ['question', 'provision', 'answer', 'outcome', 'action']);
  assert.match(r.findings[0].action, /s 426-45\(3\)/);
  assert.deepEqual(Object.keys(r.findings[1]), ['question', 'provision', 'answer']);
  assert.equal(r.notAsked.length, 3);
  assert.equal(calculations.endorsementReview('income_tax_exempt_charity', erAnswers('income_tax_exempt_charity')).notAsked.length, 1);
});

test('endorsement review refuses another worksheet, a missing, extra or non-boolean answer', () => {
  const refused = (sheet, answers, code) => assert.throws(() => calculations.endorsementReview(sheet, answers), { code });
  refused('dgr', {}, 'endorsement_review.worksheet_invalid');
  refused('toString', {}, 'endorsement_review.worksheet_invalid');
  refused(5, {}, 'endorsement_review.worksheet_invalid');
  const full = erAnswers('dgr_fund');
  refused('dgr_fund', { ...full, extra: true }, 'endorsement_review.answers_invalid');
  refused('dgr_fund', { ...full, receipts_correct: 'yes' }, 'endorsement_review.answers_invalid');
  refused('dgr_fund', [true, true, true, true, true], 'endorsement_review.answers_invalid');
  refused('dgr_fund', null, 'endorsement_review.answers_invalid');
  const rest = Object.fromEntries(Object.entries(full).filter(([key]) => key !== 'gift_fund_maintained'));
  refused('dgr_fund', { ...rest, winding_up_clause: true }, 'endorsement_review.answers_invalid');
});

test('every worksheet question has a short name for its row heading and the inputs line', () => {
  for (const sheet of calculations.ENDORSEMENT_WORKSHEETS) {
    const [, answers] = calculations.endorsementFormInput((name) => (name === 'worksheet' ? sheet : 'yes'));
    for (const key of Object.keys(answers)) assert.ok(ENDORSEMENT_QUESTIONS.has(key), `${sheet} ${key}`);
  }
});

test('endorsement review page reads only the chosen worksheet’s questions and names each provision', () => {
  const fields = { worksheet: 'dgr_fund', 'abn-current': 'yes', 'within-category': 'yes', 'winding-up-clause': 'no',
    'gift-fund-maintained': 'no', 'in-australia': 'yes', 'receipts-correct': 'yes', 'registered-charity': 'no' };
  const view = calculations.endorsementReviewResult((name) => fields[name]);
  assert.equal(view.rows[0][1], 'Not entitled to the endorsement on these answers');
  assert.equal(view.rows.length, 7);
  assert.match(view.rows[4][1], /^No\. Not entitled for the period the gift fund was not maintained/);
  assert.equal(view.inputs, 'Worksheet 2, a DGR endorsed for a fund, authority or institution (NAT 11686); 5 questions, no to gift fund maintained');
  assert.doesNotMatch(view.note, /\.$/);
  const html = calculatorInclude('endorsement-review');
  for (const key of Object.values(ER_KEYS).flat()) assert.ok(html.includes(`name="${key.replaceAll('_', '-')}" value="no"`), key);
});

// ABN Lookup's Format of the ABN and ASIC's EDGE specification Appendix D, both read 27 November 2026.
test('ABN and ACN check digits pass the registers’ own examples and fail one digit off', () => {
  const check = (kind, value) => calculations.identifierCheck(kind, value);
  const GOOD = '51 824 753 556';
  assert.equal(check('abn', GOOD).result, 'CHECK_DIGIT_VALID');
  assert.equal(check('abn', GOOD.replaceAll(' ', '')).formatted, '51 824 753 556');
  assert.equal(check('abn', ` ${GOOD} `).result, 'CHECK_DIGIT_VALID');
  for (const bad of ['51 824 753 557', '41 824 753 556', '61 824 753 556', '00000090000']) {
    assert.equal(check('abn', bad).result, 'CHECK_DIGIT_INVALID', bad);
  }
  for (const bad of ['5182475355', '518247535566', '51-824-753-556', '51\u00a0824 753 556', '\u0665\u0661824753556', '', '51824753556\n', '5182475355-']) {
    assert.deepEqual([check('abn', bad).result, check('abn', bad).formatted], ['MALFORMED', null], JSON.stringify(bad));
  }
  assert.equal(check('acn', '004 085 616').result, 'CHECK_DIGIT_VALID');
  assert.equal(check('acn', '000250000').result, 'CHECK_DIGIT_VALID');
  for (const bad of ['004 085 617', '004 085 626', '123 456 789', '000250001']) assert.equal(check('acn', bad).result, 'CHECK_DIGIT_INVALID', bad);
  for (const bad of ['00408561', '0040856161', '004-085-616']) assert.equal(check('acn', bad).result, 'MALFORMED', bad);
  const r = check('abn', GOOD);
  assert.deepEqual([r.abrRegistrationEstablished, r.gstRegistrationEstablished, r.checkDigitValid], [false, false, true]);
  assert.match(r.notEstablished, /proves neither that the number was issued/);
  for (const kind of ['abn', 'acn']) {
    for (const number of ['004 085 616', GOOD, '1']) assert.match(check(kind, number).notEstablished, /issued.*active|active.*issued/s, `${kind} ${number}`);
  }
  assert.throws(() => check('tfn', '123'), { code: 'identifier.kind_invalid' });
  assert.throws(() => check('abn', Number(GOOD.replaceAll(' ', ''))), { code: 'identifier.value_invalid' });
});

test('ABN and ACN page says it looks nothing up and never that a number is registered', () => {
  const html = calculatorInclude('abn-acn-check');
  assert.match(html, /nothing is looked up, and a valid check digit does not mean the number is registered/);
  const view = calculations.identifierCheckResult((name) => ({ kind: 'acn', number: '004 085 617' })[name]);
  assert.match(view.rows[0][1], /^Check digit invalid\. /);
  assert.equal(view.rows.at(-2)[0], 'What this does not establish');
  assert.equal(view.rows.some(([label]) => label === 'In the register’s format'), false);
  const valid = calculations.identifierCheckResult((name) => ({ kind: 'acn', number: '004085616' })[name]);
  assert.deepEqual(valid.rows[1], ['In the register’s format', '004 085 616']);
});

// The portable LSL levy page ports the states part of the portable-lsl-levy command of australian-accounting; every
// recorded case (the command's own test calls and a seeded sweep) must agree, and each refusal the command makes.
test('portable LSL levy agrees with the portable-lsl-levy command on every recorded case', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./portable-lsl-levy-engine-differential.json', import.meta.url), 'utf8'));
  assert.ok(cases.length >= 350);
  for (const { source, call, refused, period, amounts, rates, jurisdiction, scheme, basis, authority_board: board } of cases) {
    if (refused) {
      assert.throws(() => calculations.portableLslLevy(structuredClone(call)), { code: refused }, source);
      continue;
    }
    const r = calculations.portableLslLevy(structuredClone(call));
    assert.deepEqual([r.period, r.amounts, r.rates, r.jurisdiction, r.scheme, r.basis, r.authority_board],
      [period, amounts, rates, jurisdiction, scheme, basis, board], source);
  }
});

test('portable LSL levy refuses as the command does and keeps its rounding', () => {
  const plsl = calculations.portableLslLevy;
  const base = { jurisdiction: 'vic', scheme: 'security', year: '2026-27', scope_confirmed: true, ordinary_wages: '1000' };
  const without = (key) => Object.fromEntries(Object.entries(base).filter(([k]) => k !== key));
  const tasBase = { ...base, jurisdiction: 'tas', scheme: 'construction' };
  const refusals = [
    [{ ...base, extra: 1 }, 'input.field_unknown'], [without('jurisdiction'), 'input.missing_field'],
    [{ ...base, ordinary_wages: 'x'.repeat(8193) }, 'input.decimal_too_long'], [{ ...base, ordinary_wages: '1e3' }, 'input.decimal_unreadable'],
    [{ ...base, ordinary_wages: 'Infinity' }, 'input.amount_invalid'], [{ ...base, ordinary_wages: 5 }, 'input.amount_invalid'],
    [{ ...base, ordinary_wages: [] }, 'input.amount_invalid'], [{ ...base, ordinary_wages: {} }, 'input.amount_invalid'],
    [{ ...base, ordinary_wages: `${String.fromCharCode(0xfeff)}100` }, 'input.decimal_unreadable'],
    [{ ...base, ordinary_wages: '1.005' }, 'input.amount_invalid'], [{ ...base, ordinary_wages: '-1' }, 'input.amount_invalid'],
    [{ ...base, ordinary_wages: '1000000000000.01' }, 'input.amount_invalid'], [{ ...base, scope_confirmed: 'true' }, 'scope.not_confirmed'],
    [{ ...base, year: '2027-28' }, 'period.unsupported'], [{ ...base, jurisdiction: 'NSW' }, 'portable_lsl_levy.jurisdiction_invalid'],
    [{ ...base, scheme: null }, 'portable_lsl_levy.scheme_invalid'], [{ ...base, jurisdiction: 'cth', scheme: 'coal' }, 'portable_lsl_levy.scheme_unavailable'],
    [{ ...base, scheme: 'coal' }, 'portable_lsl_levy.scheme_unavailable'], [{ ...base, jurisdiction: 'wa' }, 'portable_lsl_levy.scheme_unavailable'],
    [{ ...base, branch: 'base_rate' }, 'portable_lsl_levy.branch_field_mismatch'], [{ ...base, project_cost: '1' }, 'portable_lsl_levy.branch_field_mismatch'],
    [{ ...base, year: '2025-26' }, 'portable_lsl_levy.scheme_year_unsupported'], [without('ordinary_wages'), 'input.missing_field'],
    [tasBase, 'input.missing_field'], [{ ...tasBase, paid_on_time: 'yes' }, 'input.flag_invalid'],
    [{ ...tasBase, paid_on_time: true, project_cost: '1' }, 'portable_lsl_levy.branch_field_mismatch'],
  ];
  for (const [call, code] of refusals) assert.throws(() => plsl(call), { code }, JSON.stringify(call).slice(0, 120));
  const project = (j, more) => plsl({ jurisdiction: j, scheme: 'construction', year: '2026-27', scope_confirmed: true, ...more });
  assert.throws(() => project('nt', { project_cost: '5000000000.01' }), { code: 'portable_lsl_levy.project_cost_above_tier' });
  assert.throws(() => project('nsw', { project_cost: '300000', partial_exemption: true }), { code: 'portable_lsl_levy.exemption_unsupported' });
  assert.throws(() => project('qld', { project_cost: '300000', partial_exemption: 1 }), { code: 'input.flag_invalid' });
  assert.throws(() => project('nsw', { project_cost: '300000', ordinary_wages: '1' }), { code: 'portable_lsl_levy.branch_field_mismatch' });
  assert.throws(() => project('nsw', {}), { code: 'input.missing_field' });
  const levy = (j, cost) => project(j, { project_cost: cost }).amounts.levy;
  assert.deepEqual([levy('nsw', '250399'), levy('nsw', '249999.99'), levy('nt', '1000500'), levy('nt', '1001500.01'), levy('nt', '999999.99'), levy('qld', '149999.99')],
    ['625.00', '0.00', '1000.00', '1002.00', '0.00', '0.00']);
  assert.deepEqual(project('qld', { project_cost: '200400', partial_exemption: false }).amounts,
    { lsl_levy: '701.00', training_levy: '200.00', whs_levy: '250.00', levy: '1151.00' });
  assert.equal(plsl({ ...base, ordinary_wages: '-0' }).amounts.levy, '-0.00');
  assert.equal(plsl({ ...base, ordinary_wages: ' 00012.30 ' }).amounts.levy, '0.22');
  assert.equal(plsl({ ...base, ordinary_wages: `${String.fromCharCode(0x3000, 0x85)}100${String.fromCharCode(0x1c)}` }).amounts.levy, '1.80');
  assert.equal(plsl({ ...base, jurisdiction: 'nsw', scheme: 'community_services', year: '2025-26' }).rates.rate, '0.013');
  assert.equal(plsl({ ...base, jurisdiction: 'nsw', scheme: 'community_services' }).rates.rate, '0.017');
  const tas = (onTime) => plsl({ ...tasBase, paid_on_time: onTime });
  assert.deepEqual([tas(true).amounts.levy, tas(false).amounts.levy, tas(false).authority_board], ['18.00', '25.00', 'TasBuild (Tasmania)']);
});

test('the portable LSL levy page builds its call from the form and words its refusals', () => {
  const form = { amount: '500000', jurisdiction: 'vic', scheme: 'community_services', year: '2026-27', onTime: 'yes', exemption: 'no' };
  const page = (change) => calculations.plslResult((name) => ({ ...form, ...change })[name] ?? '', dollars);
  const call = (change) => calculations.plslFormInput((name) => ({ ...form, ...change })[name] ?? '');
  const vic = page({});
  assert.deepEqual([vic.rows[vic.principal], vic.rows[2], vic.rows.length], [['Levy payable', '$8,250.00'], ['Rate', '1.65%'], 4]);
  const qld = page({ jurisdiction: 'qld', scheme: 'construction', amount: '150000' });
  assert.deepEqual(qld.rows.slice(1, 4), [['Levied on', 'The cost of the building or construction work'], ['Rate', '0.575% in 3 parts'], ['No levy below', '$150,000.00']]);
  assert.deepEqual(qld.rows[qld.principal], ['Levy payable', '$862.00']);
  assert.deepEqual(call({ jurisdiction: 'nt', scheme: 'construction', exemption: 'yes', amount: '0' }),
    { jurisdiction: 'nt', scheme: 'construction', year: '2026-27', scope_confirmed: true, project_cost: '0', partial_exemption: true });
  assert.throws(() => call({ jurisdiction: 'nt', scheme: 'construction', amount: ' ' }), { code: 'input.missing_field', message: 'Enter the project cost, or 0.' });
  assert.throws(() => call({ amount: '' }), { code: 'input.missing_field', message: 'Enter the ordinary wages, or 0.' });
  const text = (change) => calculations.plslInputsText(call(change), dollars);
  assert.equal(text({ jurisdiction: 'tas', scheme: 'construction' }), '2026-27; Tasmania construction; ordinary wages $500,000.00; paid on time');
  assert.equal(text({ jurisdiction: 'tas', scheme: 'construction', onTime: 'no' }), '2026-27; Tasmania construction; ordinary wages $500,000.00; not paid on time');
  assert.equal(text({ jurisdiction: 'nsw', scheme: 'construction', exemption: 'yes' }), '2026-27; New South Wales construction; project cost $500,000.00; partial exemption');
  assert.throws(() => page({ jurisdiction: 'nsw', scheme: 'security' }), /no portable long service leave scheme for that industry/);
  assert.throws(() => page({ amount: '1.005' }), /no more than 2 decimal places/);
  assert.throws(() => page({ amount: 'abc' }), /digits only/);
  assert.throws(() => page({ year: '2025-26' }), { code: 'portable_lsl_levy.scheme_year_unsupported' });
  assert.deepEqual(calculations.plslFigures(call({})), { levy: 8250 });
});
