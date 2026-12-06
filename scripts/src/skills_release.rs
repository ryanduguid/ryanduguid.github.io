// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! check_skills_release: the Australian Accounting Skills release recorded in
//! `_data/skills_release.json` (tag, licence and skill count) must be the one every built
//! output states as current: the AI tools guide and the subcontract ledger page (visible
//! text and JSON-LD), their `index.txt` mirrors, `llms.txt` and its `.well-known` copy,
//! `llms-full.txt` and its parts, and the agent-skills manifest. Each output must carry every
//! current-release statement expected of it. An element marked `data-skills-history` is a
//! dated record, such as a pinned evaluation, and is exempt.
use regex::Regex;
use serde_json::Value;
use std::path::Path;

pub const DATA: &str = "_data/skills_release.json";
const REPOSITORY_URL: &str = "https://github.com/ryanduguid/australian-accounting-skills";
const GUIDE: &str = "tools/australian-tax-ai-agents/index.html";
const LEDGER: &str = "tools/subcontractor-ledgers/index.html";
const GUIDE_MIRROR: &str = "tools/australian-tax-ai-agents/index.txt";
const LEDGER_MIRROR: &str = "tools/subcontractor-ledgers/index.txt";
const INDEXES: [&str; 2] = ["llms.txt", ".well-known/llms.txt"];
const FULL: &str = "llms-full.txt";
const MANIFEST: &str = ".well-known/agent-skills/index.json";
const HISTORY: &str = "data-skills-history";

