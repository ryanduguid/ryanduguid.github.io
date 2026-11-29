// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The rental property engine's refusals of malformed input, and the page's wording of a disposal, nil
// capital works and assets, and each capital works rate. Every refusal code and amount agrees with the
// australian-accounting v1.4.0 release binary's rental-property command on the same input. The rental and PSI
// WebMCP tools' optional fields follow, then rows and refusals of the CGT, small business concessions, sole trader
// against company, DASP tax, depreciation working and Division 7A schedule pages that other suites do not reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rentalProperty } from '../assets/rental-property.mjs';
import { rentalPropertyResult } from '../assets/rental-property-result.mjs';
import * as calculate from '../assets/business-calculators.mjs';
import { calculatorTools } from '../assets/webmcp-tools.mjs';
import { capitalGain, cgtEventOf, cgtResult } from '../assets/cgt.mjs';
import { cgtConcessionsResult } from '../assets/cgt-concessions.mjs';
import { soleTraderCompanyResult } from '../assets/sole-trader-company.mjs';
import { daspTax, daspTaxResult } from '../assets/dasp-tax.mjs';
import { citation, formatUse, place, years } from '../assets/depreciation-working.mjs';
import { div7aSchedule, div7aScheduleResult } from '../assets/div7a.mjs';
import { aud, formReader } from './form-fields.mjs';

const BASE = { ownership_share: '1', acquired: '2020-07-01', disposed: null, days_available: 330, section_26_50_applies: false,
  income: { rental_income: '50000.00' }, expenses: { sundry: '37000.00' }, rental_only_expenses: { property_agent_fees: '3000.00' },
  loans: [], borrowing_loans: [], capital_works: [], depreciating_assets: [], year: '2025-26', scope_confirmed: true };
const LOAN = { interest: '1000.00', principal_for_rental: '100.00', principal_total: '100.00', redrawn_in_year: false };
const WORKS = { construction_expenditure: '100000.00', kind: 'building', began: '2000-01-01', first_used: '2000-06-01' };
const ASSET = { decline_in_value: '100.00', acquired: '2017-01-01', first_used: '2017-01-01', held_when_first_used: true,
  residence_or_private_use: false, low_value_pool: false };
const without = (/** @type {Record<string, unknown>} */ o, /** @type {string} */ k) => Object.fromEntries(Object.entries(o).filter(([n]) => n !== k));
const refused = (/** @type {Record<string, unknown>} */ changes, /** @type {string} */ code, /** @type {Record<string, unknown>} */ input = { ...BASE, ...changes }) =>
  assert.throws(() => rentalProperty(input), { code }, JSON.stringify(changes).slice(0, 200));

test('amounts and decimals that are not text, too long or unreadable are refused with the command’s codes', () => {
  refused({ income: { rental_income: 50000 } }, 'input.amount_invalid');
  refused({ income: { rental_income: '1'.repeat(33) } }, 'input.amount_invalid');
  assert.throws(() => rentalProperty({ ...BASE, ownership_share: 0.5 }), { code: 'rental_property.fact_invalid',
    message: 'ownership_share must be a decimal fraction above 0 and at most 1.' });
  assert.throws(() => rentalProperty({ ...BASE, ownership_share: '1'.repeat(8193) }), { code: 'input.decimal_too_long',
    message: 'ownership_share: decimal input exceeds 8192 bytes' });
  refused({ ownership_share: 'half' }, 'input.decimal_unreadable');
  assert.throws(() => rentalProperty({ ...BASE, other_taxable_income: 100 }), { code: 'input.amount_invalid',
    message: 'Amounts must be finite non-negative Decimals, at most 2dp and 1e12.' });
  refused({ other_taxable_income: '1'.repeat(8193) }, 'input.decimal_too_long');
});

