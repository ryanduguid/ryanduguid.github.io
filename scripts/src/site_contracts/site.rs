// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Cross-page contracts: identity graph, evidence, routes, evaluations, robots and cards.
use super::*;
use crate::html::unescape;
use crate::py;
use crate::pyjson::{self, Dump};
use crate::pyre::{self, I, S, re};
use crate::pyurl;
use crate::pyval::{Val, counter_sub, repr_list};
use crate::seo_core::{self as core, Tree};
use jiff::civil::Date;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::sync::LazyLock;

fn not_indexed() -> HashSet<String> {
    NOT_INDEXED.iter().map(|s| (*s).to_owned()).collect()
}

fn string_list(items: &[&str]) -> Json {
    Json::Array(items.iter().map(|i| s(i)).collect())
}

/// Article credits identify the Person defined on About, including a display name for readers
/// that do not fetch linked documents. No other identity fields belong on the reference.
fn article_person() -> Json {
    obj(vec![
        ("@type", s("Person")),
        ("@id", s(PERSON_ID)),
        ("name", s("Ryan Duguid")),
    ])
}

fn describes_person(node: &Json) -> bool {
    core::has_type(node, "Person")
        || (node.get("@id").and_then(Json::as_str) == Some(PERSON_ID)
            && matches!(node, Json::Object(fields) if fields.len() > 1))
}

/// Check the identity fields that make the canonical Person unambiguous.
pub fn check_canonical_person(person: &Json) -> Vec<String> {
    let mut failures = Vec::new();
    if !eq(person.get("@id"), &s(PERSON_ID)) {
        failures.push(format!(
            "person graph: Person @id is {}, expected {}",
            Val::Json(person.get("@id").cloned().unwrap_or(Json::Null)).repr(),
            py::repr_str(PERSON_ID)
        ));
    }
    if !eq(person.get("sameAs"), &string_list(&PERSON_SAME_AS)) {
        failures.push("person graph: Person sameAs must contain only the GitHub, LinkedIn, OpenAccountants and PyPI profile URLs in the required order".into());
    }
    for (field, expected) in PERSON_REQUIRED_FIELDS {
        if !eq(person.get(field), &s(expected)) {
            failures.push(format!(
                "person graph: Person {field} is {}, expected {}",
                person.get(field).unwrap_or(&Json::Null).repr(),
                py::repr_str(expected)
            ));
        }
    }
    let address = obj(PERSON_ADDRESS.iter().map(|(k, v)| (*k, s(v))).collect());
    if !eq(person.get("address"), &address) {
        failures.push("person graph: Person address must identify Newcastle, NSW, AU".into());
    }
    let nationality = obj(vec![("@type", s("Country")), ("name", s("Australia"))]);
    if !eq(person.get("nationality"), &nationality) {
        failures.push("person graph: Person nationality must identify Australia".into());
    }
    failures
}

fn keys(node: &Json) -> Vec<&str> {
    match node {
        Json::Object(pairs) => pairs.iter().map(|(k, _)| k.as_str()).collect(),
        _ => vec![],
    }
}

/// Check that homepage Person stubs, and the Dataset creator stubs of the rate pages and the
/// depreciation rates page, restate the canonical node.
pub fn check_person_stub(rel: &str, stub: &Json, canonical: &Json) -> Vec<String> {
    let required_fields: &[&str] = if rel == "index.html" {
        &PERSON_STUB_FIELDS
    } else if RATE_PAGES.contains(&rel) || rel == DEPRECIATION_REL {
        &["@type", "@id", "name", "url"]
    } else {
        return vec![format!(
            "person graph: {rel} must not define a Person node; only index.html, the rate pages and the depreciation rates page may carry a stub"
        )];
    };
    let mut failures = Vec::new();
    let mut fields = keys(stub);
    let set_matches =
        fields.len() == required_fields.len() && required_fields.iter().all(|f| fields.contains(f));
    if !set_matches {
        fields.sort();
        failures.push(format!(
            "person graph: {rel} Person stub must carry exactly {}, found {}",
            repr_list(required_fields.iter().copied()),
            repr_list(fields)
        ));
    }
    for field in required_fields.iter().copied() {
        if let Some(value) = stub.get(field)
            && !value.py_eq(canonical.get(field).unwrap_or(&Json::Null))
        {
            failures.push(format!(
                "person graph: {rel} Person stub {field} differs from the canonical Person"
            ));
        }
    }
    failures
}

/// Require one homepage stub and validate any rate-page creator stubs.
pub fn check_person_stubs(people: &[(String, Json)], canonical: &Json) -> Vec<String> {
    let mut failures = Vec::new();
    let stubs: Vec<&(String, Json)> = people
        .iter()
        .filter(|(r, _)| r != "about/index.html")
        .collect();
    for (rel, node) in &stubs {
        failures.extend(check_person_stub(rel, node, canonical));
    }
    if stubs.iter().filter(|(r, _)| r == "index.html").count() != 1 {
        failures.push("person graph: index.html must carry exactly one Person stub".into());
    }
    failures
}

/// Whether `node` on `rel` participates in the cross-page person graph checks.
pub fn is_person_graph_node(rel: &str, node: &Json) -> bool {
    core::has_type(node, "TechArticle")
        || describes_person(node)
        || (rel == "index.html" && core::has_type(node, "SoftwareSourceCode"))
}

/// About owns the canonical Person. Article credits, homepage and rate-page stubs may restate it.
pub fn check_person_graph(paths: &[PathBuf], root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let graph = core::indexed_nodes(paths, &mut failures, &not_indexed(), root)?;
    Ok(check_person_graph_with_nodes(&graph, failures))
}

/// Same as `check_person_graph`, reusing pre-collected graph nodes and parse failures.
pub fn check_person_graph_with_nodes(
    graph: &[(String, Json)],
    mut failures: Vec<String>,
) -> Vec<String> {
    let credit = article_person();
    let mut credits_by_page = BTreeMap::new();
    for (rel, article) in graph
        .iter()
        .filter(|(_, n)| core::has_type(n, "TechArticle"))
    {
        for field in ["author", "publisher"] {
            if eq(article.get(field), &credit) {
                *credits_by_page.entry(rel).or_insert(0usize) += 1;
            } else {
                failures.push(format!(
                    "person graph: {rel} article {field} must name the canonical Person"
                ));
            }
        }
    }
    let people: Vec<(String, Json)> = graph
        .iter()
        .filter(|(_, n)| describes_person(n))
        .filter(|(rel, n)| {
            if n.py_eq(&credit)
                && let Some(remaining) = credits_by_page.get_mut(rel)
                && *remaining > 0
            {
                *remaining -= 1;
                return false;
            }
            true
        })
        .cloned()
        .collect();
    let canonical: Vec<&(String, Json)> = people
        .iter()
        .filter(|(r, _)| r == "about/index.html")
        .collect();
    if canonical.len() != 1 {
        failures
            .push("person graph: about/index.html must contain the canonical Person node".into());
    } else {
        let canonical = &canonical[0].1;
        failures.extend(check_canonical_person(canonical));
        failures.extend(check_person_stubs(&people, canonical));
    }
    let software: Vec<&(String, Json)> = graph
        .iter()
        .filter(|(rel, n)| rel == "index.html" && core::has_type(n, "SoftwareSourceCode"))
        .collect();
    if software.len() != AUTHORED_SOFTWARE.len() {
        failures.push(format!(
            "person graph: expected {} SoftwareSourceCode nodes, found {}",
            AUTHORED_SOFTWARE.len(),
            software.len()
        ));
    }
    for expected in AUTHORED_SOFTWARE.iter() {
        let name = expected.name;
        let matches: Vec<&&(String, Json)> = software
            .iter()
            .filter(|(_, n)| eq(n.get("name"), &s(name)))
            .collect();
        if matches.len() != 1 {
            failures.push(format!(
                "person graph: expected one SoftwareSourceCode node named {}, found {}",
                py::repr_str(name),
                matches.len()
            ));
            continue;
        }
        // `software` holds index.html nodes only, so the match is on the homepage.
        let (_, node) = &**matches[0];
        if !eq(node.get("@id"), &s(&expected.id)) {
            failures.push(format!(
                "person graph: {name} does not have its stable homepage @id"
            ));
        }
        if !eq(node.get("author"), &person_ref()) {
            failures.push(format!(
                "person graph: {name} is not authored by the canonical Person"
            ));
        }
        if !eq(node.get("url"), &s(expected.repository)) {
            failures.push(format!("person graph: {name} does not use its GitHub URL"));
        }
        if !eq(node.get("codeRepository"), &s(expected.repository)) {
            failures.push(format!(
                "person graph: {name} does not name its GitHub repository"
            ));
        }
        if !eq(node.get("license"), &s(&expected.license)) {
            failures.push(format!(
                "person graph: {name} does not declare its licence URL"
            ));
        }
        if !eq(node.get("description"), &s(expected.description)) {
            failures.push(format!(
                "person graph: {name} does not use its current description"
            ));
        }
    }
    failures
}

