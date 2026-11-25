//! Collection rows as they travel on the wire (SYNC_PROTOCOL §4.4).
//!
//! Each row mirrors one row of our schema-18 tables (ARCHITECTURE ADR-0002) with readable field
//! names. Integer enums (`ctype`, `queue`, revlog `kind`) keep their database values, so mapping a
//! row to or from storage is mechanical. JSON config blobs (stored as JSON per ADR-0002) travel
//! as JSON values; their inner shape belongs to `athena-core` and is not part of this crate's
//! schema snapshot.
//!
//! Derived columns (note `sfld` and `csum`) are not sent: the receiver recomputes them from the
//! fields and the notetype.
//!
//! `usn` semantics: client → server rows carry `-1` (pending); server → client rows carry the
//! server's usn, which the client stores as is. The server stamps the rows it receives with the
//! usn the sync will commit at `finish`.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Most rows of one table in a single [`crate::Chunk`] (SYNC_PROTOCOL §4.2 step 4).
pub const MAX_CHUNK_ROWS: usize = 500;

/// A row of the `cards` table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct CardRow {
    pub id: i64,
    pub note_id: i64,
    pub deck_id: i64,
    /// Template index (`ord`); for cloze notetypes, the cloze number minus one.
    pub template_idx: u16,
    /// Last modified, Unix seconds (`mod`).
    pub mtime: i64,
    pub usn: i32,
    /// Card type (`type`): 0 new, 1 learn, 2 review, 3 relearn.
    pub ctype: u8,
    /// Queue: -3 manually buried, -2 sibling buried, -1 suspended, 0 new, 1 learn, 2 review,
    /// 3 day learn, 4 preview.
    pub queue: i8,
    pub due: i32,
    /// `ivl`, in days.
    pub interval: u32,
    /// `factor`, permille.
    pub ease_factor: u16,
    pub reps: u32,
    pub lapses: u32,
    /// `left` (remaining steps, encoded as in Anki).
    pub remaining_steps: u32,
    /// `odue`.
    pub original_due: i32,
    /// `odid` (0 when not in a filtered deck).
    pub original_deck_id: i64,
    pub flags: u8,
    /// The `data` column, verbatim (a JSON object as text, or empty).
    pub data: String,
}

/// A row of the `notes` table, minus the derived `sfld`/`csum` columns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct NoteRow {
    pub id: i64,
    pub guid: String,
    pub notetype_id: i64,
    /// Last modified, Unix seconds (`mod`).
    pub mtime: i64,
    pub usn: i32,
    /// Tags, without the padding spaces used in storage.
    pub tags: Vec<String>,
    /// Field contents in notetype order (`flds` split on `\x1f`).
    pub fields: Vec<String>,
}

/// A row of the `revlog` table. Append-only: the receiver inserts it or ignores it if the id
/// exists (SYNC_PROTOCOL §4.2 step 4).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct RevlogRow {
    /// Review time in Unix milliseconds.
    pub id: i64,
    pub card_id: i64,
    pub usn: i32,
    /// `ease`: answer button 1–4, or 0 for manual entries.
    pub button_chosen: u8,
    /// `ivl`: days, or negative seconds.
    pub interval: i32,
    /// `lastIvl`: days, or negative seconds.
    pub last_interval: i32,
    /// `factor`: ease permille (SM-2) or difficulty (FSRS).
    pub ease_factor: u32,
    /// `time`: answer time in milliseconds.
    pub taken_millis: u32,
    /// `type`: 0 learn, 1 review, 2 relearn, 3 filtered, 4 manual, 5 rescheduled.
    pub kind: u8,
}

/// A row of the `decks` table.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct DeckRow {
    pub id: i64,
    /// Native name: components separated by `\x1f`.
    pub name: String,
    /// Last modified, Unix seconds (`mtime_secs`).
    pub mtime: i64,
    pub usn: i32,
    /// The `common` JSON blob.
    pub common: serde_json::Value,
    /// The `kind` JSON blob (normal or filtered deck).
    pub kind: serde_json::Value,
}

/// A row of the `deck_config` table.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct DeckConfigRow {
    pub id: i64,
    pub name: String,
    /// Last modified, Unix seconds (`mtime_secs`).
    pub mtime: i64,
    pub usn: i32,
    /// The `config` JSON blob.
    pub config: serde_json::Value,
}

