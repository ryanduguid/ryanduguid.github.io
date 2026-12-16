// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

const TITLE: &str = "<cite>Treasury Laws Amendment (Making Multinationals Pay Their Fair Share\u{2014}Integrity and Transparency) Act 2024</cite>";
const CROSSED_BLOCK: &str = "<p><cite>A \u{2014} B</p><p>C \u{2013} D</cite></p>";
const CROSSED_VOID: &str = "<cite>A\u{2014}B<hr/>C\u{2013}D</cite>";
const MISMATCHED_CITE: &str = "<cite><em>A\u{2014}B</cite></em>";

#[test]
fn a_dash_passes_only_inside_a_cited_title() {
    use site_tools::check_links::uncited;
    assert_eq!(
        uncited(&format!("<p>See {TITLE}.</p>")),
        "<p>See <cite></cite>.</p>"
    );
    assert_eq!(
        uncited(
            "<cite class=\"act\">A\u{2013}B</cite> and <CITE><a href=\"/act\">C\u{2014}D</a></CITE>"
        ),
        "<cite class=\"act\"></cite> and <CITE><a href=\"/act\"></a></CITE>"
    );
    assert_eq!(
        uncited("ATO\u{2019}s <cite>A\u{2014}B</cite>\r\n<cite>C\u{2013}D</cite>."),
        "ATO\u{2019}s <cite></cite>\r\n<cite></cite>."
    );
    assert_eq!(
        uncited("<cite>Outer \u{2014} <cite>Inner \u{2013} 1</cite> \u{2014} 2</cite>"),
        "<cite><cite></cite></cite>"
    );
    assert_eq!(
        uncited("<cite><em>Part\u{2014}A</em><br>Section\u{2013}1<br/><wbr>end</cite>"),
        "<cite><em></em><br><br/><wbr></cite>"
    );

    let unclosed = "<cite>A \u{2014} b";
    assert_eq!(uncited(unclosed), unclosed);
    let unclosed_before_cited = format!("<p><cite>unclosed \u{2014} prose</p><p>{TITLE}</p>");
    assert_eq!(
        uncited(&unclosed_before_cited),
        "<p><cite>unclosed \u{2014} prose</p><p><cite></cite></p>"
    );
    assert_eq!(uncited(CROSSED_BLOCK), CROSSED_BLOCK);
    let crossed_start_block = "<cite>A\u{2014}B<div>C</div>D\u{2013}E</cite>";
    assert_eq!(uncited(crossed_start_block), crossed_start_block);
    assert_eq!(uncited(CROSSED_VOID), CROSSED_VOID);
    assert_eq!(uncited(MISMATCHED_CITE), MISMATCHED_CITE);
    let misnested_phrasing = "<cite><em>A\u{2014}B<span>C</em></span></cite>";
    assert_eq!(uncited(misnested_phrasing), misnested_phrasing);
    let stray_phrasing_close = "<cite>A\u{2014}B</em></cite>";
    assert_eq!(uncited(stray_phrasing_close), stray_phrasing_close);
    let stray_close = "<p>A \u{2014} B</cite></p>";
    assert_eq!(uncited(stray_close), stray_close);
}

