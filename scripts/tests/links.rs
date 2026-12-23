// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Deterministic transport tests for the link checker.
use site_tools::check_links::{
    Checker, Clock, NetError, Opened, Opener, github_blob_raw_url, is_release_asset_redirect,
    is_sign_in_redirect, own_repository, page_hrefs, refused_the_runner,
};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::rc::Rc;

#[path = "links/archives.rs"]
mod archives;
#[path = "links/citations.rs"]
mod citations;
#[path = "links/local.rs"]
mod local;
#[path = "links/origins.rs"]
mod origins;
#[path = "links/prefetch.rs"]
mod prefetch;
#[path = "links/retry.rs"]
mod retry;
#[path = "links/runner.rs"]
mod runner;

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
        assert!(matches!(error, NetError::Http { code, .. } if code == status));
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
fn a_report_link_is_checked_as_the_form_it_opens() {
    let form = "https://github.com/ryanduguid/ryanduguid.github.io/issues/new?template=content_correction.yml";
    let page = format!(
        r#"<a href="{form}&amp;location=https://duguid.com.au/rates/fbt-rate/">Report it</a><a href="{form}">Form</a>"#
    );
    assert_eq!(page_hrefs(&page), (strings(&[form, form]), 0));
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
