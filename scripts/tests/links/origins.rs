// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::local::tools_site;
use super::*;

const SLASH: &str = "a backslash, which a browser reads as a slash";
const HOST: &str = "no host after the scheme or //";
const EMPTY: &str = "an empty path segment (//)";
const SPACE: &str = "a tab, a newline, or a space or control character at either end";
const HOSTNAME: &str = "a host that is not plain ASCII, which a browser may rewrite";
const REFUSALS: &[(&str, &str)] = &[
    ("https://duguid.com.au/..\\x.html", SLASH),
    ("https://duguid.com.au/b//../x.html", EMPTY),
    ("/b//../x.html", EMPTY),
    ("https://duguid.com.au/a\\b/../x.html", SLASH),
    ("/a\\b/../x.html", SLASH),
    ("a\\b/../x.html", SLASH),
    ("https:/\\example.org/a", SLASH),
    ("https:/example.org/a", HOST),
    ("a\\/../x.html", SLASH),
    ("a//../x.html", EMPTY),
    ("https:x.html", HOST),
    ("/\\example.org/a", SLASH),
    ("https:////example.org/a", HOST),
    ("//duguid.com.au/b//../x.html", EMPTY),
    ("https://example.org/a\\b", SLASH),
    // An empty authority: a browser skips the extra slashes and finds a host.
    ("///example.org/a", HOST),
    ("////example.org/a", HOST),
    ("https:///example.org/a", HOST),
    // Spaces and controls a browser drops, which urlsplit or urljoin keep.
    ("x.html ", SPACE),
    (" https://duguid.com.au/x.html", SPACE),
    ("/\t//example.org/a", SPACE),
    ("http:/\n/example.org/a", SPACE),
    // Hosts a browser rewrites: mapped or decoded letters, an IDN, IP literals.
    (
        "https://\u{ff44}\u{ff55}\u{ff47}\u{ff55}\u{ff49}\u{ff44}.com.au/x.html",
        HOSTNAME,
    ),
    ("//dug\u{ad}uid.com.au/x.html", HOSTNAME),
    ("https://%64uguid.com.au/x.html", HOSTNAME),
    ("https://b\u{fc}cher.example/a", HOSTNAME),
    ("https://127.1/a", HOSTNAME),
    ("https://example.0x1/a", HOSTNAME),
    ("https://[0:0::1]/a", HOSTNAME),
];
fn local_targets() -> tempfile::TempDir {
    // Every target a repair could name exists, so only the refusal can fail the link.
    let dir = tempfile::tempdir().unwrap();
    for rel in ["x.html", "a/x.html", "b/x.html", "example.org/a"] {
        let path = dir.path().join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "<h1>X</h1>").unwrap();
    }
    dir
}

