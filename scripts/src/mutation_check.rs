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
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::num::NonZero;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};

const TABLE: &str = include_str!("mutation_check/table.json");
const USAGE: &str = "usage: site-tools mutation_check\n";

const MAX_PATTERN_LENGTH: usize = 12000;
const MAX_CANDIDATE_TESTS: usize = 60;
const MIN_CANDIDATE_SCORE: u32 = 10;
const MIN_SUITE_FOR_TARGETING: usize = 40;
/// The largest integer JavaScript holds exactly.
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

/// Suites every run checks before any mutation, then those the table names.
const BASELINES: [&str; 3] = [
    "scripts/levy.test.mjs",
    "scripts/business-calculators.test.mjs",
    "scripts/individual-tax.test.mjs",
];

const STOP_WORDS: &[&str] = &[
    "the", "and", "for", "from", "with", "that", "this", "not", "are", "its", "has", "have", "was",
    "can", "per", "off", "out", "all", "one", "two", "uses", "used", "does", "when", "than",
    "into", "over", "only", "each", "more", "less", "also", "without", "instead", "before",
    "after", "under", "above", "below", "between", "returns", "gives", "takes", "keeps", "leaves",
    "adds", "drops", "skips", "accepted", "refused", "page", "result", "amount", "amounts", "rate",
    "rates",
];

/// JavaScript's `.` as a character class: anything but a line terminator.
const ANY: &str = r"[^\n\r\x{2028}\x{2029}]";
static OK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(&format!("^ok [0-9]+ - ({ANY}+)$")).expect("valid pattern"));
static NOT_OK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        "^([{}]*)not ok [0-9]+ - ({ANY}+)$",
        crate::node::SPACE
    ))
    .expect("valid pattern")
});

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

/// `node --test` on the PATH.
pub struct Node;

impl Runner for Node {
    fn verdict(&self, cwd: &Path, test: &str, options: &Options) -> Result<Verdict, String> {
        let mut command = Command::new("node");
        command.args(["--test", "--test-isolation=none", "--test-reporter=tap"]);
        if let Some(pattern) = options.name_pattern {
            command.arg(format!("--test-name-pattern={pattern}"));
        }
        command
            .arg(test)
            .current_dir(cwd)
            .env_remove("NODE_TEST_CONTEXT")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        if let Some(cache) = options.compile_cache {
            command.env("NODE_COMPILE_CACHE", cache);
        }
        let mut child = command.spawn().map_err(|e| format!("node: {e}"))?;
        let mut stdout = BufReader::new(child.stdout.take().expect("stdout is piped"));
        let mut tracker = TapTracker::new(options.collect_passed);
        let mut stopped = false;
        let mut line = Vec::new();
        while stdout
            .read_until(b'\n', &mut line)
            .map_err(|e| e.to_string())?
            > 0
        {
            if tracker.feed(&String::from_utf8_lossy(&line)) && options.fail_fast {
                stopped = true;
                // The rest of the suite cannot change the verdict.
                let _ = child.kill();
                break;
            }
            line.clear();
        }
        drop(stdout);
        let exit = child.wait().map_err(|e| e.to_string())?;
        let (caught, killer, passed) = tracker.flush();
        let status = match (stopped, exit.code()) {
            (true, _) => Status::Caught,
            (false, Some(0)) => Status::Survived,
            (false, Some(1)) if caught => Status::Caught,
            _ => Status::Invalid,
        };
        let killer = killer.filter(|_| status == Status::Caught);
        Ok(Verdict {
            status,
            killer,
            passed,
        })
    }
}

/// Reads TAP for an assertion that failed inside a test: a crafted error code, an
/// assertion at module level or a nested report quoted in an error is not one.
pub struct TapTracker {
    buffer: String,
    block: Option<Block>,
    caught: bool,
    killer: Option<String>,
    passed: Vec<String>,
    collect_passed: bool,
}

struct Block {
    name: String,
    top_level: bool,
    key_indent: String,
    in_yaml: bool,
    test_code_failure: bool,
    assertion: bool,
    assertion_name: bool,
    operator: bool,
}

impl TapTracker {
    pub fn new(collect_passed: bool) -> Self {
        TapTracker {
            buffer: String::new(),
            block: None,
            caught: false,
            killer: None,
            passed: Vec::new(),
            collect_passed,
        }
    }

    /// Takes output in any pieces; whether an assertion failure has been seen.
    pub fn feed(&mut self, chunk: &str) -> bool {
        self.buffer.push_str(chunk);
        while let Some(end) = self.buffer.find('\n') {
            let line: String = self.buffer.drain(..=end).collect();
            let line = &line[..end];
            self.line(line.strip_suffix('\r').unwrap_or(line));
        }
        self.caught
    }

    /// Whether an assertion failed, the top-level test that failed it and the passed tests.
    pub fn flush(mut self) -> (bool, Option<String>, Vec<String>) {
        let rest = std::mem::take(&mut self.buffer);
        if !rest.is_empty() {
            self.line(rest.strip_suffix('\r').unwrap_or(&rest));
        }
        (self.caught, self.killer, self.passed)
    }

