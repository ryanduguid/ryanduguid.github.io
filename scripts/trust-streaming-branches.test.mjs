// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The trust streaming engine's refusals of malformed amounts and over-stated franked entitlements,
// and the page's wording of unnamed beneficiaries, unknown choices and blank form rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trustStreaming, trustStreamingFormInput, trustStreamingInputsText, trustStreamingResult } from '../assets/trust-streaming.mjs';

const aud = (/** @type {number} */ value) => `$${value.toFixed(2)}`;
const ZERO = { other_trust_income: '0', other_net_income: '0', franked_distributions: '0', franking_credits: '0', franked_deductions: '0',
  capital_gain: '0', capital_gain_remaining: '0', capital_gain_concessions: 'none', capital_gain_trust_income: '0', beneficiaries: [] };
const person = (present, franked = '0', more = {}) => ({ name: 'Ricky', kind: 'individual', present_entitlement: present,
  capital_gain_entitled: '0', franked_entitled: franked, ...more });

test('an amount that is not money is refused with the field it came from', () => {
  assert.throws(() => trustStreaming({ ...ZERO, other_trust_income: 'lots' }), (error) => /^Other trust income|other trust income/i.test(error.message));
  assert.throws(() => trustStreaming({ ...ZERO, other_trust_income: '1000', other_net_income: '1000', beneficiaries: [person('abc', '0', { name: undefined })] }),
    { message: /^Beneficiary 1, present entitlement: / });
});

test('beneficiaries that are not a list count as none, and franked entitlements above the net franked amount are refused', () => {
  const none = trustStreaming({ ...ZERO, other_trust_income: '1000', other_net_income: '1000', beneficiaries: 'Ricky' });
  assert.deepEqual(none.beneficiaries, []);
  assert.throws(() => trustStreaming({ ...ZERO, other_trust_income: '1000', other_net_income: '1000', franked_distributions: '700',
    franking_credits: '300', franked_deductions: '100', beneficiaries: [person('1000', '650')] }),
  { message: 'Specific entitlements to the franked distributions cannot exceed them, less directly relevant deductions.' });
});

test('the form skips a blank row and fills blank figures of a named one with nil', () => {
  const fields = { 'b1-name': '', 'b1-entitlement': '0', 'b2-name': 'Julian', 'b2-kind': 'company', 'b2-entitlement': '500' };
  const map = new Map(Object.entries(fields));
  const input = trustStreamingFormInput((name) => map.get(name) ?? '');
  assert.deepEqual(input.beneficiaries, [{ name: 'Julian', kind: 'company', present_entitlement: '500', capital_gain_entitled: '0', franked_entitled: '0' }]);
});

test('the page writes franked deductions, an unknown concession and kind, and an unnamed beneficiary', () => {
  const text = trustStreamingInputsText({ ...ZERO, franked_distributions: '700', franking_credits: '300', franked_deductions: '100',
    capital_gain: '1000', capital_gain_remaining: '500', capital_gain_concessions: 'rollover', capital_gain_trust_income: '1000',
    beneficiaries: [person('100', '0', { name: ' ', kind: 'fund' })] }, aud);
  assert.equal(text, 'other trust income $0.00, other net income $0.00; franked distributions $700.00 with franking credits $300.00 '
    + 'and directly relevant deductions $100.00; capital gain $1000.00, $500.00 after losses and concessions, $1000.00 in trust income; '
    + 'beneficiaries: a beneficiary (fund) entitled to $100.00');
});

const trust = (figures, beneficiaries) => ({ ...ZERO, franking_credits: String(Number(figures.franked_distributions ?? 0) * 3 / 7), ...figures,
  beneficiaries: beneficiaries.map(([present, gain = '0', franked = '0'], i) => person(present, franked, { name: `B${i + 1}`, capital_gain_entitled: gain })) });

