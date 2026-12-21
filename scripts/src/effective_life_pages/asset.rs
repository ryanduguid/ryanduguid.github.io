// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The page for one row with a life.
use super::figures::{date, diminishing_value, prime_cost, years};
use super::group::{ending, opening, trail_to_group, trail_to_index};
use super::head::{TITLE_MAX, cut, esc, fit, fit_end};
use super::load::{Entry, Group, Source, Table};
use super::site::{RowRef, Site, group_name, key};
use super::{Trail, notes};
use crate::effective_life::Life;

/// The longest description the site's checks allow without a warning, in characters.
pub const DESCRIPTION_MAX: usize = 160;
/// The most words in a page's lead (`passages::LEAD_WORDS`).
const LEAD_WORDS: usize = crate::passages::LEAD_WORDS;

/// The headings above the row, nearest last, with trailing colons trimmed.
fn headings(group: &Group, entry: &Entry) -> Vec<String> {
    let above = &entry.path[..entry.path.len() - 1];
    let mut out: Vec<&String> = Vec::new();
    if group.table == Table::B && group.top.as_ref() != Some(entry) {
        out.push(&group.heading);
    }
    out.extend(above);
    out.iter()
        .map(|heading| heading.trim_end_matches(':').trim().to_owned())
        .filter(|heading| !heading.is_empty())
        .collect()
}

/// Whether `text` already opens with `heading` (case-insensitively at a non-alphanumeric boundary),
/// so prepending `heading: ` would stutter (`Computers: Computers generally`).
fn redundant_heading(heading: &str, text: &str) -> bool {
    let h = heading.trim().to_lowercase();
    let t = text.trim().to_lowercase();
    t.strip_prefix(&h)
        .is_some_and(|rest| !rest.chars().next().is_some_and(char::is_alphanumeric))
}

/// The page's plainest label: the nearest heading and the row, as the instrument sets them.
fn label(group: &Group, entry: &Entry) -> String {
    let entry_name = entry.text();
    match headings(group, entry).last() {
        Some(heading) if !redundant_heading(heading, entry_name) => {
            format!("{heading}: {entry_name}")
        }
        _ => entry_name.to_owned(),
    }
}

/// The industry a Table A row is for, or 'Table B'.
fn place(group: &Group) -> String {
    match group.table {
        Table::A => group_name(group),
        Table::B => "Table B".to_owned(),
    }
}

/// Labels from plainest to most specific: plain statutory label, then with the industry
/// or 'Table B', then with every heading above the row.
pub fn h1_candidates(group: &Group, entry: &Entry) -> Vec<String> {
    let plain = label(group, entry);
    let place = place(group);
    let all = headings(group, entry);
    let full = if all.is_empty() {
        entry.text().to_owned()
    } else {
        format!("{}: {}", all.join(" / "), entry.text())
    };
    let mut out = vec![plain.clone(), format!("{plain} ({place})")];
    if full != plain {
        out.push(format!("{full} ({place})"));
    }
    if let Some(codes) = &group.anzsic {
        out.push(format!("{full} ({place}, ANZSIC {codes})"));
    }
    out
}

/// What sets a row apart beyond its wording: its headings, nearest first, its industry
/// or 'Table B' and its ANZSIC codes. No 2 rows share their wording and all of these.
pub(super) fn context(group: &Group, entry: &Entry) -> Vec<String> {
    let mut out: Vec<String> = headings(group, entry).into_iter().rev().collect();
    out.push(place(group));
    out.extend(group.anzsic.iter().map(|codes| format!("ANZSIC {codes}")));
    out
}

