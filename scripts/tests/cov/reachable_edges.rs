// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Inputs that reach the quieter branches: release records whose engine pins or
//! documented entry have the wrong type, a release listing out of version order, the
//! preview server's folded header, undecodable escape and trailing-separator root, a
//! question file without a list, a report path taken by a folder, an ordinal technical
//! label and a light home block that sets one ink token.
use crate::common::http::{connect, request, start};
use site_tools::ato_sources::{QUESTIONS, answers_to_recheck, save_results};
use site_tools::check_design;
use site_tools::pyjson::{self, Json};
use site_tools::release_record::{FOUND, Live, LiveError, check_record, live_versions};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;

fn json(text: &str) -> Json {
    pyjson::loads(text).unwrap()
}

/// A site holding one documented page, and the error `check_record` returns for `record`.
fn record_error(record: &str) -> String {
    let site = tempfile::tempdir().unwrap();
    std::fs::write(site.path().join("p.html"), "<main><p>x</p></main>").unwrap();
    check_record(site.path(), &json(record)).unwrap_err()
}

const PUBLISHED: &str =
    r#""version": "1.0.0", "release_url": "https://github.com/o/r/releases/tag/v1.0.0""#;

#[test]
fn engine_pins_that_are_not_a_mapping_cannot_be_combined() {
    let current = format!(
        r#"{{"components": {{"x": {{"repository": "https://github.com/o/r",
            "published": {{{PUBLISHED}}}, "documented": {{"page": "p.html"}},
            "pinned_engines": ["e"]}}}}, "evaluations": {{}}}}"#
    );
    let documented = format!(
        r#"{{"components": {{"x": {{"repository": "https://github.com/o/r",
            "published": {{{PUBLISHED}}},
            "documented": {{"page": "p.html", "version": "0.9.0", "pinned_engines": ["e"]}},
            "pinned_engines": {{"e": "1"}}}}}}, "evaluations": {{}}}}"#
    );
    for record in [current, documented] {
        assert_eq!(
            record_error(&record),
            "TypeError: unsupported operand type(s) for |"
        );
    }
}

#[test]
fn a_recorded_lag_with_a_documented_number_is_a_type_error() {
    let record = format!(
        r#"{{"components": {{"x": {{"repository": "https://github.com/o/r",
            "published": {{{PUBLISHED}, "registry_url": "https://registry.example/x",
                "registry_lag": {{"version": "0.9.0", "sentence": "s"}}}},
            "documented": 5}}}}, "evaluations": {{}}}}"#
    );
    assert_eq!(
        record_error(&record),
        "TypeError: argument of type 'int' is not iterable"
    );
}

struct Releases(Json);

impl Live for Releases {
    fn json(&mut self, _: &str) -> Result<Json, LiveError> {
        Ok(self.0.clone())
    }

    fn bytes(&mut self, _: &str) -> Result<Vec<u8>, LiveError> {
        Err(LiveError::Http(500))
    }
}

#[test]
fn the_newest_release_is_chosen_by_version_number_not_listing_order() {
    let component = json(
        r#"{"repository": "https://github.com/o/r",
            "published": {"version": "1.2.0",
                "release_url": "https://github.com/o/r/releases/tag/v1.2.0"}}"#,
    );
    let mut live = Releases(json(
        r#"[{"tag_name": "v1.2.0"}, {"tag_name": "v1.10.0"}, {"tag_name": "v1.3.0"}]"#,
    ));
    let probes: HashMap<String, (&str, String)> = live_versions(&mut live, &component)
        .unwrap()
        .into_iter()
        .map(|p| (p.source, (p.state, p.detail)))
        .collect();
    assert_eq!(probes["github"], (FOUND, "1.10.0".to_owned()));
}

/// Everything the server writes for one raw request before it closes the connection.
fn exchange(port: u16, raw: &str) -> String {
    let mut connection = connect(port);
    connection.get_mut().write_all(raw.as_bytes()).unwrap();
    let mut reply = String::new();
    connection.read_to_string(&mut reply).unwrap();
    reply
}

fn served_site() -> tempfile::TempDir {
    let site = tempfile::tempdir().unwrap();
    std::fs::write(site.path().join("page.txt"), "plain body").unwrap();
    site
}

#[test]
fn a_folded_line_before_any_header_is_ignored() {
    let site = served_site();
    let port = start(site.path());
    let reply = exchange(
        port,
        "GET /page.txt HTTP/1.1\r\n folded\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
    );
    assert!(reply.starts_with("HTTP/1.1 200 "), "{reply}");
    assert!(reply.ends_with("plain body"), "{reply}");
}

#[test]
fn an_escape_that_is_not_utf_8_is_read_as_a_replacement_character() {
    let site = served_site();
    std::fs::write(site.path().join("\u{fffd}.txt"), "replaced").unwrap();
    let port = start(site.path());
    let response = request(&mut connect(port), "GET", "/%ff.txt", &[]);
    assert_eq!(response.status, 200);
    assert_eq!(response.body, b"replaced");
}

#[test]
fn a_root_given_with_a_trailing_separator_serves_the_same_files() {
    let site = served_site();
    let port = start(&site.path().join(""));
    let response = request(&mut connect(port), "GET", "/page.txt", &[]);
    assert_eq!(response.status, 200);
    assert_eq!(response.body, b"plain body");
}

#[test]
fn a_question_file_without_a_question_list_is_refused() {
    let data = serde_json::json!({"questions": {"q1": {"fact": true}}});
    assert_eq!(
        answers_to_recheck(&data, &HashMap::new()),
        Err(format!("{QUESTIONS}: questions is not a list"))
    );
}

#[test]
fn a_report_path_taken_by_a_folder_stops_before_the_baseline_moves() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("reports");
    let report = out.join("ato-sources-check-2026-10-05.md");
    std::fs::create_dir_all(&report).unwrap();
    let kept = dir.path().join("baseline").join("page.txt");
    std::fs::create_dir_all(kept.parent().unwrap()).unwrap();
    std::fs::write(&kept, "old text").unwrap();
    let error = save_results(
        &out,
        &dir.path().join("baseline"),
        "2026-10-05",
        &["# report".into()],
        &[(kept.clone(), "new text".into())],
    )
    .unwrap_err();
    assert!(
        error.ends_with(&format!(", open '{}'", report.display())),
        "{error}"
    );
    assert_eq!(std::fs::read_to_string(&kept).unwrap(), "old text");
}

#[test]
fn only_ordinal_technical_labels_are_decorative() {
    let site = tempfile::tempdir().unwrap();
    std::fs::write(
        site.path().join("index.html"),
        "<main><p class=\"technical-label\">Tools</p>\
         <p class=\"technical-label\">01 / Intro</p></main>",
    )
    .unwrap();
    let ordinals: Vec<String> = check_design::check_homepage_refinement(site.path())
        .unwrap()
        .into_iter()
        .filter(|failure| failure.contains("decorative ordinal"))
        .collect();
    assert_eq!(
        ordinals,
        ["index.html: decorative ordinal technical label: 01 / Intro"]
    );
}

#[test]
fn a_light_home_block_may_set_one_ink_token() {
    let tokens =
        std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/tokens.css"))
            .unwrap();
    let with = |soft: &str| {
        check_design::check_light_tokens(&format!(
            "{tokens}\n:root[data-theme=\"light\"] .page-home {{ --colour-ink-soft: {soft}; }}\n"
        ))
    };
    assert!(with("#262626").is_empty(), "{:?}", with("#262626"));
    assert_eq!(
        with("#c8c8c8"),
        ["--colour-ink-soft contrast on canvas must be at least 4.5:1"]
    );
}