test('a missing amount and the Division 6E and adjusted percentage cases the engine does not settle are refused', () => {
  assert.throws(() => trustStreaming({ ...ZERO, other_net_income: undefined }), { message: /^Other net income: / });
  const refusals = [
    [trust({ other_trust_income: '300', franked_distributions: '1400', capital_gain: '100', capital_gain_remaining: '25', capital_gain_trust_income: '500' },
      [['1000', '200'], ['200', '200']]), 'B2: the Division 6E present entitlement is below nil, which the calculator does not settle.'],
    [trust({ other_trust_income: '200', other_net_income: '-200', franked_distributions: '700', capital_gain: '1000', capital_gain_remaining: '500',
      capital_gain_trust_income: '100' }, [['200', '100']]), /^Trust income less the amounts specifically entitled to is nil or below/],
    [trust({ other_trust_income: '100', other_net_income: '1000', franked_distributions: '700', capital_gain: '300', capital_gain_remaining: '75',
      capital_gain_trust_income: '100' }, [['300', '100']]), /^The income no beneficiary is presently entitled to, less the trustee’s share/],
    // Franked distributions used up by their deductions leave net income of the franking credits alone: refused, not a division by nil.
    [trust({ other_trust_income: '100', other_net_income: '-100', franked_distributions: '700', franked_deductions: '700' }, [['100']]),
      /^Net income without franking credits is nil or below/],
  ];
  for (const [input, message] of refusals) assert.throws(() => trustStreaming(input), { message });
});

// Net income of $300 franking credits alone, with nothing streamed: nil does not fall short of nil, so ss 115-225(2) and 207-37(2)
// apply no reduction, and s 207-57 allocates the whole credit (https://www.ato.gov.au/businesses-and-organisations/trusts/trust-income-losses-and-capital-gains/streaming-trust-capital-gains-and-franked-distributions/capital-gains/rateable-reduction).
test('net income made only of franking credits is assessed, not refused', () => {
  const r = trustStreaming(trust({ other_trust_income: '100', franked_distributions: '700', franked_deductions: '700' }, [['100']]));
  assert.equal(r.netIncome, 300);
  assert.equal(r.b1FrankingCredit, 300);
  assert.equal(r.b1Assessable, 300);
  assert.equal(r.amounts.reduced, false);
  // With net franked distributions above nil, nil net income without credits still falls short, and that case stays refused.
  assert.throws(() => trustStreaming(trust({ other_trust_income: '100', other_net_income: '-400', franked_distributions: '700', franked_deductions: '300' },
    [['100']])), { message: /^Net income without franking credits is nil or below/ });
});

const trustPage = (input) => {
  const fields = new Map(Object.entries({ 'other-income': input.other_trust_income, 'other-net': input.other_net_income, franked: input.franked_distributions,
    credits: input.franking_credits, 'franked-deductions': input.franked_deductions, gain: input.capital_gain,
    'gain-remaining': input.capital_gain_remaining, concessions: input.capital_gain_concessions, 'gain-income': input.capital_gain_trust_income,
    ...Object.fromEntries(input.beneficiaries.flatMap((b, i) => [[`b${i + 1}-name`, b.name], [`b${i + 1}-kind`, b.kind],
      [`b${i + 1}-entitlement`, b.present_entitlement], [`b${i + 1}-gain`, b.capital_gain_entitled], [`b${i + 1}-franked`, b.franked_entitled]])) }));
  return trustStreamingResult((name) => fields.get(name) ?? '', aud);
};

test('the page notes a rateable reduction and says when no adjusted Division 6 percentage is needed', () => {
  // Net income $2,300 less $600 of credits is $1,700, under the $500 gain and $1,400 franked: both scale by 17/19.
  const reduced = trustPage(trust({ other_trust_income: '-500', other_net_income: '-200', franked_distributions: '1400', capital_gain: '500',
    capital_gain_remaining: '500', capital_gain_trust_income: '300' }, [['300'], ['200']]));
  assert.match(reduced.note, /^Net income without franking credits is less than .* so both are reduced rateably, to \$447\.37 and \$1252\.63\. /);
  // Beneficiary 1 is specifically entitled to all of the gain and the franked distributions, so nothing is left to share.
  const whole = trustPage(trust({ other_trust_income: '700', other_net_income: '-200', franked_distributions: '700', capital_gain: '100',
    capital_gain_remaining: '100', capital_gain_trust_income: '100' }, [['1000', '100', '700']]));
  assert.deepEqual(whole.tables.shares.map((row) => row[4]), ['not needed', 'not needed']);
});

test('the page names section 99A when the trustee is assessed on nothing, reading a blank entitlement as nil', () => {
  const r = trustPage(trust({ other_trust_income: '100', capital_gain: '100', capital_gain_remaining: '100', capital_gain_trust_income: '200' },
    [['200', '200'], ['']]));
  assert.deepEqual(r.rows[3], ['Trustee assessed under section 99A, no beneficiary presently entitled', '$0.00']);
});
