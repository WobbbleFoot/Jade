//! `renders`, `cardgen` and `search` (P15.07): note types, card generation, rendering and search
//! replayed from the generator's inputs. Note ids are the generator's (`1001..`, passed
//! explicitly); card ids are assigned by core and mapped back to `nid*100 + ord` for comparison.

use std::collections::BTreeMap;

use jade_core::cards::Flag;
use jade_core::collection::Collection;
use jade_core::config::ConfigKey;
use jade_core::ids::{CardId, DeckId, NoteId};
use jade_core::notes::Note;
use jade_core::notetype::{NoteField, Notetype};
use jade_core::scheduler::manual::BuryOrSuspendMode;
use jade_core::search::SearchOrder;
use jade_core::template::RenderOptions;
use jade_core::time::FixedClock;
use serde_json::{Value, json};

use crate::support::{Noted, Report, collection, craft, diff, error_parity, load, scenarios};

fn deck(col: &mut Collection, name: &str) -> DeckId {
    match col.get_deck_by_name(name).unwrap() {
        Some(d) => d.id,
        None => col.add_deck(name).unwrap().output,
    }
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|s| s.as_str().unwrap().to_owned())
        .collect()
}

/// Adds the generator's note number `n` (1-based => id `1000 + n`, guid `guid000n`).
fn add(
    col: &mut Collection,
    n: i64,
    notetype: &str,
    fields: Vec<String>,
    deck_name: &str,
    tags: Vec<String>,
) {
    let nt = col.get_notetype_by_name(notetype).unwrap().unwrap();
    let did = deck(col, deck_name);
    let mut note = Note {
        id: NoteId(1000 + n),
        guid: format!("guid{n:04}"),
        notetype_id: nt.id,
        fields,
        tags,
        ..Note::default()
    };
    col.add_note(&mut note, did).unwrap();
}

/// Our card id -> the fixture's `nid*100 + ord`.
fn card_map(col: &mut Collection) -> BTreeMap<i64, i64> {
    let mut map = BTreeMap::new();
    for cid in col.search_cards("", SearchOrder::None).unwrap() {
        let card = col.get_card(cid).unwrap().unwrap();
        map.insert(cid.0, card.note_id.0 * 100 + i64::from(card.template_idx));
    }
    map
}

fn fixture_cid(col: &Collection, nid: i64, ord: i64) -> CardId {
    col.card_ids_of_note(NoteId(nid))
        .unwrap()
        .into_iter()
        .find(|c| i64::from(col.get_card(*c).unwrap().unwrap().template_idx) == ord)
        .unwrap()
}

