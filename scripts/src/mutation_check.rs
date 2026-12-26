// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Do the calculator tests notice a wrong engine? Each named mutation in
//! `mutation_check/table.json` is one plausible money error. It is applied to a
//! temporary copy of the engines, never to `assets/`, and the engine's own Node tests
//! must then fail on an assertion. A mutation that survives fails this command, and so
//! does a run that ends any other way, such as a module that will not load: that shows
//! nothing about the tests. The controls prove it. A `find` that no longer matches
//! exactly once also fails, so the table cannot go stale.
//!
//! Run with: site-tools mutation_check
pub mod report;
mod tap;
mod targeting;

use serde_json::Value;
use std::collections::HashMap;
use std::io::Write;
use std::num::NonZero;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
pub use tap::{Node, TapTracker};
use targeting::{MAX_CANDIDATE_TESTS, MAX_PATTERN_LENGTH, MIN_SUITE_FOR_TARGETING};
pub use targeting::{
    SuiteTest, build_name_pattern, index_suite_tests, interleave_queue, rank_candidate_tests,
};

const TABLE: &str = include_str!("mutation_check/table.json");
const USAGE: &str = "usage: site-tools mutation_check [--shard INDEX/TOTAL | --write INPUT_DIR]\n";

/// The largest integer JavaScript holds exactly.
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

