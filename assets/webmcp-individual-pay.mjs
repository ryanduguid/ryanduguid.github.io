// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { TOOL_KIT } from './webmcp-kit.mjs';

const { text, choice, whole, record, tool, dollars, dollarsOnly, INDIVIDUAL } = TOOL_KIT;

const RESIDENCY = choice(['resident', 'foreign', 'working-holiday'], 'Residency for tax purposes all year: resident (Australian '
  + 'resident), foreign (foreign resident) or working-holiday (working holiday maker, visa 417 or 462).');
/** A signed amount as a refund or an amount owing. @param {number} value */
const settled = (value) => ({ refund: dollars(Math.max(0, value)), amountOwing: dollars(Math.max(0, -value)) });

const INCOME_TAX_DESCRIPTION = 'One Australian individual\'s income tax for a full income year in AUD: tax on taxable income, the low '
  + 'income tax offset, the low and middle income tax offset for 2020-21 and 2021-22, the working Australians tax offset '
  + 'from 2027-28 (on netLabourIncome, applied first), the seniors and pensioners tax offset for 2024-25 to 2027-28 with its '
  + 'higher Medicare levy thresholds (with seniorsOffset), the Medicare levy with its low-income and family reductions, the Medicare '
  + 'levy surcharge for the days without private patient hospital cover and any compulsory study loan repayment, '
  + 'less the tax withheld, as a refund or an amount owing, each rounded half up to the cent. Every rate is cited '
  + `on ${INDIVIDUAL}income-tax/. A year in which the family reduction applies has no study loan repayment. `
  + 'It refuses seniorsOffset for another year, for anyone but a full-year Australian resident and for a person with a spouse for '
  + 'only part of the year. Without seniorsOffset it leaves out that offset and the higher Medicare levy thresholds of a person or '
  + 'spouse entitled to it. It does not compute the part of the offset the person can pass to a spouse, the beneficiary tax offset, other offsets, deductions, a Medicare levy exemption, the person\'s or their spouse\'s, a spouse who was not an Australian resident, a family that changed during the year, a working holiday maker who is an Australian resident or has other '
  + 'income besides working holiday taxable income, a first home super saver released amount, '
  + 'an amount on which family trust '
  + 'distribution tax has been paid, or the 2023-24 and earlier reduction of income for surcharge purposes by a super '
  + 'lump sum, or the minimum tax on capital gains from CGT events on or after 1 July 2027 (ITAA 1997 Division 119), '
  + 'and it assumes the study loan debt is at least the repayment, which the debt still owed caps. A part-year '
  + 'resident (2024-25 to 2026-27) gets the pro-rated tax-free threshold, the full low income tax offset and the Medicare '
  + 'levy less the non-resident days’ share, with no surcharge or study loan repayment. The law does not reduce the levy for a '
  + 'non-resident day on which their spouse or dependent child was an Australian resident, so the levy may then be higher than returned. For 2027-28, whose surcharge and study '
  + 'loan thresholds are not yet published, it refuses a study loan repayment and, for a resident, any day without hospital cover.';
const INCOME_TAX_RESIDENCY = choice(['resident', 'foreign', 'working-holiday', 'part-year'], 'Residency for tax purposes: '
  + 'resident (Australian resident all year), foreign (foreign resident all year), working-holiday (working holiday maker, '
  + 'visa 417 or 462) or part-year (Australian resident for part of 2024-25 to 2026-27, with partYear).');
const TAKE_HOME_DESCRIPTION = 'Take-home pay in AUD from one salary for a full income year: the year\'s income tax, offsets, Medicare '
  + 'levy, any Medicare levy surcharge and study loan repayment, after salary sacrificed to super and, from 2026-27, '
  + 'the standard deduction, spread over a year, month, fortnight and week. Without datedPay, employer super is an annual estimate. '
  + 'Supply datedPay for a quarterly calculation through 2025-26 or a payday calculation from 2026-27. Dated gross '
  + 'salary must reconcile to the salary for the year and super must be paid on top. Tax and PAYG still use the salary and sacrifice '
  + 'inputs. A weekly, fortnightly or monthly salary is 52, 26 or 12 pays a year; a 53rd weekly or 27th fortnightly pay is not '
  + 'computed by this annualisation. The surcharge is a single '
  + 'person\'s with no dependants, and the study loan repayment assumes the debt is at least the repayment. For a '
  + 'weekly, fortnightly or monthly pay of a resident (scale 2, tax-free threshold claimed) or a foreign resident '
  + '(scale 3) it also gives the PAYG withheld each pay under the year\'s Schedules 1 and 8 and the refund or amount '
  + 'owing over the year; for a working holiday maker it gives none. With payslipWithheld it compares one payslip\'s tax '
  + 'withheld with the schedules for a weekly, fortnightly or monthly pay (refused for an annual salary or a working holiday maker). '
  + 'For 2025-26 every pay takes the study loan '
  + 'component from 24 September 2025, and so do the year\'s withholding and the refund or amount owing; the component '
  + 'before that date is given beside it and not mixed in. '
  + 'It names, but does not work, concessional contributions above the cap and Division 293 taxable '
  + 'contributions. With otherSchedule it also gives, for 2024-25 to 2026-27, the amount to withhold from one payment under '
  + 'another schedule (daily and casual, Schedule 2, 3, 4, 6, 9, 10, 14 or 15, or no ABN quoted): the amounts and rates the '
  + 'australian-accounting command gives, with incomeYear as its year; inputs a schedule does not take are refused. '
  + `Sources on ${INDIVIDUAL}take-home-pay/.`;

