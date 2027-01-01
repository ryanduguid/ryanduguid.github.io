// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STATED, SOURCES, dueList, limits, pageOf, ratePages, read, yearEnd } from './rate-limits.mjs';

const all = await limits();
const LISTED = '2026-12-24'; // The day the list was made; a file without a limit may name earlier dates.

// Dates in assets that end no calculator's coverage.
const NOT_LIMITS = new Map([
  ['business-core.mjs 2099-12-31', 'the last date a date field accepts'],
  ['finance-schedule.mjs 2099-12-31', 'the last date a date field accepts'],
  ['franking-account.mjs 2027-07-31', 'a due date that falls on a Saturday'],
  ['lease.mjs 2099-12-31', 'the last date a date field accepts'],
  ['long-service-leave.mjs 2099-12-31', 'the last date a date field accepts'],
  ['payday-cashflow.mjs 2027-07-28', 'the day the last quarter falls due'],
  ['private-health-rebate.mjs 2027-28', 'the year it refuses'],
  ['residential-vacancy-fee.mjs 2029-06-30', 'a date set by the law, not by when its rates were read'],
  ['sgc-payday.mjs 2031-06-30', 'the last date a date field accepts'],
  ['tax-estimate.mjs 2027-28', 'covered by the income tax years'],
  ['withholding-schedules.mjs 2026-27', 'covered by the withholding schedule years'],
]);

