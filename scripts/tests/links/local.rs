// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

/// Each fragment href checked offline against one page; the failures it produced.
fn fragment_failures(html: &str, hrefs: &[&str]) -> Vec<(String, Vec<String>)> {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("index.html"), html).unwrap();
    std::fs::write(dir.path().join("notes.txt"), "Notes").unwrap();
    let harness = Harness::new(vec![]);
    harness.with(dir.path().to_path_buf(), |c| {
        c.fetch_hook = Some(Box::new(|_| panic!("no fetch offline")));
        c.lookup_hook = Some(Box::new(|_| panic!("no lookup offline")));
        hrefs
            .iter()
            .map(|href| {
                let failures = c.check_hrefs("index.html", &strings(&[href]), true);
                ((*href).to_owned(), failures.unwrap())
            })
            .collect()
    })
}

fn assert_fragments(html: &str, cases: &[(&str, bool)]) {
    let hrefs: Vec<&str> = cases.iter().map(|(href, _)| *href).collect();
    for ((href, failures), (_, valid)) in fragment_failures(html, &hrefs).iter().zip(cases) {
        if *valid {
            assert!(failures.is_empty(), "{html} {href}: {failures:?}");
        } else {
            assert_eq!(failures.len(), 1, "{html} {href}: {failures:?}");
            assert!(failures[0].contains("no element"), "{href}: {failures:?}");
        }
    }
}

#[test]
fn fragments_match_literal_and_decoded_browser_targets() {
    let html = concat!(
        r#"<h1 id="target">Target</h1><h2 id="caf&eacute;">Cafe</h2>"#,
        "<a name='legacy&amp;anchor'>Legacy</a>",
        r#"<p id="percent%20">Percent</p><p id="plus+sign">Plus</p>"#,
    );
    assert_fragments(
        html,
        &[
            ("/#target", true),
            ("/#%74arget", true),
            ("/#caf%C3%A9", true),
            ("/#café", true),
            ("/#legacy%26anchor", true),
            ("/#legacy&anchor", true),
            ("/#percent%2520", true),
            ("/#percent%20", true),
            ("/#plus+sign", true),
            ("/#plus%2Bsign", true),
            ("/#%54arget", false),
            ("/#%6Dissing", false),
            ("/notes.txt#absent", true),
            ("/#top", true),
            ("/#plus+sign&life=6+2/3", true),
            ("/#missing&life=5", false),
            ("/#ToP", true),
            ("/#%74op", true),
            ("/#top%2520", false),
            ("/#percent%252520", false),
        ],
    );
}

