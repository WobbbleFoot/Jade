//! P08.03 tests. The packages are the parity fixtures written by the official `anki` 26.09.4
//! (`crates/testkit/fixtures/parity/packages`, `tools/parity/generate.py`); the expected values
//! are what that Anki reported for the source collection (`packages.json`).

use std::path::PathBuf;
use std::sync::Arc;

use super::*;
use crate::collection::CollectionBuilder;
use crate::import_export::package::test_writer::TestDir;
use crate::time::FixedClock;

/// The fixtures' `col.crt` (package files; the source collection's "today" is day 0).
const FIXTURE_CRT: i64 = 1_795_597_200;
const DAY: i64 = 86_400;

pub(super) fn fixture(name: &str) -> PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages")
        .join(name)
}

/// APKG-UPDATE-CANCEL: a job that cancels itself on the first "progress.importingCards" report
/// (the card generation after a note type update), as the user pressing Cancel then, and the
/// `current` of every such report it saw (one, `[0]`, when the loop stops there).
pub(super) fn cancel_on_card_generation() -> (JobContext, Arc<std::sync::Mutex<Vec<u32>>>) {
    let token = crate::progress::CancellationToken::new();
    let cancel = token.clone();
    let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
    let sink = Arc::clone(&seen);
    let job = JobContext::new(token, move |p| {
        if p.label == "progress.importingCards" {
            sink.lock().unwrap().push(p.current);
            cancel.cancel();
        }
    });
    (job, seen)
}

/// Adds `count` notes of `ntid` (first field filled, so each has its first card).
pub(super) fn add_notes(col: &mut Collection, ntid: NotetypeId, count: usize) {
    for i in 0..count {
        let mut note = col.new_note(ntid).unwrap();
        note.fields[0] = format!("extra {i}");
        col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    }
}

/// A file-backed collection (media needs a folder) whose `crt` is `FIXTURE_CRT - shift days`.
pub(super) fn col_in(dir: &TestDir, shift_days: i64) -> Collection {
    col_at(dir, shift_days, FIXTURE_CRT + 6 * 3600)
}

/// [`col_in`] without the stock note types, as the parity fixtures' import expectations were
/// recorded (`generate.py`): otherwise Anki renames the package's "Basic" to "Basic+".
pub(super) fn col_without_stock(dir: &TestDir, shift_days: i64) -> Collection {
    let mut col = col_in(dir, shift_days);
    // Not `remove_notetype`: removing the last one re-adds stock Basic, as Anki
    // (rslib/src/notetype/mod.rs:806-812, NOTETYPE-LAST-STOCK).
    col.remove_all_notetypes_for_test().unwrap();
    col
}

/// Like [`col_in`] with the clock at `now` (the fixtures' notes were modified at crt + ~15 h).
fn col_at(dir: &TestDir, shift_days: i64, now: i64) -> Collection {
    let col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(Arc::new(FixedClock::at_secs(now)))
        .build()
        .unwrap();
    col.storage
        .db()
        .execute("UPDATE col SET crt = ?1", [FIXTURE_CRT - shift_days * DAY])
        .unwrap();
    col
}

fn import(col: &mut Collection, name: &str, options: ImportAnkiPackageOptions) -> ImportLog {
    col.import_apkg(&fixture(name), options, &JobContext::none())
        .unwrap()
        .output
}

