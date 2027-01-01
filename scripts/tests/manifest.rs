// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! build_agent_skills_manifest --check and pin_rates_dataset: the committed manifest
//! passes and is an Agent Skills Discovery v0.2.0 index, a broken one reports each
//! finding as the Python script does, and the pin command keeps its usage contract.
use site_tools::pyjson::{self, Dump, Json};
use std::path::Path;
use std::process::Command;

const MANIFEST: &str = ".well-known/agent-skills/index.json";

fn repository() -> &'static Path {
    Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
}

fn run(root: &Path, args: &[&str]) -> (Option<i32>, String, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .args(args)
        .current_dir(root)
        .env_remove("SITE_ROOT")
        .output()
        .unwrap();
    (
        output.status.code(),
        String::from_utf8(output.stdout)
            .unwrap()
            .replace("\r\n", "\n"),
        String::from_utf8(output.stderr)
            .unwrap()
            .replace("\r\n", "\n"),
    )
}

fn member<'a>(value: &'a mut Json, key: &str) -> &'a mut Json {
    match value {
        Json::Object(pairs) => &mut pairs.iter_mut().find(|(k, _)| k == key).unwrap().1,
        _ => panic!("not an object"),
    }
}

fn skill(manifest: &mut Json, index: usize) -> &mut Json {
    match member(manifest, "skills") {
        Json::Array(items) => &mut items[index],
        _ => panic!("not a list"),
    }
}

#[test]
fn committed_manifest_passes() {
    let (code, stdout, _) = run(repository(), &["build_agent_skills_manifest", "--check"]);
    assert_eq!(code, Some(0), "{stdout}");
    assert_eq!(stdout, "agent-skills manifest: checks passed\n");
}

/// Agent Skills Discovery v0.2.0 (github.com/cloudflare/agent-skills-discovery-rfc):
/// a top-level `$schema` and `skills`, and on every entry `name`, `type`, `description`,
/// `url` and `digest`. Every entry here is a single SKILL.md, so its type is `skill-md`.
#[test]
fn committed_manifest_is_a_discovery_v0_2_0_index() {
    let text = std::fs::read_to_string(repository().join(MANIFEST)).unwrap();
    let index: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        index["$schema"],
        "https://schemas.agentskills.io/discovery/0.2.0/schema.json"
    );
    let skills = index["skills"].as_array().expect("skills is a list");
    assert!(!skills.is_empty());
    for skill in skills {
        for field in ["name", "type", "description", "url", "digest"] {
            assert!(
                skill[field].as_str().is_some_and(|value| !value.is_empty()),
                "{field} missing from {skill}"
            );
        }
        assert_eq!(skill["type"], "skill-md", "{}", skill["name"]);
    }
}

#[test]
fn broken_manifest_reports_each_finding() {
    let site = tempfile::tempdir().unwrap();
    std::fs::write(site.path().join("_config.yml"), "").unwrap();
    std::fs::create_dir_all(site.path().join(".well-known/agent-skills")).unwrap();
    std::fs::create_dir(site.path().join("scripts")).unwrap();
    let text = std::fs::read_to_string(repository().join(MANIFEST)).unwrap();
    let mut manifest = pyjson::loads(&text).unwrap();
    *member(&mut manifest, "format") = Json::str_obj("x");
    *member(&mut manifest, "note") = Json::str_obj("x");
    *member(member(&mut manifest, "source"), "release") = Json::str_obj("v0");
    *member(skill(&mut manifest, 0), "name") = Json::str_obj("Bad_Name");
    *member(skill(&mut manifest, 1), "description") = Json::str_obj(" ");
    *member(skill(&mut manifest, 2), "digest") = Json::str_obj("sha256:abc");
    let name = member(skill(&mut manifest, 4), "name").clone();
    *member(skill(&mut manifest, 3), "name") = name;
    std::fs::write(
        site.path().join(MANIFEST),
        pyjson::dumps(
            &manifest,
            Dump {
                indent: Some(2),
                ..Dump::default()
            },
        ),
    )
    .unwrap();
    let (code, stdout, _) = run(site.path(), &["build_agent_skills_manifest", "--check"]);
    assert_eq!(code, Some(1));
    assert_eq!(
        stdout,
        "agent-skills manifest: format is 'x', expected 'duguid.com.au/agent-skills-index/1'
agent-skills manifest: source.release is not v0.19.0
agent-skills manifest: note does not say v0.19.0 is pinned as the latest release under Apache-2.0
agent-skills manifest: skill names repeat
agent-skills manifest: 'Bad_Name': name breaks the Agent Skills name rule
agent-skills manifest: Bad_Name: url is not the file at the pinned commit
agent-skills manifest: au-ai-governance-tpb-privacy: description missing or over 1024 characters
agent-skills manifest: au-aml-ctf-cdd-reliance: digest is not sha256:<64 hex>
agent-skills manifest: au-aml-ctf-designated-services: url is not the file at the pinned commit
"
    );
    std::fs::remove_file(site.path().join(MANIFEST)).unwrap();
    let (code, stdout, _) = run(site.path(), &["build_agent_skills_manifest", "--check"]);
    assert_eq!(code, Some(1));
    assert!(stdout.contains("No such file or directory"), "{stdout}");
}