#[test]
fn fragments_use_parsed_element_attributes() {
    for (html, fragment, valid) in [
        (r#"<h1 id = "spaced">Heading</h1>"#, "spaced", true),
        ("<h1 id=unquoted>Heading</h1>", "unquoted", true),
        (r#"<h1 ID="upper">Heading</h1>"#, "upper", true),
        ("<h1 id\t=\n\"whitespace\">Heading</h1>", "whitespace", true),
        (r#"<!-- <h1 id="comment">Ghost</h1> -->"#, "comment", false),
        (
            r#"<script>const html = '<h1 id="script">Ghost</h1>';</script>"#,
            "script",
            false,
        ),
        (
            r#"<style>p::before { content: ' id="style"'; }</style>"#,
            "style",
            false,
        ),
        (
            r#"<meta name="metadata" content="description">"#,
            "metadata",
            false,
        ),
        (r#"<p name="paragraph">Text</p>"#, "paragraph", false),
        (r#"<a name="legacy">Legacy</a>"#, "legacy", true),
        ("<A NAME=uppercase>Legacy</A>", "uppercase", true),
        (r#"<h1 id="first" id="second">Heading</h1>"#, "first", true),
        (
            r#"<h1 id="first" id="second">Heading</h1>"#,
            "second",
            false,
        ),
        (r#"<a name="first" name="second">Legacy</a>"#, "first", true),
        (
            r#"<a name="first" name="second">Legacy</a>"#,
            "second",
            false,
        ),
        (r#"<h1 id="">Heading</h1>"#, "missing", false),
    ] {
        assert_fragments(html, &[(&format!("/#{fragment}"), valid)]);
    }
}

/// A site with a home page and a tools section holding a sibling page.
pub(super) fn tools_site() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("tools")).unwrap();
    for (rel, id) in [
        ("index.html", "home"),
        ("tools/index.html", "here"),
        ("tools/sibling.html", "ok"),
    ] {
        std::fs::write(dir.path().join(rel), format!(r#"<h1 id="{id}">Page</h1>"#)).unwrap();
    }
    dir
}

#[test]
fn relative_links_resolve_against_their_page_on_disk() {
    let dir = tools_site();
    let cases = [
        ("missing.html", Some("no file")),
        ("#missing", Some("no element")),
        ("/page.txt%3Astream", Some("invalid local path")),
        ("/page.txt%5Cother", Some("invalid local path")),
        ("../missing.html", Some("no file")),
        ("sibling.html#missing", Some("no element")),
        ("sibling.html#ok", None),
        ("./sibling.html#ok", None),
        ("../index.html#home", None),
        ("../#home", None),
        ("#here", None),
        ("?mode=test#here", None),
    ];
    for (href, error) in cases {
        let harness = Harness::new(vec![]);
        let (failures, tally) = harness.with(dir.path().to_path_buf(), |c| {
            c.fetch_hook = Some(Box::new(|_| panic!("no fetch offline")));
            c.lookup_hook = Some(Box::new(|_| panic!("no lookup offline")));
            let failures = c
                .check_hrefs("tools/index.html", &strings(&[href]), true)
                .unwrap();
            (failures, c.tally())
        });
        match error {
            Some(error) => {
                assert_eq!(failures.len(), 1, "{href}: {failures:?}");
                assert!(failures[0].contains(error), "{href}: {failures:?}");
            }
            None => assert!(failures.is_empty(), "{href}: {failures:?}"),
        }
        // A link that passes prints nothing; the run prints one tally line instead.
        assert!(harness.printed.borrow().is_empty(), "{href}");
        assert_eq!(
            tally, "1 files checked, 1 links scanned, 0 external links skipped in offline mode",
            "{href}"
        );
    }
}

#[test]
fn local_aliases_count_once_and_non_web_schemes_are_skipped() {
    let dir = tools_site();
    for (hrefs, scanned) in [
        (vec!["sibling.html#ok", "./sibling.html#ok"], 1),
        (
            vec![
                "mailto:test@example.org",
                "tel:12345",
                "data:text/plain,test",
            ],
            0,
        ),
    ] {
        let harness = Harness::new(vec![]);
        let (failures, links) = harness.with(dir.path().to_path_buf(), |c| {
            let failures = c
                .check_hrefs("tools/index.html", &strings(&hrefs), true)
                .unwrap();
            (failures, c.links)
        });
        assert!(failures.is_empty(), "{hrefs:?}: {failures:?}");
        assert_eq!(links, scanned, "{hrefs:?}");
    }
}

fn check_relative_origin(dir: &Path, hrefs: &[String], offline: bool, status: u16) {
    let harness = Harness::new(vec![]);
    let fetched = Rc::new(RefCell::new(Vec::new()));
    let (failures, links, skipped) = harness.with(dir.to_path_buf(), |c| {
        let log = fetched.clone();
        c.fetch_hook = Some(Box::new(move |url| {
            log.borrow_mut().push(url.to_owned());
            Ok((status, "https://example.org/index.html".into()))
        }));
        c.lookup_hook = Some(Box::new(|_| panic!("no own repository here")));
        let failures = c.check_hrefs("index.html", hrefs, offline).unwrap();
        (failures, c.links, c.skipped)
    });
    let expected: Vec<String> = if offline {
        vec![]
    } else {
        strings(&["https://example.org/index.html"])
    };
    assert_eq!(*fetched.borrow(), expected, "{offline} {status}");
    assert_eq!(
        failures.len(),
        if status == 404 { 3 } else { 2 },
        "{failures:?}"
    );
    // The host's case does not make a link external: both spellings are checked on disk.
    for href in [
        "https://duguid.com.au/missing/",
        "https://DUGUID.COM.AU/missing/",
    ] {
        let diagnostic = format!("{href} -> no file at missing/index.html");
        assert!(
            failures.iter().any(|f| f.contains(&diagnostic)),
            "{failures:?}"
        );
    }
    if status == 404 {
        assert!(
            failures
                .iter()
                .any(|f| f.contains("https://example.org/index.html -> HTTP 404"))
        );
    }
    assert_eq!((links, skipped), (4, usize::from(offline)));
}
#[test]
fn scheme_relative_links_use_their_origin() {
    let dir = tools_site();
    let hrefs = strings(&[
        "//example.org/index.html",
        "//duguid.com.au/#home",
        "/#home",
        "https://duguid.com.au/#home",
        "#home",
        "//duguid.com.au/missing/",
        "//DUGUID.COM.AU/missing/",
    ]);
    for (offline, status) in [(false, 200), (false, 404), (true, 200)] {
        check_relative_origin(dir.path(), &hrefs, offline, status);
    }
    assert_eq!(
        site_tools::check_links::fetch_targets(&hrefs, false),
        strings(&["https://example.org/index.html"])
    );
}

/// A link with the site's host resolves its dot segments as a browser does, never above
/// the site root, as relative links already do.
#[test]
fn host_links_resolve_dot_segments_within_the_site() {
    let outer = tempfile::tempdir().unwrap();
    let root = outer.path().join("site");
    std::fs::create_dir_all(root.join("tools")).unwrap();
    std::fs::write(root.join("index.html"), "<h1>Home</h1>").unwrap();
    std::fs::write(outer.path().join("x.html"), "<h1>Outside</h1>").unwrap();
    std::fs::create_dir(root.join("b")).unwrap();
    std::fs::write(root.join("b").join("x.html"), "<h1>Inside</h1>").unwrap();
    for (href, missing) in [
        (
            "https://duguid.com.au/../site/index.html",
            Some("site/index.html"),
        ),
        ("//duguid.com.au/tools/../../x.html", Some("x.html")),
        ("https://duguid.com.au/a/../index.html", None),
        ("https://duguid.com.au/tools/..", None),
    ] {
        let harness = Harness::new(vec![]);
        let failures = harness.with(root.clone(), |c| {
            c.check_hrefs("index.html", &strings(&[href]), true)
                .unwrap()
        });
        match missing {
            Some(shown) => assert_eq!(
                failures,
                vec![format!(
                    "index.html: https:{} -> no file at {shown} (same-origin link does not resolve on disk)",
                    href.trim_start_matches("https:")
                )],
                "{href}"
            ),
            None => assert!(failures.is_empty(), "{href}: {failures:?}"),
        }
    }
}