pub fn renders() {
    let fixture = load("renders");
    let clock = FixedClock::at_secs(crate::support::NOW);
    let mut col = collection(&clock, false);
    // The generator's "Filters" note type: Basic + Hint/Reading/Extra, custom templates.
    let mut custom: Notetype = col.get_notetype_by_name("Basic").unwrap().unwrap();
    custom.id = Default::default();
    custom.name = "Filters".into();
    for f in ["Hint", "Reading", "Extra"] {
        custom.fields.push(NoteField {
            name: f.into(),
            ..NoteField::default()
        });
    }
    let t = &mut custom.templates[0].config;
    t.q_format = "{{Front}}{{#Extra}}<i>{{Extra}}</i>{{/Extra}}{{^Extra}}no-extra{{/Extra}}\
        <br>{{hint:Hint}}<br>{{furigana:Reading}}|{{kana:Reading}}|{{kanji:Reading}}\
        <br>{{text:Back}}<br>{{type:Back}}"
        .into();
    t.a_format =
        "{{FrontSide}}<hr id=answer>{{Back}}<br>{{Tags}}|{{Deck}}|{{Subdeck}}|{{Card}}|{{Type}}"
            .into();
    col.add_notetype(custom).unwrap();

    // Scenario names are "<notetype>/<n>/ord<k>"; each note is added once, in n order.
    let mut report = Report::default();
    let mut added = std::collections::BTreeSet::new();
    for s in scenarios(&fixture) {
        let name = s["name"].as_str().unwrap();
        let input = &s["input"];
        let n: i64 = name.split('/').nth(1).unwrap().parse().unwrap();
        let nt_name = input["notetype"].as_str().unwrap();
        if added.insert(n) {
            let nt = col.get_notetype_by_name(nt_name).unwrap().unwrap();
            let fields_obj = input["fields"].as_object().unwrap();
            let fields = nt
                .fields
                .iter()
                .map(|f| fields_obj[&f.name].as_str().unwrap().to_owned())
                .collect();
            add(
                &mut col,
                n,
                nt_name,
                fields,
                input["deck"].as_str().unwrap(),
                strings(&input["tags"]),
            );
        }
        let ord = input["ord"].as_i64().unwrap();
        let cid = fixture_cid(&col, 1000 + n, ord);
        let r = col.render_card(cid, RenderOptions::default()).unwrap();
        // Intentional departures (docs/ANKI_ANALYSIS.md, "Parity departures"): Jade's stock CSS
        // is its own design, so only the `.card` rule's presence is checked; and core turns
        // `[[type:..]]` into the type-in widgets that Anki's frontend inserts later.
        assert!(r.css.starts_with(".card {"), "{name}: css");
        let ours = json!({
            "question": normalise_render(&r.question_html),
            "answer": normalise_render(&r.answer_html),
        });
        let mut anki = s["output"].clone();
        anki.as_object_mut().unwrap().remove("css");
        anki["question"] = normalise_render(anki["question"].as_str().unwrap()).into();
        anki["answer"] = normalise_render(anki["answer"].as_str().unwrap()).into();
        report.scenario(name, diff(&ours, &anki, 0.0));
    }
    report.finish("renders");
}

/// Hides what is random or frontend-owned in Anki's output: the `{{hint:}}` element id and the
/// type-in placeholder (Anki leaves `[[type:Back]]`, core writes the input / expected-answer box).
fn normalise_render(html: &str) -> String {
    // Replaces every `start .. end` span (end inclusive) with `with`.
    fn span(text: &str, start: &str, end: &str, with: &str) -> String {
        let mut out = String::new();
        let mut rest = text;
        while let Some(i) = rest.find(start) {
            out.push_str(&rest[..i]);
            match rest[i..].find(end) {
                Some(j) => {
                    out.push_str(with);
                    rest = &rest[i + j + end.len()..];
                }
                None => {
                    out.push_str(&rest[i..]);
                    rest = "";
                }
            }
        }
        out.push_str(rest);
        out
    }
    // `hint` + 16 hex digits -> `hintID`.
    let mut out = String::new();
    let mut rest = html;
    while let Some(i) = rest.find("hint") {
        out.push_str(&rest[..i]);
        let tail = &rest[i + 4..];
        let hex = tail
            .chars()
            .take(16)
            .take_while(char::is_ascii_hexdigit)
            .count();
        out.push_str(if hex == 16 { "hintID" } else { "hint" });
        rest = if hex == 16 { &tail[16..] } else { tail };
    }
    out.push_str(rest);
    let out = span(
        &out,
        "<center><input type=\"text\" id=\"typeans\"",
        "></center>",
        "[[type:Back]]",
    );
    span(&out, "<code id=\"typeans\"", "</code>", "[[type:Back]]")
}

