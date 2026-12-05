// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! scripts/check_design.py: protect the site's factual surface and shipped design assets.
use crate::checked_file;
use crate::favicon_render::{self, RenderError};
use crate::html::unescape;
use crate::htmlparser::{self, Event};
use crate::py;
use crate::pyjson::{self, Dump, Json};
use crate::pyobj::type_name;
use crate::pyre::{self, I, M, S, re};
use crate::pytime;
use crate::seo_core as core;
use std::collections::{BTreeMap, HashMap};
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

const JSON_LD_PATTERN: &str = r#"<script type="application/ld\+json">(.*?)</script>"#;
const MAIN_PATTERN: &str = r"<main\b[^>]*>(.*?)</main>";
const ARTICLE_CRUMB_PATTERN: &str = concat!(
    r#"<(?P<tag>p|nav)\b(?=[^>]*\bclass="[^"]*\barticle-crumb\b[^"]*")[^>]*>"#,
    r".*?</(?P=tag)>"
);
const HEAD_PATTERN: &str = r"<head\b[^>]*>(.*?)</head>";
const FOOTER_PATTERN: &str = r"<footer\b[^>]*>(.*?)</footer>";
const MAIN_LINK_PATTERN: &str = r#"<a\b[^>]*\bhref\s*=\s*(["\'])(.*?)\1"#;
const FONT_URL_PATTERN: &str = r#"url\(["\']?(/assets/fonts/[^)"\']+\.woff2)"#;
const SOURCE_URL_PATTERN: &str = r#"url\(\s*["\']?([^)"\']+)"#;
const FONT_FACE_PATTERN: &str = r"@font-face\s*\{(.*?)\}";
pub const LAMBDA_MARKUP: &str = "<span class=\"function-symbol\">\u{3bb}</span>";
/// The symbol markup, which shows a sign in the native maths fonts, so the sign need not
/// be in the site fonts' ranges. The font check skips only the λ and the effective life
/// pages' signs in it.
const SYMBOL_OPEN: &str = "<span class=\"function-symbol\">";
const RAW_COLOUR_PATTERN: &str = r"#[0-9a-f]{3,8}\b";
pub const ACCOUNTING_LINK: &str =
    "<link rel=\"stylesheet\" href=\"/assets/accounting-pages.css?v=20261126a\" />";
pub const GOOGLE_FAVICON_LINKS: [&str; 2] = [
    "<link rel=\"icon\" type=\"image/png\" sizes=\"48x48\" href=\"/assets/favicon-48.png\" />",
    "<link rel=\"icon\" type=\"image/png\" sizes=\"96x96\" href=\"/assets/favicon-96.png\" />",
];
pub const LLMS_VISIBLE: &str = "<a href=\"/llms.txt\">Machine-readable index</a>";
pub const CSP_META: &str = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'\" />";
pub const FONT_FACES: [&str; 4] = [
    "Besley-SemiBold",
    "PublicSans-Regular",
    "SplineSansMono-Regular",
    "PublicSans-SemiBold",
];
const SCRIPT_OPEN_PATTERN: &str = r"<script\b([^>]*)>";
const JSON_LD_TYPE_PATTERN: &str = r#"\btype\s*=\s*["\']application/ld\+json["\']"#;
pub const SECURITY_TXT: &str = ".well-known/security.txt";
const SECURITY_TXT_CANONICAL: &str = "https://duguid.com.au/.well-known/security.txt";
const JEKYLL_CONFIG: &str = "_config.yml";
const MAX_PROOF_BYTES: usize = 80_000;
pub const PROOF_ASSET: &str = "assets/coal-lsl-calculator.webp";
pub const PROOF_MOBILE_ASSET: &str = "assets/coal-lsl-calculator-mobile.webp";
const HOMEPAGE_ANCHOR_IDS: [&str; 2] = ["adopt", "verify"];
const HOMEPAGE_REQUIRED_CLASSES: [&str; 2] = ["home-hero__actions", "home-tool-preview"];
const HERO_PREVIEW_ADJACENCY_PATTERN: &str = concat!(
    r#"<section\b(?=[^>]*class\s*=\s*["\'][^"\']*\bhome-hero\b"#,
    r#"[^"\']*["\'])[^>]*>.*?</section>\s*"#,
    r#"<section\b(?=[^>]*class\s*=\s*["\'][^"\']*\bhome-tool-preview\b"#,
    r#"[^"\']*["\'])"#
);
const HERO_ACTIONS_PATTERN: &str = concat!(
    r#"<nav\b(?=[^>]*class\s*=\s*["\'][^"\']*\bhome-hero__actions\b"#,
    r#"[^"\']*["\'])[^>]*>(.*?)</nav>"#
);
const ROOT_BLOCK_PATTERN: &str = r":root\s*\{(.*?)\}";
const LIGHT_BLOCK_PATTERN: &str = r#":root\[data-theme\s*=\s*["']light["']\]\s*\{(.*?)\}"#;
const LIGHT_HOME_BLOCK_PATTERN: &str =
    r#":root\[data-theme\s*=\s*["']light["']\]\s+\.page-home\s*\{(.*?)\}"#;
const PROPERTY_PATTERN: &str = r"(--[\w-]+)\s*:\s*([^;]+);";
const UNICODE_RANGE_PATTERN: &str = r"U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?";
const MAX_FONT_BYTES: u64 = 25_000;
const MAX_TOTAL_FONT_BYTES: u64 = 135_000;
const FAVICON_COLOURS: [&str; 3] = ["#000000", "#ffd32a", "#990024"];
const FAVICON_GEOMETRY_ATTRIBUTES: [&str; 6] = ["x", "y", "width", "height", "rx", "ry"];
const BANNED_CSS_PATTERNS: [&str; 9] = [
    "linear-gradient",
    "radial-gradient",
    "conic-gradient",
    "backdrop-filter",
    "box-shadow",
    // A pill radius; controls use --radius-control.
    "9999px",
    "#04001f",
    "#5c2d91",
    "#9f6fd8",
];
pub const BANNED_VISIBLE_PATTERNS: [(&str, &str); 79] = [
    ("delve", r"\bdelv(?:e|es|ed|ing)\b"),
    ("revolutionise", r"\brevolutioni[sz](?:e|es|ed|ing)\b"),
    ("seamless", r"\bseamless(?:ly)?\b"),
    ("cutting-edge", r"\bcutting-edge\b"),
    ("state-of-the-art", r"\bstate-of-the-art\b"),
    ("next-level", r"\bnext-level\b"),
    ("world-class", r"\bworld-class\b"),
    ("best-in-class", r"\bbest-in-class\b"),
    ("leverage", r"\bleverag(?:e|es|ed|ing)\b"),
    ("utilise", r"\butili[sz](?:e|es|ed|ing)\b"),
    ("unlock", r"\bunlock(?:s|ed|ing)?\b"),
    ("unleash", r"\bunleash(?:es|ed|ing)?\b"),
    ("harness the", r"\bharness(?:es|ed|ing)? the\b"),
    ("empower", r"\bempower(?:s|ed|ing|ment)?\b"),
    ("elevate", r"\belevat(?:e|es|ed|ing)\b"),
    ("streamline", r"\bstreamlin(?:e|es|ed|ing)\b"),
    ("supercharge", r"\bsupercharg(?:e|es|ed|ing)\b"),
    ("effortless", r"\beffortless(?:ly)?\b"),
    ("robust", r"\brobust(?:ly|ness)?\b"),
    ("AI-powered", r"\bai-(?:powered|driven)\b"),
    ("landscape", r"\blandscape\b"),
    ("tapestry", r"\btapestry\b"),
    ("testament", r"\btestament\b"),
    ("realm", r"\brealms?\b"),
    ("beacon", r"\bbeacon\b"),
    ("journey", r"\bjourneys?\b"),
    ("embark", r"\bembark(?:s|ed|ing)?\b"),
    ("navigate", r"\bnavigat(?:e|es|ed|ing)\b"),
    ("pivotal", r"\bpivotal\b"),
    ("crucial", r"\bcrucial(?:ly)?\b"),
    ("vital", r"\bvital(?:ly)?\b"),
    ("paramount", r"\bparamount\b"),
    ("game-changer", r"\bgame-chang(?:er|ers|ing)\b"),
    ("transformative", r"\btransformative\b"),
    ("innovative", r"\binnovative\b"),
    ("groundbreaking", r"\bgroundbreaking\b"),
    ("unprecedented", r"\bunprecedented\b"),
    ("remarkable", r"\bremarkabl[ey]\b"),
    ("compelling", r"\bcompelling\b"),
    ("invaluable", r"\binvaluable\b"),
    ("indispensable", r"\bindispensable\b"),
    ("holistic", r"\bholistic(?:ally)?\b"),
    ("synergy", r"\bsynerg(?:y|ies|istic)\b"),
    ("paradigm", r"\bparadigms?\b"),
    ("meticulous", r"\bmeticulous(?:ly)?\b"),
    ("intricate", r"\bintricate(?:ly)?\b"),
    ("nuanced", r"\bnuanced\b"),
    ("multifaceted", r"\bmultifaceted\b"),
    ("myriad", r"\bmyriad\b"),
    ("plethora", r"\bplethora\b"),
    ("bustling", r"\bbustling\b"),
    ("vibrant", r"\bvibrant\b"),
    ("unwavering", r"\bunwavering\b"),
    ("ever-evolving", r"\bever-evolving\b"),
    ("curated", r"\bcurat(?:e|es|ed|ing)\b"),
    ("bespoke", r"\bbespoke\b"),
    ("actionable", r"\bactionable\b"),
    ("insights", r"\binsights?\b"),
    ("foster", r"\bfoster(?:s|ed|ing)?\b"),
    ("facilitate", r"\bfacilitat(?:e|es|ed|ing)\b"),
    ("underscore", r"\bunderscor(?:e|es|ed|ing)\b"),
    ("showcase", r"\bshowcas(?:e|es|ed|ing)\b"),
    ("spearhead", r"\bspearhead(?:s|ed|ing)?\b"),
    ("bolster", r"\bbolster(?:s|ed|ing)?\b"),
    ("garner", r"\bgarner(?:s|ed|ing)?\b"),
    ("unpack", r"\bunpack(?:s|ed|ing)?\b"),
    ("dive into", r"\bdiv(?:e|es|ed|ing) into\b"),
    ("deep dive", r"\bdeep dives?\b"),
    ("moreover", r"\bmoreover\b"),
    ("furthermore", r"\bfurthermore\b"),
    ("additionally", r"\badditionally\b"),
    ("ultimately", r"\bultimately\b"),
    ("notably", r"\bnotably\b"),
    ("essentially", r"\bessentially\b"),
    ("arguably", r"\barguably\b"),
    ("in today's", "\\bin today['\u{2019}]s\\b"),
    (
        "it's worth noting",
        "\\bit(?:['\u{2019}]s| is) worth noting\\b",
    ),
    ("at its core", r"\bat its core\b"),
    ("Get started", r"\bget started\b"),
];
const COPY_TEXT_FILES: [&str; 1] = ["llms.txt"];
/// 'synthetic' or 'fabricated' as a word of prose. Slugs, identifiers and a
/// quoted mention of the old word ('fabricated') keep their spelling.
const INVENTED_DATA_PATTERN: &str =
    r"(?<![\w#/'‘-])(synthetic|fabricat(?:e|es|ed|ing|ion))(?![\w'’-])";
const DESCRIPTION_META_PATTERN: &str = concat!(
    r#"<meta\b(?=[^>]*\b(?:name|property)\s*=\s*"(?:description|og:description|twitter:description)")"#,
    r#"[^>]*\bcontent\s*=\s*"([^"]*)""#
);
const IMAGE_DESCRIPTION_META_PATTERN: &str = concat!(
    r#"<meta\b(?=[^>]*\b(?:name|property)\s*=\s*"(?:og:image:alt|twitter:image:alt)")"#,
    r#"[^>]*\bcontent\s*=\s*"([^"]*)""#
);
const ACCESSIBLE_NAME_PATTERN: &str = r#"\b(?:aria-label|alt)\s*=\s*"([^"]*)""#;
const META_CONTENT_PATTERN: &str = r#"<meta\b[^>]*\bcontent\s*=\s*"([^"]*)""#;
const OPENING_REVIEW_DATE_CONTEXTS: [(&str, &str); 3] = [
    ("index.html", "home-hero__copy"),
    ("tools/index.html", "article-header"),
    ("evidence/index.html", "article-header"),
];
const OPENING_REVIEW_DATE_PATTERN: &str = r"^Last reviewed (?P<date>\d{1,2} [A-Z][a-z]+ \d{4})\.$";
const EMOJI_PATTERN: &str = r"[\u2600-\u26ff\u2700-\u27bf\U0001f300-\U0001faff]";

