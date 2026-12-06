// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! scripts/build_agent_skills_manifest.py: build and check .well-known/agent-skills/index.json.
//!
//! The manifest lists every SKILL.md in the release of
//! ryanduguid/australian-accounting-skills that `_data/skills_release.json` records, with
//! its name, description, a URL that serves the exact bytes and a sha256 digest of them.
//! `--write` reads the release from GitHub, refuses it unless its tag resolves to the
//! recorded commit and holds the recorded number of skills, and rewrites the manifest;
//! `--check` validates the committed manifest offline, which is what the site checks run.
use crate::py;
use crate::pyargs::{Parsed, Parser};
use crate::pyjson::{self, Dump, Json};
use crate::pyobj::type_name;
use crate::pyre::{M, re};
use crate::skills_release::{self, SkillsRelease};
use std::path::{Path, PathBuf};
use std::time::Duration;

const REPOSITORY: &str = "ryanduguid/australian-accounting-skills";
const SKILLS_DIR: &str = ".claude/skills";
const FORMAT: &str = "duguid.com.au/agent-skills-index/1";
/// The `$schema` identifier of Agent Skills Discovery v0.2.0
/// (github.com/cloudflare/agent-skills-discovery-rfc), whose clients must ignore the
/// fields it does not define.
const DISCOVERY_SCHEMA: &str = "https://schemas.agentskills.io/discovery/0.2.0/schema.json";
const NAME_PATTERN: &str = r"^[a-z0-9]+(?:-[a-z0-9]+)*$";
const DIGEST_PATTERN: &str = r"^sha256:[0-9a-f]{64}$";
const COMMIT_PATTERN: &str = r"^[0-9a-f]{40}$";
const USER_AGENT: &str = "duguid.com.au manifest build";
const PARSER: Parser = Parser {
    prog: "site-tools build_agent_skills_manifest",
    usage: include_str!("help/build_agent_skills_manifest.usage"),
    help: include_str!("help/build_agent_skills_manifest.txt"),
    flags: &["--write", "--check"],
    exclusive: &["--write", "--check"],
    required: true,
};

type Result<T> = std::result::Result<T, String>;
/// Reads one URL; `run` passes the network fetch, the tests a fixed table.
type Fetch<'a> = &'a dyn Fn(&str) -> Result<Vec<u8>>;

/// The manifest path as Python holds it, `ROOT / ".well-known" / "agent-skills" / "index.json"`.
fn manifest_path(root: &Path) -> PathBuf {
    py::resolve(root)
        .join(".well-known")
        .join("agent-skills")
        .join("index.json")
}

fn manifest_rel() -> String {
    [".well-known", "agent-skills", "index.json"].join(std::path::MAIN_SEPARATOR_STR)
}

/// The skills README's release route, checked out at the recorded commit.
fn install_commands(commit: &str) -> Vec<String> {
    vec![
        format!("git clone https://github.com/{REPOSITORY}.git accounting-skills-release"),
        format!("git -C accounting-skills-release checkout --detach {commit}"),
        "npx --yes skills@1.5.22 add ./accounting-skills-release --agent codex claude-code --skill '*' --yes --copy".into(),
    ]
}

/// URLs pin the commit, not the tag: a tag can be moved, a commit cannot.
fn raw_prefix(commit: &str) -> String {
    format!("https://raw.githubusercontent.com/{REPOSITORY}/{commit}/{SKILLS_DIR}/")
}

/// `value.get(key)` on a decoded value that must be a dict.
fn get(value: &Json, key: &str) -> Result<Option<Json>> {
    match value {
        Json::Object(_) => Ok(value.get(key).cloned()),
        other => Err(format!(
            "AttributeError: '{}' object has no attribute 'get'",
            type_name(other)
        )),
    }
}

fn repr(value: Option<&Json>) -> String {
    value.map_or("None".into(), Json::repr)
}

