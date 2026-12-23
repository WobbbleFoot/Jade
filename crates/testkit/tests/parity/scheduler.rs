//! `next_states`, `answer_sequences` and `load_balancer` (ANALYSIS §6 SM-2, §7 load
//! balancer, §8.2–§8.3 FSRS RULE). Ported from the scheduler's replays to the public API.

use std::collections::HashMap;
use std::sync::Arc;

use jade_core::cards::{Card, CardQueue, CardType, FsrsMemoryState};
use jade_core::collection::{Collection, CollectionBuilder};
use jade_core::config::{BoolKey, ConfigKey};
use jade_core::deckconfig::LeechAction;
use jade_core::decks::{FilteredSearchOrder, FilteredSearchTerm};
use jade_core::ids::{CardId, DeckConfigId, DeckId};
use jade_core::notetype::Notetype;
use jade_core::ops::Op;
use jade_core::scheduler::answering::CardAnswer;
use jade_core::scheduler::fuzz::FuzzMode;
use jade_core::scheduler::states::{
    CardState, FilteredState, LearnState, NormalState, Rating, ReviewState,
};
use jade_core::time::{FixedClock, TimestampMillis};
use serde_json::{Map, Value, json};

use crate::support::{
    Report, add_new_card, basic_notetype, card_state, collection, craft, diff, int, load, scenarios,
};

fn f32s(v: &Value) -> Vec<f32> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_f64().unwrap() as f32)
        .collect()
}

fn u32_of(v: &Value, key: &str) -> u32 {
    u32::try_from(int(v, key)).unwrap()
}

fn f32_of(v: &Value, key: &str) -> f32 {
    v[key].as_f64().unwrap() as f32
}

/// The fixture preset (the fields the scheduler reads).
fn apply_preset(col: &mut Collection, p: &Value) {
    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    let c = &mut config.inner;
    c.learn_steps = f32s(&p["learnSteps"]);
    c.relearn_steps = f32s(&p["relearnSteps"]);
    c.initial_ease = f32_of(p, "initialEase") / 1000.0;
    c.easy_multiplier = f32_of(p, "easyBonus");
    c.hard_multiplier = f32_of(p, "hardFactor");
    c.interval_multiplier = f32_of(p, "ivlMod");
    c.lapse_multiplier = f32_of(p, "lapseMult");
    c.maximum_review_interval = u32_of(p, "maxIvl");
    c.minimum_lapse_interval = u32_of(p, "minLapseIvl");
    c.graduating_interval_good = u32_of(p, "graduatingIvl");
    c.graduating_interval_easy = u32_of(p, "easyIvl");
    c.leech_threshold = u32_of(p, "leechThreshold");
    c.leech_action = match int(p, "leechAction") {
        0 => LeechAction::Suspend,
        _ => LeechAction::TagOnly,
    };
    c.desired_retention = f32_of(p, "desiredRetention");
    c.fsrs_params_6 = f32s(&p["fsrsParams"]);
    col.update_deck_config(config).unwrap();
}

/// Inserts unless it is a protobuf default (MessageToDict omits zero / false fields).
fn put(map: &mut Map<String, Value>, key: &str, value: Value) {
    let default = value.as_f64() == Some(0.0) || value == Value::Bool(false);
    if !default {
        map.insert(key.into(), value);
    }
}

fn put_memory(map: &mut Map<String, Value>, m: Option<FsrsMemoryState>) {
    if let Some(m) = m {
        map.insert(
            "memoryState".into(),
            json!({"stability": m.stability, "difficulty": m.difficulty}),
        );
    }
}

fn learning_json(l: &LearnState) -> Value {
    let mut map = Map::new();
    put(&mut map, "remainingSteps", l.remaining_steps.into());
    put(&mut map, "scheduledSecs", l.scheduled_secs.into());
    put(&mut map, "elapsedSecs", l.elapsed_secs.into());
    put_memory(&mut map, l.memory_state);
    Value::Object(map)
}

