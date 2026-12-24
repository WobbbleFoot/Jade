//! FSRS recompute hooks (HOOK-FSRS): toggling FSRS and changing a preset's FSRS inputs
//! mark a recompute pending in the same op; `run_pending_fsrs_recompute` (a job in the app)
//! performs it as its own undo entry. ANALYSIS §8.3, A-HOOK-FSRS.

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::config::BoolKey;
use crate::decks::DeckKind;
use crate::ids::{CardId, DeckId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::time::FixedClock;

use crate::error::AppErrorKind;
use crate::progress::{CancellationToken, JobContext};

const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

/// A Basic review card (ivl 10, ease 250%) in `deck`.
fn add_review_card(col: &mut Collection, deck: DeckId) -> CardId {
    let mut nt = Notetype {
        name: format!("Basic {}", deck.0),
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    let mut note = Note {
        notetype_id: nt.id,
        fields: vec!["front".into(), "back".into()],
        ..Note::default()
    };
    let mut card = Card {
        deck_id: deck,
        ctype: CardType::Review,
        queue: CardQueue::Review,
        interval: 10,
        ease_factor: 2500,
        ..Default::default()
    };
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        card.note_id = note.id;
        col.add_card(&mut card)
    })
    .unwrap();
    // One graded review, so FSRS has history to derive a state from: PARITY-FSRS2 (verified
    // against Anki) leaves a review card with no graded revlog stateless.
    col.storage.begin_trx().unwrap();
    col.add_revlog_entry(&mut crate::revlog::RevlogEntry {
        id: crate::ids::RevlogId((NOW - 10 * 86_400) * 1000 + card.id.0 % 1000),
        card_id: card.id,
        button_chosen: 3,
        interval: 10,
        ease_factor: 2500,
        review_kind: crate::revlog::RevlogReviewKind::Review,
        ..Default::default()
    })
    .unwrap();
    col.storage.commit_trx().unwrap();
    card.id
}

fn settle(col: &mut Collection) {
    col.run_pending_fsrs_recompute(&JobContext::none()).unwrap();
}

fn has_state(col: &Collection, id: CardId) -> bool {
    col.get_card(id)
        .unwrap()
        .unwrap()
        .data
        .memory_state()
        .is_some()
}

fn stability(col: &Collection, id: CardId) -> Option<f32> {
    col.get_card(id).unwrap().unwrap().data.fsrs_stability
}

/// Deck "Other" using a new preset; returns (deck, preset).
fn other_deck(col: &mut Collection) -> (DeckId, DeckConfigId) {
    let preset = col.add_deck_config("Other", None).unwrap().output;
    let deck_id = col.add_deck("Other").unwrap().output;
    let mut deck = col.get_deck(deck_id).unwrap().unwrap();
    if let DeckKind::Normal(normal) = &mut deck.kind {
        normal.config_id = preset;
    }
    col.update_deck(deck).unwrap();
    (deck_id, preset)
}

#[test]
fn toggling_fsrs_defers_then_fills_and_clears_memory_states_and_undoes() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    let card = add_review_card(&mut col, DeckId(1));
    assert!(!has_state(&col, card));

    // The config op returns without touching cards.
    let out = col.set_bool(BoolKey::Fsrs, true).unwrap();
    assert!(!out.changes.cards);
    assert!(!has_state(&col, card));
    assert!(col.has_pending_fsrs_recompute().unwrap());

    let done = col.run_pending_fsrs_recompute(&JobContext::none()).unwrap();
    assert_eq!(done.output, 1);
    assert!(done.changes.cards);
    assert!(has_state(&col, card));
    assert!(!col.has_pending_fsrs_recompute().unwrap());

    col.set_bool(BoolKey::Fsrs, false).unwrap();
    settle(&mut col);
    assert!(!has_state(&col, card));

    // The recompute is its own undo entry; the config change stays a separate step.
    col.undo().unwrap(); // recompute (off)
    assert!(has_state(&col, card));
    assert!(
        col.has_pending_fsrs_recompute().unwrap(),
        "marker restored with the states"
    );
    col.undo().unwrap(); // config off
    assert!(col.get_bool(BoolKey::Fsrs).unwrap());
    assert!(!col.has_pending_fsrs_recompute().unwrap());
    col.undo().unwrap(); // recompute (on)
    assert!(!has_state(&col, card));
    col.undo().unwrap(); // config on
    assert!(!col.get_bool(BoolKey::Fsrs).unwrap());
    col.redo().unwrap();
    col.redo().unwrap();
    assert!(has_state(&col, card));
}

