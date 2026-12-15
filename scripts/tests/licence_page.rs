// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use site_tools::licence_page::{OUTPUT_REL, SOURCE_REL, render_page, run};

#[test]
fn render_page_parses_headings_lists_and_links() {
    let sample = "# Title & <One>\r\n\r\nIntro paragraph.\r\n\r\n---\r\n\r\n# Section One\r\n\r\n## Sub\r\n\r\n### Leaf\r\n\r\n. leading dot\r\n#not-a-heading e.g. line.\r\n\r\n1. First item\r\n   continued here.\r\n2. See (https://example.com/a).\r\n\r\nParagraph with http://example.org/b.\r\n\r\n---\r\n\r\n## Condition\r\n\r\n1. Closing list item.\r\n";
    let html = render_page(sample).expect("render");
    let quoted = render_page(&sample.replace("example.com/a", "example.com/a\"b&c")).unwrap();
    assert!(quoted.contains(r#"href="https://example.com/a&quot;b&amp;c""#));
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
fn render_page_preserves_list_numbering_and_rejects_broken_sequences() {
    let split = "# T\n\nIntro.\n\n---\n\n# S\n\n1. First list item\n\n1. Second list item\n\nParagraph.\n\n4. Non-one start\n5. Contiguous item\n\n---\n\n## C\n\nBody.\n";
    let html = render_page(split).expect("render split and non-1 lists");
    let (_, body_after_fsl) = html
        .split_once("<section id=\"fsl-1-1-alv2\">")
        .expect("fsl section");
    assert_eq!(body_after_fsl.matches("<ol").count(), 3);
    assert!(body_after_fsl.contains("<ol>\n              <li>First list item</li>\n            </ol>\n            <ol>\n              <li>Second list item</li>\n            </ol>"));
    assert!(body_after_fsl.contains("<ol start=\"4\">\n              <li>Non-one start</li>\n              <li>Contiguous item</li>\n            </ol>"));

    for bad in [
        "# T\n\nI.\n\n---\n\n# S\n\n0. Zero\n\n---\n\n## C\n\nEnd.\n",
        "# T\n\nI.\n\n---\n\n# S\n\n01. Leading zero\n\n---\n\n## C\n\nEnd.\n",
        "# T\n\nI.\n\n---\n\n# S\n\n99999999999999999999999999. Overflow\n\n---\n\n## C\n\nEnd.\n",
        "# T\n\nI.\n\n---\n\n# S\n\n1. First\n3. Skipped\n\n---\n\n## C\n\nEnd.\n",
        "# T\n\nI.\n\n---\n\n# S\n\n1. First\n\n3. Skipped across blank\n\n---\n\n## C\n\nEnd.\n",
        "# T\n\nI.\n\n---\n\n# S\n\n1. First\n1. Duplicate without blank\n\n---\n\n## C\n\nEnd.\n",
        &format!(
            "# T\n\nI.\n\n---\n\n# S\n\n{}. Max\n1. Next\n\n---\n\n## C\n\nEnd.\n",
            usize::MAX
        ),
    ] {
        assert!(render_page(bad).is_err(), "expected error for: {bad}");
    }
}

fn plain_html_text(fragment: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in fragment.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

#[test]
fn committed_licence_page_preserves_every_clause_number_and_text_line() {
    let source = include_str!("../../LICENSE-DATA-AND-ARTWORK").replace("\r\n", "\n");
    let rendered = include_str!("../../licence/index.html");
    let expected = render_page(&source).expect("render committed source");
    assert_eq!(rendered, expected);
    assert!(rendered.contains(
        r#"href="https://www.apache.org/licenses/LICENSE-2.0">http://www.apache.org/licenses/LICENSE-2.0</a>"#
    ));

    // Check every ordered list item keeps its exact source clause number and text in <ol>.
    let mut lists: Vec<(usize, Vec<String>)> = Vec::new();
    let (_, mut rest) = rendered
        .split_once("<section id=\"fsl-1-1-alv2\">")
        .expect("fsl section");
    while let Some(pos) = rest.find("<ol") {
        let after_tag = &rest[pos..];
        let gt = after_tag.find('>').expect("closing > on <ol");
        let attr = &after_tag[3..gt];
        let start = attr
            .strip_prefix(" start=\"")
            .and_then(|s| s.strip_suffix('"'))
            .map_or(1usize, |n| n.parse().expect("valid start"));
        let end = after_tag.find("</ol>").expect("closing </ol>");
        let body = &after_tag[gt + 1..end];
        let items = body
            .split("<li>")
            .skip(1)
            .map(|chunk| plain_html_text(chunk.split("</li>").next().expect("closing </li>")))
            .collect();
        lists.push((start, items));
        rest = &after_tag[end + 5..];
    }

    assert_eq!(
        lists.iter().map(|(s, i)| (*s, i.len())).collect::<Vec<_>>(),
        vec![(1, 3), (1, 4), (1, 3)]
    );

    let flat_items: Vec<(usize, String)> = lists
        .into_iter()
        .flat_map(|(start, items)| {
            items
                .into_iter()
                .enumerate()
                .map(move |(idx, text)| (start + idx, text))
        })
        .collect();
    let source_items: Vec<(usize, String)> = source
        .lines()
        .enumerate()
        .filter_map(|(idx, raw)| {
            let line = raw.trim();
            let (digits, text) = line.split_once(". ")?;
            if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let num: usize = digits.parse().ok()?;
            let mut full = text.trim().to_owned();
            for cont in source.lines().skip(idx + 1) {
                if cont.starts_with("   ") {
                    full.push(' ');
                    full.push_str(cont.trim());
                } else {
                    break;
                }
            }
            Some((num, full))
        })
        .collect();
    assert_eq!(flat_items, source_items);

    // Every non-empty non-separator prose line from LICENSE-DATA-AND-ARTWORK appears in rendered HTML text.
    let rendered_text = plain_html_text(rendered);
    for line in source
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && *l != "---")
    {
        let expected_text = line
            .strip_prefix("# ")
            .or_else(|| line.strip_prefix("## "))
            .or_else(|| line.strip_prefix("### "))
            .unwrap_or_else(|| {
                if let Some((digits, item_text)) = line.split_once(". ")
                    && !digits.is_empty()
                    && digits.bytes().all(|b| b.is_ascii_digit())
                {
                    return item_text.trim();
                }
                line
            });
        let norm = expected_text
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        assert!(
            rendered_text.contains(&norm),
            "missing licence source text in rendered HTML: {norm}"
        );
    }
}

#[test]
fn committed_licence_text_files_preserve_numbered_clauses() {
    let index_txt = include_str!("../../licence/index.txt");
    let full_txt = include_str!("../../llms-full-licence-1.txt");
    let expected_clauses = [
        "1. substitutes for the Software;",
        "2. substitutes for any other product or service we offer using the Software",
        "3. offers the same or substantially similar functionality as the Software.",
        "1. for your internal use and access;",
        "2. for non-commercial education;",
        "3. for non-commercial research; and",
        "4. in connection with professional services that you provide to a licensee",
        "1. in the README or equivalent main documentation of what you make available,",
        "2. with a credit that names Ryan Duguid and links to the Software's source",
        "3. that stays legible and readily discoverable, is at least as prominent as",
    ];
    let unexpected_bullets = [
        "- substitutes for the Software;",
        "- for your internal use and access;",
        "- in the README or equivalent main documentation",
    ];
    for text in [index_txt, full_txt] {
        for clause in expected_clauses {
            assert!(text.contains(clause), "missing numbered clause: {clause}");
        }
        for bullet in unexpected_bullets {
            assert!(!text.contains(bullet), "unexpected bullet: {bullet}");
        }
    }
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
