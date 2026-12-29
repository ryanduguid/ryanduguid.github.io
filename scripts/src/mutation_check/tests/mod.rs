// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::targeting::tokenize;
use super::*;
use oxc_allocator::Allocator;
use oxc_parser::{ParseOptions, Parser};
use oxc_span::SourceType;
use std::collections::HashSet;
use std::time::{Duration, Instant};

const ENGINE: &str = "export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n";
const CALC: &str = "assets/calc.mjs";
const CALC_TEST: &str = "scripts/calc.test.mjs";

fn mutation(find: &str, replace: &str) -> Mutation {
    Mutation {
        name: format!("{find} becomes {replace}"),
        file: CALC.into(),
        test: CALC_TEST.into(),
        find: find.into(),
        replace: replace.into(),
    }
}

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

fn fast(collect_passed: bool) -> Options<'static> {
    Options {
        name_pattern: None,
        fail_fast: true,
        collect_passed,
        compile_cache: None,
    }
}

/// A template and a worker copy holding a 2-function engine and its 3-test suite.
fn node_fixture() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let dir = tempfile::Builder::new()
        .prefix("mutation-check-unit-")
        .tempdir()
        .unwrap();
    let suite = [
        "import assert from 'node:assert/strict';",
        "import test from 'node:test';",
        "import { add, mul } from '../assets/calc.mjs';",
        "test('add returns sum ($1 + $2)', () => { assert.equal(add(1, 2), 3); });",
        "test('mul returns product', () => { assert.equal(mul(3, 4), 12); });",
        "test('tail test', () => { assert.equal(1, 1); });",
        "",
    ]
    .join("\n");
    let (template, worker) = (dir.path().join("template"), dir.path().join("worker"));
    for root in [&template, &worker] {
        write(&root.join(CALC), ENGINE);
        write(&root.join(CALC_TEST), &suite);
    }
    (dir, template, worker)
}

#[test]
fn resolve_worker_count_removes_the_cap_of_4_and_honours_mutation_workers() {
    assert_eq!(resolve_worker_count(None, 16, 100), Ok(16));
    assert_eq!(resolve_worker_count(Some(""), 16, 100), Ok(16));
    assert_eq!(resolve_worker_count(Some("  "), 12, 5), Ok(5));
    assert_eq!(resolve_worker_count(Some("6"), 16, 100), Ok(6));
    assert_eq!(resolve_worker_count(Some("20"), 4, 12), Ok(12));
    assert_eq!(resolve_worker_count(None, 8, 0), Ok(1));
    assert_eq!(
        resolve_worker_count(Some("0"), 8, 10),
        Err("MUTATION_WORKERS must be a positive integer, got \"0\"".into())
    );
    for bad in ["-2", "abc", "1.5"] {
        assert!(resolve_worker_count(Some(bad), 8, 10).is_err(), "{bad}");
    }
    assert_eq!(
        resolve_worker_count(Some("9007199254740992"), 8, 10),
        Err("MUTATION_WORKERS must be a safe positive integer, got \"9007199254740992\"".into())
    );
}

#[test]
fn build_name_pattern_escapes_regex_metacharacters_and_respects_max_length() {
    assert_eq!(build_name_pattern::<&str>(&[], MAX_PATTERN_LENGTH), None);
    assert_eq!(
        build_name_pattern(&["costs $100 (a+b) [1]?", "plain"], MAX_PATTERN_LENGTH).as_deref(),
        Some(r"^(?:costs \$100 \(a\+b\) \[1\]\?|plain)$")
    );
    assert_eq!(
        build_name_pattern(&["abcdef", "ghijkl"], 14).as_deref(),
        Some("^(?:abcdef)$")
    );
    assert_eq!(build_name_pattern(&["too-long-name"], 10), None);
}

#[test]
fn interleave_queue_spreads_distinct_file_test_groups_round_robin() {
    let entry = |file: &str, test: &str| Mutation {
        file: file.into(),
        test: test.into(),
        ..mutation("", "")
    };
    let mutations = [
        entry("a.mjs", "t1.mjs"),
        entry("a.mjs", "t1.mjs"),
        entry("a.mjs", "t1.mjs"),
        entry("b.mjs", "t1.mjs"),
        entry("b.mjs", "t1.mjs"),
        entry("c.mjs", "t2.mjs"),
    ];
    assert_eq!(
        interleave_queue(&[0, 1, 2, 3, 4, 5], &mutations),
        [0, 3, 5, 1, 4, 2]
    );
}

