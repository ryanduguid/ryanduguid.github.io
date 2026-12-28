// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

#[test]
fn offline_mode_still_checks_local_links_without_external_requests() {
    let dir = tempfile::tempdir().unwrap();
    let page = dir.path().join("index.html");
    std::fs::write(
        &page,
        r#"<a href="/missing/">Missing</a><a href="https://github.com/ryanduguid/Ozzit">Repo</a>"#,
    )
    .unwrap();
    let harness = Harness::new(vec![]);
    let failures = harness.with(dir.path().to_path_buf(), |c| {
        c.fetch_hook = Some(Box::new(|_| panic!("no fetch offline")));
        c.lookup_hook = Some(Box::new(|_| panic!("no lookup offline")));
        c.check_file(&page, true).unwrap()
    });
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("same-origin link does not resolve"));
}

#[test]
fn a_source_refusing_the_runner_is_reported_not_failed() {
    // Any HTTP 403 from a .gov.au host, listed or not, developer.xero.com,
    // www.workcoverqld.com.au or claude.ai, and LinkedIn's 999: the answer says nothing of the page.
    for (href, code) in [
        ("https://www.ato.gov.au/a-page-never-checked-before", 403),
        ("https://www.sro.tas.gov.au/land-tax", 403),
        ("https://developer.xero.com/pricing", 403),
        ("https://www.workcoverqld.com.au/insurance-and-premium", 403),
        ("https://claude.ai/directory/connectors/aus-accounting", 403),
        ("https://www.linkedin.com/in/ryan-duguid", 999),
    ] {
        let harness = Harness::new(vec![http(code)]);
        let (failures, refusals) = harness.run(|c| {
            let failures = c
                .check_hrefs("page.html", &strings(&[href]), false)
                .unwrap();
            (failures, c.refusals.clone())
        });
        assert!(failures.is_empty(), "{href}: {failures:?}");
        assert_eq!(refusals, [format!("page.html: {href} -> HTTP {code}")]);
        // A refusal is not retried.
        assert_eq!(harness.requests().len(), 1);
        assert!(harness.printed.borrow().contains(&format!(
            "refused the runner page.html: {href} -> HTTP {code}"
        )));
    }
}

#[test]
fn a_missing_or_moved_page_still_fails_beside_refusals() {
    let ato = "https://www.ato.gov.au/withdrawn";
    for (href, code) in [
        (ato, 401),
        (ato, 404),
        (ato, 410),
        (ato, 451),
        // A 403 outside .gov.au can be a missing file: cloud storage answers 403 for one.
        ("https://example-bucket.s3.amazonaws.com/missing.pdf", 403),
        ("https://notgov.au/page", 403),
        // Only Xero's developer site: its other hosts' 403s still fail.
        ("https://central.xero.com/s/article", 403),
        ("https://developer.xero.com/withdrawn", 404),
        ("https://www.workcoverqld.com.au/withdrawn", 404),
        ("https://claude.ai/directory/connectors/withdrawn", 404),
        // Only claude.ai itself: its other hosts' 403s still fail.
        ("https://docs.claude.ai/page", 403),
        // An own repository's identity check stays strict.
        ("https://github.com/ryanduguid/Ozzit", 403),
        ("https://www.example.com/profile", 999),
    ] {
        let harness = Harness::new(vec![http(code)]);
        let (failures, refusals) = harness.run(|c| {
            c.lookup_hook = Some(Box::new(|_| Ok(false)));
            let failures = c
                .check_hrefs("page.html", &strings(&[href]), false)
                .unwrap();
            (failures, c.refusals.clone())
        });
        assert_eq!(failures, [format!("page.html: {href} -> HTTP {code}")]);
        assert!(refusals.is_empty(), "{refusals:?}");
    }
    assert!(refused_the_runner(
        "https://www.legislation.act.gov.au/a/1999-7/",
        999
    ));
    assert!(!refused_the_runner(ato, 429) && !refused_the_runner(ato, 404));
}

#[test]
fn caching_and_retries() {
    // A duplicate URL reuses its successful result.
    let harness = Harness::new(vec![ok(200, "https://example.com/final", "")]);
    harness.run(|c| {
        let first = c.fetch_final_url("https://example.com/duplicate");
        let second = c.fetch_final_url("https://example.com/duplicate");
        assert_eq!(first, second);
    });
    assert_eq!(harness.requests().len(), 1);
    // Transient transport failures and server errors are retried; client errors are not.
    for error in [
        Err(NetError::Url("temporary TLS failure".into())),
        http(500),
    ] {
        let harness = Harness::new(vec![
            error.clone(),
            error,
            ok(200, "https://example.com/final", ""),
        ]);
        harness.run(|c| {
            assert_eq!(
                c.fetch_final_url("https://example.com/start"),
                Ok((200, "https://example.com/final".into()))
            )
        });
        assert_eq!(harness.requests().len(), 3);
    }
    let harness = Harness::new(vec![http(404)]);
    harness.run(|c| assert!(c.fetch_final_url("https://example.com/missing").is_err()));
    assert_eq!(harness.requests().len(), 1);
    let harness = Harness::new(vec![Err(NetError::Url("still unavailable".into()))]);
    harness.run(|c| {
        assert!(
            c.fetch_final_url("https://example.com/unavailable")
                .is_err()
        )
    });
    assert_eq!(harness.requests().len(), 5);
}