#[test]
fn a_pin_reason_must_match_the_declared_licence() {
    let site = tempfile::tempdir().unwrap();
    std::fs::write(site.path().join("_config.yml"), "").unwrap();
    std::fs::create_dir_all(site.path().join(".well-known/agent-skills")).unwrap();
    std::fs::create_dir(site.path().join("scripts")).unwrap();
    let text = std::fs::read_to_string(repository().join(MANIFEST)).unwrap();
    let check = |manifest: &Json| {
        let dump = Dump {
            indent: Some(2),
            ..Dump::default()
        };
        std::fs::write(site.path().join(MANIFEST), pyjson::dumps(manifest, dump)).unwrap();
        run(site.path(), &["build_agent_skills_manifest", "--check"]).1
    };

    // The phrase alone is not a reason.
    let mut wrong_reason = pyjson::loads(&text).unwrap();
    *member(&mut wrong_reason, "note") =
        Json::str_obj("v0.19.0 is pinned because it was convenient.");
    assert!(
        check(&wrong_reason).contains("note does not say v0.19.0 is pinned as the latest release"),
        "wrong reason"
    );

    // Nor is one that outlives its date: nothing here reads upstream.
    let mut undated = pyjson::loads(&text).unwrap();
    *member(&mut undated, "note") = Json::str_obj(
        "v0.19.0 is pinned because it is the latest release under Apache-2.0, the licence declared here.",
    );
    assert!(
        check(&undated).contains("note does not say v0.19.0 is pinned as the latest release"),
        "undated reason"
    );

    // Nor is a reason naming a licence the file does not declare.
    let mut wrong_licence = pyjson::loads(&text).unwrap();
    *member(member(&mut wrong_licence, "source"), "license") = Json::str_obj("MIT");
    assert!(
        check(&wrong_licence).contains("latest release under MIT"),
        "wrong licence"
    );
}

#[test]
fn manifest_modes_are_exclusive_and_required() {
    let (code, _, stderr) = run(repository(), &["build_agent_skills_manifest"]);
    assert_eq!(code, Some(2));
    assert!(stderr.ends_with("error: one of the arguments --write --check is required\n"));
    let (code, _, stderr) = run(
        repository(),
        &["build_agent_skills_manifest", "--write", "--check"],
    );
    assert_eq!(code, Some(2));
    assert!(stderr.ends_with("error: argument --check: not allowed with argument --write\n"));
}

#[test]
fn pin_needs_exactly_one_checkout() {
    let (code, stdout, stderr) = run(repository(), &["pin_rates_dataset"]);
    assert_eq!((code, stdout.as_str()), (Some(2), ""));
    assert_eq!(
        stderr,
        "Usage: site-tools pin_rates_dataset <path to an australian-accounting checkout>\n"
    );
}

const SKILLS_INDEX: &[&str] = &[
    "the 130 released SKILL.md files of australian-accounting-skills v0.19.0 (commit 2e3d707d)",
    "[Australian Accounting Skills](https://github.com/ryanduguid/australian-accounting-skills): the installation guide pins v0.19.0 (28 December 2026, commit 2e3d707d), which contains 130 workflows under the Apache License 2.0",
    "284 validation cards, with Python behavioural tests covering all 130 skills.",
    "Its Claude Code plugin calls aus-accounting-mcp 1.0.1, a native executable that is installed first and holds australian-tax-calculators 2.3.7",
];

