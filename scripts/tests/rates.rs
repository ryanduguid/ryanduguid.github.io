// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! scripts/test_rates_register.py: the rates register check, against a private copy of
//! the committed register.
mod common;

use site_tools::py::Date;
use site_tools::pyjson::{self, Dump, Json};
use site_tools::rates_json;
use site_tools::rates_register::{check_register, check_tables, sydney_date, today};
use std::path::{Path, PathBuf};

fn committed() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../rates/register")
}

struct Register {
    _dir: tempfile::TempDir,
    root: PathBuf,
}

impl Register {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("register");
        common::copy_tree(&committed(), &root);
        Register { _dir: dir, root }
    }

    fn series(&self) -> PathBuf {
        self.root.join("series/coal-lsl-levy.json")
    }

    fn load(&self, path: &Path) -> Json {
        pyjson::loads(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    /// The committed series cut back to its one live row, for a test that builds its own
    /// correction around that row.
    fn live_series(&self) -> Json {
        let mut payload = self.load(&self.series());
        rows(&mut payload).retain(
            |row| !matches!(row.get("status"), Some(Json::Str(status)) if status == "superseded"),
        );
        if let Json::Object(pairs) = &mut rows(&mut payload)[0] {
            pairs.retain(|(k, _)| k != "supersedes");
        }
        payload
    }

    /// `json.dumps(payload, indent=2) + "\n"` with LF endings, then the sums refreshed.
    fn rewrite(&self, path: &Path, payload: &Json) {
        let text = pyjson::dumps(
            payload,
            Dump {
                indent: Some(2),
                ..Dump::default()
            },
        ) + "\n";
        std::fs::write(path, text).unwrap();
        self.resum();
    }

    fn resum(&self) {
        let mut files = Vec::new();
        let mut pending = vec![self.root.clone()];
        while let Some(dir) = pending.pop() {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    pending.push(path);
                } else if path.file_name().unwrap() != "SHA256SUMS" {
                    files.push(path);
                }
            }
        }
        let mut lines: Vec<String> = files
            .iter()
            .map(|path| {
                let name = path
                    .strip_prefix(&self.root)
                    .unwrap()
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                (name, site_tools::sha256(std::fs::read(path).unwrap()))
            })
            .map(|(name, digest)| format!("{digest}  {name}"))
            .collect();
        lines.sort_by(|a, b| a[66..].cmp(&b[66..]));
        std::fs::write(self.root.join("SHA256SUMS"), lines.join("\n") + "\n").unwrap();
    }

    fn check(&self) -> Vec<String> {
        check_register(&self.root, None).unwrap()
    }
}

fn member<'a>(value: &'a mut Json, key: &str) -> &'a mut Json {
    match value {
        Json::Object(pairs) => match pairs.iter().position(|(k, _)| k == key) {
            Some(i) => &mut pairs[i].1,
            None => {
                pairs.push((key.to_owned(), Json::Null));
                &mut pairs.last_mut().unwrap().1
            }
        },
        _ => panic!("not an object"),
    }
}

fn rows(payload: &mut Json) -> &mut Vec<Json> {
    match member(payload, "rows") {
        Json::Array(rows) => rows,
        _ => panic!("rows"),
    }
}

fn s(text: &str) -> Json {
    Json::Str(text.into())
}

fn any(failures: &[String], needle: &str) -> bool {
    failures.iter().any(|f| f.contains(needle))
}

#[test]
fn committed_register_passes() {
    assert_eq!(
        check_register(&committed(), None).unwrap(),
        Vec::<String>::new()
    );
}

#[test]
fn a_changed_byte_breaks_the_digest() {
    let register = Register::new();
    let text = std::fs::read_to_string(register.series()).unwrap();
    std::fs::write(register.series(), text.replace("\"2.7\"", "\"2.8\"")).unwrap();
    let failures = register.check();
    assert!(any(&failures, "digest does not match"), "{failures:?}");
}

#[test]
fn a_site_page_cannot_be_the_primary_source() {
    let register = Register::new();
    let mut payload = register.load(&register.series());
    *member(member(&mut rows(&mut payload)[0], "primary_source"), "url") =
        s("https://duguid.com.au/rates/coal-lsl-levy/");
    register.rewrite(&register.series(), &payload);
    let failures = register.check();
    assert!(any(&failures, "not a primary source host"), "{failures:?}");
}

#[test]
fn a_future_check_date_is_refused() {
    let register = Register::new();
    let mut payload = register.load(&register.series());
    *member(&mut rows(&mut payload)[0], "verified_at") = s("2099-01-01");
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "is in the future"));
}

/// A digest over CRLF bytes verifies only on the machine that wrote it.
#[test]
fn a_crlf_file_is_refused_where_its_digest_is_made() {
    let register = Register::new();
    let readme = register.root.join("README.md");
    let raw = std::fs::read(&readme).unwrap();
    let crlf: Vec<u8> = raw
        .iter()
        .flat_map(|b| {
            if *b == b'\n' {
                vec![b'\r', b'\n']
            } else {
                vec![*b]
            }
        })
        .collect();
    std::fs::write(&readme, crlf).unwrap();
    register.resum();
    assert!(any(&register.check(), "CRLF"));
}

#[test]
fn the_committed_register_has_no_crlf_file() {
    let mut pending = vec![committed()];
    let mut offenders = Vec::new();
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                pending.push(path);
            } else if std::fs::read(&path)
                .unwrap()
                .windows(2)
                .any(|w| w == b"\r\n")
            {
                offenders.push(path);
            }
        }
    }
    assert!(offenders.is_empty(), "{offenders:?}");
}

