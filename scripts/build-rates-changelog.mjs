// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

/**
 * Deterministic generator for rates/changelog/index.html from rates/rates.json.
 * Usage:
 *   node scripts/build-rates-changelog.mjs --write
 *   node scripts/build-rates-changelog.mjs --check
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeText, formatDate, renderDocumentHtml } from './rates-changelog-template.mjs';

export { escapeText, formatDate };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RATES_JSON = resolve(ROOT, 'rates/rates.json');
const OUTPUT_PATH = resolve(ROOT, 'rates/changelog/index.html');
const DEFAULT_PATHS = { ratesJson: RATES_JSON, outputPath: OUTPUT_PATH, root: ROOT };
const DEFAULT_IO = { mkdirSync, readdirSync, readFileSync, writeFileSync };
const EDITORIAL_DATES = { published: '2026-12-07', reviewed: '2026-12-15' };
const GIC_CUTOFF = '2019-07-01';
const INCOME_YEAR_RE = /^\d{4}-\d{2}$/;
const YEAR_PINNED_CSV_RE = /^[a-z0-9-]+-\d{4}-\d{2}\.csv$/;
const TABLE_LABELS = new Map([
  ['car-limit', 'Car limit for depreciation'],
  ['cents-per-kilometre', 'Cents per kilometre car expense rate'],
  ['div7a-benchmark-rate', 'Division 7A benchmark interest rate'],
  ['individual-income-tax', 'Individual income tax rates'],
  ['maximum-contribution-base', 'Maximum super contribution base'],
  ['study-loan-repayment', 'Study and training loan repayment thresholds'],
]);
const JURISDICTION_LABELS = new Map([
  ['AU-NSW', 'New South Wales'], ['AU-VIC', 'Victoria'],
  ['AU-QLD', 'Queensland'], ['AU-WA', 'Western Australia'],
  ['AU-SA', 'South Australia'], ['AU-TAS', 'Tasmania'],
  ['AU-ACT', 'Australian Capital Territory'], ['AU-NT', 'Northern Territory'],
]);
const SOURCE_HOSTS = [
  ['ato.gov.au', 'ATO'], ['rba.gov.au', 'RBA'],
  ['legislation.gov.au', 'Federal Register of Legislation'],
  ['revenue.nsw.gov.au', 'Revenue NSW'], ['sro.vic.gov.au', 'SRO Victoria'],
  ['qro.qld.gov.au', 'Queensland Revenue Office'], ['wa.gov.au', 'RevenueWA'],
  ['revenuesa.sa.gov.au', 'RevenueSA'], ['sro.tas.gov.au', 'SRO Tasmania'],
  ['legislation.act.gov.au', 'ACT Legislation Register'],
  ['legislation.nt.gov.au', 'NT Legislation'],
];

/** @param {string} incomeYear */
export function incomeYearStart(incomeYear) {
  return `${incomeYear.slice(0, 4)}-07-01`;
}

/** @param {string|number} raw */
export function formatDollars(raw) {
  return `$${Number(raw).toLocaleString('en-AU')}`;
}

/** @param {string} url @param {string} [extra] */
export function sourceLabel(url, extra = '') {
  const host = new URL(url).hostname;
  const hit = SOURCE_HOSTS.find(([needle]) => host.includes(needle));
  const base = hit ? hit.at(1) : host;
  return extra ? `${base} (${extra})` : base;
}

/** @template T @param {T[]} items @param {(prev: T, curr: T) => void} fn */
function forEachStep(items, fn) {
  let prev = null;
  for (const curr of items) {
    if (prev !== null) fn(prev, curr);
    prev = curr;
  }
}

/** @param {Record<string, string>[]} rows */
function formatTaxSchedule(rows) {
  return [...rows]
    .sort((a, b) => Number(a.income_from) - Number(b.income_from))
    .map((r) => {
      const range = r.income_to
        ? `${formatDollars(r.income_from)} to ${formatDollars(r.income_to)}`
        : `over ${formatDollars(Number(r.income_from) - 1)}`;
      return `${r.rate_percent}% (${range})`;
    })
    .join('; ');
}

