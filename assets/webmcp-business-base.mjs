// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { TOOL_KIT } from './webmcp-core.mjs';
import { statementSchema, statementCall } from './webmcp-business-s6.mjs';

const { text, choice, whole, record, tool, dollars, borrowingLoanText, CALCULATORS } = TOOL_KIT;

/** A finance or lease schedule row in dollars. @param {import('./finance-schedule.mjs').FinanceRow} row */
const shown = (row) => ({ date: row.date, opening: dollars(row.opening), payment: dollars(row.payment), interest: dollars(row.interest),
  principal: dollars(row.principal), closing: dollars(row.closing) });

/** @param {typeof import('./business-calculators.mjs').gst} gst */
const gstTool = (gst) => tool({
  name: 'calculate_gst',
  title: 'GST calculator',
  description: 'Split an Australian dollar amount for a wholly taxable supply into its GST-exclusive amount, '
    + 'GST at 10% and GST-inclusive amount, rounded once to cents. Planning estimate only: it does not decide '
    + 'whether a supply is taxable, GST-free or input taxed.',
  inputSchema: record({
    amount: text('amount', 'Amount in AUD with at most 2 decimal places, for example "1100.00".'),
    inclusive: { type: 'boolean', description: 'true when the amount already includes GST; false or omitted when it excludes GST.' },
  }, ['amount']),
  run({ amount, inclusive = false }) {
    const r = gst(amount, inclusive);
    return {
      excludingGst: dollars(r.net), gst: dollars(r.gst), includingGst: dollars(r.gross), currency: 'AUD',
      basis: '10% GST on a wholly taxable supply, rounded once to cents. Confirm tax treatment separately.',
      source: `${CALCULATORS}gst/`,
    };
  },
});

/** @param {typeof import('./business-calculators.mjs').div7aMinimumRepayment} minimumRepayment */
const div7aTool = (minimumRepayment) => tool({
  name: 'calculate_div7a_minimum_repayment',
  title: 'Division 7A minimum yearly repayment calculator',
  description: 'Minimum yearly repayment in AUD of one amalgamated Division 7A loan for an income year, under subsection '
    + '109E(6) of the Income Tax Assessment Act 1936, with its interest and principal parts if repaid on the '
    + 'last day of the year, each rounded half up to the cent. Supply the benchmark interest rate for the income '
    + 'year: 8.77 for 2026-27 (https://duguid.com.au/rates/div7a-benchmark-rate/). It does not decide whether a '
    + 'loan is a Division 7A loan or whether its agreement complies.',
  inputSchema: record({
    balance: text('amount', 'Loan not repaid at the end of the previous income year, in AUD with at most 2 decimal places, for example "100000".'),
    benchmarkRate: text('percent', 'Benchmark interest rate for the income year, in per cent with at most 2 decimal places, for example "8.77".'),
    remainingTerm: whole(1, 25, 'Remaining term of the loan in whole years.'),
  }, ['balance', 'benchmarkRate', 'remainingTerm']),
  run({ balance, benchmarkRate, remainingTerm }) {
    const r = minimumRepayment(balance, benchmarkRate, String(remainingTerm));
    return {
      minimumRepayment: dollars(r.repayment), interest: dollars(r.interest), principal: dollars(r.principal),
      currency: 'AUD', basis: 'Subsection 109E(6) ITAA 1936; each amount rounded half up to the cent.',
      source: `${CALCULATORS}div7a/`,
    };
  },
});

/** The inputs each choice of `solve` needs, besides the balloon, frequency, timing and start date. */
const FINANCE_NEEDS = { payment: ['amount', 'annualRate', 'payments'], amount: ['payment', 'annualRate', 'payments'],
  term: ['amount', 'annualRate', 'payment'], rate: ['amount', 'payment', 'payments'] };

/** A finance schedule tool; the hire purchase one adds interest by income year.
 * @param {Pick<typeof import('./business-calculators.mjs'), 'financeSchedule' | 'interestByIncomeYear'>} calculate
 * @param {boolean} hirePurchase */
