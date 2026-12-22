// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

/// A rate table with one row, as `rates/car-limit/car-limit.csv` in a private copy.
fn table_failures(header: &str, row: &str) -> Vec<String> {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join("car-limit")).unwrap();
    std::fs::write(
        rates.path().join("car-limit/car-limit.csv"),
        format!("{header}\n{row}\n"),
    )
    .unwrap();
    let today = Date::fromisoformat("2026-11-03").unwrap();
    check_tables(rates.path(), today).unwrap()
}

#[test]
fn committed_rate_tables_name_a_source_and_check_date() {
    let rates = Path::new(env!("CARGO_MANIFEST_DIR")).join("../rates");
    assert_eq!(check_tables(&rates, today()).unwrap(), Vec::<String>::new());
}

#[test]
fn a_rate_row_without_a_source_or_check_date_is_refused() {
    let header = "income_year,car_limit,source_url,checked_at";
    let source = "https://www.ato.gov.au/businesses-and-organisations/small-business-newsroom/car-thresholds-from-1-july";
    assert_eq!(
        table_failures(header, &format!("2026-27,69883,{source},2026-11-03")),
        Vec::<String>::new()
    );
    for (row, expected) in [
        (
            "2026-27,69883,,2026-11-03".to_owned(),
            "car-limit/car-limit.csv row 1 source_url: '' must be an https URL",
        ),
        (
            format!("2026-27,69883,{source},"),
            "row 1 checked_at: '' is not a YYYY-MM-DD date",
        ),
        (
            "2026-27,69883".to_owned(),
            "source_url: None must be an https URL",
        ),
        (
            "2026-27,69883".to_owned(),
            "checked_at: None is not a YYYY-MM-DD date",
        ),
        (
            "2026-27,69883,https://duguid.com.au/rates/car-limit/,2026-11-03".to_owned(),
            "duguid.com.au is not a primary source host",
        ),
        (
            format!("2026-27,69883,{source},2026-02-30"),
            "'2026-02-30' is not a real calendar date",
        ),
        (
            format!("2026-27,69883,{source},2026-11-04"),
            "checked_at: '2026-11-04' is in the future",
        ),
    ] {
        let failures = table_failures(header, &row);
        assert!(any(&failures, expected), "{row}: {failures:?}");
    }
    // A table without the columns fails on every row.
    let failures = table_failures("income_year,car_limit", "2026-27,69883");
    assert!(any(&failures, "source_url: None must be"), "{failures:?}");
    assert!(any(&failures, "checked_at: None is not"), "{failures:?}");
}

/// One `table` row with a source quote, its digest and its read date.
fn quote_failures(table: &str, figure: &str, quote: &str, digest: &str, read: &str) -> Vec<String> {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join(table)).unwrap();
    std::fs::write(
        rates.path().join(format!("{table}/{table}.csv")),
        format!(
            "fbt_year_ending,fbt_rate_percent,source_url,checked_at,source_quote,source_quote_sha256,source_quote_read_at\n\
             2027-03-31,{figure},https://www.ato.gov.au/x,2026-11-03,\"{quote}\",{digest},{read}\n"
        ),
    )
    .unwrap();
    check_tables(rates.path(), Date::fromisoformat("2026-11-03").unwrap()).unwrap()
}

