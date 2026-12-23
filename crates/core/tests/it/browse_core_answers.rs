//! BROWSE-WIRE part d: what core answers to Browse and the filtered deck dialogs, on a real
//! collection, against the committed `testkit/fixtures/browse/core_answers.json`. The app's tests
//! (`app/src/features/browser/core-answers.test.tsx`, `filtered/filtered.test.tsx`) take their
//! replies from the same file, so a mock that drifts from core fails on one side or the other.
//!
//! After an intended change: `UPDATE_CORE_ANSWERS=1 cargo test -p jade-core --test it browse_core`,
//! then run the app's tests that read the file.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::sync::Arc;

use jade_core::browser::{BrowserColumn, BrowserMode};
use jade_core::cards::Flag;
use jade_core::collection::{Collection, CollectionBuilder};
use jade_core::error::Result;
use jade_core::ids::{CardId, DeckId, NoteId};
use jade_core::notes::Note;
use jade_core::notetype::{ChangeNotetypeRequest, StockNotetypeKind};
use jade_core::scheduler::filtered::CustomStudyRequest;
use jade_core::scheduler::manual::BuryOrSuspendMode;
use jade_core::search::{SearchJoiner, SearchOrder, SearchTerm, build_search};
use jade_core::time::{FixedClock, TimestampMillis};
use serde_json::{Value, json};

fn fixture_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../testkit/fixtures/browse/core_answers.json")
}

/// The reply as the app gets it: `{ ok: … }` or `{ error: { kind, message, details? } }`.
fn reply<T>(result: Result<T>, ok: impl FnOnce(T) -> Value) -> Value {
    match result {
        Ok(data) => json!({ "ok": ok(data) }),
        Err(error) => json!({ "error": error }),
    }
}

fn add(col: &mut Collection, kind: StockNotetypeKind, fields: &[&str]) -> NoteId {
    let name = col.stock_notetype(kind).unwrap().name;
    let nt = col.get_notetype_by_name(&name).unwrap().unwrap();
    let mut note: Note = col.new_note(nt.id).unwrap();
    for (slot, text) in note.fields.iter_mut().zip(fields) {
        (*text).clone_into(slot);
    }
    col.add_note(&mut note, DeckId(1)).unwrap();
    note.id
}

fn cards_of(col: &mut Collection, note: NoteId) -> Vec<CardId> {
    col.search_cards(&format!("nid:{note}"), SearchOrder::None)
        .unwrap()
}

/// Changes a new note between two stock types with `map`, and lists its card ordinals after.
fn change(
    col: &mut Collection,
    (from, text): (StockNotetypeKind, &str),
    to: StockNotetypeKind,
    map: Option<Vec<Option<u32>>>,
) -> Value {
    let note = add(col, from, &[text, "more"]);
    let old = col.get_note(note).unwrap().unwrap().notetype_id;
    let name = col.stock_notetype(to).unwrap().name;
    let new = col.get_notetype_by_name(&name).unwrap().unwrap();
    let sent = json!(map);
    let fields = (0..new.fields.len())
        .map(|i| u32::try_from(i).ok().filter(|&i| i < 2))
        .collect();
    let result = col.change_notetype(ChangeNotetypeRequest {
        current_schema: col.schema_modified().unwrap(),
        note_ids: vec![note],
        old_notetype_id: old,
        new_notetype_id: new.id,
        new_fields: fields,
        new_templates: map,
    });
    let answer = reply(result, |_| Value::Null);
    let ords: Vec<u16> = cards_of(col, note)
        .into_iter()
        .map(|id| col.get_card(id).unwrap().unwrap().template_idx)
        .collect();
    json!({ "from": from, "to": to, "newTemplates": sent, "reply": answer, "cardOrds": ords })
}

/// Row state of `id` (null when it no longer exists), and how many of its cards the Browser's two
/// questions find unsuspended and suspended.
fn suspend_question(col: &mut Collection, mode: BrowserMode, id: i64) -> Value {
    let key = match mode {
        BrowserMode::Cards => "cid",
        BrowserMode::Notes => "nid",
    };
    let rows = col
        .browser_rows(&[id], mode, &[BrowserColumn::SortField])
        .unwrap();
    let mut count = |state: &str| {
        col.search_cards(&format!("{key}:{id} {state}"), SearchOrder::None)
            .unwrap()
            .len()
    };
    json!({
        "rowState": rows.first().map(|row| &row.state),
        "notSuspended": count("-is:suspended"),
        "suspended": count("is:suspended"),
    })
}

