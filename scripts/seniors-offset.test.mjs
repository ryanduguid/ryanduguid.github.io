// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The seniors and pensioners tax offset (ITAA 1936 s 160AAAA) on the income tax page: the ATO's examples, each year's
// thresholds, the higher Medicare levy thresholds, the refusals, the page's words and its tool.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { INCOME_TAX_YEARS, SENIORS_LEVY_THRESHOLDS, medicareLevySurcharge } from '../assets/income-tax.mjs';
import { seniorsOffset } from '../assets/individual-offsets.mjs';
import { taxEstimate } from '../assets/tax-estimate.mjs';
import { individualResult } from '../assets/individual-tax-results.mjs';
import { incomeTaxTool } from '../assets/webmcp-individual-pay.mjs';
import { aud, formReader, readCalculatorInclude } from './form-fields.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed paths in this file
const spouse = (rebateIncome, transfer) => ({ rebateIncome, taxableIncome: 0, eligible: false, exemptPension: 0, ...transfer });
const ESTIMATE = { year: '2025-26', residency: 'resident', taxable: '34000', fringe: '0', super: '0', losses: '0', foreign: '0',
  studyLoan: false, uncoveredDays: '0', spouse: null, children: '0', withheld: '0' };
const SINGLE = { ...ESTIMATE, seniors: { status: 'single' } };
const COUPLE = { ...ESTIMATE, spouse: '0', spouseTaxable: '0', seniors: { status: 'couple', spouseRebate: '0', spouseEligible: false } };

// ATO, 'Seniors and pensioners tax offset', read 23 December 2026.
test('the 9 ATO examples for 2025-26', () => {
  const of = (status, income, other) => seniorsOffset('2025-26', status, income, other ?? null).offset;
  const couple = (income, other) => of('couple', income, spouse(other));
  assert.deepEqual([couple(23020, 25677), couple(25677, 23020)], [1602, 1602], 'Clare and Roy');
  assert.deepEqual([couple(64020, 25677), couple(25677, 64020)], [0, 0], 'Deb and Ivan');
  assert.deepEqual([couple(54020, 25677), couple(25677, 54020)], [0, 1602], 'Ying and Li Jun');
  assert.equal(of('single', 85690), 0, 'Marko');
  assert.equal(of('single', 32178), 2230, 'Simon');
  assert.equal(of('single', 39000), 1720, 'José');
  assert.equal(couple(33650, 0), 1270, 'Keith');
  assert.deepEqual([couple(32590, 26780), couple(26780, 32590)], [1403, 1602], 'Vanh and Mai');
  // The example gives no rebate income for the spouse: either end of what it allows gives the same offset.
  for (const rebate of [10000, 33732]) {
    const r = seniorsOffset('2025-26', 'illness_separated', 48000, spouse(rebate, { taxableIncome: 10000, eligible: true }));
    assert.deepEqual([r.transferred, r.threshold, r.cutOut, r.offset], [1440, 39912, 50052, 2469]);
  }
});

test('$34,000 in 2025-26 owes nothing with the offset and $2,426.90 without it', () => {
  const r = taxEstimate(SINGLE);
  assert.deepEqual([r.tax, r.seniors, r.offset, r.medicare, r.assessed], [2528, 2230, 298, 0, 0]);
  assert.equal(taxEstimate(ESTIMATE).assessed, 2426.9);
});

// Typed again from the engine's evidence table and its test for 2027-28.
const AT_16 = { single: [2230, 34919, 52759], illness_separated: [2040, 33732, 50052], couple: [1602, 30994, 43810] };
const TABLE = {
  '2024-25': AT_16, '2025-26': AT_16,
  '2026-27': { single: [2230, 36034, 53874], illness_separated: [2040, 34767, 51087], couple: [1602, 31847, 44663] },
  '2027-28': { single: [2230, 37137, 54977], illness_separated: [2040, 35950, 52270], couple: [1602, 32822, 45638] },
};