fn citation_pages(root: &Path) -> Vec<PathBuf> {
    let write_page = |name: &str, body: &str| {
        let path = root.join(name);
        std::fs::write(&path, body).unwrap();
        path
    };
    vec![
        write_page(
            "cited.html",
            &format!(
                "<p>Under {TITLE} and <cite><em>Determination</em><br>Part\u{2013}2017</cite>.</p>"
            ),
        ),
        write_page("unquoted.html", "<p>Body prose \u{2014} not cited</p>"),
        write_page("outside.html", &format!("<p>{TITLE} \u{2013} in force</p>")),
        write_page(
            "unmatched.html",
            &format!("<p><cite>Unclosed \u{2014} prose</p><p>{TITLE}</p>"),
        ),
        write_page("crossed.html", CROSSED_BLOCK),
        write_page("crossed-hr.html", CROSSED_VOID),
        write_page("mismatched.html", MISMATCHED_CITE),
        write_page(
            "attr.html",
            "<cite title=\"Title\u{2014}Note\">Official Title</cite>",
        ),
        write_page(
            "cite-comment.html",
            "<cite>Official Title<!-- Draft\u{2014}Note --></cite>",
        ),
        write_page(
            "script.html",
            "<script type=\"application/ld+json\">{\"name\":\"<cite>Fake \u{2014} Act</cite>\"}</script>",
        ),
        write_page(
            "style.html",
            "<style>/* <cite>Fake \u{2014} Act</cite> */</style>",
        ),
        write_page(
            "meta.html",
            "<meta name=\"description\" content=\"<cite>Fake \u{2014} Act</cite>\" />",
        ),
        write_page(
            "comment.html",
            "<!-- <cite> --><p>Body \u{2014} prose</p><!-- </cite> -->",
        ),
    ]
}

#[test]
fn dashes_in_markup_and_malformed_citations_are_reported_by_file() {
    let dir = tempfile::tempdir().unwrap();
    let pages = citation_pages(dir.path());
    let harness = Harness::new(vec![]);
    let results = harness.with(dir.path().to_path_buf(), |c| {
        pages
            .iter()
            .map(|path| c.check_file(path, true).unwrap())
            .collect::<Vec<_>>()
    });
    assert!(results[0].is_empty(), "{:?}", results[0]);
    assert_eq!(results[1], ["unquoted.html: em dash present"]);
    assert_eq!(results[2], ["outside.html: en dash present"]);
    assert_eq!(results[3], ["unmatched.html: em dash present"]);
    assert_eq!(
        results[4],
        [
            "crossed.html: em dash present",
            "crossed.html: en dash present"
        ]
    );
    assert_eq!(
        results[5],
        [
            "crossed-hr.html: em dash present",
            "crossed-hr.html: en dash present"
        ]
    );
    assert_eq!(results[6], ["mismatched.html: em dash present"]);
    assert_eq!(results[7], ["attr.html: em dash present"]);
    assert_eq!(results[8], ["cite-comment.html: em dash present"]);
    assert_eq!(results[9], ["script.html: em dash present"]);
    assert_eq!(results[10], ["style.html: em dash present"]);
    assert_eq!(results[11], ["meta.html: em dash present"]);
    assert_eq!(results[12], ["comment.html: em dash present"]);
}

#[test]
fn malformed_and_self_closing_phrasing_cite_tags_keep_em_dashes() {
    use site_tools::check_links::uncited;

    let malformed_attr = "<p><cite><span title=\"A\u{2014}B></cite></p>";
    assert_eq!(uncited(malformed_attr), malformed_attr);

    let self_closing_em = "<p><cite><em/>A\u{2014}B</cite></p>";
    assert_eq!(uncited(self_closing_em), self_closing_em);

    let with_br = "<p><cite>A<br/>B\u{2014}C</cite></p>";
    assert_eq!(uncited(with_br), "<p><cite><br/></cite></p>");

    let with_wbr = "<p><cite>A<wbr/>B\u{2014}C</cite></p>";
    assert_eq!(uncited(with_wbr), "<p><cite><wbr/></cite></p>");

    let literal_lt = "<p><cite>1 < 2: A\u{2014}B</cite></p>";
    assert_eq!(uncited(literal_lt), "<p><cite></cite></p>");

    let self_closing_script = "<script/><cite>A\u{2014}B</cite></script>";
    assert_eq!(uncited(self_closing_script), self_closing_script);

    let self_closing_style = "<style/><cite>A\u{2014}B</cite></style>";
    assert_eq!(uncited(self_closing_style), self_closing_style);

    let unclosed_script = "<script/><cite>A\u{2014}B</cite>";
    assert_eq!(uncited(unclosed_script), unclosed_script);

    let recovered_script =
        "<script/><cite>A\u{2014}B</cite></script><p><cite>C\u{2014}D</cite></p>";
    assert_eq!(
        uncited(recovered_script),
        "<script/><cite>A\u{2014}B</cite></script><p><cite></cite></p>"
    );

    let plaintext = "<plaintext/><cite>A\u{2014}B</cite></plaintext><p><cite>C\u{2014}D</cite></p>";
    assert_eq!(uncited(plaintext), plaintext);
}

