//! Check Database and Empty Cards tests (P12.07a, ANALYSIS §21): each corruption is injected
//! with raw SQL, then the check must repair it and report it under the right i18n key.

use super::check::keys;
use crate::collection::Collection;
use crate::error::AppErrorKind;
use crate::ids::{CardId, DeckId, NoteId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype};
use crate::ops::Op;
use crate::progress::{CancellationToken, JobContext};
use crate::time::FixedClock;

// 2024-03-10T15:30:00Z
const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn template(name: &str, q: &str) -> CardTemplate {
    CardTemplate {
        name: name.into(),
        config: CardTemplateConfig {
            q_format: q.into(),
            a_format: "{{FrontSide}}".into(),
            ..CardTemplateConfig::default()
        },
        ..CardTemplate::default()
    }
}

/// "Front"/"Back" fields; card 1 shows Front, card 2 shows Back.
fn add_notetype(col: &mut Collection) -> NotetypeId {
    let mut nt = Notetype {
        name: "Two-way".into(),
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![
            template("Card 1", "{{Front}}"),
            template("Card 2", "{{Back}}"),
        ],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn add_note(col: &mut Collection, ntid: NotetypeId, front: &str, back: &str) -> NoteId {
    let mut note = Note {
        notetype_id: ntid,
        fields: vec![front.into(), back.into()],
        tags: vec!["kept".into()],
        ..Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    note.id
}

fn exec(col: &Collection, sql: &str) {
    col.storage.db().execute_batch(sql).unwrap();
}

fn int(col: &Collection, sql: &str) -> i64 {
    col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

fn check(col: &mut Collection) -> super::CheckDatabaseOutput {
    col.check_database(&JobContext::none()).unwrap().output
}

fn problem(out: &super::CheckDatabaseOutput, key: &str) -> u32 {
    out.problems
        .iter()
        .find(|(k, _)| k == key)
        .map_or(0, |(_, n)| *n)
}

fn setup() -> (Collection, NotetypeId, NoteId) {
    let mut col = col();
    let nt = add_notetype(&mut col);
    let nid = add_note(&mut col, nt, "front", "back");
    (col, nt, nid)
}

#[test]
fn clean_collection_reports_nothing() {
    let (mut col, _, _) = setup();
    let out = check(&mut col);
    assert!(out.integrity_ok);
    assert_eq!(out.problems, Vec::<(String, u32)>::new());
    // A second run is also clean.
    assert!(check(&mut col).problems.is_empty());
}

#[test]
fn cards_without_notes_are_removed() {
    let (mut col, _, nid) = setup();
    exec(
        &col,
        "INSERT INTO cards SELECT id + 1000, 999, did, ord, mod, usn, type, queue, due, ivl, \
         factor, reps, lapses, left, odue, odid, flags, data FROM cards",
    );
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::CARDS_WITHOUT_NOTES), 2);
    assert_eq!(int(&col, "SELECT count() FROM cards WHERE nid = 999"), 0);
    assert_eq!(
        int(
            &col,
            &format!("SELECT count() FROM cards WHERE nid = {}", nid.0)
        ),
        2
    );
}

#[test]
fn notes_without_cards_get_cards_regenerated() {
    let (mut col, _, nid) = setup();
    exec(&col, "DELETE FROM cards");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::NOTES_WITHOUT_CARDS), 1);
    assert_eq!(
        int(
            &col,
            &format!("SELECT count() FROM cards WHERE nid = {}", nid.0)
        ),
        2
    );
}

#[test]
fn invalid_due_interval_and_original_deck_are_fixed() {
    let (mut col, _, _) = setup();
    exec(
        &col,
        // DBCHECK-PARITY: Anki leaves a negative new due alone (fix_due_new.sql needs
        // due >= 1000000), so the invalid due here is one Anki repairs: 2500000 -> 1500000.
        "UPDATE cards SET due = 2500000, ivl = -3 WHERE ord = 0;
         UPDATE cards SET odid = 12345, odue = 7 WHERE ord = 1;",
    );
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 1);
    assert_eq!(problem(&out, keys::INVALID_INTERVAL), 1);
    assert_eq!(problem(&out, keys::INVALID_ORIGINAL_DECK), 1);
    assert_eq!(int(&col, "SELECT due FROM cards WHERE ord = 0"), 1_500_000);
    assert_eq!(int(&col, "SELECT ivl FROM cards WHERE ord = 0"), 0);
    assert_eq!(int(&col, "SELECT odid FROM cards WHERE ord = 1"), 0);
    assert_eq!(int(&col, "SELECT due FROM cards WHERE ord = 1"), 7);
    assert_eq!(int(&col, "SELECT usn FROM cards WHERE ord = 0"), -1);
}