/// Keep the public evidence page linked, bounded and person-referential.
pub fn check_evidence_page(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let evidence_path = site_path(root, EVIDENCE_REL);
    if !evidence_path.is_file() {
        failures.push(format!("{EVIDENCE_REL}: evidence page does not exist"));
    }
    let sitemap_count = core::sitemap_urls(root)?
        .iter()
        .filter(|u| *u == EVIDENCE_URL)
        .count();
    if sitemap_count != 1 {
        failures.push(format!(
            "sitemap.xml: evidence URL must appear once, found {sitemap_count}"
        ));
    }
    let llms_count = crate::read(&root.join("llms.txt"))?
        .matches(EVIDENCE_URL)
        .count();
    if llms_count != 1 {
        failures.push(format!(
            "llms.txt: evidence URL must appear once, found {llms_count}"
        ));
    }
    for rel in ["index.html", "about/index.html"] {
        let page = core::strip_non_rendered(&crate::read(&site_path(root, rel))?);
        if !re(r#"<a\b[^>]*href="/evidence/"[^>]*>"#, I).is_match(&page) {
            failures.push(format!("{rel}: no visible link to /evidence/"));
        }
    }
    if !evidence_path.is_file() {
        return Ok(failures);
    }
    let html = crate::read(&evidence_path)?;
    let text = py::casefold(&core::visible_text(&html));
    let canonical = re(r#"<link rel="canonical" href="(.*?)""#, 0)
        .search(&html)
        .map(|m| m[1].to_owned());
    if canonical.as_deref() != Some(EVIDENCE_URL) {
        failures.push(format!(
            "{EVIDENCE_REL}: canonical is {}, expected {}",
            Val::from(canonical.as_deref()).repr(),
            py::repr_str(EVIDENCE_URL)
        ));
    }
    let blocks = core::json_ld_blocks(&html, EVIDENCE_REL, &mut failures);
    let nodes: Vec<&Json> = blocks.iter().flat_map(core::nodes).collect();
    let authored = nodes
        .iter()
        .filter(|n| core::has_type(n, "TechArticle") || core::has_type(n, "WebPage"))
        .any(|n| eq(n.get("author"), &person_ref()) || eq(n.get("author"), &article_person()));
    if !authored {
        failures.push(format!(
            "{EVIDENCE_REL}: TechArticle or WebPage is not authored by the canonical Person"
        ));
    }
    let credit = article_person();
    let credits = nodes
        .iter()
        .filter(|n| core::has_type(n, "TechArticle"))
        .flat_map(|n| [n.get("author"), n.get("publisher")])
        .filter(|n| eq(*n, &credit))
        .count();
    let mut people = nodes.iter().filter(|n| describes_person(n));
    if people.clone().count() != credits || people.any(|n| !n.py_eq(&credit)) {
        failures.push(format!(
            "{EVIDENCE_REL}: must not define a local Person node"
        ));
    }
    for (label, pattern) in [
        ("fictional", r"\bfictional\b"),
        ("versioned", r"\bversion(?:ed|ing|s)?\b"),
        ("local", r"\blocal\b"),
        ("human review", r"\bhuman\b.{0,80}\breview\w*\b"),
        ("primary source", r"\bprimary\s+source\w*\b"),
    ] {
        if !re(pattern, S | I).is_match(&text) {
            failures.push(format!(
                "{EVIDENCE_REL}: visible text does not name {label}"
            ));
        }
    }
    Ok(failures)
}

/// Keep machine-facing routes and the non-practice boundary aligned.
pub fn check_llms_authority_surface(llms: &str) -> Vec<String> {
    let route_section = core::markdown_section(llms, "Choose a route");
    let complete = AUTHORITIES
        .iter()
        .all(|(_, label, _, _, url)| route_section.contains(&format!("[{label}]({url})")));
    let boundaries = [
        "personal index of accounting tools",
        "not a practice",
        "not accepting professional engagements through this site",
    ];
    let retired = route_section.contains("**Engage**")
        || route_section.contains("[Engage]")
        || llms.contains("/#engage");
    if !complete || retired || boundaries.iter().any(|b| !llms.contains(b)) {
        vec!["llms.txt: tool directory boundary is incomplete".into()]
    } else {
        vec![]
    }
}

/// Keep the AI-agent page's visible and structured review dates aligned: its
/// TechArticle and WebPage `dateModified` must be the visible review date, whatever
/// that date is. check_sitemap holds the sitemap lastmod to `dateModified`.
pub fn check_mcp_review_dates(html: &str) -> Vec<String> {
    let mut failures = Vec::new();
    let visible = core::visible_text(html);
    let reviewed = re(
        r"Published 25 August 2026\. Last reviewed (?P<date>\d{1,2} [A-Z][a-z]+ \d{4})\.",
        0,
    )
    .search(&visible)
    .and_then(|m| crate::pytime::strptime_day_month_year(&m["date"]))
    .map(|date| date.isoformat());
    if reviewed.is_none() {
        failures.push(format!(
            "{MCP_REL}: visible review date must read 'Published 25 August 2026. Last reviewed D Month YYYY.'"
        ));
    }
    let mut parse_failures = Vec::new();
    let blocks = core::json_ld_blocks(html, MCP_REL, &mut parse_failures);
    let nodes: Vec<&Json> = blocks.iter().flat_map(core::nodes).collect();
    failures.extend(parse_failures);
    for schema in ["TechArticle", "WebPage"] {
        let matches: Vec<&&Json> = nodes.iter().filter(|n| core::has_type(n, schema)).collect();
        let [node] = matches.as_slice() else {
            failures.push(format!("{MCP_REL}: expected exactly one {schema}"));
            continue;
        };
        let modified = node.get("dateModified");
        if let Some(reviewed) = &reviewed
            && !eq(modified, &s(reviewed))
        {
            failures.push(format!(
                "{MCP_REL}: {schema} dateModified {} does not match the visible review date {reviewed}",
                Val::Json(modified.cloned().unwrap_or(Json::Null)).repr()
            ));
        }
    }
    for schema in ["TechArticle", "WebPage"] {
        let matches: Vec<&&Json> = nodes.iter().filter(|n| core::has_type(n, schema)).collect();
        if matches.len() != 1 || !eq(matches[0].get("datePublished"), &s("2026-08-25")) {
            failures.push(format!(
                "{MCP_REL}: {schema} datePublished must remain 2026-08-25"
            ));
        }
    }
    failures
}

/// Require an authority route to open with its statement, keep its guidance
/// sentence in a visible paragraph or span and link to its destination. The element
/// carrying the identifier may be any tag: #adopt is the release register
/// section, #verify a row of the reader routes.
pub fn check_authority_section(
    html: &str,
    identifier: &str,
    statement: &str,
    guidance: &str,
    destination: &str,
) -> Vec<String> {
    let mut failures = Vec::new();
    let tree = core::parse_structure(html);
    let Some(section) = rendered(&tree, None)
        .into_iter()
        .find(|e| tree.attr(*e, "id") == Some(identifier))
    else {
        return vec![format!(
            "index.html: missing visible authority section #{identifier}"
        )];
    };
    let opening = tree
        .descendants(section, None, true)
        .into_iter()
        .find(|e| matches!(tree.tag(*e), "h2" | "h3"));
    if opening.is_none_or(|h| tree.text(h) != statement) {
        failures.push(format!(
            "index.html: authority section #{identifier} must open with {statement}"
        ));
    }
    if !tree
        .descendants(section, None, true)
        .into_iter()
        .any(|e| matches!(tree.tag(e), "p" | "span") && tree.text(e).contains(guidance))
    {
        failures.push(format!(
            "index.html: authority section #{identifier} must keep its guidance: {guidance}"
        ));
    }
    if !tree
        .descendants(section, Some("a"), true)
        .into_iter()
        .any(|a| tree.attr(a, "href") == Some(destination))
    {
        failures.push(format!(
            "index.html: authority section #{identifier} must link to {destination}"
        ));
    }
    failures
}

fn primary_install_regexes() -> &'static [std::sync::Arc<pyre::Re>; 4] {
    static PATTERNS: LazyLock<[std::sync::Arc<pyre::Re>; 4]> =
        LazyLock::new(|| PRIMARY_INSTALL_PATTERNS.map(|pattern| re(pattern, I)));
    &PATTERNS
}

fn retired_github_source_install_regex() -> &'static pyre::Re {
    static PATTERN: LazyLock<std::sync::Arc<pyre::Re>> =
        LazyLock::new(|| re(RETIRED_GITHUB_SOURCE_INSTALL_PATTERN, I));
    &PATTERN
}

fn json_ld_text(html: &str, rel: &str, failures: &mut Vec<String>) -> String {
    json_ld_text_from_blocks(&core::json_ld_blocks(html, rel, failures))
}

