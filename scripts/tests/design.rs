// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The check_design, favicon_render and extract_xero_badge parts of scripts/test_contracts.py.
//!
//! The Python suite also counted re.search and ord calls to prove that clean text is
//! screened by one combined pattern and that repeated text is reduced to a set of
//! characters first; check_copy and check_font_delivery keep those same structures.
mod common;
use common::*;
use site_tools::check_design as design;
use site_tools::extract_xero_badge as badge;
use site_tools::favicon_render as favicon;
use site_tools::pyjson::{self, Json};
use std::io::Write as _;
use std::path::Path;

fn baseline(root: &Path) -> Json {
    pyjson::loads(&read_text(root, "scripts/design_baseline.json")).unwrap()
}

fn site_with_baseline(pins: &str) -> tempfile::TempDir {
    let site = tempfile::tempdir().unwrap();
    std::fs::create_dir(site.path().join("scripts")).unwrap();
    std::fs::write(site.path().join("scripts/design_baseline.json"), pins).unwrap();
    site
}

const PAGE_PINS: &str = r#"{"protected_main_text":{"index.html":""},"protected_main_links":{"index.html":[]},"json_ld":{"index.html":[]}}"#;
const RATE_PAGE: &str = r#"<main><a href="/rates/">Rates</a></main><script type="application/ld+json">{"name":"Rates"}</script>"#;

#[test]
fn copy_reporting() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    std::fs::write(
        root.join("index.html"),
        "<head><meta content=\"Revolutionizing with seamless\" /><script type=\"application/ld+json\">{\"nested\":[\"unlocks\",{\"description\":\"\\u0044ELVE\"}]}</script></head><main>Robust LEVERAGING and seamless \u{1f60a}</main>",
    )
    .unwrap();
    std::fs::write(root.join("llms.txt"), "world-class harness the offer").unwrap();
    assert_eq!(
        design::check_copy(root).unwrap(),
        [
            "index.html: banned visible phrase 'seamless'",
            "index.html: banned visible phrase 'leverage'",
            "index.html: banned visible phrase 'robust'",
            "index.html: decorative emoji is not permitted",
            "index.html: banned meta phrase 'revolutionise'",
            "index.html: banned meta phrase 'seamless'",
            "index.html: banned JSON-LD phrase 'delve'",
            "index.html: banned JSON-LD phrase 'unlock'",
            "llms.txt: banned text phrase 'world-class'",
            "llms.txt: banned text phrase 'harness the'",
        ]
    );
    std::fs::write(root.join("llms.txt"), "Review").unwrap();
    for (visible, expected) in [
        (
            "deep dive into",
            vec![
                "index.html: banned visible phrase 'dive into'",
                "index.html: banned visible phrase 'deep dive'",
            ],
        ),
        (
            "\u{130}NSIGHTS",
            vec!["index.html: banned visible phrase 'insights'"],
        ),
        ("seamlessx leveragedness insightsful", vec![]),
        (
            "Review \u{1f60a}",
            vec!["index.html: decorative emoji is not permitted"],
        ),
    ] {
        std::fs::write(root.join("index.html"), format!("<main>{visible}</main>")).unwrap();
        assert_eq!(design::check_copy(root).unwrap(), expected, "{visible}");
    }
    std::fs::write(root.join("index.html"), "<main>Review</main>").unwrap();
    assert!(design::check_copy(root).unwrap().is_empty());
    std::fs::remove_file(root.join("llms.txt")).unwrap();
    assert_eq!(
        design::check_copy(root).unwrap(),
        ["copy page missing: llms.txt"]
    );
}

#[test]
fn fictional_wording_reporting() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let page = concat!(
        "<head><meta property=\"og:description\" content=\"A Fabricated case\" />",
        "<meta property=\"og:image:alt\" content=\"Card: Fabricated inputs.\" /></head>",
        "<main><a href=\"#synthetic-worked-example\">Fictional worked example</a>",
        "<code>synthetic: true</code><pre>--beneficiary \"Fabricated Beneficiary\"</pre>",
        "<p>'fictional' in place of \u{2018}fabricated\u{2019}; generate_synthetic_sbr_fixture.</p>",
        "<div role=\"region\" aria-label=\"Synthetic excerpt\"></div></main>",
    );
    std::fs::write(root.join("index.html"), page).unwrap();
    std::fs::write(
        root.join("llms.txt"),
        "Synthetic rows at /tools/x/#fabricated-inputs",
    )
    .unwrap();
    assert_eq!(
        design::check_fictional_wording(root).unwrap(),
        [
            "index.html: accessible name copy says 'synthetic'; write 'fictional' for invented data",
            "index.html: description copy says 'fabricated'; write 'fictional' for invented data",
            "index.html: image description copy says 'fabricated'; write 'fictional' for invented data",
            "llms.txt: text copy says 'synthetic'; write 'fictional' for invented data",
        ]
    );
    std::fs::write(
        root.join("index.html"),
        "<main>Synthetic data. A fabrication.</main>",
    )
    .unwrap();
    assert_eq!(
        design::check_fictional_wording(root).unwrap(),
        [
            "index.html: visible copy says 'fabrication'; write 'fictional' for invented data",
            "index.html: visible copy says 'synthetic'; write 'fictional' for invented data",
            "llms.txt: text copy says 'synthetic'; write 'fictional' for invented data",
        ]
    );
}

#[test]
fn effective_life_group_names_keep_the_determinations_words() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let page = concat!(
        "<main><section id=\"every-life\"><h2>A page for every life</h2>",
        "<p>Synthetic copy. Get started.</p><ul>",
        "<li><a href=\"/g/\">Other fabricated metal product manufacturing n.e.c.</a></li>",
        "<li><a href=\"/h/\">Get started at its core</a></li></ul></section></main>",
    );
    std::fs::write(root.join("index.html"), page).unwrap();
    std::fs::write(root.join("llms.txt"), "Fictional rows.").unwrap();
    assert_eq!(
        design::check_fictional_wording(root).unwrap(),
        ["index.html: visible copy says 'synthetic'; write 'fictional' for invented data"]
    );
    let copy = design::check_copy(root).unwrap();
    assert_eq!(copy.len(), 1, "{copy:?}");
    assert!(copy[0].contains("Get started"), "{copy:?}");
    assert!(!copy[0].contains("at its core"), "{copy:?}");
}

#[test]
fn font_repetitive_text() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    std::fs::create_dir(root.join("assets")).unwrap();
    std::fs::write(
        root.join("index.html"),
        format!("<main>{}</main>", "Caf\u{e9}\x00\x1f".repeat(5000)),
    )
    .unwrap();
    std::fs::write(root.join("assets/fixture.mjs"), "// \u{3b2}\n").unwrap();
    let tokens = "@font-face {unicode-range: U+0020-007E;}@font-face {unicode-range: U+0020-00FF;}";
    assert_eq!(
        design::check_font_delivery(root, tokens).unwrap(),
        [
            "font face 1 does not cover visible U+00E9",
            "font face 2 does not cover visible U+03B2",
        ]
    );
    assert!(
        design::check_font_delivery(root, "@font-face {unicode-range: U+0020-03FF;}")
            .unwrap()
            .is_empty()
    );
}

const STYLESHEET_PAGES: [&str; 4] = [
    "index.html",
    "404.html",
    "tools/business-calculators/gst/index.html",
    "tools/accounting-questions/bookkeeping-close/index.html",
];

fn stylesheet_baseline() -> Json {
    Json::Object(vec![(
        "json_ld".into(),
        Json::Object(
            STYLESHEET_PAGES
                .iter()
                .filter(|r| **r != "404.html")
                .map(|r| ((*r).to_owned(), Json::Null))
                .collect(),
        ),
    )])
}

fn delivery(root: &Path) -> Vec<String> {
    design::check_document_delivery(root, &stylesheet_baseline()).unwrap()
}

#[test]
fn stylesheet_version() {
    if !rendered() {
        return;
    }
    let config = read_text(root(), "_config.yml");
    let version_line = site_tools::pyre::re(r"(?m)^asset_version:.*$", 0)
        .search(&config)
        .unwrap()[0]
        .to_owned();
    let directory = tempfile::tempdir().unwrap();
    let site = directory.path();
    for rel in STYLESHEET_PAGES
        .iter()
        .chain(&design::VERSIONED_ASSETS)
        .chain(&[
            "_config.yml",
            design::PROOF_ASSET,
            design::PROOF_MOBILE_ASSET,
        ])
    {
        let target = site.join(rel);
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::copy(root().join(rel), target).unwrap();
    }
    assert_clean("current stylesheet delivery", &delivery(site));
    for invalid in [
        "",
        "asset_version: \"\"",
        "asset_version: \"20300101A\"",
        "asset_version: \"20300101&extra=1\"",
        "asset_version: 20300101",
        "asset_version: \"20300101'",
        "asset_version: \"20300101\"\nasset_version: \"20300102\"",
        "asset_version: \"20300230\"",
    ] {
        std::fs::write(
            site.join("_config.yml"),
            changed_text(&config, &version_line, invalid),
        )
        .unwrap();
        expect_failure(
            "invalid stylesheet version",
            &delivery(site),
            "_config.yml:",
        );
    }
    std::fs::remove_file(site.join("_config.yml")).unwrap();
    expect_failure(
        "missing stylesheet configuration",
        &delivery(site),
        "asset_version configuration is missing",
    );
    std::fs::write(site.join("_config.yml"), config.replace('"', "'")).unwrap();
    assert_clean("single-quoted version", &delivery(site));
    std::fs::write(site.join("_config.yml"), &config).unwrap();

    let (tokens_link, site_link) = design::stylesheet_links(site).unwrap().unwrap();
    for (rel, link) in
        STYLESHEET_PAGES
            .iter()
            .zip([&tokens_link, &site_link, &tokens_link, &site_link])
    {
        let original = read_text(site, rel);
        replace_file(site, rel, link, &link.replace("?v=", "?v=stale-"));
        expect_failure(
            rel,
            &delivery(site),
            &format!("{rel}: expected one tokens stylesheet before site stylesheet"),
        );
        std::fs::write(site.join(rel), original).unwrap();
    }
    for rel in ["index.html", "tools/business-calculators/gst/index.html"] {
        let original = read_text(site, rel);
        replace_file(
            site,
            rel,
            &format!("{tokens_link}\n  {site_link}"),
            &format!("{site_link}\n  {tokens_link}"),
        );
        expect_failure(
            rel,
            &delivery(site),
            &format!("{rel}: expected one tokens stylesheet before site stylesheet"),
        );
        std::fs::write(site.join(rel), original).unwrap();
    }
    let stylesheet = read_text(site, "assets/site.css");
    std::fs::write(site.join("assets/site.css"), stylesheet + "\na{}\n").unwrap();
    let version = design::asset_version(site).unwrap();
    expect_failure(
        "stylesheet changed without a new version",
        &delivery(site),
        &format!("set it to \"{version}\""),
    );
    std::fs::write(
        site.join("_config.yml"),
        changed_text(
            &config,
            &version_line,
            &format!("asset_version: \"{version}\""),
        ),
    )
    .unwrap();
    expect_failure(
        "configuration bumped without the rendered pages",
        &delivery(site),
        "index.html: expected one tokens stylesheet before site stylesheet",
    );
    let (new_tokens, new_site) = design::stylesheet_links(site).unwrap().unwrap();
    for rel in STYLESHEET_PAGES {
        replace_file(site, rel, &tokens_link, &new_tokens);
        replace_file(site, rel, &site_link, &new_site);
    }
    assert_clean("new configured CSS version", &delivery(site));
}

