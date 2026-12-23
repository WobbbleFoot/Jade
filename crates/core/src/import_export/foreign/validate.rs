//! Checks on everything read from a package (owner answers A-Q6, A-P08.02).
//!
//! - A-Q6: ids, mtimes and usns must fit in ±(2⁵³−1) so the UI (TS `number`) never loses
//!   precision. Anything outside fails the import with an error naming the object.
//! - A-P08.02: values the reader fixes (negative counters clamped to 0, fractional or
//!   out-of-range ones cut or replaced, Easy Days lists of the wrong length reset) are counted so
//!   the import summary can report them.

use rusqlite::Connection;

use super::{ImportSet, sql};
use crate::error::{AppError, Result};
use crate::import_export::ImportFixKind;

/// Largest integer a JS `number` holds exactly (2⁵³ − 1).
pub(crate) const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;

/// `ImportFailed` with `details: {reason: "idOutOfRange", object: "<kind> <id>"}` (CCR-17;
/// the UI reads this shape), plus `field` and `value` for diagnostics.
pub(crate) fn out_of_range(object: &str, field: &str, value: i64) -> AppError {
    AppError::import_failed(format!(
        "{object} has a {field} ({value}) outside the supported range ±{MAX_SAFE_INTEGER}"
    ))
    .with_details(serde_json::json!({
        "reason": "idOutOfRange",
        "object": object,
        "field": field,
        "value": value.to_string(),
    }))
}

/// A-Q6 on the raw rows, before anything is narrowed to the model's types (a usn beyond i32
/// would otherwise surface as a generic "corrupt" error).
pub(super) fn prescan(db: &Connection, ver: i64) -> Result<()> {
    let mut checks: Vec<(&str, &str, &[&str])> = vec![
        ("notes", "note", &["id", "mid", "mod", "usn"]),
        ("cards", "card", &["id", "nid", "did", "odid", "mod", "usn"]),
        ("revlog", "review log entry", &["id", "cid", "usn"]),
    ];
    if ver >= 18 {
        checks.extend([
            ("notetypes", "note type", &["id", "mtime_secs", "usn"][..]),
            ("decks", "deck", &["id", "mtime_secs", "usn"][..]),
            ("deck_config", "preset", &["id", "mtime_secs", "usn"][..]),
        ]);
    }
    for (table, label, columns) in checks {
        for column in columns {
            // A usn is an i32 in our model: anything wider is reported here as out of range
            // (A-FIX-IMPORT-2) instead of failing later as a generic `corrupt`.
            let (hi, lo) = if *column == "usn" {
                (i64::from(i32::MAX), i64::from(i32::MIN))
            } else {
                (MAX_SAFE_INTEGER, -MAX_SAFE_INTEGER)
            };
            let sql_text = format!(
                "SELECT id, {column} FROM {table} WHERE {column} > {hi} OR {column} < {lo} LIMIT 1"
            );
            let hit: Option<(i64, i64)> =
                rusqlite::OptionalExtension::optional(
                    db.query_row(&sql_text, [], |r| Ok((r.get(0)?, r.get(1)?))),
                )
                .map_err(sql)?;
            if let Some((id, value)) = hit {
                let field = match *column {
                    "mod" | "mtime_secs" => "mtime",
                    "mid" => "note type id",
                    "nid" => "note id",
                    "did" => "deck id",
                    "odid" => "original deck id",
                    "cid" => "card id",
                    other => other,
                };
                return Err(out_of_range(&format!("{label} {id}"), field, value));
            }
        }
    }
    Ok(())
}

/// `Err` if `value` is outside ±(2⁵³−1).
pub(crate) fn in_range(object: impl FnOnce() -> String, field: &str, value: i64) -> Result<()> {
    if (-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&value) {
        Ok(())
    } else {
        Err(out_of_range(&object(), field, value))
    }
}

