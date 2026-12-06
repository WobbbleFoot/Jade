//! FLAKE-KILL-LASTREVIEW parity pin: two answers stamped with the same millisecond, where that
//! millisecond ends in 999, leave the second card's `last_review_time` one second behind its
//! revlog id, and Check Database repairs it. Anki 26.09.4 does exactly the same, so this pins
//! parity, not a bug:
//! - the revlog id is the answer time, bumped while taken (`storage/revlog/add.sql`:
//!   `max(id) + 1`; ours `revlog/mod.rs` bumps by 1, see REVLOG-ID-BUMP-MAX);
//! - `last_review_time` is the answer time in seconds (`scheduler/answering/mod.rs:353`);
//! - Check Database rebuilds it from the revlog id (`scheduler/fsrs/memory_state.rs:490`,
//!   `storage/card/mod.rs:410-413`).
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::Path;
use std::sync::Arc;

use jade_core::collection::CollectionBuilder;
use jade_core::notes::Note;
use jade_core::progress::JobContext;
use jade_core::scheduler::answering::CardAnswer;
use jade_core::scheduler::fuzz::FuzzMode;
use jade_core::scheduler::states::Rating;
use jade_core::time::{FixedClock, TimestampMillis, TimestampSecs};

/// A whole second; the clock sits on its last millisecond.
const X: i64 = 1_790_000_000;

#[test]
fn parity_same_millisecond_answers_at_999_shift_revlog_id_and_dbcheck_fixes_last_review_time() {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("revlog-id-collision-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("c.anki2");
    let at = TimestampMillis(X * 1000 + 999);
    let mut col = CollectionBuilder::new(&path)
        .clock(Arc::new(FixedClock::new(at)))
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap();
    let nt = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let deck = col.current_deck_id().unwrap();
    for i in 0..2 {
        let mut note: Note = col.new_note(nt.id).unwrap();
        note.fields = vec![format!("front {i}"), format!("back {i}")];
        col.add_note(&mut note, deck).unwrap();
    }

    // Two answers in the same millisecond X·1000 + 999 (A first, then B).
    let mut answered = Vec::new();
    for _ in 0..2 {
        let queued = col.get_queued_cards(1, false).unwrap();
        let q = queued.cards.first().unwrap();
        col.answer_card(&CardAnswer {
            card_id: q.card.id,
            current_state: q.states.current,
            new_state: q.states.good,
            rating: Rating::Good,
            answered_at: at,
            milliseconds_taken: 1000,
            custom_data: None,
        })
        .unwrap();
        answered.push(q.card.id);
    }
    let (a, b) = (answered[0], answered[1]);
    assert_ne!(a, b);
    drop(col);

    let revlog_id = |cid: i64| -> i64 {
        rusqlite::Connection::open(&path)
            .unwrap()
            .query_row("SELECT id FROM revlog WHERE cid = ?1", [cid], |r| r.get(0))
            .unwrap()
    };
    // A keeps the answer time; B's id is taken, so it is bumped into the next second.
    assert_eq!(revlog_id(a.0), X * 1000 + 999);
    assert_eq!(revlog_id(b.0), (X + 1) * 1000);

    let mut col = CollectionBuilder::new(&path)
        .clock(Arc::new(FixedClock::new(at)))
        .build()
        .unwrap();
    let card_b = col.get_card(b).unwrap().unwrap();
    assert_eq!(card_b.data.last_review_time, Some(TimestampSecs(X)));

    // Check Database rebuilds B's last review time from its revlog id (second X + 1).
    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert!(out.integrity_ok, "{:?}", out.problems);
    assert_eq!(
        out.problems,
        vec![("dbcheck.lastReviewTimeFixed".to_string(), 1)]
    );
    let card_b = col.get_card(b).unwrap().unwrap();
    assert_eq!(card_b.data.last_review_time, Some(TimestampSecs(X + 1)));
}
