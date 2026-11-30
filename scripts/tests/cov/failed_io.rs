// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Inputs and outputs the commands cannot use: an output path taken by a folder,
//! malformed or unreadable inputs, a missing `git` and, on Linux, a full stdout.
use crate::common;
use site_tools::{check_design, favicon_render, site_contracts};
use std::path::Path;
use std::process::Command;

fn site_tools(root: &Path, args: &[&str]) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_site-tools"));
    command.args(args).current_dir(root).env("SITE_ROOT", root);
    command
}

fn with_favicon_source(root: &Path) {
    let svg = root.join(favicon_render::SOURCE);
    std::fs::create_dir_all(svg.parent().unwrap()).unwrap();
    std::fs::copy(common::repository().join(favicon_render::SOURCE), svg).unwrap();
}

#[test]
fn a_favicon_output_taken_by_a_folder_is_named_in_the_error() {
    let site = tempfile::tempdir().unwrap();
    with_favicon_source(site.path());
    std::fs::create_dir(site.path().join(favicon_render::ICO_TARGET)).unwrap();
    let error = favicon_render::run(site.path()).unwrap_err();
    assert!(error.contains(favicon_render::ICO_TARGET), "{error}");
}

#[test]
fn a_design_baseline_that_is_not_json_fails_the_design_check() {
    let site = tempfile::tempdir().unwrap();
    let baseline = site.path().join("scripts/design_baseline.json");
    std::fs::create_dir_all(baseline.parent().unwrap()).unwrap();
    std::fs::write(&baseline, "{\"protected_text\": ").unwrap();
    let error = check_design::check_repository(site.path()).unwrap_err();
    assert!(
        error.starts_with("json.decoder.JSONDecodeError: "),
        "{error}"
    );
}

#[test]
fn pinning_without_git_reports_git_missing() {
    let site = tempfile::tempdir().unwrap();
    let checkout = site.path().to_str().unwrap();
    let output = site_tools(site.path(), &["pin_rates_dataset", checkout])
        .env("PATH", "")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.starts_with("FileNotFoundError: git: "), "{stderr}");
}

#[test]
fn crawler_classes_that_are_not_json_fail_the_crawler_check() {
    let site = tempfile::tempdir().unwrap();
    let list = site.path().join(site_contracts::AI_ROBOTS_LIST_REL);
    std::fs::create_dir_all(list.parent().unwrap()).unwrap();
    std::fs::copy(
        common::repository().join(site_contracts::AI_ROBOTS_LIST_REL),
        &list,
    )
    .unwrap();
    std::fs::write(site.path().join(site_contracts::AI_ROBOTS_CLASSES_REL), "[").unwrap();
    let error = site_contracts::check_crawler_classes(site.path()).unwrap_err();
    let expected = format!("{}: ", site_contracts::AI_ROBOTS_CLASSES_REL);
    assert!(error.starts_with(&expected), "{error}");
}

#[test]
fn a_payday_provenance_record_that_is_not_json_is_reported() {
    let site = tempfile::tempdir().unwrap();
    for example in &site_contracts::WORKED_EXAMPLES {
        let page = site.path().join(example.rel);
        std::fs::create_dir_all(page.parent().unwrap()).unwrap();
        std::fs::copy(common::repository().join(example.rel), &page).unwrap();
    }
    std::fs::write(
        site.path()
            .join("tools/payday-super/example-provenance.json"),
        "{",
    )
    .unwrap();
    let failures = site_contracts::check_worked_examples(site.path()).unwrap();
    assert!(
        failures
            .iter()
            .any(|f| f.starts_with("fixed Payday example: invalid provenance record: ")),
        "{failures:?}"
    );
}

#[test]
fn a_missing_search_console_input_is_named() {
    let dir = tempfile::tempdir().unwrap();
    let input = dir.path().join("missing.json");
    let output = site_tools(
        dir.path(),
        &[
            "search_console",
            "sitemaps_response",
            "--input",
            input.to_str().unwrap(),
        ],
    )
    .output()
    .unwrap();
    assert_ne!(output.status.code(), Some(0));
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.contains("missing.json"), "{stderr}");
}

#[test]
fn a_missing_effective_life_source_is_named_and_nothing_is_written() {
    let site = tempfile::tempdir().unwrap();
    let source = site.path().join("missing.htm");
    let output = site_tools(
        site.path(),
        &[
            "build_effective_life",
            "--write",
            "--source",
            source.to_str().unwrap(),
            "--register-id",
            "F2026C00001",
            "--registered",
            "2026-07-01",
            "--source-url",
            "https://www.legislation.gov.au/F2026C00001/latest/text",
            "--read",
            "2026-07-02",
        ],
    )
    .output()
    .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.contains("missing.htm"), "{stderr}");
    assert_eq!(std::fs::read_dir(site.path()).unwrap().count(), 0);
}

