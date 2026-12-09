// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use site_tools::licence_page::{OUTPUT_REL, SOURCE_REL, render_page, run};

#[test]
fn render_page_parses_headings_lists_and_links() {
    let sample = "# Title & <One>\r\n\r\nIntro paragraph.\r\n\r\n---\r\n\r\n# Section One\r\n\r\n## Sub\r\n\r\n### Leaf\r\n\r\n. leading dot\r\n#not-a-heading e.g. line.\r\n\r\n1. First item\r\n   continued here.\r\n2. See (https://example.com/a).\r\n\r\nParagraph with http://example.org/b.\r\n\r\n---\r\n\r\n## Condition\r\n\r\n1. Closing list item.\r\n";
    let html = render_page(sample).expect("render");
    assert!(html.contains("<h1>Title &amp; &lt;One&gt;</h1>"));
    assert!(html.contains("<p>Intro paragraph.</p>"));
    assert!(html.contains("<h2>Section One</h2>"));
    assert!(html.contains("<h3>Sub</h3>"));
    assert!(html.contains("<h4>Leaf</h4>"));
    assert!(html.contains("<p>. leading dot #not-a-heading e.g. line.</p>"));
    assert!(html.contains("<li>First item continued here.</li>"));
    assert!(
        html.contains(
            "<li>See (<a href=\"https://example.com/a\">https://example.com/a</a>).</li>"
        )
    );
    assert!(html.contains(
        "<p>Paragraph with <a href=\"http://example.org/b\">http://example.org/b</a>.</p>"
    ));
    assert!(html.contains("<h2>Condition</h2>"));
    assert!(html.contains("<li>Closing list item.</li>"));
    let real = render_page(include_str!("../../LICENSE-DATA-AND-ARTWORK")).expect("real licence");
    assert!(real.contains("LicenseRef-Duguid-Public-Attribution-1.0"));
}

#[test]
fn render_page_rejects_malformed_source() {
    assert!(render_page("no separators").is_err());
    assert!(render_page("No heading\n---\n# A\n---\n## B\n").is_err());
}

#[test]
fn run_writes_checks_and_reports_io_errors() {
    let dir = tempfile::tempdir().expect("tempdir");
    assert!(run(dir.path(), &["--check".into()]).is_err());

    std::fs::write(dir.path().join(SOURCE_REL), "bad").expect("write malformed");
    assert!(run(dir.path(), &["--check".into()]).is_err());

    let source =
        "# Test Licence\n\nSummary.\n\n---\n\n# Part One\n\nBody.\n\n---\n\n## Part Two\n\nEnd.\n";
    std::fs::write(dir.path().join(SOURCE_REL), source).expect("write source");

    assert_eq!(run(dir.path(), &[]).expect("usage"), 2);
    assert_eq!(run(dir.path(), &["--check".into()]).expect("missing"), 1);

    // Parent creation fails when a file occupies `licence`.
    std::fs::write(dir.path().join("licence"), "blocker").expect("write file blocker");
    assert!(run(dir.path(), &["--write".into()]).is_err());
    std::fs::remove_file(dir.path().join("licence")).expect("remove file blocker");

    // Writing target fails when a directory occupies `licence/index.html`.
    std::fs::create_dir_all(dir.path().join(OUTPUT_REL)).expect("create target dir");
    assert!(run(dir.path(), &["--write".into()]).is_err());
    std::fs::remove_dir(dir.path().join(OUTPUT_REL)).expect("remove target dir");

    assert_eq!(run(dir.path(), &["--write".into()]).expect("write"), 0);
    assert_eq!(run(dir.path(), &["--check".into()]).expect("up to date"), 0);
    assert!(dir.path().join(OUTPUT_REL).is_file());
}

#[test]
fn cli_build_licence_page_check_succeeds() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("repo root");
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .args(["build_licence_page", "--check"])
        .env("SITE_ROOT", root)
        .output()
        .expect("run site-tools build_licence_page --check");
    assert_eq!(
        output.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}
