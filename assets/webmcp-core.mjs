// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { TOOL_KIT, checked } from './webmcp-kit.mjs';
import { incomeTaxTool, takeHomePayTool, salaryPackagingTool, novatedLeaseTool, bonusWithholdingTool } from './webmcp-individual-pay.mjs';
import {
  concessionalCatchUpTool, fhssTool, governmentSuperTool, lumpSumArrearsTool, studyLoanTool, workExpensesTool,
} from './webmcp-individual-more.mjs';
import { pensionMinimumTool, transferBalanceTool } from './webmcp-individual-retirement.mjs';
import { residencyDaysTool } from './webmcp-individual-residency.mjs';
import { lodgmentRequiredTool } from './webmcp-individual-lodgment.mjs';
import { dbIncomeCapTool } from './webmcp-individual-db-income-cap.mjs';
import { foreignPensionTool } from './webmcp-individual-foreign-pension.mjs';
import { scholarshipTool } from './webmcp-individual-scholarship.mjs';
import { crystallisationTool } from './webmcp-individual-crystallisation.mjs';
import { helpIndexationTool } from './webmcp-individual-help.mjs';
import { essDiscountTool } from './webmcp-individual-ess.mjs';

export { TOOL_KIT };
/** @typedef {import('./webmcp-kit.mjs').Schema} Schema */
/** @typedef {import('./webmcp-kit.mjs').ToolKit} ToolKit */

const { text, choice, whole, record, tool, dollars, dollarsOnly, centsText, INDIVIDUAL, INCOME_TEST_INPUTS } = TOOL_KIT;

/**
 * WebMCP descriptor for the depreciation rates page's decline in value calculator.
 * @param {Pick<typeof import('./depreciation-rates.mjs'), 'parseCents' | 'parseLife' | 'parseUse' | 'rates' | 'schedule'>} depreciation
 */
export function depreciationTools({ parseCents, parseLife, parseUse, rates, schedule }) {
  return {
    declineInValue: tool({
      name: 'calculate_decline_in_value',
      title: 'Depreciating asset decline in value calculator',
      description: 'Decline in value in AUD of one depreciating asset for each income year from the year it was first used '
        + 'or installed ready for use to the year asked for, by prime cost (section 40-75 ITAA 1997) or diminishing '
        + 'value (section 40-72, 200%), and the deduction for its taxable use, each rounded half up to the cent. '
        + 'Income years end on 30 June. It assumes the asset is held all of each later year with no second element '
        + 'of cost, and does not cover assets first held before 10 May 2006, pools or immediate write-offs.',
      inputSchema: record({
        cost: text('cost', 'Cost in AUD with at most 2 decimal places, for example "1500".'),
        effectiveLife: text('life', 'Effective life in years: whole years, a decimal or a fraction as the determination prints it, for example "10", "7.5" or "6 2/3".'),
        startDate: text('date', 'Day the asset was first used or installed ready for use, as YYYY-MM-DD, on or after 2006-05-10.'),
        incomeYearEnding: whole(2007, 2300, 'Last income year to work out, by the year in which it ends on 30 June, for example 2027 for 2026-27.'),
        method: choice(['prime-cost', 'diminishing-value'], 'prime-cost or diminishing-value.'),
        taxableUse: text('percent', 'Taxable use in per cent from 0 to 100 with at most 2 decimal places; "100" when omitted.'),
      }, ['cost', 'effectiveLife', 'startDate', 'incomeYearEnding', 'method']),
      run({ cost, effectiveLife, startDate, incomeYearEnding, method, taxableUse = '100' }) {
        const life = parseLife(effectiveLife);
        const lines = schedule({
          cost: parseCents(cost), life, start: startDate, yearEnd: incomeYearEnding, method, use: parseUse(taxableUse),
        });
        return {
          method, rate: method === 'prime-cost' ? rates(life).primeCost : rates(life).diminishingValue,
          years: lines.map((line) => ({
            incomeYear: `${line.yearEnd - 1}-${String(line.yearEnd % 100).padStart(2, '0')}`, daysHeld: line.days,
            openingValue: centsText(line.opening), declineInValue: centsText(line.decline), deduction: centsText(line.deduction),
            closingValue: centsText(line.closing),
          })),
          currency: 'AUD', source: 'https://duguid.com.au/tools/depreciation-rates/#deduction',
        };
      },
    }),
  };
}

const BONUS = record({
  amount: text('amount', 'Bonus or incentive amount paid in the month, in AUD.'),
  frequency: choice(['weekly', 'fortnightly', 'monthly', 'quarterly', 'halfYearly', 'annually'], 'How often the bonus is paid.'),
}, ['amount', 'frequency']);

