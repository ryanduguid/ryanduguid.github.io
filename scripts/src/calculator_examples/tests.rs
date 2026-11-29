use super::*;
use serde_json::json;

fn case() -> Value {
    json!({"call": [{"year": "2026-27", "taxable": "90000", "rate": "8.77", "day": "2026-07-30"}],
        "result": {"tax": 17520, "medicare": 1087.7, "days": 14, "loss": -1234.5, "flag": true}})
}

#[test]
fn renders_money_dates_years_and_plain_numbers() {
    let case = case();
    let whole = "A resident on {call.0.taxable} in {call.0.year} pays {result.tax}.";
    assert_eq!(
        render(whole, &case).unwrap(),
        "A resident on $90,000 in 2026-27 pays $17,520."
    );
    let cents = "{result.tax} and {result.medicare} at {call.0.rate|n}% for {result.days|n} days \
        from {call.0.day}, {result.loss}; Division 293";
    assert_eq!(
        render(cents, &case).unwrap(),
        "$17,520.00 and $1,087.70 at 8.77% for 14 days from 30 July 2026, ($1,234.50); Division 293"
    );
}

#[test]
fn states_fractions_as_percentages_and_dates_as_income_years() {
    let case = json!({"call": [{"a": "0.03", "b": "0.045", "c": "0.40", "d": "1", "e": 0.8,
        "f": "0.0425", "g": "0", "h": "-0.1", "i": "ten", "j": true, "k": "2026-06-30"}],
        "result": {"tax": 5}, "checked": "2026-11-19"});
    let say = |template: &str| render(template, &case);
    assert_eq!(
        say("{call.0.a|%} {call.0.b|%} {call.0.c|%} {call.0.d|%} {call.0.e|%} {call.0.f|%} {call.0.g|%}")
            .unwrap(),
        "3% 4.5% 40% 100% 80% 4.25% 0%"
    );
    for field in [
        "call.0.h|%",
        "call.0.i|%",
        "call.0.j|%",
        "call.0.k|fy",
        "checked|%",
    ] {
        assert_eq!(
            say(&format!("{{{field}}}")).unwrap_err(),
            format!("cannot state {{{field}}}")
        );
    }
    for (checked, year) in [
        ("2026-11-19", "2026-27"),
        ("2026-06-30", "2025-26"),
        ("2026-07-01", "2026-27"),
        ("1999-07-01", "1999-00"),
    ] {
        let case = json!({"result": {"tax": 5}, "checked": checked});
        assert_eq!(
            render("In {checked|fy}.", &case).unwrap(),
            format!("In {year}.")
        );
    }
}

