// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The pages that gather one asset name across industries: which names get a page, the
//! rows each page lists, and the pages themselves. A name is a row's own wording without
//! its bracketed asides and with plurals folded, so 'Carpet' and 'Carpets (excluding fixed
//! carpet tiles)' are one name.
use super::address::{core, words};
use super::asset::{DESCRIPTION_MAX, rows_table};
use super::figures::{count, years};
use super::group::{ending, opening};
use super::head::{TITLE_MAX, esc};
use super::load::{Data, Source, Table};
use super::site::{RowRef, Site, index_name, index_url as site_index_url, self_entry};
use super::{BASE_URL, Trail};
use crate::effective_life::Life;
use std::collections::{HashMap, HashSet};

/// The folder the name pages live in, below the family's address.
pub const FOLDER: &str = "compare";
/// What the index of the name pages is called.
pub const INDEX_NAME: &str = "Effective lives by asset name";
/// The fewest rows a name page lists: 2 rows are compared well enough on their own pages.
const ROWS_MIN: usize = 3;
/// Row names that are plural but name no asset when read without their heading.
const NOT_ASSETS: [&str; 10] = [
    "Accessories",
    "Non ferrous",
    "Other assets",
    "Other pumps",
    "Others",
    "Permanent types",
    "Portable types",
    "Tops",
    "Used for car and light truck repairs",
    "Used for heavy vehicle repairs",
];
/// The words that end the part of a row's wording listing what it covers: what a row
/// excludes is not in it, and what it incorporates is a component, not a separate asset
/// (paragraph 4 of the guide to Schedule 2).
const STOPS: [&str; 3] = ["excluding", "except", "incorporating"];
/// The words that do so only in a bracketed aside, as in '(other than trailers)'. Outside
/// one they describe the asset, as in 'greater than 4.5 tonnes'.
const ASIDE_STOPS: [&str; 2] = ["not", "than"];

/// An asset name that rows in 2 or more groups carry, with the rows its page lists.
pub struct Name {
    /// The name's words with plurals folded: what the address map knows the page by.
    pub key: Vec<String>,
    /// The name as most of its rows word it, such as 'Hot water systems'.
    pub label: String,
    /// The rows whose own name, or a heading above them, is this name.
    pub named: Vec<RowRef>,
    /// Whether a heading, not its own wording, gives any of those rows the name.
    pub headed: bool,
    /// The other rows whose wording ends with the name, starts with it or lists it.
    pub related: Vec<RowRef>,
}

fn plural(word: &str) -> bool {
    word.len() > 3 && word.ends_with('s') && !word.ends_with("ss")
}

fn fold(word: &str) -> &str {
    if plural(word) {
        &word[..word.len() - 1]
    } else {
        word
    }
}

/// The words a name is matched on: its wording without asides, plurals folded.
fn key(text: &str) -> Vec<String> {
    words(&core(text))
        .iter()
        .map(|word| fold(word).to_owned())
        .collect()
}

/// A row with a life and the wording it sits under, outermost first: the headings above
/// it and, in Table B, the top-level row above those.
struct Row<'a> {
    at: RowRef,
    parts: Vec<&'a str>,
}

fn rows(data: &Data) -> Vec<Row<'_>> {
    let mut out = Vec::new();
    for (index, group) in data.groups.iter().enumerate() {
        let top = (group.table == Table::B).then_some(group.heading.as_str());
        if group.top.as_ref().is_some_and(|row| row.life.is_some()) {
            out.push(Row {
                at: (index, None),
                parts: top.into_iter().collect(),
            });
        }
        for (at, entry) in group.entries.iter().enumerate() {
            if entry.life.is_some() {
                out.push(Row {
                    at: (index, Some(at)),
                    parts: top
                        .into_iter()
                        .chain(entry.path.iter().map(String::as_str))
                        .collect(),
                });
            }
        }
    }
    out
}

/// A phrase of a row's wording: its words, and whether it sits in a bracketed aside.
type Phrase = (Vec<String>, bool);