#[test]
fn html5_raw_text_boundaries_hold_across_comments_attributes_and_all_tags() {
    use site_tools::check_links::uncited;

    // B2: --!> does not close a script escaped comment; <script> enters double-escaped state.
    for s in [
        "<script/><!--x--!><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!--x--!><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!--<script/>x</script><cite>A\u{2014}B</cite></script>",
        "<script><!--<script></script><cite>A\u{2014}B</cite>",
        "<script><!--<script><x>--y</script><cite>A\u{2014}B</cite></script>",
        "<script><!--</script a=\"x><cite>A\u{2014}B</cite>",
        "<script><!--x--><cite>A\u{2014}B</cite></script>",
        "<script><!--",
        "<script><!--<script>",
        "<script><!--x--><a/>",
    ] {
        assert_eq!(uncited(s), s, "unexempted script boundary failed: {s}");
    }

    // Script comments closed by -->, <!--> or <!---> return to normal script state.
    for s in [
        "<script><!--><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!---><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!--<script>--></script><cite>A\u{2014}B</cite>",
        "<script><!--<script</script><cite>A\u{2014}B</cite>",
        "<script><!--<x>--y</script><cite>A\u{2014}B</cite>",
        "<script><!--<script><x>--y</script></script><cite>A\u{2014}B</cite>",
        "<script><!--x--><script></script><cite>A\u{2014}B</cite></script>",
        "<script><!--</script><cite>A\u{2014}B</cite>",
    ] {
        assert!(
            !uncited(s).contains('\u{2014}'),
            "expected cite dash to be stripped after script exit: {s}"
        );
    }
}

#[test]
fn non_script_raw_text_closes_only_at_the_matching_end_tag() {
    use site_tools::check_links::uncited;
    // B3: non-script RAW_TEXT_TAGS ignore <!-- and close on the first matching end tag.
    for s in [
        "<style/><!--</style>--><cite>A\u{2014}B</cite>",
        "<style/><!--</style><cite>A\u{2014}B</cite>-->",
        "<style></style =x><cite>A\u{2014}B</cite>",
        "<style></style =\"a>\"><cite>A\u{2014}B</cite>",
        "<style></style a=\">\"><cite>A\u{2014}B</cite>",
        "<style></style a='>'/><cite>A\u{2014}B</cite>",
        "<style></style a=1/2><cite>A\u{2014}B</cite>",
        "<style></style a = \"x\" / b><cite>A\u{2014}B</cite>",
        "<style></style/x><cite>A\u{2014}B</cite>",
        "<style></style/><cite>A\u{2014}B</cite>",
        "<style></style a=><cite>A\u{2014}B</cite>",
        "<style></style a=unclosed><cite>A\u{2014}B</cite>",
        "<style></style a><cite>A\u{2014}B</cite>",
        "<style></style a =1 b><cite>A\u{2014}B</cite>",
        "<style></style a/x><cite>A\u{2014}B</cite>",
        "<style></style a b><cite>A\u{2014}B</cite>",
        "<style></style</style><cite>A\u{2014}B</cite>",
    ] {
        assert!(
            !uncited(s).contains('\u{2014}'),
            "expected cite dash stripped after </style>: {s}"
        );
    }

    for s in [
        "<style></style a=\"unclosed><cite>A\u{2014}B</cite>",
        "<style></style a='unclosed><cite>A\u{2014}B</cite>",
        "<style></style a=\"unclosed><cite>A\u{2014}B</cite></style>",
        "<style></style a",
        "<style></style a=",
        "<style></style a=unclosed",
        "<style></style =",
        "<style></style /",
        "<style></style ",
        "<style><cite>A\u{2014}B</cite>",
    ] {
        assert_eq!(uncited(s), s, "unclosed end tag must eat to EOF: {s}");
    }
    assert_eq!(uncited(""), "");
}