/** What each amount and yes or no input of otherSchedule is, and the schedules that take it. */
const SCHEDULE_LABELS = new Map([
  ['earnings', 'The day’s earnings for daily or casual pay, one performance’s for Schedule 3, and the pay period’s for Schedules 2, 9 and 14'],
  ['payment', 'The whole payment for Schedules 4 and 10 and for no ABN quoted, and the pay period’s for Schedules 6 and 15'],
  ['gst_included', 'GST included in the payment, for Schedule 10 and for no ABN quoted'],
  ['supply_total_excluding_gst', 'All payments for the supply, excluding GST, for no ABN quoted'],
  ['additional_amount', 'Additional amount to withhold each pay, for Schedule 14'],
  ['deductible_amount', 'Deductible amount of the annuity for the income year, for Schedule 6'],
  ['payments_before', 'Payments to the working holiday maker earlier in the income year, for Schedule 15'],
  ['tax_offsets', 'Tax offsets claimed on the payee’s Withholding declaration for the year; optional, for Schedules 3, 6 and 14 and for daily or casual pay'],
  ['tfn_quoted', 'The payee has given a tax file number, for Schedules 2, 3, 4 and 15 and for daily or casual pay.'],
  ['foreign_resident', 'The payee is a foreign resident, for Schedules 2, 3 and 4 and for daily or casual pay, and with scale 4 only for Schedules 6 and 14.'],
  ['tax_free_threshold_claimed', 'The payee has claimed the tax-free threshold from the payer, for Schedules 2 and 3 and for daily or casual pay.'],
  ['working_holiday_maker', 'The payee is a working holiday maker, which is refused, for Schedules 2, 3 and 4 and for daily or casual pay.'],
  ['labour_mobility_scheme', 'The worker is under the Pacific Australia Labour Mobility scheme, which is refused, for Schedule 2.'],
  ['agreement_in_force', 'The voluntary agreement is in force, for Schedule 10; false is refused.'],
  ['abn_quoted', 'The payee quotes an ABN in force, for Schedule 10; false is refused.'],
  ['agreement_applies_instalment_rate', 'The agreement says the Commissioner’s instalment rate applies even below 20%, for Schedule 10.'],
  ['employer_registered', 'The payer is registered with the ATO as an employer of working holiday makers, for Schedule 15.'],
  ['extra_pay_withholding', 'Add the additional amount for 53 weekly or 27 fortnightly pays; optional, for Schedules 6 and 14.'],
  ['study_loan', 'The payee has a study or training loan; optional, for Schedule 9.'],
]);
const SCHEDULE_FLAGS = ['tfn_quoted', 'foreign_resident', 'tax_free_threshold_claimed', 'working_holiday_maker', 'labour_mobility_scheme',
  'agreement_in_force', 'abn_quoted', 'agreement_applies_instalment_rate', 'employer_registered', 'extra_pay_withholding', 'study_loan'];
const SCHEDULE_AMOUNTS = ['earnings', 'payment', 'gst_included', 'supply_total_excluding_gst', 'additional_amount', 'deductible_amount',
  'payments_before', 'tax_offsets'];
/** The take-home pay tool's otherSchedule: an australian-accounting withholding command and its inputs. @param {string[]} commands */
const otherScheduleSchema = (commands) => record({
  command: choice(commands, 'The schedule, by its australian-accounting command: horticulture-shearing-withholding is Schedule 2, entertainer-withholding 3, '
    + 'return-to-work-withholding 4, annuity-withholding 6, seniors-pensioners-withholding 9, voluntary-agreement-withholding 10, '
    + 'upward-variation-withholding 14 and working-holiday-maker-withholding 15; daily-casual-withholding is daily or casual pay and '
    + 'no-abn-withholding a supplier who quoted no ABN.'),
  ...Object.fromEntries(SCHEDULE_AMOUNTS.map((k) => [k, text('amount', `${SCHEDULE_LABELS.get(k)}, in AUD with at most 2 decimal places.`)])),
  ...Object.fromEntries(SCHEDULE_FLAGS.map((k) => [k, { type: 'boolean', description: SCHEDULE_LABELS.get(k) }])),
  instalment_rate: text('percent', 'The payee’s Commissioner’s instalment rate in per cent, for Schedule 10.'),
  pay_period: choice(['weekly', 'fortnightly', 'monthly', 'quarterly'], 'The pay period, for Schedules 6, 9, 14 and 15; quarterly for Schedules 6 and 14 only.'),
  scale: whole(1, 6, 'The Schedule 1 scale for Schedules 6 and 14; 4 is no TFN, with foreign_resident.'),
  instalments: whole(1, 366, 'Annuity instalments in the income year, for Schedule 6.'),
  performances_per_week: whole(1, 1000, 'Performances in the week, for Schedule 3.'),
  performances_per_day: whole(1, 1000, 'Performances on the day paid for, for Schedule 3.'),
  medicare_adjustment_children: whole(0, 30, 'Dependent children for a Medicare levy adjustment; optional, for Schedules 6 and 14 on scales 2 and 6.'),
  status: choice(['single', 'illness_separated', 'couple'], 'The payee’s status, for Schedule 9.'),
  medicare_levy_exemption: choice(['none', 'full', 'half'], 'A Medicare levy exemption claimed, for Schedule 9.'),
  pay_date: text('date', 'The pay date in YYYY-MM-DD form, for Schedule 9 with a study loan in 2025-26.'),
}, ['command']);

