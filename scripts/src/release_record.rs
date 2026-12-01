// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! scripts/release_record.py: check the site's release claims against one reviewed record.
//!
//! `scripts/release_record.json` states what a page can mean by a version: the release a
//! reader can download (`published`), the release a page describes (`documented`) and
//! the release a preserved evaluation reproduced (`evaluations`). The default run is
//! offline; `--verify-live` reports drift against the public sources and changes nothing.
//! The live probes take a [`Live`] source so tests can answer for the network.
use crate::py;
use crate::pyformat::{format_value, py_str};
use crate::pyjson::{self, Json};
use crate::pyobj::type_name;
use crate::pyre::{I, S, re};
use crate::seo_core as core;
use std::path::{Path, PathBuf};
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(20);
const USER_AGENT: &str = "duguid-site-release-record/1 (+https://duguid.com.au)";
const GAP_MARKER: &str = "published release";
const UNPINNED_MARKERS: [&str; 3] = [
    "unpinned",
    "may reuse a cached",
    "does not guarantee the latest release",
];
pub const MISSING: &str = "no matching release";
const ABSENT_STATUSES: [u16; 2] = [404, 410];
pub const RELEASE_PAGE_SIZE: usize = 100;
const RELEASE_PAGES: usize = 10;
pub const FOUND: &str = "FOUND";
pub const INCONCLUSIVE: &str = "INCONCLUSIVE";
pub const ABSENT: &str = "ABSENT";
pub const CHANGED: &str = "CHANGED";
const REGISTRY_CLAIMS: [&str; 2] = ["active", "latest"];
/// Wording that says the registry lists another version or has not caught up; a page may
/// use it only while the record holds `published.registry_lag`.
const UNRECORDED_LAG: &str = r"\bregistry\s+(?:still\s+)?(?:lists|listed|shows|showed)\s+v?\d|\bregistry\s+(?:has|had)\s+not\s+(?:yet\s+)?caught\s+up";

type Result<T> = std::result::Result<T, String>;

/// One source's outcome: what was asked, the state it reached, and the detail.
#[derive(Debug, Clone, PartialEq)]
pub struct Probe {
    pub source: String,
    pub state: &'static str,
    pub detail: String,
}

fn found(source: &str, state: &'static str, detail: String) -> Probe {
    Probe {
        source: source.into(),
        state,
        detail,
    }
}

/// Why a live read stopped, with the Python exception it stands for.
#[derive(Debug, Clone, PartialEq)]
pub enum LiveError {
    /// An HTTP error status (urllib's HTTPError).
    Http(u16),
    /// Any other error caught as LIVE_ERRORS: the exception type and its text.
    Error(String, String),
    /// A source that answered clearly and disagrees with the record.
    Contradiction(String),
}

impl LiveError {
    fn value(message: &str) -> Self {
        LiveError::Error("ValueError".into(), message.into())
    }

    fn key(key: &str) -> Self {
        LiveError::Error("KeyError".into(), py::repr_str(key))
    }

    fn detail(&self) -> String {
        match self {
            LiveError::Http(code) => format!("HTTPError: HTTP Error {code}: {}", reason(*code)),
            LiveError::Error(kind, message) => format!("{kind}: {message}"),
            LiveError::Contradiction(message) => message.clone(),
        }
    }
}

fn reason(code: u16) -> &'static str {
    ureq::http::StatusCode::from_u16(code)
        .ok()
        .and_then(|s| s.canonical_reason())
        .unwrap_or("")
}

/// The public sources: a JSON document and raw bytes, as urlopen reads them.
pub trait Live {
    fn json(&mut self, url: &str) -> std::result::Result<Json, LiveError>;
    fn bytes(&mut self, url: &str) -> std::result::Result<Vec<u8>, LiveError>;
}

/// The network, through ureq.
pub struct Network;

/// The Authorization header for `url`. Unauthenticated GitHub API calls share 60 an
/// hour per runner address, so CI passes its token; it goes only to api.github.com.
pub fn authorization(token: Option<&str>, url: &str) -> Option<String> {
    token
        .filter(|t| !t.is_empty() && url.starts_with("https://api.github.com/"))
        .map(|t| format!("Bearer {t}"))
}

fn get(url: &str, accept_json: bool) -> std::result::Result<Vec<u8>, LiveError> {
    let token = std::env::var("GH_TOKEN").ok();
    get_with(
        url,
        accept_json,
        authorization(token.as_deref(), url),
        TIMEOUT,
    )
}

/// One GET as urlopen makes it, with its Authorization header and time limit given.
pub fn get_with(
    url: &str,
    accept_json: bool,
    authorization: Option<String>,
    timeout: Duration,
) -> std::result::Result<Vec<u8>, LiveError> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .user_agent(USER_AGENT)
        .build()
        .into();
    let mut request = agent.get(url);
    if accept_json {
        request = request.header("Accept", "application/json");
    }
    if let Some(value) = authorization {
        request = request.header("Authorization", value);
    }
    match request.call() {
        Ok(mut response) => response
            .body_mut()
            .with_config()
            .limit(u64::MAX)
            .read_to_vec()
            .map_err(|e| LiveError::Error("URLError".into(), format!("<urlopen error {e}>"))), // LCOV_EXCL_LINE: needs the network: a request that fails in transport
        Err(ureq::Error::StatusCode(code)) => Err(LiveError::Http(code)),
        Err(ureq::Error::Timeout(_)) => Err(LiveError::Error(
            "TimeoutError".into(),
            "The read operation timed out".into(),
        )),
        Err(e) => Err(LiveError::Error(
            "URLError".into(),
            format!("<urlopen error {e}>"),
        )),
    }
}

impl Live for Network {
    fn json(&mut self, url: &str) -> std::result::Result<Json, LiveError> {
        if let Some(message) = request_url_error(url) {
            return Err(LiveError::value(&message));
        }
        pyjson::loads_bytes(&get(url, true)?)
            .map_err(|e| LiveError::Error("JSONDecodeError".into(), e.to_string()))
    }