fn review_json(r: &ReviewState) -> Value {
    let mut map = Map::new();
    put(&mut map, "scheduledDays", r.scheduled_days.into());
    put(&mut map, "elapsedDays", r.elapsed_days.into());
    put(&mut map, "easeFactor", f64::from(r.ease_factor).into());
    put(&mut map, "lapses", r.lapses.into());
    put(&mut map, "leeched", r.leeched.into());
    put_memory(&mut map, r.memory_state);
    Value::Object(map)
}

/// Our state in the fixture's `MessageToDict(SchedulingState)` shape.
fn proto(state: &CardState) -> Value {
    let normal = match state {
        CardState::Normal(NormalState::New(n)) => json!({"new": {"position": n.position}}),
        CardState::Normal(NormalState::Learning(l)) => json!({"learning": learning_json(l)}),
        CardState::Normal(NormalState::Review(r)) => json!({"review": review_json(r)}),
        CardState::Normal(NormalState::Relearning(r)) => json!({
            "relearning": {
                "learning": learning_json(&r.learning),
                "review": review_json(&r.review),
            }
        }),
        CardState::Filtered(FilteredState::Rescheduling(r)) => {
            return json!({
                "filtered": {"rescheduling": {"originalState":
                    proto(&CardState::Normal(r.original_state))["normal"].clone()}}
            });
        }
        CardState::Filtered(f) => json!({ "unexpectedFiltered": format!("{f:?}") }),
    };
    json!({ "normal": normal })
}

/// Unix day of 2024-03-11, a Monday.
const MONDAY_EPOCH_DAY: i64 = 19_793;

/// An empty collection for a load balancer scenario: fuzz ON (seed card id + reps), clock at the
/// recorded UTC offset / rollover / weekday, the preset's options.
fn balancer_collection(input: &Value) -> Collection {
    let rollover = int(input, "rollover");
    let offset = i32::try_from(int(input, "utcOffsetMins")).unwrap();
    // Local time one hour after the rollover, on the study day with the recorded weekday.
    let local = (MONDAY_EPOCH_DAY + int(input, "todayWeekday")) * 86_400 + (rollover + 1) * 3_600;
    let utc = local + i64::from(offset) * 60;
    let clock = FixedClock::with_offset(TimestampMillis(utc * 1000), offset);
    let mut col = CollectionBuilder::in_memory()
        .clock(Arc::new(clock))
        .fuzz(FuzzMode::On)
        .build()
        .unwrap();
    let list = |key: &str| input.get(key).filter(|v| v.is_array()).map(f32s);
    let fsrs_params = list("fsrsParams").unwrap_or_default();
    col.set_bool(BoolKey::Fsrs, !fsrs_params.is_empty())
        .unwrap();
    col.set_bool(
        BoolKey::LoadBalancerEnabled,
        input["loadBalancer"].as_bool().unwrap(),
    )
    .unwrap();
    col.set_config(ConfigKey::Rollover, &rollover).unwrap();
    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    config.inner.fsrs_params_6 = fsrs_params;
    if let Some(steps) = list("relearnSteps") {
        config.inner.relearn_steps = steps;
    }
    if input.get("lapseMult").is_some() {
        config.inner.lapse_multiplier = f32_of(input, "lapseMult");
    }
    config.inner.bury_reviews = input["buryReviews"].as_bool().unwrap();
    if let Some(easy_days) = list("easyDays") {
        config.inner.easy_days_percentages = easy_days;
    }
    col.update_deck_config(config).unwrap();
    col
}

/// Makes `id` a review card due `days` from today (load and sibling cards).
fn review_due(col: &mut Collection, id: CardId, days: i64) {
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let mut card = col.get_card(id).unwrap().unwrap();
    card.ctype = CardType::Review;
    card.queue = CardQueue::Review;
    card.interval = 10;
    card.ease_factor = 2500;
    card.due = i32::try_from(today + days).unwrap();
    col.transact(Op::SkipUndo, |col| col.update_card(&card))
        .unwrap();
}

