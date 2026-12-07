// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

/**
 * Deterministic generator for rates/changelog/index.html from rates/rates.json.
 * Usage:
 *   node scripts/build-rates-changelog.mjs --write
 *   node scripts/build-rates-changelog.mjs --check
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RATES_JSON = resolve(ROOT, 'rates/rates.json');
const OUTPUT_PATH = resolve(ROOT, 'rates/changelog/index.html');
const DEFAULT_PATHS = { ratesJson: RATES_JSON, outputPath: OUTPUT_PATH };
const DEFAULT_IO = { mkdirSync, readFileSync, writeFileSync };
const GIC_CUTOFF = '2019-07-01';
const MONTHS = new Map([
  [1, 'January'], [2, 'February'], [3, 'March'], [4, 'April'],
  [5, 'May'], [6, 'June'], [7, 'July'], [8, 'August'],
  [9, 'September'], [10, 'October'], [11, 'November'], [12, 'December'],
]);

const JURISDICTION_LABELS = new Map([
  ['AU-NSW', 'New South Wales'],
  ['AU-VIC', 'Victoria'],
  ['AU-QLD', 'Queensland'],
  ['AU-WA', 'Western Australia'],
  ['AU-SA', 'South Australia'],
  ['AU-TAS', 'Tasmania'],
  ['AU-ACT', 'Australian Capital Territory'],
  ['AU-NT', 'Northern Territory'],
]);

const SOURCE_HOSTS = [
  ['ato.gov.au', 'ATO'],
  ['rba.gov.au', 'RBA'],
  ['legislation.gov.au', 'Federal Register of Legislation'],
  ['revenue.nsw.gov.au', 'Revenue NSW'],
  ['sro.vic.gov.au', 'SRO Victoria'],
  ['qro.qld.gov.au', 'Queensland Revenue Office'],
  ['wa.gov.au', 'RevenueWA'],
  ['revenuesa.sa.gov.au', 'RevenueSA'],
  ['sro.tas.gov.au', 'SRO Tasmania'],
  ['legislation.act.gov.au', 'ACT Legislation Register'],
  ['legislation.nt.gov.au', 'NT Legislation'],
];

/** @param {string} value */
export function escapeText(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** @param {string} iso */
export function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS.get(m)} ${y}`;
}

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
  return rows
    .filter((r) => Number(r.rate_percent) > 0)
    .sort((a, b) => Number(a.income_from) - Number(b.income_from))
    .map((r) => {
      const range = r.income_to
        ? `${formatDollars(r.income_from)} to ${formatDollars(r.income_to)}`
        : `over ${formatDollars(Number(r.income_from) - 1)}`;
      return `${r.rate_percent}% (${range})`;
    })
    .join('; ');
}

/** @param {Map<string, any>} byName @param {any[]} out */
function collectSimpleSeries(byName, out) {
  const sg = [...byName.get('super-guarantee').rows]
    .sort((a, b) => a.period_start.localeCompare(b.period_start));
  forEachStep(sg, (prev, curr) => {
    if (curr.general_sg_rate_percent !== prev.general_sg_rate_percent) {
      out.push({
        effectiveIso: curr.period_start,
        table: 'super-guarantee',
        label: 'Super guarantee rate',
        href: '/rates/super-guarantee/',
        before: `${prev.general_sg_rate_percent}%`,
        after: `${curr.general_sg_rate_percent}%`,
        sourceUrl: curr.source_url,
        sourceText: sourceLabel(curr.source_url),
        checkedAt: curr.checked_at,
      });
    }
  });

  const div7a = [...byName.get('div7a-benchmark-rate').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  forEachStep(div7a, (prev, curr) => {
    if (curr.benchmark_rate_percent !== prev.benchmark_rate_percent) {
      out.push({
        effectiveIso: incomeYearStart(curr.income_year),
        table: 'div7a-benchmark-rate',
        label: 'Division 7A benchmark interest rate',
        href: '/rates/div7a-benchmark-rate/',
        before: `${prev.benchmark_rate_percent}% (${prev.income_year})`,
        after: `${curr.benchmark_rate_percent}% (${curr.income_year})`,
        sourceUrl: curr.source_url,
        sourceText: sourceLabel(curr.source_url),
        checkedAt: curr.checked_at,
      });
    }
  });
}

/** @param {Map<string, any>} byName @param {any[]} out */
function collectCapSeries(byName, out) {
  const cpk = [...byName.get('cents-per-kilometre').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  forEachStep(cpk, (prev, curr) => {
    if (curr.cents_per_km !== prev.cents_per_km) {
      out.push({
        effectiveIso: incomeYearStart(curr.income_year),
        table: 'cents-per-kilometre',
        label: 'Cents per kilometre car expense rate',
        href: '/rates/cents-per-kilometre/',
        before: `${prev.cents_per_km} cents (${prev.income_year})`,
        after: `${curr.cents_per_km} cents (${curr.income_year})`,
        sourceUrl: curr.source_url,
        sourceText: sourceLabel(curr.source_url, curr.register_id),
        checkedAt: curr.checked_at,
      });
    }
  });

  const mcb = [...byName.get('maximum-contribution-base').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  const unitOf = (basis) => (basis === 'annual' ? 'year' : basis);
  forEachStep(mcb, (prev, curr) => {
    const prevText = `${formatDollars(prev.maximum_contribution_base)} per ${unitOf(prev.basis)}`;
    const currText = `${formatDollars(curr.maximum_contribution_base)} per ${unitOf(curr.basis)}`;
    if (prevText !== currText) {
      out.push({
        effectiveIso: incomeYearStart(curr.income_year),
        table: 'maximum-contribution-base',
        label: 'Maximum super contribution base',
        href: '/rates/maximum-contribution-base/',
        before: `${prevText} (${prev.income_year})`,
        after: `${currText} (${curr.income_year})`,
        sourceUrl: curr.source_url,
        sourceText: sourceLabel(curr.source_url),
        checkedAt: curr.checked_at,
      });
    }
  });

  const car = [...byName.get('car-limit').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  forEachStep(car, (prev, curr) => {
    if (curr.car_limit !== prev.car_limit) {
      out.push({
        effectiveIso: incomeYearStart(curr.income_year),
        table: 'car-limit',
        label: 'Car limit for depreciation',
        href: '/rates/car-limit/',
        before: `${formatDollars(prev.car_limit)} (${prev.income_year})`,
        after: `${formatDollars(curr.car_limit)} (${curr.income_year})`,
        sourceUrl: curr.source_url,
        sourceText: sourceLabel(curr.source_url),
        checkedAt: curr.checked_at,
      });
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
      out.push({
        effectiveIso: incomeYearStart(currYear),
        table: 'individual-income-tax-resident',
        label: 'Individual income tax rates (residents)',
        href: '/rates/individual-income-tax/',
        before: prevText,
        after: currText,
        sourceUrl: head.source_url,
        sourceText: sourceLabel(head.source_url),
        checkedAt: head.checked_at,
      });
    }
  });

  medicareRows.sort((a, b) => a.income_year.localeCompare(b.income_year));
  forEachStep(medicareRows, (prev, curr) => {
    const prevText = `${formatDollars(prev.income_from)} to ${formatDollars(prev.income_to)}`;
    const currText = `${formatDollars(curr.income_from)} to ${formatDollars(curr.income_to)}`;
    if (prevText !== currText) {
      out.push({
        effectiveIso: incomeYearStart(curr.income_year),
        table: 'individual-income-tax-medicare',
        label: 'Medicare levy low-income threshold (single)',
        href: '/rates/individual-income-tax/',
        before: `${prevText} (${prev.income_year})`,
        after: `${currText} (${curr.income_year})`,
        sourceUrl: curr.source_url,
        sourceText: sourceLabel(curr.source_url),
        checkedAt: curr.checked_at,
      });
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
      out.push({
        effectiveIso: incomeYearStart(currYear),
        table: 'study-loan-repayment',
        label: 'Study and training loan minimum threshold',
        href: '/rates/study-loan-repayment/',
        before: `${prev.text} (${prevYear})`,
        after: `${curr.text} (${currYear})`,
        sourceUrl: curr.sourceUrl,
        sourceText: sourceLabel(curr.sourceUrl),
        checkedAt: curr.checkedAt,
      });
    }
  });

  const gic = [...byName.get('general-interest-charge').rows]
    .sort((a, b) => a.quarter_start.localeCompare(b.quarter_start));
  forEachStep(gic, (prev, curr) => {
    if (curr.quarter_start >= GIC_CUTOFF && curr.annual_rate_percent !== prev.annual_rate_percent) {
      out.push({
        effectiveIso: curr.quarter_start,
        table: 'general-interest-charge',
        label: 'General interest charge (GIC) annual rate',
        href: '/rates/general-interest-charge/',
        before: `${prev.annual_rate_percent}%`,
        after: `${curr.annual_rate_percent}%`,
        sourceUrl: curr.source_url,
        sourceText: sourceLabel(curr.source_url),
        checkedAt: curr.checked_at,
      });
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
    const first = rows.at(0);
    const top = rows.reduce((best, r) => (Number(r.rate_percent) > Number(best.rate_percent) ? r : best), first);
    return {
      jurisdiction: JURISDICTION_LABELS.get(jur) ?? jur,
      inForceFrom: first.in_force_from,
      topRate: `${top.rate_percent}%`,
      sourceUrl: first.source_url,
      sourceText: sourceLabel(first.source_url),
      checkedAt: first.checked_at,
    };
  });
  transferDuty.sort((a, b) => b.inForceFrom.localeCompare(a.inForceFrom) || a.jurisdiction.localeCompare(b.jurisdiction));

  const fbt = byName.get('fbt-rate').rows.at(0);
  const payg = byName.get('payg-withholding').rows.at(0);
  return {
    fbt: {
      rate: `${fbt.fbt_rate_percent}%`,
      type1: fbt.type_1_gross_up,
      type2: fbt.type_2_gross_up,
      sourceUrl: fbt.source_url,
      sourceText: sourceLabel(fbt.source_url),
      checkedAt: fbt.checked_at,
    },
    payg: {
      appliesFrom: payg.applies_from,
      sourceUrl: payg.source_url,
      sourceText: sourceLabel(payg.source_url),
      checkedAt: payg.checked_at,
    },
    transferDuty,
  };
}

function renderHead() {
  return `---
