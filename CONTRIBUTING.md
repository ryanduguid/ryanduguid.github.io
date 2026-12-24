# Contributing

The site is HTML with shared Jekyll includes, checked by a Rust binary,
`site-tools` (the crate in `scripts/`), and a small set of Node tests. Read [DESIGN.md](DESIGN.md)
before changing a page.

## Local checks

Use Ruby 3.3 with the Bundler version in `Gemfile.lock`, Rust through rustup
and Node 24 LTS. Python is only needed for the optional pre-commit hooks.
Run `bundle install` once for the locked Jekyll build and
`cargo install --locked --path scripts` for `site-tools` (again after pulling
changes). A `site-tools` built from other `scripts/` sources than the checkout
refuses to write there (`--write`, `--update-baseline`, the `build_*` commands,
`check_ato_sources` with a baseline, report or issue path, and the other commands
that write files) and warns before any other command; the message names both
source digests. `.github/workflows/checks.yml` runs the pinned linters first, then the
site checks:

```bash
cargo fmt --manifest-path scripts/Cargo.toml --check
cargo clippy --manifest-path scripts/Cargo.toml --locked --all-targets -- -D warnings
site-tools check_site
```

Use `site-tools check_site --offline` to skip external requests while
checking the built pages and local links. CI runs the checks as 3 jobs side by
side, `--links`, `--mutations` and `--rest`, which together cover the whole list.
Before a push, `site-tools check_site --quick` runs the rest without the Rust test suites, so
a stale feed, text copy or design baseline shows up first.
CI uses `site-tools check_site --ci`:
pull requests whose changed files contain no links, templates or front matter
use offline checks, as do HTML changes limited to plain paragraph text in pages
whose only Liquid is the shared header, footer and stylesheet version. Potential link, template, script or configuration changes
keep live checks. Pushes to `main` use offline checks, because branch protection
admits them only after their pull request's checks; scheduled and manual runs
keep the full live sweep. An unavailable merge comparison runs
the live checks. PRs changing only the six excluded root documents (`AGENTS.md`,
`CLAUDE.md`, `CONTRIBUTING.md`, `DESIGN.md`, `README.md`, `SECURITY.md`) or `docs/`
use offline site checks and omit browser and Lighthouse execution. Lint, site
validation, dependency audit and the aggregate gate still run.
The selector requires an actual two-parent PR merge comparison; unknown or
mixed changes keep the full checks. Site validation verifies that the allowed
paths stay excluded from publication.

Transient HTTP 5xx and transport failures wait 1, 2, 4 and 8 seconds between
attempts. HTTP 429 and 5xx `Retry-After` headers take precedence. Each fetch
allows five attempts and at most 30 seconds of accumulated waiting; this is
separate from each request's 30-second timeout. Exhausted retries and permanent
HTTP errors still fail the live check, except on pull requests that run live
link checks: there `check_site --ci` passes `--transient-warnings`, and a link
still failing with HTTP 429, 5xx or a timeout after its retries is reported as a
warning (a `WARN` line and an Actions annotation) instead, as is a
`web.archive.org` snapshot that fails with any transport error (such as a
refused connection), because the archive refuses bursts of automated requests.
HTTP 4xx other than the refusals below, including a 404 from the
archive, and DNS and other transport failures on other hosts still fail pull
requests, and an own-repository link that warns still gets its identity and
archive lookup. The weekly scheduled and manual runs keep
every failure strict, so a host that stays down fails within a week.

On a server error from a `github.com/ryanduguid/<repo>/blob/<ref>/<path>` file
view, remaining attempts use `raw.githubusercontent.com/ryanduguid/<repo>/<ref>/<path>`.
This uses the same five-attempt and 30-second waiting budget. The direct file
must return HTTP 2xx at that exact HTTPS URL; redirects, missing files and
unknown refs fail. Repository identity and archive checks still run. This
qualifies the linked file's availability, not the HTML viewer. Other GitHub
routes, owners, query-bearing URLs, HTTP 4xx and transport errors keep their
existing handling.

The browser and Lighthouse jobs need `npm ci --ignore-scripts` and Chromium. The README
describes them. CI splits the browser tests across two Windows jobs with
Playwright's `--shard`, and the first also runs the type check, proof capture and
dependency audit. Lighthouse runs as three jobs: `LHCI_SHARD=2/3 npm run test:lighthouse`
runs the second job's pages, and leaving it unset runs every page.

The weekly and manual runs also take the whole browser suite through mobile WebKit
and desktop Firefox on Linux, in 2 jobs each. A failed weekly run or main push
opens an issue that lists the failed jobs, or comments on the open one. The next clean
run of the same kind closes it. Download `cross-browser-evidence-*` for the traces.

The homepage image baselines use Chromium on Windows. After an intentional
visual change, open the Windows browser job for that commit and download its
`browser-evidence-*` artefact. Compare the actual desktop and mobile images
with the committed baselines before replacing either file.

Run `npm run typecheck` after `npm ci --ignore-scripts` to check the calculator and WebMCP
contracts. TypeScript checks the existing JavaScript without emitting files.
The compiler cases in `tests/types/calculators.ts` must reject invalid input
and result types; the Node tests still check validation and rounding.

The business calculators work in integer cents. Money results round half up to
the cent. Margin, markup and variance percentages round half away from zero to
two decimal places, as Excel's ROUND does, and are worked out from the exact
cents ratio. A percentage that rounds to zero shows as 0.00%, never −0.00%. Keep
both rules in `assets/business-calculators.mjs` and the note on the calculator
pages in step.

Use `?v={{ site.asset_version }}` on versioned assets. The quoted value in
`_config.yml` is the first 12 hex digits of the SHA-256 over the files in
`VERSIONED_ASSETS` in `scripts/src/check_design.rs`, in listed order. This
covers the stylesheets, chart assets, theme, view mode and calculator entry
point. The design checks print the new value when any file changes and
check the rendered stylesheet URLs and order. Production serves the combined
stylesheet at `screen.css?v=<digest>` so older HTML still finds a stylesheet
after a deployment.

The browser job also runs `npm audit --audit-level=high`, including development
dependencies, and fails on high or critical advisories. Lighthouse reports are
retained for 7 days after failed runs.

Browser CI fails when a test passes only on retry. Failed attempts keep their
traces for diagnosis, even if a retry passes.

