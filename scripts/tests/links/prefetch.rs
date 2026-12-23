// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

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
    use site_tools::check_links::NetError;
    let success = |url: &str| ok(200, url, "");
    std::sync::Arc::new(vec![
        (
            "https://example.com/a".into(),
            vec![success("https://example.com/a")],
        ),
        (
            "https://example.com/b".into(),
            vec![http(503), http(429), success("https://example.com/final")],
        ),
        ("https://example.com/c".into(), vec![http(404)]),
        (
            "https://example.com/d".into(),
            vec![Err(NetError::Url("transport failure".into()))],
        ),
        (BLOB.into(), vec![http(500)]),
        (RAW.into(), vec![success(RAW)]),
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
    use site_tools::check_links::NetError;
    let api = |name: &str| format!("https://api.github.com/repos/ryanduguid/{name}");
    let body = |text: &str| ok(200, "", text);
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

/// Answers each URL with `reply`, and records what was asked for.
struct Replies {
    reply: std::sync::Arc<dyn Fn(&str) -> Answer + Send + Sync>,
    asked: std::sync::Arc<std::sync::Mutex<std::collections::HashSet<String>>>,
}

impl site_tools::check_links::Opener for Replies {
    fn open(&mut self, url: &str, _: &[(&str, String)]) -> Answer {
        self.asked.lock().unwrap().insert(url.to_owned());
        (self.reply)(url)
    }
}

/// What a prefetch of `urls` recorded, and the URLs it asked for.
fn prefetch_replies(
    urls: &[String],
    reply: impl Fn(&str) -> Answer + Send + Sync + 'static,
) -> (
    site_tools::check_links::Prefetched,
    std::collections::HashSet<String>,
) {
    use site_tools::check_links::{Clock, Opener, prefetch};
    let reply: std::sync::Arc<dyn Fn(&str) -> Answer + Send + Sync> = std::sync::Arc::new(reply);
    let asked = std::sync::Arc::new(std::sync::Mutex::default());
    let transport = || {
        (
            Box::new(Replies {
                reply: reply.clone(),
                asked: asked.clone(),
            }) as Box<dyn Opener>,
            Box::new(NoWait) as Box<dyn Clock>,
        )
    };
    let fetched = prefetch(Path::new("."), urls.to_vec(), &transport);
    let asked = asked.lock().unwrap().clone();
    (fetched, asked)
}

fn forty_links(host: &str) -> Vec<String> {
    (0..40).map(|n| format!("https://{host}/{n}")).collect()
}

fn timed_out() -> Answer {
    Err(NetError::Timeout("timed out".into()))
}

/// A government host that stops answering costs a few links' retries, not every link's.
/// Another host's timeouts and a government host's 404s are all asked for and kept.
#[test]
fn a_silent_government_host_is_not_asked_for_every_link() {
    let (law, ato, other) = (
        forty_links("www.legislation.gov.au"),
        forty_links("www.ato.gov.au"),
        forty_links("example.com"),
    );
    let urls = [law.clone(), ato.clone(), other.clone()].concat();
    let (fetched, asked) = prefetch_replies(&urls, |url| {
        if url.contains("ato.gov.au") {
            http(404)
        } else {
            timed_out()
        }
    });
    // The 4th timeout stops the host, and 2 more links can be in flight by then.
    let law_asked = law.iter().filter(|url| asked.contains(*url)).count();
    assert!((4..=6).contains(&law_asked), "{law_asked}");
    for url in &ato {
        assert!(asked.contains(url));
        assert!(matches!(
            fetched[url].0,
            Err(NetError::Http { code: 404, .. })
        ));
    }
    for url in &other {
        assert!(asked.contains(url));
        assert_eq!(fetched[url].0, Err(NetError::Timeout("timed out".into())));
    }

    // Every page still warns about each silent link, and no page asks again.
    let asked_again = std::sync::Arc::new(std::sync::Mutex::default());
    let mut opener = Replies {
        reply: std::sync::Arc::new(|_| timed_out()),
        asked: asked_again.clone(),
    };
    let (mut clock, mut out) = (NoWait, |_: &str| {});
    let mut checker = Checker::new(PathBuf::from("."), &mut opener, &mut clock, &mut out);
    checker.prefetched = fetched;
    for page in ["one.html", "two.html"] {
        let failures = checker.check_hrefs(page, &law, false).unwrap();
        assert_eq!(failures, Vec::<String>::new());
    }
    assert_eq!(checker.warnings.len(), 80);
    let unasked = "-> not asked: www.legislation.gov.au did not answer the links before it";
    assert!(checker.warnings.iter().any(|w| w.ends_with(unasked)));
    assert!(asked_again.lock().unwrap().is_empty());
}

/// An answer restarts the count, so a host that drops some requests is asked for every link.
/// Links 2 to 4 wait for each other, so both early timeouts are counted before the answers.
#[test]
fn an_answer_from_a_government_host_restarts_its_timeout_count() {
    let urls = forty_links("www.legislation.gov.au");
    let together = std::sync::Barrier::new(3);
    let (_, asked) = prefetch_replies(&urls, move |url| {
        match url.rsplit('/').next().unwrap() {
            "0" | "1" | "5" | "6" => return timed_out(),
            "2" | "3" | "4" => {
                together.wait();
            }
            _ => {}
        }
        ok(200, url, "")
    });
    assert_eq!(asked.len(), urls.len());
}
