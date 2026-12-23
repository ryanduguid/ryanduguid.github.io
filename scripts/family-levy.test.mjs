// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The Medicare levy family reduction (Medicare Levy Act 1986 s 8) on the income tax page: each year's thresholds,
// the sharing between spouses, a sole parent, the study loan rule that follows it and the page's own words.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FAMILY_THRESHOLDS, INCOME_TAX_YEARS, MEDICARE_THRESHOLDS, incomeTax } from '../assets/income-tax.mjs';
import { taxEstimate } from '../assets/tax-estimate.mjs';
import { individualResult } from '../assets/individual-tax-results.mjs';
import { incomeTaxTool } from '../assets/webmcp-individual-pay.mjs';
import { aud, formReader, readCalculatorInclude } from './form-fields.mjs';

const levy = (income, year, family, partYear) => incomeTax(String(income), year, partYear ? 'part-year' : 'resident', partYear,
  year === '2027-28' ? '0' : undefined, family).medicare;
const PART_YEAR = { months: 9, eligiblePensioner: false, nonResidentDays: 106 };

// Typed again from s 8(5) of each year's compilation, with the ATO's upper family threshold and its increase for each
// child: 'For all other taxpayers, enter $48,958' and 'Multiply row i by $4,496' in 'Medicare levy reduction or
// exemption', myTax instructions 2021 to 2026, read 22 December 2026. The ATO gives none for 2026-27 or 2027-28 yet.
const YEARS = [
  ['2027-28', 47238, 4338, 59047, 5423], ['2026-27', 47238, 4338, 59047, 5423], ['2025-26', 47238, 4338, 59047, 5423],
  ['2024-25', 45907, 4216, 57383, 5270], ['2023-24', 43846, 4027, 54807, 5034], ['2022-23', 40939, 3760, 51173, 4700],
  ['2021-22', 39402, 3619, 49252, 4523], ['2020-21', 39167, 3597, 48958, 4496],
];

test('each year’s family levy is nil to its threshold, phases in and ends at the ATO’s upper threshold', () => {
  assert.deepEqual(YEARS.map(([year]) => year), INCOME_TAX_YEARS);
  for (const [year, base, perChild, upper, upperChild] of YEARS) {
    assert.deepEqual(FAMILY_THRESHOLDS[year], [base, perChild], year); // eslint-disable-line security/detect-object-injection -- the year is from this test's own list
    for (const children of [0, 1, 2, 3, 4]) {
      const threshold = base + children * perChild;
      // The s 8(2) reduction reaches nil where family income is 1.25 times the threshold: 2% of T = 8% of the excess.
      const top = Math.floor(threshold * 1.25);
      assert.ok(Math.abs(upper + children * upperChild - top) <= 3, `${year} ${children}: the ATO’s upper threshold`);
      for (const spouse of [0, null]) {
        const run = (income) => levy(income, year, { spouse, children });
        const name = `${year}, ${children} children, spouse ${spouse}`;
        assert.deepEqual([run(threshold - 1), run(threshold)], [0, 0], name);
        // A dollar above it: 2% of the dollar and the 8 cents the reduction has lost.
        assert.equal(run(threshold + 1), 0.1, name);
        assert.equal(Math.round(run(top) * 100), 2 * top - (2 * threshold - 8 * (top - threshold)), name);
        assert.ok(run(top - 1) < (top - 1) / 50, name);
        assert.equal(run(top + 1), (2 * (top + 1)) / 100, name);
      }
    }
  }
});

/** The levies of 2 spouses in cents, from the Act and not the engine's route: both people's levies and reductions are
 * worked side by side as whole numbers over family income, and s 8(4) then moves each excess across.
 * @returns {[number, number]} */
function coupleByTheAct(incomes, year, children) {
  const [single] = MEDICARE_THRESHOLDS[year]; // eslint-disable-line security/detect-object-injection -- the year is from this test's own list
  const [, base, perChild] = YEARS.find(([name]) => name === year);
  const family = BigInt(incomes[0] + incomes[1]);
  const threshold = BigInt(base + children * perChild);
  const own = incomes.map((income) => (income <= single ? 0n : BigInt(Math.min(income * 2, (income - single) * 10))));
  if (family <= threshold) return [0, 0];
  const amount = 2n * threshold > 8n * (family - threshold) ? 2n * threshold - 8n * (family - threshold) : 0n;
  const shared = own[0] > 0n && own[1] > 0n;
  const parts = incomes.map((income, i) => (own[i] === 0n ? 0n : amount * (shared ? BigInt(income) : family))); // eslint-disable-line security/detect-object-injection -- the index is 0 or 1
  const over = parts.map((part, i) => (part > own[i] * family ? part - own[i] * family : 0n)); // eslint-disable-line security/detect-object-injection -- the index is 0 or 1
  return incomes.map((_, i) => {
    const left = own[i] * family - parts[i] - (shared ? over[1 - i] : 0n); // eslint-disable-line security/detect-object-injection -- the index is 0 or 1
    return Number((2n * (left > 0n ? left : 0n) + family) / (2n * family));
  });
}

