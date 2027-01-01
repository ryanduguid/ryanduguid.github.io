// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Additional coverage for reachable edge paths across `site_tools`.
use super::{common, run_in_isolated_child};
use crate::write;
use site_tools::check_site::{Git, GitError, SystemGit, ci_offline};
use site_tools::effective_life::{
    self, Counts, Determination, Division, Life, Row, Section, Source,
};
use site_tools::effective_life_pages::load::load;
use site_tools::effective_life_pages::map::{AddressMap, Record};
use site_tools::effective_life_pages::{files, plan_with};
use site_tools::pyargs::{Parsed, Parser};
use site_tools::pyjson::{self, Json};
use site_tools::release_record::{check_record, load as load_release_record};
use site_tools::{
    about_portrait, build_site, check_design, check_seo, feed, html, rates_json, seo_core,
};
use std::collections::HashSet;

fn minimal_outlineless_woff2() -> Vec<u8> {
    let mut cmap = Vec::from([
        0x00, 0x00, 0x00, 0x01, 0x00, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x0C,
    ]);
    for word in [4u16, 24, 0, 2, 2, 0, 0, 0xFFFF, 0, 0xFFFF, 1, 0] {
        cmap.extend_from_slice(&word.to_be_bytes());
    }
    let mut head = vec![0u8; 54];
    head[0..4].copy_from_slice(&0x0001_0000u32.to_be_bytes());
    head[4..8].copy_from_slice(&0x0001_0000u32.to_be_bytes());
    head[12..16].copy_from_slice(&0x5F0F_3CF5u32.to_be_bytes());
    head[18..20].copy_from_slice(&1000u16.to_be_bytes());
    head[46..48].copy_from_slice(&8u16.to_be_bytes());

    let mut hhea = vec![0u8; 36];
    hhea[0..4].copy_from_slice(&0x0001_0000u32.to_be_bytes());
    hhea[4..6].copy_from_slice(&800i16.to_be_bytes());
    hhea[6..8].copy_from_slice(&(-200i16).to_be_bytes());
    hhea[34..36].copy_from_slice(&1u16.to_be_bytes());

    let mut hmtx = Vec::new();
    hmtx.extend_from_slice(&600u16.to_be_bytes());
    hmtx.extend_from_slice(&0i16.to_be_bytes());

    let mut maxp = vec![0u8; 32];
    maxp[0..4].copy_from_slice(&0x0001_0000u32.to_be_bytes());
    maxp[4..6].copy_from_slice(&1u16.to_be_bytes());

    let tables: [(u8, Vec<u8>); 5] = [(0, cmap), (1, head), (2, hhea), (3, hmtx), (4, maxp)];
    let mut payload = Vec::new();
    let mut sfnt_size = 12 + tables.len() * 16;
    for (_, data) in &tables {
        payload.extend_from_slice(data);
        sfnt_size += (data.len() + 3) & !3;
    }

    // One uncompressed Brotli block (WBITS=16, ISLAST=0, MNIBBLES=00, MLEN-1, ISUNCOMPRESSED=1)
    // followed by a closing empty last block.
    let mut bits = Vec::new();
    let push = |out: &mut Vec<u8>, value: usize, count: usize| {
        for bit in 0..count {
            out.push(((value >> bit) & 1) as u8);
        }
    };
    push(&mut bits, 0, 1);
    push(&mut bits, 0, 1);
    push(&mut bits, 0, 2);
    push(&mut bits, payload.len() - 1, 16);
    push(&mut bits, 1, 1);
    while !bits.len().is_multiple_of(8) {
        bits.push(0);
    }
    let mut brotli = Vec::new();
    for chunk in bits.chunks(8) {
        let mut byte = 0u8;
        for (i, bit) in chunk.iter().enumerate() {
            byte |= bit << i;
        }
        brotli.push(byte);
    }
    brotli.extend_from_slice(&payload);
    brotli.push(0x03);

    let mut dir = Vec::new();
    for (known, data) in &tables {
        dir.push(*known);
        dir.push(data.len() as u8);
    }

    let compressed_len = brotli.len();
    let total_len = (48 + dir.len() + compressed_len + 3) & !3;
    let mut woff2 = Vec::with_capacity(total_len);
    woff2.extend_from_slice(b"wOF2");
    woff2.extend_from_slice(&0x0001_0000u32.to_be_bytes());
    woff2.extend_from_slice(&(total_len as u32).to_be_bytes());
    woff2.extend_from_slice(&(tables.len() as u16).to_be_bytes());
    woff2.extend_from_slice(&0u16.to_be_bytes());
    woff2.extend_from_slice(&(sfnt_size as u32).to_be_bytes());
    woff2.extend_from_slice(&(compressed_len as u32).to_be_bytes());
    woff2.extend_from_slice(&1u16.to_be_bytes());
    woff2.extend_from_slice(&0u16.to_be_bytes());
    woff2.extend_from_slice(&[0u8; 20]);
    woff2.extend_from_slice(&dir);
    woff2.extend_from_slice(&brotli);
    woff2.resize(total_len, 0);
    woff2
}