/// A row checked this morning in Australia is not a future check.
#[test]
fn today_is_measured_where_the_checks_are_made() {
    let local = today();
    let utc = jiff::tz::TimeZone::UTC
        .to_datetime(jiff::Timestamp::now())
        .date();
    let local = jiff::civil::date(local.year as i16, local.month as i8, local.day as i8);
    assert!(matches!(utc.until(local).unwrap().get_days(), 0 | 1));
}

/// Midnight in Sydney is 13:00 UTC under daylight saving and 14:00 UTC otherwise; it
/// changes over at 16:00 UTC on the Saturday before each first Sunday of April and October.
#[test]
fn a_utc_time_falls_on_its_sydney_date() {
    let cases = [
        ((2026, 4, 4, 13, 30), (2026, 4, 5)),
        ((2026, 4, 5, 13, 30), (2026, 4, 5)),
        ((2026, 10, 3, 13, 30), (2026, 10, 3)),
        ((2026, 10, 4, 13, 30), (2026, 10, 5)),
        ((2026, 6, 30, 13, 59), (2026, 6, 30)),
        ((2026, 6, 30, 14, 0), (2026, 7, 1)),
        ((2026, 12, 31, 12, 59), (2026, 12, 31)),
        ((2026, 12, 31, 13, 0), (2027, 1, 1)),
    ];
    for ((year, month, day, hour, minute), (y, m, d)) in cases {
        let utc = jiff::civil::date(year, month, day).at(hour, minute, 0, 0);
        let expected = Date {
            year: y,
            month: m,
            day: d,
        };
        assert_eq!(sydney_date(utc), expected, "{utc}");
    }
}

#[test]
fn a_check_date_before_the_period_start_is_refused() {
    let register = Register::new();
    let mut payload = register.load(&register.series());
    *member(&mut rows(&mut payload)[0], "verified_at") = s("2020-01-01");
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "precedes period_start"));
}

#[test]
fn overlapping_rows_are_refused() {
    let register = Register::new();
    let mut payload = register.live_series();
    let mut extra = rows(&mut payload)[0].clone();
    *member(&mut extra, "row_id") = s("2024-07-01");
    *member(&mut extra, "period_start") = s("2024-07-01");
    *member(&mut rows(&mut payload)[0], "period_end") = Json::Null;
    rows(&mut payload).push(extra);
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "overlap"));
}

#[test]
fn automated_retrieval_cannot_claim_professional_review() {
    let register = Register::new();
    let mut payload = register.load(&register.series());
    *member(&mut rows(&mut payload)[0], "review") = s("professional-review");
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "not professional review"));
}

#[test]
fn an_unverified_row_must_explain_itself() {
    let register = Register::new();
    let mut payload = register.load(&register.series());
    let row = &mut rows(&mut payload)[0];
    *member(row, "status") = s("unverified");
    *member(row, "verified_at") = Json::Null;
    *member(row, "verified_by") = Json::Null;
    if let Json::Object(pairs) = row {
        pairs.retain(|(k, _)| k != "verification_note");
    }
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "needs a verification_note"));
}

#[test]
fn a_superseded_row_must_be_named_by_its_replacement() {
    let register = Register::new();
    let mut payload = register.live_series();
    *member(&mut rows(&mut payload)[0], "status") = s("superseded");
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "no row names it in supersedes"));
}

#[test]
fn an_unlisted_series_file_is_refused() {
    let register = Register::new();
    std::fs::copy(register.series(), register.root.join("series/made-up.json")).unwrap();
    register.resum();
    assert!(any(&register.check(), "does not match the files"));
}

/// A second series keeps its own dates; refreshing one must not refresh the other.
#[test]
fn one_series_check_date_does_not_travel_to_another() {
    let register = Register::new();
    let payload = register.load(&register.series());
    let mut other = payload.clone();
    *member(&mut other, "series_id") = s("example-series");
    *member(&mut rows(&mut other)[0], "verified_at") = s("2026-01-05");
    let path = register.root.join("series/example-series.json");
    let dump = |value: &Json| {
        pyjson::dumps(
            value,
            Dump {
                indent: Some(2),
                ..Dump::default()
            },
        ) + "\n"
    };
    std::fs::write(&path, dump(&other)).unwrap();
    let manifest_path = register.root.join("register.json");
    let mut manifest = register.load(&manifest_path);
    if let Json::Array(series) = member(&mut manifest, "series") {
        series.push(s("series/example-series.json"));
        series.sort_by_key(|v| v.py_str());
    }
    std::fs::write(&manifest_path, dump(&manifest)).unwrap();
    register.resum();
    assert_eq!(register.check(), Vec::<String>::new());
    let first = register.load(&register.series());
    let second = register.load(&path);
    let verified = |value: &Json| {
        let Some(Json::Array(rows)) = value.get("rows") else {
            panic!("rows")
        };
        rows[0].get("verified_at").unwrap().clone()
    };
    assert_eq!(verified(&first), s("2026-09-18"));
    assert_eq!(verified(&second), s("2026-01-05"));
}

#[test]
fn todays_date_is_what_bounds_a_check_date() {
    let register = Register::new();
    let payload = register.load(&register.series());
    register.rewrite(&register.series(), &payload);
    let day = |d| Some(Date::new(2026, 11, d).unwrap());
    assert_eq!(
        check_register(&register.root, day(5)).unwrap(),
        Vec::<String>::new()
    );
    let failures = check_register(&register.root, day(4)).unwrap();
    assert!(any(&failures, "is in the future"), "{failures:?}");
}

// Regressions from the 18 September 2026 review: each of these registers passed the
// checker before and should not have.

#[test]
fn a_backslash_makes_the_host_ambiguous_and_is_refused() {
    let register = Register::new();
    let mut payload = register.load(&register.series());
    *member(member(&mut rows(&mut payload)[0], "primary_source"), "url") =
        s("https://evil.example\\@www.legislation.gov.au/F2018L00217/latest/text");
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "backslash"));
}

