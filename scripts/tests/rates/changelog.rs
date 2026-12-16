// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use serde_json::{Value, json};
use site_tools::rates_changelog::render_page;
use site_tools::rates_json::RATES_JSON_REL;
use std::fs;
use std::path::Path;
use std::process::Command;

const PAGE: &str = "rates/changelog/index.html";

fn read(path: &str) -> String {
    fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(path)).unwrap()
}

fn data() -> Value {
    serde_json::from_str(&read(RATES_JSON_REL)).unwrap()
}

fn write_inputs(root: &Path) {
    fs::write(root.join(RATES_JSON_REL), read(RATES_JSON_REL)).unwrap();
    for entry in data()["tables"].as_array().unwrap() {
        let path = entry["csv"]
            .as_str()
            .unwrap()
            .strip_prefix("https://duguid.com.au/")
            .unwrap();
        fs::create_dir_all(root.join(path).parent().unwrap()).unwrap();
        fs::write(root.join(path), read(path).replace('\n', "\r\n")).unwrap();
    }
}

fn table<'a>(doc: &'a mut Value, name: &str) -> &'a mut Vec<Value> {
    let tables = doc["tables"].as_array_mut().unwrap();
    let table = tables.iter_mut().find(|t| t["table"] == name).unwrap();
    table["rows"].as_array_mut().unwrap()
}

