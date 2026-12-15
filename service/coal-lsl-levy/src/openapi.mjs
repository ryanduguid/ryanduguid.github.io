// The OpenAPI 3.1 document for the service, built from the same constants
// the validator uses so the two cannot drift apart silently; the test suite
// checks every property the document declares is one the validator reads.

import { BONUS_FREQUENCIES, BRANCHES, MAX_BONUSES } from './schema.mjs';
import { REFUSAL_CLASSES, ROUNDING_POLICY } from './calculate.mjs';
import { centsToString, SCALE } from './money.mjs';
import { MAX_WAGES_CENTS } from '../../../assets/levy.mjs';

const MAX_AMOUNT = centsToString(MAX_WAGES_CENTS);

// A decimal-string pattern that matches exactly the amounts at or below a
// ceiling, built from the ceiling's own digits. A pattern that admitted every
// twelve-digit amount published a schema the service then refused above
// 833999930994.53 with amount_out_of_range: a schema is a promise about what
// will be accepted, and a digit count cannot keep it.
//
// Shape: any amount with fewer dollar digits than the ceiling, or the same
// number of digits and lexically below it (fixed prefix, one smaller digit,
// anything after), or exactly the ceiling's dollars with cents at or below
// the ceiling's cents. Fractions are one or two digits, as parseMoney allows.
export function atMostPattern(ceiling) {
  const [dollars, cents = '00'] = ceiling.split('.');
  const n = dollars.length;
  const shorter = n > 1 ? `[1-9][0-9]{0,${n - 2}}` : null;
  const below = [];
  for (let i = 0; i < n; i += 1) {
    const digit = Number(dollars[i]);
    if (digit === 0) continue;
    const prefix = dollars.slice(0, i);
    const rest = n - i - 1;
    const lead = i === 0 && digit === 1 ? '1' : `[${i === 0 ? 1 : 0}-${digit - 1}]`;
    if (i === 0 && digit === 1) continue; // no leading digit below 1
    below.push(`${prefix}${lead}${rest ? `[0-9]{${rest}}` : ''}`);
  }
  const anyFraction = '(\\.[0-9]{1,2})?';
  const [c1, c2] = cents.padEnd(2, '0').split('').map(Number);
  // Cents at or below c1c2, written as one or two digits.
  const centAlternatives = [];
  if (c1 > 0) centAlternatives.push(`[0-${c1 - 1}][0-9]?`);
  centAlternatives.push(`${c1}${c2 > 0 ? `[0-${c2}]?` : '0?'}`);
  const exact = `${dollars}(\\.(${centAlternatives.join('|')}))?`;
  const alternatives = ['0' + anyFraction];
  if (shorter) alternatives.push(shorter + anyFraction);
  for (const alt of below) alternatives.push(alt + anyFraction);
  alternatives.push(exact);
  return `^(${alternatives.join('|')})$`;
}

const money = (description) => ({
  type: 'string',
  pattern: atMostPattern(MAX_AMOUNT),
  description: `${description} AUD as a decimal string with at most 2 decimal places, for example "6000.00", and at most ${MAX_AMOUNT} (the limits.max_amount the discovery listing publishes). JSON numbers are rejected. Send "0.00" for nil; a missing amount is not nil.`,
});
// A response figure at its fixed, declared scale (see SCALE in money.mjs).
export const decimalPattern = (scale) => `^(0|[1-9][0-9]*)\\.[0-9]{${scale}}$`;