The source-freshness workflow checks the changelog's release links every day with
`site-tools stamp_source_freshness --check-releases`; its date-refresh and
production jobs run on Mondays only. This uses the GitHub
CLI to read releases and compares stable version numbers within
each package's tag prefix. API failures fail the check. A newer release needs
editorial review of the changelog and capability descriptions; the check does
not rewrite pages or evaluation pins. After it, the `tool-releases` job runs
`stamp_source_freshness --write-tool-releases` and opens a draft from
`automation/tool-releases-<commit>`. The draft carries the snapshot, tagged release rows,
Atom feed, pages and text mirrors. Before publication, the read-only job replays
the refresh from main and compares the result byte for byte. It verifies the
snapshot, licence names and JSON-LD pins, then checks the feed and mirrors.
The workflow leaves an open draft alone and continues checking live sources.
Review the prose, installation pins, release links and dates, and name any
licence the refresh left unnamed. Run `site-tools stamp_source_freshness --sync-releases`
before merging. Release drafts never auto-merge. For local checks, install
`gh` and sign in with `gh auth login`. Actions supplies its read-only token
to `gh`. The command does not read or print the token. Its offline tests
run through the site
check command above. The same run reads every tool page's `release-meta` line:
a page may keep a worked example pinned to an older release, but then the page
text must name the current release too, so a reader installing from the page
knows which version they get. `scripts/release_record.json` (below) is the
reviewed statement for the components it lists; this daily read covers the
tool pages outside it.

The same job also runs `site-tools release_record --verify-live` (below). When
either check finds drift (exit 1), the job opens or rewrites one issue titled
'Release references are behind the current releases', with a section for the
pages (one line per package for the changelog) and one for the release record,
comments when the list changes, and the first clean run closes it. Drift alone
leaves the run green. A check that only failed to reach its sources exits 2 and
fails the run; with no drift elsewhere, that leaves the issue as it was. When any
job of the Monday run fails, the last job opens or comments on an issue titled
'The weekly source freshness run failed', which the next clean Monday run closes.

The Monday run also keeps one issue open, titled 'Calculator rates are about to run
out', for the limits that `scripts/rate-limits.mjs` finds past or ending in the next
45 days, with what to read for each. The first run with none due closes it. The
script reads each limit from its engine in `assets`. A limit the engine does not
export goes in its `STATED` list. `scripts/rate-limits.test.mjs` fails when a dated
limit in `assets`, or a form with years to choose, is in neither. It cannot see a year
held only in a name or a sentence, a table keyed by the year it starts or a limit
earlier than the last one in its file, so add those by hand. For the list on any day,
run `node scripts/rate-limits.mjs YYYY-MM-DD`.

For a release-only verification after a fix, dispatch `source-freshness.yml`
with `releases_only=true`. This checks the releases and updates the tracking
issue. It skips production checks and leaves pull requests alone. Daily runs
still prepare release drafts. Date refreshes in GitHub Actions require
`main`; a manual run from another ref fails before refreshing dates.

When a date moves, the publish job verifies the checked patch digest, pushes
`automation/source-freshness-<commit>` and opens
its pull request with a GitHub App token. GitHub holds `pull_request` runs raised
with `GITHUB_TOKEN` for approval, and an unapproved run ends as a failed run with
no jobs; App-raised runs start normally. The App is installed on this repository
only, with Contents and Pull requests read and write and no Workflows permission.
Its client ID is the repository variable `SOURCE_FRESHNESS_APP_CLIENT_ID` and its
private key the secret `SOURCE_FRESHNESS_APP_PRIVATE_KEY`; the job requests a
token limited to those 2 permissions. The job then enables squash auto-merge, so
the pull request lands once the required checks pass and the branch is up to date
with `main`; it refuses a patch that changes anything but `tools/index.html`,
`tools/index.txt` and the `llms-full` mirrors. Subsequent scheduled runs update
the branch only whilst auto-merge is enabled. A draft or a paused pull request
stays with its reviewer. If initial setup stopped before enabling auto-merge,
review the existing pull request and enable squash auto-merge there.

The same workflow runs `site-tools check_production`, which fetches the
live pages and holds them to the delivery promises in the README: the five
Cloudflare response headers, the two edge redirects, and `mailto:` links that
arrive intact. Injected inline scripts are printed as notes because the page's
Content Security Policy blocks them; an analytics tag fails the check, because
the Privacy page says no analytics script is delivered.

The ATO refuses GitHub runners, so a scheduled task on the maintainer's machine
reads its pages every week instead of this workflow. The command
`site-tools check_ato_sources` reads the ATO pages cited in this repository and
in accounting-review-pipeline, au-fpa-pack, australian-accounting and
australian-accounting-skills through a local Chrome (`nodriver batch`), compares
each page's text with the copy in its `--baseline` folder and writes a dated
Markdown report to its `--out` folder (a live run needs both). A page that
returns an error status or no text, or whose text has changed substantively
since the previous run, fails the run and appears in the report with its diff
and the files citing it. Review those files against the changed page; the next
run compares against the new text, so the report is the record. A cited page
that returns HTTP 404 or 410 is noted and held, with its first date in a `.dead`
file in the baseline folder, until a read at least 3 days later agrees; it is then
listed as a dead link whose citations need repointing. The hold is per URL, so a
replaced citation starts its own, and a page that reads again clears it. A cited page whose 'Last updated'
date is after the check date of an accounting question answer citing it
(`fact_checked`, else `facts_checked` in `_data/accounting_questions.json`) also
fails, even on the run that first reads it; recheck those answers and set their
`fact_checked`. A cited page dated after the newest `checked_at` of a rate CSV's rows
citing it fails the same way; recheck those rows and set their `checked_at`. For rate
rows, a page with no 'Last updated' date is dated by its 'Published' date; a page with
neither is listed in the report's notes as undated and passes, so only the text
comparison watches it. A change only to
a legal database page's related documents count, a result count, the external
link label or the Last updated stamp, or to a hub page, newsroom or single-page
application, is listed as needing no review and passes; a changed Last updated
stamp beside other changes is shown as a hint. A cited URL that redirects
permanently (301 or 308 at every hop) is listed with its target, ready to
replace in every citing file, including `scripts/src/check_links_data.rs` and
`scripts/src/site_contracts/data.rs`; like a substantive change, it raises the
issue each week until the citations are updated. With `--issue FILE` the command also
writes these findings as the body of the GitHub issue the scheduled task opens,
naming only public URLs and repository paths. The command saves the report before it
moves any baseline, and a rerun the same day adds to that day's report. A run
reads at most 1,000 URLs: over that it takes the watched pages, then those the last
run left over (listed in `left-over.txt` in the baseline folder), then those new to
the baseline, then those read longest ago, and the report says how many it left for
a later run. A page with a permanent redirect, or answers or rate rows to recheck, counts as read
longest ago, so its finding is raised every run unless left-over and new pages fill the run. `site-tools check_ato_sources --list` prints the URLs and citing files
offline. Its tests run through the site check command.