#[test]
fn archived_targets() {
    let harness = Harness::new(vec![]);
    let failures = harness.run(|c| {
        c.lookup_hook = Some(Box::new(|name| Ok(name == "payday-super-checker")));
        c.archived_target_failures(
            "tools/payday-super/index.html",
            &strings(&[
                "https://github.com/ryanduguid/payday-super-checker/releases/tag/v0.1.2",
                "https://github.com/ryanduguid/australian-accounting/tree/main/packages/payday-super-checker",
                "https://github.com/XeroAPI/xero-python",
                "/tools/",
            ]),
        )
    });
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("ryanduguid/payday-super-checker is archived"));
    assert_eq!(
        own_repository("https://GitHub.com/RyanDuguid/Hardhat-Ledger/releases").as_deref(),
        Some("hardhat-ledger")
    );
    assert_eq!(
        own_repository("https://github.com/XeroAPI/xero-python"),
        None
    );
}

#[test]
fn archived_llms_links_are_classified() {
    // llms.txt links are classified.
    let harness = Harness::new(vec![]);
    let failures = harness.run(|c| {
        c.fetch_hook = Some(Box::new(|href| Ok((200, href.to_owned()))));
        c.lookup_hook = Some(Box::new(|name| Ok(name == "hardhat-ledger")));
        let links = site_tools::pyre::re(r"\]\((https?://[^)\s]+)\)", 0).findall(
            "- [Skills](https://github.com/ryanduguid/australian-accounting-skills): x\n- [Old](https://github.com/ryanduguid/hardhat-ledger): y\n",
        );
        c.check_hrefs("llms.txt", &links, false).unwrap()
    });
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("llms.txt: https://github.com/ryanduguid/hardhat-ledger"));
}

#[test]
fn archive_lookup_failures_reach_the_report() {
    // A lookup failure is a failure.
    let harness = Harness::new(vec![]);
    let failures = harness.run(|c| {
        c.lookup_hook = Some(Box::new(|_| Err("HTTP Error 403: rate limited".into())));
        c.archived_target_failures(
            "index.html",
            &strings(&["https://github.com/ryanduguid/Ozzit"]),
        )
    });
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("archived lookup failed"));
}

#[test]
fn provenance_exceptions_require_the_page_and_repository() {
    // The provenance allowlist is scoped to page and repository.
    let hrefs = strings(&[
        "https://github.com/ryanduguid/hardhat-ledger/releases/tag/v0.1.5",
        "https://github.com/ryanduguid/workpaper-review-gate/releases/tag/v0.1.1",
    ]);
    let harness = Harness::new(vec![]);
    let (allowed, other) = harness.run(|c| {
        c.archived_allowlist = vec![("changelog/index.html".into(), vec!["hardhat-ledger".into()])];
        c.lookup_hook = Some(Box::new(|_| Ok(true)));
        (
            c.archived_target_failures("changelog/index.html", &hrefs),
            c.archived_target_failures("index.html", &hrefs),
        )
    });
    assert_eq!(allowed.len(), 1);
    assert!(allowed[0].contains("workpaper-review-gate is archived"));
    assert_eq!(other.len(), 2);
}

#[test]
fn default_archive_exceptions_cover_only_the_named_pages() {
    // The default allowlist lets the about page and llms.txt cite the finished,
    // archived planning-analytics-model and au-accounting-hotkeys repositories,
    // and only those pages; other archived repositories still fail there.
    let hrefs = strings(&[
        "https://github.com/ryanduguid/planning-analytics-model",
        "https://github.com/ryanduguid/au-accounting-hotkeys",
        "https://github.com/ryanduguid/hardhat-ledger",
    ]);
    let harness = Harness::new(vec![]);
    let (about, llms, home) = harness.run(|c| {
        c.lookup_hook = Some(Box::new(|_| Ok(true)));
        (
            c.archived_target_failures("about/index.html", &hrefs),
            c.archived_target_failures("llms.txt", &hrefs),
            c.archived_target_failures("index.html", &hrefs),
        )
    });
    for failures in [&about, &llms] {
        assert_eq!(failures.len(), 1);
        assert!(failures[0].contains("hardhat-ledger is archived"));
    }
    assert_eq!(home.len(), 3);
}

