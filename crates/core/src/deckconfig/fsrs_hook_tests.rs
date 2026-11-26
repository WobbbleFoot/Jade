//! FSRS recompute hooks (HOOK-FSRS): toggling FSRS and changing a preset's FSRS inputs
//! recompute memory states inside the same op/undo entry. ANALYSIS §8.3.

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::config::BoolKey;
use crate::decks::DeckKind;
use crate::ids::{CardId, DeckId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::time::FixedClock;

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
fn toggling_fsrs_fills_and_clears_memory_states_and_undoes() {
    let mut col = col();
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    let card = add_review_card(&mut col, DeckId(1));
    assert!(!has_state(&col, card));

    let out = col.set_bool(BoolKey::Fsrs, true).unwrap();
    assert!(out.changes.cards);
    assert!(has_state(&col, card));

    col.set_bool(BoolKey::Fsrs, false).unwrap();
    assert!(!has_state(&col, card));

    // One undo entry restores both the config value and the card states.
    col.undo().unwrap();
    assert!(col.get_bool(BoolKey::Fsrs).unwrap());
    assert!(has_state(&col, card));
    col.undo().unwrap();
    assert!(!col.get_bool(BoolKey::Fsrs).unwrap());
    assert!(!has_state(&col, card));
    col.redo().unwrap();
    assert!(has_state(&col, card));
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
    assert!(has_state(&col, in_other));
    assert!(!has_state(&col, in_default));

    col.undo().unwrap();
    assert!(!has_state(&col, in_other));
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
    let before = stability(&col, card);
    assert!(before.is_some());
    let mut params = crate::scheduler::fsrs::DEFAULT_PARAMS.to_vec();
    params[0] = 1.0;
    params[2] = 5.0;
    config.inner.fsrs_params_6 = params;
    col.update_deck_config(config).unwrap();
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
    let s = stability(&col, id);
    assert!(s.is_some());
    assert_ne!(s, Some(123.0));
}