The same sweep reads 32 pages outside the ATO whose figures their publishers
revise, listed in `scripts/src/watched_pages.txt`: the Coal LSL levy
(2.7%), land tax, transfer duty and payroll tax rates by one figure from each
scale, ASIC fees, the Services Australia rates and tests behind the Centrelink
calculators, and WorkSafe Victoria's industry rates. South Australia's payroll
tax page is left out, because its text can differ between 2 reads of the same
page. It reads them whether or not a file cites them. When one changes,
the report also lists every file containing each watched value, because the
calculators and examples reuse these values without citing the page. Update the
value in that file with the pages that use it.

The sweep also reads every `source` and `fact_sources` page behind an accounting
question with a non-empty `fact`. These references come from
`_data/accounting_questions.json`; relative links resolve against
`https://duguid.com.au`, and the sweep leaves out this site's own pages. Missing references, credentials, non-default ports and
URLs outside the sweep's supported public HTTPS hosts stop the run before
fetching. New source hosts need an explicit addition to `FACT_SOURCE_HOSTS`.

Each page under `/rates/` is rendered by `_layouts/rate.html` from its front
matter: title, headline, dates, JSON-LD fields and questions. The `fact_check`
suite reads the row of the page's CSV in force today in Sydney and fails if the
title lacks that period and value, if the headline or the `/rates/` entry shows
another value, or if a Source checked date differs from `checked_at`. A row for a
later period can go in early: the page may state it second, and the check asks for
it first from the day it starts. After a new row or a recheck,
update the front matter, the page's CSV note and the `/rates/` entry together.
Last reviewed is this page's editorial check. `date_modified` is the day the
content last changed; it sets `dateModified`, and the sitemap date matches it.

A rate row may also quote its source. `source_quote` holds the words of the
`source_url` page that state the figure, one sentence, list item or run of table
cells copied from the page as read, with each run of whitespace, including tabs
and no-break spaces, written as one space;
`source_quote_sha256` holds the SHA-256 of the quote's UTF-8 bytes and
`source_quote_read_at` the date it was copied. `check_rates_register` fails a
quote whose digest differs, or which lacks the figure of any column that
`QUOTED_FIGURES` in `scripts/src/rates_register.rs` names for its table, with
`%` or `c` after it (or `Nil` for `0%`) where that entry says the source writes
one; a quote in a table not listed there fails too. A figure must appear as the CSV writes it, except the
general interest charge daily rate, which the ATO sometimes writes without its
trailing zeros and which therefore need only equal it in value. The check proves
only that the named figures are present in the quoted words, not that each is in
the right cell or period of the source: the reviewer of a new or rechecked row
confirms that, and the weekly sweep flags the row for recheck when its source
changes: `check_ato_sources` lists each row whose read page no longer holds its
quote, whitespace aside.
After rechecking the figure, copy the new words, digest and date.

`scripts/design_baseline.json` pins digests of `robots.txt`, `sitemap.xml`, the
rates pages and every page's JSON-LD (`llms.txt` is verified structurally by
`scripts/tests/llms.rs`, `check_design`, `build_llms_full --check` and
`scripts/webmcp-tools.test.mjs` so concurrent PRs do not conflict on a whole-file hash).
It also pins the main text and links of the protected pages and counts of
protected footer text, alongside fixed design contracts (fonts, CSP, favicons and
proof images). `site-tools check_design` fails when a rendered page, protected
file or count no longer matches its pin, or when a design contract is broken.
After an intended change, run `site-tools check_design --update-baseline`, which
rebuilds the site with Jekyll and re-pins each page at its published path in
`_site`, and check that the baseline diff touches only the pages you changed.
Without a `Gemfile` it needs a current `_site`. `--update-from-build _site` pins
an existing build and `--update-from-build .` pins a flattened render that holds
the baseline; both paths are relative to the site root. Protected files are
still read from the source tree. When a protected page moves or is deleted,
change or remove its baseline key. Then run `site-tools check_site --offline`
against the rendered site.

## Payday Super calendar

The calendar in `_data/payday_super_business_days.json` records the initial
source check in `official_sources.checked`. Its original Python generator
is outside this repository. The published [daily CSV](tools/payday-super/business-days/payday-super-business-days-v2.csv)
records a later source review and separate checks for unresolved dates.
Keep those review dates distinct from the last date the calendar covers.

When updating the calendar, check each jurisdiction’s sources and record
the dates actually reviewed. Update both files and the public calendar.
Use the ISO date and jurisdiction to match days, as holiday punctuation
can vary. Run `cargo test --manifest-path scripts/Cargo.toml --test fact_check payday_business_days_csv_matches_the_calendar_copy`
to compare every date, status, reason, holiday, jurisdiction and CSV check date.

## Effective life tables

