//! `answer_effects` (SCHED-ANSWER): what an answer changes besides its own card. Which siblings
//! are buried (ANALYSIS §10) and how the "studied today" counters move the limits (§9.2 RULE).

use jade_core::cards::Card;
use jade_core::ids::{CardId, DeckConfigId, DeckId, NoteId};
use jade_core::ops::Op;
use jade_core::scheduler::states::Rating;
use jade_core::time::FixedClock;
use serde_json::{Value, json};

use crate::queues::{add_note, apply_options, deck_id, deck_preset, notetype, tree_json};
use crate::scheduler::answer;
use crate::support::{
    Report, add_new_card, basic_notetype, collection, craft, diff, int, load, scenarios,
};

type Col = jade_core::collection::Collection;

fn studied(col: &Col, deck: DeckId) -> Value {
    let common = col.get_deck(deck).unwrap().unwrap().common;
    json!({"new": common.new_studied, "review": common.review_studied})
}

/// Note `noteId` with one card per state; the first one is answered Good.
fn buried_siblings(col: &mut Col, input: &Value) -> Value {
    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    apply_options(&mut config.inner, &options_of(&input["bury"]));
    col.update_deck_config(config).unwrap();
    let nid = int(input, "noteId");
    let nt = basic_notetype(col);
    let answered = add_new_card(col, &nt, nid, 1);
    let mut ids = vec![answered];
    let cards = input["cards"].as_array().unwrap();
    for ord in 1..cards.len() {
        let mut card = Card {
            id: CardId(nid * 100 + i64::try_from(ord).unwrap()),
            note_id: NoteId(nid),
            deck_id: DeckId(1),
            template_idx: u16::try_from(ord).unwrap(),
            due: 1,
            ..Card::default()
        };
        col.transact(Op::SkipUndo, |col| col.add_card(&mut card))
            .unwrap();
        ids.push(card.id);
    }
    for (&id, card) in ids.iter().zip(cards) {
        if int(card, "type") != 0 {
            craft(col, id, card);
        }
    }
    answer(col, answered, Rating::Good);
    let queues: Vec<i64> = ids
        .iter()
        .map(|&id| col.get_card(id).unwrap().unwrap().queue as i64)
        .collect();
    json!({"queues": queues, "studied": studied(col, DeckId(1))})
}

/// The generator's `BURY_OPTIONS`.
fn options_of(name: &Value) -> Value {
    match name.as_str().unwrap() {
        "bury_new" => json!({"new__bury": 1}),
        "bury_reviews" => json!({"rev__bury": 1}),
        "bury_interday" => json!({"buryInterdayLearning": 1}),
        "bury_all" => json!({"new__bury": 1, "rev__bury": 1, "buryInterdayLearning": 1}),
        other => panic!("unknown bury option {other}"),
    }
}

/// Decks P and P::C (limits in both presets), one card per state in P::C; one is answered Easy.
fn limits_after_answer(col: &mut Col, input: &Value) -> Value {
    let parent = deck_id(col, "P");
    let child = deck_id(col, "P::C");
    deck_preset(col, parent, "parent", &input["limits"]);
    deck_preset(col, child, "child", &input["limits"]);
    let nt = notetype(col, 1);
    for (nid, card) in (1001..).zip(input["cards"].as_array().unwrap()) {
        add_note(col, &nt, nid, child, i32::try_from(nid - 1000).unwrap());
        if int(card, "type") != 0 {
            craft(col, CardId(nid * 100), card);
        }
    }
    let tree = |col: &mut Col| {
        let mut tree = tree_json(&col.deck_tree_with_counts().unwrap());
        tree["name"] = json!("");
        tree
    };
    let before = tree(col);
    answer(col, CardId(int(input, "answered")), Rating::Easy);
    let after = tree(col);
    json!({
        "before": before,
        "after": after,
        "studied": {"P": studied(col, parent), "P::C": studied(col, child)},
    })
}

pub fn answer_effects() {
    let fixture = load("answer_effects");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let input = &scenario["input"];
        let clock = FixedClock::at_secs(crate::support::NOW);
        let mut col = collection(&clock, false);
        let ours = if input.get("limits").is_some() {
            limits_after_answer(&mut col, input)
        } else {
            buried_siblings(&mut col, input)
        };
        report.scenario(
            scenario["name"].as_str().unwrap(),
            diff(&ours, &scenario["output"], 0.0),
        );
    }
    report.finish("answer_effects");
}
