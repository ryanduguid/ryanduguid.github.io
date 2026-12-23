// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Prove that a main commit has the exact tree a successful pull request run tested,
//! so its site can be published before main repeats the checks.
use crate::check_publication::{
    Cli, Fetch, Refusal, SHA, array_at, array_items, gh_json, int, is, parse, refuse, stable_items,
    text,
};
use crate::py;
use crate::pyjson::Json;
use crate::pyre::fullmatch;
use num_bigint::BigInt;

/// The workflow whose pull request runs test the site.
pub const CHECKS_WORKFLOW: &str = ".github/workflows/checks.yml";
/// The artifact its `tools` job uploads only when the browser and Lighthouse checks run.
const SERVED_SITE: &str = "served-site";
const CLI: Cli = Cli {
    command: "check_tested_tree",
    usage: include_str!("help/check_tested_tree.usage"),
    help: include_str!("help/check_tested_tree.txt"),
    options: &["--repository", "--commit"],
    invalid: "Invalid repository or commit",
};

type Result<T> = std::result::Result<T, Refusal>;

/// Succeeds only when `commit` has the tree that its pull request's latest run tested.
/// The run's title is only a claim, so the commit it names must merge the pull
/// request's head and hold the same tree.
///
/// # Errors
///
/// Returns why the proof failed, or [`Refusal::External`] when the API could not be read.
pub fn evaluate(repository: &str, commit: &str, fetch: &mut Fetch) -> Result<()> {
    let (number, head) = merged_pull_request(repository, commit, fetch)?;
    let tested = tested_commit(repository, &number, &head, fetch)?;
    let merge = git_commit(repository, &tested, fetch)?;
    let merges_head =
        matches!(array_at(Some(&merge), "parents"), Some([_, second]) if is(second, "sha", &head));
    if !merges_head {
        return refuse("The tested commit does not merge the pull request's head");
    }
    let published = git_commit(repository, commit, fetch)?;
    if tree(&merge)? != tree(&published)? {
        return refuse("Main's tree differs from the tested tree");
    }
    Ok(())
}

/// The number and head commit of the only pull request with `commit` as its merge
/// commit, which must be merged into main from a branch of this repository.
fn merged_pull_request(
    repository: &str,
    commit: &str,
    fetch: &mut Fetch,
) -> Result<(BigInt, String)> {
    let listing = fetch(&format!("repos/{repository}/commits/{commit}/pulls"), true)?;
    let pulls = array_items(&listing, "pull request")?;
    if pulls.iter().any(|p| p.get("merge_commit_sha").is_none()) {
        return refuse("Unreadable pull request");
    }
    let mut matches = pulls.iter().filter(|p| is(p, "merge_commit_sha", commit));
    let (Some(pull), None) = (matches.next(), matches.next()) else {
        return refuse("Main's commit is not the merge of exactly 1 pull request");
    };
    let (Some(number), Some(base), Some(head)) =
        (int(pull.get("number")), pull.get("base"), pull.get("head"))
    else {
        return refuse("Unreadable pull request");
    };
    let owned = head
        .get("repo")
        .and_then(|repo| text(repo, "full_name"))
        .is_some_and(|name| py::casefold(name) == py::casefold(repository));
    if text(pull, "merged_at").is_none() || !is(base, "ref", "main") || !owned {
        return refuse("The pull request was not merged into main from this repository");
    }
    match text(head, "sha") {
        Some(sha) if fullmatch(SHA, 0, sha) => Ok((number.clone(), sha.to_owned())),
        _ => refuse("Unreadable pull request"),
    }
}

/// The commit that the latest checks run for `head` tested, from the run's title
/// (`run-name` in the workflow). That run must belong to pull request `number`
/// into main and have succeeded with every check.
fn tested_commit(
    repository: &str,
    number: &BigInt,
    head: &str,
    fetch: &mut Fetch,
) -> Result<String> {
    let runs = stable_items(
        fetch,
        &format!(
            "repos/{repository}/actions/workflows/checks.yml/runs?event=pull_request&head_sha={head}&per_page=100"
        ),
        "workflow_runs",
    )?;
    let Some(run) = runs.iter().max_by_key(|run| int(run.get("id"))) else {
        return refuse("No pull request run tested the merged head");
    };
    if !is(run, "path", CHECKS_WORKFLOW)
        || !is(run, "event", "pull_request")
        || !is(run, "head_sha", head)
    {
        return refuse("Unreadable pull request run");
    }
    if !is(run, "status", "completed") || !is(run, "conclusion", "success") {
        return refuse("The latest pull request run did not succeed");
    }
    require_full_checks(repository, run, fetch)?;
    match text(run, "display_title") {
        Some(title) if fullmatch(&format!("PR {number} main {SHA} {SHA}"), 0, title) => {
            Ok(title[title.len() - 40..].to_owned())
        }
        _ => refuse("The pull request run's title does not name the commit it tested"),
    }
}

/// Refuses a run that skipped the browser and Lighthouse checks, which a pull request
/// changing only documentation does whilst still succeeding.
fn require_full_checks(repository: &str, run: &Json, fetch: &mut Fetch) -> Result<()> {
    let id = int(run.get("id")).expect("items checked the id");
    let artifacts = stable_items(
        fetch,
        &format!("repos/{repository}/actions/runs/{id}/artifacts?name={SERVED_SITE}"),
        "artifacts",
    )?;
    if !artifacts.iter().any(|a| is(a, "name", SERVED_SITE)) {
        return refuse("The pull request run has no record of the browser and Lighthouse checks");
    }
    Ok(())
}

/// The Git commit `sha`, refusing an answer about any other commit.
fn git_commit(repository: &str, sha: &str, fetch: &mut Fetch) -> Result<Json> {
    let record = fetch(&format!("repos/{repository}/git/commits/{sha}"), false)?;
    if !is(&record, "sha", sha) {
        return refuse("Unreadable commit");
    }
    Ok(record)
}

/// The identity of a commit's tree. A missing one refuses, so 2 can never match.
fn tree(commit: &Json) -> Result<&str> {
    match commit.get("tree").and_then(|tree| text(tree, "sha")) {
        Some(sha) if fullmatch(SHA, 0, sha) => Ok(sha),
        _ => refuse("Unreadable tree"),
    }
}

/// The step output for a proof, and why it failed. Only fixed reasons are shown,
/// because API responses can contain private material.
pub fn verdict(proof: Result<()>) -> (&'static str, Option<String>) {
    match proof {
        Ok(()) => ("tested=true\n", None),
        Err(Refusal::Value(reason)) => ("tested=false\n", Some(reason)),
        Err(Refusal::External) => (
            "tested=false\n",
            Some("GitHub's records could not be read".into()),
        ),
    }
}

/// The command with its API reads separable for tests. A failed proof still exits 0,
/// because the site is then published after main's own checks.
pub fn main_with(args: &[String], fetch: &mut Fetch) -> u8 {
    let (repository, commit, _) = match parse(&CLI, args) {
        Ok(parsed) => parsed,
        Err(code) => return code,
    };
    let (output, reason) = verdict(evaluate(&repository, &commit, fetch));
    if let Some(reason) = reason {
        let _ = crate::print_text(&format!("{reason}\n"), true);
    }
    let _ = crate::print_text(output, false);
    0
}

pub fn run(args: &[String]) -> std::result::Result<u8, String> {
    Ok(main_with(args, &mut gh_json))
}