#[cfg(unix)]
mod unix {
    use super::*;
    use site_tools::extract_xero_badge;
    use std::os::unix::fs::PermissionsExt;

    /// Makes `path` unreadable; false when the process can read it anyway (root).
    fn unreadable(path: &Path) -> bool {
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o000)).unwrap();
        std::fs::read(path).is_err()
    }

    #[test]
    fn an_unreadable_favicon_raster_fails_the_asset_check() {
        let site = tempfile::tempdir().unwrap();
        with_favicon_source(site.path());
        assert_eq!(favicon_render::run(site.path()).unwrap(), 0);
        let ico = site.path().join(favicon_render::ICO_TARGET);
        if !unreadable(&ico) {
            return;
        }
        let error = check_design::check_favicon_assets(site.path()).unwrap_err();
        assert!(error.starts_with("[Errno 13] "), "{error}");
    }

    #[test]
    fn an_unreadable_published_badge_is_not_overwritten() {
        let site = tempfile::tempdir().unwrap();
        let png = extract_xero_badge::build_png(&[10; 12], &[255; 4], 2).unwrap();
        assert_eq!(
            extract_xero_badge::publish(site.path(), "cert.pdf", &png).unwrap(),
            0
        );
        let target = site.path().join(extract_xero_badge::TARGET);
        if !unreadable(&target) {
            return;
        }
        let error = extract_xero_badge::publish(site.path(), "cert.pdf", &png).unwrap_err();
        assert!(error.starts_with("[Errno 13] "), "{error}");
    }

    #[test]
    fn unreadable_social_card_data_fails_the_card_check() {
        let site = tempfile::tempdir().unwrap();
        let data = site.path().join("assets/social-cards.json");
        std::fs::create_dir_all(data.parent().unwrap()).unwrap();
        std::fs::write(&data, "{}").unwrap();
        if !unreadable(&data) {
            return;
        }
        let error = site_contracts::check_social_cards_for(site.path(), "Heading").unwrap_err();
        assert!(error.starts_with("[Errno 13] "), "{error}");
    }

    #[test]
    fn an_unreadable_file_listed_in_the_register_sums_fails_the_check() {
        let site = tempfile::tempdir().unwrap();
        let register = site.path().join("register");
        common::copy_tree(&common::repository().join("rates/register"), &register);
        if !unreadable(&register.join("README.md")) {
            return;
        }
        let error = site_tools::rates_register::check_register(&register, None).unwrap_err();
        assert!(
            error.starts_with("[Errno 13] ") && error.contains("README.md"),
            "{error}"
        );
    }

    #[test]
    fn a_git_that_prints_no_utf8_commit_is_refused() {
        let bin = tempfile::tempdir().unwrap();
        common::write_script(&bin.path().join("git"), "#!/bin/sh\nprintf '\\377\\n'\n");
        let site = tempfile::tempdir().unwrap();
        let output = site_tools(site.path(), &["pin_rates_dataset", "checkout"])
            .env("PATH", bin.path())
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1));
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(stderr.contains("can't decode byte 0xff"), "{stderr}");
        assert!(!site.path().join("scripts").exists());
    }
}

/// On Linux `/dev/full` refuses every write, as a closed or full stdout would.
#[cfg(target_os = "linux")]
mod full_stdout {
    use super::*;
    use site_tools::extract_xero_badge;
    use std::process::Output;

