// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Run every repository-defined site check through one command.
//!
//! The Python checks it ran are now `site-tools` commands and the Rust suites in
//! `scripts/tests`, run with `cargo test`; the Node tests keep their own runtime.
//! Suites that read the rendered site get the checked tree through `SITE_CHECKED`.
mod selection;
pub use selection::*;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

/// One step of the site checks.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Check {
    /// A `site-tools` command.
    Tool(&'static [&'static str]),
    /// `cargo test` for these suites in `scripts/tests`.
    Tests(&'static [&'static str]),
    /// A command with its own runtime.
    External(&'static [&'static str]),
}

pub const CHECKS: &[Check] = &[
    Check::Tests(&["ozzit"]),
    Check::Tests(&["fact_check"]),
    Check::Tests(&[
        "contracts",
        "design",
        "llms",
        "manifest",
        "passages",
        "release",
    ]),
    Check::Tests(&["server"]),
    Check::Tool(&["check_design"]),
    Check::Tests(&["links"]),
    Check::Tests(&["ci_metadata_selection"]),
    Check::Tests(&["search_console"]),
    Check::Tool(&["search_console", "self-test"]),
    Check::Tool(&["check_rates_register"]),
    Check::Tool(&["build_rates_json", "--check"]),
    Check::Tests(&["rates"]),
    Check::Tool(&["check_seo"]),
    Check::Tool(&["check_agent_files"]),
    Check::Tests(&["agent_files"]),
    Check::Tool(&["release_record"]),
    Check::Tests(&["visibility"]),
    Check::Tool(&["visibility_benchmark", "--check"]),
    Check::Tool(&["build_llms_full", "--check"]),
    Check::Tool(&["check_passages"]),
    Check::Tool(&["build_feed", "--check"]),
    Check::Tests(&["feed", "merge_driver"]),
    Check::Tool(&["build_agent_skills_manifest", "--check"]),
    Check::Tool(&["check_links"]),
    Check::External(&["node", "--test", "scripts/calculator-state.test.mjs"]),
    Check::External(&["node", "--test", "scripts/example-values.test.mjs"]),
    Check::External(&["node", "--test", "scripts/levy.test.mjs"]),
    Check::External(&["node", "--test", "scripts/business-calculators.test.mjs"]),
    Check::External(&["node", "--test", "scripts/first-home-grant.test.mjs"]),
    Check::Tool(&["mutation_check"]),
    Check::Tests(&["calculator_oracle"]),
    Check::External(&["node", "--test", "scripts/individual-tax.test.mjs"]),
    Check::Tests(&["individual_tax_oracle"]),
    Check::External(&["node", "--test", "scripts/field-errors.test.mjs"]),
    Check::External(&["node", "--test", "scripts/webmcp-tools.test.mjs"]),
    Check::Tests(&["source_freshness", "production", "ato_sources"]),
    Check::External(&["node", "--test", "scripts/rate-tables.test.mjs"]),
    Check::Tests(&["effective_life"]),
    Check::External(&["node", "--test", "scripts/depreciation-rates.test.mjs"]),
    Check::External(&[
        "node",
        "--test",
        "scripts/individual-results-branches.test.mjs",
    ]),
    Check::External(&["node", "--test", "scripts/fhss-work-pcg-branches.test.mjs"]),
    Check::External(&["node", "--test", "scripts/page-dom.test.mjs"]),
    Check::External(&["node", "--test", "scripts/cash-chart.test.mjs"]),
    Check::External(&["node", "--test", "scripts/theme-boot.test.mjs"]),
    Check::External(&["node", "--test", "scripts/view-mode.test.mjs"]),
    Check::External(&["node", "--test", "scripts/webmcp-branches.test.mjs"]),
    Check::External(&[
        "node",
        "--test",
        "scripts/borrowing-fuel-fbt-levy-branches.test.mjs",
    ]),
    Check::External(&["node", "--test", "scripts/engine-notes-refusals.test.mjs"]),
    Check::External(&["node", "--test", "scripts/engine-edge-cases.test.mjs"]),
    Check::External(&["node", "--test", "scripts/published-figures.test.mjs"]),
    Check::External(&["node", "--test", "scripts/work-expenses.test.mjs"]),
    Check::External(&["node", "--test", "scripts/canary.test.mjs"]),
    Check::External(&["node", "--test", "scripts/mcp-server-card.test.mjs"]),
    Check::External(&["node", "--test", "scripts/question-links.test.mjs"]),
    Check::External(&["node", "--test", "scripts/rate-limits.test.mjs"]),
    Check::External(&[
        "node",
        "--test",
        "scripts/official-examples-business.test.mjs",
    ]),
    Check::External(&[
        "node",
        "--test",
        "scripts/official-examples-payments.test.mjs",
    ]),
    Check::External(&["node", "--test", "scripts/official-examples-tax.test.mjs"]),
];

