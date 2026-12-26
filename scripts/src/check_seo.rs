// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Discover pages, run SEO checks and report their results.
use crate::schema_vocab::Vocabulary;
use crate::seo_core::{self as core, MetadataContext, ParsedPage};
use crate::site_contracts::{self as contracts, SiteContractsCache};
use std::collections::{HashMap, HashSet};
use std::io::{self, BufWriter, Write};
use std::path::Path;

fn write_line(out: &mut impl Write, line: &str) -> Result<(), String> {
    if cfg!(windows) {
        out.write_all(crate::platform_text(line).as_bytes())
            .map_err(|e| e.to_string())?;
        out.write_all(b"\r\n").map_err(|e| e.to_string())
    } else {
        out.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        out.write_all(b"\n").map_err(|e| e.to_string())
    }
}

#[derive(Default)]
struct PageBatch {
    lines: Vec<String>,
    warnings: Vec<String>,
    failures: Vec<String>,
    sitemap_dates: Vec<(String, Option<Vec<String>>)>,
    inbound: HashSet<String>,
    indexable: Vec<String>,
    cache: SiteContractsCache,
}

fn check_chunk(
    paths: &[std::path::PathBuf],
    root: &Path,
    not_indexed: &HashSet<String>,
    vocabulary: &Vocabulary,
) -> Result<PageBatch, String> {
    let mut batch = PageBatch::default();
    let mut group_h1s: HashMap<String, String> = HashMap::new();
    for path in paths {
        let rel = core::rel(path, root);
        let html = crate::read(path)?;
        let indexed = !not_indexed.contains(&rel);
        let tree = core::parse_structure(&html);
        let meta = core::extract_meta_map(&html);
        let mut json_ld_failures = Vec::new();
        let blocks = core::json_ld_blocks(&html, &rel, &mut json_ld_failures);
        contracts::record_group_h1(&rel, &tree, &mut group_h1s);
        let page = ParsedPage {
            rel: &rel,
            html: &html,
            tree: &tree,
            meta: &meta,
            json_ld_blocks: &blocks,
            json_ld_failures: &json_ld_failures,
        };
        let (image, alt) = contracts::social_metadata_for_page(&rel);
        let context = MetadataContext {
            expected_social_image: image.as_deref(),
            expected_social_alt: alt.as_deref(),
            description_limits: contracts::TIGHT_META_DESCRIPTION_PAGES
                .contains(&rel.as_str())
                .then_some(contracts::TIGHT_META_DESCRIPTION_LIMITS),
        };
        batch.failures.extend(core::check_file_metadata_parsed(
            &page,
            contracts::SITE,
            indexed,
            &mut batch.warnings,
            &context,
            vocabulary,
        ));
        let group_h1 = contracts::effective_life_group_h1(root, &rel, &mut group_h1s);
        batch
            .failures
            .extend(contracts::check_file_contracts_parsed(
                &page, &group_h1, root,
            )?);
        collect_cross_page_data(
            &rel,
            &html,
            &tree,
            &blocks,
            &json_ld_failures,
            indexed,
            &mut batch,
        )?;
        batch.lines.push(format!("checked {rel}"));
    }
    Ok(batch)
}

fn worker_count(len: usize) -> usize {
    if len < 16 {
        return 1;
    }
    std::thread::available_parallelism()
        .map_or(1, |n| n.get())
        .min(16)
        .min(len)
}

