// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Pure unit and CLI integration tests for `site-tools search_console`.

use serde_json::{Value, json};
use site_tools::py::Date;
mod common;

use common::json;
use site_tools::pyjson::{self, Dump, Json};
use site_tools::search_console::auth::{
    AuthorizedClient, BrowserOpener, HttpResponse, HttpTransport, UreqTransport, authenticate_with,
    browser_command, load_credentials, logout_with, run_browser_command, self_test_auth,
};
use site_tools::search_console::cli::read_json_from_reader;
use site_tools::search_console::mcp::{
    DEFAULT_PROTOCOL_VERSION, format_tool_result, handle_line, self_test_mcp, serve_with,
};
use site_tools::search_console::oauth::{
    ALLOWED_AUTH_HOSTS, CallbackGuard, MAX_CALLBACK_REQUESTS, StoredCredentials, TOKEN_ENDPOINT,
    load_client_secrets, parse_client_secrets_str, parse_stored_credentials, parse_token_response,
    validate_google_https_url, wait_for_oauth_callback,
};
use site_tools::search_console::store::{
    CredentialStore, KEYRING_ACCOUNT, KEYRING_SERVICE, MemoryCredentialStore,
};
use site_tools::search_console::{
    MAX_ROWS, PROPERTY, SCOPE, auth, build_compare_requests, build_inspect_request,
    build_search_request, compare_search_performance_with, compare_search_rows, comparison_windows,
    extract_rows, format_compare_response, format_inspect_response, format_sitemaps_response,
    inspect_url_with, json_to_serde, list_sitemaps_with, parse_date, self_test, sitemaps_endpoint,
    validate_site_url,
};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::io::{self, Cursor, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Command, Output, Stdio};
use std::time::Duration;

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|item| (*item).to_owned()).collect()
}

fn run_cli(args: &[&str], stdin_data: Option<&str>) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_site-tools"));
    cmd.arg("search_console").args(args);
    if let Some(body) = stdin_data {
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(body.as_bytes())
            .unwrap();
        child.wait_with_output().unwrap()
    } else {
        cmd.output().unwrap()
    }
}

#[test]
fn comparison_windows_adjacent_inclusive_and_bounds() {
    let end = Date::new(2026, 8, 28).unwrap();
    assert_eq!(
        comparison_windows(end, 28).unwrap(),
        json(
            r#"{
              "current": {"start_date": "2026-08-01", "end_date": "2026-08-28"},
              "previous": {"start_date": "2026-07-04", "end_date": "2026-07-31"}
            }"#
        )
    );
    assert_eq!(
        comparison_windows(end, 1).unwrap(),
        json(
            r#"{
              "current": {"start_date": "2026-08-28", "end_date": "2026-08-28"},
              "previous": {"start_date": "2026-08-27", "end_date": "2026-08-27"}
            }"#
        )
    );
    assert!(comparison_windows(end, 90).is_ok());
    for bad_days in [0, -1, 91] {
        let err = comparison_windows(end, bad_days).unwrap_err();
        assert!(err.contains("1 to 90"), "{bad_days}: {err}");
    }
    let min_day = Date::new(1, 1, 5).unwrap();
    assert!(
        comparison_windows(min_day, 28)
            .unwrap_err()
            .contains("OverflowError")
    );
}

#[test]
fn build_search_request_validation_and_limits() {
    let start = Date::new(2026, 8, 1).unwrap();
    let end = Date::new(2026, 8, 28).unwrap();
    assert_eq!(
        build_search_request(start, end, &s(&["page", "query"]), 250).unwrap(),
        json(
            r#"{
              "startDate": "2026-08-01",
              "endDate": "2026-08-28",
              "dimensions": ["page", "query"],
              "rowLimit": 250
            }"#
        )
    );
    // Exactly 90 inclusive days is accepted (2026-01-01 to 2026-03-31).
    assert!(
        build_search_request(
            Date::new(2026, 1, 1).unwrap(),
            Date::new(2026, 3, 31).unwrap(),
            &s(&["page"]),
            MAX_ROWS
        )
        .is_ok()
    );
    // 91 inclusive days is rejected (2026-01-01 to 2026-04-01).
    assert!(
        build_search_request(
            Date::new(2026, 1, 1).unwrap(),
            Date::new(2026, 4, 1).unwrap(),
            &s(&["page"]),
            MAX_ROWS
        )
        .unwrap_err()
        .contains("90 days")
    );
    assert!(
        build_search_request(end, start, &s(&["page"]), MAX_ROWS)
            .unwrap_err()
            .contains("before start_date")
    );
    for bad_limit in [0, -5, 1001] {
        assert!(
            build_search_request(start, end, &s(&["page"]), bad_limit)
                .unwrap_err()
                .contains("1,000")
        );
    }
    assert!(
        build_search_request(start, end, &[], 100)
            .unwrap_err()
            .contains("at least one")
    );
    assert!(
        build_search_request(start, end, &s(&["searchAppearance"]), 100)
            .unwrap_err()
            .contains("unknown Search Console dimension: searchAppearance")
    );
    assert!(
        build_search_request(start, end, &s(&["page", "page"]), 100)
            .unwrap_err()
            .contains("must be unique")
    );
}

#[test]
fn validate_site_url_enforces_exact_https_hosts() {
    // The password-only userinfo URL is assembled here so the secrets scan reads
    // no credential-shaped string in the source.
    let password_only = format!("https://{}@duguid.com.au/", [":", "pass"].concat());
    for valid in [
        "https://duguid.com.au",
        "https://duguid.com.au/tools/coal-lsl-levy/",
        "https://www.duguid.com.au/about/",
        "https://duguid.com.au:443/rates/",
        "https://duguid.com.au:/",
        "HTTPS://DUGUID.COM.AU/tools/",
        "https://duguid.com.au/#",
    ] {
        assert_eq!(validate_site_url(valid).unwrap(), valid, "{valid}");
    }
    for invalid in [
        "",
        "http://duguid.com.au/",
        "https://example.com/duguid.com.au/",
        "https://duguid.com.au.example.com/",
        "https://sub.duguid.com.au/",
        "https://duguid.com.au./",
        "https://user@duguid.com.au/",
        "https://@duguid.com.au/",
        password_only.as_str(),
        "https://duguid.com.au:8443/",
        "https://duguid.com.au:bad/",
        "https://duguid.com.au/#section",
        "https://[bad",
    ] {
        assert!(
            validate_site_url(invalid)
                .unwrap_err()
                .contains("HTTPS URL"),
            "{invalid}"
        );
    }
}

#[test]
fn compare_search_rows_orders_ties_stably_and_normalises_missing() {
    let current = match json(
        r#"[
          {"keys": ["https://duguid.com.au/a/", "coal levy"], "clicks": 4, "impressions": 100},
          {"keys": ["https://duguid.com.au/b/", "tax"], "clicks": 1, "impressions": 20},
          {"keys": ["https://duguid.com.au/d/", "equal first"], "clicks": 0, "impressions": 30},
          {"keys": ["https://duguid.com.au/e/", "equal second"], "clicks": 0, "impressions": 30}
        ]"#,
    ) {
        Json::Array(items) => items,
        _ => unreachable!(),
    };
    let previous = match json(
        r#"[
          {"keys": ["https://duguid.com.au/a/", "coal levy"], "clicks": 2, "impressions": 40},
          {"keys": ["https://duguid.com.au/c/", "other"], "clicks": 5, "impressions": 80}
        ]"#,
    ) {
        Json::Array(items) => items,
        _ => unreachable!(),
    };

    let rows = compare_search_rows(&current, &previous, &s(&["page", "query"])).unwrap();
    let queries: Vec<&str> = rows
        .iter()
        .map(|row| row.get("query").unwrap().as_str().unwrap())
        .collect();
    assert_eq!(
        queries,
        ["other", "coal levy", "equal first", "equal second", "tax"]
    );
    assert_eq!(
        rows[0],
        json(
            r#"{
              "page": "https://duguid.com.au/c/",
              "query": "other",
              "current": {"clicks": 0, "impressions": 0},
              "previous": {"clicks": 5, "impressions": 80},
              "delta": {"clicks": -5, "impressions": -80}
            }"#
        )
    );
    assert_eq!(
        rows[1].get("delta").unwrap(),
        &json(r#"{"clicks": 2, "impressions": 60}"#)
    );

    let missing_metrics = compare_search_rows(
        &[json(
            r#"{"keys": ["https://duguid.com.au/new/", "new query"]}"#,
        )],
        &[],
        &s(&["page", "query"]),
    )
    .unwrap();
    assert_eq!(
        missing_metrics,
        vec![json(
            r#"{
              "page": "https://duguid.com.au/new/",
              "query": "new query",
              "current": {"clicks": 0, "impressions": 0},
              "previous": {"clicks": 0, "impressions": 0},
              "delta": {"clicks": 0, "impressions": 0}
            }"#
        )]
    );
}

