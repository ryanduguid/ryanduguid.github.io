// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename, security/detect-unsafe-regex, no-unsanitized/method, xss/no-mixed-html -- every key, file name and pattern comes from this repository's own files, and the page text it reads is never shown as HTML */

// The last day each calculator's rates or supported years run to. The daily source-freshness
// run keeps one issue open that lists the limits past or ending in the next 45 days, and the
// rate pages whose stated period is.
// Run node scripts/rate-limits.mjs [YYYY-MM-DD]: it prints the issue's list, or nothing when no
// limit is due. scripts/rate-limits.test.mjs fails when a new dated limit in assets is not here.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formatDay } from '../assets/aa-command.mjs';
import { isValidIsoDate } from '../assets/calculator-state.mjs';

const NOTICE_DAYS = 45;
const root = new URL('../', import.meta.url);
export const read = path => readFileSync(new URL(path, root), 'utf8');

// An export with one of these names holds the years or days its calculator supports.
const LIMIT_NAME = /^export const ((?!\w*FIRST)(?:LAST_\w+|(?:\w+_)?(?:YEARS?|LAST|LAST_DAY|UNTIL|THROUGH|END|COVERAGE|EVENTS|PAYDAYS)))\s*=/gm;

// Other exports whose last entry is a limit.
const TABLES = {
  'alcohol-excise.mjs': { ALCOHOL_PERIODS: periods => formatDay(periods.at(-1).to) },
  'div7a.mjs': { DIV7A_PUBLISHED_RATES: rates => rates.at(-1)[0] },
  'fbt-ev-exemption.mjs': { FUEL_EFFICIENT_THRESHOLDS: thresholds => thresholds },
  'foreign-surcharge.mjs': { FIRB_FEES: fees => fees.year },
  'income-tax.mjs': { SURCHARGE_THRESHOLDS: thresholds => thresholds },
  'individual-offsets.mjs': { INVALID_CARER: amounts => [...amounts.keys()] },
  'payday-cashflow.mjs': { CASHFLOW_QUARTERS: quarters => Object.values(quarters) },
  'payg-withholding.mjs': { SCHEDULE_1: scales => scales },
  'take-home-pay.mjs': { SUPER_GUARANTEE: rates => rates },
};

// These work a year that has already finished, so the next year is due a year after the last one held.
const FINISHED_YEARS = {
  HELP_INDEXATION_YEARS: '05-31', // Debts are indexed each 1 June.
  INVALID_CARER: '06-30',
  LODGMENT_YEARS: '06-30',
  RELEASE_YEARS: '06-30',
};

// Calculators that stop on purpose, so their last year never becomes due.
const CLOSED = new Set(['CHARGE_YEARS']); // The excess concessional contributions charge, 2013-14 to 2020-21.