---
<!DOCTYPE html>
<html lang="en-AU">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#000000" />
  <meta name="color-scheme" content="dark" />
  <title>Australian tax and duty rates changelog</title>
  <meta name="description" content="Chronological before-and-after record of enacted Australian tax, super, GIC, car limit and threshold changes generated from the verified rate tables." />
  <meta name="referrer" content="strict-origin-when-cross-origin" />
  <meta property="og:title" content="Australian tax and duty rates changelog" />
  <meta property="og:description" content="Chronological before-and-after record of enacted Australian tax, super, GIC, car limit and threshold changes generated from the verified rate tables." />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Ryan Duguid" />
  <meta property="og:locale" content="en_AU" />
  <meta property="og:url" content="https://duguid.com.au/rates/changelog/" />
  <meta property="og:image" content="https://duguid.com.au/assets/{{ site.data.social_cards.rates.output }}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:alt" content="{{ site.data.social_cards.rates.alt }}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="Australian tax and duty rates changelog" />
  <meta name="twitter:description" content="Chronological before-and-after record of enacted Australian tax, super, GIC, car limit and threshold changes generated from the verified rate tables." />
  <meta name="twitter:image" content="https://duguid.com.au/assets/{{ site.data.social_cards.rates.output }}" />
  <meta name="twitter:image:alt" content="{{ site.data.social_cards.rates.alt }}" />
  <link rel="canonical" href="https://duguid.com.au/rates/changelog/" />
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg" />
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/favicon-32.png" />
  <link rel="icon" type="image/png" sizes="48x48" href="/assets/favicon-48.png" />
  <link rel="icon" type="image/png" sizes="96x96" href="/assets/favicon-96.png" />
  <link rel="apple-touch-icon" href="/assets/favicon-180.png" />
  <link rel="alternate" type="text/plain" href="https://duguid.com.au/rates/changelog/index.txt" />
  <link rel="preload" href="/assets/fonts/Besley-SemiBold.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/assets/fonts/PublicSans-Regular.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/assets/fonts/SplineSansMono-Regular.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/assets/fonts/PublicSans-SemiBold.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="stylesheet" href="/assets/tokens.css?v={{ site.asset_version }}" />
  <link rel="stylesheet" href="/assets/site.css?v={{ site.asset_version }}" />