const financeTool = ({ financeSchedule, interestByIncomeYear }, hirePurchase) => tool({
  name: hirePurchase ? 'calculate_hire_purchase_schedule' : 'calculate_loan_schedule',
  title: hirePurchase ? 'Hire purchase and chattel mortgage schedule' : 'Loan repayment schedule calculator',
  description: `${hirePurchase ? 'Payment schedule in AUD of a hire purchase agreement or chattel mortgage' : 'Repayment schedule in AUD of an amortising loan'} `
    + 'with level payments weekly, fortnightly, monthly, quarterly or yearly, in arrears or in advance, and an optional balloon '
    + 'as an amount or a percentage of the amount financed. Given 3 of the payment, the amount financed, the number of '
    + 'payments and the annual nominal rate, it works out the fourth: the rate by bisection to within 2^-48 of 100% a year. '
    + 'The period rate is the annual rate divided by 52, 26, 12, 4 or 1. Each period\'s interest is rounded half up to the '
    + 'cent, a payment worked out is rounded once, and the last payment takes the rest so the schedule closes on the balloon. '
    + `${hirePurchase ? 'It also totals the interest by income year, 1 July to 30 June, sharing a period across 30 June by days. '
      + 'It does not work out GST, the GST credit, the car limit or income tax. ' : ''}`
    + 'Planning estimate only: a financier\'s fees, day counts and payment dates can differ.',
  inputSchema: record({
    solve: choice(['payment', 'amount', 'term', 'rate'], 'What to work out: the payment, the amount financed, the number of payments ("term") or the rate.'),
    amount: text('amount', 'Amount financed in AUD with at most 2 decimal places, for example "60000"; not used when solve is "amount".'),
    annualRate: text('rate', 'Annual nominal interest rate in per cent with at most 4 decimal places, for example "7.5"; not used when solve is "rate".'),
    payments: whole(1, 2600, 'Number of payments, at most 50 years of them; not used when solve is "term".'),
    payment: text('amount', 'Regular payment in AUD with at most 2 decimal places; not used when solve is "payment".'),
    balloon: text('amount', 'Balloon or residual due at the end of the term, in AUD or, with balloonKind "percent", a percentage of the amount financed; "0" or omitted for none.'),
    balloonKind: choice(['amount', 'percent'], '"amount" (or omitted) for a balloon in AUD, "percent" for a percentage of the amount financed.'),
    frequency: choice(['weekly', 'fortnightly', 'monthly', 'quarterly', 'annual'], 'How often payments fall; "monthly" when omitted.'),
    timing: choice(['arrears', 'advance'], '"arrears" (or omitted) for payments at the end of each period, "advance" for the start.'),
    startDate: text('date', 'Day the amount is advanced, as YYYY-MM-DD, from 1900-01-01 to 2099-12-31.'),
  }, ['solve', 'startDate']),
  run({ solve, amount = '', annualRate = '', payments, payment = '', balloon = '0', balloonKind = 'amount', frequency = 'monthly',
    timing = 'arrears', startDate }) {
    const given = /** @type {Record<string, unknown>} */ ({ amount, annualRate, payments, payment });
    for (const key of FINANCE_NEEDS[/** @type {keyof typeof FINANCE_NEEDS} */ (solve)]) { // eslint-disable-line security/detect-object-injection -- key is one of the names FINANCE_NEEDS lists for this solve
      if (given[key] === '' || given[key] === undefined) throw new Error(`${key} is required to work out the ${solve}.`); // eslint-disable-line security/detect-object-injection -- key is one of the names FINANCE_NEEDS lists for this solve
    }
    const terms = { solve, amount, rate: annualRate, payments: payments === undefined ? '' : String(payments), payment, balloon,
      balloonKind, frequency, timing, start: startDate };
    const r = financeSchedule(terms);
    return {
      payment: dollars(r.payment), lastPayment: dollars(r.finalPayment), payments: r.payments, amountFinanced: dollars(r.amount),
      annualRatePercent: solve === 'rate' ? r.rate.toFixed(4) : annualRate, balloon: dollars(r.balloon), balloonDue: r.balloonDate,
      totalPaid: dollars(r.totalPaid), totalInterest: dollars(r.totalInterest),
      ...(hirePurchase ? { interestByIncomeYear: Object.fromEntries(Object.entries(interestByIncomeYear(terms, r))
        .map(([year, interest]) => [year, dollars(interest)])) } : {}),
      schedule: r.rows.map(shown), balloonRow: r.balloonRow && shown(r.balloonRow), currency: 'AUD',
      source: `${CALCULATORS}${hirePurchase ? 'hire-purchase' : 'loan'}/`,
    };
  },
});

/** The AASB 16 lessee schedule tool. @param {typeof import('./business-calculators.mjs').lease} lease */
const leaseTool = (lease) => tool({
  name: 'calculate_lease_schedule',
  title: 'AASB 16 lessee lease schedule',
  description: 'A lessee\'s AASB 16 lease liability and right-of-use asset in AUD for level lease payments weekly, fortnightly, monthly, '
    + 'quarterly or yearly, in arrears or in advance. The liability is the payments not paid at commencement and any residual value '
    + 'guarantee or purchase option price, discounted at the given annual rate (paragraph 26); the asset adds payments made at or '
    + 'before commencement, initial direct costs and the restoration estimate, less incentives (paragraph 24). Interest is rounded '
    + 'half up to the cent each period and the last period takes the rest; the asset is depreciated straight line over the lease term, '
    + 'or over the useful life when ownership transfers or the life ends first. Interest, payments and depreciation are totalled by '
    + 'income year, 1 July to 30 June. It does not remeasure for a change in rate, term or payments, and it does not work out GST or income tax.',
  inputSchema: record({
    payment: text('amount', 'Each lease payment in AUD excluding GST, with at most 2 decimal places, for example "1000".'),
    payments: whole(1, 2600, 'Number of lease payments in the lease term, at most 50 years of them.'),
    frequency: choice(['weekly', 'fortnightly', 'monthly', 'quarterly', 'annual'], 'How often payments fall; "monthly" when omitted.'),
    timing: choice(['arrears', 'advance'], '"arrears" (or omitted) for payments at the end of each period, "advance" for the start, the first at commencement.'),
    annualRate: text('rate', 'Discount rate in per cent a year with at most 4 decimal places: the rate implicit in the lease or the incremental borrowing rate.'),
    startDate: text('date', 'Commencement date as YYYY-MM-DD, from 1900-01-01 to 2099-12-31.'),
    residual: text('amount', 'Residual value guarantee expected to be paid, or purchase option price, in AUD; "0" or omitted for none.'),
    prepaid: text('amount', 'Lease payments made before commencement, in AUD; "0" or omitted for none.'),
    incentives: text('amount', 'Lease incentives received, in AUD; "0" or omitted for none.'),
    initialDirectCosts: text('amount', 'Initial direct costs, in AUD; "0" or omitted for none.'),
    restoration: text('amount', 'Estimated cost of dismantling or restoring, in AUD; "0" or omitted for none.'),
    ownershipTransfers: { type: 'boolean', description: 'True when ownership transfers or a purchase option is reasonably certain to be exercised.' },
    usefulLifeMonths: whole(1, 600, 'Useful life of the underlying asset in months; required when ownershipTransfers is true.'),
  }, ['payment', 'payments', 'annualRate', 'startDate']),
  run({ payment, payments, frequency = 'monthly', timing = 'arrears', annualRate, startDate, residual = '0', prepaid = '0', incentives = '0',
    initialDirectCosts = '0', restoration = '0', ownershipTransfers = false, usefulLifeMonths }) {
    const r = lease({ payment, payments: String(payments), frequency, timing, rate: annualRate, start: startDate, residual, prepaid, incentives,
      direct: initialDirectCosts, restoration, ownership: ownershipTransfers ? 'yes' : 'no', life: usefulLifeMonths === undefined ? '' : String(usefulLifeMonths) });
    return {
      leaseLiability: dollars(r.liability), rightOfUseAsset: dollars(r.cost), totalInterest: dollars(r.totalInterest), leaseTermEnds: r.end,
      depreciatedTo: r.depreciationEnd, shortTermElectionAvailable: r.shortTerm,
      incomeYears: r.years.map((y) => ({ year: y.year, interest: dollars(y.interest), payments: dollars(y.paid), leaseLiability: dollars(y.liability),
        depreciation: dollars(y.depreciation), rightOfUseAsset: dollars(y.asset) })),
      schedule: r.rows.map(shown),
      currency: 'AUD', source: `${CALCULATORS}lease/`,
    };
  },
});

