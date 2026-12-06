// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! check_skills_release: the Australian Accounting Skills release recorded in
//! `_data/skills_release.json` (tag, licence and skill count) must be the one every built
//! output states as current: the AI tools guide and the subcontract ledger page (visible
//! text and JSON-LD), their `index.txt` mirrors, `llms.txt` and its `.well-known` copy,
//! `llms-full.txt` and its parts, and the agent-skills manifest. An element marked
//! `data-skills-history` is a dated record, such as a pinned evaluation, and is exempt.
use regex::Regex;
use serde_json::Value;
use std::path::Path;

pub const DATA: &str = "_data/skills_release.json";
const REPOSITORY_URL: &str = "https://github.com/ryanduguid/australian-accounting-skills";
const GUIDE: &str = "tools/australian-tax-ai-agents/index.html";
const PAGES: [&str; 2] = [GUIDE, "tools/subcontractor-ledgers/index.html"];
const GUIDE_MIRROR: &str = "tools/australian-tax-ai-agents/index.txt";
const LEDGER_MIRROR: &str = "tools/subcontractor-ledgers/index.txt";
const INDEXES: [&str; 2] = ["llms.txt", ".well-known/llms.txt"];
const FULL: &str = "llms-full.txt";
const MANIFEST: &str = ".well-known/agent-skills/index.json";
const HISTORY: &str = "data-skills-history";
/// The one sentence current-release copy uses, so a stale copy cannot hide in rewording.
/// Visible text puts a space where a tag was, so a link may leave one before a comma.
const CLAIM: &str = concat!(
    r"The\s+current\s+Australian\s+Accounting\s+Skills\s+release\s+is\s+(v\d+\.\d+\.\d+)\s*,",
    r"\s+published\s+on\s+[^,]+,\s+with\s+(\d+)\s+workflows\s+under\s+the\s+",
    r"(.+?)\s*(?:[,;]|\.(?:\s|$))"
);
/// A release link or a `skills vX.Y.Z` name.
const MENTION: &str =
    r"(?i)(?:australian-accounting-skills/(?:releases/tag|blob|tree)/|\bskills\s+)(v\d+\.\d+\.\d+)";

pub struct SkillsRelease {
    pub tag: String,
    pub commit: String,
    pub license: String,
    pub license_name: String,
    pub skills: usize,
}

/// The release the site states as current.
pub fn load(root: &Path) -> Result<SkillsRelease, String> {
    let text = std::fs::read_to_string(root.join(DATA)).map_err(|e| format!("{DATA}: {e}"))?;
    let data: Value = serde_json::from_str(&text).map_err(|e| format!("{DATA}: {e}"))?;
    let field = |key: &str| {
        data.get(key)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| format!("{DATA}: {key} is not a string"))
    };
    Ok(SkillsRelease {
        tag: field("tag")?,
        commit: field("commit")?,
        license: field("license")?,
        license_name: field("licenseName")?,
        skills: data
            .get("skills")
            .and_then(Value::as_u64)
            .ok_or_else(|| format!("{DATA}: skills is not a count"))? as usize,
    })
}

fn read(root: &Path, rel: &str, failures: &mut Vec<String>) -> Option<String> {
    std::fs::read_to_string(root.join(rel))
        .map_err(|e| failures.push(format!("{rel}: {e}")))
        .ok()
}

fn json(rel: &str, text: &str, failures: &mut Vec<String>) -> Option<Value> {
    serde_json::from_str(text)
        .map_err(|e| failures.push(format!("{rel}: {e}")))
        .ok()
}

/// The page without each element marked `data-skills-history`, its content included.
fn without_history(html: &str) -> String {
    let mut out = html.to_owned();
    while let Some(marker) = out.find(HISTORY) {
        let start = out[..marker].rfind('<').unwrap_or(0);
        let name: String = out[start + 1..]
            .chars()
            .take_while(char::is_ascii_alphanumeric)
            .collect();
        let tags = Regex::new(&format!(r"(?i)<{name}\b|</{name}\s*>")).expect("a tag pattern");
        let mut depth = 0;
        let mut end = out.len();
        for tag in tags.find_iter(&out[start..]) {
            depth += if tag.as_str().starts_with("</") {
                -1
            } else {
                1
            };
            if depth == 0 {
                end = start + tag.end();
                break;
            }
        }
        out.replace_range(start..end, "");
    }
    out
}

/// Each current-release statement in `text` checked against `release`; how many there are.
fn claims(rel: &str, text: &str, release: &SkillsRelease, failures: &mut Vec<String>) -> usize {
    let claim = Regex::new(CLAIM).expect("the claim pattern");
    let mut count = 0;
    for found in claim.captures_iter(text) {
        count += 1;
        if found[1] != release.tag {
            failures.push(format!(
                "{rel}: current release is {}, not {}",
                &found[1], release.tag
            ));
        }
        if found[2] != release.skills.to_string() {
            failures.push(format!(
                "{rel}: current release has {} workflows, not {}",
                &found[2], release.skills
            ));
        }
        if found[3] != release.license_name {
            failures.push(format!(
                "{rel}: current release licence is the {}, not the {}",
                &found[3], release.license_name
            ));
        }
    }
    count
}

fn require_claim(rel: &str, text: &str, release: &SkillsRelease, failures: &mut Vec<String>) {
    if claims(rel, text, release, failures) == 0 {
        failures.push(format!("{rel}: no current-release statement"));
    }
}