#[test]
fn credentials_in_a_primary_source_url_are_refused() {
    let register = Register::new();
    let mut payload = register.load(&register.series());
    *member(member(&mut rows(&mut payload)[0], "primary_source"), "url") =
        s("https://user:pw@www.legislation.gov.au/F2018L00217/latest/text");
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "credentials"));
}

#[test]
fn a_row_cannot_supersede_itself() {
    let register = Register::new();
    let mut payload = register.load(&register.series());
    let row = &mut rows(&mut payload)[0];
    *member(row, "status") = s("superseded");
    let id = member(row, "row_id").clone();
    *member(row, "supersedes") = id;
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "supersedes itself"));
}

#[test]
fn only_one_replacement_may_name_a_superseded_row() {
    let register = Register::new();
    let mut payload = register.live_series();
    let original = rows(&mut payload)[0].clone();
    *member(&mut rows(&mut payload)[0], "status") = s("superseded");
    *member(&mut rows(&mut payload)[0], "period_end") = s("2023-12-31");
    for (index, start) in ["2024-01-01", "2025-01-01"].iter().enumerate() {
        let mut row = original.clone();
        *member(&mut row, "row_id") = s(&format!("live-{index}"));
        *member(&mut row, "period_start") = s(start);
        *member(&mut row, "period_end") = if index == 0 {
            s("2024-12-31")
        } else {
            Json::Null
        };
        *member(&mut row, "supersedes") = original.get("row_id").unwrap().clone();
        rows(&mut payload).push(row);
    }
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "exactly one replacement"));
}

#[test]
fn a_recheck_cannot_leave_the_row_it_replaces_live() {
    let register = Register::new();
    let mut payload = register.live_series();
    let mut recheck = rows(&mut payload)[0].clone();
    *member(&mut recheck, "row_id") = s("recheck");
    rows(&mut payload).push(recheck);
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "overlap"));
}

#[test]
fn a_live_row_cannot_be_superseded() {
    let register = Register::new();
    let mut payload = register.live_series();
    let original = rows(&mut payload)[0].clone();
    *member(&mut rows(&mut payload)[0], "period_end") = s("2023-12-31");
    let mut replacement = original.clone();
    *member(&mut replacement, "row_id") = s("live-1");
    *member(&mut replacement, "period_start") = s("2024-01-01");
    *member(&mut replacement, "supersedes") = original.get("row_id").unwrap().clone();
    rows(&mut payload).push(replacement);
    register.rewrite(&register.series(), &payload);
    assert!(any(&register.check(), "rather than 'superseded'"));
}

#[test]
fn a_second_sha256sums_deeper_in_the_tree_is_still_covered() {
    let register = Register::new();
    std::fs::write(register.root.join("series/SHA256SUMS"), "x\n").unwrap();
    assert!(any(&register.check(), "series/SHA256SUMS is not listed"));
}

#[test]
fn an_unvalidated_series_in_a_subdirectory_is_refused() {
    let register = Register::new();
    let nested = register.root.join("series/extra");
    std::fs::create_dir(&nested).unwrap();
    std::fs::copy(register.series(), nested.join("made-up.json")).unwrap();
    register.resum();
    assert!(any(&register.check(), "does not match the files"));
}

/// A rate table with one row, as `rates/car-limit/car-limit.csv` in a private copy.
fn table_failures(header: &str, row: &str) -> Vec<String> {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join("car-limit")).unwrap();
    std::fs::write(
        rates.path().join("car-limit/car-limit.csv"),
        format!("{header}\n{row}\n"),
    )
    .unwrap();
    let today = Date::fromisoformat("2026-11-03").unwrap();
    check_tables(rates.path(), today).unwrap()
}

#[test]
fn committed_rate_tables_name_a_source_and_check_date() {
    let rates = Path::new(env!("CARGO_MANIFEST_DIR")).join("../rates");
    assert_eq!(check_tables(&rates, today()).unwrap(), Vec::<String>::new());
}

#[test]
fn a_rate_row_without_a_source_or_check_date_is_refused() {
    let header = "income_year,car_limit,source_url,checked_at";
    let source = "https://www.ato.gov.au/businesses-and-organisations/small-business-newsroom/car-thresholds-from-1-july";
    assert_eq!(
        table_failures(header, &format!("2026-27,69883,{source},2026-11-03")),
        Vec::<String>::new()
    );
    for (row, expected) in [
        (
            "2026-27,69883,,2026-11-03".to_owned(),
            "car-limit/car-limit.csv row 1 source_url: '' must be an https URL",
        ),
        (
            format!("2026-27,69883,{source},"),
            "row 1 checked_at: '' is not a YYYY-MM-DD date",
        ),
        (
            "2026-27,69883".to_owned(),
            "source_url: None must be an https URL",
        ),
        (
            "2026-27,69883".to_owned(),
            "checked_at: None is not a YYYY-MM-DD date",
        ),
        (
            "2026-27,69883,https://duguid.com.au/rates/car-limit/,2026-11-03".to_owned(),
            "duguid.com.au is not a primary source host",
        ),
        (
            format!("2026-27,69883,{source},2026-02-30"),
            "'2026-02-30' is not a real calendar date",
        ),
        (
            format!("2026-27,69883,{source},2026-11-04"),
            "checked_at: '2026-11-04' is in the future",
        ),
    ] {
        let failures = table_failures(header, &row);
        assert!(any(&failures, expected), "{row}: {failures:?}");
    }
    // A table without the columns fails on every row.
    let failures = table_failures("income_year,car_limit", "2026-27,69883");
    assert!(any(&failures, "source_url: None must be"), "{failures:?}");
    assert!(any(&failures, "checked_at: None is not"), "{failures:?}");
}

