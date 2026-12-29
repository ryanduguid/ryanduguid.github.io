// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! What every page can look up: the data, the addresses and the rows that share wording.
use super::load::{Data, Entry, Group, Table};
use super::{BASE_URL, Kind, Plan, Result, address, asset, group, name, title_names, unique};
use std::collections::HashMap;

/// A row with a life, by its group and its place there: `None` for a Table B top-level row.
pub type RowRef = (usize, Option<usize>);

pub struct Site<'a> {
    pub data: &'a Data,
    pub plan: &'a Plan,
    /// The rows with a life whose own wording, without asides, gives the same words.
    pub same_words: HashMap<Vec<String>, Vec<RowRef>>,
    /// The place in the plan's names of each name with a page, by its words.
    pub names: HashMap<Vec<String>, usize>,
    /// Each page's H1, title and description, by address; no 2 pages share one.
    heads: HashMap<&'a str, Head>,
}

/// What names a page: its H1 (also the end of its trail), its title and description.
pub struct Head {
    pub h1: String,
    pub title: String,
    pub description: String,
    pub link_label: String,
}

/// Each page's candidates for its H1, title and description, plainest first.
fn candidates(data: &Data, plan: &Plan) -> [Vec<Vec<String>>; 3] {
    let mut out: [Vec<Vec<String>>; 3] = Default::default();
    for page in &plan.pages {
        let [h1, title, description] = match page.kind {
            Kind::Index(table) => group::index_candidates(&data.source, table),
            Kind::Names => name::index_candidates(&data.source, plan.names.len()),
            Kind::Name(index) => name::candidates_for(data, &plan.names[index]),
            Kind::Group => group::candidates(&data.groups[page.group]),
            Kind::Asset(row) => {
                let group = &data.groups[page.group];
                let entry = self_entry(data, (page.group, row));
                let life = entry
                    .life
                    .as_ref()
                    .expect("an asset page is for a row with a life");
                [
                    asset::h1_candidates(group, entry),
                    title_names::find(&page.url).map_or_else(
                        || asset::title_candidates(group, entry, life),
                        |name| vec![asset::title(name, life)],
                    ),
                    asset::description_candidates(&data.source, group, entry, life),
                ]
            }
        };
        let title = title
            .into_iter()
            .map(|title| {
                if title.chars().count() < 30 {
                    format!("{title} ({})", data.source.register_id)
                } else {
                    title
                }
            })
            .collect();
        out[0].push(h1);
        out[1].push(title);
        out[2].push(description);
    }
    out
}

/// The words a row is matched on across groups: its wording without bracketed asides.
pub fn key(text: &str) -> Vec<String> {
    address::words(&address::core(text))
}

fn link_labels(data: &Data, plan: &Plan, headings: &[String]) -> Result<Vec<String>> {
    let options: Vec<_> = plan
        .pages
        .iter()
        .zip(headings)
        .map(|(page, heading)| match page.kind {
            Kind::Asset(entry) => asset::link_candidates(
                &data.groups[page.group],
                self_entry(data, (page.group, entry)),
            ),
            _ => vec![heading.clone()],
        })
        .collect();
    unique::settle("link label", &options)
}

impl<'a> Site<'a> {
    pub fn new(data: &'a Data, plan: &'a Plan) -> Result<Self> {
        let mut same_words: HashMap<Vec<String>, Vec<RowRef>> = HashMap::new();
        for page in &plan.pages {
            if let Kind::Asset(entry) = page.kind {
                let row = (page.group, entry);
                same_words
                    .entry(key(self_entry(data, row).text()))
                    .or_default()
                    .push(row);
            }
        }
        let [h1s, titles, mut descriptions] = candidates(data, plan);
        let h1s = unique::settle("heading", &h1s)?;
        let labels = link_labels(data, plan, &h1s)?;
        let titles = unique::settle("title", &titles)?;
        for ((page, title), options) in plan.pages.iter().zip(&titles).zip(&mut descriptions) {
            if let Kind::Asset(at) = page.kind {
                let entry = self_entry(data, (page.group, at));
                options.extend(asset::description_from_title(title, entry));
                asset::heading_first(options, &data.groups[page.group], entry);
                // A name chosen for the title names the row in the description too.
                if title_names::find(&page.url).is_some() {
                    options.splice(0..0, asset::whole_title_descriptions(title, entry));
                }
            } else if matches!(page.kind, Kind::Group) {
                options.push(format!("{title}: every row with its prime cost and diminishing value rates and last update date."));
            }
            options.retain(|text| {
                text.chars().count() <= asset::DESCRIPTION_MAX
                    && text.split_once('…').is_none_or(|(prefix, _)| {
                        prefix.trim().chars().count() >= 20 && prefix.split_whitespace().count() > 1
                    })
            });
        }
        let descriptions = unique::settle("description", &descriptions)?;
        let heads = plan
            .pages
            .iter()
            .zip(h1s.into_iter().zip(titles).zip(descriptions).zip(labels))
            .map(|(page, (((h1, title), description), link_label))| {
                (
                    page.url.as_str(),
                    Head {
                        h1,
                        title,
                        description,
                        link_label,
                    },
                )
            })
            .collect();
        let names = plan
            .names
            .iter()
            .enumerate()
            .map(|(index, name)| (name.key.clone(), index))
            .collect();
        Ok(Site {
            data,
            plan,
            same_words,
            names,
            heads,
        })
    }