`tools/depreciation-rates/effective-life.json` holds Schedule 2 of the
Commissioner of Taxation's effective life determination. `site-tools
build_effective_life` builds it from the instrument's EPUB on the Federal
Register of Legislation; never edit it by hand. Its `source` block records the
instrument, its registration date, its URL and the date it was read, and
`scripts/depreciation-rates.test.mjs` holds the page to the same details.

When a new or amending determination is registered (the ATO page 'Effective life
determinations, rulings and law' names the current instrument):

1. Download that version's EPUB from the Register into an empty folder and unzip
   it. The tables are in `OEBPS/document_1/document_1.html`.
2. Rebuild the file with that version's details:

   ```bash
   site-tools build_effective_life --write --source <path to document_1.html> \
     --register-id <ID> --registered <YYYY-MM-DD> --source-url <URL of its text> --read <YYYY-MM-DD>
   ```

   The builder stops at any row it cannot read, and at any entry of
   `NESTING_CORRECTIONS` that does not match exactly one row: remove an entry
   the new text no longer needs. With `--check --source <file>` it compares the
   committed file with a source and writes nothing.
3. Review the diff. The file has one line for each row, so each life that was
   changed, added or removed is one line.
4. Compare the file with a second format of the same version, the Register's
   Word file or its authorised PDF: the rows in each table, then every
   description, life, flag and date.
5. Update the counts and sampled rows pinned in `scripts/tests/effective_life.rs`
   from the authorised PDF, and its `DATA_SHA256` once step 4 finds no
   difference, then the instrument, counts, dates and attribution the page
   states. A new instrument also needs its ATO legal database citation (such as
   LI 2025/20) and commencement date in `INSTRUMENTS` in
   `assets/depreciation-working.mjs`.
6. Reread the page's sections beyond the tables against the law in force and
   move its Sources checked date. Finish as for any content edit: a changelog
   row, `build_feed --write`, `build_llms_full --write`, `check_design
   --update-baseline` and `check_site`.
7. Rebuild the effective life pages from the new file, as 'Effective life pages'
   below describes, before step 6's `check_site`, which fails until they match.

### Effective life pages

`site-tools build_effective_life_pages --write` writes a page for every life in
`effective-life.json` under `tools/depreciation-rates/industry/` and
`tools/depreciation-rates/asset/`, a group page for each Table A sub-industry and
each Table B asset with rows under it, the 2 index pages, a page under
`tools/depreciation-rates/compare/` for each asset name used in more than one
industry or table and an index of those pages, a text mirror of each page,
`tools/depreciation-rates/sitemap.xml`, `tools/depreciation-rates/llms.txt`
and `_includes/effective-life-groups.html`, which the depreciation rates page
includes to link every group page. A Table B asset with a life of its own has an
asset page; one that only points to another row has none. Never edit these files
by hand. `--check` compares them with the data and writes nothing.

Git holds the files beside those 3 folders and, for review, the pages and mirrors of
5 samples: `industry/`, `industry/accommodation/`, `industry/accommodation/bedding/`,
`asset/computers-and-computer-equipment/` and `compare/forklifts/`. `.gitignore` leaves
out the rest. `--generate` writes the pages with the dates the address map holds,
removes any that another branch left behind and then runs `--check`. `build_site`,
`serve_site`, `check_site` and every other command that builds the site do this before
Jekyll. CI builds the pages twice, compares the 2 results, compares the committed
files with Git and counts the pages and sitemap entries against the address map.

A name page compares one asset name across industries and tables. A row's name
is its wording without bracketed asides, without what follows its first colon
and with plurals folded, so 'Carpet' and 'Carpets (excluding fixed carpet
tiles)' are one name. A name gets a page when rows with a life carry it in 2 or
more groups, it reads as an asset (its last word is plural, or it stands as a
top-level row or heading somewhere) and the page would list 3 or more rows. The
page lists the rows of that name, including rows under a heading of that name,
then the related rows: those whose wording ends with the name, starts with it in
the plural or lists it in an aside. What a row excludes or incorporates is not
read. Each row of that name links back to the page. In
`scripts/src/effective_life_pages/name.rs`, `NOT_ASSETS` holds the plural names
that mean nothing without their heading, such as 'Other assets', and `KINDS`
the rows that only say which kind of their heading's asset they are, such as
'Roller' under 'Crushers'.

`tools/depreciation-rates/effective-life-pages.json` is the address map: each
page's key (its table, headings and wording, or `N` and a name's words),
address, date published, date modified and content hash. `mirrors_sha256` covers
every page's `index.txt` copy, so a change to those copies alone also shows in
review. The map is the only source of addresses and dates. An
address, once in the map, does not change; `published` never moves; `--write`
moves `modified` to today only for a page whose content changed.

After a new determination:

1. Run `--write`. If the data no longer has a page the map holds, it lists each
   one and refuses, as a published address must not disappear.
2. Note each listed page's `url` and `published`, delete its record and run
   `--write`: the rows that are new to the map get records of their own.
3. For each listed page, find the row it became (a reworded row, or one moved to
   another heading), set that row's `url` and `published` back to the noted ones
   and run `--write` again, which moves the page to its old address. A row removed
   outright has no successor: its address now returns 404, since GitHub Pages
   cannot send a 301. Record each such removal in the changelog row.
4. Run `--check` and review the diff: the samples show the new text, and the map shows
   each page that changed as a moved `modified` date.
   `scripts/tests/effective_life_pages.rs` pins the page counts and lists the pages
   whose opening sentence may run long (`LONG_LEADS`): update both from the new determination after reading the pages they name.
   Read each new name page too, and add a name that is no asset to `NOT_ASSETS`.
5. After the change is deployed, tell search engines once. `--indexnow` prints
   the IndexNow request body for the pages dated by the last `--write`; POST it to
   a search engine's `/indexnow` endpoint as JSON. A 200 or 202 is success; 403
   means the key file at the site root does not match; 422 means a URL is on
   another host. Run `--indexnow` after the last `--write` and before the next:
   a second `--write` on another day dates only what it changed, so the first
   batch is no longer listed. If the last `--write` moved no date, as when only
   `mirrors_sha256` changed, skip this step: `--indexnow` would list an earlier batch.

## Ozzit reference examples

The ten examples use the documented release's function index. Edit the reviewed examples in
`scripts/ozzit_reference_examples.json`, then run
`site-tools build_ozzit_reference --write`. The builder takes the documented tag
and workbook hash from `scripts/release_record.json`, so a release bump adds the
tagged index, function reference and reference record in `assets/`, updates the
release record and edits the page prose. It
fails when a page states a function, help-table or named-formula count that
differs from the index. The ordinary site checks
require the generated include to match both inputs. They also require every
formula to match the native Excel inputs and results. When the documented release
and the Excel check differ, the reference record's `example_evidence` names the
checked release and workbook hash. The v3.8.0 reference points to the v3.6.0
record in `assets/ozzit-reference-v3.6.0.json`. Each example records its result shape and a
Python format template. The generator formats every recorded result and requires
that display to equal the reviewed expected text, including array values and totals.

Changing a formula requires a new native Excel check against the named release;
editing an expected display also requires checking it against the raw result.
The workbook remains the authority. The 15 November 2026 record used the v3.6.0
`tools/excel_eval_formulas_verified.ps1`, opened the release asset, whose SHA-256
equals the workbook at the signed tag, read-only and confirmed the hash was
unchanged after closing it without saving. The v3.5.0 and v3.4.2 indexes and their
records stay in `assets/` for links to the earlier releases.
The results establish arithmetic for these examples, not an accounting treatment.

The 6 module pages under `tools/ozzit/functions/` come from
`assets/ozzit-function-reference-<tag>.json`, which Ozzit's
`ozzit function_reference src functions.csv <output>` command writes from each
function's help block in the release source. `site-tools build_ozzit_reference --write`
then writes every page from that file, and the site checks require each entry to match
the pinned index: name, module, previous name, one-line description and signature,
with no name missing or repeated. A sentence of help text that uses a word the copy
check refuses is left out, with a link to the released source. For a new release, run
that command on the tagged `src/` and `functions.csv` and save its output under the
tag's name beside the index.

## Jekyll and plain CSS

Jekyll 4 uses `jekyll-sass-converter` with `sass-embedded`. Keep the site’s
stylesheets as plain CSS under `assets/`. The test in `scripts/tests/build_site.rs`
rejects `.scss` and `.sass` sources and stylesheets with front matter.

Actions builds the validated Pages
artefact, so we can test Jekyll upgrades independently of the Pages builder.
Compare the rendered output and run the full offline check, browser suite
and Lighthouse before changing the pin. Keep committing the feed and text
mirrors for the source checks and merge drivers.

The root npm overrides keep Lighthouse CI on a Chrome launcher compatible
with Lighthouse and replace the old FTP client requested by `get-uri`.
Both the root and service override `test-exclude` to avoid older `glob` and
`minimatch` versions with advisories. The service also pins `ws` under
`miniflare`. Remove each override when the parent accepts a fixed version.
Run `npm audit` in the affected package and rerun the browser, capture and
Lighthouse checks after changing the root overrides.

GitHub runners cannot fetch [SBR](https://www.sbr.gov.au/) or
[SuperStream standards](https://softwaredevelopers.ato.gov.au/SuperStreamStandard).
Both returned HTTP 200 locally on 10 September 2026. In
run 34593410260,
the runner also timed out on [applying for an ABN](https://www.abr.gov.au/business-super-funds-charities/applying-abn),
[final pay](https://www.fairwork.gov.au/ending-employment/final-pay) and the
[TPB register](https://www.tpb.gov.au/public-register). These 3 URLs returned
HTTP 200 locally on 11 September 2026. In
run 36531719107
it timed out on the National AI Centre's
[implementation guidance](https://www.ai.gov.au/staying-safe-and-responsible/essential-ai-practices/guidance-ai-adoption-implementation-guidance)
and [AI systems register](https://www.ai.gov.au/staying-safe-and-responsible/essential-ai-practices/ai-systems-register)
pages, which returned HTTP 200 locally on 29 September 2026. In
run 43794456386
the runner's connection to Tasmania's
[rates of duty](https://www.sro.tas.gov.au/property-transfer-duties/rates-of-duty)
ended before a response, which returned HTTP 200 locally on 16 November 2026. In
run 43966788055 it did the same for 6 more Tasmanian land tax and first home pages
the land tax and transfer duty calculators cite; each returned HTTP 200 locally
on 17 November 2026. In
run 44015978829 it timed out 4 times on the ATO's
[GDP adjustment](https://softwaredevelopers.ato.gov.au/GDPupliftfactor) page that the
PAYG instalments calculator cites, which returned HTTP 200 locally on 17 November 2026
and timed out 4 times again in run 44173032679 on 18 November 2026.
In run 44229492536 the runner's connection ended before a response for 3
Tasmanian foreign investor duty surcharge pages the foreign buyer surcharge calculator
cites; each returned HTTP 200 locally on 18 November 2026.
In run 45010467606 on 22 November 2026 the connection ended the same way for the
Tasmanian first home owner grant eligibility page the first home owner grant
calculator cites, which returned HTTP 200 locally that day.
In run 45947107085 on 27 November 2026 the runner rejected the certificate chain
(unknown issuer) of the 2 South Australian portable long service leave pages the
portable long service leave levy calculator cites; each returned HTTP 200 locally
that day.
The link checker
reports every exact URL in `CI_MANUAL_URLS` as requiring manual verification in
GitHub Actions. Run `site-tools check_links` locally before changing any
of them; local runs still fetch them all. Remove the CI exceptions when runner
access works again.

Actions run 37219134539 returned HTTP 404 for the LinkedIn profile linked from
About and Contact. A public browser reached LinkedIn's login wall, and Ryan
confirmed the profile URL on 5 October 2026. That exact URL now requires manual
verification in CI. Local checks still fetch it and fail on HTTP 404; other
LinkedIn URLs receive no CI exception. Remove this exception when runner access
works again.

Government sites often refuse automated requests, GitHub's runners most of all:
by 19 November 2026 the checker held 209 cited ATO, state revenue, holiday and
legislation pages on a list of exact URLs allowed to answer HTTP 403, each loaded
locally or in a browser, every one on a `.gov.au` host, and every new citation of
such a site needed an entry. The link checker therefore reports an HTTP 403 from a
`.gov.au` host, and LinkedIn's HTTP 999, as "refused the runner": a `REFUSED`
line, an Actions annotation and a count at the end, but not a failure, because the
refusal says nothing about the page. A timeout from a `.gov.au` host, after its
retries, is a warning on every run, as those firewalls drop the runner's requests
without answering. After 4 such timeouts in a row the check stops asking that host
and warns about its other links too. Check a refused source in a browser when you
cite it or edit its citation. A 403 from any other host still fails, as cloud
storage answers 403 for a missing file, and so do a 404, 410, 401 or any other
HTTP error.

On 27 November 2026 developer.xero.com answered HTTP 403 to the runner on all 8
links the site makes to it, whose 6 pages each returned HTTP 200 locally that day,
so a 403 from that exact host is reported as refused
the runner too. Xero's other hosts get no exception. On 24 December 2026
www.workcoverqld.com.au, Queensland's statutory insurer, did the same on all 3
links the site makes to it, whose pages each returned HTTP 200 locally that day,
so it is treated the same way.

## Release claims

`scripts/release_record.json` is the reviewed statement of which release each page
documents, which release is published, and which release each preserved evaluation
reproduced. `site-tools check_site` validates the pages against it offline; no
ordinary build fetches a version number.

Refresh it deliberately, not on a schedule:

```bash
site-tools release_record --verify-live
```

That reads the public GitHub, PyPI and MCP registry records and reports drift. It
changes nothing. It exits 1 when a source has drifted, is absent or has changed,
and 2 when no source could be read; `GH_TOKEN`, when set, authenticates its
GitHub API calls. Review each difference, then update the record and the pages it
covers together. A newer release does not change a preserved evaluation: those keep
the version they were run against, and the tests fail if one is quietly upgraded.
A page may document an older release than the published one, but it must say so in
its own words, naming both versions. A page documenting a published release whose
record carries `asset_sha256` must link its `download_url` and show that hash and
the asset size in bytes.
For a component with engine pins, an older guide must also record its release's
pins in `documented.pinned_engines`. The checker validates the guide against those
pins; the component's `pinned_engines` still describes the published release.
When the MCP registry still lists an older version than the published one, record
it as `published.registry_lag` with that version and the sentence the documented
page uses; `--verify-live` then reports drift once the registry catches up, and the
offline check refuses a documented page that says the registry still lists, shows
or has not caught up with a version whilst the record holds no lag. When GitHub holds a newer
release than PyPI, because the owner has yet to publish it, record the older version as
`published.pypi_lag` with the sentence the documented page uses; `--verify-live` then expects
PyPI to serve that version, reports drift once it catches up, and the offline check refuses a
documented page that lacks the sentence. Other pages
that name the published release are listed in the component's
`published_mentions`, each with the text the page must show, where `{version}` is
the published version and `{<engine>}` that engine's pin in the component's
`pinned_engines`, the published release's pins.

## What an agent can be made to run

`llms.txt`, the per-page text alternates, the README and everything the index
links an agent to, including the agent-skills manifest, are instruction files:
an agent reads them and runs what they say. So an install command in them executes on
a reader's machine, and two things follow.

A package name nobody has published is claimable by anyone, who then serves their
own code from a command printed in an official file. An unpinned third-party
command runs whatever that registry serves at read time, so someone else's later
release changes what this site tells an agent to do. Ryan's own names can
only run one of his own releases, so those may stay unpinned; anything published
by someone else names its version.

`scripts/agent_file_policy.json` is the reviewed record of every package those
files can install, and `site-tools check_agent_files` holds the pages to it
offline. It also refuses invisible and direction-control characters, which a
reader never sees and a model reads in full.

Refresh the record deliberately:

```bash
site-tools check_agent_files --verify-live
```

That asks PyPI and npm whether each recorded name is still published and reports
drift. It changes nothing. A name of Ryan's that stops being published is the
finding that matters: the name is then free for someone else to claim while these
files still tell agents to install it.

## Passage rules

`site-tools check_passages` holds each page in `sitemap.xml` to the rules below, so a passage quoted alone keeps its subject and a page answers before it explains. It reads each page's `index.txt`, the visible main text, so run `site-tools build_site` and `site-tools build_llms_full --write` first. `site-tools check_site` runs it.

| Rule | Limit |
| --- | --- |
| The page's lead, the first paragraph after the H1 | required, at most 45 words |
| The first sentence under an H2 or H3 | at most 45 words, and no filler opener such as 'In this guide' |
| Prose and list items under one heading, H1 to H4; tables and code do not count | at most 400 words |
| The first passage of 12 or more words under a heading | no dangling opener such as 'This', 'It' or 'However' |
| The page's passages of 12 or more words without a dangling opener | at least 85% |

The limits, phrase lists and first-sentence rule come from `thresholds.json` in [seo-skills/geo-audit-skill](https://github.com/seo-skills/geo-audit-skill) 1.2.1 (MIT). They are that project's heuristics; no study shows that meeting them causes a citation. The site differs in 3 ways. The page lead limit covers the whole paragraph, which is stricter. A section ends at the next heading, not the next H2, because a question or Ozzit page holds many short H3 answers and each answer is the passage a reader lifts. The dangling opener is a failure for a section's first passage, where the 85% share alone would let a section open on 'It'.

Fix a failure by rewording, splitting a paragraph or adding a heading that names the topic. Change a limit only with a stated reason in the pull request.

## Visibility benchmark

`docs/visibility-benchmark/` holds the reviewed prompts and any recorded captures,
and stays out of the published site. Read its README before recording a round.

```bash
site-tools visibility_benchmark --template > docs/visibility-benchmark/captures/round.json
site-tools visibility_benchmark --check docs/visibility-benchmark/captures/round.json
site-tools visibility_benchmark --summary docs/visibility-benchmark/captures/round.json
```

With no path, `--check` and `--summary` read every capture in that directory. A
named file that does not exist fails rather than being skipped. The template is
deliberately unfinished: it needs a recorder, and an observation marked complete
needs its evidence, so it does not validate until a real round is recorded in it.
A summary validates first and withholds every metric when any selected file fails.

Install the git hooks once with `python -m pip install "pre-commit==4.6.2" && pre-commit install --hook-type pre-commit --hook-type pre-push`; they run `cargo fmt` and `cargo clippy` when the Rust site tools change, and the design contracts on the rendered site (`cargo test --locked --test design`, which builds the site with Bundler; without Bundler and the site's gems the rendered tests are skipped, not failed) before each push.

## Pull requests

Contributed software uses Apache-2.0. Original page prose uses CC BY 4.0. Data compilations and artwork retain their existing terms. See [NOTICE](NOTICE) and
[LICENSE](LICENSE).

Suggested resources should support Australian accounting work, have clear
documentation and current maintenance where applicable, and be open source
software, official public resources or free developer interfaces.

## Adding a calculator

1. Record the primary sources, their dates and the supported period. Add
   fictional boundary cases and a worked example in `_data/calculator_cases.json`
   or `_data/individual_tax_cases.json`. Keep real client information out.
2. Add the engine in `assets/`, register it in `assets/calculator-registry.mjs`
   and connect the form, result and errors in `assets/accounting-pages.mjs`.
   Match the existing family’s WebMCP descriptor and registration.
3. Add the form to `_includes/calculators/`, its page under `tools/`, the
   directory entry and relevant links in `_data/calculator_related.yml`.
   Check labels, field notes, keyboard access, Copy result, Print working and which
   inputs can be shared. A result that does not name its year or period sets it in
   the form's `data-period`, and its served example starts with the same words.
4. Cover the calculation, its refusal cases and the WebMCP result in the Node
   tests. Record the upstream revision for differential fixtures. Add meaningful
   mutations in `scripts/src/mutation_check/table.json` and browser coverage.
5. Update the sitemap, changelog, machine index and any affected totals.
   Run `site-tools build_calculator_examples --write` and the page generation
   steps in [Local checks](#local-checks). Run `site-tools check_site --offline`
   and the browser tests.

### Worked example

Each calculator states one worked example in a section before its boundary cases
and at the end of its `llms.txt` entry. The section sits below the calculator so the
form still opens within a phone's first screen. Its boundary cases declare it as `"example": "..."`, a sentence
that fills `{call.0.year}` or `{result.tax}` from the first case, the one the form
opens on (`{path|n}` copies a number as it is, `{path|%}` states a fraction such as
`0.045` as `4.5%`, refusing a negative or non-numeric value; other numbers are money, negatives in
brackets, and ISO dates read as long dates). `{checked}` gives the calculator's
`checked` date and `{checked|fy}` the income year that holds it (`|fy` is refused on any other path), so a figure that rests
on a rate or threshold set each year names its year or an as-at date; a `checked` that is not a real calendar date written
`YYYY-MM-DD` is refused.
`{path=expected:words}` states the typed words only while the case holds exactly
`expected` there (`true`, `false` and `null` only as those JSON values), so an
assumption such as residency or a gross-up type stays the case's. `{path<0:words}`
states the typed words only while the amount there is negative, so a bracketed
amount can say it is a loss (nil is not negative). Either form refuses empty words, a
brace inside the field and a field holding both `<0:` and `=`. Only `call.`,
`result.` and `checked` are read, never a case's hand-written title, input or output.
The builder refuses an empty value, an amount finer than a cent, a control character,
one of the listed currency signs (`$`, `＄`, `﹩`, `€`, `£`, `¥`), a character Rust counts
as a digit and a number word before 'per cent' or a currency word typed outside a
placeholder. It has no number-word parser, so check typed words by eye. It allows a reference after
`Division`, `section`, `label`, `ITAA`, `type` and the like (`Division 7A`,
`section 12(3)`, `label 1E`, `type 1`). It
also refuses an `llms.txt` URL listed twice or text after an entry's example. After editing
an example or a case it names, run `site-tools build_calculator_examples --write`, then
build the site and run `build_llms_full --write`.

Any other dollar figure in a calculator's title, heading, lead or description (on a
standalone tool page, its `<title>`, `<h1>`, lead and meta description), or in its `llms.txt`
entry before the example, is a rule figure such as a threshold, cap or fee.
`scripts/published-figures.test.mjs` binds each to the engine by value (exactly the value the
engine returns for one of the page's boundary cases, or a boundary its answer changes at
between a cent or a dollar either side, with the answer at the figure itself on the side the
page puts it), by label (a pattern the words beside every statement of it on the page must
match), by income year (each engine call the binding makes is for a year the page states
beside the figure, where both state one, and where the figure's clause, or a field stating
one date, starts or ends that period, the binding must also hold with its calls moved into
that day's income year on the page's side of the day, and fail with them moved by whole months
to the other side, unless the binding records that the figure continues there) and by unit ('$3 million' is 3000000). Adding, changing or removing such a figure needs
its binding there. Rule figures that are not dollar amounts, such as cents rates,
percentages, day counts and dates, are outside this check, as are figures in the page body,
its option labels and its `faq` entries.

Keep every link to a live target, keep marketing vocabulary out of visible
text, regenerate `feed.xml` with `site-tools build_feed --write` after a
changelog edit, and regenerate `llms-full.txt` with `site-tools build_llms_full
--write` when a page's main text or `llms.txt` changes. That command also writes
each page's entry to `index.txt` beside it (the Machine view fetches that file)
and copies the canonical `llms.txt` to `.well-known/llms.txt`; do not edit those
copies by hand. Each section part stays within 96,000 bytes; a page longer than
that, such as the changelog, continues in the next numbered part of its section,
cut after a whole line outside any fenced block, and the part index lists it again
with '(continued)'.

`.github/review-generated.json` lists the generated files that a pre-merge review
may omit, because its build reproduces them and the `--check` runs in CI fail when
the committed copies are stale. The review tooling reads it from the pull
request's base, so a pull request cannot widen its own list. The `--check` runs of
`build_rates_json`, `build_ozzit_reference`, `build_effective_life_pages` and
`build_llms_full` also fail when a file they write is missing from the list, so a
pull request that adds a page or an `llms-full` part adds its entries too (the
effective life address map is an input as well and stays in review). A generated file it
does not name, such as a new `llms-full` part, stays in review until it is added.

Concurrent pull requests each add a dated row at the top of a changelog table,
so a plain rebase stops in `changelog/index.html` and again in
`changelog/index.txt` and `feed.xml`. `.gitattributes` assigns
those files to the `changelog-rows` merge driver. Each pull request that adds or
edits a page also rewrites the files the builders write from the pages:
`llms.txt`'s part index, `.well-known/llms.txt`, `llms-full.txt` and its parts,
the other `index.txt` copies and `scripts/design_baseline.json`. `.gitattributes`
assigns those to the `generated` driver, which keeps the current side, merges
`llms.txt` outside its part index and merges the baseline's keys. After
installing `site-tools`, configure both once per clone; worktrees share the
setting, and removing one means removing its whole `merge.<name>` section:

```bash
git config merge.changelog-rows.name "changelog rows in date order"
git config merge.changelog-rows.driver "site-tools merge_driver %O %A %B || git merge-file -L current -L base -L incoming --marker-size=%L %A %O %B"
git config merge.generated.name "builder output, rebuilt after the merge"
git config merge.generated.driver "site-tools merge_driver --generated %O %A %B %P || git merge-file -L current -L base -L incoming --marker-size=%L %A %O %B"
```

Merge the default branch with `git merge --no-commit origin/main`, resolve any
conflict in a page source, then rebuild before committing: `site-tools build_feed
--write`, `site-tools build_llms_full --write` and `site-tools check_design
--update-baseline`, in that order. The driver also keeps the current side of
`tools/depreciation-rates/llms.txt` and the 5 sample effective life pages' `index.txt`
mirrors, so when both sides changed those pages, run `site-tools
build_effective_life_pages --write` first. The address map has no merge driver: if only
its `mirrors_sha256` line conflicts, keep either side's line before that run. A generated
file the merge kept from the
current side is stale until then, and the `--check` runs fail on it. GitHub runs
no merge driver, so a pull request page still reports these conflicts until the
default branch is merged in locally. Git takes merge attributes from the
checked-out branch, so a branch cut before a change to these `.gitattributes`
lines merges with its old ones: for that merge, first copy the default branch's
with `git show origin/main:.gitattributes > "$(git rev-parse --git-path
info/attributes)"`, and delete that file after it. A `site-tools` older than
`--generated` leaves Git's markers in these files.

