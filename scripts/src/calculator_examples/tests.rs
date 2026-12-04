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
        ("2027-06-30", "2026-27"),
        ("2027-07-01", "2027-28"),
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
    for (index, (rel, _)) in SECTIONS[1..].iter().enumerate() {
        let extra = json!({format!("spare-{index}"): {"rows": []}}).to_string();
        std::fs::write(dir.path().join(rel), &extra).unwrap();
    }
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
        averaged over three years, one-eleventh of the total, at type 1, \
        section 8 of F2017L01274 (C2004A05138).";
    assert_eq!(
        say(fine).unwrap(),
        "$5 under Division 7A, section 12(3), label 1E and ITAA 1997, \
        averaged over three years, one-eleventh of the total, at type 1, \
        section 8 of F2017L01274 (C2004A05138)."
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
        "f2017L01274",
        "F2017l01274",
        "F2017L0127",
        "F20X7L01274",
        "F2017L0127X",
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

/// One condition a line: the calculator, the case values it describes (`path=JSON`,
/// separated by `;`) and the words its sentence states for them, separated by `|`.
const CONDITIONS: &str = r#"luxury-car-tax|call.0.lines.0.fuel_consumption_litres_per_100km=null|a car that is not a fuel-efficient vehicle
luxury-car-tax|call.0.lines.1.fuel_consumption_litres_per_100km=null|a car that is not one either
fbt-property|call.0.available="0"|The employee has no in-house benefit reduction left for the FBT year
fbt-property|call.0.method="in-house-public-price";call.0.price="900";call.0.incomeUse="0"|identical to those the employer makes and sells to the public, not the trade, at a lowest price of $900 with GST, given for private use outside salary packaging
div7a-schedule|call.0.repayments=""|minimum repayment made on the last day of the income year
fbt-car|call.0.accessories="0"|and no accessories
fbt-car-parking|call.0.contribution="0"|with no employee contribution
sole-trader|call.0.gst=false|not registered for GST
fbt-car|call.0.reduced=false|not an exempt electric car, with its base value not yet reduced
rental-property|call.0.ownership_share="1"|a wholly owned rental property
franking-account|result.offset=62000;call.0.year="2025-26"|gets a $62,000 offset against its income tax for that year or a later one
franking-account|call.0.events.0.type="payg_instalment";call.0.events.0.amount="125000";call.0.events.2.type="payg_instalment";call.0.events.2.amount="125000";call.0.events.4.type="payg_instalment";call.0.events.4.amount="250000"|Its only franking credits in the year are PAYG instalments of $125,000, $125,000 and $250,000, all paid by the company
franking-account|call.0.events.3.type="streaming_determination";call.0.events.3.amount="20000"|the $20,000 debit from a streaming determination is not counted
franking-account|call.0.determination=false|the Commissioner has not allowed the full offset
lump-sum-arrears|result.offset=1688.25|against $1,611.75 of notional tax, so the offset is $1,688.25
bonus-withholding|call.0.residency="resident"|resident employee claiming the tax-free threshold
bonus-withholding|checked="2026-11-19"|As at 19 November 2026, under the withholding schedules for 2026-27,
company-tax|checked="2026-11-26"|As at 26 November 2026, a company
work-expenses|call.0.reimbursed=false|borne by the worker and not reimbursed
concessional-catch-up|call.0.balance="450000"|was $450,000 at the end of the previous income year
fbt-expense-payment|call.0.paid="250"|reimburses $250 of an employee's $500 expense, 80% of it for work, without regard to which part was for work
leave-provisions|call.0.lines.0.settled_within_12_months=true|all expected to be taken within a year
leave-provisions|call.0.lines.1.hours="400";call.0.lines.1.hourly_rate="52";call.0.lines.1.can_defer_settlement=false;call.0.lines.1.years_to_settlement=2;call.0.lines.1.salary_growth="0.03";call.0.lines.1.discount_rate="0.045"|400 hours at $52.00 an hour, which the employee can take at any time, expected to be paid in 2 years with 3% a year salary growth and a 4.5% discount rate
leave-provisions|call.0.lines.2.hours="120";call.0.lines.2.hourly_rate="38";call.0.lines.2.probability="0.40";call.0.lines.2.years_to_settlement=5;call.0.lines.2.salary_growth="0.035";call.0.lines.2.discount_rate="0.0425";call.0.lines.2.can_defer_settlement=true;call.0.plan_assets=false|120 hours at $38.00 an hour, 40% likely to vest, with settlement the employer can defer, expected in 5 years with 3.5% growth and a 4.25% discount rate, with no plan assets held against either
long-service-leave|call.0.excluded="0";call.0.taken="0";call.0.reason="redundancy"|with every day counting as service and no long service leave taken, and made redundant
instant-asset-write-off|call.0.taxable_use="0.80"|its 80% taxable purpose share
fuel-tax-credits|call.0.lines.0.use="heavy_vehicle_public_road"|for a heavy vehicle meeting the environmental criteria, on a public road,
fuel-tax-credits|call.0.lines.1.acquired="2026-09-15";call.0.lines.1.use="other_business"|2000 more litres acquired that day for other business use
cgt|call.0.currentLosses="0";call.0.priorLosses="0"|has no capital losses in the year or carried forward
take-home-pay|call.0.sacrifice="0"|no study loan or salary sacrifice
novated-lease|call.0.saleYear="2025-26"|first sold in 2025-26 under that year's $91,387.00 luxury car tax threshold
novated-lease|call.0.hospitalCover=true;call.0.days="365"|with private hospital cover and the car available for private use every day of the FBT year
sole-trader|result.deduction=1000;call.0.deductions="0";call.0.super="0"|That counts the $1,000.00 standard deduction on the wages and no other deductions or personal super contributions
salary-packaging|result.taxableBefore=69000;call.0.typeOne="0";call.0.meals="0"|That takes taxable income from $69,000.00, after the standard deduction, to $53,100.00, with no type 1 benefits or meal entertainment packaged
gst-adjustments|call.1.intended_or_former_application="0.90";call.1.actual_application="0.60"|an intended creditable use of 90% and an actual creditable use of 60%
gst-adjustments|call.1.gst_exclusive_value="3000";call.1.relates_to_business_finance=false;call.1.tax_period_months=3|It cost $3,000 before GST, does not relate to business finance and was attributed to the quarterly tax period ending 31 March 2021
gst-margin-scheme|call.0.agreed=true;call.0.associate=false|The parties agreed in writing to use the margin scheme, and the seller did not acquire the lot from an associate
hourly|call.1="0"|with no profit added
pcg-2021-4|call.0.gateway1=true;call.0.gateway2=true|passes both gateways
pcg-2021-4|call.0.factor3=false|Where it is impractical to accurately determine an appropriate commercial remuneration to benchmark against, only those factors are scored
pcg-2021-4-allocation|call.0.gateway1=true;call.0.gateway2=true|passes both gateways
pcg-2021-4-allocation|call.0.factor3=false|Where it is impractical to accurately determine an appropriate commercial remuneration to benchmark against, only those factors are scored
pcg-2021-4-allocation|call.0.recipients.0.deductions="0";call.0.recipients.0.other="0"|with no deductions or other income
pcg-2021-4-allocation|call.0.recipients.1.kind="base-rate-company"|an associated base rate company
gic-payment-plan|result.assumedDays=0|at the rate the ATO publishes for each quarter
psi-determination|call.0.mainly=true;call.0.determination=false|whose income is mainly a reward for their personal skills, with no determination in force
psi-determination|call.0.payers.0.result=true;call.0.payers.0.tools=true;call.0.payers.0.defects=true;call.0.payers.1.amount="0";call.0.payers.2.amount="0";call.0.payers.3.amount="0";call.0.payers.4.amount="0"|by a single payer to produce a result, supplying their own tools and liable to fix defects
cgt-concessions|call.0.business="yes"|carrying on a business
cgt-concessions|call.0.used="0"|With no earlier choices made
casual-overtime|call.0.lines.0.overtime=false|more ordinary hours on a Saturday
casual-overtime|call.0.lines.1.overtime=true|With the award clearly setting the ordinary hours, the overtime is left out
cash|call.1.0.receipts="0";call.1.0.payments="0";call.1.1.receipts="0";call.1.1.payments="0";call.1.2.receipts="0";call.1.2.payments="0";call.1.3.receipts="0";call.1.3.payments="0";call.1.4.receipts="0";call.1.4.payments="0";call.1.5.receipts="0";call.1.5.payments="0";call.1.6.receipts="0";call.1.6.payments="0";call.1.7.receipts="0";call.1.7.payments="0";call.1.8.receipts="0";call.1.8.payments="0";call.1.9.receipts="0";call.1.9.payments="0";call.1.10.receipts="0";call.1.10.payments="0";call.1.11.receipts="0";call.1.11.payments="0";call.1.12.payments="0"|with no cash in or out until a $1,000 receipt in its last week
first-home-owner-grant|call.0.facts.person=true;call.0.facts.citizen=true;call.0.facts.first=true|An adult first home buyer who is an Australian citizen or permanent resident
first-home-owner-grant|call.0.facts.residence=true|Living in it for the continuous period the grant requires
first-home-owner-grant|call.0.place="AU-NSW";call.0.home="bought"|signs a contract on 1 August 2026 for a new home in New South Wales
first-home-owner-grant|call.0.value="600000"|worth $600,000 in total, at the price cap
division-296|call.0.child=false;call.0.settlement=false;call.0.died=false|no exception applying
division-296|result.veryLargePercentage=0;result.component=0;result.veryLargeTax=0|as the balance is under the $10,000,000 very large threshold, no further component applies
objection-deadline|call.0="assessment"|For an income tax assessment
objection-deadline|result.periodEnds="2028-11-18";result.lastDay="2028-11-20"|ends on 18 November 2028 under subparagraph 14ZW(1)(aa)(i). That day is a Saturday, so section 36 of the Acts Interpretation Act moves the last day to object to 20 November 2028
vehicle-class|call.0.body="passenger"|a 5-seat passenger car
vehicle-class|call.0.credit="full"|for a fully creditable purpose
vehicle-class|result.passengers=true|is designed mainly to carry passengers
vehicle-class|result.carLimit=true;call.1.carLimit="69883";result.credit=6353|the 2026-27 car limit of $69,883 caps its GST credit at $6,353
vehicle-class|result.cost=68647;call.1.carLimit="69883"|Its cost after that credit, $68,647, is under the limit, so section 40-230 leaves it as it is
foreign-surcharge|call.0.type="individual";call.0.status="other"|a foreign individual holding a temporary visa, or none
foreign-surcharge|call.1.use="residential"|of residential property
foreign-surcharge|call.1.place="AU-NSW"|of residential property in New South Wales
business-days|call.0.mode="count";call.0.place="NSW"|Counting from the day after 21 December 2026 up to and including 4 January 2027, New South Wales has
payday-cashflow|call.0.quarter="1"|for its paydays in the July to September quarter
hire-purchase|call.0.timing="arrears"|payments in arrears
alcohol-excise|call.0.lines.1.remission=true|claiming the full remission on the spirits
alcohol-excise|call.0.remission_used_this_year="0"|with none of the year's remission cap used
borrowing-expenses|call.0.loans.0.repaid_on=null|the first not repaid early
borrowing-expenses|call.0.loans.1.repaid_on=null|the second not either
borrowing-expenses|call.0.loans.0.income_use="1"|with the first loan used wholly to produce income
contractor-employee|call.0.payrollSuper=true|on salary and super
contractor-employee|call.0.wcSuper=false|on salary alone
contractor-employee|call.0.individual=true|individual
contractor-employee|call.0.nonLabour="0"|for their labour alone, with no part of the fee for anything else, such as equipment or materials
contractor-employee|call.0.delegate=false|cannot delegate the work
contractor-employee|call.0.result=false|is not paid for a result
contractor-employee|call.0.contractorPayroll=false|with no payroll tax
contractor-employee|call.0.contractorWc=false|workers compensation on the contractor
contractor-employee|call.0.credits=true|the GST claimed back
depreciation-pools|call.0.low_value_assets="0"|with no low-value assets
depreciation-pools|call.0.second_element_costs="0"|no second element costs
depreciation-pools|call.0.termination_values="0"|no termination values
government-super|call.0.residency="full_year_resident"|resident
government-super|call.0.reportable_fringe_benefits_other="0"|no reportable fringe benefits
government-super|call.0.reportable_employer_super_contributions="0"|no reportable employer super contributions
government-super|call.0.business_deductions="0"|no business deductions
government-super|call.0.eligible_income="35000"|all of it eligible income
government-super|call.0.deductible_personal_super_contributions="0"|without claiming a deduction
government-super|call.0.under_71=true|are under the age limit
government-super|call.0.return_lodged=true|have lodged a return
government-super|call.0.temporary_visa_held=false|held no temporary visa
government-super|call.0.non_concessional_within_cap=true|stayed within the non-concessional cap
government-super|call.0.total_super_balance_below_cap=true|had a total super balance below the cap
income-tests|call.0.fhss="0"|no first home super saver amount
income-tests|call.0.personalSuper="0"|no deductible personal contributions
income-tests|call.0.rentalLoss="0"|no rental loss
lease|call.0.frequency="monthly"|monthly
lease|call.0.timing="arrears"|in arrears
lease|call.0.residual="0"|with no residual value guarantee or purchase option
lease|call.0.prepaid="0"|nothing paid at commencement
lease|call.0.incentives="0"|no incentives
lease|call.0.restoration="0"|no restoration costs
lodgment-required|call.0.residency.status="whole_year"|An Australian resident for the whole of
lodgment-required|call.0.triggers.0="payg_withheld"|had an amount withheld under PAYG withholding from payments other than those the paragraph excludes
lodgment-required|call.0.working_holiday_maker=null|as they were not a working holiday maker, whom paragraph 7(1)(f) can relieve
pension-minimum|call.0.days=365|for the whole year
prepayments|call.0.taxpayer="other"|taxpayer that is neither a small business entity nor covered by subsection 82KZMA(2A)
prepayments|call.0.business_expenditure=true|business
prepayments|call.0.exclusion="none"|None of it is excluded expenditure
coal-lsl-levy|call.0.branch="baseRate";call.0.sacrificed="0";call.0.bonuses=[]|non-casual employee paid a base rate
coal-lsl-levy|call.0.bonuses=[]|no bonuses
coal-lsl-levy|call.0.sacrificed="0"|no salary sacrifice
depreciation-rates|result.method="diminishing-value"|diminishing value under section 40-72
depreciation-rates|call.0.taxableUse="100"|100% taxable use
depreciation-rates|call.0.startDate="2025-07-01"|first held and first used on 1 July 2025
prepayments|call.0.tax_shelter=false|none is under a tax shelter arrangement
rd-tax-offset|call.0.base_rate_entity=false|that is not a base rate entity
residency-days|result.days_183=true|So they are a resident under that test
residency-days|call.2=false|as their usual place of abode is not outside Australia
residency-days|result.exception_applies=false|the Commissioner's exception, which needs both an abode outside Australia and no intention to take up residence here, does not apply
smsf-tax|call.0.complying_fund=true|complying
smsf-tax|call.0.net_non_arms_length_income="0"|no non-arm's length income
smsf-tax|call.0.no_tfn_contributions="0"|no contributions without a tax file number
smsf-tax|call.0.newly_registered=false|neither newly registered
smsf-tax|call.0.wound_up=false|nor wound up
super-benefit-tax|call.0.recipient="member"|member
super-benefit-tax|call.0.terminal_medical_condition=false|without a terminal medical condition
super-benefit-tax|call.0.untaxed_plan_cap_used="0"|none of the untaxed plan cap used
super-benefit-tax|call.0.service_before_july_1983=false|no part of its service period before the cut-off date in subsection 307-150(4)
super-benefit-tax|call.0.disability_superannuation_benefit=false|not a disability superannuation benefit under section 307-145
super-projection|call.0.sacrifice="0"|no salary sacrifice
super-projection|call.0.afterTax="0"|after-tax contributions
tax-invoice|call.0.issuer="supplier"|supplier
tax-invoice|call.0.prices="inclusive"|including GST
tax-invoice|call.0.rounding="invoice"|worked out by the total invoice rule
trading-stock|call.0.entity="small_business_entity"|small business entity
transfer-balance|call.1.previously_liable=false|As a first excess
unused-leave|call.0.reason="normal"|On a normal termination
unused-leave|call.0.annual="0"|with no unused annual leave
workers-compensation|call.0.place="AU-NT"|In the Northern Territory
alcohol-excise|call.0.lines.0.product="beer"|litres of beer
alcohol-excise|call.0.lines.1.product="spirit"|litres of spirits
alcohol-excise|call.0.lines.1.remission=true;call.0.duty_paid=false|a manufacturer eligible for the alcohol remission scheme
borrowing-expenses|call.0.loans.0.loan_term_end="2045-07-02"|caps at five years from the day the money was borrowed
contractor-employee|call.0.nonLabour="0";call.0.delegate=false;call.0.result=false;call.0.individual=true|The contract is wholly for their own labour, so section 12(3) of the super guarantee law makes them an employee
fhss|call.0.mode="stated"|A first home super saver determination stating
government-super|call.0.reportable_fringe_benefits_section_57a="0";call.0.reportable_fringe_benefits_other="0"|no reportable fringe benefits
government-super|call.0.assessable_income="35000";call.0.assessable_fhss_released_amount="0";call.0.excess_concessional_contributions="0"|so a total income under section 8 of the co-contribution Act of
income-tests|call.0.fringe57a="0"|from an employer not exempt under section 57A
lease|call.0.frequency="monthly";call.0.rate="7.5"|a year compounded monthly
pension-minimum|call.0.age=67;call.0.days=365|on that day
prepayments|call.0.individual=false;call.0.taxpayer="other"|taxpayer that is neither a small business entity nor covered by subsection 82KZMA(2A)
prepayments|call.0.chose_82kzmd=false;call.0.service_start="2026-03-01";call.0.service_end="2027-02-28"|it is spread by days over the eligible service period
rd-tax-offset|result.nonRefundableOffset=1650000;result.taxOffset=1650000|gets a non-refundable R&D tax offset
residency-days|call.0="2025-26";result.days_in_australia=229|part days in full
smsf-tax|call.0.segregated_pension_income="0";call.0.exempt_proportion="0.25"|of which an actuary's certificate makes
smsf-tax|call.0.australian_superannuation_fund=true;call.0.complying_fund=true|taxed at the complying fund rate
super-benefit-tax|call.0.date_of_birth="1964-05-01";call.0.payment_date="2026-10-01"|and so past the age section 301-95 names
super-benefit-tax|call.0.untaxed_plan_cap_used="0";result.maximumTax=12000;result.assessable=80000|so at most
super-projection|call.0.discount="3.7"|the rate ASIC's calculator instrument assumes
super-projection|checked="2026-11-19"|they are projected a year at a time from 2026-27
tax-invoice|call.0.lines.0.treatment="taxable";call.0.lines.1.treatment="taxable";call.0.lines.2.treatment="taxable"|every supply taxable
tax-invoice|result.gst=17;result.totalPrice=187;call.0.prices="inclusive"|is exactly one-eleventh of the total
tax-invoice|result.totalPrice=187;call.0.recipient_business_number=""|as the total is under the amount at which the buyer's identity or ABN must be shown, it need not show them
trading-stock|call.0.items.0.method="cost"|values one item at its cost of
trading-stock|call.0.items.1.method="lowest";call.0.items.1.cost="12000";call.0.items.1.replacement_value="11500";call.0.items.1.market_selling_value="9000"|lower than its cost and replacement value
trading-stock|call.0.simplified_choice=false;call.0.estimated_closing_value=null;call.0.opening_value="40000";result.closingValue=34000|The fall is more than paragraph 328-285(1)(b) allows for the simplified rules
transfer-balance|call.1.events.0.kind="new_income_stream"|A retirement phase income stream of
transfer-balance|call.1.events.1.kind="commutation"|a commutation of
transfer-balance|call.1.events.2.kind="new_income_stream"|a new stream of
deferred-tax|call.0.base_rate_entity=false|a company that is not a base rate entity
deferred-tax|call.0.expected_rate="standard"|It expects not to be a base rate entity when its differences reverse
deferred-tax|call.0.opening_expected_rate="standard"|for the prepayment at the same rate
deferred-tax|call.0.items.0.label="Plant";call.0.items.0.class="asset"|Plant carried at
deferred-tax|call.0.items.2.label="Prepayment";call.0.items.2.class="asset"|a prepayment, deducted when paid, carried at
deferred-tax|call.0.items.1.label="Leave provision";call.0.items.1.class="liability"|a leave provision of
deferred-tax|call.0.unrecognised_deductible="0";call.0.opening_unrecognised_deductible="0"|all of it recognised because future taxable profit is probable
deferred-tax|call.0.unused_tax_losses="0";call.0.opening_unused_tax_losses="0"|and no tax losses
deferred-tax|call.0.items.1.opening_tax_base="0";call.0.items.2.opening_tax_base="0"|$10,000 for the provision and $2,000 for the prepayment
deferred-tax|call.0.outside_profit_or_loss=false|none of it outside profit or loss
deferred-tax|call.0.year="2025-26";call.0.tax_offsets="0";call.0.non_assessable_income="0"|current tax of $30,000
deferred-tax|checked="2026-11-22"|the rate in paragraph 23(2)(b) of the Income Tax Rates Act
salary-dividend|call.0.baseRate=true|a base rate entity this year and on last year's figures
salary-dividend|checked="2026-11-19"|an Australian resident with private patient hospital cover, no other income and no work-related deductions
salary-dividend|checked="2026-11-19"|Income tax at the resident rates and the Medicare levy on that
salary-dividend|call.0.other="0"|no other income
salary-dividend|call.0.year="2026-27";result.taxable=187000|takes the standard deduction under section 25-130
salary-dividend|result.credit=22000;result.ownerTax=32000|less the franking credit as a tax offset
sole-trader-company|call.0.offset=true|that qualifies for the small business income tax offset
sole-trader-company|result.smallBusinessOffset=1000|the most subsection 328-360(2) allows
sole-trader-company|call.0.baseRate=true|Through a company that is a base rate entity this year and on last year's figures
sole-trader-company|checked="2026-11-26"|in both structures an Australian resident with private patient hospital cover, no other income and no work-related deductions
sole-trader-company|checked="2026-11-26"|of income tax and Medicare levy on the salary
sole-trader-company|call.0.year="2026-27";result.salaryTax=9285|after the standard deduction under section 25-130 and the low income tax offset
sole-trader-company|result.difference=-3656.77|less than the sole trader
sole-trader-company|result.topUp=3848.23|more on the dividend grossed up under section 207-20 less its franking credit
trust-streaming|call.0.beneficiaries.0.kind="individual"|Alex, an individual,
trust-streaming|call.0.beneficiaries.1.kind="company"|Bea Pty Ltd, a company,
trust-streaming|call.0.capital_gain_trust_income="100000";call.0.beneficiaries.0.capital_gain_entitled="100000";call.0.beneficiaries.1.capital_gain_entitled="0"|makes Alex specifically entitled to $100,000.00 of the gain
trust-streaming|call.0.beneficiaries.0.franked_entitled="0";call.0.beneficiaries.1.franked_entitled="50000"|Bea Pty Ltd to $50,000.00 of the franked distributions
trust-streaming|call.0.capital_gain_concessions="discount"|halved by the CGT discount
trust-streaming|call.0.franked_deductions="0"|no deductions against the franked distributions
trust-streaming|call.0.other_net_income="80000";call.0.other_trust_income="80000"|the other income all net income
trust-streaming|result.trusteeAssessable=54285.71|the share no beneficiary is presently entitled to
trust-streaming|checked="2026-11-26"|For 2026-27, a resident discretionary trust
trust-streaming|checked="2026-11-26"|at the rate in subsection 12(9) of the Income Tax Rates Act
trust-streaming|result.trusteeTaxAfterOffset=20142.86|of income tax after its share of the franking credits as a tax offset, before the Medicare levy that section 251S(1)(c) of ITAA 1936 adds on that share
trust-streaming|call.0.beneficiaries.0.capital_gain_entitled="100000";call.0.beneficiaries.1.franked_entitled="50000"|the trust records each specific entitlement in time under section 115-228 for the gain and section 207-58 for the franked distributions
trust-streaming|call.0.capital_gain_remaining="50000";result.b1Assessable=71714.29|Alex, with no other capital gains or losses, is assessed on
wine-equalisation-tax|call.0.associated_producer=false|with no associated producer
wine-equalisation-tax|call.0.dealings.1.kind="wholesale_sale"|price of a wholesale sale
wine-equalisation-tax|call.0.dealings.0.kind="retail_sale";call.0.dealings.4.kind="own_use"|of wine used for tastings, both including wine tax and GST
wine-equalisation-tax|checked="2026-11-22"|Wine tax is the rate in subsection 5-5(3)
wine-equalisation-tax|call.0.dealings.2.kind="quoted_sale";call.0.dealings.3.kind="quoted_sale"|Sales under quote of
wine-equalisation-tax|call.0.dealings.2.purchaser_intention="taxable_dealing"|its quote states a taxable dealing of the buyer's own
wine-equalisation-tax|call.0.dealings.3.purchaser_intention="gst_free_supply"|its quote states a GST-free supply
wine-equalisation-tax|call.0.rebate_claimed_earlier_in_year="0"|claimed no rebate earlier in the year
wine-equalisation-tax|call.0.dealings.0.rebate_conditions={"producer":true,"source_product_owned_85_percent":true,"container_and_trade_mark":true};call.0.dealings.1.rebate_conditions={"producer":true,"source_product_owned_85_percent":true,"container_and_trade_mark":true};call.0.dealings.2.rebate_conditions={"producer":true,"source_product_owned_85_percent":true,"container_and_trade_mark":true};call.0.dealings.3.rebate_conditions={"producer":true,"source_product_owned_85_percent":true,"container_and_trade_mark":true};call.0.dealings.4.rebate_conditions={"producer":true,"source_product_owned_85_percent":true,"container_and_trade_mark":true}|meets the ownership and container rules of subsection 19-5(1) for each dealing"#;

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
    for line in CONDITIONS.lines() {
        let mut parts = line.splitn(3, '|');
        let (key, values, words) = (
            parts.next().unwrap(),
            parts.next().unwrap(),
            parts.next().unwrap(),
        );
        let calculator = &calculators[key];
        let mut case = calculator["rows"][0].clone();
        case["checked"] = calculator["checked"].clone();
        for (path, value) in values.split(';').map(|v| v.split_once('=').unwrap()) {
            let value: Value = serde_json::from_str(value).unwrap();
            assert_eq!(lookup(&case, path), Some(&value), "{key}: {path}");
        }
        let sentence = examples
            .iter()
            .find(|e| e.key == key)
            .and_then(|e| e.sentence.as_deref())
            .unwrap_or_default();
        assert!(sentence.contains(words), "{key}: {sentence}");
    }
}

