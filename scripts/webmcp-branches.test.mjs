// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP calculator tool inputs that scripts/webmcp-tools.test.mjs does not send; each test names its case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as calculate from '../assets/business-calculators.mjs';
import { calculatorTools, governmentSuperTools, individualTaxTools } from '../assets/webmcp-tools.mjs';
import { TOOL_KIT } from '../assets/webmcp-core.mjs';
import { engines as individualEngines } from '../assets/individual-tax-results.mjs';
import { governmentSuperAmounts, governmentSuperYears } from '../assets/government-super-result.mjs';
import { readFileSync } from 'node:fs';
import { superWithholding, superWithholdingResult } from '../assets/super-withholding.mjs';
import { aud, formReader } from './form-fields.mjs';

const tools = calculatorTools(calculate);

test('an object schema can omit its required list and accepts no keys without properties', async () => {
  const { gst } = calculatorTools(calculate);
  delete gst.inputSchema.required;
  assert.equal((await gst.execute({ amount: '10' })).includingGst, '11.00');

  delete gst.inputSchema.properties;
  await assert.rejects(gst.execute({ amount: '10' }), /amount is not an input of this tool/);
});

test('omitting repayment limits keeps the default integer range and list capacity at zero', async () => {
  const schedule = calculatorTools(calculate)['div7a-schedule'];
  const repayments = schedule.inputSchema.properties.repayments;
  const year = repayments.items.properties.yearNumber;
  const loan = {
    madeDate: '2022-10-01', amount: '100000', termYears: '7',
    repayments: [{ yearNumber: 1, amount: '30000' }],
  };
  delete year.minimum;
  delete year.maximum;
  await assert.rejects(schedule.execute(loan), /yearNumber must be a whole number from 0 to 0/);

  delete repayments.maxItems;
  await assert.rejects(schedule.execute(loan), { message: 'repayments must be a list of at most 0 items.' });
});

test('the Division 7A schedule tool refuses an invalid year number, a repayment past the term or a duplicate', async () => {
  const loan = { madeDate: '2022-10-01', amount: '100000', termYears: '7', assumedBenchmarkRate: '8.77' };
  for (const yearNumber of [0, 1.5, 26]) {
    await assert.rejects(tools['div7a-schedule'].execute({ ...loan, repayments: [{ yearNumber, amount: '30000' }] }),
      /yearNumber must be a whole number from 1 to 25/);
  }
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
    dutiableValue: null, firstHomeBuyerDuty: null, generalDuty: null, concessionApplies: null });
  const early = await tools['first-home-owner-grant'].execute({ place: 'AU-NSW', contractDate: '2026-01-15', home: 'bought', value: 600000, facts });
  assert.equal(early.transferDuty.computed, false);
  assert.match(early.transferDuty.reason, /^Transfer duty rates cover contracts from \d{4}-\d\d-\d\d\.$/);
});

test('the payday super tool leads with the earliest possible due date and withholds a charge the dates do not agree on, as the page does', async () => {
  const sgc = tools['sgc-payday'];
  const pay = { regime: 'payday', payday: '2026-12-22', qualifyingEarnings: '1000' };
  const paid = await sgc.execute({ ...pay, receivedOnTime: '120' });
  assert.deepEqual([paid.dueDate, paid.possibleDueDates, paid.sgCharge, paid.chargeNotWorkedOut],
    ['2027-01-05', ['2027-01-05', '2027-01-06', '2027-01-07'], '0.00', null]);
  assert.match(paid.dueDateNote, /^A later date applies only if 24 December 2026 or 31 December 2026 is not a business day/);
  const held = await sgc.execute({ ...pay, receivedLate: '120', lateReceiptDate: '2027-01-06', assessmentDate: '2027-02-01' });
  assert.deepEqual([held.dueDate, held.sgAmount, held.baseShortfall, held.finalShortfall, held.notionalEarnings, held.administrativeUplift, held.sgCharge],
    ['2027-01-05', '120.00', '120.00', null, null, null, null]);
  const page = calculate.sgcPaydayResult(formReader(readFileSync('_includes/calculators/sgc-payday.html', 'utf8'),
    { payday: '2026-12-22', received: '2027-01-06', assessment: '2027-02-01' }), aud);
  assert.equal(page.note, `${held.dueDateNote}. ${held.chargeNotWorkedOut}`);
  const settled = await sgc.execute({ ...pay, payday: '2026-12-14', receivedOnTime: '120' });
  assert.deepEqual([settled.dueDate, settled.possibleDueDates, settled.dueDateNote], ['2026-12-23', ['2026-12-23'], null]);
});

