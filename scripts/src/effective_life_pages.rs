// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! `site-tools build_effective_life_pages`: write and check a page for every effective
//! life in `tools/depreciation-rates/effective-life.json`, a page for each Table A
//! sub-industry and each top-level Table B row with rows under it, an index page for each
//! table, a page for each asset name used in more than one industry or table and an index
//! of those,
//! a text mirror of each page, the family's sitemap, its section `llms.txt` and the
//! address map, under `tools/depreciation-rates/`. Git holds 5 sample pages and ignores the
//! rest: `build_site::build` runs `--generate`, which writes them from the data file and the
//! address map before Jekyll. `--check` rebuilds them in memory and fails on any difference.
pub mod address;
mod asset;
mod command;
mod figures;
mod group;
mod head;
mod industry_meta;
mod json_ld;
pub mod load;
pub mod map;
mod name;
mod notes;
mod site;
mod table;
mod title_names;
mod unique;

pub(crate) use command::INDEXNOW_KEY;
pub use command::{Build, LLMS_REL, NAMES_REL, SITEMAP_REL, files, run};
pub(crate) use head::ORIGIN;
pub use head::{DANGLING_WORDS, SYMBOLS, TITLE_MAX};
use load::{Data, Group, Table};
use map::AddressMap;
pub use notes::guide_terms;

type Result<T> = std::result::Result<T, String>;

/// A breadcrumb trail: each step's name and address, the page itself last.
type Trail = Vec<(String, String)>;

/// Where the pages live, below the site root, and the address they share.
pub const BASE: &str = "tools/depreciation-rates";
pub const BASE_URL: &str = "/tools/depreciation-rates/";
/// The folders the generator owns; it writes nothing else except the files `command`
/// names beside them.
pub const FOLDERS: [&str; 3] = ["industry", "asset", name::FOLDER];

/// True for a path below the site root, such as
/// `tools/depreciation-rates/asset/computers/index.html`, inside the generated family.
pub fn is_page(rel: &str) -> bool {
    rel.strip_prefix(BASE)
        .and_then(|rest| rest.strip_prefix('/'))
        .and_then(|rest| rest.split_once('/'))
        .is_some_and(|(folder, _)| FOLDERS.contains(&folder))
}
/// The dates every page is first rendered with; `command` puts each page's own dates from
/// the address map in their place, so a page's content hash leaves its dates out.
pub const SENTINEL_PUBLISHED: &str = "1900-01-01";
pub const SENTINEL_MODIFIED: &str = "1900-01-02";

/// One page: a group, a row with a life, a table's index, an asset name or the index of
/// those names.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Kind {
    Group,
    /// A row with a life, by its index in its group's entries; a Table B top-level row
    /// with a life and no rows under it has `None`, and its group's address.
    Asset(Option<usize>),
    Index(Table),
    /// The page listing every asset name with a page.
    Names,
    /// An asset name across industries, by its place in the plan's names.
    Name(usize),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Page {
    pub group: usize,
    pub kind: Kind,
    /// What names the page in the address map: the table, then the group heading, then
    /// the row's headings and wording.
    pub key: Vec<String>,
    /// The page's address, such as `/tools/depreciation-rates/asset/computers/laptops/`.
    pub url: String,
}

/// The address of each group and of each of its rows that has a life, and every page.
pub struct Plan {
    pub group_urls: Vec<String>,
    /// For each group, the address of each entry; `None` for an entry with no life.
    pub entry_urls: Vec<Vec<Option<String>>>,
    /// The asset names with a page, and the address of each.
    pub names: Vec<name::Name>,
    pub name_urls: Vec<String>,
    pub pages: Vec<Page>,
}

/// A Table B top-level row with its own life is an asset page.
fn is_leaf(group: &Group) -> bool {
    group.top.as_ref().is_some_and(|top| top.life.is_some())
}

/// A Table B top-level row that only points to another row has no page.
pub fn is_cross_reference(group: &Group) -> bool {
    group.table == Table::B && !is_leaf(group) && group.entries.is_empty()
}

/// What starts the key of a name page and of the index of names.
const NAME_KEY: &str = "N";

fn table_key(table: Table) -> String {
    match table {
        Table::A => "A".into(),
        Table::B => "B".into(),
    }
}

