//! Draft check tests (SCHEMA-CHECK-CORE; ANALYSIS §11.6, §23). The first cases port the note
//! types manager's `logic.test.ts` (`isSchemaChange`, `nameProblem`) one for one, so the UI can
//! drop its copy of these rules.

use super::check::{NameProblem, check_notetype_draft};
use super::*;
use crate::error::AppErrorKind;
use crate::time::FixedClock;

fn field(ord: Option<u32>, name: &str) -> NoteField {
    NoteField {
        ord,
        name: name.into(),
        ..NoteField::default()
    }
}

fn template(ord: Option<u32>, name: &str, front: &str) -> CardTemplate {
    CardTemplate {
        ord,
        name: name.into(),
        config: CardTemplateConfig {
            q_format: front.into(),
            a_format: "{{FrontSide}}<hr id=answer>{{Back}}".into(),
            ..CardTemplateConfig::default()
        },
        ..CardTemplate::default()
    }
}

/// A saved normal note type: fields and templates carry their ords.
fn nt(fields: &[&str], templates: &[&str]) -> Notetype {
    Notetype {
        name: "Test".into(),
        fields: (0u32..)
            .zip(fields)
            .map(|(i, n)| field(Some(i), n))
            .collect(),
        templates: (0u32..)
            .zip(templates)
            .map(|(i, n)| template(Some(i), n, "{{Front}}"))
            .collect(),
        ..Notetype::default()
    }
}

fn basic() -> Notetype {
    nt(&["Front", "Back"], &["Card 1"])
}

fn schema(original: &Notetype, draft: &Notetype) -> bool {
    check_notetype_draft(original, draft).unwrap().schema_change
}

fn field_problem(draft: &Notetype, idx: usize) -> Option<NameProblem> {
    check_notetype_draft(draft, draft).unwrap().fields[idx]
}

fn renamed_field(name: &str, others: &[&str]) -> Option<NameProblem> {
    let names: Vec<&str> = std::iter::once(name)
        .chain(others.iter().copied())
        .collect();
    field_problem(&nt(&names, &["Card 1"]), 0)
}

fn renamed_template(name: &str, others: &[&str]) -> Option<NameProblem> {
    let names: Vec<&str> = std::iter::once(name)
        .chain(others.iter().copied())
        .collect();
    let draft = nt(&["Front", "Back"], &names);
    check_notetype_draft(&draft, &draft).unwrap().templates[0]
}

// logic.test.ts "isSchemaChange › is false for renames and options".
#[test]
fn renames_and_options_are_not_a_schema_change() {
    let a = basic();
    let mut b = a.clone();
    b.fields[0].name = "Question".into();
    b.templates[0].name = "Forward".into();
    b.config.css = ".card{}".into();
    assert!(!schema(&a, &b));
}

// Anki marks the schema modified when only the sort field moves (schemachange.rs:76-79); this
// case used to sit in the test above as "not a schema change" (SORTFIELD-SCHEMA-PARITY).
#[test]
fn sort_field_change_is_a_schema_change() {
    let a = basic();
    let mut b = a.clone();
    b.config.sort_field_idx = 1;
    assert!(schema(&a, &b));

    // Parity correction (SORTFIELD-CLAMP-PARITY): out of range clamps to the last field on save
    // (Anki rslib notetype/mod.rs:347-366), so from field 0 the sort field moves: was `!schema`.
    let mut clamped = a.clone();
    clamped.config.sort_field_idx = 9;
    assert!(schema(&a, &clamped));
}

// The old intent of the case above: an out-of-range index that clamps to the field the sort
// field already is changes nothing.
#[test]
fn out_of_range_sort_field_clamping_to_the_same_field_is_not_a_schema_change() {
    let mut a = basic();
    a.config.sort_field_idx = 1;
    let mut clamped = a.clone();
    clamped.config.sort_field_idx = 9;
    assert!(!schema(&a, &clamped));
}

// logic.test.ts "isSchemaChange › is true for added, removed and reordered fields".
#[test]
fn added_removed_and_reordered_fields_are_a_schema_change() {
    let a = basic();
    let mut added = a.clone();
    added.fields.push(field(None, "Extra"));
    assert!(schema(&a, &added));

    let mut removed = a.clone();
    removed.fields.remove(1);
    assert!(schema(&a, &removed));

    let mut reordered = a.clone();
    reordered.fields.swap(0, 1);
    assert!(schema(&a, &reordered));
}

// logic.test.ts "isSchemaChange › is true for template changes".
#[test]
fn reordered_templates_are_a_schema_change() {
    let a = nt(&["Front", "Back"], &["Card 1", "Card 2"]);
    let mut b = a.clone();
    b.templates.swap(0, 1);
    assert!(schema(&a, &b));

    let mut added = a.clone();
    added.templates.push(template(None, "Card 3", "{{Back}}"));
    assert!(schema(&a, &added));

    let mut removed = a.clone();
    removed.templates.remove(0);
    assert!(schema(&a, &removed));
}

