//! `site-tools check_ato_sources` end to end, with the browser batch, the PDF reader and
//! the redirect request given in process, and the question rules the sweep leans on.
use serde_json::json;
use site_tools::ato_sources::{
    LEFT_OVER, MAX_URLS, Page, RateRechecks, WATCHED, answers_to_recheck, baseline_file,
    question_source_urls, rates_to_recheck, sweep_with,
};
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;

const PAGE: &str = "https://www.ato.gov.au/tax-rates-and-codes/general-interest-charge-rates";
const MOVED_TO: &str = "https://www.ato.gov.au/tax-rates-and-codes/gic-rates";
const TEXT: &str = "General interest charge rates\nThe rate for the December quarter is 11.17%.\nThe rate for the September quarter is 11.36%.";

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

/// A site under `root` whose one page cites `PAGE`.
fn site(root: &Path) -> std::path::PathBuf {
    let site = root.join("site");
    write(
        &site.join("rates/index.html"),
        &format!(r#"<a href="{PAGE}">Source</a>"#),
    );
    site
}

fn args(root: &Path, out: &Path) -> Vec<String> {
    [
        "--baseline".into(),
        root.join("baseline").display().to_string(),
        "--out".into(),
        out.display().to_string(),
        root.join("site").display().to_string(),
    ]
    .into()
}

/// Serves every requested URL as a 200 page; `final_url` and `text` override by URL.
fn pages(
    overrides: &HashMap<&str, (&str, &str)>,
) -> impl FnMut(&[String], &[&str]) -> Result<HashMap<String, Page>, String> {
    move |urls, _| {
        Ok(urls
            .iter()
            .map(|url| {
                let (final_url, text) = overrides
                    .get(url.as_str())
                    .copied()
                    .unwrap_or((url.as_str(), TEXT));
                let page = Page {
                    status: Some(200.0),
                    final_url: Some(final_url.into()),
                    text: Some(text.into()),
                    ..Page::default()
                };
                (url.clone(), page)
            })
            .collect())
    }
}

fn report(out: &Path) -> String {
    let mut files = std::fs::read_dir(out).unwrap();
    let file = files.next().unwrap().unwrap().path();
    assert!(files.next().is_none(), "one report");
    std::fs::read_to_string(file).unwrap()
}

#[test]
fn a_page_that_moved_for_good_is_reported_as_a_move_and_exits_2_without_an_issue_file() {
    let root = tempfile::tempdir().unwrap();
    site(root.path());
    let out = root.path().join("out");
    let moved = HashMap::from([(PAGE, (MOVED_TO, TEXT))]);
    let mut asked = Vec::new();
    let code = sweep_with(
        &args(root.path(), &out),
        &mut pages(&moved),
        &mut |url| panic!("no PDF is cited: {url}"),
        &mut |url| {
            asked.push(url.to_owned());
            Ok(if url == PAGE {
                (301, Some("/tax-rates-and-codes/gic-rates".into()))
            } else {
                (200, None)
            })
        },
    )
    .unwrap();
    assert_eq!(code, 2);
    assert_eq!(asked, [PAGE, MOVED_TO]);
    let report = report(&out);
    assert!(
        report.contains(PAGE) && report.contains(MOVED_TO),
        "{report}"
    );
    let mut left: Vec<String> = std::fs::read_dir(root.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    left.sort();
    assert_eq!(
        left,
        ["baseline", "out", "site"],
        "no issue file without --issue"
    );
}

#[test]
fn an_answer_without_an_id_is_still_listed_for_recheck() {
    let root = tempfile::tempdir().unwrap();
    let site = site(root.path());
    let stale = "https://www.ato.gov.au/stale-page";
    let questions = json!({
        "facts_checked": "2026-09-27",
        "sources": {"stale": {"url": stale}},
        "questions": [{"id": null, "source": "stale", "fact": "A checked fact."}],
    });
    write(
        &site.join("_data/accounting_questions.json"),
        &questions.to_string(),
    );
    let dated = format!("{TEXT}\nLast updated 3 November 2026");
    let out = root.path().join("out");
    let code = sweep_with(
        &args(root.path(), &out),
        &mut pages(&HashMap::from([(stale, (stale, dated.as_str()))])),
        &mut |url| panic!("no PDF is cited: {url}"),
        &mut |url| panic!("nothing moved: {url}"),
    )
    .unwrap();
    assert_eq!(code, 2);
    let report = report(&out);
    assert!(
        report.contains("Updated 2026-11-03, after the answers to questions  were checked"),
        "{report}"
    );
}

/// A page one sweep leaves over is read by the next, though a full run of pages cited
/// since then sorts ahead of it.
#[test]
fn a_page_left_over_from_one_sweep_is_read_by_the_next() {
    let root = tempfile::tempdir().unwrap();
    let out = root.path().join("out");
    let cite = |file: &str, name: &str, count: usize| {
        let links: String = (0..count)
            .map(|i| format!("https://www.ato.gov.au/{name}/page-{i}\n"))
            .collect();
        write(&root.path().join("site").join(file), &links);
    };
    let sweep = || {
        sweep_with(
            &args(root.path(), &out),
            &mut pages(&HashMap::new()),
            &mut |url| panic!("no PDF is cited: {url}"),
            &mut |url| panic!("nothing moved: {url}"),
        )
    };
    let baseline = root.path().join("baseline");
    let listed = || std::fs::read_to_string(baseline.join(LEFT_OVER)).unwrap();

    cite("first.md", "z-first", MAX_URLS - WATCHED.len() + 1);
    assert_eq!(sweep(), Ok(0));
    let left_over = listed();
    assert!(left_over.starts_with("https://www.ato.gov.au/z-first/"));
    assert_eq!(left_over.lines().count(), 1);
    assert!(!baseline.join(baseline_file(&left_over)).exists());

    cite("since.md", "a-since", MAX_URLS);
    assert_eq!(sweep(), Ok(0));
    assert!(baseline.join(baseline_file(&left_over)).exists());
    assert_eq!(listed().lines().count(), MAX_URLS + 1);
}

#[test]
fn a_report_that_cannot_be_saved_stops_the_sweep() {
    let root = tempfile::tempdir().unwrap();
    site(root.path());
    let out = root.path().join("out");
    write(&out, "a file where the report folder goes");
    let result = sweep_with(
        &args(root.path(), &out),
        &mut pages(&HashMap::new()),
        &mut |url| panic!("no PDF is cited: {url}"),
        &mut |url| panic!("nothing moved: {url}"),
    );
    let error = result.unwrap_err();
    assert!(error.contains("out"), "{error}");
    assert_eq!(
        std::fs::read_to_string(&out).unwrap(),
        "a file where the report folder goes"
    );
}

#[test]
fn list_without_a_folder_lists_the_site_root() {
    let root = tempfile::tempdir().unwrap();
    let site = site(root.path());
    let run = Command::new(env!("CARGO_BIN_EXE_site-tools"))
        .args(["check_ato_sources", "--list"])
        .env("SITE_ROOT", &site)
        .output()
        .unwrap();
    assert_eq!(run.status.code(), Some(0));
    let stdout = String::from_utf8_lossy(&run.stdout).replace('\\', "/");
    assert!(
        stdout.contains(&format!("{PAGE}\n  site/rates/index.html")),
        "{stdout}"
    );
    assert!(
        stdout.ends_with("of them watched outside the ATO\n"),
        "{stdout}"
    );
}

#[test]
fn fact_sources_that_are_not_a_list_are_refused() {
    let question = json!({"id": 1, "source": "a", "fact_sources": "a"});
    assert_eq!(
        question_source_urls(&json!({}), &question),
        Err("question.fact_sources is not iterable".into())
    );
}

#[test]
fn two_answers_on_one_stale_page_are_listed_together_once_each() {
    let stale = "https://www.ato.gov.au/stale-page";
    let data = json!({
        "facts_checked": "2026-09-27",
        "sources": {"stale": {"url": stale}},
        "questions": [
            {"id": 1, "source": "stale", "fact": "One."},
            {"id": 2, "source": "stale", "fact": "Two.", "fact_sources": ["stale"]},
        ],
    });
    let texts = HashMap::from([(stale.to_owned(), "Last updated 3 November 2026".to_owned())]);
    assert_eq!(
        answers_to_recheck(&data, &texts).unwrap(),
        [(
            stale.to_owned(),
            "2026-11-03".to_owned(),
            vec![json!(1), json!(2)]
        )]
    );
}

/// The newest `checked_at` of a table's rows citing a page stands for the table; a page
/// dated after it lists every such table once, and a page dated on or before it, or not
/// read, lists none. A cited fragment is dropped, 'Published' dates a page with no 'Last
/// updated', and a read page with neither is listed as undated.
#[test]
fn a_rate_table_checked_before_its_page_was_updated_is_listed_for_recheck() {
    let root = tempfile::tempdir().unwrap();
    let stale = "https://www.ato.gov.au/stale-page";
    let fresh = "https://www.ato.gov.au/fresh-page";
    let unread = "https://www.ato.gov.au/unread-page";
    let published = "https://www.ato.gov.au/published-page";
    let undated = "https://www.ato.gov.au/undated-page";
    let csv = |rows: &str| format!("income_year,value,source_url,checked_at\n{rows}");
    write(
        &root.path().join("rates/car-limit/car-limit.csv"),
        &csv(&format!(
            "2026-27,1,{stale},2026-11-10\n2025-26,2,{stale},2026-11-01\n2026-27,3,{fresh},2026-11-03\n2026-27,4,{unread},2026-11-01\n"
        )),
    );
    write(
        &root.path().join("rates/fbt-rate/fbt-rates.csv"),
        &csv(&format!("2027,47,{stale},2026-11-14\n")),
    );
    write(
        &root
            .path()
            .join("rates/super-guarantee/super-guarantee-rates.csv"),
        &csv(&format!(
            "2026-27,12,{stale},2026-11-15\n2026-27,8,{undated},2026-11-01\n"
        )),
    );
    write(
        &root.path().join("rates/gic/gic-rates.csv"),
        &csv(&format!(
            "2026-27,11,{stale}#rates,2026-11-02\n2026-27,9,{published},2026-11-01\n2026-27,8,{undated},2026-11-01\n"
        )),
    );
    write(
        &root.path().join("rates/no-source/no-source.csv"),
        "income_year,value\n2026-27,1\n",
    );
    let texts = HashMap::from([
        (stale.to_owned(), "Last updated 15 November 2026".to_owned()),
        (fresh.to_owned(), "Last updated 3 November 2026".to_owned()),
        (
            published.to_owned(),
            "Published 17 June 2026\nLast updated 4 November 2026".to_owned(),
        ),
        (undated.to_owned(), "No date here".to_owned()),
    ]);
    let found = rates_to_recheck(root.path(), &texts).unwrap();
    assert_eq!(
        found,
        RateRechecks {
            stale: vec![
                (
                    stale.to_owned(),
                    "2026-11-15".to_owned(),
                    vec![
                        "rates/car-limit/car-limit.csv".to_owned(),
                        "rates/fbt-rate/fbt-rates.csv".to_owned(),
                        "rates/gic/gic-rates.csv".to_owned(),
                    ]
                ),
                (
                    published.to_owned(),
                    "2026-11-04".to_owned(),
                    vec!["rates/gic/gic-rates.csv".to_owned()]
                ),
            ],
            undated: vec![(
                undated.to_owned(),
                vec![
                    "rates/gic/gic-rates.csv".to_owned(),
                    "rates/super-guarantee/super-guarantee-rates.csv".to_owned(),
                ]
            )],
            vanished: vec![],
        }
    );
    // 'Published' dates a page only when it has no 'Last updated'.
    let texts = HashMap::from([(published.to_owned(), "Published 2 November 2026".to_owned())]);
    assert_eq!(
        rates_to_recheck(root.path(), &texts).unwrap().stale,
        [(
            published.to_owned(),
            "2026-11-02".to_owned(),
            vec!["rates/gic/gic-rates.csv".to_owned()]
        )]
    );
    assert_eq!(
        rates_to_recheck(&root.path().join("none"), &texts),
        Ok(RateRechecks::default())
    );
    write(
        &root.path().join("rates/fbt-rate/fbt-rates.csv"),
        &csv(&format!("2027,47,{stale},14/11/2026\n")),
    );
    assert_eq!(
        rates_to_recheck(root.path(), &texts),
        Err(
            "rates/fbt-rate/fbt-rates.csv: checked_at \"14/11/2026\" is not a YYYY-MM-DD date"
                .into()
        )
    );
}

#[test]
fn a_stale_rate_table_fails_the_sweep_and_names_its_csv() {
    let root = tempfile::tempdir().unwrap();
    let site = site(root.path());
    write(
        &site.join("rates/general-interest-charge/general-interest-charge-rates.csv"),
        &format!(
            "quarter_start,annual_rate_percent,source_url,checked_at\n2026-10-01,11.17,{PAGE},2026-11-01\n"
        ),
    );
    let dated = format!("{TEXT}\nLast updated 3 November 2026");
    let out = root.path().join("out");
    let code = sweep_with(
        &args(root.path(), &out),
        &mut pages(&HashMap::from([(PAGE, (PAGE, dated.as_str()))])),
        &mut |url| panic!("no PDF is cited: {url}"),
        &mut |url| panic!("nothing moved: {url}"),
    )
    .unwrap();
    assert_eq!(code, 2);
    let report = report(&out);
    assert!(
        report.contains("Updated 2026-11-03, after the rate rows citing it in `site/rates/general-interest-charge/general-interest-charge-rates.csv` were checked"),
        "{report}"
    );
}

/// A rate row's `source_quote` must still appear in the text read from its page, with any
/// run of whitespace, no-break spaces included, matching any other; a row without a
/// quote, or whose page was not read, is not compared.
#[test]
fn a_rate_row_whose_quote_left_its_page_is_listed() {
    let root = tempfile::tempdir().unwrap();
    let kept = "https://www.ato.gov.au/kept-page";
    let changed = "https://www.ato.gov.au/changed-page";
    let unread = "https://www.ato.gov.au/unread-page";
    write(
        &root.path().join("rates/fbt-rate/fbt-rates.csv"),
        &format!(
            "fbt_year_ending,fbt_rate_percent,source_url,checked_at,source_quote\n\
             2027-03-31,47,{kept}#rates,2026-11-13,A rate of 47% applies across the years.\n\
             2026-03-31,47,{changed},2026-11-13,A rate of 47% applies.\n\
             2025-03-31,47,{changed},2026-11-13,\n\
             2024-03-31,47,{changed},2026-11-13,The rate is 47%.\n\
             2023-03-31,47,{unread},2026-11-13,A rate of 47% applies.\n"
        ),
    );
    let texts = HashMap::from([
        (
            kept.to_owned(),
            "Current rate\nA rate of 47%\u{a0}applies across\nthe years.".to_owned(),
        ),
        (changed.to_owned(), "A rate of 48% applies.".to_owned()),
    ]);
    assert_eq!(
        rates_to_recheck(root.path(), &texts).unwrap().vanished,
        [(
            changed.to_owned(),
            vec![
                "rates/fbt-rate/fbt-rates.csv row 2".to_owned(),
                "rates/fbt-rate/fbt-rates.csv row 4".to_owned(),
            ]
        )]
    );
}

#[test]
fn a_vanished_quote_fails_the_sweep_and_names_its_row() {
    let root = tempfile::tempdir().unwrap();
    let site = site(root.path());
    write(
        &site.join("rates/general-interest-charge/general-interest-charge-rates.csv"),
        &format!(
            "quarter_start,annual_rate_percent,source_url,checked_at,source_quote\n2026-10-01,11.17,{PAGE},2026-11-01,The rate is 11.17%.\n"
        ),
    );
    let out = root.path().join("out");
    let code = sweep_with(
        &args(root.path(), &out),
        &mut pages(&HashMap::new()),
        &mut |url| panic!("no PDF is cited: {url}"),
        &mut |url| panic!("nothing moved: {url}"),
    )
    .unwrap();
    assert_eq!(code, 2);
    let report = report(&out);
    assert!(
        report.contains("No longer holds the `source_quote` of `site/rates/general-interest-charge/general-interest-charge-rates.csv row 1`"),
        "{report}"
    );
}

/// A cited page with no date fails nothing but is named as undated in the report.
#[test]
fn an_undated_page_cited_by_a_rate_table_is_noted_and_passes() {
    let root = tempfile::tempdir().unwrap();
    let site = site(root.path());
    write(
        &site.join("rates/general-interest-charge/general-interest-charge-rates.csv"),
        &format!(
            "quarter_start,annual_rate_percent,source_url,checked_at\n2026-10-01,11.17,{PAGE},2026-11-01\n"
        ),
    );
    let out = root.path().join("out");
    let code = sweep_with(
        &args(root.path(), &out),
        &mut pages(&HashMap::new()),
        &mut |url| panic!("no PDF is cited: {url}"),
        &mut |url| panic!("nothing moved: {url}"),
    )
    .unwrap();
    assert_eq!(code, 0);
    let report = report(&out);
    assert!(
        report.contains(&format!("{PAGE} is undated: it shows no 'Last updated' or 'Published' date, so only the text comparison watches it for the rate rows citing it in `site/rates/general-interest-charge/general-interest-charge-rates.csv`")),
        "{report}"
    );
}

#[cfg(unix)]
mod batch {
    use site_tools::ato_sources::run_batch_within;
    use std::time::Duration;

    /// `sh -c script` gets `batch LIST --out-dir OUT ...` as `$0 $1 $2 $3`.
    fn run(script: &str, timeout: Duration) -> Result<Vec<(String, Option<String>)>, String> {
        let urls = ["https://www.ato.gov.au/a".to_owned()];
        let pages = run_batch_within(&["/bin/sh", "-c", script], &urls, &[], timeout)?;
        Ok(pages.into_iter().map(|(u, p)| (u, p.error)).collect())
    }

    #[test]
    fn an_index_that_is_not_a_list_is_refused() {
        let script = r#"mkdir -p "$3"; printf '{}' > "$3/index.json""#;
        assert_eq!(
            run(script, Duration::from_secs(60)),
            Err("index.json is not a list".into())
        );
    }

    #[test]
    fn a_page_the_browser_failed_keeps_its_error() {
        let script = r#"mkdir -p "$3"; printf '[{"url": "https://www.ato.gov.au/a", "error": "net::ERR_TIMED_OUT"}]' > "$3/index.json""#;
        assert_eq!(
            run(script, Duration::from_secs(60)),
            Ok(vec![(
                "https://www.ato.gov.au/a".into(),
                Some("net::ERR_TIMED_OUT".into())
            )])
        );
    }

    #[test]
    fn a_batch_past_its_time_limit_is_stopped_and_reported() {
        assert_eq!(
            run("sleep 30", Duration::from_millis(200)),
            Err(
                "nodriver batch wrote no index (spawnSync /bin/sh ETIMEDOUT); see its output above"
                    .into()
            )
        );
    }
}
