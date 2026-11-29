// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toCents, bonusCents, grossUp,
  baseRateWages, annualSalaryWages, casualWages, levyCents,
  assertReportingMonthSupported,
  CASUAL_METHOD_CHANGE_MONTH, LEVY_RATE_FROM_MONTH, MAX_WAGES_CENTS,
  LEVY_RATE_AS_AT, LEVY_RATE_SOURCE, LEVY_RATE_NUMERATOR, LEVY_RATE_DENOMINATOR,
} from '../assets/levy.mjs';
import { readFileSync } from 'node:fs';
import { compute } from '../assets/levy-form.mjs';
import { workersCompensationResult } from '../assets/workers-compensation.mjs';
import { aud, formReader } from './form-fields.mjs';

const d = toCents; // dollars to cents, for readability below

// A stand-in for the casual form, holding exactly the strings a user typed.
// compute() reads it through form.elements and form.querySelector, so the fake
// only has to answer those. Anything omitted is left blank, which is what an
// untouched field gives.
function casualForm(typed) {
  const field = (name) => ({ value: typed[name] ?? '' });
  return {
    elements: {
      reportingMonth: field('reportingMonth'),
      instrumentSpecifiesLoading: { checked: Boolean(typed.instrumentSpecifiesLoading) },
      loadingQuantifiable: { checked: Boolean(typed.loadingQuantifiable) },
      casualBasePay: field('casualBasePay'),
      casualLoading: field('casualLoading'),
      ordinaryPay: field('ordinaryPay'),
      sacrificed: field('sacrificed'),
    },
    querySelector(selector) {
      assert.equal(selector, 'input[name="branch"]:checked');
      return { value: 'casual' };
    },
    querySelectorAll(selector) {
      assert.equal(selector, '.bonus-row');
      return [];
    },
  };
}

test('toCents rounds a float product to the nearest cent, never down', () => {
  // 0.29 * 100 is 28.999999999999996 in binary floating point, so truncating
  // made $0.29 and $1,234.29 a cent short.
  assert.equal(toCents(0.29), 29);
  assert.equal(toCents(1234.29), 123429);
});

test('D1 base rate: Formula A wins when there is nothing else', () => {
  const r = baseRateWages({ baseRateCents: d(6000) });
  assert.equal(r.formulaA, 600000);
  assert.equal(r.formulaB, 450000);
  assert.equal(r.winner, 'A');
  assert.equal(r.eligibleWagesCents, 600000);
  assert.equal(levyCents(r.eligibleWagesCents), 16200);
});

test('D2 base rate: Formula B wins once overtime and allowances are large', () => {
  const r = baseRateWages({
    baseRateCents: d(6000),
    overtimeAndPenaltyCents: d(3000),
    allowancesCents: d(500),
  });
  assert.equal(r.formulaB, 712500);
  assert.equal(r.winner, 'B');
  assert.equal(r.eligibleWagesCents, 712500);
  // s 3B(1)(b), Compilation No 12 (C2026C00364): '75% of the base rate of pay
  // paid to the employee, including' bonuses, overtime or penalty rates and
  // allowances. 0.75 x (6000 + 0 + 3000 + 500) = 7125.00, derived from that
  // wording rather than from this module. The rejected reading, 75% of base pay
  // plus the other components in full, would give 8000.00.
  assert.notEqual(r.formulaB, 800000);
  // 712500 * 27 / 1000 = 19237.5 cents exactly, rounds half up
  assert.equal(levyCents(r.eligibleWagesCents), 19238);
});

test('D2a base rate: an at-least-monthly bonus sits inside the 75% bracket', () => {
  // Formula A = 6000 + 400 = 6400.00; Formula B = 0.75 x (6000 + 400 + 3000 + 500)
  // = 7425.00. Adding the bonus outside the 75% factor would give 7525.00.
  // Bonus amounts cross the boundary in dollars and are converted by
  // bonusCents; the other three arguments are already cents.
  const r = baseRateWages({
    baseRateCents: d(6000),
    bonuses: [{ amount: 400, frequency: 'monthly' }],
    overtimeAndPenaltyCents: d(3000),
    allowancesCents: d(500),
  });
  assert.equal(r.formulaA, 640000);
  assert.equal(r.formulaB, 742500);
  assert.notEqual(r.formulaB, 752500);
  assert.equal(r.winner, 'B');
  assert.equal(r.eligibleWagesCents, 742500);
  // 742500 * 27 / 1000 = 20047.5 cents exactly, rounds half up
  assert.equal(levyCents(r.eligibleWagesCents), 20048);
});

