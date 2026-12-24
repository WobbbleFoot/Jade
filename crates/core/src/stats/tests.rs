//! Statistics backend tests (ANALYSIS §22): a fixture with a hand-written revlog and the
//! GraphsData / CardStats it must produce. Times are relative to the study day (rollover 4).

use super::*;
use crate::config::BoolKey;
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype};
use crate::time::FixedClock;
use std::sync::Arc;
use std::sync::atomic::AtomicI64;
use std::sync::atomic::Ordering::SeqCst;

use crate::collection::CollectionBuilder;
use crate::scheduler::fuzz::FuzzMode;
use crate::time::{Clock, TimestampMillis};

const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

struct Fixture {
    col: Collection,
    /// Start of today's study day (secs).
    today_start: i64,
    next_day_at: i64,
    today: i64,
    a: CardId,
    b: CardId,
}

fn exec(col: &Collection, sql: &str, params: impl rusqlite::Params) {
    col.storage.db().execute(sql, params).unwrap();
}

/// Card row: `(id_ms, deck, type, queue, due, ivl, factor, reps, data)`.
#[allow(clippy::too_many_arguments)]
fn card(
    col: &Collection,
    id: i64,
    did: i64,
    ctype: i64,
    queue: i64,
    due: i64,
    ivl: i64,
    factor: i64,
    data: &str,
) {
    exec(
        col,
        "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, \
         lapses, left, odue, odid, flags, data) \
         VALUES (?1, 1, ?2, 0, 0, 0, ?3, ?4, ?5, ?6, ?7, 4, 1, 0, 0, 0, 0, ?8)",
        rusqlite::params![id, did, ctype, queue, due, ivl, factor, data],
    );
}

/// Revlog row: `(secs, card, ease, lastIvl, time_ms, type)`.
fn rev(col: &Collection, secs: i64, cid: CardId, ease: i64, last_ivl: i64, ms: i64, kind: i64) {
    exec(
        col,
        "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
         VALUES (?1, ?2, 0, ?3, 1, ?4, 2500, ?5, ?6)",
        rusqlite::params![secs * 1000, cid.0, ease, last_ivl, ms, kind],
    );
}

/// Revlog row with an explicit `factor` (0 marks cramming in a filtered deck):
/// `(secs, card, ease, lastIvl, type, factor)`, time 1 s.
fn rev_factor(
    col: &Collection,
    secs: i64,
    cid: CardId,
    ease: i64,
    last_ivl: i64,
    kind: i64,
    factor: i64,
) {
    exec(
        col,
        "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
         VALUES (?1, ?2, 0, ?3, 1, ?4, ?5, 1000, ?6)",
        rusqlite::params![secs * 1000, cid.0, ease, last_ivl, factor, kind],
    );
}

impl Fixture {
    fn new() -> Self {
        let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
        // The fixture defines its own "Basic"; drop the stock types (P02.06) to keep names unique.
        col.remove_all_notetypes_for_test().unwrap();
        let nt = Notetype {
            name: "Basic".into(),
            fields: vec![NoteField {
                name: "F".into(),
                ..NoteField::default()
            }],
            templates: vec![CardTemplate {
                name: "Card 1".into(),
                // A front needs a field (template checks on save, ANALYSIS §11.7).
                config: CardTemplateConfig {
                    q_format: "{{F}}".into(),
                    ..CardTemplateConfig::default()
                },
                ..CardTemplate::default()
            }],
            ..Notetype::default()
        };
        let ntid = col.add_notetype(nt).unwrap().output;
        // SM-2 unless a test turns FSRS on (new collections default to FSRS).
        col.set_bool(BoolKey::Fsrs, false).unwrap();
        let other = col.add_deck("Other").unwrap().output;
        let timing = col.timing_today().unwrap();
        let next_day_at = timing.next_day_at.0;
        let today_start = next_day_at - DAY;
        let today = i64::from(timing.days_elapsed);
        exec(
            &col,
            "INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) \
             VALUES (1, 'g', ?1, 0, 0, '', 'x', 'x', 0, 0, '')",
            [ntid.0],
        );
        let at = |day: i64, extra: i64| (today_start + day * DAY + 60) * 1000 + extra;
        let a = CardId(at(-5, 0));
        let b = CardId(at(-5, 1));
        let c = at(-5, 2);
        let d = at(-1, 0);
        let e = at(0, 0);
        let g = at(0, 1);
        // A: mature review due in 2 days; B: young review overdue by a day; C: new;
        // D: suspended review; E: intraday learning due now; G: in "Other".
        card(&col, a.0, 1, 2, 2, today + 2, 30, 2500, "");
        card(&col, b.0, 1, 2, 2, today - 1, 5, 2300, "");
        card(&col, c, 1, 0, 0, 7, 0, 0, "");
        card(&col, d, 1, 2, -1, today, 10, 2500, "");
        card(&col, e, 1, 1, 1, next_day_at - DAY / 2, 0, 0, "");
        card(&col, g, other.0, 2, 2, today, 3, 2500, "");

        rev(&col, today_start + 3600, a, 3, 30, 5000, 1); // mature pass
        rev(&col, today_start + 7200, a, 1, 10, 3000, 1); // young fail
        rev(&col, today_start + 7300, b, 3, -600, 2000, 0); // learning
        rev(&col, today_start - DAY + 100, b, 4, 5, 1000, 1); // yesterday, young pass
        rev(&col, today_start - 10 * DAY, a, 2, -600, 4000, 2); // relearn
        rev(&col, today_start + 8000, a, 0, 30, 0, 4); // manual: ignored
        rev(&col, today_start - 400 * DAY, a, 3, 25, 3000, 1); // long ago, mature pass
        rev(&col, today_start + 9000, CardId(g), 3, 3, 7000, 1); // other deck
        Self {
            col,
            today_start,
            next_day_at,
            today,
            a,
            b,
        }
    }
}

fn bucket(start: f32, count: u32) -> HistogramBucket {
    HistogramBucket { start, count }
}

fn day(day: i32, count: u32) -> DayCount {
    DayCount { day, count }
}

fn cell(passed: u32, failed: u32) -> RetentionCell {
    RetentionCell { passed, failed }
}

