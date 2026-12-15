// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Generate `licence/index.html` from `LICENSE-DATA-AND-ARTWORK` as a single source of truth.

use std::path::Path;

pub const SOURCE_REL: &str = "LICENSE-DATA-AND-ARTWORK";
pub const OUTPUT_REL: &str = "licence/index.html";
const USAGE: &str = "usage: site-tools build_licence_page (--write | --check)\n";

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn linkify_urls(escaped: &str) -> String {
    escaped
        .split(' ')
        .map(|token| {
            let trimmed = token.trim_end_matches([')', ';', '.', ',', '"']);
            let suffix = &token[trimmed.len()..];
            let clean = trimmed.trim_start_matches('(');
            let prefix = &trimmed[..trimmed.len() - clean.len()];
            if clean.starts_with("https://") || clean.starts_with("http://") {
                // Preserve the original licence wording, including its printed URL.
                let href = match clean {
                    "http://www.apache.org/licenses/LICENSE-2.0" => {
                        "https://www.apache.org/licenses/LICENSE-2.0".to_owned()
                    }
                    _ => clean.replace('"', "&quot;"),
                };
                format!("{prefix}<a href=\"{href}\">{clean}</a>{suffix}")
            } else {
                token.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn format_inline(text: &str) -> String {
    linkify_urls(&escape_html(text))
}

fn parse_ordered_item(line: &str) -> Result<Option<(usize, &str)>, String> {
    let Some((digits, rest)) = line.split_once(". ") else {
        return Ok(None);
    };
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(None);
    }
    if digits.starts_with('0') {
        return Err(format!(
            "{SOURCE_REL}: unsupported ordered list number '{digits}.'"
        ));
    }
    let num = digits
        .parse::<usize>()
        .map_err(|_| format!("{SOURCE_REL}: ordered list number overflow '{digits}.'"))?;
    Ok(Some((num, rest.trim())))
}

fn flush_para(para: &mut Vec<&str>, out: &mut Vec<String>) {
    if !para.is_empty() {
        out.push(format!(
            "            <p>{}</p>",
            format_inline(&para.join(" "))
        ));
        para.clear();
    }
}

fn flush_list(start: &mut Option<usize>, items: &mut Vec<String>, out: &mut Vec<String>) {
    if let Some(first) = start.take() {
        let joined = items
            .drain(..)
            .map(|i| format!("              <li>{i}</li>"))
            .collect::<Vec<_>>()
            .join("\n");
        let open = if first == 1 {
            "<ol>".to_owned()
        } else {
            format!("<ol start=\"{first}\">")
        };
        out.push(format!("            {open}\n{joined}\n            </ol>"));
    }
}

fn push_list_item(
    list_start: &mut Option<usize>,
    list_items: &mut Vec<String>,
    saw_blank: &mut bool,
    out: &mut Vec<String>,
    num: usize,
    item: &str,
) -> Result<(), String> {
    if let Some(start) = *list_start {
        let expected = start
            .checked_add(list_items.len())
            .ok_or_else(|| format!("{SOURCE_REL}: ordered list number overflow from '{start}.'"))?;
        if num == expected {
            *saw_blank = false;
        } else if *saw_blank && num == 1 {
            flush_list(list_start, list_items, out);
            *list_start = Some(1);
            *saw_blank = false;
        } else {
            return Err(format!(
                "{SOURCE_REL}: unexpected ordered list item '{num}.' (expected '{expected}.')"
            ));
        }
    } else {
        *list_start = Some(num);
        *saw_blank = false;
    }
    list_items.push(format_inline(item));
    Ok(())
}

fn render_blocks(section: &str, h1_offset: usize) -> Result<String, String> {
    let mut out = Vec::new();
    let mut list_start: Option<usize> = None;
    let mut list_items: Vec<String> = Vec::new();
    let mut para_lines: Vec<&str> = Vec::new();
    let mut saw_blank = false;
    for raw in section.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            flush_para(&mut para_lines, &mut out);
            saw_blank = list_start.is_some();
        } else if let Some((num, item)) = parse_ordered_item(trimmed)? {
            flush_para(&mut para_lines, &mut out);
            push_list_item(
                &mut list_start,
                &mut list_items,
                &mut saw_blank,
                &mut out,
                num,
                item,
            )?;
        } else if raw.starts_with("   ") && !list_items.is_empty() && !saw_blank {
            let last = list_items.last_mut().expect("non-empty list");
            last.push(' ');
            last.push_str(&format_inline(trimmed));
        } else if let Some(heading) = render_heading(trimmed, h1_offset) {
            flush_para(&mut para_lines, &mut out);
            flush_list(&mut list_start, &mut list_items, &mut out);
            saw_blank = false;
            out.push(heading);
        } else {
            flush_list(&mut list_start, &mut list_items, &mut out);
            saw_blank = false;
            para_lines.push(trimmed);
        }
    }
    flush_para(&mut para_lines, &mut out);
    flush_list(&mut list_start, &mut list_items, &mut out);
    Ok(out.join("\n"))
}

fn render_heading(trimmed: &str, h1_offset: usize) -> Option<String> {
    let hashes = trimmed.bytes().take_while(|&b| b == b'#').count();
    if hashes == 0 || !trimmed[hashes..].starts_with(' ') {
        return None;
    }
    let level = (hashes + h1_offset).min(4);
    let text = format_inline(trimmed[hashes + 1..].trim());
    Some(format!("            <h{level}>{text}</h{level}>"))
}

/// Render `licence/index.html` from the raw `LICENSE-DATA-AND-ARTWORK` text.
pub fn render_page(source: &str) -> Result<String, String> {
    let normalised = source.replace("\r\n", "\n");
    let parts: Vec<&str> = normalised.split("\n---\n").collect();
    if parts.len() != 3 {
        return Err(format!(
            "{SOURCE_REL}: expected 3 sections separated by '---'"
        ));
    }
    let mut intro_lines = parts[0].lines().map(str::trim).filter(|l| !l.is_empty());
    let h1 = intro_lines
        .next()
        .and_then(|l| l.strip_prefix("# "))
        .ok_or_else(|| format!("{SOURCE_REL}: missing leading '# ' title"))?;
    let intro_html = format_inline(&intro_lines.collect::<Vec<_>>().join(" "));
    let fsl_html = render_blocks(parts[1], 1)?;
    let attribution_html = render_blocks(parts[2], 0)?;
    Ok(wrap_html(
        &format_inline(h1),
        &intro_html,
        &fsl_html,
        &attribution_html,
    ))
}

fn wrap_html(h1: &str, intro_html: &str, fsl_html: &str, attribution_html: &str) -> String {
    include_str!("licence_page.tmpl")
        .replace("__H1__", h1)
        .replace("__INTRO_HTML__", intro_html)
        .replace("__FSL_HTML__", fsl_html)
        .replace("__ATTRIBUTION_HTML__", attribution_html)
}

pub fn run(root: &Path, args: &[String]) -> Result<u8, String> {
    let write = match args {
        [flag] if flag == "--write" => true,
        [flag] if flag == "--check" => false,
        _ => {
            let _ = crate::print_text(USAGE, true);
            return Ok(2);
        }
    };
    let source = crate::read(&root.join(SOURCE_REL))?;
    let expected = render_page(&source)?;
    let target = root.join(OUTPUT_REL);
    if write {
        let parent = target.parent().expect("licence/index.html has parent");
        std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
        std::fs::write(&target, &expected).map_err(|e| format!("{}: {e}", target.display()))?;
        let _ = crate::print_text(&format!("wrote {OUTPUT_REL}\n"), false);
        return Ok(0);
    }
    let current = std::fs::read_to_string(&target).unwrap_or_default();
    if current == expected {
        let _ = crate::print_text(&format!("{OUTPUT_REL}: up to date\n"), false);
        Ok(0)
    } else {
        let _ = crate::print_text(
            &format!("{OUTPUT_REL} differs: run site-tools build_licence_page --write\n"),
            true,
        );
        Ok(1)
    }
}