const decimalAt = (scale, description) => ({
  type: 'string',
  pattern: decimalPattern(scale),
  description: `${description} Decimal string at a fixed scale of ${scale} decimal places.`,
});
// Bonus entries as the workings and the excluded list report them.
const bonusEntries = (description, extra = {}) => ({
  type: 'array',
  description,
  items: {
    type: 'object',
    required: ['component', 'amount', 'frequency', ...Object.keys(extra)],
    properties: {
      component: { type: 'string' },
      amount: decimalAt(SCALE.money, 'Bonus amount.'),
      frequency: { type: 'string', enum: [...BONUS_FREQUENCIES] },
      ...extra,
    },
  },
});
const tristate = (description) => ({
  description: `${description} true, false or the string "unknown". An unknown fact is refused when it is needed to settle the selected branch.`,
  oneOf: [{ type: 'boolean' }, { type: 'string', enum: ['unknown'] }],
});
const bonuses = {
  type: 'array',
  maxItems: MAX_BONUSES,
  description: 'Incentive-based payments and bonuses paid in the month with their payment frequency. Only weekly, fortnightly and monthly frequencies count (s 3B(4)(c) and (d)); the rest are reported under excluded, never spread.',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['amount', 'frequency'],
    properties: {
      amount: money('Bonus amount.'),
      frequency: { type: 'string', enum: [...BONUS_FREQUENCIES] },
    },
  },
};

export const REQUEST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reporting_month', 'branch', 'employee', 'pay'],
  properties: {
    reporting_month: {
      type: 'string',
      pattern: '^[0-9]{4}-(0[1-9]|1[0-2])$',
      description: 'The reporting month, YYYY-MM. Must equal the month in the period URN of the path.',
    },
    branch: {
      type: 'string',
      enum: [...BRANCHES],
      description: 'base_rate: s 3B(1); annual_salary: s 3B(2); casual: s 3B(3).',
    },
    employee: {
      type: 'object',
      additionalProperties: false,
      required: ['eligible_employee'],
      properties: {
        eligible_employee: tristate('Whether the person is an eligible employee under s 4 of the Administration Act, as established by the caller.'),
      },
    },
    pay: {
      description: 'Pay components for the selected branch. The set of fields is fixed per branch and every field is required.',
      oneOf: [
        {
          title: 'base_rate',
          type: 'object',
          additionalProperties: false,
          required: ['base_rate_of_pay', 'salary_sacrificed', 'overtime_and_penalty_rates', 'allowances', 'allowances_exclude_expense_reimbursements', 'bonuses'],
          properties: {
            base_rate_of_pay: money('Base rate of pay paid in the month, after salary sacrifice deductions.'),
            salary_sacrificed: money('Amounts deducted under a salary sacrifice arrangement, grossed back onto the base rate (s 3B(4)(a)).'),
            overtime_and_penalty_rates: money('Overtime and penalty rates paid (Formula B only).'),
            allowances: money('Allowances other than expense reimbursements (Formula B only).'),
            allowances_exclude_expense_reimbursements: tristate('Assertion that the allowances figure contains no reimbursement of expenses. Required to be true when allowances are non-nil.'),
            bonuses,
          },
        },
        {
          title: 'annual_salary',
          type: 'object',
          additionalProperties: false,
          required: ['annual_salary_paid', 'salary_sacrificed', 'bonuses'],
          properties: {
            annual_salary_paid: money('Annual salary paid in the month, after salary sacrifice deductions, excluding overtime, penalty rates and shift loadings.'),
            salary_sacrificed: money('Amounts deducted under a salary sacrifice arrangement, grossed back onto the salary (s 3B(4)(b)).'),
            bonuses,
          },
        },
        {
          title: 'casual',
          type: 'object',
          additionalProperties: false,
          required: ['instrument_specifies_loading', 'loading_quantifiable', 'base_rate_of_pay', 'casual_loading', 'ordinary_rate_of_pay', 'salary_sacrificed', 'bonuses'],
          properties: {
            instrument_specifies_loading: tristate('Whether an industrial instrument covering the employee specifies a casual loading.'),
            loading_quantifiable: tristate('Whether that casual loading can be quantified.'),
            base_rate_of_pay: money('Base rate of pay paid (s 3B(3)(a) branch). Send "0.00" on the other branch.'),
            casual_loading: money('Casual loading paid (s 3B(3)(a) branch). Send "0.00" on the other branch.'),
            ordinary_rate_of_pay: money('Ordinary rate of pay paid, loading included (s 3B(3)(b) branch). Send "0.00" on the other branch.'),
            salary_sacrificed: money('Amounts deducted under a salary sacrifice arrangement, grossed onto the component the branch reads.'),
            bonuses,
          },
        },
      ],
    },
  },
};

