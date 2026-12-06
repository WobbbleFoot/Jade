//! APKG-UPDATE-REORDER: an `.apkg` that updates a note type the collection already has. The
//! expected states are what real Anki 26.09.4 left behind (`tools/parity/gen_apkg_update.py` ->
//! `crates/testkit/fixtures/parity/packages/apkg_update.json`); the generator's header explains
//! each package and scenario.

use super::tests::{add_notes, cancel_on_card_generation, col_without_stock, fixture};
use super::*;
use crate::import_export::package::test_writer::TestDir;

const GUID: &str = "updguid";
const NOTETYPE: &str = "Basic (optional reversed card)";

fn update_fixture() -> serde_json::Value {
    serde_json::from_slice(&std::fs::read(fixture("apkg_update.json")).unwrap()).unwrap()
}

/// The fixture's scenario `name`: `(packages, expected output)`.
fn scenario(name: &str) -> (Vec<String>, serde_json::Value) {
    let doc = update_fixture();
    let found = doc["scenarios"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == name)
        .unwrap()
        .clone();
    let packages = found["packages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().unwrap().to_owned())
        .collect();
    (packages, found["output"].clone())
}

/// The generator's options: with scheduling, note types always updated (an added note type gets
/// the wall-clock mtime, so IfNewer would never update it).
fn import(col: &mut Collection, package: &str) {
    import_with(col, package, &JobContext::none()).unwrap();
}

fn import_with(col: &mut Collection, package: &str, job: &JobContext) -> Result<()> {
    let options = ImportAnkiPackageOptions {
        with_scheduling: true,
        update_notetypes: UpdateCondition::Always,
        ..ImportAnkiPackageOptions::default()
    };
    col.import_apkg(&fixture(package), options, job).map(|_| ())
}

fn scm(col: &Collection) -> i64 {
    col.storage
        .db()
        .query_row("SELECT scm FROM col", [], |r| r.get(0))
        .unwrap()
}

/// The collection in the generator's `state()` shape (without `schemaMarked`).
fn state(col: &Collection) -> serde_json::Value {
    let ntid = col.storage.get_notetype_id(NOTETYPE).unwrap().unwrap();
    let nt = col.get_notetype(ntid).unwrap().unwrap();
    let nid = col.note_id_by_guid(GUID).unwrap().unwrap();
    let note = col.get_note(nid).unwrap().unwrap();
    let sfld: String = col
        .storage
        .db()
        .query_row(
            "SELECT CAST(sfld AS TEXT) FROM notes WHERE id = ?1",
            [nid.0],
            |r| r.get(0),
        )
        .unwrap();
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT id, ord, type, queue, ivl, did FROM cards WHERE nid = ?1 ORDER BY ord")
        .unwrap();
    let rows: Vec<(i64, u16, i64, i64, i64, i64)> = stmt
        .query_map([nid.0], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let cards: Vec<serde_json::Value> = rows
        .into_iter()
        .map(|(id, ord, ctype, queue, ivl, did)| {
            serde_json::json!({
                "ord": ord,
                "template": nt.templates[usize::from(ord)].name,
                "type": ctype,
                "queue": queue,
                "ivl": ivl,
                "deck": col.get_deck(DeckId(did)).unwrap().unwrap().name,
                "copiedFromPackage": id == 200_101,
            })
        })
        .collect();
    serde_json::json!({
        "fieldNames": nt.fields.iter().map(|f| f.name.clone()).collect::<Vec<_>>(),
        "templateNames": nt.templates.iter().map(|t| t.name.clone()).collect::<Vec<_>>(),
        "templateFronts": nt.templates.iter().map(|t| t.config.q_format.clone()).collect::<Vec<_>>(),
        "sortField": nt.config.sort_field_idx,
        "noteFields": note.fields,
        "sfld": sfld,
        "cards": cards,
    })
}

/// Runs scenario `name` (first package, then the rest) in a fresh collection, as the generator.
fn run(name: &str) -> (serde_json::Value, serde_json::Value) {
    let (packages, expected) = scenario(name);
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import(&mut col, &packages[0]);
    // A sentinel, not the current value: the clock is fixed, so marking the schema again at the
    // same instant would write the same scm.
    const SENTINEL: i64 = 1;
    col.storage
        .db()
        .execute("UPDATE col SET scm = ?1", [SENTINEL])
        .unwrap();
    for package in &packages[1..] {
        import(&mut col, package);
    }
    let mut got = state(&col);
    got["schemaMarked"] = serde_json::json!(scm(&col) != SENTINEL);
    (got, expected)
}

/// (a) Anki generates cards for the existing notes when a template front changed
/// (`rslib/src/notetype/schemachange.rs:155-167`, `cardgen.rs:269-290`): the note gets card 2.
#[test]
fn changed_front_generates_the_missing_card_like_anki() {
    let (got, expected) = run("front");
    assert_eq!(got, expected);
}

/// (b) Guard: fronts unchanged (only the CSS): no card added, schema not marked.
#[test]
fn unchanged_fronts_add_no_card_like_anki() {
    let (got, expected) = run("css");
    assert_eq!(got, expected);
}

/// (b) Guard, from Anki's source rather than the fixture: with the fronts unchanged Anki does not
/// generate cards at all (`should_generate_cards`, schemachange.rs:162-167), so a card the note
/// is missing (its front now renders) stays missing after a CSS-only update.
#[test]
fn unchanged_fronts_never_generate_a_missing_card() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import(&mut col, "apkg_update_v1.apkg");
    // "Add Reverse" filled behind the card generator's back: card 2 is due but absent.
    col.storage
        .db()
        .execute(
            "UPDATE notes SET flds = 'front\u{1f}back\u{1f}y' WHERE guid = ?1",
            [GUID],
        )
        .unwrap();
    import(&mut col, "apkg_update_css.apkg");
    let ords: Vec<i64> = state(&col)["cards"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["ord"].as_i64().unwrap())
        .collect();
    assert_eq!(ords, [0]);
}

/// (c) A schema-11 note type keeps its array order; the JSON `ord`s are renumbered, as Anki's
/// upgrade (`rslib/src/storage/notetype/mod.rs:344-370`, `:161-173`).
#[test]
fn schema11_array_order_wins_over_json_ords_like_anki() {
    let (got, expected) = run("legacyPermuted");
    assert_eq!(got, expected);
}

/// (d) A schema-11 note type with field ords [0, 2, 3] and a moved sort field is the same schema:
/// the update marks the schema modified and refills sfld (`schemachange.rs:74-96`).
#[test]
fn schema11_gapped_ords_still_move_the_sort_field_like_anki() {
    let (got, expected) = run("legacySortf");
    assert_eq!(got, expected);
}

/// (e) Guard: a card the collection already has for (note, ord) blocks the package's card for the
/// same pair (Anki `apkg/import/cards.rs:47`, `:131`). Here card 2 is generated by the user op
/// before the import; Anki's `front` scenario ends in the same state (its card 2 came from the
/// import's own card generation).
#[test]
fn existing_card_blocks_the_package_card_for_the_same_ord() {
    let (packages, mut expected) = scenario("front");
    assert_eq!(packages, ["apkg_update_v1.apkg", "apkg_update_front.apkg"]);
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import(&mut col, &packages[0]);
    let ntid = col.storage.get_notetype_id(NOTETYPE).unwrap().unwrap();
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    nt.templates[1].config.q_format = "{{Back}}".to_owned();
    col.update_notetype(nt).unwrap();
    import(&mut col, &packages[1]);
    expected.as_object_mut().unwrap().remove("schemaMarked");
    assert_eq!(state(&col), expected);
}

/// APKG-BLOCKED-CARD-REVLOG-PIN: the package's card 2 (a review card, id 200101) is blocked by
/// the card 2 that the note type update generates for the same (note, ord) (Anki
/// `apkg/import/cards.rs:47`, `:131`), so its review history stays behind: only imported cards
/// bring revlog rows (`import_revlog` :110-119). The generated card goes to the template's deck,
/// else the deck the note's cards share, else Default (`notetype/cardgen.rs:150`, `:204-224`,
/// `deck_for_adding` :346-361: a template deck that isn't a normal deck falls back to Default).
#[test]
fn a_blocked_package_card_brings_no_review_history() {
    // (template deck: none, "Tpl" or a missing id) -> deck of the generated card 2.
    for (template_deck, want) in [(None, "Mine"), (Some("Tpl"), "Tpl"), (Some("?"), "Default")] {
        let dir = TestDir::new();
        let mut col = col_without_stock(&dir, 0);
        import(&mut col, "apkg_update_v1.apkg");
        col.storage.begin_trx().unwrap();
        let mine = col.get_or_create_normal_deck("Mine").unwrap();
        let tpl = col.get_or_create_normal_deck("Tpl").unwrap();
        col.storage.commit_trx().unwrap();
        // Card 1 moves to "Mine": the deck the note's cards share.
        col.storage
            .db()
            .execute("UPDATE cards SET did = ?1", [mine.0])
            .unwrap();
        let target_deck = match template_deck {
            Some("Tpl") => tpl.0,
            Some(_) => 999_999,
            None => 0,
        };
        let pkg = super::answers_tests::patched_package(
            &dir,
            "apkg_update_front.apkg",
            "front-revlog",
            |db| {
                db.execute(
                    "INSERT INTO revlog VALUES (1795600000123, 200101, -1, 3, 5, 1, 2500, 6000, 1)",
                    [],
                )
                .unwrap();
                let ntid: i64 = db
                    .query_row("SELECT ntid FROM templates WHERE ord = 1", [], |r| r.get(0))
                    .unwrap();
                let blob: Vec<u8> = db
                    .query_row("SELECT config FROM templates WHERE ord = 1", [], |r| {
                        r.get(0)
                    })
                    .unwrap();
                let mut config =
                    <crate::import_export::foreign::proto::TemplateConfigProto as prost::Message>::decode(
                        blob.as_slice(),
                    )
                    .unwrap();
                config.target_deck_id = target_deck;
                db.execute(
                    "UPDATE templates SET config = ?1 WHERE ntid = ?2 AND ord = 1",
                    rusqlite::params![prost::Message::encode_to_vec(&config), ntid],
                )
                .unwrap();
            },
        );
        let options = ImportAnkiPackageOptions {
            with_scheduling: true,
            update_notetypes: UpdateCondition::Always,
            ..ImportAnkiPackageOptions::default()
        };
        col.import_apkg(&pkg, options, &JobContext::none()).unwrap();
        let cards = state(&col)["cards"].clone();
        let card2 = &cards.as_array().unwrap()[1];
        assert_eq!(card2["ord"], 1, "{template_deck:?}");
        assert_eq!(card2["copiedFromPackage"], false, "{template_deck:?}");
        assert_eq!(card2["type"], 0, "{template_deck:?}: generated, new");
        assert_eq!(card2["deck"], want, "{template_deck:?}");
        let revlog: i64 = col
            .storage
            .db()
            .query_row("SELECT count() FROM revlog", [], |r| r.get(0))
            .unwrap();
        assert_eq!(
            revlog, 0,
            "{template_deck:?}: the blocked card's history stays behind"
        );
    }
}

/// The batch path (one context, one grouped card query) on many notes gives each note what the
/// per-note rule says: card 2 only where Back renders, in the home deck of the note's card 1,
/// sharing card 1's position while card 1 is new; a note without cards stays without (Anki skips
/// it). Card 1 of the "Other" notes sits in a filtered deck: the sibling goes to the home deck
/// (`odid`) and shares the home position (`odue`).
#[test]
fn changed_front_generates_for_many_notes() {
    const NOTES: usize = 240;
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import(&mut col, "apkg_update_v1.apkg");
    let ntid = col.storage.get_notetype_id(NOTETYPE).unwrap().unwrap();
    col.storage.begin_trx().unwrap();
    let other = col.get_or_create_normal_deck("Other").unwrap();
    col.storage.commit_trx().unwrap();
    let mut nids = Vec::new();
    for i in 0..NOTES {
        let mut note = col.new_note(ntid).unwrap();
        note.fields[0] = format!("front {i}");
        note.fields[1] = if i % 4 == 0 {
            String::new()
        } else {
            format!("back {i}")
        };
        let deck = if i % 4 == 1 { other } else { DeckId::DEFAULT };
        col.add_note(&mut note, deck).unwrap();
        nids.push(note.id);
    }
    for (i, nid) in nids.iter().enumerate() {
        let db = col.storage.db();
        if i % 4 == 2 {
            db.execute("DELETE FROM cards WHERE nid = ?1", [nid.0])
                .unwrap();
        } else if i % 5 == 0 {
            db.execute(
                "UPDATE cards SET type = 2, queue = 2, ivl = 3, due = 7 WHERE nid = ?1",
                [nid.0],
            )
            .unwrap();
        }
    }
    let mut filtered = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    filtered.config.search_terms = vec![crate::decks::FilteredSearchTerm {
        search: "deck:Other".into(),
        limit: 1000,
        order: crate::decks::FilteredSearchOrder::Due,
    }];
    let filtered_id = col.add_or_update_filtered_deck(filtered).unwrap().output;
    import(&mut col, "apkg_update_front.apkg");
    let mut new_in_filtered = 0;
    for (i, nid) in nids.iter().enumerate() {
        let cards = col.get_cards_of_note(*nid).unwrap();
        if i % 4 == 2 {
            assert!(
                cards.is_empty(),
                "note {i}: a note without cards is skipped"
            );
            continue;
        }
        if i % 4 == 0 {
            assert_eq!(cards.len(), 1, "note {i}: empty Back, no card 2");
            continue;
        }
        assert_eq!(cards.len(), 2, "note {i}");
        let (first, second) = (&cards[0], &cards[1]);
        assert_eq!(
            (first.template_idx, second.template_idx),
            (0, 1),
            "note {i}"
        );
        let in_filtered = first.original_deck_id.0 != 0;
        let (home, position) = if in_filtered {
            assert_eq!(first.deck_id, filtered_id, "note {i}");
            (first.original_deck_id, first.original_due)
        } else {
            (first.deck_id, first.due)
        };
        assert_eq!(second.deck_id, home, "note {i}: home deck of card 1");
        assert_eq!(second.original_deck_id, DeckId(0), "note {i}");
        assert_eq!(second.ctype, CardType::New, "note {i}");
        if first.ctype == CardType::New {
            new_in_filtered += usize::from(in_filtered);
            assert_eq!(second.due, position, "note {i}: shares card 1's position");
        } else {
            assert!(second.due > 0, "note {i}: a fresh position");
        }
    }
    assert!(new_in_filtered > 0, "the filtered case was exercised");
    // The fixture's own note (guid `updguid`) is handled in the same pass.
    assert_eq!(state(&col)["cards"].as_array().unwrap().len(), 2);
}

/// APKG-UPDATE-CANCEL: Cancel during the card generation after a no-merge note type update (a
/// changed front) stops it (Anki checks per note, apkg/import/notes.rs:344-346); the import's
/// one transaction rolls back, so the type keeps its old front and no card is added. With more
/// than 256 notes, a loop that went on after the cancel would report again at note 256.
#[test]
fn cancel_during_card_generation_after_an_update_changes_nothing() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import(&mut col, "apkg_update_v1.apkg");
    let ntid = col.storage.get_notetype_id(NOTETYPE).unwrap().unwrap();
    add_notes(&mut col, ntid, 300);
    let before = state(&col);
    let cards_before = card_count(&col);
    let (job, seen) = cancel_on_card_generation();
    let err = import_with(&mut col, "apkg_update_front.apkg", &job).unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::Interrupted);
    assert_eq!(
        *seen.lock().unwrap(),
        [0],
        "the loop stops at the first check"
    );
    assert_eq!(state(&col), before);
    assert_eq!(card_count(&col), cards_before);
}

fn card_count(col: &Collection) -> i64 {
    col.storage
        .db()
        .query_row("SELECT count() FROM cards", [], |r| r.get(0))
        .unwrap()
}