fn repository(root: &Path) -> Vec<String> {
    design::check_repository(root).unwrap()
}

#[test]
fn design_contracts_current_site() {
    if !rendered() {
        return;
    }
    assert_clean("current design", &repository(root()));
    let site = copied_site();
    replace_file(
        site.path(),
        "rates/super-guarantee/index.html",
        "<li><a href=\"/rates/\">Rates</a></li>",
        "<li><a href=\"/rates-copy/\">Rates</a></li>",
    );
    assert_clean(
        "rate breadcrumb is outside the protected content digest",
        &repository(site.path()),
    );
    let _ = baseline(root());
}

#[test]
fn design_contracts_text_mutations() {
    if !rendered() {
        return;
    }
    let (tokens_link, _) = design::stylesheet_links(root()).unwrap().unwrap();
    let csp_line = format!("{}\n", design::CSP_META);
    let calculator_csp = design::calculator_csp_meta();
    let commented_csp = format!("<!-- {calculator_csp} -->");
    let besley = format!("{}\n", design::font_preload("Besley-SemiBold"));
    let semibold_before = format!(
        "{}\n  {tokens_link}",
        design::font_preload("PublicSans-SemiBold")
    );
    let semibold_after = format!(
        "{tokens_link}\n  {}",
        design::font_preload("PublicSans-SemiBold")
    );
    let mutations: Vec<(&str, &str, &str, &str, &str)> = vec![
        (
            "view switch shadow restored",
            "assets/site.css",
            ".view-mode {",
            ".view-mode {\n  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);",
            "banned CSS pattern box-shadow",
        ),
        (
            "view switch blur restored",
            "assets/site.css",
            ".view-mode {",
            ".view-mode {\n  backdrop-filter: blur(10px);",
            "banned CSS pattern backdrop-filter",
        ),
        (
            "view switch pill restored",
            "assets/site.css",
            ".view-mode {",
            ".view-mode {\n  border-radius: 9999px;",
            "banned CSS pattern 9999px",
        ),
        (
            "view switch still rejects gradients",
            "assets/site.css",
            ".view-mode {",
            ".view-mode {\n  background: linear-gradient(var(--colour-paper), var(--colour-canvas));",
            "banned CSS pattern linear-gradient",
        ),
        (
            "labels stay out of tracked capitals",
            "assets/site.css",
            ".article-toc p,\n.toc-disclosure > summary {",
            ".article-toc p,\n.toc-disclosure > summary {\n  text-transform: uppercase;\n  letter-spacing: 0.055em;",
            "tracked capital label: .article-toc p",
        ),
        (
            "content security policy removed",
            "about/index.html",
            &csp_line,
            "",
            "about/index.html: expected one Content Security Policy meta tag",
        ),
        (
            "content security policy weakened",
            "tools/index.html",
            "script-src 'self';",
            "script-src 'self' 'unsafe-inline';",
            "tools/index.html: expected one Content Security Policy meta tag",
        ),
        (
            "calculator native submission restriction weakened",
            "tools/coal-lsl-levy/index.html",
            "form-action 'none';",
            "form-action 'self';",
            "tools/coal-lsl-levy/index.html: expected one Content Security Policy meta tag",
        ),
        (
            "calculator content security policy removed",
            "tools/coal-lsl-levy/index.html",
            &calculator_csp,
            "",
            "tools/coal-lsl-levy/index.html: expected one Content Security Policy meta tag",
        ),
        (
            "calculator content security policy commented out",
            "tools/coal-lsl-levy/index.html",
            &calculator_csp,
            &commented_csp,
            "tools/coal-lsl-levy/index.html: expected one Content Security Policy meta tag",
        ),
        (
            "embed page content security policy removed",
            site_tools::site_contracts::EMBED_REL,
            &csp_line,
            "",
            "tools/individual-tax/income-tax/embed/index.html: expected one Content Security Policy meta tag",
        ),
        (
            "display serif preload removed",
            "index.html",
            &besley,
            "",
            "index.html: expected the Besley-SemiBold preload before the tokens stylesheet",
        ),
        (
            "preload discovered after the stylesheets",
            "rates/index.html",
            &semibold_before,
            &semibold_after,
            "rates/index.html: expected the PublicSans-SemiBold preload before the tokens stylesheet",
        ),
        (
            "inline script restored",
            "tools/coal-lsl-levy/index.html",
            "<script type=\"module\" src=\"/assets/levy-page.mjs\"></script>",
            "<script type=\"module\">import '/assets/levy-page.mjs';</script>",
            "tools/coal-lsl-levy/index.html: must not carry inline script",
        ),
        (
            "protected rate copy",
            "rates/super-guarantee/index.html",
            "<strong>12%</strong>",
            "<strong>13%</strong>",
            "protected main text changed: rates/super-guarantee/index.html",
        ),
        (
            "protected source link",
            "rates/super-guarantee/index.html",
            "https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/super-guarantee",
            "https://example.invalid/rate",
            "protected main links changed: rates/super-guarantee/index.html",
        ),
        (
            "structured data drift",
            "index.html",
            "\"@type\": \"WebPage\",\n        \"@id\": \"https://duguid.com.au/#webpage\"",
            "\"@type\": \"Article\",\n        \"@id\": \"https://duguid.com.au/#webpage\"",
            "JSON-LD changed: index.html",
        ),
        (
            "legal boundary drift",
            "index.html",
            "Ryan Duguid is not a registered tax or BAS agent. Nothing here is accounting, tax, legal or financial advice. Outputs are review aids for a qualified professional.",
            "Nothing here is tax, legal, or financial advice. Outputs need review.",
            "protected text count changed",
        ),
        (
            "font loading regression",
            "assets/tokens.css",
            "font-display: optional;",
            "font-display: swap;",
            "font face 1 must use font-display: optional",
        ),
        (
            "font coverage removed",
            "assets/tokens.css",
            "unicode-range:",
            "unicode-ranges:",
            "font face 1 must declare unicode-range",
        ),
        (
            "lambda fallback markup removed",
            "tools/ozzit/index.html",
            design::LAMBDA_MARKUP,
            "\u{3bb}",
            "font face 1 does not cover visible U+03BB",
        ),
        (
            "unsupported symbol hidden in fallback markup",
            "tools/ozzit/index.html",
            design::LAMBDA_MARKUP,
            "<span class=\"function-symbol\">\u{3bc}</span>",
            "font face 1 does not cover visible U+03BC",
        ),
        (
            "lambda fallback styling removed",
            "assets/site.css",
            "font-family: var(--font-symbol);",
            "font-family: var(--font-mono);",
            "lambda markup must use the symbol font",
        ),
        (
            "lambda fallback fonts removed",
            "assets/tokens.css",
            "--font-symbol: \"Cambria Math\", \"STIX Two Math\", \"DejaVu Serif\", serif;",
            "--font-symbol: monospace;",
            "lambda fallback must retain the native maths font stack",
        ),
        (
            "OLED canvas drift",
            "assets/tokens.css",
            "--colour-canvas: #000000;",
            "--colour-canvas: #010101;",
            "OLED canvas must be #000000",
        ),
        (
            "green accent restored",
            "assets/tokens.css",
            "--colour-stamp: #990024;",
            "--colour-stamp: #4dff88;",
            "--colour-stamp must be #990024",
        ),
        (
            "deep purple accent drift",
            "assets/tokens.css",
            "--colour-stamp-strong: #66023c;",
            "--colour-stamp-strong: #990024;",
            "--colour-stamp-strong must be #66023c",
        ),
        (
            "red stroke drift",
            "assets/tokens.css",
            "--colour-stroke: #e7162f;",
            "--colour-stroke: #990024;",
            "--colour-stroke must be #e7162f",
        ),
        (
            "low contrast accent text",
            "assets/tokens.css",
            "--colour-ink: #e5e4e2;",
            "--colour-ink: #606060;",
            "ink contrast on filled accent must be at least 4.5:1",
        ),
        (
            "mobile wrapping removed",
            "assets/site.css",
            "overflow-wrap: anywhere;",
            "overflow-wrap: normal;",
            "body must wrap unbroken identifiers at the 320px boundary",
        ),
        (
            "interaction timing drift",
            "assets/site.css",
            "transition:\n    color var(--motion-standard) var(--ease-standard),\n    background-color var(--motion-standard) var(--ease-standard),\n    text-decoration-color var(--motion-standard) var(--ease-standard);",
            "transition:\n    color var(--motion-fast) var(--ease-standard),\n    background-color var(--motion-fast) var(--ease-standard),\n    text-decoration-color var(--motion-fast) var(--ease-standard);",
            "links and controls must use the standard motion duration",
        ),
        (
            "token stylesheet removed",
            "index.html",
            &tokens_link,
            "",
            "index.html: expected one tokens stylesheet before site stylesheet",
        ),
        (
            "homepage text alternate points to site index",
            "index.html",
            "href=\"https://duguid.com.au/index.txt\"",
            "href=\"https://duguid.com.au/llms.txt\"",
            "index.html: expected one page-specific plain-text alternate link",
        ),
        (
            "nested text alternate points to another page",
            "tools/australian-tax-ai-agents/index.html",
            "href=\"https://duguid.com.au/tools/australian-tax-ai-agents/index.txt\"",
            "href=\"https://duguid.com.au/index.txt\"",
            "tools/australian-tax-ai-agents/index.html: expected one page-specific plain-text alternate link",
        ),
        (
            "machine index removed",
            "index.html",
            "<a href=\"/llms.txt\">Machine-readable index</a>",
            "",
            "index.html: expected one visible machine-readable index link",
        ),
        (
            "Tools browse link drift",
            "index.html",
            "href=\"/tools/\">All tools by accounting task",
            "href=\"/missing-tools/\">All tools by accounting task",
            "index.html: expected exactly one /tools/ homepage action",
        ),
        (
            "third hero action returns",
            "index.html",
            "<a class=\"button\" href=\"/examples/profit-vs-cash-flow/\">Explore the cash flow example</a>",
            "<a class=\"button\" href=\"/examples/profit-vs-cash-flow/\">Explore the cash flow example</a><a href=\"/evaluate/\">Evaluations</a>",
            "index.html: expected exactly 2 actions in home-hero__actions",
        ),
        (
            "category preview removed",
            "index.html",
            "home-tool-preview",
            "removed-tool-preview",
            "index.html: expected one home-tool-preview",
        ),
        (
            "decorative ordinal technical label",
            "index.html",
            "</main>",
            "<p class=\"technical-label\">01 / Extract</p></main>",
            "index.html: decorative ordinal technical label: 01 / Extract",
        ),
        (
            "repeated release statement in a tool header",
            "tools/payday-super/index.html",
            "<p class=\"page-meta\">",
            "<p>The worked example is pinned to v0.1.3.</p><p class=\"page-meta\">",
            "tools/payday-super/index.html: expected at most one release statement before the first h2, found 2",
        ),
        (
            "synthetic restored in visible copy",
            "about/index.html",
            "<strong>Fictional data in public.</strong>",
            "<strong>Synthetic data in public.</strong>",
            "about/index.html: visible copy says 'synthetic'; write 'fictional' for invented data",
        ),
        (
            "fabricated restored in a page description",
            "tools/payday-super/index.html",
            "Inspect a fictional $120 contribution",
            "Inspect a fabricated $120 contribution",
            "tools/payday-super/index.html: description copy says 'fabricated'; write 'fictional' for invented data",
        ),
        (
            "synthetic restored in an accessible name",
            "evaluate/index.html",
            "aria-label=\"Fictional month-end exception excerpt\"",
            "aria-label=\"Synthetic month-end exception excerpt\"",
            "evaluate/index.html: accessible name copy says 'synthetic'; write 'fictional' for invented data",
        ),
        (
            "font URL broken",
            "assets/tokens.css",
            "/assets/fonts/Besley-Regular.woff2",
            "/assets/fonts/Missing.woff2",
            "font face target missing: assets/fonts/Missing.woff2",
        ),
        (
            "favicon palette drift",
            "assets/favicon.svg",
            "#990024",
            "#5c2d91",
            "favicon colour outside OLED palette: #5c2d91",
        ),
        (
            "byline warning colour restored",
            "assets/site.css",
            ".byline {\n  padding: var(--space-4) 0 var(--space-4) var(--space-5);\n  border-left: var(--rule-strong) solid var(--colour-rule-strong);",
            ".byline {\n  padding: var(--space-4) 0 var(--space-4) var(--space-5);\n  border-left: var(--rule-strong) solid var(--colour-alert);",
            "bylines must use the neutral register rule",
        ),
        (
            "informational route note warning colour restored",
            "assets/site.css",
            ".route-note {\n  padding: var(--space-4) 0 var(--space-4) var(--space-5);\n  border-left: var(--rule-strong) solid var(--colour-rule-strong);",
            ".route-note {\n  padding: var(--space-4) 0 var(--space-4) var(--space-5);\n  border-left: var(--rule-strong) solid var(--colour-alert);",
            "informational route notes must use the neutral register rule",
        ),
        (
            "boundary route note neutral colour restored",
            "assets/site.css",
            ".route-note.boundary {\n  border-left-color: var(--colour-alert);",
            ".route-note.boundary {\n  border-left-color: var(--colour-rule-strong);",
            "boundary route notes must retain the alert rule",
        ),
        (
            "homepage opening review date moved",
            "index.html",
            "<p class=\"page-meta\">Last reviewed ",
            "<p class=\"moved-page-meta\">Last reviewed ",
            "index.html: expected exactly one opening page-meta",
        ),
        (
            "Tools opening review date moved",
            "tools/index.html",
            "<p class=\"page-meta\">Last reviewed ",
            "<p class=\"moved-page-meta\">Last reviewed ",
            "tools/index.html: expected exactly one opening page-meta",
        ),
        (
            "Evidence opening review date moved",
            "evidence/index.html",
            "<p class=\"page-meta\">Last reviewed ",
            "<p class=\"moved-page-meta\">Last reviewed ",
            "evidence/index.html: expected exactly one opening page-meta",
        ),
        (
            "machine-written vocabulary in visible copy",
            "tools/wip-schedule/index.html",
            "This tool does the arithmetic.",
            "This tool delves into the arithmetic.",
            "tools/wip-schedule/index.html: banned visible phrase 'delve'",
        ),
        (
            "machine-written vocabulary in a meta description",
            "tools/payday-super/index.html",
            "content=\"Current release payday-super-checker",
            "content=\"Leverage this check that super reaches the fund",
            "tools/payday-super/index.html: banned meta phrase 'leverage'",
        ),
        (
            "machine-written vocabulary in structured data",
            "tools/ato-benchmarks/index.html",
            "\"text\": \"No. Businesses differ, which is why the ATO publishes a range",
            "\"text\": \"No. Businesses differ, which is why the ATO ultimately publishes a range",
            "tools/ato-benchmarks/index.html: banned JSON-LD phrase 'ultimately'",
        ),
        (
            "machine-written vocabulary in a JSON-LD citation",
            "rates/super-guarantee/index.html",
            "\"citation\": \"Australian Taxation Office, Key superannuation rates and thresholds: Super guarantee\"",
            "\"citation\": \"Australian Taxation Office, Key superannuation rates and thresholds: Super guarantee, a robust source\"",
            "rates/super-guarantee/index.html: banned JSON-LD phrase 'robust'",
        ),
        (
            "machine-written vocabulary behind a JSON escape",
            "rates/super-guarantee/index.html",
            "\"text\": \"12%. There are no further scheduled increases.\"",
            "\"text\": \"12%. There are no further scheduled increases. D\\u0065lve no further.\"",
            "rates/super-guarantee/index.html: banned JSON-LD phrase 'delve'",
        ),
        (
            "machine-written vocabulary in llms.txt",
            "llms.txt",
            "third-party libraries, ATO guidance",
            "curated third-party libraries, ATO guidance",
            "llms.txt: banned text phrase 'curated'",
        ),
        (
            "favicon rasters left behind the seal",
            "assets/favicon.svg",
            "<rect x=\"24\" y=\"40\" width=\"16\" height=\"4\" fill=\"#ffd32a\" />",
            "<rect x=\"24\" y=\"40\" width=\"12\" height=\"4\" fill=\"#ffd32a\" />",
            "favicon raster out of date: assets/favicon-32.png",
        ),
        (
            "favicon geometry misses whole raster pixels",
            "assets/favicon.svg",
            "<rect x=\"16\" y=\"16\" width=\"4\" height=\"32\" fill=\"#990024\" />",
            "<rect x=\"17\" y=\"16\" width=\"4\" height=\"32\" fill=\"#990024\" />",
            "does not land on a whole pixel",
        ),
        (
            "favicon viewBox that the rasteriser cannot divide",
            "assets/favicon.svg",
            "viewBox=\"0 0 64 64\"",
            "viewBox=\"0 0 64.5 64.5\"",
            "favicon viewBox must use whole pixels",
        ),
        (
            "favicon rect starting outside the viewBox",
            "assets/favicon.svg",
            "<rect x=\"16\" y=\"16\" width=\"4\" height=\"32\" fill=\"#990024\" />",
            "<rect x=\"-16\" y=\"16\" width=\"4\" height=\"32\" fill=\"#990024\" />",
            "favicon geometry must not be negative",
        ),
        (
            "favicon rect overflowing the viewBox",
            "assets/favicon.svg",
            "<rect x=\"24\" y=\"40\" width=\"16\" height=\"4\" fill=\"#ffd32a\" />",
            "<rect x=\"24\" y=\"40\" width=\"48\" height=\"4\" fill=\"#ffd32a\" />",
            "favicon rect falls outside the viewBox",
        ),
        (
            "48px favicon link dropped from a page head",
            "index.html",
            "  <link rel=\"icon\" type=\"image/png\" sizes=\"48x48\" href=\"/assets/favicon-48.png\" />\n",
            "",
            "index.html: expected one favicon link",
        ),
    ];
    // Each worker keeps its own copy of the site and restores the single mutated file
    // after each case; the results are then checked in order.
    let next = std::sync::atomic::AtomicUsize::new(0);
    let found = std::sync::Mutex::new(vec![Vec::new(); mutations.len()]);
    let workers = std::thread::available_parallelism().map_or(2, |n| n.get().min(8));
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                let site = copied_site();
                loop {
                    let index = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    let Some((_, rel, old, new, _)) = mutations.get(index) else {
                        return;
                    };
                    let _saved = SavedFile::capture(site.path(), rel);
                    replace_file(site.path(), rel, old, new);
                    let failures = repository(site.path());
                    found.lock().unwrap()[index] = failures;
                }
            });
        }
    });
    let found = found.into_inner().unwrap();
    for ((label, _, _, _, expected), failures) in mutations.iter().zip(&found) {
        expect_failure(label, failures, expected);
    }
}