fn bust_png() -> Vec<u8> {
    let size = 300u32;
    let mut pixels = Vec::with_capacity((size * size * 4) as usize);
    for y in 0..size {
        for x in 0..size {
            let (fx, fy) = (f64::from(x), f64::from(y));
            let head = ((fx - 150.0) / 55.0).powi(2) + ((fy - 100.0) / 70.0).powi(2) <= 1.0;
            let neck = (125.0..175.0).contains(&fx) && (160.0..215.0).contains(&fy);
            let shoulders = fy >= 205.0 && (fx - 150.0).abs() <= 30.0 + (fy - 205.0) * 1.8;
            let inside = head || neck || shoulders;
            let alpha = if inside { 255 } else { 0 };
            let shade = if inside { 120 } else { 0 };
            pixels.extend([shade, shade, shade, alpha]);
        }
    }
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, size, size);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(&pixels).unwrap();
    }
    out
}

#[test]
fn about_portrait_renders_when_woff2_has_no_glyph_outlines() {
    let art = about_portrait::render(&bust_png(), &minimal_outlineless_woff2()).unwrap();
    assert!(!about_portrait::plain_text(&art).trim().is_empty());
}

#[cfg(windows)]
#[test]
fn ato_sources_batch_sets_windows_creation_flags() {
    use site_tools::ato_sources::run_batch_within;
    use std::time::Duration;
    let err = run_batch_within(
        &["cmd", "/C", "exit 0"],
        &["https://www.ato.gov.au/test".to_owned()],
        &[],
        Duration::from_secs(5),
    )
    .unwrap_err();
    assert!(err.contains("wrote no index"), "{err}");
}

#[test]
fn build_site_run_returns_zero_when_bundle_succeeds() {
    let fake_bin = super::fake_bundle("exit 0", "exit /b 0");
    let site = tempfile::tempdir().unwrap();
    run_in_isolated_child(
        "w12_edges::build_site_run_returns_zero_when_bundle_succeeds",
        &[("PATH", fake_bin.path().as_os_str())],
        || {
            assert_eq!(build_site::run(site.path()).unwrap(), 0);
        },
    );
}

