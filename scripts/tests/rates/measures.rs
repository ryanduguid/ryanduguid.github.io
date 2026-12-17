// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

#[test]
fn announced_measures_classification_and_errors_are_enforced() {
    let site = tempfile::tempdir().unwrap();
    let rate_dir = site.path().join("rates/car-limit");
    let ann_dir = site.path().join("rates/announced-not-yet-law");
    std::fs::create_dir_all(&rate_dir).unwrap();
    std::fs::create_dir_all(&ann_dir).unwrap();
    std::fs::write(
        rate_dir.join("car-limit.csv"),
        "income_year,car_limit,source_url,checked_at\n2026-27,69883,https://www.ato.gov.au/x,2026-11-13\n",
    )
    .unwrap();
    let csv_path = ann_dir.join("announced-measures.csv");

    let header = "measure,announced_in,start,status,legislation,royal_assent,ato_measure_url,checked_at,status_source_url,review_scope,application_note,bill_stage,stage_date,stage_source_url";
    check_valid_measures(site.path(), &csv_path, header);
    for (bad_csv, expected) in bad_measures(header).chain(unverified_stages(header)) {
        std::fs::write(&csv_path, &bad_csv).unwrap();
        let err = rates_json::build(site.path()).unwrap_err();
        assert!(err.contains(expected), "{expected}: {err}");
    }
}

fn check_valid_measures(site: &Path, csv_path: &Path, header: &str) {
    // Both APH and Treasury consultation produce "announced"; Act or registered instrument on legislation.gov.au produces "legislated".
    std::fs::write(
        csv_path,
        format!(
            "{header}\n\
             Measure A,Budget 2026-27,1 July 2027,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,Consult,2026-10-15,https://consult.treasury.gov.au/c2026-1\n\
             Measure B,Budget 2026-27,1 July 2027,ATO-reported bill,Bill 2026,,,2026-11-20,https://www.ato.gov.au/a,scope,note,Before Senate,2026-11-16,https://www.aph.gov.au/b1\n\
             Measure C,Budget 2026-27,1 July 2026,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,\"Act No. 86 of 2026, Royal Assent 15 September 2026\",2026-09-15,https://www.legislation.gov.au/C2026A00086/latest/text\n\
             Measure D,MYEFO 2025-26,1 July 2025,ATO-reported legislation: earlier application,Instrument,,,2026-11-13,https://www.ato.gov.au/a,scope,note,\"Other;  F2026L00831, registered 26 June 2026 \",2026-06-26,https://www.legislation.gov.au/F2026L00831/latest/\n"
        ),
    )
    .unwrap();
    let doc = pyjson::loads(&rates_json::build(site).unwrap()).unwrap();
    let Some(Json::Array(rows)) = doc.get("announced_measures").and_then(|m| m.get("rows")) else {
        panic!("expected announced_measures.rows");
    };
    assert_eq!(
        rows[0].get("status").and_then(Json::as_str),
        Some("announced")
    );
    assert_eq!(
        rows[1].get("status").and_then(Json::as_str),
        Some("announced")
    );
    assert_eq!(
        rows[2].get("status").and_then(Json::as_str),
        Some("legislated")
    );
    assert_eq!(
        rows[3].get("status").and_then(Json::as_str),
        Some("legislated")
    );
    assert_eq!(
        rows[2].get("ato_status").and_then(Json::as_str),
        Some("TBD")
    );
}

fn bad_measures(header: &str) -> impl Iterator<Item = (String, &'static str)> {
    [
        (format!("{header}\n"), "no rows"),
        (
            "measure,announced_in\nM,B\n".to_owned(),
            "missing column status",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,\"Act No. 86, Royal Assent\",2026-09-15,https://www.legislation.gov.au/Details/other\n"
            ),
            "needs Act or legislative instrument",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,Consultation open,2026-09-15,https://www.legislation.gov.au/C2026A00086/latest/text\n"
            ),
            "needs Royal Assent or registered enactment evidence",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,\"Act No. 86 of 2026, Royal Assent 15 September 2026\",,https://www.legislation.gov.au/C2026A00086/latest/text\n"
            ),
            "needs YYYY-MM-DD stage_date",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,\"Act No. 86 of 2026, Royal Assent 15 September 2026\",2026-02-29,https://www.legislation.gov.au/C2026A00086/latest/text\n"
            ),
            "needs YYYY-MM-DD stage_date",
        ),
        (
            format!(
                "{header}\nM,B,S,ATO-reported legislation: earlier,Act,,,2026-11-13,https://www.ato.gov.au/a,scope,note,Stage,2026-11-13,https://www.aph.gov.au/x\n"
            ),
            "ATO-reported legislation requires legislation.gov.au",
        ),
        (
            format!(
                "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,No bill,,https://example.com/x\n"
            ),
            "unsupported stage_source_url",
        ),
    ]
    .into_iter()
}

fn unverified_stages(header: &str) -> impl Iterator<Item = (String, &'static str)> {
    [
            "Awaiting Royal Assent",
            "Passed both Houses; awaiting Royal Assent",
            "unregistered 26 June 2026",
            "F2026L00831 not registered 26 June 2026",
            "\"Act No. 86 of 2026, Royal Assent not yet given\"",
            "\"Act No. 86 of 2026, Royal Assent 15 Septober 2026\"",
            "\"Other;\u{85}Act No. 86 of 2026, Royal Assent 15 September 2026\"",
            "\"Other;\u{feff}Act No. 86 of 2026, Royal Assent 15 September 2026\"",
        ]
        .map(|stage| {
            (
                format!(
                    "{header}\nM,B,S,TBD,,,,2026-11-20,https://www.ato.gov.au/a,scope,note,{stage},2026-09-15,https://www.legislation.gov.au/C2026A00086/latest/text\n"
                ),
                "needs Royal Assent or registered enactment evidence",
            )
        }).into_iter()
}