const LEVY_MONEY = 'in AUD with at most 2 decimal places; "0" when omitted.';
const LEVY_MAIN_PAY = 'in AUD with at most 2 decimal places; the branch needs it, "0" where none was paid.';

const LOADING_OMITTED = 'false when omitted. Unless both this and the other loading answer are true, ordinaryPay is the figure used from January 2024.';

/** The levy tool's inputs: the page form's fields, by the same names. */
const LEVY_INPUTS = record({
  reportingMonth: text('month', 'Month the wages were paid, as YYYY-MM, from 2023-07.'),
  branch: choice(['baseRate', 'annual', 'casual'], 'How the employee is paid: baseRate (section 3B(1)), annual (an annual salary, section 3B(2)) or casual (section 3B(3)).'),
  baseRate: text('amount', `Base rate of pay for the month (baseRate branch), ${LEVY_MAIN_PAY}`),
  overtime: text('amount', `Overtime and penalty rates for the month (baseRate branch), ${LEVY_MONEY}`),
  allowances: text('amount', `Allowances for the month (baseRate branch), ${LEVY_MONEY}`),
  annualSalary: text('amount', `Annual salary paid for the month (annual branch), ${LEVY_MAIN_PAY}`),
  casualBasePay: text('amount', `Casual base rate pay for the month (casual branch), ${LEVY_MONEY}`),
  casualLoading: text('amount', `Casual loading for the month (casual branch), ${LEVY_MONEY}`),
  ordinaryPay: text('amount', `All-in ordinary rate pay for the month (casual branch), ${LEVY_MONEY}`),
  sacrificed: text('amount', `Salary sacrificed in the month, ${LEVY_MONEY}`),
  instrumentSpecifiesLoading: { type: 'boolean', description: 'Casual branch: an industrial instrument specifies a casual loading; ' + LOADING_OMITTED },
  loadingQuantifiable: { type: 'boolean', description: 'Casual branch: that loading can be quantified separately from the ordinary rate; ' + LOADING_OMITTED },
  bonuses: { type: 'array', maxItems: 20, items: BONUS, description: 'Bonuses and incentive payments in the month, with how often each is paid.' },
}, ['reportingMonth', 'branch']);

/** The pay inputs each branch reads, and computeEntry's 2 names for a casual's pay that are not the tool's. */
const LEVY_PAY = new Map([['baseRate', ['baseRate', 'overtime', 'allowances']], ['annual', ['annualSalary']],
  ['casual', ['casualBasePay', 'casualLoading', 'ordinaryPay']]]);
const CASUAL_PAY = new Map([['baseRatePay', 'casualBasePay'], ['ordinaryRatePay', 'ordinaryPay']]);
/** What to give where a section counts none of the pay entered. */
const LEVY_COUNTS = new Map([['s 3B(1)', 'baseRate'], ['s 3B(2)', 'annualSalary'], ['pre-2024', 'casualBasePay or ordinaryPay'],
  ['s 3B(3)(a)', 'casualBasePay and casualLoading'],
  ['s 3B(3)(b)', 'ordinaryPay, or set instrumentSpecifiesLoading and loadingQuantifiable to true where both are so']]);

/** The pay inputs above zero that the levy does not count, refused where it counts none of them, unless the branch's own
 * pay is given as nil and a salary sacrifice or bonus makes the wages. The baseRate and annual branches need their own pay stated.
 * @param {Record<string, any>} fields @param {{branch: string, eligibleWagesCents: number, ignored?: string[]}} result */
function uncountedPay(fields, { branch, eligibleWagesCents, ignored = [] }) {
  const read = /** @type {string[]} */ (LEVY_PAY.get(fields.branch));
  const left = ignored.map((name) => CASUAL_PAY.get(name) ?? name);
  const supplied = new Map(Object.entries(fields));
  const entered = [...LEVY_PAY.values()].flat().filter((name) => Number(supplied.get(name) ?? '0') > 0);
  const uncounted = entered.filter((name) => !read.includes(name) || left.includes(name));
  const otherWages = fields.branch !== 'casual' && supplied.has(read[0]) && eligibleWagesCents > 0;
  if (entered.length && uncounted.length === entered.length && !otherWages) {
    throw new Error(`The levy under ${branch === 'pre-2024' ? 'the casual method before 2024' : branch} counts none of the pay given in ${entered.join(' and ')}: `
      + `give ${LEVY_COUNTS.get(branch)}, or choose the branch that matches the pay.`);
  }
  if (fields.branch !== 'casual' && !supplied.has(read[0])) {
    throw new Error(`The ${fields.branch} branch needs ${read[0]}: give the pay for the month, "0" where none was paid.`);
  }
  return uncounted;
}