#[test]
fn a_lookalike_host_credentials_or_an_empty_table_is_refused() {
    let header = "income_year,car_limit,source_url,checked_at";
    for (row, expected) in [
        (
            "2026-27,69883,https://www.ato.gov.au.evil.example/x,2026-11-03",
            "www.ato.gov.au.evil.example is not a primary source host",
        ),
        (
            "2026-27,69883,https://www.ato.gov.au@evil.example/x,2026-11-03",
            "carries credentials in the authority",
        ),
        ("", "car-limit/car-limit.csv: no rows"),
    ] {
        let failures = table_failures(header, row);
        assert!(any(&failures, expected), "{row}: {failures:?}");
    }
}

#[test]
fn a_table_directory_without_a_csv_or_an_unreadable_rates_directory_fails() {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join("car-limit")).unwrap();
    std::fs::create_dir(rates.path().join("changelog")).unwrap();
    std::fs::create_dir(rates.path().join("register")).unwrap();
    assert_eq!(
        check_tables(rates.path(), today()).unwrap(),
        ["car-limit: no rate CSV"]
    );
    assert!(check_tables(&rates.path().join("missing"), today()).is_err());
}

/// An unreadable entry beside a valid table is an error, not a skipped file.
#[cfg(unix)]
#[test]
fn a_dangling_rate_csv_beside_a_valid_one_is_an_error() {
    let rates = tempfile::tempdir().unwrap();
    let table = rates.path().join("car-limit");
    std::fs::create_dir(&table).unwrap();
    std::fs::write(
        table.join("car-limit.csv"),
        "income_year,car_limit,source_url,checked_at\n\
         2026-27,69883,https://www.ato.gov.au/x,2026-11-03\n",
    )
    .unwrap();
    std::os::unix::fs::symlink(table.join("missing.csv"), table.join("extra.csv")).unwrap();
    let error = check_tables(rates.path(), today()).unwrap_err();
    assert!(error.contains("extra.csv"), "{error}");
}

#[test]
fn the_announced_measures_keep_their_own_source_columns() {
    let rates = tempfile::tempdir().unwrap();
    let announced = rates.path().join("announced-not-yet-law");
    std::fs::create_dir(&announced).unwrap();
    std::fs::write(announced.join("announced-measures.csv"), "measure\nA\n").unwrap();
    assert_eq!(
        check_tables(rates.path(), today()).unwrap(),
        Vec::<String>::new()
    );
}

#[test]
fn year_pinned_csvs_are_recognised_and_skipped_as_rolling_tables() {
    use site_tools::rates_register::is_year_pinned_csv;
    assert!(is_year_pinned_csv("car-limit-2026-27.csv"));
    assert!(is_year_pinned_csv("individual-income-tax-2019-20.csv"));
    assert!(!is_year_pinned_csv("car-limit.csv"));
    assert!(!is_year_pinned_csv("-2026-27.csv"));
    assert!(!is_year_pinned_csv("car-limit-2026-27.txt"));
    assert!(!is_year_pinned_csv("car-limit-2026-ab.csv"));
    let rates = tempfile::tempdir().unwrap();
    let table = rates.path().join("car-limit");
    std::fs::create_dir(&table).unwrap();
    std::fs::write(
        table.join("car-limit-2026-27.csv"),
        "income_year,car_limit,source_url,checked_at\n\
         2026-27,69883,https://www.ato.gov.au/x,2026-11-03\n",
    )
    .unwrap();
    assert_eq!(
        check_tables(rates.path(), today()).unwrap(),
        ["car-limit: no rate CSV"]
    );
    std::fs::write(
        table.join("car-limit.csv"),
        "income_year,car_limit,source_url,checked_at\n\
         2026-27,69883,https://www.ato.gov.au/x,2026-11-03\n",
    )
    .unwrap();
    assert_eq!(
        check_tables(rates.path(), today()).unwrap(),
        Vec::<String>::new()
    );
}

