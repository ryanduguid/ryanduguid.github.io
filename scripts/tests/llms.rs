// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! `llms-full` contract tests: extraction, citations and the index copy.
mod common;

use common::{copied_site, rendered};
use site_tools::llms_full::main_text;
use std::path::Path;
use std::process::Command;

const SITE: &str = "https://duguid.com.au/";

#[test]
fn sitemap_locations_must_be_local_directory_routes() {
    let dir = tempfile::tempdir().unwrap();
    let read = |url: &str| {
        std::fs::write(dir.path().join("sitemap.xml"), format!("<loc>{url}</loc>")).unwrap();
        site_tools::seo_core::sitemap_urls(dir.path())
    };
    assert_eq!(read(SITE).unwrap(), [SITE]);
    for url in [
        "https://duguid.com.au.example.org/tools/",
        "https://duguid.com.au/../outside/",
        "https://duguid.com.au/%2e%2e/",
        "https://duguid.com.au//outside/",
        "https://duguid.com.au/tools/\n",
        r"https://duguid.com.au/C:\outside/",
    ] {
        assert!(read(url).is_err(), "{url:?}");
    }
}

/// Keep content-bearing navigation, link boundaries and preformatted lines.
#[test]
fn llms_full_extraction() {
    let html = r##"<main id="main">
    <nav class="article-crumb" aria-label="Breadcrumb"><a href="/">Home</a></nav>
    <nav class="article-toc" aria-label="On this page"><a href="#a">Section A</a></nav>
    <h1>Heading</h1>
    <nav class="collection-index" aria-label="Tool categories">
      <a href="/tools/#extract">Extract</a><a href="/tools/#calculate">Calculate</a>
    </nav>
    <p>Run <a href="/x/">first tool</a><a href="/y/">second tool</a> together.</p>
    <pre><code><span>pip install thing</span>
<span>    thing --as-at 2026-09-10</span></code></pre>
    <ul><li>one</li><li>two</li></ul>
    <ol><li>alpha</li><li>beta</li></ol>
    <ol start="4"><li>fourth</li><li>fifth</li></ol>
    <p class="field-note calc-year-note">A choice of 2025-26 or 2026-27 carries across calculators on this device.</p>
    <p class="field-note">Keep this note.</p>
    </main>"##;
    let text = main_text(html, SITE).unwrap();
    assert!(
        !text.contains("Home") && !text.contains("Section A"),
        "{text}"
    );
    assert!(text.contains("Extract Calculate"), "{text}");
    assert!(text.contains("first tool second tool together."), "{text}");
    assert!(
        text.contains("```\npip install thing\n    thing --as-at 2026-09-10\n```"),
        "{text}"
    );
    assert!(text.contains("- one\n- two"), "{text}");
    assert!(text.contains("1. alpha\n2. beta"), "{text}");
    assert!(text.contains("4. fourth\n5. fifth"), "{text}");
    assert!(!text.contains("carries across calculators"), "{text}");
    assert!(text.contains("Keep this note."), "{text}");
    let card = main_text(
        concat!(
            "<main><a href=\"/e/\"><strong>Payday Super timing</strong>\n",
            "<span>Reproduce the states.</span></a>",
            "<p><a href=\"/r/\">releases<span class=\"visually-hidden\">, MCP</span></a>, and licence.</p>",
            "<p>Copy <code>.claude/skills/</code> for Claude Code.</p></main>",
        ),
        SITE,
    )
    .unwrap();
    assert!(
        card.contains("Payday Super timing: Reproduce the states."),
        "{card}"
    );
    assert!(
        card.contains("- Payday Super timing: Reproduce the states.: https://"),
        "{card}"
    );
    assert!(card.contains("releases, and licence."), "{card}");
    assert!(
        card.contains("Copy .claude/skills/ for Claude Code."),
        "{card}"
    );
    assert_eq!(
        main_text("<main></main><main></main>", SITE).unwrap_err(),
        "llms-full: page must have exactly one <main>"
    );
}

