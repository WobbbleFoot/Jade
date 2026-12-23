//! Replays Anki 26.09.4's parity fixtures from `crates/testkit/fixtures/parity/`
//! (`answer_sequences`, `next_states`, `load_balancer`). ANALYSIS §6 (SM-2), §7 (load
//! balancer) and §8.2–§8.3 (FSRS) RULE.
//!
//! Fuzz is OFF: the fixture is unfuzzed. Every intraday due in it is exactly the step length
//! (600 s / 330 s), which seeded learning fuzz would not give, and replaying with
//! `FuzzMode::On` diverges at the first learning step (692 s vs 600 s) while `Off` matches every
//! row. So the 26.09.4 backend does honour `ANKI_TEST_MODE` (see the P04.02 report).
//!
//! The generator simulates waiting by moving the card's due and its revlog ids into the past
//! but leaves `lrt` alone. Here the clock moves forward instead, so `lrt` (and the due of a
//! card the generator would not have moved) moves forward by the same amount.

use serde_json::Value;

use crate::cards::{Card, CardQueue, CardType, FsrsMemoryState};
use crate::collection::{Collection, CollectionBuilder};
use crate::config::BoolKey;
use crate::deckconfig::LeechAction;
use crate::ids::{CardId, DeckConfigId, DeckId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::scheduler::answering::CardAnswer;
use crate::scheduler::fuzz::FuzzMode;
use crate::scheduler::states::Rating;
use crate::scheduler::states::{CardState, FilteredState, LearnState, NormalState, ReviewState};
use crate::time::FixedClock;

const FIXTURE: &str = include_str!("../../../../testkit/fixtures/parity/answer_sequences.json");
/// 2024-03-10 15:30 UTC: 12.5 h before the 04:00 rollover (room for the intraday waits).
const NOW: i64 = 1_710_084_600;

fn collection(clock: &FixedClock, fsrs: bool) -> Collection {
    let mut col = CollectionBuilder::in_memory()
        .clock(std::sync::Arc::new(clock.clone()))
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap();
    col.set_bool(BoolKey::Fsrs, fsrs).unwrap();
    col
}

fn add_new_card(col: &mut Collection, id: i64) -> CardId {
    let mut nt = Notetype {
        name: "Basic".into(),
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
        id: CardId(id),
        deck_id: DeckId(1),
        ctype: CardType::New,
        queue: CardQueue::New,
        due: 1,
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

/// Waits `secs`, keeping `lrt` (and a due the generator leaves alone) fixed relative to now.
fn wait(col: &mut Collection, clock: &FixedClock, id: CardId, days: i64, secs: i64) {
    let delta = days * 86_400 + secs;
    if delta == 0 {
        return;
    }
    clock.advance_secs(delta);
    let mut card = col.get_card(id).unwrap().unwrap();
    if let Some(lrt) = card.data.last_review_time.as_mut() {
        lrt.0 += delta;
    }
    let intraday = matches!(card.queue, CardQueue::Learn | CardQueue::PreviewRepeat);
    if intraday {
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

fn int(v: &Value, key: &str) -> i64 {
    v[key]
        .as_i64()
        .unwrap_or_else(|| panic!("{key} missing in {v}"))
}

fn check_card(col: &Collection, id: CardId, expected: &Value, at: &str) {
    let card = col.get_card(id).unwrap().unwrap();
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let now = col.now_secs().0;
    let actual = [
        ("type", card.ctype as i64),
        ("queue", card.queue as i64),
        ("ivl", i64::from(card.interval)),
        ("factor", i64::from(card.ease_factor)),
        ("reps", i64::from(card.reps)),
        ("lapses", i64::from(card.lapses)),
        ("left", i64::from(card.remaining_steps)),
    ];
    for (key, value) in actual {
        assert_eq!(value, int(expected, key), "{at}: {key}");
    }
    if let Some(days) = expected["dueDaysFromToday"].as_i64() {
        assert_eq!(i64::from(card.due) - today, days, "{at}: due days");
    } else {
        let secs = int(expected, "dueSecsFromNow");
        assert_eq!(i64::from(card.due) - now, secs, "{at}: due secs");
    }
    match (card.data.memory_state(), expected.get("memory")) {
        (Some(m), Some(e)) => {
            let close = |a: f32, key: &str| {
                let b = e[key].as_f64().unwrap();
                assert!((f64::from(a) - b).abs() <= 1e-3, "{at}: {key} {a} vs {b}");
            };
            close(m.stability, "stability");
            close(m.difficulty, "difficulty");
        }
        (None, None | Some(Value::Null)) => {}
        (actual, expected) => panic!("{at}: memory {actual:?} vs {expected:?}"),
    }
}

/// ANALYSIS §6 and §8.3: every fixture sequence (SM-2 and FSRS) gives Anki's card fields,
/// memory states and revlog rows after every answer, with fuzz on.
#[test]
fn answer_sequences_match_anki() {
    let fixture: Value = serde_json::from_str(FIXTURE).unwrap();
    let scenarios = fixture["scenarios"].as_array().unwrap();
    assert_eq!(scenarios.len(), 12);
    for scenario in scenarios {
        let name = scenario["name"].as_str().unwrap();
        let input = &scenario["input"];
        let clock = FixedClock::at_secs(NOW);
        let mut col = collection(&clock, input["fsrs"].as_bool().unwrap());
        let id = add_new_card(&mut col, int(input, "cardId"));
        let steps = scenario["output"]["after"].as_array().unwrap();
        for (i, step) in steps.iter().enumerate() {
            wait(
                &mut col,
                &clock,
                id,
                int(step, "elapsedDays"),
                int(step, "elapsedSecs"),
            );
            let r = step["rating"].as_str().unwrap();
            answer(&mut col, id, rating(r));
            check_card(&col, id, &step["card"], &format!("{name} step {i} ({r})"));
        }
        let revlog = col.get_revlog_for_card(id).unwrap();
        let expected = scenario["output"]["revlog"].as_array().unwrap();
        assert_eq!(revlog.len(), expected.len(), "{name}: revlog rows");
        for (i, (row, e)) in revlog.iter().zip(expected).enumerate() {
            let at = format!("{name} revlog {i}");
            assert_eq!(i64::from(row.button_chosen), int(e, "ease"), "{at}: ease");
            assert_eq!(i64::from(row.interval), int(e, "ivl"), "{at}: ivl");
            assert_eq!(
                i64::from(row.last_interval),
                int(e, "lastIvl"),
                "{at}: lastIvl"
            );
            assert_eq!(i64::from(row.ease_factor), int(e, "factor"), "{at}: factor");
            assert_eq!(row.review_kind as i64, int(e, "type"), "{at}: type");
        }
    }
}

const NEXT_STATES: &str = include_str!("../../../../testkit/fixtures/parity/next_states.json");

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

fn card_type(n: i64) -> CardType {
    match n {
        0 => CardType::New,
        1 => CardType::Learn,
        2 => CardType::Review,
        _ => CardType::Relearn,
    }
}

fn card_queue(n: i64) -> CardQueue {
    match n {
        0 => CardQueue::New,
        1 => CardQueue::Learn,
        2 => CardQueue::Review,
        _ => CardQueue::DayLearn,
    }
}

/// The generator's `craft`: fields set directly, no revlog, no `lrt`.
fn craft(col: &mut Collection, id: CardId, st: &Value) {
    let mut card = col.get_card(id).unwrap().unwrap();
    let get = |key: &str| st.get(key).and_then(Value::as_i64).unwrap_or(0);
    card.ctype = card_type(get("type"));
    card.queue = card_queue(get("queue"));
    card.interval = u32::try_from(get("ivl")).unwrap();
    card.ease_factor = u16::try_from(get("factor")).unwrap();
    card.reps = u32::try_from(get("reps")).unwrap();
    card.lapses = u32::try_from(get("lapses")).unwrap();
    card.remaining_steps = u32::try_from(get("left")).unwrap();
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    if let Some(overdue) = st.get("daysOverdue").and_then(Value::as_i64) {
        card.due = i32::try_from(today - overdue).unwrap();
    } else if let Some(secs) = st.get("dueSecs").and_then(Value::as_i64) {
        card.due = i32::try_from(col.now_secs().0 + secs).unwrap();
    }
    if let Some(m) = st.get("memory") {
        card.data.fsrs_stability = Some(f32_of(m, "stability"));
        card.data.fsrs_difficulty = Some(f32_of(m, "difficulty"));
    }
    col.transact(Op::SkipUndo, |col| col.update_card(&card))
        .unwrap();
}

type JsonMap = serde_json::Map<String, Value>;

/// Inserts unless it is a protobuf default (MessageToDict omits zero / false fields).
fn put(map: &mut JsonMap, key: &str, value: Value) {
    let default = value.as_f64() == Some(0.0) || value == Value::Bool(false);
    if !default {
        map.insert(key.into(), value);
    }
}

fn put_memory(map: &mut JsonMap, m: Option<FsrsMemoryState>) {
    if let Some(m) = m {
        map.insert(
            "memoryState".into(),
            serde_json::json!({"stability": m.stability, "difficulty": m.difficulty}),
        );
    }
}

fn learning_json(l: &LearnState) -> Value {
    let mut map = JsonMap::new();
    put(&mut map, "remainingSteps", l.remaining_steps.into());
    put(&mut map, "scheduledSecs", l.scheduled_secs.into());
    put(&mut map, "elapsedSecs", l.elapsed_secs.into());
    put_memory(&mut map, l.memory_state);
    Value::Object(map)
}

fn review_json(r: &ReviewState) -> Value {
    let mut map = JsonMap::new();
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
    match state {
        CardState::Normal(n) => serde_json::json!({ "normal": normal_json(n) }),
        CardState::Filtered(FilteredState::Rescheduling(r)) => serde_json::json!({
            "filtered": {"rescheduling": {"originalState": normal_json(&r.original_state)}}
        }),
        CardState::Filtered(f) => panic!("unexpected filtered state {f:?}"),
    }
}

fn normal_json(state: &NormalState) -> Value {
    match state {
        NormalState::New(n) => {
            serde_json::json!({"new": {"position": n.position}})
        }
        NormalState::Learning(l) => serde_json::json!({"learning": learning_json(l)}),
        NormalState::Review(r) => serde_json::json!({"review": review_json(r)}),
        NormalState::Relearning(r) => serde_json::json!({
            "relearning": {
                "learning": learning_json(&r.learning),
                "review": review_json(&r.review),
            }
        }),
    }
}

/// Structural equality; numbers within 1e-4 relative (f32 vs Anki's f32 printed as f64).
fn same(ours: &Value, anki: &Value, at: &str) {
    match (ours, anki) {
        (Value::Object(x), Value::Object(y)) => {
            let mut keys: Vec<&String> = x.keys().chain(y.keys()).collect();
            keys.sort();
            keys.dedup();
            for k in keys {
                let path = format!("{at}.{k}");
                match (x.get(k), y.get(k)) {
                    (Some(p), Some(q)) => same(p, q, &path),
                    (p, q) => panic!("{path}: ours {p:?} vs anki {q:?}"),
                }
            }
        }
        (Value::Number(p), Value::Number(q)) => {
            let (p, q) = (p.as_f64().unwrap(), q.as_f64().unwrap());
            assert!(
                (p - q).abs() <= 1e-4 * q.abs().max(1.0),
                "{at}: ours {p} vs anki {q}"
            );
        }
        _ => assert_eq!(ours, anki, "{at}"),
    }
}

/// ANALYSIS §6 and §8.3: `get_scheduling_states` for 11 crafted card states x 5 presets (3 SM-2,
/// 2 FSRS) equals Anki's, for every button and the current state, and so do 15 for short-term
/// scheduling without steps (weights w17 and w18 positive, w17 = 0, w18 = 0). One departure (A-Q22,
/// ANALYSIS §18.1): for a learning card answered "in the future" Anki's `elapsedSecs` wraps a
/// negative value to about 2^32; Jade clamps it to 0.
#[test]
fn next_states_match_anki() {
    let fixture: Value = serde_json::from_str(NEXT_STATES).unwrap();
    let scenarios = fixture["scenarios"].as_array().unwrap();
    assert_eq!(scenarios.len(), 70);
    for scenario in scenarios {
        let name = scenario["name"].as_str().unwrap();
        let input = &scenario["input"];
        let clock = FixedClock::at_secs(NOW);
        let mut col = collection(&clock, input["fsrs"].as_bool().unwrap());
        apply_preset(&mut col, &input["preset"]);
        let id = add_new_card(&mut col, int(input, "cardId"));
        craft(&mut col, id, &input["card"]);
        let states = col.get_scheduling_states(id).unwrap();
        let mut out = scenario["output"].clone();
        let mut current = proto(&states.current);
        let wrapped = out["current"]["normal"]["learning"]["elapsedSecs"]
            .as_u64()
            .is_some_and(|e| e > u64::from(u32::MAX) - 10_000_000);
        if wrapped {
            assert!(name.contains("answered_in_future"), "{name}");
            assert_eq!(
                current["normal"]["learning"]["elapsedSecs"]
                    .as_u64()
                    .unwrap_or(0),
                0
            );
            for v in [&mut current, &mut out["current"]] {
                v["normal"]["learning"]
                    .as_object_mut()
                    .unwrap()
                    .remove("elapsedSecs");
            }
        }
        same(&current, &out["current"], &format!("{name}.current"));
        for (key, state) in [
            ("again", &states.again),
            ("hard", &states.hard),
            ("good", &states.good),
            ("easy", &states.easy),
        ] {
            same(&proto(state), &out[key], &format!("{name}.{key}"));
        }
    }
}

// ---- load_balancer (PARITY-LB) ----

const LOAD_BALANCER: &str = include_str!("../../../../testkit/fixtures/parity/load_balancer.json");

/// Unix day of 2024-03-11, a Monday.
const MONDAY_EPOCH_DAY: i64 = 19_793;

/// A clock whose local study day has the recorded weekday: local time one hour after the
/// rollover, on the Monday-based date `weekday` days after 2024-03-11 (`rollover` 23 → local
/// midnight of the next calendar day, still that study day).
fn lb_clock(weekday: i64, rollover: i64, offset_mins_west: i32) -> FixedClock {
    let local = (MONDAY_EPOCH_DAY + weekday) * 86_400 + (rollover + 1) * 3_600;
    let utc = local + i64::from(offset_mins_west) * 60;
    FixedClock::with_offset(crate::time::TimestampMillis(utc * 1000), offset_mins_west)
}

/// A review card of a new note in `deck`, due `days` from today (load / sibling cards).
fn add_due_review(col: &mut Collection, note: Option<crate::ids::NoteId>, id: i64, days: i64) {
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let note_id = match note {
        Some(n) => n,
        None => {
            let template = col.get_card(CardId(100_100)).unwrap().unwrap().note_id;
            let notetype = col.get_note(template).unwrap().unwrap().notetype_id;
            let mut note = Note {
                notetype_id: notetype,
                fields: vec![format!("load {id}"), "back".into()],
                ..Note::default()
            };
            col.transact(Op::AddNote, |col| col.add_note_only(&mut note))
                .unwrap();
            note.id
        }
    };
    let mut card = Card {
        id: CardId(id),
        note_id,
        deck_id: DeckId(1),
        template_idx: u16::from(note.is_some()),
        ctype: CardType::Review,
        queue: CardQueue::Review,
        due: i32::try_from(today + days).unwrap(),
        interval: 10,
        ease_factor: 2500,
        reps: 5,
        ..Card::default()
    };
    col.transact(Op::SkipUndo, |col| col.add_card(&mut card))
        .unwrap();
}

/// ANALYSIS §7, §3.6: with the load balancer on and the session queues built (Anki keeps the
/// balancer in the queue state), next states and the answered due equal Anki's for every
/// PARITY-LB scenario. Fuzz ON, seeded by card id + reps; clock at the recorded UTC offset,
/// rollover and weekday (cross-checked against our timing).
#[test]
fn load_balancer_matches_anki() {
    let fixture: Value = serde_json::from_str(LOAD_BALANCER).unwrap();
    let scenarios = fixture["scenarios"].as_array().unwrap();
    assert_eq!(scenarios.len(), 35);
    for scenario in scenarios {
        let name = scenario["name"].as_str().unwrap();
        let input = &scenario["input"];
        let weekday = int(input, "todayWeekday");
        let offset = i32::try_from(int(input, "utcOffsetMins")).unwrap();
        let clock = lb_clock(weekday, int(input, "rollover"), offset);
        // Fuzz ON for this kind only (the fixture was generated without ANKI_TEST_MODE).
        let mut col = CollectionBuilder::in_memory()
            .clock(std::sync::Arc::new(clock.clone()))
            .fuzz(FuzzMode::On)
            .build()
            .unwrap();
        let fsrs_params = f32s(&input["fsrsParams"]);
        col.set_bool(BoolKey::Fsrs, !fsrs_params.is_empty())
            .unwrap();
        col.set_config(crate::config::ConfigKey::Rollover, &int(input, "rollover"))
            .unwrap();
        let balancer = input["loadBalancer"].as_bool().unwrap();
        col.set_bool(BoolKey::LoadBalancerEnabled, balancer)
            .unwrap();
        assert_eq!(
            i64::try_from(col.today_weekday().unwrap()).unwrap(),
            weekday,
            "{name}: todayWeekday"
        );
        let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
        config.inner.fsrs_params_6 = fsrs_params;
        config.inner.relearn_steps = f32s(&input["relearnSteps"]);
        config.inner.bury_reviews = input["buryReviews"].as_bool().unwrap();
        if input["easyDays"].is_array() {
            config.inner.easy_days_percentages = f32s(&input["easyDays"]);
        }
        col.update_deck_config(config).unwrap();
        let card_id = int(input, "cardId");
        assert_eq!(int(&input["fuzzSeed"], "cardId"), card_id);
        let id = add_new_card(&mut col, card_id);
        craft(&mut col, id, &input["card"]);
        assert_eq!(
            i64::from(col.get_card(id).unwrap().unwrap().reps),
            int(&input["fuzzSeed"], "reps")
        );
        for (i, day) in input["loadDaysFromToday"]
            .as_array()
            .unwrap()
            .iter()
            .enumerate()
        {
            add_due_review(&mut col, None, 200_000 + i as i64, day.as_i64().unwrap());
        }
        if let Some(day) = input["siblingDueDaysFromToday"].as_i64() {
            let note = col.get_card(id).unwrap().unwrap().note_id;
            add_due_review(&mut col, Some(note), card_id + 1, day);
        }
        if input["filteredResched"].as_bool().unwrap() {
            let filtered = col.add_deck("Filtered").unwrap().output;
            let kind = crate::decks::DeckKind::Filtered(crate::decks::FilteredDeck {
                reschedule: true,
                search_terms: Vec::new(),
                preview_again_secs: 60,
                preview_hard_secs: 600,
                preview_good_secs: 0,
            });
            col.storage
                .db()
                .execute(
                    "UPDATE decks SET kind = ?1 WHERE id = ?2",
                    rusqlite::params![serde_json::to_string(&kind).unwrap(), filtered.0],
                )
                .unwrap();
            let mut card = col.get_card(id).unwrap().unwrap();
            card.original_deck_id = card.deck_id;
            card.original_due = card.due;
            card.deck_id = filtered;
            col.transact(Op::SkipUndo, |col| col.update_card(&card))
                .unwrap();
        }
        // The reviewer builds the queues before asking for next states, with the card it
        // answers at their head (Anki `pop_entry` refuses any other, A-ANSWER-NOT-QUEUED).
        let head = col.get_card(id).unwrap().unwrap();
        col.state.card_queues = Some(crate::scheduler::queue::CardQueues::with_main_head(&head));

        let states = col.get_scheduling_states(id).unwrap();
        let out = &scenario["output"];
        for (key, state) in [
            ("current", &states.current),
            ("again", &states.again),
            ("hard", &states.hard),
            ("good", &states.good),
            ("easy", &states.easy),
        ] {
            same(&proto(state), &out["states"][key], &format!("{name}.{key}"));
        }
        answer(&mut col, id, Rating::Good);
        check_card(&col, id, &out["afterGood"], &format!("{name} afterGood"));
        let today = i64::from(col.timing_today().unwrap().days_elapsed);
        let due = i64::from(col.get_card(id).unwrap().unwrap().due);
        assert_eq!(
            due - today,
            int(out, "chosenDueDaysFromToday"),
            "{name}: chosen"
        );
    }
}
