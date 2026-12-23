//! `csv_first_field` (CSV-FIRST-FIELD-ADD): one CSV row whose first field is unmapped, past the
//! row's end, blank or HTML-only, imported with each duplicate option through jade-core's public
//! CSV import API, compared with what the official `anki` 26.09.4 logged and left behind
//! (`tools/parity/gen_csv_first_field.py`).
//!
//! Anki skips only a present, literally empty first cell (`rslib/src/import_export/text/
//! import.rs:251-254`, `:602-604`); every other row is looked up (`:318-335`) and else added with
//! card 0 (`notetype/cardgen.rs:96-117`). The unit test `csv_first_field_matches_real_anki` in
//! jade-core replays the same fixture (core tests cannot use testkit).

use jade_core::collection::Collection;
use jade_core::ids::DeckId;
use jade_core::import_export::CsvDupeResolution;
use jade_core::progress::JobContext;
use jade_core::search::SearchOrder;
use jade_core::time::FixedClock;
use serde_json::{Value, json};

use crate::support::{NOW, Report, collection, diff, load};

fn previews(log: &[jade_core::import_export::LogNote]) -> Value {
    Value::Array(log.iter().map(|n| json!(n.preview)).collect())
}

/// Notes as the fixture records them: guid ("*" when not one we chose), note type, fields, and
/// each card's ord and deck name.
fn snapshot(col: &mut Collection, allowed: &[&str]) -> Value {
    let mut ids = col.search_notes("", SearchOrder::None).unwrap();
    ids.sort_by_key(|id| id.0);
    let notes = ids.into_iter().map(|id| {
        let n = col.get_note(id).unwrap().unwrap();
        let mut cards = col.get_cards_of_note(id).unwrap();
        cards.sort_by_key(|c| c.template_idx);
        let cards: Vec<Value> = cards
            .iter()
            .map(|c| {
                json!([
                    c.template_idx,
                    col.get_deck(c.deck_id).unwrap().unwrap().name
                ])
            })
            .collect();
        let guid = if allowed.contains(&n.guid.as_str()) {
            n.guid.as_str()
        } else {
            "*"
        };
        json!({
            "guid": guid,
            "notetype": col.get_notetype(n.notetype_id).unwrap().unwrap().name,
            "fields": n.fields,
            "cards": cards,
        })
    });
    Value::Array(notes.collect())
}

/// Anki logs the stripped first field as is; Jade's log preview is that text on one trimmed line
/// (`preview_of`, jade-core text/mod.rs:100), so a blank first field previews as "". Compare on that.
fn trim_log_previews(anki: &Value) -> Value {
    let mut out = anki.clone();
    for (key, value) in out.as_object_mut().unwrap() {
        if key != "notes" {
            for v in value.as_array_mut().unwrap() {
                *v = json!(v.as_str().unwrap().trim());
            }
        }
    }
    out
}

pub fn csv_first_field() {
    let fixture = load("csv_first_field");
    let header = fixture["header"].as_str().unwrap();
    let mut report = Report::default();
    for (name, case) in fixture["cases"].as_object().unwrap() {
        let row: Vec<&str> = case["row"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        let columns: Vec<Option<u32>> = case["fieldColumns"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| Some(v.as_u64().unwrap() as u32).filter(|&c| c > 0))
            .collect();
        let html = if case["html"].as_bool().unwrap() {
            "true"
        } else {
            "false"
        };
        for (option, resolution) in [
            ("update", CsvDupeResolution::Update),
            ("preserve", CsvDupeResolution::Preserve),
            ("duplicate", CsvDupeResolution::Duplicate),
        ] {
            let clock = FixedClock::at_secs(NOW);
            let mut col = collection(&clock, false);
            let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
            let mut targets = vec![("g_known", vec!["q1".to_owned(), "a1".to_owned()])];
            if let Some(extra) = case["extra"].as_array() {
                let extra = extra.iter().map(|v| v.as_str().unwrap().to_owned());
                targets.push(("g_extra", extra.collect()));
            }
            for (guid, fields) in targets {
                let mut note = col.new_note(basic.id).unwrap();
                note.guid = guid.to_owned();
                note.fields = fields;
                col.add_note(&mut note, DeckId(1)).unwrap();
            }
            let path = std::env::temp_dir().join(format!(
                "jade-parity-csv-first-field-{}-{name}-{option}.tsv",
                std::process::id()
            ));
            let content = format!("{}{}\n", header.replace("{html}", html), row.join("\t"));
            std::fs::write(&path, content).unwrap();
            let mut meta = col.get_csv_metadata(&path, None, None, None).unwrap();
            meta.dupe_resolution = resolution;
            meta.field_columns = columns.clone();
            let out = col.import_csv(&path, meta, &JobContext::none());
            let _ = std::fs::remove_file(&path);
            let log = out.unwrap().output;
            let ours = json!({
                "new": previews(&log.new),
                "updated": previews(&log.updated),
                "duplicate": previews(&log.duplicate),
                "conflicting": previews(&log.conflicting),
                "firstFieldMatch": previews(&log.first_field_match),
                "emptyFirstField": previews(&log.empty_first_field),
                "notes": snapshot(&mut col, &["g_known", "g_extra", row[0]]),
            });
            report.scenario(
                &format!("{name}/{option}"),
                diff(&ours, &trim_log_previews(&case["options"][option]), 0.0),
            );
        }
    }
    report.finish("csv_first_field");
}
