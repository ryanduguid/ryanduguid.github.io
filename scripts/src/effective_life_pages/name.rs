// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The pages that gather one asset name across industries: which names get a page and the
//! rows each page lists. A name is a row's own wording without its bracketed asides and
//! with plurals folded, so 'Carpet' and 'Carpets (excluding fixed carpet tiles)' are one
//! name. `page` writes the pages.
use super::BASE_URL;
use super::address::{core, words};
use super::load::{Data, Group, Table};
use super::site::{RowRef, Site};
use std::collections::{HashMap, HashSet};

mod page;
pub use page::{
    candidates_for, group_links, index_candidates, index_pointer, pointer, render, render_index,
};

/// The folder the name pages live in, below the family's address.
pub const FOLDER: &str = "compare";
/// What the index of the name pages is called.
pub const INDEX_NAME: &str = "Effective lives by asset name";
/// The fewest rows a name page lists: 2 rows are compared well enough on their own pages.
const ROWS_MIN: usize = 3;
/// Row names that are plural but name no asset when read without their heading.
const NOT_ASSETS: [&str; 11] = [
    "Accessories",
    "Fittings",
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
/// Rows whose own wording says only which kind of their heading's asset they are, or what
/// it serves: a 'Roller' under 'Crushers' is a crusher, not a roller. Each is a heading and
/// a row under it.
const KINDS: [(&str, &str); 5] = [
    ("Battery chargers", "Forklifts"),
    ("Chillers", "Centrifugal"),
    ("Crushers", "Roller"),
    ("Loading arms", "Terminal"),
    ("Presses", "Basket"),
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

/// A row with a life and the wording it sits under.
struct Row<'a> {
    at: RowRef,
    parts: Vec<&'a str>,
}

/// The wording a row sits under, outermost first: in Table B the top-level row, then the
/// headings above the row and its own wording, unless that is one of `KINDS`.
fn parts(group: &Group, entry: Option<usize>) -> Vec<&str> {
    let top = (group.table == Table::B).then_some(group.heading.as_str());
    let path = entry.map_or(&[][..], |at| &group.entries[at].path[..]);
    let mut out: Vec<&str> = top
        .into_iter()
        .chain(path.iter().map(String::as_str))
        .collect();
    if let [.., heading, own] = out[..]
        && KINDS
            .iter()
            .any(|kind| key(kind.0) == key(heading) && key(kind.1) == key(own))
    {
        out.pop();
    }
    out
}

fn rows(data: &Data) -> Vec<Row<'_>> {
    let mut out = Vec::new();
    for (index, group) in data.groups.iter().enumerate() {
        let top = group.top.as_ref().is_some_and(|row| row.life.is_some());
        let entries = group.entries.iter().enumerate();
        let with_life = entries.filter_map(|(at, entry)| entry.life.as_ref().map(|_| Some(at)));
        for entry in top.then_some(None).into_iter().chain(with_life) {
            out.push(Row {
                at: (index, entry),
                parts: parts(group, entry),
            });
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
    parts(site.group(group), entry)
        .iter()
        .rev()
        .find_map(|part| site.names.get(&key(part)).copied())
}

/// The distinct name pages referenced by rows with a life in a group, in plan order.
pub fn for_group(site: &Site, group: usize) -> Vec<usize> {
    let mut out: Vec<usize> = site
        .group(group)
        .entries
        .iter()
        .enumerate()
        .filter(|(_, entry)| entry.life.is_some())
        .filter_map(|(at, _)| of(site, (group, Some(at))))
        .collect();
    out.sort_unstable();
    out.dedup();
    out
}

/// Broader and narrower asset-name pages related by trailing word suffix (e.g. 'Mobile bins'
/// and 'Bins'). Broader names come longest-first; narrower names stay in alphabetical order.
pub fn related_names(names: &[Name], index: usize) -> (Vec<usize>, Vec<usize>) {
    let current = &names[index].key;
    let mut broader: Vec<usize> = (0..names.len())
        .filter(|&other| {
            let candidate = &names[other].key;
            current.len() > candidate.len() && current.ends_with(candidate)
        })
        .collect();
    broader.sort_by_key(|&other| (std::cmp::Reverse(names[other].key.len()), other));
    let narrower: Vec<usize> = (0..names.len())
        .filter(|&other| {
            let candidate = &names[other].key;
            candidate.len() > current.len() && candidate.ends_with(current)
        })
        .collect();
    (broader, narrower)
}
