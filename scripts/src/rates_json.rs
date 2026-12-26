// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! `site-tools build_rates_json`: build and check `rates/rates.json`, every row of the
//! rate CSVs under `rates/` and the tracked measures under `rates/announced-not-yet-law/`.
//!
//! Each rate row keeps its CSV header names and cell text plus `status` (`"announced"`
//! or `"legislated"`), so `source_url` and `checked_at` come through as
//! `check_rates_register` holds them, and `checks` counts the rows of each table by their
//! `checked_at`, newest date first. When `rates/announced-not-yet-law/announced-measures.csv`
//! exists, `announced_measures` carries each tracked measure with its verified `status`
//! (`"announced"` or `"legislated"`), its ATO summary text in `ato_status` and its primary
//! `source_url`. `--check` validates the document against `rates/rates.schema.json`.
use crate::py;
use crate::pyargs::{Parsed, Parser};
use crate::pyjson::{self, Dump, Json};
use crate::rates_register::{posix_rel, rate_tables};
use num_bigint::{BigInt, Sign};
use regex::Regex;
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

pub const RATES_JSON_REL: &str = "rates/rates.json";
pub const RATES_SCHEMA_REL: &str = "rates/rates.schema.json";
pub const RATES_SCHEMA_ID: &str = "https://duguid.com.au/rates/rates.schema.json";
const ANNOUNCED_REL: &str = "announced-not-yet-law/announced-measures.csv";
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

/// Header columns and non-empty data rows from one CSV, rejecting missing headers,
/// duplicate columns and ragged rows.
fn csv_records(csv: &str, name: &str) -> Result<(Vec<String>, Vec<Vec<String>>)> {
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
        out.push(row);
    }
    Ok((header, out))
}

/// One rate table's rows, keeping CSV header names and cell text and ensuring each row
/// carries `status` (`"announced"` or `"legislated"`).
fn table_rows(csv: &str, name: &str) -> Result<Vec<Json>> {
    let (header, rows) = csv_records(csv, name)?;
    let status_col = header.iter().position(|column| column == "status");
    let mut out = Vec::with_capacity(rows.len());
    for (index, row) in rows.into_iter().enumerate() {
        if let Some(i) = status_col
            && !matches!(row[i].as_str(), "announced" | "legislated")
        {
            return Err(format!(
                "{name} row {}: status {} must be 'announced' or 'legislated'",
                index + 1,
                py::repr_str(&row[i])
            ));
        }
        let mut pairs: Vec<(String, Json)> = header
            .iter()
            .cloned()
            .zip(row.into_iter().map(Json::Str))
            .collect();
        if status_col.is_none() {
            pairs.push(("status".into(), Json::str_obj("legislated")));
        }
        out.push(Json::Object(pairs));
    }
    Ok(out)
}

fn col_idx(header: &[String], column: &str) -> Result<usize> {
    header
        .iter()
        .position(|h| h == column)
        .ok_or_else(|| format!("{ANNOUNCED_REL}: missing column {column}"))
}

fn is_enacted_legislation_id(rest: &str) -> bool {
    rest.split_once('/').is_some_and(|(id, _)| {
        let b = id.as_bytes();
        b.len() > 6
            && matches!((b[0], b[5]), (b'C', b'A') | (b'F', b'L'))
            && b[1..5].iter().all(u8::is_ascii_digit)
            && b[6..].iter().all(u8::is_ascii_digit)
    })
}

/// One `;`-separated clause of `bill_stage` that records an Act's assent or an
/// instrument's registration on a stated day, with only spaces around it;
/// `rates.schema.json` holds the same rule.
static ENACTMENT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(?:Act No\. [0-9]+ of [0-9]{4}(?: and Act No\. [0-9]+ of [0-9]{4})*, Royal Assent|F[0-9]{4}L[0-9]+,? registered) [0-9]{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) [0-9]{4}$",
    )
    .expect("enactment pattern compiles")
});

fn has_enactment_evidence(bill_stage: &str) -> bool {
    bill_stage
        .split(';')
        .any(|clause| ENACTMENT.is_match(clause.trim_matches(' ')))
}

