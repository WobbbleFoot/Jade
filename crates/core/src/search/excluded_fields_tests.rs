//! SEARCH-EXCLUDED-FIELDS-a: fields marked "exclude from unqualified search"
//! (`NoteFieldConfig::exclude_from_search`) are skipped by unqualified text, `nc:` and `sc:`, as
//! Anki 26.09.4 (anki-ref `rslib/src/search/sqlwriter.rs:254-290` per-type clauses,
//! `included_fields_by_notetype` :792-822). The sort field is searched unless it is excluded;
//! a type with every field excluded is left out; with no type left the term is `false` (Anki
//! writes an empty `()`, invalid SQL). With nothing excluded the SQL is unchanged. Also: non-ASCII
//! unqualified text now matches the sort field too (Anki :292-296).

use super::SearchOrder;
use super::sqlwriter::{SearchMode, build_query};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::ids::{DeckId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype, NotetypeKind};
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

fn collection() -> Collection {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    col
}

/// A note type with `fields` as (name, excluded); `sort` is the sort field's index.
fn notetype(
    col: &mut Collection,
    name: &str,
    fields: &[(&str, bool)],
    sort: u32,
    kind: NotetypeKind,
) -> NotetypeId {
    let mut nt = Notetype {
        name: name.into(),
        fields: fields
            .iter()
            .map(|(n, excluded)| {
                let mut field = NoteField {
                    name: (*n).into(),
                    ..NoteField::default()
                };
                field.config.exclude_from_search = *excluded;
                field
            })
            .collect(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    let first = fields[0].0;
    nt.templates[0].config.q_format = if kind == NotetypeKind::Cloze {
        format!("{{{{cloze:{first}}}}}")
    } else {
        format!("{{{{{first}}}}}")
    };
    nt.templates[0].config.a_format = nt.templates[0].config.q_format.clone();
    nt.config.sort_field_idx = sort;
    nt.config.kind = kind;
    col.add_notetype(nt).unwrap().output
}

fn note(col: &mut Collection, ntid: NotetypeId, fields: &[&str]) -> i64 {
    let mut note = Note {
        notetype_id: ntid,
        fields: fields.iter().map(|f| (*f).to_string()).collect(),
        ..Note::default()
    };
    col.add_note(&mut note, DeckId(1)).unwrap();
    note.id.0
}

fn notes(col: &mut Collection, search: &str) -> Vec<i64> {
    let mut ids: Vec<i64> = col
        .search_notes(search, SearchOrder::None)
        .unwrap_or_else(|e| panic!("{search:?}: {e:?}"))
        .into_iter()
        .map(|n| n.0)
        .collect();
    ids.sort_unstable();
    ids
}

fn sql(col: &Collection, search: &str) -> (String, Vec<String>) {
    let nodes = super::parser::parse(search).unwrap();
    build_query(col, &nodes, SearchMode::Cards, &SearchOrder::None).unwrap()
}

fn sorted(ids: &[i64]) -> Vec<i64> {
    let mut v = ids.to_vec();
    v.sort_unstable();
    v
}

const NORMAL: NotetypeKind = NotetypeKind::Normal;

/// (a) An excluded field is not searched; the other fields are, at their positions, and a type
/// with no excluded field is searched as before.
#[test]
fn excluded_field_is_not_searched() {
    let mut col = collection();
    let ex = notetype(
        &mut col,
        "Ex",
        &[("A", false), ("B", true), ("C", false)],
        0,
        NORMAL,
    );
    let plain = notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let n_ex = note(&mut col, ex, &["alpha", "beta", "gamma"]);
    let n_plain = note(&mut col, plain, &["x", "beta"]);
    assert_eq!(notes(&mut col, "beta"), vec![n_plain]);
    assert_eq!(notes(&mut col, "alpha"), vec![n_ex]);
    assert_eq!(notes(&mut col, "gamma"), vec![n_ex]);
    assert_eq!(notes(&mut col, "gam*"), vec![n_ex]);
    assert_eq!(notes(&mut col, "-beta"), vec![n_ex]);
    assert_eq!(notes(&mut col, "be_a"), vec![n_plain]);
}

/// (b) An excluded sort field is searched neither in the fields nor in `sfld`; an included one
/// is still searched in `sfld` (HTML-free, so a word split by a tag is found there only).
#[test]
fn excluded_sort_field_is_not_searched() {
    let mut col = collection();
    let sort_ex = notetype(
        &mut col,
        "SortEx",
        &[("Front", true), ("Back", false)],
        0,
        NORMAL,
    );
    let back_ex = notetype(
        &mut col,
        "BackEx",
        &[("Front", false), ("Back", true)],
        0,
        NORMAL,
    );
    let n_sort_ex = note(&mut col, sort_ex, &["<b>sec</b>ret", "other"]);
    let n_back_ex = note(&mut col, back_ex, &["<b>sec</b>ret", "hidden"]);
    assert_eq!(notes(&mut col, "secret"), vec![n_back_ex]);
    assert_eq!(notes(&mut col, "other"), vec![n_sort_ex]);
    assert_eq!(notes(&mut col, "hidden"), Vec::<i64>::new());
}

/// (c) A type with every field excluded is left out; the other types are searched.
#[test]
fn fully_excluded_type_is_left_out() {
    let mut col = collection();
    let all = notetype(
        &mut col,
        "All",
        &[("Front", true), ("Back", true)],
        0,
        NORMAL,
    );
    let plain = notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let n_all = note(&mut col, all, &["beta", "beta"]);
    let n_plain = note(&mut col, plain, &["beta", "x"]);
    assert_eq!(notes(&mut col, "beta"), vec![n_plain]);
    assert_eq!(notes(&mut col, "-beta"), vec![n_all]);
}

/// (d) Every type fully excluded: the term is `false` (Anki writes `()`, invalid SQL).
#[test]
fn every_type_fully_excluded_matches_nothing() {
    let mut col = collection();
    let all = notetype(
        &mut col,
        "All",
        &[("Front", true), ("Back", true)],
        0,
        NORMAL,
    );
    let n = note(&mut col, all, &["beta", "beta"]);
    assert_eq!(notes(&mut col, "beta"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "café"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "-beta"), vec![n]);
    assert_eq!(notes(&mut col, "beta OR is:new"), vec![n]);
    let (sql, _) = sql(&col, "beta");
    assert!(sql.contains("(false)"), "{sql}");
}

/// (e) With nothing excluded the ASCII SQL is the base's, byte for byte; the non-ASCII form
/// now reads the sort field too.
#[test]
fn no_exclusions_sql_is_unchanged() {
    let mut col = collection();
    notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let (q, args) = sql(&col, "hola");
    assert_eq!(
        q,
        "SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id \
         WHERE (n.sfld LIKE ?1 ESCAPE '\\' OR n.flds LIKE ?1 ESCAPE '\\')"
    );
    assert_eq!(args, vec!["%hola%".to_string()]);
    let (q, args) = sql(&col, "café");
    assert_eq!(
        q,
        "SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id \
         WHERE (regexp(?1, n.sfld) OR regexp(?1, n.flds))"
    );
    assert_eq!(args, vec!["(?is)café".to_string()]);
    col.set_bool(BoolKey::IgnoreAccentsInSearch, true).unwrap();
    let (q, _) = sql(&col, "hola");
    assert_eq!(
        q,
        "SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id \
         WHERE (strip_combining(cast(n.sfld as text)) LIKE ?1 ESCAPE '\\' \
         OR strip_combining(n.flds) LIKE ?1 ESCAPE '\\')"
    );
}

/// The excluded form's SQL: unaffected types in one `IN`, a partial type with Anki's
/// positional patterns behind a plain `flds LIKE` prefilter (the term bound once), the fully
/// excluded type absent.
#[test]
fn excluded_sql_shape() {
    let mut col = collection();
    let plain = notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let ex = notetype(
        &mut col,
        "Ex",
        &[("A", false), ("B", true), ("C", false)],
        0,
        NORMAL,
    );
    let all = notetype(&mut col, "All", &[("Front", true)], 0, NORMAL);
    let (q, args) = sql(&col, "hola");
    assert_eq!(args, vec!["%hola%".to_string()]);
    let expected = format!(
        "((n.mid IN ({plain}) AND (n.sfld LIKE ?1 ESCAPE '\\' OR n.flds LIKE ?1 ESCAPE '\\')) \
         OR (n.mid = {ex} AND ((n.flds LIKE ?1 ESCAPE '\\' \
         AND (n.flds LIKE '' || ?1 || '\x1f%\x1f%' ESCAPE '\\' \
         OR n.flds LIKE '%\x1f%\x1f' || ?1 || '' ESCAPE '\\')) \
         OR n.sfld LIKE ?1 ESCAPE '\\')))",
        plain = plain.0,
        ex = ex.0,
    );
    assert!(q.contains(&expected), "{q}\n{expected}");
    assert!(!q.contains(&all.0.to_string()), "{q}");
}

/// (f) `nc:` and `sc:` skip excluded fields too (both go through Anki's `write_unqualified`).
#[test]
fn nc_and_sc_respect_exclusions() {
    let mut col = collection();
    let cloze = notetype(
        &mut col,
        "Cloze",
        &[("Text", false), ("Back Extra", true)],
        0,
        NotetypeKind::Cloze,
    );
    let n = note(&mut col, cloze, &["{{c1::alpha}} na\u{ef}ve", "b\u{e9}ta"]);
    assert_eq!(notes(&mut col, "nc:beta"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "sc:beta"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "sc:b\u{e9}ta"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "nc:naive"), vec![n]);
    assert_eq!(notes(&mut col, "sc:alpha"), vec![n]);
    assert_eq!(notes(&mut col, "sc:na\u{ef}ve"), vec![n]);
}

/// (g) Non-ASCII text skips excluded fields (regex over the included field ranges), with and
/// without ignore-accents.
#[test]
fn non_ascii_respects_exclusions() {
    let mut col = collection();
    let ex = notetype(
        &mut col,
        "Ex",
        &[("A", false), ("B", true), ("C", false)],
        0,
        NORMAL,
    );
    let n = note(&mut col, ex, &["na\u{ef}ve", "caf\u{e9}", "\u{e9}t\u{e9}"]);
    assert_eq!(notes(&mut col, "caf\u{e9}"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "NA\u{cf}VE"), vec![n]);
    assert_eq!(notes(&mut col, "\u{c9}T\u{c9}"), vec![n]);
    assert_eq!(notes(&mut col, "na\u{ef}*\u{e9}t\u{e9}"), Vec::<i64>::new());
    col.set_bool(BoolKey::IgnoreAccentsInSearch, true).unwrap();
    assert_eq!(notes(&mut col, "cafe"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "caf\u{e9}"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "naive"), vec![n]);
    assert_eq!(notes(&mut col, "\u{e9}te"), vec![n]);
}

/// (i) Non-ASCII unqualified text matches the sort field (Anki :292-296); Jade matched only
/// `flds`, where the HTML splits the word.
#[test]
fn non_ascii_matches_sort_field() {
    let mut col = collection();
    let plain = notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let n = note(&mut col, plain, &["<b>caf</b>\u{e9}", "x"]);
    assert_eq!(notes(&mut col, "caf\u{e9}"), vec![n]);
    assert_eq!(notes(&mut col, "CAF\u{c9}"), vec![n]);
}

/// The term stays a bound parameter in the excluded form, ASCII and not.
#[test]
fn excluded_form_rejects_injection() {
    let mut col = collection();
    let ex = notetype(
        &mut col,
        "Ex",
        &[("Front", false), ("Back", true)],
        0,
        NORMAL,
    );
    let n = note(&mut col, ex, &["alpha", "beta"]);
    for attempt in [
        r#""x' OR 1=1 --""#,
        r#""'); DROP TABLE notes; --""#,
        "\"\u{e9}' OR '1'='1\"",
        r#""' || '%""#,
        r#"nc:"x' OR 1=1 --""#,
    ] {
        assert_eq!(notes(&mut col, attempt), Vec::<i64>::new(), "{attempt}");
        let (q, _) = sql(&col, attempt);
        assert!(!q.contains("1=1") && !q.contains("DROP"), "{q}");
    }
    assert_eq!(notes(&mut col, ""), vec![n]);
}

/// (j) 500 note types, every other one with an excluded field: the SQL builds quickly and
/// matches the right notes.
#[test]
fn five_hundred_notetypes() {
    let mut col = collection();
    let mut expected = Vec::new();
    for i in 0..500 {
        let excluded = i % 2 == 0;
        let nt = notetype(
            &mut col,
            &format!("T{i}"),
            &[("Front", false), ("Back", excluded)],
            0,
            NORMAL,
        );
        if i % 50 == 0 || i % 50 == 1 {
            let n = note(&mut col, nt, &["x", "needle"]);
            if !excluded {
                expected.push(n);
            }
        }
    }
    let nodes = super::parser::parse("needle").unwrap();
    let start = std::time::Instant::now();
    let rounds = 20;
    for _ in 0..rounds {
        build_query(&col, &nodes, SearchMode::Cards, &SearchOrder::None).unwrap();
    }
    let per_query = start.elapsed() / rounds;
    eprintln!("SEARCH-EXCLUDED-FIELDS: 500-type SQL build {per_query:?} per query");
    assert!(per_query.as_millis() < 250, "{per_query:?}");
    assert_eq!(notes(&mut col, "needle"), sorted(&expected));
    assert_eq!(expected.len(), 10);
}

/// `field_range(flds, start, end)`: the fields `start..end`, `\x1f`-joined.
#[test]
fn field_range_sql_function() {
    let col = collection();
    let get = |sql: &str| -> String { col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap() };
    assert_eq!(get("SELECT field_range('a\x1fb\x1fc', 1, 3)"), "b\x1fc");
    assert_eq!(get("SELECT field_range('a\x1fb\x1fc', 0, 1)"), "a");
    assert_eq!(get("SELECT field_range('a\x1fb\x1fc', 3, 4)"), "");
    assert_eq!(get("SELECT field_range('a\x1fb', -1, 1)"), "");
}

// SEARCH-EXCLUDED-FIELDS-b: `re:` and `w:` skip excluded fields, as Anki's `write_regex`
// (anki-ref `rslib/src/search/sqlwriter.rs:910-946`, `regexp_fields` in
// `rslib/src/storage/sqlite.rs:184-206`). No sort-field term.

/// `re:` and `w:` don't match text that sits only in an excluded field, do match it in an
/// included field of the same type, and a type with no exclusion beside it still matches.
#[test]
fn re_and_w_skip_excluded_fields() {
    let mut col = collection();
    let ex = notetype(
        &mut col,
        "Ex",
        &[("A", false), ("B", true), ("C", false)],
        0,
        NORMAL,
    );
    let plain = notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let n_ex = note(&mut col, ex, &["alpha", "beta", "gamma"]);
    let n_plain = note(&mut col, plain, &["x", "beta"]);
    assert_eq!(notes(&mut col, "re:beta"), vec![n_plain]);
    assert_eq!(notes(&mut col, "w:beta"), vec![n_plain]);
    assert_eq!(notes(&mut col, "-re:beta"), vec![n_ex]);
    assert_eq!(notes(&mut col, "re:^gam+a$"), vec![n_ex]);
    assert_eq!(notes(&mut col, "w:alpha"), vec![n_ex]);
    assert_eq!(notes(&mut col, "w:GAMMA"), vec![n_ex]);
    assert_eq!(notes(&mut col, "re:x"), vec![n_plain]);
    // An excluded field between two included ones is not bridged either.
    assert_eq!(notes(&mut col, "re:alpha.*gamma"), Vec::<i64>::new());
}

/// `w:` with ignore-accents on still skips excluded fields.
#[test]
fn w_with_ignore_accents_skips_excluded_fields() {
    let mut col = collection();
    let ex = notetype(
        &mut col,
        "Ex",
        &[("Front", false), ("Back", true)],
        0,
        NORMAL,
    );
    let n = note(&mut col, ex, &["na\u{ef}ve", "caf\u{e9}"]);
    col.set_bool(BoolKey::IgnoreAccentsInSearch, true).unwrap();
    assert_eq!(notes(&mut col, "w:cafe"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "w:naive"), vec![n]);
}

/// A type with every field excluded never matches `re:`/`w:`; the others still do.
#[test]
fn re_and_w_leave_out_fully_excluded_type() {
    let mut col = collection();
    let all = notetype(
        &mut col,
        "All",
        &[("Front", true), ("Back", true)],
        0,
        NORMAL,
    );
    let plain = notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let n_all = note(&mut col, all, &["beta", "beta"]);
    let n_plain = note(&mut col, plain, &["beta", "x"]);
    assert_eq!(notes(&mut col, "re:beta"), vec![n_plain]);
    assert_eq!(notes(&mut col, "w:beta"), vec![n_plain]);
    assert_eq!(notes(&mut col, "-w:beta"), vec![n_all]);
}

/// Every type fully excluded: `re:`/`w:` are `false` (Anki writes `regexp_fields(…, )`,
/// invalid SQL), and the search runs without an SQL error.
#[test]
fn re_and_w_every_type_fully_excluded_match_nothing() {
    let mut col = collection();
    let all = notetype(
        &mut col,
        "All",
        &[("Front", true), ("Back", true)],
        0,
        NORMAL,
    );
    let n = note(&mut col, all, &["beta", "beta"]);
    assert_eq!(notes(&mut col, "re:beta"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "w:beta"), Vec::<i64>::new());
    assert_eq!(notes(&mut col, "-re:beta"), vec![n]);
    assert_eq!(notes(&mut col, "w:beta OR is:new"), vec![n]);
    for search in ["re:beta", "w:beta"] {
        let (q, args) = sql(&col, search);
        assert!(q.ends_with("WHERE (false)"), "{q}");
        assert!(args.is_empty(), "{args:?}");
    }
}

/// (h) In a type with no excluded field, `re:` still reads the whole `flds`, so a pattern
/// spanning two fields matches (as today and Anki), even when another type has exclusions.
#[test]
fn re_spans_fields_in_fully_included_type() {
    let mut col = collection();
    notetype(
        &mut col,
        "Ex",
        &[("Front", false), ("Back", true)],
        0,
        NORMAL,
    );
    let plain = notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let n = note(&mut col, plain, &["alpha", "beta"]);
    assert_eq!(notes(&mut col, "re:alpha.beta"), vec![n]);
}

/// With nothing excluded the `re:`/`w:` SQL is the base's, byte for byte.
#[test]
fn re_and_w_no_exclusions_sql_is_unchanged() {
    let mut col = collection();
    notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let base = "SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE ";
    let (q, args) = sql(&col, "re:a.c");
    assert_eq!(q, format!("{base}(regexp(?1, n.flds))"));
    assert_eq!(args, vec!["(?i)a.c".to_string()]);
    let (q, args) = sql(&col, "w:abc");
    assert_eq!(q, format!("{base}(regexp(?1, n.flds))"));
    assert_eq!(args, vec![r"(?i)\babc\b".to_string()]);
    col.set_bool(BoolKey::IgnoreAccentsInSearch, true).unwrap();
    let (q, _) = sql(&col, "w:abc");
    assert_eq!(q, format!("{base}(regexp(?1, strip_combining(n.flds)))"));
}

/// The excluded `re:` form: unaffected types in one `IN` over the whole `flds`, a partial type
/// through `regexp_fields` with its included ords, the fully excluded type absent.
#[test]
fn re_excluded_sql_shape() {
    let mut col = collection();
    let plain = notetype(
        &mut col,
        "Plain",
        &[("Front", false), ("Back", false)],
        0,
        NORMAL,
    );
    let ex = notetype(
        &mut col,
        "Ex",
        &[("A", false), ("B", true), ("C", false)],
        0,
        NORMAL,
    );
    let all = notetype(&mut col, "All", &[("Front", true)], 0, NORMAL);
    let (q, args) = sql(&col, "re:x");
    assert_eq!(args, vec!["(?i)x".to_string()]);
    let expected = format!(
        "((n.mid IN ({plain}) AND regexp(?1, n.flds)) \
         OR (n.mid = {ex} AND regexp_fields(?1, n.flds, 0, 2)))",
        plain = plain.0,
        ex = ex.0,
    );
    assert!(q.contains(&expected), "{q}\n{expected}");
    assert!(!q.contains(&all.0.to_string()), "{q}");
}

/// `regexp_fields(pattern, flds, ord…)`: true if a listed field matches (every field when none
/// is listed), each field on its own.
#[test]
fn regexp_fields_sql_function() {
    let col = collection();
    let get = |sql: &str| -> bool { col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap() };
    assert!(get("SELECT regexp_fields('b', 'a\x1fb\x1fc', 1)"));
    assert!(!get("SELECT regexp_fields('b', 'a\x1fb\x1fc', 0, 2)"));
    assert!(get("SELECT regexp_fields('^c$', 'a\x1fb\x1fc', 0, 2)"));
    assert!(!get("SELECT regexp_fields('a.b', 'a\x1fb\x1fc', 0, 1)"));
    assert!(get("SELECT regexp_fields('c', 'a\x1fb\x1fc')"));
    assert!(!get("SELECT regexp_fields('a', 'a\x1fb', 5)"));
    assert!(!get("SELECT regexp_fields('a', NULL, 0)"));
}