#[test]
fn a_source_quote_must_match_its_digest_and_state_the_figure() {
    let quote = "A rate of 47% applies, and 1,200,000% is not it.";
    let digest = site_tools::sha256(quote);
    assert_eq!(
        quote_failures("fbt-rate", "47", quote, &digest, "2026-11-03"),
        Vec::<String>::new()
    );
    assert_eq!(
        quote_failures("fbt-rate", "1200000", quote, &digest, "2026-11-03"),
        Vec::<String>::new()
    );
    let altered = format!("{}0", &digest[..63]);
    for (table, figure, quote, digest, read, expected) in [
        (
            "fbt-rate",
            "47",
            quote,
            altered.as_str(),
            "2026-11-03",
            "fbt-rate/fbt-rate.csv row 1 source_quote_sha256: ",
        ),
        (
            "fbt-rate",
            "4.7",
            quote,
            &digest,
            "2026-11-03",
            "source_quote: does not state the fbt_rate_percent figure \"4.7\"",
        ),
        (
            "fbt-rate",
            "",
            quote,
            &digest,
            "2026-11-03",
            "source_quote: does not state the fbt_rate_percent figure \"\"",
        ),
        (
            "fbt-rate",
            "47",
            "",
            &digest,
            "2026-11-03",
            "is not the SHA-256 of source_quote",
        ),
        (
            "unknown-table",
            "47",
            quote,
            &digest,
            "2026-11-03",
            "no figure column is named for quotes in unknown-table",
        ),
        (
            "fbt-rate",
            "47",
            quote,
            &digest,
            "",
            "row 1 source_quote_read_at: '' is not a YYYY-MM-DD date",
        ),
        (
            "fbt-rate",
            "47",
            quote,
            &digest,
            "2026-11-04",
            "source_quote_read_at: '2026-11-04' is in the future",
        ),
    ] {
        let failures = quote_failures(table, figure, quote, digest, read);
        assert!(any(&failures, expected), "{expected}: {failures:?}");
    }
    // A figure inside a longer number is not stated.
    let quote = "A rate of 470% applies.";
    let failures = quote_failures(
        "fbt-rate",
        "47",
        quote,
        &site_tools::sha256(quote),
        "2026-11-03",
    );
    assert!(any(&failures, "does not state"), "{failures:?}");
}

#[test]
fn a_percent_figure_is_stated_only_by_a_number_followed_by_a_percent_sign() {
    let quote = "A fringe benefits tax (FBT) rate of 47% applies across the 31 March 2023 to 31 March 2027 FBT years.";
    let digest = site_tools::sha256(quote);
    assert_eq!(
        quote_failures("fbt-rate", "47", quote, &digest, "2026-11-03"),
        Vec::<String>::new()
    );
    for figure in ["31", "2027"] {
        let failures = quote_failures("fbt-rate", figure, quote, &digest, "2026-11-03");
        assert!(any(&failures, "does not state"), "{figure}: {failures:?}");
    }
    for quote in ["A rate of 47.5% applies.", "A rate of 147% applies."] {
        let failures = quote_failures(
            "fbt-rate",
            "47",
            quote,
            &site_tools::sha256(quote),
            "2026-11-03",
        );
        assert!(any(&failures, "does not state"), "{quote}: {failures:?}");
    }
}

/// A table whose source prints its percentages under a '(%)' heading states them without
/// a `%` sign, so there the bare number counts; a wrong digest or a figure missing from the
/// quote still fails.
#[test]
fn a_figure_from_a_percent_column_heading_is_stated_without_a_percent_sign() {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join("super-guarantee")).unwrap();
    let row = |figure: &str, quote: &str, digest: &str| {
        std::fs::write(
            rates.path().join("super-guarantee/super-guarantee-rates.csv"),
            format!(
                "period_start,general_sg_rate_percent,source_url,checked_at,source_quote,source_quote_sha256,source_quote_read_at\n\
                 2024-07-01,{figure},https://www.ato.gov.au/x,2026-11-03,{quote},{digest},2026-11-03\n"
            ),
        )
        .unwrap();
        check_tables(rates.path(), Date::fromisoformat("2026-11-03").unwrap()).unwrap()
    };
    let quote = "1 July 2024 – 30 June 2025 11.50";
    let digest = site_tools::sha256(quote);
    assert_eq!(row("11.50", quote, &digest), Vec::<String>::new());
    let failures = row("11.5", quote, &digest);
    assert!(
        any(
            &failures,
            "does not state the general_sg_rate_percent figure \"11.5\""
        ),
        "{failures:?}"
    );
    let failures = row(
        "11.50",
        quote,
        &site_tools::sha256("1 July 2024 – 30 June 2025 11.5"),
    );
    assert!(
        any(&failures, "is not the SHA-256 of source_quote"),
        "{failures:?}"
    );
}

