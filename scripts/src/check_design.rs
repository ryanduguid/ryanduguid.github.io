// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Protect the site's factual surface and shipped design assets.
use crate::favicon_render::{self, RenderError};
use crate::html::unescape;
use crate::htmlparser::{self, Event};
use crate::py;
use crate::pyjson::{self, Dump, Json};
use crate::pyobj::type_name;
use crate::pyre::{self, I, M, S, re};
use crate::pytime;
use crate::seo_core as core;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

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
pub const CANARY_TXT: &str = ".well-known/canary.txt";
const CANARY_TXT_FALLBACK: &str = "canary.txt";
const CANARY_PGP_KEY: &str = ".well-known/pgp-key.txt";
const CANARY_DATA: &str = "_data/canary.yml";
const CANARY_ALIVE_ART: &str = "_includes/canary-alive.txt";
const CANARY_DEAD_ART: &str = "_includes/canary-dead.txt";
const CANARY_CANONICAL_PRIMARY: &str = "https://duguid.com.au/.well-known/canary.txt";
const CANARY_CANONICAL_FALLBACK: &str = "https://duguid.com.au/canary.txt";
const CANARY_SIGNING_KEY: &str = "https://duguid.com.au/.well-known/pgp-key.txt";
const CANARY_POLICY: &str = "https://duguid.com.au/canary/";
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
    ("index.html", "home-register__lead"),
    ("tools/index.html", "article-header"),
    ("evidence/index.html", "article-header"),
];
// Pattern.fullmatch: anchored at both ends, so a final newline cannot satisfy the end.
const OPENING_REVIEW_DATE_PATTERN: &str =
    r"\ALast reviewed (?P<date>\d{1,2} [A-Z][a-z]+ \d{4})\.\Z";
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
    static FALLBACK: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(r"<(script|style|template)\b[^>]*>.*?</\1>", I | S));
    let without_comments = core::strip_comments_linear(raw_html);
    core::strip_tag_blocks_linear(
        &without_comments,
        &["script", "style", "template"],
        true,
        &FALLBACK,
    )
    .into_owned()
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
    if favicon_render::local(&favicon_render::tag(svg)) != "svg"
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
        .any(|e| favicon_render::local(&favicon_render::tag(*e)) == "text")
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

/// The block's properties by lowercased name; a repeated name keeps its last value.
fn css_block_properties(block: &str) -> HashMap<String, String> {
    re(PROPERTY_PATTERN, 0)
        .findall_groups(block)
        .iter()
        .map(|groups| {
            (
                groups[0].to_lowercase(),
                py::strip(&groups[1]).to_lowercase(),
            )
        })
        .collect()
}

fn token_get<'a>(properties: &'a HashMap<String, String>, name: &str) -> Option<&'a str> {
    properties.get(name).map(String::as_str)
}