test('each threshold and cut-out at $1 below, at and $1 above, single and for each partner', () => {
  for (const [year, statuses] of Object.entries(TABLE)) {
    for (const [status, [base, threshold, cutOut]] of Object.entries(statuses)) {
      const run = (income) => seniorsOffset(year, status, income, status === 'single' ? null : spouse(income));
      const name = `${year} ${status}`;
      assert.deepEqual([run(threshold).threshold, run(threshold).cutOut], [threshold, cutOut], name);
      // 12.5 cents rounds back up to the base amount; $8 takes off the first whole dollar.
      assert.deepEqual([-1, 0, 1, 8, 9].map((by) => run(threshold + by).offset), [base, base, base, base - 1, base - 1], name);
      assert.deepEqual([-1, 0, 1].map((by) => run(cutOut + by).offset), [1, 0, 0], name);
      if (status === 'single') continue;
      // Each partner is tested on half the joint income, whoever has it.
      for (const by of [-1, 0, 1]) {
        assert.equal(seniorsOffset(year, status, 20000, spouse(2 * cutOut - 20000 + by)).offset, by < 0 ? base : 0, name);
      }
    }
  }
});

test('a spouse’s unused offset passes only from an eligible spouse to a person above their own threshold', () => {
  const at = (income, transfer, rebate = 0) => seniorsOffset('2025-26', 'couple', income, spouse(rebate, transfer));
  const all = { eligible: true };
  assert.deepEqual([at(30994, all).offset, at(30995, all).offset], [1602, 3204]);
  assert.deepEqual([at(40000, all).threshold, at(40000, all).offset], [39035, 3084]);
  assert.equal(at(40000, { eligible: false }).offset, 477);
  for (const [taxableIncome, exemptPension, unused] of [[6000, 0, 1602], [6001, 0, 1601.85], [16680, 0, 0], [2000, 4000, 1602],
    [2001, 4000, 1601.85], [12679, 4000, 0.15], [12681, 4000, 0]]) {
    assert.equal(at(40000, { eligible: true, taxableIncome, exemptPension }).transferred, unused, `${taxableIncome} ${exemptPension}`);
  }
  assert.deepEqual([at(43810, all, 43810).transferred, at(43810, all, 43810).offset], [0, 0]);
});

const { cases } = JSON.parse(read('./seniors-offset-engine-differential.json'));

/** The page's estimate for a personal-tax-estimate call. */
function fromCall(call) {
  const [own, levy, surcharge] = [call['seniors-pensioners-tax-offset'], call['medicare-levy'] ?? {}, call['medicare-levy-surcharge'] ?? {}];
  const benefit = call['beneficiary-tax-offset']?.rebatable_benefit;
  const residency = { full_year_resident: 'resident', part_year_resident: 'part-year', foreign_resident: 'foreign' }[call.residency];
  const fringe = Number(surcharge.reportable_fringe_benefits ?? 0);
  return taxEstimate({ ...ESTIMATE, year: call.year, residency, taxable: call.taxable_income, fringe: String(fringe),
    super: String(Number(own.rebate_income) - Number(call.taxable_income) - fringe), uncoveredDays: String(surcharge.days_without_cover ?? 0),
    spouse: surcharge.spouse_income_for_surcharge_purposes ?? null, spouseTaxable: levy.spouse_taxable_income, children: String(levy.dependent_children ?? 0),
    netLabour: call.net_labour_income, offsets: benefit && { rebatableBenefit: benefit },
    partYear: call.part_year_residency_months && { months: call.part_year_residency_months, eligiblePensioner: call.eligible_pensioner,
      nonResidentDays: levy.non_resident_days },
    seniors: { status: own.status, fringe57a: '0', spouseRebate: own.spouse_rebate_income, spouseEligible: own.spouse_sapto_eligible,
      spouseExemptPension: own.spouse_exempt_pension_income ?? '0' } });
}

