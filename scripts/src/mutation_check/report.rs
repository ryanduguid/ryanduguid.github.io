// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Summarise a `site-tools mutation_check` run into `badge.json` and `report.md`
//! for the ABN and ACN calculator subset.
//!
//! Replaces `.github/mutation-score/report.mjs`.
//!
//! Run with: `site-tools mutation_report <outcomes.txt> <exit-code> <output-dir>`

use crate::mutation_check::Table;
use jiff::Timestamp;
use jiff::tz::TimeZone;
use serde_json::json;
use std::collections::HashSet;
use std::fs;
use std::path::Path;

/// Usage string printed for `--help` and wrong argument counts.
pub const USAGE: &str =
    "usage: site-tools mutation_report <outcomes-log> <exit-code> <output-dir>\n";

const SELECTED_FILE: &str = "assets/abn-acn-check.mjs";
const REPO_COMMIT_BASE: &str = "https://github.com/ryanduguid/ryanduguid.github.io/commit/";

/// Rendered mutation badge JSON and markdown summary ready to write to disk.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub struct ReportOutput {
    /// Compact Shields endpoint JSON terminated by a newline.
    pub badge_json: String,
    /// Markdown summary terminated by a newline.
    pub report_md: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct SelectedOutcome<'a> {
    name: &'a str,
    caught: bool,
}

fn is_commit_sha(revision: &str) -> bool {
    revision.len() == 40
        && revision
            .bytes()
            .all(|byte| byte.is_ascii_digit() || matches!(byte, b'a'..=b'f'))
}

fn split_outcome_lines(log_text: &str) -> Vec<&str> {
    log_text
        .trim_end()
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
        .collect()
}

fn validate_plan(table: &Table, revision: &str, line_count: usize) -> Result<(), String> {
    let total = table.mutations.len();
    let unique_names: HashSet<&str> = table.mutations.iter().map(|m| m.name.as_str()).collect();
    if !is_commit_sha(revision)
        || table.controls.is_empty()
        || unique_names.len() != total
        || line_count != table.controls.len() + total + 1
    {
        return Err("Incomplete mutation run or ambiguous plan".to_owned());
    }
    Ok(())
}

fn check_controls(table: &Table, lines: &[&str]) -> Result<(), String> {
    for (index, control) in table.controls.iter().enumerate() {
        let expected = format!("control   {}: invalid", control.name);
        if lines[index] != expected {
            return Err("The invalid control was not recognised".to_owned());
        }
    }
    Ok(())
}

fn parse_mutations<'a>(
    table: &'a Table,
    lines: &[&str],
) -> Result<(Vec<SelectedOutcome<'a>>, usize), String> {
    let mut selected = Vec::new();
    let mut missed = 0usize;
    let offset = table.controls.len();
    for (index, mutation) in table.mutations.iter().enumerate() {
        let line = lines[offset + index];
        let caught = line == format!("caught    {}", mutation.name);
        if !caught {
            if line != format!("SURVIVED {}", mutation.name) {
                return Err("Invalid, stale or missing result".to_owned());
            }
            missed += 1;
        }
        if mutation.file == SELECTED_FILE {
            selected.push(SelectedOutcome {
                name: &mutation.name,
                caught,
            });
        }
    }
    Ok((selected, missed))
}

