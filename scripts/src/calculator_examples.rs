// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The worked example each calculator page states in its own section and its `llms.txt`
//! entry repeats: one sentence a calculator's boundary cases declare as a template,
//! with every amount, date and year read from the first case's call and result, or
//! from the date the calculator's rates were checked. The
//! Node suites run the calculator on that call, fail when its result differs from the
//! case and check that the form opens on it, so each figure is the calculator's own
//! output for the inputs the page shows on arrival.
use crate::pyargs::{Parsed, Parser};
use serde_json::{Map, Value};
use std::path::Path;

/// Each boundary case file and the section its pages sit under.
const SECTIONS: [(&str, &str); 2] = [
    ("_data/calculator_cases.json", "business-calculators"),
    ("_data/individual_tax_cases.json", "individual-tax"),
];
const OUTPUT: &str = "_data/calculator_examples.json";
const LLMS: &str = "llms.txt";
const SITE: &str = "https://duguid.com.au/tools/";

type Result<T> = std::result::Result<T, String>;

enum Piece {
    Text(String),
    Cents(i64),
}

/// `call.0.year` in a case: object keys and array positions, separated by dots.
fn lookup<'a>(case: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.').try_fold(case, |value, key| match value {
        Value::Array(items) => items.get(key.parse::<usize>().ok()?),
        _ => value.get(key),
    })
}

/// A value as the sentence states it: a number or decimal string is money, an ISO
/// date is a long date and other text is copied. `plain` copies a number as it is.
/// An empty value, or an amount finer than a cent, has nothing true to state.
fn piece(value: &Value, plain: bool) -> Option<Piece> {
    let text = match value {
        Value::Number(number) => number.to_string(),
        Value::String(text) if !text.trim().is_empty() => text.clone(),
        _ => return None,
    };
    if plain {
        return Some(Piece::Text(text));
    }
    match decimal(&text) {
        Some(parts) => cents(parts).map(Piece::Cents),
        None if value.is_number() => None,
        None => Some(Piece::Text(match text.parse::<jiff::civil::Date>() {
            Ok(date) => date.strftime("%-d %B %Y").to_string(),
            Err(_) => text,
        })),
    }
}

/// `-1087.7` as its sign, whole digits and fraction digits; `None` for other text.
fn decimal(text: &str) -> Option<(bool, &str, &str)> {
    let (negative, digits) = text.strip_prefix('-').map_or((false, text), |d| (true, d));
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
    let all_digits = |part: &str| part.bytes().all(|b| b.is_ascii_digit());
    let fraction_ok = !digits.contains('.') || !fraction.is_empty();
    (!whole.is_empty() && all_digits(whole) && all_digits(fraction) && fraction_ok)
        .then_some((negative, whole, fraction))
}

/// Whole cents, exactly: `None` past 2 decimal places or beyond `i64`.
fn cents((negative, whole, fraction): (bool, &str, &str)) -> Option<i64> {
    if fraction.len() > 2 {
        return None;
    }
    let part = format!("{fraction:0<2}").parse::<i64>().ok()?;
    let cents = whole
        .parse::<i64>()
        .ok()?
        .checked_mul(100)?
        .checked_add(part)?;
    Some(if negative { -cents } else { cents })
}

/// `$1,087.70`, or `$1,088` style whole dollars when no amount in the sentence has cents;
/// a negative amount in brackets, `($1,234.50)`.
fn money(cents: i64, show_cents: bool) -> String {
    let whole = (cents.unsigned_abs() / 100).to_string();
    let mut grouped = String::new();
    for (index, digit) in whole.chars().enumerate() {
        if index > 0 && (whole.len() - index).is_multiple_of(3) {
            grouped.push(',');
        }
        grouped.push(digit);
    }
    let amount = match show_cents {
        true => format!("${grouped}.{:02}", cents.unsigned_abs() % 100),
        false => format!("${grouped}"),
    };
    match cents < 0 {
        true => format!("({amount})"),
        false => amount,
    }
}

/// The words after which typed text may number a provision, form label, Act or
/// category: `Division 7A`, `section 12(3)`, `label 1E`, `ITAA 1997`, `type 1`.
const REFERENCES: [&str; 12] = [
    "Division",
    "Subdivision",
    "section",
    "subsection",
    "paragraph",
    "subparagraph",
    "Schedule",
    "Part",
    "label",
    "ITAA",
    "type",
    "Type",
];

const CURRENCY: &[char] = &['$', '＄', '﹩', '€', '£', '¥'];

/// Cardinal words that state a figure when a unit follows: `twenty-five per cent`.
/// Without a unit they stay text, as in `averaged over three years`.
const NUMBER_WORDS: [&str; 32] = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
    "twenty",
    "thirty",
    "forty",
    "fifty",
    "sixty",
    "seventy",
    "eighty",
    "ninety",
    "hundred",
    "thousand",
    "million",
    "billion",
];
const UNITS: [&str; 6] = ["percent", "%", "dollar", "dollars", "cent", "cents"];