The driver runs Git's three-way merge, then resolves only conflicts where both
sides added dated changelog rows, or whole feed entries from one changelog table,
and changed nothing else at that point, and the feed's own `<updated>` date,
which takes the later side. It keeps both sides' additions, newest date first; on
the same date the incoming side goes above, so a rebased pull request's row stays
on top. If any other conflict remains in a file, or `site-tools` cannot run, the
command falls back to `git merge-file` and the whole file keeps Git's markers:
resolve the sources, restore `feed.xml` from either side (`git checkout --ours
feed.xml`), since `build_feed` reads its published IDs, then rerun `build_feed
--write` and `build_llms_full --write`. The `--check` runs still compare the committed files with a fresh
build, so a resolution that differs fails the site checks. Without the
configuration, or in GitHub's web conflict editor, Git merges these files as
before.

Each changelog row's `id="entry-<feed ID>"` anchor holds its published Atom ID,
so a row keeps its ID when it moves or its wording changes. Never edit, copy or
remove an anchor; regenerate the feed after the edit. A new row gets its anchor
from `site-tools build_feed --write`, which hashes its date and title. A
`data-feed-id` on a row's `<tr>` must match its anchor. The site checks test
this behaviour and reject invalid, conflicting or duplicate IDs.
Date each new site row by the day its change was published (merged), in
Australia/Sydney time.
The sitemap contains indexable HTML only; `robots.txt` links both text indexes.
Add or update tests with every change to behaviour: new functionality needs a
test that fails without it, and a fixed defect needs a regression test, in the
Python checks, the Node tests or the browser tests as fits the change.
For a potential security vulnerability follow [SECURITY.md](SECURITY.md).