/// Adds one review card per recorded load day, notes from `first_note` on.
fn add_loads(col: &mut Collection, nt: &Notetype, input: &Value, first_note: i64) {
    let days = input["loadDaysFromToday"].as_array().unwrap();
    for (nid, day) in (first_note..).zip(days) {
        let position = i32::try_from(nid - 1000).unwrap();
        let load = add_new_card(col, nt, nid, position);
        review_due(col, load, day.as_i64().unwrap());
    }
}

/// Builds a rescheduling filtered deck from `search` and studies it: the generator's
/// `decks.new_filtered` selects the deck (anki/decks.py:525-529), so the session it answers from
/// is the filtered deck's (Anki `pop_entry` refuses a card that is not queued,
/// A-ANSWER-NOT-QUEUED).
fn study_filtered(col: &mut Collection, search: String, order: FilteredSearchOrder) {
    let mut deck = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    deck.config.reschedule = true;
    deck.config.search_terms = vec![FilteredSearchTerm {
        search,
        limit: 100,
        order,
    }];
    let filtered = col.add_or_update_filtered_deck(deck).unwrap().output;
    col.set_current_deck(filtered).unwrap();
}

/// A whole session with the balancer: the cards answered one after another from the head of the
/// queue, so what each answer does to the balancer (Anki answering/mod.rs:365-376,
/// `LoadBalancer::add_card`) reaches the next one. ANALYSIS §7.
pub fn load_balancer_session() {
    let fixture = load("load_balancer_session");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let input = &scenario["input"];
        let mut col = balancer_collection(input);
        let nt = basic_notetype(&mut col);
        let cards = input["cards"].as_array().unwrap();
        let mut ratings = HashMap::new();
        for (nid, card) in (1001..).zip(cards) {
            let position = i32::try_from(nid - 1000).unwrap();
            let id = add_new_card(&mut col, &nt, nid, position);
            craft(&mut col, id, card);
            ratings.insert(id, rating(card["rating"].as_str().unwrap()));
        }
        let loads_from = 1001 + i64::try_from(cards.len()).unwrap();
        add_loads(&mut col, &nt, input, loads_from);
        if input["filteredResched"].as_bool().unwrap() {
            let ids: Vec<String> = (1001..loads_from)
                .map(|nid| (nid * 100).to_string())
                .collect();
            study_filtered(
                &mut col,
                format!("cid:{}", ids.join(",")),
                FilteredSearchOrder::Added,
            );
        }
        let answered: Vec<Value> = cards
            .iter()
            .map(|_| {
                let id = col.get_queued_cards(1, false).unwrap().cards[0].card.id;
                answer(&mut col, id, ratings[&id]);
                let after = col.get_card(id).unwrap().unwrap();
                json!({"cardId": id.0, "queue": after.queue as i64, "ivl": after.interval})
            })
            .collect();
        let diffs = diff(&Value::Array(answered), &scenario["output"], 0.0);
        report.scenario(scenario["name"].as_str().unwrap(), diffs);
    }
    report.finish("load_balancer_session");
}