pub fn calculator_csp_meta() -> String {
    CSP_META.replace("form-action 'self'", "form-action 'none'")
}

pub fn font_preload(face: &str) -> String {
    format!(
        "<link rel=\"preload\" href=\"/assets/fonts/{face}.woff2\" as=\"font\" type=\"font/woff2\" crossorigin />"
    )
}

fn site_path(root: &Path, rel: &str) -> PathBuf {
    root.join(rel)
}

fn read_bytes(path: &Path) -> Result<Vec<u8>, String> {
    std::fs::read(path)
        .map_err(|e| py::oserror_str(&e, &path.to_string_lossy(), py::OsStyle::Errno))
}

/// Hash UTF-8 text after normalising only platform line endings.
fn normalised_text_digest(path: &Path) -> Result<String, String> {
    let text = py::decode_utf8(&read_bytes(path)?).map_err(|e| e.to_string())?;
    Ok(crate::sha256(
        text.replace("\r\n", "\n").replace('\r', "\n"),
    ))
}

/// `PurePath(name).suffix`: from the last dot, unless the dot starts or ends the name.
fn suffix(name: &str) -> &str {
    match name.rfind('.') {
        Some(i) if i > 0 && i < name.len() - 1 => &name[i..],
        _ => "",
    }
}

/// Keep text assets portable while hashing binary font files byte for byte.
fn protected_asset_digest(path: &Path) -> Result<String, String> {
    let name = path
        .file_name()
        .map_or(String::new(), |n| n.to_string_lossy().into_owned());
    if suffix(&name).to_lowercase() == ".txt" {
        normalised_text_digest(path)
    } else {
        Ok(crate::sha256(read_bytes(path)?))
    }
}

fn semantic_json_digest(value: &Json) -> String {
    crate::sha256(pyjson::dumps(
        value,
        Dump {
            ensure_ascii: false,
            sort_keys: true,
            separators: Some((",", ":")),
            ..Default::default()
        },
    ))
}

fn posix(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn json_ld_digests(path: &Path) -> Result<(Vec<String>, Vec<String>), String> {
    Ok(json_ld_in_html(path, &crate::read(path)?))
}

fn json_ld_in_html(path: &Path, html: &str) -> (Vec<String>, Vec<String>) {
    let mut failures = Vec::new();
    let mut digests = Vec::new();
    for (index, raw) in re(JSON_LD_PATTERN, S).findall(html).iter().enumerate() {
        match pyjson::loads(raw) {
            Ok(value) => digests.push(semantic_json_digest(&value)),
            Err(error) => failures.push(format!(
                "invalid JSON-LD block {}: {}: {error}",
                index + 1,
                if cfg!(windows) {
                    posix(path)
                } else {
                    path.to_string_lossy().into_owned()
                }
            )),
        }
    }
    (digests, failures)
}

/// ScriptContentParser: raw-text script bodies from the standard HTML tokenizer.
fn script_contents(raw_html: &str) -> Vec<String> {
    let mut inside = false;
    let mut contents = Vec::new();
    for positioned in htmlparser::parse(raw_html, true) {
        match positioned.event {
            Event::StartTag(tag, _) if py::casefold(&tag) == "script" => inside = true,
            // handle_startendtag calls handle_starttag then handle_endtag.
            Event::StartEndTag(tag, _) | Event::EndTag(tag) if py::casefold(&tag) == "script" => {
                inside = false;
            }
            Event::Data(data) if inside => contents.push(data),
            _ => {}
        }
    }
    contents
}

fn active_markup(raw_html: &str) -> String {
    let without_comments = re(r"<!--.*?-->", S).sub(" ", raw_html);
    re(r"<(script|style|template)\b[^>]*>.*?</\1>", I | S).sub(" ", &without_comments)
}

fn element_tag(node: roxmltree::Node<'_, '_>) -> String {
    favicon_render::tag(node)
}

pub fn check_favicon(root: &Path) -> Result<Vec<String>, String> {
    let path = root.join("assets").join("favicon.svg");
    if !path.is_file() {
        return Ok(vec!["favicon missing: assets/favicon.svg".into()]);
    }
    let text = crate::read(&path)?;
    // shortcut: roxmltree stands in for expat, so the message after the colon differs.
    // Match expat's text if a check depends on the message.
    let document = match roxmltree::Document::parse(&text) {
        Ok(document) => document,
        Err(error) => return Ok(vec![format!("favicon is not valid SVG: {error}")]),
    };
    let svg = document.root_element();
    if favicon_render::local(&element_tag(svg)) != "svg"
        || svg.attribute("viewBox") != Some("0 0 64 64")
    {
        return Ok(vec!["favicon viewBox must be 0 0 64 64".into()]);
    }
    let elements: Vec<_> = svg
        .descendants()
        .filter(roxmltree::Node::is_element)
        .collect();
    if elements
        .iter()
        .any(|e| favicon_render::local(&element_tag(*e)) == "text")
    {
        return Ok(vec!["favicon must use geometric shapes, not text".into()]);
    }
    for element in elements {
        if let Some(fill) = element.attribute("fill") {
            let folded = py::casefold(fill);
            if !FAVICON_COLOURS.contains(&folded.as_str()) {
                return Ok(vec![format!(
                    "favicon colour outside OLED palette: {folded}"
                )]);
            }
        }
        for attribute in FAVICON_GEOMETRY_ATTRIBUTES {
            if let Some(value) = element.attribute(attribute)
                && !pyre::fullmatch(r"-?\d+", 0, py::strip(value))
            {
                return Ok(vec![format!(
                    "favicon geometry must use whole pixels: {attribute}={value}"
                )]);
            }
        }
    }
    Ok(vec![])
}

/// Keep every shipped raster identical to a fresh render of the seal.
pub fn check_favicon_assets(root: &Path) -> Result<Vec<String>, String> {
    let mut rasters = match favicon_render::rasters(root) {
        Ok(rasters) => rasters,
        Err(RenderError::Favicon(error)) => {
            return Ok(vec![format!("favicon render failed: {error}")]);
        }
        Err(RenderError::Raised(error)) => return Err(error),
    };
    rasters.sort_by(|a, b| a.0.cmp(&b.0));
    let mut failures = Vec::new();
    for (rel, expected) in rasters {
        let path = rel
            .split('/')
            .fold(root.to_path_buf(), |p, part| p.join(part));
        if !path.is_file() {
            failures.push(format!("favicon raster missing: {rel}"));
            continue;
        }
        let actual = read_bytes(&path)?;
        let matches = if rel.ends_with(".png") {
            match (
                favicon_render::png_content(&actual),
                favicon_render::png_content(&expected),
            ) {
                (Ok(a), Ok(b)) => a == b,
                _ => false,
            }
        } else {
            actual == expected
        };
        if !matches {
            failures.push(format!(
                "favicon raster out of date: {rel} (run site-tools favicon_render)"
            ));
        }
    }
    Ok(failures)
}

fn main_region(html: &str) -> Option<String> {
    let matches = re(MAIN_PATTERN, S | I).findall(html);
    if matches.len() != 1 {
        return None;
    }
    Some(re(ARTICLE_CRUMB_PATTERN, S | I).sub("", &matches[0]))
}

pub fn main_visible_digest(path: &Path) -> Result<Option<String>, String> {
    Ok(main_region(&crate::read(path)?).map(|main| crate::sha256(core::raw_text(&main))))
}

pub fn main_link_targets(path: &Path) -> Result<Option<Vec<String>>, String> {
    Ok(main_region(&crate::read(path)?).map(|main| links_in_main(&main)))
}

fn links_in_main(main: &str) -> Vec<String> {
    re(MAIN_LINK_PATTERN, S | I)
        .findall_groups(main)
        .iter()
        .map(|groups| unescape(&groups[1]))
        .collect()
}

fn css_block_properties(block: &str) -> Vec<(String, String)> {
    let mut properties: Vec<(String, String)> = Vec::new();
    for groups in re(PROPERTY_PATTERN, 0).findall_groups(block) {
        let name = groups[0].to_lowercase();
        let value = py::strip(&groups[1]).to_lowercase();
        match properties.iter_mut().find(|(n, _)| *n == name) {
            Some(slot) => slot.1 = value,
            None => properties.push((name, value)),
        }
    }
    properties
}

fn token_get<'a>(properties: &'a [(String, String)], name: &str) -> Option<&'a str> {
    properties
        .iter()
        .find(|(n, _)| n == name)
        .map(|(_, v)| v.as_str())
}

