// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The scholarship exemption (ITAA 1997 s 51-10 item 2.1A and s 51-35, read 27 November 2026), and the `scholarship-exemption` command of ryanduguid/australian-accounting on every case of its differential fixture.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scholarshipExemption, scholarshipResult } from '../assets/scholarship-exemption.mjs';
import { form, parityTest } from './super-income-cases.mjs';

parityTest('scholarship-exemption', 141, scholarshipExemption, ['period', 'payment_type', 'exempt', 'conditions_not_met']);

// The command (7f3c3eb release build) gives exempt false, conditions_not_met ['full_time_student'] for this call.
test('the page shows a part-time student as not exempt', () => {
  const r = scholarshipResult(form({ year: '2025-26', 'payment-type': 'scholarship', commonwealth: 'none', 'full-time': 'no', employment: 'no',
    labour: 'no', educational: 'yes', 'friendly-society': 'no' }));
  assert.deepEqual(r.rows.map((row) => row[1]), ['Not met', 'Met', 'Met', 'Met', 'No']);
  assert.equal(r.note, 'Not exempt under item 2.1A: unless it is a Fulbright grant or an Endeavour research fellowship or Executive Award, exempt under items 2.1 and 2.5, include it in your tax return as assessable income and tell the provider, who may need to withhold from periodic payments');
});