fn site_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
}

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
        let name = table.get("table").and_then(Json::as_str).unwrap();
        let csv = table.get("csv").and_then(Json::as_str).unwrap();
        let rel = csv.strip_prefix("https://duguid.com.au/").unwrap();
        let expected =
            site_tools::pycsv::dict_reader(&std::fs::read_to_string(root.join(rel)).unwrap())
                .unwrap();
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
        names.push(name.to_owned());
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
    let Some(Json::Array(ann_checks)) = announced.get("checks") else {
        panic!("no announced_measures checks");
    };
    let mut expected_counts: std::collections::BTreeMap<std::cmp::Reverse<String>, usize> =
        std::collections::BTreeMap::new();
    for row in &expected_announced {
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
    assert_eq!(
        status_by_measure
            .values()
            .filter(|s| **s == "legislated")
            .count(),
        13
    );
    assert_eq!(
        status_by_measure
            .values()
            .filter(|s| **s == "announced")
            .count(),
        14
    );
    // Act No. 86 of 2026 (C2026A00086) is enacted law despite the ATO summary showing TBD.
    assert_eq!(
        status_by_measure.get("Foreign resident CGT regime: transitional arrangements"),
        Some(&"legislated")
    );
    // Passed both Houses on 25-26 Nov 2026, awaiting Royal Assent as at 2 Dec 2026.
    assert_eq!(
        status_by_measure.get("Minimum tax on discretionary trusts"),
        Some(&"announced")
    );
    assert_eq!(
        status_by_measure.get("Modernising private health"),
        Some(&"announced")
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
    let count = |e: &Json| match e.get("row_count") {
        Some(Json::Int(n)) => n.to_string().parse::<usize>().unwrap(),
        other => panic!("row_count: {other:?}"),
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

/// json.loads(path.read_bytes().decode()) raises on bytes that are not UTF-8.
#[test]
fn a_series_that_is_not_utf8_is_refused() {
    let register = Register::new();
    let mut raw = std::fs::read(register.series()).unwrap();
    raw.push(0xff);
    std::fs::write(register.series(), raw).unwrap();
    register.resum();
    let error = check_register(&register.root, None).unwrap_err();
    assert!(error.starts_with("UnicodeDecodeError: "), "{error}");
}

/// An unverified row needs a note saying why, and one with a note passes that rule.
#[test]
fn an_unverified_row_with_a_note_needs_no_other_note() {
    for (note, flagged) in [(Json::Null, true), (s("source offline"), false)] {
        let register = Register::new();
        let mut payload = register.live_series();
        let row = &mut rows(&mut payload)[0];
        *member(row, "status") = s("unverified");
        *member(row, "verified_at") = Json::Null;
        *member(row, "verified_by") = Json::Null;
        *member(row, "verification_note") = note;
        register.rewrite(&register.series(), &payload);
        let failures = register.check();
        assert_eq!(
            any(&failures, "needs a verification_note"),
            flagged,
            "{failures:?}"
        );
    }
}

/// A superseded row listed twice is still the one row its replacement names.
#[test]
fn a_repeated_superseded_row_is_not_an_orphan() {
    let register = Register::new();
    let mut payload = register.load(&register.series());
    let superseded = rows(&mut payload)
        .iter()
        .find(|row| matches!(row.get("status"), Some(Json::Str(status)) if status == "superseded"))
        .cloned()
        .unwrap();
    rows(&mut payload).push(superseded);
    register.rewrite(&register.series(), &payload);
    let failures = register.check();
    assert!(!any(&failures, "no row names it"), "{failures:?}");
}

#[test]
fn rate_tables_accept_explicit_status_and_refuse_invalid_or_empty_csvs() {
    let site = tempfile::tempdir().unwrap();
    let table = site.path().join("rates/car-limit");
    std::fs::create_dir_all(&table).unwrap();
    std::fs::write(
        table.join("car-limit.csv"),
        "income_year,car_limit,status,source_url,checked_at\n\
         2027-28,71000,announced,https://www.ato.gov.au/x,2026-12-01\n\
         2026-27,69883,legislated,https://www.ato.gov.au/x,2026-11-13\n",
    )
    .unwrap();
    let doc = pyjson::loads(&rates_json::build(site.path()).unwrap()).unwrap();
    let rows = doc
        .get("tables")
        .and_then(|t| match t {
            Json::Array(a) => a[0].get("rows"),
            _ => None,
        })
        .unwrap();
    let Json::Array(rows) = rows else {
        panic!("expected rows array");
    };
    assert_eq!(
        rows[0].get("status").and_then(Json::as_str),
        Some("announced")
    );
    assert_eq!(
        rows[1].get("status").and_then(Json::as_str),
        Some("legislated")
    );

    std::fs::write(
        table.join("car-limit.csv"),
        "income_year,car_limit,status,source_url,checked_at\n\
         2026-27,69883,TBD,https://www.ato.gov.au/x,2026-11-13\n",
    )
    .unwrap();
    let err = rates_json::build(site.path()).unwrap_err();
    assert!(err.contains("must be 'announced' or 'legislated'"), "{err}");

    std::fs::write(table.join("car-limit.csv"), "").unwrap();
    let err = rates_json::build(site.path()).unwrap_err();
    assert!(err.contains("no header"), "{err}");

    std::fs::remove_file(table.join("car-limit.csv")).unwrap();
    let err = rates_json::build(site.path()).unwrap_err();
    assert!(err.contains("car-limit: no rate CSV"), "{err}");
}

#[test]
fn announced_measures_classification_and_errors_are_enforced() {
    let site = tempfile::tempdir().unwrap();
    let rate_dir = site.path().join("rates/car-limit");
    let ann_dir = site.path().join("rates/announced-not-yet-law");
    std::fs::create_dir_all(&rate_dir).unwrap();
    std::fs::create_dir_all(&ann_dir).unwrap();
    std::fs::write(
        rate_dir.join("car-limit.csv"),
        "income_year,car_limit,source_url,checked_at\n2026-27,69883,https://www.ato.gov.au/x,2026-11-13\n",
    )
    .unwrap();
    let csv_path = ann_dir.join("announced-measures.csv");

    let header = "measure,announced_in,start,status,legislation,royal_assent,ato_measure_url,checked_at,status_source_url,review_scope,application_note,bill_stage,stage_date,stage_source_url";
    // Both APH and Treasury consultation produce "announced"; Act or registered instrument on legislation.gov.au produces "legislated".
    std::fs::write(
        &csv_path,
        format!(
            "{header}\n\
             Measure A,Budget 2026-27,1 July 2027,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,Consult,2026-10-15,https://consult.treasury.gov.au/c2026-1\n\
             Measure B,Budget 2026-27,1 July 2027,ATO-reported bill,Bill 2026,,,2026-11-20,https://www.ato.gov.au/a,scope,note,Before Senate,2026-11-16,https://www.aph.gov.au/b1\n\
             Measure C,Budget 2026-27,1 July 2026,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,\"Act No. 86 of 2026, Royal Assent 15 September 2026\",2026-09-15,https://www.legislation.gov.au/C2026A00086/latest/text\n\
             Measure D,MYEFO 2025-26,1 July 2025,ATO-reported legislation: earlier application,Instrument,,,2026-11-13,https://www.ato.gov.au/a,scope,note,\"Other;  F2026L00831, registered 26 June 2026 \",2026-06-26,https://www.legislation.gov.au/F2026L00831/latest/\n"
        ),
    )
    .unwrap();
    let doc = pyjson::loads(&rates_json::build(site.path()).unwrap()).unwrap();
    let Some(Json::Array(rows)) = doc.get("announced_measures").and_then(|m| m.get("rows")) else {
        panic!("expected announced_measures.rows");
    };
    assert_eq!(
        rows[0].get("status").and_then(Json::as_str),
        Some("announced")
    );
    assert_eq!(
        rows[1].get("status").and_then(Json::as_str),
        Some("announced")
    );
    assert_eq!(
        rows[2].get("status").and_then(Json::as_str),
        Some("legislated")
    );
    assert_eq!(
        rows[3].get("status").and_then(Json::as_str),
        Some("legislated")
    );
    assert_eq!(
        rows[2].get("ato_status").and_then(Json::as_str),
        Some("TBD")
    );

    for (bad_csv, expected) in [
        (format!("{header}\n"), "no rows"),
        (
            "measure,announced_in\nM,B\n".to_owned(),
            "missing column status",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,\"Act No. 86, Royal Assent\",2026-09-15,https://www.legislation.gov.au/Details/other\n"
            ),
            "needs Act or legislative instrument",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,Consultation open,2026-09-15,https://www.legislation.gov.au/C2026A00086/latest/text\n"
            ),
            "needs Royal Assent or registered enactment evidence",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,\"Act No. 86 of 2026, Royal Assent 15 September 2026\",,https://www.legislation.gov.au/C2026A00086/latest/text\n"
            ),
            "needs YYYY-MM-DD stage_date",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,\"Act No. 86 of 2026, Royal Assent 15 September 2026\",2026-02-29,https://www.legislation.gov.au/C2026A00086/latest/text\n"
            ),
            "needs YYYY-MM-DD stage_date",
        ),
        (
            format!(
                "{header}\nM,B,S,ATO-reported legislation: earlier,Act,,,2026-11-13,https://www.ato.gov.au/a,scope,note,Stage,2026-11-13,https://www.aph.gov.au/x\n"
            ),
            "ATO-reported legislation requires legislation.gov.au",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,No bill,,https://example.com/x\n"
            ),
            "unsupported stage_source_url",
        ),
    ]
    .into_iter()
    .chain(
        [
            "Awaiting Royal Assent",
            "Passed both Houses; awaiting Royal Assent",
            "unregistered 26 June 2026",
            "F2026L00831 not registered 26 June 2026",
            "\"Act No. 86 of 2026, Royal Assent not yet given\"",
            "\"Act No. 86 of 2026, Royal Assent 15 Septober 2026\"",
            "\"Other;\u{85}Act No. 86 of 2026, Royal Assent 15 September 2026\"",
            "\"Other;\u{feff}Act No. 86 of 2026, Royal Assent 15 September 2026\"",
        ]
        .map(|stage| {
            (
                format!(
                    "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,{stage},2026-09-15,https://www.legislation.gov.au/C2026A00086/latest/text\n"
                ),
                "needs Royal Assent or registered enactment evidence",
            )
        }),
    ) {
        std::fs::write(&csv_path, &bad_csv).unwrap();
        let err = rates_json::build(site.path()).unwrap_err();
        assert!(err.contains(expected), "{expected}: {err}");
    }
}