fn count(col: &Collection, table: &str) -> i64 {
    col.storage
        .db()
        .query_row(&format!("SELECT count() FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

/// `(guid, ord) → card` for readable assertions.
fn card(col: &Collection, guid: &str, ord: u16) -> Card {
    let nid = col.note_id_by_guid(guid).unwrap().unwrap();
    col.get_cards_of_note(nid)
        .unwrap()
        .into_iter()
        .find(|c| c.template_idx == ord)
        .unwrap()
}

fn deck_name(col: &Collection, id: DeckId) -> String {
    col.get_deck(id).unwrap().unwrap().name
}

#[test]
fn imports_latest_like_anki() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let log = import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    assert_eq!(log.new.len(), 5);
    assert_eq!(log.found_notes, 5);
    assert_eq!(count(&col, "notes"), 5);
    assert_eq!(count(&col, "cards"), 7);
    assert_eq!(count(&col, "revlog"), 5);

    // Values Anki 26.09.4 reported for the source (today = day 0, same crt).
    let review = card(&col, "guid0001", 0);
    assert_eq!(
        (review.queue, review.due, review.interval),
        (CardQueue::Review, 10, 10)
    );
    assert_eq!(deck_name(&col, review.deck_id), "Lang");
    let suspended = card(&col, "guid0002", 1);
    assert_eq!(
        (suspended.queue, suspended.due, suspended.flags),
        (CardQueue::Suspended, 2, 3)
    );
    let filtered = card(&col, "guid0003", 0);
    assert_eq!(
        (filtered.ctype, filtered.queue, filtered.remaining_steps),
        (CardType::Learn, CardQueue::Review, 2)
    );
    assert_eq!(filtered.due, -100_000);
    assert_eq!(filtered.original_due, 1_795_652_315);
    assert_eq!(deck_name(&col, filtered.deck_id), "Cram");
    assert!(
        col.get_deck(filtered.deck_id)
            .unwrap()
            .unwrap()
            .is_filtered()
    );
    assert_eq!(deck_name(&col, filtered.original_deck_id), "Lang");

    // The child deck keeps its imported preset.
    let vocab_card = card(&col, "guid0002", 0);
    let vocab = col.get_deck(vocab_card.deck_id).unwrap().unwrap();
    let DeckKind::Normal(normal) = &vocab.kind else {
        panic!("normal deck expected")
    };
    assert_eq!(
        col.get_deck_config(normal.config_id).unwrap().unwrap().name,
        "Fixture Preset"
    );
    assert!(dir.path().join("col.media/fixture.png").exists());
}

#[test]
fn legacy_package_imports_the_same_notes() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let log = import(&mut col, "legacy.apkg", ImportAnkiPackageOptions::default());
    assert_eq!(log.new.len(), 5);
    assert_eq!(count(&col, "cards"), 7);
    assert_eq!(card(&col, "guid0001", 0).due, 10);
}

#[test]
fn importing_twice_is_idempotent() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let stock = count(&col, "notetypes");
    import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    let log = import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    // Anki: new 0, updated 0, duplicate 5.
    assert_eq!(
        (log.new.len(), log.updated.len(), log.duplicate.len()),
        (0, 0, 5)
    );
    assert_eq!(count(&col, "notes"), 5);
    assert_eq!(count(&col, "cards"), 7);
    assert_eq!(count(&col, "revlog"), 5);
    // Real Anki 26.09.4 (checked): a fresh collection's stock types have other ids, so the
    // package's four note types are copied once ("Basic+", ...) and the second import reuses them.
    assert_eq!(count(&col, "notetypes"), stock + 4);
    assert_eq!(count(&col, "decks"), 4);
}

#[test]
fn package_note_types_next_to_stock_ones_are_copied_with_a_plus() {
    // Real Anki 26.09.4: stock Basic/Cloze in the target have other ids than the package's,
    // so the package's are added as "Basic+", "Basic (and reversed card)+", "Cloze+" and the
    // stock ones stay untouched. Notes use the copies.
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    let names: Vec<String> = col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .map(|n| n.name)
        .collect();
    for want in [
        "Basic",
        "Basic+",
        "Basic (and reversed card)+",
        "Cloze+",
        "Custom Vocab",
    ] {
        assert!(names.iter().any(|n| n == want), "missing {want}: {names:?}");
    }
}

#[test]
fn due_days_rebase_onto_our_crt() {
    // Our collection is 10 days older: Anki moves day dues by +10 (10 → 20, -100000 → -99990).
    let dir = TestDir::new();
    let mut col = col_in(&dir, 10);
    import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    assert_eq!(card(&col, "guid0001", 0).due, 20);
    assert_eq!(card(&col, "guid0002", 1).due, 2);
    assert_eq!(card(&col, "guid0003", 0).due, -99_990);
    // Epoch-second dues (the filtered card's original due) are absolute.
    assert_eq!(card(&col, "guid0003", 0).original_due, 1_795_652_315);
    assert_eq!(card(&col, "guid0004", 0).due, 4);
}