fn classify_measure(
    ato_status: &str,
    stage_url: &str,
    bill_stage: &str,
    stage_date: &str,
    at: &str,
) -> Result<&'static str> {
    if let Some(rest) = stage_url.strip_prefix("https://www.legislation.gov.au/") {
        if !is_enacted_legislation_id(rest) {
            return Err(format!(
                "{at}: enacted row needs Act or legislative instrument legislation.gov.au URL"
            ));
        }
        if !has_enactment_evidence(bill_stage) {
            return Err(format!(
                "{at}: enacted row needs Royal Assent or registered enactment evidence in bill_stage"
            ));
        }
        if crate::iso_day(stage_date).is_none() {
            return Err(format!("{at}: enacted row needs YYYY-MM-DD stage_date"));
        }
        return Ok("legislated");
    }
    if ato_status.starts_with("ATO-reported legislation") {
        return Err(format!(
            "{at}: ATO-reported legislation requires legislation.gov.au stage_source_url"
        ));
    }
    if stage_url.starts_with("https://www.aph.gov.au/")
        || stage_url.starts_with("https://consult.treasury.gov.au/")
    {
        return Ok("announced");
    }
    Err(format!("{at}: unsupported stage_source_url {stage_url}"))
}

fn measure_row(header: &[String], row: &[String], legal_status: &str, stage_url: &str) -> Json {
    let mut pairs = Vec::with_capacity(header.len() + 2);
    for (col, val) in header.iter().zip(row.iter()) {
        if col == "status" {
            pairs.push(("status".into(), Json::str_obj(legal_status)));
            pairs.push(("ato_status".into(), Json::str_obj(val)));
        } else if col == "checked_at" {
            pairs.push(("source_url".into(), Json::str_obj(stage_url)));
            pairs.push(("checked_at".into(), Json::str_obj(val)));
        } else {
            pairs.push((col.clone(), Json::str_obj(val)));
        }
    }
    Json::Object(pairs)
}

fn announced_measures(csv: &str) -> Result<Json> {
    let (header, records) = csv_records(csv, ANNOUNCED_REL)?;
    if records.is_empty() {
        return Err(format!("{ANNOUNCED_REL}: no rows"));
    }
    let status_col = col_idx(&header, "status")?;
    let checked_col = col_idx(&header, "checked_at")?;
    let bill_col = col_idx(&header, "bill_stage")?;
    let stage_date_col = col_idx(&header, "stage_date")?;
    let stage_url_col = col_idx(&header, "stage_source_url")?;

    let mut checks: BTreeMap<Reverse<String>, u32> = BTreeMap::new();
    let mut rows = Vec::with_capacity(records.len());
    for (index, row) in records.into_iter().enumerate() {
        let at = format!("{ANNOUNCED_REL} row {}", index + 1);
        let stage_url = &row[stage_url_col];
        let legal_status = classify_measure(
            &row[status_col],
            stage_url,
            &row[bill_col],
            &row[stage_date_col],
            &at,
        )?;
        *checks.entry(Reverse(row[checked_col].clone())).or_default() += 1;
        rows.push(measure_row(&header, &row, legal_status, stage_url));
    }

    let checks_json: Vec<Json> = checks
        .into_iter()
        .map(|(Reverse(date), count)| {
            Json::Object(vec![
                ("checked_at".into(), Json::str_obj(&date)),
                ("row_count".into(), Json::Int(BigInt::from(count))),
            ])
        })
        .collect();

    Ok(Json::Object(vec![
        ("table".into(), Json::str_obj("announced-not-yet-law")),
        (
            "page".into(),
            Json::str_obj(&format!("{SITE}/rates/announced-not-yet-law/")),
        ),
        (
            "csv".into(),
            Json::str_obj(&format!("{SITE}/rates/{ANNOUNCED_REL}")),
        ),
        ("checks".into(), Json::Array(checks_json)),
        ("rows".into(), Json::Array(rows)),
    ]))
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

fn compile_regex<'a>(
    cache: &'a mut HashMap<String, Regex>,
    pattern: &str,
    at: &str,
) -> Result<&'a Regex> {
    if !cache.contains_key(pattern) {
        let compiled =
            Regex::new(pattern).map_err(|e| format!("{at}: invalid schema pattern: {e}"))?;
        cache.insert(pattern.to_owned(), compiled);
    }
    Ok(&cache[pattern])
}