fn relative_luminance(colour: &str) -> f64 {
    let value = colour.strip_prefix('#').unwrap_or(colour);
    let channels: Vec<f64> = [0, 2, 4]
        .iter()
        .map(|i| f64::from(u8::from_str_radix(&value[*i..*i + 2], 16).unwrap_or(0)) / 255.0)
        .collect();
    let linear: Vec<f64> = channels
        .iter()
        .map(|c| {
            if *c <= 0.04045 {
                c / 12.92
            } else {
                ((c + 0.055) / 1.055).powf(2.4)
            }
        })
        .collect();
    0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

fn contrast_ratio(first: &str, second: &str) -> f64 {
    let (a, b) = (relative_luminance(first), relative_luminance(second));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

fn six_digit(value: &str) -> bool {
    pyre::fullmatch(r"#[0-9a-f]{6}", 0, value)
}

fn check_contrast_tokens(
    properties: &[(String, String)],
    canvas: &str,
    tokens: &[&str],
    min_ratio: f64,
    failures: &mut Vec<String>,
) {
    for token in tokens {
        match token_get(properties, token) {
            Some(value) if six_digit(value) => {
                if contrast_ratio(value, canvas) < min_ratio {
                    failures.push(format!(
                        "{token} contrast on canvas must be at least {min_ratio}:1"
                    ));
                }
            }
            _ => failures.push(format!("{token} must be a six-digit colour")),
        }
    }
}

const OLED_BRAND_ACCENTS: [(&str, &str); 4] = [
    ("--colour-stamp", "#990024"),
    ("--colour-stamp-strong", "#66023c"),
    // Link underlines and accent rules only: 4.55:1 on black, 4.61:1 on white.
    ("--colour-stroke", "#e7162f"),
    ("--colour-pass", "#0f4b32"),
];

const LIGHT_BRAND_ACCENTS: [(&str, &str); 4] = [
    ("--colour-stamp", "#0f4b32"),
    ("--colour-stamp-strong", "#000000"),
    ("--colour-stroke", "#0f4b32"),
    ("--colour-pass", "#0f4b32"),
];

fn check_brand_accents(
    properties: &[(String, String)],
    expected: &[(&str, &str)],
    failures: &mut Vec<String>,
) {
    for &(token, colour) in expected {
        if token_get(properties, token) != Some(colour) {
            failures.push(format!("{token} must be {colour}"));
        }
    }
}

fn check_on_stamp_contrast(properties: &[(String, String)], failures: &mut Vec<String>) {
    let Some(on_stamp) = token_get(properties, "--colour-on-stamp").filter(|v| six_digit(v)) else {
        failures.push("--colour-on-stamp must be a six-digit colour".into());
        return;
    };
    for token in ["--colour-stamp", "--colour-stamp-strong", "--colour-pass"] {
        if let Some(fill) = token_get(properties, token).filter(|v| six_digit(v))
            && contrast_ratio(on_stamp, fill) < 4.5
        {
            failures.push(format!(
                "--colour-on-stamp contrast on {token} must be at least 4.5:1"
            ));
        }
    }
}

pub fn check_oled_tokens(tokens_css: &str) -> Vec<String> {
    let mut failures = Vec::new();
    let root_block = re(ROOT_BLOCK_PATTERN, S | I)
        .search(tokens_css)
        .map_or(String::new(), |m| m[1].to_owned());
    let properties = css_block_properties(&root_block);
    if !re(r"\bcolor-scheme\s*:\s*dark\s*;", I).is_match(&root_block) {
        failures.push("native colour scheme must be dark only".into());
    }
    if tokens_css.to_lowercase().contains("prefers-color-scheme") {
        failures.push("OLED theme must not contain a prefers-color-scheme override".into());
    }
    if token_get(&properties, "--colour-canvas") != Some("#000000") {
        failures.push("OLED canvas must be #000000".into());
        return failures;
    }
    check_contrast_tokens(
        &properties,
        "#000000",
        &["--colour-ink", "--colour-ink-soft", "--colour-alert"],
        4.5,
        &mut failures,
    );
    check_brand_accents(&properties, &OLED_BRAND_ACCENTS, &mut failures);
    let ink = token_get(&properties, "--colour-ink");
    for token in ["--colour-stamp", "--colour-stamp-strong"] {
        if let (Some(stamp), Some(ink)) = (token_get(&properties, token), ink)
            && six_digit(stamp)
            && six_digit(ink)
            && contrast_ratio(ink, stamp) < 4.5
        {
            failures.push("ink contrast on filled accent must be at least 4.5:1".into());
        }
    }
    check_on_stamp_contrast(&properties, &mut failures);
    let display = token_get(&properties, "--text-display").unwrap_or("");
    let minimum = re(r"clamp\(\s*([0-9]+(?:\.[0-9]+)?)rem\s*,", 0)
        .match_at(display, 0)
        .and_then(|m| m[1].parse::<f64>().ok());
    if minimum.is_none_or(|m| m > 2.5) {
        failures.push("display type minimum must fit the 320px viewport".into());
    }
    failures
}

fn check_light_code_and_home(
    properties: &[(String, String)],
    tokens_css: &str,
    failures: &mut Vec<String>,
) {
    match token_get(properties, "--colour-code") {
        Some(code_bg) if six_digit(code_bg) => check_contrast_tokens(
            properties,
            code_bg,
            &["--colour-code-ink", "--colour-code-comment"],
            4.5,
            failures,
        ),
        _ => failures.push("--colour-code must be a six-digit colour".into()),
    }
    for groups in re(LIGHT_HOME_BLOCK_PATTERN, S | I).findall_groups(tokens_css) {
        let home_props = css_block_properties(&groups[0]);
        for token in ["--colour-ink-mid", "--colour-ink-soft"] {
            if token_get(&home_props, token).is_some() {
                check_contrast_tokens(&home_props, "#e5e4e2", &[token], 4.5, failures);
            }
        }
    }
}

/// Validate the opt-in `:root[data-theme="light"]` palette and contrast floors.
pub fn check_light_tokens(tokens_css: &str) -> Vec<String> {
    let mut failures = Vec::new();
    let Some(light_match) = re(LIGHT_BLOCK_PATTERN, S | I).search(tokens_css) else {
        return vec!["light theme tokens must exist".into()];
    };
    let light_block = &light_match[1];
    let properties = css_block_properties(light_block);
    if !re(r"\bcolor-scheme\s*:\s*light\s*;", I).is_match(light_block) {
        failures.push("light theme colour scheme must be light".into());
    }
    if token_get(&properties, "--colour-canvas") != Some("#e5e4e2") {
        failures.push("light canvas must be #e5e4e2".into());
        return failures;
    }
    if token_get(&properties, "--colour-paper") != Some("#e5e4e2") {
        failures.push("light paper must be #e5e4e2".into());
    }
    if token_get(&properties, "--colour-machine-canvas") != Some("#e5e4e2") {
        failures.push("light machine canvas must be #e5e4e2".into());
    }
    check_contrast_tokens(
        &properties,
        "#e5e4e2",
        &[
            "--colour-ink",
            "--colour-ink-mid",
            "--colour-ink-soft",
            "--colour-alert",
            "--colour-masthead",
            "--colour-machine-ink",
        ],
        4.5,
        &mut failures,
    );
    check_contrast_tokens(
        &properties,
        "#e5e4e2",
        &["--colour-rule-strong"],
        3.0,
        &mut failures,
    );
    check_brand_accents(&properties, &LIGHT_BRAND_ACCENTS, &mut failures);
    check_on_stamp_contrast(&properties, &mut failures);
    check_light_code_and_home(&properties, tokens_css, &mut failures);
    failures
}

fn unicode_ranges(font_face: &str) -> Vec<(u32, u32)> {
    let Some(declaration) = re(r"\bunicode-range\s*:\s*([^;]+);", I).search(font_face) else {
        return vec![];
    };
    re(UNICODE_RANGE_PATTERN, I)
        .findall_groups(&declaration[1])
        .iter()
        .map(|g| {
            let first = u32::from_str_radix(&g[0], 16).unwrap_or(0);
            let last = if g[1].is_empty() {
                first
            } else {
                u32::from_str_radix(&g[1], 16).unwrap_or(0)
            };
            (first, last)
        })
        .collect()
}

/// `sorted(directory.rglob("*<suffix>"))`, read as text.
fn rglob_text(directory: &Path, suffix: &str) -> Result<Vec<String>, String> {
    fn walk(directory: &Path, suffix: &str, found: &mut Vec<PathBuf>) {
        let Ok(entries) = std::fs::read_dir(directory) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if crate::glob_suffix(&name, suffix) {
                found.push(path.clone());
            }
            let linked = entry.file_type().is_ok_and(|t| t.is_symlink());
            if path.is_dir() && !linked {
                walk(&path, suffix, found);
            }
        }
    }
    let mut found = Vec::new();
    walk(directory, suffix, &mut found);
    crate::sort_paths(&mut found);
    found.iter().map(|p| crate::read(p)).collect()
}

pub fn check_font_delivery(root: &Path, tokens_css: &str) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let faces = re(FONT_FACE_PATTERN, S | I).findall(tokens_css);
    let (mut rendered_text, uses_symbol_font) = pages_rendered_text(root)?;
    if uses_symbol_font {
        check_symbol_font(root, tokens_css, &mut failures)?;
    }
    rendered_text.extend(rglob_text(&root.join("assets"), ".mjs")?);
    let visible = rendered_text.join(" ");
    let mut required: Vec<u32> = visible
        .chars()
        .map(|c| c as u32)
        .filter(|c| *c > 31)
        .collect();
    required.sort_unstable();
    required.dedup();
    for (index, face) in faces.iter().enumerate() {
        let ranges = unicode_ranges(face);
        if ranges.is_empty() {
            failures.push(format!(
                "font face {} must declare unicode-range",
                index + 1
            ));
            continue;
        }
        if let Some(missing) = required
            .iter()
            .find(|cp| !ranges.iter().any(|(start, end)| start <= *cp && *cp <= end))
        {
            failures.push(format!(
                "font face {} does not cover visible U+{missing:04X}",
                index + 1
            ));
        }
    }
    check_font_sizes(root, tokens_css, &mut failures)?;
    Ok(failures)
}

/// The text each page renders in the site fonts, without its symbol markup, and whether
/// any page uses the symbol font.
fn pages_rendered_text(root: &Path) -> Result<(Vec<String>, bool), String> {
    let mut rendered_text = Vec::new();
    let mut uses_symbol_font = false;
    let markups: Vec<String> = std::iter::once('\u{3bb}')
        .chain(crate::effective_life_pages::SYMBOLS)
        .map(|sign| format!("{SYMBOL_OPEN}{sign}</span>"))
        .collect();
    for path in core::html_files(root) {
        let raw = crate::read(&path)?;
        let has_symbol = raw.contains(SYMBOL_OPEN);
        uses_symbol_font = uses_symbol_font || has_symbol;
        let shown: std::borrow::Cow<'_, str> = if has_symbol {
            std::borrow::Cow::Owned(
                markups
                    .iter()
                    .fold(raw.clone(), |text, markup| text.replace(markup, "")),
            )
        } else {
            std::borrow::Cow::Borrowed(&raw)
        };
        if crate::effective_life_pages::is_page(&core::rel(&path, root)) {
            // These pages quote the determination in their head and structured data too,
            // which no web font draws; only the body is rendered text.
            let body = shown
                .find("<body>")
                .map_or(shown.as_ref(), |at| &shown[at..]);
            rendered_text.push(core::raw_text(body));
        } else {
            rendered_text.push(core::raw_text(&shown));
            rendered_text.extend(script_contents(&raw));
        }
    }
    Ok((rendered_text, uses_symbol_font))
}

/// Require the symbol font's native maths stack and its use by the symbol markup.
fn check_symbol_font(
    root: &Path,
    tokens_css: &str,
    failures: &mut Vec<String>,
) -> Result<(), String> {
    if !re(
        r#"--font-symbol:\s*"Cambria Math",\s*"STIX Two Math",\s*"DejaVu Serif",\s*serif;"#,
        0,
    )
    .is_match(tokens_css)
    {
        failures.push("lambda fallback must retain the native maths font stack".into());
    }
    let site_css = crate::read(&root.join("assets").join("site.css"))?;
    if !re(
        r"\.function-symbol\s*\{\s*font-family:\s*var\(--font-symbol\);\s*\}",
        0,
    )
    .is_match(&site_css)
    {
        failures.push("lambda markup must use the symbol font".into());
    }
    Ok(())
}

/// Keep each declared font, and all of them together, within the delivery budgets.
fn check_font_sizes(
    root: &Path,
    tokens_css: &str,
    failures: &mut Vec<String>,
) -> Result<(), String> {
    let mut declared: Vec<String> = re(FONT_URL_PATTERN, 0)
        .findall(tokens_css)
        .iter()
        .map(|u| u.strip_prefix('/').unwrap_or(u).to_owned())
        .collect();
    declared.sort();
    declared.dedup();
    let mut total = 0;
    for rel in &declared {
        let path = site_path(root, rel);
        if !path.is_file() {
            continue;
        }
        let size = std::fs::metadata(&path)
            .map_err(|e| py::oserror_str(&e, &path.to_string_lossy(), py::OsStyle::Native))? // LCOV_EXCL_LINE: cannot run in a passing suite: metadata failing just after is_file, a race
            .len();
        total += size;
        if size > MAX_FONT_BYTES {
            failures.push(format!(
                "font exceeds {MAX_FONT_BYTES}-byte delivery budget: {rel}"
            ));
        }
    }
    if total > MAX_TOTAL_FONT_BYTES {
        failures.push(format!(
            "declared fonts total {total} bytes, over {MAX_TOTAL_FONT_BYTES}-byte budget"
        ));
    }
    Ok(())
}

/// `baseline.get(key, {})` iterated: a dict's keys, a list's items or a string's characters.
fn baseline_keys(baseline: &Json, key: &str) -> Result<Vec<Json>, String> {
    Ok(match baseline.get(key) {
        None => vec![],
        Some(Json::Object(pairs)) => pairs.iter().map(|(k, _)| Json::Str(k.clone())).collect(),
        Some(Json::Array(items)) => items.clone(),
        Some(Json::Str(text)) => text.chars().map(|c| Json::Str(c.to_string())).collect(),
        Some(other) => {
            return Err(format!(
                "TypeError: '{}' object is not iterable",
                type_name(other)
            ));
        }
    })
}

/// `baseline.get(key, {}).items()`.
fn baseline_items(baseline: &Json, key: &str) -> Result<Vec<(String, Json)>, String> {
    match baseline.get(key) {
        None => Ok(vec![]),
        Some(Json::Object(pairs)) => Ok(pairs.clone()),
        Some(other) => Err(format!(
            "AttributeError: '{}' object has no attribute 'items'",
            type_name(other)
        )),
    }
}