/// One `table` row with `columns` set to `figures`, quoting `quote` with its digest.
fn quoted_row_failures(table: &str, columns: &str, figures: &str, quote: &str) -> Vec<String> {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join(table)).unwrap();
    std::fs::write(
        rates.path().join(format!("{table}/{table}.csv")),
        format!(
            "{columns},source_url,checked_at,source_quote,source_quote_sha256,source_quote_read_at\n\
             {figures},https://www.ato.gov.au/x,2026-11-03,{quote},{},2026-11-03\n",
            site_tools::sha256(quote)
        ),
    )
    .unwrap();
    check_tables(rates.path(), Date::fromisoformat("2026-11-03").unwrap()).unwrap()
}

/// The ATO writes the general interest charge's annual rate with `%`, so a bare 11.93 does
/// not state it.
#[test]
fn a_general_interest_charge_annual_rate_is_stated_only_with_a_percent_sign() {
    let gic = |quote| {
        quoted_row_failures(
            "general-interest-charge",
            "annual_rate_percent,daily_rate_percent",
            "11.93,0.03268493",
            quote,
        )
    };
    assert_eq!(
        gic("January – March 2027 11.93% 0.03268493%"),
        Vec::<String>::new()
    );
    let failures = gic("January – March 2027 11.93 0.03268493%");
    assert_eq!(
        failures,
        [
            "general-interest-charge/general-interest-charge.csv row 1 source_quote: does not state the annual_rate_percent figure \"11.93\""
        ],
    );
}

/// A table that names several columns needs every one of their figures in the quote.
#[test]
fn a_quote_must_state_the_figure_of_every_named_column() {
    let payg = |quote| {
        quoted_row_failures(
            "payg-withholding",
            "weekly_earnings_less_than,coefficient_a,coefficient_b",
            "371,0.2084,11.0185",
            quote,
        )
    };
    assert_eq!(payg("Less than $371 0.2084 11.0185"), Vec::<String>::new());
    assert_eq!(
        payg("Less than $371 0.2084"),
        [
            "payg-withholding/payg-withholding.csv row 1 source_quote: does not state the coefficient_b figure \"11.0185\""
        ],
    );
    let gic = |quote| {
        quoted_row_failures(
            "general-interest-charge",
            "annual_rate_percent,daily_rate_percent",
            "8.76,0.02400000",
            quote,
        )
    };
    // The daily rate is compared by value, as the ATO drops its trailing zeros, but it
    // still needs its `%` sign.
    for quote in [
        "January – March 2017 8.76% 0.024%",
        "January – March 2017 8.76% 0.02400000%",
    ] {
        assert_eq!(gic(quote), Vec::<String>::new(), "{quote}");
    }
    for quote in [
        "January – March 2017 8.76%",
        "January – March 2017 8.76% 0.025%",
        "January – March 2017 8.76% 0.024",
    ] {
        assert_eq!(
            gic(quote),
            [
                "general-interest-charge/general-interest-charge.csv row 1 source_quote: does not state the daily_rate_percent figure \"0.02400000\""
            ],
            "{quote}"
        );
    }
}

#[test]
fn a_read_date_or_uneven_whitespace_puts_a_row_under_the_quote_checks() {
    let failures = quote_failures("fbt-rate", "47", "", "", "not-a-date");
    assert!(
        any(
            &failures,
            "source_quote_read_at: 'not-a-date' is not a YYYY-MM-DD date"
        ),
        "{failures:?}"
    );
    for quote in ["A rate of 47%\u{a0}applies.", "A rate of 47%  applies."] {
        let failures = quote_failures(
            "fbt-rate",
            "47",
            quote,
            &site_tools::sha256(quote),
            "2026-11-03",
        );
        assert_eq!(
            failures,
            ["fbt-rate/fbt-rate.csv row 1 source_quote: each run of whitespace must be one space"],
            "{quote:?}"
        );
    }
}

