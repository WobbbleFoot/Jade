//! "Update due dates to match": which decks a Deck Options save reschedules (ANALYSIS §8.3,
//! Anki rslib/src/deckconfig/update.rs:226-316).

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::collection::CollectionBuilder;
use crate::decks::DeckKind;
use crate::decks::NormalDeck;
use crate::ids::{CardId, RevlogId};
use crate::notes::Note;
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::scheduler::fuzz::FuzzMode;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

fn col() -> Collection {
    let mut col = CollectionBuilder::in_memory()
        .clock(std::sync::Arc::new(FixedClock::at_secs(NOW)))
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    col
}

/// A review card of `deck` learned 23 days ago and reviewed 3 days ago, interval 20.
fn add_card(col: &mut Collection, deck: DeckId) -> CardId {
    let nt = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let mut note = Note {
        notetype_id: nt.id,
        fields: vec!["f".into(), "b".into()],
        ..Note::default()
    };
    col.add_note(&mut note, deck).unwrap();
    let id = col.card_ids_of_note(note.id).unwrap()[0];
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    col.transact(Op::SkipUndo, |col| {
        for (ago, kind) in [
            (23, RevlogReviewKind::Learning),
            (3, RevlogReviewKind::Review),
        ] {
            col.add_revlog_entry(&mut RevlogEntry {
                id: RevlogId((NOW - ago * DAY) * 1000 + id.0 % 1000),
                card_id: id,
                button_chosen: 3,
                interval: 20,
                last_interval: 20,
                ease_factor: 2500,
                review_kind: kind,
                ..RevlogEntry::default()
            })?;
        }
        let mut card = col.get_card(id)?.unwrap();
        card.ctype = CardType::Review;
        card.queue = CardQueue::Review;
        card.interval = 20;
        card.due = today - 3 + 20;
        card.ease_factor = 2500;
        card.reps = 2;
        col.update_card(&card)
    })
    .unwrap();
    id
}

fn stored(col: &Collection, id: CardId) -> Card {
    col.get_card(id).unwrap().unwrap()
}

/// How many Rescheduled rows the card has.
fn moves(col: &Collection, id: CardId) -> usize {
    col.get_revlog_for_card(id)
        .unwrap()
        .iter()
        .filter(|e| e.review_kind == RevlogReviewKind::Rescheduled)
        .count()
}

fn edit_deck(col: &mut Collection, id: DeckId, edit: impl FnOnce(&mut NormalDeck)) {
    let base = col.get_deck(id).unwrap().unwrap();
    let mut deck = base.clone();
    if let DeckKind::Normal(normal) = &mut deck.kind {
        edit(normal);
    }
    col.save_deck_edits(deck, &base).unwrap();
}

/// A second preset with other parameters.
fn tuned_preset(col: &mut Collection) -> DeckConfigId {
    let id = col.add_deck_config("Tuned", None).unwrap().output;
    let mut config = col.get_deck_config(id).unwrap().unwrap();
    config.inner.fsrs_params_6 = crate::scheduler::fsrs::DEFAULT_PARAMS.to_vec();
    config.inner.fsrs_params_6[2] = 9.0;
    config.inner.fsrs_params_6[8] = 2.5;
    col.update_deck_config(config).unwrap();
    col.run_pending_fsrs_recompute(&JobContext::none()).unwrap();
    id
}

fn reschedule(col: &mut Collection, before: &[DeckFsrsInputs]) -> OpOutput<u32> {
    col.reschedule_changed_decks(before, &JobContext::none())
        .unwrap()
}

/// The interval FSRS gives the card's stored state at `retention` under preset `preset`.
fn fsrs_interval(col: &Collection, id: CardId, preset: DeckConfigId, retention: f32) -> u32 {
    let config = col.get_deck_config(preset).unwrap().unwrap().inner;
    let fsrs = Fsrs::new(Fsrs::preset_params(&config)).unwrap();
    let state = stored(col, id).data.memory_state().unwrap();
    fsrs.inner()
        .next_interval(Some(state.stability), retention, 0)
        .round() as u32
}

/// update.rs:237-239, 256-261: a deck's own retention counts, and only its cards move; a deck on
/// the same preset, and a subdeck, stay.
#[test]
fn own_retention_reschedules_that_deck_only() {
    let mut col = col();
    let deck = col.add_deck("A").unwrap().output;
    let child = col.add_deck("A::kid").unwrap().output;
    let (card, kid, sibling) = (
        add_card(&mut col, deck),
        add_card(&mut col, child),
        add_card(&mut col, DeckId::DEFAULT),
    );
    let before = col.deck_fsrs_inputs().unwrap();
    assert_eq!(before.len(), 3);
    edit_deck(&mut col, deck, |d| d.desired_retention = Some(0.8));
    let out = reschedule(&mut col, &before);
    assert_eq!(out.output, 1);
    assert!(out.changes.cards && out.changes.study_queues);
    let want = fsrs_interval(&col, card, DeckConfigId::DEFAULT, 0.8);
    assert_eq!(stored(&col, card).interval, want);
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    assert_eq!(
        stored(&col, card).due,
        today - 3 + i32::try_from(want).unwrap()
    );
    assert_eq!((moves(&col, kid), moves(&col, sibling)), (0, 0));

    // Undo takes back the reschedule; the options are their own step.
    col.undo().unwrap();
    assert_eq!((stored(&col, card).interval, moves(&col, card)), (20, 0));
}