/// The steps before the checked tree exists, in order, around the Jekyll build.
pub const BEFORE_BUILD: [Check; 4] = [
    // The worked examples are Jekyll data, so the build must read current ones.
    Check::Tool(&["build_calculator_examples", "--check"]),
    Check::Tool(&["build_ozzit_reference", "--check"]),
    // The licence and rates changelog pages are committed Jekyll source; check them before
    // Jekyll expands Liquid into _site. The build itself writes and checks the effective life
    // pages, so each option has them.
    Check::Tool(&["build_licence_page", "--check"]),
    Check::Tool(&["build_rates_changelog", "--check"]),
];
pub const AFTER_BUILD: [Check; 3] = [
    Check::Tests(&["build_site"]),
    // CI selects link checks from source pages, so this suite reads source, not rendered, files.
    Check::Tests(&["ci_link_selection"]),
    // Publication tests inspect the workflow and aggregate in the unpublished source tree.
    Check::Tests(&["publication"]),
];

impl Check {
    /// The option that runs this check: the 2 slowest have one each, so CI can run the 3 parts
    /// side by side. Without an option every check runs.
    pub fn part(&self) -> &'static str {
        match self {
            Check::Tool(["check_links"]) => "--links",
            Check::Tool(["mutation_check"]) => "--mutations",
            _ => "--rest",
        }
    }

    /// Whether this check runs under the option. `--quick` is the rest without the Rust test
    /// suites, whose build takes longer than every other check together.
    fn runs_under(&self, option: &str) -> bool {
        match option {
            "--quick" => self.part() == "--rest" && !matches!(self, Check::Tests(_)),
            part => part == self.part(),
        }
    }

    /// The command line, given the `site-tools` executable.
    pub fn argv(&self, exe: &str) -> Vec<String> {
        match self {
            Check::Tool(args) => std::iter::once(exe)
                .chain(args.iter().copied())
                .map(str::to_owned)
                .collect(),
            // Windows cannot replace a running executable, so a check_site started from
            // target/debug would fail to rebuild itself there (os error 5).
            Check::Tests(suites) => ["cargo", "test", "--locked"]
                .into_iter()
                .chain(
                    cfg!(windows)
                        .then_some(["--target-dir", "target/check-site"])
                        .into_iter()
                        .flatten(),
                )
                .map(str::to_owned)
                .chain(
                    suites
                        .iter()
                        .flat_map(|s| ["--test".to_owned(), (*s).to_owned()]),
                )
                .collect(),
            Check::External(args) => args.iter().map(|a| (*a).to_owned()).collect(),
        }
    }
}

/// What check_site needs from its surroundings; tests substitute each part.
pub trait Host {
    /// The CI_EVENT environment variable.
    fn event(&self) -> Option<String>;
    fn git(&mut self) -> &mut dyn Git;
    /// The `site-tools` executable the checks run.
    fn exe(&self) -> String;
    /// Render the site; the rendered directory.
    fn build(&mut self) -> Result<PathBuf, String>;
    /// A temporary checked tree: the rendered site plus the tooling and fixtures beside it.
    fn checked(&mut self, rendered: &Path) -> Result<PathBuf, String>;
    /// Run a command to completion; its exit code. `checked` is the checked tree the
    /// Rust suites read.
    fn run(&mut self, argv: &[String], cwd: &Path, checked: Option<&Path>) -> Result<i32, String>;
    fn say(&mut self, text: &str) {
        let _ = crate::print_text(text, false);
    }
}