const BONUS_WITHHOLDING_DESCRIPTION = 'PAYG withholding in AUD from one 2026-27 weekly, fortnightly or monthly pay that includes a '
  + 'back payment, commission, bonus or similar payment, by the methods of the ATO\'s Schedule 5 for payments made from '
  + '1 July 2026, on scale 2 (resident claiming the tax-free threshold) or scale 3 (foreign resident), with the Schedule 8 '
  + 'study loan component when the payee has one. Method A spreads the payment over the pays in a year, or fewer for a '
  + 'commission or bonus for a defined period under 12 months, and limits it to 47%. Method B works a back payment for earlier pays this year '
  + 'by B(i), each pay with the same earnings, back payment and earlier withholding, and any other payment by B(ii) on '
  + 'the average earnings to date, limited to 47%. Method A also gives the tax and study loan repayment the payment adds '
  + 'to a year of this pay. It does not compute scales 1, 5 or 6, a payee without a tax file number, a working holiday '
  + `maker, a withholding variation, or years before 2026-27. Sources on ${INDIVIDUAL}bonus-withholding/.`;

const SALARY_PACKAGING_DESCRIPTION = 'Salary packaging in AUD for one employee of an FBT-exempt employer for one year: a public '
  + 'benevolent institution or health promotion charity ($30,000 cap) or a public or not-for-profit hospital or public '
  + 'ambulance service ($17,000 cap), FBTAA s 57A. Type 1 benefits are grossed up by (47% + 10%) / ((1 - 47%) x '
  + '(1 + 10%) x 47%) and Type 2 by 1 / (1 - 47%) (s 5B(1F) and (1G), not the rounded 2.0802 and 1.8868), each to the '
  + 'dollar, and added; FBT is 47% of the part above the cap after up to $5,000 more of salary packaged meal entertainment '
  + '(s 5B(1E)). The reportable fringe benefits amount is the taxable value over $2,000 times 1 / 0.53, cents dropped '
  + '(s 135Q). Tax, the Medicare levy and surcharge and any study loan repayment are worked with and without the '
  + 'packaging, the salary as the only income. It does not compute rebatable or ordinary employers, car parking, '
  + `package fees, other income or a spouse. Sources on ${INDIVIDUAL}salary-packaging/.`;
const NOVATED_LEASE_DESCRIPTION = 'A novated car lease in AUD for one year against paying the same costs from after-tax pay. '
  + 'The electric car exemption (FBTAA s 8A) applies to a battery electric or hydrogen fuel cell car first held and used '
  + 'on or after 1 July 2022, for a current employee, if no luxury car tax became payable before the benefit on a supply '
  + 'or importation. This calculator needs the same treatment for every benefit in the year. A plug-in hybrid qualifies from 1 April 2025 '
  + 'only under an earlier unchanged commitment. An exempt car '
  + 'is packaged wholly from pre-tax salary and its statutory formula value is reportable; otherwise the employee '
  + 'contribution method pays the taxable value after tax, ten elevenths of it towards the costs. Costs with GST are '
  + 'taken less the employer\'s GST credit. It does not compute lease payments, the residual, the operating cost method '
  + `or other income. Sources on ${INDIVIDUAL}novated-lease/.`;

/** The WebMCP descriptor for the income tax estimate.
 * @param {typeof import('./tax-estimate.mjs').taxEstimate} taxEstimate @param {string[]} incomeYears */
