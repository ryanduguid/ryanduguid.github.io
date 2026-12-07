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
const OUTPUT_HTML = resolve(ROOT, 'rates/changelog/index.html');
const GIC_CUTOFF = '2019-07-01';
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const JURISDICTION_LABELS = {
  'AU-NSW': 'New South Wales',
  'AU-VIC': 'Victoria',
  'AU-QLD': 'Queensland',
  'AU-WA': 'Western Australia',
  'AU-SA': 'South Australia',
  'AU-TAS': 'Tasmania',
  'AU-ACT': 'Australian Capital Territory',
  'AU-NT': 'Northern Territory',
};

/** @param {string} value */
export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** @param {string} iso */
export function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** @param {string} incomeYear */
export function incomeYearStart(incomeYear) {
  return `${incomeYear.slice(0, 4)}-07-01`;
}

/** @param {string|number} raw */
export function formatDollars(raw) {
  const num = Number(raw);
  return `$${num.toLocaleString('en-AU')}`;
}

/** @param {string} url @param {string} [extra] */
export function sourceLabel(url, extra = '') {
  const host = new URL(url).hostname;
  const base = host.includes('ato.gov.au') ? 'ATO'
    : host.includes('rba.gov.au') ? 'RBA'
      : host.includes('legislation.gov.au') ? 'Federal Register of Legislation'
        : host.includes('revenue.nsw.gov.au') ? 'Revenue NSW'
          : host.includes('sro.vic.gov.au') ? 'SRO Victoria'
            : host.includes('qro.qld.gov.au') ? 'Queensland Revenue Office'
              : host.includes('wa.gov.au') ? 'RevenueWA'
                : host.includes('revenuesa.sa.gov.au') ? 'RevenueSA'
                  : host.includes('sro.tas.gov.au') ? 'SRO Tasmania'
                    : host.includes('legislation.act.gov.au') ? 'ACT Legislation Register'
                      : host.includes('legislation.nt.gov.au') ? 'NT Legislation'
                        : host;
  return extra ? `${base} (${extra})` : base;
}

/** @param {Record<string, string>[]} rows */
function formatTaxSchedule(rows) {
  const bands = rows
    .filter((r) => Number(r.rate_percent) > 0)
    .sort((a, b) => Number(a.income_from) - Number(b.income_from));
  return bands
    .map((r) => {
      const range = r.income_to
        ? `${formatDollars(r.income_from)} to ${formatDollars(r.income_to)}`
        : `over ${formatDollars(Number(r.income_from) - 1)}`;
      return `${r.rate_percent}% (${range})`;
    })
    .join('; ');
}