/// Load balancer and Easy Days (PARITY-LB, P04.05): queues built with `get_queued_cards` first
/// (Anki keeps the balancer in the queue state), then next states and the answered due.
pub fn load_balancer() {
    let fixture = load("load_balancer");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let input = &scenario["input"];
        let mut col = balancer_collection(input);
        let nt = basic_notetype(&mut col);
        let card_id = int(input, "cardId");
        let id = add_new_card(&mut col, &nt, card_id / 100, 1);
        craft(&mut col, id, &input["card"]);
        let today = i64::from(col.timing_today().unwrap().days_elapsed);
        add_loads(&mut col, &nt, input, 1002);
        if let Some(day) = input["siblingDueDaysFromToday"].as_i64() {
            let target = col.get_card(id).unwrap().unwrap();
            let mut sibling = Card {
                id: CardId(card_id + 1),
                note_id: target.note_id,
                deck_id: DeckId(1),
                template_idx: 1,
                ..Card::default()
            };
            col.transact(Op::SkipUndo, |col| col.add_card(&mut sibling))
                .unwrap();
            review_due(&mut col, sibling.id, day);
        }
        if input["filteredResched"].as_bool().unwrap() {
            study_filtered(&mut col, format!("cid:{card_id}"), FilteredSearchOrder::Due);
        }
        // The reviewer builds the session queues before asking for next states.
        col.get_queued_cards(1, false).unwrap();

        let states = col.get_scheduling_states(id).unwrap();
        let ours = json!({
            "current": proto(&states.current),
            "again": proto(&states.again),
            "hard": proto(&states.hard),
            "good": proto(&states.good),
            "easy": proto(&states.easy),
        });
        let out = &scenario["output"];
        let mut diffs: Vec<String> = diff(&ours, &out["states"], 1e-4)
            .into_iter()
            .map(|d| format!("states {d}"))
            .collect();
        answer(&mut col, id, Rating::Good);
        let after = project(&card_state(&col, id), &out["afterGood"]);
        diffs.extend(
            diff(&after, &out["afterGood"], 1e-3)
                .into_iter()
                .map(|d| format!("afterGood {d}")),
        );
        let due = i64::from(col.get_card(id).unwrap().unwrap().due) - today;
        diffs.extend(
            diff(&json!(due), &out["chosenDueDaysFromToday"], 0.0)
                .into_iter()
                .map(|d| format!("chosenDue {d}")),
        );
        report.scenario(scenario["name"].as_str().unwrap(), diffs);
    }
    report.finish("load_balancer");
}

/// `get_scheduling_states` for 9 crafted card states x 5 presets (3 SM-2, 2 FSRS).
pub fn next_states() {
    let fixture = load("next_states");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let input = &scenario["input"];
        let clock = FixedClock::at_secs(crate::support::NOW);
        let mut col = collection(&clock, input["fsrs"].as_bool().unwrap());
        apply_preset(&mut col, &input["preset"]);
        let nt = basic_notetype(&mut col);
        let id = add_new_card(&mut col, &nt, int(input, "cardId") / 100, 1);
        craft(&mut col, id, &input["card"]);
        let states = col.get_scheduling_states(id).unwrap();
        let ours = json!({
            "current": proto(&states.current),
            "again": proto(&states.again),
            "hard": proto(&states.hard),
            "good": proto(&states.good),
            "easy": proto(&states.easy),
        });
        let name = scenario["name"].as_str().unwrap();
        let mut ours = ours;
        let mut anki = scenario["output"].clone();
        // A-Q22 (intentional departure): the elapsed time of a learning card answered "in the
        // future" is negative. Anki's `as u32` wraps it (about 136 years); Jade clamps to 0
        // (so `elapsedSecs` is 0 / omitted). Only the wrapped value is excused, never anything else.
        let anki_elapsed = anki["current"]["normal"]["learning"]["elapsedSecs"].as_i64();
        let wrapped = name.contains("answered_in_future")
            && anki_elapsed.is_some_and(|e| e > i64::from(u32::MAX) - 10_000_000);
        if wrapped {
            let ours_elapsed = ours["current"]["normal"]["learning"]["elapsedSecs"].as_i64();
            assert!(
                ours_elapsed.unwrap_or(0) == 0,
                "{name}: ours must clamp to 0, got {ours_elapsed:?}"
            );
            for v in [&mut ours, &mut anki] {
                v["current"]["normal"]["learning"]
                    .as_object_mut()
                    .unwrap()
                    .remove("elapsedSecs");
            }
            report.departure(name, "A-Q22", diff(&ours, &anki, 1e-4));
        } else {
            report.scenario(name, diff(&ours, &anki, 1e-4));
        }
    }
    report.finish("next_states");
}

