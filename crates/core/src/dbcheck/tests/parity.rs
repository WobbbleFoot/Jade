//! DBCHECK-PARITY: Check Database repairs card dues and `nextPos` exactly as Anki's does.
//!
//! Expected values are worked out by hand from Anki's SQL as quoted in
//! docs/orchestration/reports/NEXTPOS-PARITY.md (`fix_card_properties` runs fix_due_new.sql,
//! fix_due_other.sql, fix_odue.sql in that order, each on the previous result) and the
//! `max_new_card_position` / `update_next_new_position` lines quoted in the dispatch.

use super::{add_note, card_row, check, exec, int, keys, problem, setup};
use crate::collection::Collection;
use crate::ids::DeckId;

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
    // Anki updates the counter silently: it is not a reported problem.
    assert_eq!(out.problems, Vec::<(String, u32)>::new());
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
fn next_pos_without_new_cards_is_set_to_zero_like_anki() {
    // Anki: `max_new_card_position().unwrap_or(0)`: max(due)+1 over no rows is NULL -> 0.
    let (mut col, _, _) = setup();
    exec(
        &col,
        "DELETE FROM cards; DELETE FROM notes; DELETE FROM tags; \
         UPDATE config SET val = '1' WHERE key = 'nextPos'",
    );
    let out = check(&mut col);
    assert_eq!(next_pos(&col), 0);
    assert_eq!(out.problems, Vec::<(String, u32)>::new());
    exec(&col, "UPDATE config SET val = '40' WHERE key = 'nextPos'");
    let out = check(&mut col);
    assert_eq!(next_pos(&col), 0);
    assert_eq!(out.problems, Vec::<(String, u32)>::new());
}

#[test]
fn next_pos_is_never_reported() {
    let (mut col, _, _) = setup();
    exec(&col, "UPDATE config SET val = '5000' WHERE key = 'nextPos'");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::NEXT_POSITION_FIXED), 0);
    assert!(out.problems.is_empty(), "{:?}", out.problems);
}

#[test]
fn cloze_card_with_a_high_ord_survives_with_its_data() {
    // Anki's `remove_cards_without_template` returns early for a cloze note type: never deleted.
    use crate::notetype::StockNotetypeKind;
    let (mut col, _, _) = setup();
    let mut nt = col.stock_notetype(StockNotetypeKind::Cloze).unwrap();
    col.transact(crate::ops::Op::AddNotetype, |col| {
        col.add_notetype_inner(&mut nt)
    })
    .unwrap();
    let mut note = crate::notes::Note {
        notetype_id: nt.id,
        fields: vec!["{{c1::a}}".into(), String::new()],
        ..crate::notes::Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    exec(
        &col,
        &format!(
            "UPDATE cards SET ord = 600, ivl = 33, reps = 4, due = 77, type = 2, queue = 2 \
             WHERE nid = {}",
            note.id.0
        ),
    );
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::CARDS_WITH_MISSING_TEMPLATE), 0);
    let row: (i64, i64, i64, i64) = col
        .storage
        .db()
        .query_row(
            &format!(
                "SELECT ord, ivl, reps, due FROM cards WHERE nid = {}",
                note.id.0
            ),
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!(row, (600, 33, 4, 77));
}

// ---- last_review_time repair (storage/card/mod.rs `fix_card_properties`) -----------------

fn insert_revlog(col: &Collection, id: i64, cid: i64, ease: i64, kind: i64, factor: i64) {
    exec(
        col,
        &format!(
            "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
             VALUES ({id}, {cid}, 1, {ease}, 1, 0, {factor}, 0, {kind})"
        ),
    );
}

fn lrt(col: &Collection, cid: i64) -> Option<i64> {
    let data: String = col
        .storage
        .db()
        .query_row(
            &format!("SELECT data FROM cards WHERE id = {cid}"),
            [],
            |r| r.get(0),
        )
        .unwrap();
    crate::cards::CardData::from_json(&data)
        .last_review_time
        .map(|t| t.0)
}

fn first_card_id(col: &Collection) -> i64 {
    int(col, "SELECT id FROM cards WHERE ord = 0")
}

#[test]
fn last_review_time_is_set_from_the_last_rated_revlog_entry() {
    // Anki's own test: a review card with lrt 999 and a revlog row at id 2000 -> lrt 2.
    let mut col = home_card("type = 2, queue = 2, due = 10, ivl = 3, odue = 0");
    let cid = first_card_id(&col);
    exec(
        &col,
        &format!("UPDATE cards SET data = '{{\"lrt\":999}}' WHERE id = {cid}"),
    );
    insert_revlog(&col, 2000, cid, 2, 1, 2500);
    insert_revlog(&col, 1000, cid, 3, 1, 2500);
    let out = check(&mut col);
    assert_eq!(lrt(&col, cid), Some(2));
    assert_eq!(problem(&out, keys::LAST_REVIEW_TIME_FIXED), 1);
    // Idempotent.
    assert!(check(&mut col).problems.is_empty());
}