/// Link text retains the full statutory wording. Qualify ambiguous names with their
/// nearest heading or industry, keeping a one-word row with its parent even on its own.
pub(super) fn link_candidates(group: &Group, entry: &Entry) -> Vec<String> {
    let name = entry.text();
    let parents = headings(group, entry);
    let mut options = Vec::new();
    if parents.is_empty() || name.split_whitespace().nth(1).is_some() {
        options.push(name.to_owned());
    }
    if let Some(parent) = parents.last() {
        options.push(format!("{name} ({parent})"));
    }
    let place = place(group);
    options.push(format!("{name} ({place})"));
    let mut full: Vec<_> = entry.path[..entry.path.len() - 1]
        .iter()
        .map(|heading| heading.trim_end_matches(':'))
        .collect();
    if group.table == Table::B && group.top.as_ref() != Some(entry) {
        full.insert(0, group.heading.trim_end_matches(':'));
    }
    full.push(&place);
    options.push(format!("{name} ({})", full.join(" / ")));
    options
}

/// Keep the life and prefer the nearest heading, especially for rows such as 'Generally'.
pub fn title_candidates(group: &Group, entry: &Entry, life: &Life) -> Vec<String> {
    let tail = format!(", effective life: {}", years(life));
    let plain = label(group, entry);
    let place = place(group);
    let all = headings(group, entry);
    let full = if all.is_empty() {
        entry.text().to_owned()
    } else {
        format!("{}: {}", all.join(" / "), entry.text())
    };
    let room = TITLE_MAX - tail.chars().count();
    let core = super::address::core(entry.text());
    let row = if core.trim().is_empty() {
        entry.text()
    } else {
        core.trim()
    };
    let mut out = if group.table == Table::A {
        super::industry_meta::table_a_labels(&super::industry_meta::Context {
            group,
            all: &all,
            plain: &plain,
            full: &full,
            row_full: entry.text(),
            row_core: row,
            place: &place,
            room,
        })
        .into_iter()
        .map(|item| format!("{item}{tail}"))
        .collect()
    } else {
        Vec::new()
    };
    out.push(format!("{plain}{tail}"));
    out.push(format!("{plain}{tail} ({place})"));
    if full != plain {
        out.push(format!("{full}{tail} ({place})"));
    }
    if let Some(codes) = &group.anzsic {
        out.push(format!("{full}{tail} ({place}, ANZSIC {codes})"));
    }
    let short = fit(row, room);
    let mut labels = Vec::new();
    if all.is_empty() || redundant_heading(all.last().unwrap(), row) {
        labels.push(short.clone());
    }
    for parent in context(group, entry) {
        let parent = super::address::core(&parent);
        if parent.trim().is_empty() || redundant_heading(&parent, row) {
            continue;
        }
        let parent_room = room.saturating_sub(short.chars().count() + 2).max(room / 2);
        let prefix = fit(&parent, parent_room);
        let leaf = fit(row, room - prefix.chars().count() - 2);
        // A whole row is clearer than a qualified fragment such as "Other".
        if leaf != row && !leaf.contains(' ') && short == row {
            labels.push(short.clone());
        }
        labels.push(format!("{prefix}: {leaf}"));
        // The same heading can occur in both tables. Keep it for short rows
        // such as "Generally" before trying a more distant heading.
        if !row.contains(' ') {
            let table = if group.table == Table::A { "A" } else { "B" };
            labels.push(format!("{}: {row} (Table {table})", parent.trim()));
        }
    }
    if row.split_whitespace().count() > 1 {
        labels.push(short);
    }
    labels.push(fit(&plain, room));
    if let Some(codes) = &group.anzsic {
        let qualifier = format!(" (ANZSIC {codes})");
        if qualifier.chars().count() + 10 < room {
            let leaf = fit(row, room - qualifier.chars().count());
            labels.push(format!("{leaf}{qualifier}"));
        }
    }
    // Some rows share a long opening and differ only in their closing qualifier.
    let closing = fit_end(row, room / 2);
    let closing = closing.trim_start_matches('…');
    if !closing.is_empty() && row.chars().count() > room {
        let start = fit(row, room - closing.chars().count() - 3);
        labels.push(format!("{start} ({closing})"));
    }
    for label in labels {
        out.push(format!("{label}{tail}"));
    }
    // Repeated rows need both the nearest heading and the branch that distinguishes it.
    if let Some(parent) = all.last() {
        let table = if group.table == Table::A { "A" } else { "B" };
        let use_name = match row {
            "Used predominantly for agricultural spraying or agricultural dusting"
            | "Used predominantly for mustering, agricultural spraying or agricultural dusting" => {
                "agricultural use"
            }
            _ => row,
        };
        let parent = parent.trim_end_matches(" systems");
        out.push(format!("{parent}: {use_name}{tail} (Table {table})"));
        if let Some(gear) = row.strip_prefix("On-site switchyards with ") {
            let plant = parent
                .trim_end_matches(" engine")
                .trim_end_matches("-electric");
            let gear = gear.trim_start_matches("conventional ");
            out.push(format!("{plant}: {gear}{tail}"));
        }
        if let Some(process) = all.first().and_then(|name| name.strip_prefix("Sugar ")) {
            let process = process.trim_end_matches(" assets");
            let asset = parent.trim_start_matches("Vapour ").to_lowercase();
            out.push(format!("{row} {asset} ({process}){tail}"));
        }
    }
    out.retain(|title| title.chars().count() <= TITLE_MAX);
    let mut seen = std::collections::HashSet::new();
    out.retain(|title| seen.insert(title.clone()));
    out
}

