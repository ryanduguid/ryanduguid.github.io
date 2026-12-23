// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The proof that lets main publish before its own checks finish, using the records
//! GitHub returned for the merge of pull request 1183.
use site_tools::check_publication::Refusal;
use site_tools::check_tested_tree::{evaluate, main_with, verdict};
use site_tools::pyjson::Json;
mod common;

use common::json;

const REPO: &str = "example/site";
/// Main's squashed commit.
const MAIN: &str = "3536eff051aad7ffadecf7fc2819629f1b7bd02f";
const HEAD: &str = "ff66b32b5fdd0cc06a104f151b187659ec262554";
/// The merge commit the pull request run tested.
const TESTED: &str = "fec7b2af11688cff93d5680b4d5d35fc64801cd7";
const OTHER: &str = "944833adcd27534addd9a4e493f2463472c7031d";

const PULL: &str = r#"{"number": 1183, "merged_at": "2026-12-23T17:45:04Z", "merge_commit_sha": "3536eff051aad7ffadecf7fc2819629f1b7bd02f", "base": {"ref": "main"}, "head": {"sha": "ff66b32b5fdd0cc06a104f151b187659ec262554", "repo": {"full_name": "example/site"}}}"#;
const RUN: &str = r#"{"id": 20, "path": ".github/workflows/checks.yml", "event": "pull_request", "head_sha": "ff66b32b5fdd0cc06a104f151b187659ec262554", "status": "completed", "conclusion": "success", "display_title": "PR 1183 main 4d81033ffed1ee039e0c5a6bc9d98eab7a6a39f0 fec7b2af11688cff93d5680b4d5d35fc64801cd7"}"#;
const TESTED_COMMIT: &str = r#"{"sha": "fec7b2af11688cff93d5680b4d5d35fc64801cd7", "tree": {"sha": "3f90c31ff21864c2f03d11ba441410cc0c220f76"}, "parents": [{"sha": "4d81033ffed1ee039e0c5a6bc9d98eab7a6a39f0"}, {"sha": "ff66b32b5fdd0cc06a104f151b187659ec262554"}]}"#;
const MAIN_COMMIT: &str = r#"{"sha": "3536eff051aad7ffadecf7fc2819629f1b7bd02f", "tree": {"sha": "3f90c31ff21864c2f03d11ba441410cc0c220f76"}, "parents": [{"sha": "4d81033ffed1ee039e0c5a6bc9d98eab7a6a39f0"}]}"#;
const TREE: &str = r#"{"sha": "3f90c31ff21864c2f03d11ba441410cc0c220f76"}"#;

const ARTIFACT: &str = r#"{"id": 30, "name": "served-site", "expired": false}"#;

/// GitHub's records, each as the JSON text of one record.
struct Records {
    pulls: Vec<String>,
    runs: Vec<String>,
    artifacts: Vec<String>,
    tested: String,
    main: String,
    /// The part of an endpoint whose reads fail.
    broken: Option<&'static str>,
}

impl Records {
    fn new() -> Self {
        Records {
            pulls: vec![PULL.into()],
            runs: vec![RUN.into()],
            artifacts: vec![ARTIFACT.into()],
            tested: TESTED_COMMIT.into(),
            main: MAIN_COMMIT.into(),
            broken: None,
        }
    }