#[test]
fn last_review_time_ignores_cramming_and_resets_on_manual_reset() {
    let mut col = home_card("type = 2, queue = 2, due = 10, ivl = 3, odue = 0");
    let cid = first_card_id(&col);
    // Rated review at 5s; later cramming (type 3, factor 0) and an unrated entry (ease 0)
    // do not count.
    insert_revlog(&col, 5000, cid, 3, 1, 2500);
    insert_revlog(&col, 6000, cid, 3, 3, 0);
    insert_revlog(&col, 7000, cid, 0, 5, 2500);
    check(&mut col);
    assert_eq!(lrt(&col, cid), Some(5));

    // A manual reset (type 4, ease 0, factor 0) clears it; a later rating sets it again.
    insert_revlog(&col, 8000, cid, 0, 4, 0);
    check(&mut col);
    assert_eq!(lrt(&col, cid), None);
    insert_revlog(&col, 9000, cid, 1, 2, 2500);
    check(&mut col);
    assert_eq!(lrt(&col, cid), Some(9));
}

#[test]
fn last_review_time_of_a_new_card_is_left_alone() {
    let mut col = home_card("type = 0, queue = 0, due = 3, odue = 0");
    let cid = first_card_id(&col);
    insert_revlog(&col, 5000, cid, 3, 0, 2500);
    let out = check(&mut col);
    assert_eq!(lrt(&col, cid), None);
    assert_eq!(problem(&out, keys::LAST_REVIEW_TIME_FIXED), 0);
}

#[test]
fn last_review_time_repair_keeps_the_other_data_keys() {
    let mut col = home_card("type = 2, queue = 2, due = 10, ivl = 3, odue = 0");
    let cid = first_card_id(&col);
    exec(
        &col,
        &format!("UPDATE cards SET data = '{{\"pos\":7,\"s\":3.25}}' WHERE id = {cid}"),
    );
    insert_revlog(&col, 5000, cid, 3, 1, 2500);
    check(&mut col);
    let data: String = col
        .storage
        .db()
        .query_row(
            &format!("SELECT data FROM cards WHERE id = {cid}"),
            [],
            |r| r.get(0),
        )
        .unwrap();
    let data = crate::cards::CardData::from_json(&data);
    assert_eq!(data.original_position, Some(7));
    assert_eq!(data.fsrs_stability, Some(3.25));
    assert_eq!(data.last_review_time.map(|t| t.0), Some(5));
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
    let mut lrt_expected = Vec::new();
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

        // 0..=4 revlog entries (ease 0..=4, kind 0..=5, factor 0 or 2500), with an old `lrt`.
        let cid = int(&col, &format!("SELECT id FROM cards WHERE nid = {}", nid.0));
        exec(
            &col,
            &format!("UPDATE cards SET data = '{{\"lrt\":12345,\"pos\":3}}' WHERE id = {cid}"),
        );
        let mut entries = Vec::new();
        for k in 0..next(5) {
            let id = (i as i64 * 10 + k as i64 + 1) * 1000 + next(1000) as i64;
            let (ease, kind, factor) = (next(5) as i64, next(6) as i64, [0, 2500][next(2)]);
            insert_revlog(&col, id, cid, ease, kind, factor);
            entries.push((id, ease, kind, factor));
        }
        lrt_expected.push((cid, ty, entries));
    }
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    check(&mut col);

    // `get_last_revlog_info` (scheduler/fsrs/memory_state.rs), applied in id order; cards of type
    // new and cards without entries keep their stored `lrt` (12345).
    for (cid, ty, entries) in lrt_expected {
        let mut want = if entries.is_empty() || ty == 0 {
            Some(12345)
        } else {
            None
        };
        if !entries.is_empty() && ty != 0 {
            for (id, ease, kind, factor) in entries {
                if ease > 0 && !(kind == 3 && factor == 0) {
                    want = Some(id / 1000);
                } else if kind == 4 && factor == 0 {
                    want = None;
                }
            }
        }
        assert_eq!(lrt(&col, cid), want, "card {cid} type {ty}");
    }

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
    assert_eq!(next_pos(&col), max_new.map_or(0, |m| (m + 1).max(0)));
}
