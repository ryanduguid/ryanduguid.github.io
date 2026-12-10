// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! scripts/test_check_links.py: deterministic transport tests for the link checker.
use site_tools::check_links::{
    Checker, Clock, NetError, Opened, Opener, github_blob_raw_url, is_release_asset_redirect,
    is_sign_in_redirect, own_repository, refused_the_runner,
};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::rc::Rc;

/// Answers in order (the last repeating), recording each requested URL and its headers.
#[derive(Default)]
struct Script {
    answers: VecDeque<Result<Opened, NetError>>,
    requests: Vec<String>,
    headers: Vec<Vec<(String, String)>>,
}

struct Stub(Rc<RefCell<Script>>);

impl Opener for Stub {
    fn open(&mut self, url: &str, headers: &[(&str, String)]) -> Result<Opened, NetError> {
        let mut script = self.0.borrow_mut();
        script.requests.push(url.to_owned());
        script.headers.push(
            headers
                .iter()
                .map(|(k, v)| ((*k).to_owned(), v.clone()))
                .collect(),
        );
        if script.answers.len() > 1 {
            script.answers.pop_front().unwrap()
        } else {
            script.answers.front().cloned().expect("an answer")
        }
    }
}

#[derive(Default)]
struct FakeClock {
    sleeps: Vec<f64>,
    now: f64,
}

struct ClockRef(Rc<RefCell<FakeClock>>);

impl Clock for ClockRef {
    fn sleep(&mut self, seconds: f64) {
        self.0.borrow_mut().sleeps.push(seconds);
    }

    fn now(&mut self) -> f64 {
        self.0.borrow().now
    }
}

fn ok(status: u16, url: &str, body: &str) -> Result<Opened, NetError> {
    Ok(Opened {
        status,
        url: url.into(),
        body: body.as_bytes().to_vec(),
    })
}

fn http(code: u16) -> Result<Opened, NetError> {
    Err(NetError::Http {
        code,
        reason: "Error".into(),
        retry_after: None,
    })
}

fn http_retry(code: u16, header: Option<&str>) -> Result<Opened, NetError> {
    Err(NetError::Http {
        code,
        reason: "limited".into(),
        retry_after: header.map(str::to_owned),
    })
}

const API_OK: &str = r#"{"full_name": "ryanduguid/Ozzit", "archived": false}"#;

struct Harness {
    script: Rc<RefCell<Script>>,
    clock: Rc<RefCell<FakeClock>>,
    printed: Rc<RefCell<Vec<String>>>,
}

impl Harness {
    fn new(answers: Vec<Result<Opened, NetError>>) -> Self {
        Harness {
            script: Rc::new(RefCell::new(Script {
                answers: answers.into(),
                ..Default::default()
            })),
            clock: Rc::new(RefCell::new(FakeClock::default())),
            printed: Rc::new(RefCell::new(Vec::new())),
        }
    }

    fn with<T>(&self, root: PathBuf, f: impl FnOnce(&mut Checker) -> T) -> T {
        let mut opener = Stub(self.script.clone());
        let mut clock = ClockRef(self.clock.clone());
        let printed = self.printed.clone();
        let mut out = move |line: &str| printed.borrow_mut().push(line.to_owned());
        let mut checker = Checker::new(root, &mut opener, &mut clock, &mut out);
        f(&mut checker)
    }

    fn run<T>(&self, f: impl FnOnce(&mut Checker) -> T) -> T {
        self.with(PathBuf::from("."), f)
    }

    fn requests(&self) -> Vec<String> {
        self.script.borrow().requests.clone()
    }

    fn sleeps(&self) -> Vec<f64> {
        self.clock.borrow().sleeps.clone()
    }
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| (*s).to_owned()).collect()
}

#[test]
fn github_blob_server_error_uses_exact_direct_file_within_retry_budget() {
    for tail in [
        "main/LICENSE",
        "cb1aaf45198fc7e8083936b398de7b4cf052d992/docs/case.md#review",
        "payday-super-checker/v0.1.6/packages/payday-super-checker/workbook.xlsx",
    ] {
        let href = format!("https://github.com/ryanduguid/australian-accounting/blob/{tail}");
        let direct = format!(
            "https://raw.githubusercontent.com/ryanduguid/australian-accounting/{}",
            tail.split('#').next().unwrap()
        );
        let harness = Harness::new(vec![http(503), ok(200, &direct, "")]);
        let looked = Rc::new(RefCell::new(Vec::new()));
        let seen = looked.clone();
        let failures = harness.run(|c| {
            c.lookup_hook = Some(Box::new(move |name: &str| {
                seen.borrow_mut().push(name.to_owned());
                Ok(false)
            }));
            c.check_hrefs("tools/index.html", std::slice::from_ref(&href), false)
                .unwrap()
        });
        assert!(failures.is_empty(), "{failures:?}");
        assert_eq!(harness.requests(), vec![href.clone(), direct.clone()]);
        assert_eq!(harness.sleeps(), vec![1.0]);
        assert_eq!(*looked.borrow(), vec!["australian-accounting".to_owned()]);
    }
}

#[test]
fn direct_file_rejects_redirects_and_non_success_statuses() {
    let href = "https://github.com/ryanduguid/Ozzit/blob/v3.4.2/src/Financial.txt";
    let direct = "https://raw.githubusercontent.com/ryanduguid/Ozzit/v3.4.2/src/Financial.txt";
    for (status, final_url) in [
        (200, direct.replace("v3.4.2", "main")),
        (200, direct.replace("Financial.txt", "Dates.txt")),
        (200, direct.replace("/Ozzit/", "/renamed/")),
        (200, direct.replace("/ryanduguid/", "/another-owner/")),
        (200, direct.replace("https:", "http:")),
        (
            200,
            direct.replace("raw.githubusercontent.com", "example.invalid"),
        ),
        (200, format!("{direct}?signature=synthetic-value")),
        (200, href.replace("v3.4.2", "main")),
        (302, direct.to_owned()),
    ] {
        let harness = Harness::new(vec![http(503), ok(status, &final_url, "")]);
        let error = harness
            .run(|c| c.fetch_final_url(href))
            .unwrap_err()
            .to_string();
        assert!(error.contains("exact HTTPS target"), "{error}");
        assert!(!error.contains("synthetic-value"));
    }
}

#[test]
fn direct_file_errors_fail_with_the_shared_attempt_and_wait_limits() {
    let href = "https://github.com/ryanduguid/Ozzit/blob/v3.4.2/missing.txt";
    let direct = "https://raw.githubusercontent.com/ryanduguid/Ozzit/v3.4.2/missing.txt";
    for (status, count, waits) in [
        (404, 2, vec![1.0]),
        (429, 5, vec![1.0, 2.0, 4.0, 8.0]),
        (503, 5, vec![1.0, 2.0, 4.0, 8.0]),
    ] {
        let mut answers = vec![http(503)];
        answers.extend((1..count).map(|_| http(status)));
        let harness = Harness::new(answers);
        let error = harness.run(|c| c.fetch_final_url(href)).unwrap_err();
        assert!(
            matches!(error, NetError::Http { code, .. } if code == if count == 1 { 503 } else { status })
        );
        let mut expected = vec![href.to_owned()];
        expected.extend((1..count).map(|_| direct.to_owned()));
        assert_eq!(harness.requests(), expected);
        assert_eq!(harness.sleeps(), waits);
    }
}