/** @param {typeof import('./business-calculators.mjs').breakEven} breakEven */
const breakEvenTool = (breakEven) => tool({
  name: 'calculate_break_even',
  title: 'Break-even sales calculator',
  description: 'Whole units, and the sales in AUD they bring in, that cover a period\'s fixed costs: contribution per '
    + 'unit is price less variable cost, units are fixed costs divided by contribution and rounded up, and sales '
    + 'are those units times the price. The price must exceed the variable cost per unit.',
  inputSchema: record({
    fixedCosts: text('amount', 'Fixed costs for the period in AUD with at most 2 decimal places.'),
    pricePerUnit: text('amount', 'Selling price per unit in AUD with at most 2 decimal places.'),
    variableCostPerUnit: text('amount', 'Variable cost per unit in AUD with at most 2 decimal places.'),
  }, ['fixedCosts', 'pricePerUnit', 'variableCostPerUnit']),
  run({ fixedCosts, pricePerUnit, variableCostPerUnit }) {
    const r = breakEven(fixedCosts, pricePerUnit, variableCostPerUnit);
    return {
      contributionPerUnit: dollars(r.contribution), units: r.units, sales: dollars(r.sales), currency: 'AUD',
      source: `${CALCULATORS}break-even/`,
    };
  },
});

/** @param {typeof import('./business-calculators.mjs').companyTax} companyTax
 * @param {typeof import('./business-calculators.mjs').companyTaxStatement} companyTaxStatement */
const companyTaxTool = (companyTax, companyTaxStatement) => tool({
  name: 'calculate_company_tax',
  title: 'Company tax and franking calculator',
  description: 'An Australian company\'s tax rate (25% for a base rate entity under section 23AA of the Income Tax Rates Act 1986, '
    + 'otherwise 30%) and tax in AUD for an income year from 2021-22, its corporate tax rate for imputation purposes from the '
    + 'previous year\'s figures (25% for a company new this year), the maximum franking credit on a dividend, the credit at the '
    + 'franking percentage, rounded down to the cent, and an Australian resident individual shareholder\'s tax on the grossed-up '
    + 'dividend less the franking tax offset: positive is tax to pay, negative a refund. It does not work out turnover or passive income. '
    + 'With returnStatement it also works the company tax return calculation statement for 2021-22 to 2026-27 (ITAA 1997 ss 36-10 and 36-17, '
    + 'stated loss test outcomes under ss 165-10 to 165-15, labels A to S) and the Division 160 loss carry back tax offset for claim years '
    + '2021-22, 2022-23 and 2026-27 only; its label A must equal taxableIncome.',
  inputSchema: record({
    turnover: text('cost', 'Aggregated turnover for the year, connected entities and affiliates included, in AUD with at most 2 decimal places.'),
    assessableIncome: text('cost', 'Assessable income for the year in AUD with at most 2 decimal places.'),
    passiveIncome: text('cost', 'Base rate entity passive income in it, franking credits included, in AUD; no more than assessable income.'),
    taxableIncome: text('cost', 'Taxable income for the year in AUD with at most 2 decimal places.'),
    existedLastYear: { type: 'boolean', description: 'true when the company existed in the previous income year.' },
    previousTurnover: text('cost', 'Previous year\'s aggregated turnover in AUD; "0" or omitted when the company did not exist.'),
    previousAssessableIncome: text('cost', 'Previous year\'s assessable income in AUD; "0" or omitted when the company did not exist.'),
    previousPassiveIncome: text('cost', 'Previous year\'s base rate entity passive income in AUD; "0" or omitted when the company did not exist.'),
    dividend: text('cost', 'Dividend paid in AUD with at most 2 decimal places.'),
    frankingPercent: text('percent', 'Franking percentage, 0 to 100, with at most 2 decimal places.'),
    marginalRate: text('percent', 'Shareholder\'s marginal tax rate with any Medicare levy, in per cent, 0 to 100.'),
    returnStatement: statementSchema(TOOL_KIT),
  }, ['turnover', 'assessableIncome', 'passiveIncome', 'taxableIncome', 'existedLastYear', 'dividend', 'frankingPercent', 'marginalRate']),
  run(input) {
    const { previousTurnover = '0', previousAssessableIncome = '0', previousPassiveIncome = '0' } = input;
    const r = companyTax({ turnover: input.turnover, assessable: input.assessableIncome, passive: input.passiveIncome,
      taxable: input.taxableIncome, existed: input.existedLastYear,
      prior: { turnover: previousTurnover, assessable: previousAssessableIncome, passive: previousPassiveIncome },
      dividend: input.dividend, franking: input.frankingPercent, marginal: input.marginalRate });
    const statement = input.returnStatement === undefined ? null
      : companyTaxStatement(statementCall(input.returnStatement, input));
    if (statement && Number(statement.calculation_statement.A) !== Number(input.taxableIncome)) {
      throw new Error(`taxableIncome must equal the statement's taxable income (label A), ${statement.calculation_statement.A}.`);
    }
    return {
      ...(statement ? { returnStatement: statement } : {}),
      baseRateEntity: r.entity === 'base-rate', taxRatePercent: r.rate, tax: dollars(r.tax), imputationRatePercent: r.imputationRate,
      maximumFrankingCredit: dollars(r.maximum), frankingCredit: dollars(r.credit), grossedUpDividend: dollars(r.grossedUp),
      shareholderTax: dollars(r.shareholderTax), shareholderNet: dollars(r.net), currency: 'AUD',
      basis: 'Income Tax Rates Act 1986 ss 23(2) and 23AA; ITAA 1997 ss 995-1, 202-60, 207-20 and 67-25. Tax rounds half up; credits round down.',
      source: `${CALCULATORS}company-tax/`,
    };
  },
});