pub fn cardgen() {
    let fixture = load("cardgen");
    let clock = FixedClock::at_secs(crate::support::NOW);
    let mut col = collection(&clock, false);
    let before: Option<u32> = col.get_config(ConfigKey::NextNewCardPosition).unwrap();
    let mut report = Report::default();
    let mut notes = 0;
    for s in scenarios(&fixture) {
        let name = s["name"].as_str().unwrap();
        let input = &s["input"];
        let ours = if let Some(rest) = name.strip_prefix("add/") {
            let n: i64 = rest.split('/').next().unwrap().parse().unwrap();
            add(
                &mut col,
                n,
                input["notetype"].as_str().unwrap(),
                strings(&input["fields"]),
                "Default",
                vec![],
            );
            notes += 1;
            cards_of(&col, 1000 + n, false)
        } else if name == "edit/fill_add_reverse" {
            let mut note = col.get_note(NoteId(1004)).unwrap().unwrap();
            let nt = col
                .get_notetype_by_name("Basic (optional reversed card)")
                .unwrap()
                .unwrap();
            let idx = nt
                .fields
                .iter()
                .position(|f| f.name == "Add Reverse")
                .unwrap();
            note.fields[idx] = "y".into();
            col.update_note(&mut note).unwrap();
            cards_of(&col, 1004, true)
        } else {
            assert_eq!(name, "nextPos");
            let after: Option<u32> = col.get_config(ConfigKey::NextNewCardPosition).unwrap();
            assert_eq!(notes, input["notesAdded"].as_i64().unwrap());
            json!({"before": before, "after": after})
        };
        report.scenario(name, diff(&ours, &s["output"], 0.0));
    }
    report.finish("cardgen");
}

fn cards_of(col: &Collection, nid: i64, with_type: bool) -> Value {
    let mut cards: Vec<_> = col
        .card_ids_of_note(NoteId(nid))
        .unwrap()
        .into_iter()
        .map(|c| col.get_card(c).unwrap().unwrap())
        .collect();
    cards.sort_by_key(|c| c.template_idx);
    let list: Vec<Value> = cards
        .iter()
        .map(|c| {
            let mut o = json!({"ord": c.template_idx, "due": c.due});
            if with_type {
                o["type"] = (c.ctype as i64).into();
            }
            o
        })
        .collect();
    json!({ "cards": list })
}

/// Searches where Jade still differs from Anki (PARITY-ERROR-KINDS-a findings; the master
/// records each PEK-n in OPEN_QUESTIONS). A fixed one turns this replay red until removed.
const SEARCH_KNOWN: &[Noted] = &[
    // PEK-1: an invalid regex is InvalidInput in Anki (backend/error.rs:34, from the SQL
    // regexp function, error/db.rs:53-56); Jade raises SearchError invalidRegex (sqlwriter.rs).
    Noted {
        case: "error/re:a[",
        finding: "PEK-1",
        diffs: &[REGEX_KIND],
    },
    Noted {
        case: "error/front:re:[",
        finding: "PEK-1",
        diffs: &[REGEX_KIND],
    },
    Noted {
        case: "error/back:re:a[",
        finding: "PEK-1",
        diffs: &[REGEX_KIND],
    },
    Noted {
        case: "error/*:re:a[",
        finding: "PEK-1",
        diffs: &[REGEX_KIND],
    },
    Noted {
        case: "error/\"re:a(b\"",
        finding: "PEK-1",
        diffs: &[REGEX_KIND],
    },
    // PEK-2: a non-numeric `dupe:` note type id is InvalidWholeNumber in Anki (parse_i64,
    // search/parser.rs:680-682); Jade says invalidDupe (parser.rs parse_dupe).
    Noted {
        case: "error/dupe:abc,x",
        finding: "PEK-2",
        diffs: &[DUPE_REASON],
    },
    Noted {
        case: "error/dupe:abc",
        finding: "PEK-2",
        diffs: &[DUPE_REASON],
    },
];
const REGEX_KIND: &str = "$.error.kind: ours SearchError, anki InvalidInput (Jade InvalidInput)";
const DUPE_REASON: &str =
    "$.error.details.reason: ours \"invalidDupe\", anki \"invalidWholeNumber\"";