#[test]
fn cancelled_recompute_commits_nothing_and_a_rerun_finishes_it() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    let a = add_review_card(&mut col, DeckId(1));
    let b = add_review_card(&mut col, DeckId(1));
    let c = add_review_card(&mut col, DeckId(1));
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    let undo_before = col.undo_status();

    // Cancel after the first card was already processed.
    let token = CancellationToken::new();
    let t2 = token.clone();
    let job = JobContext::new(token, move |p| {
        if p.current >= 1 {
            t2.cancel();
        }
    });
    let err = col.run_pending_fsrs_recompute(&job).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    assert!(
        !has_state(&col, a) && !has_state(&col, b) && !has_state(&col, c),
        "all or none"
    );
    assert!(col.has_pending_fsrs_recompute().unwrap());
    assert_eq!(col.undo_status(), undo_before);

    settle(&mut col);
    assert!(has_state(&col, a) && has_state(&col, b) && has_state(&col, c));
    assert!(!col.has_pending_fsrs_recompute().unwrap());
}

#[test]
fn recompute_reports_progress_per_card() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    for _ in 0..3 {
        add_review_card(&mut col, DeckId(1));
    }
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let sink = seen.clone();
    let job = JobContext::new(CancellationToken::new(), move |p| {
        sink.lock().unwrap().push((p.current, p.total));
    });
    col.run_pending_fsrs_recompute(&job).unwrap();
    let seen = seen.lock().unwrap();
    assert_eq!(seen.last(), Some(&(3, Some(3))));
    assert!(seen.len() >= 3);
}

#[test]
fn nothing_pending_is_a_noop_without_undo_entry() {
    let mut col = col();
    let before = col.undo_status();
    let out = col.run_pending_fsrs_recompute(&JobContext::none()).unwrap();
    assert_eq!(out.output, 0);
    assert_eq!(col.undo_status(), before);
}

#[test]
fn setting_fsrs_to_same_value_does_not_recompute() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    let card = add_review_card(&mut col, DeckId(1));
    let out = col.set_bool(BoolKey::Fsrs, false).unwrap();
    assert!(!out.changes.cards);
    assert!(!has_state(&col, card));
}

#[test]
fn param_change_recomputes_that_preset_only_and_undoes() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    let (other, preset) = other_deck(&mut col);
    let in_default = add_review_card(&mut col, DeckId(1));
    let in_other = add_review_card(&mut col, other);
    // Cards added after enabling have no state yet.
    assert!(!has_state(&col, in_default));
    assert!(!has_state(&col, in_other));

    let mut config = col.get_deck_config(preset).unwrap().unwrap();
    config.inner.desired_retention = 0.8;
    col.update_deck_config(config).unwrap();
    assert!(!has_state(&col, in_other), "deferred");
    settle(&mut col);
    assert!(has_state(&col, in_other));
    assert!(!has_state(&col, in_default));

    col.undo().unwrap(); // recompute
    assert!(!has_state(&col, in_other));
    col.undo().unwrap(); // preset change
    assert_eq!(
        col.get_deck_config(preset)
            .unwrap()
            .unwrap()
            .inner
            .desired_retention,
        DeckConfigInner::default().desired_retention
    );
}