pub struct System<'a> {
    pub root: &'a Path,
    git: SystemGit<'a>,
    temporary: Option<tempfile::TempDir>,
}

impl<'a> System<'a> {
    pub fn new(root: &'a Path) -> Self {
        System {
            root,
            git: SystemGit { root },
            temporary: None,
        }
    }
}

/// `shutil.copytree(source, destination, ignore=...)`: the destination must not exist.
pub(crate) fn copy_tree(
    source: &Path,
    destination: &Path,
    skip: &dyn Fn(&Path) -> bool,
) -> Result<(), String> {
    copy_tree_with(source, destination, skip, &mut None)
}

type LinkFn<'link> = &'link dyn Fn(&Path, &Path) -> std::io::Result<()>;

fn copy_exclusive(
    source: &Path,
    target: &Path,
    os: &dyn Fn(std::io::Error, &Path) -> String,
) -> Result<(), String> {
    let mut src = std::fs::File::open(source).map_err(|e| os(e, source))?;
    let meta = src.metadata().map_err(|e| os(e, source))?;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
        opts.mode(meta.mode() & 0o777);
    }
    let mut dst = opts.open(target).map_err(|e| os(e, target))?;
    let copied =
        std::io::copy(&mut src, &mut dst).and_then(|_| dst.set_permissions(meta.permissions()));
    if let Err(e) = copied {
        drop(dst);
        let _ = std::fs::remove_file(target);
        return Err(os(e, target));
    }
    Ok(())
}

/// Shared tree copier; when `link` holds `Some`, files are hard-linked until the first
/// non-fatal link failure, after which the rest of the tree is copied. Callers passing `Some`
/// must treat `destination` as read-only (as `SITE_CHECKED` is).
fn copy_tree_with(
    source: &Path,
    destination: &Path,
    skip: &dyn Fn(&Path) -> bool,
    link: &mut Option<LinkFn<'_>>,
) -> Result<(), String> {
    let os = |e: std::io::Error, path: &Path| {
        crate::py::oserror_str(&e, &path.to_string_lossy(), crate::py::OsStyle::Native)
    };
    std::fs::create_dir(destination).map_err(|e| os(e, destination))?;
    let entries = std::fs::read_dir(source).map_err(|e| os(e, source))?;
    for entry in entries {
        let entry = entry.map_err(|e| os(e, source))?;
        let path = entry.path();
        if skip(&path) {
            continue;
        }
        let target = destination.join(entry.file_name());
        if path.is_dir() {
            copy_tree_with(&path, &target, skip, link)?;
        } else if let Some(f) = *link {
            match f(&path, &target) {
                Ok(()) => {}
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::AlreadyExists | std::io::ErrorKind::NotFound
                    ) =>
                {
                    return Err(os(e, &target));
                }
                Err(_) => {
                    *link = None;
                    // A case collision can point at an earlier hard link. Keep the
                    // create_new handle so fallback never truncates the original.
                    copy_exclusive(&path, &target, &os)?;
                }
            }
        } else {
            copy_exclusive(&path, &target, &os)?;
        }
    }
    Ok(())
}

// Break any hard link to the rendered file before writing the overlay.
fn copy_overlay(source: &Path, target: &Path) -> Result<(), String> {
    if let Err(error) = std::fs::remove_file(target)
        && error.kind() != std::io::ErrorKind::NotFound
    {
        return Err(crate::py::oserror_str(
            &error,
            &target.to_string_lossy(),
            crate::py::OsStyle::Errno,
        ));
    }
    std::fs::copy(source, target).map_err(|error| {
        crate::py::oserror_str(&error, &source.to_string_lossy(), crate::py::OsStyle::Errno)
    })?;
    Ok(())
}

