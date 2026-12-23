//! `manual_ops`: set due date, forget, suspend/bury/unbury, reposition (P03.08).

use jade_core::collection::Collection;
use jade_core::config::ConfigKey;
use jade_core::ids::CardId;
use jade_core::scheduler::manual::{BuryOrSuspendMode, ForgetOptions, RepositionOptions};
use jade_core::scheduler::states::Rating;
use jade_core::time::FixedClock;
use serde_json::{Value, json};

use crate::scheduler::answer;
use crate::support::{
    Report, add_new_card, basic_notetype, card_state, collection, craft, diff, int, load, scenarios,
};

/// The generator's setup: `count` Basic notes `1001..`, card ids `nid*100`, new positions
/// `1..=count`, `nextPos = count + 1`.
fn setup(count: i64, fsrs: bool) -> Collection {
    let clock = FixedClock::at_secs(crate::support::NOW);
    let mut col = collection(&clock, fsrs);
    let nt = basic_notetype(&mut col);
    for n in 0..count {
        add_new_card(&mut col, &nt, 1001 + n, i32::try_from(n + 1).unwrap());
    }
    col.set_config(ConfigKey::NextNewCardPosition, &(count + 1))
        .unwrap();
    col
}

fn run_op(col: &mut Collection, name: &str, ids: &[CardId]) {
    match name {
        "set_due_date_0" => drop(col.set_due_date(ids, "0").unwrap()),
        "set_due_date_5" => drop(col.set_due_date(ids, "5").unwrap()),
        "set_due_date_5_bang" => drop(col.set_due_date(ids, "5!").unwrap()),
        "forget" => drop(
            col.forget_cards(
                ids,
                ForgetOptions {
                    restore_position: false,
                    reset_counts: false,
                },
            )
            .unwrap(),
        ),
        "forget_restore_reset" => drop(
            col.forget_cards(
                ids,
                ForgetOptions {
                    restore_position: true,
                    reset_counts: true,
                },
            )
            .unwrap(),
        ),
        "suspend" => drop(
            col.bury_or_suspend_cards(ids, BuryOrSuspendMode::Suspend)
                .unwrap(),
        ),
        // Anki's `sched.bury_cards(ids)` is a manual (user) bury.
        "bury" => drop(
            col.bury_or_suspend_cards(ids, BuryOrSuspendMode::BuryUser)
                .unwrap(),
        ),
        "bury_then_unbury" | "suspend_then_unsuspend" => {
            let mode = if name.starts_with("bury") {
                BuryOrSuspendMode::BuryUser
            } else {
                BuryOrSuspendMode::Suspend
            };
            col.bury_or_suspend_cards(ids, mode).unwrap();
            // Anki's `unbury_cards` / `unsuspend_cards`: both restore the queue from the type.
            col.unsuspend_cards(ids).unwrap();
        }
        other => panic!("unknown manual op {other}"),
    }
}

/// The set-due-date scenarios with FSRS on, or off with a stored state: each `days` in turn,
/// then, when the card is due today, a Good answer; the card after each and its revlog.
fn set_due_dates(col: &mut Collection, input: &Value) -> Value {
    let id = CardId(int(input, "cardId"));
    if input["card"].is_object() {
        craft(col, id, &input["card"]);
    }
    let days: Vec<&str> = input["days"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d.as_str().unwrap())
        .collect();
    for d in &days {
        col.set_due_date(&[id], d).unwrap();
    }
    let mut out = json!({ "card": card_state(col, id) });
    if days.last() == Some(&"0") {
        answer(col, id, Rating::Good);
        out["afterGood"] = card_state(col, id);
    }
    out["revlog"] = col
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
    out
}

pub fn manual_ops() {
    let fixture = load("manual_ops");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let name = scenario["name"].as_str().unwrap();
        let input = &scenario["input"];
        let (op, start) = name.split_once('/').unwrap();
        let (ours, anki, rel) = if op == "reposition" {
            let mut col = setup(5, false);
            let ids: Vec<CardId> = input["cards"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| CardId(v.as_i64().unwrap()))
                .collect();
            col.reposition_new_cards(
                &ids,
                RepositionOptions {
                    start: 2,
                    step: 1,
                    randomize: false,
                    shift_existing: start == "shift=True",
                },
            )
            .unwrap();
            let dues: Vec<Value> = (0..5)
                .map(|n| {
                    let id = CardId((1001 + n) * 100);
                    let card = col.get_card(id).unwrap().unwrap();
                    json!({"id": id.0, "due": card.due})
                })
                .collect();
            (Value::Array(dues), scenario["output"].clone(), 0.0)
        } else if let Some(fsrs) = input.get("fsrs") {
            let mut col = setup(1, fsrs.as_bool().unwrap());
            // Memory states are f32 here and rounded f64 in the fixture; integers stay exact.
            (
                set_due_dates(&mut col, input),
                scenario["output"].clone(),
                1e-4,
            )
        } else {
            let mut col = setup(3, false);
            let id = CardId(input["cardId"].as_i64().unwrap());
            if start == "review" {
                craft(&mut col, id, &input["card"]);
            }
            run_op(&mut col, op, &[id]);
            (card_state(&col, id), scenario["output"].clone(), 0.0)
        };
        report.scenario(name, diff(&ours, &anki, rel));
    }
    report.finish("manual_ops");
}