#[test]
fn invalid_card_type_is_reset_to_new() {
    let (mut col, _, _) = setup();
    exec(&col, "UPDATE cards SET type = 9, queue = 9 WHERE ord = 0");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_CARD_TYPE), 1);
    assert_eq!(int(&col, "SELECT type FROM cards WHERE ord = 0"), 0);
    assert_eq!(int(&col, "SELECT queue FROM cards WHERE ord = 0"), 0);
}

#[test]
fn missing_deck_is_recreated() {
    let (mut col, _, _) = setup();
    exec(&col, "UPDATE cards SET did = 4242 WHERE ord = 0");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::MISSING_DECKS), 1);
    assert_eq!(int(&col, "SELECT count() FROM decks WHERE id = 4242"), 1);
}

#[test]
fn duplicate_ords_keep_the_oldest_card() {
    let (mut col, _, _) = setup();
    let oldest = int(&col, "SELECT id FROM cards WHERE ord = 0");
    exec(
        &col,
        "INSERT INTO cards SELECT id + 1000, nid, did, ord, mod, usn, type, queue, due, ivl, \
         factor, reps, lapses, left, odue, odid, flags, data FROM cards WHERE ord = 0",
    );
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::DUPLICATE_ORDS), 1);
    assert_eq!(int(&col, "SELECT count() FROM cards WHERE ord = 0"), 1);
    assert_eq!(int(&col, "SELECT id FROM cards WHERE ord = 0"), oldest);
}

#[test]
fn cards_with_missing_template_are_removed() {
    let (mut col, _, _) = setup();
    let orphan = int(&col, "SELECT id FROM cards WHERE ord = 1");
    exec(&col, "UPDATE cards SET ord = 7 WHERE ord = 1");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::CARDS_WITH_MISSING_TEMPLATE), 1);
    assert_eq!(int(&col, "SELECT count() FROM cards WHERE ord = 7"), 0);
    assert_eq!(
        int(
            &col,
            &format!("SELECT count() FROM cards WHERE id = {orphan}")
        ),
        0
    );
    // DBCHECK-MISSING-CARDS: then, as Anki (dbcheck.rs:298-308), the note's missing card 2
    // (its Back is filled) is generated again as a new card: card 1 plus the new card 2.
    assert_eq!(int(&col, "SELECT count() FROM cards"), 2);
    assert_eq!(int(&col, "SELECT count() FROM cards WHERE ord = 1"), 1);
}

#[test]
fn field_count_mismatches_are_fixed() {
    let (mut col, _, nid) = setup();
    exec(
        &col,
        &format!(
            "UPDATE notes SET flds = 'a' || char(31) || 'b' || char(31) || 'c' WHERE id = {}",
            nid.0
        ),
    );
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::FIELD_COUNT_FIXED), 1);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields, vec!["a".to_owned(), "b; c".to_owned()]);
}

#[test]
fn missing_notetype_is_recovered() {
    let (mut col, nt, nid) = setup();
    exec(
        &col,
        &format!(
            "DELETE FROM notetypes WHERE id = {0}; DELETE FROM fields WHERE ntid = {0}; \
             DELETE FROM templates WHERE ntid = {0};",
            nt.0
        ),
    );
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::MISSING_NOTETYPES), 1);
    let recovered = col.get_notetype(nt).unwrap().unwrap();
    assert_eq!(recovered.fields.len(), 2);
    assert_eq!(recovered.templates.len(), 2);
    assert_eq!(
        int(
            &col,
            &format!("SELECT count() FROM cards WHERE nid = {}", nid.0)
        ),
        2
    );
}