The site-check runner reports elapsed time for the Jekyll build and each
subcommand, including a failing command. Compare the same event, source revision
and runner before changing check coverage. These timings measure elapsed time;
they do not establish billed minutes or savings.

## Current tool releases

Read the component’s licence at the new tag or source revision. Record its name against that version in `_data/tools.json` and point the product’s software JSON-LD licence to the same file. `--write-tool-releases` records the name itself, and pins the page’s JSON-LD in `scripts/design_baseline.json`, only when the licence file the page links has the same Git blob at the new version as at the version it leaves and that version’s licence is named. A changed file, one it cannot read or a version nobody named is left without an entry: the page then shows ‘Licence for this version’ and the site checks fail until a person names it. Keep install instructions that use an older version linked to that version’s licence.

Run `site-tools stamp_source_freshness --write-tool-releases` to read published stable GitHub release tags and refresh `_data/tool_releases.json`, the twelve tool pages' software JSON-LD, `sitemap.xml`, names in `tools/index.html` and the current MCP version in `llms.txt`. `--build` performs the same source refresh and then runs the ordinary Jekyll build. After editing `_data/tool_releases.json`, `changelog/index.html` or capability prose offline, run `site-tools stamp_source_freshness --sync-releases` to stamp the tool pages, `sitemap.xml`, `tools/index.html`, sorted `index.html` latest releases and `llms.txt`, then rebuild `feed.xml`, `llms-full*.txt` and `scripts/design_baseline.json` in one pass. Review capability prose and update each changed document's review date before committing; the refresh preserves document dates and uses them for sitemap `lastmod`, whilst software entries use the release date. The refresh adds missing dated tag links to the Tool releases table and rebuilds the Atom feed without changing published IDs. If a link already has a different date, check it against the release before running the refresh again. A source revision alone creates no release row. Regenerate text mirrors with `site-tools build_llms_full --write`. Offline builds use the checked snapshot. Tool identity and source paths live in `_data/tools.json`; the browser Coal LSL calculator has no release tag and records its own source revision instead. Dates use Australia/Sydney.