#[test]
fn graphs_all_time_for_a_search() {
    let mut f = Fixture::new();
    let g = f.col.graphs("deck:Default", 0).unwrap();
    assert_eq!(
        g.today,
        TodayStats {
            answer_count: 3,
            answer_millis: 10_000,
            correct_count: 2,
            mature_correct: 1,
            mature_count: 1,
            learn_count: 1,
            review_count: 2,
            relearn_count: 0,
            early_review_count: 0,
        }
    );
    assert_eq!(
        g.reviews,
        [
            ReviewDay {
                // Rows at an exact day start: Anki truncates toward zero (reviews.rs:18), so
                // `next_day_at − 401 days` is day −401 and `− 11 days` is day −11.
                day: -401,
                mature: 1,
                mature_millis: 3000,
                ..ReviewDay::default()
            },
            ReviewDay {
                day: -11,
                relearn: 1,
                relearn_millis: 4000,
                ..ReviewDay::default()
            },
            ReviewDay {
                day: -1,
                young: 1,
                young_millis: 1000,
                ..ReviewDay::default()
            },
            ReviewDay {
                day: 0,
                learn: 1,
                learn_millis: 2000,
                young: 1,
                young_millis: 3000,
                mature: 1,
                mature_millis: 5000,
                ..ReviewDay::default()
            },
        ]
    );
    assert_eq!(
        g.card_counts,
        CardCounts {
            new: 1,
            learn: 1,
            relearn: 0,
            young: 1,
            mature: 1,
            suspended: 1,
            buried: 0,
        }
    );
    assert_eq!(
        g.intervals,
        [bucket(5.0, 1), bucket(10.0, 1), bucket(30.0, 1)]
    );
    assert_eq!(g.eases, [bucket(230.0, 1), bucket(250.0, 2)]);
    assert!(g.difficulty.is_empty() && g.stability.is_empty() && g.retrievability.is_empty());

    assert_eq!(g.hours.len(), 24);
    let hour = |h: usize| (g.hours[h].total, g.hours[h].correct);
    // Rollover 4: answers 0/1/2 hours into the study day are at 4, 5 and 6 o'clock.
    assert_eq!(hour(4), (3, 3));
    assert_eq!(hour(5), (1, 1));
    assert_eq!(hour(6), (2, 1));
    assert_eq!(g.hours.iter().map(|h| h.total).sum::<u32>(), 6);

    assert_eq!(
        g.buttons,
        ButtonCounts {
            learning: [0, 1, 1, 0],
            young: [1, 0, 0, 1],
            mature: [0, 0, 2, 0],
        }
    );
    assert_eq!(g.added, [day(-5, 3), day(-1, 1), day(0, 1)]);
    assert_eq!(g.future_due, [day(-1, 1), day(0, 1), day(2, 1)]);
    assert!(g.future_due_has_backlog);

    let t = g.true_retention;
    assert_eq!((t.today.young, t.today.mature), (cell(0, 1), cell(1, 0)));
    assert_eq!(
        (t.yesterday.young, t.yesterday.mature),
        (cell(1, 0), cell(0, 0))
    );
    assert_eq!((t.week.young, t.week.mature), (cell(1, 1), cell(1, 0)));
    assert_eq!(t.month, t.week);
    assert_eq!(t.year, t.week);
    assert_eq!(
        (t.all_time.young, t.all_time.mature),
        (cell(1, 1), cell(2, 0))
    );
    assert!(!g.fsrs);
    assert_eq!(g.rollover_hour, 4);
}

/// A card added exactly on a day start belongs to the day before it: Anki's added day is
/// `ceil((card secs − next_day_start) / 86400)` (rslib/src/stats/graphs/added.rs:9-20), so the
/// first second of today (−86400 s) is day −1, while one second later is day 0
/// (STATS-ADDED-DAY-BOUNDARY).
#[test]
fn added_day_on_a_day_start_is_the_day_before_like_anki() {
    let mut f = Fixture::new();
    let edge = f.col.add_deck("Edge").unwrap().output;
    let ms = |secs: i64| secs * 1000;
    // Today's start → −1, yesterday's start → −2, the next rollover → 0, a second after
    // today's start → 0.
    card(&f.col, ms(f.today_start), edge.0, 0, 0, 1, 0, 0, "");
    card(&f.col, ms(f.today_start - DAY), edge.0, 0, 0, 2, 0, 0, "");
    card(&f.col, ms(f.next_day_at), edge.0, 0, 0, 3, 0, 0, "");
    card(&f.col, ms(f.today_start + 1), edge.0, 0, 0, 4, 0, 0, "");
    let g = f.col.graphs("deck:Edge", 0).unwrap();
    assert_eq!(g.added, [day(-2, 1), day(-1, 1), day(0, 2)]);
}

#[test]
fn days_limit_the_period() {
    let mut f = Fixture::new();
    let g = f.col.graphs("deck:Default", 7).unwrap();
    assert_eq!(g.reviews.iter().map(|d| d.day).collect::<Vec<_>>(), [-1, 0]);
    assert_eq!(g.hours.iter().map(|h| h.total).sum::<u32>(), 4);
    assert_eq!(g.buttons.mature, [0, 0, 1, 0]);
    assert_eq!(g.added, [day(-5, 3), day(-1, 1), day(0, 1)]);
    // True retention reads only the range's revlog, from a day before it, as Anki does
    // (rslib/src/stats/graphs/mod.rs:43-57): the 400-day-old mature pass drops out of all time.
    assert_eq!(g.true_retention.all_time.mature, cell(1, 0));

    let g = f.col.graphs("deck:Default", 2).unwrap();
    assert_eq!(g.added, [day(-1, 1), day(0, 1)]);
    assert_eq!(g.future_due, [day(-1, 1), day(0, 1)]);
}

#[test]
fn empty_search_is_the_whole_collection() {
    let mut f = Fixture::new();
    let g = f.col.graphs("", 0).unwrap();
    assert_eq!(g.today.answer_count, 4);
    assert_eq!(g.card_counts.young, 2);
    let none = f.col.graphs("deck:Other -deck:Other", 0).unwrap();
    assert_eq!(none.today, TodayStats::default());
    assert!(none.reviews.is_empty() && none.future_due.is_empty() && none.added.is_empty());
}

