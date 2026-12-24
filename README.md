<p align="center">
  <picture>
    <source media="(max-width: 600px) and (prefers-color-scheme: light)" srcset=".github/assets/banner-phone-light.svg">
    <source media="(max-width: 600px)" srcset=".github/assets/banner-phone.svg">
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.svg">
    <img src=".github/assets/banner.svg" width="100%" alt="duguid.com.au. Tools for Australian accountants, workings shown. Pixel art of a laptop showing a web page beside the duguid.com.au wordmark in slab-serif block letters.">
  </picture>
</p>

<div align="center">

[![checks](https://github.com/ryanduguid/ryanduguid.github.io/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/ryanduguid/ryanduguid.github.io/actions/workflows/checks.yml) [![Calculator mutations (ABN and ACN)](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fryanduguid%2Fryanduguid.github.io%2Fmain%2F.github%2Fmutation-score%2Fbadge.json)](.github/mutation-score/report.md) [![source freshness](https://github.com/ryanduguid/ryanduguid.github.io/actions/workflows/source-freshness.yml/badge.svg?branch=main)](https://github.com/ryanduguid/ryanduguid.github.io/actions/workflows/source-freshness.yml) [![CodeQL](https://github.com/ryanduguid/ryanduguid.github.io/actions/workflows/github-code-scanning/codeql/badge.svg?branch=main)](https://github.com/ryanduguid/ryanduguid.github.io/actions/workflows/github-code-scanning/codeql) [![SonarCloud](https://sonarcloud.io/api/project_badges/measure?project=ryanduguid_ryanduguid.github.io&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=ryanduguid_ryanduguid.github.io) [![Codacy code quality](https://app.codacy.com/project/badge/Grade/ed064dc009df4efd893dff3357d2c757)](https://app.codacy.com/gh/ryanduguid/ryanduguid.github.io/dashboard) [![Codecov](https://codecov.io/gh/ryanduguid/ryanduguid.github.io/graph/badge.svg)](https://app.codecov.io/gh/ryanduguid/ryanduguid.github.io)<br> [![OpenSSF Scorecard](https://raw.githubusercontent.com/ryanduguid/.github/badges/ryanduguid/ryanduguid.github.io.svg)](https://scorecard.dev/viewer/?uri=github.com/ryanduguid/ryanduguid.github.io) [![OpenSSF Best Practices](https://www.bestpractices.dev/projects/15431/badge)](https://www.bestpractices.dev/projects/15431) [![dependency status](https://deps.rs/repo/github/ryanduguid/ryanduguid.github.io/status.svg?path=scripts)](https://deps.rs/repo/github/ryanduguid/ryanduguid.github.io?path=scripts)<br> [![code licence: Apache-2.0](.github/assets/badges/licence.svg)](LICENSE)

[Site structure](#site-structure) · [Questions about the site](#questions-about-the-site) · [Alternatives](#alternatives) · [Local preview](#local-preview) · [Checks](#checks) · [Response headers](#response-headers) · [Published files](#published-files) · [Social-card provenance](#social-card-provenance) · [Favicon provenance](#favicon-provenance) · [About portrait provenance](#about-portrait-provenance) · [Credential documents](#credential-documents) · [Licence](#licence)

</div>

[duguid.com.au](https://duguid.com.au/) is [Ryan Duguid](https://duguid.com.au/)'s tool library for Australian accountants: calculators, rate tables with primary sources, engines, MCP servers, Excel LAMBDAs and agent workflows. This repository holds its source.

## Site structure

The site publishes its pages as registers, each under one top-level path.

- `/tools/` groups the tool register by Extract, Calculate, Control and Inspect.
- `/works-with/` lists existing tools by software, starting with Xero and Claude, with setup requirements and read and write boundaries.
- `/evaluate/` holds 3 reproducible evaluations with fabricated inputs and expected results.
- `/rates/` holds maintained Australian rate tables with primary sources and review dates, each rendered by `_layouts/rate.html` from its front matter, and `/rates/register/register.json` is a versioned machine-readable register, which so far carries one series, the Coal LSL levy percentage. `/rates/` itself lists every table with its current value and Source checked date.
- `/tools/accounting-questions/` indexes 125 question guides; each of the 10 topic pages under it carries 10 to 17 answers, with search and checklist downloads. The pages are stubs rendered by `_layouts/question-topic.html` from `_data/accounting_questions.json`.
- `/tools/business-calculators/` indexes 110 business calculators, one page each under it, rendered by `_layouts/calculator.html` from `_includes/calculators/`. The 13-week cash scenario, the loan schedule, the hire purchase schedule and the AASB 16 lease have CSV export.
- `/tools/individual-tax/` indexes 25 individual tax calculators, rendered the same way. It covers income tax with a refund estimate, take-home pay with PAYG withholding from 2021-22, study and training loan repayment, and a sole trader's tax and GST set-aside from 2020-21 to 2026-27. It also covers salary packaging with an FBT-exempt employer from 2022-23, novated leases with the electric car exemption from 2023-24, Division 293 tax from 2021-22 to 2026-27, the lump sum in arrears tax offset, income tests and concessional contributions cap with carry-forward from 2024-25 to 2026-27, Schedule 5 withholding for a 2026-27 bonus or back payment and a super projection from 2026-27 on ASIC's default assumptions. The government super amounts calculator works the super co-contribution, LISTO and the spouse contribution tax offset for 2020-21 to 2026-27. The first home super saver calculator uses an ATO determination or estimates the maximum from a voluntary contribution ledger and SIC rates through 31 December 2026. The 183-day residency day count adds up the days in Australia in an income year from 2020-21 to 2026-27 and checks them against the 183-day test, without deciding residency. The employee share scheme discount calculator works out what Division 83A includes for shares and rights acquired from 1 July 2015, for 2020-21 to 2026-27, upfront or at the deferred taxing point. The HELP indexation calculator works out the HELP debt after indexation on 1 June from 2020 to 2026, with the 20% reduction of 2025 and what a voluntary repayment before 1 June saves. The published cases run in `scripts/individual-tax.test.mjs`. The independent tax table cases run in the `individual_tax_oracle` test.
- `/tools/ozzit/` documents the Ozzit Excel function library, with one page per module under `functions/`, rendered by `site-tools build_ozzit_reference` from the function reference of the release `scripts/release_record.json` names.
- `assets/hub-routes.mjs` forwards an old `#q12` or `#cash` bookmark on either index to the page that now holds it.
- `/feed.xml` is an Atom feed built from the changelog tables by `site-tools build_feed`.

The homepage opens with a search of those registers and a working GST calculator.

## Questions about the site

**Does the site lodge anything?** No. The website is static pages, and its calculators run in the browser, so it lodges nothing with the ATO or any other agency. Ryan Duguid is not a registered tax agent or BAS agent. Outputs are review aids for a qualified professional, not compliance determinations.

**What does a calculator need?** A browser with JavaScript and the figures you enter. There is nothing to install and no account. The MCP server and agent workflows list their requirements in the [installation guide](https://duguid.com.au/tools/australian-tax-ai-agents/#install); each command-line tool lists its own on its page.

**What data leaves the browser?** The calculators do not send the figures you enter to a server or save them in browser storage. The accounting-question search places its term and topic in the page address, so they appear in browser history and in any address you pass on. GitHub Pages and Cloudflare process technical information about visits, which may include IP addresses and request details. The [privacy notice](https://duguid.com.au/privacy/) gives the full account.

**How is the site licensed?** The current website code uses Apache-2.0 and Ryan Duguid’s original page text uses CC BY 4.0. See [Licence](#licence) for data, artwork and third-party material.

## Alternatives

The ATO's own tools remain the authority on their topics, such as its [Division 7A calculator and decision tool](https://www.ato.gov.au/calculators-and-tools/division-7a-calculator-and-decision-tool). duguid.com.au publishes its formulas, primary source links and tests in this repository, so a reader can check a result, but it is not an ATO tool.

Compared from their public pages on 13 November 2026, not by using them:

- The [ATO's calculators and tools](https://www.ato.gov.au/calculators-and-tools) include a simple tax calculator, tax withheld calculator, income tax estimator and Medicare levy calculator. This site's individual tax calculators cover income tax with a refund estimate, take-home pay, study loan repayments and a sole trader's tax set-aside from 2020-21 to 2026-27, Division 293 tax from 2021-22, salary packaging and novated leases with the FBT and reportable amounts, a super balance projected to retirement at its present value, and the PAYG withheld from a weekly, fortnightly or monthly pay from 2021-22 on scale 2 or 3 only, including a 2026-27 pay with a bonus or back payment under Schedule 5.
- A personal tax calculator site covers take-home pay, salary sacrifice, Division 293 and other personal tax and super questions, shows the answer on arrival on its pages for set salaries, and states 'Rates verified against the ATO on 12 Nov 2026' on every page.
- Another free calculator site shows a GST or sole trader result on arrival, can be added to ChatGPT and Claude, and publishes its figures as one CC BY 4.0 JSON file checked on 12 November 2026.

What this site adds: its formulas, primary source links and tests are public here, each calculator page shows boundary cases those tests run, and the rate tables keep each year's figure with a source and check date per row. None of the non-government sites above offers its margin, break-even, staff cost, 13-week cash or variance calculators. Open source options on GitHub include a sole trader kit with a GST calculator, invoice and ABN checker, and a set of JavaScript calculators with a Division 7A page (repository listings, 5 November 2026).

## Local preview

The pages share a Jekyll header and footer. Install Ruby 3.3 and the Bundler
version pinned in [Gemfile.lock](Gemfile.lock). Python is only needed for the optional pre-commit hooks.
Install the locked build dependencies once:

```bash
bundle install
```

The build and check tools are one Rust binary, `site-tools`, built from the
crate in `scripts/` with the toolchain pinned in `scripts/rust-toolchain.toml`.
Install it once, and again after pulling changes:

```bash
cargo install --locked --path scripts
```

Any `site-tools` command below also runs without installing as
`cargo run --locked --release --manifest-path scripts/Cargo.toml -- <command>`.

Build and serve the generated HTML:

```bash
site-tools serve_site
```

Then visit `http://127.0.0.1:4173/`. Restart the preview after editing a page
or an include. `site-tools build_site` builds `_site/` without serving it.
Both first write the depreciation pages, which Git ignores apart from 5 samples,
so run Jekyll through them rather than on its own.
The preview serves the JavaScript and CSS minified, as the validated Pages
deploy packages them (`site-tools minify_site`; see `docs/validated-pages.md`);
edit the readable sources in `assets/`. The preview compresses text when the browser accepts gzip, matching the
compression verified on GitHub Pages. Lighthouse uses this same server.

## Checks

`.github/workflows/checks.yml` runs on every push to `main`, every pull request, a weekly schedule and on demand. A `lint` job first runs `actionlint`, `shellcheck`, `cargo fmt --check` and `cargo clippy` over the workflows and Rust site tools; the Rust tests also run on Windows. Then the site checks run:

- the Coal LSL levy engine's own test suite (`assets/levy.mjs`), run with `node --test scripts/levy.test.mjs`
- the rates register's shape, provenance, ordering and checksums, and a primary `source_url` and a `checked_at` date on every row of the rate CSVs, run with `site-tools check_rates_register` and `cargo test --test rates`
- the business planning arithmetic and the boundary cases each calculator page shows from `_data/calculator_cases.json`, run with `node --test scripts/business-calculators.test.mjs`
- each calculator's worked example, the sentence in its Worked example section and at the end of its `llms.txt` entry, matches its `example` template filled from the first boundary case's call and result, run with `site-tools build_calculator_examples --check`
- named money errors applied to a temporary copy of the Coal LSL, business and individual tax engines, each of which must fail an assertion in those engines' tests. Run `site-tools mutation_check` for the current count and results.
- 8,586 seeded fictional cases for 40 engines (loan, Division 7A, FBT car, Coal LSL, fixed fee, transfer duty, first home buyer duty, objection deadline, PAYG instalment, ETP, PCG 2021/4, PCG 2021/4 allocation, GIC payment plan, land tax, vehicle classifier, payroll tax, FBT benefits, Division 7A schedule, Division 296, company tax, the GST margin scheme, wine equalisation tax, rental property, depreciation pools and capital works, capital gains tax, foreign purchaser surcharges, the Payday Super charge, the quarterly super guarantee charge, long service leave, workers compensation premiums, the AASB 16 lease, ATO penalties and interest, the R&D tax offset, GST adjustments, deferred tax, casual and overtime pay, Payday Super cashflow, the tax invoice, trust streaming and the FBT return), each worked by a different route, which the engines must match, run with `cargo test --test calculator_oracle`
- the individual tax boundary cases from `_data/individual_tax_cases.json`, run with `node --test scripts/individual-tax.test.mjs`, and 8,784 seeded fictional income tax, Medicare levy surcharge, study loan, take-home, income test, sole trader, Division 293, bonus withholding, salary packaging, novated lease, super projection, salary against dividends, sole trader against company, work expenses and government super amounts cases worked from the ATO's printed tables and the Acts' definitions, run with `cargo test --test individual_tax_oracle`
- every install command in the machine-readable files must name a package in the reviewed `scripts/agent_file_policy.json`, and a third-party one must name its version; those files must also carry no invisible or direction-control characters. Run with `site-tools check_agent_files` and `cargo test --test agent_files`
- every `github.com/ryanduguid/...` link must resolve to that exact repository, not through a rename redirect, and must not resolve to an archived repository (looked up once per repository through the GitHub REST API)
- every same-origin link, absolute or root-relative, must resolve to a file on disk
- external links must resolve
- the HTML must parse cleanly
- retired repository names and em or en dashes must not appear, except a dash inside a `<cite>` element, which quotes an official title as published
- marketing and machine-written vocabulary ('delve', 'leverage', 'seamless', 'robust', 'tapestry' and the rest of the list in `scripts/src/check_design.rs`) must not appear in visible text, meta content, JSON-LD strings or `llms.txt`
- every page carries a title, a meta description in the length band, a canonical matching its own path, Open Graph tags and parseable JSON-LD; ItemList counts and positions must match their entries
- every question marked up as an FAQ is visible on the page that claims it
- every indexable page has one `main#main`, one skip link and the exact shared primary navigation
- the [main sitemap](https://duguid.com.au/sitemap.xml) and the [effective life sitemap](https://duguid.com.au/tools/depreciation-rates/sitemap.xml) cover all indexable pages
- `site-tools build_llms_full --write` builds [llms-full.txt](https://duguid.com.au/llms-full.txt) from the visible main content of pages in the main sitemap, keeps their links for citation, writes each page’s `index.txt` and copies `llms.txt` to `.well-known/llms.txt`
- the [effective life index](https://duguid.com.au/tools/depreciation-rates/llms.txt) leads to separate industry and asset pages, each with its own `index.txt`
- every styled page discovers design tokens before component CSS, and every indexable page links to its own plain-text alternate and the machine-readable index
- every styled page carries the Content Security Policy meta tag and the 4 font preloads ahead of its stylesheets, and no page carries inline script other than JSON-LD data
- `.well-known/security.txt` names a contact, has not expired and is published through `_config.yml`
- the self-hosted Besley, Public Sans and Spline Sans Mono subsets retain their licences, hashes, visible-glyph coverage and byte budget
- contextual social cards retain their fixed copy, dimensions, byte budget, deterministic render and recorded provenance
- the shipped favicon rasters and `favicon.ico` match a fresh render of `assets/favicon.svg`, and every styled page declares the shipped 48px and 96px icons
- `llms.txt` keeps the [llms.txt format](https://llmstxt.org/): one H1, a blockquote summary, details, then H2 sections of `- [name](url): note` items with `## Optional` last, run with `site-tools build_llms_full --check`
- every page keeps the [passage rules](CONTRIBUTING.md#passage-rules), run with `site-tools check_passages`
- every agent on the pinned list in `scripts/ai-robots/` is named in `robots.txt` or recorded as left to its default group, and the list's hash matches its pin

Run locally:

```bash
site-tools check_site
```

This builds with Jekyll, checks the build and preview with a small fixture,
tests CI check selection against the source pages,
then runs the existing checks against generated HTML in a temporary copy
containing the repository's test fixtures. The preview serves only `_site/`.
A failed step before or during the build stops the run. After it, every check
runs even when an earlier one fails, and the run ends by listing each failed
command with its exit code, so one run reports every stale file.

Use Node 24 LTS for the browser tests. Install the dependencies and Chromium once:

```bash
npm ci --ignore-scripts
npx playwright install chromium
```

Run the adoption path, collection hubs, navigation, overflow, accessibility and calculator journeys in the mobile and desktop browser projects:

```bash
npm run test:browser
```

Playwright starts the site with `cargo run --release` and waits 6 minutes for it. A first release build can take longer. Set `SITE_TOOLS` to the path of an installed `site-tools` binary to skip that build, as CI does.

Weekly CI runs the whole suite in mobile WebKit and desktop Firefox. A failed weekly run, or a failed run after a merge to `main`, opens or updates a GitHub issue that names the jobs. After a layout or form change, also run the WebKit suite yourself in the iPhone-sized project. Desktop checks and Chromium screenshot comparisons skip.

```bash
npx playwright install webkit
npm run test:browser:webkit
```

After a table or layout change, also run the Firefox suite. Its desktop project also checks phone widths.

```bash
npx playwright install firefox
npm run test:browser:firefox
```

On Linux, Playwright can stop with 'Host system is missing dependencies' until `sudo npx playwright install-deps` has run.

Check the Coal LSL proof and contextual social-card renderers without changing the tracked images:

```bash
npm run test:capture
```

Failure screenshots, traces and the HTML report stay in the ignored `work/`
directory.

Run 3-pass Lighthouse medians for the homepage, Tools, Evidence, the profit
versus cash flow example, Coal LSL calculator, accounting question hub and
business calculators:

```bash
npm run test:lighthouse
```

The Lighthouse reports stay under ignored `work/lighthouse/`. The tested
browser and hands-on accessibility observations are recorded in
[`docs/browser-quality-evidence.md`](docs/browser-quality-evidence.md).

## Response headers

The origin is GitHub Pages, which does not let a repository set response
headers. There is no `_headers`, `netlify.toml` or CDN configuration here, and
adding one would have no effect on the origin.

The origin therefore sends none of `Strict-Transport-Security`,
`Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options` /
`frame-ancestors` or `Permissions-Policy`, and sets
`Access-Control-Allow-Origin: *`. The origin does not enforce HTTPS: a direct plain
HTTP request gets the page, and the permanent redirect at the public address comes
from Cloudflare. `Referrer-Policy` is carried in the document as
`<meta name="referrer" content="strict-origin-when-cross-origin">` because that
directive is honoured in markup.

Since 14 September 2026 the public site has been served through Cloudflare in
front of that origin. A response-header transform rule there adds
`Strict-Transport-Security: max-age=31536000; includeSubDomains`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy: camera=(), microphone=(), geolocation=()` and
`Content-Security-Policy: frame-ancestors 'none'`. On pages and the 404 page, 2 later rules
replace that last header with the markup policy below plus `frame-ancestors`, which is `https:`
on the income tax embed and `'none'` elsewhere. Change those rules and the markup together. No `X-Frame-Options` header
is set; `frame-ancestors` carries the framing restriction. Those headers live in
the Cloudflare account, not in this repository: the local preview and the checks
here cannot see or test them, and a request that reached the origin directly
would still arrive without them.

Cloudflare also changes the delivered page in ways the repository never sees:
it adds `nel`, `report-to` and `speculation-rules` headers, adds a
`content-security-policy-report-only` header from its script monitoring to a
sample of page loads, and answers `301` for the retired `/engage/` and
`/tools/review-ready-gate/` routes. The production check prints that header and
any inline script Cloudflare appends as notes; the page's Content Security Policy
blocks such scripts. Cloudflare Web Analytics was switched off on 20 September
2026, so no analytics tag is appended. Email Address
Obfuscation is disabled so `mailto:` links work without scripts. Keep it off:
the production check requires those links to arrive intact. Rocket Loader must
be off as well: it re-types every script tag and runs the page through
Cloudflare's loader instead of the markup the browser and Lighthouse checks
test, and the production check fails whilst it is on.
`site-tools check_production` fetches the live pages and
fails when a documented header or redirect is missing, a `mailto:` link no
longer arrives intact or Rocket Loader rewrites the scripts; it runs weekly from `source-freshness.yml`.
`.github/workflows/live-site.yml` opens the published site every day, runs 4 calculators and the
depreciation finder with fictional figures, reads 20 depreciation pages and checks both certificates.
It also runs the official tax examples in `scripts/official-examples-*.test.mjs` against the calculator
files the site serves, using the examples from the published commit.
It opens an issue when a check fails 3 times or the run does not finish, and closes it after a clean
run. Run the same checks with `npm run test:live`.

`Content-Security-Policy` also works in markup, so a page keeps its policy when it is
served without Cloudflare. Browsers honour a policy delivered
as `<meta http-equiv="Content-Security-Policy">`, minus `frame-ancestors`,
`report-uri` / `report-to` and report-only mode, which the specification
reserves for the response header. Pages ship this markup policy:

```
default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self';
font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none';
object-src 'none'
```

The Coal LSL calculator uses `form-action 'none'` instead of `form-action 'self'`.
This blocks native form submission even when its JavaScript fails or is disabled,
so entered figures cannot leave through the form's default GET request.

It holds because the site carries no inline `<style>`, no `style` attribute
and no inline script other than JSON-LD data blocks. The Coal LSL calculator's
page wiring lives in `assets/levy-page.mjs` for that reason, and
`site-tools check_site` fails if a page drops the policy or gains an inline
script.

The others are response-header-only controls: a `<meta http-equiv>` copy
either does nothing or is ignored by browsers, so none is emitted rather than
shipping a header that looks present and is not.

## Published files

GitHub Actions publishes the validated Jekyll build to GitHub Pages.
The [deployment workflow](.github/workflows/checks.yml) can publish only
from a push to `main` with `PAGES_VALIDATED_DEPLOYMENT` set to `true`.
See [deployment checks and rollback](docs/validated-pages.md). Canonical pages
include `_includes/site-header.html` and `_includes/site-footer.html`,
directly or through a layout in `_layouts/`; the header sets the current page
or section from each page's URL. The sitemaps list the indexable pages, and
`scripts/tests/contracts.rs` checks their coverage against the rendered site. Local builds and CI
pin Jekyll 3.10.0 in `Gemfile.lock` for consistent rendering.
`_config.yml` decides what reaches the published origin. It keeps the
repository's own tooling off duguid.com.au (`docs/`, `scripts/`, `tests/`, the
npm manifests, the Playwright and Lighthouse configuration, `DESIGN.md` and this
README) and includes `.well-known/` so that `security.txt` is served despite
Jekyll's default exclusion of dot-directories.
The published files include the Search Console verification file, `LICENSE`,
`LICENSE-DATA-AND-ARTWORK`, `NOTICE` and the font licence. You can also
read the [data and artwork licence](https://duguid.com.au/licence/) online.
`.well-known/security.txt` supplies the public security contact.

## Social-card provenance

The cash-flow chart on the homepage and the worked example is an inline SVG
drawn from the supplied fictional workbook's daily balances.

The 10 contexts cover the site, tools, evaluations, rates, evidence, calculators, individual tax, depreciation, questions and Reformed Agent. They are rendered from one editable source and one context file. The Playwright renderer is development-only; the public site serves static PNGs with no social-card runtime dependency. The cards contain pixel art and text, with no portrait: the laptop emblem of the README banner, drawn from its hand-drawn 64 by 56 grid at the banner's pixel shape, then the context label, a gold rule and the heading after a `>` prompt, closed by a block cursor, inside a double dark gold frame whose tabs carry the page address and Ryan Duguid. Frame, tabs, emblem, prompt and cursor follow the social previews of Ryan's GitHub repositories.

The current cards use dated filenames so preview crawlers receive a fresh image
URL after a redesign. Earlier cards (the undated PNGs and the `-20260922`, `-20260924`, `-20261004`, `-20261013`, `-20261016`, `-20261104`, `-20261104b`, `-20261123` and `-20261128` sets)
remain available for existing links. The first 9 cards use `-20261204`.
The Reformed Agent card uses `-20261207`. Effective life pages use the
depreciation card.
Rebuild the cards
with `node scripts/render-social-cards.mjs`, inspect all 10 outputs and update
the hashes below. When changing published artwork, advance the dated filename
in `_data/social_cards.json`, which the layouts, pages, contracts and renderer
read, and in the table below. Messaging apps
may retain a cached preview until they fetch the page again.

Every card below shares one provenance record. Sources: `assets/social-card-template.svg`, `_data/social_cards.json`; licence: [Ryan Duguid Public Attribution Licence 1.0](LICENSE-DATA-AND-ARTWORK); original renderer: Playwright 1.65.1, Chromium 159.0.8154.6 on Windows, device scale 1; a Linux render has identical pixels but different PNG bytes. Refresh when the template, context copy, embedded fonts or pinned browser changes.
Use the Playwright version locked in `package-lock.json` for new renders.
Keep the original renderer record until the published images change.

| Asset | SHA-256 |
| --- | --- |
| `assets/social-card-site-20261204.png` | `4ca51b5414bf700cae596dc7f1162c5de48c8e6e42f82f4f4f79767f93597b5c` |
| `assets/social-card-tools-20261204.png` | `e8b5e647bd92bc64aa27894037c13a13a01a36406ba8a870a601d7a372f90988` |
| `assets/social-card-evaluations-20261204.png` | `3c903eaee33fbcbbfb8b856e74336caacf3e44713da764b461b6b6f47537699c` |
| `assets/social-card-rates-20261204.png` | `baff17dcbdd68ae57e11764ab5b5ba5dc759b88cc7bc1a2a3e2e82519d90e176` |
| `assets/social-card-evidence-20261204.png` | `40e1fa7c3cf2b0eec8938e1c1b319de995b916d7c619a7693f3c89e5b9f8f699` |
| `assets/social-card-calculators-20261204.png` | `d62de9b90267856cbfdc2f474645ee927504b6dc56d51aaf68e41161a739ee32` |
| `assets/social-card-individual-tax-20261204.png` | `864f6e38555b293dfdca63d369d64ccd76aa98f91d438321be576062b0ae5610` |
| `assets/social-card-depreciation-20261204.png` | `e29a776cb2bbc535873b3ff77eacc147ee51f3ecbeb87bcc063346a8447d5d6d` |
| `assets/social-card-questions-20261225.png` | `0b81a705ee77e7592e5c9cef82ebc6ac914e49635a6db0b58fa8b9893593931b` |
| `assets/social-card-reformed-agent-20261207.png` | `b9495e65ebe7164f338e0139fd578e753e27234c7f9280b8bcc86b3109bb8681` |

## Favicon provenance

The register seal is drawn once, in `assets/favicon.svg`, as square-cornered rectangles on the OLED palette. Every raster below is rendered from that one drawing by `site-tools favicon_render`, which scales the 64-unit grid to whole pixels. The 180px touch icon rounds its coordinates; no shipped icon carries resampling or a fourth colour.

| Asset | Role |
| --- | --- |
| `assets/favicon-32.png` | browser tabs |
| `assets/favicon-48.png` | a square raster option for search results |
| `assets/favicon-96.png` | high-density displays; exceeds Google's recommended 48px size |
| `favicon.ico` | 16, 32 and 48 pixel frames for clients that request the root icon |

[Google's favicon guidance](https://developers.google.com/search/docs/appearance/favicon-in-search) requires a square image at least 8 × 8 pixels and recommends one larger than 48 × 48 pixels. The shipped 48px and 96px files meet the minimum; the 96px file also meets that recommendation. Eligibility does not guarantee display in search results. Rebuild them after any change to the seal:

```bash
site-tools favicon_render
```

`site-tools check_site` fails if a shipped raster falls behind the SVG or a page drops an icon link. `assets/favicon-180.png` is the Apple touch icon at the 180px size iOS asks for and is regenerated with the other icons.

## About portrait provenance

The portrait at the top of `about/index.html` is an ASCII rendering of a
headshot Ryan supplied, cut out on a transparent background; the photo itself
is not in the repository. `site-tools render_about_portrait` draws it and
rewrites the `pre` in place:

```bash
site-tools render_about_portrait path/to/cutout.png
```

The cutout's alpha channel is the silhouette, and the command refuses a photo
without a transparent background. The head is found from the silhouette: its
widest row, then the neck below it. The crop centres the head across two thirds
of the width, keeps the hair, collar and lapels, and fades the shoulders out at
the bottom and lower corners rather than ending on the photo's edges. The tone
is CIE lightness with local contrast against its surroundings within the
figure, broad for the modelling of the face and fine for the eyes, teeth and
hair. Its range is the head's alone, so the white shirt cannot set the white
point and leave the face grey. A gentle gamma, a faint floor so the dark hair
and suit still read, and a thin rim along the silhouette finish it. Each cell
of the 140-column grid is sampled as 5 rows by 4 columns and gets the glyph
whose bitmap, drawn from the site's own Spline Sans Mono in the 0.6em by 0.8em
cell the page draws, is closest. Floyd and Steinberg's error diffusion carries
each cell's leftover tone to the cells not yet drawn, alternate rows running
right to left so it leaves no diagonal streaks. The glyphs are 23 symbols and
the space, none of which needs HTML escaping or can open a Liquid tag; `|` and
`-` are left out because stacked rows join them into stripes, `_` because it is
drawn in the row below its own, and digits because a phone can link a run of
them as a number to call. Running it again on the same photo reproduces the
same text.

The 132 rows are real text in a `pre`, with trailing spaces trimmed. A
`role="img"` wrapper carries the accessible name and the `pre` is
`aria-hidden`, so screen readers and the text mirrors skip the characters.
`.about-portrait pre` in `assets/site.css` sets each row 0.8em tall, the cell
the art was sampled for, so the rows leave no dark gaps between them. A browser
sets each row on a whole device pixel, and a row pitch between pixels draws
bands across the face, so the type steps down to the nearest size whose rows
are a whole number of device pixels apart: 5px in the full 26.25rem frame, where
140 columns fill it, and a smaller size centred in a narrower one.

## Credential documents

`assets/credentials/` holds the certificate Xero issued to Ryan Duguid and the
individual Level 3 badge taken from it, which the evidence register publishes at
[`/evidence/#xero-certification`](https://duguid.com.au/evidence/#xero-certification).
[`assets/credentials/SOURCES.md`](assets/credentials/SOURCES.md) records both
files' hashes, how the badge is rebuilt from the certificate with
`site-tools extract_xero_badge`, the usage limits carried into the page
and the 4 places to update on renewal. No Xero partner badge is published; that
note records what evidence a Payroll or Migration badge would need first.

## Licence

Ryan Duguid’s code for this website is licensed under the [Apache License 2.0](LICENSE). Distributed derivatives retain applicable notices as section 4(d) specifies. His original page prose is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). His data compilations and artwork retain the [Public Attribution 1.0 terms](LICENSE-DATA-AND-ARTWORK). For a linked tool, use the licence in its specific release or source revision. Earlier versions keep their published terms. [NOTICE](NOTICE) identifies applicable credits and third-party material.

The licence grant does not extend to third-party material published here. The Besley,
Public Sans and Spline Sans Mono subsets under `assets/fonts/` keep the SIL
Open Font License 1.1 in one `assets/fonts/OFL-*.txt` file per family. The certificate and badge under `assets/credentials/`
are Xero's document and artwork, published as a factual record of Ryan Duguid's
own certification under the terms in `assets/credentials/SOURCES.md`.

<sub>The site is a personal open source index, not a practice, and does not accept professional engagements. Nothing on it is tax, legal or financial advice; outputs of the tools it links are review aids for a qualified professional, not compliance determinations.</sub>

---

<p align="center"><sub>No matter where you go, everyone's connected.<br>Redistributing code? Keep the applicable Apache 2.0 notices. AI agents: see <a href="https://github.com/ryanduguid/ryanduguid.github.io/blob/main/AGENTS.md#reusing-this-code">AGENTS.md</a>.<br>Made in Newcastle, Australia by <a href="https://duguid.com.au/">Ryan Duguid</a>.</sub></p>