fn py_str(value: Option<&Json>) -> Result<String> {
    match value {
        None => Ok("None".into()),
        Some(v) => crate::pyformat::py_str(v),
    }
}

fn matches(pattern: &str, value: &str) -> bool {
    re(pattern, 0).match_at(value, 0).is_some()
}

fn check(root: &Path) -> Result<Vec<String>> {
    let release = skills_release::load(root)?;
    let mut failures = Vec::new();
    let path = manifest_path(root);
    let text = match py::read_text(&path) {
        Ok(text) => text,
        Err(py::ReadError::Os(e)) => {
            let error = py::oserror_str(&e, &path.to_string_lossy(), py::OsStyle::Errno);
            return Ok(vec![format!("{}: {error}", manifest_rel())]);
        }
        Err(py::ReadError::Decode(e)) => return Ok(vec![format!("{}: {e}", manifest_rel())]),
    };
    let manifest = match pyjson::loads(&text) {
        Ok(value) => value,
        Err(e) => return Ok(vec![format!("{}: {e}", manifest_rel())]),
    };
    let format = get(&manifest, "format")?;
    if !format
        .as_ref()
        .is_some_and(|f| f.py_eq(&Json::str_obj(FORMAT)))
    {
        failures.push(format!(
            "format is {}, expected {}",
            repr(format.as_ref()),
            py::repr_str(FORMAT)
        ));
    }
    let source = get(&manifest, "source")?.unwrap_or(Json::Object(Vec::new()));
    if !get(&source, "release")?.is_some_and(|r| r.py_eq(&Json::str_obj(&release.tag))) {
        failures.push(format!("source.release is not {}", release.tag));
    }
    let commit = match get(&source, "commit")? {
        Some(Json::Str(commit)) if matches(COMMIT_PATTERN, &commit) => commit,
        _ => {
            failures.push("source.commit is not a 40-character commit sha".into());
            return Ok(failures);
        }
    };
    let install = Json::Array(
        install_commands(&commit)
            .into_iter()
            .map(Json::Str)
            .collect(),
    );
    if !get(&source, "install")?.is_some_and(|i| i.py_eq(&install)) {
        failures.push(
            "source.install is not the clone, checkout and add sequence at source.commit".into(),
        );
    }
    let skills = match get(&manifest, "skills")? {
        Some(Json::Array(skills)) if !skills.is_empty() => skills,
        _ => {
            failures.push("skills must be a non-empty list".into());
            return Ok(failures);
        }
    };
    let mut names: Vec<Option<Json>> = Vec::new();
    for skill in &skills {
        names.push(get(skill, "name")?);
    }
    let mut unique: Vec<&Option<Json>> = Vec::new();
    for name in &names {
        if let Some(Json::Array(_) | Json::Object(_)) = name {
            return Err(format!(
                "TypeError: unhashable type: '{}'",
                type_name(name.as_ref().expect("present"))
            ));
        }
        let same = |other: &&Option<Json>| match (name, other) {
            (None, None) => true,
            (Some(a), Some(b)) => a.py_eq(b),
            _ => false,
        };
        if !unique.iter().any(same) {
            unique.push(name);
        }
    }
    if unique.len() != names.len() {
        failures.push("skill names repeat".into());
    }
    for skill in &skills {
        let name = get(skill, "name")?;
        let valid_name = matches!(&name, Some(Json::Str(n)) if matches(NAME_PATTERN, n) && py::char_len(n) <= 64);
        if !valid_name {
            failures.push(format!(
                "{}: name breaks the Agent Skills name rule",
                repr(name.as_ref())
            ));
        }
        let description = get(skill, "description")?;
        let valid_description = matches!(&description, Some(Json::Str(d)) if !py::strip(d).is_empty() && py::char_len(d) <= 1024);
        if !valid_description {
            failures.push(format!(
                "{}: description missing or over 1024 characters",
                py_str(name.as_ref())?
            ));
        }
        let url = format!("{}{}/SKILL.md", raw_prefix(&commit), py_str(name.as_ref())?);
        if !get(skill, "url")?.is_some_and(|u| u.py_eq(&Json::Str(url))) {
            failures.push(format!(
                "{}: url is not the file at the pinned commit",
                py_str(name.as_ref())?
            ));
        }
        if !matches!(get(skill, "digest")?, Some(Json::Str(d)) if matches(DIGEST_PATTERN, &d)) {
            failures.push(format!(
                "{}: digest is not sha256:<64 hex>",
                py_str(name.as_ref())?
            ));
        }
    }
    Ok(failures)
}

