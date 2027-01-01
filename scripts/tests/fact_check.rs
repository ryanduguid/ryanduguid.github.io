// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Fact-check tests: offline checks for source attribution, evidence
//! qualifications and the rates dataset values, against the rendered checked tree.
mod common;

use common::{copied_site, rendered, root};
use site_tools::htmlparser::{self, Event};
use site_tools::pycsv;
use site_tools::pyjson::{self, Json};
use site_tools::pyre::{I, S, re};
use site_tools::seo_core::{TITLE_MAX, Tree, parse_structure};
use site_tools::site_contracts::RATE_PAGES;
use site_tools::source_freshness::format_date;

const ANNOUNCED: &str = "rates/announced-not-yet-law";
const CASE: &str = "assets/examples/quarter-close-to-forecast";

fn read(path: &str) -> String {
    site_tools::read(&root().join(path)).unwrap()
}

fn json(path: &str) -> Json {
    pyjson::loads(&read(path)).unwrap()
}

fn get<'a>(value: &'a Json, key: &str) -> &'a Json {
    value.get(key).unwrap_or_else(|| panic!("missing {key}"))
}

fn text_of(value: &Json) -> String {
    match value {
        Json::Str(s) => s.clone(),
        other => other.py_str(),
    }
}

fn by_id(tree: &Tree, id: &str) -> usize {
    tree.by_id(id)[0]
}

fn links(tree: &Tree, id: usize) -> Vec<Option<String>> {
    tree.descendants(id, Some("a"), false)
        .into_iter()
        .map(|a| tree.attr(a, "href").map(str::to_owned))
        .collect()
}

fn cells(tree: &Tree, row: usize) -> Vec<String> {
    tree.descendants(row, None, false)
        .into_iter()
        .filter(|c| matches!(tree.tag(*c), "th" | "td"))
        .map(|c| tree.text(c))
        .collect()
}

fn measure_rows(html: &str) -> Vec<Vec<String>> {
    let tree = parse_structure(html);
    let mut rows = Vec::new();
    for body in tree.descendants(Tree::ROOT, Some("tbody"), false) {
        for row in tree.descendants(body, Some("tr"), false) {
            rows.push(cells(&tree, row));
        }
    }
    rows
}

fn csv_rows(path: &str) -> Vec<Vec<(String, Option<String>)>> {
    pycsv::dict_reader(&read(path)).unwrap()
}

fn field<'a>(row: &'a [(String, Option<String>)], name: &str) -> &'a str {
    row.iter()
        .find(|(k, _)| k == name)
        .and_then(|(_, v)| v.as_deref())
        .unwrap_or_else(|| panic!("missing {name}"))
}

/// Decimal equality: both sides normalised to sign, digits and exponent.
fn decimal(text: &str) -> (bool, String, i64) {
    let text = site_tools::py::strip(text);
    let (negative, body) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    let (int, frac) = body.split_once('.').unwrap_or((body, ""));
    let digits = format!("{int}{frac}");
    let digits = digits.trim_start_matches('0');
    let exponent = -(frac.len() as i64);
    let trimmed = digits.trim_end_matches('0');
    let exponent = exponent + (digits.len() - trimmed.len()) as i64;
    if trimmed.is_empty() {
        return (false, String::new(), 0);
    }
    (negative, trimmed.to_owned(), exponent)
}

/// `f"{'-' if amount < 0 else ''}${abs(amount):,.2f}"` for a Decimal string.
fn money(value: &str) -> String {
    let (negative, int, frac) = {
        let text = site_tools::py::strip(value);
        let (negative, body) = match text.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, text),
        };
        let (int, frac) = body.split_once('.').unwrap_or((body, ""));
        (negative, int.to_owned(), frac.to_owned())
    };
    // Round half to even at two places, as Decimal's default context does.
    let mut cents: num_bigint::BigInt = format!("{int}{:0<2}", &frac[..frac.len().min(2)])
        .parse()
        .unwrap();
    let rest = frac.get(2..).unwrap_or("");
    let first = rest.chars().next().unwrap_or('0');
    let beyond = rest.chars().skip(1).any(|c| c != '0');
    let odd = &cents % 2u8 == 1u8.into();
    if first > '5' || (first == '5' && (beyond || odd)) {
        cents += 1;
    }
    let units = &cents / 100u8;
    let remainder = &cents % 100u8;
    let digits = units.to_string();
    let mut grouped = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            grouped.push(',');
        }
        grouped.push(c);
    }
    let zero = cents == 0u8.into();
    format!(
        "{}${grouped}.{:02}",
        if negative && !zero { "-" } else { "" },
        remainder.to_string().parse::<u32>().unwrap()
    )
}

/// `assertCountEqual` for decoded values.
fn same_multiset(a: &[Json], b: &[Json]) -> bool {
    let mut unmatched: Vec<&Json> = b.iter().collect();
    a.len() == b.len()
        && a.iter()
            .all(|x| match unmatched.iter().position(|y| x.py_eq(y)) {
                Some(i) => {
                    unmatched.remove(i);
                    true
                }
                None => false,
            })
}

fn row_json(row: &[(String, Option<String>)]) -> Json {
    Json::Object(
        row.iter()
            .map(|(k, v)| (k.clone(), v.clone().map_or(Json::Null, Json::Str)))
            .collect(),
    )
}

fn fbt_attribution(html: &str) -> bool {
    let tree = parse_structure(html);
    tree.descendants(Tree::ROOT, Some("a"), true)
        .into_iter()
        .any(|a| {
            tree.attr(a, "href") == Some("https://www.legislation.gov.au/C2004A03281/latest/text")
                && tree.text(a) == "Fringe Benefits Tax Act 1986"
        })
        && html.contains("Fringe Benefits Tax Act 1986, section 6")
}

#[test]
fn rental_expense_qualifications_reach_each_answer_format() {
    assert!(rendered(), "rental qualifications require a rendered site");
    let topic = "tools/accounting-questions/investments-local/index";
    let tree = parse_structure(&read(&format!("{topic}.html")));
    let mut answers = Vec::new();
    let mut modified = String::new();
    for script in tree.descendants(Tree::ROOT, Some("script"), false) {
        if tree.attr(script, "type") != Some("application/ld+json") {
            continue;
        }
        let graph = pyjson::loads(&tree.text(script)).unwrap();
        let Json::Array(items) = get(&graph, "@graph") else {
            panic!("@graph")
        };
        for item in items {
            if text_of(get(item, "@type")) == "WebPage" {
                modified = text_of(get(item, "dateModified"));
            }
            if text_of(get(item, "@type")) == "FAQPage" {
                let Json::Array(questions) = get(item, "mainEntity") else {
                    panic!("mainEntity")
                };
                answers.extend(questions.iter().cloned());
            }
        }
    }
    assert!(
        modified.as_str() >= "2026-11-04",
        "dateModified {modified} predates the rental answer corrections"
    );
    let sitemap = read("sitemap.xml");
    let sitemap = roxmltree::Document::parse(&sitemap).unwrap();
    let url = "https://duguid.com.au/tools/accounting-questions/investments-local/";
    let entry = sitemap
        .descendants()
        .find(|node| node.has_tag_name("loc") && node.text() == Some(url))
        .unwrap()
        .parent()
        .unwrap();
    let lastmod = entry
        .children()
        .find(|node| node.has_tag_name("lastmod"))
        .and_then(|node| node.text())
        .unwrap();
    assert_eq!(lastmod, modified, "sitemap and topic modification dates");
    let machine_topic = read(&format!("{topic}.txt"));
    let machine_full = read("llms-full.txt");
    for (id, qualifications) in [
        (
            "q91",
            vec![
                "$300 or less",
                "predominantly",
                "non-business assessable income",
                "set and identical or substantially identical asset cost tests",
                "second-hand residential asset restrictions",
                "private use",
            ],
        ),
        (
            "q92",
            vec![
                "capital works rules separately",
                "CGT cost base",
                "acquired after 7.30 pm (ACT time) on 13 May 1997",
                "after 30 June 1999 on property acquired earlier",
                "capital works deductions claimed or claimable",
                "does not automatically produce a deduction",
            ],
        ),
    ] {
        let question = by_id(&tree, id);
        let bold = tree.descendants(question, Some("strong"), false)[0];
        let fact = tree.text(bold);
        let matching: Vec<_> = answers
            .iter()
            .filter(|q| text_of(get(q, "url")).ends_with(&format!("#{id}")))
            .collect();
        assert_eq!(matching.len(), 1, "one structured answer for {id}");
        let structured = text_of(get(get(matching[0], "acceptedAnswer"), "text"));
        for qualification in qualifications {
            assert!(
                fact.contains(qualification),
                "{id} visible: {qualification}"
            );
            assert!(
                structured.contains(qualification),
                "{id} structured: {qualification}"
            );
        }
        assert!(machine_topic.contains(&fact), "{id} topic machine copy");
        assert!(machine_full.contains(&fact), "{id} full machine copy");
    }
}

#[test]
fn source_attribution_and_qualifications() {
    if !rendered() {
        return;
    }
    // Car cost keeps the GST that cannot be claimed.
    let tree = parse_structure(&read("rates/car-limit/index.html"));
    let text = tree.text(by_id(&tree, "main"));
    assert!(!text.contains("GST-exclusive cost"));
    for phrase in [
        "GST credit you are entitled to claim",
        "GST you cannot claim stays in the cost",
        "including all GST if you are not registered",
    ] {
        assert!(text.contains(phrase), "{phrase}");
    }

    // Division 7A keeps its year-end scope in each format.
    let html = read("rates/div7a-benchmark-rate/index.html");
    let tree = parse_structure(&html);
    assert!(
        tree.descendants(Tree::ROOT, Some("caption"), false)
            .iter()
            .any(|c| tree.text(*c).contains("30 June year end"))
    );
    for script in tree.descendants(Tree::ROOT, Some("script"), false) {
        if tree.attr(script, "type") != Some("application/ld+json") {
            continue;
        }
        let graph = pyjson::loads(&tree.text(script)).unwrap();
        let Json::Array(items) = get(&graph, "@graph") else {
            panic!("@graph")
        };
        for item in items {
            let kind = text_of(get(item, "@type"));
            if kind == "Dataset" {
                assert!(text_of(get(item, "description")).contains("30 June year end"));
            }
            if kind == "FAQPage" {
                let Json::Array(questions) = get(item, "mainEntity") else {
                    panic!()
                };
                for question in questions {
                    if re(r"202[56]-2[67]", 0)
                        .search(&text_of(get(question, "name")))
                        .is_some()
                    {
                        let answer = text_of(get(get(question, "acceptedAnswer"), "text"));
                        assert!(answer.contains("30 June year end"));
                    }
                }
            }
        }
    }
    let rows = csv_rows("rates/div7a-benchmark-rate/div7a-benchmark-rates.csv");
    assert!(!rows.is_empty());
    assert!(
        rows.iter()
            .all(|r| field(r, "notes").contains("30 June year end"))
    );
    let index = read("llms.txt");
    assert!(
        index.contains("substituted accounting period")
            && index.contains("before its own start date")
    );

    // The FBT rate cites its Act.
    let html = read("rates/fbt-rate/index.html");
    assert!(fbt_attribution(&html));
    assert!(!fbt_attribution(
        &html.replace("C2004A03281", "C2004A03280")
    ));
    assert!(!fbt_attribution(
        &html.replace("Act 1986, section 6", "Act 1986, section 5")
    ));
    assert!(fbt_attribution(&format!(
        "{html}<p>Fringe Benefits Tax Assessment Act 1986, s 5B</p>"
    )));
}

#[test]
fn measure_csv_matches_visible_tables() {
    if !rendered() {
        return;
    }
    let html = read(&format!("{ANNOUNCED}/index.html"));
    let records = csv_rows(&format!("{ANNOUNCED}/announced-measures.csv"));
    let visible = measure_rows(&html);
    assert_eq!(visible.len(), records.len());
    for (cells, record) in visible.iter().zip(&records) {
        let expected: Vec<&str> = ["measure", "announced_in", "start"]
            .iter()
            .map(|k| field(record, k))
            .collect();
        assert_eq!(
            cells[..3].iter().map(String::as_str).collect::<Vec<_>>(),
            expected
        );
        let status = field(record, "status");
        if status == "TBD" || status == "Various" {
            assert_eq!(cells[3], status);
        } else {
            assert!(cells[3].contains(field(record, "legislation")));
        }
        assert!(field(record, "status_source_url").starts_with("https://www.ato.gov.au/"));
        assert!(!field(record, "review_scope").is_empty());
        assert!(!field(record, "application_note").is_empty());

        // A pending row shows its stage; the CSV dates the stage and links its source.
        let stage = field(record, "bill_stage");
        let stage_date = field(record, "stage_date");
        let stage_url = field(record, "stage_source_url");
        assert_eq!(cells.len(), 5, "{cells:?}");
        assert_eq!(cells[4], stage);
        assert!(!stage.is_empty() && stage_url.starts_with("https://"));
        if status == "ATO-reported bill" {
            assert!(stage_url.starts_with(
                "https://www.aph.gov.au/Parliamentary_Business/Bills_Legislation/Bills_Search_Results/Result?bId="
            ));
        }
        let shown = re(r"\d{1,2} [A-Z][a-z]+ \d{4}", 0)
            .search(stage)
            .and_then(|m| site_tools::pytime::strptime_day_month_year(&m[0]));
        if status.starts_with("ATO-reported legislation") {
            assert!(
                stage_url.starts_with("https://www.legislation.gov.au/"),
                "{stage_url}"
            );
            // The stage's date is the first assent or registration date the row shows.
            let assent = re(r"\d{1,2} [A-Z][a-z]+ \d{4}", 0)
                .search(field(record, "royal_assent"))
                .and_then(|m| site_tools::pytime::strptime_day_month_year(&m[0]));
            assert!(shown.is_some(), "{stage}");
            assert_eq!(shown, assent, "{stage}");
        }
        if stage_date.is_empty() {
            assert!(shown.is_none(), "{stage}");
        } else {
            let date = site_tools::py::Date::fromisoformat(stage_date).unwrap();
            assert_eq!(shown, Some(date), "{stage}");
            assert!(
                date <= site_tools::py::Date::fromisoformat(field(record, "checked_at")).unwrap()
            );
        }
    }
    let count = |status: &str| {
        records
            .iter()
            .filter(|r| field(r, "status") == status)
            .count()
    };
    let tree = parse_structure(&html);
    let summary = tree.text(Tree::ROOT);
    assert!(summary.contains(&format!("{} selected", records.len())));
    assert!(summary.contains(&format!("{} TBD", count("TBD"))));
    assert_eq!(count("Various"), 1);
    assert!(summary.contains("one as Various"));
    assert!(summary.contains(&format!("a bill for {}", count("ATO-reported bill"))));
    let sizes: Vec<usize> = re(r"<table\b.*?</table>", S)
        .findall(&html)
        .iter()
        .map(|t| measure_rows(t).len())
        .collect();
    assert_eq!(sizes, vec![22, 5, 11]);

    // A source status is not the absence of legislation.
    for absent in [
        "No bill yet",
        "TBD means there is none",
        "Nothing changes for the 2026-27",
    ] {
        assert!(!html.contains(absent), "{absent}");
    }
    for present in [
        "does not establish whether a consultation draft, bill or instrument exists",
        "planning scenarios",
        "26-155(3)",
        "Schedule 2 item 5",
        "CGT has separate application and transition provisions",
    ] {
        assert!(html.contains(present), "{present}");
    }
}