#[test]
fn tap_tracker_recognises_real_assertion_failures_across_split_chunks_and_ignores_spoofs() {
    let spoof = [
        "TAP version 13",
        "not ok 1 - spoofed error",
        "  ---",
        "  failureType: 'testCodeFailure'",
        "  error: |-",
        "    not ok 9 - inner fake",
        "      code: 'ERR_ASSERTION'",
        "  code: 'ERR_TEST_FAILURE'",
        "  ...",
        "not ok 2 - crafted error code",
        "  ---",
        "  failureType: 'testCodeFailure'",
        "  code: 'ERR_ASSERTION'",
        "  ...",
        r"not ok 3 - real \# killer \\ test",
        "  ---",
        "  failureType: 'testCodeFailure'",
        "  code: 'ERR_ASSERTION'",
        "  name: 'AssertionError'",
        "  operator: 'strictEqual'",
        "  ...",
        "",
    ]
    .join("\r\n");
    let mut tracker = TapTracker::new(false);
    let mut stopped_early = false;
    for chunk in spoof.as_bytes().chunks(7) {
        stopped_early |= tracker.feed(std::str::from_utf8(chunk).unwrap());
    }
    assert!(stopped_early);
    assert_eq!(
        tracker.flush(),
        (true, Some(r"real # killer \ test".to_owned()), vec![])
    );
}

#[test]
fn tap_tracker_rejects_module_level_assertions_without_test_code_failure() {
    let top_level = [
        "TAP version 13",
        "not ok 1 - scripts/broken.test.mjs",
        "  ---",
        "  code: 'ERR_ASSERTION'",
        "  ...",
        "",
    ]
    .join("\n");
    let mut tracker = TapTracker::new(false);
    assert!(!tracker.feed(&top_level));
    assert_eq!(tracker.flush(), (false, None, vec![]));
}

#[test]
fn tap_tracker_reads_an_unterminated_last_line_and_nested_failures() {
    let mut tracker = TapTracker::new(true);
    let text = [
        "ok 1 - first",
        "not ok 2 - outer",
        "# a comment ends the block",
        "    not ok 1 - nested",
        "      ---",
        "      failureType: 'testCodeFailure'",
        "      code: 'ERR_ASSERTION'",
        "      name: 'AssertionError'",
        "      operator: 'strictEqual'",
        "    ...",
        "      ...",
        "ok 3 - after the catch\r",
    ]
    .join("\n");
    assert!(tracker.feed(&text));
    tracker.feed("ignored after the catch\n");
    assert_eq!(tracker.flush(), (true, None, vec!["first".to_owned()]));
    let mut tracker = TapTracker::new(true);
    tracker.feed("ok 1 - tail\r");
    assert_eq!(tracker.flush(), (false, None, vec!["tail".to_owned()]));
}

#[test]
fn a_stalled_mutation_times_out_instead_of_counting_as_caught() {
    let temp = tempfile::tempdir().unwrap();
    write(
        &temp.path().join(CALC_TEST),
        "setTimeout(() => {}, 30000);\n",
    );
    let error = Node
        .verdict_with_timeout(
            temp.path(),
            CALC_TEST,
            &fast(false),
            Duration::from_millis(50),
        )
        .unwrap_err();
    assert!(error.contains("did not finish"), "{error}");
}