pub fn check_stylesheets(root: &Path, baseline: &Json) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let site_file = root.join("assets").join("site.css");
    let tokens_path = root.join("assets").join("tokens.css");
    if !site_file.is_file() {
        return Ok(vec!["stylesheet missing: assets/site.css".into()]);
    }
    if !tokens_path.is_file() {
        return Ok(vec!["stylesheet missing: assets/tokens.css".into()]);
    }
    let site_css = crate::read(&site_file)?;
    let tokens_css = crate::read(&tokens_path)?;
    if re(r"@import\b", I).is_match(&site_css) {
        failures.push("assets/site.css: token import creates a serial request chain".into());
    }
    let combined = format!("{site_css}\n{tokens_css}").to_lowercase();
    for pattern in BANNED_CSS_PATTERNS {
        if combined.contains(pattern) {
            failures.push(format!("banned CSS pattern {pattern}"));
        }
    }
    let mut colours = re(RAW_COLOUR_PATTERN, I).findall(&site_css.to_lowercase());
    colours.sort();
    colours.dedup();
    for colour in colours {
        failures.push(format!("raw colour outside assets/tokens.css: {colour}"));
    }
    if !re(r"\bbody\s*\{[^}]*\boverflow-wrap\s*:\s*anywhere\s*;", S | I).is_match(&site_css) {
        failures.push("body must wrap unbroken identifiers at the 320px boundary".into());
    }
    let transitions = re(r"\btransition\s*:\s*(.*?);", S | I).findall(&site_css);
    if transitions.is_empty()
        || transitions
            .iter()
            .any(|t| !t.contains("var(--motion-standard)"))
    {
        failures.push("links and controls must use the standard motion duration".into());
    }
    if !re(
        r"button:active\s*\{[^}]*\btranslate\s*:\s*0\s+1px\s*;",
        S | I,
    )
    .is_match(&site_css)
    {
        failures.push("buttons must move by one pixel on press".into());
    }
    let rule = |pattern: &str| {
        re(pattern, S | I)
            .search(&site_css)
            .map(|m| m[1].to_owned())
    };
    if !rule(r"\.byline\s*\{(.*?)\}").is_some_and(|r| r.contains("--colour-rule-strong")) {
        failures.push("bylines must use the neutral register rule".into());
    }
    if !rule(r"\.route-note\s*\{(.*?)\}").is_some_and(|r| r.contains("--colour-rule-strong")) {
        failures.push("informational route notes must use the neutral register rule".into());
    }
    if !rule(r"\.route-note\.boundary\s*\{(.*?)\}").is_some_and(|r| r.contains("--colour-alert")) {
        failures.push("boundary route notes must retain the alert rule".into());
    }
    let uncommented = re(r"/\*.*?\*/", S).sub("", &site_css);
    for groups in re(r"([^{}]+)\{([^{}]*)\}", 0).findall_groups(&uncommented) {
        let (selector, body) = (&groups[0], &groups[1]);
        let spacing = re(r"letter-spacing\s*:\s*([^;]+);", I)
            .search(body)
            .map(|m| py::strip(&m[1]).to_owned());
        if re(r"text-transform\s*:\s*uppercase", I).is_match(body)
            && let Some(spacing) = spacing
            && spacing != "0"
            && spacing != "normal"
            && !spacing.starts_with('-')
            && !selector.contains(".site-footer__motto-mark")
        {
            failures.push(format!(
                "tracked capital label: {}",
                py::split_whitespace(selector).join(" ")
            ));
        }
    }
    for (index, face) in re(FONT_FACE_PATTERN, S | I)
        .findall(&tokens_css)
        .iter()
        .enumerate()
    {
        let number = index + 1;
        if !re(r"\bfont-display\s*:\s*optional\s*;", I).is_match(face) {
            failures.push(format!(
                "font face {number} must use font-display: optional"
            ));
        }
        let sources = re(SOURCE_URL_PATTERN, I).findall(face);
        if sources.len() != 1
            || !sources[0].starts_with("/assets/fonts/")
            || !sources[0].ends_with(".woff2")
            || re(r"\blocal\s*\(", I).is_match(face)
        {
            failures.push(format!(
                "font face {number} must use one protected local WOFF2 source"
            ));
        }
    }
    let min_width = |r: &str| re(r"\bmin-width\s*:\s*0\s*;", I).is_match(r);
    if !re(r"\.install-band\s*\{(.*?)\}", S | I)
        .findall(&site_css)
        .iter()
        .any(|r| min_width(r))
    {
        failures.push("install bands must contain intrinsic-width content".into());
    }
    let mut declared: Vec<String> = re(FONT_URL_PATTERN, 0)
        .findall(&tokens_css)
        .iter()
        .map(|u| u.strip_prefix('/').unwrap_or(u).to_owned())
        .collect();
    declared.sort();
    declared.dedup();
    for rel in &declared {
        if !site_path(root, rel).is_file() {
            failures.push(format!("font face target missing: {rel}"));
        }
    }
    let mut expected: Vec<String> = baseline_keys(baseline, "fonts")?
        .into_iter()
        .filter_map(|k| match k {
            Json::Str(s) if s.ends_with(".woff2") => Some(s),
            _ => None,
        })
        .collect();
    expected.sort();
    expected.dedup();
    for rel in expected.iter().filter(|r| !declared.contains(r)) {
        failures.push(format!("protected font not declared in tokens: {rel}"));
    }
    for rel in declared.iter().filter(|r| !expected.contains(r)) {
        failures.push(format!("unprotected font declared: {rel}"));
    }
    failures.extend(check_oled_tokens(&tokens_css));
    failures.extend(check_light_tokens(&tokens_css));
    Ok(failures)
}

fn json_ld_strings(value: &Json, found: &mut Vec<String>) {
    match value {
        Json::Str(s) => found.push(s.clone()),
        Json::Object(pairs) => pairs.iter().for_each(|(_, v)| json_ld_strings(v, found)),
        Json::Array(items) => items.iter().for_each(|v| json_ld_strings(v, found)),
        _ => {}
    }
}

/// The text a reader or an agent takes from one page, by surface.
fn copy_surfaces(raw_html: &str, rel: &str) -> Vec<(&'static str, String)> {
    let meta = re(META_CONTENT_PATTERN, I)
        .findall(raw_html)
        .iter()
        .map(|v| unescape(v))
        .collect::<Vec<_>>()
        .join(" ");
    let mut strings = Vec::new();
    for block in core::json_ld_blocks(raw_html, rel, &mut Vec::new()) {
        json_ld_strings(&block, &mut strings);
    }
    vec![
        ("visible", core::raw_text(raw_html)),
        ("meta", meta),
        ("JSON-LD", strings.join(" ")),
    ]
}

/// The combined banned-phrase search, run on an ASCII image of the text.
///
/// Every atom of the banned patterns is an ASCII letter (which `re.IGNORECASE` also
/// matches as İ, ı, ſ or K), a space, hyphen or apostrophe, the typographic apostrophe,
/// or `\b`. Mapping those four letters and the apostrophe to ASCII, and every other
/// non-ASCII character to `_` or a space by Python's `\w`, keeps each match and each
/// word boundary, so the regex crate's ASCII engines can run. A hit is then confirmed
/// pattern by pattern with the exact Python semantics, as the script does.
fn banned_screen(text: &str) -> bool {
    static SCREEN: LazyLock<regex::Regex> = LazyLock::new(|| {
        let combined = BANNED_VISIBLE_PATTERNS
            .iter()
            .map(|(_, p)| format!("(?:{})", p.replace(r"\b", r"(?-u:\b)")))
            .collect::<Vec<_>>()
            .join("|");
        regex::Regex::new(&format!("(?i){combined}")).expect("banned patterns")
    });
    let image: String = text
        .chars()
        .map(|c| match c {
            _ if c.is_ascii() => c,
            '\u{130}' | '\u{131}' => 'i',
            '\u{17f}' => 's',
            '\u{212a}' => 'k',
            '\u{2019}' => '\'',
            _ if py::is_word(c) => '_',
            _ => ' ',
        })
        .collect();
    SCREEN.is_match(&image)
}

/// Reject marketing and machine-written vocabulary on every published page.
pub fn check_copy(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let mut documents = Vec::new();
    for path in core::html_files(root) {
        let rel = core::rel(&path, root);
        // The effective life pages quote the determination, whose words these rules do
        // not govern; `page_copy_failures` holds their own wording to the rules instead.
        if crate::effective_life_pages::is_page(&rel) {
            continue;
        }
        let surfaces = copy_surfaces(&without_group_names(&crate::read(&path)?), &rel);
        documents.push((rel, surfaces));
    }
    for rel in COPY_TEXT_FILES {
        let path = site_path(root, rel);
        if !path.is_file() {
            failures.push(format!("copy page missing: {rel}"));
            continue;
        }
        documents.push((rel.to_owned(), vec![("text", crate::read(&path)?)]));
    }
    for (rel, surfaces) in documents {
        failures.extend(surface_copy_failures(&rel, surfaces));
    }
    Ok(failures)
}

/// The rates page's list of the effective life group pages (`effective_life_pages`
/// writes it to `_includes`) names each group in the determination's words, which the
/// copy rules do not govern, as on the pages themselves ('Other fabricated metal product
/// manufacturing'). Each item is blanked; the list's own wording stays checked.
fn without_group_names(html: &str) -> std::borrow::Cow<'_, str> {
    let Some(start) = html.find("<section id=\"every-life\">") else {
        return html.into();
    };
    let end = html[start..]
        .find("</section>")
        .map_or(html.len(), |i| start + i);
    let list = re(r"<li>.*?</li>", S).sub(" ", &html[start..end]);
    format!("{}{list}{}", &html[..start], &html[end..]).into()
}

/// Where one page breaks the copy rules: banned phrases and decorative emoji.
pub fn page_copy_failures(rel: &str, html: &str) -> Vec<String> {
    surface_copy_failures(rel, copy_surfaces(html, rel))
}

fn surface_copy_failures<S: AsRef<str>>(rel: &str, surfaces: Vec<(S, String)>) -> Vec<String> {
    let mut failures = Vec::new();
    for (surface, text) in surfaces {
        let surface = surface.as_ref();
        if banned_screen(&text) {
            for (label, pattern) in BANNED_VISIBLE_PATTERNS {
                if re(pattern, I).is_match(&text) {
                    failures.push(format!(
                        "{rel}: banned {surface} phrase {}",
                        py::repr_str(label)
                    ));
                }
            }
        }
        if surface == "visible" && re(EMOJI_PATTERN, 0).is_match(&text) {
            failures.push(format!("{rel}: decorative emoji is not permitted"));
        }
    }
    failures
}

/// Invented data is 'fictional' in reader copy (4 November 2026): visible text,
/// accessible names, page descriptions, JSON-LD and llms.txt. Code shows
/// commands and identifiers, so it keeps fixture names such as `synthetic: true`.
pub fn check_fictional_wording(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let mut documents = Vec::new();
    for path in core::html_files(root) {
        let rel = core::rel(&path, root);
        // As in `check_copy`: `page_fictional_failures` holds these pages' own wording.
        if crate::effective_life_pages::is_page(&rel) {
            continue;
        }
        let html = crate::read(&path)?;
        documents.push((
            rel.clone(),
            fictional_surfaces(&without_group_names(&html), &rel),
        ));
    }
    for rel in COPY_TEXT_FILES {
        let path = site_path(root, rel);
        if path.is_file() {
            documents.push((rel.to_owned(), vec![("text", crate::read(&path)?)]));
        }
    }
    for (rel, surfaces) in documents {
        failures.extend(fictional_surface_failures(&rel, surfaces));
    }
    Ok(failures)
}

/// Where one page calls invented data anything but 'fictional'.
pub fn page_fictional_failures(rel: &str, html: &str) -> Vec<String> {
    fictional_surface_failures(rel, fictional_surfaces(html, rel))
}

fn fictional_surfaces(html: &str, rel: &str) -> Vec<(&'static str, String)> {
    let prose = re(r"<(code|pre)\b[^>]*>.*?</\1>", I | S).sub(" ", html);
    let values = |pattern: &str, source: &str| {
        re(pattern, I)
            .findall(source)
            .iter()
            .map(|v| unescape(v))
            .collect::<Vec<_>>()
            .join(" ")
    };
    let mut strings = Vec::new();
    for block in core::json_ld_blocks(html, rel, &mut Vec::new()) {
        json_ld_strings(&block, &mut strings);
    }
    vec![
        ("visible", core::raw_text(&prose)),
        ("accessible name", values(ACCESSIBLE_NAME_PATTERN, &prose)),
        ("description", values(DESCRIPTION_META_PATTERN, html)),
        (
            "image description",
            values(IMAGE_DESCRIPTION_META_PATTERN, html),
        ),
        ("JSON-LD", strings.join(" ")),
    ]
}

fn fictional_surface_failures(rel: &str, surfaces: Vec<(&str, String)>) -> Vec<String> {
    let mut failures = Vec::new();
    let invented = re(INVENTED_DATA_PATTERN, I);
    for (surface, text) in surfaces {
        let mut words: Vec<String> = invented
            .findall(&text)
            .iter()
            .map(|w| w.to_lowercase())
            .collect();
        words.sort();
        words.dedup();
        for word in words {
            failures.push(format!(
                "{rel}: {surface} copy says '{word}'; write 'fictional' for invented data"
            ));
        }
    }
    failures
}

