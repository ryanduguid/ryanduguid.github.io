// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! test_contracts.py's release-record parts: current release claims, labelled historical
//! ones, unreleased versions, documented engine pins, and the live refresh against
//! stubbed sources.
mod common;

use common::{
    SavedFile, assert_clean, copied_site, expect_failure, json, rendered, replace_file, root,
};
use site_tools::pyformat::format_value;
use site_tools::pyjson::{self, Json};
use site_tools::release_record::{
    ABSENT, CHANGED, FOUND, INCONCLUSIVE, Live, LiveError, MISSING, Probe, check_record,
    live_asset, live_versions, load, registry_claims, release_tags, verify_live,
};
use site_tools::site_contracts::MCP_REL;
use std::collections::HashMap;
use std::path::Path;

/// `value[path...]`, creating missing keys as null.
fn at<'a>(value: &'a mut Json, path: &[&str]) -> &'a mut Json {
    let mut current = value;
    for key in path {
        let Json::Object(pairs) = current else {
            panic!("not an object at {key}")
        };
        let index = match pairs.iter().position(|(k, _)| k == key) {
            Some(i) => i,
            None => {
                pairs.push(((*key).to_owned(), Json::Null));
                pairs.len() - 1
            }
        };
        current = &mut pairs[index].1;
    }
    current
}

fn remove(value: &mut Json, path: &[&str], key: &str) {
    if let Json::Object(pairs) = at(value, path) {
        pairs.retain(|(k, _)| k != key);
    }
}

fn s(text: &str) -> Json {
    Json::Str(text.into())
}

fn rewrite(root: &Path, rel: &str, f: impl FnOnce(String) -> String) {
    let path = root.join(rel);
    let text = std::fs::read_to_string(&path).unwrap();
    std::fs::write(&path, f(text)).unwrap();
}

fn check(root: &Path, record: &Json) -> Vec<String> {
    check_record(root, record).unwrap()
}

#[test]
fn documented_engine_pins() {
    if !rendered() {
        return;
    }
    let mut record = load(root()).unwrap();
    *at(
        &mut record,
        &["components", "aus-accounting-mcp", "published", "version"],
    ) = s("9.9.9");
    let site = copied_site();
    replace_file(
        site.path(),
        MCP_REL,
        "australian-tax-calculators 0.2.0",
        "australian-tax-calculators 0.1.4",
    );
    expect_failure(
        "historical engine pin drift",
        &check(site.path(), &record),
        "but aus-accounting-mcp 0.9.0 pins 0.2.0",
    );
    let mut partial = record.clone();
    remove(
        &mut partial,
        &[
            "components",
            "aus-accounting-mcp",
            "documented",
            "pinned_engines",
        ],
        "australian-tax-calculators",
    );
    expect_failure(
        "omitted historical engine pin",
        &check(site.path(), &partial),
        "missing engine pin for australian-tax-calculators",
    );
    let mut missing = record.clone();
    remove(
        &mut missing,
        &["components", "aus-accounting-mcp", "documented"],
        "pinned_engines",
    );
    expect_failure(
        "missing historical engine pins",
        &check(root(), &missing),
        "missing engine pin for australian-tax-calculators",
    );

    let mut historical = record.clone();
    *at(
        &mut historical,
        &[
            "components",
            "aus-accounting-mcp",
            "documented",
            "pinned_engines",
            "fixture-engine",
        ],
    ) = s("1.0.0");
    replace_file(
        site.path(),
        MCP_REL,
        "<p class=\"page-meta\">",
        "<p>Uses fixture-engine 0.1.0.</p>\n<p class=\"page-meta\">",
    );
    expect_failure(
        "engine pinned by the documented release",
        &check(site.path(), &historical),
        "names fixture-engine ['0.1.0'] but aus-accounting-mcp 0.9.0 pins 1.0.0",
    );

    let mut newer = load(root()).unwrap();
    *at(
        &mut newer,
        &[
            "components",
            "aus-accounting-mcp",
            "pinned_engines",
            "new-engine",
        ],
    ) = s("1.0.0");
    assert_clean("new engine absent from older guide", &check(root(), &newer));
}