test('the offset agrees with australian-accounting to the cent on every differential case', () => {
  assert.equal(cases.length, 543);
  assert.equal(cases.filter((c) => c.refused).length, 6);
  assert.match(markup, /on 543 cases, 6 of them refusals/);
  assert.ok(cases.filter((c) => Number(c.amounts?.spouse_unused_amount_transferred) > 0).length > 25);
  for (const { source, command, call, amounts, refused } of cases) {
    const name = `${source} ${JSON.stringify(call)}`;
    if (refused) {
      assert.throws(() => fromCall(call), /seniors and pensioners tax offset/, name);
      continue;
    }
    if (command === 'medicare-levy') {
      const r = taxEstimate({ ...SINGLE, year: call.year, taxable: call.taxable_income, children: String(call.dependent_children ?? 1),
        soleCare: String(call.dependent_children ?? 0), netLabour: call.year === '2027-28' ? '0' : undefined });
      assert.deepEqual([r.medicare.toFixed(2), r.seniorsClaim.offset.toFixed(2)], [amounts.medicare_levy, amounts.seniors_pensioners_tax_offset], name);
      continue;
    }
    const r = fromCall(call);
    const c = r.seniorsClaim;
    const ours = { basic_income_tax: r.tax, working_australians_tax_offset_applied: r.wato, seniors_pensioners_tax_offset_applied: r.seniors,
      low_income_tax_offset_applied: r.offset, income_tax_after_offsets: r.netTax, medicare_levy: r.medicare, medicare_levy_surcharge: r.surcharge,
      total_before_credits: r.assessed, rebate_income_tested: c.tested, spouse_unused_amount_transferred: c.transferred, rebate_threshold: c.threshold,
      cut_out_threshold: c.cutOut, seniors_pensioners_tax_offset: c.offset };
    for (const [key, value] of Object.entries(amounts)) assert.equal(ours[key].toFixed(2), value, `${key}: ${name}`); // eslint-disable-line security/detect-object-injection -- the key is from the fixture
  }
});

test('the higher levy thresholds need at least $1 of the offset', () => {
  assert.deepEqual(SENIORS_LEVY_THRESHOLDS, { '2027-28': [44268, 61623], '2026-27': [44268, 61623], '2025-26': [44268, 61623], '2024-25': [43020, 59886] });
  const levy = (taxable) => taxEstimate({ ...SINGLE, taxable }).medicare;
  // 10% of $52,758 less $44,268 with $1 of the offset, then 2% of $52,759 with none.
  assert.deepEqual([levy('44268'), levy('44269'), levy('52758'), levy('52759')], [0, 0.1, 849, 1055.18]);
  // Ashton, living apart because of illness (ATO, 'Medicare levy reduction for family income'): $543.20 less $450.30.
  const ashton = taxEstimate({ ...COUPLE, taxable: '49700', spouse: '21700', spouseTaxable: '21700',
    seniors: { status: 'illness_separated', spouseRebate: '21700', spouseEligible: true, spouseExemptPension: '0' } });
  assert.deepEqual([ashton.medicare, ashton.familyReduction], [92.9, { income: 71400, threshold: 61623, before: 543.2 }]);
  // The spouse's higher family threshold can pass on a reduction where this person's ordinary one gives none (s 8(4)):
  // $1,358.90 x 45,000/98,000 less the spouse's $73.20 is $550.78 off $1,060.
  const mixed = taxEstimate({ ...COUPLE, taxable: '53000', spouse: '45000', spouseTaxable: '45000', children: '7',
    seniors: { status: 'illness_separated', spouseRebate: '45000', spouseEligible: true, spouseExemptPension: '0' } });
  assert.deepEqual([mixed.seniors, mixed.seniorsClaim.spouseSenior, mixed.medicare], [0, true, 509.22]);
  // At or below the spouse's own family threshold of $74,637 the spouse has no levy (s 8(1)), so nothing passes on:
  // $98.90 less $105.20 x 29,000/74,000.
  const within = taxEstimate({ ...COUPLE, taxable: '29000', super: '25000', spouse: '45000', spouseTaxable: '45000', children: '3',
    seniors: { status: 'illness_separated', spouseRebate: '45000', spouseEligible: true, spouseExemptPension: '0' } });
  assert.deepEqual([within.seniors, within.seniorsClaim.spouseSenior, within.medicare], [0, true, 57.67]);
  // An eligible spouse with no offset of their own keeps the ordinary thresholds: half of $96,770 is above the cut-out.
  const neither = taxEstimate({ ...COUPLE, taxable: '34444', super: '17993', spouse: '44333', spouseTaxable: '44333', children: '3',
    seniors: { status: 'couple', spouseRebate: '44333', spouseEligible: true, spouseExemptPension: '0' } });
  assert.deepEqual([neither.seniors, neither.seniorsClaim.spouseSenior, neither.medicare], [0, false, 643.3]);
});

test('rebate income counts super, losses and fringe benefits, and 53% of a section 57A employer’s', () => {
  const claim = (fields, fringe57a) => taxEstimate({ ...SINGLE, ...fields, seniors: { status: 'single', fringe57a } }).seniorsClaim.rebateIncome;
  assert.equal(claim({ super: '1000', losses: '200' }), 35200);
  assert.equal(claim({ fringe: '5001' }, '0'), 39001);
  assert.equal(claim({ fringe: '5001' }, '5001'), 34000 + 2650);
  assert.equal(claim({ fringe: '5001' }, '1000'), 34000 + 4001 + 530);
  for (const blank of [undefined, '', ' ']) {
    assert.throws(() => claim({ fringe: '5001' }, blank), { field: 'seniors-fringe', message: /^Enter how much of your reportable fringe benefits/ });
  }
  assert.throws(() => claim({ fringe: '5001' }, '5002'), { field: 'seniors-fringe', message: /no more than your reportable/ });
});