/// A tool page states its current release once before its first section;
/// pins and release history sit under the section they describe.
pub fn check_release_statements(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    for path in core::html_files(root) {
        let rel = core::rel(&path, root);
        let html = crate::read(&path)?;
        if !rel.starts_with("tools/")
            || !re(r#"class="(?:article|calculator)-header\b"#, 0).is_match(&html)
        {
            continue;
        }
        let found = release_statements_before_first_section(&html);
        if found > 1 {
            failures.push(format!(
                "{rel}: expected at most one release statement before the first h2, found {found}"
            ));
        }
    }
    Ok(failures)
}

/// Visible sentences in main, before its first h2, that name a version and
/// call it a release or a pin. Navigation labels name sections, so they are
/// not statements.
fn release_statements_before_first_section(html: &str) -> usize {
    let visible = core::visible_html(html);
    let Some(main) = re(r"<main\b", I).search(&visible) else {
        return 0;
    };
    let opening = &visible[main.get(0).expect("group 0").start()..];
    let end = re(r"<h2\b", I)
        .search(opening)
        .map_or(opening.len(), |m| m.get(0).expect("group 0").start());
    let prose = re(r"<nav\b.*?</nav>", S | I).sub(" ", &opening[..end]);
    let release = re(r"\b(?:release|released|pinned)\b", I);
    let version = re(r"\bv?\d+\.\d+\.\d+\b", 0);
    re(r"(?<=[.!?])\s+", 0)
        .split(&core::stripped_text(&prose))
        .into_iter()
        .filter(|sentence| release.is_match(sentence) && version.is_match(sentence))
        .count()
}

/// Keep visible opening review dates aligned with structured freshness.
pub fn check_opening_review_dates(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    for (rel, context_class) in OPENING_REVIEW_DATE_CONTEXTS {
        let path = site_path(root, rel);
        if !path.is_file() {
            failures.push(format!("{rel}: missing page for opening review-date check"));
            continue;
        }
        let raw = crate::read(&path)?;
        let tree = core::parse_structure(&raw);
        let rendered = tree.descendants(core::Tree::ROOT, None, true);
        let contexts: Vec<usize> = rendered
            .iter()
            .copied()
            .filter(|e| tree.has_class(*e, context_class))
            .collect();
        let dates: Vec<usize> = rendered
            .iter()
            .copied()
            .filter(|e| tree.has_class(*e, "page-meta"))
            .collect();
        if contexts.len() != 1 || dates.len() != 1 || !tree.is_descendant(dates[0], contexts[0]) {
            failures.push(format!(
                "{rel}: expected exactly one opening page-meta inside .{context_class}"
            ));
            continue;
        }
        let label = tree.text(dates[0]);
        // Pattern.fullmatch: anchored at both ends, $ cannot stop before a final newline.
        let visible = re(
            &format!(
                r"\A(?:{})\Z",
                &OPENING_REVIEW_DATE_PATTERN[1..OPENING_REVIEW_DATE_PATTERN.len() - 1]
            ),
            0,
        )
        .search(&label)
        .map(|m| m["date"].to_owned());
        let Some(visible) = visible else {
            failures.push(format!(
                "{rel}: opening page-meta must use 'Last reviewed D Month YYYY.'"
            ));
            continue;
        };
        let Some(visible_date) = pytime::strptime_day_month_year(&visible) else {
            failures.push(format!("{rel}: opening page-meta contains an invalid date"));
            continue;
        };
        let blocks = core::json_ld_blocks(&raw, rel, &mut failures);
        let modified: Vec<&Json> = blocks
            .iter()
            .flat_map(core::nodes)
            .filter_map(|n| n.get("dateModified"))
            .collect();
        let structured = match modified.as_slice() {
            [Json::Str(value)] => value.clone(),
            _ => {
                failures.push(format!("{rel}: expected exactly one JSON-LD dateModified"));
                continue;
            }
        };
        let Some(structured_date) = py::Date::fromisoformat(&structured) else {
            failures.push(format!("{rel}: JSON-LD dateModified must be an ISO date"));
            continue;
        };
        if visible_date != structured_date {
            failures.push(format!(
                "{rel}: opening review date {} does not match JSON-LD dateModified {}",
                visible_date.isoformat(),
                structured_date.isoformat()
            ));
        }
    }
    Ok(failures)
}

fn class_count(raw_html: &str, class_name: &str) -> usize {
    let wanted = py::casefold(class_name);
    re(r#"class\s*=\s*(["\'])(.*?)\1"#, I | S)
        .findall_groups(raw_html)
        .iter()
        .filter(|g| py::split_whitespace(&py::casefold(&g[1])).contains(&wanted.as_str()))
        .count()
}

pub fn check_homepage_refinement(root: &Path) -> Result<Vec<String>, String> {
    let path = root.join("index.html");
    if !path.is_file() {
        return Ok(vec!["index.html: homepage missing".into()]);
    }
    let raw = crate::read(&path)?;
    let regions = re(MAIN_PATTERN, S | I).findall(&raw);
    if regions.len() != 1 {
        return Ok(vec!["index.html: expected one main region".into()]);
    }
    let main = active_markup(&regions[0]);
    let links: Vec<String> = re(MAIN_LINK_PATTERN, S | I)
        .findall_groups(&main)
        .iter()
        .map(|g| unescape(&g[1]))
        .collect();
    let actions = re(HERO_ACTIONS_PATTERN, I | S).findall(&main);
    let action_links = if actions.len() == 1 {
        re(MAIN_LINK_PATTERN, S | I)
            .findall_groups(&actions[0])
            .len()
    } else {
        0
    };
    let mut failures = Vec::new();
    if links.iter().filter(|l| *l == "/tools/").count() != 1 {
        failures.push("index.html: expected exactly one /tools/ homepage action".into());
    }
    if action_links != 2 {
        failures.push("index.html: expected exactly 2 actions in home-hero__actions".into());
    }
    for identifier in HOMEPAGE_ANCHOR_IDS {
        let count = re(
            &format!(r#"\bid\s*=\s*(["\']){}\1"#, pyre::escape(identifier)),
            I,
        )
        .findall_groups(&main)
        .len();
        if count != 1 {
            failures.push(format!(
                "index.html: expected exactly one valid #{identifier} anchor"
            ));
        }
    }
    for class_name in HOMEPAGE_REQUIRED_CLASSES {
        if class_count(&main, class_name) != 1 {
            failures.push(format!("index.html: expected one {class_name}"));
        }
    }
    if !re(HERO_PREVIEW_ADJACENCY_PATTERN, I | S).is_match(&main) {
        failures.push("index.html: tool preview must follow home hero".into());
    }
    let label_pattern = re(
        concat!(
            r#"<p\b(?=[^>]*class\s*=\s*(["\'])[^"\']*\btechnical-label\b"#,
            r#"[^"\']*\1)[^>]*>(.*?)</p>"#
        ),
        I | S,
    );
    for groups in label_pattern.findall_groups(&main) {
        let label = core::raw_text(&groups[1]);
        if re(r"^(?:0[1-3]|[A-D])\s*/", 0)
            .match_at(&label, 0)
            .is_some()
            || re(r"/\s*0?5$", 0).is_match(&label)
        {
            failures.push(format!(
                "index.html: decorative ordinal technical label: {label}"
            ));
        }
    }
    Ok(failures)
}

/// The assets whose URLs carry `asset_version`, in digest order: the 2 site
/// stylesheets, then the chart loader, stylesheet and bundle.
pub const VERSIONED_ASSETS: [&str; 5] = [
    "assets/tokens.css",
    "assets/site.css",
    "assets/charts/loader.mjs",
    "assets/charts/bklit-charts.css",
    "assets/charts/bklit-charts.mjs",
];

/// The first 12 hex digits of a SHA-256 over the versioned assets, so an
/// edited asset always needs a new `asset_version`.
pub fn asset_version(root: &Path) -> Result<String, String> {
    let mut bytes = Vec::new();
    for rel in VERSIONED_ASSETS {
        bytes.extend(read_bytes(&root.join(rel))?);
    }
    Ok(crate::sha256(bytes)[..12].to_owned())
}

/// The quoted stylesheet digest shared by the rendered CSS links.
pub fn stylesheet_links(root: &Path) -> Result<Result<(String, String), String>, String> {
    let config = root.join(JEKYLL_CONFIG);
    if !config.is_file() {
        return Ok(Err(format!(
            "{JEKYLL_CONFIG}: asset_version configuration is missing"
        )));
    }
    let lines = re(r"^asset_version:.*$", M).findall(&crate::read(&config)?);
    let found = (lines.len() == 1)
        .then(|| {
            re(r#"\A(?:asset_version: (["'])([^"']*)\1)\Z"#, 0)
                .search(&lines[0])
                .map(|m| m[2].to_owned())
        })
        .flatten();
    let Some(version) = found else {
        return Ok(Err(format!(
            "{JEKYLL_CONFIG}: expected one quoted asset_version"
        )));
    };
    let expected = asset_version(root)?;
    if version != expected {
        return Ok(Err(format!(
            "{JEKYLL_CONFIG}: asset_version \"{version}\" does not match {}; set it to \"{expected}\"",
            VERSIONED_ASSETS.join(" and ")
        )));
    }
    Ok(Ok((
        format!("<link rel=\"stylesheet\" href=\"/assets/tokens.css?v={version}\" />"),
        format!("<link rel=\"stylesheet\" href=\"/assets/site.css?v={version}\" />"),
    )))
}

/// `Path(rel).with_suffix(".txt").as_posix()`.
fn text_alternate(rel: &str) -> Result<String, String> {
    let normalised = if cfg!(windows) {
        rel.replace('\\', "/")
    } else {
        rel.to_owned()
    };
    // pathlib drops empty and "." parts; a leading slash makes the path absolute.
    // shortcut: Windows drive and UNC forms are not given special parsing here.
    // Parse them if a checked path can come from Windows input.
    let parts: Vec<&str> = normalised
        .split('/')
        .filter(|p| !p.is_empty() && *p != ".")
        .collect();
    let Some((name, parents)) = parts.split_last() else {
        return Err(format!(
            "ValueError: PosixPath({}) has an empty name",
            py::repr_str(if normalised.starts_with('/') {
                "/"
            } else {
                "."
            })
        ));
    };
    let stem = &name[..name.len() - suffix(name).len()];
    let mut out = if normalised.starts_with('/') {
        "/".to_owned()
    } else {
        String::new()
    };
    for parent in parents {
        out.push_str(parent);
        out.push('/');
    }
    out.push_str(stem);
    out.push_str(".txt");
    Ok(out)
}

fn find(haystack: &str, needle: &str) -> i64 {
    haystack.find(needle).map_or(-1, |i| i as i64)
}

pub fn check_document_delivery(root: &Path, baseline: &Json) -> Result<Vec<String>, String> {
    let (tokens_link, site_link) = match stylesheet_links(root)? {
        Ok(links) => links,
        Err(message) => return Ok(vec![message]),
    };
    let mut failures = Vec::new();
    let mut indexable: Vec<String> = Vec::new();
    for key in baseline_keys(baseline, "json_ld")? {
        match key {
            Json::Str(s) => indexable.push(s),
            other => {
                return Err(format!(
                    "TypeError: unhashable type: '{}'",
                    type_name(&other)
                ));
            }
        }
    }
    let mut styled = indexable.clone();
    styled.push("404.html".into());
    // The effective life pages are not pinned in the baseline, as the generator owns
    // their structured data, but they are delivered like every other page.
    styled.extend(
        core::html_files(root)
            .iter()
            .map(|path| core::rel(path, root))
            .filter(|rel| {
                crate::effective_life_pages::is_page(rel) || rel == crate::site_contracts::EMBED_REL
            }),
    );
    styled.sort();
    styled.dedup();
    let csp = CSP_META.to_owned();
    let calculator_csp = calculator_csp_meta();
    for rel in &styled {
        let path = site_path(root, rel);
        if !path.is_file() {
            failures.push(format!("styled page missing: {rel}"));
            continue;
        }
        let raw = crate::read(&path)?;
        let heads = re(HEAD_PATTERN, S | I).findall(&raw);
        let footers = re(FOOTER_PATTERN, S | I).findall(&raw);
        let head = if heads.len() == 1 {
            active_markup(&heads[0])
        } else {
            String::new()
        };
        let footer = if footers.len() == 1 {
            active_markup(&footers[0])
        } else {
            String::new()
        };
        let count = |text: &str, needle: &str| text.matches(needle).count();
        let token_at = find(&head, &tokens_link);
        let site_at = find(&head, &site_link);
        if count(&raw, &tokens_link) != 1
            || count(&raw, &site_link) != 1
            || count(&head, &tokens_link) != 1
            || count(&head, &site_link) != 1
            || token_at > site_at
        {
            failures.push(format!(
                "{rel}: expected one tokens stylesheet before site stylesheet"
            ));
        }
        if raw.contains("/assets/accounting-pages.css")
            && (count(&raw, ACCOUNTING_LINK) != 1 || count(&head, ACCOUNTING_LINK) != 1)
        {
            failures.push(format!(
                "{rel}: expected one versioned accounting stylesheet: {ACCOUNTING_LINK}"
            ));
        }
        if rel != crate::site_contracts::EMBED_REL
            && (count(&raw, LLMS_VISIBLE) != 1 || count(&footer, LLMS_VISIBLE) != 1)
        {
            failures.push(format!(
                "{rel}: expected one visible machine-readable index link"
            ));
        }
        if indexable.contains(rel) {
            let alternate = format!(
                "<link rel=\"alternate\" type=\"text/plain\" href=\"https://duguid.com.au/{}\" />",
                text_alternate(rel)?
            );
            if count(&raw, &alternate) != 1 || count(&head, &alternate) != 1 {
                failures.push(format!(
                    "{rel}: expected one page-specific plain-text alternate link"
                ));
            }
        }
        let meta = if rel == "tools/coal-lsl-levy/index.html" {
            &calculator_csp
        } else {
            &csp
        };
        if count(&raw, meta) != 1 || count(&head, meta) != 1 {
            failures.push(format!(
                "{rel}: expected one Content Security Policy meta tag"
            ));
        }
        for link in GOOGLE_FAVICON_LINKS {
            if count(&raw, link) != 1 || count(&head, link) != 1 {
                failures.push(format!("{rel}: expected one favicon link: {link}"));
            }
        }
        for face in FONT_FACES {
            let preload = font_preload(face);
            let at = find(&head, &preload);
            if count(&raw, &preload) != 1 || at < 0 || at > token_at {
                failures.push(format!(
                    "{rel}: expected the {face} preload before the tokens stylesheet"
                ));
            }
        }
        for attributes in re(SCRIPT_OPEN_PATTERN, I).findall(&raw) {
            if re(r"\bsrc\s*=", I).is_match(&attributes)
                || re(JSON_LD_TYPE_PATTERN, I).is_match(&attributes)
            {
                continue;
            }
            failures.push(format!("{rel}: must not carry inline script"));
            break;
        }
    }
    // The Coal LSL proof left the homepage on 4 November 2026; its published
    // images keep their URLs, format and budget, and the capture tests keep
    // them matching the calculator.
    for asset in [PROOF_ASSET, PROOF_MOBILE_ASSET] {
        let path = site_path(root, asset);
        if !path.is_file() {
            failures.push(format!("{asset}: proof image is missing"));
            continue;
        }
        let proof = read_bytes(&path)?;
        if proof.get(..4) != Some(b"RIFF".as_slice())
            || proof.get(8..12) != Some(b"WEBP".as_slice())
        {
            failures.push(format!("{asset}: proof image is not a WebP container"));
        }
        if proof.len() > MAX_PROOF_BYTES {
            failures.push(format!(
                "{asset}: proof image exceeds {MAX_PROOF_BYTES} bytes"
            ));
        }
    }
    Ok(failures)
}

/// Keep the RFC 9116 contact file present, current and published.
pub fn check_security_txt(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let path = site_path(root, SECURITY_TXT);
    if !path.is_file() {
        failures.push(format!("{SECURITY_TXT}: security.txt missing"));
    } else {
        let text = crate::read(&path)?;
        if !re(r"^Contact:\s*\S+", M).is_match(&text) {
            failures.push(format!("{SECURITY_TXT}: must name at least one Contact"));
        }
        let expires = re(r"^Expires:\s*(\S+)", M).findall(&text);
        if expires.len() != 1 {
            failures.push(format!(
                "{SECURITY_TXT}: must carry exactly one Expires field"
            ));
        } else {
            match pytime::datetime_fromisoformat(&expires[0].replace('Z', "+00:00")) {
                None => failures.push(format!(
                    "{SECURITY_TXT}: Expires must be an RFC 3339 timestamp"
                )),
                Some(when) => match when.utc_micros() {
                    None => failures.push(format!("{SECURITY_TXT}: Expires must carry a timezone")),
                    Some(instant) if instant <= pytime::now_utc_micros() => failures.push(format!(
                        "{SECURITY_TXT}: Expires has passed; refresh the file"
                    )),
                    Some(_) => {}
                },
            }
        }
        if !text.contains(&format!("Canonical: {SECURITY_TXT_CANONICAL}")) {
            failures.push(format!("{SECURITY_TXT}: must name its canonical URL"));
        }
    }
    let config = root.join(JEKYLL_CONFIG);
    let published =
        config.is_file() && re(r"^\s*-\s*\.well-known\s*$", M).is_match(&crate::read(&config)?);
    if !published {
        failures.push(format!(
            "{JEKYLL_CONFIG}: must include .well-known so Pages publishes security.txt"
        ));
    }
    Ok(failures)
}

fn load_baseline(root: &Path) -> Result<Option<Json>, String> {
    let path = root.join("scripts").join("design_baseline.json");
    if !path.is_file() {
        return Ok(None);
    }
    pyjson::loads(&crate::read(&path)?)
        .map(Some)
        .map_err(|e| format!("json.decoder.JSONDecodeError: {e}"))
}

pub fn check_repository(root: &Path) -> Result<Vec<String>, String> {
    let Some(baseline) = load_baseline(root)? else {
        return Ok(vec![
            "design baseline missing: scripts/design_baseline.json".into(),
        ]);
    };
    if !matches!(baseline, Json::Object(_)) {
        return Err(format!(
            "AttributeError: '{}' object has no attribute 'get'",
            type_name(&baseline)
        ));
    }
    let mut failures = Vec::new();
    for (rel, expected) in baseline_items(&baseline, "protected_files")? {
        let path = site_path(root, &rel);
        if !path.is_file() {
            failures.push(format!("protected file missing: {rel}"));
        } else if !Json::Str(normalised_text_digest(&path)?).py_eq(&expected) {
            failures.push(format!("protected file changed: {rel}"));
        }
    }
    for (rel, expected) in baseline_items(&baseline, "protected_main_text")? {
        let path = site_path(root, &rel);
        if !path.is_file() {
            failures.push(format!("protected main page missing: {rel}"));
            continue;
        }
        match main_visible_digest(&path)? {
            None => failures.push(format!("protected main missing or duplicated: {rel}")),
            Some(actual) if !Json::Str(actual.clone()).py_eq(&expected) => {
                failures.push(format!("protected main text changed: {rel}"));
            }
            Some(_) => {}
        }
    }
    for (rel, expected) in baseline_items(&baseline, "protected_main_links")? {
        let path = site_path(root, &rel);
        if !path.is_file() {
            failures.push(format!("protected main page missing: {rel}"));
            continue;
        }
        match main_link_targets(&path)? {
            None => failures.push(format!("protected main missing or duplicated: {rel}")),
            Some(links)
                if !Json::Array(links.iter().cloned().map(Json::Str).collect())
                    .py_eq(&expected) =>
            {
                failures.push(format!("protected main links changed: {rel}"));
            }
            Some(_) => {}
        }
    }
    for (rel, expected) in baseline_items(&baseline, "json_ld")? {
        let path = site_path(root, &rel);
        if !path.is_file() {
            failures.push(format!("JSON-LD page missing: {rel}"));
            continue;
        }
        let (digests, parse_failures) = json_ld_digests(&path)?;
        failures.extend(parse_failures);
        if !Json::Array(digests.into_iter().map(Json::Str).collect()).py_eq(&expected) {
            failures.push(format!("JSON-LD changed: {rel}"));
        }
    }
    let mut texts = Vec::new();
    for path in core::html_files(root) {
        texts.push(core::raw_text(&crate::read(&path)?));
    }
    let html_text = texts.join("\n");
    for (protected, expected) in baseline_items(&baseline, "protected_text")? {
        let actual = html_text.matches(protected.as_str()).count();
        let actual_json = Json::Int(num_bigint::BigInt::from(actual));
        if !actual_json.py_eq(&expected) {
            failures.push(format!(
                "protected text count changed: expected {}, found {actual}: {protected}",
                expected.py_str()
            ));
        }
    }
    for (rel, expected) in baseline_items(&baseline, "fonts")? {
        let path = site_path(root, &rel);
        if !path.is_file() {
            failures.push(format!("protected font missing: {rel}"));
        } else if !Json::Str(protected_asset_digest(&path)?).py_eq(&expected) {
            failures.push(format!("protected font changed: {rel}"));
        }
    }
    failures.extend(check_document_delivery(root, &baseline)?);
    failures.extend(check_security_txt(root)?);
    failures.extend(check_favicon(root)?);
    failures.extend(check_favicon_assets(root)?);
    failures.extend(check_stylesheets(root, &baseline)?);
    let tokens_path = root.join("assets").join("tokens.css");
    if tokens_path.is_file() {
        failures.extend(check_font_delivery(root, &crate::read(&tokens_path)?)?);
    }
    failures.extend(check_homepage_refinement(root)?);
    failures.extend(check_copy(root)?);
    failures.extend(check_fictional_wording(root)?);
    failures.extend(check_opening_review_dates(root)?);
    failures.extend(check_release_statements(root)?);
    Ok(failures)
}

/// Why update_baseline stopped: SystemExit with a message, or an error Python would raise.
#[derive(Debug)]
pub enum UpdateError {
    Exit(String),
    Raised(String),
}

impl From<String> for UpdateError {
    fn from(error: String) -> Self {
        UpdateError::Raised(error)
    }
}

/// A standalone source needs its rendered page when a layout or Liquid changes its HTML.
/// Configured projects read Jekyll's output directly, including permalinks and exclusions.
fn literal_body(text: &str) -> Option<&str> {
    use yaml_rust2::{Yaml, YamlLoader};
    let trailing = [' ', '\t', '\r', '\n', '\x0b', '\x0c'];
    let Some((first, rest)) = text.split_once('\n') else {
        return Some(text);
    };
    if first.trim_end_matches(trailing) != "---" {
        return Some(text);
    }
    let mut header_len = 0;
    for line in rest.split_inclusive('\n') {
        if matches!(line.trim_end_matches(trailing), "---" | "...") {
            let documents = YamlLoader::load_from_str(&rest[..header_len]).ok()?;
            let body = &rest[header_len + line.len()..];
            if let Some(page) = documents.first() {
                if !matches!(
                    page["layout"],
                    Yaml::BadValue | Yaml::Null | Yaml::Boolean(false)
                ) {
                    return None;
                }
                if page["render_with_liquid"] == Yaml::Boolean(false) {
                    return Some(body);
                }
            }
            return (!body.contains("{{") && !body.contains("{%")).then_some(body);
        }
        header_len += line.len();
    }
    Some(text)
}

/// Inputs are keyed by their published path. Jekyll may move a source to a permalink.
fn rendered_page(
    root: &Path,
    published: Option<&Path>,
    rel: &Path,
    pages: &BTreeMap<PathBuf, usize>,
    names: &mut RouteSpellings,
) -> Result<(PathBuf, String), String> {
    if let Some(destination) = published {
        let built = destination.join(rel);
        if pages.contains_key(&built)
            || names.stored_route(destination, rel)?.as_ref() == Some(&built)
        {
            return crate::read(&built).map(|html| (built, html));
        }
        let location = destination.strip_prefix(root).unwrap_or(destination);
        let name = if location.as_os_str().is_empty() {
            Path::new(".")
        } else {
            location
        };
        return Err(format!(
            "Design pin {} is missing from {}. Rebuild and use its published path if it moved.",
            rel.display(),
            name.display()
        ));
    }
    let source = pin_route(root, rel, pages, names)?;
    if source != root.join(rel) {
        return Err(format!(
            "Design pin {} has moved. Use its stored published path.",
            rel.display()
        ));
    }
    if pages.get(&source).is_some_and(|sources| *sources > 1) {
        return Err(format!(
            "Multiple source files publish {}. Use --update-from-build with the completed render.",
            rel.display()
        ));
    }
    if !checked_file(&source)? && pages.contains_key(&source) {
        let built = root.join("_site").join(rel);
        return crate::read(&built).map(|html| (built, html));
    }
    let text = py::decode_utf8(&read_bytes(&source)?).map_err(|e| e.to_string())?;
    if let Some(body) = literal_body(&text) {
        return Ok((source, body.replace("\r\n", "\n").replace('\r', "\n")));
    }
    let built = root.join("_site").join(rel);
    crate::read(&built).map(|html| (built, html))
}

/// Rebuild a bundled Jekyll project before pinning it. Static trees use current source HTML.
pub fn update_baseline(root: &Path) -> Result<PathBuf, UpdateError> {
    if checked_file(&root.join("_config.yml"))? {
        if checked_file(&root.join("Gemfile"))? {
            crate::build_site::build(root, root)?;
        }
        return update_published_baseline(root, &root.join("_site"));
    }
    write_baseline(root, None)
}

/// Pin a completed build, including permalinks. A flattened render can supply itself as both paths.
pub fn update_published_baseline(root: &Path, published: &Path) -> Result<PathBuf, UpdateError> {
    if !published.is_dir() {
        return Err(format!(
            "Design baseline needs a completed build at {}.",
            published.display()
        )
        .into());
    }
    write_baseline(root, Some(published))
}

fn refresh_existing_pins(
    root: &Path,
    published: Option<&Path>,
    pages: &BTreeMap<PathBuf, usize>,
    sections: &mut [(String, Json)],
    names: &mut RouteSpellings,
) -> Result<(), UpdateError> {
    // Python updates the four digest sections in this order, whatever the file's order.
    for key in [
        "protected_files",
        "protected_main_text",
        "protected_main_links",
        "json_ld",
    ] {
        let Some((_, value)) = sections.iter_mut().find(|(k, _)| k == key) else {
            continue;
        };
        let Json::Object(entries) = value else {
            return Err(format!("TypeError: section {key} is not a dict").into());
        };
        for (rel, entry) in entries.iter_mut() {
            check_pin_path(rel)?;
            if key == "protected_files" {
                *entry = Json::Str(normalised_text_digest(&site_path(root, rel))?);
                continue;
            }
            let (file, html) = rendered_page(root, published, Path::new(rel), pages, names)?;
            *entry = match key {
                "protected_main_text" | "protected_main_links" => {
                    let main = main_region(&html).ok_or_else(|| {
                        UpdateError::Exit(format!(
                            "{rel}: main missing or duplicated; baseline not written"
                        ))
                    })?;
                    if key == "protected_main_text" {
                        Json::Str(crate::sha256(core::raw_text(&main)))
                    } else {
                        Json::Array(links_in_main(&main).into_iter().map(Json::Str).collect())
                    }
                }
                _ => json_ld_pin(&file, &html)?,
            };
        }
    }
    Ok(())
}

fn check_pin_path(rel: &str) -> Result<(), UpdateError> {
    if rel.is_empty()
        || rel.contains('\\')
        || !Path::new(rel)
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)))
        || rel.split('/').any(|part| part.is_empty() || part == ".")
    {
        return Err(format!("Design pin {rel:?} must be a relative published path.").into());
    }
    Ok(())
}

/// The page's JSON-LD digests, or an error naming each block that does not parse.
fn json_ld_pin(file: &Path, html: &str) -> Result<Json, UpdateError> {
    let (values, parse_failures) = json_ld_in_html(file, html);
    if !parse_failures.is_empty() {
        return Err(UpdateError::Exit(parse_failures.join("; ")));
    }
    Ok(Json::Array(values.into_iter().map(Json::Str).collect()))
}

fn write_baseline(root: &Path, published: Option<&Path>) -> Result<PathBuf, UpdateError> {
    let path = root.join("scripts").join("design_baseline.json");
    let mut baseline = pyjson::loads(&crate::read(&path)?)
        .map_err(|e| format!("json.decoder.JSONDecodeError: {e}"))?;
    let Json::Object(sections) = &mut baseline else {
        return Err(format!(
            "AttributeError: '{}' object has no attribute 'get'",
            type_name(&baseline)
        )
        .into());
    };
    let mut names = RouteSpellings::default();
    let pages = if let Some(build) = published {
        baseline_pages(build)?
            .into_iter()
            .map(|file| (file, 1))
            .collect()
    } else {
        standalone_pages(root, &mut names)?
    };
    refresh_existing_pins(root, published, &pages, sections, &mut names)?;
    if let Some((_, Json::Object(entries))) =
        sections.iter_mut().find(|(k, _)| k == "protected_text")
        && let Some(texts) = text_for_recount(root, published.is_some(), &pages, &mut names)?
    {
        let html_text = texts.join("\n");
        for (protected, count) in entries.iter_mut() {
            *count = Json::Int(num_bigint::BigInt::from(
                html_text.matches(protected.as_str()).count(),
            ));
        }
    }
    refresh_page_entries(root, published, &pages, sections, &mut names)?;
    let text = pyjson::dumps(
        &baseline,
        Dump {
            indent: Some(2),
            ensure_ascii: false,
            ..Default::default()
        },
    ) + "\n";
    // Path.write_text writes the platform's line ending.
    std::fs::write(&path, crate::platform_text(&text))
        .map_err(|e| py::oserror_str(&e, &path.to_string_lossy(), py::OsStyle::Errno))?;
    Ok(path)
}

/// Discover structured data at its published path.
fn refresh_page_entries(
    root: &Path,
    published: Option<&Path>,
    pages: &BTreeMap<PathBuf, usize>,
    sections: &mut [(String, Json)],
    names: &mut RouteSpellings,
) -> Result<(), UpdateError> {
    let tree = published.unwrap_or(root);
    let build = root.join("_site");
    if let Some((_, Json::Object(entries))) = sections.iter_mut().find(|(k, _)| k == "json_ld") {
        let known: std::collections::HashSet<_> =
            entries.iter().map(|(rel, _)| tree.join(rel)).collect();
        for (page, origins) in pages {
            let rel = page.strip_prefix(tree).expect("listed route under tree");
            if *origins > 1
                || (published.is_none() && !checked_file(page)? && !checked_file(&build.join(rel))?)
            {
                continue;
            }
            // The generator's tests own these pages' structured data (see
            // `check_document_delivery`); pinning 7,000 digests here would only repeat them.
            let key = rel.to_str().map(|_| core::rel(page, tree));
            if known.contains(page)
                || key
                    .as_deref()
                    .is_some_and(crate::effective_life_pages::is_page)
            {
                continue;
            }
            let (path, html) = rendered_page(root, published, rel, pages, names)?;
            let pin = json_ld_pin(&path, &html)?;
            if matches!(&pin, Json::Array(values) if !values.is_empty()) {
                let rel = key.ok_or_else(|| {
                    format!(
                        "Cannot create a JSON pin for a non-UTF-8 route: {}",
                        page.display()
                    )
                })?;
                let at = entries.partition_point(|(k, _)| k.as_str() < rel.as_str());
                entries.insert(at, (rel, pin));
            }
        }
    }
    Ok(())
}

fn baseline_pages(tree: &Path) -> Result<Vec<PathBuf>, String> {
    core::checked_public_files(tree, |name| crate::glob_suffix(name, ".html"))
}

#[derive(Default)]
struct RouteSpellings {
    directories: HashMap<PathBuf, HashMap<String, Vec<OsString>>>,
}

fn folded_name(name: &OsStr) -> String {
    name.to_string_lossy()
        .nfd()
        .flat_map(char::to_lowercase)
        .nfd()
        .collect()
}

/// A filesystem may equate names beyond Unicode lowercasing. Use entry identity
/// only for an accepted alias whose stored spelling is not already exact.
fn same_route_entry(original: &Path, candidate: &Path) -> Result<bool, String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let id = |path: &Path| {
            std::fs::symlink_metadata(path)
                .map(|metadata| (metadata.dev(), metadata.ino()))
                .map_err(|e| format!("Cannot inspect {}: {e}", path.display()))
        };
        Ok(id(original)? == id(candidate)?)
    }
    #[cfg(not(unix))]
    {
        let actual = |path: &Path| {
            std::fs::canonicalize(path)
                .map_err(|e| format!("Cannot inspect {}: {e}", path.display()))
        };
        Ok(actual(original)? == actual(candidate)?)
    }
}