fn core_answers(col: &mut Collection) -> Value {
    let bad_searches: Vec<Value> = ["(dog", "\"dog", "is:wrong", "dog and"]
        .iter()
        .map(|search| {
            let page = col.browser_search_page(
                search,
                BrowserMode::Cards,
                BrowserColumn::SortField,
                false,
                0,
                100,
            );
            json!({ "search": search, "reply": reply(page, |p| json!(p.total)) })
        })
        .collect();

    // Nothing was ever forgotten here, so both filtered decks match no card.
    let empty_custom_study = reply(
        col.custom_study(DeckId(1), CustomStudyRequest::ForgotDays(1)),
        |_| Value::Null,
    );
    let mut empty = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    empty.config.search_terms.truncate(1);
    empty.config.search_terms[0].search = "is:suspended".into();
    let empty_filtered_save = reply(col.add_or_update_filtered_deck(empty), |out| {
        json!(out.output)
    });
    // Another InvalidInput from the same command: "Custom Study Session" is a normal deck.
    let name_taken = {
        col.add_deck("Custom Study Session").unwrap();
        reply(
            col.custom_study(DeckId(1), CustomStudyRequest::ForgotDays(1)),
            |_| Value::Null,
        )
    };

    use StockNotetypeKind::{Basic, BasicAndReversed, Cloze};
    let cloze = "{{c1::a}} {{c2::b}} {{c3::c}}";
    let changes = vec![
        change(col, (Basic, "a"), Cloze, Some(vec![Some(0)])),
        change(col, (Basic, "a"), Cloze, None),
        change(col, (Cloze, cloze), Basic, Some(vec![Some(0)])),
        change(col, (Cloze, cloze), Basic, None),
        change(col, (Cloze, cloze), BasicAndReversed, None),
        change(
            col,
            (Basic, "a"),
            BasicAndReversed,
            Some(vec![Some(0), None]),
        ),
    ];

    let mut suspend = |flag: Flag, mark: bool, suspended: bool| {
        let note = add(col, Basic, &["row", "more"]);
        let cards = cards_of(col, note);
        if suspended {
            col.bury_or_suspend_cards(&cards, BuryOrSuspendMode::Suspend)
                .unwrap();
        }
        col.set_card_flag(&cards, flag).unwrap();
        if mark {
            col.toggle_mark_notes(&[note]).unwrap();
        }
        json!({
            "flagged": flag != Flag::None,
            "marked": mark,
            "suspended": suspended,
            "card": suspend_question(col, BrowserMode::Cards, cards[0].0),
            "note": suspend_question(col, BrowserMode::Notes, note.0),
        })
    };
    let suspend_rows = vec![
        suspend(Flag::Red, false, true),
        suspend(Flag::Red, false, false),
        suspend(Flag::None, true, true),
        suspend(Flag::None, true, false),
    ];

    // A real filtered deck: Change Deck must not offer it, since core refuses it.
    let mut cram = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    cram.name = "Cram".into();
    cram.config.search_terms.truncate(1);
    cram.config.search_terms[0].search = "-is:suspended".into();
    let cram = col.add_or_update_filtered_deck(cram).unwrap().output;
    let card = add(col, Basic, &["moved", "more"]);
    let card = cards_of(col, card);
    let set_filtered_deck = reply(col.set_deck(&card, cram), |out| json!(out.output));

    // A row whose note was deleted: neither question finds a card.
    let gone = add(col, Basic, &["gone", "more"]);
    let gone_card = cards_of(col, gone)[0];
    col.remove_notes(&[gone]).unwrap();
    let gone_row = json!({
        "card": suspend_question(col, BrowserMode::Cards, gone_card.0),
        "note": suspend_question(col, BrowserMode::Notes, gone.0),
    });

    json!({
        "badSearches": bad_searches,
        "emptyCustomStudy": empty_custom_study,
        "emptyFilteredSave": empty_filtered_save,
        "customStudyNameTaken": name_taken,
        "notetypeChanges": changes,
        "suspendRows": suspend_rows,
        "goneRow": gone_row,
        "decksTree": col.deck_tree().unwrap(),
        "setFilteredDeck": set_filtered_deck,
        "oddDeckSearch": {
            "deck": "A_b*::\"C\"",
            "search": build_search(
                &[SearchTerm::Deck("A_b*::\"C\"".into())],
                SearchJoiner::And,
            )
            .unwrap(),
        },
    })
}

#[test]
fn browse_core_answers_match_the_fixture_the_app_tests_read() {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("browse-core-answers-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let mut col = CollectionBuilder::new(dir.join("c.anki2"))
        .clock(Arc::new(FixedClock::new(TimestampMillis(
            1_790_000_000_000,
        ))))
        .build()
        .unwrap();
    let actual = core_answers(&mut col);
    drop(col);
    let _ = std::fs::remove_dir_all(&dir);

    let path = fixture_path();
    if std::env::var_os("UPDATE_CORE_ANSWERS").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let text = serde_json::to_string_pretty(&actual).unwrap() + "\n";
        std::fs::write(&path, text).unwrap();
        return;
    }
    let committed: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert!(
        actual == committed,
        "core answers Browse differently from the committed fixture; actual:\n{}",
        serde_json::to_string_pretty(&actual).unwrap()
    );
}