// Limits the code does not export, each with words that stay in the file only until the figures move on.
// Change the date here with the figures.
const fbtYear = 'FBT year ending 31 March 2027';
const SOUTHERN_LAND_TAX = 'the 2026 and 2027 land tax years in New South Wales and Victoria';
export const STATED = [
  { page: 'ato-penalties-interest', name: 'interest rates', until: '2027-03-31', file: 'assets/ato-penalties-interest.mjs', words: "TABLE_END = '2027-03-31'" },
  { page: 'income-tax', name: 'private health insurance rebate percentages', until: '2027-03-31', file: 'assets/private-health-rebate.mjs', words: '[32158, 24118, 16079]]],\n]);' },
  { page: 'fbt-expense-payment', name: fbtYear, until: '2027-03-31', file: '_includes/calculators/fbt-expense-payment.html', words: fbtYear },
  { page: 'fbt-loan', name: fbtYear, until: '2027-03-31', file: '_includes/calculators/fbt-loan.html', words: fbtYear },
  { page: 'fbt-property', name: fbtYear, until: '2027-03-31', file: '_includes/calculators/fbt-property.html', words: fbtYear },
  { page: 'land-tax', name: 'New South Wales, 2026 and 2027 land tax years', until: '2027-12-31', file: '_includes/calculators/land-tax.html', words: SOUTHERN_LAND_TAX,
    source: ['Revenue NSW: land tax thresholds and rates', 'https://www.revenue.nsw.gov.au/taxes-duties-levies-royalties/land-tax/understanding-land-tax/thresholds-and-rates'] },
  { page: 'land-tax', name: 'Victoria, 2026 and 2027 land tax years', until: '2027-12-31', file: '_includes/calculators/land-tax.html', words: SOUTHERN_LAND_TAX,
    source: ['State Revenue Office: land tax current rates', 'https://www.sro.vic.gov.au/about-us/rates-and-statistics/current-rates/land-tax-current-rates'] },
  { page: 'land-tax', name: 'other states and the ACT, 2026-27', until: '2027-06-30', file: '_includes/calculators/land-tax.html', words: 'and the 2026-27 financial year in Queensland' },
  { page: 'company-tax', name: 'income years of the return statement', until: '2027-06-30', file: 'assets/company-tax-statement.mjs', words: 'fy < 2021 || fy > 2027' },
  { page: 'div7a', name: 'benchmark rate for 2026-27', until: '2027-06-30', file: '_includes/calculators/div7a.html', words: 'id="div7a-year"><option value="2026-27" data-rate="8.77">' },
  { page: 'division-296', name: '2026-27', until: '2027-06-30', file: 'assets/division-296.mjs', words: 'Division 296 tax for 2026-27' },
  { page: 'fhss', name: 'contribution years', until: '2027-06-30', file: 'assets/fhss-contributions.mjs', words: "year > '2026-27'", source: null },
  { page: 'franking-account', name: 'income years', until: '2027-06-30', file: 'assets/franking-account.mjs', words: "!['2025-26', '2026-27'].includes(input.year)" },
  { page: 'payg-instalments', name: 'GDP adjustment for 2026-27', until: '2027-06-30', file: '_includes/calculators/payg-instalments.html', words: '5% for the 2026-27 income year' },
  { page: 'payroll-tax', name: '2026-27 thresholds and rates', until: '2027-06-30', file: 'assets/payroll-tax.mjs', words: 'export const PAYROLL_TAX_2026_27 =' },
  { page: 'pcg-2021-4-allocation', name: 'income years', until: '2027-06-30', file: '_includes/calculators/pcg-2021-4-allocation.html', words: 'tax rates</legend>\n<label><input type="radio" name="year" value="2026-27"' },
  { page: 'sgc-payday', name: 'paydays', until: '2027-06-30', file: 'assets/sgc-payday.mjs', words: "'a payday', '2026-07-01', '2027-06-30'" },
  { page: 'super-benefit-tax', name: 'super income stream withholding', until: '2027-06-30', file: 'assets/super-income-stream.mjs', words: "'2026-27': [538, 673, 1216] });" },
  { page: 'transfer-duty', name: 'New South Wales, 2026-27 rates', until: '2027-06-30', file: '_includes/calculators/transfer-duty.html', words: '2026-27 rates and the premium rate' },
  { page: 'trust-loss-tests', name: 'income years', until: '2027-06-30', file: '_includes/calculators/trust-loss-tests.html', words: '<option value="2027">2026-27</option></select>' },
  { page: 'unused-leave', name: '2026-27', until: '2027-06-30', file: 'assets/unused-leave.mjs', words: "text > '2027-06-30'" },
  { page: 'vehicle-class', name: 'car limit and luxury car tax thresholds', until: '2027-06-30', file: '_includes/calculators/vehicle-class.html', words: 'held and used</legend>\n<label><input type="radio" name="year" value="2026-27"' },
  { page: 'workers-compensation', name: '2026-27 policies', until: '2027-06-30', file: 'assets/workers-compensation.mjs', words: 'for a 2026-27 policy' },
];

// The page that uses an asset, where their names differ.
const PAGES = {
  'business-core.mjs': 'gic-payment-plan', 'calculator-state.mjs': 'income-tax', 'cgt-parcels.mjs': 'cgt', 'dasp-tax.mjs': 'super-benefit-tax',
  'div7a.mjs': 'div7a-schedule', 'excess-contributions.mjs': 'transfer-balance', 'fbt-ev-exemption.mjs': 'fbt-car', 'fbt-instalment.mjs': 'fbt-return',
  'fhss-contributions.mjs': 'fhss', 'foreign-income-tax-offset.mjs': 'income-tax', 'individual-offsets.mjs': 'income-tax',
  'minors-income.mjs': 'income-tax', 'non-commercial-losses.mjs': 'sole-trader', 'payg-withholding.mjs': 'take-home-pay',
  'withholding-schedule-1.mjs': 'take-home-pay',
  FBT_CAR_YEAR: 'fbt-car', FBT_DEBT_WAIVER_YEARS: 'fbt-debt-waiver', FBT_MEAL_YEAR: 'fbt-meal-entertainment',
  FBT_PARKING_YEAR: 'fbt-car-parking', FBT_RESIDUAL_YEAR: 'fbt-residual', ETP_YEAR: 'termination-payment',
};

