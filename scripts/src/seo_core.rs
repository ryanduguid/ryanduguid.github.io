// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Reusable HTML, metadata, structured-data and sitemap checks.
//!
//! Site policy belongs in site_contracts. Messages, `repr` renderings and
//! orderings follow the Python module at base c8a8239.
use crate::html::unescape;
use crate::htmlparser::{self, Event};
use crate::py;
use crate::pyjson::{self, Json};
use crate::pyre::{self, I, M, S, re};
use crate::schema_vocab::Vocabulary;
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};

pub const GENERATED_HTML_DIRECTORIES: [&str; 6] = [
    "node_modules",
    "work",
    "_site",
    "_includes",
    "_layouts",
    "vendor",
];
pub const TITLE_MAX: usize = 60;
pub const DESC_MIN: usize = 50;
pub const DESC_MAX: usize = 200;
pub const DESC_WARN: usize = 165;
pub const REFERRER_POLICY: &str = "strict-origin-when-cross-origin";
pub const SITE_NAME: &str = "Ryan Duguid";
pub const OG_LOCALE: &str = "en_AU";
pub const OPEN_GRAPH_FIELDS: [&str; 11] = [
    "og:title",
    "og:description",
    "og:type",
    "og:site_name",
    "og:locale",
    "og:url",
    "og:image",
    "og:image:type",
    "og:image:alt",
    "og:image:width",
    "og:image:height",
];
pub const TWITTER_FIELDS: [&str; 5] = [
    "twitter:card",
    "twitter:title",
    "twitter:description",
    "twitter:image",
    "twitter:image:alt",
];
pub const VOID_ELEMENTS: [&str; 14] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];
pub const NON_RENDERED_ELEMENTS: [&str; 3] = ["script", "style", "template"];

/// `repr` of a list of strings.
pub fn repr_list(items: &[String]) -> String {
    let parts: Vec<_> = items.iter().map(|s| py::repr_str(s)).collect();
    format!("[{}]", parts.join(", "))
}

/// A path relative to the site root, with forward slashes (`relative_to(root).as_posix()`).
pub fn rel(path: &Path, root: &Path) -> String {
    let relative = path.strip_prefix(root).unwrap_or(path);
    relative
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

pub fn site_url(rel: &str, site: &str) -> String {
    if rel == "index.html" {
        format!("{site}/")
    } else if let Some(directory) = rel.strip_suffix("index.html").filter(|d| d.ends_with('/')) {
        format!("{site}/{directory}")
    } else {
        format!("{site}/{rel}")
    }
}

/// The optional context `check_file_metadata` takes as keyword arguments.
#[derive(Default)]
pub struct MetadataContext<'a> {
    pub expected_social_image: Option<&'a str>,
    pub expected_social_alt: Option<&'a str>,
    pub description_limits: Option<(usize, usize)>,
}

/// ASCII case-insensitive substring check without allocating.
pub(crate) fn contains_ascii_ci(haystack: &str, needle: &[u8]) -> bool {
    if needle.is_empty() {
        return true;
    }
    haystack
        .as_bytes()
        .windows(needle.len())
        .any(|window| window.eq_ignore_ascii_case(needle))
}

/// Pre-extracted `<meta name|property="..." content="..." />` values in source order.
#[derive(Debug, Default)]
pub struct MetaMap {
    by_name: HashMap<String, Vec<String>>,
    by_property: HashMap<String, Vec<String>>,
}

impl MetaMap {
    pub fn first(&self, attr: &str, value: &str) -> Option<&str> {
        self.values(attr, value).first().map(String::as_str)
    }

    pub fn values(&self, attr: &str, value: &str) -> &[String] {
        let map = if attr == "property" {
            &self.by_property
        } else {
            &self.by_name
        };
        map.get(value).map_or(&[], Vec::as_slice)
    }
}

fn find_meta_content_end(text: &str, start: usize) -> Option<(usize, usize)> {
    let mut search = start;
    while let Some(rel_quote) = text[search..].find('"') {
        let quote_pos = search + rel_quote;
        let mut after = quote_pos + 1;
        while let Some(ch) = text[after..].chars().next() {
            if py::is_space(ch) {
                after += ch.len_utf8();
            } else {
                break;
            }
        }
        let rest = &text[after..];
        if let Some(after_slash) = rest.strip_prefix('/') {
            if after_slash.starts_with('>') {
                return Some((quote_pos, after + 2));
            }
        } else if rest.starts_with('>') {
            return Some((quote_pos, after + 1));
        }
        search = quote_pos + 1;
    }
    None
}

/// Extract all `<meta (name|property)="..." content="..."\s*/?>` tags in one pass.
pub fn extract_meta_map(html: &str) -> MetaMap {
    let mut map = MetaMap::default();
    let mut last_end: HashMap<(bool, String), usize> = HashMap::new();
    let mut pos = 0;
    while let Some(rel_lt) = html[pos..].find("<meta ") {
        let lt = pos + rel_lt;
        let after_meta = &html[lt + 6..];
        let (is_property, rest) = if let Some(r) = after_meta.strip_prefix("property=\"") {
            (true, r)
        } else if let Some(r) = after_meta.strip_prefix("name=\"") {
            (false, r)
        } else {
            pos = lt + 6;
            continue;
        };
        let Some(val_end) = rest.find('"') else {
            pos = lt + 6;
            continue;
        };
        let value = &rest[..val_end];
        let Some(content_start_str) = rest[val_end + 1..].strip_prefix(" content=\"") else {
            pos = lt + 6;
            continue;
        };
        let content_offset = html.len() - content_start_str.len();
        let Some((content_end, tag_end)) = find_meta_content_end(html, content_offset) else {
            pos = lt + 6;
            continue;
        };
        let key = (is_property, value.to_owned());
        if last_end.get(&key).is_some_and(|&end| lt < end) {
            pos = lt + 6;
            continue;
        }
        last_end.insert(key, tag_end);
        let cleaned = py::strip(&unescape(&html[content_offset..content_end])).to_owned();
        let target = if is_property {
            &mut map.by_property
        } else {
            &mut map.by_name
        };
        target.entry(value.to_owned()).or_default().push(cleaned);
        pos = lt + 6;
    }
    map
}

/// Optional pre-parsed per-page data so callers avoid re-reading and re-parsing HTML.
pub struct ParsedPage<'a> {
    pub rel: &'a str,
    pub html: &'a str,
    pub tree: &'a Tree,
    pub meta: &'a MetaMap,
    pub json_ld_blocks: &'a [Json],
    pub json_ld_failures: &'a [String],
}

/// Check generic metadata and structured-data contracts for one HTML file.
pub fn check_file_metadata(
    path: &Path,
    site: &str,
    not_indexed: &HashSet<String>,
    warnings: &mut Vec<String>,
    context: &MetadataContext<'_>,
    vocabulary: &Vocabulary,
    root: &Path,
) -> Result<Vec<String>, String> {
    let rel = rel(path, root);
    let html = crate::read(path)?;
    let meta = extract_meta_map(&html);
    let indexed = !not_indexed.contains(&rel);
    if !indexed {
        let empty_tree = Tree {
            elements: Vec::new(),
        };
        let page = ParsedPage {
            rel: &rel,
            html: &html,
            tree: &empty_tree,
            meta: &meta,
            json_ld_blocks: &[],
            json_ld_failures: &[],
        };
        return Ok(check_file_metadata_parsed(
            &page, site, false, warnings, context, vocabulary,
        ));
    }
    let tree = parse_structure(&html);
    let mut json_ld_failures = Vec::new();
    let blocks = json_ld_blocks(&html, &rel, &mut json_ld_failures);
    let page = ParsedPage {
        rel: &rel,
        html: &html,
        tree: &tree,
        meta: &meta,
        json_ld_blocks: &blocks,
        json_ld_failures: &json_ld_failures,
    };
    Ok(check_file_metadata_parsed(
        &page, site, true, warnings, context, vocabulary,
    ))
}