test('D3 base rate: exact tie resolves to Formula A', () => {
  const r = baseRateWages({ baseRateCents: d(6000), overtimeAndPenaltyCents: d(2000) });
  assert.equal(r.formulaA, 600000);
  assert.equal(r.formulaB, 600000);
  assert.equal(r.winner, 'A', 'a tie is not a Formula B win');
  assert.equal(r.eligibleWagesCents, 600000);
});

test('D4 base rate: expense reimbursements never enter the Formula B bracket', () => {
  // The caller must exclude reimbursements. Passing 2500 of overtime and no
  // allowance is the correct encoding of "2500 overtime plus 500 reimbursement".
  const r = baseRateWages({ baseRateCents: d(6000), overtimeAndPenaltyCents: d(2500) });
  assert.equal(r.formulaB, 637500);
  assert.equal(r.eligibleWagesCents, 637500);
  assert.equal(levyCents(r.eligibleWagesCents), 17213); // 17212.5 rounds half up

  // Same payroll as D2, with the 500 classified as an expense reimbursement
  // rather than an allowance: s 3B(1)(b)(iii) leaves it outside the bracket, so
  // 0.75 x (6000 + 3000) = 6750.00 instead of D2's 7125.00. The classification
  // is the caller's; baseRateWages only ever sees the eligible amount.
  const reimbursed = baseRateWages({
    baseRateCents: d(6000),
    overtimeAndPenaltyCents: d(3000),
  });
  assert.equal(reimbursed.formulaA, 600000);
  assert.equal(reimbursed.formulaB, 675000);
  assert.equal(reimbursed.winner, 'B');
  assert.equal(reimbursed.eligibleWagesCents, 675000);
  // 675000 * 27 / 1000 = 18225 cents exactly
  assert.equal(levyCents(reimbursed.eligibleWagesCents), 18225);
});

test('D5 base rate: a monthly bonus counts in both formulas', () => {
  const r = baseRateWages({
    baseRateCents: d(6000),
    bonuses: [{ amount: 400, frequency: 'monthly' }],
  });
  assert.equal(r.formulaA, 640000);
  assert.equal(r.eligibleWagesCents, 640000);
  assert.equal(levyCents(r.eligibleWagesCents), 17280);
});

test('D6 base rate: an annual bonus is dropped, not spread', () => {
  const r = baseRateWages({
    baseRateCents: d(6000),
    bonuses: [{ amount: 12000, frequency: 'annually' }],
  });
  assert.equal(r.formulaA, 600000, 'annual bonus must not be added');
  assert.equal(r.eligibleWagesCents, 600000);
});

test('D7 base rate: salary sacrifice is grossed up', () => {
  const base = grossUp(d(5000), d(1000));
  assert.equal(base, 600000);
  const r = baseRateWages({ baseRateCents: base });
  assert.equal(r.eligibleWagesCents, 600000);
});

test('D8 annual salary: single limb, overtime and shift loading excluded', () => {
  const r = annualSalaryWages({
    annualSalaryPaidCents: d(10000),
    bonuses: [{ amount: 200, frequency: 'monthly' }],
  });
  assert.equal(r.branch, 's 3B(2)');
  assert.equal(r.eligibleWagesCents, 1020000);
  assert.equal(levyCents(r.eligibleWagesCents), 27540);
});

test('D9 casual: quantifiable loading is added as a third component', () => {
  const r = casualWages({
    reportingMonth: '2026-06',
    instrumentSpecifiesLoading: true,
    loadingQuantifiable: true,
    baseRatePayCents: d(1800),      // 40.00/hr x 45 hours
    casualLoadingCents: d(450),     // 25%
  });
  assert.equal(r.branch, 's 3B(3)(a)');
  assert.equal(r.eligibleWagesCents, 225000);
  assert.equal(levyCents(r.eligibleWagesCents), 6075);
});

test('D10 casual: unquantifiable loading uses the ordinary rate and is not added twice', () => {
  const r = casualWages({
    reportingMonth: '2026-06',
    instrumentSpecifiesLoading: true,
    loadingQuantifiable: false,
    ordinaryRatePayCents: d(2250),  // 50.00/hr all-in x 45 hours
    casualLoadingCents: d(450),     // must be ignored on this branch
  });
  assert.equal(r.branch, 's 3B(3)(b)');
  assert.equal(r.eligibleWagesCents, 225000);
});