/// A-Q6 over every id, mtime and usn in the set.
pub(super) fn check_ranges(set: &ImportSet) -> Result<()> {
    for nt in &set.notetypes {
        let what = || format!("note type {}", nt.id.0);
        in_range(what, "id", nt.id.0)?;
        in_range(what, "mtime", nt.mtime.0)?;
        in_range(what, "usn", nt.usn.0.into())?;
        if let Some(original) = nt.config.original_id {
            in_range(what, "original id", original.0)?;
        }
        for t in &nt.templates {
            in_range(what, "template mtime", t.mtime.0)?;
            in_range(what, "template usn", t.usn.0.into())?;
            if let Some(deck) = t.config.target_deck_id {
                in_range(what, "template deck id", deck.0)?;
            }
        }
    }
    for deck in &set.decks {
        let what = || format!("deck {}", deck.id.0);
        in_range(what, "id", deck.id.0)?;
        in_range(what, "mtime", deck.mtime.0)?;
        in_range(what, "usn", deck.usn.0.into())?;
        if let crate::decks::DeckKind::Normal(n) = &deck.kind {
            in_range(what, "preset id", n.config_id.0)?;
        }
    }
    for preset in &set.presets {
        let what = || format!("preset {}", preset.id.0);
        in_range(what, "id", preset.id.0)?;
        in_range(what, "mtime", preset.mtime.0)?;
        in_range(what, "usn", preset.usn.0.into())?;
    }
    for note in &set.notes {
        let what = || format!("note {}", note.id.0);
        in_range(what, "id", note.id.0)?;
        in_range(what, "note type id", note.notetype_id.0)?;
        in_range(what, "mtime", note.mtime.0)?;
        in_range(what, "usn", note.usn.0.into())?;
    }
    for card in &set.cards {
        let what = || format!("card {}", card.id.0);
        in_range(what, "id", card.id.0)?;
        in_range(what, "note id", card.note_id.0)?;
        in_range(what, "deck id", card.deck_id.0)?;
        in_range(what, "original deck id", card.original_deck_id.0)?;
        in_range(what, "mtime", card.mtime.0)?;
        in_range(what, "usn", card.usn.0.into())?;
    }
    for entry in &set.revlog {
        let what = || format!("review log entry {}", entry.id.0);
        in_range(what, "id", entry.id.0)?;
        in_range(what, "card id", entry.card_id.0)?;
        in_range(what, "usn", entry.usn.0.into())?;
    }
    let extras = &set.extras;
    if let Some(row) = extras.col_row {
        for (field, value) in ["mod", "scm", "dty", "usn", "ls"].iter().zip(row) {
            in_range(|| "the collection".to_owned(), field, value)?;
        }
    }
    for (key, usn, mtime, _) in &extras.config {
        let what = || format!("config key {key:?}");
        in_range(what, "usn", *usn)?;
        in_range(what, "mtime", *mtime)?;
    }
    for (tag, usn, _, _) in &extras.tags {
        in_range(|| format!("tag {tag:?}"), "usn", *usn)?;
    }
    for (oid, kind, usn) in &extras.graves {
        let what = || format!("deletion record {oid} (type {kind})");
        in_range(what, "id", *oid)?;
        in_range(what, "usn", *usn)?;
    }
    Ok(())
}

/// A-P08.02: how many values the reader fixed, by kind.
pub(super) fn count_fixes(db: &Connection, ver: i64, set: &mut ImportSet) -> Result<()> {
    // Negative counters, then the values `read_cards` and `read_revlog` cut or replaced.
    for sql_text in [
        "SELECT coalesce(sum((ivl < 0) + (factor < 0) + (reps < 0) + (lapses < 0) + (left < 0)), 0), \
         coalesce(sum((typeof(mod) <> 'integer') + (typeof(ivl) <> 'integer') \
         + (typeof(due) <> 'integer' OR due NOT BETWEEN -2147483648 AND 2147483647) \
         + (typeof(odue) <> 'integer' OR odue NOT BETWEEN -2147483648 AND 2147483647)), 0) \
         FROM cards",
        "SELECT coalesce(sum((factor < 0) + (time < 0)), 0), \
         coalesce(sum((typeof(ivl) <> 'integer') + (typeof(lastIvl) <> 'integer') \
         + (time >= 0 AND (typeof(time) <> 'integer' OR time > 4294967295)) \
         + (typeof(type) <> 'integer' OR type NOT BETWEEN 0 AND 5)), 0) \
         FROM revlog",
    ] {
        let (clamped, replaced): (i64, i64) = db
            .query_row(sql_text, [], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(sql)?;
        let count = |n: i64| u32::try_from(n).unwrap_or(u32::MAX);
        set.add_fix(ImportFixKind::NegativeValueClamped, count(clamped));
        set.add_fix(ImportFixKind::OddValueReplaced, count(replaced));
    }
    // Easy Days lists that exist but don't have 7 entries are reset to all 1.0.
    let bad_len = |len: usize| len != 0 && len != 7;
    let mut easy_days_reset = 0u32;
    if ver >= 18 {
        let mut stmt = db.prepare("SELECT config FROM deck_config").map_err(sql)?;
        let blobs = stmt
            .query_map([], |r| r.get::<_, Vec<u8>>(0))
            .map_err(sql)?;
        for blob in blobs {
            let blob = blob.map_err(sql)?;
            let decoded =
                <super::proto::DeckConfigProto as prost::Message>::decode(blob.as_slice());
            if decoded.is_ok_and(|c| bad_len(c.easy_days_percentages.len())) {
                easy_days_reset += 1;
            }
        }
    } else {
        let dconf: String = db
            .query_row("SELECT dconf FROM col", [], |r| r.get(0))
            .map_err(sql)?;
        if let Ok(serde_json::Value::Object(map)) = serde_json::from_str(&dconf) {
            for preset in map.values() {
                match preset.get("easyDaysPercentages") {
                    None | Some(serde_json::Value::Null) => {}
                    Some(serde_json::Value::Array(a)) if !bad_len(a.len()) => {}
                    Some(_) => easy_days_reset += 1,
                }
            }
        }
    }
    set.add_fix(ImportFixKind::EasyDaysReset, easy_days_reset);
    Ok(())
}