/// The row's name, then 1 or 2 parts of its context.
fn row_first(group: &Group, entry: &Entry) -> Vec<String> {
    let context = context(group, entry);
    let row = entry.text();
    let mut out = Vec::new();
    for (i, first) in context.iter().enumerate() {
        out.push(format!("{row}, {first}"));
        out.extend(
            context[i + 1..]
                .iter()
                .map(|second| format!("{row}, {first}, {second}")),
        );
    }
    out
}

fn rate_pair(life: &Life) -> String {
    format!(
        "{}, diminishing value {} if first held from 10 May 2006",
        prime_cost(life),
        diminishing_value(life)
    )
}

fn updated(entry: &Entry) -> String {
    entry
        .last_updated
        .as_deref()
        .map_or_else(|| "not stated".to_owned(), date)
}

/// The settled title distinguishes rows whose names differ at either the start or the end.
pub fn description_from_title(title: &str, entry: &Entry) -> Vec<String> {
    let life = entry.life.as_ref().expect("asset row with a life");
    let suffix = format!(
        ". Prime cost {}. Updated {}.",
        rate_pair(life),
        updated(entry)
    );
    let dated = format!("{title}{suffix}");
    if dated.chars().count() <= DESCRIPTION_MAX {
        vec![dated]
    } else {
        // Shorten only the label. Keep the life, both rates and the update date.
        let life_text = format!(", effective life: {}", years(life));
        let label = title.replace(&life_text, "");
        let suffix = format!("{life_text}{suffix}");
        let room = DESCRIPTION_MAX.saturating_sub(suffix.chars().count());
        let mut options = vec![
            format!("{}{suffix}", cut(entry.text(), room)),
            format!("{}{suffix}", cut(&label, room)),
        ];
        // Similar rows can differ just before a shared parenthetical list.
        let core = super::address::core(entry.text());
        if !core.trim().is_empty() {
            options.push(format!("{}{suffix}", fit_end(&core, room)));
        }
        options.push(format!("{}{suffix}", fit_end(&label, room)));
        options
    }
}

