// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! The worked example each calculator page states under its lead and its `llms.txt`
//! entry repeats: one sentence a calculator's boundary cases declare as a template,
//! with every figure, date and year read from the named case's call and result. The
//! Node suites run the calculator on that call and fail when its result differs from
//! the case, so each figure is the calculator's own output.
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
const USAGE: &str = include_str!("help/build_calculator_examples.usage");
const HELP: &str = include_str!("help/build_calculator_examples.txt");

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

/// A value as the sentence states it: a number or numeric string is money, an ISO
/// date is a long date and other text is copied. `plain` copies a number as it is.
fn piece(value: &Value, plain: bool) -> Option<Piece> {
    let text = match value {
        Value::Number(number) if plain => return Some(Piece::Text(number.to_string())),
        Value::Number(number) => return number.as_f64().map(cents),
        Value::String(text) => text,
        _ => return None,
    };
    if plain {
        return Some(Piece::Text(text.clone()));
    }
    let numeric = text
        .bytes()
        .all(|b| b.is_ascii_digit() || b == b'.' || b == b'-');
    if let (true, Ok(amount)) = (numeric, text.parse::<f64>()) {
        return Some(cents(amount));
    }
    Some(Piece::Text(match text.parse::<jiff::civil::Date>() {
        Ok(date) => date.strftime("%-d %B %Y").to_string(),
        Err(_) => text.clone(),
    }))
}

fn cents(amount: f64) -> Piece {
    Piece::Cents((amount * 100.0).round() as i64)
}

/// `$1,087.70`, or `$1,088` style whole dollars when no amount in the sentence has cents.
fn money(cents: i64, show_cents: bool) -> String {
    let whole = (cents.abs() / 100).to_string();
    let mut grouped = String::new();
    for (index, digit) in whole.chars().enumerate() {
        if index > 0 && (whole.len() - index) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(digit);
    }
    let sign = if cents < 0 { "-" } else { "" };
    match show_cents {
        true => format!("{sign}${grouped}.{:02}", cents.abs() % 100),
        false => format!("{sign}${grouped}"),
    }
}

/// Fill `{path}` and `{path|n}` from the case. Amounts show cents only when one does.
pub fn render(template: &str, case: &Value) -> Result<String> {
    let mut pieces = Vec::new();
    let mut rest = template;
    while let Some(start) = rest.find('{') {
        pieces.push(Piece::Text(rest[..start].to_owned()));
        let end = start + rest[start..].find('}').ok_or("has an unclosed {")?;
        let field = &rest[start + 1..end];
        let (path, plain) = field
            .strip_suffix("|n")
            .map_or((field, false), |p| (p, true));
        let value = lookup(case, path).ok_or(format!("has no case value for {{{field}}}"))?;
        pieces.push(piece(value, plain).ok_or(format!("cannot state {{{field}}}"))?);
        rest = &rest[end + 1..];
    }
    pieces.push(Piece::Text(rest.to_owned()));
    let show_cents = pieces
        .iter()
        .any(|p| matches!(p, Piece::Cents(c) if c % 100 != 0));
    Ok(pieces
        .into_iter()
        .map(|p| match p {
            Piece::Text(text) => text,
            Piece::Cents(c) => money(c, show_cents),
        })
        .collect())
}

/// A calculator's key, page address and, when it declares one, its rendered sentence.
pub struct Example {
    pub key: String,
    pub url: String,
    pub sentence: Option<String>,
}

