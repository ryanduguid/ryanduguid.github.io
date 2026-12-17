// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::{Result, amount, citation, date, dollars, escape, field, group, rows, time};
use serde_json::Value;
use std::cmp::Reverse;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Series {
    CarLimit,
    Kilometres,
    Division7A,
    Gic,
    Medicare,
    Resident,
    ContributionBase,
    Study,
    Super,
}

use Series::*;

// When 2 series share a date and table, keep Medicare before the resident schedule.
const SERIES: &[(Series, &str, &str)] = &[
    (CarLimit, "car-limit", "Car limit for depreciation"),
    (
        Kilometres,
        "cents-per-kilometre",
        "Cents per kilometre car expense rate",
    ),
    (
        Division7A,
        "div7a-benchmark-rate",
        "Division 7A benchmark interest rate",
    ),
    (
        Gic,
        "general-interest-charge",
        "General interest charge (GIC) annual rate",
    ),
    (
        Medicare,
        "individual-income-tax",
        "Medicare levy low-income threshold (single)",
    ),
    (
        Resident,
        "individual-income-tax",
        "Individual income tax rates (residents)",
    ),
    (
        ContributionBase,
        "maximum-contribution-base",
        "Maximum super contribution base",
    ),
    (
        Study,
        "study-loan-repayment",
        "Study and training loan minimum threshold",
    ),
    (Super, "super-guarantee", "Super guarantee rate"),
];

fn range(row: &Value) -> Result<String> {
    let from = amount(row, "income_from")?;
    if field(row, "income_to")?.is_empty() {
        let limit = from.checked_sub(1).ok_or("open bracket starts at zero")?;
        return Ok(format!("over {}", dollars(limit)?));
    }
    Ok(format!(
        "{} to {}",
        dollars(from)?,
        dollars(amount(row, "income_to")?)?
    ))
}

fn schedule(rows: &[&Value]) -> Result<String> {
    let mut brackets = Vec::new();
    for row in rows {
        let rate = field(row, "rate_percent")?;
        brackets.push((
            amount(row, "income_from")?,
            format!("{rate}% ({})", range(row)?),
        ));
    }
    brackets.sort_by_key(|b| b.0);
    if brackets.windows(2).any(|w| w[0].0 == w[1].0) {
        return Err("duplicate resident tax bracket".into());
    }
    Ok(brackets
        .into_iter()
        .map(|b| b.1)
        .collect::<Vec<_>>()
        .join("; "))
}

fn study<'a>(rows: &[&'a Value]) -> Result<(&'a Value, String)> {
    let mut nils = rows.iter().copied().filter(|r| r["basis"] == "nil");
    let nil = nils.next().ok_or("missing nil study loan bracket")?;
    if nils.next().is_some() {
        return Err("duplicate nil study loan bracket".into());
    }
    let system = if rows.iter().any(|r| r["basis"] == "marginal") {
        "marginal"
    } else {
        "whole-income"
    };
    let limit = dollars(amount(nil, "repayment_income_to")?)?;
    Ok((nil, format!("{limit} ({system} system)")))
}

fn reading<'a>(series: Series, rows: &[&'a Value]) -> Result<(&'a Value, String)> {
    let row = rows[0];
    let text = match series {
        CarLimit => amount(row, "car_limit").and_then(dollars),
        Kilometres => field(row, "cents_per_km").map(|v| format!("{v} cents")),
        Division7A => percent(row, "benchmark_rate_percent"),
        Gic => percent(row, "annual_rate_percent"),
        Medicare => range(row),
        Resident => schedule(rows),
        ContributionBase => contribution_base(row),
        Study => return study(rows),
        Super => percent(row, "general_sg_rate_percent"),
    }?;
    Ok((row, text))
}

fn percent(row: &Value, column: &str) -> Result<String> {
    Ok(format!("{}%", field(row, column)?))
}

fn contribution_base(row: &Value) -> Result<String> {
    let unit = match field(row, "basis")? {
        "annual" => "year",
        unit => unit,
    };
    Ok(format!(
        "{} per {unit}",
        dollars(amount(row, "maximum_contribution_base")?)?
    ))
}

fn column(series: Series) -> &'static str {
    match series {
        Super => "period_start",
        Gic => "quarter_start",
        _ => "income_year",
    }
}

fn effective(period: &str, column: &str) -> Result<String> {
    if column != "income_year" {
        return date(period).map(str::to_owned);
    }
    let (start, end) = period
        .split_once('-')
        .ok_or("expected income year YYYY-YY")?;
    let year = start.parse::<u16>().map_err(|_| "invalid income year")?;
    if end != format!("{:02}", (year % 100 + 1) % 100) {
        return Err(format!("invalid income year {period:?}"));
    }
    let iso = format!("{start}-07-01");
    date(&iso)?;
    Ok(iso)
}

fn periods<'a>(
    doc: &'a Value,
    table: &str,
    series: Series,
    column: &str,
) -> Result<std::collections::BTreeMap<&'a str, Vec<&'a Value>>> {
    let component = match series {
        Medicare => Some("medicare_levy_low_income_single"),
        Resident => Some("resident_tax"),
        _ => None,
    };
    let rows = rows(doc, table)?
        .iter()
        .filter(|r| component.is_none_or(|c| r["component"] == c));
    let groups = group(rows, column)?;
    let name = component.unwrap_or(table);
    if groups.is_empty() {
        return Err(format!("missing rows for {name}"));
    }
    if !matches!(series, Resident | Study) && groups.values().any(|rows| rows.len() > 1) {
        return Err(format!("{name}: more than one row for a period"));
    }
    Ok(groups)
}

fn show(series: Series, value: &str, period: &str) -> String {
    if matches!(series, Gic | Super | Resident) {
        escape(value)
    } else {
        format!("{} ({})", escape(value), escape(period))
    }
}

pub(super) fn render(doc: &Value) -> Result<(usize, String)> {
    let mut changes = Vec::new();
    for &(series, table, label) in SERIES {
        let column = column(series);
        let mut previous = None;
        let mut text = String::new();
        for (period, group) in periods(doc, table, series, column)? {
            let iso = effective(period, column)?;
            let (row, value) = reading(series, &group)?;
            // Update even on a flat year so the next change cites the immediately preceding year.
            let before = std::mem::replace(&mut text, value);
            let Some(last) = previous.replace(period) else {
                continue;
            };
            if before == text || (series == Gic && period < "2019-07-01") {
                continue;
            }
            let extra = if series == Kilometres && !row["register_id"].is_null() {
                field(row, "register_id")?
            } else {
                ""
            };
            let html = format!(
                r#"                <tr><th scope="row" class="nowrap">{}</th><td><a href="/rates/{table}/">{label}</a></td><td>{}</td><td>{}</td><td>{}</td></tr>"#,
                time(&iso)?,
                show(series, &before, last),
                show(series, &text, period),
                citation(row, extra)?
            );
            changes.push((Reverse(iso), table, html));
        }
    }
    changes.sort_by(|a, b| (&a.0, a.1).cmp(&(&b.0, b.1)));
    Ok((
        changes.len(),
        changes
            .into_iter()
            .map(|c| c.2)
            .collect::<Vec<_>>()
            .join("\n"),
    ))
}