/**
 * WebMCP descriptor for the Coal LSL levy calculator.
 * @param {{computeEntry: (entry: Record<string, unknown>) => {branch: string, eligibleWagesCents: number,
 *   formulaA?: number, formulaB?: number, winner?: string, ignored?: string[]}, levyCents: (cents: number) => number}} levy
 */
export function levyTools({ computeEntry, levyCents }) {
  return {
    levy: tool({
      name: 'calculate_coal_lsl_levy',
      title: 'Coal LSL levy calculator',
      description: 'Eligible wages in AUD for one employee\'s month under section 3B of the Coal Mining Industry (Long '
        + 'Service Leave) Payroll Levy Collection Act 1992 and the 2.7% payroll levy on them, rounded half up to '
        + 'the cent at the last step. The 2.7% rate applies to wages paid from July 2023; earlier months are '
        + 'refused. Bonuses count only where paid at least monthly. It does not decide whether '
        + 'the employer or employee is in the coal mining industry.',
      inputSchema: LEVY_INPUTS,
      run({ bonuses = [], ...fields }) {
        const result = computeEntry({
          ...fields, bonuses: bonuses.map((/** @type {{amount: string, frequency: string}} */ b) => ({ ...b, amount: Number(b.amount) })),
          ...Object.fromEntries(['baseRate', 'overtime', 'allowances', 'annualSalary', 'casualBasePay', 'casualLoading',
            'ordinaryPay', 'sacrificed'].map((name) => [name, Number(fields[name] ?? '0')])), // eslint-disable-line security/detect-object-injection -- name is one of the fixed field names listed here
        });
        const ignored = uncountedPay(fields, result);
        // Formula B keeps quarter cents for the levy; shown, a figure is rounded half up to the cent as on the page.
        const cent = (/** @type {number} */ cents) => dollars(Math.round(cents) / 100);
        return {
          section: result.branch, reportingMonth: fields.reportingMonth,
          eligibleWages: cent(result.eligibleWagesCents), levy: dollars(levyCents(result.eligibleWagesCents) / 100),
          // computeEntry sets formulaA, formulaB and winner together, so Number() never sees undefined here.
          ...(result.winner ? { formulaA: cent(Number(result.formulaA)), formulaB: cent(Number(result.formulaB)), greaterOf: result.winner } : {}),
          ...(ignored.length ? { ignored } : {}),
          rate: '2.7%', currency: 'AUD', source: 'https://duguid.com.au/tools/coal-lsl-levy/',
        };
      },
    }),
  };
}

// Lambda is written as \u03bb in this file: the site's font checks treat a
// literal character in a page script as text that page can show.
/** A function name as people type it: no `oz.` prefix, no lambda, no case.
 * @param {unknown} name */
const functionKey = name => String(name).trim().replace(/^oz\./i, '').replace(/\u03bb/g, '').toLowerCase();

/**
 * WebMCP descriptor that looks up one Ozzit formula in the published function reference.
 * @param {() => Promise<{modules: Array<{module: string, functions: Array<Record<string, any>>}>}>} loadReference
 * @param {string} pageBase the module pages' path, ending in a slash
 */
export function ozzitTools(loadReference, pageBase = '/tools/ozzit/functions/') {
  const inputSchema = record({ name: { type: 'string', minLength: 1, maxLength: 80, description: 'Function name, for example "oz.Amortise\u03bb", "Amortise" or "GSTExtract".' } }, ['name']);
  return {
    lookup: {
      name: 'ozzit_function',
      title: 'Ozzit function reference',
      description: 'Look up one Ozzit Excel LAMBDA function by name and return its signature, parameters, notes '
        + 'and worked examples from the released workbook help. Reference only: it calculates nothing and does '
        + 'not decide an accounting treatment. General information only, not advice.',
      inputSchema,
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      /** @param {{name?: unknown}} [input] */
      async execute(input = {}) {
        const name = input?.name;
        if (typeof name !== 'string' || !name.trim()) throw new Error('name must be a function name.');
        checked(input, inputSchema, 'input');
        const key = functionKey(name);
        const reference = await loadReference();
        for (const { module, functions } of reference.modules) {
          const found = functions.find(f => functionKey(f.name) === key);
          if (!found) continue;
          const anchor = 'oz-' + key.replace(/[^a-z0-9]/g, '');
          return {
            name: found.name, module, signature: 'oz.' + found.signature, summary: found.summary,
            description: found.description, parameters: found.parameters, notes: found.notes,
            examples: found.examples, source: `https://duguid.com.au${pageBase}${module.toLowerCase()}/#${anchor}`,
          };
        }
        throw new Error(`No Ozzit function is named ${name.trim()}.`);
      },
    },
  };
}