/// The phrases of a row's wording. Brackets, commas, semicolons, colons, slashes, dashes,
/// 'and' and 'or' end a phrase. A stop word ends the reading until the brackets it sits in
/// close, so one outside brackets ends it for the row.
fn phrases(text: &str) -> Vec<Phrase> {
    let mut out = Vec::new();
    let mut depth = 0usize;
    // The depth of brackets a stop word was met at.
    let mut stopped: Option<usize> = None;
    let mut piece = String::new();
    for c in text.chars().chain(std::iter::once(',')) {
        if !matches!(c, '(' | ')' | ',' | ';' | ':' | '/' | '\u{2013}') {
            piece.push(c);
            continue;
        }
        let mut phrase = Vec::new();
        for word in words(&piece) {
            if STOPS.contains(&word.as_str()) || (depth > 0 && ASIDE_STOPS.contains(&word.as_str()))
            {
                stopped = Some(depth);
            }
            if stopped.is_some() {
                break;
            }
            if word == "and" || word == "or" {
                out.push((std::mem::take(&mut phrase), depth > 0));
            } else {
                phrase.push(word);
            }
        }
        out.push((phrase, depth > 0));
        piece.clear();
        match c {
            '(' => depth += 1,
            ')' => {
                depth = depth.saturating_sub(1);
                stopped = stopped.filter(|&at| at <= depth);
            }
            _ => {}
        }
    }
    out.retain(|(phrase, _)| !phrase.is_empty());
    out
}

/// Whether a phrase names the asset: it ends with the name, or starts with it in the
/// plural, as 'Trailers having a gross vehicle mass greater than 4.5 tonnes' does. Outside
/// an aside the name's last word must be worded as `last`, the label's own, so 'Trailer or
/// truck mounted' is no trailer; an aside lists singly what the row covers.
fn names_asset(key: &[String], last: &str, (phrase, aside): &Phrase) -> bool {
    let size = key.len();
    if phrase.len() < size {
        return false;
    }
    let is_name = |part: &[String]| {
        part.iter()
            .map(|word| fold(word))
            .eq(key.iter().map(String::as_str))
            && (*aside || part[size - 1] == last)
    };
    is_name(&phrase[phrase.len() - size..])
        || (is_name(&phrase[..size]) && plural(&phrase[size - 1]))
}

/// The names that stand by themselves somewhere: a top-level row or heading of a group.
fn top_level(data: &Data) -> HashSet<Vec<String>> {
    let mut out = HashSet::new();
    for group in &data.groups {
        match group.table {
            Table::A => out.extend(
                group
                    .entries
                    .iter()
                    .filter(|entry| entry.path.len() == 1)
                    .map(|entry| key(entry.text())),
            ),
            Table::B => {
                out.insert(key(&group.heading));
            }
        }
    }
    out
}

/// Each distinct item with the times it occurs: the most frequent first, and on a tie
/// the one met first.
fn tally<T: PartialEq>(items: impl Iterator<Item = T>) -> Vec<(T, usize)> {
    let mut out: Vec<(T, usize)> = Vec::new();
    for item in items {
        match out.iter_mut().find(|(seen, _)| *seen == item) {
            Some((_, uses)) => *uses += 1,
            None => out.push((item, 1)),
        }
    }
    out.sort_by_key(|entry| std::cmp::Reverse(entry.1));
    out
}

/// The wording most of the rows use, without asides.
fn label(rows: &[&Row]) -> String {
    let wordings = rows.iter().map(|row| {
        core(row.parts[row.parts.len() - 1])
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    });
    tally(wordings).swap_remove(0).0
}

/// The names that rows with a life carry in 2 or more groups and that read as an asset,
/// each with its label. A name reads as an asset when its last word is plural or it
/// stands by itself somewhere; 'Generally', 'Electric' and 'Stainless steel' do neither.
fn candidates(data: &Data, rows: &[Row]) -> Vec<(Vec<String>, String)> {
    let alone = top_level(data);
    let mut own: HashMap<Vec<String>, Vec<&Row>> = HashMap::new();
    for row in rows {
        own.entry(key(row.parts[row.parts.len() - 1]))
            .or_default()
            .push(row);
    }
    let excluded: Vec<Vec<String>> = NOT_ASSETS.iter().map(|text| key(text)).collect();
    own.into_iter()
        .filter(|(key, rows)| {
            let groups: HashSet<usize> = rows.iter().map(|row| row.at.0).collect();
            !key.is_empty() && groups.len() >= 2 && !excluded.contains(key)
        })
        .map(|(key, rows)| (key, label(&rows)))
        .filter(|(key, label)| {
            words(label).last().is_some_and(|word| plural(word)) || alone.contains(key)
        })
        .collect()
}

