// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

#[test]
fn rates_json_schema_validator_catches_rule_and_status_violations() {
    let root = site_root();
    let schema_text = std::fs::read_to_string(root.join(rates_json::RATES_SCHEMA_REL)).unwrap();
    let schema = pyjson::loads(&schema_text).unwrap();
    let valid_doc =
        pyjson::loads(&std::fs::read_to_string(root.join(rates_json::RATES_JSON_REL)).unwrap())
            .unwrap();

    let mut failures = Vec::new();
    rates_json::validate_against_schema(&valid_doc, &schema, &mut failures).unwrap();
    assert_eq!(failures, Vec::<String>::new());

    // Invalid schema $id + type/const/enum/length/pattern/minimum/minItems/required/additionalProperties/allOf checks.
    let mut bad_id_schema = schema.clone();
    *member(&mut bad_id_schema, "$id") = s("https://example.invalid/bad.json");
    let mut f = Vec::new();
    rates_json::validate_against_schema(&valid_doc, &bad_id_schema, &mut f).unwrap();
    assert!(any(&f, "$id must be"), "{f:?}");

    let check = |doc: &Json, expected: &str| {
        let mut f = Vec::new();
        rates_json::validate_against_schema(doc, &schema, &mut f).unwrap();
        assert!(any(&f, expected), "{expected}: {f:?}");
    };

    check_root_rules(&valid_doc, check);
    check_row_rules(&valid_doc, check);
    check_announced_rules(&valid_doc, check);
}

fn check_root_rules(valid_doc: &Json, check: impl Fn(&Json, &str)) {
    // Wrong schema_version (const), type mismatch (Bool instead of Int, String instead of Array).
    let mut d = valid_doc.clone();
    *member(&mut d, "schema_version") = Json::Int(2.into());
    check(&d, "expected 1, got 2");
    *member(&mut d, "schema_version") = Json::Bool(true);
    check(&d, "expected integer, got True");
    *member(&mut d, "tables") = s("not-an-array");
    check(&d, "expected array");
    *member(&mut d, "announced_measures") = s("not-an-object");
    check(&d, "expected object");

    // Empty rows (minItems), integer below minimum, bad date pattern, invalid status enum, missing required, unexpected field.
    let mut d = valid_doc.clone();
    *member(&mut d, "tables") = Json::Array(Vec::new());
    check(&d, "has 0 items, minimum 1");

    let mut d = valid_doc.clone();
    if let Some(Json::Array(checks)) = d.get("checks").cloned() {
        let mut c0 = checks[0].clone();
        *member(&mut c0, "row_count") = Json::Int(0.into());
        *member(&mut d, "checks") = Json::Array(vec![c0]);
    }
    check(&d, "0 is below minimum 1");

    let mut d = valid_doc.clone();
    if let Json::Object(pairs) = &mut d {
        pairs.retain(|(k, _)| k != "announced_measures");
        pairs.push(("extra_root".into(), s("x")));
    }
    check(&d, "missing required field announced_measures");
    check(&d, "unexpected field extra_root");
}

fn check_row_rules(valid_doc: &Json, check: impl Fn(&Json, &str)) {
    // Rate row additionalProperties (must be string) + invalid enum + missing status.
    let mut d = valid_doc.clone();
    if let Some(Json::Array(tables)) = d.get("tables").cloned() {
        let mut t0 = tables[0].clone();
        if let Some(Json::Array(rows)) = t0.get("rows").cloned() {
            let mut r0 = rows[0].clone();
            *member(&mut r0, "status") = s("TBD");
            if let Json::Object(pairs) = &mut r0 {
                pairs.push(("numeric_extra".into(), Json::Int(9.into())));
            }
            *member(&mut t0, "rows") = Json::Array(vec![r0]);
        }
        *member(&mut d, "tables") = Json::Array(vec![t0]);
    }
    check(&d, "not in allowed enum");
    check(&d, "expected string, got 9");
}