#[test]
fn a_lookalike_host_credentials_or_an_empty_table_is_refused() {
    let header = "income_year,car_limit,source_url,checked_at";
    for (row, expected) in [
        (
            "2026-27,69883,https://www.ato.gov.au.evil.example/x,2026-11-03",
            "www.ato.gov.au.evil.example is not a primary source host",
        ),
        (
            "2026-27,69883,https://www.ato.gov.au@evil.example/x,2026-11-03",
            "carries credentials in the authority",
        ),
        ("", "car-limit/car-limit.csv: no rows"),
    ] {
        let failures = table_failures(header, row);
        assert!(any(&failures, expected), "{row}: {failures:?}");
    }
}

#[test]
fn a_table_directory_without_a_csv_or_an_unreadable_rates_directory_fails() {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join("car-limit")).unwrap();
    std::fs::create_dir(rates.path().join("changelog")).unwrap();
    std::fs::create_dir(rates.path().join("register")).unwrap();
    assert_eq!(
        check_tables(rates.path(), today()).unwrap(),
        ["car-limit: no rate CSV"]
    );
    assert!(check_tables(&rates.path().join("missing"), today()).is_err());
}

/// An unreadable entry beside a valid table is an error, not a skipped file.
#[cfg(unix)]
#[test]
fn a_dangling_rate_csv_beside_a_valid_one_is_an_error() {
    let rates = tempfile::tempdir().unwrap();
    let table = rates.path().join("car-limit");
    std::fs::create_dir(&table).unwrap();
    std::fs::write(
        table.join("car-limit.csv"),
        "income_year,car_limit,source_url,checked_at\n\
         2026-27,69883,https://www.ato.gov.au/x,2026-11-03\n",
    )
    .unwrap();
    std::os::unix::fs::symlink(table.join("missing.csv"), table.join("extra.csv")).unwrap();
    let error = check_tables(rates.path(), today()).unwrap_err();
    assert!(error.contains("extra.csv"), "{error}");
}

#[test]
fn the_announced_measures_keep_their_own_source_columns() {
    let rates = tempfile::tempdir().unwrap();
    let announced = rates.path().join("announced-not-yet-law");
    std::fs::create_dir(&announced).unwrap();
    std::fs::write(announced.join("announced-measures.csv"), "measure\nA\n").unwrap();
    assert_eq!(
        check_tables(rates.path(), today()).unwrap(),
        Vec::<String>::new()
    );
}

#[test]
fn rate_tables_accept_explicit_status_and_refuse_invalid_or_empty_csvs() {
    let site = tempfile::tempdir().unwrap();
    let table = site.path().join("rates/car-limit");
    std::fs::create_dir_all(&table).unwrap();
    std::fs::write(
        table.join("car-limit.csv"),
        "income_year,car_limit,status,source_url,checked_at\n\
         2027-28,71000,announced,https://www.ato.gov.au/x,2026-12-01\n\
         2026-27,69883,legislated,https://www.ato.gov.au/x,2026-11-13\n",
    )
    .unwrap();
    let doc = pyjson::loads(&rates_json::build(site.path()).unwrap()).unwrap();
    let rows = doc
        .get("tables")
        .and_then(|t| match t {
            Json::Array(a) => a[0].get("rows"),
            _ => None,
        })
        .unwrap();
    let Json::Array(rows) = rows else {
        panic!("expected rows array");
    };
    assert_eq!(
        rows[0].get("status").and_then(Json::as_str),
        Some("announced")
    );
    assert_eq!(
        rows[1].get("status").and_then(Json::as_str),
        Some("legislated")
    );

    std::fs::write(
        table.join("car-limit.csv"),
        "income_year,car_limit,status,source_url,checked_at\n\
         2026-27,69883,TBD,https://www.ato.gov.au/x,2026-11-13\n",
    )
    .unwrap();
    let err = rates_json::build(site.path()).unwrap_err();
    assert!(err.contains("must be 'announced' or 'legislated'"), "{err}");

    std::fs::write(table.join("car-limit.csv"), "").unwrap();
    let err = rates_json::build(site.path()).unwrap_err();
    assert!(err.contains("no header"), "{err}");

    std::fs::remove_file(table.join("car-limit.csv")).unwrap();
    let err = rates_json::build(site.path()).unwrap_err();
    assert!(err.contains("car-limit: no rate CSV"), "{err}");
}

