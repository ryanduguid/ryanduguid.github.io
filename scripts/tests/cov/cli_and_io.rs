// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Coverage tests for CLI commands, loopback HTTP server edge cases, HTML parser
//! unclosed constructs and ISO-8601 date/time variants.
use crate::s;
use site_tools::agent_files;
use site_tools::check_links;
use site_tools::check_publication;
use site_tools::check_site::{self, Host};
use site_tools::effective_life;
use site_tools::effective_life_pages;
use site_tools::htmlparser::{Event, parse};
use site_tools::pytime;
use site_tools::serve_site;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;

fn send_http(addr: std::net::SocketAddr, request: &[u8]) -> String {
    let mut stream = TcpStream::connect(addr).unwrap();
    stream
        .set_read_timeout(Some(std::time::Duration::from_secs(3)))
        .unwrap();
    stream.write_all(request).unwrap();
    let _ = stream.shutdown(std::net::Shutdown::Write);
    let mut response = Vec::new();
    let _ = stream.read_to_end(&mut response);
    String::from_utf8_lossy(&response).into_owned()
}

fn sample_effective_life_html() -> String {
    let header = "<tr><td><p>ASSET</p></td><td><p>LIFE</p><p>(IN YEARS)</p></td>\
        <td><p>REVIEWED</p></td><td><p>LAST UPDATED</p></td></tr>";
    let sp = r#"<span style="width:14.2pt; display:inline-block">&#xa0;</span>"#;
    let r = |n: usize, a: &str, l: &str| {
        let (fl, dt) = if l.is_empty() {
            ("", "")
        } else {
            ("*", "1 Jul 2024")
        };
        format!(
            "<tr><td><p>{}<span>{a}</span></p></td><td><p>{l}</p></td><td><p>{fl}</p></td><td><p>{dt}</p></td></tr>",
            sp.repeat(n)
        )
    };
    let table_a = format!(
        "<table><tr><td colspan=\"4\"><p>Basic inorganic chemical manufacturing</p><p>(18130)</p></td></tr>{header}{}{}{}{}{}</table>         <table><tr><td colspan=\"4\"><p>Concrete product manufacturing</p><p>(20340)</p></td></tr>{header}{}{}{}</table>",
        r(0, "Group", ""),
        r(1, "Subgroup", ""),
        r(2, "Unit", "15"),
        r(
            3,
            "Air filtering units (incorporating filters and housing filters)",
            "10"
        ),
        r(3, "Blowers and compressors (incorporating drives)", "15"),
        r(0, "Plant", ""),
        r(1, "Line", "20"),
        r(2, "Pallets (aluminium used in extrusion process)", "10"),
    );
    let table_b = format!(
        "<table><tr><td><p>A</p></td></tr>{header}\
         <tr><td><p><span>Signs</span></p></td><td><p>10</p></td><td><p>*</p></td><td><p>1 Jul 2005</p></td></tr></table>"
    );
    format!(
        r#"<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd"><html xmlns="http://www.w3.org/1999/xhtml"><body><p class="ShortT">Test Determination 2025</p><p>Dated 2 September 2025</p><table><tr><td><p>Commencement</p></td><td><p>ignored</p></td></tr></table><p>Table A – Effective life (Industry categories)</p><table><tr><td><p>MINING</p><p>(06000 to 10900)</p></td></tr></table>{table_a}<p>Table B – Effective life (Asset categories)</p>{table_b}</body></html>"#
    )
}