#[test]
fn raw_text_tag_names_need_a_boundary() {
    use site_tools::check_links::uncited;
    for tag in [
        "script",
        "style",
        "xmp",
        "iframe",
        "noembed",
        "noframes",
        "textarea",
        "title",
        "plaintext",
    ] {
        for open in [format!("<{tag}>"), format!("<{tag}/>")] {
            let html =
                format!("{open}<cite>A\u{2014}B</cite></{tag}><p><cite>C\u{2013}D</cite></p>");
            let got = uncited(&html);
            if tag == "plaintext" {
                assert_eq!(got, html, "{open}");
            } else {
                assert!(got.contains("A\u{2014}B"), "{open}: {got}");
                assert!(!got.contains("C\u{2013}D"), "{open}: {got}");
            }
        }
    }
}

#[test]
fn raw_text_harness_matches_reproduced_script_and_style_cases() {
    let dir = tempfile::tempdir().unwrap();
    let write_page = |name: &str, body: &str| {
        let path = dir.path().join(name);
        std::fs::write(&path, body).unwrap();
        path
    };
    let script_double_escape = write_page(
        "script-double-escape.html",
        "<script type=\"text/plain\"><!--<script></script><cite>A\u{2014}B</cite>--></script>",
    );
    let after_style = write_page(
        "after-style.html",
        "<style/><!--</style><p><cite>C\u{2014}D</cite></p>",
    );
    let plain_control = write_page("plain-control.html", "<p>E\u{2014}F</p>");
    let citation_control = write_page("citation-control.html", "<p><cite>G\u{2014}H</cite></p>");

    let harness = Harness::new(vec![]);
    let results = harness.with(dir.path().to_path_buf(), |c| {
        [
            c.check_file(&script_double_escape, true).unwrap(),
            c.check_file(&after_style, true).unwrap(),
            c.check_file(&plain_control, true).unwrap(),
            c.check_file(&citation_control, true).unwrap(),
        ]
    });
    assert_eq!(results[0], ["script-double-escape.html: em dash present"]);
    assert!(results[1].is_empty(), "{:?}", results[1]);
    assert_eq!(results[2], ["plain-control.html: em dash present"]);
    assert!(results[3].is_empty(), "{:?}", results[3]);
}

