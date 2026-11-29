// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP calculator tool inputs that scripts/webmcp-tools.test.mjs does not send: conditional
// fields given without their condition, duty cases the grant tool does not compute, plug-in hybrid
// cars, parking by spaces, business premises, home absences and statement penalties without a shortfall.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as calculate from '../assets/business-calculators.mjs';
import { calculatorTools, governmentSuperTools, individualTaxTools } from '../assets/webmcp-tools.mjs';
import { engines as individualEngines } from '../assets/individual-tax-results.mjs';
import { governmentSuperAmounts, governmentSuperYears } from '../assets/government-super-result.mjs';

const tools = calculatorTools(calculate);

test('the Division 7A schedule tool refuses a repayment past the term or given twice for a year', async () => {
  const loan = { madeDate: '2022-10-01', amount: '100000', termYears: '7', assumedBenchmarkRate: '8.77' };
  await assert.rejects(tools['div7a-schedule'].execute({ ...loan, repayments: [{ yearNumber: 8, amount: '1000' }] }),
    { message: 'Repayment yearNumber 8 exceeds the 7-year loan term.' });
  await assert.rejects(tools['div7a-schedule'].execute({ ...loan, repayments: [{ yearNumber: 2, amount: '1000' }, { yearNumber: 2, amount: '5' }] }),
    { message: 'Duplicate repayment for yearNumber 2.' });
});

test('the first home owner grant tool says why it computes no duty for a building contract or an early contract', async () => {
  const facts = { person: true, citizen: true, first: true, residence: true };
  const built = await tools['first-home-owner-grant'].execute({ place: 'AU-NSW', contractDate: '2026-08-01', home: 'built', value: 600000,
    facts: { ...facts, contract: true } });
  assert.deepEqual(built.transferDuty, { computed: false,
    reason: 'Duty on a building contract falls on the land, and first home buyer concessions on vacant land are not computed.',
    firstHomeBuyerDuty: null, generalDuty: null, concessionApplies: null });
  const early = await tools['first-home-owner-grant'].execute({ place: 'AU-NSW', contractDate: '2026-01-15', home: 'bought', value: 600000, facts });
  assert.equal(early.transferDuty.computed, false);
  assert.match(early.transferDuty.reason, /^Transfer duty rates cover contracts from \d{4}-\d\d-\d\d\.$/);
});

test('the payday super tool ties next payday, determination and late receipt dates to the timing that uses them', async () => {
  const pay = { regime: 'payday', payday: '2026-07-30', qualifyingEarnings: '1000' };
  const sgc = tools['sgc-payday'];
  await assert.rejects(sgc.execute({ ...pay, timing: 'out-of-cycle' }), { message: 'nextPayday is required for out-of-cycle timing.' });
  await assert.rejects(sgc.execute({ ...pay, timing: 'exceptional' }), { message: 'determinationDate is required for exceptional circumstances timing.' });
  await assert.rejects(sgc.execute({ ...pay, determinationDate: '2026-08-01' }), { message: 'determinationDate applies only to exceptional circumstances timing.' });
  await assert.rejects(sgc.execute({ ...pay, lateReceiptDate: '2026-08-25' }), { message: 'lateReceiptDate applies only when receivedLate is above zero.' });
});

test('the FBT car tool passes a plug-in hybrid’s commitment answers to the exemption test', async () => {
  const car = { method: 'statutory', costPrice: '60000', daysAvailable: 182, employeeContribution: '0', gstCreditEntitled: true };
  const ev = { currentEmployee: true, firstHeldAndUsed: '2024-04-01', firstRetailSale: '2024-04-01', lctValue: '60000', lctOnOtherSupply: false };
  const kept = await tools['fbt-car'].execute({ ...car, vehicleKind: 'plug-in-hybrid', electricCar: { ...ev,
    hybridCommittedBefore1April2025: true, hybridNewCommitmentFrom1April2025: false, hybridExemptBefore1April2025: true } });
  const lost = await tools['fbt-car'].execute({ ...car, vehicleKind: 'plug-in-hybrid', electricCar: { ...ev,
    hybridCommittedBefore1April2025: false, hybridNewCommitmentFrom1April2025: false, hybridExemptBefore1April2025: false } });
  assert.equal(kept.taxableValue, '0.00');
  assert.notEqual(lost.taxableValue, '0.00');
  await assert.rejects(tools['fbt-car'].execute({ ...car, vehicleKind: 'plug-in-hybrid', electricCar: ev }), /hybridCommittedBefore1April2025/);
});