/// Waits, keeping `lrt` (and a due the generator leaves alone) fixed relative to now. The
/// generator moves the card's due and revlog into the past; here the clock moves forward.
fn wait(col: &mut Collection, clock: &FixedClock, id: CardId, days: i64, secs: i64) {
    use jade_core::cards::CardQueue;
    let delta = days * 86_400 + secs;
    if delta == 0 {
        return;
    }
    clock.advance_secs(delta);
    let mut card = col.get_card(id).unwrap().unwrap();
    if let Some(lrt) = card.data.last_review_time.as_mut() {
        lrt.0 += delta;
    }
    if matches!(card.queue, CardQueue::Learn | CardQueue::PreviewRepeat) {
        // The generator moves an intraday due only for `secs`.
        card.due += i32::try_from(days * 86_400).unwrap();
    }
    col.transact(Op::SkipUndo, |col| col.update_card(&card))
        .unwrap();
}

fn rating(name: &str) -> Rating {
    match name {
        "again" => Rating::Again,
        "hard" => Rating::Hard,
        "good" => Rating::Good,
        "easy" => Rating::Easy,
        other => panic!("unknown rating {other}"),
    }
}

pub fn answer(col: &mut Collection, id: CardId, rating: Rating) {
    let states = col.get_scheduling_states(id).unwrap();
    let new_state = match rating {
        Rating::Again => states.again,
        Rating::Hard => states.hard,
        Rating::Good => states.good,
        Rating::Easy => states.easy,
    };
    col.answer_card(&CardAnswer {
        card_id: id,
        current_state: states.current,
        new_state,
        rating,
        answered_at: col.now_millis(),
        milliseconds_taken: 5_000,
        custom_data: None,
    })
    .unwrap();
}

/// Only the keys the fixture has (it lists the fields the generator recorded).
fn project(ours: &Value, like: &Value) -> Value {
    match (ours, like) {
        (Value::Object(o), Value::Object(l)) => Value::Object(
            l.keys()
                .filter_map(|k| o.get(k).map(|v| (k.clone(), v.clone())))
                .collect(),
        ),
        _ => ours.clone(),
    }
}

/// Card fields, memory states and revlog rows after every answer (SM-2 and FSRS).
pub fn answer_sequences() {
    let fixture = load("answer_sequences");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let input = &scenario["input"];
        let clock = FixedClock::at_secs(crate::support::NOW);
        let mut col = collection(&clock, input["fsrs"].as_bool().unwrap());
        if let Some(preset) = input.get("preset") {
            apply_preset(&mut col, preset);
        }
        let nt = basic_notetype(&mut col);
        let id = add_new_card(&mut col, &nt, int(input, "cardId") / 100, 1);
        let mut diffs = Vec::new();
        for (i, step) in scenario["output"]["after"]
            .as_array()
            .unwrap()
            .iter()
            .enumerate()
        {
            wait(
                &mut col,
                &clock,
                id,
                int(step, "elapsedDays"),
                int(step, "elapsedSecs"),
            );
            let r = step["rating"].as_str().unwrap();
            answer(&mut col, id, rating(r));
            let ours = project(&card_state(&col, id), &step["card"]);
            for d in diff(&ours, &step["card"], 1e-3) {
                diffs.push(format!("step {i} ({r}) {d}"));
            }
        }
        let revlog: Vec<Value> = col
            .get_revlog_for_card(id)
            .unwrap()
            .iter()
            .map(|row| {
                json!({
                    "ease": row.button_chosen,
                    "ivl": row.interval,
                    "lastIvl": row.last_interval,
                    "factor": row.ease_factor,
                    "type": row.review_kind as i64,
                })
            })
            .collect();
        let keys = json!({"ease": 0, "ivl": 0, "lastIvl": 0, "factor": 0, "type": 0});
        let expected: Vec<Value> = scenario["output"]["revlog"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| project(e, &keys))
            .collect();
        for d in diff(&Value::Array(revlog), &Value::Array(expected), 0.0) {
            diffs.push(format!("revlog {d}"));
        }
        report.scenario(scenario["name"].as_str().unwrap(), diffs);
    }
    report.finish("answer_sequences");
}
