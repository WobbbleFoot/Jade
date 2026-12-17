//! Insights core tests (P18.01, `prompts/phase-18-insights.md` §5, §12). Study days are
//! relative to today (0), rollover 4, all under a `FixedClock`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use super::*;
use crate::config::BoolKey;
use crate::decks::{DeckKind, FilteredDeck};
use crate::ids::DeckId;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

struct Fx {
    col: Collection,
    today_start: i64,
    next_day_at: i64,
    today: i64,
    seq: i64,
}

impl Fx {
    fn new() -> Self {
        let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
        col.set_bool(BoolKey::Fsrs, false).unwrap();
        let timing = col.timing_today().unwrap();
        Self {
            col,
            today_start: timing.next_day_at.0 - DAY,
            next_day_at: timing.next_day_at.0,
            today: i64::from(timing.days_elapsed),
            seq: 0,
        }
    }

    fn deck(&mut self, name: &str) -> DeckId {
        self.col.add_deck(name).unwrap().output
    }

    fn set_target(&mut self, id: DeckId, target: f32) {
        let mut deck = self.col.get_deck(id).unwrap().unwrap();
        if let DeckKind::Normal(n) = &mut deck.kind {
            n.desired_retention = Some(target);
        }
        self.col.update_deck(deck).unwrap();
    }

    /// Inserts a card; `odid` models a card borrowed by a filtered deck.
    #[allow(clippy::too_many_arguments)]
    fn raw_card(
        &mut self,
        did: DeckId,
        odid: i64,
        ctype: i64,
        queue: i64,
        due: i64,
        ivl: i64,
        data: &str,
    ) -> CardId {
        self.seq += 1;
        let id = 1_000_000_000 + self.seq;
        let odue = if odid != 0 { due } else { 0 };
        self.col
            .storage
            .db()
            .execute(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, 1, ?2, 0, 0, 0, ?3, ?4, ?5, ?6, 2500, 4, 1, 0, ?7, ?8, 0, ?9)",
                rusqlite::params![id, did.0, ctype, queue, due, ivl, odue, odid, data],
            )
            .unwrap();
        CardId(id)
    }

    fn new_card(&mut self, did: DeckId) -> CardId {
        self.raw_card(did, 0, 0, 0, 1, 0, "")
    }

    /// A review card due `due_in` days from today with interval `ivl`.
    fn review(&mut self, did: DeckId, due_in: i64, ivl: i64) -> CardId {
        let due = self.today + due_in;
        self.raw_card(did, 0, 2, 2, due, ivl, "")
    }

    /// A revlog row `day` study days from today, `secs` after that day's start. Learn and
    /// relearn rows (kinds 0 and 2) carry a 10-minute step as their previous interval
    /// (`lastIvl` -600, as a real step answer does); other kinds carry one day.
    fn ans(&mut self, cid: CardId, day: i64, secs: i64, ease: i64, kind: i64, ms: i64) {
        let last_ivl = if kind == 0 || kind == 2 { -600 } else { 1 };
        self.ans_row(cid, day * DAY + secs, ease, kind, last_ivl, 2500, ms);
    }

    /// A revlog row `offset` seconds after today's start, with explicit `lastIvl` and
    /// `factor` (0 on a filtered row marks cramming).
    #[allow(clippy::too_many_arguments)]
    fn ans_row(
        &mut self,
        cid: CardId,
        offset: i64,
        ease: i64,
        kind: i64,
        last_ivl: i64,
        factor: i64,
        ms: i64,
    ) {
        self.col
            .storage
            .db()
            .execute(
                "INSERT OR IGNORE INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, ?2, 0, ?3, 1, ?4, ?5, ?6, ?7)",
                rusqlite::params![
                    (self.today_start + offset) * 1000,
                    cid.0,
                    ease,
                    last_ivl,
                    factor,
                    ms,
                    kind
                ],
            )
            .unwrap();
    }

    fn tree(&self, period: InsightsPeriod) -> InsightsTree {
        self.col.insights_tree(period).unwrap()
    }

    fn node(&self, id: DeckId, period: InsightsPeriod) -> InsightsNode {
        self.tree(period)
            .nodes
            .into_iter()
            .find(|n| n.deck_id == id)
            .unwrap()
    }
}

use InsightsPeriod::{Month, Week};

#[test]
fn empty_collection_hides_default_and_an_empty_deck_has_no_values() {
    let mut f = Fx::new();
    assert!(f.tree(Week).nodes.is_empty());
    let d = f.deck("Empty");
    let n = f.node(d, Week);
    assert_eq!(n.card_count, 0);
    assert_eq!(n.retention.current, None);
    assert_eq!(n.retention.delta_pp, None);
    assert_eq!(n.mastery, None);
    assert_eq!(n.avg_secs, None);
    assert_eq!(n.est_minutes_today, None);
    assert_eq!((n.due_today, n.overdue, n.forecast_7), (0, 0, 0));
    assert_eq!(n.retention.target, 0.9);
    assert!(!n.retention.target_is_mixed);
    assert_eq!((n.time_today_ms, n.time_total_ms, n.active_days), (0, 0, 0));
}

