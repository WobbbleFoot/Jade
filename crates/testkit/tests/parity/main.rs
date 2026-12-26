//! Parity replay (P05.06b): every fixture in `crates/testkit/fixtures/parity/` (written by the
//! official `anki` 26.09.4 package, `tools/parity/generate.py`) replayed through jade-core
//! with `FuzzMode::Off`. One test per fixture file. A kind whose feature isn't on main yet is
//! recorded as PENDING with its step, never silently skipped; gate G2 prints every kind's line
//! from `target/parity/summary/`. Run with `just parity`.

// Test code: a panic is the failure report (the workspace denies these in library code).
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod apkg_mtime;
mod content;
mod csv_first_field;
mod csv_guid;
mod deck_options;
mod effects;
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
fn answer_effects() {
    effects::answer_effects();
}

#[test]
fn manual_ops() {
    manual::manual_ops();
}

#[test]
fn deck_options_save() {
    deck_options::deck_options_save();
}

#[test]
fn load_balancer_session() {
    scheduler::load_balancer_session();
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

/// PARITY-ERROR-KINDS: the error comparator checks the kind and its discriminator, not only
/// "both failed".
mod error_parity {
    use jade_core::error::AppError;
    use serde_json::json;

    use crate::support::error_parity;

    fn search(reason: &str) -> AppError {
        AppError::search("x").with_details(json!({"position": 0, "reason": reason}))
    }

    #[test]
    fn same_kind_and_reason_is_no_diff() {
        let anki = json!({"error": "SearchError", "message": "Invalid search: …", "reason": "misplacedAnd"});
        assert_eq!(
            error_parity(Some(&search("misplacedAnd")), &anki, &[]),
            Vec::<String>::new()
        );
        let anki = json!({"error": "CustomStudyError", "message": "No cards matched"});
        let ours = AppError::invalid_input("no cards matched the search");
        assert_eq!(error_parity(Some(&ours), &anki, &[]), Vec::<String>::new());
    }

    #[test]
    fn search_error_where_anki_says_invalid_input_is_reported() {
        let anki = json!({"error": "InvalidInput", "message": "<pre>regex parse error…</pre>"});
        let diffs = error_parity(Some(&search("invalidRegex")), &anki, &[]);
        assert_eq!(
            diffs,
            ["$.error.kind: ours SearchError, anki InvalidInput (Jade InvalidInput)"]
        );
    }

    #[test]
    fn ok_against_error_is_reported_both_ways() {
        let anki_err = json!({"error": "SearchError", "message": "m", "reason": "emptyGroup"});
        assert_eq!(
            error_parity(None, &anki_err, &[]),
            ["$.error: ours ok, anki SearchError"]
        );
        let anki_ok = json!({"cards": [], "notes": []});
        let diffs = error_parity(Some(&search("emptyGroup")), &anki_ok, &[]);
        assert_eq!(diffs, ["$.error: ours SearchError (x), anki ok"]);
        assert!(error_parity(None, &anki_ok, &[]).is_empty());
    }

    #[test]
    fn wrong_reason_is_reported() {
        let anki = json!({"error": "SearchError", "message": "m", "reason": "invalidWholeNumber"});
        let diffs = error_parity(Some(&search("invalidDupe")), &anki, &[]);
        assert_eq!(
            diffs,
            ["$.error.details.reason: ours \"invalidDupe\", anki \"invalidWholeNumber\""]
        );
    }

    #[test]
    fn caller_details_are_compared() {
        let anki = json!({"error": "FilteredDeckError", "message": "No cards matched"});
        let without = AppError::invalid_input("no cards matched the search");
        let diffs = error_parity(Some(&without), &anki, &[("field", "search")]);
        assert_eq!(diffs, ["$.error.details.field: ours null, anki \"search\""]);
        let with = without.with_details(json!({"field": "search"}));
        assert!(error_parity(Some(&with), &anki, &[("field", "search")]).is_empty());
    }

    #[test]
    fn card_type_error_needs_the_card_type_code() {
        let anki = json!({"error": "CardTypeError", "message": "m"});
        let ours = AppError::template("bad").with_details(json!({"code": "cardType"}));
        assert!(error_parity(Some(&ours), &anki, &[]).is_empty());
        let bare = AppError::template("bad");
        assert_eq!(
            error_parity(Some(&bare), &anki, &[]),
            ["$.error.details.code: ours null, anki \"cardType\""]
        );
    }

    #[test]
    fn pylib_backend_error_only_needs_a_failure() {
        let anki = json!({"error": "BackendError", "message": "json"});
        assert!(error_parity(Some(&AppError::internal("x")), &anki, &[]).is_empty());
    }

    /// Every `BackendError.Kind` of Anki 26.09.4 (`proto/anki/backend.proto:24-51`) is in the
    /// table exactly once.
    #[test]
    fn kind_table_covers_every_backend_kind() {
        let mut ours: Vec<&str> = crate::support::ERROR_KINDS
            .iter()
            .flat_map(|r| r.backend.iter().copied())
            .collect();
        ours.sort_unstable();
        let mut proto = vec![
            "INVALID_INPUT",
            "UNDO_EMPTY",
            "INTERRUPTED",
            "TEMPLATE_PARSE",
            "IO_ERROR",
            "DB_ERROR",
            "NETWORK_ERROR",
            "SYNC_AUTH_ERROR",
            "SYNC_SERVER_MESSAGE",
            "SYNC_OTHER_ERROR",
            "JSON_ERROR",
            "PROTO_ERROR",
            "NOT_FOUND_ERROR",
            "EXISTS",
            "FILTERED_DECK_ERROR",
            "SEARCH_ERROR",
            "CUSTOM_STUDY_ERROR",
            "IMPORT_ERROR",
            "DELETED",
            "CARD_TYPE_ERROR",
            "ANKIDROID_PANIC_ERROR",
            "OS_ERROR",
            "SCHEDULER_UPGRADE_REQUIRED",
            "INVALID_CERTIFICATE_FORMAT",
            "INVALID_CHECKSUM",
        ];
        proto.sort_unstable();
        assert_eq!(ours, proto);
    }

    #[test]
    #[should_panic(expected = "not in the kind table")]
    fn unknown_anki_class_panics() {
        error_parity(Some(&search("x")), &json!({"error": "MadeUpError"}), &[]);
    }

    #[test]
    #[should_panic(expected = "listed exception")]
    fn listed_exception_panics() {
        error_parity(Some(&search("x")), &json!({"error": "NetworkError"}), &[]);
    }
}

/// A noted mismatch passes only while it still differs exactly as recorded, and G2's summary
/// line says it is noted (`g02-parity.sh` fails on any other MISMATCH line).
mod known_mismatch {
    use crate::support::{Noted, Report};

    const KNOWN: &[Noted] = &[Noted {
        case: "q",
        finding: "PEK-9",
        diffs: &["$.error.kind: ours SearchError, anki InvalidInput (Jade InvalidInput)"],
    }];

    fn noted_diff() -> Vec<String> {
        KNOWN[0].diffs.iter().map(|d| (*d).to_owned()).collect()
    }

    #[test]
    fn still_differing_is_noted_in_the_summary() {
        let mut r = Report::default();
        r.compare("q", KNOWN, noted_diff());
        r.compare("other", KNOWN, vec![]);
        assert_eq!(
            r.summary("k"),
            "k MISMATCH 1/2 noted in OPEN_QUESTIONS (PEK-9: q)\n"
        );
    }

    #[test]
    fn fixed_mismatch_fails() {
        let mut r = Report::default();
        r.compare("q", KNOWN, vec![]);
        assert_eq!(r.summary("k"), "k MISMATCH 0/1 (unnoted)\n");
    }

    #[test]
    fn another_difference_fails() {
        let mut r = Report::default();
        let mut diffs = noted_diff();
        diffs.push("$.cards: ours 1 items, anki 2".into());
        r.compare("q", KNOWN, diffs);
        assert_eq!(r.summary("k"), "k MISMATCH 0/1 (unnoted)\n");
    }

    #[test]
    fn unlisted_scenarios_are_plain() {
        let mut r = Report::default();
        r.compare("other", KNOWN, vec![]);
        assert_eq!(r.summary("k"), "k REPLAYED 1/1\n");
    }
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

#[test]
fn csv_first_field() {
    csv_first_field::csv_first_field();
}