/// One repository costs one lookup, and a failed lookup is cached as a failure.
#[test]
fn repository_verdicts_are_cached_including_failures() {
    let harness = Harness::new(vec![
        ok(
            200,
            "",
            r#"{"full_name": "ryanduguid/hardhat-ledger", "archived": true}"#,
        ),
        ok(200, "", API_OK),
        Err(NetError::Url("rate limited".into())),
    ]);
    harness.run(|c| {
        assert_eq!(c.repository_is_archived("hardhat-ledger"), Ok(true));
        assert_eq!(c.repository_is_archived("hardhat-ledger"), Ok(true));
        assert_eq!(c.repository_is_archived("Ozzit"), Ok(false));
        assert!(c.repository_is_archived("broken").is_err());
        assert!(c.repository_is_archived("broken").is_err());
    });
    let requests = harness.requests();
    assert_eq!(
        requests[0],
        "https://api.github.com/repos/ryanduguid/hardhat-ledger"
    );
    assert_eq!(requests[1], "https://api.github.com/repos/ryanduguid/Ozzit");
    // "broken" exhausted its five attempts once and was not asked again.
    assert_eq!(requests.len(), 2 + 5);
}

#[test]
fn the_api_token_is_sent_only_when_present() {
    let harness = Harness::new(vec![ok(200, "", API_OK)]);
    harness.run(|c| {
        c.token = Some("synthetic-token".into());
        c.fetch_repository_archived("Ozzit").unwrap();
    });
    let headers = harness.script.borrow().headers[0].clone();
    assert!(headers.contains(&("Authorization".into(), "Bearer synthetic-token".into())));
    let harness = Harness::new(vec![ok(200, "", API_OK)]);
    harness.run(|c| c.fetch_repository_archived("Ozzit").unwrap());
    assert!(
        harness.script.borrow().headers[0]
            .iter()
            .all(|(k, _)| k != "Authorization")
    );
    assert!(
        github_blob_raw_url("https://github.com/ryanduguid/Ozzit/blob/main/README.md").is_some()
    );
}

#[test]
fn repository_payload_that_is_not_an_object_or_lacks_archived_is_refused() {
    let harness = Harness::new(vec![ok(200, "", "[]")]);
    assert_eq!(
        harness.run(|c| c.fetch_repository_archived("Ozzit")),
        Err("'list' object has no attribute 'get'".into())
    );
    let harness = Harness::new(vec![ok(200, "", r#"{"full_name": "ryanduguid/Ozzit"}"#)]);
    assert_eq!(
        harness.run(|c| c.fetch_repository_archived("Ozzit")),
        Err("GitHub API returned no archived flag for Ozzit".into())
    );
}

#[test]
fn own_repositories_are_named_once_in_first_use_order() {
    let targets = strings(&[
        "https://github.com/ryanduguid/Ozzit/blob/v1/a.txt",
        "https://example.com/",
        "https://github.com/ryanduguid/Ozzit",
        "https://github.com/ryanduguid/aus-accounting-mcp",
    ]);
    assert_eq!(
        site_tools::check_links::own_repositories(&targets),
        strings(&["ozzit", "aus-accounting-mcp"])
    );
}

#[test]
fn summary_reports_refusals_and_warnings_with_annotations_on_ci() {
    use site_tools::check_links::summary;
    let bad = strings(&["test\r\n::warning::extra\u{1b}"]);
    let (safe, _) = summary(&[], &bad, true, &bad, false);
    assert!(!safe.contains('\r') && !safe.contains('\u{1b}'));
    assert!(!safe.contains("\n::warning::extra"));
    assert!(safe.contains(r"test\r\n::warning::extra"));
    let refusals = strings(&["a.html: https://www.ato.gov.au/x -> HTTP 403"]);
    let warnings = strings(&["b.html: https://example.com/ timed out"]);
    let (text, code) = summary(&refusals, &warnings, true, &[], false);
    assert_eq!(code, 0);
    assert_eq!(
        text,
        "\n1 source(s) refused the runner; check each in a browser:\n  REFUSED a.html: https://www.ato.gov.au/x -> HTTP 403\n::warning title=Refused the runner::a.html: https://www.ato.gov.au/x -> HTTP 403\n\n1 transient failure(s) reported as warnings:\n  WARN b.html: https://example.com/ timed out\n::warning title=Transient link failure::b.html: https://example.com/ timed out\n\nno other failures\n"
    );
    let (text, code) = summary(&refusals, &[], false, &strings(&["c.html: bad"]), false);
    assert_eq!(code, 1);
    assert!(text.contains("  REFUSED a.html") && !text.contains("::warning"));
    assert!(
        text.ends_with("\n1 failure(s):\n  FAIL c.html: bad\n"),
        "{text}"
    );
    assert_eq!(
        summary(&[], &[], false, &[], false),
        ("\nall clear\n".into(), 0)
    );
}