/// Suites every run checks before any mutation, then those the table names.
const BASELINES: [&str; 3] = [
    "scripts/levy.test.mjs",
    "scripts/business-calculators.test.mjs",
    "scripts/individual-tax.test.mjs",
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mutation {
    pub name: String,
    /// The engine the mutation changes.
    pub file: String,
    /// The Node test file that must catch it.
    pub test: String,
    pub find: String,
    pub replace: String,
}

pub struct Table {
    /// Test files copied beside the engines.
    pub test_files: Vec<String>,
    /// Files and folders the tests read.
    pub shared: Vec<String>,
    /// Runs that must read as invalid, not as caught.
    pub controls: Vec<Mutation>,
    pub mutations: Vec<Mutation>,
}

impl Table {
    /// The table built into this binary.
    pub fn embedded() -> Table {
        let value: Value = serde_json::from_str(TABLE).expect("table.json is JSON");
        let list = |key: &str| value[key].as_array().expect("table.json lists").clone();
        let text = |item: &Value, key: &str| item[key].as_str().expect("strings").to_owned();
        let strings = |key| {
            list(key)
                .iter()
                .map(|s| s.as_str().expect("strings").to_owned())
                .collect()
        };
        let mutations = |key| {
            list(key)
                .iter()
                .map(|m| Mutation {
                    name: text(m, "name"),
                    file: text(m, "file"),
                    test: text(m, "test"),
                    find: text(m, "find"),
                    replace: text(m, "replace"),
                })
                .collect()
        };
        Table {
            test_files: strings("test_files"),
            shared: strings("shared"),
            controls: mutations("controls"),
            mutations: mutations("mutations"),
        }
    }

    /// Keep every nth mutation, leaving the controls intact on every runner.
    fn select_shard(&mut self, shard: &str) -> Option<()> {
        let (index, total) = shard.split_once('/')?;
        let index = index.parse::<usize>().ok()?;
        let total = total.parse::<usize>().ok()?;
        if !(1..=total).contains(&index) || total > self.mutations.len() {
            return None;
        }
        self.mutations = self
            .mutations
            .drain(..)
            .skip(index - 1)
            .step_by(total)
            .collect();
        Some(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Caught,
    Survived,
    Invalid,
    /// The text to change is not in the engine exactly once.
    Stale,
}

impl Status {
    fn label(self) -> &'static str {
        match self {
            Status::Caught => "caught",
            Status::Survived => "survived",
            Status::Invalid => "invalid",
            Status::Stale => "stale",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Verdict {
    pub status: Status,
    /// The top-level test whose assertion failed.
    pub killer: Option<String>,
    /// Top-level tests that passed, when collected.
    pub passed: Vec<String>,
}

pub struct Options<'a> {
    pub name_pattern: Option<&'a str>,
    /// Stop the run at the first real assertion failure.
    pub fail_fast: bool,
    pub collect_passed: bool,
    pub compile_cache: Option<&'a Path>,
}

/// Runs one Node test file: the seam the tests replace.
pub trait Runner: Sync {
    fn verdict(&self, cwd: &Path, test: &str, options: &Options) -> Result<Verdict, String>;
}

/// The worker count: MUTATION_WORKERS or the parallelism, at most one a task.
pub fn resolve_worker_count(
    requested: Option<&str>,
    parallelism: usize,
    tasks: usize,
) -> Result<usize, String> {
    let quoted = || serde_json::to_string(requested.unwrap_or_default()).expect("a string");
    let count = match requested
        .map(crate::node::trim)
        .filter(|raw| !raw.is_empty())
    {
        None => parallelism.max(1),
        Some(raw) => {
            if raw.starts_with('0') || !raw.bytes().all(|b| b.is_ascii_digit()) {
                return Err(format!(
                    "MUTATION_WORKERS must be a positive integer, got {}",
                    quoted()
                ));
            }
            match raw.parse::<u64>() {
                Ok(n) if n <= MAX_SAFE_INTEGER => usize::try_from(n).unwrap_or(usize::MAX),
                _ => {
                    return Err(format!(
                        "MUTATION_WORKERS must be a safe positive integer, got {}",
                        quoted()
                    ));
                }
            }
        }
    };
    Ok(count.min(tasks.max(1)))
}

/// `source.replace(find, replace)`: the first match, with JavaScript's `$` patterns.
pub fn replace_first(source: &str, find: &str, replace: &str) -> String {
    let Some(at) = source.find(find) else {
        return source.to_owned();
    };
    let (before, after) = (&source[..at], &source[at + find.len()..]);
    let mut text = String::from(before);
    let mut chars = replace.chars().peekable();
    while let Some(c) = chars.next() {
        let inserted = match (c, chars.peek()) {
            ('$', Some('$')) => "$",
            ('$', Some('&')) => find,
            ('$', Some('`')) => before,
            ('$', Some('\'')) => after,
            _ => {
                text.push(c);
                continue;
            }
        };
        text.push_str(inserted);
        chars.next();
    }
    text.push_str(after);
    text
}

type Killers = Mutex<HashMap<(String, String), Vec<String>>>;
type Suites = HashMap<String, Vec<SuiteTest>>;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn io_error(path: &Path) -> impl Fn(std::io::Error) -> String + '_ {
    move |e| format!("{}: {e}", path.display())
}

/// Checks mutations against copies of `template`.
pub struct Run<'a> {
    pub runner: &'a dyn Runner,
    pub template: &'a Path,
    /// The tests that caught earlier mutations of each engine and test file.
    pub killers: Option<&'a Killers>,
    /// The passing tests of each suite.
    pub suites: Option<&'a Suites>,
}

impl Run<'_> {
    fn target_pattern(&self, mutation: &Mutation) -> Option<String> {
        let key = (mutation.file.clone(), mutation.test.clone());
        let known = self.killers.and_then(|k| lock(k).get(&key).cloned());
        if let Some(entries) = self.suites.and_then(|s| s.get(&mutation.test))
            && entries.len() > MIN_SUITE_FOR_TARGETING
        {
            let ranked =
                rank_candidate_tests(entries, mutation, known.as_deref(), MAX_CANDIDATE_TESTS);
            if !ranked.is_empty() && ranked.len() < entries.len() {
                return build_name_pattern(&ranked, MAX_PATTERN_LENGTH);
            }
        }
        known.and_then(|k| build_name_pattern(&k, MAX_PATTERN_LENGTH))
    }

    fn status(
        &self,
        cwd: &Path,
        mutation: &Mutation,
        compile_cache: Option<&Path>,
    ) -> Result<Status, String> {
        let mut options = Options {
            name_pattern: None,
            fail_fast: true,
            collect_passed: false,
            compile_cache,
        };
        // A few likely tests first; the whole suite decides when they pass.
        let pattern = self.target_pattern(mutation);
        if pattern.is_some() {
            options.name_pattern = pattern.as_deref();
            let fast = self.runner.verdict(cwd, &mutation.test, &options)?;
            if fast.status == Status::Caught {
                return Ok(Status::Caught);
            }
            options.name_pattern = None;
        }
        let full = self.runner.verdict(cwd, &mutation.test, &options)?;
        if let (Some(killers), Some(killer)) = (self.killers, full.killer) {
            let mut killers = lock(killers);
            let known = killers
                .entry((mutation.file.clone(), mutation.test.clone()))
                .or_default();
            if !known.contains(&killer) {
                known.push(killer);
            }
        }
        Ok(full.status)
    }

    /// Applies `mutation` to `source` in `cwd`, runs its tests and restores the engine.
    pub fn check(
        &self,
        cwd: &Path,
        source: &str,
        mutation: &Mutation,
        compile_cache: Option<&Path>,
    ) -> Result<Status, String> {
        let target = cwd.join(&mutation.file);
        let mutated = replace_first(source, &mutation.find, &mutation.replace);
        std::fs::write(&target, mutated).map_err(io_error(&target))?;
        let status = self.status(cwd, mutation, compile_cache);
        let original = self.template.join(&mutation.file);
        std::fs::copy(&original, &target).map_err(io_error(&original))?;
        status
    }
}

/// Copies the engines, their tests and the files they read into a new directory.
fn prepare_template(root: &Path, template: PathBuf, table: &Table) -> Result<PathBuf, String> {
    std::fs::create_dir(&template).map_err(io_error(&template))?;
    for folder in ["assets", "scripts"] {
        let path = template.join(folder);
        std::fs::create_dir(&path).map_err(io_error(&path))?;
    }
    let assets = root.join("assets");
    for entry in std::fs::read_dir(&assets).map_err(io_error(&assets))? {
        let name = entry.map_err(io_error(&assets))?.file_name();
        if name.to_string_lossy().ends_with(".mjs") {
            let source = assets.join(&name);
            std::fs::copy(&source, template.join("assets").join(&name))
                .map_err(io_error(&source))?;
        }
    }
    for test in &table.test_files {
        let source = root.join(test);
        std::fs::copy(&source, template.join(test)).map_err(io_error(&source))?;
    }
    for shared in &table.shared {
        let (source, target) = (root.join(shared), template.join(shared));
        let parent = target.parent().expect("a shared path has a parent");
        std::fs::create_dir_all(parent).map_err(io_error(parent))?;
        if source.is_dir() {
            crate::check_site::copy_tree(&source, &target, &|_| false)?;
        } else {
            std::fs::copy(&source, &target).map_err(io_error(&source))?;
        }
    }
    Ok(template)
}

/// Runs `jobs` on scoped threads; the results in order.
fn parallel<T: Send, F: FnOnce() -> T + Send>(jobs: impl IntoIterator<Item = F>) -> Vec<T> {
    std::thread::scope(|scope| {
        let handles: Vec<_> = jobs.into_iter().map(|job| scope.spawn(job)).collect();
        let joined = handles
            .into_iter()
            .map(|h| h.join().expect("a worker panicked"));
        joined.collect()
    })
}

/// Each suite must pass unchanged; its passing tests guide the targeted runs.
fn run_baselines(runner: &dyn Runner, template: &Path, table: &Table) -> Result<Suites, String> {
    let mut tests: Vec<&str> = BASELINES.to_vec();
    for mutation in &table.mutations {
        if !tests.contains(&mutation.test.as_str()) {
            tests.push(&mutation.test);
        }
    }
    let options = Options {
        name_pattern: None,
        fail_fast: false,
        collect_passed: true,
        compile_cache: None,
    };
    let options = &options;
    let verdicts = parallel(
        tests
            .iter()
            .map(|&test| move || runner.verdict(template, test, options)),
    );
    let verdicts = verdicts.into_iter().collect::<Result<Vec<_>, _>>()?;
    let mut suites = Suites::new();
    for (test, verdict) in tests.into_iter().zip(verdicts) {
        if verdict.status != Status::Survived {
            return Err(format!("{test} fails before any mutation"));
        }
        suites.insert(test.to_owned(), index_suite_tests(&verdict.passed));
    }
    Ok(suites)
}

/// Each engine's text, read once from the site.
fn read_sources<'a>(root: &Path, table: &'a Table) -> Result<HashMap<&'a str, String>, String> {
    let mut sources = HashMap::new();
    for mutation in table.controls.iter().chain(&table.mutations) {
        if !sources.contains_key(mutation.file.as_str()) {
            let path = root.join(&mutation.file);
            let text = std::fs::read_to_string(&path).map_err(io_error(&path))?;
            sources.insert(mutation.file.as_str(), text);
        }
    }
    Ok(sources)
}

