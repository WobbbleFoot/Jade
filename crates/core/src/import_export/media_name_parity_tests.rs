//! COLPKG-MEDIA-ANKI-NAMES: Jade's media name normaliser gives Anki 26.09.4's result.
//!
//! `anki_normalize_filename` is a test-only port of Anki's `normalize_filename` (anki-ref
//! `rslib/src/media/files.rs:32-47, 74-125, 221-283`), compared over the 7,392 awkward names of
//! `colpkg_media_name_tests::awkward_names`. The port leaves out the unassigned-code-point
//! filter (no such character in the generator; a recorded deviation, ANALYSIS §18).

use std::borrow::Cow;
use std::sync::LazyLock;

use regex::Regex;
use unicode_normalization::{UnicodeNormalization, is_nfc};

use super::colpkg_media_name_tests::awkward_names;
use crate::media::normalize_filename;

const MAX_MEDIA_FILENAME_LENGTH: usize = 120;

#[allow(clippy::unwrap_used)]
static WINDOWS_DEVICE_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?xi)^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)").unwrap());

#[allow(clippy::unwrap_used)]
static WINDOWS_TRAILING_CHAR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(\x20|\.)$").unwrap());

fn disallowed_char(c: char) -> bool {
    matches!(
        c,
        '[' | ']' | '<' | '>' | ':' | '"' | '/' | '?' | '*' | '^' | '\\' | '|'
    ) || c.is_ascii_control()
}

fn anki_normalize_filename(fname: &str) -> String {
    let mut fname: String = if is_nfc(fname) {
        fname.to_owned()
    } else {
        fname.chars().nfc().collect()
    };
    if fname.contains(disallowed_char) {
        fname = fname.replace(disallowed_char, "");
    }
    if fname.contains('\u{a0}') {
        fname = fname.replace('\u{a0}', " ");
    }
    if let Cow::Owned(o) = WINDOWS_DEVICE_NAME.replace_all(&fname, "${1}_${2}") {
        fname = o;
    }
    if WINDOWS_TRAILING_CHAR.is_match(&fname) {
        fname.push('_');
    }
    truncate_filename(&fname, MAX_MEDIA_FILENAME_LENGTH)
}

fn truncate_filename(fname: &str, max_bytes: usize) -> String {
    if fname.len() <= max_bytes {
        return fname.to_owned();
    }
    let (stem, ext) = split_and_truncate_filename(fname, max_bytes);
    let mut new_name = if ext.is_empty() {
        stem.to_string()
    } else {
        format!("{stem}.{ext}")
    };
    if WINDOWS_TRAILING_CHAR.is_match(&new_name) {
        new_name.push('_');
    }
    new_name
}

fn split_and_truncate_filename(fname: &str, max_bytes: usize) -> (&str, &str) {
    let mut iter = fname.rsplitn(2, '.');
    let mut ext = iter.next().unwrap_or("");
    let mut stem = if let Some(s) = iter.next() {
        s
    } else {
        let ext_tmp = ext;
        ext = "";
        ext_tmp
    };
    ext = truncated_to_char_boundary(ext, 10);
    let stem_len = max_bytes - ext.len() - 2;
    stem = truncated_to_char_boundary(stem, stem_len);
    (stem, ext)
}

fn truncated_to_char_boundary(s: &str, mut max: usize) -> &str {
    if max >= s.len() {
        s
    } else {
        while !s.is_char_boundary(max) {
            max -= 1;
        }
        &s[..max]
    }
}

#[test]
fn the_port_matches_ankis_own_examples() {
    // anki-ref `rslib/src/media/files.rs:463-481` (`normalize`).
    assert_eq!(anki_normalize_filename("foo.jpg"), "foo.jpg");
    assert_eq!(
        anki_normalize_filename("con.jpg[]><:\"/?*^\\|\0\r\n"),
        "con_.jpg"
    );
    assert_eq!(anki_normalize_filename("test."), "test._");
    assert_eq!(anki_normalize_filename("test "), "test _");
    assert_eq!(
        anki_normalize_filename(&format!("{}.jpg", "x".repeat(240))),
        "x".repeat(115) + ".jpg"
    );
}

/// The documented deviation rows (ANALYSIS §15 RULE, §18 `.colpkg` media names row; round 1,
/// finding 6): Anki removes `[`, `]` and `^` and turns NBSP into a space, Jade keeps them. The
/// generator above holds none of these characters, so each row states both results.
#[test]
fn jade_keeps_brackets_caret_and_nbsp_where_anki_changes_them() {
    for (name, anki, jade) in [
        ("a[1].png", "a1.png", "a[1].png"),
        ("[x].png", "x.png", "[x].png"),
        ("x^2.png", "x2.png", "x^2.png"),
        ("a\u{a0}b.png", "a b.png", "a\u{a0}b.png"),
        ("x\u{a0}", "x _", "x\u{a0}"),
        // Anki's removal uncovers a device name; Jade's kept brackets do not.
        ("con[].png", "con_.png", "con[].png"),
    ] {
        assert_eq!(anki_normalize_filename(name), anki, "anki {name:?}");
        assert_eq!(
            normalize_filename(name).as_deref(),
            Some(jade),
            "jade {name:?}"
        );
    }
}

#[test]
fn jade_normalises_media_names_exactly_like_anki() {
    // Jade refuses (None) a name that is empty, `.` or `..` once the disallowed characters are
    // gone, where Anki returns `""`, `._` or `.._`: none of these is a file name a media folder
    // can hold, and Anki's packages never carry one (`filename_is_safe`).
    let names = awkward_names();
    assert_eq!(names.len(), 7_392);
    let mut failures = Vec::new();
    for name in &names {
        let anki = anki_normalize_filename(name);
        let jade = normalize_filename(name);
        let filtered: String = name
            .nfc()
            .filter(|c| !disallowed_char(*c))
            .collect::<String>();
        let expected = match filtered.as_str() {
            "" | "." | ".." => None,
            _ => Some(anki),
        };
        if jade != expected {
            failures.push(format!("{name:?}: jade {jade:?}, anki {expected:?}"));
        }
    }
    assert!(
        failures.is_empty(),
        "{} of {} names differ: {failures:#?}",
        failures.len(),
        names.len()
    );
}