test('the family levy agrees with s 8 worked independently for both spouses in every year', () => {
  let shared = 0;
  let cases = 0;
  for (const year of INCOME_TAX_YEARS) {
    const [single, limit] = MEDICARE_THRESHOLDS[year]; // eslint-disable-line security/detect-object-injection -- the year is from this test's own list
    const incomes = [0, single - 1, single, single + 1, single + 13, single + 989, single + 1989, limit, limit + 1, 39999, 45001, 52003, 90000];
    for (const children of [0, 1, 3, 7]) {
      for (const a of incomes) {
        for (const b of incomes) {
          const expected = coupleByTheAct([a, b], year, children);
          const got = [levy(a, year, { spouse: b, children }), levy(b, year, { spouse: a, children })].map((x) => Math.round(x * 100));
          assert.deepEqual(got, expected, `${year} ${a} ${b} ${children}`);
          cases += 1;
          if (a > single && b > single && expected[0] < Math.min(a * 2, (a - single) * 10)) shared += 1;
        }
      }
    }
  }
  assert.equal(cases, 8 * 4 * 13 * 13);
  assert.ok(shared > 500, String(shared));
});

// australian-accounting's tests/medicare_family.rs, worked there by hand from the Act: [year, taxable income, the
// spouse's or null, children, levy]. Its cases for a person entitled to the seniors offset are in seniors-offset.test.mjs.
test('the family levy gives australian-accounting’s medicare-levy results', () => {
  for (const [year, income, spouse, children, expected] of [
    ['2024-25', 57383, 0, 0, 1147.6], ['2024-25', 62653, null, 1, 1253], ['2025-26', 59047, 0, 0, 1180.9],
    ['2025-26', 69892, null, 2, 1397.8], ['2025-26', 69893, null, 2, 1397.86], ['2025-26', 75316, null, 3, 1506.32],
    ['2025-26', 40000, 30000, 3, 557.03], ['2025-26', 30000, 40000, 3, 16.67], ['2025-26', 40000, 28011, 3, 215.68],
    ['2025-26', 40000, 28012, 3, 215.86], ['2025-26', 40000, 29000, 3, 393.7], ['2025-26', 29000, 40000, 3, 0],
    ['2025-26', 28011, 40000, 3, 0], ['2025-26', 30000, 45000, 0, 198.9], ['2025-26', 30000, 0, 0, 0],
  ]) assert.equal(levy(income, year, { spouse, children }), expected, `${year} ${income} ${spouse} ${children}`);
  assert.equal(levy(30000, '2025-26'), 198.9);
  // The shared levy is divided once: $28,556 and $29,524 leave exactly $16.445, which rounds up.
  assert.equal(levy(28556, '2025-26', { spouse: 29524, children: 0 }), 16.45);
});

test('a part-year resident’s family reduction comes before the share for non-resident days', () => {
  // 2025-26, 3 children, $40,000 and $29,000: $393.70 (above) for 259 of 365 days is $279.37.
  assert.equal(levy(40000, '2025-26', { spouse: 29000, children: 3 }, PART_YEAR), 279.37);
  const nil = incomeTax('45000', '2025-26', 'part-year', PART_YEAR, undefined, { spouse: 0, children: 2 });
  // The levy but for the family is $900 for 259 of 365 days.
  assert.deepEqual([nil.medicare, nil.familyReduction], [0, { income: 45000, threshold: 55914, before: 638.63 }]);
});

const ESTIMATE = { year: '2025-26', residency: 'resident', taxable: '45000', fringe: '0', super: '0', losses: '0', foreign: '0',
  studyLoan: false, uncoveredDays: '0', spouse: null, children: '0', withheld: '0' };
const FAMILY = { ...ESTIMATE, spouse: '0', spouseTaxable: '0', children: '2' };

