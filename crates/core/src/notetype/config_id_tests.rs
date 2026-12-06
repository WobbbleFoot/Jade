//! CCR-FIELD-ID: field/template `config.id` (Anki's random i64, fields.rs:41, templates.rs:96).
//! Stored and sent over IPC as a decimal string; read from a number or a string; assigned by
//! the core only.

use super::stock::stock_notetype;
use super::*;
use crate::time::FixedClock;

/// Above 2^53: a JS number would round it.
const BIG: i64 = 9_007_199_254_740_993;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap()
}

#[test]
fn the_id_is_written_as_a_string_and_read_from_a_string_or_a_number() {
    let config = NoteFieldConfig {
        id: Some(BIG),
        ..NoteFieldConfig::default()
    };
    let json = serde_json::to_value(&config).unwrap();
    assert_eq!(json["id"], serde_json::json!("9007199254740993"));
    let back: NoteFieldConfig = serde_json::from_value(json).unwrap();
    assert_eq!(back.id, Some(BIG));

    let from_number: CardTemplateConfig =
        serde_json::from_str(r#"{"qFormat":"","aFormat":"","qFormatBrowser":"","aFormatBrowser":"","targetDeckId":null,"browserFontName":"","browserFontSize":0,"id":-42}"#)
            .unwrap();
    assert_eq!(from_number.id, Some(-42));
    let from_string: CardTemplateConfig =
        serde_json::from_str(r#"{"qFormat":"","aFormat":"","qFormatBrowser":"","aFormatBrowser":"","targetDeckId":null,"browserFontName":"","browserFontSize":0,"id":"9007199254740993"}"#)
            .unwrap();
    assert_eq!(from_string.id, Some(BIG));
    let from_null: CardTemplateConfig =
        serde_json::from_str(r#"{"qFormat":"","aFormat":"","qFormatBrowser":"","aFormatBrowser":"","targetDeckId":null,"browserFontName":"","browserFontSize":0,"id":null}"#)
            .unwrap();
    assert_eq!(from_null.id, None);
}

/// The IPC shape: a whole note type through serde JSON, as the Tauri layer sends it.
#[test]
fn an_id_above_2_pow_53_survives_the_ipc_round_trip() {
    let mut nt = stock_notetype(StockNotetypeKind::Basic);
    nt.fields[0].config.id = Some(BIG);
    nt.templates[0].config.id = Some(-BIG);
    let wire = serde_json::to_string(&nt).unwrap();
    let back: Notetype = serde_json::from_str(&wire).unwrap();
    assert_eq!(back.fields[0].config.id, Some(BIG));
    assert_eq!(back.templates[0].config.id, Some(-BIG));
}

/// A row saved before the id existed (no `id` key) loads with `None`, and saving it again
/// writes the same bytes.
#[test]
fn a_config_stored_before_the_id_loads_and_resaves_byte_identical() {
    let col = col();
    let ntid = col.get_notetype_names().unwrap()[0].id;
    let mut nt = col.get_notetype(ntid).unwrap().unwrap();
    for f in &mut nt.fields {
        f.config.id = None;
    }
    for t in &mut nt.templates {
        t.config.id = None;
    }
    col.storage.put_notetype(&nt).unwrap();
    let read = |col: &Collection| -> Vec<String> {
        let mut stmt = col
            .storage
            .db()
            .prepare(
                "SELECT config FROM fields WHERE ntid = ?1 UNION ALL \
                 SELECT config FROM templates WHERE ntid = ?1",
            )
            .unwrap();
        stmt.query_map([ntid.0], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    let before = read(&col);
    assert!(before.iter().all(|c| !c.contains("\"id\"")), "{before:?}");
    let loaded = col.get_notetype(ntid).unwrap().unwrap();
    assert!(loaded.fields.iter().all(|f| f.config.id.is_none()));
    col.storage.put_notetype(&loaded).unwrap();
    assert_eq!(read(&col), before);
}

#[test]
fn stock_note_types_give_every_field_and_template_an_id() {
    let col = col();
    for entry in col.get_notetype_names().unwrap() {
        let nt = col.get_notetype(entry.id).unwrap().unwrap();
        assert!(
            nt.fields.iter().all(|f| f.config.id.is_some()),
            "{}",
            nt.name
        );
        assert!(
            nt.templates.iter().all(|t| t.config.id.is_some()),
            "{}",
            nt.name
        );
    }
}

/// The editor sends a new field with `ord: None, id: None`; the core gives it an id. An existing
/// field keeps its stored id whatever the client sends; a client-made id on a new field is
/// replaced.
#[test]
fn ids_come_from_the_core_on_a_user_save() {
    let mut col = col();
    let ntid = col.get_notetype_names().unwrap()[0].id;
    let stored = col.get_notetype(ntid).unwrap().unwrap();
    let stored_ids: Vec<Option<i64>> = stored.fields.iter().map(|f| f.config.id).collect();

    let mut edited = stored.clone();
    edited.fields[0].config.id = Some(1);
    edited.fields.push(NoteField {
        ord: None,
        name: "Added".into(),
        config: NoteFieldConfig::default(),
    });
    edited.fields.push(NoteField {
        ord: None,
        name: "Forged".into(),
        config: NoteFieldConfig {
            id: stored_ids[1],
            ..NoteFieldConfig::default()
        },
    });
    col.update_notetype(edited).unwrap();

    let saved = col.get_notetype(ntid).unwrap().unwrap();
    let ids: Vec<Option<i64>> = saved.fields.iter().map(|f| f.config.id).collect();
    assert_eq!(ids[..stored_ids.len()], stored_ids[..]);
    let added = ids[stored_ids.len()];
    let forged = ids[stored_ids.len() + 1];
    assert!(added.is_some() && forged.is_some());
    assert_ne!(forged, stored_ids[1]);
    assert_ne!(added, forged);
}

/// A note type added as a user op gets core ids, not the client's.
#[test]
fn an_added_note_type_gets_core_ids() {
    let mut col = col();
    let mut nt = stock_notetype(StockNotetypeKind::Basic);
    nt.name = "Mine".into();
    for f in &mut nt.fields {
        f.config.id = Some(7);
    }
    let id = col.add_notetype(nt).unwrap().output;
    let saved = col.get_notetype(id).unwrap().unwrap();
    assert!(
        saved
            .fields
            .iter()
            .all(|f| f.config.id.is_some_and(|i| i != 7))
    );
    assert!(saved.templates.iter().all(|t| t.config.id.is_some()));
}

/// Round 1: a stored or sent id that is not an exact i64 reads as `None`; the note type still
/// loads (Anki's `default_on_invalid`, rslib/src/serde.rs:14-21).
#[test]
fn an_invalid_id_reads_as_none_instead_of_failing() {
    for bad in [
        r#""""#,
        r#""abc""#,
        "1.5",
        "true",
        "9223372036854775808",
        r#""9223372036854775808""#,
        "[]",
    ] {
        let json = format!(
            r#"{{"sticky":false,"rtl":false,"fontName":"","fontSize":0,"description":"","plainText":false,"collapsed":false,"excludeFromSearch":false,"preventDeletion":false,"tag":null,"id":{bad}}}"#
        );
        let config: NoteFieldConfig =
            serde_json::from_str(&json).unwrap_or_else(|e| panic!("{bad}: {e}"));
        assert_eq!(config.id, None, "{bad}");
    }
}

/// Round 1: a stored row with a bad id still loads (the whole note type stays readable).
#[test]
fn a_stored_bad_id_leaves_the_note_type_readable() {
    let col = col();
    let ntid = col.get_notetype_names().unwrap()[0].id;
    col.storage
        .db()
        .execute(
            "UPDATE fields SET config = json_set(config, '$.id', 1.5) WHERE ntid = ?1 AND ord = 0",
            [ntid.0],
        )
        .unwrap();
    let nt = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(nt.fields[0].config.id, None);
    assert!(nt.fields[1].config.id.is_some());
}

/// Round 1: swapping fields and templates on a user save moves each id with its item.
#[test]
fn ids_move_with_their_fields_and_templates_when_reordered() {
    let mut col = col();
    let ntid = col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .map(|e| col.get_notetype(e.id).unwrap().unwrap())
        .find(|nt| nt.templates.len() >= 2 && nt.fields.len() >= 2)
        .unwrap()
        .id;
    let stored = col.get_notetype(ntid).unwrap().unwrap();
    type NamedIds = Vec<(String, Option<i64>)>;
    let id_of = |nt: &Notetype| -> (NamedIds, NamedIds) {
        (
            nt.fields
                .iter()
                .map(|f| (f.name.clone(), f.config.id))
                .collect(),
            nt.templates
                .iter()
                .map(|t| (t.name.clone(), t.config.id))
                .collect(),
        )
    };
    let (fields_before, templates_before) = id_of(&stored);
    let mut edited = stored.clone();
    edited.fields.swap(0, 1);
    edited.templates.swap(0, 1);
    col.update_notetype(edited).unwrap();
    let saved = col.get_notetype(ntid).unwrap().unwrap();
    let (fields_after, templates_after) = id_of(&saved);
    assert_eq!(fields_after[0], fields_before[1]);
    assert_eq!(fields_after[1], fields_before[0]);
    assert_eq!(templates_after[0], templates_before[1]);
    assert_eq!(templates_after[1], templates_before[0]);
}
