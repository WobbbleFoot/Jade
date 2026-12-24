//! SQLite functions the SQL writer relies on (ANALYSIS §16). Registered on every connection by
//! `storage/sqlite.rs`. Mirrors Anki's `rslib/src/storage/sqlite.rs` function set.
//!
//! - `regexp(pattern, text)`: `regex` crate match; compiled patterns are cached per statement.
//! - `regexp_tags(pattern, tags)`: `regexp` applied to each tag on its own (`tag:re:`).
//! - `regexp_fields(pattern, flds, ord…)`: `regexp` applied to each listed field on its own
//!   (every field when none is listed; `re:`/`w:` with excluded fields).
//! - `strip_combining(text)`: [`without_combining`] (`nc:`; unqualified, `sc:` and `w:` with
//!   `ignoreAccentsInSearch` on).
//! - `field_at_index(flds, ord)`: the `ord`-th `\x1f`-separated field ('' when out of range).
//! - `field_range(flds, start, end)`: fields `start..end`, `\x1f`-joined (unqualified search
//!   with excluded fields).
//! - `strip_clozes(text)`: cloze markup replaced by its text (`sc:` searches).
//! - `fsrs_variable(data, 's' | 'd')`: the card's stability or difficulty, `NULL` when unset
//!   (Anki `extract_fsrs_variable`; the browser's sort keys).
//! - `fsrs_retrievability(data, due, ivl, days_elapsed, next_day_at, now)`: the value of
//!   `extract_fsrs_retrievability` (scheduler/fsrs/retrievability.rs), read from only the keys
//!   it needs, for the browser's sort over every card.
//! - `fnvhash(int, …)`: FNV-1a over the integer arguments (study-queue random orders).

use std::borrow::Cow;
use std::sync::Arc;

use regex::Regex;
use rusqlite::Connection;
use rusqlite::functions::{Context, FunctionFlags};
use serde::Deserialize;
use serde::de::{Deserializer, IgnoredAny, MapAccess, Visitor};
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::{IsNormalized, UnicodeNormalization, is_nfkd_quick};

use crate::cards::CardData;
use crate::scheduler::fsrs::retrievability::data_retrievability;
use crate::time::TimestampSecs;

