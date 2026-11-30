// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Edges of the shared helpers: an unprintable integer inside a dict, `<plaintext>`, a
//! missing folder, a trailing blank line in an llms entry, a merge without `git`, a home
//! preview list holding a bare string and a flag given twice.
use num_bigint::BigInt;
use site_tools::htmlparser::{self, Event};
use site_tools::pyjson::Json;
use site_tools::site_contracts as contracts;
use site_tools::{node, passages, pyargs, pyformat};
use std::process::Command;

#[test]
fn a_dict_holding_an_integer_too_long_to_print_cannot_be_printed() {
    let huge = Json::Int(BigInt::from(10).pow(4300));
    let dict = Json::Object(vec![("k".into(), huge)]);
    let error = pyformat::format("{!r}", &[dict], &[]).unwrap_err();
    assert!(error.contains("Exceeds the limit (4300 digits)"), "{error}");
}

#[test]
fn plaintext_turns_the_rest_of_the_document_into_text() {
    let events: Vec<Event> = htmlparser::parse("<plaintext><b>bold</b>", true)
        .into_iter()
        .map(|p| p.event)
        .collect();
    assert_eq!(
        events,
        [
            Event::StartTag("plaintext".into(), vec![]),
            Event::Data("<b>bold</b>".into()),
        ]
    );
}

#[test]
fn reading_a_missing_folder_reports_scandir() {
    let site = tempfile::tempdir().unwrap();
    let missing = site.path().join("absent");
    let error = node::read_dir(&missing).unwrap_err();
    assert!(error.starts_with("ENOENT: "), "{error}");
    assert!(error.contains("scandir"), "{error}");
}

#[test]
fn a_trailing_blank_line_does_not_change_an_entrys_passages() {
    let entry = "# Title\n\nSource: https://example.com/\n\n> A description.\n\nA lead paragraph.";
    let with_blank = format!("{entry}\n\n");
    assert_eq!(
        passages::page_failures("/p/", &with_blank),
        passages::page_failures("/p/", entry)
    );
}

#[test]
fn a_merge_without_git_names_git() {
    let dir = tempfile::tempdir().unwrap();
    let paths: Vec<String> = ["base", "current", "incoming"]
        .iter()
        .map(|name| {
            let path = dir.path().join(name);
            std::fs::write(&path, format!("{name}\n")).unwrap();
            path.to_string_lossy().into_owned()
        })
        .collect();
    let output = Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .arg("merge_driver")
        .args(&paths)
        .env("PATH", "")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.contains("merge_driver: git: "), "{stderr}");
}

#[test]
fn a_home_preview_item_that_is_not_an_object_is_not_listed() {
    let routes = |items: &str| {
        let site = tempfile::tempdir().unwrap();
        std::fs::write(
            site.path().join("index.html"),
            format!(
                r#"<script type="application/ld+json">{{"@id": "https://duguid.com.au/#home-preview", "itemListElement": {items}}}</script>"#
            ),
        )
        .unwrap();
        contracts::check_task_routes(site.path()).unwrap()
    };
    assert_eq!(routes(r#"["Calculate a Coal LSL levy"]"#), routes("[]"));
}

#[test]
fn a_flag_given_twice_is_returned_once() {
    const PARSER: pyargs::Parser = pyargs::Parser {
        prog: "site-tools check_links",
        usage: "usage: site-tools check_links [--offline]
",
        help: "",
        flags: &["--offline"],
        exclusive: &[],
        required: false,
    };
    let args = ["--offline".to_owned(), "--off".to_owned()];
    match PARSER.parse(&args) {
        pyargs::Parsed::Flags(flags) => assert_eq!(flags, ["--offline"]),
        pyargs::Parsed::Exit(code) => panic!("exit {code}"),
    }
}