impl Host for System<'_> {
    fn event(&self) -> Option<String> {
        std::env::var("CI_EVENT").ok()
    }

    fn git(&mut self) -> &mut dyn Git {
        &mut self.git
    }

    fn exe(&self) -> String {
        std::env::current_exe()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| "site-tools".into()) // LCOV_EXCL_LINE: cannot run in a passing suite: current_exe failing
    }

    fn build(&mut self) -> Result<PathBuf, String> {
        crate::build_site::build(self.root, self.root)
    }

    fn checked(&mut self, rendered: &Path) -> Result<PathBuf, String> {
        let temporary = tempfile::tempdir().map_err(|e| e.to_string())?;
        let checked = temporary.path().join("site");
        self.temporary = Some(temporary);
        // Add only the tooling and fixtures the checks need beside the built files.
        // Copying public source files here would hide omissions from Jekyll's output.
        // Hard-link the rendered output when the filesystem allows it; SITE_CHECKED is
        // read-only, and any non-fatal link failure (other than AlreadyExists or NotFound) falls
        // back to copying for the rest of the tree.
        let mut link: Option<LinkFn<'_>> = Some(&|from, to| std::fs::hard_link(from, to));
        copy_tree_with(rendered, &checked, &|_| false, &mut link)?;
        let crate_target = self.root.join("scripts").join("target");
        let skip = |path: &Path| {
            path.file_name().is_some_and(|n| n == "__pycache__") || path == crate_target
        };
        for name in [
            "scripts",
            // The release-refresh tests compare committed pages with this data.
            "_data",
            // The calculator defaults test reads each form's served values from here.
            "_includes",
            // The mutation check's copy and the residency test read the calculator layout.
            "_layouts",
            ".agents",
            "docs",
            "README.md",
            "_config.yml",
            "assets/social-card-template.svg",
        ] {
            let source = self.root.join(name);
            let target = checked.join(name);
            if source.is_dir() {
                copy_tree(&source, &target, &skip)?;
            } else {
                copy_overlay(&source, &target)?;
            }
        }
        Ok(checked)
    }

    fn run(&mut self, argv: &[String], cwd: &Path, checked: Option<&Path>) -> Result<i32, String> {
        let mut command = Command::new(&argv[0]);
        // Each site-tools command finds its site from its working directory.
        command
            .args(&argv[1..])
            .current_dir(cwd)
            .env_remove("SITE_ROOT");
        if let Some(checked) = checked {
            command.env("SITE_CHECKED", checked);
        }
        let status = command
            .status()
            .map_err(|e| crate::py::oserror_str(&e, &argv[0], crate::py::OsStyle::Native))?;
        #[cfg(unix)]
        if let Some(signal) = std::os::unix::process::ExitStatusExt::signal(&status) {
            return Ok(-signal);
        }
        Ok(status.code().unwrap_or(1))
    }
}

const USAGE: &str = include_str!("help/check_site.usage");
const PARSER: crate::pyargs::Parser = crate::pyargs::Parser {
    prog: "site-tools check_site",
    usage: USAGE,
    help: include_str!("help/check_site.txt"),
    flags: &[
        "--offline",
        "--ci",
        "--ci-metadata-only",
        "--links",
        "--mutations",
        "--rest",
        "--quick",
    ],
    exclusive: &[
        "--ci-metadata-only",
        "--links",
        "--mutations",
        "--rest",
        "--quick",
    ],
    required: false,
};

fn run_check(
    host: &mut dyn Host,
    step: &Check,
    exe: &str,
    root: &Path,
    checked: Option<&Path>,
    extra: &[&str],
) -> Result<i32, String> {
    let mut argv = step.argv(exe);
    argv.extend(extra.iter().map(|a| (*a).to_owned()));
    let cwd = match (step, checked) {
        (Check::Tests(_), _) => root.join("scripts"),
        (_, Some(checked)) => checked.to_path_buf(),
        (_, None) => root.to_path_buf(),
    };
    let line = argv.join(" ");
    host.say(&format!("running {line}\n"));
    let started = Instant::now();
    let result = host.run(&argv, &cwd, checked);
    host.say(&format!(
        "elapsed {:.3}s: {line}\n",
        started.elapsed().as_secs_f64()
    ));
    result
}

/// Run one step, recording any non-zero exit code in `failed` so a single run surfaces every
/// failing check instead of stopping at the first stale generated file.
fn record_check(
    host: &mut dyn Host,
    step: &Check,
    exe: &str,
    root: &Path,
    checked: Option<&Path>,
    extra: &[&str],
    failed: &mut Vec<(i32, String)>,
) -> Result<(), String> {
    let code = run_check(host, step, exe, root, checked, extra)?;
    if code != 0 {
        let mut argv = step.argv(exe);
        argv.extend(extra.iter().map(|a| (*a).to_owned()));
        failed.push((code, argv.join(" ")));
    }
    Ok(())
}