pub fn search() {
    let fixture = load("search");
    let all = scenarios(&fixture);
    let corpus = &all[0]["input"];
    let clock = FixedClock::at_secs(crate::support::NOW);
    let mut col = collection(&clock, false);
    // Notes and cards carry the generator's ids (`nid*100 + ord`, from the empty query's
    // result): `added:`/`rated:` read creation time from the ids, so ids must match.
    let card_ids: Vec<i64> = all[1]["output"]["cards"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_i64().unwrap())
        .collect();
    for (i, n) in corpus["notes"].as_array().unwrap().iter().enumerate() {
        let nid = 1001 + i64::try_from(i).unwrap();
        let nt = col
            .get_notetype_by_name(n["notetype"].as_str().unwrap())
            .unwrap()
            .unwrap();
        let did = deck(&mut col, n["deck"].as_str().unwrap());
        let mut note = Note {
            id: NoteId(nid),
            guid: format!("guid{:04}", i + 1),
            notetype_id: nt.id,
            fields: strings(&n["fields"]),
            tags: strings(&n["tags"]),
            ..Note::default()
        };
        col.transact(jade_core::ops::Op::AddNote, |col| {
            col.add_note_only(&mut note)?;
            for cid in card_ids.iter().filter(|c| **c / 100 == nid) {
                col.add_card(&mut jade_core::cards::Card {
                    id: CardId(*cid),
                    note_id: note.id,
                    deck_id: did,
                    template_idx: u16::try_from(*cid % 100).unwrap(),
                    due: i32::try_from(i + 1).unwrap(),
                    ..jade_core::cards::Card::default()
                })?;
            }
            Ok(())
        })
        .unwrap();
    }
    // The corpus `setup` text: crafted states, suspend, bury, flag, one answer.
    let c = |nid: i64, ord: i64| CardId(nid * 100 + ord);
    let (c1, c2, c3) = (c(1001, 0), c(1002, 0), c(1003, 0));
    let (c6, c7, c4b) = (c(1006, 0), c(1007, 0), c(1004, 1));
    craft(
        &mut col,
        c1,
        &json!({"type": 2, "queue": 2, "ivl": 10, "factor": 2500, "reps": 4, "daysOverdue": -1}),
    );
    craft(
        &mut col,
        c2,
        &json!({"type": 2, "queue": 2, "ivl": 3, "factor": 2300, "reps": 2, "daysOverdue": 0}),
    );
    craft(
        &mut col,
        c3,
        &json!({"type": 1, "queue": 1, "left": 1, "reps": 1, "dueSecs": 60}),
    );
    col.bury_or_suspend_cards(&[c6], BuryOrSuspendMode::Suspend)
        .unwrap();
    col.bury_or_suspend_cards(&[c7], BuryOrSuspendMode::BuryUser)
        .unwrap();
    col.set_card_flag(&[c4b], Flag::Red).unwrap();
    crate::scheduler::answer(&mut col, c2, jade_core::scheduler::states::Rating::Hard);
    let basic_id = col.get_notetype_by_name("Basic").unwrap().unwrap().id;
    let map = card_map(&mut col);

    let mut report = Report::default();
    for s in &all[1..] {
        let name = s["name"].as_str().unwrap();
        let q = s["input"]["query"].as_str().unwrap();
        let q = q.replace("<Basic notetype id>", &basic_id.0.to_string());
        // The fixture's card ids -> ours (only `cid:` queries name one).
        let q = match q.strip_prefix("cid:").and_then(|id| id.parse::<i64>().ok()) {
            Some(want) => {
                let ours = map
                    .iter()
                    .find(|(_, v)| **v == want)
                    .map(|(k, _)| *k)
                    .unwrap();
                format!("cid:{ours}")
            }
            None => q,
        };
        let cards = col.search_cards(&q, SearchOrder::None);
        let notes = col.search_notes(&q, SearchOrder::None);
        let anki = &s["output"];
        let diffs = match (cards, notes) {
            (Ok(cards), Ok(notes)) if anki.get("error").is_none() => {
                let mut cards: Vec<i64> = cards.iter().map(|c| map[&c.0]).collect();
                cards.sort_unstable();
                let mut notes: Vec<i64> = notes.iter().map(|n| n.0).collect();
                notes.sort_unstable();
                diff(&json!({"cards": cards, "notes": notes}), anki, 0.0)
            }
            (Err(e), _) | (_, Err(e)) => error_parity(Some(&e), anki, &[]),
            (Ok(_), Ok(_)) => error_parity(None, anki, &[]),
        };
        report.compare(name, SEARCH_KNOWN, diffs);
    }
    report.finish("search");
}