/// update.rs:235-236, 254-255, 286-300: after a preset switch the new preset's parameters give
/// the memory state first, and the interval comes from it. No recompute ran in between here.
#[test]
fn a_preset_switch_reschedules_from_the_new_parameters() {
    let mut col = col();
    let preset = tuned_preset(&mut col);
    let deck = col.add_deck("A").unwrap().output;
    let child = col.add_deck("A::kid").unwrap().output;
    let (card, kid) = (add_card(&mut col, deck), add_card(&mut col, child));
    col.recompute_memory_states(FsrsScope::Search(String::new()), &JobContext::none())
        .unwrap();
    let old = stored(&col, card).data.memory_state().unwrap();
    let before = col.deck_fsrs_inputs().unwrap();
    edit_deck(&mut col, deck, |d| d.config_id = preset);
    assert!(col.has_pending_fsrs_recompute().unwrap());
    assert_eq!(reschedule(&mut col, &before).output, 1);
    assert!(!col.has_pending_fsrs_recompute().unwrap());
    let new = stored(&col, card).data.memory_state().unwrap();
    assert_ne!(old.stability, new.stability);
    let want = fsrs_interval(&col, card, preset, 0.9);
    assert_ne!(
        want,
        old.stability.round() as u32,
        "the stale state would show"
    );
    assert_eq!(stored(&col, card).interval, want);
    assert_eq!(moves(&col, kid), 0, "the subdeck kept its preset");
}

/// update.rs:240, 258, 262: Easy Days alone reschedule, every deck of that preset, and also a
/// card that had no memory state yet (Anki recomputes each deck it reschedules).
#[test]
fn easy_days_reschedule_the_decks_of_that_preset() {
    let mut col = col();
    let preset = tuned_preset(&mut col);
    let deck = col.add_deck("A").unwrap().output;
    edit_deck(&mut col, deck, |d| d.config_id = preset);
    col.run_pending_fsrs_recompute(&JobContext::none()).unwrap();
    let (card, other) = (
        add_card(&mut col, deck),
        add_card(&mut col, DeckId::DEFAULT),
    );
    assert!(stored(&col, card).data.memory_state().is_none());
    let before = col.deck_fsrs_inputs().unwrap();
    let mut config = col.get_deck_config(preset).unwrap().unwrap();
    config.inner.easy_days_percentages = vec![1.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0];
    col.update_deck_config(config).unwrap();
    assert!(!col.has_pending_fsrs_recompute().unwrap());
    assert_eq!(reschedule(&mut col, &before).output, 1);
    assert_eq!((moves(&col, card), moves(&col, other)), (1, 0));
}

/// A preset edit still moves its decks; a deck whose own retention hides the preset's doesn't
/// (update.rs:239, 256: the deck's value wins on both sides).
#[test]
fn a_preset_retention_change_skips_decks_with_their_own() {
    let mut col = col();
    let own = col.add_deck("Own").unwrap().output;
    edit_deck(&mut col, own, |d| d.desired_retention = Some(0.85));
    let (card, own_card) = (add_card(&mut col, DeckId::DEFAULT), add_card(&mut col, own));
    let before = col.deck_fsrs_inputs().unwrap();
    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    config.inner.desired_retention = 0.8;
    col.update_deck_config(config).unwrap();
    assert_eq!(reschedule(&mut col, &before).output, 1);
    assert_eq!((moves(&col, card), moves(&col, own_card)), (1, 0));
}

/// No changed input (another setting, a deck removed or added meanwhile) or FSRS off: no write,
/// no undo entry.
#[test]
fn nothing_changed_writes_nothing() {
    let mut col = col();
    let gone = col.add_deck("Gone").unwrap().output;
    let card = add_card(&mut col, DeckId::DEFAULT);
    let before = col.deck_fsrs_inputs().unwrap();
    edit_deck(&mut col, DeckId::DEFAULT, |d| d.new_limit = Some(3));
    col.remove_decks(&[gone], crate::decks::RemoveDeckCards::Delete)
        .unwrap();
    col.add_deck("New").unwrap();
    let undo = col.undo_status();
    let out = reschedule(&mut col, &before);
    assert_eq!((out.output, out.undo_step), (0, None));
    assert!(out.changes.is_empty());
    assert_eq!(col.undo_status(), undo);

    edit_deck(&mut col, DeckId::DEFAULT, |d| {
        d.desired_retention = Some(0.8)
    });
    col.set_bool(BoolKey::Fsrs, false).unwrap();
    assert!(reschedule(&mut col, &before).changes.is_empty());
    assert_eq!(moves(&col, card), 0);
}

/// A cancelled run leaves the cards and the recompute as they were.
#[test]
fn cancelling_leaves_everything_for_the_next_run() {
    let mut col = col();
    let card = add_card(&mut col, DeckId::DEFAULT);
    let before = col.deck_fsrs_inputs().unwrap();
    edit_deck(&mut col, DeckId::DEFAULT, |d| {
        d.desired_retention = Some(0.8)
    });
    let token = crate::progress::CancellationToken::new();
    token.cancel();
    let job = JobContext::new(token, |_| {});
    assert!(col.reschedule_changed_decks(&before, &job).is_err());
    assert_eq!(moves(&col, card), 0);
    assert!(col.has_pending_fsrs_recompute().unwrap());
    assert_eq!(reschedule(&mut col, &before).output, 1);
}
