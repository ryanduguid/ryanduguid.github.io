// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The publish job's content check of the tool release refresh: in each changed snapshot
//! entry only the version and date are free and the tag, date label and URL must follow
//! from them, every stamped page must be what apply_tool_releases writes, a licence name
//! and its page's JSON-LD pin must be what the carry writes from the licence files, and
//! anything else must be a text mirror build_llms_full --check holds.
mod common;

use serde_json::{Map, Value};
use site_tools::release_refresh::{refresh_failures, snapshot_failures};
use site_tools::source_freshness::{Host, apply_tool_releases, carry_licences};
use std::path::Path;

const OLD: &str = r#"{
  "coal-lsl-levy": {
    "version": "0123456789abcdef0123456789abcdef01234567",
    "date": "2026-11-27",
    "dateLabel": "27 November 2026",
    "url": "https://github.com/ryanduguid/ryanduguid.github.io/commit/0123456789abcdef0123456789abcdef01234567"
  },
  "ozzit": {
    "name": "Ozzit",
    "version": "3.8.0",
    "tag": "v3.8.0",
    "date": "2026-11-24",
    "dateLabel": "24 November 2026",
    "url": "https://github.com/ryanduguid/Ozzit/releases/tag/v3.8.0"
  }
}
"#;
const TOOLS: &str = r#"{
  "coal-lsl-levy": { "repository": "ryanduguid/ryanduguid.github.io", "tagPrefix": null },
  "ozzit": { "repository": "ryanduguid/Ozzit", "tagPrefix": "v" }
}"#;
const PATH: &str = "_data/tool_releases.json";
const TOOL_DATA: &str = "_data/tools.json";
const BASELINE: &str = "scripts/design_baseline.json";
const OZZIT: &str = "tools/ozzit/index.html";
const BLOB: &str = "d645695673349e3947e8e5ae42332d0ac3164cd7";
const OTHER_BLOB: &str = "cd068a482d6594440bd1226d66c5d4243f040d6f";
const NOT_CARRIED: &str = "_data/tools.json: not main's with the licence names carry_licences writes from the licence files";
const NOT_PINNED: &str = "scripts/design_baseline.json: not main's with the JSON-LD of each newly named tool page pinned";
const COMMIT: &str = "0123456789abcdef0123456789abcdef01234567";

fn tools() -> Map<String, Value> {
    serde_json::from_str(TOOLS).unwrap()
}

fn check(new: &str) -> Vec<String> {
    snapshot_failures(Some(OLD), new, &tools())
}

/// The refusal of `what` in the entry `slug`.
fn refused(slug: &str, what: &str) -> String {
    format!("{PATH}: {slug}: {what}")
}

fn not_derived(slug: &str, key: &str) -> String {
    refused(
        slug,
        &format!("{key} is not what the refresh writes for its version, date and tool"),
    )
}

#[test]
fn a_version_bump_is_accepted() {
    let new = OLD
        .replace("3.8.0", "3.10.1")
        .replace(COMMIT, "89abcdef0123456789abcdef0123456789abcdef");
    assert_eq!(check(&new), Vec::<String>::new());
    assert_eq!(check(OLD), Vec::<String>::new());
}

#[test]
fn a_date_change_is_accepted() {
    let new = OLD
        .replace("2026-11-24", "2026-12-01")
        .replace("24 November 2026", "1 December 2026")
        .replace("2026-11-27", "2027-01-02")
        .replace("27 November 2026", "2 January 2027");
    assert_eq!(check(&new), Vec::<String>::new());
}

#[test]
fn a_tag_that_does_not_match_its_version_is_refused() {
    // The tag and URL moved without the version.
    assert_eq!(
        check(&OLD.replace("v3.8.0", "v3.9.0")),
        [not_derived("ozzit", "tag"), not_derived("ozzit", "url")]
    );
    // The version moved without the tag and URL.
    assert_eq!(
        check(&OLD.replace("\"3.8.0\"", "\"3.9.0\"")),
        [not_derived("ozzit", "tag"), not_derived("ozzit", "url")]
    );
}

