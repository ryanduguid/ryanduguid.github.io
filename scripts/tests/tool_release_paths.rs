// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The publish-tool-releases job pushes a patch with an App token only after its staged
//! files pass an allow-list: exclude pathspecs, and a rule that each staged file is a
//! rewrite of one main already has. This test reads both commands from the workflow, holds
//! the pathspecs to the reviewed set and runs them through Git on a scratch repository.
mod common;

use common::{git, repository};
use std::path::Path;

const WORKFLOW: &str = ".github/workflows/source-freshness.yml";
const APPLY: &str = "git apply --index \"$RUNNER_TEMP/tool-releases/tool-releases.patch\"";
const LISTED: &str = "unexpected=$(git diff --cached --name-only --no-renames -- . \\";
const REWRITES: &str =
    "not_rewritten=$(git diff --cached --name-only --no-renames --diff-filter=m)";
const MODES: &str =
    "mode_changed=$(git diff --cached --summary --no-renames | grep ' mode change ' || true)";
/// The test of what the 3 commands found: any one of them refuses the patch.
const REFUSES: &str = "if [ -n \"$unexpected$not_rewritten$mode_changed\" ]; then";
/// What check-tool-releases runs, in order: the digest, the base worktree, the patch and
/// the content check of each changed file against what wrote it.
const CHECKED: [&str; 7] = [
    "echo \"$PATCH_SHA256  $patch\" | sha256sum --check --strict",
    "git worktree add --detach \"$RUNNER_TEMP/base\" HEAD",
    "git apply --index \"$patch\"",
    "mapfile -t changed < <(git diff --cached --name-only --no-renames)",
    "\"$tools\" stamp_source_freshness --verify-tool-releases \"$RUNNER_TEMP/base\" \"${changed[@]}\"",
    "\"$tools\" build_feed --check",
    "\"$tools\" build_llms_full --check",
];
/// The publish job's test that it holds the patch check-tool-releases checked.
const DIGEST: &str = "echo \"$PATCH_SHA256  $RUNNER_TEMP/tool-releases/tool-releases.patch\" | sha256sum --check --strict";
const PATHSPECS: [&str; 13] = [
    ":(exclude)_data/tool_releases.json",
    ":(exclude)_data/tools.json",
    ":(exclude)scripts/design_baseline.json",
    ":(exclude)index.html",
    ":(exclude)sitemap.xml",
    ":(exclude)changelog/index.html",
    ":(exclude)feed.xml",
    ":(exclude)llms.txt",
    ":(exclude).well-known/llms.txt",
    ":(exclude)tools/index.html",
    ":(exclude,glob)tools/*/index.html",
    ":(exclude,glob)**/index.txt",
    ":(exclude,glob)llms-full*.txt",
];

/// The release job's check, from its patch step to the test of what it found.
fn check_block(text: &str) -> Vec<&str> {
    let block: Vec<&str> = text
        .lines()
        .map(str::trim)
        .skip_while(|line| *line != APPLY)
        .take_while(|line| !line.starts_with("if ["))
        .collect();
    assert!(!block.is_empty(), "{WORKFLOW} lost the release patch step");
    block
}

/// The pathspecs of the allow-list command: every token on its continuation lines, which
/// must all be single-quoted, so a token the parser cannot read fails the test.
fn pathspecs(block: &[&str]) -> Vec<String> {
    let start = block.iter().position(|line| *line == LISTED);
    let start = start.unwrap_or_else(|| panic!("{WORKFLOW} lost the allow-list command"));
    let mut specs = Vec::new();
    for line in &block[start + 1..] {
        let body = line.strip_suffix(" \\").or_else(|| line.strip_suffix(')'));
        let body = body.unwrap_or_else(|| panic!("unexpected allow-list line {line:?}"));
        for token in body.split(' ') {
            let spec = token.strip_prefix('\'').and_then(|t| t.strip_suffix('\''));
            let spec = spec.unwrap_or_else(|| panic!("unquoted pathspec {token:?}"));
            assert!(!spec.contains('\''), "{token:?}");
            specs.push(spec.to_owned());
        }
        if line.ends_with(')') {
            return specs;
        }
    }
    panic!("the allow-list command in {WORKFLOW} never closes");
}