Do not type a tool's current version on its page. A label or link for the newest release uses `release.version`. A command, its output and the licence or file link beside it use `tool.example.version` from `_data/tools.json`. Change `example.version` only after running the page's commands on that version.

## ATO correspondence canary

The ATO correspondence transparency canary lives at `.well-known/canary.txt`, `canary.txt` (byte-identical fallback), `.well-known/pgp-key.txt` (public signing key only), `_data/canary.yml`, `_includes/canary-alive.txt`, `_includes/canary-dead.txt` and `canary/index.html`. Renewal and withdrawal are strictly manual on Ryan Duguid’s explicit instruction; never automate signing, renewal or triggering.

- **Manual renewal (90-day interval):** update `statement_date`, `statement_date_long`, `expires` and `expires_long` in `_data/canary.yml`, cleartext-sign the updated statement with Ryan’s offline key (`gpg --clearsign --digest-algo SHA512`), write LF-normalised identical copies to `.well-known/canary.txt` and `canary.txt`, then run `site-tools build_llms_full --write`, `site-tools check_design --update-baseline` and `site-tools check_site --offline`.
- **Manual trigger (signed withdrawal):** set `status: triggered` and `triggered_date` / `triggered_date_long` in `_data/canary.yml`, replace `.well-known/canary.txt` and `canary.txt` with a signed `Status: triggered` withdrawal notice removing the positive attestation (keeping `Canonical`, `Contact`, `Signing-Key`, `Signing-Fingerprint`, `Expires`, `Policy`, `Preferred-Languages`, `Scope`, `Coverage-Start`, `Statement-Date` and `Triggered-Date`), then rebuild and verify as above.
