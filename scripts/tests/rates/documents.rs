// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

#[test]
fn committed_rates_json_equals_the_rate_csvs() {
    let root = site_root();
    assert_eq!(rates_json::check(&root).unwrap(), Vec::<String>::new());
    // Read back without the builder: each committed row is its CSV row plus status.
    let text = std::fs::read_to_string(root.join(rates_json::RATES_JSON_REL)).unwrap();
    let document = pyjson::loads(&text).unwrap();
    let schema =
        pyjson::loads(&std::fs::read_to_string(root.join(rates_json::RATES_SCHEMA_REL)).unwrap())
            .unwrap();
    let mut schema_failures = Vec::new();
    rates_json::validate_against_schema(&document, &schema, &mut schema_failures).unwrap();
    assert_eq!(schema_failures, Vec::<String>::new());
    assert_eq!(
        document.get("licence").and_then(Json::as_str),
        Some(rates_json::LICENCE)
    );
    let Some(Json::Array(tables)) = document.get("tables") else {
        panic!("no tables");
    };
    let mut names = Vec::new();
    for table in tables {
        names.push(check_table(&root, table));
    }
    assert_eq!(
        names,
        [
            "car-limit",
            "cents-per-kilometre",
            "div7a-benchmark-rate",
            "fbt-rate",
            "general-interest-charge",
            "individual-income-tax",
            "maximum-contribution-base",
            "payg-withholding",
            "study-loan-repayment",
            "super-guarantee",
            "transfer-duty",
        ]
    );
    check_announcements(&root, &document);
}

fn check_table(root: &Path, table: &Json) -> String {
    let name = table.get("table").and_then(Json::as_str).unwrap();
    let csv = table.get("csv").and_then(Json::as_str).unwrap();
    let rel = csv.strip_prefix("https://duguid.com.au/").unwrap();
    let expected =
        site_tools::pycsv::dict_reader(&std::fs::read_to_string(root.join(rel)).unwrap()).unwrap();
    let Some(Json::Array(rows)) = table.get("rows") else {
        panic!("{name}: no rows");
    };
    assert_eq!(rows.len(), expected.len(), "{name}");
    for (row, want) in rows.iter().zip(&expected) {
        let Json::Object(cells) = row else {
            panic!("{name}: a row is not an object");
        };
        assert_eq!(row.get("status").and_then(Json::as_str), Some("legislated"));
        let got: Vec<(String, Option<String>)> = cells
            .iter()
            .filter(|(k, _)| k.as_str() != "status")
            .map(|(k, v)| (k.clone(), v.as_str().map(str::to_owned)))
            .collect();
        assert_eq!(&got, want, "{name}");
        for key in ["source_url", "checked_at"] {
            assert!(
                row.get(key)
                    .and_then(Json::as_str)
                    .is_some_and(|v| !v.is_empty()),
                "{name}: {key}"
            );
        }
    }
    name.to_owned()
}

fn check_announcements(root: &Path, document: &Json) {
    let announced = document.get("announced_measures").unwrap();
    assert_eq!(
        announced.get("table").and_then(Json::as_str),
        Some("announced-not-yet-law")
    );
    assert_eq!(
        announced.get("page").and_then(Json::as_str),
        Some("https://duguid.com.au/rates/announced-not-yet-law/")
    );
    let expected_announced = site_tools::pycsv::dict_reader(
        &std::fs::read_to_string(root.join("rates/announced-not-yet-law/announced-measures.csv"))
            .unwrap(),
    )
    .unwrap();
    let Some(Json::Array(announced_rows)) = announced.get("rows") else {
        panic!("no announced_measures rows");
    };
    assert_eq!(announced_rows.len(), expected_announced.len());
    check_announcement_counts(announced, &expected_announced);
    let mut status_by_measure = std::collections::HashMap::new();
    for (row, want) in announced_rows.iter().zip(&expected_announced) {
        let status = row.get("status").and_then(Json::as_str).unwrap();
        assert!(matches!(status, "announced" | "legislated"));
        let want_val = |key: &str| {
            want.iter()
                .find(|(k, _)| k == key)
                .and_then(|(_, v)| v.as_deref())
                .unwrap()
        };
        assert_eq!(
            row.get("ato_status").and_then(Json::as_str),
            Some(want_val("status"))
        );
        assert_eq!(
            row.get("source_url").and_then(Json::as_str),
            Some(want_val("stage_source_url"))
        );
        status_by_measure.insert(want_val("measure"), status);
    }
    check_measure_statuses(&status_by_measure);
}