/// A scratch repository holding `base` as main, with `changes` written and staged.
fn staged(base: &[&str], changes: &[&str]) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let write = |file: &str, text: &str| {
        let path = root.join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    };
    git(root, &["init", "-q"]);
    for file in base {
        write(file, "main\n");
    }
    git(root, &["add", "-A"]);
    git(root, &["commit", "-q", "-m", "main"]);
    for file in changes {
        write(file, "refreshed\n");
    }
    git(root, &["add", "-A"]);
    dir
}

/// What the 2 commands report, in order.
fn refused(specs: &[String], base: &[&str], changes: &[&str]) -> Vec<String> {
    let dir = staged(base, changes);
    let mut listed = vec!["diff", "--cached", "--name-only", "--no-renames", "--", "."];
    listed.extend(specs.iter().map(String::as_str));
    let rewrites = [
        "diff",
        "--cached",
        "--name-only",
        "--no-renames",
        "--diff-filter=m",
    ];
    let mut out: Vec<String> = Vec::new();
    for args in [listed.as_slice(), rewrites.as_slice()] {
        out.extend(git(dir.path(), args).lines().map(str::to_owned));
    }
    out
}

const GENERATED: [&str; 17] = [
    "_data/tool_releases.json",
    "_data/tools.json",
    "scripts/design_baseline.json",
    "index.html",
    "index.txt",
    "sitemap.xml",
    "changelog/index.html",
    "feed.xml",
    "llms.txt",
    ".well-known/llms.txt",
    "llms-full.txt",
    "llms-full-tools-1.txt",
    "tools/index.html",
    "tools/index.txt",
    "tools/coal-lsl/index.html",
    "tools/coal-lsl/index.txt",
    "evidence/index.txt",
];

#[test]
fn allow_list_is_the_reviewed_set() {
    let text = std::fs::read_to_string(repository().join(Path::new(WORKFLOW))).unwrap();
    let block = check_block(&text);
    assert_eq!(pathspecs(&block), PATHSPECS.map(str::to_owned));
    assert!(
        block.contains(&REWRITES),
        "{WORKFLOW} lost the rewrite-only rule"
    );
    assert!(block.contains(&MODES), "{WORKFLOW} lost the mode rule");
    let refusal = text
        .lines()
        .map(str::trim)
        .skip_while(|line| *line != APPLY)
        .find(|line| line.starts_with("if ["));
    assert_eq!(
        refusal,
        Some(REFUSES),
        "{WORKFLOW} no longer refuses on all 3 findings"
    );
}

/// The lines of one job, trimmed, from its key to the next job's.
fn job<'a>(text: &'a str, name: &str) -> Vec<&'a str> {
    let key = format!("  {name}:");
    let next_job = |line: &&str| {
        line.starts_with("  ")
            && !line.starts_with("   ")
            && !line.contains('#')
            && line.ends_with(':')
    };
    let mut lines = text.lines().skip_while(|line| *line != key);
    let first = lines.next();
    let first = first.unwrap_or_else(|| panic!("{WORKFLOW} lost the {name} job"));
    std::iter::once(first)
        .chain(lines.take_while(|line| !next_job(line)))
        .map(str::trim)
        .collect()
}

fn in_order(lines: &[&str], wanted: &[&str]) {
    let mut last = None;
    for command in wanted {
        let at = lines.iter().position(|line| line == command);
        let at = at.unwrap_or_else(|| panic!("{WORKFLOW} lost {command:?}"));
        assert!(
            last.is_none_or(|last| last < at),
            "{command:?} is out of order"
        );
        last = Some(at);
    }
}

