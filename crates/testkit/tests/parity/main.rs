//! Parity replay (P05.06b): every fixture in `crates/testkit/fixtures/parity/` (written by the
//! official `anki` 26.09.4 package, `tools/parity/generate.py`) replayed through athena-core
//! with `FuzzMode::Off`. One test per fixture file. A kind whose feature isn't on main yet is
//! recorded as PENDING with its step, never silently skipped; gate G2 prints every kind's line
//! from `target/parity/summary/`. Run with `just parity`.

// Test code: a panic is the failure report (the workspace denies these in library code).
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod apkg_mtime;
mod content;
mod csv_guid;
mod filtered;
mod manual;
mod packages;
mod queues;
mod scheduler;
mod support;

#[test]
fn next_states() {
    scheduler::next_states();
}

#[test]
fn answer_sequences() {
    scheduler::answer_sequences();
}

#[test]
fn manual_ops() {
    manual::manual_ops();
}

/// The diff the replays rely on reports every kind of difference (so a pass means equal).
#[test]
fn diff_reports_mismatches() {
    use serde_json::json;
    let anki = json!({"a": 1, "b": [1, 2], "c": {"s": 1.5}, "d": "x"});
    assert!(support::diff(&anki, &anki, 1e-4).is_empty());
    let ours = json!({"a": 2, "b": [1], "c": {"s": 1.6}, "e": null});
    let diffs = support::diff(&ours, &anki, 1e-4);
    for needle in ["$.a:", "$.b:", "$.c.s:", "$.d:", "$.e:"] {
        assert!(
            diffs.iter().any(|d| d.starts_with(needle)),
            "{needle} in {diffs:?}"
        );
    }
    // Integers are exact even when large (intraday dues are epoch seconds).
    assert!(!support::diff(&json!(1_710_000_001), &json!(1_710_000_000), 1e-3).is_empty());
}

#[test]
fn queue_order() {
    queues::queue_order();
}

#[test]
fn deck_counts() {
    queues::deck_counts();
}

#[test]
fn learning_session() {
    queues::learning_session();
}

#[test]
fn renders() {
    content::renders();
}

#[test]
fn cardgen() {
    content::cardgen();
}

#[test]
fn search() {
    content::search();
}

#[test]
fn filtered_custom_study() {
    filtered::filtered_custom_study();
}

#[test]
fn load_balancer() {
    scheduler::load_balancer();
}

#[test]
fn apkg_mtime() {
    apkg_mtime::apkg_mtime();
}

#[test]
fn packages() {
    packages::packages();
}

#[test]
fn csv_guid() {
    csv_guid::csv_guid();
}