const SURCHARGE_PLACES = ['AU-NSW', 'AU-VIC', 'AU-QLD', 'AU-WA', 'AU-SA', 'AU-TAS', 'AU-ACT', 'AU-NT'];
/** Yes or no answers of the foreign surcharge tool: one that surchargeFacts does not ask for is false when omitted. */
const SURCHARGE_FLAGS = {
  nzResident: 'Victorian duty, New Zealand citizen: ordinarily resident in Australia for 6 consecutive months within the 12 months before or after settlement.',
  resides: 'The individual ordinarily resides in Australia (Victorian and Queensland land tax, ACT).',
  absent: 'The individual was away from Australia on the land tax day, for 6 months or more of the calendar year ending that day (Victoria) or for more than half of the financial year ending that day (Queensland).',
  home: 'ACT: the individual will live in the home as their principal place of residence.',
  overseas: 'A company incorporated outside Australia.',
  amendable: 'Discretionary trust: the deed could be amended so a foreign person can benefit.',
  control: 'Discretionary trust: a foreign person is a trustee or appointor.',
  named: 'Discretionary trust: a beneficiary, object or taker in default named in the deed is a foreign person (for Victorian land tax, an absentee).',
};
const SURCHARGE_FLAG_RULE = 'Refused when omitted where the answer turns on it, otherwise false when omitted.';
/** What each place's test of a discretionary trust reads; Victoria's 2 tests read different facts, so surchargeFacts holds them. */
const SURCHARGE_TRUST_FACTS = new Map([['AU-NSW', ['capitalPercent', 'amendable']], ['AU-QLD', ['defaultsPercent']],
  ['AU-WA', ['control', 'defaultsPercent']], ['AU-SA', ['control', 'named', 'defaultsPercent']], ['AU-TAS', ['capitalPercent']],
  ['AU-ACT', ['named', 'capitalPercent']]]);

/** The facts an individual's tests turn on, but for New South Wales's days. A true answer that settles a test ends it.
 * @param {Record<string, any>} input @param {boolean} duty @param {boolean} land */
function individualFacts({ place, status, resides, absent, home }, duty, land) {
  if (place === 'AU-ACT') return land && status === 'other' && !resides && !home ? ['resides', 'home'] : [];
  const absentee = land && ['AU-VIC', 'AU-QLD'].includes(place) && ['nz', 'other'].includes(status) && !resides && absent !== false;
  return [...(duty && place === 'AU-VIC' && status === 'nz' ? ['nzResident'] : []), ...(absentee ? ['resides', 'absent'] : [])];
}

/** Whether the facts given for a discretionary trust settle its test, whatever the others are. Western Australia's
 * result states the takers in default's share, so it is always asked for. @param {Record<string, any>} input */
const trustSettled = ({ place, amendable, capitalPercent, control, named, defaultsPercent }) => (place === 'AU-NSW' ? amendable || Number(capitalPercent) > 0
  : place === 'AU-SA' ? control || named || Number(defaultsPercent) > 0 : place === 'AU-ACT' && named === false);

/** The inputs that decide who is foreign in assets/foreign-surcharge.mjs for this place, buyer and property. None is
 * asked for where the place charges nothing, for land tax on no land or where a fact given settles the test.
 * @param {Record<string, any>} input @returns {string[]} */
function surchargeFacts(input) {
  const { place, buyer, use, overseas } = input;
  const victoria = place === 'AU-VIC';
  const duty = use === 'residential' ? !['AU-ACT', 'AU-NT'].includes(place) : use === 'primary' && place === 'AU-TAS';
  const land = input.landValue > 0 && (victoria || place === 'AU-QLD' || (use === 'residential' && ['AU-NSW', 'AU-TAS', 'AU-ACT'].includes(place)));
  if (!duty && !land) return [];
  if (buyer === 'individual') return individualFacts(input, duty, land);
  if (buyer === 'discretionary' && trustSettled(input)) return [];
  if (buyer === 'discretionary') return SURCHARGE_TRUST_FACTS.get(place) ?? [...(duty ? ['capitalPercent'] : []), ...(land ? ['named'] : [])];
  // The largest interest is part of all of them, so it is nil where they are.
  if (place === 'AU-NSW') return Number(input.foreignPercent ?? 1) === 0 ? [] : ['largestForeignPercent', 'foreignPercent'];
  const company = buyer === 'company';
  if (company && overseas) return [];
  return [...(company ? ['overseas'] : []), ...(duty || !victoria ? ['foreignPercent'] : []),
    ...(victoria && land && buyer !== 'smsf' ? ['absenteePercent'] : [])];
}