/// Keep visible citations usable without reopening their source HTML.
#[test]
fn full_text_references() {
    let html = r##"<main>
    <nav class="article-toc"><a href="#details">Navigation only</a></nav>
    <p>Read <a href="https://www.ato.gov.au/example?a=1&amp;b=2"><em>ATO</em> guidance</a>.</p>
    <p><a href="https://www.ato.gov.au/example?a=1&amp;b=2">Same source</a></p>
    <a href="rates.csv">Download CSV</a><a href="../">Rate register</a>
    <a hidden href="https://example.com/hidden">Hidden source</a>
    <template><a href="https://example.com/template">Template source</a></template>
    <a href="mailto:test@example.com">Email</a><a>Placeholder</a>
    <div class="sources-applied" hidden>
    <details><summary><h2>Sources applied</h2></summary>
    <ul class="sources"><li><a href="https://www.legislation.gov.au/example">The Act</a> s 9-70</li></ul>
    </details>
    </div>
    </main>"##;
    let text = main_text(html, "https://duguid.com.au/rates/example/").unwrap();
    assert!(text.contains("Sources applied") && text.contains("s 9-70"));
    assert!(text.contains("The Act: https://www.legislation.gov.au/example"));
    assert!(text.contains("ATO guidance: https://www.ato.gov.au/example?a=1&b=2"));
    assert_eq!(
        text.matches("https://www.ato.gov.au/example?a=1&b=2")
            .count(),
        1
    );
    assert!(text.contains("Download CSV: https://duguid.com.au/rates/example/rates.csv"));
    assert!(text.contains("Rate register: https://duguid.com.au/rates/"));
    assert!(!text.contains("https://example.com/") && !text.contains("mailto:"));
    assert!(!text.contains("#details"));
}

fn run(root: &Path, args: &[&str]) -> (Option<i32>, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .arg("build_llms_full")
        .args(args)
        .current_dir(root)
        .env_remove("SITE_ROOT")
        .output()
        .unwrap();
    (
        output.status.code(),
        String::from_utf8(output.stdout).unwrap(),
    )
}

/// The normal build refreshes the alias and detects missing or stale copies.
#[test]
fn machine_index_copy() {
    if !rendered() {
        return;
    }
    let site = copied_site();
    let root = site.path();
    let canonical = root.join("llms.txt");
    let alias = root.join(".well-known/llms.txt");
    assert_eq!(run(root, &["--write"]).0, Some(0));
    assert_eq!(
        std::fs::read(&alias).unwrap(),
        std::fs::read(&canonical).unwrap()
    );
    let written = std::fs::read_to_string(&canonical).unwrap();
    // A hand edit above the generated part index is kept and copied to the alias.
    let changed = written.replacen(
        "\n## Full text by section\n",
        "\nIndex maintenance note.\n\n## Full text by section\n",
        1,
    );
    assert_ne!(changed, written);
    std::fs::write(&canonical, &changed).unwrap();
    let (code, stdout) = run(root, &["--check"]);
    assert!(
        code == Some(1) && stdout.contains(".well-known/llms.txt is stale"),
        "{stdout}"
    );
    // A hand edit inside the generated part index is stale.
    let inside = changed.replacen(
        "\n\n## Optional\n",
        "\n- [extra.txt](x): y\n\n## Optional\n",
        1,
    );
    assert_ne!(inside, changed);
    std::fs::write(&canonical, inside).unwrap();
    let (code, stdout) = run(root, &["--check"]);
    assert!(
        code == Some(1) && stdout.contains("llms.txt part index is stale"),
        "{stdout}"
    );
    assert_eq!(run(root, &["--write"]).0, Some(0));
    assert_eq!(
        std::fs::read(&alias).unwrap(),
        std::fs::read(&canonical).unwrap()
    );
    // The kept note is prose inside a section, so a fresh index still fails the format.
    let (code, stdout) = run(root, &["--check"]);
    assert!(
        code == Some(1) && stdout.contains("a section holds only"),
        "{stdout}"
    );
    std::fs::remove_file(&alias).unwrap();
    let (code, stdout) = run(root, &["--check"]);
    assert!(
        code == Some(1) && stdout.contains(".well-known/llms.txt is stale"),
        "{stdout}"
    );
    // The committed copies match the rendered pages, as check_site.py's --check requires.
    std::fs::write(&canonical, &written).unwrap();
    assert_eq!(run(root, &["--write"]).0, Some(0));
    let (code, stdout) = run(root, &["--check"]);
    assert_eq!(code, Some(0), "{stdout}");
    let pages = site_tools::seo_core::sitemap_urls(root).unwrap().len();
    assert!(
        stdout.contains(&format!("llms-full.txt matches its pages ({pages} pages)")),
        "{stdout}"
    );
}

#[test]
fn section_parts_are_bounded_and_preserve_citations() {
    use site_tools::llms_full::section_parts;
    let entries = vec![
        (
            format!("{SITE}tools/a/"),
            format!("# A\n{}\nhttps://example.com/a", "a".repeat(60_000)),
        ),
        (
            format!("{SITE}tools/b/"),
            format!("# B\n{}", "b".repeat(60_000)),
        ),
        (format!("{SITE}about/"), "# About".into()),
    ];
    let parts = section_parts(&entries).unwrap();
    assert_eq!(parts.len(), 3);
    assert!(parts.iter().all(|p| p.text.len() < 100_000));
    assert!(parts.iter().any(|p| p.name == "llms-full-tools-1.txt"
        && p.titles == ["A"]
        && p.text.contains("https://example.com/a")));
    let err = section_parts(&[(
        format!("{SITE}tools/huge/"),
        format!("# H\n{}", "x".repeat(100_000)),
    )])
    .err()
    .unwrap();
    assert_eq!(
        err,
        "llms-full: tools page holds a line or block over the section part budget"
    );
    assert!(section_parts(&[(format!("{SITE}about/"), "About".into())]).is_err());
}