#[test]
fn check_design_covers_missing_head_invalid_json_ld_and_clean_run() {
    // 404.html with no <head> hits active_markup fallback in check_document_delivery.
    let delivery_root = tempfile::tempdir().unwrap();
    for rel in check_design::VERSIONED_ASSETS {
        write(delivery_root.path(), rel, "a{}");
    }
    let version = check_design::asset_version(delivery_root.path()).unwrap();
    write(
        delivery_root.path(),
        "_config.yml",
        &format!("asset_version: \"{version}\"\n"),
    );
    write(delivery_root.path(), "404.html", "<body>No head</body>");
    let baseline = pyjson::loads(r#"{"json_ld": {}}"#).unwrap();
    let delivery_failures =
        check_design::check_document_delivery(delivery_root.path(), &baseline).unwrap();
    assert!(!delivery_failures.is_empty());

    // update_baseline exits with message when an unpinned HTML page carries invalid JSON-LD.
    let update_root = tempfile::tempdir().unwrap();
    write(
        update_root.path(),
        "scripts/design_baseline.json",
        r#"{"protected_files":{},"protected_main_text":{},"protected_main_links":{},"json_ld":{},"protected_text":{},"fonts":{}}"#,
    );
    write(
        update_root.path(),
        "_site/extra.html",
        "<script type=\"application/ld+json\">{bad</script>",
    );
    assert!(matches!(
        check_design::update_baseline(update_root.path()),
        Err(check_design::UpdateError::Exit(_))
    ));

    if common::rendered() {
        assert_eq!(check_design::run(common::root(), &[]).unwrap(), 0);
    }
}

#[test]
fn check_seo_run_logs_description_length_warning() {
    let repo = common::repository();
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    std::fs::create_dir_all(root.join("scripts/schemaorg")).unwrap();
    std::fs::copy(
        repo.join("scripts/schemaorg/schemaorg-all-https.jsonld"),
        root.join("scripts/schemaorg/schemaorg-all-https.jsonld"),
    )
    .unwrap();
    let long_desc = "x".repeat(seo_core::DESC_WARN + 5);
    write(
        root,
        "index.html",
        &format!(
            "<!doctype html><html><head><title>Short</title><meta name=\"description\" content=\"{long_desc}\" /></head><body><main><h1>Home</h1></main></body></html>"
        ),
    );
    write(
        root,
        "about/index.html",
        "<!doctype html><html><head><title>About</title></head><body><main><h1>About</h1></main></body></html>",
    );
    write(
        root,
        site_tools::site_contracts::MCP_REL,
        "<!doctype html><html><head><title>MCP</title></head><body><main><h1>MCP</h1></main></body></html>",
    );
    write(
        root,
        site_tools::site_contracts::EVIDENCE_REL,
        "<!doctype html><html><head><title>Evidence</title></head><body><main><h1>Evidence</h1></main></body></html>",
    );
    for ex in &site_tools::site_contracts::WORKED_EXAMPLES {
        write(
            root,
            ex.rel,
            "<!doctype html><html><head><title>Ex</title></head><body><main><h1>Ex</h1></main></body></html>",
        );
    }
    write(root, site_tools::site_contracts::AI_ROBOTS_LIST_REL, "{}");
    write(root, "robots.txt", "User-agent: *\nAllow: /\n");
    write(root, "llms.txt", "# Site\n");
    write(root, "sitemap.xml", "<urlset></urlset>");
    assert_eq!(check_seo::run(root).unwrap(), 1);
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .arg("check_seo")
        .env("SITE_ROOT", root)
        .output()
        .unwrap();
    let stdout = String::from_utf8(output.stdout).unwrap();
    assert_eq!(output.status.code(), Some(1), "{stdout}");
    assert!(
        stdout.contains(&format!(
            "  WARN index.html: meta description is {} characters, likely truncated in results",
            seo_core::DESC_WARN + 5
        )),
        "{stdout}"
    );

    // A page that can't be read stops the run after the pages before it.
    let checked: String = stdout
        .lines()
        .filter(|line| line.starts_with("checked ") && line.ends_with(".html"))
        .map(|line| format!("{line}\n"))
        .collect();
    assert!(checked.contains("checked index.html\n"), "{stdout}");
    std::fs::write(root.join("zz.html"), [0xff]).unwrap();
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .arg("check_seo")
        .env("SITE_ROOT", root)
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert_eq!(String::from_utf8(output.stdout).unwrap(), checked);
}

struct ScriptedGit(Vec<Result<String, GitError>>);

impl Git for ScriptedGit {
    fn run(&mut self, _: &[&str], _: bool) -> Result<String, GitError> {
        self.0.remove(0)
    }
}

#[test]
fn check_site_covers_offline_pr_mode_change_and_timeout() {
    let mut prose_git = ScriptedGit(vec![
        Ok("index.html\0".to_owned()),
        Ok("+<p>Updated wording.</p>".to_owned()),
    ]);
    assert!(ci_offline(Some("pull_request"), &mut prose_git));

    // The unchanged link sends both diffs through the HTML comparison.
    // Only the mode change should require live checks.
    let link = r#"<a href="/x/">x</a>"#;
    for (headers, offline) in [("", true), ("old mode 100644\nnew mode 100755\n", false)] {
        let mut git = ScriptedGit(vec![
            Ok("index.html\0".to_owned()),
            Ok(format!("{headers} {link}\n-<p>old</p>\n+<p>new</p>")),
            Ok(format!("{link}\n<p>old</p>")),
            Ok(format!("{link}\n<p>new</p>")),
        ]);
        assert_eq!(ci_offline(Some("pull_request"), &mut git), offline);
    }

    let fake_bin = tempfile::tempdir().unwrap();
    #[cfg(unix)]
    let git_args: &[&str] = &["35"];
    #[cfg(unix)]
    std::fs::copy("/bin/sleep", fake_bin.path().join("git")).unwrap();
    #[cfg(windows)]
    let git_args: &[&str] = &["-n", "36", "127.0.0.1"];
    #[cfg(windows)]
    std::fs::copy(
        std::path::Path::new(&std::env::var_os("SYSTEMROOT").unwrap()).join("System32\\ping.exe"),
        fake_bin.path().join("git.exe"),
    )
    .unwrap();
    run_in_isolated_child(
        "w12_edges::check_site_covers_offline_pr_mode_change_and_timeout",
        &[("PATH", fake_bin.path().as_os_str())],
        || {
            let mut git = SystemGit {
                root: fake_bin.path(),
            };
            assert!(matches!(git.run(git_args, true), Err(GitError::Timeout)));
        },
    );
}

#[test]
fn effective_life_render_joins_multiple_table_a_divisions() {
    let counts = Counts {
        source_rows: 1,
        headings: 1,
        notes: 0,
        column_headers: 1,
        blank_rows: 0,
        rows: 1,
        lives: 1,
    };
    let div = |heading: &str, anzsic: &str| Division {
        heading: heading.to_owned(),
        anzsic: anzsic.to_owned(),
        sections: vec![Section {
            heading: Some("Sub".to_owned()),
            anzsic: Some(anzsic.to_owned()),
            note: None,
            rows: vec![Row {
                asset: "Pump".to_owned(),
                depth: 0,
                life: Some(Life {
                    years: "10".to_owned(),
                    months: 120,
                }),
                flags: "*".to_owned(),
                last_updated: Some("2008-07-01".to_owned()),
            }],
        }],
    };
    let det = Determination {
        title: "Test Determination 2025".to_owned(),
        made: "2025-09-15".to_owned(),
        table_a: vec![div("ONE", "01"), div("TWO", "02")],
        table_b: vec![],
        counts_a: counts,
        counts_b: counts,
    };
    let src = Source {
        register_id: "F2025L01097".to_owned(),
        registered: jiff::civil::date(2025, 9, 15),
        url: "https://example.test/".to_owned(),
        read: jiff::civil::date(2026, 11, 13),
    };
    let rendered = effective_life::render(&det, &"0".repeat(64), &src);
    let one = rendered.find("\"heading\": \"ONE\"").unwrap();
    let sep = rendered.find("    ]},\n").unwrap();
    let two = rendered.find("\"heading\": \"TWO\"").unwrap();
    assert!(one < sep && sep < two, "{rendered}");
}

#[test]
fn effective_life_pages_covers_duplicate_url_missing_date_unknown_xref_and_bad_title_year() {
    let data_json = r#"{
      "source": {
        "title": "Test Determination 2025",
        "register_id": "F2025L01097",
        "registered": "2025-09-15",
        "url": "https://www.legislation.gov.au/F2025L01097/asmade/2025-09-15/text",
        "read": "2026-11-13",
        "attribution": "Attr",
        "licence_url": "https://creativecommons.org/licenses/by/4.0/"
      },
      "table_a": [{
        "heading": "Agriculture",
        "anzsic": "01",
        "sections": [{
          "heading": "Grain",
          "anzsic": "0149",
          "rows": [["Pumps", 0, "10", 120, "*", "2008-07-01"]]
        }]
      }],
      "table_b": [{
        "heading": "A",
        "rows": [
          ["Undated pumps", 0, "10", 120, "*", null],
          ["Other items \u2013 see Table C Examples", 0, null, null, "", null]
        ]
      }]
    }"#;
    let built = files(data_json, None, Some("2026-11-15")).unwrap();
    let undated_page = built
        .files
        .iter()
        .find(|(path, _)| path.contains("undated-pumps"))
        .map(|(_, html)| html)
        .unwrap();
    assert!(undated_page.contains("#which-determination"));

    let index_b = built
        .files
        .iter()
        .find(|(path, _)| *path == "tools/depreciation-rates/asset/index.html")
        .map(|(_, html)| html)
        .unwrap();
    assert!(index_b.contains("Other items \u{2013} see Table C Examples"));

    let digest = site_tools::effective_life_pages::address::digest("A\nAlpha");
    let dup_json = format!(
        r#"{{
      "source": {{
        "title": "Test Determination 2025",
        "register_id": "F2025L01097",
        "registered": "2025-09-15",
        "url": "https://www.legislation.gov.au/F2025L01097/asmade/2025-09-15/text",
        "read": "2026-11-13",
        "attribution": "Attr",
        "licence_url": "https://creativecommons.org/licenses/by/4.0/"
      }},
      "table_a": [{{
        "heading": "Agriculture",
        "anzsic": "01",
        "sections": [
          {{"heading": "Alpha", "anzsic": "0149", "rows": [["Pumps", 0, "10", 120, "*", "2008-07-01"]]}},
          {{"heading": "Alpha {digest}", "anzsic": "0150", "rows": [["Saws", 0, "10", 120, "*", "2008-07-01"]]}}
        ]
      }}],
      "table_b": []
    }}"#
    );
    let data = load(&dup_json).unwrap();
    let map = AddressMap::new(vec![Record {
        key: vec!["A".to_owned(), "Other".to_owned()],
        url: "/tools/depreciation-rates/industry/alpha/".to_owned(),
        published: "2026-11-01".to_owned(),
        modified: "2026-11-01".to_owned(),
        sha256: "0".repeat(64),
    }])
    .unwrap();
    assert!(
        plan_with(&data, &map)
            .err()
            .unwrap()
            .contains("would hold 2 pages")
    );

    let bad_year = data_json.replace("Test Determination 2025", "Test Determination");
    assert!(
        load(&bad_year)
            .err()
            .unwrap()
            .contains("does not end with its year")
    );
}