test('D10b casual: pay the selected branch drops is reported, not silently zeroed', () => {
  // Both checkboxes default to unchecked, so a user who fills the base rate
  // and loading fields lands on s 3B(3)(b), which reads neither. The result
  // must name what it dropped instead of presenting a confident $0.00.
  const b = casualWages({
    reportingMonth: '2026-08',
    baseRatePayCents: d(1800),
    casualLoadingCents: d(450),
  });
  assert.equal(b.branch, 's 3B(3)(b)');
  assert.equal(b.eligibleWagesCents, 0);
  assert.deepEqual(b.ignored, ['baseRatePay', 'casualLoading']);

  // The mirror case: both boxes ticked, only the all-in ordinary rate filled.
  const a = casualWages({
    reportingMonth: '2026-08',
    instrumentSpecifiesLoading: true,
    loadingQuantifiable: true,
    ordinaryRatePayCents: d(2250),
  });
  assert.equal(a.branch, 's 3B(3)(a)');
  assert.equal(a.eligibleWagesCents, 0);
  assert.deepEqual(a.ignored, ['ordinaryRatePay']);

  // A branch that reads everything entered reports nothing ignored.
  assert.deepEqual(
    casualWages({ reportingMonth: '2026-08', ordinaryRatePayCents: d(2250) }).ignored,
    [],
  );
});

test('D10c casual: a salary sacrifice never makes a blank field look discarded', () => {
  // The sacrifice reaches the total on whichever component the branch reads,
  // so no component may be named as not counted. The failure this guards is a
  // controller that grosses the sacrifice into every pay argument: the blank
  // field then arrives non-zero, and the page tells the user money it did in
  // fact count was dropped.
  const a = compute(casualForm({
    reportingMonth: '2026-08',
    instrumentSpecifiesLoading: true,
    loadingQuantifiable: true,
    casualBasePay: '1800',
    casualLoading: '450',
    sacrificed: '100',
  }));
  assert.equal(a.branch, 's 3B(3)(a)');
  assert.equal(a.eligibleWagesCents, 235000, 'base pay, loading and sacrifice all count');
  assert.deepEqual(a.ignored, [], 'the all-in ordinary rate field was left blank');

  const b = compute(casualForm({
    reportingMonth: '2026-08',
    ordinaryPay: '2250',
    sacrificed: '100',
  }));
  assert.equal(b.branch, 's 3B(3)(b)');
  assert.equal(b.eligibleWagesCents, 235000, 'ordinary rate pay and sacrifice both count');
  assert.deepEqual(b.ignored, [], 'the base rate pay field was left blank');

  // The report still names pay the branch did drop, sacrifice or not.
  const dropped = compute(casualForm({
    reportingMonth: '2026-08',
    casualBasePay: '1800',
    casualLoading: '450',
    ordinaryPay: '2250',
    sacrificed: '100',
  }));
  assert.equal(dropped.eligibleWagesCents, 235000);
  assert.deepEqual(dropped.ignored, ['baseRatePay', 'casualLoading']);
});

test('D10d casual: the pre-2024 branch names the all-in rate it discards', () => {
  // Before 2024 there is one pay figure, so a user who fills both fields has
  // one of them thrown away. The audited defect survived here while the
  // controller collapsed the 2 fields into one argument: the engine could
  // not see the discarded figure, so the page said nothing about it.
  const result = compute(casualForm({
    reportingMonth: '2023-12',
    casualBasePay: '1800',
    ordinaryPay: '2250',
  }));
  assert.equal(result.branch, 'pre-2024');
  assert.equal(result.eligibleWagesCents, 180000, 'the base rate figure is the one read');
  assert.deepEqual(result.ignored, ['ordinaryRatePay']);

  // The casual loading has no place in the pre-2024 method, so an entered
  // loading is discarded there too and must be named.
  const withLoading = compute(casualForm({
    reportingMonth: '2023-12',
    casualBasePay: '1800',
    casualLoading: '450',
    ordinaryPay: '2250',
  }));
  assert.equal(withLoading.eligibleWagesCents, 180000);
  assert.deepEqual(withLoading.ignored, ['casualLoading', 'ordinaryRatePay']);

  // Only the all-in rate filled: it is read, so nothing is reported ignored.
  const allIn = compute(casualForm({ reportingMonth: '2023-12', ordinaryPay: '2250' }));
  assert.equal(allIn.eligibleWagesCents, 225000);
  assert.deepEqual(allIn.ignored, []);
});

