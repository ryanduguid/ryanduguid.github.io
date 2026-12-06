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
    for rel in PAGES {
        if let Some(html) = read(root, rel, &mut failures) {
            let current = without_history(&html);
            require_claim(
                rel,
                &crate::seo_core::visible_text(&current),
                &release,
                &mut failures,
            );
            stale_mentions(rel, &current, &release, &mut failures);
            json_ld(rel, &html, &release, &mut failures);
        }
    }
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
    let mut parts: Vec<_> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| name.starts_with("llms-full-") && name.ends_with(".txt"))
        .collect();
    parts.sort();
    let mut stated = 0;
    for rel in &parts {
        if let Some(text) = read(root, rel, &mut failures) {
            stated += claims(rel, &text, &release, &mut failures);
        }
    }
    if stated == 0 {
        failures.push("llms-full-*.txt: no current-release statement".into());
    }
    manifest(root, &release, &mut failures);
    Ok(failures)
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
mod tests {
    use super::*;

    const COMMIT: &str = "db6e4a4c098e80352129899148cd6b79c0e6afd5";
    const STATEMENT: &str = "The current Australian Accounting Skills release is v0.9.0, published on 3 December 2026, with 113 workflows under the Apache License 2.0.";
    const LEDGER: &str = "tools/subcontractor-ledgers/index.html";

    fn page() -> String {
        format!(
            concat!(
                "<main><p>{statement}</p>",
                "<p><span data-skills-history>Release <a href=\"{repo}/releases/tag/v0.4.0\">v0.4.0</a> ",
                "<span>had 65 skills</span>.</span> Install Skills v0.9.0.</p>",
                "<section class=\"preview\" data-skills-history><code>australian-accounting-skills v0.7.0</code>",
                "<section>nested</section></section></main>",
                "<script type=\"application/ld+json\">{{\"@graph\": [{{\"@type\": \"SoftwareSourceCode\",",
                " \"codeRepository\": \"{repo}/tree/main\", \"softwareVersion\": \"0.9.0\",",
                " \"license\": \"{repo}/blob/v0.9.0/LICENSE\", \"version\": 1,",
                " \"description\": \"{statement} JSON-LD\"}}]}}</script>"
            ),
            statement = STATEMENT,
            repo = REPOSITORY_URL
        )
    }

    /// A built site whose outputs all state v0.9.0, 113 skills and Apache-2.0.
    fn site() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let write = |rel: &str, text: &str| {
            let path = dir.path().join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        write(
            DATA,
            &format!(
                r#"{{"tag": "v0.9.0", "commit": "{COMMIT}", "license": "Apache-2.0", "licenseName": "Apache License 2.0", "skills": 113}}"#
            ),
        );
        write(
            "_data/tool_releases.json",
            r#"{"subcontractor-ledgers": {"tag": "v0.9.0"}}"#,
        );
        for rel in PAGES {
            write(rel, &page());
        }
        for rel in [GUIDE_MIRROR, LEDGER_MIRROR, FULL, "llms-full-tools-1.txt"]
            .into_iter()
            .chain(INDEXES)
        {
            write(rel, &format!("Intro\n{STATEMENT}\n"));
        }
        write("llms-full-about-1.txt", "No skills here.\n");
        let skills = vec![serde_json::json!({}); 113];
        write(
            MANIFEST,
            &serde_json::json!({
                "source": {"release": "v0.9.0", "commit": COMMIT, "license": "Apache-2.0"},
                "skills": skills
            })
            .to_string(),
        );
        dir
    }