// Tie each pay shape to its branch so schema validation and runtime validation
// reject the same mismatched requests.
REQUEST_SCHEMA.allOf = REQUEST_SCHEMA.properties.pay.oneOf.map((variant) => ({
  if: { properties: { branch: { const: variant.title } }, required: ['branch'] },
  then: { properties: { pay: variant } },
}));

const COMPONENT_SCHEMAS = {
  CoalLslLevyInput: REQUEST_SCHEMA,
  CoalLslLevyResult: {
    type: 'object',
    required: ['calculator', 'period', 'reporting_month', 'branch', 'eligible_wages', 'levy', 'levy_before_rounding', 'rate', 'workings', 'excluded', 'rounding', 'manifest', 'advisory'],
    properties: {
      calculator: { type: 'string' },
      period: { type: 'string' },
      reporting_month: { type: 'string' },
      branch: { type: 'object', properties: { code: { type: 'string' }, label: { type: 'string' } } },
      eligible_wages: decimalAt(SCALE.quarterCents, 'Eligible wages, exact to the quarter cent (Formula B is three quarters of an aggregate).'),
      levy: decimalAt(SCALE.money, 'The levy, rounded once, half up, to the cent.'),
      levy_before_rounding: decimalAt(SCALE.levyBeforeRounding, 'The exact levy before the final rounding. The value never needs more than 7 places, so no digit is rounded away.'),
      rate: {
        type: 'object',
        required: ['value_percent', 'as_fraction'],
        properties: {
          uri: { type: 'string' },
          effective_from: { type: 'string', format: 'date' },
          source_checked: { type: 'string', format: 'date' },
          review: { type: 'string' },
          value_percent: decimalAt(SCALE.rate, 'The prescribed percentage the engine applies.'),
          as_fraction: { type: 'string', description: 'The same rate as an exact fraction, for example "27/1000".' },
        },
      },
      workings: {
        type: 'object',
        description: `Branch-specific workings. Money has ${SCALE.money} decimal places, quarter-cent figures ${SCALE.quarterCents} and factors ${SCALE.rate}.`,
        properties: {
          base_rate_of_pay_grossed_up: decimalAt(SCALE.money, 'Base rate of pay with the salary sacrifice added back.'),
          annual_salary_paid_grossed_up: decimalAt(SCALE.money, 'Annual salary paid with the salary sacrifice added back.'),
          bonuses_counted: bonusEntries('Bonuses paid at least monthly, which count.'),
          formula_a: decimalAt(SCALE.money, 'Formula A.'),
          formula_b: decimalAt(SCALE.quarterCents, 'Formula B, exact to the quarter cent.'),
          formula_b_basis: {
            type: 'object',
            required: ['aggregate', 'factor'],
            properties: {
              aggregate: decimalAt(SCALE.money, 'The aggregate Formula B takes three quarters of.'),
              factor: decimalAt(SCALE.rate, 'The Formula B factor.'),
            },
          },
        },
      },
      excluded: bonusEntries('Bonuses paid less often than monthly, which do not count.', {
        reason: { type: 'string', description: 'Why the bonus does not count, citing s 3B(4)(c) and (d).' },
      }),
      rounding: { type: 'object' },
      manifest: {
        type: 'object',
        description: 'calculator, period, schema, engine, method, rate_table_uris with SHA-256 content hashes, rounding_policy and citation.',
        required: ['rounding_policy'],
        properties: {
          rounding_policy: {
            type: 'string',
            const: ROUNDING_POLICY,
            description: 'Stable identifier of the rounding in force: the levy is rounded once, half up (ties away from zero) to the cent, at the final step, in exact integer arithmetic from the exact levy_before_rounding.',
          },
        },
      },
      advisory: { type: 'object', properties: { figure_type: { type: 'string' }, notes: { type: 'array', items: { type: 'string' } } } },
    },
  },
  CalculatorListing: {
    type: 'array',
    items: {
      type: 'object',
      required: ['calc_uri', 'module', 'description', 'selection', 'supported_periods', 'input_schema_ref', 'invocation', 'limits'],
      properties: {
        calc_uri: { type: 'string' }, label: { type: 'string' }, method: { type: 'string' },
        module: { type: 'string' }, description: { type: 'string' },
        selection: { type: 'object', properties: { kind: { type: 'string', enum: ['fact', 'election', 'statutory_default'] } } },
        invocation: { type: 'object', properties: { method: { type: 'string', const: 'POST' }, path: { type: 'string' } } },
        supported_periods: { type: 'array', items: { type: 'string' } },
        input_schema_ref: { type: 'string' }, jurisdiction: { type: 'string' },
        limits: { type: 'object' }, refusal_classes: { type: 'array', items: { type: 'string' } },
        status: { type: 'string' }, attestation: { type: 'string' },
      },
    },
  },
  ValidationError: {
    type: 'object',
    required: ['error', 'field', 'code', 'message'],
    properties: { error: { type: 'string', const: 'validation_error' }, field: { type: 'string' }, code: { type: 'string' }, message: { type: 'string' } },
  },
  Refusal: {
    type: 'object',
    required: ['refusal_class', 'reason'],
    properties: { refusal_class: { type: 'string', enum: Object.keys(REFUSAL_CLASSES) }, reason: { type: 'string' } },
  },
  NotFound: {
    type: 'object',
    required: ['error', 'message'],
    properties: { error: { type: 'string', const: 'not_found' }, message: { type: 'string' }, accepted: { type: 'object' } },
  },
};