/** @param {Pick<typeof import('./business-calculators.mjs'), 'foreignSurcharge' | 'firbApplicationFee'>} calculate */
const foreignSurchargeTool = ({ foreignSurcharge, firbApplicationFee }) => tool({
  name: 'calculate_foreign_purchaser_surcharges',
  title: 'Foreign purchaser surcharge calculator',
  description: 'One buyer\'s foreign purchaser duty surcharge in AUD on its share of one property, and the foreign owner land tax '
    + 'surcharge for a full year, in one Australian state or territory, each with that jurisdiction\'s own test of whether the '
    + 'buyer is foreign, worded as the result. The Northern Territory charges neither, the ACT no duty surcharge, and Western '
    + 'Australia and South Australia no land tax surcharge. It does not work out exemptions, refunds or relief, which each '
    + 'Commissioner decides, or the status of a partner or retirement visa holder. Leaving out a fact the answer turns on is refused, never taken as no or nil. A New South Wales discretionary trust a foreign '
    + 'person could benefit from is treated as foreign without the transitional rules that exempt some discretionary and Australian '
    + 'testamentary trusts (Duties Act 1997 Sch 1 cl 139(3) and (4); Land Tax Management Act 1956 Sch 2 cl 66(3) and (4), with '
    + 'Land Tax Act 1956 s 5D). An explicit FIRB application gives the 2026-27 '
    + 'residential land fee. The federal approval requirement, lower fee rules, waivers and concessions are outside the calculation.',
  inputSchema: record({
    place: choice(SURCHARGE_PLACES, 'State or territory, for example "AU-NSW".'),
    buyer: choice(['individual', 'company', 'trust', 'discretionary', 'smsf'],
      '"individual", "company", "trust" (a fixed or unit trust), "discretionary" (a discretionary trust) or "smsf" (a complying self-managed super fund).'),
    status: choice(['citizen', 'permanent', 'nz', 'other'],
      'An individual\'s status: "citizen", "permanent" visa, "nz" (New Zealand citizen on a special category visa) or "other"; ignored for other buyers.'),
    use: choice(['residential', 'primary', 'other'], '"residential" (vacant residential land included), "primary" production or "other".'),
    value: whole(1, 1000000000, 'Dutiable value of the whole property in whole AUD.'),
    share: whole(1, 1000000000, 'Dutiable value of this buyer\'s share in whole AUD, no more than the value.'),
    landValue: whole(0, 1000000000, 'All the buyer\'s taxable land in the jurisdiction, their share only, in whole AUD.'),
    firb: record({
      kind: choice(['none', 'vacant', 'established'], 'FIRB application type. Use "vacant" for residential land without an established dwelling.'),
      consideration: whole(1, 1000000000, 'Consideration for the whole acquisition including any GST, in whole AUD, required for an application.'),
      ownership: choice(['sole', 'joint', 'tenant-in-common'], 'Acquisition ownership type, required for an application.'),
      interest: text('fraction', 'Required for a tenant in common, using their ownership fraction, for example 1/2.'),
    }, ['kind']),
    daysBefore: whole(0, 366, 'New South Wales duty: days in Australia in the 12 months before the contract.'),
    daysToDecember: whole(0, 366, 'New South Wales land tax: days in Australia in the 12 months to the next 31 December.'),
    largestForeignPercent: text('percent', 'Company, trust or fund: largest interest of one foreign person with associates, in per cent; for a company, the higher of shares and votes, or potential voting power where higher in New South Wales, Queensland, Tasmania and Western Australia.'),
    foreignPercent: text('percent', 'Company, trust or fund: interests of all foreign persons together, with associates, in per cent; for a company, the higher of shares and votes, or potential voting power where higher in New South Wales, Queensland, Tasmania and Western Australia.'),
    absenteePercent: text('percent', 'Victorian land tax, company or fixed trust: interests of absentee persons together, with associates, in per cent, for a company the higher of shares and votes; foreign interests are not absentee ones.'),
    capitalPercent: text('percent', 'Discretionary trust: most of the capital the trustee could give foreign persons, in per cent.'),
    defaultsPercent: text('percent', 'Discretionary trust: foreign takers in default\'s share, in per cent.'),
    ...Object.fromEntries(Object.entries(SURCHARGE_FLAGS).map(([key, description]) => [key, { type: 'boolean', description: `${description} ${SURCHARGE_FLAG_RULE}` }])),
  }, ['place', 'buyer', 'status', 'use', 'value', 'share', 'landValue']),
  run(input) {
    // New South Wales decides these 2 statuses by days in Australia, so a missing count is not taken as none.
    if (input.place === 'AU-NSW' && input.buyer === 'individual' && ['permanent', 'nz'].includes(input.status)
      && (input.daysBefore === undefined || input.daysToDecember === undefined)) {
      throw new Error('New South Wales tests a permanent visa holder or New Zealand citizen by days in Australia: give daysBefore and daysToDecember.');
    }
    const supplied = new Map(Object.entries(input));
    const missing = surchargeFacts(input).filter((name) => !supplied.has(name));
    if (missing.length) throw new Error(`The answer turns on facts not given, and none is taken as no or nil: give ${missing.join(' and ')}.`);
    const r = foreignSurcharge({ type: input.buyer, status: input.status, daysBefore: String(input.daysBefore ?? 0),
      daysDecember: String(input.daysToDecember ?? 0), largest: input.largestForeignPercent ?? '0', combined: input.foreignPercent ?? '0', absentee: input.absenteePercent ?? '0',
      capital: input.capitalPercent ?? '0', defaults: input.defaultsPercent ?? '0', exemption: false,
      nzResident: input.nzResident ?? false, resides: input.resides ?? false, absent: input.absent ?? false,
      home: input.home ?? false, overseas: input.overseas ?? false, amendable: input.amendable ?? false,
      control: input.control ?? false, named: input.named ?? false },
    { place: input.place, use: input.use, value: String(input.value), share: String(input.share), land: String(input.landValue) });
    const untested = !input.landValue && surchargeFacts({ ...input, landValue: 1 }).some((name) => !supplied.has(name));
    const result = {
      dutySurchargeRatePercent: r.dutyRate, dutySurcharge: dollars(r.duty), dutyTest: r.dutyTest,
      landTaxSurcharge: dollars(r.land), landTaxTest: untested ? 'Not tested: no taxable land value entered' : r.landTest, currency: 'AUD',
      basis: 'Each jurisdiction\'s rate and test of a foreign buyer as its revenue office states them, read 18 November 2026; the revenue office decides.',
      source: `${CALCULATORS}foreign-surcharge/`,
    };
    if (!input.firb) return result;
    const { kind, consideration, ownership, interest } = input.firb;
    const fee = firbApplicationFee({
      kind, consideration: consideration === undefined ? undefined : String(consideration), ownership, interest,
    }, input.use);
    return { ...result, firb: { applicationFee: dollars(fee.fee), wholePropertyFee: dollars(fee.whole),
      feeYear: fee.feeYear, ownership: fee.ownership, notes: fee.notes } };
  },
});