/// Prefer a complete parent and row before any shortened wording.
pub fn description_candidates(
    source: &Source,
    group: &Group,
    entry: &Entry,
    life: &Life,
) -> Vec<String> {
    let table = match group.table {
        Table::A => "Table A",
        Table::B => "Table B",
    };
    let years = years(life);
    let rates = rate_pair(life);
    let updated = updated(entry);
    let full = format!(
        ": effective life {years}, prime cost {rates}. Updated {updated} ({table}, {}).",
        source.year(),
    );
    let compact = format!(": life {years}, prime cost {rates}. Updated {updated}.");
    let labels = h1_candidates(group, entry);
    let row_first = row_first(group, entry);
    let preferred = if group.table == Table::A {
        let plain = label(group, entry);
        let place = place(group);
        let all = headings(group, entry);
        let full_label = if all.is_empty() {
            entry.text().to_owned()
        } else {
            format!("{}: {}", all.join(" / "), entry.text())
        };
        let core = super::address::core(entry.text());
        let row = if core.trim().is_empty() {
            entry.text()
        } else {
            core.trim()
        };
        let room = DESCRIPTION_MAX.saturating_sub(compact.chars().count());
        super::industry_meta::table_a_labels(&super::industry_meta::Context {
            group,
            all: &all,
            plain: &plain,
            full: &full_label,
            row_full: entry.text(),
            row_core: row,
            place: &place,
            room,
        })
    } else {
        Vec::new()
    };
    // Keep both rates and the row date in every candidate. Prefer a whole label and
    // spend the remaining space on the industry or group before cutting a long label.
    let mut out: Vec<String> = preferred
        .iter()
        .chain(&labels)
        .chain(&row_first)
        .flat_map(|label| [format!("{label}{full}"), format!("{label}{compact}")])
        .filter(|text| text.chars().count() <= DESCRIPTION_MAX)
        .collect();
    out.dedup();
    out
}

