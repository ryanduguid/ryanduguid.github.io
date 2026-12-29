// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Names for the titles of rows whose own wording, cut to fit, would not show which asset
//! they cover. A name keeps each limit or exclusion that sets its row apart.
use super::BASE_URL;

/// Each named row's address, without the parts every address shares, and its name. In the
/// file a tab separates them.
pub fn rows() -> impl Iterator<Item = (&'static str, &'static str)> {
    include_str!("title_names.txt").lines().map(|line| {
        line.split_once('\t')
            .expect("a row's address, a tab and its name")
    })
}

/// The name for the title of the row's page at an address, if it has one.
pub fn find(url: &str) -> Option<&'static str> {
    let row = url.strip_prefix(BASE_URL)?.trim_end_matches('/');
    rows().find(|(at, _)| *at == row).map(|(_, name)| name)
}
