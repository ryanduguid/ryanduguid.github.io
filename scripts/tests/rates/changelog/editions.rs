// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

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
fn an_annual_download_cannot_be_its_own_rolling_source() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir_all(root.join(PAGE).parent().unwrap()).unwrap();
    write_inputs(root);
    let mut doc = data();
    let car = doc["tables"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|entry| entry["table"] == "car-limit")
        .unwrap();
    let old = car["csv"]
        .as_str()
        .unwrap()
        .strip_prefix("https://duguid.com.au/")
        .unwrap();
    let original = fs::read(root.join(old)).unwrap();
    let name = "rates/car-limit/car-limit-2026-27.csv";
    car["csv"] = json!(format!("https://duguid.com.au/{name}"));
    fs::write(root.join(name), &original).unwrap();
    fs::write(root.join(RATES_JSON_REL), doc.to_string()).unwrap();
    fs::write(root.join(PAGE), "previous").unwrap();
    run(root, &["--write"], 1, "invalid rolling CSV URL");
    assert_eq!(fs::read(root.join(name)).unwrap(), original);
    assert_eq!(fs::read_to_string(root.join(PAGE)).unwrap(), "previous");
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