#[test]
fn effective_life_command_write_and_check_roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("det.html");
    std::fs::write(&source, sample_effective_life_html()).unwrap();
    std::fs::create_dir_all(dir.path().join(effective_life::DATA_REL).parent().unwrap()).unwrap();
    let src = source.to_string_lossy().into_owned();

    // Missing source directory / bad args
    assert_eq!(
        effective_life::run(dir.path(), &s(&["--write", "--source", &src])).unwrap(),
        2
    );
    assert_eq!(write_effective_life_data(dir.path()).unwrap(), 0);
    // --check matches committed file
    assert_eq!(
        effective_life::run(dir.path(), &s(&["--check", "--source", &src])).unwrap(),
        0
    );
    // Mutating committed file causes --check exit 1
    let data_path = dir.path().join(effective_life::DATA_REL);
    let committed = std::fs::read_to_string(&data_path).unwrap();
    std::fs::write(&data_path, committed.replace("Signs", "Shovels")).unwrap();
    assert_eq!(
        effective_life::run(dir.path(), &s(&["--check", "--source", &src])).unwrap(),
        1
    );
    // Malformed committed JSON / missing source field errors cleanly
    std::fs::write(&data_path, "{}").unwrap();
    assert!(effective_life::run(dir.path(), &s(&["--check", "--source", &src])).is_err());
    std::fs::write(&data_path, "not json").unwrap();
    assert!(effective_life::run(dir.path(), &s(&["--check", "--source", &src])).is_err());
}

#[test]
fn effective_life_pages_command_write_check_and_indexnow() {
    let dir = effective_life_site();

    // --indexnow without map fails
    assert!(effective_life_pages::run(dir.path(), &s(&["--indexnow"])).is_err());
    // --write generates pages and map, second --write is idempotent, --check passes
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--write"])).unwrap(),
        0
    );
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--write"])).unwrap(),
        0
    );
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--check"])).unwrap(),
        0
    );
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--indexnow"])).unwrap(),
        0
    );
    // Drift: extra file under asset/ folder triggers --check exit 1
    let stale = dir
        .path()
        .join("tools/depreciation-rates/asset/extra-stale.html");
    std::fs::create_dir_all(stale.parent().unwrap()).unwrap();
    std::fs::write(&stale, "stale").unwrap();
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--check"])).unwrap(),
        1
    );
    // --write removes stale extra file
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--write"])).unwrap(),
        0
    );
    assert!(!stale.exists());
    // Dropping a published asset from data triggers gone-address refusal on both --check and --write
    let data_path = dir.path().join(effective_life::DATA_REL);
    let orig = std::fs::read_to_string(&data_path).unwrap();
    std::fs::write(&data_path, orig.replace("Signs", "Markers")).unwrap();
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--check"])).unwrap(),
        1
    );
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--write"])).unwrap(),
        1
    );
}

