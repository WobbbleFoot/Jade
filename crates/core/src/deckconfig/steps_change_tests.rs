//! Cards in learning when their deck's steps change (GAP-SCHED G8, ANALYSIS §6.2 RULE). The numbers
//! are those of Anki's own tests (rslib/src/deckconfig/update.rs, `mod test`) or worked out from
//! `new_remaining_steps` (rslib/src/card/mod.rs:252-274); a whole Deck Options save is replayed
//! against a running Anki in `crates/testkit/tests/parity/deck_options.rs`.

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::decks::DeckKind;
use crate::ids::{CardId, DeckId};
use crate::notes::Note;
use crate::time::FixedClock;

const DAY: f32 = 1440.0;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(1_710_084_600)).unwrap()
}

/// A card of type `ctype` in `deck` (home deck `home`, 0 = none) with `remaining` steps left.
fn add_card(
    col: &mut Collection,
    deck: DeckId,
    home: DeckId,
    ctype: CardType,
    remaining: u32,
) -> CardId {
    let mut note = Note {
        notetype_id: col.get_notetype_by_name("Basic").unwrap().unwrap().id,
        fields: vec!["front".into(), "back".into()],
        ..Note::default()
    };
    let mut card = Card {
        deck_id: deck,
        original_deck_id: home,
        ctype,
        queue: match ctype {
            CardType::Review => CardQueue::Review,
            _ => CardQueue::Learn,
        },
        remaining_steps: remaining,
        ..Card::default()
    };
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        card.note_id = note.id;
        col.add_card(&mut card)
    })
    .unwrap();
    card.id
}

fn card(col: &Collection, id: CardId) -> Card {
    col.storage.get_card(id).unwrap().unwrap()
}

fn left(col: &Collection, id: CardId) -> u32 {
    card(col, id).remaining_steps
}

fn set_steps(col: &mut Collection, id: DeckConfigId, learn: &[f32], relearn: &[f32]) {
    let mut preset = col.get_deck_config(id).unwrap().unwrap();
    preset.inner.learn_steps = learn.to_vec();
    preset.inner.relearn_steps = relearn.to_vec();
    col.update_deck_config(preset).unwrap();
}

fn link(col: &mut Collection, id: DeckId, config: DeckConfigId) {
    let mut deck = col.get_deck(id).unwrap().unwrap();
    if let DeckKind::Normal(normal) = &mut deck.kind {
        normal.config_id = config;
    }
    col.update_deck(deck).unwrap();
}

/// Card type, steps left, its old and new steps, steps left after.
type Case = (CardType, u32, &'static [f32], &'static [f32], u32);

#[test]
fn saving_new_steps_moves_cards_to_the_matching_step() {
    use CardType::{Learn, Relearn};
    let cases: [Case; 9] = [
        // Anki's tests.
        (Learn, 2, &[1.0, 10.0], &[1.0, 10.0, 100.0], 3),
        (Learn, 1, &[1.0, 10.0], &[1.0, 1.0, 10.0], 1),
        (Learn, 1, &[1.0, 10.0], &[1.0], 1),
        (Relearn, 1, &[10.0], &[1.0, 10.0, 100.0], 3),
        (Relearn, 1, &[10.0, 100.0], &[1.0, 10.0, 100.0], 1),
        (Relearn, 1, &[10.0, 100.0], &[1.0], 1),
        // The audit's examples: a day added after the current step, and taken away again.
        (Learn, 1, &[1.0, 10.0], &[1.0, 10.0, DAY], 2),
        (Learn, 2, &[1.0, 10.0, DAY], &[1.0, 10.0], 1),
        // No old steps: nothing to compare with.
        (Learn, 1, &[], &[1.0, 10.0], 1),
    ];
    for (ctype, before, old, new, after) in cases {
        let mut col = col();
        let id = DeckConfigId::DEFAULT;
        let (other_type, other) = if ctype == Learn {
            set_steps(&mut col, id, old, &[10.0]);
            (Relearn, [10.0])
        } else {
            set_steps(&mut col, id, &[10.0], old);
            (Learn, [10.0])
        };
        let changed = add_card(&mut col, DeckId(1), DeckId(0), ctype, before);
        let untouched = add_card(&mut col, DeckId(1), DeckId(0), other_type, 1);
        let stored = card(&col, untouched);
        if ctype == Learn {
            set_steps(&mut col, id, new, &other);
        } else {
            set_steps(&mut col, id, &other, new);
        }
        assert_eq!(
            left(&col, changed),
            after,
            "{ctype:?} {before} {old:?} {new:?}"
        );
        assert_eq!(card(&col, untouched), stored);
    }
}