#[test]
fn a_url_for_another_repository_is_refused() {
    assert_eq!(
        check(&OLD.replace("ryanduguid/Ozzit", "someone/Ozzit")),
        [not_derived("ozzit", "url")]
    );
    assert_eq!(
        check(&OLD.replace("ryanduguid.github.io/commit", "someone.github.io/commit")),
        [not_derived("coal-lsl-levy", "url")]
    );
    // A commit swapped into the URL alone.
    let url = format!("commit/{COMMIT}");
    let swapped = "commit/89abcdef0123456789abcdef0123456789abcdef";
    assert_eq!(
        check(&OLD.replace(&url, swapped)),
        [not_derived("coal-lsl-levy", "url")]
    );
}

#[test]
fn a_date_label_that_disagrees_with_its_date_is_refused() {
    assert_eq!(
        check(&OLD.replace("24 November 2026", "25 November 2026")),
        [not_derived("ozzit", "dateLabel")]
    );
    assert_eq!(
        check(&OLD.replace("2026-11-24", "2026-11-25")),
        [not_derived("ozzit", "dateLabel")]
    );
}

#[test]
fn a_changed_name_field_is_refused() {
    assert_eq!(
        check(&OLD.replace("\"Ozzit\"", "\"Ozzit Pro\"")),
        [refused(
            "ozzit",
            "changes name, which a release refresh never writes"
        )]
    );
}

#[test]
fn a_version_or_date_that_is_not_one_is_refused() {
    assert_eq!(
        check(&OLD.replace("3.8.0", "latest")),
        [refused(
            "ozzit",
            "version is not a stable major.minor.patch"
        )]
    );
    assert_eq!(
        check(&OLD.replace(COMMIT, "main")),
        [refused(
            "coal-lsl-levy",
            "version is not a 40-character commit"
        )]
    );
    assert_eq!(
        check(&OLD.replace(COMMIT, &COMMIT.to_uppercase())),
        [refused(
            "coal-lsl-levy",
            "version is not a 40-character commit"
        )]
    );
    assert_eq!(
        check(
            &OLD.replace("2026-11-24", "2026-02-30")
                .replace("24 November 2026", "30 February 2026")
        ),
        [refused("ozzit", "date is not an ISO calendar date")]
    );
}

#[test]
fn an_entry_or_field_added_removed_or_reordered_is_refused() {
    let entries = || {
        format!("{PATH}: adds, removes or reorders an entry; a release refresh only updates them")
    };
    let mut data: Map<String, Value> = serde_json::from_str(OLD).unwrap();
    let ozzit = data.shift_remove("ozzit").unwrap();
    let write = |data: &Map<String, Value>| {
        format!(
            "{}\n",
            site_tools::node::stringify(&Value::Object(data.clone()))
        )
    };
    assert_eq!(check(&write(&data)), [entries()]);
    let mut reordered = Map::new();
    reordered.insert("ozzit".into(), ozzit.clone());
    reordered.extend(data.clone());
    assert_eq!(check(&write(&reordered)), [entries()]);
    data.insert("ozzit".into(), ozzit.clone());
    data.insert("other".into(), ozzit);
    assert_eq!(check(&write(&data)), [entries()]);

    let fields = || refused("ozzit", "adds, removes or reorders a field");
    assert_eq!(
        check(&OLD.replace("    \"name\": \"Ozzit\",\n", "")),
        [fields()]
    );
    assert_eq!(
        check(&OLD.replace(
            "    \"name\": \"Ozzit\",\n    \"version\": \"3.8.0\",\n",
            "    \"version\": \"3.8.0\",\n    \"name\": \"Ozzit\",\n"
        )),
        [fields()]
    );
}

#[test]
fn an_entry_the_tools_do_not_describe_is_refused() {
    let new = OLD.replace("3.8.0", "3.9.0");
    let mut tools = tools();
    tools.remove("ozzit");
    assert_eq!(
        snapshot_failures(Some(OLD), &new, &tools),
        [refused(
            "ozzit",
            "no tool of that name in main's _data/tools.json"
        )]
    );
    let text = OLD.replace(
        "\"ozzit\": {\n    \"name\": \"Ozzit\",",
        "\"ozzit\": \"3.8.0\",\n  \"was\": {\n    \"name\": \"Ozzit\",",
    );
    let flat = OLD.replace(
        "\"ozzit\": {\n    \"name\": \"Ozzit\",",
        "\"ozzit\": \"3.9.0\",\n  \"was\": {\n    \"name\": \"Ozzit\",",
    );
    assert_eq!(
        snapshot_failures(Some(&text), &flat, &tools),
        [refused("ozzit", "not an object")]
    );
}

