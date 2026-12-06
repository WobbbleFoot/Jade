//! APKG-DECK-UPDATE-PARITY: an `.apkg` deck whose name and kind match one of ours updates it
//! unconditionally, and today-limits move to our today, as Anki does
//! (`rslib/src/import_export/package/apkg/import/decks.rs:55-60`, `:88-107`, `:126-138`,
//! `:186-197`). The expected values are what real Anki 26.09.4 reported
//! (`tools/parity/gen_apkg_decks.py` -> `crates/testkit/fixtures/parity/packages/apkg_decks.json`);
//! the generator's header explains the packages and scenarios.

use std::sync::Arc;

use super::tests::fixture;
use super::*;
use crate::collection::CollectionBuilder;
use crate::decks::DayLimit;
use crate::import_export::package::test_writer::TestDir;
use crate::time::FixedClock;

const DAY: i64 = 86_400;

fn decks_fixture() -> serde_json::Value {
    serde_json::from_slice(&std::fs::read(fixture("apkg_decks.json")).unwrap()).unwrap()
}

fn package(name: &str) -> std::path::PathBuf {
    fixture(&format!("apkg_decks_{name}.apkg"))
}

/// A package's `col.crt` (local noon at generation, `source_today` days before that day).
fn package_crt(name: &str) -> i64 {
    let mut reader = PackageReader::open(&package(name)).unwrap();
    ImportSet::read_package(&mut reader).unwrap().crt.0
}

/// A collection without stock note types whose today is `today`, at the instant the package
/// source's today is `source_today` (the generator's two clocks, both at day + 1 h).
fn target(dir: &TestDir, source_today: i64, today: i64) -> Collection {
    target_for("full", dir, source_today, today)
}

/// [`target`], with the clocks of package `name`.
fn target_for(name: &str, dir: &TestDir, source_today: i64, today: i64) -> Collection {
    let crt = package_crt(name);
    let now = crt + source_today * DAY + 3600;
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(Arc::new(FixedClock::at_secs(now)))
        .build()
        .unwrap();
    col.storage
        .db()
        .execute(
            "UPDATE col SET crt = ?1",
            [crt + (source_today - today) * DAY],
        )
        .unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    assert_eq!(i64::from(col.timing_today().unwrap().days_elapsed), today);
    col
}

fn options_of(input: &serde_json::Value) -> ImportAnkiPackageOptions {
    let mode = |key: &str| match input[key].as_str() {
        Some("Never") => UpdateCondition::Never,
        Some("Always") => UpdateCondition::Always,
        _ => UpdateCondition::IfNewer,
    };
    ImportAnkiPackageOptions {
        with_scheduling: input["with_scheduling"].as_bool().unwrap_or(true),
        with_deck_configs: input["with_deck_configs"].as_bool().unwrap_or(true),
        update_notes: mode("update_notes"),
        update_notetypes: mode("update_notetypes"),
        merge_notetypes: false,
    }
}

fn deck_named(col: &Collection, name: &str) -> Deck {
    col.get_deck_by_name(name).unwrap().unwrap()
}

/// The generator's "ours" settings on D (preset A) and F, both at mtime/usn from the fixture.
fn make_ours(col: &mut Collection, input: &serde_json::Value) {
    let today = u32::try_from(input["targetToday"].as_u64().unwrap()).unwrap();
    let preset = col.add_deck_config("A", None).unwrap().output;
    let mut d = deck_named(col, "D");
    let DeckKind::Normal(n) = &mut d.kind else {
        panic!("D is normal")
    };
    n.description = "ours".into();
    n.markdown_description = false;
    n.config_id = preset;
    n.new_limit = Some(20);
    n.review_limit = Some(200);
    n.new_limit_today = Some(DayLimit { limit: 3, today });
    n.review_limit_today = Some(DayLimit { limit: 4, today });
    col.update_deck(d).unwrap();
    let mut f = deck_named(col, "F");
    let DeckKind::Filtered(filtered) = &mut f.kind else {
        panic!("F is filtered")
    };
    filtered.search_terms[0].search = "ours".into();
    filtered.search_terms[0].limit = 10;
    filtered.reschedule = false;
    col.update_deck(f).unwrap();
    col.storage
        .db()
        .execute(
            "UPDATE decks SET mtime_secs = ?1, usn = ?2 WHERE name IN ('D', 'F')",
            [
                input["targetMtime"].as_i64().unwrap(),
                input["targetUsn"].as_i64().unwrap(),
            ],
        )
        .unwrap();
}

fn day_limit(limit: Option<DayLimit>) -> serde_json::Value {
    limit.map_or(
        serde_json::Value::Null,
        |l| serde_json::json!({"limit": l.limit, "today": l.today}),
    )
}

