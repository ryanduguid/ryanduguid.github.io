// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Each site-rooted command reaches its own module through the binary, and the
//! refusal paths that only a missing, unreadable or malformed input takes.
use site_tools::pyjson;
use site_tools::pyval::Val;
use site_tools::seo_core as core;
use std::path::Path;
use std::process::{Command, Output};

fn site_tools(root: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .args(args)
        .current_dir(root)
        .env("SITE_ROOT", root)
        .output()
        .unwrap()
}

#[test]
fn every_site_rooted_command_refuses_an_empty_site_in_its_own_words() {
    let site = tempfile::tempdir().unwrap();
    let missing_pdf = site.path().join("missing.pdf");
    let missing_pdf = missing_pdf.to_str().unwrap();
    // (arguments, exit code, whether the words are on stdout, words)
    let cases: [(&[&str], i32, bool, &str); 15] = [
        (
            &["build_calculator_examples", "--zzz"],
            2,
            false,
            "site-tools build_calculator_examples: error:",
        ),
        (
            &["build_effective_life_pages", "--zzz"],
            2,
            false,
            "site-tools build_effective_life_pages: error:",
        ),
        (
            &["build_rates_json", "--zzz"],
            2,
            false,
            "site-tools build_rates_json: error:",
        ),
        (
            &["check_agent_files", "--zzz"],
            2,
            false,
            "site-tools check_agent_files: error: unrecognized arguments: --zzz",
        ),
        (
            &["check_links", "--zzz"],
            2,
            false,
            "site-tools check_links: error: unrecognized arguments: --zzz",
        ),
        (
            &["check_site", "--zzz"],
            2,
            false,
            "site-tools check_site: error: unrecognized arguments: --zzz",
        ),
        // No Gemfile, so Jekyll cannot start; the words come from Bundler.
        (&["build_site"], 1, false, ""),
        (&["check_rates_register"], 1, false, "rates"),
        (
            &["check_design"],
            1,
            true,
            "design baseline missing: scripts/design_baseline.json",
        ),
        (
            &["favicon_render"],
            1,
            true,
            "favicon render failed: favicon missing: assets/favicon.svg",
        ),
        (
            &["minify_site", "a", "b"],
            1,
            false,
            "usage: site-tools minify_site [directory]",
        ),
        (
            &["mutation_check", "--zzz"],
            2,
            false,
            "usage: site-tools mutation_check",
        ),
        (&["release_record"], 1, false, "release_record.json"),
        (
            &["render_about_portrait"],
            1,
            false,
            "usage: site-tools render_about_portrait <cutout.png>",
        ),
        (
            &["extract_xero_badge", missing_pdf],
            1,
            false,
            "certificate not found:",
        ),
    ];
    for (args, code, on_stdout, words) in cases {
        let output = site_tools(site.path(), args);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert_eq!(output.status.code(), Some(code), "{args:?}: {stderr}");
        let text = if on_stdout { &stdout } else { &stderr };
        assert!(text.contains(words), "{args:?}: {stdout} | {stderr}");
    }
    // None of them wrote into the empty site.
    let left: Vec<_> = std::fs::read_dir(site.path())
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert!(left.is_empty(), "{left:?}");
}

#[test]
fn a_hidden_void_element_hides_nothing_after_it() {
    let shown = core::visible_html("<p>before<br hidden>after</p>");
    assert!(
        shown.contains("before") && shown.contains("after"),
        "{shown}"
    );
}

#[test]
fn an_unclosed_hidden_element_hides_the_rest_of_the_page() {
    let shown = core::visible_html("<p>shown</p><div hidden>secret<p>more");
    assert!(shown.contains("shown"), "{shown}");
    assert!(
        !shown.contains("secret") && !shown.contains("more"),
        "{shown}"
    );
}

#[test]
fn a_stray_end_tag_leaves_the_open_element_open() {
    let tree = core::parse_structure("<div></p><span>x</span></div>");
    let span = tree
        .descendants(0, Some("span"), false)
        .into_iter()
        .next()
        .unwrap();
    let parent = tree.parent(span).unwrap();
    assert_eq!(tree.tag(parent), "div");
}