#[test]
fn param_change_uses_the_new_params() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    let (other, preset) = other_deck(&mut col);
    let card = add_review_card(&mut col, other);
    let mut config = col.get_deck_config(preset).unwrap().unwrap();
    config.inner.historical_retention = 0.85;
    col.update_deck_config(config.clone()).unwrap();
    settle(&mut col);
    let before = stability(&col, card);
    assert!(before.is_some());
    let mut params = crate::scheduler::fsrs::DEFAULT_PARAMS.to_vec();
    params[0] = 1.0;
    params[2] = 5.0;
    config.inner.fsrs_params_6 = params;
    col.update_deck_config(config).unwrap();
    settle(&mut col);
    assert!(stability(&col, card).is_some());
}

#[test]
fn non_fsrs_change_does_not_recompute() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    let (other, preset) = other_deck(&mut col);
    let card = add_review_card(&mut col, other);
    let mut config = col.get_deck_config(preset).unwrap().unwrap();
    config.inner.new_per_day += 1;
    let out = col.update_deck_config(config).unwrap();
    assert!(!out.changes.cards);
    assert!(!col.has_pending_fsrs_recompute().unwrap());
    assert!(!has_state(&col, card));
}

#[test]
fn enabling_fsrs_overwrites_a_stale_stored_state() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    let id = add_review_card(&mut col, DeckId(1));
    let mut card = col.get_card(id).unwrap().unwrap();
    card.data.fsrs_stability = Some(123.0);
    card.data.fsrs_difficulty = Some(5.5);
    col.transact(Op::RescheduleCards, |col| col.update_card(&card))
        .unwrap();
    assert_eq!(stability(&col, id), Some(123.0));

    // Anki recomputes on enable: the stale stored state is replaced.
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    settle(&mut col);
    let s = stability(&col, id);
    assert!(s.is_some());
    assert_ne!(s, Some(123.0));
}

/// Runs `edit` on the deck's normal settings and saves it.
fn edit_deck(col: &mut Collection, id: DeckId, edit: impl FnOnce(&mut crate::decks::NormalDeck)) {
    let mut deck = col.get_deck(id).unwrap().unwrap();
    if let DeckKind::Normal(normal) = &mut deck.kind {
        edit(normal);
    }
    col.update_deck(deck).unwrap();
}

/// Default parameters with another difficulty scale (w8), so a recompute is visible.
fn other_params() -> Vec<f32> {
    let mut params = crate::scheduler::fsrs::DEFAULT_PARAMS.to_vec();
    params[8] = 1.2;
    params
}

fn memory(col: &Collection, id: CardId) -> Option<crate::cards::FsrsMemoryState> {
    col.get_card(id).unwrap().unwrap().data.memory_state()
}

/// #68: the FSRS switch of the Settings window saves whole preferences, not one key. Anki has
/// one FSRS switch and recomputes every deck when it is toggled
/// (`fsrs_toggled`, rslib/src/deckconfig/update.rs:221-224, 260).
#[test]
fn the_settings_switch_recomputes_like_the_deck_options_one() {
    let mut col = col();
    let card = add_review_card(&mut col, DeckId(1));
    let mut prefs = col.get_preferences().unwrap();
    prefs.fsrs = !prefs.fsrs;
    col.set_preferences(prefs.clone()).unwrap();
    assert!(col.has_pending_fsrs_recompute().unwrap());
    settle(&mut col);
    assert_eq!(has_state(&col, card), prefs.fsrs);

    prefs.fsrs = !prefs.fsrs;
    col.set_preferences(prefs.clone()).unwrap();
    settle(&mut col);
    assert_eq!(has_state(&col, card), prefs.fsrs);

    // Another setting leaves the memory states alone.
    prefs.rollover = 5;
    col.set_preferences(prefs).unwrap();
    assert!(!col.has_pending_fsrs_recompute().unwrap());
}

