// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

#[test]
fn rate_limit_retry_headers_for_both_fetchers() {
    let now = 1_700_000_000.0;
    let date = |seconds: i64| {
        jiff::Timestamp::from_second(seconds)
            .unwrap()
            .strftime("%a, %d %b %Y %H:%M:%S GMT")
            .to_string()
    };
    let cases = [
        (Some("2".to_owned()), 2.0),
        (Some(date(1_700_000_003)), 3.0),
        (Some("Tue Nov 14 22:13:23 2023".to_owned()), 3.0),
        (Some(date(1_699_999_997)), 0.0),
        (None, 1.0),
        (Some("invalid".to_owned()), 1.0),
        (Some("-1".to_owned()), 1.0),
    ];
    for archived in [false, true] {
        for (header, delay) in &cases {
            let harness = Harness::new(vec![
                http_retry(429, header.as_deref()),
                ok(200, "https://example.com/final", API_OK),
            ]);
            harness.clock.borrow_mut().now = now;
            harness.run(|c| {
                if archived {
                    c.fetch_repository_archived("Ozzit").unwrap();
                } else {
                    c.fetch_final_url("https://example.com").unwrap();
                }
            });
            assert_eq!(harness.requests().len(), 2);
            assert_eq!(harness.sleeps(), vec![*delay], "{header:?}");
        }
    }
    assert!(!refused_the_runner("https://www.ato.gov.au/", 429));
}

#[test]
fn rate_limit_exhaustion_remains_a_failure_with_bounded_waits() {
    for archived in [false, true] {
        for (header, attempts, waits) in [
            (None, 5, vec![1.0, 2.0, 4.0, 8.0]),
            (Some("20"), 2, vec![20.0]),
            (Some("3600"), 1, vec![]),
        ] {
            let harness = Harness::new(vec![http_retry(429, header)]);
            harness.run(|c| {
                if archived {
                    assert!(c.fetch_repository_archived("Ozzit").is_err());
                } else {
                    assert!(c.fetch_final_url("https://example.com").is_err());
                }
            });
            assert_eq!(harness.requests().len(), attempts);
            assert_eq!(harness.sleeps(), waits);
        }
    }
}

#[test]
fn transient_failures_wait_and_exhaust_for_both_fetchers() {
    for archived in [false, true] {
        for error in [
            http(503),
            Err(NetError::Url("temporary transport failure".into())),
            Err(NetError::Timeout("temporary timeout".into())),
        ] {
            let harness = Harness::new(vec![
                error.clone(),
                error.clone(),
                ok(200, "https://example.com/final", API_OK),
            ]);
            harness.run(|c| {
                if archived {
                    assert_eq!(c.fetch_repository_archived("Ozzit"), Ok(false));
                } else {
                    assert_eq!(
                        c.fetch_final_url("https://example.com"),
                        Ok((200, "https://example.com/final".into()))
                    );
                }
            });
            assert_eq!(harness.requests().len(), 3);
            assert_eq!(harness.sleeps(), vec![1.0, 2.0]);

            let harness = Harness::new(vec![error.clone()]);
            harness.run(|c| {
                if archived {
                    assert!(c.fetch_repository_archived("Ozzit").is_err());
                } else {
                    assert!(c.fetch_final_url("https://example.com").is_err());
                }
            });
            assert_eq!(harness.requests().len(), 5);
            assert_eq!(harness.sleeps(), vec![1.0, 2.0, 4.0, 8.0]);
        }
    }
}

