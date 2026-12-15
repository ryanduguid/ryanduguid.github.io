// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { POSITIVE_FRACTION } from './money.mjs';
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

// WebMCP tool descriptors for the site's calculators. Each tool calls the same module
// function as its page's form, reads nothing from the form and sends nothing anywhere.
// https://webmachinelearning.github.io/webmcp/
//
// Every input is held to its tool's own inputSchema before a calculator runs: a value of
// the wrong type, outside its pattern, range or list, or under a name the schema does not
// declare is refused, never converted or dropped.

/** The patterns string inputs must match. A schema carries each one as its `source`. */
const PATTERNS = {
  fraction: POSITIVE_FRACTION,
  amount: /^\d{1,9}(?:\.\d{1,2})?$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  percent: /^\d{1,3}(?:\.\d{1,2})?$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  rate: /^\d{1,3}(?:\.\d{1,4})?$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  cost: /^\d{1,10}(?:\.\d{1,2})?$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  life: /^(?:\d{1,3}(?:\.\d{1,4})?|(?:\d{1,3} )?\d{1,2}\/\d{1,2})$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  date: /^\d{4}-\d{2}-\d{2}$/,
  month: /^\d{4}-(?:0[1-9]|1[0-2])$/,
  share: /^(?:0(?:\.\d{1,12})?|1(?:\.0{1,12})?)$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  quantity: /^\d{1,12}(?:\.\d{1,4})?$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  units: /^\d{1,13}(?:\.\d{1,6})?$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  consumption: /^\d{1,3}(?:\.\d{1,6})?$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  incomeYear: /^\d{4}-\d{2}$/,
  signedCost: /^-?\d{1,10}$|^-?\d{1,10}\.\d{1,2}$/,
  trillionCost: /^\d{1,13}$|^\d{1,13}\.\d{1,2}$/,
  signedNilTrillionCost: /^(?:\d{1,13}(?:\.\d{1,2})?|-0{1,13}(?:\.0{1,2})?)$/, // eslint-disable-line security/detect-unsafe-regex -- anchored, every repetition bounded, no overlap between adjacent quantifiers: linear
  signedTrillionCost: /^-?\d{1,13}$|^-?\d{1,13}\.\d{1,2}$/,
  identifier: /^[0-9 ]{1,40}$/,
};

/**
 * @typedef {{type: 'string' | 'boolean' | 'integer' | 'array' | 'object', description?: string,
 *   pattern?: string, enum?: string[], minimum?: number, maximum?: number, minItems?: number, maxItems?: number,
 *   minLength?: number, maxLength?: number, items?: Schema, properties?: Record<string, Schema>, required?: string[],
 *   additionalProperties?: false}} Schema
 */

/** @param {keyof typeof PATTERNS} kind @param {string} description @returns {Schema} */
const text = (kind, description) => ({ type: 'string', pattern: PATTERNS[kind].source, description }); // eslint-disable-line security/detect-object-injection -- kind is one of the PATTERNS names

/** @param {string[]} values @param {string} description @returns {Schema} */
const choice = (values, description) => ({ type: 'string', enum: values, description });

/** @param {number} minimum @param {number} maximum @param {string} description @returns {Schema} */
const whole = (minimum, maximum, description) => ({ type: 'integer', minimum, maximum, description });

/** @param {Record<string, Schema>} properties @param {string[]} required @returns {Schema} */
const record = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });

/**
 * The value, once it matches the schema; otherwise an error naming the input.
 * @param {unknown} value @param {Schema} schema @param {string} name
 * @param {{ remaining: number }} [budget] @returns {any}
 */