/// Every name with a page, in the order of their words, with the rows each page lists.
pub fn names(data: &Data) -> Vec<Name> {
    let rows = rows(data);
    let keys: Vec<Vec<Vec<String>>> = rows
        .iter()
        .map(|row| row.parts.iter().map(|part| key(part)).collect())
        .collect();
    let phrases: Vec<Vec<Phrase>> = rows
        .iter()
        .map(|row| phrases(row.parts[row.parts.len() - 1]))
        .collect();
    let mut out = Vec::new();
    for (key, label) in candidates(data, &rows) {
        let last = words(&label).pop().expect("a label has a word");
        let mut name = Name {
            key,
            label,
            named: Vec::new(),
            headed: false,
            related: Vec::new(),
        };
        for (at, row) in rows.iter().enumerate() {
            if keys[at].contains(&name.key) {
                name.headed |= keys[at].last() != Some(&name.key);
                name.named.push(row.at);
            } else if phrases[at]
                .iter()
                .any(|phrase| names_asset(&name.key, &last, phrase))
            {
                name.related.push(row.at);
            }
        }
        if name.named.len() + name.related.len() >= ROWS_MIN {
            out.push(name);
        }
    }
    out.sort_by(|a, b| a.key.cmp(&b.key));
    out
}

/// The address of the page that lists every name.
pub fn index_url() -> String {
    format!("{BASE_URL}{FOLDER}/")
}

/// The name page of a row: its own name's, else that of the nearest heading above it.
fn of(site: &Site, (group, entry): RowRef) -> Option<usize> {
    let group = site.group(group);
    let top = (group.table == Table::B).then_some(&group.heading);
    let path = entry.map_or(&[][..], |at| &group.entries[at].path[..]);
    top.into_iter()
        .chain(path)
        .rev()
        .find_map(|part| site.names.get(&key(part)).copied())
}

fn lives<'a>(data: &'a Data, rows: &'a [RowRef]) -> impl Iterator<Item = &'a Life> {
    rows.iter().map(|&row| {
        self_entry(data, row)
            .life
            .as_ref()
            .expect("a name page lists rows with a life")
    })
}

/// The shortest and the longest of the rows' lives, as '10 years' or '10 to 15 years'.
fn span(data: &Data, rows: &[RowRef]) -> String {
    let by_months = |life: &&Life| life.months;
    let shortest = lives(data, rows)
        .min_by_key(by_months)
        .expect("a name has a row");
    let longest = lives(data, rows)
        .max_by_key(by_months)
        .expect("a name has a row");
    if shortest.months == longest.months {
        years(shortest)
    } else {
        format!("{} to {}", shortest.years, years(longest))
    }
}

/// What the rows' lives have in common: the one life, or the life most of them give.
fn lives_note(data: &Data, rows: &[RowRef]) -> String {
    match tally(lives(data, rows))[..] {
        [(life, _)] => format!(
            "Every row of this name has an effective life of {}.",
            years(life)
        ),
        [(life, most), (_, next), ..] if most > next => format!(
            "The lives differ: {most} of the {} rows have an effective life of {}.",
            rows.len(),
            years(life)
        ),
        _ => "The lives differ from row to row.".to_owned(),
    }
}

/// The label followed by each tail that leaves the text within `max` characters.
fn fitting(label: &str, tails: &[String], max: usize) -> Vec<String> {
    tails
        .iter()
        .map(|tail| format!("{label}{tail}"))
        .filter(|text| text.chars().count() <= max)
        .collect()
}