/// check-tool-releases holds the patch's content to what wrote it without a write token,
/// reading the licence files with the read-only one, and the publish job pushes only the
/// patch whose digest that job checked.
#[test]
fn the_published_patch_is_the_checked_one() {
    let text = std::fs::read_to_string(repository().join(Path::new(WORKFLOW))).unwrap();
    let check = job(&text, "check-tool-releases");
    in_order(&check, &CHECKED);
    assert!(
        !check
            .iter()
            .any(|line| line.contains("secrets.") || line.contains("app-token")),
        "check-tool-releases must hold no write token"
    );
    assert!(
        check.contains(&"GH_TOKEN: ${{ github.token }}")
            && check
                .windows(3)
                .any(|lines| lines == ["permissions:", "contents: read", "steps:"]),
        "check-tool-releases reads the licence files with a token that can only read"
    );
    let publish = job(&text, "publish-tool-releases");
    assert!(
        publish.contains(&"needs: [tool-releases, check-tool-releases]"),
        "the publish job must wait for the content check"
    );
    in_order(&publish, &[DIGEST, APPLY]);
}

/// Drift is the finding the releases job exists to make: it goes to the tracking issue and
/// leaves the run green. Any other exit still fails the job, as does a record check that
/// exits 1 without naming a drift, because a command that stops on an error exits 1 too.
#[test]
fn release_drift_alone_leaves_the_run_green() {
    let text = std::fs::read_to_string(repository().join(Path::new(WORKFLOW))).unwrap();
    let releases = job(&text, "releases");
    let ends = |line: &&&str| line.contains("exit \"$status\"");
    assert_eq!(
        releases.iter().filter(ends).collect::<Vec<_>>(),
        [&"[ \"$status\" -le 1 ] || exit \"$status\""; 2],
        "each check must pass on drift and fail on anything else"
    );
    in_order(
        &releases,
        &[
            "if [ \"$status\" = 1 ] && ! grep -q '^Review each drift' \"$RUNNER_TEMP/record.txt\"; then status=2; fi",
            "- name: Open, update or close the tracking issue",
        ],
    );
}

/// A failed job in any part of the weekly run reaches the issue, so the job that writes it
/// needs every other job; a job added without joining the list fails here.
#[test]
fn a_failed_weekly_run_opens_or_updates_an_issue() {
    let text = std::fs::read_to_string(repository().join(Path::new(WORKFLOW))).unwrap();
    let others: Vec<&str> = text
        .lines()
        .skip_while(|line| *line != "jobs:")
        .filter_map(|line| line.strip_prefix("  ")?.strip_suffix(':'))
        .filter(|name| !name.starts_with([' ', '#']) && *name != "report-failure")
        .collect();
    let report = job(&text, "report-failure");
    let needs = format!("needs: [{}]", others.join(", "));
    for line in [
        needs.as_str(),
        "if: ${{ !cancelled() && github.event.schedule == '0 6 * * 1' }}",
        "issues: write",
        "gh issue comment \"$number\" --body \"$body\"",
        "gh issue create --title \"$TITLE\" --body \"$body\"",
    ] {
        assert!(report.contains(&line), "report-failure lost {line:?}");
    }
}

/// The releases job fails when a check could not finish. Without a status function a job
/// is skipped once any job before it failed, which kept the refresh pull request from
/// opening on 2 and 3 December 2026. Publishing still waits for the content check to pass.
#[test]
fn release_drift_still_opens_the_refresh() {
    let text = std::fs::read_to_string(repository().join(Path::new(WORKFLOW))).unwrap();
    for (name, condition) in [
        (
            "check-tool-releases",
            "if: ${{ !cancelled() && needs.tool-releases.result == 'success' && needs.tool-releases.outputs.changed == 'true' }}",
        ),
        (
            "publish-tool-releases",
            "if: ${{ !cancelled() && needs.check-tool-releases.result == 'success' && needs.tool-releases.outputs.changed == 'true' }}",
        ),
    ] {
        assert!(
            job(&text, name).contains(&condition),
            "{name} must run after a failed release check, and only on its needed result"
        );
    }
}