#[test]
fn compare_search_rows_reports_position_only_where_google_gives_one() {
    let rows = compare_search_rows(
        &[
            json(r#"{"keys": ["both"], "clicks": 2, "impressions": 90, "position": 7.25}"#),
            json(r#"{"keys": ["new"], "clicks": 0, "impressions": 30, "position": 41}"#),
            json(r#"{"keys": ["unplaced"], "clicks": 0, "impressions": 10}"#),
        ],
        &[
            json(r#"{"keys": ["both"], "clicks": 1, "impressions": 40, "position": 9.5}"#),
            json(r#"{"keys": ["new"], "clicks": 0, "impressions": 0, "position": 0}"#),
            json(r#"{"keys": ["unplaced"], "clicks": 0, "impressions": 5, "position": 60}"#),
        ],
        &s(&["query"]),
    )
    .unwrap();
    assert_eq!(
        rows,
        vec![
            json(
                r#"{
                  "query": "both",
                  "current": {"clicks": 2, "impressions": 90, "position": 7.25},
                  "previous": {"clicks": 1, "impressions": 40, "position": 9.5},
                  "delta": {"clicks": 1, "impressions": 50, "position": -2.25}
                }"#
            ),
            json(
                r#"{
                  "query": "new",
                  "current": {"clicks": 0, "impressions": 30, "position": 41},
                  "previous": {"clicks": 0, "impressions": 0},
                  "delta": {"clicks": 0, "impressions": 30}
                }"#
            ),
            json(
                r#"{
                  "query": "unplaced",
                  "current": {"clicks": 0, "impressions": 10},
                  "previous": {"clicks": 0, "impressions": 5, "position": 60},
                  "delta": {"clicks": 0, "impressions": 5}
                }"#
            ),
        ]
    );

    let bad = [json(
        r#"{"keys": ["a"], "clicks": 1, "impressions": 1, "position": "3"}"#,
    )];
    assert_eq!(
        compare_search_rows(&bad, &[], &s(&["query"])).unwrap_err(),
        "Search Console row position must be numeric"
    );
    assert!(compare_search_rows(&[], &bad, &s(&["query"])).is_err());
}

#[test]
fn compare_search_rows_rejects_malformed_inputs_and_handles_floats() {
    let float_rows = compare_search_rows(
        &[
            json(r#"{"keys": ["q1"], "clicks": 1.5, "impressions": 10.5}"#),
            json(r#"{"keys": ["q2"], "clicks": 1, "impressions": 10}"#),
        ],
        &[],
        &s(&["query"]),
    )
    .unwrap();
    assert_eq!(float_rows[0].get("query").unwrap().as_str(), Some("q1"));
    assert_eq!(float_rows[1].get("query").unwrap().as_str(), Some("q2"));

    for bad in [
        r#"[{"keys": ["a"], "clicks": true, "impressions": 1}]"#,
        r#"[{"keys": ["a"], "clicks": 1, "impressions": "10"}]"#,
        r#"[{"keys": ["a", "b"], "clicks": 1, "impressions": 1}]"#,
        r#"[{"keys": [123], "clicks": 1, "impressions": 1}]"#,
        r#"[{"keys": ["a"]}, {"keys": ["a"]}]"#,
        r#"["not-an-object"]"#,
    ] {
        let items = match json(bad) {
            Json::Array(arr) => arr,
            _ => unreachable!(),
        };
        assert!(
            compare_search_rows(&items, &[], &s(&["query"])).is_err(),
            "{bad}"
        );
    }
}

#[test]
fn response_shaping_matches_server_contracts() {
    let end = parse_date("2026-08-28", "end_date").unwrap();
    let reqs = build_compare_requests(end, 28, &s(&["page", "query"]), 1000).unwrap();
    assert_eq!(
        reqs.get("endpoint").and_then(Json::as_str),
        Some(
            "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aduguid.com.au/searchAnalytics/query"
        )
    );

    let compared = format_compare_response(
        end,
        28,
        &s(&["page", "query"]),
        1000,
        &json(r#"{"rows": [{"keys": ["https://duguid.com.au/a/", "levy"], "clicks": 4, "impressions": 100}]}"#),
        &json(r#"{"rows": [{"keys": ["https://duguid.com.au/a/", "levy"], "clicks": 2, "impressions": 40}]}"#),
    )
    .unwrap();
    assert_eq!(
        compared.get("property").and_then(Json::as_str),
        Some(PROPERTY)
    );
    assert!(
        format_compare_response(
            end,
            28,
            &s(&["page"]),
            1000,
            &json(r#"{"rows": "bad"}"#),
            &json(r#"{}"#),
        )
        .unwrap_err()
        .contains("malformed analytics rows")
    );

    let inspect_req = build_inspect_request("https://duguid.com.au/tools/coal-lsl-levy/").unwrap();
    assert_eq!(
        inspect_req.get("body").unwrap(),
        &json(
            r#"{
              "inspectionUrl": "https://duguid.com.au/tools/coal-lsl-levy/",
              "siteUrl": "sc-domain:duguid.com.au",
              "languageCode": "en-AU"
            }"#
        )
    );
    let inspected = format_inspect_response(
        "https://duguid.com.au/tools/coal-lsl-levy/",
        &json(r#"{"inspectionResult": {"indexStatusResult": {"verdict": "PASS"}}}"#),
    )
    .unwrap();
    assert_eq!(
        inspected.get("inspection_result").unwrap(),
        &json(r#"{"indexStatusResult": {"verdict": "PASS"}}"#)
    );

    let sitemaps = format_sitemaps_response(&json(
        r#"{"sitemap": [{"path": "https://duguid.com.au/sitemap.xml"}]}"#,
    ))
    .unwrap();
    assert_eq!(
        sitemaps.get("sitemaps").unwrap(),
        &json(r#"[{"path": "https://duguid.com.au/sitemap.xml"}]"#)
    );
    assert!(
        format_sitemaps_response(&json(r#"{"sitemap": "bad"}"#))
            .unwrap_err()
            .contains("malformed sitemap data")
    );
    self_test().unwrap();
}

#[test]
fn cli_subcommands_cover_help_errors_stdin_and_files() {
    let empty_mcp = run_cli(&[], Some(""));
    assert_eq!(empty_mcp.status.code(), Some(0));
    assert!(empty_mcp.stdout.is_empty());
    assert!(empty_mcp.stderr.is_empty());
    assert_eq!(run_cli(&["--help"], None).status.code(), Some(0));
    assert_eq!(run_cli(&["-h"], None).status.code(), Some(0));
    assert_eq!(run_cli(&["unknown_sub"], None).status.code(), Some(2));
    assert_eq!(run_cli(&["self-test"], None).status.code(), Some(0));

    let win = run_cli(&["comparison-windows", "--end-date", "2026-08-28"], None);
    assert_eq!(win.status.code(), Some(0));
    assert!(
        String::from_utf8(win.stdout)
            .unwrap()
            .contains("\"2026-07-04\"")
    );
    assert_eq!(
        run_cli(
            &[
                "comparison_windows",
                "--end-date",
                "2026-08-28",
                "--days",
                "0"
            ],
            None
        )
        .status
        .code(),
        Some(1)
    );
    assert_eq!(
        run_cli(
            &[
                "comparison_windows",
                "--end-date",
                "2026-08-28",
                "--days",
                "abc"
            ],
            None
        )
        .status
        .code(),
        Some(2)
    );
    assert_eq!(
        run_cli(&["comparison_windows"], None).status.code(),
        Some(2)
    );

    assert_eq!(
        run_cli(
            &[
                "build-search-request",
                "--start-date",
                "2026-08-01",
                "--end-date",
                "2026-08-28",
                "--dimensions",
                "page",
                "query",
                "--row-limit",
                "250",
            ],
            None,
        )
        .status
        .code(),
        Some(0)
    );
    assert_eq!(
        run_cli(
            &[
                "build_search_request",
                "--start-date",
                "2026-08-01",
                "--end-date",
                "2026-08-28",
                "--dimensions",
            ],
            None,
        )
        .status
        .code(),
        Some(1)
    );

    let valid_url = run_cli(&["validate-site-url", "https://duguid.com.au/about/"], None);
    assert_eq!(valid_url.status.code(), Some(0));
    assert_eq!(
        String::from_utf8(valid_url.stdout)
            .unwrap()
            .replace("\r\n", "\n"),
        "https://duguid.com.au/about/\n"
    );
    assert_eq!(
        run_cli(&["validate_site_url", "http://duguid.com.au/"], None)
            .status
            .code(),
        Some(1)
    );
    assert_eq!(run_cli(&["validate_site_url"], None).status.code(), Some(2));
}

#[test]
fn cli_json_stdin_file_and_shaping_subcommands() {
    let cmp_in = r#"{"current":[{"keys":["https://duguid.com.au/a/","levy"],"clicks":4,"impressions":100}],"previous":[{"keys":["https://duguid.com.au/a/","levy"],"clicks":2,"impressions":40}],"dimensions":["page","query"]}"#;
    let cmp_out = run_cli(&["compare_search_rows"], Some(cmp_in));
    assert_eq!(cmp_out.status.code(), Some(0));
    assert!(
        String::from_utf8(cmp_out.stdout)
            .unwrap()
            .contains("\"impressions\": 60")
    );

    let dir = tempfile::tempdir().unwrap();
    let payload_file = dir.path().join("compare.json");
    std::fs::write(
        &payload_file,
        r#"{"current":{"rows":[{"keys":["https://duguid.com.au/a/","levy"],"clicks":4,"impressions":100}]},"previous":{"rows":[{"keys":["https://duguid.com.au/a/","levy"],"clicks":2,"impressions":40}]}}"#,
    )
    .unwrap();
    let resp_out = run_cli(
        &[
            "compare_response",
            "--end-date",
            "2026-08-28",
            "--input",
            payload_file.to_str().unwrap(),
        ],
        None,
    );
    assert_eq!(resp_out.status.code(), Some(0));
    assert!(
        String::from_utf8(resp_out.stdout)
            .unwrap()
            .contains("sc-domain:duguid.com.au")
    );

    assert_eq!(
        run_cli(
            &[
                "inspect_request",
                "https://duguid.com.au/tools/coal-lsl-levy/"
            ],
            None
        )
        .status
        .code(),
        Some(0)
    );
    assert_eq!(
        run_cli(
            &[
                "inspect_response",
                "https://duguid.com.au/tools/coal-lsl-levy/"
            ],
            Some(r#"{"inspectionResult":{"indexStatusResult":{"verdict":"PASS"}}}"#),
        )
        .status
        .code(),
        Some(0)
    );
    assert_eq!(
        run_cli(
            &["sitemaps_response"],
            Some(r#"{"sitemap":[{"path":"https://duguid.com.au/sitemap.xml"}]}"#),
        )
        .status
        .code(),
        Some(0)
    );
}

#[test]
fn overflow_infinity_sort_bigint_float_and_large_cli_ints() {
    let inf_sort = r#"{"current":[{"keys":["/a"],"clicks":0,"impressions":1e308},{"keys":["/b"],"clicks":0,"impressions":5}],"previous":[{"keys":["/a"],"clicks":0,"impressions":-1e308},{"keys":["/b"],"clicks":0,"impressions":0}],"dimensions":["page"]}"#;
    let inf_out = run_cli(&["compare_search_rows"], Some(inf_sort));
    assert_eq!(inf_out.status.code(), Some(0));
    let inf_text = String::from_utf8(inf_out.stdout).unwrap();
    let pos_a = inf_text.find("\"/a\"").unwrap();
    let pos_b = inf_text.find("\"/b\"").unwrap();
    assert!(pos_a < pos_b);
    assert!(inf_text.contains("\"impressions\": Infinity"));

    let big_pow = format!("1{}", "0".repeat(400));
    let bigint_err_payload = format!(
        r#"{{"current":[{{"keys":["/a"],"clicks":0,"impressions":{big_pow}}}],"previous":[{{"keys":["/a"],"clicks":0,"impressions":1.0}}],"dimensions":["page"]}}"#
    );
    let err_out = run_cli(&["compare_search_rows"], Some(&bigint_err_payload));
    assert_eq!(err_out.status.code(), Some(1));
    assert!(
        String::from_utf8(err_out.stderr)
            .unwrap()
            .contains("OverflowError")
    );

    let neg_bigint_err_payload = format!(
        r#"{{"current":[{{"keys":["/a"],"clicks":0,"impressions":-{big_pow}}}],"previous":[{{"keys":["/a"],"clicks":0,"impressions":1.0}}],"dimensions":["page"]}}"#
    );
    let neg_err_out = run_cli(&["compare_search_rows"], Some(&neg_bigint_err_payload));
    assert_eq!(neg_err_out.status.code(), Some(1));
    assert!(
        String::from_utf8(neg_err_out.stderr)
            .unwrap()
            .contains("OverflowError")
    );

    let bad_days = run_cli(
        &[
            "comparison_windows",
            "--end-date",
            "2026-08-28",
            "--days",
            "99999999999999999999999",
        ],
        None,
    );
    assert_eq!(bad_days.status.code(), Some(1));
    assert!(
        String::from_utf8(bad_days.stderr)
            .unwrap()
            .contains("days must be an integer from 1 to 90")
    );

    let bad_rows = run_cli(
        &[
            "build_search_request",
            "--start-date",
            "2026-08-01",
            "--end-date",
            "2026-08-28",
            "--dimensions",
            "page",
            "--row-limit",
            "-99999999999999999999999",
        ],
        None,
    );
    assert_eq!(bad_rows.status.code(), Some(1));
    assert!(
        String::from_utf8(bad_rows.stderr)
            .unwrap()
            .contains("row_limit must be an integer from 1 to 1,000")
    );

    let abbrev_win = run_cli(
        &["comparison_windows", "--end=2026-08-28", "--da", "7"],
        None,
    );
    assert_eq!(abbrev_win.status.code(), Some(0));
    let abbrev_text = String::from_utf8(abbrev_win.stdout).unwrap();
    assert!(abbrev_text.contains("\"start_date\": \"2026-08-22\""));

    let help_abbrev = run_cli(&["comparison_windows", "--h"], None);
    assert_eq!(help_abbrev.status.code(), Some(0));

    let help_explicit_abbrev = run_cli(&["comparison_windows", "--he=nope"], None);
    assert_eq!(help_explicit_abbrev.status.code(), Some(2));
    assert!(
        String::from_utf8(help_explicit_abbrev.stderr)
            .unwrap()
            .contains("ignored explicit argument")
    );

    let ambiguous = run_cli(&["compare_requests", "--d", "5"], None);
    assert_eq!(ambiguous.status.code(), Some(2));
    assert!(
        String::from_utf8(ambiguous.stderr)
            .unwrap()
            .contains("ambiguous option: --d could match --days, --dimensions")
    );

    let early_dims = run_cli(
        &[
            "compare_search_rows",
            "--dim",
            "bogus",
            "--input",
            "/does/not/exist.json",
        ],
        None,
    );
    assert_eq!(early_dims.status.code(), Some(1));
    assert!(
        String::from_utf8(early_dims.stderr)
            .unwrap()
            .contains("unknown Search Console dimension: bogus")
    );
}

#[test]
fn response_shaping_refuses_unexpected_shapes() {
    assert_eq!(
        sitemaps_endpoint(),
        "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aduguid.com.au/sitemaps"
    );
    let shape = "unexpected response shape";
    assert!(extract_rows(&json("[]")).unwrap_err().contains(shape));
    assert!(extract_rows(&json("{}")).unwrap().is_empty());
    assert!(
        extract_rows(&json(r#"{"rows": [1]}"#))
            .unwrap_err()
            .contains("malformed analytics rows")
    );
    let url = "https://duguid.com.au/";
    assert!(
        format_inspect_response(url, &json("[]"))
            .unwrap_err()
            .contains(shape)
    );
    assert_eq!(
        format_inspect_response(url, &json("{}"))
            .unwrap()
            .get("inspection_result"),
        Some(&json("{}"))
    );
    assert!(
        format_sitemaps_response(&json("[]"))
            .unwrap_err()
            .contains(shape)
    );
    assert_eq!(
        format_sitemaps_response(&json("{}"))
            .unwrap()
            .get("sitemaps"),
        Some(&json("[]"))
    );
}

#[test]
fn cli_parses_flags_positionals_and_json_inputs_as_argparse_does() {
    let rows = r#""current": [], "previous": []"#;
    let text_dimensions = format!(r#"{{"dimensions": "page", {rows}}}"#);
    let no_dimensions = format!("{{{rows}}}");
    let cases: &[(&[&str], Option<&str>, i32, &str)] = &[
        (
            &["comparison_windows", "--end-date"],
            None,
            2,
            "argument --end-date: expected one argument",
        ),
        (&["comparison_windows", "-h"], None, 0, ""),
        (
            &["comparison_windows", "--bogus"],
            None,
            2,
            "unrecognized arguments: --bogus",
        ),
        (
            &["comparison_windows", "-x"],
            None,
            2,
            "unrecognized arguments: -x",
        ),
        (
            &["comparison_windows", "--end-date", "2026-08-28", "extra"],
            None,
            2,
            "unrecognized arguments: extra",
        ),
        (
            &["comparison_windows", "--end-date", "2026-13-01"],
            None,
            1,
            "",
        ),
        (
            &[
                "build_search_request",
                "--start-date",
                "2026-08-01",
                "--end-date",
                "2026-08-28",
                "--dimensions=page",
            ],
            None,
            0,
            "",
        ),
        (
            &[
                "build_search_request",
                "--start-date",
                "2026-08-01",
                "--end-date",
                "2026-08-28",
            ],
            None,
            2,
            "the following arguments are required: --dimensions",
        ),
        (
            &["validate_site_url", "--", "https://duguid.com.au/"],
            None,
            0,
            "",
        ),
        (
            &[
                "validate_site_url",
                "https://duguid.com.au/",
                "https://duguid.com.au/a/",
            ],
            None,
            2,
            "unrecognized arguments: https://duguid.com.au/a/",
        ),
        (
            &["compare_search_rows"],
            Some("[]"),
            1,
            "input must be a JSON object",
        ),
        (
            &["compare_search_rows"],
            Some(text_dimensions.as_str()),
            1,
            "dimensions must be a list of strings",
        ),
        (
            &["compare_search_rows"],
            Some(r#"{"dimensions": ["page"], "previous": []}"#),
            1,
            "missing required JSON field: current",
        ),
        (
            &["compare_search_rows"],
            Some(r#"{"dimensions": ["page"], "current": {}, "previous": []}"#),
            1,
            "current must be a list",
        ),
        (
            &["compare_search_rows", "--dimensions", "page"],
            Some(no_dimensions.as_str()),
            0,
            "",
        ),
        (
            &["compare_search_rows"],
            Some(no_dimensions.as_str()),
            2,
            "dimensions are required via --dimensions or input JSON",
        ),
        (
            &["compare_requests", "--end-date", "2026-08-28"],
            None,
            0,
            "",
        ),
        (
            &[
                "compare_requests",
                "--end-date",
                "2026-08-28",
                "--days",
                "0",
            ],
            None,
            1,
            "",
        ),
        (
            &["compare_response", "--end-date", "2026-08-28"],
            Some(r#"{"previous": {}}"#),
            1,
            "missing required JSON field: current",
        ),
        (
            &["compare_response", "--end-date", "2026-08-28"],
            Some(r#"{"current": {}}"#),
            1,
            "missing required JSON field: previous",
        ),
        (
            &["compare_response", "--end-date", "2026-08-28"],
            Some(r#"{"current": [], "previous": {}}"#),
            1,
            "unexpected response shape",
        ),
    ];
    for (args, stdin_data, code, message) in cases {
        let output = run_cli(args, *stdin_data);
        assert_eq!(output.status.code(), Some(*code), "{args:?}");
        let stderr = String::from_utf8(output.stderr).unwrap();
        assert!(stderr.contains(message), "{args:?}: {stderr}");
    }
}

#[test]
fn cli_reads_negative_number_tokens_as_values_as_argparse_does() {
    let dimensions = [
        "build_search_request",
        "--start-date",
        "2026-08-01",
        "--end-date",
        "2026-08-28",
        "--dimensions",
    ];
    let days = ["comparison_windows", "--end-date", "2026-08-28", "--days"];
    // argparse reads a token matching `-\.?\d` as a value, not an option.
    let cases: &[(&[&str], &str, i32, &str)] = &[
        (
            &dimensions,
            "-1.5",
            1,
            "unknown Search Console dimension: -1.5",
        ),
        (
            &days,
            "-1.5",
            2,
            "argument --days: invalid int value: '-1.5'",
        ),
        (&days, "-.5", 2, "argument --days: invalid int value: '-.5'"),
        (&days, "-1x", 2, "argument --days: invalid int value: '-1x'"),
        (&days, "-.", 2, "argument --days: expected one argument"),
        // `\d` and `int()` take any Unicode decimal digit: U+0661 is Arabic-Indic one.
        (&days, "-\u{661}", 1, "days must be an integer from 1 to 90"),
        (
            &dimensions,
            "-\u{661}",
            1,
            "unknown Search Console dimension: -\u{661}",
        ),
    ];
    for (prefix, last, code, message) in cases {
        let args = [*prefix, &[*last]].concat();
        let output = run_cli(&args, None);
        assert_eq!(output.status.code(), Some(*code), "{args:?}");
        let stderr = String::from_utf8(output.stderr).unwrap();
        assert!(stderr.contains(message), "{args:?}: {stderr}");
    }
}

struct MockHttp {
    forms: RefCell<VecDeque<Result<HttpResponse, String>>>,
    posts: RefCell<VecDeque<Result<HttpResponse, String>>>,
    gets: RefCell<VecDeque<Result<HttpResponse, String>>>,
    seen: RefCell<Vec<String>>,
}

impl MockHttp {
    fn new() -> Self {
        Self {
            forms: RefCell::new(VecDeque::new()),
            posts: RefCell::new(VecDeque::new()),
            gets: RefCell::new(VecDeque::new()),
            seen: RefCell::new(Vec::new()),
        }
    }
}

impl HttpTransport for MockHttp {
    fn post_form(&self, url: &str, _form: &[(&str, &str)]) -> Result<HttpResponse, String> {
        self.seen.borrow_mut().push(format!("FORM {url}"));
        self.forms.borrow_mut().pop_front().unwrap()
    }

    fn post_json(&self, url: &str, bearer: &str, _body: &Value) -> Result<HttpResponse, String> {
        self.seen
            .borrow_mut()
            .push(format!("POST {url} [{bearer}]"));
        self.posts.borrow_mut().pop_front().unwrap()
    }

    fn get(&self, url: &str, bearer: &str) -> Result<HttpResponse, String> {
        self.seen.borrow_mut().push(format!("GET {url} [{bearer}]"));
        self.gets.borrow_mut().pop_front().unwrap()
    }
}

struct MockBrowser {
    reply: RefCell<Option<String>>,
    opened: RefCell<Vec<String>>,
}

impl BrowserOpener for MockBrowser {
    fn open(&self, url: &str) -> Result<(), String> {
        self.opened.borrow_mut().push(url.to_owned());
        let parsed = url::Url::parse(url).map_err(|e| e.to_string())?;
        let pairs: std::collections::HashMap<String, String> =
            parsed.query_pairs().into_owned().collect();
        let redirect = pairs.get("redirect_uri").unwrap().clone();
        let state = pairs.get("state").unwrap().clone();
        let reply_q = self.reply.borrow().clone();
        std::thread::spawn(move || {
            let target = url::Url::parse(&redirect).unwrap();
            let addr = format!("127.0.0.1:{}", target.port().unwrap());
            let mut stream = std::net::TcpStream::connect(addr).unwrap();
            let req_path = match reply_q {
                Some(q) => q.replace("{state}", &state),
                None => format!("/?code=fab-auth-code&state={state}"),
            };
            let req = format!("GET {req_path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
            let _ = std::io::Write::write_all(&mut stream, req.as_bytes());
        });
        Ok(())
    }
}

fn seeded_store() -> MemoryCredentialStore {
    let store = MemoryCredentialStore::new();
    let cred = json!({
        "token": "fab-access",
        "refresh_token": "fab-refresh",
        "client_id": "fab-client",
        "client_secret": "fab-secret",
        "token_uri": "https://oauth2.googleapis.com/token",
        "scopes": [SCOPE],
        "expiry": "2099-01-01T00:00:00Z"
    });
    store
        .set(KEYRING_SERVICE, KEYRING_ACCOUNT, &cred.to_string())
        .unwrap();
    store
}

#[test]
fn cli_runtime_commands_work_with_injected_boundaries() {
    use site_tools::search_console as sc;

    let temp = tempfile::tempdir().unwrap();
    let secrets = temp.path().join("client.json");
    std::fs::write(
        &secrets,
        r#"{"installed":{"client_id":"fab-id","client_secret":"fab-sec","auth_uri":"https://accounts.google.com/o/oauth2/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
    )
    .unwrap();
    let store = MemoryCredentialStore::new();
    let http = MockHttp::new();
    http.forms.borrow_mut().push_back(Ok(HttpResponse {
        status: 200,
        body: json!({
            "access_token": "fab-access-1",
            "refresh_token": "fab-refresh-1",
            "token_type": "Bearer",
            "scope": SCOPE,
            "expires_in": 3600
        })
        .to_string(),
    }));
    http.posts.borrow_mut().push_back(Ok(HttpResponse {
        status: 200,
        body:
            r#"{"rows":[{"keys":["https://duguid.com.au/","levy"],"clicks":5,"impressions":50}]}"#
                .into(),
    }));
    http.posts.borrow_mut().push_back(Ok(HttpResponse {
        status: 200,
        body:
            r#"{"rows":[{"keys":["https://duguid.com.au/","levy"],"clicks":2,"impressions":20}]}"#
                .into(),
    }));
    http.posts.borrow_mut().push_back(Ok(HttpResponse {
        status: 200,
        body: r#"{"inspectionResult":{"indexStatusResult":{"verdict":"PASS"}}}"#.into(),
    }));
    http.gets.borrow_mut().push_back(Ok(HttpResponse {
        status: 200,
        body: r#"{"sitemap":[{"path":"https://duguid.com.au/sitemap.xml"}]}"#.into(),
    }));
    let browser = MockBrowser {
        reply: RefCell::new(None),
        opened: RefCell::new(Vec::new()),
    };
    let deps = sc::cli::RuntimeDeps {
        store: &store,
        http: &http,
        browser: &browser,
        timeout: Duration::from_secs(5),
        now: auth::now_epoch_secs,
    };

    assert_eq!(
        sc::cli::run_with(
            &s(&["auth", "--client-secrets", secrets.to_str().unwrap()]),
            &deps
        )
        .unwrap(),
        0
    );
    assert!(
        store
            .get(KEYRING_SERVICE, KEYRING_ACCOUNT)
            .unwrap()
            .is_some()
    );
    assert_eq!(
        sc::cli::run_with(
            &s(&["compare_search_performance", "--end-date", "2026-08-28"]),
            &deps
        )
        .unwrap(),
        0
    );
    assert_eq!(
        sc::cli::run_with(
            &s(&["inspect_url", "https://duguid.com.au/tools/coal-lsl-levy/"]),
            &deps
        )
        .unwrap(),
        0
    );
    assert_eq!(sc::cli::run_with(&s(&["list_sitemaps"]), &deps).unwrap(), 0);
    assert_eq!(sc::cli::run_with(&s(&["logout"]), &deps).unwrap(), 0);
    assert_eq!(sc::cli::run_with(&s(&["logout"]), &deps).unwrap(), 0);
    assert!(
        store
            .get(KEYRING_SERVICE, KEYRING_ACCOUNT)
            .unwrap()
            .is_none()
    );
}

#[test]
fn cli_validation_blocks_before_credentials_or_http_and_defaults_fail_safely() {
    use site_tools::search_console as sc;

    let store = seeded_store();
    let http = MockHttp::new();
    let browser = MockBrowser {
        reply: RefCell::new(None),
        opened: RefCell::new(Vec::new()),
    };
    let deps = sc::cli::RuntimeDeps {
        store: &store,
        http: &http,
        browser: &browser,
        timeout: Duration::from_secs(2),
        now: auth::now_epoch_secs,
    };
    assert!(
        sc::cli::run_with(
            &s(&[
                "compare_search_performance",
                "--end-date",
                "2026-08-28",
                "--dimensions",
                "searchAppearance"
            ]),
            &deps
        )
        .is_err()
    );
    assert!(sc::cli::run_with(&s(&["inspect_url", "http://duguid.com.au/"]), &deps).is_err());
    assert!(http.seen.borrow().is_empty());
    assert!(browser.opened.borrow().is_empty());
    assert_eq!(sc::cli::run_with(&s(&["auth"]), &deps).unwrap(), 2);

    // Public entry points reject non-HTTPS / invalid params before contacting Windows Vault or network.
    assert!(
        compare_search_performance_with(
            Date::new(2026, 8, 28).unwrap(),
            0,
            &[String::from("page")],
            10,
            &store,
            &http
        )
        .is_err()
    );
    assert!(inspect_url_with("http://duguid.com.au/", &store, &http).is_err());
    assert!(list_sitemaps_with(&MemoryCredentialStore::new(), &http).is_err());
    assert!(auth::now_epoch_secs() >= 0);
}

#[test]
fn subprocess_stdio_mcp_handles_handshake_notifications_and_tool_errors() {
    let input = concat!(
        "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\"}}\n",
        "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n",
        "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}\n",
        "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/list\"}\n",
        "{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"tools/call\",\"params\":{\"name\":\"inspect_url\",\"arguments\":{\"url\":\"http://duguid.com.au/\"}}}\n",
    );
    let output = run_cli(&[], Some(input));
    assert_eq!(output.status.code(), Some(0));
    assert!(
        output.stderr.is_empty(),
        "unexpected stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let lines: Vec<Value> = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(lines.len(), 4);
    assert_eq!(lines[0]["id"], json!(1));
    assert_eq!(
        lines[0]["result"]["serverInfo"]["name"],
        json!("duguid-search-console")
    );
    assert_eq!(lines[1]["id"], json!(2));
    assert_eq!(lines[1]["result"], json!({}));
    assert_eq!(lines[2]["id"], json!(3));
    assert_eq!(lines[2]["result"]["tools"].as_array().unwrap().len(), 3);
    assert_eq!(lines[3]["id"], json!(4));
    assert_eq!(lines[3]["result"]["isError"], json!(true));
}

#[test]
fn json_to_serde_handles_scalars_large_ints_and_collections() {
    use num_bigint::BigInt;

    assert_eq!(json_to_serde(&Json::Null).unwrap(), json!(null));
    assert_eq!(json_to_serde(&Json::Bool(true)).unwrap(), json!(true));
    assert_eq!(
        json_to_serde(&Json::Int(BigInt::from(-7))).unwrap(),
        json!(-7)
    );
    assert_eq!(
        json_to_serde(&Json::Int(BigInt::from(u64::MAX))).unwrap(),
        json!(u64::MAX)
    );
    assert!(json_to_serde(&Json::Int(BigInt::from(1u128 << 100))).is_err());
    assert_eq!(json_to_serde(&Json::Float(1.5)).unwrap(), json!(1.5));
    assert!(json_to_serde(&Json::Float(f64::NAN)).is_err());
    let nested = Json::Object(vec![(
        "items".into(),
        Json::Array(vec![Json::Str("ok".into())]),
    )]);
    assert_eq!(json_to_serde(&nested).unwrap(), json!({"items": ["ok"]}));
}

fn parity_eval(cases: &str) -> String {
    let Json::Array(cases) = pyjson::loads(cases).unwrap() else {
        panic!("cases must be a list");
    };
    let strings = |value: &Json| -> Vec<String> {
        let Json::Array(items) = value else {
            panic!("expected string list");
        };
        items
            .iter()
            .map(|v| v.as_str().unwrap().to_owned())
            .collect()
    };
    let int = |value: &Json| -> i64 {
        let Json::Int(n) = value else {
            panic!("expected int");
        };
        i64::try_from(n).unwrap()
    };
    let rows = |value: &Json| -> Vec<Json> {
        let Json::Array(items) = value else {
            panic!("expected row list");
        };
        items.clone()
    };
    let results = cases
        .iter()
        .map(|case| {
            let Json::Array(case) = case else {
                panic!("case must be [name, args]");
            };
            let (name, Json::Array(args)) = (case[0].as_str().unwrap(), &case[1]) else {
                panic!("case args must be a list");
            };
            let outcome = match name {
                "comparison_windows" => comparison_windows(
                    Date::fromisoformat(args[0].as_str().unwrap()).unwrap(),
                    int(&args[1]),
                ),
                "build_search_request" => build_search_request(
                    Date::fromisoformat(args[0].as_str().unwrap()).unwrap(),
                    Date::fromisoformat(args[1].as_str().unwrap()).unwrap(),
                    &strings(&args[2]),
                    int(&args[3]),
                ),
                _ => compare_search_rows(&rows(&args[0]), &rows(&args[1]), &strings(&args[2]))
                    .map(Json::Array),
            };
            let (key, value) = match outcome {
                Ok(value) => ("ok", value),
                Err(error) => ("error", Json::Str(error)),
            };
            Json::Object(vec![(key.into(), value)])
        })
        .collect();
    pyjson::dumps(
        &Json::Array(results),
        Dump {
            indent: Some(2),
            sort_keys: true,
            ..Dump::default()
        },
    )
}

#[test]
fn golden_parity_vectors_captured_from_core_py_match_byte_for_byte() {
    let cases1 = r#"[
        ["comparison_windows", ["2026-08-28", 28]],
        ["comparison_windows", ["2026-03-01", 1]],
        ["comparison_windows", ["2024-03-01", 90]],
        ["comparison_windows", ["2026-08-28", 0]],
        ["comparison_windows", ["2026-08-28", 91]],
        ["comparison_windows", ["2026-08-28", -5]],
        ["comparison_windows", ["0001-01-05", 3]],
        ["comparison_windows", ["9999-12-31", 90]],
        ["build_search_request", ["2026-08-01", "2026-08-28", ["page", "query"], 1000]],
        ["build_search_request", ["2026-08-28", "2026-08-28", ["date"], 1]],
        ["build_search_request", ["2026-01-01", "2026-03-31", ["country", "device"], 25]],
        ["build_search_request", ["2026-01-01", "2026-04-01", ["page"], 10]],
        ["build_search_request", ["2026-08-29", "2026-08-28", ["page"], 10]],
        ["build_search_request", ["2026-08-01", "2026-08-28", ["page"], 0]],
        ["build_search_request", ["2026-08-01", "2026-08-28", ["page"], 1001]],
        ["build_search_request", ["2026-08-01", "2026-08-28", [], 10]],
        ["build_search_request", ["2026-08-01", "2026-08-28", ["searchAppearance"], 10]],
        ["build_search_request", ["2026-08-01", "2026-08-28", ["page", "page"], 10]],
        ["build_search_request", ["2026-08-01", "2026-08-28", ["page", "bogus", "page"], 10]],
        ["build_search_request", ["2026-08-29", "2026-08-28", ["bogus"], 0]]
    ]"#;
    let golden1 = r#"[
  {
    "ok": {
      "current": {
        "end_date": "2026-08-28",
        "start_date": "2026-08-01"
      },
      "previous": {
        "end_date": "2026-07-31",
        "start_date": "2026-07-04"
      }
    }
  },
  {
    "ok": {
      "current": {
        "end_date": "2026-03-01",
        "start_date": "2026-03-01"
      },
      "previous": {
        "end_date": "2026-02-28",
        "start_date": "2026-02-28"
      }
    }
  },
  {
    "ok": {
      "current": {
        "end_date": "2024-03-01",
        "start_date": "2023-12-03"
      },
      "previous": {
        "end_date": "2023-12-02",
        "start_date": "2023-09-04"
      }
    }
  },
  {
    "error": "days must be an integer from 1 to 90"
  },
  {
    "error": "days must be an integer from 1 to 90"
  },
  {
    "error": "days must be an integer from 1 to 90"
  },
  {
    "error": "OverflowError: date value out of range"
  },
  {
    "ok": {
      "current": {
        "end_date": "9999-12-31",
        "start_date": "9999-10-03"
      },
      "previous": {
        "end_date": "9999-10-02",
        "start_date": "9999-07-05"
      }
    }
  },
  {
    "ok": {
      "dimensions": [
        "page",
        "query"
      ],
      "endDate": "2026-08-28",
      "rowLimit": 1000,
      "startDate": "2026-08-01"
    }
  },
  {
    "ok": {
      "dimensions": [
        "date"
      ],
      "endDate": "2026-08-28",
      "rowLimit": 1,
      "startDate": "2026-08-28"
    }
  },
  {
    "ok": {
      "dimensions": [
        "country",
        "device"
      ],
      "endDate": "2026-03-31",
      "rowLimit": 25,
      "startDate": "2026-01-01"
    }
  },
  {
    "error": "Search Console requests cannot exceed 90 days"
  },
  {
    "error": "end_date must not be before start_date"
  },
  {
    "error": "row_limit must be an integer from 1 to 1,000"
  },
  {
    "error": "row_limit must be an integer from 1 to 1,000"
  },
  {
    "error": "at least one Search Console dimension is required"
  },
  {
    "error": "unknown Search Console dimension: searchAppearance"
  },
  {
    "error": "Search Console dimensions must be unique"
  },
  {
    "error": "unknown Search Console dimension: bogus"
  },
  {
    "error": "end_date must not be before start_date"
  }
]"#;
    assert_eq!(parity_eval(cases1), golden1);

    let userinfo = ["user", ":", "pw"].concat();
    let url_cases: Vec<(String, bool, String)> = vec![
        (
            String::from("https://duguid.com.au/"),
            true,
            String::from("https://duguid.com.au/"),
        ),
        (
            String::from("https://www.duguid.com.au/tools/coal-lsl-levy/"),
            true,
            String::from("https://www.duguid.com.au/tools/coal-lsl-levy/"),
        ),
        (
            String::from("https://duguid.com.au:443/a?b=c"),
            true,
            String::from("https://duguid.com.au:443/a?b=c"),
        ),
        (
            String::from("https://DUGUID.com.au/"),
            true,
            String::from("https://DUGUID.com.au/"),
        ),
        (
            String::from("https://duguid.com.au"),
            true,
            String::from("https://duguid.com.au"),
        ),
        (
            String::from(""),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("http://duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("HTTPS://duguid.com.au/"),
            true,
            String::from("HTTPS://duguid.com.au/"),
        ),
        (
            String::from("https://example.com/duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au.example.com/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://sub.duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au./"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://user@duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://@duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            format!("https://{userinfo}@duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au:8443/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au:bad/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au:99999/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au/#section"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au/#"),
            true,
            String::from("https://duguid.com.au/#"),
        ),
        (
            String::from("https://[bad"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://[::1]/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("//duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("duguid.com.au"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from(" https://duguid.com.au/"),
            true,
            String::from(" https://duguid.com.au/"),
        ),
        (
            String::from("https://duguid.com.au/ "),
            true,
            String::from("https://duguid.com.au/ "),
        ),
        (
            String::from("\thttps://duguid.com.au/"),
            true,
            String::from("\thttps://duguid.com.au/"),
        ),
        (
            String::from("https://duguid.com.au/\n"),
            true,
            String::from("https://duguid.com.au/\n"),
        ),
        (
            String::from("https://dug\tuid.com.au/"),
            true,
            String::from("https://dug\tuid.com.au/"),
        ),
        (
            String::from("https://dug\ruid.com.au/"),
            true,
            String::from("https://dug\ruid.com.au/"),
        ),
        (
            String::from("\u{0}https://duguid.com.au/"),
            true,
            String::from("\u{0}https://duguid.com.au/"),
        ),
        (
            String::from("https://duguid.com.au/\u{1f}"),
            true,
            String::from("https://duguid.com.au/\u{1f}"),
        ),
        (
            String::from("https://duguid.com.au\u{200b}/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid%2Ecom%2Eau/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au%2F/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au\\@example.com/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au#@example.com/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au?@example.com/"),
            true,
            String::from("https://duguid.com.au?@example.com/"),
        ),
        (
            String::from("https://duguid.com.au/?q=@"),
            true,
            String::from("https://duguid.com.au/?q=@"),
        ),
        (
            String::from("https://duguid.com.au@duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://:@duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au\u{3002}/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au\u{ff03}/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au\u{ff20}example.com/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://\u{ff44}uguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://WwW.DuGuId.CoM.Au/"),
            true,
            String::from("https://WwW.DuGuId.CoM.Au/"),
        ),
        (
            String::from("https://xn--duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https:duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https:///duguid.com.au/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://[::1]:443/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://[duguid.com.au]/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au]/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au:+443/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au:0443/"),
            true,
            String::from("https://duguid.com.au:0443/"),
        ),
        (
            String::from("https://duguid.com.au:00000000000000000000443/"),
            true,
            String::from("https://duguid.com.au:00000000000000000000443/"),
        ),
        (
            String::from("https://duguid.com.au:443:443/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au: 443/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au:-1/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au:\u{ff14}\u{ff14}\u{ff13}/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
        (
            String::from("https://duguid.com.au:0/"),
            false,
            String::from("inspection target must be an HTTPS URL on duguid.com.au"),
        ),
    ];
    for (url, ok, expected) in url_cases {
        let actual = validate_site_url(&url);
        if ok {
            assert_eq!(actual.unwrap(), expected, "expected OK for {url:?}");
        } else {
            assert_eq!(actual.unwrap_err(), expected, "expected ERR for {url:?}");
        }
    }

    let cases3 = r#"[
        ["compare_search_rows", [
            [{"keys": ["/a", "levy"], "clicks": 4, "impressions": 100},
             {"keys": ["/b", "tax"], "clicks": 1, "impressions": 10},
             {"keys": ["/c", "gst"], "clicks": 0, "impressions": 7}],
            [{"keys": ["/a", "levy"], "clicks": 2, "impressions": 40},
             {"keys": ["/d", "fbt"], "clicks": 3, "impressions": 70},
             {"keys": ["/c", "gst"], "clicks": 0, "impressions": 7}],
            ["page", "query"]]],
        ["compare_search_rows", [
            [{"keys": ["/a"], "clicks": 1.5, "impressions": 2.25},
             {"keys": ["/b"], "impressions": 3},
             {"keys": ["/c"], "clicks": 1, "impressions": 1000000000000000000000000000000}],
            [{"keys": ["/a"], "clicks": 1, "impressions": 0.75},
             {"keys": ["/c"], "clicks": 1, "impressions": -1}],
            ["page"]]],
        ["compare_search_rows", [
            [{"keys": ["/a"], "impressions": 5}, {"keys": ["/b"], "impressions": -5},
             {"keys": ["/c"], "impressions": 5.0}, {"keys": ["/d"], "impressions": Infinity}],
            [],
            ["page"]]],
        ["compare_search_rows", [[], [], ["page"]]],
        ["compare_search_rows", [[{"keys": ["/a"], "impressions": 1e308}],
            [{"keys": ["/a"], "impressions": -1e308}], ["page"]]],
        ["compare_search_rows", [[{"keys": ["/a"], "impressions": 1e400}],
            [{"keys": ["/a"], "impressions": 1.0}], ["page"]]],
        ["compare_search_rows", [[{"keys": ["/a"], "impressions": 1e999}],
            [], ["page"]]],
        ["compare_search_rows", [
            [{"keys": ["/a"], "impressions": 10000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000}],
            [{"keys": ["/a"], "impressions": 1.0}], ["page"]]],
        ["compare_search_rows", [[{"keys": ["/a"], "clicks": true}], [], ["page"]]],
        ["compare_search_rows", [[{"keys": ["/a"], "clicks": "3"}], [], ["page"]]],
        ["compare_search_rows", [[{"keys": ["/a"], "clicks": null}], [], ["page"]]],
        ["compare_search_rows", [[{"keys": ["/a", "x"]}], [], ["page"]]],
        ["compare_search_rows", [[{"keys": "/a"}], [], ["page"]]],
        ["compare_search_rows", [[{"clicks": 1}], [], ["page"]]],
        ["compare_search_rows", [[{"keys": [1]}], [], ["page"]]],
        ["compare_search_rows", [[{"keys": ["/a"]}, {"keys": ["/a"]}], [], ["page"]]],
        ["compare_search_rows", [[], [{"keys": ["/a"]}, {"keys": ["/a"]}], ["page"]]],
        ["compare_search_rows", [[], [], []]],
        ["compare_search_rows", [[], [], ["page", "page"]]],
        ["compare_search_rows", [[], [], ["bogus"]]]
    ]"#;
    let golden3 = r#"[
  {
    "ok": [
      {
        "current": {
          "clicks": 0,
          "impressions": 0
        },
        "delta": {
          "clicks": -3,
          "impressions": -70
        },
        "page": "/d",
        "previous": {
          "clicks": 3,
          "impressions": 70
        },
        "query": "fbt"
      },
      {
        "current": {
          "clicks": 4,
          "impressions": 100
        },
        "delta": {
          "clicks": 2,
          "impressions": 60
        },
        "page": "/a",
        "previous": {
          "clicks": 2,
          "impressions": 40
        },
        "query": "levy"
      },
      {
        "current": {
          "clicks": 1,
          "impressions": 10
        },
        "delta": {
          "clicks": 1,
          "impressions": 10
        },
        "page": "/b",
        "previous": {
          "clicks": 0,
          "impressions": 0
        },
        "query": "tax"
      },
      {
        "current": {
          "clicks": 0,
          "impressions": 7
        },
        "delta": {
          "clicks": 0,
          "impressions": 0
        },
        "page": "/c",
        "previous": {
          "clicks": 0,
          "impressions": 7
        },
        "query": "gst"
      }
    ]
  },
  {
    "ok": [
      {
        "current": {
          "clicks": 1,
          "impressions": 1000000000000000000000000000000
        },
        "delta": {
          "clicks": 0,
          "impressions": 1000000000000000000000000000001
        },
        "page": "/c",
        "previous": {
          "clicks": 1,
          "impressions": -1
        }
      },
      {
        "current": {
          "clicks": 0,
          "impressions": 3
        },
        "delta": {
          "clicks": 0,
          "impressions": 3
        },
        "page": "/b",
        "previous": {
          "clicks": 0,
          "impressions": 0
        }
      },
      {
        "current": {
          "clicks": 1.5,
          "impressions": 2.25
        },
        "delta": {
          "clicks": 0.5,
          "impressions": 1.5
        },
        "page": "/a",
        "previous": {
          "clicks": 1,
          "impressions": 0.75
        }
      }
    ]
  },
  {
    "ok": [
      {
        "current": {
          "clicks": 0,
          "impressions": Infinity
        },
        "delta": {
          "clicks": 0,
          "impressions": Infinity
        },
        "page": "/d",
        "previous": {
          "clicks": 0,
          "impressions": 0
        }
      },
      {
        "current": {
          "clicks": 0,
          "impressions": 5
        },
        "delta": {
          "clicks": 0,
          "impressions": 5
        },
        "page": "/a",
        "previous": {
          "clicks": 0,
          "impressions": 0
        }
      },
      {
        "current": {
          "clicks": 0,
          "impressions": -5
        },
        "delta": {
          "clicks": 0,
          "impressions": -5
        },
        "page": "/b",
        "previous": {
          "clicks": 0,
          "impressions": 0
        }
      },
      {
        "current": {
          "clicks": 0,
          "impressions": 5.0
        },
        "delta": {
          "clicks": 0,
          "impressions": 5.0
        },
        "page": "/c",
        "previous": {
          "clicks": 0,
          "impressions": 0
        }
      }
    ]
  },
  {
    "ok": []
  },
  {
    "ok": [
      {
        "current": {
          "clicks": 0,
          "impressions": 1e+308
        },
        "delta": {
          "clicks": 0,
          "impressions": Infinity
        },
        "page": "/a",
        "previous": {
          "clicks": 0,
          "impressions": -1e+308
        }
      }
    ]
  },
  {
    "ok": [
      {
        "current": {
          "clicks": 0,
          "impressions": Infinity
        },
        "delta": {
          "clicks": 0,
          "impressions": Infinity
        },
        "page": "/a",
        "previous": {
          "clicks": 0,
          "impressions": 1.0
        }
      }
    ]
  },
  {
    "ok": [
      {
        "current": {
          "clicks": 0,
          "impressions": Infinity
        },
        "delta": {
          "clicks": 0,
          "impressions": Infinity
        },
        "page": "/a",
        "previous": {
          "clicks": 0,
          "impressions": 0
        }
      }
    ]
  },
  {
    "error": "OverflowError: int too large to convert to float"
  },
  {
    "error": "Search Console row clicks must be numeric"
  },
  {
    "error": "Search Console row clicks must be numeric"
  },
  {
    "error": "Search Console row clicks must be numeric"
  },
  {
    "error": "Search Console row keys must match the dimensions"
  },
  {
    "error": "Search Console row keys must match the dimensions"
  },
  {
    "error": "Search Console row keys must match the dimensions"
  },
  {
    "error": "Search Console dimension keys must be strings"
  },
  {
    "error": "Search Console rows must have unique dimension keys"
  },
  {
    "error": "Search Console rows must have unique dimension keys"
  },
  {
    "error": "at least one Search Console dimension is required"
  },
  {
    "error": "Search Console dimensions must be unique"
  },
  {
    "error": "unknown Search Console dimension: bogus"
  }
]"#;
    assert_eq!(parity_eval(cases3), golden3);
}

struct AuthFakeHttp {
    responses: RefCell<VecDeque<Result<HttpResponse, String>>>,
    calls: RefCell<Vec<(String, String)>>,
}

impl AuthFakeHttp {
    fn with(items: Vec<Result<HttpResponse, String>>) -> Self {
        Self {
            responses: RefCell::new(items.into()),
            calls: RefCell::new(Vec::new()),
        }
    }
}

impl HttpTransport for AuthFakeHttp {
    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<HttpResponse, String> {
        let keys: Vec<&str> = form.iter().map(|(k, _)| *k).collect();
        self.calls
            .borrow_mut()
            .push(("POST_FORM".into(), format!("{url}:{}", keys.join(","))));
        self.responses.borrow_mut().pop_front().unwrap()
    }

    fn post_json(&self, url: &str, bearer: &str, _body: &Value) -> Result<HttpResponse, String> {
        self.calls
            .borrow_mut()
            .push(("POST_JSON".into(), format!("{url}|{bearer}")));
        self.responses.borrow_mut().pop_front().unwrap()
    }

    fn get(&self, url: &str, bearer: &str) -> Result<HttpResponse, String> {
        self.calls
            .borrow_mut()
            .push(("GET".into(), format!("{url}|{bearer}")));
        self.responses.borrow_mut().pop_front().unwrap()
    }
}

fn fixed_now() -> i64 {
    1_700_000_000
}

fn spawn_test_http_server() -> (std::net::SocketAddr, std::thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        for _ in 0..5 {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let mut n = 0;
            while !buf[..n].windows(4).any(|w| w == b"\r\n\r\n") {
                match stream.read(&mut buf[n..]) {
                    Ok(read) if read > 0 => n += read,
                    _ => break,
                }
            }
            let req = String::from_utf8_lossy(&buf[..n]);
            let resp: &[u8] = if req.starts_with("POST /token ") {
                b"HTTP/1.1 200 OK\r\nContent-Length: 13\r\nConnection: close\r\n\r\n{\"ok\":\"form\"}"
            } else if req.starts_with("POST /json ") && req.contains("Bearer sec-tok") {
                b"HTTP/1.1 200 OK\r\nContent-Length: 13\r\nConnection: close\r\n\r\n{\"ok\":\"json\"}"
            } else if req.starts_with("GET /redir ") {
                b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1/other\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            } else if req.starts_with("GET /badutf8 ") {
                b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n\xff\xff\xff\xff"
            } else {
                b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 4\r\nConnection: close\r\n\r\nauth"
            };
            let _ = stream.write_all(resp);
            // Drain unread request bytes before closing: on Windows a close with unread
            // input sends a reset, which the client can see before the response.
            let _ = stream.shutdown(std::net::Shutdown::Write);
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            while stream.read(&mut buf).is_ok_and(|n| n > 0) {}
        }
    });
    (addr, server)
}

#[test]
fn ureq_transport_handles_http_statuses_and_bad_utf8() {
    let (addr, server) = spawn_test_http_server();
    let client = UreqTransport::new(Duration::from_secs(5));
    let form_resp = client
        .post_form(&format!("http://{addr}/token"), &[("k", "v")])
        .unwrap();
    assert_eq!(
        (form_resp.status, form_resp.body.as_str()),
        (200, "{\"ok\":\"form\"}")
    );
    let json_resp = client
        .post_json(&format!("http://{addr}/json"), "sec-tok", &json!({"a": 1}))
        .unwrap();
    assert_eq!(json_resp.status, 200);
    assert_eq!(
        client
            .get(&format!("http://{addr}/redir"), "sec-tok")
            .unwrap()
            .status,
        302
    );
    assert_eq!(
        client
            .get(&format!("http://{addr}/deny"), "sec-tok")
            .unwrap()
            .status,
        401
    );
    assert!(
        client
            .get(&format!("http://{addr}/badutf8"), "sec-tok")
            .is_err()
    );
    server.join().unwrap();
}

#[test]
fn ureq_transport_maps_connection_and_timeout_errors_without_leaking_tokens() {
    let client = UreqTransport::new(Duration::from_secs(5));
    let dead = TcpListener::bind("127.0.0.1:0").unwrap();
    let dead_addr = dead.local_addr().unwrap();
    drop(dead);
    assert!(
        client
            .post_form(&format!("http://{dead_addr}/"), &[("k", "v")])
            .is_err()
    );
    assert!(
        client
            .post_json(&format!("http://{dead_addr}/"), "sec-tok", &json!({}))
            .is_err()
    );
    let err = client
        .get(&format!("http://{dead_addr}/"), "super-secret-token")
        .unwrap_err();
    assert!(!err.contains("super-secret-token") && err.contains("HTTP"));
    assert!(UreqTransport::map_err(&ureq::Error::TooManyRedirects).contains("redirects"));
    assert!(
        UreqTransport::map_err(&ureq::Error::Timeout(ureq::Timeout::Global)).contains("timed out")
    );
}

#[test]
fn browser_command_and_runner_handle_errors_without_launching_a_browser() {
    let cmd = browser_command("https://accounts.google.com/o/oauth2/auth?a=1&b=2");
    let prog = cmd.get_program().to_string_lossy().to_ascii_lowercase();
    assert!(
        prog.contains("powershell") || prog.contains("xdg-open"),
        "{prog}"
    );
    let bad = Command::new("/definitely/missing/browser-binary-for-test");
    assert!(run_browser_command(bad).is_err());

    #[cfg(unix)]
    {
        assert!(run_browser_command(Command::new("true")).is_ok());
        assert!(run_browser_command(Command::new("false")).is_err());
    }
    #[cfg(windows)]
    {
        let mut ok_cmd = Command::new("cmd");
        ok_cmd.args(["/C", "exit 0"]);
        assert!(run_browser_command(ok_cmd).is_ok());
        let mut err_cmd = Command::new("cmd");
        err_cmd.args(["/C", "exit 1"]);
        assert!(run_browser_command(err_cmd).is_err());
    }
}

#[test]
fn client_secrets_and_google_urls_reject_non_https_and_non_google_hosts() {
    for bad_url in [
        "http://accounts.google.com/o/oauth2/auth",
        "https://evil.example/o/oauth2/auth",
        "https://user@accounts.google.com/o/oauth2/auth",
        "https://accounts.google.com:8443/o/oauth2/auth",
        "https://accounts.google.com/o/oauth2/auth#frag",
        "not-a-url",
    ] {
        assert!(
            validate_google_https_url(bad_url, &ALLOWED_AUTH_HOSTS, "auth_uri").is_err(),
            "{bad_url}"
        );
    }

    let dir = tempfile::tempdir().unwrap();
    assert!(load_client_secrets(&dir.path().join("missing.json")).is_err());
    for bad_json in [
        "{",
        "{}",
        r#"{"web":{"client_id":"a","client_secret":"b","auth_uri":"https://accounts.google.com/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
        r#"{"installed":{"client_id":"","client_secret":"b","auth_uri":"https://accounts.google.com/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
        r#"{"installed":{"client_id":"a","client_secret":"b","auth_uri":"http://accounts.google.com/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
    ] {
        assert!(parse_client_secrets_str(bad_json).is_err(), "{bad_json}");
    }
}

#[test]
fn oauth_callback_rejects_denial_state_mismatch_replay_and_timeout() {
    let mut guard = CallbackGuard::new("expected-state".into());
    assert!(
        guard
            .validate_and_consume(
                &url::Url::parse("http://127.0.0.1/?error=access_denied").unwrap()
            )
            .unwrap_err()
            .contains("access_denied")
    );
    assert!(
        guard
            .validate_and_consume(
                &url::Url::parse("http://127.0.0.1/?code=abc&state=expected-state").unwrap()
            )
            .unwrap_err()
            .contains("consumed")
    );
    let mut bad_state = CallbackGuard::new("s1".into());
    assert!(
        bad_state
            .validate_and_consume(&url::Url::parse("http://127.0.0.1/?code=abc&state=s2").unwrap())
            .unwrap_err()
            .contains("mismatch")
    );
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    assert!(
        wait_for_oauth_callback(&listener, "s", Duration::from_millis(25))
            .unwrap_err()
            .contains("Timed out")
    );
}

#[test]
fn oauth_callback_ignores_unrelated_requests_before_valid_code() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let sender = std::thread::spawn(move || {
        for (request, status) in [
            ("GET /favicon.ico HTTP/1.1", "404"),
            ("GET /other?code=unused&state=good-state HTTP/1.1", "404"),
            ("POST /?code=unused&state=good-state HTTP/1.1", "405"),
            ("GARBAGE", "400"),
            ("GET :999999/ HTTP/1.1", "400"),
        ] {
            let mut stream = TcpStream::connect(addr).unwrap();
            write!(stream, "{request}\r\n\r\n").unwrap();
            let mut reply = String::new();
            let _ = stream.read_to_string(&mut reply);
            assert!(reply.starts_with(&format!("HTTP/1.1 {status}")), "{reply}");
        }
        let mut s2 = TcpStream::connect(addr).unwrap();
        s2.write_all(
            b"GET /?code=auth-code-123&state=good-state HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        )
        .unwrap();
        let mut reply = String::new();
        let _ = s2.read_to_string(&mut reply);
        assert!(reply.contains("200 OK"), "{reply}");
    });
    assert_eq!(
        wait_for_oauth_callback(&listener, "good-state", Duration::from_secs(2)).unwrap(),
        "auth-code-123"
    );
    sender.join().unwrap();
}

#[test]
fn oauth_callback_joins_a_request_line_split_across_writes() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let sender = std::thread::spawn(move || {
        let mut s = TcpStream::connect(addr).unwrap();
        s.write_all(b"GET /?code=split-code&st").unwrap();
        s.flush().unwrap();
        std::thread::sleep(Duration::from_millis(150));
        s.write_all(b"ate=good-state HTTP/1.1\r\n\r\n").unwrap();
        let mut reply = String::new();
        let _ = s.read_to_string(&mut reply);
        assert!(reply.contains("200 OK"), "{reply}");
    });
    assert_eq!(
        wait_for_oauth_callback(&listener, "good-state", Duration::from_secs(5)).unwrap(),
        "split-code"
    );
    sender.join().unwrap();
}

#[test]
fn oauth_callback_deadline_bounds_an_accepted_idle_connection() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let sender = std::thread::spawn(move || {
        let mut s = TcpStream::connect(addr).unwrap();
        std::thread::sleep(Duration::from_millis(400));
        let _ = s.write_all(b"GET /?code=late&state=good-state HTTP/1.1\r\n\r\n");
    });
    let err =
        wait_for_oauth_callback(&listener, "good-state", Duration::from_millis(100)).unwrap_err();
    assert!(err.contains("Timed out"), "{err}");
    sender.join().unwrap();
}

#[test]
fn oauth_callback_never_returns_a_code_after_the_deadline() {
    // Each request is queued before the wait starts and held open past the deadline.
    for (request, budget) in [
        // A valid code and state with no line end.
        (
            b"GET /?code=early&state=good-state".to_vec(),
            Duration::from_millis(100),
        ),
        // A full buffer with no line end.
        (vec![b'A'; 8192], Duration::from_millis(100)),
        // A complete request that is only read once the deadline has passed.
        (
            b"GET /?code=late&state=good-state HTTP/1.1\r\n\r\n".to_vec(),
            Duration::ZERO,
        ),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut held = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        held.write_all(&request).unwrap();
        let err = wait_for_oauth_callback(&listener, "good-state", budget).unwrap_err();
        assert!(err.contains("Timed out"), "{err}");
        drop(held);
    }
}

#[test]
fn oauth_callback_survives_empty_preconnect_and_late_request_bytes() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let sender = std::thread::spawn(move || {
        drop(TcpStream::connect(addr).unwrap());
        let mut late = TcpStream::connect(addr).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        late.write_all(b"GET /?code=late-code&state=good-state HTTP/1.1\r\n\r\n")
            .unwrap();
        let mut reply = String::new();
        let _ = late.read_to_string(&mut reply);
        assert!(reply.contains("200 OK"), "{reply}");
    });
    assert_eq!(
        wait_for_oauth_callback(&listener, "good-state", Duration::from_secs(5)).unwrap(),
        "late-code"
    );
    sender.join().unwrap();
}

struct TestCallbackBrowser;

impl BrowserOpener for TestCallbackBrowser {
    fn open(&self, url: &str) -> Result<(), String> {
        let parsed = url::Url::parse(url).unwrap();
        let params: std::collections::HashMap<String, String> =
            parsed.query_pairs().into_owned().collect();
        let redirect = url::Url::parse(params.get("redirect_uri").unwrap()).unwrap();
        let state = params.get("state").unwrap().clone();
        let addr = format!("127.0.0.1:{}", redirect.port().unwrap());
        let req = format!("GET /?code=fab-code&state={state} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        std::thread::spawn(move || {
            let mut stream = TcpStream::connect(addr).unwrap();
            stream.write_all(req.as_bytes()).unwrap();
        });
        Ok(())
    }
}

fn setup_auth_fixture() -> (
    tempfile::TempDir,
    std::path::PathBuf,
    MemoryCredentialStore,
    String,
) {
    let dir = tempfile::tempdir().unwrap();
    let secrets_path = dir.path().join("client.json");
    std::fs::write(
        &secrets_path,
        r#"{"installed":{"client_id":"cid","client_secret":"fab-sec","auth_uri":"https://accounts.google.com/o/oauth2/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
    )
    .unwrap();
    let store = MemoryCredentialStore::new();
    let existing = r#"{"token":"old-tok","refresh_token":"old-ref","token_uri":"https://oauth2.googleapis.com/token","client_id":"cid","client_secret":"fab-sec","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"expiry":"2099-01-01T00:00:00Z"}"#.to_owned();
    store
        .set(KEYRING_SERVICE, KEYRING_ACCOUNT, &existing)
        .unwrap();
    (dir, secrets_path, store, existing)
}

#[test]
fn authenticate_preserves_existing_credentials_on_scope_escalation_or_missing_refresh() {
    let (_dir, secrets_path, store, existing) = setup_auth_fixture();
    let escalated_body = format!(
        r#"{{"access_token":"new-tok","refresh_token":"new-ref","expires_in":3600,"token_type":"Bearer","scope":"{SCOPE} https://www.googleapis.com/auth/webmasters"}}"#
    );
    let no_refresh_body = format!(
        r#"{{"access_token":"new-tok","expires_in":3600,"token_type":"Bearer","scope":"{SCOPE}"}}"#
    );
    for (body, needle) in [
        (escalated_body, "exact requested read-only scope"),
        (no_refresh_body, "refresh_token"),
    ] {
        let http = AuthFakeHttp::with(vec![Ok(HttpResponse { status: 200, body })]);
        let err = authenticate_with(
            &secrets_path,
            &store,
            &http,
            &TestCallbackBrowser,
            Duration::from_secs(2),
            fixed_now(),
        )
        .unwrap_err();
        assert!(err.contains(needle), "{err}");
        assert_eq!(
            store.get(KEYRING_SERVICE, KEYRING_ACCOUNT).unwrap(),
            Some(existing.clone())
        );
    }
}

#[test]
fn authenticate_stores_valid_grant_and_logout_deletes_it() {
    let (_dir, secrets_path, store, _existing) = setup_auth_fixture();
    let good_http = AuthFakeHttp::with(vec![Ok(HttpResponse {
        status: 200,
        body: format!(
            r#"{{"access_token":"fresh-tok","refresh_token":"fresh-ref","expires_in":3600,"token_type":"Bearer","scope":"{SCOPE}"}}"#
        ),
    })]);
    let msg = authenticate_with(
        &secrets_path,
        &store,
        &good_http,
        &TestCallbackBrowser,
        Duration::from_secs(2),
        fixed_now(),
    )
    .unwrap();
    assert!(msg.contains("stored in Windows Credential Manager"));
    assert_eq!(good_http.calls.borrow().len(), 1);
    let loaded = load_credentials(&store).unwrap();
    assert_eq!(
        (loaded.token.as_deref(), loaded.refresh_token.as_str()),
        (Some("fresh-tok"), "fresh-ref")
    );
    assert!(logout_with(&store).unwrap().contains("removed"));
    assert!(logout_with(&store).unwrap().contains("No Search Console"));
}

#[test]
fn authorized_client_refreshes_on_expiry_and_on_401_without_leaking_secrets() {
    let store = MemoryCredentialStore::new();
    let expired = format!(
        r#"{{"token":"stale-tok","refresh_token":"fab-refresh-secret","token_uri":"{TOKEN_ENDPOINT}","client_id":"cid","client_secret":"fab-client-secret","scopes":["{SCOPE}"],"expiry":"2020-01-01T00:00:00Z"}}"#
    );
    store
        .set(KEYRING_SERVICE, KEYRING_ACCOUNT, &expired)
        .unwrap();
    let http = AuthFakeHttp::with(vec![
        Ok(HttpResponse {
            status: 200,
            body: format!(
                r#"{{"access_token":"refreshed-tok-1","expires_in":3600,"token_type":"Bearer","scope":"{SCOPE}"}}"#
            ),
        }),
        Ok(HttpResponse {
            status: 401,
            body: "{\"error\":{\"code\":401}}".into(),
        }),
        Ok(HttpResponse {
            status: 200,
            body: r#"{"access_token":"refreshed-tok-2","refresh_token":"rotated-refresh","expires_in":3600,"token_type":"Bearer"}"#.into(),
        }),
        Ok(HttpResponse {
            status: 200,
            body: r#"{"sitemap":[]}"#.into(),
        }),
        Ok(HttpResponse {
            status: 403,
            body: "sensitive-leak-marker fab-client-secret".into(),
        }),
    ]);
    let client = AuthorizedClient {
        store: &store,
        http: &http,
        now: fixed_now,
    };
    let parsed = client
        .request_json(
            "https://www.googleapis.com/webmasters/v3/sites/x/sitemaps",
            Some(&json!({})),
        )
        .unwrap();
    assert_eq!(parsed.get("sitemap"), Some(&Json::Array(vec![])));
    let saved = load_credentials(&store).unwrap();
    assert_eq!(
        (saved.token.as_deref(), saved.refresh_token.as_str()),
        (Some("refreshed-tok-2"), "rotated-refresh")
    );
    let err = client
        .request_json(
            "https://www.googleapis.com/webmasters/v3/sites/x/sitemaps",
            None,
        )
        .unwrap_err();
    assert_eq!(err, "Search Console API request failed with HTTP 403");
    assert!(!err.contains("sensitive-leak-marker") && !err.contains("refreshed-tok-2"));
}

#[test]
fn client_secrets_and_stored_credentials_reject_all_malformed_variants() {
    let dir = tempfile::tempdir().unwrap();
    let bad_utf8 = dir.path().join("bad-utf8.json");
    std::fs::write(&bad_utf8, [0xffu8, 0xfe]).unwrap();
    assert!(load_client_secrets(&bad_utf8).is_err());

    for bad_secret in [
        r#"{"installed":{"client_id":"a","auth_uri":"https://accounts.google.com/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
        r#"{"installed":{"client_id":"a","client_secret":"b","token_uri":"https://oauth2.googleapis.com/token"}}"#,
        r#"{"installed":{"client_id":"a","client_secret":"b","auth_uri":"https://accounts.google.com/auth"}}"#,
    ] {
        assert!(
            parse_client_secrets_str(bad_secret).is_err(),
            "{bad_secret}"
        );
    }

    let valid_min = StoredCredentials {
        token: None,
        refresh_token: "fab-ref".into(),
        token_uri: TOKEN_ENDPOINT.into(),
        client_id: "cid".into(),
        client_secret: "fab-sec".into(),
        scopes: vec![SCOPE.into()],
        expiry: None,
    };
    assert!(valid_min.needs_refresh(fixed_now()));
    let roundtrip = parse_stored_credentials(&valid_min.to_json_string().unwrap()).unwrap();
    assert_eq!((roundtrip.token, roundtrip.expiry), (None, None));

    for bad_cred in [
        r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"universe_domain":"evil"}"#,
        r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"token_uri":"http://oauth2.googleapis.com/token"}"#,
        r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"expiry":"bad-date"}"#,
        r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"expiry":123}"#,
        r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"token":123}"#,
        r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":[123]}"#,
        r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":123}"#,
    ] {
        assert!(parse_stored_credentials(bad_cred).is_err(), "{bad_cred}");
    }
    let str_scope = format!(
        r#"{{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":"{SCOPE}"}}"#
    );
    assert_eq!(
        parse_stored_credentials(&str_scope).unwrap().scopes,
        vec![SCOPE]
    );
}

#[test]
fn callback_listener_and_guard_reject_malformed_http_and_request_floods() {
    let mut g = CallbackGuard::new("expected-state".into());
    for q in [
        "http://127.0.0.1/?code=a&extra=1",
        "http://127.0.0.1/?code=a&state=short",
        "http://127.0.0.1/?state=expected-state",
    ] {
        let mut single = CallbackGuard::new("expected-state".into());
        assert!(
            single
                .validate_and_consume(&url::Url::parse(q).unwrap())
                .is_err(),
            "{q}"
        );
    }
    assert!(
        g.validate_and_consume(
            &url::Url::parse("http://127.0.0.1/?state=expected-state&code=ok").unwrap()
        )
        .is_ok()
    );

    for req in [b"".as_slice(), b"GET /?state=wrong HTTP/1.1\r\n\r\n"] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let raw = req.to_vec();
        let t = std::thread::spawn(move || {
            let mut stream = TcpStream::connect(addr).unwrap();
            let _ = stream.write_all(&raw);
            let _ = stream.shutdown(std::net::Shutdown::Write);
            let mut sink = [0u8; 256];
            let _ = stream.read(&mut sink);
        });
        assert!(wait_for_oauth_callback(&listener, "s", Duration::from_secs(2)).is_err());
        t.join().unwrap();
    }
}

#[test]
fn callback_flood_is_rejected() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let t = std::thread::spawn(move || {
        for _ in 0..MAX_CALLBACK_REQUESTS {
            let mut stream = TcpStream::connect(addr).unwrap();
            let _ = stream.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
            let _ = stream.read(&mut [0u8; 128]);
        }
    });
    let err = wait_for_oauth_callback(&listener, "s", Duration::from_secs(2)).unwrap_err();
    assert!(err.contains("too many unrelated"));
    t.join().unwrap();
}

#[test]
fn token_response_and_api_shape_errors_are_rejected() {
    self_test_auth().unwrap();
    for (status, body, req_scope) in [
        (400, "{}", true),
        (200, "[]", true),
        (200, r#"{"scope":"x"}"#, true),
        (200, r#"{"access_token":"t","token_type":"MAC"}"#, true),
        (200, r#"{"access_token":"t","token_type":"Bearer"}"#, true),
    ] {
        let resp = HttpResponse {
            status,
            body: body.into(),
        };
        assert!(parse_token_response(&resp, false, req_scope, 0, "tx").is_err());
    }

    let http = AuthFakeHttp::with(vec![Ok(HttpResponse {
        status: 200,
        body: "{bad".into(),
    })]);
    let store = MemoryCredentialStore::new();
    let valid = format!(
        r#"{{"token":"ok","refresh_token":"r","token_uri":"{TOKEN_ENDPOINT}","client_id":"cid","client_secret":"fab","scopes":["{SCOPE}"],"expiry":"2099-01-01T00:00:00Z"}}"#
    );
    store.set(KEYRING_SERVICE, KEYRING_ACCOUNT, &valid).unwrap();
    let client = AuthorizedClient {
        store: &store,
        http: &http,
        now: fixed_now,
    };
    assert!(
        client
            .request_json("https://www.googleapis.com/x", None)
            .unwrap_err()
            .contains("unexpected response shape")
    );
}

fn mcp_test_store() -> MemoryCredentialStore {
    let store = MemoryCredentialStore::new();
    let cred = json!({
        "token": "fab-access",
        "refresh_token": "fab-refresh",
        "client_id": "fab-client",
        "client_secret": "fab-secret",
        "token_uri": TOKEN_ENDPOINT,
        "scopes": [SCOPE],
        "expiry": "2099-01-01T00:00:00Z"
    });
    store
        .set(KEYRING_SERVICE, KEYRING_ACCOUNT, &cred.to_string())
        .unwrap();
    store
}

#[test]
fn mcp_rejects_null_ids_and_oversized_frames_and_labels_untrusted_data() {
    let store = MemoryCredentialStore::new();
    let http = AuthFakeHttp::with(vec![]);
    let bad = handle_line(
        r#"{"jsonrpc":"2.0","id":null,"method":"ping"}"#,
        &store,
        &http,
    )
    .unwrap();
    assert_eq!(bad["error"]["code"], -32600);
    let mut out = Vec::new();
    let mut input = Cursor::new(vec![b'a'; (1 << 20) + 1]);
    assert!(
        serve_with(&mut input, &mut out, &store, &http)
            .unwrap_err()
            .contains("1 MiB")
    );
    assert!(out.is_empty());
    let result = format_tool_result(Ok(Json::Object(vec![(
        "query".into(),
        Json::Str("external text".into()),
    )])));
    assert!(
        result["content"][0]["text"]
            .as_str()
            .unwrap()
            .starts_with("Untrusted Search Console data")
    );
    assert_eq!(result["structuredContent"]["query"], "external text");
}

#[test]
fn mcp_framing_and_error_codes_cover_invalid_lines_and_io() {
    let store = MemoryCredentialStore::new();
    let http = AuthFakeHttp::with(vec![]);
    let input = "\n   \n{bad\n[]\n{\"jsonrpc\":\"1.0\",\"id\":1,\"method\":\"ping\"}\n{\"jsonrpc\":\"2.0\",\"id\":true,\"method\":\"ping\"}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"unknown\"}\n{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2020-01-01\"}}\n";
    let mut out = Vec::new();
    serve_with(&mut Cursor::new(input), &mut out, &store, &http).unwrap();
    let lines: Vec<Value> = String::from_utf8(out)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(lines.len(), 6);
    assert_eq!(lines[0]["error"]["code"], json!(-32700));
    assert_eq!(lines[1]["error"]["code"], json!(-32600));
    assert_eq!(lines[2]["error"]["code"], json!(-32600));
    assert_eq!(lines[3]["error"]["code"], json!(-32600));
    assert_eq!(lines[4]["error"]["code"], json!(-32601));
    assert_eq!(
        lines[5]["result"]["protocolVersion"],
        json!(DEFAULT_PROTOCOL_VERSION)
    );
}

#[test]
fn mcp_param_and_tool_validation_rejects_malformed_and_extra_args() {
    let store = mcp_test_store();
    let http = AuthFakeHttp::with(vec![]);
    for req in [
        r#"{"jsonrpc":"2.0","id":1,"method":"ping","params":123}"#,
        r#"{"jsonrpc":"2.0","id":2,"method":"tools/call"}"#,
        r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{}}"#,
        r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"ping","arguments":[]}}"#,
        r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"bogus"}}"#,
    ] {
        let resp = handle_line(req, &store, &http).unwrap();
        assert_eq!(resp["error"]["code"], json!(-32602), "{req}");
    }
    for req in [
        r#"{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","property":"sc-domain:other.invalid"}}}"#,
        r#"{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{}}}"#,
        r#"{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","days":"bad"}}}"#,
        r#"{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","days":1.5}}}"#,
        r#"{"jsonrpc":"2.0","id":14,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","days":18446744073709551615}}}"#,
        r#"{"jsonrpc":"2.0","id":15,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","dimensions":"page"}}}"#,
        r#"{"jsonrpc":"2.0","id":16,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","dimensions":[1]}}}"#,
        r#"{"jsonrpc":"2.0","id":17,"method":"tools/call","params":{"name":"inspect_url","arguments":{}}}"#,
        r#"{"jsonrpc":"2.0","id":18,"method":"tools/call","params":{"name":"inspect_url","arguments":{"url":"https://duguid.com.au/","extra":true}}}"#,
        r#"{"jsonrpc":"2.0","id":19,"method":"tools/call","params":{"name":"list_sitemaps","arguments":{"property":"sc-domain:other.invalid"}}}"#,
    ] {
        let resp = handle_line(req, &store, &http).unwrap();
        assert_eq!(resp["result"]["isError"], json!(true), "{req}");
    }
    assert!(http.calls.borrow().is_empty());
}

#[test]
fn mcp_io_errors_cli_read_error_and_self_test_paths_are_handled() {
    struct FailRead;
    impl Read for FailRead {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::Error::other("read boom"))
        }
    }
    struct FailWrite;
    impl Write for FailWrite {
        fn write(&mut self, _: &[u8]) -> io::Result<usize> {
            Err(io::Error::other("write boom"))
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    let store = MemoryCredentialStore::new();
    let http = AuthFakeHttp::with(vec![]);
    let err = serve_with(
        &mut io::BufReader::new(FailRead),
        &mut Vec::new(),
        &store,
        &http,
    )
    .unwrap_err();
    assert!(err.contains("MCP stdin"));
    let werr = serve_with(
        &mut Cursor::new(r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#),
        &mut FailWrite,
        &store,
        &http,
    )
    .unwrap_err();
    assert!(werr.contains("MCP stdout"));
    assert!(FailWrite.flush().is_ok());
    assert!(read_json_from_reader(&mut FailRead).is_err());
    assert_eq!(
        format_tool_result(Ok(Json::Float(f64::NAN)))["isError"],
        json!(true)
    );
    assert_eq!(
        format_tool_result(Err("boom".into()))["isError"],
        json!(true)
    );
    self_test_mcp().unwrap();
}
