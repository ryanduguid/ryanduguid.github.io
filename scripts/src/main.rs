// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

use std::process::ExitCode;

const USAGE: &str = "usage: site-tools <command> [arguments]\n\ncommands: build_agent_skills_manifest, build_calculator_examples, build_effective_life, build_effective_life_pages, build_feed, build_licence_page, build_llms_full, build_ozzit_reference, build_rates_changelog, build_rates_json, build_site, check_agent_files, check_ato_sources, check_deployment, check_design, check_links, check_passages, check_production, check_publication, check_rates_register, check_seo, check_site, check_tested_tree, extract_xero_badge, favicon_render, indexnow_batches, merge_driver, minify_site, mutation_check, mutation_report, pin_rates_dataset, release_record, render_about_portrait, search_console, serve_site, stamp_source_freshness, visibility_benchmark\n";

/// Commands that write files whatever their arguments, besides the `build_*` commands.
const WRITING_COMMANDS: [&str; 7] = [
    "extract_xero_badge",
    "favicon_render",
    "indexnow_batches",
    "minify_site",
    "mutation_report",
    "pin_rates_dataset",
    "render_about_portrait",
];

/// Arguments that make any other command write.
const WRITING_FLAGS: [&str; 6] = [
    "--build",
    "--sync-releases",
    "--update-baseline",
    "--update-from-build",
    "--write",
    "--write-tool-releases",
];

/// The `check_ato_sources` options naming the baseline, report and issue files it writes.
const ATO_WRITING_OPTIONS: [&str; 3] = ["--baseline", "--issue", "--out"];

fn writes(command: &str, rest: &[String]) -> bool {
    command.starts_with("build_")
        || WRITING_COMMANDS.contains(&command)
        || rest.iter().any(|arg| WRITING_FLAGS.contains(&arg.as_str()))
        || (command == "check_ato_sources"
            && rest.iter().any(|arg| {
                let name = arg.split_once('=').map_or(arg.as_str(), |(name, _)| name);
                ATO_WRITING_OPTIONS.contains(&name)
            }))
}

fn build(root: &std::path::Path, command: &str, rest: &[String]) -> Result<u8, String> {
    match command {
        "build_agent_skills_manifest" => site_tools::agent_skills::run(root, rest),
        "build_calculator_examples" => site_tools::calculator_examples::run(root, rest),
        "build_effective_life" => site_tools::effective_life::run(root, rest),
        "build_effective_life_pages" => site_tools::effective_life_pages::run(root, rest),
        "build_feed" => site_tools::feed::run(root, rest),
        "build_licence_page" => site_tools::licence_page::run(root, rest),
        "build_llms_full" => site_tools::llms_full::run(root, rest),
        "build_ozzit_reference" => site_tools::ozzit_reference::run(root, rest),
        "build_rates_changelog" => site_tools::rates_changelog::run(root, rest),
        "build_rates_json" => site_tools::rates_json::run(root, rest),
        "build_site" => site_tools::build_site::run(root),
        _ => Err(format!("site-tools: unknown command {command:?}\n{USAGE}")),
    }
}

fn check(root: &std::path::Path, command: &str, rest: &[String]) -> Result<u8, String> {
    match command {
        "check_agent_files" => site_tools::agent_files::run(root, rest),
        "check_links" => site_tools::check_links::run(root, rest),
        "check_passages" => site_tools::passages::run(root),
        "check_rates_register" => site_tools::rates_register::run(root),
        "check_seo" => site_tools::check_seo::run(root),
        "check_site" => site_tools::check_site::run(root, rest),
        "check_design" => site_tools::check_design::run(root, rest),
        _ => Err(format!("site-tools: unknown command {command:?}\n{USAGE}")),
    }
}

