//! CSV/TSV tests (P08.06). Expected values were produced with the official `anki` 26.09.4
//! Python package (`get_csv_metadata` / `import_csv` / `export_note_csv`) on the same inputs.

use std::path::PathBuf;

use super::parse::{self, MatchScope};
use super::*;
use crate::import_export::CsvMatchScope;
use crate::progress::CancellationToken;
use crate::time::FixedClock;

const NOW: i64 = 1_710_000_000;

/// A collection with the stock note types ("Basic" is the current one, "Cloze", ...).
fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn file(content: &str) -> TempFile {
    let path = std::env::temp_dir().join(format!(
        "jade-p0806-{}-{:016x}.txt",
        std::process::id(),
        rand::random::<u64>()
    ));
    std::fs::write(&path, content).unwrap();
    TempFile(path)
}

fn import(col: &mut Collection, content: &str, edit: impl FnOnce(&mut CsvMetadata)) -> ImportLog {
    let f = file(content);
    let mut meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    edit(&mut meta);
    col.import_csv(&f.0, meta, &JobContext::none())
        .unwrap()
        .output
}

/// A GUID as one CSV cell, quoted the way the writer (and Anki's) quotes it: a GUID can start
/// with `#`, which unquoted at the start of a line makes a comment line (FLAKE-CSV-FIRST-CELL-GUID).
fn cell(guid: &str) -> String {
    let mut row = String::new();
    parse::write_record(&mut row, &[guid.to_owned()], CsvDelimiter::Tab);
    row.trim_end().to_owned()
}

fn all_notes(col: &Collection) -> Vec<Note> {
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT id FROM notes ORDER BY id")
        .unwrap();
    let ids: Vec<i64> = stmt
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    ids.into_iter()
        .map(|id| col.get_note(NoteId(id)).unwrap().unwrap())
        .collect()
}

fn fields(col: &Collection) -> Vec<Vec<String>> {
    all_notes(col).into_iter().map(|n| n.fields).collect()
}

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|&x| x.to_owned()).collect()
}

// --- directive parsing ---

#[test]
fn header_directives_are_parsed() {
    let (header, body) = parse::split_header(
        "\u{feff}#separator:Semicolon\n#html:false\n#tags:a b\n#columns:Front;Back\n\
         #notetype:Basic\n#deck:My::Deck\n#notetype column:1\n#deck column:2\n#tags column:3\n\
         #guid column:4\n#match scope:notetype + deck\n#if matches:keep both\n# a comment\nx;y\n",
    );
    assert_eq!(body, "x;y\n");
    assert_eq!(header.separator, Some(CsvDelimiter::Semicolon));
    assert_eq!(header.html, Some(false));
    assert_eq!(header.tags, s(&["a", "b"]));
    assert_eq!(
        header.column_labels(CsvDelimiter::Semicolon),
        s(&["Front", "Back"])
    );
    assert_eq!(header.notetype.as_deref(), Some("Basic"));
    assert_eq!(header.deck.as_deref(), Some("My::Deck"));
    assert_eq!(
        (
            header.notetype_column,
            header.deck_column,
            header.tags_column,
            header.guid_column
        ),
        (Some(1), Some(2), Some(3), Some(4))
    );
    assert_eq!(header.match_scope, MatchScope::NotetypeAndDeck);
    assert_eq!(header.dupe_resolution, Some(CsvDupeResolution::Duplicate));
}

#[test]
fn separator_accepts_names_and_literals() {
    for (value, expected) in [
        ("tab", CsvDelimiter::Tab),
        ("\t", CsvDelimiter::Tab),
        ("Comma", CsvDelimiter::Comma),
        ("|", CsvDelimiter::Pipe),
        ("colon", CsvDelimiter::Colon),
        ("Space", CsvDelimiter::Space),
    ] {
        let (header, _) = parse::split_header(&format!("#separator:{value}\n"));
        assert_eq!(header.separator, Some(expected), "{value:?}");
    }
    let (header, _) = parse::split_header("#if matches:keep current\n#html:true\r\n");
    assert_eq!(header.dupe_resolution, Some(CsvDupeResolution::Preserve));
    assert_eq!(header.html, Some(true));
}

#[test]
fn delimiter_detection_follows_anki_priority() {
    // anki: "a,b|c" → PIPE; "q1;a1" → SEMICOLON.
    assert_eq!(parse::detect_delimiter("a,b|c"), CsvDelimiter::Pipe);
    assert_eq!(parse::detect_delimiter("q1;a1"), CsvDelimiter::Semicolon);
    assert_eq!(parse::detect_delimiter("a:b,c"), CsvDelimiter::Colon);
    assert_eq!(parse::detect_delimiter("a\tb|c"), CsvDelimiter::Tab);
    assert_eq!(parse::detect_delimiter("a b"), CsvDelimiter::Space);
}

// --- quoting ---

#[test]
fn quoting_edge_cases() {
    let records = parse::parse_records(
        "\"x \"\"y\"\",z\",<b>z</b>\n\"multi\nline\",b\r\n\n# comment\na\"b,\"\"\nlast,",
        CsvDelimiter::Comma,
    );
    assert_eq!(
        records,
        vec![
            s(&["x \"y\",z", "<b>z</b>"]),
            s(&["multi\nline", "b"]),
            s(&["a\"b", ""]),
            s(&["last", ""]),
        ]
    );
}

#[test]
fn writer_quotes_like_anki_export() {
    let mut out = String::new();
    parse::write_record(&mut out, &s(&["a#b", "a;b c,d", "x"]), CsvDelimiter::Tab);
    parse::write_record(
        &mut out,
        &s(&["q \"1\"", "t\tab", "n\nl"]),
        CsvDelimiter::Tab,
    );
    parse::write_record(&mut out, &s(&["", ""]), CsvDelimiter::Tab);
    parse::write_record(&mut out, &s(&[""]), CsvDelimiter::Tab);
    assert_eq!(
        out,
        "\"a#b\"\ta;b c,d\tx\n\"q \"\"1\"\"\"\t\"t\tab\"\t\"n\nl\"\n\t\n\"\"\n"
    );
    let round = parse::parse_records(&out, CsvDelimiter::Tab);
    assert_eq!(round[1], s(&["q \"1\"", "t\tab", "n\nl"]));
}

// --- metadata ---

#[test]
fn metadata_guesses_delimiter_html_and_mapping() {
    let mut col = col();
    let f = file("a,b|c\n\"x \"\"y\"\"\",<b>z</b>\n");
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    assert_eq!(meta.delimiter, CsvDelimiter::Pipe);
    assert!(meta.is_html);
    assert_eq!(meta.column_labels, s(&["", ""]));
    assert_eq!(
        meta.preview,
        vec![s(&["a,b", "c"]), s(&["x \"y\",<b>z</b>", ""])]
    );
    assert_eq!(meta.field_columns, vec![Some(1), Some(2)]);
    assert_eq!(meta.deck_id, Some(DeckId(1)));
    assert_eq!(meta.dupe_resolution, CsvDupeResolution::Update);
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    assert_eq!(meta.notetype_id, Some(basic.id));

    let overridden = col
        .get_csv_metadata(&f.0, Some(CsvDelimiter::Comma), None, None)
        .unwrap();
    assert_eq!(overridden.preview[0], s(&["a", "b|c"]));
}

#[test]
fn metadata_skips_special_columns_and_maps_labels() {
    let mut col = col();
    let f = file("#separator:Comma\n#columns:Tags,Back,Front\n#tags column:1\nt,b,f\n");
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    assert_eq!(meta.column_labels, s(&["Tags", "Back", "Front"]));
    assert_eq!(meta.field_columns, vec![Some(3), Some(2)]);

    let f = file("#separator:tab\n#tags column:1\n#notetype column:2\nt\tBasic\tq\ta\n");
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    assert_eq!(meta.notetype_id, None);
    assert_eq!(meta.notetype_column, Some(2));

    // A picked note type replaces the column, whatever else is asked for again (Anki
    // `csv/metadata.rs:223-227`); the column is then data like any other.
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap().id;
    for delimiter in [None, Some(CsvDelimiter::Tab)] {
        let meta = col
            .get_csv_metadata(&f.0, delimiter, Some(basic), None)
            .unwrap();
        assert_eq!(meta.notetype_id, Some(basic));
        assert_eq!(meta.notetype_column, None);
        assert_eq!(meta.field_columns, vec![Some(2), Some(3)]);
    }
}