#[test]
fn notetype_ord_gaps_are_closed_and_cards_follow() {
    let (mut col, nt, _) = setup();
    exec(
        &col,
        &format!(
            "UPDATE templates SET ord = 5 WHERE ntid = {0} AND ord = 1; \
             UPDATE cards SET ord = 5 WHERE ord = 1;",
            nt.0
        ),
    );
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::NOTETYPE_ORDS_FIXED), 1);
    assert_eq!(
        int(
            &col,
            &format!("SELECT max(ord) FROM templates WHERE ntid = {}", nt.0)
        ),
        1
    );
    assert_eq!(int(&col, "SELECT count() FROM cards WHERE ord = 1"), 1);
}

#[test]
fn wrong_typed_config_is_reset() {
    let (mut col, _, _) = setup();
    exec(
        &col,
        "UPDATE config SET val = '\"oops\"' WHERE key = 'nextPos'",
    );
    let out = check(&mut col);
    assert!(problem(&out, keys::CONFIG_FIXED) + problem(&out, keys::NEXT_POSITION_FIXED) >= 1);
    let next = int(
        &col,
        "SELECT CAST(CAST(val AS TEXT) AS INTEGER) FROM config WHERE key = 'nextPos'",
    );
    assert!(next >= 1);
}

#[test]
fn deck_with_missing_preset_is_repointed() {
    let (mut col, _, _) = setup();
    let (name, mut deck) = col.storage.get_deck(DeckId::DEFAULT).unwrap().unwrap();
    if let crate::decks::DeckKind::Normal(n) = &mut deck.kind {
        n.config_id = crate::ids::DeckConfigId(9999);
    }
    col.storage.put_deck(&name, &deck).unwrap();
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::DECK_PRESETS_FIXED), 1);
    let (_, deck) = col.storage.get_deck(DeckId::DEFAULT).unwrap().unwrap();
    let crate::decks::DeckKind::Normal(n) = deck.kind else {
        panic!("normal deck")
    };
    assert_eq!(n.config_id, crate::ids::DeckConfigId(1));
}

#[test]
fn tag_registry_is_rebuilt() {
    let (mut col, _, _) = setup();
    exec(
        &col,
        "DELETE FROM tags; INSERT INTO tags (tag, usn, collapsed) VALUES ('unused', 0, 0);",
    );
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::TAGS_ADDED), 1);
    assert_eq!(problem(&out, keys::TAGS_REMOVED), 1);
    assert_eq!(int(&col, "SELECT count() FROM tags WHERE tag = 'kept'"), 1);
    assert_eq!(
        int(&col, "SELECT count() FROM tags WHERE tag = 'unused'"),
        0
    );
}

#[test]
fn check_is_undoable() {
    let (mut col, _, _) = setup();
    exec(&col, "UPDATE cards SET ivl = -3 WHERE ord = 0");
    check(&mut col);
    assert_eq!(int(&col, "SELECT ivl FROM cards WHERE ord = 0"), 0);
    col.undo().unwrap();
    assert_eq!(int(&col, "SELECT ivl FROM cards WHERE ord = 0"), -3);
    col.redo().unwrap();
    assert_eq!(int(&col, "SELECT ivl FROM cards WHERE ord = 0"), 0);
}

#[test]
fn cancelled_check_changes_nothing() {
    let (mut col, _, _) = setup();
    exec(&col, "UPDATE cards SET ivl = -3 WHERE ord = 0");
    let token = CancellationToken::new();
    token.cancel();
    let job = JobContext::new(token, |_| {});
    let err = col.check_database(&job).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    assert_eq!(int(&col, "SELECT ivl FROM cards WHERE ord = 0"), -3);
}

