// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The page for each asset name, the page that lists the names and a row page's link to
//! its name page.
use super::{INDEX_NAME, Name, for_group, index_url, of, related_names, tally};
use crate::effective_life::Life;
use crate::effective_life_pages::asset::{DESCRIPTION_MAX, rows_table};
use crate::effective_life_pages::figures::{count, years};
use crate::effective_life_pages::group::{ending, opening};
use crate::effective_life_pages::head::{TITLE_MAX, esc};
use crate::effective_life_pages::load::{Data, Source, Table};
use crate::effective_life_pages::notes::POOLS_AND_WRITE_OFF;
use crate::effective_life_pages::site::{
    RowRef, Site, index_name, index_url as site_index_url, self_entry,
};
use crate::effective_life_pages::{BASE_URL, Trail};
use std::collections::HashSet;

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
            "The lives range from {}: {most} of the {} rows have an effective life of {}.",
            span(data, rows),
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
    let places = places(
        industries.len(),
        name.named.iter().any(|row| in_table_b(site, row)),
    );
    let (named, label, year) = (named(name), esc(&name.label), site.data.source.year());
    let rows = count(name.named.len());
    // The life at least half the rows give, and more of them than give any other, leads.
    match tally(lives(site.data, &name.named))[..] {
        [(life, most), (_, next), ..] if most > next && most * 2 >= name.named.len() => format!(
            "Rows {named} ‘{label}’ most often have an effective life of {}: {most} of the {rows} that the Commissioner’s {year} effective life determination lists {places}.",
            years(life)
        ),
        _ => format!(
            "Rows {named} ‘{label}’ have an effective life of {} in the Commissioner’s {year} effective life determination, which lists {rows} of them {places}.",
            span(site.data, &name.named)
        ),
    }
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
    out.push_str(&related_section(site, index));
    out.push_str(&format!(
        "        <section id=\"work-it-out\">\n        <h2>Work out a deduction</h2>\n        <p>The <a href=\"{BASE_URL}#deduction\">depreciation calculator</a> uses your cost, start date and the effective life of the row that applies to work out each year’s decline in value.</p>\n{POOLS_AND_WRITE_OFF}        </section>\n"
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

fn name_link(site: &Site, index: usize) -> String {
    format!(
        "<a href=\"{}\">{}</a>",
        site.plan.name_urls[index],
        esc(&site.plan.names[index].label)
    )
}

fn join_links(links: &[String]) -> String {
    let (last, head) = links.split_last().expect("links is non-empty");
    if head.is_empty() {
        return last.clone();
    }
    format!("{} and {last}", head.join(", "))
}

/// Broader and narrower asset-name pages sharing a trailing word suffix with this name.
fn related_section(site: &Site, index: usize) -> String {
    let (broader, narrower) = related_names(&site.plan.names, index);
    if broader.is_empty() && narrower.is_empty() {
        return String::new();
    }
    let label = esc(&site.plan.names[index].label);
    let intro = if !broader.is_empty() && !narrower.is_empty() {
        format!(
            "Related asset-name pages cover broader or narrower kinds of ‘{label}’ across industries."
        )
    } else if !broader.is_empty() {
        format!(
            "Broader asset-name pages compare wider categories that include ‘{label}’ across industries."
        )
    } else {
        format!("Narrower asset-name pages compare specific kinds of ‘{label}’ across industries.")
    };
    let mut body = format!(
        "        <section id=\"related-names\">\n        <h2>Related asset names</h2>\n        <p>{intro}</p>\n"
    );
    if !broader.is_empty() {
        let links: Vec<String> = broader.iter().map(|&i| name_link(site, i)).collect();
        body.push_str(&format!(
            "        <p>Broader: {}.</p>\n",
            join_links(&links)
        ));
    }
    if !narrower.is_empty() {
        let links: Vec<String> = narrower.iter().map(|&i| name_link(site, i)).collect();
        body.push_str(&format!(
            "        <p>Narrower: {}.</p>\n",
            join_links(&links)
        ));
    }
    body.push_str("        </section>\n");
    body
}

/// A group page's links to the asset-name compare pages shared by its rows.
pub fn group_links(site: &Site, group: usize) -> String {
    let indices = for_group(site, group);
    if indices.is_empty() {
        return String::new();
    }
    let items: String = indices
        .iter()
        .map(|&i| {
            format!(
                "          <li><a href=\"{}\">Compare {}</a></li>\n",
                site.plan.name_urls[i],
                esc(&site.plan.names[i].label)
            )
        })
        .collect();
    format!(
        "        <section id=\"by-name\">\n        <h2>Compare across industries</h2>\n        <p>Rows in this group share an asset name with other industries or Table B.</p>\n        <ul class=\"compare-list\">\n{items}        </ul>\n        </section>\n"
    )
}

/// A table index page's pointer to the asset-name comparison index.
pub fn index_pointer(site: &Site) -> String {
    format!(
        "        <section id=\"by-name\">\n        <h2>Compare across industries</h2>\n        <p>The <a href=\"{}\">asset-name index</a> compares {} asset names used in more than one industry or table.</p>\n        </section>\n",
        index_url(),
        count(site.plan.names.len()),
    )
}
