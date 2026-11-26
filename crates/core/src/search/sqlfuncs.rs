//! SQLite functions the SQL writer relies on (ANALYSIS §16). Registered on every connection by
//! `storage/sqlite.rs`. Mirrors Anki's `rslib/src/storage/sqlite.rs` function set.
//!
//! - `regexp(pattern, text)`: `regex` crate match; compiled patterns are cached per statement.
//! - `regexp_tags(pattern, tags)`: `regexp` applied to each tag on its own (`tag:re:`).
//! - `strip_combining(text)`: removes Unicode combining marks (`nc:` searches).
//! - `field_at_index(flds, ord)`: the `ord`-th `\x1f`-separated field ('' when out of range).
//! - `strip_clozes(text)`: cloze markup replaced by its text (`sc:` searches).
//! - `fnvhash(int, …)`: FNV-1a over the integer arguments (study-queue random orders).

use std::borrow::Cow;
use std::sync::Arc;

use regex::Regex;
use rusqlite::Connection;
use rusqlite::functions::{Context, FunctionFlags};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// Registers all search functions on `db`.
pub(crate) fn register_search_functions(db: &Connection) -> rusqlite::Result<()> {
    let flags = FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC;
    db.create_scalar_function("regexp", 2, flags, |ctx| regexp(ctx))?;
    db.create_scalar_function("regexp_tags", 2, flags, |ctx| regexp_tags(ctx))?;
    db.create_scalar_function("strip_combining", 1, flags, |ctx| {
        Ok(text_arg(ctx, 0)?.map(|t| without_combining(&t).into_owned()))
    })?;
    db.create_scalar_function("strip_clozes", 1, flags, |ctx| {
        Ok(text_arg(ctx, 0)?.map(|t| crate::cloze::strip_clozes(&t).into_owned()))
    })?;
    db.create_scalar_function("field_at_index", 2, flags, |ctx| {
        let flds = text_arg(ctx, 0)?.unwrap_or_default();
        let ord: i64 = ctx.get(1)?;
        Ok(usize::try_from(ord)
            .ok()
            .and_then(|ord| flds.split('\x1f').nth(ord))
            .unwrap_or_default()
            .to_string())
    })?;
    db.create_scalar_function("fnvhash", -1, flags, |ctx| {
        let mut args = Vec::with_capacity(ctx.len());
        for idx in 0..ctx.len() {
            args.push(ctx.get::<i64>(idx)?);
        }
        Ok(fnvhash(&args))
    })?;
    Ok(())
}

/// FNV-1a (64-bit) over the little-endian bytes of each argument, as a signed integer
/// (Anki's `fnvhash` SQL function: deterministic "random" orders in the study queue).
pub(crate) fn fnvhash(args: &[i64]) -> i64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for arg in args {
        for byte in arg.to_le_bytes() {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    i64::from_ne_bytes(hash.to_ne_bytes())
}

/// A text argument (`NULL` → `None`; numbers are converted to text).
fn text_arg(ctx: &Context<'_>, idx: usize) -> rusqlite::Result<Option<String>> {
    use rusqlite::types::ValueRef;
    Ok(match ctx.get_raw(idx) {
        ValueRef::Null => None,
        ValueRef::Text(t) | ValueRef::Blob(t) => Some(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Integer(i) => Some(i.to_string()),
        ValueRef::Real(r) => Some(r.to_string()),
    })
}

fn regexp(ctx: &Context<'_>) -> rusqlite::Result<bool> {
    let re: Arc<Regex> = ctx.get_or_create_aux(0, |vr| -> Result<Regex, BoxError> {
        Ok(Regex::new(vr.as_str()?)?)
    })?;
    Ok(text_arg(ctx, 1)?.is_some_and(|text| re.is_match(&text)))
}

/// `regexp_tags(pattern, tags)`: true if any single tag matches (Anki `regexp_tags`).
fn regexp_tags(ctx: &Context<'_>) -> rusqlite::Result<bool> {
    let re: Arc<Regex> = ctx.get_or_create_aux(0, |vr| -> Result<Regex, BoxError> {
        Ok(Regex::new(vr.as_str()?)?)
    })?;
    Ok(text_arg(ctx, 1)?.is_some_and(|tags| tags.split_whitespace().any(|t| re.is_match(t))))
}

type BoxError = Box<dyn std::error::Error + Send + Sync + 'static>;

/// `text` without combining marks (NFD, marks dropped, NFC). Anki `without_combining`.
pub(crate) fn without_combining(text: &str) -> Cow<'_, str> {
    if text.is_ascii() {
        return Cow::Borrowed(text);
    }
    Cow::Owned(
        text.nfd()
            .filter(|c| !is_combining_mark(*c))
            .nfc()
            .collect(),
    )
}
