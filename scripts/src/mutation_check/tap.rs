// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Running a Node test file and reading its TAP output for a real assertion failure.
use super::{Options, Runner, Status, Verdict};
use regex::Regex;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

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

/// `node --test` on the PATH.
pub struct Node;

impl Runner for Node {
    fn verdict(&self, cwd: &Path, test: &str, options: &Options) -> Result<Verdict, String> {
        self.verdict_with_timeout(cwd, test, options, Duration::from_secs(120))
    }
}

impl Node {
    pub(super) fn verdict_with_timeout(
        &self,
        cwd: &Path,
        test: &str,
        options: &Options,
        timeout: Duration,
    ) -> Result<Verdict, String> {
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
        // Read separately so a silent, stuck test cannot block the deadline.
        let started = Instant::now();
        let (tx, rx) = std::sync::mpsc::channel();
        let mut tracker = TapTracker::new(options.collect_passed);
        let fast = options.fail_fast;
        std::thread::spawn(move || {
            let mut line = Vec::new();
            let result = loop {
                let read = stdout.read_until(b'\n', &mut line);
                if !matches!(read, Ok(1..)) {
                    break read.map(|_| false);
                }
                if tracker.feed(&String::from_utf8_lossy(&line)) && fast {
                    break Ok(true);
                }
                line.clear();
            };
            let _ = tx.send((tracker, result));
        });
        let failure = format!("node: {test} did not finish within {timeout:?}");
        let Ok((tracker, result)) = rx.recv_timeout(timeout) else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(failure);
        };
        if !matches!(result, Ok(false)) {
            let _ = child.kill();
        }
        let exit = crate::node::wait(&mut child, Some(timeout.saturating_sub(started.elapsed())))
            .ok_or(failure)?;
        let stopped = result.map_err(|e| e.to_string())?;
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

    /// A line inside a failure's YAML block.
    fn yaml_line(&mut self, line: &str) {
        let block = self.block.as_mut().expect("a YAML block is open");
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
    }

    fn line(&mut self, line: &str) {
        if self.caught {
            return;
        }
        if self.block.as_ref().is_some_and(|block| block.in_yaml) {
            self.yaml_line(line);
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