test('days held and available that are not dates or whole numbers, or fall outside the year, are refused', () => {
  refused({ acquired: 20200701 }, 'input.date_invalid');
  refused({ acquired: '2020-7-1' }, 'input.date_invalid');
  refused({ disposed: '2026-02-30' }, 'input.date_invalid');
  refused({ disposed: 5 }, 'rental_property.fact_invalid');
  refused({ acquired: '2026-08-01' }, 'rental_property.fact_conflict');
  refused({ days_available: 330.5 }, 'rental_property.fact_invalid');
  refused({ days_available: '330' }, 'rental_property.fact_invalid');
});

test('lines, lists and list items of the wrong shape are refused', () => {
  refused({ income: 'lots' }, 'rental_property.fact_invalid');
  refused({ loans: 'none' }, 'rental_property.fact_invalid');
  refused({ loans: ['x'] }, 'rental_property.fact_invalid');
  refused({ loans: [{ ...LOAN, colour: 'red' }] }, 'input.field_unknown');
  refused({ loans: [without(LOAN, 'principal_total')] }, 'input.missing_field');
  refused({ loans: [{ ...LOAN, redrawn_in_year: 'no' }] }, 'input.flag_invalid');
  refused({ capital_works: [{ ...WORKS, began: 'soon' }] }, 'rental_property.fact_invalid');
  assert.throws(() => rentalProperty({ ...BASE, depreciating_assets: [ASSET] }), { code: 'input.missing_field',
    message: /deductible_in_2016_17 is required for an asset acquired before 9 May 2017/ });
});

test('other taxable income below a cent, negative or taking the total past the cap is refused', () => {
  refused({ other_taxable_income: '100.001' }, 'input.amount_invalid');
  refused({ other_taxable_income: '-5' }, 'input.amount_invalid');
  refused({ other_taxable_income: '1000000000000' }, 'input.amount_invalid');
});

test('an unknown or missing input, no borrowing input and a s 26-50 answer that is not yes or no are refused', () => {
  refused({ colour: 'red' }, 'input.field_unknown');
  refused({}, 'input.missing_field', without(BASE, 'income'));
  refused({}, 'input.missing_field', without(BASE, 'borrowing_loans'));
  refused({ section_26_50_applies: 'no' }, 'input.flag_invalid');
});

const FORM = readFileSync('_includes/calculators/rental-property.html', 'utf8');
const SOLD = { disposed: '2026-03-31', days: '200',
  'works-cost-1': '100000', 'works-kind-1': 'building', 'works-began-1': '1978-01-01', 'works-first-1': '1979-01-01',
  'works-cost-2': '50000', 'works-kind-2': 'structural_improvement', 'works-began-2': '2010-01-01', 'works-first-2': '2010-06-01',
  'asset-decline-1': '500', 'asset-acquired-1': '2020-07-01', 'asset-first-1': '2020-07-01', 'asset-held-1': 'yes', 'asset-private-1': 'yes',
  'asset-pool-1': 'no' };

test('a property sold in the year with a pre-1979 building, a structural improvement and a private use asset', () => {
  const r = rentalPropertyResult(formReader(FORM, SOLD), aud);
  assert.ok(r.inputs.includes('; held from 20 July 2025 to 31 March 2026; 200 days let or available;'), r.inputs);
  const rows = new Map(r.tables.deductions);
  assert.equal(rows.get('Asset 1: decline in value $500.00, nil under s 40-27'), '$0.00');
  assert.equal(rows.get('Capital works 1: building begun 1 January 1978, nil'), '$0.00');
  assert.equal(rows.get('Capital works 2: structural improvement begun 1 January 2010, 2.5% for 200 days, $31,068.49 undeducted'), '$684.93');
  assert.ok(r.note.includes('Asset 1 is nil: used in one of your residences or for a non-taxable purpose not occasionally (s 40-27(2)(d)). '
    + 'Capital works 1 is nil: a building begun before 22 August 1979, to which Division 43 does not apply (s 43-20(1)).'), r.note);
});

test('a building begun from 18 July 1985 to 15 September 1987 is written off at 4%', () => {
  const r = rentalPropertyResult(formReader(FORM, { ...SOLD, 'works-began-1': '1986-01-01', 'works-first-1': '1986-06-01' }), aud);
  const label = r.tables.deductions.find(([name]) => name.startsWith('Capital works 1:'));
  assert.deepEqual(label, ['Capital works 1: building begun 1 January 1986, 4% for 200 days, $0.00 undeducted', '$0.00']);
  assert.ok(!r.note.includes('Capital works 1 is nil'), r.note);
});