/// The special columns the user chose go along when only the note type changes: the fields are
/// mapped around them, so no later column is dropped (IMPORT-SAFETY r1 review).
#[test]
fn another_note_type_is_mapped_around_the_chosen_columns() {
    // [row, the Tags column, the columns left for Front and Back]
    for (row, tags, fields) in [
        ("front\tt1\tback\n", 2, [1, 3]),
        ("t1\tfront\tback\n", 1, [2, 3]),
    ] {
        let mut col = col();
        let f = file(row);
        let other = col
            .get_notetype_by_name("Basic (and reversed card)")
            .unwrap()
            .unwrap();
        let columns = CsvRoleColumns {
            tags_column: Some(tags),
            ..CsvRoleColumns::default()
        };
        let meta = col
            .get_csv_metadata(&f.0, None, Some(other.id), Some(columns))
            .unwrap();
        assert_eq!(meta.tags_column, Some(tags));
        assert_eq!(meta.field_columns, fields.map(Some), "{row}");
        col.import_csv(&f.0, meta, &JobContext::none()).unwrap();
        let note = all_notes(&col).remove(0);
        assert_eq!(note.fields, s(&["front", "back"]), "{row}");
        assert_eq!(note.tags, s(&["t1"]), "{row}");
    }
}

/// Given columns replace the header's, also where they say there is none.
#[test]
fn chosen_columns_replace_the_header_columns() {
    let mut col = col();
    let f = file("#separator:tab\n#tags column:3\n#notetype column:4\nq\ta\tt1\tBasic\n");
    let meta = col
        .get_csv_metadata(&f.0, None, None, Some(CsvRoleColumns::default()))
        .unwrap();
    assert_eq!((meta.tags_column, meta.notetype_column), (None, None));
    assert_eq!(meta.field_columns, vec![Some(1), Some(2)]);
}

/// The proposed deck follows the deck column that is used, not the header's: without one the
/// cards go to the current deck, and the sheet must say so (security read of IMPORT-SAFETY).
#[test]
fn the_deck_follows_the_chosen_deck_column() {
    let mut col = col();
    let current = col.current_deck_id().unwrap();
    let mut deck_with = |text: &str, deck_column| {
        let columns = CsvRoleColumns {
            deck_column,
            ..CsvRoleColumns::default()
        };
        let f = file(text);
        let meta = col
            .get_csv_metadata(&f.0, None, None, Some(columns))
            .unwrap();
        (meta.deck_column, meta.deck_id)
    };
    let header = "#separator:tab\n#deck column:3\nq\ta\tSpanish\n";
    assert_eq!(deck_with(header, None), (None, Some(current)));
    assert_eq!(deck_with(header, Some(3)), (Some(3), None));
    // The other way round: a column chosen where the header has none.
    let plain = "#separator:tab\nq\ta\tSpanish\n";
    assert_eq!(deck_with(plain, Some(3)), (Some(3), None));
}

// --- import ---

#[test]
fn plain_text_import_escapes_and_logs_empty_first_field() {
    let mut col = col();
    let log = import(
        &mut col,
        "#separator:Comma\n#html:false\n#tags:g1 g2\n#columns:Front,Back,Tags\n#tags column:3\n\
         foo,\"a & <b>\nline\",t1 t2\nfoo,dupe,\n,empty,\n",
        |_| {},
    );
    assert_eq!(log.new.len(), 2);
    assert_eq!(log.empty_first_field.len(), 1);
    assert_eq!(log.found_notes, 3);
    let notes = all_notes(&col);
    assert_eq!(notes[0].fields, s(&["foo", "a &amp; &lt;b&gt;<br>line"]));
    assert_eq!(notes[0].tags, s(&["g1", "g2", "t1", "t2"]));
    // A row only matches notes that existed before the import (anki adds both).
    assert_eq!(notes[1].fields, s(&["foo", "dupe"]));
    assert_eq!(notes[1].tags, s(&["g1", "g2"]));
}

#[test]
fn quotes_are_escaped_in_plain_text() {
    assert_eq!(escape_plain("q \"1\" 'x"), "q &quot;1&quot; &#x27;x");
}

#[test]
fn notetype_deck_and_guid_columns() {
    let mut col = col();
    let log = import(
        &mut col,
        "#separator:tab\n#html:false\n#tags column:1\n#notetype column:2\n#deck column:3\n\
         #guid column:4\nt1\tBasic\tNew::Sub\tg123\tq\ta\nt2\tCloze\tDefault\t\t{{c1::x}}\textra\n\
         \tNoSuch\tDefault\t\tz\tz\n",
        |_| {},
    );
    assert_eq!(log.new.len(), 2);
    assert_eq!(log.missing_notetype.len(), 1);
    let notes = all_notes(&col);
    assert_eq!(notes[0].guid, "g123");
    assert_eq!(notes[0].fields, s(&["q", "a"]));
    assert_eq!(notes[0].tags, s(&["t1"]));
    let cloze = col.get_notetype_by_name("Cloze").unwrap().unwrap();
    assert_eq!(notes[1].notetype_id, cloze.id);
    assert_eq!(notes[1].fields, s(&["{{c1::x}}", "extra"]));
    let sub = col.get_deck_by_name("New::Sub").unwrap().unwrap();
    assert_eq!(col.deck_name_of_note(notes[0].id).unwrap(), sub.name);

    // Same GUID again: updated in place (Update is the default).
    let log = import(
        &mut col,
        "#separator:tab\n#guid column:1\n#tags column:4\ng123\tq\tnew answer\tt9\n",
        |_| {},
    );
    assert_eq!(log.updated.len(), 1);
    let note = col.get_note(notes[0].id).unwrap().unwrap();
    assert_eq!(note.fields, s(&["q", "new answer"]));
    assert_eq!(note.tags, s(&["t9"]));

    // GUID of a note of another type: conflicting.
    let cloze_guid = notes[1].guid.clone();
    let log = import(
        &mut col,
        &format!(
            "#separator:tab\n#guid column:1\n{}\tq\ta\n",
            cell(&cloze_guid)
        ),
        |_| {},
    );
    assert_eq!(log.conflicting.len(), 1);
}

/// Reference `text/import.rs:251-254` checks the empty first field BEFORE `notetype_for_note`
/// (`:255-256`). Probe on Anki 26.09.4 (`.claude/tmp/CSV-SKIP-ORDER/probe.py`), note type
/// column 1: `NoSuchType,"",b1` -> empty_first_field ['', 'b1']; `NoSuchType,q2,b2` ->
/// missing_notetype ['q2', 'b2']; `Basic,"",b3` -> empty_first_field ['', 'b3'].
#[test]
fn empty_first_cell_is_reported_before_a_missing_note_type() {
    let mut col = col();
    let log = import(
        &mut col,
        "#separator:comma\n#html:false\n#notetype column:1\n\
         NoSuchType,,b1\nNoSuchType,q2,b2\nBasic,,b3\n",
        |_| {},
    );
    // A log entry carries only the first field's preview.
    let previews = |l: &[LogNote]| -> Vec<String> { l.iter().map(|n| n.preview.clone()).collect() };
    assert_eq!(previews(&log.empty_first_field), s(&["", ""]));
    assert_eq!(previews(&log.missing_notetype), s(&["q2"]));
    assert!(log.new.is_empty());
}

#[test]
fn duplicate_guids_follow_anki_frozen_map() {
    // anki `text/import.rs:205,331`: the guid map is read once before the first row, so two rows
    // with a new guid are both added; with a guid held twice by the target the last id wins.
    let mut col = col();
    let log = import(
        &mut col,
        "#separator:tab\n#html:false\n#guid column:1\ndupg\tq1\ta1\ndupg\tq2\ta2\n",
        |_| {},
    );
    assert_eq!(log.new.len(), 2);
    assert_eq!(fields(&col), vec![s(&["q1", "a1"]), s(&["q2", "a2"])]);

    let log = import(
        &mut col,
        "#separator:tab\n#html:false\n#guid column:1\ndupg\tx\tz\n",
        |_| {},
    );
    assert_eq!(log.updated.len(), 1);
    assert_eq!(fields(&col), vec![s(&["q1", "a1"]), s(&["x", "z"])]);
}

#[test]
fn guid_map_is_built_once_per_csv_import() {
    let mut col = col();
    let mut csv = String::from("#separator:tab\n#html:false\n#guid column:1\n");
    for i in 0..200 {
        csv.push_str(&format!("g{i}\tq{i}\ta{i}\n"));
    }
    super::super::apkg::probe::reset();
    let log = import(&mut col, &csv, |_| {});
    assert_eq!(log.new.len(), 200);
    assert_eq!(super::super::apkg::probe::maps_built(), 1);
    assert_eq!(super::super::apkg::probe::point_lookups(), 0);
}