/// A mode-only change to a generated file is a modification, so only the mode rule sees it.
#[test]
fn a_mode_change_is_refused() {
    let dir = staged(&["evidence/index.txt"], &[]);
    git(
        dir.path(),
        &["update-index", "--chmod=+x", "evidence/index.txt"],
    );
    // Git prints the line as " mode change ...", which the workflow's grep matches; the
    // helper trims its leading space.
    let summary = git(
        dir.path(),
        &["diff", "--cached", "--summary", "--no-renames"],
    );
    assert_eq!(summary, "mode change 100644 => 100755 evidence/index.txt");
    let specs = PATHSPECS.map(str::to_owned);
    assert!(refused(&specs, &["evidence/index.txt"], &[]).is_empty());
}

#[test]
fn allow_list_admits_only_rewrites_of_generated_files() {
    let specs = PATHSPECS.map(str::to_owned);
    assert_eq!(
        refused(&specs, &GENERATED, &GENERATED),
        Vec::<String>::new()
    );
    let mut base = GENERATED.to_vec();
    base.extend([
        "README.md",
        "_data/social_cards.json",
        "changelog/editorial-notes.html",
        "scripts/src/main.rs",
        "scripts/release_record.json",
    ]);
    for file in [
        "README.md",
        "_data/social_cards.json",
        "changelog/editorial-notes.html",
        "scripts/src/main.rs",
        "scripts/release_record.json",
    ] {
        assert_eq!(refused(&specs, &base, &[file]), [file], "{file}");
    }
    // New files, even where a glob matches their name.
    for file in [
        "tools/example/extra.js",
        "tools/x/y/index.html",
        "tools/new-page/index.html",
        "arbitrary/index.txt",
        "llms-full-unrelated.txt",
        ".well-known/security.txt",
    ] {
        let mut want = vec![file.to_owned()];
        if ![
            "tools/new-page/index.html",
            "arbitrary/index.txt",
            "llms-full-unrelated.txt",
        ]
        .contains(&file)
        {
            want.insert(0, file.to_owned());
        }
        assert_eq!(refused(&specs, &base, &[file]), want, "{file}");
    }
    // A deleted mirror is not a rewrite either.
    let dir = staged(&base, &[]);
    git(dir.path(), &["rm", "-q", "evidence/index.txt"]);
    let deleted = git(
        dir.path(),
        &[
            "diff",
            "--cached",
            "--name-only",
            "--no-renames",
            "--diff-filter=m",
        ],
    );
    assert_eq!(deleted, "evidence/index.txt");
}

/// The globs admit only what main tracks, so every tracked file they match must be one
/// the repository declares generated.
#[test]
fn tracked_files_the_globs_match_are_declared_generated() {
    let root = repository();
    let tracked = git(
        &root,
        &[
            "ls-files",
            "--",
            ":(glob)**/index.txt",
            ":(glob)llms-full*.txt",
            ".well-known/llms.txt",
        ],
    );
    assert!(!tracked.is_empty());
    let undeclared = site_tools::review_generated::undeclared(&root, tracked.lines()).unwrap();
    assert!(undeclared.is_empty(), "{undeclared:#?}");
}