#[test]
fn committed_page_matches_including_dates_sources_and_line_endings() {
    let html = render_page(&data()).unwrap();
    assert!(!html.contains('\r'));
    assert_eq!(html, read(PAGE));
    let changes: Vec<_> = html
        .lines()
        .filter(|s| s.contains(r#"<th scope="row" class="nowrap">"#))
        .collect();
    assert_eq!(changes.len(), 69);
    let dates = changes.iter().map(|line| {
        line.split_once("datetime=\"")
            .unwrap()
            .1
            .split_once('"')
            .unwrap()
            .0
    });
    assert!(dates.is_sorted_by(|a, b| a >= b));
    assert_eq!(html.matches(r#"<th scope="row">"#).count(), 14);
    assert!(html.contains("12 CSVs: 11 enacted rate tables"));
    for pair in [
        "88 cents (2025-26)</td><td>91 cents (2026-27)",
        "11.50%</td><td>12.00%",
        "0% ($0 to $18,200); 16% ($18,201 to $45,000)",
        "0% ($0 to $18,200); 15% ($18,201 to $45,000)",
        "$27,222 to $34,027 (2024-25)</td><td>$28,011 to $35,013 (2025-26)",
        "$67,000 (marginal system) (2025-26)</td><td>$69,528 (marginal system) (2026-27)",
        "11.43%</td><td>11.51%",
        "11.51%</td><td>11.93%",
        "6.4% marginal ($1,000,001 to $1,455,000); 4.54% flat over $1,455,000",
        "47%, Type 1 gross-up",
        r#"apply from <time datetime="2026-07-01">1 July 2026</time>"#,
    ] {
        assert!(html.contains(pair), "missing {pair}");
    }
}

#[test]
fn shuffled_schedules_and_unrelated_components_do_not_change_the_page() {
    let mut doc = data();
    doc["tables"].as_array_mut().unwrap().reverse();
    for name in [
        "car-limit",
        "cents-per-kilometre",
        "individual-income-tax",
        "study-loan-repayment",
        "general-interest-charge",
        "transfer-duty",
    ] {
        table(&mut doc, name).reverse();
    }
    table(&mut doc, "individual-income-tax")
        .push(json!({"income_year":"2026-27","component":"other"}));
    assert_eq!(render_page(&doc).unwrap(), read(PAGE));
}

#[test]
fn gic_cutoff_keeps_the_preceding_quarter_as_the_baseline() {
    let mut doc = data();
    let quarters = table(&mut doc, "general-interest-charge");
    let mut row = quarters[0].clone();
    quarters.clear();
    for (start, rate) in [
        ("2019-07-01", "3"),
        ("2019-01-01", "1"),
        ("2019-04-01", "2"),
        ("2019-10-01", "3"),
    ] {
        row["quarter_start"] = json!(start);
        row["annual_rate_percent"] = json!(rate);
        quarters.push(row.clone());
    }
    let html = render_page(&doc).unwrap();
    let mut rows = html
        .lines()
        .filter(|s| s.contains("General interest charge (GIC) annual rate"));
    let change = rows.next().unwrap();
    assert!(change.contains("1 July 2019") && change.contains("2%</td><td>3%"));
    assert!(rows.next().is_none());
}

#[test]
fn duty_uses_the_latest_source_even_if_neither_top_rate_nor_highest_band() {
    let mut doc = data();
    doc["checks"] = json!([{"checked_at":"2026-11-10"},{"checked_at":"2026-11-17"},{"checked_at":"2026-11-12"}]);
    let bands = table(&mut doc, "transfer-duty");
    bands.clear();
    for (i, (since, checked, rate)) in [
        ("2026-07-01", "2026-11-10", "5"),
        ("2026-07-02", "2026-11-12", "3"),
        ("2026-07-02", "2026-11-15", "2"),
        ("2025-07-01", "2026-11-20", "1"),
    ]
    .into_iter()
    .enumerate()
    {
        bands.push(json!({
            "jurisdiction":"AU-XX", "in_force_from":since, "checked_at":checked,
            "value_over":(i*100).to_string(), "value_to":((i+1)*100).to_string(),
            "rate_percent":rate, "rule":"excess", "source_url":format!("https://example.org/{i}")
        }));
    }
    let page = render_page(&doc).unwrap();
    let duty = page.lines().find(|s| s.contains(">AU-XX<")).unwrap();
    for part in [
        "2 July 2026",
        "<td>5%</td>",
        "https://example.org/2",
        "15 November 2026",
    ] {
        assert!(duty.contains(part), "{part}");
    }
    assert!(page.contains(r#"datetime="2026-11-17">17 November 2026"#));
}

#[test]
fn text_and_attributes_are_escaped_once_even_when_they_look_like_template_fields() {
    let mut doc = data();
    let row = table(&mut doc, "cents-per-kilometre")
        .iter_mut()
        .find(|r| r["income_year"] == "2026-27")
        .unwrap();
    row["register_id"] = json!("A & B <\"c\"> 'd' {duties}");
    row["source_url"] = json!("https://www.legislation.gov.au/act?a=1&b=2");
    let page = render_page(&doc).unwrap();
    assert!(page.contains(
        "Federal Register of Legislation (A &amp; B &lt;&quot;c&quot;&gt; &#39;d&#39; {duties})"
    ));
    assert!(page.contains("act?a=1&amp;b=2"));
}

#[test]
fn a_tied_flat_rate_does_not_hide_the_marginal_band() {
    let mut doc = data();
    let bands = table(&mut doc, "transfer-duty");
    let flat = bands
        .iter_mut()
        .find(|b| b["jurisdiction"] == "AU-ACT" && b["rule"] == "whole-value")
        .unwrap();
    flat["rate_percent"] = json!("6.40");
    assert!(
        render_page(&doc)
            .unwrap()
            .contains("6.4% marginal ($1,000,001 to $1,455,000); 6.40% flat over $1,455,000")
    );
}

fn run(root: &Path, args: &[&str], status: i32, message: &str) {
    let output = Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .env("SITE_ROOT", root)
        .arg("build_rates_changelog")
        .args(args)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(status), "{output:?}");
    let (result, empty) = if status == 0 {
        (output.stdout, output.stderr)
    } else {
        (output.stderr, output.stdout)
    };
    assert!(empty.is_empty());
    let text = String::from_utf8(result).unwrap();
    assert!(text.contains(message), "{message} in {text}");
}

#[test]
fn cli_checks_writes_and_rejects_drift_without_overwriting_it() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let page = root.join(PAGE);
    fs::create_dir(root.join("rates")).unwrap();
    for args in [&[][..], &["--bad"], &["--write", "--check"]] {
        run(root, args, 2, "usage:");
    }
    write_inputs(root);
    run(root, &["--check"], 1, "is missing");
    assert!(!page.exists());
    run(root, &["--write"], 0, "Wrote");
    run(root, &["--check"], 0, "40 year-pinned CSVs are up to date");
    fs::write(&page, "stale\n").unwrap();
    run(root, &["--check"], 1, "is out of date");
    assert_eq!(fs::read_to_string(&page).unwrap(), "stale\n");
    run(root, &["--write"], 0, "Wrote");
    assert_eq!(fs::read_to_string(page).unwrap(), read(PAGE));
}

#[test]
fn annual_csvs_keep_every_row_and_report_missing_changed_and_retired_editions() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir(root.join("rates")).unwrap();
    write_inputs(root);
    run(root, &["--write"], 0, "40 year-pinned CSVs");
    let mut count = 0;
    for table in fs::read_dir(root.join("rates")).unwrap().flatten() {
        if !table.path().is_dir() {
            continue;
        }
        for file in fs::read_dir(table.path()).unwrap().flatten() {
            if site_tools::rates_register::is_year_pinned_csv(file.file_name().to_str().unwrap()) {
                let relative = file.path().strip_prefix(root).unwrap().to_owned();
                assert_eq!(
                    fs::read_to_string(file.path()).unwrap(),
                    read(relative.to_str().unwrap())
                );
                count += 1;
            }
        }
    }
    assert_eq!(count, 40);
    let csv = root.join("rates/car-limit/car-limit-2026-27.csv");
    fs::remove_file(&csv).unwrap();
    run(root, &["--check"], 1, "2026-27.csv is missing");
    fs::write(&csv, "old").unwrap();
    run(root, &["--check"], 1, "2026-27.csv is out of date");
    run(root, &["--write"], 0, "Wrote");
    fs::write(csv.with_file_name("car-limit-1999-00.csv"), "old").unwrap();
    run(root, &["--check"], 1, "1999-00.csv is stale");
}

#[test]
fn dated_sources_and_new_tables_leave_the_editorial_dates_intact() {
    let mut doc = data();
    doc["checks"] = json!([{"checked_at":"2027-01-03"}]);
    doc["tables"]
        .as_array_mut()
        .unwrap()
        .push(json!({"table":"extra-rate", "rows":[]}));
    let html = render_page(&doc).unwrap();
    for expected in [
        r#"Published <time datetime="2026-12-07">7 December 2026</time>"#,
        r#"Last reviewed <time datetime="2026-12-15">15 December 2026</time>"#,
        r#"Latest rate-table source check <time datetime="2027-01-03">3 January 2027</time>"#,
        r#""datePublished": "2026-12-07""#,
        r#""dateModified": "2026-12-15""#,
        "13 CSVs: 12 enacted rate tables and 1 announced-measures table",
    ] {
        assert!(html.contains(expected), "{expected}");
    }
}

#[test]
fn annual_tables_use_the_slug_as_fallback_and_require_local_csv_paths() {
    let mut doc = data();
    doc["tables"].as_array_mut().unwrap().push(json!({
        "table":"custom-table", "csv":"https://duguid.com.au/rates/custom-table/extra.csv",
        "rows":[{"income_year":"2026-27"}]
    }));
    let html = render_page(&doc).unwrap();
    assert!(html.contains(r#"href="/rates/custom-table/">custom-table</a>"#));
    assert!(html.contains("custom-table-2026-27.csv"));
    let index = doc["tables"].as_array().unwrap().len() - 1;
    for (url, error) in [
        (
            "https://example.org/rates/custom-table/extra.csv",
            "invalid rolling CSV URL",
        ),
        (
            "https://duguid.com.au/rates/custom-table/../extra.csv",
            "invalid table or CSV name",
        ),
    ] {
        doc["tables"][index]["csv"] = json!(url);
        assert!(render_page(&doc).unwrap_err().contains(error));
    }
    doc["tables"][index]["rows"] = Value::Null;
    assert!(
        render_page(&doc)
            .unwrap_err()
            .contains("custom-table: expected rows")
    );
}

#[test]
fn unusable_rolling_csv_cannot_replace_the_page() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir_all(root.join(PAGE).parent().unwrap()).unwrap();
    write_inputs(root);
    fs::write(root.join(PAGE), "good").unwrap();
    let csv = data()["tables"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["table"] == "car-limit")
        .unwrap()["csv"]
        .as_str()
        .unwrap()
        .strip_prefix("https://duguid.com.au/")
        .unwrap()
        .to_owned();
    for (source, error) in [
        ("", "empty CSV for car-limit"),
        ("year,rate\nincomplete", "expected a CSV row"),
        ("year,rate\n1999-00,1", "missing car-limit rows"),
    ] {
        fs::write(root.join(&csv), source).unwrap();
        run(root, &["--write"], 1, error);
        assert_eq!(fs::read_to_string(root.join(PAGE)).unwrap(), "good");
    }
}

#[test]
fn rejected_input_leaves_the_last_good_page_in_place() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let page = root.join(PAGE);
    let source = root.join(RATES_JSON_REL);
    fs::create_dir_all(page.parent().unwrap()).unwrap();
    fs::write(&page, "previous edition\n").unwrap();
    run(root, &["--write"], 1, "rates.json");
    fs::write(&source, "{").unwrap();
    run(root, &["--write"], 1, "rates.json");
    for (name, field, invalid, message) in [
        (
            "transfer-duty",
            "rate_percent",
            "NaN",
            "invalid transfer duty rate",
        ),
        ("car-limit", "car_limit", "1.50", "whole dollars"),
        ("car-limit", "income_year", "2026", "expected income year"),
        ("car-limit", "income_year", "2026-28", "invalid income year"),
        ("car-limit", "income_year", "bad-27", "invalid income year"),
        (
            "general-interest-charge",
            "checked_at",
            "2026-02-29",
            "invalid date",
        ),
        ("fbt-rate", "source_url", "not a URL", "invalid source_url"),
        (
            "fbt-rate",
            "source_url",
            "http://example.org",
            "expected an https",
        ),
        ("fbt-rate", "status", "announced", "legislated"),
    ] {
        let mut doc = data();
        table(&mut doc, name)[0][field] = json!(invalid);
        fs::write(&source, doc.to_string()).unwrap();
        run(root, &["--write"], 1, message);
        assert_eq!(fs::read_to_string(&page).unwrap(), "previous edition\n");
    }
}

#[test]
fn missing_duplicate_and_unusable_rows_give_context() {
    let mut doc = data();
    doc["checks"] = json!([]);
    assert!(render_page(&doc).unwrap_err().contains("checks"));
    let mut doc = data();
    table(&mut doc, "car-limit").clear();
    assert_eq!(
        render_page(&doc).unwrap_err(),
        "car-limit: expected non-empty rows"
    );
    let mut doc = data();
    table(&mut doc, "study-loan-repayment").retain(|row| row["basis"] != "nil");
    assert!(render_page(&doc).unwrap_err().contains("nil study loan"));
    let mut doc = data();
    table(&mut doc, "fbt-rate")[0]["type_1_gross_up"] = Value::Null;
    assert!(render_page(&doc).unwrap_err().contains("type_1_gross_up"));
    let mut doc = data();
    let rows = table(&mut doc, "car-limit");
    rows.push(rows[0].clone());
    assert!(render_page(&doc).unwrap_err().contains("more than one row"));
    let mut doc = data();
    let tables = doc["tables"].as_array_mut().unwrap();
    tables.push(tables[0].clone());
    assert!(render_page(&doc).unwrap_err().contains("duplicate table"));
    doc["tables"]
        .as_array_mut()
        .unwrap()
        .retain(|t| t["table"] != "car-limit");
    assert!(
        render_page(&doc)
            .unwrap_err()
            .contains("missing table car-limit")
    );
}

#[test]
fn cli_reports_unreadable_and_unwritable_output() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir_all(root.join(PAGE)).unwrap();
    write_inputs(root);
    for flag in ["--check", "--write"] {
        run(root, &[flag], 1, "index.html");
        assert!(root.join(PAGE).is_dir());
    }
}

#[test]
fn single_schedules_refuse_disagreements_beyond_the_first_row() {
    for (name, field, conflict) in [
        ("fbt-rate", "fbt_rate_percent", "48"),
        ("fbt-rate", "type_1_gross_up", "2.1"),
        ("fbt-rate", "type_2_gross_up", "1.9"),
        ("payg-withholding", "applies_from", "2025-07-01"),
    ] {
        let mut doc = data();
        table(&mut doc, name)[1][field] = json!(conflict);
        assert_eq!(
            render_page(&doc).unwrap_err(),
            format!("{name}: conflicting {field}")
        );
    }
}

#[test]
fn missing_components_and_conflicting_thresholds_are_not_an_empty_history() {
    for component in ["resident_tax", "medicare_levy_low_income_single"] {
        let mut doc = data();
        table(&mut doc, "individual-income-tax").retain(|row| row["component"] != component);
        assert_eq!(
            render_page(&doc).unwrap_err(),
            format!("missing rows for {component}")
        );
    }
    let mut doc = data();
    let rows = table(&mut doc, "individual-income-tax");
    let levy = rows
        .iter()
        .find(|r| r["component"] == "medicare_levy_low_income_single")
        .unwrap()
        .clone();
    rows.push(levy);
    assert_eq!(
        render_page(&doc).unwrap_err(),
        "medicare_levy_low_income_single: more than one row for a period"
    );
    for (name, field, message) in [
        (
            "individual-income-tax",
            "rate_percent",
            "duplicate resident",
        ),
        (
            "study-loan-repayment",
            "repayment_income_to",
            "duplicate nil",
        ),
        ("transfer-duty", "rate_percent", "duplicate transfer"),
    ] {
        let mut doc = data();
        let rows = table(&mut doc, name);
        let mut other = rows[0].clone();
        other[field] = json!("9");
        rows.push(other);
        assert!(render_page(&doc).unwrap_err().contains(message));
    }
}

#[test]
fn invalid_sources_fail_even_on_baselines_and_unquoted_bands() {
    for name in [
        "general-interest-charge",
        "transfer-duty",
        "fbt-rate",
        "individual-income-tax",
    ] {
        let mut doc = data();
        let rows = table(&mut doc, name);
        rows.last_mut().unwrap()["source_url"] = json!("http://example.org/");
        assert!(render_page(&doc).unwrap_err().contains("https"));
    }
}

#[test]
fn only_the_domain_and_its_subdomains_share_a_label() {
    for (host, label) in [
        ("softwaredevelopers.ato.gov.au", "ATO"),
        ("ato.gov.au.example.org", "ato.gov.au.example.org"),
        ("notato.gov.au", "notato.gov.au"),
    ] {
        let mut doc = data();
        table(&mut doc, "fbt-rate")[0]["source_url"] = json!(format!("HTTPS://{host}/test"));
        assert!(
            render_page(&doc)
                .unwrap()
                .contains(&format!("HTTPS://{host}/test\">{label}</a>"))
        );
    }
}

#[test]
fn missing_or_null_instrument_numbers_omit_the_suffix() {
    let mut doc = data();
    for row in table(&mut doc, "cents-per-kilometre") {
        row["register_id"] = json!("");
    }
    let expected = render_page(&doc).unwrap();
    for row in table(&mut doc, "cents-per-kilometre") {
        row["register_id"] = Value::Null;
    }
    assert_eq!(render_page(&doc).unwrap(), expected);
    for row in table(&mut doc, "cents-per-kilometre") {
        row.as_object_mut().unwrap().remove("register_id");
    }
    assert_eq!(render_page(&doc).unwrap(), expected);
}

#[cfg(unix)]
#[test]
fn new_files_follow_the_umask_and_existing_permissions_survive_a_rebuild() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let page = root.join(PAGE);
    let source = root.join(RATES_JSON_REL);
    fs::create_dir(root.join("rates")).unwrap();
    write_inputs(root);
    let mode = |p: &Path| p.metadata().unwrap().permissions().mode() & 0o777;
    run(root, &["--write"], 0, "Wrote");
    assert_eq!(mode(&page), mode(&source));
    fs::set_permissions(&page, fs::Permissions::from_mode(0o640)).unwrap();
    run(root, &["--write"], 0, "Wrote");
    assert_eq!(mode(&page), 0o640);
}

#[cfg(unix)]
#[test]
fn unreadable_metadata_does_not_replace_a_broken_path() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let page = root.join(PAGE);
    fs::create_dir_all(page.parent().unwrap()).unwrap();
    write_inputs(root);
    std::os::unix::fs::symlink("index.html", &page).unwrap();
    run(root, &["--write"], 1, "index.html");
    assert_eq!(fs::read_link(page).unwrap(), Path::new("index.html"));
}
