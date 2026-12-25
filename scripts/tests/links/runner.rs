// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use super::*;

/// check_site with every command recorded and none run.
#[derive(Default)]
struct Recorder {
    commands: Vec<Vec<String>>,
    event: Option<&'static str>,
    git: NoDiff,
    /// The first command replaces the binary, as `cargo test` replaces
    /// `target/debug/site-tools`; Linux then names it '<path> (deleted)'.
    replaced: bool,
    /// Commands ending with these fail, with exit codes 3, 4 and so on in this order
    /// (or `exit_code` when set).
    failing: &'static [&'static str],
    exit_code: Option<i32>,
    said: String,
}

/// A merge comparison that cannot be read, so `--ci` keeps the live checks.
#[derive(Default)]
struct NoDiff;

impl site_tools::check_site::Git for NoDiff {
    fn run(&mut self, _: &[&str], _: bool) -> Result<String, site_tools::check_site::GitError> {
        Err(site_tools::check_site::GitError::Called)
    }
}

impl site_tools::check_site::Host for Recorder {
    fn event(&self) -> Option<String> {
        self.event.map(str::to_owned)
    }
    fn git(&mut self) -> &mut dyn site_tools::check_site::Git {
        &mut self.git
    }
    fn exe(&self) -> String {
        if self.replaced && !self.commands.is_empty() {
            "site-tools (deleted)".into()
        } else {
            "site-tools".into()
        }
    }
    fn build(&mut self) -> Result<PathBuf, String> {
        Ok("unused".into())
    }
    fn checked(&mut self, _: &Path) -> Result<PathBuf, String> {
        Ok("unused-checked".into())
    }
    fn run(&mut self, argv: &[String], _: &Path, _: Option<&Path>) -> Result<i32, String> {
        self.commands.push(argv.to_vec());
        let line = argv.join(" ");
        Ok(self
            .failing
            .iter()
            .position(|end| line.ends_with(end))
            .map_or(0, |index| self.exit_code.unwrap_or(index as i32 + 3)))
    }
    fn say(&mut self, text: &str) {
        self.said.push_str(text);
    }
}

#[test]
fn site_runner_reports_every_failed_check_in_one_run() {
    use site_tools::check_site::{AFTER_BUILD, BEFORE_BUILD, CHECKS, main_with};
    // A stale contracts date, a stale llms-full.txt, a live link refused by its host and a
    // Node suite after it are independent: each must surface.
    let mut host = Recorder {
        failing: &[
            "--test release",
            "build_llms_full --check",
            "site-tools check_links",
            "scripts/business-calculators.test.mjs",
        ],
        ..Recorder::default()
    };
    assert_eq!(main_with(Path::new("."), &[], &mut host), Ok(3));
    let ran = host.commands.len();
    assert_eq!(
        ran,
        BEFORE_BUILD.len() + AFTER_BUILD.len() + CHECKS.len(),
        "every check ran after the first failure"
    );
    let total = BEFORE_BUILD.len() + AFTER_BUILD.len() + CHECKS.len();
    let summary = host.said.split("site checks failed").nth(1).unwrap();
    assert!(
        summary.starts_with(&format!(": 4 of {total}\n")),
        "{summary}"
    );
    assert!(summary.contains("exit 3: cargo test --locked"), "{summary}");
    for line in [
        "--test release\n",
        "exit 4: site-tools build_llms_full --check\n",
        "exit 5: site-tools check_links\n",
        "exit 6: node --test scripts/business-calculators.test.mjs\n",
    ] {
        assert!(summary.contains(line), "{summary}");
    }
    assert!(!host.said.contains("site checks passed"));

    // Failures before or after the build still run every remaining check and report together.
    let mut host = Recorder {
        failing: &[
            "build_ozzit_reference --check",
            "--test build_site",
            "site-tools check_passages",
        ],
        ..Recorder::default()
    };
    assert_eq!(main_with(Path::new("."), &[], &mut host), Ok(3));
    assert_eq!(host.commands.len(), total);
    let summary = host.said.split("site checks failed").nth(1).unwrap();
    assert!(
        summary.starts_with(&format!(": 3 of {total}\n")),
        "{summary}"
    );
    for line in [
        "exit 3: site-tools build_ozzit_reference --check\n",
        "--test build_site\n",
        "exit 4: cargo test --locked",
        "exit 5: site-tools check_passages\n",
    ] {
        assert!(summary.contains(line), "{summary}");
    }
}

#[test]
fn site_runner_never_wraps_zero_low_byte_failure_to_success() {
    use site_tools::check_site::main_with;
    for (code, expected) in [
        (256_i32, 1_u8),
        (-256_i32, 1_u8),
        (0xc000_0100_u32 as i32, 1_u8),
        (-9_i32, 247_u8),
    ] {
        let mut host = Recorder {
            failing: &["site-tools check_passages"],
            exit_code: Some(code),
            ..Recorder::default()
        };
        assert_eq!(
            main_with(Path::new("."), &["--rest".into()], &mut host),
            Ok(expected),
            "child exit {code} should map to {expected}"
        );
        assert!(
            host.said
                .contains(&format!("exit {code}: site-tools check_passages\n")),
            "{}",
            host.said
        );
    }
}