/// `--check` refuses a page file that is missing or differs from a rebuild, and
/// `--indexnow` refuses an unreadable address map and one whose latest refresh changed
/// more pages than one IndexNow request takes.
#[test]
fn effective_life_pages_check_and_indexnow_refusals() {
    use site_tools::effective_life_pages::map::{AddressMap, MAP_REL, Record};
    let dir = effective_life_site();
    let pages = |flag: &str| effective_life_pages::run(dir.path(), &s(&[flag]));
    assert_eq!(pages("--write").unwrap(), 0);
    let page = std::fs::read_dir(dir.path().join("tools/depreciation-rates/asset"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.extension().is_some_and(|e| e == "html"))
        .expect("an asset page");
    std::fs::write(&page, "edited by hand").unwrap();
    assert_eq!(pages("--check").unwrap(), 1, "an edited page");
    std::fs::remove_file(&page).unwrap();
    assert_eq!(pages("--check").unwrap(), 1, "a missing page");
    assert_eq!(pages("--write").unwrap(), 0);
    assert_eq!(
        pages("--check").unwrap(),
        0,
        "the rebuild restores the page"
    );

    let map_path = dir.path().join(MAP_REL);
    std::fs::write(&map_path, "not json").unwrap();
    let error = pages("--indexnow").unwrap_err();
    assert!(error.starts_with(MAP_REL), "{error}");

    let records = (0..10_001)
        .map(|n| Record {
            key: vec![format!("asset {n}")],
            url: format!("/tools/depreciation-rates/asset/a{n}/"),
            published: "2026-11-24".into(),
            modified: "2026-11-24".into(),
            sha256: "0".repeat(64),
        })
        .collect();
    std::fs::write(&map_path, AddressMap::new(records).unwrap().to_text("")).unwrap();
    assert_eq!(
        pages("--indexnow").unwrap_err(),
        "10001 pages changed; IndexNow takes 10,000 a request"
    );
}

/// Every file of the effective life family by its path below `root`.
fn effective_life_family(root: &Path) -> std::collections::BTreeMap<String, String> {
    let map = std::fs::read_to_string(root.join(effective_life_pages::map::MAP_REL)).unwrap();
    let data = std::fs::read_to_string(root.join(effective_life::DATA_REL)).unwrap();
    let build = effective_life_pages::files(&data, Some(&map), None).unwrap();
    let read = |rel: &String| std::fs::read_to_string(root.join(rel)).unwrap_or_default();
    build
        .files
        .keys()
        .map(|rel| (rel.clone(), read(rel)))
        .collect()
}

/// A checkout holds the data, the address map and the files beside the pages: `--generate`
/// writes the same pages from them, with the map's dates, and changes nothing else.
#[test]
fn effective_life_pages_generate_restores_the_pages_and_only_them() {
    use site_tools::effective_life_pages::{BASE, FOLDERS, SITEMAP_REL, map::MAP_REL};
    let dir = effective_life_site();
    let root = dir.path();
    let pages = |flag: &str| effective_life_pages::run(root, &s(&[flag])).unwrap();
    let index = root.join(BASE).join("asset/index.html");
    assert_eq!(pages("--generate"), 1, "no page has a date");
    assert!(!index.exists(), "an undated page is not written");
    assert_eq!(pages("--write"), 0);
    // Pages last written on another day, so a date taken from today would show.
    let map = std::fs::read_to_string(root.join(MAP_REL)).unwrap();
    let mut dated: serde_json::Value = serde_json::from_str(&map).unwrap();
    for page in dated["pages"].as_array_mut().unwrap() {
        page["published"] = "2026-01-02".into();
        page["modified"] = "2026-01-03".into();
    }
    std::fs::write(root.join(MAP_REL), dated.to_string()).unwrap();
    assert_eq!(pages("--write"), 0);
    let written = effective_life_family(root);
    assert!(written[SITEMAP_REL].contains("<lastmod>2026-01-03</lastmod>"));

    for folder in FOLDERS {
        std::fs::remove_dir_all(root.join(BASE).join(folder)).unwrap();
    }
    assert_ne!(effective_life_family(root), written);
    assert_eq!(pages("--generate"), 0);
    assert_eq!(effective_life_family(root), written);

    // The map holds 1 digest of every page's text copy, so a change to the copies shows.
    let map = std::fs::read_to_string(root.join(MAP_REL)).unwrap();
    let held: serde_json::Value = serde_json::from_str(&map).unwrap();
    let copies: String = held["pages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|page| {
            let url = page["url"].as_str().unwrap().trim_start_matches('/');
            site_tools::sha256(&written[&format!("{url}index.txt")])
        })
        .collect();
    let digest = held["mirrors_sha256"].as_str().unwrap();
    assert_eq!(digest, site_tools::sha256(copies));
    std::fs::write(root.join(MAP_REL), map.replace(digest, &"0".repeat(64))).unwrap();
    assert_eq!(
        pages("--generate"),
        1,
        "the text copies differ from the map"
    );
    std::fs::write(root.join(MAP_REL), &map).unwrap();

    let stale = root.join(BASE).join("asset/left-by-another-branch.html");
    std::fs::write(&stale, "stale").unwrap();
    std::fs::write(&index, "edited").unwrap();
    std::fs::write(root.join(SITEMAP_REL), "edited").unwrap();
    assert_eq!(pages("--generate"), 1, "a committed file differs");
    assert!(!stale.exists());
    let after = effective_life_family(root);
    assert_eq!(after[SITEMAP_REL], "edited");
    for (rel, text) in written.iter().filter(|(rel, _)| *rel != SITEMAP_REL) {
        assert_eq!(&after[rel], text, "{rel}");
    }

    let data = root.join(effective_life::DATA_REL);
    let renamed = std::fs::read_to_string(&data)
        .unwrap()
        .replace("Signs", "Markers");
    std::fs::write(&data, renamed).unwrap();
    std::fs::remove_file(&index).unwrap();
    assert_eq!(pages("--generate"), 1, "a published address would go");
    assert!(!index.exists());
}