fn check_schema_meta(value: &Json, schema: &Json, at: &str, out: &mut Vec<String>) -> Result<bool> {
    if let Some(expected) = schema.get("const")
        && value != expected
    {
        out.push(format!(
            "{at}: expected {}, got {}",
            expected.repr(),
            value.repr()
        ));
    }
    if let Some(Json::Array(allowed)) = schema.get("enum")
        && !allowed.contains(value)
    {
        out.push(format!("{at}: {} not in allowed enum", value.repr()));
    }
    let Some(Json::Str(kind)) = schema.get("type") else {
        return Ok(true);
    };
    // `preflight` admits only these 4 types.
    let matches_type = match kind.as_str() {
        "object" => matches!(value, Json::Object(_)),
        "array" => matches!(value, Json::Array(_)),
        "string" => matches!(value, Json::Str(_)),
        _ => matches!(value, Json::Int(_)),
    };
    if !matches_type {
        out.push(format!("{at}: expected {kind}, got {}", value.repr()));
        return Ok(false);
    }
    Ok(true)
}

fn check_schema_string(
    s: &str,
    schema: &Json,
    at: &str,
    patterns: &mut HashMap<String, Regex>,
    out: &mut Vec<String>,
) -> Result<()> {
    if let Some(Json::Int(min)) = schema.get("minLength")
        && BigInt::from(s.chars().count()) < *min
    {
        out.push(format!("{at}: shorter than minLength {min}"));
    }
    if let Some(Json::Str(pat)) = schema.get("pattern")
        && !compile_regex(patterns, pat, at)?.is_match(s)
    {
        out.push(format!("{at}: {} does not match /{pat}/", py::repr_str(s)));
    }
    if schema.get("format").is_some() && crate::iso_day(s).is_none() {
        out.push(format!("{at}: {} is not a calendar date", py::repr_str(s)));
    }
    Ok(())
}

fn check_schema_array(
    items: &[Json],
    schema: &Json,
    at: &str,
    patterns: &mut HashMap<String, Regex>,
    out: &mut Vec<String>,
) -> Result<()> {
    if let Some(Json::Int(min)) = schema.get("minItems")
        && BigInt::from(items.len()) < *min
    {
        out.push(format!("{at}: has {} items, minimum {min}", items.len()));
    }
    if let Some(item_schema) = schema.get("items") {
        for (index, item) in items.iter().enumerate() {
            check_schema_node(item, item_schema, &format!("{at}[{index}]"), patterns, out)?;
        }
    }
    Ok(())
}

fn check_schema_object(
    pairs: &[(String, Json)],
    value: &Json,
    schema: &Json,
    at: &str,
    patterns: &mut HashMap<String, Regex>,
    out: &mut Vec<String>,
) -> Result<()> {
    if let Some(Json::Array(required)) = schema.get("required") {
        for key in required.iter().filter_map(Json::as_str) {
            if value.get(key).is_none() {
                out.push(format!("{at}: missing required field {key}"));
            }
        }
    }
    let props = schema.get("properties");
    let additional = schema.get("additionalProperties");
    for (key, member) in pairs {
        let child = format!("{at}.{key}");
        if let Some(sub) = props.and_then(|p| p.get(key)) {
            check_schema_node(member, sub, &child, patterns, out)?;
        } else if matches!(additional, Some(Json::Bool(false))) {
            out.push(format!("{at}: unexpected field {key}"));
        } else if let Some(sub @ Json::Object(_)) = additional {
            check_schema_node(member, sub, &child, patterns, out)?;
        }
    }
    Ok(())
}