#[test]
fn transient_warnings_cover_only_exhausted_brief_outages() {
    let href = "https://example.com/page";
    let dns = || Err(NetError::Url("failed to lookup address information".into()));
    for (answer, transient, shown) in [
        (http(503), true, "HTTP 503"),
        (http(429), true, "HTTP 429"),
        (
            Err(NetError::Timeout("timed out".into())),
            true,
            "timed out",
        ),
        (
            Err(NetError::Url(
                "failed to lookup address information: Temporary failure in name resolution".into(),
            )),
            true,
            "<urlopen error failed to lookup address information: Temporary failure in name resolution>",
        ),
        (http(404), false, "HTTP 404"),
        (http(410), false, "HTTP 410"),
        (
            dns(),
            false,
            "<urlopen error failed to lookup address information>",
        ),
    ] {
        for warn in [false, true] {
            let harness = Harness::new(vec![answer.clone()]);
            let (failures, warnings) = harness.run(|c| {
                c.transient_warnings = warn;
                let failures = c
                    .check_hrefs("page.html", &strings(&[href]), false)
                    .unwrap();
                (failures, c.warnings.clone())
            });
            let expected = vec![format!("page.html: {href} -> {shown}")];
            if warn && transient {
                assert!(failures.is_empty(), "{failures:?}");
                assert_eq!(warnings, expected);
            } else {
                assert_eq!(failures, expected);
                assert!(warnings.is_empty(), "{warnings:?}");
            }
        }
    }
    // A link that recovers within its retries is neither a warning nor a failure.
    let harness = Harness::new(vec![http(503), ok(200, href, "")]);
    let (failures, warnings) = harness.run(|c| {
        c.transient_warnings = true;
        let failures = c
            .check_hrefs("page.html", &strings(&[href]), false)
            .unwrap();
        (failures, c.warnings.clone())
    });
    assert!(failures.is_empty() && warnings.is_empty());
    assert_eq!(harness.requests().len(), 2);
}

#[test]
fn gov_au_timeouts_warn_on_every_run_and_other_hosts_still_fail() {
    let timeout = || Err(NetError::Timeout("timed out".into()));
    for (href, warned) in [
        ("https://www.servicesaustralia.gov.au/page", true),
        ("https://gov.au/page", true),
        ("https://example.com/page", false),
        ("https://notgov.au/page", false),
    ] {
        let harness = Harness::new(vec![timeout()]);
        let (failures, warnings) = harness.run(|c| {
            let failures = c
                .check_hrefs("page.html", &strings(&[href]), false)
                .unwrap();
            (failures, c.warnings.clone())
        });
        let expected = vec![format!("page.html: {href} -> timed out")];
        if warned {
            assert!(failures.is_empty(), "{failures:?}");
            assert_eq!(warnings, expected);
        } else {
            assert_eq!(failures, expected);
            assert!(warnings.is_empty(), "{warnings:?}");
        }
    }
    // A dead page on the same host still fails.
    let harness = Harness::new(vec![http(404)]);
    let failures = harness.run(|c| {
        c.check_hrefs(
            "page.html",
            &strings(&["https://www.fairwork.gov.au/page"]),
            false,
        )
        .unwrap()
    });
    assert_eq!(
        failures,
        vec!["page.html: https://www.fairwork.gov.au/page -> HTTP 404"]
    );
}

#[test]
fn a_missing_gov_au_page_is_asked_again_once_and_other_hosts_are_not() {
    let gov = "https://qro.qld.gov.au/land-tax/calculate/absentee/";
    let back = Harness::new(vec![http(404), ok(200, gov, "")]);
    back.run(|c| assert_eq!(c.fetch_final_url(gov).unwrap().0, 200));
    assert_eq!((back.requests().len(), back.sleeps()), (2, vec![60.0]));

    for (url, requests, sleeps) in [
        (gov, 2, vec![60.0]),
        ("https://example.com/missing", 1, vec![]),
        ("https://gov.au.example.com/missing", 1, vec![]),
    ] {
        let gone = Harness::new(vec![http(404)]);
        gone.run(|c| {
            let error = c.fetch_final_url(url).unwrap_err();
            assert!(matches!(error, NetError::Http { code: 404, .. }), "{url}");
        });
        assert_eq!(
            (gone.requests().len(), gone.sleeps()),
            (requests, sleeps),
            "{url}"
        );
    }
}