/// Stale results for mutations whose text is not in their engine exactly once, and the
/// indices of the rest.
fn find_stale(table: &Table, sources: &HashMap<&str, String>) -> (Vec<Option<Status>>, Vec<usize>) {
    let mut results = vec![None; table.mutations.len()];
    let mut ready = Vec::new();
    for (index, mutation) in table.mutations.iter().enumerate() {
        if sources[mutation.file.as_str()]
            .matches(&mutation.find)
            .count()
            == 1
        {
            ready.push(index);
        } else {
            results[index] = Some(Status::Stale);
        }
    }
    (results, ready)
}

/// Checks each control, which must read as invalid; the number that do not.
fn check_controls(
    run: &Run,
    cwd: &Path,
    table: &Table,
    sources: &HashMap<&str, String>,
    out: &mut dyn Write,
) -> Result<usize, String> {
    let mut failures = 0;
    for control in &table.controls {
        let status = run.check(cwd, &sources[control.file.as_str()], control, None)?;
        let _ = writeln!(out, "control   {}: {}", control.name, status.label());
        if status != Status::Invalid {
            failures += 1;
        }
    }
    Ok(failures)
}

/// Checks the queued mutations on the workers, learning which tests catch each engine.
fn run_queue(
    run: &Run,
    workers: &[(PathBuf, PathBuf)],
    queue: &[usize],
    table: &Table,
    sources: &HashMap<&str, String>,
    results: Vec<Option<Status>>,
) -> Result<Vec<Option<Status>>, String> {
    let next = AtomicUsize::new(0);
    let shared = Mutex::new(results);
    let (next, shared) = (&next, &shared);
    let jobs = workers.iter().map(|(cwd, cache)| {
        move || -> Result<(), String> {
            loop {
                let Some(&index) = queue.get(next.fetch_add(1, Ordering::Relaxed)) else {
                    return Ok(());
                };
                let mutation = &table.mutations[index];
                let source = &sources[mutation.file.as_str()];
                let status = run.check(cwd, source, mutation, Some(cache))?;
                lock(shared)[index] = Some(status);
            }
        }
    });
    parallel(jobs).into_iter().collect::<Result<(), String>>()?;
    Ok(std::mem::take(&mut *lock(shared)))
}