#[test]
fn design_contracts_review_dates_and_assets() {
    if !rendered() {
        return;
    }
    let site = copied_site();
    let review = regex::Regex::new(r"Last reviewed ([0-9]{1,2} [A-Z][a-z]+ [0-9]{4})\.").unwrap();
    for rel in ["index.html", "tools/index.html", "evidence/index.html"] {
        // Mutate whatever review date the page carries today.
        let html = std::fs::read_to_string(root().join(rel)).unwrap();
        let visible = review
            .captures(&html)
            .unwrap_or_else(|| panic!("{rel}: no review date"))[1]
            .to_owned();
        let structured = site_tools::pytime::strptime_day_month_year(&visible)
            .unwrap()
            .isoformat();
        {
            let _saved = SavedFile::capture(site.path(), rel);
            replace_file(
                site.path(),
                rel,
                &format!("Last reviewed {visible}."),
                "Last reviewed 1 September 2026.",
            );
            expect_failure(
                rel,
                &design::check_opening_review_dates(site.path()).unwrap(),
                "does not match JSON-LD dateModified",
            );
            replace_file(
                site.path(),
                rel,
                &format!("\"dateModified\": \"{structured}\""),
                "\"dateModified\": \"2026-09-01\"",
            );
            assert_clean(
                rel,
                &design::check_opening_review_dates(site.path()).unwrap(),
            );
        }
    }
    {
        let _saved = SavedFile::capture(site.path(), "assets/site.css");
        append_file(
            site.path(),
            "assets/site.css",
            "\n.mutation-gradient { background: linear-gradient(#000, #fff); }\n",
        );
        expect_failure(
            "banned gradient",
            &repository(site.path()),
            "banned CSS pattern linear-gradient",
        );
    }
    {
        let _saved = SavedFile::capture(site.path(), "assets/coal-lsl-calculator.webp");
        std::fs::write(
            site.path().join("assets/coal-lsl-calculator.webp"),
            b"not-a-webp",
        )
        .unwrap();
        expect_failure(
            "invalid proof image",
            &repository(site.path()),
            "assets/coal-lsl-calculator.webp: proof image is not a WebP container",
        );
    }
    {
        let _saved = SavedFile::capture(site.path(), "assets/fonts/Besley-Regular.woff2");
        std::fs::remove_file(site.path().join("assets/fonts/Besley-Regular.woff2")).unwrap();
        expect_failure(
            "protected font removed",
            &repository(site.path()),
            "protected font missing: assets/fonts/Besley-Regular.woff2",
        );
    }
    {
        let _saved = SavedFile::capture(site.path(), ".well-known/security.txt");
        std::fs::remove_file(site.path().join(".well-known/security.txt")).unwrap();
        expect_failure(
            "security contact file removed",
            &repository(site.path()),
            ".well-known/security.txt: security.txt missing",
        );
    }
    {
        let _saved = SavedFile::capture(site.path(), ".well-known/security.txt");
        replace_file(
            site.path(),
            ".well-known/security.txt",
            "Expires: 2027-08-31T14:00:00.000Z",
            "Expires: 2020-01-01T00:00:00.000Z",
        );
        expect_failure(
            "security contact file expired",
            &repository(site.path()),
            ".well-known/security.txt: Expires has passed; refresh the file",
        );
    }
    {
        let _saved = SavedFile::capture(site.path(), "_config.yml");
        replace_file(site.path(), "_config.yml", "  - .well-known\n", "");
        expect_failure(
            "security contact file unpublished",
            &repository(site.path()),
            "_config.yml: must include .well-known so Pages publishes security.txt",
        );
    }
}