/// Builds the site and copies it for the checks. `part` skips the checks around the build unless
/// it is the part that runs them.
fn prepare_site(
    host: &mut dyn Host,
    exe: &str,
    root: &Path,
    part: Option<&str>,
    failed: &mut Vec<(i32, String)>,
) -> Result<(PathBuf, usize), String> {
    let runs = |step: &&Check| part.is_none_or(|part| step.runs_under(part));
    let mut count = 0;
    for step in BEFORE_BUILD.iter().filter(runs) {
        count += 1;
        record_check(host, step, exe, root, None, &[], failed)?;
    }
    let started = Instant::now();
    let rendered = host.build();
    host.say(&format!(
        "elapsed {:.3}s: Jekyll build\n",
        started.elapsed().as_secs_f64()
    ));
    let rendered = rendered?;
    check_metadata_excluded(&rendered)?;
    for step in AFTER_BUILD.iter().filter(runs) {
        count += 1;
        record_check(host, step, exe, root, None, &[], failed)?;
    }
    Ok((host.checked(&rendered)?, count))
}

fn run_checks(
    root: &Path,
    host: &mut dyn Host,
    part: Option<&str>,
    offline: bool,
    warn: bool,
) -> Result<u8, String> {
    // Resolved once: a `cargo test` step can replace the running binary, after which
    // Linux reports the executable as '<path> (deleted)'.
    let exe = host.exe();
    // The checks read the same checked tree and not each other's results, so each runs
    // even after another fails; one run then reports every stale file.
    let mut failed: Vec<(i32, String)> = Vec::new();
    let (checked, prep_count) = prepare_site(host, &exe, root, part, &mut failed)?;
    let steps: Vec<&Check> = CHECKS
        .iter()
        .filter(|step| part.is_none_or(|part| step.runs_under(part)))
        .collect();
    for step in &steps {
        // A pull request warns on links still failing with HTTP 429, 5xx or a timeout
        // after their retries, and on unanswered web.archive.org snapshots; the weekly
        // schedule and manual runs keep them strict.
        let extra: &[&str] = match step {
            Check::Tool(["check_links"]) if offline => &["--offline"],
            Check::Tool(["check_links"]) if warn => &["--transient-warnings"],
            _ => &[],
        };
        record_check(host, step, &exe, root, Some(&checked), extra, &mut failed)?;
    }
    let total = prep_count + steps.len();
    if let Some(&(code, _)) = failed.first() {
        let mut summary = format!("site checks failed: {} of {}\n", failed.len(), total);
        for (code, line) in &failed {
            summary.push_str(&format!("  exit {code}: {line}\n"));
        }
        host.say(&summary);
        // Match sys.exit(code)'s low-byte mapping, but never wrap a non-zero child
        // code whose low byte is 0 (such as 256 or Windows NTSTATUS 0xc0000100) to 0.
        let exit = code as u8;
        return Ok(if exit == 0 { 1 } else { exit });
    }
    host.say(if offline {
        "site checks passed (external links skipped)\n"
    } else {
        "site checks passed\n"
    });
    Ok(0)
}

pub fn main_with(root: &Path, args: &[String], host: &mut dyn Host) -> Result<u8, String> {
    let flags = match PARSER.parse(args) {
        crate::pyargs::Parsed::Flags(flags) => flags,
        crate::pyargs::Parsed::Exit(code) => return Ok(code),
    };
    let mut offline = flags.contains(&"--offline");
    let ci = flags.contains(&"--ci");
    let event = host.event();
    if flags.contains(&"--ci-metadata-only") {
        if offline || ci {
            return Ok(
                PARSER.usage_error("--ci-metadata-only cannot be combined with site-check modes")
            );
        }
        let selected = ci_metadata_only(event.as_deref(), host.git());
        host.say(if selected { "true\n" } else { "false\n" });
        return Ok(0);
    }
    offline = offline
        || (ci
            && (ci_metadata_only(event.as_deref(), host.git())
                || ci_offline(event.as_deref(), host.git())));
    run_checks(
        root,
        host,
        ["--links", "--mutations", "--rest", "--quick"]
            .into_iter()
            .find(|part| flags.contains(part)),
        offline,
        ci && event.as_deref() == Some("pull_request"),
    )
}

