//! P08.02 tests. The `.apkg` fixtures and `packages.json` are written by the official `anki`
//! package (`tools/parity/generate.py`, `crates/testkit/fixtures/parity`), so they are the
//! referee for both readers.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use prost::Message;
use serde_json::{Value, json};

use super::proto::*;
use super::validate::MAX_SAFE_INTEGER;
use super::*;
use crate::cards::{CardQueue, CardType};
use crate::deckconfig::DeckConfigInner;
use crate::decks::{DeckKind, FilteredSearchOrder};
use crate::import_export::PackageVersion;
use crate::import_export::package::test_writer::{Method, TestDir, write_zip};
use crate::notetype::NotetypeKind;

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages")
        .join(name)
}

/// The source collection's `col.crt`; its "today" is day 0 (so `dueDaysFromToday` = raw due).
const FIXTURE_CRT: i64 = 1_795_597_200;

/// The `packages.json` scenario output (what Anki reported for the source collection), with
/// notes, cards, decks and presets sorted the way the checks below sort the reader's output.
fn expected() -> Value {
    let path = fixture("../packages.json");
    let text = std::fs::read_to_string(path).unwrap();
    let doc: Value = serde_json::from_str(&text).unwrap();
    doc["scenarios"][0]["output"].clone()
}

/// A due column as the reader sees it (absolute, source crt): `<key>Raw` or `<key>DaysFromToday`.
/// `None` when Anki's fixture leaves the column out (epoch-second dues are absolute in the file).
fn expected_due(card: &Value, key: &str) -> Option<i64> {
    card.get(format!("{key}Raw"))
        .or_else(|| card.get(format!("{key}DaysFromToday")))
        .map(|v| v.as_i64().unwrap())
}

fn read(name: &str) -> (PackageVersion, ImportSet) {
    let mut reader = PackageReader::open(&fixture(name)).unwrap();
    let version = reader.version();
    (
        version,
        ImportSet::read_package(&mut reader, &crate::progress::JobContext::none()).unwrap(),
    )
}

fn arr(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}

/// Checks an [`ImportSet`] against what Anki's own API reported for the source collection.
fn check_against_anki(set: &ImportSet) {
    let exp = expected();
    assert_eq!(set.crt.0, FIXTURE_CRT);

    // Note types.
    let mut notetypes: Vec<&Notetype> = set.notetypes.iter().collect();
    notetypes.sort_by(|a, b| a.name.cmp(&b.name));
    let exp_nts = arr(&exp["notetypes"]);
    assert_eq!(notetypes.len(), exp_nts.len());
    for (nt, e) in notetypes.iter().zip(exp_nts) {
        assert_eq!(nt.name, e["name"]);
        let kind = if nt.config.kind == NotetypeKind::Cloze {
            1
        } else {
            0
        };
        assert_eq!(kind, e["kind"], "{}", nt.name);
        assert_eq!(nt.config.sort_field_idx, e["sortf"], "{}", nt.name);
        assert_eq!(nt.config.css, e["css"], "{}", nt.name);
        let fields = arr(&e["fields"]);
        assert_eq!(nt.fields.len(), fields.len(), "{}", nt.name);
        for (i, (f, ef)) in nt.fields.iter().zip(fields).enumerate() {
            assert_eq!(f.ord, Some(i as u32));
            assert_eq!(f.name, ef["name"]);
            assert_eq!(f.config.sticky, ef["sticky"]);
            assert_eq!(f.config.rtl, ef["rtl"]);
            assert_eq!(f.config.description, ef["description"]);
            assert_eq!(f.config.plain_text, ef["plainText"]);
        }
        let tmpls = arr(&e["templates"]);
        assert_eq!(nt.templates.len(), tmpls.len(), "{}", nt.name);
        for (t, et) in nt.templates.iter().zip(tmpls) {
            assert_eq!(t.name, et["name"]);
            assert_eq!(t.config.q_format, et["qfmt"]);
            assert_eq!(t.config.a_format, et["afmt"]);
        }
    }
    let nt_name: HashMap<NotetypeId, &str> = set
        .notetypes
        .iter()
        .map(|n| (n.id, n.name.as_str()))
        .collect();

    // Presets.
    let mut presets: Vec<&DeckConfig> = set.presets.iter().collect();
    presets.sort_by(|a, b| a.name.cmp(&b.name));
    let exp_presets = arr(&exp["presets"]);
    assert_eq!(presets.len(), exp_presets.len());
    for (p, e) in presets.iter().zip(exp_presets) {
        assert_eq!(p.name, e["name"]);
        assert_eq!(p.inner.new_per_day, e["newPerDay"]);
        assert_eq!(p.inner.reviews_per_day, e["reviewsPerDay"]);
        assert_eq!(json!(p.inner.learn_steps), e["learnSteps"]);
        assert_eq!(json!(p.inner.relearn_steps), e["relearnSteps"]);
        assert_eq!(p.inner.leech_threshold, e["leechThreshold"]);
        assert_eq!(
            (p.inner.initial_ease * 1000.0).round() as i64,
            e["initialEase"].as_i64().unwrap()
        );
        let action = if p.inner.leech_action == LeechAction::Suspend {
            0
        } else {
            1
        };
        assert_eq!(action, e["leechAction"]);
    }
    let preset_name: HashMap<_, &str> = set
        .presets
        .iter()
        .map(|p| (p.id, p.name.as_str()))
        .collect();

    // Decks.
    let mut decks: Vec<&Deck> = set.decks.iter().collect();
    decks.sort_by(|a, b| a.name.cmp(&b.name));
    let exp_decks = arr(&exp["decks"]);
    assert_eq!(decks.len(), exp_decks.len());
    for (d, e) in decks.iter().zip(exp_decks) {
        assert_eq!(d.name, e["name"]);
        assert_eq!(d.is_filtered(), e["filtered"]);
        match &d.kind {
            DeckKind::Normal(n) => {
                assert_eq!(preset_name[&n.config_id], e["preset"]);
                assert_eq!(n.description, e["desc"]);
            }
            DeckKind::Filtered(f) => {
                assert_eq!(f.reschedule, e["resched"]);
                let terms: Vec<Value> = f
                    .search_terms
                    .iter()
                    .map(|t| json!([t.search, t.limit, t.order as u8]))
                    .collect();
                assert_eq!(json!(terms), e["terms"]);
            }
        }
    }
    let deck_name: HashMap<DeckId, &str> =
        set.decks.iter().map(|d| (d.id, d.name.as_str())).collect();

    // Notes.
    let exp_notes = arr(&exp["notes"]);
    assert_eq!(set.notes.len(), exp_notes.len());
    let mut notes: Vec<&Note> = set.notes.iter().collect();
    notes.sort_by_key(|n| n.id);
    for (n, e) in notes.into_iter().zip(exp_notes) {
        assert_eq!(n.id.0, e["id"].as_i64().unwrap());
        assert_eq!(n.guid, e["guid"]);
        assert_eq!(nt_name[&n.notetype_id], e["notetype"]);
        assert_eq!(json!(n.fields), e["fields"]);
        let mut tags = n.tags.clone();
        tags.sort();
        let mut etags: Vec<String> = arr(&e["tags"])
            .iter()
            .map(|t| t.as_str().unwrap().to_owned())
            .collect();
        etags.sort();
        assert_eq!(tags, etags);
    }
    let guid: HashMap<NoteId, &str> = set.notes.iter().map(|n| (n.id, n.guid.as_str())).collect();

    // Cards, every scheduling column.
    let exp_cards = arr(&exp["cards"]);
    assert_eq!(set.cards.len(), exp_cards.len());
    let mut cards: Vec<&Card> = set.cards.iter().collect();
    cards.sort_by_key(|c| c.id);
    for (c, e) in cards.into_iter().zip(exp_cards) {
        assert_eq!(c.id.0, e["id"].as_i64().unwrap());
        assert_eq!(guid[&c.note_id], e["guid"]);
        assert_eq!(c.template_idx, e["ord"]);
        assert_eq!(deck_name[&c.deck_id], e["deck"]);
        let odeck = (c.original_deck_id.0 != 0).then(|| deck_name[&c.original_deck_id]);
        assert_eq!(json!(odeck), e["odeck"]);
        assert_eq!(c.ctype as u8, e["type"]);
        assert_eq!(c.queue as i8, e["queue"]);
        assert_eq!(Some(i64::from(c.due)), expected_due(e, "due"));
        assert_eq!(c.interval, e["ivl"]);
        assert_eq!(c.ease_factor, e["factor"]);
        assert_eq!(c.reps, e["reps"]);
        assert_eq!(c.lapses, e["lapses"]);
        assert_eq!(c.remaining_steps, e["left"]);
        match expected_due(e, "odue") {
            Some(odue) => assert_eq!(i64::from(c.original_due), odue),
            // Epoch seconds, left out by the generator: absolute, or no original due.
            None => assert!(c.original_due == 0 || c.original_due > 1_000_000_000),
        }
        assert_eq!(c.flags, e["flags"]);
    }

    assert_eq!(set.revlog.len(), arr(&exp["revlog"]).len());
    let media: Vec<&str> = set.media.iter().map(|m| m.name.as_str()).collect();
    assert_eq!(json!(media), exp["media"]);
}

