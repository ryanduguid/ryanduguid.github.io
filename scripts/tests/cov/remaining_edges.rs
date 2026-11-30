// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The last reachable branches Rust 1.100's coverage counts on their own: a vocabulary
//! type whose parent is unknown, a package named twice, a seal off the pixel grid, a
//! page outside the link checker's root, a failed copy or launch, a missing `bundle`
//! and llms.txt outputs that cannot be written.
use crate::common;
use site_tools::check_links::{Checker, Clock, NetError, Opened, Opener};
use site_tools::check_site::{Host, System};
use site_tools::{agent_files, favicon_render, llms_full, pyjson, rates_json, schema_vocab};
use std::path::Path;
use std::process::Command;

fn write(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

fn args(values: &[&str]) -> Vec<String> {
    values.iter().map(|v| (*v).to_owned()).collect()
}

#[test]
fn a_type_whose_parent_is_not_a_known_type_is_outside_a_property_domain() {
    let vocabulary = schema_vocab::Vocabulary::parse(
        br#"{"@graph": [
            {"@id": "schema:Thing", "@type": "rdfs:Class"},
            {"@id": "schema:Odd", "@type": "rdfs:Class", "rdfs:subClassOf": {"@id": "schema:Gone"}},
            {"@id": "schema:name", "@type": "rdf:Property",
             "schema:domainIncludes": {"@id": "schema:Thing"}}
        ]}"#,
    )
    .unwrap();
    let mut failures = Vec::new();
    vocabulary.check_block(
        &pyjson::loads(r#"{"@type": "Odd", "name": "x"}"#).unwrap(),
        "page.html",
        &mut failures,
    );
    assert_eq!(
        failures,
        vec!["page.html: JSON-LD property name on Odd is outside its schema.org domain (Thing)"]
    );
}

#[test]
fn a_package_named_twice_in_one_command_is_listed_once() {
    let found = agent_files::installs("pip install foo foo\n", true).unwrap();
    assert_eq!(found.len(), 1, "{found:?}");
}

#[test]
fn a_seal_off_the_pixel_grid_has_no_icon() {
    let seal = favicon_render::Seal {
        grid: 3.into(),
        rects: vec![favicon_render::Rect {
            x: 1.into(),
            y: 0.into(),
            width: 1.into(),
            height: 1.into(),
            fill: vec![0, 0, 0],
        }],
    };
    let error = favicon_render::ico_bytes(&seal, &[16]).unwrap_err();
    assert_eq!(
        error.to_string(),
        "favicon x=1 does not land on a whole pixel at 16px"
    );
}

struct Offline;

impl Opener for Offline {
    fn open(&mut self, url: &str, _: &[(&str, String)]) -> Result<Opened, NetError> {
        panic!("an offline check opened {url}");
    }
}

impl Clock for Offline {
    fn sleep(&mut self, _: f64) {}
    fn now(&mut self) -> f64 {
        0.0
    }
}

#[test]
fn a_page_outside_the_checked_root_is_named_by_its_full_path() {
    let root = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    let page = elsewhere.path().join("page.html");
    std::fs::write(&page, "<a href=\"\">x</a>").unwrap();
    let (mut opener, mut clock) = (Offline, Offline);
    let mut out = |_: &str| {};
    let mut checker = Checker::new(root.path().to_path_buf(), &mut opener, &mut clock, &mut out);
    let failures = checker.check_file(&page, true).unwrap();
    assert_eq!(
        failures,
        vec![format!(
            "{}: 1 empty href/src attribute(s)",
            page.to_string_lossy()
        )]
    );
}

#[test]
fn a_missing_rendered_site_and_a_missing_program_are_reported() {
    let root = tempfile::tempdir().unwrap();
    let mut system = System::new(root.path());
    let missing = root.path().join("_site");
    let error = system.checked(&missing).unwrap_err();
    assert!(error.contains("_site"), "{error}");
    let program = root.path().join("no-such-program");
    let program = program.to_string_lossy().into_owned();
    let error = system
        .run(std::slice::from_ref(&program), root.path(), None)
        .unwrap_err();
    assert!(error.contains("no-such-program"), "{error}");
}