/// Compact quoted wording for `<p class="lead-note">` only, keeping leads within the
/// 45-word passage budget without affecting `<h1>` or `<title>`.
fn lead_excerpt(text: &str) -> String {
    let mut depth = 0usize;
    let mut out = String::new();
    let mark = |out: &mut String| {
        if !out.trim_end().ends_with('\u{2026}') {
            out.push_str(" \u{2026} ");
        }
    };
    for (at, c) in text.char_indices() {
        match c {
            '(' => {
                if depth == 0 {
                    mark(&mut out);
                }
                depth += 1;
            }
            ')' if depth > 0 => depth -= 1,
            ':' if depth == 0 => {
                if !text[at + 1..].trim().is_empty() {
                    mark(&mut out);
                }
                break;
            }
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    let mut shown = out.split_whitespace().collect::<Vec<_>>().join(" ");
    for p in [',', ';', '.', ')'] {
        shown = shown.replace(&format!("\u{2026} {p}"), &format!("\u{2026}{p}"));
    }
    shown
}

fn lead_label(group: &Group, entry: &Entry) -> String {
    let text = entry.text();
    let short = lead_excerpt(text);
    let entry_name = if text.chars().count() <= 60 || short.is_empty() {
        text.to_owned()
    } else {
        short
    };
    let above = &entry.path[..entry.path.len() - 1];
    let mut parents: Vec<&String> = Vec::new();
    if group.table == Table::B && group.top.as_ref() != Some(entry) {
        parents.push(&group.heading);
    }
    parents.extend(above);
    let nearest = parents
        .iter()
        .map(|h| lead_excerpt(h))
        .rfind(|h| !h.is_empty());
    match nearest {
        Some(heading) if !redundant_heading(&heading, &entry_name) => {
            format!("{heading}: {entry_name}")
        }
        _ => entry_name,
    }
}

/// The opening sentence, which answers alone: the row, its industry or table, its life,
/// the determination and the date the life was last set. Over the lead limit, it drops
/// template words first, never the instrument's.
fn lead(source: &Source, group: &Group, entry: &Entry, life: &Life) -> String {
    let subject = match group.table {
        Table::A => format!(
            "‘{}’, for an asset used in {},",
            lead_label(group, entry),
            group_name(group)
        ),
        Table::B => format!(
            "‘{}’ in Table B, which applies where no Table A row applies to the asset in its industry,",
            lead_label(group, entry)
        ),
    };
    let updated = entry.last_updated.as_deref().map(date);
    let ending = |by: &str, when: &str| match &updated {
        Some(updated) => format!(" {by}, last reviewed{when} on {updated}."),
        None => format!(" {by}."),
    };
    let life = years(life);
    let id = format!("({})", source.register_id);
    let options = [
        format!(
            "{subject} has an effective life of {life}{}",
            ending(
                &format!(
                    "under the Commissioner’s {} effective life determination {id}",
                    source.year()
                ),
                " and determined"
            )
        ),
        format!(
            "{subject} has an effective life of {life}{}",
            ending(&id, " and determined")
        ),
        format!(
            "{subject} has an effective life of {life}{}",
            ending(&id, "")
        ),
    ];
    let fits = options
        .iter()
        .find(|text| text.split_whitespace().count() <= LEAD_WORDS);
    esc(fits.unwrap_or(&options[options.len() - 1]))
}

fn trail(site: &Site, row: RowRef) -> Trail {
    let group = site.group(row.0);
    let mut trail = match row.1 {
        Some(_) => trail_to_group(site, row.0),
        None => trail_to_index(group.table),
    };
    let url = site.url(row);
    trail.push((site.head(url).h1.clone(), url.to_owned()));
    trail
}

/// The page's text. Its heading and the end of its trail are the row's settled H1.
pub fn render(site: &Site, row: RowRef) -> String {
    let group = site.group(row.0);
    let entry = site.entry(row);
    let life = entry
        .life
        .as_ref()
        .expect("an asset page is for a row with a life");
    let trail = trail(site, row);
    let head = site.head(site.url(row));
    let mut out = opening(
        site,
        &trail,
        &head.title,
        &head.description,
        &lead(&site.data.source, group, entry, life),
    );
    out.push_str(&facts(site, row, life));
    out.push_str(&notes::reading(group, entry));
    out.push_str(&nearby(site, row));
    out.push_str(&elsewhere(site, row));
    out.push_str(&super::name::pointer(site, row));
    out.push_str(&notes::calculator(life));
    out.push_str(&ending(site, &trail, &head.description));
    out
}

fn fact(name: &str, value: &str) -> String {
    format!("                <tr><th scope=\"row\">{name}</th><td>{value}</td></tr>\n")
}

fn facts(site: &Site, row: RowRef, life: &Life) -> String {
    let group = site.group(row.0);
    let entry = site.entry(row);
    let source = &site.data.source;
    let mut rows = fact("Row", &esc(entry.text()));
    let above = &entry.path[..entry.path.len() - 1];
    let above: Vec<String> = match (group.table, row.1) {
        (Table::A, _) => above.iter().map(|text| esc(text)).collect(),
        (Table::B, Some(_)) => std::iter::once(&group.heading)
            .chain(above)
            .map(|text| esc(text))
            .collect(),
        (Table::B, None) => Vec::new(),
    };
    if !above.is_empty() {
        rows.push_str(&fact("Under", &above.join(" / ")));
    }
    rows.push_str(&fact("Table", &esc(&notes::table_place(group))));
    rows.push_str(&fact("Effective life", &esc(&years(life))));
    rows.push_str(&fact(
        "Prime cost rate",
        &format!("{} (100% ÷ life, section 40-75)", prime_cost(life)),
    ));
    rows.push_str(&fact(
        "Diminishing value rate",
        &format!(
            "{} (200% ÷ life, section 40-72, for an asset you started to hold on or after 10 May 2006)",
            diminishing_value(life)
        ),
    ));
    let updated = entry
        .last_updated
        .as_deref()
        .map_or_else(|| "Not stated".to_owned(), date);
    rows.push_str(&fact("Last reviewed and determined", &esc(&updated)));
    rows.push_str(&notes::marks(&entry.flags));
    format!(
        "        <section id=\"life\">\n        <h2>Effective life and rates</h2>\n        <div class=\"table-scroll\" role=\"region\" aria-label=\"Effective life and rates\" tabindex=\"0\">\n        <table class=\"facts facts--kv\">\n          <caption>Effective life and rates. Data from <a href=\"#source\">determination {}</a>, registered on {}.</caption>\n          <tbody>\n{rows}          </tbody>\n        </table>\n        </div>\n        </section>\n",
        esc(&source.register_id),
        date(&source.registered)
    )
}

fn where_cell(group: &Group) -> String {
    match group.table {
        Table::A => group_name(group),
        Table::B => format!("Table B, {}", group_name(group)),
    }
}

/// A table of rows with a life, each linked to its page; this page's own row is not linked.
pub(super) fn rows_table(
    site: &Site,
    label: &str,
    rows: &[RowRef],
    current: Option<RowRef>,
    place: bool,
) -> String {
    let mut body = String::new();
    for &row in rows {
        let entry = site.entry(row);
        let Some(life) = &entry.life else { continue };
        let name = esc(entry.text());
        let cell = if Some(row) == current {
            format!("{name} (this page)")
        } else {
            site.row_link(row)
        };
        let where_ = if place {
            format!("<td>{}</td>", esc(&where_cell(site.group(row.0))))
        } else {
            String::new()
        };
        body.push_str(&format!(
            "              <tr><th scope=\"row\">{cell}</th>{where_}<td>{}</td><td>{}</td><td>{}</td></tr>\n",
            esc(&years(life)),
            prime_cost(life),
            diminishing_value(life)
        ));
    }
    let head_place = if place {
        "<th scope=\"col\">Industry or table</th>"
    } else {
        ""
    };
    format!(
        "        <div class=\"table-scroll\" role=\"region\" aria-label=\"{label}\" tabindex=\"0\">\n        <table class=\"facts facts--figures\">\n          <caption>{label}. Effective lives and rates from the <a href=\"#source\">source determination</a>.</caption>\n          <thead><tr><th scope=\"col\">Row</th>{head_place}<th scope=\"col\">Life</th><th scope=\"col\">Prime cost</th><th scope=\"col\">Diminishing value</th></tr></thead>\n          <tbody>\n{body}          </tbody>\n        </table>\n        </div>\n",
        label = esc(label)
    )
}

/// The rows with a life under the same heading, up to 6 either side of this one.
fn nearby(site: &Site, row: RowRef) -> String {
    let Some(index) = row.1 else {
        return String::new();
    };
    let group = site.group(row.0);
    let path = &group.entries[index].path;
    let parent = &path[..path.len() - 1];
    let siblings: Vec<usize> = (0..group.entries.len())
        .filter(|&i| {
            let other = &group.entries[i];
            other.life.is_some() && other.path.len() == path.len() && other.path.starts_with(parent)
        })
        .collect();
    if siblings.len() < 2 {
        return String::new();
    }
    let at = siblings.iter().position(|&i| i == index).unwrap_or(0);
    let shown: Vec<RowRef> = siblings[at.saturating_sub(6)..(at + 7).min(siblings.len())]
        .iter()
        .map(|&i| (row.0, Some(i)))
        .collect();
    let under = parent.last().map_or_else(
        || group_name(group),
        |text| text.trim_end_matches(':').to_owned(),
    );
    let heading = format!("Other rows under {under}");
    let more = if shown.len() < siblings.len() {
        format!(
            "        <p>{} rows share this heading. The <a href=\"{}\">{}</a> page lists them all.</p>\n",
            siblings.len(),
            site.plan.group_urls[row.0],
            esc(&group_name(group))
        )
    } else {
        String::new()
    };
    format!(
        "        <section id=\"nearby\">\n        <h2>{}</h2>\n{}{more}        </section>\n",
        esc(&heading),
        rows_table(site, &heading, &shown, Some(row), false)
    )
}

/// Rows in other groups with matching core names. Their qualifiers can differ.
fn elsewhere(site: &Site, row: RowRef) -> String {
    let entry = site.entry(row);
    let others: Vec<RowRef> = site
        .same_words
        .get(&key(entry.text()))
        .into_iter()
        .flatten()
        .copied()
        .filter(|other| other.0 != row.0)
        .collect();
    if others.is_empty() {
        return String::new();
    }
    let shown = &others[..others.len().min(20)];
    let note = if others.len() > shown.len() {
        format!(" The first {} of {} are shown.", shown.len(), others.len())
    } else {
        String::new()
    };
    format!(
        "        <section id=\"elsewhere\">\n        <h2>Similarly named rows</h2>\n        <p>Compare the full row description and industry. Similar names can cover different equipment or effective lives under section 6 of the determination.{note}</p>\n{}        </section>\n",
        rows_table(site, "Similarly named rows", shown, None, true)
    )
}