/// Registers all search functions on `db`.
pub(crate) fn register_search_functions(db: &Connection) -> rusqlite::Result<()> {
    let flags = FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC;
    db.create_scalar_function("regexp", 2, flags, |ctx| regexp(ctx))?;
    db.create_scalar_function("regexp_tags", 2, flags, |ctx| regexp_tags(ctx))?;
    db.create_scalar_function("regexp_fields", -1, flags, |ctx| regexp_fields(ctx))?;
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
    db.create_scalar_function("field_range", 3, flags, |ctx| {
        let flds = text_arg(ctx, 0)?.unwrap_or_default();
        let (start, end): (i64, i64) = (ctx.get(1)?, ctx.get(2)?);
        Ok(field_range(&flds, start, end))
    })?;
    db.create_scalar_function("fsrs_variable", 2, flags, |ctx| {
        let data = memory_data(ctx);
        let value = match ctx.get_raw(1).as_str()? {
            "s" => data.fsrs_stability,
            "d" => data.fsrs_difficulty,
            _ => None,
        };
        Ok(value.map(f64::from))
    })?;
    db.create_scalar_function("fsrs_retrievability", 6, flags, |ctx| {
        Ok(data_retrievability(
            &memory_data(ctx),
            ctx.get(1)?,
            ctx.get(2)?,
            ctx.get(3)?,
            TimestampSecs(ctx.get(4)?),
            TimestampSecs(ctx.get(5)?),
        )
        .map(f64::from))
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

/// The memory state in `cards.data` (argument 0): stability, difficulty, decay and last review
/// time by the rules of [`CardData::from_json`], the other keys left unset. A browser sort reads
/// it for every card, so it reads the usual form directly ([`plain_memory_data`]) and lets the
/// JSON parser skip the other keys in the rest; neither copies anything.
fn memory_data(ctx: &Context<'_>) -> CardData {
    ctx.get_raw(0)
        .as_str()
        .map(read_memory_data)
        .unwrap_or_default()
}

/// [`memory_data`] of a `cards.data` text; the Statistics graphs read every card with it too.
pub(crate) fn read_memory_data(text: &str) -> CardData {
    if text.is_empty() {
        return CardData::default();
    }
    plain_memory_data(text)
        .or_else(|| serde_json::from_str::<MemoryData>(text).ok().map(|d| d.0))
        .unwrap_or_default()
}

/// [`memory_data`] for a document as Jade and Anki write it: one flat object, no spaces, plain
/// decimal numbers. `None` for any other form (also a broken one), which the JSON parser then
/// decides, so the result never differs. Reading these few bytes directly is what keeps a notes
/// page sorted by an FSRS column close to one sorted by Due.
pub(super) fn plain_memory_data(text: &str) -> Option<CardData> {
    let bytes = text.as_bytes();
    let mut data = CardData::default();
    if *bytes.first()? != b'{' {
        return None;
    }
    let mut at = 1;
    loop {
        if *bytes.get(at)? != b'"' {
            return None;
        }
        let key_end = plain_string_end(bytes, at + 1)?;
        let key = bytes.get(at + 1..key_end)?;
        if *bytes.get(key_end + 1)? != b':' {
            return None;
        }
        at = key_end + 2;
        if *bytes.get(at)? == b'"' {
            if matches!(key, b"s" | b"d" | b"decay" | b"lrt") {
                return None;
            }
            at = plain_string_end(bytes, at + 1)? + 1;
        } else {
            let number = PlainNumber::read(bytes, at)?;
            at = number.end;
            match key {
                b"s" => data.fsrs_stability = Some(number.float()?),
                b"d" => data.fsrs_difficulty = Some(number.float()?),
                b"decay" => data.fsrs_decay = Some(number.float()?),
                b"lrt" if number.decimals == 0 => {
                    data.last_review_time = Some(TimestampSecs(number.digits));
                }
                b"lrt" => return None,
                _ => {}
            }
        }
        match *bytes.get(at)? {
            b',' => at += 1,
            b'}' => return (at + 1 == bytes.len()).then_some(data),
            _ => return None,
        }
    }
}

/// The index of the quote that ends the JSON string whose text starts at `at`; `None` for an
/// escape other than `\"` and `\\`, or a control character.
fn plain_string_end(bytes: &[u8], mut at: usize) -> Option<usize> {
    loop {
        match *bytes.get(at)? {
            b'"' => return Some(at),
            b'\\' => match *bytes.get(at + 1)? {
                b'"' | b'\\' => at += 2,
                _ => return None,
            },
            0..=0x1f => return None,
            _ => at += 1,
        }
    }
}

/// `digits / 10^decimals`: a JSON number without sign or exponent, of at most 15 digits, so
/// that one division gives the exact nearest `f64`.
struct PlainNumber {
    digits: i64,
    decimals: usize,
    end: usize,
}

impl PlainNumber {
    fn read(bytes: &[u8], start: usize) -> Option<Self> {
        let digit = |at: usize| bytes.get(at).copied().filter(u8::is_ascii_digit);
        let (mut digits, mut at) = (0, start);
        while let Some(d) = digit(at) {
            digits = digits * 10 + i64::from(d - b'0');
            at += 1;
            if at - start > 15 {
                return None;
            }
        }
        // JSON has no empty number and no leading zero.
        if at == start || (at - start > 1 && bytes.get(start) == Some(&b'0')) {
            return None;
        }
        let mut decimals = 0;
        if bytes.get(at) == Some(&b'.') {
            let point = at;
            at += 1;
            while let Some(d) = digit(at) {
                digits = digits * 10 + i64::from(d - b'0');
                at += 1;
                // The point is not a digit.
                if at - start > 16 {
                    return None;
                }
            }
            decimals = at - point - 1;
            if decimals == 0 {
                return None;
            }
        }
        Some(Self {
            digits,
            decimals,
            end: at,
        })
    }

    fn float(&self) -> Option<f32> {
        const POW10: [f64; 16] = [
            1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15,
        ];
        Some((self.digits as f64 / POW10.get(self.decimals)?) as f32)
    }
}

struct MemoryData(CardData);

#[derive(Deserialize)]
#[serde(field_identifier, rename_all = "lowercase")]
enum MemoryKey {
    S,
    D,
    Decay,
    Lrt,
    #[serde(other)]
    Other,
}

impl<'de> Deserialize<'de> for MemoryData {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Keys;
        impl<'de> Visitor<'de> for Keys {
            type Value = MemoryData;

            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a card data object")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<MemoryData, A::Error> {
                // A `Value` holding a number allocates nothing; other types are dropped.
                let float = |value: serde_json::Value| {
                    value.as_f64().map(|v| v as f32).filter(|v| v.is_finite())
                };
                let mut data = CardData::default();
                while let Some(key) = map.next_key()? {
                    match key {
                        MemoryKey::S => data.fsrs_stability = float(map.next_value()?),
                        MemoryKey::D => data.fsrs_difficulty = float(map.next_value()?),
                        MemoryKey::Decay => data.fsrs_decay = float(map.next_value()?),
                        MemoryKey::Lrt => {
                            let value: serde_json::Value = map.next_value()?;
                            data.last_review_time = value.as_i64().map(TimestampSecs);
                        }
                        MemoryKey::Other => {
                            map.next_value::<IgnoredAny>()?;
                        }
                    }
                }
                Ok(MemoryData(data))
            }
        }
        deserializer.deserialize_map(Keys)
    }
}

/// Fields `start..end` of `flds`, joined by `\x1f` ('' when out of range): the included run a
/// non-ASCII unqualified search reads when some fields are excluded (SEARCH-EXCLUDED-FIELDS).
fn field_range(flds: &str, start: i64, end: i64) -> String {
    let (Ok(start), Ok(end)) = (usize::try_from(start), usize::try_from(end)) else {
        return String::new();
    };
    flds.split('\x1f')
        .skip(start)
        .take(end.saturating_sub(start))
        .collect::<Vec<_>>()
        .join("\x1f")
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

/// `regexp_fields(pattern, flds, ord…)`: true if one of the listed `\x1f`-separated fields
/// matches on its own, or any field when no ord is listed (Anki `regexp_fields`, anki-ref
/// `rslib/src/storage/sqlite.rs:184-206`). `NULL` flds never match.
fn regexp_fields(ctx: &Context<'_>) -> rusqlite::Result<bool> {
    if ctx.len() < 2 {
        return Err(rusqlite::Error::InvalidParameterCount(ctx.len(), 2));
    }
    let re: Arc<Regex> = ctx.get_or_create_aux(0, |vr| -> Result<Regex, BoxError> {
        Ok(Regex::new(vr.as_str()?)?)
    })?;
    let Some(flds) = text_arg(ctx, 1)? else {
        return Ok(false);
    };
    let ords = (2..ctx.len())
        .map(|i| ctx.get::<i64>(i))
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(flds.split('\x1f').enumerate().any(|(idx, field)| {
        (ords.is_empty() || ords.iter().any(|&o| usize::try_from(o) == Ok(idx)))
            && re.is_match(field)
    }))
}

type BoxError = Box<dyn std::error::Error + Send + Sync + 'static>;

/// `text` in NFKD with combining marks dropped and a few letters that have no decomposition
/// spelled out (`Ł` → `L`, `ß` → `s`, `Æ` → `AE`; [`extra_replacement`]). Not recomposed.
/// Anki `without_combining` (anki-ref `rslib/src/text.rs:405-450`): used by `nc:` and, with
/// `ignoreAccentsInSearch` on, by unqualified, `sc:` and `w:` searches, on both the term and
/// the note text. ASCII text is returned as it is (Anki's quick check gives the same result).
pub(crate) fn without_combining(text: &str) -> Cow<'_, str> {
    if text.is_ascii()
        || (matches!(is_nfkd_quick(text.chars()), IsNormalized::Yes)
            && !text
                .chars()
                .any(|c| is_combining_mark(c) || extra_replacement(c).is_some()))
    {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    for c in text.nfkd().filter(|c| !is_combining_mark(*c)) {
        match extra_replacement(c) {
            Some(repl) => out.push_str(repl),
            None => out.push(c),
        }
    }
    Cow::Owned(out)
}

/// Anki's `EXTRA_NO_COMBINING_REPLACEMENTS`, entry for entry and nothing more (anki-ref
/// `rslib/src/text.rs:405-433`).
fn extra_replacement(c: char) -> Option<&'static str> {
    Some(match c {
        '\u{20ac}' => "E", // €
        '\u{c6}' => "AE",  // Æ
        '\u{d0}' => "D",   // Ð
        '\u{d8}' => "O",   // Ø
        '\u{de}' => "TH",  // Þ
        '\u{df}' => "s",   // ß
        '\u{e6}' => "ae",  // æ
        '\u{f0}' => "d",   // ð
        '\u{f8}' => "o",   // ø
        '\u{fe}' => "th",  // þ
        '\u{110}' => "D",  // Đ
        '\u{111}' => "d",  // đ
        '\u{126}' => "H",  // Ħ
        '\u{127}' => "h",  // ħ
        '\u{131}' => "i",  // ı
        '\u{138}' => "k",  // ĸ
        '\u{141}' => "L",  // Ł
        '\u{142}' => "l",  // ł
        '\u{14a}' => "N",  // Ŋ
        '\u{14b}' => "n",  // ŋ
        '\u{152}' => "OE", // Œ
        '\u{153}' => "oe", // œ
        '\u{166}' => "T",  // Ŧ
        '\u{167}' => "t",  // ŧ
        '\u{18f}' => "E",  // Ə
        '\u{1dd}' => "e",  // ǝ
        '\u{251}' => "a",  // ɑ
        _ => return None,
    })
}
