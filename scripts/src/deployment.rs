// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Offline checks for a Pages artifact and its published revision.
use crate::effective_life_pages::{INDEXNOW_KEY, ORIGIN, SITEMAP_REL};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

const SITEMAP_NS: &str = "http://www.sitemaps.org/schemas/sitemap/0.9";
const LIMIT: usize = 10_000;

pub fn check(args: &[String]) -> Result<u8, String> {
    let [file, commit] = args else {
        return Err("usage: site-tools check_deployment FILE COMMIT".into());
    };
    let marker: serde_json::Value = serde_json::from_str(&crate::read(Path::new(file))?)
        .map_err(|error| format!("{file}: {error}"))?;
    if commit.is_empty() || marker["sha"].as_str() != Some(commit) {
        return Err(format!("{file}: deployment does not match {commit}"));
    }
    Ok(0)
}

fn dates(root: &Path) -> Result<BTreeMap<String, String>, String> {
    let mut dates = BTreeMap::<String, String>::new();
    for rel in ["sitemap.xml", SITEMAP_REL] {
        let xml = crate::read(&root.join(rel))?;
        let doc = roxmltree::Document::parse(&xml).map_err(|error| format!("{rel}: {error}"))?;
        let mut nodes = doc
            .root_element()
            .children()
            .filter(|node| node.has_tag_name((SITEMAP_NS, "url")))
            .peekable();
        if nodes.peek().is_none() {
            return Err(format!("Empty or invalid sitemap: {rel}"));
        }
        for node in nodes {
            let value = |name: &str| {
                node.children()
                    .find(|child| child.has_tag_name((SITEMAP_NS, name)))
                    .and_then(|child| child.text())
                    .unwrap_or_default()
                    .trim()
            };
            let loc = value("loc");
            if loc
                .strip_prefix(ORIGIN)
                .is_some_and(|path| path.starts_with('/'))
            {
                let date = value("lastmod");
                let latest = dates.entry(loc.to_owned()).or_default();
                if date > latest.as_str() {
                    date.clone_into(latest);
                }
            }
        }
    }
    Ok(dates)
}

/// Whether a page's text copy differs from the one that was live. A page without a
/// readable copy on both sides is left to its sitemap date.
fn text_changed(temp: &Path, url: &str) -> bool {
    let page = url.trim_start_matches(ORIGIN).trim_start_matches('/');
    let copy = |side: &str| crate::read(&temp.join(side).join(page).join("index.txt"));
    matches!((copy("previous"), copy("validated-site")), (Ok(old), Ok(new)) if old != new)
}

pub fn batches(args: &[String]) -> Result<u8, String> {
    let [directory] = args else {
        return Err("usage: site-tools indexnow_batches DIR".into());
    };
    let temp = Path::new(directory);
    let site = temp.join("validated-site");
    let name = format!("{INDEXNOW_KEY}.txt");
    if crate::read(&site.join(&name))?.trim() != INDEXNOW_KEY {
        return Err("IndexNow verification file does not match its name".into());
    }
    let previous = dates(&temp.join("previous"))?;
    let current = dates(&site)?;
    let changes: BTreeSet<_> = previous
        .keys()
        .chain(current.keys())
        .filter(|url| previous.get(*url) != current.get(*url) || text_changed(temp, url))
        .collect();
    if changes.is_empty() {
        let _ = crate::print_text("IndexNow: 0 URLs submitted\n", false);
    }
    let urls: Vec<_> = changes.into_iter().collect();
    for (index, batch) in urls.chunks(LIMIT).enumerate() {
        let payload = serde_json::json!({
            "host": ORIGIN.trim_start_matches("https://"),
            "key": INDEXNOW_KEY,
            "keyLocation": format!("{ORIGIN}/{name}"),
            "urlList": batch,
        });
        let file = temp.join(format!("indexnow-{}.json", index * LIMIT));
        std::fs::write(&file, payload.to_string())
            .map_err(|e| format!("{}: {e}", file.display()))?;
    }
    Ok(0)
}

#[cfg(test)]
mod tests;