const LSL_REASON_CODES = ['resign', 'pressing', 'no-notice', 'retire', 'redundancy', 'illness-dismissal', 'performance', 'misconduct',
  'fixed-term', 'death'];

/** @param {typeof import('./business-calculators.mjs').longServiceLeave} longServiceLeave */
const longServiceLeaveTool = (longServiceLeave) => tool({
  name: 'calculate_long_service_leave',
  title: 'Long service leave calculator',
  description: 'One employee\'s long service leave under the general Act of an Australian state or territory: the service counted, '
    + 'the weeks the employee can take while employment continues or the weeks payable when it ends for a given reason, less leave '
    + 'already taken or paid, and their value in AUD at the weekly ordinary pay, with the provision applied. Service runs from the '
    + 'first day to the end of the last day, less the excluded days. It refuses a reason an Act leaves unsettled. Refuses positive prior leave '
    + 'where 15 years could have been completed by the end of 30 June 2012; undated excluded periods are not deducted for this screen. It does not '
    + 'decide which Act or award applies, continuity of service, ordinary pay averaging, portable schemes or tax.',
  inputSchema: record({
    place: choice(SURCHARGE_PLACES, 'State or territory whose Act applies, for example "AU-NSW".'),
    firstDay: text('date', 'First day of service, YYYY-MM-DD, from 1990-06-23 to 2099-12-31.'),
    lastDay: text('date', 'Last day of employment, or the day to work the leave out at while it continues, YYYY-MM-DD, no earlier than firstDay.'),
    excludedDays: whole(0, 36500, 'Calendar days inside the service that do not count towards it, such as unpaid leave; 0 when omitted.'),
    employment: choice(['ends', 'employed'], '"ends" when employment ends on lastDay, or "employed" for the leave the employee can take now.'),
    reason: choice(LSL_REASON_CODES, 'Why employment ends, required when employment is "ends": "resign", "pressing" (resignation for illness, '
      + 'incapacity or a domestic or other pressing necessity), "no-notice" (resignation without the notice the contract requires), "retire" '
      + '(at or after the retiring age), "redundancy" (or another dismissal not about conduct, capacity or performance), "illness-dismissal", '
      + '"performance" (dismissal for conduct, capacity or performance short of serious misconduct, or of serious and wilful misconduct in NSW, '
      + 'SA, Tasmania and the ACT), "misconduct" (serious misconduct, or serious and wilful misconduct in NSW, SA, Tasmania and the ACT), '
      + '"fixed-term" or "death".'),
    takenWeeks: text('rate', 'Weeks of long service leave already taken or paid, with at most 4 decimal places; "0" when omitted.'),
    weeklyPay: text('amount', 'Ordinary pay a week in AUD with at most 2 decimal places, no more than 1000000.'),
  }, ['place', 'firstDay', 'lastDay', 'employment', 'weeklyPay']),
  run(input) {
    if (input.employment === 'ends' && input.reason === undefined) throw new Error('reason is required when employment ends.');
    const r = longServiceLeave({ place: input.place, start: input.firstDay, end: input.lastDay, excluded: String(input.excludedDays ?? 0),
      taken: input.takenWeeks ?? '0', mode: input.employment, reason: input.reason ?? 'redundancy', pay: input.weeklyPay });
    return {
      years: r.years, months: r.months, days: r.days, daysCounted: r.counted, rule: r.rule, weeks: r.weeks.toFixed(4),
      takenWeeks: r.taken.toFixed(4), weeksLeft: r.balance.toFixed(4), value: dollars(r.value), currency: 'AUD',
      next: r.next && { years: r.next.years, date: r.next.date, weeks: r.next.weeks.toFixed(4) },
      basis: 'Acts read 19 November 2026; Queensland, South Australia and Tasmania rechecked 24 November 2026. Weeks round half up to 4 decimal places; '
        + 'the value is the exact weeks times the pay, rounded half up to the cent.',
      source: `${CALCULATORS}long-service-leave/`,
    };
  },
});