const SOLE_TRADER_DESCRIPTION = 'What an Australian resident sole trader sets aside in AUD for a full income year: the income '
  + 'tax, Medicare levy, any Medicare levy surcharge and study loan repayment that the business profit adds to any wages, '
  + 'after the small business income tax offset (16% of the share of basic income tax liability on net small business '
  + 'income, at most $1,000), plus the GST on the business income less GST credits when registered, as a share of each '
  + 'invoice and an amount each quarter, month and week, each rounded half up to the cent. It assumes all sales are '
  + 'taxable supplies, the wages were withheld from as though they were the only income, a single person with no '
  + 'dependants, an adult, and a study loan debt at least the repayment; it refuses a business loss and GST credits '
  + `above the GST on income. Sources on ${INDIVIDUAL}sole-trader/.`;

/** @param {typeof import('./sole-trader.mjs').soleTraderSetAside} soleTraderSetAside @param {string[]} years */
const soleTraderTool = (soleTraderSetAside, years) => tool({
  name: 'calculate_sole_trader_set_aside',
  title: 'Sole trader tax set-aside calculator',
  description: SOLE_TRADER_DESCRIPTION,
  inputSchema: record({
    incomeYear: choice(years, `Income year, ${years.at(-1)} to ${years[0]}.`),
    businessIncome: text('amount', 'Business income for the year excluding GST, in AUD with at most 2 decimal places.'),
    businessExpenses: text('amount', 'Deductible business expenses for the year excluding GST, in AUD; "0" when omitted.'),
    wages: text('amount', 'Salary and wages from a job for the year before tax, in AUD; "0" when omitted.'),
    otherDeductions: text('amount', 'Tax agent fees and gifts claimed, in AUD; "0" when omitted.'),
    personalSuperContributions: text('amount', 'Personal super contributions claimed as a deduction, in AUD; they also '
      + 'count in study loan repayment income and income for surcharge purposes; "0" when omitted.'),
    smallBusinessOffset: { type: 'boolean', description: 'false when the business does not qualify for the small business '
      + 'income tax offset (aggregated turnover of $5 million or more, or personal services income outside a personal '
      + 'services business); true when omitted.' },
    studyLoan: { type: 'boolean', description: 'true when the person has a HELP or other study or training loan.' },
    privateHospitalCover: { type: 'boolean', description: 'false when the person had no private patient hospital cover all year; true when omitted.' },
    registeredForGst: { type: 'boolean', description: 'true when the business is registered for GST; false when omitted.' },
    gstCredits: text('amount', 'GST credits on business purchases for the year, in AUD; "0" when omitted.'),
    invoice: text('amount', 'One invoice as charged, GST included when registered, in AUD; "0" when omitted.'),
  }, ['incomeYear', 'businessIncome']),
  run({ incomeYear, businessIncome, businessExpenses = '0', wages = '0', otherDeductions = '0',
    personalSuperContributions = '0', smallBusinessOffset = true, studyLoan = false, privateHospitalCover = true,
    registeredForGst = false, gstCredits = '0', invoice = '0' }) {
    const r = soleTraderSetAside({ year: incomeYear, income: businessIncome, expenses: businessExpenses, wages,
      deductions: otherDeductions, super: personalSuperContributions, offset: smallBusinessOffset, studyLoan,
      hospitalCover: privateHospitalCover, gst: registeredForGst, credits: gstCredits, invoice });
    return {
      businessProfit: dollars(r.profit), taxableIncome: dollars(r.taxable), smallBusinessIncomeTaxOffset: dollars(r.smallBusinessOffset),
      totalTaxLeviesAndRepayment: dollars(r.total), onWagesAlone: dollars(r.wagesTax), businessTax: dollars(r.businessTax),
      gst: dollars(r.gst), setAsideYear: dollars(r.setAside), setAsideQuarter: dollars(r.quarterly),
      setAsideMonth: dollars(r.monthly), setAsideWeek: dollars(r.weekly), invoiceSharePercent: r.invoiceShare.toFixed(2),
      setAsideFromInvoice: dollars(r.invoice.setAside), currency: 'AUD', source: `${INDIVIDUAL}sole-trader/`,
    };
  },
});

