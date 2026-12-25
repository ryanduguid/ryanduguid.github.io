// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Choose the checks that can safely run offline for a GitHub event.
use crate::htmlparser::{self, Event};
use crate::pyre::{I, M, re};
use crate::seo_core::VOID_ELEMENTS;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const METADATA_ROOT_PATHS: [&str; 6] = [
    "AGENTS.md",
    "CLAUDE.md",
    "CONTRIBUTING.md",
    "DESIGN.md",
    "README.md",
    "SECURITY.md",
];
const LINK_MARKERS: &str = r"https?://|//|href|src|url\s*\(|@import|\\|\]\(|\{[{%]|^[ +\-]---\s*$";

pub fn can_skip_live_links(event: &str, paths: &[String], diff: &str) -> bool {
    if event != "pull_request" {
        return false;
    }
    for path in paths {
        if ["scripts/", "_includes/", "_layouts/"]
            .iter()
            .any(|p| path.starts_with(p))
        {
            return false;
        }
        let suffix = crate::suffix(Path::new(path));
        if ![
            ".html", ".md", ".txt", ".css", ".svg", ".png", ".webp", ".jpg",
        ]
        .contains(&suffix.as_str())
        {
            return false;
        }
    }
    // Inspect context too: a changed value can sit below an unchanged href or url().
    re(LINK_MARKERS, I | M).search(diff).is_none()
}

const CONTAINERS: [&str; 10] = [
    "html", "body", "main", "section", "article", "div", "aside", "header", "footer", "nav",
];

fn plain_paragraph(stack: &[String], data: &str) -> bool {
    let Some((top, outer)) = stack.split_last() else {
        return false;
    };
    top == "p"
        && outer.iter().all(|t| CONTAINERS.contains(&t.as_str()))
        && re(LINK_MARKERS, I | M).search(data).is_none()
        && re(r"[<>{}\[\]=]", 0).search(data).is_none()
}

/// ParagraphParser: spans, in code points, of literal text directly inside paragraphs
/// within plain containers, or None where the Python parser raised ValueError or left
/// an element open.
pub(super) fn paragraph_spans(source: &[char], text: &str) -> Option<Vec<(usize, usize)>> {
    let mut offsets = vec![0];
    offsets.extend(
        source
            .iter()
            .enumerate()
            .filter(|(_, c)| **c == '\n')
            .map(|(i, _)| i + 1),
    );
    let mut stack: Vec<String> = Vec::new();
    let mut spans = Vec::new();
    for positioned in htmlparser::parse(text, false) {
        match positioned.event {
            Event::StartTag(tag, _) => {
                if tag == "p" && stack.iter().any(|t| t == "p") {
                    return None;
                }
                if !VOID_ELEMENTS.contains(&tag.as_str()) {
                    stack.push(tag);
                }
            }
            Event::EndTag(tag) => {
                if stack.pop().is_none_or(|top| top != tag) {
                    return None;
                }
            }
            Event::StartEndTag(tag, _) => {
                if !VOID_ELEMENTS.contains(&tag.as_str()) {
                    return None;
                }
            }
            Event::Data(data) => {
                if !plain_paragraph(&stack, &data) {
                    continue;
                }
                let start = offsets[positioned.line - 1] + positioned.offset;
                let length = data.chars().count();
                let found = source.get(start..start + length);
                if !found.is_some_and(|f| f.iter().copied().eq(data.chars())) {
                    return None;
                }
                spans.push((start, start + length));
            }
            _ => {}
        }
    }
    stack.is_empty().then_some(spans)
}

