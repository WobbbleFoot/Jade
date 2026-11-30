//! `csv_guid` (CSV-GUID-PARITY): one CSV row with a guid imported into the same target collection
//! with each duplicate option, through athena-core's public CSV import API, compared with what
//! the official `anki` 26.09.4 logged and left behind (`tools/parity/gen_csv_guid.py`).
//!
//! Anki picks the matching key by the guid cell: a non-empty guid is looked up by guid only (an
//! unknown one is added as new), the first field is used only for an empty guid
//! (`rslib/src/import_export/text/import.rs:318-335`). The same fixture is also replayed by the
//! unit test `csv_guid_matches_real_anki` in athena-core (`import_export/text/tests.rs`); the
//! target builder and snapshot are duplicated there on purpose (core tests cannot use testkit).

use std::path::PathBuf;

use athena_core::collection::Collection;
use athena_core::ids::DeckId;
use athena_core::import_export::CsvDupeResolution;
use athena_core::notetype::{
    CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig, NotetypeKind,
};
use athena_core::ops::Op;
use athena_core::progress::JobContext;
use athena_core::search::SearchOrder;
use athena_core::time::FixedClock;
use serde_json::{Value, json};

use crate::support::{NOW, Report, basic_notetype, collection, diff, load};

/// The importer runs this long after the target notes were added, so a note it wrote has a
/// different mtime (real Anki's clock is far from the old mtime the generator stamps).
const LATER_SECS: i64 = 1000;

fn cloze_notetype(col: &mut Collection) {
    let mut nt = Notetype {
        name: "Cloze".into(),
        config: NotetypeConfig {
            kind: NotetypeKind::Cloze,
            ..NotetypeConfig::default()
        },
        fields: ["Text", "Back Extra"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            config: CardTemplateConfig {
                q_format: "{{cloze:Text}}".into(),
                a_format: "{{FrontSide}}".into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
}

/// The target of `gen_csv_guid.py`: four notes with chosen guids in the default deck.
fn target(clock: &FixedClock) -> Collection {
    let mut col = collection(clock, false);
    basic_notetype(&mut col);
    cloze_notetype(&mut col);
    for (guid, notetype, fields) in [
        ("g_known", "Basic", ["q1", "a1"]),
        ("g_same", "Basic", ["q3", "a3"]),
        ("g_other", "Cloze", ["{{c1::q2}}", "x"]),
        ("g_ff", "Basic", ["qff", "aff"]),
    ] {
        let nt = col.get_notetype_by_name(notetype).unwrap().unwrap();
        let mut note = col.new_note(nt.id).unwrap();
        note.guid = guid.to_owned();
        note.fields = fields.map(str::to_owned).to_vec();
        col.add_note(&mut note, DeckId(1)).unwrap();
    }
    col
}

fn previews(log: &[athena_core::import_export::LogNote]) -> Value {
    Value::Array(log.iter().map(|n| json!(n.preview)).collect())
}

/// Notes as the fixture records them: guid ("*" when not one we chose), note type, fields, tags,
/// and whether the importer wrote the note.
fn snapshot(col: &mut Collection, allowed: &[&str], added_at: i64) -> Value {
    let mut ids = col.search_notes("", SearchOrder::None).unwrap();
    ids.sort_by_key(|id| id.0);
    let notes = ids.into_iter().map(|id| {
        let n = col.get_note(id).unwrap().unwrap();
        let guid = if allowed.contains(&n.guid.as_str()) {
            n.guid.as_str()
        } else {
            "*"
        };
        json!({
            "guid": guid,
            "notetype": col.get_notetype(n.notetype_id).unwrap().unwrap().name,
            "fields": n.fields,
            "tags": n.tags.join(" "),
            "modChanged": n.mtime.0 != added_at,
        })
    });
    Value::Array(notes.collect())
}

pub fn csv_guid() {
    let fixture = load("csv_guid");
    let header = fixture["header"].as_str().unwrap();
    let known = ["g_known", "g_same", "g_other", "g_ff"];
    let mut report = Report::default();
    for (name, case) in fixture["cases"].as_object().unwrap() {
        let row: Vec<&str> = case["row"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        let mut allowed = known.to_vec();
        allowed.push(row[0]);
        for (option, resolution) in [
            ("update", CsvDupeResolution::Update),
            ("preserve", CsvDupeResolution::Preserve),
            ("duplicate", CsvDupeResolution::Duplicate),
        ] {
            let clock = FixedClock::at_secs(NOW);
            let mut col = target(&clock);
            clock.advance_secs(LATER_SECS);
            let path: PathBuf = std::env::temp_dir().join(format!(
                "athena-parity-csv-guid-{}-{name}-{option}.tsv",
                std::process::id()
            ));
            std::fs::write(&path, format!("{header}{}\n", row.join("\t"))).unwrap();
            let mut meta = col.get_csv_metadata(&path, None, None).unwrap();
            meta.dupe_resolution = resolution;
            let out = col.import_csv(&path, meta, &JobContext::none());
            let _ = std::fs::remove_file(&path);
            let log = out.unwrap().output;
            let ours = json!({
                "new": previews(&log.new),
                "updated": previews(&log.updated),
                "duplicate": previews(&log.duplicate),
                "conflicting": previews(&log.conflicting),
                "firstFieldMatch": previews(&log.first_field_match),
                "notes": snapshot(&mut col, &allowed, NOW),
            });
            report.scenario(
                &format!("{name}/{option}"),
                diff(&ours, &case["options"][option], 0.0),
            );
        }
    }
    report.finish("csv_guid");
}