const SKILLS_SURFACES: [(&str, &[&str], &[&str]); 6] = [
    (
        "tools/australian-tax-ai-agents/index.html",
        &[
            r#"<a href="https://github.com/ryanduguid/australian-accounting-skills/blob/v0.19.0/README.md#install">Skills v0.19.0</a> (commit <code>2e3d707d</code>) expects server 1.0.1"#,
            r#"This installs the 130 workflows in v0.19.0 (commit <code>2e3d707d</code>) under the <a href="https://github.com/ryanduguid/australian-accounting-skills/blob/v0.19.0/LICENSE">Apache License 2.0</a>."#,
            "git -C accounting-skills-release checkout --detach v0.19.0",
            r#"The installation above pins <a href="https://github.com/ryanduguid/australian-accounting-skills/releases/tag/v0.19.0">v0.19.0</a> (commit <code>2e3d707d</code>), published on 28 December 2026, with 130 workflows under the Apache License 2.0."#,
        ],
        &[
            "checkout --detach v0.4.0",
            "checkout --detach v0.10.0",
            "checkout --detach v0.13.0",
            "checkout --detach v0.15.0",
            "checkout --detach v0.17.0",
            "checkout --detach v0.18.0",
        ],
    ),
    (
        "tools/australian-tax-ai-agents/index.txt",
        &[
            "The Claude Code plugin in Skills v0.19.0 (commit 2e3d707d) expects server 1.0.1",
            "This installs the 130 workflows in v0.19.0 (commit 2e3d707d) under the Apache License 2.0.",
            "git -C accounting-skills-release checkout --detach v0.19.0",
            "The installation above pins v0.19.0 (commit 2e3d707d), published on 28 December 2026, with 130 workflows under the Apache License 2.0.",
        ],
        &[
            "checkout --detach v0.4.0",
            "checkout --detach v0.10.0",
            "checkout --detach v0.13.0",
        ],
    ),
    (
        "tools/subcontractor-ledgers/index.html",
        &[
            r#"The installation guide pins <a href="https://github.com/ryanduguid/australian-accounting-skills/releases/tag/v0.19.0">v0.19.0</a> (commit <code>2e3d707d</code>), published on 28 December 2026. It has 130 skills, including these 10 workflows, under the <a href="https://github.com/ryanduguid/australian-accounting-skills/blob/v0.19.0/LICENSE">Apache License 2.0</a>, with 284 validation cards and Python behavioural tests covering all 130 skills. Its Claude Code plugin calls Aus Accounting MCP 1.0.1, a native executable that you install first and that holds calculators 2.3.7"#,
            r#"Use <a href="/tools/australian-tax-ai-agents/#install">Adopt</a> for the v0.19.0 installation under the Apache License 2.0"#,
        ],
        &[
            r#"The installation guide pins <a href="https://github.com/ryanduguid/australian-accounting-skills/releases/tag/v0.10.0">v0.10.0</a>"#,
            r#"The installation guide pins <a href="https://github.com/ryanduguid/australian-accounting-skills/releases/tag/v0.13.0">v0.13.0</a>"#,
        ],
    ),
    (
        "tools/subcontractor-ledgers/index.txt",
        &[
            "The installation guide pins v0.19.0 (commit 2e3d707d), published on 28 December 2026. It has 130 skills, including these 10 workflows, under the Apache License 2.0, with 284 validation cards and Python behavioural tests covering all 130 skills. Its Claude Code plugin calls Aus Accounting MCP 1.0.1, a native executable that you install first and that holds calculators 2.3.7",
            "Use Adopt for the v0.19.0 installation under the Apache License 2.0",
        ],
        &[
            "The installation guide pins v0.10.0",
            "The installation guide pins v0.13.0",
        ],
    ),
    (
        "llms.txt",
        SKILLS_INDEX,
        &[
            "australian-accounting-skills v0.4.0",
            "australian-accounting-skills v0.10.0",
            "australian-accounting-skills v0.13.0",
        ],
    ),
    (
        ".well-known/llms.txt",
        SKILLS_INDEX,
        &[
            "australian-accounting-skills v0.4.0",
            "australian-accounting-skills v0.10.0",
            "australian-accounting-skills v0.13.0",
        ],
    ),
];