    fn edit(dir: &Path, rel: &str, from: &str, to: &str) {
        let path = dir.join(rel);
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains(from), "{rel}: {from}");
        std::fs::write(path, text.replacen(from, to, 1)).unwrap();
    }

    fn failures_after(rel: &str, from: &str, to: &str) -> Vec<String> {
        let dir = site();
        edit(dir.path(), rel, from, to);
        check(dir.path()).unwrap()
    }

    #[test]
    fn agreeing_outputs_pass_and_history_is_exempt() {
        let dir = site();
        assert_eq!(check(dir.path()).unwrap(), Vec::<String>::new());
        assert_eq!(run(dir.path()), Ok(0));
    }

    #[test]
    fn each_output_fails_on_each_wrong_fact() {
        let tag = (STATEMENT, &STATEMENT.replace("v0.9.0", "v0.8.2"));
        let count = (STATEMENT, &STATEMENT.replace("113", "112"));
        let licence = (
            STATEMENT,
            &STATEMENT.replace("Apache License 2.0", "MIT License"),
        );
        let text_outputs = [
            GUIDE,
            GUIDE_MIRROR,
            LEDGER_MIRROR,
            FULL,
            "llms-full-tools-1.txt",
        ]
        .into_iter()
        .chain(INDEXES);
        for rel in text_outputs {
            for ((from, to), expected) in [
                (tag, "current release is v0.8.2, not v0.9.0"),
                (count, "current release has 112 workflows, not 113"),
                (
                    licence,
                    "current release licence is the MIT License, not the Apache License 2.0",
                ),
            ] {
                let failures = failures_after(rel, from, to);
                assert!(
                    failures.contains(&format!("{rel}: {expected}")),
                    "{rel}: {failures:?}"
                );
            }
        }
        let ld = format!("{GUIDE} JSON-LD");
        for (from, to, expected) in [
            (
                "\"softwareVersion\": \"0.9.0\"",
                "\"softwareVersion\": \"0.8.2\"",
                "softwareVersion is not 0.9.0".to_owned(),
            ),
            (
                "blob/v0.9.0/LICENSE",
                "blob/v0.4.0/LICENSE",
                format!("license is not {REPOSITORY_URL}/blob/v0.9.0/LICENSE"),
            ),
            (
                "113 workflows under the Apache License 2.0. JSON-LD",
                "65 workflows under the Apache License 2.0. JSON-LD",
                "current release has 65 workflows, not 113".into(),
            ),
        ] {
            let failures = failures_after(GUIDE, from, to);
            assert!(
                failures.contains(&format!("{ld}: {expected}")),
                "{failures:?}"
            );
        }
        for (from, to, expected) in [
            (
                "\"release\":\"v0.9.0\"",
                "\"release\":\"v0.4.0\"",
                "source.release is not v0.9.0".to_owned(),
            ),
            (
                "\"license\":\"Apache-2.0\"",
                "\"license\":\"FSL-1.1-ALv2\"",
                "source.license is not Apache-2.0".into(),
            ),
            ("{},{}", "{}", "lists 112 skills, not 113".into()),
            (
                COMMIT,
                "75b86c77ebc8c926f1f98e5b6389acefee675cd8",
                format!("source.commit is not {COMMIT}"),
            ),
        ] {
            let failures = failures_after(MANIFEST, from, to);
            assert_eq!(failures, vec![format!("{MANIFEST}: {expected}")]);
        }
        assert_eq!(
            failures_after("_data/tool_releases.json", "v0.9.0", "v0.8.2"),
            vec!["_data/tool_releases.json: subcontractor-ledgers tag is not v0.9.0".to_owned()]
        );
    }

    #[test]
    fn a_missing_statement_or_an_unmarked_older_release_fails() {
        for rel in [GUIDE, LEDGER_MIRROR, "llms.txt"] {
            let failures = failures_after(rel, "The current", "The latest");
            assert!(
                failures.contains(&format!("{rel}: no current-release statement")),
                "{failures:?}"
            );
        }
        assert_eq!(
            failures_after("llms-full-tools-1.txt", "The current", "The latest"),
            vec!["llms-full-*.txt: no current-release statement".to_owned()]
        );
        for (rel, from) in [
            (LEDGER, "Install Skills v0.9.0"),
            (GUIDE_MIRROR, "Intro"),
            (".well-known/llms.txt", "Intro"),
        ] {
            let failures = failures_after(rel, from, "Adopt installs Skills v0.4.0");
            assert!(
                failures.contains(&format!(
                    "{rel}: names Australian Accounting Skills v0.4.0 outside a {HISTORY} element"
                )),
                "{failures:?}"
            );
        }
        // The ledger mirror keeps its page's dated records, which lose their markers.
        assert_eq!(
            failures_after(LEDGER_MIRROR, "Intro", "Skills v0.7.0"),
            Vec::<String>::new()
        );
        let failures = failures_after(GUIDE, "<span data-skills-history>", "<span>");
        assert!(
            failures
                .iter()
                .any(|f| f.ends_with("v0.4.0 outside a data-skills-history element"))
        );
    }

    #[test]
    fn unreadable_outputs_and_data_are_reported() {
        let dir = site();
        std::fs::remove_file(dir.path().join(GUIDE)).unwrap();
        std::fs::remove_file(dir.path().join(LEDGER_MIRROR)).unwrap();
        std::fs::write(dir.path().join(MANIFEST), "{").unwrap();
        std::fs::write(dir.path().join("_data/tool_releases.json"), "[").unwrap();
        edit(dir.path(), LEDGER, "{\"@graph\"", "{\"@graph\" oops");
        std::fs::create_dir(dir.path().join("llms-full-zz-1.txt")).unwrap();
        let failures = check(dir.path()).unwrap();
        for prefix in [
            format!("{GUIDE}: "),
            format!("{MANIFEST}: "),
            "_data/tool_releases.json: ".into(),
            format!("{LEDGER} JSON-LD: "),
            "llms-full-zz-1.txt: ".into(),
            format!("{LEDGER_MIRROR}: "),
        ] {
            assert!(
                failures.iter().any(|f| f.starts_with(&prefix)),
                "{prefix}: {failures:?}"
            );
        }
        assert_eq!(run(dir.path()), Ok(1));
        std::fs::remove_file(dir.path().join(MANIFEST)).unwrap();
        assert!(
            check(dir.path())
                .unwrap()
                .iter()
                .any(|f| f.starts_with(&format!("{MANIFEST}: ")))
        );

        for (data, expected) in [
            ("{", "_data/skills_release.json: EOF"),
            (
                r#"{"tag": 1}"#,
                "_data/skills_release.json: tag is not a string",
            ),
            (
                r#"{"tag": "v1.0.0", "commit": "c", "license": "l", "licenseName": "n", "skills": "many"}"#,
                "_data/skills_release.json: skills is not a count",
            ),
        ] {
            std::fs::write(dir.path().join(DATA), data).unwrap();
            assert!(
                load(dir.path()).err().unwrap().starts_with(expected),
                "{data}"
            );
            assert!(run(dir.path()).is_err());
        }
        std::fs::remove_file(dir.path().join(DATA)).unwrap();
        assert!(
            check(dir.path())
                .unwrap_err()
                .starts_with("_data/skills_release.json: ")
        );
    }

    #[test]
    fn history_removal_takes_nested_and_unclosed_elements() {
        assert_eq!(
            without_history("a<div data-skills-history>b<div>c</div>d</div>e"),
            "ae"
        );
        assert_eq!(without_history("a<p data-skills-history>b"), "a");
        assert_eq!(without_history("data-skills-history b"), "");
    }

    #[test]
    fn a_statement_reads_through_the_spaces_a_removed_link_leaves() {
        let dir = site();
        let release = load(dir.path()).unwrap();
        let html = format!(
            "<p>{}</p>",
            STATEMENT
                .replace("v0.9.0,", "<a href=\"/\">v0.9.0</a>,")
                .replace(
                    "Apache License 2.0.",
                    "<a href=\"/\">Apache License 2.0</a>."
                )
        );
        let text = crate::seo_core::visible_text(&html);
        assert!(text.contains("v0.9.0 ,"), "{text}");
        let mut failures = Vec::new();
        assert_eq!(claims("page", &text, &release, &mut failures), 1);
        assert_eq!(failures, Vec::<String>::new());
    }
}