#[test]
fn building_without_bundle_on_the_path_names_bundle() {
    let site = tempfile::tempdir().unwrap();
    let empty = tempfile::tempdir().unwrap();
    // No PATHEXT on Windows falls back to the default extensions.
    let output = Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .arg("build_site")
        .current_dir(site.path())
        .env("SITE_ROOT", site.path())
        .env("PATH", empty.path())
        .env_remove("PATHEXT")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.starts_with("bundle: "), "{stderr}");
}

#[test]
fn a_read_only_rates_json_is_not_rewritten() {
    let site = tempfile::tempdir().unwrap();
    common::copy_tree(
        &common::repository().join("rates"),
        &site.path().join("rates"),
    );
    let target = site.path().join("rates/rates.json");
    let before = std::fs::read(&target).unwrap();
    let mut permissions = std::fs::metadata(&target).unwrap().permissions();
    permissions.set_readonly(true);
    std::fs::set_permissions(&target, permissions).unwrap();
    if std::fs::OpenOptions::new()
        .write(true)
        .open(&target)
        .is_ok()
    {
        return; // root writes it anyway
    }
    let error = rates_json::run(site.path(), &args(&["--write"])).unwrap_err();
    assert!(error.contains("rates.json"), "{error}");
    assert_eq!(std::fs::read(&target).unwrap(), before);
}

/// The smallest site `llms_full::run --write` accepts: one page in the sitemap.
fn llms_site() -> tempfile::TempDir {
    let site = tempfile::tempdir().unwrap();
    let root = site.path();
    write(
        root,
        "index.html",
        "<!doctype html><html><head><title>Home</title><meta name=\"description\" content=\"Desc\"></head><body><main><h1>Home</h1><p>Body</p></main></body></html>",
    );
    write(
        root,
        "sitemap.xml",
        "<urlset><url><loc>https://duguid.com.au/</loc></url></urlset>",
    );
    write(
        root,
        "llms.txt",
        "# Site\n\n> Summary\n\n## Full text by section\n\n- [Old](https://duguid.com.au/old.txt): old\n",
    );
    site
}

#[test]
fn llms_outputs_that_cannot_be_written_fail_the_write() {
    let write_args = args(&["--write"]);
    // llms.txt is written first: a read-only copy stops the run there.
    let site = llms_site();
    let index = site.path().join("llms.txt");
    let mut permissions = std::fs::metadata(&index).unwrap().permissions();
    permissions.set_readonly(true);
    std::fs::set_permissions(&index, permissions).unwrap();
    if std::fs::OpenOptions::new()
        .write(true)
        .open(&index)
        .is_err()
    {
        let error = llms_full::run(site.path(), &write_args).unwrap_err();
        assert!(error.contains("llms.txt"), "{error}");
    }
    // A stale part that is a folder cannot be removed.
    let site = llms_site();
    std::fs::create_dir(site.path().join("llms-full-stale-1.txt")).unwrap();
    let error = llms_full::run(site.path(), &write_args).unwrap_err();
    assert!(error.contains("llms-full-stale-1.txt"), "{error}");
    // A file named .well-known leaves no folder for the copy of llms.txt.
    let site = llms_site();
    write(site.path(), ".well-known", "");
    let error = llms_full::run(site.path(), &write_args).unwrap_err();
    assert!(error.contains(".well-known"), "{error}");
}

#[test]
fn a_feed_id_too_long_to_match_is_an_error() {
    let source = format!(
        "<tr data-feed-id='{}\"><th scope=\"row\">1 May 2026</th><td>A change.</td></tr>",
        "x".repeat(2_000_000)
    );
    let error = site_tools::feed::entries(&source).unwrap_err();
    assert!(error.contains("backtrack"), "{error}");
}