test('the offset comes off before the low income and foreign income tax offsets and is not refunded', () => {
  const foreign = { foreign_tax_paid: '900', nane_foreign_tax: '0', limit_method: 'default' };
  const r = taxEstimate({ ...SINGLE, taxable: '46000', offsets: { foreign } });
  // Tax of $4,588, then $845 of this offset, $310 of the low income tax offset and $900 of foreign tax.
  assert.deepEqual([r.tax, r.seniors, r.offset, r.foreignOffset, r.netTax], [4588, 845, 310, 900, 2533]);
  const small = taxEstimate({ ...SINGLE, taxable: '20000' });
  assert.deepEqual([small.tax, small.seniors, small.offset, small.assessed], [288, 288, 0, 0]);
});

test('the offset is refused where the engine refuses it or a fact is missing', () => {
  const refuse = (fields, message) => assert.throws(() => taxEstimate({ ...SINGLE, ...fields }), message);
  for (const year of INCOME_TAX_YEARS.filter((y) => !Object.hasOwn(SENIORS_LEVY_THRESHOLDS, y))) refuse({ year }, /worked out for 2024-25 to 2027-28 only/);
  for (const residency of ['foreign', 'working-holiday']) refuse({ residency }, /full-year Australian resident only/);
  refuse({ residency: 'part-year', partYear: { months: 9, eligiblePensioner: true, nonResidentDays: 106 } }, /full-year Australian resident only/);
  refuse({ offsets: { rebatableBenefit: '100' } }, { field: 'rebatable-benefit', message: /only the greater/ });
  refuse({ seniors: { status: 'couple' } }, /with no spouse is single/);
  assert.throws(() => seniorsOffset('2025-26', 'widowed', 0, null), /Choose single, couple/);
  const couple = (fields) => () => taxEstimate({ ...COUPLE, seniors: { ...COUPLE.seniors, ...fields } });
  assert.throws(couple({ status: 'single' }), /is one of a couple/);
  assert.throws(couple({ spouseRebate: undefined }), /Enter your spouse’s rebate income/);
  assert.throws(couple({ spouseEligible: undefined }), /Say whether your spouse is also eligible/);
  assert.throws(couple({ spouseEligible: true }), /Enter your spouse’s exempt pension income/);
  assert.throws(couple({ spouseRebate: '1.50' }), /whole number/);
  const earning = { ...COUPLE, spouse: '50000', spouseTaxable: '50000' };
  assert.throws(() => taxEstimate({ ...earning, seniors: { ...COUPLE.seniors, spouseRebate: '49999' } }),
    { field: 'spouse-rebate', message: /at least your spouse’s taxable income/ });
  assert.equal(taxEstimate({ ...earning, seniors: { ...COUPLE.seniors, spouseRebate: '50000' } }).seniorsClaim.tested, 42000);
  assert.throws(() => medicareLevySurcharge({ year: '2025-26', taxable: -1, fringe: 0, super: 0, losses: 0, spouse: null, children: 0, uncoveredDays: 0 }),
    /non-negative whole dollars/);
});

test('answering no leaves every recorded estimate as it was', () => {
  const { rows } = JSON.parse(read('../_data/individual_tax_cases.json'))['income-tax'];
  assert.ok(new Set(rows.map(({ call: [r] }) => r.year)).size > 5);
  for (const { case: name, call: [r], result } of rows) assert.deepEqual(taxEstimate({ ...r, seniors: undefined }), result, name);
});

const markup = readCalculatorInclude('income-tax', (path) => read(`../${path}`));
const page = (fields) => individualResult('income-tax', formReader(markup, { year: '2025-26', fringe: '0', uncovered: '0', withheld: '0',
  income: '34000', ...fields }), aud);
const row = (r, label) => r.rows.find(([name]) => name === label)?.[1];
const LABEL = 'Seniors and pensioners tax offset';
const one = { seniors: 'yes', 'seniors-past-spouse': 'no' };
const two = { seniors: 'yes', spouse: 'yes', 'spouse-income': '0', 'spouse-taxable': '0', 'spouse-rebate': '0', 'seniors-illness': 'no' };

