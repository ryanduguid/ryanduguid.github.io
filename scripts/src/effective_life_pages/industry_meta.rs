// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Industry-qualified title and description candidates for Table A asset pages.
use super::address;
use super::head::fit;
use super::load::Group;

/// Fit `text` into `max` characters without ever cutting its first word mid-word.
pub(super) fn fit_whole_words(text: &str, max: usize) -> Option<String> {
    let first = text.split_whitespace().next()?;
    if max < first.chars().count() {
        return None;
    }
    let fitted = fit(text, max);
    (!fitted.is_empty()).then_some(fitted)
}

/// Whether `text` already contains the whole word sequence of `phrase`.
pub(super) fn mentions_phrase(text: &str, phrase: &str) -> bool {
    let want = address::words(phrase);
    if want.is_empty() {
        return false;
    }
    let have = address::words(text);
    have.windows(want.len()).any(|window| window == want)
}

pub(super) fn core_name(text: &str) -> String {
    let stripped = address::core(text);
    let trimmed = stripped.trim();
    if trimmed.is_empty() {
        text.to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn push_fitted_pair(out: &mut Vec<String>, text: &str, industry: &str, room: usize) {
    let paren = room
        .checked_sub(text.chars().count() + 3)
        .and_then(|r| fit_whole_words(industry, r))
        .filter(|ind| !mentions_phrase(text, ind));
    let colon = room
        .checked_sub(text.chars().count() + 2)
        .and_then(|r| fit_whole_words(industry, r))
        .filter(|ind| !mentions_phrase(text, ind));
    match (paren, colon) {
        (Some(p), Some(c)) if c.chars().count() > p.chars().count() => {
            out.push(format!("{c}: {text}"));
            out.push(format!("{text} ({p})"));
        }
        (p, c) => {
            if let Some(p) = p {
                out.push(format!("{text} ({p})"));
            }
            if let Some(c) = c {
                out.push(format!("{c}: {text}"));
            }
        }
    }
}

fn push_both_fitted(out: &mut Vec<String>, text: &str, industry: &str, room: usize) {
    let Some(first_ind) = industry.split_whitespace().next() else {
        return;
    };
    let first_len = first_ind.chars().count();
    let full_len = industry.chars().count();
    let multi_word = text.split_whitespace().count() > 1;
    for cap in [
        full_len.min((room / 3).max(first_len)),
        full_len.min((room / 2).max(first_len)),
    ] {
        if let Some(ind) = fit_whole_words(industry, cap)
            && let Some(text_room) = room.checked_sub(ind.chars().count() + 3)
            && let Some(leaf) = fit_whole_words(text, text_room)
            && (!multi_word || leaf.contains(' ') || leaf.chars().count() >= 6)
            && !mentions_phrase(&leaf, &ind)
        {
            out.push(format!("{leaf} ({ind})"));
            out.push(format!("{ind}: {leaf}"));
        }
    }
}

fn push_parent_row_with_industry(
    out: &mut Vec<String>,
    parent: &str,
    row: &str,
    industry: &str,
    room: usize,
) {
    let parent_core = core_name(parent);
    if parent_core.is_empty() || mentions_phrase(row, &parent_core) {
        return;
    }
    let combined = format!("{parent_core}: {row}");
    out.push(format!("{combined} ({industry})"));
    push_fitted_pair(out, &combined, industry, room);
    let Some(first_ind) = industry.split_whitespace().next() else {
        return;
    };
    let ind_cap = industry
        .chars()
        .count()
        .min((room / 3).max(first_ind.chars().count()));
    // Keep the full row when it fits alongside a fitted parent and industry.
    if let Some(ind) = fit_whole_words(industry, ind_cap)
        && let Some(parent_room) = room.checked_sub(row.chars().count() + ind.chars().count() + 5)
        && let Some(p_fit) = fit_whole_words(&parent_core, parent_room)
    {
        let label = format!("{p_fit}: {row}");
        if !mentions_phrase(&label, &ind) {
            out.push(format!("{label} ({ind})"));
        }
    }
}

fn push_variant(out: &mut Vec<String>, text: &str, place: &str, industry: &str, room: usize) {
    out.push(format!("{text} ({place})"));
    if industry != place {
        out.push(format!("{text} ({industry})"));
    }
    push_fitted_pair(out, text, industry, room);
}

/// Inputs needed to build industry-bearing labels for a Table A asset page.
pub(super) struct Context<'a> {
    pub group: &'a Group,
    pub all: &'a [String],
    pub plain: &'a str,
    pub full: &'a str,
    pub row_full: &'a str,
    pub row_core: &'a str,
    pub place: &'a str,
    pub room: usize,
}

/// Industry-bearing labels for a Table A page, ordered from fullest to most compact.
pub(super) fn table_a_labels(ctx: &Context<'_>) -> Vec<String> {
    let industry_owned = core_name(ctx.place);
    let industry = industry_owned.as_str();
    let mut out = Vec::new();
    if mentions_phrase(ctx.plain, industry) {
        out.push(ctx.plain.to_owned());
    }
    push_variant(&mut out, ctx.plain, ctx.place, industry, ctx.room);
    if ctx.full != ctx.plain {
        out.push(format!("{} ({})", ctx.full, ctx.place));
        if industry != ctx.place {
            out.push(format!("{} ({industry})", ctx.full));
        }
    }
    if let Some(codes) = &ctx.group.anzsic {
        out.push(format!("{} ({}, ANZSIC {codes})", ctx.full, ctx.place));
    }
    for parent in ctx.all.iter().rev() {
        push_parent_row_with_industry(&mut out, parent, ctx.row_core, industry, ctx.room);
    }
    if ctx.row_full != ctx.plain {
        push_variant(&mut out, ctx.row_full, ctx.place, industry, ctx.room);
    }
    if ctx.row_core != ctx.row_full && ctx.row_core != ctx.plain {
        push_variant(&mut out, ctx.row_core, ctx.place, industry, ctx.room);
    }
    push_both_fitted(&mut out, ctx.row_core, industry, ctx.room);
    if ctx.row_full != ctx.row_core {
        push_both_fitted(&mut out, ctx.row_full, industry, ctx.room);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_phrases_and_parenthetical_only_names_fall_back_cleanly() {
        assert!(!mentions_phrase("Mining", ""));
        assert_eq!(core_name("(only parens)"), "(only parens)");
        let mut out = Vec::new();
        push_both_fitted(&mut out, "Pump", "", 30);
        push_parent_row_with_industry(&mut out, "Pumps", "Centrifugal", "", 30);
        assert!(out.iter().all(|s| s.contains("Centrifugal")));
    }
}