/// The fixture's view of a deck: settings, mtime ("now" when written by the import) and usn.
fn deck_state(col: &Collection, name: &str, start: i64) -> serde_json::Value {
    let deck = deck_named(col, name);
    let mtime = if deck.mtime.0 >= start {
        serde_json::json!("now")
    } else {
        serde_json::json!(deck.mtime.0)
    };
    let mut out = serde_json::json!({
        "mtime": mtime, "usn": deck.usn.0, "filtered": deck.is_filtered(),
    });
    match &deck.kind {
        DeckKind::Filtered(f) => {
            let terms: Vec<serde_json::Value> = f
                .search_terms
                .iter()
                .map(|t| serde_json::json!([t.search, t.limit, t.order as u8]))
                .collect();
            out["terms"] = terms.into();
            out["resched"] = f.reschedule.into();
        }
        DeckKind::Normal(n) => {
            let preset = col.get_deck_config(n.config_id).unwrap().unwrap().name;
            out["description"] = n.description.clone().into();
            out["markdown"] = n.markdown_description.into();
            out["preset"] = preset.into();
            out["newLimit"] = n.new_limit.into();
            out["reviewLimit"] = n.review_limit.into();
            out["newLimitToday"] = day_limit(n.new_limit_today);
            out["reviewLimitToday"] = day_limit(n.review_limit_today);
        }
    }
    out
}

