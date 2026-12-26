// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Link and content checks for every HTML file in the site.
//!
//! Per file: own-repository links must resolve to that exact repository (a rename
//! redirect fails); same-origin links must resolve to a file on disk, fragments
//! included; other http(s) links must resolve, with bounded retries for transport
//! failures, HTTP 429 and 5xx; hrefs must not be empty; retired names and em or en dashes
//! must not appear, except a dash inside a `<cite>` official title; and no own-repository link may point at an archived repository.
//! A source that refuses the checker (HTTP 403 from a `.gov.au` host,
//! developer.xero.com or www.workcoverqld.com.au, or LinkedIn's 999) is reported as refused the runner, not failed: government sites refuse
//! automated requests, GitHub's runners most of all, and the answer says nothing about
//! the page, as is a timeout from a `.gov.au` host, whose firewalls drop the requests. A 404
//! from a `.gov.au` host is asked again once, after a minute, as those sites drop pages for
//! moments. A second 404, a 404 from any other host, a 410, a 403 from any other host or any
//! other error still fails.
//! With `--transient-warnings`, links still failing with HTTP 429, 5xx or a timeout
//! after their retries, and web.archive.org snapshots that fail with a transport
//! error, are reported as warnings instead.
//! Transport, clock and output are passed in so tests can answer for the network.
use crate::check_links_data::*;
use crate::htmlparser::{self, Event};
use crate::py;
use crate::pyjson::{self, Json};
use crate::pyobj::type_name;
use crate::pyre::{I, fullmatch, re};
use crate::pyurl::{self, Split};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const USER_AGENT: &str = "duguid-link-check/1.0";
pub const MAX_FETCH_ATTEMPTS: u32 = 5;
const MAX_RETRY_WAIT_SECONDS: f64 = 30.0;
/// How long a missing `.gov.au` page has to come back before it counts as missing.
const GOV_MISSING_WAIT_SECONDS: f64 = 60.0;
const SELF_ORIGIN: &str = "https://duguid.com.au";
const SELF_HOST: &str = "duguid.com.au";
const GITHUB_API: &str = "https://api.github.com/repos/ryanduguid/";
const OWN_REPO: &str = r"^https://github\.com/ryanduguid/([A-Za-z0-9._-]+)";
const MARKDOWN_LINK: &str = r"\]\((https?://[^)\s]+)\)";
const USAGE: &str = include_str!("help/check_links.usage");
/// Archived repositories each page may cite: finished projects archived as
/// their own maintained home (planning-analytics-model 1.0.0, 26 October 2026;
/// au-accounting-hotkeys 1.4.1, 10 December 2026).
pub const ARCHIVED_TARGET_ALLOWLIST: &[(&str, &[&str])] = &[
    (
        "about/index.html",
        &["planning-analytics-model", "au-accounting-hotkeys"],
    ),
    (
        "llms.txt",
        &["planning-analytics-model", "au-accounting-hotkeys"],
    ),
];

/// A failed request, rendered as urllib's exception text.
#[derive(Debug, Clone, PartialEq)]
pub enum NetError {
    /// HTTPError: the status, its reason phrase and any Retry-After header.
    Http {
        code: u16,
        reason: String,
        retry_after: Option<String>,
    },
    /// URLError with its reason.
    Url(String),
    /// TimeoutError with its message.
    Timeout(String),
    /// Any other exception, as `str(exc)`.
    Other(String),
}

impl std::fmt::Display for NetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NetError::Http { code, reason, .. } => write!(f, "HTTP Error {code}: {reason}"),
            NetError::Url(reason) => write!(f, "<urlopen error {reason}>"),
            NetError::Timeout(message) | NetError::Other(message) => f.write_str(message),
        }
    }
}

/// A completed request: the status and the URL after redirects.
#[derive(Debug, Clone)]
pub struct Opened {
    pub status: u16,
    pub url: String,
    pub body: Vec<u8>,
}

/// `urlopen(Request(url, headers=...), timeout=30)`.
pub trait Opener {
    fn open(&mut self, url: &str, headers: &[(&str, String)]) -> Result<Opened, NetError>;

    /// Like [`Self::open`], except the response body is not needed.
    fn open_head(&mut self, url: &str, headers: &[(&str, String)]) -> Result<Opened, NetError> {
        self.open(url, headers)
    }
}

/// time.sleep and time.time.
pub trait Clock {
    fn sleep(&mut self, seconds: f64);
    fn now(&mut self) -> f64;
}

/// Idle connection pool cap for the checker's shared `ureq::Agent`.
const MAX_IDLE_CONNECTIONS: usize = 64;

thread_local! {
    static THREAD_AGENT: std::cell::OnceCell<ureq::Agent> = const { std::cell::OnceCell::new() };
}

fn build_agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .http_status_as_error(false)
        .max_idle_connections(MAX_IDLE_CONNECTIONS)
        .max_idle_connections_per_host(PER_HOST)
        .build()
        .into()
}

fn send_request(
    agent: &ureq::Agent,
    url: &str,
    headers: &[(&str, String)],
    is_head: bool,
    read_body: bool,
) -> Result<Opened, NetError> {
    let mut request = if is_head {
        agent.head(url)
    } else {
        agent.get(url)
    };
    for (name, value) in headers {
        request = request.header(*name, value);
    }
    let mut response = request.call().map_err(net_error)?;
    let status = response.status().as_u16();
    let final_url = ureq::ResponseExt::get_uri(&response).to_string();
    if status >= 400 {
        let reason = response
            .status()
            .canonical_reason()
            .unwrap_or("")
            .to_owned();
        let retry_after = response
            .headers()
            .get("Retry-After")
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        return Err(NetError::Http {
            code: status,
            reason,
            retry_after,
        });
    }
    let body = if read_body {
        response
            .body_mut()
            .with_config()
            .limit(crate::fetch::MAX_BODY_BYTES)
            .read_to_vec()
            .map_err(net_error)?
    } else {
        Vec::new()
    };
    Ok(Opened {
        status,
        url: final_url,
        body,
    })
}

fn open_with_agent(
    agent: &ureq::Agent,
    url: &str,
    headers: &[(&str, String)],
    head_first: bool,
) -> Result<Opened, NetError> {
    let scheme = pyurl::urlsplit(url).map(|s| s.scheme).unwrap_or_default();
    if scheme != "http" && scheme != "https" {
        return Err(NetError::Url(format!("unknown url type: {scheme}")));
    }
    if !head_first {
        return send_request(agent, url, headers, false, true);
    }
    match send_request(agent, url, headers, true, false) {
        Err(NetError::Http {
            code: 400 | 403 | 404 | 405 | 501,
            ..
        }) => send_request(agent, url, headers, false, false),
        other => other,
    }
}

pub struct Network;

impl Opener for Network {
    fn open(&mut self, url: &str, headers: &[(&str, String)]) -> Result<Opened, NetError> {
        let agent = THREAD_AGENT.with(|cell| cell.get_or_init(build_agent).clone());
        open_with_agent(&agent, url, headers, false)
    }

    fn open_head(&mut self, url: &str, headers: &[(&str, String)]) -> Result<Opened, NetError> {
        let agent = THREAD_AGENT.with(|cell| cell.get_or_init(build_agent).clone());
        open_with_agent(&agent, url, headers, true)
    }
}

struct PooledNetwork(ureq::Agent);

impl Opener for PooledNetwork {
    fn open(&mut self, url: &str, headers: &[(&str, String)]) -> Result<Opened, NetError> {
        open_with_agent(&self.0, url, headers, false)
    }

    fn open_head(&mut self, url: &str, headers: &[(&str, String)]) -> Result<Opened, NetError> {
        open_with_agent(&self.0, url, headers, true)
    }
}

/// A transport error as urllib raises it. The 30-second limit also covers reading the
/// body, so a timeout there is a timeout too.
pub fn net_error(error: ureq::Error) -> NetError {
    match error {
        ureq::Error::Timeout(_) => NetError::Timeout("timed out".into()),
        other => NetError::Url(other.to_string()),
    }
}

pub struct SystemClock;

impl Clock for SystemClock {
    fn sleep(&mut self, seconds: f64) {
        std::thread::sleep(Duration::from_secs_f64(seconds.max(0.0)));
    }

    fn now(&mut self) -> f64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0.0, |d| d.as_secs_f64())
    }
}