const tools = calculatorTools(calculate);

test('the PSI tool groups a payer with its associates', async () => {
  // s 87-15(3) (https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/personal-services-income):
  // $60,000 and $30,000 from one payer and its associates are 90% of $100,000, 80% or more, so without a determination
  // Division 85 applies.
  const r = await tools['psi-determination'].execute({ earner: 'sole-trader', mainlyPersonalEfforts: true, hasPsbDetermination: false,
    payers: [{ amount: '60000' }, { amount: '30000', samePayerAs: 1 }, { amount: '10000' }] });
  assert.deepEqual([r.rule, r.isPersonalServicesBusiness, r.largestSingleSourcePercent, r.unrelatedClientsCount],
    ['subsection 87-15(3)', false, '90.00', 0]);
});

test('the PSI tool counts labelled clients of one payer for the unrelated clients test', async () => {
  // $40,000 and $30,000 through one payer are 70%, under 80%, so the other tests decide (s 87-15(1)). Both rows were won by
  // offers to the public and their labels name 2 clients, so 2 count and s 87-20 is met. Without the labels the 2 rows are
  // one payer's and the count would turn on whether they are 2 clients, so the tool would refuse.
  const r = await tools['psi-determination'].execute({ earner: 'sole-trader', mainlyPersonalEfforts: true, hasPsbDetermination: false,
    payers: [{ amount: '40000', wonByPublicOffer: true, clientLabel: 'Acme' },
      { amount: '30000', samePayerAs: 1, wonByPublicOffer: true, clientLabel: 'Bolt' }, { amount: '30000', clientLabel: 'Cove' }] });
  assert.deepEqual([r.rule, r.isPersonalServicesBusiness, r.largestSingleSourcePercent, r.unrelatedClientsCount],
    ['section 87-20', true, '70.00', 2]);
});

const RENTAL = { incomeYear: '2025-26', ownershipShare: '1', acquiredDate: '2015-07-01', daysAvailable: 365, scopeConfirmed: true };

test('the rental tool spreads a refinancing loan, writes off a 1986 building and words optional asset and works facts', async () => {
  // s 25-25 (https://www.legislation.gov.au/C2004A05138/latest/text): $500 borrowed on 1 October 2025 over 5 years (1,826 days)
  // gives 273/1,826 of it in 2025-26, $74.75. A building begun in 1986 at 4% from June 1986 (s 43-25) was written off by 2011,
  // and a structural improvement begun before 27 February 1992 gets nothing (s 43-20(2),
  // https://www.ato.gov.au/law/view/document?docid=PAC/19970038/43-20).
  const r = await tools['rental-property'].execute({ ...RENTAL,
    borrowingLoans: [{ borrowingExpenses: '1000', firstBorrowed: '2018-07-01', contractEnd: '2045-06-30', incomeUse: '1', repaidOn: '2025-10-01' },
      { borrowingExpenses: '500', firstBorrowed: '2025-10-01', contractEnd: '2045-06-30', incomeUse: '1', refinances: 1 }],
    capitalWorks: [{ constructionExpenditure: '100000', kind: 'building', beganDate: '1986-01-01', firstUsedDate: '1986-06-01' },
      { constructionExpenditure: '20000', kind: 'structural_improvement', beganDate: '1990-01-01', firstUsedDate: '1990-06-01' }],
    depreciatingAssets: [{ declineInValue: '500', acquiredDate: '2015-07-01', firstUsedDate: '2015-07-01', heldWhenFirstUsed: false,
      residenceOrPrivateUse: false, lowValuePool: false, deductibleIn2016_17: true }] });
  assert.deepEqual([r.amounts.borrowing_expenses, r.amounts.capital_works, r.amounts.decline_in_value, r.totalDeductions], ['74.75', '0.00', '500.00', '574.75']);
  const [building, improvement] = r.capitalWorks;
  assert.deepEqual([building.rate, building.undeducted, building.deduction], ['0.04', '0.00', '0.00']);
  assert.deepEqual([improvement.rate, improvement.undeducted, improvement.reasonNil],
    [null, null, 'a structural improvement begun before 27 February 1992 (s 43-20(2))']);
});