/// Anki rslib/src/deckconfig/update.rs:254-267: a deck whose parameters or effective retention
/// differ after the save gets its memory states recomputed; that deck only.
#[test]
fn a_deck_preset_switch_or_own_retention_recomputes_that_deck_only() {
    let mut col = col();
    let preset = col.add_deck_config("Tuned", None).unwrap().output;
    let mut config = col.get_deck_config(preset).unwrap().unwrap();
    config.inner.fsrs_params_6 = other_params();
    col.update_deck_config(config).unwrap();
    let moved = col.add_deck("Moved").unwrap().output;
    let sibling = add_review_card(&mut col, DeckId(1));
    let card = add_review_card(&mut col, moved);
    settle(&mut col);
    assert!(!col.has_pending_fsrs_recompute().unwrap());

    edit_deck(&mut col, moved, |d| d.config_id = preset);
    settle(&mut col);
    assert!(!has_state(&col, sibling), "the other deck is not touched");
    let tuned = memory(&col, card).expect("recomputed");

    edit_deck(&mut col, moved, |d| d.config_id = DeckConfigId::DEFAULT);
    settle(&mut col);
    let default = memory(&col, card).expect("recomputed");
    assert_ne!(tuned, default, "each preset's own parameters were used");

    edit_deck(&mut col, moved, |d| d.desired_retention = Some(0.8));
    settle(&mut col);
    let data = col.get_card(card).unwrap().unwrap().data;
    assert_eq!(data.fsrs_desired_retention, Some(0.8));

    // The preset's own value written out, and other settings, change nothing FSRS reads.
    edit_deck(&mut col, moved, |d| {
        d.desired_retention = Some(0.8);
        d.new_limit = Some(3);
    });
    assert!(!col.has_pending_fsrs_recompute().unwrap());
}

/// Anki deletes presets in the same pass (rslib/src/deckconfig/update.rs:173-176, 243-246):
/// their decks move to another preset and are recomputed if that changes their parameters.
#[test]
fn deleting_a_preset_recomputes_the_decks_that_fall_back_to_default() {
    let mut col = col();
    let (other, preset) = other_deck(&mut col);
    let mut config = col.get_deck_config(preset).unwrap().unwrap();
    config.inner.fsrs_params_6 = other_params();
    let card = add_review_card(&mut col, other);
    col.update_deck_config(config).unwrap();
    settle(&mut col);
    let tuned = memory(&col, card).expect("state");
    col.remove_deck_config(preset).unwrap();
    settle(&mut col);
    assert_ne!(memory(&col, card), Some(tuned));

    // A preset whose inputs equal Default's: nothing to do.
    let same = col.add_deck_config("Same", None).unwrap().output;
    edit_deck(&mut col, other, |d| d.config_id = same);
    col.remove_deck_config(same).unwrap();
    assert!(!col.has_pending_fsrs_recompute().unwrap());
}

/// Default's inputs again on `preset`, after its cards were computed with other parameters; the
/// recompute this asks for is cancelled, so the marker stays.
fn pending_return_to_default_inputs(col: &mut Collection, preset: DeckConfigId) {
    let mut config = col.get_deck_config(preset).unwrap().unwrap();
    config.inner.fsrs_params_6 = other_params();
    col.update_deck_config(config.clone()).unwrap();
    settle(col);
    config.inner.fsrs_params_6 = DeckConfigInner::default().fsrs_params_6;
    col.update_deck_config(config).unwrap();
    let token = CancellationToken::new();
    token.cancel();
    let job = JobContext::new(token, |_| {});
    let err = col.run_pending_fsrs_recompute(&job).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
}