/// A name page's H1, title and description candidates: the fullest that fits comes first.
pub fn candidates_for(data: &Data, name: &Name) -> [Vec<String>; 3] {
    let h1 = ": effective life by industry";
    let titles = [
        ": effective life and depreciation rates by industry",
        h1,
        ": effective life",
        "",
    ]
    .map(String::from);
    let rows = format!(
        ": effective life of {} in {} rows of the {} determination, by industry",
        span(data, &name.named),
        count(name.named.len()),
        data.source.year()
    );
    let descriptions = [
        format!("{rows}, with prime cost and diminishing value rates."),
        format!("{rows}, with both depreciation rates."),
        format!("{rows}."),
    ];
    [
        vec![format!("{}{h1}", name.label)],
        fitting(&name.label, &titles, TITLE_MAX),
        fitting(&name.label, &descriptions, DESCRIPTION_MAX),
    ]
}

/// The index page's H1, title and description, each its only candidate.
pub fn index_candidates(source: &Source, names: usize) -> [Vec<String>; 3] {
    [
        vec![INDEX_NAME.to_owned()],
        vec![format!("{INDEX_NAME}, compared across industries")],
        vec![format!(
            "{} asset names that the {} effective life determination uses in more than one industry or table, each linking to a comparison of its rows, lives and rates.",
            count(names),
            source.year()
        )],
    ]
}

fn trail_to_index() -> Trail {
    vec![
        ("Home".into(), "/".into()),
        ("Tools".into(), "/tools/".into()),
        ("Depreciation rates".into(), BASE_URL.into()),
        (INDEX_NAME.into(), index_url()),
    ]
}

/// Where the rows of a name sit: its Table A industries, Table B, or both. A name is in 2
/// or more groups, so one with a single industry is in Table B too.
fn places(industries: usize, table_b: bool) -> String {
    match (industries, table_b) {
        (0, _) => "in Table B".to_owned(),
        (1, _) => "in 1 industry and Table B".to_owned(),
        (_, false) => format!("across {industries} industries"),
        (_, true) => format!("across {industries} industries and Table B"),
    }
}

/// How a name's rows come by it: 'named', or 'named or headed' when a heading gives it.
fn named(name: &Name) -> &'static str {
    if name.headed {
        "named or headed"
    } else {
        "named"
    }
}

fn in_table_b(site: &Site, row: &RowRef) -> bool {
    site.group(row.0).table == Table::B
}

fn lead(site: &Site, name: &Name) -> String {
    let industries: HashSet<usize> = name
        .named
        .iter()
        .filter(|row| !in_table_b(site, row))
        .map(|row| row.0)
        .collect();
    format!(
        "Rows {} ‘{}’ have an effective life of {} in the Commissioner’s {} effective life determination, which lists {} of them {}.",
        named(name),
        esc(&name.label),
        span(site.data, &name.named),
        site.data.source.year(),
        count(name.named.len()),
        places(
            industries.len(),
            name.named.iter().any(|row| in_table_b(site, row))
        )
    )
}

fn rows_section(site: &Site, id: &str, heading: &str, note: &str, rows: &[RowRef]) -> String {
    format!(
        "        <section id=\"{id}\">\n        <h2>{}</h2>\n        <p>{note}</p>\n{}        </section>\n",
        esc(heading),
        rows_table(site, heading, rows, None, true)
    )
}

/// What a name page says of Table B: that its rows show it, or where a matching row is.
fn table_b_note(site: &Site, name: &Name) -> String {
    if name.named.iter().any(|row| in_table_b(site, row)) {
        return "The rows below show which of them are in Table B.".to_owned();
    }
    let related = name
        .related
        .iter()
        .filter(|row| in_table_b(site, row))
        .count();
    let related = if related == 0 {
        String::new()
    } else {
        format!(
            " The related rows below include {} from Table B.",
            count(related)
        )
    };
    format!(
        "No Table B row has this name, so find the row that matches your asset in <a href=\"{}\">{}</a>.{related}",
        site_index_url(Table::B),
        index_name(Table::B)
    )
}