    fn bytes(&mut self, url: &str) -> std::result::Result<Vec<u8>, LiveError> {
        get(url, false)
    }
}

/// `urllib.request.Request(url)`'s own check: after unwrapping `<...>` and `URL:` and
/// dropping a fragment, the URL must start with a scheme.
fn request_url_error(url: &str) -> Option<String> {
    let mut unwrapped = py::strip(url);
    if unwrapped.len() >= 2 && unwrapped.starts_with('<') && unwrapped.ends_with('>') {
        unwrapped = py::strip(&unwrapped[1..unwrapped.len() - 1]);
    }
    if let Some(rest) = unwrapped.strip_prefix("URL:") {
        unwrapped = py::strip(rest);
    }
    let without_fragment = unwrapped
        .rsplit_once('#')
        .map_or(unwrapped, |(head, _)| head);
    match without_fragment.find(['/', ':']) {
        Some(i) if i > 0 && without_fragment[i..].starts_with(':') => None,
        _ => Some(format!("unknown url type: {}", py::repr_str(unwrapped))),
    }
}

pub fn record_path(root: &Path) -> PathBuf {
    py::resolve(root)
        .join("scripts")
        .join("release_record.json")
}

pub fn load(root: &Path) -> Result<Json> {
    pyjson::loads(&crate::read(&record_path(root))?)
        .map_err(|e| format!("json.decoder.JSONDecodeError: {e}"))
}

// ------------------------------------------------------------------ Python helpers

fn not_subscriptable(value: &Json) -> String {
    format!(
        "TypeError: '{}' object is not subscriptable",
        type_name(value)
    )
}

/// `value[key]` for a dict value; other kinds raise as Python would.
fn item<'a>(value: &'a Json, key: &str) -> Result<&'a Json> {
    match value {
        Json::Object(_) => value
            .get(key)
            .ok_or_else(|| format!("KeyError: {}", py::repr_str(key))),
        Json::Array(_) => Err("TypeError: list indices must be integers or slices, not str".into()),
        Json::Str(_) => Err("TypeError: string indices must be integers, not 'str'".into()),
        other => Err(not_subscriptable(other)),
    }
}

/// `value.get(key)` for a dict value.
fn get_key<'a>(value: &'a Json, key: &str) -> Result<Option<&'a Json>> {
    match value {
        Json::Object(_) => Ok(value.get(key)),
        other => Err(format!(
            "AttributeError: '{}' object has no attribute 'get'",
            type_name(other)
        )),
    }
}

fn text(value: &Json) -> Result<&str> {
    match value {
        Json::Str(s) => Ok(s),
        other => Err(format!("TypeError: must be str, not {}", type_name(other))),
    }
}

/// `key in value` for a dict, list or str.
fn contains(value: &Json, key: &str) -> Result<bool> {
    match value {
        Json::Object(_) => Ok(value.get(key).is_some()),
        Json::Array(items) => Ok(items.iter().any(|i| i.py_eq(&Json::str_obj(key)))),
        Json::Str(s) => Ok(s.contains(key)),
        other => Err(format!(
            "TypeError: argument of type '{}' is not iterable",
            type_name(other)
        )),
    }
}

fn dict_items(value: &Json) -> Result<&Vec<(String, Json)>> {
    match value {
        Json::Object(pairs) => Ok(pairs),
        other => Err(format!(
            "AttributeError: '{}' object has no attribute 'items'",
            type_name(other)
        )),
    }
}

fn iter_items(value: Option<&Json>) -> Result<Vec<Json>> {
    match value {
        None => Ok(Vec::new()),
        Some(v) => crate::pyobj::iterate(v),
    }
}

fn page_text(root: &Path, rel: &str) -> Result<(String, String)> {
    let html = crate::read(&root.join(rel))?;
    let visible = core::visible_text(&html);
    Ok((html, visible))
}

fn software_versions(html: &str, rel: &str, failures: &mut Vec<String>) -> Result<Vec<String>> {
    let mut versions = Vec::new();
    for block in core::json_ld_blocks(html, rel, failures) {
        for node in core::nodes(&block) {
            if let Some(version) = node.get("softwareVersion") {
                versions.push(py_str(version)?);
            }
        }
    }
    Ok(versions)
}

fn count(haystack: &str, needle: &str) -> usize {
    if needle.is_empty() {
        haystack.chars().count() + 1
    } else {
        haystack.matches(needle).count()
    }
}