/// Whether a fetch that exhausted its retries may be a brief outage: HTTP 429, 5xx or
/// a timeout. Other HTTP errors, DNS and other transport failures are not.
pub fn is_transient(error: &NetError) -> bool {
    match error {
        NetError::Http { code, .. } => *code == 429 || (500..600).contains(code),
        NetError::Timeout(_) => true,
        _ => false,
    }
}

/// Whether a link that exhausted its retries is inconclusive rather than broken:
/// [`is_transient`], or a web.archive.org snapshot that failed with a transport
/// error (such as a refused connection), as the archive refuses bursts of automated
/// requests. A definite answer from the archive, such as 404, is still a failure.
pub fn is_inconclusive(url: &str, error: &NetError) -> bool {
    is_transient(error)
        || (matches!(error, NetError::Url(_))
            && pyurl::urlsplit(url)
                .ok()
                .and_then(|split| pyurl::hostname(&split.netloc))
                .is_some_and(|host| host == "web.archive.org"))
}

/// Whether an answer refuses the checker rather than answering for the page: HTTP 403
/// from an Australian government host, developer.xero.com or www.workcoverqld.com.au, whose firewalls refuse
/// GitHub's runners, or HTTP 999 from LinkedIn or an Australian government host (for example
/// ACT Legislation Register). A 403 or 999 from any other host can mean a missing file (cloud
/// storage answers 403 for one), so it still fails.
pub fn refused_the_runner(href: &str, status: u16) -> bool {
    let host = pyurl::urlsplit(href)
        .ok()
        .and_then(|split| pyurl::hostname(&split.netloc))
        .unwrap_or_default();
    let within = |domain: &str| host == domain || host.ends_with(&format!(".{domain}"));
    match status {
        403 => {
            within("gov.au")
                || ["developer.xero.com", "www.workcoverqld.com.au"].contains(&host.as_str())
        }
        999 => within("linkedin.com") || within("gov.au"),
        _ => false,
    }
}

/// Whether a fetch that timed out on every retry came from an Australian government
/// host, whose firewalls drop the runner's requests without answering, as they refuse
/// them with a 403. A timeout from any other host may be an outage, so it still fails.
pub fn gov_timeout(href: &str, error: &NetError) -> bool {
    matches!(error, NetError::Timeout(_)) && gov_host(href)
}

fn gov_host(href: &str) -> bool {
    pyurl::urlsplit(href)
        .ok()
        .and_then(|split| pyurl::hostname(&split.netloc))
        .is_some_and(|host| host == "gov.au" || host.ends_with(".gov.au"))
}

/// Map an own-repository file view to its exact public file endpoint.
pub fn github_blob_raw_url(url: &str) -> Option<String> {
    let parts = pyurl::urlsplit(url).ok()?;
    if parts.scheme != "https"
        || parts.netloc.to_lowercase() != "github.com"
        || !parts.query.is_empty()
    {
        return None;
    }
    let found = re(r"\A(?:/(ryanduguid/[A-Za-z0-9._-]+)/blob/(.+))\Z", I).search(&parts.path)?;
    let tail = found.get(2)?.as_str();
    let segments: Vec<&str> = tail.split('/').collect();
    if segments.len() < 2 || segments.iter().any(|s| matches!(*s, "" | "." | "..")) {
        return None;
    }
    Some(format!(
        "https://raw.githubusercontent.com/{}/{tail}",
        found.get(1)?.as_str()
    ))
}

/// The ryanduguid repository an href points at, lower-cased.
pub fn own_repository(href: &str) -> Option<String> {
    re(OWN_REPO, I)
        .search(href)
        .and_then(|m| m.get(1).map(|g| g.as_str().to_lowercase()))
}

/// Accept GitHub's file delivery hosts for a pinned release download only.
pub fn is_release_asset_redirect(href: &str, final_url: &str) -> bool {
    let Ok(destination) = pyurl::urlsplit(final_url) else {
        return false;
    };
    fullmatch(
        r"https://github\.com/ryanduguid/[^/]+/releases/download/[^/]+/[^/?#]+",
        0,
        href,
    ) && destination.scheme == "https"
        && matches!(
            destination.netloc.as_str(),
            "release-assets.githubusercontent.com" | "objects.githubusercontent.com"
        )
}

/// Accept GitHub's sign-in page for an anonymous visit to an own repository's new issue form.
/// `return_to` must name the same link, so a moved or renamed repository still fails.
pub fn is_sign_in_redirect(href: &str, final_url: &str) -> bool {
    let Ok(destination) = pyurl::urlsplit(final_url) else {
        return false;
    };
    let encoded = href
        .replace(':', "%3A")
        .replace('/', "%2F")
        .replace('?', "%3F")
        .replace('=', "%3D");
    fullmatch(
        r"https://github\.com/ryanduguid/[^/]+/issues/new(\?[^#]*)?",
        0,
        href,
    ) && destination.scheme == "https"
        && destination.netloc == "github.com"
        && destination.path == "/login"
        && destination.query == format!("return_to={encoded}")
}

pub type Fetched = Result<(u16, String), NetError>;
pub type Verdict = Result<bool, String>;
/// A replacement for fetch_final_url or repository_is_archived, as tests patch them.
pub type Hook<'a, T> = Option<Box<dyn FnMut(&str) -> T + 'a>>;

/// One run's state: the transport, clock and output, and the caches Python keeps
/// (successful fetches and `.gov.au` timeouts by URL; archived verdicts or failures by repository).
pub struct Checker<'a> {
    pub root: PathBuf,
    pub opener: &'a mut dyn Opener,
    pub clock: &'a mut dyn Clock,
    pub out: &'a mut dyn FnMut(&str),
    /// GITHUB_ACTIONS is "true".
    pub actions: bool,
    /// GITHUB_TOKEN, sent only to the GitHub API.
    pub token: Option<String>,
    /// Report links that still fail with HTTP 429, 5xx or a timeout after their
    /// retries in `warnings` instead of failing (`--transient-warnings`).
    pub transient_warnings: bool,
    /// The transient link failures `transient_warnings` reported.
    pub warnings: Vec<String>,
    /// The links whose source refused the checker (see [`refused_the_runner`]).
    pub refusals: Vec<String>,
    /// Files checked, links scanned and external links skipped offline, for [`Checker::tally`].
    pub files: usize,
    pub links: usize,
    pub skipped: usize,
    /// Replace fetch_final_url, as the Python tests patch it.
    pub fetch_hook: Hook<'a, Fetched>,
    /// Replace repository_is_archived, as the Python tests patch it.
    pub lookup_hook: Hook<'a, Verdict>,
    /// Pages allowed to cite named archived repositories (ARCHIVED_TARGET_ALLOWLIST).
    pub archived_allowlist: Vec<(String, Vec<String>)>,
    /// Outcomes fetched ahead of the pass (see [`prefetch`]), each replayed the first
    /// time the pass asks for its URL.
    pub prefetched: Prefetched,
    /// Archived verdicts looked up ahead of the pass, replayed the same way.
    pub prefetched_verdicts: PrefetchedVerdicts,
    fetched: HashMap<String, Fetched>,
    verdicts: HashMap<String, Verdict>,
    /// The ids and names each same-origin target declares, read once per file; `None`
    /// for a target any fragment passes (see [`fragment_targets`]).
    fragments: HashMap<PathBuf, Option<HashSet<String>>>,
}

/// Each URL's fetch outcome and the retry lines it printed.
pub type Prefetched = HashMap<String, (Fetched, Vec<String>)>;

/// Each repository's archived verdict and the retry lines it printed.
pub type PrefetchedVerdicts = HashMap<String, (Verdict, Vec<String>)>;

/// A fresh transport and clock for one prefetch worker.
pub type Transport<'a> = dyn Fn() -> (Box<dyn Opener>, Box<dyn Clock>) + Sync + 'a;

/// Requests in flight at once to one host, and overall.
const PER_HOST: usize = 3;
const WORKERS: usize = 8;

/// Links in a row to one `.gov.au` host that time out before the rest are not asked for. One
/// more than can be in flight, so neighbouring dead links alone never stop a host that answers.
const SILENT_AFTER: usize = PER_HOST + 1;

/// The external URLs the sequential pass fetches, in first-use order: every plainly
/// written `http` or `https` link (scheme in any case) that is not same-origin and, on
/// CI, not left to manual verification.
pub fn fetch_targets(hrefs: &[String], actions: bool) -> Vec<String> {
    fetch_targets_iter(hrefs.iter().map(String::as_str), actions)
}