    fn line(&mut self, line: &str) {
        if self.caught {
            return;
        }
        if let Some(block) = &mut self.block
            && block.in_yaml
        {
            let Some(key) = line.strip_prefix(block.key_indent.as_str()) else {
                return;
            };
            match key {
                "..." => {
                    if block.test_code_failure
                        && block.assertion
                        && block.assertion_name
                        && block.operator
                    {
                        self.caught = true;
                        if block.top_level {
                            self.killer = Some(block.name.clone());
                        }
                    }
                    self.block = None;
                }
                "failureType: 'testCodeFailure'" => block.test_code_failure = true,
                "code: 'ERR_ASSERTION'" => block.assertion = true,
                "name: 'AssertionError'" => block.assertion_name = true,
                _ => block.operator |= key.starts_with("operator: "),
            }
            return;
        }
        if self.collect_passed
            && let Some(ok) = OK.captures(line)
        {
            self.passed.push(unescape_tap_name(&ok[1]));
            self.block = None;
            return;
        }
        if let Some(not_ok) = NOT_OK.captures(line) {
            self.block = Some(Block {
                name: unescape_tap_name(&not_ok[2]),
                top_level: not_ok[1].is_empty(),
                key_indent: format!("{}  ", &not_ok[1]),
                in_yaml: false,
                test_code_failure: false,
                assertion: false,
                assertion_name: false,
                operator: false,
            });
            return;
        }
        if let Some(block) = &mut self.block {
            block.in_yaml = line.strip_prefix(block.key_indent.as_str()) == Some("---");
            if !block.in_yaml {
                self.block = None;
            }
        }
    }
}

fn unescape_tap_name(raw: &str) -> String {
    let mut name = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        match (c, chars.peek()) {
            ('\\', Some(&next @ ('\\' | '#'))) => {
                name.push(next);
                chars.next();
            }
            _ => name.push(c),
        }
    }
    name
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

/// A `--test-name-pattern` matching exactly these names, as many as fit `max_length`.
pub fn build_name_pattern<S: AsRef<str>>(names: &[S], max_length: usize) -> Option<String> {
    let mut parts: Vec<String> = Vec::new();
    let mut length = 6; // ^(?:)$
    for name in names {
        let escaped: String = name
            .as_ref()
            .chars()
            .flat_map(|c| {
                let special = ".*+?^${}()|[]\\".contains(c);
                special.then_some('\\').into_iter().chain([c])
            })
            .collect();
        let added = crate::node::length(&escaped) + usize::from(!parts.is_empty());
        if length + added > max_length {
            break;
        }
        parts.push(escaped);
        length += added;
    }
    (!parts.is_empty()).then(|| format!("^(?:{})$", parts.join("|")))
}

fn tokenize(text: &str) -> Vec<String> {
    let mut spaced = String::with_capacity(text.len());
    let mut after_lower = false;
    for c in text.chars() {
        if after_lower && c.is_ascii_uppercase() {
            spaced.push(' ');
        }
        after_lower = c.is_ascii_lowercase();
        spaced.push(c);
    }
    let mut tokens: Vec<String> = Vec::new();
    for word in spaced
        .to_lowercase()
        .split(|c: char| !c.is_ascii_lowercase() && !c.is_ascii_digit())
    {
        if word.len() >= 2 && !STOP_WORDS.contains(&word) && !tokens.iter().any(|t| t == word) {
            tokens.push(word.to_owned());
        }
    }
    tokens
}

pub struct SuiteTest {
    name: String,
    lower: String,
    tokens: HashSet<String>,
}

pub fn index_suite_tests(names: &[String]) -> Vec<SuiteTest> {
    names
        .iter()
        .map(|name| SuiteTest {
            name: name.clone(),
            lower: name.to_lowercase(),
            tokens: tokenize(name).into_iter().collect(),
        })
        .collect()
}

fn score_tokens(entry: &SuiteTest, tokens: &[String], exact: u32, partial: u32) -> u32 {
    tokens
        .iter()
        .map(|token| {
            if entry.tokens.contains(token) {
                exact
            } else if partial > 0 && token.len() >= 4 && entry.lower.contains(token.as_str()) {
                partial
            } else {
                0
            }
        })
        .sum()
}

/// The tests most likely to catch `mutation`, learned killers first.
pub fn rank_candidate_tests(
    entries: &[SuiteTest],
    mutation: &Mutation,
    killers: Option<&[String]>,
    limit: usize,
) -> Vec<String> {
    let base = mutation.file.rsplit('/').next().unwrap_or_default();
    let base = base.strip_suffix(".mjs").unwrap_or(base);
    let stem = base.strip_suffix("-result").unwrap_or(base).to_lowercase();
    let specific = stem != "business-calculators";
    let phrase = stem.replace('-', " ");
    let file_tokens = if specific {
        tokenize(&stem)
    } else {
        Vec::new()
    };
    let name_tokens = tokenize(&mutation.name);
    let mut find_tokens = tokenize(&mutation.find);
    find_tokens.retain(|token| token.len() >= 4);
    let mut scored: Vec<(&str, u32)> = entries
        .iter()
        .filter_map(|entry| {
            let mut score = if killers.is_some_and(|k| k.contains(&entry.name)) {
                200
            } else {
                0
            };
            if specific && (entry.lower.contains(&stem) || entry.lower.contains(&phrase)) {
                score += 15;
            }
            score += score_tokens(entry, &name_tokens, 12, 5);
            score += score_tokens(entry, &file_tokens, 6, 3);
            score += score_tokens(entry, &find_tokens, 4, 0);
            (score >= MIN_CANDIDATE_SCORE).then_some((entry.name.as_str(), score))
        })
        .collect();
    scored.sort_by_key(|&(_, score)| std::cmp::Reverse(score));
    scored
        .into_iter()
        .take(limit)
        .map(|(name, _)| name.to_owned())
        .collect()
}