fn png(data: &[u8], level: u32, header: &[u8]) -> Vec<u8> {
    let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(level));
    encoder.write_all(data).unwrap();
    let compressed = encoder.finish().unwrap();
    let mut out = favicon::PNG_SIGNATURE.to_vec();
    out.extend(favicon::chunk(b"IHDR", header));
    out.extend(favicon::chunk(b"IDAT", &compressed));
    out.extend(favicon::chunk(b"IEND", b""));
    out
}

fn ihdr(width: u32) -> Vec<u8> {
    let mut header = width.to_be_bytes().to_vec();
    header.extend_from_slice(&1u32.to_be_bytes());
    header.extend_from_slice(&[8, 6, 0, 0, 0]);
    header
}

#[test]
fn png_compression() {
    let header = ihdr(1);
    let pixels = b"\x00\x10\x20\x30\xff";
    let original = png(pixels, 9, &header);
    let alternate = png(pixels, 0, &header);
    assert_ne!(original, alternate);
    assert_eq!(
        favicon::png_content(&original),
        favicon::png_content(&alternate)
    );
    for changed in [b"\x00\x10\x20\x30\x00".as_slice(), b"\x00\x11\x20\x30\xff"] {
        assert_ne!(
            favicon::png_content(&original),
            favicon::png_content(&png(changed, 9, &header))
        );
    }
    let original_ihdr = favicon::chunk(b"IHDR", &header);
    let changed_ihdr = favicon::chunk(b"IHDR", &ihdr(2));
    let mut changed_metadata = original.clone();
    let at = changed_metadata
        .windows(original_ihdr.len())
        .position(|w| w == original_ihdr)
        .unwrap();
    changed_metadata.splice(at..at + original_ihdr.len(), changed_ihdr);
    assert_ne!(
        favicon::png_content(&original),
        favicon::png_content(&changed_metadata)
    );
    let compressed = favicon::compress(pixels);
    let idat = favicon::chunk(b"IDAT", &compressed);
    let replace_idat = |invalid: Vec<u8>| {
        let mut out = original.clone();
        let at = out.windows(idat.len()).position(|w| w == idat).unwrap();
        out.splice(at..at + idat.len(), favicon::chunk(b"IDAT", &invalid));
        out
    };
    let mut broken = vec![
        original[..original.len() - 1].to_vec(),
        [&original[..20], b"\xff", &original[21..]].concat(),
        [original.as_slice(), b"extra"].concat(),
    ];
    broken.push(replace_idat([compressed.as_slice(), b"extra"].concat()));
    broken.push(replace_idat(
        [compressed.as_slice(), compressed.as_slice()].concat(),
    ));
    broken.push(replace_idat(compressed[..compressed.len() - 1].to_vec()));
    for png in broken {
        assert!(
            favicon::png_content(&png).is_err(),
            "corrupt PNG passed content comparison"
        );
    }
    // An equivalent existing badge is kept, so its recorded hash stays valid.
    let directory = tempfile::tempdir().unwrap();
    let target = directory.path().join(badge::TARGET);
    std::fs::create_dir_all(target.parent().unwrap()).unwrap();
    std::fs::write(&target, &original).unwrap();
    assert_eq!(
        badge::publish(directory.path(), "certificate.pdf", &alternate).unwrap(),
        0
    );
    assert_eq!(std::fs::read(&target).unwrap(), original);
}

#[test]
fn xero_badge() {
    if !rendered() {
        return;
    }
    let rebuilt = badge::extract(&root().join(badge::DEFAULT_SOURCE))
        .unwrap()
        .unwrap();
    let published = std::fs::read(root().join(badge::TARGET)).unwrap();
    assert_eq!(
        favicon::png_content(&rebuilt),
        favicon::png_content(&published)
    );
}

#[test]
fn favicon_rasters_match_the_committed_files() {
    if !rendered() {
        return;
    }
    for (rel, bytes) in favicon::rasters(root()).unwrap() {
        // zlib-rs reproduces Python's zlib-ng bytes for the seal's runs of colour.
        assert_eq!(std::fs::read(root().join(&rel)).unwrap(), bytes, "{rel}");
    }
}

/// The public update command rebuilds before pinning an edited static page.
#[test]
fn update_baseline_keeps_current_source_when_a_build_is_stale() {
    const FIXTURE: &str = "SITE_DIRECT_BASELINE_FIXTURE";
    if let Some(root) = std::env::var_os(FIXTURE) {
        design::update_baseline(Path::new(&root)).unwrap();
        return;
    }
    let site = site_with_baseline(PAGE_PINS);
    let current = RATE_PAGE
        .replace("/rates/", "/fresh-source/")
        .replace("Rates", "Current source");
    std::fs::write(site.path().join("index.html"), &current).unwrap();
    design::update_baseline(site.path()).unwrap();
    let expected = baseline(site.path());
    assert!(!expected.py_eq(&pyjson::loads(PAGE_PINS).unwrap()));
    for stale in [false, true] {
        if stale {
            std::fs::create_dir(site.path().join("_site")).unwrap();
            std::fs::write(site.path().join("_site/index.html"), RATE_PAGE).unwrap();
        }
        for header in [
            "",
            "---\r\n---\r\n",
            "---\n{}\n---\n",
            "---\ntitle: Guide\n---\n",
            "---\n",
        ] {
            std::fs::write(site.path().join("index.html"), format!("{header}{current}")).unwrap();
            std::fs::write(site.path().join("scripts/design_baseline.json"), PAGE_PINS).unwrap();
            design::update_baseline(site.path()).unwrap();
            assert!(
                expected.py_eq(&baseline(site.path())),
                "{header:?}, stale: {stale}"
            );
        }
    }
    std::fs::write(site.path().join("_config.yml"), "title: Test").unwrap();
    std::fs::write(site.path().join("Gemfile"), "").unwrap();
    let rendered = RATE_PAGE
        .replace("Rates", "Rendered result")
        .replace("/rates/", "/rendered/");
    std::fs::write(site.path().join("rendered.fixture"), &rendered).unwrap();
    let expected_rendered = pyjson::loads(&format!(
        r#"{{"protected_main_text":{{"index.html":"{}"}},"protected_main_links":{{"index.html":["/rendered/"]}},"json_ld":{{"index.html":["{}"]}}}}"#,
        site_tools::sha256("Rendered result"), site_tools::sha256(r#"{"name":"Rendered result"}"#)
    )).unwrap();
    #[cfg(windows)]
    std::fs::write(
        site.path().join("bundle.bat"),
        "@copy /y rendered.fixture _site\\index.html >nul\r\n",
    )
    .unwrap();
    #[cfg(unix)]
    write_script(
        &site.path().join("bundle"),
        "#!/bin/sh\nexec /bin/cp rendered.fixture _site/index.html\n",
    );
    std::fs::write(site.path().join("scripts/design_baseline.json"), PAGE_PINS).unwrap();
    let direct = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "update_baseline_keeps_current_source_when_a_build_is_stale",
        ])
        .env(FIXTURE, site.path())
        .env("PATH", site.path())
        .output()
        .unwrap();
    assert!(
        direct.status.success(),
        "{}",
        String::from_utf8_lossy(&direct.stderr)
    );
    assert_eq!(
        std::fs::read(site.path().join("_site/index.html")).unwrap(),
        rendered.as_bytes()
    );
    assert!(baseline(site.path()).py_eq(&expected_rendered));
    std::fs::write(site.path().join("_site/index.html"), RATE_PAGE).unwrap();
    std::fs::write(site.path().join("scripts/design_baseline.json"), PAGE_PINS).unwrap();
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .args(["check_design", "--update-baseline"])
        .env("SITE_ROOT", site.path())
        .env("PATH", site.path())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(
        std::fs::read(site.path().join("_site/index.html")).unwrap(),
        rendered.as_bytes()
    );
    assert!(baseline(site.path()).py_eq(&expected_rendered));
}

#[test]
fn standalone_literal_page_pins_only_its_body_even_with_a_stale_build() {
    let pins = PAGE_PINS.replace(
        "\"json_ld\"",
        "\"protected_text\":{\"site footer\":99},\"json_ld\"",
    );
    let site = site_with_baseline(&pins);
    let root = site.path();
    let body = r#"<main><a href="/guide/">{{ example }}</a></main><code>{% include example %}</code><footer>site footer</footer>"#;
    let header = "---\nrender_with_liquid: false\nunused: |\n  <main>metadata</main>\n  <script type=\"application/ld+json\">{}</script>\n  site footer\n---\n";
    std::fs::write(root.join("index.html"), body).unwrap();
    design::update_baseline(root).unwrap();
    let expected = baseline(root);
    assert!(
        expected
            .get("protected_text")
            .unwrap()
            .get("site footer")
            .unwrap()
            .py_eq(&Json::Int(1.into()))
    );
    assert!(
        expected
            .get("json_ld")
            .unwrap()
            .get("index.html")
            .unwrap()
            .py_eq(&Json::Array(vec![]))
    );
    for stale in [false, true] {
        if stale {
            std::fs::create_dir(root.join("_site")).unwrap();
            std::fs::write(root.join("_site/index.html"), RATE_PAGE).unwrap();
        }
        std::fs::write(root.join("index.html"), format!("{header}{body}")).unwrap();
        std::fs::write(root.join("scripts/design_baseline.json"), &pins).unwrap();
        design::update_baseline(root).unwrap();
        assert!(expected.py_eq(&baseline(root)), "stale: {stale}");
    }
}