fn expected_commands(passed: &[&str]) -> Vec<Vec<String>> {
    use site_tools::check_site::{CHECKS, Check};
    // On Windows the suites build away from target/debug, which may hold the running tool.
    let cargo = |suite: &str| -> Vec<String> {
        let separate: &[&str] = if cfg!(windows) {
            &["--target-dir", "target/check-site"]
        } else {
            &[]
        };
        [
            &["cargo", "test", "--locked"][..],
            separate,
            &["--test", suite],
        ]
        .concat()
        .into_iter()
        .map(str::to_owned)
        .collect()
    };
    let mut expected = vec![
        strings(&["site-tools", "build_calculator_examples", "--check"]),
        strings(&["site-tools", "build_ozzit_reference", "--check"]),
        strings(&["site-tools", "build_licence_page", "--check"]),
        strings(&["site-tools", "build_rates_changelog", "--check"]),
        cargo("build_site"),
        cargo("ci_link_selection"),
        cargo("publication"),
    ];
    for check in CHECKS {
        let mut argv = check.argv("site-tools");
        if *check == Check::Tool(&["check_links"]) {
            argv.extend(strings(passed));
        }
        expected.push(argv);
    }
    expected
}

#[test]
fn site_runner_passes_link_modes_only_to_the_link_checker() {
    use site_tools::check_site::main_with;
    for (given, event, passed) in [
        (&[][..], None, &[][..]),
        (&["--offline"][..], None, &["--offline"][..]),
        (&[], Some("pull_request"), &[]),
        (&["--ci"], Some("pull_request"), &["--transient-warnings"]),
        (&["--ci"], Some("schedule"), &[]),
        (&["--ci"], Some("workflow_dispatch"), &[]),
        (&["--ci"], Some("push"), &["--offline"]),
        (&["--ci", "--offline"], Some("pull_request"), &["--offline"]),
    ] {
        let arguments = strings(given);
        let mut host = Recorder {
            commands: Vec::new(),
            event,
            replaced: false,
            ..Recorder::default()
        };
        assert_eq!(main_with(Path::new("."), &arguments, &mut host), Ok(0));
        assert_eq!(
            host.commands,
            expected_commands(passed),
            "{arguments:?} {event:?}"
        );
    }
}

#[test]
fn the_3_parts_together_run_every_check_once() {
    use site_tools::check_site::main_with;
    let run = |arguments: &[&str]| {
        let mut host = Recorder {
            event: Some("pull_request"),
            ..Recorder::default()
        };
        assert_eq!(
            main_with(Path::new("."), &strings(arguments), &mut host),
            Ok(0)
        );
        host.commands
    };
    let links = run(&["--ci", "--links"]);
    assert_eq!(
        links,
        [strings(&[
            "site-tools",
            "check_links",
            "--transient-warnings"
        ])]
    );
    let mutations = run(&["--ci", "--mutations"]);
    assert_eq!(mutations, [strings(&["site-tools", "mutation_check"])]);
    let mut parts = [run(&["--ci", "--rest"]), links, mutations].concat();
    let mut whole = run(&["--ci"]);
    parts.sort();
    whole.sort();
    assert_eq!(parts, whole);
    let mut quick = run(&["--quick"]);
    let mut rest = run(&["--rest"]);
    rest.retain(|command| command[0] != "cargo");
    quick.sort();
    rest.sort();
    assert_eq!(quick, rest);
    // 2 parts in one command would silently run only the first.
    let mut host = Recorder::default();
    assert_eq!(
        main_with(
            Path::new("."),
            &strings(&["--links", "--mutations"]),
            &mut host
        ),
        Ok(2)
    );
    assert!(host.commands.is_empty());
}

#[test]
fn every_node_suite_is_named_by_a_check() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let named = [
        "scripts/src/check_site.rs",
        "scripts/src/mutation_check/table.json",
        ".github/workflows/checks.yml",
    ]
    .map(|path| std::fs::read_to_string(root.join(path)).unwrap())
    .concat();
    let unnamed: Vec<String> = std::fs::read_dir(root.join("scripts"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.ends_with(".test.mjs"))
        .filter(|name| !named.contains(&format!("scripts/{name}")))
        .collect();
    assert_eq!(unnamed, Vec::<String>::new(), "no check runs these");
}

#[test]
fn site_runner_keeps_the_tool_path_it_started_with() {
    use site_tools::check_site::{Host, main_with};
    let mut host = Recorder {
        commands: Vec::new(),
        event: None,
        replaced: true,
        ..Recorder::default()
    };
    assert_eq!(
        main_with(Path::new("."), &strings(&["--offline"]), &mut host),
        Ok(0)
    );
    assert_eq!(host.exe(), "site-tools (deleted)");
    let tools: Vec<&String> = host.commands.iter().map(|argv| &argv[0]).collect();
    assert!(tools.iter().any(|tool| *tool == "site-tools"));
    assert!(
        tools.iter().all(|tool| *tool != "site-tools (deleted)"),
        "{tools:?}"
    );
}