#[test]
fn year_pinned_csvs_are_recognised_and_skipped_as_rolling_tables() {
    use site_tools::rates_register::is_year_pinned_csv;
    assert!(is_year_pinned_csv("car-limit-2026-27.csv"));
    assert!(is_year_pinned_csv("individual-income-tax-2019-20.csv"));
    assert!(!is_year_pinned_csv("car-limit.csv"));
    assert!(!is_year_pinned_csv("-2026-27.csv"));
    assert!(!is_year_pinned_csv("car-limit-2026-27.txt"));
    assert!(!is_year_pinned_csv("car-limit-2026-ab.csv"));
    let rates = tempfile::tempdir().unwrap();
    let table = rates.path().join("car-limit");
    std::fs::create_dir(&table).unwrap();
    std::fs::write(
        table.join("car-limit-2026-27.csv"),
        "income_year,car_limit,source_url,checked_at\n\
         2026-27,69883,https://www.ato.gov.au/x,2026-11-03\n",
    )
    .unwrap();
    assert_eq!(
        check_tables(rates.path(), today()).unwrap(),
        ["car-limit: no rate CSV"]
    );
    std::fs::write(
        table.join("car-limit.csv"),
        "income_year,car_limit,source_url,checked_at\n\
         2026-27,69883,https://www.ato.gov.au/x,2026-11-03\n",
    )
    .unwrap();
    assert_eq!(
        check_tables(rates.path(), today()).unwrap(),
        Vec::<String>::new()
    );
}

fn check_income_tax_quote(figures: &str, quote: &str, digest: &str) -> Vec<String> {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join("individual-income-tax")).unwrap();
    std::fs::write(
        rates
            .path()
            .join("individual-income-tax/individual-income-tax-rates.csv"),
        format!(
            "income_year,component,income_from,income_to,base_amount,rate_percent,source_url,checked_at,source_quote,source_quote_sha256,source_quote_read_at\n             {figures},https://www.ato.gov.au/tax-rates-and-codes/tax-rates-australian-residents,2026-12-21,\"{quote}\",{digest},2026-12-21\n"
        ),
    )
    .unwrap();
    check_tables(rates.path(), Date::fromisoformat("2026-12-21").unwrap()).unwrap()
}

#[test]
fn an_income_tax_quote_verifies_brackets_and_rates() {
    for (figures, quote) in [
        ("2026-27,resident_tax,0,18200,0,0", "0 – $18,200 Nil"),
        (
            "2026-27,resident_tax,18201,45000,0,15",
            "$18,201 – $45,000 15c for each $1 over $18,200",
        ),
        (
            "2026-27,resident_tax,45001,135000,4020,30",
            "$45,001 – $135,000 $4,020 plus 30c for each $1 over $45,000",
        ),
        (
            "2023-24,resident_tax,45001,120000,5092,32.5",
            "$45,001 – $120,000 $5,092 plus 32.5c for each $1 over $45,000",
        ),
    ] {
        let digest = site_tools::sha256(quote);
        assert_eq!(
            check_income_tax_quote(figures, quote, &digest),
            Vec::<String>::new(),
            "{quote}"
        );
    }
}