test('the car parking tool reports the statutory spaces benefit and its averages', async () => {
  const r = await tools['fbt-car-parking'].execute({ method: 'spaces', firstBusinessDayFee: '15.00', dailyRate: '10', spaces: 4, availabilityDays: 182,
    employeesStart: 3, employeesEnd: 3, spacesStart: 4, spacesEnd: 4 });
  assert.ok(Number(r.totalStatutoryBenefit) > 0);
  assert.equal(r.averageEmployees, 3);
  assert.equal(r.averageEligibleSpaces, 4);
});

test('the PSI tool applies the business premises test from the premises answers', async () => {
  const earner = { earner: 'sole-trader', mainlyPersonalEfforts: true, hasPsbDetermination: false,
    payers: [{ amount: '18000' }, { amount: '18000' }] };
  const premises = { allYear: true, mainlyForPsi: true, exclusiveUse: true, separateFromPrivate: true, separateFromClients: true };
  const met = await tools['psi-determination'].execute({ ...earner, businessPremises: premises });
  const unmet = await tools['psi-determination'].execute({ ...earner, businessPremises: { ...premises, exclusiveUse: false } });
  assert.equal(met.isPersonalServicesBusiness, true);
  assert.equal(unmet.isPersonalServicesBusiness, false);
});

test('the objection tool needs the first notice date for an amended assessment', async () => {
  await assert.rejects(tools['objection-deadline'].execute({ decision: 'amended', reviewPeriodYears: '2', noticeDate: '2026-11-18',
    amendedNoticeDate: '2025-11-18' }),
    { message: 'firstNoticeDate is required for an amended assessment.' });
});

test('the margin scheme tool refuses registration days for an entity registered at 1 July 2000', async () => {
  await assert.rejects(tools['gst-margin-scheme'].execute({ interest: 'freehold', taxable: true, agreedInWriting: true,
    acquired: 'before-2000', method: 'valuation', price: '500000', priceBasis: 'inclusive', cost: '100000', valuationDay: '2000-07-01',
    registrationAtTransition: 'yes', valuationProperty: 'improved', registrationEffectiveDay: '2000-07-01' }),
  { message: 'registrationEffectiveDay and registrationApplicationDay apply only when registered after 1 July 2000.' });
});

test('the CGT tool counts an absence chosen as the main residence', async () => {
  const sale = { entity: 'individual', assetKind: 'home', purchaseContractDate: '2018-01-10', saleContractDate: '2026-02-01',
    proceeds: '850000', purchasePrice: '600000' };
  const home = { purchaseSettlementDate: '2018-02-15', saleSettlementDate: '2026-03-15', movedInDate: '2018-02-15' };
  const away = { from: '2020-01-01', to: '2022-12-31', rented: false };
  const chosen = await tools.cgt.execute({ ...sale, home: { ...home, absences: [{ ...away, treatAsMainResidence: true }] } });
  const notChosen = await tools.cgt.execute({ ...sale, home: { ...home, absences: [{ ...away, treatAsMainResidence: false }] } });
  assert.equal(chosen.netCapitalGain, '0.00');
  assert.ok(Number(notChosen.netCapitalGain) > 0);
});

test('the CGT concessions tool takes a Commissioner extension only with the day the business ceased', async () => {
  const base = { entity: 'individual', assetKind: 'business', purchaseContractDate: '2014-03-03', saleContractDate: '2026-02-02',
    businessInSaleYear: 'yes', businessInPreviousYear: true, previousYearTurnover: '2150000', businessInEarlierYear: true,
    earlierYearTurnover: '1900000', likelyTurnover: '2100000', actualTurnover: '1950000', netAssetValue: '6200000', activeDays: 3000,
    dateOfBirth: '1975-08-14', retirementChoiceDate: '2026-10-31' };
  await assert.rejects(tools['cgt-concessions'].execute({ ...base, commissionerExtension: true }),
    { message: 'commissionerExtension applies only when businessCeasedDate is supplied.' });
});