/// Round-robin over the (engine, test file) groups, so parallel workers spread out.
pub fn interleave_queue(indices: &[usize], mutations: &[Mutation]) -> Vec<usize> {
    let mut slots: HashMap<(&str, &str), usize> = HashMap::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for &index in indices {
        let Mutation { file, test, .. } = &mutations[index];
        let slot = *slots.entry((file, test)).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[slot].push(index);
    }
    let rounds = groups.iter().map(Vec::len).max().unwrap_or(0);
    (0..rounds)
        .flat_map(|round| groups.iter().filter_map(move |group| group.get(round)))
        .copied()
        .collect()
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

/// Copies the engines, their tests and the files they read into `work/template`.
fn prepare_template(root: &Path, work: &Path, table: &Table) -> Result<PathBuf, String> {
    let template = work.join("template");
    for folder in ["assets", "scripts"] {
        let path = template.join(folder);
        std::fs::create_dir_all(&path).map_err(io_error(&path))?;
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
        handles
            .into_iter()
            .map(|h| {
                h.join()
                    .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
            })
            .collect()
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
    let work = tempfile::Builder::new()
        .prefix("mutation-check-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    let work = work.path();
    let template = prepare_template(root, work, table)?;
    let suites = run_baselines(runner, &template, table)?;
    let mut sources: HashMap<&str, String> = HashMap::new();
    for mutation in table.controls.iter().chain(&table.mutations) {
        if !sources.contains_key(mutation.file.as_str()) {
            let path = root.join(&mutation.file);
            let text = std::fs::read_to_string(&path).map_err(io_error(&path))?;
            sources.insert(&mutation.file, text);
        }
    }

    let mut results: Vec<Option<Status>> = vec![None; table.mutations.len()];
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
    let queue = interleave_queue(&ready, &table.mutations);
    let workers = (0..configured.min(queue.len().max(1)))
        .map(|index| {
            let cwd = work.join(format!("worker-{index}"));
            crate::check_site::copy_tree(&template, &cwd, &|_| false)?;
            Ok((cwd, work.join(format!("cache-{index}"))))
        })
        .collect::<Result<Vec<_>, String>>()?;

    let mut failures = 0;
    let plain = Run {
        runner,
        template: &template,
        killers: None,
        suites: None,
    };
    for control in &table.controls {
        let status = plain.check(
            &workers[0].0,
            &sources[control.file.as_str()],
            control,
            None,
        )?;
        let _ = writeln!(out, "control   {}: {}", control.name, status.label());
        if status != Status::Invalid {
            failures += 1;
        }
    }

    let killers = Killers::default();
    let run = Run {
        runner,
        template: &template,
        killers: Some(&killers),
        suites: Some(&suites),
    };
    let next = Mutex::new(0);
    let shared = Mutex::new(results);
    let (run, next, shared, queue, sources) = (&run, &next, &shared, &queue, &sources);
    let jobs = workers.iter().map(|(cwd, cache)| {
        move || -> Result<(), String> {
            loop {
                let index = {
                    let mut next = lock(next);
                    let Some(&index) = queue.get(*next) else {
                        return Ok(());
                    };
                    *next += 1;
                    index
                };
                let mutation = &table.mutations[index];
                let source = &sources[mutation.file.as_str()];
                let status = run.check(cwd, source, mutation, Some(cache))?;
                lock(shared)[index] = Some(status);
            }
        }
    });
    parallel(jobs).into_iter().collect::<Result<(), String>>()?;

    let results = std::mem::take(&mut *lock(shared));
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
    let count = table.mutations.len();
    let _ = if failures > 0 {
        writeln!(out, "mutation check: {failures} of {count} need attention")
    } else {
        writeln!(out, "mutation check: {count} mutations accounted for")
    };
    Ok(u8::from(failures > 0))
}

pub fn run(root: &Path, args: &[String]) -> Result<u8, String> {
    if !args.is_empty() {
        let _ = crate::print_text(USAGE, true);
        return Ok(2);
    }
    let workers = std::env::var_os("MUTATION_WORKERS").map(|v| v.to_string_lossy().into_owned());
    let parallelism = std::thread::available_parallelism().map_or(1, NonZero::get);
    main_with(
        root,
        &Table::embedded(),
        &Node,
        workers.as_deref(),
        parallelism,
        &mut std::io::stdout(),
    )
}

#[cfg(test)]
mod tests;