    /// A git checkout holding the 9 records `pin_rates_dataset` pins.
    fn rates_checkout() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for name in [
            "car-limit-2026-27",
            "cents-per-km-2026-27",
            "div7a-benchmark-rate-2026-27",
            "fbt-rate",
            "gst-registration-threshold",
            "instant-asset-write-off-threshold",
            "medicare-levy-rate",
            "resident-tax-rates-2026-27",
            "super-guarantee-rate-2026-27",
        ] {
            let path = dir
                .path()
                .join(format!("packages/au-tax-rates-data/data/{name}.json"));
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, r#"{"value": 42}"#).unwrap();
        }
        for args in [
            &["init", "-q"][..],
            &["add", "."],
            &["commit", "-q", "-m", "seed", "--no-gpg-sign"],
        ] {
            let status = Command::new("git")
                .current_dir(dir.path())
                .args(args)
                .env("GIT_AUTHOR_NAME", "Test")
                .env("GIT_AUTHOR_EMAIL", "test@example.com")
                .env("GIT_COMMITTER_NAME", "Test")
                .env("GIT_COMMITTER_EMAIL", "test@example.com")
                .status()
                .unwrap();
            assert!(status.success(), "git {args:?}");
        }
        dir
    }

    fn run_to_full_stdout(command: &mut Command) -> Output {
        command
            .stdout(std::fs::File::create("/dev/full").unwrap())
            .output()
            .unwrap()
    }

    fn assert_failed_on_stdout(output: &Output) {
        assert_eq!(output.status.code(), Some(1));
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(stderr.contains("No space left on device"), "{stderr}");
    }

    #[test]
    fn a_favicon_report_that_cannot_be_written_fails_the_command() {
        let empty = tempfile::tempdir().unwrap();
        assert_failed_on_stdout(&run_to_full_stdout(&mut site_tools(
            empty.path(),
            &["favicon_render"],
        )));
        let site = tempfile::tempdir().unwrap();
        with_favicon_source(site.path());
        assert_failed_on_stdout(&run_to_full_stdout(&mut site_tools(
            site.path(),
            &["favicon_render"],
        )));
    }

    #[test]
    fn a_webp_report_that_cannot_be_written_fails_after_the_copy_is_written() {
        use site_tools::cash_chart_webp::{CHARTS, NAMES};
        let site = tempfile::tempdir().unwrap();
        let charts = site.path().join(CHARTS);
        std::fs::create_dir_all(&charts).unwrap();
        let png = format!("{}.png", NAMES[0]);
        std::fs::copy(
            common::repository().join(CHARTS).join(&png),
            charts.join(&png),
        )
        .unwrap();
        assert_failed_on_stdout(&run_to_full_stdout(&mut site_tools(
            site.path(),
            &["encode_cash_chart_webp"],
        )));
        assert!(charts.join(format!("{}.webp", NAMES[0])).is_file());
    }

    #[test]
    fn a_pin_summary_that_cannot_be_written_fails_the_command() {
        let checkout = rates_checkout();
        let site = tempfile::tempdir().unwrap();
        std::fs::create_dir(site.path().join("scripts")).unwrap();
        assert_failed_on_stdout(&run_to_full_stdout(&mut site_tools(
            site.path(),
            &["pin_rates_dataset", checkout.path().to_str().unwrap()],
        )));
        assert!(
            site.path()
                .join("scripts/rates_dataset_extract.json")
                .is_file()
        );
    }

    #[test]
    fn a_minify_summary_that_cannot_be_written_fails_the_command() {
        let site = tempfile::tempdir().unwrap();
        let built = site.path().join("_site");
        std::fs::create_dir(&built).unwrap();
        std::fs::write(
            built.join("page.html"),
            "<p>  a  </p>
",
        )
        .unwrap();
        assert_failed_on_stdout(&run_to_full_stdout(&mut site_tools(
            site.path(),
            &["minify_site"],
        )));
    }

    #[test]
    fn search_console_input_that_cannot_be_read_from_stdin_fails() {
        let dir = tempfile::tempdir().unwrap();
        let output = site_tools(dir.path(), &["search_console", "sitemaps_response"])
            .stdin(std::fs::File::open(dir.path()).unwrap())
            .output()
            .unwrap();
        assert_ne!(output.status.code(), Some(0));
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(stderr.contains("Is a directory"), "{stderr}");
    }

    #[test]
    fn a_badge_report_that_cannot_be_written_fails_after_publishing() {
        let site = tempfile::tempdir().unwrap();
        let size = extract_xero_badge::BADGE_SIZE;
        let mut pdf = b"1 0 obj << /Image /Width 318 /Height 318 /SMask 2 0 R >> stream\n".to_vec();
        pdf.extend(favicon_render::compress(&vec![200; size * size * 3]));
        pdf.extend_from_slice(b"\nendstream endobj\n2 0 obj << >> stream\n");
        pdf.extend(favicon_render::compress(&vec![255; size * size]));
        pdf.extend_from_slice(b"\nendstream endobj\n");
        let certificate = site.path().join("cert.pdf");
        std::fs::write(&certificate, pdf).unwrap();
        let certificate = certificate.to_str().unwrap();
        // The first run writes the badge; the second finds it already published.
        for _ in 0..2 {
            assert_failed_on_stdout(&run_to_full_stdout(&mut site_tools(
                site.path(),
                &["extract_xero_badge", certificate],
            )));
            assert!(site.path().join(extract_xero_badge::TARGET).is_file());
        }
    }

    #[test]
    fn an_agent_file_pass_that_cannot_be_reported_fails_the_command() {
        let site = tempfile::tempdir().unwrap();
        std::fs::create_dir(site.path().join("scripts")).unwrap();
        std::fs::copy(
            common::repository().join("scripts/agent_file_policy.json"),
            site.path().join("scripts/agent_file_policy.json"),
        )
        .unwrap();
        assert_failed_on_stdout(&run_to_full_stdout(&mut site_tools(
            site.path(),
            &["check_agent_files"],
        )));
    }
}