/// Check metadata and structured data using already-read and parsed page state.
pub fn check_file_metadata_parsed(
    page: &ParsedPage<'_>,
    site: &str,
    indexed: bool,
    warnings: &mut Vec<String>,
    context: &MetadataContext<'_>,
    vocabulary: &Vocabulary,
) -> Vec<String> {
    static LANG_RE: LazyLock<Arc<pyre::Re>> = LazyLock::new(|| re(r#"<html lang="[a-zA-Z-]+""#, 0));
    static TITLE_RE: LazyLock<Arc<pyre::Re>> = LazyLock::new(|| re(r"<title>(.*?)</title>", S));
    static H1_RE: LazyLock<Arc<pyre::Re>> = LazyLock::new(|| re(r"<h1[^>]*>", 0));
    static CANONICAL_RE: LazyLock<Arc<pyre::Re>> =
        LazyLock::new(|| re(r#"<link rel="canonical" href="(.*?)""#, 0));
    static STYLESHEET_RE: LazyLock<Arc<pyre::Re>> =
        LazyLock::new(|| re(r#"<link\s+rel="stylesheet"(?:\s|/?>)"#, 0));

    let rel = page.rel;
    let html = page.html;
    let mut failures = Vec::new();

    if !LANG_RE.is_match(html) {
        failures.push(format!("{rel}: no lang attribute on <html>"));
    }

    let titles = TITLE_RE.findall(html);
    if titles.len() != 1 || py::strip(&titles[0]).is_empty() {
        failures.push(format!(
            "{rel}: expected exactly one non-empty <title>, found {}",
            titles.len()
        ));
    } else {
        let rendered = py::char_len(&unescape(py::strip(&titles[0])));
        let limit = if crate::effective_life_pages::is_page(rel) {
            crate::effective_life_pages::TITLE_MAX
        } else {
            TITLE_MAX
        };
        if rendered > limit {
            failures.push(format!(
                "{rel}: title is {rendered} characters, over the {limit} limit"
            ));
        }
    }

    let desc = page.meta.first("name", "description");
    check_description_limits(
        rel,
        desc,
        context.description_limits,
        warnings,
        &mut failures,
    );

    let h1s = H1_RE.findall(html);
    if h1s.len() != 1 {
        failures.push(format!(
            "{rel}: expected exactly one <h1>, found {}",
            h1s.len()
        ));
    }

    let canonical = CANONICAL_RE.search(html).map(|m| m[1].to_owned());
    if STYLESHEET_RE.is_match(html) {
        check_referrer_policy_with_map(page.meta, rel, &mut failures);
    }
    if !indexed {
        return failures;
    }

    check_robots_meta(page.tree, rel, &mut failures);
    let expected = site_url(rel, site);
    match &canonical {
        None => failures.push(format!("{rel}: no canonical link")),
        Some(c) if *c != expected => {
            failures.push(format!("{rel}: canonical is {c}, expected {expected}"));
        }
        Some(_) => {}
    }

    match (context.expected_social_image, context.expected_social_alt) {
        (Some(image), Some(alt)) => check_social_metadata_with_map(
            page.meta,
            rel,
            desc,
            canonical.as_deref(),
            image,
            alt,
            &mut failures,
        ),
        _ => failures.push(format!("{rel}: no configured social-card context")),
    }

    failures.extend(page.json_ld_failures.iter().cloned());
    check_json_ld_blocks(page.json_ld_blocks, html, rel, vocabulary, &mut failures);
    failures
}

fn check_description_limits(
    rel: &str,
    desc: Option<&str>,
    limits: Option<(usize, usize)>,
    warnings: &mut Vec<String>,
    failures: &mut Vec<String>,
) {
    match desc {
        None => failures.push(format!("{rel}: no meta description")),
        Some(d) => {
            let length = py::char_len(d);
            if !(DESC_MIN..=DESC_MAX).contains(&length) {
                failures.push(format!(
                    "{rel}: meta description is {length} characters, outside {DESC_MIN} to {DESC_MAX}"
                ));
            } else if length > DESC_WARN {
                warnings.push(format!(
                    "{rel}: meta description is {length} characters, likely truncated in results"
                ));
            }
        }
    }
    if let (Some(d), Some((minimum, maximum))) = (desc, limits) {
        let length = py::char_len(d);
        if !(minimum..=maximum).contains(&length) {
            failures.push(format!(
                "{rel}: meta description is {length} characters, outside required {minimum} to {maximum}"
            ));
        }
    }
}

fn check_robots_meta(tree: &Tree, rel: &str, failures: &mut Vec<String>) {
    for element in tree.descendants(Tree::ROOT, Some("meta"), true) {
        let name = py::casefold(tree.attr(element, "name").unwrap_or(""));
        if !["robots", "googlebot", "googlebot-news", "bingbot"].contains(&name.as_str()) {
            continue;
        }
        let content = tree.attr(element, "content").unwrap_or("");
        if content
            .split(',')
            .map(|d| py::casefold(py::strip(d)))
            .any(|d| d == "noindex" || d == "none")
        {
            failures.push(format!(
                "{rel}: indexable page must not declare noindex or none in robots metadata"
            ));
        }
    }
}

fn check_json_ld_blocks(
    blocks: &[Json],
    html: &str,
    rel: &str,
    vocabulary: &Vocabulary,
    failures: &mut Vec<String>,
) {
    if blocks.is_empty() {
        failures.push(format!("{rel}: no JSON-LD structured data"));
    }
    let schema = Json::str_obj("https://schema.org");
    for block in blocks {
        let contexts: Vec<Json> = match block {
            Json::Object(_) => vec![block.get("@context").cloned().unwrap_or(Json::Null)],
            Json::Array(items) => items
                .iter()
                .filter(|item| matches!(item, Json::Object(_)))
                .map(|item| item.get("@context").cloned().unwrap_or(Json::Null))
                .collect(),
            _ => vec![],
        };
        if contexts.is_empty() || contexts.iter().any(|c| !c.py_eq(&schema)) {
            failures.push(format!("{rel}: JSON-LD @context is not https://schema.org"));
        }
        check_item_lists(block, rel, failures);
        check_datasets(block, rel, failures);
        check_software_apps(block, rel, failures);
        vocabulary.check_block(block, rel, failures);
        for node in nodes(block) {
            if node
                .get("@type")
                .is_some_and(|t| t.py_eq(&Json::str_obj("FAQPage")))
            {
                check_faq_visible(node, html, rel, failures);
            }
        }
    }
}

/// Check the sitemaps, llms.txt coverage and robots sitemap declarations. The effective
/// life pages are listed in their own sitemap, which `build_effective_life_pages` writes,
/// and in the section llms.txt it writes beside it; every other page in `sitemap.xml`.
pub fn check_sitemap(
    paths: &[PathBuf],
    site: &str,
    not_indexed: &HashSet<String>,
    root: &Path,
) -> Result<(Vec<String>, usize), String> {
    check_sitemap_with_dates(paths, site, not_indexed, root, None)
}

/// Same as `check_sitemap`, reusing precomputed `dateModified` lists when provided.
pub fn check_sitemap_with_dates(
    paths: &[PathBuf],
    site: &str,
    not_indexed: &HashSet<String>,
    root: &Path,
    cached_dates: Option<&HashMap<String, Option<Vec<String>>>>,
) -> Result<(Vec<String>, usize), String> {
    let mut failures = Vec::new();
    let (family, others): (Vec<PathBuf>, Vec<PathBuf>) = paths
        .iter()
        .cloned()
        .partition(|p| crate::effective_life_pages::is_page(&rel(p, root)));
    let mut listed = check_one_sitemap(
        "sitemap.xml",
        &others,
        site,
        not_indexed,
        root,
        cached_dates,
        &mut failures,
    )?;
    let family_sitemap = crate::effective_life_pages::SITEMAP_REL;
    let mut sitemaps = vec!["sitemap.xml"];
    if !family.is_empty() || root.join(family_sitemap).is_file() {
        listed += check_one_sitemap(
            family_sitemap,
            &family,
            site,
            not_indexed,
            root,
            cached_dates,
            &mut failures,
        )?;
        sitemaps.push(family_sitemap);
    }
    check_llms(&others, site, not_indexed, root, &mut failures)?;
    let robots = crate::read(&root.join("robots.txt"))?;
    for sitemap in sitemaps {
        if !robots.contains(&format!("Sitemap: {site}/{sitemap}")) {
            failures.push(if sitemap == "sitemap.xml" {
                "robots.txt: no Sitemap line".into()
            } else {
                format!("robots.txt: no Sitemap line for {sitemap}")
            });
        }
    }
    Ok((failures, listed))
}

/// Check that llms.txt links every indexable page outside the effective life pages.
fn check_llms(
    others: &[PathBuf],
    site: &str,
    not_indexed: &HashSet<String>,
    root: &Path,
    failures: &mut Vec<String>,
) -> Result<(), String> {
    let expected_llms = others
        .iter()
        .map(|p| rel(p, root))
        .filter(|r| !not_indexed.contains(r))
        .map(|r| site_url(&r, site))
        .chain(std::iter::once(format!("{site}/llms.txt")));
    let llms = crate::read(&root.join("llms.txt"))?;
    let mut expected_llms: Vec<_> = expected_llms.collect();
    expected_llms.sort();
    for url in expected_llms {
        if !llms.contains(&url) {
            failures.push(format!("llms.txt: does not link {url}"));
        }
    }
    Ok(())
}

/// Each `<loc>` of a sitemap with the `<lastmod>` values that immediately follow it.
fn lastmods_by_url(xml: &str) -> HashMap<String, Vec<String>> {
    static PATTERN: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"<loc>(.*?)</loc>\s*<lastmod>(.*?)</lastmod>")
            .expect("the pattern compiles")
    });
    let mut out: HashMap<String, Vec<String>> = HashMap::new();
    for found in PATTERN.captures_iter(xml) {
        out.entry(found[1].to_owned())
            .or_default()
            .push(found[2].to_owned());
    }
    out
}

/// Check that one sitemap lists exactly `paths`' indexable pages, once each, with each
/// page's `dateModified` as its `lastmod`. Returns how many URLs it lists.
fn check_one_sitemap(
    sitemap_rel: &str,
    paths: &[PathBuf],
    site: &str,
    not_indexed: &HashSet<String>,
    root: &Path,
    cached_dates: Option<&HashMap<String, Option<Vec<String>>>>,
    failures: &mut Vec<String>,
) -> Result<usize, String> {
    static LOC_RE: LazyLock<Arc<pyre::Re>> = LazyLock::new(|| re(r"<loc>(.*?)</loc>", 0));
    let xml = crate::read(&root.join(sitemap_rel))?;
    let listed = LOC_RE.findall(&xml);
    let lastmods = lastmods_by_url(&xml);
    let expected_html: HashSet<String> = paths
        .iter()
        .map(|p| rel(p, root))
        .filter(|r| !not_indexed.contains(r))
        .map(|r| site_url(&r, site))
        .collect();
    check_sitemap_listing(sitemap_rel, &listed, &expected_html, failures);

    for path in paths {
        let rel = rel(path, root);
        if not_indexed.contains(&rel) {
            continue;
        }
        let url = site_url(&rel, site);
        let modified = match cached_dates.and_then(|map| map.get(&rel)) {
            Some(None) => continue,
            Some(Some(dates)) => dates.clone(),
            None => {
                let html = crate::read(path)?;
                if html.starts_with("---") && !html.contains("application/ld+json") {
                    continue;
                }
                page_date_modified(&html, &rel)
            }
        };
        let lastmods = lastmods.get(&url).cloned().unwrap_or_default();
        if modified.len() != 1 || lastmods != modified {
            failures.push(format!(
                "{sitemap_rel}: {url} lastmod {} does not match its dateModified {}",
                repr_list(&lastmods),
                repr_list(&modified)
            ));
        }
    }
    Ok(listed.len())
}

/// Report the pages a sitemap misses, the `<loc>`s that are not indexable pages and any
/// repeated `<loc>`.
fn check_sitemap_listing(
    sitemap_rel: &str,
    listed: &[String],
    expected_html: &HashSet<String>,
    failures: &mut Vec<String>,
) {
    let listed_set: HashSet<&String> = listed.iter().collect();
    let mut missing: Vec<_> = expected_html
        .iter()
        .filter(|u| !listed_set.contains(u))
        .collect();
    missing.sort();
    for url in missing {
        failures.push(format!("{sitemap_rel}: does not list {url}"));
    }
    let mut extra: Vec<_> = listed_set
        .iter()
        .filter(|u| !expected_html.contains(**u))
        .collect();
    extra.sort();
    for url in extra {
        failures.push(format!(
            "{sitemap_rel}: lists {url}, which is not an indexable page"
        ));
    }
    if listed.len() != listed_set.len() {
        failures.push(format!("{sitemap_rel}: duplicate <loc> entries"));
    }
}

/// A page's distinct `dateModified` values, sorted: from its document nodes when it has
/// any, else from all its nodes, never from software nodes.
fn page_date_modified(html: &str, rel: &str) -> Vec<String> {
    let blocks = json_ld_blocks(html, rel, &mut Vec::new());
    date_modified_from_blocks(&blocks)
}

/// Same calculation as `page_date_modified` from pre-parsed JSON-LD blocks.
pub fn date_modified_from_blocks(blocks: &[Json]) -> Vec<String> {
    let mut modified: Vec<String> = Vec::new();
    let entries: Vec<_> = blocks.iter().flat_map(nodes).collect();
    let document_types = ["WebPage", "TechArticle", "ProfilePage"];
    let has_document = entries
        .iter()
        .any(|node| document_types.iter().any(|kind| has_type(node, kind)));
    for node in entries {
        if has_document && !document_types.iter().any(|kind| has_type(node, kind)) {
            continue;
        }
        // Software dates describe releases; the sitemap describes the website document.
        if has_type(node, "SoftwareApplication") || has_type(node, "SoftwareSourceCode") {
            continue;
        }
        if let Some(value) = node.get("dateModified") {
            let value = value.py_str();
            if !modified.contains(&value) {
                modified.push(value);
            }
        }
    }
    modified.sort();
    modified
}

fn meta_pattern(attr: &str, value: &str) -> String {
    format!(
        r#"<meta {attr}="{}" content="(.*?)"\s*/?>"#,
        pyre::escape(value)
    )
}

pub fn meta(html: &str, attr: &str, value: &str) -> Option<String> {
    re(&meta_pattern(attr, value), S)
        .search(html)
        .map(|m| py::strip(&unescape(&m[1])).to_owned())
}

/// Every matching meta value in source order, including blanks.
pub fn meta_values(html: &str, attr: &str, value: &str) -> Vec<String> {
    re(&meta_pattern(attr, value), S)
        .findall(html)
        .iter()
        .map(|m| py::strip(&unescape(m)).to_owned())
        .collect()
}

/// Require one non-empty value for each named metadata field.
pub fn required_meta_fields(
    html: &str,
    rel: &str,
    attr: &str,
    fields: &[&str],
    failures: &mut Vec<String>,
) -> Vec<(String, String)> {
    let mut found = Vec::new();
    for name in fields {
        let values = meta_values(html, attr, name);
        if values.len() != 1 || values[0].is_empty() {
            failures.push(format!(
                "{rel}: expected exactly one non-empty {name}, found {}",
                values.len()
            ));
        } else {
            found.push(((*name).to_owned(), values[0].clone()));
        }
    }
    found
}

fn required_meta_fields_from_map(
    meta: &MetaMap,
    rel: &str,
    attr: &str,
    fields: &[&str],
    failures: &mut Vec<String>,
) -> Vec<(String, String)> {
    let mut found = Vec::new();
    for name in fields {
        let values = meta.values(attr, name);
        if values.len() != 1 || values[0].is_empty() {
            failures.push(format!(
                "{rel}: expected exactly one non-empty {name}, found {}",
                values.len()
            ));
        } else {
            found.push(((*name).to_owned(), values[0].clone()));
        }
    }
    found
}

fn lookup<'a>(pairs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    pairs
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.as_str())
}

/// Check complete Open Graph and Twitter metadata against one card context.
pub fn check_social_metadata(
    html: &str,
    rel: &str,
    description: Option<&str>,
    canonical: Option<&str>,
    expected_image: &str,
    expected_alt: &str,
    failures: &mut Vec<String>,
) {
    let meta = extract_meta_map(html);
    check_social_metadata_with_map(
        &meta,
        rel,
        description,
        canonical,
        expected_image,
        expected_alt,
        failures,
    );
}

fn check_social_metadata_with_map(
    meta: &MetaMap,
    rel: &str,
    description: Option<&str>,
    canonical: Option<&str>,
    expected_image: &str,
    expected_alt: &str,
    failures: &mut Vec<String>,
) {
    let open_graph =
        required_meta_fields_from_map(meta, rel, "property", &OPEN_GRAPH_FIELDS, failures);
    let twitter = required_meta_fields_from_map(meta, rel, "name", &TWITTER_FIELDS, failures);
    let expected_open_graph = [
        ("og:description", description),
        ("og:site_name", Some(SITE_NAME)),
        ("og:locale", Some(OG_LOCALE)),
        ("og:url", canonical),
        ("og:image", Some(expected_image)),
        ("og:image:type", Some("image/png")),
        ("og:image:alt", Some(expected_alt)),
        ("og:image:width", Some("1200")),
        ("og:image:height", Some("630")),
    ];
    let mut compare = |pairs: &[(String, String)], expected: &[(&str, Option<&str>)]| {
        for (name, expected) in expected {
            if let (Some(value), Some(expected)) = (lookup(pairs, name), expected)
                && value != *expected
            {
                failures.push(format!(
                    "{rel}: {name} is {}, expected {}",
                    py::repr_str(value),
                    py::repr_str(expected)
                ));
            }
        }
    };
    compare(&open_graph, &expected_open_graph);
    let expected_twitter = [
        ("twitter:card", Some("summary_large_image")),
        ("twitter:title", lookup(&open_graph, "og:title")),
        ("twitter:description", lookup(&open_graph, "og:description")),
        ("twitter:image", Some(expected_image)),
        ("twitter:image:alt", Some(expected_alt)),
    ];
    compare(&twitter, &expected_twitter);
}

/// Require one explicit privacy-preserving referrer policy on styled pages.
pub fn check_referrer_policy(html: &str, rel: &str, failures: &mut Vec<String>) {
    let values = meta_values(html, "name", "referrer");
    check_referrer_values(&values, rel, failures);
}

fn check_referrer_policy_with_map(meta: &MetaMap, rel: &str, failures: &mut Vec<String>) {
    check_referrer_values(meta.values("name", "referrer"), rel, failures);
}

fn check_referrer_values(values: &[String], rel: &str, failures: &mut Vec<String>) {
    if values != [REFERRER_POLICY] {
        failures.push(format!(
            "{rel}: referrer policy is {}, expected exactly [{}]",
            repr_list(values),
            py::repr_str(REFERRER_POLICY)
        ));
    }
}

const STYLE_HIDDEN: &str = r"(?:display\s*:\s*none\b|visibility\s*:\s*hidden\b)";

fn has_unicode_tag_fold(html: &str) -> bool {
    html.contains(['\u{017f}', '\u{0130}', '\u{0131}'])
}

/// Linear HTML comment removal (`<!--.*?-->` with `DOTALL`), replacing each with `' '`.
pub(crate) fn strip_comments_linear(html: &str) -> Cow<'_, str> {
    if !html.contains("<!--") {
        return Cow::Borrowed(html);
    }
    let mut out = String::with_capacity(html.len());
    let mut pos = 0;
    while let Some(rel_start) = html[pos..].find("<!--") {
        let start = pos + rel_start;
        let Some(rel_end) = html[start + 4..].find("-->") else {
            break;
        };
        out.push_str(&html[pos..start]);
        out.push(' ');
        pos = start + 4 + rel_end + 3;
    }
    if pos == 0 {
        return Cow::Borrowed(html);
    }
    out.push_str(&html[pos..]);
    Cow::Owned(out)
}