test('the rental tool refuses a refinance link to a loan not repaid on the new loan’s start', async () => {
  const loans = [{ borrowingExpenses: '1000', firstBorrowed: '2018-07-01', contractEnd: '2045-06-30', incomeUse: '1', repaidOn: '2025-09-30' },
    { borrowingExpenses: '500', firstBorrowed: '2025-10-01', contractEnd: '2045-06-30', incomeUse: '1', refinances: 1 }];
  await assert.rejects(tools['rental-property'].execute({ ...RENTAL, borrowingLoans: loans }), /refinances must be the number of an earlier loan/);
});

test('the rental tool turns a second-hand asset acquired after 9 May 2017 on the new residential premises exception', async () => {
  // ITAA 1997 s 40-27(2)(c) reduces to nil the decline of an asset you did not hold when it was first used, unless s 40-27(4)
  // disapplies paragraph (2)(c) for an asset supplied with new residential premises (read 29 November 2026, compilation 268 of
  // 1 October 2026: https://www.legislation.gov.au/C2004A05138/latest/text, volume 2).
  const decline = async (/** @type {boolean} */ newPremisesException) => (await tools['rental-property'].execute({ ...RENTAL,
    depreciatingAssets: [{ declineInValue: '500', acquiredDate: '2020-07-01', firstUsedDate: '2020-07-01', heldWhenFirstUsed: false,
      residenceOrPrivateUse: false, lowValuePool: false, newPremisesException }] })).amounts.decline_in_value;
  assert.deepEqual([await decline(true), await decline(false)], ['500.00', '0.00']);
});

const cgtForm = readFileSync('_includes/calculators/cgt.html', 'utf8');
const cgtPage = (changes = {}, ticked = []) => cgtResult(formReader(cgtForm, changes), (name) => ticked.includes(name), aud);
const cgtRows = (changes = {}, ticked = []) => new Map(cgtPage(changes, ticked).rows);

// Section 115-100(a): a complying super fund's discount is 33 1/3%, so the opening example's $289,755
// gain leaves $193,170; a trust's result says its beneficiaries apply their own discount (Subdivision 115-C).
test('the CGT page shows a super fund’s third discount and a trust’s note', () => {
  const fund = cgtRows({ entity: 'super' });
  assert.deepEqual([fund.get('CGT discount of 33 1/3%'), fund.get('Net capital gain')], ['$96,585.00', '$193,170.00']);
  // Section 115-10: a company gets no discount, and an asset acquired after 21 September 1999 is not indexed (s 114-1).
  assert.equal(cgtRows({ entity: 'company', acquired: '2005-07-01', 'buying-date': '2005-07-01' }).get('Method'),
    'Other method: no discount and no indexation (sections 102-5 and 115-25)');
  assert.match(cgtPage({ entity: 'trust' }).note, /; a beneficiary grosses up their share of a discounted gain and applies their own discount \(Subdivision 115-C\)$/);
});

// Proceeds equal to the $206,245 cost base: no gain by the discount method, a loss by indexation that
// is not a capital loss (s 104-10(4) compares the reduced cost base), so section 104-10 gives nil.
test('proceeds equal to the cost base give no capital gain or loss', () => {
  const rows = cgtRows({ proceeds: '206245' });
  assert.equal(rows.get('Method'), 'No capital gain or loss (section 104-10)');
  assert.deepEqual([rows.get('Net capital gain'), rows.has('By the indexation method instead')], ['$0.00', false]);
});