#[test]
fn update_if_newer_always_never() {
    let dir = TestDir::new();
    // Two days after the crt: later than the package notes' mtime (crt + ~15 h).
    let mut col = col_at(&dir, 0, FIXTURE_CRT + 2 * DAY);
    import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    let nid = col.note_id_by_guid("guid0001").unwrap().unwrap();
    let mut note = col.get_note(nid).unwrap().unwrap();
    note.fields[1] = "edited".into();
    // Our edit is newer than the package copy.
    col.update_note(&mut note).unwrap();

    let log = import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    assert!(log.updated.is_empty());
    assert_eq!(col.get_note(nid).unwrap().unwrap().fields[1], "edited");

    let never = ImportAnkiPackageOptions {
        update_notes: UpdateCondition::Never,
        ..ImportAnkiPackageOptions::default()
    };
    assert!(import(&mut col, "latest.apkg", never).updated.is_empty());

    let always = ImportAnkiPackageOptions {
        update_notes: UpdateCondition::Always,
        ..ImportAnkiPackageOptions::default()
    };
    let log = import(&mut col, "latest.apkg", always);
    assert_eq!(log.updated.len(), 1);
    assert_eq!(log.updated[0].id, nid);
    assert_eq!(col.get_note(nid).unwrap().unwrap().fields[1], "world");
}

#[test]
fn renamed_media_references_are_rewritten() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    // A different file already owns the name.
    col.add_media_file("fixture.png", b"not the package's image")
        .unwrap();
    import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT flds FROM notes WHERE flds LIKE '%<img%'")
        .unwrap();
    let flds: String = stmt.query_row([], |r| r.get(0)).unwrap();
    assert!(!flds.contains("src=\"fixture.png\""), "{flds}");
    let renamed = flds.split('"').nth(1).unwrap().to_owned();
    assert!(
        renamed.starts_with("fixture-") && renamed.ends_with(".png"),
        "{renamed}"
    );
    assert!(dir.path().join("col.media").join(&renamed).exists());
    assert_eq!(
        std::fs::read(dir.path().join("col.media/fixture.png")).unwrap(),
        b"not the package's image"
    );
}

#[test]
fn without_scheduling_cards_are_new() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let options = ImportAnkiPackageOptions {
        with_scheduling: false,
        ..ImportAnkiPackageOptions::default()
    };
    import(&mut col, "latest.apkg", options);
    assert_eq!(count(&col, "revlog"), 0);
    let all: Vec<Card> = col
        .storage
        .db()
        .prepare("SELECT id FROM cards")
        .unwrap()
        .query_map([], |r| r.get::<_, i64>(0))
        .unwrap()
        .map(|id| col.get_card(CardId(id.unwrap())).unwrap().unwrap())
        .collect();
    assert!(
        all.iter()
            .all(|c| c.queue == CardQueue::New && c.ctype == CardType::New)
    );
    assert!(all.iter().all(|c| c.original_deck_id.0 == 0));
    // APKG-NOSCHED-IMPORT-POSITIONS: Anki resets the package's cards as its exporter does
    // (rslib import_export/gather.rs:170-182, scheduler/new.rs:40-60), not to the note's
    // index: a card keeps its last position (a new card's due, a filtered new card's original
    // due, a review card's `pos`); flags go, remaining steps stay. latest.apkg has `pos` on
    // both review cards, so no card draws on nextPos. Real Anki 26.09.4 gives these values.
    let got: Vec<(i32, u8, u32)> = [
        ("guid0001", 0),
        ("guid0002", 0),
        ("guid0002", 1),
        ("guid0003", 0),
        ("guid0003", 1),
        ("guid0004", 0),
        ("guid0005", 0),
    ]
    .iter()
    .map(|&(guid, ord)| {
        let c = card(&col, guid, ord);
        (c.due, c.flags, c.remaining_steps)
    })
    .collect();
    assert_eq!(
        got,
        [
            (1, 0, 0),
            (2, 0, 0),
            (2, 0, 0),
            (3, 0, 2),
            (3, 0, 0),
            (4, 0, 0),
            (5, 0, 0)
        ]
    );
    // The filtered deck becomes a normal deck that keeps its cards.
    let cram = col.get_deck_by_name("Cram").unwrap().unwrap();
    assert!(!cram.is_filtered());
    assert_eq!(card(&col, "guid0003", 0).deck_id, cram.id);
}