#[test]
fn explicit_build_updates_unconfigured_permalinks_and_flattened_renders() {
    let old = r#"{"json_ld":{}}"#;
    let site = site_with_baseline(old);
    let root = site.path();
    let rendered = r#"<script type="application/ld+json">{"name":"Guide"}</script>"#;
    let cli = |current: &Path, directory: &str| {
        std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
            .args(["check_design", "--update-from-build", directory])
            .current_dir(current)
            .env_remove("SITE_ROOT")
            .output()
            .unwrap()
    };
    std::fs::write(root.join("article.html"), "---\npermalink: /guide/\n---\n").unwrap();
    std::fs::create_dir_all(root.join("_site/guide")).unwrap();
    std::fs::write(root.join("_site/guide/index.html"), rendered).unwrap();
    std::fs::create_dir(root.join("guide")).unwrap();
    std::fs::write(
        root.join("guide/index.html"),
        rendered.replace("Guide", "Source"),
    )
    .unwrap();
    assert!(cli(root, "_site").status.success());
    let pinned = baseline(root);
    assert!(
        pinned
            .get("json_ld")
            .unwrap()
            .get("guide/index.html")
            .unwrap()
            .py_eq(&Json::Array(vec![Json::Str(site_tools::sha256(
                r#"{"name":"Guide"}"#
            ))]))
    );
    std::fs::write(root.join("scripts/design_baseline.json"), old).unwrap();
    assert!(cli(&root.join("_site"), ".").status.success());
    assert!(pinned.py_eq(&baseline(root)));
    std::fs::remove_file(root.join("article.html")).unwrap();
    std::fs::copy(
        root.join("_site/guide/index.html"),
        root.join("guide/index.html"),
    )
    .unwrap();
    std::fs::remove_dir_all(root.join("_site")).unwrap();
    std::fs::write(root.join("_config.yml"), "title: Flat render").unwrap();
    std::fs::write(root.join("scripts/design_baseline.json"), old).unwrap();
    assert!(cli(root, ".").status.success());
    assert!(pinned.py_eq(&baseline(root)));
    let rejected = cli(root, "missing");
    assert!(!rejected.status.success());
    assert!(String::from_utf8_lossy(&rejected.stderr).contains("Use --update-from-build"));
    assert!(pinned.py_eq(&baseline(root)));
}

#[test]
fn unbuilt_jekyll_project_without_a_gemfile_preserves_the_pins() {
    let pins = r#"{"json_ld":{}}"#;
    let site = site_with_baseline(pins);
    let root = site.path();
    std::fs::write(root.join("_config.yml"), "exclude: [draft.html]").unwrap();
    std::fs::write(
        root.join("draft.html"),
        r#"<script type="application/ld+json">{"name":"Draft"}</script>"#,
    )
    .unwrap();
    assert!(
        matches!(design::update_baseline(root), Err(design::UpdateError::Raised(message)) if message.contains("completed build"))
    );
    assert_eq!(
        std::fs::read_to_string(root.join("scripts/design_baseline.json")).unwrap(),
        pins
    );
}

#[test]
fn deleted_static_source_cannot_be_pinned_from_an_old_build() {
    let site = site_with_baseline(PAGE_PINS);
    let root = site.path();
    std::fs::create_dir(root.join("_site")).unwrap();
    std::fs::write(root.join("_site/index.html"), RATE_PAGE).unwrap();
    assert!(design::update_baseline(root).is_err());
    assert_eq!(
        std::fs::read_to_string(root.join("scripts/design_baseline.json")).unwrap(),
        PAGE_PINS
    );
}

#[test]
fn standalone_footer_counts_follow_the_complete_available_tree() {
    let pins = r#"{"protected_text":{"site footer":7}}"#;
    let site = site_with_baseline(pins);
    let root = site.path();
    let count = |expected: u32| {
        design::update_baseline(root).unwrap();
        assert!(
            baseline(root)
                .get("protected_text")
                .unwrap()
                .get("site footer")
                .unwrap()
                .py_eq(&Json::Int(expected.into()))
        );
    };
    let literal = "<footer>site footer</footer>";
    std::fs::write(root.join("guide.html"), literal).unwrap();
    count(1);
    std::fs::write(
        root.join("guide.html"),
        "---\n---\n{% include footer.html %}",
    )
    .unwrap();
    std::fs::write(root.join("scripts/design_baseline.json"), pins).unwrap();
    count(7);
    let build = root.join("_site");
    std::fs::create_dir(&build).unwrap();
    count(7);
    std::fs::write(build.join("other.html"), "<p>Unrelated</p>").unwrap();
    count(7);
    std::fs::remove_file(build.join("other.html")).unwrap();
    std::fs::write(build.join("guide.html"), literal).unwrap();
    std::fs::write(build.join("from-markdown.html"), literal).unwrap();
    count(7);
    design::update_published_baseline(root, &build).unwrap();
    assert!(
        baseline(root)
            .get("protected_text")
            .unwrap()
            .get("site footer")
            .unwrap()
            .py_eq(&Json::Int(2.into()))
    );
    std::fs::remove_file(root.join("guide.html")).unwrap();
    std::fs::remove_file(build.join("guide.html")).unwrap();
    std::fs::write(root.join("index.md"), "# Guide").unwrap();
    std::fs::rename(build.join("from-markdown.html"), build.join("index.html")).unwrap();
    std::fs::write(root.join("scripts/design_baseline.json"), pins).unwrap();
    count(1);
    std::fs::write(root.join("guide.html"), literal).unwrap();
    std::fs::write(build.join("guide.html"), "<p>Stale</p>").unwrap();
    count(2);
    for suffix in ["mkd", "mkdn", "mkdown", "markdown"] {
        let alt = root.join(format!("index.{suffix}"));
        std::fs::rename(root.join("index.md"), &alt).unwrap();
        std::fs::remove_file(build.join("index.html")).unwrap();
        std::fs::write(root.join("scripts/design_baseline.json"), pins).unwrap();
        count(7);
        std::fs::write(build.join("index.html"), literal).unwrap();
        count(2);
        std::fs::rename(&alt, root.join("index.md")).unwrap();
    }
    std::fs::rename(root.join("guide.html"), root.join("new.html")).unwrap();
    std::fs::write(build.join("guide.html"), literal).unwrap();
    std::fs::write(root.join("scripts/design_baseline.json"), pins).unwrap();
    count(7);
    std::fs::rename(build.join("guide.html"), build.join("new.html")).unwrap();
    count(2);
}