fn fetch_targets_iter<'a>(hrefs: impl IntoIterator<Item = &'a str>, actions: bool) -> Vec<String> {
    let mut targets: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let origin = format!("{SELF_ORIGIN}/");
    for href in hrefs {
        // A refused spelling is reported by the link pass, never fetched.
        if !pyurl::urlsplit(href)
            .is_ok_and(|parts| web_scheme(&parts.scheme) && odd_spelling(href, &parts).is_none())
        {
            continue;
        }
        // A scheme-relative link takes the site's https; a relative one stays on the site.
        // urljoin and urlsplit refuse only a netloc, and the join keeps the href's netloc,
        // which urlsplit accepted above, or takes the site's.
        let Ok(href) = pyurl::urljoin(&origin, href) else {
            continue; // LCOV_EXCL_LINE: urljoin refuses only what urlsplit refused above
        };
        if (actions && CI_MANUAL_URLS.contains(&href.as_str())) || !seen.insert(href.clone()) {
            continue;
        }
        let Ok(parts) = pyurl::urlsplit(&href) else {
            continue; // LCOV_EXCL_LINE: a joined href has an accepted netloc
        };
        // A malformed port is reported by the link pass, never fetched.
        if is_self_origin(&parts) == Ok(false) {
            targets.push(href);
        }
    }
    targets
}

/// What makes a written http(s) or relative href one the checker refuses: a spelling a
/// browser repairs and urllib resolves differently. Only plain links are checked, so a
/// link that passes is one the checker resolved exactly.
fn odd_spelling(href: &str, written: &Split) -> Option<&'static str> {
    // A browser drops these; urlsplit keeps a trailing space, and urljoin returns an
    // href with another scheme as written, tabs and newlines included.
    if href.contains(['\t', '\n', '\r'])
        || href.starts_with(|c: char| c <= ' ')
        || href.ends_with(|c: char| c <= ' ')
    {
        Some("a tab, a newline, or a space or control character at either end")
    } else if written.netloc.contains('\\') || written.path.contains('\\') {
        Some("a backslash, which a browser reads as a slash")
    } else if written.netloc.is_empty()
        // A browser skips extra slashes before a host that urlsplit reads as empty.
        && (!written.scheme.is_empty() || pyurl::has_authority(href) == Ok(true))
    {
        Some("no host after the scheme or //")
    } else if !written.netloc.is_empty() && !plain_host(&written.netloc) {
        Some("a host that is not plain ASCII, which a browser may rewrite")
    } else if written.path.contains("//")
        // urljoin can drop an empty segment that a browser keeps; external paths keep
        // theirs. A scheme-relative link takes the site's https.
        && (written.netloc.is_empty()
            || (written.scheme != "http"
                && is_self_origin(&Split {
                    scheme: "https".to_owned(),
                    ..written.clone()
                }) == Ok(true)))
    {
        Some("an empty path segment (//)")
    } else {
        None
    }
}

/// Whether urlsplit's host is one a browser keeps as written: dot-separated labels of
/// ASCII letters, digits, hyphens and underscores, an optional trailing dot, and a last
/// label that starts with a letter, so a browser cannot read the host as an IPv4 number.
/// A browser maps or decodes anything else (full-width letters, IDNs, percent escapes,
/// IP literals) to a host other than the one the checker compares.
fn plain_host(netloc: &str) -> bool {
    pyurl::hostname(netloc).is_some_and(|host| {
        let host = host.strip_suffix('.').unwrap_or(&host);
        host.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
            && host
                .rsplit('.')
                .next()
                .is_some_and(|last| last.starts_with(|c: char| c.is_ascii_alphabetic()))
    })
}

/// True for the schemes the checker follows: http, https or none (relative); urlsplit
/// has lowercased it.
fn web_scheme(scheme: &str) -> bool {
    matches!(scheme, "" | "http" | "https")
}

/// Whether a split URL has this site's origin: https, the site's host in any case and
/// port 443 by value, written or not; the `.port` error text for a malformed port.
fn is_self_origin(parts: &Split) -> Result<bool, String> {
    let port = pyurl::port(&parts.netloc)?;
    Ok(parts.scheme == "https"
        && pyurl::hostname(&parts.netloc).as_deref() == Some(SELF_HOST)
        && port.unwrap_or(443) == 443)
}

/// Fetch `urls` concurrently, at most [`PER_HOST`] at a time per host, recording what
/// [`Checker::fetch_final_url`] would return and print for each. Replaying these in
/// the sequential pass gives the same output with the waiting overlapped. A `.gov.au`
/// timeout is a warning, so once [`SILENT_AFTER`] links in a row to such a host have timed
/// out, its other links get that warning unasked: an outage of the Federal Register of
/// Legislation would otherwise take hours.
pub fn prefetch(root: &Path, urls: Vec<String>, transport: &Transport<'_>) -> Prefetched {
    let timeouts = std::sync::Mutex::new(HashMap::<String, usize>::new());
    let counts = || timeouts.lock().expect("no worker panics whilst counting");
    prefetch_each(root, urls, transport, &|checker, url, host| {
        if counts().get(host).is_some_and(|n| *n >= SILENT_AFTER) {
            return Err(NetError::Timeout(format!(
                "not asked: {host} did not answer the links before it"
            )));
        }
        let outcome = checker.fetch_final_url(url);
        if outcome.as_ref().is_err_and(|e| gov_timeout(url, e)) {
            *counts().entry(host.to_owned()).or_insert(0) += 1;
        } else {
            counts().remove(host);
        }
        outcome
    })
}

/// [`Checker::fetch_repository_archived`] for each own repository named, concurrently
/// as [`prefetch`] does, for [`Checker::repository_is_archived`] to replay.
pub fn prefetch_verdicts(
    root: &Path,
    names: Vec<String>,
    transport: &Transport<'_>,
    token: Option<String>,
) -> PrefetchedVerdicts {
    prefetch_each(root, names, transport, &|checker, name, _| {
        checker.token = token.clone();
        checker.fetch_repository_archived(name)
    })
}

/// Run `work` for each key on [`WORKERS`] threads, each with its own transport and a
/// checker whose printed lines are kept with the result.
fn prefetch_each<T: Send>(
    root: &Path,
    keys: Vec<String>,
    transport: &Transport<'_>,
    work: &(dyn Fn(&mut Checker<'_>, &str, &str) -> T + Sync),
) -> HashMap<String, (T, Vec<String>)> {
    let queue = HostQueue::new(keys);
    let results = std::sync::Mutex::new(HashMap::new());
    std::thread::scope(|scope| {
        for _ in 0..WORKERS {
            scope.spawn(|| {
                let (mut opener, mut clock) = transport();
                while let Some((key, host)) = queue.take() {
                    let mut lines = Vec::new();
                    let mut out = |line: &str| lines.push(line.to_owned());
                    let mut checker =
                        Checker::new(root.to_path_buf(), &mut *opener, &mut *clock, &mut out);
                    let outcome = work(&mut checker, &key, &host);
                    drop(checker);
                    results
                        .lock()
                        .unwrap_or_else(|e| e.into_inner()) // LCOV_EXCL_LINE: cannot run in a passing suite: a poisoned mutex needs a worker that panicked
                        .insert(key, (outcome, lines));
                    queue.done(&host);
                }
            });
        }
    });
    results.into_inner().unwrap_or_else(|e| e.into_inner())
}

struct HostQueueState {
    queue: std::collections::VecDeque<(String, String)>,
    in_flight: HashMap<String, usize>,
}

/// URLs waiting to be fetched, handed out so no host has more than [`PER_HOST`]
/// requests in flight. Each queued entry caches `(url, host)` to avoid re-parsing.
struct HostQueue {
    state: std::sync::Mutex<HostQueueState>,
    changed: std::sync::Condvar,
}

impl HostQueue {
    fn new(urls: Vec<String>) -> Self {
        let queue = urls
            .into_iter()
            .map(|url| {
                let host = Self::host(&url);
                (url, host)
            })
            .collect();
        HostQueue {
            state: std::sync::Mutex::new(HostQueueState {
                queue,
                in_flight: HashMap::new(),
            }),
            changed: std::sync::Condvar::new(),
        }
    }

    fn host(url: &str) -> String {
        pyurl::urlsplit(url)
            .map(|parts| parts.netloc.to_ascii_lowercase())
            .unwrap_or_default()
    }

    /// The next `(url, host)` whose host has room, waiting while every host is busy;
    /// `None` once the queue is empty.
    fn take(&self) -> Option<(String, String)> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if state.queue.is_empty() {
                return None;
            }
            let ready = state
                .queue
                .iter()
                .position(|(_, host)| state.in_flight.get(host).copied().unwrap_or(0) < PER_HOST);
            if let Some(index) = ready
                && let Some((url, host)) = state.queue.remove(index)
            {
                *state.in_flight.entry(host.clone()).or_insert(0) += 1;
                return Some((url, host));
            }
            state = self.changed.wait(state).unwrap_or_else(|e| e.into_inner());
        }
    }

    fn done(&self, host: &str) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(count) = state.in_flight.get_mut(host) {
            *count -= 1;
        } // LCOV_EXCL_LINE: cannot run in a passing suite: done follows take for the same host, so the host is in the map
        self.changed.notify_all();
    }
}