/// The daily CSV preserves the published calendar’s 3 states and coverage.
/// The rendered holiday table shows the confirmed weekday holidays.
#[test]
fn payday_business_days_csv_matches_the_calendar_copy() {
    let repository = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let source = |rel: &str| site_tools::read(&repository.join(rel)).unwrap();
    let calendar = pyjson::loads(&source("_data/payday_super_business_days.json")).unwrap();
    let from = site_tools::iso_day(&text_of(get(&calendar, "verified_from"))).unwrap();
    let until = site_tools::iso_day(&text_of(get(&calendar, "verified_until"))).unwrap();
    let Json::Array(days) = get(&calendar, "non_business_days") else {
        panic!("non_business_days must be a list");
    };
    let Json::Array(unknown) = get(&calendar, "unresolved_days") else {
        panic!("unresolved_days must be a list");
    };
    let holidays: Vec<_> = days
        .iter()
        .filter(|day| !matches!(day.get("provisional"), Some(Json::Bool(true))))
        .collect();
    let csv = source("tools/payday-super/business-days/payday-super-business-days-v2.csv");
    let records = pycsv::dict_reader(&csv).unwrap();
    let mut date = from;
    let mut visible_holidays = Vec::new();
    let mut unknown_dates = Vec::new();
    for record in &records {
        let iso = date.to_string();
        assert!(date <= until, "unexpected {iso} beyond coverage");
        assert_eq!(field(record, "date"), iso);
        assert_eq!(field(record, "weekday"), date.strftime("%A").to_string());
        let full_day = holidays
            .iter()
            .copied()
            .find(|day| text_of(get(day, "date")) == iso);
        let part_day = unknown.iter().find(|day| text_of(get(day, "date")) == iso);
        let weekend = date.weekday().to_monday_one_offset() > 5;
        let (status, reason) = if weekend {
            ("NON_BUSINESS", "WEEKEND".to_string())
        } else if let Some(day) = full_day {
            visible_holidays.push((date, day));
            ("NON_BUSINESS", "FULL_DAY_PUBLIC_HOLIDAY".to_string())
        } else if let Some(day) = part_day {
            unknown_dates.push(iso.clone());
            ("UNKNOWN", text_of(get(day, "reason")))
        } else {
            ("BUSINESS", String::new())
        };
        assert_eq!(field(record, "status"), status, "{iso}");
        assert_eq!(field(record, "reason"), reason, "{iso}");
        if let Some(day) = full_day.or(part_day) {
            let Json::Array(places) = get(day, "jurisdictions") else {
                panic!("{iso}: jurisdictions must be a list");
            };
            assert_eq!(field(record, "holiday"), text_of(get(day, "name")), "{iso}");
            let places: Vec<_> = places.iter().map(text_of).collect();
            assert_eq!(field(record, "jurisdictions"), places.join(";"), "{iso}");
        } else {
            assert!(field(record, "holiday").is_empty(), "{iso}");
            assert!(field(record, "jurisdictions").is_empty(), "{iso}");
        }
        let checked = part_day.map_or_else(
            || "2026-11-14".to_string(),
            |day| text_of(get(day, "checked_at")),
        );
        assert_eq!(field(record, "checked_at"), checked, "{iso}");
        date = date.tomorrow().unwrap();
    }
    assert_eq!(date, until.tomorrow().unwrap(), "complete daily coverage");
    assert_eq!(
        unknown_dates,
        ["2026-09-28", "2026-11-03", "2026-12-24", "2026-12-31"]
    );

    if !rendered() {
        return;
    }
    let html = read("tools/payday-super/business-days/index.html");
    let visible = measure_rows(&html);
    assert_eq!(visible.len(), visible_holidays.len());
    let tree = parse_structure(&html);
    let times: Vec<&str> = tree
        .descendants(Tree::ROOT, Some("tbody"), false)
        .into_iter()
        .flat_map(|body| tree.descendants(body, Some("time"), false))
        .filter_map(|time| tree.attr(time, "datetime"))
        .collect();
    let dates: Vec<_> = visible_holidays
        .iter()
        .map(|(date, _)| date.to_string())
        .collect();
    assert_eq!(times, dates);
    for (cells, (date, day)) in visible.iter().zip(visible_holidays) {
        let shown = date.strftime("%a %-d %b %Y").to_string();
        let Json::Array(places) = get(day, "jurisdictions") else {
            panic!("{date}: jurisdictions must be a list");
        };
        let places: Vec<_> = places.iter().map(text_of).collect();
        assert_eq!(
            cells,
            &[shown, text_of(get(day, "name")), places.join(", ")],
            "{date}"
        );
    }
    assert!(html.contains("PART_DAY_UNRESOLVED") || html.contains("<code>UNKNOWN</code>"));
}

const BAS_DUE_SOURCE: &str = "https://www.ato.gov.au/businesses-and-organisations/preparing-lodging-and-paying/business-activity-statements-bas/due-dates-for-lodging-and-paying-your-bas";
const BAS_ONLINE_SOURCE: &str = "https://www.ato.gov.au/businesses-and-organisations/preparing-lodging-and-paying/reports-and-returns/due-dates-for-lodging-and-paying/due-dates-by-topic/activity-statements";
const BAS_ONLINE_TERMS: &str = "https://www.ato.gov.au/online-services/businesses-and-organisations-online-services/lodgments-in-online-services-for-business/two-week-lodgment-concession-terms-and-conditions";
const BAS_AGENT_SOURCE: &str = "https://www.ato.gov.au/tax-and-super-professionals/for-tax-professionals/prepare-and-lodge/bas-agent-lodgment-program-2026-27";
const BAS_WEEKENDS_SOURCE: &str = "https://www.ato.gov.au/tax-and-super-professionals/for-tax-professionals/prepare-and-lodge/registered-agent-lodgment-program/lodgment-and-payment-dates-on-weekends-or-public-holidays";
const QLD_HOLIDAYS: &str = "https://www.qld.gov.au/recreation/travel/holidays/public";
const NT_HOLIDAYS: &str = "https://nt.gov.au/nt-public-holidays";
const WA_HOLIDAYS: &str = "https://www.wa.gov.au/service/employment/workplace-arrangements/public-holidays-western-australia";
const VIC_HOLIDAYS_2026: &str = "https://business.vic.gov.au/business-information/public-holidays/victorian-public-holidays-2026";
const SA_HOLIDAYS: &str = "https://www.safework.sa.gov.au/resources/public-holidays";
const BAS_HOLIDAYS: &str = "tools/bas-due-dates/public-holidays-2026-27.csv";
/// The public holiday table's checked range: a date outside it is a refusal.
const BAS_HOLIDAYS_FROM: &str = "2026-07-01";
const BAS_HOLIDAYS_UNTIL: &str = "2027-08-31";
const STATES: [(&str, &str); 8] = [
    ("ACT", "the Australian Capital Territory"),
    ("NSW", "New South Wales"),
    ("NT", "the Northern Territory"),
    ("QLD", "Queensland"),
    ("SA", "South Australia"),
    ("TAS", "Tasmania"),
    ("VIC", "Victoria"),
    ("WA", "Western Australia"),
];

type Day = jiff::civil::Date;

/// How a BAS holiday row counts for the business day rule. `Whole`: a public holiday
/// throughout the state or territory. `AtoListed`: in the ATO's tables, though the state
/// or territory page shows it as replaced locally or part-day; it counts because the page
/// follows the ATO's tables. `Part`: a regional holiday, which does not count.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Scope {
    Whole,
    AtoListed,
    Part,
}

/// The ATO's tables at BAS_WEEKENDS_SOURCE as read on 6 December 2026: each public
/// holiday and the first business day the ATO gives for it.
const ATO_FIRST_BUSINESS_DAYS: [(&str, &str); 20] = [
    ("2026-08-03", "2026-08-04"),
    ("2026-09-25", "2026-09-28"),
    ("2026-09-28", "2026-09-29"),
    ("2026-10-05", "2026-10-06"),
    ("2026-11-03", "2026-11-04"),
    ("2026-12-24", "2026-12-29"),
    ("2026-12-25", "2026-12-29"),
    ("2026-12-28", "2026-12-29"),
    ("2026-12-31", "2027-01-04"),
    ("2027-01-01", "2027-01-04"),
    ("2027-01-26", "2027-01-27"),
    ("2027-03-01", "2027-03-02"),
    ("2027-03-08", "2027-03-09"),
    ("2027-03-26", "2027-03-30"),
    ("2027-03-29", "2027-03-30"),
    ("2027-04-26", "2027-04-27"),
    ("2027-05-03", "2027-05-04"),
    ("2027-05-31", "2027-06-01"),
    ("2027-06-07", "2027-06-08"),
    ("2027-06-14", "2027-06-15"),
];

/// The BAS public holiday table's rows: date, state or territory, name and scope. Each
/// row is a weekday in the checked range, once per state or territory, from the ATO's
/// tables or the state or territory page the table names, with a checked date.
fn bas_holidays(csv: &str) -> Vec<(Day, String, String, Scope)> {
    assert_eq!(
        csv.lines().next(),
        Some("date,state_or_territory,name,scope,source,checked_at")
    );
    let parse = |date: &str| site_tools::iso_day(date).unwrap();
    let range = parse(BAS_HOLIDAYS_FROM)..=parse(BAS_HOLIDAYS_UNTIL);
    let records = pycsv::dict_reader(csv).unwrap();
    let mut seen = std::collections::HashSet::new();
    let rows: Vec<_> = records
        .iter()
        .map(|record| {
            let date = parse(field(record, "date"));
            let place = field(record, "state_or_territory");
            assert!(seen.insert((date, place)), "{date} {place} is listed twice");
            assert!(range.contains(&date), "{date} is outside the table's range");
            assert!(
                date.weekday().to_monday_one_offset() <= 5,
                "{date} is a weekend"
            );
            assert!(
                STATES.iter().any(|(code, _)| *code == place),
                "{date}: {place}"
            );
            let source = field(record, "source");
            let state_pages = [
                WA_HOLIDAYS,
                VIC_HOLIDAYS_2026,
                QLD_HOLIDAYS,
                NT_HOLIDAYS,
                SA_HOLIDAYS,
            ];
            assert!(
                source == BAS_WEEKENDS_SOURCE || state_pages.contains(&source),
                "{date}: {source}"
            );
            assert!(
                site_tools::iso_day(field(record, "checked_at")).is_some(),
                "{date}"
            );
            let scope = match field(record, "scope") {
                "whole" => Scope::Whole,
                "ato-listed" => Scope::AtoListed,
                "part" => Scope::Part,
                other => panic!("{date}: scope must be whole, ato-listed or part, not {other}"),
            };
            // An ATO-listed row's name states a local or part-day fact, so it cites the
            // state or territory page that gives it; the ATO's own listing of each such
            // day is checked against ATO_FIRST_BUSINESS_DAYS.
            if scope == Scope::AtoListed {
                assert!(
                    state_pages.contains(&source),
                    "{date}: cite the state or territory page"
                );
            }
            (
                date,
                place.to_owned(),
                field(record, "name").to_owned(),
                scope,
            )
        })
        .collect();
    assert!(rows.is_sorted_by_key(|row| row.0), "rows in date order");
    rows
}

/// The day a BAS due on `date` may be lodged and paid: the date itself, or the first
/// business day after it (TAA 1953 s 8AAZMB, and Schedule 1 s 388-52), where a business
/// day is not a Saturday, a Sunday or a public holiday for the whole of a state or
/// territory (ITAA 1997 s 995-1). It returns the holidays it passed, or `None` for a date
/// before `table` or once it would pass its end, since the table is unverified there.
fn bas_business_day(
    date: Day,
    whole: &[Day],
    table: &std::ops::RangeInclusive<Day>,
) -> Option<(Day, Vec<Day>)> {
    let mut skipped = Vec::new();
    let mut day = date;
    while table.contains(&day) {
        if day.weekday().to_monday_one_offset() <= 5 {
            if !whole.contains(&day) {
                return Some((day, skipped));
            }
            skipped.push(day);
        }
        day = day.tomorrow().unwrap();
    }
    None
}

/// The days the rule counts: every row but a regional holiday.
fn bas_counted(rows: &[(Day, String, String, Scope)]) -> Vec<Day> {
    rows.iter()
        .filter(|r| r.3 != Scope::Part)
        .map(|r| r.0)
        .collect()
}

/// The rule's cases: a weekend, a whole-of-state holiday on the next weekday, a run of
/// holidays and a weekend across the year's end, a holiday in only part of a state, the
/// ATO's own first business days and the end of the holiday table.
#[test]
fn bas_business_day_follows_whole_of_state_holidays_to_the_tables_end() {
    let repository = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let rows = bas_holidays(&site_tools::read(&repository.join(BAS_HOLIDAYS)).unwrap());
    let counted = bas_counted(&rows);
    let parse = |date: &str| site_tools::iso_day(date).unwrap();
    let table = parse(BAS_HOLIDAYS_FROM)..=parse(BAS_HOLIDAYS_UNTIL);
    let next =
        |date: &str| bas_business_day(parse(date), &counted, &table).map(|(d, _)| d.to_string());
    // Saturday 21 November 2026 moves to Monday 23 November.
    assert_eq!(next("2026-11-21").as_deref(), Some("2026-11-23"));
    // Quarter 2: Sunday 28 February 2027, then Labour Day throughout WA on Monday 1 March.
    assert!(rows.contains(&(
        parse("2027-03-01"),
        "WA".into(),
        "Labour Day".into(),
        Scope::Whole
    )));
    assert_eq!(next("2027-02-28").as_deref(), Some("2027-03-02"));
    // Christmas Eve, Christmas Day, a weekend and the Boxing Day holiday; then New Year's
    // Eve, New Year's Day and a weekend into 2027.
    assert_eq!(next("2026-12-24").as_deref(), Some("2026-12-29"));
    assert_eq!(next("2026-12-31").as_deref(), Some("2027-01-04"));
    // A Monday and a Tuesday holiday after a weekend (none falls in the table's range).
    let synthetic = [parse("2027-12-27"), parse("2027-12-28")];
    assert_eq!(
        bas_business_day(
            parse("2027-12-25"),
            &synthetic,
            &(parse("2027-12-25")..=parse("2027-12-31"))
        )
        .map(|r| r.0),
        Some(parse("2027-12-29"))
    );
    // The ATO's tables list exactly the counted days to 14 June 2027, and each first
    // business day they give follows from the table, except that they give Monday
    // 28 September 2026 after Friday 25 September although they list that Monday too.
    let ato_end = parse(ATO_FIRST_BUSINESS_DAYS[19].0);
    let mut listed: Vec<Day> = counted.iter().copied().filter(|d| *d <= ato_end).collect();
    listed.dedup();
    let ato: Vec<Day> = ATO_FIRST_BUSINESS_DAYS
        .iter()
        .map(|(d, _)| parse(d))
        .collect();
    assert_eq!(listed, ato, "the ATO's tables against the counted days");
    for (holiday, first) in ATO_FIRST_BUSINESS_DAYS {
        let expected = if holiday == "2026-09-25" {
            "2026-09-29"
        } else {
            first
        };
        assert_eq!(next(holiday).as_deref(), Some(expected), "{holiday}");
    }
    // The Royal Queensland Show holiday covers only the Brisbane area, so it moves nothing.
    assert!(
        rows.iter()
            .any(|r| r.0 == parse("2027-08-11") && r.1 == "QLD" && r.3 == Scope::Part)
    );
    assert_eq!(next("2027-08-11").as_deref(), Some("2027-08-11"));
    // The table's first and last days still count; a day outside it, or a walk past its
    // end, does not. Monday 8 June 2026 was King's Birthday in 6 jurisdictions, before
    // the table's first row.
    assert_eq!(next("2026-07-01").as_deref(), Some("2026-07-01"));
    assert_eq!(next("2026-06-30"), None);
    assert_eq!(next("2026-06-08"), None);
    assert_eq!(next("2027-08-31").as_deref(), Some("2027-08-31"));
    assert_eq!(next("2027-09-01"), None);
    assert_eq!(
        bas_business_day(
            parse("2027-08-28"),
            &counted,
            &(parse(BAS_HOLIDAYS_FROM)..=parse("2027-08-29"))
        ),
        None
    );
}