const NAMESPACE_CASES: &[(&str, &str, usize)] = &[
    (
        "svg-style-comment",
        "<svg><style/><!--</style><cite>A—B</cite>--></svg>",
        1,
    ),
    (
        "svg-comment",
        "<svg><!-- Artwork <cite>A—B</cite> --></svg>",
        1,
    ),
    (
        "svg-cdata",
        "<svg><g><![CDATA[<cite>A—B</cite>]]></g></svg>",
        1,
    ),
    (
        "svg-title-cdata",
        "<svg><title><![CDATA[<cite>A—B</cite>]]></title></svg>",
        1,
    ),
    (
        "html-cdata-after-svg",
        "<svg><style/></svg><p><![CDATA[</style><cite>A—B</cite></p>",
        0,
    ),
    (
        "html-cdata-plain",
        "<p><![CDATA[</style><cite>A—B</cite></p>",
        0,
    ),
    (
        "foreign-object-html-cdata",
        "<svg><foreignObject><p><![CDATA[</style><cite>A—B</cite></p></foreignObject></svg>",
        0,
    ),
    ("svg-element", "<svg><g><cite>A—B</cite></g></svg>", 1),
    (
        "foreign-object",
        "<svg><foreignObject><p><cite>A—B</cite></p></foreignObject></svg>",
        0,
    ),
    (
        "abrupt-empty-comment",
        "<svg><foreignObject><!--><p><cite>A—B</cite></p><!-- tail --></foreignObject></svg>",
        0,
    ),
    ("svg-title", "<svg><title><cite>A—B</cite></title></svg>", 0),
    ("after-svg", "<svg><style/></svg><p><cite>A—B</cite></p>", 0),
    (
        "math-text",
        "<math><mtext><cite>A—B</cite></mtext></math>",
        0,
    ),
    (
        "math-element",
        "<math><mrow><cite>A—B</cite></mrow></math>",
        1,
    ),
    (
        "same-title",
        "<svg><g><cite>A—B</cite></g></svg><p><cite>A—B</cite></p>",
        1,
    ),
    ("html-title", "<p><cite>A—B</cite></p>", 0),
    ("plain", "<p>A—B</p>", 1),
    (
        "around-select",
        "<svg></svg><p><cite>A—B</cite></p><select><style></style></select><p><cite>C—D</cite></p>",
        0,
    ),
    (
        "svg-in-comment",
        "<!-- diagram: <svg> --><select><style></style></select><p><cite>A—B</cite></p>",
        0,
    ),
    (
        "mixed-script",
        "<svg/><script type=\"text/plain\"><!--<script></script><cite>A—B</cite>--></script>",
        1,
    ),
    (
        "mixed-style",
        "<svg/><style/><!--</style><p><cite>A—B</cite></p>",
        0,
    ),
    (
        "markup-in-attribute",
        "<svg/><p title=\"<cite>A—B</cite>\"><cite>C—D</cite></p>",
        1,
    ),
    (
        "math-glyph",
        "<math><mtext><mglyph><cite>A—B</cite></mglyph></mtext></math>",
        1,
    ),
    (
        "encoded-annotation",
        "<math><annotation-xml encoding=\"text&#47;html\"><cite>A—B</cite></annotation-xml></math>",
        0,
    ),
    (
        "implicitly-closed",
        "<svg/><p><cite>A—B</p><p>C—D</cite></p>",
        2,
    ),
    (
        "unfinished-tag",
        "<svg></svg><p>A—B</p><cite title='unfinished'",
        1,
    ),
];
#[test]
fn only_html_citations_exempt_dashes_in_mixed_namespace_documents() {
    let dir = tempfile::tempdir().unwrap();
    Harness::new(vec![]).with(dir.path().to_path_buf(), |checker| {
        for &(name, html, expected_dashes) in NAMESPACE_CASES {
            let file = format!("{name}.html");
            let path = dir.path().join(&file);
            std::fs::write(&path, html).unwrap();
            assert_eq!(
                site_tools::check_links::uncited(html).matches('—').count(),
                expected_dashes,
                "{name}"
            );
            let expected = if expected_dashes == 0 {
                vec![]
            } else {
                vec![format!("{file}: em dash present")]
            };
            assert_eq!(checker.check_file(&path, true).unwrap(), expected, "{name}");
        }
    });
    let prefix = "é📚\r\n<svg><style/><g><cite>S—T</cite></g></svg>\n<cite title=\"x > A—B\">";
    let suffix = "</cite><!-- C—D -->";
    assert_eq!(
        site_tools::check_links::uncited(&format!("{prefix}G—H{suffix}")),
        format!("{prefix}{suffix}")
    );
}

#[test]
fn retired_names_fail_and_depreciation_pages_keep_their_dashes() {
    let dir = tempfile::tempdir().unwrap();
    let plain = dir.path().join("index.html");
    std::fs::write(&plain, "<p>CharlesHenryWickens \u{2014} gone</p>").unwrap();
    let quoted = dir
        .path()
        .join("tools/depreciation-rates/asset/example/index.html");
    std::fs::create_dir_all(quoted.parent().unwrap()).unwrap();
    std::fs::write(&quoted, "<p>Plant \u{2014} and \u{2013} equipment</p>").unwrap();
    let harness = Harness::new(vec![]);
    let (plain_failures, quoted_failures) = harness.with(dir.path().to_path_buf(), |c| {
        (
            c.check_file(&plain, true).unwrap(),
            c.check_file(&quoted, true).unwrap(),
        )
    });
    assert_eq!(
        plain_failures,
        [
            "index.html: retired repository name: CharlesHenryWickens",
            "index.html: em dash present"
        ]
    );
    assert!(quoted_failures.is_empty(), "{quoted_failures:?}");
}