/// PERF-STATS: a search for a fifth of the cards or answers reads the whole tables, one for fewer
/// looks its cards up. Both give the same graphs, without the other cards.
#[test]
fn a_small_part_of_the_collection_gives_the_same_graphs() {
    for fsrs in [false, true] {
        let mut f = Fixture::new();
        f.col.set_bool(BoolKey::Fsrs, fsrs).unwrap();
        exec(
            &f.col,
            r#"UPDATE cards SET data = '{"s":10.0,"d":5.5}' WHERE ivl = 30"#,
            [],
        );
        let whole: Vec<GraphsData> = [0, 7]
            .map(|days| f.col.graphs("deck:Default", days).unwrap())
            .into();
        // Card counts pick the way for `cards`, the cards' reps the way for `revlog`.
        exec(&f.col, "UPDATE cards SET reps = 0", []);
        let other: i64 = f
            .col
            .storage
            .db()
            .query_row("SELECT id FROM decks WHERE name = 'Other'", [], |r| {
                r.get(0)
            })
            .unwrap();
        for i in 0..40 {
            card(&f.col, 1_000 + i, other, 2, 2, f.today, 9, 2100, "");
        }
        let looked_up: Vec<GraphsData> = [0, 7]
            .map(|days| f.col.graphs("deck:Default", days).unwrap())
            .into();
        assert_eq!(looked_up, whole, "fsrs {fsrs}");
        assert_eq!(whole[0].today.answer_count, 3);
        assert_ne!(f.col.graphs("", 0).unwrap(), whole[0]);
    }
}

/// Anki's true-retention row rule (rslib/src/stats/graphs/retention.rs:55-61): a rated,
/// non-cram answer on a card whose previous interval was at least a day. Learn and relearn
/// rows count when `lastIvl` is ≥ 1 day; a non-cram filtered review counts too.
#[test]
fn true_retention_counts_rows_as_anki_does() {
    let mut f = Fixture::new();
    let before = f.col.graphs("deck:Default", 0).unwrap().true_retention;
    let at = f.today_start - 2 * DAY;
    let b = f.b;
    // Counted (Anki's rule).
    rev_factor(&f.col, at + 1, b, 1, 3, 2, 2500); // relearn, lastIvl 3 days: young fail
    rev_factor(&f.col, at + 2, b, 3, -86_400, 2, 2500); // relearn, lastIvl one day (secs)
    rev_factor(&f.col, at + 3, b, 3, -86_400, 0, 2500); // learn, lastIvl one day (secs)
    rev_factor(&f.col, at + 4, b, 1, 30, 3, 2500); // filtered non-cram, mature fail
    rev_factor(&f.col, at + 5, b, 3, 30, 1, 2500); // review control, mature pass
    // Not counted (guards).
    rev_factor(&f.col, at + 6, b, 3, -86_399, 0, 2500); // learn, one second short of a day
    rev_factor(&f.col, at + 7, b, 3, 30, 3, 0); // cram (filtered, factor 0)
    rev_factor(&f.col, at + 8, b, 0, 30, 4, 2500); // manual
    rev_factor(&f.col, at + 9, b, 0, 30, 5, 2500); // rescheduled
    let after = f.col.graphs("deck:Default", 0).unwrap().true_retention;
    // Day -2 sits in the week, month, year and all time; today and yesterday are unchanged.
    let added = |was: TrueRetentionRow| TrueRetentionRow {
        young: cell(was.young.passed + 2, was.young.failed + 1),
        mature: cell(was.mature.passed + 1, was.mature.failed + 1),
    };
    assert_eq!(after.week, added(before.week), "week");
    assert_eq!(after.month, added(before.month), "month");
    assert_eq!(after.year, added(before.year), "year");
    assert_eq!(after.all_time, added(before.all_time), "all time");
    assert_eq!(after.today, before.today, "today");
    assert_eq!(after.yesterday, before.yesterday, "yesterday");
}

/// Structural: the true-retention rows stay inside the counted answers (`ANSWERS`).
#[test]
fn true_retention_rows_keep_the_answers_bound() {
    assert!(graphs::TRUE_RETENTION_ROWS.starts_with(&format!("{} AND ", graphs::ANSWERS)));
}

/// Anki's Today counts a mature answer by `lastIvl` alone, whatever the row kind
/// (rslib/src/stats/graphs/today.rs:29-35).
#[test]
fn today_mature_counts_any_kind_like_anki() {
    let mut f = Fixture::new();
    let a = f.a;
    rev(&f.col, f.today_start + 100, a, 3, 30, 1000, 2); // relearn, lastIvl 30: mature pass
    rev(&f.col, f.today_start + 200, a, 1, 25, 1000, 3); // filtered, lastIvl 25: mature fail
    rev(&f.col, f.today_start + 300, a, 3, 30, 1000, 0); // learn, lastIvl 30: mature pass
    let t = f.col.graphs("deck:Default", 0).unwrap().today;
    // The fixture's one mature review pass, plus the three rows above.
    assert_eq!((t.mature_count, t.mature_correct), (4, 3));
}

/// Anki's Hourly Breakdown skips filtered rows (rslib/src/stats/graphs/hours.rs:32-40).
#[test]
fn hours_skip_filtered_rows_like_anki() {
    let mut f = Fixture::new();
    let a = f.a;
    // Three hours into the study day: 7 o'clock with rollover 4.
    rev(&f.col, f.today_start + 3 * 3600 + 10, a, 3, 30, 1000, 3);
    let g = f.col.graphs("deck:Default", 0).unwrap();
    assert_eq!((g.hours[7].total, g.hours[7].correct), (0, 0));
    assert_eq!(g.hours.iter().map(|h| h.total).sum::<u32>(), 6);
}