impl<'a> Checker<'a> {
    pub fn new(
        root: PathBuf,
        opener: &'a mut dyn Opener,
        clock: &'a mut dyn Clock,
        out: &'a mut dyn FnMut(&str),
    ) -> Self {
        Checker {
            root,
            opener,
            clock,
            out,
            actions: false,
            token: None,
            transient_warnings: false,
            warnings: Vec::new(),
            refusals: Vec::new(),
            files: 0,
            links: 0,
            skipped: 0,
            fetch_hook: None,
            lookup_hook: None,
            archived_allowlist: ARCHIVED_TARGET_ALLOWLIST
                .iter()
                .map(|(page, names)| {
                    (
                        page.to_string(),
                        names.iter().map(|n| n.to_string()).collect(),
                    )
                })
                .collect(),
            prefetched: Prefetched::new(),
            prefetched_verdicts: PrefetchedVerdicts::new(),
            fetched: HashMap::new(),
            verdicts: HashMap::new(),
            fragments: HashMap::new(),
        }
    }

    /// True when a same-origin target declares an element whose id or name is the
    /// fragment, literally or percent-decoded, or the fragment is the document top, or
    /// the target passes any fragment. Text after an `&` fills in the form the id names,
    /// as in `#deduction&life=5`, so only the id has to exist. Each target is read once:
    /// thousands of effective life pages link to the same few pages.
    fn fragment_exists(&mut self, target: &Path, fragment: &str) -> Result<bool, String> {
        let decoded = pyurl::unquote(fragment, false).expect("replace never fails");
        if decoded.eq_ignore_ascii_case("top") {
            return Ok(true);
        }
        if !self.fragments.contains_key(target) {
            let ids = fragment_targets(target)?;
            self.fragments.insert(target.to_path_buf(), ids);
        }
        Ok(self.fragments[target].as_ref().is_none_or(|ids| {
            ids.contains(fragment)
                || ids.contains(&decoded)
                || fragment
                    .split_once('&')
                    .is_some_and(|(id, _)| ids.contains(id))
        }))
    }

    /// The run's one progress line: a line per link or file buried the failures.
    pub fn tally(&self) -> String {
        format!(
            "{} files checked, {} links scanned, {} external links skipped in offline mode",
            self.files, self.links, self.skipped
        )
    }

    fn say(&mut self, line: &str) {
        (self.out)(line);
    }

    /// Bound accumulated sleeps; return the new total or the error to raise.
    fn retry_error(&mut self, error: NetError, attempt: u32, waited: f64) -> Result<f64, NetError> {
        let mut retry_after = String::new();
        if let NetError::Http {
            code,
            retry_after: header,
            ..
        } = &error
        {
            retry_after = py::strip(header.as_deref().unwrap_or("")).to_owned();
            if *code != 429 && !(500..600).contains(code) {
                return Err(error);
            }
        }
        if attempt == MAX_FETCH_ATTEMPTS {
            return Err(error);
        }
        let mut delay = f64::from(2u32.pow(attempt - 1));
        if fullmatch("[0-9]+", 0, &retry_after) {
            delay = retry_after.parse::<f64>().unwrap_or(f64::INFINITY);
        } else if !retry_after.is_empty()
            && let Some((at, _)) = crate::serve_site::parse_http_date(&retry_after)
        {
            delay = (at as f64 - self.clock.now()).max(0.0);
        }
        if waited + delay > MAX_RETRY_WAIT_SECONDS {
            return Err(error);
        }
        self.clock.sleep(delay);
        Ok(waited + delay)
    }

    /// `fetch_final_url`: the status and final URL, with retries and the GitHub file
    /// fallback; a success or a `.gov.au` timeout is cached.
    pub fn fetch_final_url(&mut self, url: &str) -> Fetched {
        if let Some(hook) = self.fetch_hook.as_mut() {
            return hook(url);
        }
        if let Some(outcome) = self.fetched.get(url) {
            return outcome.clone();
        }
        let outcome = if let Some((outcome, lines)) = self.prefetched.remove(url) {
            for line in &lines {
                self.say(line);
            }
            outcome
        } else {
            self.fetch_with_retries(url)
        };
        if outcome.as_ref().err().is_none_or(|e| gov_timeout(url, e)) {
            self.fetched.insert(url.to_owned(), outcome.clone());
        }
        outcome
    }

    fn fetch_with_retries(&mut self, url: &str) -> Fetched {
        // crates.io answers 404 to a request that does not accept a web page.
        let headers = [
            ("User-Agent", USER_AGENT.to_owned()),
            ("Accept", "text/html,*/*;q=0.8".to_owned()),
        ];
        let mut target = url.to_owned();
        let mut waited = 0.0;
        // retry_error refuses the last attempt, so the loop ends by returning.
        let mut attempt = 0;
        loop {
            attempt += 1;
            match self.opener.open_head(&target, &headers) {
                Ok(response) => {
                    if target != url
                        && (!(200..300).contains(&response.status) || response.url != target)
                    {
                        return Err(NetError::Other(
                            "GitHub direct file did not resolve to the exact HTTPS target".into(),
                        ));
                    }
                    return Ok((response.status, response.url));
                }
                Err(error @ NetError::Http { code: 404, .. }) if waited == 0.0 && gov_host(url) => {
                    self.clock.sleep(GOV_MISSING_WAIT_SECONDS);
                    waited = GOV_MISSING_WAIT_SECONDS;
                    self.say(&format!("retry 1/1 {url}: {error}"));
                }
                Err(error) => {
                    let server_error =
                        matches!(&error, NetError::Http { code, .. } if (500..600).contains(code));
                    let shown = error.to_string();
                    waited = self.retry_error(error, attempt, waited)?;
                    if server_error
                        && target == url
                        && let Some(direct) = github_blob_raw_url(url)
                    {
                        self.say(&format!("GitHub file fallback {url}: checking {direct}"));
                        target = direct;
                    }
                    self.say(&format!(
                        "retry {attempt}/{} {url}: {shown}",
                        MAX_FETCH_ATTEMPTS - 1
                    ));
                }
            }
        }
    }

    /// Verify the canonical repository identity and read its archived flag.
    pub fn fetch_repository_archived(&mut self, name: &str) -> Verdict {
        let mut headers = vec![
            ("User-Agent", USER_AGENT.to_owned()),
            ("Accept", "application/vnd.github+json".to_owned()),
        ];
        if let Some(token) = self.token.clone().filter(|t| !t.is_empty()) {
            headers.push(("Authorization", format!("Bearer {token}")));
        }
        let url = format!("{GITHUB_API}{name}");
        let mut waited = 0.0;
        let mut payload = None;
        for attempt in 1..=MAX_FETCH_ATTEMPTS {
            match self.opener.open(&url, &headers) {
                Ok(response) => {
                    let text = py::decode_utf8(&response.body).map_err(|e| e.to_string())?;
                    payload = Some(pyjson::loads(&text).map_err(|e| e.to_string())?);
                    break;
                }
                Err(error) => {
                    let shown = error.to_string();
                    waited = self
                        .retry_error(error, attempt, waited)
                        .map_err(|e| e.to_string())?;
                    self.say(&format!(
                        "retry {attempt}/{} {name}: {shown}",
                        MAX_FETCH_ATTEMPTS - 1
                    ));
                }
            }
        }
        let payload = payload.expect("the loop returns, breaks or raises");
        if !matches!(payload, Json::Object(_)) {
            return Err(format!(
                "'{}' object has no attribute 'get'",
                type_name(&payload)
            ));
        }
        let Some(Json::Str(full_name)) = payload.get("full_name") else {
            return Err(format!(
                "GitHub API returned no canonical repository name for {name}"
            ));
        };
        if py::casefold(full_name) != py::casefold(&format!("ryanduguid/{name}")) {
            return Err(format!(
                "ryanduguid/{name} was renamed or transferred to {full_name}"
            ));
        }
        match payload.get("archived") {
            Some(Json::Bool(archived)) => Ok(*archived),
            _ => Err(format!("GitHub API returned no archived flag for {name}")),
        }
    }