impl RouteSpellings {
    /// Only a successful filesystem lookup may resolve a case or normalisation alias.
    /// Read each directory once, preserving exact entries, including symlinks.
    fn stored_route(&mut self, tree: &Path, rel: &Path) -> Result<Option<PathBuf>, String> {
        if !checked_file(&tree.join(rel))? {
            return Ok(None);
        }
        let mut path = tree.to_owned();
        for part in rel.iter() {
            let directory = match self.directories.entry(path.clone()) {
                std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
                std::collections::hash_map::Entry::Vacant(entry) => {
                    let mut listing = HashMap::<String, Vec<OsString>>::new();
                    let fail = |e| format!("Cannot inventory {}: {e}", path.display());
                    for child in std::fs::read_dir(&path).map_err(fail)? {
                        let name = child.map_err(fail)?.file_name();
                        listing.entry(folded_name(&name)).or_default().push(name);
                    }
                    entry.insert(listing)
                }
            };
            let matches = directory
                .get(&folded_name(part))
                .map(Vec::as_slice)
                .unwrap_or_default();
            let stored = if let Some(exact) = matches.iter().find(|name| name.as_os_str() == part) {
                Some(exact)
            } else if matches.is_empty() {
                unique_alias(&path, part, directory.values().flatten())?
            } else {
                unique_alias(&path, part, matches)?
            };
            let Some(stored) = stored else {
                return Err(format!(
                    "Cannot determine the stored spelling of {}. Use --update-from-build with the completed render.",
                    tree.join(rel).display()
                ));
            };
            path.push(stored);
        }
        Ok(Some(path))
    }
}

