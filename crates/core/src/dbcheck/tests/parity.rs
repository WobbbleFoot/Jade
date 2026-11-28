//! DBCHECK-PARITY: Check Database repairs card dues and `nextPos` exactly as Anki's does.
//!
//! Expected values are worked out by hand from Anki's SQL as quoted in
//! docs/orchestration/reports/NEXTPOS-PARITY.md (`fix_card_properties` runs fix_due_new.sql,
//! fix_due_other.sql, fix_odue.sql in that order, each on the previous result) and the
//! `max_new_card_position` / `update_next_new_position` lines quoted in the dispatch.

use super::{add_note, card_row, check, exec, int, keys, problem, setup};
use crate::collection::Collection;

/// A home-deck card (`odid = 0`), raw edits on card ord 0.
fn home_card(set: &str) -> Collection {
    let (col, _, _) = setup();
    exec(
        &col,
        &format!("UPDATE cards SET odid = 0, {set} WHERE ord = 0"),
    );
    col
}

fn next_pos(col: &Collection) -> i64 {
    int(
        col,
        "SELECT CAST(CAST(val AS TEXT) AS INTEGER) FROM config WHERE key = 'nextPos'",
    )
}

#[test]
fn home_new_card_with_real_due_is_rounded_not_replaced() {
    // fix_due_other.sql: round(5.5) = 6. Athena used to treat a REAL due as invalid.
    let mut col = home_card("type = 0, queue = 0, due = 5.5, odue = 0");
    let out = check(&mut col);
    assert_eq!(card_row(&col, "due"), 6);
    assert_eq!(problem(&out, keys::INVALID_DUE), 1);
}

#[test]
fn home_new_card_with_due_beyond_i32_wraps_on_the_stored_value() {
    // fix_due_new.sql: 1000000 + 5000000000123 % 1000000 = 1000123.
    let mut col = home_card("type = 0, queue = 0, due = 5000000000123, odue = 0");
    check(&mut col);
    assert_eq!(card_row(&col, "due"), 1_000_123);
}

#[test]
fn home_new_card_at_one_million_is_unchanged_and_above_it_wraps() {
    // 1000000 -> 1000000 + 0 (unchanged, not counted).
    let mut col = home_card("type = 0, queue = 0, due = 1000000, odue = 0");
    let out = check(&mut col);
    assert_eq!(card_row(&col, "due"), 1_000_000);
    assert_eq!(problem(&out, keys::INVALID_DUE), 0);

    // 1000005 -> 1000000 + 5; 3000007 -> 1000000 + 7.
    let mut col = home_card("type = 0, queue = 0, due = 1000005, odue = 0");
    check(&mut col);
    assert_eq!(card_row(&col, "due"), 1_000_005);
    let mut col = home_card("type = 0, queue = 0, due = 3000007, odue = 0");
    check(&mut col);
    assert_eq!(card_row(&col, "due"), 1_000_007);
}

#[test]
fn home_cards_with_negative_dues_are_left_alone() {
    // No quoted statement matches a negative due (new: needs >= 1000000; review: > 100000).
    let mut col = home_card("type = 0, queue = 0, due = -5, odue = 0");
    let out = check(&mut col);
    assert_eq!(card_row(&col, "due"), -5);
    assert_eq!(problem(&out, keys::INVALID_DUE), 0);

    let mut col = home_card("type = 2, queue = 2, due = -5, odue = 0, ivl = 10");
    check(&mut col);
    assert_eq!(card_row(&col, "due"), -5);
}

#[test]
fn home_odue_is_zeroed_only_for_positive_odue_on_learning_or_review_queue_cards() {
    // fix_odue.sql: odue > 0 AND (type = 1 OR queue = 2) AND NOT odid -> 0, else round/clamp.
    let mut col = home_card("type = 1, queue = 1, due = 1710000000, odue = 5");
    check(&mut col);
    assert_eq!(card_row(&col, "odue"), 0);

    let mut col = home_card("type = 2, queue = 2, due = 10, odue = 5, ivl = 10");
    check(&mut col);
    assert_eq!(card_row(&col, "odue"), 0);

    // A new card, a relearning card on the learn queue and a negative odue are not matched.
    let mut col = home_card("type = 0, queue = 0, due = 3, odue = 7");
    let out = check(&mut col);
    assert_eq!(card_row(&col, "odue"), 7);
    assert_eq!(problem(&out, keys::INVALID_ORIGINAL_DECK), 0);
    let mut col = home_card("type = 3, queue = 1, due = 1710000000, odue = 5");
    check(&mut col);
    assert_eq!(card_row(&col, "odue"), 5);
    let mut col = home_card("type = 2, queue = 2, due = 10, odue = -3, ivl = 10");
    check(&mut col);
    assert_eq!(card_row(&col, "odue"), -3);

    // Otherwise it is only rounded and clamped.
    let mut col = home_card("type = 0, queue = 0, due = 3, odue = 5.5");
    check(&mut col);
    assert_eq!(card_row(&col, "odue"), 6);
}