/// Every render writes the pages before Jekyll, and a site that cannot write them stops.
#[test]
fn build_site_generates_the_effective_life_pages_before_jekyll() {
    use site_tools::effective_life_pages::{BASE, map::MAP_REL};
    let bundle = super::fake_bundle(
        "[ -f tools/depreciation-rates/asset/index.html ] && : > jekyll-ran",
        "if not exist tools\\depreciation-rates\\asset\\index.html exit /b 3\r\necho 1> jekyll-ran",
    );
    super::run_in_isolated_child(
        "cli_and_io::build_site_generates_the_effective_life_pages_before_jekyll",
        &[("PATH", bundle.path().as_os_str())],
        || {
            let dir = effective_life_site();
            let root = dir.path();
            let ran = root.join("jekyll-ran");
            assert_eq!(effective_life_pages::run(root, &s(&["--write"])), Ok(0));
            std::fs::remove_dir_all(root.join(BASE).join("asset")).unwrap();
            assert_eq!(site_tools::build_site::run(root), Ok(0));
            assert!(ran.is_file());

            std::fs::remove_file(&ran).unwrap();
            let map = std::fs::read(root.join(MAP_REL)).unwrap();
            std::fs::remove_file(root.join(MAP_REL)).unwrap();
            assert_eq!(
                site_tools::build_site::run(root).unwrap_err(),
                "The effective life pages were not generated, so Jekyll did not run."
            );
            std::fs::write(root.join(MAP_REL), map).unwrap();
            std::fs::remove_file(root.join(effective_life::DATA_REL)).unwrap();
            let error = site_tools::build_site::run(root).unwrap_err();
            assert!(error.contains("effective-life.json"), "{error}");
            assert!(!ran.exists());
        },
    );
}

#[test]
fn serve_site_http_edge_cases_and_errors() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("index.html"), "<html>ok</html>").unwrap();
    std::fs::write(dir.path().join("data.txt"), "hello world").unwrap();
    std::fs::create_dir(dir.path().join("sub")).unwrap();
    std::fs::write(dir.path().join("sub/index.html"), "<p>sub</p>").unwrap();

    let listener = serve_site::create_server(0).unwrap();
    let addr = listener.local_addr().unwrap();
    let root = dir.path().to_path_buf();
    std::thread::spawn(move || {
        let _ = serve_site::serve(listener, &root);
    });

    assert!(send_http(addr, b"GET / HTTP/2.0\r\n\r\n").contains("505"));
    assert!(send_http(addr, b"GET / NOTHTTP\r\n\r\n").contains("400"));
    assert!(send_http(addr, b"ONLYONEWORD\r\n\r\n").contains("400"));
    assert!(send_http(addr, b"POST /\r\n").contains("400"));
    let _ = send_http(addr, b"GET /data.txt\r\n");
    assert!(send_http(addr, b"POST / HTTP/1.1\r\n\r\n").contains("501"));
    assert!(send_http(addr, b"GET /missing HTTP/1.1\r\n\r\n").contains("404"));
    assert!(send_http(addr, b"GET /sub HTTP/1.1\r\n\r\n").contains("301"));
    let cont = send_http(
        addr,
        b"GET //data.txt HTTP/1.1\r\nExpect: 100-continue\r\nConnection: close\r\nAccept-Encoding: gzip\r\n\r\n",
    );
    assert!(cont.contains("100 Continue") && cont.contains("200 OK"));
    let ims = send_http(
        addr,
        b"GET /data.txt HTTP/1.1\r\nIf-Modified-Since: Sun, 06 Nov 2099 08:49:37 GMT\r\nConnection: close\r\n\r\n",
    );
    assert!(ims.contains("304"));
    let too_many = format!("GET / HTTP/1.1\r\n{}\r\n", "X-A: 1\r\n".repeat(105));
    assert!(send_http(addr, too_many.as_bytes()).contains("431"));
    let long_hdr = format!("GET / HTTP/1.1\r\nX-Big: {}\r\n\r\n", "a".repeat(66_000));
    assert!(send_http(addr, long_hdr.as_bytes()).contains("431"));
    let long_uri = format!("GET /{} HTTP/1.1\r\n\r\n", "a".repeat(66_000));
    assert!(send_http(addr, long_uri.as_bytes()).contains("414"));
    let _ = send_http(addr, b"GET /a%00b HTTP/1.1\r\n\r\n");
}