#[test]
fn default_deck_is_shown_once_it_has_cards() {
    let mut f = Fx::new();
    f.new_card(DeckId::DEFAULT);
    assert_eq!(f.tree(Week).nodes.len(), 1);
}

#[test]
fn new_only_deck_counts_cards_but_has_no_mastery() {
    let mut f = Fx::new();
    let d = f.deck("N");
    for _ in 0..3 {
        f.new_card(d);
    }
    let n = f.node(d, Week);
    assert_eq!(n.card_count, 3);
    assert_eq!((n.mastery, n.due_today), (None, 0));
}

#[test]
fn suspended_and_buried_cards_are_learned_but_never_due() {
    let mut f = Fx::new();
    let d = f.deck("S");
    f.raw_card(d, 0, 2, -1, f.today, 30, "");
    f.raw_card(d, 0, 2, -2, f.today - 3, 5, "");
    let n = f.node(d, Week);
    assert_eq!(n.card_count, 2);
    assert_eq!(n.mastery, Some(0.5)); // maturity: one of two learned cards is mature
    assert_eq!((n.due_today, n.overdue, n.forecast_7), (0, 0, 0));
}

#[test]
fn filtered_deck_cards_count_under_their_home_deck_and_the_filtered_deck_is_absent() {
    let mut f = Fx::new();
    let home = f.deck("Home");
    let filt = f.deck("Cram");
    let kind = DeckKind::Filtered(FilteredDeck {
        reschedule: true,
        search_terms: Vec::new(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    });
    f.col
        .storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&kind).unwrap(), filt.0],
        )
        .unwrap();
    let c = f.raw_card(filt, home.0, 2, 2, f.today, 30, "");
    f.ans(c, 0, 100, 3, 3, 4000);
    let tree = f.tree(Week);
    assert!(tree.nodes.iter().all(|n| n.deck_id != filt));
    let n = f.node(home, Week);
    assert_eq!(n.card_count, 1);
    assert_eq!(n.due_today, 1); // due via its original due
    assert_eq!(n.time_total_ms, 4000);
    assert_eq!(n.active_days, 1);
    assert!(f.col.deck_insights(filt, Week, false).is_err());
}

#[test]
fn depth_eight_parent_equals_the_direct_union() {
    let mut f = Fx::new();
    let names: Vec<String> = (0..8)
        .map(|i| {
            (0..=i)
                .map(|j| format!("L{j}"))
                .collect::<Vec<_>>()
                .join("::")
        })
        .collect();
    let mut total_time = 0;
    let mut total_cards = 0;
    for (i, name) in names.iter().enumerate() {
        let d = f.deck(name);
        let c = f.review(d, 0, 30);
        f.ans(c, 0, 100 + i as i64, 3, 1, 1000 * (i as i64 + 1));
        total_time += 1000 * (i as u64 + 1);
        total_cards += 1;
    }
    let tree = f.tree(Week);
    assert_eq!(tree.nodes.len(), 8);
    assert_eq!(tree.nodes[7].depth, 7);
    assert_eq!(tree.nodes[7].full_name, names[7]);
    assert_eq!(tree.nodes[0].parent_id, None);
    assert_eq!(tree.nodes[1].parent_id, Some(tree.nodes[0].deck_id));
    let root = &tree.nodes[0];
    assert_eq!(root.card_count, total_cards);
    assert_eq!(root.time_total_ms, total_time);
    assert_eq!(root.time_today_ms, total_time);
    assert_eq!(root.due_today, 8);
    // Retention is a pooled ratio, not a mean of ratios: 8 of 8 passes.
    assert_eq!(root.retention.current, Some(1.0));
    assert_eq!(root.retention.reviews_current, 8);
}

#[test]
fn retention_rolls_up_by_counts_not_averages() {
    // M1: P::B has 1 of 9 passes and P has 1 of 1 on its own; pooled = 2/10, mean of rates 0.56.
    let mut f = Fx::new();
    let a = f.deck("P");
    let b = f.deck("P::B");
    let ca = f.review(a, 5, 10);
    let cb = f.review(b, 5, 10);
    f.ans(ca, 0, 10, 3, 1, 1000);
    f.ans(cb, 0, 11, 3, 1, 1000);
    for i in 0..8 {
        f.ans(cb, 0, 20 + i, 1, 1, 1000);
    }
    let n = f.node(a, Week);
    assert_eq!(n.retention.current, Some(0.2));
    assert_eq!(n.retention.reviews_current, 10);
}