test('the estimate tests the family on taxable income, and only where s 8 covers the person', () => {
  assert.deepEqual(taxEstimate(FAMILY).familyReduction, { income: 45000, threshold: 55914, before: 900 });
  assert.equal(taxEstimate(FAMILY).medicare, 0);
  // The spouse's income for surcharge purposes does not enter the family test, nor their taxable income the surcharge.
  const surcharge = taxEstimate({ ...FAMILY, spouse: '170000', uncoveredDays: '365' });
  assert.deepEqual([surcharge.medicare, surcharge.surchargeThreshold, surcharge.surcharge], [0, 203500, 450]);
  assert.equal(taxEstimate({ ...FAMILY, spouseTaxable: '170000' }).medicare, 900);
  // Without a spouse: sole care brings in s 8, and Family Tax Benefit the increase for a child (s 8(6)).
  const sole = (soleCare, taxable = '50000') => taxEstimate({ ...ESTIMATE, taxable, children: '2', soleCare });
  assert.equal(sole('2').medicare, 0);
  assert.deepEqual(sole('1').familyReduction, { income: 50000, threshold: 51576, before: 1000 });
  // 2% of $47,238 is $944.76, less 8% of the $2,762 above it, $220.96: $723.80 off $1,000.
  assert.deepEqual([sole('0').familyReduction.threshold, sole('0').medicare], [47238, 276.2]);
  assert.deepEqual([sole(null).medicare, sole(null).familyReduction], [1000, undefined]);
  // Nobody else: no family, or no levy to reduce.
  assert.equal(taxEstimate(ESTIMATE).familyReduction, undefined);
  for (const residency of ['foreign', 'working-holiday']) {
    const r = taxEstimate({ ...ESTIMATE, residency, spouse: '0', children: '2' });
    assert.deepEqual([r.medicare, r.familyReduction], [0, undefined], residency);
  }
});

test('the estimate asks for the family facts it needs', () => {
  assert.throws(() => taxEstimate({ ...FAMILY, spouseTaxable: undefined }), /^Error: Enter your spouse’s taxable income/);
  assert.throws(() => taxEstimate({ ...FAMILY, spouseTaxable: '1.50' }), /no more than 0 decimal places|whole number/);
  assert.throws(() => taxEstimate({ ...ESTIMATE, children: '1' }), /^Error: Say whether you had sole care of a dependent child/);
  // The page marks and focuses the field the error names.
  assert.throws(() => taxEstimate({ ...ESTIMATE, children: '1', soleCare: '2' }),
    { message: 'Enter no more children with Family Tax Benefit than dependent children.', field: 'ftb-children' });
  assert.match(markup, /name="ftb-children"/);
  assert.throws(() => taxEstimate({ ...ESTIMATE, children: '1', soleCare: '' }), /digits only/);
});

// HESA s 154-1(2): not liable where, under s 8, no levy is payable or the levy 'is reduced'.
test('a study loan has no repayment in a year in which s 8 leaves no levy payable or reduces it', () => {
  const loan = (fields) => taxEstimate({ ...FAMILY, studyLoan: true, ...fields });
  const reduced = loan({ taxable: '68000' });
  // 2% of $55,914 is $1,118.28, less 8% of the $12,086 above it, $966.88: $151.40 off $1,360.
  assert.deepEqual([reduced.medicare, reduced.repaymentIncome, reduced.studyLoan], [1208.6, 68000, 0]);
  assert.equal(reduced.assessed, Math.round((reduced.netTax + 1208.6) * 100) / 100);
  // $69,892 is the last dollar the levy is reduced; at $69,893 the repayment is 15% of $2,893.
  assert.deepEqual(['69892', '69893'].map((taxable) => loan({ taxable }).studyLoan), [0, 433.95]);
  // At or below the family threshold s 8(1) leaves no levy payable, though s 7 gives none either.
  const below = { taxable: '28011', losses: '45000' };
  assert.deepEqual([loan(below).repaymentIncome, loan(below).studyLoan], [73011, 0]);
  // Above it, a levy already nil under s 7 is not reduced under s 8, so the repayment stands: 15% of $6,011.
  const above = loan({ ...below, spouseTaxable: '30000' });
  assert.deepEqual([above.medicare, above.familyReduction, above.studyLoan], [0, undefined, 901.65]);
});