test('the penalties tool works a statement part without a shortfall in penalty units, and refuses what that part cannot carry', async () => {
  const statement = { question: 'statement_penalty', incomeYear: '2026-27', statementDate: '2026-08-01', significantGlobalEntity: false };
  const tool = tools['ato-penalties-interest'];
  const r = await tool.execute({ ...statement, parts: [{ behaviour: 'recklessness' }] });
  assert.equal(typeof r.parts[0].penaltyUnits, 'number');
  assert.match(r.parts[0].penaltyUnit, /^\d+\.\d\d$/);
  await assert.rejects(tool.execute({ ...statement, parts: [{ behaviour: 'recklessness', notReasonablyArguable: true }] }),
    /not reasonably arguable and the accepted-way amount need a shortfall amount/);
  await assert.rejects(tool.execute({ question: 'overpayment_interest', incomeYear: '2025-26', payments: [], refunded: '2000',
    refundedOn: '2026-02-01', noticeIssued: '2025-10-15', relevantTax: true, decisionToWhichActApplies: true }), /payments must be a list of 1 to/);
});

test('the GST adjustments tool passes each worksheet’s optional facts to the engine and leaves out the ones not given', async () => {
  const tool = tools['gst-adjustments'];
  await assert.rejects(tool.execute({ worksheet: 'creditable-purpose', year: '2021-22', gstExclusiveValue: '3000', relatesToBusinessFinance: false,
    fullInputTaxCredit: '300', intendedOrFormerApplicationPercent: '90', actualApplicationPercent: '60', applicationBasis: 'Logbook of business use',
    attributedPeriodEnd: '2021-03-31', taxPeriodMonths: 3, endedOn: '2021-05-01', division132Disposal: false }),
  { message: /^ended_on falls in a tax period that itself ends on 30 June; whether section 129-25/ });
  const aa = await tool.execute({ worksheet: 'annual-apportionment', year: '2025-26', smallBusinessEntity: false, carriesOnBusiness: false,
    gstTurnover: '50000', instalmentElection: false, annualTaxPeriodElection: false, electionMade: true, gstOnAcquisition: '50',
    creditablePurposePercent: '10', nonInputTaxedExtentPercent: '100', considerationExtentPercent: '100' });
  assert.deepEqual([aa.eligible, aa.outcome, aa.amount], [true, 'increasing adjustment', '45.00']);
  // A recipient's overdue debt reverses half the $50 credit at a 50% creditable purpose.
  const recipient = await tool.execute({ worksheet: 'bad-debt', year: '2021-22', party: 'recipient', event: 'overdue_12_months', amount: '550',
    taxableOrCreditable: true, cashBasis: false, specialRule: 'none', attributed: true, overdueFrom: '2021-04-16', asAt: '2022-04-16',
    creditablePurposePercent: '50', considerationExtentPercent: '100' });
  assert.deepEqual([recipient.direction, recipient.amount], ['increasing', '25.00']);
  // A recovery after an earlier adjustment restores the GST on the taxable half of $220.
  const recovered = await tool.execute({ worksheet: 'bad-debt', year: '2025-26', party: 'supplier', event: 'recovered', amount: '220',
    taxableOrCreditable: true, cashBasis: false, specialRule: 'none', priorAdjustment: true, taxableProportionPercent: '50' });
  assert.deepEqual([recovered.direction, recovered.amount], ['increasing', '10.00']);
  // At $300 or less the credit is 1/11 of the consideration, with no resupply GST to compare.
  const goods = await tool.execute({ worksheet: 'second-hand-goods', year: '2025-26', consideration: '220', acquiredForSaleOrExchange: true,
    animalsOrPlants: false, supplyToYou: 'neither', imported: false, byWayOfHire: false, resupplyTaxable: true });
  assert.deepEqual([goods.outcome, goods.amount], ['input tax credit', '20.00']);
});

const individual = { ...individualTaxTools(individualEngines), ...governmentSuperTools({ governmentSuperAmounts, governmentSuperYears }) };