fn json_ld_text_from_blocks(blocks: &[Json]) -> String {
    if blocks.is_empty() {
        return String::new();
    }
    blocks
        .iter()
        .map(|b| {
            pyjson::dumps(
                b,
                Dump {
                    ensure_ascii: false,
                    ..Default::default()
                },
            )
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Authority-surface install command checks for one indexed non-homepage document.
pub fn authority_page_failures(
    rel: &str,
    html: &str,
    blocks: &[Json],
    parse_failures: &[String],
) -> Vec<String> {
    let mut failures = parse_failures.to_vec();
    let page_text = core::visible_text(html);
    let page_json_ld = json_ld_text_from_blocks(blocks);
    let indexable = format!("{page_text} {page_json_ld}");
    let install_route = "/tools/australian-tax-ai-agents/#install";
    if rel != MCP_REL
        && primary_install_regexes()
            .iter()
            .any(|r| r.is_match(&indexable))
    {
        failures.push(format!(
            "{rel}: supported install commands must link to {install_route} instead"
        ));
    }
    if retired_github_source_install_regex().is_match(&indexable) {
        failures.push(format!("{rel}: retired GitHub-source install command"));
    }
    failures
}

/// `sorted(root.glob(pattern))` for `dir/*/name`: one directory level, then a fixed name.
fn glob_children(root: &Path, directory: &str, name: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let Ok(entries) = std::fs::read_dir(site_path(root, directory)) else {
        return found;
    };
    for entry in entries.flatten() {
        let Ok(children) = std::fs::read_dir(entry.path()) else {
            continue;
        };
        for child in children.flatten() {
            let child_name = child.file_name().to_string_lossy().into_owned();
            let matches = if cfg!(windows) {
                child_name.eq_ignore_ascii_case(name)
            } else {
                child_name == name
            };
            if matches {
                found.push(child.path());
            }
        }
    }
    crate::sort_paths(&mut found);
    found
}

/// Require Adopt and Verify while keeping the consultancy route parked.
pub fn check_authority_surface(root: &Path) -> Result<Vec<String>, String> {
    check_authority_surface_with_pages(root, None)
}

/// Same as `check_authority_surface`, reusing per-page failures when pre-collected.
pub fn check_authority_surface_with_pages(
    root: &Path,
    page_failures: Option<&[String]>,
) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let home = read_if_file(&root.join("index.html"))?;
    let rendered_home = core::visible_html(&home);
    for (identifier, _, statement, guidance, destination) in AUTHORITIES {
        failures.extend(check_authority_section(
            &home,
            identifier,
            statement,
            guidance,
            destination.strip_prefix(SITE).unwrap_or(destination),
        ));
    }
    let home_text = core::visible_text(&rendered_home);
    if primary_install_regexes()
        .iter()
        .any(|r| r.is_match(&home_text))
    {
        failures.push("index.html: install commands belong in the integration guide".into());
    }
    let install_route = "/tools/australian-tax-ai-agents/#install";
    if retired_github_source_install_regex().is_match(&home_text) {
        failures.push("index.html: retired GitHub-source install command".into());
    }

    let install_page = read_if_file(&site_path(root, MCP_REL))?;
    let install_text = core::visible_text(&core::section_html(&install_page, "install"));
    let page_text = core::visible_text(&install_page);
    if primary_install_regexes()
        .iter()
        .any(|r| r.findall(&page_text).len() != 1 || r.findall(&install_text).len() != 1)
    {
        failures.push(format!(
            "{MCP_REL}: install commands must appear exactly once inside #install"
        ));
    }

    let llms = read_if_file(&root.join("llms.txt"))?;
    failures.extend(check_llms_authority_surface(&llms));
    if primary_install_regexes().iter().any(|r| r.is_match(&llms)) {
        failures.push(format!(
            "llms.txt: supported install commands must link to {install_route} instead"
        ));
    }
    if retired_github_source_install_regex().is_match(&llms) {
        failures.push("llms.txt: retired GitHub-source install command".into());
    }
    if !core::section_html(&home, "engage").is_empty() || py::casefold(&home).contains("/#engage") {
        failures.push("index.html: retired Engage route must not be visible".into());
    }

    if let Some(cached) = page_failures {
        failures.extend(cached.iter().cloned());
    } else {
        for path in core::html_files(root) {
            let rel = core::rel(&path, root);
            if rel == "index.html" || NOT_INDEXED.contains(&rel.as_str()) {
                continue;
            }
            let page_html = crate::read(&path)?;
            let mut parse_failures = Vec::new();
            let blocks = core::json_ld_blocks(&page_html, &rel, &mut parse_failures);
            failures.extend(authority_page_failures(
                &rel,
                &page_html,
                &blocks,
                &parse_failures,
            ));
        }
    }

    for (rel, boundary) in [
        (
            "about/index.html",
            "not accepting professional engagements through this site",
        ),
        (
            "contact/index.html",
            "do not accept professional engagements through this site",
        ),
    ] {
        let page = read_if_file(&site_path(root, rel))?;
        let text = core::visible_text(&page);
        let mut mailto = false;
        for href in core::anchor_hrefs(&page) {
            if py::casefold(&pyurl::urlsplit(&href)?.scheme) == "mailto"
                && (rel != "contact/index.html" || !CONTACT_MAILTO_HREFS.contains(&href.as_str()))
            {
                mailto = true;
                break;
            }
        }
        if mailto
            || !py::casefold(&text).contains("not a practice")
            || !py::casefold(&text).contains(boundary)
            // Only Contact must warn against sending client files; About no longer repeats it.
            || (rel == "contact/index.html"
                && !re(
                    r"\b(?:do\s+not|don't|never)\b.{0,100}\bclient\s+(?:files?|records?)\b",
                    S | I,
                )
                .is_match(&text))
        {
            failures.push(format!("{rel}: non-practice boundary is incomplete"));
        }
    }

    let evidence_html = read_if_file(&site_path(root, EVIDENCE_REL))?;
    let rendered_evidence = core::visible_html(&evidence_html);
    let headings = core::heading_texts(&rendered_evidence);
    if ASSURANCE_ANCHORS
        .iter()
        .any(|(_, h)| !headings.contains(&py::casefold(h)))
    {
        failures.push("evidence/index.html: missing assurance heading".into());
    }
    if !core::visible_text(&rendered_evidence).contains(CA_ANZ_MEMBERSHIP) {
        failures.push("evidence/index.html: missing provisional CA ANZ membership".into());
    }
    let span = |pattern: &str, flags: u8| {
        re(pattern, flags).search(&rendered_evidence).map(|m| {
            let whole = m.get(0).expect("group 0");
            (whole.start(), whole.end(), whole.as_str().to_owned())
        })
    };
    let short_answer = span(
        concat!(
            r#"<p\b(?=[^>]*\bclass\s*=\s*["\'][^"\']*\bshort-answer\b[^"\']*["\'])[^>]*>"#,
            r".*?</p\s*>"
        ),
        S | I,
    );
    let contents_nav = span(
        concat!(
            r#"<nav\b(?=[^>]*\bclass\s*=\s*["\'][^"\']*\bcontents-nav\b[^"\']*["\'])[^>]*>"#,
            r".*?</nav\s*>"
        ),
        S | I,
    );
    let first_heading = span(
        &format!(
            r#"<h[1-6]\b(?=[^>]*\bid\s*=\s*["\']{}["\'])[^>]*>"#,
            ASSURANCE_ANCHORS[0].0
        ),
        I,
    );
    let anchored_ok = ASSURANCE_ANCHORS.iter().all(|(identifier, heading)| {
        let found = re(
            &format!(
                r#"<h[1-6]\b(?=[^>]*\bid\s*=\s*["\']{}["\'])[^>]*>(.*?)</h[1-6]\s*>"#,
                pyre::escape(identifier)
            ),
            S | I,
        )
        .search(&rendered_evidence)
        .map_or(String::new(), |m| core::visible_text(&m[1]));
        found == *heading
    });
    let expected_hrefs: Vec<String> = ASSURANCE_ANCHORS
        .iter()
        .map(|(i, _)| format!("#{i}"))
        .collect();
    let contents_hrefs = contents_nav
        .as_ref()
        .map_or_else(Vec::new, |(_, _, html)| core::anchor_hrefs(html));
    let contents_labels: Vec<String> =
        contents_nav.as_ref().map_or_else(Vec::new, |(_, _, html)| {
            re(r"<a\b[^>]*>(.*?)</a\s*>", S | I)
                .findall(html)
                .iter()
                .map(|l| core::visible_text(l))
                .collect()
        });
    let expected_labels: Vec<&str> = ASSURANCE_ANCHORS.iter().map(|(_, h)| *h).collect();
    let ordered = match (&short_answer, &contents_nav, &first_heading) {
        (Some(short), Some(nav), Some(first)) => nav.0 >= short.1 && nav.1 <= first.0,
        _ => false,
    };
    if !ordered
        || contents_hrefs != expected_hrefs
        || contents_labels != expected_labels
        || !anchored_ok
    {
        failures.push(
            "evidence/index.html: contents navigator does not match assurance headings".into(),
        );
    }

    for path in glob_children(root, "tools", "index.html") {
        // Every match is tools/<name>/index.html, which NOT_INDEXED never lists.
        let rel = core::rel(&path, root);
        let hrefs = core::anchor_hrefs(&core::visible_html(&crate::read(&path)?));
        if !hrefs.iter().any(|h| h == "/evidence/") {
            failures.push(format!("{rel}: no visible link to /evidence/"));
        }
    }

    let mcp_html = read_if_file(&site_path(root, MCP_REL))?;
    let rendered_mcp = core::visible_html(&mcp_html);
    failures.extend(check_mcp_review_dates(&mcp_html));
    if !core::anchor_hrefs(&rendered_mcp)
        .iter()
        .any(|h| h == AUS_ACCOUNTING_PYPI)
    {
        failures.push(format!("{MCP_REL}: no visible PyPI route"));
    }
    let uncommented = re(r"<!--.*?-->", S).sub(" ", &mcp_html);
    let ld_text = json_ld_text(&uncommented, MCP_REL, &mut failures);
    let first_release = re(r"\bfirst\s+pypi\s+release\b", I);
    if first_release.is_match(&core::visible_text(&rendered_mcp))
        || first_release.is_match(&ld_text)
    {
        failures.push(format!("{MCP_REL}: stale first-PyPI-release claim"));
    }
    Ok(failures)
}

/// Keep the three missing-receipt branches accurate without freezing prose.
pub fn check_payday_receipt_boundary(html: &str) -> Vec<String> {
    let mut failures = Vec::new();
    let visible = core::strip_non_rendered(html);
    let paragraphs: Vec<String> = re(r"<p\b[^>]*>.*?</p>", S | I)
        .findall(&visible)
        .iter()
        .map(|p| core::visible_text(p))
        .collect();
    let text = paragraphs.join(" ");
    let categorical = concat!(
        r"\b(?:without|missing|no)\b.{0,80}\b(?:fund[- ]?)?receipt(?:\s+date|\s+evidence)?\b",
        r".{0,80}\b(?:can|will)\s+only\b.{0,40}\b(?:at[-_ ]risk|unknown)\b"
    );
    if re(categorical, S | I).is_match(&text) {
        failures.push("tools/payday-super/index.html: must not say a missing receipt can only be at-risk or unknown".into());
    }
    let boundary = [
        concat!(
            r"\b(?:without|missing|no)\b.{0,80}\b(?:fund[- ]?)?receipt(?:\s+date|\s+evidence)?\b",
            r".{0,100}\b(?:cannot|can't|does\s+not|doesn't)\b.{0,40}\bprov\w*\b",
            r".{0,30}\bon[-_ ]time\b"
        ),
        r"\bremittance\s+tim\w*\b.{0,80}\bprov\w*\b.{0,30}\blate\b",
        concat!(
            r"\btimely\s+remittance\b.{0,80}\bwithout\b.{0,50}",
            r"\b(?:fund[- ]?)?receipt(?:\s+date|\s+evidence)?\b.{0,80}",
            r"\b(?:remain\w*|stay\w*|is)\b.{0,30}\bat[-_ ]risk\b"
        ),
    ];
    if !paragraphs
        .iter()
        .any(|p| boundary.iter().all(|b| re(b, S | I).is_match(p)))
    {
        failures.push("tools/payday-super/index.html: no visible paragraph says missing receipt cannot prove on-time, remittance timing can prove late and timely remittance without receipt remains at-risk".into());
    }
    failures
}

const MONTH_NAMES: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

/// `attribute != expected`, where an absent attribute is `None`.
fn attr_eq(attribute: Option<&str>, expected: &Json) -> bool {
    match (attribute, expected) {
        (None, Json::Null) => true,
        (Some(a), Json::Str(e)) => a == e,
        _ => false,
    }
}

/// Compare the fixed, visible example with its pinned engine-run record.
pub fn check_payday_example(html: &str, record: &Json) -> Vec<String> {
    let mut failures = Vec::new();
    let tree = core::parse_structure(html);
    let fields = rendered(&tree, None);
    for key in [
        "employee_id",
        "payment_date",
        "sg_amount",
        "remitted_date",
        "fund_received_date",
        "first_contribution",
        "out_of_cycle",
        "as_at",
        "expected_due_date",
        "expected_verdict",
        "tag",
        "commit",
        "fixture_blob_sha",
        "fixture_sha256",
        "wheel_sha256",
    ] {
        let matches: Vec<usize> = fields
            .iter()
            .copied()
            .filter(|e| tree.attr(*e, "data-example") == Some(key))
            .collect();
        let Some(expected) = record.get(key).filter(|_| matches.len() == 1) else {
            failures.push(format!("fixed Payday example: missing or repeated {key}"));
            continue;
        };
        let actual = tree.text(matches[0]);
        if [
            "payment_date",
            "remitted_date",
            "as_at",
            "expected_due_date",
        ]
        .contains(&key)
        {
            let visible = py::Date::fromisoformat(&expected.py_str()).map_or_else(
                || "invalid recorded date".to_owned(),
                |d| {
                    format!(
                        "{} {} {:04}",
                        d.day,
                        MONTH_NAMES[d.month as usize - 1],
                        d.year
                    )
                },
            );
            if actual != visible || !attr_eq(tree.attr(matches[0], "datetime"), expected) {
                failures.push(format!("fixed Payday example: date drift for {key}"));
            }
            continue;
        }
        let expected = match key {
            "sg_amount" => Json::Str(format!("${}", expected.py_str())),
            "fund_received_date" if *expected == Json::Null => s("no date recorded"),
            "first_contribution" | "out_of_cycle" => match expected {
                Json::Bool(b) => s(if *b { "yes" } else { "no" }),
                _ => {
                    failures.push(format!("fixed Payday example: non-boolean pathway {key}"));
                    continue;
                }
            },
            _ => expected.clone(),
        };
        if !Json::Str(actual).py_eq(&expected) {
            failures.push(format!("fixed Payday example: value drift for {key}"));
        }
    }
    let links = core::anchor_hrefs(html);
    for key in ["fixture_url", "release_url"] {
        let present = match record.get(key) {
            Some(Json::Str(value)) => links.contains(value),
            _ => false,
        };
        if !present {
            failures.push(format!("fixed Payday example: missing pinned {key}"));
        }
    }
    failures
}

/// Keep each fictional worked example visible and tied to tagged test evidence.
pub fn check_worked_examples(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    for example in &WORKED_EXAMPLES {
        let rel = example.rel;
        let html = crate::read(&site_path(root, rel))?;
        let visible = core::strip_non_rendered(&html);
        let heading = re(r"<h([1-6])\b[^>]*>(.*?)</h\1>", S | I)
            .captures_iter(&visible)
            .find(|m| {
                let inner = m.get(2).map_or("", |g| g.as_str());
                re(r"\bfictional\s+worked\s+example\b", I).is_match(&core::visible_text(inner))
            })
            .map(|m| {
                let whole = m.get(0).expect("group 0");
                (whole.start(), whole.end())
            });
        let example_html = match heading {
            None => {
                failures.push(format!(
                    "{rel}: no visible Fictional worked example heading"
                ));
                String::new()
            }
            Some((start, end)) => {
                let next = re(r"<h[1-6]\b", I)
                    .search(&visible[end..])
                    .map(|m| m.get(0).expect("group 0").start());
                let stop = next.map_or(visible.len(), |n| end + n);
                visible[start..stop].to_owned()
            }
        };
        let example_text = core::visible_text(&example_html);
        for url in example.fixture_urls {
            if !re(
                &format!(r#"<a\b[^>]*href="{}"[^>]*>"#, pyre::escape(url)),
                I,
            )
            .is_match(&example_html)
            {
                failures.push(format!("{rel}: no visible tagged fixture link to {url}"));
            }
        }
        if re(r#"href="[^"]*github\.com/[^"]*/blob/main/"#, I).is_match(&example_html) {
            failures.push(format!(
                "{rel}: worked-example evidence must not use an unpinned main URL"
            ));
        }
        for (label, pattern) in example.labels {
            if !re(pattern, I).is_match(&example_text) {
                failures.push(format!(
                    "{rel}: visible worked example does not label {label}"
                ));
            }
        }
        if rel == "tools/payday-super/index.html" {
            failures.extend(check_payday_receipt_boundary(&html));
            let record_path = site_path(root, "tools/payday-super/example-provenance.json");
            let record = crate::read(&record_path).and_then(|text| {
                pyjson::loads(&text)
                    .map_err(|e| e.to_string())
                    .and_then(|value| match value {
                        Json::Object(_) => Ok(value),
                        _ => Err("expected an object".into()),
                    })
            });
            match record {
                Err(error) => failures.push(format!(
                    "fixed Payday example: invalid provenance record: {error}"
                )),
                Ok(record) => failures.extend(check_payday_example(&html, &record)),
            }
        }
    }
    Ok(failures)
}

/// The sole visible evaluator article within the sole main#main.
pub fn evaluation_article_html(
    rendered_html: &str,
    rel: &str,
    failures: &mut Vec<String>,
) -> Option<String> {
    let tree = core::parse_structure(rendered_html);
    let mains = rendered(&tree, Some("main"));
    if mains.len() != 1 {
        failures.push(format!(
            "{rel}: expected exactly one visible main, found {}",
            mains.len()
        ));
        return None;
    }
    if tree.attr(mains[0], "id") != Some("main") {
        failures.push(format!(
            "{rel}: visible main id must be 'main', found {}",
            Val::from(tree.attr(mains[0], "id")).repr()
        ));
        return None;
    }
    let articles = rendered(&tree, Some("article"));
    let contained = articles
        .iter()
        .filter(|a| tree.is_descendant(**a, mains[0]))
        .count();
    if contained != 1 {
        failures.push(format!(
            "{rel}: main#main must contain exactly one visible evaluator article, found {contained}"
        ));
        return None;
    }
    if articles.len() != 1 {
        failures.push(format!(
            "{rel}: expected exactly one visible evaluator article, found {}",
            articles.len()
        ));
        return None;
    }
    match re(r"<article\b[^>]*>.*?</article\s*>", S | I).search(rendered_html) {
        None => {
            failures.push(format!(
                "{rel}: could not isolate the visible evaluator article"
            ));
            None
        }
        Some(m) => Some(m[0].to_owned()),
    }
}

/// Require the evaluator's body sections, headings, order and assurance link.
pub fn check_evaluation_structure(
    rendered_html: &str,
    rel: &str,
    expected: &EvaluationPack,
    failures: &mut Vec<String>,
) {
    let tree = core::parse_structure(rendered_html);
    let configured: Vec<&str> = expected.sections.iter().map(|(i, _)| *i).collect();
    let sections = rendered(&tree, Some("section"));
    let actual: Vec<&str> = sections
        .iter()
        .map(|e| tree.attr(*e, "id").unwrap_or(""))
        .collect();
    if actual != configured {
        failures.push(format!(
            "{rel}: evaluation section order must be {}, found {}",
            repr_list(configured.iter().copied()),
            repr_list(actual)
        ));
    }
    let by_id = |identifier: &str| -> Vec<usize> {
        sections
            .iter()
            .copied()
            .filter(|e| tree.attr(*e, "id") == Some(identifier))
            .collect()
    };
    for (identifier, heading) in expected.sections {
        let matches = by_id(identifier);
        if matches.len() != 1 {
            failures.push(format!(
                "{rel}: section #{identifier} must appear exactly once, found {}",
                matches.len()
            ));
            continue;
        }
        let headings = tree.descendants(matches[0], Some("h2"), true);
        let actual = if headings.len() == 1 {
            tree.text(headings[0])
        } else {
            String::new()
        };
        if actual != *heading {
            failures.push(format!(
                "{rel}: #{identifier} heading must be {}, found {}",
                py::repr_str(heading),
                py::repr_str(&actual)
            ));
        }
    }
    // sections_by_id holds only configured IDs; .get("limitations", []) is empty otherwise.
    let limitations = if configured.contains(&"limitations") {
        by_id("limitations")
    } else {
        vec![]
    };
    let mut count = 0;
    if limitations.len() == 1 {
        count = tree
            .descendants(limitations[0], Some("a"), true)
            .into_iter()
            .filter(|a| {
                tree.attr(*a, "href") == Some("/evidence/")
                    && tree.text(*a) == "Evidence and Assurance"
            })
            .count();
    }
    if count != 1 {
        failures.push(format!(
            "{rel}: #limitations must link /evidence/ with visible label 'Evidence and Assurance' exactly once, found {count}"
        ));
    }
}

/// Keep evaluator pages tied to immutable fabricated evidence.
pub fn check_evaluation_packs(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let listed = core::sitemap_urls(root)?;
    let llms = crate::read(&root.join("llms.txt"))?;
    for expected in &EVALUATION_PACKS {
        let rel = expected.rel;
        let url = expected.url;
        let sitemap_count = listed.iter().filter(|u| *u == url).count();
        if sitemap_count != 1 {
            failures.push(format!(
                "sitemap.xml: evaluation URL {url} must appear once, found {sitemap_count}"
            ));
        }
        if let Some(lastmod) = expected.sitemap_lastmod {
            let actual = core::sitemap_lastmods(url, root)?;
            if actual != [lastmod] {
                failures.push(format!(
                    "sitemap.xml: evaluation URL {url} must have lastmod {} exactly once, found {}",
                    py::repr_str(lastmod),
                    repr_list(&actual)
                ));
            }
        }
        let route_section = core::markdown_section(&llms, LLMS_ROUTE_SECTION);
        let llms_count = llms.replace(&route_section, "").matches(url).count();
        if llms_count != 1 {
            let suffix = if expected.llms_section.is_some() {
                " globally"
            } else {
                ""
            };
            failures.push(format!(
                "llms.txt: evaluation URL {url} must appear once{suffix}, found {llms_count}"
            ));
        }
        if let Some(section) = expected.llms_section {
            let count = core::markdown_section(&llms, section).matches(url).count();
            if count != 1 {
                failures.push(format!(
                    "llms.txt: evaluation URL {url} must appear once in ## {section}, found {count}"
                ));
            }
        }
        let path = site_path(root, rel);
        if !path.is_file() {
            failures.push(format!("{rel}: evaluation page does not exist"));
            continue;
        }
        let html = crate::read(&path)?;
        let blocks = core::json_ld_blocks(&html, rel, &mut failures);
        let nodes: Vec<&Json> = blocks.iter().flat_map(core::nodes).collect();
        let articles: Vec<&&Json> = nodes
            .iter()
            .filter(|n| core::has_type(n, "TechArticle"))
            .collect();
        if articles.len() != 1 || !eq(articles[0].get("author"), &article_person()) {
            failures.push(format!(
                "{rel}: TechArticle must be authored by the canonical Person"
            ));
        }
        let visible = core::visible_html(&html);
        let Some(article) = evaluation_article_html(&visible, rel, &mut failures) else {
            continue;
        };
        let text = core::visible_text(&article);
        let hrefs = core::anchor_hrefs(&article);
        check_evaluation_structure(&article, rel, expected, &mut failures);
        for label in expected.version_labels {
            if !text.contains(label) {
                failures.push(format!(
                    "{rel}: missing visible version label {}",
                    py::repr_str(label)
                ));
            }
        }
        if text.contains("v0.1.0") {
            failures.push(format!(
                "{rel}: visible evaluator text must not name v0.1.0"
            ));
        }
        for contract in expected.contract_text {
            if !text.contains(contract) {
                failures.push(format!(
                    "{rel}: missing visible contract text {}",
                    py::repr_str(contract)
                ));
            }
        }
        for (section_id, required) in expected.section_contract_text {
            let section_text = core::visible_text(&core::section_html(&article, section_id));
            for required in *required {
                if !section_text.contains(required) {
                    failures.push(format!(
                        "{rel}: #{section_id} missing visible contract text {}",
                        py::repr_str(required)
                    ));
                }
            }
        }
        for (section_id, configured) in [
            ("versions", expected.product_evidence_urls),
            ("primary-sources", expected.primary_source_urls),
        ] {
            let actual = core::anchor_hrefs(&core::section_html(&article, section_id));
            let configured: Vec<String> = configured.iter().map(|s| (*s).to_owned()).collect();
            let missing = counter_sub(&configured, &actual);
            let unexpected = counter_sub(&actual, &configured);
            if !missing.is_empty() || !unexpected.is_empty() {
                failures.push(format!(
                    "{rel}: #{section_id} evidence hrefs must match exactly once; missing {}; unexpected {}",
                    repr_list(&missing),
                    repr_list(&unexpected)
                ));
            }
        }
        let repository = py::casefold(expected.product_repository);
        let repository = repository
            .strip_prefix("https://")
            .unwrap_or(&repository)
            .to_owned();
        let product_hrefs: Vec<String> = hrefs
            .iter()
            .filter(|h| py::casefold(h).contains(&repository))
            .cloned()
            .collect();
        let mut global: Vec<String> = expected
            .product_evidence_urls
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
        global.extend(
            expected
                .primary_source_urls
                .iter()
                .filter(|h| py::casefold(h).contains(&repository))
                .map(|s| (*s).to_owned()),
        );
        let commit = expected.permanent_commit;
        let version_hrefs = core::anchor_hrefs(&core::section_html(&article, "versions"));
        for href in &product_hrefs {
            if !version_hrefs.contains(href) {
                continue;
            }
            if py::casefold(href).contains("/blob/main/") {
                failures.push(format!(
                    "{rel}: product evidence URL must not use /blob/main/: {href}"
                ));
            }
            if let Some(m) = re(r"/(?:blob|tree)/([^/]+)/", I).search(href) {
                if !re(r"\A[0-9a-f]{40}\Z", I).is_match(&m[1]) {
                    failures.push(format!(
                        "{rel}: product evidence URL must contain a 40-character commit: {href}"
                    ));
                } else if &m[1] != commit {
                    failures.push(format!(
                        "{rel}: product evidence URL commit must be {commit}: {href}"
                    ));
                }
            }
        }
        let missing = counter_sub(&global, &product_hrefs);
        let unexpected = counter_sub(&product_hrefs, &global);
        if !missing.is_empty() || !unexpected.is_empty() {
            failures.push(format!(
                "{rel}: {}; missing {}; unexpected {}",
                expected.product_evidence_contract,
                repr_list(&missing),
                repr_list(&unexpected)
            ));
        }
        let reproduce = core::section_html(&article, "reproduce");
        let code_blocks = re(r"<code\b[^>]*>(.*?)</code\s*>", S | I).findall(&reproduce);
        if code_blocks.len() != 1 {
            failures.push(format!(
                "{rel}: #reproduce must contain exactly one visible code block, found {}",
                code_blocks.len()
            ));
        } else {
            let recipe = unescape(&code_blocks[0])
                .replace("\r\n", "\n")
                .replace('\r', "\n");
            let mut lines: Vec<&str> = recipe
                .split('\n')
                .map(|l| l.trim_end_matches(py::is_space))
                .collect();
            while lines.last().is_some_and(|l| l.is_empty()) {
                lines.pop();
            }
            let configured = expected.reproduction_recipe;
            if lines.len() != configured.len() {
                failures.push(format!(
                    "{rel}: #reproduce must contain the configured {}-line recipe, found {} lines",
                    configured.len(),
                    lines.len()
                ));
            } else if let Some((number, (actual, wanted))) = lines
                .iter()
                .zip(configured)
                .enumerate()
                .find(|(_, (a, w))| a != w)
            {
                failures.push(format!(
                    "{rel}: #reproduce line {} must be {}, found {}",
                    number + 1,
                    py::repr_str(wanted),
                    py::repr_str(actual)
                ));
            }
        }
        if !hrefs.iter().any(|h| h == "/evidence/") {
            failures.push(format!("{rel}: no visible link to /evidence/"));
        }
        if re(r"\bcase[- ]stud(?:y|ies)\b", I).is_match(&article) {
            failures.push(format!("{rel}: must not use client case-study wording"));
        }
    }
    Ok(failures)
}

/// Keep the Xero proof summary concise, complete and review bounded.
pub fn check_xero_evaluation_summary(root: &Path) -> Result<Vec<String>, String> {
    let rel = "evaluate/xero-trial-balance-integrity/index.html";
    let incomplete = || Ok(vec![format!("{rel}: evaluation summary is incomplete")]);
    let path = site_path(root, rel);
    if !path.is_file() {
        return incomplete();
    }
    let rendered_html = core::visible_html(&crate::read(&path)?);
    let summaries = re(
        concat!(
            r#"<dl\b(?=[^>]*\bclass\s*=\s*["\'][^"\']*\bevaluation-summary\b"#,
            r#"[^"\']*["\'])[^>]*>.*?</dl\s*>"#
        ),
        S | I,
    )
    .findall(&rendered_html);
    let required = [
        "Problem An automated trial balance export can look tidy while one balance pair is wrong.",
        "Control Check movement and year-to-date debits against credits before any CSV write.",
        "Evidence Three fictional fixtures isolate a passing file, a movement failure and a YTD failure.",
        "Result One run exits 0. Two runs exit 1 and report that nothing was written.",
        "Limit Balance does not prove completeness, classification or approval.",
    ];
    if summaries.len() != 1 {
        return incomplete();
    }
    let text = core::visible_text(&summaries[0]);
    if required.iter().any(|r| !text.contains(r)) {
        return incomplete();
    }
    Ok(vec![])
}

/// Allow retrieval, training and other crawl for every named crawler.
pub fn check_robots_policy(robots: &str) -> Vec<String> {
    let mut failures = Vec::new();
    if CRAWLER_POLICY_COMMENTS.iter().any(|c| !robots.contains(c)) {
        failures.push("robots.txt: missing written search-versus-training policy".into());
    }
    let groups = core::robots_groups(robots);
    // shortcut: Python builds this from sets, so its order varies with the process's hash
    // seed; the listing order here is one fixed choice among the orders Python can print.
    // Compare order-independently if a check compares this listing with Python's.
    let mut expected: Vec<(&str, &str)> = vec![("*", "Allow: /")];
    expected.extend(RETRIEVAL_CRAWLERS.iter().map(|a| (*a, "Allow: /")));
    expected.extend(ALLOWED_TRAINING_CRAWLERS.iter().map(|a| (*a, "Allow: /")));
    for (agent, directive) in &expected {
        let actual = groups.iter().find(|(a, _)| a == agent).map(|(_, d)| d);
        if actual.is_none_or(|d| d.len() != 1 || d[0] != *directive) {
            failures.push(format!(
                "robots.txt: {agent} must have exactly {}, found {}",
                repr_list([*directive]),
                actual.map_or_else(|| "None".to_owned(), repr_list)
            ));
        }
    }
    let mut unexpected: Vec<&str> = groups
        .iter()
        .map(|(a, _)| a.as_str())
        .filter(|a| !expected.iter().any(|(e, _)| e == a))
        .collect();
    unexpected.sort();
    if !unexpected.is_empty() {
        failures.push(format!(
            "robots.txt: unclassified crawler groups are not allowed: {}",
            unexpected.join(", ")
        ));
    }
    failures
}

/// A robots.txt name, as RFC 9309 matches it: no version suffix, any case.
fn crawler_key(agent: &str) -> String {
    agent.split('/').next().unwrap_or(agent).to_lowercase()
}

/// Give every agent on the pinned ai.robots.txt list one reviewed treatment.
pub fn check_crawler_classes(root: &Path) -> Result<Vec<String>, String> {
    let raw = std::fs::read(root.join(AI_ROBOTS_LIST_REL)).map_err(|e| e.to_string())?;
    let digest = crate::sha256(&raw);
    if digest != AI_ROBOTS_LIST_SHA256 {
        return Ok(vec![format!(
            "{AI_ROBOTS_LIST_REL}: SHA-256 is {digest}, not the pinned value; \
             update it as scripts/ai-robots/README.md describes"
        )]);
    }
    let list: BTreeMap<String, serde_json::Value> =
        serde_json::from_slice(&raw).map_err(|e| format!("{AI_ROBOTS_LIST_REL}: {e}"))?;
    let classes: BTreeMap<String, Vec<String>> =
        serde_json::from_str(&crate::read(&root.join(AI_ROBOTS_CLASSES_REL))?)
            .map_err(|e| format!("{AI_ROBOTS_CLASSES_REL}: {e}"))?;
    let listed: BTreeSet<String> = list.keys().map(|a| crawler_key(a)).collect();
    let named: BTreeSet<String> = RETRIEVAL_CRAWLERS
        .iter()
        .chain(&ALLOWED_TRAINING_CRAWLERS)
        .map(|a| crawler_key(a))
        .collect();
    let mut failures = Vec::new();
    let class_names: Vec<&str> = classes.keys().map(String::as_str).collect();
    if class_names != AI_ROBOTS_CLASSES {
        failures.push(format!(
            "{AI_ROBOTS_CLASSES_REL}: classes are {class_names:?}, not {AI_ROBOTS_CLASSES:?}"
        ));
    }
    failures.extend(classification_failures(&classes, &named, &listed));
    Ok(failures)
}

/// Every listed agent is named or classified once, and every classified agent is listed.
fn classification_failures(
    classes: &BTreeMap<String, Vec<String>>,
    named: &BTreeSet<String>,
    listed: &BTreeSet<String>,
) -> Vec<String> {
    let mut failures = Vec::new();
    let mut classified = named.clone();
    for (class, agents) in classes {
        for agent in agents {
            let key = crawler_key(agent);
            if !classified.insert(key.clone()) {
                failures.push(format!(
                    "{AI_ROBOTS_CLASSES_REL}: {agent} is classified twice"
                ));
            }
            if !listed.contains(&key) {
                failures.push(format!(
                    "{AI_ROBOTS_CLASSES_REL}: {class} agent {agent} is not on the pinned list"
                ));
            }
        }
    }
    for key in listed.difference(&classified) {
        failures.push(format!(
            "{AI_ROBOTS_LIST_REL}: {key} is not classified; name it in robots.txt or add it \
             to {AI_ROBOTS_CLASSES_REL}"
        ));
    }
    failures
}

/// Require each collection hub's visible register and ItemList to agree.
pub fn check_collection_hubs(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    for hub in &COLLECTION_HUBS {
        let rel = hub.rel;
        let path = site_path(root, rel);
        if !path.is_file() {
            failures.push(format!("{rel}: missing collection hub"));
            continue;
        }
        let html = crate::read(&path)?;
        let tree = core::parse_structure(&html);
        let h1s = rendered(&tree, Some("h1"));
        if h1s.len() != 1 || tree.text(h1s[0]) != hub.h1 {
            failures.push(format!(
                "{rel}: collection H1 must be {}",
                py::repr_str(hub.h1)
            ));
        }
        let registers = rendered_with_class(&tree, Tree::ROOT, None, "collection-register");
        if registers.len() != 1 {
            failures.push(format!(
                "{rel}: expected one collection register, found {}",
                registers.len()
            ));
        } else {
            let mut actual: Vec<(Option<&str>, String)> = Vec::new();
            for row in rendered_with_class(&tree, registers[0], None, "collection-entry") {
                let titles = rendered_with_class(&tree, row, Some("a"), "collection-entry__title");
                if titles.len() == 1 {
                    actual.push((tree.attr(titles[0], "href"), tree.text(titles[0])));
                }
            }
            let same = actual.len() == hub.entries.len()
                && actual
                    .iter()
                    .zip(hub.entries)
                    .all(|((h, t), (eh, et))| *h == Some(*eh) && t == et);
            if !same {
                failures.push(format!(
                    "{rel}: collection entries are {}, expected {}",
                    repr_list(actual),
                    repr_list(hub.entries.iter().copied())
                ));
            }
        }
        let mut parse_failures = Vec::new();
        let blocks = core::json_ld_blocks(&html, rel, &mut parse_failures);
        let nodes: Vec<&Json> = blocks.iter().flat_map(core::nodes).collect();
        failures.extend(parse_failures);
        let webpages: Vec<&&Json> = nodes
            .iter()
            .filter(|n| core::has_type(n, "WebPage"))
            .collect();
        let item_lists: Vec<&&Json> = nodes
            .iter()
            .filter(|n| core::has_type(n, "ItemList"))
            .collect();
        if webpages.len() != 1 {
            failures.push(format!("{rel}: expected exactly one WebPage in JSON-LD"));
        } else {
            for field in ["author", "publisher"] {
                if !eq(webpages[0].get(field), &person_ref()) {
                    failures.push(format!(
                        "{rel}: WebPage {field} must reference the canonical Person"
                    ));
                }
            }
        }
        if item_lists.len() != 1 {
            failures.push(format!("{rel}: expected exactly one ItemList in JSON-LD"));
            continue;
        }
        let expected_structured = Json::Array(
            hub.entries
                .iter()
                .enumerate()
                .map(|(i, (href, name))| {
                    obj(vec![
                        ("@type", s("ListItem")),
                        ("position", int(i + 1)),
                        ("name", s(name)),
                        ("url", s(&format!("{SITE}{href}"))),
                    ])
                })
                .collect(),
        );
        if !eq(item_lists[0].get("numberOfItems"), &int(hub.entries.len())) {
            failures.push(format!(
                "{rel}: ItemList count does not match visible entries"
            ));
        }
        if !eq(item_lists[0].get("itemListElement"), &expected_structured) {
            failures.push(format!(
                "{rel}: ItemList entries do not match the visible register"
            ));
        }
    }
    Ok(failures)
}

/// Exact identity URL policy violations found in public text.
pub fn forbidden_identity_url_labels(text: &str) -> Result<Vec<&'static str>, String> {
    if !text.contains("https://") {
        return Ok(Vec::new());
    }
    static URL_RE: LazyLock<std::sync::Arc<pyre::Re>> =
        LazyLock::new(|| re(r#"https://[^\s"'<>]+"#, 0));
    let mut labels: Vec<&'static str> = Vec::new();
    for m in URL_RE.findall(text) {
        let candidate = m.trim_end_matches(|c| "),.;:`]}".contains(c));
        let parts = pyurl::urlsplit(candidate)?;
        let host = pyurl::hostname(&parts.netloc)
            .unwrap_or_default()
            .to_lowercase();
        if host == "ryanduguid.github.io" && !labels.contains(&"retired github.io canonical URL") {
            labels.push("retired github.io canonical URL");
        }
        if (host == "linkedin.com" || host == "www.linkedin.com")
            && parts.path.trim_end_matches('/') == "/in/ryanduguid"
            && !labels.contains(&"unhyphenated US namesake URL")
        {
            labels.push("unhyphenated US namesake URL");
        }
    }
    labels.sort();
    Ok(labels)
}

/// Require the configured OLED register cards and their provenance.
pub fn check_social_cards(root: &Path) -> Result<Vec<String>, String> {
    check_social_cards_for(root, HOMEPAGE_HEADING)
}

/// check_social_cards against a given homepage headline (the tests patch HOMEPAGE_HEADING).
pub fn check_social_cards_for(root: &Path, homepage_heading: &str) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    if social_card("site", "alt") != format!("OLED register card: {homepage_heading}") {
        failures.push("site social card must match the homepage headline".into());
    }
    let template_path = root.join("assets").join("social-card-template.svg");
    if !template_path.is_file() {
        failures.push("assets/social-card-template.svg: missing editable card template".into());
    } else {
        let template_text = crate::read(&template_path)?;
        match roxmltree::Document::parse(&template_text) {
            Err(_) => failures.push(
                "assets/social-card-template.svg: editable card template is invalid SVG".into(),
            ),
            Ok(document) => {
                let svg = document.root_element();
                let (width, height) = SOCIAL_CARD_DIMENSIONS;
                if svg.tag_name().name() != "svg"
                    || svg.attribute("width") != Some(width.to_string().as_str())
                    || svg.attribute("height") != Some(height.to_string().as_str())
                    || svg.attribute("viewBox") != Some(format!("0 0 {width} {height}").as_str())
                {
                    failures.push(
                        "assets/social-card-template.svg: template dimensions changed".into(),
                    );
                }
                let elements: Vec<roxmltree::Node<'_, '_>> =
                    svg.descendants().filter(|n| n.is_element()).collect();
                let mut fills: Vec<String> = elements
                    .iter()
                    .filter_map(|e| e.attribute("fill"))
                    .map(py::casefold)
                    .collect();
                fills.sort();
                fills.dedup();
                let mut colours: Vec<String> = SOCIAL_CARD_COLOURS
                    .iter()
                    .map(|c| (*c).to_owned())
                    .collect();
                colours.sort();
                if fills != colours {
                    failures.push(
                        "assets/social-card-template.svg: OLED palette is incomplete or changed"
                            .into(),
                    );
                }
                if elements.iter().any(|e| e.tag_name().name() == "image") {
                    failures.push(
                        "assets/social-card-template.svg: template must not contain portrait imagery".into(),
                    );
                }
            }
        }
        let mut missing: Vec<&str> = SOCIAL_CARD_TEMPLATE_PLACEHOLDERS
            .iter()
            .copied()
            .filter(|p| !template_text.contains(p))
            .collect();
        missing.sort();
        if !missing.is_empty() {
            failures.push(format!(
                "assets/social-card-template.svg: missing renderer placeholders {}",
                repr_list(missing)
            ));
        }
    }

    let data_path = root.join("_data").join("social_cards.json");
    let mut configured = serde_json::Value::Null;
    if !data_path.is_file() {
        failures.push("_data/social_cards.json: missing social-card data".into());
    } else {
        let bytes = std::fs::read(&data_path)
            .map_err(|e| py::oserror_str(&e, &data_path.to_string_lossy(), py::OsStyle::Errno))?;
        match serde_json::from_slice(&bytes) {
            Ok(value) => configured = value,
            Err(_) => {
                failures.push("_data/social_cards.json: social-card data is invalid JSON".into())
            }
        }
    }
    if configured != *SOCIAL_CARDS {
        failures.push(
            "_data/social_cards.json: social-card data differs from the copy site-tools was built with"
                .into(),
        );
    }

    let readme_path = root.join("README.md");
    let readme = if readme_path.is_file() {
        crate::read(&readme_path)?
    } else {
        String::new()
    };
    let readme_lines = py::splitlines(&readme);
    for output in social_card_outputs() {
        let asset_rel = format!("assets/{output}");
        let card_path = root.join("assets").join(output);
        let mut bytes: Option<Vec<u8>> = None;
        if !card_path.is_file() {
            failures.push(format!("{asset_rel}: missing social card"));
        } else {
            let data = std::fs::read(&card_path).map_err(|e| {
                py::oserror_str(&e, &card_path.to_string_lossy(), py::OsStyle::Errno)
            })?;
            if data.len() < 24 || !data.starts_with(b"\x89PNG\r\n\x1a\n") {
                failures.push(format!("{asset_rel}: social card is not PNG"));
            } else {
                let width = u32::from_be_bytes([data[16], data[17], data[18], data[19]]);
                let height = u32::from_be_bytes([data[20], data[21], data[22], data[23]]);
                if (width, height) != SOCIAL_CARD_DIMENSIONS {
                    failures.push(format!("{asset_rel}: social card dimensions changed"));
                }
            }
            if data.len() >= SOCIAL_CARD_MAX_BYTES {
                failures.push(format!(
                    "{asset_rel}: social card must be under 50,000 bytes"
                ));
            }
            bytes = Some(data);
        }
        let marker = format!("`{asset_rel}`");
        let Some(row) = readme_lines.iter().find(|l| l.contains(&marker)) else {
            failures.push(format!("README.md: missing provenance for {asset_rel}"));
            continue;
        };
        if let Some(data) = bytes
            && !row.contains(&crate::sha256(&data))
        {
            failures.push(format!("README.md: stale checksum for {asset_rel}"));
        }
    }
    let shared = readme_lines
        .iter()
        .find(|l| l.starts_with("Every card below shares one provenance record."))
        .copied()
        .unwrap_or("");
    for required in [
        "assets/social-card-template.svg",
        "_data/social_cards.json",
        "Ryan Duguid Public Attribution Licence 1.0",
        "Playwright 1.65.1",
        "Chromium",
        "device scale 1",
        "Refresh when",
    ] {
        if !shared.contains(required) {
            failures.push(format!(
                "README.md: social-card provenance omits {required}"
            ));
        }
    }
    Ok(failures)
}

/// Reject the retired site host and the US namesake's LinkedIn URL.
pub fn check_canonical_identity_urls(
    paths: &[PathBuf],
    root: &Path,
) -> Result<Vec<String>, String> {
    check_canonical_identity_urls_with_pages(paths, root, None)
}

/// Same as `check_canonical_identity_urls`, reusing HTML-page findings when pre-collected.
pub fn check_canonical_identity_urls_with_pages(
    paths: &[PathBuf],
    root: &Path,
    page_failures: Option<&[String]>,
) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let mut checked: Vec<PathBuf> = if let Some(cached) = page_failures {
        failures.extend(cached.iter().cloned());
        Vec::new()
    } else {
        paths.to_vec()
    };
    for name in ["README.md", "llms.txt", "robots.txt", "sitemap.xml"] {
        checked.push(root.join(name));
    }
    for path in checked {
        if !path.is_file() {
            continue;
        }
        let rel = core::rel(&path, root);
        let text = crate::read(&path)?;
        for label in forbidden_identity_url_labels(&text)? {
            failures.push(format!("{rel}: contains the {label}"));
        }
    }
    Ok(failures)
}

/// Keep the five starting routes identical for readers and for engines.
pub fn check_task_routes(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let expected: Vec<(&str, &str)> = TASK_ROUTE_ENTRIES.to_vec();
    let tools_html = read_if_file(&site_path(root, TASK_ROUTES_REL))?;
    let tree = core::parse_structure(&tools_html);
    let navs = rendered_with_class(&tree, Tree::ROOT, Some("nav"), "task-routes");
    if navs.len() != 1 {
        failures.push(format!(
            "{TASK_ROUTES_REL}: expected one .task-routes nav, found {}",
            navs.len()
        ));
    } else {
        let actual: Vec<(String, Option<&str>)> = tree
            .descendants(navs[0], Some("a"), true)
            .into_iter()
            .map(|a| {
                let labels = tree.descendants(a, Some("strong"), true);
                (
                    labels.first().map_or_else(String::new, |l| tree.text(*l)),
                    tree.attr(a, "href"),
                )
            })
            .collect();
        let same = actual.len() == expected.len()
            && actual
                .iter()
                .zip(&expected)
                .all(|((l, h), (el, eh))| l == el && *h == Some(*eh));
        if !same {
            failures.push(format!(
                "{TASK_ROUTES_REL}: task routes are {}, expected {}",
                repr_list(actual),
                repr_list(expected.iter().copied())
            ));
        }
    }
    let llms = read_if_file(&root.join("llms.txt"))?;
    let route_section = core::markdown_section(&llms, LLMS_ROUTE_SECTION);
    for (label, primary) in &expected {
        let entry = format!("- [{label}]({SITE}{primary}):");
        if route_section.matches(&entry).count() != 1 {
            failures.push(format!(
                "llms.txt: ## {LLMS_ROUTE_SECTION} must route {} to {SITE}{primary} exactly once",
                py::repr_str(label)
            ));
        }
    }
    let home = read_if_file(&root.join("index.html"))?;
    let mut parse_failures = Vec::new();
    let mut listed: Vec<(Option<Json>, Option<Json>)> = Vec::new();
    for block in core::json_ld_blocks(&home, "index.html", &mut parse_failures) {
        for node in core::nodes(&block) {
            if !eq(node.get("@id"), &s(&format!("{SITE}/#home-preview"))) {
                continue;
            }
            // `for item in node.get("itemListElement", [])` over whatever JSON is there.
            let items: Vec<&Json> = match node.get("itemListElement") {
                None => vec![],
                Some(Json::Array(items)) => items.iter().collect(),
                Some(Json::Object(_) | Json::Str(_)) => vec![],
                Some(other) => {
                    return Err(format!(
                        "TypeError: '{}' object is not iterable",
                        match other {
                            Json::Null => "NoneType",
                            Json::Bool(_) => "bool",
                            Json::Int(_) => "int",
                            _ => "float",
                        }
                    ));
                }
            };
            for item in items {
                if matches!(item, Json::Object(_)) {
                    listed.push((item.get("name").cloned(), item.get("url").cloned()));
                }
            }
        }
    }
    failures.extend(parse_failures);
    let home_expected: Vec<(String, String)> = TASK_ROUTE_ENTRIES
        .iter()
        .map(|(l, p)| ((*l).to_owned(), format!("{SITE}{p}")))
        .collect();
    let same = listed.len() == home_expected.len()
        && listed
            .iter()
            .zip(&home_expected)
            .all(|((n, u), (en, eu))| eq(n.as_ref(), &s(en)) && eq(u.as_ref(), &s(eu)));
    if !same {
        let shown = Val::List(
            listed
                .into_iter()
                .map(|(n, u)| {
                    Val::Tuple(vec![
                        n.map_or(Val::None, Val::Json),
                        u.map_or(Val::None, Val::Json),
                    ])
                })
                .collect(),
        );
        failures.push(format!(
            "index.html: starting-route ItemList is {}",
            shown.repr()
        ));
    }
    Ok(failures)
}

/// Reject absolutes about what a delivery provider reports or transmits.
pub fn check_privacy_delivery_claims(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    for rel in [PRIVACY_REL, "index.html", "llms.txt"] {
        let path = site_path(root, rel);
        if !path.is_file() {
            continue;
        }
        let text = crate::read(&path)?;
        for phrase in PRIVACY_FORBIDDEN_ABSOLUTES {
            if text.contains(phrase) {
                failures.push(format!(
                    "{rel}: unsupported delivery claim {}",
                    py::repr_str(phrase)
                ));
            }
        }
    }
    Ok(failures)
}

pub const CALCULATOR_HUB_REL: &str = "tools/business-calculators/index.html";

/// The page header's Last checked date, `None` when it shows Last reviewed instead, and
/// its WebPage `dateModified`. A header with neither, both, more than one or an invalid
/// date fails, as does a page without exactly one valid `dateModified`.
fn page_dates(html: &str, rel: &str, failures: &mut Vec<String>) -> (Option<Date>, Option<Date>) {
    let checked = header_checked_date(html, rel, failures);
    let modified = webpage_date_modified(html, rel, failures);
    (checked, modified)
}

fn iso_date(text: &str, what: &str, rel: &str, failures: &mut Vec<String>) -> Option<Date> {
    let date = crate::iso_day(text);
    if date.is_none() {
        failures.push(format!("{rel}: invalid {what} {text:?}"));
    }
    date
}

fn header_checked_date(html: &str, rel: &str, failures: &mut Vec<String>) -> Option<Date> {
    // An ordinary string, not a raw one: Lizard misreads the quotes in the raw form and
    // counts every following function as part of this one.
    static CHECKED: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(
            "class=\"page-meta\">(?:[^<]*|Published <time datetime=\"[^\"]+\">[^<]+</time>\\. )Last checked <time datetime=\"([^\"]*)\">([^<]*)</time>",
        )
        .unwrap()
    });
    static REVIEWED: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r#"class="page-meta">(?:[^<]*|Published <time datetime="[^"]+">[^<]+</time>\. )Last reviewed (?:<time datetime="[^"]+">)?\d"#).unwrap()
    });
    let checked: Vec<(String, String)> = CHECKED
        .captures_iter(html)
        .map(|c| (c[1].to_owned(), c[2].to_owned()))
        .collect();
    let headers = checked.len() + REVIEWED.find_iter(html).count();
    if headers != 1 {
        failures.push(format!(
            "{rel}: expected one Last checked or Last reviewed date in the page header, found {headers}"
        ));
    }
    checked.first().and_then(|(text, shown)| {
        let date = iso_date(text, "Last checked date", rel, failures)?;
        if crate::feed::parse_date(shown).ok() != Some(date) {
            failures.push(format!(
                "{rel}: Last checked shows {shown:?} but its datetime is {date}"
            ));
        }
        Some(date)
    })
}

