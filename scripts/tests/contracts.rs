// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The seo_core and site_contracts parts of scripts/test_contracts.py: focused mutation
//! tests for the site's public contracts, run against a copy of the committed site.
use jiff::civil::Date;
use site_tools::pyjson::{self, Json};
use site_tools::schema_vocab::{self, Vocabulary};
use site_tools::seo_core::{self as core, MetadataContext, Tree};
use site_tools::site_contracts as contracts;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

mod common;
use common::*;

fn not_indexed() -> HashSet<String> {
    contracts::NOT_INDEXED
        .iter()
        .map(|s| (*s).to_owned())
        .collect()
}

static VOCABULARY: LazyLock<Vocabulary> = LazyLock::new(|| {
    let mut vocabulary = Vocabulary::load(&repository()).unwrap();
    vocabulary
        .allow_pending(&contracts::ALLOWED_PENDING_SCHEMA_TERMS)
        .unwrap();
    vocabulary
});

/// Run the configured metadata checks for one page under an arbitrary root.
fn page_metadata_failures(root: &Path, rel: &str) -> Vec<String> {
    let (image, alt) = contracts::social_metadata_for_page(rel);
    core::check_file_metadata(
        &root.join(rel),
        contracts::SITE,
        &not_indexed(),
        &mut Vec::new(),
        &MetadataContext {
            expected_social_image: image.as_deref(),
            expected_social_alt: alt.as_deref(),
            description_limits: contracts::TIGHT_META_DESCRIPTION_PAGES
                .contains(&rel)
                .then_some(contracts::TIGHT_META_DESCRIPTION_LIMITS),
        },
        &VOCABULARY,
        root,
    )
    .unwrap()
}

/// Run the share and referrer contracts directly against mutated HTML.
fn check_metadata_text(html: &str, rel: &str, failures: &mut Vec<String>) {
    let canonical = site_tools::pyre::re(r#"<link rel="canonical" href="(.*?)""#, 0)
        .search(html)
        .map(|m| m[1].to_owned());
    let (image, alt) = contracts::social_metadata_for_page(rel);
    core::check_social_metadata(
        html,
        rel,
        core::meta(html, "name", "description").as_deref(),
        canonical.as_deref(),
        &image.unwrap(),
        &alt.unwrap(),
        failures,
    );
    if site_tools::pyre::re(r#"<link\s+rel="stylesheet"(?:\s|/?>)"#, 0).is_match(html) {
        core::check_referrer_policy(html, rel, failures);
    }
}

fn contract_mutation(
    label: &str,
    source: &str,
    old: &str,
    new: &str,
    checker: impl Fn(&str, &mut Vec<String>),
    expected: &str,
) {
    let mut failures = Vec::new();
    checker(&changed_text(source, old, new), &mut failures);
    expect_failure(label, &failures, expected);
}

fn set(object: &Json, key: &str, value: Json) -> Json {
    let Json::Object(pairs) = object else {
        panic!("an object")
    };
    let mut pairs = pairs.clone();
    match pairs.iter_mut().find(|(k, _)| k == key) {
        Some(slot) => slot.1 = value,
        None => pairs.push((key.to_owned(), value)),
    }
    Json::Object(pairs)
}

/// A minimal AI-agent page carrying the given visible review date and the two
/// structured `dateModified` values.
fn mcp_page(visible: &str, article: &str, web_page: &str) -> String {
    format!(
        r#"<main><p class="page-meta">Published 25 August 2026. Last reviewed {visible}.</p></main>
<script type="application/ld+json">{{"@context": "https://schema.org", "@graph": [
{{"@type": "TechArticle", "datePublished": "2026-08-25", "dateModified": "{article}"}},
{{"@type": "WebPage", "datePublished": "2026-08-25", "dateModified": "{web_page}"}}]}}</script>"#
    )
}

#[test]
fn mcp_review_dates_follow_a_consistent_redate() {
    assert_clean(
        "AI-agent page redated consistently",
        &contracts::check_mcp_review_dates(&mcp_page(
            "3 December 2026",
            "2026-12-03",
            "2026-12-03",
        )),
    );
}

#[test]
fn mcp_review_dates_refuse_an_inconsistent_redate() {
    expect_failure(
        "visible date moved alone",
        &contracts::check_mcp_review_dates(&mcp_page(
            "3 December 2026",
            "2026-11-15",
            "2026-11-15",
        )),
        "TechArticle dateModified '2026-11-15' does not match the visible review date 2026-12-03",
    );
    expect_failure(
        "one structured date moved alone",
        &contracts::check_mcp_review_dates(&mcp_page(
            "3 December 2026",
            "2026-12-03",
            "2026-11-15",
        )),
        "WebPage dateModified '2026-11-15' does not match the visible review date 2026-12-03",
    );
    expect_failure(
        "visible date unreadable",
        &contracts::check_mcp_review_dates(&mcp_page(
            "31 November 2026",
            "2026-11-31",
            "2026-11-31",
        )),
        "visible review date must read 'Published 25 August 2026. Last reviewed D Month YYYY.'",
    );
}

#[test]
fn parked_consultancy_surface() {
    if !rendered() {
        return;
    }
    let homepage = read_text(root(), "index.html");
    let tree = core::parse_structure(&homepage);
    let ids: Vec<Option<&str>> = tree
        .descendants(Tree::ROOT, None, true)
        .into_iter()
        .map(|e| tree.attr(e, "id"))
        .collect();
    assert!(!ids.contains(&Some("engage")));
    assert!(
        !core::anchor_hrefs(&homepage)
            .iter()
            .any(|h| h == "/#engage")
    );
    assert!(!core::visible_text(&homepage).contains("Discuss a workflow"));
    for (rel, boundary) in [
        (
            "about/index.html",
            "not accepting professional engagements through this site",
        ),
        (
            "contact/index.html",
            "do not accept professional engagements through this site",
        ),
    ] {
        let page = read_text(root(), rel);
        let text = site_tools::py::casefold(&core::visible_text(&page));
        if rel == "about/index.html" {
            assert!(
                !site_tools::py::casefold(&page).contains("mailto:"),
                "{rel}"
            );
        }
        assert!(text.contains("not a practice"), "{rel}");
        assert!(text.contains(boundary), "{rel}");
    }
    let llms = read_text(root(), "llms.txt");
    let routes = core::markdown_section(&llms, "Choose a route");
    assert!(!routes.contains("**Engage**") && !routes.contains("[Engage]"));
    assert!(contracts::check_llms_authority_surface(&llms).is_empty());
    let bold = llms.replace(
        &format!("- [Verify]({})", contracts::EVIDENCE_URL),
        &format!("- **Verify** ({})", contracts::EVIDENCE_URL),
    );
    assert_ne!(bold, llms);
    assert_eq!(
        contracts::check_llms_authority_surface(&bold),
        ["llms.txt: tool directory boundary is incomplete"]
    );
    let folded = site_tools::py::casefold(&llms);
    assert!(!folded.contains("firm workflow"));
    assert!(folded.contains("not accepting professional engagements through this site"));
    for path in core::html_files(root()) {
        let rel = core::rel(&path, root());
        if rel == "changelog/index.html" {
            continue;
        }
        let html = site_tools::py::casefold(&site_tools::read(&path).unwrap());
        assert!(!html.contains("/#engage"), "{rel}: Engage URL remains");
        assert!(!html.contains("firm workflow or controlled pilot"), "{rel}");
    }
}

fn web_page(html: &str, rel: &str) -> Json {
    let mut failures = Vec::new();
    let pages: Vec<Json> = core::json_ld_blocks(html, rel, &mut failures)
        .iter()
        .flat_map(|b| {
            core::nodes(b)
                .into_iter()
                .filter(|n| {
                    n.get("@type")
                        .is_some_and(|t| t.py_eq(&Json::str_obj("WebPage")))
                })
                .cloned()
                .collect::<Vec<_>>()
        })
        .collect();
    assert!(failures.is_empty(), "{failures:?}");
    assert_eq!(
        pages.len(),
        1,
        "{rel}: expected one WebPage, found {pages:?}"
    );
    pages[0].clone()
}

fn title(html: &str) -> Option<String> {
    site_tools::pyre::re(r"<title>(.*?)</title>", site_tools::pyre::S)
        .search(html)
        .map(|m| site_tools::py::strip(&m[1]).to_owned())
}

#[test]
fn geo_leftovers_surface() {
    if !rendered() {
        return;
    }
    let homepage_title = "Ryan Duguid: Tools for Australian accountants";
    let coal_title = "Coal LSL levy calculator and section 3B eligible wages";
    let coal_lead = "The coal mining long service leave (Coal LSL) levy is 2.7% of monthly eligible wages. Section 3B has separate base rate, annual salary and casual branches. The base rate branch uses the greater of Formula A and Formula B.";
    let home = read_text(root(), "index.html");
    let tools = read_text(root(), "tools/index.html");
    let coal = read_text(root(), "tools/coal-lsl-levy/index.html");
    let s = Json::str_obj;
    assert_eq!(title(&home).as_deref(), Some(homepage_title));
    assert_ne!(title(&home), title(&tools));
    assert_eq!(
        core::meta(&home, "property", "og:title").as_deref(),
        Some(homepage_title)
    );
    assert_eq!(
        core::meta(&home, "name", "twitter:title").as_deref(),
        Some(homepage_title)
    );
    assert!(
        web_page(&home, "index.html")
            .get("name")
            .unwrap()
            .py_eq(&s(homepage_title))
    );

    let tree = core::parse_structure(&coal);
    let h1s = tree.descendants(Tree::ROOT, Some("h1"), true);
    let leads: Vec<usize> = tree
        .descendants(Tree::ROOT, None, true)
        .into_iter()
        .filter(|e| tree.has_class(*e, "short-answer"))
        .collect();
    assert_eq!(title(&coal).as_deref(), Some(coal_title));
    assert!(h1s.len() == 1 && tree.text(h1s[0]) == "Coal LSL levy calculator");
    assert!(leads.len() == 1 && tree.text(leads[0]) == coal_lead);
    assert_eq!(
        core::meta(&coal, "property", "og:title").as_deref(),
        Some(coal_title)
    );
    assert_eq!(
        core::meta(&coal, "name", "twitter:title").as_deref(),
        Some(coal_title)
    );
    let coal_page = web_page(&coal, "tools/coal-lsl-levy/index.html");
    assert!(coal_page.get("name").unwrap().py_eq(&s(coal_title)));
    assert!(
        coal_page
            .get("dateModified")
            .unwrap()
            .py_eq(&s("2026-11-23"))
    );
    assert!(core::visible_text(&coal).contains("Last reviewed 23 November 2026."));

    let robots = read_text(root(), "robots.txt");
    assert!(robots.contains(
        "# Unnamed agents must not silently redefine this policy; named rows state the intended treatment."
    ));
    let mut groups = core::robots_groups(&robots);
    groups.sort();
    let mut expected: Vec<(String, Vec<String>)> = [
        ("*", "Allow: /"),
        ("Googlebot", "Allow: /"),
        ("Bingbot", "Allow: /"),
        ("OAI-SearchBot", "Allow: /"),
        ("ChatGPT-User", "Allow: /"),
        ("Claude-SearchBot", "Allow: /"),
        ("Claude-User", "Allow: /"),
        ("PerplexityBot", "Allow: /"),
        ("Perplexity-User", "Allow: /"),
        ("Applebot", "Allow: /"),
        ("YouBot", "Allow: /"),
        ("MistralAI-Index", "Allow: /"),
        ("MistralAI-User", "Allow: /"),
        ("DuckAssistBot", "Allow: /"),
        ("meta-webindexer", "Allow: /"),
        ("meta-externalfetcher", "Allow: /"),
        ("Amzn-SearchBot", "Allow: /"),
        ("Amzn-User", "Allow: /"),
        ("Google-GeminiNotebook", "Allow: /"),
        ("Google-Extended", "Allow: /"),
        ("CCBot", "Allow: /"),
        ("Bytespider", "Allow: /"),
        ("GPTBot", "Allow: /"),
        ("ClaudeBot", "Allow: /"),
        ("Applebot-Extended", "Allow: /"),
        ("Amazonbot", "Allow: /"),
        ("cohere-ai", "Allow: /"),
        ("Diffbot", "Allow: /"),
        ("FacebookBot", "Allow: /"),
        ("meta-externalagent", "Allow: /"),
    ]
    .iter()
    .map(|(a, d)| ((*a).to_owned(), vec![(*d).to_owned()]))
    .collect();
    expected.sort();
    assert_eq!(groups, expected);

    // The rates hub keeps editorial review separate from content modification.
    // Both pages' sitemap dates track their content modification dates.
    for (rel, url) in [
        ("rates/index.html", "https://duguid.com.au/rates/"),
        ("evaluate/index.html", "https://duguid.com.au/evaluate/"),
    ] {
        let html = read_text(root(), rel);
        let tree = core::parse_structure(&html);
        let meta: Vec<String> = tree
            .descendants(Tree::ROOT, None, true)
            .into_iter()
            .filter(|e| tree.has_class(*e, "page-meta"))
            .map(|e| tree.text(e))
            .collect();
        let [line] = meta.as_slice() else {
            panic!("{rel}: expected one page-meta line, found {meta:?}");
        };
        let review = line
            .strip_prefix("Last reviewed ")
            .and_then(|d| d.strip_suffix('.'))
            .unwrap_or_else(|| panic!("{rel}: page-meta is {line:?}"));
        let reviewed = site_tools::pytime::strptime_day_month_year(review)
            .unwrap_or_else(|| panic!("{rel}: {review:?} is not a date"))
            .isoformat();
        let page = web_page(&html, rel);
        let modified = page.get("dateModified").and_then(Json::as_str).unwrap();
        assert_eq!(
            site_tools::py::Date::fromisoformat(modified)
                .unwrap_or_else(|| panic!("{rel}: dateModified {modified:?} is not a date"))
                .isoformat(),
            modified,
            "{rel}: dateModified is not canonical"
        );
        if rel == "evaluate/index.html" {
            assert_eq!(
                modified, reviewed,
                "{rel}: dateModified differs from {review}"
            );
        }
        assert_eq!(core::sitemap_lastmods(url, root()).unwrap(), [modified]);
    }
    let tables = core::markdown_section(&read_text(root(), "llms.txt"), "Reference tables");
    for url in [
        "https://duguid.com.au/rates/super-guarantee/super-guarantee-rates.csv",
        "https://duguid.com.au/rates/div7a-benchmark-rate/div7a-benchmark-rates.csv",
        "https://duguid.com.au/rates/cents-per-kilometre/cents-per-kilometre-rates.csv",
        "https://duguid.com.au/rates/maximum-contribution-base/maximum-contribution-base.csv",
        "https://duguid.com.au/rates/car-limit/car-limit.csv",
        "https://duguid.com.au/rates/fbt-rate/fbt-rates.csv",
        "https://duguid.com.au/rates/individual-income-tax/individual-income-tax-rates.csv",
        "https://duguid.com.au/rates/study-loan-repayment/study-loan-repayment-thresholds.csv",
        "https://duguid.com.au/rates/payg-withholding/schedule-1-coefficients.csv",
        "https://duguid.com.au/rates/general-interest-charge/general-interest-charge-rates.csv",
        "https://duguid.com.au/rates/transfer-duty/transfer-duty-rates.csv",
    ] {
        assert_eq!(tables.matches(url).count(), 1, "{url}");
    }
    let levy = "https://duguid.com.au/tools/coal-lsl-levy/";
    assert_eq!(
        core::sitemap_lastmods(levy, root()).unwrap().len(),
        1,
        "{levy}"
    );
}

/// Every agent on the pinned list has a recorded class, and the list cannot drift.
#[test]
fn crawler_classes_cover_the_pinned_list() {
    const LIST: &str = "scripts/ai-robots/robots.json";
    const CLASSES: &str = "scripts/ai-robots/left-to-wildcard.json";
    let repository = repository();
    let site = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(site.path().join("scripts/ai-robots")).unwrap();
    std::fs::copy(repository.join(LIST), site.path().join(LIST)).unwrap();
    let classes = read_text(&repository, CLASSES);
    let check = |text: &str| {
        std::fs::write(site.path().join(CLASSES), text).unwrap();
        contracts::check_crawler_classes(site.path()).unwrap()
    };
    assert_clean("crawler classes", &check(&classes));
    let cases = [
        (
            classes.replace("    \"AI2Bot\",\n", ""),
            "ai2bot is not classified",
        ),
        (
            classes.replace("\"AI2Bot\",", "\"AI2Bot\",\n    \"NoSuchBot\","),
            "NoSuchBot is not on the pinned list",
        ),
        (
            classes.replace("\"AI2Bot\",", "\"AI2Bot\",\n    \"ClaudeBot\","),
            "ClaudeBot is classified twice",
        ),
        (
            classes.replace("\"training\":", "\"blocked\":"),
            "classes are [\"blocked\", \"other\", \"search_unverified\"]",
        ),
    ];
    for (text, message) in cases {
        let found = check(&text);
        assert!(found.iter().any(|f| f.contains(message)), "{found:?}");
    }
    let mut changed = std::fs::read(site.path().join(LIST)).unwrap();
    changed.push(b'\n');
    std::fs::write(site.path().join(LIST), changed).unwrap();
    let found = check(&classes);
    assert!(found[0].contains("not the pinned value"), "{found:?}");
}

/// The site contracts run the class check, so `check_seo` fails on an unclassified agent.
#[test]
fn site_contracts_run_the_crawler_classes() {
    if !rendered() {
        return;
    }
    const CLASSES: &str = "scripts/ai-robots/left-to-wildcard.json";
    let site = copied_site();
    let text = read_text(site.path(), CLASSES);
    let changed = changed_text(&text, "    \"AI2Bot\",\n", "");
    std::fs::write(site.path().join(CLASSES), changed).unwrap();
    let found = contracts::check_site_contracts(&[], site.path()).unwrap();
    assert!(
        found.iter().any(|f| f.contains("ai2bot is not classified")),
        "{found:?}"
    );
}

#[test]
fn indexable_robots_metadata() {
    if !rendered() {
        return;
    }
    let original = read_text(root(), "contact/index.html");
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("contact/index.html");
    std::fs::create_dir(path.parent().unwrap()).unwrap();
    let mut missed = Vec::new();
    for tag in [
        r#"<meta name="robots" content="noindex">"#,
        r#"<META NAME="ROBOTS" CONTENT="NoIndex, Follow">"#,
        "<meta content='none' name='robots' />",
        r#"<meta name="robots" content="index"><meta name="robots" content="noindex">"#,
        r#"<meta name="googlebot" content="noindex">"#,
        r#"<meta name="robots" content="index, follow"><meta name="googlebot" content="noindex">"#,
        "<meta content='none' name='GOOGLEBOT-NEWS' />",
        r#"<META NAME="GOOGLEBOT" CONTENT="NoIndex, Follow">"#,
        r#"<meta name="bingbot" content="noindex">"#,
    ] {
        std::fs::write(
            &path,
            original.replacen("</head>", &format!("{tag}</head>"), 1),
        )
        .unwrap();
        if !page_metadata_failures(directory.path(), "contact/index.html")
            .iter()
            .any(|f| f.contains("indexable page"))
        {
            missed.push(tag);
        }
    }
    assert!(
        missed.is_empty(),
        "indexable pages accepted indexing restrictions: {missed:?}"
    );
    for tag in [
        r#"<meta name="robots" content="index, follow">"#,
        r#"<meta name="robots" content="noimageindex, nosnippet">"#,
        r#"<!-- <meta name="robots" content="noindex"> -->"#,
        r#"<template><meta name="robots" content="noindex"></template>"#,
        r#"<meta name="author" content="none">"#,
    ] {
        std::fs::write(
            &path,
            original.replacen("</head>", &format!("{tag}</head>"), 1),
        )
        .unwrap();
        assert_clean(
            "indexable robots control",
            &page_metadata_failures(directory.path(), "contact/index.html"),
        );
    }
    std::fs::write(
        directory.path().join("404.html"),
        read_text(root(), "404.html"),
    )
    .unwrap();
    assert_clean(
        "deliberately unindexed page",
        &page_metadata_failures(directory.path(), "404.html"),
    );
}

#[test]
fn html_file_discovery() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let mut public: Vec<String> = [
        "index.html",
        "about/index.html",
        "about/nested/page.html",
        "google-directory.html/nested/index.html",
        "catalog.html",
    ]
    .map(String::from)
    .to_vec();
    std::fs::create_dir(root.join("catalog.html")).unwrap();
    for relative in &public[..public.len() - 1] {
        let page = root.join(relative);
        std::fs::create_dir_all(page.parent().unwrap()).unwrap();
        std::fs::write(page, "<main>Review</main>").unwrap();
    }
    for relative in [
        ".hidden.html",
        "google-verification.html",
        "about/google-check.html",
    ] {
        std::fs::write(root.join(relative), "excluded").unwrap();
    }
    for name in core::GENERATED_HTML_DIRECTORIES.iter().chain(&[".hidden"]) {
        for parent in [root.to_path_buf(), root.join("about")] {
            let page = parent.join(name).join("nested/index.html");
            std::fs::create_dir_all(page.parent().unwrap()).unwrap();
            std::fs::write(page, "excluded").unwrap();
        }
    }
    std::fs::write(root.join("uppercase.HTML"), "<main>Review</main>").unwrap();
    // PurePath.match is case-insensitive on Windows only.
    if cfg!(windows) {
        public.push("uppercase.HTML".into());
    }
    let mut entered = Vec::new();
    let found = core::html_files_observed(root, &mut |path| entered.push(path.to_path_buf()));
    for path in entered {
        let relative = path.strip_prefix(root).unwrap();
        assert!(
            !relative.components().any(|c| {
                let part = c.as_os_str().to_string_lossy();
                part.starts_with('.') || core::GENERATED_HTML_DIRECTORIES.contains(&part.as_ref())
            }),
            "HTML discovery entered excluded directory: {relative:?}"
        );
    }
    let mut expected: Vec<PathBuf> = public
        .iter()
        .map(|name| {
            name.split('/')
                .fold(root.to_path_buf(), |p, part| p.join(part))
        })
        .collect();
    site_tools::sort_paths(&mut expected);
    assert_eq!(found, expected);
    assert!(core::html_files(&root.join("missing")).is_empty());
    assert!(core::html_files(&root.join("index.html")).is_empty());
}