test('the CGT page refuses an unknown kind of asset, an answer on moving in and a date before 1985', () => {
  assert.throws(() => cgtPage({ kind: 'boat' }), { message: 'Choose what kind of asset it is.' });
  assert.throws(() => cgtPage({ acquired: '1984-12-31' }), { message: 'Enter the date of the purchase contract as a date.' });
  const event = cgtEventOf(formReader(cgtForm), () => false);
  assert.throws(() => capitalGain({ ...event, acquired: undefined }), { message: 'Enter the date of the purchase contract as a date.' });
  assert.throws(() => cgtPage({ ...HOME, practicable: 'maybe' }, ['away-1-rented']), { message: 'Choose whether you moved in as soon as practicable.' });
});

// A home rented from 1 July 2020 to its sale, not treated as the main residence: section 118-192 takes
// it to be acquired then for its $600,000 market value, so the cost base is $600,000 + $12,500 selling
// costs - $255 capital works deductions = $612,245, and the $496,000 sale is a $116,245 capital loss over
// 1 July 2020 to 1 August 2025 inclusive: 5 years of 365 days, 1 leap day, 31 days and the last day.
const HOME = { kind: 'home', acquired: '2015-07-01', event: '2025-07-01', purchased: '2015-07-01', sold: '2025-08-01', 'moved-in': '2015-07-01',
  'improvement-1': '0', 'improvement-1-date': '', buying: '0', 'buying-date': '', practicable: 'yes', 'away-1-from': '2020-07-01',
  'away-1-to': '2025-08-01', market: '600000' };
test('a home first rented whilst away restates the absence and is taken to be acquired at its market value', () => {
  const r = cgtPage(HOME, ['away-1-rented']);
  assert.match(r.inputs, /; settled 1 July 2015 and 1 August 2025, moved in 1 July 2015 as soon as practicable; away 1 July 2020 to 1 August 2025, rented, not treated as the main residence; market value at first use to produce income \$600,000\.00$/);
  const rows = new Map(r.rows);
  assert.deepEqual([rows.get('Home first used to produce income (section 118-192)'), rows.get('Cost base'), rows.get('Capital loss'),
    rows.get('Ownership period, settlement to settlement')],
  ['Applies: taken to be acquired on 1 July 2020 for $600,000.00', '$612,245.00', '$116,245.00', `${(5 * 365 + 1 + 31 + 1).toLocaleString('en-AU')} days, 1,858 not the main residence`]);
  const notChosenOrRented = cgtPage({ ...HOME, practicable: 'no', 'away-1-from': '2020-07-01', 'away-1-to': '2020-07-31' }, ['away-1-choose']);
  assert.match(notChosenOrRented.inputs, /moved in 1 July 2015; away 1 July 2020 to 31 July 2020, not rented, treated as the main residence/);
});

const concessionsForm = readFileSync('_includes/calculators/cgt-concessions.html', 'utf8');
const concessions = (changes) => cgtConcessionsResult(formReader(concessionsForm, changes), aud);
// Section 152-15: net CGT assets of $5,000,000 are not more than $6,000,000. Subparagraph 152-35(2)(b)(ii)
// with a longer period allowed ends the active asset test period at the day the business ceased.
test('the concessions page restates a ceased business, retirement, incapacity and a company’s stakeholders', () => {
  const r = concessions({ ceased: '2025-06-30', extension: 'yes', retiring: 'yes', incapacitated: 'yes', 'net-assets': '5000000' });
  assert.match(r.inputs, /; active for 3,000 days, business ceased 30 June 2025 with a longer period allowed; born 14 August 1975, retiring, permanently incapacitated;/);
  const rows = new Map(r.rows);
  assert.equal(rows.get('Maximum net asset value test (section 152-15)'), '$5,000,000.00, not more than $6,000,000: met');
  assert.match(rows.get('Active asset test (section 152-35)'), /^Active for 3,000 of the 4,138 days from 3 March 2014 to 30 June 2025,/);
  assert.match(concessions({ ceased: '2025-06-30', extension: 'no' }).inputs, /; active for 3,000 days, business ceased 30 June 2025; born /);
  assert.match(concessions({ entity: 'company', significant: 'yes', fifteen: 'yes' }).inputs,
    /; a significant individual just before the sale, one for 15 years of ownership;/);
  assert.equal(new Map(concessions({ passive: 'affiliate', business: 'no' }).rows).get('Passively held asset (subsection 152-10(1A) or (1B))'),
    'Yes, as you answered');
  assert.throws(() => concessions({ born: '1899-12-31' }), { message: 'Enter the date of birth as a date.' });
  assert.throws(() => cgtConcessionsResult((name) => (name === 'born' ? undefined : formReader(concessionsForm)(name)), aud),
    { message: 'Enter the date of birth as a date.' });
});