    /// The settled H1, title and description of the page at an address.
    pub fn head(&self, url: &str) -> &Head {
        self.heads.get(url).expect("every page has a head")
    }

    /// Preserve the instrument's wording and distinguish repeated row names for link navigation.
    pub fn row_link(&self, row: RowRef) -> String {
        let url = self.url(row);
        let label = &self.head(url).link_label;
        let name = super::head::esc(label);
        let entry = self.entry(row);
        if label != entry.text()
            || self
                .same_words
                .get(&key(entry.text()))
                .is_some_and(|rows| rows.len() > 1)
        {
            let qualifier = label
                .strip_prefix(entry.text())
                .and_then(|tail| tail.strip_prefix(" ("))
                .and_then(|tail| tail.strip_suffix(')'))
                .unwrap_or("");
            let mut context = asset::context(self.group(row.0), entry);
            context.retain(|part| !qualifier.split(" / ").any(|shown| shown == part));
            if !context.is_empty() {
                let context = super::head::esc(&context.join(", "));
                return format!("<a href=\"{url}\" aria-label=\"{name}, {context}\">{name}</a>");
            }
        }
        format!("<a href=\"{url}\">{name}</a>")
    }

    pub fn group(&self, index: usize) -> &'a Group {
        &self.data.groups[index]
    }

    pub fn entry(&self, row: RowRef) -> &'a Entry {
        self_entry(self.data, row)
    }

    /// The address of a row with a life.
    pub fn url(&self, (group, entry): RowRef) -> &'a str {
        match entry {
            None => &self.plan.group_urls[group],
            Some(entry) => self.plan.entry_urls[group][entry]
                .as_deref()
                .expect("a row with a life has an address"),
        }
    }

    /// The group named exactly by a cross-reference such as 'see Table B Computers'; the
    /// determination writes 'See' as well as 'see'.
    pub fn cross_reference(&self, text: &str) -> Option<&'a str> {
        let (_, target) = text
            .split_once(" – see Table ")
            .or_else(|| text.split_once(" – See Table "))?;
        let (table, name) = target.split_at_checked(2)?;
        let table = match table {
            "A " => Table::A,
            "B " => Table::B,
            _ => return None,
        };
        let name = name.split(" (").next().unwrap_or(name).trim();
        let found = self.data.groups.iter().position(|group| {
            group.table == table && address::core(&group.heading).trim() == name && !group.general
        })?;
        Some(&self.plan.group_urls[found])
    }
}

pub(super) fn self_entry(data: &Data, (group, entry): RowRef) -> &Entry {
    let group = &data.groups[group];
    match entry {
        None => group
            .top
            .as_ref()
            .expect("a Table B group has its top-level row"),
        Some(entry) => &group.entries[entry],
    }
}

/// The name of a group as its pages show it: Table B headings lose their trailing colon.
pub fn group_name(group: &Group) -> String {
    group.heading.trim_end_matches(':').to_owned()
}

/// The index pages that list every group of a table.
pub fn index_url(table: Table) -> String {
    format!("{BASE_URL}{}/", address::folder(table))
}

pub fn index_name(table: Table) -> &'static str {
    match table {
        Table::A => "Table A: effective lives by industry",
        Table::B => "Table B: effective lives by asset",
    }
}