fn in_checkout(root: &std::path::Path, command: &str, rest: &[String]) -> Result<u8, String> {
    match command {
        name if name.starts_with("build_") => build(root, name, rest),
        name if name.starts_with("check_") => check(root, name, rest),
        "favicon_render" => site_tools::favicon_render::run(root),
        "minify_site" => site_tools::minify_site::run(root, rest),
        "mutation_check" => site_tools::mutation_check::run(root, rest),
        "pin_rates_dataset" => site_tools::pin_rates::run(root, rest),
        "release_record" => site_tools::release_record::run(root, rest),
        "render_about_portrait" => site_tools::about_portrait::run(root, rest),
        "serve_site" => site_tools::serve_site::run(root),
        "visibility_benchmark" => site_tools::visibility::run(root, rest),
        "extract_xero_badge" => site_tools::extract_xero_badge::run(root, rest),
        _ => Err(format!("site-tools: unknown command {command:?}\n{USAGE}")),
    }
}

fn run(command: &str, rest: &[String]) -> Result<u8, String> {
    // An installed binary older than the checkout would write with outdated rules.
    // The publication gates need no checkout. The merge driver is left alone because a
    // refusal would only make Git fall back to its own text merge (CONTRIBUTING.md).
    if !matches!(
        command,
        "check_publication" | "check_tested_tree" | "merge_driver" | "search_console"
    ) && let Ok(root) = site_tools::root()
        && let Some(warning) = site_tools::source_identity::check(
            &root,
            env!("SITE_TOOLS_SOURCES"),
            writes(command, rest),
        )?
    {
        let _ = site_tools::print_text(&format!("{warning}\n"), true);
    }
    match command {
        // The publication gates read GitHub only; they need no site root.
        "check_publication" => site_tools::check_publication::run(rest),
        "check_tested_tree" => site_tools::check_tested_tree::run(rest),
        "check_deployment" => site_tools::deployment::check(rest),
        "indexnow_batches" => site_tools::deployment::batches(rest),
        // Git runs the merge driver on temporary files; it needs no site root either.
        "merge_driver" => site_tools::merge_driver::run(rest),
        // Mutation report reads the embedded table and an outcomes log path; no site root needed.
        "mutation_report" => site_tools::mutation_check::report::run(rest),
        // Pure Search Console validation and comparison logic needs no site root.
        "search_console" => site_tools::search_console::run(rest),
        // The former Node scripts find the site root themselves: these two only when
        // no directory is given, and the freshness check reports a missing one as an
        // outage (exit 2) rather than drift.
        "check_ato_sources" => site_tools::ato_sources::run(rest),
        "check_production" => site_tools::check_production::run(rest),
        "stamp_source_freshness" => site_tools::source_freshness::run(rest),
        _ => in_checkout(&site_tools::root()?, command, rest),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = args.first() else {
        let _ = site_tools::print_text(USAGE, true);
        return ExitCode::from(2);
    };
    let rest = &args[1..];
    let command = command.replace('-', "_");
    if matches!(rest, [flag] if matches!(flag.as_str(), "-h" | "--help")) {
        let usage = match command.as_str() {
            "pin_rates_dataset" => Some(site_tools::pin_rates::USAGE),
            "extract_xero_badge" => Some("Usage: site-tools extract_xero_badge [source.pdf]\n"),
            "favicon_render" => Some("Usage: site-tools favicon_render\n"),
            "render_about_portrait" => {
                Some("Usage: site-tools render_about_portrait <cutout.png>\n")
            }
            "minify_site" => Some("Usage: site-tools minify_site [directory]\n"),
            "mutation_report" => Some(site_tools::mutation_check::report::USAGE),
            "build_site" => Some("Usage: site-tools build_site\n"),
            _ => None,
        };
        if let Some(usage) = usage {
            let _ = site_tools::print_text(usage, false);
            return ExitCode::SUCCESS;
        }
    }
    let result = run(&command, rest);
    match result {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            let _ = site_tools::print_text(&format!("{error}\n"), true);
            ExitCode::FAILURE
        }
    }
}