export function incomeTaxTool(taxEstimate, incomeYears) {
  return tool({
    name: 'estimate_income_tax',
    title: 'Income tax and refund estimate',
    description: INCOME_TAX_DESCRIPTION,
    inputSchema: record({
      incomeYear: choice(incomeYears, `Income year, ${incomeYears.at(-1)} to ${incomeYears[0]}.`),
      residency: INCOME_TAX_RESIDENCY,
      taxableIncome: whole(0, 1e9, 'Taxable income in whole AUD.'),
      netLabourIncome: whole(-1e9, 1e9, 'Required for residency resident from 2027-28 only: net labour income in whole AUD, '
        + 'salary, wages, sole trader business income, personal services income, employee share scheme discounts and labour '
        + 'hire payments, less the deductions that relate to them (ITAA 1997 s 61-155(2)), for the working Australians tax offset.'),
      partYear: { ...record({
        monthsResident: whole(1, 12, 'Months of the income year in which the person was a resident on at least 1 day.'),
        nonResidentDays: whole(0, 365, 'Days in the income year the person was not a resident.'),
        eligiblePensioner: { type: 'boolean', description: 'true when the person was an eligible pensioner for the year '
          + '(Income Tax Rates Act 1986 s 16), who keeps the full $18,200 threshold.' },
      }, ['monthsResident', 'nonResidentDays', 'eligiblePensioner']), description: 'Required with residency part-year only.' },
      reportableFringeBenefits: dollarsOnly('Reportable fringe benefits total.'),
      reportableSuperContributions: dollarsOnly('Reportable super contributions, including salary sacrificed to super.'),
      totalNetInvestmentLoss: dollarsOnly('Total net investment loss.'),
      exemptForeignEmploymentIncome: dollarsOnly('Exempt foreign employment income, which counts only for the study loan.'),
      studyLoan: { type: 'boolean', description: 'true when the person has a HELP or other study or training loan.' },
      daysWithoutHospitalCover: whole(0, 366, 'Days in the year without private patient hospital cover; 0 when omitted.'),
      spouseIncome: whole(0, 1e9, 'A spouse all year: their income for surcharge purposes in whole AUD. Omit with no spouse.'),
      spouseTaxableIncome: whole(0, 1e9, 'Required with spouseIncome for a resident or part-year resident: the spouse\'s taxable '
        + 'income in whole AUD, for the Medicare levy family reduction.'),
      dependentChildren: whole(0, 20, 'Dependent children; 0 when omitted.'),
      soleCare: { type: 'boolean', description: 'Required for a resident or part-year resident with dependentChildren and no spouse: '
        + 'true when the person had sole care of any of them, and no spouse at any time in the year.' },
      familyTaxBenefitChildren: whole(0, 20, 'Required with soleCare true: the dependent children for whom Family Tax Benefit was '
        + 'payable to the person for any part of the year.'),
      seniorsOffset: { ...record({
        status: choice(['single', 'couple', 'illness_separated'], 'single: no spouse at any time in the year. With spouseIncome: couple, '
          + 'or illness_separated when at any time in the year the couple had to live apart because of illness.'),
        section57aFringeBenefits: whole(0, 1e9, 'Required with reportableFringeBenefits above 0: how much of them came from an employer '
          + 'exempt from fringe benefits tax under FBTAA s 57A, in whole AUD, of which 53% counts.'),
        spouseRebateIncome: whole(0, 1e9, 'Required with a spouse: the spouse\'s rebate income in whole AUD (ITAA 1936 s 6(1)), at least their taxable income.'),
        spouseEligible: { type: 'boolean', description: 'Required with a spouse: true when the spouse also meets the pension condition.' },
        spouseExemptPensionIncome: whole(0, 1e9, 'Required with spouseEligible true: the exempt amount, in whole AUD, of the spouse\'s disability support pension, '
          + 'youth disability supplement, carer payment, invalidity service pension or partner service pension. Other exempt payments do not count; 0 for none.'),
      }, ['status']), description: 'Give only for a person who meets the pension condition of the seniors and pensioners tax offset '
        + '(ITAA 1936 s 160AAAA(2)); the income test is worked out.' },
      includesCapitalGain: { type: 'boolean', description: 'Required for 2027-28 unless residency is "foreign": whether taxableIncome includes a capital gain. true refuses, as the minimum tax of ITAA 1997 Division 119 is not worked out.' },
      taxWithheld: text('amount', 'Tax withheld over the year in AUD with at most 2 decimal places; "0" when omitted.'),
    }, ['incomeYear', 'residency', 'taxableIncome']),
    run({ incomeYear, residency, taxableIncome, reportableFringeBenefits = 0, reportableSuperContributions = 0,
      totalNetInvestmentLoss = 0, exemptForeignEmploymentIncome = 0, studyLoan = false, daysWithoutHospitalCover = 0,
      spouseIncome, spouseTaxableIncome, dependentChildren = 0, soleCare, familyTaxBenefitChildren, taxWithheld = '0', partYear,
      netLabourIncome, seniorsOffset, includesCapitalGain }) {
      if (incomeYear === '2027-28' && residency !== 'foreign' && includesCapitalGain === undefined) throw new Error('Give includesCapitalGain for 2027-28: a minimum tax can apply to a capital gain.');
      if ((residency === 'part-year') !== (partYear !== undefined)) throw new Error('Give partYear with residency part-year only.');
      if (spouseTaxableIncome !== undefined && spouseIncome === undefined) throw new Error('Give spouseIncome with spouseTaxableIncome.');
      if ((soleCare === true) !== (familyTaxBenefitChildren !== undefined)) {
        throw new Error('Give familyTaxBenefitChildren with soleCare true only.');
      }
      if (soleCare === true && dependentChildren === 0) throw new Error('Give dependentChildren of 1 or more with soleCare true.');
      const whenGiven = (/** @type {number | undefined} */ amount) => (amount === undefined ? undefined : String(amount));
      if (seniorsOffset?.status === 'single' && (seniorsOffset.spouseRebateIncome !== undefined || seniorsOffset.spouseEligible !== undefined
        || seniorsOffset.spouseExemptPensionIncome !== undefined)) {
        throw new Error('Leave out the spouse’s details in seniorsOffset with status single.');
      }
      if (seniorsOffset?.spouseExemptPensionIncome !== undefined && seniorsOffset.spouseEligible !== true) {
        throw new Error('Give spouseExemptPensionIncome with spouseEligible true only.');
      }
      const r = taxEstimate({ year: incomeYear, residency, taxable: String(taxableIncome),
        fringe: String(reportableFringeBenefits), super: String(reportableSuperContributions),
        losses: String(totalNetInvestmentLoss), foreign: String(exemptForeignEmploymentIncome), studyLoan,
        uncoveredDays: String(daysWithoutHospitalCover), spouse: spouseIncome === undefined ? null : String(spouseIncome),
        spouseTaxable: spouseTaxableIncome === undefined ? undefined : String(spouseTaxableIncome),
        soleCare: soleCare === false ? null : soleCare && String(familyTaxBenefitChildren),
        children: String(dependentChildren), withheld: taxWithheld, partYear: partYear && { months: partYear.monthsResident,
          nonResidentDays: partYear.nonResidentDays, eligiblePensioner: partYear.eligiblePensioner },
        netLabour: netLabourIncome === undefined ? undefined : String(netLabourIncome), capitalGain: includesCapitalGain,
        seniors: seniorsOffset && { status: seniorsOffset.status, fringe57a: whenGiven(seniorsOffset.section57aFringeBenefits),
          spouseRebate: whenGiven(seniorsOffset.spouseRebateIncome), spouseEligible: seniorsOffset.spouseEligible,
          spouseExemptPension: whenGiven(seniorsOffset.spouseExemptPensionIncome) } });
      return {
        ...(partYear ? { taxFreeThreshold: dollars(Number(r.threshold)) } : {}),
        taxOnTaxableIncome: dollars(r.tax), ...(r.wato === undefined ? {} : { workingAustraliansTaxOffset: dollars(r.wato) }),
        ...(r.seniors === undefined ? {} : { seniorsAndPensionersTaxOffset: dollars(r.seniors) }),
        lowIncomeTaxOffset: dollars(r.offset), lowAndMiddleIncomeTaxOffset: dollars(r.lmito),
        medicareLevy: dollars(r.medicare),
        ...(r.familyReduction ? { medicareLevyFamilyReduction: { familyTaxableIncome: dollars(r.familyReduction.income),
          familyThreshold: dollars(r.familyReduction.threshold), levyWithoutIt: dollars(r.familyReduction.before) } } : {}),
        medicareLevySurcharge: dollars(r.surcharge), studyLoanRepayment: dollars(r.studyLoan),
        total: dollars(r.assessed), taxWithheld: dollars(r.withheld), ...settled(r.refund), currency: 'AUD',
        source: `${INDIVIDUAL}income-tax/`,
      };
    },
  });
}