#[test]
fn unanswered_archive_snapshots_warn_only_on_pull_requests() {
    let snapshot = "https://web.archive.org/web/2026/https://example.com/page";
    let refused = || Err(NetError::Url("Connection refused (os error 111)".into()));
    for (href, answer, inconclusive, shown) in [
        (
            snapshot,
            refused(),
            true,
            "<urlopen error Connection refused (os error 111)>",
        ),
        (
            snapshot,
            Err(NetError::Url("failed to lookup address information".into())),
            true,
            "<urlopen error failed to lookup address information>",
        ),
        (snapshot, http(404), false, "HTTP 404"),
        // Only archive.org snapshots: a refusal elsewhere stays a failure.
        (
            "https://example.com/page",
            refused(),
            false,
            "<urlopen error Connection refused (os error 111)>",
        ),
    ] {
        for warn in [false, true] {
            let harness = Harness::new(vec![answer.clone()]);
            let (failures, warnings) = harness.run(|c| {
                c.transient_warnings = warn;
                let failures = c
                    .check_hrefs("page.html", &strings(&[href]), false)
                    .unwrap();
                (failures, c.warnings.clone())
            });
            let expected = vec![format!("page.html: {href} -> {shown}")];
            if warn && inconclusive {
                assert!(failures.is_empty(), "{failures:?}");
                assert_eq!(warnings, expected);
            } else {
                assert_eq!(failures, expected, "{href} warn={warn}");
                assert!(warnings.is_empty(), "{warnings:?}");
            }
        }
    }
}

#[test]
fn transient_own_repository_links_keep_strict_identity_and_archive_lookups() {
    let href = "https://github.com/ryanduguid/Ozzit";
    for (verdict, failure) in [
        (Ok(false), None),
        (Ok(true), Some("ryanduguid/ozzit is archived")),
        (
            Err("renamed".to_owned()),
            Some("archived lookup failed: renamed"),
        ),
    ] {
        let harness = Harness::new(vec![http(503)]);
        let (failures, warnings) = harness.run(|c| {
            c.transient_warnings = true;
            c.lookup_hook = Some(Box::new(move |_| verdict.clone()));
            let failures = c
                .check_hrefs("page.html", &strings(&[href]), false)
                .unwrap();
            (failures, c.warnings.clone())
        });
        assert_eq!(warnings, [format!("page.html: {href} -> HTTP 503")]);
        match failure {
            None => assert!(failures.is_empty(), "{failures:?}"),
            Some(text) => {
                assert_eq!(failures.len(), 1, "{failures:?}");
                assert!(failures[0].contains(text), "{failures:?}");
            }
        }
    }
}

#[test]
fn response_body_timeouts_are_timeouts() {
    use site_tools::check_links::net_error;
    for timeout in [ureq::Timeout::RecvBody, ureq::Timeout::Global] {
        assert_eq!(
            net_error(ureq::Error::Timeout(timeout)),
            NetError::Timeout("timed out".into())
        );
    }
    assert!(matches!(
        net_error(ureq::Error::HostNotFound),
        NetError::Url(_)
    ));
}

#[test]
fn transient_warning_annotations_escape_workflow_command_characters() {
    use site_tools::check_links::annotation;
    assert_eq!(
        annotation("a.html: https://x.test/a%20b -> HTTP 503\r\nnext"),
        "a.html: https://x.test/a%2520b -> HTTP 503%0D%0Anext"
    );
}

/// crates.io answers 404 unless the request accepts a web page.
#[test]
fn a_page_is_asked_for_as_a_web_page() {
    let harness = Harness::new(vec![ok(200, "https://crates.io/crates/gst-review", "")]);
    harness.run(|c| {
        c.fetch_final_url("https://crates.io/crates/gst-review")
            .unwrap()
    });
    let headers = harness.script.borrow().headers[0].clone();
    assert!(headers.contains(&("Accept".into(), "text/html,*/*;q=0.8".into())));
}