#[test]
fn a_changed_income_tax_quote_invalidates_its_digest_and_refuses_missing_figures() {
    let original = "$45,001 – $135,000 $4,020 plus 30c for each $1 over $45,000";
    let changed = "$45,001 – $135,000 $4,020 plus 32c for each $1 over $45,000";
    let failures = check_income_tax_quote(
        "2026-27,resident_tax,45001,135000,4020,30",
        changed,
        &site_tools::sha256(original),
    );
    assert!(
        any(&failures, "is not the SHA-256 of source_quote"),
        "{failures:?}"
    );
    assert!(
        any(&failures, "does not state the rate_percent figure \"30\""),
        "{failures:?}"
    );
    for (figures, quote, expected) in [
        (
            "2026-27,resident_tax,18201,45000,0,15",
            "$18,201 – $45,000 15 for each $1 over $18,200",
            "does not state the rate_percent figure \"15\"",
        ),
        (
            "2026-27,resident_tax,45001,135000,4020,30",
            "$45,001 – $135,000 $4,000 plus 30c for each $1 over $45,000",
            "does not state the base_amount figure \"4020\"",
        ),
        (
            "2026-27,resident_tax,0,18200,0,0",
            "0 – $18,200 free",
            "does not state the rate_percent figure \"0\"",
        ),
    ] {
        let failures = check_income_tax_quote(figures, quote, &site_tools::sha256(quote));
        assert!(any(&failures, expected), "{expected}: {failures:?}");
    }
}

fn check_study_loan_quote(figures: &str, quote: &str, digest: &str) -> Vec<String> {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join("study-loan-repayment")).unwrap();
    std::fs::write(
        rates
            .path()
            .join("study-loan-repayment/study-loan-repayment-thresholds.csv"),
        format!(
            "income_year,basis,repayment_income_from,repayment_income_to,base_repayment,rate_percent,source_url,checked_at,source_quote,source_quote_sha256,source_quote_read_at\n             {figures},https://www.ato.gov.au/tax-rates-and-codes/study-and-training-loan-minimum-repayment-income-and-rates,2026-11-14,\"{quote}\",{digest},2026-12-22\n"
        ),
    )
    .unwrap();
    check_tables(rates.path(), Date::fromisoformat("2026-12-22").unwrap()).unwrap()
}

#[test]
fn a_study_loan_quote_verifies_marginal_and_whole_income_rows() {
    for (figures, quote) in [
        ("2026-27,nil,0,69528,,0", "$0 – $69,528 Nil"),
        (
            "2026-27,marginal,69529,129717,0,15",
            "$69,529 – $129,717 15c for each $1 over $69,528",
        ),
        (
            "2026-27,marginal,129718,186050,9028,17",
            "$129,718 – $186,050 $9,028 plus 17c for each $1 over $129,717",
        ),
        (
            "2026-27,total,186051,,,10",
            "$186,051 and over 10% of your total repayment income",
        ),
        ("2024-25,nil,0,54434,,0", "Below $54,435 Nil"),
        ("2024-25,total,54435,62850,,1.0", "$54,435 – $62,850 1.0%"),
    ] {
        let digest = site_tools::sha256(quote);
        assert_eq!(
            check_study_loan_quote(figures, quote, &digest),
            Vec::<String>::new(),
            "{quote}"
        );
    }
}

#[test]
fn a_changed_study_loan_quote_refuses_missing_figures() {
    for (figures, quote, expected) in [
        (
            "2026-27,marginal,129718,186050,9028,17",
            "$129,718 – $186,050 $9,000 plus 17c for each $1 over $129,717",
            "does not state the base_repayment figure \"9028\"",
        ),
        (
            "2026-27,marginal,69529,129717,0,15",
            "$69,529 – $129,717 15 for each $1 over $69,528",
            "does not state the rate_percent figure \"15\"",
        ),
        (
            "2024-25,total,54435,62850,,1.0",
            "$54,435 – $62,850 1.0",
            "does not state the rate_percent figure \"1.0\"",
        ),
        (
            "2024-25,nil,0,54434,,0",
            "Below $54,435 none",
            "does not state the rate_percent figure \"0\"",
        ),
    ] {
        let failures = check_study_loan_quote(figures, quote, &site_tools::sha256(quote));
        assert!(any(&failures, expected), "{expected}: {failures:?}");
    }
}