function apiInfo(config) {
  return {
    title: 'Coal LSL levy calculator',
    version: config.version,
    summary: 'Coal Mining Industry (Long Service Leave) payroll levy on eligible wages under s 3B, as a deterministic HTTP calculator.',
    description: [
      'Same arithmetic as https://duguid.com.au/tools/coal-lsl-levy/ (assets/levy.mjs). Money in and out is decimal strings.',
      'A 422 names a malformed or missing field. A calculation refusal returns 400 with a refusal_class. Unknown calculator and period URNs return 404 before calculation, so unsupported_period is reserved for the engine.',
      'GET resources also support HEAD. Use POST for calculations. GET or HEAD on an invocation path returns 405 with Allow: POST, OPTIONS. OPTIONS requires an allowed Origin.',
      `Refusal classes: ${Object.entries(REFUSAL_CLASSES).map(([key, text]) => `${key} (${text})`).join(' ')}`,
      `Rounding: half up to the cent at the final step only, from the exact integer value, named in each manifest as rounding_policy "${ROUNDING_POLICY}". Output scales are fixed and published as patterns: money ${SCALE.money} decimal places, rates and factors ${SCALE.rate}, eligible wages and Formula B ${SCALE.quarterCents} (exact quarter cents) and levy_before_rounding ${SCALE.levyBeforeRounding} (exact). Not advice; review aid only.`,
      'No external conformance approval or practitioner attestation is claimed.',
    ].join('\n\n'),
    license: {
      name: 'Apache License 2.0',
      url: 'https://github.com/ryanduguid/ryanduguid.github.io/blob/main/LICENSE',
    },
  };
}

