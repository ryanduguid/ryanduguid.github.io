// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! `site-tools build_rates_json`: build and check `rates/rates.json`, every row of the
//! rate CSVs under `rates/` in one file.
//!
//! Each row keeps its CSV header names and cell text unchanged, so `source_url` and
//! `checked_at` come through as `check_rates_register` holds them, and `checks` counts
//! the rows of each table by their `checked_at`, newest date first: the dates the current
//! figures were last checked, not a history of changes. The announced measures
//! and the register are not rate tables (see `rates_register::rate_tables`) and stay out.
//! `--write` rewrites the file; `--check` fails when the committed file differs.
use crate::py;
use crate::pyargs::{Parsed, Parser};
use crate::pyjson::{self, Dump, Json};
use crate::rates_register::{posix_rel, rate_tables};
use num_bigint::BigInt;
use std::cmp::Reverse;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const RATES_JSON_REL: &str = "rates/rates.json";
const SITE: &str = "https://duguid.com.au";
/// Rights in the rate compilation and its source material.
pub const LICENCE: &str = "Ryan Duguid’s data compilation retains the Ryan Duguid Public Attribution Licence 1.0. See LICENSE-DATA-AND-ARTWORK and NOTICE. Source material retains its own terms.";
const LICENCE_URL: &str = "https://duguid.com.au/LICENSE-DATA-AND-ARTWORK";
const ADVICE_STATUS: &str =
    "Not advice. Verify each figure against its primary source at the time of use.";
const PARSER: Parser = Parser {
    prog: "site-tools build_rates_json",
    usage: include_str!("help/build_rates_json.usage"),
    help: include_str!("help/build_rates_json.txt"),
    flags: &["--write", "--check"],
    exclusive: &["--write", "--check"],
    required: true,
};

type Result<T> = std::result::Result<T, String>;

fn path(root: &Path) -> PathBuf {
    py::resolve(root).join(RATES_JSON_REL)
}

fn text(value: &str) -> Json {
    Json::Str(value.to_owned())
}

/// One table's rows, each an object of its header names and cell text. A row with more
/// or fewer cells than the header is an error, not a padded or truncated row, as is a
/// header that names a column twice, which would give a row the same key twice.
fn table_rows(csv: &str, name: &str) -> Result<Vec<Json>> {
    let csv = csv.strip_prefix('\u{feff}').unwrap_or(csv);
    let mut rows = crate::pycsv::reader(csv)?.into_iter();
    let header = rows.next().ok_or_else(|| format!("{name}: no header"))?;
    if let Some(column) = header
        .iter()
        .enumerate()
        .find_map(|(i, column)| header[..i].contains(column).then_some(column))
    {
        return Err(format!("{name}: column {column} appears more than once"));
    }
    let mut out = Vec::new();
    for (index, row) in rows.filter(|r| !r.is_empty()).enumerate() {
        if row.len() != header.len() {
            return Err(format!(
                "{name} row {}: {} cells under {} columns",
                index + 1,
                row.len(),
                header.len()
            ));
        }
        out.push(Json::Object(
            header
                .iter()
                .cloned()
                .zip(row.into_iter().map(Json::Str))
                .collect(),
        ));
    }
    Ok(out)
}

/// Rows per (check date, table), newest date first and then by table.
type Checks = BTreeMap<(Reverse<String>, String), u32>;

/// Count each of `table`'s rows under its check date.
fn count_checks(checks: &mut Checks, table: &str, rows: &[Json]) {
    for row in rows {
        let date = row
            .get("checked_at")
            .and_then(Json::as_str)
            .unwrap_or_default();
        *checks
            .entry((Reverse(date.to_owned()), table.to_owned()))
            .or_default() += 1;
    }
}

/// Newest first, then by table: a reader sees the latest checks without reading the rows.
fn checks_list(checks: Checks) -> Vec<Json> {
    checks
        .into_iter()
        .map(|((Reverse(date), table), count)| {
            Json::Object(vec![
                ("checked_at".into(), Json::Str(date)),
                ("table".into(), Json::Str(table)),
                ("row_count".into(), Json::Int(BigInt::from(count))),
            ])
        })
        .collect()
}