/// Mask only literal paragraph data, retaining every other source character.
pub fn paragraph_structure(source: &str) -> Option<String> {
    let mut prefix = "";
    let mut source = source;
    if source
        .trim_start_matches(['\u{feff}', ' ', '\t', '\r', '\n'])
        .starts_with("---")
        && !source.starts_with("---\n")
    {
        return None;
    }
    if source.starts_with("---\n") {
        let end = source[3..].find("\n---\n")? + 3;
        (prefix, source) = source.split_at(end + 5);
    }
    // The site's head (literal arguments only), header and footer are balanced includes.
    // The exact stylesheet version expression reads only _config.yml, the social-card
    // expressions only _data/social_cards.json and the tool release version expressions only
    // _data/tool_releases.json, whose changes keep live checks; all stay in the compared
    // structure, so base and candidate must match. Other Liquid stays conservative.
    let templates = re(
        concat!(
            r"\{%\s*include\s+site-(?:header|footer)\.html\s*%\}",
            r#"|\{%\s*include\s+site-head\.html(?:\s+[a-z_]+=(?:"[^"%{}]*"|true|false))*\s*%\}"#,
            r"|(?<!\{)\{\{ site\.asset_version \}\}(?!\})",
            r"|(?<!\{)\{\{ site\.data\.social_cards(?:\.[a-z]+|\['individual-tax'\])\.(?:output|alt) \}\}(?!\})",
            r#"|(?<!\{)\{\{ site\.data\.tool_releases\["[a-z]+(?:-[a-z]+)*"\]\.version \}\}(?!\})"#
        ),
        0,
    )
    .sub("", source);
    if re(r"\{[{%]|\x00", 0).search(&templates).is_some() {
        return None;
    }
    // ponytail: recognise direct paragraph text only; widen for an evidenced prose case.
    let chars: Vec<char> = source.chars().collect();
    let spans = paragraph_spans(&chars, source)?;
    if spans.is_empty() {
        return None;
    }
    let mut masked = String::from(prefix);
    let mut at = 0;
    for (start, end) in spans {
        masked.extend(&chars[at..start]);
        masked.push('\0');
        at = end;
    }
    masked.extend(&chars[at..]);
    Some(masked)
}

/// Why a Git read failed; every failure keeps the full checks.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum GitError {
    /// CalledProcessError: Git exited non-zero.
    Called,
    /// OSError: Git could not start.
    Os,
    /// UnicodeError: the output was not UTF-8.
    Unicode,
    /// TimeoutExpired.
    Timeout,
}

/// `subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True)`.
pub trait Git {
    /// Git's standard output, decoded as UTF-8 with universal newlines. With `timeout`,
    /// Git is killed after 30 seconds.
    fn run(&mut self, args: &[&str], timeout: bool) -> Result<String, GitError>;
}

pub struct SystemGit<'a> {
    pub root: &'a Path,
}

impl Git for SystemGit<'_> {
    fn run(&mut self, args: &[&str], timeout: bool) -> Result<String, GitError> {
        let mut child = Command::new("git")
            .args(args)
            .current_dir(self.root)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| GitError::Os)?;
        let read = |mut pipe: Box<dyn std::io::Read + Send>| {
            std::thread::spawn(move || {
                let mut bytes = Vec::new();
                let _ = pipe.read_to_end(&mut bytes);
                bytes
            })
        };
        let stdout = read(Box::new(child.stdout.take().expect("piped")));
        let started = Instant::now();
        let status = loop {
            match child.try_wait().map_err(|_| GitError::Os)? {
                Some(status) => break status,
                None if timeout && started.elapsed() >= Duration::from_secs(30) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(GitError::Timeout);
                }
                None => std::thread::sleep(Duration::from_millis(5)),
            }
        };
        let bytes = stdout.join().unwrap_or_default();
        let text = String::from_utf8(bytes).map_err(|_| GitError::Unicode)?;
        if !status.success() {
            return Err(GitError::Called);
        }
        Ok(text.replace("\r\n", "\n").replace('\r', "\n"))
    }
}

/// `ci_offline()` for the CI_EVENT value `event`.
pub fn ci_offline(event: Option<&str>, git: &mut dyn Git) -> bool {
    // Branch protection admits a push to main only after its pull request's checks, which
    // keep live checks for any link change. The weekly schedule keeps the full live sweep.
    match event {
        Some("push") => true,
        Some("pull_request") => pull_request_offline(git).unwrap_or(false),
        _ => false,
    }
}