fn render_output(
    selected: &[SelectedOutcome<'_>],
    total: usize,
    revision: &str,
    date: &str,
) -> ReportOutput {
    let caught = selected.iter().filter(|item| item.caught).count();
    let count = format!("{caught}/{}", selected.len());
    let badge = json!({
        "schemaVersion": 1,
        "label": "Calculator mutations (ABN and ACN)",
        "message": format!("{count} \u{b7} {date}"),
        "color": "23297A",
        "labelColor": "000000",
        "style": "flat",
    });
    let mut lines = vec![
        "# ABN and ACN calculator mutations".to_owned(),
        String::new(),
        format!("{date} UTC \u{b7} [Commit {revision}]({REPO_COMMIT_BASE}{revision})"),
        String::new(),
        format!("**{count}** named changes caught in {SELECTED_FILE}."),
        format!(
            "The calculator suite checked {total} changes. Only the ABN and ACN cases count here."
        ),
        String::new(),
    ];
    for item in selected {
        let suffix = if item.caught { "caught" } else { "missed" };
        lines.push(format!("- {} \u{b7} {suffix}", item.name));
    }
    ReportOutput {
        badge_json: format!("{badge}\n"),
        report_md: format!("{}\n", lines.join("\n")),
    }
}

/// Validate a `mutation_check` output log against `table` and build `badge.json` and `report.md`.
///
/// Accounts for every control and mutation before filtering down to `assets/abn-acn-check.mjs`.
pub fn generate(
    table: &Table,
    log_text: &str,
    exit_code: &str,
    revision: &str,
    date: &str,
) -> Result<ReportOutput, String> {
    let lines = split_outcome_lines(log_text);
    validate_plan(table, revision, lines.len())?;
    check_controls(table, &lines)?;
    let (selected, missed) = parse_mutations(table, &lines)?;
    let total = table.mutations.len();
    let expected = if missed > 0 {
        format!("{missed} of {total} need attention")
    } else {
        format!("{total} mutations accounted for")
    };
    let expected_exit = if missed > 0 { "1" } else { "0" };
    if selected.is_empty()
        || lines.last().copied() != Some(format!("mutation check: {expected}").as_str())
        || exit_code != expected_exit
    {
        return Err("Empty scope or inconsistent calculator results".to_owned());
    }
    Ok(render_output(&selected, total, revision, date))
}

/// Create `output_dir` (refusing if it already exists) and write `badge.json` and `report.md`.
pub fn write_report(output_dir: &Path, report: &ReportOutput) -> Result<(), String> {
    let io_err = |what: &str, err: std::io::Error| format!("{what}: {err}");
    fs::create_dir(output_dir)
        .map_err(|e| io_err(&format!("create {}", output_dir.display()), e))?;
    fs::write(output_dir.join("badge.json"), &report.badge_json)
        .map_err(|e| io_err("write badge.json", e))?;
    fs::write(output_dir.join("report.md"), &report.report_md)
        .map_err(|e| io_err("write report.md", e))?;
    Ok(())
}

/// Run the `site-tools mutation_report` subcommand.
pub fn run(args: &[String]) -> Result<u8, String> {
    let [log_path, exit_code, output_dir] = args else {
        return Err(USAGE.trim_end().to_owned());
    };
    let log_text = fs::read_to_string(log_path).map_err(|err| format!("read {log_path}: {err}"))?;
    let revision = std::env::var("GITHUB_SHA").unwrap_or_default();
    let today_utc = TimeZone::UTC
        .to_datetime(Timestamp::now())
        .date()
        .to_string();
    let table = Table::embedded();
    let report = generate(&table, &log_text, exit_code, &revision, &today_utc)?;
    write_report(Path::new(output_dir), &report)?;
    Ok(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mutation_check::Mutation;

    const SHA: &str = "0123456789abcdef0123456789abcdef01234567";
    const DATE: &str = "2026-12-18";

    fn sample_table() -> Table {
        let item = |name: &str, file: &str| Mutation {
            name: name.to_owned(),
            file: file.to_owned(),
            test: "scripts/business-calculators.test.mjs".to_owned(),
            find: "a".to_owned(),
            replace: "b".to_owned(),
        };
        Table {
            test_files: vec![],
            shared: vec![],
            controls: vec![item("broken module", "assets/abn-acn-check.mjs")],
            mutations: vec![
                item("abn weight off", "assets/abn-acn-check.mjs"),
                item("acn weight off", "assets/abn-acn-check.mjs"),
                item("other calculator", "assets/lease.mjs"),
            ],
        }
    }

    #[test]
    fn generates_exact_badge_and_report_when_all_caught() {
        let log = concat!(
            "control   broken module: invalid\r\n",
            "caught    abn weight off\r\n",
            "caught    acn weight off\r\n",
            "caught    other calculator\r\n",
            "mutation check: 3 mutations accounted for\r\n",
        );
        let out = generate(&sample_table(), log, "0", SHA, DATE).expect("valid report");
        assert_eq!(
            out.badge_json,
            concat!(
                r#"{"schemaVersion":1,"label":"Calculator mutations (ABN and ACN)","#,
                r#""message":"2/2 · 2026-12-18","color":"23297A","#,
                r#""labelColor":"000000","style":"flat"}"#,
                "\n"
            )
        );
        assert_eq!(
            out.report_md,
            concat!(
                "# ABN and ACN calculator mutations\n",
                "\n",
                "2026-12-18 UTC · [Commit 0123456789abcdef0123456789abcdef01234567]",
                "(https://github.com/ryanduguid/ryanduguid.github.io/commit/",
                "0123456789abcdef0123456789abcdef01234567)\n",
                "\n",
                "**2/2** named changes caught in assets/abn-acn-check.mjs.\n",
                "The calculator suite checked 3 changes. Only the ABN and ACN cases count here.\n",
                "\n",
                "- abn weight off · caught\n",
                "- acn weight off · caught\n",
            )
        );
    }

    #[test]
    fn generates_missed_report_with_exit_code_1() {
        let log = concat!(
            "control   broken module: invalid\n",
            "caught    abn weight off\n",
            "SURVIVED acn weight off\n",
            "caught    other calculator\n",
            "mutation check: 1 of 3 need attention\n",
        );
        let out = generate(&sample_table(), log, "1", SHA, DATE).expect("missed report");
        assert!(out.badge_json.contains(r#""message":"1/2 · 2026-12-18""#));
        assert!(out.report_md.contains("**1/2** named changes caught"));
        assert!(out.report_md.contains("- acn weight off · missed\n"));
    }

    #[test]
    fn rejects_invalid_sha_or_incomplete_log_or_mismatched_exit_code() {
        let table = sample_table();
        let good = concat!(
            "control   broken module: invalid\n",
            "caught    abn weight off\n",
            "caught    acn weight off\n",
            "caught    other calculator\n",
            "mutation check: 3 mutations accounted for\n",
        );
        assert_eq!(
            generate(&table, good, "0", "ABCDEF", DATE).unwrap_err(),
            "Incomplete mutation run or ambiguous plan"
        );
        assert_eq!(
            generate(&table, good, "1", SHA, DATE).unwrap_err(),
            "Empty scope or inconsistent calculator results"
        );
        let bad_control = good.replace("broken module: invalid", "broken module: caught");
        assert_eq!(
            generate(&table, &bad_control, "0", SHA, DATE).unwrap_err(),
            "The invalid control was not recognised"
        );
        let bad_mutation = good.replace("caught    abn weight off", "STALE     abn weight off");
        assert_eq!(
            generate(&table, &bad_mutation, "0", SHA, DATE).unwrap_err(),
            "Invalid, stale or missing result"
        );
    }

    #[test]
    fn write_report_creates_dir_and_refuses_existing() {
        let temp = tempfile::tempdir().expect("tempdir");
        let dest = temp.path().join("public-summary");
        let out = ReportOutput {
            badge_json: "{}\n".to_owned(),
            report_md: "# ok\n".to_owned(),
        };
        write_report(&dest, &out).expect("first write");
        assert_eq!(
            fs::read_to_string(dest.join("badge.json")).expect("read badge"),
            "{}\n"
        );
        assert_eq!(
            fs::read_to_string(dest.join("report.md")).expect("read report"),
            "# ok\n"
        );
        assert!(write_report(&dest, &out).is_err());
    }

    #[test]
    fn embedded_table_generates_report_with_non_empty_abn_acn_scope() {
        let table = Table::embedded();
        let mut lines: Vec<String> = table
            .controls
            .iter()
            .map(|c| format!("control   {}: invalid", c.name))
            .collect();
        lines.extend(
            table
                .mutations
                .iter()
                .map(|m| format!("caught    {}", m.name)),
        );
        lines.push(format!(
            "mutation check: {} mutations accounted for",
            table.mutations.len()
        ));
        let out = generate(&table, &lines.join("\n"), "0", SHA, DATE).expect("embedded report");
        let expected_selected = table
            .mutations
            .iter()
            .filter(|m| m.file == SELECTED_FILE)
            .count();
        assert!(expected_selected > 0);
        assert!(out.badge_json.contains(&format!(
            "\"message\":\"{expected_selected}/{expected_selected} · {DATE}\""
        )));
    }

    #[test]
    fn rejects_empty_scope_empty_controls_and_duplicate_names() {
        let mut no_selected = sample_table();
        no_selected.mutations.retain(|m| m.file != SELECTED_FILE);
        assert_eq!(
            generate(
                &no_selected,
                "control   broken module: invalid\ncaught    other calculator\nmutation check: 1 mutations accounted for\n",
                "0",
                SHA,
                DATE
            )
            .unwrap_err(),
            "Empty scope or inconsistent calculator results"
        );

        let mut no_controls = sample_table();
        no_controls.controls.clear();
        assert_eq!(
            generate(
                &no_controls,
                "caught    abn weight off\ncaught    acn weight off\ncaught    other calculator\nmutation check: 3 mutations accounted for\n",
                "0",
                SHA,
                DATE
            )
            .unwrap_err(),
            "Incomplete mutation run or ambiguous plan"
        );

        let mut dup_table = sample_table();
        let dup = dup_table.mutations[0].clone();
        dup_table.mutations.push(dup);
        assert_eq!(
            generate(
                &dup_table,
                "control   broken module: invalid\ncaught    abn weight off\ncaught    acn weight off\ncaught    other calculator\nmutation check: 4 mutations accounted for\n",
                "0",
                SHA,
                DATE
            )
            .unwrap_err(),
            "Incomplete mutation run or ambiguous plan"
        );
    }

    #[test]
    fn rejects_bad_cli_args_and_missing_log() {
        assert_eq!(run(&["--help".into()]).unwrap_err(), USAGE.trim_end());
        assert_eq!(run(&["only-one".into()]).unwrap_err(), USAGE.trim_end());
        let temp = tempfile::tempdir().expect("tempdir");
        let missing = temp.path().join("nope.log");
        assert!(
            run(&[
                missing.display().to_string(),
                "0".into(),
                temp.path().join("out").display().to_string(),
            ])
            .is_err()
        );
    }
}