// logic.test.ts "nameProblem › flags empty, duplicate, reserved and bad characters".
#[test]
fn name_problems_match_the_manager_rules() {
    assert_eq!(renamed_field(" ", &[]), Some(NameProblem::Empty));
    assert_eq!(
        renamed_field("front", &["Front"]),
        Some(NameProblem::Duplicate)
    );
    assert_eq!(renamed_field("Tags", &[]), Some(NameProblem::Reserved));
    assert_eq!(renamed_field("a:b", &[]), Some(NameProblem::Characters));
    assert_eq!(renamed_field("#x", &[]), Some(NameProblem::Characters));
    assert_eq!(renamed_template("Tags", &[]), None);
    assert_eq!(renamed_field("Back Extra", &["Text"]), None);
}

#[test]
fn every_forbidden_character_and_prefix_is_flagged() {
    for name in ["a{b", "a}b", "a\"b", "/x", "^x", "  #x"] {
        assert_eq!(
            renamed_field(name, &[]),
            Some(NameProblem::Characters),
            "{name}"
        );
    }
    // A trailing `#/^` survives Anki's `fix_name` (ANALYSIS §11.6), so it is fine.
    assert_eq!(renamed_field("x #/^", &[]), None);
    // Surrounding whitespace is trimmed on save, not refused.
    assert_eq!(renamed_field("  Front  ", &[]), None);
    // A name made only of forbidden prefixes is a character problem, not an empty one.
    assert_eq!(renamed_field("#", &[]), Some(NameProblem::Characters));
}

#[test]
fn every_special_field_is_reserved_case_sensitively() {
    for name in [
        "FrontSide",
        "Card",
        "CardFlag",
        "Deck",
        "Subdeck",
        "Tags",
        "Type",
        "CardID",
    ] {
        assert_eq!(
            renamed_field(name, &[]),
            Some(NameProblem::Reserved),
            "{name}"
        );
    }
    assert_eq!(renamed_field("tags", &[]), None);
}

#[test]
fn templates_only_get_empty_and_duplicate() {
    assert_eq!(renamed_template("  ", &[]), Some(NameProblem::Empty));
    assert_eq!(
        renamed_template("card 1", &["Card 1"]),
        Some(NameProblem::Duplicate)
    );
    assert_eq!(renamed_template("a:b", &[]), None);
    assert_eq!(renamed_template("Card 2", &["Card 1"]), None);
}

#[test]
fn both_duplicates_are_flagged_with_unicode_case_folding() {
    let draft = nt(&["Ä", "ä", "Back"], &["Card 1"]);
    let check = check_notetype_draft(&draft, &draft).unwrap();
    assert_eq!(
        check.fields,
        [
            Some(NameProblem::Duplicate),
            Some(NameProblem::Duplicate),
            None
        ]
    );
    // NFC: a decomposed "A + combining diaeresis" is the same name as "Ä".
    let draft = nt(&["A\u{308}", "Ä"], &["Card 1"]);
    assert_eq!(field_problem(&draft, 0), Some(NameProblem::Duplicate));
}

#[test]
fn results_are_index_aligned_with_the_draft() {
    let a = nt(&["Front", "Back"], &["Card 1", "Card 2"]);
    let mut b = a.clone();
    b.fields.push(field(None, ""));
    let check = check_notetype_draft(&a, &b).unwrap();
    assert_eq!(check.fields, [None, None, Some(NameProblem::Empty)]);
    assert_eq!(check.templates, [None, None]);
    assert!(check.schema_change);
}

/// Cloze card "templates" past the first are ignored, and template ords never change the schema
/// (cloze ords are cloze numbers), exactly like save.
#[test]
fn cloze_extra_templates_are_ignored() {
    let mut a = nt(&["Text", "Back Extra"], &["Cloze"]);
    a.config.kind = NotetypeKind::Cloze;
    let mut b = a.clone();
    b.templates.push(template(None, "Extra", "{{cloze:Text}}"));
    assert!(!schema(&a, &b));
}