#[test]
fn a_repeated_user_agent_adds_to_its_first_group() {
    let groups = core::robots_groups("User-agent: a\nDisallow: /x\nUser-agent: a\nAllow: /\n");
    assert_eq!(
        groups,
        [(
            "a".to_owned(),
            vec!["Disallow: /x".to_owned(), "Allow: /".to_owned()]
        )]
    );
}

#[test]
fn a_badge_source_that_cannot_be_read_is_an_os_error() {
    let dir = tempfile::tempdir().unwrap();
    let error = site_tools::extract_xero_badge::extract(dir.path()).unwrap_err();
    assert!(
        error.contains(dir.path().file_name().unwrap().to_str().unwrap()),
        "{error}"
    );
}

#[test]
fn publishing_a_badge_refuses_a_target_it_cannot_write() {
    let target = site_tools::extract_xero_badge::TARGET;
    // A file where the credentials folder should be.
    let blocked = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(blocked.path().join("assets")).unwrap();
    std::fs::write(blocked.path().join("assets/credentials"), b"").unwrap();
    let error =
        site_tools::extract_xero_badge::publish(blocked.path(), "badge", b"png").unwrap_err();
    assert!(error.contains("credentials"), "{error}");
    // A folder where the badge should be.
    let folder = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(folder.path().join(target)).unwrap();
    let error =
        site_tools::extract_xero_badge::publish(folder.path(), "badge", b"png").unwrap_err();
    assert!(error.contains("badge.png"), "{error}");
}

#[test]
fn a_capture_that_cannot_be_read_is_an_os_error() {
    let dir = tempfile::tempdir().unwrap();
    let error = site_tools::visibility::load_capture(dir.path()).unwrap_err();
    assert!(
        error.contains(dir.path().file_name().unwrap().to_str().unwrap()),
        "{error}"
    );
}

#[test]
fn an_agent_file_policy_that_is_not_json_is_refused() {
    let site = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(site.path().join("scripts")).unwrap();
    std::fs::write(site.path().join("scripts/agent_file_policy.json"), "{").unwrap();
    let error = site_tools::agent_files::load_policy(site.path()).unwrap_err();
    assert!(
        error.starts_with("json.decoder.JSONDecodeError: "),
        "{error}"
    );
}

#[test]
fn a_design_baseline_that_is_not_json_is_not_updated() {
    let site = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(site.path().join("scripts")).unwrap();
    std::fs::create_dir(site.path().join("_site")).unwrap();
    let baseline = site.path().join("scripts/design_baseline.json");
    std::fs::write(&baseline, "{").unwrap();
    match site_tools::check_design::update_baseline(site.path()) {
        Err(site_tools::check_design::UpdateError::Raised(error)) => {
            assert!(
                error.starts_with("json.decoder.JSONDecodeError: "),
                "{error}"
            );
        }
        _ => panic!("a malformed baseline was not refused"),
    }
    assert_eq!(std::fs::read_to_string(&baseline).unwrap(), "{");
}

#[test]
fn a_rates_register_manifest_that_is_not_json_is_refused() {
    let register = tempfile::tempdir().unwrap();
    std::fs::write(register.path().join("register.json"), "{").unwrap();
    let error = site_tools::rates_register::check_register(register.path(), None).unwrap_err();
    assert!(
        error.starts_with("json.decoder.JSONDecodeError: "),
        "{error}"
    );
}

#[test]
fn a_changelog_day_beyond_a_month_is_unreadable() {
    assert_eq!(
        site_tools::feed::parse_date("300 January 2026").unwrap_err(),
        "changelog: unreadable date '300 January 2026'"
    );
}

#[test]
fn a_unicode_escape_with_a_non_hex_digit_is_refused() {
    let error = pyjson::loads(r#""\u12G4""#).unwrap_err();
    assert!(
        error.to_string().contains("Invalid \\uXXXX escape"),
        "{error}"
    );
}

#[test]
fn utf16_json_with_a_lone_surrogate_is_refused() {
    // '"', U+D800 alone, '"' in UTF-16LE.
    assert!(pyjson::loads_bytes(&[0x22, 0x00, 0x00, 0xd8, 0x22, 0x00]).is_err());
}

#[test]
fn a_count_becomes_a_python_int() {
    assert_eq!(Val::from(3usize).repr(), "3");
}