/// The address a key keeps from the map, or else the rule's address, made unique against
/// every address the map holds by adding a digest of the key.
fn settle(map: &AddressMap, key: &[String], rule: String) -> String {
    if let Some(record) = map.get(key) {
        return record.url.clone();
    }
    if !map.has_url(&rule) {
        return rule;
    }
    let digest = address::digest(&key.join("\n"));
    format!("{}-{digest}/", rule.trim_end_matches('/'))
}

fn group_pages(
    plan: &mut Plan,
    map: &AddressMap,
    index: usize,
    group: &Group,
    slug: &str,
) -> Result<()> {
    let group_key = vec![table_key(group.table), group.heading.clone()];
    let url = settle(
        map,
        &group_key,
        format!("{BASE_URL}{}/{slug}/", address::folder(group.table)),
    );
    if is_leaf(group) && !group.entries.is_empty() {
        return Err(format!(
            "Table B '{}' has a life and rows under it",
            group.heading
        ));
    }
    if !is_cross_reference(group) {
        let kind = if is_leaf(group) {
            Kind::Asset(None)
        } else {
            Kind::Group
        };
        plan.pages.push(Page {
            group: index,
            kind,
            key: group_key.clone(),
            url: url.clone(),
        });
    }
    let urls = row_pages(plan, map, index, group, slug, &group_key, &url)?;
    plan.group_urls.push(url);
    plan.entry_urls.push(urls);
    Ok(())
}

/// The pages of a group's rows, each under the group's address; `None` for a heading.
fn row_pages(
    plan: &mut Plan,
    map: &AddressMap,
    index: usize,
    group: &Group,
    slug: &str,
    group_key: &[String],
    url: &str,
) -> Result<Vec<Option<String>>> {
    let slugs = address::entry_slugs(slug, &group.entries)?;
    let mut urls = Vec::with_capacity(slugs.len());
    for (at, (entry, row)) in group.entries.iter().zip(slugs).enumerate() {
        let Some(row) = row else {
            urls.push(None);
            continue;
        };
        let key: Vec<String> = group_key.iter().chain(&entry.path).cloned().collect();
        let row_url = settle(map, &key, format!("{url}{row}/"));
        plan.pages.push(Page {
            group: index,
            kind: Kind::Asset(Some(at)),
            key,
            url: row_url.clone(),
        });
        urls.push(Some(row_url));
    }
    Ok(urls)
}

/// The index of the asset names, then a page for each name.
fn name_pages(plan: &mut Plan, map: &AddressMap) {
    let index_key = vec![NAME_KEY.to_owned()];
    let index_url = settle(map, &index_key, name::index_url());
    plan.pages.push(Page {
        group: 0,
        kind: Kind::Names,
        key: index_key,
        url: index_url.clone(),
    });
    for index in 0..plan.names.len() {
        let name = &plan.names[index];
        let key = vec![NAME_KEY.to_owned(), name.key.join(" ")];
        let rule = format!("{index_url}{}/", address::name_slug(&name.label));
        let url = settle(map, &key, rule);
        plan.name_urls.push(url.clone());
        plan.pages.push(Page {
            group: 0,
            kind: Kind::Name(index),
            key,
            url,
        });
    }
}

/// Every page and its address: the 2 index pages, the groups and their rows in the
/// instrument's order, then the asset names. An address is the one the map holds for a
/// page's key, else the address rule's.
pub fn plan_with(data: &Data, map: &AddressMap) -> Result<Plan> {
    let slugs = address::group_slugs(&data.groups)?;
    let mut plan = Plan {
        group_urls: Vec::new(),
        entry_urls: Vec::new(),
        names: name::names(data),
        name_urls: Vec::new(),
        pages: Vec::new(),
    };
    for table in [Table::A, Table::B] {
        let key = vec![table_key(table)];
        let url = settle(map, &key, site::index_url(table));
        plan.pages.push(Page {
            group: 0,
            kind: Kind::Index(table),
            key,
            url,
        });
    }
    for (index, (group, slug)) in data.groups.iter().zip(&slugs).enumerate() {
        group_pages(&mut plan, map, index, group, slug)?;
    }
    name_pages(&mut plan, map);
    let mut seen = std::collections::HashSet::new();
    if let Some(page) = plan
        .pages
        .iter()
        .find(|page| !seen.insert(page.url.as_str()))
    {
        return Err(format!("{} would hold 2 pages", page.url));
    }
    Ok(plan)
}