fn check_component(root: &Path, name: &str, component: &Json) -> Result<Vec<String>> {
    let mut failures = Vec::new();
    let documented = get_key(component, "documented")?;
    let published = item(component, "published")?;
    let Some(documented) = documented.filter(|d| d.truthy()) else {
        return Ok(failures);
    };
    if !contains(documented, "page")? {
        return Ok(failures);
    }
    let rel = text(item(documented, "page")?)?;
    if !root.join(rel).is_file() {
        return Ok(vec![format!(
            "{rel}: missing page for the {name} release record"
        )]);
    }
    let (html, visible) = page_text(root, rel)?;
    if let Some(label) = get_key(documented, "visible_label")?.filter(|l| !matches!(l, Json::Null))
    {
        let label = text(label)?;
        let found = count(&visible, label);
        if found != 1 {
            failures.push(format!(
                "{rel}: expected exactly one visible {}, found {found}",
                py::repr_str(label)
            ));
        }
    }
    // A registry lag is recorded data, so the page's sentence about it cannot outlive it.
    match registry_lag(published)? {
        Some((_, sentence)) if !visible.contains(&sentence) => failures.push(format!(
            "{rel}: does not state the recorded MCP registry lag {}",
            py::repr_str(&sentence)
        )),
        None if get_key(published, "registry_url")?.is_some_and(Json::truthy)
            && re(UNRECORDED_LAG, I).search(&visible).is_some() =>
        {
            failures.push(format!(
                "{rel}: states an MCP registry lag that the release record does not; \
                 record it as published.registry_lag or remove the sentence"
            ));
        }
        _ => {}
    }
    if let Some((_, sentence)) = pypi_lag(published)?
        && !visible.contains(&sentence)
    {
        failures.push(format!(
            "{rel}: does not state the recorded PyPI lag {}",
            py::repr_str(&sentence)
        ));
    }
    let published_version = item(published, "version")?;
    let documented_version = get_key(documented, "version")?.filter(|v| !matches!(v, Json::Null));
    if let Some(version) = documented_version
        && !version.py_eq(published_version)
    {
        // A documented release may lag, but the gap must be stated with both versions.
        let visible_html = core::visible_html(&html);
        let paragraphs = re(r"<p\b[^>]*>.*?</p>", S | I).findall(&visible_html);
        // Evaluated lazily, as Python's `and` chain is: a non-string version only
        // raises once a paragraph carries the marker.
        let mut named = false;
        for paragraph in &paragraphs {
            let t = core::visible_text(paragraph);
            if t.contains(GAP_MARKER)
                && t.contains(text(published_version)?)
                && t.contains(text(version)?)
            {
                named = true;
                break;
            }
        }
        if !named {
            failures.push(format!(
                "{rel}: documents {name} {} while {} is published, without naming the difference",
                py_str(version)?,
                py_str(published_version)?
            ));
        }
    }
    if let Some(declared) =
        get_key(documented, "software_version")?.filter(|d| !matches!(d, Json::Null))
    {
        let versions = software_versions(&html, rel, &mut failures)?;
        if !(versions.len() == 1 && Json::Str(versions[0].clone()).py_eq(declared)) {
            failures.push(format!(
                "{rel}: structured softwareVersion is {}, expected [{}]",
                Json::Array(versions.into_iter().map(Json::Str).collect()).repr(),
                declared.repr()
            ));
        }
    }
    // Every recorded URL must be an anchor a reader can see and follow.
    let visible_links = core::anchor_hrefs(&core::visible_html(&html));
    let release_url = item(published, "release_url")?;
    if !visible_links
        .iter()
        .any(|l| Json::Str(l.clone()).py_eq(release_url))
    {
        failures.push(format!("{rel}: does not link the published release record"));
    }
    // A page documenting the published asset must let a reader check the file it links.
    if documented_version.is_none_or(|v| v.py_eq(published_version))
        && contains(published, "asset_sha256")?
    {
        let download_url = item(published, "download_url")?;
        if !visible_links
            .iter()
            .any(|l| Json::Str(l.clone()).py_eq(download_url))
        {
            failures.push(format!("{rel}: does not link the published download"));
        }
        let size = format_value(item(published, "asset_bytes")?, ",")? + " bytes";
        for value in [text(item(published, "asset_sha256")?)?, &size] {
            if !visible.contains(value) {
                failures.push(format!(
                    "{rel}: does not show the published asset's {value}"
                ));
            }
        }
    }
    for supporting in iter_items(get_key(documented, "supporting_files")?)? {
        let tag = py_str(item(documented, "tag")?)?;
        let expected = format!(
            "{}/blob/{tag}/{}",
            py_str(item(component, "repository")?)?,
            py_str(&supporting)?
        );
        if !visible_links.contains(&expected) {
            failures.push(format!(
                "{rel}: {} must be linked at {tag}, the release this page documents",
                py_str(&supporting)?
            ));
        }
    }
    // Validate the pins of the release the page documents, including older guides.
    let empty = Json::Object(Vec::new());
    let or_empty = |value: Option<&Json>| -> Json {
        value
            .filter(|v| v.truthy())
            .cloned()
            .unwrap_or_else(|| empty.clone())
    };
    let component_engines = or_empty(get_key(component, "pinned_engines")?);
    let mut engines = component_engines.clone();
    let lagging = documented_version.is_some_and(|v| !v.py_eq(published_version));
    if lagging {
        engines = or_empty(get_key(documented, "pinned_engines")?);
    }
    let mut union: Vec<String> = dict_items(&component_engines)
        .map_err(|_| "TypeError: unsupported operand type(s) for |".to_owned())?
        .iter()
        .map(|(k, _)| k.clone())
        .collect();
    for (k, _) in dict_items(&engines)
        .map_err(|_| "TypeError: unsupported operand type(s) for |".to_owned())?
    {
        if !union.contains(k) {
            union.push(k.clone());
        }
    }
    let release_named = match documented_version {
        Some(v) if v.truthy() => py_str(v)?,
        _ => py_str(published_version)?,
    };
    for engine in union {
        if !visible.contains(&engine) {
            continue;
        }
        let mut stated: Vec<String> = re(
            &format!(r"{}\s+(\d+\.\d+\.\d+)", crate::pyre::escape(&engine)),
            0,
        )
        .findall(&visible);
        stated.sort();
        stated.dedup();
        if stated.is_empty() {
            continue;
        }
        match engines.get(&engine) {
            None => failures.push(format!(
                "{rel}: missing engine pin for {engine} in documented release {release_named}"
            )),
            Some(pin) => {
                let pin_text = py_str(pin)?;
                if !(stated.len() == 1 && Json::Str(stated[0].clone()).py_eq(pin)) {
                    failures.push(format!(
                        "{rel}: names {engine} {} but {name} {release_named} pins {pin_text}",
                        Json::Array(stated.into_iter().map(Json::Str).collect()).repr()
                    ));
                }
            }
        }
    }
    let raw = core::raw_text(&html);
    for command in iter_items(get_key(component, "pinned_commands")?)? {
        if !raw.contains(text(&command)?) {
            failures.push(format!(
                "{rel}: pinned reproduction command is missing: {}",
                py_str(&command)?
            ));
        }
    }
    let mut tracked = false;
    for command in iter_items(get_key(component, "tracking_commands")?)? {
        if raw.contains(text(&command)?) {
            tracked = true;
            break;
        }
    }
    // An unpinned uvx command may reuse a cached environment or an installed tool.
    if tracked && !UNPINNED_MARKERS.iter().all(|m| visible.contains(m)) {
        failures.push(format!(
            "{rel}: unpinned adoption commands must say they are unpinned and that uvx may reuse a cached or installed version"
        ));
    }
    Ok(failures)
}