fn webpage_date_modified(html: &str, rel: &str, failures: &mut Vec<String>) -> Option<Date> {
    let blocks = core::json_ld_blocks(html, rel, failures);
    let modified: Vec<String> = blocks
        .iter()
        .flat_map(core::nodes)
        .filter(|n| core::has_type(n, "WebPage"))
        .filter_map(|n| n.get("dateModified").map(Json::py_str))
        .collect();
    if modified.len() != 1 {
        failures.push(format!(
            "{rel}: expected one WebPage dateModified, found {}",
            modified.len()
        ));
    }
    modified
        .first()
        .and_then(|text| iso_date(text, "dateModified", rel, failures))
}

const COUNTED_TOTAL: &str =
    r"(\d+) (?:AU |browser |(?:browser |Australian )?tax and business )calculators";
const COUNTED_PAGES: &str = r"on the (\d+) business calculator pages";
const COUNTED_LLMS_BUSINESS: &str =
    r"/tools/business-calculators/\): (\d+) free browser calculators";

/// Sentences that state a calculator count: file, pattern with the number as group 1, and
/// whether it is the total of every calculator rather than the business pages.
const STATED_COUNTS: [(&str, &str, bool); 13] = [
    (
        "tools/index.html",
        r"(\d+) business planning calculators",
        false,
    ),
    (
        "tools/business-calculators/index.html",
        r"Search (\d+) calculators",
        false,
    ),
    (
        "tools/business-calculators/index.html",
        r"Showing all (\d+) calculators\.",
        false,
    ),
    (
        "tools/individual-tax/index.html",
        r#"href="/tools/business-calculators/">(\d+) business calculators"#,
        false,
    ),
    ("docs/agent-tooling.md", COUNTED_PAGES, false),
    ("llms.txt", COUNTED_PAGES, false),
    (".well-known/llms.txt", COUNTED_PAGES, false),
    ("llms.txt", COUNTED_LLMS_BUSINESS, false),
    (".well-known/llms.txt", COUNTED_LLMS_BUSINESS, false),
    ("README.md", r"indexes (\d+) business calculators", false),
    ("about/index.html", COUNTED_TOTAL, true),
    ("llms.txt", COUNTED_TOTAL, true),
    (".well-known/llms.txt", COUNTED_TOTAL, true),
];