#[test]
fn import_is_one_undoable_op() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let out = col
        .import_apkg(
            &fixture("latest.apkg"),
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap();
    assert_eq!(out.op, Op::Import);
    col.undo().unwrap();
    assert_eq!(count(&col, "notes"), 0);
    assert_eq!(count(&col, "cards"), 0);
}

#[test]
fn cancelled_import_changes_nothing() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let token = crate::progress::CancellationToken::new();
    token.cancel();
    let job = JobContext::new(token, |_| {});
    assert!(
        col.import_apkg(
            &fixture("latest.apkg"),
            ImportAnkiPackageOptions::default(),
            &job
        )
        .is_err()
    );
    assert_eq!(count(&col, "notes"), 0);
}

#[test]
fn memory_state_is_rounded_like_anki() {
    let mut data = CardData {
        fsrs_stability: Some(12.345_678),
        fsrs_difficulty: Some(5.432_19),
        ..CardData::default()
    };
    round_memory_state(&mut data);
    assert_eq!(data.fsrs_stability, Some(12.3457));
    assert_eq!(data.fsrs_difficulty, Some(5.432));
}

#[test]
fn media_reference_rewrite_handles_sound_and_escaped_names() {
    let renamed: HashMap<String, String> = [
        ("a&b.png".to_owned(), "a&b-1.png".to_owned()),
        ("s.mp3".to_owned(), "s-2.mp3".to_owned()),
    ]
    .into();
    assert_eq!(
        rewrite_media_refs("<img src=\"a&amp;b.png\"> [sound:s.mp3]", &renamed).unwrap(),
        "<img src=\"a&amp;b-1.png\"> [sound:s-2.mp3]"
    );
    assert_eq!(rewrite_media_refs("<img src=\"x.png\">", &renamed), None);
}

#[test]
fn media_reference_rewrite_replaces_whole_references_only() {
    // COLPKG-MEDIA-ANKI-NAMES (master Must): `con .png` → `con_.png` must not touch
    // `falcon .png`, nor text that merely contains the name.
    let renamed: HashMap<String, String> = [("con .png".to_owned(), "con_.png".to_owned())].into();
    assert_eq!(
        rewrite_media_refs(
            "<img src=\"falcon .png\"><img alt=\"con .png\" src=\"con .png\"> \
             [sound:falcon .png][sound:con .png] see con .png",
            &renamed
        )
        .unwrap(),
        "<img src=\"falcon .png\"><img alt=\"con .png\" src=\"con_.png\"> \
         [sound:falcon .png][sound:con_.png] see con .png"
    );
    // Only a longer name contains the renamed one: nothing to rewrite.
    assert_eq!(
        rewrite_media_refs("<img src=\"falcon .png\"> [sound:falcon .png]", &renamed),
        None
    );
    // Quoting styles and CSS `url()` (Jade counts it as a reference, A-Q12).
    assert_eq!(
        rewrite_media_refs(
            "<img src='con .png'><div style=\"background: url('con .png')\"></div>",
            &renamed
        )
        .unwrap(),
        "<img src='con_.png'><div style=\"background: url('con_.png')\"></div>"
    );
}

#[test]
fn media_reference_rewrite_is_linear_in_the_field_size() {
    // COLPKG-MEDIA-ANKI-NAMES round 1, finding 4: fields are untrusted package input. A 1 MB
    // field with 10,000 references (and the name 10,000 more times as plain text) is rewritten
    // with a bounded amount of scanning: at most four times the field's size, where checking
    // each occurrence against the whole field would scan it once per occurrence.
    let renamed: HashMap<String, String> = [("x.mp3".to_owned(), "y.mp3".to_owned())].into();
    let unit = format!("[sound:x.mp3] x.mp3 {}", "z".repeat(80));
    assert_eq!(unit.len(), 100);
    let field = unit.repeat(10_000);
    let expected = format!("[sound:y.mp3] x.mp3 {}", "z".repeat(80)).repeat(10_000);
    let _budget = crate::text::scan_budget::limit(4 * field.len());
    assert!(rewrite_media_refs(&field, &renamed) == Some(expected));
}