/// Current-release copy names no other release outside a `data-skills-history` element.
fn stale_mentions(rel: &str, text: &str, release: &SkillsRelease, failures: &mut Vec<String>) {
    let mention = Regex::new(MENTION).expect("the mention pattern");
    for found in mention.captures_iter(text) {
        if found[1] != release.tag {
            failures.push(format!(
                "{rel}: names Australian Accounting Skills {} outside a {HISTORY} element",
                &found[1]
            ));
        }
    }
}

/// The JSON-LD software entries for the skills repository, and any statement in its strings.
fn json_ld(rel: &str, html: &str, release: &SkillsRelease, failures: &mut Vec<String>) {
    let block = Regex::new(r#"(?s)<script type="?application/ld\+json"?>(.*?)</script>"#)
        .expect("the JSON-LD pattern");
    for found in block.captures_iter(html) {
        if let Some(value) = json(&format!("{rel} JSON-LD"), &found[1], failures) {
            software(&format!("{rel} JSON-LD"), &value, release, failures);
        }
    }
}

fn software(rel: &str, value: &Value, release: &SkillsRelease, failures: &mut Vec<String>) {
    match value {
        Value::Array(items) => items
            .iter()
            .for_each(|item| software(rel, item, release, failures)),
        Value::Object(map) => {
            let repository = map.get("codeRepository").and_then(Value::as_str);
            if repository.is_some_and(|url| url.starts_with(&format!("{REPOSITORY_URL}/"))) {
                let version = release.tag.trim_start_matches('v');
                if map.get("softwareVersion").and_then(Value::as_str) != Some(version) {
                    failures.push(format!("{rel}: softwareVersion is not {version}"));
                }
                let license = format!("{REPOSITORY_URL}/blob/{}/LICENSE", release.tag);
                if map.get("license").and_then(Value::as_str) != Some(license.as_str()) {
                    failures.push(format!("{rel}: license is not {license}"));
                }
            }
            map.values()
                .for_each(|item| software(rel, item, release, failures));
        }
        Value::String(text) => {
            claims(rel, text, release, failures);
        }
        _ => {}
    }
}

fn manifest(root: &Path, release: &SkillsRelease, failures: &mut Vec<String>) {
    let Some(value) = read(root, MANIFEST, failures).and_then(|t| json(MANIFEST, &t, failures))
    else {
        return;
    };
    for (key, expected) in [
        ("release", &release.tag),
        ("commit", &release.commit),
        ("license", &release.license),
    ] {
        if value["source"][key].as_str() != Some(expected.as_str()) {
            failures.push(format!("{MANIFEST}: source.{key} is not {expected}"));
        }
    }
    let count = value["skills"].as_array().map_or(0, Vec::len);
    if count != release.skills {
        failures.push(format!(
            "{MANIFEST}: lists {count} skills, not {}",
            release.skills
        ));
    }
}

/// The guide and the subcontract ledger page, outside their dated records, and their JSON-LD.
fn pages(root: &Path, release: &SkillsRelease, failures: &mut Vec<String>) {
    for rel in PAGES {
        if let Some(html) = read(root, rel, failures) {
            let current = without_history(&html);
            let text = crate::seo_core::visible_text(&current);
            require_claim(rel, &text, release, failures);
            stale_mentions(rel, &current, release, failures);
            json_ld(rel, &html, release, failures);
        }
    }
}

pub fn check(root: &Path) -> Result<Vec<String>, String> {
    let release = load(root)?;
    let mut failures = Vec::new();
    let releases = "_data/tool_releases.json";
    if let Some(value) =
        read(root, releases, &mut failures).and_then(|t| json(releases, &t, &mut failures))
        && value["subcontractor-ledgers"]["tag"].as_str() != Some(release.tag.as_str())
    {
        failures.push(format!(
            "{releases}: subcontractor-ledgers tag is not {}",
            release.tag
        ));
    }
    pages(root, &release, &mut failures);
    // A mirror loses the history markers, so only the guide's, which has none, is held to
    // naming no other release; build_llms_full --check ties each mirror to its page.
    for rel in [GUIDE_MIRROR, LEDGER_MIRROR, FULL]
        .into_iter()
        .chain(INDEXES)
    {
        if let Some(text) = read(root, rel, &mut failures) {
            require_claim(rel, &text, &release, &mut failures);
            if rel == GUIDE_MIRROR || INDEXES.contains(&rel) {
                stale_mentions(rel, &text, &release, &mut failures);
            }
        }
    }
    full_parts(root, &release, &mut failures);
    manifest(root, &release, &mut failures);
    Ok(failures)
}

/// The `llms-full-*.txt` parts state the release at least once between them.
fn full_parts(root: &Path, release: &SkillsRelease, failures: &mut Vec<String>) {
    let mut parts: Vec<_> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| name.starts_with("llms-full-") && name.ends_with(".txt"))
        .collect();
    parts.sort();
    let mut stated = 0;
    for rel in &parts {
        if let Some(text) = read(root, rel, failures) {
            stated += claims(rel, &text, release, failures);
        }
    }
    if stated == 0 {
        failures.push("llms-full-*.txt: no current-release statement".into());
    }
}

pub fn run(root: &Path) -> Result<u8, String> {
    let release = load(root)?;
    let failures = check(root)?;
    let say = |text: String| crate::print_text(&text, false).map_err(|e| e.to_string());
    for failure in &failures {
        say(format!("skills release: {failure}\n"))?;
    }
    if !failures.is_empty() {
        return Ok(1);
    }
    say(format!(
        "skills release: {}, {} skills and {} agree across the built outputs\n",
        release.tag, release.skills, release.license
    ))?;
    Ok(0)
}

#[cfg(test)]
mod tests;
