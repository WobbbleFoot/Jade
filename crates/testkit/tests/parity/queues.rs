//! `queue_order` (P05.02–P05.04) and `deck_counts` (P05.05), ANALYSIS §9. Setup follows the
//! queues-search unit tests (`builder_tests.rs::parity_collection`, `counts_tests.rs::Fixture`),
//! but every value comes from the fixture input.

use athena_core::collection::Collection;
use athena_core::deckconfig::{
    DeckConfigInner, NewCardGatherPriority, NewCardSortOrder, ReviewCardOrder, ReviewMix,
};
use athena_core::decks::DeckKind;
use athena_core::ids::{CardId, DeckId, NoteId};
use athena_core::notes::Note;
use athena_core::notetype::{CardTemplate, NoteField, Notetype};
use athena_core::ops::Op;
use athena_core::scheduler::queue::{DeckTreeNodeWithCounts, QueueEntryKind};
use athena_core::time::FixedClock;
use serde_json::{Value, json};

use crate::support::{Report, collection, craft, diff, int, load, scenarios};

fn gather(n: i64) -> NewCardGatherPriority {
    use NewCardGatherPriority as G;
    match n {
        0 => G::Deck,
        1 => G::LowestPosition,
        2 => G::HighestPosition,
        3 => G::RandomNotes,
        4 => G::RandomCards,
        5 => G::DeckThenRandomNotes,
        other => panic!("newGatherPriority {other}"),
    }
}

fn sort(n: i64) -> NewCardSortOrder {
    use NewCardSortOrder as S;
    match n {
        0 => S::Template,
        1 => S::NoSort,
        2 => S::TemplateThenRandom,
        3 => S::RandomNoteThenTemplate,
        4 => S::RandomCard,
        other => panic!("newSortOrder {other}"),
    }
}

fn review_order(n: i64) -> ReviewCardOrder {
    use ReviewCardOrder as R;
    match n {
        0 => R::Day,
        1 => R::DayThenDeck,
        2 => R::DeckThenDay,
        3 => R::IntervalsAscending,
        4 => R::IntervalsDescending,
        5 => R::EaseAscending,
        6 => R::EaseDescending,
        other => panic!("reviewOrder {other}"),
    }
}

fn mix(n: i64) -> ReviewMix {
    match n {
        0 => ReviewMix::MixWithReviews,
        1 => ReviewMix::AfterReviews,
        2 => ReviewMix::BeforeReviews,
        other => panic!("mix {other}"),
    }
}

/// Applies the generator's `preset(**changes)` keys (`new__perDay`, `reviewOrder`, …).
fn apply_options(inner: &mut DeckConfigInner, options: &Value) {
    for (key, value) in options.as_object().unwrap() {
        let n = value.as_i64().unwrap();
        let count = || u32::try_from(n).unwrap();
        match key.as_str() {
            "newGatherPriority" => inner.new_card_gather_priority = gather(n),
            "newSortOrder" => inner.new_card_sort_order = sort(n),
            "reviewOrder" => inner.review_order = review_order(n),
            "newMix" => inner.new_mix = mix(n),
            "interdayLearningMix" => inner.interday_learning_mix = mix(n),
            "new__perDay" => inner.new_per_day = count(),
            "rev__perDay" => inner.reviews_per_day = count(),
            other => panic!("unknown preset option {other}"),
        }
    }
}

pub fn notetype(col: &mut Collection, templates: usize) -> Notetype {
    let mut nt = Notetype {
        name: format!("nt{templates}"),
        fields: vec![NoteField {
            name: "F".into(),
            ..NoteField::default()
        }],
        templates: (0..templates)
            .map(|i| CardTemplate {
                name: format!("C{i}"),
                ..CardTemplate::default()
            })
            .collect(),
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt
}

/// A note `nid` with one new card per template (`nid*100 + ord`) in `deck` at `position`.
pub fn add_note(col: &mut Collection, nt: &Notetype, nid: i64, deck: DeckId, position: i32) {
    let mut note = Note {
        id: NoteId(nid),
        notetype_id: nt.id,
        fields: vec!["x".into()],
        ..Note::default()
    };
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        for ord in 0..nt.templates.len() {
            col.add_card(&mut athena_core::cards::Card {
                id: CardId(nid * 100 + i64::try_from(ord).unwrap()),
                note_id: note.id,
                deck_id: deck,
                template_idx: u16::try_from(ord).unwrap(),
                due: position,
                ..athena_core::cards::Card::default()
            })?;
        }
        Ok(())
    })
    .unwrap();
}

pub fn deck_id(col: &mut Collection, name: &str) -> DeckId {
    match col.get_deck_by_name(name).unwrap() {
        Some(deck) => deck.id,
        None => col.add_deck(name).unwrap().output,
    }
}