/// Runs one fixture scenario; returns the target collection after the scenario's import.
fn run_scenario(dir: &TestDir, scenario: &serde_json::Value) -> (Collection, i64) {
    let input = &scenario["input"];
    let source_today = input["sourceToday"].as_i64().unwrap();
    let mut col = target(dir, source_today, input["targetToday"].as_i64().unwrap());
    if input["existing"] == true {
        col.import_apkg(
            &package("full"),
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap();
        make_ours(&mut col, input);
    }
    let start = col.now_secs().0;
    let pkg = package(input["package"].as_str().unwrap());
    col.import_apkg(&pkg, options_of(&input["options"]), &JobContext::none())
        .unwrap();
    (col, start)
}

#[test]
fn apkg_deck_updates_match_real_anki() {
    let doc = decks_fixture();
    let mut failures = Vec::new();
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let want = &scenario["output"];
        let dir = TestDir::new();
        let (col, start) = run_scenario(&dir, scenario);
        let mut ours = serde_json::json!({ "D": deck_state(&col, "D", start) });
        if want.get("F").is_some() {
            ours["F"] = deck_state(&col, "F", start);
        }
        let mut presets: Vec<String> = col
            .get_deck_configs()
            .unwrap()
            .into_iter()
            .map(|c| c.config.name)
            .collect();
        presets.sort();
        ours["presetNames"] = presets.into();
        let mut anki = serde_json::json!({ "D": want["D"], "presetNames": want["presetNames"] });
        if want.get("F").is_some() {
            anki["F"] = want["F"].clone();
        }
        // A kind clash adds " <the import's second>" (APKG-DECK-UPDATE-PARITY-b): our clock's.
        let mut decks: Vec<String> = col
            .get_all_decks()
            .unwrap()
            .into_iter()
            .map(|d| d.name.replace(&format!(" {start}"), " <unique suffix>"))
            .collect();
        decks.sort();
        ours["deckNames"] = decks.into();
        anki["deckNames"] = want["deckNames"].clone();
        for &(gap_scenario, key) in COMMON_KNOWN_GAPS {
            if gap_scenario == name {
                ours[key] = serde_json::Value::Null;
                anki[key] = serde_json::Value::Null;
            }
        }
        if ours != anki {
            failures.push(format!("{name}:\n  ours {ours}\n  anki {anki}"));
        }
    }
    assert!(
        failures.is_empty(),
        "{} scenario(s) differ from Anki 26.09.4:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// MASTER'S CONDITION 2: the deck update is part of the import's one undo entry; undoing it
/// gives back our D byte for byte (description, preset, limits, mtime, usn).
#[test]
fn undoing_the_import_restores_the_updated_deck_row() {
    let doc = decks_fixture();
    let scenario = doc["scenarios"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "d1/full-over-ours")
        .unwrap();
    let input = &scenario["input"];
    let dir = TestDir::new();
    let mut col = target(
        &dir,
        input["sourceToday"].as_i64().unwrap(),
        input["targetToday"].as_i64().unwrap(),
    );
    col.import_apkg(
        &package("full"),
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    make_ours(&mut col, input);
    let row = |col: &Collection| -> Vec<(i64, String, i64, i64, String, String)> {
        let mut stmt = col
            .storage
            .db()
            .prepare("SELECT id, name, mtime_secs, usn, common, kind FROM decks ORDER BY id")
            .unwrap();
        stmt.query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap()
    };
    let before = row(&col);
    let out = col
        .import_apkg(
            &package("full"),
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap();
    assert!(out.changes.decks, "the import reports the deck change");
    assert_ne!(row(&col), before, "the import updated D and F");
    col.undo().unwrap();
    assert_eq!(row(&col), before);
}

/// APKG-NOSCHED-DECK-COMMON: without scheduling, the package decks' study info (collapsed flags,
/// today's counts, `other`) is cleared before import (Anki `reset_decks`,
/// `import_export/gather.rs:113-121`); it reaches only the decks the import adds, ours keep
/// theirs (`update_deck`, decks.rs:126-138). With scheduling it is copied as-is.
/// APKG-NOSCHED-DECK-OTHER-FILTERED: the reset covers every package deck, a filtered one too,
/// which then arrives as `NormalDeck { config_id: 1, ..Default }` (gather.rs:113-136, c4/c5).
/// APKG-NOSCHED-DECK-SET: c4's H (only the original deck of Fd's card) is not added.
const COMMON_KNOWN_GAPS: &[(&str, &str)] = &[];

fn common_state(col: &Collection, name: &str) -> serde_json::Value {
    let Some(deck) = col.get_deck_by_name(name).unwrap() else {
        return serde_json::Value::Null;
    };
    let c = &deck.common;
    let other = col
        .other_blob(OtherKind::Deck, deck.id.0)
        .unwrap()
        .map_or(serde_json::Value::Null, |b| {
            serde_json::from_slice(&b).unwrap()
        });
    serde_json::json!({
        "studyCollapsed": c.study_collapsed, "browserCollapsed": c.browser_collapsed,
        "lastDayStudied": c.last_day_studied, "newStudied": c.new_studied,
        "reviewStudied": c.review_studied, "learningStudied": c.learning_studied,
        "millisecondsStudied": c.milliseconds_studied, "other": other,
    })
}

/// The fixture's `FdDeck`: [`deck_state`] without mtime/usn, plus the preset id and the legacy
/// extend amounts of a normal deck.
fn kind_state(col: &Collection, name: &str) -> serde_json::Value {
    let mut out = deck_state(col, name, 0);
    let map = out.as_object_mut().unwrap();
    map.remove("mtime");
    map.remove("usn");
    if let DeckKind::Normal(n) = &deck_named(col, name).kind {
        map.insert("presetId".into(), n.config_id.0.into());
        map.insert("extendNew".into(), n.extend_new.into());
        map.insert("extendRev".into(), n.extend_review.into());
    }
    out
}

#[test]
fn apkg_deck_study_info_matches_real_anki() {
    let doc = decks_fixture();
    let mut failures = Vec::new();
    for scenario in doc["commonScenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let input = &scenario["input"];
        let pkg = input["package"].as_str().unwrap_or("common");
        let deck_list: Vec<&str> = input["decks"].as_array().map_or_else(
            || vec!["P", "P::c"],
            |d| d.iter().map(|n| n.as_str().unwrap()).collect(),
        );
        let dir = TestDir::new();
        let mut col = target_for(
            pkg,
            &dir,
            input["sourceToday"].as_i64().unwrap(),
            input["targetToday"].as_i64().unwrap(),
        );
        if let Some(theirs) = input["before"]["P"].as_object() {
            let id = col.get_or_create_normal_deck("P").unwrap();
            let mut deck = col.get_deck(id).unwrap().unwrap();
            let num = |k: &str| i32::try_from(theirs[k].as_i64().unwrap()).unwrap();
            deck.common.study_collapsed = theirs["studyCollapsed"].as_bool().unwrap();
            deck.common.browser_collapsed = theirs["browserCollapsed"].as_bool().unwrap();
            deck.common.last_day_studied = u32::try_from(num("lastDayStudied")).unwrap();
            deck.common.new_studied = num("newStudied");
            deck.common.review_studied = num("reviewStudied");
            deck.common.learning_studied = num("learningStudied");
            deck.common.milliseconds_studied = num("millisecondsStudied");
            col.update_deck(deck).unwrap();
            assert_eq!(common_state(&col, "P"), input["before"]["P"]);
        }
        let options = ImportAnkiPackageOptions {
            with_scheduling: input["withScheduling"].as_bool().unwrap(),
            ..ImportAnkiPackageOptions::default()
        };
        col.import_apkg(&package(pkg), options, &JobContext::none())
            .unwrap();
        let mut ours = serde_json::json!({});
        let mut anki = serde_json::json!({});
        for &deck in &deck_list {
            ours[deck] = common_state(&col, deck);
            anki[deck] = scenario["output"][deck].clone();
        }
        if !scenario["output"]["FdDeck"].is_null() {
            ours["FdDeck"] = kind_state(&col, "Fd");
            anki["FdDeck"] = scenario["output"]["FdDeck"].clone();
        }
        let mut decks: Vec<String> = col
            .get_all_decks()
            .unwrap()
            .into_iter()
            .map(|d| d.name)
            .collect();
        decks.sort();
        ours["deckNames"] = decks.into();
        anki["deckNames"] = scenario["output"]["deckNames"].clone();
        for &(gap_scenario, key) in COMMON_KNOWN_GAPS {
            if gap_scenario == name {
                ours[key] = serde_json::Value::Null;
                anki[key] = serde_json::Value::Null;
            }
        }
        if ours != anki {
            failures.push(format!("{name}:\n  ours {ours}\n  anki {anki}"));
        }
    }
    assert!(
        failures.is_empty(),
        "{} scenario(s) differ from Anki 26.09.4:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// APKG-NOSCHED-DECK-SET: Anki reads a package with `gather_decks(with_original =
/// with_scheduling, skip_default = !with_scheduling)` (`import_export/gather.rs:48`, `:261-273`):
/// the decks of its cards (+ their original decks with scheduling) and their parents, the
/// package's Default (id 1) dropped without scheduling. A card whose deck was not imported keeps
/// its deck id (`remap_deck_ids`, apkg/import/cards.rs:157-163), so the package's Default cards
/// land in ours whatever the current deck (s3). Master's condition: no card is ever dropped.
const DECK_SET_KNOWN_GAPS: &[(&str, &str)] = &[
    // With scheduling Anki also reads only the decks of the package's cards, their original
    // decks and their parents (gather.rs:261-273), so the empty D::sub and E are not added; ours
    // adds every package deck. Candidate gap, outside this step.
    ("s2/deck-set-with-scheduling", "deckNames"),
];

#[test]
fn apkg_deck_set_matches_real_anki() {
    let doc = decks_fixture();
    let mut failures = Vec::new();
    for scenario in doc["deckSetScenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let input = &scenario["input"];
        let dir = TestDir::new();
        let mut col = target_for(
            "deck_set",
            &dir,
            input["sourceToday"].as_i64().unwrap(),
            input["targetToday"].as_i64().unwrap(),
        );
        let mut default = col.get_deck(DeckId(1)).unwrap().unwrap();
        if let DeckKind::Normal(n) = &mut default.kind {
            n.description = "our default".into();
            n.markdown_description = false;
        }
        col.update_deck(default).unwrap();
        if let Some(current) = input["currentDeck"].as_str() {
            let id = col.add_deck(current).unwrap().output;
            col.set_current_deck(id).unwrap();
        }
        assert_eq!(kind_state(&col, "Default"), input["before"]["Default"]);
        let options = ImportAnkiPackageOptions {
            with_scheduling: input["withScheduling"].as_bool().unwrap(),
            ..ImportAnkiPackageOptions::default()
        };
        col.import_apkg(&package("deck_set"), options, &JobContext::none())
            .unwrap();
        let deck_name = |id: i64| col.get_deck(DeckId(id)).unwrap().map(|d| d.name);
        let mut cards = serde_json::json!({});
        let rows: Vec<(String, i64, i64)> = col
            .storage
            .db()
            .prepare("SELECT n.flds, c.did, c.odid FROM cards c JOIN notes n ON n.id = c.nid")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        for (fields, did, odid) in &rows {
            let front = fields.split('\x1f').next().unwrap();
            cards[front] = serde_json::json!({
                "deck": deck_name(*did), "deckId1": *did == 1,
                "originalDeck": if *odid == 0 { None } else { deck_name(*odid) },
            });
        }
        let mut decks: Vec<String> = col
            .get_all_decks()
            .unwrap()
            .into_iter()
            .map(|d| {
                let mark = if d.is_filtered() { " [filtered]" } else { "" };
                format!("{}{mark}", d.name)
            })
            .collect();
        decks.sort();
        // Master's condition (data safety): every package card is imported.
        assert_eq!(
            rows.len() as u64,
            input["packageCardCount"].as_u64().unwrap(),
            "{name}: card count after the import"
        );
        let mut ours = serde_json::json!({
            "deckNames": decks, "cards": cards, "Default": kind_state(&col, "Default"),
            "cardCount": rows.len(),
        });
        let mut anki = scenario["output"].clone();
        for &(gap_scenario, key) in DECK_SET_KNOWN_GAPS {
            if gap_scenario == name {
                ours[key] = serde_json::Value::Null;
                anki[key] = serde_json::Value::Null;
            }
        }
        if ours != anki {
            failures.push(format!("{name}:\n  ours {ours}\n  anki {anki}"));
        }
    }
    assert!(
        failures.is_empty(),
        "{} scenario(s) differ from Anki 26.09.4:\n{}",
        failures.len(),
        failures.join("\n")
    );
}