#[test]
fn next_pos_is_lowered_to_max_new_due_plus_one() {
    // max_new_card_position = `select max(due)+1 from cards where type=0`; set unconditionally.
    let (mut col, _, _) = setup();
    exec(
        &col,
        "UPDATE cards SET due = 10 WHERE ord = 1; UPDATE cards SET due = 4 WHERE ord = 0;
         UPDATE config SET val = '5000' WHERE key = 'nextPos'",
    );
    let out = check(&mut col);
    assert_eq!(next_pos(&col), 11);
    assert_eq!(problem(&out, keys::NEXT_POSITION_FIXED), 1);
    assert_eq!(problem(&check(&mut col), keys::NEXT_POSITION_FIXED), 0);
}

#[test]
fn next_pos_ignores_odue_and_has_no_range_filter() {
    let (mut col, _, _) = setup();
    // The filtered card's odue (900) is not read; its due -100000 is below the other card's.
    exec(
        &col,
        "UPDATE cards SET did = 4242, odid = 1, due = -100000, odue = 900 WHERE ord = 0;
         UPDATE cards SET due = 10 WHERE ord = 1;",
    );
    check(&mut col);
    assert_eq!(next_pos(&col), 11);

    // A buried-new (queue 4) card at 1500000 is not wrapped, and counts: no 0..=1000000 filter.
    exec(
        &col,
        "UPDATE cards SET queue = 4, due = 1500000 WHERE ord = 1",
    );
    check(&mut col);
    assert_eq!(next_pos(&col), 1_500_001);
}

#[test]
fn next_pos_is_computed_from_the_repaired_dues() {
    // due 2500000 -> 1500000 by fix_due_new.sql, and the counter is set afterwards.
    let mut col = home_card("type = 0, queue = 0, due = 2500000, odue = 0");
    exec(&col, "UPDATE cards SET due = 3 WHERE ord = 1");
    check(&mut col);
    assert_eq!(next_pos(&col), 1_500_001);
}

#[test]
fn next_pos_without_new_cards_keeps_the_athena_default() {
    // Anki: `max_new_card_position().unwrap_or(0)`: max(due)+1 over no rows is NULL -> 0.
    // Deliberate difference (flagged in the report): an Athena collection starts at 1 and the
    // data-safety tests require an empty collection to need no repair, so 1 is kept.
    let (mut col, _, _) = setup();
    exec(
        &col,
        "DELETE FROM cards; DELETE FROM notes; UPDATE config SET val = '1' WHERE key = 'nextPos'",
    );
    let out = check(&mut col);
    assert_eq!(next_pos(&col), 1);
    assert_eq!(problem(&out, keys::NEXT_POSITION_FIXED), 0);
    exec(&col, "UPDATE config SET val = '40' WHERE key = 'nextPos'");
    check(&mut col);
    assert_eq!(next_pos(&col), 1);
}

#[test]
fn interval_follows_fix_ivl_sql() {
    // fix_ivl.sql: ivl = min(max(round(ivl), 0), 2147483647) for every card, any type.
    // A review card with ivl 0 is left alone (Athena used to raise it to 1).
    let mut col = home_card("type = 2, queue = 2, due = 10, ivl = 0");
    let out = check(&mut col);
    assert_eq!(card_row(&col, "ivl"), 0);
    assert_eq!(problem(&out, keys::INVALID_INTERVAL), 0);

    let mut col = home_card("type = 2, queue = 2, due = 10, ivl = 2.5");
    let out = check(&mut col);
    assert_eq!(card_row(&col, "ivl"), 3);
    assert_eq!(problem(&out, keys::INVALID_INTERVAL), 1);

    // Out of range is clamped, not reset.
    let mut col = home_card("type = 2, queue = 2, due = 10, ivl = 3000000000");
    check(&mut col);
    assert_eq!(card_row(&col, "ivl"), 2_147_483_647);
    let mut col = home_card("type = 2, queue = 2, due = 10, ivl = -4");
    check(&mut col);
    assert_eq!(card_row(&col, "ivl"), 0);
}

#[test]
fn ord_is_clamped_and_real_mod_is_cast_like_fix_ordinal_and_fix_mod() {
    // fix_ordinal.sql: ord = max(0, min(30000, ord)). The cloze note type keeps such a card
    // only up to ord 499 in Athena, so only the mod cast is checked on a surviving card.
    let mut col = home_card("mod = 1710000000.7");
    check(&mut col);
    assert_eq!(
        col.storage
            .db()
            .query_row::<String, _, _>("SELECT typeof(mod) FROM cards WHERE ord = 0", [], |r| r
                .get(0))
            .unwrap(),
        "integer"
    );
}

// ---- Differential test against Anki's rules written as plain Rust ----------------------

#[derive(Clone, Copy, Debug)]
enum Num {
    I(i64),
    R(f64),
}

impl Num {
    fn sql(self) -> String {
        match self {
            Num::I(v) => v.to_string(),
            Num::R(v) => format!("{v:?}"),
        }
    }
    #[allow(clippy::cast_precision_loss)]
    fn f(self) -> f64 {
        match self {
            Num::I(v) => v as f64,
            Num::R(v) => v,
        }
    }
}