fn is_word_boundary_after(text: &str, offset: usize) -> bool {
    match text[offset..].chars().next() {
        None => true,
        Some(ch) if ch.is_ascii() => !ch.is_ascii_alphanumeric() && ch != '_',
        Some(ch) => !py::is_word(ch),
    }
}

fn find_close_tag(text: &str, tag: &str) -> Option<usize> {
    let tag_bytes = tag.as_bytes();
    let mut pos = 0;
    while let Some(rel_lt) = text[pos..].find("</") {
        let start = pos + rel_lt;
        let after = start + 2;
        if let Some(slice) = text.as_bytes().get(after..after + tag_bytes.len())
            && slice.eq_ignore_ascii_case(tag_bytes)
            && text.as_bytes().get(after + tag_bytes.len()) == Some(&b'>')
        {
            return Some(after + tag_bytes.len() + 1);
        }
        pos = after;
    }
    None
}

/// Linear replacement for `<(tag1|tag2|...)\b[^>]*>.*?</\1>` (or without `[^>]*>`).
/// Falls back to exact `pyre` when `html` holds non-ASCII letters that fold onto ASCII.
pub(crate) fn strip_tag_blocks_linear<'a>(
    html: &'a str,
    tags: &[&str],
    require_close_gt: bool,
    fallback: &pyre::Re,
) -> Cow<'a, str> {
    if has_unicode_tag_fold(html) {
        return Cow::Owned(fallback.sub(" ", html));
    }
    if !html.contains('<') {
        return Cow::Borrowed(html);
    }
    let mut out: Option<String> = None;
    let mut emit_from = 0;
    let mut pos = 0;
    let mut failed_close = 0u32;
    while let Some(rel_lt) = html[pos..].find('<') {
        let lt = pos + rel_lt;
        let after_lt = lt + 1;
        let matched = tags.iter().enumerate().find(|(idx, tag)| {
            failed_close & (1u32 << idx) == 0
                && html
                    .as_bytes()
                    .get(after_lt..after_lt + tag.len())
                    .is_some_and(|slice| slice.eq_ignore_ascii_case(tag.as_bytes()))
                && is_word_boundary_after(html, after_lt + tag.len())
        });
        let Some((idx, tag)) = matched else {
            pos = after_lt;
            continue;
        };
        let open_end = if require_close_gt {
            let Some(rel_gt) = html[after_lt + tag.len()..].find('>') else {
                failed_close |= 1u32 << idx;
                pos = after_lt;
                continue;
            };
            after_lt + tag.len() + rel_gt + 1
        } else {
            after_lt + tag.len()
        };
        let Some(rel_close_end) = find_close_tag(&html[open_end..], tag) else {
            failed_close |= 1u32 << idx;
            pos = after_lt;
            continue;
        };
        let buf = out.get_or_insert_with(|| String::with_capacity(html.len()));
        buf.push_str(&html[emit_from..lt]);
        buf.push(' ');
        emit_from = open_end + rel_close_end;
        pos = emit_from;
    }
    match out {
        Some(mut buf) => {
            buf.push_str(&html[emit_from..]);
            Cow::Owned(buf)
        }
        None => Cow::Borrowed(html),
    }
}