#[test]
fn feed_html_and_pyargs_edge_paths() {
    let err = feed::entries("<tr><td>1 May 2026</td></tr>").unwrap_err();
    assert!(err.contains("unexpected row with 1 cells"), "{err}");
    assert_eq!(html::unescape("&#xfdd0;"), "");
    let parser = Parser {
        prog: "p",
        usage: "u",
        help: "h",
        flags: &["--check"],
        exclusive: &[],
        required: false,
    };
    assert!(matches!(parser.parse(&["-x".to_owned()]), Parsed::Exit(2)));
}

#[test]
fn rates_json_covers_empty_table_dir_and_undeclared_generated_file() {
    let empty_site = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(empty_site.path().join("rates/empty")).unwrap();
    assert!(
        rates_json::build(empty_site.path())
            .unwrap_err()
            .contains("no rate CSV")
    );

    let run_site = tempfile::tempdir().unwrap();
    write(
        run_site.path(),
        "rates/car-limit/car-limit.csv",
        "income_year,car_limit,source_url,checked_at\n2026-27,69883,https://www.ato.gov.au/x,2026-11-03\n",
    );
    let built = rates_json::build(run_site.path()).unwrap();
    write(run_site.path(), rates_json::RATES_JSON_REL, &built);
    write(
        run_site.path(),
        site_tools::review_generated::DECLARATION,
        r#"{"format":"review-generated/1","paths":{}}"#,
    );
    assert_eq!(
        rates_json::run(run_site.path(), &["--check".to_owned()]).unwrap(),
        1
    );
}

