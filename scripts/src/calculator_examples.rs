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
const SECTIONS: [(&str, &str); 3] = [
    ("_data/calculator_cases.json", "business-calculators"),
    ("_data/individual_tax_cases.json", "individual-tax"),
    ("_data/tool_calculator_cases.json", ""),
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

/// A fraction such as `0.045` as the percentage it is, `4.5%`, moving the point exactly;
/// `None` for a negative amount or other text.
fn percent(value: &Value) -> Option<Piece> {
    let text = match value {
        Value::Number(number) => number.to_string(),
        Value::String(text) => text.clone(),
        _ => return None,
    };
    let (false, whole, fraction) = decimal(&text)? else {
        return None;
    };
    let fraction = format!("{fraction:0<2}");
    let (hundredths, rest) = fraction.split_at(2);
    let whole = format!("{whole}{hundredths}");
    let whole = match whole.trim_start_matches('0') {
        "" => "0",
        digits => digits,
    };
    Some(Piece::Text(match rest.trim_end_matches('0') {
        "" => format!("{whole}%"),
        rest => format!("{whole}.{rest}%"),
    }))
}

/// The income year, 1 July to 30 June, that holds an ISO date: `2026-11-19` is `2026-27`.
fn income_year(value: &Value) -> Option<Piece> {
    let date = value.as_str()?.parse::<jiff::civil::Date>().ok()?;
    let start = date.year() - i16::from(date.month() < 7);
    Some(Piece::Text(format!("{start}-{:02}", (start + 1) % 100)))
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

/// A Federal Register of Legislation id such as `F2017L01274`: a capital, the year, a
/// capital and 5 digits.
fn register_id(word: &str) -> bool {
    let b = word.as_bytes();
    b.len() == 11
        && b[0].is_ascii_uppercase()
        && b[5].is_ascii_uppercase()
        && b[1..5].iter().chain(&b[6..]).all(u8::is_ascii_digit)
}

/// Text typed outside a placeholder may hold none of `CURRENCY`, no `char::is_numeric`
/// and no number word before a unit, except in a reference: a word after one of
/// `REFERENCES` that starts with an ASCII digit and holds only ASCII letters, digits,
/// brackets and hyphens, or a Federal Register of Legislation id.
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
        let reference = (REFERENCES.contains(&before)
            && here.starts_with(|c: char| c.is_ascii_digit())
            && here
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "()-".contains(c)))
            || register_id(here.trim_start_matches('(').trim_end_matches(')'));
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
/// `true`, `false` and `null` match only those JSON values, never the text `"true"`.
fn condition(value: &Value, expected: &str, words: &str) -> Result<Piece> {
    if words.trim().is_empty() {
        return Err("has no words to state".to_owned());
    }
    let held = match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    };
    let literal = matches!(expected, "true" | "false" | "null");
    match held == expected && !(literal && value.is_string()) {
        true => typed(words),
        false => Err(format!("expects {expected} but the case holds {value}")),
    }
}

/// `{path<0:words}` states `words`, typed, when the case holds a negative amount at
/// `path`, so a bracketed amount can say it is a loss and stays one.
fn negative(value: &Value, words: &str) -> Result<Piece> {
    if words.trim().is_empty() {
        return Err("has no words to state".to_owned());
    }
    match piece(value, false) {
        Some(Piece::Cents(cents)) if cents < 0 => typed(words),
        _ => Err(format!(
            "expects a negative amount but the case holds {value}"
        )),
    }
}

