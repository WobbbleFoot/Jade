//! `next_states` and `answer_sequences` (ANALYSIS §6 SM-2, §8.2–§8.3 FSRS RULE).
//! Ported from the scheduler's P04.02 replay to the public API.

use athena_core::cards::FsrsMemoryState;
use athena_core::collection::Collection;
use athena_core::deckconfig::LeechAction;
use athena_core::ids::{CardId, DeckConfigId};
use athena_core::ops::Op;
use athena_core::scheduler::answering::CardAnswer;
use athena_core::scheduler::states::{CardState, LearnState, NormalState, Rating, ReviewState};
use athena_core::time::FixedClock;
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
        CardState::Filtered(f) => json!({ "unexpectedFiltered": format!("{f:?}") }),
    };
    json!({ "normal": normal })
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
        report.scenario(
            scenario["name"].as_str().unwrap(),
            diff(&ours, &scenario["output"], 1e-4),
        );
    }
    report.finish("next_states");
}

/// Waits, keeping `lrt` (and a due the generator leaves alone) fixed relative to now. The
/// generator moves the card's due and revlog into the past; here the clock moves forward.
fn wait(col: &mut Collection, clock: &FixedClock, id: CardId, days: i64, secs: i64) {
    use athena_core::cards::CardQueue;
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

fn answer(col: &mut Collection, id: CardId, rating: Rating) {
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
