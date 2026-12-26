// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Ryan Duguid site-specific SEO and content contracts.
//!
//! Each check keeps the Python function's name, order of findings and
//! messages. A function that read a file Python would have failed to read
//! returns that failure as an error, which the command reports as the one
//! line that replaced Python's traceback.
pub mod data;
mod pages;
mod site;

pub use data::*;
pub use pages::*;
pub use site::*;

use crate::pyjson::Json;
use crate::seo_core::Tree;
use std::path::{Path, PathBuf};

/// The approved social-card image and alt for one canonical page.
pub fn social_metadata_for_page(rel: &str) -> (Option<String>, Option<String>) {
    let context = if [
        "index.html",
        "about/index.html",
        "canary/index.html",
        "contact/index.html",
        "changelog/index.html",
        "licence/index.html",
        "privacy/index.html",
    ]
    .contains(&rel)
    {
        "site"
    } else if rel == EVIDENCE_REL {
        "evidence"
    } else if rel == "reformed-agent/index.html" {
        "reformed-agent"
    } else if rel.starts_with("tools/business-calculators/") {
        "calculators"
    } else if rel.starts_with("tools/individual-tax/") {
        "individual-tax"
    } else if rel == "tools/depreciation-rates/index.html"
        || crate::effective_life_pages::is_page(rel)
    {
        "depreciation"
    } else if rel.starts_with("tools/accounting-questions/") {
        "questions"
    } else if rel.starts_with("tools/") || rel.starts_with("works-with/") {
        "tools"
    } else if rel.starts_with("evaluate/") || rel.starts_with("examples/") {
        "evaluations"
    } else if rel.starts_with("rates/") {
        "rates"
    } else {
        return (None, None);
    };
    let image = format!("{SITE}/assets/{}", social_card(context, "output"));
    (Some(image), Some(social_card(context, "alt").to_owned()))
}

/// A JSON string value.
pub(crate) fn s(text: &str) -> Json {
    Json::str_obj(text)
}