/** @param {typeof import('./business-calculators.mjs').borrowingSchedule} borrowingSchedule @param {string[]} years */
const borrowingTool = (borrowingSchedule, years) => tool({
  name: 'calculate_borrowing_expenses',
  title: 'Borrowing expenses section 25-25 schedule',
  names: [[/\bloan_start\b/, 'firstBorrowed'], [/\bloan_term_end\b/, 'contractEnd']],
  description: 'Borrowing expenses deductions under ITAA 1997 s 25-25 for up to 20 loans and every income year of each: each year’s '
    + 'remaining expenditure, days, maximum deduction and deduction at the income use, the year asked about’s totals in AUD, and the $100 '
    + 'rule of s 25-25(6) across loans first drawn in the same year. A refinancing is the earlier loan repaid on the new loan’s first '
    + 'day. Amounts are before any applicable vacant land (s 26-102) or residential loss (s 26-155) limit. Years after 2027-28 are '
    + 'marked projected. It does '
    + 'not decide which costs are borrowing expenses or the use of the money, and does not work the page’s accounting column. It assumes '
    + 'no loan’s money is used for a holiday home or other leisure facility, or that s 26-50(3) applies all year: otherwise s 26-50 may deny '
    + 'the deduction.',
  inputSchema: record({
    year: choice(years, 'Income year asked about, for example "2025-26".'),
    loans: { type: 'array', maxItems: 20, description: 'Each loan, in order; a refinancing names an earlier one by its number from 1.',
      items: record({
        borrowingExpenses: text('cost', 'Borrowing expenses in AUD with at most 2 decimal places.'),
        firstBorrowed: text('date', 'First day the money was borrowed, YYYY-MM-DD, from 2017-07-01.'),
        contractEnd: text('date', 'Last day of the period the original loan contract specifies, YYYY-MM-DD; omit when it has none.'),
        repaidOn: text('date', 'Day the loan was repaid, YYYY-MM-DD; omit when it is not.'),
        incomeUse: text('share', 'Fraction of the money used to produce assessable income in every year, from "0" to "1".'),
        refinances: whole(1, 19, 'Number of the earlier loan this loan repaid on its first day; omit when none.'),
      }, ['borrowingExpenses', 'firstBorrowed', 'incomeUse']) },
  }, ['year', 'loans']),
  run(input) {
    const loans = input.loans.map((/** @type {Record<string, any>} */ l) => ({ borrowing_expenses: l.borrowingExpenses, loan_start: l.firstBorrowed,
      loan_term_end: l.contractEnd ?? null, repaid_on: l.repaidOn ?? null, income_use: l.incomeUse, section_26_50_applies: false,
      ...(l.refinances === undefined ? {} : { refinances: l.refinances }) }));
    const r = borrowingSchedule({ year: input.year, loans });
    return {
      year: r.year, borrowingExpenses: r.borrowingExpenses.toFixed(2), maximumDeduction: r.maximumDeduction.toFixed(2),
      deduction: r.deduction.toFixed(2), remainingAfterYear: r.remainingAfterYear.toFixed(2), currency: 'AUD',
      loans: r.loans.map(borrowingLoanText),
      warnings: r.warnings,
      basis: 'ITAA 1997 s 25-25 as read 19 November 2026. Each maximum is rounded half up to the cent and carried forward, '
        + 'as the ATO’s examples are. remainingAfterYear is before income-use apportionment. The deduction fields are section 25-25 '
        + 'amounts before any applicable vacant land or residential loss limit.',
      source: `${CALCULATORS}borrowing-expenses/`,
    };
  },
});

const FTC_LINE = record({
  method: choice(['litres_from_cost', 'basic_heavy_vehicle'], 'Omit for a line by quantity; "litres_from_cost" (a small claimant\'s PCG 2016/2 '
    + 'Method 1) to work out the litres from cost and averagePriceCentsPerLitre; "basic_heavy_vehicle" (a small claimant\'s PCG 2021/2 basic method) '
    + 'to split litres of diesel by publicRoadKm or totalKm and rigidTruckGrossWeightTonnes or litresPerKm.'),
  fuel: choice(['diesel', 'petrol', 'b5', 'b20', 'e10', 'e85', 'lpg', 'lng_cng', 'b100'], 'The eligible fuel; the basic method takes "diesel" only.'),
  use: choice(['heavy_vehicle_public_road', 'other_business', 'light_vehicle_public_road'], 'The fuel\'s use: a vehicle over 4.5 tonnes GVM on a '
    + 'public road (including a bus\'s or coach\'s passenger air-conditioning), every other business use, or a vehicle of 4.5 tonnes or less on a '
    + 'public road (nil). Not with the basic method.'),
  acquired: text('date', 'Day the fuel was acquired, YYYY-MM-DD, inside the income year and no later than 2027-01-31.'),
  quantity: text('quantity', 'Litres (kilograms for "lng_cng") with at most 4 decimal places, for a line by quantity.'),
  cost: text('cost', 'GST inclusive cost in AUD with at most 2 decimal places, with "litres_from_cost".'),
  averagePriceCentsPerLitre: text('quantity', 'Average GST inclusive pump price for the tax period in cents a litre, from '
    + 'https://aip.com.au/pricing/pump-prices-retail/, with "litres_from_cost".'),
  litres: text('quantity', 'Litres of eligible diesel, with "basic_heavy_vehicle".'),
  publicRoadKm: text('quantity', 'Kilometres travelled on public roads, or give totalKm instead.'),
  totalKm: text('quantity', 'Total kilometres, of which 98.4% are taken as on public roads.'),
  rigidTruckGrossWeightTonnes: text('quantity', 'A rigid truck\'s gross weight in tonnes, above 4.5, or give litresPerKm instead.'),
  litresPerKm: text('consumption', 'The engine diagnostic report\'s \'driving fuel\' economy in litres a kilometre.'),
}, ['fuel', 'acquired']);
const FTC_FIELDS = { averagePriceCentsPerLitre: 'average_price_cents_per_litre', publicRoadKm: 'public_road_km', totalKm: 'total_km',
  rigidTruckGrossWeightTonnes: 'rigid_truck_gross_weight_tonnes', litresPerKm: 'litres_per_km' };