test('D11 casual: months before January 2024 use the legacy method', () => {
  const r = casualWages({
    reportingMonth: '2023-12',
    instrumentSpecifiesLoading: true,
    loadingQuantifiable: true,
    baseRatePayCents: d(1800),
    casualLoadingCents: d(450),
  });
  assert.equal(r.branch, 'pre-2024');
  assert.equal(r.eligibleWagesCents, 180000, 'loading is excluded before 2024');
  assert.equal(levyCents(r.eligibleWagesCents), 4860);
});

test('pre-2024 casual controller selects ordinary pay before grossing up sacrifice', () => {
  const result = compute(casualForm({
    reportingMonth: '2023-12',
    ordinaryPay: '1000',
    sacrificed: '100',
  }));

  assert.equal(result.branch, 'pre-2024');
  assert.equal(result.eligibleWagesCents, 110000);
});

test('D11b casual: January 2024 itself is NOT legacy', () => {
  // Guards a string-comparison trap: "2024-01" < "2024-01-01" is true, so a
  // date-shaped constant would wrongly send January 2024 down the legacy path.
  assert.equal(CASUAL_METHOD_CHANGE_MONTH, '2024-01');
  const r = casualWages({
    reportingMonth: '2024-01',
    instrumentSpecifiesLoading: true,
    loadingQuantifiable: true,
    baseRatePayCents: d(1800),
    casualLoadingCents: d(450),
  });
  assert.equal(r.branch, 's 3B(3)(a)');
  assert.equal(r.eligibleWagesCents, 225000);
});

test('casualWages rejects an empty reportingMonth', () => {
  // Guards against "" < "2024-01" (true in JS), which would otherwise
  // silently misroute a blank field to the pre-2024 branch.
  assert.throws(() => casualWages({ reportingMonth: '' }), TypeError);
});

test('N140 months before July 2023 are refused, not priced at 2.7%', () => {
  // June 2023 falls before the verified register row (2023-07-01). The
  // engine must refuse it rather than apply the current rate.
  assert.throws(
    () => casualWages({ reportingMonth: '2023-06', ordinaryRatePayCents: d(10000) }),
    RangeError,
  );
  assert.throws(() => assertReportingMonthSupported('2023-06'), RangeError);
  assert.throws(() => assertReportingMonthSupported('2018-06'), RangeError);
});

test('N141 the July 2023 boundary month is supported and prices at 2.7%', () => {
  assert.doesNotThrow(() => assertReportingMonthSupported('2023-07'));
  assert.equal(LEVY_RATE_FROM_MONTH, '2023-07');
  const r = casualWages({ reportingMonth: '2023-07', ordinaryRatePayCents: d(10000) });
  assert.equal(r.branch, 'pre-2024');
  assert.equal(levyCents(r.eligibleWagesCents), 27000); // $10,000 at 2.7% is $270.00
});

test('assertReportingMonthSupported rejects malformed months', () => {
  assert.throws(() => assertReportingMonthSupported(''), TypeError);
  assert.throws(() => assertReportingMonthSupported(undefined), TypeError);
  assert.throws(() => assertReportingMonthSupported('2024-01-01'), TypeError);
  assert.throws(() => assertReportingMonthSupported(202401), TypeError);
  assert.throws(() => assertReportingMonthSupported('2026-13'), TypeError);
  assert.throws(() => assertReportingMonthSupported('2026-00'), TypeError);
});

test('compute carries the reporting month for every branch', () => {
  assert.equal(
    compute(casualForm({ reportingMonth: '2023-12', ordinaryPay: '2250' })).reportingMonth,
    '2023-12',
  );
  // The shared guard also refuses unsupported months through compute().
  assert.throws(
    () => compute(casualForm({ reportingMonth: '2023-06', ordinaryPay: '2250' })),
    RangeError,
  );
});

test('casualWages rejects an undefined reportingMonth', () => {
  assert.throws(() => casualWages({ reportingMonth: undefined }), TypeError);
});

test('casualWages rejects a full-date reportingMonth', () => {
  // Wrong shape, not just a wrong value: 'YYYY-MM-DD' must not pass.
  assert.throws(() => casualWages({ reportingMonth: '2024-01-01' }), TypeError);
});