/// A business calculator shows Last checked only on the date of its newest stated source
/// read ('read <date>' in its one Sources applied list), shown as that date in its header
/// text and datetime, which is on or after its official comparison and on or before
/// its dateModified; a page that states a read must show that date. A calculator citing
/// no source shows Last reviewed. The hub lists every calculator page, shows the newest
/// Last checked date, and its dateModified is on or after every calculator's. The
/// homepage's business calculators link counts the calculator pages, and so does every
/// other sentence in `STATED_COUNTS`; those that state the total match the homepage
/// description's.
pub fn check_calculator_dates(root: &Path) -> Result<Vec<String>, String> {
    static LISTED: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r#"href="/tools/business-calculators/([a-z0-9-]+)/""#).unwrap()
    });
    static HOME_COUNT: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(
            r#"href="/tools/business-calculators/"><strong>(\d+)</strong> <span>Business calculators<"#,
        )
        .unwrap()
    });
    static ONE_OF: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r#"One of the <a href="[^"]*">(\d+) business calculators</a>"#).unwrap()
    });
    let mut failures = Vec::new();
    let hub_path = site_path(root, CALCULATOR_HUB_REL);
    if !hub_path.is_file() {
        return Ok(vec![format!(
            "{CALCULATOR_HUB_REL}: missing calculator hub"
        )]);
    }
    let hub = crate::read(&hub_path)?;
    let (hub_checked, hub_modified) = page_dates(&hub, CALCULATOR_HUB_REL, &mut failures);
    let mut listed: BTreeSet<String> = LISTED
        .captures_iter(&hub)
        .map(|c| c[1].to_owned())
        .collect();
    let pages = glob_children(root, "tools/business-calculators", "index.html");
    let count = pages.len().to_string();
    let home = read_if_file(&site_path(root, "index.html"))?;
    if HOME_COUNT
        .captures(&home)
        .is_none_or(|shown| shown[1] != count)
    {
        failures.push(format!(
            "index.html: the business calculators link must count {count} pages"
        ));
    }
    let total = regex::Regex::new(r"(\d+) free Australian tax and business calculators")
        .unwrap()
        .captures(HOMEPAGE_DESCRIPTION)
        .map_or_else(String::new, |shown| shown[1].to_owned());
    for (rel, pattern, is_total) in STATED_COUNTS {
        let (want, of) = if is_total {
            (&total, "the site's calculator total")
        } else {
            (&count, "the calculator pages")
        };
        let text = read_if_file(&site_path(root, rel))?;
        for shown in regex::Regex::new(pattern).unwrap().captures_iter(&text) {
            if shown[1] != *want {
                failures.push(format!(
                    "{rel}: states {} where {of} number {want}",
                    &shown[1]
                ));
            }
        }
    }
    let mut newest: Option<Date> = None;
    for path in pages {
        let rel = core::rel(&path, root);
        let slug = path
            .parent()
            .and_then(Path::file_name)
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        if !listed.remove(&slug) {
            failures.push(format!("{rel}: not listed on {CALCULATOR_HUB_REL}"));
        }
        let html = crate::read(&path)?;
        for shown in ONE_OF.captures_iter(&html) {
            if shown[1] != count {
                failures.push(format!(
                    "{rel}: states {} where the calculator pages number {count}",
                    &shown[1]
                ));
            }
        }
        let checked = check_calculator_page(&html, &rel, hub_modified, &mut failures);
        newest = newest.max(checked);
    }
    for slug in listed {
        failures.push(format!(
            "{CALCULATOR_HUB_REL}: lists /tools/business-calculators/{slug}/, which has no page"
        ));
    }
    match newest {
        None => failures.push(format!(
            "{CALCULATOR_HUB_REL}: no calculator shows a Last checked date"
        )),
        Some(newest) if hub_checked != Some(newest) => failures.push(format!(
            "{CALCULATOR_HUB_REL}: Last checked is not the newest calculator check, {newest}"
        )),
        Some(_) => {}
    }
    Ok(failures)
}