// --- PERF-IMPORT-GUID: the guid map is built once, like Anki (`notes.rs:338`) ---

/// `(guid, first field)` of every note in id order (the shape of `dup_guid.json`).
fn guid_snapshot(col: &Collection) -> Vec<(String, String)> {
    let ids: Vec<i64> = col
        .storage
        .db()
        .prepare("SELECT id FROM notes ORDER BY id")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    ids.into_iter()
        .map(|id| {
            let note = col.get_note(NoteId(id)).unwrap().unwrap();
            (note.guid, note.fields[0].clone())
        })
        .collect()
}

/// Compares with what real Anki 26.09.4 reported (`tools/parity/gen_dup_guid.py`).
fn expect_dup_guid(col: &Collection, log: &ImportLog, expected: &serde_json::Value) {
    let count = |k: &str| usize::try_from(expected[k].as_u64().unwrap()).unwrap();
    assert_eq!(log.new.len(), count("new"), "new");
    assert_eq!(log.updated.len(), count("updated"), "updated");
    assert_eq!(log.duplicate.len(), count("duplicate"), "duplicate");
    assert_eq!(log.conflicting.len(), count("conflicting"), "conflicting");
    assert_eq!(log.found_notes as usize, count("foundNotes"));
    let want: Vec<(String, String)> = expected["notes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| {
            (
                n[0].as_str().unwrap().to_owned(),
                n[1].as_str().unwrap().to_owned(),
            )
        })
        .collect();
    assert_eq!(guid_snapshot(col), want);
}

fn dup_guid_expected() -> serde_json::Value {
    serde_json::from_slice(&std::fs::read(fixture("dup_guid.json")).unwrap()).unwrap()
}

fn dup_guid_ids(col: &Collection) -> Vec<i64> {
    col.storage
        .db()
        .prepare("SELECT id FROM notes WHERE guid = 'dupguid' ORDER BY id")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn set_note(col: &Collection, id: i64, front: &str, mtime: i64) {
    col.storage
        .db()
        .execute(
            "UPDATE notes SET flds = ?1, mod = ?2 WHERE id = ?3",
            rusqlite::params![format!("{front}\u{1f}"), mtime, id],
        )
        .unwrap();
}

#[test]
fn two_package_notes_with_one_new_guid_are_both_added_like_anki() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    let log = import(
        &mut col,
        "dup_guid.apkg",
        ImportAnkiPackageOptions::default(),
    );
    expect_dup_guid(&col, &log, &dup_guid_expected()["fresh"]);
}

#[test]
fn one_target_note_with_the_guid_takes_both_package_notes_like_anki() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import(
        &mut col,
        "dup_guid.apkg",
        ImportAnkiPackageOptions::default(),
    );
    let ids = dup_guid_ids(&col);
    col.remove_notes(&[NoteId(ids[1])]).unwrap();
    let other = col.note_id_by_guid("uniqguid").unwrap().unwrap();
    col.remove_notes(&[other]).unwrap();
    set_note(&col, ids[0], "target", 1);
    let log = import(
        &mut col,
        "dup_guid.apkg",
        ImportAnkiPackageOptions::default(),
    );
    expect_dup_guid(&col, &log, &dup_guid_expected()["oneInTarget"]);
}

#[test]
fn guid_duplicated_in_the_target_resolves_to_the_highest_id_like_anki() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import(
        &mut col,
        "dup_guid.apkg",
        ImportAnkiPackageOptions::default(),
    );
    let ids = dup_guid_ids(&col);
    set_note(&col, ids[0], "target1", 1);
    set_note(&col, ids[1], "target2", 1);
    let log = import(
        &mut col,
        "dup_guid.apkg",
        ImportAnkiPackageOptions::default(),
    );
    expect_dup_guid(&col, &log, &dup_guid_expected()["twoInTarget"]);
}