#[test]
fn skips_choose_a_route_and_collects_root_tool_calculators() {
    let cases = json!({
        "coal-lsl-levy": {
            "checked": "2026-11-23",
            "example": "A {result.rate} levy is {result.levy}.",
            "rows": [{"call": [{}], "result": {"rate": "2.7%", "levy": 192.38}}]
        }
    });
    let llms = "\
# site

## Choose a route

- [Route](https://duguid.com.au/tools/coal-lsl-levy/): Route summary.

## Coal LSL levy

- [Coal LSL levy calculator](https://duguid.com.au/tools/coal-lsl-levy/): Details.
";
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("_data")).unwrap();
    for (rel, _) in &SECTIONS[..2] {
        std::fs::write(dir.path().join(rel), "{}").unwrap();
    }
    std::fs::write(dir.path().join(SECTIONS[2].0), cases.to_string()).unwrap();
    std::fs::write(dir.path().join(LLMS), llms).unwrap();

    assert_eq!(run_with(dir.path(), "--write"), 0);
    let updated = read(dir.path(), LLMS);
    assert!(
        updated.contains("- [Route](https://duguid.com.au/tools/coal-lsl-levy/): Route summary.\n")
    );
    assert!(updated.contains(
        "- [Coal LSL levy calculator](https://duguid.com.au/tools/coal-lsl-levy/): Details. A 2.7% levy is $192.38.\n"
    ));
}

#[test]
fn a_route_summary_does_not_count_as_a_directory_entry() {
    let mut only_routes = String::from(
        "# site\n\n## Choose a route\n\n- [Route](https://duguid.com.au/tools/coal-lsl-levy/): Route summary.\n",
    );
    let url = "https://duguid.com.au/tools/coal-lsl-levy/";
    assert_eq!(
        set_note(&mut only_routes, url, None, Some("A 2.7% levy is $192.38.")),
        Ok(false)
    );
    assert_eq!(
        directory_start("## Choose a route\n- [R](u): S.\n## List\n"),
        "## Choose a route\n- [R](u): S.".len()
    );
}

#[test]
fn a_duplicate_calculator_key_names_the_second_source_file() {
    let dir = site(
        &json!({"coal-lsl-levy": {"example": "{result.levy}", "rows": [{"result": {"levy": 1}}]}}),
        "",
    );
    std::fs::write(
        dir.path().join(SECTIONS[2].0),
        json!({"coal-lsl-levy": {"example": "{result.levy}", "rows": [{"result": {"levy": 2}}]}})
            .to_string(),
    )
    .unwrap();
    let (_, dup_failures) = collect(dir.path()).unwrap();
    assert_eq!(
        dup_failures,
        ["_data/tool_calculator_cases.json: coal-lsl-levy: duplicate calculator key"]
    );
}

#[test]
fn every_calculator_on_the_site_has_one_clean_worked_example() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let (examples, failures) = collect(&root).unwrap();
    assert_eq!(failures, Vec::<String>::new());
    let committed: Map<String, Value> =
        serde_json::from_str(&crate::read(&root.join(OUTPUT)).unwrap()).unwrap();
    let llms = crate::read(&root.join(LLMS)).unwrap();
    let directory = &llms[directory_start(&llms)..];
    assert_eq!(examples.len(), committed.len());
    for entry in &examples {
        let sentence = entry.sentence.as_deref().expect("worked example sentence");
        let got = committed.get(&entry.key).and_then(Value::as_str);
        assert_eq!(got, Some(sentence));
        let needle = format!("]({}): ", entry.url);
        let at = directory.find(&needle).expect("llms.txt directory entry");
        let end = directory[at..]
            .find('\n')
            .map_or(directory.len(), |n| at + n);
        let line = &directory[at..end];
        let suffix = format!(" {sentence}");
        assert!(
            line.ends_with(&suffix),
            "{}: missing worked example",
            entry.key
        );
        let description = &line[..line.len() - suffix.len()];
        let opener: String = sentence.chars().take(25).collect();
        assert!(
            opener.len() < 25 || !description.contains(&opener),
            "{}",
            entry.key
        );
        let rel = entry.url.strip_prefix("https://duguid.com.au/").unwrap();
        let index_txt = crate::read(&root.join(format!("{rel}index.txt"))).unwrap();
        assert!(
            index_txt.contains("## Worked example") && index_txt.contains(sentence),
            "{rel}"
        );
    }
}