#[test]
fn rates_json_schema_validator_catches_rule_and_status_violations() {
    let root = site_root();
    let schema_text = std::fs::read_to_string(root.join(rates_json::RATES_SCHEMA_REL)).unwrap();
    let schema = pyjson::loads(&schema_text).unwrap();
    let valid_doc =
        pyjson::loads(&std::fs::read_to_string(root.join(rates_json::RATES_JSON_REL)).unwrap())
            .unwrap();

    let mut failures = Vec::new();
    rates_json::validate_against_schema(&valid_doc, &schema, &mut failures).unwrap();
    assert_eq!(failures, Vec::<String>::new());

    // Invalid schema $id + type/const/enum/length/pattern/minimum/minItems/required/additionalProperties/allOf checks.
    let mut bad_id_schema = schema.clone();
    *member(&mut bad_id_schema, "$id") = s("https://example.invalid/bad.json");
    let mut f = Vec::new();
    rates_json::validate_against_schema(&valid_doc, &bad_id_schema, &mut f).unwrap();
    assert!(any(&f, "$id must be"), "{f:?}");

    let check = |doc: &Json, expected: &str| {
        let mut f = Vec::new();
        rates_json::validate_against_schema(doc, &schema, &mut f).unwrap();
        assert!(any(&f, expected), "{expected}: {f:?}");
    };

    // Wrong schema_version (const), type mismatch (Bool instead of Int, String instead of Array).
    let mut d = valid_doc.clone();
    *member(&mut d, "schema_version") = Json::Int(2.into());
    check(&d, "expected 1, got 2");
    *member(&mut d, "schema_version") = Json::Bool(true);
    check(&d, "expected integer, got True");
    *member(&mut d, "tables") = s("not-an-array");
    check(&d, "expected array");
    *member(&mut d, "announced_measures") = s("not-an-object");
    check(&d, "expected object");

    // Empty rows (minItems), integer below minimum, bad date pattern, invalid status enum, missing required, unexpected field.
    let mut d = valid_doc.clone();
    *member(&mut d, "tables") = Json::Array(Vec::new());
    check(&d, "has 0 items, minimum 1");

    let mut d = valid_doc.clone();
    if let Some(Json::Array(checks)) = d.get("checks").cloned() {
        let mut c0 = checks[0].clone();
        *member(&mut c0, "row_count") = Json::Int(0.into());
        *member(&mut d, "checks") = Json::Array(vec![c0]);
    }
    check(&d, "0 is below minimum 1");

    let mut d = valid_doc.clone();
    if let Json::Object(pairs) = &mut d {
        pairs.retain(|(k, _)| k != "announced_measures");
        pairs.push(("extra_root".into(), s("x")));
    }
    check(&d, "missing required field announced_measures");
    check(&d, "unexpected field extra_root");

    // Rate row additionalProperties (must be string) + invalid enum + missing status.
    let mut d = valid_doc.clone();
    if let Some(Json::Array(tables)) = d.get("tables").cloned() {
        let mut t0 = tables[0].clone();
        if let Some(Json::Array(rows)) = t0.get("rows").cloned() {
            let mut r0 = rows[0].clone();
            *member(&mut r0, "status") = s("TBD");
            if let Json::Object(pairs) = &mut r0 {
                pairs.push(("numeric_extra".into(), Json::Int(9.into())));
            }
            *member(&mut t0, "rows") = Json::Array(vec![r0]);
        }
        *member(&mut d, "tables") = Json::Array(vec![t0]);
    }
    check(&d, "not in allowed enum");
    check(&d, "expected string, got 9");

    // announced_measures: minLength, pattern, and allOf status<->stage_source_url rules in both directions.
    let mut d = valid_doc.clone();
    if let Some(ann) = d.get("announced_measures").cloned() {
        let mut ann = ann;
        if let Some(Json::Array(rows)) = ann.get("rows").cloned() {
            let mut r_leg = rows
                .iter()
                .find(|r| r.get("status").and_then(Json::as_str) == Some("legislated"))
                .unwrap()
                .clone();
            *member(&mut r_leg, "measure") = s("");
            *member(&mut r_leg, "checked_at") = s("bad-date");
            *member(&mut r_leg, "stage_source_url") = s("https://www.aph.gov.au/x");

            let mut r_ann = rows
                .iter()
                .find(|r| r.get("status").and_then(Json::as_str) == Some("announced"))
                .unwrap()
                .clone();
            *member(&mut r_ann, "stage_source_url") =
                s("https://www.legislation.gov.au/C2026A00086/latest/text");

            *member(&mut ann, "rows") = Json::Array(vec![r_leg, r_ann]);
        }
        *member(&mut d, "announced_measures") = ann;
    }
    check(&d, "shorter than minLength 1");
    check(&d, "does not match");

    // Unsupported schema type and invalid schema regex return Err; non-object/non-array scalars,
    // arrays without `items` and `allOf` entries without `if`/`then` pass without error.
    let no_items_array_schema = pyjson::loads(
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "array"}"#,
    )
    .unwrap();
    let mut f = Vec::new();
    rates_json::validate_against_schema(&Json::Array(Vec::new()), &no_items_array_schema, &mut f)
        .unwrap();
    let scalar_allof_schema = pyjson::loads(
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "const": true, "allOf": [{}]}"#,
    )
    .unwrap();
    rates_json::validate_against_schema(&Json::Bool(true), &scalar_allof_schema, &mut f).unwrap();
    assert!(f.is_empty(), "{f:?}");

    let bad_type_schema = pyjson::loads(
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "number"}"#,
    )
    .unwrap();
    assert!(rates_json::validate_against_schema(&valid_doc, &bad_type_schema, &mut f).is_err());

    let bad_regex_schema = pyjson::loads(r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "string", "pattern": "["}"#).unwrap();
    assert!(rates_json::validate_against_schema(&s("abc"), &bad_regex_schema, &mut f).is_err());

    // rates_json::check stops with schema failures when committed schema rejects the built file.
    let site = tempfile::tempdir().unwrap();
    let rate_dir = site.path().join("rates/car-limit");
    std::fs::create_dir_all(&rate_dir).unwrap();
    std::fs::write(
        rate_dir.join("car-limit.csv"),
        "income_year,car_limit,source_url,checked_at\n2026-27,69883,https://www.ato.gov.au/x,2026-11-13\n",
    )
    .unwrap();
    std::fs::write(site.path().join(rates_json::RATES_SCHEMA_REL), &schema_text).unwrap();
    let failures = rates_json::check(site.path()).unwrap();
    assert!(
        any(&failures, "missing required field announced_measures"),
        "{failures:?}"
    );
    std::fs::write(site.path().join(rates_json::RATES_SCHEMA_REL), "{bad json").unwrap();
    assert!(rates_json::check(site.path()).is_err());
}