/** @param {typeof import('./business-calculators.mjs').fuelTaxCredits} fuelTaxCredits */
const fuelTaxCreditsTool = (fuelTaxCredits) => tool({
  name: 'calculate_fuel_tax_credits',
  title: 'Fuel tax credit calculator',
  description: 'A business\'s fuel tax credits in AUD for fuel acquired in one income year from 2022-23 to 2026-27, each line at the ATO\'s '
    + 'published rate for the day it was acquired, its fuel and its use, rounded half up to the cent, with the whole dollars for label 7D. '
    + 'Small claimants may give a line by its cost and average price, split a heavy vehicle\'s diesel by the basic method, or take every line '
    + 'at the rate on a tax period\'s last day when indexation changes an applicable rate. It refuses fuel acquired after 31 January 2027 '
    + 'and does not decide entitlement, public roads, hire chains, apportionment or the auxiliary equipment percentages.',
  inputSchema: record({
    year: choice(['2022-23', '2023-24', '2024-25', '2025-26', '2026-27'], 'Income year the fuel was acquired in.'),
    lines: { type: 'array', maxItems: 50, items: FTC_LINE, description: 'From 1 to 50 fuel lines.' },
    smallClaimant: { type: 'boolean', description: 'Required with a simplified method or ratePeriod: true when the credits were $10,000 or less in '
      + 'the previous 12 months and are expected to be in the current 12 months (for the basic method alone, no claim in the previous 12 months also '
      + 'counts: PCG 2021/2 footnote 3).' },
    ratePeriod: record({ start: text('date', 'Tax period\'s first day, YYYY-MM-DD.'), end: text('date', 'Tax period\'s last day, YYYY-MM-DD.') },
      ['start', 'end']),
    returnDate: text('date', 'Day the activity statement is given, YYYY-MM-DD, to list lines acquired more than 4 years before it (subsection 47-5(2)).'),
  }, ['year', 'lines']),
  run({ year, lines, smallClaimant, ratePeriod, returnDate }) {
    const r = fuelTaxCredits({ year, lines: lines.map((/** @type {Record<string, string>} */ line) => Object.fromEntries(Object.entries(line)
      .map(([key, value]) => [FTC_FIELDS[/** @type {keyof typeof FTC_FIELDS} */ (key)] ?? key, value]))), // eslint-disable-line security/detect-object-injection -- key is looked up in a fixed field table
    ...(smallClaimant === undefined ? {} : { small_claimant: smallClaimant }), ...(ratePeriod ? { rate_at_period_end: ratePeriod } : {}),
    ...(returnDate ? { return_date: returnDate } : {}) });
    return {
      lines: r.lines.map((l) => ({ line: l.line, rateDay: l.rateDay, ratePeriod: l.period, ...(l.method === 'basic_heavy_vehicle'
        ? { publicRoadLitres: l.publicRoadLitres, otherLitres: l.otherLitres, publicRoadRateCents: l.publicRoadRate, otherRateCents: l.otherRate }
        : { quantity: l.quantity, rateCents: l.rateCents }), credit: dollars(l.credit) })),
      fuelTaxCredits: dollars(r.total), label7d: String(r.label7d), currency: 'AUD', warnings: r.warnings, timeLimitLines: r.timeLimitLines,
      basis: 'The ATO\'s 16 published rate periods from 1 July 2022, read 19 November 2026; quantity times rate in cents over 100, rounded half up '
        + 'to the cent, and label 7D in whole dollars.',
      source: `${CALCULATORS}fuel-tax-credits/`,
    };
  },
});

/** @param {Pick<typeof import('./business-calculators.mjs'), 'BORROWING_YEARS' | 'borrowingSchedule' | 'breakEven' | 'companyTax' | 'companyTaxStatement' | 'div7aMinimumRepayment' | 'financeSchedule' | 'firbApplicationFee' | 'foreignSurcharge' | 'fuelTaxCredits' | 'gst' | 'interestByIncomeYear' | 'lease' | 'longServiceLeave'>} calculate */
export function coreTools(calculate) {
  return {
    get gst() { return gstTool(calculate.gst); },
    get div7a() { return div7aTool(calculate.div7aMinimumRepayment); },
    get loan() { return financeTool(calculate, false); },
    get 'hire-purchase'() { return financeTool(calculate, true); },
    get lease() { return leaseTool(calculate.lease); },
    get 'break-even'() { return breakEvenTool(calculate.breakEven); },
    get 'company-tax'() { return companyTaxTool(calculate.companyTax, calculate.companyTaxStatement); },
    get 'foreign-surcharge'() { return foreignSurchargeTool(calculate); },
    get 'long-service-leave'() { return longServiceLeaveTool(calculate.longServiceLeave); },
    get 'fuel-tax-credits'() { return fuelTaxCreditsTool(calculate.fuelTaxCredits); },
    get 'borrowing-expenses'() { return borrowingTool(calculate.borrowingSchedule, calculate.BORROWING_YEARS); },
  };
}