pub fn run(root: &Path, args: &[String]) -> Result<u8, String> {
    main_with(root, args, &mut System::new(root))
}

#[cfg(test)]
mod tests {
    use super::selection::paragraph_spans;
    use super::{Host, LinkFn, System, copy_exclusive, copy_tree, copy_tree_with};
    use std::cell::Cell;
    use std::path::Path;

    #[test]
    fn paragraph_masking_refuses_offsets_that_point_at_different_text() {
        let source: Vec<char> = "<p>cost</p>".chars().collect();
        assert_eq!(paragraph_spans(&source, "<p>cost</p>"), Some(vec![(3, 7)]));
        assert_eq!(paragraph_spans(&source, "<p>date</p>"), None);
    }

    #[test]
    fn copy_tree_copies_independent_files_so_mutation_and_removal_preserve_source() {
        let dir = tempfile::tempdir().expect("tempdir");
        let src = dir.path().join("src");
        let dst = dir.path().join("dst");
        std::fs::create_dir_all(src.join("a")).expect("create src/a");
        std::fs::create_dir_all(src.join("skip")).expect("create src/skip");
        std::fs::write(src.join("a/one.txt"), "original").expect("write one.txt");
        std::fs::write(src.join("skip/ignored.txt"), "ignored").expect("write ignored.txt");

        copy_tree(&src, &dst, &|p| p.file_name().is_some_and(|n| n == "skip"))
            .expect("copy_tree succeeds");

        assert!(!dst.join("skip").exists(), "skip dir must not be copied");
        assert_eq!(
            std::fs::read_to_string(dst.join("a/one.txt")).expect("read copied file"),
            "original"
        );
        std::fs::write(dst.join("a/one.txt"), "mutated").expect("mutate copy");
        std::fs::remove_file(dst.join("a/one.txt")).expect("remove copy");
        assert_eq!(
            std::fs::read_to_string(src.join("a/one.txt")).expect("read source file"),
            "original"
        );
    }

    fn supports_links(root: &Path, destination: &Path) -> bool {
        let probe = root.join(".link-probe");
        let linked = destination.join(".linked-probe");
        std::fs::write(&probe, []).expect("write link probe");
        let ok = std::fs::hard_link(&probe, &linked).is_ok();
        let _ = std::fs::remove_file(&linked);
        let _ = std::fs::remove_file(&probe);
        ok
    }

    #[test]
    fn copy_tree_with_hard_links_and_removing_destination_preserves_source() {
        let dir = tempfile::tempdir().expect("tempdir");
        let src = dir.path().join("src");
        let dst = dir.path().join("dst");
        std::fs::create_dir_all(src.join("sub")).expect("create src/sub");
        std::fs::write(src.join("index.html"), "home").expect("write index.html");
        std::fs::write(src.join("sub/page.html"), "page").expect("write page.html");

        let supported = supports_links(dir.path(), dir.path());
        let calls = Cell::new(0usize);
        let link_fn = |from: &Path, to: &Path| {
            calls.set(calls.get() + 1);
            std::fs::hard_link(from, to)
        };
        let mut link: Option<LinkFn<'_>> = Some(&link_fn);
        copy_tree_with(&src, &dst, &|_| false, &mut link).expect("copy_tree_with succeeds");

        assert_eq!(calls.get(), 1 + usize::from(supported));
        assert_eq!(link.is_some(), supported);
        assert_eq!(
            std::fs::read_to_string(dst.join("index.html")).expect("read index"),
            "home"
        );
        assert_eq!(
            std::fs::read_to_string(dst.join("sub/page.html")).expect("read page"),
            "page"
        );
        std::fs::remove_file(dst.join("index.html")).expect("remove index");
        std::fs::remove_dir_all(&dst).expect("remove dst");
        assert_eq!(
            std::fs::read_to_string(src.join("index.html")).expect("read src index"),
            "home"
        );
        assert_eq!(
            std::fs::read_to_string(src.join("sub/page.html")).expect("read src page"),
            "page"
        );
    }