/// No page may present an unreleased default-branch version as downloadable.
fn check_unreleased(root: &Path, name: &str, component: &Json) -> Result<Vec<String>> {
    let Some(unreleased) = get_key(component, "unreleased_default_branch")?.filter(|u| u.truthy())
    else {
        return Ok(Vec::new());
    };
    let version = text(item(unreleased, "version")?)?;
    let repository = crate::pyre::escape(&py_str(item(component, "repository")?)?);
    let pattern = re(
        &format!(
            r#"href="{repository}/(?:releases/download|releases/tag)/v?{}[/"]"#,
            crate::pyre::escape(version)
        ),
        0,
    );
    let mut failures = Vec::new();
    for path in core::html_files(root) {
        if pattern.search(&crate::read(&path)?).is_some() {
            failures.push(format!(
                "{}: links {name} {version}, which is not published",
                core::rel(&path, root)
            ));
        }
    }
    Ok(failures)
}

/// Each preserved evaluation keeps its own historical release label.
fn check_evaluations(root: &Path, record: &Json) -> Result<Vec<String>> {
    let mut failures = Vec::new();
    for (rel, evaluation) in dict_items(item(record, "evaluations")?)? {
        if !root.join(rel).is_file() {
            failures.push(format!("{rel}: missing evaluation page"));
            continue;
        }
        let (_, visible) = page_text(root, rel)?;
        let label = get_key(evaluation, "label")?.filter(|l| l.truthy());
        let expected = match label {
            Some(label) => label,
            None => item(evaluation, "version")?,
        };
        if !visible.contains(text(expected)?) {
            failures.push(format!(
                "{rel}: preserved evaluation must keep release {} visible as {}",
                py_str(item(evaluation, "version")?)?,
                expected.repr()
            ));
        }
    }
    Ok(failures)
}

/// The record's registry lifecycle claims, or the ValueError text naming a bad one.
pub fn registry_claims(published: &Json) -> Result<std::result::Result<Vec<String>, String>> {
    let status = get_key(published, "registry_status")?;
    let text = match status {
        None => "",
        Some(Json::Str(s)) => s.as_str(),
        Some(other) => {
            return Ok(Err(format!(
                "registry_status must be a string, got {}",
                type_name(other)
            )));
        }
    };
    let mut claims: Vec<String> = text
        .split(',')
        .map(|part| py::strip(part).to_owned())
        .filter(|part| !part.is_empty())
        .collect();
    claims.sort();
    claims.dedup();
    let unknown: Vec<&String> = claims
        .iter()
        .filter(|c| !REGISTRY_CLAIMS.contains(&c.as_str()))
        .collect();
    if !unknown.is_empty() {
        return Ok(Err(format!(
            "registry_status claims {}; recognised claims are {}",
            unknown
                .iter()
                .map(|c| py::repr_str(c))
                .collect::<Vec<_>>()
                .join(", "),
            REGISTRY_CLAIMS.join(", ")
        )));
    }
    Ok(Ok(claims))
}

/// `published.registry_lag`: the older version the MCP registry still lists, and the
/// sentence in which the documented page says so.
fn registry_lag(published: &Json) -> Result<Option<(String, String)>> {
    lag(published, "registry_lag")
}

/// `published.pypi_lag`: the older version PyPI still serves whilst GitHub holds the
/// newer release, and the sentence in which the documented page says so.
fn pypi_lag(published: &Json) -> Result<Option<(String, String)>> {
    lag(published, "pypi_lag")
}

fn lag(published: &Json, key: &str) -> Result<Option<(String, String)>> {
    let Some(lag) = get_key(published, key)?.filter(|l| !matches!(l, Json::Null)) else {
        return Ok(None);
    };
    Ok(Some((
        text(item(lag, "version")?)?.to_owned(),
        text(item(lag, "sentence")?)?.to_owned(),
    )))
}

/// A recorded lag must be a different version, named in its own sentence, on a component
/// whose registry (`registry_lag`) or PyPI project (`pypi_lag`) `--verify-live` probes and
/// whose documented page shows the sentence.
fn check_registry_lag(name: &str, component: &Json) -> Result<Vec<String>> {
    let mut failures = check_lag(name, component, "registry_lag", "registry_url")?;
    failures.extend(check_lag(name, component, "pypi_lag", "pypi_url")?);
    Ok(failures)
}

fn check_lag(name: &str, component: &Json, key: &str, url_key: &str) -> Result<Vec<String>> {
    let published = item(component, "published")?;
    let Some((version, sentence)) = lag(published, key)? else {
        return Ok(Vec::new());
    };
    let mut failures = Vec::new();
    if !get_key(published, url_key)?.is_some_and(Json::truthy) {
        failures.push(format!(
            "{name}: {key} needs published.{url_key}, or no run checks it"
        ));
    }
    let documented_page = get_key(component, "documented")?
        .filter(|d| d.truthy())
        .map(|d| contains(d, "page"))
        .transpose()?;
    if documented_page != Some(true) {
        failures.push(format!(
            "{name}: {key} needs documented.page to show its sentence"
        ));
    }
    if Json::Str(version.clone()).py_eq(item(published, "version")?) {
        failures.push(format!(
            "{name}: {key} names {version}, the published version; remove it"
        ));
    }
    if !sentence.contains(&version) {
        failures.push(format!("{name}: {key} sentence must name {version}"));
    }
    Ok(failures)
}