test('the catch-up tool passes on an earlier year’s balance, which decides how that year’s excess is met', async () => {
  // The ATO's 'Concessional contributions cap' page (read 29 November 2026):
  // https://www.ato.gov.au/individuals-and-families/super-for-individuals-and-families/super/growing-and-keeping-track-of-your-super/caps-limits-and-tax-on-super-contributions/concessional-contributions-cap
  // Caps $25,000 to 2020-21, $27,500 for 2021-22 to 2023-24, $30,000 for 2024-25; unused cap from 2018-19 carries
  // 5 years, oldest first, for a year whose total super balance on the 30 June before it is under $500,000.
  // 2020-21 is $5,000 over its $25,000 cap with a $400,000 balance, so $5,000 of 2019-20's $14,000 unused cap meets
  // it. 2024-25 carries 2019-20's $9,000 left, 2020-21's nil and 2021-22 to 2023-24's $14,500, $13,500 and $12,500:
  // $49,500, so $79,500 with its $30,000 cap. At $500,000 or more 2019-20 keeps all $14,000: $84,500.
  const earlier = (balance) => [{ year: '2018-19', contributions: '25000' }, { year: '2019-20', contributions: '11000' },
    { year: '2020-21', contributions: '30000', ...balance }, { year: '2021-22', contributions: '13000' },
    { year: '2022-23', contributions: '14000' }, { year: '2023-24', contributions: '15000' }];
  const catchUp = (balance) => individual['concessional-catch-up'].execute({ incomeYear: '2024-25', totalSuperBalance: '450000',
    concessionalContributions: '60000', earlierYears: earlier(balance) });
  const below = await catchUp({ totalSuperBalance: '400000' });
  assert.deepEqual([below.unusedCapCarriedForward, below.availableCap, below.earlierApplied],
    ['49500.00', '79500.00', { '2020-21': { '2019-20': '5000.00' } }]);
  assert.equal((await catchUp({ totalSuperBalance: '500000' })).availableCap, '84500.00');
  await assert.rejects(catchUp({}), { message: /^2020-21’s concessional contributions exceed its \$25,000 cap/ });
});

test('the arrears tool passes on a recent year’s net capital gain and rebate arrears', async () => {
  // The ATO's 'Lump sum payment in arrears' page (read 29 November 2026) and ITAA 1936 ss 159ZRB to 159ZRD:
  // https://www.ato.gov.au/individuals-and-families/income-deductions-offsets-and-records/income-you-must-declare/lump-sum-payment-in-arrears
  // Tax on the $11,000 of arrears at 2025-26's 30% band: $3,300. Notional tax, 2023-24: $30,000 to $33,000 at 19%,
  // $570; 2022-23: $17,000 to $19,500, $1,300 above $18,200 at 19%, $247. The recent rates are 570 / 3,000 = 0.190
  // and 247 / 2,500 = 0.0988, which is 0.099; the distant $5,500 at their 0.1445 average is $794.75. The offset is
  // $3,300 - ($570 + $247 + $794.75) = $1,688.25.
  const accrual = (recent) => [{ year: '2023-24', arrears: 3000, taxableIncome: 30000, ...recent },
    { year: '2022-23', arrears: 2500, taxableIncome: 17000 }, { year: '2021-22', arrears: 1400 }, { year: '2020-21', arrears: 1700 },
    { year: '2019-20', arrears: 1400 }, { year: '2018-19', arrears: 1000 }];
  const arrears = (recent) => individual['lump-sum-arrears'].execute({ receiptYear: '2025-26', taxableIncome: 100000,
    australianResidentAllYears: true, accrualYears: accrual(recent) });
  assert.deepEqual([(await arrears({})).totalArrears, (await arrears({})).offset], ['11000.00', '1688.25']);
  // 2023-24's rate is worked on normal taxable income, less its own rebate year arrears and plus an earlier rebate
  // year's that accrued in it: $30,000 - $12,000 - $1,000 + $400 = $17,400; to $20,400 is $2,200 above $18,200 at
  // 19%, $418, a rate of 0.139. The notional tax keeps taxable income: $29,400 to $32,400 at 19%, $570. The distant
  // $5,500 at (0.139 + 0.099) / 2 = 0.119 is $654.50, so the offset is $3,300 - ($570 + $247 + $654.50) = $1,828.50.
  const facts = await arrears({ netCapitalGain: 12000, rebateYearArrears: 1000, earlierRebateArrears: 400 });
  assert.deepEqual([facts.recentRatesPercent, facts.distantYears.amount, facts.offset],
    [{ mostRecent: '13.90', secondMostRecent: '9.90', average: '11.90' }, '654.50', '1828.50']);
});

test('the government super tool takes nil contributions and unknown cap answers when they are left out, and refuses a spouse offset on them', async () => {
  const base = { incomeYear: '2023-24', scopeConfirmed: true, residency: 'full_year_resident', assessableIncome: 35000,
    taxableIncome: 35000, eligibleIncome: '35000', returnLodged: true, under71: true };
  const r = await individual['government-super'].execute(base);
  assert.deepEqual([r.amounts.co_contribution, r.amounts.listo], ['0.00', '0.00']);
  // A spouse's cap answers left out are unknown, which the spouse offset refuses.
  await assert.rejects(individual['government-super'].execute({ ...base, spouse: { contributions: '3000', assessableIncome: '30000' } }),
    { message: 'spouse non concessional within cap decides the spouse contribution offset and was not given.' });
});