/// The counts the BAS page, its text mirror and `llms.txt` state for the holiday table
/// must be the table's, and its whole-of-state dates must be the Payday Super calendar's
/// confirmed weekday holidays, whose count `llms.txt` also states.
#[test]
fn bas_holiday_counts_match_the_table_and_the_payday_super_calendar() {
    let repository = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let source = |rel: &str| site_tools::read(&repository.join(rel)).unwrap();
    let rows = bas_holidays(&source(BAS_HOLIDAYS));
    let dates = |scope: Scope| {
        let mut days: Vec<Day> = rows.iter().filter(|r| r.3 == scope).map(|r| r.0).collect();
        days.dedup();
        days
    };
    let (whole, listed, part) = (
        dates(Scope::Whole),
        dates(Scope::AtoListed),
        dates(Scope::Part),
    );
    let counted = whole.len() + listed.len();
    let (w, l, p) = (whole.len(), listed.len(), part.len());
    let page_terms = [
        format!(
            "counts {counted} dates: {w} that are public holidays throughout a state or territory"
        ),
        format!("and the {l} above"),
        format!("It also holds {p} regional dates that do not count"),
    ];
    for page in [
        "tools/bas-due-dates/index.html",
        "tools/bas-due-dates/index.txt",
    ] {
        let text = source(page);
        for term in &page_terms {
            assert!(text.contains(term.as_str()), "{page} must say {term}");
        }
    }
    let llms = source("llms.txt");
    for term in [
        format!(
            "{counted} counted dates, being {w} public holidays throughout a state or territory"
        ),
        format!("and {l} days the ATO's tables list"),
        format!("and {p} Royal Queensland Show dates"),
        format!("the {w} weekdays from 1 July 2026 to 31 August 2027 that are public holidays"),
    ] {
        assert!(llms.contains(&term), "llms.txt must say {term}");
    }

    let calendar = pyjson::loads(&source("_data/payday_super_business_days.json")).unwrap();
    let Json::Array(days) = get(&calendar, "non_business_days") else {
        panic!("non_business_days must be a list");
    };
    let range = site_tools::iso_day(BAS_HOLIDAYS_FROM).unwrap()
        ..=site_tools::iso_day(BAS_HOLIDAYS_UNTIL).unwrap();
    let payday: Vec<Day> = days
        .iter()
        .filter(|day| !matches!(day.get("provisional"), Some(Json::Bool(true))))
        .map(|day| site_tools::iso_day(&text_of(get(day, "date"))).unwrap())
        .filter(|d| range.contains(d) && d.weekday().to_monday_one_offset() <= 5)
        .collect();
    assert_eq!(
        whole, payday,
        "whole-of-state dates against the Payday Super calendar"
    );
}

/// BAS due dates for 2026-27 as the 4 ATO pages above showed them on 15 November 2026:
/// period, start, end, due date, online date, agent date and agent status, one CSV row each.
/// The due dates page gives the 21st and 28th rules and quarter 2; the due dates by topic
/// page gives the online dates; the BAS agent lodgment program 2026-27 gives the agent
/// dates, quarter 4's as 'to be confirmed'.
const BAS_DUE_DATES: [&str; 16] = [
    "July 2026,2026-07-01,2026-07-31,2026-08-21,,,not applicable",
    "August 2026,2026-08-01,2026-08-31,2026-09-21,,,not applicable",
    "September 2026,2026-09-01,2026-09-30,2026-10-21,,,not applicable",
    "October 2026,2026-10-01,2026-10-31,2026-11-21,,,not applicable",
    "November 2026,2026-11-01,2026-11-30,2026-12-21,,,not applicable",
    "December 2026,2026-12-01,2026-12-31,2027-01-21,,2027-02-21,published",
    "January 2027,2027-01-01,2027-01-31,2027-02-21,,,not applicable",
    "February 2027,2027-02-01,2027-02-28,2027-03-21,,,not applicable",
    "March 2027,2027-03-01,2027-03-31,2027-04-21,,,not applicable",
    "April 2027,2027-04-01,2027-04-30,2027-05-21,,,not applicable",
    "May 2027,2027-05-01,2027-05-31,2027-06-21,,,not applicable",
    "June 2027,2027-06-01,2027-06-30,2027-07-21,,,not applicable",
    "Quarter 1 2026-27,2026-07-01,2026-09-30,2026-10-28,2026-11-11,2026-11-25,published",
    "Quarter 2 2026-27,2026-10-01,2026-12-31,2027-02-28,,,not applicable",
    "Quarter 3 2026-27,2027-01-01,2027-03-31,2027-04-28,2027-05-12,2027-05-26,published",
    "Quarter 4 2026-27,2027-04-01,2027-06-30,2027-07-28,2027-08-11,2027-08-25,to be confirmed",
];

/// The 2-week concession as BAS_ONLINE_TERMS stated it on 15 November 2026: a business
/// 'may qualify', and each statement it lists under 'What isn't included'.
const BAS_ONLINE_TERMS_ON_PAGE: [&str; 8] = [
    "Lodged online yourself, if eligible",
    "may get 2 more weeks to lodge and pay",
    "monthly statements",
    "monthly GST reporters with quarterly PAYG instalments",
    "quarterly instalment notices (forms R, S and T)",
    "head companies’ quarterly PAYG instalments",
    "large business clients with a substituted accounting period",
    "any other statement whose original due date is not the 28th",
];

/// The registered agent lodgment program 2026-27 as the ATO's individuals and trusts,
/// companies and super funds and FBT return pages showed it on 24 December 2026: the
/// lodgment and payment dates of each row of the page's tax return table, in order. An
/// empty payment date is one the page gives by rule, not by day.
const TAX_AGENT_RETURNS: [(&str, &str); 13] = [
    ("2026-10-31", ""),
    ("2027-01-31", ""),
    ("2027-02-28", ""),
    ("2027-03-31", ""),
    ("2027-05-15", "2027-03-21,2027-04-21,2027-06-05"),
    ("2027-06-05", "2027-06-05"),
    ("2026-10-31", "2026-12-01"),
    ("2027-01-31", "2026-12-01"),
    ("2027-02-28", "2027-02-28"),
    ("2027-03-31", "2027-03-31"),
    ("2027-05-15", "2027-05-15"),
    ("2027-06-05", "2027-06-05"),
    ("2027-06-25,2027-05-21", ""),
];

fn bas_due_dates() -> Vec<[&'static str; 7]> {
    BAS_DUE_DATES
        .iter()
        .map(|row| row.split(',').collect::<Vec<_>>().try_into().unwrap())
        .collect()
}