/// HTML without script, style and template elements or comments.
pub fn strip_non_rendered(html: &str) -> String {
    static FALLBACK: LazyLock<Arc<pyre::Re>> =
        LazyLock::new(|| re(r"<(script|style|template)\b.*?</\1>", S | I));
    let no_tags = strip_tag_blocks_linear(html, &["script", "style", "template"], false, &FALLBACK);
    strip_comments_linear(&no_tags).into_owned()
}

/// HTML with non-rendered, hidden and comment content removed.
pub fn visible_html(html: &str) -> String {
    static TAG_RE: LazyLock<Arc<pyre::Re>> = LazyLock::new(|| {
        re(
            r"<(?P<closing>/)?(?P<name>[a-z][\w:-]*)\b(?P<attrs>[^>]*)>",
            I,
        )
    });
    static HIDDEN_RE: LazyLock<Arc<pyre::Re>> = LazyLock::new(|| {
        re(
            &format!(
                concat!(
                    r#"(?:^|\s)hidden\b(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?"#,
                    r#"|(?:^|\s)aria-hidden\s*=\s*(?:"true"|'true'|true)"#,
                    r#"|(?:^|\s)style\s*=\s*(?:"[^"]*{0}[^"]*""#,
                    r#"|'[^']*{0}[^']*'"#,
                    r"|[^\s>]*{0}[^\s>]*)",
                ),
                STYLE_HIDDEN
            ),
            I,
        )
    });
    static CLASS_RE: LazyLock<Arc<pyre::Re>> = LazyLock::new(|| {
        re(
            r#"(?:^|\s)class\s*=\s*(?:"(?P<double>[^"]*)"|'(?P<single>[^']*)'|(?P<unquoted>[^\s>]+))"#,
            I,
        )
    });

    let html = strip_non_rendered(html);
    let has_visually_hidden_class = |attrs: &str| {
        CLASS_RE.search(attrs).is_some_and(|m| {
            let value = (1..=3)
                .find_map(|g| m.get(g))
                .map_or("", |matched| matched.as_str());
            py::split_whitespace(&unescape(value)).contains(&"visually-hidden")
        })
    };
    let mut rendered = String::with_capacity(html.len());
    let mut hidden_stack: Vec<String> = Vec::new();
    let mut position = 0;
    for tag in TAG_RE.captures_iter(&html) {
        let whole = tag.get(0).expect("group 0");
        if hidden_stack.is_empty() {
            rendered.push_str(&html[position..whole.start()]);
        }
        let name = py::casefold(&tag["name"]);
        let attrs = &tag["attrs"];
        let closing = tag.name("closing").is_some();
        let self_closing = attrs.trim_end_matches(py::is_space).ends_with('/')
            || VOID_ELEMENTS.contains(&name.as_str());
        if !hidden_stack.is_empty() {
            if closing && let Some(start) = hidden_stack.iter().rposition(|n| *n == name) {
                hidden_stack.truncate(start);
            } else if !closing && !self_closing {
                hidden_stack.push(name);
            }
        } else if !closing && (HIDDEN_RE.is_match(attrs) || has_visually_hidden_class(attrs)) {
            rendered.push(' ');
            if !self_closing {
                hidden_stack.push(name);
            }
        } else {
            rendered.push_str(whole.as_str());
        }
        position = whole.end();
    }
    if hidden_stack.is_empty() {
        rendered.push_str(&html[position..]);
    }
    rendered
}

/// Remove `<[^>]+>` tags, replacing each with a single space.
fn strip_tags_linear(html: &str) -> Cow<'_, str> {
    if !html.contains('<') {
        return Cow::Borrowed(html);
    }
    let mut out: Option<String> = None;
    let mut emit_from = 0;
    let mut pos = 0;
    while let Some(rel_lt) = html[pos..].find('<') {
        let lt = pos + rel_lt;
        let Some(rel_gt) = html[lt + 1..].find('>') else {
            break;
        };
        if rel_gt == 0 {
            pos = lt + 2;
            continue;
        }
        let buf = out.get_or_insert_with(|| String::with_capacity(html.len()));
        buf.push_str(&html[emit_from..lt]);
        buf.push(' ');
        emit_from = lt + 1 + rel_gt + 1;
        pos = emit_from;
    }
    match out {
        Some(mut buf) => {
            buf.push_str(&html[emit_from..]);
            Cow::Owned(buf)
        }
        None => Cow::Borrowed(html),
    }
}