fn check_skills_release_surfaces(root: &Path) -> Vec<String> {
    let mut errors = Vec::new();
    // The published release can advance independently of the tested installation.
    let releases: serde_json::Value =
        serde_json::from_str(include_str!("../../_data/tool_releases.json")).unwrap();
    let current = &releases["subcontractor-ledgers"];
    let tag = current["tag"].as_str().unwrap();
    let date = current["dateLabel"].as_str().unwrap();
    for (rel, required, forbidden) in SKILLS_SURFACES {
        let Ok(text) = std::fs::read_to_string(root.join(rel)) else {
            errors.push(format!("{rel}: unreadable"));
            continue;
        };
        let release = match rel {
            "tools/subcontractor-ledgers/index.html" => Some(format!(
                r#""license": "https://github.com/ryanduguid/australian-accounting-skills/blob/{tag}/LICENSE""#
            )),
            "tools/subcontractor-ledgers/index.txt" => Some(format!(
                "Current release australian-accounting-skills {tag}, {date}"
            )),
            _ => None,
        };
        for needle in required.iter().copied().chain(release.as_deref()) {
            if !text.contains(needle) {
                errors.push(format!("{rel}: missing '{needle}'"));
            }
        }
        for needle in forbidden {
            if text.contains(needle) {
                errors.push(format!("{rel}: stale '{needle}'"));
            }
        }
    }
    if let (Ok(llms), Ok(well_known)) = (
        std::fs::read_to_string(root.join("llms.txt")),
        std::fs::read_to_string(root.join(".well-known/llms.txt")),
    ) && llms != well_known
    {
        errors.push(".well-known/llms.txt: differs from llms.txt".to_string());
    }
    let manifest_text = std::fs::read_to_string(root.join(MANIFEST)).unwrap_or_default();
    match serde_json::from_str::<serde_json::Value>(&manifest_text) {
        Ok(index) => {
            if index["source"]["release"] != "v0.19.0" {
                errors.push(format!("{MANIFEST}: source.release is not v0.19.0"));
            }
            if !index["source"]["commit"]
                .as_str()
                .is_some_and(|c| c.starts_with("2e3d707d"))
            {
                errors.push(format!(
                    "{MANIFEST}: source.commit does not start with 2e3d707d"
                ));
            }
            if index["source"]["license"] != "Apache-2.0" {
                errors.push(format!("{MANIFEST}: source.license is not Apache-2.0"));
            }
            if index["skills"].as_array().map(Vec::len) != Some(130) {
                errors.push(format!("{MANIFEST}: skills count is not 130"));
            }
        }
        Err(_) => errors.push(format!("{MANIFEST}: invalid JSON")),
    }
    errors
}

#[test]
fn skills_release_named_surfaces_stay_in_sync() {
    let errors = check_skills_release_surfaces(repository());
    assert!(
        errors.is_empty(),
        "skills release drift:\n{}",
        errors.join("\n")
    );
}

