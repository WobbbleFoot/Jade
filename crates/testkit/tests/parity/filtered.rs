//! `filtered_custom_study` (P12.01 / P15.07): filtered deck build and empty, the save-with-empty-
//! search error, the defaults of a new filtered deck, Custom Study (limit bump and cram) and the
//! error kinds of refused requests (PARITY-ERROR-KINDS-a).

use jade_core::collection::Collection;
use jade_core::decks::{FilteredDeck, FilteredSearchOrder, FilteredSearchTerm};
use jade_core::ids::{CardId, DeckId};
use jade_core::scheduler::filtered::{
    CramKind, CustomStudyCram, CustomStudyRequest, FilteredDeckForUpdate,
};
use jade_core::time::FixedClock;
use serde_json::{Value, json};

use crate::queues::{add_note, deck_id, deck_preset, notetype, tree_json};
use crate::support::{
    Report, card_state, collection, craft, diff, error_parity, int, load, scenarios,
};

fn order(n: i64) -> FilteredSearchOrder {
    match n {
        0 => FilteredSearchOrder::OldestReviewedFirst,
        1 => FilteredSearchOrder::Random,
        2 => FilteredSearchOrder::IntervalsAscending,
        3 => FilteredSearchOrder::IntervalsDescending,
        4 => FilteredSearchOrder::Lapses,
        5 => FilteredSearchOrder::Added,
        6 => FilteredSearchOrder::Due,
        7 => FilteredSearchOrder::ReverseAdded,
        other => panic!("order {other}"),
    }
}

fn order_name(o: FilteredSearchOrder) -> &'static str {
    match o {
        FilteredSearchOrder::Random => "RANDOM",
        FilteredSearchOrder::Due => "DUE",
        FilteredSearchOrder::Added => "ADDED",
        other => panic!("{other:?}"),
    }
}

fn all_cards(col: &mut Collection) -> Value {
    let ids = col
        .search_cards("", jade_core::search::SearchOrder::None)
        .unwrap();
    let mut ids: Vec<i64> = ids.iter().map(|c| c.0).collect();
    ids.sort_unstable();
    Value::Array(ids.iter().map(|id| card_state(col, CardId(*id))).collect())
}

/// Six Basic-like notes in "Src" (positions 1..6), the fixture's crafted cards.
fn setup_src(col: &mut Collection, input: &Value) -> DeckId {
    let src = deck_id(col, "Src");
    let nt = notetype(col, 1);
    for n in 0..6 {
        add_note(col, &nt, 1001 + n, src, i32::try_from(n + 1).unwrap());
    }
    for (id, st) in input["crafted"].as_object().unwrap() {
        craft(col, CardId(id.parse().unwrap()), st);
    }
    src
}