#[test]
fn file_fallback_keeps_repository_identity_archive_and_lookup_failure_checks() {
    let href = "https://github.com/ryanduguid/Ozzit/blob/v3.4.2/src/Financial.txt";
    let direct = "https://raw.githubusercontent.com/ryanduguid/Ozzit/v3.4.2/src/Financial.txt";
    for (verdict, message) in [
        (Ok(true), "is archived"),
        (Err("renamed repository".to_owned()), "lookup failed"),
        (
            Err("<urlopen error unavailable API>".to_owned()),
            "lookup failed",
        ),
    ] {
        let harness = Harness::new(vec![]);
        let failures = harness.run(|c| {
            c.fetch_hook = Some(Box::new(move |_| Ok((200, direct.to_owned()))));
            c.lookup_hook = Some(Box::new(move |_| verdict.clone()));
            c.check_hrefs("tools/index.html", &[href.to_owned()], false)
                .unwrap()
        });
        assert_eq!(failures.len(), 1);
        assert!(failures[0].contains(message), "{failures:?}");
    }
}

#[test]
fn fallback_scope_excludes_other_routes_owners_and_initial_client_errors() {
    for href in [
        "https://github.com/ryanduguid/Ozzit/tree/v3.4.2/src",
        "https://github.com/ryanduguid/Ozzit/releases/tag/v3.4.2",
        "https://github.com/another-owner/Ozzit/blob/main/README.md",
        "https://github.com.example.invalid/ryanduguid/Ozzit/blob/main/README.md",
        "http://github.com/ryanduguid/Ozzit/blob/main/README.md",
        "https://github.com/ryanduguid/Ozzit/blob/main/README.md?plain=1",
        "https://github.com/ryanduguid/Ozzit/blob/main/../README.md",
    ] {
        let harness = Harness::new(vec![http(503)]);
        assert!(harness.run(|c| c.fetch_final_url(href)).is_err());
        assert_eq!(harness.requests(), vec![href.to_owned(); 5]);
    }
    let href = "https://github.com/ryanduguid/Ozzit/blob/main/README.md";
    for answer in [
        http(403),
        http(404),
        http(429),
        Err(NetError::Url("transport failure".into())),
    ] {
        let harness = Harness::new(vec![answer]);
        assert!(harness.run(|c| c.fetch_final_url(href)).is_err());
        assert!(harness.requests().iter().all(|r| r == href));
    }
}

#[test]
fn http_errors_and_successful_responses() {
    for archived in [false, true] {
        for (status, attempts) in [(403, 1), (504, 5), (999, 1)] {
            let harness = Harness::new(vec![http(status)]);
            let shown = harness.run(|c| {
                if archived {
                    c.fetch_repository_archived("Ozzit").unwrap_err()
                } else {
                    c.fetch_final_url("https://example.com")
                        .unwrap_err()
                        .to_string()
                }
            });
            assert!(shown.contains(&format!("HTTP Error {status}")), "{shown}");
            assert_eq!(harness.requests().len(), attempts);
        }
        let harness = Harness::new(vec![ok(200, "https://example.com/final", API_OK)]);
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
        assert_eq!(harness.requests().len(), 1);
        assert!(harness.sleeps().is_empty());
    }
    let harness = Harness::new(vec![ok(200, "", "invalid json")]);
    let error = harness
        .run(|c| c.fetch_repository_archived("Ozzit"))
        .unwrap_err();
    assert!(error.contains("Expecting value"), "{error}");
    assert_eq!(harness.requests().len(), 1);
}

#[test]
fn release_download_checks_canonical_repository_identity() {
    let download = "https://github.com/ryanduguid/Ozzit/releases/download/v3.4.2/ozzit.xlsx";
    for full_name in [
        r#""ryanduguid/renamed""#,
        r#""another-owner/Ozzit""#,
        "null",
        r#""RYANDUGUID/ozzit""#,
    ] {
        let body = format!(r#"{{"full_name": {full_name}, "archived": false}}"#);
        let harness = Harness::new(vec![ok(200, "", &body)]);
        let failures = harness.run(|c| {
            c.fetch_hook = Some(Box::new(|_| {
                Ok((
                    200,
                    "https://release-assets.githubusercontent.com/asset".into(),
                ))
            }));
            c.check_hrefs("tools/ozzit/index.html", &[download.to_owned()], false)
                .unwrap()
        });
        if full_name == r#""RYANDUGUID/ozzit""# {
            assert!(failures.is_empty(), "{failures:?}");
        } else {
            assert_eq!(failures.len(), 1);
            assert!(failures[0].contains("lookup failed"));
        }
    }
}

#[test]
fn pinned_release_download_accepts_only_github_asset_hosts() {
    let download = "https://github.com/ryanduguid/Ozzit/releases/download/v3.4.2/ozzit.xlsx";
    for host in [
        "release-assets.githubusercontent.com",
        "objects.githubusercontent.com",
    ] {
        let harness = Harness::new(vec![]);
        let failures = harness.run(|c| {
            c.fetch_hook = Some(Box::new(move |_| {
                Ok((200, format!("https://{host}/asset")))
            }));
            c.lookup_hook = Some(Box::new(|_| Ok(false)));
            c.check_hrefs("tools/ozzit/index.html", &[download.to_owned()], false)
                .unwrap()
        });
        assert!(failures.is_empty(), "{failures:?}");
    }
    for final_url in [
        "http://release-assets.githubusercontent.com/asset",
        "https://release-assets.githubusercontent.com.example.invalid/asset",
        "https://example.invalid/asset",
        "https://github.com/ryanduguid/renamed/releases/download/v3.4.2/ozzit.xlsx",
    ] {
        assert!(
            !is_release_asset_redirect(download, final_url),
            "{final_url}"
        );
    }
    assert!(!is_release_asset_redirect(
        "https://github.com/ryanduguid/Ozzit/blob/main/README.md",
        "https://release-assets.githubusercontent.com/asset"
    ));
}

#[test]
fn only_the_sign_in_page_for_the_same_issue_form_is_accepted() {
    let form = "https://github.com/ryanduguid/ryanduguid.github.io/issues/new?template=content_correction.yml";
    let sign_in = "https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Fryanduguid%2Fryanduguid.github.io%2Fissues%2Fnew%3Ftemplate%3Dcontent_correction.yml";
    assert!(is_sign_in_redirect(form, sign_in));
    let harness = Harness::new(vec![]);
    let failures = harness.run(|c| {
        c.fetch_hook = Some(Box::new(move |_| Ok((200, sign_in.into()))));
        c.lookup_hook = Some(Box::new(|_| Ok(false)));
        c.check_hrefs("contact/index.html", &strings(&[form]), false)
            .unwrap()
    });
    assert!(failures.is_empty(), "{failures:?}");
    for final_url in [
        "https://github.com/login",
        "https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Fryanduguid%2Frenamed%2Fissues%2Fnew",
        "http://github.com/login?return_to=x",
        "https://github.com.example.invalid/login",
    ] {
        assert!(!is_sign_in_redirect(form, final_url), "{final_url}");
    }
    assert!(!is_sign_in_redirect(
        "https://github.com/ryanduguid/Ozzit",
        "https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Fryanduguid%2FOzzit"
    ));
}