/** @param {Record<string, string>} entry */
function makeChange(entry) {
  return {
    effectiveIso: entry.effectiveIso,
    table: entry.table,
    label: entry.label,
    href: entry.href,
    before: entry.before,
    after: entry.after,
    sourceUrl: entry.sourceUrl,
    sourceText: sourceLabel(entry.sourceUrl, entry.extra ?? ''),
    checkedAt: entry.checkedAt,
  };
}

/** @param {Map<string, any>} byName @param {any[]} out */
function collectSimpleSeries(byName, out) {
  const sg = [...byName.get('super-guarantee').rows]
    .sort((a, b) => a.period_start.localeCompare(b.period_start));
  forEachStep(sg, (prev, curr) => {
    if (curr.general_sg_rate_percent !== prev.general_sg_rate_percent) {
      out.push(makeChange({
        effectiveIso: curr.period_start, table: 'super-guarantee', label: 'Super guarantee rate',
        href: '/rates/super-guarantee/', before: `${prev.general_sg_rate_percent}%`,
        after: `${curr.general_sg_rate_percent}%`, sourceUrl: curr.source_url, checkedAt: curr.checked_at,
      }));
    }
  });
  const div7a = [...byName.get('div7a-benchmark-rate').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  forEachStep(div7a, (prev, curr) => {
    if (curr.benchmark_rate_percent !== prev.benchmark_rate_percent) {
      out.push(makeChange({
        effectiveIso: incomeYearStart(curr.income_year), table: 'div7a-benchmark-rate',
        label: 'Division 7A benchmark interest rate', href: '/rates/div7a-benchmark-rate/',
        before: `${prev.benchmark_rate_percent}% (${prev.income_year})`,
        after: `${curr.benchmark_rate_percent}% (${curr.income_year})`,
        sourceUrl: curr.source_url, checkedAt: curr.checked_at,
      }));
    }
  });
}

/** @param {Map<string, any>} byName @param {any[]} out */
function collectCapSeries(byName, out) {
  const cpk = [...byName.get('cents-per-kilometre').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  forEachStep(cpk, (prev, curr) => {
    if (curr.cents_per_km !== prev.cents_per_km) {
      out.push(makeChange({
        effectiveIso: incomeYearStart(curr.income_year), table: 'cents-per-kilometre',
        label: 'Cents per kilometre car expense rate', href: '/rates/cents-per-kilometre/',
        before: `${prev.cents_per_km} cents (${prev.income_year})`,
        after: `${curr.cents_per_km} cents (${curr.income_year})`,
        sourceUrl: curr.source_url, checkedAt: curr.checked_at, extra: curr.register_id,
      }));
    }
  });
  const mcb = [...byName.get('maximum-contribution-base').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  const unitOf = (basis) => (basis === 'annual' ? 'year' : basis);
  forEachStep(mcb, (prev, curr) => {
    const prevText = `${formatDollars(prev.maximum_contribution_base)} per ${unitOf(prev.basis)}`;
    const currText = `${formatDollars(curr.maximum_contribution_base)} per ${unitOf(curr.basis)}`;
    if (prevText !== currText) {
      out.push(makeChange({
        effectiveIso: incomeYearStart(curr.income_year), table: 'maximum-contribution-base',
        label: 'Maximum super contribution base', href: '/rates/maximum-contribution-base/',
        before: `${prevText} (${prev.income_year})`, after: `${currText} (${curr.income_year})`,
        sourceUrl: curr.source_url, checkedAt: curr.checked_at,
      }));
    }
  });
  const car = [...byName.get('car-limit').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  forEachStep(car, (prev, curr) => {
    if (curr.car_limit !== prev.car_limit) {
      out.push(makeChange({
        effectiveIso: incomeYearStart(curr.income_year), table: 'car-limit',
        label: 'Car limit for depreciation', href: '/rates/car-limit/',
        before: `${formatDollars(prev.car_limit)} (${prev.income_year})`,
        after: `${formatDollars(curr.car_limit)} (${curr.income_year})`,
        sourceUrl: curr.source_url, checkedAt: curr.checked_at,
      }));
    }
  });
}

/** @param {Map<string, any>} byName @param {any[]} out */
function collectIncomeTaxSeries(byName, out) {
  /** @type {Map<string, any[]>} */
  const taxByYear = new Map();
  /** @type {any[]} */
  const medicareRows = [];
  for (const row of byName.get('individual-income-tax').rows) {
    if (row.component === 'resident_tax') {
      const list = taxByYear.get(row.income_year) ?? [];
      list.push(row);
      taxByYear.set(row.income_year, list);
    } else if (row.component === 'medicare_levy_low_income_single') {
      medicareRows.push(row);
    }
  }
  const taxYears = [...taxByYear.keys()].sort((a, b) => a.localeCompare(b));
  forEachStep(taxYears, (prevYear, currYear) => {
    const prevText = formatTaxSchedule(taxByYear.get(prevYear));
    const currRows = taxByYear.get(currYear);
    const currText = formatTaxSchedule(currRows);
    const head = currRows.at(0);
    if (prevText !== currText) {
      out.push(makeChange({
        effectiveIso: incomeYearStart(currYear), table: 'individual-income-tax-resident',
        label: 'Individual income tax rates (residents)', href: '/rates/individual-income-tax/',
        before: prevText, after: currText, sourceUrl: head.source_url, checkedAt: head.checked_at,
      }));
    }
  });
  medicareRows.sort((a, b) => a.income_year.localeCompare(b.income_year));
  forEachStep(medicareRows, (prev, curr) => {
    const prevText = `${formatDollars(prev.income_from)} to ${formatDollars(prev.income_to)}`;
    const currText = `${formatDollars(curr.income_from)} to ${formatDollars(curr.income_to)}`;
    if (prevText !== currText) {
      out.push(makeChange({
        effectiveIso: incomeYearStart(curr.income_year), table: 'individual-income-tax-medicare',
        label: 'Medicare levy low-income threshold (single)', href: '/rates/individual-income-tax/',
        before: `${prevText} (${prev.income_year})`, after: `${currText} (${curr.income_year})`,
        sourceUrl: curr.source_url, checkedAt: curr.checked_at,
      }));
    }
  });
}

/** @param {Map<string, any>} byName @param {any[]} out */
function collectStudyAndGicSeries(byName, out) {
  /** @type {Map<string, any[]>} */
  const studyByYear = new Map();
  for (const row of byName.get('study-loan-repayment').rows) {
    const list = studyByYear.get(row.income_year) ?? [];
    list.push(row);
    studyByYear.set(row.income_year, list);
  }
  const studyYears = [...studyByYear.keys()].sort((a, b) => a.localeCompare(b));
  const summariseStudy = (rows) => {
    const nil = rows.find((r) => r.basis === 'nil');
    const hasMarginal = rows.some((r) => r.basis === 'marginal');
    return {
      text: `${formatDollars(nil.repayment_income_to)} (${hasMarginal ? 'marginal system' : 'whole-income system'})`,
      sourceUrl: nil.source_url,
      checkedAt: nil.checked_at,
    };
  };
  forEachStep(studyYears, (prevYear, currYear) => {
    const prev = summariseStudy(studyByYear.get(prevYear));
    const curr = summariseStudy(studyByYear.get(currYear));
    if (prev.text !== curr.text) {
      out.push(makeChange({
        effectiveIso: incomeYearStart(currYear), table: 'study-loan-repayment',
        label: 'Study and training loan minimum threshold', href: '/rates/study-loan-repayment/',
        before: `${prev.text} (${prevYear})`, after: `${curr.text} (${currYear})`,
        sourceUrl: curr.sourceUrl, checkedAt: curr.checkedAt,
      }));
    }
  });
  const gic = [...byName.get('general-interest-charge').rows]
    .sort((a, b) => a.quarter_start.localeCompare(b.quarter_start));
  forEachStep(gic, (prev, curr) => {
    if (curr.quarter_start >= GIC_CUTOFF && curr.annual_rate_percent !== prev.annual_rate_percent) {
      out.push(makeChange({
        effectiveIso: curr.quarter_start, table: 'general-interest-charge',
        label: 'General interest charge (GIC) annual rate', href: '/rates/general-interest-charge/',
        before: `${prev.annual_rate_percent}%`, after: `${curr.annual_rate_percent}%`,
        sourceUrl: curr.source_url, checkedAt: curr.checked_at,
      }));
    }
  });
}

/** @param {Record<string, any>} ratesData */
export function extractChanges(ratesData) {
  const byName = new Map(ratesData.tables.map((t) => [t.table, t]));
  /** @type {any[]} */
  const changes = [];
  collectSimpleSeries(byName, changes);
  collectCapSeries(byName, changes);
  collectIncomeTaxSeries(byName, changes);
  collectStudyAndGicSeries(byName, changes);
  changes.sort((a, b) => b.effectiveIso.localeCompare(a.effectiveIso) || a.table.localeCompare(b.table));
  return changes;
}

/** @param {Record<string, any>} ratesData */
export function extractSingleSchedules(ratesData) {
  const byName = new Map(ratesData.tables.map((t) => [t.table, t]));
  /** @type {Map<string, any[]>} */
  const byJur = new Map();
  for (const row of byName.get('transfer-duty').rows) {
    const list = byJur.get(row.jurisdiction) ?? [];
    list.push(row);
    byJur.set(row.jurisdiction, list);
  }
  const transferDuty = [...byJur.entries()].map(([jur, rows]) => {
    const sorted = [...rows].sort((a, b) => Number(a.value_over) - Number(b.value_over));
    const latest = sorted.reduce(
      (best, r) => (
        r.in_force_from > best.in_force_from
          || (r.in_force_from === best.in_force_from && r.checked_at > best.checked_at)
          ? r
          : best
      ),
      sorted.at(0),
    );
    const peak = sorted.reduce(
      (best, r) => (Number(r.rate_percent) > Number(best.rate_percent) ? r : best),
      sorted.at(0),
    );
    const unbounded = sorted.find((r) => r.value_to === '') ?? sorted.at(-1);
    const topRate = peak !== unbounded && unbounded.rule === 'whole-value'
      ? `${peak.rate_percent}% marginal (${formatDollars(Number(peak.value_over) + 1)} to ${formatDollars(peak.value_to)}); ${unbounded.rate_percent}% flat over ${formatDollars(unbounded.value_over)}`
      : `${peak.rate_percent}%`;
    return {
      jurisdiction: JURISDICTION_LABELS.get(jur) ?? jur,
      inForceFrom: latest.in_force_from,
      topRate,
      sourceUrl: latest.source_url,
      sourceText: sourceLabel(latest.source_url),
      checkedAt: latest.checked_at,
    };
  });
  transferDuty.sort((a, b) => b.inForceFrom.localeCompare(a.inForceFrom) || a.jurisdiction.localeCompare(b.jurisdiction));
  const fbt = byName.get('fbt-rate').rows.at(0);
  const payg = byName.get('payg-withholding').rows.at(0);
  return {
    fbt: {
      rate: `${fbt.fbt_rate_percent}%`, type1: fbt.type_1_gross_up, type2: fbt.type_2_gross_up,
      sourceUrl: fbt.source_url, sourceText: sourceLabel(fbt.source_url), checkedAt: fbt.checked_at,
    },
    payg: {
      appliesFrom: payg.applies_from,
      sourceUrl: payg.source_url, sourceText: sourceLabel(payg.source_url), checkedAt: payg.checked_at,
    },
    transferDuty,
  };
}

/** @param {Record<string, any>} ratesData */
export function extractYearPinnedSummary(ratesData) {
  const summary = [];
  for (const entry of ratesData.tables) {
    const years = [...new Set(
      entry.rows
        .map((r) => r.income_year)
        .filter((y) => typeof y === 'string' && INCOME_YEAR_RE.test(y)),
    )].sort((a, b) => b.localeCompare(a));
    if (years.length === 0) continue;
    summary.push({
      table: entry.table,
      label: TABLE_LABELS.get(entry.table) ?? entry.table,
      pageHref: `/rates/${entry.table}/`,
      sourceRel: new URL(entry.csv).pathname.replace(/^\//, ''),
      years: years.map((year) => ({
        year,
        filename: `${entry.table}-${year}.csv`,
        relPath: `rates/${entry.table}/${entry.table}-${year}.csv`,
        href: `/rates/${entry.table}/${entry.table}-${year}.csv`,
      })),
    });
  }
  summary.sort((a, b) => a.table.localeCompare(b.table));
  return summary;
}

/** @param {Record<string, any>} ratesData */
export function buildYearPinnedCsvs(ratesData, root = ROOT, io = DEFAULT_IO) {
  const files = [];
  for (const entry of extractYearPinnedSummary(ratesData)) {
    const sourceText = io.readFileSync(resolve(root, entry.sourceRel), 'utf8').replaceAll('\r\n', '\n');
    const lines = sourceText.split('\n').filter((line) => line.length > 0);
    const header = lines.at(0);
    /** @type {Map<string, string[]>} */
    const byYear = new Map();
    for (const line of lines.slice(1)) {
      const year = line.slice(0, line.indexOf(','));
      const list = byYear.get(year) ?? [];
      list.push(line);
      byYear.set(year, list);
    }
    for (const item of entry.years) {
      const rows = byYear.get(item.year);
      files.push({
        ...item,
        table: entry.table,
        sourceRel: entry.sourceRel,
        content: `${header}\n${rows.join('\n')}\n`,
      });
    }
  }
  return files;
}

/** @param {Record<string, any>} ratesData */
export function renderRatesChangelogHtml(ratesData) {
  const changes = extractChanges(ratesData);
  const single = extractSingleSchedules(ratesData);
  const yearPinned = extractYearPinnedSummary(ratesData);
  const latestChecked = ratesData.checks.reduce(
    (max, item) => (item.checked_at > max ? item.checked_at : max),
    '',
  );
  return renderDocumentHtml(changes, single, yearPinned, {
    editorial: EDITORIAL_DATES, latestChecked, tableCount: ratesData.tables.length,
  });
}

/** @param {any[]} yearCsvs @param {string} root @param {typeof DEFAULT_IO} io */
function checkYearPinnedCsvs(yearCsvs, root, io) {
  /** @type {Map<string, Set<string>>} */
  const expectedByTable = new Map();
  for (const file of yearCsvs) {
    const names = expectedByTable.get(file.table) ?? new Set();
    names.add(file.filename);
    expectedByTable.set(file.table, names);
    let actual = '';
    try {
      actual = io.readFileSync(resolve(root, file.relPath), 'utf8');
    } catch {
      return { status: 1, message: `${file.relPath} is missing; run --write` };
    }
    if (actual !== file.content) {
      return { status: 1, message: `${file.relPath} is out of date; run --write` };
    }
  }
  for (const [table, expectedNames] of expectedByTable) {
    for (const name of io.readdirSync(resolve(root, 'rates', table))) {
      if (YEAR_PINNED_CSV_RE.test(name) && !expectedNames.has(name)) {
        return { status: 1, message: `rates/${table}/${name} is stale; remove it` };
      }
    }
  }
  return null;
}

/** @param {string[]} argv */
export function runCli(argv, paths = DEFAULT_PATHS, io = DEFAULT_IO) {
  const mode = argv.at(0);
  if (mode !== '--write' && mode !== '--check') {
    return { status: 2, message: 'Usage: node scripts/build-rates-changelog.mjs --write|--check' };
  }
  const root = paths.root ?? ROOT;
  const ratesData = JSON.parse(io.readFileSync(paths.ratesJson, 'utf8'));
  const rendered = renderRatesChangelogHtml(ratesData);
  const yearCsvs = buildYearPinnedCsvs(ratesData, root, io);
  if (mode === '--write') {
    io.mkdirSync(dirname(paths.outputPath), { recursive: true });
    io.writeFileSync(paths.outputPath, rendered, 'utf8');
    for (const file of yearCsvs) {
      const target = resolve(root, file.relPath);
      io.mkdirSync(dirname(target), { recursive: true });
      io.writeFileSync(target, file.content, 'utf8');
    }
    return { status: 0, message: `Wrote ${paths.outputPath} and ${yearCsvs.length} year-pinned CSVs` };
  }
  let existing = '';
  try {
    existing = io.readFileSync(paths.outputPath, 'utf8');
  } catch {
    return { status: 1, message: `${paths.outputPath} is missing; run --write` };
  }
  if (existing !== rendered) {
    return { status: 1, message: `${paths.outputPath} is out of date; run --write` };
  }
  const csvCheck = checkYearPinnedCsvs(yearCsvs, root, io);
  if (csvCheck !== null) return csvCheck;
  return { status: 0, message: `${paths.outputPath} and ${yearCsvs.length} year-pinned CSVs are up to date` };
}

/* c8 ignore next 5 */
if (process.argv.at(1) && resolve(process.argv.at(1)) === fileURLToPath(import.meta.url)) {
  const result = runCli(process.argv.slice(2));
  process[result.status === 0 ? 'stdout' : 'stderr'].write(`${result.message}\n`);
  process.exitCode = result.status;
}