fn relative_luminance(colour: &str) -> f64 {
    let value = colour.strip_prefix('#').unwrap_or(colour);
    let [r, g, b] = [0, 2, 4].map(|i| {
        let c = f64::from(u8::from_str_radix(&value[i..i + 2], 16).unwrap_or(0)) / 255.0;
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    });
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

fn contrast_ratio(first: &str, second: &str) -> f64 {
    let (a, b) = (relative_luminance(first), relative_luminance(second));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

fn six_digit(value: &str) -> bool {
    pyre::fullmatch(r"#[0-9a-f]{6}", 0, value)
}

fn check_contrast_tokens(
    properties: &HashMap<String, String>,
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
    properties: &HashMap<String, String>,
    expected: &[(&str, &str)],
    failures: &mut Vec<String>,
) {
    for &(token, colour) in expected {
        if token_get(properties, token) != Some(colour) {
            failures.push(format!("{token} must be {colour}"));
        }
    }
}

fn check_on_stamp_contrast(properties: &HashMap<String, String>, failures: &mut Vec<String>) {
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
    properties: &HashMap<String, String>,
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

#[derive(Default)]
struct CharSet {
    ascii: u128,
    unicode: BTreeSet<u32>,
}

impl CharSet {
    fn push_str(&mut self, text: &str) {
        for c in text.chars() {
            let cp = c as u32;
            if cp > 31 {
                if cp < 128 {
                    self.ascii |= 1u128 << cp;
                } else {
                    self.unicode.insert(cp);
                }
            }
        }
    }

    fn merge(&mut self, other: CharSet) {
        self.ascii |= other.ascii;
        self.unicode.extend(other.unicode);
    }

    fn into_btree(self) -> BTreeSet<u32> {
        let mut out = self.unicode;
        for cp in 32u32..128 {
            if (self.ascii >> cp) & 1 != 0 {
                out.insert(cp);
            }
        }
        out
    }
}

fn symbol_markups() -> Vec<String> {
    std::iter::once('\u{3bb}')
        .chain(crate::effective_life_pages::SYMBOLS)
        .map(|sign| format!("{SYMBOL_OPEN}{sign}</span>"))
        .collect()
}

fn record_page_font_chars(
    rel: &str,
    raw: &str,
    raw_text: &str,
    markups: &[String],
    chars: &mut CharSet,
) -> bool {
    let has_symbol = raw.contains(SYMBOL_OPEN);
    let is_effective = crate::effective_life_pages::is_page(rel);
    if !has_symbol && !is_effective {
        chars.push_str(raw_text);
        if core::contains_ascii_ci(raw, b"<script") {
            for script in script_contents(raw) {
                chars.push_str(&script);
            }
        }
        return false;
    }
    let shown: std::borrow::Cow<'_, str> = if has_symbol {
        std::borrow::Cow::Owned(
            markups
                .iter()
                .fold(raw.to_owned(), |text, markup| text.replace(markup, "")),
        )
    } else {
        std::borrow::Cow::Borrowed(raw)
    };
    if is_effective {
        // These pages quote the determination in their head and structured data too,
        // which no web font draws; only the body is rendered text.
        let body = shown
            .find("<body>")
            .map_or(shown.as_ref(), |at| &shown[at..]);
        chars.push_str(&core::raw_text(body));
    } else {
        chars.push_str(&core::raw_text(&shown));
        if core::contains_ascii_ci(raw, b"<script") {
            for script in script_contents(raw) {
                chars.push_str(&script);
            }
        }
    }
    has_symbol
}

fn check_font_delivery_with_chars(
    root: &Path,
    tokens_css: &str,
    mut required_chars: CharSet,
    uses_symbol_font: bool,
) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    let faces = re(FONT_FACE_PATTERN, S | I).findall(tokens_css);
    if uses_symbol_font {
        check_symbol_font(root, tokens_css, &mut failures)?;
    }
    for script in rglob_text(&root.join("assets"), ".mjs")? {
        required_chars.push_str(&script);
    }
    let required = required_chars.into_btree();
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

pub fn check_font_delivery(root: &Path, tokens_css: &str) -> Result<Vec<String>, String> {
    let markups = symbol_markups();
    let mut chars = CharSet::default();
    let mut uses_symbol_font = false;
    for path in core::html_files(root) {
        let rel = core::rel(&path, root);
        let raw = crate::read(&path)?;
        let raw_text = core::raw_text(&raw);
        uses_symbol_font |= record_page_font_chars(&rel, &raw, &raw_text, &markups, &mut chars);
    }
    check_font_delivery_with_chars(root, tokens_css, chars, uses_symbol_font)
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
    baseline.get(key).map_or(Ok(vec![]), crate::pyobj::iterate)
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
    let reformed_file = root.join("assets").join("reformed-agent.css");
    let reformed_css = if reformed_file.is_file() {
        crate::read(&reformed_file)?
    } else {
        String::new()
    };
    for (name, css) in [
        ("assets/site.css", &site_css),
        ("assets/reformed-agent.css", &reformed_css),
    ] {
        if re(r"@import\b", I).is_match(css) {
            failures.push(format!(
                "{name}: token import creates a serial request chain"
            ));
        }
    }
    let combined = format!("{site_css}\n{reformed_css}\n{tokens_css}").to_lowercase();
    for pattern in BANNED_CSS_PATTERNS {
        if combined.contains(pattern) {
            failures.push(format!("banned CSS pattern {pattern}"));
        }
    }
    let mut colours =
        re(RAW_COLOUR_PATTERN, I).findall(&format!("{site_css}\n{reformed_css}").to_lowercase());
    colours.sort();
    colours.dedup();
    for colour in colours {
        failures.push(format!("raw colour outside assets/tokens.css: {colour}"));
    }
    if !re(r"\bbody\s*\{[^}]*\boverflow-wrap\s*:\s*anywhere\s*;", S | I).is_match(&site_css) {
        failures.push("body must wrap unbroken identifiers at the 320px boundary".into());
    }
    let transitions =
        re(r"\btransition\s*:\s*(.*?);", S | I).findall(&format!("{site_css}\n{reformed_css}"));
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
    let uncommented = re(r"/\*.*?\*/", S).sub("", &format!("{site_css}\n{reformed_css}"));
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
fn copy_surfaces_with(
    raw_html: &str,
    visible_text: String,
    json_ld_joined: String,
) -> Vec<(&'static str, String)> {
    static META_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(META_CONTENT_PATTERN, I));
    let meta = if core::contains_ascii_ci(raw_html, b"<meta") {
        META_RE
            .findall(raw_html)
            .iter()
            .map(|v| unescape(v))
            .collect::<Vec<_>>()
            .join(" ")
    } else {
        String::new()
    };
    vec![
        ("visible", visible_text),
        ("meta", meta),
        ("JSON-LD", json_ld_joined),
    ]
}

fn json_ld_joined(raw_html: &str, rel: &str) -> String {
    let mut strings = Vec::new();
    for block in core::json_ld_blocks(raw_html, rel, &mut Vec::new()) {
        json_ld_strings(&block, &mut strings);
    }
    strings.join(" ")
}

fn copy_surfaces(raw_html: &str, rel: &str) -> Vec<(&'static str, String)> {
    copy_surfaces_with(
        raw_html,
        core::raw_text(raw_html),
        json_ld_joined(raw_html, rel),
    )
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
    static LI_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(r"<li>.*?</li>", S));
    let Some(start) = html.find("<section id=\"every-life\">") else {
        return html.into();
    };
    let end = html[start..]
        .find("</section>")
        .map_or(html.len(), |i| start + i);
    let list = LI_RE.sub(" ", &html[start..end]);
    format!("{}{list}{}", &html[..start], &html[end..]).into()
}

/// Where one page breaks the copy rules: banned phrases and decorative emoji.
pub fn page_copy_failures(rel: &str, html: &str) -> Vec<String> {
    surface_copy_failures(rel, copy_surfaces(html, rel))
}

fn surface_copy_failures<S: AsRef<str>>(rel: &str, surfaces: Vec<(S, String)>) -> Vec<String> {
    static BANNED_RES: LazyLock<[(&'static str, std::sync::Arc<crate::pyre::Re>); 79]> =
        LazyLock::new(|| BANNED_VISIBLE_PATTERNS.map(|(label, pattern)| (label, re(pattern, I))));
    static EMOJI_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(EMOJI_PATTERN, 0));
    let mut failures = Vec::new();
    for (surface, text) in surfaces {
        let surface = surface.as_ref();
        // The measure's official title, whose words these rules do not govern.
        let text = text.replace("Innovative Business CGT Concession", " ");
        if banned_screen(&text) {
            for (label, pattern) in BANNED_RES.iter() {
                if pattern.is_match(&text) {
                    failures.push(format!(
                        "{rel}: banned {surface} phrase {}",
                        py::repr_str(label)
                    ));
                }
            }
        }
        if surface == "visible" && EMOJI_RE.is_match(&text) {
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

fn fictional_surfaces_with(
    html: &str,
    reusable_raw_text: Option<&str>,
    json_ld_joined: String,
) -> Vec<(&'static str, String)> {
    static CODE_PRE_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(r"<(code|pre)\b[^>]*>.*?</\1>", I | S));
    static ACCESSIBLE_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(ACCESSIBLE_NAME_PATTERN, I));
    static DESC_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(DESCRIPTION_META_PATTERN, I));
    static IMG_DESC_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(IMAGE_DESCRIPTION_META_PATTERN, I));
    let has_code_or_pre =
        core::contains_ascii_ci(html, b"<code") || core::contains_ascii_ci(html, b"<pre");
    let prose = if has_code_or_pre {
        core::strip_tag_blocks_linear(html, &["code", "pre"], true, &CODE_PRE_RE)
    } else {
        std::borrow::Cow::Borrowed(html)
    };
    let visible = match (prose.as_ref() == html, reusable_raw_text) {
        (true, Some(text)) => text.to_owned(),
        _ => core::raw_text(&prose),
    };
    let values = |pattern: &crate::pyre::Re, source: &str| {
        pattern
            .findall(source)
            .iter()
            .map(|v| unescape(v))
            .collect::<Vec<_>>()
            .join(" ")
    };
    vec![
        ("visible", visible),
        ("accessible name", values(&ACCESSIBLE_RE, &prose)),
        ("description", values(&DESC_RE, html)),
        ("image description", values(&IMG_DESC_RE, html)),
        ("JSON-LD", json_ld_joined),
    ]
}

fn fictional_surfaces(html: &str, rel: &str) -> Vec<(&'static str, String)> {
    fictional_surfaces_with(html, None, json_ld_joined(html, rel))
}

fn fictional_surface_failures(rel: &str, surfaces: Vec<(&str, String)>) -> Vec<String> {
    static INVENTED_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(INVENTED_DATA_PATTERN, I));
    let mut failures = Vec::new();
    for (surface, text) in surfaces {
        let mut words: Vec<String> = INVENTED_RE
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

fn release_header_regex() -> &'static crate::pyre::Re {
    static RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
        LazyLock::new(|| re(r#"class="(?:article|calculator)-header\b"#, 0));
    &RE
}

/// A tool page states its current release once before its first section;
/// pins and release history sit under the section they describe.
pub fn check_release_statements(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    for path in core::html_files(root) {
        let rel = core::rel(&path, root);
        if !rel.starts_with("tools/") {
            continue;
        }
        let html = crate::read(&path)?;
        if !release_header_regex().is_match(&html) {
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
        let visible = re(OPENING_REVIEW_DATE_PATTERN, 0)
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

/// Assets whose URLs carry `asset_version`, in digest order.
pub const VERSIONED_ASSETS: [&str; 11] = [
    "assets/tokens.css",
    "assets/site.css",
    "assets/reformed-agent.css",
    "assets/charts/loader.mjs",
    "assets/charts/bklit-charts.css",
    "assets/charts/bklit-charts.mjs",
    "assets/accounting-pages.css",
    "assets/depreciation-rates.css",
    "assets/theme-boot.mjs",
    "assets/view-mode.mjs",
    "assets/accounting-pages.mjs",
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

struct DeliveryContext<'a> {
    tokens_link: String,
    site_link: String,
    accounting_link: String,
    csp: String,
    calculator_csp: String,
    indexable: std::collections::HashSet<String>,
    styled: Vec<String>,
    root: &'a Path,
}

enum DeliveryState<'a> {
    Ready(DeliveryContext<'a>),
    Missing(String),
}

impl<'a> DeliveryContext<'a> {
    fn from_root(
        root: &'a Path,
        baseline: &Json,
        html_paths: &[PathBuf],
    ) -> Result<DeliveryState<'a>, String> {
        let (tokens_link, site_link) = match stylesheet_links(root)? {
            Ok(links) => links,
            Err(message) => return Ok(DeliveryState::Missing(message)),
        };
        let accounting_link = site_link.replace("site.css", "accounting-pages.css");
        let mut indexable = std::collections::HashSet::new();
        let mut styled = Vec::new();
        for key in baseline_keys(baseline, "json_ld")? {
            match key {
                Json::Str(s) => {
                    styled.push(s.clone());
                    indexable.insert(s);
                }
                other => {
                    return Err(format!(
                        "TypeError: unhashable type: '{}'",
                        type_name(&other)
                    ));
                }
            }
        }
        styled.push("404.html".into());
        // The effective life pages are not pinned in the baseline, as the generator owns
        // their structured data, but they are delivered like every other page.
        styled.extend(
            html_paths
                .iter()
                .map(|path| core::rel(path, root))
                .filter(|rel| {
                    crate::effective_life_pages::is_page(rel)
                        || rel == crate::site_contracts::EMBED_REL
                }),
        );
        styled.sort();
        styled.dedup();
        Ok(DeliveryState::Ready(Self {
            tokens_link,
            site_link,
            accounting_link,
            csp: CSP_META.to_owned(),
            calculator_csp: calculator_csp_meta(),
            indexable,
            styled,
            root,
        }))
    }

    fn check_page(&self, rel: &str, raw: &str, failures: &mut Vec<String>) -> Result<(), String> {
        static HEAD_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
            LazyLock::new(|| re(HEAD_PATTERN, S | I));
        static FOOTER_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
            LazyLock::new(|| re(FOOTER_PATTERN, S | I));
        static SCRIPT_OPEN_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
            LazyLock::new(|| re(SCRIPT_OPEN_PATTERN, I));
        static SRC_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
            LazyLock::new(|| re(r"\bsrc\s*=", I));
        static JSON_LD_RE: LazyLock<std::sync::Arc<crate::pyre::Re>> =
            LazyLock::new(|| re(JSON_LD_TYPE_PATTERN, I));

        let heads = HEAD_RE.findall(raw);
        let footers = FOOTER_RE.findall(raw);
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
        let token_at = find(&head, &self.tokens_link);
        let site_at = find(&head, &self.site_link);
        if count(raw, &self.tokens_link) != 1
            || count(raw, &self.site_link) != 1
            || count(&head, &self.tokens_link) != 1
            || count(&head, &self.site_link) != 1
            || token_at > site_at
        {
            failures.push(format!(
                "{rel}: expected one tokens stylesheet before site stylesheet"
            ));
        }
        if raw.contains("/assets/accounting-pages.css")
            && (count(raw, &self.accounting_link) != 1 || count(&head, &self.accounting_link) != 1)
        {
            failures.push(format!(
                "{rel}: expected one versioned accounting stylesheet: {}",
                self.accounting_link
            ));
        }
        if rel != crate::site_contracts::EMBED_REL
            && (count(raw, LLMS_VISIBLE) != 1 || count(&footer, LLMS_VISIBLE) != 1)
        {
            failures.push(format!(
                "{rel}: expected one visible machine-readable index link"
            ));
        }
        if self.indexable.contains(rel) {
            let alternate = format!(
                "<link rel=\"alternate\" type=\"text/plain\" href=\"https://duguid.com.au/{}\" />",
                text_alternate(rel)?
            );
            if count(raw, &alternate) != 1 || count(&head, &alternate) != 1 {
                failures.push(format!(
                    "{rel}: expected one page-specific plain-text alternate link"
                ));
            }
        }
        let meta = if rel == "tools/coal-lsl-levy/index.html" {
            &self.calculator_csp
        } else {
            &self.csp
        };
        if count(raw, meta) != 1 || count(&head, meta) != 1 {
            failures.push(format!(
                "{rel}: expected one Content Security Policy meta tag"
            ));
        }
        for link in GOOGLE_FAVICON_LINKS {
            if count(raw, link) != 1 || count(&head, link) != 1 {
                failures.push(format!("{rel}: expected one favicon link: {link}"));
            }
        }
        for face in FONT_FACES {
            let preload = font_preload(face);
            let at = find(&head, &preload);
            if count(raw, &preload) != 1 || at < 0 || at > token_at {
                failures.push(format!(
                    "{rel}: expected the {face} preload before the tokens stylesheet"
                ));
            }
        }
        if core::contains_ascii_ci(raw, b"<script") || raw.contains('\u{017f}') {
            for attributes in SCRIPT_OPEN_RE.findall(raw) {
                if SRC_RE.is_match(&attributes) || JSON_LD_RE.is_match(&attributes) {
                    continue;
                }
                failures.push(format!("{rel}: must not carry inline script"));
                break;
            }
        }
        Ok(())
    }

    fn check_proof_assets(&self, failures: &mut Vec<String>) -> Result<(), String> {
        // The Coal LSL proof left the homepage on 4 November 2026; its published
        // images keep their URLs, format and budget, and the capture tests keep
        // them matching the calculator.
        for asset in [PROOF_ASSET, PROOF_MOBILE_ASSET] {
            let path = site_path(self.root, asset);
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
        Ok(())
    }
}

pub fn check_document_delivery(root: &Path, baseline: &Json) -> Result<Vec<String>, String> {
    let html_paths = core::html_files(root);
    let context = match DeliveryContext::from_root(root, baseline, &html_paths)? {
        DeliveryState::Ready(context) => context,
        DeliveryState::Missing(message) => return Ok(vec![message]),
    };
    let mut failures = Vec::new();
    for rel in &context.styled {
        let path = site_path(root, rel);
        if !path.is_file() {
            failures.push(format!("styled page missing: {rel}"));
            continue;
        }
        let raw = crate::read(&path)?;
        context.check_page(rel, &raw, &mut failures)?;
    }
    context.check_proof_assets(&mut failures)?;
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

fn yaml_scalar(text: &str, key: &str) -> Option<String> {
    let pattern = format!(r#"^{key}:\s*["']?([^"'\r\n]+?)["']?\s*$"#);
    re(&pattern, M).search(text).map(|m| m[1].trim().to_owned())
}

fn check_ascii_art(root: &Path, rel: &str, failures: &mut Vec<String>) -> Result<String, String> {
    let path = site_path(root, rel);
    if !path.is_file() {
        failures.push(format!("{rel}: canary ASCII art missing"));
        return Ok(String::new());
    }
    let text = crate::read(&path)?;
    if text.trim().is_empty()
        || !text
            .bytes()
            .all(|b| b == b'\n' || (0x20..=0x7e).contains(&b))
    {
        failures.push(format!(
            "{rel}: must contain non-empty printable ASCII only"
        ));
    }
    Ok(text)
}

fn field_values<'a>(body: &'a str, name: &str) -> Vec<&'a str> {
    let prefix = format!("{name}:");
    body.lines()
        .filter_map(|line| line.strip_prefix(&prefix).map(str::trim))
        .collect()
}

fn single_field(body: &str, name: &str) -> Option<String> {
    let vals = field_values(body, name);
    (vals.len() == 1 && !vals[0].is_empty()).then(|| vals[0].to_owned())
}

fn parse_calendar_date(value: &str) -> Option<i128> {
    if !re(r"^\d{4}-\d{2}-\d{2}$", 0).is_match(value) {
        return None;
    }
    pytime::datetime_fromisoformat(&format!("{value}T00:00:00+00:00"))
        .and_then(|when| when.utc_micros())
}

fn month_name(month: u32) -> Option<&'static str> {
    const MONTHS: [&str; 12] = [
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
    MONTHS.get(month.checked_sub(1)? as usize).copied()
}

fn format_au_long_date(iso: &str) -> Option<String> {
    parse_calendar_date(iso)?;
    let year: u32 = iso[0..4].parse().ok()?;
    let month: u32 = iso[5..7].parse().ok()?;
    let day: u32 = iso[8..10].parse().ok()?;
    Some(format!("{day} {} {year}", month_name(month)?))
}

fn days_to_ymd(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (y + i64::from(m <= 2), m, d)
}

fn format_day_au(days: i64) -> Option<String> {
    let (year, month, day) = days_to_ymd(days);
    Some(format!("{day} {} {year}", month_name(month)?))
}

fn expires_long_matches(expires_iso: &str, expires_long: &str) -> bool {
    let Some(utc_us) = pytime::datetime_fromisoformat(&expires_iso.replace('Z', "+00:00"))
        .and_then(|when| when.utc_micros())
    else {
        return false;
    };
    const DAY_US: i128 = 86_400_000_000;
    const HOUR_US: i128 = 3_600_000_000;
    let utc_match = format_day_au(utc_us.div_euclid(DAY_US) as i64)
        .is_some_and(|d| expires_long == format!("{d} (UTC)"));
    let aedt_us = utc_us + 11 * HOUR_US;
    let aedt_match = aedt_us.rem_euclid(DAY_US) == 0
        && format_day_au((aedt_us.div_euclid(DAY_US) - 1) as i64)
            .is_some_and(|d| expires_long == format!("{d} (end of day AEDT)"));
    let aest_us = utc_us + 10 * HOUR_US;
    let aest_match = aest_us.rem_euclid(DAY_US) == 0
        && format_day_au((aest_us.div_euclid(DAY_US) - 1) as i64)
            .is_some_and(|d| expires_long == format!("{d} (end of day AEST)"));
    utc_match || aedt_match || aest_match
}

fn has_invalid_or_duplicate_yaml_keys(yaml: &str) -> bool {
    let mut seen = BTreeSet::new();
    for line in yaml.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some((key, _)) = line.split_once(':') else {
            return true;
        };
        if key.is_empty()
            || !key.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
            || !seen.insert(key.to_owned())
        {
            return true;
        }
    }
    false
}

fn normalised_comment_prose(body: &str) -> String {
    body.lines()
        .filter_map(|line| line.strip_prefix('#'))
        .flat_map(str::split_whitespace)
        .collect::<Vec<_>>()
        .join(" ")
}

fn format_fingerprint(compact: &str) -> String {
    compact
        .as_bytes()
        .chunks(4)
        .filter_map(|c| std::str::from_utf8(c).ok())
        .collect::<Vec<_>>()
        .join(" ")
}

fn extract_cleartext_body(text: &str) -> Result<&str, &'static str> {
    let start = "-----BEGIN PGP SIGNED MESSAGE-----\n";
    let sig_start = "\n-----BEGIN PGP SIGNATURE-----\n";
    let sig_end = "\n-----END PGP SIGNATURE-----";
    if text.trim_start().len() != text.len() || !text.starts_with(start) {
        return Err("must begin with OpenPGP cleartext header with no leading text");
    }
    let Some((header, rest)) = text[start.len()..].split_once("\n\n") else {
        return Err("missing blank line after OpenPGP armor header");
    };
    let header_lines: Vec<&str> = header
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if header_lines != ["Hash: SHA512"] {
        return Err("OpenPGP armor header must declare only Hash: SHA512");
    }
    let Some((body, sig_tail)) = rest.split_once(sig_start) else {
        return Err("missing OpenPGP signature block");
    };
    if body.contains("-----BEGIN PGP") {
        return Err("signed body must not contain nested OpenPGP armor markers");
    }
    let Some((_, trailing)) = sig_tail.split_once(sig_end) else {
        return Err("missing OpenPGP signature end marker");
    };
    if !trailing.trim().is_empty() {
        return Err("must not contain unsigned text after OpenPGP signature");
    }
    Ok(body)
}

fn check_canary_pgp_key(root: &Path, failures: &mut Vec<String>) -> Result<(), String> {
    let pgp_key = site_path(root, CANARY_PGP_KEY);
    if !pgp_key.is_file() {
        failures.push(format!("{CANARY_PGP_KEY}: signing public key missing"));
        return Ok(());
    }
    let key_text = crate::read(&pgp_key)?;
    if !key_text.contains("-----BEGIN PGP PUBLIC KEY BLOCK-----")
        || !key_text.contains("-----END PGP PUBLIC KEY BLOCK-----")
        || key_text.contains("PRIVATE KEY")
    {
        failures.push(format!(
            "{CANARY_PGP_KEY}: must contain only an ASCII-armored PGP public key block"
        ));
    }
    Ok(())
}

struct CanaryFields {
    status: String,
    scope: Option<String>,
    coverage_start: Option<String>,
    statement_date: Option<String>,
    expires: Option<String>,
    signing_key: Option<String>,
    fingerprint: Option<String>,
    triggered_date: Option<String>,
}

fn check_triggered_date(
    body: &str,
    status: &str,
    stmt_ts: Option<i128>,
    failures: &mut Vec<String>,
) -> Option<String> {
    let trig_vals = field_values(body, "Triggered-Date");
    if status != "triggered" {
        if !trig_vals.is_empty() {
            failures.push(format!(
                "{CANARY_TXT}: alive canary must not carry Triggered-Date"
            ));
        }
        return None;
    }
    let val = (trig_vals.len() == 1 && !trig_vals[0].is_empty()).then(|| trig_vals[0].to_owned());
    let ts = val.as_deref().and_then(parse_calendar_date);
    if ts.is_none() {
        failures.push(format!(
            "{CANARY_TXT}: triggered canary must carry one valid Triggered-Date"
        ));
    } else if stmt_ts.is_some() && ts < stmt_ts {
        failures.push(format!(
            "{CANARY_TXT}: Triggered-Date must not precede Statement-Date"
        ));
    }
    val
}

fn check_canary_expires(
    body: &str,
    status: &str,
    stmt_ts: Option<i128>,
    failures: &mut Vec<String>,
) -> Option<String> {
    let expires = single_field(body, "Expires");
    match expires.as_deref() {
        None => failures.push(format!(
            "{CANARY_TXT}: must carry exactly one Expires field"
        )),
        Some(exp) => match pytime::datetime_fromisoformat(&exp.replace('Z', "+00:00")) {
            None => failures.push(format!(
                "{CANARY_TXT}: Expires must be an RFC 3339 timestamp"
            )),
            Some(when) => match when.utc_micros() {
                None => failures.push(format!("{CANARY_TXT}: Expires must carry a timezone")),
                Some(exp_ts) if status == "alive" && stmt_ts.is_some_and(|s| exp_ts < s) => {
                    failures.push(format!(
                        "{CANARY_TXT}: Expires must not precede Statement-Date"
                    ));
                }
                Some(_) => {}
            },
        },
    }
    expires
}

fn check_canary_prose_dates(
    body: &str,
    status: &str,
    cov: Option<&str>,
    stmt: Option<&str>,
    failures: &mut Vec<String>,
) {
    let prose_text = normalised_comment_prose(body);
    let positive_phrase = "have not received any ato-initiated written or oral communication";
    if status == "triggered" {
        if prose_text.to_ascii_lowercase().contains(positive_phrase) {
            failures.push(format!(
                "{CANARY_TXT}: triggered canary must remove the positive attestation prose"
            ));
        }
        return;
    }
    let (Some(c), Some(s)) = (cov, stmt) else {
        return;
    };
    let (Some(c_long), Some(s_long)) = (format_au_long_date(c), format_au_long_date(s)) else {
        return;
    };
    let header = format!("Attestation ({c} to {s}):");
    let range = format!("From {c_long} to {s_long}");
    if status == "alive"
        && (!prose_text.contains(&header)
            || !prose_text.contains(&range)
            || !prose_text.to_ascii_lowercase().contains(positive_phrase))
    {
        failures.push(format!(
            "{CANARY_TXT}: alive attestation prose dates must match Coverage-Start and Statement-Date"
        ));
    }
}

fn check_canary_dates(
    body: &str,
    status: &str,
    failures: &mut Vec<String>,
) -> (
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
) {
    let cov = single_field(body, "Coverage-Start");
    let stmt = single_field(body, "Statement-Date");
    let cov_ts = cov.as_deref().and_then(parse_calendar_date);
    let stmt_ts = stmt.as_deref().and_then(parse_calendar_date);
    if cov_ts.is_none() || stmt_ts.is_none() {
        failures.push(format!(
            "{CANARY_TXT}: must carry valid YYYY-MM-DD Coverage-Start and Statement-Date"
        ));
    } else if cov_ts > stmt_ts {
        failures.push(format!(
            "{CANARY_TXT}: Coverage-Start must not be after Statement-Date"
        ));
    }
    check_canary_prose_dates(body, status, cov.as_deref(), stmt.as_deref(), failures);
    let trig = check_triggered_date(body, status, stmt_ts, failures);
    let expires = check_canary_expires(body, status, stmt_ts, failures);
    (cov, stmt, trig, expires)
}

fn check_canary_required_scalars(
    body: &str,
    failures: &mut Vec<String>,
) -> (Option<String>, Option<String>) {
    let signing_key = single_field(body, "Signing-Key");
    let scope = single_field(body, "Scope");
    let policy = single_field(body, "Policy");
    let lang = single_field(body, "Preferred-Languages");
    for (name, actual, expected) in [
        ("Signing-Key", signing_key.as_deref(), CANARY_SIGNING_KEY),
        ("Policy", policy.as_deref(), CANARY_POLICY),
        ("Preferred-Languages", lang.as_deref(), "en"),
        ("Scope", scope.as_deref(), "ato-initiated-correspondence"),
    ] {
        if actual != Some(expected) {
            failures.push(format!(
                "{CANARY_TXT}: must carry exactly one {name}: {expected}"
            ));
        }
    }
    (signing_key, scope)
}

fn check_canary_fields(body: &str, failures: &mut Vec<String>) -> CanaryFields {
    let canonical = field_values(body, "Canonical");
    if canonical.len() != 2
        || !canonical.contains(&CANARY_CANONICAL_PRIMARY)
        || !canonical.contains(&CANARY_CANONICAL_FALLBACK)
    {
        failures.push(format!(
            "{CANARY_TXT}: must declare exactly the two canonical URLs"
        ));
    }
    let contacts = field_values(body, "Contact");
    if contacts.is_empty() || contacts.iter().any(|v| v.is_empty()) {
        failures.push(format!("{CANARY_TXT}: must name at least one Contact"));
    }
    let (signing_key, scope) = check_canary_required_scalars(body, failures);
    let fingerprint = single_field(body, "Signing-Fingerprint").and_then(|v| {
        re(r"^openpgp4fpr:([0-9A-F]{40})$", 0)
            .search(&v)
            .map(|m| m[1].to_owned())
    });
    if fingerprint.is_none() {
        failures.push(format!(
            "{CANARY_TXT}: must carry one 40-hex Signing-Fingerprint openpgp4fpr URI"
        ));
    }
    let status = match single_field(body, "Status").as_deref() {
        Some("alive") => "alive".to_owned(),
        Some("triggered") => "triggered".to_owned(),
        _ => {
            failures.push(format!(
                "{CANARY_TXT}: must carry exactly one Status of alive or triggered"
            ));
            String::new()
        }
    };
    let (coverage_start, statement_date, triggered_date, expires) =
        check_canary_dates(body, &status, failures);
    CanaryFields {
        status,
        scope,
        coverage_start,
        statement_date,
        expires,
        signing_key,
        fingerprint,
        triggered_date,
    }
}

fn canary_yaml_matches(yaml: &str, fields: &CanaryFields) -> bool {
    if has_invalid_or_duplicate_yaml_keys(yaml) {
        return false;
    }
    let y_trig = yaml_scalar(yaml, "triggered_date").filter(|s| !s.is_empty());
    let y_trig_long = yaml_scalar(yaml, "triggered_date_long").filter(|s| !s.is_empty());
    let trig_ok = if fields.status == "triggered" {
        y_trig == fields.triggered_date
            && y_trig_long
                == fields
                    .triggered_date
                    .as_deref()
                    .and_then(format_au_long_date)
    } else {
        y_trig.is_none() && y_trig_long.is_none()
    };
    let expires_long_ok = fields
        .expires
        .as_deref()
        .zip(yaml_scalar(yaml, "expires_long").as_deref())
        .is_some_and(|(iso, long)| expires_long_matches(iso, long));
    yaml_scalar(yaml, "status").as_deref() == Some(fields.status.as_str())
        && yaml_scalar(yaml, "scope") == fields.scope
        && yaml_scalar(yaml, "coverage_start") == fields.coverage_start
        && yaml_scalar(yaml, "coverage_start_long")
            == fields
                .coverage_start
                .as_deref()
                .and_then(format_au_long_date)
        && yaml_scalar(yaml, "statement_date") == fields.statement_date
        && yaml_scalar(yaml, "statement_date_long")
            == fields
                .statement_date
                .as_deref()
                .and_then(format_au_long_date)
        && yaml_scalar(yaml, "expires") == fields.expires
        && expires_long_ok
        && yaml_scalar(yaml, "signing_key_url") == fields.signing_key
        && yaml_scalar(yaml, "signing_fingerprint_compact") == fields.fingerprint
        && yaml_scalar(yaml, "signing_fingerprint")
            == fields.fingerprint.as_deref().map(format_fingerprint)
        && trig_ok
}

fn check_canary_source_parity(
    root: &Path,
    fields: &CanaryFields,
    failures: &mut Vec<String>,
) -> Result<(), String> {
    let data_path = site_path(root, CANARY_DATA);
    if !data_path.is_file() {
        if root.join(JEKYLL_CONFIG).is_file() && root.join("Gemfile").is_file() {
            failures.push(format!(
                "{CANARY_DATA}: canary metadata missing in source tree"
            ));
        }
        return Ok(());
    }
    let yaml = crate::read(&data_path)?;
    if !canary_yaml_matches(&yaml, fields) {
        failures.push(format!(
            "{CANARY_DATA}: metadata diverges from signed {CANARY_TXT}"
        ));
    }
    let alive_art = check_ascii_art(root, CANARY_ALIVE_ART, failures)?;
    let dead_art = check_ascii_art(root, CANARY_DEAD_ART, failures)?;
    if !alive_art.is_empty() && alive_art == dead_art {
        failures.push(format!(
            "{CANARY_DEAD_ART}: dead canary art must differ from {CANARY_ALIVE_ART}"
        ));
    }
    Ok(())
}

/// Structurally validate the ATO correspondence canary endpoints, public key and source metadata parity (cryptographic signature verification runs via GnuPG in canary.test.mjs).
pub fn check_canary_txt(root: &Path) -> Result<Vec<String>, String> {
    let mut failures = Vec::new();
    check_canary_pgp_key(root, &mut failures)?;
    let primary = site_path(root, CANARY_TXT);
    let fallback = site_path(root, CANARY_TXT_FALLBACK);
    if !primary.is_file() {
        failures.push(format!("{CANARY_TXT}: canary.txt missing"));
        return Ok(failures);
    }
    let text = crate::read(&primary)?;
    if !fallback.is_file() || crate::read(&fallback)? != text {
        failures.push(format!(
            "{CANARY_TXT_FALLBACK}: must exist and match {CANARY_TXT} byte for byte"
        ));
    }
    match extract_cleartext_body(&text) {
        Err(reason) => failures.push(format!("{CANARY_TXT}: {reason}")),
        Ok(body) => {
            let fields = check_canary_fields(body, &mut failures);
            check_canary_source_parity(root, &fields, &mut failures)?;
        }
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

struct HtmlScanBatch {
    protected_counts: Vec<usize>,
    protected_texts: Vec<String>,
    font_chars: CharSet,
    uses_symbol_font: bool,
    delivery: Vec<(String, Vec<String>)>,
    copy_failures: Vec<String>,
    fictional_failures: Vec<String>,
    release_failures: Vec<String>,
}

fn scan_html_chunk(
    paths: &[PathBuf],
    root: &Path,
    protected_items: &[(String, Json)],
    protected_has_newline: bool,
    delivery_ctx: Option<&DeliveryContext<'_>>,
    styled_set: &std::collections::HashSet<&str>,
    markups: &[String],
) -> Result<HtmlScanBatch, String> {
    let mut batch = HtmlScanBatch {
        protected_counts: vec![0; protected_items.len()],
        protected_texts: Vec::new(),
        font_chars: CharSet::default(),
        uses_symbol_font: false,
        delivery: Vec::new(),
        copy_failures: Vec::new(),
        fictional_failures: Vec::new(),
        release_failures: Vec::new(),
    };
    for path in paths {
        let rel = core::rel(path, root);
        let raw = crate::read(path)?;
        let raw_text = core::raw_text(&raw);
        if protected_has_newline {
            batch.protected_texts.push(raw_text.clone());
        } else {
            for (count, (needle, _)) in batch.protected_counts.iter_mut().zip(protected_items) {
                *count += raw_text.matches(needle.as_str()).count();
            }
        }
        batch.uses_symbol_font |=
            record_page_font_chars(&rel, &raw, &raw_text, markups, &mut batch.font_chars);
        if let Some(ctx) = delivery_ctx
            && styled_set.contains(rel.as_str())
        {
            let mut page_failures = Vec::new();
            ctx.check_page(&rel, &raw, &mut page_failures)?;
            batch.delivery.push((rel.clone(), page_failures));
        }
        if !crate::effective_life_pages::is_page(&rel) {
            let cleaned = without_group_names(&raw);
            let visible = if matches!(cleaned, std::borrow::Cow::Borrowed(_)) {
                raw_text
            } else {
                core::raw_text(&cleaned)
            };
            let ld = json_ld_joined(&cleaned, &rel);
            batch.copy_failures.extend(surface_copy_failures(
                &rel,
                copy_surfaces_with(&cleaned, visible.clone(), ld.clone()),
            ));
            batch.fictional_failures.extend(fictional_surface_failures(
                &rel,
                fictional_surfaces_with(&cleaned, Some(&visible), ld),
            ));
        }
        if rel.starts_with("tools/") && release_header_regex().is_match(&raw) {
            let found = release_statements_before_first_section(&raw);
            if found > 1 {
                batch.release_failures.push(format!(
                    "{rel}: expected at most one release statement before the first h2, found {found}"
                ));
            }
        }
    }
    Ok(batch)
}

fn worker_count(len: usize) -> usize {
    if len < 16 {
        return 1;
    }
    std::thread::available_parallelism()
        .map_or(1, |n| n.get())
        .min(16)
        .min(len)
}

fn copy_text_file_failures(root: &Path) -> Result<(Vec<String>, Vec<String>), String> {
    let mut copy = Vec::new();
    let mut fictional = Vec::new();
    for rel in COPY_TEXT_FILES {
        let path = site_path(root, rel);
        if !path.is_file() {
            copy.push(format!("copy page missing: {rel}"));
            continue;
        }
        let text = crate::read(&path)?;
        copy.extend(surface_copy_failures(rel, vec![("text", text.clone())]));
        fictional.extend(fictional_surface_failures(rel, vec![("text", text)]));
    }
    Ok((copy, fictional))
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
    let html_paths = core::html_files(root);
    let protected_items = baseline_items(&baseline, "protected_text")?;
    let protected_has_newline = protected_items.iter().any(|(text, _)| text.contains('\n'));
    let delivery_state = DeliveryContext::from_root(root, &baseline, &html_paths)?;
    let delivery_ctx = match &delivery_state {
        DeliveryState::Ready(ctx) => Some(ctx),
        DeliveryState::Missing(_) => None,
    };
    let styled_set: std::collections::HashSet<&str> = delivery_ctx
        .map(|ctx| ctx.styled.iter().map(String::as_str).collect())
        .unwrap_or_default();
    let markups = symbol_markups();
    let workers = worker_count(html_paths.len());
    let batches: Vec<HtmlScanBatch> = if workers == 1 {
        vec![scan_html_chunk(
            &html_paths,
            root,
            &protected_items,
            protected_has_newline,
            delivery_ctx,
            &styled_set,
            &markups,
        )?]
    } else {
        let protected_items = &protected_items;
        let styled_set = &styled_set;
        let markups = &markups;
        let chunk_size = html_paths.len().div_ceil(workers);
        std::thread::scope(|scope| {
            let handles: Vec<_> = html_paths
                .chunks(chunk_size)
                .map(|chunk| {
                    scope.spawn(move || {
                        scan_html_chunk(
                            chunk,
                            root,
                            protected_items,
                            protected_has_newline,
                            delivery_ctx,
                            styled_set,
                            markups,
                        )
                    })
                })
                .collect();
            handles
                .into_iter()
                .map(|handle| handle.join().expect("design worker thread panicked"))
                .collect::<Result<Vec<_>, String>>()
        })?
    };

    let mut protected_counts = vec![0usize; protected_items.len()];
    let mut protected_texts = Vec::new();
    let mut font_chars = CharSet::default();
    let mut uses_symbol_font = false;
    let mut delivery_by_rel = HashMap::new();
    let mut copy_failures = Vec::new();
    let mut fictional_failures = Vec::new();
    let mut release_failures = Vec::new();
    for batch in batches {
        for (total, part) in protected_counts.iter_mut().zip(batch.protected_counts) {
            *total += part;
        }
        protected_texts.extend(batch.protected_texts);
        font_chars.merge(batch.font_chars);
        uses_symbol_font |= batch.uses_symbol_font;
        for (rel, page_failures) in batch.delivery {
            delivery_by_rel.insert(rel, page_failures);
        }
        copy_failures.extend(batch.copy_failures);
        fictional_failures.extend(batch.fictional_failures);
        release_failures.extend(batch.release_failures);
    }

    if protected_has_newline {
        let html_text = protected_texts.join("\n");
        for (total, (protected, _)) in protected_counts.iter_mut().zip(&protected_items) {
            *total = html_text.matches(protected.as_str()).count();
        }
    }
    for (actual, (protected, expected)) in protected_counts.into_iter().zip(protected_items) {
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
    match delivery_state {
        DeliveryState::Missing(message) => failures.push(message),
        DeliveryState::Ready(ctx) => {
            for rel in &ctx.styled {
                if let Some(page_failures) = delivery_by_rel.remove(rel) {
                    failures.extend(page_failures);
                } else {
                    let path = site_path(root, rel);
                    if !path.is_file() {
                        failures.push(format!("styled page missing: {rel}"));
                        continue;
                    }
                    let raw = crate::read(&path)?;
                    ctx.check_page(rel, &raw, &mut failures)?;
                }
            }
            ctx.check_proof_assets(&mut failures)?;
        }
    }
    failures.extend(check_security_txt(root)?);
    failures.extend(check_canary_txt(root)?);
    failures.extend(check_favicon(root)?);
    failures.extend(check_favicon_assets(root)?);
    failures.extend(check_stylesheets(root, &baseline)?);
    let tokens_path = root.join("assets").join("tokens.css");
    if tokens_path.is_file() {
        failures.extend(check_font_delivery_with_chars(
            root,
            &crate::read(&tokens_path)?,
            font_chars,
            uses_symbol_font,
        )?);
    }
    failures.extend(check_homepage_refinement(root)?);
    let (copy_text, fictional_text) = copy_text_file_failures(root)?;
    failures.extend(copy_failures);
    failures.extend(copy_text);
    failures.extend(fictional_failures);
    failures.extend(fictional_text);
    failures.extend(check_opening_review_dates(root)?);
    failures.extend(release_failures);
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

/// A pin is read at its published path in the build.
fn rendered_page(
    root: &Path,
    build: &Path,
    rel: &Path,
    pages: &BTreeSet<PathBuf>,
) -> Result<(PathBuf, String), String> {
    let page = build.join(rel);
    if pages.contains(&page) || stored_exactly(build, rel) {
        return crate::read(&page).map(|html| (page, html));
    }
    let location = build.strip_prefix(root).unwrap_or(build);
    let name = if location.as_os_str().is_empty() {
        Path::new(".")
    } else {
        location
    };
    Err(format!(
        "Design pin {} is missing from build directory '{}'. Rebuild, then change its key to the published path if the page moved or remove the key if the page was deleted.",
        rel.display(),
        name.display()
    ))
}

/// Whether `rel` names a file under `build` with exactly this spelling. A pin
/// outside the inventory, such as one in a linked directory, is still accepted,
/// but a case-insensitive filesystem cannot accept a differently cased pin.
fn stored_exactly(build: &Path, rel: &Path) -> bool {
    let mut path = build.to_owned();
    rel.iter().all(|part| {
        let listed = std::fs::read_dir(&path).is_ok_and(|mut entries| {
            entries.any(|entry| entry.is_ok_and(|entry| entry.file_name() == part))
        });
        path.push(part);
        listed
    }) && path.is_file()
}

/// Rebuild a bundled Jekyll project, then pin the published HTML in `_site`.
pub fn update_baseline(root: &Path) -> Result<PathBuf, UpdateError> {
    if root.join("_config.yml").is_file() && root.join("Gemfile").is_file() {
        crate::build_site::build(root, root)?;
    }
    update_published_baseline(root, &root.join("_site"))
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
    write_baseline(root, published)
}

fn refresh_existing_pins(
    root: &Path,
    build: &Path,
    pages: &BTreeSet<PathBuf>,
    sections: &mut [(String, Json)],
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
            let (file, html) = rendered_page(root, build, Path::new(rel), pages)?;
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

/// The baseline as scripts/design_baseline.json holds it.
fn baseline_text(baseline: &Json) -> String {
    pyjson::dumps(
        baseline,
        Dump {
            indent: Some(2),
            ensure_ascii: false,
            ..Default::default()
        },
    ) + "\n"
}

fn write_baseline(root: &Path, build: &Path) -> Result<PathBuf, UpdateError> {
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
    let pages: BTreeSet<PathBuf> = core::checked_public_files(build)?.into_iter().collect();
    refresh_existing_pins(root, build, &pages, sections)?;
    if let Some((_, Json::Object(entries))) =
        sections.iter_mut().find(|(k, _)| k == "protected_text")
    {
        let html_text = pages
            .iter()
            .map(|file| crate::read(file).map(|html| core::raw_text(&html)))
            .collect::<Result<Vec<_>, _>>()?
            .join("\n");
        for (protected, count) in entries.iter_mut() {
            *count = Json::Int(num_bigint::BigInt::from(
                html_text.matches(protected.as_str()).count(),
            ));
        }
    }
    refresh_page_entries(build, &pages, sections)?;
    let text = baseline_text(&baseline);
    // Always write LF line endings so Windows and Linux match scripts/design_baseline.json.
    std::fs::write(&path, &text)
        .map_err(|e| py::oserror_str(&e, &path.to_string_lossy(), py::OsStyle::Errno))?;
    Ok(path)
}

/// `baseline`, the text of scripts/design_baseline.json, with the JSON-LD of `pages`
/// alone pinned as the completed build at `published` renders them and every other pin
/// as it was. The release refresh uses this for the tool pages it has finished;
/// `update_published_baseline` would also accept any other drift.
pub fn pin_json_ld(baseline: &str, published: &Path, pages: &[String]) -> Result<String, String> {
    let mut baseline =
        pyjson::loads(baseline).map_err(|e| format!("scripts/design_baseline.json: {e}"))?;
    if let Json::Object(sections) = &mut baseline
        && let Some((_, Json::Object(entries))) = sections.iter_mut().find(|(k, _)| k == "json_ld")
    {
        for (rel, entry) in entries.iter_mut().filter(|(rel, _)| pages.contains(rel)) {
            let file = published.join(rel.as_str());
            let (digests, failures) = json_ld_in_html(&file, &crate::read(&file)?);
            if !failures.is_empty() {
                return Err(failures.join("; "));
            }
            *entry = Json::Array(digests.into_iter().map(Json::Str).collect());
        }
    }
    Ok(baseline_text(&baseline))
}

/// Discover structured data at its published path.
fn refresh_page_entries(
    build: &Path,
    pages: &BTreeSet<PathBuf>,
    sections: &mut [(String, Json)],
) -> Result<(), UpdateError> {
    if let Some((_, Json::Object(entries))) = sections.iter_mut().find(|(k, _)| k == "json_ld") {
        let known: std::collections::HashSet<_> =
            entries.iter().map(|(rel, _)| build.join(rel)).collect();
        for page in pages {
            let rel = page.strip_prefix(build).expect("listed page under build");
            // The generator's tests own these pages' structured data (see
            // `check_document_delivery`); pinning 7,000 digests here would only repeat them.
            let key = rel.to_str().map(|_| core::rel(page, build));
            if known.contains(page)
                || key
                    .as_deref()
                    .is_some_and(crate::effective_life_pages::is_page)
            {
                continue;
            }
            let pin = json_ld_pin(page, &crate::read(page)?)?;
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
            "Usage: site-tools check_design [--update-baseline | --update-from-build <_site|.>]\nWith _config.yml and a Gemfile, --update-baseline rebuilds the site with Jekyll (Bundler required); otherwise it needs a current _site. It then pins the published HTML in _site. --update-from-build _site pins an existing build without rebuilding, and --update-from-build . pins a flattened render that holds the baseline. Both are relative to the site root. When a protected page moves, change its baseline key to the published path. Run site-tools check_site --offline to check the rendered site.",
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
                if directory == "_site" {
                    report_baseline(update_published_baseline(root, &root.join("_site")))
                } else if root.join("Gemfile").is_file() {
                    Err("--update-from-build . needs a flattened render; this is a Jekyll source tree, so use _site.".to_owned())
                } else {
                    report_baseline(update_published_baseline(root, root))
                }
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
    use super::*;

    /// A page link with no target makes the inventory incomplete.
    #[cfg(unix)]
    #[test]
    fn a_dangling_page_link_stops_a_pin_update() {
        let dir = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(dir.path().join("gone"), dir.path().join("broken.html"))
            .unwrap();
        let listing = core::checked_public_files(dir.path());
        assert!(listing.unwrap_err().starts_with("Cannot inventory"));
    }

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
            HashMap::from([("--colour-ink".to_owned(), "#eeeeee".to_owned())])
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

    #[test]
    fn active_markup_matches_comment_and_raw_block_stripping() {
        let sample = concat!(
            "<head><!-- comment --><script type=\"x\">a<b>c</script>",
            "<STYLE>.x{}</STYLE><template>hidden</template><link rel=\"x\"></head>",
        );
        let old = {
            let no_comments = re(r"<!--.*?-->", S).sub(" ", sample);
            re(r"<(script|style|template)\b[^>]*>.*?</\1>", I | S).sub(" ", &no_comments)
        };
        assert_eq!(active_markup(sample), old);
    }

    #[test]
    fn parallel_check_repository_covers_newline_protected_text_and_delivery_branches() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("assets")).unwrap();
        std::fs::write(root.join("assets/tokens.css"), ":root { --x: 1; }\n").unwrap();
        std::fs::write(root.join("assets/site.css"), "body { color: #fff; }\n").unwrap();
        std::fs::write(root.join("llms.txt"), "# Site\n> Summary\n").unwrap();
        std::fs::create_dir_all(root.join("tools/sample")).unwrap();
        std::fs::write(
            root.join("tools/sample/index.html"),
            concat!(
                "<html><head><meta name=\"description\" content=\"ok\"></head>",
                "<body><main class=\"article-header\"><p>Released v1.0.0. Pinned v1.0.0.</p></main>",
                "<code>synthetic</code><section id=\"every-life\"><ul><li>seamless</li></ul></section>",
                "<span class=\"function-symbol\">\u{3bb}</span></body></html>",
            ),
        )
        .unwrap();
        let eff = root.join("tools/depreciation-rates/asset/sample");
        std::fs::create_dir_all(&eff).unwrap();
        std::fs::write(
            eff.join("index.html"),
            "<html><head></head><body><p>Alpha</p></body></html>",
        )
        .unwrap();
        for i in 0..16 {
            let dir_i = root.join(format!("p{i:02}"));
            std::fs::create_dir_all(&dir_i).unwrap();
            std::fs::write(
                dir_i.join("index.html"),
                format!("<html><head></head><body><p>Page {i}</p></body></html>"),
            )
            .unwrap();
        }
        std::fs::create_dir_all(root.join("scripts")).unwrap();
        std::fs::write(
            root.join("scripts/design_baseline.json"),
            r#"{"protected_text":{"Alpha\nPage 0":1}}"#,
        )
        .unwrap();
        let failures = check_repository(root).unwrap();
        assert!(
            failures
                .iter()
                .any(|f| f.contains("expected at most one release statement")),
            "{failures:?}"
        );
        assert!(
            failures
                .iter()
                .any(|f| f.contains("Alpha\\nPage 0") || f.contains("Alpha\nPage 0")),
            "{failures:?}"
        );
    }

    #[test]
    fn check_repository_reports_missing_styled_page_when_delivery_ready() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for rel in VERSIONED_ASSETS {
            let path = root.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "").unwrap();
        }
        let version = asset_version(root).unwrap();
        std::fs::write(
            root.join("_config.yml"),
            format!("asset_version: \"{version}\"\n"),
        )
        .unwrap();
        std::fs::write(root.join("llms.txt"), "# Site\n").unwrap();
        std::fs::create_dir_all(root.join("scripts")).unwrap();
        std::fs::write(
            root.join("scripts/design_baseline.json"),
            r#"{"json_ld":{"missing/index.html":[]}}"#,
        )
        .unwrap();
        let failures = check_repository(root).unwrap();
        assert!(
            failures
                .iter()
                .any(|f| f == "styled page missing: missing/index.html"),
            "{failures:?}"
        );
    }

    #[test]
    fn delivery_font_and_release_edge_branches_report_expected_failures() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for rel in VERSIONED_ASSETS {
            let path = root.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "").unwrap();
        }
        let version = asset_version(root).unwrap();
        std::fs::write(
            root.join("_config.yml"),
            format!("asset_version: \"{version}\"\n"),
        )
        .unwrap();
        let bad_proof = root.join(PROOF_ASSET);
        std::fs::create_dir_all(bad_proof.parent().unwrap()).unwrap();
        std::fs::write(&bad_proof, b"notwebp").unwrap();
        let big_proof = root.join(PROOF_MOBILE_ASSET);
        let mut oversized = Vec::with_capacity(MAX_PROOF_BYTES + 1);
        oversized.extend_from_slice(b"RIFF\x00\x00\x00\x00WEBP");
        oversized.resize(MAX_PROOF_BYTES + 1, 0);
        std::fs::write(&big_proof, oversized).unwrap();

        let embed = root.join(crate::site_contracts::EMBED_REL);
        std::fs::create_dir_all(embed.parent().unwrap()).unwrap();
        std::fs::write(
            &embed,
            format!(
                "<html><head><link rel=\"stylesheet\" href=\"/assets/site.css?v={version}\" /><link rel=\"stylesheet\" href=\"/assets/accounting-pages.css\"></head><body><link rel=\"stylesheet\" href=\"/assets/tokens.css?v={version}\" /><script src=\"/a.js\"></script><script>1</script></body></html>"
            ),
        )
        .unwrap();
        let hidden = root.join(".hidden/index.html");
        std::fs::create_dir_all(hidden.parent().unwrap()).unwrap();
        std::fs::write(&hidden, "<html><head></head><body>hidden</body></html>").unwrap();
        let calc = root.join("tools/coal-lsl-levy/index.html");
        std::fs::create_dir_all(calc.parent().unwrap()).unwrap();
        std::fs::write(
            &calc,
            format!(
                "<html><head><link rel=\"stylesheet\" href=\"/assets/tokens.css?v={version}\" /></head><body><link rel=\"stylesheet\" href=\"/assets/site.css?v={version}\" /><span class=\"function-symbol\">\u{3bb}</span><script>alert(1)</script></body></html>"
            ),
        )
        .unwrap();
        let plain = root.join("about/index.html");
        std::fs::create_dir_all(plain.parent().unwrap()).unwrap();
        std::fs::write(&plain, "<html><head></head><body>plain</body></html>").unwrap();
        std::fs::write(
            root.join("tools/plain.html"),
            "<html><body>no header</body></html>",
        )
        .unwrap();
        std::fs::create_dir_all(root.join("scripts")).unwrap();
        std::fs::write(
            root.join("scripts/design_baseline.json"),
            r#"{"protected_text":{"plain":1},"json_ld":{"tools/coal-lsl-levy/index.html":[],".hidden/index.html":[],"missing/index.html":[]}}"#,
        )
        .unwrap();

        let failures = check_repository(root).unwrap();
        assert!(failures.iter().any(|f| f.contains("accounting stylesheet")));
        assert!(
            failures
                .iter()
                .any(|f| f.contains("must not carry inline script"))
        );
        assert!(failures.iter().any(|f| f.contains("not a WebP container")));
        assert!(failures.iter().any(|f| f.contains("exceeds")));
        assert!(failures.iter().any(|f| f == "copy page missing: llms.txt"));
        assert!(
            failures
                .iter()
                .any(|f| f == "styled page missing: missing/index.html")
        );
        let _ = check_release_statements(root).unwrap();

        let missing_cfg = tempfile::tempdir().unwrap();
        let base = pyjson::loads("{}").unwrap();
        let miss = check_document_delivery(missing_cfg.path(), &base).unwrap();
        assert_eq!(miss.len(), 1);
    }

    #[test]
    fn delivery_check_flags_unicode_long_s_script_tag() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for rel in VERSIONED_ASSETS {
            let path = root.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "").unwrap();
        }
        let version = asset_version(root).unwrap();
        std::fs::write(
            root.join("_config.yml"),
            format!("asset_version: \"{version}\"\n"),
        )
        .unwrap();
        let page = root.join("404.html");
        std::fs::write(
            &page,
            "<html><head></head><body><\u{017f}cript>x</\u{017f}cript></body></html>",
        )
        .unwrap();
        let base = pyjson::loads("{}").unwrap();
        let failures = check_document_delivery(root, &base).unwrap();
        assert!(
            failures
                .iter()
                .any(|f| f == "404.html: must not carry inline script"),
            "{failures:?}"
        );
    }
}