#[test]
fn check_links_run_offline_pass_fail_and_self_check() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("index.html"),
        "<!doctype html><html><body><a href=\"/404.html\">nf</a></body></html>",
    )
    .unwrap();
    std::fs::write(dir.path().join("llms.txt"), "# Site\n").unwrap();
    // Missing 404.html triggers self_check error
    assert!(check_links::run(dir.path(), &s(&["--offline"])).is_err());

    std::fs::write(
        dir.path().join("404.html"),
        "<!doctype html><html><body>404</body></html>",
    )
    .unwrap();
    assert_eq!(check_links::run(dir.path(), &s(&["--offline"])).unwrap(), 0);

    // Broken internal link triggers exit 1
    std::fs::write(
        dir.path().join("index.html"),
        "<!doctype html><html><body><a href=\"/does-not-exist/\">bad</a></body></html>",
    )
    .unwrap();
    assert_eq!(check_links::run(dir.path(), &s(&["--offline"])).unwrap(), 1);
}

#[test]
fn check_site_system_host_helpers() {
    let dir = tempfile::tempdir().unwrap();
    let rendered = dir.path().join("_site");
    std::fs::create_dir_all(rendered.join("assets")).unwrap();
    std::fs::write(rendered.join("index.html"), "<html></html>").unwrap();
    for d in [
        "scripts/__pycache__",
        "_data",
        "_includes",
        "_layouts",
        ".agents",
        "docs",
        "assets",
    ] {
        std::fs::create_dir_all(dir.path().join(d)).unwrap();
    }
    std::fs::write(dir.path().join("scripts/__pycache__/skip.pyc"), "x").unwrap();
    std::fs::write(dir.path().join("scripts/keep.txt"), "ok").unwrap();
    for f in [
        "README.md",
        "_config.yml",
        "assets/social-card-template.svg",
    ] {
        std::fs::write(dir.path().join(f), "x").unwrap();
    }

    let mut sys = check_site::System::new(dir.path());
    let _ = sys.event();
    assert!(!sys.exe().is_empty());
    let checked = sys.checked(&rendered).unwrap();
    assert!(checked.join("scripts/keep.txt").is_file());
    assert!(!checked.join("scripts/__pycache__").exists());
    #[cfg(windows)]
    let (ok_cmd, fail_cmd) = (
        s(&["cmd", "/C", "exit", "0"]),
        s(&["cmd", "/C", "exit", "1"]),
    );
    #[cfg(not(windows))]
    let (ok_cmd, fail_cmd) = (s(&["true"]), s(&["false"]));
    assert_eq!(sys.run(&ok_cmd, dir.path(), Some(&checked)).unwrap(), 0);
    assert_eq!(sys.run(&fail_cmd, dir.path(), None).unwrap(), 1);
}

#[test]
fn check_publication_cli_argument_parsing() {
    assert_eq!(check_publication::run(&s(&["--help"])).unwrap(), 0);
    assert_eq!(check_publication::run(&s(&["--help=1"])).unwrap(), 2);
    assert_eq!(check_publication::run(&s(&[])).unwrap(), 2);
    assert_eq!(
        check_publication::run(&s(&["--repository", "a/b", "--wait-seconds", "nope"])).unwrap(),
        2
    );
    assert_eq!(check_publication::run(&s(&["--repository"])).unwrap(), 2);
    assert_eq!(
        check_publication::run(&s(&[
            "--repository",
            "a/b",
            "--commit",
            "badsha",
            "--",
            "extra",
        ]))
        .unwrap(),
        2
    );
    assert_eq!(
        check_publication::run(&s(&[
            "--repo=a/b",
            "--commit=not-a-sha",
            "--wait-seconds=0",
        ]))
        .unwrap(),
        2
    );
    assert_eq!(
        check_publication::run(&s(&[
            "--repository",
            "bad repo",
            "--commit",
            "0123456789abcdef0123456789abcdef01234567"
        ]))
        .unwrap(),
        2
    );
}

