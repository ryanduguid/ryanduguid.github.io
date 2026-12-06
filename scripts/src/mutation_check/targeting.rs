// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Choosing the tests most likely to catch a mutation, and the order mutations run in.
use super::Mutation;
use std::collections::{HashMap, HashSet};

pub const MAX_PATTERN_LENGTH: usize = 12000;
pub const MAX_CANDIDATE_TESTS: usize = 60;
const MIN_CANDIDATE_SCORE: u32 = 10;
pub const MIN_SUITE_FOR_TARGETING: usize = 40;

const STOP_WORDS: &str = "the and for from with that this not are its has have was can per off out \
    all one two uses used does when than into over only each more less also without instead before \
    after under above below between returns gives takes keeps leaves adds drops skips accepted \
    refused page result amount amounts rate rates";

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

pub(super) fn tokenize(text: &str) -> Vec<String> {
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
        if word.len() >= 2
            && !STOP_WORDS.split_whitespace().any(|stop| stop == word)
            && !tokens.iter().any(|t| t == word)
        {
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