#[test]
fn dupe_resolution_modes() {
    // anki: Update → unchanged row `duplicate`, changed row `first_field_match` (updated).
    let mut col = col();
    import(&mut col, "q1\ta1\nq2\ta2\n", |_| {});
    let log = import(&mut col, "q1\ta1\nq2\ta2new\nq3\tx\n", |_| {});
    assert_eq!(log.new.len(), 1);
    assert_eq!(log.duplicate.len(), 1);
    assert_eq!(log.first_field_match.len(), 1);
    assert_eq!(
        fields(&col),
        vec![s(&["q1", "a1"]), s(&["q2", "a2new"]), s(&["q3", "x"])]
    );

    // Preserve: both rows match the existing note, nothing changes.
    let log = import(&mut col, "q1;b\nq1;c\n", |m| {
        m.dupe_resolution = CsvDupeResolution::Preserve;
    });
    assert_eq!(log.first_field_match.len(), 2);
    assert!(
        log.first_field_match
            .iter()
            .all(|n| n.id == log.first_field_match[0].id)
    );
    assert_eq!(fields(&col).len(), 3);

    // Duplicate: added anyway, logged as first-field matches.
    let log = import(&mut col, "q1;b\n", |m| {
        m.dupe_resolution = CsvDupeResolution::Duplicate;
    });
    assert_eq!(log.first_field_match.len(), 1);
    assert_eq!(fields(&col).len(), 4);
    assert_eq!(fields(&col)[3], s(&["q1", "b"]));
}

#[test]
fn match_scope_notetype_and_deck() {
    let mut col = col();
    import(&mut col, "q1\ta1\n", |_| {});
    let log = import(
        &mut col,
        "#match scope:notetype + deck\n#deck:Other\nq1\tb\n",
        |_| {},
    );
    assert_eq!(log.new.len(), 1);
    assert!(col.get_deck_by_name("Other").unwrap().is_some());
}

#[test]
fn metadata_carries_match_scope_and_deck_name() {
    let mut col = col();
    let f = file("#match scope:notetype + deck\n#deck:Not Yet\nq\ta\n");
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    assert_eq!(meta.match_scope, CsvMatchScope::NotetypeAndDeck);
    assert_eq!(meta.deck_id, None);
    assert_eq!(meta.deck_name.as_deref(), Some("Not Yet"));
    // Metadata only reads: the deck is created by the import.
    assert!(col.get_deck_by_name("Not Yet").unwrap().is_none());

    let f = file("#deck:Default\nq\ta\n");
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    assert_eq!(meta.deck_id, Some(DeckId(1)));
    assert_eq!(meta.deck_name, None);
    assert_eq!(meta.match_scope, CsvMatchScope::Notetype);
}

#[test]
fn edited_metadata_wins_over_the_header() {
    let mut col = col();
    import(&mut col, "q1\ta1\n", |_| {});
    // The header asks for deck scope and a new deck; the user changed both.
    let log = import(
        &mut col,
        "#match scope:notetype + deck\n#deck:Other\nq1\tb\n",
        |m| {
            m.match_scope = CsvMatchScope::Notetype;
            m.deck_name = Some("Renamed".into());
        },
    );
    // Notetype scope: the existing q1 matches and is updated.
    assert_eq!(log.first_field_match.len(), 1);
    assert!(log.new.is_empty());
    assert!(col.get_deck_by_name("Other").unwrap().is_none());

    let log = import(&mut col, "#deck:Other\nq9\tx\n", |m| {
        m.deck_name = Some("Renamed".into());
    });
    assert_eq!(log.new.len(), 1);
    assert!(col.get_deck_by_name("Renamed").unwrap().is_some());
    assert!(col.get_deck_by_name("Other").unwrap().is_none());
}

#[test]
fn import_is_one_undoable_op() {
    let mut col = col();
    let f = file("a\tb\nc\td\n");
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    let out = col.import_csv(&f.0, meta, &JobContext::none()).unwrap();
    assert_eq!(out.op, Op::Import);
    assert_eq!(fields(&col).len(), 2);
    col.undo().unwrap();
    assert!(fields(&col).is_empty());
}

#[test]
fn cancelled_import_rolls_back() {
    let mut col = col();
    let f = file("a\tb\nc\td\n");
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    let token = CancellationToken::new();
    token.cancel();
    let job = JobContext::new(token, |_| {});
    assert!(col.import_csv(&f.0, meta, &job).is_err());
    assert!(fields(&col).is_empty());
}

#[test]
fn non_utf8_is_import_failed() {
    let mut col = col();
    let path = std::env::temp_dir().join(format!("jade-p0806-bad-{}.txt", std::process::id()));
    std::fs::write(&path, [0xff, 0xfe, 0x00, 0x41]).unwrap();
    let guard = TempFile(path);
    let err = col
        .get_csv_metadata(&guard.0, None, None, None)
        .unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::ImportFailed);
}

// --- updated notes get their new cards in the row's deck (TEXT-IMPORT-UPDATE-DECK) ---
// Anki `update_with_note` (rslib/src/import_export/text/import.rs:401-428): changed or identical,
// each matched note gets `add_cards(.., ctx.deck_id, ..)` → `generate_missing_cards` (:445-457)
// with `CardGenContext::new(nt, Some(row deck), usn)`; override and shared deck still win
// (rslib/src/notetype/cardgen.rs:150, :300).

/// Decks A, B, C, D, O; a note type "Three" (optional reversed + a 3rd card on field "Third");
/// one note `front` with cards 1 in A and 2 in B (no shared deck), its "Third" set to `third`;
/// the type's last deck is C and the current deck D. Returns (note id, guid).
fn three_split(col: &mut Collection, front: &str, third: &str) -> (NoteId, String) {
    for name in ["A", "B", "C", "D", "O"] {
        col.get_or_create_normal_deck(name).unwrap();
    }
    let ntid = match col.get_notetype_by_name("Three").unwrap() {
        Some(nt) => nt.id,
        None => {
            let mut nt = col
                .stock_notetype(crate::notetype::StockNotetypeKind::BasicOptionalReversed)
                .unwrap();
            nt.name = "Three".into();
            let mut f = nt.fields[0].clone();
            f.name = "Third".into();
            nt.fields.push(f);
            let mut t = nt.templates[0].clone();
            t.name = "Card 3".into();
            t.config.q_format = "{{Third}}".into();
            nt.templates.push(t);
            col.add_notetype(nt).unwrap().output
        }
    };
    let deck = |col: &Collection, name: &str| col.get_deck_by_name(name).unwrap().unwrap().id;
    let mut note = col.new_note(ntid).unwrap();
    // FLAKE-CSV-FIRST-CELL-GUID: a fixed GUID that starts with `#`, so every caller writes it as
    // a CSV cell the hard way. A random GUID starts with `#` about 3 times in 10,000 (a 9-digit
    // base-91 GUID); unquoted at the start of a line it is a comment line to the reader, like
    // Anki's csv reader (`.comment(Some(b'#'))`, rslib text/csv/import.rs:208).
    note.guid = format!("#split-{front}");
    note.fields = s(&[front, "back", "y", third]);
    let nid = col.add_note(&mut note, deck(col, "A")).unwrap().output;
    let card2 = card_of(col, nid, 1).unwrap();
    col.set_deck(&[card2.id], deck(col, "B")).unwrap();
    let mut other = col.new_note(ntid).unwrap();
    other.fields = s(&["other", "x", "", ""]);
    col.add_note(&mut other, deck(col, "C")).unwrap();
    col.set_current_deck(deck(col, "D")).unwrap();
    (nid, note.guid)
}

fn card_of(col: &Collection, nid: NoteId, ord: u16) -> Option<crate::cards::Card> {
    col.get_cards_of_note(nid)
        .unwrap()
        .into_iter()
        .find(|c| c.template_idx == ord)
}

fn deck_name_of(col: &Collection, did: DeckId) -> String {
    col.get_deck(did).unwrap().unwrap().name
}

const THREE_HEAD: &str = "#separator:tab\n#html:true\n#notetype:Three\n#deck:R\n";

#[test]
fn guid_match_update_puts_new_cards_in_the_row_deck() {
    let mut col = col();
    let (nid, guid) = three_split(&mut col, "q", "");
    let log = import(
        &mut col,
        &format!(
            "{THREE_HEAD}#guid column:1\n{}\tq\tback\ty\tz\n",
            cell(&guid)
        ),
        |_| {},
    );
    assert_eq!(log.updated.len(), 1);
    let card3 = card_of(&col, nid, 2).expect("card 3 generated");
    assert_eq!(deck_name_of(&col, card3.deck_id), "R");
}

#[test]
fn first_field_match_update_puts_new_cards_in_the_row_deck() {
    let mut col = col();
    let (nid, _) = three_split(&mut col, "q", "");
    let log = import(&mut col, &format!("{THREE_HEAD}q\tback\ty\tz\n"), |_| {});
    assert_eq!(log.first_field_match.len(), 1);
    let card3 = card_of(&col, nid, 2).expect("card 3 generated");
    assert_eq!(deck_name_of(&col, card3.deck_id), "R");
}