#[test]
fn verdict_and_check_mutation_handle_caught_survived_invalid_controls_fail_fast_and_fallback() {
    let (_dir, template, worker) = node_fixture();
    let killers = Killers::default();
    let plain = Run {
        runner: &Node,
        template: &template,
        killers: None,
        suites: None,
    };
    let learning = Run {
        killers: Some(&killers),
        ..plain
    };

    // Baseline survives
    let base = Node
        .verdict(
            &template,
            CALC_TEST,
            &Options {
                fail_fast: false,
                ..fast(false)
            },
        )
        .unwrap();
    assert_eq!(
        base,
        Verdict {
            status: Status::Survived,
            killer: None,
            passed: vec![]
        }
    );
    let check = |run: &Run, find, replace| {
        run.check(&worker, ENGINE, &mutation(find, replace), None)
            .unwrap()
    };
    // Broken import control is strictly invalid
    let broken = "import './missing.mjs';\nexport const add";
    assert_eq!(check(&plain, "export const add", broken), Status::Invalid);
    // Syntax error is strictly invalid
    assert_eq!(check(&learning, "a + b", "a + + * b"), Status::Invalid);
    // ReferenceError inside a test is strictly invalid
    assert_eq!(check(&learning, "a + b", "noSuchVar + b"), Status::Invalid);
    // Real mutation is caught and populates killer cache
    assert_eq!(check(&learning, "a + b", "a - b"), Status::Caught);
    let key = (CALC.to_owned(), CALC_TEST.to_owned());
    assert_eq!(lock(&killers)[&key], ["add returns sum ($1 + $2)"]);
    // Different mutation misses cached killer, falls back to full suite, catches and learns second killer
    assert_eq!(check(&learning, "a * b", "a + b"), Status::Caught);
    assert_eq!(
        lock(&killers)[&key],
        ["add returns sum ($1 + $2)", "mul returns product"]
    );
    // Surviving no-op mutation still reports survived after targeted miss + full fallback
    assert_eq!(check(&learning, "a + b", "(a + b)"), Status::Survived);
    // Worker file restored after every mutation
    assert_eq!(std::fs::read_to_string(worker.join(CALC)).unwrap(), ENGINE);
}

#[test]
fn index_suite_tests_and_rank_candidate_tests_prioritise_learned_killers_and_matching_tokens() {
    let indexed = index_suite_tests(&[
        "unrelated depreciation test".into(),
        "cgt boundary case: ATO example 13".into(),
        "the 6 years a rented home can stay the main residence".into(),
        "each refusal".into(),
    ]);
    let ranked = rank_candidate_tests(
        &indexed,
        &Mutation {
            file: "assets/cgt.mjs".into(),
            name: "CGT main residence 6 years".into(),
            find: "mainResidence".into(),
            ..mutation("", "")
        },
        Some(&["each refusal".to_owned()]),
        MAX_CANDIDATE_TESTS,
    );
    assert_eq!(
        ranked,
        [
            "each refusal",
            "the 6 years a rented home can stay the main residence",
            "cgt boundary case: ATO example 13",
        ]
    );
}

#[test]
fn rank_candidate_tests_scores_partial_words_and_file_stems() {
    let indexed = index_suite_tests(&[
        "rental property result shows residences".into(),
        "business calculators margin".into(),
    ]);
    let result_page = Mutation {
        file: "assets/rental-property-result.mjs".into(),
        name: "a residence".into(),
        ..mutation("", "")
    };
    // 15 for the stem's phrase, 5 for 'residence' inside 'residences', 6 a file token.
    assert_eq!(
        rank_candidate_tests(&indexed, &result_page, None, 1),
        ["rental property result shows residences"]
    );
    let shared = Mutation {
        file: "assets/business-calculators.mjs".into(),
        name: "margin".into(),
        ..mutation("", "")
    };
    assert_eq!(
        rank_candidate_tests(&indexed, &shared, None, MAX_CANDIDATE_TESTS),
        ["business calculators margin"]
    );
    assert_eq!(
        tokenize("mainResidence the aBC x1 ab main"),
        ["main", "residence", "bc", "x1", "ab"]
    );
}

#[test]
fn verdict_collects_passed_top_level_test_names_when_collect_passed_is_true() {
    let (_dir, template, _worker) = node_fixture();
    let options = Options {
        fail_fast: false,
        ..fast(true)
    };
    let base = Node.verdict(&template, CALC_TEST, &options).unwrap();
    assert_eq!(base.status, Status::Survived);
    assert_eq!(
        base.passed,
        [
            "add returns sum ($1 + $2)",
            "mul returns product",
            "tail test"
        ]
    );
}

#[test]
fn verdict_without_fail_fast_reads_the_exit_code_and_keeps_the_killer() {
    let (_dir, _template, worker) = node_fixture();
    write(&worker.join(CALC), &ENGINE.replace("a + b", "a - b"));
    let options = Options {
        fail_fast: false,
        ..fast(true)
    };
    let full = Node.verdict(&worker, CALC_TEST, &options).unwrap();
    assert_eq!(
        full,
        Verdict {
            status: Status::Caught,
            killer: Some("add returns sum ($1 + $2)".into()),
            // The tracker stops reading at the catch, as the script's did.
            passed: vec![],
        }
    );
}

