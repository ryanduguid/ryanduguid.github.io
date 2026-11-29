// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The foreign surcharge engine's tests of an Australian individual, a company incorporated overseas and
// an ACT buyer who is not an individual or lives here; the reason given where no surcharge applies to
// the property's use; and the FIRB answers it refuses before the result names them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firbApplicationFee, foreignSurcharge, foreignSurchargeResult } from '../assets/foreign-surcharge.mjs';
import { aud } from './form-fields.mjs';

const BUYER = { type: 'individual', status: 'other', daysBefore: '0', daysDecember: '0', nzResident: false, resides: false, absent: false,
  home: false, overseas: false, largest: '0', combined: '0', absentee: '0', capital: '0', amendable: false, control: false, named: false, defaults: '0',
  exemption: false };
const PURCHASE = { place: 'AU-NSW', use: 'residential', value: '1000000', share: '1000000', land: '1000000' };
const surcharge = (buyer, purchase) => foreignSurcharge({ ...BUYER, ...buyer }, { ...PURCHASE, ...purchase });

test('an Australian citizen or permanent visa holder is not foreign under each test of an individual', () => {
  const citizen = 'Not foreign: an Australian citizen, a permanent visa holder or a New Zealand citizen on a special category visa';
  assert.deepEqual(surcharge({ status: 'citizen' }, { place: 'AU-QLD' }), { dutyRate: 8, dutyTest: citizen, duty: 0,
    landTest: 'Not an absentee: an Australian citizen or permanent visa holder', land: 0 });
  assert.equal(surcharge({ status: 'citizen' }, {}).dutyTest, 'Not foreign: an Australian citizen is never a foreign person (section 104J)');
  assert.deepEqual(surcharge({ status: 'permanent' }, { place: 'AU-VIC' }), { dutyRate: 8,
    dutyTest: 'Not foreign: an Australian citizen or permanent visa holder', duty: 0,
    landTest: 'Not an absentee: an Australian citizen or permanent visa holder', land: 0 });
  assert.equal(surcharge({ status: 'nz' }, { place: 'AU-ACT' }).landTest, citizen);
});

test('a company incorporated overseas pays Victoria’s duty and absentee surcharges on its share and the land', () => {
  const overseas = 'Foreign: a corporation incorporated outside Australia';
  assert.deepEqual(surcharge({ type: 'company', overseas: true }, { place: 'AU-VIC' }),
    { dutyRate: 8, dutyTest: overseas, duty: 80000, landTest: overseas, land: 40000 });
});

test('the ACT tests a company by its foreign interests and spares an individual who ordinarily resides here', () => {
  assert.deepEqual(surcharge({ type: 'company', combined: '50', largest: '50' }, { place: 'AU-ACT' }), { dutyRate: null,
    dutyTest: 'The Australian Capital Territory charges no foreign purchaser duty', duty: 0,
    landTest: 'Foreign: foreign persons with associates hold 50%, against 50% or more', land: 7500 });
  assert.deepEqual(surcharge({ resides: true }, { place: 'AU-ACT' }).landTest, 'Not foreign: ordinarily resident in Australia');
});

test('a property outside the surcharged uses names the uses each jurisdiction charges', () => {
  assert.deepEqual(surcharge({}, { use: 'other' }), { dutyRate: null,
    dutyTest: 'No surcharge: New South Wales charges it on residential property only', duty: 0,
    landTest: 'No surcharge: New South Wales charges it on residential land only', land: 0 });
  assert.equal(surcharge({}, { place: 'AU-TAS', use: 'other' }).dutyTest,
    'No surcharge: Tasmania charges it on residential and primary production property only');
});

test('the result describes a company incorporated overseas', () => {
  const result = foreignSurchargeResult({ ...BUYER, type: 'company', overseas: true }, PURCHASE, { 'AU-NSW': null }, { kind: 'none' }, aud);
  assert.match(result.inputs, /^New South Wales, a company incorporated outside Australia, foreign interests 0% largest and 0% together, absentee interests 0%, /);
});

test('an FIRB application without a consideration, an ownership type or a tenant in common’s share is refused', () => {
  const firb = { kind: 'vacant', consideration: '1000000', ownership: 'tenant-in-common' };
  assert.throws(() => firbApplicationFee(firb, 'residential'),
    { message: 'Enter the FIRB ownership share as a fraction above 0 and below 1, such as 1/2.' });
  // The result reads the consideration and ownership only after these refusals.
  const result = (application) => foreignSurchargeResult(BUYER, PURCHASE, { 'AU-NSW': null }, application, aud);
  assert.throws(() => result({ kind: 'vacant', ownership: 'sole' }), { message: 'Enter the consideration for the whole acquisition for FIRB.' });
  assert.throws(() => result({ kind: 'vacant', consideration: '1000000' }),
    { message: 'Choose the FIRB ownership type: sole purchaser, joint tenant or tenant in common.' });
  assert.match(result({ kind: 'vacant', consideration: '1000000', ownership: 'joint' }).inputs,
    /, FIRB application for residential land without an established dwelling, federal consideration \$1,000,000\.00, joint tenant$/);
});
