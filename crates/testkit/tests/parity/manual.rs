//! `manual_ops`: set due date, forget, suspend/bury/unbury, reposition (P03.08).

use athena_core::collection::Collection;
use athena_core::config::ConfigKey;
use athena_core::ids::CardId;
use athena_core::scheduler::manual::{BuryOrSuspendMode, ForgetOptions, RepositionOptions};
use athena_core::time::FixedClock;
use serde_json::{Value, json};

use crate::support::{
    Report, add_new_card, basic_notetype, card_state, collection, craft, diff, load, scenarios,
};

/// The generator's setup: `count` Basic notes `1001..`, card ids `nid*100`, new positions
/// `1..=count`, `nextPos = count + 1`.
fn setup(count: i64) -> Collection {
    let clock = FixedClock::at_secs(crate::support::NOW);
    let mut col = collection(&clock, false);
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

pub fn manual_ops() {
    let fixture = load("manual_ops");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let name = scenario["name"].as_str().unwrap();
        let input = &scenario["input"];
        let (op, start) = name.split_once('/').unwrap();
        let (ours, anki) = if op == "reposition" {
            let mut col = setup(5);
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
            (Value::Array(dues), scenario["output"].clone())
        } else {
            let mut col = setup(3);
            let id = CardId(input["cardId"].as_i64().unwrap());
            if start == "review" {
                craft(&mut col, id, &input["card"]);
            }
            run_op(&mut col, op, &[id]);
            (card_state(&col, id), scenario["output"].clone())
        };
        report.scenario(name, diff(&ours, &anki, 0.0));
    }
    report.finish("manual_ops");
}