// 2026-27, a base rate entity: super guarantee 12% of $20,000 = $2,400; company tax 25% of $17,600 =
// $4,400; the franking credit on a $10,000 dividend is $10,000 x 25/75 = $3,333.33; super tax 15% of
// $2,400 = $360. The owner's tax on the salary is nil and the credit exceeds the tax on the dividend, so
// the total is $4,400 + $360 - $1,481.18 refunded = $3,278.82, $307.02 more than the sole trader's $2,971.80.
test('sole trader against company: a franking refund, no offset at 30%, Division 293 and equal totals', () => {
  const s = { year: '2026-27', profit: '40000', takenOut: '30000', salary: '20000', baseRate: true, offset: true };
  const low = new Map(soleTraderCompanyResult(s, aud).rows);
  assert.deepEqual([low.get('Company: super guarantee at 12% of the salary'), low.get('Company: tax at 25% on $17,600.00'),
    low.get('Company: franking credit on it'), low.get('Super fund: contributions tax and Division 293 tax'),
    low.get('Owner: refund of franking credits on the dividend'), low.get('Company structure: total tax'), low.get('Company total is more by')],
  ['$2,400.00', '$4,400.00', '$3,333.33', '$360.00', '$1,481.18', '$3,278.82', '$307.02']);
  const plain = soleTraderCompanyResult({ ...s, baseRate: false, offset: false }, aud);
  assert.match(plain.inputs, /company tax at 30%, does not qualify for the small business income tax offset$/);
  assert.match(plain.note, /\. The sole trader gets no small business income tax offset, as you said the business does not qualify/);
  // A $200,000 salary with a $24,000 super guarantee and a $100,000 dividend: income over $250,000 (s 293-20).
  assert.match(soleTraderCompanyResult({ ...s, profit: '400000', takenOut: '300000', salary: '200000' }, aud).note,
    /\. Division 293 tax is counted in the super tax$/);
  assert.deepEqual(soleTraderCompanyResult({ ...s, profit: '0', takenOut: '0', salary: '0' }, aud).rows.at(-1), ['The totals are equal', '$0.00']);
});

// DASP Tax Act s 5(3): 65% on the $10,000 taxed element = $6,500, leaving $4,500 of $11,000; s 5(1): 35%
// of $1,000 and 45% of $1,000 = $800. A blank untaxed element is nil, so an unclaimed money roll-over is taken.
test('the DASP tax page works the working holiday maker and ordinary rates from the form', () => {
  const form = (fields) => (name) => ({ 'dasp-free': '1000', 'dasp-taxed': '10000', 'dasp-untaxed': '', 'dasp-year': '2025-26', whm: '', unclaimed: '', ...fields })[name];
  const whm = daspTaxResult(form({ whm: 'yes', unclaimed: 'yes' }), aud);
  assert.equal(whm.inputs, '2025-26; tax free component $1,000.00; taxed element $10,000.00; untaxed element $0.00; working holiday maker contributions; unclaimed money roll-over');
  assert.deepEqual([whm.rows[2], whm.rows[4], whm.rows[5]], [['Element taxed in the fund, at 65%', '$6,500.00'],
    ['Departing Australia superannuation payment tax', '$6,500.00'], ['Net payment', '$4,500.00']]);
  assert.equal(whm.note, 'Working holiday maker contributions: 65% on each element (section 5(3))');
  const ordinary = daspTaxResult(form({ 'dasp-free': '0', 'dasp-taxed': '1000', 'dasp-untaxed': '1000', whm: 'no', unclaimed: 'no' }), aud);
  assert.match(ordinary.inputs, /; no working holiday maker contributions$/);
  assert.deepEqual(ordinary.rows[4], ['Departing Australia superannuation payment tax', '$800.00']);
  // A question left unanswered is left out of the input, which the command refuses.
  assert.throws(() => daspTaxResult(form({ whm: 'no' }), aud), { code: 'input.missing_field' });
  for (const given of [null, [], 'x']) assert.throws(() => daspTax(given), { code: 'input.not_object' }, String(given));
});