#[test]
fn bad_ords_and_kind_changes_are_invalid_input() {
    let a = basic();
    let mut dup = a.clone();
    dup.fields[1].ord = Some(0);
    assert_eq!(
        check_notetype_draft(&a, &dup).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
    let mut out_of_range = a.clone();
    out_of_range.templates[0].ord = Some(5);
    assert_eq!(
        check_notetype_draft(&a, &out_of_range).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
    let mut kind = a.clone();
    kind.config.kind = NotetypeKind::Cloze;
    assert_eq!(
        check_notetype_draft(&a, &kind).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
}

/// The preview and save share `ord_changes`: for each edit, `schema_change` predicts whether
/// `update_notetype` bumps `col.scm`. Both are checked against the expected answer, so a case
/// where preview and save agree on the wrong value still fails (SORTFIELD-SCHEMA-PARITY).
#[test]
fn preview_matches_what_save_does_to_the_schema() {
    type Edit = fn(&mut Notetype);
    let edits: [(&str, bool, Edit); 8] = [
        ("rename field", false, |n| {
            n.fields[0].name = "Question".into();
        }),
        ("css", false, |n| n.config.css = ".card{color:red}".into()),
        // Anki: schemachange.rs:76-79.
        ("sort field", true, |n| n.config.sort_field_idx = 1),
        // Parity correction (SORTFIELD-CLAMP-PARITY), was `false`: clamped to the last field on
        // save (Anki rslib notetype/mod.rs:362-365), so from field 0 the sort field moves. The
        // old intent (clamping to the same field) is the test below.
        ("sort field out of range", true, |n| {
            n.config.sort_field_idx = 9;
        }),
        ("add field", true, |n| n.fields.push(field(None, "Extra"))),
        ("swap fields", true, |n| n.fields.swap(0, 1)),
        ("swap templates", true, |n| n.templates.swap(0, 1)),
        ("remove template", true, |n| {
            n.templates.remove(1);
        }),
    ];
    for (label, expected, edit) in edits {
        let clock = FixedClock::at_secs(1_710_000_000);
        let mut col = Collection::new_in_memory(clock.clone()).unwrap();
        let mut stock = nt(&["Front", "Back"], &["Card 1", "Card 2"]);
        for t in &mut stock.templates {
            t.ord = None;
        }
        for f in &mut stock.fields {
            f.ord = None;
        }
        stock.templates[1].config.q_format = "{{Back}}".into();
        let id = col.add_notetype(stock).unwrap().output;
        let original = col.get_notetype(id).unwrap().unwrap();
        let scm = col.schema_modified().unwrap();
        clock.advance_secs(10);

        let mut draft = original.clone();
        edit(&mut draft);
        let predicted = schema(&original, &draft);
        col.update_notetype(draft).unwrap();
        let bumped = col.schema_modified().unwrap() > scm;
        assert_eq!(predicted, expected, "preview: {label}");
        assert_eq!(bumped, expected, "save: {label}");
    }
}

// Preview and save agree that an out-of-range sort field clamping to the field it already is
// (the last one) is not a schema change.
#[test]
fn preview_matches_save_when_out_of_range_clamps_to_the_same_field() {
    let clock = FixedClock::at_secs(1_710_000_000);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    let mut stock = nt(&["Front", "Back"], &["Card 1"]);
    stock.templates[0].ord = None;
    for f in &mut stock.fields {
        f.ord = None;
    }
    stock.config.sort_field_idx = 1;
    let id = col.add_notetype(stock).unwrap().output;
    let original = col.get_notetype(id).unwrap().unwrap();
    assert_eq!(original.config.sort_field_idx, 1);
    let scm = col.schema_modified().unwrap();
    clock.advance_secs(10);

    let mut draft = original.clone();
    draft.config.sort_field_idx = 9;
    assert!(!schema(&original, &draft));
    col.update_notetype(draft).unwrap();
    assert_eq!(col.schema_modified().unwrap(), scm);
    let saved = col.get_notetype(id).unwrap().unwrap();
    assert_eq!(saved.config.sort_field_idx, 1);
}

// LINT-SAVE-NORMALIZE: a draft the check passes saves. The field is renamed (with a trailing
// space save trims) while the template still names the old field: save rewrites the template,
// so the lint must be clean too.
#[test]
fn draft_without_issues_saves() {
    let clock = FixedClock::at_secs(1_710_000_000);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    let mut stock = nt(&["Front", "Back"], &["Card 1"]);
    stock.templates[0].ord = None;
    for f in &mut stock.fields {
        f.ord = None;
    }
    let id = col.add_notetype(stock).unwrap().output;
    let original = col.get_notetype(id).unwrap().unwrap();
    clock.advance_secs(10);

    let mut draft = original.clone();
    draft.fields[1].name = "Answer ".into();
    let check = check_notetype_draft(&original, &draft).unwrap();
    assert!(
        check
            .template_issues
            .iter()
            .all(|c| c.front.is_empty() && c.back.is_empty()),
        "{:?}",
        check.template_issues
    );
    col.update_notetype(draft).unwrap();
    let saved = col.get_notetype(id).unwrap().unwrap();
    assert_eq!(saved.fields[1].name, "Answer");
    assert!(
        saved.templates[0].config.a_format.contains("{{Answer}}"),
        "{}",
        saved.templates[0].config.a_format
    );
}