    /// Cached verdict for ryanduguid/<name>; a cached failure fails again.
    pub fn repository_is_archived(&mut self, name: &str) -> Verdict {
        if let Some(hook) = self.lookup_hook.as_mut() {
            return hook(name);
        }
        if let Some(verdict) = self.verdicts.get(name) {
            return verdict.clone();
        }
        if let Some((verdict, lines)) = self.prefetched_verdicts.remove(name) {
            for line in &lines {
                self.say(line);
            }
            self.verdicts.insert(name.to_owned(), verdict.clone());
            return verdict;
        }
        let verdict = self.fetch_repository_archived(name);
        self.verdicts.insert(name.to_owned(), verdict.clone());
        verdict
    }

    /// Repository identity and archived targets for links that already resolved.
    pub fn archived_target_failures(&mut self, rel: &str, hrefs: &[String]) -> Vec<String> {
        let allowed: Vec<String> = self
            .archived_allowlist
            .iter()
            .find(|(page, _)| page == rel)
            .map(|(_, names)| names.clone())
            .unwrap_or_default();
        let mut failures = Vec::new();
        for href in hrefs {
            let Some(name) = own_repository(href) else {
                continue;
            };
            match self.repository_is_archived(&name) {
                Err(error) => failures.push(format!(
                    "{rel}: {href} -> archived lookup failed: {error}"
                )),
                Ok(true) if !allowed.contains(&name) => failures.push(format!(
                    "{rel}: {href} -> ryanduguid/{name} is archived (repoint the link to the maintained repository)"
                )),
                Ok(_) => {}
            }
        }
        failures
    }

    fn rel_to_root(&self, path: &Path) -> String {
        path.strip_prefix(&self.root)
            .map(|p| {
                p.components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/")
            })
            .unwrap_or_else(|_| path.to_string_lossy().into_owned())
    }

    /// The file a same-origin URL's path must resolve to on disk.
    fn self_origin_target(&self, path: &str) -> PathBuf {
        if path.is_empty() || path == "/" {
            return self.root.join("index.html");
        }
        if path.ends_with('/') {
            return join(&self.root, path.trim_matches('/')).join("index.html");
        }
        join(&self.root, path.trim_start_matches('/'))
    }

    /// Resolve every link from one file and classify its own-repository targets.
    pub fn check_hrefs(
        &mut self,
        rel: &str,
        hrefs: &[String],
        offline: bool,
    ) -> Result<Vec<String>, String> {
        let mut failures = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut skipped = 0;
        let mut resolved_own = Vec::new();
        let page = crate::seo_core::site_url(rel, SELF_ORIGIN);
        for href in hrefs {
            let parts = match pyurl::urlsplit(href) {
                Ok(parts) => parts,
                Err(error) => {
                    failures.push(format!("{rel}: {href} -> invalid URL: {error}"));
                    continue;
                }
            };
            if !web_scheme(&parts.scheme) {
                continue;
            }
            if let Some(odd) = odd_spelling(href, &parts) {
                failures.push(format!(
                    "{rel}: {href} -> refused: {odd}; write the link plainly"
                ));
                continue;
            }
            // Relative and scheme-relative links are checked where a browser would go.
            let href = &pyurl::urljoin(&page, href).map_err(|e| format!("ValueError: {e}"))?;
            if !seen.insert(href.clone()) {
                continue;
            }
            if self.actions && CI_MANUAL_URLS.contains(&href.as_str()) {
                self.say(&format!(
                    "manual verification {rel}: {href} (runner access unavailable; see CONTRIBUTING.md)"
                ));
                continue;
            }
            let parts = pyurl::urlsplit(href).map_err(|e| format!("ValueError: {e}"))?;
            let same_origin = match is_self_origin(&parts) {
                Ok(same_origin) => same_origin,
                Err(error) => {
                    failures.push(format!("{rel}: {href} -> invalid port: {error}"));
                    continue;
                }
            };
            if same_origin {
                // urljoin keeps the dot segments of a URL with a host; resolve them as a
                // browser does, so no link reaches above the site root.
                let path = pyurl::urljoin(&format!("{SELF_ORIGIN}/"), &format!(".{}", parts.path))
                    .and_then(|url| pyurl::urlsplit(&url))
                    .map_err(|e| format!("ValueError: {e}"))? // LCOV_EXCL_LINE: cannot run in a passing suite: a dot-relative reference on a fixed origin has no netloc to reject
                    .path;
                if pyurl::unquote(&path, false)
                    .expect("replace never fails")
                    .contains([':', '\\'])
                {
                    failures.push(format!("{rel}: {href} -> invalid local path"));
                    continue;
                }
                let target = self.self_origin_target(&path);
                let shown = self.rel_to_root(&target);
                if !target.is_file() {
                    failures.push(format!(
                        "{rel}: {href} -> no file at {shown} (same-origin link does not resolve on disk)"
                    ));
                } else if !parts.fragment.is_empty()
                    && !self.fragment_exists(&target, &parts.fragment)?
                {
                    failures.push(format!(
                        "{rel}: {href} -> no element with id or name {} in {shown}",
                        py::repr_str(&parts.fragment)
                    ));
                }
                continue;
            }
            if offline {
                skipped += 1;
                continue;
            }
            let (status, final_url) = match self.fetch_final_url(href) {
                Ok(found) => found,
                Err(error)
                    if gov_timeout(href, &error)
                        || (self.transient_warnings && is_inconclusive(href, &error)) =>
                {
                    let shown = match error {
                        NetError::Http { code, .. } => format!("HTTP {code}"),
                        other => other.to_string(),
                    };
                    self.warnings.push(format!("{rel}: {href} -> {shown}"));
                    // The repository identity and archive lookups stay strict.
                    if own_repository(href).is_some() {
                        resolved_own.push(href.clone());
                    }
                    continue;
                }
                Err(NetError::Http { code, .. }) => {
                    self.http_failure(rel, href, code, &mut failures);
                    continue;
                }
                Err(error) => {
                    failures.push(format!("{rel}: {href} -> {error}"));
                    continue;
                }
            };
            if status >= 400 {
                self.http_failure(rel, href, status, &mut failures);
                continue;
            }
            if let Some(name) = own_repository(href) {
                let final_name = own_repository(&final_url);
                let direct_file = github_blob_raw_url(href).as_deref() == Some(final_url.as_str())
                    && (200..300).contains(&status);
                if final_name.as_deref() != Some(name.as_str())
                    && !direct_file
                    && !is_release_asset_redirect(href, &final_url)
                    && !is_sign_in_redirect(href, &final_url)
                {
                    // Signed download query strings do not belong in public check logs.
                    let destination = pyurl::urlsplit(&final_url)
                        .map(|split| {
                            pyurl::urlunsplit(&Split {
                                query: String::new(),
                                fragment: String::new(),
                                ..split
                            })
                        })
                        .unwrap_or(final_url.clone());
                    failures.push(format!(
                        "{rel}: {href} redirected to {destination} (rename redirect, repoint the link)"
                    ));
                    continue;
                }
                resolved_own.push(href.clone());
            }
        }
        failures.extend(self.archived_target_failures(rel, &resolved_own));
        self.files += 1;
        self.links += seen.len();
        self.skipped += skipped;
        Ok(failures)
    }

    /// A link answered with an HTTP error: a refusal of the checker is reported, and
    /// any other error fails.
    fn http_failure(&mut self, rel: &str, href: &str, status: u16, failures: &mut Vec<String>) {
        let line = format!("{rel}: {href} -> HTTP {status}");
        if refused_the_runner(href, status) {
            self.say(&format!("refused the runner {line}"));
            self.refusals.push(line);
        } else {
            failures.push(line);
        }
    }

    /// Every check against one HTML file.
    pub fn check_file(&mut self, path: &Path, offline: bool) -> Result<Vec<String>, String> {
        let rel = self.rel_to_root(path);
        let html = crate::read(path)?;
        let (hrefs, mut failures) = scan_page(&rel, &html);
        failures.extend(self.check_hrefs(&rel, &hrefs, offline)?);
        Ok(failures)
    }
}