    #[test]
    fn link_collision_and_not_found_propagate_without_falling_back() {
        let dir = tempfile::tempdir().expect("tempdir");
        let src = dir.path().join("src");
        let dst = dir.path().join("dst");
        std::fs::create_dir(&src).expect("create src");
        std::fs::write(src.join("page.html"), "second").expect("write page.html");

        let collide = |from: &Path, target: &Path| {
            std::fs::write(target, "first").expect("write colliding target");
            std::fs::hard_link(from, target)
        };
        let mut link: Option<LinkFn<'_>> = Some(&collide);
        let error = copy_tree_with(&src, &dst, &|_| false, &mut link)
            .expect_err("collision must return error");
        assert!(error.contains("page.html"), "{error}");
        assert!(link.is_some(), "AlreadyExists must not disable linking");
        assert_eq!(
            std::fs::read_to_string(dst.join("page.html")).expect("read first file"),
            "first"
        );

        let dst2 = dir.path().join("dst2");
        let missing_src = dir.path().join("absent");
        let missing = |_: &Path, target: &Path| std::fs::hard_link(&missing_src, target);
        let mut link2: Option<LinkFn<'_>> = Some(&missing);
        let error2 = copy_tree_with(&src, &dst2, &|_| false, &mut link2)
            .expect_err("NotFound must return error");
        assert!(error2.contains("page.html"), "{error2}");
        assert!(link2.is_some(), "NotFound must not disable linking");
        assert!(!dst2.join("page.html").exists(), "no stray empty file");
    }

    #[test]
    fn copy_tree_with_falls_back_mid_tree_after_cross_device_error() {
        let dir = tempfile::tempdir().expect("tempdir");
        let src = dir.path().join("src");
        let dst = dir.path().join("dst");
        std::fs::create_dir_all(src.join("a")).expect("create src/a");
        std::fs::create_dir_all(src.join("b")).expect("create src/b");
        std::fs::write(src.join("a/one.txt"), "one").expect("write one");
        std::fs::write(src.join("b/two.txt"), "two").expect("write two");
        std::fs::write(src.join("three.txt"), "three").expect("write three");

        let calls = Cell::new(0usize);
        let fail_second = |from: &Path, to: &Path| {
            let n = calls.get() + 1;
            calls.set(n);
            if n == 1 {
                std::fs::hard_link(from, to)
            } else {
                Err(std::io::Error::from(std::io::ErrorKind::CrossesDevices))
            }
        };
        let mut link: Option<LinkFn<'_>> = Some(&fail_second);
        copy_tree_with(&src, &dst, &|_| false, &mut link).expect("mid-tree fallback succeeds");

        assert_eq!(calls.get(), 2, "must stop linking after first failure");
        assert!(link.is_none(), "fallback must clear link");
        for (rel, expected) in [
            ("a/one.txt", "one"),
            ("b/two.txt", "two"),
            ("three.txt", "three"),
        ] {
            assert_eq!(
                std::fs::read_to_string(dst.join(rel)).expect("read copied file"),
                expected
            );
            std::fs::remove_file(dst.join(rel)).expect("remove copied file");
            assert_eq!(
                std::fs::read_to_string(src.join(rel)).expect("read source intact"),
                expected
            );
        }
    }

    #[test]
    fn copy_exclusive_refuses_overwrite_and_leaves_no_stray_file_on_missing_source() {
        let dir = tempfile::tempdir().expect("tempdir");
        let existing = dir.path().join("existing.txt");
        let missing = dir.path().join("missing.txt");
        let target = dir.path().join("target.txt");
        let os = |e: std::io::Error, path: &Path| {
            crate::py::oserror_str(&e, &path.to_string_lossy(), crate::py::OsStyle::Native)
        };
        assert!(
            copy_exclusive(&missing, &target, &os).is_err(),
            "missing source must fail"
        );
        assert!(!target.exists(), "failed open must not create stray target");

        std::fs::write(&existing, "keep").expect("write existing");
        std::fs::write(&target, "original").expect("write target");
        let err = copy_exclusive(&existing, &target, &os).expect_err("overwrite must fail");
        assert!(err.contains("target.txt"), "{err}");
        assert_eq!(
            std::fs::read_to_string(&target).expect("read preserved target"),
            "original"
        );
    }

