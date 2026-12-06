//! DBCHECK-REVLOG-FIXPROPS: Check Database repairs revlog properties, as Anki 26.09.4.
//!
//! Anki's `check_revlog` (rslib/src/dbcheck.rs:421-428) runs
//! `storage/revlog/fix_props.sql:1-22`: `ivl` and `lastIvl` are rounded and clamped to i32,
//! `time` to `0..=i32::MAX`, and a `type = 0` row with `time = 0 AND ease = 0` becomes type 5
//! (Rescheduled); every CASE reads the old values. `usn` and `mod` are left alone; a fix marks
//! the schema modified and is reported (`revlog_properties_invalid`, dbcheck.rs:94-95). Anki's
//! own test: dbcheck.rs:547-568.

use rusqlite::types::Value;

use super::{check, exec, int, problem, setup};
use crate::collection::Collection;
use crate::error::AppErrorKind;
use crate::ops::Op;
use crate::progress::{CancellationToken, JobContext};
use crate::storage::Table;

/// The report key (`keys::REVLOG_PROPERTIES_FIXED`).
const KEY: &str = "dbcheck.revlogPropertiesFixed";

/// `(ivl, lastIvl, time, type)` of revlog row `id`, read as SQLite's own text so a real
/// `1.5` and an integer `2` stay distinguishable.
fn row(col: &Collection, id: i64) -> (String, String, String, String) {
    col.storage
        .db()
        .query_row(
            "SELECT quote(ivl), quote(lastIvl), quote(time), quote(type) FROM revlog WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
}

fn strs(v: (&str, &str, &str, &str)) -> (String, String, String, String) {
    (v.0.into(), v.1.into(), v.2.into(), v.3.into())
}

/// Inserts `(id, cid, usn, ease, ivl, lastIvl, factor, time, type)` verbatim.
fn insert(col: &Collection, values: &str) {
    exec(
        col,
        &format!(
            "INSERT INTO revlog (id,cid,usn,ease,ivl,lastIvl,factor,time,type) VALUES ({values})"
        ),
    );
}

#[test]
fn anki_case_real_intervals_are_rounded() {
    let (mut col, _, _) = setup();
    insert(&col, "1,0,0,0,1.5,1.5,0,0,0");
    let out = check(&mut col);
    assert_eq!(problem(&out, KEY), 1, "{:?}", out.problems);
    // Anki: `select ivl = lastIvl = 1 from revlog`. round(1.5) = 2; type 0 with time 0 and
    // ease 0 becomes 5.
    assert_eq!(row(&col, 1), strs(("2", "2", "0", "5")));
}

#[test]
fn integral_type_zero_row_without_time_or_ease_becomes_rescheduled() {
    let (mut col, _, _) = setup();
    insert(&col, "1,0,0,0,3,1,2500,0,0");
    let out = check(&mut col);
    assert_eq!(problem(&out, KEY), 1, "{:?}", out.problems);
    assert_eq!(row(&col, 1), strs(("3", "1", "0", "5")));
}

#[test]
fn valid_rows_are_left_alone() {
    let (mut col, _, _) = setup();
    // A learning answer (ease 3), a type-0 row with time, a manual row, a rescheduled row.
    insert(&col, "1,0,0,3,1,0,0,5000,0");
    insert(&col, "2,0,0,0,0,0,0,10,0");
    insert(&col, "3,0,0,0,0,0,0,0,4");
    insert(&col, "4,0,0,0,7,3,2500,0,5");
    let before: Vec<_> = (1..=4).map(|id| row(&col, id)).collect();
    let out = check(&mut col);
    assert_eq!(problem(&out, KEY), 0, "{:?}", out.problems);
    let after: Vec<_> = (1..=4).map(|id| row(&col, id)).collect();
    assert_eq!(before, after);
}

#[test]
fn out_of_range_values_are_clamped() {
    let (mut col, _, _) = setup();
    insert(&col, "1,0,0,3,9999999999,-9999999999,0,-5,1");
    insert(&col, "2,0,0,3,-9999999999,9999999999,0,9999999999,2");
    let out = check(&mut col);
    assert_eq!(problem(&out, KEY), 2, "{:?}", out.problems);
    assert_eq!(row(&col, 1), strs(("2147483647", "-2147483648", "0", "1")));
    assert_eq!(
        row(&col, 2),
        strs(("-2147483648", "2147483647", "2147483647", "2"))
    );
}

#[test]
fn type_case_reads_the_old_time() {
    let (mut col, _, _) = setup();
    // time 0.3 rounds to 0, but the CASE sees the old 0.3: the row stays type 0.
    insert(&col, "1,0,0,0,1,1,0,0.3,0");
    let out = check(&mut col);
    assert_eq!(problem(&out, KEY), 1, "{:?}", out.problems);
    assert_eq!(row(&col, 1), strs(("1", "1", "0", "0")));
}

#[test]
fn other_columns_are_untouched_and_the_schema_is_marked_modified() {
    let (mut col, _, _) = setup();
    insert(&col, "1,77,42,0,1.5,0.4,2500,0,0");
    exec(&col, "UPDATE col SET scm = 1");
    check(&mut col);
    assert_eq!(
        int(
            &col,
            "SELECT cid * 1000000 + usn * 1000 + ease FROM revlog WHERE id = 1"
        ),
        77_042_000
    );
    assert_eq!(int(&col, "SELECT factor FROM revlog WHERE id = 1"), 2500);
    assert_ne!(int(&col, "SELECT scm FROM col"), 1);
}

#[test]
fn clean_revlog_reports_nothing_and_keeps_the_schema() {
    let (mut col, _, _) = setup();
    insert(&col, "1,0,0,3,1,0,2500,5000,1");
    exec(&col, "UPDATE col SET scm = 1");
    let out = check(&mut col);
    assert_eq!(problem(&out, KEY), 0, "{:?}", out.problems);
    assert_eq!(int(&col, "SELECT scm FROM col"), 1);
}

#[test]
fn revlog_fix_is_undoable() {
    let (mut col, _, _) = setup();
    insert(&col, "1,0,0,0,1.5,1.5,0,0,0");
    let broken = row(&col, 1);
    check(&mut col);
    let fixed = row(&col, 1);
    assert_eq!(fixed, strs(("2", "2", "0", "5")));
    assert_eq!(col.undo().unwrap().op, Op::CheckDatabase);
    assert_eq!(row(&col, 1), broken);
    col.redo().unwrap();
    assert_eq!(row(&col, 1), fixed);
}

#[test]
fn a_rescheduled_row_no_longer_counts_as_an_answer_today() {
    let (mut col, _, _) = setup();
    let cid = int(&col, "SELECT id FROM cards LIMIT 1");
    // An entry from now: type 0 (learning) with no button and no time.
    insert(&col, &format!("{},{cid},0,0,0,0,0,0,0", super::NOW * 1000));
    assert_eq!(col.graphs("", 1).unwrap().today.answer_count, 1);
    check(&mut col);
    assert_eq!(col.graphs("", 1).unwrap().today.answer_count, 0);
}

#[test]
fn undo_after_images_equal_the_stored_rows() {
    let (mut col, _, _) = setup();
    insert(&col, "1,0,0,0,1.5,1.5,0,0.4,0");
    insert(&col, "2,0,0,3,9999999999,-3.2,0,-5,1");
    check(&mut col);
    let revlog: Vec<_> = col
        .last_undo_rows()
        .into_iter()
        .filter(|change| change.table == Table::Revlog)
        .collect();
    assert_eq!(revlog.len(), 2);
    for change in revlog {
        let after = change.after.unwrap();
        let stored = col
            .storage
            .get_row(Table::Revlog, &after[..1])
            .unwrap()
            .unwrap();
        assert_eq!(after, stored);
        assert!(
            after.iter().all(|v| matches!(v, Value::Integer(_))),
            "{after:?}"
        );
    }
}

#[test]
fn a_revlog_only_fix_reports_cards_and_queues_but_not_notes_or_the_browser() {
    let (mut col, _, _) = setup();
    insert(&col, "1,0,0,0,1.5,1.5,0,0,0");
    let changes = col.check_database(&JobContext::none()).unwrap().changes;
    assert!(changes.cards, "{changes:?}");
    assert!(changes.study_queues, "{changes:?}");
    assert!(!changes.notes, "{changes:?}");
    assert!(!changes.browser_table, "{changes:?}");
}

#[test]
fn a_check_cancelled_in_the_history_phase_leaves_the_revlog_alone() {
    let (mut col, _, _) = setup();
    insert(&col, "1,0,0,0,1.5,1.5,0,0,0");
    let before = row(&col, 1);
    let token = CancellationToken::new();
    let cancel = token.clone();
    let job = JobContext::new(token, move |progress| {
        if progress.label == "dbcheck.progress.history" {
            cancel.cancel();
        }
    });
    let err = col.check_database(&job).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    assert_eq!(row(&col, 1), before);
}