/// The BAS due dates CSV must hold every ATO date with the page it came from, the page
/// must list each source and state the rule, and the rendered tables must show the CSV's
/// dates and, for each date that is not a business day, the next business day the
/// holiday table gives, with the reason.
#[test]
fn bas_due_dates_csv_holds_the_ato_dates_and_sources() {
    let repository = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let source = |rel: &str| site_tools::read(&repository.join(rel)).unwrap();
    let parse = |date: &str| site_tools::iso_day(date).unwrap();
    let rows = bas_due_dates();
    let columns = [
        "frequency",
        "period",
        "period_start",
        "period_end",
        "due_date",
        "online_due_date",
        "agent_due_date",
        "agent_status",
    ];
    let csv = source("tools/bas-due-dates/bas-due-dates-2026-27.csv");
    assert_eq!(
        csv.lines().next(),
        Some(&*format!(
            "{},due_source,online_source,agent_source,checked_at",
            columns.join(",")
        ))
    );
    let records = pycsv::dict_reader(&csv).unwrap();
    assert_eq!(records.len(), rows.len(), "CSV rows against the ATO dates");
    for (record, row) in records.iter().zip(&rows) {
        let [period, .., online, _, _] = row;
        let frequency = if period.starts_with("Quarter") {
            "quarterly"
        } else {
            "monthly"
        };
        let actual: Vec<&str> = columns.iter().map(|name| field(record, name)).collect();
        let mut expected = vec![frequency];
        expected.extend(row);
        assert_eq!(actual, expected, "{period}");
        let online_source = if online.is_empty() {
            BAS_ONLINE_TERMS
        } else {
            BAS_ONLINE_SOURCE
        };
        let sources = ["due_source", "online_source", "agent_source"].map(|n| field(record, n));
        assert_eq!(
            sources,
            [BAS_DUE_SOURCE, online_source, BAS_AGENT_SOURCE],
            "{period}"
        );
        let checked = site_tools::py::Date::fromisoformat(field(record, "checked_at"));
        assert!(
            checked.is_some(),
            "{period}: checked_at must be an ISO date"
        );
    }

    let page = source("tools/bas-due-dates/index.html");
    for url in [
        BAS_DUE_SOURCE,
        BAS_ONLINE_SOURCE,
        BAS_ONLINE_TERMS,
        BAS_AGENT_SOURCE,
        BAS_WEEKENDS_SOURCE,
        "https://www.legislation.gov.au/C1953A00001/latest/text",
        "https://www.legislation.gov.au/C2004A05138/latest/text",
        WA_HOLIDAYS,
        QLD_HOLIDAYS,
        NT_HOLIDAYS,
        VIC_HOLIDAYS_2026,
        SA_HOLIDAYS,
        "https://worksafe.tas.gov.au/topics/laws-and-compliance/public-holidays",
    ] {
        assert!(
            page.contains(&format!(r#"<a href="{url}">"#)),
            "{url} must be listed under Sources"
        );
    }
    for term in BAS_ONLINE_TERMS_ON_PAGE {
        assert!(
            page.contains(term),
            "the page must state the online concession's terms: {term}"
        );
    }
    for term in [
        "The agent’s own ATO client list prevails.",
        "only if the return is lodged and any payment required is also made by 5 June",
        "Both the prior year and the current year are non-taxable or result in a refund.",
        "the agent had to tell the ATO it acts for the client",
        "every overdue return was lodged by 31 October 2026</a>, the normal program dates apply instead.",
    ] {
        assert!(page.contains(term), "the tax return table must say {term}");
    }
    // Each date that is not a business day, with the statement it belongs to, the first
    // business day the rule gives and the holidays passed on the way.
    let holidays = bas_holidays(&source(BAS_HOLIDAYS));
    let counted = bas_counted(&holidays);
    let until = parse(BAS_HOLIDAYS_UNTIL);
    let table = parse(BAS_HOLIDAYS_FROM)..=until;
    let mut moved = Vec::new();
    for &[period, _, _, due, online, agent, _] in &rows {
        let statement = if period.starts_with("Quarter") {
            period.to_owned()
        } else {
            format!("{period} monthly")
        };
        for (date, kind) in [
            (due, "due date"),
            (online, "online date"),
            (agent, "registered agent concession"),
        ] {
            if date.is_empty() {
                continue;
            }
            let (next, skipped) = bas_business_day(parse(date), &counted, &table)
                .unwrap_or_else(|| panic!("{date} is outside the holiday table"));
            // The page says no day only the ATO's tables count meets a date in the tables.
            assert!(
                !holidays
                    .iter()
                    .any(|h| h.3 == Scope::AtoListed && skipped.contains(&h.0)),
                "{date} meets a day only the ATO's tables count"
            );
            if next != parse(date) {
                moved.push((format!("{statement}, {kind}"), date, next, skipped));
            }
        }
    }
    for term in [
        "section 388-52",
        "section 8AAZMB",
        "section 995-1",
        "for the whole of a state or territory, taxpayers in all states and territories can lodge or pay on the first business day",
        "check the date on your BAS",
        r#"<a href="/tools/bas-due-dates/public-holidays-2026-27.csv">"#,
        &format!(
            "The table ends on {}, so a date after that is unverified here and has no derived business day.",
            until.strftime("%-d %B %Y")
        ),
    ] {
        assert!(page.contains(term), "the page must say {term}");
    }

    if !rendered() {
        return;
    }
    let html = read("tools/bas-due-dates/index.html");
    let shown = |date: &str| parse(date).strftime("%a %-d %b %Y").to_string();
    let visible = measure_rows(&html);
    assert_eq!(
        visible.len(),
        rows.len() + moved.len() + TAX_AGENT_RETURNS.len(),
        "table rows against the ATO dates, the derived business days and the tax agent dates"
    );
    for (cells, (lodged, paid)) in visible[rows.len() + moved.len()..]
        .iter()
        .zip(TAX_AGENT_RETURNS)
    {
        for (cell, dates) in [(&cells[1], lodged), (&cells[2], paid)] {
            for date in dates.split(',').filter(|date| !date.is_empty()) {
                assert!(cell.contains(&shown(date)), "{}: {date}", cells[0]);
            }
        }
    }
    let (nominal, derived) = visible.split_at(rows.len());
    for (cells, (statement, date, next, skipped)) in derived.iter().zip(&moved) {
        let day = |d: &Day| d.strftime("%a %-d %b %Y").to_string();
        assert_eq!(
            [&cells[0], &cells[1], &cells[3]],
            [statement, &shown(date), &day(next)],
            "{statement}"
        );
        let mut reasons = vec![parse(date).strftime("%A").to_string()];
        for passed in skipped {
            reasons.push(passed.strftime("%A %-d %B %Y").to_string());
            for (_, place, name, _) in holidays
                .iter()
                .filter(|h| h.3 == Scope::Whole && h.0 == *passed)
            {
                let (_, state) = STATES
                    .iter()
                    .find(|(code, _)| *code == place.as_str())
                    .unwrap();
                reasons.push(format!("{name} throughout {state}"));
            }
        }
        for reason in reasons {
            assert!(cells[2].contains(&reason), "{statement}: {reason}");
        }
    }
    for (cells, &[period, _, _, due, online, agent, status]) in nominal.iter().zip(&rows) {
        let mut expected = vec![period.to_owned(), shown(due)];
        if period.starts_with("Quarter") {
            expected.push(if online.is_empty() {
                "No later date".to_owned()
            } else {
                shown(online)
            });
        }
        expected.push(match status {
            "published" => shown(agent),
            "to be confirmed" => format!("{} (to be confirmed)", shown(agent)),
            _ => "Not applicable".to_owned(),
        });
        assert_eq!(cells, &expected, "{period}");
    }
    // The `datetime` attributes: the 2 ATO tables' dates, then each derived row's nominal
    // date and next business day.
    let tree = parse_structure(&html);
    let bodies = tree.descendants(Tree::ROOT, Some("tbody"), false);
    assert_eq!(
        bodies.len(),
        4,
        "2 ATO tables, the derived table and the tax agent table"
    );
    let times: Vec<Vec<&str>> = bodies
        .into_iter()
        .map(|body| {
            tree.descendants(body, Some("time"), false)
                .into_iter()
                .filter_map(|time| tree.attr(time, "datetime"))
                .collect()
        })
        .collect();
    let mut by_row: Vec<&str> = Vec::new();
    for &[_, _, _, due, online, agent, _] in &rows {
        by_row.extend([due, online, agent].into_iter().filter(|d| !d.is_empty()));
    }
    assert_eq!(times[..2].concat(), by_row);
    let derived_times: Vec<String> = moved
        .iter()
        .flat_map(|(_, date, next, _)| [date.to_string(), next.to_string()])
        .collect();
    assert_eq!(times[2], derived_times, "derived table datetime attributes");
}

#[test]
fn payday_super_receipts_workbooks_and_qualifications() {
    if !rendered() {
        return;
    }
    let html = read("tools/payday-super/index.html");
    let tree = parse_structure(&html);
    let sections = tree.by_id("receipt-amount");
    assert_eq!(sections.len(), 1);
    let text = tree.text(sections[0]);
    for term in [
        "matched_amount",
        "remitted_amount",
        "ON_TIME",
        "UNPAID",
        "Neither field authenticates",
    ] {
        assert!(text.contains(term), "{term}");
    }
    // The receipt qualification sits with the fixed example it qualifies,
    // directly after the header and ahead of the page navigation.
    let example = tree.by_id("synthetic-worked-example");
    assert_eq!(example.len(), 1);
    assert!(
        links(&tree, example[0])
            .iter()
            .any(|h| h.as_deref() == Some("#receipt-amount"))
    );
    for path in [
        "about/index.html",
        "tools/limitations/index.html",
        "evaluate/payday-super-evidence/index.html",
        "tools/australian-tax-ai-agents/index.html",
    ] {
        assert!(
            read(path).contains("/tools/payday-super/#receipt-amount"),
            "{path}"
        );
    }

    let section = by_id(&tree, "workbook-versions");
    let text = tree.text(section);
    for boundary in [
        "31 December 2026",
        "--allow-stale-gic",
        "Not assessed",
        "A PyPI install does not install the workbook",
        "BLOCKED",
    ] {
        assert!(text.contains(boundary), "{boundary}");
    }
    assert!(links(&tree, section).iter().any(|h| {
        h.as_deref()
            .unwrap_or("")
            .contains("packages/payday-super-checker/workbooks")
    }));

    // The machine index keeps the claim boundaries.
    let index = read("llms.txt");
    assert!(
        !index.contains("Client data stays local") && !index.contains("STILL CORRECT on every run")
    );
    for qualification in [
        "cloud-backed AI host",
        "tool results and library excerpts",
        "https://duguid.com.au/tools/payday-super/#receipt-amount",
        "assume full receipt",
        "outcomes from checker 0.1.3",
    ] {
        assert!(index.contains(qualification), "{qualification}");
    }

    // The historical evaluation and review dates stay fixed.
    let record = json("scripts/release_record.json");
    let evaluation = get(
        get(
            get(&record, "evaluations"),
            "evaluate/payday-super-evidence/index.html",
        ),
        "version",
    );
    assert_eq!(text_of(evaluation), "0.1.3");
    assert!(
        read("evaluate/payday-super-evidence/index.html").contains("payday-super-checker/v0.1.3")
    );
    let fbt = read("rates/fbt-rate/index.html");
    assert!(fbt.contains("Read on 20 September 2026 from the ATO"));
    assert!(fbt.contains("citation check does not renew the historical table review"));

    // The join qualification keeps the other evidence limits.
    let tree = parse_structure(&read("tools/limitations/index.html"));
    let section = by_id(&tree, "psc-2");
    let text = tree.text(section);
    assert!(!text.contains("all operate correctly"));
    assert!(text.contains("receipt amount evidence") && text.contains("calendar and GIC coverage"));
    assert!(
        links(&tree, section)
            .iter()
            .any(|h| h.as_deref() == Some("/tools/payday-super/#receipt-amount"))
    );
    assert!(!index.contains("all operate correctly"));
}

#[test]
fn quarter_close_case_matches_its_native_evidence() {
    if !rendered() {
        return;
    }
    let receipt = json(&format!("{CASE}/native-verification.json"));
    let Json::Object(observed_by_month) = get(&receipt, "observed") else {
        panic!()
    };
    let observed: Vec<Json> = observed_by_month
        .iter()
        .flat_map(|(_, table)| match table {
            Json::Array(rows) => rows.clone(),
            _ => Vec::new(),
        })
        .collect();
    let rows: Vec<Json> = csv_rows(&format!("{CASE}/quarter-monthly.csv"))
        .iter()
        .map(|r| row_json(r))
        .collect();
    assert_eq!(text_of(get(&receipt, "status")), "passed");
    assert!(get(&receipt, "native_rows").py_eq(&Json::Int(9.into())));
    assert!(get(&receipt, "exact_fields").py_eq(&Json::Int(135.into())));
    assert_eq!(rows.len(), 9);
    assert_eq!(
        rows.iter()
            .map(|r| match r {
                Json::Object(p) => p.len(),
                _ => 0,
            })
            .sum::<usize>(),
        135
    );
    assert!(same_multiset(&rows, &observed));

    // Reader reports match the native inputs and projection.
    let months: Vec<&str> = observed_by_month.iter().map(|(k, _)| k.as_str()).collect();
    let mut sorted = months.clone();
    sorted.sort();
    assert_eq!(sorted, vec!["December", "November", "October"]);
    for (_, table) in observed_by_month {
        let Json::Array(table) = table else { panic!() };
        let mut cutoffs: Vec<String> = table.iter().map(|r| text_of(get(r, "Cutoff"))).collect();
        cutoffs.sort();
        cutoffs.dedup();
        assert_eq!(cutoffs.len(), 1);
        let name = format!("{}.json", cutoffs[0]);
        assert!(["2026-10-31.json", "2026-11-30.json", "2026-12-31.json"].contains(&name.as_str()));
        let raw = std::fs::read(root().join(CASE).join(&name)).unwrap();
        assert_eq!(
            site_tools::sha256(&raw),
            text_of(get(get(&receipt, "source_hashes"), &name))
        );
        let report = pyjson::loads_bytes(&raw).unwrap();
        let states = get(&report, "states");
        for (value, expected) in [
            (get(&report, "schema_version"), "forecast-reader-report.v1"),
            (get(&report, "currency"), "AUD"),
            (get(states, "calculation"), "RECONCILED"),
            (get(states, "close"), "REVIEW"),
            (get(states, "receipt_review"), "UNREVIEWED"),
            (
                get(get(&report, "review_record"), "decision"),
                "request_changes",
            ),
            (get(states, "source"), "provisional"),
            (get(&report, "authority"), "none"),
        ] {
            assert_eq!(text_of(value), expected);
        }
        let Json::Object(current) = get(&report, "current_values") else {
            panic!()
        };
        let mut expected = Vec::new();
        for (period, values) in current {
            let comparison = get(get(get(&report, "comparison"), "periods"), period);
            let difference = comparison
                .get("actual_less_budget")
                .or_else(|| comparison.get("forecast_less_budget"))
                .unwrap();
            let s = |v: &Json| v.clone();
            expected.push(Json::Object(vec![
                ("Cutoff".into(), s(get(&report, "cutoff"))),
                ("Period".into(), Json::Str(period.clone())),
                ("Basis".into(), s(get(comparison, "basis"))),
                ("CurrentCash".into(), s(get(values, "ending_cash"))),
                (
                    "OriginalCash".into(),
                    s(get(
                        get(get(&report, "budget_values"), period),
                        "ending_cash",
                    )),
                ),
                ("CashDifference".into(), s(get(difference, "ending_cash"))),
                ("Revenue".into(), s(get(values, "revenue"))),
                ("NetIncome".into(), s(get(values, "net_income"))),
                ("CloseState".into(), s(get(states, "close"))),
                ("CalculationState".into(), s(get(states, "calculation"))),
                ("ReceiptReview".into(), s(get(states, "receipt_review"))),
                (
                    "LaterReview".into(),
                    s(get(get(&report, "review_record"), "decision")),
                ),
                ("SourceState".into(), s(get(states, "source"))),
                ("Authority".into(), s(get(&report, "authority"))),
                ("ReceiptSHA256".into(), s(get(&report, "receipt_sha256"))),
            ]));
        }
        assert!(same_multiset(table, &expected));
    }

    // Visible cash rows and evidence boundaries.
    let tree = parse_structure(&read("evidence/index.html"));
    let sections: Vec<usize> = tree
        .descendants(Tree::ROOT, Some("section"), true)
        .into_iter()
        .filter(|s| tree.attr(*s, "aria-labelledby") == Some("quarter-close-to-forecast"))
        .collect();
    assert_eq!(sections.len(), 1);
    let section = sections[0];
    let visible: Vec<Vec<String>> = tree
        .descendants(section, Some("tr"), false)
        .into_iter()
        .filter(|row| !tree.descendants(*row, Some("td"), false).is_empty())
        .map(|row| cells(&tree, row))
        .collect();
    let mut expected = Vec::new();
    for month in ["October", "November", "December"] {
        let Some(Json::Array(table)) = get(&receipt, "observed").get(month) else {
            panic!()
        };
        let closed: Vec<&Json> = table
            .iter()
            .filter(|r| text_of(get(r, "Period")) == text_of(get(r, "Cutoff"))[..7])
            .collect();
        assert_eq!(closed.len(), 1);
        let row = closed[0];
        assert_eq!(text_of(get(row, "Basis")), "EVIDENCED_ACTUAL");
        expected.push(vec![
            month.to_owned(),
            money(&text_of(get(row, "CurrentCash"))),
            money(&text_of(get(row, "OriginalCash"))),
            money(&text_of(get(row, "CashDifference"))),
            text_of(get(row, "CloseState")),
        ]);
    }
    assert_eq!(visible, expected);
    let text = tree.text(section);
    for boundary in [
        "All business data, transactions and reviewers are fictional",
        "compare within a checkpoint and do not sum across checkpoints",
        "cash shortfall remains unattributed",
        "close marked REVIEW",
        "original receipt marked UNREVIEWED",
        "grants no action authority",
        "not accounting approval, a posting instruction or a compliance determination",
    ] {
        assert!(text.contains(boundary), "{boundary}");
    }

    // The download checksums cover all five evidence files.
    let sums = read(&format!("{CASE}/SHA256SUMS.txt"));
    let entries: Vec<(&str, &str)> = site_tools::py::splitlines(&sums)
        .into_iter()
        .map(|l| l.split_once("  ").unwrap())
        .collect();
    let mut names: Vec<&str> = entries.iter().map(|(_, n)| *n).collect();
    names.sort();
    assert_eq!(
        names,
        vec![
            "2026-10-31.json",
            "2026-11-30.json",
            "2026-12-31.json",
            "native-verification.json",
            "quarter-monthly.csv"
        ]
    );
    for (digest, name) in entries {
        assert!(site_tools::pyre::fullmatch("[0-9a-f]{64}", 0, digest));
        assert_eq!(
            site_tools::sha256(std::fs::read(root().join(CASE).join(name)).unwrap()),
            digest
        );
    }
}

fn dataset() -> Vec<(String, Json)> {
    let extract = json("scripts/rates_dataset_extract.json");
    assert!(site_tools::pyre::fullmatch(
        "[0-9a-f]{40}",
        0,
        &text_of(get(&extract, "commit"))
    ));
    let Json::Object(records) = get(&extract, "records") else {
        panic!()
    };
    records
        .iter()
        .map(|(name, record)| {
            assert!(site_tools::pyre::fullmatch(
                "[0-9a-f]{64}",
                0,
                &text_of(get(record, "sha256"))
            ));
            (name.clone(), get(record, "value").clone())
        })
        .collect()
}

fn value<'a>(values: &'a [(String, Json)], name: &str) -> &'a Json {
    &values.iter().find(|(k, _)| k == name).unwrap().1
}

fn fmt(spec: &str, value: &Json) -> String {
    site_tools::pyformat::format_value(value, spec).unwrap()
}