fn check_announcement_counts(announced: &Json, expected_announced: &[site_tools::pycsv::DictRow]) {
    let Some(Json::Array(ann_checks)) = announced.get("checks") else {
        panic!("no announced_measures checks");
    };
    let mut expected_counts: std::collections::BTreeMap<std::cmp::Reverse<String>, usize> =
        std::collections::BTreeMap::new();
    for row in expected_announced {
        let date = row
            .iter()
            .find(|(k, _)| k == "checked_at")
            .and_then(|(_, v)| v.as_deref())
            .unwrap()
            .to_owned();
        *expected_counts.entry(std::cmp::Reverse(date)).or_default() += 1;
    }
    let expected_ann_checks: Vec<(String, usize)> = expected_counts
        .into_iter()
        .map(|(std::cmp::Reverse(date), count)| (date, count))
        .collect();
    let got_ann_checks: Vec<(String, usize)> = ann_checks
        .iter()
        .map(|c| {
            let Json::Int(n) = c.get("row_count").unwrap() else {
                panic!("row_count");
            };
            (
                c.get("checked_at")
                    .and_then(Json::as_str)
                    .unwrap()
                    .to_owned(),
                n.to_string().parse::<usize>().unwrap(),
            )
        })
        .collect();
    assert_eq!(got_ann_checks, expected_ann_checks);
}

fn check_measure_statuses(status_by_measure: &std::collections::HashMap<&str, &str>) {
    assert_eq!(
        status_by_measure
            .values()
            .filter(|s| **s == "legislated")
            .count(),
        19
    );
    assert_eq!(
        status_by_measure
            .values()
            .filter(|s| **s == "announced")
            .count(),
        19
    );
    // Act No. 86 of 2026 (C2026A00086) is enacted law despite the ATO summary showing TBD.
    assert_eq!(
        status_by_measure.get("Foreign resident CGT regime: transitional arrangements"),
        Some(&"legislated")
    );
    // Schedule 6 to the same Act covers the 4 recipients MYEFO 2025-26 names.
    assert_eq!(
        status_by_measure.get("Supporting philanthropy"),
        Some(&"legislated")
    );
    // MYEFO 2026-27 adds to that regime; part of the addition is not yet law.
    assert_eq!(
        status_by_measure.get("Foreign resident CGT regime: further amendments"),
        Some(&"announced")
    );
    // Received Royal Assent on 2 Dec 2026 (Acts No. 112, 113 and 116 of 2026).
    assert_eq!(
        status_by_measure.get("Minimum tax on discretionary trusts"),
        Some(&"legislated")
    );
    assert_eq!(
        status_by_measure.get("Modernising private health"),
        Some(&"legislated")
    );
    assert_eq!(
        status_by_measure
            .get("Electric car discount: changes to the FBT treatment of electric cars"),
        Some(&"announced")
    );
    assert_eq!(
        status_by_measure.get("$1,000 instant tax deduction for work-related expenses"),
        Some(&"legislated")
    );
}