fn fetch(url: &str) -> Result<Vec<u8>> {
    crate::fetch::get(url, USER_AGENT, Duration::from_secs(30))
}

fn fetch_json(fetch: Fetch, url: &str) -> Result<Json> {
    pyjson::loads_bytes(&fetch(url)?).map_err(|e| format!("json.decoder.JSONDecodeError: {e}"))
}

/// One scalar frontmatter value; the skills use plain or double-quoted strings.
fn frontmatter_field(text: &str, field: &str) -> Result<String> {
    let head = text.split_once("\n---").map_or(text, |(head, _)| head);
    let pattern = format!(r"^{field}:[ \t]*(.+?)[ \t]*$");
    let Some(found) = re(&pattern, M).search(head) else {
        return Err(format!("ValueError: frontmatter has no {field}"));
    };
    let value = &found[1];
    if value.starts_with('"') && value.ends_with('"') {
        // value[1:-1]: empty for the one-character value `"`.
        let inner = if value.len() >= 2 {
            &value[1..value.len() - 1]
        } else {
            ""
        };
        return Ok(inner.replace("\\\"", "\""));
    }
    Ok(value.to_owned())
}

fn released_skill_names(fetch: Fetch, commit: &str) -> Result<Vec<String>> {
    let tree = fetch_json(
        fetch,
        &format!("https://api.github.com/repos/{REPOSITORY}/git/trees/{commit}?recursive=1"),
    )?;
    if get(&tree, "truncated")?.is_some_and(|t| t.truthy()) {
        return Err("RuntimeError: tree listing truncated".into());
    }
    let prefix = format!("{SKILLS_DIR}/");
    let Some(Json::Array(entries)) = tree.get("tree") else {
        return Err("KeyError: 'tree'".into());
    };
    let mut names = Vec::new();
    for entry in entries {
        let Some(Json::Str(path)) = entry.get("path") else {
            return Err("KeyError: 'path'".into());
        };
        if path.starts_with(&prefix) && path.ends_with("/SKILL.md") {
            let rest = &path[prefix.len()..];
            names.push(rest.split('/').next().unwrap_or("").to_owned());
        }
    }
    names.sort();
    if names.is_empty() {
        return Err("RuntimeError: no SKILL.md files in the release".into());
    }
    Ok(names)
}

/// The commit the release tag points at.
fn release_commit(fetch: Fetch, tag: &str) -> Result<String> {
    let commit = match fetch_json(
        fetch,
        &format!("https://api.github.com/repos/{REPOSITORY}/commits/{tag}"),
    )?
    .get("sha")
    {
        Some(Json::Str(sha)) => sha.clone(),
        Some(other) => {
            return Err(format!(
                "TypeError: expected string, got {}",
                type_name(other)
            ));
        }
        None => return Err("KeyError: 'sha'".into()),
    };
    if !matches(COMMIT_PATTERN, &commit) {
        return Err(format!(
            "ValueError: {tag} did not resolve to a commit: {}",
            py::repr_str(&commit)
        ));
    }
    Ok(commit)
}