const INCOME_TESTS_DESCRIPTION = 'The income measures that the tax return of one person resident in Australia all year feeds, '
  + 'for 2024-25 to 2026-27, in '
  + 'whole AUD: income for surcharge purposes (Medicare levy surcharge), Division 293 income, rebate income (seniors and '
  + 'pensioners tax offset), repayment income (study and training loans), adjusted taxable income (dependant offsets) and '
  + 'the super co-contribution’s total income, with the reportable fringe benefits total, the adjusted fringe benefits '
  + 'total (section 57A amounts times 0.53, rounded down), total net investment loss and reportable super contributions. '
  + 'Every amount is whole dollars and 0 when omitted. It works the measures only; it does not decide the offsets, '
  + 'surcharge, repayment or co-contribution, a part-year or foreign resident, or the Services Australia income tests. '
  + `Sources on ${INDIVIDUAL}income-tests/.`;

const SUPER_PROJECTION_DESCRIPTION = 'A projection in AUD of one accumulation super account from 2026-27 to a retirement '
  + 'age of 60 to 75, a whole year at a time: employer contributions at their rate of salary up to the $270,830 maximum '
  + 'contribution base, 15% contributions tax on them and on salary sacrifice, after-tax contributions, a steady return '
  + 'after investment fees and tax earned on the opening balance and half the year\'s net flows, dollar and percentage '
  + 'administration fees and insurance premiums less the fund\'s 15% deduction for them; salary, contributions, fees, '
  + 'premiums and the base grow at the wage growth rate after the first year. The present value divides the final balance '
  + 'by (1 + the discount rate) per year (ASIC Instrument 2022/603 s 4: 3.7% by default; retirement at 67 by default). '
  + 'Refuses 2026-27 contributions above the $32,500 concessional or $130,000 non-concessional cap. It does not compute '
  + 'retirement income, the age pension, the low income super tax offset, co-contributions or Division 293 tax. A model '
  + 'on stated assumptions, not a prediction or a recommendation. '
  + `Sources and the reasons for each default on ${INDIVIDUAL}super-projection/.`;

/**
 * The WebMCP descriptor for the super projection calculator.
 * @param {typeof import('./super-projection.mjs').superProjection} superProjection
 */
function superProjectionTool(superProjection) {
  return tool({
    name: 'project_super_balance',
    title: 'Super projection calculator',
    description: SUPER_PROJECTION_DESCRIPTION,
    inputSchema: record({
      age: whole(15, 74, 'Age now in whole years.'),
      retirementAge: whole(15, 75, 'Retirement age in whole years; 67 when omitted; an age under 60, the preservation age, is taken as 60.'),
      balance: text('amount', 'Super balance now in AUD.'),
      salary: whole(0, 1e9, 'Salary for 2026-27 before salary sacrifice, the qualifying earnings the super guarantee is paid on, in whole AUD.'),
      employerRate: text('percent', 'Employer contributions as a per cent of salary, up to 30; "12" (the super guarantee) when omitted.'),
      salarySacrifice: text('amount', 'Salary sacrifice and personal deductible contributions for 2026-27 in AUD; "0" when omitted.'),
      afterTaxContributions: text('amount', 'After-tax contributions for 2026-27 in AUD; "0" when omitted.'),
      returnRate: text('percent', 'Return a year after investment fees and tax on earnings, per cent up to 20; "6.1" when omitted.'),
      adminFee: text('amount', 'Dollar administration fee for 2026-27 in AUD; "59" when omitted.'),
      percentFee: text('percent', 'Administration fee as a per cent of the balance a year, up to 5; "0.11" when omitted.'),
      insurancePremiums: text('amount', 'Insurance premiums for 2026-27 in AUD; "599" when omitted.'),
      wageGrowth: text('percent', 'Wage growth a year, per cent up to 10; "3.7" when omitted.'),
      discountRate: text('percent', 'Present value rate a year, per cent up to 10; "3.7" (ASIC Instrument 2022/603) when omitted.'),
    }, ['age', 'balance', 'salary']),
    run({ age, retirementAge = 67, balance, salary, employerRate = '12', salarySacrifice = '0', afterTaxContributions = '0',
      returnRate = '6.1', adminFee = '59', percentFee = '0.11', insurancePremiums = '599', wageGrowth = '3.7',
      discountRate = '3.7' }) {
      const r = superProjection({ age: String(age), retire: String(retirementAge), balance, salary: String(salary),
        employer: employerRate, sacrifice: salarySacrifice, afterTax: afterTaxContributions, returnRate, percentFee, adminFee,
        insurance: insurancePremiums, growth: wageGrowth, discount: discountRate });
      return {
        yearsProjected: r.years, retirementAge: r.retire, employerContributionsFirstYear: dollars(r.employer),
        concessionalContributionsFirstYear: dollars(r.concessional), contributionsAfterTax: dollars(r.contributed),
        earnings: dollars(r.earnings), feesAndPremiumsAfterDeduction: dollars(r.fees), balanceAtRetirement: dollars(r.balance),
        presentValue: dollars(r.present), currency: 'AUD', source: `${INDIVIDUAL}super-projection/`,
      };
    },
  });
}