fn count(e: &Json) -> usize {
    match e.get("row_count") {
        Some(Json::Int(n)) => n.to_string().parse::<usize>().unwrap(),
        other => panic!("row_count: {other:?}"),
    }
}
/// `checks` counts each table's rows by check date, newest first and then by table,
/// and accounts for every row once.
#[test]
fn rates_json_checks_date_every_row_newest_first() {
    let site = tempfile::tempdir().unwrap();
    let write = |table: &str, rows: &str| {
        let dir = site.path().join("rates").join(table);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join(format!("{table}.csv")),
            format!("income_year,value,source_url,checked_at\n{rows}"),
        )
        .unwrap();
    };
    write(
        "car-limit",
        "2026-27,1,https://www.ato.gov.au/a,2026-11-13\n2025-26,2,https://www.ato.gov.au/a,2026-11-17\n2024-25,3,https://www.ato.gov.au/a,2026-11-13\n",
    );
    write("fbt-rate", "2027,47,https://www.ato.gov.au/b,2026-11-13\n");
    let document = pyjson::loads(&rates_json::build(site.path()).unwrap()).unwrap();
    let Some(Json::Array(checks)) = document.get("checks") else {
        panic!("no checks");
    };
    let got: Vec<(&str, &str, usize)> = checks
        .iter()
        .map(|e| {
            (
                e.get("checked_at").and_then(Json::as_str).unwrap(),
                e.get("table").and_then(Json::as_str).unwrap(),
                count(e),
            )
        })
        .collect();
    assert_eq!(
        got,
        [
            ("2026-11-17", "car-limit", 1),
            ("2026-11-13", "car-limit", 2),
            ("2026-11-13", "fbt-rate", 1),
        ]
    );
}

#[test]
fn committed_checks_count_every_row_in_date_order() {
    // The committed file's checks are ordered the same way and count every row.
    let committed = pyjson::loads(
        &std::fs::read_to_string(site_root().join(rates_json::RATES_JSON_REL)).unwrap(),
    )
    .unwrap();
    let (Some(Json::Array(checks)), Some(Json::Array(tables))) =
        (committed.get("checks"), committed.get("tables"))
    else {
        panic!("no checks or tables");
    };
    let keys: Vec<(String, String)> = checks
        .iter()
        .map(|e| {
            let field = |k| e.get(k).and_then(Json::as_str).unwrap().to_owned();
            (field("checked_at"), field("table"))
        })
        .collect();
    let mut sorted = keys.clone();
    sorted.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    assert_eq!(keys, sorted);
    let counted: usize = checks.iter().map(count).sum();
    let rows: usize = tables
        .iter()
        .map(|t| match t.get("rows") {
            Some(Json::Array(rows)) => rows.len(),
            _ => 0,
        })
        .sum();
    assert_eq!(counted, rows);
}

#[test]
fn a_csv_edit_a_missing_file_or_a_ragged_row_fails_the_rates_json_check() {
    let site = tempfile::tempdir().unwrap();
    let table = site.path().join("rates/car-limit");
    std::fs::create_dir_all(&table).unwrap();
    let csv = "income_year,car_limit,source_url,checked_at\n\
               2026-27,69883,https://www.ato.gov.au/x,2026-11-03\n";
    std::fs::write(table.join("car-limit.csv"), csv).unwrap();
    assert!(any(
        &rates_json::check(site.path()).unwrap(),
        "rates/rates.schema.json is missing"
    ));
    std::fs::write(
        site.path().join(rates_json::RATES_SCHEMA_REL),
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "object"}"#,
    )
    .unwrap();
    assert!(any(
        &rates_json::check(site.path()).unwrap(),
        "rates/rates.json is missing"
    ));
    let built = rates_json::build(site.path()).unwrap();
    std::fs::write(site.path().join(rates_json::RATES_JSON_REL), &built).unwrap();
    assert_eq!(
        rates_json::check(site.path()).unwrap(),
        Vec::<String>::new()
    );
    std::fs::write(table.join("car-limit.csv"), csv.replace("69883", "69884")).unwrap();
    assert!(any(
        &rates_json::check(site.path()).unwrap(),
        "differs from the rate CSVs"
    ));
    std::fs::write(table.join("car-limit.csv"), format!("{csv}2025-26,69674\n")).unwrap();
    let error = rates_json::build(site.path()).unwrap_err();
    assert!(
        error.contains("car-limit/car-limit.csv row 2: 2 cells under 4 columns"),
        "{error}"
    );
    // A repeated column name would write one JSON key twice, and a reader keeps one value.
    std::fs::write(
        table.join("car-limit.csv"),
        csv.replace("checked_at", "car_limit"),
    )
    .unwrap();
    let error = rates_json::build(site.path()).unwrap_err();
    assert!(
        error.contains("car-limit/car-limit.csv: column car_limit appears more than once"),
        "{error}"
    );
}