/** @param {Record<string, any>} ratesData */
export function extractChanges(ratesData) {
  /** @type {Map<string, any>} */
  const byName = new Map(ratesData.tables.map((t) => [t.table, t]));
  /** @type {Array<{effectiveIso: string, table: string, label: string, href: string, before: string, after: string, sourceUrl: string, sourceText: string, checkedAt: string}>} */
  const changes = [];

  const sg = [...byName.get('super-guarantee').rows]
    .sort((a, b) => a.period_start.localeCompare(b.period_start));
  for (let i = 1; i < sg.length; i += 1) {
    if (sg[i].general_sg_rate_percent !== sg[i - 1].general_sg_rate_percent) {
      changes.push({
        effectiveIso: sg[i].period_start,
        table: 'super-guarantee',
        label: 'Super guarantee rate',
        href: '/rates/super-guarantee/',
        before: `${sg[i - 1].general_sg_rate_percent}%`,
        after: `${sg[i].general_sg_rate_percent}%`,
        sourceUrl: sg[i].source_url,
        sourceText: sourceLabel(sg[i].source_url),
        checkedAt: sg[i].checked_at,
      });
    }
  }

  const div7a = [...byName.get('div7a-benchmark-rate').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  for (let i = 1; i < div7a.length; i += 1) {
    if (div7a[i].benchmark_rate_percent !== div7a[i - 1].benchmark_rate_percent) {
      changes.push({
        effectiveIso: incomeYearStart(div7a[i].income_year),
        table: 'div7a-benchmark-rate',
        label: 'Division 7A benchmark interest rate',
        href: '/rates/div7a-benchmark-rate/',
        before: `${div7a[i - 1].benchmark_rate_percent}% (${div7a[i - 1].income_year})`,
        after: `${div7a[i].benchmark_rate_percent}% (${div7a[i].income_year})`,
        sourceUrl: div7a[i].source_url,
        sourceText: sourceLabel(div7a[i].source_url),
        checkedAt: div7a[i].checked_at,
      });
    }
  }

  const cpk = [...byName.get('cents-per-kilometre').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  for (let i = 1; i < cpk.length; i += 1) {
    if (cpk[i].cents_per_km !== cpk[i - 1].cents_per_km) {
      changes.push({
        effectiveIso: incomeYearStart(cpk[i].income_year),
        table: 'cents-per-kilometre',
        label: 'Cents per kilometre car expense rate',
        href: '/rates/cents-per-kilometre/',
        before: `${cpk[i - 1].cents_per_km} cents (${cpk[i - 1].income_year})`,
        after: `${cpk[i].cents_per_km} cents (${cpk[i].income_year})`,
        sourceUrl: cpk[i].source_url,
        sourceText: sourceLabel(cpk[i].source_url, cpk[i].register_id),
        checkedAt: cpk[i].checked_at,
      });
    }
  }

  const mcb = [...byName.get('maximum-contribution-base').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  const unitOf = (basis) => (basis === 'annual' ? 'year' : basis);
  for (let i = 1; i < mcb.length; i += 1) {
    const prev = `${formatDollars(mcb[i - 1].maximum_contribution_base)} per ${unitOf(mcb[i - 1].basis)}`;
    const curr = `${formatDollars(mcb[i].maximum_contribution_base)} per ${unitOf(mcb[i].basis)}`;
    if (prev !== curr) {
      changes.push({
        effectiveIso: incomeYearStart(mcb[i].income_year),
        table: 'maximum-contribution-base',
        label: 'Maximum super contribution base',
        href: '/rates/maximum-contribution-base/',
        before: `${prev} (${mcb[i - 1].income_year})`,
        after: `${curr} (${mcb[i].income_year})`,
        sourceUrl: mcb[i].source_url,
        sourceText: sourceLabel(mcb[i].source_url),
        checkedAt: mcb[i].checked_at,
      });
    }
  }

  const car = [...byName.get('car-limit').rows]
    .sort((a, b) => a.income_year.localeCompare(b.income_year));
  for (let i = 1; i < car.length; i += 1) {
    if (car[i].car_limit !== car[i - 1].car_limit) {
      changes.push({
        effectiveIso: incomeYearStart(car[i].income_year),
        table: 'car-limit',
        label: 'Car limit for depreciation',
        href: '/rates/car-limit/',
        before: `${formatDollars(car[i - 1].car_limit)} (${car[i - 1].income_year})`,
        after: `${formatDollars(car[i].car_limit)} (${car[i].income_year})`,
        sourceUrl: car[i].source_url,
        sourceText: sourceLabel(car[i].source_url),
        checkedAt: car[i].checked_at,
      });
    }
  }

  const iitRows = byName.get('individual-income-tax').rows;
  /** @type {Map<string, any[]>} */
  const taxByYear = new Map();
  /** @type {any[]} */
  const medicareRows = [];
  for (const row of iitRows) {
    if (row.component === 'resident_tax') {
      const list = taxByYear.get(row.income_year) ?? [];
      list.push(row);
      taxByYear.set(row.income_year, list);
    } else if (row.component === 'medicare_levy_low_income_single') {
      medicareRows.push(row);
    }
  }
  const taxYears = [...taxByYear.keys()].sort();
  for (let i = 1; i < taxYears.length; i += 1) {
    const prevText = formatTaxSchedule(taxByYear.get(taxYears[i - 1]));
    const currRows = taxByYear.get(taxYears[i]);
    const currText = formatTaxSchedule(currRows);
    if (prevText !== currText) {
      changes.push({
        effectiveIso: incomeYearStart(taxYears[i]),
        table: 'individual-income-tax-resident',
        label: 'Individual income tax rates (residents)',
        href: '/rates/individual-income-tax/',
        before: prevText,
        after: currText,
        sourceUrl: currRows[0].source_url,
        sourceText: sourceLabel(currRows[0].source_url),
        checkedAt: currRows[0].checked_at,
      });
    }
  }
  medicareRows.sort((a, b) => a.income_year.localeCompare(b.income_year));
  for (let i = 1; i < medicareRows.length; i += 1) {
    const prev = `${formatDollars(medicareRows[i - 1].income_from)} to ${formatDollars(medicareRows[i - 1].income_to)}`;
    const curr = `${formatDollars(medicareRows[i].income_from)} to ${formatDollars(medicareRows[i].income_to)}`;
    if (prev !== curr) {
      changes.push({
        effectiveIso: incomeYearStart(medicareRows[i].income_year),
        table: 'individual-income-tax-medicare',
        label: 'Medicare levy low-income threshold (single)',
        href: '/rates/individual-income-tax/',
        before: `${prev} (${medicareRows[i - 1].income_year})`,
        after: `${curr} (${medicareRows[i].income_year})`,
        sourceUrl: medicareRows[i].source_url,
        sourceText: sourceLabel(medicareRows[i].source_url),
        checkedAt: medicareRows[i].checked_at,
      });
    }
  }

  /** @type {Map<string, any[]>} */
  const studyByYear = new Map();
  for (const row of byName.get('study-loan-repayment').rows) {
    const list = studyByYear.get(row.income_year) ?? [];
    list.push(row);
    studyByYear.set(row.income_year, list);
  }
  const studyYears = [...studyByYear.keys()].sort();
  const studySummary = (rows) => {
    const nil = rows.find((r) => r.basis === 'nil');
    const hasMarginal = rows.some((r) => r.basis === 'marginal');
    return {
      text: `${formatDollars(nil.repayment_income_to)} (${hasMarginal ? 'marginal system' : 'whole-income system'})`,
      sourceUrl: nil.source_url,
      checkedAt: nil.checked_at,
    };
  };
  for (let i = 1; i < studyYears.length; i += 1) {
    const prev = studySummary(studyByYear.get(studyYears[i - 1]));
    const curr = studySummary(studyByYear.get(studyYears[i]));
    if (prev.text !== curr.text) {
      changes.push({
        effectiveIso: incomeYearStart(studyYears[i]),
        table: 'study-loan-repayment',
        label: 'Study and training loan minimum threshold',
        href: '/rates/study-loan-repayment/',
        before: `${prev.text} (${studyYears[i - 1]})`,
        after: `${curr.text} (${studyYears[i]})`,
        sourceUrl: curr.sourceUrl,
        sourceText: sourceLabel(curr.sourceUrl),
        checkedAt: curr.checkedAt,
      });
    }
  }

  const gic = [...byName.get('general-interest-charge').rows]
    .sort((a, b) => a.quarter_start.localeCompare(b.quarter_start));
  for (let i = 1; i < gic.length; i += 1) {
    if (gic[i].quarter_start >= GIC_CUTOFF && gic[i].annual_rate_percent !== gic[i - 1].annual_rate_percent) {
      changes.push({
        effectiveIso: gic[i].quarter_start,
        table: 'general-interest-charge',
        label: 'General interest charge (GIC) annual rate',
        href: '/rates/general-interest-charge/',
        before: `${gic[i - 1].annual_rate_percent}%`,
        after: `${gic[i].annual_rate_percent}%`,
        sourceUrl: gic[i].source_url,
        sourceText: sourceLabel(gic[i].source_url),
        checkedAt: gic[i].checked_at,
      });
    }
  }

  changes.sort((a, b) => b.effectiveIso.localeCompare(a.effectiveIso) || a.table.localeCompare(b.table));
  return changes;
}

/** @param {Record<string, any>} ratesData */
export function extractSingleSchedules(ratesData) {
  /** @type {Map<string, any>} */
  const byName = new Map(ratesData.tables.map((t) => [t.table, t]));
  const dutyRows = byName.get('transfer-duty').rows;
  /** @type {Map<string, any[]>} */
  const byJur = new Map();
  for (const row of dutyRows) {
    const list = byJur.get(row.jurisdiction) ?? [];
    list.push(row);
    byJur.set(row.jurisdiction, list);
  }
  const transferDuty = [...byJur.entries()].map(([jur, rows]) => {
    const top = rows.reduce((best, r) => (Number(r.rate_percent) > Number(best.rate_percent) ? r : best), rows[0]);
    return {
      jurisdiction: JURISDICTION_LABELS[jur] ?? jur,
      inForceFrom: rows[0].in_force_from,
      topRate: `${top.rate_percent}%`,
      sourceUrl: rows[0].source_url,
      sourceText: sourceLabel(rows[0].source_url),
      checkedAt: rows[0].checked_at,
    };
  });
  transferDuty.sort((a, b) => b.inForceFrom.localeCompare(a.inForceFrom) || a.jurisdiction.localeCompare(b.jurisdiction));

  const fbt = byName.get('fbt-rate').rows;
  const payg = byName.get('payg-withholding').rows;
  return {
    fbt: {
      rate: `${fbt[0].fbt_rate_percent}%`,
      type1: fbt[0].type_1_gross_up,
      type2: fbt[0].type_2_gross_up,
      sourceUrl: fbt[0].source_url,
      sourceText: sourceLabel(fbt[0].source_url),
      checkedAt: fbt[0].checked_at,
    },
    payg: {
      appliesFrom: payg[0].applies_from,
      sourceUrl: payg[0].source_url,
      sourceText: sourceLabel(payg[0].source_url),
      checkedAt: payg[0].checked_at,
    },
    transferDuty,
  };
}

/** @param {Record<string, any>} ratesData */
export function renderRatesChangelog(ratesData) {
  const changes = extractChanges(ratesData);
  const single = extractSingleSchedules(ratesData);
  const latestChecked = ratesData.checks[0].checked_at;

  const changeRowsHtml = changes
    .map(
      (c) =>
        `                <tr><th scope="row" class="nowrap"><time datetime="${c.effectiveIso}">${escapeHtml(formatDate(c.effectiveIso))}</time></th><td><a href="${c.href}">${escapeHtml(c.label)}</a></td><td>${escapeHtml(c.before)}</td><td>${escapeHtml(c.after)}</td><td><a href="${escapeHtml(c.sourceUrl)}">${escapeHtml(c.sourceText)}</a> (checked <time datetime="${c.checkedAt}">${escapeHtml(formatDate(c.checkedAt))}</time>)</td></tr>`,
    )
    .join('\n');

  const dutyRowsHtml = single.transferDuty
    .map(
      (d) =>
        `                <tr><th scope="row">${escapeHtml(d.jurisdiction)}</th><td class="nowrap"><time datetime="${d.inForceFrom}">${escapeHtml(formatDate(d.inForceFrom))}</time></td><td class="nowrap">${escapeHtml(d.topRate)}</td><td><a href="${escapeHtml(d.sourceUrl)}">${escapeHtml(d.sourceText)}</a> (checked <time datetime="${d.checkedAt}">${escapeHtml(formatDate(d.checkedAt))}</time>)</td></tr>`,
    )
    .join('\n');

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
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
{% include site-header.html %}
  <main id="main" class="site-main">
    <article class="article">
      <header class="article-header site-shell">
        <nav class="article-crumb" aria-label="Breadcrumb">
          <ol>
            <li><a href="/">Home</a></li>
            <li><a href="/rates/">Rates</a></li>
            <li aria-current="page">Australian tax and duty rates changelog</li>
          </ol>
        </nav>
        <h1>Australian tax and duty rates changelog</h1>
        <p class="short-answer">Chronological before-and-after record of ${changes.length} enacted rate and threshold changes derived directly from <a href="/rates/rates.json">rates.json</a> and the 11 verified rate CSVs. Every figure matches its published table; announced proposals not yet law stay separate on <a href="/rates/announced-not-yet-law/">announced tax measures</a>.</p>
        <p class="page-meta">Published <time datetime="2026-12-07">7 December 2026</time>. Last reviewed <time datetime="2026-12-07">7 December 2026</time>. Latest rate-table source check <time datetime="${latestChecked}">${escapeHtml(formatDate(latestChecked))}</time>.</p>
      </header>
      <div class="article-layout site-shell">
        <nav class="article-toc" aria-label="On this page">
          <p>On this page</p>
          <a href="#rate-changes">Enacted rate and threshold changes</a>
          <a href="#single-schedule-tables">Unchanged and single-schedule tables</a>
          <a href="#related">Related</a>
        </nav>
        <div class="article-body">
          <section aria-labelledby="rate-changes">
            <h2 id="rate-changes">Enacted rate and threshold changes</h2>
            <p>Each row records a step where a verified figure changed between consecutive periods in its CSV, newest effective date first. General interest charge (GIC) transitions start from 1 July 2019 to match the annual tables’ horizon; earlier quarterly GIC rates back to July 1999 remain in the <a href="/rates/general-interest-charge/">full GIC table</a>.</p>
            <div class="table-scroll" role="region" aria-label="Enacted Australian tax and super rate changes" tabindex="0">
              <table class="facts" aria-label="Enacted Australian tax and super rate changes">
                <thead>
                  <tr><th scope="col">Effective from</th><th scope="col">Rate or threshold</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Primary source</th></tr>
                </thead>
                <tbody>
${changeRowsHtml}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="single-schedule-tables">
            <h2 id="single-schedule-tables">Unchanged and single-schedule tables</h2>
            <p>Three rate tables hold either unchanged values across every published year or a single effective schedule without an earlier baseline in their CSV:</p>
            <ul>
              <li><strong><a href="/rates/fbt-rate/">FBT rate and gross-up rates</a>:</strong> ${escapeHtml(single.fbt.rate)}, Type 1 gross-up ${escapeHtml(single.fbt.type1)} and Type 2 gross-up ${escapeHtml(single.fbt.type2)} stayed unchanged across every FBT year ending 31 March 2018 to 31 March 2027 (<a href="${escapeHtml(single.fbt.sourceUrl)}">${escapeHtml(single.fbt.sourceText)}</a>, checked <time datetime="${single.fbt.checkedAt}">${escapeHtml(formatDate(single.fbt.checkedAt))}</time>).</li>
              <li><strong><a href="/rates/payg-withholding/">PAYG withholding Schedule 1 coefficients</a>:</strong> current weekly coefficients for scales 1 to 3 apply from <time datetime="${single.payg.appliesFrom}">${escapeHtml(formatDate(single.payg.appliesFrom))}</time>, with no prior period in the CSV (<a href="${escapeHtml(single.payg.sourceUrl)}">${escapeHtml(single.payg.sourceText)}</a>, checked <time datetime="${single.payg.checkedAt}">${escapeHtml(formatDate(single.payg.checkedAt))}</time>).</li>
              <li><strong><a href="/rates/transfer-duty/">Transfer duty (stamp duty)</a>:</strong> general scales for all 8 states and territories, showing each jurisdiction’s current effective date and top general rate below.</li>
            </ul>
            <div class="table-scroll" role="region" aria-label="Current transfer duty scale effective dates by state and territory" tabindex="0">
              <table class="facts" aria-label="Current transfer duty scale effective dates by state and territory">
                <thead>
                  <tr><th scope="col">Jurisdiction</th><th scope="col">Effective from</th><th scope="col">Top general rate</th><th scope="col">Primary source</th></tr>
                </thead>
                <tbody>
${dutyRowsHtml}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="related">
            <h2 id="related">Related</h2>
            <ul class="related">
              <li><a href="/rates/">All maintained Australian accounting rates</a></li>
              <li><a href="/rates/rates.json">Combined rate tables JSON</a></li>
              <li><a href="/rates/announced-not-yet-law/">Announced tax measures and enacted law</a></li>
              <li><a href="/evidence/">Evidence behind the tools</a></li>
              <li><a href="/changelog/">Site and tool release changelog</a></li>
            </ul>
          </section>
        </div>
      </div>
    </article>
  </main>
{% include site-footer.html %}
  <script type="application/ld+json">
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
  </script>
</body>
</html>
`;
}

/** @param {string[]} argv */
export function runCli(argv, paths = { ratesJson: RATES_JSON, outputHtml: OUTPUT_HTML }) {
  const mode = argv[0];
  if (mode !== '--write' && mode !== '--check') {
    return { status: 2, message: 'Usage: node scripts/build-rates-changelog.mjs --write|--check' };
  }
  const ratesData = JSON.parse(readFileSync(paths.ratesJson, 'utf8'));
  const rendered = renderRatesChangelog(ratesData);
  if (mode === '--write') {
    mkdirSync(dirname(paths.outputHtml), { recursive: true });
    writeFileSync(paths.outputHtml, rendered, 'utf8');
    return { status: 0, message: `Wrote ${paths.outputHtml}` };
  }
  let existing = '';
  try {
    existing = readFileSync(paths.outputHtml, 'utf8');
  } catch {
    return { status: 1, message: `${paths.outputHtml} is missing; run --write` };
  }
  if (existing !== rendered) {
    return { status: 1, message: `${paths.outputHtml} is out of date; run --write` };
  }
  return { status: 0, message: `${paths.outputHtml} is up to date` };
}

/* c8 ignore next 5 */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = runCli(process.argv.slice(2));
  process[result.status === 0 ? 'stdout' : 'stderr'].write(`${result.message}\n`);
  process.exitCode = result.status;
}