/// Each `published_mentions` entry: a page that must show `text`, with `{version}` and
/// `{<engine>}` replaced by the published version and the published release's engine pins
/// (the component's `pinned_engines`).
fn check_mentions(root: &Path, name: &str, component: &Json) -> Result<Vec<String>> {
    let engines = get_key(component, "pinned_engines")?;
    let placeholder = regex::Regex::new(r"\{([A-Za-z0-9_-]+)\}").expect("valid pattern");
    let mut failures = Vec::new();
    for mention in iter_items(get_key(component, "published_mentions")?)? {
        let published_version = text(item(item(component, "published")?, "version")?)?;
        let rel = text(item(&mention, "page")?)?;
        let template = text(item(&mention, "text")?)?;
        let mut unknown = Vec::new();
        let expected = placeholder
            .replace_all(template, |found: &regex::Captures| {
                let field = &found[1];
                let value = if field == "version" {
                    Some(published_version.to_owned())
                } else {
                    match engines.and_then(|e| e.get(field)) {
                        Some(Json::Str(pin)) => Some(pin.clone()),
                        _ => None,
                    }
                };
                value.unwrap_or_else(|| {
                    unknown.push(format!("{{{field}}}"));
                    String::new()
                })
            })
            .into_owned();
        if !unknown.is_empty() {
            failures.push(format!(
                "{name}: published_mentions text names unknown field {}",
                unknown.join(", ")
            ));
            continue;
        }
        if !root.join(rel).is_file() {
            failures.push(format!("{rel}: missing page for the {name} release record"));
            continue;
        }
        let (_, visible) = page_text(root, rel)?;
        if !visible.contains(&expected) {
            failures.push(format!(
                "{rel}: does not show {} from the {name} release record",
                py::repr_str(&expected)
            ));
        }
    }
    Ok(failures)
}

/// Every release claim the record covers.
pub fn check_record(root: &Path, record: &Json) -> Result<Vec<String>> {
    let mut failures = Vec::new();
    for (name, component) in dict_items(item(record, "components")?)? {
        let published = item(component, "published")?;
        if let Err(error) = registry_claims(published)? {
            failures.push(format!("{name}: {error}"));
        }
        failures.extend(check_registry_lag(name, component)?);
        failures.extend(check_mentions(root, name, component)?);
        failures.extend(check_component(root, name, component)?);
        failures.extend(check_unreleased(root, name, component)?);
    }
    failures.extend(check_evaluations(root, record)?);
    Ok(failures)
}

// ------------------------------------------------------------------ live probes

type LiveResult<T> = std::result::Result<T, LiveError>;

fn live_item<'a>(value: &'a Json, key: &str) -> LiveResult<&'a Json> {
    match value {
        Json::Object(_) => value.get(key).ok_or_else(|| LiveError::key(key)),
        Json::Array(_) => Err(LiveError::Error(
            "TypeError".into(),
            "list indices must be integers or slices, not str".into(),
        )),
        Json::Str(_) => Err(LiveError::Error(
            "TypeError".into(),
            "string indices must be integers, not 'str'".into(),
        )),
        other => Err(LiveError::Error(
            "TypeError".into(),
            format!("'{}' object is not subscriptable", type_name(other)),
        )),
    }
}

fn live_str(value: &Json) -> LiveResult<String> {
    py_str(value).map_err(|e| LiveError::value(e.trim_start_matches("ValueError: ")))
}

/// A service response that is not an object is a changed contract, not a version.
fn mapping<'a>(value: &'a Json, place: &str) -> LiveResult<&'a Json> {
    match value {
        Json::Object(_) => Ok(value),
        other => Err(LiveError::value(&format!(
            "{place} returned {}, expected an object",
            type_name(other)
        ))),
    }
}

fn probe(source: &str, read: impl FnOnce() -> LiveResult<String>) -> Probe {
    match read() {
        Ok(detail) => found(source, FOUND, detail),
        Err(LiveError::Contradiction(message)) => found(source, CHANGED, message),
        Err(error) => found(source, INCONCLUSIVE, error.detail()),
    }
}

fn pypi_version(live: &mut dyn Live, published: &Json) -> LiveResult<String> {
    let url = live_str(live_item(published, "pypi_url")?)?;
    let name = url
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("")
        .to_owned();
    let payload = live.json(&format!("https://pypi.org/pypi/{name}/json"))?;
    let payload = mapping(&payload, "PyPI")?;
    let info = mapping(live_item(payload, "info")?, "PyPI info")?;
    live_str(live_item(info, "version")?)
}

fn registry_version(live: &mut dyn Live, published: &Json) -> LiveResult<String> {
    let url = live_str(live_item(published, "registry_url")?)?;
    let payload = live.json(&url)?;
    let payload = mapping(&payload, "the MCP registry")?;
    let server = mapping(
        payload.get("server").unwrap_or(payload),
        "the MCP registry server record",
    )?;
    let version = match server.get("version") {
        Some(Json::Str(v)) if !v.is_empty() => v.clone(),
        _ => {
            return Err(LiveError::value(
                "the MCP registry server record carries no version string",
            ));
        }
    };
    let claimed = registry_claims(published)
        .map_err(|e| LiveError::Error("AttributeError".into(), e))? // LCOV_EXCL_LINE: needs the network: a live registry record of the wrong shape
        .map_err(|e| LiveError::value(&e))?;
    if !claimed.is_empty() {
        let official = match payload.get("_meta") {
            Some(meta @ Json::Object(_)) => meta
                .get("io.modelcontextprotocol.registry/official")
                .cloned()
                .unwrap_or(Json::Object(Vec::new())),
            _ => Json::Object(Vec::new()),
        };
        let official = if matches!(official, Json::Object(_)) {
            official
        } else {
            Json::Object(Vec::new())
        };
        if claimed.iter().any(|c| c == "active") {
            match official.get("status") {
                Some(Json::Str(status)) if !status.is_empty() => {
                    if status != "active" {
                        return Err(LiveError::Contradiction(format!(
                            "the registry reports status {}, record claims active",
                            py::repr_str(status)
                        )));
                    }
                }
                _ => {
                    return Err(LiveError::value(
                        "the registry record carries no lifecycle status to check",
                    ));
                }
            }
        }
        if claimed.iter().any(|c| c == "latest") {
            match official.get("isLatest") {
                Some(Json::Bool(true)) => {}
                Some(Json::Bool(false)) => {
                    return Err(LiveError::Contradiction(
                        "the registry no longer marks this version latest, record claims latest"
                            .into(),
                    ));
                }
                _ => {
                    return Err(LiveError::value(
                        "the registry record carries no isLatest flag to check",
                    ));
                }
            }
        }
    }
    Ok(version)
}