/// Whether `value` suits schema keyword `key`; `None` when the validator does not enforce
/// `key`. `preflight` checks the subschemas under `items`, `properties`,
/// `additionalProperties` and `allOf`.
fn keyword_value_ok(key: &str, value: &Json) -> Option<bool> {
    Some(match key {
        "$schema" | "$id" | "title" | "description" => matches!(value, Json::Str(_)),
        "pattern" => value.as_str().is_some_and(|p| Regex::new(p).is_ok()),
        "type" => matches!(
            value.as_str(),
            Some("object" | "array" | "string" | "integer")
        ),
        "format" => value.as_str() == Some("date"),
        "enum" => matches!(value, Json::Array(_)),
        "allOf" => matches!(value, Json::Array(rules) if !rules.is_empty()),
        "minimum" => matches!(value, Json::Int(_)),
        "minLength" | "minItems" => matches!(value, Json::Int(n) if n.sign() != Sign::Minus),
        "required" => {
            matches!(value, Json::Array(keys) if keys.iter().all(|k| k.as_str().is_some()))
        }
        "properties" => matches!(value, Json::Object(_)),
        "const" | "items" | "additionalProperties" => true,
        _ => return None,
    })
}

/// Reject a schema with a keyword or keyword value the validator does not enforce,
/// wherever it sits, so a branch the document never reaches cannot hide one.
fn preflight(schema: &Json, at: &str) -> Result<()> {
    let Json::Object(pairs) = schema else {
        return Err(format!("{at}: schema node must be an object"));
    };
    for (key, value) in pairs {
        let here = format!("{at}/{key}");
        match keyword_value_ok(key, value) {
            None => return Err(format!("{at}: unsupported schema keyword {key}")),
            Some(false) => return Err(format!("{here}: unsupported value {}", value.repr())),
            Some(true) => {}
        }
        match (key.as_str(), value) {
            ("additionalProperties", Json::Bool(_)) => {}
            ("items" | "additionalProperties", sub) => preflight(sub, &here)?,
            ("properties", Json::Object(props)) => {
                for (name, sub) in props {
                    preflight(sub, &format!("{here}/{name}"))?;
                }
            }
            ("allOf", Json::Array(rules)) => {
                for (index, rule) in rules.iter().enumerate() {
                    preflight_rule(rule, &format!("{here}/{index}"))?;
                }
            }
            _ => {}
        }
    }
    Ok(())
}

/// An `allOf` entry is a subschema, or a conditional with exactly `if` and `then`.
fn preflight_rule(rule: &Json, at: &str) -> Result<()> {
    let (Some(if_schema), Some(then_schema)) = (rule.get("if"), rule.get("then")) else {
        if rule.get("if").is_some() || rule.get("then").is_some() {
            return Err(format!("{at}: conditional allOf requires both if and then"));
        }
        return preflight(rule, at);
    };
    if matches!(rule, Json::Object(pairs) if pairs.len() != 2) {
        return Err(format!("{at}: conditional allOf allows only if and then"));
    }
    preflight(if_schema, &format!("{at}/if"))?;
    preflight(then_schema, &format!("{at}/then"))
}

fn check_schema_allof(
    value: &Json,
    schema: &Json,
    at: &str,
    patterns: &mut HashMap<String, Regex>,
    out: &mut Vec<String>,
) -> Result<()> {
    let Some(Json::Array(rules)) = schema.get("allOf") else {
        return Ok(());
    };
    for rule in rules {
        if let (Some(if_schema), Some(then_schema)) = (rule.get("if"), rule.get("then")) {
            let mut condition = Vec::new();
            check_schema_node(value, if_schema, at, patterns, &mut condition)?;
            if condition.is_empty() {
                check_schema_node(value, then_schema, at, patterns, out)?;
            }
        } else {
            check_schema_node(value, rule, at, patterns, out)?;
        }
    }
    Ok(())
}

fn check_schema_node(
    value: &Json,
    schema: &Json,
    at: &str,
    patterns: &mut HashMap<String, Regex>,
    out: &mut Vec<String>,
) -> Result<()> {
    if !check_schema_meta(value, schema, at, out)? {
        return Ok(());
    }
    match value {
        Json::Str(s) => check_schema_string(s, schema, at, patterns, out)?,
        Json::Int(n) => {
            if let Some(Json::Int(min)) = schema.get("minimum")
                && n < min
            {
                out.push(format!("{at}: {n} is below minimum {min}"));
            }
        }
        Json::Array(items) => check_schema_array(items, schema, at, patterns, out)?,
        Json::Object(pairs) => check_schema_object(pairs, value, schema, at, patterns, out)?,
        _ => {}
    }
    check_schema_allof(value, schema, at, patterns, out)
}

