// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The content check of the automatic tool release refresh. A read-only job applies the
//! refresh patch to main and runs this before the publish job may push that patch. Each
//! changed file must be one of 5 kinds, or the refresh is refused:
//! - `_data/tool_releases.json`, in which a changed entry may change only its version and
//!   date, the only values the refresh reads from GitHub, and the fields that follow from
//!   them and main's `_data/tools.json` (tag, date label and URL);
//! - a page `apply_tool_releases` stamps, which must equal what it writes from main's
//!   copy and the refreshed snapshot (`llms.txt` apart from its part index);
//! - `_data/tools.json`, which must be main's, or what `carry_licences` writes from main's
//!   copy and the two snapshots when this job reads the licence files from GitHub again;
//! - `scripts/design_baseline.json`, which must be main's, or main's with the JSON-LD of
//!   each page so named pinned from a build of the refresh once all else has passed;
//! - a text mirror `build_llms_full` writes, which the same job then regenerates with
//!   `build_llms_full --check`, as it does the part index of `llms.txt`.

use crate::llms_full::{page_path, with_part_index};
use crate::node;
use crate::source_freshness::{
    Host, SITE_REPOSITORY, STABLE, apply_tool_releases, carry_licences, format_date, is_object_id,
    parse_object, tool_page_paths,
};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

const SNAPSHOT: &str = "_data/tool_releases.json";
const TOOLS: &str = "_data/tools.json";
const BASELINE: &str = "scripts/design_baseline.json";

/// Every way the refreshed snapshot `new` departs from main's `old`: the refresh writes
/// it with `node::stringify`, keeps its entries and their fields in order, and in each
/// entry it changes sets the version and date and derives the rest as the writer does
/// from main's `tools`.
pub fn snapshot_failures(old: Option<&str>, new: &str, tools: &Map<String, Value>) -> Vec<String> {
    let Some(old) = old else {
        return vec![format!(
            "{SNAPSHOT}: a new file; a release refresh only rewrites files main has"
        )];
    };
    let parse = |text: &str| match serde_json::from_str(text) {
        Ok(Value::Object(map)) => Some(map),
        _ => None,
    };
    let (Some(was), Some(now)) = (parse(old), parse(new)) else {
        return vec![format!("{SNAPSHOT}: not a JSON object")];
    };
    let mut failures = Vec::new();
    if new != format!("{}\n", node::stringify(&Value::Object(now.clone()))) {
        failures.push(format!("{SNAPSHOT}: not laid out as the refresh writes it"));
    }
    if !was.keys().eq(now.keys()) {
        failures.push(format!(
            "{SNAPSHOT}: adds, removes or reorders an entry; a release refresh only updates them"
        ));
        return failures;
    }
    // serde_json's map equality ignores key order, which the layout holds to main's.
    let same = |a: &Value, b: &Value| node::stringify(a) == node::stringify(b);
    for ((slug, was), now) in was.iter().zip(now.values()) {
        if same(was, now) {
            continue;
        }
        let at = |what: &str| format!("{SNAPSHOT}: {slug}: {what}");
        let (Value::Object(was), Value::Object(now)) = (was, now) else {
            failures.push(at("not an object"));
            continue;
        };
        if !was.keys().eq(now.keys()) {
            failures.push(at("adds, removes or reorders a field"));
            continue;
        }
        let Some(tool) = tools.get(slug) else {
            failures.push(at("no tool of that name in main's _data/tools.json"));
            continue;
        };
        let text = |key: &str| now.get(key).and_then(Value::as_str).unwrap_or_default();
        let (version, date) = (text("version"), text("date"));
        let mut derived = vec![("dateLabel", format_date(date))];
        match tool.get("tagPrefix") {
            Some(Value::Null) => {
                if !is_object_id(version) {
                    failures.push(at("version is not a 40-character commit"));
                }
                let url = format!("https://github.com/{SITE_REPOSITORY}/commit/{version}");
                derived.push(("url", url));
            }
            prefix => {
                if !STABLE.is_match(version) {
                    failures.push(at("version is not a stable major.minor.patch"));
                }
                let tag = format!("{}{version}", node::template(prefix));
                let repository = node::template(tool.get("repository"));
                let url = format!("https://github.com/{repository}/releases/tag/{tag}");
                derived.extend([("tag", tag), ("url", url)]);
            }
        }
        if date
            .parse::<jiff::civil::Date>()
            .ok()
            .map(|d| d.to_string())
            .as_deref()
            != Some(date)
        {
            failures.push(at("date is not an ISO calendar date"));
        }
        for (key, want) in &derived {
            if now.get(*key).and_then(Value::as_str) != Some(want) {
                failures.push(at(&format!(
                    "{key} is not what the refresh writes for its version, date and tool"
                )));
            }
        }
        let free =
            |key: &str| key == "version" || key == "date" || derived.iter().any(|(k, _)| *k == key);
        failures.extend(
            now.iter()
                .filter(|(key, value)| {
                    !free(key) && !was.get(key.as_str()).is_some_and(|v| same(v, value))
                })
                .map(|(key, _)| {
                    at(&format!(
                        "changes {key}, which a release refresh never writes"
                    ))
                }),
        );
    }
    failures
}

fn bytes(dir: &Path, rel: &str) -> Result<Vec<u8>, String> {
    std::fs::read(dir.join(rel)).map_err(|e| format!("{rel}: {e}"))
}