/// Decks Q, Q::A, Q::B; the shared preset edited per `options`; the fixture's cards (one note
/// each, new positions 1.. in id order); `get_queued_cards` from Q.
pub fn queue_order() {
    let fixture = load("queue_order");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let input = &scenario["input"];
        let clock = FixedClock::at_secs(crate::support::NOW);
        let mut col = collection(&clock, false);
        let selected = deck_id(&mut col, input["selectedDeck"].as_str().unwrap());
        let mut config = col.config_for_deck(selected).unwrap();
        apply_options(&mut config.inner, &input["options"]);
        col.update_deck_config(config).unwrap();
        let nt = notetype(&mut col, 1);
        let mut position = 0;
        for card in input["cards"].as_array().unwrap() {
            let id = int(card, "id");
            let deck = deck_id(&mut col, card["deck"].as_str().unwrap());
            let state = &card["card"];
            let is_new = int(state, "queue") == 0;
            if is_new {
                position += 1;
            }
            add_note(&mut col, &nt, id / 100, deck, position);
            if !is_new {
                craft(&mut col, CardId(id), state);
            }
        }
        col.set_current_deck(selected).unwrap();
        let queued = col.get_queued_cards(1000, false).unwrap();
        let ours = json!({
            "counts": {
                "new": queued.counts.new,
                "learning": queued.counts.learning,
                "review": queued.counts.review,
            },
            "order": queued.cards.iter().map(|q| json!({
                "id": q.card.id.0,
                // Anki's `QueuedCards.Queue` (NEW 0, LEARNING 1, REVIEW 2), not `cards.queue`.
                "queue": match q.kind {
                    QueueEntryKind::New => 0,
                    QueueEntryKind::Learning => 1,
                    QueueEntryKind::Review => 2,
                },
            })).collect::<Vec<_>>(),
        });
        report.scenario(
            scenario["name"].as_str().unwrap(),
            diff(&ours, &scenario["output"], 0.0),
        );
    }
    report.finish("queue_order");
}

/// The generator's `preset(ctx, deck, name, **changes)`: a new preset with the changes.
pub fn deck_preset(col: &mut Collection, deck: DeckId, name: &str, options: &Value) {
    let mut inner = DeckConfigInner::default();
    apply_options(&mut inner, options);
    let id = col.add_deck_config(name, Some(inner)).unwrap().output;
    let mut d = col.get_deck(deck).unwrap().unwrap();
    if let DeckKind::Normal(normal) = &mut d.kind {
        normal.config_id = id;
    }
    col.update_deck(d).unwrap();
}

/// The generator's `tree()`: name and counts, children in order.
pub fn tree_json(node: &DeckTreeNodeWithCounts) -> Value {
    json!({
        "name": node.name,
        "new": node.new_count,
        "learn": node.learn_count,
        "review": node.review_count,
        "children": node
            .children
            .iter()
            .filter(|c| c.name != "Default")
            .map(tree_json)
            .collect::<Vec<_>>(),
    })
}

/// P (parentPreset), P::C1 (childPreset) with 6 Basic notes, P::C2::G with 4 two-card notes;
/// the fixture's crafted cards; `deck_tree_with_counts`.
pub fn deck_counts() {
    let fixture = load("deck_counts");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let input = &scenario["input"];
        let clock = FixedClock::at_secs(crate::support::NOW);
        let mut col = collection(&clock, false);
        let p = deck_id(&mut col, "P");
        let c1 = deck_id(&mut col, "P::C1");
        deck_id(&mut col, "P::C2");
        let g = deck_id(&mut col, "P::C2::G");
        deck_preset(&mut col, p, "parent", &input["parentPreset"]);
        deck_preset(&mut col, c1, "child", &input["childPreset"]);
        let basic = notetype(&mut col, 1);
        let reversed = notetype(&mut col, 2);
        for n in 0..6 {
            add_note(
                &mut col,
                &basic,
                1001 + n,
                c1,
                i32::try_from(n + 1).unwrap(),
            );
        }
        for n in 0..4 {
            add_note(
                &mut col,
                &reversed,
                1007 + n,
                g,
                i32::try_from(n + 7).unwrap(),
            );
        }
        for crafted in input["crafted"].as_array().unwrap() {
            craft(&mut col, CardId(int(crafted, "id")), &crafted["card"]);
        }
        let tree = col.deck_tree_with_counts().unwrap();
        let mut ours = tree_json(&tree);
        ours["name"] = json!("");
        report.scenario(
            scenario["name"].as_str().unwrap(),
            diff(&ours, &scenario["output"], 0.0),
        );
    }
    report.finish("deck_counts");
}