#[test]
fn empty_cards_are_reported_and_removed_keeping_live_cards() {
    let mut col = col();
    let nt = add_notetype(&mut col);
    let full = add_note(&mut col, nt, "f", "b");
    let half = add_note(&mut col, nt, "f", "b");
    // Back is now empty: card 2 of `half` no longer renders.
    exec(
        &col,
        &format!(
            "UPDATE notes SET flds = 'f' || char(31) || '' WHERE id = {}",
            half.0
        ),
    );
    let report = col.empty_cards_report().unwrap();
    assert_eq!(report.len(), 1);
    assert_eq!(report[0].note_id, half);
    assert!(!report[0].will_delete_note);
    let empty = report[0].card_ids.clone();

    // Non-empty ids passed in are ignored.
    let live = CardId(int(
        &col,
        &format!("SELECT id FROM cards WHERE nid = {} AND ord = 0", full.0),
    ));
    let mut ids = empty.clone();
    ids.push(live);
    let out = col.remove_empty_cards(&ids).unwrap();
    assert_eq!(out.output, 1);
    assert_eq!(
        int(
            &col,
            &format!("SELECT count() FROM cards WHERE nid = {}", half.0)
        ),
        1
    );
    assert_eq!(
        int(
            &col,
            &format!("SELECT count() FROM cards WHERE nid = {}", full.0)
        ),
        2
    );
    assert!(col.empty_cards_report().unwrap().is_empty());

    col.undo().unwrap();
    assert_eq!(
        int(
            &col,
            &format!("SELECT count() FROM cards WHERE nid = {}", half.0)
        ),
        2
    );
}

// ---- filtered-deck due validation, matched to Anki 26.09.4 (NEXTPOS-PARITY) ----------------
// Anki's `fix_card_properties` (rslib/src/storage/card/mod.rs) runs fix_due_new.sql,
// fix_due_other.sql and fix_odue.sql over ALL cards, filtered or not. It never skips
// `odid != 0` rows, and it only touches what those statements name.

/// One card in a filtered deck (`odid` = Default, `did` = another deck), then raw edits on it.
fn filtered_card(set: &str) -> (Collection, i64) {
    let (col, _, _) = setup();
    exec(
        &col,
        &format!("UPDATE cards SET did = 4242, odid = 1, {set} WHERE ord = 0"),
    );
    (col, 4242)
}

fn card_row(col: &Collection, column: &str) -> i64 {
    int(col, &format!("SELECT {column} FROM cards WHERE ord = 0"))
}

#[test]
fn filtered_new_card_with_negative_placeholder_due_is_left_alone() {
    // fix_due_new.sql only matches due >= 1000000; fix_due_other.sql only queue = 2 with
    // due > 100000 or a non-integer/out-of-range value. -100005 matches none of them.
    let (mut col, _) = filtered_card("type = 0, queue = 0, due = -100005, odue = 7");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 0);
    assert_eq!(card_row(&col, "due"), -100005);
    assert_eq!(card_row(&col, "odue"), 7);
    assert_eq!(card_row(&col, "odid"), 1);
}

#[test]
fn filtered_review_card_with_negative_due_is_left_alone() {
    // Anki only resets review dues above 100000; negative ones stay.
    let (mut col, _) = filtered_card("type = 2, queue = 2, due = -5, odue = 40, ivl = 10");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 0);
    assert_eq!(card_row(&col, "due"), -5);
    assert_eq!(card_row(&col, "odue"), 40);
}

#[test]
fn filtered_review_card_with_due_above_100000_is_reset_to_today() {
    // fix_due_other.sql: queue = 2 AND due > 100000 -> today.
    let (mut col, _) = filtered_card("type = 2, queue = 2, due = 200000, odue = 40, ivl = 10");
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 1);
    assert_eq!(card_row(&col, "due"), today);
    assert_eq!(card_row(&col, "odue"), 40);
}

#[test]
fn filtered_new_card_with_due_at_or_above_two_million_wraps_into_the_1m_range() {
    // fix_due_new.sql: type = 0 AND queue != 4 AND due >= 1000000 -> 1000000 + due % 1000000.
    let (mut col, _) = filtered_card("type = 0, queue = 0, due = 2500000, odue = 0");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 1);
    assert_eq!(card_row(&col, "due"), 1_500_000);
}

#[test]
fn filtered_buried_new_card_is_not_wrapped() {
    // The same statement excludes queue = 4 (scheduler-buried is -2/-3; 4 is the legacy
    // preview queue). A due of 2500000 on queue 4 is untouched by fix_due_new.sql.
    let (mut col, _) = filtered_card("type = 0, queue = 4, due = 2500000, odue = 0");
    let out = check(&mut col);
    assert_eq!(card_row(&col, "due"), 2_500_000);
    assert_eq!(problem(&out, keys::INVALID_DUE), 0);
}