/// A deck that leaves a preset whose recompute still waits takes that recompute with it, also
/// when the preset it lands on has equal inputs.
#[test]
fn a_deck_leaving_a_preset_keeps_its_pending_recompute() {
    for name in ["delete", "switch"] {
        let mut col = col();
        col.set_bool(BoolKey::Fsrs, true).unwrap();
        let (deck, preset) = other_deck(&mut col);
        let card = add_review_card(&mut col, deck);
        let untouched = add_review_card(&mut col, DeckId(1));
        pending_return_to_default_inputs(&mut col, preset);
        let tuned = memory(&col, card).expect("state");

        if name == "delete" {
            col.remove_deck_config(preset).unwrap();
        } else {
            edit_deck(&mut col, deck, |d| d.config_id = DeckConfigId::DEFAULT);
        }
        settle(&mut col);
        let now = memory(&col, card).expect("state");
        assert_ne!(now, tuned, "{name}: still the old parameters' state");
        assert!(!has_state(&col, untouched), "{name}: that deck only");
        // What Default's parameters give.
        col.recompute_memory_states(
            crate::scheduler::fsrs::FsrsScope::of_decks(&[deck]),
            &JobContext::none(),
        )
        .unwrap();
        assert_eq!(memory(&col, card), Some(now), "{name}");
    }
}

fn store_pending(col: &Collection, value: &serde_json::Value) {
    col.storage
        .db()
        .execute(
            "INSERT OR REPLACE INTO config VALUES ('fsrsRecomputePending', 0, 0, ?1)",
            [value.to_string()],
        )
        .unwrap();
}

/// A preset or deck listed more than once is recomputed once.
#[test]
fn a_repeated_entry_is_recomputed_once() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    add_review_card(&mut col, DeckId(1));
    settle(&mut col);
    store_pending(
        &col,
        &serde_json::json!({"all": false, "presets": vec![1; 1000], "decks": vec![1; 1000]}),
    );
    let reports = std::sync::Arc::new(std::sync::atomic::AtomicU32::new(0));
    let seen = reports.clone();
    let job = JobContext::new(CancellationToken::new(), move |_| {
        seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    });
    col.run_pending_fsrs_recompute(&job).unwrap();
    // One pass for the preset and one for the deck, each reporting its one card and its end.
    let reports = reports.load(std::sync::atomic::Ordering::SeqCst);
    assert!((1..=4).contains(&reports), "{reports} reports");
    assert!(!col.has_pending_fsrs_recompute().unwrap());
}

/// A restored collection takes over that a recompute waits, not which presets and decks: it is
/// then due for every card.
#[test]
fn a_restored_collection_recomputes_everything_or_nothing() {
    use crate::collection::CollectionBuilder;
    let dir = crate::import_export::package::test_writer::TestDir::new();
    for (name, pending, want) in [
        (
            "some",
            serde_json::json!({"all": false, "presets": [1, 1, 1]}),
            Some(true),
        ),
        (
            "decks",
            serde_json::json!({"all": false, "presets": [], "decks": [1]}),
            Some(true),
        ),
        (
            "all",
            serde_json::json!({"all": true, "presets": []}),
            Some(true),
        ),
        (
            "none",
            serde_json::json!({"all": false, "presets": []}),
            None,
        ),
        ("unreadable", serde_json::json!("x"), None),
    ] {
        let source = CollectionBuilder::new(dir.file(&format!("{name}.anki2")))
            .build()
            .unwrap();
        store_pending(&source, &pending);
        let package = dir.file(&format!("{name}.colpkg"));
        let mut source = source;
        source
            .export_colpkg(&package, false, false, &JobContext::none())
            .unwrap();
        let path = dir.file(&format!("{name}-restored.anki2"));
        crate::import_export::import_colpkg(
            &package,
            &path,
            &dir.file(&format!("{name}.media")),
            &dir.file("none"),
            crate::time::TimestampSecs(0),
            &JobContext::none(),
        )
        .unwrap();
        let col = CollectionBuilder::new(path).build().unwrap();
        let stored = col.get_config_json("fsrsRecomputePending").unwrap();
        assert_eq!(
            stored,
            want.map(|all| serde_json::json!({"all": all, "presets": [], "decks": []})),
            "{name}"
        );
        assert_eq!(col.has_pending_fsrs_recompute().unwrap(), want.is_some());
    }
}
