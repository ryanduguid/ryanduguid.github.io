// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;
use serde_json::{Value, json};
use std::fs;

fn sitemap(path: &Path, rows: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(
        path,
        format!(r#"<urlset xmlns="{SITEMAP_NS}">{rows}</urlset>"#),
    )
    .unwrap();
}

fn row(path: &str, date: &str) -> String {
    format!("<url><loc> {ORIGIN}/{path} </loc><lastmod>{date}</lastmod></url>")
}

fn fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    for folder in ["previous", "validated-site"] {
        let root = dir.path().join(folder);
        sitemap(&root.join("sitemap.xml"), &row("fixed", "2"));
        sitemap(&root.join(SITEMAP_REL), &row("fixed", "1"));
    }
    fs::write(
        dir.path()
            .join(format!("validated-site/{INDEXNOW_KEY}.txt")),
        format!("{INDEXNOW_KEY}\n"),
    )
    .unwrap();
    dir
}

fn prepare(root: &Path) -> Result<u8, String> {
    batches(&[root.display().to_string()])
}

fn payload(root: &Path, start: usize) -> Value {
    let file = root.join(format!("indexnow-{start}.json"));
    serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap()
}

#[test]
fn local_and_live_markers_must_match_the_expected_commit() {
    assert!(check(&[]).is_err());
    let dir = tempfile::tempdir().unwrap();
    let expected = "1234567890abcdef".to_owned();
    for relative in [
        "validated-site/.well-known/deployment.json",
        "deployment.json",
    ] {
        let path = dir.path().join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let args = [path.display().to_string(), expected.clone()];
        assert!(check(&args).is_err());
        for invalid in ["{", "null", "{}", r#"{"sha":123}"#, r#"{"sha":"old"}"#] {
            fs::write(&path, invalid).unwrap();
            assert!(check(&args).is_err());
        }
        fs::write(&path, json!({"sha":expected}).to_string()).unwrap();
        assert_eq!(check(&args), Ok(0));
    }
}

#[test]
fn changes_include_removed_added_and_redated_pages_once_in_url_order() {
    let dir = fixture();
    let root = dir.path();
    assert_eq!(prepare(root), Ok(0));
    assert!(!root.join("indexnow-0.json").exists());
    sitemap(
        &root.join("previous").join(SITEMAP_REL),
        &(row("fixed", "1") + &row("gone", "1") + &row("updated", "1")),
    );
    let changes = row("updated", "2")
        + &row("added", "")
        + &row("fixed", "0")
        + "<url><loc>https://duguid.com.au.example.org/a</loc></url>";
    sitemap(&root.join("validated-site").join(SITEMAP_REL), &changes);
    assert_eq!(prepare(root), Ok(0));
    assert_eq!(
        payload(root, 0),
        json!({
            "host":"duguid.com.au",
            "key":INDEXNOW_KEY,
            "keyLocation":format!("{ORIGIN}/{INDEXNOW_KEY}.txt"),
            "urlList":[format!("{ORIGIN}/added"),format!("{ORIGIN}/gone"),format!("{ORIGIN}/updated")]
        })
    );
}

#[test]
fn changed_text_is_announced_under_an_unchanged_date() {
    let dir = fixture();
    let root = dir.path();
    let pages = ["", "changed/", "same/", "new-copy/", "garbled/", "gone/"];
    let rows: String = pages.iter().map(|page| row(page, "1")).collect();
    sitemap(&root.join("previous/sitemap.xml"), &rows);
    let rows = rows.replace(&row("gone/", "1"), "");
    sitemap(&root.join("validated-site/sitemap.xml"), &rows);
    let copy = |side: &str, page: &str, text: &[u8]| {
        let folder = root.join(side).join(page);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("index.txt"), text).unwrap();
    };
    for (page, old, new) in [
        ("", "11.51%", "11.93%"),
        ("changed/", "11.51%", "11.93%"),
        ("same/", "12%", "12%"),
        ("unlisted/", "old", "new"),
    ] {
        copy("previous", page, old.as_bytes());
        copy("validated-site", page, new.as_bytes());
    }
    copy("validated-site", "new-copy/", b"no live copy was fetched");
    copy("previous", "garbled/", b"\xff");
    copy("validated-site", "garbled/", b"text");
    copy("previous", "gone/", b"text");
    assert_eq!(prepare(root), Ok(0));
    assert_eq!(
        payload(root, 0)["urlList"],
        json!([
            format!("{ORIGIN}/"),
            format!("{ORIGIN}/changed/"),
            format!("{ORIGIN}/gone/")
        ])
    );
}

#[test]
fn changes_are_split_at_the_request_limit() {
    let dir = fixture();
    let root = dir.path();
    let rows: String = (0..=10_000)
        .map(|index| row(&format!("page-{index:05}"), "1"))
        .collect();
    sitemap(&root.join("validated-site").join(SITEMAP_REL), &rows);
    assert_eq!(prepare(root), Ok(0));
    assert_eq!(
        payload(root, 0)["urlList"].as_array().unwrap().len(),
        10_000
    );
    assert_eq!(
        payload(root, 10_000)["urlList"],
        json!([format!("{ORIGIN}/page-10000")])
    );
}

#[test]
fn unusable_input_prevents_batch_creation() {
    assert!(batches(&[]).is_err());
    let dir = fixture();
    let root = dir.path();
    let site = root.join("validated-site");
    let map = site.join(SITEMAP_REL);
    fs::create_dir(root.join("indexnow-0.json")).unwrap();
    sitemap(&map, &row("new", "1"));
    assert!(prepare(root).unwrap_err().contains("indexnow-0.json"));
    fs::remove_dir(root.join("indexnow-0.json")).unwrap();
    for invalid in ["<", "<urlset/>", "<urlset><url/></urlset>"] {
        fs::write(&map, invalid).unwrap();
        assert!(prepare(root).unwrap_err().contains(SITEMAP_REL));
    }
    fs::remove_file(&map).unwrap();
    assert!(prepare(root).is_err());
    fs::write(site.join(format!("{INDEXNOW_KEY}.txt")), "different").unwrap();
    assert!(prepare(root).unwrap_err().contains("verification"));
    assert!(!root.join("indexnow-0.json").exists());
}