#[test]
fn a_snapshot_that_is_not_the_writers_json_is_refused() {
    assert_eq!(
        check(OLD.trim_end()),
        [format!("{PATH}: not laid out as the refresh writes it")]
    );
    for new in ["[]\n", "{\n"] {
        assert_eq!(check(new), [format!("{PATH}: not a JSON object")], "{new}");
    }
}

#[test]
fn a_new_file_is_refused() {
    assert_eq!(
        snapshot_failures(None, OLD, &tools()),
        [format!(
            "{PATH}: a new file; a release refresh only rewrites files main has"
        )]
    );
}

fn object(path: &Path) -> Map<String, Value> {
    match serde_json::from_str(&site_tools::read(path).unwrap()).unwrap() {
        Value::Object(map) => map,
        _ => panic!("{} is not an object", path.display()),
    }
}

/// A copy of the files the refresh reads and stamps, from this checkout.
fn site() -> tempfile::TempDir {
    let repository = common::repository();
    let dir = tempfile::tempdir().unwrap();
    let mut files: Vec<String> = [
        TOOL_DATA,
        BASELINE,
        PATH,
        "changelog/index.html",
        "feed.xml",
        "tools/index.html",
        "sitemap.xml",
        "index.html",
        "llms.txt",
    ]
    .map(str::to_owned)
    .into();
    let tools = object(&repository.join(TOOL_DATA));
    files.extend(tools.keys().map(|slug| format!("tools/{slug}/index.html")));
    for rel in files {
        let to = dir.path().join(&rel);
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();
        std::fs::copy(repository.join(&rel), to).unwrap();
    }
    dir
}

/// `base` as main and a refreshed copy that moves Ozzit to a new release.
fn refreshed() -> (tempfile::TempDir, tempfile::TempDir) {
    let (base, root) = (site(), site());
    let mut data = object(&root.path().join(PATH));
    let Some(Value::Object(ozzit)) = data.get_mut("ozzit") else {
        panic!("no Ozzit release");
    };
    let old = ozzit["version"].as_str().unwrap().to_owned();
    for (key, value) in [
        ("version", "9.9.9".to_owned()),
        ("tag", "v9.9.9".to_owned()),
        ("date", "2026-12-31".to_owned()),
        ("dateLabel", "31 December 2026".to_owned()),
        ("url", ozzit["url"].as_str().unwrap().replace(&old, "9.9.9")),
    ] {
        ozzit.insert(key.into(), Value::String(value));
    }
    std::fs::write(
        root.path().join(PATH),
        format!(
            "{}\n",
            site_tools::node::stringify(&Value::Object(data.clone()))
        ),
    )
    .unwrap();
    let tools = object(&root.path().join(TOOL_DATA));
    apply_tool_releases(root.path(), &tools, &data).unwrap();
    (base, root)
}

fn changed(paths: &[&str]) -> Vec<String> {
    paths.iter().map(|p| (*p).to_owned()).collect()
}

/// What the check finds when it can reach no licence file, so that no name is carried.
fn failures(root: &Path, base: &Path, changed: &[String]) -> Vec<String> {
    refresh_failures(root, base, changed, &mut Quiet::default()).unwrap()
}

#[test]
fn a_tag_is_recorded_once_and_published_ids_survive() {
    let (base, root) = refreshed();
    let changelog = "changelog/index.html";
    let feed = "feed.xml";
    let read = |dir: &Path, rel| std::fs::read_to_string(dir.join(rel)).unwrap();
    let html = read(root.path(), changelog);
    assert_eq!(html.matches("/releases/tag/v9.9.9").count(), 1);
    let atom = read(root.path(), feed);
    assert_eq!(atom.matches("/releases/tag/v9.9.9").count(), 1);
    site_tools::feed::check_published_ids(&read(base.path(), feed), &atom).unwrap();
    let data = object(&root.path().join(PATH));
    let tools = object(&root.path().join(TOOL_DATA));
    apply_tool_releases(root.path(), &tools, &data).unwrap();
    assert_eq!(html, read(root.path(), changelog));
    assert_eq!(atom, read(root.path(), feed));
    let changed = html.replace("31 December 2026", "30 December 2026");
    std::fs::write(root.path().join(changelog), changed).unwrap();
    let err = apply_tool_releases(root.path(), &tools, &data).unwrap_err();
    assert!(err.contains("review the existing date"), "{err}");
    assert_eq!(atom, read(root.path(), feed));
}

