//! One Save of the Deck Options screen is one op (OPTIONS-ONE-SAVE, ANALYSIS §6.2 RULE). What it does
//! to the steps left is also replayed against Anki 26.09.4 (`deck_options_save.json`).

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::config::BoolKey;
use crate::decks::Deck;
use crate::error::AppErrorKind;
use crate::ids::CardId;
use crate::notes::Note;
use crate::progress::JobContext;
use crate::time::FixedClock;

const DAY: f32 = 1440.0;
const TOP: DeckId = DeckId(1);

/// The Default deck on preset A (1m 10m 1d), which `other` and the subdeck `kid` use too, and a
/// preset B with the same steps. `card` is on the last step of A.
struct Setup {
    col: Collection,
    a: DeckConfigId,
    b: DeckConfigId,
    kid: DeckId,
    other: DeckId,
    card: CardId,
}

fn setup() -> Setup {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(1_710_084_600)).unwrap();
    let long = DeckConfigInner {
        learn_steps: vec![1.0, 10.0, DAY],
        ..DeckConfigInner::default()
    };
    let mut add = |name| {
        col.add_deck_config(name, Some(long.clone()))
            .unwrap()
            .output
    };
    let (a, b) = (add("A"), add("B"));
    let kid = col.add_deck("Default::Kid").unwrap().output;
    let other = col.add_deck("Other").unwrap().output;
    for id in [TOP, kid, other] {
        let deck = on_preset(&stored(&col, id), a);
        col.update_deck(deck).unwrap();
    }
    let card = add_card(&mut col, TOP);
    Setup {
        col,
        a,
        b,
        kid,
        other,
        card,
    }
}