fn config(input: &Value) -> FilteredDeck {
    FilteredDeck {
        reschedule: input["resched"].as_bool().unwrap(),
        search_terms: input["terms"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| FilteredSearchTerm {
                search: t[0].as_str().unwrap().to_owned(),
                limit: u32::try_from(t[1].as_i64().unwrap()).unwrap(),
                order: order(t[2].as_i64().unwrap()),
            })
            .collect(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    }
}

pub fn filtered_custom_study() {
    let fixture = load("filtered_custom_study");
    let mut report = Report::default();
    let all = scenarios(&fixture);
    let mut i = 0;
    while i < all.len() {
        let s = &all[i];
        let name = s["name"].as_str().unwrap();
        i += 1;
        let clock = FixedClock::at_secs(crate::support::NOW);
        if let Some(kind) = name.strip_prefix("build/") {
            let input = &s["input"];
            let mut col = collection(&clock, false);
            setup_src(&mut col, input);
            // Anki: `decks.new_filtered`, `decks.save` with the terms, then
            // `rebuild_filtered_deck` (no empty-result error on this path).
            let did = col
                .add_or_update_filtered_deck(FilteredDeckForUpdate {
                    id: DeckId(0),
                    name: "Cram".into(),
                    config: FilteredDeck {
                        search_terms: vec![FilteredSearchTerm {
                            search: "deck:Src".into(),
                            limit: 1,
                            order: FilteredSearchOrder::Added,
                        }],
                        ..config(input)
                    },
                })
                .unwrap()
                .output;
            col.empty_filtered_deck(did).unwrap();
            let mut deck = col.get_deck(did).unwrap().unwrap();
            deck.kind = jade_core::decks::DeckKind::Filtered(config(input));
            col.update_deck(deck).unwrap();
            // Re-craft: the helper build above moved a card and emptying restored it.
            let mut ours = serde_json::Map::new();
            ours.insert(
                "rebuildCount".into(),
                col.rebuild_filtered_deck(did).unwrap().output.into(),
            );
            ours.insert("cards".into(), all_cards(&mut col));
            let anki = s["output"].clone();
            report.scenario(name, diff(&Value::Object(ours), &anki, 0.0));
            // The paired "empty/<kind>" scenario follows when the build succeeded.
            if let Some(next) = all.get(i)
                && next["name"] == format!("empty/{kind}")
            {
                i += 1;
                let did = col.get_deck_by_name("Cram").unwrap().unwrap().id;
                col.empty_filtered_deck(did).unwrap();
                report.scenario(
                    next["name"].as_str().unwrap(),
                    diff(&all_cards(&mut col), &next["output"], 0.0),
                );
            }
        } else if name == "save_empty_via_options" {
            let mut col = collection(&clock, false);
            let mut d = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
            d.config.search_terms[0].search = "tag:nomatch".into();
            // Anki: FilteredDeckError SearchReturnedNoCards; Jade marks the search field.
            let err = col.add_or_update_filtered_deck(d).err();
            report.scenario(
                name,
                error_parity(err.as_ref(), &s["output"], &[("field", "search")]),
            );
        } else if name == "new_filtered_defaults" {
            let mut col = collection(&clock, false);
            let d = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
            let terms: Vec<Value> = d
                .config
                .search_terms
                .iter()
                .map(
                    |t| json!({"search": t.search, "limit": t.limit, "order": order_name(t.order)}),
                )
                .collect();
            let ours = json!({
                "name": d.name,
                "config": {
                    "previewAgainSecs": d.config.preview_again_secs,
                    "previewHardSecs": d.config.preview_hard_secs,
                    "reschedule": d.config.reschedule,
                    "searchTerms": terms,
                },
            });
            let mut anki = s["output"].clone();
            // The default name carries the local time ("Filtered Deck 19:17"): shape only.
            let shaped = |v: &Value| {
                let n = v["name"].as_str().unwrap_or("");
                n.starts_with("Filtered Deck ")
            };
            assert!(shaped(&ours) && shaped(&anki));
            anki["name"] = ours["name"].clone();
            report.scenario(name, diff(&ours, &anki, 0.0));
            let _ = &mut col;
        } else if name == "custom_study/kinds" {
            report.scenario(name, custom_study_kinds(&clock, s));
        } else if name == "custom_study/existing_normal_deck" {
            // Anki: CustomStudyError ExistingDeck (a normal deck holds the session's name).
            let mut col = collection(&clock, false);
            let d = deck_id(&mut col, "D");
            deck_id(&mut col, "Custom Study Session");
            let nt = notetype(&mut col, 1);
            for n in 0..3 {
                add_note(&mut col, &nt, 1001 + n, d, i32::try_from(n + 1).unwrap());
            }
            let err = col
                .custom_study(
                    d,
                    CustomStudyRequest::Cram(CustomStudyCram {
                        kind: CramKind::New,
                        card_limit: u32::try_from(int(&s["input"]["cram"], "limit")).unwrap(),
                        tags_to_include: vec![],
                        tags_to_exclude: vec![],
                    }),
                )
                .err();
            report.scenario(name, error_parity(err.as_ref(), &s["output"], &[]));
        } else if name == "rebuild_normal_deck" {
            // Anki: FilteredDeckError FilteredDeckRequired.
            let mut col = collection(&clock, false);
            let d = deck_id(&mut col, "D");
            let err = col.rebuild_filtered_deck(d).err();
            report.scenario(name, error_parity(err.as_ref(), &s["output"], &[]));
        } else if name == "custom_study/extend_nested" {
            report.scenario(name, diff(&extend_nested(&clock, s), &s["output"], 0.0));
        } else if name.starts_with("custom_study/") {
            // Both custom-study scenarios share one collection (the cram follows the bump).
            let mut col = collection(&clock, false);
            let p = deck_id(&mut col, "CS");
            let child = deck_id(&mut col, "CS::Child");
            let nt = notetype(&mut col, 1);
            for n in 0..30 {
                let d = if n % 2 == 1 { child } else { p };
                add_note(&mut col, &nt, 1001 + n, d, i32::try_from(n + 1).unwrap());
            }
            deck_preset(&mut col, p, "cs", &json!({"new__perDay": 5}));
            deck_preset(&mut col, child, "cs-child", &json!({"new__perDay": 5}));
            let tree = |col: &mut Collection| {
                let t = col.deck_tree_with_counts().unwrap();
                let cs = t.children.iter().find(|c| c.name == "CS").unwrap();
                tree_json(cs)
            };
            let before = tree(&mut col);
            let defaults = col.custom_study_defaults(p).unwrap();
            col.set_current_deck(p).unwrap();
            col.custom_study(p, CustomStudyRequest::NewLimitDelta(7))
                .unwrap();
            let after = tree(&mut col);
            let anki = &s["output"];
            let ours = json!({
                "before": before,
                "after": after,
                "defaults": {"availableNew": defaults.available_new},
            });
            let mut expected = anki.clone();
            // Intentional departure (ANKI_ANALYSIS "Parity departures"): Anki reports the deck's
            // own cards (`availableNew`) and its subdecks' (`availableNewInChildren`) apart;
            // Jade's `available_new` is the whole tree, the number a custom study reaches.
            expected["defaults"] = json!({"availableNew":
                int(&anki["defaults"], "availableNew") + int(&anki["defaults"], "availableNewInChildren")});
            report.scenario(name, diff(&ours, &expected, 0.0));

            let cram = &all[i];
            i += 1;
            assert_eq!(cram["name"], "custom_study/cram_new");
            col.custom_study(
                p,
                CustomStudyRequest::Cram(CustomStudyCram {
                    kind: CramKind::New,
                    card_limit: u32::try_from(int(&cram["input"], "cardLimit")).unwrap(),
                    tags_to_include: vec![],
                    tags_to_exclude: vec![],
                }),
            )
            .unwrap();
            let cs = col
                .get_deck_by_name("Custom Study Session")
                .unwrap()
                .unwrap();
            let filtered = match &cs.kind {
                jade_core::decks::DeckKind::Filtered(f) => f.clone(),
                other => panic!("{other:?}"),
            };
            let mut cards: Vec<i64> = col
                .search_cards(
                    "deck:\"Custom Study Session\"",
                    jade_core::search::SearchOrder::None,
                )
                .unwrap()
                .iter()
                .map(|c| c.0)
                .collect();
            cards.sort_unstable();
            let ours = json!({
                "deck": cs.name,
                "terms": filtered.search_terms.iter()
                    .map(|t| json!([t.search, t.limit, order_n(t.order)]))
                    .collect::<Vec<_>>(),
                "resched": filtered.reschedule,
                "cards": cards,
            });
            report.scenario("custom_study/cram_new", diff(&ours, &cram["output"], 0.0));
        } else {
            panic!("unhandled scenario {name}");
        }
    }
    report.finish("filtered_custom_study");
}

fn order_n(o: FilteredSearchOrder) -> i64 {
    match o {
        FilteredSearchOrder::OldestReviewedFirst => 0,
        FilteredSearchOrder::Random => 1,
        FilteredSearchOrder::IntervalsAscending => 2,
        FilteredSearchOrder::IntervalsDescending => 3,
        FilteredSearchOrder::Lapses => 4,
        FilteredSearchOrder::Added => 5,
        FilteredSearchOrder::Due => 6,
        FilteredSearchOrder::ReverseAdded => 7,
        other => panic!("{other:?}"),
    }
}

/// Notes 1..6 alternate `D` / `D::Sub` with tags a / a b / a b c repeating; the three `D` cards
/// are reviews with one ease-1 revlog row; then every request in order on one collection. Returns
/// the differences from Anki (errors compared by kind, `error_parity`).
fn custom_study_kinds(clock: &FixedClock, s: &Value) -> Vec<String> {
    use jade_core::cards::{Card, CardQueue, CardType};
    use jade_core::ids::{NoteId, RevlogId};
    use jade_core::notes::Note;
    use jade_core::revlog::{RevlogEntry, RevlogReviewKind};

    let mut col = collection(clock, false);
    let d = deck_id(&mut col, "D");
    let sub = deck_id(&mut col, "D::Sub");
    let nt = notetype(&mut col, 1);
    let now_ms = col.now_millis().0;
    for i in 0..6i64 {
        let nid = 1001 + i;
        let did = if i % 2 == 1 { sub } else { d };
        let mut note = Note {
            id: NoteId(nid),
            notetype_id: nt.id,
            fields: vec!["x".into()],
            tags: ["a", "b", "c"][..usize::try_from(i % 3).unwrap() + 1]
                .iter()
                .map(|t| (*t).to_owned())
                .collect(),
            ..Note::default()
        };
        col.transact(jade_core::ops::Op::AddNote, |col| {
            col.add_note_only(&mut note)?;
            col.add_card(&mut Card {
                id: CardId(nid * 100),
                note_id: note.id,
                deck_id: did,
                due: i32::try_from(i + 1).unwrap(),
                ctype: CardType::New,
                queue: CardQueue::New,
                ..Card::default()
            })
        })
        .unwrap();
    }
    for (n, nid) in [1001i64, 1003, 1005].into_iter().enumerate() {
        let cid = CardId(nid * 100);
        craft(
            &mut col,
            cid,
            &json!({"type": 2, "queue": 2, "ivl": 5, "factor": 2500, "reps": 1, "daysOverdue": -2}),
        );
        col.transact(jade_core::ops::Op::SkipUndo, |col| {
            col.add_revlog_entry(&mut RevlogEntry {
                id: RevlogId(now_ms - 1000 - i64::try_from(n).unwrap()),
                card_id: cid,
                usn: jade_core::ids::Usn(-1),
                button_chosen: 1,
                interval: 5,
                last_interval: 1,
                ease_factor: 2500,
                taken_millis: 1000,
                review_kind: RevlogReviewKind::Review,
            })
            .map(|_| ())
        })
        .unwrap();
    }
    let strs = |v: &Value| -> Vec<String> {
        v.as_array()
            .map(|a| a.iter().map(|t| t.as_str().unwrap().to_owned()).collect())
            .unwrap_or_default()
    };
    let mut results = Vec::new();
    let mut diffs = Vec::new();
    for request in s["input"]["requests"].as_array().unwrap() {
        let name = request["name"].as_str().unwrap();
        let req = if let Some(n) = request.get("forgotDays") {
            CustomStudyRequest::ForgotDays(u32::try_from(n.as_i64().unwrap()).unwrap())
        } else if let Some(n) = request.get("reviewAheadDays") {
            CustomStudyRequest::ReviewAheadDays(u32::try_from(n.as_i64().unwrap()).unwrap())
        } else if let Some(n) = request.get("previewDays") {
            CustomStudyRequest::PreviewDays(u32::try_from(n.as_i64().unwrap()).unwrap())
        } else {
            let c = &request["cram"];
            CustomStudyRequest::Cram(CustomStudyCram {
                kind: match c["kind"].as_str().unwrap() {
                    "new" => CramKind::New,
                    "due" => CramKind::Due,
                    "review" => CramKind::Review,
                    _ => CramKind::All,
                },
                card_limit: u32::try_from(c["limit"].as_i64().unwrap()).unwrap(),
                tags_to_include: strs(&c["include"]),
                tags_to_exclude: strs(&c["exclude"]),
            })
        };
        let anki = &s["output"][results.len()];
        assert_eq!(anki["name"], name);
        // Anki: CustomStudyError NoMatchingCards on the requests that match nothing.
        let err = col.custom_study(d, req).err();
        if err.is_some() || anki.get("error").is_some() {
            diffs.extend(
                error_parity(err.as_ref(), anki, &[])
                    .into_iter()
                    .map(|d| format!("{name}: {d}")),
            );
            results.push(anki.clone());
            continue;
        }
        let cs = col
            .get_deck_by_name("Custom Study Session")
            .unwrap()
            .unwrap();
        let jade_core::decks::DeckKind::Filtered(f) = &cs.kind else {
            panic!("not filtered")
        };
        results.push(json!({
            "name": name,
            "resched": f.reschedule,
            "terms": f.search_terms.iter()
                .map(|t| json!([t.search, t.limit, order_n(t.order)]))
                .collect::<Vec<_>>(),
        }));
    }
    diffs.extend(diff(&Value::Array(results), &s["output"], 0.0));
    diffs
}

/// A (new limit 3) / A::B (4) / A::B::C (5), 12 cards each; bump A::B by +2 then -3: only A::B
/// changes.
fn extend_nested(clock: &FixedClock, s: &Value) -> Value {
    let mut col = collection(clock, false);
    let nt = notetype(&mut col, 1);
    let mut nid = 1001;
    for (deck, limit) in [("A", 3), ("A::B", 4), ("A::B::C", 5)] {
        let did = deck_id(&mut col, deck);
        for i in 0..12 {
            add_note(&mut col, &nt, nid, did, i + 1);
            nid += 1;
        }
        deck_preset(
            &mut col,
            did,
            &format!("p-{deck}"),
            &json!({"new__perDay": limit}),
        );
    }
    let mid = col.get_deck_by_name("A::B").unwrap().unwrap().id;
    let tree = |col: &mut Collection| {
        let t = col.deck_tree_with_counts().unwrap();
        tree_json(t.children.iter().find(|c| c.name == "A").unwrap())
    };
    let before = tree(&mut col);
    let deltas = s["input"]["deltas"].as_array().unwrap();
    let mut after = Vec::new();
    for delta in deltas {
        col.custom_study(
            mid,
            CustomStudyRequest::NewLimitDelta(i32::try_from(delta.as_i64().unwrap()).unwrap()),
        )
        .unwrap();
        after.push(tree(&mut col));
    }
    json!({"before": before, "after+2": after[0], "after-3": after[1]})
}