#[test]
fn standalone_markdown_keeps_the_published_json_ld_digest_on_refresh() {
    let site = site_with_baseline(r#"{"json_ld":{}}"#);
    let root = site.path();
    std::fs::write(root.join("index.md"), "# Guide").unwrap();
    std::fs::create_dir(root.join("_site")).unwrap();
    for suffix in ["md", "mkd", "mkdn", "mkdown", "markdown"] {
        let source = root.join(format!("index.{suffix}"));
        if suffix != "md" {
            std::fs::rename(root.join("index.md"), &source).unwrap();
        }
        for revision in ["first", "second"] {
            let json = format!(r#"{{"name":"{suffix}-{revision}"}}"#);
            std::fs::write(
                root.join("_site/index.html"),
                format!(r#"<script type="application/ld+json">{json}</script>"#),
            )
            .unwrap();
            let expected = Json::Array(vec![Json::Str(site_tools::sha256(&json))]);
            design::update_baseline(root).unwrap();
            assert!(
                baseline(root)
                    .get("json_ld")
                    .unwrap()
                    .get("index.html")
                    .unwrap()
                    .py_eq(&expected)
            );
        }
        if suffix != "md" {
            std::fs::rename(&source, root.join("index.md")).unwrap();
        }
    }
}

#[test]
fn generated_pages_require_the_completed_render_for_counts_and_structured_data() {
    let pins = r#"{"protected_text":{"footer":7},"json_ld":{}}"#;
    let json = r#"{"name":"Generated"}"#;
    for (source, content) in [
        ("index.md", "# Guide"),
        ("index.html", "---\nlayout: guide\n---\n"),
        ("index.html", "<p>footer</p>"),
    ] {
        let site = site_with_baseline(pins);
        let root = site.path();
        let built = root.join("_site");
        std::fs::create_dir(&built).unwrap();
        std::fs::write(root.join(source), content).unwrap();
        std::fs::write(built.join("index.html"), "<p>footer</p>").unwrap();
        std::fs::write(
            built.join("generated.html"),
            format!(r#"<p>footer</p><script type="application/ld+json">{json}</script>"#),
        )
        .unwrap();
        design::update_baseline(root).unwrap();
        let earlier = baseline(root);
        assert!(
            earlier
                .get("protected_text")
                .unwrap()
                .get("footer")
                .unwrap()
                .py_eq(&Json::Int(7.into()))
        );
        assert!(
            earlier
                .get("json_ld")
                .unwrap()
                .get("generated.html")
                .is_none()
        );
        for json in [json, r#"{"name":"Changed after discovery"}"#] {
            std::fs::write(
                built.join("generated.html"),
                format!(r#"<p>footer</p><script type="application/ld+json">{json}</script>"#),
            )
            .unwrap();
            design::update_published_baseline(root, &built).unwrap();
            let after = baseline(root);
            assert!(
                after
                    .get("protected_text")
                    .unwrap()
                    .get("footer")
                    .unwrap()
                    .py_eq(&Json::Int(2.into()))
            );
            assert!(
                after
                    .get("json_ld")
                    .unwrap()
                    .get("generated.html")
                    .unwrap()
                    .py_eq(&Json::Array(vec![Json::Str(site_tools::sha256(json))]))
            );
        }
    }
}

#[test]
fn standalone_colliding_routes_need_an_explicit_render() {
    let pins = r#"{"protected_text":{"footer":7},"json_ld":{}}"#;
    for second_source in ["guide.html", "guide.markdown"] {
        let site = site_with_baseline(pins);
        let root = site.path();
        let build = root.join("_site");
        std::fs::create_dir(&build).unwrap();
        std::fs::write(root.join("guide.md"), "# Guide").unwrap();
        std::fs::write(
            root.join(second_source),
            r#"<p>footer</p><script type="application/ld+json">{"from":"literal"}</script>"#,
        )
        .unwrap();
        let json = r#"{"from":"rendered"}"#;
        std::fs::write(
            build.join("guide.html"),
            format!(r#"<p>footer footer</p><script type="application/ld+json">{json}</script>"#),
        )
        .unwrap();
        let before = baseline(root);
        design::update_baseline(root).unwrap();
        assert!(before.py_eq(&baseline(root)));
        design::update_published_baseline(root, &build).unwrap();
        let resolved = baseline(root);
        assert!(
            resolved
                .get("protected_text")
                .unwrap()
                .get("footer")
                .unwrap()
                .py_eq(&Json::Int(2.into()))
        );
        assert!(
            resolved
                .get("json_ld")
                .unwrap()
                .get("guide.html")
                .unwrap()
                .py_eq(&Json::Array(vec![Json::Str(site_tools::sha256(json))]))
        );
        assert!(
            matches!(design::update_baseline(root), Err(design::UpdateError::Raised(message)) if message.contains("--update-from-build"))
        );
        assert!(resolved.py_eq(&baseline(root)));
    }
}

#[test]
fn a_flattened_render_names_itself_for_a_missing_pin() {
    let site = site_with_baseline(r#"{"json_ld":{"gone.html":[]}}"#);
    let root = site.path();
    assert!(matches!(
        design::update_published_baseline(root, root),
        Err(design::UpdateError::Raised(message))
            if message == "Design pin gone.html is missing from .. Rebuild and use its published path if it moved."
    ));
}

#[test]
fn a_literal_source_counts_text_once_its_differently_cased_render_is_matched() {
    let site = site_with_baseline(r#"{"protected_text":{"footer":7}}"#);
    let root = site.path();
    let build = root.join("_site");
    std::fs::create_dir(&build).unwrap();
    std::fs::write(root.join("guide.html"), "<p>footer</p>").unwrap();
    std::fs::write(build.join("Guide.html"), "<p>footer footer</p>").unwrap();
    let aliases = build.join("guide.html").is_file();
    design::update_baseline(root).unwrap();
    // Literal HTML is counted from source. Without an alias the render is unmatched,
    // so the existing count stands.
    assert!(
        baseline(root)
            .get("protected_text")
            .unwrap()
            .get("footer")
            .unwrap()
            .py_eq(&Json::Int(if aliases { 1 } else { 7 }.into()))
    );
}

#[test]
fn standalone_case_variants_follow_the_fixture_filesystem() {
    let pins = r#"{"protected_text":{"footer":7},"json_ld":{}}"#;
    let site = site_with_baseline(pins);
    let root = site.path();
    let build = root.join("_site");
    std::fs::create_dir(&build).unwrap();
    let html = r#"<p>footer</p><script type="application/ld+json">{"name":"Guide"}</script>"#;
    std::fs::write(root.join("Guide.md"), "# Guide").unwrap();
    std::fs::write(root.join("guide.html"), html).unwrap();
    std::fs::write(build.join("guide.html"), html).unwrap();
    let aliases = root.join("Guide.html").is_file();
    if !aliases {
        std::fs::write(build.join("Guide.html"), html).unwrap();
    }
    design::update_baseline(root).unwrap();
    let result = baseline(root);
    assert!(
        result
            .get("protected_text")
            .unwrap()
            .get("footer")
            .unwrap()
            .py_eq(&Json::Int(if aliases { 7 } else { 2 }.into()))
    );
    let ld = result.get("json_ld").unwrap();
    assert_eq!(ld.get("guide.html").is_some(), !aliases);
    assert_eq!(ld.get("Guide.html").is_some(), !aliases);
    if aliases {
        // An existing pin using the other spelling must find the same collision.
        let pin = r#"{"json_ld":{"Guide.html":["original"]}}"#;
        std::fs::write(root.join("scripts/design_baseline.json"), pin).unwrap();
        assert!(design::update_baseline(root).is_err());
        assert_eq!(
            std::fs::read_to_string(root.join("scripts/design_baseline.json")).unwrap(),
            pin
        );
        std::fs::remove_file(root.join("guide.html")).unwrap();
        std::fs::write(root.join("scripts/design_baseline.json"), pins).unwrap();
        design::update_baseline(root).unwrap();
        let single = baseline(root);
        assert!(single.get("json_ld").unwrap().get("guide.html").is_some());
        assert!(single.get("json_ld").unwrap().get("Guide.html").is_none());
        design::update_baseline(root).unwrap();
        assert!(single.py_eq(&baseline(root)));
    }
}

#[cfg(unix)]
#[test]
fn standalone_inspection_errors_preserve_baseline_bytes() {
    use std::os::unix::fs::symlink;
    for bad in ["_site/guide.html", "_config.yml", "Gemfile"] {
        let pins = r#"{"protected_text":{"footer":7},"json_ld":{"index.html":[]}}"#;
        let site = site_with_baseline(pins);
        let root = site.path();
        let build = root.join("_site");
        std::fs::create_dir(&build).unwrap();
        let html = r#"<p>footer</p><script type="application/ld+json">{"name":"Changed"}</script>"#;
        std::fs::write(root.join("index.html"), html).unwrap();
        std::fs::write(build.join("index.html"), html).unwrap();
        std::fs::write(root.join("aaa.md"), "# Missing render").unwrap();
        std::fs::write(root.join("guide.md"), "# Unreadable render").unwrap();
        if bad == "Gemfile" {
            std::fs::write(root.join("_config.yml"), "title: Site").unwrap();
        }
        let path = root.join(bad);
        symlink(path.file_name().unwrap(), &path).unwrap();
        let baseline = root.join("scripts/design_baseline.json");
        let before = std::fs::read(&baseline).unwrap();
        assert!(design::update_baseline(root).is_err(), "{bad}");
        assert_eq!(std::fs::read(baseline).unwrap(), before, "{bad}");
    }
}

#[test]
fn existing_pins_require_the_exact_relative_published_spelling() {
    let site = site_with_baseline("{}");
    let root = site.path();
    let build = root.join("_site");
    std::fs::create_dir(&build).unwrap();
    std::fs::write(root.join("guide.html"), "<main>Guide</main>").unwrap();
    std::fs::write(build.join("guide.html"), "<main>Guide</main>").unwrap();
    for route in [
        "Guide.html",
        "../guide.html",
        "./guide.html",
        r"rates\.\index.html",
    ] {
        let path = root.join("scripts/design_baseline.json");
        let contents = format!(
            r#"{{"protected_main_text":{{"{}":"previous"}}}}"#,
            route.replace('\\', "\\\\")
        );
        std::fs::write(&path, &contents).unwrap();
        assert!(
            design::update_published_baseline(root, &build).is_err(),
            "{route}"
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), contents);
        assert!(design::update_baseline(root).is_err(), "{route}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), contents);
    }
}

#[test]
fn standalone_normalisation_alias_uses_the_stored_build_spelling() {
    let site = site_with_baseline(r#"{"json_ld":{}}"#);
    let root = site.path();
    let build = root.join("_site");
    std::fs::create_dir(&build).unwrap();
    for (id, (source, rendered)) in [("Cafe\u{301}", "Café"), ("Σ", "ς")]
        .into_iter()
        .enumerate()
    {
        let dir = id.to_string();
        let source_dir = root.join(&dir);
        let render_dir = build.join(&dir);
        std::fs::create_dir(&source_dir).unwrap();
        std::fs::create_dir(&render_dir).unwrap();
        std::fs::write(source_dir.join(format!("{source}.md")), "# Guide").unwrap();
        let json = r#"<script type="application/ld+json">{"name":"Guide"}</script>"#;
        std::fs::write(render_dir.join(format!("{rendered}.html")), json).unwrap();
        let stored = std::fs::read_dir(&render_dir)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .file_name();
        let aliases = render_dir.join(format!("{source}.html")).is_file();
        design::update_baseline(root).unwrap();
        let first = baseline(root);
        assert_eq!(
            first
                .get("json_ld")
                .unwrap()
                .get(&format!("{dir}/{}", stored.to_str().unwrap()))
                .is_some(),
            aliases
        );
        design::update_baseline(root).unwrap();
        assert!(first.py_eq(&baseline(root)));
    }
}

#[cfg(unix)]
#[test]
fn standalone_cli_marker_error_cannot_select_a_parent_project() {
    let site = site_with_baseline(r#"{"protected_text":{"footer":7}}"#);
    let root = site.path();
    std::fs::write(root.join("index.html"), "<p>footer</p>").unwrap();
    let nested = root.join("nested");
    std::fs::create_dir_all(nested.join("scripts")).unwrap();
    let path = root.join("scripts/design_baseline.json");
    let before = std::fs::read(&path).unwrap();
    let run = || {
        std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
            .env_remove("SITE_ROOT")
            .current_dir(&nested)
            .args(["check_design", "--update-baseline"])
            .output()
            .unwrap()
    };
    let marker = nested.join("scripts/design_baseline.json");
    for target in ["design_baseline.json", "missing.json"] {
        std::os::unix::fs::symlink(target, &marker).unwrap();
        let result = run();
        assert!(!result.status.success());
        assert!(String::from_utf8_lossy(&result.stderr).contains("Cannot inspect"));
        assert_eq!(std::fs::read(&path).unwrap(), before);
        std::fs::remove_file(&marker).unwrap();
    }
    std::fs::remove_dir(nested.join("scripts")).unwrap();
    std::fs::write(nested.join("scripts"), "ordinary file").unwrap();
    assert!(run().status.success());
    assert!(
        baseline(root)
            .get("protected_text")
            .unwrap()
            .get("footer")
            .unwrap()
            .py_eq(&Json::Int(1.into()))
    );
}

#[cfg(unix)]
#[test]
fn standalone_non_utf8_html_still_contributes_to_footer_counts() {
    use std::ffi::OsStr;
    use std::os::unix::ffi::OsStrExt;
    let site = site_with_baseline(r#"{"protected_text":{"footer":7},"json_ld":{}}"#);
    let root = site.path();
    let file = root.join(OsStr::from_bytes(b"guide-\xff.html"));
    std::fs::write(&file, "<p>footer</p>").unwrap();
    design::update_baseline(root).unwrap();
    assert!(
        baseline(root)
            .get("protected_text")
            .unwrap()
            .get("footer")
            .unwrap()
            .py_eq(&Json::Int(1.into()))
    );
    let path = root.join("scripts/design_baseline.json");
    let before = std::fs::read(&path).unwrap();
    std::fs::write(
        file,
        r#"<script type="application/ld+json">{"name":"Changed"}</script>"#,
    )
    .unwrap();
    assert!(design::update_baseline(root).is_err());
    assert_eq!(std::fs::read(path).unwrap(), before);
}

#[test]
fn standalone_deleted_htm_pin_cannot_use_a_markdown_sibling() {
    let site = site_with_baseline(r#"{"json_ld":{"guide.htm":["original"]}}"#);
    let root = site.path();
    let build = root.join("_site");
    std::fs::create_dir(&build).unwrap();
    std::fs::write(build.join("guide.htm"), "<p>Old published file</p>").unwrap();
    std::fs::write(root.join("guide.md"), "# Different route").unwrap();
    let before = std::fs::read(root.join("scripts/design_baseline.json")).unwrap();
    assert!(design::update_baseline(root).is_err());
    assert_eq!(
        std::fs::read(root.join("scripts/design_baseline.json")).unwrap(),
        before
    );
}

#[test]
fn standalone_unreadable_build_inventory_preserves_the_baseline() {
    let site = site_with_baseline(r#"{"protected_text":{"footer":7}}"#);
    let root = site.path();
    std::fs::write(root.join("guide.html"), "<p>footer</p>").unwrap();
    std::fs::write(root.join("_site"), "not a directory").unwrap();
    let before = std::fs::read(root.join("scripts/design_baseline.json")).unwrap();
    assert!(design::update_baseline(root).is_err());
    assert_eq!(
        std::fs::read(root.join("scripts/design_baseline.json")).unwrap(),
        before
    );
}

#[cfg(unix)]
#[test]
fn published_partial_directory_listings_cannot_overwrite_counts() {
    use std::os::unix::fs::{PermissionsExt, symlink};
    let site = site_with_baseline(r#"{"protected_text":{"footer":7}}"#);
    let root = site.path();
    let build = root.join("_site");
    let child = build.join("child");
    std::fs::create_dir_all(&child).unwrap();
    std::fs::write(build.join("guide.html"), "<p>footer</p>").unwrap();
    std::fs::write(child.join("saved.html"), "<p>footer</p>").unwrap();
    let before = std::fs::read(root.join("scripts/design_baseline.json")).unwrap();
    let original = std::fs::metadata(&child).unwrap().permissions();
    std::fs::set_permissions(&child, std::fs::Permissions::from_mode(0o000)).unwrap();
    // Privileged CI users can still read mode 000. A looping public link gives
    // them a deterministic failure inspecting an entry of the same inventory.
    if std::fs::read_dir(&child).is_ok() {
        symlink("loop.html", child.join("loop.html")).unwrap();
    }
    let attempted = design::update_published_baseline(root, &build);
    std::fs::set_permissions(&child, original).unwrap();
    assert!(attempted.is_err());
    assert_eq!(
        std::fs::read(root.join("scripts/design_baseline.json")).unwrap(),
        before
    );
}

#[test]
fn standalone_and_published_inventories_exclude_downloads_and_verification_pages() {
    let site = site_with_baseline(r#"{"protected_text":{"footer":7},"json_ld":{}}"#);
    let root = site.path();
    let built = root.join("_site");
    let html = r#"<p>footer</p><script type="application/ld+json">{"name":"Guide"}</script>"#;
    for dir in [root, &built] {
        for folder in ["archive.md", "archive.html"] {
            std::fs::create_dir_all(dir.join(folder)).unwrap();
            std::fs::write(dir.join(folder).join("child.html"), html).unwrap();
        }
        std::fs::write(dir.join("README.md"), "Public download").unwrap();
    }
    std::fs::write(root.join("google-guide.md"), "# Verification").unwrap();
    std::fs::write(built.join("google-guide.html"), html).unwrap();
    design::update_baseline(root).unwrap();
    let standalone = baseline(root);
    assert!(
        standalone
            .get("protected_text")
            .unwrap()
            .get("footer")
            .unwrap()
            .py_eq(&Json::Int(2.into()))
    );
    assert!(
        standalone
            .get("json_ld")
            .unwrap()
            .get("archive.md/child.html")
            .is_some()
    );
    assert!(
        standalone
            .get("json_ld")
            .unwrap()
            .get("google-guide.html")
            .is_none()
    );
    design::update_published_baseline(root, &built).unwrap();
    assert!(standalone.py_eq(&baseline(root)));
    let generated = r#"{"name":"Generated download page"}"#;
    std::fs::write(
        built.join("README.html"),
        format!(r#"<p>footer</p><script type="application/ld+json">{generated}</script>"#),
    )
    .unwrap();
    design::update_baseline(root).unwrap();
    assert!(standalone.py_eq(&baseline(root)));
    design::update_published_baseline(root, &built).unwrap();
    let published = baseline(root);
    assert!(
        published
            .get("json_ld")
            .unwrap()
            .get("README.html")
            .unwrap()
            .py_eq(&Json::Array(vec![Json::Str(site_tools::sha256(generated))]))
    );
    assert!(
        published
            .get("json_ld")
            .unwrap()
            .get("archive.html/child.html")
            .is_some()
    );
    assert!(
        published
            .get("protected_text")
            .unwrap()
            .get("footer")
            .unwrap()
            .py_eq(&Json::Int(3.into()))
    );
    assert!(design::update_baseline(root).is_err());
    assert!(published.py_eq(&baseline(root)));
}

#[test]
fn published_super_guarantee_page_matches_all_three_committed_pins() {
    if !rendered() {
        return;
    }
    let rel = "rates/super-guarantee/index.html";
    let committed = baseline(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(".."));
    let site = site_with_baseline(&PAGE_PINS.replace("index.html", rel));
    let source = site.path().join(rel);
    let built = site.path().join("_site").join(rel);
    std::fs::create_dir_all(source.parent().unwrap()).unwrap();
    std::fs::create_dir_all(built.parent().unwrap()).unwrap();
    std::fs::write(source, "---\nlayout: rate\n---\n").unwrap();
    std::fs::copy(SITE.as_ref().unwrap().join(rel), built).unwrap();
    design::update_baseline(site.path()).unwrap();
    let updated = baseline(site.path());
    for section in ["protected_main_text", "protected_main_links", "json_ld"] {
        assert!(
            updated
                .get(section)
                .unwrap()
                .get(rel)
                .unwrap()
                .py_eq(committed.get(section).unwrap().get(rel).unwrap()),
            "{section}"
        );
    }
}

#[test]
fn published_text_counts_do_not_depend_on_homepage_content() {
    let site = site_with_baseline(r#"{"protected_text":{"site footer":99}}"#);
    let root = site.path();
    assert!(matches!(
        design::update_published_baseline(root, &root.join("_site")),
        Err(design::UpdateError::Raised(_))
    ));
    let published = root.join("_site");
    std::fs::create_dir(&published).unwrap();
    std::fs::write(published.join("other.html"), "<footer>site footer</footer>").unwrap();
    std::fs::write(
        published.join("index.html"),
        "<code>{% include example %}</code> <footer>site footer</footer>",
    )
    .unwrap();
    let count = || {
        design::update_published_baseline(root, &root.join("_site")).unwrap();
        baseline(root)
            .get("protected_text")
            .unwrap()
            .get("site footer")
            .unwrap()
            .clone()
    };
    assert!(count().py_eq(&Json::Int(2.into())));
    std::fs::remove_file(published.join("index.html")).unwrap();
    assert!(count().py_eq(&Json::Int(1.into())));
    std::fs::remove_file(published.join("other.html")).unwrap();
    assert!(count().py_eq(&Json::Int(0.into())));
    let pins = r#"{"protected_text":{"site footer":7}}"#;
    std::fs::write(root.join("scripts/design_baseline.json"), pins).unwrap();
    std::fs::write(
        root.join("index.html"),
        "<code>{% include example %}</code><footer>site footer</footer>",
    )
    .unwrap();
    design::update_baseline(root).unwrap();
    assert!(
        baseline(root)
            .get("protected_text")
            .unwrap()
            .get("site footer")
            .unwrap()
            .py_eq(&Json::Int(1.into()))
    );
}

/// A rate page's source has no main or JSON-LD, so its digests come from the build.
#[test]
fn update_baseline_reads_layout_pages_from_the_build() {
    let site = site_with_baseline(PAGE_PINS);
    let source = site.path().join("index.html");
    std::fs::write(&source, RATE_PAGE).unwrap();
    design::update_baseline(site.path()).unwrap();
    let expected = baseline(site.path());
    std::fs::create_dir(site.path().join("_site")).unwrap();
    std::fs::rename(&source, site.path().join("_site/index.html")).unwrap();
    for header in [
        "layout: rate",
        "{layout: rate}",
        "\"layout\": rate",
        "layout: rate\nrender_with_liquid: false",
    ] {
        std::fs::write(&source, format!("---\n{header}\n---\x0b\n<p>Source</p>")).unwrap();
        std::fs::write(site.path().join("scripts/design_baseline.json"), PAGE_PINS).unwrap();
        design::update_baseline(site.path()).unwrap();
        assert!(expected.py_eq(&baseline(site.path())), "{header}");
    }
    let footer_pin = r#"{"protected_text":{"rendered footer":99}}"#;
    std::fs::write(site.path().join("scripts/design_baseline.json"), footer_pin).unwrap();
    std::fs::write(
        site.path().join("_site/index.html"),
        "<footer>rendered footer</footer>",
    )
    .unwrap();
    design::update_baseline(site.path()).unwrap();
    assert!(
        baseline(site.path())
            .get("protected_text")
            .unwrap()
            .get("rendered footer")
            .unwrap()
            .py_eq(&Json::Int(1.into()))
    );
}

/// Existing and newly discovered JSON-LD must use the values Jekyll publishes.
#[test]
fn liquid_json_ld_pins_the_rendered_value_for_existing_and_new_pages() {
    let site =
        site_with_baseline(r#"{"json_ld":{"conditional.html":["stale"],"existing.html":[]}}"#);
    let root = site.path();
    std::fs::write(root.join("_config.yml"), "title: Prebuilt").unwrap();
    std::fs::create_dir(root.join("_site")).unwrap();
    let rendered = r#"<script type="application/ld+json">{"image":"card.png"}</script>"#;
    std::fs::write(root.join("plain.html"), rendered).unwrap();
    std::fs::write(root.join("_site/plain.html"), rendered).unwrap();
    std::fs::write(root.join("draft.html"), rendered).unwrap();
    std::fs::write(
        root.join("conditional.html"),
        format!("---\n---\n{{% if page.show_schema %}}{rendered}{{% endif %}}"),
    )
    .unwrap();
    std::fs::write(root.join("_site/conditional.html"), "").unwrap();
    std::fs::write(
        root.join("included.html"),
        "--- \t\r\n---\r\n{% include schema.html %}",
    )
    .unwrap();
    std::fs::write(root.join("_site/included.html"), rendered).unwrap();
    std::fs::write(
        root.join("article.html"),
        "---\npermalink: /guide/\n---\n{% include schema.html %}",
    )
    .unwrap();
    std::fs::create_dir(root.join("_site/guide")).unwrap();
    std::fs::write(root.join("_site/guide/index.html"), rendered).unwrap();
    std::fs::create_dir(root.join("guide")).unwrap();
    std::fs::write(root.join("guide/index.html"), "excluded static source").unwrap();
    std::fs::create_dir_all(root.join("_site/scripts/target")).unwrap();
    std::fs::write(root.join("_site/scripts/target/report.html"), rendered).unwrap();
    std::fs::write(
        root.join("flow.html"),
        "---\n{permalink: /reference/}\n---\n{% include schema.html %}",
    )
    .unwrap();
    std::fs::create_dir(root.join("_site/reference")).unwrap();
    std::fs::write(root.join("_site/reference/index.html"), rendered).unwrap();
    for (name, expression) in [
        ("existing.html", "{{ site.data.image }}"),
        ("new.html", "{% if page.image %}card.png{% endif %}"),
    ] {
        let source = rendered.replace("card.png", expression);
        std::fs::write(root.join(name), format!("---\n---\n{source}")).unwrap();
        std::fs::write(root.join("_site").join(name), rendered).unwrap();
    }
    let cli = std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .args(["check_design", "--update-baseline"])
        .env("SITE_ROOT", root)
        .env("PATH", root)
        .output()
        .unwrap();
    assert!(
        cli.status.success(),
        "{}",
        String::from_utf8_lossy(&cli.stderr)
    );
    let saved = baseline(root);
    let pins = saved.get("json_ld").unwrap();
    assert!(
        pins.get("conditional.html")
            .unwrap()
            .py_eq(&Json::Array(vec![]))
    );
    assert!(pins.get("article.html").is_none());
    assert!(pins.get("draft.html").is_none());
    assert!(pins.get("scripts/target/report.html").is_none());
    assert!(pins.get("flow.html").is_none());
    for name in [
        "existing.html",
        "new.html",
        "included.html",
        "guide/index.html",
        "reference/index.html",
    ] {
        assert!(
            pins.get(name)
                .unwrap()
                .py_eq(pins.get("plain.html").unwrap())
        );
    }
    assert!(design::update_baseline(root).is_ok());
    assert!(saved.py_eq(&baseline(root)));
    // A fresh build after a static rename contains only the new published path.
    std::fs::rename(root.join("plain.html"), root.join("renamed.html")).unwrap();
    std::fs::rename(
        root.join("_site/plain.html"),
        root.join("_site/renamed.html"),
    )
    .unwrap();
    assert!(
        matches!(design::update_baseline(root), Err(design::UpdateError::Raised(message)) if message.contains("plain.html is missing from _site"))
    );
    std::fs::write(
        root.join("scripts/design_baseline.json"),
        r#"{"json_ld":{}}"#,
    )
    .unwrap();
    assert!(design::update_baseline(root).is_ok());
    let after_rename = baseline(root);
    let updated = after_rename.get("json_ld").unwrap();
    assert!(updated.get("plain.html").is_none());
    assert!(
        updated
            .get("renamed.html")
            .unwrap()
            .py_eq(pins.get("plain.html").unwrap())
    );
    for unpublished in ["article.html", "draft.html"] {
        let old = format!(r#"{{"json_ld":{{"{unpublished}":[]}}}}"#);
        let file = root.join("scripts/design_baseline.json");
        std::fs::write(&file, &old).unwrap();
        assert!(
            matches!(design::update_baseline(root), Err(design::UpdateError::Raised(message)) if message.contains(&format!("{unpublished} is missing from _site")))
        );
        assert_eq!(std::fs::read_to_string(file).unwrap(), old);
    }
}

#[test]
fn design_help_identifies_the_rendered_check_and_pin_inputs() {
    for option in ["--help", "-h"] {
        let directory = tempfile::tempdir().unwrap();
        let output = std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
            .env("SITE_ROOT", directory.path())
            .args(["check_design", option])
            .output()
            .unwrap();
        assert!(output.status.success());
        let text = String::from_utf8(output.stdout).unwrap();
        assert!(text.contains("check_site --offline"));
        assert!(text.contains("rebuilds the site"));
        assert!(text.contains("published HTML"));
        assert!(text.contains("Refresh that build before updating pins"));
        assert!(text.contains("--update-from-build . for a flattened render"));
        assert!(text.contains("after any change to rendered output"));
        assert!(text.contains("--update-from-build _site for generated pages"));
    }
}

/// A new layout page's source holds no JSON-LD, so only the build can pin it.
#[test]
fn update_baseline_pins_a_new_layout_page_from_the_build() {
    let site = site_with_baseline(r#"{"json_ld":{}}"#);
    let rel = "rates/a-new-table/index.html";
    let built = site.path().join("_site").join(rel);
    std::fs::create_dir_all(built.parent().unwrap()).unwrap();
    std::fs::create_dir_all(site.path().join("rates/a-new-table")).unwrap();
    std::fs::write(
        &built,
        r#"<script type="application/ld+json">{"@type": "WebPage"}</script>"#,
    )
    .unwrap();
    std::fs::write(site.path().join(rel), "---\nlayout: rate\n---\n").unwrap();
    design::update_baseline(site.path()).unwrap();
    assert!(
        baseline(site.path())
            .get("json_ld")
            .and_then(|s| s.get(rel))
            .is_some()
    );
}

/// `--update-baseline` restores what it can derive: protected-text counts and
/// the JSON-LD of a page missing from the baseline.
#[test]
fn update_baseline_recounts_text_and_pins_new_pages() {
    if !rendered() {
        return;
    }
    let site = copied_site();
    let path = site.path().join("scripts/design_baseline.json");
    let committed = pyjson::loads(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let mut changed = committed.clone();
    let Json::Object(sections) = &mut changed else {
        panic!("baseline is an object")
    };
    for (key, value) in sections.iter_mut() {
        match (key.as_str(), value) {
            ("json_ld", Json::Object(entries)) => {
                entries.retain(|(rel, _)| rel != "tools/ozzit/functions/debt/index.html")
            }
            ("protected_text", Json::Object(entries)) => {
                for (_, count) in entries.iter_mut() {
                    *count = Json::Int(num_bigint::BigInt::from(0));
                }
            }
            _ => {}
        }
    }
    std::fs::write(&path, pyjson::dumps(&changed, pyjson::Dump::default())).unwrap();
    design::update_published_baseline(site.path(), site.path()).unwrap();
    let refreshed = pyjson::loads(&std::fs::read_to_string(&path).unwrap()).unwrap();
    // The checked tree is rendered, so only the two sections mutated above are compared.
    for key in ["protected_text", "json_ld"] {
        let (now, then) = (refreshed.get(key).unwrap(), committed.get(key).unwrap());
        if key == "json_ld" {
            let rel = "tools/ozzit/functions/debt/index.html";
            assert!(now.get(rel).unwrap().py_eq(then.get(rel).unwrap()), "{rel}");
        } else {
            assert!(now.py_eq(then), "{key}");
        }
    }
}

#[test]
fn light_mode_tokens_require_scheme_canvas_contrast_and_on_stamp() {
    if !rendered() {
        return;
    }
    let valid = std::fs::read_to_string(root().join("assets/tokens.css")).unwrap();
    assert!(design::check_oled_tokens(&valid).is_empty());
    assert!(design::check_light_tokens(&valid).is_empty());

    assert_eq!(
        design::check_light_tokens(":root { --colour-canvas: #000000; }"),
        ["light theme tokens must exist"]
    );
    assert_eq!(
        design::check_light_tokens(r#":root[data-theme="light"] { --colour-canvas: #f5f5f5; }"#),
        [
            "light theme colour scheme must be light",
            "light canvas must be #e5e4e2",
        ]
    );

    let low_contrast = r#"
      :root[data-theme="light"] {
        color-scheme: light;
        --colour-canvas: #e5e4e2;
        --colour-paper: #ffffff;
        --colour-ink: #999999;
        --colour-ink-mid: #262626;
        --colour-ink-soft: not-hex;
        --colour-alert: #990024;
        --colour-masthead: #000000;
        --colour-machine-canvas: #e5e4e2;
        --colour-machine-ink: #262626;
        --colour-code: #f5f5f5;
        --colour-code-ink: #000000;
        --colour-code-comment: #bbbbbb;
        --colour-rule-strong: #cccccc;
        --colour-stamp: #0f4b32;
        --colour-stamp-strong: #000000;
        --colour-stroke: #0f4b32;
        --colour-pass: #0f4b32;
        --colour-on-stamp: #606060;
      }
    "#;
    let failures = design::check_light_tokens(low_contrast);
    assert!(failures.contains(&"light paper must be #e5e4e2".into()));
    assert!(failures.contains(&"--colour-ink contrast on canvas must be at least 4.5:1".into()));
    assert!(failures.contains(&"--colour-ink-soft must be a six-digit colour".into()));
    assert!(
        failures
            .contains(&"--colour-code-comment contrast on canvas must be at least 4.5:1".into())
    );
    assert!(
        failures.contains(&"--colour-rule-strong contrast on canvas must be at least 3:1".into())
    );
    assert!(
        failures.contains(
            &"--colour-on-stamp contrast on --colour-stamp must be at least 4.5:1".into()
        )
    );

    let bad_home = valid.replace("--colour-ink-mid: #161616;", "--colour-ink-mid: #aaaaaa;");
    assert!(
        design::check_light_tokens(&bad_home)
            .contains(&"--colour-ink-mid contrast on canvas must be at least 4.5:1".into())
    );

    let missing_on_stamp = low_contrast.replace("--colour-on-stamp: #606060;", "");
    assert!(
        design::check_light_tokens(&missing_on_stamp)
            .contains(&"--colour-on-stamp must be a six-digit colour".into())
    );

    let bad_code_and_machine = low_contrast
        .replace(
            "--colour-machine-canvas: #e5e4e2;",
            "--colour-machine-canvas: #eeeeee;",
        )
        .replace("--colour-code: #f5f5f5;", "--colour-code: not-hex;")
        .replace("--colour-stamp: #0f4b32;", "--colour-stamp: #111111;");
    let more_failures = design::check_light_tokens(&bad_code_and_machine);
    assert!(more_failures.contains(&"light machine canvas must be #e5e4e2".into()));
    assert!(more_failures.contains(&"--colour-code must be a six-digit colour".into()));
    assert!(more_failures.contains(&"--colour-stamp must be #0f4b32".into()));

    let bad_oled = r#"
      :root {
        --colour-canvas: #000000;
        --colour-ink: #666666;
        --colour-ink-soft: #9a9a9a;
        --colour-alert: #ff9c91;
        --colour-stamp: #990024;
        --colour-stamp-strong: #66023c;
        --colour-stroke: #e7162f;
        --colour-pass: #0f4b32;
        --colour-on-stamp: #e5e4e2;
        --text-display: clamp(2.25rem, 1.45rem + 5.2vw, 5.5rem);
      }
    "#;
    let oled_failures = design::check_oled_tokens(bad_oled);
    assert!(oled_failures.contains(&"native colour scheme must be dark only".into()));
    assert!(oled_failures.contains(&"ink contrast on filled accent must be at least 4.5:1".into()));
    assert!(
        design::check_oled_tokens(":root { color-scheme: dark; --colour-canvas: #111111; }")
            .contains(&"OLED canvas must be #000000".into())
    );
}

/// The design contracts on the rendered site are CI-only unless the local hooks run them too.
#[test]
fn local_pre_push_runs_the_rendered_design_test() {
    let source = common::repository();
    let hooks = std::fs::read_to_string(source.join(".pre-commit-config.yaml")).unwrap();
    assert!(
        hooks.contains("--test design") && hooks.contains("stages: [pre-push]"),
        "no pre-push hook runs the rendered-page design test"
    );
    let guide = std::fs::read_to_string(source.join("CONTRIBUTING.md")).unwrap();
    assert!(
        guide.contains("--hook-type pre-push") && guide.contains("--test design"),
        "CONTRIBUTING.md does not tell contributors to install the pre-push hook"
    );
}