#[test]
fn identical_row_generates_missing_cards_without_touching_the_note() {
    // Anki: identical → `DuplicateUpdateResult::Identical` (logged `duplicate`, :486-499), no
    // `update_note_undoable`; `generate_cards_for_existing_note` only adds cards
    // (rslib/src/notetype/cardgen.rs:243-312).
    let mut col = col();
    let (nid, guid) = three_split(&mut col, "q", "z");
    let card3 = card_of(&col, nid, 2).unwrap();
    let db = col.storage.db();
    db.execute("DELETE FROM cards WHERE id = ?1", [card3.id.0])
        .unwrap();
    db.execute("UPDATE notes SET mod = 123, usn = 7 WHERE id = ?1", [nid.0])
        .unwrap();
    let row = |col: &Collection| -> String {
        col.storage
            .db()
            .query_row(
                "SELECT id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data FROM notes \
                 WHERE id = ?1",
                [nid.0],
                |r| {
                    Ok(format!(
                        "{:?}",
                        (
                            r.get::<_, i64>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, i64>(2)?,
                            r.get::<_, i64>(3)?,
                            r.get::<_, i64>(4)?,
                            r.get::<_, String>(5)?,
                            r.get::<_, String>(6)?,
                            r.get::<_, rusqlite::types::Value>(7)?,
                            r.get::<_, i64>(8)?,
                            r.get::<_, i64>(9)?,
                            r.get::<_, String>(10)?,
                        )
                    ))
                },
            )
            .unwrap()
    };
    let before = row(&col);
    for content in [
        format!(
            "{THREE_HEAD}#guid column:1\n{}\tq\tback\ty\tz\n",
            cell(&guid)
        ),
        format!("{THREE_HEAD}q\tback\ty\tz\n"),
    ] {
        let log = import(&mut col, &content, |_| {});
        assert_eq!(log.duplicate.len(), 1, "identical row logs `duplicate`");
        assert!(log.updated.is_empty() && log.first_field_match.is_empty());
        let card3 = card_of(&col, nid, 2).expect("missing card generated");
        assert_eq!(deck_name_of(&col, card3.deck_id), "R");
        assert_eq!(row(&col), before, "the note row is not written");
        col.storage
            .db()
            .execute("DELETE FROM cards WHERE id = ?1", [card3.id.0])
            .unwrap();
    }
}

#[test]
fn update_deck_guards_shared_deck_override_and_other_modes() {
    // Shared deck: all cards in A → the new card joins them, not R.
    let mut col = col();
    let (nid, guid) = three_split(&mut col, "q", "");
    let a = col.get_deck_by_name("A").unwrap().unwrap().id;
    let card2 = card_of(&col, nid, 1).unwrap();
    col.set_deck(&[card2.id], a).unwrap();
    import(
        &mut col,
        &format!(
            "{THREE_HEAD}#guid column:1\n{}\tq\tback\ty\tz\n",
            cell(&guid)
        ),
        |_| {},
    );
    assert_eq!(card_of(&col, nid, 2).unwrap().deck_id, a);

    // Template override wins over the row's deck.
    let mut col = self::col();
    let (nid, _) = three_split(&mut col, "q", "");
    let o = col.get_deck_by_name("O").unwrap().unwrap().id;
    let mut nt = col.get_notetype_by_name("Three").unwrap().unwrap();
    nt.templates[2].config.target_deck_id = Some(o);
    col.update_notetype(nt).unwrap();
    import(&mut col, &format!("{THREE_HEAD}q\tback\ty\tz\n"), |_| {});
    assert_eq!(card_of(&col, nid, 2).unwrap().deck_id, o);

    // Preserve: the note and its cards stay as they are.
    let mut col = self::col();
    let (nid, _) = three_split(&mut col, "q", "");
    let log = import(&mut col, &format!("{THREE_HEAD}q\tback\ty\tz\n"), |m| {
        m.dupe_resolution = CsvDupeResolution::Preserve;
    });
    assert_eq!(log.first_field_match.len(), 1);
    assert!(card_of(&col, nid, 2).is_none());
    assert_eq!(col.get_note(nid).unwrap().unwrap().fields[3], "");

    // Duplicate: a new note in R; the matched note gets nothing.
    let log = import(&mut col, &format!("{THREE_HEAD}q\tback\ty\tz\n"), |m| {
        m.dupe_resolution = CsvDupeResolution::Duplicate;
    });
    assert_eq!(log.first_field_match.len(), 1);
    assert!(card_of(&col, nid, 2).is_none());
    let new_id = log.first_field_match[0].id;
    assert_ne!(new_id, nid);
    assert_eq!(
        deck_name_of(&col, card_of(&col, new_id, 2).unwrap().deck_id),
        "R"
    );
}

#[test]
fn undoing_the_import_removes_generated_cards() {
    let mut col = col();
    let (nid, guid) = three_split(&mut col, "q", "z");
    let card3 = card_of(&col, nid, 2).unwrap();
    col.storage
        .db()
        .execute("DELETE FROM cards WHERE id = ?1", [card3.id.0])
        .unwrap();
    // An identical row (missing card only), then a changed row (field + card).
    let f = file(&format!(
        "{THREE_HEAD}#guid column:1\n{}\tq\tback\ty\tz\n",
        cell(&guid)
    ));
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    col.import_csv(&f.0, meta, &JobContext::none()).unwrap();
    assert!(card_of(&col, nid, 2).is_some());
    col.undo().unwrap();
    assert!(card_of(&col, nid, 2).is_none());

    let (nid2, guid2) = three_split(&mut col, "q2", "");
    let f = file(&format!(
        "{THREE_HEAD}#guid column:1\n{}\tq2\tback\ty\tz\n",
        cell(&guid2)
    ));
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    col.import_csv(&f.0, meta, &JobContext::none()).unwrap();
    assert!(card_of(&col, nid2, 2).is_some());
    col.undo().unwrap();
    assert!(card_of(&col, nid2, 2).is_none());
    assert_eq!(col.get_note(nid2).unwrap().unwrap().fields[3], "");
}

// --- export ---

fn add_basic(col: &mut Collection, front: &str, back: &str, tags: &[&str]) -> NoteId {
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let mut note = col.new_note(basic.id).unwrap();
    note.fields = s(&[front, back]);
    note.tags = s(tags);
    col.add_note(&mut note, DeckId(1)).unwrap().output
}

fn export(col: &mut Collection, options: ExportNoteCsvOptions) -> (u32, String) {
    let f = file("");
    let n = col
        .export_note_csv(&f.0, options, &JobContext::none())
        .unwrap();
    (n, std::fs::read_to_string(&f.0).unwrap())
}

fn options(with_html: bool, all: bool) -> ExportNoteCsvOptions {
    ExportNoteCsvOptions {
        scope: ExportScope::WholeCollection,
        with_html,
        with_tags: all,
        with_deck: all,
        with_notetype: all,
        with_guid: all,
    }
}

#[test]
fn export_matches_anki_output() {
    let mut col = col();
    add_basic(&mut col, "q1", "a1", &[]);
    add_basic(&mut col, "a#b", "a;b c,d", &["x"]);
    add_basic(
        &mut col,
        "#start",
        "<b>bold</b><br>line&amp;<img src=\"p.jpg\">",
        &[],
    );
    add_basic(&mut col, "", "", &[]);

    let mut tags_only = options(true, false);
    tags_only.with_tags = true;
    let (n, out) = export(&mut col, tags_only);
    assert_eq!(n, 4);
    assert_eq!(
        out,
        "#separator:tab\n#html:true\n#tags column:3\nq1\ta1\t\n\"a#b\"\ta;b c,d\tx\n\
         \"#start\"\t\"<b>bold</b><br>line&amp;<img src=\"\"p.jpg\"\">\"\t\n\t\t\n"
    );
    let (_, out) = export(&mut col, options(false, false));
    assert_eq!(
        out,
        "#separator:tab\n#html:false\nq1\ta1\n\"a#b\"\ta;b c,d\n\"#start\"\tbold line&\n\t\n"
    );
}

#[test]
fn export_with_all_columns_round_trips() {
    let mut col = col();
    let id = add_basic(&mut col, "q", "a", &["t1", "t2"]);
    let guid = col.get_note(id).unwrap().unwrap().guid;
    let (_, out) = export(&mut col, options(true, true));
    let quoted_guid = {
        let mut row = String::new();
        parse::write_record(&mut row, std::slice::from_ref(&guid), CsvDelimiter::Tab);
        row.trim_end().to_owned()
    };
    assert_eq!(
        out,
        format!(
            "#separator:tab\n#html:true\n#guid column:1\n#notetype column:2\n#deck column:3\n\
             #tags column:6\n{quoted_guid}\tBasic\tDefault\tq\ta\tt1 t2\n"
        )
    );

    // Re-importing the export into the same collection updates nothing.
    let log = import(&mut col, &out, |_| {});
    assert_eq!(log.duplicate.len(), 1);
    assert_eq!(fields(&col).len(), 1);
}

#[test]
fn export_scope_deck_includes_children() {
    let mut col = col();
    add_basic(&mut col, "in default", "", &[]);
    import(&mut col, "#deck:P::C\nchild\tx\n", |_| {});
    let parent = col.get_deck_by_name("P").unwrap().unwrap().id;
    let mut opts = options(true, false);
    opts.scope = ExportScope::Deck(parent);
    let (n, out) = export(&mut col, opts);
    assert_eq!(n, 1);
    assert!(out.ends_with("child\tx\n"));
}