#[test]
fn release_record_unions_documented_engine_pin_from_lagging_release() {
    let mut record = load_release_record(&common::repository()).unwrap();
    let Json::Object(components) = &mut record else {
        panic!("record");
    };
    let (_, Json::Object(comp_map)) = components
        .iter_mut()
        .find(|(k, _)| k == "components")
        .unwrap()
    else {
        panic!("components");
    };
    let (_, Json::Object(mcp_obj)) = comp_map
        .iter_mut()
        .find(|(k, _)| k == "aus-accounting-mcp")
        .unwrap()
    else {
        panic!("mcp");
    };
    let (_, Json::Object(pub_pairs)) = mcp_obj.iter_mut().find(|(k, _)| k == "published").unwrap()
    else {
        panic!("published");
    };
    if let Some((_, ver)) = pub_pairs.iter_mut().find(|(k, _)| k == "version") {
        *ver = Json::Str("9.9.9".to_owned());
    }
    let (_, Json::Object(doc_pairs)) = mcp_obj.iter_mut().find(|(k, _)| k == "documented").unwrap()
    else {
        panic!("documented");
    };
    let doc_page = doc_pairs
        .iter()
        .find(|(k, _)| k == "page")
        .and_then(|(_, v)| v.as_str())
        .unwrap()
        .to_owned();
    doc_pairs.retain(|(k, _)| k != "pinned_engines");
    doc_pairs.push((
        "pinned_engines".to_owned(),
        Json::Object(vec![(
            "extra-engine".to_owned(),
            Json::Str("1.0.0".to_owned()),
        )]),
    ));
    let site = tempfile::tempdir().unwrap();
    write(
        site.path(),
        &doc_page,
        "<!doctype html><html><body><main><p>extra-engine 2.0.0</p></main></body></html>",
    );
    let failures = check_record(site.path(), &record).unwrap();
    assert!(
        failures.iter().any(|failure| {
            failure.starts_with(&format!("{doc_page}: names extra-engine ['2.0.0'] but "))
                && failure.ends_with(" pins 1.0.0")
        }),
        "{failures:?}"
    );
}