#[test]
fn verdict_and_check_mutation_invalidate_per_worker_compile_cache_across_mutations() {
    let (_dir, template, worker) = node_fixture();
    let cache = worker.join(".v8-cache");
    let run = Run {
        runner: &Node,
        template: &template,
        killers: None,
        suites: None,
    };
    let caught = run.check(&worker, ENGINE, &mutation("a + b", "a - b"), Some(&cache));
    assert_eq!(caught, Ok(Status::Caught));
    let survived = run.check(&worker, ENGINE, &mutation("a + b", "a + b"), Some(&cache));
    assert_eq!(survived, Ok(Status::Survived));
}

#[test]
fn verdict_rejects_crafted_err_assertion_errors_module_load_assertions_and_top_level_throws_as_invalid()
 {
    let (_dir, _template, worker) = node_fixture();
    let invalid = Verdict {
        status: Status::Invalid,
        killer: None,
        passed: vec![],
    };
    let files = [
        (
            "scripts/crafted.test.mjs",
            "import test from 'node:test';\ntest('crafted error', () => { throw Object.assign(new Error('broken'), { code: 'ERR_ASSERTION' }); });\n",
        ),
        (
            "scripts/top-assert.test.mjs",
            "import assert from 'node:assert/strict';\nassert.equal(1, 2);\n",
        ),
        ("scripts/top-throw.test.mjs", "noSuchBinding();\n"),
    ];
    for (name, text) in files {
        write(&worker.join(name), text);
        assert_eq!(
            Node.verdict(&worker, name, &fast(false)).as_ref(),
            Ok(&invalid),
            "{name}"
        );
    }
}

#[test]
fn verdict_fail_fast_stops_a_slow_async_tail_and_leaves_no_live_child_process_behind() {
    let (_dir, template, worker) = node_fixture();
    // Absorb cold Node startup before timing fail-fast on loaded Windows CI runners.
    assert_eq!(
        Node.verdict(&template, CALC_TEST, &fast(false))
            .unwrap()
            .status,
        Status::Survived
    );
    write(
        &worker.join("scripts/lifecycle.test.mjs"),
        &[
            "import assert from 'node:assert/strict';",
            "import { writeFileSync } from 'node:fs';",
            "import test from 'node:test';",
            "test('fails immediately', () => { assert.equal(1, 2); });",
            "test('slow tail', async () => { await new Promise((r) => setTimeout(r, 5000)); writeFileSync('tail-ran.txt', 'ran'); });",
            "",
        ]
        .join("\n"),
    );
    let started = Instant::now();
    let result = Node
        .verdict(&worker, "scripts/lifecycle.test.mjs", &fast(false))
        .unwrap();
    let elapsed = started.elapsed();
    assert_eq!(result.status, Status::Caught);
    assert_eq!(result.killer.as_deref(), Some("fails immediately"));
    assert!(
        elapsed < Duration::from_millis(3500),
        "expected fail-fast before 5000 ms tail, took {elapsed:?}"
    );
    assert!(!worker.join("tail-ran.txt").exists());
    // A live child would write the marker once its tail ends.
    std::thread::sleep(Duration::from_millis(5500));
    assert!(!worker.join("tail-ran.txt").exists());
}

#[test]
fn verdict_reports_a_missing_working_directory() {
    let missing = Path::new("no-such-directory-for-mutation-check");
    let error = Node.verdict(missing, CALC_TEST, &fast(false)).unwrap_err();
    assert!(error.starts_with("node: "), "{error}");
}

#[test]
fn replace_first_follows_javascript_replacement_patterns() {
    let source = "left MID right MID";
    assert_eq!(replace_first(source, "MID", "[$$]"), "left [$] right MID");
    assert_eq!(replace_first(source, "MID", "<$&>"), "left <MID> right MID");
    assert_eq!(replace_first(source, "MID", "$`"), "left left  right MID");
    assert_eq!(
        replace_first(source, "MID", "$'"),
        "left  right MID right MID"
    );
    assert_eq!(
        replace_first(source, "MID", "`${x}-$1$"),
        "left `${x}-$1$ right MID"
    );
    assert_eq!(replace_first(source, "absent", "x"), source);
}