#[test]
fn reads_only_the_call_the_result_and_the_checked_date() {
    let case = json!({"case": "A $6,800 computer", "input": "6800", "output": "$5,440",
        "call": [{"year": "2026-27"}], "result": {"tax": 5}, "checked": "2026-11-16"});
    let say = |template: &str| render(template, &case);
    assert_eq!(
        say("As at {checked}, {result.tax} in {call.0.year}.").unwrap(),
        "As at 16 November 2026, $5 in 2026-27."
    );
    for field in [
        "case",
        "input",
        "output",
        "call",
        "checked.0",
        "resultx.tax",
    ] {
        assert_eq!(
            say(&format!("{{result.tax}} {{{field}}}")).unwrap_err(),
            format!("reads {{{field}}}: only call., result. and checked are filled")
        );
    }
    let business = json!({
        "gst": {"example": "As at {checked}, {result.gst}.", "checked": "2026-11-13",
            "rows": [{"call": ["110"], "result": {"gst": 10}}]},
        "margin": {"example": "As at {checked}, {result.gst}.",
            "rows": [{"call": ["110"], "result": {"gst": 10}, "checked": "2026-11-13"}]}});
    let dir = site(&business, GST);
    let (examples, failures) = collect(dir.path()).unwrap();
    assert_eq!(
        examples[0].sentence.as_deref(),
        Some("As at 13 November 2026, $10.")
    );
    assert_eq!(
        failures,
        ["_data/calculator_cases.json: margin: worked example has no case value for {checked}"]
    );
    for (checked, shown) in [
        (json!("2026-02-30"), r#""2026-02-30""#),
        (json!("November 2026"), r#""November 2026""#),
        (json!("2026"), r#""2026""#),
        (json!(20261116), "20261116"),
        (json!("20261116"), r#""20261116""#),
        (json!("2026-11-16T00:00"), r#""2026-11-16T00:00""#),
        (json!(" 2026-11-16"), r#"" 2026-11-16""#),
    ] {
        let case = json!({"result": {"tax": 5}, "checked": checked});
        assert_eq!(
            render("As at {checked}, {result.tax}.", &case).unwrap_err(),
            format!("cannot state {{checked}}: {shown} is not a date")
        );
    }
}

#[test]
fn names_an_assumption_only_when_the_case_holds_it() {
    let case = json!({"call": [{"residency": "resident", "resident": true, "children": "0",
        "grossUp": "2.0802"}], "result": {"tax": 5}});
    let say = |template: &str| render(template, &case);
    let fine = "A {call.0.resident=true:resident} with {call.0.children=0:no children} pays \
        {result.tax} at the {call.0.grossUp=2.0802:type 1} gross-up rate.";
    assert_eq!(
        say(fine).unwrap(),
        "A resident with no children pays $5 at the type 1 gross-up rate."
    );
    assert_eq!(
        say("{call.0.resident=false:foreign resident} {result.tax}").unwrap_err(),
        "{call.0.resident=false:foreign resident} expects false but the case holds true"
    );
    let text = json!({"call": [{"flag": "true", "none": "null"}], "result": {"tax": 5}});
    for (key, literal) in [("flag", "true"), ("none", "null")] {
        let field = format!("{{call.0.{key}={literal}:words}}");
        assert_eq!(
            render(&format!("{field} {{result.tax}}"), &text).unwrap_err(),
            format!("{field} expects {literal} but the case holds \"{literal}\"")
        );
    }
    assert_eq!(
        say("{call.0.residency=resident} {result.tax}").unwrap_err(),
        "has no words after the expected value in {call.0.residency=resident}"
    );
    assert_eq!(
        say("{call.0.residency=resident:at 25%} {result.tax}").unwrap_err(),
        r#"{call.0.residency=resident:at 25%} types a figure outside a placeholder: "at 25%""#
    );
    assert_eq!(
        say("{call.0.residency=resident:A resident}.").unwrap_err(),
        "states no figure from its case"
    );
}

#[test]
fn names_a_loss_only_when_the_amount_is_negative() {
    let case = case();
    assert_eq!(
        render("Net rent of {result.loss}{result.loss<0:, a loss}.", &case).unwrap(),
        "Net rent of ($1,234.50), a loss."
    );
    for (field, held) in [("result.tax", "17520"), ("call.0.year", r#""2026-27""#)] {
        assert_eq!(
            render(&format!("{{result.loss}}{{{field}<0:, a loss}}"), &case).unwrap_err(),
            format!("{{{field}<0:, a loss}} expects a negative amount but the case holds {held}")
        );
    }
    assert_eq!(
        render("{result.loss}{result.loss<0: a loss of 5%}", &case).unwrap_err(),
        r#"{result.loss<0: a loss of 5%} types a figure outside a placeholder: " a loss of 5%""#
    );
    let zero = json!({"result": {"tax": 5, "a": 0, "b": "-0", "c": "-0.00", "d": 0.0}});
    for (path, held) in [
        ("a", "0"),
        ("b", r#""-0""#),
        ("c", r#""-0.00""#),
        ("d", "0.0"),
    ] {
        assert_eq!(
            render(
                &format!("{{result.tax}}{{result.{path}<0:, a loss}}"),
                &zero
            )
            .unwrap_err(),
            format!(
                "{{result.{path}<0:, a loss}} expects a negative amount but the case holds {held}"
            )
        );
    }
    for (template, error) in [
        (
            "{result.loss<0:{result.tax}}",
            "opens a brace inside {result.loss<0:{result.tax}",
        ),
        (
            "{call.0.year=2026-27:{result.tax}}",
            "opens a brace inside {call.0.year=2026-27:{result.tax}",
        ),
        ("{result.loss<0:}", "{result.loss<0:} has no words to state"),
        (
            "{result.loss<0: }",
            "{result.loss<0: } has no words to state",
        ),
        (
            "{call.0.year=2026-27:}",
            "{call.0.year=2026-27:} has no words to state",
        ),
        (
            "{result.loss<0:a loss=x:y}",
            "holds both <0: and = in {result.loss<0:a loss=x:y}",
        ),
        ("{result.loss<0}", "has no case value for {result.loss<0}"),
        (
            "{result.nothing<0:, a loss}",
            "has no case value for {result.nothing<0:, a loss}",
        ),
    ] {
        assert_eq!(
            render(&format!("{{result.tax}} {template}"), &case).unwrap_err(),
            error,
            "{template}"
        );
    }
}

#[test]
fn refuses_control_characters_in_a_sentence() {
    let case = json!({"call": ["line\none", "tab\there"], "result": {"tax": 5}});
    for template in [
        "{call.0} {result.tax}",
        "{call.1} {result.tax}",
        "{result.tax}\n",
    ] {
        assert!(
            render(template, &case)
                .unwrap_err()
                .starts_with("holds a control character"),
            "{template:?}"
        );
    }
    let dir = site(&gst("{result.gst}\nmore"), GST);
    assert_eq!(run_with(dir.path(), "--write"), 1);
    assert_eq!(read(dir.path(), LLMS), GST);
}

#[test]
fn refuses_a_template_the_case_cannot_fill() {
    let case = case();
    let error = |template: &str| render(template, &case).unwrap_err();
    assert_eq!(error("{result.tax"), "has an unclosed {");
    assert_eq!(error("{result.gst}"), "has no case value for {result.gst}");
    assert_eq!(error("{call.x}"), "has no case value for {call.x}");
    assert_eq!(error("{result.flag}"), "cannot state {result.flag}");
    assert_eq!(error("No figure."), "states no figure from its case");
    assert_eq!(
        error("{result.tax} of $5"),
        r#"types a figure outside a placeholder: " of $5""#
    );
    assert_eq!(
        error("In 2026, {result.tax}"),
        r#"types a figure outside a placeholder: "In 2026, ""#
    );
}

fn site(business: &Value, llms: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("_data")).unwrap();
    std::fs::write(dir.path().join(SECTIONS[0].0), business.to_string()).unwrap();
    let individual = json!({"spare": {"rows": []}}).to_string();
    std::fs::write(dir.path().join(SECTIONS[1].0), individual).unwrap();
    std::fs::write(dir.path().join(LLMS), llms).unwrap();
    dir
}

fn run_with(root: &Path, flag: &str) -> u8 {
    run(root, &[flag.to_owned()]).unwrap()
}

fn read(root: &Path, rel: &str) -> String {
    std::fs::read_to_string(root.join(rel)).unwrap()
}

const GST: &str =
    "- [GST calculator](https://duguid.com.au/tools/business-calculators/gst/): Work out GST.\n";

fn gst(text: &str) -> Value {
    json!({"gst": {"example": text, "rows": [{"call": ["110", true], "result": {"gst": 10}}]}})
}

#[test]
fn writes_then_checks_the_sentences_and_their_llms_entries() {
    let dir = site(&gst("{call.0} holds {result.gst} of GST."), GST);
    let root = dir.path();
    assert_eq!(run_with(root, "--check"), 1);
    assert_eq!(run_with(root, "--write"), 0);
    assert_eq!(
        read(root, LLMS),
        GST.replace(".\n", ". $110 holds $10 of GST.\n")
    );
    assert_eq!(
        read(root, OUTPUT),
        "{\n  \"gst\": \"$110 holds $10 of GST.\"\n}\n"
    );
    assert_eq!(run_with(root, "--check"), 0);
    // A changed template replaces the old sentence rather than adding a second.
    let changed = gst("GST on {call.0} is {result.gst}.").to_string();
    std::fs::write(root.join(SECTIONS[0].0), changed).unwrap();
    assert_eq!(run_with(root, "--check"), 1);
    assert_eq!(run_with(root, "--write"), 0);
    assert_eq!(
        read(root, LLMS),
        GST.replace(".\n", ". GST on $110 is $10.\n")
    );
    // Removing the example removes its sentence too.
    std::fs::write(
        root.join(SECTIONS[0].0),
        json!({"gst": {"rows": []}}).to_string(),
    )
    .unwrap();
    assert_eq!(run_with(root, "--write"), 0);
    assert_eq!(read(root, LLMS), GST);
    assert_eq!(run_with(root, "--help"), 0);
}

#[test]
fn fails_an_example_it_cannot_render_or_list() {
    let bad = json!({"gst": {"example": 1, "rows": []},
        "margin": {"example": "{result.gst}", "rows": [{"refused": "No."}]}});
    let dir = site(&bad, GST);
    assert_eq!(run_with(dir.path(), "--check"), 1);
    let (_, failures) = collect(dir.path()).unwrap();
    assert_eq!(
        failures,
        [
            "_data/calculator_cases.json: gst: worked example is not a template string",
            "_data/calculator_cases.json: margin: worked example has no case value for {result.gst}",
        ]
    );
    let unlisted = site(&gst("{result.gst}"), "# Site\n");
    let root = unlisted.path();
    assert_eq!(run_with(root, "--write"), 1);
    std::fs::write(root.join(SECTIONS[0].0), "{").unwrap();
    let error = run(root, &["--check".to_owned()]).unwrap_err();
    assert!(
        error.starts_with("_data/calculator_cases.json: "),
        "{error}"
    );
    std::fs::write(root.join(SECTIONS[0].0), "{}").unwrap();
    std::fs::write(root.join(OUTPUT), "[").unwrap();
    let error = run(root, &["--check".to_owned()]).unwrap_err();
    assert!(
        error.starts_with("_data/calculator_examples.json: "),
        "{error}"
    );
}

#[test]
fn states_only_values_it_can_state_exactly() {
    let case = json!({"call": ["10.5", "2025-26", "", " ", "10.005", "-0.05", "1.", "92233720368547758"],
        "result": {"big": 1e17, "fine": 0.125, "whole": 1000}});
    let say = |template: &str| render(template, &case);
    assert_eq!(say("{call.0} in {call.1}").unwrap(), "$10.50 in 2025-26");
    assert_eq!(
        say("{call.5} and {result.whole}").unwrap(),
        "($0.05) and $1,000.00"
    );
    assert_eq!(say("{call.6}").unwrap(), "1.");
    assert_eq!(say("{call.7}").unwrap(), "$92,233,720,368,547,758");
    for field in [
        "call.2",
        "call.3",
        "call.3|n",
        "call.4",
        "result.big",
        "result.fine",
    ] {
        let error = say(&format!("{{{field}}}")).unwrap_err();
        assert_eq!(error, format!("cannot state {{{field}}}"));
    }
    assert_eq!(money(i64::MIN, true), "($92,233,720,368,547,758.08)");
    assert_eq!(cents((false, "92233720368547759", "")), None);
}

#[test]
fn types_only_references_outside_placeholders() {
    let case = json!({"result": {"tax": 5}});
    let say = |template: &str| render(template, &case);
    let fine = "{result.tax} under Division 7A, section 12(3), label 1E and ITAA 1997, \
        averaged over three years, one-eleventh of the total, at type 1.";
    assert_eq!(
        say(fine).unwrap(),
        "$5 under Division 7A, section 12(3), label 1E and ITAA 1997, \
        averaged over three years, one-eleventh of the total, at type 1."
    );
    for typed in [
        "at 25%",
        "over 5 years",
        "at 2.5%",
        "for 10",
        "Division 25%",
        "the 7A",
        "1,000",
        "at ２５%",
        "Division ７A",
        "costs ＄",
        "costs €",
        "half ½",
        "at twenty-five per cent",
        "at Five percent.",
        "at ten%",
        "of ninety dollars",
        "and fifty cents",
    ] {
        let error = say(&format!("{{result.tax}} {typed}")).unwrap_err();
        assert!(
            error.starts_with("types a figure outside a placeholder"),
            "{typed}: {error}"
        );
    }
}

#[test]
fn keeps_each_llms_entry_its_own() {
    let url = "https://duguid.com.au/tools/business-calculators/gst/";
    let longer =
        "- [GST adjustments](https://duguid.com.au/tools/business-calculators/gst/x/): Other.\n";
    let mut llms = format!("{longer}{GST}");
    assert_eq!(set_note(&mut llms, url, None, Some("New.")), Ok(true));
    assert_eq!(llms, format!("{longer}{}", GST.replace(".\n", ". New.\n")));
    // Run again with no record of the old sentence: the new one is not added twice.
    assert_eq!(set_note(&mut llms, url, None, Some("New.")), Ok(true));
    assert_eq!(llms, format!("{longer}{}", GST.replace(".\n", ". New.\n")));
    let mut edited = llms.replace("New.\n", "New. Hand text.\n");
    assert_eq!(
        set_note(&mut edited, url, Some("New."), Some("Newer.")),
        Err(format!(
            "text follows the worked example in the entry for {url}"
        ))
    );
    let mut twice = format!("{GST}{GST}");
    assert_eq!(
        set_note(&mut twice, url, None, Some("New.")),
        Err(format!("more than one entry links to {url}"))
    );
    let dir = site(&gst("{result.gst}"), &format!("{GST}{GST}"));
    assert_eq!(run_with(dir.path(), "--write"), 1);
    assert_eq!(set_note(&mut String::new(), url, None, None), Ok(false));
}

/// Each site example states the conditions its figures rest on, each beside the case
/// value it describes: the test fails when the words or that value change alone.
#[test]
fn the_site_examples_state_the_conditions_their_figures_rest_on() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let (examples, failures) = collect(&root).unwrap();
    assert_eq!(failures, Vec::<String>::new());
    let mut calculators = Map::new();
    for (rel, _) in SECTIONS {
        let cases: Map<String, Value> =
            serde_json::from_str(&crate::read(&root.join(rel)).unwrap()).unwrap();
        calculators.extend(cases);
    }
    let lsl = "call.0.lines.1.";
    let unvested = "call.0.lines.2.";
    let events = "call.0.events.";
    let lines = "call.0.lines.";
    let checks = [
        (
            "luxury-car-tax",
            vec![(
                format!("{lines}0.fuel_consumption_litres_per_100km"),
                Value::Null,
            )],
            "a car that is not a fuel-efficient vehicle",
        ),
        (
            "luxury-car-tax",
            vec![(
                format!("{lines}1.fuel_consumption_litres_per_100km"),
                Value::Null,
            )],
            "a car that is not one either",
        ),
        (
            "fbt-property",
            vec![("call.0.available".into(), json!("0"))],
            "The employer has no in-house benefit reduction left for the FBT year",
        ),
        (
            "fbt-property",
            vec![
                ("call.0.method".into(), json!("in-house-public-price")),
                ("call.0.price".into(), json!("900")),
            ],
            "identical to those the employer makes and sells to the public, not the trade, at a \
             lowest price of $900 with GST, given outside a salary packaging arrangement",
        ),
        (
            "div7a-schedule",
            vec![("call.0.repayments".into(), json!(""))],
            "minimum repayment made on the last day of the income year",
        ),
        (
            "fbt-car",
            vec![("call.0.reduced".into(), json!(false))],
            "not an exempt electric car, with its base value not yet reduced",
        ),
        (
            "rental-property",
            vec![("call.0.ownership_share".into(), json!("1"))],
            "a wholly owned rental property",
        ),
        (
            "franking-account",
            vec![
                ("result.offset".into(), json!(62000)),
                ("call.0.year".into(), json!("2025-26")),
            ],
            "gets a $62,000 offset against its income tax for that year or a later one",
        ),
        (
            "franking-account",
            vec![
                (format!("{events}0.type"), json!("payg_instalment")),
                (format!("{events}0.amount"), json!("125000")),
                (format!("{events}2.amount"), json!("125000")),
                (format!("{events}4.amount"), json!("250000")),
                (format!("{events}4.type"), json!("payg_instalment")),
            ],
            "Its only franking credits in the year are PAYG instalments of $125,000, $125,000 and \
             $250,000, all paid by the company",
        ),
        (
            "franking-account",
            vec![
                (format!("{events}3.type"), json!("streaming_determination")),
                (format!("{events}3.amount"), json!("20000")),
            ],
            "the $20,000 debit from a streaming determination is not counted",
        ),
        (
            "franking-account",
            vec![("call.0.determination".into(), json!(false))],
            "the Commissioner has not allowed the full offset",
        ),
        (
            "lump-sum-arrears",
            vec![("result.offset".into(), json!(1688.25))],
            "against $1,611.75 of notional tax, so the offset is $1,688.25",
        ),
        (
            "bonus-withholding",
            vec![("call.0.residency".into(), json!("resident"))],
            "resident employee claiming the tax-free threshold",
        ),
        (
            "bonus-withholding",
            vec![("checked".into(), json!("2026-11-19"))],
            "As at 19 November 2026, under the withholding schedules for 2026-27,",
        ),
        (
            "company-tax",
            vec![("checked".into(), json!("2026-11-18"))],
            "As at 18 November 2026, a company",
        ),
        (
            "work-expenses",
            vec![("call.0.reimbursed".into(), json!(false))],
            "borne by the worker and not reimbursed",
        ),
        (
            "concessional-catch-up",
            vec![("call.0.balance".into(), json!("450000"))],
            "was $450,000 at the end of the previous income year",
        ),
        (
            "fbt-expense-payment",
            vec![("call.0.paid".into(), json!("250"))],
            "reimburses $250 of an employee's $500 expense, 80% of it for work, without regard to \
             which part was for work",
        ),
        (
            "leave-provisions",
            vec![(
                "call.0.lines.0.settled_within_12_months".into(),
                json!(true),
            )],
            "all expected to be taken within a year",
        ),
        (
            "leave-provisions",
            vec![
                (format!("{lsl}hours"), json!("400")),
                (format!("{lsl}hourly_rate"), json!("52")),
                (format!("{lsl}can_defer_settlement"), json!(false)),
                (format!("{lsl}years_to_settlement"), json!(2)),
                (format!("{lsl}salary_growth"), json!("0.03")),
                (format!("{lsl}discount_rate"), json!("0.045")),
            ],
            "400 hours at $52.00 an hour, which the employee can take at any time, expected to be \
             paid in 2 years with 3% a year salary growth and a 4.5% discount rate",
        ),
        (
            "leave-provisions",
            vec![
                (format!("{unvested}hours"), json!("120")),
                (format!("{unvested}hourly_rate"), json!("38")),
                (format!("{unvested}probability"), json!("0.40")),
                (format!("{unvested}years_to_settlement"), json!(5)),
                (format!("{unvested}salary_growth"), json!("0.035")),
                (format!("{unvested}discount_rate"), json!("0.0425")),
                ("call.0.plan_assets".into(), json!(false)),
            ],
            "120 hours at $38.00 an hour, 40% likely to vest, expected in 5 years with 3.5% growth and \
             a 4.25% discount rate, with no plan assets held against either",
        ),
        (
            "long-service-leave",
            vec![
                ("call.0.excluded".into(), json!("0")),
                ("call.0.taken".into(), json!("0")),
                ("call.0.reason".into(), json!("redundancy")),
            ],
            "with every day counting as service and no long service leave taken, and made redundant",
        ),
        (
            "instant-asset-write-off",
            vec![("call.0.taxable_use".into(), json!("0.80"))],
            "its 80% taxable purpose share",
        ),
        (
            "fuel-tax-credits",
            vec![(format!("{lines}0.use"), json!("heavy_vehicle_public_road"))],
            "for a heavy vehicle meeting the environmental criteria, on a public road,",
        ),
        (
            "fuel-tax-credits",
            vec![
                (format!("{lines}1.acquired"), json!("2026-09-15")),
                (format!("{lines}1.use"), json!("other_business")),
            ],
            "2000 more litres acquired that day for other business use",
        ),
        (
            "cgt",
            vec![
                ("call.0.currentLosses".into(), json!("0")),
                ("call.0.priorLosses".into(), json!("0")),
            ],
            "has no capital losses in the year or carried forward",
        ),
        (
            "take-home-pay",
            vec![("call.0.sacrifice".into(), json!("0"))],
            "no study loan or salary sacrifice",
        ),
        (
            "novated-lease",
            vec![("call.0.saleYear".into(), json!("2025-26"))],
            "first sold in 2025-26 under that year's $91,387.00 luxury car tax threshold",
        ),
        (
            "novated-lease",
            vec![
                ("call.0.hospitalCover".into(), json!(true)),
                ("call.0.days".into(), json!("365")),
            ],
            "with private hospital cover and the car available for private use every day of the FBT year",
        ),
        (
            "sole-trader",
            vec![
                ("result.deduction".into(), json!(1000)),
                ("call.0.deductions".into(), json!("0")),
                ("call.0.super".into(), json!("0")),
            ],
            "That counts the $1,000.00 standard deduction on the wages and no other deductions or \
             personal super contributions",
        ),
        (
            "salary-packaging",
            vec![
                ("result.taxableBefore".into(), json!(69000)),
                ("call.0.typeOne".into(), json!("0")),
                ("call.0.meals".into(), json!("0")),
            ],
            "That takes taxable income from $69,000.00, after the standard deduction, to $53,100.00, \
             with no type 1 benefits or meal entertainment packaged",
        ),
        (
            "gst-adjustments",
            vec![
                (
                    "call.1.intended_or_former_application".into(),
                    json!("0.90"),
                ),
                ("call.1.actual_application".into(), json!("0.60")),
            ],
            "an intended creditable use of 90% and an actual creditable use of 60%",
        ),
        (
            "gst-adjustments",
            vec![
                ("call.1.gst_exclusive_value".into(), json!("3000")),
                ("call.1.relates_to_business_finance".into(), json!(false)),
                ("call.1.tax_period_months".into(), json!(3)),
            ],
            "It cost $3,000 before GST, does not relate to business finance and was attributed to the \
             quarterly tax period ending 31 March 2021",
        ),
        (
            "gst-margin-scheme",
            vec![
                ("call.0.agreed".into(), json!(true)),
                ("call.0.associate".into(), json!(false)),
            ],
            "The parties agreed in writing to use the margin scheme, and the seller did not acquire the \
             lot from an associate",
        ),
        (
            "hourly",
            vec![("call.1".into(), json!("0"))],
            "with no profit added",
        ),
    ];
    for (key, values, words) in checks {
        let calculator = &calculators[key];
        let mut case = calculator["rows"][0].clone();
        case["checked"] = calculator["checked"].clone();
        for (path, value) in values {
            assert_eq!(lookup(&case, &path), Some(&value), "{key}: {path}");
        }
        let sentence = examples
            .iter()
            .find(|e| e.key == key)
            .and_then(|e| e.sentence.as_deref())
            .unwrap_or_default();
        assert!(sentence.contains(words), "{key}: {sentence}");
    }
}