/** The WebMCP descriptor for the take-home pay calculator.
 * @param {typeof import('./take-home-pay.mjs').takeHomePay} takeHomePay @param {string[]} payYears
 * @param {typeof import('./withholding-schedules.mjs').withholdingSchedule} withholdingSchedule @param {string[]} commands */
export function takeHomePayTool(takeHomePay, payYears, withholdingSchedule, commands) {
  return tool({
    name: 'calculate_take_home_pay',
    title: 'Take-home pay calculator',
    description: TAKE_HOME_DESCRIPTION,
    inputSchema: record({
      incomeYear: choice(payYears, `Income year, ${payYears.at(-1)} to ${payYears[0]}.`),
      residency: RESIDENCY,
      salary: text('amount', 'Salary for each pay period in AUD with at most 2 decimal places.'),
      payPeriod: choice(['year', 'month', 'fortnight', 'week'], 'The period the salary and sacrifice are for; "year" when omitted.'),
      includesSuper: { type: 'boolean', description: 'true when the salary is a package including super guarantee; false when omitted.' },
      salarySacrifice: text('amount', 'Salary sacrificed to super each pay period in AUD; "0" when omitted.'),
      studyLoan: { type: 'boolean', description: 'true when the person has a HELP or other study or training loan.' },
      privateHospitalCover: { type: 'boolean', description: 'false when the person had no private patient hospital cover all year; true when omitted.' },
      payslipWithheld: text('amount', 'Optional tax withheld on a payslip for one pay in AUD with at most 2 decimal places, to compare with the schedules for a weekly, fortnightly or monthly pay.'),
      datedPay: { type: 'array', maxItems: 1000, description: 'Optional payments from one employer in the selected income year. '
        + 'Gross salary must total the salary for the year and exclude employer super.',
      items: record({
        payday: text('date', 'Actual payday in YYYY-MM-DD form.'),
        grossSalary: text('amount', 'Gross salary on this payment before salary sacrifice, excluding employer super.'),
        superEarnings: text('amount', 'Ordinary time earnings through 2025-26 or qualifying earnings from 2026-27, in AUD.'),
      }, ['payday', 'grossSalary', 'superEarnings']) },
      otherSchedule: otherScheduleSchema(commands),
    }, ['incomeYear', 'residency', 'salary']),
    run({ incomeYear, residency, salary, payPeriod = 'year', includesSuper = false, salarySacrifice = '0', studyLoan = false,
      privateHospitalCover = true, payslipWithheld, datedPay, otherSchedule }) {
      if (payslipWithheld !== undefined && (payPeriod === 'year' || residency === 'working-holiday')) {
        throw new Error('payslipWithheld applies only to a weekly, fortnightly or monthly salary for a resident or foreign resident.');
      }
      const { command, ...scheduleInput } = otherSchedule ?? {};
      const other = otherSchedule ? withholdingSchedule(command, { ...scheduleInput, year: incomeYear, scope_confirmed: true }) : null;
      const r = takeHomePay({ year: incomeYear, residency, salary, period: payPeriod, includesSuper,
        sacrifice: salarySacrifice, studyLoan, hospitalCover: privateHospitalCover, datedPay, payslipWithheld });
      const cents = (/** @type {number} */ value) => Math.round(value * 100);
      return {
        salaryForYear: dollars(r.salary), salarySacrificed: dollars(r.sacrifice), superGuarantee: dollars(r.superGuarantee),
        ...(datedPay ? { superGuaranteeBasis: incomeYear < '2026-27' ? 'dated-quarterly-earnings' : 'dated-payday-earnings' } : {}),
        standardDeduction: dollars(r.deduction), taxableIncome: dollars(r.taxable),
        incomeTaxLessOffsets: dollars((cents(r.tax) - cents(r.offset) - cents(r.lmito)) / 100), medicareLevy: dollars(r.medicare),
        medicareLevySurcharge: dollars(r.surcharge), studyLoanRepayment: dollars(r.studyLoan), takeHomeYear: dollars(r.net),
        takeHomeMonth: dollars(r.monthly), takeHomeFortnight: dollars(r.fortnightly), takeHomeWeek: dollars(r.weekly),
        concessionalOverCap: dollars(r.overCap), division293TaxableContributions: dollars(r.division293),
        paygWithholding: r.withheld ? { eachPay: dollars(r.withheld.total), studyLoanComponent: dollars(r.withheld.studyLoan),
          studyLoanComponentBefore24September2025: r.withheld.earlierStudyLoan === null ? null
            : dollars(r.withheld.earlierStudyLoan),
          year: dollars(r.withheld.year), ...settled(r.withheld.refund),
          ...(r.withheld.payslipDifference !== undefined ? {
            payslipWithheld: dollars(r.withheld.payslipWithheld),
            payslipDifference: dollars(r.withheld.payslipDifference),
          } : {}) } : null,
        ...(other ? { otherSchedule: { command, ...other } } : {}),
        currency: 'AUD', source: `${INDIVIDUAL}take-home-pay/`,
      };
    },
  });
}

