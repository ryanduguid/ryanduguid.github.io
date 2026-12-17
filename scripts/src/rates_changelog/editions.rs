// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Annual CSV downloads use the original lines of the rolling table.
use super::{Result, array, field};
use crate::rates_register::is_year_pinned_csv;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

pub(super) struct Table<'a> {
    name: &'a str,
    csv: &'a str,
    years: BTreeSet<&'a str>,
}

fn label(name: &str) -> &str {
    match name {
        "car-limit" => "Car limit for depreciation",
        "cents-per-kilometre" => "Cents per kilometre car expense rate",
        "div7a-benchmark-rate" => "Division 7A benchmark interest rate",
        "individual-income-tax" => "Individual income tax rates",
        "maximum-contribution-base" => "Maximum super contribution base",
        "study-loan-repayment" => "Study and training loan repayment thresholds",
        _ => name,
    }
}

pub(super) fn tables(doc: &Value) -> Result<Vec<Table<'_>>> {
    let mut tables = Vec::new();
    for entry in array(doc, "tables")? {
        let name = field(entry, "table")?;
        let years: BTreeSet<_> = entry["rows"]
            .as_array()
            .ok_or_else(|| format!("{name}: expected rows"))?
            .iter()
            .filter_map(|row| row["income_year"].as_str())
            .filter(|year| year.len() == 7 && is_year_pinned_csv(&format!("{name}-{year}.csv")))
            .collect();
        if years.is_empty() {
            continue;
        }
        let csv = field(entry, "csv")?
            .strip_prefix(&format!("https://duguid.com.au/rates/{name}/"))
            .filter(|file| !is_year_pinned_csv(file))
            .and_then(|s| s.strip_suffix(".csv"))
            .ok_or("invalid rolling CSV URL")?;
        for part in [name, csv] {
            if part.is_empty()
                || !part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            {
                return Err(format!("invalid table or CSV name {part:?}"));
            }
        }
        tables.push(Table { name, csv, years });
    }
    tables.sort_by_key(|table| table.name);
    Ok(tables)
}

pub(super) fn render(tables: &[Table<'_>]) -> String {
    tables.iter().map(|table| {
        let name = table.name;
        let links = table.years.iter().rev().map(|year| {
            format!(r#"<a href="/rates/{name}/{name}-{year}.csv">{name}-{year}.csv</a>"#)
        }).collect::<Vec<_>>().join(", ");
        format!(r#"                <tr><th scope="row"><a href="/rates/{name}/">{}</a></th><td>{links}</td></tr>"#, label(name))
    }).collect::<Vec<_>>().join("\n")
}

pub(super) fn files(root: &Path, tables: &[Table<'_>]) -> Result<BTreeMap<String, String>> {
    let mut files = BTreeMap::new();
    for table in tables {
        let name = table.name;
        let csv = root.join(format!("rates/{name}/{}.csv", table.csv));
        let source = crate::read(&csv)?;
        let mut lines = source.lines().filter(|line| !line.is_empty());
        let header = lines
            .next()
            .ok_or_else(|| format!("empty CSV for {name}"))?;
        let mut rows = BTreeMap::<_, String>::new();
        for line in lines {
            let (year, _) = line.split_once(',').ok_or("expected a CSV row")?;
            let text = rows.entry(year).or_default();
            text.push_str(line);
            text.push('\n');
        }
        for year in &table.years {
            let content = rows
                .get(year)
                .ok_or_else(|| format!("missing {name} rows for {year}"))?;
            files.insert(
                format!("rates/{name}/{name}-{year}.csv"),
                format!("{header}\n{content}"),
            );
        }
    }
    Ok(files)
}

pub(super) fn check_stale(
    root: &Path,
    tables: &[Table<'_>],
    files: &BTreeMap<String, String>,
) -> Result<()> {
    for table in tables {
        let dir = format!("rates/{}", table.name);
        let entries = std::fs::read_dir(root.join(&dir)).map_err(|e| format!("{dir}: {e}"))?;
        for entry in entries {
            let name = entry.map_err(|e| format!("{dir}: {e}"))?.file_name();
            let name = name.to_string_lossy();
            let path = format!("{dir}/{name}");
            if is_year_pinned_csv(&name) && !files.contains_key(&path) {
                return Err(format!("{path} is stale; remove it"));
            }
        }
    }
    Ok(())
}