fn unlisted_test_import(path: &str, text: &str, listed: &HashSet<&str>) -> Option<String> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, text, SourceType::mjs())
        .with_options(ParseOptions {
            build_module_record: true,
            ..ParseOptions::default()
        })
        .parse();
    if let Some(error) = parsed.diagnostics.errors().next() {
        panic!("{path}: {error}");
    }
    parsed
        .module_record
        .expect("module record requested for the test import check")
        .requested_modules
        .keys()
        .filter_map(|specifier| specifier.strip_prefix("./"))
        .filter(|name| name.ends_with(".test.mjs"))
        .map(|name| format!("scripts/{name}"))
        .find(|imported| !listed.contains(imported.as_str()))
}

#[test]
fn test_imports_follow_module_syntax() {
    let listed = HashSet::from([CALC_TEST]);
    let check = |text| unlisted_test_import("scripts/suite.test.mjs", text, &listed);
    let valid = "// import x from './missing.test.mjs';\n\
                 import './calc.test.mjs';\n\
                 import './helper.mjs';";
    assert_eq!(check(valid), None);
    for text in [
        "import './missing.test.mjs';",
        "import {\n    x\n} from \"./missing.test.mjs\" // required",
    ] {
        assert_eq!(check(text).as_deref(), Some("scripts/missing.test.mjs"));
    }
}

#[test]
fn the_embedded_table_carries_every_entry() {
    let table = Table::embedded();
    assert_eq!(
        (
            table.mutations.len(),
            table.controls.len(),
            table.shared.len(),
            table.test_files.len()
        ),
        (1976, 1, 116, 33)
    );
    let names: HashSet<&str> = table.mutations.iter().map(|m| m.name.as_str()).collect();
    assert_eq!(names.len(), table.mutations.len());
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    for path in table.shared.iter().chain(&table.test_files) {
        assert!(root.join(path).exists(), "missing mutation fixture: {path}");
    }
    // A listed test file that imports an unlisted one fails the hosted check
    // before any mutation runs.
    let listed: HashSet<&str> = table.test_files.iter().map(String::as_str).collect();
    for path in &table.test_files {
        let text = std::fs::read_to_string(root.join(path)).unwrap();
        if let Some(imported) = unlisted_test_import(path, &text, &listed) {
            panic!("{path} imports {imported}, which test_files must list");
        }
    }
    let sources = read_sources(&root, &table).unwrap();
    for m in table.controls.iter().chain(&table.mutations) {
        assert!(
            m.file.starts_with("assets/") && m.file.ends_with(".mjs"),
            "{}",
            m.name
        );
        assert!(
            listed.contains(m.test.as_str()),
            "{}: test_files must list {}",
            m.name,
            m.test
        );
        assert!(!m.find.is_empty(), "{}", m.name);
        assert_eq!(
            sources[m.file.as_str()].matches(&m.find).count(),
            1,
            "stale mutation: {}",
            m.name
        );
    }
}

/// Reads the mutated engine instead of running Node: `CAUGHT` fails a whole run,
/// `FAST` lets a targeted run catch it too, `BROKEN` will not load and `ERROR` cannot start.
struct Fake {
    failing_baseline: bool,
    patterns: Mutex<Vec<String>>,
}

impl Runner for Fake {
    fn verdict(&self, cwd: &Path, test: &str, options: &Options) -> Result<Verdict, String> {
        let engine = std::fs::read_to_string(cwd.join(CALC)).unwrap();
        if let Some(pattern) = options.name_pattern {
            lock(&self.patterns).push(pattern.to_owned());
        }
        let status = if engine.contains("ERROR") {
            return Err("node: cannot start".into());
        } else if engine.contains("BROKEN") || (self.failing_baseline && test == CALC_TEST) {
            Status::Invalid
        } else if engine.contains("CAUGHT")
            && (options.name_pattern.is_none() || engine.contains("FAST"))
        {
            Status::Caught
        } else {
            Status::Survived
        };
        let mut passed: Vec<String> = (0..40).map(|i| format!("calc case {i}")).collect();
        passed.push("unrelated".into());
        Ok(Verdict {
            status,
            killer: (status == Status::Caught).then(|| "calc case 1".into()),
            passed: if options.collect_passed {
                passed
            } else {
                vec![]
            },
        })
    }
}