/// Every published tag under one prefix, and whether the listing was exhausted.
pub fn release_tags(
    live: &mut dyn Live,
    owner_repo: &str,
    prefix: &str,
) -> LiveResult<(Vec<String>, bool)> {
    let mut tags = Vec::new();
    let mut exhausted = false;
    for page in 1..=RELEASE_PAGES {
        let releases = live.json(&format!(
            "https://api.github.com/repos/{owner_repo}/releases?per_page={RELEASE_PAGE_SIZE}&page={page}"
        ))?;
        let Json::Array(releases) = releases else {
            return Err(LiveError::value(
                "the GitHub releases endpoint returned an object, expected a list",
            ));
        };
        for release in &releases {
            if !matches!(release, Json::Object(_))
                || release.get("draft").is_some_and(Json::truthy)
                || release.get("prerelease").is_some_and(Json::truthy)
            {
                continue;
            }
            let name = match release.get("tag_name") {
                Some(tag) => live_str(tag)?,
                None => String::new(),
            };
            if name.starts_with(prefix) {
                tags.push(live_str(live_item(release, "tag_name")?)?);
            }
        }
        // A short page is the last page.
        if releases.len() < RELEASE_PAGE_SIZE {
            exhausted = true;
            break;
        }
    }
    Ok((tags, exhausted))
}

fn version_key(version: &str) -> Vec<num_bigint::BigInt> {
    re(r"\d+", 0)
        .findall(version)
        .iter()
        .map(|digits| py::parse_int(digits, 10).unwrap_or_default())
        .collect()
}

/// The repository as owner/name and the recorded tag, as both GitHub probes read them.
fn release_parts(component: &Json) -> LiveResult<(String, String)> {
    let published = live_item(component, "published")?;
    let repository = live_str(live_item(component, "repository")?)?;
    let owner_repo = repository
        .strip_prefix("https://github.com/")
        .unwrap_or(&repository)
        .to_owned();
    let release_url = live_item(published, "release_url")?;
    let Json::Str(release_url) = release_url else {
        return Err(LiveError::Error(
            "AttributeError".into(),
            format!(
                "'{}' object has no attribute 'rsplit'",
                type_name(release_url)
            ),
        ));
    };
    let tag = release_url.rsplit("/tag/").next().unwrap_or("").to_owned();
    Ok((owner_repo, tag))
}

fn github_version(live: &mut dyn Live, component: &Json) -> LiveResult<String> {
    let (owner_repo, tag) = release_parts(component)?;
    let version = live_item(live_item(component, "published")?, "version")?;
    let Json::Str(version) = version else {
        return Err(LiveError::Error(
            "TypeError".into(),
            format!(
                "removesuffix() argument must be str, not {}",
                if matches!(version, Json::Null) {
                    "None"
                } else {
                    type_name(version)
                }
            ),
        ));
    };
    let prefix = tag
        .strip_suffix(version.as_str())
        .unwrap_or(&tag)
        .to_owned();
    let (tags, exhausted) = release_tags(live, &owner_repo, &prefix)?;
    if tags.is_empty() {
        if !exhausted {
            return Err(LiveError::value(&format!(
                "stopped after {RELEASE_PAGES} pages without reaching the end of the release listing, so no conclusion about this release is possible"
            )));
        }
        return Ok(MISSING.into());
    }
    let skip = prefix.chars().count();
    let rest = |name: &str| name.chars().skip(skip).collect::<String>();
    let mut best = &tags[0];
    for tag in &tags[1..] {
        if version_key(&rest(tag)) > version_key(&rest(best)) {
            best = tag;
        }
    }
    Ok(rest(best))
}

/// Whether the exact recorded tag still has a published release.
fn recorded_release_exists(live: &mut dyn Live, component: &Json) -> LiveResult<String> {
    let (owner_repo, tag) = release_parts(component)?;
    match live.json(&format!(
        "https://api.github.com/repos/{owner_repo}/releases/tags/{tag}"
    )) {
        Ok(_) => Ok(tag),
        Err(LiveError::Http(code)) if ABSENT_STATUSES.contains(&code) => Ok(MISSING.into()),
        Err(error) => Err(error),
    }
}

/// Probe every public source this component declares, each on its own.
pub fn live_versions(live: &mut dyn Live, component: &Json) -> Result<Vec<Probe>> {
    let published = item(component, "published")?;
    let mut probes = Vec::new();
    if get_key(published, "pypi_url")?.is_some_and(Json::truthy) {
        probes.push(probe("pypi", || pypi_version(live, published)));
    }
    if get_key(published, "registry_url")?.is_some_and(Json::truthy) {
        probes.push(probe("registry", || registry_version(live, published)));
    }
    probes.push(probe("github", || github_version(live, component)));
    probes.push(probe("github recorded tag", || {
        recorded_release_exists(live, component)
    }));
    Ok(probes)
}

/// Whether the recorded release asset is still served with its recorded bytes.
pub fn live_asset(live: &mut dyn Live, published: &Json) -> Result<Option<Probe>> {
    let Some(url) = get_key(published, "download_url")?.filter(|u| u.truthy()) else {
        return Ok(None);
    };
    let url = py_str(url)?;
    // The Request is built before the guarded read, so a malformed URL stops the run.
    if let Some(message) = request_url_error(&url) {
        return Err(format!("ValueError: {message}"));
    }
    let served = match live.bytes(&url) {
        Ok(served) => served,
        Err(LiveError::Http(code)) if ABSENT_STATUSES.contains(&code) => {
            return Ok(Some(found(
                "asset",
                ABSENT,
                format!("HTTP {code}, the recorded asset is not served"),
            )));
        }
        Err(LiveError::Http(code)) => {
            return Ok(Some(found("asset", INCONCLUSIVE, format!("HTTP {code}"))));
        }
        Err(error) => return Ok(Some(found("asset", INCONCLUSIVE, error.detail()))),
    };
    if let Some(recorded) = get_key(published, "asset_bytes")?.filter(|r| !matches!(r, Json::Null))
        && !Json::Int(served.len().into()).py_eq(recorded)
    {
        return Ok(Some(found(
            "asset",
            CHANGED,
            format!("{} bytes, record says {}", served.len(), py_str(recorded)?),
        )));
    }
    if let Some(digest) = get_key(published, "asset_sha256")?.filter(|d| !matches!(d, Json::Null))
        && !Json::Str(crate::sha256(&served)).py_eq(digest)
    {
        return Ok(Some(found(
            "asset",
            CHANGED,
            "SHA-256 differs from the record".into(),
        )));
    }
    Ok(Some(found(
        "asset",
        FOUND,
        format!("{} bytes at the recorded SHA-256", served.len()),
    )))
}