struct ScannedPage {
    rel: String,
    hrefs: Vec<String>,
    failures: Vec<String>,
}

/// Extract links and content failures from one HTML file without touching the network.
fn scan_page(rel: &str, html: &str) -> (Vec<String>, Vec<String>) {
    let (hrefs, empty) = page_hrefs(html);
    let mut failures = Vec::new();
    if empty > 0 {
        failures.push(format!("{rel}: {empty} empty href/src attribute(s)"));
    }
    for name in RETIRED_NAMES {
        if html.contains(name) {
            failures.push(format!("{rel}: retired repository name: {name}"));
        }
    }
    // The effective life pages quote the determination, whose dashes are its own; the
    // generator's tests hold the pages' own wording to this rule.
    if !crate::effective_life_pages::is_page(rel) {
        let own = uncited(html);
        for (c, label) in [('\u{2014}', "em dash"), ('\u{2013}', "en dash")] {
            if own.contains(c) {
                failures.push(format!("{rel}: {label} present"));
            }
        }
    }
    (hrefs, failures)
}

const CITE_PHRASING: [&str; 29] = [
    "a", "abbr", "b", "bdi", "bdo", "br", "cite", "code", "data", "dfn", "em", "i", "kbd", "mark",
    "q", "rp", "rt", "ruby", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u",
    "var", "wbr",
];

fn line_starts(text: &str) -> Vec<usize> {
    std::iter::once(0)
        .chain(
            text.bytes()
                .enumerate()
                .filter_map(|(i, b)| (b == b'\n').then_some(i + 1)),
        )
        .collect()
}

fn byte_at(text: &str, starts: &[usize], line: usize, offset: usize) -> usize {
    let base = starts[line - 1];
    base + text[base..]
        .char_indices()
        .nth(offset)
        .expect("tag starts within its line")
        .0
}

#[derive(Default)]
struct CiteFrame {
    start: (usize, usize),
    inner: Vec<String>,
    texts: Vec<(usize, usize)>,
}

fn close_phrasing(frames: &mut Vec<CiteFrame>, tag: &str) {
    if let Some(frame) = frames.last_mut()
        && CITE_PHRASING.contains(&tag)
        && frame.inner.last().is_some_and(|open| open == tag)
    {
        frame.inner.pop();
    } else {
        frames.clear();
    }
}

fn open_in_cite(frames: &mut Vec<CiteFrame>, tag: &str) {
    if let Some(frame) = frames.last_mut() {
        if !CITE_PHRASING.contains(&tag) {
            frames.clear();
        } else if tag != "br" && tag != "wbr" {
            frame.inner.push(tag.to_owned());
        }
    }
}

fn cite_spans(html: &str) -> Vec<(usize, usize)> {
    let starts = line_starts(html);
    let mut frames: Vec<CiteFrame> = Vec::new();
    let mut spans: Vec<(usize, usize)> = Vec::new();
    let (events, context) = htmlparser::citation_events(html);
    for positioned in events {
        match positioned.event {
            Event::StartTag(ref tag, _) if tag == "cite" => frames.push(CiteFrame {
                start: (positioned.line, positioned.offset),
                ..Default::default()
            }),
            Event::EndTag(ref tag) if tag == "cite" => match frames.pop() {
                Some(frame)
                    if frame.inner.is_empty()
                        && context.as_ref().is_none_or(|ctx| {
                            ctx.pairs.contains(&(
                                byte_at(html, &starts, frame.start.0, frame.start.1),
                                byte_at(html, &starts, positioned.line, positioned.offset),
                            ))
                        }) =>
                {
                    spans.extend(frame.texts)
                }
                _ => frames.clear(),
            },
            Event::StartTag(ref tag, _) => open_in_cite(&mut frames, tag),
            Event::StartEndTag(ref tag, _) if tag != "br" && tag != "wbr" => frames.clear(),
            Event::EndTag(ref tag) if !frames.is_empty() => close_phrasing(&mut frames, tag),
            Event::Data(ref text) if text.starts_with('<') && text.len() > 1 => frames.clear(),
            Event::Data(ref text) => {
                if let Some(frame) = frames.last_mut() {
                    let start = byte_at(html, &starts, positioned.line, positioned.offset);
                    frame.texts.push((start, start + text.len()));
                }
            }
            _ => {}
        }
    }
    spans
}

/// The page without the text of its paired `<cite>` elements, where an official title is
/// quoted as published, dashes included. Unclosed `<cite>` tags, `<cite>` spans that
/// cross non-phrasing tags or mismatched phrasing tags, attributes, comments, scripts and
/// styles exempt nothing.
pub fn uncited(html: &str) -> String {
    let mut spans = cite_spans(html);
    if spans.is_empty() {
        return html.to_owned();
    }
    spans.sort_unstable();
    let mut own = String::with_capacity(html.len());
    let mut cursor = 0;
    for (start, end) in spans {
        own.push_str(&html[cursor..start]);
        cursor = end;
    }
    own.push_str(&html[cursor..]);
    own
}

/// Every non-empty href and src in a page, in order, and the count of empty ones. A report
/// link fills in the page it is on, so it counts as the 1 form behind them all.
pub fn page_hrefs(html: &str) -> (Vec<String>, usize) {
    let mut hrefs = Vec::new();
    let mut empty = 0;
    for positioned in htmlparser::parse(html, true) {
        if let Event::StartTag(_, attrs) | Event::StartEndTag(_, attrs) = positioned.event {
            for (name, value) in attrs {
                if name == "href" || name == "src" {
                    match value {
                        Some(mut value) if !value.is_empty() => {
                            if let Some(at) = value.find("&location=https://duguid.com.au/") {
                                value.truncate(at);
                            }
                            hrefs.push(value);
                        }
                        _ => empty += 1,
                    }
                }
            }
        }
    }
    (hrefs, empty)
}

fn join(root: &Path, rel: &str) -> PathBuf {
    // pathlib joins "/"-separated parts lexically, keeping "..".
    rel.split('/')
        .filter(|p| !p.is_empty() && *p != ".")
        .fold(root.to_path_buf(), |path, part| path.join(part))
}

/// The ids, and `<a>` names, an HTML target declares (the first of a repeated
/// attribute counts, as a browser's does), or `None` when any fragment passes: a
/// target that is not HTML, or a Liquid-templated page whose ids are not all in its source.
fn fragment_targets(target: &Path) -> Result<Option<HashSet<String>>, String> {
    let suffix = crate::suffix(target).to_lowercase();
    if suffix != ".html" && suffix != ".htm" {
        return Ok(None);
    }
    let text = crate::read(target)?;
    if text.contains("{%") && text.contains("{{") {
        return Ok(None);
    }
    let mut targets = HashSet::new();
    for positioned in htmlparser::parse(&text, true) {
        if let Event::StartTag(tag, attrs) | Event::StartEndTag(tag, attrs) = positioned.event {
            let first = |wanted: &str| {
                attrs
                    .iter()
                    .find(|(name, _)| name == wanted)
                    .and_then(|(_, value)| value.clone())
                    .filter(|value| !value.is_empty())
            };
            targets.extend(first("id"));
            if tag == "a" {
                targets.extend(first("name"));
            }
        }
    }
    Ok(Some(targets))
}

/// Read and parse every page once, returning its extracted links and content failures.
fn scan_pages(checker: &Checker<'_>, pages: &[PathBuf]) -> Result<Vec<ScannedPage>, String> {
    let mut scanned = Vec::with_capacity(pages.len());
    for path in pages {
        let rel = checker.rel_to_root(path);
        let html = crate::read(path)?;
        let (hrefs, failures) = scan_page(&rel, &html);
        scanned.push(ScannedPage {
            rel,
            hrefs,
            failures,
        });
    }
    Ok(scanned)
}

/// Every link and own-repository verdict needed by `scanned` and `llms`, fetched
/// concurrently through `agent`.
fn prefetch_scanned(
    root: &Path,
    scanned: &[ScannedPage],
    llms: &[String],
    actions: bool,
    token: Option<String>,
    agent: &ureq::Agent,
) -> (Prefetched, PrefetchedVerdicts) {
    let hrefs = scanned
        .iter()
        .flat_map(|page| page.hrefs.iter().map(String::as_str))
        .chain(llms.iter().map(String::as_str));
    let targets = fetch_targets_iter(hrefs, actions);
    let names = own_repositories(&targets);
    let transport = || {
        (
            Box::new(PooledNetwork(agent.clone())) as Box<dyn Opener>,
            Box::new(SystemClock) as Box<dyn Clock>,
        )
    };
    let verdicts = prefetch_verdicts(root, names, &transport, token);
    (prefetch(root, targets, &transport), verdicts)
}