fn collapse_whitespace(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut pending_space = false;
    for ch in text.chars() {
        if py::is_space(ch) {
            if !out.is_empty() {
                pending_space = true;
            }
        } else {
            if pending_space {
                out.push(' ');
                pending_space = false;
            }
            out.push(ch);
        }
    }
    out
}

/// Raw tag strip: tags removed, entities unescaped, whitespace collapsed.
pub fn stripped_text(html: &str) -> String {
    let body = strip_tags_linear(html);
    let unescaped = if body.contains('&') {
        Cow::Owned(unescape(&body))
    } else {
        body
    };
    collapse_whitespace(&unescaped)
}

/// The page with script, style, hidden content and tags stripped.
pub fn visible_text(html: &str) -> String {
    stripped_text(&visible_html(html))
}

/// Like visible_text but keeping hidden content, which copy bans must read.
pub fn raw_text(html: &str) -> String {
    static FALLBACK: LazyLock<Arc<pyre::Re>> =
        LazyLock::new(|| re(r"<(script|style)\b[^>]*>.*?</\1>", I | S));
    let no_raw = strip_tag_blocks_linear(html, &["script", "style"], true, &FALLBACK);
    stripped_text(&no_raw)
}

/// A child of an element: another element or a run of text.
#[derive(Debug, Clone)]
pub enum Child {
    Element(usize),
    Text(String),
}

#[derive(Debug, Clone)]
pub struct Element {
    pub tag: String,
    /// Attributes in first-seen order; a repeated name keeps its last value, as a dict does.
    pub attrs: Vec<(String, Option<String>)>,
    /// Names given more than once; a browser keeps the first value, `attrs` the last.
    pub repeated: Vec<String>,
    pub parent: Option<usize>,
    pub children: Vec<Child>,
}

/// seo_core.HtmlElement trees, stored as an arena whose first element is `#document`.
#[derive(Debug, Clone)]
pub struct Tree {
    pub elements: Vec<Element>,
}

impl Tree {
    pub const ROOT: usize = 0;

    pub fn tag(&self, id: usize) -> &str {
        &self.elements[id].tag
    }

    /// `element.attr(name)`: `None` for an absent or valueless attribute.
    pub fn attr(&self, id: usize, name: &str) -> Option<&str> {
        let name = py::casefold(name);
        self.elements[id]
            .attrs
            .iter()
            .find(|(k, _)| *k == name)
            .and_then(|(_, v)| v.as_deref())
    }

    /// `name in element.attrs`.
    pub fn has_attr(&self, id: usize, name: &str) -> bool {
        self.elements[id].attrs.iter().any(|(k, _)| k == name)
    }

    pub fn has_class(&self, id: usize, name: &str) -> bool {
        py::split_whitespace(self.attr(id, "class").unwrap_or("")).contains(&name)
    }

    pub fn parent(&self, id: usize) -> Option<usize> {
        self.elements[id].parent
    }

    pub fn is_rendered(&self, id: usize) -> bool {
        let mut current = Some(id);
        while let Some(c) = current {
            if NON_RENDERED_ELEMENTS.contains(&self.tag(c)) {
                return false;
            }
            current = self.parent(c);
        }
        true
    }

    /// Descendant elements in source order, optionally excluding templates.
    pub fn descendants(&self, id: usize, tag: Option<&str>, rendered_only: bool) -> Vec<usize> {
        let mut found = Vec::new();
        self.visit(id, &mut |child| {
            if tag.is_none_or(|t| self.tag(child) == t)
                && (!rendered_only || self.is_rendered(child))
            {
                found.push(child);
            }
        });
        found
    }

    fn visit(&self, id: usize, f: &mut impl FnMut(usize)) {
        for child in &self.elements[id].children {
            if let Child::Element(c) = child {
                f(*c);
                self.visit(*c, f);
            }
        }
    }

    /// Visible descendant text with whitespace collapsed.
    pub fn text(&self, id: usize) -> String {
        let mut chunks: Vec<&str> = Vec::new();
        self.collect_text(id, &mut chunks);
        py::strip(&re(r"\s+", 0).sub(" ", &chunks.join(" "))).to_owned()
    }

    fn collect_text<'a>(&'a self, id: usize, chunks: &mut Vec<&'a str>) {
        for child in &self.elements[id].children {
            match child {
                Child::Text(text) => chunks.push(text),
                Child::Element(c) if !NON_RENDERED_ELEMENTS.contains(&self.tag(*c)) => {
                    self.collect_text(*c, chunks);
                }
                Child::Element(_) => {}
            }
        }
    }

    pub fn by_id(&self, identifier: &str) -> Vec<usize> {
        self.descendants(Self::ROOT, None, false)
            .into_iter()
            .filter(|e| self.attr(*e, "id") == Some(identifier))
            .collect()
    }

    pub fn is_descendant(&self, element: usize, ancestor: usize) -> bool {
        let mut current = self.parent(element);
        while let Some(c) = current {
            if c == ancestor {
                return true;
            }
            current = self.parent(c);
        }
        false
    }
}

/// seo_core.StructureParser over `html.parser` with converted character references.
pub fn parse_structure(html: &str) -> Tree {
    let mut tree = Tree {
        elements: vec![Element {
            tag: "#document".into(),
            attrs: vec![],
            repeated: vec![],
            parent: None,
            children: vec![],
        }],
    };
    let mut stack = vec![Tree::ROOT];
    for positioned in htmlparser::parse(html, true) {
        let (tag, attrs, push) = match positioned.event {
            Event::StartTag(tag, attrs) => (tag, attrs, true),
            Event::StartEndTag(tag, attrs) => (tag, attrs, false),
            Event::EndTag(tag) => {
                let wanted = py::casefold(&tag);
                if let Some(index) = (1..stack.len())
                    .rev()
                    .find(|i| tree.tag(stack[*i]) == wanted)
                {
                    stack.truncate(index);
                }
                continue;
            }
            Event::Data(text) => {
                let current = *stack.last().expect("the document");
                tree.elements[current].children.push(Child::Text(text));
                continue;
            }
            _ => continue,
        };
        {
            {
                let mut merged: Vec<(String, Option<String>)> = Vec::new();
                let mut repeated = Vec::new();
                for (name, value) in attrs {
                    let name = py::casefold(&name);
                    match merged.iter_mut().find(|(k, _)| *k == name) {
                        Some(slot) => {
                            slot.1 = value;
                            repeated.push(name);
                        }
                        None => merged.push((name, value)),
                    }
                }
                let parent = *stack.last().expect("the document");
                let id = tree.elements.len();
                let tag = py::casefold(&tag);
                tree.elements.push(Element {
                    tag: tag.clone(),
                    attrs: merged,
                    repeated,
                    parent: Some(parent),
                    children: vec![],
                });
                tree.elements[parent].children.push(Child::Element(id));
                if push && !VOID_ELEMENTS.contains(&tag.as_str()) {
                    stack.push(id);
                }
            }
        }
    }
    tree
}