#[test]
fn seo_core_skips_software_only_sitemap_node_and_faq_without_main_entity() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let page = root.join("tool/index.html");
    write(
        root,
        "tool/index.html",
        r#"<!doctype html><html><head><script type="application/ld+json">{"@type":"SoftwareApplication","dateModified":"2026-11-01"}</script></head><body></body></html>"#,
    );
    write(
        root,
        "sitemap.xml",
        "<urlset><url><loc>https://duguid.com.au/tool/</loc><lastmod>2026-11-01</lastmod></url></urlset>",
    );
    write(
        root,
        "llms.txt",
        "https://duguid.com.au/tool/\nhttps://duguid.com.au/llms.txt\n",
    );
    write(
        root,
        "robots.txt",
        "Sitemap: https://duguid.com.au/sitemap.xml\n",
    );
    let (failures, listed) =
        seo_core::check_sitemap(&[page], "https://duguid.com.au", &HashSet::new(), root).unwrap();
    assert_eq!(listed, 1);
    assert_eq!(
        failures,
        [
            "sitemap.xml: https://duguid.com.au/tool/ lastmod ['2026-11-01'] does not match its dateModified []"
        ]
    );

    let faq = Json::Object(vec![("@type".to_owned(), Json::Str("FAQPage".to_owned()))]);
    let mut failures = Vec::new();
    seo_core::check_faq_visible(&faq, "<html></html>", "faq.html", &mut failures);
    assert!(failures.is_empty());
}