fn fake(failing_baseline: bool) -> Fake {
    Fake {
        failing_baseline,
        patterns: Mutex::default(),
    }
}

/// A site holding the fixture engine, its test and 2 shared paths.
fn site(controls: Vec<Mutation>, mutations: Vec<Mutation>) -> (tempfile::TempDir, Table) {
    let root = tempfile::tempdir().unwrap();
    write(&root.path().join(CALC), ENGINE);
    write(&root.path().join("assets/notes.txt"), "not an engine");
    write(&root.path().join(CALC_TEST), "// suite");
    write(&root.path().join("_data/cases.json"), "{}");
    write(&root.path().join("rates/register/series/a.json"), "[]");
    let table = Table {
        test_files: vec![CALC_TEST.into()],
        shared: vec!["_data/cases.json".into(), "rates/register/series".into()],
        controls,
        mutations,
    };
    (root, table)
}

fn check_site(
    table: &Table,
    root: &Path,
    runner: &Fake,
    workers: &str,
) -> (Result<u8, String>, String) {
    let mut out = Vec::new();
    let code = main_with(root, table, runner, Some(workers), 4, &mut out);
    (code, String::from_utf8(out).unwrap())
}

#[test]
fn main_with_reports_each_mutation_in_table_order_and_counts_failures() {
    let named = |name: &str, find, replace| Mutation {
        name: name.into(),
        ..mutation(find, replace)
    };
    let (root, table) = site(
        vec![named("a broken import", "export const add", "BROKEN")],
        vec![
            named("caught in full", "a + b", "CAUGHT"),
            named("caught when targeted", "=> a +", "=> FAST CAUGHT a +"),
            named("survives", "const add", "const  add"),
            named("will not load", "a * b", "BROKEN"),
            named("no longer there", "a / b", "a * b"),
            named("caught again", "a * b", "CAUGHT"),
            // Every passing test matches this name, so no targeted subset is smaller.
            named("unrelated calc", "const mul", "const CAUGHT mul"),
        ],
    );
    let runner = fake(false);
    let (code, out) = check_site(&table, root.path(), &runner, "2");
    assert_eq!(code, Ok(1));
    assert_eq!(
        out,
        "control   a broken import: invalid\n\
         caught    caught in full\n\
         caught    caught when targeted\n\
         SURVIVED survives\n\
         INVALID will not load\n\
         STALE     no longer there: the text to change is not in assets/calc.mjs exactly once\n\
         caught    caught again\n\
         caught    unrelated calc\n\
         mutation check: 3 of 7 need attention\n"
    );
    // 40 of the 41 passing tests name the engine, so targeted runs use them; the
    // mutation every test matches falls back to any learned killer instead.
    let patterns = lock(&runner.patterns);
    assert!(
        patterns
            .iter()
            .any(|p| p.contains("calc case 39") && !p.contains("unrelated"))
    );
    assert!(!patterns.iter().any(|p| p.contains("unrelated")));
    // The site itself is never changed.
    assert_eq!(
        std::fs::read_to_string(root.path().join(CALC)).unwrap(),
        ENGINE
    );
}

#[test]
fn main_with_passes_when_every_mutation_is_caught_and_fails_a_control_that_is_caught() {
    let (root, table) = site(
        vec![mutation("a + b", "BROKEN")],
        vec![mutation("a + b", "CAUGHT")],
    );
    let (code, out) = check_site(&table, root.path(), &fake(false), "1");
    assert_eq!(code, Ok(0));
    assert!(
        out.ends_with("mutation check: 1 mutations accounted for\n"),
        "{out}"
    );

    let (root, table) = site(
        vec![mutation("a + b", "CAUGHT")],
        vec![mutation("a + b", "CAUGHT")],
    );
    let (code, out) = check_site(&table, root.path(), &fake(false), "1");
    assert_eq!(code, Ok(1));
    assert!(
        out.starts_with("control   a + b becomes CAUGHT: caught\n"),
        "{out}"
    );
    assert!(
        out.ends_with("mutation check: 1 of 1 need attention\n"),
        "{out}"
    );
}