test('the payday super tool ties next payday, determination and late receipt dates to the timing that uses them', async () => {
  const pay = { regime: 'payday', payday: '2026-07-30', qualifyingEarnings: '1000' };
  const sgc = tools['sgc-payday'];
  assert.match(sgc.inputSchema.properties.nextPayday.description, /only if regular qualifying earnings were actually paid that day/);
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

test('the take-home pay tool reports the dated Payday Super basis', async () => {
  const result = await individual['take-home-pay'].execute({ incomeYear: '2026-27', residency: 'resident', salary: '3000',
    datedPay: [{ payday: '2026-07-01', grossSalary: '3000', superEarnings: '3000' }] });
  assert.deepEqual([result.superGuaranteeBasis, result.superGuarantee], ['dated-payday-earnings', '360.00']);
});

test('Method B shows only the withholding method used by the supplied payment', async () => {
  const tool = individual['bonus-withholding'];
  const pay = { payPeriod: 'month', residency: 'resident', studyLoan: true, method: 'B', earnings: '7000' };
  const backPay = await tool.execute({ ...pay,
    backPayPays: 2, backPayEach: '800', backPayPayEarnings: '6200', backPayPayWithheld: '1257' });
  const bonus = await tool.execute({ ...pay, additionalPayment: '8800', earningsToDate: '19400', paysToDate: 3 });
  assert.deepEqual([backPay.methodBi, backPay.methodBii], ['754.00', null]);
  assert.deepEqual([bonus.methodBi, bonus.methodBii], [null, '4136.00']);
});

test('the fuel tax credit tool applies the selected rate period and refuses non-object inputs', async () => {
  const tool = tools['fuel-tax-credits'];
  const period = await tool.execute({ year: '2025-26', smallClaimant: true,
    lines: [{ fuel: 'diesel', use: 'other_business', acquired: '2026-01-10', quantity: '1000' }],
    ratePeriod: { start: '2026-01-01', end: '2026-03-31' }, returnDate: '2026-04-28' });
  assert.deepEqual([period.lines[0].rateDay, period.fuelTaxCredits, period.timeLimitLines], ['2026-03-31', '526.00', []]);
  await assert.rejects(tool.execute([]), /input must be an object/i);
  for (const line of [[], null]) {
    await assert.rejects(tool.execute({ year: '2026-27', lines: [line] }), /lines must be an object/);
  }
});

test('the deferred tax tool returns a null effective rate when there is no accounting profit', async () => {
  const result = await tools['deferred-tax'].execute({
    incomeYear: '2025-26',
    items: [{ label: 'Plant', class: 'asset', carryingAmount: '1000', taxBase: '0', openingCarryingAmount: '0', openingTaxBase: '0' }],
    accountingProfit: '0', taxableIncome: '0',
  });
  assert.equal(result.effectiveTaxRate, null);
});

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
  // https://www.ato.gov.au/individuals-and-families/income-deductions-offsets-and-records/income-you-must-declare/government-compensation-and-other-payments/lump-sum-payment-in-arrears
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

// Settled 15 February 2018 and 15 March 2026, 2,951 days; moved in on 15 June 2018, not as soon as practicable, so the
// 120 days before are not main residence days (ITAA 1997 s 118-135 not applying, s 118-185): $250,000 x 120 / 2,951 is
// $10,166.05 (exactly $10,166.0454), discounted by half to $5,083.02: s 102-5(1) discounts the gain the s 118-185 formula gives,
// not that gain rounded to the cent.
test('the CGT tool counts the days before a late move-in, refuses excluded homes and gives no tax estimate for a company', async () => {
  const sale = { entity: 'individual', assetKind: 'home', purchaseContractDate: '2018-01-10', saleContractDate: '2026-02-01',
    proceeds: '850000', purchasePrice: '600000' };
  const home = { purchaseSettlementDate: '2018-02-15', saleSettlementDate: '2026-03-15', movedInDate: '2018-06-15' };
  const late = await tools.cgt.execute({ ...sale, home: { ...home, movedInAsSoonAsPracticable: false } });
  assert.deepEqual([late.ownershipDays, late.nonMainResidenceDays, late.totalCurrentYearGain, late.netCapitalGain], [2951, 120, '10166.05', '5083.02']);
  // Losses of the rounded gain leave nothing to discount, though the exact gain is $0.0046 less.
  const absorbed = await tools.cgt.execute({ ...sale, currentYearCapitalLosses: '10166.05', home: { ...home, movedInAsSoonAsPracticable: false } });
  assert.deepEqual([absorbed.currentYearLossesApplied, absorbed.netCapitalGain], ['10166.05', '0.00']);
  assert.equal((await tools.cgt.execute({ ...sale, home })).netCapitalGain, '0.00');
  assert.equal((await tools.cgt.execute({ ...sale, home: { ...home, hasExclusions: false } })).netCapitalGain, '0.00');
  await assert.rejects(tools.cgt.execute({ ...sale, home: { ...home, hasExclusions: true } }),
    /^Error: This page does not work out a home on more than 2 hectares \(section 118-120\)/);
  // A company's $100,000 gain on an asset held 6 years takes no discount, and no individual's tax estimate.
  const company = await tools.cgt.execute({ entity: 'company', assetKind: 'investment', purchaseContractDate: '2020-02-03',
    saleContractDate: '2026-02-02', proceeds: '500000', purchasePrice: '400000' });
  assert.deepEqual([company.netCapitalGain, company.estimatedExtraTax], ['100000.00', null]);
});

test('the PCG 2021/4 tools score a whole entitlement returned and take only the years and recipients they can tax', async () => {
  const whole = await tools['pcg-2021-4'].execute({ gateway1Passed: true, gateway2Passed: true, profitEntitlement: '600000',
    returnedByIpp: '600000', taxPaid: '189367' });
  assert.deepEqual([whole.returnedPercent, whole.factor1Score, whole.effectiveTaxRatePercent, whole.aggregateScore, whole.riskZone],
    ['100.00', 1, null, null, 'green']);
  // The allocation tool's schema admits only its table's years and the recipients it taxes, so every recipient it
  // passes on is taxed: a year outside the table and an unused associate are refused before the calculation.
  const allocation = { incomeYear: '2020-21', gateway1Passed: true, gateway2Passed: true, ipp: { firmIncome: '330000' } };
  await assert.rejects(tools['pcg-2021-4-allocation'].execute({ ...allocation, incomeYear: '2019-20' }), /^Error: incomeYear does not match its description/);
  await assert.rejects(tools['pcg-2021-4-allocation'].execute({ ...allocation, associates: [{ kind: 'none', firmIncome: '0' }] }),
    /^Error: kind does not match its description/);
  const alone = await tools['pcg-2021-4-allocation'].execute(allocation);
  assert.deepEqual([alone.ipp, alone.associates], [{ taxCounted: '119167.00', rule: '85(a)' }, []]);
});

// Schedule 12 (Taxation Administration (Withholding Schedules) Instruments 2024, https://www.legislation.gov.au/F2024L00664/latest),
// for the page's member, 62 when paid on 1 October 2026: only the $80,000 untaxed element is assessable, withheld at 15% plus
// the 2% Medicare levy, $13,600, or 15% alone for a foreign resident, $12,000; without a TFN, 47%, $37,600, or 45% for a
// foreign resident, $36,000.
test('the super lump sum withholding page says how each payee is treated', () => {
  const page = readFileSync('_includes/calculators/super-benefit-tax.html', 'utf8');
  const result = (changes) => superWithholdingResult(formReader(page, { calc: 'withholding', tfn: 'yes', foreign: 'no', ...changes }), aud);
  const shown = (changes) => {
    const r = result(changes);
    return [r.rows.at(-1)[1], r.note.replace(/^Aged 62 on the payment date, preservation age 59: /, ''), r.inputs.replace(/.*; /, '')];
  };
  assert.deepEqual(shown({}), ['$13,600.00', '60 or over, so only the untaxed element is assessable (ss 301-10 and 301-95); '
    + 'Table A’s rate for each part, with the 2% Medicare levy', 'TFN given']);
  assert.deepEqual(shown({ foreign: 'yes' }), ['$12,000.00', '60 or over, so only the untaxed element is assessable (ss 301-10 and 301-95); '
    + 'Table A’s rate for each part, without the Medicare levy for a foreign resident', 'TFN given, foreign resident']);
  assert.deepEqual(shown({ tfn: 'no' }), ['$37,600.00', 'no TFN: 47% with no offsets or Medicare levy, cents ignored', 'no TFN']);
  assert.deepEqual(shown({ tfn: 'no', foreign: 'yes' }), ['$36,000.00', 'no TFN: 45% with no offsets or Medicare levy, cents ignored',
    'no TFN, foreign resident']);
  assert.equal(result({ recipient: 'rollover' }).note, 'a roll-over: 47% of the untaxed element above the untaxed plan cap left, nothing on the rest');
  assert.equal(result({ recipient: 'rollover', tfn: 'no' }).note,
    'a roll-over: 47% of the untaxed element above the untaxed plan cap left, nothing on the rest, cents ignored without a TFN');
  assert.equal(result({ recipient: 'deceased_estate_trustee' }).note, 'nothing is withheld from a death benefit paid to the trustee of a deceased estate');
  assert.equal(result({ recipient: 'death_benefits_dependant', tfn: 'no' }).note,
    'A death benefit to a death benefits dependant is wholly tax free (s 302-60), so nothing is withheld');
  for (const given of [null, [], 'payment', 5]) {
    assert.throws(() => superWithholding(given), { code: 'input.not_object' }, JSON.stringify(given));
  }
});

test('the cash tool gives week numbers only without a start date, and dates each week with one', async () => {
  const weeks = Array.from({ length: 13 }, () => ({ receipts: '100', payments: '50' }));
  const plain = await tools.cash.execute({ opening: '10', buffer: '0', weeks });
  assert.deepEqual(plain.weeks[0], { week: 1, opening: '10.00', receipts: '100.00', payments: '50.00', closing: '60.00' });
  const dated = await tools.cash.execute({ startDate: '2026-07-01', opening: '10', buffer: '0', weeks });
  assert.deepEqual([dated.weeks[0].startDate, dated.weeks[0].endDate], ['2026-07-01', '2026-07-07']);
});

test('the depreciation pool tool passes a scope confirmation on and shows no threshold in a write-off year', async () => {
  const pool = { worksheet: 'small-business-pool', openingPoolBalance: '100', additions: '0', costAdditions: '0', terminationValues: '0' };
  const rated = await tools['depreciation-pools'].execute({ ...pool, incomeYear: '2025-26', scopeConfirmed: true });
  assert.equal(rated.lowPoolValueThreshold, '20000.00');
  const written = await tools['depreciation-pools'].execute({ ...pool, incomeYear: '2020-21', scopeConfirmed: true });
  assert.equal(written.lowPoolValueThreshold, null);
  await assert.rejects(tools['depreciation-pools'].execute({ ...pool, incomeYear: '2025-26', scopeConfirmed: false }), /scope/i);
});

test('the Division 7A schedule tool leaves an earlier year with no repayment given at its minimum', async () => {
  const r = await tools['div7a-schedule'].execute({ madeDate: '2022-10-01', amount: '100000', termYears: '7', assumedBenchmarkRate: '8.77',
    repayments: [{ yearNumber: 3, amount: '1000' }] });
  assert.equal(r.years[0].repayment, r.years[0].minimumRepayment);
  assert.equal(r.years[2].repayment, '1000.00');
});

test('the land tax tool takes the separate surcharge land value in New South Wales', async () => {
  const r = await tools['land-tax'].execute({ place: 'AU-NSW', taxableLandValue: 2000000, foreignOrAbsentee: true, surchargeLandValue: 2000000 });
  assert.deepEqual([r.landTax, r.foreignSurcharge, r.total], ['14900.00', '100000.00', '114900.00']);
});

test('the workers compensation tool applies the Victorian excess buy-out and the South Australian first full year', async () => {
  const tool = tools['workers-compensation'];
  const vic = { place: 'AU-VIC', estimatedWages: '400000', ratePercent: '1.5', vicEmployerType: 'new' };
  assert.equal((await tool.execute({ ...vic, vicExcessBuyout: true })).premiumBeforeGst, '6344.25');
  assert.equal((await tool.execute({ ...vic, vicExcessBuyout: false })).premiumBeforeGst, '5767.50');
  const sa = { place: 'AU-SA', estimatedWages: '400000', ratePercent: '1.5' };
  assert.equal((await tool.execute({ ...sa, saFirstFullYear: true })).premiumBeforeGst, '6000.00');
  assert.equal((await tool.execute({ ...sa, saFirstFullYear: false, saClaimsCosts: '0' })).premiumBeforeGst, '5700.00');
});

test('the unused leave tool shows no flat or marginal working for a payee with no tax file number', async () => {
  const r = await tools['unused-leave'].execute({ annualLeave: '1000', accrualStartDate: '2020-01-01', reason: 'normal', payee: 'no-tfn' });
  assert.deepEqual([r.flatWithholding, r.marginalWorking, r.marginalWithholding, r.noTfnRatePercent, r.totalWithholding],
    [null, null, null, 47, '470.00']);
});

test('the super lump sum tax tool gives no age for a recipient who is not a member', async () => {
  const r = await tools['super-benefit-tax'].execute({ calculation: 'tax', incomeYear: '2025-26', paymentDate: '2025-10-01',
    recipient: 'non_dependant', benefit: '50000', interestValue: '50000', interestTaxFreeComponent: '0' });
  assert.equal(r.treatment, 'non_dependant');
  assert.equal('age' in r, false);
  assert.equal('preservationAge' in r, false);
});

test('the FBT car tool works the Type 2 gross-up, the operating cost method and a first sale after the FBT year', async () => {
  const tool = tools['fbt-car'];
  const car = { method: 'statutory', costPrice: '60000', daysAvailable: 182, gstCreditEntitled: false };
  const type2 = await tool.execute(car);
  assert.deepEqual([type2.grossUpType, type2.grossUpRate, type2.statutoryLowerApplied, type2.operatingTaxableValue], [2, '1.8868', false, null]);
  const higher = await tool.execute({ ...car, method: 'operating', operatingCosts: '10000', businessUsePercent: '0' });
  assert.deepEqual([higher.statutoryTaxableValue, higher.operatingTaxableValue, higher.statutoryLowerApplied], ['5983.56', '10000.00', true]);
  const lower = await tool.execute({ ...car, method: 'operating', operatingCosts: '1000', businessUsePercent: '0' });
  assert.deepEqual([lower.operatingTaxableValue, lower.statutoryLowerApplied], ['1000.00', false]);
  const facts = { currentEmployee: true, firstHeldAndUsed: '2027-03-01', firstRetailSale: '2027-05-01', lctValue: '60000', lctOnOtherSupply: false };
  const last = { ...car, daysAvailable: 31, vehicleKind: 'battery' };
  const after = await tool.execute({ ...last, electricCar: facts });
  assert.equal(after.evExemption.fuelEfficientThreshold, null);
  const within = await tool.execute({ ...last, electricCar: { ...facts, firstRetailSale: '2026-04-01' } });
  assert.equal(within.evExemption.fuelEfficientThreshold, '91387.00');
  // 1 March to 31 March 2027 is 31 days.
  await assert.rejects(tool.execute({ ...last, daysAvailable: 32, electricCar: facts }), /cannot exceed 31 between first use and 31 March 2027/);
  await assert.rejects(tool.execute({ ...last, daysAvailable: 5, electricCar: { ...facts, firstHeldAndUsed: '2027-06-01' } }), /first held and used after 31 March 2027, so it gave no car benefit/);
});

test('the FBT car parking, property and expense payment tools refuse 0 in a figure the method needs', async () => {
  const parking = tools['fbt-car-parking'];
  const spaces = { method: 'spaces', firstBusinessDayFee: '15.00', dailyRate: '10', spaces: 4, availabilityDays: 182,
    employeesStart: 3, employeesEnd: 3, spacesStart: 4, spacesEnd: 4 };
  for (const [tool, input, name] of [
    [parking, spaces, 'employeesStart'], [parking, spaces, 'employeesEnd'], [parking, spaces, 'spacesStart'], [parking, spaces, 'spacesEnd'],
    [parking, { ...spaces, dailyRate: '10.00' }, 'dailyRate'],
    [parking, { method: 'average', firstBusinessDayFee: '12.36', benefits: 22, firstDayFee: '12.00', lastDayFee: '13.00' }, 'firstDayFee'],
    [parking, { method: 'average', firstBusinessDayFee: '12.36', benefits: 22, firstDayFee: '12.00', lastDayFee: '13.00' }, 'lastDayFee'],
    [parking, { method: 'register', firstBusinessDayFee: '15.00', registerValue: '1250', availabilityDays: 84, registerFirstValidYear: 2027 }, 'availabilityDays'],
    [tools['fbt-property'], { method: 'in-house-other', notionalValue: '900' }, 'notionalValue'],
    [tools['fbt-property'], { method: 'external-cost-price', price: '500' }, 'price'],
    [tools['fbt-expense-payment'], { method: 'in-house-public-price', expenditure: '500', paidOrReimbursed: '500', price: '500' }, 'price'],
  ]) {
    await assert.doesNotReject(tool.execute(input), name);
    const nil = /^(?:employees|spaces|availability)/.test(name) ? 0 : '0';
    await assert.rejects(tool.execute({ ...input, [name]: nil }), { message: `${name} must be above 0 when method is "${input.method}".` }, name);
  }
  // No benefit arises at or under the threshold, so nothing is refused.
  const under = await parking.execute({ method: 'average', firstBusinessDayFee: '11.48', benefits: 22, firstDayFee: '0', lastDayFee: '0' });
  assert.equal(under.benefitArises, false);
  assert.equal((await tools['fbt-expense-payment'].execute({ method: 'external', expenditure: '500', paidOrReimbursed: '500' })).taxableValue, '500.00');
});

// ITAA 1997 s 104-190(1A): 2 years after 29 February 2024 end on 28 February 2026, as on the page.
test('the CGT roll-overs tool ends the replacement asset period on the page’s last day', async () => {
  const asset = { label: 'Shop', date: '2026-02-28', firstElementCostBase: '15000', qualifies: true };
  const call = (facts) => tools['cgt-rollover'].execute({ rollover: 'small_business', year: '2023-24',
    facts: { basicConditionsMet: true, capitalGain: '100000', disregarded: '50000', lastCgtEvent: '2024-02-29', ...facts } });
  const r = await call({ replacementAssets: [asset] });
  assert.deepEqual([r.replacement_asset_period.from, r.replacement_asset_period.to, r.cgt_event, r.cgt_event_date],
    ['2023-03-01', '2026-02-28', 'J6', '2026-02-28']);
  await assert.rejects(call({ replacementAssets: [{ ...asset, date: '2026-03-01' }] }), /replacement asset 1: .* to 28 February 2026/);
  await assert.rejects(call({ replacementAssets: [{ ...asset, date: '2026-03-02' }] }), {
    message: 'Check the date of replacement asset 1: it must be in the replacement asset period, 1 March 2023 to 28 February 2026 (ITAA 1997 s 104-190(1A)).' });
  await assert.rejects(call({ disregarded: '100000.01' }), /^Error: disregarded must be above nil/);
  assert.equal((await call({ earnoutLatestDue: '2026-01-31' })).replacement_asset_period.to, '2026-07-31');
});

test('the FBT car parking tool gives the average cost per benefit', async () => {
  const r = await tools['fbt-car-parking'].execute({ method: 'average', firstBusinessDayFee: '12.36', benefits: 22, firstDayFee: '12.00', lastDayFee: '13.00' });
  assert.equal(r.averageCostPerBenefit, '12.50');
  assert.equal('annualisedRegisterValue' in r, false);
});

test('WebMCP rejects unknown constraints, oversized calls and oversized results', async () => {
  const schema = { type: 'array', minItems: 1, maxItems: 5000,
    items: { type: 'string', minLength: 1, maxLength: 1 } };
  const sample = TOOL_KIT.tool({
    name: 'test_limits', title: 'Test', description: 'Limits', inputSchema: schema,
    run: () => ({ text: 'a'.repeat(256 * 1024) }),
  });
  await assert.rejects(sample.execute([]), /at least 1/);
  await assert.rejects(sample.execute(['']), /does not match/);
  await assert.rejects(sample.execute(['ab']), /does not match/);
  await assert.rejects(sample.execute(['😀']), /result exceeds 256 KiB/);
  await assert.rejects(sample.execute(Array(5000).fill('a')), /Input is too large/);
  schema.items.pattern = 'unknown';
  await assert.rejects(sample.execute(['a']), /Unsupported input pattern/);
  schema.items.type = 'date';
  await assert.rejects(sample.execute(['a']), /Unsupported input type/);
});

// Each row is an entry the page refuses, and the page's own reason.
test('tools refuse what their pages refuse, with the page’s reason', async () => {
  const all = { ...tools, ...individual };
  const car = { method: 'operating', costPrice: '0', daysAvailable: 365, gstCreditEntitled: true, operatingCosts: '19580', businessUsePercent: '75' };
  const engaged = { incomeYear: '2026-27', hoursPerWeek: '38', salary: '100000', payrollTaxPercent: '5.45',
    workersCompensationPercent: '1.5', contractorHourlyRate: '70', contractorExpenses: '2000' };
  const tris = (age) => ({ incomeYear: '2025-26', accounts: [{ label: 'A', kind: 'transition_to_retirement', openingBalance: '400000', age, transactions: [] }],
    netEarnings: '30000', incomeTax: '4500', allocationMethod: 'daily_weighted_balance' });
  const swap = { incomeYear: '2025-26', entity: 'individual', identification: 'first_in_first_out',
    parcels: [{ parcel: 'Parcel 1', asset: 'Coin A', acquired: '2025-07-05', units: '100', how: 'purchase', acquisitionCost: '15000', incidentalCosts: '0' }],
    disposals: [{ event: 'swap', asset: 'Coin A', date: '2026-07-15', units: '20', capitalProceeds: '6000', incidentalCosts: '0',
      received: { parcel: 'Received', asset: 'Coin B', units: '100', acquisitionCost: '6000', incidentalCosts: '0' } }] };
  const payroll = { month: '2026-07', taxableWages: '300000', interstateWages: '0', estimatedTaxableWages: '3600000', estimatedInterstateWages: '0',
    groupMember: false, employedAllYear: true, year: '2026-27' };
  const vic = { ...payroll, jurisdiction: 'vic', regionalEmployer: false };
  const late = 'Enter an earlier start date: the last payment, balloon or residual falls after 31 December 2099.';
  for (const [slug, input, message] of [
    ['fbt-car', car, 'costPrice must be above 0 when method is "operating".'],
    ['alcohol-excise', { financialYear: '2026-27', lines: [{ date: '2026-10-15', product: 'spirit', volumeLitres: '400', strengthPercent: '40', remission: true }] },
      'remission_used_this_year is required with a line marked remission'],
    ['workers-compensation', { place: 'AU-SA', estimatedWages: '400000', ratePercent: '3.5', saFirstFullYear: false },
      'saClaimsCosts is required for "AU-SA" when saFirstFullYear is false; send "0" if there were none.'],
    ['salary-dividend', { incomeYear: '2026-27', companyProfit: '200000', baseRateEntity: true, salary: '100000', otherTaxableIncome: '999900000' },
      'Enter a profit and other taxable income that total less than $1,000,000,000.'],
    ['bonus-withholding', { payPeriod: 'week', residency: 'resident', method: 'A', earnings: '30000000', additionalPayment: '900' },
      'Enter gross earnings this pay that come to no more than $1,000,000,000 over a year.'],
    ['bonus-withholding', { payPeriod: 'week', residency: 'resident', method: 'A', earnings: '19000000', additionalPayment: '30000000' }, /Enter an additional payment that, spread over the pays/],
    ['take-home-pay', { incomeYear: '2026-27', residency: 'resident', salary: '20000000', payPeriod: 'week' },
      'Enter a salary that gives a taxable income of no more than $1,000,000,000 for the year.'],
    ['contractor-employee', { ...engaged, contractorHourlyRate: '600000' }, 'Enter a rate an hour that gives a fee of no more than $1,000,000,000 for the year.'],
    ['contractor-employee', { ...engaged, salary: '999999999', leaveLoadingPercent: '17.5' }, 'Enter a salary that is no more than $1,000,000,000 a year with the leave loading.'],
    ['contractor-employee', { ...engaged, hoursPerWeek: '1', contractorExpenses: '0', contractorOwnSuper: '30000' }, 'Enter the contractor’s own super no more than the fee less the business expenses.'],
    ['cgt', { entity: 'individual', assetKind: 'investment', purchaseContractDate: '1997-07-01', saleContractDate: '2026-02-01', proceeds: '496000',
      purchasePrice: '144000', otherTaxableIncome: 1000000000 }, 'Enter other taxable income that comes to no more than $1,000,000,000 with the net capital gain.'],
    ['smsf-member-allocation', tris(66),
      'account 1: a member aged 66 on 1 July has reached 65, so the TRIS is in the retirement phase (ITAA 1997 s 307-80(3)). Enter it as account_based_pension.'],
    ['smsf-member-allocation', tris(64), /account 1: a member aged 64 on 1 July reaches 65 during the year/],
    ['hire-purchase', { solve: 'payment', amount: '60000', annualRate: '7.5', payments: 60, balloon: '18000', balloonKind: 'amount', frequency: 'monthly',
      timing: 'arrears', startDate: '2097-06-01' }, late],
    ['lease', { payment: '1000', payments: 60, frequency: 'monthly', timing: 'arrears', annualRate: '7.5', startDate: '2097-06-01', initialDirectCosts: '500',
      ownershipTransfers: false, residual: '0', prepaid: '0', incentives: '0', restoration: '0' }, late],
    ['crypto-cgt', swap, 'disposal 1: its contract is after the 2025-26 income year ended (s 104-10(3)).'],
    ['payroll-tax-monthly', { ...payroll, jurisdiction: 'nt' },
      'stated_deduction is required in the Northern Territory, and in Western Australia with interstate wages.'],
    ['payroll-tax-monthly', { ...vic, statedDeduction: '10000' },
      'stated_deduction is an input only in the Northern Territory, Queensland and South Australia, and in Western Australia, Victoria and the ACT with interstate wages.'],
  ]) {
    const { [slug]: tool } = all;
    await assert.rejects(tool.execute(input), typeof message === 'string' ? { message } : message, `${slug}: ${message}`);
  }
  // The entries next to those limits still work.
  assert.equal((await tools['fbt-car'].execute({ ...car, costPrice: '30000' })).method, 'operating');
  assert.equal((await tools['fbt-car'].execute({ method: 'statutory', costPrice: '0', daysAvailable: 365, gstCreditEntitled: true })).method, 'statutory');
  assert.equal((await tools['workers-compensation'].execute({ place: 'AU-SA', estimatedWages: '400000', ratePercent: '3.5', saFirstFullYear: false, saClaimsCosts: '0' })).claimsCosts, '0.00');
  assert.equal((await tools['workers-compensation'].execute({ place: 'AU-SA', estimatedWages: '400000', ratePercent: '3.5', saFirstFullYear: true })).claimsCosts, '0.00');
});

// ITAA 1997 s 87-15: a determination in force settles it, so no payer is needed, listed or not.
test('the PSI tool takes an empty list of payers as no payers', async () => {
  const facts = { earner: 'sole-trader', mainlyPersonalEfforts: true, hasPsbDetermination: true };
  assert.deepEqual(await tools['psi-determination'].execute({ ...facts, payers: [] }), await tools['psi-determination'].execute(facts));
});

// What a page warns of beside its result, a tool says in its description.
test('tools carry their pages’ limits', () => {
  const all = { ...tools, ...individual };
  for (const [slug, words] of [
    ['fbt-car-parking', 'more than 10% in car parking benefits ends it, s 39GF(3)'], ['fbt-property', 'declaration before the declaration date (s 44(1)(c))'],
    ['salary-dividend', 'leaves out the low income super tax offset'], ['sole-trader-company', 'the low income super tax offset, up to $500'],
    ['income-tests', 'leaves out exempt foreign employment income'], ['workers-compensation', 'before the work health and safety fee'],
  ]) {
    const { [slug]: { description } } = all;
    assert.ok(description.includes(words), slug);
  }
});