#[test]
fn agent_files_run_and_verify_live_errors() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("scripts")).unwrap();
    std::fs::write(
        dir.path().join("scripts/agent_file_policy.json"),
        r#"{"packages":{}}"#,
    )
    .unwrap();
    std::fs::write(dir.path().join("llms.txt"), "# Clean\n").unwrap();
    assert_eq!(agent_files::run(dir.path(), &[]).unwrap(), 0);
    // Unpinned install in llms.txt fails policy with exit 1
    std::fs::write(dir.path().join("llms.txt"), "Run `pip install requests`\n").unwrap();
    assert_eq!(agent_files::run(dir.path(), &[]).unwrap(), 1);
    // --verify-live with missing/non-object packages errors without network
    std::fs::write(dir.path().join("scripts/agent_file_policy.json"), "{}").unwrap();
    assert!(agent_files::run(dir.path(), &s(&["--verify-live"])).is_err());
    std::fs::write(
        dir.path().join("scripts/agent_file_policy.json"),
        r#"{"packages":{"pypi":123}}"#,
    )
    .unwrap();
    assert!(agent_files::run(dir.path(), &s(&["--verify-live"])).is_err());
}

#[test]
fn htmlparser_unclosed_markup_and_raw_charrefs() {
    for sample in [
        "</",
        "</123",
        "</abc",
        "<!--unclosed--",
        "<!--unclosed--!",
        "<!--unclosed-",
        "<![CDATA[raw",
        "<!doctype html",
        "<!bogus",
        "<?xml pi",
        "&#65; &#x41; &#65",
        "&#zz; &#",
        "&amp; &amp",
        "& 1 &",
    ] {
        let _ = parse(sample, false);
    }
    let cdata = parse("<![CDATA[hi]]><!doctype html>", true);
    assert!(
        cdata
            .iter()
            .any(|e| matches!(e.event, Event::UnknownDecl(_)))
    );
}

#[test]
fn pytime_iso_weeks_compact_dates_and_fractions() {
    for valid in [
        "2026-W01",
        "2026-W01-1",
        "2026W01",
        "2026W011",
        "2020-W53-7",
        "20260115",
        "2026-01-15T12:34:56.123456+10:00",
        "2026-01-15T12:34:56,5Z",
        "2026-01-15T123456Z",
        "2026-W01-1T09:00",
        "2026W011T0900",
    ] {
        assert!(pytime::datetime_fromisoformat(valid).is_some(), "{valid}");
    }
    for bad in [
        "2025-W53-1",
        "2026-W01-8",
        "2026-W0",
        "2026-W01-",
        "2026-W01-99",
        "2026-0115",
        "2026-01-15T12:3",
        "2026-01-15T12:34x",
        "2026-01-15T12:34:56.",
        "2026-01-15T12:34:56.abc",
        "0000-W01-1",
    ] {
        assert!(pytime::datetime_fromisoformat(bad).is_none(), "{bad}");
    }
}