#[test]
fn only_learning_cards_of_the_presets_decks_change_and_undo_is_one_step() {
    let mut col = col();
    let other = col.add_deck_config("Other", None).unwrap().output;
    let elsewhere = col.add_deck("Elsewhere").unwrap().output;
    link(&mut col, elsewhere, other);
    let filtered = DeckId(999);
    let learning = add_card(&mut col, DeckId(1), DeckId(0), CardType::Learn, 1);
    let borrowed = add_card(&mut col, filtered, DeckId(1), CardType::Learn, 1);
    let rest = [
        // Stale counts, which nothing reads outside learning.
        add_card(&mut col, DeckId(1), DeckId(0), CardType::Review, 1),
        add_card(&mut col, DeckId(1), DeckId(0), CardType::New, 1),
        add_card(&mut col, elsewhere, DeckId(0), CardType::Learn, 1),
        // On the first step, with a "left today" that stays until the count changes.
        add_card(&mut col, DeckId(1), DeckId(0), CardType::Learn, 2002),
    ];
    let mut preset = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    let stored: Vec<Card> = rest.iter().map(|id| card(&col, *id)).collect();
    let before = card(&col, learning);

    preset.inner.learn_steps = vec![1.0, DAY];
    let out = col.update_deck_config(preset).unwrap();
    // As many steps are left as before, so no card is written.
    assert!(!out.changes.cards);
    assert_eq!(left(&col, learning), 1);

    set_steps(&mut col, DeckConfigId::DEFAULT, &[1.0, 10.0], &[10.0]);
    let mut preset = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    preset.inner.learn_steps = vec![1.0, 10.0, DAY];
    let out = col.update_deck_config(preset).unwrap();
    assert!(out.changes.cards && out.changes.study_queues);
    assert_eq!(left(&col, learning), 2);
    assert_eq!(left(&col, borrowed), 2);
    for (id, stored) in rest[..3].iter().zip(&stored) {
        assert_eq!(card(&col, *id), *stored);
    }
    assert_eq!(left(&col, rest[3]), 3);

    col.undo().unwrap();
    assert_eq!(card(&col, learning), before);
    assert_eq!(left(&col, rest[3]), 2002);
    let steps = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    assert_eq!(steps.inner.learn_steps, [1.0, 10.0]);
}

#[test]
fn another_preset_for_the_deck_and_a_removed_preset_move_the_cards_too() {
    let mut col = col();
    let long = col.add_deck_config("Long", None).unwrap().output;
    set_steps(&mut col, long, &[1.0, 10.0, DAY], &[5.0, 10.0]);
    let learning = add_card(&mut col, DeckId(1), DeckId(0), CardType::Learn, 1);
    let relearning = add_card(&mut col, DeckId(1), DeckId(0), CardType::Relearn, 1);

    link(&mut col, DeckId(1), long);
    assert_eq!((left(&col, learning), left(&col, relearning)), (2, 2));
    col.undo().unwrap();
    assert_eq!((left(&col, learning), left(&col, relearning)), (1, 1));
    col.redo().unwrap();
    assert_eq!((left(&col, learning), left(&col, relearning)), (2, 2));

    // Back to preset 1 (1m 10m, relearning 10m) because the preset is gone.
    col.remove_deck_config(long).unwrap();
    assert_eq!((left(&col, learning), left(&col, relearning)), (1, 1));
    col.undo().unwrap();
    assert_eq!((left(&col, learning), left(&col, relearning)), (2, 2));
    assert!(col.get_deck_config(long).unwrap().is_some());
}