/// A JSON object from key and value pairs.
pub(crate) fn obj(pairs: Vec<(&str, Json)>) -> Json {
    Json::Object(pairs.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

pub(crate) fn int(value: usize) -> Json {
    Json::Int(num_bigint::BigInt::from(value))
}

/// `value == expected` where a missing value is Python's `None`.
pub(crate) fn eq(value: Option<&Json>, expected: &Json) -> bool {
    value.unwrap_or(&Json::Null).py_eq(expected)
}

/// `{"@id": PERSON_ID}`.
pub(crate) fn person_ref() -> Json {
    obj(vec![("@id", s(PERSON_ID))])
}

pub(crate) fn rendered(tree: &Tree, tag: Option<&str>) -> Vec<usize> {
    tree.descendants(Tree::ROOT, tag, true)
}

pub(crate) fn rendered_with_class(
    tree: &Tree,
    scope: usize,
    tag: Option<&str>,
    class: &str,
) -> Vec<usize> {
    tree.descendants(scope, tag, true)
        .into_iter()
        .filter(|e| tree.has_class(*e, class))
        .collect()
}

/// `path.read_text(encoding="utf-8") if path.is_file() else ""`.
pub(crate) fn read_if_file(path: &Path) -> Result<String, String> {
    if path.is_file() {
        crate::read(path)
    } else {
        Ok(String::new())
    }
}

/// A site path built from `/`-separated parts, as pathlib joins and renders them.
pub(crate) fn site_path(root: &Path, rel: &str) -> PathBuf {
    rel.split('/')
        .fold(root.to_path_buf(), |path, part| path.join(part))
}

/// Check contracts specific to this site's shell and content for one page.
pub fn check_file_contracts(path: &Path, root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let rel = crate::seo_core::rel(path, root);
    let html = crate::read(path)?;
    // The shell and breadcrumb checks read the same structure; parse the page once.
    let tree = crate::seo_core::parse_structure(&html);
    if rel == EMBED_REL {
        pages::check_embed_contract(&tree, &rel, &mut failures);
    } else {
        pages::shared_shell(&tree, &rel, &mut failures);
    }
    check_form_submission(&tree, &rel, &mut failures);
    if rel == "index.html" {
        check_homepage_contract(&html, &mut failures);
    }
    if ARTICLE_PATTERN_PAGES.contains(&rel.as_str()) {
        check_article_pattern(&html, &rel, &mut failures);
    }
    if RATE_PAGES.contains(&rel.as_str()) {
        check_rate_table_region(&html, &rel, &mut failures);
    }
    if rel == CALCULATOR_REL {
        let module = calculator_module_source(root)?;
        check_calculator_contract(&html, &mut failures, &module);
    }
    check_approved_page_opening(&html, &rel, &mut failures);
    check_header_review_date(&html, &rel, &mut failures);
    pages::collection_breadcrumb(&tree, &html, &rel, root, &mut failures);
    check_question_answers(&html, &rel, &mut failures);
    Ok(failures)
}

/// Same as `check_file_contracts`, reusing pre-parsed page state and group H1 text.
pub fn check_file_contracts_parsed(
    page: &crate::seo_core::ParsedPage<'_>,
    group_h1: &str,
    root: &Path,
) -> Result<Vec<String>, String> {
    let rel = page.rel;
    let html = page.html;
    let tree = page.tree;
    let mut failures = Vec::new();
    if rel == EMBED_REL {
        pages::check_embed_contract(tree, rel, &mut failures);
    } else {
        pages::shared_shell(tree, rel, &mut failures);
    }
    check_form_submission(tree, rel, &mut failures);
    if rel == "index.html" {
        check_homepage_contract(html, &mut failures);
    }
    if ARTICLE_PATTERN_PAGES.contains(&rel) {
        check_article_pattern(html, rel, &mut failures);
    }
    if RATE_PAGES.contains(&rel) {
        check_rate_table_region(html, rel, &mut failures);
    }
    if rel == CALCULATOR_REL {
        let module = calculator_module_source(root)?;
        check_calculator_contract(html, &mut failures, &module);
    }
    check_approved_page_opening(html, rel, &mut failures);
    check_header_review_date(html, rel, &mut failures);
    pages::collection_breadcrumb_parsed(
        tree,
        rel,
        group_h1,
        page.json_ld_blocks,
        page.json_ld_failures,
        &mut failures,
    );
    check_question_answers(html, rel, &mut failures);
    Ok(failures)
}

/// Resolve the parent group page H1 for an effective life row page, caching misses.
pub fn effective_life_group_h1(
    root: &Path,
    rel: &str,
    cache: &mut std::collections::HashMap<String, String>,
) -> String {
    let Some(group) = pages::effective_life_group_rel(rel) else {
        return String::new();
    };
    if let Some(name) = cache.get(&group) {
        return name.clone();
    }
    let name = crate::read(&site_path(root, &group))
        .map(|html| pages::first_h1_in_tree(&crate::seo_core::parse_structure(&html)))
        .unwrap_or_default();
    cache.insert(group, name.clone());
    name
}

/// Cache `rel`'s first H1 if `rel` is an effective life group page.
pub fn record_group_h1(
    rel: &str,
    tree: &Tree,
    cache: &mut std::collections::HashMap<String, String>,
) {
    if rel.matches('/').count() == 4 && crate::effective_life_pages::is_page(rel) {
        cache.insert(rel.to_owned(), pages::first_h1_in_tree(tree));
    }
}

/// Pre-collected cross-page scan results from a single HTML pass.
#[derive(Default)]
pub struct SiteContractsCache {
    pub person_graph_nodes: Vec<(String, Json)>,
    pub person_graph_parse_failures: Vec<String>,
    pub authority_page_failures: Vec<String>,
    pub identity_url_failures: Vec<String>,
}

/// Check the cross-page contracts specific to this site.
pub fn check_site_contracts(paths: &[PathBuf], root: &Path) -> Result<Vec<String>, String> {
    check_site_contracts_inner(paths, root, None)
}

/// Check cross-page contracts reusing results collected in the caller's single HTML pass.
pub fn check_site_contracts_cached(
    paths: &[PathBuf],
    root: &Path,
    cache: &SiteContractsCache,
) -> Result<Vec<String>, String> {
    check_site_contracts_inner(paths, root, Some(cache))
}

fn check_site_contracts_inner(
    paths: &[PathBuf],
    root: &Path,
    cache: Option<&SiteContractsCache>,
) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let robots = crate::read(&root.join("robots.txt"))?;
    match cache {
        Some(c) => failures.extend(check_person_graph_with_nodes(
            &c.person_graph_nodes,
            c.person_graph_parse_failures.clone(),
        )),
        None => failures.extend(check_person_graph(paths, root)?),
    }
    failures.extend(check_evidence_page(root)?);
    failures.extend(check_authority_surface_with_pages(
        root,
        cache.map(|c| c.authority_page_failures.as_slice()),
    )?);
    failures.extend(check_worked_examples(root)?);
    failures.extend(check_evaluation_packs(root)?);
    failures.extend(check_xero_evaluation_summary(root)?);
    failures.extend(check_task_routes(root)?);
    failures.extend(check_privacy_delivery_claims(root)?);
    failures.extend(check_collection_hubs(root)?);
    failures.extend(check_calculator_dates(root)?);
    failures.extend(check_social_cards(root)?);
    failures.extend(check_robots_policy(&robots));
    failures.extend(check_crawler_classes(root)?);
    failures.extend(check_canonical_identity_urls_with_pages(
        paths,
        root,
        cache.map(|c| c.identity_url_failures.as_slice()),
    )?);
    Ok(failures)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn parsed_contract_and_group_h1_cache_helpers_cover_all_branches() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let group_rel = "tools/depreciation-rates/asset/computers/index.html";
        let row_rel = "tools/depreciation-rates/asset/computers/laptops/index.html";
        let group_path = site_path(root, group_rel);
        std::fs::create_dir_all(group_path.parent().unwrap()).unwrap();
        std::fs::write(&group_path, "<html><body><h1>Computers</h1></body></html>").unwrap();

        let mut group_cache = HashMap::new();
        assert_eq!(
            effective_life_group_h1(root, row_rel, &mut group_cache),
            "Computers"
        );
        assert_eq!(
            effective_life_group_h1(root, row_rel, &mut group_cache),
            "Computers"
        );
        let group_tree =
            crate::seo_core::parse_structure("<html><body><h1>Group</h1></body></html>");
        record_group_h1(group_rel, &group_tree, &mut group_cache);
        assert_eq!(
            group_cache.get(group_rel).map(String::as_str),
            Some("Group")
        );

        let empty_tree = crate::seo_core::parse_structure("<html><body></body></html>");
        let empty_meta = crate::seo_core::extract_meta_map("");
        for rel in [EMBED_REL, RATE_PAGES[0]] {
            let page = crate::seo_core::ParsedPage {
                rel,
                html: "<html><body></body></html>",
                tree: &empty_tree,
                meta: &empty_meta,
                json_ld_blocks: &[],
                json_ld_failures: &[],
            };
            let _ = check_file_contracts_parsed(&page, "", root).unwrap();
        }
        let calc_js = root.join("assets/js/levy.mjs");
        std::fs::create_dir_all(calc_js.parent().unwrap()).unwrap();
        std::fs::write(&calc_js, "export const x = 1;\n").unwrap();
        let calc_page = crate::seo_core::ParsedPage {
            rel: CALCULATOR_REL,
            html: "<html><body></body></html>",
            tree: &empty_tree,
            meta: &empty_meta,
            json_ld_blocks: &[],
            json_ld_failures: &[],
        };
        let _ = check_file_contracts_parsed(&calc_page, "", root).unwrap();

        std::fs::write(root.join("robots.txt"), "User-agent: *\nAllow: /\n").unwrap();
        std::fs::write(root.join("llms.txt"), "# Site\n").unwrap();
        std::fs::write(
            root.join("sitemap.xml"),
            r#"<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>"#,
        )
        .unwrap();
        std::fs::write(root.join("index.html"), "<html><body></body></html>").unwrap();
        std::fs::create_dir_all(root.join("about")).unwrap();
        std::fs::write(root.join("about/index.html"), "<html><body></body></html>").unwrap();
        for example in &WORKED_EXAMPLES {
            let p = site_path(root, example.rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "<html><body></body></html>").unwrap();
        }
        let robots_json = root.join(AI_ROBOTS_LIST_REL);
        std::fs::create_dir_all(robots_json.parent().unwrap()).unwrap();
        std::fs::write(robots_json, "{}").unwrap();
        let extra_rel = "guide/index.html";
        let extra_path = site_path(root, extra_rel);
        std::fs::create_dir_all(extra_path.parent().unwrap()).unwrap();
        std::fs::write(
            &extra_path,
            r#"<html><body><p>ok</p><script type="application/ld+json">{"@context":"https://schema.org"}</script></body></html>"#,
        )
        .unwrap();
        let _ = check_site_contracts(&[extra_path], root).unwrap();
    }
}