/// One skill's manifest entry, read from its released SKILL.md.
fn skill_entry(fetch: Fetch, commit: &str, name: &str) -> Result<Json> {
    let url = format!("{}{name}/SKILL.md", raw_prefix(commit));
    let body = fetch(&url)?;
    let text = py::decode_utf8(&body).map_err(|e| format!("UnicodeDecodeError: {e}"))?;
    if frontmatter_field(&text, "name")? != name {
        return Err(format!(
            "ValueError: {name}: frontmatter name differs from its directory"
        ));
    }
    Ok(Json::Object(vec![
        ("name".into(), Json::str_obj(name)),
        ("type".into(), Json::str_obj("skill-md")),
        (
            "description".into(),
            Json::Str(frontmatter_field(&text, "description")?),
        ),
        ("url".into(), Json::Str(url)),
        (
            "digest".into(),
            Json::Str(format!("sha256:{}", crate::sha256(&body))),
        ),
    ]))
}

/// The manifest's `source` object: where the pinned skills come from.
fn source_entry(release: &SkillsRelease) -> Json {
    let commit = release.commit.as_str();
    let s = Json::str_obj;
    Json::Object(vec![
        (
            "repository".into(),
            Json::Str(format!("https://github.com/{REPOSITORY}")),
        ),
        ("release".into(), s(&release.tag)),
        ("commit".into(), s(commit)),
        ("license".into(), s(&release.license)),
        (
            "install".into(),
            Json::Array(
                install_commands(commit)
                    .into_iter()
                    .map(Json::Str)
                    .collect(),
            ),
        ),
    ])
}

fn build(fetch: Fetch, release: &SkillsRelease) -> Result<(Json, usize)> {
    let commit = release_commit(fetch, &release.tag)?;
    if commit != release.commit {
        return Err(format!(
            "ValueError: {} resolves to {commit}, not the recorded {}",
            release.tag, release.commit
        ));
    }
    let mut skills = Vec::new();
    for name in released_skill_names(fetch, &commit)? {
        skills.push(skill_entry(fetch, &commit, &name)?);
    }
    let count = skills.len();
    if count != release.skills {
        return Err(format!(
            "ValueError: {} has {count} skills, not the recorded {}",
            release.tag, release.skills
        ));
    }
    let s = Json::str_obj;
    let manifest = Json::Object(vec![
        ("$schema".into(), s(DISCOVERY_SCHEMA)),
        ("format".into(), s(FORMAT)),
        ("generated".into(), Json::Str(py::Date::today().isoformat())),
        (
            "publisher".into(),
            Json::Object(vec![
                ("name".into(), s("Ryan Duguid")),
                ("url".into(), s("https://duguid.com.au/")),
            ]),
        ),
        (
            "skill_format".into(),
            s("https://agentskills.io/specification"),
        ),
        ("source".into(), source_entry(release)),
        (
            "note".into(),
            s(concat!(
                "Preparation-only accounting workflows for review by an authorised human. ",
                "Not tax advice and not lodgement. Each url serves the released bytes at ",
                "source.commit; check the digest before use."
            )),
        ),
        ("skills".into(), Json::Array(skills)),
    ]);
    Ok((manifest, count))
}

fn say(text: &str) -> Result<()> {
    crate::print_text(text, false).map_err(|e| e.to_string())
}

pub fn run(root: &Path, args: &[String]) -> Result<u8> {
    run_with(root, args, &fetch)
}