#[test]
fn a_release_without_a_display_name_leaves_the_changelog_and_feed_intact() {
    let (base, refreshed) = refreshed();
    let root = base.path();
    let data = object(&refreshed.path().join(PATH));
    let mut tools = object(&root.join(TOOL_DATA));
    tools["ozzit"]["name"] = Value::from("");
    let read = |file: &str| std::fs::read(root.join(file)).unwrap();
    let html = read("changelog/index.html");
    let feed = read("feed.xml");
    let err = apply_tool_releases(root, &tools, &data).unwrap_err();
    assert_eq!(err, "ozzit: missing tool name");
    assert_eq!(read("changelog/index.html"), html);
    assert_eq!(read("feed.xml"), feed);
}

#[test]
fn new_rows_use_release_dates_and_escape_the_display_name() {
    let root = site();
    let mut tools = object(&root.path().join(TOOL_DATA));
    let mut data = object(&root.path().join(PATH));
    tools["ozzit"]["name"] = Value::from("A & B <Excel>");
    for (slug, date, tag) in [
        ("ozzit", "2026-01-01", "v9.8.0"),
        (
            "monthly-close-controls",
            "2026-12-31",
            "monthly-close-control-plane/v9.9.0",
        ),
    ] {
        data[slug]["date"] = Value::from(date);
        data[slug]["tag"] = Value::from(tag);
        data[slug]["url"] = Value::from(format!(
            "https://github.com/{}/releases/tag/{tag}",
            tools[slug]["repository"].as_str().unwrap()
        ));
    }
    apply_tool_releases(root.path(), &tools, &data).unwrap();
    let html = std::fs::read_to_string(root.path().join("changelog/index.html")).unwrap();
    let fresh = html
        .find("/releases/tag/monthly-close-control-plane/v9.9.0")
        .unwrap();
    let old = html.find("A &amp; B &lt;Excel&gt;").unwrap();
    assert!(fresh < old);
    assert!(html[fresh..old].contains("12 December 2026"));
    assert!(html[old..].contains("/releases/tag/v9.8.0"));
    site_tools::feed::check_release_rows(&html, &serde_json::to_string(&data).unwrap()).unwrap();
}

#[test]
fn the_generators_own_refresh_passes() {
    let (base, root) = refreshed();
    let paths = changed(&[
        PATH,
        "changelog/index.html",
        "feed.xml",
        "index.html",
        "llms.txt",
        "sitemap.xml",
        "tools/ozzit/index.html",
        "tools/ozzit/index.txt",
        "index.txt",
        "llms-full.txt",
        "llms-full-ozzit-1.txt",
        ".well-known/llms.txt",
    ]);
    assert_eq!(
        failures(root.path(), base.path(), &paths),
        Vec::<String>::new()
    );
    // The mirrors and the part index of llms.txt are left to build_llms_full --check,
    // which the same job runs: this command reads none of them.
    let llms = root.path().join("llms.txt");
    let text = std::fs::read_to_string(&llms).unwrap();
    let edited = text.replacen("all pages in the main sitemap", "all pages", 1);
    assert_ne!(text, edited);
    std::fs::write(&llms, edited).unwrap();
    assert_eq!(
        failures(root.path(), base.path(), &paths),
        Vec::<String>::new()
    );
}

#[test]
fn foreign_bytes_in_a_stamped_page_are_refused() {
    for rel in [
        "changelog/index.html",
        "feed.xml",
        "index.html",
        "tools/index.html",
        "tools/ozzit/index.html",
        "sitemap.xml",
    ] {
        let (base, root) = refreshed();
        let path = root.path().join(rel);
        let mut bytes = std::fs::read(&path).unwrap();
        bytes.extend_from_slice(b"<!-- foreign -->\n");
        std::fs::write(&path, bytes).unwrap();
        assert_eq!(
            failures(root.path(), base.path(), &changed(&[rel])),
            [format!(
                "{rel}: not what apply_tool_releases writes from main and the refreshed snapshot"
            )],
            "{rel}"
        );
    }
}