/// The address rule's plan, as for a first build with no address map.
pub fn plan(data: &Data) -> Result<Plan> {
    plan_with(data, &AddressMap::default())
}

/// The HTML of one page, with the sentinel dates.
pub fn render(site: &site::Site, page: &Page) -> String {
    head::symbols(&match page.kind {
        Kind::Index(table) => group::render_index(site, table),
        Kind::Group => group::render(site, page.group),
        Kind::Asset(entry) => asset::render(site, (page.group, entry)),
        Kind::Names => name::render_index(site),
        Kind::Name(index) => name::render(site, index),
    })
}

#[cfg(test)]
mod tests {
    use super::asset::{ASSET_TITLE_MAX, DESCRIPTION_MAX, description_from_title};
    use super::head::cut;
    use super::load::{Data, Entry, Group, Source, Table};
    use super::site::Site;
    use super::{BASE_URL, Kind, plan, title_names};
    use crate::effective_life::Life;
    use std::collections::HashSet;

    #[test]
    fn description_from_title_stays_within_limit_across_all_branches() {
        let entry = Entry {
            path: vec!["Pumps".to_owned()],
            life: Some(Life {
                years: "10".to_owned(),
                months: 120,
            }),
            flags: String::new(),
            last_updated: Some("2025-07-01".to_owned()),
        };
        let short = description_from_title("Pumps, depreciation: 10 years", &entry);
        assert!(short[3].starts_with("Pumps: life 10 years. Prime cost"));
        assert!(short[0].starts_with("Pumps, effective life: 10 years. Prime cost"));
        assert!(short[0].contains("Updated 1 July 2025."));
        assert!(short[0].chars().count() <= DESCRIPTION_MAX);

        let medium_title = format!("{}, depreciation: 10 years", "Industrial pumps ".repeat(3));
        for description in description_from_title(&medium_title, &entry) {
            assert!(description.contains("Updated 1 July 2025."));
            assert!(description.chars().count() <= DESCRIPTION_MAX);
        }

        let long_title = format!(
            "{}, depreciation: 10 years (manufacturing)",
            "Very long statutory asset title".repeat(6)
        );
        let long = description_from_title(&long_title, &entry);
        assert_eq!(long.len(), 5);
        assert!(long[0].starts_with("Pumps, effective life"));
        for description in &long {
            assert!(description.chars().count() <= DESCRIPTION_MAX);
            assert_eq!(description.matches("effective life: 10 years").count(), 1);
            assert!(!description.contains("depreciation: "));
            assert!(description.contains("Prime cost"));
            assert!(description.contains("diminishing value"));
            assert!(description.contains("Updated 1 July 2025."));
        }
        assert!(long[4].contains("(manufacturing)"));
        let mut pump = entry;
        pump.path = vec!["Single or multi product gasoline and diesoline pumps (incorporating meters and electronic circuitry)".to_owned()];
        let candidates = description_from_title(pump.text(), &pump);
        assert!(
            candidates
                .iter()
                .any(|text| text.contains("pumps, effective life"))
        );
        pump.path = vec!["(no label)".to_owned()];
        assert_eq!(description_from_title(&long_title, &pump).len(), 4);
    }

    #[test]
    fn a_title_shows_one_word_of_a_longer_row_name_only_as_a_last_resort() {
        let mut data = short_title_fixture();
        let group = &mut data.groups[0];
        group.table = Table::A;
        group.heading = "Telecommunications services".to_owned();
        group.entries[0].path = vec!["Air-conditioning units".to_owned()];
        let entry = &group.entries[0];
        assert_eq!(
            super::asset::title_candidates(group, entry, entry.life.as_ref().unwrap()),
            [
                "Air-conditioning units, depreciation: 5 years",
                "Air-conditioning (Telecommunications), depreciation: 5 years",
                "Telecommunications: Air-conditioning, depreciation: 5 years",
            ]
        );
    }