fn pull_request_offline(git: &mut dyn Git) -> Result<bool, GitError> {
    // The first parent of GitHub's pull-request merge commit is its base tip.
    let names = git.run(
        &[
            "diff",
            "--name-only",
            "--no-renames",
            "-z",
            "HEAD^1",
            "HEAD",
        ],
        false,
    )?;
    let paths: Vec<String> = names
        .split('\0')
        .filter(|p| !p.is_empty())
        .map(str::to_owned)
        .collect();
    // Decide conservatively before reading a diff for an unknown file type.
    if !can_skip_live_links("pull_request", &paths, "") {
        return Ok(false);
    }
    let mut args = vec![
        "diff",
        "--no-ext-diff",
        "--unified=1000000",
        "HEAD^1",
        "HEAD",
        "--",
    ];
    args.extend(paths.iter().map(String::as_str));
    let diff = git.run(&args, false)?;
    if can_skip_live_links("pull_request", &paths, &diff) {
        return Ok(true);
    }
    only_paragraphs_changed(git, &paths, &diff)
}

fn only_paragraphs_changed(
    git: &mut dyn Git,
    paths: &[String],
    diff: &str,
) -> Result<bool, GitError> {
    if paths.is_empty() || paths.iter().any(|p| crate::suffix(Path::new(p)) != ".html") {
        return Ok(false);
    }
    if re(
        r"^(?:old mode|new mode|new file mode|deleted file mode|Binary files|GIT binary patch)",
        M,
    )
    .search(diff)
    .is_some()
    {
        return Ok(false);
    }
    for path in paths {
        let mut versions = Vec::new();
        for revision in ["HEAD^1", "HEAD"] {
            versions.push(git.run(
                &["show", "--no-textconv", &format!("{revision}:{path}")],
                false,
            )?);
        }
        let before = paragraph_structure(&versions[0]);
        let after = paragraph_structure(&versions[1]);
        if versions[0] == versions[1] || before.is_none() || before != after {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Only unpublished documents may omit browser execution.
pub fn is_metadata_only(event: &str, paths: &[String]) -> bool {
    if event != "pull_request" || paths.is_empty() {
        return false;
    }
    paths.iter().all(|path| {
        !path.chars().any(|c| (c as u32) < 32 || c == '\\')
            && !path.split('/').any(|part| ["", ".", ".."].contains(&part))
            && (METADATA_ROOT_PATHS.contains(&path.as_str()) || path.starts_with("docs/"))
    })
}

/// `ci_metadata_only()` for the CI_EVENT value `event`.
pub fn ci_metadata_only(event: Option<&str>, git: &mut dyn Git) -> bool {
    if event != Some("pull_request") {
        return false;
    }
    let Ok(commit) = git.run(&["cat-file", "-p", "HEAD"], true) else {
        return false;
    };
    let header = commit
        .split_once("\n\n")
        .map_or(commit.as_str(), |(h, _)| h);
    if crate::py::splitlines(header)
        .iter()
        .filter(|line| line.starts_with("parent "))
        .count()
        != 2
    {
        return false;
    }
    let Ok(output) = git.run(
        &[
            "diff",
            "--name-only",
            "--no-renames",
            "-z",
            "HEAD^1",
            "HEAD",
            "--",
        ],
        true,
    ) else {
        return false;
    };
    let Some(names) = output.strip_suffix('\0') else {
        return false;
    };
    let paths: Vec<String> = names.split('\0').map(str::to_owned).collect();
    is_metadata_only("pull_request", &paths)
}

/// Fail when a build change invalidates the metadata-only CI boundary.
pub fn check_metadata_excluded(rendered: &Path) -> Result<(), String> {
    for path in METADATA_ROOT_PATHS.iter().chain(&["docs"]) {
        if rendered.join(path).exists() {
            return Err(format!(
                "CI metadata path reached the rendered site: {path}"
            ));
        }
    }
    Ok(())
}