test('the page shows the offset, what it rests on and the answers it used', () => {
  const r = page(one);
  assert.deepEqual([row(r, LABEL), row(r, 'Low income tax offset'), row(r, 'Medicare levy'), r.rows.at(-1)],
    ['$2,230.00', '$298.00', '$0.00', ['Refund estimate', '$0.00']]);
  assert.match(r.note, /^Seniors and pensioners tax offset of \$2,230: rebate income of \$34,000 is below the cut-out of \$52,759, and the offset falls by 12\.5 cents for each dollar of your own rebate income, \$34,000, above \$34,919\. The Medicare levy uses the higher threshold for that offset, \$44,268\. Income/);
  assert.match(r.inputs, /, eligible for the seniors and pensioners tax offset as a single person$/);
  const none = page({ ...one, income: '52759' });
  assert.equal(row(none, LABEL), '$0.00');
  assert.match(none.note, /^No seniors and pensioners tax offset: rebate income of \$52,759 is not below the cut-out of \$52,759\. The Medicare levy uses the ordinary thresholds/);
  assert.match(page({ ...one, income: '20000' }).note, /\$1,942\.00 of the offset is more than your tax and is not refunded/);
  assert.match(page({ ...one, year: '2026-27' }).note, /The 2026-27 offset thresholds are worked out from the law/);
  assert.match(page({ ...one, fringe: '3000', 'seniors-fringe': '1000' }).inputs, /, with \$1,000\.00 of the fringe benefits from a section 57A employer$/);
  const keith = page({ ...two, income: '33650', 'spouse-seniors': 'no' });
  assert.equal(row(keith, LABEL), '$1,270.00');
  assert.match(keith.note, /half of your and your spouse’s rebate income, \$16,825\.00, is below the cut-out of \$43,810/);
  assert.match(keith.inputs, /tax offset as one of a couple, spouse’s rebate income \$0\.00, spouse not eligible$/);
  // A spouse on $5,000 passes on all $1,602, or none once $20,000 of exempt pension takes 15% of $19,000 off it.
  const exempt = (income, amount) => page({ ...two, income, 'spouse-taxable': '5000', 'spouse-rebate': '5000', 'spouse-seniors': 'yes', 'spouse-exempt-pension': amount });
  assert.deepEqual(['0', '20000'].map((amount) => row(exempt('40000', amount), LABEL)), ['$3,084.00', '$477.00']);
  assert.match(exempt('20000', '0').note, /is not refunded\. Some may pass to your spouse, which this result does not work out/);
  assert.doesNotMatch(exempt('70000', '0').note, /unused/);
  const ninth = page({ ...two, income: '48000', 'spouse-taxable': '10000', 'spouse-rebate': '10000', 'seniors-illness': 'yes',
    'spouse-seniors': 'yes', 'spouse-exempt-pension': '0' });
  assert.equal(row(ninth, LABEL), '$2,469.00');
  assert.match(ninth.note, /Your spouse’s unused \$1,440\.00 was added to yours before that fall/);
  assert.match(ninth.inputs, /living apart because of illness, spouse’s rebate income \$10,000\.00, spouse also eligible, with exempt pension income of \$0\.00$/);
});

test('the page asks for each fact and refuses a spouse for part of the year', () => {
  assert.throws(() => page({ seniors: 'yes', 'seniors-past-spouse': '' }), /Say whether you had a spouse at any time/);
  assert.throws(() => page({ ...one, 'seniors-past-spouse': 'yes' }), { field: 'seniors-past-spouse', message: /spouse for only part of it/ });
  assert.throws(() => page({ ...two, 'seniors-illness': '' }), /live apart because of illness/);
  assert.throws(() => page({ ...two, 'spouse-seniors': '' }), /Say whether your spouse is also eligible/);
  assert.throws(() => page({ ...one, year: '2023-24' }), /2024-25 to 2027-28 only/);
  assert.throws(() => page({ ...one, 'rebatable-benefit': '9000' }), /only the greater/);
});

test('answering no adds nothing to the page’s result', () => {
  for (const year of INCOME_TAX_YEARS) assert.doesNotMatch(JSON.stringify(page({ year, 'net-labour': '0' })), /seniors/i, year);
  assert.equal(page({}).rows.at(-1)[1], '$2,426.90');
});

