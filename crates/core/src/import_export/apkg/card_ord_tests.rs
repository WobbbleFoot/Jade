//! APKG-CARD-ORD-CHECK: card ords with no template (orphan cards) in an `.apkg`. These are parity
//! pins: Jade already behaves as Anki here. The packages and the expected states are what real
//! Anki 26.09.4 wrote and left behind (`tools/parity/gen_apkg_card_ord.py` ->
//! `crates/testkit/fixtures/parity/packages/apkg_card_ord.json`); the generator's header explains
//! each package and scenario, and ANKI_ANALYSIS §20.1 has the rule.

use super::tests::{col_without_stock, fixture};
use super::*;
use crate::import_export::package::test_writer::TestDir;

/// Jade's Check Database key for "cards with missing template" (`dbcheck/check.rs`, private there).
const MISSING_TEMPLATE: &str = "dbcheck.cardsWithMissingTemplate";

/// The fixture's scenario `name`: `(packages, expected output)`.
fn scenario(name: &str) -> (Vec<String>, serde_json::Value) {
    let doc: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixture("apkg_card_ord.json")).unwrap()).unwrap();
    assert_eq!(doc["ankiVersion"], "26.09.4");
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

/// The generator's options: with scheduling, note types always updated. The log in the
/// generator's shape.
fn import(col: &mut Collection, package: &str) -> serde_json::Value {
    let options = ImportAnkiPackageOptions {
        with_scheduling: true,
        update_notetypes: UpdateCondition::Always,
        ..ImportAnkiPackageOptions::default()
    };
    let log = col
        .import_apkg(&fixture(package), options, &JobContext::none())
        .unwrap()
        .output;
    serde_json::json!({
        "new": log.new.len(),
        "updated": log.updated.len(),
        "duplicate": log.duplicate.len(),
    })
}