test('the depreciation working names 1 year, an industry row, a 2-place use and a life without an instrument', () => {
  assert.deepEqual([years('1'), formatUse(6255n), place({ table: 'A', division: 'RETAIL TRADE', section: 'Shops', path: [] })],
    ['1 year', '62.55', 'Retail trade / Shops']);
  const runs = [{ method: 'prime-cost', lines: [{ yearEnd: 2027, days: 365, opening: 30_000n, decline: 30_000n, deduction: 30_000n, closing: 0n }] }];
  const base = { cost: 30_000n, start: '2026-07-01', use: 10_000n, runs, link: 'L' };
  assert.equal(citation({ ...base, entry: null, source: null, life: '1' }), 'Effective life 1 year, entered for this working and not taken '
    + 'from a row of the determination. Cost $300.00, first used or installed ready for use on 1 July 2026. Prime cost: decline in value for 2026-27 $300.00. Working: L');
  // A row from a determination the page has no commencement for: cited by its register number alone, with no 40-95(2) note.
  const entry = { table: 'A', division: 'RETAIL TRADE', section: 'Shops', path: [], asset: 'Tills' };
  assert.ok(citation({ ...base, entry, source: { register_id: 'F2000L00001', title: 'Old Determination', read: '2026-11-13' }, life: '4' })
    .startsWith('Effective life 4 years: ‘Tills’ (Retail trade / Shops), Schedule 2 to the Old Determination (F2000L00001), read on 13 November 2026. Cost'));
});

// A $100,000 loan made in 2022-23 on a 25-year term: the first year's funding dividend at a 47% marginal
// rate, franked at 25%, is the $9,584.87 minimum x 0.75 / 0.53 = $13,563.495..., rounded up to $13,563.50.
test('a Division 7A schedule on a 25-year term works franked funding dividends', () => {
  const loan = { made: '2022-10-01', amount: '100000', term: '25', assumedRate: '8.77', repayments: '', marginalRate: '47', franking: '25',
    lodgment: false, refinanced: false, interposed: false };
  const r = div7aScheduleResult(loan, aud);
  assert.match(r.inputs, /, 25-year term secured by a registered mortgage, .*, funding dividends franked at 25% at a 47% marginal rate$/);
  assert.deepEqual([r.table[0][4], r.table[0][9]], ['$9,584.87', '$13,563.50']);
  assert.equal(div7aScheduleResult({ ...loan, marginalRate: '' }, aud).table[0][9], 'Not worked');
  // Unfranked, D(1 - 0.47) = R: $9,584.87 / 0.53 = $18,084.660..., rounded up.
  assert.match(div7aScheduleResult({ ...loan, franking: 'unfranked' }, aud).inputs, /, funding dividends unfranked at a 47% marginal rate$/);
  assert.equal(div7aScheduleResult({ ...loan, franking: 'unfranked' }, aud).table[0][9], '$18,084.67');
  // $1,000 repaid on 30 June 2024 with interest at 8.27% for 365 of 2023-24's 366 days, $82.47: no
  // projection and no shortfall, so no note.
  const repaid = div7aScheduleResult({ ...loan, amount: '1000', term: '7', repayments: '1082.47', marginalRate: '' }, aud);
  assert.deepEqual([repaid.note, repaid.principal, repaid.rows[2]], [undefined, 0, ['Interest at the benchmark rates', '$82.47']]);
  assert.throws(() => div7aSchedule({ ...loan, repayments: 5 }), { message: 'Enter the repayments as amounts separated by semicolons.' });
});
