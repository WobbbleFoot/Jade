//! `apkg_mtime`: what real Anki 26.09.4 does when an `.apkg` is imported over a note with the same
//! GUID (APKG-MTIME-PARITY, `tools/parity/gen_apkg_mtime.py`). The decision uses the two mtimes
//! only, never the content: IfNewer writes when `existing < incoming`, Always when
//! `existing != incoming`, Never never; a write stores the incoming mtime even for identical
//! content. The `usn` column can't be set through the public API, so the core test
//! `apkg_mtime_matches_real_anki` pins it; here the log, the note, the cards and the change flags
//! are compared.

use std::sync::Arc;

use athena_core::collection::Collection;
use athena_core::import_export::{ImportAnkiPackageOptions, UpdateCondition};
use athena_core::ops::OpChanges;
use athena_core::progress::JobContext;
use athena_core::search::SearchOrder;
use athena_core::time::FixedClock;
use serde_json::{Value, json};

use crate::packages::{SOURCE_CRT, Scratch, fresh_at, package_path};
use crate::support::{Report, diff, int, load, scenarios};

fn mode_of(name: &str) -> UpdateCondition {
    match name {
        "IfNewer" => UpdateCondition::IfNewer,
        "Always" => UpdateCondition::Always,
        "Never" => UpdateCondition::Never,
        other => panic!("unknown mode {other}"),
    }
}

/// The note, the cards and what the import returned, in the fixture's shape. `browser_sidebar` has
/// no counterpart in `OpChanges` (the sidebar is not a core concern): Anki leaves it false here.
fn outcome(
    col: &mut Collection,
    changes: &OpChanges,
    log: &athena_core::import_export::ImportLog,
) -> Value {
    let ids = col.search_notes("", SearchOrder::None).unwrap();
    assert_eq!(ids.len(), 1, "one note");
    let note = col.get_note(ids[0]).unwrap().unwrap();
    let mut tags = note.tags.clone();
    tags.sort();
    json!({
        "new": log.new.len(), "updated": log.updated.len(), "duplicate": log.duplicate.len(),
        "conflicting": log.conflicting.len(), "foundNotes": log.found_notes,
        "note": {"guid": note.guid, "fields": note.fields, "tags": tags, "mod": note.mtime.0},
        "cards": col.search_cards("", SearchOrder::None).unwrap().len(),
        "changes": {
            "card": changes.cards, "note": changes.notes, "deck": changes.decks,
            "tag": changes.tags, "notetype": changes.notetypes, "config": changes.config,
            "deck_config": changes.deck_config, "mtime": changes.mtime,
            "browser_table": changes.browser_table, "browser_sidebar": false,
            "note_text": changes.note_text, "study_queues": changes.study_queues,
        },
    })
}

fn import(col: &mut Collection, mode: UpdateCondition) -> Value {
    let options = ImportAnkiPackageOptions {
        update_notes: mode,
        ..ImportAnkiPackageOptions::default()
    };
    let out = col
        .import_apkg(
            &package_path("packages/apkg_mtime.apkg"),
            options,
            &JobContext::none(),
        )
        .unwrap();
    outcome(col, &out.changes, &out.output)
}

/// Edits the only note at the clock's time: afterwards its mtime is that time.
fn edit(col: &mut Collection, change: impl FnOnce(&mut athena_core::notes::Note)) {
    let id = col.search_notes("", SearchOrder::None).unwrap()[0];
    let mut note = col.get_note(id).unwrap().unwrap();
    change(&mut note);
    col.update_note(&mut note).unwrap();
}

fn replay(scenario: &Value, source_mtime: i64) -> Vec<String> {
    let input = &scenario["input"];
    let mode = mode_of(input["mode"].as_str().unwrap());
    let clock = Arc::new(FixedClock::at_secs(SOURCE_CRT + 6 * 3600));
    let dir = Scratch::new("apkg-mtime");
    let mut col = fresh_at(&dir, Arc::clone(&clock));
    import(&mut col, mode);
    if input["twice"] != json!(true) {
        // The target's note gets mtime S + offset: edit it away and back (an unchanged save is a
        // no-op), so the content is the package's unless the scenario asks for a difference.
        clock.set(
            athena_core::time::TimestampSecs(source_mtime + int(input, "targetMtimeOffset"))
                .as_millis(),
        );
        if input["differs"] == json!(true) {
            edit(&mut col, |n| n.fields[1] = "target back".into());
        } else if input["tagsOnly"] == json!(true) {
            edit(&mut col, |n| n.tags = vec!["beta".into()]);
        } else {
            edit(&mut col, |n| n.fields[1] = "away".into());
            edit(&mut col, |n| n.fields[1] = "back".into());
        }
    }
    let ours = import(&mut col, mode);
    let mut expected = scenario["output"].clone();
    // `usn` is pinned by the core test; the public API can't set it.
    expected["note"].as_object_mut().unwrap().remove("usn");
    diff(&ours, &expected, 1e-9)
}

pub fn apkg_mtime() {
    let fixture = load("apkg_mtime");
    let source_mtime = int(&fixture, "sourceMtime");
    let mut report = Report::default();
    for scenario in scenarios(&fixture) {
        let name = scenario["name"].as_str().unwrap();
        report.scenario(name, replay(scenario, source_mtime));
    }
    report.finish("apkg_mtime");
}