// The official page to read first, as the calculator's page links it, by calculator or by a limit that
// needs another page. A limit without one draws on several, so the issue points to the sources on its own page.
const GIC = ['General interest charge (GIC) rates', 'https://www.ato.gov.au/tax-rates-and-codes/general-interest-charge-rates'];
const FBT = ['FBT rates and thresholds', 'https://www.ato.gov.au/tax-rates-and-codes/fringe-benefits-tax-rates-and-thresholds'];
export const SOURCES = {
  AGE_PENSION_YEARS: ['Income test for Age Pension', 'https://www.servicesaustralia.gov.au/income-test-for-age-pension'],
  ATO_PENALTY_YEARS: ['Penalty units', 'https://www.ato.gov.au/individuals-and-families/paying-the-ato/interest-and-penalties/penalties/penalty-units'],
  'age-pension': ['How much Age Pension you can get', 'https://www.servicesaustralia.gov.au/how-much-age-pension-you-can-get'],
  'alcohol-excise': ['Excise duty rates for alcohol', 'https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/excise-on-alcohol/excise-duty-rates-for-alcohol'],
  'asic-fees': ['Fee indexation', 'https://www.asic.gov.au/for-business-and-companies/forms-and-fees/all-fees/fee-indexation'],
  'ato-penalties-interest': GIC,
  'div7a-schedule': ['Division 7A benchmark interest rate', 'https://www.ato.gov.au/tax-rates-and-codes/division-7a-benchmark-interest-rate'],
  'fbt-car-parking': FBT, 'fbt-housing': FBT, 'fbt-lafha': FBT, 'fbt-loan': FBT,
  'fhss': ['Shortfall interest charge rates', 'https://www.ato.gov.au/tax-rates-and-codes/shortfall-interest-charge-rates'],
  'ftb-part-b': ['Family Tax Benefit Part B payment rates', 'https://www.servicesaustralia.gov.au/family-tax-benefit-part-b-payment-rates'],
  'fuel-tax-credits': ['Fuel tax credit rates for business', 'https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/incentives-and-concessions/fuel-schemes/fuel-tax-credits-business/rates-business'],
  'gic-payment-plan': GIC,
  'jobseeker-payment': ['A guide to Australian Government payments', 'https://www.servicesaustralia.gov.au/guide-to-australian-government-payments'],
  'luxury-car-tax': ['Luxury car tax rate and thresholds', 'https://www.ato.gov.au/tax-rates-and-codes/luxury-car-tax-rate-and-thresholds'],
  'rent-assistance': ['How much Rent Assistance you can get', 'https://www.servicesaustralia.gov.au/how-much-rent-assistance-you-can-get'],
};

/** The last day of a year named as 2026-27, or as the 4 digits of the year it ends in. */
export function yearEnd(label, name = '') {
  const text = String(label);
  const year = text.length === 4 ? text : String(Number(text.slice(0, 4)) + 1);
  if (name in FINISHED_YEARS) return `${Number(year) + 1}-${FINISHED_YEARS[name]}`;
  if (name.startsWith('FBT_')) return `${year}-03-31`;
  return `${year}-${name === 'VIC_PROPERTY_YEARS' ? '12-31' : '06-30'}`;
}

/** The last day a limit's value names, or null when it names none. */
function lastDay(value, name) {
  if (Array.isArray(value)) return value.map(item => lastDay(item, name)).filter(Boolean).sort((a, b) => a.localeCompare(b)).at(-1) ?? null;
  if (value !== null && typeof value === 'object') {
    return lastDay(value.to ?? value.until ?? value.ended ?? value.yearEnd ?? Object.keys(value), name);
  }
  const text = String(value);
  if (/^\d{4}-\d\d-\d\d$/.test(text)) return text;
  const [, first, second] = /^(20\d\d)(?:-(\d\d))?$/.exec(text) ?? [];
  return first && (!second || Number(second) === (Number(first) + 1) % 100) ? yearEnd(text, name) : null;
}

/** Every limit, in date order: { until, page, name, file, exported, source }. until is null for a name without a date. */
export async function limits() {
  const found = STATED.map(row => ({ ...row, exported: false }));
  for (const file of readdirSync(new URL('assets/', root)).filter(name => name.endsWith('.mjs'))) {
    const tables = TABLES[file] ?? {};
    const names = [...read(`assets/${file}`).matchAll(LIMIT_NAME)].map(match => match[1]).filter(name => !CLOSED.has(name));
    if (!names.length && !(file in TABLES) && file !== 'first-home-owner-grant.mjs') continue;
    const engine = await import(new URL(`assets/${file}`, root));
    const add = (name, until) => found.push({ until, page: PAGES[name] ?? PAGES[file] ?? file.slice(0, -4), name, file: `assets/${file}`, exported: true });
    for (const name of [...names, ...Object.keys(tables)]) add(name, lastDay((tables[name] ?? (value => value))(engine[name]), name));
    // Each grant's last rule. A rule that runs to 9999 has no end date.
    for (const { name, rules } of Object.values(engine.FHOG ?? {})) {
      if (rules.at(-1).to < '9999') add(`FHOG, ${name}`, rules.at(-1).to);
    }
  }
  return found.sort((a, b) => String(a.until).localeCompare(String(b.until)) || a.page.localeCompare(b.page));
}