function checked(value, schema, name, budget) {
  budget ??= { remaining: 5000 };
  if (--budget.remaining < 0) throw new Error('Input is too large for this tool.');
  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${name} must be an object.`);
    const properties = schema.properties ?? {};
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(properties, key)) throw new Error(`${/^[\w-]{1,80}$/.test(key) ? key : 'That field'} is not an input of this tool.`);
    }
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) throw new Error(`${key} is required.`);
    }
    for (const [key, item] of Object.entries(value)) checked(item, properties[key], key, budget); // eslint-disable-line security/detect-object-injection -- key is an own key of the input being checked
  } else if (schema.type === 'array') {
    const limit = schema.maxItems ?? 0;
    if (!Array.isArray(value) || value.length > limit) {
      throw new Error(`${name} must be a list of at most ${limit} items.`);
    }
    if (value.length < (schema.minItems ?? 0)) throw new Error(`${name} must have at least ${schema.minItems} items.`);
    for (const item of value) checked(item, /** @type {Schema} */ (schema.items), name, budget);
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') throw new Error(`${name} must be true or false.`);
  } else if (schema.type === 'integer') {
    const [low, high] = [schema.minimum ?? 0, schema.maximum ?? 0];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) {
      throw new Error(`${name} must be a whole number from ${low} to ${high}.`);
    }
  } else {
    if (schema.type !== 'string') throw new Error('Unsupported input type.');
    const pattern = Object.values(PATTERNS).find((regex) => regex.source === schema.pattern);
    if (schema.pattern !== undefined && !pattern) throw new Error('Unsupported input pattern.');
    if (typeof value !== 'string' || value.length > 2 * (schema.maxLength ?? 4096)
        || [...value].length < (schema.minLength ?? 0) || [...value].length > (schema.maxLength ?? 4096)
        || (pattern && !pattern.test(value)) || (schema.enum && !schema.enum.includes(value))) {
      throw new Error(`${name} does not match its description: ${schema.description}`);
    }
  }
  return value;
}

/**
 * A read-only tool whose calculation runs only on input its schema accepts. Its description
 * ends by saying the result is general information.
 * @param {{name: string, title: string, description: string, inputSchema: Schema,
 *   run: (input: Record<string, any>) => Record<string, unknown>}} spec
 */
function tool({ name, title, description, inputSchema, run }) {
  return {
    name, title, description: `${description} General information only, not advice.`, inputSchema,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    /** @param {unknown} [input] */
    async execute(input = {}) {
      const result = run(checked(input, inputSchema, 'input'));
      if (new TextEncoder().encode(JSON.stringify(result)).length > 256 * 1024) {
        throw new Error('The result exceeds 256 KiB. Use the calculator page for the full result.');
      }
      return result;
    },
  };
}

/** Dollars to 2 decimal places. @param {number} value */
const dollars = (value) => value.toFixed(2);
const CALCULATORS = 'https://duguid.com.au/tools/business-calculators/';

/** Whole cents as dollars to 2 decimal places. @param {bigint} cents */
const centsText = (cents) => `${cents < 0n ? '-' : ''}${(cents < 0n ? -cents : cents) / 100n}.${String((cents < 0n ? -cents : cents) % 100n).padStart(2, '0')}`;

/** One loan of a borrowing expenses schedule, its cents as dollars text.
 * @param {ReturnType<typeof import('./business-calculators.mjs').borrowingSchedule>['loans'][number]} l */
const borrowingLoanText = (l) => ({ loan: l.loan, periodTo: l.to, periodBasis: l.basis, spread: l.spread, totalDeduction: centsText(l.total),
  years: l.rows.map((row) => ({ incomeYear: row.income_year, remaining: centsText(row.remaining), daysInYear: row.days, daysLeft: row.left,
    maximum: centsText(row.maximum), deduction: centsText(row.deduction), section26_155: row.section_26_155, projected: row.projected })) });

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

/** The levy tool's inputs: the page form's fields, by the same names. */
const LEVY_INPUTS = record({
  reportingMonth: text('month', 'Month the wages were paid, as YYYY-MM, from 2023-07.'),
  branch: choice(['baseRate', 'annual', 'casual'], 'How the employee is paid: baseRate (section 3B(1)), annual (an annual salary, section 3B(2)) or casual (section 3B(3)).'),
  baseRate: text('amount', `Base rate of pay for the month (baseRate branch), ${LEVY_MONEY}`),
  overtime: text('amount', `Overtime and penalty rates for the month (baseRate branch), ${LEVY_MONEY}`),
  allowances: text('amount', `Allowances for the month (baseRate branch), ${LEVY_MONEY}`),
  annualSalary: text('amount', `Annual salary paid for the month (annual branch), ${LEVY_MONEY}`),
  casualBasePay: text('amount', `Casual base rate pay for the month (casual branch), ${LEVY_MONEY}`),
  casualLoading: text('amount', `Casual loading for the month (casual branch), ${LEVY_MONEY}`),
  ordinaryPay: text('amount', `All-in ordinary rate pay for the month (casual branch), ${LEVY_MONEY}`),
  sacrificed: text('amount', `Salary sacrificed in the month, ${LEVY_MONEY}`),
  instrumentSpecifiesLoading: { type: 'boolean', description: 'Casual branch: an industrial instrument specifies a casual loading.' },
  loadingQuantifiable: { type: 'boolean', description: 'Casual branch: that loading can be quantified separately from the ordinary rate.' },
  bonuses: { type: 'array', maxItems: 20, items: BONUS, description: 'Bonuses and incentive payments in the month, with how often each is paid.' },
}, ['reportingMonth', 'branch']);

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
        // Formula B keeps quarter cents for the levy; shown, a figure is rounded half up to the cent as on the page.
        const cent = (/** @type {number} */ cents) => dollars(Math.round(cents) / 100);
        return {
          section: result.branch, reportingMonth: fields.reportingMonth,
          eligibleWages: cent(result.eligibleWagesCents), levy: dollars(levyCents(result.eligibleWagesCents) / 100),
          // computeEntry sets formulaA, formulaB and winner together, so Number() never sees undefined here.
          ...(result.winner ? { formulaA: cent(Number(result.formulaA)), formulaB: cent(Number(result.formulaB)), greaterOf: result.winner } : {}),
          ...(result.ignored?.length ? { ignored: result.ignored } : {}),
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

const INDIVIDUAL = 'https://duguid.com.au/tools/individual-tax/';
const RESIDENCY = choice(['resident', 'foreign', 'working-holiday'], 'Residency for tax purposes all year: resident (Australian '
  + 'resident), foreign (foreign resident) or working-holiday (working holiday maker, visa 417 or 462).');
/** @param {string} description @returns {Schema} */
const dollarsOnly = (description) => whole(0, 1e9, `${description} In whole AUD; 0 when omitted.`);
/** A signed amount as a refund or an amount owing. @param {number} value */
const settled = (value) => ({ refund: dollars(Math.max(0, value)), amountOwing: dollars(Math.max(0, -value)) });

const INCOME_TAX_DESCRIPTION = 'One Australian individual\'s income tax for a full income year in AUD: tax on taxable income, the low '
  + 'income tax offset, the low and middle income tax offset for 2020-21 and 2021-22, the Medicare levy, the Medicare '
  + 'levy surcharge for the days without private patient hospital cover and any compulsory study loan repayment, '
  + 'less the tax withheld, as a refund or an amount owing, each rounded half up to the cent. Every rate is cited '
  + `on ${INDIVIDUAL}income-tax/. It does not compute other offsets, deductions, the Medicare levy reduction `
  + 'for families or a Medicare levy exemption, a working holiday maker who is an Australian resident or has other '
  + 'income besides working holiday taxable income, a first home super saver released amount, '
  + 'an amount on which family trust '
  + 'distribution tax has been paid, or the 2023-24 and earlier reduction of income for surcharge purposes by a super '
  + 'lump sum, and it assumes the study loan debt is at least the repayment, which the debt still owed caps. A part-year '
  + 'resident (2024-25 to 2026-27) gets the pro-rated tax-free threshold, the full low income tax offset and the Medicare '
  + 'levy less the non-resident days’ share, with no surcharge or study loan repayment.';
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

const SCHEDULE_FLAGS = ['tfn_quoted', 'foreign_resident', 'tax_free_threshold_claimed', 'working_holiday_maker', 'labour_mobility_scheme',
  'agreement_in_force', 'abn_quoted', 'agreement_applies_instalment_rate', 'employer_registered', 'extra_pay_withholding', 'study_loan'];
const SCHEDULE_AMOUNTS = ['earnings', 'payment', 'gst_included', 'supply_total_excluding_gst', 'additional_amount', 'deductible_amount',
  'payments_before', 'tax_offsets'];
/** The take-home pay tool's otherSchedule: an australian-accounting withholding command and its inputs. @param {string[]} commands */
const otherScheduleSchema = (commands) => record({
  command: choice(commands, 'The australian-accounting command for the schedule.'),
  ...Object.fromEntries(SCHEDULE_AMOUNTS.map((k) => [k, text('amount', `${k} in AUD with at most 2 decimal places, as the command takes it.`)])),
  ...Object.fromEntries(SCHEDULE_FLAGS.map((k) => [k, { type: 'boolean', description: `${k}, as the command takes it.` }])),
  instalment_rate: text('percent', 'The payee’s Commissioner’s instalment rate in per cent, for Schedule 10.'),
  pay_period: choice(['weekly', 'fortnightly', 'monthly', 'quarterly'], 'The pay period; quarterly for Schedules 6 and 14 only.'),
  scale: whole(1, 6, 'The Schedule 1 scale for Schedules 6 and 14; 4 is no TFN, with foreign_resident.'),
  instalments: whole(1, 366, 'Annuity instalments in the income year, for Schedule 6.'),
  performances_per_week: whole(1, 1000, 'Performances in the week, for Schedule 3.'),
  performances_per_day: whole(1, 1000, 'Performances on the day paid for, for Schedule 3.'),
  medicare_adjustment_children: whole(0, 30, 'Dependent children for a Medicare levy adjustment, scales 2 and 6.'),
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
/** The income tests tool's inputs and the engine's names for them. */
const INCOME_TEST_INPUTS = /** @type {const} */ ([['taxableIncome', 'taxable', 'Taxable income, including any assessable FHSS released amount.'],
  ['assessableFhssReleasedAmount', 'fhss', 'Assessable first home super saver released amount (ITAA 1997 s 313-20).'],
  ['familyTrustDistributionAmounts', 'familyTrust', 'Amounts on which family trust distribution tax was paid.'],
  ['reportableFringeBenefitsSection57a', 'fringe57a', 'Reportable fringe benefits from FBTAA s 57A exempt employers (IT1 label N).'],
  ['reportableFringeBenefitsOther', 'fringeOther', 'Reportable fringe benefits from other employers (IT1 label W).'],
  ['reportableEmployerSuperContributions', 'employerSuper', 'Reportable employer super contributions (IT2).'],
  ['deductiblePersonalSuperContributions', 'personalSuper', 'Personal super contributions deducted (D12).'],
  ['excessConcessionalContributions', 'excessConcessional', 'Excess concessional contributions for the year.'],
  ['netFinancialInvestmentLoss', 'financialLoss', 'Net financial investment loss (IT5).'],
  ['netRentalPropertyLoss', 'rentalLoss', 'Net rental property loss (IT6).'],
  ['taxFreeGovernmentPensions', 'pensions', 'Tax-free government pensions or benefits (IT3).'],
  ['targetForeignIncome', 'targetForeign', 'Target foreign income, including exempt foreign employment income (IT4).'],
  ['exemptForeignEmploymentIncome', 'exemptForeign', 'Exempt foreign employment income, net of the costs of earning it.'],
  ['childSupportPaid', 'childSupport', 'Child support paid (IT7).'],
  ['assessableIncome', 'assessable', 'Assessable income, at least the taxable income.'],
  ['businessDeductions', 'businessDeductions', 'Deductions from carrying on a business.']]);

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
  + 'raised by unused cap carried forward when the total super balance just before the year was under $500,000. '
  + 'Taxable contributions are the lesser of the low tax contributions and the amount by which they plus Division 293 '
  + 'income exceed $250,000; the tax is 15% of them. It does not compute defined benefit interests, constitutionally '
  + 'protected funds, Commonwealth judges\' pensions, contributions the Commissioner disregarded or reallocated, or '
  + `interest, deferral or release from super. Sources on ${INDIVIDUAL}division-293/.`;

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

/** A true or false input. @param {string} description */
const flag = (description) => ({ type: /** @type {const} */ ('boolean'), description });

/** The fact names an agent passes, in camel case, by the command's names. @param {string} key */
const camel = (key) => key.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());

/**
 * Shared schema and formatting helpers passed to cohort WebMCP tool modules.
 * @typedef {{
 *   text: typeof text, choice: typeof choice, whole: typeof whole, record: typeof record,
 *   tool: typeof tool, dollars: typeof dollars, dollarsOnly: typeof dollarsOnly,
 *   centsText: typeof centsText, borrowingLoanText: typeof borrowingLoanText, CALCULATORS: string, INDIVIDUAL: string, INCOME_TEST_INPUTS: typeof INCOME_TEST_INPUTS,
 *   camel: typeof camel, flag: typeof flag
 * }} ToolKit
 */
export const TOOL_KIT = { text, choice, whole, record, tool, dollars, dollarsOnly, centsText, borrowingLoanText, CALCULATORS, INDIVIDUAL, INCOME_TEST_INPUTS, camel, flag };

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

/** The WebMCP descriptor for the income tax estimate.
 * @param {typeof import('./tax-estimate.mjs').taxEstimate} taxEstimate @param {string[]} incomeYears */
function incomeTaxTool(taxEstimate, incomeYears) {
  return tool({
    name: 'estimate_income_tax',
    title: 'Income tax and refund estimate',
    description: INCOME_TAX_DESCRIPTION,
    inputSchema: record({
      incomeYear: choice(incomeYears, `Income year, ${incomeYears.at(-1)} to ${incomeYears[0]}.`),
      residency: INCOME_TAX_RESIDENCY,
      taxableIncome: whole(0, 1e9, 'Taxable income in whole AUD.'),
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
      dependentChildren: whole(0, 20, 'Dependent children; 0 when omitted.'),
      taxWithheld: text('amount', 'Tax withheld over the year in AUD with at most 2 decimal places; "0" when omitted.'),
    }, ['incomeYear', 'residency', 'taxableIncome']),
    run({ incomeYear, residency, taxableIncome, reportableFringeBenefits = 0, reportableSuperContributions = 0,
      totalNetInvestmentLoss = 0, exemptForeignEmploymentIncome = 0, studyLoan = false, daysWithoutHospitalCover = 0,
      spouseIncome, dependentChildren = 0, taxWithheld = '0', partYear }) {
      if ((residency === 'part-year') !== (partYear !== undefined)) throw new Error('Give partYear with residency part-year only.');
      const r = taxEstimate({ year: incomeYear, residency, taxable: String(taxableIncome),
        fringe: String(reportableFringeBenefits), super: String(reportableSuperContributions),
        losses: String(totalNetInvestmentLoss), foreign: String(exemptForeignEmploymentIncome), studyLoan,
        uncoveredDays: String(daysWithoutHospitalCover), spouse: spouseIncome === undefined ? null : String(spouseIncome),
        children: String(dependentChildren), withheld: taxWithheld, partYear: partYear && { months: partYear.monthsResident,
          nonResidentDays: partYear.nonResidentDays, eligiblePensioner: partYear.eligiblePensioner } });
      return {
        ...(partYear ? { taxFreeThreshold: dollars(Number(r.threshold)) } : {}),
        taxOnTaxableIncome: dollars(r.tax), lowIncomeTaxOffset: dollars(r.offset), lowAndMiddleIncomeTaxOffset: dollars(r.lmito),
        medicareLevy: dollars(r.medicare), medicareLevySurcharge: dollars(r.surcharge), studyLoanRepayment: dollars(r.studyLoan),
        total: dollars(r.assessed), taxWithheld: dollars(r.withheld), ...settled(r.refund), currency: 'AUD',
        source: `${INDIVIDUAL}income-tax/`,
      };
    },
  });
}

/** The WebMCP descriptor for the take-home pay calculator.
 * @param {typeof import('./take-home-pay.mjs').takeHomePay} takeHomePay @param {string[]} payYears
 * @param {typeof import('./withholding-schedules.mjs').withholdingSchedule} withholdingSchedule @param {string[]} commands */
function takeHomePayTool(takeHomePay, payYears, withholdingSchedule, commands) {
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

/** The WebMCP descriptor for the salary packaging calculator.
 * @param {typeof import('./salary-packaging.mjs').salaryPackaging} salaryPackaging @param {string[]} packagingYears */
function salaryPackagingTool(salaryPackaging, packagingYears) {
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
      unusedCapCarriedForward: text('amount', 'Unapplied unused concessional cap from the previous 5 years in AUD; "0" when omitted.'),
      totalSuperBalanceUnder500k: { type: 'boolean', description: 'true when the total super balance just before the year was under $500,000; false when omitted.' },
    }, ['incomeYear', 'accumulationOnly', 'taxableIncome', 'concessionalContributions']),
    run({ incomeYear, accumulationOnly, taxableIncome, reportableFringeBenefits = 0, totalNetInvestmentLoss = 0,
      familyTrustDistributionIncome = 0, assessableFhssReleasedAmount = 0, zeroRateLumpSum = 0, concessionalContributions,
      unusedCapCarriedForward = '0', totalSuperBalanceUnder500k = false }) {
      const r = division293Tax({ year: incomeYear, interests: accumulationOnly ? 'accumulation' : 'other',
        taxable: String(taxableIncome), fringe: String(reportableFringeBenefits), losses: String(totalNetInvestmentLoss),
        trust: String(familyTrustDistributionIncome), fhss: String(assessableFhssReleasedAmount), lumpSum: String(zeroRateLumpSum),
        concessional: concessionalContributions, unused: unusedCapCarriedForward, balanceUnder: totalSuperBalanceUnder500k });
      return {
        division293Income: dollars(r.income), concessionalContributionsCap: dollars(r.cap), unusedCapApplied: dollars(r.carried),
        excessConcessionalContributions: dollars(r.excess), lowTaxContributions: dollars(r.low), overThreshold: dollars(r.over),
        taxableContributions: dollars(r.taxable), division293Tax: dollars(r.tax), roomUnderThreshold: dollars(r.room),
        currency: 'AUD', source: `${INDIVIDUAL}division-293/`,
      };
    },
  });
}

/** The WebMCP descriptor for the novated lease calculator.
 * @param {typeof import('./novated-lease.mjs').novatedLease} novatedLease @param {string[]} novatedYears */
function novatedLeaseTool(novatedLease, novatedYears) {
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
function bonusWithholdingTool(bonusWithholding) {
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
