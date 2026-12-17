// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::{Result, amount, citation, date, dollars, escape, field, group, time};
use serde_json::Value;
use std::cmp::Reverse;

fn jurisdiction(code: &str) -> &str {
    match code {
        "AU-NSW" => "New South Wales",
        "AU-VIC" => "Victoria",
        "AU-QLD" => "Queensland",
        "AU-WA" => "Western Australia",
        "AU-SA" => "South Australia",
        "AU-TAS" => "Tasmania",
        "AU-ACT" => "Australian Capital Territory",
        "AU-NT" => "Northern Territory",
        _ => code,
    }
}

struct Band<'a> {
    row: &'a Value,
    over: u64,
    rate: f64,
    since: &'a str,
    checked: &'a str,
}

fn band(row: &Value) -> Result<Band<'_>> {
    let rate = field(row, "rate_percent")?
        .parse::<f64>()
        .ok()
        .filter(|n| (0.0..=100.0).contains(n))
        .ok_or("invalid transfer duty rate")?;
    Ok(Band {
        row,
        rate,
        over: amount(row, "value_over")?,
        since: date(field(row, "in_force_from")?)?,
        checked: date(field(row, "checked_at")?)?,
    })
}

/// A whole-value band can follow a marginal band with the same or a higher rate.
fn top_rate(bands: &[Band]) -> Result<String> {
    let mut peak = &bands[0];
    for band in bands {
        if band.rate > peak.rate {
            peak = band;
        }
    }
    let rate = field(peak.row, "rate_percent")?;
    let last = bands
        .iter()
        .find(|b| b.row["value_to"] == "")
        .unwrap_or(&bands[bands.len() - 1]);
    if peak.over != last.over && last.row["rule"] == "whole-value" {
        let start = peak
            .over
            .checked_add(1)
            .ok_or("transfer duty lower limit too large")?;
        return Ok(format!(
            "{rate}% marginal ({} to {}); {}% flat over {}",
            dollars(start)?,
            dollars(amount(peak.row, "value_to")?)?,
            field(last.row, "rate_percent")?,
            dollars(last.over)?
        ));
    }
    Ok(format!("{rate}%"))
}

pub(super) fn render(rows: &[Value]) -> Result<String> {
    let mut duties = Vec::new();
    for (code, group) in group(rows, "jurisdiction")? {
        let mut bands = group.into_iter().map(band).collect::<Result<Vec<_>>>()?;
        bands.sort_by_key(|b| b.over);
        if bands.windows(2).any(|w| w[0].over == w[1].over) {
            return Err(format!("{code}: duplicate transfer duty threshold"));
        }
        // Keep the lowest bracket on ties, irrespective of the order of the CSV.
        let latest = bands
            .iter()
            .min_by_key(|b| Reverse((b.since, b.checked)))
            .expect("group has a row");
        let name = jurisdiction(code);
        let html = format!(
            r#"                <tr><th scope="row">{}</th><td class="nowrap">{}</td><td>{}</td><td>{}</td></tr>"#,
            escape(name),
            time(latest.since)?,
            escape(&top_rate(&bands)?),
            citation(latest.row, "")?
        );
        duties.push((Reverse(latest.since), name, html));
    }
    duties.sort();
    Ok(duties
        .into_iter()
        .map(|d| d.2)
        .collect::<Vec<_>>()
        .join("\n"))
}