/// Anki's Answer Buttons put filtered rows in Learning, whatever `lastIvl`
/// (rslib/src/stats/graphs/buttons.rs:72-76).
#[test]
fn buttons_put_filtered_rows_in_learning_like_anki() {
    let mut f = Fixture::new();
    let a = f.a;
    rev(&f.col, f.today_start + 100, a, 3, 30, 1000, 3); // filtered, Good, lastIvl 30
    rev(&f.col, f.today_start + 200, a, 1, 5, 1000, 3); // filtered, Again, lastIvl 5
    let b = f.col.graphs("deck:Default", 0).unwrap().buttons;
    assert_eq!(
        b,
        ButtonCounts {
            learning: [1, 1, 2, 0],
            young: [1, 0, 0, 1],
            mature: [0, 0, 2, 0],
        }
    );
}

/// With a range, Anki loads the revlog from a day before it (`next_day_at − (days + 1)` days,
/// rslib/src/stats/graphs/mod.rs:43-57, storage/revlog/mod.rs:122-133, 175-180), and true
/// retention sees only those rows (retention.rs:16-45).
#[test]
fn true_retention_window_starts_a_day_before_the_range() {
    let mut f = Fixture::new();
    let b = f.b;
    let start = f.next_day_at - 8 * DAY; // 7-day range: the window opens 8 days back
    rev(&f.col, start, b, 3, 30, 1000, 1); // first second of the window: counted
    rev(&f.col, start - 1, b, 3, 30, 1000, 1); // one second before it: not counted
    let t = f.col.graphs("deck:Default", 7).unwrap().true_retention;
    // Today's mature pass plus the boundary row; the 400-day-old row is out too.
    assert_eq!(t.all_time.mature, cell(2, 0));
    assert_eq!(t.year.mature, cell(2, 0));
    // Day −7 is outside the week (Anki's week is the last 7 days).
    assert_eq!(t.week.mature, cell(1, 0));
    // All time without a range sees every row.
    let all = f.col.graphs("deck:Default", 0).unwrap().true_retention;
    assert_eq!(all.all_time.mature, cell(4, 0));
}

/// Anki's true-retention periods end at the next day start (retention.rs:17-45, 63-64), so a
/// row dated after today (a clock skew or a synced future row) counts nowhere. Today's own
/// stats stay open-ended, as in Anki (today.rs:12-16).
#[test]
fn true_retention_ignores_rows_after_today_like_anki() {
    let mut f = Fixture::new();
    let before = f.col.graphs("deck:Default", 0).unwrap();
    let b = f.b;
    rev(&f.col, f.next_day_at, b, 3, 30, 1000, 1); // first second of tomorrow
    rev(&f.col, f.next_day_at + 5 * DAY, b, 1, 30, 1000, 1); // five days ahead
    let after = f.col.graphs("deck:Default", 0).unwrap();
    assert_eq!(after.true_retention, before.true_retention);
    assert_eq!(
        after.today.answer_count,
        before.today.answer_count + 2,
        "Today stays open-ended"
    );
}

/// A foreign or damaged file can hold NULL in `lastIvl` (our schema and Anki's say NOT NULL,
/// so the test rebuilds `revlog` without the constraint to model that file). The row reads as
/// young (`COALESCE(lastIvl, 0)`, as the insights tree does) and must not fail the graphs.
#[test]
fn a_null_last_interval_row_does_not_fail_graphs() {
    let mut f = Fixture::new();
    f.col
        .storage
        .db()
        .execute_batch(
            "ALTER TABLE revlog RENAME TO revlog_strict; \
             CREATE TABLE revlog (id integer PRIMARY KEY, cid integer NOT NULL, \
               usn integer NOT NULL, ease integer NOT NULL, ivl integer NOT NULL, \
               lastIvl integer, factor integer NOT NULL, time integer NOT NULL, \
               type integer NOT NULL); \
             INSERT INTO revlog SELECT * FROM revlog_strict; \
             DROP TABLE revlog_strict; \
             CREATE INDEX ix_revlog_usn ON revlog (usn); \
             CREATE INDEX ix_revlog_cid ON revlog (cid);",
        )
        .unwrap();
    let before = f.col.graphs("deck:Default", 0).unwrap();
    exec(
        &f.col,
        "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
         VALUES (?1, ?2, 0, 3, 1, NULL, 2500, 1000, 1)",
        rusqlite::params![(f.today_start + 500) * 1000, f.b.0],
    );
    let g = f.col.graphs("deck:Default", 0).unwrap();
    let today = |g: &GraphsData| g.reviews.iter().find(|d| d.day == 0).unwrap().young;
    assert_eq!(today(&g), today(&before) + 1);
    assert_eq!(
        g.true_retention.today.young,
        cell(
            before.true_retention.today.young.passed + 1,
            before.true_retention.today.young.failed
        )
    );
    // Today skips it in the mature totals (TOTAL ignores NULL); Buttons put it in Young.
    assert_eq!(
        (g.today.mature_count, g.today.mature_correct),
        (before.today.mature_count, before.today.mature_correct)
    );
    assert_eq!(g.today.answer_count, before.today.answer_count + 1);
    let mut young = before.buttons.young;
    young[2] += 1;
    assert_eq!(g.buttons.young, young);
    assert_eq!(g.buttons.mature, before.buttons.mature);
    assert_eq!(g.buttons.learning, before.buttons.learning);
}