#[test]
fn a_changed_llms_txt_body_is_refused() {
    let (base, root) = refreshed();
    let llms = root.path().join("llms.txt");
    let text = site_tools::read(&llms).unwrap();
    std::fs::write(
        &llms,
        text.replacen("Licence:", "Licence (see example.com):", 1),
    )
    .unwrap();
    // The replay compares every stamped page, listed as changed or not.
    assert_eq!(
        failures(root.path(), base.path(), &[]),
        ["llms.txt: not what apply_tool_releases writes from main and the refreshed snapshot"]
    );
}

#[test]
fn a_snapshot_url_that_drifts_from_its_release_is_refused() {
    let (base, root) = refreshed();
    let path = root.path().join(PATH);
    let text = site_tools::read(&path).unwrap();
    std::fs::write(&path, text.replacen("ryanduguid/Ozzit", "someone/Ozzit", 1)).unwrap();
    // The pages replayed from that snapshot pass; the snapshot itself does not.
    assert_eq!(
        failures(root.path(), base.path(), &changed(&[PATH])),
        [not_derived("ozzit", "url")]
    );
}

#[test]
fn a_path_the_refresh_never_writes_is_refused() {
    let (base, root) = refreshed();
    for rel in [
        "tools/depreciation-rates/index.html",
        "tools/depreciation-rates/asset/division-40/index.txt",
        "arbitrary/index.txt",
        "docs/llms-full.txt",
    ] {
        assert_eq!(
            failures(root.path(), base.path(), &changed(&[rel])),
            [format!("{rel}: the release refresh never writes it")],
            "{rel}"
        );
    }
}

/// A host that records what the command says, reaches no licence file and builds nothing.
#[derive(Default)]
struct Quiet(Vec<(String, bool)>);

impl Host for Quiet {
    fn gh(&mut self, _: &[&str], _: Option<std::time::Duration>) -> Result<String, String> {
        Err("gh is not reachable".into())
    }
    fn env(&self, _: &str) -> Option<String> {
        None
    }
    fn today(&self) -> String {
        "2026-11-27".into()
    }
    fn build_site(&mut self, _: &Path) -> Result<(), String> {
        Err("the site should not be built".into())
    }
    fn say(&mut self, text: &str, stderr: bool) {
        self.0.push((text.to_owned(), stderr));
    }
}

#[test]
fn the_command_exits_on_what_it_found() {
    let run = |root: &Path, args: &[String]| {
        let mut host = Quiet::default();
        let code = site_tools::source_freshness::main_with(root, args, &mut host);
        (code, host.0)
    };
    let (base, root) = refreshed();
    let mut args = changed(&[
        "--verify-tool-releases",
        base.path().to_str().unwrap(),
        PATH,
    ]);
    assert_eq!(
        run(root.path(), &args),
        (
            0,
            vec![(
                "the release refresh is what its generators write".to_owned(),
                false
            )]
        )
    );
    args.push("README.md".into());
    assert_eq!(
        run(root.path(), &args),
        (
            1,
            vec![(
                "README.md: the release refresh never writes it".to_owned(),
                true
            )]
        )
    );
    let (code, said) = run(root.path(), &args[..1]);
    assert_eq!(code, 2);
    assert!(
        said[0]
            .0
            .ends_with("error: --verify-tool-releases needs BASE"),
        "{said:?}"
    );
}

/// A host whose gh answers each licence tree with `blob`'s id and whose build is the
/// `_site` the test has already written.
struct Licensed {
    blob: fn(&str) -> Result<String, String>,
    built: bool,
}

impl Host for Licensed {
    fn gh(&mut self, args: &[&str], _: Option<std::time::Duration>) -> Result<String, String> {
        assert!(args[1].contains("/Ozzit/git/trees/"), "{}", args[1]);
        (self.blob)(args[1])
    }
    fn env(&self, _: &str) -> Option<String> {
        None
    }
    fn today(&self) -> String {
        "2026-12-14".into()
    }
    fn build_site(&mut self, _: &Path) -> Result<(), String> {
        self.built = true;
        Ok(())
    }
    fn say(&mut self, _: &str, _: bool) {}
}

fn same_file(_: &str) -> Result<String, String> {
    Ok(format!("{BLOB}\n"))
}