/// Checks one calculator page's dates and returns its Last checked date.
fn check_calculator_page(
    html: &str,
    rel: &str,
    hub_modified: Option<Date>,
    failures: &mut Vec<String>,
) -> Option<Date> {
    let (checked, modified) = page_dates(html, rel, failures);
    if let (Some(hub), Some(page)) = (hub_modified, modified)
        && hub < page
    {
        failures.push(format!(
            "{CALCULATOR_HUB_REL}: dateModified {hub} is older than {rel}'s {page}"
        ));
    }
    let newest_read = check_source_dates(html, rel, checked, failures);
    let checked = checked?;
    match newest_read {
        None => failures.push(format!(
            "{rel}: Last checked {checked} names no source read"
        )),
        Some(read) if read < checked => failures.push(format!(
            "{rel}: Last checked {checked} is newer than its newest source read, {read}"
        )),
        Some(_) => {}
    }
    if let Some(modified) = modified
        && modified < checked
    {
        failures.push(format!(
            "{rel}: dateModified {modified} is older than Last checked {checked}"
        ));
    }
    Some(checked)
}

/// Holds Last checked against each source read and official comparison the page states,
/// and returns its newest source read.
fn check_source_dates(
    html: &str,
    rel: &str,
    checked: Option<Date>,
    failures: &mut Vec<String>,
) -> Option<Date> {
    static DEPENDENCY: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"\b(read|Official comparison on) (\d{1,2} [A-Z][a-z]+ \d{4})").unwrap()
    });
    let tree = core::parse_structure(html);
    let text = tree.text(Tree::ROOT);
    // A source read counts only in the Sources applied list, nested lists included;
    // the official comparison sits in Boundary cases.
    let sources = sources_applied_text(&tree, rel, failures);
    let reads = DEPENDENCY
        .captures_iter(&sources)
        .filter(|found| &found[1] == "read");
    let comparisons = DEPENDENCY
        .captures_iter(&text)
        .filter(|found| &found[1] != "read");
    let mut newest_read: Option<Date> = None;
    for found in reads.chain(comparisons) {
        let Ok(date) = crate::feed::parse_date(&found[2]) else {
            failures.push(format!("{rel}: unreadable date in '{}'", &found[0]));
            continue;
        };
        if &found[1] == "read" {
            newest_read = newest_read.max(Some(date));
        }
        match checked {
            Some(checked) if date > checked => failures.push(format!(
                "{rel}: Last checked {checked} is older than '{}'",
                &found[0]
            )),
            None if &found[1] == "read" => failures.push(format!(
                "{rel}: states '{}' but shows no Last checked date",
                &found[0]
            )),
            _ => {}
        }
    }
    newest_read
}