const DIVISION_293_DESCRIPTION = 'Division 293 tax in AUD for one individual and income year (ITAA 1997 Division 293), '
  + 'for contributions to accumulation interests only. Division 293 income is taxable income less any assessable first '
  + 'home super saver released amount, plus income on which family trust distribution tax was paid, the reportable '
  + 'fringe benefits total and total net investment loss, less a super lump sum taxed element at the zero rate. Low tax '
  + 'contributions are the concessional contributions less excess concessional contributions over the year\'s cap, '
  + 'raised by unused cap carried forward when the total super balance just before the year was under $500,000. For 2026-27, '
  + 'juneQuarterSuperPaidInJuly2026 is left out of that excess (IT(TP)A 1997 s 291-25) and still counts as a low tax contribution. '
  + 'Taxable contributions are the lesser of the low tax contributions and the amount by which they plus Division 293 '
  + 'income exceed $250,000; the tax is 15% of them. It does not compute defined benefit interests, constitutionally '
  + 'protected funds, Commonwealth judges\' pensions, contributions the Commissioner disregarded or reallocated, or '
  + `interest, deferral or release from super. Sources on ${INDIVIDUAL}division-293/.`;

/**
 * WebMCP descriptors for the 12 individual tax calculators wired through assets/individual-tax-results.mjs,
 * keyed by the `data-calculator` name of the form whose page registers them.
 * @param {{taxEstimate: typeof import('./tax-estimate.mjs').taxEstimate,
 *   takeHomePay: typeof import('./take-home-pay.mjs').takeHomePay,
 *   studyLoanRepayment: typeof import('./study-loan.mjs').studyLoanRepayment, studyLoanYears: string[],
 *   soleTraderSetAside: typeof import('./sole-trader.mjs').soleTraderSetAside,
 *   lumpSumArrears: typeof import('./lump-sum-arrears.mjs').lumpSumArrears, receiptYears: string[],
 *   division293Tax: typeof import('./division-293.mjs').division293Tax,
 *   incomeTests: typeof import('./income-tests.mjs').incomeTests,
 *   concessionalCatchUp: typeof import('./concessional-catch-up.mjs').concessionalCatchUp, catchUpYears: string[],
 *   downsizer: typeof import('./downsizer.mjs').downsizer,
 *   incomeYears: string[], payYears: string[], soleTraderYears: string[], division293Years: string[],
 *   bonusWithholding: typeof import('./bonus-withholding.mjs').bonusWithholding,
 *   salaryPackaging: typeof import('./salary-packaging.mjs').salaryPackaging,
 *   novatedLease: typeof import('./novated-lease.mjs').novatedLease, packagingYears: string[],
 *   novatedYears: string[], superProjection: typeof import('./super-projection.mjs').superProjection,
 *   withholdingSchedule: typeof import('./withholding-schedules.mjs').withholdingSchedule, withholdingCommands: string[]}} engines
 */
export function individualTaxTools({ taxEstimate, takeHomePay, studyLoanRepayment, studyLoanYears, soleTraderSetAside,
  lumpSumArrears, receiptYears, division293Tax, incomeTests, concessionalCatchUp, catchUpYears, downsizer, incomeYears,
  payYears, soleTraderYears, division293Years, bonusWithholding, salaryPackaging, novatedLease, packagingYears,
  novatedYears, superProjection, withholdingSchedule, withholdingCommands }) {
  return {
    get 'income-tests'() { return incomeTestsTool(incomeTests); },
    get 'income-tax'() { return incomeTaxTool(taxEstimate, incomeYears); },
    get 'take-home-pay'() { return takeHomePayTool(takeHomePay, payYears, withholdingSchedule, withholdingCommands); },
    get 'study-loan'() { return studyLoanTool(TOOL_KIT, studyLoanRepayment, studyLoanYears); },
    get 'super-projection'() { return superProjectionTool(superProjection); },
    get 'sole-trader'() { return soleTraderTool(soleTraderSetAside, soleTraderYears); },
    get 'lump-sum-arrears'() { return lumpSumArrearsTool(TOOL_KIT, lumpSumArrears, receiptYears); },
    get 'division-293'() { return division293Tool({ division293Tax, division293Years }); },
    get 'concessional-catch-up'() { return concessionalCatchUpTool(TOOL_KIT, concessionalCatchUp, catchUpYears, downsizer); },
    get 'bonus-withholding'() { return bonusWithholdingTool(bonusWithholding); },
    get 'salary-packaging'() { return salaryPackagingTool(salaryPackaging, packagingYears); },
    get 'novated-lease'() { return novatedLeaseTool(novatedLease, novatedYears); },
  };
}