/// Fill `{path}`, `{path|n}`, `{path|%}`, `{checked|fy}`, `{path=expected:words}` and
/// `{path<0:words}` from the case: only its
/// `call.` and `result.` paths and the calculator's `checked` date, never its
/// hand-written title, input or output. Amounts show cents only when one does.
fn render(template: &str, case: &Value) -> Result<String> {
    let (mut pieces, mut figure) = (Vec::new(), false);
    let mut rest = template;
    while let Some(start) = rest.find('{') {
        pieces.push(typed(&rest[..start])?);
        let end = start + rest[start..].find('}').ok_or("has an unclosed {")?;
        let field = &rest[start + 1..end];
        if field.contains('{') {
            return Err(format!("opens a brace inside {{{field}}}"));
        }
        let (path, claim) = field
            .split_once('=')
            .map_or((field, None), |(p, c)| (p, Some(c)));
        let (path, sign) = path
            .split_once("<0:")
            .map_or((path, None), |(p, w)| (p, Some(w)));
        if claim.is_some() && sign.is_some() {
            return Err(format!("holds both <0: and = in {{{field}}}"));
        }
        let (path, form) = ["|n", "|%", "|fy"]
            .into_iter()
            .find_map(|f| path.strip_suffix(f).map(|p| (p, f)))
            .unwrap_or((path, ""));
        if !(path == "checked" || path.starts_with("call.") || path.starts_with("result.")) {
            return Err(format!(
                "reads {{{field}}}: only call., result. and checked are filled"
            ));
        }
        let value = lookup(case, path).ok_or(format!("has no case value for {{{field}}}"))?;
        if path == "checked"
            && value
                .as_str()
                .and_then(|t| {
                    let date = t.parse::<jiff::civil::Date>().ok()?;
                    (date.to_string() == t).then_some(date)
                })
                .is_none()
        {
            return Err(format!("cannot state {{{field}}}: {value} is not a date"));
        }
        pieces.push(match (claim, sign) {
            (Some(claim), _) => {
                let (expected, words) = claim.split_once(':').ok_or(format!(
                    "has no words after the expected value in {{{field}}}"
                ))?;
                condition(value, expected, words).map_err(|e| format!("{{{field}}} {e}"))?
            }
            (None, Some(words)) => {
                negative(value, words).map_err(|e| format!("{{{field}}} {e}"))?
            }
            (None, None) => {
                figure = true;
                match form {
                    "|%" => percent(value),
                    "|fy" if path == "checked" => income_year(value),
                    "|fy" => None,
                    _ => piece(value, form == "|n"),
                }
                .ok_or(format!("cannot state {{{field}}}"))?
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

/// One calculator's worked example rendered from its first boundary case.
fn collect_example(
    rel: &str,
    url: String,
    key: String,
    calculator: &Value,
) -> std::result::Result<Example, String> {
    let Some(example) = calculator.get("example") else {
        return Ok(Example {
            key,
            url,
            sentence: None,
        });
    };
    let mut case = calculator["rows"][0].clone();
    if let Some(row) = case.as_object_mut() {
        row.remove("checked");
        if let Some(checked) = calculator.get("checked") {
            row.insert("checked".to_owned(), checked.clone());
        }
    }
    let rendered = match example.as_str() {
        Some(text) => render(text, &case),
        None => Err("is not a template string".to_owned()),
    };
    match rendered {
        Ok(sentence) => Ok(Example {
            key,
            url,
            sentence: Some(sentence),
        }),
        Err(error) => Err(format!("{rel}: {key}: worked example {error}")),
    }
}

/// Every calculator in the case files, and a failure for each example that cannot render.
fn collect(root: &Path) -> Result<(Vec<Example>, Vec<String>)> {
    let (mut examples, mut failures, mut seen) =
        (Vec::new(), Vec::new(), std::collections::HashSet::new());
    for (rel, section) in SECTIONS {
        let section = section.trim_matches('/');
        let cases: Map<String, Value> = serde_json::from_str(&crate::read(&root.join(rel))?)
            .map_err(|e| format!("{rel}: {e}"))?;
        for (key, calculator) in cases {
            if !seen.insert(key.clone()) {
                failures.push(format!("{rel}: {key}: duplicate calculator key"));
                continue;
            }
            let url = if section.is_empty() {
                format!("{SITE}{key}/")
            } else {
                format!("{SITE}{section}/{key}/")
            };
            match collect_example(rel, url, key, &calculator) {
                Ok(entry) => examples.push(entry),
                Err(failure) => failures.push(failure),
            }
        }
    }
    Ok((examples, failures))
}

/// Replace the worked example that ends the one `llms.txt` entry for `url`: `old`, or
/// `new` itself, is removed before `new` is added. False when no entry links to `url`;
/// an error when 2 entries do, or when text follows the example in its entry.
fn directory_start(llms: &str) -> usize {
    let routes = if llms.starts_with("## Choose a route\n") {
        0
    } else if let Some(at) = llms.find("\n## Choose a route\n") {
        at + 1
    } else {
        return 0;
    };
    let rest = &llms[routes..];
    rest.find("\n## ").map_or(llms.len(), |next| routes + next)
}

fn set_note(llms: &mut String, url: &str, old: Option<&str>, new: Option<&str>) -> Result<bool> {
    let link = format!("]({url}): ");
    let base = directory_start(llms);
    let Some(offset) = llms[base..].find(&link) else {
        return Ok(false);
    };
    let at = base + offset;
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
mod tests;