test('casualWages still accepts valid YYYY-MM values and routes them as before', () => {
  const post = casualWages({
    reportingMonth: '2024-01',
    instrumentSpecifiesLoading: true,
    loadingQuantifiable: true,
    baseRatePayCents: d(1800),
    casualLoadingCents: d(450),
  });
  assert.equal(post.branch, 's 3B(3)(a)');
  assert.equal(post.eligibleWagesCents, 225000);

  const pre = casualWages({
    reportingMonth: '2023-12',
    instrumentSpecifiesLoading: true,
    loadingQuantifiable: true,
    baseRatePayCents: d(1800),
    casualLoadingCents: d(450),
  });
  assert.equal(pre.branch, 'pre-2024');
  assert.equal(pre.eligibleWagesCents, 180000);
});

test('D12 zero wages produce zero levy', () => {
  const r = baseRateWages({ baseRateCents: 0 });
  assert.equal(r.eligibleWagesCents, 0);
  assert.equal(levyCents(0), 0);
});

test('bonus frequency test admits weekly, fortnightly and monthly only', () => {
  const all = [
    { amount: 100, frequency: 'weekly' },
    { amount: 100, frequency: 'fortnightly' },
    { amount: 100, frequency: 'monthly' },
    { amount: 100, frequency: 'quarterly' },
    { amount: 100, frequency: 'halfYearly' },
    { amount: 100, frequency: 'annually' },
  ];
  assert.equal(bonusCents(all), 30000);
  assert.equal(bonusCents([]), 0);
  assert.equal(bonusCents(undefined), 0);
});

test('Formula B keeps fractional cents and is never rounded early', () => {
  // The real risk is not the literal, it is premature rounding. Rounding Formula B
  // to whole cents here would compound with the rounding in levyCents and would
  // also change which formula wins in a near-tie. This asserts the fraction
  // survives.
  const r = baseRateWages({ baseRateCents: 100003, overtimeAndPenaltyCents: 0 });
  assert.equal(r.formulaB, 75002.25);
  assert.notEqual(r.formulaB, Math.round(r.formulaB), 'must not be pre-rounded');
});

test('toCents rejects a non-finite amount', () => {
  assert.throws(() => toCents(NaN), TypeError);
  assert.throws(() => toCents(Infinity), TypeError);
});
test('oversized dollar amounts are rejected before conversion can lose cents or overflow', () => {
  for (const dollars of [1e308, 1e20, 1e12]) {
    assert.throws(() => toCents(dollars), RangeError);
  }
});

test('the levy rejects an unsafe combined total but keeps large supported amounts exact', () => {
  const wages = toCents(500_000_000_000);
  assert.equal(levyCents(wages), 1_350_000_000_000);
  assert.throws(() => levyCents(wages + wages), RangeError);
  for (const cents of [Infinity, NaN, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => levyCents(cents), RangeError);
  }
});

test('the supported upper boundary preserves cents and rounds quarter cents correctly', () => {
  assert.equal(toCents(MAX_WAGES_CENTS / 100), MAX_WAGES_CENTS);
  assert.throws(() => toCents(MAX_WAGES_CENTS / 100 + 0.01), RangeError);
  const limit = BigInt(MAX_WAGES_CENTS) * 4n;
  // Compare every fractional rounding position near the limit with exact integers.
  for (let offset = 0n; offset < 4000n; offset += 1n) {
    const quarters = limit - offset;
    const scaled = quarters * 27n;
    const expected = Number(scaled / 4000n + (scaled % 4000n >= 2000n ? 1n : 0n));
    assert.equal(levyCents(Number(quarters) / 4), expected);
  }
});

test('the levy constants mirror the latest register row', () => {
  const series = JSON.parse(readFileSync(
    new URL('../rates/register/series/coal-lsl-levy.json', import.meta.url), 'utf8'));
  const row = series.rows.at(-1);
  assert.equal(row.period_end, null);
  assert.equal(LEVY_RATE_NUMERATOR * 100 / LEVY_RATE_DENOMINATOR, Number(row.value));
  assert.equal(LEVY_RATE_FROM_MONTH, row.period_start.slice(0, 7));
  assert.equal(LEVY_RATE_AS_AT, row.verified_at);
  assert.equal(LEVY_RATE_SOURCE, row.primary_source.url);
});

test('levyCents prices only non-negative whole quarter cents up to the ceiling', () => {
  // Half up is ties away from zero only for non-negative wages, and the
  // integer division truncates toward zero, so a negative total is not priced.
  assert.throws(() => levyCents(-1), RangeError);
  assert.throws(() => levyCents(-0.25), RangeError);
  assert.ok(Object.is(levyCents(-0), 0));
  assert.equal(levyCents(0), 0);
  assert.equal(levyCents(0.25), 0);
  assert.throws(() => levyCents(0.1), RangeError, 'not a whole quarter cent');
  assert.throws(() => levyCents(Number.NaN), RangeError);
  assert.throws(() => levyCents(Infinity), RangeError);
  // The ceiling is inclusive; one quarter cent more is refused.
  assert.equal(levyCents(MAX_WAGES_CENTS), Number((BigInt(MAX_WAGES_CENTS) * 27n + 500n) / 1000n));
  assert.throws(() => levyCents(MAX_WAGES_CENTS + 0.25), RangeError);
});

