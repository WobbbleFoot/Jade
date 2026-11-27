//! PARITY-EXPORT: a deck built from scratch in Athena (no fixture) must export to `.apkg`
//! (latest and legacy) that real Anki 26.09.4 imports unchanged. The literal expectations below
//! are asserted here against the source collection, then written (with the source's scheduling
//! state) to `scratch-expected.json` for `tools/parity/check_export.py`.
//!
//! `ATHENA_EXPORT_DIR=$PWD/target/export cargo nextest run -p athena-core scratch_deck_exports`

use std::path::PathBuf;
use std::sync::Arc;

use serde_json::{Value, json};

use super::*;
use crate::collection::CollectionBuilder;
use crate::ids::CardId;
use crate::import_export::package::test_writer::TestDir;
use crate::notes::Note;
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype, StockNotetypeKind};
use crate::scheduler::answering::CardAnswer;
use crate::scheduler::states::{CardState, Rating};
use crate::time::FixedClock;

const START: i64 = 1_800_000_000;
const DECK: &str = "Athena Scratch::Spanish";
const MEDIA_NAME: &str = "scratch-pic.png";
const MEDIA_BYTES: &[u8] = b"\x89PNG\r\n\x1a\nathena-scratch-media-bytes";

fn answer(col: &mut Collection, id: CardId, rating: Rating) {
    let s = col.get_scheduling_states(id).unwrap();
    let new_state: CardState = match rating {
        Rating::Again => s.again,
        Rating::Hard => s.hard,
        Rating::Good => s.good,
        Rating::Easy => s.easy,
    };
    let a = CardAnswer {
        card_id: id,
        current_state: s.current,
        new_state,
        rating,
        answered_at: col.now_millis(),
        milliseconds_taken: 4_000,
        custom_data: None,
    };
    col.answer_card(&a).unwrap();
}

fn field(name: &str) -> NoteField {
    NoteField {
        name: name.into(),
        ..NoteField::default()
    }
}

fn template(name: &str, q: &str, a: &str) -> CardTemplate {
    CardTemplate {
        name: name.into(),
        config: CardTemplateConfig {
            q_format: q.into(),
            a_format: a.into(),
            ..CardTemplateConfig::default()
        },
        ..CardTemplate::default()
    }
}

fn add(col: &mut Collection, nt: crate::ids::NotetypeId, fields: &[&str], tags: &[&str]) -> Note {
    let deck = col.add_deck(DECK).unwrap().output;
    let mut note = col.new_note(nt).unwrap();
    note.fields = fields.iter().map(|s| (*s).to_owned()).collect();
    note.tags = tags.iter().map(|s| (*s).to_owned()).collect();
    col.add_note(&mut note, deck).unwrap();
    note
}