#[test]
fn skills_release_named_surfaces_catch_drift_on_every_surface() {
    let copy_all = |dest: &Path| {
        for (rel, _, _) in SKILLS_SURFACES {
            let target = dest.join(rel);
            std::fs::create_dir_all(target.parent().unwrap()).unwrap();
            std::fs::copy(repository().join(rel), target).unwrap();
        }
        let manifest_dest = dest.join(MANIFEST);
        std::fs::create_dir_all(manifest_dest.parent().unwrap()).unwrap();
        std::fs::copy(repository().join(MANIFEST), manifest_dest).unwrap();
    };

    let text_mutations = [
        ("llms.txt", "all 130 skills", "all 129 skills"),
        (
            ".well-known/llms.txt",
            "284 validation cards",
            "275 validation cards",
        ),
        // tools/subcontractor-ledgers/index.html: single-claim mutations
        (
            "tools/subcontractor-ledgers/index.html",
            r#"releases/tag/v0.19.0">v0.19.0</a>"#,
            r#"releases/tag/v0.13.0">v0.13.0</a>"#,
        ),
        (
            "tools/subcontractor-ledgers/index.html",
            "has 130 skills",
            "has 129 skills",
        ),
        (
            "tools/subcontractor-ledgers/index.html",
            "commit <code>2e3d707d</code>",
            "commit <code>00000000</code>",
        ),
        (
            "tools/subcontractor-ledgers/index.html",
            "MCP 1.0.1",
            "MCP 0.14.2",
        ),
        (
            "tools/subcontractor-ledgers/index.html",
            r#""license": "https://github.com/ryanduguid/australian-accounting-skills/blob/"#,
            r#""license": "https://github.com/ryanduguid/australian-accounting-skills/blob/old/"#,
        ),
        // tools/subcontractor-ledgers/index.txt: single-claim mutations
        (
            "tools/subcontractor-ledgers/index.txt",
            "Current release australian-accounting-skills ",
            "Current release australian-accounting-skills old-",
        ),
        (
            "tools/subcontractor-ledgers/index.txt",
            "The installation guide pins v0.19.0",
            "The installation guide pins v0.13.0",
        ),
        (
            "tools/subcontractor-ledgers/index.txt",
            "has 130 skills",
            "has 129 skills",
        ),
        (
            "tools/subcontractor-ledgers/index.txt",
            "commit 2e3d707d",
            "commit 00000000",
        ),
        (
            "tools/subcontractor-ledgers/index.txt",
            "MCP 1.0.1",
            "MCP 0.14.2",
        ),
        // tools/australian-tax-ai-agents/index.html: single-claim mutations
        (
            "tools/australian-tax-ai-agents/index.html",
            "Skills v0.19.0",
            "Skills v0.13.0",
        ),
        (
            "tools/australian-tax-ai-agents/index.html",
            "130 workflows in v0.19.0",
            "129 workflows in v0.19.0",
        ),
        (
            "tools/australian-tax-ai-agents/index.html",
            "commit <code>2e3d707d</code>",
            "commit <code>00000000</code>",
        ),
        (
            "tools/australian-tax-ai-agents/index.html",
            "expects server 1.0.1",
            "expects server 0.14.2",
        ),
        (
            "tools/australian-tax-ai-agents/index.html",
            "checkout --detach v0.19.0",
            "checkout --detach v0.13.0",
        ),
        // tools/australian-tax-ai-agents/index.txt: single-claim mutations
        (
            "tools/australian-tax-ai-agents/index.txt",
            "Skills v0.19.0",
            "Skills v0.13.0",
        ),
        (
            "tools/australian-tax-ai-agents/index.txt",
            "130 workflows in v0.19.0",
            "129 workflows in v0.19.0",
        ),
        (
            "tools/australian-tax-ai-agents/index.txt",
            "commit 2e3d707d",
            "commit 00000000",
        ),
        (
            "tools/australian-tax-ai-agents/index.txt",
            "expects server 1.0.1",
            "expects server 0.14.2",
        ),
        (
            "tools/australian-tax-ai-agents/index.txt",
            "checkout --detach v0.19.0",
            "checkout --detach v0.13.0",
        ),
        // llms.txt: single-claim mutations
        (
            "llms.txt",
            "australian-accounting-skills v0.19.0",
            "australian-accounting-skills v0.13.0",
        ),
        (
            "llms.txt",
            "contains 130 workflows",
            "contains 129 workflows",
        ),
        ("llms.txt", "commit 2e3d707d", "commit 00000000"),
        (
            "llms.txt",
            "aus-accounting-mcp 1.0.1",
            "aus-accounting-mcp 0.14.2",
        ),
        // .well-known/llms.txt: single-claim mutations
        (
            ".well-known/llms.txt",
            "the installation guide pins v0.19.0",
            "the installation guide pins v0.13.0",
        ),
        (
            ".well-known/llms.txt",
            "130 released SKILL.md",
            "126 released SKILL.md",
        ),
        (".well-known/llms.txt", "commit 2e3d707d", "commit 00000000"),
        (
            ".well-known/llms.txt",
            "aus-accounting-mcp 1.0.1",
            "aus-accounting-mcp 0.14.2",
        ),
    ];

    for (rel, needle, replacement) in text_mutations {
        let site = tempfile::tempdir().unwrap();
        copy_all(site.path());
        let original = std::fs::read_to_string(site.path().join(rel)).unwrap();
        let drifted = original.replacen(needle, replacement, 1);
        assert_ne!(
            drifted, original,
            "mutation needle '{needle}' not found in {rel}"
        );
        std::fs::write(site.path().join(rel), drifted).unwrap();
        let errors = check_skills_release_surfaces(site.path());
        assert!(
            errors.iter().any(|err| err.starts_with(rel)),
            "expected drift detection for {rel} mutating '{needle}', got {errors:?}"
        );
    }

    // .well-known/agent-skills/index.json: independent single-field mutations
    type ManifestMutation = (&'static str, fn(&mut serde_json::Value));
    let manifest_mutations: [ManifestMutation; 4] = [
        ("source.release", |idx| {
            idx["source"]["release"] = serde_json::Value::String("v0.9.0".to_string());
        }),
        ("source.commit", |idx| {
            idx["source"]["commit"] = serde_json::Value::String("00000000".to_string());
        }),
        ("source.license", |idx| {
            idx["source"]["license"] = serde_json::Value::String("MIT".to_string());
        }),
        ("skills.len", |idx| {
            idx["skills"].as_array_mut().unwrap().pop();
        }),
    ];

    for (field, mutate) in manifest_mutations {
        let site = tempfile::tempdir().unwrap();
        copy_all(site.path());
        let mut index: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(site.path().join(MANIFEST)).unwrap())
                .unwrap();
        mutate(&mut index);
        std::fs::write(
            site.path().join(MANIFEST),
            serde_json::to_string_pretty(&index).unwrap(),
        )
        .unwrap();
        let errors = check_skills_release_surfaces(site.path());
        assert_eq!(
            errors.len(),
            1,
            "expected 1 manifest drift error for {field}, got {errors:?}"
        );
        assert!(
            errors[0].starts_with(MANIFEST),
            "expected {MANIFEST} prefix for {field}, got {errors:?}"
        );
    }
}