/// Timing run for PERF-IMPORT-GUID, not part of the suite:
/// `JADE_IMPORT_30K=<dir> cargo nextest run -p jade-core --run-ignored only import_30k`.
/// The package (30 000 notes) is written once into `<dir>`; only the import is timed.
#[test]
#[ignore = "timing run, needs a quiet machine"]
fn import_30k_notes_timing() {
    let dir = std::path::PathBuf::from(std::env::var("JADE_IMPORT_30K").unwrap());
    let pkg = dir.join("30k.apkg");
    if !pkg.exists() {
        let tmp = TestDir::new();
        let mut src = col_in(&tmp, 0);
        let basic = src.get_notetype_by_name("Basic").unwrap().unwrap();
        for i in 0..30_000 {
            let mut note = src.new_note(basic.id).unwrap();
            note.fields = vec![format!("front {i}"), format!("back {i}")];
            src.add_note(&mut note, DeckId(1)).unwrap();
        }
        src.export_apkg(
            &pkg,
            crate::import_export::ExportAnkiPackageOptions {
                scope: crate::import_export::ExportScope::WholeCollection,
                with_scheduling: true,
                with_deck_configs: true,
                with_media: true,
                legacy: false,
            },
            &JobContext::none(),
        )
        .unwrap();
        return;
    }
    let tmp = TestDir::new();
    let mut dst = col_in(&tmp, 0);
    let start = std::time::Instant::now();
    let log = dst
        .import_apkg(
            &pkg,
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap()
        .output;
    eprintln!(
        "IMPORT_30K secs={:.2} new={}",
        start.elapsed().as_secs_f64(),
        log.new.len()
    );
    assert_eq!(log.new.len(), 30_000);
}

#[test]
fn guid_map_is_built_once_and_notes_are_never_looked_up_one_by_one() {
    let dir = TestDir::new();
    let mut src = col_in(&dir, 0);
    let basic = src.get_notetype_by_name("Basic").unwrap().unwrap();
    for i in 0..200 {
        let mut note = src.new_note(basic.id).unwrap();
        note.fields = vec![format!("front {i}"), format!("back {i}")];
        src.add_note(&mut note, DeckId(1)).unwrap();
    }
    let pkg = dir.file("many.apkg");
    src.export_apkg(
        &pkg,
        crate::import_export::ExportAnkiPackageOptions {
            scope: crate::import_export::ExportScope::WholeCollection,
            with_scheduling: true,
            with_deck_configs: true,
            with_media: true,
            legacy: false,
        },
        &JobContext::none(),
    )
    .unwrap();
    let dst_dir = TestDir::new();
    let mut dst = col_in(&dst_dir, 0);
    probe::reset();
    let log = dst
        .import_apkg(
            &pkg,
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap()
        .output;
    assert_eq!(log.new.len(), 200);
    assert_eq!(probe::maps_built(), 1);
    assert_eq!(probe::point_lookups(), 0);
}

/// latest.apkg with the "Basic" note type's sort field index set to `sort_field_idx`, and its
/// mtime one second later (an edited type; Anki's `Always` only rewrites a note type whose mtime
/// differs, notes.rs:521-531, APKG-NOTETYPE-ALWAYS-MTIME).
fn with_basic_sort_field(dir: &TestDir, sort_field_idx: u32) -> PathBuf {
    use crate::import_export::foreign::proto::NotetypeConfigProto;
    use prost::Message;

    super::answers_tests::patched_with(dir, "latest.apkg", move |db| {
        let (id, blob): (i64, Vec<u8>) = db
            .query_row(
                "SELECT id, config FROM notetypes WHERE name = 'Basic'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        let mut c = NotetypeConfigProto::decode(blob.as_slice()).unwrap();
        c.sort_field_idx = sort_field_idx;
        db.execute(
            "UPDATE notetypes SET config = ?1, mtime_secs = mtime_secs + 1 WHERE id = ?2",
            rusqlite::params![c.encode_to_vec(), id],
        )
        .unwrap();
    })
}

/// The "Basic" note type's id, after checking it has 2 fields and sort field 1.
fn basic_sorted_by_field_1(col: &Collection) -> NotetypeId {
    let ntid = col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .find(|n| n.name == "Basic")
        .unwrap()
        .id;
    let nt = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(nt.fields.len(), 2);
    assert_eq!(nt.config.sort_field_idx, 1);
    ntid
}

/// SORTFIELD-CLAMP-PARITY: a package whose note type names a sort field past its last field is
/// stored clamped to the last field, as Anki's `reposition_sort_idx` does on add
/// (rslib/src/notetype/mod.rs:347-366), and the imported notes' sort field comes from that field.
#[test]
fn imported_notetype_with_out_of_range_sortf_clamps_to_last_field() {
    let dir = TestDir::new();
    let pkg = with_basic_sort_field(&dir, 9);
    let mut col = col_without_stock(&dir, 0);
    super::answers_tests::try_import(&mut col, &pkg).unwrap();

    let ntid = basic_sorted_by_field_1(&col);
    assert_notes_sorted_by_field_1(&col, ntid);
}

/// SORTFIELD-CLAMP-PARITY (folds SORTFIELD-APKG-UPDATE-SFLD): an import that updates an existing
/// note type and moves its sort field refills the sort field of the notes already in the
/// collection and marks the schema modified, as Anki's `update_notes_for_changed_fields`
/// (rslib/src/notetype/schemachange.rs:76-94) does on the import's note type update.
#[test]
fn an_import_that_moves_the_sort_field_refills_existing_notes_and_marks_the_schema() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    col.storage
        .db()
        .execute("UPDATE col SET scm = 0", [])
        .unwrap();

    let pkg = with_basic_sort_field(&dir, 9);
    let options = ImportAnkiPackageOptions {
        update_notetypes: UpdateCondition::Always,
        ..ImportAnkiPackageOptions::default()
    };
    col.import_apkg(&pkg, options, &JobContext::none()).unwrap();

    let ntid = basic_sorted_by_field_1(&col);
    assert_notes_sorted_by_field_1(&col, ntid);
    assert!(col.schema_modified().unwrap().0 > 0);
}

/// The twin of the test above: an import that updates the note type without moving its sort
/// field leaves the schema and the existing notes' sort fields alone (schemachange.rs:77).
#[test]
fn an_import_that_keeps_the_sort_field_leaves_notes_and_schema_alone() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import(&mut col, "latest.apkg", ImportAnkiPackageOptions::default());
    col.storage
        .db()
        .execute("UPDATE col SET scm = 0", [])
        .unwrap();
    let sort_fields = |col: &Collection| -> Vec<(i64, Option<String>)> {
        let nids: Vec<i64> = col
            .storage
            .db()
            .prepare("SELECT id FROM notes ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        nids.into_iter()
            .map(|id| (id, col.get_note(NoteId(id)).unwrap().unwrap().sort_field))
            .collect()
    };
    let before = sort_fields(&col);
    assert!(!before.is_empty());

    let options = ImportAnkiPackageOptions {
        update_notetypes: UpdateCondition::Always,
        ..ImportAnkiPackageOptions::default()
    };
    col.import_apkg(&fixture("latest.apkg"), options, &JobContext::none())
        .unwrap();

    assert_eq!(col.schema_modified().unwrap().0, 0);
    assert_eq!(sort_fields(&col), before);
}

/// Every note of `ntid` takes its sort field from field 1.
fn assert_notes_sorted_by_field_1(col: &Collection, ntid: NotetypeId) {
    let nids: Vec<NoteId> = col
        .storage
        .db()
        .prepare("SELECT id FROM notes WHERE mid = ?1")
        .unwrap()
        .query_map([ntid.0], |r| Ok(NoteId(r.get(0)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert!(!nids.is_empty());
    for nid in nids {
        let note = col.get_note(nid).unwrap().unwrap();
        let expected = crate::text::strip_html_preserving_media_filenames(&note.fields[1]);
        assert!(!expected.is_empty(), "{nid:?}");
        assert_eq!(
            note.sort_field.as_deref(),
            Some(expected.as_ref()),
            "{nid:?}"
        );
    }
}