#[test]
fn saved_file_restores_overwrite_delete_creation_and_unwind() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    std::fs::write(root.join("a.txt"), b"original").unwrap();

    // Overwrite restores exact original bytes.
    {
        let _saved = crate::common::SavedFile::capture(root, "a.txt");
        std::fs::write(root.join("a.txt"), b"mutated").unwrap();
    }
    assert_eq!(std::fs::read(root.join("a.txt")).unwrap(), b"original");

    // Deletion restores the deleted file.
    {
        let _saved = crate::common::SavedFile::capture(root, "a.txt");
        std::fs::remove_file(root.join("a.txt")).unwrap();
    }
    assert_eq!(std::fs::read(root.join("a.txt")).unwrap(), b"original");

    // Creation of a previously absent file removes it on drop.
    {
        let _saved = crate::common::SavedFile::capture(root, "created.txt");
        std::fs::write(root.join("created.txt"), b"temp").unwrap();
    }
    assert!(!root.join("created.txt").exists());

    // Panic unwinding still restores the original file.
    let unwound = std::panic::catch_unwind(|| {
        let _saved = crate::common::SavedFile::capture(root, "a.txt");
        std::fs::write(root.join("a.txt"), b"during-panic").unwrap();
        panic!("simulated failure");
    });
    assert!(unwound.is_err());
    assert_eq!(std::fs::read(root.join("a.txt")).unwrap(), b"original");

    // Restoration failure panics on normal drop when the path becomes a directory.
    let drop_fail = std::panic::catch_unwind(|| {
        let _saved = crate::common::SavedFile::capture(root, "a.txt");
        std::fs::remove_file(root.join("a.txt")).unwrap();
        std::fs::create_dir(root.join("a.txt")).unwrap();
    });
    assert!(drop_fail.is_err());
    std::fs::remove_dir(root.join("a.txt")).unwrap();
    std::fs::write(root.join("a.txt"), b"original").unwrap();

    // During unwind, restoration failure does not double-panic and preserves the original panic.
    let unwind_fail = std::panic::catch_unwind(|| {
        let _saved = crate::common::SavedFile::capture(root, "a.txt");
        std::fs::remove_file(root.join("a.txt")).unwrap();
        std::fs::create_dir(root.join("a.txt")).unwrap();
        panic!("original panic");
    });
    let payload = unwind_fail.unwrap_err();
    let msg = payload
        .downcast_ref::<&str>()
        .copied()
        .or_else(|| payload.downcast_ref::<String>().map(String::as_str))
        .unwrap_or("");
    assert_eq!(msg, "original panic");
    std::fs::remove_dir(root.join("a.txt")).unwrap();
}

#[test]
fn publish_directory_serialises_competing_publishers_and_replaces_incomplete() {
    let dir = tempfile::tempdir().unwrap();
    let kept = dir.path().join("abc123");
    let complete = kept.with_extension("complete");

    // Incomplete target without `.complete` is replaced cleanly.
    std::fs::create_dir_all(&kept).unwrap();
    std::fs::write(kept.join("stale.txt"), b"stale").unwrap();
    let first = dir.path().join("partial-first");
    std::fs::create_dir_all(&first).unwrap();
    std::fs::write(first.join("index.html"), b"fresh").unwrap();
    assert_eq!(
        crate::common::publish_directory(&first, &kept, &complete),
        kept
    );
    assert!(complete.is_file());
    assert_eq!(std::fs::read(kept.join("index.html")).unwrap(), b"fresh");
    assert!(!kept.join("stale.txt").exists());

    // Competing publishers on a fresh fingerprint both succeed and keep one intact tree.
    let race_kept = dir.path().join("race999");
    let race_complete = race_kept.with_extension("complete");
    let barrier = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        let handles: Vec<_> = (0..2)
            .map(|id| {
                let p = dir.path().join(format!("partial-{id}"));
                std::fs::create_dir_all(&p).unwrap();
                std::fs::write(p.join("index.html"), format!("publisher-{id}")).unwrap();
                let b = &barrier;
                let k = &race_kept;
                let c = &race_complete;
                scope.spawn(move || {
                    b.wait();
                    crate::common::publish_directory(&p, k, c)
                })
            })
            .collect();
        for handle in handles {
            assert_eq!(handle.join().unwrap(), race_kept);
        }
    });
    assert!(race_complete.is_file());
    let winner = std::fs::read_to_string(race_kept.join("index.html")).unwrap();
    assert!(
        winner == "publisher-0" || winner == "publisher-1",
        "{winner}"
    );
}