#[test]
fn fsrs_histograms_replace_ease() {
    let mut f = Fixture::new();
    let lrt = NOW - 10 * DAY;
    // HOOK-FSRS: enabling FSRS recomputes memory states from revlog (as Anki
    // does), so enable it BEFORE writing the stored card data under test.
    f.col.set_bool(BoolKey::Fsrs, true).unwrap();
    exec(
        &f.col,
        "UPDATE cards SET data = ?1 WHERE id = ?2",
        rusqlite::params![format!(r#"{{"s":10.0,"d":5.5,"lrt":{lrt}}}"#), f.a.0],
    );
    // HOOK-FSRS: enabling FSRS recomputes all cards with revlog; scope to f.a so the stored-state histogram stays deterministic
    let g = f.col.graphs(&format!("cid:{}", f.a.0), 0).unwrap();
    assert!(g.fsrs && g.eases.is_empty());
    assert_eq!(g.difficulty, [bucket(50.0, 1)]);
    assert_eq!(g.stability, [bucket(10.0, 1)]);
    // Elapsed = stability → R = 90 %.
    assert_eq!(g.retrievability, [bucket(90.0, 1)]);
}

#[test]
fn card_stats_for_a_review_card() {
    let mut f = Fixture::new();
    let s = f.col.card_stats(f.a).unwrap();
    assert_eq!(s.card_id, f.a);
    assert_eq!(s.deck, "Default");
    assert_eq!(
        (s.notetype.as_str(), s.template.as_str()),
        ("Basic", "Card 1")
    );
    assert_eq!(s.added, TimestampSecs(f.a.0 / 1000));
    assert_eq!(s.revlog.len(), 5);
    assert!(s.revlog.windows(2).all(|w| w[0].id.0 > w[1].id.0));
    assert_eq!(
        s.first_review,
        Some(TimestampSecs(f.today_start - 400 * DAY))
    );
    assert_eq!(s.latest_review, Some(TimestampSecs(f.today_start + 7200)));
    assert_eq!((s.total_millis, s.average_millis), (15_000, 3750));
    assert_eq!(s.due_date, Some(TimestampSecs(f.next_day_at + DAY)));
    assert_eq!(s.due_position, None);
    assert_eq!(
        (s.interval_days, s.ease, s.reviews, s.lapses),
        (30, 2500, 4, 1)
    );
    assert_eq!(s.memory_state, None);
    assert_eq!((s.retrievability, s.desired_retention), (None, None));
    assert_eq!(s.custom_data, "");
    let _ = f.today;
}

#[test]
fn card_stats_new_learning_and_fsrs() {
    let mut f = Fixture::new();
    let new_id = CardId(f.b.0 + 1);
    let s = f.col.card_stats(new_id).unwrap();
    assert_eq!((s.due_date, s.due_position), (None, Some(7)));
    assert!(s.revlog.is_empty() && s.first_review.is_none());

    let learn_id = CardId((f.today_start + 60) * 1000);
    let s = f.col.card_stats(learn_id).unwrap();
    assert_eq!(s.due_date, Some(TimestampSecs(f.next_day_at - DAY / 2)));

    // HOOK-FSRS: enabling FSRS recomputes memory states from revlog (as Anki
    // does), so enable it BEFORE writing the stored card data under test.
    f.col.set_bool(BoolKey::Fsrs, true).unwrap();
    exec(
        &f.col,
        "UPDATE cards SET data = ?1 WHERE id = ?2",
        rusqlite::params![
            format!(
                r#"{{"s":10.0,"d":5.5,"dr":0.85,"lrt":{},"cd":"{{}}"}}"#,
                NOW - 10 * DAY
            ),
            f.a.0
        ],
    );
    let s = f.col.card_stats(f.a).unwrap();
    assert_eq!(
        s.memory_state,
        Some(FsrsMemoryState {
            stability: 10.0,
            difficulty: 5.5
        })
    );
    assert!((s.retrievability.unwrap() - 0.9).abs() < 1e-4);
    assert_eq!(s.desired_retention, Some(0.85));
}

#[test]
fn card_stats_unknown_card() {
    let mut f = Fixture::new();
    assert!(f.col.card_stats(CardId(1)).is_err());
}

// ---- today_date: the study day's calendar date, from core (DAY-FROM-CORE, ANALYSIS §4) ----

/// A clock in a real time zone: `local_offset_mins_at` reads the zone's offset at each instant,
/// as `SystemClock` does (timing.rs `zone_west`).
#[derive(Debug)]
struct ZoneClock {
    now: AtomicI64,
    tz: jiff::tz::TimeZone,
}

impl Clock for ZoneClock {
    fn now_millis(&self) -> TimestampMillis {
        TimestampSecs(self.now.load(SeqCst)).as_millis()
    }

    fn local_offset_mins_at(&self, stamp: TimestampSecs) -> i32 {
        let ts = jiff::Timestamp::from_second(stamp.0).unwrap();
        -self.tz.to_offset(ts).seconds() / 60
    }
}

impl ZoneClock {
    fn set(&self, rfc3339: &str) {
        self.now.store(instant(rfc3339), SeqCst);
    }
}

/// Seconds of an RFC 3339 instant with an explicit offset.
fn instant(rfc3339: &str) -> i64 {
    rfc3339.parse::<jiff::Timestamp>().unwrap().as_second()
}

/// A collection created at `created` in `zone` (crt = that day's 04:00 local, rollover 4).
fn zone_collection(zone: &str, created: &str) -> (Collection, Arc<ZoneClock>) {
    let clock = Arc::new(ZoneClock {
        now: AtomicI64::new(instant(created)),
        tz: jiff::tz::TimeZone::get(zone).unwrap(),
    });
    let col = CollectionBuilder::in_memory()
        .clock(clock.clone())
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap();
    (col, clock)
}

/// The DST table (rollover 4, America/New_York): `today_date` is the local date on which the
/// current study day began, so it changes at 04:00 local, not at midnight, on both DST days.
#[test]
fn today_date_across_new_york_dst_changes() {
    let (mut col, clock) = zone_collection("America/New_York", "2024-01-01T12:00:00-05:00");
    let cases = [
        // Spring forward, 2024-03-10 02:00 EST -> 03:00 EDT.
        ("2024-03-10T03:59:59-04:00", "2024-03-09"),
        ("2024-03-10T04:30:00-04:00", "2024-03-10"),
        // Fall back, 2024-11-03 02:00 EDT -> 01:00 EST.
        ("2024-11-03T03:30:00-05:00", "2024-11-02"),
        ("2024-11-03T04:00:00-05:00", "2024-11-03"),
        // Anki's fixed offset at now: at the first 01:30 (EDT) the day still began on Nov 2.
        ("2024-11-03T01:30:00-04:00", "2024-11-02"),
        // An ordinary day, before and after the rollover.
        ("2024-06-15T03:00:00-04:00", "2024-06-14"),
        ("2024-06-15T23:59:59-04:00", "2024-06-15"),
    ];
    for (now, expected) in cases {
        clock.set(now);
        assert_eq!(col.graphs("", 0).unwrap().today_date, expected, "at {now}");
    }
}

/// ANALYSIS §4: `today_date` advances exactly when `days_elapsed` does (Anki's cutoff,
/// anki-ref rslib/src/scheduler/timing.rs:27-77), here across Sydney's 2024-04-07 change
/// (03:00 AEDT -> 02:00 AEST), in 15-minute steps.
#[test]
fn today_date_advances_with_days_elapsed_across_sydney_dst() {
    let (mut col, clock) = zone_collection("Australia/Sydney", "2024-01-01T12:00:00+11:00");
    let start = instant("2024-04-05T12:00:00+11:00");
    clock.now.store(start, SeqCst);
    let date_now = |col: &mut Collection| -> jiff::civil::Date {
        col.graphs("", 0).unwrap().today_date.parse().unwrap()
    };
    let mut prev_day = col.timing_today().unwrap().days_elapsed;
    let mut prev_date = date_now(&mut col);
    assert_eq!(prev_date.to_string(), "2024-04-05");
    for step in 1..=(4 * 96) {
        clock.now.store(start + step * 900, SeqCst);
        let day = col.timing_today().unwrap().days_elapsed;
        let date = date_now(&mut col);
        if day == prev_day {
            assert_eq!(date, prev_date, "step {step}");
        } else {
            assert_eq!(day, prev_day + 1, "step {step}");
            assert_eq!(date, prev_date.tomorrow().unwrap(), "step {step}");
        }
        (prev_day, prev_date) = (day, date);
    }
    assert_eq!(prev_date.to_string(), "2024-04-09");
}

// STATS-GRAPHS-PARITY-b: the card graphs (ANALYSIS §22 "RULE (Stats graphs, cards)").

/// Ids for extra cards, clear of the fixture's (which are a minute into a day).
fn extra_id(f: &Fixture, n: i64) -> i64 {
    f.today_start * 1000 + 500 + n
}

/// Anki's Review Intervals count review *and* relearning cards
/// (rslib/src/stats/graphs/intervals.rs:12-18).
#[test]
fn intervals_include_relearning_cards_like_anki() {
    let mut f = Fixture::new();
    let id = extra_id(&f, 1);
    card(&f.col, id, 1, 3, 1, f.next_day_at - 60, 7, 2100, "");
    let g = f.col.graphs("deck:Default", 0).unwrap();
    assert_eq!(
        g.intervals,
        [
            bucket(5.0, 1),
            bucket(7.0, 1),
            bucket(10.0, 1),
            bucket(30.0, 1)
        ]
    );
}

/// Anki's Ease graph counts review and relearning cards without a memory state; a card with
/// both `s` and `d` goes to Difficulty instead (rslib/src/stats/graphs/eases.rs:16-30,
/// storage/card/data.rs:81-91).
#[test]
fn ease_counts_relearning_and_skips_memory_state_cards_like_anki() {
    let mut f = Fixture::new();
    let id = extra_id(&f, 1);
    card(&f.col, id, 1, 3, 1, f.next_day_at - 60, 7, 2100, "");
    // A has a memory state: out of Ease. D has only `s`: no memory state, still counted.
    exec(
        &f.col,
        "UPDATE cards SET data = ?1 WHERE id = ?2",
        rusqlite::params![r#"{"s":3.0,"d":5.0}"#, f.a.0],
    );
    exec(
        &f.col,
        "UPDATE cards SET data = ?1 WHERE queue = -1",
        [r#"{"s":3.0}"#],
    );
    let g = f.col.graphs("deck:Default", 0).unwrap();
    assert_eq!(
        g.eases,
        [bucket(210.0, 1), bucket(230.0, 1), bucket(250.0, 1)]
    );
}

/// FSRS mode: Anki's Difficulty, Stability and Retrievability count every card with a memory
/// state, whatever its type (eases.rs:16-22, intervals.rs:23-34, retrievability.rs:25-46).
#[test]
fn fsrs_histograms_count_every_card_with_a_memory_state_like_anki() {
    let mut f = Fixture::new();
    f.col.set_bool(BoolKey::Fsrs, true).unwrap();
    let lrt = NOW - 10 * DAY;
    let data = format!(r#"{{"s":10.0,"d":5.5,"lrt":{lrt}}}"#);
    let (learn, relearn, new) = (extra_id(&f, 1), extra_id(&f, 2), extra_id(&f, 3));
    card(&f.col, learn, 1, 1, 1, f.next_day_at - 60, 0, 0, &data);
    card(&f.col, relearn, 1, 3, 1, f.next_day_at - 60, 3, 2500, &data);
    card(&f.col, new, 1, 0, 0, 9, 0, 0, &data);
    let g = f
        .col
        .graphs(&format!("cid:{learn},{relearn},{new}"), 0)
        .unwrap();
    assert_eq!(g.difficulty, [bucket(50.0, 3)]);
    assert_eq!(g.stability, [bucket(10.0, 3)]);
    assert_eq!(g.retrievability.iter().map(|b| b.count).sum::<u32>(), 3);
}

/// Anki bins difficulty and retrievability percents by flooring, with 100 % in the 99 bin
/// (eases.rs:18-21, 88-95; retrievability.rs:38-41); stability rounds (intervals.rs:29).
#[test]
fn fsrs_percent_bins_floor_like_anki() {
    let mut f = Fixture::new();
    f.col.set_bool(BoolKey::Fsrs, true).unwrap();
    let lrt = NOW - 10 * DAY;
    // (5.554 − 1) / 9 = 50.6 %: bin 50 (rounding said 51). d = 10 is 100 %: bin 99.
    let (x, y) = (extra_id(&f, 1), extra_id(&f, 2));
    let data = |s: f32, d: f32| format!(r#"{{"s":{s},"d":{d},"lrt":{lrt}}}"#);
    card(
        &f.col,
        x,
        1,
        2,
        2,
        f.today + 1,
        11,
        2500,
        &data(10.6, 5.554),
    );
    card(&f.col, y, 1, 2, 2, f.today + 1, 11, 2500, &data(10.4, 10.0));
    let g = f.col.graphs(&format!("cid:{x},{y}"), 0).unwrap();
    assert_eq!(g.difficulty, [bucket(50.0, 1), bucket(99.0, 1)]);
    assert_eq!(g.stability, [bucket(10.0, 1), bucket(11.0, 1)]);
}

/// Anki's own cases (rslib/src/stats/graphs/eases.rs:101-109), plus the 1-wide bins it uses.
#[test]
fn percent_to_bin_matches_anki() {
    use super::graphs::percent_to_bin;
    assert_eq!(percent_to_bin(0.0, 5), 0);
    assert_eq!(percent_to_bin(4.9, 5), 0);
    assert_eq!(percent_to_bin(5.0, 5), 5);
    assert_eq!(percent_to_bin(9.9, 5), 5);
    assert_eq!(percent_to_bin(99.9, 5), 95);
    assert_eq!(percent_to_bin(100.0, 5), 95);
    assert_eq!(percent_to_bin(50.6, 1), 50);
    assert_eq!(percent_to_bin(99.99, 1), 99);
    assert_eq!(percent_to_bin(100.0, 1), 99);
}

/// Anki's Future Due (rslib/src/stats/graphs/future_due.rs:18-41): skips new and suspended
/// cards, keeps a buried card unless it is due today or earlier, reads the home due of a
/// filtered card, and turns a timestamp due into days by truncating `(due − next_day_at)`.
#[test]
fn future_due_matches_anki_for_buried_and_timestamp_dues() {
    let mut f = Fixture::new();
    let ids: Vec<i64> = (1..=5).map(|n| extra_id(&f, n)).collect();
    let nda = f.next_day_at;
    // 1. Buried review due in 3 days: counted on day 3.
    card(&f.col, ids[0], 1, 2, -3, f.today + 3, 5, 2500, "");
    // 2. Buried review due today: left out.
    card(&f.col, ids[1], 1, 2, -2, f.today, 5, 2500, "");
    // 3. Learning due an hour after the next day start: day 0 (truncated), not 1.
    card(&f.col, ids[2], 1, 1, 1, nda + 3600, 0, 0, "");
    // 4. Relearning due exactly a day before the next day start: day −1, not 0.
    card(&f.col, ids[3], 1, 3, 1, nda - DAY, 2, 2500, "");
    // 5. Previewed in a filtered deck (queue 4, timestamp due): its home due, day 5.
    card(&f.col, ids[4], 1, 2, 4, nda + 600, 5, 2500, "");
    exec(
        &f.col,
        "UPDATE cards SET odid = 2, odue = ?1 WHERE id = ?2",
        rusqlite::params![f.today + 5, ids[4]],
    );
    let search = format!(
        "cid:{}",
        ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",")
    );
    let g = f.col.graphs(&search, 0).unwrap();
    assert_eq!(g.future_due, [day(-1, 1), day(0, 1), day(3, 1), day(5, 1)]);
    assert!(g.future_due_has_backlog);
}

/// Anki's Today, Hourly Breakdown and Reviews filter rows on their kind only, so a review row
/// with no button (ease 0) still counts (today.rs:17-22, hours.rs:33-40, reviews.rs:13-17);
/// Answer Buttons also need a button 1–4 (buttons.rs:36-38, 86-92).
#[test]
fn today_hours_and_reviews_count_rows_without_a_button_like_anki() {
    let mut f = Fixture::new();
    let before = f.col.graphs("deck:Default", 0).unwrap();
    let a = f.a;
    // A review row with ease 0, three hours into the day (7 o'clock with rollover 4).
    rev(&f.col, f.today_start + 3 * 3600 + 10, a, 0, 30, 1000, 1);
    let g = f.col.graphs("deck:Default", 0).unwrap();
    let (t, t0) = (&g.today, &before.today);
    assert_eq!(t.answer_count, t0.answer_count + 1);
    assert_eq!(t.review_count, t0.review_count + 1);
    assert_eq!(t.correct_count, t0.correct_count);
    assert_eq!(t.mature_count, t0.mature_count + 1);
    assert_eq!((g.hours[7].total, g.hours[7].correct), (1, 0));
    let mature = |g: &GraphsData| g.reviews.iter().find(|d| d.day == 0).unwrap().mature;
    assert_eq!(mature(&g), mature(&before) + 1);
    assert_eq!(g.buttons, before.buttons);
}

/// Reviews, Hourly Breakdown and Answer Buttons in a range of `days` start exactly
/// `days` × 86400 s before the next day start: Anki's Hours and Buttons buckets skip a row
/// only when it is earlier than that stamp (hours.rs:44-49, buttons.rs:41-45). Reviews has its
/// own window (`reviews_month_window_like_anki`).
#[test]
fn hours_and_buttons_window_starts_days_before_the_next_day() {
    let mut f = Fixture::new();
    let before = f.col.graphs("deck:Default", 30).unwrap();
    let start = f.next_day_at - 30 * DAY;
    let b = f.b;
    rev(&f.col, start, b, 3, 5, 1000, 1); // first second of the range: counted
    rev(&f.col, start - 1, b, 3, 5, 1000, 1); // one second before: not counted
    let g = f.col.graphs("deck:Default", 30).unwrap();
    let total = |g: &GraphsData| g.hours.iter().map(|h| h.total).sum::<u32>();
    assert_eq!(total(&g), total(&before) + 1);
    let mut young = before.buttons.young;
    young[2] += 1;
    assert_eq!(g.buttons.young, young);
}

/// Anki's Reviews day is `(secs − next_day_at) / 86400` truncated toward zero
/// (rslib/src/stats/graphs/reviews.rs:18): a row at exactly the start of today is day −1, and
/// a row just after the next day start (clock skew) is day 0.
#[test]
fn reviews_day_truncates_like_anki() {
    let mut f = Fixture::new();
    let before = f.col.graphs("deck:Default", 0).unwrap();
    let b = f.b;
    rev(&f.col, f.next_day_at - DAY, b, 3, 5, 1000, 1);
    rev(&f.col, f.next_day_at + 10, b, 3, 5, 1000, 1);
    let g = f.col.graphs("deck:Default", 0).unwrap();
    let young = |g: &GraphsData, day: i32| {
        g.reviews
            .iter()
            .find(|d| d.day == day)
            .map_or(0, |d| d.young)
    };
    assert_eq!(young(&g, -1), young(&before, -1) + 1);
    assert_eq!(young(&g, 0), young(&before, 0) + 1);
    assert_eq!(g.reviews.iter().map(|d| d.day).max(), Some(0));
}

/// Anki's month Reviews: the revlog loads from `next_day_at − 31 days` (L4) and the graph
/// starts at day −30 (ts/routes/graphs/reviews.ts:97-100), so a row a second before
/// `next_day_at − 30 days` is day −30 and shows; a row at `next_day_at − 31 days` is day −31
/// and does not.
#[test]
fn reviews_month_window_like_anki() {
    let mut f = Fixture::new();
    let b = f.b;
    let month = f.next_day_at - 30 * DAY;
    rev(&f.col, month, b, 3, 5, 1000, 1); // day −30
    rev(&f.col, month - 1, b, 3, 5, 1000, 1); // day −30
    rev(&f.col, f.next_day_at - 31 * DAY, b, 3, 5, 1000, 1); // day −31: left out
    let g = f.col.graphs("deck:Default", 30).unwrap();
    let first = g.reviews.first().unwrap();
    assert_eq!((first.day, first.young), (-30, 2));
}

/// A `cards.data` that is not text is no memory state, as Anki's `CardData` FromSql
/// (storage/card/data.rs:115-123); it must not fail the graphs. A blob, since the column's
/// TEXT affinity would turn an integer 0 into the text "0".
#[test]
fn fsrs_graphs_read_non_text_card_data_as_no_memory_state() {
    let mut f = Fixture::new();
    f.col.set_bool(BoolKey::Fsrs, true).unwrap();
    let id = extra_id(&f, 1);
    card(&f.col, id, 1, 0, 0, 9, 0, 0, "");
    exec(
        &f.col,
        r#"UPDATE cards SET data = CAST('{"s":10.0,"d":5.5}' AS BLOB) WHERE id = ?1"#,
        [id],
    );
    let g = f.col.graphs(&format!("cid:{id}"), 0).unwrap();
    assert!(g.difficulty.is_empty() && g.stability.is_empty() && g.retrievability.is_empty());
}

/// Ease leaves out exactly the cards `CardData::memory_state` sees: `s = 1e39` is infinite as
/// `f32`, so it is no memory state and the card stays in Ease.
#[test]
fn ease_uses_the_same_memory_state_check_as_fsrs() {
    let mut f = Fixture::new();
    exec(
        &f.col,
        "UPDATE cards SET data = ?1 WHERE id = ?2",
        rusqlite::params![r#"{"s":1e39,"d":5}"#, f.a.0],
    );
    let g = f.col.graphs("deck:Default", 0).unwrap();
    assert_eq!(g.eases, [bucket(230.0, 1), bucket(250.0, 2)]);
}

/// Anki's hour is the local clock hour of the review (hours.rs:42, at today's offset); Jade's
/// hours since the rollover plus the rollover hour give the same, also at a half-hour offset.
#[test]
fn hours_use_the_local_clock_hour_at_a_half_hour_offset() {
    let (mut col, _clock) = zone_collection("Asia/Kolkata", "2024-03-10T12:00:00+05:30");
    let at = instant("2024-03-10T10:15:00+05:30");
    rev(&col, at, CardId(1), 3, 5, 1000, 1);
    let g = col.graphs("", 0).unwrap();
    assert_eq!(g.rollover_hour, 4);
    assert_eq!((g.hours[10].total, g.hours[10].correct), (1, 1));
    assert_eq!(g.hours.iter().map(|h| h.total).sum::<u32>(), 1);
}

/// STATS-ADDED-SPAN: a new card in Default added a minute into day `day` (Anki's added day is
/// `ceil((secs − next_day_at) / 86400)`, rslib/src/stats/graphs/added.rs:9-20, so it is `day`).
fn added_card(f: &Fixture, day: i64, n: i64) {
    let id = (f.today_start + day * DAY + 60) * 1000 + 100 + n;
    card(&f.col, id, 1, 0, 0, 7, 0, 0, "");
}

/// Days of the Added graph for a `days` range, with cards added on days −32, −31, −30, −91,
/// −90, −366 and −365 besides the fixture's (−5, −1 and 0).
fn added_days_in_range(days: u32) -> Vec<i32> {
    let mut f = Fixture::new();
    for (n, d) in [-32, -31, -30, -91, -90, -366, -365]
        .into_iter()
        .enumerate()
    {
        added_card(&f, d, n as i64);
    }
    let g = f.col.graphs("deck:Default", days).unwrap();
    g.added.iter().map(|d| d.day).collect()
}

/// Anki's Added graph starts at day −31 for a month (ts/routes/graphs/added.ts:53-54) and bins
/// over `[xMin, 1]` (:66-75), so a card added on day −31 shows and one on day −32 doesn't.
#[test]
fn added_month_starts_at_day_minus_31_like_anki() {
    assert_eq!(added_days_in_range(30), [-31, -30, -5, -1, 0]);
}

/// Three months start at day −90 (added.ts:56-57).
#[test]
fn added_three_months_start_at_day_minus_90_like_anki() {
    assert_eq!(added_days_in_range(90), [-90, -32, -31, -30, -5, -1, 0]);
}

/// A year starts at day −365 (added.ts:59-60).
#[test]
fn added_year_starts_at_day_minus_365_like_anki() {
    assert_eq!(
        added_days_in_range(365),
        [-365, -91, -90, -32, -31, -30, -5, -1, 0]
    );
}

/// Today is day 0: a card added a second before the next day start is day 0, and a card
/// added a minute into today too (guard).
#[test]
fn added_today_is_day_zero() {
    let mut f = Fixture::new();
    card(&f.col, (f.next_day_at - 1) * 1000, 1, 0, 0, 7, 0, 0, "");
    let g = f.col.graphs("deck:Default", 30).unwrap();
    assert_eq!(g.added.last(), Some(&day(0, 2)));
}

/// All time keeps every day from the oldest card on: no −29 (or other) floor, as Anki's
/// `xMin = min(keys)` (added.ts:62-63).
#[test]
fn added_all_time_starts_at_the_oldest_card() {
    let mut f = Fixture::new();
    added_card(&f, -1000, 0);
    let g = f.col.graphs("deck:Default", 0).unwrap();
    assert_eq!(g.added, [day(-1000, 1), day(-5, 3), day(-1, 1), day(0, 1)]);
}