fn check_transfer_duty_quote(figures: &str, quote: &str, digest: &str) -> Vec<String> {
    let rates = tempfile::tempdir().unwrap();
    std::fs::create_dir(rates.path().join("transfer-duty")).unwrap();
    std::fs::write(
        rates.path().join("transfer-duty/transfer-duty-rates.csv"),
        format!(
            "jurisdiction,in_force_from,value_over,value_to,base_amount,rate_percent,rule,notes,source_url,checked_at,source_quote,source_quote_sha256,source_quote_read_at\n\
             {figures},https://www.revenue.nsw.gov.au/taxes-duties-levies-royalties/transfer-duty/understanding-transfer-duty/calculate-transfer-duty,2026-11-15,\"{quote}\",{digest},2026-12-22\n"
        ),
    )
    .unwrap();
    check_tables(rates.path(), Date::fromisoformat("2026-12-22").unwrap()).unwrap()
}

#[test]
fn a_transfer_duty_quote_verifies_state_scale_rows() {
    for (figures, quote) in [
        (
            "AU-NSW,2026-07-01,0,1600,20,0,excess-rounded-up-to-100,",
            "$0 to $18,000 $1.25 for every $100 (minimum $20)",
        ),
        (
            "AU-NSW,2026-07-01,18000,38000,225,1.5,excess-rounded-up-to-100,",
            "$18,001 to $38,000 $225 plus $1.50 for every $100 over $18,000",
        ),
        (
            "AU-NSW,2026-07-01,3870000,,194137,7,excess-rounded-up-to-100,",
            "$3,870,000 $194,137 plus $7.00 for every $100 over $3,870,000.",
        ),
        (
            "AU-VIC,2021-07-01,130000,960000,2870,6,excess-to-dollar,",
            ">$130,000 - $960,000 $2870 plus 6% of the dutiable value in excess of $130,000",
        ),
        (
            "AU-QLD,2012-09-21,0,5000,0,0,excess-rounded-up-to-100,",
            "Not more than $5,000 Nil",
        ),
    ] {
        let digest = site_tools::sha256(quote);
        assert_eq!(
            check_transfer_duty_quote(figures, quote, &digest),
            Vec::<String>::new(),
            "{quote}"
        );
    }
}

#[test]
fn a_changed_transfer_duty_quote_refuses_missing_figures() {
    for (figures, quote, expected) in [
        (
            "AU-NSW,2026-07-01,18000,38000,225,1.5,excess-rounded-up-to-100,",
            "$18,001 to $38,000 $200 plus $1.50 for every $100 over $18,000",
            "does not state the base_amount figure \"225\"",
        ),
        (
            "AU-NSW,2026-07-01,18000,38000,225,1.5,excess-rounded-up-to-100,",
            "$18,001 to $38,000 $225 plus 1.50 for every $100 over $18,000",
            "does not state the rate_percent figure \"1.5\"",
        ),
        (
            "AU-VIC,2021-07-01,130000,960000,2870,6,excess-to-dollar,",
            ">$130,000 - $960,000 $2870 plus 5.5% of the dutiable value in excess of $130,000",
            "does not state the rate_percent figure \"6\"",
        ),
        (
            "AU-NSW,2026-07-01,18000,38000,225,bad,excess-rounded-up-to-100,",
            "$18,001 to $38,000 $225 plus $1.50 for every $100 over $18,000",
            "does not state the rate_percent figure \"bad\"",
        ),
    ] {
        let failures = check_transfer_duty_quote(figures, quote, &site_tools::sha256(quote));
        assert!(any(&failures, expected), "{expected}: {failures:?}");
    }
}