/// The version probes for one component, replaceable in tests.
pub type Versions<'a> = dyn FnMut(&mut dyn Live, &Json) -> Result<Vec<Probe>> + 'a;

/// Report what each public source says about each recorded release, line by line.
/// The exit code: 1 when any source drifted, is absent or changed; 2 when no source
/// answered (every probe was inconclusive, as in an outage); otherwise 0.
pub fn verify_live(
    record: &Json,
    live: &mut dyn Live,
    versions: &mut Versions,
    out: &mut dyn FnMut(&str) -> Result<()>,
) -> Result<u8> {
    let mut drifted = false;
    let mut probed = false;
    let mut answered = false;
    for (name, component) in dict_items(item(record, "components")?)? {
        let recorded_value = item(item(component, "published")?, "version")?;
        let recorded = py_str(recorded_value)?;
        let mut probes = versions(live, component)?;
        if let Some(asset) = live_asset(live, item(component, "published")?)? {
            probes.push(asset);
        }
        for Probe {
            source,
            state,
            detail,
        } in probes
        {
            probed = true;
            answered |= state != INCONCLUSIVE;
            if state != FOUND {
                if state == ABSENT || state == CHANGED {
                    drifted = true;
                }
                out(&format!("{name}: {source} {state}, {detail}"))?;
                continue;
            }
            if source == "asset" {
                out(&format!("{name}: {source} matches, {detail}"))?;
                continue;
            }
            // A recorded registry lag is what the registry should report; the registry
            // catching up is drift, so the page's lag sentence is removed with it.
            let lag = match source.as_str() {
                "registry" => registry_lag(item(component, "published")?)?
                    .map(|l| (l, "the registry lags at {} per registry_lag")),
                "pypi" => pypi_lag(item(component, "published")?)?
                    .map(|l| (l, "PyPI lags at {} per pypi_lag")),
                _ => None,
            };
            let (expected, said) = match &lag {
                Some(((version, _), said)) => {
                    (Json::Str(version.clone()), said.replace("{}", version))
                }
                None => (recorded_value.clone(), recorded.clone()),
            };
            let matches = Json::Str(detail.clone()).py_eq(&expected)
                || (source == "github recorded tag" && detail != MISSING);
            if !matches {
                drifted = true;
            }
            let word = if matches { "matches" } else { "DRIFT" };
            out(&format!(
                "{name}: {source} reports {detail}, record says {said} ({word})"
            ))?;
        }
    }
    if drifted {
        out(
            "\nReview each drift, then update scripts/release_record.json and the pages it covers. A newer release alone does not change a preserved evaluation.",
        )?;
        return Ok(1);
    }
    Ok(if probed && !answered { 2 } else { 0 })
}