/** The WebMCP descriptor for the salary packaging calculator.
 * @param {typeof import('./salary-packaging.mjs').salaryPackaging} salaryPackaging @param {string[]} packagingYears */
export function salaryPackagingTool(salaryPackaging, packagingYears) {
  return tool({
    name: 'calculate_salary_packaging',
    title: 'Salary packaging calculator',
    description: SALARY_PACKAGING_DESCRIPTION,
    inputSchema: record({
      incomeYear: choice(packagingYears, `Income year, ${packagingYears.at(-1)} to ${packagingYears[0]}.`),
      residency: choice(['resident', 'foreign'], 'Residency for tax purposes all year.'),
      employer: choice(['charity', 'hospital'], 'charity: public benevolent institution or health promotion charity; '
        + 'hospital: public or not-for-profit hospital, or public ambulance service for an employee predominantly in or '
        + 'supporting its ambulance services.'),
      salary: whole(0, 1e9, 'Salary for the year before packaging, without super, in whole AUD.'),
      typeTwoBenefits: text('amount', 'Benefits the employer gets no GST credit for, at taxable value in AUD; "0" when omitted.'),
      typeOneBenefits: text('amount', 'Benefits the employer claims a GST credit for, at taxable value in AUD; "0" when omitted.'),
      mealEntertainment: text('amount', 'Salary packaged meal entertainment and venue hire in AUD; "0" when omitted.'),
      mealEntertainmentTypeOne: { type: 'boolean', description: 'true when the employer claims GST credits on it; true when omitted.' },
      studyLoan: { type: 'boolean', description: 'true when the person has a HELP or other study or training loan.' },
      privateHospitalCover: { type: 'boolean', description: 'false when the person had no private patient hospital cover all year; true when omitted.' },
    }, ['incomeYear', 'residency', 'employer', 'salary']),
    run({ incomeYear, residency, employer, salary, typeTwoBenefits = '0', typeOneBenefits = '0', mealEntertainment = '0',
      mealEntertainmentTypeOne = true, studyLoan = false, privateHospitalCover = true }) {
      const r = salaryPackaging({ year: incomeYear, residency, employer, salary: String(salary), typeTwo: typeTwoBenefits,
        typeOne: typeOneBenefits, meals: mealEntertainment, mealsTypeOne: mealEntertainmentTypeOne, studyLoan,
        hospitalCover: privateHospitalCover });
      return {
        packaged: dollars(r.packaged), grossedUp: dollars(r.grossed), cap: dollars(r.cap), mealEntertainmentAllowed: dollars(r.mealAllowance),
        liableToFbt: dollars(r.excess), fbt: dollars(r.fbt), reportableFringeBenefits: dollars(r.reportable),
        owedWithout: dollars(r.owedBefore), owedWith: dollars(r.owedAfter), taxSaved: dollars(r.saved), gainAfterFbt: dollars(r.gain),
        roomUnderCapTypeTwo: dollars(r.roomTypeTwo), currency: 'AUD', source: `${INDIVIDUAL}salary-packaging/`,
      };
    },
  });
}