    #[test]
    fn every_title_name_is_for_a_row_with_a_page() {
        let text = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../tools/depreciation-rates/effective-life.json"
        ))
        .unwrap();
        let plan = plan(&super::load::load(&text).unwrap()).unwrap();
        let pages: HashSet<&str> = plan
            .pages
            .iter()
            .filter(|page| matches!(page.kind, Kind::Asset(_)))
            .map(|page| page.url.as_str())
            .collect();
        let mut named = HashSet::new();
        for (row, name) in title_names::rows() {
            let url = format!("{BASE_URL}{row}/");
            assert!(pages.contains(url.as_str()), "no row has the address {url}");
            assert!(named.insert(row), "{row} has 2 names");
            assert_eq!(title_names::find(&url), Some(name));
        }
    }

    #[test]
    fn cut_preserves_existing_ellipsis() {
        assert_eq!(cut("alpha\u{2026} beta gamma", 8), "alpha\u{2026}");
    }

    fn short_title_fixture() -> Data {
        Data {
            source: Source {
                title: "Income Tax (Effective Life of Depreciating Assets) Determination 2025"
                    .to_owned(),
                register_id: "F2025L00741".to_owned(),
                registered: "2025-07-01".to_owned(),
                url: "https://www.legislation.gov.au/F2025L00741/latest/text".to_owned(),
                read: "2025-07-01".to_owned(),
                attribution: "ATO".to_owned(),
                licence_url: "https://creativecommons.org/licenses/by/4.0/".to_owned(),
            },
            groups: vec![Group {
                table: Table::B,
                heading: "X".to_owned(),
                parent: "X".to_owned(),
                anzsic: None,
                note: None,
                general: false,
                top: None,
                entries: vec![Entry {
                    path: vec!["X".to_owned()],
                    life: Some(Life {
                        years: "5".to_owned(),
                        months: 60,
                    }),
                    flags: String::new(),
                    last_updated: None,
                }],
            }],
        }
    }

    #[test]
    fn redundant_heading_remains_available_to_distinguish_rows() {
        let data = short_title_fixture();
        let group = &data.groups[0];
        let entry = &group.entries[0];
        let life = entry.life.as_ref().unwrap();
        assert!(super::asset::h1_candidates(group, entry).contains(&"X: X (Table B)".to_owned()));
        assert!(
            super::asset::title_candidates(group, entry, life)
                .contains(&"X: X, depreciation: 5 years (Table B)".to_owned())
        );
    }

    #[test]
    fn repeated_assets_have_short_options_for_each_branch() {
        let mut data = short_title_fixture();
        let group = &mut data.groups[0];
        let life = group.entries[0].life.clone().unwrap();
        for (path, expected) in [
            (
                vec!["Pumps:", "(Portable)"],
                "Pumps: (Portable) (Table B), depreciation: 5 years",
            ),
            (
                vec!["Access control systems:", "Code pads"],
                "Access control: Code pads, depreciation: 5 years (Table B)",
            ),
            (
                vec![
                    "Helicopters:",
                    "Used predominantly for mustering, agricultural spraying or agricultural dusting",
                ],
                "Helicopters: agricultural use, depreciation: 5 years (Table B)",
            ),
            (
                vec![
                    "Hydro-electric:",
                    "On-site switchyards with gas insulated switchgear",
                ],
                "Hydro: gas insulated switchgear, depreciation: 5 years",
            ),
        ] {
            group.entries[0].path = path.into_iter().map(str::to_owned).collect();
            let titles = super::asset::title_candidates(group, &group.entries[0], &life);
            assert!(titles.iter().any(|title| title == expected), "{titles:?}");
            assert!(
                titles
                    .iter()
                    .all(|title| title.chars().count() <= ASSET_TITLE_MAX)
            );
        }
        group.table = Table::A;
        group.entries[0].path = ["Sugar milling assets:", "Vapour condensers:", "Mild steel"]
            .map(str::to_owned)
            .to_vec();
        let titles = super::asset::title_candidates(group, &group.entries[0], &life);
        assert!(
            titles
                .iter()
                .any(|title| title == "Mild steel condensers (milling), depreciation: 5 years")
        );
    }

    #[test]
    fn short_titles_include_register_id() {
        let data = short_title_fixture();
        let plan = plan(&data).expect("plan builds");
        let asset_url = plan
            .pages
            .iter()
            .find(|page| matches!(page.kind, Kind::Asset(_)))
            .expect("asset page exists")
            .url
            .clone();
        let site = Site::new(&data, &plan).expect("site builds");
        assert!(site.head(&asset_url).title.contains("(F2025L00741)"));
    }
}