fn sources_applied_text(tree: &Tree, rel: &str, failures: &mut Vec<String>) -> String {
    let lists: Vec<usize> = tree
        .descendants(Tree::ROOT, Some("ul"), true)
        .into_iter()
        .filter(|&list| tree.has_class(list, "sources"))
        .collect();
    if lists.len() != 1 {
        failures.push(format!(
            "{rel}: expected one Sources applied list, found {}",
            lists.len()
        ));
    }
    lists
        .iter()
        .map(|&list| tree.text(list))
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cached_helpers_match_direct_site_contract_checks() {
        assert!(
            forbidden_identity_url_labels("no links here")
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            forbidden_identity_url_labels(
                "https://ryanduguid.github.io/a https://www.linkedin.com/in/ryanduguid/"
            )
            .unwrap(),
            [
                "retired github.io canonical URL",
                "unhyphenated US namesake URL"
            ]
        );
        let person = obj(vec![("@type", s("Person")), ("@id", s(PERSON_ID))]);
        assert!(is_person_graph_node("about/index.html", &person));
        let software = obj(vec![("@type", s("SoftwareSourceCode"))]);
        assert!(is_person_graph_node("index.html", &software));
        assert!(!is_person_graph_node("about/index.html", &software));

        let parse_err = vec!["bad json-ld".to_owned()];
        let failures = authority_page_failures(
            "guide/index.html",
            "<p>claude mcp add aus-accounting -- uvx aus-accounting-mcp</p>",
            &[obj(vec![("@type", s("WebPage"))])],
            &parse_err,
        );
        assert_eq!(failures.len(), 2);
        assert_eq!(failures[0], "bad json-ld");
        assert!(failures[1].contains("supported install commands"));

        let retired = authority_page_failures(
            MCP_REL,
            "<p>claude mcp add aus-accounting -- uvx --from git+https://github.com/ryanduguid/aus-accounting-mcp aus-accounting-mcp</p>",
            &[],
            &[],
        );
        assert_eq!(
            retired,
            [format!("{MCP_REL}: retired GitHub-source install command")]
        );

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join("index.html"), "<html><body></body></html>").unwrap();
        std::fs::create_dir_all(root.join("about")).unwrap();
        std::fs::write(root.join("about/index.html"), "<html><body></body></html>").unwrap();
        let _ = check_authority_surface(root).unwrap();
        let _ = check_canonical_identity_urls(&[], root).unwrap();
    }
}
