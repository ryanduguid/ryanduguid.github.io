// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Build the chronological changes and current schedules from the enacted rate tables.
use crate::py::Date;
use crate::rates_json::RATES_JSON_REL;
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;

mod changes;
mod duty;
mod editions;

type Result<T> = std::result::Result<T, String>;
const OUTPUT: &str = "rates/changelog/index.html";

fn field<'a>(row: &'a Value, name: &str) -> Result<&'a str> {
    row[name]
        .as_str()
        .ok_or_else(|| format!("expected text in {name}"))
}

fn array<'a>(doc: &'a Value, name: &str) -> Result<&'a [Value]> {
    doc[name]
        .as_array()
        .map(Vec::as_slice)
        .filter(|items| !items.is_empty())
        .ok_or_else(|| format!("expected non-empty {name}"))
}

fn rows<'a>(doc: &'a Value, name: &str) -> Result<&'a [Value]> {
    let mut tables = array(doc, "tables")?.iter().filter(|t| t["table"] == name);
    let table = tables
        .next()
        .ok_or_else(|| format!("missing table {name}"))?;
    if tables.next().is_some() {
        return Err(format!("duplicate table {name}"));
    }
    array(table, "rows").map_err(|error| format!("{name}: {error}"))
}

fn check_source(row: &Value) -> Result<()> {
    if row.get("status").is_some_and(|s| s != "legislated") {
        return Err("expected only legislated rows".into());
    }
    date(field(row, "checked_at")?)?;
    source_url(field(row, "source_url")?)?;
    Ok(())
}

struct Schedule<'a> {
    row: &'a Value,
    link: String,
    checked: String,
}

/// Only publish a single schedule when every row supports the summary.
fn single<'a>(doc: &'a Value, table: &str, keys: &[&str]) -> Result<Schedule<'a>> {
    let rows = rows(doc, table)?;
    let first = &rows[0];
    for row in rows {
        check_source(row)?;
        for key in keys {
            if field(row, key)? != field(first, key)? {
                return Err(format!("{table}: conflicting {key}"));
            }
        }
    }
    Ok(Schedule {
        row: first,
        link: link(first, "")?,
        checked: time(field(first, "checked_at")?)?,
    })
}

fn group<'a>(
    rows: impl IntoIterator<Item = &'a Value>,
    key: &str,
) -> Result<BTreeMap<&'a str, Vec<&'a Value>>> {
    let mut groups = BTreeMap::<_, Vec<_>>::new();
    for row in rows {
        check_source(row)?;
        groups.entry(field(row, key)?).or_default().push(row);
    }
    Ok(groups)
}

fn amount(row: &Value, key: &str) -> Result<u64> {
    field(row, key)?
        .parse()
        .map_err(|_| format!("expected whole dollars in {key}"))
}

fn dollars(n: u64) -> Result<String> {
    let value = crate::pyjson::Json::Int(n.into());
    Ok(format!("${}", crate::pyformat::format_value(&value, ",")?))
}

fn escape(text: &str) -> String {
    crate::html::escape(text, true).replace("&#x27;", "&#39;")
}

fn date(iso: &str) -> Result<&str> {
    Date::fromisoformat(iso)
        .filter(|d| d.isoformat() == iso)
        .map(|_| iso)
        .ok_or_else(|| format!("invalid date {iso:?}"))
}

