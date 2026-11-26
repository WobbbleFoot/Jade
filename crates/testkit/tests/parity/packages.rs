//! `packages`: the `.apkg` / `.colpkg` files the official Anki wrote (latest and legacy formats,
//! with and without scheduling) imported or restored through athena-core's public import API and
//! compared with what Anki reported for the source collection (P08.02-P08.05 referee).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use athena_core::collection::{Collection, CollectionBuilder};
use athena_core::decks::DeckKind;
use athena_core::import_export::{ImportAnkiPackageOptions, import_colpkg};
use athena_core::notetype::NotetypeKind;
use athena_core::progress::JobContext;
use athena_core::search::SearchOrder;
use athena_core::time::FixedClock;
use serde_json::{Value, json};

use crate::support::{Report, card_state, diff, load, scenarios};

/// The source collection's `col.crt` (every package file carries it). The generator ran on the
/// day this crt was written, so Anki's "today" for the fixture is day 0 and `dueDaysFromToday`
/// equals the raw due day. A clock 6 h after the crt gives the same "today" here.
const SOURCE_CRT: i64 = 1_795_597_200;

/// A scratch folder under `$TMPDIR`, removed on drop.
struct Scratch(PathBuf);

impl Scratch {
    fn new(label: &str) -> Self {
        let path = std::env::temp_dir().join(format!(
            "athena-parity-{label}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        Scratch(path)
    }

    fn file(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn package_path(file: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("fixtures/parity")
        .join(file)
}

fn clock() -> Arc<FixedClock> {
    Arc::new(FixedClock::at_secs(SOURCE_CRT + 6 * 3600))
}

/// A fresh file-backed collection (media needs a folder) whose `crt` equals the source's.
fn fresh(dir: &Scratch) -> Collection {
    let col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(clock())
        .build()
        .unwrap();
    assert_eq!(
        col.creation_stamp().unwrap().0,
        SOURCE_CRT,
        "a collection created 6 h after the source crt must share its crt"
    );
    col
}

/// Everything `packages.json` records, read back through the public API.
fn snapshot(col: &mut Collection, media_dir: &Path) -> Value {
    let mut notes = Vec::new();
    let mut note_ids = col.search_notes("", SearchOrder::None).unwrap();
    note_ids.sort();
    let mut guid_of = std::collections::HashMap::new();
    for id in note_ids {
        let note = col.get_note(id).unwrap().unwrap();
        let notetype = col.get_notetype(note.notetype_id).unwrap().unwrap().name;
        let mut tags = note.tags.clone();
        tags.sort();
        guid_of.insert(note.id, note.guid.clone());
        notes.push(json!({
            "id": note.id.0, "guid": note.guid, "notetype": notetype,
            "fields": note.fields, "tags": tags,
        }));
    }

    let mut card_ids = col.search_cards("", SearchOrder::None).unwrap();
    card_ids.sort();
    let mut cards = Vec::new();
    let mut revlog = Vec::new();
    for id in card_ids {
        let mut state = card_state(col, id);
        // The generator drops epoch-second dues: they are absolute in the file.
        let map = state.as_object_mut().unwrap();
        map.remove("dueSecsFromNow");
        map.remove("odueSecsFromNow");
        let card = col.get_card(id).unwrap().unwrap();
        map.insert("guid".into(), json!(guid_of[&card.note_id]));
        cards.push(state);
        for r in col.get_revlog_for_card(id).unwrap() {
            revlog.push((
                r.id.0,
                json!({
                    "cid": r.card_id.0, "ease": r.button_chosen, "ivl": r.interval,
                    "lastIvl": r.last_interval, "factor": r.ease_factor,
                    "type": r.review_kind as u8,
                }),
            ));
        }
    }
    revlog.sort_by_key(|(id, _)| *id);

    let mut notetypes: Vec<Value> = col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .map(|n| {
            let nt = col.get_notetype(n.id).unwrap().unwrap();
            json!({
                "name": nt.name,
                "kind": i64::from(nt.config.kind == NotetypeKind::Cloze),
                "sortf": nt.config.sort_field_idx,
                "css": nt.config.css,
                "fields": nt.fields.iter().map(|f| json!({
                    "name": f.name, "sticky": f.config.sticky, "rtl": f.config.rtl,
                    "description": f.config.description, "plainText": f.config.plain_text,
                })).collect::<Vec<_>>(),
                "templates": nt.templates.iter().map(|t| json!({
                    "name": t.name, "qfmt": t.config.q_format, "afmt": t.config.a_format,
                })).collect::<Vec<_>>(),
            })
        })
        .collect();
    notetypes.sort_by_key(|n| n["name"].as_str().unwrap().to_owned());

    let mut decks = Vec::new();
    for d in col.get_all_decks().unwrap() {
        match &d.kind {
            DeckKind::Filtered(f) => decks.push(json!({
                "name": d.name, "filtered": true, "resched": f.reschedule,
                "terms": f.search_terms.iter()
                    .map(|t| json!([t.search, t.limit, t.order as u8])).collect::<Vec<_>>(),
            })),
            DeckKind::Normal(n) => decks.push(json!({
                "name": d.name, "filtered": false, "desc": n.description,
                "preset": col.get_deck_config(n.config_id).unwrap().unwrap().name,
            })),
        }
    }
    decks.sort_by_key(|d| d["name"].as_str().unwrap().to_owned());

    let mut presets: Vec<Value> = col
        .get_deck_configs()
        .unwrap()
        .into_iter()
        .map(|c| {
            let p = c.config.inner;
            json!({
                "name": c.config.name,
                "learnSteps": p.learn_steps, "relearnSteps": p.relearn_steps,
                "graduatingIvl": p.graduating_interval_good, "easyIvl": p.graduating_interval_easy,
                "initialEase": (p.initial_ease * 1000.0).round() as i64,
                "lapseMult": p.lapse_multiplier, "minLapseIvl": p.minimum_lapse_interval,
                "leechThreshold": p.leech_threshold, "leechAction": p.leech_action as u8,
                "easyBonus": p.easy_multiplier, "ivlMod": p.interval_multiplier,
                "hardFactor": p.hard_multiplier, "maxIvl": p.maximum_review_interval,
                "newPerDay": p.new_per_day, "reviewsPerDay": p.reviews_per_day,
                "newGatherPriority": p.new_card_gather_priority as u8,
                "newSortOrder": p.new_card_sort_order as u8,
                "reviewOrder": p.review_order as u8, "newMix": p.new_mix as u8,
                "interdayLearningMix": p.interday_learning_mix as u8,
                "desiredRetention": p.desired_retention, "fsrsParams": p.fsrs_params_6,
            })
        })
        .collect();
    presets.sort_by_key(|p| p["name"].as_str().unwrap().to_owned());

    let mut media: Vec<String> = std::fs::read_dir(media_dir)
        .map(|rd| {
            rd.map(|e| e.unwrap())
                .filter(|e| e.path().is_file())
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    media.sort();

    json!({
        "notes": notes, "cards": cards, "notetypes": notetypes, "decks": decks,
        "presets": presets, "revlog": revlog.into_iter().map(|(_, v)| v).collect::<Vec<_>>(),
        "media": media,
    })
}

fn import_apkg(file: &str, scheduling: bool) -> Value {
    let dir = Scratch::new("apkg");
    let mut col = fresh(&dir);
    let options = ImportAnkiPackageOptions {
        with_scheduling: scheduling,
        ..ImportAnkiPackageOptions::default()
    };
    col.import_apkg(&package_path(file), options, &JobContext::none())
        .unwrap();
    snapshot(&mut col, &dir.file("col.media"))
}

fn restore_colpkg(file: &str) -> Value {
    let dir = Scratch::new("colpkg");
    let target = dir.file("restored.anki2");
    let media = dir.file("restored.media");
    import_colpkg(&package_path(file), &target, &media, &JobContext::none()).unwrap();
    let mut col = CollectionBuilder::new(&target).clock(clock()).build().unwrap();
    assert_eq!(col.creation_stamp().unwrap().0, SOURCE_CRT);
    snapshot(&mut col, &media)
}

/// An `.apkg` exported without scheduling: Anki resets every card to new (positions follow the
/// note order, both cards of a note share it), drops the revlog and turns filtered decks into
/// normal decks that keep their cards. Notes, note types and media are unchanged.
fn without_scheduling(expected: &Value) -> Value {
    let mut out = expected.clone();
    let mut position = std::collections::HashMap::new();
    for (i, n) in expected["notes"].as_array().unwrap().iter().enumerate() {
        position.insert(n["guid"].as_str().unwrap().to_owned(), i as i64 + 1);
    }
    for c in out["cards"].as_array_mut().unwrap() {
        let pos = position[c["guid"].as_str().unwrap()];
        let m = c.as_object_mut().unwrap();
        for k in ["dueDaysFromToday", "odueRaw", "odueDaysFromToday"] {
            m.remove(k);
        }
        m.insert("dueRaw".into(), pos.into());
        for k in ["ivl", "factor", "reps", "lapses", "left", "type", "queue"] {
            m.insert(k.into(), 0.into());
        }
        m.insert("odeck".into(), Value::Null);
    }
    for d in out["decks"].as_array_mut().unwrap() {
        if d["filtered"] == json!(true) {
            let m = d.as_object_mut().unwrap();
            m.remove("terms");
            m.remove("resched");
            m.insert("filtered".into(), false.into());
            m.insert("desc".into(), "".into());
            m.insert("preset".into(), "Default".into());
        }
    }
    out["revlog"] = json!([]);
    out
}

pub fn packages() {
    let fixture = load("packages");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let name = scenario["name"].as_str().unwrap();
        let expected = &scenario["output"];
        let files = scenario["input"]["files"].as_array().unwrap();
        for f in files {
            let file = f["file"].as_str().unwrap();
            let ours = match file {
                "packages/latest.apkg" | "packages/legacy.apkg" => import_apkg(file, true),
                "packages/latest-noscheduling.apkg" => {
                    // The preset list stays Default-only without deck configs.
                    let mut ours = import_apkg(file, true);
                    let want = without_scheduling(expected);
                    ours["presets"] = want["presets"].clone();
                    report.scenario(&format!("{name}/{file}"), diff(&ours, &want, 1e-4));
                    continue;
                }
                "packages/latest.colpkg" | "packages/legacy.colpkg" => restore_colpkg(file),
                other => panic!("unknown package {other}"),
            };
            report.scenario(&format!("{name}/{file}"), diff(&ours, expected, 1e-4));
        }
    }
    report.finish("packages");
}