#[test]
fn analysis_20_1_latest_schema_18_matches_anki() {
    let (version, set) = read("latest.apkg");
    assert_eq!(version, PackageVersion::Latest);
    assert_eq!(set.schema, 18);
    check_against_anki(&set);
}

#[test]
fn analysis_20_1_legacy_schema_11_matches_anki() {
    let (version, set) = read("legacy.apkg");
    assert_eq!(version, PackageVersion::Legacy2);
    assert_eq!(set.schema, 11);
    check_against_anki(&set);
}

#[test]
fn legacy1_package_reads_the_same_collection() {
    // A pre-2.1.50 Legacy 1 package: only `collection.anki2` (schema 11) and a JSON media map.
    let mut reader = PackageReader::open(&fixture("legacy.apkg")).unwrap();
    let temp = reader.extract_collection().unwrap();
    let collection = std::fs::read(temp.path()).unwrap();
    let dir = TestDir::new();
    let path = dir.file("legacy1.apkg");
    write_zip(
        &path,
        &[
            ("collection.anki2", &collection, Method::Deflated),
            ("media", br#"{"0": "fixture.png"}"#, Method::Deflated),
            ("0", b"png", Method::Stored),
        ],
    );
    let mut reader = PackageReader::open(&path).unwrap();
    assert_eq!(reader.version(), PackageVersion::Legacy1);
    let set = ImportSet::read_package(&mut reader, &crate::progress::JobContext::none()).unwrap();
    check_against_anki(&set);
}

/// Both formats describe the same source collection, so everything but schema-11's lack of
/// template mtime/usn must be identical.
#[test]
fn schema_11_and_18_read_identically() {
    let (_, latest) = read("latest.apkg");
    let (_, mut legacy) = read("legacy.apkg");
    assert_eq!(legacy.notes, latest.notes);
    assert_eq!(legacy.cards, latest.cards);
    assert_eq!(legacy.revlog, latest.revlog);
    assert_eq!(legacy.presets, latest.presets);
    assert_eq!(legacy.decks, latest.decks);
    for (l, n) in legacy.notetypes.iter_mut().zip(&latest.notetypes) {
        for (lt, nt) in l.templates.iter_mut().zip(&n.templates) {
            lt.mtime = nt.mtime;
            lt.usn = nt.usn;
        }
    }
    assert_eq!(legacy.notetypes, latest.notetypes);
}

#[test]
fn fixture_details_survive_both_readers() {
    for name in ["latest.apkg", "legacy.apkg"] {
        let (_, set) = read(name);
        let custom = set
            .notetypes
            .iter()
            .find(|n| n.name == "Custom Vocab")
            .unwrap();
        assert_eq!(
            custom.config.original_stock_kind,
            Some(StockNotetypeKind::Basic)
        );
        let cloze = set.notetypes.iter().find(|n| n.name == "Cloze").unwrap();
        assert_eq!(cloze.config.kind, NotetypeKind::Cloze);
        assert_eq!(
            cloze.config.original_stock_kind,
            Some(StockNotetypeKind::Cloze)
        );
        let child = set
            .decks
            .iter()
            .find(|d| d.name == "Lang::Japanese Vocab")
            .unwrap();
        assert!(!child.is_filtered());
        let preset = set
            .presets
            .iter()
            .find(|p| p.name == "Fixture Preset")
            .unwrap();
        assert_eq!(preset.inner.learn_steps, vec![2.0, 15.0, 60.0]);
        assert_eq!(preset.inner.relearn_steps, vec![5.0]);
        assert_eq!(preset.inner.leech_action, LeechAction::Suspend);
        let cram = set.decks.iter().find(|d| d.name == "Cram").unwrap();
        let DeckKind::Filtered(f) = &cram.kind else {
            panic!("Cram is filtered")
        };
        assert_eq!(f.search_terms[0].order, FilteredSearchOrder::Added);
        let suspended = set
            .cards
            .iter()
            .find(|c| c.queue == CardQueue::Suspended)
            .unwrap();
        assert_eq!(suspended.flags, 3);
        assert_eq!(suspended.ctype, CardType::New);
        assert!(
            set.revlog
                .iter()
                .all(|r| set.cards.iter().any(|c| c.id == r.card_id))
        );
        let media_note = set
            .notes
            .iter()
            .find(|n| n.fields[0].contains("<img"))
            .unwrap();
        assert_eq!(media_note.fields[0], r#"<img src="fixture.png">"#);
    }
}

// ---- schema 11 tolerance (hand-edited copies of the Anki fixture) ----

/// Extracts the legacy fixture's schema-11 collection and lets a test rewrite its `col` row.
fn legacy_collection_with(update: &str, params: &[&dyn rusqlite::ToSql]) -> Result<ImportSet> {
    let mut reader = PackageReader::open(&fixture("legacy.apkg")).unwrap();
    let temp = reader.extract_collection().unwrap();
    let dir = TestDir::new();
    let path = dir.file("edited.anki2");
    std::fs::copy(temp.path(), &path).unwrap();
    {
        let db = Connection::open(&path).unwrap();
        db.execute(update, params).unwrap();
    }
    ImportSet::read_collection_file(&path, &crate::progress::JobContext::none())
}

/// Sets `usn` on every object of a schema-11 JSON column (`models`, `decks`, `dconf`).
fn legacy_with_json_usn(column: &str, usn: i64) -> Result<ImportSet> {
    let mut reader = PackageReader::open(&fixture("legacy.apkg")).unwrap();
    let temp = reader.extract_collection().unwrap();
    let dir = TestDir::new();
    let path = dir.file("edited.anki2");
    std::fs::copy(temp.path(), &path).unwrap();
    {
        let db = Connection::open(&path).unwrap();
        let text: String = db
            .query_row(&format!("SELECT {column} FROM col"), [], |r| r.get(0))
            .unwrap();
        let mut v: Value = serde_json::from_str(&text).unwrap();
        for o in v.as_object_mut().unwrap().values_mut() {
            o["usn"] = json!(usn);
        }
        db.execute(&format!("UPDATE col SET {column} = ?1"), [v.to_string()])
            .unwrap();
    }
    ImportSet::read_collection_file(&path, &crate::progress::JobContext::none())
}

#[test]
fn schema_11_usn_matches_the_schema_18_range_rule() {
    let max = i64::from(i32::MAX);
    for (column, object) in [
        ("models", "note type "),
        ("decks", "deck "),
        ("dconf", "preset "),
    ] {
        for ok in [-1, 0, max, i64::from(i32::MIN)] {
            assert!(legacy_with_json_usn(column, ok).is_ok(), "{column} {ok}");
        }
        for bad in [max + 1, i64::from(i32::MIN) - 1, MAX_SAFE_INTEGER, 1 << 60] {
            let err = legacy_with_json_usn(column, bad).unwrap_err();
            let d = err.details.clone().unwrap();
            assert_eq!(d["reason"], "idOutOfRange", "{column} {bad}");
            assert_eq!(d["field"], "usn", "{column} {bad}");
            assert_eq!(d["value"], bad.to_string(), "{column} {bad}");
            assert!(
                d["object"].as_str().unwrap().starts_with(object),
                "{column}: {d}"
            );
        }
    }
}

#[test]
fn schema_11_row_usn_out_of_range_is_reported() {
    let big = i64::from(i32::MAX) + 1;
    for (sql, object) in [
        (format!("UPDATE notes SET usn = {big}"), "note "),
        (format!("UPDATE cards SET usn = {big}"), "card "),
        (
            format!("UPDATE revlog SET usn = {big}"),
            "review log entry ",
        ),
    ] {
        let err = legacy_collection_with(&sql, &[]).unwrap_err();
        let d = err.details.clone().unwrap();
        assert_eq!(d["reason"], "idOutOfRange", "{sql}");
        assert!(
            d["object"].as_str().unwrap().starts_with(object),
            "{sql}: {d}"
        );
    }
}

fn first_preset_json() -> Value {
    json!({"1": {"id": 1, "name": "Bare"}})
}

#[test]
fn schema_11_preset_with_missing_keys_uses_analysis_3_6_defaults() {
    let dconf = first_preset_json().to_string();
    let set = legacy_collection_with("UPDATE col SET dconf = ?1", &[&dconf]).unwrap();
    assert_eq!(set.presets.len(), 1);
    assert_eq!(set.presets[0].name, "Bare");
    assert_eq!(set.presets[0].inner, DeckConfigInner::default());
}

/// IMPORT-PRESET-NONFINITE: schema 11 numbers may be strings, and "NaN"/"inf" parse as floats.
#[test]
fn schema_11_non_finite_preset_strings_take_their_defaults() {
    let dconf = json!({"5": {
        "id": 5, "name": "Damaged",
        "new": {"initialFactor": "-inf"},
        "rev": {"ivlFct": "NaN", "ease4": "inf", "hardFactor": "1.1"},
        "desiredRetention": "NaN"
    }})
    .to_string();
    let set = legacy_collection_with("UPDATE col SET dconf = ?1", &[&dconf]).unwrap();
    let want = DeckConfigInner {
        hard_multiplier: 1.1,
        ..DeckConfigInner::default()
    };
    assert_eq!(set.presets[0].inner, want);
    // initialFactor, ivlFct, ease4 and desiredRetention.
    assert_eq!(
        set.fixes
            .get(&crate::import_export::ImportFixKind::PresetValueReset),
        Some(&4)
    );
}

#[test]
fn schema_11_preset_accepts_ankidroid_two_element_ints_and_legacy_names() {
    let dconf = json!({"5": {
        "id": 5, "name": "Droid", "maxTaken": 30, "autoplay": false, "timer": 1, "replayq": false,
        "new": {"delays": [3, 30], "ints": [2, 6], "initialFactor": 2300, "order": 0,
                "perDay": 7, "bury": true},
        "rev": {"perDay": 70, "ease4": 1.5, "ivlFct": 0.8, "maxIvl": 999, "hardFactor": 1.1,
                "bury": true},
        "lapse": {"delays": [], "mult": 0.5, "minInt": 2, "leechFails": 4, "leechAction": 0},
        "reviewOrder": 12, "newGatherPriority": 5, "newSortOrder": 4, "newMix": 2,
        "interdayLearningMix": 1, "questionAction": 1, "answerAction": 3,
        "sm2Retention": 0.8, "weightSearch": "deck:x", "easyDaysPercentages": [0.5]
    }})
    .to_string();
    let set = legacy_collection_with("UPDATE col SET dconf = ?1", &[&dconf]).unwrap();
    let p = &set.presets[0].inner;
    assert_eq!(p.learn_steps, vec![3.0, 30.0]);
    assert_eq!(p.relearn_steps, Vec::<f32>::new());
    assert_eq!(
        (p.graduating_interval_good, p.graduating_interval_easy),
        (2, 6)
    );
    assert_eq!(p.initial_ease, 2.3);
    assert_eq!(p.new_card_insert_order, NewCardInsertOrder::Random);
    assert_eq!((p.new_per_day, p.reviews_per_day), (7, 70));
    assert!(p.bury_new && p.bury_reviews);
    assert_eq!((p.easy_multiplier, p.interval_multiplier), (1.5, 0.8));
    assert_eq!((p.maximum_review_interval, p.hard_multiplier), (999, 1.1));
    assert_eq!((p.lapse_multiplier, p.minimum_lapse_interval), (0.5, 2));
    assert_eq!(
        (p.leech_threshold, p.leech_action),
        (4, LeechAction::Suspend)
    );
    assert_eq!(p.cap_answer_time_to_secs, 30);
    assert!(p.disable_autoplay && p.show_timer && p.skip_question_when_replaying_answer);
    assert_eq!(p.review_order, ReviewCardOrder::RelativeOverdueness);
    assert_eq!(
        p.new_card_gather_priority,
        NewCardGatherPriority::DeckThenRandomNotes
    );
    assert_eq!(p.new_card_sort_order, NewCardSortOrder::RandomCard);
    assert_eq!(p.new_mix, ReviewMix::BeforeReviews);
    assert_eq!(p.interday_learning_mix, ReviewMix::AfterReviews);
    assert_eq!(p.question_action, QuestionAction::ShowReminder);
    assert_eq!(p.answer_action, AnswerAction::AnswerHard);
    assert_eq!(p.historical_retention, 0.8);
    assert_eq!(p.param_search, "deck:x");
    // A malformed Easy Days list falls back to the default.
    assert_eq!(p.easy_days_percentages, vec![1.0; 7]);
}

#[test]
fn schema_11_one_element_ints_keeps_default_easy_interval() {
    let dconf = json!({"1": {"id": 1, "name": "x", "new": {"ints": [3]}}}).to_string();
    let set = legacy_collection_with("UPDATE col SET dconf = ?1", &[&dconf]).unwrap();
    let p = &set.presets[0].inner;
    assert_eq!(
        (p.graduating_interval_good, p.graduating_interval_easy),
        (3, 4)
    );
}

#[test]
fn schema_11_minimal_notetype_and_deck_are_accepted() {
    let models = json!({"9": {"id": 9, "name": "Bare", "flds": [{"name": "A"}, {"name": "B"}],
        "tmpls": [{"name": "C", "qfmt": "{{A}}", "did": 0}]}})
    .to_string();
    let decks = json!({
        "1": {"id": 1, "name": "Default"},
        "2": {"id": 2, "name": "P::Q", "conf": 1, "desiredRetention": 85,
              "reviewLimitToday": {"limit": 5, "today": 100}, "newToday": [100, 3]},
        "3": {"id": 3, "name": "F", "dyn": 1, "terms": [["is:due", 10]]},
        "bad": 7
    })
    .to_string();
    let set = legacy_collection_with("UPDATE col SET models = ?1, decks = ?2", &[&models, &decks])
        .unwrap();
    let nt = &set.notetypes[0];
    assert_eq!(nt.config.kind, NotetypeKind::Normal);
    assert_eq!(nt.fields.len(), 2);
    assert_eq!(nt.fields[1].ord, Some(1));
    assert_eq!(nt.templates[0].config.target_deck_id, None);
    assert_eq!(nt.config.original_stock_kind, None);
    assert_eq!(set.decks.len(), 3);
    let DeckKind::Normal(n) = &set.decks[1].kind else {
        panic!("normal")
    };
    assert_eq!(n.desired_retention, Some(0.85));
    assert_eq!(
        n.review_limit_today.map(|l| (l.limit, l.today)),
        Some((5, 100))
    );
    assert_eq!(set.decks[1].common.last_day_studied, 100);
    assert_eq!(set.decks[1].common.new_studied, 3);
    let DeckKind::Filtered(f) = &set.decks[2].kind else {
        panic!("filtered")
    };
    assert!(f.reschedule);
    assert_eq!(
        f.search_terms[0].order,
        FilteredSearchOrder::OldestReviewedFirst
    );
}

#[test]
fn schema_11_invalid_json_is_corrupt() {
    let err = legacy_collection_with("UPDATE col SET models = 'not json'", &[]).unwrap_err();
    assert_eq!(err.details.unwrap()["reason"], "corrupt");
}

#[test]
fn unknown_schema_version_is_rejected() {
    let err = legacy_collection_with("UPDATE col SET ver = 15", &[]).unwrap_err();
    let details = err.details.unwrap();
    assert_eq!(details["reason"], "unsupportedSchema");
    assert_eq!(details["schema"], 15);
}

#[test]
fn invalid_card_queue_is_corrupt() {
    let err = legacy_collection_with("UPDATE cards SET queue = 9", &[]).unwrap_err();
    assert_eq!(err.details.unwrap()["reason"], "corrupt");
}

// ---- schema 18 protobuf wire format (golden bytes from Anki 26.09.4's Python classes) ----

fn hex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

#[test]
fn deck_normal_kind_matches_anki_wire_format() {
    // Deck.KindContainer(normal=Normal(config_id=7, extend_new=2, description='d',
    // markdown_description=True, review_limit=0, new_limit=5,
    // review_limit_today=DayLimit(limit=3, today=9), desired_retention=0.85))
    let bytes = hex("0a1808071002220164280130003805420408031009559a99593f");
    let k = DeckKindContainerProto::decode(bytes.as_slice()).unwrap();
    let Some(DeckKindProto::Normal(n)) = &k.kind else {
        panic!("normal")
    };
    assert_eq!(
        (n.config_id, n.extend_new, n.description.as_str()),
        (7, 2, "d")
    );
    assert!(n.markdown_description);
    assert_eq!((n.review_limit, n.new_limit), (Some(0), Some(5)));
    assert_eq!(
        n.review_limit_today,
        Some(DayLimitProto { limit: 3, today: 9 })
    );
    assert_eq!(n.desired_retention, Some(0.85));
    assert_eq!(k.encode_to_vec(), bytes);
}

#[test]
fn deck_filtered_kind_matches_anki_wire_format() {
    // Filtered(reschedule=True, search_terms=[SearchTerm('is:due', 100, RELATIVE_OVERDUENESS)],
    // preview_again_secs=60, preview_hard_secs=600, preview_good_secs=1)
    let bytes = hex("12170801120c0a0669733a6475651064180a28d8043001383c");
    let k = DeckKindContainerProto::decode(bytes.as_slice()).unwrap();
    let Some(DeckKindProto::Filtered(f)) = &k.kind else {
        panic!("filtered")
    };
    assert!(f.reschedule);
    assert_eq!(f.search_terms[0].order, 10);
    assert_eq!(filtered_order(10), FilteredSearchOrder::RelativeOverdueness);
    assert_eq!(
        (
            f.preview_again_secs,
            f.preview_hard_secs,
            f.preview_good_secs
        ),
        (60, 600, 1)
    );
}

#[test]
fn notetype_config_matches_anki_wire_format() {
    // Notetype.Config(kind=CLOZE, sort_field_idx=2, css='x', latex_svg=True,
    // original_stock_kind=CLOZE, original_id=42)
    let bytes = hex("080110021a017838014805502a");
    let c = NotetypeConfigProto::decode(bytes.as_slice()).unwrap();
    assert_eq!((c.kind, c.sort_field_idx, c.css.as_str()), (1, 2, "x"));
    assert!(c.latex_svg);
    assert_eq!((c.original_stock_kind, c.original_id), (5, Some(42)));
    assert_eq!(c.encode_to_vec(), bytes);
}

#[test]
fn deck_config_matches_anki_wire_format() {
    // DeckConfig.Config(learn_steps=[1,10], new_per_day=20, review_order=RELATIVE_OVERDUENESS,
    // new_card_gather_priority=DECK_THEN_RANDOM_NOTES, question_action=SHOW_REMINDER,
    // answer_action=ANSWER_HARD, easy_days_percentages=[1]*7,
    // ignore_revlogs_before_date='2024-01-01', historical_retention=0.9, wait_for_audio=True)
    let bytes = hex(
        "0a080000803f00002041221c0000803f0000803f0000803f0000803f0000803f0000803f0000803f4814\
         88020c900205a00201c5026666663fd80203e00201f2020a323032342d30312d3031",
    );
    let c = DeckConfigProto::decode(bytes.as_slice()).unwrap();
    assert_eq!(c.encode_to_vec(), bytes);
    let inner = schema18::preset_inner(c);
    assert_eq!(inner.learn_steps, vec![1.0, 10.0]);
    assert_eq!(inner.new_per_day, 20);
    assert_eq!(inner.review_order, ReviewCardOrder::RelativeOverdueness);
    assert_eq!(
        inner.new_card_gather_priority,
        NewCardGatherPriority::DeckThenRandomNotes
    );
    assert_eq!(inner.question_action, QuestionAction::ShowReminder);
    assert_eq!(inner.answer_action, AnswerAction::AnswerHard);
    assert_eq!(inner.easy_days_percentages, vec![1.0; 7]);
    assert_eq!(inner.ignore_revlogs_before_date, "2024-01-01");
    assert_eq!(inner.historical_retention, 0.9);
    assert!(inner.wait_for_audio);
}

/// APKG-FIELD-ID-MATCH round 1: a schema-11 field/template `id` is read exactly, as Anki's
/// `default_on_invalid` (rslib/src/notetype/schema11.rs:256-258, :368-370): an i64 number is
/// kept; a string, a float, a bool or a number past `i64::MAX` is `None` (not rounded, not
/// parsed, not saturated).
#[test]
fn schema11_field_and_template_ids_are_read_exactly() {
    let model = |id: Value| {
        let o = json!({
            "id": 5, "name": "N", "type": 0, "mod": 1, "usn": 0, "sortf": 0,
            "flds": [{"name": "F", "ord": 0, "id": id.clone()}],
            "tmpls": [{"name": "T", "ord": 0, "qfmt": "{{F}}", "afmt": "", "id": id}],
        });
        let Value::Object(o) = o else { unreachable!() };
        let nt = super::schema11::notetype(o).unwrap();
        (nt.fields[0].config.id, nt.templates[0].config.id)
    };
    let big = 9_007_199_254_740_993_i64;
    assert_eq!(model(json!(big)), (Some(big), Some(big)));
    assert_eq!(model(json!(-7)), (Some(-7), Some(-7)));
    for bad in [
        json!("123"),
        json!(1.5),
        json!(2.0),
        json!(true),
        json!(9_223_372_036_854_775_808_u64),
        json!(null),
    ] {
        assert_eq!(model(bad.clone()), (None, None), "{bad}");
    }
}

/// READ-SOURCE-TIMING: the package collection's own day settings (rollover, creationOffset,
/// schedVer), as real Anki 26.09.4 wrote them (`tools/parity/gen_apkg_timing.py`).
fn timing_of(name: &str) -> (Option<u8>, Option<i32>, bool, u8) {
    let mut reader = PackageReader::open(&fixture(name)).unwrap();
    let set = ImportSet::read_package(&mut reader, &crate::progress::JobContext::none()).unwrap();
    (set.rollover, set.creation_offset, set.sched_v1, set.schema)
}

#[test]
fn schema18_package_timing_is_read_from_the_config_table() {
    // The exporter copies creationOffset but never rollover (apkg/export.rs:87-91).
    assert_eq!(
        timing_of("apkg_timing_modern.apkg"),
        (None, Some(-720), false, 18)
    );
}

#[test]
fn schema11_package_timing_is_read_from_col_conf() {
    assert_eq!(
        timing_of("apkg_timing_rollover.apkg"),
        (Some(13), Some(-720), false, 11)
    );
    // schedVer 1, creationOffset null.
    assert_eq!(timing_of("apkg_timing_v1.apkg"), (None, None, true, 11));
}

/// Missing or invalid values count as missing (Anki's `get_config_optional`); a missing
/// `schedVer` is v1 (`scheduler_version`, config/mod.rs:213-216).
#[test]
fn missing_or_invalid_timing_config_reads_as_missing() {
    let dir = TestDir::new();
    let mut reader = PackageReader::open(&fixture("apkg_timing_rollover.apkg")).unwrap();
    let temp = reader.extract_collection().unwrap();
    let path = dir.file("col.anki2");
    std::fs::copy(temp.path(), &path).unwrap();
    let read = |conf: Value| {
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute("UPDATE col SET conf = ?1", [conf.to_string()])
            .unwrap();
        drop(db);
        let set =
            ImportSet::read_collection_file(&path, &crate::progress::JobContext::none()).unwrap();
        (set.rollover, set.creation_offset, set.sched_v1)
    };
    assert_eq!(read(json!({})), (None, None, true));
    assert_eq!(
        read(json!({"rollover": "x", "creationOffset": 1.5, "schedVer": 3})),
        (None, None, true)
    );
    assert_eq!(
        read(json!({"rollover": 300, "creationOffset": null, "schedVer": 2})),
        (None, None, false)
    );
    assert_eq!(
        read(json!({"rollover": 0, "creationOffset": 60, "schedVer": 2})),
        (Some(0), Some(60), false)
    );
}

/// Hostile collections (SEC-IMPORT-HARDEN, audit F3). Module name is the gate G4 selector.
mod security {
    use std::sync::mpsc;
    use std::time::Duration;

    use super::*;
    use crate::error::AppErrorKind;
    use crate::progress::{CancellationToken, JobContext};

    const HANG: Duration = Duration::from_secs(10);

    /// A copy of `package`'s collection, edited by `sql`.
    fn edited(package: &str, sql: &str) -> (TestDir, PathBuf) {
        let mut reader = PackageReader::open(&fixture(package)).unwrap();
        let temp = reader.extract_collection().unwrap();
        let dir = TestDir::new();
        let path = dir.file("hostile.anki2");
        std::fs::copy(temp.path(), &path).unwrap();
        let db = Connection::open(&path).unwrap();
        db.execute_batch(sql).unwrap();
        drop(db);
        (dir, path)
    }

    /// Reads `path` on another thread; `None` if it is still running after [`HANG`].
    fn read_or_hang(path: PathBuf, job: JobContext) -> Option<Result<ImportSet>> {
        read_within(path, job, HANG)
    }

    /// Like [`read_or_hang`], with its own limit.
    fn read_within(path: PathBuf, job: JobContext, limit: Duration) -> Option<Result<ImportSet>> {
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(ImportSet::read_collection_file(&path, &job));
        });
        rx.recv_timeout(limit).ok()
    }

    fn reason(err: &AppError) -> String {
        err.details.as_ref().unwrap()["reason"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    #[test]
    fn a_collection_table_that_is_a_view_is_refused_before_any_query() {
        // T3: an endless recursive view in place of `notes`; reading it today never ends.
        let (_dir, path) = edited(
            "legacy.apkg",
            "DROP TABLE notes; CREATE VIEW notes AS WITH RECURSIVE r(x) AS \
             (SELECT 1 UNION ALL SELECT x + 1 FROM r) SELECT x AS id, '' AS guid, 0 AS mid, \
             0 AS mod, 0 AS usn, '' AS tags, '' AS flds, '' AS sfld, 0 AS csum FROM r;",
        );
        let err = read_or_hang(path, JobContext::none())
            .expect("reading a recursive view hung")
            .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::ImportFailed, "{err:?}");
        assert_eq!(reason(&err), "corrupt");
        assert!(err.message.contains("notes is not a table"), "{err:?}");
    }

    #[test]
    fn a_collection_table_that_is_virtual_is_refused() {
        let (_dir, path) = edited(
            "latest.apkg",
            "DROP TABLE cards; CREATE VIRTUAL TABLE cards USING fts5(x);",
        );
        let err = read_or_hang(path, JobContext::none())
            .expect("reading hung")
            .unwrap_err();
        assert_eq!(reason(&err), "corrupt");
        assert!(err.message.contains("cards is not a table"), "{err:?}");
    }

    /// The endless view T3 uses, as SQL creating it under the name `notes`.
    const ENDLESS_NOTES_VIEW: &str = "DROP TABLE notes; CREATE VIEW notes AS WITH RECURSIVE \
        r(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM r) SELECT x AS id, '' AS guid, 0 AS mid, \
        0 AS mod, 0 AS usn, '' AS tags, '' AS flds, '' AS sfld, 0 AS csum FROM r;";

    /// Reads `sql`-edited `package` and expects a refusal containing `expected`, never a hang. With
    /// `schema_check`, SQLite's own schema check may refuse it first ("malformed database
    /// schema", SQLite 3.54 compares a row's `type` and `name` with its parsed `sql`); either
    /// refusal is `corrupt`.
    fn assert_refused_or(package: &str, sql: &str, expected: &str, schema_check: bool) {
        let (_dir, path) = edited(package, sql);
        let err = read_or_hang(path, JobContext::none())
            .unwrap_or_else(|| panic!("reading hung ({expected})"))
            .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::ImportFailed, "{err:?}");
        assert_eq!(reason(&err), "corrupt");
        let ours = err.message.contains(expected);
        let sqlite = schema_check && err.message.contains("malformed database schema");
        assert!(ours || sqlite, "{err:?}");
    }

    #[test]
    fn a_view_whose_schema_row_claims_to_be_a_table_is_refused() {
        // SQLite builds its schema from the `sql` text, not the row's `type` column.
        assert_refused_or(
            "legacy.apkg",
            &format!(
                "{ENDLESS_NOTES_VIEW} PRAGMA writable_schema = ON; \
                 UPDATE sqlite_master SET type = 'table' WHERE name = 'notes'; \
                 PRAGMA writable_schema = OFF;"
            ),
            "notes is not a table",
            true,
        );
    }

    #[test]
    fn a_view_whose_schema_row_is_renamed_is_refused() {
        // Nor from the row's `name`: the view is still `notes`.
        assert_refused_or(
            "legacy.apkg",
            &format!(
                "{ENDLESS_NOTES_VIEW} PRAGMA writable_schema = ON; \
                 UPDATE sqlite_master SET name = 'innocent', tbl_name = 'innocent' \
                 WHERE name = 'notes'; PRAGMA writable_schema = OFF;"
            ),
            "notes is not a table",
            true,
        );
    }

    #[test]
    fn a_virtual_table_hidden_behind_a_comment_is_refused() {
        // SQLite accepts this row, so only our check can refuse it.
        assert_refused_or(
            "latest.apkg",
            "DROP TABLE cards; CREATE VIRTUAL TABLE cards USING fts5(x); \
             PRAGMA writable_schema = ON; \
             UPDATE sqlite_master SET sql = 'CREATE /**/ VIRTUAL TABLE cards USING fts5(x)' \
             WHERE name = 'cards'; PRAGMA writable_schema = OFF;",
            "cards is not a table",
            false,
        );
    }

    /// The legacy fixture plus objects outside the 12 read tables: a virtual table of a module
    /// this build lacks, an fts5 table with a damaged `_config`, and 40000 views (written as
    /// schema rows, which takes milliseconds; `CREATE VIEW` one by one takes minutes).
    fn many_foreign_objects() -> String {
        let mut sql = String::from(
            "PRAGMA writable_schema = ON; \
             INSERT INTO sqlite_master (type, name, tbl_name, rootpage, sql) VALUES \
             ('table', 'alien', 'alien', 0, 'CREATE VIRTUAL TABLE alien USING nosuchmodule(x)'); \
             PRAGMA writable_schema = OFF; \
             CREATE VIRTUAL TABLE evil USING fts5(x); \
             UPDATE evil_config SET v = 999 WHERE k = 'version';",
        );
        sql.push_str(
            "PRAGMA writable_schema = ON; \
             INSERT INTO sqlite_master (type, name, tbl_name, rootpage, sql) \
             WITH RECURSIVE r(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM r WHERE i + 1 < 40000) \
             SELECT 'view', 'extra_' || i, 'extra_' || i, 0, \
             'CREATE VIEW extra_' || i || ' AS SELECT * FROM notes' FROM r; \
             PRAGMA writable_schema = OFF;",
        );
        sql
    }

    #[test]
    fn objects_outside_the_read_tables_do_not_change_the_read() {
        // Round 2 (b): only the 12 read tables are looked at, so a valid package with these
        // objects reads as before, and quickly. On 270ba3aa `pragma_table_list` prepared every
        // view and connected every virtual table first (worse than quadratic: ~18 s for 20000
        // views with an optimised SQLite, 4x that for 40000), so this hung past the limit. It
        // ignores those prepare errors (sqlite3.c:146620-146623), so the broken virtual tables
        // never surfaced there. Loading 40000 schema rows alone takes ~1.4 s optimised, so the
        // limit leaves room for a debug build on a loaded machine.
        let (_dir, path) = edited("legacy.apkg", &many_foreign_objects());
        let set = read_within(path, JobContext::none(), Duration::from_secs(30))
            .expect("reading hung")
            .unwrap();
        let mut reader = PackageReader::open(&fixture("legacy.apkg")).unwrap();
        let clean = ImportSet::read_package(&mut reader, &JobContext::none()).unwrap();
        assert_eq!(set.notes, clean.notes);
        assert_eq!(set.cards, clean.cards);
    }

    #[test]
    fn objects_outside_the_read_tables_cannot_stall_a_cancelled_read() {
        // Round 2 (b), pin: a cancel stops the read promptly. (SQLite 3.54 also runs the
        // progress handler while parsing, sqlite3.c:37053, so this held on 270ba3aa too; the
        // plain read above is the red one.)
        let (_dir, path) = edited("legacy.apkg", &many_foreign_objects());
        let token = CancellationToken::new();
        let job = JobContext::new(token.clone(), |_| {});
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(ImportSet::read_collection_file(&path, &job));
        });
        std::thread::sleep(Duration::from_millis(200));
        token.cancel();
        let result = rx
            .recv_timeout(Duration::from_secs(20))
            .expect("the cancelled read was still running after 20 s");
        if let Err(err) = result {
            assert_eq!(err.kind, AppErrorKind::Interrupted, "{err:?}");
        }
    }

    #[test]
    fn a_read_table_with_a_generated_column_is_refused() {
        // Round 2 (c): a generated `flds` can build any value per row (e.g. 1 GB with printf)
        // while it is still a plain `table`.
        assert_refused_or(
            "legacy.apkg",
            "CREATE TABLE notes2 AS SELECT * FROM notes; DROP TABLE notes; \
             CREATE TABLE notes (id integer PRIMARY KEY, guid text NOT NULL, mid integer NOT NULL, \
             mod integer NOT NULL, usn integer NOT NULL, tags text NOT NULL, \
             flds text AS (printf('%.*c', 16, 'x')), sfld integer NOT NULL, \
             csum integer NOT NULL, flags integer NOT NULL, data text NOT NULL); \
             INSERT INTO notes (id, guid, mid, mod, usn, tags, sfld, csum, flags, data) \
             SELECT id, guid, mid, mod, usn, tags, sfld, csum, flags, data FROM notes2; \
             DROP TABLE notes2;",
            "notes has generated columns",
            false,
        );
    }

    #[test]
    fn cancelling_the_job_stops_a_running_foreign_query() {
        // T4: the progress handler turns a cancel into SQLITE_INTERRUPT, reported as Interrupted.
        let (_dir, path) = edited("legacy.apkg", "");
        let token = CancellationToken::new();
        let job = JobContext::new(token.clone(), |_| {});
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let result = open_foreign(&path, &job).and_then(|db| {
                db.query_row(
                    "WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM r) \
                     SELECT count(*) FROM r",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .map_err(|err| cancelled_or(sql(err), &job))
            });
            let _ = tx.send(result);
        });
        std::thread::sleep(Duration::from_millis(200));
        token.cancel();
        let err = rx
            .recv_timeout(HANG)
            .expect("the cancelled query kept running")
            .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Interrupted, "{err:?}");
    }

    #[test]
    fn a_cancelled_job_reads_nothing_and_is_not_corrupt() {
        let token = CancellationToken::new();
        token.cancel();
        let job = JobContext::new(token, |_| {});
        let mut reader = PackageReader::open(&fixture("legacy.apkg")).unwrap();
        let err = ImportSet::read_package(&mut reader, &job).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Interrupted, "{err:?}");
    }

    #[test]
    fn a_live_job_reads_a_valid_package_as_before() {
        let job = JobContext::new(CancellationToken::new(), |_| {});
        for name in ["legacy.apkg", "latest.apkg"] {
            let mut reader = PackageReader::open(&fixture(name)).unwrap();
            let with_job = ImportSet::read_package(&mut reader, &job).unwrap();
            let mut reader = PackageReader::open(&fixture(name)).unwrap();
            let without = ImportSet::read_package(&mut reader, &JobContext::none()).unwrap();
            assert_eq!(with_job, without, "{name}");
        }
    }
}
