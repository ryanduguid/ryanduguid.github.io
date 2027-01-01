// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import { financeResult, financeSchedule, longDate, shortDate } from '../assets/finance-schedule.mjs';

test('finance dates keep Australian month names and the UTC calendar day', () => {
  assert.equal(shortDate('2028-02-29'), '29 Feb 2028');
  assert.equal(longDate('2028-02-29'), '29 February 2028');
  assert.equal(shortDate('invalid'), 'Invalid Date');
  assert.equal(longDate(''), 'Invalid Date');
});

test('a term or percentage balloon outside its limits marks its field', () => {
  const terms = { solve: 'payment', amount: '50000', rate: '7.5', payments: '60', payment: '', balloon: '0',
    balloonKind: 'amount', frequency: 'annual', timing: 'arrears', start: '2026-07-01' };
  assert.throws(() => financeSchedule(terms), { message: 'Enter a whole number between 1 and 50.', field: 'payments' });
  assert.throws(() => financeSchedule({ ...terms, payments: '5', balloon: '101', balloonKind: 'percent' }), { message: 'Enter an amount between 0 and 100.', field: 'balloon' });
});

test('an agreement may end on 31 December 2099, the last day the income years cover', () => {
  const page = (start) => financeResult({ solve: 'payment', amount: '50000', rate: '7.5', payments: '2', payment: '', balloon: '0',
    balloonKind: 'amount', frequency: 'monthly', timing: 'arrears', start }, String, 'chattel-mortgage');
  assert.equal(page('2099-10-31').tables.schedule.length, 2);
  assert.throws(() => page('2099-11-30'), { message: 'Enter an earlier start date: the last payment or balloon falls after 31 December 2099.', field: 'start' });
});

test('the schedule and journal show each payment, including the adjusted last payment and the balloon', () => {
  const aud = (value) => `$${value.toFixed(2)}`;
  for (const timing of ['advance', 'arrears']) {
    const terms = { solve: 'payment', amount: '500000', rate: '6.5', payments: '260', payment: '', balloon: '10000',
      balloonKind: 'amount', frequency: 'weekly', timing, start: '2026-07-01' };
    const { rows, balloonRow, payment, finalPayment } = financeSchedule(terms);
    assert.notEqual(finalPayment, payment);
    const { schedule, journal } = financeResult(terms, aud, 'chattel-mortgage').tables;
    assert.equal(schedule.length, rows.length + 1);
    assert.equal(journal.length, schedule.length + 1);
    for (const [i, row] of [...rows, balloonRow].entries()) {
      const label = row === balloonRow ? 'Balloon' : String(row.period);
      const date = shortDate(row.date);
      assert.deepEqual(schedule.at(i), [label, date, aud(row.opening), aud(row.payment), aud(row.interest), aud(row.principal), aud(row.closing)]);
      assert.deepEqual(journal.at(i), [date, label, aud(row.principal), aud(row.interest), aud(row.payment)]);
    }
  }
});