/// A page over the 96,000-byte part budget continues in the next part of its section,
/// cut only after whole lines outside fenced blocks; one smaller stays whole.
#[test]
fn an_oversized_page_continues_in_the_next_part() {
    use site_tools::llms_full::section_parts;
    const BUDGET: usize = 96_000;
    let url = format!("{SITE}changelog/");
    let probe = section_parts(&[(url.clone(), "# C\n".into())]).unwrap();
    // A part is the header, a line break and "---\n\n" before the entry.
    let room = BUDGET - (probe[0].text.len() - "# C\n".len());
    let rows = |bytes: usize| {
        let row = format!("{}\n", "r".repeat(99));
        let mut entry = String::from("# C\n");
        while entry.len() + row.len() < bytes {
            entry.push_str(&row);
        }
        entry.push_str(&"s".repeat(bytes - entry.len() - 1));
        entry.push('\n');
        entry
    };
    let header = &probe[0].text[..probe[0].text.len() - "---\n\n# C\n".len()];
    for (bytes, count) in [(room - 1, 1), (room, 1), (room + 1, 2)] {
        let entry = rows(bytes);
        let parts = section_parts(&[(url.clone(), entry.clone())]).unwrap();
        assert_eq!(parts.len(), count, "{bytes} bytes");
        assert!(parts.iter().all(|p| p.text.len() <= BUDGET));
        let joined: String = parts.iter().map(|p| &p.text[header.len()..]).collect();
        assert_eq!(joined, format!("---\n\n{entry}"));
        assert!(parts.iter().all(|p| p.text.ends_with('\n')));
        if count == 2 {
            assert_eq!(parts[1].name, "llms-full-changelog-2.txt");
            assert_eq!(parts[0].titles, ["C"]);
            assert_eq!(parts[1].titles, ["C (continued)"]);
        }
    }
    // A fenced block is never cut, so the cut comes before it.
    let fence = format!("```\n{}```\n", "f\n".repeat(30_000));
    let entry = format!("# C\n{}{fence}tail\n", "a\n".repeat(20_000));
    let parts = section_parts(&[(url.clone(), entry)]).unwrap();
    assert_eq!(parts.len(), 2);
    assert!(parts[1].text[header.len()..].starts_with(&fence));
    // A block larger than the budget still fails.
    let entry = format!("# C\n```\n{}```\n", "f\n".repeat(50_000));
    assert!(section_parts(&[(url, entry)]).is_err());
}

/// llms.txt lists each part file with the titles of the pages it holds.
#[test]
fn part_index_lists_each_parts_pages() {
    use site_tools::llms_full::{section_parts, with_part_index};
    let entries = vec![
        (
            format!("{SITE}tools/a/"),
            format!("# Tool A\n\nSource: {SITE}tools/a/\n\n> A.\n\nBody\n"),
        ),
        (
            format!("{SITE}tools/b/"),
            format!("# Tool B\n\nSource: {SITE}tools/b/\n\n> B.\n\n---\n"),
        ),
        (
            format!("{SITE}about/"),
            format!("# About\n\nSource: {SITE}about/\n\n> About.\n"),
        ),
    ];
    let parts = section_parts(&entries).unwrap();
    let index = "# Site\n\nIntro.\n\n## Full text by section\n\nOld list.\n";
    let built = with_part_index(index, &parts).unwrap();
    assert!(
        built.starts_with("# Site\n\nIntro.\n\n## Full text by section\n\n"),
        "{built}"
    );
    assert!(!built.contains("Old list."), "{built}");
    assert!(built.contains("all pages in the main sitemap"));
    for part in &parts {
        assert!(
            part.text
                .contains("https://duguid.com.au/tools/depreciation-rates/llms.txt")
        );
    }
    assert!(
        built.contains(
            "- [llms-full-about-1.txt](https://duguid.com.au/llms-full-about-1.txt): About\n"
        ),
        "{built}"
    );
    assert!(built.ends_with(": Tool A; Tool B\n"), "{built}");
    assert_eq!(with_part_index(&built, &parts).unwrap(), built);
    assert!(with_part_index("# Site\n", &parts).is_err());
}

