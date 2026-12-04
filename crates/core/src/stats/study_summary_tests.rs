//! Study streak and session summary tests (CCR-STUDY-SUMMARY). Study days are relative to
//! today (0), rollover 4 (UTC), `FixedClock`; golden values are written by hand.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use super::study_summary::{day_of_id, day_start_ms, day_start_sql};
use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::config::BoolKey;
use crate::decks::RemoveDeckCards;
use crate::error::AppErrorKind;
use crate::ids::{CardId, DeckId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::scheduler::answering::CardAnswer;
use crate::scheduler::states::Rating;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600; // 15:30 UTC; today started 04:00 UTC the same date
const DAY: i64 = 86_400;

struct Fx {
    col: Collection,
    clock: FixedClock,
    seq: i64,
    /// A real card in a real deck ("Live"): the card the streak rows belong to (A-STREAK-ORPHANS,
    /// STREAK-JOIN: rows whose card is gone no longer count).
    live: i64,
}

impl Fx {
    fn new() -> Self {
        let clock = FixedClock::at_secs(NOW);
        let mut col = Collection::new_in_memory(clock.clone()).unwrap();
        col.set_bool(BoolKey::Fsrs, false).unwrap();
        let deck = col.add_deck("Live").unwrap().output;
        let live = card_in(&mut col, deck).0;
        col.clear_undo();
        Self {
            col,
            clock,
            seq: 0,
            live,
        }
    }

    fn nda(&self) -> i64 {
        self.col.timing_today().unwrap().next_day_at.0
    }

    /// Insert a revlog row at `day` (relative to today) and `secs` into that study day.
    fn row_for(&mut self, cid: i64, day: i64, secs: i64, ease: i64, kind: i64, ms: i64) -> i64 {
        self.seq += 1;
        let id = (self.nda() + (day - 1) * DAY + secs) * 1000 + self.seq;
        self.raw(id, cid, ease, kind, ms);
        id
    }

    fn row(&mut self, day: i64, ease: i64, kind: i64) -> i64 {
        self.row_for(self.live, day, 3600, ease, kind, 1000)
    }

    fn raw(&self, id: i64, cid: i64, ease: i64, kind: i64, ms: i64) {
        self.col
            .storage
            .db()
            .execute(
                "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, ?2, 0, ?3, 1, 1, 2500, ?4, ?5)",
                rusqlite::params![id, cid, ease, ms, kind],
            )
            .unwrap();
    }

    fn days(&mut self, days: &[i64]) {
        for d in days {
            self.row(*d, 3, 1);
        }
    }

    fn streak(&self) -> u32 {
        self.col.study_streak().unwrap().days
    }
}

fn streak_of(days: &[i64]) -> u32 {
    let mut fx = Fx::new();
    fx.days(days);
    fx.streak()
}

// ------------------------------------------------------------------ streak

#[test]
fn streak_golden_values() {
    assert_eq!(streak_of(&[]), 0);
    assert_eq!(streak_of(&[-3, -2, -1, 0]), 4);
    assert_eq!(
        streak_of(&[-3, -2, -1]),
        3,
        "nothing today yet: ends yesterday"
    );
    assert_eq!(streak_of(&[-3, -2]), 0);
    assert_eq!(streak_of(&[-1]), 1);
    assert_eq!(streak_of(&[0]), 1);
    assert_eq!(
        streak_of(&[-9, -8, -7, -6, -2, -1, 0]),
        3,
        "a missed day ends the run"
    );
    assert_eq!(
        streak_of(&[0, 0, 0, -1, -1]),
        2,
        "many answers on a day count once"
    );
}

#[test]
fn manual_and_rescheduled_rows_do_not_count_but_cram_does() {
    let mut fx = Fx::new();
    fx.row(0, 3, 1);
    fx.row(-1, 0, 4); // manual
    fx.row(-1, 0, 5); // rescheduled
    fx.row(-2, 3, 3); // cram
    assert_eq!(fx.streak(), 1, "yesterday has only manual/rescheduled rows");
    fx.row(-1, 1, 3); // cram answer
    assert_eq!(fx.streak(), 3);
}

#[test]
fn future_odd_and_non_positive_ids_are_ignored() {
    let mut fx = Fx::new();
    fx.days(&[-1, 0]);
    fx.row(1, 3, 1); // tomorrow
    fx.row(40, 3, 1);
    fx.raw(0, fx.live, 3, 1, 1000);
    fx.raw(-86_400_000, fx.live, 3, 1, 1000);
    fx.raw(-5, fx.live, 3, 1, 1000);
    fx.raw(i64::MAX, fx.live, 3, 1, 1000);
    assert_eq!(fx.streak(), 2);
}

#[test]
fn rollover_boundary_and_midnight() {
    let fx = Fx::new();
    let nda = fx.nda();
    // One answer in the last second of today.
    fx.raw((nda - 1) * 1000, fx.live, 3, 1, 1000);
    fx.clock
        .set(crate::time::TimestampSecs(nda - 1).as_millis());
    assert_eq!(fx.streak(), 1);
    // At the rollover it is yesterday's answer: streak still alive (ends yesterday).
    fx.clock.set(crate::time::TimestampSecs(nda).as_millis());
    assert_eq!(fx.streak(), 1);
    // A day later it is gone.
    fx.clock
        .set(crate::time::TimestampSecs(nda + DAY).as_millis());
    assert_eq!(fx.streak(), 0);
}

#[test]
fn midnight_is_not_a_day_boundary_with_a_4am_rollover() {
    let fx = Fx::new();
    let midnight = fx.nda() - 4 * 3600;
    fx.raw((midnight - 1) * 1000, fx.live, 3, 1, 1000); // 23:59:59
    fx.raw((midnight - 1) * 1000 - DAY * 1000, fx.live, 3, 1, 1000); // the day before
    fx.clock
        .set(crate::time::TimestampSecs(midnight).as_millis()); // 00:00:00
    assert_eq!(
        fx.streak(),
        2,
        "23:59:59 and 00:00:00 are the same study day"
    );
    fx.clock
        .set(crate::time::TimestampSecs(midnight + 4 * 3600).as_millis()); // 04:00 rollover
    assert_eq!(
        fx.streak(),
        2,
        "now both days are in the past, run ends yesterday"
    );
}

#[test]
fn time_zone_change_moves_the_day() {
    let fx = Fx::new();
    let answered_at = NOW - 27_000; // 08:00 UTC, "today" in UTC
    fx.raw((answered_at - DAY) * 1000, fx.live, 3, 1, 1000); // and the day before
    fx.raw(answered_at * 1000, fx.live, 3, 1, 1000);
    // Next date 22:00 UTC. In UTC the rows are yesterday and the day before: streak 2.
    fx.clock
        .set(crate::time::TimestampSecs(NOW + 109_800).as_millis());
    assert_eq!(fx.streak(), 2);
    // Travel to UTC+15: rollover is 13:00 UTC, the 08:00 rows fall a day earlier: dead run.
    fx.clock.set_offset_mins(-900);
    assert_eq!(fx.streak(), 0);
}

#[test]
fn a_session_can_cross_the_day_boundary() {
    let mut fx = Fx::new();
    fx.days(&[-1, 0]);
    assert_eq!(fx.streak(), 2);
    let nda = fx.nda();
    fx.clock
        .set(crate::time::TimestampSecs(nda - 2).as_millis());
    assert_eq!(fx.streak(), 2);
    fx.clock
        .set(crate::time::TimestampSecs(nda + 2).as_millis());
    // Yesterday is the old today; nothing today yet: run ends yesterday, still 2.
    assert_eq!(fx.streak(), 2);
    fx.row(0, 3, 1);
    assert_eq!(fx.streak(), 3);
}

/// A revlog row's card is gone but the row stayed (an import, a sync or an old collection:
/// `remove_cards` itself deletes the rows too). `DELETE` on `cards` alone makes that state.
fn orphan_the_card(fx: &Fx, cid: i64) {
    fx.col
        .storage
        .db()
        .execute("DELETE FROM cards WHERE id = ?1", [cid])
        .unwrap();
}

/// A second real card in a new deck, so a test can answer it and orphan it while `fx.live` stays.
fn spare_card(fx: &mut Fx, deck_name: &str) -> i64 {
    let deck = fx.col.add_deck(deck_name).unwrap().output;
    card_in(&mut fx.col, deck).0
}

#[test]
fn streak_ignores_days_whose_only_reviews_belong_to_deleted_cards() {
    let mut fx = Fx::new();
    let gone = spare_card(&mut fx, "Gone");
    fx.row(-1, 3, 1);
    fx.row_for(gone, 0, 100, 3, 1, 1000);
    assert_eq!(fx.streak(), 2);
    orphan_the_card(&fx, gone);
    assert_eq!(fx.streak(), 1, "today had only the deleted card's answer");
    // Display only: the row itself is untouched.
    let rows: i64 = fx
        .col
        .storage
        .db()
        .query_row("SELECT COUNT(*) FROM revlog WHERE cid = ?1", [gone], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(rows, 1);
}

#[test]
fn streak_mixed_orphan_and_live_rows_on_one_day_counts_the_day() {
    let mut fx = Fx::new();
    for day in [-1, 0] {
        fx.row_for(999, day, 100, 3, 1, 1000); // orphan, earlier in the day
        fx.row(day, 3, 1); // live
        fx.row_for(998, day, 7200, 3, 1, 1000); // orphan, the latest of the day
    }
    assert_eq!(fx.streak(), 2);
}

#[test]
fn streak_orphan_days_break_the_run() {
    let mut fx = Fx::new();
    fx.days(&[-4, -3, -1, 0]);
    fx.row_for(999, -2, 100, 3, 1, 1000); // the only answer of day -2 is an orphan's
    assert_eq!(fx.streak(), 2, "-2 is a missed day, not a study day");
    fx.row(-2, 3, 1);
    assert_eq!(fx.streak(), 5, "a live answer on -2 joins the run");
}

#[test]
fn orphan_rows_never_count() {
    // A-STREAK-ORPHANS (STREAK-JOIN): this was `orphan_revlog_rows_count_but_deleted_deck_cards_
    // take_their_days`, which pinned "orphan rows count" (2). The owner overruled it, so that one
    // assertion is now 0. The two setup lines marked (new) keep the later assertions as they were.
    let mut fx = Fx::new();
    // Orphans (no card row): never count.
    fx.row_for(999, 0, 100, 3, 1, 1000);
    fx.row_for(999, -1, 100, 3, 1, 1000);
    assert_eq!(fx.streak(), 0);
    fx.row(0, 3, 1); // (new) the same two days answered on a real card
    fx.row(-1, 3, 1); // (new)
    assert_eq!(fx.streak(), 2); // (new)
    // A real deck with a card answered on day -2: counts, then dies with the deck.
    let deck = fx.col.add_deck("D").unwrap().output;
    let cid = card_in(&mut fx.col, deck);
    fx.row_for(cid.0, -2, 100, 3, 1, 1000);
    assert_eq!(fx.streak(), 3);
    fx.col
        .remove_decks(&[deck], RemoveDeckCards::Delete)
        .unwrap();
    assert_eq!(
        fx.streak(),
        2,
        "the deleted deck's days are gone with its stats"
    );
}

#[test]
fn undo_and_redo_of_a_card_delete_move_the_streak() {
    let mut fx = Fx::new();
    let deck = fx.col.add_deck("D").unwrap().output;
    let cid = card_in(&mut fx.col, deck);
    fx.row_for(cid.0, 0, 100, 3, 1, 1000);
    assert_eq!(fx.streak(), 1);
    fx.col
        .remove_decks(&[deck], RemoveDeckCards::Delete)
        .unwrap();
    assert_eq!(fx.streak(), 0);
    fx.col.undo().unwrap();
    assert_eq!(fx.streak(), 1);
    fx.col.redo().unwrap();
    assert_eq!(fx.streak(), 0);
}

#[test]
fn the_walk_agrees_with_deck_streaks_on_random_day_sets() {
    for seed in 0..40u64 {
        let mut rng = StdRng::seed_from_u64(seed);
        let mut fx = Fx::new();
        let deck = fx.col.add_deck("D").unwrap().output;
        let cid = card_in(&mut fx.col, deck);
        let p = rng.random_range(30..95);
        let mut days = Vec::new();
        for d in -40..=0i64 {
            if rng.random_range(0..100) < p {
                days.push(d);
                // Two answers sometimes, at different times of day.
                fx.row_for(cid.0, d, rng.random_range(0..DAY), 3, 1, 500);
            }
        }
        let expected = fx
            .col
            .deck_insights(deck, InsightsPeriod::Week, true)
            .unwrap()
            .streak_days
            .unwrap();
        assert_eq!(fx.streak(), expected, "seed {seed}, days {days:?}");
    }
}

#[test]
fn collection_streak_equals_deck_streak_of_all_decks() {
    // Three decks under one root, random day sets, orphan rows mixed in: the collection walk
    // (a correlated EXISTS) and the root deck's insights streak (a JOIN) must agree.
    for seed in 0..40u64 {
        let mut rng = StdRng::seed_from_u64(seed ^ 0x57_2EA4);
        let mut fx = Fx::new();
        let root = fx.col.add_deck("Root").unwrap().output;
        let cards: Vec<i64> = ["Root::A", "Root::B", "Root::C"]
            .iter()
            .map(|name| spare_card(&mut fx, name))
            .collect();
        let p = rng.random_range(40..95);
        for d in -40..=0i64 {
            for cid in &cards {
                if rng.random_range(0..100) < p / 2 {
                    fx.row_for(*cid, d, rng.random_range(0..DAY), 3, 1, 500);
                }
            }
            if rng.random_range(0..100) < 30 {
                // An answer on the day whose card is gone.
                fx.row_for(999, d, rng.random_range(0..DAY), 3, 1, 500);
            }
        }
        let deck_streak = |fx: &Fx| {
            fx.col
                .deck_insights(root, InsightsPeriod::Week, true)
                .unwrap()
                .streak_days
                .unwrap()
        };
        assert_eq!(fx.streak(), deck_streak(&fx), "seed {seed}");
        // Orphan one deck's card: both sides must still agree.
        orphan_the_card(&fx, cards[0]);
        assert_eq!(
            fx.streak(),
            deck_streak(&fx),
            "seed {seed} after orphaning a card"
        );
    }
}

#[test]
fn day_helpers_match_the_sql_floor_rule() {
    let nda = 1_710_100_800_i64;
    let sql = format!(
        "SELECT {} FROM (SELECT ?1 AS id) r",
        super::graphs::revlog_day_sql(nda)
    );
    let db = rusqlite::Connection::open_in_memory().unwrap();
    for day in -5..=3 {
        let start = day_start_ms(nda, day);
        for id in [start, start + 1, start + 86_399_999, start - 1] {
            let expect: i64 = db.query_row(&sql, [id], |r| r.get(0)).unwrap();
            assert_eq!(day_of_id(nda, id), expect, "id {id}");
        }
        assert_eq!(day_of_id(nda, start), day);
        assert_eq!(day_of_id(nda, start - 1), day - 1);
    }
}

/// One answer on every study day from `from` to `to` (inclusive), in one transaction. Each id
/// is the day's first millisecond, clamped to 1 (positive ids only).
fn every_day(fx: &Fx, from: i64, to: i64) {
    let nda = fx.nda();
    let db = fx.col.storage.db();
    db.execute_batch("BEGIN").unwrap();
    for day in from..=to {
        fx.raw(day_start_ms(nda, day).max(1), fx.live, 3, 1, 1000);
    }
    db.execute_batch("COMMIT").unwrap();
}

#[test]
fn an_unbroken_run_back_to_the_first_positive_id_stops_there() {
    // STREAK-BUDGET: the walk ends on its own at the day of id 1 (about 19,800 days here).
    let fx = Fx::new();
    let first = day_of_id(fx.nda(), 1);
    assert!(first < -19_000, "fixture: day of id 1 is {first}");
    every_day(&fx, first, 0);
    // Rows the walk must never reach: id 0, negative ids, ids on the day before id 1's day.
    fx.raw(0, fx.live, 3, 1, 1000);
    fx.raw(-1, fx.live, 3, 1, 1000);
    fx.raw(day_start_ms(fx.nda(), first) - 1, fx.live, 3, 1, 1000);
    assert_eq!(fx.streak(), u32::try_from(1 - first).unwrap());
}

#[test]
fn a_long_run_ending_yesterday_counts_every_day() {
    // STREAK-BUDGET: deeper than 100 steps, and the run starts yesterday (today has nothing).
    let fx = Fx::new();
    every_day(&fx, -250, -1);
    every_day(&fx, -400, -252); // a gap at day -251 ends the run
    assert_eq!(fx.streak(), 250);
}

#[test]
fn the_sql_day_start_is_the_twin_of_day_start_ms() {
    // STREAK-BUDGET: the recursive walk computes its day bounds in SQL; they must equal the
    // Rust helper for every day, including far back and around the epoch.
    let db = rusqlite::Connection::open_in_memory().unwrap();
    let sql = format!("SELECT {}", day_start_sql("?2"));
    for nda in [1_710_100_800_i64, 14_400, 86_399, 0] {
        for day in [-25_000, -19_791, -1_234, -365, -2, -1, 0, 1, 2] {
            let got: i64 = db.query_row(&sql, [nda, day], |r| r.get(0)).unwrap();
            assert_eq!(got, day_start_ms(nda, day), "nda {nda} day {day}");
        }
    }
}

// ----------------------------------------------------------------- summary

fn card_in(col: &mut Collection, deck: DeckId) -> CardId {
    let mut nt = Notetype {
        name: "Basic".into(),
        fields: vec![NoteField {
            name: "F".into(),
            ..NoteField::default()
        }],
        templates: vec![CardTemplate {
            name: "C".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    let mut note = Note {
        notetype_id: nt.id,
        fields: vec!["x".into()],
        ..Note::default()
    };
    let mut card = Card {
        deck_id: deck,
        ctype: CardType::New,
        queue: CardQueue::New,
        due: 1,
        ..Card::default()
    };
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        card.note_id = note.id;
        col.add_card(&mut card)?;
        Ok(())
    })
    .unwrap();
    card.id
}

impl Fx {
    /// Answer the next queued card with `rating` (1 s after the previous action).
    fn answer(&mut self, rating: Rating) -> CardId {
        self.clock.advance_secs(1);
        let queued = self.col.get_queued_cards(1, false).unwrap().cards.remove(0);
        let new_state = match rating {
            Rating::Again => queued.states.again,
            Rating::Hard => queued.states.hard,
            Rating::Good => queued.states.good,
            Rating::Easy => queued.states.easy,
        };
        self.col
            .answer_card(&CardAnswer {
                card_id: queued.card.id,
                current_state: queued.states.current,
                new_state,
                rating,
                answered_at: self.col.now_millis(),
                milliseconds_taken: 4000,
                custom_data: None,
            })
            .unwrap();
        queued.card.id
    }

    fn with_cards(n: usize) -> Self {
        let mut fx = Self::new();
        let deck = fx.col.add_deck("S").unwrap().output;
        fx.col.set_current_deck(deck).unwrap();
        for _ in 0..n {
            card_in(&mut fx.col, deck);
        }
        fx
    }

    fn summary(&self, mark: SessionMark) -> SessionSummary {
        self.col.session_summary(mark.since_ms).unwrap()
    }
}

#[test]
fn the_mark_is_now_from_the_clock() {
    let fx = Fx::new();
    assert_eq!(fx.col.session_mark().unwrap().since_ms, NOW * 1000);
    fx.clock.advance_secs(90);
    assert_eq!(fx.col.session_mark().unwrap().since_ms, (NOW + 90) * 1000);
}

#[test]
fn summary_of_good_again_good() {
    let mut fx = Fx::with_cards(3);
    let mark = fx.col.session_mark().unwrap();
    assert_eq!(
        fx.summary(mark),
        SessionSummary::default(),
        "empty session is zeros"
    );
    fx.answer(Rating::Good);
    fx.answer(Rating::Again);
    fx.answer(Rating::Good);
    let s = fx.summary(mark);
    assert_eq!(s.answered, 3);
    assert_eq!(s.cards, 3);
    assert_eq!(s.remembered, 2);
    assert_eq!(s.time_secs, 12, "3 x 4000 ms");
}

#[test]
fn cards_counts_distinct_cards() {
    let fx = Fx::new();
    let mark = fx.col.session_mark().unwrap();
    fx.clock.advance_secs(10);
    let at = |s: i64| (NOW + s) * 1000;
    fx.raw(at(1), 7, 1, 1, 1500);
    fx.raw(at(2), 7, 3, 1, 1500);
    fx.raw(at(3), 8, 3, 1, 2000);
    let s = fx.summary(mark);
    assert_eq!(
        (s.answered, s.cards, s.remembered, s.time_secs),
        (3, 2, 2, 5)
    );
}

#[test]
fn rows_at_or_before_the_mark_manual_and_rescheduled_rows_are_excluded() {
    let fx = Fx::new();
    let at = |s: i64| (NOW + s) * 1000;
    fx.raw(at(-5), 1, 3, 1, 1000); // before
    fx.raw(at(0), 1, 3, 1, 1000); // exactly at the mark: excluded (id > since)
    fx.clock.advance_secs(100);
    fx.raw(at(10), 1, 0, 4, 1000); // manual
    fx.raw(at(11), 1, 0, 5, 1000); // rescheduled
    fx.raw(at(12), 1, 3, 1, 1000);
    let s = fx.col.session_summary(at(0)).unwrap();
    assert_eq!((s.answered, s.cards), (1, 1));
}

#[test]
fn a_future_dated_row_does_not_swallow_the_session() {
    let mut fx = Fx::with_cards(2);
    fx.raw((NOW + DAY) * 1000, 4242, 3, 1, 9000); // synced from a clock-skewed device
    let mark = fx.col.session_mark().unwrap();
    fx.answer(Rating::Good);
    fx.answer(Rating::Good);
    let s = fx.summary(mark);
    assert_eq!(
        (s.answered, s.cards, s.time_secs),
        (2, 2, 8),
        "the future row is not counted"
    );
}

#[test]
fn undo_recounts_and_redo_restores() {
    let mut fx = Fx::with_cards(2);
    let mark = fx.col.session_mark().unwrap();
    fx.answer(Rating::Good);
    fx.answer(Rating::Good);
    assert_eq!(fx.summary(mark).answered, 2);
    fx.col.undo().unwrap();
    assert_eq!(fx.summary(mark).answered, 1);
    fx.col.undo().unwrap();
    assert_eq!(
        fx.summary(mark),
        SessionSummary::default(),
        "only-undone is zeros"
    );
    fx.col.redo().unwrap();
    fx.col.redo().unwrap();
    assert_eq!(fx.summary(mark).answered, 2);
}

#[test]
fn since_ms_is_range_checked_and_the_error_names_the_session_mark() {
    let fx = Fx::new();
    let max = (1_i64 << 53) - 1;
    assert!(fx.col.session_summary(max).is_ok());
    assert!(fx.col.session_summary(-max).is_ok());
    for bad in [max + 1, -max - 1, i64::MAX, i64::MIN] {
        let err = fx.col.session_summary(bad).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
        assert!(err.message.contains("session mark"), "{}", err.message);
    }
}

#[test]
fn the_three_calls_are_read_only() {
    let mut fx = Fx::with_cards(1);
    fx.answer(Rating::Good);
    let before = fx.col.undo_status();
    let mark = fx.col.session_mark().unwrap();
    fx.col.study_streak().unwrap();
    fx.col.session_summary(mark.since_ms - 5000).unwrap();
    assert_eq!(
        fx.col.undo_status(),
        before,
        "no undo entry, stacks untouched"
    );
}