pub fn json_ld_blocks(html: &str, rel: &str, failures: &mut Vec<String>) -> Vec<Json> {
    if !html.contains("application/ld+json") {
        return Vec::new();
    }
    static JSON_LD_RE: LazyLock<Arc<pyre::Re>> =
        LazyLock::new(|| re(r#"<script type="application/ld\+json">(.*?)</script>"#, S));
    let mut blocks = Vec::new();
    for raw in JSON_LD_RE.findall(html) {
        match pyjson::loads(&raw) {
            Ok(value) => blocks.push(value),
            Err(error) => failures.push(format!("{rel}: JSON-LD does not parse: {error}")),
        }
    }
    blocks
}

/// JSON-LD objects recursively, including objects inside arrays.
pub fn nodes(value: &Json) -> Vec<&Json> {
    let mut found = Vec::new();
    fn visit<'a>(candidate: &'a Json, found: &mut Vec<&'a Json>) {
        match candidate {
            Json::Object(pairs) => {
                found.push(candidate);
                for (_, child) in pairs {
                    visit(child, found);
                }
            }
            Json::Array(items) => {
                for child in items {
                    visit(child, found);
                }
            }
            _ => {}
        }
    }
    visit(value, &mut found);
    found
}

/// Whether a JSON-LD node declares the requested type.
pub fn has_type(node: &Json, expected: &str) -> bool {
    match node.get("@type") {
        Some(Json::Array(items)) => items.iter().any(|i| i.as_str() == Some(expected)),
        Some(value) => value.as_str() == Some(expected),
        None => false,
    }
}

/// Every top-level JSON-LD node from indexable HTML files, with its page.
pub fn indexed_nodes(
    paths: &[PathBuf],
    failures: &mut Vec<String>,
    not_indexed: &HashSet<String>,
    root: &Path,
) -> Result<Vec<(String, Json)>, String> {
    let mut found = Vec::new();
    for path in paths {
        let rel = rel(path, root);
        if not_indexed.contains(&rel) {
            continue;
        }
        for block in json_ld_blocks(&crate::read(path)?, &rel, failures) {
            found.extend(nodes(&block).into_iter().map(|n| (rel.clone(), n.clone())));
        }
    }
    Ok(found)
}

/// One visible section by ID, or an empty string when it is absent.
pub fn section_html(html: &str, identifier: &str) -> String {
    let rendered = visible_html(html);
    let opening = re(
        &format!(
            r#"<section\b(?=[^>]*\bid\s*=\s*["\']{}["\'])[^>]*>"#,
            pyre::escape(identifier)
        ),
        I,
    );
    let Some(open) = opening.search(&rendered).map(|m| {
        let whole = m.get(0).expect("group 0");
        (whole.start(), whole.end())
    }) else {
        return String::new();
    };
    match re(r"</section\s*>", I).search(&rendered[open.1..]) {
        None => rendered[open.0..].to_owned(),
        Some(close) => rendered[open.0..open.1 + close.get(0).expect("group 0").end()].to_owned(),
    }
}

/// href values from visible anchors.
pub fn anchor_hrefs(html: &str) -> Vec<String> {
    re(r#"<a\b[^>]*\bhref\s*=\s*["\']([^"\']+)["\']"#, I)
        .findall(html)
        .iter()
        .map(|h| unescape(h))
        .collect()
}

/// Normalised visible heading text.
pub fn heading_texts(html: &str) -> HashSet<String> {
    re(r"<h[1-6]\b[^>]*>(.*?)</h[1-6]\s*>", S | I)
        .findall(html)
        .iter()
        .map(|h| py::casefold(&visible_text(h)))
        .collect()
}

/// One level-two Markdown section without later sections.
pub fn markdown_section(markdown: &str, heading: &str) -> String {
    re(
        &format!(
            r"^##\s+{}\s*$\n(?P<body>.*?)(?=^##\s+|\Z)",
            pyre::escape(heading)
        ),
        M | S,
    )
    .search(markdown)
    .map_or(String::new(), |m| m["body"].to_owned())
}

/// The simple one-agent robots groups used by this site, in first-seen order.
pub fn robots_groups(robots: &str) -> Vec<(String, Vec<String>)> {
    let mut groups: Vec<(String, Vec<String>)> = Vec::new();
    let mut agents: Vec<String> = Vec::new();
    let mut directives_started = false;
    for raw_line in py::splitlines(robots) {
        let line = py::strip(raw_line);
        if line.is_empty() || line.starts_with('#') {
            agents.clear();
            directives_started = false;
            continue;
        }
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = py::casefold(py::strip(key));
        let value = py::strip(value).to_owned();
        if key == "user-agent" {
            if directives_started {
                agents.clear();
                directives_started = false;
            }
            agents.push(value.clone());
            if !groups.iter().any(|(a, _)| *a == value) {
                groups.push((value, Vec::new()));
            }
        } else if key == "allow" || key == "disallow" {
            let title = if key == "allow" { "Allow" } else { "Disallow" };
            for agent in &agents {
                let group = groups
                    .iter_mut()
                    .find(|(a, _)| a == agent)
                    .expect("declared");
                group.1.push(format!("{title}: {value}"));
            }
            directives_started = true;
        }
    }
    groups
}

/// Plain structured-data text normalised for comparison with visible copy.
pub fn normalise_claim(value: Option<&Json>) -> String {
    match value {
        Some(Json::Str(text)) => {
            let unescaped = if text.contains('&') {
                Cow::Owned(unescape(text))
            } else {
                Cow::Borrowed(text.as_str())
            };
            collapse_whitespace(&unescaped)
        }
        _ => String::new(),
    }
}

/// Ordered question and answer pairs from visible FAQ containers.
pub fn visible_faq_pairs(html: &str) -> Vec<(String, String)> {
    static PARAGRAPH_RE: LazyLock<Arc<pyre::Re>> =
        LazyLock::new(|| re(r"<p\b[^>]*>(.*?)</p\s*>", S | I));
    static HEADING_RE: LazyLock<Arc<pyre::Re>> =
        LazyLock::new(|| re(r"<h3\b[^>]*>(.*?)</h3\s*>", S | I));
    static CONTAINER_RE: LazyLock<Arc<pyre::Re>> = LazyLock::new(|| {
        re(
            r#"<div\b(?=[^>]*\bclass\s*=\s*["\'][^"\']*\bfaq\b[^"\']*["\'])[^>]*>(.*?)</div\s*>"#,
            S | I,
        )
    });
    static DETAILS_RE: LazyLock<Arc<pyre::Re>> = LazyLock::new(|| {
        re(
            r#"<details\b(?=[^>]*\bclass\s*=\s*["\']question["\'])[^>]*>(.*?)</details\s*>"#,
            S | I,
        )
    });
    let rendered = visible_html(html);
    let mut pairs = Vec::new();
    let containers = CONTAINER_RE.findall(&rendered);
    for container in &containers {
        let headings: Vec<_> = HEADING_RE
            .captures_iter(container)
            .map(|m| {
                let whole = m.get(0).expect("group 0");
                (whole.start(), whole.end(), m[1].to_owned())
            })
            .collect();
        for (index, (_, end_of_heading, text)) in headings.iter().enumerate() {
            let end = headings.get(index + 1).map_or(container.len(), |h| h.0);
            let answer = PARAGRAPH_RE
                .search(&container[*end_of_heading..end])
                .map_or(String::new(), |m| visible_text(&m[1]));
            pairs.push((visible_text(text), answer));
        }
    }
    for question in DETAILS_RE.findall(&rendered) {
        let Some(title) = HEADING_RE.search(&question) else {
            continue;
        };
        let after = title.get(0).expect("group 0").end();
        let reply = PARAGRAPH_RE
            .search(&question[after..])
            .map_or(String::new(), |m| visible_text(&m[1]));
        pairs.push((visible_text(&title[1]), reply));
    }
    pairs
}

/// Pair each structured FAQ item with the visible item in the same position.
pub fn check_faq_visible(node: &Json, html: &str, rel: &str, failures: &mut Vec<String>) {
    let mut structured = Vec::new();
    if let Some(Json::Array(entities)) = node.get("mainEntity") {
        for question in entities {
            if !matches!(question, Json::Object(_)) {
                structured.push((String::new(), String::new()));
                continue;
            }
            let answer = match question.get("acceptedAnswer") {
                Some(answer @ Json::Object(_)) => answer.get("text"),
                _ => None,
            };
            structured.push((
                normalise_claim(question.get("name")),
                normalise_claim(answer),
            ));
        }
    }
    let visible = visible_faq_pairs(html);
    if structured.len() != visible.len() {
        failures.push(format!(
            "{rel}: FAQPage has {} structured items but {} visible items",
            structured.len(),
            visible.len()
        ));
    }
    for (index, (s, v)) in structured.iter().zip(&visible).enumerate() {
        if s.0 != v.0 {
            failures.push(format!(
                "{rel}: FAQPage item {} question does not match the visible FAQ",
                index + 1
            ));
        }
        if s.1 != v.1 {
            failures.push(format!(
                "{rel}: FAQPage item {} answer does not match the visible FAQ",
                index + 1
            ));
        }
    }
}

/// Give every software app node the 2 properties Google's Rich Results Test requires from
/// `offers`, `aggregateRating`, `applicationCategory` and `operatingSystem`; with one it
/// reports a critical issue (15 November 2026, the calculator pages).
pub fn check_software_apps(value: &Json, rel: &str, failures: &mut Vec<String>) {
    const APP_TYPES: [&str; 4] = [
        "SoftwareApplication",
        "WebApplication",
        "MobileApplication",
        "VideoGame",
    ];
    const FIELDS: [&str; 4] = [
        "offers",
        "aggregateRating",
        "applicationCategory",
        "operatingSystem",
    ];
    for node in nodes(value) {
        if !APP_TYPES.iter().any(|kind| has_type(node, kind)) {
            continue;
        }
        let present = FIELDS
            .iter()
            .filter(|field| node.get(field).is_some())
            .count();
        if present < 2 {
            let name = node.get("name").and_then(Json::as_str).unwrap_or("");
            failures.push(format!(
                "{rel}: software app '{name}' has {present} of offers, aggregateRating, \
                 applicationCategory and operatingSystem; Google requires 2"
            ));
        }
    }
}

/// Give every Dataset Google reads the name and description its Dataset structured data
/// requires, the description 50 to 5,000 characters long. Google reads each entry of a
/// DataCatalog's `dataset` as a Dataset, so a bare `@id` reference there counts as one with
/// neither field; a Dataset names its catalogue with `includedInDataCatalog` instead.
pub fn check_datasets(value: &Json, rel: &str, failures: &mut Vec<String>) {
    let mut check = |node: &Json, label: String| {
        let name = node.get("name").and_then(Json::as_str).unwrap_or("");
        let length = node
            .get("description")
            .and_then(Json::as_str)
            .map_or(0, |text| text.chars().count());
        if name.is_empty() {
            failures.push(format!("{rel}: {label} has no name"));
        }
        if !(50..=5000).contains(&length) {
            failures.push(format!(
                "{rel}: {label} description has {length} characters; Google asks for 50 to 5,000"
            ));
        }
    };
    for node in nodes(value) {
        if has_type(node, "Dataset") {
            let name = node.get("name").and_then(Json::as_str).unwrap_or("");
            check(node, format!("Dataset '{name}'"));
        }
        if !has_type(node, "DataCatalog") {
            continue;
        }
        let entries = match node.get("dataset") {
            Some(Json::Array(items)) => items.iter().collect(),
            Some(item) => vec![item],
            None => vec![],
        };
        // A typed entry is checked as the Dataset it is; an untyped one is read as a Dataset too.
        for (index, entry) in entries.into_iter().enumerate() {
            if !has_type(entry, "Dataset") {
                check(entry, format!("DataCatalog dataset entry {}", index + 1));
            }
        }
    }
}

/// Keep declared ItemList counts and positions aligned with their entries.
pub fn check_item_lists(value: &Json, rel: &str, failures: &mut Vec<String>) {
    for node in nodes(value) {
        if !has_type(node, "ItemList") {
            continue;
        }
        let Some(Json::Array(items)) = node.get("itemListElement") else {
            failures.push(format!("{rel}: ItemList itemListElement is not a list"));
            continue;
        };
        let declared = node.get("numberOfItems").cloned().unwrap_or(Json::Null);
        match &declared {
            Json::Int(count) => {
                if *count != num_bigint::BigInt::from(items.len()) {
                    failures.push(format!(
                        "{rel}: ItemList declares {} items, but contains {}",
                        declared.repr(),
                        items.len()
                    ));
                }
            }
            other => failures.push(format!(
                "{rel}: ItemList numberOfItems must be an integer, found {}",
                other.repr()
            )),
        }
        let positions: Vec<Json> = items
            .iter()
            .map(|item| match item {
                Json::Object(_) => item.get("position").cloned().unwrap_or(Json::Null),
                _ => Json::Null,
            })
            .collect();
        let shown = Json::Array(positions.clone()).repr();
        if positions.iter().any(|p| !matches!(p, Json::Int(_))) {
            failures.push(format!(
                "{rel}: ItemList positions must be integers, found {shown}"
            ));
        } else if positions
            .iter()
            .enumerate()
            .any(|(i, p)| *p != Json::Int(num_bigint::BigInt::from(i + 1)))
        {
            let expected = Json::Array(
                (1..=items.len())
                    .map(|i| Json::Int(num_bigint::BigInt::from(i)))
                    .collect(),
            );
            failures.push(format!(
                "{rel}: ItemList positions are {shown}, expected {}",
                expected.repr()
            ));
        }
    }
}

pub fn sitemap_urls(root: &Path) -> Result<Vec<String>, String> {
    // These paths become both input and output filenames for text mirrors.
    let urls = re(r"<loc>(.*?)</loc>", S).findall(&crate::read(&root.join("sitemap.xml"))?);
    let route = regex::Regex::new(r"\Ahttps://duguid\.com\.au/(?:[a-z0-9_-]+/)*\z").unwrap();
    if let Some(url) = urls.iter().find(|url| !route.is_match(url)) {
        return Err(format!("Invalid sitemap page URL: {url:?}"));
    }
    Ok(urls)
}

/// lastmod values immediately associated with one sitemap URL.
pub fn sitemap_lastmods(url: &str, root: &Path) -> Result<Vec<String>, String> {
    let xml = crate::read(&root.join("sitemap.xml"))?;
    Ok(re(
        &format!(
            r"<loc>{}</loc>\s*<lastmod>(.*?)</lastmod>",
            pyre::escape(url)
        ),
        S,
    )
    .findall(&xml))
}

/// Public site HTML, excluding hidden and generated directories, sorted as `sorted(paths)`.
pub fn html_files(root: &Path) -> Vec<PathBuf> {
    html_files_observed(root, &mut |_| {})
}

/// `html_files`, reporting each directory it lists (the tests' `os.scandir` patch).
pub fn html_files_observed(root: &Path, listed: &mut dyn FnMut(&Path)) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    walk(root, &mut paths, listed, None, &mut |_, _| {});
    crate::sort_paths(&mut paths);
    paths
}

/// Baseline changes require a complete inventory. The normal checks keep os.walk's
/// best-effort listing; a pin update reports any unreadable directory or entry.
pub(crate) fn checked_public_files(root: &Path) -> Result<Vec<PathBuf>, String> {
    let mut paths = Vec::new();
    let mut failure = None;
    walk(
        root,
        &mut paths,
        &mut |_| {},
        Some(&root.join("scripts/target")),
        &mut |path, e| {
            failure.get_or_insert_with(|| format!("Cannot inventory {}: {e}", path.display()));
        },
    );
    if let Some(message) = failure {
        return Err(message);
    }
    let mut files = Vec::new();
    for path in paths {
        if std::fs::metadata(&path)
            .map_err(|e| format!("Cannot inventory {}: {e}", path.display()))?
            .is_file()
        {
            files.push(path);
        }
    }
    crate::sort_paths(&mut files);
    Ok(files)
}

fn walk(
    directory: &Path,
    paths: &mut Vec<PathBuf>,
    listed: &mut dyn FnMut(&Path),
    skip: Option<&Path>,
    failed: &mut dyn FnMut(&Path, std::io::Error),
) {
    listed(directory);
    let entries = match std::fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(e) => {
            failed(directory, e);
            return;
        }
    };
    let mut subdirectories = Vec::new();
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(e) => {
                failed(directory, e); // LCOV_EXCL_LINE: needs a directory entry that fails mid-listing
                continue; // LCOV_EXCL_LINE: needs a directory entry that fails mid-listing
            }
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        // Path.glob("*.html") matches names only, so a directory named *.html is listed too.
        if crate::glob_suffix(&name, ".html")
            && !name.starts_with('.')
            && !(name.starts_with("google") && name.ends_with(".html"))
        {
            paths.push(path.clone());
        }
        if name.starts_with('.')
            || GENERATED_HTML_DIRECTORIES.contains(&name.as_str())
            || skip == Some(&path)
        {
            continue;
        }
        // os.walk does not enter linked directories.
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => subdirectories.push(path),
            Ok(_) => {}
            Err(e) => failed(&path, e), // LCOV_EXCL_LINE: needs an entry whose type cannot be read after listing
        }
    }
    for directory in subdirectories {
        walk(&directory, paths, listed, skip, failed);
    }
}