#[test]
fn rates_dataset_values() {
    if !rendered() {
        return;
    }
    let values = dataset();
    let rows = |path: &str| csv_rows(path);
    let year = |path: &str, column: &str| -> String {
        let rows = rows(path);
        field(
            rows.iter()
                .find(|r| field(r, "income_year") == "2026-27")
                .unwrap(),
            column,
        )
        .to_owned()
    };
    let fbt_rows = rows("rates/fbt-rate/fbt-rates.csv");
    let fbt = field(
        fbt_rows
            .iter()
            .find(|r| field(r, "fbt_year_ending") == "2027-03-31")
            .unwrap(),
        "fbt_rate_percent",
    )
    .to_owned();
    let sg_rows = rows("rates/super-guarantee/super-guarantee-rates.csv");
    let sg: Vec<_> = sg_rows
        .iter()
        .filter(|r| {
            field(r, "period_start") <= "2026-07-01"
                && (field(r, "period_end").is_empty() || "2026-07-01" <= field(r, "period_end"))
        })
        .collect();
    assert_eq!(sg.len(), 1);
    let pairs = [
        (
            "car-limit-2026-27",
            year("rates/car-limit/car-limit.csv", "car_limit"),
        ),
        (
            "cents-per-km-2026-27",
            year(
                "rates/cents-per-kilometre/cents-per-kilometre-rates.csv",
                "cents_per_km",
            ),
        ),
        (
            "div7a-benchmark-rate-2026-27",
            year(
                "rates/div7a-benchmark-rate/div7a-benchmark-rates.csv",
                "benchmark_rate_percent",
            ),
        ),
        ("fbt-rate", fbt),
        (
            "super-guarantee-rate-2026-27",
            field(sg[0], "general_sg_rate_percent").to_owned(),
        ),
    ];
    for (name, shown) in &pairs {
        assert_eq!(
            decimal(shown),
            decimal(&value(&values, name).py_str()),
            "{name}"
        );
    }

    // Each page's hand-written table shows the dataset values.
    for (name, page, label) in [
        ("car-limit-2026-27", "car-limit", "2026-27"),
        ("cents-per-km-2026-27", "cents-per-kilometre", "2026-27"),
        (
            "div7a-benchmark-rate-2026-27",
            "div7a-benchmark-rate",
            "2026-27",
        ),
        ("fbt-rate", "fbt-rate", "31 March 2027"),
        (
            "super-guarantee-rate-2026-27",
            "super-guarantee",
            "1 July 2025 onwards",
        ),
    ] {
        let rows = measure_rows(&read(&format!("rates/{page}/index.html")));
        let row = rows.iter().find(|r| r[0] == label).unwrap();
        let shown = re(r"[$,%]", 0).sub("", &row[1]);
        assert_eq!(
            decimal(&shown),
            decimal(&value(&values, name).py_str()),
            "{name}"
        );
    }

    // The checked question facts state the dataset values.
    let fact = |question: u32, topic: &str| {
        let page = read(&format!("tools/accounting-questions/{topic}/index.html"));
        let found = re(
            &format!(r#"<details class="question" id="q{question}".*?<strong>(.*?)</strong>"#),
            S,
        )
        .search(&page)
        .unwrap_or_else(|| panic!("question {question}"));
        site_tools::html::unescape(&found[1])
    };
    let figures = |text: &str| re(r"\$\d{1,3}(?:,\d{3})*|\d+(?:\.\d+)?%", 0).findall(text);
    let Json::Array(brackets) = value(&values, "resident-tax-rates-2026-27") else {
        panic!()
    };
    let first_taxed = brackets
        .iter()
        .find(|b| get(b, "marginal_rate").truthy())
        .unwrap();
    let mut scale = vec![format!("${}", fmt(",", get(first_taxed, "from")))];
    for bracket in brackets {
        if get(bracket, "to").truthy() {
            scale.push(format!("${}", fmt(",", get(bracket, "to"))));
        }
        if get(bracket, "marginal_rate").truthy() {
            scale.push(format!("{}%", get(bracket, "marginal_rate").py_str()));
        }
    }
    scale.push(format!(
        "{}%",
        value(&values, "medicare-levy-rate").py_str()
    ));
    let expected = [
        ((1, "general-tax"), scale),
        (
            (10, "general-tax"),
            vec![format!(
                "${}",
                fmt(
                    ",",
                    value(&values, "instant-asset-write-off-threshold-from-2026-07-01")
                )
            )],
        ),
        (
            (20, "deductions"),
            vec![
                format!(
                    "${}",
                    fmt(",", value(&values, "instant-asset-write-off-threshold"))
                ),
                format!(
                    "${}",
                    fmt(
                        ",",
                        value(&values, "instant-asset-write-off-threshold-from-2026-07-01")
                    )
                ),
            ],
        ),
        (
            (32, "gst-bas"),
            vec![format!(
                "${}",
                fmt(",", value(&values, "gst-registration-threshold"))
            )],
        ),
        (
            (84, "company-compliance"),
            vec![format!(
                "{}%",
                value(&values, "div7a-benchmark-rate-2026-27").py_str()
            )],
        ),
        (
            (111, "payroll-super"),
            vec![format!(
                "{}%",
                value(&values, "super-guarantee-rate-2026-27").py_str()
            )],
        ),
    ];
    for ((question, topic), wanted) in expected {
        let found = figures(&fact(question, topic));
        for figure in wanted {
            assert!(
                found.contains(&figure),
                "question {question}: {figure} not in {found:?}"
            );
        }
    }
    let write_off_fact = fact(20, "deductions");
    assert!(
        write_off_fact.contains("2025-26") && write_off_fact.contains("1 July 2026"),
        "question 20 must state both instant asset write-off periods: {write_off_fact}"
    );
}

#[test]
fn instant_asset_write_off_extract_pins_both_periods() {
    let repo = std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/.."));
    let load = |rel: &str| pyjson::loads(&site_tools::read(&repo.join(rel)).unwrap()).unwrap();
    let extract = load("scripts/rates_dataset_extract.json");
    assert!(site_tools::pyre::fullmatch(
        "[0-9a-f]{40}",
        0,
        &text_of(get(&extract, "commit"))
    ));
    let Json::Object(records) = get(&extract, "records") else {
        panic!()
    };
    let values: Vec<(String, Json)> = records
        .iter()
        .map(|(name, record)| {
            assert!(site_tools::pyre::fullmatch(
                "[0-9a-f]{64}",
                0,
                &text_of(get(record, "sha256"))
            ));
            (name.clone(), get(record, "value").clone())
        })
        .collect();
    let temporary = value(&values, "instant-asset-write-off-threshold");
    let permanent = value(&values, "instant-asset-write-off-threshold-from-2026-07-01");
    let questions = load("_data/accounting_questions.json");
    let Json::Array(items) = get(&questions, "questions") else {
        panic!()
    };
    let q_fact = |id: i64| -> String {
        let item = items
            .iter()
            .find(|q| get(q, "id") == &Json::Int(id.into()))
            .unwrap_or_else(|| panic!("question {id}"));
        text_of(get(item, "fact"))
    };
    let q10 = q_fact(10);
    let q20 = q_fact(20);
    let temp_fig = format!("${}", fmt(",", temporary));
    let perm_fig = format!("${}", fmt(",", permanent));
    assert!(
        q10.contains(&perm_fig) && q10.contains("1 July 2026"),
        "{q10}"
    );
    assert!(
        q20.contains(&temp_fig)
            && q20.contains(&perm_fig)
            && q20.contains("2025-26")
            && q20.contains("1 July 2026"),
        "{q20}"
    );
}

#[test]
fn rate_answers_state_the_rates_pages_figures() {
    let repo = std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/.."));
    let load = |rel: &str| site_tools::read(&repo.join(rel)).unwrap();
    let cell = |rel: &str, key: &str, wanted: &str, column: &str| -> String {
        let rows = pycsv::dict_reader(&load(rel)).unwrap();
        let row = rows
            .iter()
            .find(|r| field(r, key) == wanted)
            .unwrap_or_else(|| panic!("{rel}: no {key} {wanted}"));
        field(row, column).to_owned()
    };
    let dollars = |amount: &str| {
        let whole: i64 = amount.parse().unwrap();
        format!("${}", fmt(",", &Json::Int(whole.into())))
    };
    let car = |year: &str| {
        dollars(&cell(
            "rates/car-limit/car-limit.csv",
            "income_year",
            year,
            "car_limit",
        ))
    };
    let fbt = |column: &str| {
        cell(
            "rates/fbt-rate/fbt-rates.csv",
            "fbt_year_ending",
            "2027-03-31",
            column,
        )
    };
    let gic = |quarter: &str| {
        let rate = cell(
            "rates/general-interest-charge/general-interest-charge-rates.csv",
            "quarter_start",
            quarter,
            "annual_rate_percent",
        );
        format!("{rate}%")
    };
    let loan_threshold = dollars(&cell(
        "rates/study-loan-repayment/study-loan-repayment-2026-27.csv",
        "basis",
        "nil",
        "repayment_income_to",
    ));
    let questions = pyjson::loads(&load("_data/accounting_questions.json")).unwrap();
    let Json::Array(items) = get(&questions, "questions") else {
        panic!()
    };
    for (id, wanted) in [
        (102, vec![loan_threshold]),
        (106, vec![gic("2026-10-01"), gic("2027-01-01")]),
        (108, vec![car("2026-27"), car("2025-26"), car("2024-25")]),
        (
            115,
            vec![
                format!("{}%", fbt("fbt_rate_percent")),
                fbt("type_1_gross_up"),
                fbt("type_2_gross_up"),
            ],
        ),
    ] {
        let item = items
            .iter()
            .find(|q| get(q, "id") == &Json::Int(i64::from(id).into()))
            .unwrap_or_else(|| panic!("question {id}"));
        let fact = text_of(get(item, "fact"));
        for figure in wanted {
            assert!(
                fact.contains(&figure),
                "question {id}: {figure} not in {fact}"
            );
        }
    }
}

#[test]
fn income_tax_csv_holds_the_dataset_resident_scale() {
    // The 2026-27 resident rows are the scale the question facts above are held to.
    let values = dataset();
    let Json::Array(brackets) = value(&values, "resident-tax-rates-2026-27") else {
        panic!()
    };
    let rows = csv_rows("rates/individual-income-tax/individual-income-tax-rates.csv");
    let scale: Vec<_> = rows
        .iter()
        .filter(|r| field(r, "income_year") == "2026-27" && field(r, "component") == "resident_tax")
        .collect();
    assert_eq!(scale.len(), brackets.len());
    for (row, bracket) in scale.iter().zip(brackets) {
        for (column, key) in [
            ("income_from", "from"),
            ("income_to", "to"),
            ("base_amount", "base_tax"),
            ("rate_percent", "marginal_rate"),
        ] {
            match get(bracket, key) {
                Json::Null => assert_eq!(field(row, column), "", "{column}"),
                pinned => assert_eq!(
                    decimal(field(row, column)),
                    decimal(&pinned.py_str()),
                    "{column}"
                ),
            }
        }
    }
}

#[test]
fn rates_hub_queries_type_every_csv_column() {
    if !rendered() {
        return;
    }
    // Each Power Query block names one published CSV and types each of its
    // columns in order, so a renamed or added column fails here, not in Excel.
    let blocks = re(
        r#"aria-label="Power Query import for [^"]+"><code>(.*?)</code>"#,
        S,
    )
    .findall(&read("rates/index.html"));
    // ROOT.glob("rates/*/*.csv"), as sorted relative paths.
    let mut csvs = Vec::new();
    for directory in std::fs::read_dir(root().join("rates")).unwrap().flatten() {
        if !directory.path().is_dir() {
            continue;
        }
        for file in std::fs::read_dir(directory.path()).unwrap().flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            if file.path().is_file()
                && site_tools::glob_suffix(&name, ".csv")
                && !site_tools::rates_register::is_year_pinned_csv(&name)
            {
                csvs.push(format!(
                    "rates/{}/{name}",
                    directory.file_name().to_string_lossy()
                ));
            }
        }
    }
    csvs.sort();
    let mut queried = Vec::new();
    for block in &blocks {
        let urls = re(r#"Web\.Contents\("https://duguid\.com\.au/([^"]+)"\)"#, 0).findall(block);
        assert_eq!(urls.len(), 1, "{block}");
        let url = &urls[0];
        let header = pycsv::reader(&read(url)).unwrap().remove(0);
        assert_eq!(re(r#"\{"(\w+)", "#, 0).findall(block), header, "{url}");
        // Csv.Document loads every column unless a Columns option caps or renames them.
        for columns in re(r"\bColumns\s*=\s*([^,\]]*)", 0).findall(block) {
            assert_eq!(columns.trim(), header.len().to_string(), "{url}");
        }
        queried.push(url.clone());
    }
    queried.sort();
    assert_eq!(queried, csvs);
}

/// What a rate page must state, from one row of its CSV.
struct RateFact {
    year: String,
    value: String,
    /// Every distinct `checked_at`, sorted.
    checked: Vec<String>,
    /// The date and label of each group a page checks separately; empty for one table.
    scopes: Vec<(String, String)>,
}

/// History a byline keeps beside the CSV's own date.
const RATE_HISTORY: [(&str, &str); 2] = [
    (
        "super-guarantee",
        "rechecked against the ATO on 14 September 2026.",
    ),
    (
        "div7a-benchmark-rate",
        "rechecked against the ATO benchmark rate table on 14 September 2026.",
    ),
];

/// The Australian income year holding an ISO date: 2026-11-03 is in 2026-27.
fn income_year(date: &str) -> String {
    let year: u32 = date[..4].parse().unwrap();
    let start = if &date[5..7] >= "07" { year } else { year - 1 };
    format!("{start}-{:02}", (start + 1) % 100)
}

fn percent(value: &str) -> String {
    let value = if value.contains('.') {
        value.trim_end_matches('0').trim_end_matches('.')
    } else {
        value
    };
    format!("{value}%")
}

/// The day the period in `column` starts: 1 July for an income year, 1 April for an FBT
/// year, which the CSV names by its last day, and otherwise the date in the column.
fn period_start(column: &str, value: &str) -> String {
    match column {
        "income_year" => format!("{}-07-01", &value[..4]),
        "fbt_year_ending" => {
            let ends: u32 = value[..4].parse().unwrap();
            format!("{}-04-01", ends - 1)
        }
        _ => value.to_owned(),
    }
}

/// The newest row whose period has started by `today`. A rate published before its first
/// day waits until that day, then takes over.
fn in_force<'a>(
    rows: &'a [Vec<(String, Option<String>)>],
    column: &str,
    today: &str,
) -> &'a [(String, Option<String>)] {
    rows.iter()
        .filter(|r| period_start(column, field(r, column)).as_str() <= today)
        .max_by_key(|r| field(r, column).to_owned())
        .unwrap()
}

/// The days a page may still state the period that has just ended, so a prepared change can
/// land without failing every other pull request. The source-freshness run lists the page
/// in its issue from the first of them.
const GRACE_DAYS: i64 = 7;

fn rate_fact(slug: &str) -> RateFact {
    let page = read(&format!("rates/{slug}/index.html"));
    stated_fact(slug, &page, &site_tools::rates_register::today())
}

/// The row a page is held to: the one in force today, or the one before it if the title
/// states that one in the first days of a period.
fn stated_fact(slug: &str, html: &str, today: &site_tools::py::Date) -> RateFact {
    let title = page_title(html);
    let before = today.add_days(-GRACE_DAYS).unwrap();
    [today, &before]
        .into_iter()
        .map(|day| rate_fact_on(slug, &day.isoformat()))
        .find(|fact| title_failures(&title, fact).is_empty())
        .unwrap_or_else(|| rate_fact_on(slug, &today.isoformat()))
}

fn rate_fact_on(slug: &str, today: &str) -> RateFact {
    let by_income_year =
        |rows: &[Vec<(String, Option<String>)>], column: &str, shown: fn(&str) -> String| {
            let row = in_force(rows, "income_year", today);
            (
                field(row, "income_year").to_owned(),
                shown(field(row, column)),
            )
        };
    let dollars = |value: &str| money(value).trim_end_matches(".00").to_owned();
    let (rows, (year, value)) = match slug {
        "super-guarantee" => {
            let rows = csv_rows("rates/super-guarantee/super-guarantee-rates.csv");
            let row = in_force(&rows, "period_start", today);
            // An open-ended row reaches the year it was last checked in.
            let last = match field(row, "period_end") {
                "" => field(row, "checked_at"),
                end => end,
            };
            let fact = (
                income_year(last),
                percent(field(row, "general_sg_rate_percent")),
            );
            (rows, fact)
        }
        "div7a-benchmark-rate" => {
            let rows = csv_rows("rates/div7a-benchmark-rate/div7a-benchmark-rates.csv");
            let fact = by_income_year(&rows, "benchmark_rate_percent", percent);
            (rows, fact)
        }
        "cents-per-kilometre" => {
            let rows = csv_rows("rates/cents-per-kilometre/cents-per-kilometre-rates.csv");
            let fact = by_income_year(&rows, "cents_per_km", |v| format!("{v} cents"));
            (rows, fact)
        }
        "maximum-contribution-base" => {
            let rows = csv_rows("rates/maximum-contribution-base/maximum-contribution-base.csv");
            let fact = by_income_year(&rows, "maximum_contribution_base", dollars);
            (rows, fact)
        }
        "car-limit" => {
            let rows = csv_rows("rates/car-limit/car-limit.csv");
            let fact = by_income_year(&rows, "car_limit", dollars);
            (rows, fact)
        }
        "individual-income-tax" => {
            let rows = csv_rows("rates/individual-income-tax/individual-income-tax-rates.csv");
            let year = field(in_force(&rows, "income_year", today), "income_year").to_owned();
            // The headline is the first rate above the tax-free threshold.
            let first = rows
                .iter()
                .find(|r| {
                    field(r, "income_year") == year
                        && field(r, "component") == "resident_tax"
                        && field(r, "rate_percent") != "0"
                })
                .unwrap();
            let fact = (year, percent(field(first, "rate_percent")));
            (rows, fact)
        }
        "study-loan-repayment" => {
            let rows = csv_rows("rates/study-loan-repayment/study-loan-repayment-thresholds.csv");
            let year = field(in_force(&rows, "income_year", today), "income_year").to_owned();
            let nil = rows
                .iter()
                .find(|r| field(r, "income_year") == year && field(r, "basis") == "nil")
                .unwrap();
            let fact = (year, dollars(field(nil, "repayment_income_to")));
            (rows, fact)
        }
        "payg-withholding" => {
            let rows = csv_rows("rates/payg-withholding/schedule-1-coefficients.csv");
            let from = field(in_force(&rows, "applies_from", today), "applies_from").to_owned();
            // Scale 2 starts where the ATO first gives coefficients.
            let none = rows
                .iter()
                .find(|r| {
                    field(r, "applies_from") == from
                        && field(r, "scale") == "2"
                        && field(r, "coefficient_a").is_empty()
                })
                .unwrap();
            let fact = (
                income_year(&from),
                dollars(field(none, "weekly_earnings_less_than")),
            );
            (rows, fact)
        }
        "fbt-rate" => {
            let rows = csv_rows("rates/fbt-rate/fbt-rates.csv");
            let row = in_force(&rows, "fbt_year_ending", today);
            let fact = (
                format_date(field(row, "fbt_year_ending")),
                percent(field(row, "fbt_rate_percent")),
            );
            (rows, fact)
        }
        "general-interest-charge" => {
            let rows = csv_rows("rates/general-interest-charge/general-interest-charge-rates.csv");
            let row = in_force(&rows, "quarter_start", today);
            let start = field(row, "quarter_start");
            let months = match &start[5..7] {
                "01" => "January to March",
                "04" => "April to June",
                "07" => "July to September",
                _ => "October to December",
            };
            let fact = (
                format!("{months} {}", &start[..4]),
                percent(field(row, "annual_rate_percent")),
            );
            (rows, fact)
        }
        "announced-not-yet-law" => {
            let rows = csv_rows("rates/announced-not-yet-law/announced-measures.csv");
            let tbd = rows.iter().filter(|r| field(r, "status") == "TBD").count();
            let budget = rows
                .iter()
                .map(|r| field(r, "announced_in").rsplit(' ').next().unwrap())
                .max()
                .unwrap()
                .to_owned();
            (rows, (budget, format!("{tbd} TBD")))
        }
        "transfer-duty" => {
            let rows = csv_rows("rates/transfer-duty/transfer-duty-rates.csv");
            // The headline is the highest general rate in any scale, in the year last checked.
            let top = rows
                .iter()
                .max_by(|a, b| {
                    let [a, b] = [a, b].map(|r| field(r, "rate_percent").parse::<f64>().unwrap());
                    a.total_cmp(&b)
                })
                .unwrap();
            let last = rows.iter().map(|r| field(r, "checked_at")).max().unwrap();
            let fact = (income_year(last), percent(field(top, "rate_percent")));
            (rows, fact)
        }
        other => panic!("no CSV rule for {other}"),
    };
    let mut checked: Vec<String> = rows
        .iter()
        .map(|r| field(r, "checked_at").to_owned())
        .collect();
    checked.sort();
    checked.dedup();
    // Announced rows fall into 2 groups, each checked on one day. The page dates each
    // group, so a day they share is shown twice.
    let scopes = if slug == "announced-not-yet-law" {
        [("pending measures", false), ("legislated measures", true)]
            .map(|(scope, legislated)| {
                let mut dates: Vec<&str> = rows
                    .iter()
                    .filter(|r| {
                        field(r, "status").starts_with("ATO-reported legislation") == legislated
                    })
                    .map(|r| field(r, "checked_at"))
                    .collect();
                dates.sort_unstable();
                dates.dedup();
                assert_eq!(dates.len(), 1, "{scope}: {dates:?}");
                (dates[0].to_owned(), scope.to_owned())
            })
            .to_vec()
    } else {
        Vec::new()
    };
    if !scopes.is_empty() {
        checked = scopes.iter().map(|(date, _)| date.clone()).collect();
        checked.sort();
    }
    RateFact {
        year,
        value,
        checked,
        scopes,
    }
}

/// The first rate, amount or count in a summary: the answer, whatever follows it.
fn first_figure(text: &str) -> Option<String> {
    re(r"\$[\d,]+|\d+(?:\.\d+)?%|\d+ cents|\d+ TBD", 0)
        .search(text)
        .map(|m| m[0].to_owned())
}

fn page_title(html: &str) -> String {
    re(r"<title>(.*?)</title>", S)
        .search(html)
        .map_or(String::new(), |m| m[1].to_owned())
}

/// Where a title stops asking for the CSV's year or answering with its value.
fn title_failures(title: &str, fact: &RateFact) -> Vec<String> {
    let mut failures = Vec::new();
    let asked = ["for", "in", "ending", "Budget"]
        .iter()
        .any(|word| title.contains(&format!("{word} {}?", fact.year)));
    if !asked {
        failures.push(format!("title lacks {}: {title}", fact.year));
    }
    if !title.ends_with(&format!("? {}", fact.value)) {
        failures.push(format!("title lacks {}: {title}", fact.value));
    }
    if title.chars().count() > TITLE_MAX {
        failures.push(format!("title is over {TITLE_MAX}: {title}"));
    }
    failures
}

fn scope_failures(shown: &str, fact: &RateFact) -> Vec<String> {
    let shown = shown.split_whitespace().collect::<Vec<_>>().join(" ");
    fact.scopes
        .iter()
        .map(|(date, scope)| format!("{} for {scope}", format_date(date)))
        .filter(|expected| !shown.contains(expected))
        .map(|expected| format!("dates lack {expected}"))
        .collect()
}

/// Where a rate page's `index.txt` disagrees with the facts from its CSV.
fn rate_text_failures(text: &str, fact: &RateFact) -> Vec<String> {
    let title = text.lines().next().unwrap_or_default();
    let mut failures = title_failures(title.strip_prefix("# ").unwrap_or(title), fact);
    if !text.lines().any(|line| line == fact.value) {
        failures.push(format!("index.txt headline is not {}", fact.value));
    }
    let shown: Vec<String> = fact.checked.iter().map(|d| format_date(d)).collect();
    let dates = re(r"Source checked (\d{1,2} [A-Z][a-z]+ \d{4})", 0).findall(text);
    if dates != shown {
        failures.push(format!(
            "index.txt Source checked {dates:?} disagrees with the CSV {shown:?}"
        ));
    }
    failures.extend(scope_failures(text, fact));
    failures
}

/// The `rates/*/index.html` pages under `root`, sorted.
fn rate_page_glob(root: &std::path::Path) -> Vec<String> {
    let mut pages: Vec<String> = std::fs::read_dir(root.join("rates"))
        .unwrap()
        .flatten()
        .filter(|entry| {
            entry.file_name() != "changelog" && entry.path().join("index.html").is_file()
        })
        .map(|entry| format!("rates/{}/index.html", entry.file_name().to_string_lossy()))
        .collect();
    pages.sort();
    pages
}

/// Each `<time>` under `parent`, as its datetime, or a failure if its text shows another date.
fn shown_dates(tree: &Tree, parent: usize, failures: &mut Vec<String>) -> Vec<String> {
    let mut dates = Vec::new();
    for time in tree.descendants(parent, Some("time"), false) {
        let iso = tree.attr(time, "datetime").unwrap_or_default().to_owned();
        if tree.text(time) != format_date(&iso) {
            failures.push(format!("{iso} is shown as {}", tree.text(time)));
        }
        dates.push(iso);
    }
    dates
}

/// The labelled date in a page-meta line, as its datetime.
fn labelled_dates(meta: &str, label: &str) -> Vec<String> {
    re(&format!(r#"{label} <time datetime="([^"]*)""#), 0).findall(meta)
}

/// Where a rate page or its index entry disagrees with the facts from its CSV.
fn rate_page_failures(slug: &str, html: &str, index: &str, fact: &RateFact) -> Vec<String> {
    let mut failures = Vec::new();
    let title = page_title(html);
    failures.extend(title_failures(&title, fact));

    let tree = parse_structure(html);
    let classed = |tree: &Tree, parent: usize, class: &str| -> Vec<usize> {
        tree.descendants(parent, None, false)
            .into_iter()
            .filter(|e| tree.has_class(*e, class))
            .collect()
    };
    let headlines: Vec<String> = classed(&tree, Tree::ROOT, "rate-entry__value")
        .into_iter()
        .map(|e| tree.text(e))
        .collect();
    if headlines != [fact.value.as_str()] {
        failures.push(format!("headline is {headlines:?}, not {}", fact.value));
    }

    let blocks = site_tools::seo_core::json_ld_blocks(html, slug, &mut Vec::new());
    let nodes = || blocks.iter().flat_map(site_tools::seo_core::nodes);
    let structured =
        |key: &str| -> Vec<String> { nodes().filter_map(|n| n.get(key)).map(text_of).collect() };
    let web_page = |key: &str| -> String {
        nodes()
            .find(|n| n.get("@type").is_some_and(|t| text_of(t) == "WebPage"))
            .and_then(|n| n.get(key))
            .map_or(String::new(), text_of)
    };
    if web_page("name") != title {
        failures.push(format!(
            "WebPage name {} differs from the title",
            web_page("name")
        ));
    }
    let summaries = [
        ("WebPage description", web_page("description")),
        (
            "meta description",
            site_tools::seo_core::meta(html, "name", "description").unwrap_or_default(),
        ),
        (
            "short answer",
            classed(&tree, Tree::ROOT, "short-answer")
                .first()
                .map_or(String::new(), |e| tree.text(*e)),
        ),
    ];
    for (name, summary) in &summaries {
        if first_figure(summary).as_ref() != Some(&fact.value) {
            failures.push(format!(
                "{name} does not lead with {}: {summary}",
                fact.value
            ));
        }
    }
    let metas = classed(&tree, Tree::ROOT, "page-meta");
    let Some(raw) = re(r#"<p class="page-meta">(.*?)</p>"#, S).search(html) else {
        failures.push("no page-meta line".to_owned());
        return failures;
    };
    if metas.len() != 1 {
        failures.push(format!(
            "expected one page-meta line, found {}",
            metas.len()
        ));
    }
    shown_dates(&tree, metas[0], &mut failures);
    let source_checked = labelled_dates(&raw[1], "Source checked");
    if source_checked != fact.checked {
        failures.push(format!(
            "Source checked {source_checked:?} disagrees with the CSV's checked_at {:?}",
            fact.checked
        ));
    }
    failures.extend(scope_failures(&tree.text(metas[0]), fact));
    // A content change moves dateModified; only an editorial check moves Last reviewed.
    let reviewed = labelled_dates(&raw[1], "Last reviewed");
    let modified = structured("dateModified");
    if modified.is_empty() || modified.iter().any(|d| *d != modified[0]) {
        failures.push(format!("dateModified is {modified:?}"));
    }
    if reviewed.len() != 1 {
        failures.push(format!("Last reviewed is {reviewed:?}"));
    }
    for (label, dates) in [("Last reviewed", &reviewed), ("dateModified", &modified)] {
        for value in dates {
            if site_tools::py::Date::fromisoformat(value)
                .is_none_or(|date| date.isoformat() != *value)
            {
                failures.push(format!(
                    "{label} {value:?} is not a calendar date in YYYY-MM-DD form"
                ));
            }
        }
    }
    if labelled_dates(&raw[1], "Published") != structured("datePublished") {
        failures.push("Published differs from datePublished".to_owned());
    }

    let text = site_tools::seo_core::visible_text(html);
    let shown: Vec<String> = fact.checked.iter().map(|d| format_date(d)).collect();
    let notes = re(r"every row was rechecked on (\d{1,2} [A-Z][a-z]+ \d{4})", 0).findall(&text);
    if fact.scopes.is_empty() && notes.len() != 1 {
        failures.push(format!("expected one CSV note, found {notes:?}"));
    }
    for date in notes {
        if !shown.contains(&date) {
            failures.push(format!("CSV note says {date}, not {shown:?}"));
        }
    }
    for (_, sentence) in RATE_HISTORY.iter().filter(|(page, _)| *page == slug) {
        if !text.contains(sentence) {
            failures.push(format!("byline lacks: {sentence}"));
        }
    }
    if text.contains("Verified") || text.contains("verification date") {
        failures.push("page still says Verified".to_owned());
    }

    let href = format!("/rates/{slug}/");
    let tree = parse_structure(index);
    let entries: Vec<usize> = classed(&tree, Tree::ROOT, "rate-entry")
        .into_iter()
        .filter(|e| links(&tree, *e).contains(&Some(href.clone())))
        .collect();
    let [entry] = entries[..] else {
        failures.push(format!("expected one index entry, found {}", entries.len()));
        return failures;
    };
    let values: Vec<String> = classed(&tree, entry, "rate-entry__value")
        .into_iter()
        .map(|e| tree.text(e))
        .collect();
    if values != [fact.value.as_str()] {
        failures.push(format!("index value is {values:?}, not {}", fact.value));
    }
    failures.extend(scope_failures(&tree.text(entry), fact));
    let dates = shown_dates(&tree, entry, &mut failures);
    if dates != fact.checked {
        failures.push(format!(
            "index dates {dates:?} disagree with the CSV's checked_at {:?}",
            fact.checked
        ));
    }
    failures
}

#[test]
fn a_rate_page_states_the_period_in_force_and_rolls_over_on_its_first_day() {
    for (slug, day, year, value) in [
        ("individual-income-tax", "2026-07-01", "2026-27", "15%"),
        ("individual-income-tax", "2027-06-30", "2026-27", "15%"),
        ("individual-income-tax", "2027-07-01", "2027-28", "14%"),
        (
            "general-interest-charge",
            "2026-12-31",
            "October to December 2026",
            "11.51%",
        ),
        (
            "general-interest-charge",
            "2027-01-01",
            "January to March 2027",
            "11.93%",
        ),
        ("fbt-rate", "2026-04-01", "31 March 2027", "47%"),
    ] {
        let fact = rate_fact_on(slug, day);
        assert_eq!(
            (&*fact.year, &*fact.value),
            (year, value),
            "{slug} on {day}"
        );
    }
}

/// A page whose title states one row and whose text states another, and its index entry.
fn rate_fixture(slug: &str, title: &RateFact, body: &RateFact, index: &RateFact) -> [String; 2] {
    let times = |fact: &RateFact, label: &str| -> String {
        fact.checked
            .iter()
            .map(|d| format!(r#"{label}<time datetime="{d}">{}</time> "#, format_date(d)))
            .collect()
    };
    let (title, value) = (
        format!("What is the rate for {}? {}", title.year, title.value),
        &body.value,
    );
    let page = format!(
        r#"<title>{title}</title><meta name="description" content="{value} a year">
<script type="application/ld+json">{{"@type": "WebPage", "name": "{title}", "description": "{value} a year", "datePublished": "2026-01-01", "dateModified": "2026-01-01"}}</script>
<p class="short-answer">{value} a year</p><p class="rate-entry__value">{value}</p>
<p class="page-meta">Published <time datetime="2026-01-01">1 January 2026</time> Last reviewed <time datetime="2026-01-01">1 January 2026</time> {}</p>
<p>every row was rechecked on {}</p>"#,
        times(body, "Source checked "),
        format_date(&body.checked[0]),
    );
    let entry = format!(
        r#"<div class="rate-entry"><a href="/rates/{slug}/">Rate</a><p class="rate-entry__value">{}</p>{}</div>"#,
        index.value,
        times(index, ""),
    );
    [page, entry]
}

#[test]
fn a_rate_page_may_state_the_last_period_for_7_days_but_never_a_mix() {
    let slug = "general-interest-charge";
    let (older, old, new) = ("2026-07-01", "2026-10-01", "2027-01-01");
    for (today, title, body, index, passes) in [
        // The day before: only the period in force.
        ("2026-12-31", old, old, old, true),
        ("2026-12-31", new, new, new, false),
        // The first day: either row, whole.
        ("2027-01-01", old, old, old, true),
        ("2027-01-01", new, new, new, true),
        ("2027-01-01", new, old, old, false),
        ("2027-01-01", old, new, new, false),
        ("2027-01-01", old, old, new, false),
        ("2027-01-01", new, new, old, false),
        ("2027-01-01", older, older, older, false),
        // Day 7, then day 8.
        ("2027-01-07", old, old, old, true),
        ("2027-01-07", new, new, new, true),
        ("2027-01-08", old, old, old, false),
        ("2027-01-08", new, new, new, true),
    ] {
        let [title_fact, body_fact, index_fact] =
            [title, body, index].map(|day| rate_fact_on(slug, day));
        let [page, entry] = rate_fixture(slug, &title_fact, &body_fact, &index_fact);
        let day = site_tools::py::Date::fromisoformat(today).unwrap();
        let fact = stated_fact(slug, &page, &day);
        let failures = rate_page_failures(slug, &page, &entry, &fact);
        assert_eq!(
            failures.is_empty(),
            passes,
            "{title}, {body} and {index} on {today}: {failures:#?}"
        );
    }
}

/// A note may name an Act in italics; any other markup in it stays text.
#[test]
fn rate_page_notes_show_italics_and_no_tags() {
    let repository = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let layout = site_tools::read(&repository.join("_layouts/rate.html")).unwrap();
    assert!(layout.contains(
        r#"{{ page.lead_note | escape_once | replace: "&lt;em&gt;", "<em>" | replace: "&lt;/em&gt;", "</em>" }}"#
    ));
    if !rendered() {
        return;
    }
    for rel in RATE_PAGES {
        assert!(!read(rel).contains("&lt;em&gt;"), "{rel} shows a tag");
    }
}

#[test]
fn rate_pages_state_their_csv_year_value_and_dates() {
    if !rendered() {
        return;
    }
    let index = read("rates/index.html");
    let mut failures = Vec::new();
    if site_tools::seo_core::visible_text(&index).contains("Verified") {
        failures.push("rates index still says Verified".to_owned());
    }
    for rel in RATE_PAGES {
        let slug = rel.split('/').nth(1).unwrap();
        let fact = rate_fact(slug);
        let text = read(&rel.replace("index.html", "index.txt"));
        for failure in rate_page_failures(slug, &read(rel), &index, &fact)
            .into_iter()
            .chain(rate_text_failures(&text, &fact))
        {
            failures.push(format!("{slug}: {failure}"));
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

#[test]
fn rate_pages_keep_answers_sources_and_csv_in_extracted_markdown() {
    assert!(rendered(), "rate extraction requires a rendered site");
    // Keep the expected links independent of the rendered HTML.
    let pages: [(&str, &str, &[&str]); RATE_PAGES.len()] = [
        (
            "super-guarantee",
            "super-guarantee-rates.csv",
            &[
                "https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/super-guarantee",
                "https://www.legislation.gov.au/C2025A00057/asmade",
                "https://www.legislation.gov.au/C2004A04402/latest/text",
            ],
        ),
        (
            "div7a-benchmark-rate",
            "div7a-benchmark-rates.csv",
            &[
                "https://www.legislation.gov.au/C1936A00027/latest/text",
                "https://www.rba.gov.au/statistics/tables/",
                "https://www.ato.gov.au/tax-rates-and-codes/division-7a-benchmark-interest-rate",
            ],
        ),
        (
            "cents-per-kilometre",
            "cents-per-kilometre-rates.csv",
            &[
                "https://www.legislation.gov.au/F2026L00785/asmade",
                "https://www.legislation.gov.au/F2024L00697/asmade",
                "https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/income-and-deductions-for-business/deductions/deductions-for-motor-vehicle-expenses/cents-per-kilometre-method",
            ],
        ),
        (
            "maximum-contribution-base",
            "maximum-contribution-base.csv",
            &[
                "https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/super-guarantee",
                "https://www.legislation.gov.au/C2004A04402/latest/text",
            ],
        ),
        (
            "car-limit",
            "car-limit.csv",
            &[
                "https://www.ato.gov.au/businesses-and-organisations/small-business-newsroom/car-thresholds-from-1-july",
                "https://www.ato.gov.au/individuals-and-families/income-deductions-offsets-and-records/tradies-be-certain-about-what-you-can-claim",
                "https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/depreciation-and-capital-expenses-and-allowances/backing-business-investment-accelerated-depreciation",
                "https://www.legislation.gov.au/C2004A05138/latest/text",
                "https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/in-detail/your-industry/motor-vehicle-and-transport/gst-and-motor-vehicles/purchasing-a-motor-vehicle",
            ],
        ),
        (
            "fbt-rate",
            "fbt-rates.csv",
            &[
                "https://www.ato.gov.au/tax-rates-and-codes/fringe-benefits-tax-rates-and-thresholds",
                "https://www.ato.gov.au/tax-rates-and-codes/fringe-benefits-tax-historical-rates-and-thresholds",
                "https://www.legislation.gov.au/C2004A03281/latest/text",
            ],
        ),
        (
            "individual-income-tax",
            "individual-income-tax-rates.csv",
            &[
                "https://www.ato.gov.au/tax-rates-and-codes/tax-rates-australian-residents",
                "https://www.ato.gov.au/individuals-and-families/medicare-and-private-health-insurance/medicare-levy/medicare-levy-reduction/medicare-levy-reduction-for-low-income-earners",
                "https://www.legislation.gov.au/C2004A03351/latest/text",
            ],
        ),
        (
            "study-loan-repayment",
            "study-loan-repayment-thresholds.csv",
            &[
                "https://www.ato.gov.au/tax-rates-and-codes/study-and-training-loan-minimum-repayment-income-and-rates",
            ],
        ),
        (
            "payg-withholding",
            "schedule-1-coefficients.csv",
            &[
                "https://www.ato.gov.au/tax-rates-and-codes/payg-withholding-schedule-1-statement-of-formulas-for-calculating-amounts-to-be-withheld/coefficients-to-use-in-formulas-for-withholding-from-weekly-payments",
                "https://www.ato.gov.au/tax-rates-and-codes/payg-withholding-schedule-1-statement-of-formulas-for-calculating-amounts-to-be-withheld/about-this-schedule",
                "https://www.ato.gov.au/tax-rates-and-codes/payg-withholding-schedule-1-statement-of-formulas-for-calculating-amounts-to-be-withheld/using-a-formula",
                "https://www.ato.gov.au/tax-rates-and-codes/payg-withholding-schedule-1-statement-of-formulas-for-calculating-amounts-to-be-withheld/working-out-the-weekly-earnings",
                "https://www.ato.gov.au/tax-rates-and-codes/payg-withholding-schedule-1-statement-of-formulas-for-calculating-amounts-to-be-withheld/sample-data/withholding-amounts-sample-data",
            ],
        ),
        (
            "general-interest-charge",
            "general-interest-charge-rates.csv",
            &[
                "https://www.ato.gov.au/tax-rates-and-codes/general-interest-charge-rates",
                "https://www.legislation.gov.au/C1953A00001/latest/text",
                "https://www.ato.gov.au/individuals-and-families/paying-the-ato/help-with-paying/payment-plans",
            ],
        ),
        (
            "announced-not-yet-law",
            "announced-measures.csv",
            &[
                "https://www.ato.gov.au/about-ato/new-legislation/latest-news-on-tax-law-and-policy",
                "https://www.ato.gov.au/about-ato/new-legislation/guidance-on-tax-and-superannuation-measures",
                "https://web.archive.org/web/20261006045904/https://treasury.gov.au/consultation",
                "https://www.aph.gov.au/Parliamentary_Business/Bills_Legislation",
                "https://www.legislation.gov.au/",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/businesses/electric-car-discount-more-sustainable-fbt-treatment-of-electric-cars",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/international/implementation-of-a-global-minimum-tax-and-a-domestic-minimum-tax",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/businesses/strengthening-the-foreign-resident-cgt-regime",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/international/banning-foreign-purchases-of-established-dwellings",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/businesses/tax-reform-better-targeting-the-research-and-development-tax-incentive",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/businesses/tax-reform-expanding-venture-capital-incentives",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/businesses/tax-reform-introducing-a-minimum-tax-on-discretionary-trusts",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/businesses/tax-reform-loss-refundability-reforms-for-businesses-and-start-ups",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/businesses/dynamic-pay-as-you-go-instalments-making-tax-simpler-for-businesses",
                "https://www.legislation.gov.au/C2026A00086/latest/text",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/individuals/tax-reform-boosting-home-ownership-reforming-negative-gearing-and-capital-gains-tax",
                "https://www.legislation.gov.au/C2026A00049/latest/text",
                "https://www.legislation.gov.au/C2026A00112/latest/text",
                "https://www.legislation.gov.au/C2026A00113/latest/text",
                "https://www.legislation.gov.au/C2026A00116/latest/text",
                "https://www.ato.gov.au/about-ato/new-legislation/in-detail/businesses/tax-reform-tax-loss-carry-back",
            ],
        ),
        (
            "transfer-duty",
            "transfer-duty-rates.csv",
            &[
                "https://www.revenue.nsw.gov.au/taxes-duties-levies-royalties/transfer-duty/understanding-transfer-duty/calculate-transfer-duty",
                "https://www.sro.vic.gov.au/about-us/rates-and-statistics/current-rates/land-transfer-duty-non-principal-place-residence-current-rates",
                "https://qro.qld.gov.au/duties/transfer-duty/calculate/rates/",
                "https://www.wa.gov.au/organisation/department-of-treasury-and-finance/transfer-duty-assessment",
                "https://revenuesa.sa.gov.au/stamp-duty/rate-of-stamp-duty",
                "https://www.sro.tas.gov.au/property-transfer-duties/rates-of-duty",
                "https://www.legislation.act.gov.au/View/di/2026-155/current/html/2026-155.html",
                "https://legislation.nt.gov.au/en/Legislation/STAMP-DUTY-ACT-1978",
            ],
        ),
    ];
    // Model the boilerplate removal in #851, then use the site's converter to keep table row headers.
    let boilerplate = re(r"<(header|footer|nav|aside)([\s/>])", I);
    let mut failures = Vec::new();
    for rel in RATE_PAGES {
        let slug = rel.split('/').nth(1).unwrap();
        let (_, csv, citations) = pages
            .iter()
            .find(|(page, _, _)| *page == slug)
            .unwrap_or_else(|| panic!("{slug}: missing extraction expectations"));
        let fact = rate_fact(slug);
        let html = boilerplate.sub_with(&read(rel), |m| format!("<{} hidden{}", &m[1], &m[2]));
        let page_url = format!("https://duguid.com.au/rates/{slug}/");
        let markdown = site_tools::page_markdown::render(&html, &page_url)
            .unwrap_or_else(|error| panic!("{slug}: {error}"));
        let lead = markdown
            .lines()
            .skip_while(|line| !line.starts_with("# "))
            .skip(1)
            .find(|line| !line.trim().is_empty())
            .unwrap_or_default();
        if first_figure(lead).as_ref() != Some(&fact.value) {
            failures.push(format!("{slug}: extracted lead lacks {}", fact.value));
        }

        let expected_dates: Vec<_> = fact.checked.iter().map(|date| format_date(date)).collect();
        let dates = re(r"Source checked (\d{1,2} [A-Z][a-z]+ \d{4})", 0).findall(&markdown);
        if dates != expected_dates {
            failures.push(format!(
                "{slug}: extracted source dates {dates:?}, expected {expected_dates:?}"
            ));
        }

        failures.extend(
            scope_failures(&markdown, &fact)
                .into_iter()
                .map(|failure| format!("{slug}: extracted source {failure}")),
        );

        let mut links = re(r"\]\(([^)\s]+)\)", 0).findall(&markdown);
        links.extend(site_tools::seo_core::anchor_hrefs(&markdown));
        let download = format!("{page_url}{csv}");
        for expected in citations.iter().copied().chain([download.as_str()]) {
            if !links.iter().any(|link| link == expected) {
                failures.push(format!("{slug}: extracted link missing {expected}"));
            }
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

#[test]
fn rates_hub_modification_date_covers_content_changes() {
    assert!(rendered(), "rates hub dates require a rendered site");
    let page = read("rates/index.html");
    let mut failures = Vec::new();
    let blocks = site_tools::seo_core::json_ld_blocks(&page, "rates/index.html", &mut failures);
    assert!(failures.is_empty(), "{failures:?}");
    let dates: Vec<_> = blocks
        .iter()
        .flat_map(site_tools::seo_core::nodes)
        .filter(|node| {
            node.get("@type")
                .is_some_and(|value| text_of(value) == "WebPage")
        })
        .map(|node| text_of(get(node, "dateModified")))
        .collect();
    assert_eq!(dates.len(), 1, "rates hub modification dates: {dates:?}");
    // The editorial explanation changed on 7 November in Australia/Sydney.
    assert!(
        dates[0].as_str() >= "2026-11-07",
        "dateModified {} predates the rates hub content changes",
        dates[0]
    );
    let sitemap = read("sitemap.xml");
    let sitemap = roxmltree::Document::parse(&sitemap).unwrap();
    let entry = sitemap
        .descendants()
        .find(|node| {
            node.has_tag_name("loc") && node.text() == Some("https://duguid.com.au/rates/")
        })
        .unwrap()
        .parent()
        .unwrap();
    let lastmod = entry
        .children()
        .find(|node| node.has_tag_name("lastmod"))
        .and_then(|node| node.text())
        .unwrap();
    assert_eq!(
        lastmod, dates[0],
        "sitemap and rates hub modification dates"
    );
}

#[test]
fn rate_page_list_matches_the_pages_on_disk() {
    if !rendered() {
        return;
    }
    let mut listed = RATE_PAGES.map(str::to_owned).to_vec();
    listed.sort();
    assert_eq!(rate_page_glob(root()), listed);

    let site = copied_site();
    let extra = site.path().join("rates/a-new-table");
    std::fs::create_dir_all(&extra).unwrap();
    std::fs::write(extra.join("index.html"), "").unwrap();
    assert_ne!(rate_page_glob(site.path()), listed);
}

#[test]
fn rate_page_review_can_advance_without_a_content_change() {
    if !rendered() {
        return;
    }
    let slug = "super-guarantee";
    let page = read("rates/super-guarantee/index.html");
    let reviewed = re(r#"Last reviewed <time datetime="[^"]*">[^<]*</time>"#, 0).sub(
        r#"Last reviewed <time datetime="2026-11-07">7 November 2026</time>"#,
        &page,
    );
    assert_ne!(reviewed, page, "the fixture must advance its review date");
    let failures = rate_page_failures(slug, &reviewed, &read("rates/index.html"), &rate_fact(slug));
    assert!(failures.is_empty(), "{failures:#?}");
}

#[test]
fn rate_page_contract_catches_a_stale_title_or_date() {
    if !rendered() {
        return;
    }
    let slug = "super-guarantee";
    let (page, index) = (
        read("rates/super-guarantee/index.html"),
        read("rates/index.html"),
    );
    let fact = rate_fact(slug);
    let (year, value, iso) = (&fact.year, &fact.value, &fact.checked[0]);
    let shown = format_date(iso);
    let stamp = format!(r#"<time datetime="{iso}">{shown}</time>"#);
    let wrong = r#"<time datetime="2001-01-02">2 January 2001</time>"#;
    let cases = [
        (
            format!("{year}? {value}</title>"),
            format!("2001-02? {value}</title>"),
            format!("title lacks {year}"),
        ),
        (
            format!("{year}? {value}</title>"),
            format!("{year}? 1%</title>"),
            format!("title lacks {value}"),
        ),
        (
            format!("{year}? {value}</title>"),
            format!("{year}? 1{value}</title>"),
            format!("title lacks {value}"),
        ),
        (
            format!("for {year}? {value}</title>"),
            format!("before {year}? {value}</title>"),
            format!("title lacks {year}"),
        ),
        (
            format!(r#""name": "What is the super guarantee rate for {year}? {value}""#),
            r#""name": "Another name""#.to_owned(),
            "WebPage name".to_owned(),
        ),
        (
            format!("The general super guarantee rate is {value}."),
            "The general super guarantee rate is 1%.".to_owned(),
            "short answer does not lead".to_owned(),
        ),
        (
            format!("It has been {value} since"),
            "It has been 1% since".to_owned(),
            "description does not lead".to_owned(),
        ),
        (
            "every row was rechecked on".to_owned(),
            "all rows were rechecked on".to_owned(),
            "expected one CSV note".to_owned(),
        ),
        (
            "rechecked against the ATO on 14 September 2026.".to_owned(),
            "rechecked against the ATO on 2 January 2001.".to_owned(),
            "byline lacks".to_owned(),
        ),
        (
            format!(r#"rate-entry__value">{value}</p>"#),
            r#"rate-entry__value">1%</p>"#.to_owned(),
            "headline is".to_owned(),
        ),
        (
            format!("Source checked {stamp}"),
            format!("Source checked {wrong}"),
            "disagrees with the CSV".to_owned(),
        ),
        (
            format!("Source checked {stamp}"),
            format!(r#"Source checked <time datetime="{iso}">2 January 2001</time>"#),
            "is shown as 2 January 2001".to_owned(),
        ),
        (
            format!("every row was rechecked on {shown}"),
            "every row was rechecked on 2 January 2001".to_owned(),
            "CSV note says 2 January 2001".to_owned(),
        ),
    ];
    for (from, to, expected) in &cases {
        assert!(page.contains(from.as_str()), "{from}");
        let failures = rate_page_failures(slug, &page.replace(from, to), &index, &fact);
        assert!(
            failures.iter().any(|f| f.contains(expected.as_str())),
            "{expected}: {failures:#?}"
        );
    }

    let undated = re(r#""dateModified": "[^"]*",?"#, 0).sub("", &page);
    let failures = rate_page_failures(slug, &undated, &index, &fact);
    assert!(
        failures.iter().any(|f| f.contains("dateModified is []")),
        "{failures:#?}"
    );

    for invalid in ["", "2026-02-30", "not-a-date", "20261106"] {
        let malformed = re(r#""dateModified": "[^"]*""#, 0)
            .sub(&format!(r#""dateModified": "{invalid}""#), &page);
        let failures = rate_page_failures(slug, &malformed, &index, &fact);
        assert!(
            failures
                .iter()
                .any(|f| f.contains("dateModified") && f.contains("not a calendar date")),
            "{invalid:?}: {failures:#?}"
        );
    }

    let malformed = re(r#"Last reviewed <time datetime="[^"]*">[^<]*</time>"#, 0).sub(
        r#"Last reviewed <time datetime="2026-02-30">30 February 2026</time>"#,
        &page,
    );
    let failures = rate_page_failures(slug, &malformed, &index, &fact);
    assert!(
        failures
            .iter()
            .any(|f| f.contains("Last reviewed") && f.contains("not a calendar date")),
        "{failures:#?}"
    );

    let text = read("rates/super-guarantee/index.txt");
    assert!(rate_text_failures(&text, &fact).is_empty());
    for (from, to, expected) in [
        (format!("? {value}\n"), "? 1%\n".to_owned(), "title lacks"),
        (
            format!("\n{value}\n"),
            "\n1%\n".to_owned(),
            "headline is not",
        ),
        (
            format!("Source checked {shown}"),
            "Source checked 2 January 2001".to_owned(),
            "disagrees with the CSV",
        ),
    ] {
        assert!(text.contains(&from), "{from}");
        let failures = rate_text_failures(&text.replacen(&from, &to, 1), &fact);
        assert!(
            failures.iter().any(|f| f.contains(expected)),
            "{expected}: {failures:#?}"
        );
    }

    // A mislabelled group on the announced page and its index entry fails, in either file.
    let slug = "announced-not-yet-law";
    let (page, fact) = (
        read("rates/announced-not-yet-law/index.html"),
        rate_fact(slug),
    );
    assert!(rate_page_failures(slug, &page, &index, &fact).is_empty());
    let mislabel = |text: &str| text.replace("for pending measures", "for legislated measures");
    for failures in [
        rate_page_failures(slug, &mislabel(&page), &index, &fact),
        rate_page_failures(slug, &page, &mislabel(&index), &fact),
        rate_text_failures(
            &mislabel(&read("rates/announced-not-yet-law/index.txt")),
            &fact,
        ),
    ] {
        assert!(
            failures.iter().any(|f| f.contains("dates lack")),
            "{failures:#?}"
        );
    }

    let slug = "div7a-benchmark-rate";
    let (page, fact) = (
        read("rates/div7a-benchmark-rate/index.html"),
        rate_fact(slug),
    );
    let wrong_date = page.replace(
        "benchmark rate table</a> on 14 September 2026.",
        "benchmark rate table</a> on 2 January 2001.",
    );
    assert_ne!(wrong_date, page);
    let failures = rate_page_failures(slug, &wrong_date, &index, &fact);
    assert!(
        failures.iter().any(|f| f.contains("byline lacks")),
        "{failures:#?}"
    );
    let stale = page.replace(
        "benchmark rate table</a> on 14 September 2026.",
        "benchmark rate table</a> on 14 September 2026; the earlier rows retain their original review date.",
    );
    assert_ne!(stale, page);
    let failures = rate_page_failures(slug, &stale, &index, &fact);
    assert!(
        failures.iter().any(|f| f.contains("byline lacks")),
        "{failures:#?}"
    );

    // A new CSV row moves the facts: the unchanged page and index then fail.
    let slug = "super-guarantee";
    let page = read("rates/super-guarantee/index.html");
    let moved = RateFact {
        year: "2099-00".to_owned(),
        value: "99%".to_owned(),
        checked: vec!["2099-07-01".to_owned()],
        scopes: Vec::new(),
    };
    let failures = rate_page_failures(slug, &page, &index, &moved);
    for expected in [
        "title lacks 2099-00",
        "title lacks 99%",
        "headline is",
        "disagrees with the CSV",
        "index value is",
        "index dates",
    ] {
        assert!(
            failures.iter().any(|f| f.contains(expected)),
            "{expected}: {failures:#?}"
        );
    }
}

#[test]
fn money_formats_like_decimal() {
    assert_eq!(money("1234.5"), "$1,234.50");
    assert_eq!(money("-1234.565"), "-$1,234.56");
    assert_eq!(money("0.125"), "$0.12");
    assert_eq!(money("1000000"), "$1,000,000.00");
}

/// Whether the page's software issue paragraph has an anchor to `form` with link text.
fn issue_paragraph_links(html: &str, form: &str) -> bool {
    let (mut inside_p, mut in_paragraph, mut in_anchor) = (false, false, false);
    for positioned in htmlparser::parse(html, true) {
        match positioned.event {
            Event::StartTag(tag, _) if tag == "p" => inside_p = true,
            Event::Data(text)
                if inside_p && text.starts_with("Software issue using fictional data? ") =>
            {
                in_paragraph = true;
            }
            Event::Data(text) if in_anchor && !text.trim().is_empty() => return true,
            Event::StartTag(tag, attributes) if in_paragraph && tag == "a" => {
                in_anchor = attributes
                    .iter()
                    .any(|(name, value)| name == "href" && value.as_deref() == Some(form));
            }
            Event::EndTag(tag) if tag == "a" => in_anchor = false,
            Event::EndTag(tag) if tag == "p" => (inside_p, in_paragraph) = (false, false),
            _ => {}
        }
    }
    false
}

const CORRECTION_FORM: &str =
    "https://github.com/ryanduguid/ryanduguid.github.io/issues/new?template=content_correction.yml";

fn issue_line(body: &str) -> String {
    format!("<p>Software issue using fictional data? {body}</p>")
}

#[test]
fn a_form_address_in_an_inert_span_is_not_a_link() {
    let form = CORRECTION_FORM;
    assert!(issue_paragraph_links(
        &issue_line(&format!(r#"<a href="{form}">Report it</a>"#)),
        form
    ));
    assert!(!issue_paragraph_links(
        &issue_line(&format!("<span>{form}</span>")),
        form
    ));
}

#[test]
fn the_sentence_and_link_outside_a_paragraph_are_not_the_paragraph() {
    let form = CORRECTION_FORM;
    assert!(!issue_paragraph_links(
        &format!(
            r#"<div>Software issue using fictional data? <a href="{form}">Report it</a></div>"#
        ),
        form
    ));
}

#[test]
fn a_commented_out_anchor_is_not_a_link() {
    let form = CORRECTION_FORM;
    assert!(!issue_paragraph_links(
        &issue_line(&format!(r#"<!-- <a href="{form}">Report it</a> -->"#)),
        form
    ));
}

#[test]
fn an_empty_anchor_before_unlinked_text_is_not_a_link() {
    let form = CORRECTION_FORM;
    assert!(!issue_paragraph_links(
        &issue_line(&format!(r#"<a href="{form}"></a> Report it"#)),
        form
    ));
}

#[test]
fn a_reader_can_reach_the_correction_form_from_each_tool_and_the_contact_page() {
    let form = CORRECTION_FORM;
    assert!(read("contact/index.html").contains(&format!(
        r#"<a href="{form}">Report a wrong rate, date or rule</a>"#
    )));
    assert!(read("tools/limitations/index.html").contains(&format!(r#"<a href="{form}">"#)));
    assert!(read("contact/index.html").contains(
        "The form is public: leave out tax file numbers and other taxpayer identifiers, \
         client records, credentials and confidential attachments."
    ));
    for tool in [
        "ato-benchmarks",
        "australian-tax-ai-agents",
        "coal-lsl-levy",
        "company-tax-franking",
        "monthly-close-controls",
        "subcontractor-ledgers",
        "trust-distributions",
        "wip-schedule",
        "workpaper-review-gate",
        "xero-trial-balance",
    ] {
        assert!(
            issue_paragraph_links(&read(&format!("tools/{tool}/index.html")), form),
            "{tool}"
        );
    }
}

#[test]
fn the_method_section_states_the_hold_on_a_dead_ato_page() {
    let days = site_tools::ato_sources::DEAD_HOLD_DAYS;
    assert!(
        read("tools/limitations/index.html")
            .contains(&format!("a read at least {days} days later agrees"))
    );
}

#[test]
fn the_xero_install_note_states_the_starter_limits_and_the_paid_plans_page() {
    let html = read("tools/xero-trial-balance/index.html");
    assert!(html.contains("up to 5 connections, at 1,000 API calls a day per organisation"));
    assert!(html.contains(r#"<a href="/works-with/xero/">"#));
    assert!(!html.contains("a free Xero developer app"));
}

#[test]
fn calculator_pages_show_every_boundary_case_the_node_tests_run() {
    if !rendered() {
        return;
    }
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../_data/calculator_cases.json")).unwrap();
    // Liquid writes the apostrophe as a decimal reference in the rendered table.
    let escaped = |value: &serde_json::Value| {
        site_tools::html::escape(value.as_str().unwrap(), true).replace("&#x27;", "&#39;")
    };
    for (page, calculator) in cases.as_object().unwrap() {
        let html = read(&format!("tools/business-calculators/{page}/index.html"));
        let rows = calculator["rows"].as_array().unwrap();
        assert!(rows.len() >= 2, "{page}");
        if let Some(peer) = calculator["peer"].as_object() {
            let cell = |name: &str| escaped(&peer[name]);
            assert!(
                html.contains(&format!(
                    r#"for {}, the <a href="{}">{}</a> gave {}, and this calculator gave {}. {}."#,
                    cell("input"),
                    cell("url"),
                    cell("name"),
                    cell("peer_result"),
                    cell("output"),
                    cell("verdict")
                )),
                "{page}"
            );
        }
        for row in rows {
            // The layout keeps a minus with its dollar sign on one line.
            let cell =
                |name: &str| escaped(&row[name]).replace("-$", r#"<span class="nowrap">-$</span>"#);
            let shown = format!(
                r#"<tr><th scope="row">{}</th><td>{}</td><td>{}</td></tr>"#,
                escaped(&row["case"]),
                cell("input"),
                cell("output")
            );
            assert!(html.contains(&shown), "{page}: {shown}");
        }
    }
}

#[test]
fn evidence_results_name_published_releases_and_limits() {
    let tree = parse_structure(&read("evidence/index.html"));
    let section = tree
        .descendants(Tree::ROOT, Some("section"), true)
        .into_iter()
        .find(|s| tree.attr(*s, "aria-labelledby") == Some("results-you-can-check"))
        .unwrap();
    let text = tree.text(section);
    let record = json("scripts/release_record.json");
    let components = get(&record, "components");
    let published = |name: &str| text_of(get(get(get(components, name), "published"), "version"));
    let div7a_python = text_of(get(
        get(
            get(get(components, "aus-accounting-mcp"), "documented"),
            "pinned_engines",
        ),
        "div7a-loan-review",
    ));
    let div7a_rust = text_of(get(
        get(get(components, "aus-accounting-mcp"), "pinned_engines"),
        "div7a-loan-review",
    ));
    // The tool counts are dated readings of a package outside this repository: this holds their
    // wording and date, not the counts.
    for claim in [
        format!(
            "Aus Accounting MCP {}, the published release",
            published("aus-accounting-mcp")
        ),
        format!("Its repayment code and rate table are unchanged to the published {div7a_python}"),
        // Tree::text joins text nodes with a space, so the comma after </code> follows one.
        "listed 25 local tools on 13 November 2026, including get_reviewed_rate , validate_abn and validate_acn".to_owned(),
        format!(
            "payday-super-check {} gives a due date of 11 August 2026",
            published("payday-super-checker")
        ),
        "12,800 fictional cases with no repayments".to_owned(),
        "covers the repayment figure only".to_owned(),
        format!("not rerun on later releases or the Rust release, {div7a_rust}"),
    ] {
        assert!(text.contains(&claim), "{claim}");
    }
}

#[test]
fn answer_first_worked_examples_and_business_days_ato_caveat_are_present() {
    let example_pages = [
        "rates/car-limit/index.html",
        "rates/cents-per-kilometre/index.html",
        "rates/div7a-benchmark-rate/index.html",
        "rates/fbt-rate/index.html",
        "rates/general-interest-charge/index.html",
        "rates/individual-income-tax/index.html",
        "rates/maximum-contribution-base/index.html",
        "rates/payg-withholding/index.html",
        "rates/study-loan-repayment/index.html",
        "rates/super-guarantee/index.html",
        "rates/transfer-duty/index.html",
        "tools/bas-due-dates/index.html",
    ];
    for page in example_pages {
        let html = read(page);
        let text = site_tools::seo_core::visible_text(&html);
        for required in [
            "Worked example",
            "Period:",
            "Basis:",
            "Primary source:",
            "(checked ",
        ] {
            assert!(text.contains(required), "{page} missing `{required}`");
        }
    }

    let payday_text =
        site_tools::seo_core::visible_text(&read("tools/payday-super/business-days/index.html"));
    for required in ["Period:", "Basis:", "Primary source:", "(checked "] {
        assert!(
            payday_text.contains(required),
            "tools/payday-super/business-days/index.html missing `{required}`"
        );
    }

    assert!(rendered(), "worked examples require a rendered site");
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let aq_text = std::fs::read_to_string(repo.join("_data/accounting_questions.json")).unwrap();
    let aq = pyjson::loads(&aq_text).unwrap();
    let Json::Array(topics) = get(&aq, "topics") else {
        panic!("accounting_questions topics should be an array");
    };
    let Json::Array(questions) = get(&aq, "questions") else {
        panic!("accounting_questions questions should be an array");
    };
    assert_eq!(topics.len(), 10, "expected 10 accounting question topics");
    for topic in topics {
        let topic_id = text_of(get(topic, "id"));
        let mut found = false;
        for q in questions {
            if text_of(get(q, "topic")) != topic_id {
                continue;
            }
            let Json::Object(fields) = q else {
                continue;
            };
            let Some((_, example)) = fields.iter().find(|(k, _)| k == "example") else {
                continue;
            };
            let example_text = text_of(example);
            for required in ["Result:", "Period:", "Basis:", "Primary source:"] {
                assert!(
                    example_text.contains(required),
                    "topic `{topic_id}` example missing `{required}`"
                );
            }
            assert!(
                example_text.contains("(checked ") || example_text.contains("(reviewed "),
                "topic `{topic_id}` example missing `(checked ` or `(reviewed `"
            );
            found = true;
        }
        assert!(found, "topic `{topic_id}` missing worked example");
    }

    let bd_include =
        std::fs::read_to_string(repo.join("_includes/calculators/business-days.html")).unwrap();
    let bd_rendered = read("tools/business-calculators/business-days/index.html");
    for source in [&bd_include, &bd_rendered] {
        for required in [
            "28 September 2026",
            "3 November 2026",
            "24 December 2026",
            "31 December 2026",
            "/tools/bas-due-dates/#holiday-table",
            "29 September as the next business day",
            "internally inconsistent",
        ] {
            assert!(
                source.contains(required),
                "business-days source or render missing `{required}`"
            );
        }
    }
    let bas_html = read("tools/bas-due-dates/index.html");
    assert!(
        bas_html.contains("29 September 2026 as the next business day")
            && bas_html.contains("internally inconsistent"),
        "tools/bas-due-dates/index.html missing 29 September inconsistency explanation"
    );
}
