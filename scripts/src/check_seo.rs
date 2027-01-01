// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Discover pages, run SEO checks and report their results.
use crate::schema_vocab::Vocabulary;
use crate::seo_core::{self as core, MetadataContext};
use crate::site_contracts as contracts;
use std::collections::HashSet;
use std::path::Path;

fn say(line: &str) -> Result<(), String> {
    crate::print_text(&format!("{line}\n"), false).map_err(|e| e.to_string())
}

// A separate buffer per chunk keeps diagnostics and the first reported error
// in input order even when the workers finish out of order.
fn check_in_order<T: Sync, R: Send>(
    pages: &[T],
    workers: usize,
    check: impl Fn(&T) -> R + Sync,
) -> Vec<R> {
    let chunks = pages.chunks(pages.len().div_ceil(workers).max(1));
    std::thread::scope(|scope| {
        let check = &check;
        let mut jobs = Vec::with_capacity(chunks.len());
        for (i, chunk) in chunks.enumerate() {
            let run = move || -> Vec<_> { chunk.iter().map(check).collect() };
            // Keep one chunk on this thread. It also covers any worker the OS refuses.
            let worker = if i == 0 {
                None
            } else {
                std::thread::Builder::new().spawn_scoped(scope, run).ok()
            };
            jobs.push((run, worker));
        }
        jobs.into_iter()
            .flat_map(|(run, worker)| match worker {
                Some(handle) => handle.join().expect("a worker panicked"),
                None => run(),
            })
            .collect()
    })
}

fn check_pages(
    paths: &[std::path::PathBuf],
    root: &Path,
    not_indexed: &HashSet<String>,
) -> Result<(Vec<String>, Vec<String>), String> {
    let mut vocabulary = Vocabulary::load(root)?;
    vocabulary.allow_pending(&contracts::ALLOWED_PENDING_SCHEMA_TERMS)?;
    let mut warnings = Vec::new();
    let mut failures = Vec::new();
    let workers = std::thread::available_parallelism()
        .map_or(1, usize::from)
        .min(4);
    let results = check_in_order(paths, workers, |path| -> Result<_, String> {
        let rel = core::rel(path, root);
        let (image, alt) = contracts::social_metadata_for_page(&rel);
        let context = MetadataContext {
            expected_social_image: image.as_deref(),
            expected_social_alt: alt.as_deref(),
            description_limits: contracts::TIGHT_META_DESCRIPTION_PAGES
                .contains(&rel.as_str())
                .then_some(contracts::TIGHT_META_DESCRIPTION_LIMITS),
        };
        let mut warnings = Vec::new();
        let mut failures = core::check_file_metadata(
            path,
            contracts::SITE,
            not_indexed,
            &mut warnings,
            &context,
            &vocabulary,
            root,
        )?;
        failures.extend(contracts::check_file_contracts(path, root)?);
        Ok((rel, warnings, failures))
    });
    for result in results {
        let (rel, page_warnings, page_failures) = result?;
        warnings.extend(page_warnings);
        failures.extend(page_failures);
        say(&format!("checked {rel}"))?;
    }
    Ok((warnings, failures))
}

pub fn run(root: &Path) -> Result<u8, String> {
    let paths = core::html_files(root);
    let not_indexed: HashSet<String> = contracts::NOT_INDEXED
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    let (warnings, mut failures) = check_pages(&paths, root, &not_indexed)?;
    let (sitemap_failures, listed) =
        core::check_sitemap(&paths, contracts::SITE, &not_indexed, root)?;
    failures.extend(sitemap_failures);
    failures.extend(check_orphan_pages(&paths, &not_indexed, root)?);
    failures.extend(contracts::check_site_contracts(&paths, root)?);
    say(&format!(
        "checked the sitemaps ({listed} URLs), llms.txt, robots.txt"
    ))?;
    for warning in &warnings {
        say(&format!("  WARN {warning}"))?;
    }
    if !failures.is_empty() {
        say(&format!("\n{} failure(s):", failures.len()))?;
        for failure in &failures {
            say(&format!("  FAIL {failure}"))?;
        }
        return Ok(1);
    }
    say("\nall clear")?;
    Ok(0)
}

/// Collect normalized same-origin links from `html` that point to a page other than `page_url`.
fn collect_inbound_links(page_url: &str, html: &str, inbound: &mut HashSet<String>) {
    let tree = core::parse_structure(html);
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

/// Fail when any indexable core page other than the homepage has zero inbound HTML links.
fn check_orphan_pages(
    paths: &[std::path::PathBuf],
    not_indexed: &HashSet<String>,
    root: &Path,
) -> Result<Vec<String>, String> {
    let mut inbound: HashSet<String> = HashSet::new();
    let mut indexable: Vec<String> = Vec::new();
    for path in paths {
        let rel = core::rel(path, root);
        if crate::effective_life_pages::is_page(&rel) || not_indexed.contains(&rel) {
            continue;
        }
        let page_url = core::site_url(&rel, contracts::SITE);
        if rel != "index.html" {
            indexable.push(page_url.clone());
        }
        let html = crate::read(path)?;
        collect_inbound_links(&page_url, &html, &mut inbound);
    }
    let failures = indexable
        .into_iter()
        .filter(|url| !inbound.contains(url))
        .map(|url| format!("{url}: orphan page has no inbound internal HTML link"))
        .collect();
    Ok(failures)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_worker_stays_on_the_calling_thread_and_two_use_another() {
        let caller = std::thread::current().id();
        let ids = check_in_order(&[1, 2, 3], 1, |_| std::thread::current().id());
        assert_eq!(ids, [caller; 3]);
        let ids = check_in_order(&[(), ()], 2, |()| std::thread::current().id());
        assert_ne!(ids[0], ids[1]);
    }

    #[test]
    fn page_results_keep_input_order_across_uneven_chunks_and_errors() {
        let pages = [Ok(3), Err("first"), Ok(1), Err("second"), Ok(2)];
        for workers in [1, 2, 4, 8] {
            assert_eq!(check_in_order(&pages, workers, |page| *page), pages);
        }
        assert!(check_in_order(&pages[..0], 2, |page| *page).is_empty());
    }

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
}