#[test]
fn public_contracts_page_and_site_checks() {
    if !rendered() {
        return;
    }
    let home = read_text(root(), "index.html");
    let calculator = read_text(root(), contracts::CALCULATOR_REL);
    let evidence = read_text(root(), contracts::EVIDENCE_REL);
    let module = read_text(root(), contracts::LEVY_PAGE_MODULE);
    let paths = core::html_files(root());
    let indexed = paths
        .iter()
        .filter(|p| !contracts::NOT_INDEXED.contains(&core::rel(p, root()).as_str()))
        .count();
    // The sitemaps list every indexable page, so the count follows them: the site's, and
    // the effective life pages' own.
    let family =
        std::fs::read_to_string(root().join(site_tools::effective_life_pages::SITEMAP_REL))
            .map_or(0, |xml| xml.matches("<loc>").count());
    let listed = core::sitemap_urls(root()).unwrap().len() + family;
    assert_eq!(
        indexed, listed,
        "expected {listed} canonical HTML pages, as the sitemap lists, found {indexed}"
    );
    let workers = std::thread::available_parallelism().map_or(2, |n| n.get().min(8));
    let chunk_size = paths.len().div_ceil(workers);
    let metadata: Vec<String> = std::thread::scope(|scope| {
        let handles: Vec<_> = paths
            .chunks(chunk_size)
            .map(|chunk| {
                scope.spawn(move || {
                    chunk
                        .iter()
                        .flat_map(|p| page_metadata_failures(root(), &core::rel(p, root())))
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        handles
            .into_iter()
            .flat_map(|h| h.join().unwrap())
            .collect()
    });
    assert_clean("complete page metadata", &metadata);

    let mut failures = Vec::new();
    contracts::check_homepage_contract(&home, &mut failures);
    contracts::check_shared_shell(&home, "index.html", &mut failures);
    contracts::check_calculator_contract(&calculator, &mut failures, &module);
    contracts::check_article_pattern(&evidence, contracts::EVIDENCE_REL, &mut failures);
    contracts::check_rate_table_region(
        &read_text(root(), "rates/super-guarantee/index.html"),
        "rates/super-guarantee/index.html",
        &mut failures,
    );
    assert_clean("page contracts", &failures);
    type Check = fn(&Path) -> Result<Vec<String>, String>;
    let checks: [(&str, Check); 8] = [
        ("evidence surface", contracts::check_evidence_page),
        (
            "Xero evaluation summary",
            contracts::check_xero_evaluation_summary,
        ),
        ("authority surface", contracts::check_authority_surface),
        ("evaluation packs", contracts::check_evaluation_packs),
        ("task routes", contracts::check_task_routes),
        (
            "privacy delivery claims",
            contracts::check_privacy_delivery_claims,
        ),
        ("collection hubs", contracts::check_collection_hubs),
        ("social cards", contracts::check_social_cards),
    ];
    for (label, check) in checks {
        assert_clean(label, &check(root()).unwrap());
    }
    expect_failure(
        "homepage headline changed without updating its card",
        &contracts::check_social_cards_for(root(), "An updated homepage headline").unwrap(),
        "site social card must match the homepage headline",
    );
    let robots = read_text(root(), "robots.txt");
    assert_clean("robots policy", &contracts::check_robots_policy(&robots));
    assert_clean(
        "AI-agent review date",
        &contracts::check_mcp_review_dates(&read_text(root(), contracts::MCP_REL)),
    );
    let (sitemap, _) =
        core::check_sitemap(&paths, contracts::SITE, &not_indexed(), root()).unwrap();
    assert_clean("sitemap and machine index coverage", &sitemap);
}

#[test]
fn public_contracts_install_and_adoption_routes() {
    if !rendered() {
        return;
    }
    let site = copied_site();
    for (label, before, after, failure) in [
        (
            "homepage install command duplication",
            "Set up AI tools",
            "claude mcp add aus-accounting -- uvx aus-accounting-mcp",
            "index.html: install commands belong in the integration guide",
        ),
        (
            "homepage setup guide route",
            "href=\"/tools/australian-tax-ai-agents/#install\">Set up AI tools",
            "href=\"/tools/australian-tax-ai-agents/\">Set up AI tools",
            "index.html: authority section #adopt must link to /tools/australian-tax-ai-agents/#install",
        ),
        (
            "homepage version and limits guidance",
            "<p>Use the sample files to check what each tool accepts, refuses and explains before using it in a firm. Check its version and limits in the setup guide before you install it.</p>",
            "",
            "index.html: authority section #adopt must keep its guidance",
        ),
        (
            "homepage review guidance",
            "<p>Read my background and credentials, then check the releases, source reviews and tests behind each tool.</p>",
            "",
            "index.html: authority section #verify must keep its guidance",
        ),
    ] {
        let _saved = SavedFile::capture(site.path(), "index.html");
        replace_file(site.path(), "index.html", before, after);
        expect_failure(
            label,
            &contracts::check_authority_surface(site.path()).unwrap(),
            failure,
        );
    }
    let install_text = core::visible_text(&read_text(root(), contracts::MCP_REL));
    assert!(install_text.contains("Four ways to try it"));
    let once = format!(
        "{}: install commands must appear exactly once inside #install",
        contracts::MCP_REL
    );
    let _saved = SavedFile::capture(site.path(), contracts::MCP_REL);
    replace_file(
        site.path(),
        contracts::MCP_REL,
        "checkout --detach v0.15.0",
        "checkout v0.2.1",
    );
    expect_failure(
        "stable skills release pin",
        &contracts::check_authority_surface(site.path()).unwrap(),
        once.as_str(),
    );
}

#[test]
fn public_contracts_payday_example() {
    if !rendered() {
        return;
    }
    let payday = read_text(root(), "tools/payday-super/index.html");
    assert_clean(
        "payday receipt boundary",
        &contracts::check_payday_receipt_boundary(&payday),
    );
    let provenance = pyjson::loads(&read_text(
        root(),
        "tools/payday-super/example-provenance.json",
    ))
    .unwrap();
    assert_clean(
        "fixed Payday evidence",
        &contracts::check_payday_example(&payday, &provenance),
    );
    let field = |key: &str| provenance.get(key).unwrap().as_str().unwrap().to_owned();
    let fixture_url = field("fixture_url");
    let unpinned = fixture_url.replace(&field("commit"), "main");
    let fingerprint = field("fixture_sha256");
    for (label, before, after) in [
        ("wrong verdict", ">AT_RISK</span>", ">ON_TIME</span>"),
        ("wrong contribution", ">$120.00</span>", ">$121.00</span>"),
        (
            "wrong visible deadline",
            ">17 August 2026</time>",
            ">18 August 2026</time>",
        ),
        (
            "wrong deadline metadata",
            "datetime=\"2026-08-17\"",
            "datetime=\"2026-08-18\"",
        ),
        (
            "wrong fixture fingerprint",
            fingerprint.as_str(),
            &"0".repeat(64),
        ),
        (
            "wrong first-contribution pathway",
            "data-example=\"first_contribution\">no",
            "data-example=\"first_contribution\">yes",
        ),
        (
            "wrong out-of-cycle pathway",
            "data-example=\"out_of_cycle\">no",
            "data-example=\"out_of_cycle\">yes",
        ),
        ("unpinned fixture", fixture_url.as_str(), unpinned.as_str()),
    ] {
        assert!(payday.contains(before), "{label}");
        expect_failure(
            label,
            &contracts::check_payday_example(&payday.replace(before, after), &provenance),
            "fixed Payday example",
        );
    }
    for pathway in ["first_contribution", "out_of_cycle"] {
        let changed = set(&provenance, pathway, Json::Bool(true));
        expect_failure(
            "recorded pathway drift",
            &contracts::check_payday_example(&payday, &changed),
            "fixed Payday example",
        );
        let page = payday.replace(
            &format!("data-example=\"{pathway}\">no"),
            &format!("data-example=\"{pathway}\">yes"),
        );
        assert_clean(
            "matching true pathway representation",
            &contracts::check_payday_example(&page, &changed),
        );
        expect_failure(
            "non-boolean pathway",
            &contracts::check_payday_example(
                &payday,
                &set(&provenance, pathway, Json::str_obj("no")),
            ),
            "fixed Payday example",
        );
    }
    expect_failure(
        "categorical missing-receipt claim",
        &contracts::check_payday_receipt_boundary(
            "<p>Without a fund receipt date, a line can only be \"at risk\".</p>",
        ),
        "must not say a missing receipt can only be at-risk or unknown",
    );
}

#[test]
fn every_software_app_has_two_of_googles_four_properties() {
    // The Rich Results Test gave the calculator pages a critical issue on 15 November 2026:
    // their WebApplication had applicationCategory alone.
    let check = |block: &str| {
        let mut failures = Vec::new();
        core::check_software_apps(
            &pyjson::loads(block).unwrap(),
            "tools/x/index.html",
            &mut failures,
        );
        failures
    };
    assert_clean(
        "category and system",
        &check(
            r#"{"@type": ["WebApplication", "SoftwareSourceCode"], "name": "GST calculator",
                  "applicationCategory": "BusinessApplication", "operatingSystem": "Any"}"#,
        ),
    );
    assert_clean(
        "not an app",
        &check(r#"{"@type": "Dataset", "name": "Rates"}"#),
    );
    assert_eq!(
        check(
            r#"{"@graph": [{"@type": "WebApplication", "name": "GST calculator",
                  "applicationCategory": "BusinessApplication"}]}"#
        ),
        [
            "tools/x/index.html: software app 'GST calculator' has 1 of offers, aggregateRating, \
          applicationCategory and operatingSystem; Google requires 2"
        ]
    );
}

/// Datasets checked with `core::check_datasets` as `rates/index.html`.
fn dataset_failures(value: &Json) -> Vec<String> {
    let mut failures = Vec::new();
    core::check_datasets(value, "rates/index.html", &mut failures);
    failures
}

/// A DataCatalog holding `entry` as its `dataset`.
fn catalogue(entry: Json) -> Json {
    Json::Object(vec![
        ("@type".to_owned(), Json::str_obj("DataCatalog")),
        ("dataset".to_owned(), entry),
    ])
}

#[test]
fn every_catalogue_entry_google_reads_has_a_name_and_description() {
    // Search Console counted the rates catalogue's bare `{"@id": ...}` entries as 7 invalid
    // Datasets, 'Missing field name' and 'Missing field description' (first detected
    // 7 November 2026). The rate pages name their catalogue with `includedInDataCatalog`.
    let rel = "rates/index.html";
    let source = read_text(&repository(), rel);
    let check = |html: &str, failures: &mut Vec<String>| {
        for block in core::json_ld_blocks(html, rel, failures) {
            core::check_datasets(&block, rel, failures);
        }
    };
    let mut failures = Vec::new();
    check(&source, &mut failures);
    assert_clean("rates catalogue", &failures);
    contract_mutation(
        "bare catalogue entry",
        &source,
        r#""@type": "DataCatalog","#,
        r#""@type": "DataCatalog", "dataset": [{ "@id": "https://duguid.com.au/rates/car-limit/#dataset" }],"#,
        check,
        "rates/index.html: DataCatalog dataset entry 1 has no name",
    );
    // A single catalogue entry, not in an array, is read the same way.
    let failures = dataset_failures(&catalogue(Json::Object(vec![(
        "name".to_owned(),
        Json::str_obj(""),
    )])));
    expect_failure(
        "single entry name",
        &failures,
        "DataCatalog dataset entry 1 has no name",
    );
    expect_failure(
        "single entry description",
        &failures,
        "DataCatalog dataset entry 1 description has 0 characters",
    );
    // A typed entry is checked once, as the Dataset it is.
    let failures = dataset_failures(&catalogue(Json::Array(vec![Json::Object(vec![
        ("@type".to_owned(), Json::str_obj("Dataset")),
        ("description".to_owned(), Json::Str("d".repeat(60))),
    ])])));
    assert_eq!(
        failures,
        ["rates/index.html: Dataset '' has no name"],
        "typed catalogue entry without a name"
    );
}

#[test]
fn every_dataset_has_a_name_and_a_50_to_5000_character_description() {
    let dataset = |name: &str, description: String| {
        Json::Object(vec![
            ("@type".to_owned(), Json::str_obj("Dataset")),
            ("name".to_owned(), Json::str_obj(name)),
            ("description".to_owned(), Json::Str(description)),
        ])
    };
    assert_clean(
        "a 50-character description",
        &dataset_failures(&dataset("Rates", "d".repeat(50))),
    );
    expect_failure(
        "short Dataset description",
        &dataset_failures(&dataset("Rates", "Too short.".to_owned())),
        "rates/index.html: Dataset 'Rates' description has 10 characters; Google asks for 50 to 5,000",
    );
    expect_failure(
        "long Dataset description",
        &dataset_failures(&dataset("Rates", "d".repeat(5001))),
        "Dataset 'Rates' description has 5001 characters",
    );
    expect_failure(
        "unnamed Dataset",
        &dataset_failures(&dataset("", "d".repeat(60))),
        "rates/index.html: Dataset '' has no name",
    );
}

#[test]
fn indexable_page_licences_point_to_the_scoped_statement() {
    if !rendered() {
        return;
    }
    let root = root();
    let privacy = read_text(root, "privacy/index.html");
    assert_eq!(privacy.matches(r#"id="licences""#).count(), 1);
    assert!(
        privacy.contains(r#"rel="license" href="https://creativecommons.org/licenses/by/4.0/""#)
    );

    let mut failures = Vec::new();
    for url in core::sitemap_urls(root).unwrap() {
        let relative = url.strip_prefix(contracts::SITE).unwrap();
        let page = format!("{}index.html", relative.trim_start_matches('/'));
        let blocks = core::json_ld_blocks(&read_text(root, &page), &page, &mut failures);
        let kinds = ["WebPage", "TechArticle", "ProfilePage", "ContactPage"];
        let mut page_nodes = blocks
            .iter()
            .flat_map(core::nodes)
            .filter(|node| kinds.iter().any(|kind| core::has_type(node, kind)))
            .peekable();
        assert!(page_nodes.peek().is_some(), "{page}: no page node");
        for node in page_nodes {
            assert_eq!(
                node.get("license").and_then(Json::as_str),
                Some("https://duguid.com.au/privacy/#licences"),
                "{page}: {:?}",
                node.get("@id")
            );
        }
    }
    assert_clean("JSON-LD licence pages", &failures);
}

#[test]
fn tool_headers_link_the_named_licence_for_the_documented_version() {
    if !rendered() {
        return;
    }
    let tools: serde_json::Value =
        serde_json::from_str(include_str!("../../_data/tools.json")).unwrap();
    let releases: serde_json::Value =
        serde_json::from_str(include_str!("../../_data/tool_releases.json")).unwrap();
    for (slug, tool) in tools.as_object().unwrap() {
        let version = releases[slug]["version"].as_str().unwrap();
        let name = tool["licences"][version]
            .as_str()
            .unwrap_or_else(|| panic!("{slug}: missing licence name for {version}"));
        let rel = format!("tools/{slug}/index.html");
        let html = read_text(root(), &rel);
        let mut errors = Vec::new();
        let blocks = core::json_ld_blocks(&html, &rel, &mut errors);
        assert_clean(&rel, &errors);
        let app = blocks
            .iter()
            .flat_map(core::nodes)
            .find(|node| core::has_type(node, "SoftwareApplication"))
            .unwrap();
        let url = app.get("license").and_then(Json::as_str).unwrap();
        let reference = releases[slug]["tag"].as_str().unwrap_or(version);
        assert!(
            url.contains(&format!("/blob/{reference}/")),
            "{slug}: {url}"
        );
        let header = html
            .split("</header>")
            .find(|part| part.contains("class=\"page-meta\""))
            .unwrap();
        assert!(
            header.contains(&format!(r#"<a href="{url}">{name}</a>"#)),
            "{slug}: {version}"
        );
    }
}

#[test]
fn rate_datasets_identify_licence_and_creator() {
    // The rate pages take their JSON-LD from `_layouts/rate.html`, so read them rendered.
    if !rendered() {
        return;
    }
    let source = root();
    let mut failures = Vec::new();
    let about = core::json_ld_blocks(
        &read_text(source, "about/index.html"),
        "about/index.html",
        &mut failures,
    );
    let canonical = about
        .iter()
        .flat_map(core::nodes)
        .find(|node| core::has_type(node, "Person"))
        .expect("canonical Person");
    for rel in contracts::RATE_PAGES {
        let blocks = core::json_ld_blocks(&read_text(source, rel), rel, &mut failures);
        let datasets: Vec<&Json> = blocks
            .iter()
            .flat_map(core::nodes)
            .filter(|node| core::has_type(node, "Dataset"))
            .collect();
        assert_eq!(datasets.len(), 1, "{rel}: Dataset count");
        let dataset = datasets[0];
        assert_eq!(
            dataset.get("license").and_then(Json::as_str),
            Some("https://duguid.com.au/LICENSE-DATA-AND-ARTWORK"),
            "{rel}: Dataset licence"
        );
        let creator = dataset.get("creator").expect("Dataset creator");
        assert_eq!(
            creator.get("@type").and_then(Json::as_str),
            Some("Person"),
            "{rel}: Dataset creator must identify a Person on this page"
        );
        assert_clean(
            &format!("{rel}: Dataset creator"),
            &contracts::check_person_stub(rel, creator, canonical),
        );
        expect_failure(
            "Dataset creator identity drift",
            &contracts::check_person_stub(
                rel,
                &set(creator, "name", Json::str_obj("R. Duguid")),
                canonical,
            ),
            "stub name differs from the canonical Person",
        );
    }
    // The depreciation rates page's Dataset names its creator with the same stub.
    let rel = contracts::DEPRECIATION_REL;
    let blocks = core::json_ld_blocks(&read_text(source, rel), rel, &mut failures);
    let dataset = blocks
        .iter()
        .flat_map(core::nodes)
        .find(|node| core::has_type(node, "Dataset"))
        .expect("depreciation Dataset");
    let page = blocks
        .iter()
        .flat_map(core::nodes)
        .find(|node| core::has_type(node, "WebPage"))
        .expect("depreciation WebPage");
    assert_eq!(
        page.get("license").and_then(Json::as_str),
        Some("https://duguid.com.au/privacy/#licences")
    );
    assert_eq!(
        dataset.get("license"),
        Some(&Json::Array(vec![
            Json::str_obj("https://creativecommons.org/licenses/by/4.0/"),
            Json::str_obj("https://duguid.com.au/LICENSE-DATA-AND-ARTWORK"),
        ]))
    );
    let creator = dataset
        .get("creator")
        .expect("depreciation Dataset creator");
    assert_clean(
        &format!("{rel}: Dataset creator"),
        &contracts::check_person_stub(rel, creator, canonical),
    );
    assert_clean("Dataset JSON-LD", &failures);
}

#[test]
fn public_contracts_person_graph() {
    if !rendered() {
        return;
    }
    let about = read_text(root(), "about/index.html");
    let mut parse_failures = Vec::new();
    let people = |html: &str, rel: &str, failures: &mut Vec<String>| -> Vec<Json> {
        core::json_ld_blocks(html, rel, failures)
            .iter()
            .flat_map(|b| {
                core::nodes(b)
                    .into_iter()
                    .filter(|n| core::has_type(n, "Person"))
                    .cloned()
                    .collect::<Vec<_>>()
            })
            .collect()
    };
    let canonical = people(&about, "about/index.html", &mut parse_failures);
    assert_clean("About JSON-LD", &parse_failures);
    assert_eq!(canonical.len(), 1);
    let canonical = &canonical[0];
    assert_clean(
        "canonical Person",
        &contracts::check_canonical_person(canonical),
    );
    let Some(Json::Array(same_as)) = canonical.get("sameAs") else {
        panic!("sameAs")
    };
    let reversed = set(
        canonical,
        "sameAs",
        Json::Array(same_as.iter().rev().cloned().collect()),
    );
    expect_failure(
        "canonical identity order",
        &contracts::check_canonical_person(&reversed),
        "Person sameAs must contain only",
    );
    let homepage = people(
        &read_text(root(), "index.html"),
        "index.html",
        &mut parse_failures,
    );
    assert_eq!(homepage.len(), 1);
    let stub = &homepage[0];
    assert_clean(
        "homepage Person stub",
        &contracts::check_person_stub("index.html", stub, canonical),
    );
    expect_failure(
        "homepage Person stub drift",
        &contracts::check_person_stub(
            "index.html",
            &set(stub, "name", Json::str_obj("R. Duguid")),
            canonical,
        ),
        "stub name differs from the canonical Person",
    );
    expect_failure(
        "Person stub outside the homepage",
        &contracts::check_person_stub("tools/index.html", stub, canonical),
        "must not define a Person node",
    );
    let extra_type = set(
        stub,
        "@type",
        Json::Array(vec![Json::str_obj("Person"), Json::str_obj("Organization")]),
    );
    expect_failure(
        "homepage Person stub extra type",
        &contracts::check_person_stub("index.html", &extra_type, canonical),
        "stub @type differs from the canonical Person",
    );
    expect_failure(
        "homepage Person stub unknown null field",
        &contracts::check_person_stub("index.html", &set(stub, "bogus", Json::Null), canonical),
        "stub must carry exactly",
    );
    let graph = vec![
        ("about/index.html".to_owned(), canonical.clone()),
        ("index.html".to_owned(), stub.clone()),
    ];
    assert_clean(
        "Person stub cardinality",
        &contracts::check_person_stubs(&graph, canonical),
    );
    let mut duplicated = graph.clone();
    duplicated.push(("index.html".to_owned(), stub.clone()));
    expect_failure(
        "duplicate homepage Person stubs",
        &contracts::check_person_stubs(&duplicated, canonical),
        "exactly one Person stub",
    );
    expect_failure(
        "missing homepage Person stub",
        &contracts::check_person_stubs(&graph[..1], canonical),
        "exactly one Person stub",
    );
    let evidence = read_text(root(), contracts::EVIDENCE_REL);
    contract_mutation(
        "About opening",
        &about,
        contracts::ABOUT_OPENING,
        "I build software.",
        |html, found| contracts::check_approved_page_opening(html, "about/index.html", found),
        "about/index.html: page opening must be",
    );
    contract_mutation(
        "Evidence opening",
        &evidence,
        contracts::EVIDENCE_OPENING,
        "This register links claims.",
        |html, found| contracts::check_approved_page_opening(html, contracts::EVIDENCE_REL, found),
        "evidence/index.html: page opening must be",
    );
}

#[test]
fn public_contracts_routes_privacy_and_evaluations() {
    if !rendered() {
        return;
    }
    type Checker = fn(&Path) -> Result<Vec<String>, String>;
    for (label, rel, old, new, checker, expected) in [
        (
            "tools task route destination",
            "tools/index.html",
            "<a href=\"/tools/workpaper-review-gate/\"><strong>Check a BAS pack before manager review</strong>",
            "<a href=\"/evaluate/#example-routes\"><strong>Check a BAS pack before manager review</strong>",
            contracts::check_task_routes as Checker,
            "tools/index.html: task routes are",
        ),
        (
            "machine route destination",
            "llms.txt",
            "- [Calculate a Coal LSL levy](https://duguid.com.au/tools/coal-lsl-levy/):",
            "- [Calculate a Coal LSL levy](https://duguid.com.au/tools/):",
            contracts::check_task_routes as Checker,
            "must route 'Calculate a Coal LSL levy'",
        ),
        (
            "provider no-reporting assurance",
            "privacy/index.html",
            "Email Address Obfuscation is disabled so email links work without scripts.",
            "Neither addition reports anything to the site owner.",
            contracts::check_privacy_delivery_claims as Checker,
            "unsupported delivery claim",
        ),
        (
            "Xero evaluation limit",
            "evaluate/xero-trial-balance-integrity/index.html",
            "Balance does not prove completeness, classification or approval.",
            "Balance does not prove every accounting conclusion.",
            contracts::check_xero_evaluation_summary as Checker,
            "evaluate/xero-trial-balance-integrity/index.html: evaluation summary is incomplete",
        ),
        (
            "whitespace-prefixed consultancy email",
            "contact/index.html",
            "mailto:ryan@duguid.com.au?subject=Website%20or%20tool%20feedback",
            "\n mailto:consult@example.com",
            contracts::check_authority_surface as Checker,
            "contact/index.html: non-practice boundary is incomplete",
        ),
        (
            "evidence canonical",
            "evidence/index.html",
            "<link rel=\"canonical\" href=\"https://duguid.com.au/evidence/\" />",
            "<link rel=\"canonical\" href=\"https://duguid.com.au/evidence-copy/\" />",
            contracts::check_evidence_page as Checker,
            "evidence/index.html: canonical is",
        ),
        (
            "authority route",
            "index.html",
            "id=\"verify\"",
            "id=\"missing-verify\"",
            contracts::check_authority_surface as Checker,
            "index.html: missing visible authority section #verify",
        ),
        (
            "evaluation section order",
            "evaluate/manager-review-gate/index.html",
            "id=\"versions\"",
            "id=\"releases\"",
            contracts::check_evaluation_packs as Checker,
            "evaluation section order must be",
        ),
    ] {
        let site = copied_site();
        replace_file(site.path(), rel, old, new);
        expect_failure(label, &checker(site.path()).unwrap(), expected);
    }
    let robots = read_text(root(), "robots.txt");
    expect_failure(
        "named crawler blocked",
        &contracts::check_robots_policy(&changed_text(
            &robots,
            "User-agent: Amazonbot\nAllow: /",
            "User-agent: Amazonbot\nDisallow: /",
        )),
        "robots.txt: Amazonbot must have exactly",
    );
}

#[test]
fn homepage_first_route_lists_the_task_routes() {
    // The hero opens the cash case; the first reader route lists the rest,
    // so the homepage ItemList and llms.txt describe routes a reader can see.
    let (_, first) = contracts::HOMEPAGE_ROUTES[0];
    let tasks: Vec<&str> = contracts::TASK_ROUTE_ENTRIES[1..]
        .iter()
        .map(|(_, url)| *url)
        .collect();
    assert!(
        tasks.iter().all(|url| first.contains(url)),
        "first homepage route {first:?} must include every task route {tasks:?}"
    );
}

#[test]
fn public_contracts_homepage_and_metadata_mutations() {
    if !rendered() {
        return;
    }
    let home = read_text(root(), "index.html");
    for (label, old, new, expected) in [
        (
            "homepage title",
            "<title>Ryan Duguid: Tools for Australian accountants</title>",
            "<title>Wrong homepage title</title>",
            "index.html: homepage title is",
        ),
        (
            "homepage description",
            contracts::HOMEPAGE_DESCRIPTION,
            "Wrong homepage description",
            "index.html: homepage description is",
        ),
        (
            "homepage heading",
            contracts::HOMEPAGE_HEADING_MARKUP,
            "<h1 id=\"home-title\">Controls for accounting work.</h1>",
            "index.html: homepage H1 must be",
        ),
        (
            "homepage primary action",
            "Browse all tools",
            "Browse every tool",
            "index.html: homepage actions are",
        ),
        (
            "homepage reader route destination",
            "href=\"/tools/accounting-questions/\">100 accounting questions",
            "href=\"/tools/missing-accounting-questions/\">100 accounting questions",
            "index.html: reader routes are",
        ),
        (
            "homepage Adopt anchor",
            "id=\"adopt\"",
            "id=\"adopt-copy\"",
            "index.html: expected exactly one valid #adopt anchor",
        ),
        (
            "homepage route order",
            "<div id=\"verify\" class=\"home-tool-preview__entry\">",
            "<div class=\"home-tool-preview__entry\">",
            "index.html: content order must be the reader routes, then Adopt",
        ),
    ] {
        contract_mutation(
            label,
            &home,
            old,
            new,
            contracts::check_homepage_contract,
            expected,
        );
    }
    let description = format!(
        "<meta property=\"og:description\" content=\"{}\" />",
        contracts::HOMEPAGE_DESCRIPTION
    );
    let [site_card, tools_card] = ["site", "tools"].map(|id| {
        format!(
            "https://duguid.com.au/assets/{}",
            contracts::social_card(id, "output")
        )
    });
    for (label, old, new, expected) in [
        (
            "Open Graph field",
            "  <meta property=\"og:image:height\" content=\"630\" />\n",
            "",
            "expected exactly one non-empty og:image:height",
        ),
        (
            "Twitter field",
            "  <meta name=\"twitter:image:alt\" content=\"OLED register card: Tools for Australian accountants\" />\n",
            "",
            "expected exactly one non-empty twitter:image:alt",
        ),
        (
            "canonical and Open Graph URL",
            "<meta property=\"og:url\" content=\"https://duguid.com.au/\" />",
            "<meta property=\"og:url\" content=\"https://duguid.com.au/copy/\" />",
            "og:url is 'https://duguid.com.au/copy/'",
        ),
        (
            "social-card context",
            &format!("<meta property=\"og:image\" content=\"{site_card}\" />"),
            &format!("<meta property=\"og:image\" content=\"{tools_card}\" />"),
            &format!("og:image is '{tools_card}'"),
        ),
        (
            "referrer policy",
            "  <meta name=\"referrer\" content=\"strict-origin-when-cross-origin\" />\n",
            "",
            "referrer policy is []",
        ),
        (
            "Open Graph description mirror",
            description.as_str(),
            "<meta property=\"og:description\" content=\"Different share description.\" />",
            "og:description is 'Different share description.'",
        ),
        (
            "Twitter title mirror",
            "<meta name=\"twitter:title\" content=\"Ryan Duguid: Tools for Australian accountants\" />",
            "<meta name=\"twitter:title\" content=\"Different share title\" />",
            "twitter:title is 'Different share title'",
        ),
    ] {
        contract_mutation(
            label,
            &home,
            old,
            new,
            |html, found| check_metadata_text(html, "index.html", found),
            expected,
        );
    }
    let payday = read_text(root(), "tools/payday-super/index.html");
    let long = "Current release payday-super-checker v0.2.3. Inspect a fictional $120 contribution, its AT_RISK result and fund receipt evidence. Review aid.";
    let short = "Check Payday Super timing from payroll exports and estimate the SG charge for review, with fund receipt status visible.";
    assert_eq!(payday.matches(long).count(), 3);
    let directory = tempfile::tempdir().unwrap();
    let rel = "tools/payday-super/index.html";
    let path = directory.path().join(rel);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, payday.replace(long, short)).unwrap();
    expect_failure(
        "tight description range",
        &page_metadata_failures(directory.path(), rel),
        "outside required 120 to 155",
    );
    contract_mutation(
        "shared skip link",
        &home,
        "class=\"skip-link\" href=\"#main\"",
        "class=\"skip-link\" href=\"#content\"",
        |html, found| contracts::check_shared_shell(html, "index.html", found),
        "expected exactly one .skip-link targeting #main",
    );
    contract_mutation(
        "questions dropped from primary navigation",
        &home,
        "href=\"/tools/accounting-questions/\">Questions</a>",
        "href=\"/tools/accounting-questions-old/\">Questions</a>",
        |html, found| contracts::check_shared_shell(html, "index.html", found),
        "index.html: primary navigation is",
    );
}

#[test]
fn public_contracts_calculator_mutations() {
    if !rendered() {
        return;
    }
    let calculator = read_text(root(), contracts::CALCULATOR_REL);
    let module = read_text(root(), contracts::LEVY_PAGE_MODULE);
    let check = |html: &str, found: &mut Vec<String>| {
        contracts::check_calculator_contract(html, found, &module)
    };
    for (label, old, new, expected) in [
        (
            "calculator blank policy",
            contracts::CALCULATOR_COMMON_HELP,
            "Blank monetary amounts are accepted.",
            "form must contain one exact blank-as-zero note",
        ),
        (
            "calculator monetary help",
            "aria-describedby=\"money-blank-help baseRate-help\"",
            "aria-describedby=\"baseRate-help\"",
            "#baseRate aria-describedby must retain common and field-specific help",
        ),
        (
            "calculator reporting month required",
            "id=\"reportingMonth\" name=\"reportingMonth\" required",
            "id=\"reportingMonth\" name=\"reportingMonth\"",
            "#reportingMonth must have required",
        ),
        (
            "calculator print action",
            ">Print working</button>",
            ">Print result</button>",
            "result actions are",
        ),
        (
            "calculator privacy warning",
            contracts::CALCULATOR_PRIVACY_WARNING,
            "Enter an employee name or identifier.",
            "missing visible direct-identifier warning",
        ),
        (
            "calculator CSV action",
            ">Download CSV</button>",
            ">Export CSV</button>",
            "missing visible CSV action",
        ),
        (
            "calculator field name",
            "id=\"sacrificed\" name=\"sacrificed\"",
            "id=\"sacrificed\" name=\"sacrificed-broken\"",
            "#sacrificed name must be 'sacrificed'",
        ),
        (
            "calculator branch values",
            "name=\"branch\" value=\"baseRate\"",
            "name=\"branch\" value=\"wrong\"",
            "branch radio contract changed",
        ),
        (
            "calculator result status",
            "id=\"result\" role=\"status\"",
            "id=\"result\" role=\"region\"",
            "#result must be a polite status region",
        ),
        (
            "calculator wiring inlined",
            contracts::LEVY_PAGE_SCRIPT,
            "<script type=\"module\">import '/assets/levy-page.mjs';</script>",
            "must load the calculator wiring from",
        ),
    ] {
        contract_mutation(label, &calculator, old, new, check, expected);
    }
    let mut failures = Vec::new();
    contracts::check_formula_b_answer(
        &calculator
            .replace("allowances other than expense reimbursements", "allowances")
            .replace(
                "An amount that reimburses an expense is excluded by section 3B(1)(b)(iii). ",
                "",
            ),
        &mut failures,
    );
    expect_failure(
        "formula B exclusion removed from both copies",
        &failures,
        "Formula B answer omits the expense-reimbursement exclusion",
    );
    contract_mutation(
        "formula B structured answer is not a string",
        &calculator,
        "\"text\": \"For a non-casual",
        "\"text\": 42, \"ignored\": \"For a non-casual",
        contracts::check_formula_b_answer,
        "needs acceptedAnswer.text as a string",
    );
    contract_mutation(
        "formula B copies disagree",
        &calculator,
        "$500 of allowances that are not expense reimbursements, Formula B is 75% of $9,500, which is $7,125.00.",
        "$500 of eligible allowances, Formula B is 75% of $9,500, which is $7,125.00.",
        contracts::check_formula_b_answer,
        "structured Formula B answer differs from the visible one",
    );
    for (label, old, new, expected) in [
        (
            "calculator zero explanation",
            contracts::CALCULATOR_BLANK_RESULT_EXPLANATION,
            "Blank values were zero.",
            "zero result needs the blank-as-zero explanation",
        ),
        (
            "calculator engine import",
            "from '/assets/levy.mjs'",
            "from '/assets/levy-copy.mjs'",
            "protected levy engine import changed",
        ),
    ] {
        let mut failures = Vec::new();
        contracts::check_calculator_contract(
            &calculator,
            &mut failures,
            &changed_text(&module, old, new),
        );
        expect_failure(label, &failures, expected);
    }
}

/// Calculators and question topics sit under their hub; the hubs sit under Tools.
#[test]
fn nested_collection_breadcrumbs_name_their_hub() {
    let names = |rel: &str| -> Vec<String> {
        contracts::collection_breadcrumb_shape(rel, "Leaf", "")
            .unwrap()
            .into_iter()
            .map(|(name, _, _)| name)
            .collect()
    };
    assert_eq!(
        names("tools/business-calculators/margin/index.html"),
        ["Home", "Tools", "Business calculators", "Leaf"]
    );
    assert_eq!(
        names("tools/individual-tax/income-tax/index.html"),
        ["Home", "Tools", "Individual tax calculators", "Leaf"]
    );
    assert!(contracts::collection_breadcrumb_shape(contracts::EMBED_REL, "Leaf", "").is_none());
    assert_eq!(
        names("tools/depreciation-rates/compare/forklifts/index.html"),
        [
            "Home",
            "Tools",
            "Depreciation rates",
            "Effective lives by asset name",
            "Leaf"
        ]
    );
    assert_eq!(
        names("tools/accounting-questions/gst-bas/index.html"),
        ["Home", "Tools", "Accounting questions", "Leaf"]
    );
    for hub in [
        "tools/business-calculators/index.html",
        "tools/individual-tax/index.html",
        "tools/accounting-questions/index.html",
        "tools/xero-trial-balance/index.html",
    ] {
        assert_eq!(names(hub), ["Home", "Tools", "Leaf"], "{hub}");
    }
}

#[test]
fn public_contracts_structure_and_assets() {
    if !rendered() {
        return;
    }
    let evidence = read_text(root(), contracts::EVIDENCE_REL);
    contract_mutation(
        "article contents navigator",
        &evidence,
        "aria-label=\"On this page\"",
        "aria-label=\"Contents\"",
        |html, found| contracts::check_article_pattern(html, contracts::EVIDENCE_REL, found),
        "expected exactly one On this page navigation",
    );
    let xero = read_text(root(), "tools/xero-trial-balance/index.html");
    contract_mutation(
        "tool review date outside header",
        &xero,
        "<p class=\"page-meta\">Current release ",
        "<p class=\"moved-page-meta\">Current release ",
        |html, found| {
            contracts::check_header_review_date(html, "tools/xero-trial-balance/index.html", found)
        },
        "Published/Last reviewed line must be in the page header",
    );
    let xero_breadcrumb = |root: &Path| -> Result<Vec<String>, String> {
        let mut found = Vec::new();
        contracts::check_collection_breadcrumb(
            &read_text(root, "tools/xero-trial-balance/index.html"),
            "tools/xero-trial-balance/index.html",
            root,
            &mut found,
        );
        Ok(found)
    };
    let site = copied_site();
    std::fs::remove_file(site.path().join("tools/index.html")).unwrap();
    expect_failure(
        "missing Tools hub",
        &contracts::check_collection_hubs(site.path()).unwrap(),
        "tools/index.html: missing collection hub",
    );
    let site = copied_site();
    replace_file(
        site.path(),
        "tools/xero-trial-balance/index.html",
        "<li><a href=\"/tools/\">Tools</a></li>",
        "<li><a href=\"/\">Tools</a></li>",
    );
    expect_failure(
        "tool breadcrumb parent",
        &xero_breadcrumb(site.path()).unwrap(),
        "breadcrumb 'Tools' points to '/', expected '/tools/'",
    );
    let site = copied_site();
    replace_file(
        site.path(),
        "tools/index.html",
        "\"numberOfItems\": 12",
        "\"numberOfItems\": 9",
    );
    expect_failure(
        "hub ItemList count",
        &contracts::check_collection_hubs(site.path()).unwrap(),
        "tools/index.html: ItemList count does not match visible entries",
    );

    let card = &format!("assets/{}", contracts::social_card("site", "output"));
    let site = copied_site();
    let path = site.path().join(card);
    let mut bytes = std::fs::read(&path).unwrap();
    bytes[16..20].copy_from_slice(&1199u32.to_be_bytes());
    std::fs::write(&path, &bytes).unwrap();
    expect_failure(
        "social card dimensions",
        &contracts::check_social_cards(site.path()).unwrap(),
        &format!("{card}: social card dimensions changed"),
    );
    let site = copied_site();
    let path = site.path().join(card);
    let mut bytes = std::fs::read(&path).unwrap();
    bytes.resize(contracts::SOCIAL_CARD_MAX_BYTES, 0);
    std::fs::write(&path, &bytes).unwrap();
    expect_failure(
        "social card byte budget",
        &contracts::check_social_cards(site.path()).unwrap(),
        &format!("{card}: social card must be under 50,000 bytes"),
    );
    let site = copied_site();
    replace_file(
        site.path(),
        "_data/social_cards.json",
        "Australian accountants",
        "Australia accountants",
    );
    expect_failure(
        "social card context copy",
        &contracts::check_social_cards(site.path()).unwrap(),
        "social-card data differs from the copy site-tools was built with",
    );
    let site = copied_site();
    let digest = site_tools::sha256(std::fs::read(site.path().join(card)).unwrap());
    replace_file(site.path(), "README.md", &digest, &"0".repeat(64));
    expect_failure(
        "social card checksum",
        &contracts::check_social_cards(site.path()).unwrap(),
        &format!("README.md: stale checksum for {card}"),
    );
}

#[test]
fn sitemap_uses_document_dates_instead_of_software_release_dates() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let site = contracts::SITE;
    let page = root.join("index.html");
    std::fs::write(
        &page,
        r#"<script type="application/ld+json">{"@graph":[
          {"@type":"WebPage","dateModified":"2026-10-21"},
          {"@type":"TechArticle","dateModified":"2026-10-21"},
          {"@type":["SoftwareApplication","SoftwareSourceCode"],"dateModified":"2026-10-20"},
          {"@type":"Dataset","dateModified":"2026-09-22"}
        ]}</script>"#,
    )
    .unwrap();
    let sitemap =
        format!("<urlset><url><loc>{site}/</loc><lastmod>2026-10-21</lastmod></url></urlset>");
    std::fs::write(root.join("sitemap.xml"), &sitemap).unwrap();
    std::fs::write(root.join("llms.txt"), format!("{site}/ {site}/llms.txt")).unwrap();
    std::fs::write(
        root.join("robots.txt"),
        format!("Sitemap: {site}/sitemap.xml"),
    )
    .unwrap();
    let (failures, _) =
        core::check_sitemap(std::slice::from_ref(&page), site, &HashSet::new(), root).unwrap();
    assert_clean("document date after software release", &failures);
    std::fs::write(
        root.join("sitemap.xml"),
        sitemap.replace("2026-10-21", "2026-10-20"),
    )
    .unwrap();
    let (failures, _) = core::check_sitemap(&[page], site, &HashSet::new(), root).unwrap();
    expect_failure(
        "release date used for sitemap",
        &failures,
        "does not match its dateModified",
    );
}

#[test]
fn public_contracts_sitemap() {
    if !rendered() {
        return;
    }
    let site = copied_site();
    replace_file(
        site.path(),
        "sitemap.xml",
        "</urlset>",
        "  <url><loc>https://duguid.com.au/llms.txt</loc></url>\n</urlset>",
    );
    let (failures, _) = core::check_sitemap(
        &core::html_files(site.path()),
        contracts::SITE,
        &not_indexed(),
        site.path(),
    )
    .unwrap();
    expect_failure(
        "machine index in XML sitemap",
        &failures,
        "sitemap.xml: lists https://duguid.com.au/llms.txt",
    );
    let site = copied_site();
    let url = format!("{}/tools/monthly-close-controls/", contracts::SITE);
    let lastmods = core::sitemap_lastmods(&url, site.path()).unwrap();
    assert_eq!(lastmods.len(), 1);
    replace_file(
        site.path(),
        "sitemap.xml",
        &format!("<loc>{url}</loc>\n    <lastmod>{}</lastmod>", lastmods[0]),
        &format!("<loc>{url}</loc>\n    <lastmod>2000-01-01</lastmod>"),
    );
    let (failures, _) = core::check_sitemap(
        &core::html_files(site.path()),
        contracts::SITE,
        &not_indexed(),
        site.path(),
    )
    .unwrap();
    expect_failure(
        "sitemap lastmod drift",
        &failures,
        &format!("sitemap.xml: {url} lastmod ['2000-01-01'] does not match its dateModified"),
    );

    // An unrendered Jekyll page has no structured data until its layout runs.
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let site = contracts::SITE;
    let stub = root.join("stub").join("index.html");
    let page = root.join("page").join("index.html");
    std::fs::create_dir(stub.parent().unwrap()).unwrap();
    std::fs::create_dir(page.parent().unwrap()).unwrap();
    std::fs::write(&stub, "---\nlayout: calculator\n---\n").unwrap();
    std::fs::write(
        &page,
        "<script type=\"application/ld+json\">{\"@context\": \"https://schema.org\", \"dateModified\": \"2026-09-25\"}</script>",
    )
    .unwrap();
    std::fs::write(
        root.join("sitemap.xml"),
        format!(
            "<urlset><url><loc>{site}/stub/</loc>\n    <lastmod>2026-09-01</lastmod></url><url><loc>{site}/page/</loc>\n    <lastmod>2026-09-12</lastmod></url></urlset>"
        ),
    )
    .unwrap();
    std::fs::write(
        root.join("llms.txt"),
        format!("{site}/stub/ {site}/page/ {site}/llms.txt"),
    )
    .unwrap();
    std::fs::write(
        root.join("robots.txt"),
        format!("Sitemap: {site}/sitemap.xml"),
    )
    .unwrap();
    let (failures, _) = core::check_sitemap(&[stub, page], site, &HashSet::new(), root).unwrap();
    assert_eq!(
        failures,
        [format!(
            "sitemap.xml: {site}/page/ lastmod ['2026-09-12'] does not match its dateModified ['2026-09-25']"
        )]
    );
}

#[test]
fn current_component_metadata() {
    if !rendered() {
        return;
    }
    let mut failures = Vec::new();
    let blocks = core::json_ld_blocks(
        &read_text(root(), "index.html"),
        "index.html",
        &mut failures,
    );
    assert_clean("homepage JSON-LD", &failures);
    let software: Vec<&Json> = blocks
        .iter()
        .flat_map(core::nodes)
        .filter(|n| core::has_type(n, "SoftwareSourceCode"))
        .collect();
    for (name, repository, directory) in [
        (
            "payday-super-checker",
            "australian-accounting",
            "packages/payday-super-checker",
        ),
        (
            "aus-accounting-mcp",
            "australian-accounting",
            "apps/aus-accounting-mcp",
        ),
        (
            "xero-trial-balance-export",
            "accounting-review-pipeline",
            "packages/xero-trial-balance-export",
        ),
        (
            "accounting-excel-toolkit",
            "accounting-review-pipeline",
            "adapters/accounting-excel-toolkit",
        ),
        (
            "review-ready-gate",
            "accounting-review-pipeline",
            "packages/review-ready-gate",
        ),
        (
            "monthly-close-control-plane",
            "accounting-review-pipeline",
            "packages/monthly-close-control-plane",
        ),
        (
            "australian-accounting-power-bi",
            "accounting-review-pipeline",
            "apps/australian-accounting-power-bi",
        ),
    ] {
        let node = software
            .iter()
            .rev()
            .find(|n| n.get("name").and_then(Json::as_str) == Some(name))
            .unwrap_or_else(|| panic!("{name}"));
        let root_url = format!("https://github.com/ryanduguid/{repository}");
        for field in ["url", "codeRepository"] {
            assert_eq!(
                node.get(field).and_then(Json::as_str),
                Some(format!("{root_url}/tree/main/{directory}").as_str()),
                "{name}: {field}"
            );
        }
        assert_eq!(
            node.get("license").and_then(Json::as_str),
            Some(format!("{root_url}/blob/main/{directory}/LICENSE").as_str()),
            "{name}: licence"
        );
    }
}

#[test]
fn consolidation_review_dates() {
    if !rendered() {
        return;
    }
    const MONTHS: [&str; 12] = [
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    ];
    for rel in [
        "index.html",
        "about/index.html",
        "contact/index.html",
        "evidence/index.html",
        "privacy/index.html",
        "tools/index.html",
        "tools/ato-benchmarks/index.html",
        "tools/australian-tax-ai-agents/index.html",
        "tools/company-tax-franking/index.html",
        "tools/payday-super/index.html",
        "tools/subcontractor-ledgers/index.html",
        "tools/trust-distributions/index.html",
        "tools/wip-schedule/index.html",
        "tools/workpaper-review-gate/index.html",
        "tools/xero-trial-balance/index.html",
    ] {
        let html = read_text(root(), rel);
        let mut failures = Vec::new();
        let blocks = core::json_ld_blocks(&html, rel, &mut failures);
        assert_clean(rel, &failures);
        let mut modified: Vec<String> = blocks
            .iter()
            .flat_map(core::nodes)
            .filter(|n| {
                !core::has_type(n, "SoftwareApplication")
                    && !core::has_type(n, "SoftwareSourceCode")
            })
            .filter_map(|n| {
                n.get("dateModified")
                    .and_then(Json::as_str)
                    .map(str::to_owned)
            })
            .collect();
        modified.sort();
        modified.dedup();
        assert_eq!(
            modified.len(),
            1,
            "{rel}: inconsistent structured review dates"
        );
        let date = site_tools::py::Date::fromisoformat(&modified[0]).unwrap();
        assert!(
            (date.year, date.month, date.day) >= (2026, 9, 3),
            "{rel}: review predates consolidation"
        );
        let visible = format!(
            "{} {} {}",
            date.day,
            MONTHS[date.month as usize - 1],
            date.year
        );
        assert!(
            core::visible_text(&html).contains(&format!("Last reviewed {visible}.")),
            "{rel}"
        );
        let url = format!(
            "https://duguid.com.au/{}",
            rel.strip_suffix("index.html").unwrap_or(rel)
        );
        assert_eq!(
            core::sitemap_lastmods(&url, root()).unwrap(),
            [date.isoformat()],
            "{rel}"
        );
    }
}

#[test]
fn question_faq_pairs() {
    let html = "<main><details class=\"question\" id=\"q1\"><summary><span class=\"question-number\">1.</span> <h3>When is BAS due?</h3></summary><div class=\"question-answer\"><p><strong>28 October.</strong> Use your account date.</p><ol><li>Step</li></ol></div></details></main>";
    assert_eq!(
        core::visible_faq_pairs(html),
        [(
            "When is BAS due?".to_owned(),
            "28 October. Use your account date.".to_owned()
        )]
    );
}

#[test]
fn question_answers() {
    let rel = "tools/accounting-questions/gst-bas/index.html";
    let checked = "<main><details class=\"question\" id=\"q37\"><summary><h3>When is BAS due?</h3></summary><div class=\"question-answer\"> <p><strong>Quarterly BAS is due on 28 October.</strong> Use your account date.</p><p class=\"question-links\"><a href=\"https://www.ato.gov.au/\">ATO</a></p><p class=\"field-note\">The bold answer was checked on 27 September 2026.</p></div></details></main>";
    let unchecked = changed_text(
        checked,
        "<strong>Quarterly BAS is due on 28 October.</strong> ",
        "",
    );
    let unlinked = changed_text(checked, "href=\"https://www.ato.gov.au/\"", "href=\"\"");
    let question_37 = format!("{rel}: question 37 must open with a checked answer");
    let missing_source = format!("{rel}: question 37 links a source missing from the data");
    let none_found = format!("{rel}: no questions found");
    for (label, html, page, expected) in [
        ("checked answer", checked, rel, None),
        (
            "answer without a checked fact",
            unchecked.as_str(),
            rel,
            Some(question_37.as_str()),
        ),
        (
            "fact source missing from the data",
            unlinked.as_str(),
            rel,
            Some(missing_source.as_str()),
        ),
        (
            "rendered page without questions",
            "<main></main>",
            rel,
            Some(none_found.as_str()),
        ),
        (
            "unrendered source stub",
            "---\nlayout: question-topic\n---\n",
            rel,
            None,
        ),
        (
            "process topic",
            unchecked.as_str(),
            "tools/accounting-questions/cash-flow/index.html",
            None,
        ),
    ] {
        let mut failures = Vec::new();
        contracts::check_question_answers(html, page, &mut failures);
        match expected {
            None => assert_clean(label, &failures),
            Some(expected) => expect_failure(label, &failures, expected),
        }
    }
}

#[test]
fn form_submission() {
    let rel = "tools/business-calculators/gst/index.html";
    let form_failure = format!("{rel}: a form that is not a search must use method=\"dialog\"");
    let control_failure = format!("{rel}: a control overrides its form's method");
    for (label, html, expected) in [
        (
            "calculator form",
            "<form method=\"DIALOG\"><input name=\"amount\"><button>Calculate</button></form>",
            None,
        ),
        (
            "calculator form calling itself a search",
            "<form role=\"search\"><input name=\"amount\"></form>",
            Some(form_failure.as_str()),
        ),
        (
            "repeated method, the first one gets",
            "<form method=\"get\" method=\"dialog\"><input name=\"amount\"></form>",
            Some(form_failure.as_str()),
        ),
        (
            "repeated formmethod",
            "<form method=\"dialog\"><button formmethod=\"get\" formmethod=\"dialog\">Calculate</button></form>",
            Some(control_failure.as_str()),
        ),
        (
            "dialog override",
            "<form method=\"dialog\"><button formmethod=\"dialog\">Calculate</button></form>",
            None,
        ),
        (
            "form without a method",
            "<form><input name=\"amount\"></form>",
            Some(form_failure.as_str()),
        ),
        (
            "form that gets",
            "<form method=\"get\"></form>",
            Some(form_failure.as_str()),
        ),
        (
            "form in a template",
            "<template><form></form></template>",
            Some(form_failure.as_str()),
        ),
        (
            "control that gets",
            "<form method=\"dialog\"><button formmethod=\"get\">Calculate</button></form>",
            Some(control_failure.as_str()),
        ),
    ] {
        let mut failures = Vec::new();
        contracts::check_form_submission(&core::parse_structure(html), rel, &mut failures);
        match expected {
            None => assert_clean(label, &failures),
            Some(expected) => expect_failure(label, &failures, expected),
        }
    }
}

#[test]
fn form_submission_search_exemption() {
    let finder = "<form id=\"finder\" method=\"get\" role=\"search\"><input name=\"q\"></form>";
    let mut failures = Vec::new();
    let tree = core::parse_structure(finder);
    contracts::check_form_submission(&tree, "tools/depreciation-rates/index.html", &mut failures);
    assert_clean("the effective life finder", &failures);
    let rel = "tools/business-calculators/gst/index.html";
    contracts::check_form_submission(&tree, rel, &mut failures);
    expect_failure(
        "the finder's id on another page",
        &failures,
        &format!("{rel}: a form that is not a search must use method=\"dialog\""),
    );
}

#[test]
fn rendered_checked_tree_command_output() {
    if !rendered() {
        return;
    }
    // check_site.py runs check_seo.py in the checked tree, where every contract holds.
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .arg("check_seo")
        .current_dir(root())
        .env_remove("SITE_ROOT")
        .output()
        .unwrap();
    let stdout = String::from_utf8(output.stdout).unwrap();
    assert_eq!(output.status.code(), Some(0), "{stdout}");
    let eol = if cfg!(windows) { "\r\n" } else { "\n" };
    assert!(
        stdout.starts_with(&format!("checked 404.html{eol}")),
        "{stdout}"
    );
    let family =
        std::fs::read_to_string(root().join(site_tools::effective_life_pages::SITEMAP_REL))
            .map_or(0, |xml| xml.matches("<loc>").count());
    let listed = core::sitemap_urls(root()).unwrap().len() + family;
    let tail = stdout
        .split_once(&format!(
            "checked the sitemaps ({listed} URLs), llms.txt, robots.txt{eol}"
        ))
        .map(|(_, rest)| rest)
        .unwrap_or_else(|| panic!("{stdout}"));
    let warnings_block = tail
        .strip_suffix(&format!("{eol}all clear{eol}"))
        .unwrap_or_else(|| panic!("{stdout}"));
    assert!(
        warnings_block
            .lines()
            .all(|line| line.starts_with("  WARN ")),
        "{stdout}"
    );
}

fn vocabulary_failures(block: &str) -> Vec<String> {
    let mut failures = Vec::new();
    VOCABULARY.check_block(&pyjson::loads(block).unwrap(), "page.html", &mut failures);
    failures
}

#[test]
fn schema_vocabulary_terms() {
    assert!(
        vocabulary_failures(r#"{"@type":"SearchAction","query-input":"required name=q"}"#)
            .is_empty()
    );
    assert!(
        !vocabulary_failures(r#"{"@type":"WebPage","query-input":"required name=q"}"#).is_empty()
    );
    assert!(
        !vocabulary_failures(r#"{"@type":"SearchAction","unknown-input":"required name=q"}"#)
            .is_empty()
    );
    // Inherited domains, nested and untyped nodes, multiple types and keywords all pass.
    assert_clean(
        "schema.org terms",
        &vocabulary_failures(
            r##"{"@context": "https://schema.org", "@graph": [
                {"@type": "SoftwareApplication", "@id": "#app", "name": "x",
                 "applicationCategory": "FinanceApplication",
                 "author": {"@type": "Person", "jobTitle": "Accountant"},
                 "offers": {"@type": "Offer", "price": "0",
                            "availability": "https://schema.org/InStock",
                            "itemCondition": ["http://schema.org/NewCondition"]},
                 "sameAs": "https://schema.org/docs/full.html",
                 "mainEntityOfPage": {"@id": "https://duguid.com.au/"}},
                {"@type": ["WebPage", "AboutPage"], "about": {"name": "untyped"}}]}"##,
        ),
    );
    for (label, block, expected) in [
        (
            "unknown type",
            r#"{"@type": "Persn"}"#,
            "page.html: JSON-LD type Persn is not a schema.org 30.1 type",
        ),
        (
            "enumeration member as a type",
            r#"{"@type": "InStock"}"#,
            "JSON-LD type InStock is not a schema.org 30.1 type",
        ),
        (
            "type in place of a property",
            r#"{"@type": "Person", "Person": "x"}"#,
            "JSON-LD property Person on Person is not a schema.org 30.1 property",
        ),
        (
            "untyped unknown property",
            r#"{"@type": "WebPage", "about": {"favouriteColour": "teal"}}"#,
            "JSON-LD property favouriteColour is not a schema.org 30.1 property",
        ),
        (
            "property outside its domain",
            r#"{"@type": "SoftwareApplication", "jobTitle": "x"}"#,
            "JSON-LD property jobTitle on SoftwareApplication is outside its schema.org domain (Person)",
        ),
        (
            "nested property outside its domain",
            r#"{"@type": "WebPage", "about": {"@type": "Person", "applicationCategory": "x"}}"#,
            "JSON-LD property applicationCategory on Person is outside its schema.org domain",
        ),
        (
            "pending type",
            r#"{"@type": "ConferenceEvent"}"#,
            "JSON-LD type ConferenceEvent is pending in schema.org",
        ),
        (
            "pending property",
            r#"{"@type": "Product", "asin": "x"}"#,
            "JSON-LD property asin on Product is pending in schema.org",
        ),
        (
            "superseded type",
            r#"{"@type": "Code"}"#,
            "JSON-LD type Code is superseded by SoftwareSourceCode",
        ),
        (
            "superseded property",
            r#"{"@type": "MusicGroup", "albums": []}"#,
            "JSON-LD property albums on MusicGroup is superseded by album",
        ),
        (
            "attic type",
            r#"{"@type": "StupidType"}"#,
            "JSON-LD type StupidType is retired to the schema.org attic",
        ),
        (
            "unknown enumeration value",
            r#"{"@type": "Offer", "availability": "https://schema.org/InStok"}"#,
            "JSON-LD value https://schema.org/InStok of availability on Offer is not a schema.org 30.1 term",
        ),
        (
            "unknown term reference",
            r#"{"@type": "Offer", "availability": {"@id": "http://schema.org/Discontinud"}}"#,
            "JSON-LD value http://schema.org/Discontinud of @id is not a schema.org 30.1 term",
        ),
        (
            "superseded enumeration value",
            r#"{"@type": "Physician", "medicalSpecialty": ["https://schema.org/Dermatologic"]}"#,
            "JSON-LD value https://schema.org/Dermatologic of medicalSpecialty on Physician is superseded by Dermatology",
        ),
        (
            "pending enumeration value",
            r#"{"@type": "Product", "hasAdultConsideration": "https://schema.org/AlcoholConsideration"}"#,
            "JSON-LD value https://schema.org/AlcoholConsideration of hasAdultConsideration on Product is pending in schema.org",
        ),
        (
            "non-string type",
            r#"{"@type": ["Person", 1]}"#,
            "JSON-LD @type 1 is not a string",
        ),
    ] {
        expect_failure(label, &vocabulary_failures(block), expected);
    }
}

#[test]
fn schema_vocabulary_allowed_pending_terms() {
    let block = r#"{"@type": "Person", "hasCredential": {
        "@type": "EducationalOccupationalCredential", "credentialCategory": "certification",
        "recognizedBy": {"@type": "Organization", "name": "SAP"}}}"#;
    let mut strict = Vocabulary::load(&repository()).unwrap();
    let mut failures = Vec::new();
    strict.check_block(
        &pyjson::loads(block).unwrap(),
        "about/index.html",
        &mut failures,
    );
    expect_failure(
        "unreviewed pending credential",
        &failures,
        "JSON-LD type EducationalOccupationalCredential is pending in schema.org",
    );
    assert_clean("reviewed pending credential", &vocabulary_failures(block));
    expect_failure(
        "reviewed terms stay narrow",
        &vocabulary_failures(r#"{"@type": "ConferenceEvent"}"#),
        "is pending in schema.org",
    );
    for stale in ["Person", "Code", "Persn"] {
        let error = strict.allow_pending(&[stale]).unwrap_err();
        assert!(
            error.contains(&format!("allowed term {stale} is not pending")),
            "{error}"
        );
    }
}

#[test]
fn schema_vocabulary_pin() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join(schema_vocab::VOCABULARY_REL);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut raw = std::fs::read(repository().join(schema_vocab::VOCABULARY_REL)).unwrap();
    let readme = read_text(&repository(), "scripts/schemaorg/README.md");
    assert!(
        readme.contains(&format!(
            "| SHA-256 | `{}` |",
            schema_vocab::VOCABULARY_SHA256
        )) && readme.contains(&format!(
            "schema.org {}, tag `v{}`",
            schema_vocab::VOCABULARY_RELEASE,
            schema_vocab::VOCABULARY_RELEASE
        )),
        "scripts/schemaorg/README.md does not record the pinned release and SHA-256"
    );
    raw.extend_from_slice(b"\n");
    std::fs::write(&path, raw).unwrap();
    let error = Vocabulary::load(directory.path()).unwrap_err();
    assert!(
        error.contains("SHA-256 is") && error.contains(schema_vocab::VOCABULARY_SHA256),
        "{error}"
    );
}

#[test]
fn schema_vocabulary_page_mutation() {
    if !rendered() {
        return;
    }
    let rel = "contact/index.html";
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join(rel);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let original = read_text(root(), rel);
    std::fs::write(&path, &original).unwrap();
    assert_clean(
        "contact page JSON-LD",
        &page_metadata_failures(directory.path(), rel),
    );
    std::fs::write(
        &path,
        changed_text(
            &original,
            r#""@type": "ContactPage","#,
            r#""@type": "ContactPage", "favouriteColour": "teal","#,
        ),
    )
    .unwrap();
    expect_failure(
        "unknown JSON-LD property",
        &page_metadata_failures(directory.path(), rel),
        "contact/index.html: JSON-LD property favouriteColour on ContactPage is not a schema.org 30.1 property",
    );
}

/// The first date `pattern` captures in a rendered page, ISO or 'D Month YYYY'. The
/// calculator date mutations start from these, so a consistent redate needs no edit here.
fn page_date(rel: &str, pattern: &str) -> Date {
    let html = read_text(root(), rel);
    let found = regex::Regex::new(pattern)
        .unwrap()
        .captures(&html)
        .unwrap_or_else(|| panic!("{rel}: no date matches {pattern}"));
    site_tools::iso_day(&found[1])
        .or_else(|| site_tools::feed::parse_date(&found[1]).ok())
        .unwrap_or_else(|| panic!("{rel}: unreadable date {:?}", &found[1]))
}

#[test]
fn calculator_and_question_dates_come_from_the_page() {
    if !rendered() {
        return;
    }
    let source = repository();
    for (section, modified) in [
        ("business-calculators", "date_modified"),
        ("individual-tax", "date_modified"),
        ("accounting-questions", "updated"),
    ] {
        for dir in std::fs::read_dir(source.join("tools").join(section)).unwrap() {
            let path = dir.unwrap().path().join("index.html");
            if !path.is_file() {
                continue;
            }
            let rel = path.strip_prefix(&source).unwrap();
            let text = std::fs::read_to_string(&path).unwrap();
            let html = std::fs::read_to_string(root().join(rel)).unwrap();
            for (field, key) in [
                ("date_published", "datePublished"),
                (modified, "dateModified"),
            ] {
                let date = text
                    .lines()
                    .skip(1)
                    .take_while(|line| *line != "---")
                    .find_map(|line| line.strip_prefix(&format!("{field}: ")))
                    .and_then(|value| site_tools::iso_day(value.trim_matches('"')))
                    .unwrap_or_else(|| panic!("{} needs {field}", rel.display()));
                assert!(
                    html.contains(&format!(r#""{key}": "{date}""#)),
                    "{}: {key}",
                    rel.display()
                );
            }
        }
    }
}

/// Only calculators that work out money amounts say how amounts round. A calculator page
/// that works none out sets `field_note`, and its rendered page shows that note instead.
#[test]
fn only_money_calculators_state_how_amounts_round() {
    if !rendered() {
        return;
    }
    let note = regex::Regex::new(r#"<p class="field-note">([^<]*)</p>\s*</div></article></main>"#)
        .unwrap();
    let source = repository();
    let mut own_note = Vec::new();
    let mut money = Vec::new();
    for section in ["business-calculators", "individual-tax"] {
        for dir in std::fs::read_dir(source.join("tools").join(section)).unwrap() {
            let path = dir.unwrap().path().join("index.html");
            let Ok(text) = std::fs::read_to_string(&path) else {
                continue;
            };
            if !text.starts_with("---\nlayout: calculator\n") {
                continue;
            }
            let rel = path.strip_prefix(&source).unwrap();
            let html = std::fs::read_to_string(root().join(rel)).unwrap();
            let shown = &note
                .captures(&html)
                .unwrap_or_else(|| panic!("{}: no field note", rel.display()))[1];
            let name = rel.parent().unwrap().file_name().unwrap().to_string_lossy();
            let front = text.lines().skip(1).take_while(|line| *line != "---");
            match front
                .filter_map(|line| line.strip_prefix("field_note: "))
                .next()
            {
                Some(own) => {
                    assert_eq!(shown, own.trim_matches('"'), "{}", rel.display());
                    assert!(
                        !shown.contains("AUD") && !shown.contains("cent"),
                        "{}: a calculator without money amounts states AUD rounding",
                        rel.display()
                    );
                    own_note.push(name.into_owned());
                }
                None => {
                    assert!(
                        shown.starts_with("Planning estimates in AUD.") && shown.contains("cent"),
                        "{}: a money calculator must state how amounts round",
                        rel.display()
                    );
                    money.push(name.into_owned());
                }
            }
        }
    }
    own_note.sort_unstable();
    assert_eq!(
        own_note,
        [
            "abn-acn-check",
            "business-days",
            "endorsement-review",
            "gst-corrections",
            "lodgment-required",
            "objection-deadline",
            "pcg-2021-4",
            "psi-determination",
            "residency-days",
            "scholarship-exemption",
            "trust-loss-tests",
        ]
    );
    for name in ["gst", "income-tax", "payg-instalments"] {
        assert!(
            money.iter().any(|n| n == name),
            "{name} works out money amounts"
        );
    }
}

#[test]
fn calculator_dates_are_not_older_than_what_they_depend_on() {
    if !rendered() {
        return;
    }
    assert_clean(
        "calculator dates",
        &contracts::check_calculator_dates(root()).unwrap(),
    );
    const CHECKED: &str = r#"class="page-meta">(?:[^<]*|Published <time datetime="[^"]+">[^<]+</time>\. )Last checked <time datetime="([^"]+)">"#;
    const MODIFIED: &str = r#""dateModified": "([^"]+)""#;
    let gst = "tools/business-calculators/gst/index.html";
    let margin = "tools/business-calculators/margin/index.html";
    let loan = "tools/business-calculators/loan/index.html";
    let hub = contracts::CALCULATOR_HUB_REL;
    let next = |date: Date| date.tomorrow().unwrap();
    let previous = |date: Date| date.yesterday().unwrap();
    let long = |date: Date| date.strftime("%-d %B %Y").to_string();
    let read = |date: Date| format!("read {}", long(date));
    let comparison = |date: Date| format!("Official comparison on {}", long(date));
    let modified = |date: Date| format!(r#""dateModified": "{date}""#);
    let header = |datetime: Date, shown: Date| {
        format!(
            r#"Last checked <time datetime="{datetime}">{}</time>"#,
            long(shown)
        )
    };
    let checked = page_date(gst, CHECKED);
    let gst_modified = page_date(gst, MODIFIED);
    let margin_checked = page_date(margin, CHECKED);
    let compared = page_date(
        margin,
        r"Official comparison on (\d{1,2} [A-Z][a-z]+ \d{4})",
    );
    let loan_modified = page_date(loan, MODIFIED);
    let hub_checked = page_date(hub, CHECKED);
    let hub_modified = page_date(hub, MODIFIED);
    let gst_header = header(checked, checked);
    let site = copied_site();
    let pages = std::fs::read_dir(root().join("tools/business-calculators"))
        .unwrap()
        .filter(|entry| entry.as_ref().unwrap().path().join("index.html").is_file())
        .count();
    let total = contracts::HOMEPAGE_DESCRIPTION
        .split(' ')
        .find(|word| word.chars().all(|c| c.is_ascii_digit()))
        .unwrap();
    let off_by_ten = |rel: &str, before: String, of: &str, want: &str| {
        let shown = format!("{}0", before.trim_matches(|c: char| !c.is_ascii_digit()));
        let new = before.replacen(want, &shown, 1);
        (
            "a count that no longer matches",
            rel.to_owned(),
            before,
            new,
            format!("{rel}: states {shown} where {of} number {want}"),
        )
    };
    let counted = [
        off_by_ten(
            "tools/business-calculators/gst/index.html",
            format!(">{pages} business calculators</a>. Calc"),
            "the calculator pages",
            &pages.to_string(),
        ),
        off_by_ten(
            "tools/index.html",
            format!("{pages} business planning"),
            "the calculator pages",
            &pages.to_string(),
        ),
        off_by_ten(
            "about/index.html",
            format!("{total} AU calculators"),
            "the site's calculator total",
            total,
        ),
        off_by_ten(
            ".well-known/llms.txt",
            format!("including {total} browser"),
            "the site's calculator total",
            total,
        ),
    ];
    for (label, rel, old, new, expected) in counted {
        let _saved = SavedFile::capture(site.path(), &rel);
        replace_file(site.path(), &rel, &old, &new);
        expect_failure(
            label,
            &contracts::check_calculator_dates(site.path()).unwrap(),
            &expected,
        );
    }
    for (label, rel, old, new, expected) in [
        (
            "a source read after the check",
            gst,
            read(checked),
            read(next(checked)),
            format!(
                "{gst}: Last checked {checked} is older than '{}'",
                read(next(checked))
            ),
        ),
        (
            "a check with no source read that day",
            gst,
            read(checked),
            read(previous(checked)),
            format!(
                "{gst}: Last checked {checked} is newer than its newest source read, {}",
                previous(checked)
            ),
        ),
        (
            "an official comparison after the check",
            margin,
            comparison(compared),
            comparison(next(margin_checked)),
            format!(
                "{margin}: Last checked {margin_checked} is older than '{}'",
                comparison(next(margin_checked))
            ),
        ),
        (
            "a source read on a page without a check",
            gst,
            gst_header.clone(),
            "Last reviewed 27 September 2026".into(),
            format!(
                "{gst}: states '{}' but shows no Last checked date",
                read(checked)
            ),
        ),
        (
            "a page header without a date",
            gst,
            gst_header.clone(),
            String::new(),
            format!(
                "{gst}: expected one Last checked or Last reviewed date in the page header, found 0"
            ),
        ),
        (
            "an invalid check date",
            gst,
            format!(r#"<time datetime="{checked}">"#),
            r#"<time datetime="2026-11-31">"#.into(),
            format!(r#"{gst}: invalid Last checked date "2026-11-31""#),
        ),
        (
            "a dateModified before the check",
            gst,
            modified(gst_modified),
            modified(previous(checked)),
            format!(
                "{gst}: dateModified {} is older than Last checked {checked}",
                previous(checked)
            ),
        ),
        (
            "a header date that differs from its datetime",
            gst,
            gst_header.clone(),
            header(checked, next(checked)),
            format!(
                r#"{gst}: Last checked shows "{}" but its datetime is {checked}"#,
                long(next(checked))
            ),
        ),
        (
            "a page without its Sources applied list",
            gst,
            r#"<ul class="sources">"#.into(),
            r#"<ul class="source-list">"#.into(),
            format!("{gst}: expected one Sources applied list, found 0"),
        ),
        (
            "a hub modified before a calculator with no check",
            loan,
            modified(loan_modified),
            modified(next(hub_modified)),
            format!(
                "{hub}: dateModified {hub_modified} is older than {loan}'s {}",
                next(hub_modified)
            ),
        ),
        (
            "a hub checked before a calculator",
            hub,
            format!(r#"Last checked <time datetime="{hub_checked}">"#),
            format!(r#"Last checked <time datetime="{}">"#, previous(hub_checked)),
            format!("{hub}: Last checked is not the newest calculator check, {hub_checked}"),
        ),
        (
            "a hub modified before a calculator",
            hub,
            modified(hub_modified),
            modified(previous(gst_modified)),
            format!(
                "{hub}: dateModified {} is older than {gst}'s {gst_modified}",
                previous(gst_modified)
            ),
        ),
        (
            "a calculator missing from the hub",
            hub,
            r#"href="/tools/business-calculators/div7a/""#.into(),
            r#"href="/tools/business-calculators/div7b/""#.into(),
            "tools/business-calculators/div7a/index.html: not listed on tools/business-calculators/index.html".into(),
        ),
        (
            "a hub entry without a page",
            hub,
            r#"href="/tools/business-calculators/div7a/""#.into(),
            r#"href="/tools/business-calculators/div7b/""#.into(),
            format!("{hub}: lists /tools/business-calculators/div7b/, which has no page"),
        ),
    ] {
        let _saved = SavedFile::capture(site.path(), rel);
        replace_file(site.path(), rel, &old, &new);
        expect_failure(
            label,
            &contracts::check_calculator_dates(site.path()).unwrap(),
            &expected,
        );
    }
    // A read stated outside Sources applied does not support the check.
    {
        let _saved = SavedFile::capture(site.path(), gst);
        replace_file(site.path(), gst, &read(checked), &read(previous(checked)));
        replace_file(
            site.path(),
            gst,
            r#"class="lead-note">"#,
            &format!(r#"class="lead-note">Source {}. "#, read(checked)),
        );
        expect_failure(
            "a read outside Sources applied",
            &contracts::check_calculator_dates(site.path()).unwrap(),
            &format!(
                "{gst}: Last checked {checked} is newer than its newest source read, {}",
                previous(checked)
            ),
        );
    }
    // A nested list stays inside Sources applied, so reads after it still count.
    let sources = r#"<ul class="sources">"#;
    let nested = |text: &str| format!(r#"{sources}<li>Earlier: <ul><li>{text}</li></ul></li>"#);
    {
        let _saved = SavedFile::capture(site.path(), gst);
        replace_file(site.path(), gst, sources, &nested(&read(previous(checked))));
        assert_clean(
            "a nested list before the newest read",
            &contracts::check_calculator_dates(site.path()).unwrap(),
        );
    }
    {
        let _saved = SavedFile::capture(site.path(), gst);
        replace_file(site.path(), gst, &read(checked), &read(next(checked)));
        replace_file(site.path(), gst, sources, &nested(&read(checked)));
        expect_failure(
            "a newer read after a nested list",
            &contracts::check_calculator_dates(site.path()).unwrap(),
            &format!(
                "{gst}: Last checked {checked} is older than '{}'",
                read(next(checked))
            ),
        );
    }
    {
        let _saved = SavedFile::capture(site.path(), gst);
        replace_file(
            site.path(),
            gst,
            sources,
            &format!("{sources}</ul>{sources}"),
        );
        expect_failure(
            "a second Sources applied list",
            &contracts::check_calculator_dates(site.path()).unwrap(),
            &format!("{gst}: expected one Sources applied list, found 2"),
        );
    }
}

#[test]
fn a_json_ld_block_that_is_not_an_object_or_list_has_no_context() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(
        tmp.path().join("index.html"),
        r#"<html lang="en"><head><script type="application/ld+json">5</script></head></html>"#,
    )
    .unwrap();
    expect_failure(
        "scalar JSON-LD",
        &page_metadata_failures(tmp.path(), "index.html"),
        "index.html: JSON-LD @context is not https://schema.org",
    );
}

#[test]
fn income_tax_embed_contract_and_index_exclusions() {
    if !rendered() {
        return;
    }
    let rel = contracts::EMBED_REL;
    let embed_path = root().join(rel);
    assert!(embed_path.is_file(), "missing rendered embed page {rel}");
    assert!(contracts::NOT_INDEXED.contains(&rel));
    assert_clean("embed metadata", &page_metadata_failures(root(), rel));
    assert_clean(
        "embed file contracts",
        &contracts::check_file_contracts(&embed_path, root()).unwrap(),
    );
    let sitemap = read_text(root(), "sitemap.xml");
    assert!(!sitemap.contains("/income-tax/embed/"));
    for llms in ["llms.txt", ".well-known/llms.txt"] {
        assert!(
            !read_text(root(), llms).contains("/income-tax/embed/"),
            "{llms} must exclude embed path"
        );
    }
    let llms_full = read_text(root(), "llms-full.txt");
    assert!(
        !llms_full.contains("Source: https://duguid.com.au/tools/individual-tax/income-tax/embed/"),
        "llms-full.txt must not index the embed route as a page"
    );
    assert!(
        !root()
            .join("tools/individual-tax/income-tax/embed/index.txt")
            .exists(),
        "embed page must not publish index.txt"
    );

    let html = read_text(root(), rel);
    for (label, old, new, expected) in [
        (
            "missing noindex",
            r#"<meta name="robots" content="noindex, follow" />"#,
            "",
            "embed page must declare noindex, follow",
        ),
        (
            "site header injected",
            r##"<a class="skip-link" href="#main">Skip to content</a>"##,
            r##"<a class="skip-link" href="#main">Skip to content</a><header class="site-header"></header>"##,
            "embed page must omit site header, primary navigation and breadcrumb",
        ),
        (
            "primary nav injected",
            r##"<a class="skip-link" href="#main">Skip to content</a>"##,
            r##"<a class="skip-link" href="#main">Skip to content</a><nav aria-label="Primary"></nav>"##,
            "embed page must omit site header, primary navigation and breadcrumb",
        ),
        (
            "breadcrumb injected",
            r##"<a class="skip-link" href="#main">Skip to content</a>"##,
            r##"<a class="skip-link" href="#main">Skip to content</a><nav class="article-crumb"></nav>"##,
            "embed page must omit site header, primary navigation and breadcrumb",
        ),
        (
            "income-tax form removed",
            r#"data-calculator="income-tax""#,
            r#"data-calculator="other""#,
            "embed page must carry the income-tax form",
        ),
        (
            "disclaimer removed",
            "Ryan Duguid is not a registered tax or BAS agent.",
            "Disclaimer removed.",
            "embed footer must keep the advice disclaimer",
        ),
        (
            "canonical top link weakened",
            r#"href="https://duguid.com.au/tools/individual-tax/income-tax/" target="_top" rel="noopener""#,
            r#"href="https://duguid.com.au/tools/individual-tax/income-tax/" rel="noopener""#,
            "embed footer must link to https://duguid.com.au/tools/individual-tax/income-tax/ with target=\"_top\" rel=\"noopener\"",
        ),
    ] {
        contract_mutation(
            label,
            &html,
            old,
            new,
            |mutated, failures| {
                contracts::check_embed_contract(&core::parse_structure(mutated), rel, failures);
            },
            expected,
        );
    }
}