#[cfg(test)]
mod tests {
    use super::{check_faq_visible, page_date_modified, pyjson};

    #[test]
    fn sitemap_fallback_ignores_software_release_dates() {
        let html = r#"<script type="application/ld+json">{"@graph":[
          {"@type":"SoftwareApplication","dateModified":"2026-11-30"},
          {"@type":"SoftwareSourceCode","dateModified":"2026-11-25"},
          {"@type":"Dataset","dateModified":"2026-10-21"}
        ]}</script>"#;
        assert_eq!(page_date_modified(html, "index.html"), ["2026-10-21"]);
    }

    #[test]
    fn visible_faq_without_structured_items_reports_the_count() {
        let node = pyjson::loads(r#"{"@type":"FAQPage"}"#).unwrap();
        let html = r#"<div class="faq"><h3>What is included?</h3><p>The guide.</p></div>"#;
        let mut failures = Vec::new();

        check_faq_visible(&node, html, "guide/index.html", &mut failures);

        assert_eq!(
            failures,
            ["guide/index.html: FAQPage has 0 structured items but 1 visible items"]
        );
    }

    #[test]
    fn meta_map_matches_regex_meta_values_including_quotes_and_newlines() {
        let html = concat!(
            r#"<meta name="description" content="a &amp; b" />"#,
            "<meta property=\"og:title\" content=\"line1\nline2\"   >",
            r#"<meta name="description" content="inner"quote">"#,
            r#"<meta name="unclosed" content="nope"#,
            r#"<meta name="after" content="ok">"#,
        );
        let map = super::extract_meta_map(html);
        for (attr, name) in [
            ("name", "description"),
            ("property", "og:title"),
            ("name", "unclosed"),
            ("name", "after"),
            ("name", "missing"),
        ] {
            assert_eq!(
                map.values(attr, name),
                super::meta_values(html, attr, name).as_slice(),
                "{attr}={name}"
            );
        }
        let nested = r#"<meta name="description" content="<meta name="description" content="x">">"#;
        let nested_map = super::extract_meta_map(nested);
        assert_eq!(
            nested_map.values("name", "description"),
            super::meta_values(nested, "name", "description").as_slice()
        );
        assert_eq!(nested_map.values("name", "description").len(), 1);
    }

    #[test]
    fn linear_tag_and_comment_strippers_match_pyre_semantics() {
        use super::{
            I, S, raw_text, re, strip_comments_linear, strip_non_rendered, strip_tag_blocks_linear,
            stripped_text,
        };
        let cases = [
            "<p>Hello  <b>world</b></p>",
            "<script>x = 1;</script><p>keep</p>",
            "<SCRIPT type='text/javascript'>a < b</SCRIPT><span>ok</span>",
            "<style>.a{}</style><!-- comment --><p> &amp; </p>",
            "<script>unclosed <style>inner</style> tail",
            "<script <style>a</style></script> after",
            "<template>hidden</template>shown",
            "<!-- unclosed comment <p>keep</p>",
            "<>empty<>",
            "<p>unicode \u{017f}cript test</p>",
            "<\u{017f}cript>drop</script>keep",
        ];
        let raw_re = re(r"<(script|style)\b[^>]*>.*?</\1>", I | S);
        let nr_re = re(r"<(script|style|template)\b.*?</\1>", S | I);
        let cmt_re = re(r"<!--.*?-->", S);
        for html in cases {
            assert_eq!(
                strip_tag_blocks_linear(html, &["script", "style"], true, &raw_re).as_ref(),
                raw_re.sub(" ", html),
                "raw block strip: {html}"
            );
            assert_eq!(
                strip_comments_linear(html).as_ref(),
                cmt_re.sub(" ", html),
                "comment strip: {html}"
            );
            assert_eq!(
                strip_non_rendered(html),
                cmt_re.sub(" ", &nr_re.sub(" ", html)),
                "strip_non_rendered: {html}"
            );
            let old_stripped = {
                let body = re(r"<[^>]+>", 0).sub(" ", html);
                super::py::strip(&re(r"\s+", 0).sub(" ", &super::unescape(&body))).to_owned()
            };
            assert_eq!(stripped_text(html), old_stripped, "stripped_text: {html}");
            let old_raw = {
                let stripped = raw_re.sub(" ", html);
                let body = re(r"<[^>]+>", 0).sub(" ", &stripped);
                super::py::strip(&re(r"\s+", 0).sub(" ", &super::unescape(&body))).to_owned()
            };
            assert_eq!(raw_text(html), old_raw, "raw_text: {html}");
        }
        assert!(super::contains_ascii_ci("abc", b""));
        assert_eq!(
            super::normalise_claim(Some(&super::Json::str_obj("  a &amp;   b  "))),
            "a & b"
        );
        assert_eq!(
            super::normalise_claim(Some(&super::Json::str_obj("  plain   text  "))),
            "plain text"
        );
        assert_eq!(super::normalise_claim(None), "");

        // Cover malformed <meta> branches, !indexed metadata, referrer/social/FAQ/canonical,
        // sitemap date cache branches and linear stripper edge cases.
        let malformed = concat!(
            r#"<meta charset="utf-8">"#,
            r#"<meta name="no-content" x="1">"#,
            r#"<meta name="slash-miss" content="x"/y>"#,
            r#"<meta name="eof-content" content="nope"#,
        );
        let _ = super::extract_meta_map(malformed);
        let _ = super::extract_meta_map(r#"<meta name="unterminated"#);
        let mut s_fail = Vec::new();
        super::check_social_metadata(
            r#"<meta property="og:title" content="T"><meta name="twitter:card" content="summary">"#,
            "p/index.html",
            Some("D"),
            Some("https://duguid.com.au/p/"),
            "https://duguid.com.au/assets/card.png",
            "Alt",
            &mut s_fail,
        );
        assert!(!s_fail.is_empty());
        let mut r_fail = Vec::new();
        super::check_referrer_policy(
            r#"<meta name="referrer" content="unsafe-url">"#,
            "p/index.html",
            &mut r_fail,
        );
        assert_eq!(r_fail.len(), 1);
        assert_eq!(
            strip_tag_blocks_linear("<script", &["script"], true, &raw_re).as_ref(),
            "<script"
        );
        assert_eq!(
            strip_tag_blocks_linear("<script\u{00e9}", &["script"], false, &raw_re).as_ref(),
            "<script\u{00e9}"
        );
        assert_eq!(
            strip_tag_blocks_linear("<script x", &["script"], true, &raw_re).as_ref(),
            "<script x"
        );
        assert_eq!(stripped_text("hello <unclosed"), "hello <unclosed");

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let schema_dir = root.join("scripts/schemaorg");
        std::fs::create_dir_all(&schema_dir).unwrap();
        std::fs::copy(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("schemaorg/schemaorg-all-https.jsonld"),
            schema_dir.join("schemaorg-all-https.jsonld"),
        )
        .unwrap();
        let vocab = super::Vocabulary::load(root).unwrap();
        let p1 = root.join("a/index.html");
        std::fs::create_dir_all(p1.parent().unwrap()).unwrap();
        std::fs::write(
            &p1,
            r#"<html lang="en-AU"><head><title>A</title><meta name="description" content="desc"><link rel="stylesheet" href="/x.css"><link rel="canonical" href="https://wrong/"></head><body><h1>A</h1><script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[]}</script></body></html>"#,
        )
        .unwrap();
        let p2 = root.join("b/index.html");
        std::fs::create_dir_all(p2.parent().unwrap()).unwrap();
        std::fs::write(&p2, "---\nlayout: default\n---\n<p>draft</p>").unwrap();
        let p3 = root.join("c/index.html");
        std::fs::create_dir_all(p3.parent().unwrap()).unwrap();
        std::fs::write(
            &p3,
            r#"<html lang="en-AU"><head><title>C</title><link rel="canonical" href="https://duguid.com.au/c/"></head><body><h1>C</h1></body></html>"#,
        )
        .unwrap();
        let ctx = super::MetadataContext {
            expected_social_image: Some("https://duguid.com.au/assets/card.png"),
            expected_social_alt: Some("Alt"),
            description_limits: None,
        };
        let mut warns = Vec::new();
        let mut ni = super::HashSet::new();
        ni.insert("a/index.html".to_owned());
        let f_ni = super::check_file_metadata(
            &p1,
            "https://duguid.com.au",
            &ni,
            &mut warns,
            &ctx,
            &vocab,
            root,
        )
        .unwrap();
        assert!(f_ni.iter().any(|f| f.contains("referrer policy")));
        let f_idx = super::check_file_metadata(
            &p1,
            "https://duguid.com.au",
            &super::HashSet::new(),
            &mut warns,
            &ctx,
            &vocab,
            root,
        )
        .unwrap();
        assert!(
            f_idx
                .iter()
                .any(|f| f.contains("canonical is https://wrong/"))
        );
        let f_ok = super::check_file_metadata(
            &p3,
            "https://duguid.com.au",
            &super::HashSet::new(),
            &mut warns,
            &ctx,
            &vocab,
            root,
        )
        .unwrap();
        assert!(!f_ok.iter().any(|f| f.contains("canonical")));

        std::fs::write(root.join("robots.txt"), "User-agent: *\nAllow: /\n").unwrap();
        std::fs::write(root.join("llms.txt"), "# Site\n").unwrap();
        std::fs::write(
            root.join("sitemap.xml"),
            r#"<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>"#,
        )
        .unwrap();
        let eff = root.join("tools/depreciation-rates/asset/a/index.html");
        std::fs::create_dir_all(eff.parent().unwrap()).unwrap();
        std::fs::write(&eff, "<html><body></body></html>").unwrap();
        std::fs::write(
            root.join(crate::effective_life_pages::SITEMAP_REL),
            r#"<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>"#,
        )
        .unwrap();
        let mut cached = super::HashMap::new();
        cached.insert("b/index.html".to_owned(), None);
        let _ = super::check_sitemap_with_dates(
            &[p2.clone(), eff],
            "https://duguid.com.au",
            &super::HashSet::new(),
            root,
            Some(&cached),
        )
        .unwrap();
        let _ = super::check_sitemap_with_dates(
            std::slice::from_ref(&p2),
            "https://duguid.com.au",
            &super::HashSet::new(),
            root,
            None,
        )
        .unwrap();
    }
}