/// The generated section keeps its place, so `## Optional` can stay last.
#[test]
fn part_index_keeps_the_sections_after_it() {
    use site_tools::llms_full::{section_parts, with_part_index};
    let entries = vec![(
        format!("{SITE}about/"),
        format!("# About\n\nSource: {SITE}about/\n\n> About.\n"),
    )];
    let parts = section_parts(&entries).unwrap();
    let optional = "## Optional\n\n- [Policy](https://example.com/): skip it.\n";
    let index = format!("# Site\n\n## Full text by section\n\n- old\n\n{optional}");
    let built = with_part_index(&index, &parts).unwrap();
    assert!(!built.contains("- old"), "{built}");
    assert!(
        built.ends_with(&format!(": About\n\n{optional}")),
        "{built}"
    );
    assert_eq!(with_part_index(&built, &parts).unwrap(), built);
}

/// The calculator total is recounted by hand, so llms.txt states it once, in its summary,
/// and a recount cannot leave a stale copy elsewhere in the file.
#[test]
fn machine_index_states_the_calculator_total_once() {
    let llms = std::fs::read_to_string(common::repository().join("llms.txt")).unwrap();
    let total = regex::Regex::new(r"\d+ [A-Za-z ]*tax and business calculators").unwrap();
    let found: Vec<&str> = total.find_iter(&llms).map(|m| m.as_str()).collect();
    assert_eq!(found.len(), 1, "{found:?}");
}

/// llms.txt keeps the shape of the format at https://llmstxt.org/.
#[test]
fn machine_index_keeps_the_llms_txt_shape() {
    use site_tools::llms_full::shape_failures;
    let llms = std::fs::read_to_string(common::repository().join("llms.txt")).unwrap();
    assert_eq!(shape_failures(&llms), Vec::<String>::new());
    let good = "# Site\n\n> Summary.\n\nDetails.\n\n## Docs\n\n- [A](https://a.example/): note\n\n\
                ## Optional\n\n- [B](https://b.example/)\n";
    assert_eq!(shape_failures(good), Vec::<String>::new());
    let cases = [
        ("# Site\n", "Site\n", "line 1 must be the H1"),
        (
            "> Summary.\n",
            "Summary.\n",
            "a blockquote summary must follow",
        ),
        (
            "Details.\n",
            "### Details\n",
            "only one H1, then H2 sections",
        ),
        (
            "- [A](https://a.example/): note",
            "Prose here.",
            "holds only",
        ),
        (
            "- [A](https://a.example/): note",
            "- A: https://a.example/",
            "holds only",
        ),
        (
            "(https://b.example/)\n",
            "(https://b.example/)\n\n## Late\n",
            "must come last",
        ),
    ];
    for (from, to, message) in cases {
        let bad = good.replace(from, to);
        let found = shape_failures(&bad);
        assert!(
            found.iter().any(|f| f.contains(message)),
            "{bad}: {found:?}"
        );
    }
}

/// Page text that looks like a separator neither hides nor invents a title.
#[test]
fn part_index_ignores_separators_inside_pages() {
    use site_tools::llms_full::{part_index, section_parts};
    let entries = vec![
        (
            format!("{SITE}tools/a/"),
            format!("# Tool A\n\nSource: {SITE}tools/a/\n\n---\n\n# Example\n\nBody\n\n---\n"),
        ),
        (
            format!("{SITE}tools/b/"),
            format!("# Tool B\n\nSource: {SITE}tools/b/\n\n> B.\n"),
        ),
    ];
    let index = part_index(&section_parts(&entries).unwrap());
    assert!(
        index.ends_with("/llms-full-tools-1.txt): Tool A; Tool B\n"),
        "{index}"
    );
}

/// The summary sends a reader to rates.json for a tax figure, naming the fields that give
/// each row's source and check date, and every field it names is in the built file.
#[test]
fn machine_index_directs_tax_figures_to_rates_json() {
    let root = common::repository();
    let llms = std::fs::read_to_string(root.join("llms.txt")).unwrap();
    let intro = llms.split("\n## ").next().unwrap();
    let directive = intro
        .split("\n\n")
        .find(|p| p.contains("https://duguid.com.au/rates/rates.json"))
        .expect("a paragraph before the first section names rates.json");
    assert!(directive.contains("tax rate or threshold"), "{directive}");
    assert!(directive.contains("enacted law"), "{directive}");
    assert!(directive.contains("not yet law"), "{directive}");
    let built = site_tools::rates_json::build(&root).unwrap();
    for field in ["status", "source_url", "checked_at", "checks"] {
        assert!(
            directive.contains(&format!("`{field}`")),
            "{field}: {directive}"
        );
        assert!(
            built.contains(&format!("\"{field}\"")),
            "{field} not in rates.json"
        );
    }
}