/// Every note in the generator's `state()` shape: guid -> note type, templates, fields, cards
/// (`template` is the card's template name, null for a cloze card or an ord with no template).
fn state(col: &Collection) -> serde_json::Value {
    let rows: Vec<(i64, String, i64)> = col
        .storage
        .db()
        .prepare("SELECT id, guid, mid FROM notes ORDER BY guid")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let mut notes = serde_json::Map::new();
    for (nid, guid, mid) in rows {
        let nt = col.get_notetype(NotetypeId(mid)).unwrap().unwrap();
        let note = col.get_note(NoteId(nid)).unwrap().unwrap();
        let cards: Vec<serde_json::Value> = col
            .storage
            .db()
            .prepare("SELECT ord, type FROM cards WHERE nid = ?1 ORDER BY ord")
            .unwrap()
            .query_map([nid], |r| Ok((r.get::<_, u16>(0)?, r.get::<_, i64>(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .map(|(ord, ctype)| {
                let template = if nt.is_cloze() {
                    None
                } else {
                    nt.templates.get(usize::from(ord)).map(|t| t.name.clone())
                };
                serde_json::json!({ "ord": ord, "template": template, "type": ctype })
            })
            .collect();
        notes.insert(
            guid,
            serde_json::json!({
                "notetype": nt.name,
                "templateNames": nt.templates.iter().map(|t| t.name.clone()).collect::<Vec<_>>(),
                "templateOrds": nt.templates.iter().map(|t| t.ord).collect::<Vec<_>>(),
                "fields": note.fields,
                "cards": cards,
            }),
        );
    }
    serde_json::Value::Object(notes)
}

fn scm(col: &Collection) -> i64 {
    col.storage
        .db()
        .query_row("SELECT scm FROM col", [], |r| r.get(0))
        .unwrap()
}

/// Runs scenario `name` as the generator: the packages in order into a fresh collection, then
/// (for the `*CheckDatabase` scenarios) Check Database. Returns `(got, expected)`.
fn run(name: &str) -> (serde_json::Value, serde_json::Value) {
    let (packages, expected) = scenario(name);
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    // A sentinel, not the current value: the clock is fixed, so marking the schema at the same
    // instant would write the same scm.
    const SENTINEL: i64 = 1;
    col.storage
        .db()
        .execute("UPDATE col SET scm = ?1", [SENTINEL])
        .unwrap();
    let imports: Vec<serde_json::Value> = packages.iter().map(|p| import(&mut col, p)).collect();
    let mut got = serde_json::json!({ "imports": imports, "notes": state(&col) });
    if expected.get("checkDatabase").is_some() {
        let out = col.check_database(&JobContext::none()).unwrap().output;
        let removed = out
            .problems
            .iter()
            .find(|(key, _)| key == MISSING_TEMPLATE)
            .map_or(0, |(_, n)| *n);
        got["missingTemplateRemoved"] = serde_json::json!(removed);
        got["notesAfterCheck"] = state(&col);
    } else {
        got["schemaMarked"] = serde_json::json!(scm(&col) != SENTINEL);
    }
    (got, expected)
}

/// The count in Anki's "Deleted N card(s) with missing template." message (0 when absent). The
/// message wraps the number in bidi isolates, so only the digits are kept.
fn anki_missing_template_count(expected: &serde_json::Value) -> u32 {
    expected["checkDatabase"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m.as_str().unwrap())
        .find(|m| m.contains("missing template"))
        .map_or(0, |m| {
            m.chars()
                .filter(char::is_ascii_digit)
                .collect::<String>()
                .parse()
                .unwrap()
        })
}

/// (a) Anki imports a card whose ord has no template with that ord as is: no check, no remap
/// outside merge mode (`apkg/import/cards.rs:100-108`, `:130-133`, `:166-174`), and no card
/// generation for the imported notes (`ordOnly` keeps only its ord-4 card).
#[test]
fn orphan_card_ord_is_imported_as_is_like_anki() {
    let (got, expected) = run("orphans");
    assert_eq!(
        expected["notes"]["ordExtra"]["cards"][1]["ord"], 4,
        "fixture shape"
    );
    assert_eq!(got, expected);
}

/// (b) Check Database removes a non-cloze card whose ord has no template
/// (`dbcheck.rs:281-282`, `:376-393`) and then generates the cards the note is missing
/// (`update_note_inner_generating_cards`, `dbcheck.rs:298-308`): `ordOnly` gets card 1 back.
/// Jade gets there through its notes-without-cards pass, which only covers a note left with no
/// card; the fixture's `gappedCheckDatabase` scenario (a note that keeps another card) is a known
/// difference, not pinned here (APKG-CARD-ORD-CHECK report).
#[test]
fn orphan_card_is_removed_by_check_database_like_anki() {
    let (mut got, mut expected) = run("orphansCheckDatabase");
    let anki_removed = anki_missing_template_count(&expected);
    assert_eq!(anki_removed, 2);
    assert_eq!(got["missingTemplateRemoved"], anki_removed);
    got.as_object_mut()
        .unwrap()
        .remove("missingTemplateRemoved");
    expected.as_object_mut().unwrap().remove("checkDatabase");
    assert_eq!(got, expected);
}

/// (c) A cloze card's ord is never checked against the template count: imported as is, and
/// Check Database keeps it (`remove_cards_without_template` returns early for cloze,
/// `dbcheck.rs:381-383`).
#[test]
fn cloze_orphan_ord_is_kept_like_anki() {
    let (got, expected) = run("orphansCheckDatabase");
    for key in ["notes", "notesAfterCheck"] {
        let ords: Vec<&serde_json::Value> = expected[key]["ordCloze"]["cards"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| &c["ord"])
            .collect();
        assert_eq!(ords, [0, 6], "{key}");
        assert_eq!(got[key]["ordCloze"], expected[key]["ordCloze"], "{key}");
    }
}

/// (d) A schema-18 package whose template rows have gapped ords (0, 2): the note type is saved
/// with ords renumbered 0, 1 (`storage/notetype/mod.rs:220-225`), while the card keeps ord 2, so
/// template 2 has no card and the card has no template, as in Anki.
#[test]
fn schema18_gapped_template_ords_leave_orphan_cards() {
    let (got, expected) = run("gapped");
    assert_eq!(
        expected["notes"]["gapped"]["templateOrds"],
        serde_json::json!([0, 1])
    );
    assert_eq!(got, expected);
}

/// Probe (update path): v1 (template ords 0, 1), then the same note type with gapped ords (0, 2)
/// and the note's card at ord 2. Anki changes nothing on the note type (no card removed or
/// moved, schema not marked; `schemachange.rs:34-57`, `:123-160`), reports the note as a
/// duplicate and still imports the ord-2 card as an orphan next to cards 0 and 1.
#[test]
fn schema18_gapped_template_ords_on_update_like_anki() {
    let (got, expected) = run("gappedUpdate");
    assert_eq!(got, expected);
}