test('the foreign income tax offset’s worked limit and use follow the reduced levy, and the private health rebate does not move', () => {
  const foreign = { foreign_tax_paid: '20000', nane_foreign_tax: '0', limit_method: 'worked', disregarded_income: '45000',
    disregarded_deductions: '0', medicare_levy_assumed: '0' };
  const phi = { maintained: false, lines: [{ benefit_code: 30, premiums_eligible: '1000', rebate_received: '0' }] };
  const [single, family] = [ESTIMATE, FAMILY].map((r) => taxEstimate({ ...r, offsets: { foreign, privateHealth: phi } }));
  assert.equal(Math.round((single.foreign.offsetLimit - family.foreign.offsetLimit) * 100), 90000);
  assert.equal(Math.round((single.foreignOffset - family.foreignOffset) * 100), 90000);
  assert.equal(family.privateHealth.offset, single.privateHealth.offset);
});

const markup = readCalculatorInclude('income-tax', (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')); // eslint-disable-line security/detect-non-literal-fs-filename -- a fixed calculator include
const page = (fields) => individualResult('income-tax', formReader(markup, { year: '2025-26', fringe: '0', uncovered: '0', withheld: '0',
  income: '45000', ...fields }), aud);
const row = (r, label) => r.rows.find(([name]) => name === label)?.[1];

test('the income tax page applies the family reduction and says so', () => {
  const nil = page({ spouse: 'yes', 'spouse-taxable': '0', children: '2', 'study-loan': 'yes' });
  assert.equal(row(nil, 'Medicare levy'), '$0.00');
  assert.match(nil.note, /^Medicare levy family reduction applied: family taxable income of \$45,000, with your spouse’s \$0, is not above the family threshold of \$55,914, so no levy is payable\. No study or training loan repayment is due for a year in which that reduction applies\. Income for surcharge purposes/);
  assert.match(nil.inputs, /, spouse’s taxable income \$0\.00$/);
  const reduced = page({ spouse: 'yes', 'spouse-taxable': '23000', children: '2' });
  assert.equal(row(reduced, 'Medicare levy'), '$748.60');
  assert.match(reduced.note, /^Medicare levy family reduction applied: family taxable income of \$68,000, with your spouse’s \$23,000, is above the family threshold of \$55,914 but in the range where the levy is reduced, here from \$900\.00\. Income/);
  assert.doesNotMatch(reduced.note, /study or training loan/);
  const full = page({ spouse: 'yes', 'spouse-taxable': '60000' });
  assert.equal(row(full, 'Medicare levy'), '$900.00');
  assert.doesNotMatch(full.note, /family reduction/);
  const sole = page({ income: '50000', children: '2', 'sole-care': 'yes', 'ftb-children': '2' });
  assert.equal(row(sole, 'Medicare levy'), '$0.00');
  assert.match(sole.note, /^Medicare levy family reduction applied: family taxable income of \$50,000 is not above/);
  assert.match(sole.inputs, /, sole care with Family Tax Benefit for 2 of them$/);
  const none = page({ income: '50000', children: '2', 'sole-care': 'no' });
  assert.equal(row(none, 'Medicare levy'), '$1,000.00');
  assert.match(none.inputs, /, no sole care of them$/);
  assert.throws(() => page({ children: '2', 'sole-care': '' }), /Say whether you had sole care/);
});

test('the income tax page asks a non-resident nothing about the family levy', () => {
  const fields = { residency: 'foreign', children: '2', 'sole-care': 'yes', 'ftb-children': '2' };
  assert.doesNotMatch(page(fields).inputs, /sole care/);
  assert.doesNotMatch(page({ ...fields, spouse: 'yes' }).inputs, /spouse’s taxable income/);
  const part = page({ residency: 'part-year', 'part-year-months': '9', 'non-resident-days': '106', spouse: 'yes', 'spouse-taxable': '0', children: '2' });
  assert.match(part.note, /^Medicare levy family reduction applied/);
  assert.equal(row(part, 'Medicare levy'), '$0.00');
});

test('the form asks for the spouse’s taxable income only with a spouse and for sole care only without one', () => {
  const block = (name) => markup.slice(0, markup.indexOf(`name="${name}"`)).split('fieldset data-show-field=').at(-1);
  assert.match(block('spouse-taxable'), /^"spouse" data-show-values="yes" hidden disabled>/);
  assert.match(block('sole-care'), /^"spouse" data-show-values="no" hidden disabled>/);
  assert.match(block('ftb-children'), /^"sole-care" data-show-values="yes" hidden disabled>/);
  const counts = markup.match(/data-show-field="children" data-show-values="([^"]*)" hidden disabled/)[1].split(' ').map(Number);
  assert.deepEqual(counts, Array.from({ length: 20 }, (_, i) => i + 1));
  // One fieldset, shown only to someone who can pay the levy, holds every question about the family reduction.
  const family = markup.slice(markup.indexOf('fieldset data-show-field="residency" data-show-values="resident part-year" ') - 1, markup.indexOf('fieldset aria-describedby="income-tax-seniors-help">') - 1);
  assert.equal(family.match(/<fieldset/g).length, family.match(/<\/fieldset>/g).length);
  assert.deepEqual([...new Set([...family.matchAll(/ name="([^"]+)"/g)].map(([, name]) => name))], ['spouse-taxable', 'sole-care', 'ftb-children']);
});

test('the spouse’s taxable income has no served value, so a result never assumes it', () => {
  const [input] = markup.match(/<input[^>]*name="spouse-taxable"[^>]*>/);
  assert.match(input, / required /);
  assert.doesNotMatch(input, / value=/);
  assert.match(markup, /id="income-tax-spouse-taxable-help">[^<]*Enter 0 if your spouse had no taxable income\./);
  assert.throws(() => page({ spouse: 'yes', children: '2' }), /digits only/);
});

test('the page and the tool say a spouse who does not pay the levy is not covered', () => {
  assert.match(markup, /<li>a Medicare levy exemption, yours or your spouse’s, or a spouse who was not an Australian resident;<\/li>/);
  assert.match(incomeTaxTool(taxEstimate, INCOME_TAX_YEARS).description,
    /does not compute .*a Medicare levy exemption, the person's or their spouse's, a spouse who was not an Australian resident,/);
});

test('the page and the tool warn a part-year resident whose family stayed resident', () => {
  assert.match(markup, /<li>a part-year resident whose spouse or dependent child was an Australian resident on days you were not: the levy is not reduced for those days, so yours may be higher than shown;<\/li>/);
  assert.match(incomeTaxTool(taxEstimate, INCOME_TAX_YEARS).description,
    /The law does not reduce the levy for a non-resident day on which their spouse or dependent child was an Australian resident, so the levy may then be higher than returned\./);
});

test('the income tax tool takes the family facts and returns the reduction', async () => {
  const tool = incomeTaxTool(taxEstimate, INCOME_TAX_YEARS);
  const base = { incomeYear: '2025-26', residency: 'resident', taxableIncome: 45000, dependentChildren: 2 };
  const couple = await tool.execute({ ...base, spouseIncome: 0, spouseTaxableIncome: 0, studyLoan: true });
  assert.deepEqual([couple.medicareLevy, couple.medicareLevyFamilyReduction, couple.studyLoanRepayment], ['0.00',
    { familyTaxableIncome: '45000.00', familyThreshold: '55914.00', levyWithoutIt: '900.00' }, '0.00']);
  assert.equal((await tool.execute({ ...base, soleCare: true, familyTaxBenefitChildren: 2 })).medicareLevy, '0.00');
  const none = await tool.execute({ ...base, soleCare: false });
  assert.deepEqual([none.medicareLevy, none.medicareLevyFamilyReduction], ['900.00', undefined]);
  await assert.rejects(tool.execute(base), /Say whether you had sole care/);
  await assert.rejects(tool.execute({ ...base, spouseIncome: 0 }), /Enter your spouse’s taxable income/);
  await assert.rejects(tool.execute({ ...base, spouseTaxableIncome: 0 }), /Give spouseIncome with spouseTaxableIncome/);
  await assert.rejects(tool.execute({ ...base, soleCare: true }), /Give familyTaxBenefitChildren with soleCare true only/);
  await assert.rejects(tool.execute({ ...base, soleCare: false, familyTaxBenefitChildren: 1 }), /Give familyTaxBenefitChildren/);
  const childless = { ...base };
  delete childless.dependentChildren;
  for (const children of [{}, { dependentChildren: 0 }]) {
    await assert.rejects(tool.execute({ ...childless, ...children, soleCare: true, familyTaxBenefitChildren: 2 }),
      { message: 'Give dependentChildren of 1 or more with soleCare true.' });
    assert.equal((await tool.execute({ ...childless, ...children, soleCare: false })).medicareLevy, '900.00');
  }
  assert.match(tool.description, /does not compute .*a family that changed during the year/);
});