#[test]
fn schema_validator_enforces_enactment_ordinary_allof_and_rejects_unsupported_keywords() {
    let root = site_root();
    let schema_text = std::fs::read_to_string(root.join(rates_json::RATES_SCHEMA_REL)).unwrap();
    let schema = pyjson::loads(&schema_text).unwrap();
    let mut doc =
        pyjson::loads(&std::fs::read_to_string(root.join(rates_json::RATES_JSON_REL)).unwrap())
            .unwrap();

    // Schema rejects a "legislated" row that lacks an Act/instrument URL, enactment evidence or stage_date.
    if let Some(ann) = doc.get("announced_measures").cloned() {
        let mut ann = ann;
        if let Some(Json::Array(rows)) = ann.get("rows").cloned() {
            let mut bad = rows
                .iter()
                .find(|r| r.get("status").and_then(Json::as_str) == Some("legislated"))
                .unwrap()
                .clone();
            *member(&mut bad, "bill_stage") = s("Consultation open");
            *member(&mut bad, "stage_date") = s("");
            *member(&mut bad, "stage_source_url") = s("https://www.legislation.gov.au/other");
            *member(&mut ann, "rows") = Json::Array(vec![bad]);
        }
        *member(&mut doc, "announced_measures") = ann;
    }
    let mut f = Vec::new();
    rates_json::validate_against_schema(&doc, &schema, &mut f).unwrap();
    assert!(
        any(&f, "$.announced_measures.rows[0].stage_source_url"),
        "{f:?}"
    );
    assert!(any(&f, "$.announced_measures.rows[0].bill_stage"), "{f:?}");
    assert!(any(&f, "$.announced_measures.rows[0].stage_date"), "{f:?}");

    // Ordinary allOf subschemas are enforced.
    let ordinary_allof = pyjson::loads(
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "string", "allOf": [{"minLength": 5}]}"#,
    )
    .unwrap();
    let mut f = Vec::new();
    rates_json::validate_against_schema(&s("abc"), &ordinary_allof, &mut f).unwrap();
    assert!(any(&f, "shorter than minLength 5"), "{f:?}");

    // Unsupported keywords, non-object schema nodes, orphan `if`, and conditional `else` fail closed.
    for bad_schema in [
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "string", "maxLength": 5}"#,
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "items": true}"#,
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "allOf": [{"if": {"type": "string"}}]}"#,
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "allOf": [{"if": {"type": "string"}, "then": {}, "else": {}}]}"#,
    ] {
        let parsed = pyjson::loads(bad_schema).unwrap();
        let mut f = Vec::new();
        let input = if bad_schema.contains("\"items\"") {
            Json::Array(vec![Json::Null])
        } else {
            s("abc")
        };
        assert!(
            rates_json::validate_against_schema(&input, &parsed, &mut f).is_err(),
            "{bad_schema}"
        );
    }
}