fn check_announced_rules(valid_doc: &Json, check: impl Fn(&Json, &str)) {
    // announced_measures: minLength, pattern, and allOf status<->stage_source_url rules in both directions.
    let mut d = valid_doc.clone();
    if let Some(ann) = d.get("announced_measures").cloned() {
        let mut ann = ann;
        if let Some(Json::Array(rows)) = ann.get("rows").cloned() {
            let mut r_leg = rows
                .iter()
                .find(|r| r.get("status").and_then(Json::as_str) == Some("legislated"))
                .unwrap()
                .clone();
            *member(&mut r_leg, "measure") = s("");
            *member(&mut r_leg, "checked_at") = s("bad-date");
            *member(&mut r_leg, "stage_source_url") = s("https://www.aph.gov.au/x");

            let mut r_ann = rows
                .iter()
                .find(|r| r.get("status").and_then(Json::as_str) == Some("announced"))
                .unwrap()
                .clone();
            *member(&mut r_ann, "stage_source_url") =
                s("https://www.legislation.gov.au/C2026A00086/latest/text");

            *member(&mut ann, "rows") = Json::Array(vec![r_leg, r_ann]);
        }
        *member(&mut d, "announced_measures") = ann;
    }
    check(&d, "shorter than minLength 1");
    check(&d, "does not match");
}
#[test]
fn schema_type_and_regex_failures_are_distinct_from_missing_constraints() {
    let valid_doc = pyjson::loads(
        &std::fs::read_to_string(site_root().join(rates_json::RATES_JSON_REL)).unwrap(),
    )
    .unwrap();
    // Unsupported schema type and invalid schema regex return Err; non-object/non-array scalars,
    // arrays without `items` and `allOf` entries without `if`/`then` pass without error.
    let no_items_array_schema = pyjson::loads(
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "array"}"#,
    )
    .unwrap();
    let mut f = Vec::new();
    rates_json::validate_against_schema(&Json::Array(Vec::new()), &no_items_array_schema, &mut f)
        .unwrap();
    let scalar_allof_schema = pyjson::loads(
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "const": true, "allOf": [{}]}"#,
    )
    .unwrap();
    rates_json::validate_against_schema(&Json::Bool(true), &scalar_allof_schema, &mut f).unwrap();
    assert!(f.is_empty(), "{f:?}");

    let bad_type_schema = pyjson::loads(
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "number"}"#,
    )
    .unwrap();
    assert!(rates_json::validate_against_schema(&valid_doc, &bad_type_schema, &mut f).is_err());

    let bad_regex_schema = pyjson::loads(r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "string", "pattern": "["}"#).unwrap();
    assert!(rates_json::validate_against_schema(&s("abc"), &bad_regex_schema, &mut f).is_err());
}

#[test]
fn check_rejects_a_broken_schema_and_reports_missing_measures() {
    let root = site_root();
    let schema_text = std::fs::read_to_string(root.join(rates_json::RATES_SCHEMA_REL)).unwrap();
    // rates_json::check stops with schema failures when committed schema rejects the built file.
    let site = tempfile::tempdir().unwrap();
    let rate_dir = site.path().join("rates/car-limit");
    std::fs::create_dir_all(&rate_dir).unwrap();
    std::fs::write(
        rate_dir.join("car-limit.csv"),
        "income_year,car_limit,source_url,checked_at\n2026-27,69883,https://www.ato.gov.au/x,2026-11-13\n",
    )
    .unwrap();
    std::fs::write(site.path().join(rates_json::RATES_SCHEMA_REL), &schema_text).unwrap();
    let failures = rates_json::check(site.path()).unwrap();
    assert!(
        any(&failures, "missing required field announced_measures"),
        "{failures:?}"
    );
    std::fs::write(site.path().join(rates_json::RATES_SCHEMA_REL), "{bad json").unwrap();
    assert!(rates_json::check(site.path()).is_err());
}