/// The one candidate the filesystem treats as `part` in `path`, if exactly one.
fn unique_alias<'a>(
    path: &Path,
    part: &OsStr,
    candidates: impl IntoIterator<Item = &'a OsString>,
) -> Result<Option<&'a OsString>, String> {
    let requested = path.join(part);
    let mut found = None;
    for candidate in candidates {
        if same_route_entry(&requested, &path.join(candidate))? {
            if found.is_some() {
                return Ok(None);
            }
            found = Some(candidate);
        }
    }
    Ok(found)
}

fn standalone_route(
    root: &Path,
    rel: &Path,
    names: &mut RouteSpellings,
) -> Result<PathBuf, String> {
    let source = names.stored_route(root, rel)?;
    let build = root.join("_site");
    let Some(built) = names.stored_route(&build, rel)? else {
        return Ok(source.unwrap_or_else(|| root.join(rel)));
    };
    let published = root.join(built.strip_prefix(&build).expect("route under build"));
    if let Some(source) = source
        && source != published
        && literal_body(&crate::read(&source)?).is_some()
    {
        return Ok(source);
    }
    Ok(published)
}

fn pin_route(
    root: &Path,
    rel: &Path,
    pages: &BTreeMap<PathBuf, usize>,
    names: &mut RouteSpellings,
) -> Result<PathBuf, String> {
    let path = root.join(rel);
    if pages.contains_key(&path) {
        Ok(path)
    } else {
        standalone_route(root, rel, names)
    }
}

const MARKDOWN_SUFFIXES: &[&str] = &[".md", ".markdown", ".mkd", ".mkdn", ".mkdown"];

fn standalone_pages(
    root: &Path,
    names: &mut RouteSpellings,
) -> Result<BTreeMap<PathBuf, usize>, String> {
    let build = root.join("_site");
    let mut pages = BTreeMap::<PathBuf, usize>::new();
    let mut rendered_origins = HashMap::<PathBuf, Vec<PathBuf>>::new();
    for file in core::checked_public_files(root, |name| {
        crate::glob_suffix(name, ".html")
            || MARKDOWN_SUFFIXES
                .iter()
                .any(|suffix| crate::glob_suffix(name, suffix))
    })? {
        let name = file
            .file_name()
            .expect("a listed entry has a name")
            .to_string_lossy();
        let mut relative = file
            .strip_prefix(root)
            .expect("listed file under root")
            .to_owned();
        if !crate::glob_suffix(&name, ".html") {
            if name.starts_with("google") || checked_file(&build.join(&relative))? {
                continue;
            }
            relative.set_extension("html");
        }
        let page = standalone_route(root, &relative, names)?;
        if let Some(render) = names.stored_route(&build, &relative)? {
            rendered_origins
                .entry(render)
                .or_default()
                .push(page.clone());
        }
        *pages.entry(page).or_default() += 1;
    }
    for origins in rendered_origins
        .values()
        .filter(|origins| origins.len() > 1)
    {
        for page in origins {
            let count = pages.get_mut(page).expect("all source routes were counted");
            *count = (*count).max(origins.len());
        }
    }
    Ok(pages)
}