fn text(dir: &Path, rel: &str) -> Result<String, String> {
    String::from_utf8(bytes(dir, rel)?).map_err(|e| format!("{rel}: {e}"))
}

/// Every way the refresh in `root` departs from its contract, judged against `base`, a
/// checkout of the commit the patch was made from. `changed` lists the files the patch
/// changes, relative to the root and with `/` separators, as Git prints them. `host`
/// reads the licence files and builds the refresh when a licence name is carried.
pub fn refresh_failures(
    root: &Path,
    base: &Path,
    changed: &[String],
    host: &mut dyn Host,
) -> Result<Vec<String>, String> {
    let tools = parse_object(&base.join("_data/tools.json"))?;
    let old = text(base, SNAPSHOT).ok();
    let mut failures = snapshot_failures(old.as_deref(), &text(root, SNAPSHOT)?, &tools);
    if !failures.is_empty() {
        return Ok(failures);
    }

    // Replay the stamp on a copy of main's pages with the refreshed snapshot.
    let snapshot = parse_object(&root.join(SNAPSHOT))?;
    let mut stamped: Vec<String> = [
        "tools/index.html",
        "sitemap.xml",
        "index.html",
        "llms.txt",
        "changelog/index.html",
        "feed.xml",
    ]
    .map(str::to_owned)
    .into();
    stamped.extend(tools.keys().map(|slug| format!("tools/{slug}/index.html")));
    let replay = tempfile::tempdir().map_err(|e| e.to_string())?;
    for rel in &stamped {
        let to = replay.path().join(rel);
        std::fs::create_dir_all(to.parent().expect("a parent")).map_err(|e| e.to_string())?;
        std::fs::copy(base.join(rel), &to).map_err(|e| format!("{rel}: {e}"))?;
    }
    apply_tool_releases(replay.path(), &tools, &snapshot)?;
    for rel in &stamped {
        let same = if rel == "llms.txt" {
            // build_llms_full rewrites the part index, and its --check holds that part.
            let body = |dir: &Path| text(dir, rel).and_then(|t| with_part_index(&t, &[]));
            body(replay.path())? == body(root)?
        } else {
            bytes(replay.path(), rel)? == bytes(root, rel)?
        };
        if !same {
            failures.push(format!(
                "{rel}: not what apply_tool_releases writes from main and the refreshed snapshot"
            ));
        }
    }

    // Anything else must be a text mirror that build_llms_full writes; its --check, run
    // beside this command, regenerates each one from the pages.
    let pages: Vec<PathBuf> = crate::seo_core::sitemap_urls(root)?
        .iter()
        .map(|url| page_path(url, Path::new(""), "index.txt"))
        .collect();
    for rel in changed {
        let mirror = rel == ".well-known/llms.txt"
            || (rel.starts_with("llms-full") && rel.ends_with(".txt") && !rel.contains('/'))
            || pages.iter().any(|page| page == Path::new(rel));
        if ![SNAPSHOT, TOOLS, BASELINE].contains(&rel.as_str()) && !stamped.contains(rel) && !mirror
        {
            failures.push(format!("{rel}: the release refresh never writes it"));
        }
    }

    licence_failures(root, base, &tools, &snapshot, failures, host)
}

/// `failures` and every way the refresh in `root` departs from main's tool data and
/// design baseline, which it may change only to name a licence: `tools` and `snapshot`
/// are main's tool data and the refreshed snapshot.
fn licence_failures(
    root: &Path,
    base: &Path,
    tools: &Map<String, Value>,
    snapshot: &Map<String, Value>,
    mut failures: Vec<String>,
    host: &mut dyn Host,
) -> Result<Vec<String>, String> {
    // Leaving a name for a person is always allowed, so a refresh that names none reads
    // no licence file here and builds nothing.
    let (tool_data, baseline) = (bytes(root, TOOLS)?, text(root, BASELINE)?);
    let (main_tool_data, main_baseline) = (bytes(base, TOOLS)?, text(base, BASELINE)?);
    if tool_data == main_tool_data && baseline == main_baseline {
        return Ok(failures);
    }
    // A name is accepted only where this job, reading the licence files again, carries
    // the same one from main's tool data.
    let mut named = tools.clone();
    let was = parse_object(&base.join(SNAPSHOT)).unwrap_or_default();
    let (carried, left) = carry_licences(&mut named, &was, snapshot, host);
    let expected = if carried.is_empty() {
        main_tool_data
    } else {
        format!("{}\n", node::stringify(&Value::Object(named))).into_bytes()
    };
    if tool_data != expected {
        failures.push(format!(
            "{TOOLS}: not main's with the licence names carry_licences writes from the licence files"
        ));
        failures.extend(left);
    }
    // The baseline may then move only the JSON-LD pins of the pages so named, as a build
    // renders them. Building runs the refreshed tree, so it happens only when nothing
    // above was refused: a path the refresh never writes is turned away unbuilt.
    let pinned = if carried.is_empty() {
        main_baseline
    } else if failures.is_empty() {
        host.build_site(root)?;
        crate::check_design::pin_json_ld(
            &main_baseline,
            &root.join("_site"),
            &tool_page_paths(&carried),
        )?
    } else {
        return Ok(failures);
    };
    if baseline != pinned {
        failures.push(format!(
            "{BASELINE}: not main's with the JSON-LD of each newly named tool page pinned"
        ));
    }
    Ok(failures)
}