#[test]
fn scratch_deck_exports() {
    let dir = TestDir::new();
    let clock = FixedClock::at_secs(START);
    let mut col = CollectionBuilder::new(dir.file("scratch.anki2"))
        .clock(Arc::new(clock.clone()))
        .build()
        .unwrap();
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();

    let basic = col
        .get_notetype_by_name("Basic")
        .unwrap()
        .map(|n| n.id)
        .unwrap_or_else(|| {
            let nt = col.stock_notetype(StockNotetypeKind::Basic).unwrap();
            col.add_notetype(nt).unwrap().output
        });
    let cloze = col
        .get_notetype_by_name("Cloze")
        .unwrap()
        .map(|n| n.id)
        .unwrap_or_else(|| {
            let nt = col.stock_notetype(StockNotetypeKind::Cloze).unwrap();
            col.add_notetype(nt).unwrap().output
        });
    let custom = col
        .add_notetype(Notetype {
            name: "Scratch Vocab".into(),
            fields: vec![field("Word"), field("Meaning"), field("Example")],
            templates: vec![
                template(
                    "Recognise",
                    "{{Word}}",
                    "{{FrontSide}}<hr id=answer>{{Meaning}}<br>{{Example}}",
                ),
                template(
                    "Produce",
                    "{{Meaning}}",
                    "{{FrontSide}}<hr id=answer>{{Word}}",
                ),
            ],
            ..Notetype::default()
        })
        .unwrap()
        .output;

    let stored = col.add_media_file(MEDIA_NAME, MEDIA_BYTES).unwrap();
    assert_eq!(stored, MEDIA_NAME);
    let img = format!("<img src=\"{MEDIA_NAME}\">");

    let n_basic = add(&mut col, basic, &["perro", "dog"], &["animals", "a1"]);
    let n_custom = add(
        &mut col,
        custom,
        &["gato", &format!("cat {img}"), "El gato duerme."],
        &["animals"],
    );
    let n_cloze = add(
        &mut col,
        cloze,
        &["Madrid es la {{c1::capital}} de {{c2::España}}.", "geo"],
        &["geo", "europe::spain"],
    );
    // A second, untouched basic note stays entirely new.
    add(&mut col, basic, &["casa", "house"], &[]);

    // Graded reviews, with time moving between them.
    let basic_card = col.get_cards_of_note(n_basic.id).unwrap()[0].id;
    let custom_cards = col.get_cards_of_note(n_custom.id).unwrap();
    let cloze_cards = col.get_cards_of_note(n_cloze.id).unwrap();
    assert_eq!(custom_cards.len(), 2);
    assert_eq!(cloze_cards.len(), 2);

    answer(&mut col, basic_card, Rating::Good);
    clock.advance_secs(11 * 60);
    answer(&mut col, basic_card, Rating::Good);
    clock.advance_days(2);
    answer(&mut col, basic_card, Rating::Good);
    answer(&mut col, custom_cards[0].id, Rating::Again);
    clock.advance_secs(30);
    answer(&mut col, cloze_cards[0].id, Rating::Easy);

    // Literal expectations on the source (what we promise real Anki will see).
    let reps = |id: CardId| col.get_card(id).unwrap().unwrap().reps;
    assert_eq!(reps(basic_card), 3);
    assert_eq!(reps(custom_cards[0].id), 1);
    assert_eq!(reps(custom_cards[1].id), 0);
    assert_eq!(reps(cloze_cards[0].id), 1);
    let revlog_total: usize = [basic_card, custom_cards[0].id, cloze_cards[0].id]
        .iter()
        .map(|id| col.get_revlog_for_card(*id).unwrap().len())
        .sum();
    assert_eq!(revlog_total, 5);

    let crt: i64 = col
        .storage
        .db()
        .query_row("SELECT crt FROM col", [], |r| r.get(0))
        .unwrap();
    let expected = describe(&mut col, crt);

    for (legacy, name) in [
        (false, "athena-scratch-latest.apkg"),
        (true, "athena-scratch-legacy.apkg"),
    ] {
        let out = dir.file(name);
        let exported = col
            .export_apkg(
                &out,
                ExportAnkiPackageOptions {
                    scope: ExportScope::WholeCollection,
                    with_scheduling: true,
                    with_deck_configs: true,
                    with_media: true,
                    legacy,
                },
                &JobContext::none(),
            )
            .unwrap();
        assert_eq!(exported, 4, "four notes exported");
        assert!(Collection::inspect_package(&out).is_ok());
        if let Some(keep) = std::env::var_os("ATHENA_EXPORT_DIR") {
            let keep = PathBuf::from(keep);
            std::fs::create_dir_all(&keep).unwrap();
            std::fs::copy(&out, keep.join(name)).unwrap();
        }
    }
    if let Some(keep) = std::env::var_os("ATHENA_EXPORT_DIR") {
        std::fs::write(
            PathBuf::from(keep).join("scratch-expected.json"),
            serde_json::to_string_pretty(&expected).unwrap(),
        )
        .unwrap();
    }
}

/// Everything Anki must reproduce, read from the source collection.
fn describe(col: &mut Collection, crt: i64) -> Value {
    let mut notes = Vec::new();
    let mut cards = Vec::new();
    let mut revlog = Vec::new();
    let ids = col
        .search_notes("", crate::search::SearchOrder::None)
        .unwrap();
    for id in ids {
        let n = col.get_note(id).unwrap().unwrap();
        let nt = col.get_notetype(n.notetype_id).unwrap().unwrap();
        notes.push(json!({
            "guid": n.guid,
            "notetype": nt.name,
            "templates": nt.templates.iter().map(|t| t.name.clone()).collect::<Vec<_>>(),
            "fields": n.fields,
            "tags": n.tags,
        }));
        for c in col.get_cards_of_note(n.id).unwrap() {
            let deck = col.get_deck(c.deck_id).unwrap().unwrap().name;
            cards.push(json!({
                "guid": n.guid, "ord": c.template_idx, "deck": deck,
                "type": c.ctype as i64, "queue": c.queue as i64, "due": c.due,
                "ivl": c.interval, "factor": c.ease_factor, "reps": c.reps,
                "lapses": c.lapses, "flags": c.flags,
            }));
            for r in col.get_revlog_for_card(c.id).unwrap() {
                revlog.push(json!({
                    "id": r.id.0, "guid": n.guid, "ord": c.template_idx,
                    "ease": r.button_chosen, "ivl": r.interval, "lastIvl": r.last_interval,
                    "factor": r.ease_factor,
                }));
            }
        }
    }
    json!({
        "crt": crt,
        "deck": DECK,
        "notes": notes,
        "cards": cards,
        "revlog": revlog,
        "media": { MEDIA_NAME: MEDIA_BYTES.iter().map(|b| format!("{b:02x}")).collect::<String>() },
    })
}