#[test]
fn release_claims() {
    if !rendered() {
        return;
    }
    assert_clean(
        "current release record",
        &check(root(), &load(root()).unwrap()),
    );
    let record = load(root()).unwrap();
    let mcp_version = published(&record, "version");
    let ozzit_release = record
        .get("components")
        .and_then(|components| components.get("ozzit"))
        .and_then(|ozzit| ozzit.get("published"))
        .and_then(|published| published.get("release_url"))
        .unwrap()
        .py_str();

    // Share one private copy across all sequential mutations in this test, restoring
    // each mutated file on scope exit.
    let site = copied_site();

    // A lag must name the difference; the same lag without that sentence fails.
    {
        let _saved = SavedFile::capture(site.path(), MCP_REL);
        let mut lagging = record.clone();
        *at(
            &mut lagging,
            &["components", "aus-accounting-mcp", "published", "version"],
        ) = s("9.9.9");
        replace_file(
            site.path(),
            MCP_REL,
            "<p class=\"page-meta\">",
            "<p>A different component has current published release 9.9.9.</p>\n<p class=\"page-meta\">",
        );
        expect_failure(
            "unlabelled release lag",
            &check(site.path(), &lagging),
            "without naming the difference",
        );
    }

    {
        let _saved = SavedFile::capture(site.path(), MCP_REL);
        let mut lagging = record.clone();
        *at(
            &mut lagging,
            &["components", "aus-accounting-mcp", "published", "version"],
        ) = s("9.9.9");
        *at(
            &mut lagging,
            &[
                "components",
                "aus-accounting-mcp",
                "published",
                "release_url",
            ],
        ) = s(
            "https://github.com/ryanduguid/australian-accounting/releases/tag/aus-accounting-mcp/v9.9.9",
        );
        replace_file(
            site.path(),
            MCP_REL,
            "<p class=\"page-meta\">",
            "<p>Release 9.9.9 is the current published release; this page still documents 0.9.0.</p>\n    <p class=\"page-meta\">",
        );
        let failures = check(site.path(), &lagging);
        assert!(
            !failures
                .iter()
                .any(|f| f.contains("without naming the difference")),
            "a labelled lag must pass: {failures:?}"
        );
    }

    // A preserved evaluation keeps the release it reproduced.
    {
        let _saved = SavedFile::capture(site.path(), "evaluate/manager-review-gate/index.html");
        rewrite(
            site.path(),
            "evaluate/manager-review-gate/index.html",
            |t| t.replace("0.1.3", "0.1.6"),
        );
        expect_failure(
            "historical evaluation release replaced",
            &check(site.path(), &record),
            "must keep release 0.1.3 visible",
        );
    }

    // An unreleased default-branch version must not be offered as a download.
    let mut unreleased = record.clone();
    *at(
        &mut unreleased,
        &["components", "ozzit", "unreleased_default_branch"],
    ) = pyjson::loads(r#"{"version": "3.6.1", "observed": "2026-09-20", "note": "Test fixture."}"#)
        .unwrap();
    {
        let _saved = SavedFile::capture(site.path(), "tools/ozzit/index.html");
        replace_file(
            site.path(),
            "tools/ozzit/index.html",
            &ozzit_release,
            "https://github.com/ryanduguid/Ozzit/releases/tag/v3.6.1",
        );
        expect_failure(
            "unreleased download offered",
            &check(site.path(), &unreleased),
            "which is not published",
        );
    }

    // Structured data must describe the release the page documents.
    {
        let _saved = SavedFile::capture(site.path(), MCP_REL);
        replace_file(
            site.path(),
            MCP_REL,
            &format!("\"softwareVersion\": \"{mcp_version}\""),
            "\"softwareVersion\": \"0.2.0\"",
        );
        expect_failure(
            "structured version drift",
            &check(site.path(), &record),
            "structured softwareVersion is",
        );
    }

    // Each published mention on the MCP guide must stay pinned to the published release.
    {
        let _saved = SavedFile::capture(site.path(), MCP_REL);
        replace_file(
            site.path(),
            MCP_REL,
            &format!(">{MCP}-bundle-v{}</a>", published(&record, "version")),
            &format!(">{MCP}-bundle-v0.17.0</a>"),
        );
        expect_failure(
            "bundle release left on an older version",
            &check(site.path(), &record),
            "does not show 'aus-accounting-mcp-bundle-v",
        );
    }

    // A lag the record claims must be a release the page actually names.
    {
        let mut lagging = record.clone();
        *at(
            &mut lagging,
            &["components", "aus-accounting-mcp", "documented", "version"],
        ) = s("0.1.0");
        remove(
            &mut lagging,
            &["components", "aus-accounting-mcp", "documented"],
            "software_version",
        );
        expect_failure(
            "documented release the page never names",
            &check(site.path(), &lagging),
            "without naming the difference",
        );
    }

    // A stale download hash or size on the page is a failure, not a lag. The asset
    // check applies to a page documenting the published release, so publish the
    // release the Ozzit page documents, whichever release is current.
    let mut asset_record = record.clone();
    let ozzit = at(&mut asset_record, &["components", "ozzit"]).clone();
    let tag = format_value(ozzit.get("documented").unwrap().get("tag").unwrap(), "").unwrap();
    let documented = |key: &str| {
        let own = ozzit.get("documented").unwrap().get(key);
        own.or_else(|| ozzit.get("published").unwrap().get(key))
            .unwrap()
            .clone()
    };
    let repository = "https://github.com/ryanduguid/Ozzit";
    for (key, value) in [
        ("version", documented("version")),
        ("asset_sha256", documented("asset_sha256")),
        ("asset_bytes", documented("asset_bytes")),
        (
            "release_url",
            s(&format!("{repository}/releases/tag/{tag}")),
        ),
        (
            "download_url",
            s(&format!("{repository}/releases/download/{tag}/ozzit.xlsx")),
        ),
    ] {
        *at(
            &mut asset_record,
            &["components", "ozzit", "published", key],
        ) = value;
    }
    let published = at(
        &mut asset_record.clone(),
        &["components", "ozzit", "published"],
    )
    .clone();
    let field = |key: &str| format_value(published.get(key).unwrap(), "").unwrap();
    let size = format_value(published.get("asset_bytes").unwrap(), ",").unwrap() + " bytes";
    for (stale, message) in [
        (field("asset_sha256"), "does not show the published asset's"),
        (size, "does not show the published asset's"),
        (
            format!("href=\"{}\"", field("download_url")),
            "does not link the published download",
        ),
    ] {
        let _saved = SavedFile::capture(site.path(), "tools/ozzit/index.html");
        rewrite(site.path(), "tools/ozzit/index.html", |t| {
            t.replace(&stale, "0")
        });
        expect_failure(
            &format!("stale asset detail {stale}"),
            &check(site.path(), &asset_record),
            message,
        );
    }

    // The release record must be a link a reader can follow, not a mention.
    let url = match at(
        &mut record.clone(),
        &["components", "ozzit", "published", "release_url"],
    ) {
        Json::Str(url) => url.clone(),
        _ => panic!("release_url"),
    };
    {
        let _saved = SavedFile::capture(site.path(), "tools/ozzit/index.html");
        rewrite(site.path(), "tools/ozzit/index.html", |t| {
            t.replace(&format!("href=\"{url}\""), &format!("data-was=\"{url}\""))
        });
        expect_failure(
            "release record mentioned but not linked",
            &check(site.path(), &record),
            "does not link the published release record",
        );
    }

    // When the documented release is current, its engine pins must agree.
    {
        let _saved_limits = SavedFile::capture(site.path(), "tools/limitations/index.html");
        let _saved_mcp = SavedFile::capture(site.path(), MCP_REL);
        let mut current = record.clone();
        *at(
            &mut current,
            &["components", "aus-accounting-mcp", "published", "version"],
        ) = s("0.9.0");
        *at(
            &mut current,
            &[
                "components",
                "aus-accounting-mcp",
                "published",
                "release_url",
            ],
        ) = s(
            "https://github.com/ryanduguid/australian-accounting/releases/tag/aus-accounting-mcp/v0.9.0",
        );
        let pins = at(
            &mut current,
            &[
                "components",
                "aus-accounting-mcp",
                "documented",
                "pinned_engines",
            ],
        )
        .clone();
        *at(
            &mut current,
            &["components", "aus-accounting-mcp", "pinned_engines"],
        ) = pins;
        // Both pages name the real published release and its engine pins; rewrite
        // those mentions to match the documented 0.9.0 release for this check.
        let engine_pin = |engine: &str| {
            record
                .get("components")
                .and_then(|c| c.get(MCP))
                .and_then(|m| m.get("pinned_engines"))
                .and_then(|p| p.get(engine))
                .and_then(|v| match v {
                    Json::Str(s) => Some(s.as_str()),
                    _ => None,
                })
                .unwrap()
                .to_owned()
        };
        let checker = engine_pin("payday-super-checker");
        let calculators = engine_pin("australian-tax-calculators");
        let gst = engine_pin("gst-review");
        for (page, from, to) in [
            (
                "tools/limitations/index.html",
                format!("aus-accounting-mcp {mcp_version}, pins checker {checker}"),
                "aus-accounting-mcp 0.9.0, pins checker 0.2.3".to_owned(),
            ),
            (
                MCP_REL,
                format!("aus-accounting-mcp/v{mcp_version}"),
                "aus-accounting-mcp/v0.9.0".to_owned(),
            ),
            (
                MCP_REL,
                format!("aus-accounting-mcp-bundle-v{mcp_version}"),
                "aus-accounting-mcp-bundle-v0.9.0".to_owned(),
            ),
            (
                MCP_REL,
                format!("calculator release {calculators}"),
                "calculator release 0.2.0".to_owned(),
            ),
            (
                MCP_REL,
                format!("GST review release {gst}"),
                "GST review release 0.1.0".to_owned(),
            ),
        ] {
            rewrite(site.path(), page, |t| t.replace(&from, &to));
        }
        assert_clean("matching engine pins", &check(site.path(), &current));
        replace_file(
            site.path(),
            MCP_REL,
            "australian-tax-calculators 0.2.0",
            "australian-tax-calculators 0.1.4",
        );
        expect_failure(
            "engine pin drift",
            &check(site.path(), &current),
            "but aus-accounting-mcp 0.9.0 pins 0.2.0",
        );
    }

    // An evaluation's label names its component, so an unrelated number cannot pass.
    {
        let _saved = SavedFile::capture(
            site.path(),
            "evaluate/xero-trial-balance-integrity/index.html",
        );
        rewrite(
            site.path(),
            "evaluate/xero-trial-balance-integrity/index.html",
            |t| {
                t.replace(
                    "xero-trial-balance-export/v0.1.6",
                    "some-other-package/v0.1.6",
                )
            },
        );
        expect_failure(
            "evaluation label replaced by a bare version",
            &check(site.path(), &record),
            "must keep release 0.1.6 visible",
        );
    }

    // A release URL hidden from readers does not satisfy the link contract.
    for markup in [
        format!("<!-- {url} -->"),
        format!("<script type=\"application/ld+json\">{{\"seeAlso\": \"{url}\"}}</script>"),
        format!("<span data-source=\"{url}\">see the release</span>"),
        format!("<p hidden><a href=\"{url}\">Release</a></p>"),
    ] {
        let _saved = SavedFile::capture(site.path(), "tools/ozzit/index.html");
        rewrite(site.path(), "tools/ozzit/index.html", |t| {
            t.replace(
                &format!("href=\"{url}\""),
                "href=\"https://example.org/elsewhere\"",
            )
            .replace("</main>", &format!("{markup}</main>"))
        });
        expect_failure(
            "release URL hidden",
            &check(site.path(), &record),
            "does not link the published release record",
        );
    }

    // Another repository's identical version number is not this unreleased download.
    {
        let _saved = SavedFile::capture(site.path(), "tools/ozzit/index.html");
        rewrite(site.path(), "tools/ozzit/index.html", |t| {
            t.replace(
                "</main>",
                "<p><a href=\"https://github.com/example/other/releases/tag/v3.6.1\">Another project's v3.6.1</a></p></main>",
            )
        });
        let unrelated: Vec<String> = check(site.path(), &unreleased)
            .into_iter()
            .filter(|f| f.contains("not published"))
            .collect();
        assert_clean("unrelated repository sharing a version number", &unrelated);
    }

    // A release-specific supporting file must be read at the documented release.
    let citation = format!("https://github.com/ryanduguid/Ozzit/blob/{tag}/CITATION.cff");
    let citation_failure = format!("CITATION.cff must be linked at {tag}");
    for replacement in ["main", "v3.6.1"] {
        let _saved = SavedFile::capture(site.path(), "tools/ozzit/index.html");
        rewrite(site.path(), "tools/ozzit/index.html", |t| {
            t.replace(
                &citation,
                &format!("https://github.com/ryanduguid/Ozzit/blob/{replacement}/CITATION.cff"),
            )
        });
        expect_failure(
            "citation retargeted",
            &check(site.path(), &record),
            &citation_failure,
        );
    }
    {
        let _saved = SavedFile::capture(site.path(), "tools/ozzit/index.html");
        rewrite(site.path(), "tools/ozzit/index.html", |t| {
            t.replace(
                &format!("href=\"{citation}\""),
                "href=\"https://example.org/elsewhere\"",
            )
            .replace("</main>", &format!("<!-- {citation} --></main>"))
        });
        expect_failure(
            "supporting evidence only in a comment",
            &check(site.path(), &record),
            &citation_failure,
        );
    }
    let unpinned: Vec<String> = check(site.path(), &record)
        .into_iter()
        .filter(|f| f.contains("github.com/ryanduguid/Ozzit\""))
        .collect();
    assert_clean("unpinned repository link", &unpinned);

    // A mistyped registry claim is a record error offline.
    for claim in [
        s("active, lastest"),
        s("inactive"),
        s("active latest"),
        Json::Int(7.into()),
    ] {
        let mut bad = record.clone();
        *at(
            &mut bad,
            &[
                "components",
                "aus-accounting-mcp",
                "published",
                "registry_status",
            ],
        ) = claim;
        expect_failure(
            "mistyped registry claim",
            &check(root(), &bad),
            "registry_status",
        );
    }
}

/// A stubbed network: JSON by a routing function, asset bytes or an HTTP status.
struct Stub<F: FnMut(&str) -> Result<Json, LiveError>> {
    json: F,
    bytes: Result<Vec<u8>, LiveError>,
}

impl<F: FnMut(&str) -> Result<Json, LiveError>> Live for Stub<F> {
    fn json(&mut self, url: &str) -> Result<Json, LiveError> {
        (self.json)(url)
    }

    fn bytes(&mut self, _: &str) -> Result<Vec<u8>, LiveError> {
        self.bytes.clone()
    }
}

fn stub<F: FnMut(&str) -> Result<Json, LiveError>>(json: F) -> Stub<F> {
    Stub {
        json,
        bytes: Err(LiveError::Http(500)),
    }
}

fn states(probes: Vec<Probe>) -> HashMap<String, (&'static str, String)> {
    probes
        .into_iter()
        .map(|p| (p.source, (p.state, p.detail)))
        .collect()
}

fn host_of(url: &str) -> String {
    site_tools::pyurl::hostname(&site_tools::pyurl::urlsplit(url).unwrap().netloc)
        .unwrap_or_default()
}

fn timeout(what: &str) -> LiveError {
    LiveError::Error("TimeoutError".into(), format!("{what} timed out"))
}

fn component(name: &str) -> Json {
    let mut record = load(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").as_path()).unwrap();
    at(&mut record, &["components", name]).clone()
}

#[test]
fn live_refresh_against_stubbed_sources() {
    let ozzit = component("ozzit");
    let mcp = component("aus-accounting-mcp");
    let probe = |live: &mut dyn Live, c: &Json| states(live_versions(live, c).unwrap());

    // An empty release list means the recorded release is gone: a finding.
    let absent = probe(&mut stub(|_| Ok(json("[]"))), &ozzit);
    assert_eq!(absent["github"], (FOUND, MISSING.to_owned()));

    // A changed response contract is inconclusive, never a version named "None".
    let shaped = probe(&mut stub(|_| Ok(json(r#"["unexpected shape"]"#))), &mcp);
    for source in ["pypi", "registry"] {
        assert_eq!(shaped[source].0, INCONCLUSIVE, "{shaped:?}");
    }
    assert_eq!(shaped["github"], (FOUND, MISSING.to_owned()));
    assert!(
        shaped.values().all(|(_, detail)| !detail.contains("None")),
        "{shaped:?}"
    );

    // A registry record without a version string is a changed contract.
    let versionless = probe(&mut stub(|_| Ok(json(r#"{"server": {}}"#))), &mcp);
    assert_eq!(versionless["registry"].0, INCONCLUSIVE);
    assert!(versionless["registry"].1.contains("no version string"));

    // One failing source must not suppress the others.
    let both = probe(
        &mut stub(|url| {
            if host_of(url) == "pypi.org" {
                return Ok(json(r#"{"info": {"version": "0.3.0"}}"#));
            }
            if host_of(url) == "registry.modelcontextprotocol.io" {
                return Err(timeout("registry"));
            }
            if url.contains("/releases/tags/") {
                return Ok(json(r#"{"tag_name": "aus-accounting-mcp/v0.3.0"}"#));
            }
            Ok(json(
                r#"[{"tag_name": "aus-accounting-mcp/v0.3.0", "draft": false, "prerelease": false}]"#,
            ))
        }),
        &mcp,
    );
    assert_eq!(both["pypi"], (FOUND, "0.3.0".to_owned()));
    assert_eq!(both["registry"].0, INCONCLUSIVE);
    assert_eq!(both["github"], (FOUND, "0.3.0".to_owned()));

    // The first source failing must not stop the last one being attempted.
    let after_first = probe(
        &mut stub(|url| {
            if host_of(url) == "pypi.org" {
                return Err(timeout("pypi"));
            }
            if url.contains("/releases/tags/") {
                return Ok(json(r#"{"tag_name": "aus-accounting-mcp/v0.2.2"}"#));
            }
            if host_of(url) == "registry.modelcontextprotocol.io" {
                return Ok(json(r#"{"server": {"version": "0.2.2"}}"#));
            }
            Ok(json(
                r#"[{"tag_name": "aus-accounting-mcp/v0.2.2", "draft": false, "prerelease": false}]"#,
            ))
        }),
        &mcp,
    );
    assert_eq!(after_first["pypi"].0, INCONCLUSIVE);
    assert_eq!(after_first["github"], (FOUND, "0.2.2".to_owned()));

    // A capped search establishes nothing.
    let full_page = Json::Array(
        (0..100)
            .map(|n| {
                json(&format!(
                    r#"{{"tag_name": "other/v0.{n}.0", "draft": false, "prerelease": false}}"#
                ))
            })
            .collect(),
    );
    let capped = probe(&mut stub(|_| Ok(full_page.clone())), &ozzit);
    assert_eq!(capped["github"].0, INCONCLUSIVE);
    assert!(capped["github"].1.contains("without reaching the end"));

    // Lifecycle metadata that contradicts the record is CHANGED.
    let with_meta = |meta: Option<&str>| {
        let mut record = json(r#"{"server": {"version": "0.2.2"}}"#);
        if let Some(meta) = meta {
            *at(&mut record, &["_meta"]) = Json::Object(vec![(
                "io.modelcontextprotocol.registry/official".into(),
                json(meta),
            )]);
        }
        record
    };
    for (meta, expected) in [
        (r#"{"status": "deprecated", "isLatest": true}"#, "status"),
        (r#"{"status": "active", "isLatest": false}"#, "latest"),
    ] {
        let answer = with_meta(Some(meta));
        let lifecycle = probe(&mut stub(|_| Ok(answer.clone())), &mcp);
        assert_eq!(lifecycle["registry"].0, CHANGED, "{lifecycle:?}");
        assert!(lifecycle["registry"].1.contains(expected));
    }
    for partial in [
        None,
        Some("{}"),
        Some(r#"{"status": "", "isLatest": true}"#),
        Some(r#"{"status": "active"}"#),
        Some(r#"{"status": "active", "isLatest": "true"}"#),
        Some(r#""official""#),
    ] {
        let answer = with_meta(partial);
        let lifecycle = probe(&mut stub(|_| Ok(answer.clone())), &mcp);
        assert_eq!(lifecycle["registry"].0, INCONCLUSIVE, "{partial:?}");
        let detail = &lifecycle["registry"].1;
        assert!(
            detail.contains("lifecycle") || detail.contains("isLatest"),
            "{detail}"
        );
    }
    let confirmed = with_meta(Some(r#"{"status": "active", "isLatest": true}"#));
    assert_eq!(
        probe(&mut stub(|_| Ok(confirmed.clone())), &mcp)["registry"],
        (FOUND, "0.2.2".to_owned())
    );

    // Each claim alone is checked against its own field only.
    for (claim, meta) in [
        ("active", r#"{"status": "active", "isLatest": false}"#),
        ("latest", r#"{"status": "deprecated", "isLatest": true}"#),
    ] {
        let mut alone = mcp.clone();
        *at(&mut alone, &["published", "registry_status"]) = s(claim);
        let answer = with_meta(Some(meta));
        assert_eq!(
            probe(&mut stub(|_| Ok(answer.clone())), &alone)["registry"],
            (FOUND, "0.2.2".to_owned()),
            "{claim}"
        );
    }

    // A mistyped claim is inconclusive live.
    for claim in [
        s("active, lastest"),
        s("inactive"),
        s("active latest"),
        Json::Int(7.into()),
    ] {
        let mut mistyped = mcp.clone();
        *at(&mut mistyped, &["published", "registry_status"]) = claim;
        let live = probe(&mut stub(|_| Ok(confirmed.clone())), &mistyped);
        assert_eq!(live["registry"].0, INCONCLUSIVE);
        assert!(live["registry"].1.contains("registry_status"));
    }
    assert_eq!(
        registry_claims(&json(r#"{"registry_status": " latest ,active"}"#)).unwrap(),
        Ok(vec!["active".to_owned(), "latest".to_owned()])
    );
    assert_eq!(registry_claims(&json("{}")).unwrap(), Ok(vec![]));

    // Releases spanning pages: an older tag on page two is still found.
    let mut pages = stub(|url| {
        let page: usize = url.rsplit("page=").next().unwrap().parse().unwrap();
        Ok(if page == 1 {
            full_page.clone()
        } else {
            json(r#"[{"tag_name": "v3.4.1", "draft": false, "prerelease": false}]"#)
        })
    });
    let (tags, exhausted) = release_tags(&mut pages, "ryanduguid/Ozzit", "v").unwrap();
    assert_eq!(tags, vec!["v3.4.1".to_owned()]);
    assert!(exhausted);
}

#[test]
fn asset_classification() {
    let ozzit = component("ozzit");
    let published = ozzit.get("published").unwrap().clone();
    let asset = |bytes: Result<Vec<u8>, LiveError>, published: &Json| {
        let mut live = Stub {
            json: |_: &str| Ok(Json::Null),
            bytes,
        };
        live_asset(&mut live, published).unwrap().unwrap()
    };
    for status in [404, 410] {
        let probe = asset(Err(LiveError::Http(status)), &published);
        assert_eq!(probe.state, ABSENT);
        assert!(probe.detail.contains(&status.to_string()));
    }
    for status in [401, 403, 408, 429, 500, 503] {
        assert_eq!(
            asset(Err(LiveError::Http(status)), &published).state,
            INCONCLUSIVE
        );
    }
    assert_eq!(asset(Err(timeout("asset")), &published).state, INCONCLUSIVE);
    let size = match published.get("asset_bytes") {
        Some(Json::Int(n)) => usize::try_from(n.clone()).unwrap(),
        _ => panic!("asset_bytes"),
    };
    let served = vec![b'x'; size];
    let probe = asset(Ok(served.clone()), &published);
    assert_eq!(probe.state, CHANGED);
    assert!(probe.detail.contains("SHA-256 differs"));
    let probe = asset(Ok(b"short".to_vec()), &published);
    assert_eq!(probe.state, CHANGED);
    assert!(probe.detail.contains("bytes, record says"));
    let mut matching = published.clone();
    *at(&mut matching, &["asset_bytes"]) = Json::Int(served.len().into());
    *at(&mut matching, &["asset_sha256"]) = s(&site_tools::sha256(&served));
    assert_eq!(asset(Ok(served), &matching).state, FOUND);

    // An asset outage must not suppress version results already established.
    let record_path = site_tools::release_record::record_path(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("..").as_path(),
    );
    let before = std::fs::read(&record_path).unwrap();
    let record = load(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").as_path()).unwrap();
    let mut live = Stub {
        json: |_: &str| Ok(Json::Null),
        bytes: Err(LiveError::Http(429)),
    };
    let mut printed = Vec::new();
    let code = verify_live(
        &record,
        &mut live,
        &mut |_, _| {
            Ok(vec![Probe {
                source: "github".into(),
                state: FOUND,
                detail: "9.9.9".into(),
            }])
        },
        &mut |line| {
            printed.push(line.to_owned());
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(code, 1, "drift exits 1");
    let reported = printed.join("\n");
    assert!(reported.contains("github reports 9.9.9"), "{reported}");
    assert!(reported.contains("asset INCONCLUSIVE"), "{reported}");
    assert_eq!(
        std::fs::read(&record_path).unwrap(),
        before,
        "the refresh must not rewrite the record"
    );
}

/// `--verify-live` exits 0 when every source answers and matches, and 2 when no source
/// answered, so CI can tell drift (1) from an outage.
#[test]
fn verify_live_exit_codes() {
    let mut record = load(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").as_path()).unwrap();
    let Json::Object(components) = at(&mut record, &["components"]).clone() else {
        panic!("components")
    };
    for (name, _) in &components {
        remove(
            &mut record,
            &["components", name, "published"],
            "download_url",
        );
    }
    let outcome = |state: &'static str| {
        let mut live = Stub {
            json: |_: &str| Ok(Json::Null),
            bytes: Err(LiveError::Http(500)),
        };
        verify_live(
            &record,
            &mut live,
            &mut |_, component: &Json| {
                let version = match component.get("published").and_then(|p| p.get("version")) {
                    Some(Json::Str(version)) => version.clone(),
                    other => panic!("version {other:?}"),
                };
                Ok(vec![Probe {
                    source: "github".into(),
                    state,
                    detail: if state == FOUND {
                        version
                    } else {
                        "HTTPError: HTTP Error 503: Service Unavailable".into()
                    },
                }])
            },
            &mut |_| Ok(()),
        )
        .unwrap()
    };
    assert_eq!(outcome(FOUND), 0, "every source matches");
    assert_eq!(outcome(INCONCLUSIVE), 2, "no source answered");
}

const MCP: &str = "aus-accounting-mcp";
const LIMITATIONS_REL: &str = "tools/limitations/index.html";
const LIMITATIONS_TEMPLATE: &str =
    "The published server, aus-accounting-mcp {version}, pins checker {payday-super-checker}";

fn current_record() -> Json {
    load(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").as_path()).unwrap()
}

/// A root holding only the given pages, each a bare page whose main text is `text`.
fn fixture(pages: &[(&str, &str)]) -> tempfile::TempDir {
    let site = tempfile::tempdir().unwrap();
    for (rel, text) in pages {
        let path = site.path().join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(
            path,
            format!("<!doctype html><html><body><main><p>{text}</p></main></body></html>\n"),
        )
        .unwrap();
    }
    site
}

/// The failures that mention `about`; a fixture root lacks most pages the record covers.
fn failures_about(site: &Path, record: &Json, about: &str) -> Vec<String> {
    check(site, record)
        .into_iter()
        .filter(|failure| failure.contains(about))
        .collect()
}

fn published(record: &Json, key: &str) -> String {
    let path = ["components", MCP, "published", key];
    let mut value = record;
    for step in path {
        value = value.get(step).unwrap_or_else(|| panic!("{path:?}"));
    }
    match value {
        Json::Str(text) => text.clone(),
        other => panic!("{path:?} is {other:?}"),
    }
}

fn checker_pin(record: &Json) -> String {
    match record
        .get("components")
        .and_then(|c| c.get(MCP))
        .and_then(|c| c.get("pinned_engines"))
        .and_then(|p| p.get("payday-super-checker"))
    {
        Some(Json::Str(pin)) => pin.clone(),
        other => panic!("payday-super-checker pin: {other:?}"),
    }
}

/// The wording the MCP page kept after the registry caught up on 15 November 2026.
#[test]
fn an_unrecorded_registry_lag_is_rejected() {
    let mut record = current_record();
    remove(
        &mut record,
        &["components", MCP, "published"],
        "registry_lag",
    );
    let version = published(&record, "version");
    let stale = format!(
        "The current published release is aus-accounting-mcp/v{version}, verified on GitHub \
         and PyPI on 15 November 2026; the MCP registry still listed v0.8.0."
    );
    let site = fixture(&[(MCP_REL, &stale)]);
    expect_failure(
        "stale registry lag",
        &check(site.path(), &record),
        &format!("{MCP_REL}: states an MCP registry lag that the release record does not"),
    );
    for wording in [
        "the MCP registry lists v0.8.0",
        "the MCP registry has not yet caught up",
    ] {
        let site = fixture(&[(MCP_REL, wording)]);
        expect_failure(
            wording,
            &check(site.path(), &record),
            &format!("{MCP_REL}: states an MCP registry lag"),
        );
    }
    let site = fixture(&[(
        MCP_REL,
        "verified on GitHub, PyPI and the MCP registry on 15 November 2026.",
    )]);
    assert_clean(
        "no registry lag",
        &failures_about(site.path(), &record, "registry lag"),
    );
}

#[test]
fn a_recorded_registry_lag_must_be_stated() {
    let mut record = current_record();
    let version = published(&record, "version");
    *at(
        &mut record,
        &["components", MCP, "published", "registry_lag"],
    ) = json(r#"{"version": "0.8.0", "sentence": "the MCP registry still listed v0.8.0"}"#);

    let site = fixture(&[(MCP_REL, "verified on GitHub and PyPI on 15 November 2026.")]);
    expect_failure(
        "unstated registry lag",
        &check(site.path(), &record),
        &format!(
            "{MCP_REL}: does not state the recorded MCP registry lag \
             'the MCP registry still listed v0.8.0'"
        ),
    );
    let stated = format!(
        "verified on GitHub and PyPI on 15 November 2026; the MCP registry still listed \
         v0.8.0. Version {version} is current."
    );
    let site = fixture(&[(MCP_REL, &stated)]);
    assert_clean(
        "stated registry lag",
        &failures_about(site.path(), &record, "registry lag"),
    );

    let mut caught_up = record.clone();
    *at(
        &mut caught_up,
        &["components", MCP, "published", "registry_lag", "version"],
    ) = s(&version);
    expect_failure(
        "lag naming the published version",
        &check(site.path(), &caught_up),
        &format!("{MCP}: registry_lag names {version}, the published version"),
    );
    let mut unnamed = record.clone();
    *at(
        &mut unnamed,
        &["components", MCP, "published", "registry_lag", "sentence"],
    ) = s("the MCP registry lagged");
    expect_failure(
        "lag sentence without the lagging version",
        &check(site.path(), &unnamed),
        &format!("{MCP}: registry_lag sentence must name 0.8.0"),
    );
    let mut unprobed = record.clone();
    remove(
        &mut unprobed,
        &["components", MCP, "published"],
        "registry_url",
    );
    expect_failure(
        "lag without a registry to probe",
        &check(site.path(), &unprobed),
        &format!("{MCP}: registry_lag needs published.registry_url"),
    );
}

#[test]
fn published_mentions_hold_other_pages_to_the_record() {
    let mut record = current_record();
    *at(&mut record, &["components", MCP, "published_mentions"]) = Json::Array(vec![json(
        &format!(r#"{{"page": "{LIMITATIONS_REL}", "text": "{LIMITATIONS_TEMPLATE}"}}"#),
    )]);
    let expected = format!(
        "The published server, aus-accounting-mcp {}, pins checker {}",
        published(&record, "version"),
        checker_pin(&record)
    );

    // The limitations page named 0.3.0 and checker 0.1.9 long after 0.9.0 shipped.
    let stale = "The published server, aus-accounting-mcp 0.3.0, pins checker 0.1.9, so a \
                 result it returns never carries an extrapolated figure.";
    let site = fixture(&[(LIMITATIONS_REL, stale)]);
    expect_failure(
        "stale published version",
        &check(site.path(), &record),
        &format!("{LIMITATIONS_REL}: does not show '{expected}'"),
    );
    let current =
        format!("{expected}, so a result it returns never carries an extrapolated figure.");
    let site = fixture(&[(LIMITATIONS_REL, &current)]);
    assert_clean(
        "current published version",
        &failures_about(site.path(), &record, LIMITATIONS_REL),
    );

    let mut unknown = record.clone();
    *at(&mut unknown, &["components", MCP, "published_mentions"]) = Json::Array(vec![json(
        &format!(r#"{{"page": "{LIMITATIONS_REL}", "text": "pins {{no-such-engine}}"}}"#),
    )]);
    expect_failure(
        "unknown placeholder",
        &check(site.path(), &unknown),
        &format!("{MCP}: published_mentions text names unknown field {{no-such-engine}}"),
    );
    let empty = fixture(&[]);
    expect_failure(
        "missing mention page",
        &check(empty.path(), &record),
        &format!("{LIMITATIONS_REL}: missing page for the {MCP} release record"),
    );
}

/// The committed record holds the limitations page's server sentence, so check_site does.
#[test]
fn the_record_lists_the_limitations_page() {
    let record = current_record();
    let mentions = record
        .get("components")
        .and_then(|c| c.get(MCP))
        .and_then(|c| c.get("published_mentions"));
    let Some(Json::Array(mentions)) = mentions else {
        panic!("{MCP} has no published_mentions list")
    };
    assert!(
        mentions.iter().any(|m| {
            m.get("page") == Some(&s(LIMITATIONS_REL))
                && m.get("text") == Some(&s(LIMITATIONS_TEMPLATE))
        }),
        "{mentions:?}"
    );
}

/// The daily run reports the registry catching up with a recorded lag as drift, so the
/// lag sentence is removed rather than left behind.
#[test]
fn verify_live_reports_a_registry_that_caught_up() {
    let mut record = current_record();
    let version = published(&record, "version");
    *at(
        &mut record,
        &["components", MCP, "published", "registry_lag"],
    ) = json(r#"{"version": "0.8.0", "sentence": "the MCP registry still listed v0.8.0"}"#);
    let run = |record: &Json, registry: &str| {
        let mut live = stub(|_| Ok(Json::Null));
        let mut printed = Vec::new();
        let code = verify_live(
            record,
            &mut live,
            &mut |_, component: &Json| {
                let own = match component.get("published").and_then(|p| p.get("version")) {
                    Some(Json::Str(version)) => version.clone(),
                    other => panic!("version {other:?}"),
                };
                let is_mcp = component.get("distribution") == Some(&s(MCP));
                Ok(vec![Probe {
                    source: if is_mcp { "registry" } else { "github" }.into(),
                    state: FOUND,
                    detail: if is_mcp { registry.to_owned() } else { own },
                }])
            },
            &mut |line| {
                printed.push(line.to_owned());
                Ok(())
            },
        )
        .unwrap();
        (code, printed.join("\n"))
    };

    let (code, printed) = run(&record, "0.8.0");
    assert_eq!(code, 0, "the recorded lag holds: {printed}");
    assert!(printed.contains("registry reports 0.8.0"), "{printed}");
    assert!(!printed.contains("DRIFT"), "{printed}");

    let (code, printed) = run(&record, &version);
    assert_eq!(code, 1, "the registry caught up: {printed}");
    assert!(
        printed.contains(&format!("{MCP}: registry reports {version}"))
            && printed.contains("(DRIFT)")
            && printed.contains("registry_lag"),
        "{printed}"
    );

    remove(
        &mut record,
        &["components", MCP, "published"],
        "registry_lag",
    );
    let (code, printed) = run(&record, "0.8.0");
    assert_eq!(code, 1, "an unrecorded lag is drift: {printed}");
}

const FPA: &str = "au-fpa-pack";

/// GitHub can hold a newer release than PyPI whilst the owner publishes it. A recorded
/// `pypi_lag` is what PyPI should keep serving; PyPI catching up is drift, so the page's
/// sentence is removed with it.
#[test]
fn verify_live_holds_a_recorded_pypi_lag_until_pypi_catches_up() {
    let mut record = current_record();
    let version = {
        let component = record.get("components").and_then(|c| c.get(FPA)).unwrap();
        match component.get("published").and_then(|p| p.get("version")) {
            Some(Json::Str(version)) => version.clone(),
            other => panic!("version {other:?}"),
        }
    };
    // The committed record already holds the lag; start from the unrecorded case.
    remove(&mut record, &["components", FPA, "published"], "pypi_lag");
    let run = |record: &Json, pypi: &str| {
        let mut live = stub(|_| Ok(Json::Null));
        let mut printed = Vec::new();
        let code = verify_live(
            record,
            &mut live,
            &mut |_, component: &Json| {
                let own = match component.get("published").and_then(|p| p.get("version")) {
                    Some(Json::Str(version)) => version.clone(),
                    other => panic!("version {other:?}"),
                };
                let is_fpa = component.get("distribution") == Some(&s(FPA));
                let mut probes = vec![Probe {
                    source: "github".into(),
                    state: FOUND,
                    detail: own.clone(),
                }];
                if is_fpa {
                    probes.push(Probe {
                        source: "pypi".into(),
                        state: FOUND,
                        detail: pypi.to_owned(),
                    });
                }
                Ok(probes)
            },
            &mut |line| {
                printed.push(line.to_owned());
                Ok(())
            },
        )
        .unwrap();
        (code, printed.join("\n"))
    };

    let (code, printed) = run(&record, "0.0.1");
    assert_eq!(code, 1, "PyPI behind an unrecorded lag is drift: {printed}");
    assert!(
        printed.contains(&format!(
            "{FPA}: pypi reports 0.0.1, record says {version} (DRIFT)"
        )),
        "{printed}"
    );

    *at(&mut record, &["components", FPA, "published", "pypi_lag"]) =
        json(r#"{"version": "0.0.1", "sentence": "PyPI still serves au-fpa-pack 0.0.1."}"#);
    let (code, printed) = run(&record, "0.0.1");
    assert_eq!(code, 0, "the recorded lag holds: {printed}");
    assert!(
        printed.contains(&format!(
            "{FPA}: pypi reports 0.0.1, record says PyPI lags at 0.0.1 per pypi_lag (matches)"
        )),
        "{printed}"
    );

    let (code, printed) = run(&record, &version);
    assert_eq!(code, 1, "PyPI caught up: {printed}");
    assert!(
        printed.contains("(DRIFT)") && printed.contains("pypi_lag"),
        "{printed}"
    );
}

#[test]
fn a_recorded_pypi_lag_must_be_stated_and_differ() {
    let mut record = current_record();
    let page = match record
        .get("components")
        .and_then(|c| c.get(FPA))
        .and_then(|c| c.get("documented"))
        .and_then(|d| d.get("page"))
    {
        Some(Json::Str(page)) => page.clone(),
        other => panic!("page {other:?}"),
    };
    *at(&mut record, &["components", FPA, "published", "pypi_lag"]) =
        json(r#"{"version": "0.0.1", "sentence": "PyPI still serves au-fpa-pack 0.0.1."}"#);
    let site = fixture(&[(&page, "The release is on GitHub.")]);
    expect_failure(
        "unstated PyPI lag",
        &check(site.path(), &record),
        &format!(
            "{page}: does not state the recorded PyPI lag 'PyPI still serves au-fpa-pack 0.0.1.'"
        ),
    );

    let version = match record
        .get("components")
        .and_then(|c| c.get(FPA))
        .and_then(|c| c.get("published"))
        .and_then(|p| p.get("version"))
    {
        Some(Json::Str(version)) => version.clone(),
        other => panic!("version {other:?}"),
    };
    *at(
        &mut record,
        &["components", FPA, "published", "pypi_lag", "version"],
    ) = Json::Str(version.clone());
    expect_failure(
        "PyPI lag equal to the published version",
        &check(site.path(), &record),
        &format!("{FPA}: pypi_lag names {version}, the published version"),
    );
}

#[test]
fn only_the_github_api_gets_the_token() {
    use site_tools::release_record::authorization;
    assert_eq!(
        authorization(Some("t"), "https://api.github.com/repos/o/r"),
        Some("Bearer t".to_owned())
    );
    assert_eq!(authorization(Some("t"), "https://example.com/"), None);
    assert_eq!(authorization(Some(""), "https://api.github.com/"), None);
    assert_eq!(authorization(None, "https://api.github.com/"), None);
}

#[test]
fn a_get_sends_its_authorization_and_stops_at_its_time_limit() {
    use site_tools::release_record::{LiveError, get_with};
    use std::io::{Read, Write};
    use std::time::Duration;
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        // The first request is answered with what it asked for; the second never is.
        let (mut stream, _) = listener.accept().unwrap();
        let mut request = [0; 4096];
        let read = stream.read(&mut request).unwrap();
        let request = String::from_utf8_lossy(&request[..read]).to_lowercase();
        let body = if request.contains("authorization: bearer t") {
            "yes"
        } else {
            "no"
        };
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let (idle, _) = listener.accept().unwrap();
        std::thread::sleep(Duration::from_secs(2));
        drop(idle);
    });
    let limit = Duration::from_secs(5);
    assert_eq!(
        get_with(&url, true, Some("Bearer t".into()), limit).unwrap(),
        b"yes"
    );
    assert_eq!(
        get_with(&url, false, None, Duration::from_millis(300)).unwrap_err(),
        LiveError::Error("TimeoutError".into(), "The read operation timed out".into())
    );
    server.join().unwrap();
}

/// The MCP guide states the current worksheet count once, beside the calculators release
/// the record pins; its intro, metadata and `llms.txt` entry carry no count to go stale.
#[test]
fn mcp_worksheet_count_is_stated_once_with_its_calculators_release() {
    let record = current_record();
    let mcp = record.get("components").and_then(|c| c.get(MCP)).unwrap();
    let Some(Json::Str(calculators)) = mcp
        .get("pinned_engines")
        .and_then(|p| p.get("australian-tax-calculators"))
    else {
        panic!("australian-tax-calculators pin");
    };
    let lead = format!("{} advertises ", published(&record, "version"));
    let Some(Json::Array(notes)) = mcp.get("notes") else {
        panic!("notes");
    };
    let count = notes
        .iter()
        .find_map(|n| match n {
            Json::Str(n) => n.strip_prefix(&lead)?.split(' ').next(),
            _ => None,
        })
        .expect("a note on what the published release advertises");
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let html = std::fs::read_to_string(repository.join(MCP_REL)).unwrap();
    assert_eq!(html.matches(&format!("{count} worksheet")).count(), 1);
    assert!(html.contains(&format!(
        "calculator release {calculators}</a>, the server exposes {count} worksheet kinds."
    )));
    let counted = regex::Regex::new(r"\b\d+ (?:tax and super )?worksheet").unwrap();
    let intro = html.split(r#"class="lead-note">"#).nth(1).unwrap();
    let intro = &intro[..intro.find("</p>").unwrap()];
    let llms = std::fs::read_to_string(repository.join("llms.txt")).unwrap();
    let entry = llms
        .lines()
        .find(|l| l.starts_with("- [Aus Accounting MCP]"))
        .unwrap();
    for (what, text) in [("lead", intro), ("llms.txt", entry)] {
        assert!(!counted.is_match(text), "{what} states a worksheet count");
    }
    for description in html
        .lines()
        .filter(|l| l.contains("description\" content="))
    {
        assert!(!counted.is_match(description), "{description}");
    }
}