/// The own repositories the targets name, each once, in first-use order.
pub fn own_repositories(targets: &[String]) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for name in targets.iter().filter_map(|t| own_repository(t)) {
        if seen.insert(name.clone()) {
            names.push(name);
        }
    }
    names
}

/// Markdown link targets in llms.txt.
pub fn llms_hrefs(root: &Path) -> Result<Vec<String>, String> {
    Ok(re(MARKDOWN_LINK, 0).findall(&crate::read(&root.join("llms.txt"))?))
}

fn self_check(found: &[PathBuf], root: &Path, say: &mut dyn FnMut(&str)) -> Result<(), String> {
    let names: Vec<String> = found
        .iter()
        .map(|p| crate::seo_core::rel(p, root))
        .collect();
    for required in ["index.html", "404.html"] {
        if !names.iter().any(|n| n == required) {
            let mut sorted = names.clone();
            sorted.sort();
            return Err(format!(
                "AssertionError: {required} not discovered, got {}",
                Json::Array(sorted.into_iter().map(Json::Str).collect()).repr()
            ));
        }
    }
    say(&format!(
        "self-check OK: {} HTML files discovered",
        found.len()
    ));
    Ok(())
}

fn log_line(message: &str) -> String {
    let mut line = String::new();
    for ch in message.chars() {
        if ch.is_control() {
            line.extend(ch.escape_default());
        } else {
            line.push(ch);
        }
    }
    line
}

/// A workflow command message, with the characters Actions decodes escaped.
pub fn annotation(message: &str) -> String {
    message
        .replace('%', "%25")
        .replace('\r', "%0D")
        .replace('\n', "%0A")
}

fn check_pages(
    checker: &mut Checker<'_>,
    pages: &[PathBuf],
    agent: &ureq::Agent,
    offline: bool,
) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let llms = if offline {
        for path in pages {
            failures.extend(checker.check_file(path, true)?);
        }
        llms_hrefs(&checker.root)?
    } else {
        let scanned = scan_pages(checker, pages)?;
        let llms = llms_hrefs(&checker.root)?;
        (checker.prefetched, checker.prefetched_verdicts) = prefetch_scanned(
            &checker.root,
            &scanned,
            &llms,
            checker.actions,
            checker.token.clone(),
            agent,
        );
        for page in scanned {
            failures.extend(page.failures);
            failures.extend(checker.check_hrefs(&page.rel, &page.hrefs, false)?);
        }
        llms
    };
    failures.extend(checker.check_hrefs("llms.txt", &llms, offline)?);
    Ok(failures)
}

pub fn run(root: &Path, args: &[String]) -> Result<u8, String> {
    let parser = crate::pyargs::Parser {
        prog: "site-tools check_links",
        usage: USAGE,
        help: include_str!("help/check_links.txt"),
        flags: &["--offline", "--transient-warnings"],
        exclusive: &[],
        required: false,
    };
    let (offline, transient_warnings) = match parser.parse(args) {
        crate::pyargs::Parsed::Flags(flags) => (
            flags.contains(&"--offline"),
            flags.contains(&"--transient-warnings"),
        ),
        crate::pyargs::Parsed::Exit(code) => return Ok(code),
    };
    let root = py::resolve(root);
    let mut say = |line: &str| {
        let _ = crate::print_text(&format!("{}\n", log_line(line)), false);
    };
    let pages = crate::seo_core::html_files(&root);
    self_check(&pages, &root, &mut say)?;
    let agent = build_agent();
    let mut opener = PooledNetwork(agent.clone());
    let mut clock = SystemClock;
    let mut checker = Checker::new(root.clone(), &mut opener, &mut clock, &mut say);
    checker.actions = std::env::var("GITHUB_ACTIONS").is_ok_and(|v| v == "true");
    checker.token = std::env::var("GITHUB_TOKEN").ok();
    checker.transient_warnings = transient_warnings;
    let failures = check_pages(&mut checker, &pages, &agent, offline)?;
    let tally = checker.tally();
    let (text, code) = summary(
        &checker.refusals,
        &checker.warnings,
        checker.actions,
        &failures,
        offline,
    );
    crate::print_text(&format!("{tally}\n{text}"), false).map_err(|e| e.to_string())?;
    Ok(code)
}

/// `items` under their count and `heading`, each marked `label`, with an Actions warning
/// titled `title` for each when `actions`; nothing when there are none.
fn list_warnings(
    text: &mut String,
    items: &[String],
    (heading, label, title): (&str, &str, &str),
    actions: bool,
) {
    if items.is_empty() {
        return;
    }
    text.push_str(&format!("\n{} {heading}:\n", items.len()));
    for item in items {
        let item = log_line(item);
        text.push_str(&format!("  {label} {item}\n"));
        if actions {
            text.push_str(&format!("::warning title={title}::{}\n", annotation(&item)));
        }
    }
}