pub fn run(root: &Path, args: &[String]) -> Result<u8> {
    let say = |text: &str| crate::print_text(text, false).map_err(|e| e.to_string());
    let record = load(root)?;
    if args.iter().any(|a| a == "--verify-live") {
        let mut versions = |live: &mut dyn Live, component: &Json| live_versions(live, component);
        return verify_live(&record, &mut Network, &mut versions, &mut |line| {
            say(&format!("{line}\n"))
        });
    }
    // Standalone checks read rendered template data, as check_site already does.
    let content_root = if root.join("Gemfile").is_file() {
        crate::build_site::build(root, root)?
    } else {
        py::resolve(root)
    };
    let failures = check_record(&content_root, &record)?;
    for failure in &failures {
        say(&format!("  FAIL {failure}\n"))?;
    }
    if !failures.is_empty() {
        say(&format!("{} release-record failure(s)\n", failures.len()))?;
        return Ok(1);
    }
    say("release record matches the pages it covers\n")?;
    Ok(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn json(text: &str) -> Json {
        pyjson::loads(text).unwrap()
    }

    /// Answers each JSON read from a list of (URL, answer) pairs.
    struct Fake(Vec<(String, std::result::Result<Json, LiveError>)>);

    impl Live for Fake {
        fn json(&mut self, url: &str) -> std::result::Result<Json, LiveError> {
            self.0
                .iter()
                .find(|(u, _)| u == url)
                .unwrap_or_else(|| panic!("unexpected read {url}")) // LCOV_EXCL_LINE: cannot run in a passing suite: the test double panics only when a test fails
                .1
                .clone()
        }

        /// The text answer to `url`, served as bytes.
        fn bytes(&mut self, url: &str) -> std::result::Result<Vec<u8>, LiveError> {
            self.json(url)
                .map(|served| served.as_str().unwrap_or_default().as_bytes().to_vec())
        }
    }

    fn type_error(message: &str) -> LiveError {
        LiveError::Error("TypeError".into(), message.into())
    }

    #[test]
    fn an_http_error_names_its_status_and_reason_as_urllib_does() {
        assert_eq!(
            LiveError::Http(404).detail(),
            "HTTPError: HTTP Error 404: Not Found"
        );
        assert_eq!(LiveError::Http(599).detail(), "HTTPError: HTTP Error 599: ");
    }

    #[test]
    fn a_refused_connection_is_a_url_error() {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        // The listener is dropped, so nothing accepts on the port.
        let result = Network.bytes(&format!("http://127.0.0.1:{port}/"));
        assert!(
            matches!(&result, Err(LiveError::Error(kind, message))
                if kind == "URLError" && message.starts_with("<urlopen error ")),
            "{result:?}"
        );
    }

    #[test]
    fn python_lookups_on_the_wrong_kind_raise_pythons_errors() {
        assert_eq!(
            item(&json(r#""text""#), "k"),
            Err("TypeError: string indices must be integers, not 'str'".into())
        );
        assert_eq!(
            get_key(&json("[]"), "k"),
            Err("AttributeError: 'list' object has no attribute 'get'".into())
        );
        assert_eq!(
            text(&json("1")),
            Err("TypeError: must be str, not int".into())
        );
        assert_eq!(
            dict_items(&json("[]")),
            Err("AttributeError: 'list' object has no attribute 'items'".into())
        );
    }

    #[test]
    fn membership_follows_pythons_in_for_each_kind() {
        assert_eq!(contains(&json(r#"["page", "x"]"#), "page"), Ok(true));
        assert_eq!(contains(&json(r#"["pages"]"#), "page"), Ok(false));
        assert_eq!(contains(&json(r#""a page""#), "page"), Ok(true));
        assert_eq!(
            contains(&json("1"), "page"),
            Err("TypeError: argument of type 'int' is not iterable".into())
        );
    }

    #[test]
    fn counting_an_empty_needle_counts_every_gap_as_python_does() {
        assert_eq!(count("abc", ""), 4);
        assert_eq!(count("", ""), 1);
    }

    #[test]
    fn live_lookups_on_the_wrong_kind_raise_type_errors() {
        assert_eq!(
            live_item(&json("[]"), "k"),
            Err(type_error(
                "list indices must be integers or slices, not str"
            ))
        );
        assert_eq!(
            live_item(&json(r#""s""#), "k"),
            Err(type_error("string indices must be integers, not 'str'"))
        );
        assert_eq!(
            live_item(&json("null"), "k"),
            Err(type_error("'NoneType' object is not subscriptable"))
        );
    }

    #[test]
    fn a_registry_server_record_that_is_not_an_object_is_a_changed_contract() {
        let url = "https://registry.example/v0/servers/x";
        let mut live = Fake(vec![(url.into(), Ok(json(r#"{"server": 5}"#)))]);
        assert_eq!(
            registry_version(&mut live, &json(&format!(r#"{{"registry_url": "{url}"}}"#))),
            Err(LiveError::value(
                "the MCP registry server record returned int, expected an object"
            ))
        );
    }

    fn releases_url(page: usize) -> String {
        format!(
            "https://api.github.com/repos/o/r/releases?per_page={RELEASE_PAGE_SIZE}&page={page}"
        )
    }

    #[test]
    fn a_release_without_a_tag_is_skipped_under_a_prefix() {
        let mut live = Fake(vec![(
            releases_url(1),
            Ok(json(r#"[{"name": "untagged"}, {"tag_name": "v1.2.0"}]"#)),
        )]);
        assert_eq!(
            release_tags(&mut live, "o/r", "v"),
            Ok((vec!["v1.2.0".into()], true))
        );
    }

    fn component(version: &str) -> Json {
        json(&format!(
            r#"{{"repository": "https://github.com/o/r", "published": {{"release_url": "https://github.com/o/r/releases/tag/v1.0.0", "version": {version}}}}}"#
        ))
    }

    #[test]
    fn a_recorded_version_that_is_not_text_cannot_be_compared() {
        assert_eq!(
            github_version(&mut Fake(vec![]), &component("1")),
            Err(type_error("removesuffix() argument must be str, not int"))
        );
    }

    #[test]
    fn a_server_error_on_the_recorded_release_is_not_absence() {
        let url = "https://api.github.com/repos/o/r/releases/tags/v1.0.0";
        let mut live = Fake(vec![(url.into(), Err(LiveError::Http(500)))]);
        assert_eq!(
            recorded_release_exists(&mut live, &component(r#""1.0.0""#)),
            Err(LiveError::Http(500))
        );
        let mut live = Fake(vec![(url.into(), Err(LiveError::Http(410)))]);
        assert_eq!(
            recorded_release_exists(&mut live, &component(r#""1.0.0""#)),
            Ok(MISSING.into())
        );
    }

    #[test]
    fn a_served_asset_of_another_size_has_changed() {
        let url = "https://example.com/a.zip";
        let mut live = Fake(vec![(url.into(), Ok(Json::Str("abc".into())))]);
        let published = json(&format!(r#"{{"download_url": "{url}", "asset_bytes": 4}}"#));
        assert_eq!(
            live_asset(&mut live, &published),
            Ok(Some(found(
                "asset",
                CHANGED,
                "3 bytes, record says 4".into()
            )))
        );
    }

    #[test]
    fn verify_live_on_a_record_without_components_probes_nothing_and_passes() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("scripts")).unwrap();
        std::fs::write(
            root.path().join("scripts/release_record.json"),
            r#"{"components": {}}"#,
        )
        .unwrap();
        assert_eq!(run(root.path(), &["--verify-live".into()]), Ok(0));
    }

    #[test]
    fn a_component_with_no_documented_release_has_no_page_to_check() {
        let root = tempfile::tempdir().unwrap();
        let component = json(r#"{"documented": null, "published": {"version": "1.0.0"}}"#);
        assert_eq!(
            check_component(root.path(), "engine", &component),
            Ok(Vec::new())
        );
    }

    #[test]
    fn an_evaluation_without_a_label_keeps_its_version_visible() {
        let root = tempfile::tempdir().unwrap();
        let page = |text: &str| {
            std::fs::write(
                root.path().join("eval.html"),
                format!("<main><p>{text}</p></main>"),
            )
            .unwrap();
        };
        let record = json(r#"{"evaluations": {"eval.html": {"version": "1.2.0"}}}"#);
        page("Evaluated at release 1.2.0.");
        assert_eq!(check_evaluations(root.path(), &record), Ok(Vec::new()));
        page("Evaluated at an earlier release.");
        assert_eq!(
            check_evaluations(root.path(), &record),
            Ok(vec![
                "eval.html: preserved evaluation must keep release 1.2.0 visible as '1.2.0'"
                    .to_owned()
            ])
        );
    }
}