/// A standalone source can identify its own routes. Only an explicitly
/// selected render can decide whether an unmatched page was generated or removed.
fn text_for_recount(
    root: &Path,
    published: bool,
    pages: &BTreeMap<PathBuf, usize>,
    names: &mut RouteSpellings,
) -> Result<Option<Vec<String>>, String> {
    if published {
        return pages
            .keys()
            .map(|file| crate::read(file).map(|html| core::raw_text(&html)))
            .collect::<Result<Vec<_>, _>>()
            .map(Some);
    }
    let mut texts = Vec::new();
    let build = root.join("_site");
    let built_pages = built_pages(&build)?;
    let mut counted = std::collections::HashSet::new();
    for (page, origins) in pages {
        if *origins > 1 {
            return Ok(None);
        }
        let rel = page.strip_prefix(root).expect("listed route under root");
        let built = build.join(rel);
        if built_pages.contains(&built) {
            counted.insert(built.clone());
        } else if let Some(alias) = names.stored_route(&build, rel)? {
            counted.insert(alias);
        }
        if checked_file(page)? {
            let text = py::decode_utf8(&read_bytes(page)?).map_err(|err| err.to_string())?;
            if let Some(body) = literal_body(&text) {
                texts.push(core::raw_text(body));
                continue;
            }
        }
        if !checked_file(&built)? {
            return Ok(None);
        }
        texts.push(core::raw_text(&crate::read(&built)?));
    }
    if !built_pages.is_subset(&counted) {
        return Ok(None);
    }
    Ok((!texts.is_empty()).then_some(texts))
}

/// The pages of an existing build, or none when there is no build.
fn built_pages(build: &Path) -> Result<std::collections::HashSet<PathBuf>, String> {
    if build
        .try_exists()
        .map_err(|e| format!("Cannot inspect {}: {e}", build.display()))?
    {
        Ok(baseline_pages(build)?.into_iter().collect())
    } else {
        Ok(Default::default())
    }
}

pub(crate) fn report_baseline(result: Result<PathBuf, UpdateError>) -> Result<u8, String> {
    match result {
        Ok(_) => {
            crate::print_text(
                "design baseline updated: scripts/design_baseline.json\n",
                false,
            )
            .map_err(|e| e.to_string())?; // LCOV_EXCL_LINE: runs only when stdout fails; the update has already been written
            Ok(0)
        }
        Err(UpdateError::Exit(message)) => {
            crate::print_text(&format!("{message}\n"), true).map_err(|e| e.to_string())?;
            Ok(1)
        }
        Err(UpdateError::Raised(error)) => Err(error),
    }
}

pub fn run(root: &Path, args: &[String]) -> Result<u8, String> {
    let say =
        |text: &str| crate::print_text(&format!("{text}\n"), false).map_err(|e| e.to_string());
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        say(
            "Usage: site-tools check_design [--update-baseline | --update-from-build <_site|.>]\nIn a Jekyll source tree with _config.yml and Gemfile, --update-baseline rebuilds the site and pins the published HTML from _site. A configured project without a Gemfile requires _site. Refresh that build before updating pins. Use --update-from-build _site for an existing build or --update-from-build . for a flattened render. Refresh a standalone build after any change to rendered output, including page moves and deletions. Use --update-from-build _site for generated pages. Update baseline keys for moved protected pages. Run site-tools check_site --offline to check the rendered site.",
        )?;
        return Ok(0);
    }
    if args
        .iter()
        .any(|arg| arg.starts_with("--update-from-build"))
    {
        return match args {
            [option, directory]
                if option == "--update-from-build"
                    && matches!(directory.as_str(), "." | "_site") =>
            {
                report_baseline(update_published_baseline(root, Path::new(directory)))
            }
            _ => {
                Err("Use --update-from-build _site or --update-from-build . on its own.".to_owned())
            }
        };
    }
    if args.iter().any(|a| a == "--update-baseline") {
        return report_baseline(update_baseline(root));
    }
    let failures = check_repository(root)?;
    if !failures.is_empty() {
        say("design contract failures:")?;
        for failure in failures {
            say(&format!("- {failure}"))?;
        }
        return Ok(1);
    }
    say("design contracts passed")?;
    Ok(0)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    #[test]
    fn a_route_without_a_stored_spelling_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("a")).unwrap();
        std::fs::write(dir.path().join("page.html"), "x").unwrap();
        let mut names = super::RouteSpellings::default();
        let error = names
            .stored_route(dir.path(), Path::new("a/../page.html"))
            .unwrap_err();
        assert!(error.starts_with("Cannot determine the stored spelling"));
        let missing = super::same_route_entry(&dir.path().join("gone"), &dir.path().join("a"));
        assert!(missing.unwrap_err().starts_with("Cannot inspect"));
    }

    #[cfg(unix)]
    #[test]
    fn only_a_unique_linked_entry_is_an_alias() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        std::fs::write(d.join("page.html"), "x").unwrap();
        std::fs::write(d.join("other.html"), "y").unwrap();
        std::fs::hard_link(d.join("page.html"), d.join("first.html")).unwrap();
        let [other, first, second] =
            ["other.html", "first.html", "second.html"].map(std::ffi::OsString::from);
        let part = std::ffi::OsStr::new("page.html");
        assert_eq!(
            super::unique_alias(d, part, [&other, &first]).unwrap(),
            Some(&first)
        );
        std::fs::hard_link(d.join("page.html"), d.join("second.html")).unwrap();
        assert_eq!(
            super::unique_alias(d, part, [&first, &second]).unwrap(),
            None
        );
    }

    /// Runs only where permissions bind the test user; root reads every directory.
    #[cfg(unix)]
    #[test]
    fn unreadable_directories_stop_a_pin_update() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let locked = dir.path().join("locked");
        std::fs::create_dir(&locked).unwrap();
        std::fs::write(locked.join("page.html"), "x").unwrap();
        let mode = |bits| std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(bits));
        mode(0o311).unwrap();
        let listed = std::fs::read_dir(&locked).is_ok();
        let mut names = super::RouteSpellings::default();
        let route = names.stored_route(dir.path(), Path::new("locked/page.html"));
        mode(0o600).unwrap();
        let built = super::built_pages(&locked.join("_site"));
        mode(0o755).unwrap();
        if !listed {
            assert!(route.unwrap_err().starts_with("Cannot inventory"));
            assert!(built.unwrap_err().starts_with("Cannot inspect"));
        }
        std::os::unix::fs::symlink(dir.path().join("gone"), dir.path().join("broken.html"))
            .unwrap();
        let listing = crate::seo_core::checked_public_files(dir.path(), |name| {
            crate::glob_suffix(name, ".html")
        });
        assert!(listing.unwrap_err().starts_with("Cannot inventory"));
    }

    #[test]
    fn standalone_pages_need_a_build_for_front_matter_or_liquid() {
        let needs_render =
            |bytes: &[u8]| super::literal_body(std::str::from_utf8(bytes).unwrap()).is_none();
        for first in [
            b"---\nlayout: rate\n---\n".as_slice(),
            b"--- \t\x0b\x0c\r\n{layout: rate}\r\n---\r\n",
        ] {
            assert!(needs_render(first));
        }
        for first in [
            b"---".as_slice(),
            b"---\n",
            b" ---\n",
            b"---x\n",
            b"---\rbody\n",
            b"---\xc2\xa0\n",
        ] {
            assert!(!needs_render(first));
        }
        assert!(!needs_render(b"---\r\n\n # comment\n...\r\n<p>Guide</p>"));
        assert!(needs_render(b"---\n---\n<p>{{ page.title }}</p>"));
        assert!(needs_render(b"---\n---\n{% include footer.html %}"));
        assert!(needs_render(b"---\nlayout: guide\n---\n<p>Guide</p>"));
    }
    use super::*;

    #[test]
    fn suffix_follows_pathlib_for_leading_and_trailing_dots() {
        assert_eq!(suffix("page.html"), ".html");
        assert_eq!(suffix(".hidden"), "");
        assert_eq!(suffix("ends."), "");
        assert_eq!(suffix("plain"), "");
    }

    #[test]
    fn a_repeated_root_property_keeps_its_last_value() {
        let css = "--colour-ink: #111111; --COLOUR-INK: #EEEEEE ;";
        assert_eq!(
            css_block_properties(css),
            [("--colour-ink".to_owned(), "#eeeeee".to_owned())]
        );
        assert!(css_block_properties("not a property").is_empty());
    }

    const OLED: &str = ":root {
        color-scheme: dark;
        --colour-canvas: #000000;
        --colour-ink: #ffffff;
        --colour-ink-soft: #cccccc;
        --colour-alert: #ff6666;
        --colour-stamp: #990024;
        --colour-stamp-strong: #66023c;
        --colour-stroke: #e7162f;
        --colour-pass: #0f4b32;
        --colour-on-stamp: #e5e4e2;
        --text-display: clamp(2rem, 5vw, 4rem);
    }";

    #[test]
    fn oled_tokens_pass_and_name_each_broken_rule() {
        assert_eq!(check_oled_tokens(OLED), Vec::<String>::new());
        let scheme = format!("{OLED}\n@media (prefers-color-scheme: light) {{ }}");
        assert_eq!(
            check_oled_tokens(&scheme),
            ["OLED theme must not contain a prefers-color-scheme override"]
        );
        let alert = OLED.replace("--colour-alert: #ff6666", "--colour-alert: red");
        assert_eq!(
            check_oled_tokens(&alert),
            ["--colour-alert must be a six-digit colour"]
        );
        let display = OLED.replace("clamp(2rem", "clamp(3rem");
        assert_eq!(
            check_oled_tokens(&display),
            ["display type minimum must fit the 320px viewport"]
        );
        let unclamped = OLED.replace("clamp(2rem, 5vw, 4rem)", "3rem");
        assert_eq!(
            check_oled_tokens(&unclamped),
            ["display type minimum must fit the 320px viewport"]
        );
    }

    #[test]
    fn baseline_keys_iterate_as_python_does() {
        let baseline = pyjson::loads(r#"{"list": ["a", 1], "text": "ab", "number": 2}"#).unwrap();
        assert_eq!(
            baseline_keys(&baseline, "list"),
            Ok(vec![Json::str_obj("a"), pyjson::loads("1").unwrap()])
        );
        assert_eq!(
            baseline_keys(&baseline, "text"),
            Ok(vec![Json::str_obj("a"), Json::str_obj("b")])
        );
        assert_eq!(
            baseline_keys(&baseline, "number"),
            Err("TypeError: 'int' object is not iterable".into())
        );
        assert_eq!(baseline_keys(&baseline, "absent"), Ok(vec![]));
    }

    #[test]
    fn text_alternate_swaps_the_suffix_and_refuses_an_empty_name() {
        assert_eq!(
            text_alternate("guides/./tax.html"),
            Ok("guides/tax.txt".into())
        );
        assert_eq!(text_alternate("/a//b.html"), Ok("/a/b.txt".into()));
        assert_eq!(text_alternate("readme"), Ok("readme.txt".into()));
        assert_eq!(
            text_alternate(""),
            Err("ValueError: PosixPath('.') has an empty name".into())
        );
        assert_eq!(
            text_alternate("/"),
            Err("ValueError: PosixPath('/') has an empty name".into())
        );
    }

    #[test]
    fn document_delivery_refuses_a_non_string_page_key() {
        let root =
            Path::new(env!("OUT_DIR")).join(format!("site-tools-design-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("assets/charts")).unwrap();
        for rel in VERSIONED_ASSETS {
            std::fs::write(root.join(rel), "a{}").unwrap();
        }
        std::fs::write(
            root.join(JEKYLL_CONFIG),
            format!("asset_version: \"{}\"\n", asset_version(&root).unwrap()),
        )
        .unwrap();
        let baseline = pyjson::loads(r#"{"json_ld": [["index.html"]]}"#).unwrap();
        let result = check_document_delivery(&root, &baseline);
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(result, Err("TypeError: unhashable type: 'list'".into()));
    }

    // Windows paths as pathlib's as_posix reports them, measured by the Windows
    // coverage run.
    #[cfg(windows)]
    #[test]
    fn windows_reports_and_derives_paths_with_forward_slashes() {
        assert_eq!(
            text_alternate(r"guides\tax.html"),
            Ok("guides/tax.txt".into())
        );
        let dir = Path::new(env!("OUT_DIR"))
            .join(format!("site-tools-design-win-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let page = dir.join("page.html");
        std::fs::write(
            &page,
            r#"<script type="application/ld+json">{"a": }</script>"#,
        )
        .unwrap();
        let result = json_ld_digests(&page);
        std::fs::remove_dir_all(&dir).unwrap();
        let (digests, failures) = result.unwrap();
        assert!(digests.is_empty());
        let shown = format!("invalid JSON-LD block 1: {}: ", posix(&page));
        assert!(!shown.contains('\\'), "{shown}");
        assert_eq!(failures.len(), 1);
        assert!(failures[0].starts_with(&shown), "{failures:?}");
    }

    #[test]
    fn banned_screen_maps_the_letters_ignorecase_folds() {
        assert!(banned_screen("a \u{17f}eamless flow"));
        assert!(banned_screen("unloc\u{212a} it"));
        assert!(banned_screen("del\u{131}ve? no: delve"));
        assert!(!banned_screen("plain, careful words"));
    }
}