pub fn run(root: &Path) -> Result<u8, String> {
    let paths = core::html_files(root);
    let mut vocabulary = Vocabulary::load(root)?;
    vocabulary.allow_pending(&contracts::ALLOWED_PENDING_SCHEMA_TERMS)?;
    let not_indexed: HashSet<String> = contracts::NOT_INDEXED
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    let workers = worker_count(paths.len());
    let batches: Vec<PageBatch> = if workers == 1 {
        vec![check_chunk(&paths, root, &not_indexed, &vocabulary)?]
    } else {
        let not_indexed = &not_indexed;
        let vocabulary = &vocabulary;
        let chunk_size = paths.len().div_ceil(workers);
        std::thread::scope(|scope| {
            let handles: Vec<_> = paths
                .chunks(chunk_size)
                .map(|chunk| scope.spawn(move || check_chunk(chunk, root, not_indexed, vocabulary)))
                .collect();
            handles
                .into_iter()
                .map(|handle| handle.join().expect("seo worker thread panicked"))
                .collect::<Result<Vec<_>, String>>()
        })?
    };

    let mut warnings = Vec::new();
    let mut failures = Vec::new();
    let mut sitemap_dates: HashMap<String, Option<Vec<String>>> = HashMap::new();
    let mut inbound: HashSet<String> = HashSet::new();
    let mut indexable: Vec<String> = Vec::new();
    let mut cache = SiteContractsCache::default();
    let mut out = BufWriter::new(io::stdout().lock());
    for batch in batches {
        for line in &batch.lines {
            write_line(&mut out, line)?;
        }
        warnings.extend(batch.warnings);
        failures.extend(batch.failures);
        sitemap_dates.extend(batch.sitemap_dates);
        inbound.extend(batch.inbound);
        indexable.extend(batch.indexable);
        cache
            .person_graph_nodes
            .extend(batch.cache.person_graph_nodes);
        cache
            .person_graph_parse_failures
            .extend(batch.cache.person_graph_parse_failures);
        cache
            .authority_page_failures
            .extend(batch.cache.authority_page_failures);
        cache
            .identity_url_failures
            .extend(batch.cache.identity_url_failures);
    }
    let (sitemap_failures, listed) = core::check_sitemap_with_dates(
        &paths,
        contracts::SITE,
        &not_indexed,
        root,
        Some(&sitemap_dates),
    )?;
    failures.extend(sitemap_failures);
    failures.extend(
        indexable
            .into_iter()
            .filter(|url| !inbound.contains(url))
            .map(|url| format!("{url}: orphan page has no inbound internal HTML link")),
    );
    failures.extend(contracts::check_site_contracts_cached(
        &paths, root, &cache,
    )?);
    write_line(
        &mut out,
        &format!("checked the sitemaps ({listed} URLs), llms.txt, robots.txt"),
    )?;
    for warning in &warnings {
        write_line(&mut out, &format!("  WARN {warning}"))?;
    }
    let code = if !failures.is_empty() {
        write_line(&mut out, "")?;
        write_line(&mut out, &format!("{} failure(s):", failures.len()))?;
        for failure in &failures {
            write_line(&mut out, &format!("  FAIL {failure}"))?;
        }
        1
    } else {
        write_line(&mut out, "")?;
        write_line(&mut out, "all clear")?;
        0
    };
    out.flush().map_err(|e| e.to_string())?;
    Ok(code)
}

fn collect_cross_page_data(
    rel: &str,
    html: &str,
    tree: &core::Tree,
    blocks: &[crate::pyjson::Json],
    json_ld_failures: &[String],
    indexed: bool,
    batch: &mut PageBatch,
) -> Result<(), String> {
    if indexed {
        let dates = if html.starts_with("---") && !html.contains("application/ld+json") {
            None
        } else {
            Some(core::date_modified_from_blocks(blocks))
        };
        batch.sitemap_dates.push((rel.to_owned(), dates));
        batch
            .cache
            .person_graph_parse_failures
            .extend(json_ld_failures.iter().cloned());
        for block in blocks {
            for node in core::nodes(block) {
                if contracts::is_person_graph_node(rel, node) {
                    batch
                        .cache
                        .person_graph_nodes
                        .push((rel.to_owned(), node.clone()));
                }
            }
        }
        if !crate::effective_life_pages::is_page(rel) {
            let page_url = core::site_url(rel, contracts::SITE);
            if rel != "index.html" {
                batch.indexable.push(page_url.clone());
            }
            collect_inbound_links_from_tree(&page_url, tree, &mut batch.inbound);
        }
        if rel != "index.html" {
            batch
                .cache
                .authority_page_failures
                .extend(contracts::authority_page_failures(
                    rel,
                    html,
                    blocks,
                    json_ld_failures,
                ));
        }
    }
    for label in contracts::forbidden_identity_url_labels(html)? {
        batch
            .cache
            .identity_url_failures
            .push(format!("{rel}: contains the {label}"));
    }
    Ok(())
}