#[test]
fn pending_edits_and_the_checked_stamp_patch_are_protected() {
    let text = std::fs::read_to_string(repository().join(Path::new(WORKFLOW))).unwrap();
    let pending = job(&text, "pending");
    assert!(pending.contains(&"pull-requests: read"));
    assert!(pending.contains(
        &"if: github.ref == 'refs/heads/main' && (github.event_name != 'workflow_dispatch' || !inputs.releases_only)"
    ));
    assert!(
        job(&text, "tool-releases")
            .iter()
            .any(|line| line.contains("needs.pending.result == 'success'"))
    );
    for (name, output) in [("tool-releases", "releases"), ("stamp", "stamps")] {
        assert!(job(&text, name).iter().any(|line| {
            line.starts_with("if:")
                && line.contains(&format!("needs.pending.outputs.{output} == ''"))
        }));
    }
    let release = job(&text, "publish-tool-releases");
    let stamp = job(&text, "publish");
    assert!(stamp.contains(&"needs: [stamp, check-stamps]"));
    let replay = job(&text, "check-stamps");
    assert!(!replay.iter().any(|line| line.contains("secrets.")));
    in_order(
        &replay,
        &[
            "PATCH_SHA256: ${{ needs.stamp.outputs.patch }}",
            r#"[[ "$PATCH_SHA256" =~ ^[0-9a-f]{64}$ ]]"#,
            r#"echo "$PATCH_SHA256  $patch" | sha256sum --check --strict"#,
            r#"git apply --include=tools/index.html "$patch""#,
            "abort 'Expected only stamp advances' unless before != after && expected == after",
            r#""$tools" stamp_source_freshness"#,
            r#""$tools" build_llms_full --write"#,
            r#"git diff --binary > "$RUNNER_TEMP/replayed.patch""#,
            r#"cmp "$patch" "$RUNNER_TEMP/replayed.patch""#,
        ],
    );
    for lines in [&release, &stamp] {
        let pushes: Vec<_> = lines
            .iter()
            .filter(|l| l.starts_with("git push "))
            .copied()
            .collect();
        assert_eq!(
            pushes,
            [
                r#"git push --force-with-lease="refs/heads/$branch:" origin "HEAD:refs/heads/$branch""#
            ]
        );
    }
    assert!(release.contains(&r#"branch="$RELEASE_BRANCH-$(git rev-parse HEAD)""#));
    assert!(pending.iter().any(|l| l.contains("gh api --paginate")));
    for branch in ["BRANCH", "RELEASE_BRANCH"] {
        let pattern = format!("^{dollar}{branch}(-[0-9a-f]{{40}})?$", dollar = '$');
        assert!(pending.iter().any(|l| l.contains(&pattern)));
    }
    let update = job(&text, "update-stamp-pr");
    assert!(
        update
            .iter()
            .any(|l| l.contains(r#".user.login == "ryanduguid-source-freshness[bot]""#))
    );
    assert!(!update.iter().any(|l| l.starts_with("gh pr merge ")));
    in_order(
        &update,
        &[
            r#"if ! jq -e '.state == "open" and .draft == false and .auto_merge != null and"#,
            r#".base.ref == "main" and .mergeable_state == "behind" and"#,
            r#"gh api --method PUT "repos/$GITHUB_REPOSITORY/pulls/$PR_NUMBER/update-branch" -f expected_head_sha="$sha""#,
        ],
    );
    assert!(
        release
            .iter()
            .any(|l| l.starts_with("gh pr create --draft "))
    );
    assert!(!release.iter().any(|l| l.starts_with("gh pr merge ")));
    in_order(
        &stamp,
        &[
            "PATCH_SHA256: ${{ needs.stamp.outputs.patch }}",
            r#"echo "$PATCH_SHA256  $RUNNER_TEMP/stamps/stamps.patch" | sha256sum --check --strict"#,
            r#"git apply --index "$RUNNER_TEMP/stamps/stamps.patch""#,
            r#"metadata=$(git diff --cached --summary --no-renames)"#,
            r#"if [ -n "$unexpected$metadata" ]; then"#,
            r#"branch="$BRANCH-$sha""#,
            r#"gh pr merge "$branch" --auto --squash --match-head-commit "$sha""#,
        ],
    );
}

/// A carried licence name makes both the job that writes the refresh and the job that
/// checks it build the site, so each must install the locked gems.
#[test]
fn the_jobs_that_carry_a_licence_name_can_build_the_site() {
    let text = std::fs::read_to_string(repository().join(Path::new(WORKFLOW))).unwrap();
    for name in ["tool-releases", "check-tool-releases"] {
        let lines = job(&text, name);
        assert!(
            lines
                .iter()
                .any(|line| line.starts_with("- uses: ruby/setup-ruby@"))
                && lines.contains(&"bundler-cache: true"),
            "{name} must set up Ruby and the bundle"
        );
    }
}
