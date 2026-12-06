// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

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
}

#[test]
fn json_ld_fails_on_each_wrong_fact() {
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
}

#[test]
fn the_manifest_and_release_data_fail_on_each_wrong_fact() {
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
}

#[test]
fn bad_release_data_is_an_error() {
    let dir = site();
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
