//! `deck_options_save`: the learning and relearning cards after one Save of the Deck Options
//! screen (OPTIONS-ONE-SAVE, ANALYSIS §6.2 RULE).

use jade_core::collection::Collection;
use jade_core::deckconfig::{DeckConfig, DeckOptionsSave, PresetSave};
use jade_core::decks::DeckKind;
use jade_core::ids::{CardId, DeckConfigId, DeckId};
use jade_core::time::FixedClock;
use serde_json::{Value, json};

use crate::support::{
    NOW, Report, add_new_card, basic_notetype, card_queue, card_type, collection, diff, load,
    scenarios,
};

/// Gives `preset` the fixture's `[learning, relearning]` steps.
fn set_steps(preset: &mut DeckConfig, steps: &Value) {
    let list = |v: &Value| serde_json::from_value::<Vec<f32>>(v.clone()).unwrap();
    preset.inner.learn_steps = list(&steps[0]);
    preset.inner.relearn_steps = list(&steps[1]);
}

fn link(col: &mut Collection, deck: DeckId, preset: DeckConfigId) {
    let mut deck = col.get_deck(deck).unwrap().unwrap();
    if let DeckKind::Normal(normal) = &mut deck.kind {
        normal.config_id = preset;
    }
    col.update_deck(deck).unwrap();
}

fn cards_after_save(input: &Value) -> Value {
    let mut col = collection(&FixedClock::at_secs(NOW), false);
    let nt = basic_notetype(&mut col);
    let mut preset = |name: &str, key: &str| {
        let mut preset = col.get_deck_config(DeckConfigId(1)).unwrap().unwrap();
        set_steps(&mut preset, &input[key]);
        let added = col.add_deck_config(name, Some(preset.inner)).unwrap();
        added.output
    };
    let (a, b) = (preset("A", "a"), preset("B", "b"));
    let stand_in = DeckConfigId(-1);
    let id = |name: &str| match name {
        "A" => a,
        "B" => b,
        "New" => stand_in,
        _ => DeckConfigId(1),
    };
    let top = col.add_deck("Top").unwrap().output;
    let kid = col.add_deck("Top::Kid").unwrap().output;
    link(&mut col, top, a);
    link(&mut col, kid, a);
    let crafted = input["cards"].as_array().unwrap();
    let mut add = |deck: DeckId, first: i64| -> Vec<CardId> {
        (first..)
            .zip(crafted)
            .map(|(nid, state)| {
                let id = add_new_card(&mut col, &nt, nid, 1);
                let mut card = col.get_card(id).unwrap().unwrap();
                card.deck_id = deck;
                card.ctype = card_type(state[0].as_i64().unwrap());
                card.queue = card_queue(1);
                card.remaining_steps = u32::try_from(state[1].as_u64().unwrap()).unwrap();
                card.due = i32::try_from(NOW).unwrap();
                col.transact(jade_core::ops::Op::SkipUndo, |col| col.update_card(&card))
                    .unwrap();
                id
            })
            .collect()
    };
    let decks = [("top", add(top, 1001)), ("kid", add(kid, 2001))];

    let edits = input["edit"].as_object().into_iter().flatten();
    let mut presets: Vec<PresetSave> = edits
        .map(|(name, steps)| {
            let base = col.get_deck_config(id(name)).unwrap().unwrap();
            let mut config = base.clone();
            set_steps(&mut config, steps);
            PresetSave {
                config,
                base: Some(base),
            }
        })
        .collect();
    if let Some(steps) = input.get("add") {
        let mut config = col.get_deck_config(DeckConfigId(1)).unwrap().unwrap();
        config.id = stand_in;
        config.name = "New".into();
        set_steps(&mut config, steps);
        presets.push(PresetSave { config, base: None });
    }
    let base = col.get_deck(top).unwrap().unwrap();
    let mut deck = base.clone();
    if let DeckKind::Normal(normal) = &mut deck.kind {
        normal.config_id = id(input["choose"].as_str().unwrap());
    }
    let removed = input["delete"].as_array().into_iter().flatten();
    col.save_deck_options(DeckOptionsSave {
        removed: removed.map(|name| id(name.as_str().unwrap())).collect(),
        presets,
        deck,
        base,
        subdecks: input["children"] == true,
    })
    .unwrap();

    let mut out = json!({});
    for (name, ids) in decks {
        // Where the other decks of a deleted preset go is a known difference (ANALYSIS §3.6).
        if name == "kid" && input.get("delete").is_some() {
            continue;
        }
        out[name] = (ids.iter())
            .map(|id| {
                let card = col.get_card(*id).unwrap().unwrap();
                json!({
                    "type": card.ctype as i64,
                    "queue": card.queue as i64,
                    "left": card.remaining_steps,
                    "dueKept": i64::from(card.due) == NOW,
                })
            })
            .collect();
    }
    out
}

pub fn deck_options_save() {
    let fixture = load("deck_options_save");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let ours = cards_after_save(&scenario["input"]);
        let name = scenario["name"].as_str().unwrap();
        report.scenario(name, diff(&ours, &scenario["output"], 0.0));
    }
    report.finish("deck_options_save");
}
