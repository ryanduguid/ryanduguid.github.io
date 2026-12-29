// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { POSITIVE_FRACTION } from './money.mjs';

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
/** The patterns that take an amount of dollars, or a number such as hours written the same way. */
const MONEY = [PATTERNS.amount, PATTERNS.cost, PATTERNS.trillionCost, PATTERNS.signedCost, PATTERNS.signedTrillionCost, PATTERNS.signedNilTrillionCost];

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
export function checked(value, schema, name, budget) {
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
      const hint = schema.enum ? ` Use one of: ${schema.enum.join(', ')}.`
        : pattern && MONEY.includes(pattern) ? ' Send the number alone, as text, with no dollar sign, commas or units, for example "1500".' : '';
      throw new Error(`${name} does not match its description: ${schema.description}${hint}`);
    }
  }
  return value;
}

/** Every input name and option of a schema, at any depth. @param {Schema} schema @returns {string[]} */
const schemaWords = ({ properties = {}, items, enum: options = [] }) => [...options, ...(items ? schemaWords(items) : []),
  ...Object.entries(properties).flatMap(([name, inner]) => [name, ...schemaWords(inner)])];

/** A calculator's refusal with its own names for the inputs changed to the tool's: `names` first, then each
 * underscore word that is no input or option of the tool but is an input in camel case. The error and its code stay the same.
 * @param {unknown} error @param {Schema} schema @param {[RegExp, string][]} names */
function inToolNames(error, schema, names) {
  if (error instanceof Error) {
    const words = new Set(schemaWords(schema));
    error.message = names.reduce((message, [pattern, name]) => message.replace(pattern, name), error.message)
      .replace(/\w+_\w+/g, (word) => (!words.has(word) && words.has(camel(word)) ? camel(word) : word));
  }
  return error;
}

/**
 * A read-only tool whose calculation runs only on input its schema accepts. Its description
 * ends by saying the result is general information. `names` gives the tool's name for each input
 * a calculator's refusal names in a way camel case does not reach.
 * @param {{name: string, title: string, description: string, inputSchema: Schema,
 *   run: (input: Record<string, any>) => Record<string, unknown>, names?: [RegExp, string][]}} spec
 */
function tool({ name, title, description, inputSchema, run, names = [] }) {
  return {
    name, title, description: `${description} General information only, not advice.`, inputSchema,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    /** @param {unknown} [input] */
    async execute(input = {}) {
      const given = checked(input, inputSchema, 'input');
      /** @type {Record<string, unknown>} */
      let result;
      try {
        result = run(given);
      } catch (error) {
        throw inToolNames(error, inputSchema, names);
      }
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

const INDIVIDUAL = 'https://duguid.com.au/tools/individual-tax/';
/** @param {string} description @returns {Schema} */
const dollarsOnly = (description) => whole(0, 1e9, `${description} In whole AUD; 0 when omitted.`);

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