/// The text `rates/rates.json` should hold for the CSVs under `root/rates`.
pub fn build(root: &Path) -> Result<String> {
    let rates = py::resolve(root).join("rates");
    let mut failures = Vec::new();
    let paths = rate_tables(&rates, &mut failures)?;
    if !failures.is_empty() {
        return Err(failures.join("; "));
    }
    let mut tables = Vec::new();
    let mut checks = Checks::new();
    for csv in paths {
        let rel = posix_rel(&csv, &rates);
        let table = rel.split('/').next().unwrap_or_default().to_owned();
        let rows = table_rows(&crate::read(&csv)?, &rel)?;
        count_checks(&mut checks, &table, &rows);
        tables.push(Json::Object(vec![
            ("table".into(), text(&table)),
            ("page".into(), Json::Str(format!("{SITE}/rates/{table}/"))),
            ("csv".into(), Json::Str(format!("{SITE}/rates/{rel}"))),
            ("rows".into(), Json::Array(rows)),
        ]));
    }
    let checks = checks_list(checks);
    let document = Json::Object(vec![
        ("schema_version".into(), Json::Int(BigInt::from(1))),
        (
            "description".into(),
            text(
                "Every row of the rate tables under https://duguid.com.au/rates/, built from their CSVs. Each value is the CSV cell's text; source_url and checked_at give each row's primary source and the date it was last checked against it. checks lists the dates the current rows were last checked, newest first, with the number of each table's rows last checked on each; it is not a history of changes.",
            ),
        ),
        ("licence".into(), text(LICENCE)),
        ("licence_url".into(), text(LICENCE_URL)),
        ("advice_status".into(), text(ADVICE_STATUS)),
        ("checks".into(), Json::Array(checks)),
        ("tables".into(), Json::Array(tables)),
    ]);
    Ok(pyjson::dumps(
        &document,
        Dump {
            indent: Some(2),
            ensure_ascii: false,
            ..Dump::default()
        },
    ) + "\n")
}

/// The failures of the committed file against the CSVs: none when it matches byte for byte.
pub fn check(root: &Path) -> Result<Vec<String>> {
    let expected = build(root)?;
    let committed = std::fs::read_to_string(path(root)).ok();
    Ok(match committed {
        Some(text) if text == expected => Vec::new(),
        Some(_) => vec![format!(
            "{RATES_JSON_REL} differs from the rate CSVs; run site-tools build_rates_json --write"
        )],
        None => vec![format!(
            "{RATES_JSON_REL} is missing; run site-tools build_rates_json --write"
        )],
    })
}

fn say(text: &str) -> Result<()> {
    crate::print_text(text, false).map_err(|e| e.to_string())
}

pub fn run(root: &Path, args: &[String]) -> Result<u8> {
    let flags = match PARSER.parse(args) {
        Parsed::Flags(flags) => flags,
        Parsed::Exit(code) => return Ok(code),
    };
    if flags.contains(&"--write") {
        let target = path(root);
        std::fs::write(&target, build(root)?)
            .map_err(|e| py::oserror_str(&e, &target.to_string_lossy(), py::OsStyle::Errno))?;
        say(&format!("{RATES_JSON_REL} written\n"))?;
        return Ok(0);
    }
    let failures = check(root)?;
    for failure in &failures {
        say(&format!("rates json: {failure}\n"))?;
    }
    if !failures.is_empty() {
        return Ok(1);
    }
    let undeclared = crate::review_generated::undeclared(root, [RATES_JSON_REL])?;
    if !undeclared.is_empty() {
        say(&format!("{}\n", undeclared.join("\n")))?;
        return Ok(1);
    }
    say(&format!("{RATES_JSON_REL} matches the rate CSVs\n"))?;
    Ok(0)
}
