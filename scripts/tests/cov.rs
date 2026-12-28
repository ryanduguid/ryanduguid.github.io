// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Consolidated coverage integration tests so Cargo compiles and links one
//! executable instead of one binary per coverage module.
mod common;

#[path = "cov/cli_and_io.rs"]
mod cli_and_io;
#[path = "cov/commands.rs"]
mod commands;
#[path = "cov/dispatch_and_refusals.rs"]
mod dispatch_and_refusals;
#[path = "cov/failed_io.rs"]
mod failed_io;
#[path = "cov/helper_edges.rs"]
mod helper_edges;
#[path = "cov/node_edges.rs"]
mod node_edges;
#[path = "cov/part_b4.rs"]
mod part_b4;
#[path = "cov/pass2_contracts.rs"]
mod pass2_contracts;
#[path = "cov/pass2_runtime.rs"]
mod pass2_runtime;
#[path = "cov/pass2_validators.rs"]
mod pass2_validators;
#[path = "cov/py_format_json.rs"]
mod py_format_json;
#[path = "cov/py_helpers.rs"]
mod py_helpers;
#[path = "cov/pytime_edges.rs"]
mod pytime_edges;
#[path = "cov/quiet_branches.rs"]
mod quiet_branches;
#[path = "cov/reachable_edges.rs"]
mod reachable_edges;
#[path = "cov/remaining_edges.rs"]
mod remaining_edges;
#[path = "cov/seo_core_edges.rs"]
mod seo_core_edges;
#[path = "cov/site_contracts.rs"]
mod site_contracts;
#[path = "cov/site_contracts_edges.rs"]
mod site_contracts_edges;
#[path = "cov/validators_a.rs"]
mod validators_a;
#[path = "cov/validators_b.rs"]
mod validators_b;
#[path = "cov/w12_edges.rs"]
mod w12_edges;

/// Owned command-line arguments.
fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|v| (*v).to_owned()).collect()
}

fn jint(n: i64) -> site_tools::pyjson::Json {
    site_tools::pyjson::Json::Int(num_bigint::BigInt::from(n))
}

/// Writes `text` to `root/rel`, creating its parent folders.
fn write(root: &std::path::Path, rel: &str, text: &str) {
    let path = root.join(rel);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, text).unwrap();
}

const ISOLATED_CHILD_ENV: &str = "SITE_TOOLS_ISOLATED_TEST_CHILD";
const PROXY_ENV_VARS: [&str; 8] = [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "NO_PROXY",
    "no_proxy",
];

/// A folder holding a `bundle` command that runs one line, for a child's PATH.
pub(crate) fn fake_bundle(unix: &str, windows: &str) -> tempfile::TempDir {
    let folder = tempfile::tempdir().unwrap();
    if cfg!(windows) {
        let script = format!("@echo off\r\n{windows}\r\n");
        std::fs::write(folder.path().join("bundle.cmd"), script).unwrap();
    } else {
        std::fs::write(folder.path().join("bundle"), format!("#!/bin/sh\n{unix}\n")).unwrap();
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let executable = std::fs::Permissions::from_mode(0o755);
        std::fs::set_permissions(folder.path().join("bundle"), executable).unwrap();
    }
    folder
}

/// Runs a test body inside a fresh copy of this test binary with proxy environment
/// variables removed and process-exit cleanup guaranteed for any detached resources.
pub(crate) fn run_in_isolated_child(
    test_name: &str,
    extra_env: &[(&str, &std::ffi::OsStr)],
    body: impl FnOnce(),
) {
    if std::env::var_os(ISOLATED_CHILD_ENV).is_some() {
        body();
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut cmd = std::process::Command::new(exe);
    cmd.args(["--exact", test_name, "--nocapture", "--test-threads=1"])
        .env(ISOLATED_CHILD_ENV, "1");
    for var in PROXY_ENV_VARS {
        cmd.env_remove(var);
    }
    for (key, value) in extra_env {
        cmd.env(key, value);
    }
    let output = cmd.output().unwrap();
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        output.status.success(),
        "isolated child {test_name} failed ({}):\nstdout:\n{stdout}\nstderr:\n{stderr}",
        output.status,
    );
    assert!(
        stdout.contains("1 passed; 0 failed"),
        "isolated child {test_name} did not run exactly one test:\nstdout:\n{stdout}\nstderr:\n{stderr}",
    );
}

/// A git checkout holding the 10 records `pin_rates_dataset` pins.
pub(crate) fn rates_checkout(value: i64) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    for name in [
        "car-limit-2026-27",
        "cents-per-km-2026-27",
        "div7a-benchmark-rate-2026-27",
        "fbt-rate",
        "gst-registration-threshold",
        "instant-asset-write-off-threshold",
        "instant-asset-write-off-threshold-from-2026-07-01",
        "medicare-levy-rate",
        "resident-tax-rates-2026-27",
        "super-guarantee-rate-2026-27",
    ] {
        let path = dir
            .path()
            .join(format!("packages/au-tax-rates-data/data/{name}.json"));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!(r#"{{"value": {value}}}"#)).unwrap();
    }
    for args in [
        &["init", "-q"][..],
        &["add", "."],
        &["commit", "-q", "-m", "seed", "--no-gpg-sign"],
    ] {
        let status = std::process::Command::new("git")
            .current_dir(dir.path())
            .args(args)
            .env("GIT_AUTHOR_NAME", "Test")
            .env("GIT_AUTHOR_EMAIL", "test@example.com")
            .env("GIT_COMMITTER_NAME", "Test")
            .env("GIT_COMMITTER_EMAIL", "test@example.com")
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?}");
    }
    dir
}