/// A learning card in `deck` with one step left.
fn add_card(col: &mut Collection, deck: DeckId) -> CardId {
    let mut note = Note {
        notetype_id: col.get_notetype_by_name("Basic").unwrap().unwrap().id,
        fields: vec!["front".into(), "back".into()],
        ..Note::default()
    };
    let mut card = Card {
        deck_id: deck,
        ctype: CardType::Learn,
        queue: CardQueue::Learn,
        due: 1_710_084_000,
        remaining_steps: 1,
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

fn stored(col: &Collection, id: DeckId) -> Deck {
    col.get_deck(id).unwrap().unwrap()
}

fn on_preset(deck: &Deck, id: DeckConfigId) -> Deck {
    let mut deck = deck.clone();
    if let DeckKind::Normal(normal) = &mut deck.kind {
        normal.config_id = id;
    }
    deck
}

fn preset_of(col: &Collection, id: DeckId) -> DeckConfigId {
    match stored(col, id).kind {
        DeckKind::Normal(normal) => normal.config_id,
        DeckKind::Filtered(_) => panic!("filtered"),
    }
}

/// Preset `id` with `edit` applied.
fn edited(col: &Collection, id: DeckConfigId, edit: impl FnOnce(&mut DeckConfig)) -> PresetSave {
    let base = col.get_deck_config(id).unwrap().unwrap();
    let mut config = base.clone();
    edit(&mut config);
    PresetSave {
        config,
        base: Some(base),
    }
}

/// A save that links the Default deck to `preset`.
fn choose(col: &Collection, preset: DeckConfigId) -> DeckOptionsSave {
    let base = stored(col, TOP);
    DeckOptionsSave {
        removed: Vec::new(),
        presets: Vec::new(),
        deck: on_preset(&base, preset),
        base,
        subdecks: false,
    }
}

/// Everything a save can write.
fn snapshot(col: &Collection) -> impl PartialEq + std::fmt::Debug + use<> {
    let cards: Vec<Card> = (col.storage.db().prepare("SELECT id FROM cards ORDER BY id"))
        .unwrap()
        .query_map([], |row| row.get(0).map(CardId))
        .unwrap()
        .map(|id| col.get_card(id.unwrap()).unwrap().unwrap())
        .collect();
    (
        col.get_all_decks().unwrap(),
        col.get_deck_configs().unwrap(),
        cards,
        col.has_pending_fsrs_recompute().unwrap(),
    )
}

/// Runs `save`, checks that one Undo restores everything and one Redo brings it back.
fn save_undo_redo(col: &mut Collection, save: DeckOptionsSave) -> OpOutput<()> {
    let before = snapshot(col);
    let steps = col.undo_status();
    let out = col.save_deck_options(save).unwrap();
    let after = snapshot(col);
    assert_ne!(before, after);
    col.undo().unwrap();
    assert_eq!(snapshot(col), before);
    assert_eq!(col.undo_status().undo, steps.undo);
    col.redo().unwrap();
    assert_eq!(snapshot(col), after);
    out
}

fn left(col: &Collection, id: CardId) -> (u32, i32) {
    let card = col.get_card(id).unwrap().unwrap();
    (card.remaining_steps, card.due)
}

#[test]
fn editing_the_old_preset_and_choosing_another_moves_the_cards_once() {
    let mut s = setup();
    let in_other = add_card(&mut s.col, s.other);
    // A loses its last step; the deck moves to B, whose steps are those A had.
    let mut save = choose(&s.col, s.b);
    let edit = edited(&s.col, s.a, |p| p.inner.learn_steps = vec![1.0, 10.0]);
    save.presets.push(edit);
    let due = left(&s.col, s.card).1;
    let out = save_undo_redo(&mut s.col, save);
    assert_eq!(out.op, Op::UpdateDeckConfig);
    assert!(out.changes.decks && out.changes.deck_config && out.changes.study_queues);
    // Through A's new steps it would be 2: back on the 10 minute step.
    assert_eq!(left(&s.col, s.card), (1, due));
    assert_eq!(left(&s.col, in_other).0, 1);
    assert_eq!(preset_of(&s.col, TOP), s.b);
}

#[test]
fn deleting_a_preset_and_choosing_a_third_moves_the_cards_once() {
    let mut s = setup();
    let mut save = choose(&s.col, s.b);
    save.removed.push(s.a);
    save_undo_redo(&mut s.col, save);
    // Through Default (1m 10m) it would be 2.
    assert_eq!(left(&s.col, s.card).0, 1);
    assert!(s.col.get_deck_config(s.a).unwrap().is_none());
    assert_eq!(preset_of(&s.col, TOP), s.b);
    // The question before a delete says that the other decks go to Default.
    assert_eq!(preset_of(&s.col, s.other), DeckConfigId::DEFAULT);
    assert_eq!(preset_of(&s.col, s.kid), DeckConfigId::DEFAULT);
    // Removed somewhere else in the meantime: nothing left to do for it.
    let mut again = choose(&s.col, s.b);
    again.removed.push(s.a);
    assert!(s.col.save_deck_options(again).unwrap().changes.is_empty());
}

#[test]
fn the_deck_can_go_to_a_preset_made_in_the_same_save() {
    let mut s = setup();
    let stand_in = DeckConfigId(-1);
    let mut save = choose(&s.col, stand_in);
    save.subdecks = true;
    let mut new = edited(&s.col, s.a, |p| {
        p.id = stand_in;
        p.name = " New ".into();
        p.inner.learn_steps = vec![1.0, DAY];
    });
    new.base = None;
    save.presets.push(new);
    save_undo_redo(&mut s.col, save);
    let id = preset_of(&s.col, TOP);
    let new = s.col.get_deck_config(id).unwrap().unwrap();
    assert!(id.0 > 0 && ![s.a, s.b].contains(&id));
    assert_eq!(
        (new.name.as_str(), new.inner.learn_steps),
        ("New", vec![1.0, DAY])
    );
    assert_eq!(preset_of(&s.col, s.kid), id);
    assert_eq!(preset_of(&s.col, s.other), s.a);
    assert_eq!(left(&s.col, s.card).0, 1);
}

#[test]
fn a_save_that_fails_in_the_middle_leaves_no_trace() {
    let mut s = setup();
    let before = snapshot(&s.col);
    let undo = s.col.undo_status();
    let scm = s.col.storage.schema_modified().unwrap();
    let good = edited(&s.col, s.b, |p| p.inner.learn_steps = vec![5.0]);
    let nameless = edited(&s.col, DeckConfigId::DEFAULT, |p| p.name = " ".into());
    let missing = DeckConfigId(77);
    for (presets, chosen, kind) in [
        (
            vec![good.clone(), nameless],
            s.b,
            AppErrorKind::InvalidInput,
        ),
        (vec![good], missing, AppErrorKind::NotFound),
    ] {
        let save = DeckOptionsSave {
            removed: vec![s.a],
            presets,
            subdecks: true,
            ..choose(&s.col, chosen)
        };
        assert_eq!(s.col.save_deck_options(save).unwrap_err().kind, kind);
        assert_eq!(snapshot(&s.col), before);
        assert_eq!(s.col.undo_status(), undo);
        assert_eq!(s.col.storage.schema_modified().unwrap(), scm);
    }
    let mut save = choose(&s.col, s.b);
    save.removed.push(DeckConfigId::DEFAULT);
    let err = s.col.save_deck_options(save).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(snapshot(&s.col), before);
}

#[test]
fn memory_states_wait_only_for_what_the_whole_save_changed() {
    let mut s = setup();
    s.col.set_bool(BoolKey::Fsrs, true).unwrap();
    s.col
        .run_pending_fsrs_recompute(&JobContext::none())
        .unwrap();
    // Through Default they would change; A and B are the same to FSRS, and no other deck is on A.
    let strict = |p: &mut DeckConfig| p.inner.desired_retention = 0.8;
    for id in [s.a, s.b] {
        let save = DeckOptionsSave {
            presets: vec![edited(&s.col, id, strict)],
            ..choose(&s.col, s.a)
        };
        s.col.save_deck_options(save).unwrap();
        s.col
            .run_pending_fsrs_recompute(&JobContext::none())
            .unwrap();
    }
    for id in [s.kid, s.other] {
        let deck = on_preset(&stored(&s.col, id), s.b);
        s.col.update_deck(deck).unwrap();
    }
    assert!(!s.col.has_pending_fsrs_recompute().unwrap());
    let mut save = choose(&s.col, s.b);
    save.removed.push(s.a);
    s.col.save_deck_options(save).unwrap();
    assert!(!s.col.has_pending_fsrs_recompute().unwrap());

    // The deck goes back to Default, which has another retention.
    let save = choose(&s.col, DeckConfigId::DEFAULT);
    s.col.save_deck_options(save).unwrap();
    assert!(s.col.has_pending_fsrs_recompute().unwrap());
}

/// Preset B with other steps, and the Default deck as the screen read it, unchanged.
fn only_preset_b(s: &Setup, deck: &Deck) -> DeckOptionsSave {
    DeckOptionsSave {
        removed: Vec::new(),
        presets: vec![edited(&s.col, s.b, |p| p.inner.learn_steps = vec![5.0])],
        deck: deck.clone(),
        base: deck.clone(),
        subdecks: false,
    }
}

#[test]
fn a_preset_is_saved_though_the_deck_was_deleted_meanwhile() {
    let mut s = setup();
    let deck = stored(&s.col, s.other);
    s.col
        .remove_decks(&[s.other], crate::decks::RemoveDeckCards::Delete)
        .unwrap();
    let save = only_preset_b(&s, &deck);
    save_undo_redo(&mut s.col, save);
    let b = s.col.get_deck_config(s.b).unwrap().unwrap();
    assert_eq!(b.inner.learn_steps, [5.0]);
    // Its subdecks can't be linked any more.
    let mut save = only_preset_b(&s, &deck);
    save.subdecks = true;
    let err = s.col.save_deck_options(save).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
}

#[test]
fn a_preset_is_saved_though_the_deck_names_a_missing_one() {
    let mut s = setup();
    let missing = DeckConfigId(77);
    let (name, _) = s.col.storage.get_deck(s.other).unwrap().unwrap();
    let deck = on_preset(&stored(&s.col, s.other), missing);
    // As a restored collection can have it.
    s.col
        .transact(Op::SkipUndo, |col| col.storage.put_deck(&name, &deck))
        .unwrap();
    let save = only_preset_b(&s, &deck);
    save_undo_redo(&mut s.col, save);
    let b = s.col.get_deck_config(s.b).unwrap().unwrap();
    assert_eq!(b.inner.learn_steps, [5.0]);
    assert_eq!(preset_of(&s.col, s.other), missing);
}

#[test]
fn a_deck_that_leaves_a_preset_waiting_for_memory_states_goes_on_waiting() {
    for delete in [false, true] {
        let mut s = setup();
        s.col.set_bool(BoolKey::Fsrs, true).unwrap();
        s.col
            .run_pending_fsrs_recompute(&JobContext::none())
            .unwrap();
        // A changes and changes back: it still waits, and to FSRS it is the same as B.
        for retention in [0.8, 0.9] {
            let mut a = s.col.get_deck_config(s.a).unwrap().unwrap();
            a.inner.desired_retention = retention;
            s.col.update_deck_config(a).unwrap();
        }
        let mut save = choose(&s.col, s.b);
        if delete {
            save.removed.push(s.a);
        }
        s.col.save_deck_options(save).unwrap();
        let pending = s
            .col
            .get_config_json(fsrs_pending::PENDING_KEY)
            .unwrap()
            .unwrap();
        let decks = pending["decks"].as_array().unwrap();
        assert!(decks.contains(&TOP.0.into()), "delete {delete}: {pending}");
    }
}

#[test]
fn all_subdecks_get_the_preset_on_screen_though_the_deck_was_linked_elsewhere_meanwhile() {
    let mut s = setup();
    let mut save = choose(&s.col, s.a);
    save.subdecks = true;
    for id in [TOP, s.kid] {
        let deck = on_preset(&stored(&s.col, id), s.b);
        s.col.update_deck(deck).unwrap();
    }
    save_undo_redo(&mut s.col, save);
    assert_eq!(preset_of(&s.col, TOP), s.a);
    assert_eq!(preset_of(&s.col, s.kid), s.a);
}