#[test]
fn filtered_card_odue_is_only_rounded_and_clamped() {
    // fix_odue.sql: for odid != 0 the odue is just round()ed and clamped to the i32 range.
    let (mut col, _) = filtered_card("type = 0, queue = 0, due = -100001, odue = 5.5");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 1);
    assert_eq!(card_row(&col, "odue"), 6);
    assert_eq!(card_row(&col, "due"), -100001);

    let (mut col, _) = filtered_card("type = 0, queue = 0, due = -100001, odue = 3000000000");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 1);
    assert_eq!(card_row(&col, "odue"), i64::from(i32::MAX));
}

#[test]
fn filtered_card_with_positive_odue_on_a_review_card_keeps_it() {
    // Anki's `AND NOT odid` clause: the odue>0 reset applies to home-deck cards only.
    let (mut col, _) = filtered_card("type = 2, queue = 2, due = 10, odue = 99, ivl = 10");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 0);
    assert_eq!(card_row(&col, "odue"), 99);
}

#[test]
fn filtered_new_card_wrap_uses_the_stored_value_before_any_clamp() {
    // Anki runs fix_due_new.sql first, on the raw stored value: 5000000000123 % 1000000 = 123.
    // Clamping to i32 first would give 1483647.
    let (mut col, _) = filtered_card("type = 0, queue = 0, due = 5000000000123, odue = 0");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 1);
    assert_eq!(card_row(&col, "due"), 1_000_123);
}

#[test]
fn filtered_new_card_wrap_truncates_a_real_due_instead_of_rounding_it() {
    // SQLite `%` casts a REAL operand to INTEGER by truncation: 2500000.7 -> 2500000 -> 1500000.
    let (mut col, _) = filtered_card("type = 0, queue = 0, due = 2500000.7, odue = 0");
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 1);
    assert_eq!(card_row(&col, "due"), 1_500_000);
}

#[test]
fn filtered_new_type_card_in_the_review_queue_is_wrapped_then_reset_to_today() {
    // Statements run in sequence: type 0 / queue 2 / due 2500000 -> 1500000 (new rule), then
    // queue = 2 AND due > 100000 -> today.
    let (mut col, _) = filtered_card("type = 0, queue = 2, due = 2500000, odue = 0");
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let out = check(&mut col);
    assert_eq!(problem(&out, keys::INVALID_DUE), 1);
    assert_eq!(card_row(&col, "due"), today);
}

// SQLITE-ANALYZE (R54): Check Database runs a full ANALYZE as Anki does (anki-ref
// rslib/src/dbcheck.rs:122-124), then marks ix_cards_sched `noskipscan` like the open-time
// refresh, whatever the collection size.
#[test]
fn check_database_marks_the_sched_index_noskipscan() {
    let (mut col, _, _) = setup();
    check(&mut col);
    let stat: String = col
        .storage
        .db()
        .query_row(
            "SELECT stat FROM sqlite_stat1 WHERE idx = 'ix_cards_sched'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(stat.ends_with(" noskipscan"), "stat: {stat}");
}

// DBCHECK-PARITY tests (home-deck cards, nextPos, differential test): tests/parity.rs.
mod parity;

// DBCHECK-MISSING-CARDS tests (every note's missing cards are generated): tests/missing_cards.rs.
mod missing_cards;

// DBCHECK-REVLOG-FIXPROPS tests (revlog properties are repaired as in Anki): tests/revlog.rs.
mod revlog;

/// CCR-FIELD-ID: the recovered note type's fields and templates get ids, as Anki's
/// `recover_notetype` builds them with `add_field` / `add_template` (rslib/src/dbcheck.rs:395-415).
#[test]
fn a_recovered_notetype_has_field_and_template_ids() {
    let (mut col, nt, _) = setup();
    exec(
        &col,
        &format!(
            "DELETE FROM notetypes WHERE id = {0}; DELETE FROM fields WHERE ntid = {0}; \
             DELETE FROM templates WHERE ntid = {0};",
            nt.0
        ),
    );
    check(&mut col);
    let recovered = col.get_notetype(nt).unwrap().unwrap();
    assert!(recovered.fields.iter().all(|f| f.config.id.is_some()));
    assert!(recovered.templates.iter().all(|t| t.config.id.is_some()));
}