#[test]
fn schema_validator_enforces_enactment_ordinary_allof_and_rejects_unsupported_keywords() {
    let root = site_root();
    let schema_text = std::fs::read_to_string(root.join(rates_json::RATES_SCHEMA_REL)).unwrap();
    let schema = pyjson::loads(&schema_text).unwrap();
    let mut doc =
        pyjson::loads(&std::fs::read_to_string(root.join(rates_json::RATES_JSON_REL)).unwrap())
            .unwrap();

    // Schema rejects a "legislated" row that lacks an Act/instrument URL, enactment evidence or stage_date.
    if let Some(ann) = doc.get("announced_measures").cloned() {
        let mut ann = ann;
        if let Some(Json::Array(rows)) = ann.get("rows").cloned() {
            let mut bad = rows
                .iter()
                .find(|r| r.get("status").and_then(Json::as_str) == Some("legislated"))
                .unwrap()
                .clone();
            *member(&mut bad, "bill_stage") = s("Consultation open");
            *member(&mut bad, "stage_date") = s("");
            *member(&mut bad, "stage_source_url") = s("https://www.legislation.gov.au/other");
            *member(&mut ann, "rows") = Json::Array(vec![bad]);
        }
        *member(&mut doc, "announced_measures") = ann;
    }
    let mut f = Vec::new();
    rates_json::validate_against_schema(&doc, &schema, &mut f).unwrap();
    assert!(
        any(&f, "$.announced_measures.rows[0].stage_source_url"),
        "{f:?}"
    );
    assert!(any(&f, "$.announced_measures.rows[0].bill_stage"), "{f:?}");
    assert!(any(&f, "$.announced_measures.rows[0].stage_date"), "{f:?}");
}

#[test]
fn ordinary_allof_and_unsupported_conditionals() {
    // Ordinary allOf subschemas are enforced.
    let ordinary_allof = pyjson::loads(
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "string", "allOf": [{"minLength": 5}]}"#,
    )
    .unwrap();
    let mut f = Vec::new();
    rates_json::validate_against_schema(&s("abc"), &ordinary_allof, &mut f).unwrap();
    assert!(any(&f, "shorter than minLength 5"), "{f:?}");

    // Unsupported keywords, non-object schema nodes, orphan `if`, and conditional `else` fail closed.
    for bad_schema in [
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "type": "string", "maxLength": 5}"#,
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "items": true}"#,
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "allOf": [{"if": {"type": "string"}}]}"#,
        r#"{"$id": "https://duguid.com.au/rates/rates.schema.json", "allOf": [{"if": {"type": "string"}, "then": {}, "else": {}}]}"#,
    ] {
        let parsed = pyjson::loads(bad_schema).unwrap();
        let mut f = Vec::new();
        let input = if bad_schema.contains("\"items\"") {
            Json::Array(vec![Json::Null])
        } else {
            s("abc")
        };
        assert!(
            rates_json::validate_against_schema(&input, &parsed, &mut f).is_err(),
            "{bad_schema}"
        );
    }
}