    fn fetch(&self, endpoint: &str, paginate: bool) -> Result<Json, Refusal> {
        if self.broken.is_some_and(|part| endpoint.contains(part)) {
            return Err(Refusal::External);
        }
        let runs = format!(
            "repos/{REPO}/actions/workflows/checks.yml/runs?event=pull_request&head_sha={HEAD}&per_page=100"
        );
        let page = |key: &str, records: &[String]| {
            let (count, records) = (records.len(), records.join(", "));
            format!(r#"[{{"{key}": [{records}], "total_count": {count}}}]"#)
        };
        let (body, paginated) = if endpoint == format!("repos/{REPO}/commits/{MAIN}/pulls") {
            (format!("[[{}]]", self.pulls.join(", ")), true)
        } else if endpoint == runs {
            (page("workflow_runs", &self.runs), true)
        } else if endpoint == format!("repos/{REPO}/actions/runs/20/artifacts?name=served-site") {
            (page("artifacts", &self.artifacts), true)
        } else if endpoint == format!("repos/{REPO}/git/commits/{TESTED}") {
            (self.tested.clone(), false)
        } else if endpoint == format!("repos/{REPO}/git/commits/{MAIN}") {
            (self.main.clone(), false)
        } else {
            panic!("unexpected endpoint {endpoint}");
        };
        assert_eq!(paginate, paginated, "{endpoint}");
        Ok(json(&body))
    }

    fn evaluate(&self) -> Result<(), Refusal> {
        evaluate(REPO, MAIN, &mut |endpoint, paginate| {
            self.fetch(endpoint, paginate)
        })
    }

    #[track_caller]
    fn refuses(&self, reason: &str) {
        assert_eq!(self.evaluate(), Err(Refusal::Value(reason.into())));
    }
}

/// `record` with `from` replaced, failing when the record does not hold it.
fn edited(record: &str, from: &str, to: &str) -> String {
    assert!(record.contains(from), "{from} is not in {record}");
    record.replace(from, to)
}

#[test]
fn a_merge_whose_tree_a_successful_pull_request_run_tested_is_proven() {
    assert_eq!(Records::new().evaluate(), Ok(()));
}

#[test]
fn only_the_latest_run_of_the_merged_head_counts() {
    let failed = edited(RUN, r#""success""#, r#""failure""#);
    let mut records = Records::new();
    records
        .runs
        .push(edited(&failed, r#""id": 20"#, r#""id": 19"#));
    assert_eq!(records.evaluate(), Ok(()));
    records.runs[1] = edited(&failed, r#""id": 20"#, r#""id": 21"#);
    records.refuses("The latest pull request run did not succeed");
}

#[test]
fn the_commit_needs_exactly_one_pull_request_as_its_merge() {
    let reason = "Main's commit is not the merge of exactly 1 pull request";
    let mut records = Records::new();
    records.pulls = vec![edited(PULL, MAIN, OTHER)];
    records.refuses(reason);
    records.pulls = Vec::new();
    records.refuses(reason);
    records.pulls = vec![PULL.into(), edited(PULL, "1183", "1184")];
    records.refuses(reason);
    // An open pull request that only contains the commit is not a second match.
    let open = edited(PULL, &format!(r#""{MAIN}""#), "null");
    records.pulls = vec![open, PULL.into()];
    assert_eq!(records.evaluate(), Ok(()));
}

#[test]
fn the_pull_request_must_be_merged_into_main_from_this_repository() {
    let origin = "The pull request was not merged into main from this repository";
    let unreadable = "Unreadable pull request";
    for (from, to, reason) in [
        (r#""2026-12-23T17:45:04Z""#, "null", origin),
        (r#""ref": "main""#, r#""ref": "release""#, origin),
        (REPO, "someone/site", origin),
        (r#"{"full_name": "example/site"}"#, "null", origin),
        ("merge_commit_sha", "other", unreadable),
        ("1183", "null", unreadable),
        (r#"{"ref": "main"}, "head""#, r#"{}, "tail""#, unreadable),
        (HEAD, "main", unreadable),
    ] {
        let mut records = Records::new();
        records.pulls = vec![edited(PULL, from, to)];
        records.refuses(reason);
    }
}

#[test]
fn the_run_must_have_succeeded_for_this_head_and_name_the_commit_it_tested() {
    let failed = "The latest pull request run did not succeed";
    let unreadable = "Unreadable pull request run";
    let title = "The pull request run's title does not name the commit it tested";
    for (from, to, reason) in [
        (r#""success""#, r#""failure""#, failed),
        (r#""success""#, r#""cancelled""#, failed),
        (r#""success""#, "null", failed),
        (r#""completed""#, r#""in_progress""#, failed),
        ("checks.yml", "other.yml", unreadable),
        (r#""pull_request""#, r#""push""#, unreadable),
        (HEAD, OTHER, unreadable),
        (TESTED, "", title),
        (TESTED, "main", title),
        ("PR 1183 main", "PR 1184 main", title),
        ("PR 1183 main", "PR 1183 release", title),
        ("display_title", "name", title),
    ] {
        let mut records = Records::new();
        records.runs = vec![edited(RUN, from, to)];
        records.refuses(reason);
    }
    let mut records = Records::new();
    records.runs = Vec::new();
    records.refuses("No pull request run tested the merged head");
}

/// A pull request that changes only documentation skips the browser and Lighthouse
/// checks, so its run succeeds without the site they would have served.
#[test]
fn a_run_that_skipped_the_browser_and_lighthouse_checks_is_not_a_proof() {
    let reason = "The pull request run has no record of the browser and Lighthouse checks";
    let mut records = Records::new();
    records.artifacts = Vec::new();
    records.refuses(reason);
    records.artifacts = vec![edited(ARTIFACT, "served-site", "site-tools-Linux")];
    records.refuses(reason);
}

#[test]
fn the_tested_commit_must_merge_the_head_and_hold_mains_tree() {
    let parents = "The tested commit does not merge the pull request's head";
    let unreadable = "Unreadable tree";
    for (from, to, reason) in [
        (HEAD, OTHER, parents),
        // Only the second parent is the pull request's side of the merge.
        (
            r#"{"sha": "4d81033ffed1ee039e0c5a6bc9d98eab7a6a39f0"}, "#,
            "",
            parents,
        ),
        ("}]", r#"}, {"sha": "a"}]"#, parents),
        ("parents", "children", parents),
        (
            "3f90c31ff21864c2f03d11ba441410cc0c220f76",
            OTHER,
            "Main's tree differs from the tested tree",
        ),
        (TREE, "{}", unreadable),
        (TESTED, OTHER, "Unreadable commit"),
    ] {
        let mut records = Records::new();
        records.tested = edited(TESTED_COMMIT, from, to);
        records.refuses(reason);
    }
    // The same 2 parents in the other order: the head was merged into, not merged.
    let mut records = Records::new();
    records.tested = edited(TESTED_COMMIT, HEAD, OTHER)
        .replace("4d81033ffed1ee039e0c5a6bc9d98eab7a6a39f0", HEAD)
        .replace(OTHER, "4d81033ffed1ee039e0c5a6bc9d98eab7a6a39f0");
    records.refuses(parents);
    // 2 commits that both lack a tree do not match each other.
    let mut records = Records::new();
    records.main = edited(MAIN_COMMIT, TREE, "{}");
    records.refuses(unreadable);
    records.tested = edited(TESTED_COMMIT, TREE, "{}");
    records.refuses(unreadable);
}

#[test]
fn an_api_error_in_any_read_is_not_a_proof() {
    for part in [
        "/pulls",
        "/runs?",
        "/artifacts?",
        TESTED,
        "/git/commits/3536",
    ] {
        let mut records = Records::new();
        records.broken = Some(part);
        assert_eq!(records.evaluate(), Err(Refusal::External), "{part}");
    }
}

#[test]
fn only_a_proof_answers_true_and_every_other_answer_gives_its_reason() {
    assert_eq!(verdict(Ok(())), ("tested=true\n", None));
    assert_eq!(
        verdict(Err(Refusal::Value("Unreadable tree".into()))),
        ("tested=false\n", Some("Unreadable tree".into()))
    );
    assert_eq!(
        verdict(Err(Refusal::External)),
        (
            "tested=false\n",
            Some("GitHub's records could not be read".into())
        )
    );
}

#[test]
fn a_failed_proof_exits_cleanly_and_a_bad_command_line_does_not() {
    let call = |args: &[&str]| {
        let args: Vec<String> = args.iter().map(|arg| (*arg).to_owned()).collect();
        let records = Records::new();
        main_with(&args, &mut |endpoint, paginate| {
            records.fetch(endpoint, paginate)
        })
    };
    assert_eq!(call(&["--repository", REPO, "--commit", MAIN]), 0);
    assert_eq!(call(&["--help"]), 0);
    assert_eq!(call(&["--repository", REPO]), 2);
    assert_eq!(call(&["--repository", REPO, "--commit", "main"]), 2);
    let wait = [
        "--repository",
        REPO,
        "--commit",
        MAIN,
        "--wait-seconds",
        "5",
    ];
    assert_eq!(call(&wait), 2);
    // No program can be found to read the API.
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .args(["check_tested_tree", "--repository", REPO, "--commit", MAIN])
        .env("PATH", "")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0));
    assert_eq!(
        String::from_utf8_lossy(&output.stdout).trim_end(),
        "tested=false"
    );
    assert_eq!(
        String::from_utf8_lossy(&output.stderr).trim_end(),
        "GitHub's records could not be read"
    );
}