// A page's heading, in its source or the built page.
const HEADING = /^(?:heading: "|.*<h1>)([^"<]+)/m;

/** The calculator's heading, from the page's source or the built page, and its address on the site. */
export function pageOf(slug) {
  const hub = ['business-calculators', 'individual-tax'].find(name => existsSync(new URL(`tools/${name}/${slug}/index.html`, root)));
  if (!hub) throw new Error(`No calculator page is named ${slug}.`);
  const [, heading] = HEADING.exec(read(`tools/${hub}/${slug}/index.html`));
  return { heading, url: `https://duguid.com.au/tools/${hub}/${slug}/` };
}

const longDate = date => new Intl.DateTimeFormat('en-AU', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date));

/** Each rate page with the last day of the period in its title: { until, heading, url, file, csv, next, source }. */
export function ratePages() {
  return readdirSync(new URL('rates/', root)).flatMap(slug => {
    // The announced measures are dated by their Budget, which ends no rate.
    if (slug === 'announced-not-yet-law' || !existsSync(new URL(`rates/${slug}/index.html`, root))) return [];
    // The whole table, not one year's copy. The list of rate changes has none.
    const name = readdirSync(new URL(`rates/${slug}/`, root)).find(entry => entry.endsWith('.csv') && !/-20\d\d-\d\d\.csv$/.test(entry));
    if (!name) return [];
    const [file, csv] = [`rates/${slug}/index.html`, `rates/${slug}/${name}`];
    const page = read(file);
    const [, month, year, incomeYear] = /(?:^title: "|<title>).*(?:([A-Z][a-z]+) (20\d\d)|(20\d\d-\d\d))\? /m.exec(page);
    const last = new Date(`1 ${month} ${year} UTC`);
    const until = incomeYear ? yearEnd(incomeYear) : new Date(last.setUTCMonth(last.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    // A row names its period by income year or by a date, after the state if it has one.
    const rows = [...read(csv).matchAll(/^(AU-\w+,)?(20\d\d-\d\d(?:-\d\d)?),.*?(https:[^,"]+)/gm)]
      .map(([, state, period, source]) => ({ state, day: period.length === 7 ? `${period.slice(0, 4)}-07-01` : period, source }));
    const newest = rows.map(row => row.day).sort((a, b) => a.localeCompare(b)).at(-1);
    const sources = new Set(rows.filter(row => row.state || row.day === newest).map(row => row.source));
    return [{ until, heading: HEADING.exec(page)[1], url: `https://duguid.com.au/rates/${slug}/`, file, csv,
      next: newest > until, source: sources.size === 1 ? [...sources][0] : null }];
  });
}

/** The issue's Markdown list of the limits and rate pages due on a day, or '' when there are none. */
export async function dueList(today) {
  const horizon = new Date(Date.parse(today) + NOTICE_DAYS * 86400000).toISOString().slice(0, 10);
  const isDue = ({ until }) => until && until <= horizon;
  const ends = until => `- ${until < today ? 'Ended' : 'Ends'} ${longDate(until)}:`;
  const calculators = (await limits()).filter(isDue).map(({ until, page, name, file, exported, source = SOURCES[name] ?? SOURCES[page] }) => {
    const { heading, url } = pageOf(page);
    return `${ends(until)} [${heading}](${url}), ${exported ? `\`${name}\`` : name}. `
      + `Read ${source ? `[${source[0]}](${source[1]})` : `the sources on [its page](${url})`}, then update \`${file}\`${exported ? '' : ' and `scripts/rate-limits.mjs`'}.\n`;
  });
  const pages = ratePages().filter(isDue).map(({ until, heading, url, file, csv, next, source }) =>
    `${ends(until)} [${heading}](${url}), the period this rate page states. `
      + `${next ? 'The next row is already' : 'No later row is'} in \`${csv}\`. `
      + `Read ${source ? `[the official source](${source})` : `the sources on [its page](${url})`}, then update \`${file}\`.\n`);
  return [...calculators, ...pages].join('');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const today = process.argv[2] ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Australia/Sydney' }).format(new Date());
  if (!isValidIsoDate(today) || process.argv.length > 3) throw new Error('Expected one optional date in YYYY-MM-DD format.');
  process.stdout.write(await dueList(today));
}