#[test]
fn main_with_reports_a_find_that_occurs_twice_as_stale() {
    let (root, table) = site(vec![], vec![mutation("(a, b)", "(b, a)")]);
    assert_eq!(ENGINE.matches("(a, b)").count(), 2);
    let (code, out) = check_site(&table, root.path(), &fake(false), "1");
    assert_eq!(code, Ok(1));
    assert!(out.contains("STALE "), "{out}");
    assert!(
        out.ends_with(
            "mutation check: 1 of 1 need attention
"
        ),
        "{out}"
    );
}

#[test]
fn main_with_stops_on_a_failing_baseline_a_runner_error_or_bad_settings() {
    let (root, table) = site(vec![], vec![mutation("a + b", "CAUGHT")]);
    assert_eq!(
        check_site(&table, root.path(), &fake(true), "1").0,
        Err("scripts/calc.test.mjs fails before any mutation".into())
    );
    let (root, table) = site(vec![], vec![mutation("a + b", "ERROR")]);
    assert_eq!(
        check_site(&table, root.path(), &fake(false), "1").0,
        Err("node: cannot start".into())
    );
    let (root, table) = site(vec![], vec![mutation("a + b", "CAUGHT")]);
    assert_eq!(
        check_site(&table, root.path(), &fake(false), "none").0,
        Err("MUTATION_WORKERS must be a positive integer, got \"none\"".into())
    );
    let empty = tempfile::tempdir().unwrap();
    let error = check_site(&table, empty.path(), &fake(false), "1")
        .0
        .unwrap_err();
    assert!(error.contains("assets"), "{error}");
}

#[test]
fn shared_inputs_use_the_rendered_site_and_the_original_test_fixtures() {
    let (source, table) = site(vec![], vec![]);
    let root = source.path();
    for name in [
        "_includes/form",
        "_layouts/calculator.html",
        ".agents/fixture",
        "docs/fixture",
        "README.md",
        "_config.yml",
        "assets/social-card-template.svg",
    ] {
        write(&root.join(name), "source");
    }
    let rendered = root.join("_site");
    write(&rendered.join(CALC), "rendered engine");
    let series = "rates/register/series/a.json";
    write(&rendered.join(series), "[1]");
    let output = root.join("inputs");
    assert_eq!(write_inputs(root, &output, &table), Ok(0));
    for (name, expected) in [
        (CALC, "rendered engine"),
        (CALC_TEST, "// suite"),
        (series, "[1]"),
        ("_data/cases.json", "{}"),
    ] {
        assert_eq!(
            std::fs::read_to_string(output.join(name)).unwrap(),
            expected
        );
    }
    assert!(write_inputs(root, &output, &table).is_err());
    write(&rendered.join("README.md"), "leaked metadata");
    let args = ["--write".into(), root.join("new").display().to_string()];
    assert!(run(root, &args).unwrap_err().contains("CI metadata path"));
    assert!(!root.join("new").exists());
}

#[test]
fn shards_cover_each_mutation_once_and_repeat_the_controls() {
    let full = Table::embedded();
    let mut seen = HashSet::new();
    for index in 1..=4 {
        let mut table = Table::embedded();
        table.select_shard(&format!("{index}/4")).unwrap();
        assert_eq!(table.controls, full.controls);
        assert_eq!(
            table.mutations,
            full.mutations
                .iter()
                .skip(index - 1)
                .step_by(4)
                .cloned()
                .collect::<Vec<_>>()
        );
        for mutation in table.mutations {
            assert!(seen.insert(mutation.name));
        }
    }
    assert_eq!(seen.len(), full.mutations.len());
}

#[test]
fn run_refuses_invalid_shards_and_reports_a_site_without_engines() {
    let empty = tempfile::tempdir().unwrap();
    assert_eq!(run(empty.path(), &["--help".into()]), Ok(2));
    for bad in ["1", "a/2", "1/b", "0/2", "1/0", "3/2", "1/999999", "1/2/3"] {
        assert_eq!(run(empty.path(), &["--shard".into(), bad.into()]), Ok(2));
    }
    let error = run(empty.path(), &["--shard".into(), "2/4".into()]).unwrap_err();
    assert!(error.contains("assets"), "{error}");
    let error = run(empty.path(), &[]).unwrap_err();
    assert!(error.contains("assets"), "{error}");
}
