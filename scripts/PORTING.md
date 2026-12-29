# Tooling port record (`scripts/`)

`_config.yml` excludes `scripts/` and `service/` from Jekyll builds. All Rust tooling lives in the `duguid-site-tools` crate (`scripts/Cargo.toml`, binary `site-tools`).

## Ported to Rust

- `check_deployment` and `indexnow_batches` replace the inline Python in the Pages deployment job. Check both revision markers against the workflow commit. The second command compares both pairs of sitemaps, adds pages whose `index.txt` differs from the live copy under the same date, sorts new, changed and removed URLs and writes JSON batches of up to 10,000 URLs. JSON spacing varies. The verification file must match its published filename. The workflow still handles HTTP requests.
- [`build_rates_changelog`](src/rates_changelog.rs) replaces `scripts/build-rates-changelog.mjs` and `scripts/rates-changelog-template.mjs`. After `site-tools build_rates_json --write`, run `site-tools build_rates_changelog --write` to update `rates/changelog/index.html` and the annual CSVs or `--check` to compare every byte without writing. `check_site` runs the check before Jekyll.
  - The [rates tests](tests/rates/changelog.rs) compare the whole committed page, including ordering, amounts, dates, source links, duty bands and LF endings. The [template](src/rates_changelog.tmpl) uses Rust format fields. Double literal braces in JSON and Liquid.
  - The command requires exactly one mode. A missing or stale page returns 1 and bad arguments return 2. It rejects invalid dates and dollar amounts, conflicting schedules, duplicate thresholds, announced rows and non-HTTPS citations before replacing the page. The source labels match a domain or one of its subdomains. Unknown hosts keep their names.
  - On Unix, new pages and CSVs use the temporary file's private mode (0600 subject to the caller's umask). A rebuild preserves the existing file permissions.
  - The calculator tests still import the browser modules directly in Node. The changelog reads the local rates JSON and rolling CSVs. It writes one CSV per income year and checks each edition for missing, changed or stale files. The check never removes a retired edition.

- `search_console` ([`scripts/src/search_console/mod.rs`](src/search_console/mod.rs), [`store.rs`](src/search_console/store.rs), [`auth.rs`](src/search_console/auth.rs), [`mcp.rs`](src/search_console/mcp.rs) and [`cli.rs`](src/search_console/cli.rs), tested in `cargo test` inside each module and in [`scripts/tests/search_console.rs`](tests/search_console.rs)):
  - Ports all validation, reporting window calculation (`comparison_windows`), Search Analytics request construction (`build_search_request`), same-site HTTPS URL validation (`validate_site_url`), period-over-period row joining and ranking (`compare_search_rows`), endpoint/response shaping, Windows Credential Manager storage (`CredReadW`, `CredWriteW`, `CredDeleteW` via `windows-sys` matching the `keyring` WinVault record format), OAuth2 PKCE loopback sign-in and token refresh (`ureq`, `sha2`, `base64`, `getrandom`), stdio JSON-RPC 2.0 MCP server (zero-argument `site-tools search_console`) and CLI subcommands.
  - Parity: [`scripts/tests/search_console.rs`](tests/search_console.rs) preserves the golden input/output vectors captured from the retired Python `core.py` (including edge cases and error messages) alongside mocked credential-store, OAuth loopback/refresh and stdio MCP protocol tests. Rows whose metrics are NaN are refused; non-object rows fail cleanly with `Search Console row must be an object`; CLI parsing matches argparse, including `-1.5` and `-.5` tokens as values.
  - Reuses existing locked dependencies in `scripts/Cargo.toml` (`ureq`, `sha2`, `url`, `serde_json`, `jiff`, `num-bigint`, `num-traits`) plus `base64`, `getrandom` and target-gated `windows-sys`.
- `mutation_check` ([`scripts/src/mutation_check.rs`](src/mutation_check.rs), tested in [`src/mutation_check/tests/mod.rs`](src/mutation_check/tests/mod.rs)), formerly `scripts/mutation-check.mjs`, and `mutation_report` ([`scripts/src/mutation_check/report.rs`](src/mutation_check/report.rs)), formerly `.github/mutation-score/report.mjs`:
  - The mutation table, controls, shared paths and test files are data in [`src/mutation_check/table.json`](src/mutation_check/table.json), one mutation a line in the script's order. The runner, TAP reading, test targeting, worker queue and ABN/ACN badge and report generator are ported; Node still runs the engine tests.
  - Parity: on the same tree both runs gave every one of the 1,851 mutations the same verdict and wrote the same lines. Each case of the retired `mutation-check.test.mjs` has a Rust test of the same name, and `mutation_report` reproduces the retired `report.mjs` `badge.json` and `report.md` byte for byte.
- `.github/ci/check_gates.py` is retired: the `checks-gates` job downloads the released `release-policy` 0.9.0 binary, checks its SHA-256 against the pin in `.github/workflows/checks.yml` and runs `release-policy check-gates`, which takes the same arguments. On this workflow both gave the same result for the full job list, a job left out of `needs`, a failed job and a pull request that renames the workflow.

## Retained non-Rust scripts and constraint classifications

Constraint numbering follows the repository implementation standard:
- Constraint 1: host accepts only another language (browser runtime, Cloudflare Worker, browser automation hooks, Windows COM automation).
- Constraint 2: required library or platform integration lacks adequate Rust support (headless Chromium automation via Playwright/Puppeteer, `wrangler`).
- Constraint 5: existing project stack for its extensions and fixes.

| Path | Language / runtime | Constraint | Reason retained |
| --- | --- | --- | --- |
| `scripts/form-fields.mjs`, `scripts/income-year-review.mjs` and `scripts/super-income-cases.mjs` | Node ESM | 1 | The Node suites import these helpers directly to exercise the browser modules, including form readers, income-year coverage sweeps and callbacks. |
| `scripts/rate-limits.mjs` | Node 24 ESM | 1 | Imports the browser modules to read the last day each calculator's rates cover, for the weekly issue. |
| `scripts/*.test.mjs` | Node 24 ESM | 1, 2 | Import the browser ES modules from `assets/*.mjs` under `node:test` to verify the browser calculator engines; `site-tools mutation_check` runs them against mutated copies. |
| `scripts/render-social-cards.mjs` (+ `scripts/capture-social-cards.spec.mjs`) | Node 24 / Playwright | 1, 2 | Renders SVG social-card templates to PNG using headless Chromium via `@playwright/test`. |
| `scripts/capture-coal-lsl-proof.mjs` (+ `scripts/capture-coal-lsl-proof.spec.mjs`, `scripts/coal-lsl-proof-fixture.mjs`) | Node 24 / Playwright | 1, 2 | Drives interactive DOM calculation and captures WebP proof screenshots in headless Chromium via `@playwright/test`. |
| `scripts/lighthouse-browser.cjs` (+ `scripts/clean-lighthouse-output.mjs`, `lighthouserc.cjs`, `playwright*.config.mjs`, `tests/browser/*.{mjs,spec.mjs}`) | Node 24 CJS/ESM | 1, 2 | Configuration and browser-launcher hooks loaded directly by Lighthouse CI, Puppeteer and Playwright. |
| `service/coal-lsl-levy/` (`src/*.mjs`, `bin/serve.mjs`, `conformance/*.mjs`, `deploy/*.mjs`, `test/*.test.mjs`) | Cloudflare Worker / Node 24 ESM | 1, 2, 5 | Executes and tests the same `assets/levy.mjs` ES module engine inside Cloudflare Workers (`wrangler`) and Node HTTP conformance checks. |