// --- one meaning of "this deck" (EXPORT-SCOPE-MEANINGS, master option A) ---

/// The CP08b probe's collection: `lang`, its child `lang::X`, a filtered deck `Filt` holding the
/// card of a note whose home is `lang`, and a child renamed by raw SQL to `LANG::Y` (a case
/// mismatch Jade's own API can't make). Returns (lang, filt).
fn scope_probe(col: &mut Collection) -> (DeckId, DeckId) {
    use crate::decks::{FilteredDeck, FilteredSearchOrder, FilteredSearchTerm};
    use crate::scheduler::filtered::FilteredDeckForUpdate;
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let add = |col: &mut Collection, front: &str, did: DeckId| {
        let mut note = col.new_note(basic.id).unwrap();
        note.fields = s(&[front, ""]);
        col.add_note(&mut note, did).unwrap();
    };
    let lang = col.add_deck("lang").unwrap().output;
    add(col, "inFilteredHomeLang", lang);
    let filt = col
        .add_or_update_filtered_deck(FilteredDeckForUpdate {
            id: DeckId(0),
            name: "Filt".into(),
            config: FilteredDeck {
                reschedule: true,
                search_terms: vec![FilteredSearchTerm {
                    search: "deck:lang".into(),
                    limit: 100,
                    order: FilteredSearchOrder::Due,
                }],
                preview_again_secs: 60,
                preview_hard_secs: 600,
                preview_good_secs: 0,
            },
        })
        .unwrap()
        .output;
    let child = col.add_deck("lang::X").unwrap().output;
    add(col, "inChild", child);
    let y = col.add_deck("lang::Y").unwrap().output;
    col.storage
        .db()
        .execute(
            "UPDATE decks SET name = ?1 WHERE id = ?2",
            rusqlite::params!["LANG\x1fY", y.0],
        )
        .unwrap();
    add(col, "inCaseMismatchChild", y);
    (lang, filt)
}

/// First fields of the CSV note export of `deck`, in file order.
fn csv_fronts(col: &mut Collection, deck: DeckId) -> Vec<String> {
    let mut opts = options(false, false);
    opts.scope = ExportScope::Deck(deck);
    let (_, out) = export(col, opts);
    out.lines()
        .filter(|l| !l.starts_with('#'))
        .map(|l| l.split('\t').next().unwrap_or("").to_owned())
        .collect()
}

#[test]
fn csv_export_of_a_filtered_deck_holds_its_cards_notes() {
    let mut col = col();
    let (_, filt) = scope_probe(&mut col);
    assert_eq!(csv_fronts(&mut col, filt), s(&["inFilteredHomeLang"]));
}

#[test]
fn csv_export_includes_a_case_mismatched_child() {
    let mut col = col();
    let (lang, _) = scope_probe(&mut col);
    assert!(csv_fronts(&mut col, lang).contains(&"inCaseMismatchChild".to_owned()));
}

#[test]
fn csv_export_includes_a_note_filtered_away_from_its_home() {
    let mut col = col();
    let (lang, _) = scope_probe(&mut col);
    // The documented EXPORT-DECK-ODID superset: real Anki's CSV leaves this note out.
    assert!(csv_fronts(&mut col, lang).contains(&"inFilteredHomeLang".to_owned()));
}

#[test]
fn csv_and_apkg_select_the_same_notes_for_a_deck() {
    let mut col = col();
    let (lang, filt) = scope_probe(&mut col);
    for deck in [filt, lang] {
        let apkg: HashSet<String> = col
            .export_card_ids(&ExportScope::Deck(deck))
            .unwrap()
            .into_iter()
            .map(|cid| {
                let nid = col.get_card(cid).unwrap().unwrap().note_id;
                col.get_note(nid).unwrap().unwrap().fields[0].clone()
            })
            .collect();
        let csv: HashSet<String> = csv_fronts(&mut col, deck).into_iter().collect();
        assert_eq!(csv, apkg, "deck {deck:?}");
    }
}

// --- owner answers (FIX-IMPORT-ANS) ---

#[test]
fn a_q6_numeric_ids_out_of_range_are_errors() {
    let mut col = col();
    let too_big = (1i64 << 53) + 1;
    let f = file(&format!(
        "#separator:tab\n#notetype column:1\n{too_big}\tq\ta\n"
    ));
    let meta = col.get_csv_metadata(&f.0, None, None, None).unwrap();
    let err = col.import_csv(&f.0, meta, &JobContext::none()).unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::ImportFailed);
    let details = err.details.unwrap();
    assert_eq!(details["reason"], "idOutOfRange");
    assert!(details["object"].as_str().unwrap().starts_with("note type"));
    let f = file(&format!("#deck:{too_big}\nq\ta\n"));
    assert!(col.get_csv_metadata(&f.0, None, None, None).is_err());
}

#[test]
fn a_q20_csv_deck_names_drop_empty_parts() {
    let mut col = col();
    let log = import(
        &mut col,
        "#separator:tab\n#deck column:1\nA::::B\tq\ta\n",
        |_| {},
    );
    assert_eq!(log.new.len(), 1);
    assert!(col.get_deck_by_name("A::B").unwrap().is_some());
    assert_eq!(log.fixed_values, 1);
}

#[test]
fn export_reports_progress_and_can_be_cancelled() {
    let mut col = col();
    add_basic(&mut col, "q", "a", &[]);
    let token = crate::progress::CancellationToken::new();
    token.cancel();
    let job = JobContext::new(token, |_| {});
    let f = file("");
    assert!(
        col.export_note_csv(&f.0, options(true, false), &job)
            .is_err()
    );
    let seen = std::sync::Arc::new(std::sync::atomic::AtomicU32::new(0));
    let counter = seen.clone();
    let job = JobContext::new(crate::progress::CancellationToken::new(), move |_| {
        counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    });
    assert_eq!(
        col.export_note_csv(&f.0, options(true, false), &job)
            .unwrap(),
        1
    );
    assert!(seen.load(std::sync::atomic::Ordering::Relaxed) > 0);
}

// --- CSV rows with a guid, replayed from real Anki (CSV-GUID-PARITY) ---

const CSV_GUID: &str = include_str!("../../../../testkit/fixtures/parity/csv_guid.json");

/// The target collection `tools/parity/gen_csv_guid.py` builds, with every note's mtime at 1.
fn csv_guid_target() -> Collection {
    let mut col = col();
    for (guid, notetype, fields) in [
        ("g_known", "Basic", ["q1", "a1"]),
        ("g_same", "Basic", ["q3", "a3"]),
        ("g_other", "Cloze", ["{{c1::q2}}", "x"]),
        ("g_ff", "Basic", ["qff", "aff"]),
    ] {
        let nt = col.get_notetype_by_name(notetype).unwrap().unwrap();
        let mut note = col.new_note(nt.id).unwrap();
        note.guid = guid.to_owned();
        note.fields = s(&fields);
        col.add_note(&mut note, DeckId(1)).unwrap();
    }
    col.storage
        .db()
        .execute("UPDATE notes SET mod = 1", [])
        .unwrap();
    col
}

fn previews(notes: &[LogNote]) -> Vec<String> {
    notes.iter().map(|n| n.preview.clone()).collect()
}

/// Notes as the fixture records them: guid ("*" for one we did not choose), note type, fields,
/// tags and whether the importer wrote the note.
fn csv_guid_snapshot(col: &Collection, allowed: &[&str]) -> serde_json::Value {
    let notes = all_notes(col)
        .into_iter()
        .map(|n| {
            let guid = if allowed.contains(&n.guid.as_str()) {
                n.guid.as_str()
            } else {
                "*"
            };
            serde_json::json!({
                "guid": guid,
                "notetype": col.get_notetype(n.notetype_id).unwrap().unwrap().name,
                "fields": n.fields,
                "tags": n.tags.join(" "),
                "modChanged": n.mtime.0 != 1,
            })
        })
        .collect();
    serde_json::Value::Array(notes)
}