#[test]
fn unexpected_redirect_omits_the_query_from_diagnostics() {
    let harness = Harness::new(vec![]);
    let failures = harness.run(|c| {
        c.fetch_hook = Some(Box::new(|_| {
            Ok((
                200,
                "https://example.invalid/asset?signature=synthetic-value".into(),
            ))
        }));
        c.check_hrefs(
            "tools/ozzit/index.html",
            &strings(&["https://github.com/ryanduguid/Ozzit"]),
            false,
        )
        .unwrap()
    });
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("rename redirect"));
    assert!(!failures[0].contains("synthetic-value"));
}

#[test]
fn manual_resource_checks_are_exact_and_ci_only() {
    let manual = strings(&[
        "https://www.sbr.gov.au/",
        "https://softwaredevelopers.ato.gov.au/SuperStreamStandard",
        "https://www.abr.gov.au/business-super-funds-charities/applying-abn",
        "https://www.fairwork.gov.au/ending-employment/final-pay",
        "https://www.tpb.gov.au/public-register",
    ]);
    let other: Vec<String> = manual.iter().map(|u| format!("{u}missing")).collect();
    for actions in [true, false] {
        let harness = Harness::new(vec![]);
        let fetched = Rc::new(RefCell::new(Vec::new()));
        let record = fetched.clone();
        let all: Vec<String> = manual.iter().chain(&other).cloned().collect();
        let failures = harness.run(|c| {
            c.actions = actions;
            c.fetch_hook = Some(Box::new(move |url| {
                record.borrow_mut().push(url.to_owned());
                Err(NetError::Url("unavailable".into()))
            }));
            c.check_hrefs("tools/index.html", &all, false).unwrap()
        });
        let expected = if actions { other.clone() } else { all.clone() };
        assert_eq!(*fetched.borrow(), expected);
        assert_eq!(failures.len(), expected.len());
        if actions {
            let notices: Vec<String> = harness
                .printed
                .borrow()
                .iter()
                .filter(|l| l.contains("manual verification"))
                .cloned()
                .collect();
            assert_eq!(notices.len(), 5);
        }
    }
}