/// Text typed outside a placeholder may hold no currency sign, no digit in any script
/// and no number word before a unit, except in a reference: a word after one of
/// `REFERENCES` that starts with an ASCII digit and holds only ASCII letters, digits,
/// brackets and hyphens.
fn typed(text: &str) -> Result<Piece> {
    let words: Vec<&str> = text.split_whitespace().collect();
    let core = |at: usize| {
        words.get(at).map_or(String::new(), |w| {
            w.trim_end_matches([',', '.', ';', ':']).to_lowercase()
        })
    };
    let mut before = "";
    for (at, word) in words.iter().enumerate() {
        let here = word.trim_end_matches([',', '.', ';', ':']);
        let reference = REFERENCES.contains(&before)
            && here.starts_with(|c: char| c.is_ascii_digit())
            && here
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "()-".contains(c));
        let lower = core(at);
        let (count, percent) = lower
            .strip_suffix('%')
            .map_or((lower.as_str(), false), |c| (c, true));
        let unit = percent
            || UNITS.contains(&core(at + 1).as_str())
            || (core(at + 1) == "per" && core(at + 2) == "cent");
        let spelt = unit && count.split('-').any(|part| NUMBER_WORDS.contains(&part));
        if word.contains(CURRENCY) || (word.contains(char::is_numeric) && !reference) || spelt {
            return Err(format!("types a figure outside a placeholder: {text:?}"));
        }
        before = word;
    }
    Ok(Piece::Text(text.to_owned()))
}

/// `{path=expected:words}` states `words`, typed, when the case holds `expected` at
/// `path`, and fails otherwise, so an assumption the sentence names stays the case's.
fn condition(value: &Value, expected: &str, words: &str) -> Result<Piece> {
    let held = match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    };
    match held == expected {
        true => typed(words),
        false => Err(format!("expects {expected} but the case holds {held}")),
    }
}

/// Fill `{path}`, `{path|n}` and `{path=expected:words}` from the case: only its
/// `call.` and `result.` paths and the calculator's `checked` date, never its
/// hand-written title, input or output. Amounts show cents only when one does.
fn render(template: &str, case: &Value) -> Result<String> {
    let (mut pieces, mut figure) = (Vec::new(), false);
    let mut rest = template;
    while let Some(start) = rest.find('{') {
        pieces.push(typed(&rest[..start])?);
        let end = start + rest[start..].find('}').ok_or("has an unclosed {")?;
        let field = &rest[start + 1..end];
        let (path, claim) = field
            .split_once('=')
            .map_or((field, None), |(p, c)| (p, Some(c)));
        let (path, plain) = path.strip_suffix("|n").map_or((path, false), |p| (p, true));
        if !(path == "checked" || path.starts_with("call.") || path.starts_with("result.")) {
            return Err(format!(
                "reads {{{field}}}: only call., result. and checked are filled"
            ));
        }
        let value = lookup(case, path).ok_or(format!("has no case value for {{{field}}}"))?;
        pieces.push(match claim {
            Some(claim) => {
                let (expected, words) = claim.split_once(':').ok_or(format!(
                    "has no words after the expected value in {{{field}}}"
                ))?;
                condition(value, expected, words).map_err(|e| format!("{{{field}}} {e}"))?
            }
            None => {
                figure = true;
                piece(value, plain).ok_or(format!("cannot state {{{field}}}"))?
            }
        });
        rest = &rest[end + 1..];
    }
    pieces.push(typed(rest)?);
    if !figure {
        return Err("states no figure from its case".to_owned());
    }
    let show_cents = pieces
        .iter()
        .any(|p| matches!(p, Piece::Cents(c) if c % 100 != 0));
    let sentence: String = pieces
        .into_iter()
        .map(|p| match p {
            Piece::Text(text) => text,
            Piece::Cents(c) => money(c, show_cents),
        })
        .collect();
    match sentence.contains(char::is_control) {
        true => Err(format!("holds a control character: {sentence:?}")),
        false => Ok(sentence),
    }
}

/// A calculator's key, page address and, when it declares one, its rendered sentence.
struct Example {
    key: String,
    url: String,
    sentence: Option<String>,
}

/// Every calculator in the case files, and a failure for each example that cannot render.
fn collect(root: &Path) -> Result<(Vec<Example>, Vec<String>)> {
    let (mut examples, mut failures) = (Vec::new(), Vec::new());
    for (rel, section) in SECTIONS {
        let cases: Map<String, Value> = serde_json::from_str(&crate::read(&root.join(rel))?)
            .map_err(|e| format!("{rel}: {e}"))?;
        for (key, calculator) in cases {
            let url = format!("{SITE}{section}/{key}/");
            let Some(example) = calculator.get("example") else {
                examples.push(Example {
                    key,
                    url,
                    sentence: None,
                });
                continue;
            };
            let mut case = calculator["rows"][0].clone();
            if let (Some(row), Some(checked)) = (case.as_object_mut(), calculator.get("checked")) {
                row.insert("checked".to_owned(), checked.clone());
            }
            let rendered = match example.as_str() {
                Some(text) => render(text, &case),
                None => Err("is not a template string".to_owned()),
            };
            match rendered {
                Ok(sentence) => examples.push(Example {
                    key,
                    url,
                    sentence: Some(sentence),
                }),
                Err(error) => failures.push(format!("{rel}: {key}: worked example {error}")),
            }
        }
    }
    Ok((examples, failures))
}