</head>`;
}

function renderJsonLd() {
  return `  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": "https://duguid.com.au/rates/changelog/#webpage",
        "url": "https://duguid.com.au/rates/changelog/",
        "name": "Australian tax and duty rates changelog",
        "description": "Chronological before-and-after record of enacted Australian tax, super, GIC, car limit and threshold changes generated from the verified rate tables.",
        "inLanguage": "en-AU",
        "datePublished": "2026-12-07",
        "dateModified": "2026-12-07",
        "license": "https://duguid.com.au/privacy/#licences",
        "isPartOf": { "@id": "https://duguid.com.au/#website" },
        "author": { "@id": "https://duguid.com.au/about/#person" },
        "publisher": { "@id": "https://duguid.com.au/about/#person" },
        "breadcrumb": { "@id": "https://duguid.com.au/rates/changelog/#breadcrumb" }
      },
      {
        "@type": "BreadcrumbList",
        "@id": "https://duguid.com.au/rates/changelog/#breadcrumb",
        "itemListElement": [
          { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://duguid.com.au/" },
          { "@type": "ListItem", "position": 2, "name": "Rates", "item": "https://duguid.com.au/rates/" },
          { "@type": "ListItem", "position": 3, "name": "Australian tax and duty rates changelog", "item": "https://duguid.com.au/rates/changelog/" }
        ]
      }
    ]
  }
  </script>`;
}

/** @param {any[]} changes */
function renderChangeRows(changes) {
  return changes
    .map(
      (c) =>
        `                <tr><th scope="row" class="nowrap"><time datetime="${c.effectiveIso}">${escapeText(formatDate(c.effectiveIso))}</time></th><td><a href="${c.href}">${escapeText(c.label)}</a></td><td>${escapeText(c.before)}</td><td>${escapeText(c.after)}</td><td><a href="${escapeText(c.sourceUrl)}">${escapeText(c.sourceText)}</a> (checked <time datetime="${c.checkedAt}">${escapeText(formatDate(c.checkedAt))}</time>)</td></tr>`,
    )
    .join('\n');
}

/** @param {any[]} duty */
function renderDutyRows(duty) {
  return duty
    .map(
      (d) =>
        `                <tr><th scope="row">${escapeText(d.jurisdiction)}</th><td class="nowrap"><time datetime="${d.inForceFrom}">${escapeText(formatDate(d.inForceFrom))}</time></td><td class="nowrap">${escapeText(d.topRate)}</td><td><a href="${escapeText(d.sourceUrl)}">${escapeText(d.sourceText)}</a> (checked <time datetime="${d.checkedAt}">${escapeText(formatDate(d.checkedAt))}</time>)</td></tr>`,
    )
    .join('\n');
}

/** @param {number} count @param {string} latestChecked */
function renderHeaderSection(count, latestChecked) {
  return [
    renderHead(),
    '<body>',
    '  <a class="skip-link" href="#main">Skip to content</a>',
    '{% include site-header.html %}',
    '  <main id="main" class="site-main">',
    '    <article class="article">',
    '      <header class="article-header site-shell">',
    '        <nav class="article-crumb" aria-label="Breadcrumb">',
    '          <ol>',
    '            <li><a href="/">Home</a></li>',
    '            <li><a href="/rates/">Rates</a></li>',
    '            <li aria-current="page">Australian tax and duty rates changelog</li>',
    '          </ol>',
    '        </nav>',
    '        <h1>Australian tax and duty rates changelog</h1>',
    `        <p class="short-answer">Chronological before-and-after record of ${count} enacted rate and threshold changes derived directly from <a href="/rates/rates.json">rates.json</a> and the 11 verified rate CSVs. Every figure matches its published table; announced proposals not yet law stay separate on <a href="/rates/announced-not-yet-law/">announced tax measures</a>.</p>`,
    `        <p class="page-meta">Published <time datetime="2026-12-07">7 December 2026</time>. Last reviewed <time datetime="2026-12-07">7 December 2026</time>. Latest rate-table source check <time datetime="${latestChecked}">${escapeText(formatDate(latestChecked))}</time>.</p>`,
    '      </header>',
    '      <div class="article-layout site-shell">',
    '        <nav class="article-toc" aria-label="On this page">',
    '          <p>On this page</p>',
    '          <a href="#rate-changes">Enacted rate and threshold changes</a>',
    '          <a href="#single-schedule-tables">Unchanged and single-schedule tables</a>',
    '          <a href="#related">Related</a>',
    '        </nav>',
    '        <div class="article-body">',
  ].join('\n');
}

/** @param {any[]} changes */
function renderChangesSection(changes) {
  return [
    '          <section aria-labelledby="rate-changes">',
    '            <h2 id="rate-changes">Enacted rate and threshold changes</h2>',
    '            <p>Each row records a step where a verified figure changed between consecutive periods in its CSV, newest effective date first. General interest charge (GIC) transitions start from 1 July 2019 to match the annual tables’ horizon; earlier quarterly GIC rates back to July 1999 remain in the <a href="/rates/general-interest-charge/">full GIC table</a>.</p>',
    '            <div class="table-scroll" role="region" aria-label="Enacted Australian tax and super rate changes" tabindex="0">',
    '              <table class="facts" aria-label="Enacted Australian tax and super rate changes">',
    '                <thead>',
    '                  <tr><th scope="col">Effective from</th><th scope="col">Rate or threshold</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Primary source</th></tr>',
    '                </thead>',
    '                <tbody>',
    renderChangeRows(changes),
    '                </tbody>',
    '              </table>',
    '            </div>',
    '          </section>',
  ].join('\n');
}

/** @param {Record<string, any>} single */
function renderSingleSection(single) {
  return [
    '          <section aria-labelledby="single-schedule-tables">',
    '            <h2 id="single-schedule-tables">Unchanged and single-schedule tables</h2>',
    '            <p>Three rate tables hold either unchanged values across every published year or a single effective schedule without an earlier baseline in their CSV:</p>',
    '            <ul>',
    `              <li><strong><a href="/rates/fbt-rate/">FBT rate and gross-up rates</a>:</strong> ${escapeText(single.fbt.rate)}, Type 1 gross-up ${escapeText(single.fbt.type1)} and Type 2 gross-up ${escapeText(single.fbt.type2)} stayed unchanged across every FBT year ending 31 March 2018 to 31 March 2027 (<a href="${escapeText(single.fbt.sourceUrl)}">${escapeText(single.fbt.sourceText)}</a>, checked <time datetime="${single.fbt.checkedAt}">${escapeText(formatDate(single.fbt.checkedAt))}</time>).</li>`,
    `              <li><strong><a href="/rates/payg-withholding/">PAYG withholding Schedule 1 coefficients</a>:</strong> current weekly coefficients for scales 1 to 3 apply from <time datetime="${single.payg.appliesFrom}">${escapeText(formatDate(single.payg.appliesFrom))}</time>, with no prior period in the CSV (<a href="${escapeText(single.payg.sourceUrl)}">${escapeText(single.payg.sourceText)}</a>, checked <time datetime="${single.payg.checkedAt}">${escapeText(formatDate(single.payg.checkedAt))}</time>).</li>`,
    '              <li><strong><a href="/rates/transfer-duty/">Transfer duty (stamp duty)</a>:</strong> general scales for all 8 states and territories, showing each jurisdiction’s current effective date and top general rate below.</li>',
    '            </ul>',
    '            <div class="table-scroll" role="region" aria-label="Current transfer duty scale effective dates by state and territory" tabindex="0">',
    '              <table class="facts" aria-label="Current transfer duty scale effective dates by state and territory">',
    '                <thead>',
    '                  <tr><th scope="col">Jurisdiction</th><th scope="col">Effective from</th><th scope="col">Top general rate</th><th scope="col">Primary source</th></tr>',
    '                </thead>',
    '                <tbody>',
    renderDutyRows(single.transferDuty),
    '                </tbody>',
    '              </table>',
    '            </div>',
    '          </section>',
  ].join('\n');
}

function renderClosingSection() {
  return [
    '          <section aria-labelledby="related">',
    '            <h2 id="related">Related</h2>',
    '            <ul class="related">',
    '              <li><a href="/rates/">All maintained Australian accounting rates</a></li>',
    '              <li><a href="/rates/rates.json">Combined rate tables JSON</a></li>',
    '              <li><a href="/rates/announced-not-yet-law/">Announced tax measures and enacted law</a></li>',
    '              <li><a href="/evidence/">Evidence behind the tools</a></li>',
    '              <li><a href="/changelog/">Site and tool release changelog</a></li>',
    '            </ul>',
    '          </section>',
    '        </div>',
    '      </div>',
    '    </article>',
    '  </main>',
    '{% include site-footer.html %}',
    renderJsonLd(),
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** @param {Record<string, any>} ratesData */
export function renderRatesChangelog(ratesData) {
  const changes = extractChanges(ratesData);
  const single = extractSingleSchedules(ratesData);
  const latestChecked = ratesData.checks.at(0).checked_at;
  return [
    renderHeaderSection(changes.length, latestChecked),
    renderChangesSection(changes),
    '',
    renderSingleSection(single),
    '',
    renderClosingSection(),
  ].join('\n');
}

/** @param {string[]} argv */
export function runCli(argv, paths = DEFAULT_PATHS, io = DEFAULT_IO) {
  const mode = argv.at(0);
  if (mode !== '--write' && mode !== '--check') {
    return { status: 2, message: 'Usage: node scripts/build-rates-changelog.mjs --write|--check' };
  }
  const ratesData = JSON.parse(io.readFileSync(paths.ratesJson, 'utf8'));
  const rendered = renderRatesChangelog(ratesData);
  if (mode === '--write') {
    io.mkdirSync(dirname(paths.outputPath), { recursive: true });
    io.writeFileSync(paths.outputPath, rendered, 'utf8');
    return { status: 0, message: `Wrote ${paths.outputPath}` };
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
  return { status: 0, message: `${paths.outputPath} is up to date` };
}

/* c8 ignore next 5 */
if (process.argv.at(1) && resolve(process.argv.at(1)) === fileURLToPath(import.meta.url)) {
  const result = runCli(process.argv.slice(2));
  process[result.status === 0 ? 'stdout' : 'stderr'].write(`${result.message}\n`);
  process.exitCode = result.status;
}