/// Writes the effective life data file from the sample determination into `root`.
fn write_effective_life_data(root: &Path) -> Result<u8, String> {
    let source = root.join("det.html");
    std::fs::write(&source, sample_effective_life_html()).unwrap();
    let src = source.to_string_lossy().into_owned();
    effective_life::run(
        root,
        &s(&[
            "--write",
            "--source",
            &src,
            "--register-id",
            "F2025L00001",
            "--registered",
            "2025-09-02",
            "--source-url",
            "https://www.legislation.gov.au/F2025L00001",
            "--read",
            "2026-11-24",
        ]),
    )
}

/// A site holding the effective life data file built from the sample determination.
fn effective_life_site() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join(effective_life::DATA_REL).parent().unwrap()).unwrap();
    assert_eq!(write_effective_life_data(dir.path()).unwrap(), 0);
    dir
}

/// `build_effective_life_pages --check` through the binary: its exit code and stdout.
fn pages_check(root: &Path) -> (i32, String) {
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .args(["build_effective_life_pages", "--check"])
        .current_dir(root)
        .env("SITE_ROOT", root)
        .output()
        .unwrap();
    (
        output.status.code().unwrap(),
        String::from_utf8(output.stdout).unwrap(),
    )
}

#[test]
fn effective_life_write_into_a_folder_names_the_data_file_and_leaves_the_folder() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join(effective_life::DATA_REL);
    std::fs::create_dir_all(&data).unwrap();
    let error = write_effective_life_data(dir.path()).unwrap_err();
    assert!(error.contains("effective-life.json"), "{error}");
    assert!(data.is_dir());
}

/// Before the first `--write` every page is undated; after it, a review declaration that
/// lists no path refuses every generated file except the address map, which is an input.
#[test]
fn effective_life_pages_check_names_undated_and_undeclared_pages() {
    let dir = effective_life_site();
    let (code, out) = pages_check(dir.path());
    assert_eq!(code, 1);
    assert!(
        out.lines()
            .any(|line| line.starts_with("/tools/depreciation-rates/")
                && line.ends_with(" is new or changed")),
        "{out}"
    );
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--write"])).unwrap(),
        0
    );
    let (code, out) = pages_check(dir.path());
    assert_eq!(code, 0, "{out}");
    let files: usize = out
        .strip_prefix("The ")
        .and_then(|rest| rest.split(' ').next())
        .and_then(|n| n.parse().ok())
        .unwrap_or_else(|| panic!("{out}"));
    let declaration = dir.path().join(".github/review-generated.json");
    std::fs::create_dir_all(declaration.parent().unwrap()).unwrap();
    std::fs::write(&declaration, r#"{"paths": []}"#).unwrap();
    let (code, out) = pages_check(dir.path());
    assert_eq!(code, 1);
    assert!(
        out.contains(" is generated but .github/review-generated.json does not declare it"),
        "{out}"
    );
    let summary = format!(
        "{} files differ: run site-tools build_effective_life_pages --write",
        files - 1
    );
    assert_eq!(out.lines().last(), Some(summary.as_str()), "{out}");
}

#[test]
fn effective_life_pages_refuse_data_without_a_source_or_its_title() {
    let dir = effective_life_site();
    let path = dir.path().join(effective_life::DATA_REL);
    let mut data: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    data["source"]["title"] = serde_json::Value::Null;
    std::fs::write(&path, data.to_string()).unwrap();
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--check"])).unwrap_err(),
        format!("{}: title is missing or not text", effective_life::DATA_REL)
    );
    data.as_object_mut().unwrap().remove("source");
    std::fs::write(&path, data.to_string()).unwrap();
    assert_eq!(
        effective_life_pages::run(dir.path(), &s(&["--check"])).unwrap_err(),
        format!("{}: source is missing", effective_life::DATA_REL)
    );
}

#[test]
fn an_address_map_page_without_its_hash_is_refused() {
    use site_tools::effective_life_pages::map::{AddressMap, MAP_REL};
    let raw = r#"{"pages": [{"key": ["Table A"], "url": "/tools/depreciation-rates/industry/a/",
        "published": "2026-01-01", "modified": "2026-01-01"}]}"#;
    assert_eq!(
        AddressMap::parse(raw).err().unwrap(),
        format!("{MAP_REL}: a page has no sha256")
    );
}