fn changed_file(endpoint: &str) -> Result<String, String> {
    Ok(if endpoint.ends_with("/git/trees/refs%2Ftags%2Fv9.9.9") {
        OTHER_BLOB.into()
    } else {
        BLOB.into()
    })
}

const CARRIED_PATHS: [&str; 4] = [PATH, TOOL_DATA, BASELINE, OZZIT];

/// What the check finds when gh answers the licence trees with `blob`, and whether it
/// built the refresh.
fn licensed(
    root: &Path,
    base: &Path,
    paths: &[&str],
    blob: fn(&str) -> Result<String, String>,
) -> (Vec<String>, bool) {
    let mut host = Licensed { blob, built: false };
    let found = refresh_failures(root, base, &changed(paths), &mut host);
    (found.unwrap(), host.built)
}

/// `refreshed` with the licence of the release Ozzit leaves named in main and the
/// refresh alike, so the fixture holds whatever this checkout names. Returns that
/// release's version too.
fn named() -> (tempfile::TempDir, tempfile::TempDir, String) {
    let (base, root) = refreshed();
    let old = object(&base.path().join(PATH))["ozzit"]["version"]
        .as_str()
        .unwrap()
        .to_owned();
    for dir in [&base, &root] {
        let mut tools = object(&dir.path().join(TOOL_DATA));
        tools["ozzit"]["licences"] = serde_json::json!({old.as_str(): "Apache License 2.0"});
        write_tools(dir.path(), tools);
    }
    (base, root, old)
}

fn write_tools(root: &Path, tools: Map<String, Value>) {
    let text = format!("{}\n", site_tools::node::stringify(&Value::Object(tools)));
    std::fs::write(root.join(TOOL_DATA), text).unwrap();
}

/// A build of `root` holding Ozzit's page: the stamped page itself.
fn rendered(root: &Path) -> std::path::PathBuf {
    let build = root.join("_site");
    std::fs::create_dir_all(build.join("tools/ozzit")).unwrap();
    std::fs::copy(root.join(OZZIT), build.join(OZZIT)).unwrap();
    build
}

/// `named` as the generator finishes it when Ozzit's licence file is unchanged: the name
/// carried to the new release and the page's JSON-LD pinned from a build.
fn carried() -> (tempfile::TempDir, tempfile::TempDir, String) {
    let (base, root, old) = named();
    let mut tools = object(&root.path().join(TOOL_DATA));
    let mut host = Licensed {
        blob: same_file,
        built: false,
    };
    let (carried, left) = carry_licences(
        &mut tools,
        &object(&base.path().join(PATH)),
        &object(&root.path().join(PATH)),
        &mut host,
    );
    assert_eq!((carried, left), (vec!["ozzit".to_owned()], vec![]));
    write_tools(root.path(), tools);
    let baseline = root.path().join(BASELINE);
    let pinned = site_tools::check_design::pin_json_ld(
        &site_tools::read(&baseline).unwrap(),
        &rendered(root.path()),
        &changed(&[OZZIT]),
    )
    .unwrap();
    std::fs::write(&baseline, pinned).unwrap();
    (base, root, old)
}

fn left(why: &str) -> String {
    format!("ozzit: the licence for 9.9.9 is left for a person to name: {why}")
}

#[test]
fn a_carried_licence_name_passes_only_whilst_the_licence_file_is_unchanged() {
    let (base, root, old) = carried();
    for rel in [TOOL_DATA, BASELINE] {
        assert_ne!(
            std::fs::read(root.path().join(rel)).unwrap(),
            std::fs::read(base.path().join(rel)).unwrap(),
            "{rel}"
        );
    }
    let (root, base) = (root.path(), base.path());
    assert_eq!(
        licensed(root, base, &CARRIED_PATHS, same_file),
        (vec![], true)
    );
    // The same refresh is refused when this job finds the file changed, or cannot read
    // it: the name and the pin are then a person's to write, and nothing is built.
    assert_eq!(
        licensed(root, base, &CARRIED_PATHS, changed_file),
        (
            vec![
                NOT_CARRIED.to_owned(),
                left(&format!("LICENSE changed after {old}")),
                NOT_PINNED.to_owned()
            ],
            false
        )
    );
    assert_eq!(
        licensed(root, base, &CARRIED_PATHS, |_| Err("HTTP 404".into())),
        (
            vec![
                NOT_CARRIED.to_owned(),
                left("HTTP 404"),
                NOT_PINNED.to_owned()
            ],
            false
        )
    );
}