test('the question is always on show with an answer, so an old link or file without one waits for Calculate', () => {
  // restoreScenario calculates only when every field in use is in the link or file, and an answered radio is always in use.
  const open = [];
  for (const [tag] of markup.slice(0, markup.indexOf('name="seniors"')).matchAll(/<\/?fieldset\b[^>]*>/g)) {
    if (tag.startsWith('</')) open.pop();
    else open.push(tag);
  }
  assert.ok(open.every((tag) => !tag.includes('data-show-field')), open.join(' '));
  assert.match(markup, /name="seniors" value="no" checked/);
  assert.equal(markup.match(/<fieldset/g).length, markup.match(/<\/fieldset>/g).length);
});

test('no follow-up answer is served and nothing asks for an age or date of birth', () => {
  // The form alone: other calculators on the page ask for ages and dates of their own.
  const form = read('../_includes/calculators/income-tax-form.html');
  const inputs = [...form.matchAll(/<input\b[^>]*>/g)].map(([tag]) => tag);
  const follow = inputs.filter((tag) => / name="(?:seniors-[^"]+|spouse-(?:rebate|seniors|exempt-pension))"/.test(tag));
  assert.equal(follow.length, 9);
  for (const tag of follow) {
    assert.doesNotMatch(tag, / checked/);
    if (tag.includes('type="number"')) assert.doesNotMatch(tag, / value=/);
  }
  assert.ok(inputs.every((tag) => !/name="[^"]*(?:birth|\bage\b|dob)/i.test(tag) && !tag.includes('type="date"')));
  assert.match(form, /does not ask your age or date of birth/);
});

test('the page no longer says the offset is not worked out', () => {
  assert.doesNotMatch(markup, /works out neither that offset|thresholds are not worked out|does not work out that offset/);
  assert.match(markup, /answer yes to that question, or the result can show too much tax/);
  assert.match(markup, /the higher Medicare levy thresholds of a spouse who is entitled to that offset when you are not/);
});

test('the tool takes the same answers and gives the same result', async () => {
  const tool = incomeTaxTool(taxEstimate, INCOME_TAX_YEARS);
  const base = { incomeYear: '2025-26', residency: 'resident', taxableIncome: 34000 };
  const single = await tool.execute({ ...base, seniorsOffset: { status: 'single' } });
  assert.deepEqual([single.seniorsAndPensionersTaxOffset, single.lowIncomeTaxOffset, single.medicareLevy, single.total], ['2230.00', '298.00', '0.00', '0.00']);
  assert.equal((await tool.execute(base)).seniorsAndPensionersTaxOffset, undefined);
  const couple = { ...base, taxableIncome: 48000, spouseIncome: 10000, spouseTaxableIncome: 10000 };
  const facts = { status: 'illness_separated', spouseRebateIncome: 10000, spouseEligible: true, spouseExemptPensionIncome: 0 };
  assert.equal((await tool.execute({ ...couple, seniorsOffset: facts })).seniorsAndPensionersTaxOffset, '2469.00');
  const pension = { ...base, taxableIncome: 40000, spouseIncome: 5000, spouseTaxableIncome: 5000,
    seniorsOffset: { status: 'couple', spouseRebateIncome: 5000, spouseEligible: true, spouseExemptPensionIncome: 20000 } };
  assert.equal((await tool.execute(pension)).seniorsAndPensionersTaxOffset, '477.00');
  const refused = (seniors, message, over = couple) => assert.rejects(tool.execute({ ...over, seniorsOffset: seniors }), message);
  await refused({ ...facts, spouseEligible: false }, /spouseExemptPensionIncome with spouseEligible true only/);
  await refused({ status: 'couple' }, /Enter your spouse’s rebate income/);
  await refused({ status: 'single' }, /is one of a couple/);
  for (const extra of [{ spouseRebateIncome: 0 }, { spouseEligible: false }]) {
    await refused({ status: 'single', ...extra }, /Leave out the spouse’s details/, base);
  }
  await refused({ status: 'single' }, /how much of your reportable fringe benefits/, { ...base, reportableFringeBenefits: 5000 });
  await refused({ status: 'single' }, /2024-25 to 2027-28 only/, { ...base, incomeYear: '2022-23' });
  assert.match(tool.description, /Without seniorsOffset it leaves out that offset and the higher Medicare levy thresholds/);
});