/// Validate a decoded `rates.json` document against a decoded schema object.
pub fn validate_against_schema(
    document: &Json,
    schema: &Json,
    failures: &mut Vec<String>,
) -> Result<()> {
    if schema.get("$id").and_then(Json::as_str) != Some(RATES_SCHEMA_ID) {
        failures.push(format!("{RATES_SCHEMA_REL}: $id must be {RATES_SCHEMA_ID}"));
    }
    preflight(schema, "$")?;
    let mut patterns = HashMap::new();
    check_schema_node(document, schema, "$", &mut patterns, failures)
}

fn build_tables(rates: &Path) -> Result<(Vec<Json>, Vec<Json>)> {
    let mut failures = Vec::new();
    let paths = rate_tables(rates, &mut failures)?;
    if !failures.is_empty() {
        return Err(failures.join("; "));
    }
    let mut tables = Vec::new();
    let mut checks = Checks::new();
    for csv in paths {
        let rel = posix_rel(&csv, rates);
        let table = rel.split('/').next().unwrap_or_default().to_owned();
        let rows = table_rows(&crate::read(&csv)?, &rel)?;
        count_checks(&mut checks, &table, &rows);
        tables.push(Json::Object(vec![
            ("table".into(), Json::str_obj(&table)),
            ("page".into(), Json::Str(format!("{SITE}/rates/{table}/"))),
            ("csv".into(), Json::Str(format!("{SITE}/rates/{rel}"))),
            ("rows".into(), Json::Array(rows)),
        ]));
    }
    Ok((checks_list(checks), tables))
}

fn build_document(root: &Path) -> Result<(Json, String)> {
    let rates = py::resolve(root).join("rates");
    let (checks, tables) = build_tables(&rates)?;
    let mut fields = vec![
        ("schema_version".into(), Json::Int(BigInt::from(1))),
        (
            "description".into(),
            Json::str_obj(
                "Every row of the 12 CSVs (11 enacted rate tables and 1 announced-measures table) under https://duguid.com.au/rates/, built from their CSVs. Each row carries status ('announced' or 'legislated'), its source_url and checked_at. checks lists the dates each table's current rows were last checked, newest first; it is not a history of changes.",
            ),
        ),
        ("licence".into(), Json::str_obj(LICENCE)),
        ("licence_url".into(), Json::str_obj(LICENCE_URL)),
        ("advice_status".into(), Json::str_obj(ADVICE_STATUS)),
        ("checks".into(), Json::Array(checks)),
        ("tables".into(), Json::Array(tables)),
    ];
    let announced = rates.join(ANNOUNCED_REL);
    if announced.is_file() {
        fields.push((
            "announced_measures".into(),
            announced_measures(&crate::read(&announced)?)?,
        ));
    }
    let document = Json::Object(fields);
    let text = pyjson::dumps(
        &document,
        Dump {
            indent: Some(2),
            ensure_ascii: false,
            ..Dump::default()
        },
    ) + "\n";
    Ok((document, text))
}

/// The text `rates/rates.json` should hold for the CSVs under `root/rates`.
pub fn build(root: &Path) -> Result<String> {
    build_document(root).map(|(_, text)| text)
}

/// The failures of the committed file against the CSVs and `rates/rates.schema.json`: none
/// when the bytes match and the document satisfies the schema.
pub fn check(root: &Path) -> Result<Vec<String>> {
    let (doc, expected) = build_document(root)?;
    let schema_path = py::resolve(root).join(RATES_SCHEMA_REL);
    if !schema_path.is_file() {
        return Ok(vec![format!("{RATES_SCHEMA_REL} is missing")]);
    }
    let schema = pyjson::loads(&crate::read(&schema_path)?).map_err(|e| e.to_string())?;
    let mut failures = Vec::new();
    validate_against_schema(&doc, &schema, &mut failures)?;
    if !failures.is_empty() {
        return Ok(failures);
    }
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
