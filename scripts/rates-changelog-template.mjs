// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

/**
 * HTML template helpers for scripts/build-rates-changelog.mjs.
 */

const MONTHS = new Map([
  [1, 'January'], [2, 'February'], [3, 'March'], [4, 'April'],
  [5, 'May'], [6, 'June'], [7, 'July'], [8, 'August'],
  [9, 'September'], [10, 'October'], [11, 'November'], [12, 'December'],
]);

/** @param {string} value */
export function escapeText(value) {
  return String(value)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;');
}

/** @param {string} iso */
export function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS.get(m)} ${y}`;
}

function renderHeadHtml() {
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

/** @typedef {{ published: string, reviewed: string }} EditorialDates */
/** @typedef {{ editorial: EditorialDates, latestChecked: string, tableCount: number }} PageMetadata */

/** @param {EditorialDates} editorial */
function renderJsonLdHtml(editorial) {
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
        "datePublished": ${JSON.stringify(editorial.published)},
        "dateModified": ${JSON.stringify(editorial.reviewed)},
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
function renderChangeRowsHtml(changes) {
  return changes
    .map(
      (c) =>
        `                <tr><th scope="row" class="nowrap"><time datetime="${escapeText(c.effectiveIso)}">${escapeText(formatDate(c.effectiveIso))}</time></th><td><a href="${escapeText(c.href)}">${escapeText(c.label)}</a></td><td>${escapeText(c.before)}</td><td>${escapeText(c.after)}</td><td><a href="${escapeText(c.sourceUrl)}">${escapeText(c.sourceText)}</a> (checked <time datetime="${escapeText(c.checkedAt)}">${escapeText(formatDate(c.checkedAt))}</time>)</td></tr>`,
    )
    .join('\n');
}

/** @param {any[]} duty */
function renderDutyRowsHtml(duty) {
  return duty
    .map(
      (d) =>
        `                <tr><th scope="row">${escapeText(d.jurisdiction)}</th><td class="nowrap"><time datetime="${escapeText(d.inForceFrom)}">${escapeText(formatDate(d.inForceFrom))}</time></td><td>${escapeText(d.topRate)}</td><td><a href="${escapeText(d.sourceUrl)}">${escapeText(d.sourceText)}</a> (checked <time datetime="${escapeText(d.checkedAt)}">${escapeText(formatDate(d.checkedAt))}</time>)</td></tr>`,
    )
    .join('\n');
}

/** @param {number} count @param {PageMetadata} metadata */
function renderHeaderSectionHtml(count, { editorial, latestChecked, tableCount }) {
  return `${renderHeadHtml()}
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
        <p class="short-answer">Chronological before-and-after record of ${count} enacted rate and threshold changes derived directly from <a href="/rates/rates.json">rates.json</a> (${tableCount + 1} CSVs: ${tableCount} enacted rate tables and 1 announced-measures table). Announced proposals not yet law stay separate on <a href="/rates/announced-not-yet-law/">announced tax measures</a>.</p>
        <p class="page-meta">Published <time datetime="${escapeText(editorial.published)}">${escapeText(formatDate(editorial.published))}</time>. Last reviewed <time datetime="${escapeText(editorial.reviewed)}">${escapeText(formatDate(editorial.reviewed))}</time>. Latest rate-table source check <time datetime="${escapeText(latestChecked)}">${escapeText(formatDate(latestChecked))}</time>.</p>
      </header>
      <div class="article-layout site-shell">
        <nav class="article-toc" aria-label="On this page">
          <p>On this page</p>
          <a href="#rate-changes">Enacted rate and threshold changes</a>
          <a href="#single-schedule-tables">Unchanged and single-schedule tables</a>
          <a href="#year-pinned-csvs">Year-pinned CSV editions</a>
          <a href="#related">Related</a>
        </nav>
        <div class="article-body">`;
}

/** @param {any[]} changes */
function renderChangesSectionHtml(changes) {
  return `          <section aria-labelledby="rate-changes">
            <h2 id="rate-changes">Enacted rate and threshold changes</h2>
            <p>Each row records a step where a verified figure changed between consecutive periods in its CSV, newest effective date first. General interest charge (GIC) transitions start from 1 July 2019 to match the annual tables’ horizon; earlier quarterly GIC rates back to July 1999 remain in the <a href="/rates/general-interest-charge/">full GIC table</a>. For study and training loans, this table tracks the minimum repayment threshold and calculation basis, whilst upper marginal repayment thresholds also indexed in 2026-27 on the <a href="/rates/study-loan-repayment/">study loan repayment page</a>.</p>
            <div class="table-scroll" role="region" aria-label="Enacted Australian tax and super rate changes" tabindex="0">
              <table class="rate-table--wide" aria-label="Enacted Australian tax and super rate changes">
                <thead>
                  <tr><th scope="col">Effective from</th><th scope="col">Rate or threshold</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Primary source</th></tr>
                </thead>
                <tbody>