/// A spelling a browser would repair fails its page as written, before any disk lookup or
/// fetch; plain spellings around it still resolve.
#[test]
fn odd_spellings_are_refused_not_repaired() {
    let dir = local_targets();
    let mut wrong = Vec::new();
    for &(href, odd) in REFUSALS {
        let harness = Harness::new(vec![]);
        let fetched = Rc::new(RefCell::new(Vec::new()));
        let failures = harness.with(dir.path().to_path_buf(), |c| {
            let log = fetched.clone();
            c.fetch_hook = Some(Box::new(move |url| {
                log.borrow_mut().push(url.to_owned());
                Ok((200, url.to_owned()))
            }));
            c.check_hrefs("index.html", &strings(&[href]), false)
                .unwrap()
        });
        let refusal = format!("index.html: {href} -> refused: {odd}; write the link plainly");
        let targets = site_tools::check_links::fetch_targets(&strings(&[href]), false);
        if failures != [refusal] || !fetched.borrow().is_empty() || !targets.is_empty() {
            wrong.push(format!(
                "{href:?}: {failures:?}, fetched {:?}, fetch targets {targets:?}",
                fetched.borrow()
            ));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn ordinary_spellings_keep_their_external_paths_and_ports() {
    let dir = local_targets();
    // An external path keeps its empty segments, a scheme-relative link its origin, and a
    // plain host its case, trailing dot, user information and port.
    let plain = strings(&[
        "https://web.archive.org/web/2026/https://example.org/",
        "//example.org/a//b",
        "//duguid.com.au/b/x.html",
        "https://DUGUID.COM.AU:443/b/x.html",
        "https://user@a_b.example.org.:8443/a",
    ]);
    let fetchable = strings(&[
        "https://web.archive.org/web/2026/https://example.org/",
        "https://example.org/a//b",
        "https://user@a_b.example.org.:8443/a",
    ]);
    let harness = Harness::new(vec![]);
    let fetched = Rc::new(RefCell::new(Vec::new()));
    let failures = harness.with(dir.path().to_path_buf(), |c| {
        let log = fetched.clone();
        c.fetch_hook = Some(Box::new(move |url| {
            log.borrow_mut().push(url.to_owned());
            Ok((200, url.to_owned()))
        }));
        c.check_hrefs("index.html", &plain, false).unwrap()
    });
    assert!(failures.is_empty(), "{failures:?}");
    assert_eq!(*fetched.borrow(), fetchable);
    assert_eq!(
        site_tools::check_links::fetch_targets(&plain, false),
        fetchable
    );
}

/// #top passes without reading its target, which may not even be text.
#[test]
fn top_fragments_do_not_read_their_target() {
    let dir = tools_site();
    std::fs::write(dir.path().join("binary.html"), [0xff, 0xfe, 0x00]).unwrap();
    let harness = Harness::new(vec![]);
    let failures = harness.with(dir.path().to_path_buf(), |c| {
        c.check_hrefs("index.html", &strings(&["/binary.html#top"]), true)
            .unwrap()
    });
    assert!(failures.is_empty(), "{failures:?}");
}

/// An href urlsplit refuses fails its page, naming it, instead of ending the run.
#[test]
fn malformed_hrefs_fail_their_page() {
    let dir = tools_site();
    let harness = Harness::new(vec![]);
    let failures = harness.with(dir.path().to_path_buf(), |c| {
        c.check_hrefs(
            "index.html",
            &strings(&["ftp://[x", "https://[x", "#home"]),
            true,
        )
        .unwrap()
    });
    assert_eq!(failures.len(), 2, "{failures:?}");
    for href in ["ftp://[x", "https://[x"] {
        let prefix = format!("index.html: {href} -> invalid URL: ");
        assert!(
            failures.iter().any(|f| f.starts_with(&prefix)),
            "{failures:?}"
        );
    }
}

#[test]
fn scheme_relative_external_links_are_prefetched() {
    use site_tools::check_links::fetch_targets;
    assert_eq!(
        fetch_targets(
            &strings(&[
                "//example.org/a",
                "/local",
                "relative.html",
                "https://example.org/b",
            ]),
            false
        ),
        strings(&["https://example.org/a", "https://example.org/b"])
    );
}

#[test]
fn prefetch_follows_the_checked_schemes_in_any_case() {
    use site_tools::check_links::fetch_targets;
    assert_eq!(
        fetch_targets(
            &strings(&["HTTP://example.org/c", "httpx:foo", "mailto:a@example.org"]),
            false
        ),
        strings(&["HTTP://example.org/c"])
    );
}

/// Same origin means https, the site's host and port 443 by value; anything else is
/// external, and a malformed port is reported rather than fetched or coerced.
fn requests_by_origin(root: &Path, hrefs: &[String]) -> (Vec<String>, Vec<String>) {
    let harness = Harness::new(vec![]);
    let fetched = Rc::new(RefCell::new(Vec::new()));
    let failures = harness.with(root.to_path_buf(), |c| {
        let log = fetched.clone();
        c.fetch_hook = Some(Box::new(move |url| {
            log.borrow_mut().push(url.to_owned());
            Ok((200, url.to_owned()))
        }));
        c.lookup_hook = Some(Box::new(|_| panic!("no own repository here")));
        c.check_hrefs("index.html", hrefs, false).unwrap()
    });

    let requests = fetched.take();
    (failures, requests)
}
#[test]
fn origin_boundary_compares_scheme_host_and_port_value() {
    let dir = tools_site();
    let same = [
        "https://duguid.com.au:443/missing/",
        "https://duguid.com.au:0443/missing/",
        "https://duguid.com.au:/missing/",
    ];
    let external = [
        "https://duguid.com.au:80/x",
        "http://duguid.com.au/x",
        "https://duguid.com.au./x",
        // User information before the site's name leaves the host external.
        "https://duguid.com.au@evil.example/x",
    ];
    let malformed = [
        "https://duguid.com.au:abc/x",
        "https://duguid.com.au:99999/x",
    ];
    let hrefs: Vec<String> = strings(&same)
        .into_iter()
        .chain(strings(&external))
        .chain(strings(&malformed))
        .collect();
    let (failures, fetched) = requests_by_origin(dir.path(), &hrefs);
    assert_eq!(fetched, strings(&external));
    assert_eq!(failures.len(), same.len() + malformed.len(), "{failures:?}");
    for href in same {
        let diagnostic = format!("{href} -> no file at missing/index.html");
        assert!(
            failures.iter().any(|f| f.contains(&diagnostic)),
            "{failures:?}"
        );
    }
    for (href, error) in [
        (
            malformed[0],
            "invalid port: Port could not be cast to integer value as 'abc'",
        ),
        (malformed[1], "invalid port: Port out of range 0-65535"),
    ] {
        let diagnostic = format!("{href} -> {error}");
        assert!(
            failures.iter().any(|f| f.contains(&diagnostic)),
            "{failures:?}"
        );
    }
    assert_eq!(
        site_tools::check_links::fetch_targets(&hrefs, false),
        strings(&external)
    );
}