/// Replace the worked example that ends the one `llms.txt` entry for `url`: `old`, or
/// `new` itself, is removed before `new` is added. False when no entry links to `url`;
/// an error when 2 entries do, or when text follows the example in its entry.
fn set_note(llms: &mut String, url: &str, old: Option<&str>, new: Option<&str>) -> Result<bool> {
    let link = format!("]({url}): ");
    let Some(at) = llms.find(&link) else {
        return Ok(false);
    };
    if llms[at + link.len()..].contains(&link) {
        return Err(format!("more than one entry links to {url}"));
    }
    let end = llms[at..].find('\n').map_or(llms.len(), |n| at + n);
    let entry = &llms[at..end];
    let sentences = [old, new].into_iter().flatten().map(|s| format!(" {s}"));
    let (ending, inside): (Vec<String>, Vec<String>) =
        sentences.partition(|sentence| entry.ends_with(sentence.as_str()));
    if ending.is_empty()
        && inside
            .iter()
            .any(|sentence| entry.contains(sentence.as_str()))
    {
        return Err(format!(
            "text follows the worked example in the entry for {url}"
        ));
    }
    let start = ending.first().map_or(end, |sentence| end - sentence.len());
    llms.replace_range(
        start..end,
        &new.map(|s| format!(" {s}")).unwrap_or_default(),
    );
    Ok(true)
}

const PARSER: Parser = Parser {
    prog: "site-tools build_calculator_examples",
    usage: include_str!("help/build_calculator_examples.usage"),
    help: include_str!("help/build_calculator_examples.txt"),
    flags: &["--write", "--check"],
    exclusive: &["--write", "--check"],
    required: true,
};

/// What the case files make of the data file and `llms.txt`, and what stops them.
struct Outputs {
    sentences: Map<String, Value>,
    llms: String,
    failures: Vec<String>,
    calculators: usize,
}

fn outputs(root: &Path) -> Result<Outputs> {
    let (examples, mut failures) = collect(root)?;
    let data = root.join(OUTPUT);
    let old: Map<String, Value> = if data.is_file() {
        serde_json::from_str(&crate::read(&data)?).map_err(|e| format!("{OUTPUT}: {e}"))?
    } else {
        Map::new()
    };
    let mut llms = crate::read(&root.join(LLMS))?;
    let mut sentences = Map::new();
    for example in &examples {
        let old = old.get(&example.key).and_then(Value::as_str);
        let new = example.sentence.as_deref();
        match set_note(&mut llms, &example.url, old, new) {
            Ok(false) if new.is_some() => {
                failures.push(format!("{LLMS}: no entry links to {}", example.url));
            }
            Err(error) => failures.push(format!("{LLMS}: {error}")),
            Ok(_) => {}
        }
        if let Some(sentence) = new {
            sentences.insert(example.key.clone(), sentence.into());
        }
    }
    Ok(Outputs {
        sentences,
        llms,
        failures,
        calculators: examples.len(),
    })
}

pub fn run(root: &Path, args: &[String]) -> Result<u8> {
    let write = match PARSER.parse(args) {
        Parsed::Flags(flags) => flags.contains(&"--write"),
        Parsed::Exit(code) => return Ok(code),
    };
    let say = |text: &str| crate::print_text(text, false).map_err(|e| e.to_string());
    let Outputs {
        sentences,
        llms,
        failures,
        calculators,
    } = outputs(root)?;
    for failure in &failures {
        say(&format!("{failure}\n"))?;
    }
    if !failures.is_empty() {
        return Ok(1);
    }
    let json = serde_json::to_string_pretty(&sentences).map_err(|e| e.to_string())? + "\n";
    let files = [(OUTPUT, json), (LLMS, llms)];
    if write {
        for (rel, text) in &files {
            std::fs::write(root.join(rel), text).map_err(|e| format!("{rel}: {e}"))?;
        }
        say(&format!(
            "Wrote {} calculator worked examples\n",
            sentences.len()
        ))?;
        return Ok(0);
    }
    for (rel, text) in &files {
        let path = root.join(rel);
        if !path.is_file() || crate::read(&path)? != *text {
            say(&format!(
                "{rel} differs: run site-tools build_calculator_examples --write\n"
            ))?;
            return Ok(1);
        }
    }
    let count = sentences.len();
    say(&format!(
        "{count} of {calculators} calculators state a worked example from their boundary cases\n"
    ))?;
    Ok(0)
}

#[cfg(test)]
mod tests {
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
                "rows": [{"call": ["110"], "result": {"gst": 10}}]}});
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

    const GST: &str = "- [GST calculator](https://duguid.com.au/tools/business-calculators/gst/): Work out GST.\n";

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
        let longer = "- [GST adjustments](https://duguid.com.au/tools/business-calculators/gst/x/): Other.\n";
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
}