    #[cfg(unix)]
    #[test]
    fn copy_exclusive_removes_target_when_copy_fails() {
        let dir = tempfile::tempdir().expect("tempdir");
        let subdir = dir.path().join("subdir");
        std::fs::create_dir(&subdir).expect("create subdir");
        let target = dir.path().join("target.txt");
        let os = |e: std::io::Error, path: &Path| {
            crate::py::oserror_str(&e, &path.to_string_lossy(), crate::py::OsStyle::Native)
        };
        assert!(
            copy_exclusive(&subdir, &target, &os).is_err(),
            "copying a directory must fail"
        );
        assert!(!target.exists(), "failed copy must remove target");
    }

    fn write_overlay(root: &Path) {
        for d in [
            "scripts",
            "_data",
            "_includes",
            "_layouts",
            ".agents",
            "docs",
            "assets",
        ] {
            std::fs::create_dir_all(root.join(d)).expect("create overlay dir");
        }
        std::fs::write(root.join("README.md"), "readme").expect("write README.md");
        std::fs::write(root.join("_config.yml"), "config").expect("write _config.yml");
        std::fs::write(
            root.join("assets/social-card-template.svg"),
            "source-content",
        )
        .expect("write svg overlay");
    }

    #[test]
    fn system_checked_overlay_unlinks_before_copy_so_rendered_file_is_preserved() {
        let dir = tempfile::tempdir().expect("tempdir");
        let rendered = dir.path().join("_site");
        std::fs::create_dir_all(rendered.join("assets")).expect("create assets");
        std::fs::write(rendered.join("index.html"), "<html></html>").expect("write index.html");
        std::fs::write(
            rendered.join("assets/social-card-template.svg"),
            "rendered-content",
        )
        .expect("write rendered svg");
        write_overlay(dir.path());

        let mut sys = System::new(dir.path());
        let checked = sys.checked(&rendered).expect("sys.checked succeeds");

        assert_eq!(
            std::fs::read_to_string(checked.join("assets/social-card-template.svg"))
                .expect("read checked svg"),
            "source-content"
        );
        assert_eq!(
            std::fs::read_to_string(rendered.join("assets/social-card-template.svg"))
                .expect("read rendered svg"),
            "rendered-content"
        );
        std::fs::write(
            checked.join("assets/social-card-template.svg"),
            "overwritten",
        )
        .expect("overwrite checked svg");
        assert_eq!(
            std::fs::read_to_string(rendered.join("assets/social-card-template.svg"))
                .expect("read rendered svg preserved"),
            "rendered-content"
        );
        assert_eq!(
            std::fs::read_to_string(dir.path().join("assets/social-card-template.svg"))
                .expect("read source svg preserved"),
            "source-content"
        );
        let original = rendered.join("index.html");
        let page = checked.join("index.html");
        let supported = supports_links(&rendered, &checked);
        std::fs::write(&original, "updated").expect("update original");
        let expected = ["<html></html>", "updated"][usize::from(supported)];
        assert_eq!(
            std::fs::read_to_string(&page).expect("read checked page"),
            expected
        );
        std::fs::remove_file(page).expect("remove checked page");
        assert_eq!(
            std::fs::read_to_string(original).expect("read original preserved"),
            "updated"
        );
    }

    #[test]
    fn system_checked_propagates_non_not_found_unlink_error() {
        let dir = tempfile::tempdir().expect("tempdir");
        let rendered = dir.path().join("_site");
        std::fs::create_dir_all(rendered.join("README.md")).expect("create README.md dir");
        write_overlay(dir.path());

        let mut sys = System::new(dir.path());
        let err = sys.checked(&rendered).expect_err("dir unlink must fail");
        assert!(err.contains("README.md"), "{err}");
        assert!(
            rendered.join("README.md").is_dir(),
            "rendered dir must remain"
        );
    }
}