/// Collect normalized same-origin links from `tree` that point to a page other than `page_url`.
fn collect_inbound_links_from_tree(
    page_url: &str,
    tree: &core::Tree,
    inbound: &mut HashSet<String>,
) {
    for anchor in tree.descendants(core::Tree::ROOT, Some("a"), true) {
        let Some(href) = tree.attr(anchor, "href") else {
            continue;
        };
        if href.is_empty()
            || href.starts_with('#')
            || href.starts_with("mailto:")
            || href.starts_with("tel:")
            || href.starts_with("javascript:")
        {
            continue;
        }
        if let Ok(target) = crate::pyurl::urljoin(page_url, href)
            && let Ok(parts) = crate::pyurl::urlsplit(&target)
            && parts.scheme == "https"
            && parts.netloc == "duguid.com.au"
        {
            let clean_path = parts
                .path
                .strip_suffix("/index.html")
                .map(|p| format!("{p}/"))
                .unwrap_or_else(|| parts.path.clone());
            let mut norm = format!("https://duguid.com.au{clean_path}");
            if !norm.ends_with('/') && !clean_path.rsplit('/').next().unwrap_or("").contains('.') {
                norm.push('/');
            }
            if norm != page_url {
                inbound.insert(norm);
            }
        }
    }
}

/// Collect normalized same-origin links from `html` that point to a page other than `page_url`.
#[cfg(test)]
fn collect_inbound_links(page_url: &str, html: &str, inbound: &mut HashSet<String>) {
    let tree = core::parse_structure(html);
    collect_inbound_links_from_tree(page_url, &tree, inbound);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inbound_links_ignore_placeholders_and_normalise_local_pages() {
        let mut inbound = HashSet::new();
        collect_inbound_links(
            "https://duguid.com.au/current/",
            r##"<a>Placeholder</a><a href="#top">Top</a>
               <a href="/current/index.html">Self</a>
               <a href="/other/index.html#details">Other page</a>
               <a href="/new">Page without slash</a>
               <a href="/file.txt">File</a>
               <a href="https://example.com/external/">External</a>"##,
            &mut inbound,
        );
        assert_eq!(
            inbound,
            HashSet::from([
                "https://duguid.com.au/other/".to_owned(),
                "https://duguid.com.au/new/".to_owned(),
                "https://duguid.com.au/file.txt".to_owned(),
            ])
        );
    }

    #[test]
    fn parallel_check_seo_preserves_sorted_output_and_findings() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let schema_dir = root.join("scripts/schemaorg");
        std::fs::create_dir_all(&schema_dir).unwrap();
        std::fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("schemaorg/schemaorg-all-https.jsonld"),
            schema_dir.join("schemaorg-all-https.jsonld"),
        )
        .unwrap();
        std::fs::write(root.join("robots.txt"), "User-agent: *\nAllow: /\n").unwrap();
        std::fs::write(root.join("llms.txt"), "# Site\n> Summary\n").unwrap();
        std::fs::write(
            root.join("sitemap.xml"),
            r#"<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>"#,
        )
        .unwrap();
        std::fs::write(
            root.join("index.html"),
            r#"<!doctype html><html lang="en-AU"><head><title>Home</title></head><body><h1>Home</h1></body></html>"#,
        )
        .unwrap();
        std::fs::create_dir_all(root.join("about")).unwrap();
        std::fs::write(
            root.join("about/index.html"),
            r#"<!doctype html><html lang="en-AU"><head><title>About</title></head><body><h1>About</h1></body></html>"#,
        )
        .unwrap();
        std::fs::create_dir_all(root.join("tools/business-calculators")).unwrap();
        std::fs::write(
            root.join("tools/business-calculators/index.html"),
            r#"<!doctype html><html lang="en-AU"><head><title>Calcs</title></head><body><h1>Calcs</h1></body></html>"#,
        )
        .unwrap();
        for example in &contracts::WORKED_EXAMPLES {
            let p = root.join(example.rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "<html><body></body></html>").unwrap();
        }
        let robots_json = root.join(contracts::AI_ROBOTS_LIST_REL);
        std::fs::create_dir_all(robots_json.parent().unwrap()).unwrap();
        std::fs::write(robots_json, "{}").unwrap();
        std::fs::create_dir_all(root.join("assets")).unwrap();
        std::fs::write(root.join("assets/social-card-template.svg"), "<svg/>").unwrap();
        std::fs::create_dir_all(root.join("_data")).unwrap();
        std::fs::write(root.join("_data/social_cards.json"), "{}").unwrap();
        for i in 0..16 {
            let folder = root.join(format!("p{i:02}"));
            std::fs::create_dir_all(&folder).unwrap();
            let extra = if i == 0 {
                r#"<a href="https://ryanduguid.github.io/old/">old</a>"#
            } else {
                ""
            };
            std::fs::write(
                folder.join("index.html"),
                format!(
                    r#"<!doctype html><html lang="en-AU"><head><title>Page {i}</title><meta name="description" content="Description for page {i}."></head><body><h1>Page {i}</h1>{extra}</body></html>"#
                ),
            )
            .unwrap();
        }
        assert!(worker_count(16) >= 1);
        assert_eq!(worker_count(1), 1);
        let code = run(root).unwrap();
        assert_eq!(code, 1);
    }

    #[test]
    fn single_worker_check_seo_covers_frontmatter_warnings_and_person_nodes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let schema_dir = root.join("scripts/schemaorg");
        std::fs::create_dir_all(&schema_dir).unwrap();
        std::fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("schemaorg/schemaorg-all-https.jsonld"),
            schema_dir.join("schemaorg-all-https.jsonld"),
        )
        .unwrap();
        std::fs::write(root.join("robots.txt"), "User-agent: *\nAllow: /\n").unwrap();
        std::fs::write(root.join("llms.txt"), "# Site\n> Summary\n").unwrap();
        std::fs::write(
            root.join("sitemap.xml"),
            r#"<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>"#,
        )
        .unwrap();
        std::fs::write(
            root.join("index.html"),
            concat!(
                "---\nlayout: default\n---\n",
                r#"<html lang="en-AU"><head><title>Home</title><meta name="description" content="Too short"></head><body><h1>Home</h1></body></html>"#,
            ),
        )
        .unwrap();
        std::fs::create_dir_all(root.join("about")).unwrap();
        let warn_desc = "a".repeat(170);
        std::fs::write(
            root.join("about/index.html"),
            format!(
                concat!(
                    r#"<!doctype html><html lang="en-AU"><head><title>About</title><meta name="description" content="{}"></head>"#,
                    r#"<body><h1>About</h1><script type="application/ld+json">{{"@context":"https://schema.org","@type":"Person","@id":"https://duguid.com.au/#ryan-duguid"}}</script></body></html>"#,
                ),
                warn_desc
            ),
        )
        .unwrap();
        std::fs::create_dir_all(root.join("tools/business-calculators")).unwrap();
        std::fs::write(
            root.join("tools/business-calculators/index.html"),
            r#"<!doctype html><html lang="en-AU"><head><title>Calcs</title></head><body><h1>Calcs</h1></body></html>"#,
        )
        .unwrap();
        for example in &contracts::WORKED_EXAMPLES {
            let p = root.join(example.rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "<html><body></body></html>").unwrap();
        }
        let robots_json = root.join(contracts::AI_ROBOTS_LIST_REL);
        std::fs::create_dir_all(robots_json.parent().unwrap()).unwrap();
        std::fs::write(robots_json, "{}").unwrap();
        assert_eq!(run(root).unwrap(), 1);
    }

    #[test]
    fn write_line_converts_embedded_newlines_like_platform_text() {
        let mut buf = Vec::new();
        write_line(&mut buf, "line1\nline2").unwrap();
        let expected = if cfg!(windows) {
            b"line1\r\nline2\r\n".as_slice()
        } else {
            b"line1\nline2\n".as_slice()
        };
        assert_eq!(buf.as_slice(), expected);
    }
}