#[test]
fn mixed_targets_use_the_card_weighted_mean_and_flag_mixed() {
    let mut f = Fx::new();
    let p = f.deck("G");
    let a = f.deck("G::A");
    let b = f.deck("G::B");
    f.set_target(a, 0.8);
    f.set_target(b, 0.95);
    f.review(a, 5, 10);
    f.review(b, 5, 10);
    f.review(b, 5, 10);
    let n = f.node(p, Week);
    assert!((n.retention.target - 0.9).abs() < 1e-6); // (0.8 + 2 * 0.95) / 3
    assert!(n.retention.target_is_mixed);
    let single = f.node(b, Week);
    assert!((single.retention.target - 0.95).abs() < 1e-6);
    assert!(!single.retention.target_is_mixed);
    // A card's own `dr` beats its deck's value.
    f.raw_card(b, 0, 2, 2, f.today + 3, 10, r#"{"dr":0.7}"#);
    assert!(f.node(b, Week).retention.target_is_mixed);
}

#[test]
fn window_boundaries_week_and_month() {
    // Day -6 is in the current week, -7 is the previous week's last day; same for -29/-30.
    let mut f = Fx::new();
    let d = f.deck("W");
    let c = f.review(d, 5, 10);
    for day in [-6, -7, -13, -14, -29, -30, -59, -60] {
        f.ans(c, day, 50, 3, 1, 1000);
    }
    let w = f.node(d, Week);
    assert_eq!(
        (w.retention.reviews_current, w.retention.reviews_previous),
        (1, 2)
    );
    assert_eq!((w.active_days, w.active_days_previous), (1, 2));
    let m = f.node(d, Month);
    assert_eq!(
        (m.retention.reviews_current, m.retention.reviews_previous),
        (5, 2)
    );
    assert_eq!(m.time_total_ms, 8000); // all time includes day -60
}

#[test]
fn rollover_boundary_splits_days_at_the_rollover_hour() {
    let mut f = Fx::new();
    let d = f.deck("R");
    let c = f.review(d, 5, 10);
    f.ans(c, 0, 0, 3, 1, 1000); // first second of today
    f.ans(c, 0, -1, 1, 1, 2000); // last second of yesterday
    let n = f.node(d, Week);
    assert_eq!(n.time_today_ms, 1000);
    assert_eq!(n.active_days, 2);
    assert_eq!(f.next_day_at, f.today_start + DAY);
}

#[test]
fn days_are_fixed_offset_across_a_dst_change() {
    // `scheduler/timing.rs`: a constant UTC offset, so a 25 h gap is still two study days.
    let mut f = Fx::new();
    let d = f.deck("D");
    let c = f.review(d, 5, 10);
    f.ans(c, -1, 10, 3, 1, 1000);
    f.ans(c, 0, 10, 3, 1, 1000);
    let dk = f.col.deck_insights(d, Week, true).unwrap();
    assert_eq!(dk.streak_days, Some(2));
}

#[test]
fn manual_rescheduled_and_ease_zero_rows_are_not_counted() {
    let mut f = Fx::new();
    let d = f.deck("X");
    let c = f.review(d, 5, 10);
    f.ans(c, 0, 10, 3, 4, 9000); // manual
    f.ans(c, 0, 11, 3, 5, 9000); // rescheduled
    f.ans(c, 0, 12, 0, 1, 9000); // ease 0
    f.ans(c, 0, 13, 5, 1, 9000); // ease out of range
    let n = f.node(d, Week);
    assert_eq!((n.active_days, n.time_total_ms, n.avg_secs), (0, 0, None));
    f.ans(c, 0, 14, 3, 1, 2000);
    assert_eq!(f.node(d, Week).time_total_ms, 2000);
}

#[test]
fn zero_time_rows_count_as_answers() {
    let mut f = Fx::new();
    let d = f.deck("Z");
    let c = f.review(d, 5, 10);
    f.ans(c, 0, 10, 3, 1, 0);
    f.ans(c, 0, 11, 3, 1, 3000);
    let n = f.node(d, Week);
    assert_eq!(n.avg_secs, Some(1.5)); // 3 s over 2 answers; D10: no re-capping
    assert_eq!(n.active_days, 1);
}

#[test]
fn learning_steps_count_as_time_but_not_as_retention() {
    let mut f = Fx::new();
    let d = f.deck("L");
    let c = f.review(d, 5, 10);
    f.ans(c, 0, 10, 1, 0, 2000); // learning, Again
    f.ans(c, 0, 20, 3, 1, 4000); // review, Good
    let n = f.node(d, Week);
    assert_eq!(n.retention.reviews_current, 1);
    assert_eq!(n.retention.current, Some(1.0));
    assert_eq!(n.avg_secs, Some(3.0));
}

/// Anki's true-retention row rule (rslib/src/stats/graphs/retention.rs:55-61) on the
/// Insights retention: learn and relearn rows whose previous interval was at least a day
/// count, and so does a non-cram filtered review.
#[test]
fn retention_counts_rows_as_anki_true_retention_does() {
    let mut f = Fx::new();
    let d = f.deck("T");
    let c = f.review(d, 5, 10);
    // Counted.
    f.ans_row(c, 10, 1, 2, 3, 2500, 1000); // relearn, lastIvl 3 days: fail
    f.ans_row(c, 11, 3, 2, -86_400, 2500, 1000); // relearn, lastIvl one day (secs)
    f.ans_row(c, 12, 3, 0, -86_400, 2500, 1000); // learn, lastIvl one day (secs)
    f.ans_row(c, 13, 1, 3, 30, 2500, 1000); // filtered non-cram: fail
    f.ans_row(c, 14, 3, 1, 30, 2500, 1000); // review control: pass
    // Not counted.
    f.ans_row(c, 15, 3, 0, -86_399, 2500, 1000); // learn, one second short of a day
    f.ans_row(c, 16, 3, 3, 30, 0, 1000); // cram (filtered, factor 0)
    f.ans_row(c, 17, 0, 4, 30, 2500, 1000); // manual
    f.ans_row(c, 18, 0, 5, 30, 2500, 1000); // rescheduled
    let n = f.node(d, Week);
    assert_eq!(n.retention.reviews_current, 5);
    assert_eq!(n.retention.current, Some(0.6));
}

/// A foreign or damaged file can hold NULL in `lastIvl` / `factor` (our schema and Anki's
/// say NOT NULL, so the test rebuilds `revlog` without the constraint to model that file).
/// Such a row is not a retention row, and it must not fail the whole tree.
#[test]
fn a_null_last_interval_row_does_not_fail_the_tree() {
    let mut f = Fx::new();
    let d = f.deck("N");
    let c = f.review(d, 5, 10);
    f.col
        .storage
        .db()
        .execute_batch(
            "ALTER TABLE revlog RENAME TO revlog_strict; \
             CREATE TABLE revlog (id integer PRIMARY KEY, cid integer NOT NULL, \
               usn integer NOT NULL, ease integer NOT NULL, ivl integer NOT NULL, \
               lastIvl integer, factor integer, time integer NOT NULL, type integer NOT NULL); \
             DROP TABLE revlog_strict; \
             CREATE INDEX ix_revlog_cid ON revlog (cid);",
        )
        .unwrap();
    f.ans(c, 0, 10, 3, 1, 1000); // review, Good
    f.col
        .storage
        .db()
        .execute(
            "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
             VALUES (?1, ?2, 0, 3, 1, NULL, NULL, 1000, 0)",
            rusqlite::params![(f.today_start + 20) * 1000, c.0],
        )
        .unwrap();
    let tree = f.col.insights_tree(Week).unwrap();
    let n = tree.nodes.iter().find(|n| n.deck_id == d).unwrap();
    assert_eq!(n.retention.reviews_current, 1);
    assert_eq!(n.time_total_ms, 2000);
}

#[test]
fn mastery_uses_shared_retrievability_when_fsrs_is_on() {
    let mut f = Fx::new();
    f.col.set_bool(BoolKey::Fsrs, true).unwrap();
    let d = f.deck("F");
    let lrt = NOW - 5 * DAY;
    let data = format!(r#"{{"s":10.0,"d":5.0,"lrt":{lrt}}}"#);
    let c1 = f.raw_card(d, 0, 2, 2, f.today + 5, 10, &data);
    f.raw_card(d, 0, 2, 2, f.today + 5, 10, ""); // no memory state: excluded
    f.new_card(d); // new: excluded
    let card = f.col.get_card(c1).unwrap().unwrap();
    let expected = f.col.current_retrievability(&card).unwrap().unwrap();
    let tree = f.tree(Week);
    assert!(tree.fsrs_enabled);
    assert_eq!(tree.mastery_method, MasteryMethod::Fsrs);
    assert_eq!(tree.nodes[0].mastery, Some(expected));
    assert!(expected > 0.0 && expected < 1.0);
    // FSRS on but no card has a state: nothing to report.
    let e = f.deck("NoState");
    f.review(e, 5, 10);
    assert_eq!(f.node(e, Week).mastery, None);
}

#[test]
fn mastery_is_the_mature_share_without_fsrs() {
    let mut f = Fx::new();
    let d = f.deck("M");
    f.review(d, 5, 21);
    f.review(d, 5, 20);
    f.review(d, 5, 100);
    f.raw_card(d, 0, 1, 1, NOW, 0, ""); // learning: learned, not mature
    f.new_card(d);
    let tree = f.tree(Week);
    assert_eq!(tree.mastery_method, MasteryMethod::Maturity);
    assert_eq!(tree.nodes[0].mastery, Some(0.5));
}

#[test]
fn workload_buckets_follow_future_due() {
    let mut f = Fx::new();
    let d = f.deck("Wk");
    f.review(d, -3, 10); // overdue
    f.review(d, -1, 10); // overdue
    f.review(d, 0, 10); // due today
    f.raw_card(d, 0, 1, 1, NOW - 60, 0, ""); // intraday learning, due now
    f.review(d, 1, 10);
    f.review(d, 7, 10);
    f.review(d, 8, 10);
    f.review(d, 30, 10);
    f.review(d, 31, 10);
    let n = f.node(d, Week);
    assert_eq!((n.due_today, n.overdue, n.forecast_7), (2, 2, 2));
    let di = f.col.deck_insights(d, Week, false).unwrap();
    assert_eq!(di.forecast_next_7, [1, 0, 0, 0, 0, 0, 1]);
    assert_eq!(di.forecast_30, 4);
}

#[test]
fn estimated_minutes_use_the_thirty_day_answer_averages() {
    let mut f = Fx::new();
    let d = f.deck("E");
    let c = f.review(d, 0, 10);
    f.review(d, 0, 10);
    assert_eq!(f.node(d, Week).est_minutes_today, None); // no answers yet (A-P05.05)
    f.ans(c, -2, 10, 3, 1, 30_000);
    // Two reviews due at 30 s each.
    assert_eq!(f.node(d, Week).est_minutes_today, Some(1.0));
}

#[test]
fn median_covers_odd_even_single_and_none() {
    let mut f = Fx::new();
    let d = f.deck("Med");
    let c = f.review(d, 5, 10);
    let median = |f: &Fx| f.col.deck_insights(d, Week, false).unwrap().median_secs;
    assert_eq!(median(&f), None);
    f.ans(c, 0, 10, 3, 1, 7000);
    assert_eq!(median(&f), Some(7.0));
    f.ans(c, 0, 11, 3, 1, 1000);
    assert_eq!(median(&f), Some(4.0));
    f.ans(c, 0, 12, 3, 1, 3000);
    assert_eq!(median(&f), Some(3.0));
    // Rows outside the window are ignored.
    f.ans(c, -10, 10, 3, 1, 99_000);
    assert_eq!(median(&f), Some(3.0));
}

#[test]
fn streak_across_a_gap_and_with_no_answers_today() {
    let mut f = Fx::new();
    let d = f.deck("St");
    let c = f.review(d, 5, 10);
    for day in [-8, -7, -6, -5, -3, -2, -1] {
        f.ans(c, day, 10, 3, 1, 1000);
    }
    let di = f.col.deck_insights(d, Week, true).unwrap();
    assert_eq!((di.streak_days, di.longest_streak_days), (Some(3), Some(4)));
    assert_eq!(
        f.col.deck_insights(d, Week, false).unwrap().streak_days,
        None
    );
    f.ans(c, 0, 10, 3, 1, 1000);
    assert_eq!(
        f.col.deck_insights(d, Week, true).unwrap().streak_days,
        Some(4)
    );
}

#[test]
fn series_cover_the_window_with_none_for_empty_days() {
    let mut f = Fx::new();
    let d = f.deck("Se");
    let c = f.review(d, 5, 10);
    f.ans(c, -6, 10, 3, 1, 2000);
    f.ans(c, 0, 10, 1, 1, 1000);
    f.ans(c, 0, 20, 3, 1, 3000);
    let di = f.col.deck_insights(d, Week, false).unwrap();
    assert_eq!(di.retention_daily.first_day, -6);
    assert_eq!(
        di.retention_daily.values,
        [Some(1.0), None, None, None, None, None, Some(0.5)]
    );
    assert_eq!(di.reviews_daily.values[6], Some(2.0));
    assert_eq!(di.time_daily_ms.values[0], Some(2000.0));
    assert_eq!(di.avg_secs_daily.values[6], Some(2.0));
    assert_eq!(di.reviews_per_active_day, Some(1.5));
    assert_eq!((di.time_7d_ms, di.time_30d_ms), (6000, 6000));
    let month = f.col.deck_insights(d, Month, false).unwrap();
    assert_eq!(month.retention_daily.first_day, -29);
    assert_eq!(month.retention_daily.values.len(), 30);
}

#[test]
fn unknown_deck_is_not_found() {
    let f = Fx::new();
    assert!(f.col.deck_insights(DeckId(424_242), Week, false).is_err());
}

#[test]
fn results_are_reproducible_under_a_fixed_clock() {
    let mut f = Fx::new();
    let d = f.deck("Rep");
    let c = f.review(d, 0, 30);
    f.ans(c, 0, 10, 3, 1, 1500);
    assert_eq!(f.tree(Week), f.tree(Week));
}

/// A randomised collection: nested decks, mixed card kinds and answers.
fn random_fixture(seed: u64) -> (Fx, Vec<DeckId>) {
    let mut rng = StdRng::seed_from_u64(seed);
    let mut f = Fx::new();
    let names = ["A", "A::B", "A::B::C", "A::D", "E", "E::F", "G"];
    let decks: Vec<DeckId> = names.iter().map(|n| f.deck(n)).collect();
    for &d in &decks {
        for _ in 0..rng.random_range(0..6) {
            let c = match rng.random_range(0..4) {
                0 => f.new_card(d),
                1 => f.review(d, rng.random_range(-3..12), rng.random_range(1..60)),
                2 => f.raw_card(d, 0, 2, -1, f.today, rng.random_range(1..40), ""),
                _ => f.raw_card(d, 0, 1, 1, NOW - rng.random_range(-4000..4000), 0, ""),
            };
            for _ in 0..rng.random_range(0..6) {
                // Previous intervals on both sides of the one-day rule, and cram rows (factor
                // 0 on a filtered row), so the oracle sees every branch of the retention rule.
                const LAST_IVLS: [i64; 5] = [-600, -86_400, -86_399, 1, 30];
                // Mostly inside the week the oracle checks; the rest reach past the 60-day window.
                let day = -if rng.random_bool(0.8) {
                    rng.random_range(0..7)
                } else {
                    rng.random_range(0..70)
                };
                let secs = rng.random_range(0..80_000);
                let ease = rng.random_range(0..6);
                let kind = rng.random_range(0..6);
                let last_ivl = LAST_IVLS[rng.random_range(0..LAST_IVLS.len())];
                let factor = if rng.random_bool(0.5) { 0 } else { 2500 };
                let ms = rng.random_range(0..9000);
                f.ans_row(c, day * DAY + secs, ease, kind, last_ivl, factor, ms);
            }
        }
    }
    (f, decks)
}

#[test]
fn property_tree_node_equals_deck_insights_node() {
    for seed in 0..crate::heavy_cases::scale(25, 5) {
        let (f, decks) = random_fixture(seed);
        for period in [Week, Month] {
            let tree = f.tree(period);
            for node in &tree.nodes {
                let di = f.col.deck_insights(node.deck_id, period, false).unwrap();
                assert_eq!(&di.node, node, "seed {seed} deck {}", node.full_name);
            }
            assert!(tree.nodes.len() <= decks.len());
        }
    }
}

#[test]
fn property_parent_equals_the_direct_union_of_its_subtree() {
    for seed in 0..crate::heavy_cases::scale(25, 5) {
        let (f, _) = random_fixture(seed);
        let tree = f.tree(Week);
        for node in &tree.nodes {
            let ids = f.col.deck_and_child_ids(node.deck_id).unwrap();
            let list = format!(
                "({})",
                ids.iter()
                    .map(|d| d.0.to_string())
                    .collect::<Vec<_>>()
                    .join(",")
            );
            let db = f.col.storage.db();
            let cards: i64 = db
                .query_row(
                    &format!(
                        "SELECT COUNT(*) FROM cards WHERE COALESCE(NULLIF(odid,0),did) IN {list}"
                    ),
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            let time: i64 = db
                .query_row(
                    &format!(
                        "SELECT COALESCE(SUM(r.time),0) FROM revlog r JOIN cards c ON c.id=r.cid \
                         WHERE r.type IN (0,1,2,3) AND r.ease BETWEEN 1 AND 4 \
                         AND COALESCE(NULLIF(c.odid,0),c.did) IN {list}"
                    ),
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            let reviews: i64 = db
                .query_row(
                    &format!(
                        "SELECT COUNT(*) FROM revlog r JOIN cards c ON c.id=r.cid \
                         WHERE r.type IN (0,1,2,3) AND r.ease BETWEEN 1 AND 4 \
                         AND NOT (r.type = 3 AND r.factor = 0) \
                         AND (r.type = 1 OR r.lastIvl >= 1 OR r.lastIvl <= -86400) \
                         AND r.id >= {} \
                         AND COALESCE(NULLIF(c.odid,0),c.did) IN {list}",
                        (f.next_day_at - 7 * DAY) * 1000
                    ),
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(
                i64::from(node.card_count),
                cards,
                "seed {seed} {}",
                node.full_name
            );
            assert_eq!(
                node.time_total_ms as i64, time,
                "seed {seed} {}",
                node.full_name
            );
            assert_eq!(
                i64::from(node.retention.reviews_current),
                reviews,
                "seed {seed} {}",
                node.full_name
            );
        }
    }
}

#[test]
fn golden_node_json() {
    let mut f = Fx::new();
    let d = f.deck("Golden");
    let c = f.review(d, 0, 30);
    f.review(d, -2, 5);
    f.ans(c, 0, 10, 3, 1, 4000);
    f.ans(c, -1, 10, 1, 1, 2000);
    let json = serde_json::to_string(&f.node(d, Week)).unwrap();
    assert_eq!(json, GOLDEN);
}

const GOLDEN: &str = r#"{"deckId":1710084600000,"name":"Golden","fullName":"Golden","parentId":null,"depth":0,"cardCount":2,"retention":{"current":0.5,"previous":null,"deltaPp":null,"target":0.9,"targetIsMixed":false,"reviewsCurrent":2,"reviewsPrevious":0},"mastery":0.5,"dueToday":1,"overdue":1,"forecast7":0,"estMinutesToday":0.05,"avgSecs":3.0,"timeTodayMs":4000,"timeTotalMs":6000,"activeDays":2,"activeDaysPrevious":0}"#;

#[test]
fn file_collection_cache_hits_and_is_invalidated_by_new_answers() {
    // D16: aggregates are cached per (file, col.mod, newest revlog id, day, FSRS, hour).
    let dir = std::env::temp_dir().join(format!("jade-insights-cache-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("collection.db");
    let _ = std::fs::remove_file(&path);
    let mut col = Collection::open(&path, std::sync::Arc::new(FixedClock::at_secs(NOW))).unwrap();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    let deck = col.add_deck("Cached").unwrap().output;
    let timing = col.timing_today().unwrap();
    let today_start = timing.next_day_at.0 - DAY;
    col.storage
        .db()
        .execute(
            "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
             reps, lapses, left, odue, odid, flags, data) \
             VALUES (5, 1, ?1, 0, 0, 0, 2, 2, 100000, 30, 2500, 1, 0, 0, 0, 0, 0, '')",
            [deck.0],
        )
        .unwrap();
    let rev = |col: &Collection, id: i64| {
        col.storage
            .db()
            .execute(
                "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, 5, 0, 3, 1, 1, 2500, 1000, 1)",
                [id],
            )
            .unwrap();
    };
    rev(&col, (today_start + 10) * 1000);
    let first = col.insights_tree(Week).unwrap();
    assert_eq!(col.insights_tree(Week).unwrap(), first); // served from the cache
    assert_eq!(first.nodes[0].time_total_ms, 1000);
    rev(&col, (today_start + 20) * 1000);
    assert_eq!(
        col.insights_tree(Week).unwrap().nodes[0].time_total_ms,
        2000
    );
    col.close().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
}

/// Seeds one review card (id 5) in a fresh in-memory collection.
fn cache_fx() -> (Collection, i64) {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    let deck = col.add_deck("Cached").unwrap().output;
    let today_start = col.timing_today().unwrap().next_day_at.0 - DAY;
    col.storage
        .db()
        .execute(
            "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
             reps, lapses, left, odue, odid, flags, data) \
             VALUES (5, 1, ?1, 0, 0, 0, 2, 2, 100000, 30, 2500, 1, 0, 0, 0, 0, 0, '')",
            [deck.0],
        )
        .unwrap();
    (col, today_start)
}

/// One revlog row written inside an undoable op.
fn answer_op(col: &mut Collection, id: i64) {
    col.transact(crate::Op::AnswerCard, |c| {
        let mut card = c.get_card(crate::ids::CardId(5))?.unwrap();
        card.reps += 1;
        c.update_card(&card)?;
        c.storage.put_revlog(&crate::revlog::RevlogEntry {
            id: crate::ids::RevlogId(id),
            card_id: crate::ids::CardId(5),
            usn: crate::ids::Usn(0),
            button_chosen: 3,
            interval: 1,
            last_interval: 1,
            ease_factor: 2500,
            taken_millis: 1000,
            review_kind: crate::revlog::RevlogReviewKind::Review,
        })?;
        Ok(())
    })
    .unwrap();
}

fn total_ms(col: &Collection) -> u64 {
    col.insights_tree(Week).unwrap().nodes[0].time_total_ms
}

#[test]
fn cache_is_per_collection_hits_and_misses_after_answer_and_undo() {
    let (mut col, start) = cache_fx();
    answer_op(&mut col, (start + 10) * 1000);
    assert_eq!(total_ms(&col), 1000);
    assert!(col.state.insights_cache.is_filled());
    // Hit: a change outside the key (a raw card update) is not seen.
    col.storage
        .db()
        .execute("UPDATE cards SET ivl = 1 WHERE id = 5", [])
        .unwrap();
    let hit = col.insights_tree(Week).unwrap();
    assert_eq!(hit.nodes[0].card_count, 1);
    // Miss after an answer.
    answer_op(&mut col, (start + 20) * 1000);
    assert_eq!(total_ms(&col), 2000);
    // Miss after undo, and after redo.
    col.undo().unwrap();
    assert_eq!(total_ms(&col), 1000);
    col.redo().unwrap();
    assert_eq!(total_ms(&col), 2000);
    // A second collection never sees this one's cache.
    let (other, _) = cache_fx();
    assert!(!other.state.insights_cache.is_filled());
    assert_eq!(total_ms(&other), 0);
    assert_eq!(total_ms(&col), 2000);
}

// ---- DECK-INSIGHTS-PERF: the one-pass median and streaks equal the per-query originals ----

/// Nested decks, a sibling that must not leak in, a filtered deck borrowing a child's card,
/// even and odd answer counts, a streak gap, and (first) no answers today.
fn perf_fixture() -> (Fx, DeckId, DeckId, DeckId) {
    let mut f = Fx::new();
    let a = f.deck("A");
    let ab = f.deck("A::B");
    let z = f.deck("Z");
    let filt = f.deck("Cram");
    let kind = DeckKind::Filtered(FilteredDeck {
        reschedule: true,
        search_terms: Vec::new(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    });
    f.col
        .storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&kind).unwrap(), filt.0],
        )
        .unwrap();
    let ca = f.review(a, 3, 20);
    let cb = f.review(ab, 0, 40);
    let cf = f.raw_card(filt, ab.0, 2, 2, f.today, 30, "");
    let cz = f.review(z, 0, 10);
    for (i, day) in [-40, -30, -9, -8, -7, -5, -4, -2, -1]
        .into_iter()
        .enumerate()
    {
        f.ans(ca, day, 10 + i as i64, 3, 1, 1000 + 700 * i as i64);
    }
    for (i, day) in [-6, -3, -2, -2, -1, -1, -1].into_iter().enumerate() {
        f.ans(
            cb,
            day,
            100 + 7 * i as i64,
            1 + (i as i64 % 4),
            1,
            900 * (i as i64 + 1),
        );
    }
    f.ans(cf, -1, 500, 3, 3, 12_345);
    f.ans(cf, -3, 500, 2, 3, 2_222);
    f.ans(cz, -1, 20, 3, 1, 99_000);
    f.ans(cz, 0, 20, 3, 1, 98_000);
    (f, a, ab, z)
}

fn assert_matches_reference(f: &Fx, d: DeckId, period: InsightsPeriod) {
    let timing = f.col.timing_today().unwrap();
    let subtree: Vec<DeckId> = f.col.deck_and_child_ids(d).unwrap();
    let subtree: Vec<DeckId> = subtree
        .into_iter()
        .filter(|id| !f.col.get_deck(*id).unwrap().unwrap().is_filtered())
        .collect();
    let median = f.col.median_secs(&timing, &subtree, period.days()).unwrap();
    let (s, l) = f.col.deck_streaks(&timing, &subtree).unwrap();
    let with = f.col.deck_insights(d, period, true).unwrap();
    let without = f.col.deck_insights(d, period, false).unwrap();
    assert_eq!(with.median_secs, median, "median, deck {d}, {period:?}");
    assert_eq!(
        (with.streak_days, with.longest_streak_days),
        (Some(s), Some(l)),
        "streaks, deck {d}"
    );
    assert_eq!(without.median_secs, median);
    assert_eq!(
        (without.streak_days, without.longest_streak_days),
        (None, None)
    );
    // Everything but the streak fields is the same either way, and the node equals the
    // whole-collection tree's node (the scoped pass reads the same rows).
    let mut stripped = with.clone();
    stripped.streak_days = None;
    stripped.longest_streak_days = None;
    assert_eq!(stripped, without);
    assert_eq!(with.node, f.node(d, period));
}

#[test]
fn deck_insights_equal_the_reference_queries() {
    let (mut f, a, ab, z) = perf_fixture();
    for period in [Week, Month] {
        for d in [a, ab, z] {
            assert_matches_reference(&f, d, period);
        }
    }
    // Pinned from main before the change (Week window, no answers for A today).
    let di = f.col.deck_insights(a, Week, true).unwrap();
    assert_eq!(di.median_secs, PIN_A_MEDIAN);
    assert_eq!((di.streak_days, di.longest_streak_days), PIN_A_STREAK);
    // Add answers today (an odd one out, then an even count) and recheck.
    let c = f.review(a, 0, 10);
    f.ans(c, 0, 50, 3, 1, 4321);
    for period in [Week, Month] {
        for d in [a, ab, z] {
            assert_matches_reference(&f, d, period);
        }
    }
}
const PIN_A_MEDIAN: Option<f32> = Some(4.5);
const PIN_A_STREAK: (Option<u32>, Option<u32>) = (Some(9), Some(9));

#[test]
fn the_scoped_revlog_pass_seeks_through_ix_revlog_cid() {
    let (f, ..) = perf_fixture();
    // The planner only trusts an index with statistics for a table this small.
    f.col.storage.db().execute_batch("ANALYZE").unwrap();
    let plan = |scoped: bool| -> String {
        let sql = format!(
            "EXPLAIN QUERY PLAN {}",
            super::insights_tree::revlog_pass_sql(scoped)
        );
        let db = f.col.storage.db();
        let mut stmt = db.prepare(&sql).unwrap();
        let n = stmt.parameter_count();
        let params: Vec<rusqlite::types::Value> = (0..n)
            .map(|_| rusqlite::types::Value::Text("[1]".into()))
            .collect();
        let rows = stmt
            .query_map(rusqlite::params_from_iter(params), |r| {
                r.get::<_, String>(3)
            })
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        rows.join(" | ")
    };
    let scoped = plan(true);
    assert!(scoped.contains("ix_revlog_cid"), "plan: {scoped}");
    assert!(
        !plan(false).contains("ix_revlog_cid"),
        "unscoped keeps the scan"
    );
}