/// A current-release statement: its name and a pattern whose `tag`, `count`, `licence` (name)
/// and `spdx` groups must each equal the recorded release. Each group takes whatever stands
/// in the fact's place, so a stale value fails rather than leaving the statement unmatched.
/// Visible text puts a space where a tag was, so a link may leave one before punctuation.
type Statement = (&'static str, &'static str);
/// The one sentence current-release copy uses, so a stale copy cannot hide in rewording.
const CLAIM: Statement = (
    "current release",
    concat!(
        r"The\s+current\s+Australian\s+Accounting\s+Skills\s+release\s+is\s+",
        r"(?P<tag>v\d+\.\d+\.\d+)\s*,\s+published\s+on\s+[^,]+,\s+with\s+(?P<count>\d+)\s+",
        r"workflows\s+under\s+the\s+(?P<licence>.+?)\s*(?:[,;]|\.(?:\s|$))"
    ),
);
const INSTALL_SIZE: Statement = (
    "install size",
    concat!(
        r"This\s+installs\s+the\s+(?P<count>\d+)\s+workflows\s+in\s+(?P<tag>v\d+\.\d+\.\d+)\s+",
        r"under\s+the\s+(?P<licence>.+?)\s*\.(?:\s|$)"
    ),
);
/// The stable install command; site_contracts holds the rest of its form.
const CLONE: Statement = (
    "clone command",
    r"git\s+clone\s+--branch\s+(?P<tag>\S+)\s+--depth\s+1\s+https://github\.com/ryanduguid/australian-accounting-skills\.git\b",
);
const PLUGINS: Statement = (
    "plugin commands",
    r"plugin\s+commands\s+pinned\s+to\s+(?P<tag>v\d+\.\d+\.\d+)",
);
const DEVELOPMENT: Statement = (
    "development install",
    r"ahead\s+of\s+the\s+(?P<tag>v\d+\.\d+\.\d+)\s+release",
);
const PINNED: Statement = (
    "pinned tag",
    r"the\s+skills\s+to\s+the\s+(?P<tag>v\d+\.\d+\.\d+)\s+tag\b",
);
const LEDGER_ADOPT: Statement = (
    "ledger Adopt",
    r"Use\s+Adopt\s+for\s+the\s+(?P<tag>v\d+\.\d+\.\d+)\s+installation",
);
const INDEX_ADOPT: Statement = ("Adopt", r"Adopt\s+installs\s+(?P<tag>v\d+\.\d+\.\d+)");
const MANIFEST_LINE: Statement = (
    "manifest",
    concat!(
        r"the\s+(?P<count>\d+)\s+released\s+SKILL\.md\s+files\s+of\s+australian-accounting-skills\s+",
        r"(?P<tag>v\d+\.\d+\.\d+)\s+under\s+(?P<spdx>[A-Za-z0-9.+-]*[A-Za-z0-9+])"
    ),
);
const GUIDE_FACTS: [Statement; 6] = [CLAIM, INSTALL_SIZE, CLONE, PLUGINS, DEVELOPMENT, PINNED];
const LEDGER_FACTS: [Statement; 2] = [CLAIM, LEDGER_ADOPT];
const INDEX_FACTS: [Statement; 3] = [CLAIM, INDEX_ADOPT, MANIFEST_LINE];
/// `llms-full` carries both pages.
const FULL_FACTS: [Statement; 7] = [
    CLAIM,
    INSTALL_SIZE,
    CLONE,
    PLUGINS,
    DEVELOPMENT,
    PINNED,
    LEDGER_ADOPT,
];
/// Each page, the statements it must carry, and whether its JSON-LD must describe the skills.
const PAGES: [(&str, &[Statement], bool); 2] =
    [(GUIDE, &GUIDE_FACTS, false), (LEDGER, &LEDGER_FACTS, true)];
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
/// Only the attribute marks an element; the words elsewhere strip nothing.
fn without_history(html: &str) -> String {
    let marked = Regex::new(&format!(
        r"<([A-Za-z][A-Za-z0-9]*)\s[^>]*?\b{HISTORY}[\s=/>]"
    ))
    .expect("the history pattern");
    let mut out = html.to_owned();
    while let Some(found) = marked.captures(&out) {
        let start = found.get(0).expect("the whole match").start();
        let name = found[1].to_owned();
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

/// Each `statement` in `text` checked against `release`; how many there are.
fn statements(
    rel: &str,
    text: &str,
    (name, pattern): Statement,
    release: &SkillsRelease,
    failures: &mut Vec<String>,
) -> usize {
    let count = release.skills.to_string();
    let facts = [
        ("tag", "release", release.tag.as_str()),
        ("count", "workflow count", count.as_str()),
        ("licence", "licence", release.license_name.as_str()),
        ("spdx", "licence", release.license.as_str()),
    ];
    let mut stated = 0;
    for found in Regex::new(pattern)
        .expect("a statement pattern")
        .captures_iter(text)
    {
        stated += 1;
        for (group, what, expected) in facts {
            if let Some(given) = found.name(group)
                && given.as_str() != expected
            {
                failures.push(format!(
                    "{rel}: {name} statement gives {what} {}, not {expected}",
                    given.as_str()
                ));
            }
        }
    }
    stated
}

/// Every statement in `facts` appears in `text` and agrees with `release`.
fn require(
    rel: &str,
    text: &str,
    facts: &[Statement],
    release: &SkillsRelease,
    failures: &mut Vec<String>,
) {
    for &statement in facts {
        if statements(rel, text, statement, release, failures) == 0 {
            failures.push(format!("{rel}: no {} statement", statement.0));
        }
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

/// The JSON-LD software entries for the skills repository, checked; how many there are.
/// A current-release sentence in any JSON-LD string is checked too.
fn json_ld(rel: &str, html: &str, release: &SkillsRelease, failures: &mut Vec<String>) -> usize {
    let block = Regex::new(r#"(?s)<script type="?application/ld\+json"?>(.*?)</script>"#)
        .expect("the JSON-LD pattern");
    let mut entries = 0;
    for found in block.captures_iter(html) {
        if let Some(value) = json(&format!("{rel} JSON-LD"), &found[1], failures) {
            entries += software(&format!("{rel} JSON-LD"), &value, release, failures);
        }
    }
    entries
}

fn software(
    rel: &str,
    value: &Value,
    release: &SkillsRelease,
    failures: &mut Vec<String>,
) -> usize {
    match value {
        Value::Array(items) => items
            .iter()
            .map(|item| software(rel, item, release, failures))
            .sum(),
        Value::Object(map) => {
            let repository = map.get("codeRepository").and_then(Value::as_str);
            let mut entries = 0;
            if repository.is_some_and(|url| url.starts_with(&format!("{REPOSITORY_URL}/"))) {
                entries = 1;
                let version = release.tag.trim_start_matches('v');
                if map.get("softwareVersion").and_then(Value::as_str) != Some(version) {
                    failures.push(format!("{rel}: softwareVersion is not {version}"));
                }
                let license = format!("{REPOSITORY_URL}/blob/{}/LICENSE", release.tag);
                if map.get("license").and_then(Value::as_str) != Some(license.as_str()) {
                    failures.push(format!("{rel}: license is not {license}"));
                }
            }
            entries
                + map
                    .values()
                    .map(|item| software(rel, item, release, failures))
                    .sum::<usize>()
        }
        Value::String(text) => {
            statements(rel, text, CLAIM, release, failures);
            0
        }
        _ => 0,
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
    for (rel, facts, described) in PAGES {
        if let Some(html) = read(root, rel, failures) {
            let current = without_history(&html);
            let text = crate::seo_core::visible_text(&current);
            require(rel, &text, facts, release, failures);
            stale_mentions(rel, &current, release, failures);
            if json_ld(rel, &html, release, failures) == 0 && described {
                failures.push(format!(
                    "{rel} JSON-LD: no software entry for {REPOSITORY_URL}"
                ));
            }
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
    for (rel, facts) in [
        (GUIDE_MIRROR, &GUIDE_FACTS[..]),
        (LEDGER_MIRROR, &LEDGER_FACTS[..]),
        (FULL, &FULL_FACTS[..]),
        (INDEXES[0], &INDEX_FACTS[..]),
        (INDEXES[1], &INDEX_FACTS[..]),
    ] {
        if let Some(text) = read(root, rel, &mut failures) {
            require(rel, &text, facts, &release, &mut failures);
            if rel == GUIDE_MIRROR || INDEXES.contains(&rel) {
                stale_mentions(rel, &text, &release, &mut failures);
            }
        }
    }
    full_parts(root, &release, &mut failures);
    manifest(root, &release, &mut failures);
    Ok(failures)
}

/// The `llms-full-*.txt` parts carry each of `llms-full.txt`'s statements at least once
/// between them, and every one they carry agrees.
fn full_parts(root: &Path, release: &SkillsRelease, failures: &mut Vec<String>) {
    let mut parts: Vec<_> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| name.starts_with("llms-full-") && name.ends_with(".txt"))
        .collect();
    parts.sort();
    let texts: Vec<_> = parts
        .iter()
        .filter_map(|rel| Some((rel, read(root, rel, failures)?)))
        .collect();
    for statement in FULL_FACTS {
        let stated: usize = texts
            .iter()
            .map(|(rel, text)| statements(rel, text, statement, release, failures))
            .sum();
        if stated == 0 {
            failures.push(format!("llms-full-*.txt: no {} statement", statement.0));
        }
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
