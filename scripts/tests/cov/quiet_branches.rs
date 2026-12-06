// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Inputs that reach the quieter branches: a high surrogate escape followed by an
//! escape that is not a low surrogate, a prompt set without its list or an id, a tool
//! register card stamped from a tool record whose delivery is not text, a tool page
//! whose release data is not JSON, and a design baseline that cannot be rewritten.
use site_tools::pyjson;
use site_tools::source_freshness::{Release, check_tool_releases, stamp_register_facts};
use site_tools::visibility::{load_prompts, prompts_path};

#[test]
fn a_high_surrogate_before_a_plain_escape_stays_unpaired() {
    let error = pyjson::loads(r#""\ud800\u0041""#).unwrap_err().to_string();
    assert!(
        error.starts_with(r"Unpaired surrogate in \uXXXX escape"),
        "{error}"
    );
}

#[test]
fn a_prompt_set_without_its_list_or_an_id_is_a_key_error() {
    let site = tempfile::tempdir().unwrap();
    let path = prompts_path(site.path());
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, "{}").unwrap();
    assert_eq!(
        load_prompts(site.path()).unwrap_err(),
        "KeyError: 'prompts'"
    );
    std::fs::write(&path, r#"{"prompts": [{"prompt": "q"}]}"#).unwrap();
    assert_eq!(load_prompts(site.path()).unwrap_err(), "KeyError: 'id'");
}

const REGISTER: &str = concat!(
    "<main>",
    r#"<div class="collection-entry"><a class="collection-entry__title" href="/tools/x/">X</a>"#,
    "<dl><dt>Delivery</dt><dd>old</dd><dt>Boundary</dt><dd>old</dd></dl></div></main>"
);

#[test]
fn a_register_card_takes_its_facts_only_from_text() {
    let stamped = stamp_register_facts(
        REGISTER,
        "x",
        &serde_json::json!({"delivery": "CLI", "boundary": "local"}),
    )
    .unwrap();
    assert!(
        stamped.contains("<dt>Delivery</dt><dd>CLI</dd><dt>Boundary</dt><dd>local</dd>"),
        "{stamped}"
    );
    assert_eq!(
        stamp_register_facts(REGISTER, "x", &serde_json::json!({"delivery": 5})).unwrap_err(),
        "x: delivery must be a string"
    );
}

#[test]
fn a_tool_page_whose_release_data_is_not_json_is_refused() {
    let site = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(site.path().join("_data")).unwrap();
    std::fs::write(site.path().join("_data/tool_releases.json"), "not json").unwrap();
    let pages = [(
        "tools/x/index.html".to_owned(),
        "{% include tool-meta.html %}".to_owned(),
    )];
    let mut lookup = |_: &str| -> Result<Vec<Release>, String> { Ok(Vec::new()) };
    let error = check_tool_releases(site.path(), &pages, &mut lookup).unwrap_err();
    assert!(error.ends_with("at line 1 column 2"), "{error}");
}

#[test]
fn a_read_only_design_baseline_is_refused_and_left_unchanged() {
    let site = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(site.path().join("scripts")).unwrap();
    std::fs::create_dir(site.path().join("_site")).unwrap();
    let baseline = site.path().join("scripts/design_baseline.json");
    std::fs::write(&baseline, "{}").unwrap();
    let mut permissions = std::fs::metadata(&baseline).unwrap().permissions();
    permissions.set_readonly(true);
    std::fs::set_permissions(&baseline, permissions.clone()).unwrap();
    // A user who may write any file (root) cannot see this refusal.
    let writable = std::fs::OpenOptions::new()
        .append(true)
        .open(&baseline)
        .is_ok();
    let result = site_tools::check_design::update_baseline(site.path());
    #[allow(clippy::permissions_set_readonly_false)]
    permissions.set_readonly(false);
    std::fs::set_permissions(&baseline, permissions).unwrap();
    if writable {
        return;
    }
    match result {
        Err(site_tools::check_design::UpdateError::Raised(error)) => {
            assert!(error.starts_with("[Errno 13] "), "{error}");
            assert!(error.contains("design_baseline.json"), "{error}");
        }
        _ => panic!("a read-only baseline was rewritten"),
    }
    assert_eq!(std::fs::read_to_string(&baseline).unwrap(), "{}");
}