function calculateOperation(config, months) {
  return {
    summary: 'Calculate the levy for one employee for one reporting month',
    parameters: [{
      name: 'period_uri', in: 'path', required: true,
      schema: { type: 'string', enum: months.map((month) => `${config.periodUrnPrefix}${month}`) },
      description: 'Period URN for the reporting month. The listing is the authority for which months are supported.',
    }],
    requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CoalLslLevyInput' } } } },
    responses: {
      200: { description: 'Computed', content: { 'application/json': { schema: { $ref: '#/components/schemas/CoalLslLevyResult' } } } },
      400: { description: 'Well-formed but outside what this calculator answers', content: { 'application/json': { schema: { $ref: '#/components/schemas/Refusal' } } } },
      404: { description: 'Unknown calculator or period URN', content: { 'application/json': { schema: { $ref: '#/components/schemas/NotFound' } } } },
      413: { description: 'Body larger than the configured limit' },
      415: { description: 'Expected UTF-8 application/json' },
      422: { description: 'Malformed or incomplete request', content: { 'application/json': { schema: { $ref: '#/components/schemas/ValidationError' } } } },
      429: { description: 'Throttled', headers: { 'Retry-After': { schema: { type: 'integer', minimum: 1 }, description: 'Seconds to wait' } } },
      500: { description: 'Service fault. The body contains a request identifier and no internal error details.' },
    },
  };
}

function apiPaths(config, months) {
  const calculatorPath = `/v1/calculators/${config.calculatorUrn}/{period_uri}`;
  return {
    '/v1/calculators': {
      get: {
        summary: 'List calculators with their period URNs',
        parameters: [{ name: 'module', in: 'query', schema: { type: 'string' }, description: 'Filter by module URN. An unknown module returns an empty array.' }],
        responses: { 200: { description: 'Calculator listing', content: { 'application/json': { schema: { $ref: '#/components/schemas/CalculatorListing' } } } } },
      },
    },
    '/v1/modules': {
      get: {
        summary: 'List modules and the calculator URNs they contain',
        responses: { 200: { description: 'Modules', content: { 'application/json': { schema: {
          type: 'array', items: { type: 'object', required: ['module', 'description', 'calculators'], properties: {
            module: { type: 'string' }, description: { type: 'string' }, calculators: { type: 'array', items: { type: 'string' } },
          } },
        } } } } },
      },
    },
    [calculatorPath]: {
      post: calculateOperation(config, months),
    },
    '/v1/rates/{period_uri}': {
      get: {
        summary: 'Rate tables registered for a period, each with the SHA-256 of the bytes served by /v1/rates/{period_uri}/{rate_id}',
        parameters: [{ name: 'period_uri', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Rate table listing' }, 404: { description: 'Unsupported period' } },
      },
    },
    '/v1/rates/{period_uri}/{rate_id}': {
      get: {
        summary: 'The exact bytes of a rate table (the rates register series file)',
        parameters: [
          { name: 'period_uri', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'rate_id', in: 'path', required: true, schema: { type: 'string', enum: ['levy-rate', 'eligible-wages-method'] } },
        ],
        responses: { 200: { description: 'The document whose SHA-256 the manifest cites' }, 404: { description: 'Unknown period or rate id' } },
      },
    },
    '/healthz': { get: { summary: 'Liveness', responses: { 200: { description: 'ok' } } } },
    '/livez': { get: { summary: 'Liveness (alias)', responses: { 200: { description: 'ok' } } } },
    '/openapi.json': { get: { summary: 'This document', responses: { 200: { description: 'OpenAPI 3.1' } } } },
  };
}

export function buildOpenApi(config, register) {
  const paths = apiPaths(config, register.supportedMonths());
  const invocation = paths[`/v1/calculators/${config.calculatorUrn}/{period_uri}`];
  for (const alias of config.calculatorUrnAliases) {
    paths[`/v1/calculators/${alias}/{period_uri}`] = invocation;
  }
  for (const item of Object.values(paths)) {
    const responses = (item.get ?? item.post).responses;
    responses[429] = invocation.post.responses[429];
    responses[500] = invocation.post.responses[500];
    for (const response of Object.values(responses)) {
      response.headers = { ...response.headers, 'X-Request-Id': { schema: { type: 'string', format: 'uuid' } } };
    }
  }
  return {
    openapi: '3.1.0',
    info: apiInfo(config),
    servers: [{ url: config.publicBaseUrl ?? 'http://127.0.0.1:8787' }],
    paths,
    components: { schemas: structuredClone(COMPONENT_SCHEMAS) },
  };
}
