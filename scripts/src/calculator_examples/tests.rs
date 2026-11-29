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

/// Each site example states the condition its figures rest on, read from its case where
/// the case holds one: without it the same inputs give another answer.
#[test]
fn the_site_examples_state_the_conditions_their_figures_rest_on() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let (examples, failures) = collect(&root).unwrap();
    assert_eq!(failures, Vec::<String>::new());
    for (key, words) in [
        (
            "luxury-car-tax",
            "a car that is not a fuel-efficient vehicle",
        ),
        ("luxury-car-tax", "a car that is not one either"),
        (
            "fbt-property",
            "has no in-house benefit reduction left for the FBT year",
        ),
        (
            "div7a-schedule",
            "minimum repayment made on the last day of the income year",
        ),
        (
            "fbt-car",
            "not an exempt electric car, with its base value not yet reduced",
        ),
        ("rental-property", "a wholly owned rental property"),
        ("franking-account", "gets a $62,000 offset"),
        (
            "lump-sum-arrears",
            "against $1,611.75 of notional tax, so the offset is $1,688.25",
        ),
        (
            "bonus-withholding",
            "resident employee claiming the tax-free threshold",
        ),
        ("work-expenses", "borne by the worker and not reimbursed"),
        (
            "concessional-catch-up",
            "at the end of the previous income year",
        ),
        (
            "fbt-expense-payment",
            "without regard to which part was for work",
        ),
    ] {
        let sentence = examples
            .iter()
            .find(|e| e.key == key)
            .and_then(|e| e.sentence.as_deref())
            .unwrap_or_default();
        assert!(sentence.contains(words), "{key}: {sentence}");
    }
}