/// The run's closing report and its exit code: refusals and transient warnings (with
/// their Actions annotations on CI), then the failures or the all-clear line.
pub fn summary(
    refusals: &[String],
    warnings: &[String],
    actions: bool,
    failures: &[String],
    offline: bool,
) -> (String, u8) {
    let mut text = String::new();
    let refused = (
        "source(s) refused the runner; check each in a browser",
        "REFUSED",
        "Refused the runner",
    );
    list_warnings(&mut text, refusals, refused, actions);
    let transient = (
        "transient failure(s) reported as warnings",
        "WARN",
        "Transient link failure",
    );
    list_warnings(&mut text, warnings, transient, actions);
    if failures.is_empty() {
        text.push_str(if offline {
            "\noffline checks passed; external links were skipped\n"
        } else if warnings.is_empty() && refusals.is_empty() {
            "\nall clear\n"
        } else {
            "\nno other failures\n"
        });
        return (text, 0);
    }
    text.push_str(&format!("\n{} failure(s):\n", failures.len()));
    for failure in failures {
        text.push_str(&format!("  FAIL {}\n", log_line(failure)));
    }
    (text, 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    struct MockServer {
        port: u16,
        accepts: Arc<AtomicUsize>,
        requests: Arc<std::sync::Mutex<Vec<(String, String)>>>,
        stop: Arc<AtomicBool>,
        handle: Option<std::thread::JoinHandle<()>>,
    }

    impl MockServer {
        fn start(handler: impl Fn(&str, &str, &mut TcpStream) + Send + Sync + 'static) -> Self {
            let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind mock server");
            let _ = listener.set_nonblocking(true);
            let port = listener.local_addr().expect("local_addr").port();
            let accepts = Arc::new(AtomicUsize::new(0));
            let requests = Arc::new(std::sync::Mutex::new(Vec::new()));
            let stop = Arc::new(AtomicBool::new(false));
            let handler = Arc::new(handler);

            let (a, r, s) = (accepts.clone(), requests.clone(), stop.clone());
            let handle = std::thread::spawn(move || {
                while !s.load(Ordering::SeqCst) {
                    let Ok((stream, _)) = listener.accept() else {
                        std::thread::sleep(Duration::from_millis(5));
                        continue;
                    };
                    a.fetch_add(1, Ordering::SeqCst);
                    let (r, h, s) = (r.clone(), handler.clone(), s.clone());
                    std::thread::spawn(move || serve_conn(stream, &r, &*h, &s));
                }
            });
            MockServer {
                port,
                accepts,
                requests,
                stop,
                handle: Some(handle),
            }
        }
    }

    impl Drop for MockServer {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            let _ = self.handle.take().map(std::thread::JoinHandle::join);
        }
    }

    fn serve_conn(
        mut stream: TcpStream,
        requests: &std::sync::Mutex<Vec<(String, String)>>,
        handler: &(dyn Fn(&str, &str, &mut TcpStream) + Sync),
        stop: &AtomicBool,
    ) {
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let reader_stream = stream.try_clone().expect("clone stream");
        let mut reader = BufReader::new(reader_stream);
        while !stop.load(Ordering::SeqCst) {
            let mut line = String::new();
            let Some((method, path)) = reader
                .read_line(&mut line)
                .ok()
                .filter(|&n| n > 0)
                .and_then(|_| {
                    let mut parts = line.split_whitespace();
                    parts.next().zip(parts.next())
                })
            else {
                break;
            };
            loop {
                let mut hdr = String::new();
                if !matches!(reader.read_line(&mut hdr), Ok(len) if len > 0)
                    || hdr == "\r\n"
                    || hdr == "\n"
                {
                    break;
                }
            }
            requests
                .lock()
                .expect("lock requests")
                .push((method.to_owned(), path.to_owned()));
            handler(method, path, &mut stream);
            if path == "/drop" {
                break;
            }
        }
    }

    fn write_resp(
        stream: &mut TcpStream,
        status: u16,
        reason: &str,
        extra_headers: &[(&str, &str)],
        body: &[u8],
        is_head: bool,
    ) {
        use std::fmt::Write as _;
        let mut buf = format!("HTTP/1.1 {status} {reason}\r\n");
        for (name, value) in extra_headers {
            let _ = write!(buf, "{name}: {value}\r\n");
        }
        let _ = write!(
            buf,
            "Content-Length: {}\r\nConnection: keep-alive\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(buf.as_bytes());
        if !is_head && !body.is_empty() {
            let _ = stream.write_all(body);
        }
        let _ = stream.flush();
    }

    fn sample_handler(method: &str, path: &str, stream: &mut TcpStream) {
        let is_head = method == "HEAD";
        let big = vec![b'x'; 65_536];
        match path {
            "/drop" => {}
            "/r1" => write_resp(stream, 301, "Moved", &[("Location", "/r2")], &[], is_head),
            "/r2" => write_resp(stream, 302, "Found", &[("Location", "/ok")], &[], is_head),
            "/retry" => write_resp(stream, 429, "Too Many", &[("Retry-After", "7")], &[], true),
            "/missing" => write_resp(stream, 404, "Not Found", &[], &[], is_head),
            "/h400" if is_head => write_resp(stream, 400, "Bad Request", &[], &[], true),
            "/h403" if is_head => write_resp(stream, 403, "Forbidden", &[], &[], true),
            "/h404" if is_head => write_resp(stream, 404, "Not Found", &[], &[], true),
            "/h405" if is_head => write_resp(stream, 405, "Not Allowed", &[], &[], true),
            "/h501" if is_head => write_resp(stream, 501, "Not Implemented", &[], &[], true),
            "/body" => write_resp(stream, 200, "OK", &[], &big, is_head),
            _ => write_resp(stream, 200, "OK", &[], b"ok", is_head),
        }
    }

    #[test]
    fn pooled_network_reuses_keep_alive_and_skips_head_bodies() {
        let server = MockServer::start(sample_handler);
        let base = format!("http://localhost:{}", server.port);
        let mut net = PooledNetwork(build_agent());
        for _ in 0..5 {
            let res = net.open_head(&format!("{base}/body"), &[]);
            assert!(matches!(res, Ok(ref o) if o.status == 200 && o.body.is_empty()));
        }
        assert_eq!(server.accepts.load(Ordering::SeqCst), 1);

        let full = net.open(&format!("{base}/body"), &[]);
        assert!(matches!(full, Ok(ref o) if o.status == 200 && o.body.len() == 65_536));
        assert_eq!(server.accepts.load(Ordering::SeqCst), 1);

        let mut thread_net = Network;
        let head = thread_net.open_head(&format!("{base}/ok"), &[]);
        assert!(matches!(head, Ok(ref o) if o.status == 200 && o.body.is_empty()));
        let get = thread_net.open(&format!("{base}/ok"), &[]);
        assert!(matches!(get, Ok(ref o) if o.status == 200 && o.body == b"ok"));
    }

    #[test]
    fn open_head_falls_back_on_rejected_methods_and_preserves_errors() {
        let server = MockServer::start(sample_handler);
        let base = format!("http://localhost:{}", server.port);
        let mut net = PooledNetwork(build_agent());

        for path in ["/h400", "/h403", "/h404", "/h405", "/h501"] {
            let res = net.open_head(&format!("{base}{path}"), &[]);
            assert!(
                matches!(res, Ok(ref o) if o.status == 200 && o.body.is_empty()),
                "{path}: {res:?}"
            );
        }
        let redir = net.open_head(&format!("{base}/r1"), &[]);
        assert!(matches!(redir, Ok(ref o) if o.status == 200 && o.url == format!("{base}/ok")));

        let missing = net.open_head(&format!("{base}/missing"), &[]);
        assert!(matches!(missing, Err(NetError::Http { code: 404, .. })));
        let reqs = server.requests.lock().expect("lock requests");
        let h404_gets = reqs
            .iter()
            .filter(|(m, p)| m == "GET" && p == "/h404")
            .count();
        let missing_gets = reqs
            .iter()
            .filter(|(m, p)| m == "GET" && p == "/missing")
            .count();
        assert_eq!(h404_gets, 1, "404 on HEAD must fall back to GET");
        assert_eq!(missing_gets, 1, "404 on HEAD retries GET once then fails");
        drop(reqs);

        let retry = net.open_head(&format!("{base}/retry"), &[]);
        assert!(matches!(
            retry,
            Err(NetError::Http {
                code: 429,
                retry_after: Some(ref ra),
                ..
            }) if ra == "7"
        ));
        assert!(matches!(
            net.open_head(&format!("{base}/drop"), &[]),
            Err(NetError::Url(_))
        ));
        assert!(matches!(
            net.open_head("ftp://example.com/x", &[]),
            Err(NetError::Url(_))
        ));
    }

    #[test]
    fn default_opener_open_head_delegates_to_open() {
        struct OnlyOpen;
        impl Opener for OnlyOpen {
            fn open(&mut self, url: &str, _: &[(&str, String)]) -> Result<Opened, NetError> {
                Ok(Opened {
                    status: 200,
                    url: url.to_owned(),
                    body: b"body".to_vec(),
                })
            }
        }
        let mut opener = OnlyOpen;
        let res = opener.open_head("https://example.com/", &[]);
        assert!(matches!(res, Ok(ref o) if o.body == b"body"));
    }

    #[test]
    fn target_and_repo_dedup_and_host_queue_cache_hosts() {
        let hrefs = vec![
            "https://example.com/a".to_owned(),
            "https://example.com/b".to_owned(),
            "https://example.com/a".to_owned(),
            "https://github.com/ryanduguid/Ozzit".to_owned(),
            "https://github.com/ryanduguid/ozzit/issues".to_owned(),
            "https://github.com/ryanduguid/other".to_owned(),
        ];
        let targets = fetch_targets(&hrefs, false);
        assert_eq!(targets.len(), 5);
        assert_eq!(targets[0], "https://example.com/a");
        assert_eq!(targets[1], "https://example.com/b");
        assert_eq!(own_repositories(&targets), vec!["ozzit", "other"]);

        let queue = HostQueue::new(vec![
            "https://Example.COM/1".to_owned(),
            "https://example.com/2".to_owned(),
        ]);
        let first = queue.take();
        assert_eq!(
            first,
            Some(("https://Example.COM/1".to_owned(), "example.com".to_owned()))
        );
        queue.done("example.com");
    }

    #[test]
    fn check_pages_online_reuses_single_scan_and_reports_read_error() {
        let server = MockServer::start(sample_handler);
        let base = format!("http://localhost:{}", server.port);
        let dir = tempfile::tempdir().expect("tempdir");
        let manual = CI_MANUAL_URLS[0];
        let _ = std::fs::write(
            dir.path().join("index.html"),
            format!(
                "<html><body><a href=\"{base}/ok\">ok</a>\
                 <a href=\"{manual}\">m</a><a href=\"\">empty</a></body></html>"
            ),
        );
        let _ = std::fs::write(dir.path().join("404.html"), "<html><body>404</body></html>");
        let _ = std::fs::write(dir.path().join("llms.txt"), format!("[ok]({base}/ok)\n"));

        let pages = crate::seo_core::html_files(dir.path());
        let agent = build_agent();
        let mut opener = PooledNetwork(agent.clone());
        let mut clock = SystemClock;
        let mut lines = Vec::new();
        let mut out = |line: &str| lines.push(line.to_owned());
        let mut checker = Checker::new(dir.path().to_path_buf(), &mut opener, &mut clock, &mut out);
        checker.actions = true;
        let failures = check_pages(&mut checker, &pages, &agent, false);
        assert!(matches!(failures, Ok(ref list) if list.len() == 1 && list[0].contains("empty")));

        let missing = vec![dir.path().join("absent.html")];
        assert!(scan_pages(&checker, &missing).is_err());
        drop(checker);
        assert!(!lines.is_empty(), "manual URL logs output line");
    }
}