${renderChangeRowsHtml(changes)}
                </tbody>
              </table>
            </div>
          </section>`;
}

/** @param {Record<string, any>} single */
function renderSingleSectionHtml(single) {
  return `          <section aria-labelledby="single-schedule-tables">
            <h2 id="single-schedule-tables">Unchanged and single-schedule tables</h2>
            <p>Three rate tables hold either unchanged values across every published year or a single effective schedule without an earlier baseline in their CSV:</p>
            <ul>
              <li><strong><a href="/rates/fbt-rate/">FBT rate and gross-up rates</a>:</strong> ${escapeText(single.fbt.rate)}, Type 1 gross-up ${escapeText(single.fbt.type1)} and Type 2 gross-up ${escapeText(single.fbt.type2)} stayed unchanged across every FBT year ending 31 March 2018 to 31 March 2027 (<a href="${escapeText(single.fbt.sourceUrl)}">${escapeText(single.fbt.sourceText)}</a>, checked <time datetime="${escapeText(single.fbt.checkedAt)}">${escapeText(formatDate(single.fbt.checkedAt))}</time>).</li>
              <li><strong><a href="/rates/payg-withholding/">PAYG withholding Schedule 1 coefficients</a>:</strong> current weekly coefficients for scales 1 to 3 apply from <time datetime="${escapeText(single.payg.appliesFrom)}">${escapeText(formatDate(single.payg.appliesFrom))}</time>, with no prior period in the CSV (<a href="${escapeText(single.payg.sourceUrl)}">${escapeText(single.payg.sourceText)}</a>, checked <time datetime="${escapeText(single.payg.checkedAt)}">${escapeText(formatDate(single.payg.checkedAt))}</time>).</li>
              <li><strong><a href="/rates/transfer-duty/">Transfer duty (stamp duty)</a>:</strong> general scales for all 8 states and territories, showing each jurisdiction’s current effective date and top general rate below.</li>
            </ul>
            <div class="table-scroll" role="region" aria-label="Current transfer duty scale effective dates by state and territory" tabindex="0">
              <table class="rate-table--wide" aria-label="Current transfer duty scale effective dates by state and territory">
                <thead>
                  <tr><th scope="col">Jurisdiction</th><th scope="col">Effective from</th><th scope="col">Top general rate</th><th scope="col">Primary source</th></tr>
                </thead>
                <tbody>
${renderDutyRowsHtml(single.transferDuty)}
                </tbody>
              </table>
            </div>
          </section>`;
}

/** @param {any[]} yearPinned */
function renderYearPinnedRowsHtml(yearPinned) {
  return yearPinned
    .map((entry) => {
      const links = entry.years
        .map((y) => `<a href="${escapeText(y.href)}">${escapeText(y.filename)}</a>`)
        .join(', ');
      return `                <tr><th scope="row"><a href="${escapeText(entry.pageHref)}">${escapeText(entry.label)}</a></th><td>${links}</td></tr>`;
    })
    .join('\n');
}

/** @param {any[]} yearPinned */
function renderYearPinnedSectionHtml(yearPinned) {
  return `          <section aria-labelledby="year-pinned-csvs">
            <h2 id="year-pinned-csvs">Year-pinned CSV editions</h2>
            <p>Each annual rate table with an income year column also publishes one CSV snapshot per financial year at <code>rates/&lt;table&gt;/&lt;table&gt;-YYYY-YY.csv</code>. Citing a year-pinned file keeps the referenced rows fixed when later years are added to the rolling CSV.</p>
            <div class="table-scroll" role="region" aria-label="Year-pinned Australian tax and super rate CSV editions" tabindex="0">
              <table class="rate-table--wide" aria-label="Year-pinned Australian tax and super rate CSV editions">
                <thead>
                  <tr><th scope="col">Rate table</th><th scope="col">Year-pinned CSV snapshots</th></tr>
                </thead>
                <tbody>
${renderYearPinnedRowsHtml(yearPinned)}
                </tbody>
              </table>
            </div>
          </section>`;
}

/** @param {EditorialDates} editorial */
function renderClosingSectionHtml(editorial) {
  return `          <section aria-labelledby="related">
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
${renderJsonLdHtml(editorial)}
</body>
</html>
`;
}

/** @param {any[]} changes @param {Record<string, any>} single @param {any[]} yearPinned @param {PageMetadata} metadata */
export function renderDocumentHtml(changes, single, yearPinned, metadata) {
  return [
    renderHeaderSectionHtml(changes.length, metadata),
    renderChangesSectionHtml(changes),
    '',
    renderSingleSectionHtml(single),
    '',
    renderYearPinnedSectionHtml(yearPinned),
    '',
    renderClosingSectionHtml(metadata.editorial),
  ].join('\n');
}