/** The quoted dates and years in an asset that neither its limits nor NOT_LIMITS account for. */
function unlisted(file, text, untils) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  const last = untils.toSorted().at(-1) ?? LISTED;
  const day = value => {
    if (value.length === 10) return value;
    if (value.length === 7 && Number(value.slice(5)) !== (Number(value.slice(2, 4)) + 1) % 100) return ''; // A month.
    return yearEnd(value, file.startsWith('fbt-') ? 'FBT_' : '');
  };
  const quoted = [...code.matchAll(/(['"`])(20\d\d(?:-\d\d){0,2})\1/g)].map(match => match[2]).filter(value => day(value) > last);
  // A plain number compared with a year, or at the start of a row.
  const numbers = [...code.matchAll(/(?:[<>]=? ?|\[)(202\d)\b(?=[,:); ])/g)].map(match => match[1]).filter(value => day(value) > last);
  // A constant can end one part of a calculator before the rest of it.
  const constants = [...code.matchAll(/\bconst (\w+) = (['"`])(20\d\d(?:-\d\d){1,2})\2/g)]
    .filter(([, name, , value]) => !/FROM|FIRST|START|READ/.test(name) && day(value) > LISTED && !untils.includes(day(value))).map(match => match[3]);
  return [...new Set([...quoted, ...numbers, ...constants])].filter(value => !NOT_LIMITS.has(`${file} ${value}`));
}

test('every dated limit in assets is read from the code or stated', () => {
  // Page and result modules show what an engine returns, and WebMCP modules describe it.
  const files = readdirSync(new URL('../assets/', import.meta.url)) // eslint-disable-line security/detect-non-literal-fs-filename -- a fixed folder of this repository
    .filter(file => file.endsWith('.mjs') && !file.startsWith('webmcp-') && !/-(?:page|result)\.mjs$/.test(file));
  for (const file of files) {
    const untils = all.filter(limit => limit.file === `assets/${file}` && limit.until).map(limit => limit.until);
    assert.deepEqual(unlisted(file, read(`assets/${file}`), untils), [], `${file}: add the limit to scripts/rate-limits.mjs, or say in NOT_LIMITS why it is not one`);
  }
});

test('every form with income years to choose has a dated limit', () => {
  for (const file of readdirSync(new URL('../_includes/calculators/', import.meta.url))) { // eslint-disable-line security/detect-non-literal-fs-filename -- a fixed folder of this repository
    if (!file.endsWith('.html') || !/<(?:option|input type="radio")[^>]* value="20\d\d/.test(read(`_includes/calculators/${file}`))) continue;
    const page = file === 'income-tax-form.html' ? 'income-tax' : file.slice(0, -5);
    assert.ok(all.some(limit => limit.page === page && limit.until), `${file}: add its last year to STATED in scripts/rate-limits.mjs`);
  }
});

test('a new dated limit is found in any of its forms', () => {
  assert.deepEqual(unlisted('new.mjs', "const RATES_TO = '2027-08-31';", []), ['2027-08-31']);
  assert.deepEqual(unlisted('new.mjs', "const COVERED = ['2026-27', '2027-28'];", []), ['2026-27', '2027-28']);
  assert.deepEqual(unlisted('new.mjs', "['2027-03-20', '2027-09-19', 5],", ['2027-03-19']), ['2027-03-20', '2027-09-19']);
  assert.deepEqual(unlisted('new.mjs', "export const PART_TO = '2027-01-31';", ['2027-06-30']), ['2027-01-31']);
  assert.deepEqual(unlisted('new.mjs', 'if (fy < 2018 || fy > 2027) refuse();', []), ['2027']);
  assert.deepEqual(unlisted('new.mjs', 'const RATE_ROWS = [[2026, 5], [2027, 6]];', []), ['2027']);
  assert.deepEqual(unlisted('new.mjs', "// '2030-06-30'\nconst RATES_FROM = '2027-01-01'; // '2030-06-30'", ['2027-06-30']), []);
});

test('an export named as a limit gives a date, or its calculator is stated', () => {
  assert.deepEqual(all.filter(limit => limit.until === null).map(limit => limit.name).toSorted(),
    ['DIVISION_296_YEAR', 'FBT_LOAN_YEAR', 'FRANKING_EVENTS']);
  for (const page of ['division-296', 'fbt-loan', 'franking-account']) assert.ok(STATED.some(row => row.page === page), page);
});

test('each stated limit still matches the words in its file', () => {
  for (const { file, words, name, page } of STATED) {
    assert.ok(read(file).includes(words), `${page}, ${name}: the figures moved, so change its date and words in scripts/rate-limits.mjs`);
  }
});

test('each limit has a calculator page, and each source is linked on that page', () => {
  for (const { page, until } of all) if (until) assert.match(pageOf(page).heading, /\w/);
  const form = page => read(`_includes/calculators/${page}.html`);
  for (const [key, [, url]] of Object.entries(SOURCES)) {
    const page = all.find(limit => limit.name === key)?.page ?? key;
    assert.ok(form(page).includes(`href="${url}"`), `${key}: ${url}`);
  }
  for (const { page, source } of STATED) if (source) assert.ok(form(page).includes(`href="${source[1]}"`), source[1]);
});

test('limits that end before 30 June are read', () => {
  const names = all.map(limit => limit.name);
  for (const name of ['JOBSEEKER_LAST', 'AGE_PENSION_LAST', 'RENT_ASSISTANCE_LAST', 'FTC_LAST_DAY', 'ALCOHOL_PERIODS',
    'GIC_PUBLISHED_THROUGH', 'LAST_SIC_DAY', 'FHOG_LAST', 'VIC_PROPERTY_YEARS']) assert.ok(names.includes(name), name);
});

test('year names end on the day their kind of year ends', () => {
  assert.equal(yearEnd('2026-27', 'LCT_YEARS'), '2027-06-30');
  assert.equal(yearEnd(2027, 'PARTNERSHIP_YEARS'), '2027-06-30');
  assert.equal(yearEnd('2026-27', 'FBT_DEBT_WAIVER_YEARS'), '2027-03-31');
  assert.equal(yearEnd('2027', 'VIC_PROPERTY_YEARS'), '2027-12-31');
  // A calculator for a finished year is due when the next year finishes.
  assert.equal(yearEnd('2025-26', 'LODGMENT_YEARS'), '2027-06-30');
  assert.equal(yearEnd('2025-26', 'HELP_INDEXATION_YEARS'), '2027-05-31');
});

test('the list starts 45 days before a limit, keeps it once past and leaves out calculators that stop on purpose', async () => {
  const { until } = all.find(limit => limit.name === 'AGE_PENSION_LAST');
  const before = days => new Date(Date.parse(until) - days * 86400000).toISOString().slice(0, 10);
  assert.doesNotMatch(await dueList(before(46)), /AGE_PENSION_LAST/);
  assert.match(await dueList(before(45)), /^- Ends .+\/age-pension\/\), `AGE_PENSION_LAST`\. Read \[.+\]\(https:.+\), then update `assets\/age-pension\.mjs`\.$/m);
  assert.match(await dueList(before(0)), /^- Ends .+`AGE_PENSION_LAST`/m);
  assert.match(await dueList(before(-1)), /^- Ended .+`AGE_PENSION_LAST`/m);
  assert.equal(await dueList('2025-01-01'), '');
  const everything = await dueList('2099-01-01');
  assert.doesNotMatch(everything, /CHARGE_YEARS|undefined|null|Invalid/);
  assert.ok(everything.length < 60_000, 'GitHub refuses an issue body over 65,536 characters');
});

test('the list names each rate page whose stated period ends, and whether its next row is in', async () => {
  const pages = ratePages();
  assert.equal(pages.length, 11); // Every rate table but the announced measures.
  for (const { until, file } of pages) assert.match(until, /^20\d\d-(?:03-31|06-30|09-30|12-31)$/, file);
  for (const { until, url, csv, next, source, file } of pages) {
    const day = days => new Date(Date.parse(until) + days * 86400000).toISOString().slice(0, 10);
    const line = async today => (await dueList(today)).split('\n').find(text => text.includes(`\`${csv}\``));
    assert.equal(await line(day(-46)), undefined, file);
    assert.ok((await line(day(-45))).startsWith('- Ends '), file);
    assert.ok((await line(day(0))).startsWith('- Ends '), file);
    const ended = await line(day(1));
    assert.ok(ended.startsWith('- Ended ') && ended.includes(`](${url})`), file);
    assert.ok(ended.includes(next ? 'The next row is already in' : 'No later row is in'), file);
    assert.ok(ended.includes(source ? `(${source})` : 'the sources on'), file);
  }
  const page = slug => pages.find(({ file }) => file === `rates/${slug}/index.html`);
  assert.ok(page('individual-income-tax').next || page('individual-income-tax').until > '2027-06-30'); // 2027-28 was enacted early.
  assert.equal(page('general-interest-charge').source, 'https://www.ato.gov.au/tax-rates-and-codes/general-interest-charge-rates');
  assert.equal(page('transfer-duty').source, null); // 8 revenue offices.
});

test('run as a script, it prints the list for today or a given day and refuses anything else', async () => {
  const script = fileURLToPath(new URL('rate-limits.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  assert.equal(run('2099-01-01').stdout, await dueList('2099-01-01'));
  assert.equal(run().status, 0);
  for (const args of [['2027-02-30'], ['2027-02-28', 'extra']]) assert.match(run(...args).stderr, /Expected one optional date/);
  assert.throws(() => pageOf('no-such-page'), /No calculator page is named no-such-page\./);
});
