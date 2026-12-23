// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! A table of rows with their lives and rates. On a phone `facts--stack` sets each row as a
//! block, so the table roles are stated: a browser can drop them from cells that are not
//! laid out as a table.

/// The table in its scroll region. `label` is escaped text; `body` holds the rows.
pub fn table(label: &str, columns: &[&str], body: &str) -> String {
    let head: String = columns
        .iter()
        .map(|name| format!("<th scope=\"col\" role=\"columnheader\">{name}</th>"))
        .collect();
    format!(
        "        <div class=\"table-scroll\" role=\"region\" aria-label=\"{label}\" tabindex=\"0\">\n        <table class=\"facts facts--figures facts--stack\" role=\"table\">\n          <caption>{label}. Effective lives and rates from the <a href=\"#source\">source determination</a>.</caption>\n          <thead role=\"rowgroup\"><tr role=\"row\">{head}</tr></thead>\n          <tbody role=\"rowgroup\">\n{body}          </tbody>\n        </table>\n        </div>\n"
    )
}

/// One row: the asset, then each figure with the name of its column for the stacked layout.
pub fn row(columns: &[&str], asset: &str, figures: &[String]) -> String {
    let cells: String = columns[1..]
        .iter()
        .zip(figures)
        .map(|(name, figure)| cell(name, figure))
        .collect();
    format!(
        "              <tr role=\"row\"><th scope=\"row\" role=\"rowheader\">{asset}</th>{cells}</tr>\n"
    )
}

/// A cell that names its column.
pub fn cell(column: &str, figure: &str) -> String {
    format!("<td role=\"cell\" data-label=\"{column}\">{figure}</td>")
}
