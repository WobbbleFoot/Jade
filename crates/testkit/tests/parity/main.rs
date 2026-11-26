//! Parity replay (P05.06b): every fixture in `crates/testkit/fixtures/parity/` (written by the
//! official `anki` 26.09.4 package, `tools/parity/generate.py`) replayed through athena-core
//! with `FuzzMode::Off`. One test per fixture file. A kind whose feature isn't on main yet is
//! recorded as PENDING with its step, never silently skipped; gate G2 prints every kind's line
//! from `target/parity/summary/`. Run with `just parity`.

// Test code: a panic is the failure report (the workspace denies these in library code).
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod manual;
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
    support::pending(
        "queue_order",
        "P05.04",
        "queue building (`get_queued_cards`) is still a stub on main",
    );
}

#[test]
fn deck_counts() {
    support::pending(
        "deck_counts",
        "P05.05",
        "deck tree with due counts is still a stub on main",
    );
}

#[test]
fn renders() {
    support::pending(
        "renders",
        "P02.06",
        "scenarios name stock note types (Basic, Cloze, reversed); `add_stock_notetypes` is a stub",
    );
}

#[test]
fn cardgen() {
    support::pending(
        "cardgen",
        "P02.06",
        "scenarios add notes of stock note types; `add_stock_notetypes` is a stub",
    );
}

#[test]
fn search() {
    support::pending(
        "search",
        "P02.06",
        "the corpus is built from stock note types; `add_stock_notetypes` is a stub",
    );
}

#[test]
fn filtered_custom_study() {
    support::pending(
        "filtered_custom_study",
        "P12.01",
        "filtered deck build/empty and custom study are not on main",
    );
}

#[test]
fn load_balancer() {
    support::pending(
        "load_balancer",
        "P05.04",
        "all 13 scenarios are replayed inside athena-core \
         (scheduler::fsrs::parity_tests::load_balancer_matches_anki), which can mark the \
         session queues as built; from outside, that needs `get_queued_cards` (P05.04 stub)",
    );
}

#[test]
fn packages() {
    support::pending(
        "packages",
        "P08.03",
        "comparing a package with its source collection needs the apkg import (in review)",
    );
}