/// A notetype with its fields and templates (`notetypes`, `fields`, `templates` tables).
///
/// Field and template lists are sent whole. Adding, removing or reordering them is a schema
/// change, which forces a full sync, so an incremental sync only ever renames or reconfigures.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct NotetypeRow {
    pub id: i64,
    pub name: String,
    /// Last modified, Unix seconds (`mtime_secs`).
    pub mtime: i64,
    pub usn: i32,
    /// The `config` JSON blob.
    pub config: serde_json::Value,
    pub fields: Vec<NotetypeFieldRow>,
    pub templates: Vec<NotetypeTemplateRow>,
}

/// A row of the `fields` table (its notetype id is implied).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct NotetypeFieldRow {
    pub ord: u32,
    pub name: String,
    /// The `config` JSON blob.
    pub config: serde_json::Value,
}

/// A row of the `templates` table (its notetype id is implied).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct NotetypeTemplateRow {
    pub ord: u32,
    pub name: String,
    /// Last modified, Unix seconds (`mtime_secs`).
    pub mtime: i64,
    pub usn: i32,
    /// The `config` JSON blob.
    pub config: serde_json::Value,
}

/// A row of the `config` table.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ConfigRow {
    pub key: String,
    /// Last modified, Unix seconds (`mtime_secs`).
    pub mtime: i64,
    pub usn: i32,
    /// The `val` JSON blob.
    pub value: serde_json::Value,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn card() -> CardRow {
        CardRow {
            id: 1_700_000_000_000,
            note_id: 1_699_999_999_999,
            deck_id: 1,
            template_idx: 0,
            mtime: 1_700_000_000,
            usn: -1,
            ctype: 2,
            queue: -1,
            due: 19_000,
            interval: 12,
            ease_factor: 2_500,
            reps: 7,
            lapses: 1,
            remaining_steps: 0,
            original_due: 0,
            original_deck_id: 0,
            flags: 0,
            data: String::new(),
        }
    }

    #[test]
    fn card_row_wire_shape_keeps_db_enum_values() {
        // ADR-0002: queue/type keep their schema-18 integers (negative queue = suspended).
        let value = serde_json::to_value(card()).unwrap();
        assert_eq!(value["queue"], json!(-1));
        assert_eq!(value["ctype"], json!(2));
        assert_eq!(value["usn"], json!(-1));
        let back: CardRow = serde_json::from_value(value).unwrap();
        assert_eq!(back, card());
    }

    #[test]
    fn negative_interval_means_seconds() {
        // ANALYSIS §25 item 28: revlog ivl < 0 is seconds; must survive the wire unchanged.
        let row = RevlogRow {
            id: 1,
            card_id: 2,
            usn: -1,
            button_chosen: 1,
            interval: -600,
            last_interval: -60,
            ease_factor: 0,
            taken_millis: 4_000,
            kind: 0,
        };
        let back: RevlogRow = serde_json::from_str(&serde_json::to_string(&row).unwrap()).unwrap();
        assert_eq!(back, row);
    }

    #[test]
    fn note_row_has_no_derived_columns() {
        let note = NoteRow {
            id: 1,
            guid: "abc".into(),
            notetype_id: 2,
            mtime: 3,
            usn: -1,
            tags: vec!["leech".into()],
            fields: vec!["front".into(), "back\u{1f}x".into()],
        };
        let value = serde_json::to_value(&note).unwrap();
        let keys: Vec<&str> = value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert!(!keys.contains(&"sort_field") && !keys.contains(&"checksum"));
        assert_eq!(serde_json::from_value::<NoteRow>(value).unwrap(), note);
    }

    #[test]
    fn deck_names_keep_unit_separator() {
        // ANALYSIS §25 item 25: native deck names use \x1f.
        let deck = DeckRow {
            id: 5,
            name: "Parent\u{1f}Child".into(),
            mtime: 1,
            usn: 4,
            common: json!({"studyCollapsed": false}),
            kind: json!({"normal": {"configId": 1}}),
        };
        let text = serde_json::to_string(&deck).unwrap();
        assert!(text.contains(r#""Parent\u001fChild""#), "{text}");
        assert_eq!(serde_json::from_str::<DeckRow>(&text).unwrap(), deck);
    }
}