#[test]
fn a_refresh_that_names_nothing_passes_without_reading_a_licence_file() {
    // Leaving the name for a person is always allowed, even where this job would carry
    // it: a failed read in the job that wrote the refresh must not stop its pull request.
    let (base, root, _) = named();
    fn unasked(endpoint: &str) -> Result<String, String> {
        panic!("read {endpoint}")
    }
    assert_eq!(
        licensed(root.path(), base.path(), &[PATH, OZZIT], unasked),
        (vec![], false)
    );
}

#[test]
fn a_carried_refresh_with_any_other_failure_is_not_built() {
    // The build runs the refreshed tree, so a path the refresh never writes, such as a
    // site plugin, is refused before anything in that tree runs.
    let (base, root, _) = carried();
    let mut paths = CARRIED_PATHS.to_vec();
    paths.push("_plugins/added.rb");
    assert_eq!(
        licensed(root.path(), base.path(), &paths, same_file),
        (
            vec!["_plugins/added.rb: the release refresh never writes it".to_owned()],
            false
        )
    );
}

#[test]
fn a_licence_name_the_carry_does_not_write_is_refused() {
    let edits: [fn(&str, &str) -> String; 4] = [
        // Another name for the new release.
        |text, _| text.replacen("\"9.9.9\": \"", "\"9.9.9\": \"Not the ", 1),
        // A name for a version of a tool that did not move.
        |text, _| {
            let named = "\"licences\": {\n      \"0.0.1\": \"MIT License\",\n";
            text.replacen("\"licences\": {\n", named, 1)
        },
        // An earlier name rewritten.
        |text, old| {
            text.replacen(
                &format!("\"{old}\": \""),
                &format!("\"{old}\": \"Not the "),
                1,
            )
        },
        // The same data laid out another way.
        |text, _| text.replacen("{\n", "{\n\n", 1),
    ];
    for edit in edits {
        let (base, root, old) = carried();
        let path = root.path().join(TOOL_DATA);
        let text = site_tools::read(&path).unwrap();
        let edited = edit(&text, &old);
        assert_ne!(edited, text);
        std::fs::write(&path, &edited).unwrap();
        // Refused on the tool data alone, so the refresh is not built to check its pin.
        assert_eq!(
            licensed(root.path(), base.path(), &CARRIED_PATHS, same_file),
            (vec![NOT_CARRIED.to_owned()], false),
            "{edited}"
        );
    }
    // Where this job carries no name, the tool data must be main's, byte for byte.
    let (base, root, old) = named();
    let path = root.path().join(TOOL_DATA);
    let text = site_tools::read(&path).unwrap();
    std::fs::write(&path, edits[1](&text, &old)).unwrap();
    assert_eq!(
        failures(root.path(), base.path(), &changed(&[TOOL_DATA])),
        [NOT_CARRIED.to_owned(), left("gh is not reachable")]
    );
}

#[test]
fn a_baseline_change_beyond_the_named_page_is_refused() {
    let other_pin = |root: &Path| {
        let path = root.join(BASELINE);
        let text = site_tools::read(&path).unwrap();
        let key = "\"tools/index.html\": [\n      \"";
        assert_eq!(text.matches(key).count(), 1);
        std::fs::write(&path, text.replacen(key, &format!("{key}0"), 1)).unwrap();
    };
    let (base, root, _) = carried();
    other_pin(root.path());
    assert_eq!(
        licensed(root.path(), base.path(), &CARRIED_PATHS, same_file),
        (vec![NOT_PINNED.to_owned()], true)
    );
    // With no name carried the baseline must be main's, and nothing is built to say so.
    let (base, root, _) = named();
    other_pin(root.path());
    assert_eq!(
        licensed(root.path(), base.path(), &[BASELINE], changed_file),
        (vec![NOT_PINNED.to_owned()], false)
    );
}

#[test]
fn a_base_without_a_baseline_cannot_be_checked() {
    let (base, root) = refreshed();
    std::fs::remove_file(base.path().join(BASELINE)).unwrap();
    let error = refresh_failures(root.path(), base.path(), &[], &mut Quiet::default()).unwrap_err();
    assert!(
        error.starts_with("scripts/design_baseline.json: "),
        "{error}"
    );
}