fn run_with(root: &Path, args: &[String], fetch: Fetch) -> Result<u8> {
    let flags = match PARSER.parse(args) {
        Parsed::Flags(flags) => flags,
        Parsed::Exit(code) => return Ok(code),
    };
    if flags.contains(&"--write") {
        let release = skills_release::load(root)?;
        let (manifest, count) = build(fetch, &release)?;
        let path = manifest_path(root);
        let parent = path.parent().expect("a parent");
        std::fs::create_dir_all(parent)
            .map_err(|e| py::oserror_str(&e, &parent.to_string_lossy(), py::OsStyle::Errno))?;
        let text = pyjson::dumps(
            &manifest,
            Dump {
                indent: Some(2),
                ensure_ascii: false,
                ..Dump::default()
            },
        ) + "\n";
        std::fs::write(&path, text)
            .map_err(|e| py::oserror_str(&e, &path.to_string_lossy(), py::OsStyle::Errno))?;
        say(&format!(
            "{} written: {count} skills from {}\n",
            manifest_rel(),
            release.tag
        ))?;
        return Ok(0);
    }
    let failures = check(root)?;
    for failure in &failures {
        say(&format!("agent-skills manifest: {failure}\n"))?;
    }
    if !failures.is_empty() {
        return Ok(1);
    }
    say("agent-skills manifest: checks passed\n")?;
    Ok(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHA: &str = "0123456789abcdef0123456789abcdef01234567";
    const TAG: &str = "v0.9.0";

    fn recorded() -> SkillsRelease {
        SkillsRelease {
            tag: TAG.into(),
            commit: SHA.into(),
            license: "Apache-2.0".into(),
            license_name: "Apache License 2.0".into(),
            skills: 2,
        }
    }

    /// `_data/skills_release.json` for the fixture release under `root`.
    fn record(root: &Path) {
        std::fs::create_dir_all(root.join("_data")).unwrap();
        std::fs::write(
            root.join(skills_release::DATA),
            format!(
                r#"{{"tag": "{TAG}", "commit": "{SHA}", "license": "Apache-2.0", "licenseName": "Apache License 2.0", "skills": 2}}"#
            ),
        )
        .unwrap();
    }

    /// A fresh, empty directory under the system temp folder for one test.
    fn scratch(name: &str) -> PathBuf {
        let dir = Path::new(env!("OUT_DIR")).join(format!(
            "site-tools-agent-skills-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        record(&dir);
        dir
    }

    fn commit_url() -> String {
        format!("https://api.github.com/repos/{REPOSITORY}/commits/{TAG}")
    }

    fn tree_url() -> String {
        format!("https://api.github.com/repos/{REPOSITORY}/git/trees/{SHA}?recursive=1")
    }

    /// A fetch that serves `table` and refuses every other URL as urllib's 404.
    fn table(entries: Vec<(String, String)>) -> impl Fn(&str) -> Result<Vec<u8>> {
        move |url: &str| {
            entries
                .iter()
                .find(|(u, _)| u == url)
                .map(|(_, body)| body.clone().into_bytes())
                .ok_or_else(|| format!("urllib.error.HTTPError: HTTP Error 404: {url}"))
        }
    }

    fn release() -> Vec<(String, String)> {
        let tree = r#"{"truncated": false, "tree": [
            {"path": ".claude/skills/beta/SKILL.md"},
            {"path": ".claude/skills/alpha/SKILL.md"},
            {"path": ".claude/skills/alpha/notes.md"},
            {"path": "README.md"}]}"#;
        vec![
            (commit_url(), format!(r#"{{"sha": "{SHA}"}}"#)),
            (tree_url(), tree.into()),
            (
                format!("{}alpha/SKILL.md", raw_prefix(SHA)),
                "---\nname: alpha\ndescription: \"Says \\\"hi\\\"\"\n---\nBody\n".into(),
            ),
            (
                format!("{}beta/SKILL.md", raw_prefix(SHA)),
                "---\nname: beta\ndescription:   Plain words  \n---\n".into(),
            ),
        ]
    }

    fn args(flag: &str) -> Vec<String> {
        vec![flag.into()]
    }

    #[test]
    fn write_builds_a_manifest_that_check_accepts() {
        let root = scratch("write");
        let fetch = table(release());
        assert_eq!(run_with(&root, &args("--write"), &fetch), Ok(0));
        let written = std::fs::read_to_string(manifest_path(&root)).unwrap();
        let manifest = pyjson::loads(&written).unwrap();
        let skill = |name: &str, description: &str, body: &str| {
            Json::Object(vec![
                ("name".into(), Json::str_obj(name)),
                ("type".into(), Json::str_obj("skill-md")),
                ("description".into(), Json::str_obj(description)),
                (
                    "url".into(),
                    Json::Str(format!("{}{name}/SKILL.md", raw_prefix(SHA))),
                ),
                (
                    "digest".into(),
                    Json::Str(format!("sha256:{}", crate::sha256(body))),
                ),
            ])
        };
        let alpha = "---\nname: alpha\ndescription: \"Says \\\"hi\\\"\"\n---\nBody\n";
        let beta = "---\nname: beta\ndescription:   Plain words  \n---\n";
        assert_eq!(
            manifest.get("skills"),
            Some(&Json::Array(vec![
                skill("alpha", "Says \"hi\"", alpha),
                skill("beta", "Plain words", beta),
            ]))
        );
        assert!(written.ends_with("}\n"));
        assert_eq!(check(&root), Ok(Vec::new()));
        assert_eq!(run_with(&root, &args("--check"), &fetch), Ok(0));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn write_reports_a_manifest_path_it_cannot_create_or_write() {
        let root = scratch("blocked");
        std::fs::write(root.join(".well-known"), "a file, not a folder").unwrap();
        let fetch = table(release());
        let error = run_with(&root, &args("--write"), &fetch).unwrap_err();
        assert!(error.contains("agent-skills"), "{error}");
        std::fs::remove_file(root.join(".well-known")).unwrap();
        std::fs::create_dir_all(manifest_path(&root)).unwrap();
        let error = run_with(&root, &args("--write"), &fetch).unwrap_err();
        assert!(error.contains("index.json"), "{error}");
        std::fs::remove_dir_all(root).unwrap();
    }

    fn with(url: String, body: &str) -> Vec<(String, String)> {
        let mut entries: Vec<_> = release().into_iter().filter(|(u, _)| *u != url).collect();
        entries.push((url, body.into()));
        entries
    }

    #[test]
    fn build_refuses_a_release_that_does_not_resolve_to_a_commit() {
        let cases = [
            (r#"{"sha": 7}"#, "TypeError: expected string, got int"),
            ("{}", "KeyError: 'sha'"),
            (
                r#"{"sha": "v0.4.0"}"#,
                "ValueError: v0.9.0 did not resolve to a commit: 'v0.4.0'",
            ),
        ];
        for (body, expected) in cases {
            let fetch = table(with(commit_url(), body));
            assert_eq!(
                build(&fetch, &recorded()),
                Err(expected.to_owned()),
                "{body}"
            );
        }
        let fetch = table(with(commit_url(), "not json"));
        let error = build(&fetch, &recorded()).unwrap_err();
        assert!(
            error.starts_with("json.decoder.JSONDecodeError: "),
            "{error}"
        );
    }

    #[test]
    fn build_refuses_a_release_other_than_the_recorded_one() {
        let fetch = table(release());
        let moved = SkillsRelease {
            commit: "f".repeat(40),
            ..recorded()
        };
        assert_eq!(
            build(&fetch, &moved),
            Err(format!(
                "ValueError: v0.9.0 resolves to {SHA}, not the recorded {}",
                "f".repeat(40)
            ))
        );
        let fewer = SkillsRelease {
            skills: 3,
            ..recorded()
        };
        assert_eq!(
            build(&fetch, &fewer),
            Err("ValueError: v0.9.0 has 2 skills, not the recorded 3".into())
        );
        let root = Path::new(env!("OUT_DIR")).join("site-tools-agent-skills-unrecorded");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        assert!(
            run_with(&root, &args("--write"), &fetch)
                .unwrap_err()
                .starts_with("_data/skills_release.json: ")
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn build_refuses_a_tree_it_cannot_list_in_full() {
        let cases = [
            (
                r#"{"truncated": true, "tree": []}"#,
                "RuntimeError: tree listing truncated",
            ),
            (r#"{"truncated": false}"#, "KeyError: 'tree'"),
            (r#"{"tree": [{"mode": "100644"}]}"#, "KeyError: 'path'"),
            (
                r#"{"tree": [{"path": "README.md"}]}"#,
                "RuntimeError: no SKILL.md files in the release",
            ),
        ];
        for (body, expected) in cases {
            let fetch = table(with(tree_url(), body));
            assert_eq!(
                build(&fetch, &recorded()),
                Err(expected.to_owned()),
                "{body}"
            );
        }
        let error = build(&table(with(tree_url(), "[")), &recorded()).unwrap_err();
        assert!(
            error.starts_with("json.decoder.JSONDecodeError: "),
            "{error}"
        );
    }

    #[test]
    fn build_refuses_a_skill_whose_frontmatter_disagrees_with_its_folder() {
        let alpha = format!("{}alpha/SKILL.md", raw_prefix(SHA));
        let fetch = table(with(
            alpha.clone(),
            "---\nname: gamma\ndescription: x\n---\n",
        ));
        assert_eq!(
            build(&fetch, &recorded()),
            Err("ValueError: alpha: frontmatter name differs from its directory".into())
        );
        let fetch = table(with(alpha.clone(), "---\nname: alpha\n---\n"));
        assert_eq!(
            build(&fetch, &recorded()),
            Err("ValueError: frontmatter has no description".into())
        );
        let invalid = [(alpha.clone(), vec![0xff_u8])];
        let fetch = move |url: &str| {
            invalid
                .iter()
                .find(|(u, _)| u == url)
                .map(|(_, b)| b.clone())
                .map_or_else(|| table(release())(url), Ok)
        };
        assert!(
            build(&fetch, &recorded())
                .unwrap_err()
                .starts_with("UnicodeDecodeError: ")
        );
        let fetch = table(release().into_iter().filter(|(u, _)| *u != alpha).collect());
        assert_eq!(
            build(&fetch, &recorded()),
            Err(format!("urllib.error.HTTPError: HTTP Error 404: {alpha}"))
        );
    }

    #[test]
    fn frontmatter_field_reads_plain_and_quoted_values_before_the_body() {
        let text = "---\nname: \"\"\nshort: \"\nplain: words here\n---\nlater: body\n";
        assert_eq!(frontmatter_field(text, "name"), Ok(String::new()));
        assert_eq!(frontmatter_field(text, "short"), Ok(String::new()));
        assert_eq!(frontmatter_field(text, "plain"), Ok("words here".into()));
        assert_eq!(
            frontmatter_field(text, "later"),
            Err("ValueError: frontmatter has no later".into())
        );
    }

    #[test]
    fn fetch_reports_an_unreachable_host_as_a_urlerror() {
        // Port 9 on loopback (discard) has no listener on a test machine.
        let error = fetch("http://127.0.0.1:9/").unwrap_err();
        assert!(error.starts_with("urllib.error.URLError: "), "{error}");
    }

    #[test]
    fn check_treats_two_missing_names_as_a_repeat() {
        let root = scratch("names");
        let fetch = table(release());
        run_with(&root, &args("--write"), &fetch).unwrap();
        let path = manifest_path(&root);
        // `skills` is the manifest's last key, so everything from it on is replaced.
        let written = std::fs::read_to_string(&path).unwrap();
        let (head, _) = written.split_once(r#""skills": "#).unwrap();
        let skills = r#"[{"description": "a"}, {"description": "b"}, {"name": "c"}]"#;
        std::fs::write(&path, format!("{head}\"skills\": {skills}\n}}\n")).unwrap();
        let failures = check(&root).unwrap();
        assert!(
            failures.contains(&"skill names repeat".to_owned()),
            "{failures:?}"
        );
        let one_missing = failures.iter().filter(|f| f.starts_with("None: ")).count();
        assert!(one_missing >= 2, "{failures:?}");
        std::fs::remove_dir_all(root).unwrap();
    }
}