#[test]
fn csv_guid_matches_real_anki() {
    // Anki looks a row up by its guid when it has one and only falls back to the first field
    // when the guid is empty (`text/import.rs:318-335`); the log names follow `import_note`
    // and `DuplicateUpdateResult::log` (`:354-370`, `:401-428`, `:486-499`).
    let fixture: serde_json::Value = serde_json::from_str(CSV_GUID).unwrap();
    let header = fixture["header"].as_str().unwrap();
    let known = ["g_known", "g_same", "g_other", "g_ff"];
    let mut failures = Vec::new();
    for (name, case) in fixture["cases"].as_object().unwrap() {
        let row: Vec<&str> = case["row"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        for (option, resolution) in [
            ("update", CsvDupeResolution::Update),
            ("preserve", CsvDupeResolution::Preserve),
            ("duplicate", CsvDupeResolution::Duplicate),
        ] {
            let want = &case["options"][option];
            let mut col = csv_guid_target();
            let log = import(&mut col, &format!("{header}{}\n", row.join("\t")), |m| {
                m.dupe_resolution = resolution;
            });
            let mut allowed = known.to_vec();
            allowed.push(row[0]);
            let got = serde_json::json!({
                "new": previews(&log.new),
                "updated": previews(&log.updated),
                "duplicate": previews(&log.duplicate),
                "conflicting": previews(&log.conflicting),
                "firstFieldMatch": previews(&log.first_field_match),
                "notes": csv_guid_snapshot(&col, &allowed),
            });
            if &got != want {
                failures.push(format!("{name}/{option}:\n  anki {want}\n  ours {got}"));
            }
        }
    }
    assert!(
        failures.is_empty(),
        "{} differences from real Anki:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

// --- missing, blank or HTML-only first fields, replayed from real Anki (CSV-FIRST-FIELD-ADD) ---

const CSV_FIRST_FIELD: &str =
    include_str!("../../../../testkit/fixtures/parity/csv_first_field.json");

/// Notes as `gen_csv_first_field.py` records them: guid ("*" for one we did not choose), note
/// type, fields, and each card's ord and deck name.
fn csv_first_field_snapshot(col: &Collection, allowed: &[&str]) -> serde_json::Value {
    let notes = all_notes(col).into_iter().map(|n| {
        let guid = if allowed.contains(&n.guid.as_str()) {
            n.guid.as_str()
        } else {
            "*"
        };
        let mut cards = col.get_cards_of_note(n.id).unwrap();
        cards.sort_by_key(|c| c.template_idx);
        let cards: Vec<_> = cards
            .iter()
            .map(|c| serde_json::json!([c.template_idx, deck_name_of(col, c.deck_id)]))
            .collect();
        serde_json::json!({
            "guid": guid,
            "notetype": col.get_notetype(n.notetype_id).unwrap().unwrap().name,
            "fields": n.fields,
            "cards": cards,
        })
    });
    serde_json::Value::Array(notes.collect())
}

/// Anki logs the stripped first field as is; Jade's log preview is that text on one trimmed line
/// (`preview_of`, text/mod.rs:100), so a blank first field previews as "". Compare on that.
fn trim_log_previews(anki: &serde_json::Value) -> serde_json::Value {
    let mut out = anki.clone();
    for (key, value) in out.as_object_mut().unwrap() {
        if key != "notes" {
            for v in value.as_array_mut().unwrap() {
                *v = serde_json::json!(v.as_str().unwrap().trim());
            }
        }
    }
    out
}

#[test]
fn csv_first_field_matches_real_anki() {
    // Anki skips only a present, literally empty first cell (`text/import.rs:251-254`,
    // `:602-604`); every other row is looked up (`:318-335`, no checksum for a `None` first
    // field, `:633-638`) and else added with card 0 (`notetype/cardgen.rs:96-117`, `:253-266`).
    let fixture: serde_json::Value = serde_json::from_str(CSV_FIRST_FIELD).unwrap();
    let header = fixture["header"].as_str().unwrap();
    let mut failures = Vec::new();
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
            let want = &trim_log_previews(&case["options"][option]);
            let mut col = col();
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
            let content = format!("{}{}\n", header.replace("{html}", html), row.join("\t"));
            let log = import(&mut col, &content, |m| {
                m.dupe_resolution = resolution;
                m.field_columns = columns.clone();
            });
            let got = serde_json::json!({
                "new": previews(&log.new),
                "updated": previews(&log.updated),
                "duplicate": previews(&log.duplicate),
                "conflicting": previews(&log.conflicting),
                "firstFieldMatch": previews(&log.first_field_match),
                "emptyFirstField": previews(&log.empty_first_field),
                "notes": csv_first_field_snapshot(&col, &["g_known", "g_extra", row[0]]),
            });
            if &got != want {
                failures.push(format!("{name}/{option}:\n  anki {want}\n  ours {got}"));
            }
        }
    }
    assert!(
        failures.is_empty(),
        "{} differences from real Anki:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

// --- a row's deck: id first, normal decks only, unknown id skipped (TEXT-IMPORT-DECK-ID) ---
// Anki 26.09.4 `rslib/src/import_export/text/`: a cell is `NameOrId::parse` (csv/metadata.rs:599-607),
// looked up among NORMAL decks only (import.rs:149-160 `get_all_normal_deck_names`): an id first,
// then a deck named that number (:174-184). A name not found is created (:276-290); an id not found
// skips the row into `missing_deck` (:257-267). The `#deck:` header creates even a number (:161-167).

const DECK_COL: &str = "#separator:tab\n#deck column:1\n";

fn deck_named(col: &Collection, name: &str) -> DeckId {
    col.get_deck_by_name(name).unwrap().unwrap().id
}

fn note_deck(col: &Collection) -> DeckId {
    let notes = all_notes(col);
    assert_eq!(notes.len(), 1);
    col.get_cards_of_note(notes[0].id).unwrap()[0].deck_id
}

#[test]
fn unknown_deck_id_in_a_row_is_skipped_and_logged() {
    let mut col = col();
    let decks_before = col.get_all_decks().unwrap().len();
    let log = import(&mut col, &format!("{DECK_COL}12345\tq\ta\n"), |_| {});
    assert!(log.new.is_empty());
    assert_eq!(previews(&log.missing_deck), vec!["q".to_owned()]);
    assert!(all_notes(&col).is_empty());
    assert!(col.get_deck_by_name("12345").unwrap().is_none());
    assert_eq!(col.get_all_decks().unwrap().len(), decks_before);
}

#[test]
fn row_deck_id_finds_the_normal_deck() {
    let mut col = col();
    let a = col.get_or_create_normal_deck("A").unwrap();
    let log = import(&mut col, &format!("{DECK_COL}{}\tq\ta\n", a.0), |_| {});
    assert_eq!(log.new.len(), 1);
    assert_eq!(note_deck(&col), a);
}

#[test]
fn row_number_without_such_id_finds_the_deck_with_that_name() {
    let mut col = col();
    let named = col.get_or_create_normal_deck("777").unwrap();
    assert!(col.get_deck(DeckId(777)).unwrap().is_none());
    let log = import(&mut col, &format!("{DECK_COL}777\tq\ta\n"), |_| {});
    assert_eq!(log.new.len(), 1);
    assert!(log.missing_deck.is_empty());
    assert_eq!(note_deck(&col), named);
}

#[test]
fn row_deck_id_wins_over_a_deck_named_that_number() {
    let mut col = col();
    let a = col.get_or_create_normal_deck("A").unwrap();
    let b = col.get_or_create_normal_deck(&a.0.to_string()).unwrap();
    assert_ne!(a, b);
    let log = import(&mut col, &format!("{DECK_COL}{}\tq\ta\n", a.0), |_| {});
    assert_eq!(log.new.len(), 1);
    assert_eq!(note_deck(&col), a);
}

#[test]
fn header_deck_number_unknown_is_created_by_name() {
    let mut col = col();
    let log = import(&mut col, "#separator:tab\n#deck:12345\nq\ta\n", |_| {});
    assert_eq!(log.new.len(), 1);
    assert!(log.missing_deck.is_empty());
    assert_eq!(note_deck(&col), deck_named(&col, "12345"));
}

/// A filtered deck named "F" holding the one existing note's card.
fn with_filtered_deck(col: &mut Collection) -> DeckId {
    use crate::decks::{FilteredDeck, FilteredSearchOrder, FilteredSearchTerm};
    use crate::scheduler::filtered::FilteredDeckForUpdate;
    add_basic(col, "existing", "x", &[]);
    col.add_or_update_filtered_deck(FilteredDeckForUpdate {
        id: DeckId(0),
        name: "F".into(),
        config: FilteredDeck {
            reschedule: true,
            search_terms: vec![FilteredSearchTerm {
                search: "deck:Default".into(),
                limit: 100,
                order: FilteredSearchOrder::Due,
            }],
            preview_again_secs: 60,
            preview_hard_secs: 600,
            preview_good_secs: 0,
        },
    })
    .unwrap()
    .output
}

#[test]
fn filtered_deck_id_in_a_row_is_missing_and_its_name_makes_a_new_normal_deck() {
    let mut col = col();
    let f = with_filtered_deck(&mut col);
    // Its id: not among the normal decks → skipped (import.rs:149-160, :174-184).
    let log = import(&mut col, &format!("{DECK_COL}{}\tq\ta\n", f.0), |_| {});
    assert!(log.new.is_empty());
    assert_eq!(previews(&log.missing_deck), vec!["q".to_owned()]);
    assert_eq!(all_notes(&col).len(), 1);
    // Its name: not a normal deck name → a normal deck is added, made unique as "F+"
    // (import.rs:281-284 `add_deck_inner` → decks/addupdate.rs:39-48 → decks/name.rs:153-165).
    let log = import(&mut col, &format!("{DECK_COL}F\tq2\ta\n"), |_| {});
    assert_eq!(log.new.len(), 1);
    let plus = col.get_deck_by_name("F+").unwrap().unwrap();
    assert!(!plus.is_filtered());
    let card = col.get_cards_of_note(log.new[0].id).unwrap()[0].clone();
    assert_eq!(card.deck_id, plus.id);
    assert!(col.get_deck(f).unwrap().unwrap().is_filtered());
}

#[test]
fn a_file_without_a_deck_defaults_to_a_normal_deck_while_a_filtered_deck_is_current() {
    let mut col = col();
    let f = with_filtered_deck(&mut col);
    assert_eq!(col.current_deck_id().unwrap(), f); // saving made it current
    let csv = file("q\ta\n");
    // csv/metadata.rs:222-229 `defaults_for_adding(DeckId(0))`: never the filtered deck.
    let meta = col.get_csv_metadata(&csv.0, None, None, None).unwrap();
    assert_eq!(meta.deck_id, Some(DeckId::DEFAULT));
}

// --- CSV-UPDATE-KEEP-UNMAPPED: an update overwrites only the cells the row has ---
// Anki: `gather_note_fields` (csv/import.rs:172-186) gives None for an unmapped field or a
// cell past the row's end; `ForeignNote::into_native` (text/import.rs:587-594) overwrites only
// `Some`, onto a clone of the existing note (`update_with_note`, :401-428).

fn three_fields(col: &Collection, nid: NoteId) -> Vec<String> {
    col.get_note(nid).unwrap().unwrap().fields
}

#[test]
fn update_keeps_a_field_with_no_mapped_column() {
    let mut col = col();
    let (nid, _) = three_split(&mut col, "q", "z");
    let log = import(&mut col, &format!("{THREE_HEAD}q\tB2\tY2\tZ2\n"), |m| {
        m.field_columns = vec![Some(1), Some(2), None, Some(4)];
    });
    assert_eq!(log.first_field_match.len(), 1);
    assert_eq!(three_fields(&col, nid), s(&["q", "B2", "y", "Z2"]));
}

#[test]
fn update_keeps_the_fields_past_a_short_row() {
    let mut col = col();
    let (nid, _) = three_split(&mut col, "q", "z");
    // The first row is full width, so all four fields are mapped; the second row is short.
    let log = import(
        &mut col,
        &format!("{THREE_HEAD}other\tx\t\t\nq\tB2\n"),
        |_| {},
    );
    assert_eq!(log.duplicate.len(), 1);
    assert_eq!(log.first_field_match.len(), 1);
    assert_eq!(three_fields(&col, nid), s(&["q", "B2", "y", "z"]));
}

#[test]
fn update_clears_a_mapped_cell_that_is_empty() {
    let mut col = col();
    let (nid, _) = three_split(&mut col, "q", "z");
    let log = import(&mut col, &format!("{THREE_HEAD}q\tB2\t\tZ2\n"), |_| {});
    assert_eq!(log.first_field_match.len(), 1);
    assert_eq!(three_fields(&col, nid), s(&["q", "B2", "", "Z2"]));
}

#[test]
fn a_new_note_gets_empty_unmapped_and_missing_fields() {
    let mut col = col();
    three_split(&mut col, "q", "z");
    let log = import(
        &mut col,
        &format!("{THREE_HEAD}other\tx\t\t\nn1\tb1\ty1\tz1\nn2\tb2\n"),
        |m| m.field_columns = vec![Some(1), Some(2), None, Some(4)],
    );
    assert_eq!(log.new.len(), 2);
    assert_eq!(
        three_fields(&col, log.new[0].id),
        s(&["n1", "b1", "", "z1"])
    );
    assert_eq!(three_fields(&col, log.new[1].id), s(&["n2", "b2", "", ""]));
}

#[test]
fn preserve_and_duplicate_ignore_the_overlay() {
    let mut col = col();
    let (nid, _) = three_split(&mut col, "q", "z");
    let row = format!("{THREE_HEAD}q\tB2\tY2\tZ2\n");
    let unmapped = vec![Some(1), Some(2), None, Some(4)];
    let log = import(&mut col, &row, |m| {
        m.field_columns = unmapped.clone();
        m.dupe_resolution = CsvDupeResolution::Preserve;
    });
    assert_eq!(log.first_field_match.len(), 1);
    assert_eq!(three_fields(&col, nid), s(&["q", "back", "y", "z"]));
    let log = import(&mut col, &row, |m| {
        m.field_columns = unmapped;
        m.dupe_resolution = CsvDupeResolution::Duplicate;
    });
    assert_eq!(log.first_field_match.len(), 1);
    let added = log.first_field_match[0].id;
    assert_ne!(added, nid);
    assert_eq!(three_fields(&col, added), s(&["q", "B2", "", "Z2"]));
    assert_eq!(three_fields(&col, nid), s(&["q", "back", "y", "z"]));
}

#[test]
fn first_field_only_mapping_matches_and_keeps_the_rest() {
    let mut col = col();
    let (nid, _) = three_split(&mut col, "q", "z");
    let before = all_notes(&col);
    let log = import(&mut col, &format!("{THREE_HEAD}q\tB2\tY2\tZ2\n"), |m| {
        m.field_columns = vec![Some(1), None, None, None];
    });
    assert!(log.new.is_empty());
    assert_eq!(previews(&log.duplicate), vec!["q".to_owned()]);
    assert_eq!(three_fields(&col, nid), s(&["q", "back", "y", "z"]));
    assert_eq!(all_notes(&col), before);
}

#[test]
fn export_then_update_import_changes_nothing() {
    let mut col = col();
    three_split(&mut col, "q", "z");
    add_basic(&mut col, "b1", "a1", &["t"]);
    add_basic(&mut col, "b2", "", &[]);
    let before = all_notes(&col);
    let (n, out) = export(&mut col, options(true, true));
    assert_eq!(n, 4);
    let log = import(&mut col, &out, |m| {
        m.dupe_resolution = CsvDupeResolution::Update;
    });
    assert_eq!(log.duplicate.len(), 4);
    assert!(log.updated.is_empty() && log.new.is_empty());
    assert_eq!(all_notes(&col), before);
}

// --- a row with no first field (CSV-FIRST-FIELD-NONE-a) ---
// Anki skips only a present, literally empty first cell (`first_field_is_the_empty_string`,
// rslib/src/import_export/text/import.rs:252-254, :602-604). A row whose first field is `None`
// (unmapped, or past the row's end) and whose guid is known goes down the guid path in every
// dupe mode (`find_duplicates` :318-335, `import_note` :354-370). Without a known guid it is added
// (`checksum` :633-638 is None for a `None` field, so no dupes → add_note, :372-388), and so is a
// whitespace-only or HTML-only first field (CSV-FIRST-FIELD-ADD, fixture csv_first_field.json).

/// Guid in column 1, the first field unmapped, the others in columns 3-5.
const NO_FIRST: [Option<u32>; 4] = [None, Some(3), Some(4), Some(5)];

fn import_no_first(col: &mut Collection, guid: &str, mode: CsvDupeResolution) -> ImportLog {
    import(
        col,
        &format!(
            "{THREE_HEAD}#guid column:1\n{}\tIGNORED\tB2\tY2\tZ2\n",
            cell(guid)
        ),
        |m| {
            m.field_columns = NO_FIRST.to_vec();
            m.dupe_resolution = mode;
        },
    )
}

#[test]
fn no_first_field_known_guid_update_overlays_the_note() {
    let mut col = col();
    let (nid, guid) = three_split(&mut col, "q", "z");
    let notes = all_notes(&col).len();
    let log = import_no_first(&mut col, &guid, CsvDupeResolution::Update);
    assert!(log.empty_first_field.is_empty());
    assert_eq!(previews(&log.updated), vec!["q".to_owned()]);
    assert_eq!(three_fields(&col, nid), s(&["q", "B2", "Y2", "Z2"]));
    assert_eq!(all_notes(&col).len(), notes);
}

#[test]
fn no_first_field_known_guid_preserve_and_duplicate_follow_the_guid() {
    let mut col = col();
    let (nid, guid) = three_split(&mut col, "q", "z");
    let before = all_notes(&col);
    let log = import_no_first(&mut col, &guid, CsvDupeResolution::Preserve);
    assert!(log.empty_first_field.is_empty());
    assert_eq!(previews(&log.first_field_match), vec!["q".to_owned()]);
    assert_eq!(all_notes(&col), before);
    let log = import_no_first(&mut col, &guid, CsvDupeResolution::Duplicate);
    assert!(log.empty_first_field.is_empty() && log.new.is_empty());
    assert_eq!(previews(&log.duplicate), vec!["q".to_owned()]);
    assert_eq!(all_notes(&col), before);
    assert_eq!(three_fields(&col, nid), s(&["q", "back", "y", "z"]));
}

#[test]
fn no_first_field_without_guid_is_added_like_anki() {
    // No checksum for a `None` first field → no dupes → add_note (import.rs:633-638, :354-370).
    let mut col = col();
    three_split(&mut col, "q", "z");
    let notes = all_notes(&col).len();
    let log = import(&mut col, &format!("{THREE_HEAD}x\tB\tY\tZ\n"), |m| {
        m.field_columns = vec![None, Some(2), Some(3), Some(4)];
    });
    assert!(log.empty_first_field.is_empty());
    assert_eq!(previews(&log.new), vec![String::new()]);
    let after = all_notes(&col);
    assert_eq!(after.len(), notes + 1);
    assert_eq!(after[notes].fields, s(&["", "B", "Y", "Z"]));
}

#[test]
fn no_first_field_unknown_guid_is_added_like_anki() {
    // An unknown guid has no dupes (import.rs:318-335) → add_note with that guid (:580-582).
    let mut col = col();
    three_split(&mut col, "q", "z");
    let notes = all_notes(&col).len();
    let log = import_no_first(&mut col, "unknownGuid", CsvDupeResolution::Update);
    assert!(log.empty_first_field.is_empty());
    assert_eq!(log.new.len(), 1);
    let after = all_notes(&col);
    assert_eq!(after.len(), notes + 1);
    assert_eq!(after[notes].guid, "unknownGuid");
    assert_eq!(after[notes].fields, s(&["", "B2", "Y2", "Z2"]));
}

#[test]
fn only_a_literally_empty_first_field_is_skipped_like_anki() {
    // Anki skips only "" (import.rs:251-254, :602-604); it adds "   " and "<br>" (HTML on).
    for (first, skipped) in [("   ", false), ("<br>", false), ("", true)] {
        let mut col = col();
        three_split(&mut col, "q", "z");
        let notes = all_notes(&col).len();
        let log = import(&mut col, &format!("{THREE_HEAD}{first}\tB\tY\tZ\n"), |_| {});
        assert_eq!(
            log.empty_first_field.len(),
            usize::from(skipped),
            "{first:?}"
        );
        assert_eq!(log.new.len(), usize::from(!skipped), "{first:?}");
        assert_eq!(
            all_notes(&col).len(),
            notes + usize::from(!skipped),
            "{first:?}"
        );
    }
}

/// A present but empty first cell is skipped even when the row's guid is known: Anki skips a
/// literal "" before any lookup (`text/import.rs:252-254`), so only a `None` first field follows
/// the guid.
#[test]
fn empty_first_cell_with_a_known_guid_is_skipped_like_anki() {
    let mut col = col();
    let (nid, guid) = three_split(&mut col, "q", "z");
    let before = all_notes(&col);
    let log = import(
        &mut col,
        &format!(
            "{THREE_HEAD}#guid column:1\n{}\t\tB2\tY2\tZ2\n",
            cell(&guid)
        ),
        |m| {
            m.field_columns = vec![Some(2), Some(3), Some(4), Some(5)];
            m.dupe_resolution = CsvDupeResolution::Update;
        },
    );
    assert_eq!(log.empty_first_field.len(), 1);
    assert!(log.updated.is_empty());
    assert_eq!(all_notes(&col), before);
    assert_eq!(three_fields(&col, nid), s(&["q", "back", "y", "z"]));
}

// --- the column numbers the import sheet gets and sends back (IMPORT-SAFETY) ---

/// Also read by app/src/features/import/csv-contract.test.tsx, which makes the same edits in the
/// import sheet and expects the same metadata. `JADE_UPDATE_FIXTURES=1` rewrites it.
const CSV_COLUMNS: &str = "../testkit/fixtures/csv_columns.json";

#[test]
fn csv_columns_are_one_based_and_an_edited_mapping_fills_the_right_field() {
    const CSV: &str = "#separator:tab\n#html:false\n\
        #columns:Front\tBack\tTopic\tPlace\tKind\tKey\n#tags column:3\n\
        el gato\tthe cat\tlang::es\tSpanish\tBasic (and reversed card)\tkey-1\n";
    // One edit per target, as the sheet makes it: the column leaves its old target.
    type Edit = fn(&mut CsvMetadata);
    let edits: [(&str, u32, Edit); 5] = [
        ("Front", 2, |m| m.field_columns = vec![Some(2), None]),
        ("Tags", 4, |m| m.tags_column = Some(4)),
        ("Deck", 4, |m| m.deck_column = Some(4)),
        ("Note type", 5, |m| m.notetype_column = Some(5)),
        ("ID", 6, |m| m.guid_column = Some(6)),
    ];
    let f = file(CSV);
    let metadata = col().get_csv_metadata(&f.0, None, None, None).unwrap();
    // Header directives and labels count from 1; the first two columns fill Front and Back.
    assert_eq!(metadata.tags_column, Some(3));
    assert_eq!(metadata.field_columns, [Some(1), Some(2)]);

    let mut cases = Vec::new();
    for (target, column, edit) in edits {
        let mut col = col();
        let mut meta = metadata.clone();
        edit(&mut meta);
        col.import_csv(&f.0, meta.clone(), &JobContext::none())
            .unwrap();
        let note = all_notes(&col).remove(0);
        let deck = col.get_cards_of_note(note.id).unwrap()[0].deck_id;
        let imported = (
            note.fields.clone(),
            note.tags.clone(),
            deck_name_of(&col, deck),
            col.get_notetype(note.notetype_id).unwrap().unwrap().name,
        );
        let expected = |fields: [&str; 2], tag: &str, deck: &str, notetype: &str| {
            (s(&fields), s(&[tag]), deck.to_owned(), notetype.to_owned())
        };
        let plain = ["el gato", "the cat"];
        let want = match target {
            "Front" => expected(["the cat", ""], "lang::es", "Default", "Basic"),
            "Tags" => expected(plain, "Spanish", "Default", "Basic"),
            "Deck" => expected(plain, "lang::es", "Spanish", "Basic"),
            "Note type" => expected(plain, "lang::es", "Default", "Basic (and reversed card)"),
            _ => expected(plain, "lang::es", "Default", "Basic"),
        };
        assert_eq!(imported, want, "{target} from column {column}");
        assert_eq!(note.guid == "key-1", target == "ID", "{target}");
        cases.push(serde_json::json!({ "target": target, "column": column, "metadata": meta }));
    }

    let actual = serde_json::json!({ "csv": CSV, "metadata": metadata, "edits": cases });
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(CSV_COLUMNS);
    if std::env::var_os("JADE_UPDATE_FIXTURES").is_some() {
        let text = serde_json::to_string_pretty(&actual).unwrap() + "\n";
        std::fs::write(&path, text).unwrap();
    }
    let committed: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_default())
            .unwrap_or_default();
    assert_eq!(actual, committed, "the committed fixture is out of date");
}

/// NAME-CAP review 3: `1::` is cleaned to the name `1`, which is not the id of Default.
#[test]
fn a_cleaned_deck_name_is_not_taken_as_an_id() {
    use crate::import_export::package::test_writer::TestDir;
    let dir = TestDir::new();
    let path = dir.file("notes.txt");
    std::fs::write(
        &path,
        "#separator:tab\n#deck column:1\n1::\tq1\ta\n::1\tq2\ta\n",
    )
    .unwrap();
    let mut col =
        Collection::new_in_memory(crate::time::FixedClock::at_secs(1_795_600_000)).unwrap();
    for _ in 0..2 {
        let meta = col.get_csv_metadata(&path, None, None, None).unwrap();
        col.import_csv(&path, meta, &JobContext::none()).unwrap();
    }
    let deck = col.get_deck_by_name("1").unwrap().expect("a deck named 1");
    assert_ne!(deck.id, DeckId::DEFAULT);
    assert_eq!(col.get_all_decks().unwrap().len(), 2);
    let cards: i64 = col
        .storage
        .db()
        .query_row(
            "SELECT count() FROM cards WHERE did = ?1",
            [deck.id.0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(cards, 2);
}

/// MEDIA-HASH-CHECK: an export over an older one replaces the file once the new one is complete,
/// so a full disk leaves the old export as it was. A second link to the old file shows whether it
/// was written into.
#[cfg(unix)]
#[test]
fn an_export_never_writes_into_the_file_it_replaces() {
    use crate::import_export::package::test_writer::TestDir;
    let dir = TestDir::new();
    let (path, link) = (dir.file("notes.txt"), dir.file("old.txt"));
    std::fs::write(&path, "the old export").unwrap();
    std::fs::hard_link(&path, &link).unwrap();
    col()
        .export_note_csv(&path, options(true, true), &JobContext::none())
        .unwrap();
    assert_eq!(std::fs::read_to_string(&link).unwrap(), "the old export");
    let new = std::fs::read_to_string(&path).unwrap();
    assert!(new.starts_with("#separator:tab"), "{new}");
    assert_eq!(dir.entries(), 2, "no other file is left");
}