fn time(iso: &str) -> Result<String> {
    let label = crate::source_freshness::format_date(date(iso)?);
    Ok(format!(r#"<time datetime="{iso}">{label}</time>"#))
}

fn source_name(host: &str) -> &str {
    let mut domain = host;
    loop {
        return match domain {
            "ato.gov.au" => "ATO",
            "rba.gov.au" => "RBA",
            "legislation.gov.au" => "Federal Register of Legislation",
            "revenue.nsw.gov.au" => "Revenue NSW",
            "sro.vic.gov.au" => "SRO Victoria",
            "qro.qld.gov.au" => "Queensland Revenue Office",
            "wa.gov.au" => "RevenueWA",
            "revenuesa.sa.gov.au" => "RevenueSA",
            "sro.tas.gov.au" => "SRO Tasmania",
            "legislation.act.gov.au" => "ACT Legislation Register",
            "legislation.nt.gov.au" => "NT Legislation",
            _ => {
                let Some((_, parent)) = domain.split_once('.') else {
                    return host;
                };
                domain = parent;
                continue;
            }
        };
    }
}

fn source_url(url: &str) -> Result<url::Url> {
    let parsed = url::Url::parse(url).map_err(|e| format!("invalid source_url: {e}"))?;
    if !url
        .get(..8)
        .is_some_and(|scheme| scheme.eq_ignore_ascii_case("https://"))
        || url.contains('\\')
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("expected an https source_url without credentials or backslashes".into());
    }
    Ok(parsed)
}

fn link(row: &Value, extra: &str) -> Result<String> {
    let url = field(row, "source_url")?;
    let parsed = source_url(url)?;
    let host = parsed.host_str().ok_or("missing source host")?;
    let mut label = escape(source_name(host));
    if !extra.is_empty() {
        label.push_str(&format!(" ({})", escape(extra)));
    }
    Ok(format!(r#"<a href="{}">{label}</a>"#, escape(url)))
}

fn citation(row: &Value, extra: &str) -> Result<String> {
    Ok(format!(
        "{} (checked {})",
        link(row, extra)?,
        time(field(row, "checked_at")?)?
    ))
}

fn latest_check(doc: &Value) -> Result<&str> {
    let mut latest = "";
    for check in array(doc, "checks")? {
        latest = latest.max(date(field(check, "checked_at")?)?);
    }
    Ok(latest)
}

pub fn render_page(doc: &Value) -> Result<String> {
    render(doc, &editions::tables(doc)?)
}

fn render(doc: &Value, annual: &[editions::Table<'_>]) -> Result<String> {
    let tables = array(doc, "tables")?.len();
    let (count, changes) = changes::render(doc)?;
    let fbt = single(
        doc,
        "fbt-rate",
        &["fbt_rate_percent", "type_1_gross_up", "type_2_gross_up"],
    )?;
    let payg = single(doc, "payg-withholding", &["applies_from"])?;
    Ok(format!(
        include_str!("rates_changelog.tmpl"),
        csv_count = tables + 1,
        tables = tables,
        editions = editions::render(annual),
        count = count,
        changes = changes,
        duties = duty::render(rows(doc, "transfer-duty")?)?,
        latest = time(latest_check(doc)?)?,
        rate = format_args!("{}%", escape(field(fbt.row, "fbt_rate_percent")?)),
        gross_up_1 = escape(field(fbt.row, "type_1_gross_up")?),
        gross_up_2 = escape(field(fbt.row, "type_2_gross_up")?),
        fbt_link = fbt.link,
        fbt_checked = fbt.checked,
        applies = time(field(payg.row, "applies_from")?)?,
        payg_link = payg.link,
        payg_checked = payg.checked,
    ))
}

fn write_page(target: &Path, page: &str) -> std::io::Result<()> {
    let parent = target
        .parent()
        .expect("rates/changelog/index.html has a parent");
    std::fs::create_dir_all(parent)?;
    let existing = match target.metadata() {
        Ok(meta) => Some(meta.permissions()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    let mut options = tempfile::Builder::new();
    options.prefix(".changelog-");
    #[cfg(unix)]
    if existing.is_none() {
        use std::os::unix::fs::PermissionsExt;
        // The page and CSVs are public. Only the owner needs write access.
        options.permissions(std::fs::Permissions::from_mode(0o644));
    }
    let mut tmp = options.tempfile_in(parent)?;
    tmp.write_all(page.as_bytes())?;
    if let Some(permissions) = existing {
        tmp.as_file().set_permissions(permissions)?;
    }
    tmp.persist(target)?;
    Ok(())
}

fn output(path: &Path, text: &str, write: bool) -> Result<()> {
    let target = path.display();
    if write {
        return write_page(path, text).map_err(|e| format!("{target}: {e}"));
    }
    match std::fs::read(path) {
        Ok(bytes) if bytes == text.as_bytes() => Ok(()),
        Ok(_) => Err(format!("{target} is out of date; run --write")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            Err(format!("{target} is missing; run --write"))
        }
        Err(e) => Err(format!("{target}: {e}")),
    }
}

pub fn run(root: &Path, args: &[String]) -> Result<u8> {
    let write = match args {
        [arg] if arg == "--check" => false,
        [arg] if arg == "--write" => true,
        _ => {
            let _ = crate::print_text(
                "usage: site-tools build_rates_changelog --write|--check\n",
                true,
            );
            return Ok(2);
        }
    };
    let input = crate::read(&root.join(RATES_JSON_REL))?;
    let doc = serde_json::from_str(&input).map_err(|e| format!("{RATES_JSON_REL}: {e}"))?;
    let annual = editions::tables(&doc)?;
    let page = render(&doc, &annual).map_err(|e| format!("{RATES_JSON_REL}: {e}"))?;
    let files = editions::files(root, &annual)?;
    let path = root.join(OUTPUT);
    output(&path, &page, write)?;
    for (name, text) in &files {
        output(&root.join(name), text, write)?;
    }
    let summary = format!("{} and {} year-pinned CSVs", path.display(), files.len());
    if write {
        let _ = crate::print_text(&format!("Wrote {summary}\n"), false);
    } else {
        editions::check_stale(root, &annual, &files)?;
        let _ = crate::print_text(&format!("{summary} are up to date\n"), false);
    }
    Ok(0)
}