#[test]
fn schema_preflight_rejects_unenforced_keywords_and_values_in_unvisited_branches() {
    let id = r#""$id": "https://duguid.com.au/rates/rates.schema.json""#;
    for (body, input) in [
        // Unsupported keywords where the document never reaches them.
        (
            r#""type": "object", "properties": {"absent": {"maxLength": 1}}"#,
            Json::Object(Vec::new()),
        ),
        (
            r#""type": "array", "items": {"maxLength": 1}"#,
            Json::Array(Vec::new()),
        ),
        (
            r#""allOf": [{"if": {"const": "x"}, "then": {"maxLength": 1}}]"#,
            s("abc"),
        ),
        (
            r#""additionalProperties": {"maxLength": 1}"#,
            Json::Object(Vec::new()),
        ),
        // Supported keywords with values the validator does not enforce.
        (r#""type": ["string", "integer"]"#, s("abc")),
        (r#""allOf": {}"#, s("abc")),
        (r#""required": "measure""#, Json::Object(Vec::new())),
        (r#""required": [1]"#, Json::Object(Vec::new())),
        (r#""minLength": "5""#, s("abc")),
        (r#""format": "date-time""#, s("abc")),
        (r#""properties": []"#, Json::Object(Vec::new())),
        (r#""enum": "abc""#, s("abc")),
        (r#""title": 1"#, s("abc")),
        (r#""minLength": -1"#, s("abc")),
        (
            r#""type": "array", "minItems": -1"#,
            Json::Array(Vec::new()),
        ),
        (r#""allOf": []"#, s("abc")),
        (r#""pattern": "[""#, s("abc")),
        (r#""allOf": [{"then": {}}]"#, s("abc")),
    ] {
        let schema = pyjson::loads(&format!("{{{id}, {body}}}")).unwrap();
        let mut f = Vec::new();
        let err = rates_json::validate_against_schema(&input, &schema, &mut f).unwrap_err();
        assert!(err.starts_with('$'), "{body}: {err}");
    }
}

#[test]
fn date_format_enforces_the_calendar() {
    let id = r#""$id": "https://duguid.com.au/rates/rates.schema.json""#;
    // A calendar date passes `format: date`; an impossible one is reported.
    let schema =
        pyjson::loads(&format!(r#"{{{id}, "type": "string", "format": "date"}}"#)).unwrap();
    for (date, failures) in [
        ("2028-02-29", 0),
        ("2026-02-29", 1),
        ("2026-04-31", 1),
        ("2026-99-99", 1),
    ] {
        let mut f = Vec::new();
        rates_json::validate_against_schema(&s(date), &schema, &mut f).unwrap();
        assert_eq!(f.len(), failures, "{date}: {f:?}");
    }
}

#[test]
fn committed_schema_rejects_negated_enactment_and_impossible_dates() {
    let root = site_root();
    let schema_text = std::fs::read_to_string(root.join(rates_json::RATES_SCHEMA_REL)).unwrap();
    let schema = pyjson::loads(&schema_text).unwrap();
    let doc =
        pyjson::loads(&std::fs::read_to_string(root.join(rates_json::RATES_JSON_REL)).unwrap())
            .unwrap();
    let Some(Json::Array(rows)) = doc.get("announced_measures").and_then(|a| a.get("rows")) else {
        panic!("announced_measures.rows");
    };
    let legislated = rows
        .iter()
        .find(|r| r.get("status").and_then(Json::as_str) == Some("legislated"))
        .unwrap()
        .clone();
    let with = |field: &str, value: &str| {
        let mut row = legislated.clone();
        *member(&mut row, field) = s(value);
        let mut d = doc.clone();
        let mut ann = d.get("announced_measures").cloned().unwrap();
        *member(&mut ann, "rows") = Json::Array(vec![row]);
        *member(&mut d, "announced_measures") = ann;
        let mut f = Vec::new();
        rates_json::validate_against_schema(&d, &schema, &mut f).unwrap();
        f
    };
    for stage in [
        "Act No. 59 of 2026, Royal Assent 30 June 2026; F2026L00789 registered 25 June 2026",
        "F2026L00831, registered 26 June 2026; automatically repealed 17 September 2026",
        "Other;  Act No. 86 of 2026, Royal Assent 15 September 2026 ",
    ] {
        assert_eq!(with("bill_stage", stage), Vec::<String>::new(), "{stage}");
    }
    for stage in [
        "Awaiting Royal Assent",
        "unregistered 26 June 2026",
        "Act No. 86 of 2026, Royal Assent not yet given",
        "Other;\u{85}Act No. 86 of 2026, Royal Assent 15 September 2026",
        "Other;\u{feff}Act No. 86 of 2026, Royal Assent 15 September 2026",
    ] {
        assert!(any(&with("bill_stage", stage), "bill_stage"), "{stage}");
    }
    for (field, date) in [("stage_date", "2026-02-29"), ("checked_at", "2026-04-31")] {
        assert!(any(&with(field, date), "is not a calendar date"), "{field}");
    }
}