/// SQLite `min(max(round(x), -2147483648), 2147483647)`.
#[allow(clippy::cast_possible_truncation)]
fn round_clamp(x: Num) -> i64 {
    x.f().round().clamp(-2_147_483_648.0, 2_147_483_647.0) as i64
}

/// fix_due_new.sql, fix_due_other.sql, fix_odue.sql in sequence (Anki 26.09.4).
#[allow(clippy::cast_possible_truncation)]
fn anki_rules(ty: i64, queue: i64, due: Num, odue: Num, odid: i64, today: i64) -> (i64, i64) {
    // fix_due_new.sql: type = 0 AND queue != 4 AND due >= 1000000 -> 1000000 + due % 1000000
    let due = if ty == 0 && queue != 4 && due.f() >= 1_000_000.0 {
        let whole = match due {
            Num::I(v) => v,
            Num::R(v) => v.trunc() as i64,
        };
        Num::I(1_000_000 + whole % 1_000_000)
    } else {
        due
    };
    // fix_due_other.sql: queue = 2 AND due > 100000 -> today, else round and clamp.
    let due = if queue == 2 && due.f() > 100_000.0 {
        today
    } else {
        round_clamp(due)
    };
    // fix_odue.sql: odue > 0 AND (type = 1 OR queue = 2) AND NOT odid -> 0, else round/clamp.
    let odue = if odue.f() > 0.0 && (ty == 1 || queue == 2) && odid == 0 {
        0
    } else {
        round_clamp(odue)
    };
    (due, odue)
}

#[test]
#[allow(clippy::cast_possible_truncation, clippy::cast_possible_wrap)]
fn due_and_odue_repair_matches_anki_rules_on_generated_rows() {
    let dues = [
        Num::I(-100_005),
        Num::I(-5),
        Num::I(0),
        Num::I(7),
        Num::I(100_000),
        Num::I(100_001),
        Num::I(999_999),
        Num::I(1_000_000),
        Num::I(1_000_001),
        Num::I(2_500_000),
        Num::I(3_000_000_000),
        Num::I(5_000_000_000_123),
        Num::I(-3_000_000_000),
        Num::R(5.5),
        Num::R(-0.4),
        Num::R(2_500_000.7),
        Num::R(100_000.5),
        Num::R(1_710_000_000.25),
    ];
    let odues = [
        Num::I(0),
        Num::I(5),
        Num::I(-3),
        Num::I(3_000_000_000),
        Num::R(5.5),
        Num::R(-2.5),
        Num::I(1_710_000_000),
    ];
    let ivls = [
        Num::I(-3),
        Num::I(0),
        Num::I(1),
        Num::I(365),
        Num::I(3_000_000_000),
        Num::R(2.5),
        Num::R(0.4),
        Num::R(-0.6),
    ];
    let (mut col, nt, _) = setup();
    exec(&col, "DELETE FROM cards; DELETE FROM notes;");
    let mut seed: u64 = 0x2545_F491_4F6C_DD1D;
    let mut next = |n: usize| {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((seed >> 33) as usize) % n
    };
    let mut generated = Vec::new();
    for i in 0..300 {
        let nid = add_note(&mut col, nt, &format!("f{i}"), "b");
        exec(
            &col,
            &format!("DELETE FROM cards WHERE nid = {} AND ord = 1", nid.0),
        );
        let ty = next(4) as i64;
        let queue = [-3, -2, -1, 0, 1, 2, 3, 4][next(8)];
        let due = dues[next(dues.len())];
        let odue = odues[next(odues.len())];
        let odid = i64::from(next(2) == 1);
        let did = if odid == 1 { 4242 } else { 1 };
        let ivl = ivls[next(ivls.len())];
        exec(
            &col,
            &format!(
                "UPDATE cards SET type = {ty}, queue = {queue}, due = {}, odue = {}, \
                 odid = {odid}, did = {did}, ivl = {} WHERE nid = {}",
                due.sql(),
                odue.sql(),
                ivl.sql(),
                nid.0
            ),
        );
        generated.push((nid.0, ty, queue, due, odue, odid, ivl));
    }
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    check(&mut col);

    let mut max_new: Option<i64> = None;
    for (nid, ty, queue, due, odue, odid, ivl) in generated {
        let (want_due, want_odue) = anki_rules(ty, queue, due, odue, odid, today);
        // fix_ivl.sql: min(max(round(ivl), 0), 2147483647)
        let want_ivl = ivl.f().round().clamp(0.0, 2_147_483_647.0) as i64;
        let got: (i64, i64, i64) = col
            .storage
            .db()
            .query_row(
                &format!("SELECT due, odue, ivl FROM cards WHERE nid = {nid}"),
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(
            got,
            (want_due, want_odue, want_ivl),
            "type {ty} queue {queue} due {due:?} odue {odue:?} odid {odid}"
        );
        if ty == 0 {
            max_new = Some(max_new.map_or(want_due, |m| m.max(want_due)));
        }
    }
    assert_eq!(next_pos(&col), max_new.map_or(1, |m| (m + 1).max(0)));
}