/** The WebMCP descriptor for the novated lease calculator.
 * @param {typeof import('./novated-lease.mjs').novatedLease} novatedLease @param {string[]} novatedYears */
export function novatedLeaseTool(novatedLease, novatedYears) {
  return tool({
    name: 'calculate_novated_lease',
    title: 'Novated lease calculator',
    description: NOVATED_LEASE_DESCRIPTION,
    inputSchema: record({
      incomeYear: choice(novatedYears, `Income year, ${novatedYears.at(-1)} to ${novatedYears[0]}.`),
      residency: choice(['resident', 'foreign'], 'Residency for tax purposes all year.'),
      salary: whole(0, 1e9, 'Salary for the year before the lease, without super, in whole AUD.'),
      car: choice(['bev', 'fcev', 'phev', 'other'], 'bev: battery electric; fcev: hydrogen fuel cell; phev: plug-in hybrid; other.'),
      firstHeldAndUsed: text('date', 'YYYY-MM-DD when the car was first both held and used, including availability for use by anyone.'),
      phevCommitment: { type: 'boolean', description: 'Plug-in hybrid: true when its private use or availability was exempt before 1 April 2025 under a commitment still unchanged; false when omitted.' },
      firstSaleYear: choice(['2026-27', '2025-26', '2024-25', '2023-24', '2022-23', '2021-22'], 'Financial year of the car\'s first retail sale.'),
      costPrice: text('amount', 'Cost price with GST and dealer-fitted options, without registration and stamp duty, in AUD.'),
      luxuryCarTaxOnOtherSupply: { type: 'boolean', description: 'true when luxury car tax became payable on a supply '
        + 'other than the first retail sale (a sale, lease or hire) or on an importation; '
        + 'false when omitted.' },
      luxuryCarTaxTiming: choice(['before-all', 'after-all', 'mixed-or-unknown'],
        'If luxury car tax became payable, when it first did so relative to the benefits counted in the FBT year. '
        + 'Required when the sale year and the other supply facts leave the timing unresolved. Mixed or unknown timing then prevents an estimate.'),
      heldOverFourYears: { type: 'boolean', description: 'true when the lessor held the car more than 4 years before the FBT year; false when omitted.' },
      daysAvailable: whole(0, 366, 'Days in the FBT year ending 31 March when the car was used or available for private use by the employee or an associate, including deemed availability when it was garaged at or near either home.'),
      costsWithGst: text('amount', 'Yearly lease payments and running costs that include GST, in AUD.'),
      costsWithoutGst: text('amount', 'Yearly costs without GST, such as registration, in AUD; "0" when omitted.'),
      studyLoan: { type: 'boolean', description: 'true when the person has a HELP or other study or training loan.' },
      privateHospitalCover: { type: 'boolean', description: 'false when the person had no private patient hospital cover all year; true when omitted.' },
    }, ['incomeYear', 'residency', 'salary', 'car', 'firstHeldAndUsed', 'firstSaleYear', 'costPrice', 'daysAvailable',
      'costsWithGst']),
    run({ incomeYear, residency, salary, car, firstHeldAndUsed, phevCommitment = false, firstSaleYear, costPrice,
      luxuryCarTaxOnOtherSupply = false, luxuryCarTaxTiming, heldOverFourYears = false, daysAvailable, costsWithGst,
      costsWithoutGst = '0', studyLoan = false, privateHospitalCover = true }) {
      const r = novatedLease({ year: incomeYear, residency, salary: String(salary), studyLoan, hospitalCover: privateHospitalCover,
        kind: car, firstUsed: firstHeldAndUsed, commitment: phevCommitment, saleYear: firstSaleYear,
        price: costPrice, otherSupply: luxuryCarTaxOnOtherSupply, lctTiming: luxuryCarTaxTiming, reduced: heldOverFourYears,
        days: String(daysAvailable),
        gstCosts: costsWithGst, otherCosts: costsWithoutGst });
      const way = (/** @type {{preTax: number, postTax: number, reportable: number, owed: number, saving: number} | null} */ c) => (c
        ? { preTax: dollars(c.preTax), postTax: dollars(c.postTax), reportableFringeBenefits: dollars(c.reportable), owed: dollars(c.owed),
          saving: dollars(c.saving) } : null);
      return {
        exempt: r.exempt, reasonNotExempt: r.reason, statutoryValue: dollars(r.taxableValue), luxuryCarTaxThreshold: dollars(r.threshold),
        costs: dollars(r.costs), costsLessGstCredits: dollars(r.netCosts), owedPayingAfterTax: dollars(r.owedWithout),
        exemptCase: way(r.exemptCase), employeeContributionMethod: way(r.contribution), currency: 'AUD',
        source: `${INDIVIDUAL}novated-lease/`,
      };
    },
  });
}