/// Every calculator in the case files, and a failure for each example that cannot render.
pub fn collect(root: &Path) -> Result<(Vec<Example>, Vec<String>)> {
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
            let named = &example["case"];
            let case = calculator["rows"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|row| {
                    named.is_string() && row["case"] == *named && row.get("refused").is_none()
                });
            let rendered = match (case, example["text"].as_str()) {
                (Some(case), Some(text)) => render(text, case),
                _ => Err("names no boundary case with a result".to_owned()),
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

/// Replace the trailing worked example of the `llms.txt` entry for `url`: `old`, or
/// `new` itself, is removed before `new` is added. False when no entry links to `url`.
fn set_note(llms: &mut String, url: &str, old: Option<&str>, new: Option<&str>) -> bool {
    let Some(at) = llms.find(&format!("]({url}): ")) else {
        return false;
    };
    let end = llms[at..].find('\n').map_or(llms.len(), |n| at + n);
    let stale = [old, new]
        .into_iter()
        .flatten()
        .find(|sentence| llms[..end].ends_with(&format!(" {sentence}")));
    let start = stale.map_or(end, |sentence| end - sentence.len() - 1);
    llms.replace_range(
        start..end,
        &new.map(|s| format!(" {s}")).unwrap_or_default(),
    );
    true
}

const PARSER: crate::pyargs::Parser = crate::pyargs::Parser {
    prog: "site-tools build_calculator_examples",
    usage: USAGE,
    help: HELP,
    flags: &["--write", "--check"],
    exclusive: &[],
    required: false,
};

pub fn run(root: &Path, args: &[String]) -> Result<u8> {
    let write = match PARSER.parse(args) {
        crate::pyargs::Parsed::Flags(flags) => flags.contains(&"--write"),
        crate::pyargs::Parsed::Exit(code) => return Ok(code),
    };
    let say = |text: &str| crate::print_text(text, false).map_err(|e| e.to_string());
    let (examples, mut failures) = collect(root)?;
    let data = root.join(OUTPUT);
    let old: Map<String, Value> = match data.is_file() {
        true => serde_json::from_str(&crate::read(&data)?).map_err(|e| format!("{OUTPUT}: {e}"))?,
        false => Map::new(),
    };
    let mut llms = crate::read(&root.join(LLMS))?;
    let mut sentences = Map::new();
    for example in &examples {
        let old = old.get(&example.key).and_then(Value::as_str);
        let new = example.sentence.as_deref();
        if !set_note(&mut llms, &example.url, old, new) && new.is_some() {
            failures.push(format!("{LLMS}: no entry links to {}", example.url));
        }
        if let Some(sentence) = new {
            sentences.insert(example.key.clone(), sentence.into());
        }
    }
    for failure in &failures {
        say(&format!("{failure}\n"))?;
    }
    if !failures.is_empty() {
        return Ok(1);
    }
    let json = serde_json::to_string_pretty(&sentences).map_err(|e| e.to_string())? + "\n";
    let outputs = [(OUTPUT, json), (LLMS, llms)];
    if write {
        for (rel, text) in &outputs {
            std::fs::write(root.join(rel), text).map_err(|e| format!("{rel}: {e}"))?;
        }
        say(&format!(
            "Wrote {} calculator worked examples\n",
            sentences.len()
        ))?;
        return Ok(0);
    }
    for (rel, text) in &outputs {
        let path = root.join(rel);
        if !path.is_file() || crate::read(&path)? != *text {
            say(&format!(
                "{rel} differs: run site-tools build_calculator_examples --write\n"
            ))?;
            return Ok(1);
        }
    }
    say(&format!(
        "{} of {} calculators state a worked example from their boundary cases\n",
        sentences.len(),
        examples.len()
    ))?;
    Ok(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn case() -> Value {
        json!({"case": "Tom", "call": [{"year": "2026-27", "taxable": "90000", "rate": "8.77", "day": "2026-07-30"}],
            "result": {"tax": 17520, "medicare": 1087.7, "days": 14, "loss": -1234.5, "flag": true}})
    }

    #[test]
    fn renders_money_dates_years_and_plain_numbers() {
        let case = case();
        assert_eq!(
            render(
                "A resident on {call.0.taxable} in {call.0.year} pays {result.tax}.",
                &case
            )
            .unwrap(),
            "A resident on $90,000 in 2026-27 pays $17,520."
        );
        assert_eq!(
            render("{result.tax} and {result.medicare} at {call.0.rate|n}% for {result.days|n} days from {call.0.day}, {result.loss}", &case)
                .unwrap(),
            "$17,520.00 and $1,087.70 at 8.77% for 14 days from 30 July 2026, -$1,234.50"
        );
    }

    #[test]
    fn refuses_a_template_the_case_cannot_fill() {
        let case = case();
        assert_eq!(
            render("{result.tax", &case).unwrap_err(),
            "has an unclosed {"
        );
        assert_eq!(
            render("{result.gst}", &case).unwrap_err(),
            "has no case value for {result.gst}"
        );
        assert_eq!(
            render("{call.x}", &case).unwrap_err(),
            "has no case value for {call.x}"
        );
        assert_eq!(
            render("{result.flag}", &case).unwrap_err(),
            "cannot state {result.flag}"
        );
    }

    fn site(business: &Value, llms: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("_data")).unwrap();
        std::fs::write(dir.path().join(SECTIONS[0].0), business.to_string()).unwrap();
        std::fs::write(
            dir.path().join(SECTIONS[1].0),
            json!({"spare": {"rows": []}}).to_string(),
        )
        .unwrap();
        std::fs::write(dir.path().join(LLMS), llms).unwrap();
        dir
    }

    fn args(flag: &str) -> Vec<String> {
        vec![flag.to_owned()]
    }

    const GST: &str = "- [GST calculator](https://duguid.com.au/tools/business-calculators/gst/): Work out GST.\n";

    fn gst(text: &str) -> Value {
        json!({"gst": {"example": {"case": "Round", "text": text},
            "rows": [{"case": "Refused", "refused": "No."}, {"case": "Round", "call": ["110", true], "result": {"gst": 10}}]}})
    }

    #[test]
    fn writes_then_checks_the_sentences_and_their_llms_entries() {
        let dir = site(&gst("{call.0} holds {result.gst} of GST."), GST);
        assert_eq!(run(dir.path(), &args("--check")).unwrap(), 1);
        assert_eq!(run(dir.path(), &args("--write")).unwrap(), 0);
        let llms = std::fs::read_to_string(dir.path().join(LLMS)).unwrap();
        assert!(llms.ends_with("Work out GST. $110 holds $10 of GST.\n"));
        let data = std::fs::read_to_string(dir.path().join(OUTPUT)).unwrap();
        assert_eq!(data, "{\n  \"gst\": \"$110 holds $10 of GST.\"\n}\n");
        assert_eq!(run(dir.path(), &args("--check")).unwrap(), 0);
        // A changed template replaces the old sentence rather than adding a second.
        std::fs::write(
            dir.path().join(SECTIONS[0].0),
            gst("GST on {call.0} is {result.gst}.").to_string(),
        )
        .unwrap();
        assert_eq!(run(dir.path(), &args("--check")).unwrap(), 1);
        assert_eq!(run(dir.path(), &args("--write")).unwrap(), 0);
        let llms = std::fs::read_to_string(dir.path().join(LLMS)).unwrap();
        assert_eq!(llms, GST.replace(".\n", ". GST on $110 is $10.\n"));
        // Removing the example removes its sentence too.
        std::fs::write(
            dir.path().join(SECTIONS[0].0),
            json!({"gst": {"rows": []}}).to_string(),
        )
        .unwrap();
        assert_eq!(run(dir.path(), &args("--write")).unwrap(), 0);
        assert_eq!(std::fs::read_to_string(dir.path().join(LLMS)).unwrap(), GST);
        assert_eq!(run(dir.path(), &args("--help")).unwrap(), 0);
    }

    #[test]
    fn fails_an_example_without_a_case_result_or_an_llms_entry() {
        let bad = json!({"gst": {"example": {"case": "Refused", "text": "x"}, "rows": [{"case": "Refused", "refused": "No."}]},
            "margin": {"example": {"case": "Round", "text": "{result.gst}"}, "rows": [{"case": "Round", "result": {}}]}});
        let dir = site(&bad, GST);
        assert_eq!(run(dir.path(), &args("--check")).unwrap(), 1);
        let (_, failures) = collect(dir.path()).unwrap();
        assert_eq!(
            failures,
            [
                "_data/calculator_cases.json: gst: worked example names no boundary case with a result",
                "_data/calculator_cases.json: margin: worked example has no case value for {result.gst}",
            ]
        );
        let unlisted = site(&gst("{result.gst}"), "# Site\n");
        assert_eq!(run(unlisted.path(), &args("--write")).unwrap(), 1);
        std::fs::write(unlisted.path().join(SECTIONS[0].0), "{").unwrap();
        assert!(
            run(unlisted.path(), &args("--check"))
                .unwrap_err()
                .starts_with("_data/calculator_cases.json: ")
        );
        std::fs::write(unlisted.path().join(SECTIONS[0].0), "{}").unwrap();
        std::fs::write(unlisted.path().join(OUTPUT), "[").unwrap();
        assert!(
            run(unlisted.path(), &args("--check"))
                .unwrap_err()
                .starts_with("_data/calculator_examples.json: ")
        );
    }
}