/**
 * WebMCP descriptor for the first home super saver calculator.
 * @param {{fhss: typeof import('./fhss.mjs').fhss}} engine
 */
export function fhssTools({ fhss }) {
  return { fhss: fhssTool(TOOL_KIT, fhss) };
}

/**
 * WebMCP descriptor for the work expenses calculator.
 * @param {{workExpenses: typeof import('./work-expenses.mjs').workExpenses, workExpensesYears: string[]}} engine
 */
export function workExpensesTools({ workExpenses, workExpensesYears }) {
  return { 'work-expenses': workExpensesTool(TOOL_KIT, workExpenses, workExpensesYears) };
}

/**
 * WebMCP descriptor for the government super amounts calculator.
 * @param {{governmentSuperAmounts: typeof import('./government-super.mjs').governmentSuperAmounts, governmentSuperYears: string[]}} engine
 */
export function governmentSuperTools({ governmentSuperAmounts, governmentSuperYears }) {
  return { 'government-super': governmentSuperTool(TOOL_KIT, governmentSuperAmounts, governmentSuperYears) };
}

/**
 * WebMCP descriptor for the account-based pension minimum payment calculator.
 * @param {import('./webmcp-individual-retirement.mjs').PensionEngine} engine
 */
export function pensionMinimumTools(engine) {
  return { 'pension-minimum': pensionMinimumTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the transfer balance account and excess contributions calculator.
 * @param {import('./webmcp-individual-retirement.mjs').TransferBalanceEngine} engine
 */
export function transferBalanceTools(engine) {
  return { 'transfer-balance': transferBalanceTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the 183-day residency day count.
 * @param {import('./webmcp-individual-residency.mjs').ResidencyEngine} engine
 */
export function residencyDaysTools(engine) {
  return { 'residency-days': residencyDaysTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the defined benefit income cap.
 * @param {import('./webmcp-individual-db-income-cap.mjs').DbIncomeCapEngine} engine
 */
export function dbIncomeCapTools(engine) {
  return { 'defined-benefit-income-cap': dbIncomeCapTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the foreign pension undeducted purchase price.
 * @param {import('./webmcp-individual-foreign-pension.mjs').ForeignPensionEngine} engine
 */
export function foreignPensionTools(engine) {
  return { 'foreign-pension-upp': foreignPensionTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the scholarship exemption check.
 * @param {import('./webmcp-individual-scholarship.mjs').ScholarshipEngine} engine
 */
export function scholarshipTools(engine) {
  return { 'scholarship-exemption': scholarshipTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for super crystallisation at 30 June 2007.
 * @param {import('./webmcp-individual-crystallisation.mjs').CrystallisationEngine} engine
 */
export function crystallisationTools(engine) {
  return { 'super-crystallisation': crystallisationTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the HELP indexation calculator.
 * @param {import('./webmcp-individual-help.mjs').HelpIndexationEngine} engine
 */
export function helpIndexationTools(engine) {
  return { 'help-indexation': helpIndexationTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the 'do I need to lodge' test.
 * @param {import('./webmcp-individual-lodgment.mjs').LodgmentEngine} engine
 */
export function lodgmentRequiredTools(engine) {
  return { 'lodgment-required': lodgmentRequiredTool(TOOL_KIT, engine) };
}

/**
 * WebMCP descriptor for the employee share scheme discount calculator.
 * @param {import('./webmcp-individual-ess.mjs').EssDiscountEngine} engine
 */
export function essDiscountTools(engine) {
  return { 'ess-discount': essDiscountTool(TOOL_KIT, engine) };
}

/** The WebMCP descriptor for the income tests calculator.
 * @param {typeof import('./income-tests.mjs').incomeTests} incomeTests */
function incomeTestsTool(incomeTests) {
  return tool({
    name: 'calculate_income_tests',
    title: 'Income tests calculator',
    description: INCOME_TESTS_DESCRIPTION,
    inputSchema: record(Object.fromEntries(INCOME_TEST_INPUTS.map(([name, , description]) => [name, dollarsOnly(description)])),
      ['taxableIncome']),
    run(input) {
      const parts = Object.fromEntries(INCOME_TEST_INPUTS.map(([name, key]) => [key, String(input[name] ?? 0)])); // eslint-disable-line security/detect-object-injection -- name is a fixed input name from INCOME_TEST_INPUTS
      const r = incomeTests(/** @type {import('./income-tests.mjs').IncomeTestParts} */ ({ ...parts, resident: true }));
      return {
        incomeForSurchargePurposes: dollars(r.surchargeIncome), division293Income: dollars(r.division293Income),
        rebateIncome: dollars(r.rebateIncome), repaymentIncome: dollars(r.repaymentIncome),
        adjustedTaxableIncome: dollars(r.adjustedTaxableIncome), coContributionTotalIncome: dollars(r.coContributionIncome),
        reportableFringeBenefitsTotal: dollars(r.fringeTotal), adjustedFringeBenefitsTotal: dollars(r.adjustedFringe),
        totalNetInvestmentLoss: dollars(r.losses), reportableSuperContributions: dollars(r.contributions),
        currency: 'AUD', source: `${INDIVIDUAL}income-tests/`,
      };
    },
  });
}

/** The WebMCP descriptor for the Division 293 tax calculator.
 * @param {{division293Tax: typeof import('./division-293.mjs').division293Tax, division293Years: string[]}} engines */
function division293Tool({ division293Tax, division293Years }) {
  return tool({
    name: 'calculate_division_293_tax',
    title: 'Division 293 tax calculator',
    description: DIVISION_293_DESCRIPTION,
    inputSchema: record({
      incomeYear: choice(division293Years, `Income year, ${division293Years.at(-1)} to ${division293Years[0]}.`),
      accumulationOnly: { type: 'boolean', description: 'true when every contribution is to an accumulation interest; false refuses.' },
      taxableIncome: whole(0, 1e9, 'Taxable income in whole AUD, including any excess concessional contributions assessed.'),
      reportableFringeBenefits: dollarsOnly('Reportable fringe benefits total.'),
      totalNetInvestmentLoss: dollarsOnly('Total net investment loss, financial and rental.'),
      familyTrustDistributionIncome: dollarsOnly('Income on which family trust distribution tax was paid.'),
      assessableFhssReleasedAmount: dollarsOnly('Assessable first home super saver released amount in taxable income.'),
      zeroRateLumpSum: dollarsOnly('Taxable component of a super lump sum taxed at 0% (s 301-20(3)), received from preservation age to under 60: 2023-24 and earlier only.'),
      concessionalContributions: text('amount', 'Concessional contributions for the financial year in AUD with at most 2 decimal places.'),
      juneQuarterSuperPaidInJuly2026: text('amount', 'Optional, 2026-27 only: the part of concessionalContributions that an employer made between 1 and '
        + '28 July 2026 for the June 2026 quarter as super guarantee or because an industrial instrument required it, without salary sacrifice, in AUD.'),
      unusedCapCarriedForward: text('amount', 'Unapplied unused concessional cap from the previous 5 years in AUD; "0" when omitted.'),
      totalSuperBalanceUnder500k: { type: 'boolean', description: 'true when the total super balance just before the year was under $500,000; false when omitted.' },
    }, ['incomeYear', 'accumulationOnly', 'taxableIncome', 'concessionalContributions']),
    run({ incomeYear, accumulationOnly, taxableIncome, reportableFringeBenefits = 0, totalNetInvestmentLoss = 0,
      familyTrustDistributionIncome = 0, assessableFhssReleasedAmount = 0, zeroRateLumpSum = 0, concessionalContributions,
      juneQuarterSuperPaidInJuly2026, unusedCapCarriedForward = '0', totalSuperBalanceUnder500k = false }) {
      const r = division293Tax({ year: incomeYear, interests: accumulationOnly ? 'accumulation' : 'other',
        taxable: String(taxableIncome), fringe: String(reportableFringeBenefits), losses: String(totalNetInvestmentLoss),
        trust: String(familyTrustDistributionIncome), fhss: String(assessableFhssReleasedAmount), lumpSum: String(zeroRateLumpSum),
        concessional: concessionalContributions, juneQuarter: juneQuarterSuperPaidInJuly2026, unused: unusedCapCarriedForward, balanceUnder: totalSuperBalanceUnder500k });
      return {
        division293Income: dollars(r.income), concessionalContributionsCap: dollars(r.cap), unusedCapApplied: dollars(r.carried),
        juneQuarterSuperLeftOut: dollars(r.disregarded ?? 0), excessConcessionalContributions: dollars(r.excess), lowTaxContributions: dollars(r.low), overThreshold: dollars(r.over),
        taxableContributions: dollars(r.taxable), division293Tax: dollars(r.tax), roomUnderThreshold: dollars(r.room),
        currency: 'AUD', source: `${INDIVIDUAL}division-293/`,
      };
    },
  });
}