/** The WebMCP descriptor for the bonus and back payment withholding calculator.
 * @param {typeof import('./bonus-withholding.mjs').bonusWithholding} bonusWithholding */
export function bonusWithholdingTool(bonusWithholding) {
  return tool({
    name: 'calculate_bonus_withholding',
    title: 'Bonus withholding calculator',
    description: BONUS_WITHHOLDING_DESCRIPTION,
    inputSchema: record({
      payPeriod: choice(['week', 'fortnight', 'month'], 'How often the payee is paid.'),
      residency: choice(['resident', 'foreign'], 'resident: an Australian resident claiming the tax-free threshold (scale 2); '
        + 'foreign: a foreign resident (scale 3).'),
      studyLoan: { type: 'boolean', description: 'true when the payee has a HELP or other study or training loan; false when omitted.' },
      method: choice(['A', 'B'], 'Schedule 5 Method A, or Method B with B(i) and B(ii).'),
      earnings: text('amount', 'Gross earnings this pay without any additional payment, in AUD.'),
      additionalPayment: text('amount', 'The bonus, commission or other additional payment in AUD; under Method B, the part '
        + 'worked by B(ii). "0" when omitted.'),
      spreadOverPays: whole(2, 52, 'Method A: pays to spread the payment over: the pays in a year, or for a commission or bonus '
        + 'for a defined period under 12 months, the pays it covers; the pays in a year when omitted.'),
      backPayPays: whole(0, 52, 'Method B(i): earlier pays this year the back payment covers; 0 when omitted.'),
      backPayEach: text('amount', 'Method B(i): back payment for each of those pays in AUD; "0" when omitted.'),
      backPayPayEarnings: text('amount', 'Method B(i): earnings each of those pays had before it in AUD; "0" when omitted.'),
      backPayPayWithheld: text('amount', 'Method B(i): amount withheld from each of those pays in AUD; "0" when omitted.'),
      earningsToDate: text('amount', 'Method B(ii): normal earnings this year to date, with this pay and B(i) back payments '
        + 'made in earlier pays (not this pay’s), in AUD; "0" when omitted.'),
      paysToDate: whole(1, 53, 'Method B(ii): pays this year to date, with this pay; 1 when omitted.'),
      earlierAdditionalPayments: text('amount', 'Method B(ii): earlier additional payments this year worked by B(ii), in AUD; '
        + '"0" when omitted.'),
      earlierAdditionalWithheld: text('amount', 'Method B(ii): amount withheld from those payments, in AUD; "0" when omitted.'),
    }, ['payPeriod', 'residency', 'method', 'earnings']),
    run({ payPeriod, residency, studyLoan = false, method, earnings, additionalPayment = '0', spreadOverPays, backPayPays = 0,
      backPayEach = '0', backPayPayEarnings = '0', backPayPayWithheld = '0', earningsToDate = '0', paysToDate = 1,
      earlierAdditionalPayments = '0', earlierAdditionalWithheld = '0' }) {
      const spread = spreadOverPays ?? { week: 52, fortnight: 26, month: 12 }[/** @type {string} */ (payPeriod)]; // eslint-disable-line security/detect-object-injection -- a lookup in a fixed table of 3 pay periods
      const r = bonusWithholding({ period: payPeriod, residency, studyLoan, method, earnings, additional: additionalPayment,
        spread: String(spread), backPays: String(backPayPays), backEarnings: backPayPayEarnings, backEach: backPayEach,
        backWithheld: backPayPayWithheld, yearToDate: earningsToDate, paysToDate: String(paysToDate),
        earlierAdditional: earlierAdditionalPayments, earlierWithheld: earlierAdditionalWithheld });
      const parts = r.method === 'A' ? { withheldOnAdditionalPayment: dollars(r.onAdditional), limit: dollars(r.limit),
        beforeLimit: dollars(r.step7.total), taxAddedToYear: dollars(r.yearTax) }
        : { methodBi: r.methodBi ? dollars(r.methodBi.onBackPayment) : null,
          methodBii: r.methodBii ? dollars(r.methodBii.onAdditional) : null };
      return { method: r.method, withheldOnEarnings: dollars(r.onEarnings), ...parts, totalWithheld: dollars(r.total),
        currency: 'AUD', source: `${INDIVIDUAL}bonus-withholding/` };
    },
  });
}