// The workers compensation premium, another charge on the wages an employer declares. NSW, from icare's 'Premium calculation
// for small employers' (https://www.icare.nsw.gov.au/workers-compensation/employers/new-policy/premium-calculation-for-small-employers):
// $7,500 at a 4% WIC rate is $300, GST $30, and a dust diseases rate of 0.02% (GST included) adds $1.50: $331.50. The NT
// premium is the insurer's rate on wages plus GST (NT WorkSafe's 'Understanding workers compensation premiums',
// https://worksafe.nt.gov.au/forms-and-resources/bulletins/understanding-workers-compensation-premiums-northern-territory):
// $400,000 at 3.5% is $14,000 plus $1,400 GST, $15,400; on actual wages of $300,000, $11,550, a credit of $3,850.
test('the workers compensation page notes the NSW exemption, a credit on lower actual wages and each scheme’s facts', () => {
  const form = readFileSync('_includes/calculators/workers-compensation.html', 'utf8');
  const result = (changes) => workersCompensationResult(formReader(form, { actual: '', ...changes }), aud);
  const exempt = /^Wages of \$7,500 or less with no apprentice or trainee, outside a group: the employer may be exempt/;
  const small = result({ jurisdiction: 'AU-NSW', wages: '7500', rate: '4', dust: '0.02', reward: '0' });
  assert.deepEqual(small.rows[small.principal], ['Premium payable on the estimated wages', '$331.50']);
  assert.match(small.note, exempt);
  assert.doesNotMatch(result({ jurisdiction: 'AU-NSW', wages: '7500.01', rate: '4', dust: '0.02', reward: '0' }).note, exempt);
  const lower = result({ jurisdiction: 'AU-NT', actual: '300000' });
  assert.deepEqual(lower.rows.slice(lower.principal), [['Premium payable on the estimated wages', '$15,400.00'],
    ['Premium payable on the actual wages', '$11,550.00'], ['Adjustment: a credit, actual less estimate', '$3,850.00']]);
  assert.match(lower.inputs, /, rate 3\.5%, actual wages \$300,000\.00$/);
  const estimateOnly = result({ jurisdiction: 'AU-NT' });
  assert.equal(estimateOnly.rows.length, estimateOnly.principal + 1);
  assert.equal(estimateOnly.inputs, 'Northern Territory, estimated wages $400,000.00, rate 3.5%');
  // Each scheme's own facts in the inputs sentence.
  const inputs = (changes) => result(changes).inputs;
  assert.match(inputs({ jurisdiction: 'AU-QLD', rate: '1.5', apprentice: '50000', 'qld-start': 'q1' }),
    /, policy commencing from 1 July to 30 September 2026, apprentice wages \$50,000\.00$/);
  assert.match(inputs({ jurisdiction: 'AU-QLD', rate: '1.5', apprentice: '0', 'qld-start': 'q1' }), /2026$/);
  assert.match(inputs({ jurisdiction: 'AU-VIC', 'vic-employer': 'new', buyout: 'yes' }), /, a new employer registered 365 days, excess bought out$/);
  assert.match(inputs({ jurisdiction: 'AU-VIC', 'vic-employer': 'small', buyout: 'no' }), /, a small employer registered 365 days$/);
  assert.match(inputs({ jurisdiction: 'AU-SA', 'first-year': 'yes' }), /, first full financial year registered$/);
  assert.match(inputs({ jurisdiction: 'AU-SA', 'first-year': 'no', claims: '1000' }), /, claims costs \$1,000\.00$/);
  // Apprentice wages where the scheme has no deduction are refused; Victoria's message also covers exempt pay.
  assert.throws(() => result({ jurisdiction: 'AU-WA', apprentice: '1000' }),
    { message: 'There is no apprentice deduction for Western Australia here: enter 0 apprentice wages.' });
  assert.throws(() => result({ jurisdiction: 'AU-VIC', apprentice: '1000' }), { message: 'There is no apprentice deduction for Victoria here: '
    + 'enter 0 apprentice wages, and leave exempt apprentice and trainee pay out of the remuneration.' });
});