/// Prints each mutation's result in table order; the number that need attention.
fn report(table: &Table, results: Vec<Option<Status>>, out: &mut dyn Write) -> usize {
    let mut failures = 0;
    for (mutation, status) in table.mutations.iter().zip(results) {
        match status.expect("every mutation has a result") {
            Status::Caught => {
                let _ = writeln!(out, "caught    {}", mutation.name);
            }
            status => {
                let label = status.label().to_uppercase();
                let _ = if status == Status::Stale {
                    writeln!(
                        out,
                        "{label}     {}: the text to change is not in {} exactly once",
                        mutation.name, mutation.file
                    )
                } else {
                    writeln!(out, "{label} {}", mutation.name)
                };
                failures += 1;
            }
        }
    }
    failures
}

/// The check against the site at `root`; the exit code.
pub fn main_with(
    root: &Path,
    table: &Table,
    runner: &dyn Runner,
    workers: Option<&str>,
    parallelism: usize,
    out: &mut dyn Write,
) -> Result<u8, String> {
    let configured = resolve_worker_count(workers, parallelism, table.mutations.len())?;
    let mut builder = tempfile::Builder::new();
    builder.prefix("mutation-check-");
    let work = builder.tempdir().map_err(|e| e.to_string())?;
    let work = work.path();
    let template = prepare_template(root, work.join("template"), table)?;
    let suites = run_baselines(runner, &template, table)?;
    let sources = read_sources(root, table)?;
    let (results, ready) = find_stale(table, &sources);
    let queue = interleave_queue(&ready, &table.mutations);
    let mut workers = Vec::new();
    for index in 0..configured.min(queue.len().max(1)) {
        let cwd = work.join(format!("worker-{index}"));
        crate::check_site::copy_tree(&template, &cwd, &|_| false)?;
        workers.push((cwd, work.join(format!("cache-{index}"))));
    }

    let plain = Run {
        runner,
        template: &template,
        killers: None,
        suites: None,
    };
    let mut failures = check_controls(&plain, &workers[0].0, table, &sources, out)?;
    let killers = Killers::default();
    let run = Run {
        killers: Some(&killers),
        suites: Some(&suites),
        ..plain
    };
    let results = run_queue(&run, &workers, &queue, table, &sources, results)?;
    failures += report(table, results, out);
    let count = table.mutations.len();
    let _ = if failures > 0 {
        writeln!(out, "mutation check: {failures} of {count} need attention")
    } else {
        writeln!(out, "mutation check: {count} mutations accounted for")
    };
    Ok(u8::from(failures > 0))
}

/// Share exactly the inputs used by check_site before the browser build minifies them.
fn write_inputs(root: &Path, output: &Path, table: &Table) -> Result<u8, String> {
    use crate::check_site::{Host, System, check_metadata_excluded};

    let rendered = root.join("_site");
    check_metadata_excluded(&rendered)?;
    let mut host = System::new(root);
    let checked = host.checked(&rendered)?;
    prepare_template(&checked, output.to_path_buf(), table)?;
    Ok(0)
}

pub fn run(root: &Path, args: &[String]) -> Result<u8, String> {
    let mut table = Table::embedded();
    match args {
        [] => {}
        [flag, output] if flag == "--write" => {
            return write_inputs(root, Path::new(output), &table);
        }
        [flag, shard] if flag == "--shard" && table.select_shard(shard).is_some() => {}
        _ => {
            let _ = crate::print_text(USAGE, true);
            return Ok(2);
        }
    }
    let workers = std::env::var_os("MUTATION_WORKERS").map(|v| v.to_string_lossy().into_owned());
    let parallelism = std::thread::available_parallelism().map_or(1, NonZero::get);
    main_with(
        root,
        &table,
        &Node,
        workers.as_deref(),
        parallelism,
        &mut std::io::stdout(),
    )
}

#[cfg(test)]
mod tests;