/// The page for one name: which row applies, the rows of that name and the related rows.
pub fn render(site: &Site, index: usize) -> String {
    let name = &site.plan.names[index];
    let url = &site.plan.name_urls[index];
    let head = site.head(url);
    let mut trail = trail_to_index();
    trail.push((head.h1.clone(), url.clone()));
    let mut out = opening(
        site,
        &trail,
        &head.title,
        &head.description,
        &lead(site, name),
    );
    let table_b = table_b_note(site, name);
    out.push_str(&format!(
        "        <section id=\"reading\">\n        <h2>Which row applies</h2>\n        <p>Use the Table A row for your industry if the asset matches it exactly or is of a kind that falls within or broadly satisfies the function described (subsection 6(2)). If your industry has no such row, use the matching Table B row (subsection 6(3)). {table_b}</p>\n        <p>Similar names can cover different equipment, so read each row’s full description and the headings above it before choosing. See <a href=\"{BASE_URL}#which-determination\">which determination applies</a> to your asset.</p>\n        </section>\n"
    ));
    out.push_str(&rows_section(
        site,
        "rows",
        &format!("Rows {} ‘{}’", named(name), name.label),
        &lives_note(site.data, &name.named),
        &name.named,
    ));
    if !name.related.is_empty() {
        out.push_str(&rows_section(
            site,
            "related",
            "Related rows",
            &format!(
                "Related rows name a narrower kind of ‘{}’ or include it in the assets they cover. Check that a row’s description fits before using it.",
                esc(&name.label)
            ),
            &name.related,
        ));
    }
    out.push_str(&format!(
        "        <section id=\"work-it-out\">\n        <h2>Work out a deduction</h2>\n        <p>The <a href=\"{BASE_URL}#deduction\">depreciation calculator</a> uses your cost, start date and the effective life of the row that applies to work out each year’s decline in value.</p>\n        </section>\n"
    ));
    out.push_str(&ending(site, &trail, &head.description));
    out
}

/// The page listing every name, a table for each first letter.
pub fn render_index(site: &Site) -> String {
    let trail = trail_to_index();
    let head = site.head(&trail[trail.len() - 1].1);
    let lead = format!(
        "{} asset names that the Commissioner’s {} effective life determination uses in more than one industry or table. Choose a name to compare its rows.",
        count(site.plan.names.len()),
        site.data.source.year()
    );
    let mut out = opening(site, &trail, &head.title, &head.description, &lead);
    let close = "          </tbody>\n        </table>\n        </div>\n        </section>\n";
    let mut letter = "";
    for (name, url) in site.plan.names.iter().zip(&site.plan.name_urls) {
        // A name's words are ASCII, so its first letter is the first byte.
        let first = &name.key[0][..1];
        if letter != first {
            if !letter.is_empty() {
                out.push_str(close);
            }
            letter = first;
            let heading = first.to_ascii_uppercase();
            out.push_str(&format!(
                "        <section id=\"names-{first}\">\n        <h2>{heading}</h2>\n        <div class=\"table-scroll\" role=\"region\" aria-label=\"Asset names starting with {heading}\" tabindex=\"0\">\n        <table class=\"facts facts--figures\">\n          <caption>Asset names starting with {heading}, with the number of rows of each name and their effective lives from the <a href=\"#source\">source determination</a>.</caption>\n          <thead><tr><th scope=\"col\">Asset name</th><th scope=\"col\">Rows of that name</th><th scope=\"col\">Effective life</th></tr></thead>\n          <tbody>\n"
            ));
        }
        out.push_str(&format!(
            "              <tr><th scope=\"row\"><a href=\"{url}\">{}</a></th><td>{}</td><td>{}</td></tr>\n",
            esc(&name.label),
            count(name.named.len()),
            esc(&span(site.data, &name.named))
        ));
    }
    out.push_str(close);
    out.push_str(&ending(site, &trail, &head.description));
    out
}

/// A row page's pointer to the name page that lists the row by name.
pub fn pointer(site: &Site, row: RowRef) -> String {
    let Some(index) = of(site, row) else {
        return String::new();
    };
    let name = &site.plan.names[index];
    let url = &site.plan.name_urls[index];
    format!(
        "        <section id=\"by-name\">\n        <h2>Compare across industries</h2>\n        <p><a href=\"{url}\">{}</a> compares the {} rows {} ‘{}’, with the industry, effective life and rates of each.</p>\n        </section>\n",
        esc(&site.head(url).h1),
        count(name.named.len()),
        named(name),
        esc(&name.label)
    )
}