#[test]
fn schema_preflight_rejects_unenforced_keywords_and_values_in_unvisited_branches() {
    let id = r#""$id": "https://duguid.com.au/rates/rates.schema.json""#;
    for (body, input) in [
        // Unsupported keywords where the document never reaches them.
        (
            r#""type": "object", "properties": {"absent": {"maxLength": 1}}"#,
            Json::Object(Vec::new()),
        ),
        (
            r#""type": "array", "items": {"maxLength": 1}"#,
            Json::Array(Vec::new()),
        ),
        (
            r#""allOf": [{"if": {"const": "x"}, "then": {"maxLength": 1}}]"#,
            s("abc"),
        ),
        (
            r#""additionalProperties": {"maxLength": 1}"#,
            Json::Object(Vec::new()),
        ),
        // Supported keywords with values the validator does not enforce.
        (r#""type": ["string", "integer"]"#, s("abc")),
        (r#""allOf": {}"#, s("abc")),
        (r#""required": "measure""#, Json::Object(Vec::new())),
        (r#""required": [1]"#, Json::Object(Vec::new())),
        (r#""minLength": "5""#, s("abc")),
        (r#""format": "date-time""#, s("abc")),
        (r#""properties": []"#, Json::Object(Vec::new())),
        (r#""enum": "abc""#, s("abc")),
        (r#""title": 1"#, s("abc")),
        (r#""minLength": -1"#, s("abc")),
        (
            r#""type": "array", "minItems": -1"#,
            Json::Array(Vec::new()),
        ),
        (r#""allOf": []"#, s("abc")),
        (r#""pattern": "[""#, s("abc")),
        (r#""allOf": [{"then": {}}]"#, s("abc")),
    ] {
        let schema = pyjson::loads(&format!("{{{id}, {body}}}")).unwrap();
        let mut f = Vec::new();
        let err = rates_json::validate_against_schema(&input, &schema, &mut f).unwrap_err();
        assert!(err.starts_with('$'), "{body}: {err}");
    }

    // A calendar date passes `format: date`; an impossible one is reported.
    let schema =
        pyjson::loads(&format!(r#"{{{id}, "type": "string", "format": "date"}}"#)).unwrap();
    for (date, failures) in [
        ("2028-02-29", 0),
        ("2026-02-29", 1),
        ("2026-04-31", 1),
        ("2026-99-99", 1),
    ] {
        let mut f = Vec::new();
        rates_json::validate_against_schema(&s(date), &schema, &mut f).unwrap();
        assert_eq!(f.len(), failures, "{date}: {f:?}");
    }
}

#[test]
fn committed_schema_rejects_negated_enactment_and_impossible_dates() {
    let root = site_root();
    let schema_text = std::fs::read_to_string(root.join(rates_json::RATES_SCHEMA_REL)).unwrap();
    let schema = pyjson::loads(&schema_text).unwrap();
    let doc =
        pyjson::loads(&std::fs::read_to_string(root.join(rates_json::RATES_JSON_REL)).unwrap())
            .unwrap();
    let Some(Json::Array(rows)) = doc.get("announced_measures").and_then(|a| a.get("rows")) else {
        panic!("announced_measures.rows");
    };
    let legislated = rows
        .iter()
        .find(|r| r.get("status").and_then(Json::as_str) == Some("legislated"))
        .unwrap()
        .clone();
    let with = |field: &str, value: &str| {
        let mut row = legislated.clone();
        *member(&mut row, field) = s(value);
        let mut d = doc.clone();
        let mut ann = d.get("announced_measures").cloned().unwrap();
        *member(&mut ann, "rows") = Json::Array(vec![row]);
        *member(&mut d, "announced_measures") = ann;
        let mut f = Vec::new();
        rates_json::validate_against_schema(&d, &schema, &mut f).unwrap();
        f
    };
    for stage in [
        "Act No. 59 of 2026, Royal Assent 30 June 2026; F2026L00789 registered 25 June 2026",
        "F2026L00831, registered 26 June 2026; automatically repealed 17 September 2026",
        "Other;  Act No. 86 of 2026, Royal Assent 15 September 2026 ",
    ] {
        assert_eq!(with("bill_stage", stage), Vec::<String>::new(), "{stage}");
    }
    for stage in [
        "Awaiting Royal Assent",
        "unregistered 26 June 2026",
        "Act No. 86 of 2026, Royal Assent not yet given",
        "Other;\u{85}Act No. 86 of 2026, Royal Assent 15 September 2026",
        "Other;\u{feff}Act No. 86 of 2026, Royal Assent 15 September 2026",
    ] {
        assert!(any(&with("bill_stage", stage), "bill_stage"), "{stage}");
    }
    for (field, date) in [("stage_date", "2026-02-29"), ("checked_at", "2026-04-31")] {
        assert!(any(&with(field, date), "is not a calendar date"), "{field}");
    }
}