#[test]
fn linkedin_runner_exception_keeps_local_and_other_profile_404s() {
    let current = "https://www.linkedin.com/in/ryan-duguid";
    let other = format!("{current}-missing");
    for actions in [true, false] {
        let harness = Harness::new(vec![]);
        let fetched = Rc::new(RefCell::new(Vec::new()));
        let record = fetched.clone();
        let failures = harness.run(|c| {
            c.actions = actions;
            c.fetch_hook = Some(Box::new(move |url| {
                record.borrow_mut().push(url.to_owned());
                Err(NetError::Http {
                    code: 404,
                    reason: "Not Found".into(),
                    retry_after: None,
                })
            }));
            c.check_hrefs(
                "about/index.html",
                &[current.to_owned(), other.clone()],
                false,
            )
            .unwrap()
        });
        let expected = if actions {
            vec![other.clone()]
        } else {
            vec![current.to_owned(), other.clone()]
        };
        assert_eq!(*fetched.borrow(), expected);
        assert_eq!(failures.len(), expected.len());
    }
}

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
fn transient_warnings_cover_only_exhausted_rate_limits_server_errors_and_timeouts() {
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
    // Any HTTP 403 from a .gov.au host, listed or not, or developer.xero.com, and
    // LinkedIn's 999: the answer says nothing of the page.
    for (href, code) in [
        ("https://www.ato.gov.au/a-page-never-checked-before", 403),
        ("https://www.sro.tas.gov.au/land-tax", 403),
        ("https://developer.xero.com/pricing", 403),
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

/// check_site with every command recorded and none run.
#[derive(Default)]
struct Recorder {
    commands: Vec<Vec<String>>,
    event: Option<&'static str>,
    git: NoDiff,
    /// The first command replaces the binary, as `cargo test` replaces
    /// `target/debug/site-tools`; Linux then names it '<path> (deleted)'.
    replaced: bool,
    /// Commands ending with these fail, with exit codes 3, 4 and so on in this order.
    failing: &'static [&'static str],
    said: String,
}

/// A merge comparison that cannot be read, so `--ci` keeps the live checks.
#[derive(Default)]
struct NoDiff;

impl site_tools::check_site::Git for NoDiff {
    fn run(&mut self, _: &[&str], _: bool) -> Result<String, site_tools::check_site::GitError> {
        Err(site_tools::check_site::GitError::Called)
    }
}

impl site_tools::check_site::Host for Recorder {
    fn event(&self) -> Option<String> {
        self.event.map(str::to_owned)
    }
    fn git(&mut self) -> &mut dyn site_tools::check_site::Git {
        &mut self.git
    }
    fn exe(&self) -> String {
        if self.replaced && !self.commands.is_empty() {
            "site-tools (deleted)".into()
        } else {
            "site-tools".into()
        }
    }
    fn build(&mut self) -> Result<PathBuf, String> {
        Ok("unused".into())
    }
    fn checked(&mut self, _: &Path) -> Result<PathBuf, String> {
        Ok("unused-checked".into())
    }
    fn run(&mut self, argv: &[String], _: &Path, _: Option<&Path>) -> Result<i32, String> {
        self.commands.push(argv.to_vec());
        let line = argv.join(" ");
        Ok(self
            .failing
            .iter()
            .position(|end| line.ends_with(end))
            .map_or(0, |index| index as i32 + 3))
    }
    fn say(&mut self, text: &str) {
        self.said.push_str(text);
    }
}

#[test]
fn site_runner_reports_every_failed_check_in_one_run() {
    use site_tools::check_site::{AFTER_BUILD, BEFORE_BUILD, CHECKS, main_with};
    // A stale contracts date, a stale llms-full.txt, a live link refused by its host and a
    // Node suite after it are independent: each must surface.
    let mut host = Recorder {
        failing: &[
            "--test release",
            "build_llms_full --check",
            "site-tools check_links",
            "scripts/business-calculators.test.mjs",
        ],
        ..Recorder::default()
    };
    assert_eq!(main_with(Path::new("."), &[], &mut host), Ok(3));
    let ran = host.commands.len();
    assert_eq!(
        ran,
        BEFORE_BUILD.len() + AFTER_BUILD.len() + CHECKS.len(),
        "every check ran after the first failure"
    );
    let summary = host.said.split("site checks failed").nth(1).unwrap();
    assert!(
        summary.starts_with(&format!(": 4 of {}\n", CHECKS.len())),
        "{summary}"
    );
    assert!(summary.contains("exit 3: cargo test --locked"), "{summary}");
    for line in [
        "--test release\n",
        "exit 4: site-tools build_llms_full --check\n",
        "exit 5: site-tools check_links\n",
        "exit 6: node --test scripts/business-calculators.test.mjs\n",
    ] {
        assert!(summary.contains(line), "{summary}");
    }
    assert!(!host.said.contains("site checks passed"));

    // A step before the checked tree exists still stops the run.
    let mut host = Recorder {
        failing: &["build_ozzit_reference --check"],
        ..Recorder::default()
    };
    assert!(main_with(Path::new("."), &[], &mut host).is_err());
    assert_eq!(host.commands.len(), 2);
}

#[test]
fn site_runner_passes_link_modes_only_to_the_link_checker() {
    use site_tools::check_site::{CHECKS, Check, main_with};
    for (given, event, passed) in [
        (&[][..], None, &[][..]),
        (&["--offline"][..], None, &["--offline"][..]),
        (&[], Some("pull_request"), &[]),
        (&["--ci"], Some("pull_request"), &["--transient-warnings"]),
        (&["--ci"], Some("schedule"), &[]),
        (&["--ci"], Some("workflow_dispatch"), &[]),
        (&["--ci"], Some("push"), &["--offline"]),
        (&["--ci", "--offline"], Some("pull_request"), &["--offline"]),
    ] {
        let arguments = strings(given);
        let mut host = Recorder {
            commands: Vec::new(),
            event,
            replaced: false,
            ..Recorder::default()
        };
        assert_eq!(main_with(Path::new("."), &arguments, &mut host), Ok(0));
        let words = |items: &[&str]| items.iter().map(|w| (*w).to_owned()).collect::<Vec<_>>();
        // On Windows the suites build away from target/debug, which may hold the running tool.
        let cargo = |suite: &str| -> Vec<String> {
            let separate: &[&str] = if cfg!(windows) {
                &["--target-dir", "target/check-site"]
            } else {
                &[]
            };
            [
                &["cargo", "test", "--locked"][..],
                separate,
                &["--test", suite],
            ]
            .concat()
            .into_iter()
            .map(str::to_owned)
            .collect()
        };
        let mut expected = vec![
            words(&["site-tools", "build_calculator_examples", "--check"]),
            words(&["site-tools", "build_ozzit_reference", "--check"]),
            words(&["site-tools", "build_effective_life_pages", "--check"]),
            words(&["site-tools", "build_licence_page", "--check"]),
            words(&["node", "scripts/build-rates-changelog.mjs", "--check"]),
            words(&["node", "--test", "scripts/build-rates-changelog.test.mjs"]),
            cargo("build_site"),
            cargo("ci_link_selection"),
            cargo("publication"),
        ];
        for check in CHECKS {
            let mut argv = check.argv("site-tools");
            if *check == Check::Tool(&["check_links"]) {
                argv.extend(strings(passed));
            }
            expected.push(argv);
        }
        assert_eq!(host.commands, expected, "{arguments:?} {event:?}");
    }
}

#[test]
fn site_runner_keeps_the_tool_path_it_started_with() {
    use site_tools::check_site::{Host, main_with};
    let mut host = Recorder {
        commands: Vec::new(),
        event: None,
        replaced: true,
        ..Recorder::default()
    };
    assert_eq!(
        main_with(Path::new("."), &strings(&["--offline"]), &mut host),
        Ok(0)
    );
    assert_eq!(host.exe(), "site-tools (deleted)");
    let tools: Vec<&String> = host.commands.iter().map(|argv| &argv[0]).collect();
    assert!(tools.iter().any(|tool| *tool == "site-tools"));
    assert!(
        tools.iter().all(|tool| *tool != "site-tools (deleted)"),
        "{tools:?}"
    );
}

/// Answers per URL, the last repeating; an unknown URL times out. Each instance keeps
/// its own count, as each prefetch worker gets a fresh transport.
type Answer = Result<site_tools::check_links::Opened, site_tools::check_links::NetError>;

#[derive(Clone)]
struct Scripted {
    answers: std::sync::Arc<Vec<(String, Vec<Answer>)>>,
    served: std::collections::HashMap<String, usize>,
}

impl site_tools::check_links::Opener for Scripted {
    fn open(
        &mut self,
        url: &str,
        _: &[(&str, String)],
    ) -> Result<site_tools::check_links::Opened, site_tools::check_links::NetError> {
        let Some((_, list)) = self.answers.iter().find(|(u, _)| u == url) else {
            return Err(site_tools::check_links::NetError::Timeout(
                "timed out".into(),
            ));
        };
        let index = self.served.entry(url.to_owned()).or_insert(0);
        let answer = list[(*index).min(list.len() - 1)].clone();
        *index += 1;
        answer
    }
}

struct NoWait;

impl site_tools::check_links::Clock for NoWait {
    fn sleep(&mut self, _: f64) {}
    fn now(&mut self) -> f64 {
        1_700_000_000.0
    }
}

const BLOB: &str = "https://github.com/ryanduguid/Ozzit/blob/v3.4.2/src/Financial.txt";
const RAW: &str = "https://raw.githubusercontent.com/ryanduguid/Ozzit/v3.4.2/src/Financial.txt";

/// Successes, a 503 and 429 retried to success, a 404, a transport failure, and a
/// GitHub file whose 500 falls back to its raw copy.
fn scripted_answers() -> std::sync::Arc<Vec<(String, Vec<Answer>)>> {
    use site_tools::check_links::{NetError, Opened};
    let ok = |url: &str| -> Answer {
        Ok(Opened {
            status: 200,
            url: url.into(),
            body: Vec::new(),
        })
    };
    let http = |code: u16| -> Answer {
        Err(NetError::Http {
            code,
            reason: "Error".into(),
            retry_after: None,
        })
    };
    std::sync::Arc::new(vec![
        (
            "https://example.com/a".into(),
            vec![ok("https://example.com/a")],
        ),
        (
            "https://example.com/b".into(),
            vec![http(503), http(429), ok("https://example.com/final")],
        ),
        ("https://example.com/c".into(), vec![http(404)]),
        (
            "https://example.com/d".into(),
            vec![Err(NetError::Url("transport failure".into()))],
        ),
        (BLOB.into(), vec![http(500)]),
        (RAW.into(), vec![ok(RAW)]),
    ])
}

/// Links in page order, with a same-origin link, an unanswered URL and a repeat.
fn prefetch_hrefs() -> Vec<String> {
    [
        "https://example.com/a",
        "https://example.com/b",
        "/",
        "https://example.com/c",
        BLOB,
        "https://example.com/d",
        "https://example.com/never-answered",
        "https://example.com/b",
    ]
    .iter()
    .map(|h| (*h).to_owned())
    .collect()
}

/// The failures and printed lines of one pass over `hrefs`.
fn report(
    root: &Path,
    answers: &std::sync::Arc<Vec<(String, Vec<Answer>)>>,
    hrefs: &[String],
    prefetched: site_tools::check_links::Prefetched,
) -> (Vec<String>, Vec<String>) {
    let mut opener = Scripted {
        answers: answers.clone(),
        served: Default::default(),
    };
    let mut clock = NoWait;
    let mut printed = Vec::new();
    let mut out = |line: &str| printed.push(line.to_owned());
    let mut checker = site_tools::check_links::Checker::new(
        root.to_path_buf(),
        &mut opener,
        &mut clock,
        &mut out,
    );
    checker.prefetched = prefetched;
    let failures = checker.check_hrefs("page.html", hrefs, false).unwrap();
    drop(checker);
    (failures, printed)
}

#[test]
fn prefetched_links_report_exactly_as_the_sequential_pass() {
    use site_tools::check_links::{Clock, Opener, Prefetched, fetch_targets, prefetch};
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let answers = scripted_answers();
    let hrefs = prefetch_hrefs();
    let sequential = report(root, &answers, &hrefs, Prefetched::new());
    let targets = fetch_targets(&hrefs, false);
    assert!(
        !targets.iter().any(|t| t == "/"),
        "same-origin links are not fetched"
    );
    let transport = || {
        (
            Box::new(Scripted {
                answers: answers.clone(),
                served: Default::default(),
            }) as Box<dyn Opener>,
            Box::new(NoWait) as Box<dyn Clock>,
        )
    };
    let replayed = report(root, &answers, &hrefs, prefetch(root, targets, &transport));
    assert_eq!(replayed, sequential);
    let lines = &sequential.1;
    assert!(
        lines
            .iter()
            .any(|l| l.starts_with("retry 1/4 https://example.com/b"))
    );
    assert!(lines.iter().any(|l| l.starts_with("GitHub file fallback")));
}

/// GitHub API answers: a live repository, an archived one behind a 503, and one
/// transferred elsewhere; a fourth name gets no answer.
fn verdict_answers() -> std::sync::Arc<Vec<(String, Vec<Answer>)>> {
    use site_tools::check_links::{NetError, Opened};
    let api = |name: &str| format!("https://api.github.com/repos/ryanduguid/{name}");
    let body = |text: &str| -> Answer {
        Ok(Opened {
            status: 200,
            url: String::new(),
            body: text.as_bytes().to_vec(),
        })
    };
    let busy: Answer = Err(NetError::Http {
        code: 503,
        reason: "Service Unavailable".into(),
        retry_after: None,
    });
    std::sync::Arc::new(vec![
        (
            api("Ozzit"),
            vec![body(
                r#"{"full_name": "ryanduguid/Ozzit", "archived": false}"#,
            )],
        ),
        (
            api("old"),
            vec![
                busy,
                body(r#"{"full_name": "ryanduguid/old", "archived": true}"#),
            ],
        ),
        (
            api("moved"),
            vec![body(r#"{"full_name": "someone/else", "archived": false}"#)],
        ),
    ])
}

/// The verdicts and printed lines of looking up each name in turn.
fn lookups(
    root: &Path,
    answers: &std::sync::Arc<Vec<(String, Vec<Answer>)>>,
    names: &[String],
    prefetched: site_tools::check_links::PrefetchedVerdicts,
) -> (Vec<Result<bool, String>>, Vec<String>) {
    let mut opener = Scripted {
        answers: answers.clone(),
        served: Default::default(),
    };
    let mut clock = NoWait;
    let mut printed = Vec::new();
    let mut out = |line: &str| printed.push(line.to_owned());
    let mut checker = site_tools::check_links::Checker::new(
        root.to_path_buf(),
        &mut opener,
        &mut clock,
        &mut out,
    );
    checker.prefetched_verdicts = prefetched;
    let verdicts = names
        .iter()
        .map(|n| checker.repository_is_archived(n))
        .collect();
    drop(checker);
    (verdicts, printed)
}

#[test]
fn prefetched_archive_verdicts_replay_exactly() {
    use site_tools::check_links::{Clock, Opener, PrefetchedVerdicts, prefetch_verdicts};
    let answers = verdict_answers();
    let names: Vec<String> = ["Ozzit", "old", "moved", "missing", "old"]
        .iter()
        .map(|n| (*n).to_owned())
        .collect();
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let sequential = lookups(root, &answers, &names, PrefetchedVerdicts::new());
    let transport = || {
        (
            Box::new(Scripted {
                answers: answers.clone(),
                served: Default::default(),
            }) as Box<dyn Opener>,
            Box::new(NoWait) as Box<dyn Clock>,
        )
    };
    let prefetched = prefetch_verdicts(root, names[..4].to_vec(), &transport, None);
    assert_eq!(lookups(root, &answers, &names, prefetched), sequential);
    assert_eq!(sequential.0[1], Ok(true));
    assert!(sequential.1.iter().any(|l| l.starts_with("retry 1/4 old")));
}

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
fn tools_site() -> tempfile::TempDir {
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
    let cases: [(&str, Option<&str>); 10] = [
        ("missing.html", Some("no file")),
        ("#missing", Some("no element")),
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
        let harness = Harness::new(vec![]);
        let fetched = Rc::new(RefCell::new(Vec::new()));
        let (failures, links, skipped) = harness.with(dir.path().to_path_buf(), |c| {
            let log = fetched.clone();
            c.fetch_hook = Some(Box::new(move |url| {
                log.borrow_mut().push(url.to_owned());
                Ok((status, "https://example.org/index.html".into()))
            }));
            c.lookup_hook = Some(Box::new(|_| panic!("no own repository here")));
            let failures = c.check_hrefs("index.html", &hrefs, offline).unwrap();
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

/// A spelling a browser would repair fails its page as written, before any disk lookup or
/// fetch; plain spellings around it still resolve.
#[test]
fn odd_spellings_are_refused_not_repaired() {
    const SLASH: &str = "a backslash, which a browser reads as a slash";
    const HOST: &str = "no host after the scheme or //";
    const EMPTY: &str = "an empty path segment (//)";
    const SPACE: &str = "a tab, a newline, or a space or control character at either end";
    const HOSTNAME: &str = "a host that is not plain ASCII, which a browser may rewrite";
    // Every target a repair could name exists, so only the refusal can fail the link.
    let dir = tempfile::tempdir().unwrap();
    for rel in ["x.html", "a/x.html", "b/x.html", "example.org/a"] {
        let path = dir.path().join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "<h1>X</h1>").unwrap();
    }
    let mut wrong = Vec::new();
    for (href, odd) in [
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
    ] {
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
    let harness = Harness::new(vec![]);
    let fetched = Rc::new(RefCell::new(Vec::new()));
    let failures = harness.with(dir.path().to_path_buf(), |c| {
        let log = fetched.clone();
        c.fetch_hook = Some(Box::new(move |url| {
            log.borrow_mut().push(url.to_owned());
            Ok((200, url.to_owned()))
        }));
        c.lookup_hook = Some(Box::new(|_| panic!("no own repository here")));
        c.check_hrefs("index.html", &hrefs, false).unwrap()
    });
    assert_eq!(*fetched.borrow(), strings(&external));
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
fn retired_names_fail_and_depreciation_pages_keep_their_dashes() {
    let dir = tempfile::tempdir().unwrap();
    let plain = dir.path().join("index.html");
    std::fs::write(&plain, "<p>CharlesHenryWickens \u{2014} gone</p>").unwrap();
    let quoted = dir
        .path()
        .join("tools/depreciation-rates/asset/example/index.html");
    std::fs::create_dir_all(quoted.parent().unwrap()).unwrap();
    std::fs::write(&quoted, "<p>Plant \u{2014} and \u{2013} equipment</p>").unwrap();
    let harness = Harness::new(vec![]);
    let (plain_failures, quoted_failures) = harness.with(dir.path().to_path_buf(), |c| {
        (
            c.check_file(&plain, true).unwrap(),
            c.check_file(&quoted, true).unwrap(),
        )
    });
    assert_eq!(
        plain_failures,
        [
            "index.html: retired repository name: CharlesHenryWickens",
            "index.html: em dash present"
        ]
    );
    assert!(quoted_failures.is_empty(), "{quoted_failures:?}");
}

#[test]
fn a_dash_passes_only_inside_a_cited_title() {
    use site_tools::check_links::uncited;
    let title = "<cite>Treasury Laws Amendment (Making Multinationals Pay Their Fair Share\u{2014}Integrity and Transparency) Act 2024</cite>";
    assert_eq!(
        uncited(&format!("<p>See {title}.</p>")),
        "<p>See <cite></cite>.</p>"
    );
    assert_eq!(
        uncited(
            "<cite class=\"act\">A\u{2013}B</cite> and <CITE><a href=\"/act\">C\u{2014}D</a></CITE>"
        ),
        "<cite class=\"act\"></cite> and <CITE><a href=\"/act\"></a></CITE>"
    );
    assert_eq!(
        uncited("ATO\u{2019}s <cite>A\u{2014}B</cite>\r\n<cite>C\u{2013}D</cite>."),
        "ATO\u{2019}s <cite></cite>\r\n<cite></cite>."
    );
    assert_eq!(
        uncited("<cite>Outer \u{2014} <cite>Inner \u{2013} 1</cite> \u{2014} 2</cite>"),
        "<cite><cite></cite></cite>"
    );
    assert_eq!(
        uncited("<cite><em>Part\u{2014}A</em><br>Section\u{2013}1<br/><wbr>end</cite>"),
        "<cite><em></em><br><br/><wbr></cite>"
    );

    let unclosed = "<cite>A \u{2014} b";
    assert_eq!(uncited(unclosed), unclosed);
    let unclosed_before_cited = format!("<p><cite>unclosed \u{2014} prose</p><p>{title}</p>");
    assert_eq!(
        uncited(&unclosed_before_cited),
        "<p><cite>unclosed \u{2014} prose</p><p><cite></cite></p>"
    );
    let crossed_block = "<p><cite>A \u{2014} B</p><p>C \u{2013} D</cite></p>";
    assert_eq!(uncited(crossed_block), crossed_block);
    let crossed_start_block = "<cite>A\u{2014}B<div>C</div>D\u{2013}E</cite>";
    assert_eq!(uncited(crossed_start_block), crossed_start_block);
    let crossed_void = "<cite>A\u{2014}B<hr/>C\u{2013}D</cite>";
    assert_eq!(uncited(crossed_void), crossed_void);
    let mismatched_cite = "<cite><em>A\u{2014}B</cite></em>";
    assert_eq!(uncited(mismatched_cite), mismatched_cite);
    let misnested_phrasing = "<cite><em>A\u{2014}B<span>C</em></span></cite>";
    assert_eq!(uncited(misnested_phrasing), misnested_phrasing);
    let stray_phrasing_close = "<cite>A\u{2014}B</em></cite>";
    assert_eq!(uncited(stray_phrasing_close), stray_phrasing_close);
    let stray_close = "<p>A \u{2014} B</cite></p>";
    assert_eq!(uncited(stray_close), stray_close);

    let dir = tempfile::tempdir().unwrap();
    let write_page = |name: &str, body: &str| {
        let path = dir.path().join(name);
        std::fs::write(&path, body).unwrap();
        path
    };
    let cited = write_page(
        "cited.html",
        &format!(
            "<p>Under {title} and <cite><em>Determination</em><br>Part\u{2013}2017</cite>.</p>"
        ),
    );
    let unquoted = write_page("unquoted.html", "<p>Body prose \u{2014} not cited</p>");
    let outside = write_page("outside.html", &format!("<p>{title} \u{2013} in force</p>"));
    let unmatched = write_page(
        "unmatched.html",
        &format!("<p><cite>Unclosed \u{2014} prose</p><p>{title}</p>"),
    );
    let crossed = write_page("crossed.html", crossed_block);
    let crossed_hr = write_page("crossed-hr.html", crossed_void);
    let mismatched = write_page("mismatched.html", mismatched_cite);
    let in_attr = write_page(
        "attr.html",
        "<cite title=\"Title\u{2014}Note\">Official Title</cite>",
    );
    let in_cite_comment = write_page(
        "cite-comment.html",
        "<cite>Official Title<!-- Draft\u{2014}Note --></cite>",
    );
    let in_script = write_page(
        "script.html",
        "<script type=\"application/ld+json\">{\"name\":\"<cite>Fake \u{2014} Act</cite>\"}</script>",
    );
    let in_style = write_page(
        "style.html",
        "<style>/* <cite>Fake \u{2014} Act</cite> */</style>",
    );
    let in_meta = write_page(
        "meta.html",
        "<meta name=\"description\" content=\"<cite>Fake \u{2014} Act</cite>\" />",
    );
    let in_comment = write_page(
        "comment.html",
        "<!-- <cite> --><p>Body \u{2014} prose</p><!-- </cite> -->",
    );

    let harness = Harness::new(vec![]);
    let results = harness.with(dir.path().to_path_buf(), |c| {
        [
            c.check_file(&cited, true).unwrap(),
            c.check_file(&unquoted, true).unwrap(),
            c.check_file(&outside, true).unwrap(),
            c.check_file(&unmatched, true).unwrap(),
            c.check_file(&crossed, true).unwrap(),
            c.check_file(&crossed_hr, true).unwrap(),
            c.check_file(&mismatched, true).unwrap(),
            c.check_file(&in_attr, true).unwrap(),
            c.check_file(&in_cite_comment, true).unwrap(),
            c.check_file(&in_script, true).unwrap(),
            c.check_file(&in_style, true).unwrap(),
            c.check_file(&in_meta, true).unwrap(),
            c.check_file(&in_comment, true).unwrap(),
        ]
    });
    assert!(results[0].is_empty(), "{:?}", results[0]);
    assert_eq!(results[1], ["unquoted.html: em dash present"]);
    assert_eq!(results[2], ["outside.html: en dash present"]);
    assert_eq!(results[3], ["unmatched.html: em dash present"]);
    assert_eq!(
        results[4],
        [
            "crossed.html: em dash present",
            "crossed.html: en dash present"
        ]
    );
    assert_eq!(
        results[5],
        [
            "crossed-hr.html: em dash present",
            "crossed-hr.html: en dash present"
        ]
    );
    assert_eq!(results[6], ["mismatched.html: em dash present"]);
    assert_eq!(results[7], ["attr.html: em dash present"]);
    assert_eq!(results[8], ["cite-comment.html: em dash present"]);
    assert_eq!(results[9], ["script.html: em dash present"]);
    assert_eq!(results[10], ["style.html: em dash present"]);
    assert_eq!(results[11], ["meta.html: em dash present"]);
    assert_eq!(results[12], ["comment.html: em dash present"]);
}

#[test]
fn malformed_and_self_closing_phrasing_cite_tags_keep_em_dashes() {
    use site_tools::check_links::uncited;

    let malformed_attr = "<p><cite><span title=\"A\u{2014}B></cite></p>";
    assert_eq!(uncited(malformed_attr), malformed_attr);

    let self_closing_em = "<p><cite><em/>A\u{2014}B</cite></p>";
    assert_eq!(uncited(self_closing_em), self_closing_em);

    let with_br = "<p><cite>A<br/>B\u{2014}C</cite></p>";
    assert_eq!(uncited(with_br), "<p><cite><br/></cite></p>");

    let with_wbr = "<p><cite>A<wbr/>B\u{2014}C</cite></p>";
    assert_eq!(uncited(with_wbr), "<p><cite><wbr/></cite></p>");

    let literal_lt = "<p><cite>1 < 2: A\u{2014}B</cite></p>";
    assert_eq!(uncited(literal_lt), "<p><cite></cite></p>");

    let self_closing_script = "<script/><cite>A\u{2014}B</cite></script>";
    assert_eq!(uncited(self_closing_script), self_closing_script);

    let self_closing_style = "<style/><cite>A\u{2014}B</cite></style>";
    assert_eq!(uncited(self_closing_style), self_closing_style);

    let unclosed_script = "<script/><cite>A\u{2014}B</cite>";
    assert_eq!(uncited(unclosed_script), unclosed_script);

    let recovered_script =
        "<script/><cite>A\u{2014}B</cite></script><p><cite>C\u{2014}D</cite></p>";
    assert_eq!(
        uncited(recovered_script),
        "<script/><cite>A\u{2014}B</cite></script><p><cite></cite></p>"
    );

    let plaintext = "<plaintext/><cite>A\u{2014}B</cite></plaintext><p><cite>C\u{2014}D</cite></p>";
    assert_eq!(uncited(plaintext), plaintext);
}

#[test]
fn html5_raw_text_boundaries_hold_across_comments_attributes_and_all_tags() {
    use site_tools::check_links::uncited;

    // B2: --!> does not close a script escaped comment; <script> enters double-escaped state.
    for s in [
        "<script/><!--x--!><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!--x--!><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!--<script/>x</script><cite>A\u{2014}B</cite></script>",
        "<script><!--<script></script><cite>A\u{2014}B</cite>",
        "<script><!--<script><x>--y</script><cite>A\u{2014}B</cite></script>",
        "<script><!--</script a=\"x><cite>A\u{2014}B</cite>",
        "<script><!--x--><cite>A\u{2014}B</cite></script>",
        "<script><!--",
        "<script><!--<script>",
        "<script><!--x--><a/>",
    ] {
        assert_eq!(uncited(s), s, "unexempted script boundary failed: {s}");
    }

    // Script comments closed by -->, <!--> or <!---> return to normal script state.
    for s in [
        "<script><!--><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!---><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!--<script>--></script><cite>A\u{2014}B</cite>",
        "<script><!--<script</script><cite>A\u{2014}B</cite>",
        "<script><!--<x>--y</script><cite>A\u{2014}B</cite>",
        "<script><!--<script><x>--y</script></script><cite>A\u{2014}B</cite>",
        "<script><!--x--><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!--</script><cite>A\u{2014}B</cite>",
    ] {
        assert!(
            !uncited(s).contains('\u{2014}'),
            "expected cite dash to be stripped after script exit: {s}"
        );
    }

    // B3: non-script RAW_TEXT_TAGS ignore <!-- and close on the first matching end tag.
    for s in [
        "<style/><!--</style>--><cite>A\u{2014}B</cite>",
        "<style/><!--</style><cite>A\u{2014}B</cite>-->",
        "<style></style =x><cite>A\u{2014}B</cite>",
        "<style></style =\"a>\"><cite>A\u{2014}B</cite>",
        "<style></style a=\">\"><cite>A\u{2014}B</cite>",
        "<style></style a='>'/><cite>A\u{2014}B</cite>",
        "<style></style a=1/2><cite>A\u{2014}B</cite>",
        "<style></style a = \"x\" / b><cite>A\u{2014}B</cite>",
        "<style></style/x><cite>A\u{2014}B</cite>",
        "<style></style/><cite>A\u{2014}B</cite>",
        "<style></style a=><cite>A\u{2014}B</cite>",
        "<style></style a=unclosed><cite>A\u{2014}B</cite>",
        "<style></style a><cite>A\u{2014}B</cite>",
        "<style></style a =1 b><cite>A\u{2014}B</cite>",
        "<style></style a/x><cite>A\u{2014}B</cite>",
        "<style></style a b><cite>A\u{2014}B</cite>",
        "<style></style</style><cite>A\u{2014}B</cite>",
    ] {
        assert!(
            !uncited(s).contains('\u{2014}'),
            "expected cite dash stripped after </style>: {s}"
        );
    }

    for s in [
        "<style></style a=\"unclosed><cite>A\u{2014}B</cite>",
        "<style></style a='unclosed><cite>A\u{2014}B</cite>",
        "<style></style a=\"unclosed><cite>A\u{2014}B</cite></style>",
        "<style></style a",
        "<style></style a=",
        "<style></style a=unclosed",
        "<style></style =",
        "<style></style /",
        "<style></style ",
        "<style><cite>A\u{2014}B</cite>",
    ] {
        assert_eq!(uncited(s), s, "unclosed end tag must eat to EOF: {s}");
    }
    assert_eq!(uncited(""), "");

    for tag in [
        "script",
        "style",
        "xmp",
        "iframe",
        "noembed",
        "noframes",
        "textarea",
        "title",
        "plaintext",
    ] {
        for open in [format!("<{tag}>"), format!("<{tag}/>")] {
            let html =
                format!("{open}<cite>A\u{2014}B</cite></{tag}><p><cite>C\u{2013}D</cite></p>");
            let got = uncited(&html);
            if tag == "plaintext" {
                assert_eq!(got, html, "{open}");
            } else {
                assert!(got.contains("A\u{2014}B"), "{open}: {got}");
                assert!(!got.contains("C\u{2013}D"), "{open}: {got}");
            }
        }
    }
}

#[test]
fn raw_text_harness_matches_reproduced_script_and_style_cases() {
    let dir = tempfile::tempdir().unwrap();
    let write_page = |name: &str, body: &str| {
        let path = dir.path().join(name);
        std::fs::write(&path, body).unwrap();
        path
    };
    let script_double_escape = write_page(
        "script-double-escape.html",
        "<script type=\"text/plain\"><!--<script></script><cite>A\u{2014}B</cite>--></script>",
    );
    let after_style = write_page(
        "after-style.html",
        "<style/><!--</style><p><cite>C\u{2014}D</cite></p>",
    );
    let plain_control = write_page("plain-control.html", "<p>E\u{2014}F</p>");
    let citation_control = write_page("citation-control.html", "<p><cite>G\u{2014}H</cite></p>");

    let harness = Harness::new(vec![]);
    let results = harness.with(dir.path().to_path_buf(), |c| {
        [
            c.check_file(&script_double_escape, true).unwrap(),
            c.check_file(&after_style, true).unwrap(),
            c.check_file(&plain_control, true).unwrap(),
            c.check_file(&citation_control, true).unwrap(),
        ]
    });
    assert_eq!(results[0], ["script-double-escape.html: em dash present"]);
    assert!(results[1].is_empty(), "{:?}", results[1]);
    assert_eq!(results[2], ["plain-control.html: em dash present"]);
    assert!(results[3].is_empty(), "{:?}", results[3]);
}

#[test]
fn only_html_citations_exempt_dashes_in_mixed_namespace_documents() {
    let cases = [
        (
            "svg-style-comment",
            "<svg><style/><!--</style><cite>A—B</cite>--></svg>",
            1,
        ),
        (
            "svg-comment",
            "<svg><!-- Artwork <cite>A—B</cite> --></svg>",
            1,
        ),
        (
            "svg-cdata",
            "<svg><g><![CDATA[<cite>A—B</cite>]]></g></svg>",
            1,
        ),
        (
            "svg-title-cdata",
            "<svg><title><![CDATA[<cite>A—B</cite>]]></title></svg>",
            1,
        ),
        (
            "html-cdata-after-svg",
            "<svg><style/></svg><p><![CDATA[</style><cite>A—B</cite></p>",
            0,
        ),
        (
            "html-cdata-plain",
            "<p><![CDATA[</style><cite>A—B</cite></p>",
            0,
        ),
        (
            "foreign-object-html-cdata",
            "<svg><foreignObject><p><![CDATA[</style><cite>A—B</cite></p></foreignObject></svg>",
            0,
        ),
        ("svg-element", "<svg><g><cite>A—B</cite></g></svg>", 1),
        (
            "foreign-object",
            "<svg><foreignObject><p><cite>A—B</cite></p></foreignObject></svg>",
            0,
        ),
        (
            "abrupt-empty-comment",
            "<svg><foreignObject><!--><p><cite>A—B</cite></p><!-- tail --></foreignObject></svg>",
            0,
        ),
        ("svg-title", "<svg><title><cite>A—B</cite></title></svg>", 0),
        ("after-svg", "<svg><style/></svg><p><cite>A—B</cite></p>", 0),
        (
            "math-text",
            "<math><mtext><cite>A—B</cite></mtext></math>",
            0,
        ),
        (
            "math-element",
            "<math><mrow><cite>A—B</cite></mrow></math>",
            1,
        ),
        (
            "same-title",
            "<svg><g><cite>A—B</cite></g></svg><p><cite>A—B</cite></p>",
            1,
        ),
        ("html-title", "<p><cite>A—B</cite></p>", 0),
        ("plain", "<p>A—B</p>", 1),
        (
            "around-select",
            "<svg></svg><p><cite>A—B</cite></p><select><style></style></select><p><cite>C—D</cite></p>",
            0,
        ),
        (
            "svg-in-comment",
            "<!-- diagram: <svg> --><select><style></style></select><p><cite>A—B</cite></p>",
            0,
        ),
        (
            "mixed-script",
            "<svg/><script type=\"text/plain\"><!--<script></script><cite>A—B</cite>--></script>",
            1,
        ),
        (
            "mixed-style",
            "<svg/><style/><!--</style><p><cite>A—B</cite></p>",
            0,
        ),
        (
            "markup-in-attribute",
            "<svg/><p title=\"<cite>A—B</cite>\"><cite>C—D</cite></p>",
            1,
        ),
        (
            "math-glyph",
            "<math><mtext><mglyph><cite>A—B</cite></mglyph></mtext></math>",
            1,
        ),
        (
            "encoded-annotation",
            "<math><annotation-xml encoding=\"text&#47;html\"><cite>A—B</cite></annotation-xml></math>",
            0,
        ),
        (
            "implicitly-closed",
            "<svg/><p><cite>A—B</p><p>C—D</cite></p>",
            2,
        ),
        (
            "unfinished-tag",
            "<svg></svg><p>A—B</p><cite title='unfinished'",
            1,
        ),
    ];
    let dir = tempfile::tempdir().unwrap();
    Harness::new(vec![]).with(dir.path().to_path_buf(), |checker| {
        for (name, html, expected_dashes) in cases {
            let file = format!("{name}.html");
            let path = dir.path().join(&file);
            std::fs::write(&path, html).unwrap();
            assert_eq!(
                site_tools::check_links::uncited(html).matches('—').count(),
                expected_dashes,
                "{name}"
            );
            let expected = if expected_dashes == 0 {
                vec![]
            } else {
                vec![format!("{file}: em dash present")]
            };
            assert_eq!(checker.check_file(&path, true).unwrap(), expected, "{name}");
        }
    });
    let prefix = "é📚\r\n<svg><style/><g><cite>S—T</cite></g></svg>\n<cite title=\"x > A—B\">";
    let suffix = "</cite><!-- C—D -->";
    assert_eq!(
        site_tools::check_links::uncited(&format!("{prefix}G—H{suffix}")),
        format!("{prefix}{suffix}")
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

#[test]
fn prefetch_keeps_at_most_three_requests_in_flight_to_one_host() {
    use site_tools::check_links::{Clock, Opened, Opener, prefetch};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct Slow {
        now: Arc<AtomicUsize>,
        most: Arc<AtomicUsize>,
    }
    impl Opener for Slow {
        fn open(&mut self, url: &str, _: &[(&str, String)]) -> Result<Opened, NetError> {
            let current = self.now.fetch_add(1, Ordering::SeqCst) + 1;
            self.most.fetch_max(current, Ordering::SeqCst);
            std::thread::sleep(std::time::Duration::from_millis(40));
            self.now.fetch_sub(1, Ordering::SeqCst);
            Ok(Opened {
                status: 200,
                url: url.into(),
                body: Vec::new(),
            })
        }
    }
    struct Still;
    impl Clock for Still {
        fn sleep(&mut self, _: f64) {}
        fn now(&mut self) -> f64 {
            0.0
        }
    }
    let now = Arc::new(AtomicUsize::new(0));
    let most = Arc::new(AtomicUsize::new(0));
    let transport = || {
        (
            Box::new(Slow {
                now: now.clone(),
                most: most.clone(),
            }) as Box<dyn Opener>,
            Box::new(Still) as Box<dyn Clock>,
        )
    };
    let urls: Vec<String> = (0..7).map(|n| format!("https://example.com/{n}")).collect();
    let dir = tempfile::tempdir().unwrap();
    let fetched = prefetch(dir.path(), urls.clone(), &transport);
    assert_eq!(fetched.len(), urls.len());
    assert_eq!(most.load(Ordering::SeqCst), 3);
}

/// Hrefs urlsplit refuses (a broken IPv6 literal, a netloc NFKC normalisation changes) are
/// never fetch targets, and every href it accepts joins onto the site without an error: a
/// scheme-relative one keeps its host, a relative one stays on the site.
#[test]
fn fetch_targets_skip_unsplittable_hrefs_and_join_the_rest() {
    let hrefs = strings(&[
        "https://[::1/",
        "https://exa\u{2100}mple.org/",
        "//example.org/a",
        "page.html",
        "https://example.net/b",
    ]);
    assert_eq!(
        site_tools::check_links::fetch_targets(&hrefs, false),
        strings(&["https://example.org/a", "https://example.net/b"])
    );
}
