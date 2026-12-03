//! Template checks on save (NOTETYPE-SAVE-VALIDATION, ANALYSIS §11.7): a port of Anki's
//! `check_templates` (rslib/src/notetype/mod.rs:368-453, 479-527, 691-705).

use serde_json::{Value, json};

use super::*;
use crate::error::{AppError, AppErrorKind};
use crate::ids::DeckId;
use crate::notes::Note;
use crate::time::FixedClock;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap()
}

fn field(name: &str) -> NoteField {
    NoteField {
        name: name.into(),
        ..NoteField::default()
    }
}

fn template(name: &str, front: &str, back: &str) -> CardTemplate {
    CardTemplate {
        name: name.into(),
        config: CardTemplateConfig {
            q_format: front.into(),
            a_format: back.into(),
            ..CardTemplateConfig::default()
        },
        ..CardTemplate::default()
    }
}

/// A normal note type with fields Front/Back and one card type per `(front, back)` pair.
fn normal(sides: &[(&str, &str)]) -> Notetype {
    Notetype {
        name: "Checked".into(),
        fields: vec![field("Front"), field("Back")],
        templates: sides
            .iter()
            .enumerate()
            .map(|(i, (q, a))| template(&format!("Card {}", i + 1), q, a))
            .collect(),
        ..Notetype::default()
    }
}

/// A cloze note type with fields Text/Back Extra.
fn cloze(front: &str, back: &str) -> Notetype {
    Notetype {
        name: "Checked cloze".into(),
        config: NotetypeConfig {
            kind: NotetypeKind::Cloze,
            ..NotetypeConfig::default()
        },
        fields: vec![field("Text"), field("Back Extra")],
        templates: vec![template("Cloze", front, back)],
        ..Notetype::default()
    }
}

/// The `details` of a card type error (kind TemplateError, code cardType).
fn card_type_details<T: std::fmt::Debug>(result: Result<T>) -> Value {
    let err: AppError = result.expect_err("the save should be refused");
    assert_eq!(err.kind, AppErrorKind::TemplateError, "{err:?}");
    let details = err.details.expect("card type errors carry details");
    assert_eq!(details["code"], "cardType", "{details}");
    details
}

fn add_err(nt: Notetype) -> Value {
    card_type_details(col().add_notetype(nt))
}

fn add_ok(nt: Notetype) {
    col().add_notetype(nt).expect("the save should pass");
}

/// Stores `nt` without checks, like an .apkg import (Anki skips checks there too).
fn add_unchecked(col: &mut Collection, mut nt: Notetype) -> NotetypeId {
    col.transact(crate::ops::Op::AddNotetype, |col| {
        col.add_notetype_inner(&mut nt)
    })
    .unwrap();
    nt.id
}

// 1. Duplicate fronts.

#[test]
fn identical_fronts_are_refused_naming_the_earlier_card_type() {
    let d = add_err(normal(&[
        ("{{Front}}", "{{Back}}"),
        ("{{Back}}", "{{Front}}"),
        ("{{Front}}", "{{FrontSide}}"),
    ]));
    assert_eq!(
        d,
        json!({
            "code": "cardType", "reason": "duplicate", "template": 2,
            "notetype": "Checked", "duplicateOf": 0
        })
    );
}

#[test]
fn fronts_are_compared_as_raw_text_and_card_fronts_are_exempt() {
    // Same meaning, different text: allowed (Anki compares the raw q_format).
    add_ok(normal(&[
        ("{{Front}}", "{{Back}}"),
        ("{{ Front }}", "{{Back}}"),
    ]));
    // A front that mentions {{Card}} differs per card type, so duplicates are allowed.
    add_ok(normal(&[
        ("{{Card}} {{Front}}", "{{Back}}"),
        ("{{Card}} {{Front}}", "{{Back}}"),
    ]));
    add_ok(normal(&[
        ("{{ Card }}: {{Front}}", "{{Back}}"),
        ("{{ Card }}: {{Front}}", "{{Back}}"),
    ]));
}

/// Round 1, finding 1: Anki's `\{\{\s*Card\s*\}\}` (mod.rs:369-370) matches anywhere in the raw
/// front, so a tag preceded by extra braces still exempts a duplicate.
#[test]
fn a_card_tag_after_extra_braces_still_exempts_duplicate_fronts() {
    // The parser drops a handle's leading `{` (Anki `classify_handle`), so `{{{Card}}}` is the
    // special field Card plus the text "}": two such fronts save, as in Anki.
    add_ok(normal(&[
        ("{{{Card}}}", "{{Back}}"),
        ("{{{Card}}}", "{{Back}}"),
    ]));
    add_ok(normal(&[
        ("{{{ Card }}} {{Front}}", "{{Back}}"),
        ("{{{ Card }}} {{Front}}", "{{Back}}"),
    ]));
    // Brace runs in a comment (raw text, not parsed): the regex can start at any `{`.
    for tag in [
        "{{{Card}}}",
        "{{{ Card }}}",
        "{{{{{Card}}}}}",
        "{ {{{Card}}",
        "{{x{{Card}}",
    ] {
        let front = format!("{{{{Front}}}}<!--{tag}-->");
        col()
            .add_notetype(normal(&[(&front, "{{Back}}"), (&front, "{{Back}}")]))
            .unwrap_or_else(|e| panic!("{tag}: {e:?}"));
    }
    // Not a Card tag: still a duplicate.
    for tag in ["{ {Card}}", "{{Card}", "{{Cards}}"] {
        let front = format!("{{{{Front}}}}<!--{tag}-->");
        let d = add_err(normal(&[(&front, "{{Back}}"), (&front, "{{Back}}")]));
        assert_eq!(d["reason"], "duplicate", "{tag}: {d}");
    }
}

// 2. A front without a field.

#[test]
fn a_front_without_a_field_is_refused() {
    for front in [
        "just text",
        "",
        "{{#c1}}cloze one{{/c1}}",
        "<!-- {{Front}} -->",
    ] {
        let d = add_err(normal(&[("{{Front}}", "{{Back}}"), (front, "{{Back}}")]));
        assert_eq!(
            d,
            json!({
                "code": "cardType", "reason": "noFrontField", "template": 1,
                "notetype": "Checked"
            }),
            "front {front:?}"
        );
    }
}

#[test]
fn special_fields_empty_handles_and_conditionals_count_as_a_front_field() {
    // Anki quirks: {{Tags}} and {{}} make a front "have a field"; so does a conditional.
    for front in [
        "{{Tags}}",
        "{{}}",
        "{{#Front}}x{{/Front}}",
        "{{^Back}}x{{/Back}}",
    ] {
        add_ok(normal(&[(front, "{{Back}}")]));
    }
}

// 3. Unknown fields.

#[test]
fn an_unknown_field_is_refused_with_its_name() {
    let d = add_err(normal(&[("{{Front}}", "{{Back}}{{Bogus}}")]));
    assert_eq!(
        d,
        json!({
            "code": "cardType", "reason": "noSuchField", "template": 0,
            "notetype": "Checked", "field": "Bogus"
        })
    );
    // Names are case-sensitive, for fields and special fields alike.
    assert_eq!(add_err(normal(&[("{{front}}", "x")]))["field"], "front");
    assert_eq!(
        add_err(normal(&[("{{Front}}{{tags}}", "x")]))["field"],
        "tags"
    );
    // Filters and conditionals name fields too.
    assert_eq!(
        add_err(normal(&[("{{text:Nope}}{{Front}}", "x")]))["field"],
        "Nope"
    );
    assert_eq!(
        add_err(normal(&[("{{#Nope}}{{Front}}{{/Nope}}", "x")]))["field"],
        "Nope"
    );
}

#[test]
fn the_first_unknown_field_is_taken_front_then_back_in_order() {
    let d = add_err(normal(&[("{{Front}}{{Zed}}{{Mid}}", "{{Alpha}}")]));
    assert_eq!(d["field"], "Zed");
    let d = add_err(normal(&[("{{Front}}", "{{B1}}{{A1}}")]));
    assert_eq!(d["field"], "B1");
}

#[test]
fn special_fields_and_cloze_conditionals_are_known() {
    add_ok(normal(&[(
        "{{Front}}{{FrontSide}}{{Card}}{{CardFlag}}{{Deck}}{{Subdeck}}{{Tags}}{{Type}}{{CardID}}",
        "{{#c2}}{{Back}}{{/c2}}{{^c12}}{{Back}}{{/c12}}{{}}{{tts en_US:}}",
    )]));
}

// 4. Templates that don't parse.

#[test]
fn a_template_that_does_not_parse_is_refused_with_the_parse_error() {
    let d = add_err(normal(&[
        ("{{Front}}", "{{Back}}"),
        ("{{#Front}}x", "{{Back}}"),
    ]));
    assert_eq!(d["reason"], "templateParse");
    assert_eq!(d["template"], 1);
    assert_eq!(d["parse"]["code"], "conditionalNotClosed");
    // The back side is checked too, and parse errors win over unknown fields.
    let d = add_err(normal(&[("{{Bogus}}", "{{/Back}}")]));
    assert_eq!(d["reason"], "templateParse");
    assert_eq!(d["parse"]["code"], "conditionalNotOpen");
}

// 5. Cloze note types.

#[test]
fn a_cloze_note_type_needs_the_cloze_filter_on_both_sides() {
    for (front, back) in [
        ("{{cloze:Text}}", "{{Text}}"),
        ("{{Text}}", "{{cloze:Text}}"),
        ("{{Text}}", "{{Back Extra}}"),
    ] {
        let d = add_err(cloze(front, back));
        assert_eq!(
            d,
            json!({
                "code": "cardType", "reason": "missingCloze", "template": 0,
                "notetype": "Checked cloze"
            }),
            "{front:?} / {back:?}"
        );
    }
    add_ok(cloze("{{cloze:Text}}", "{{cloze:Text}}<br>{{Back Extra}}"));
    add_ok(cloze("{{text:cloze:Text}}", "{{cloze:Text}}"));
}

// 6. Order of the checks.

#[test]
fn checks_run_duplicates_then_each_card_type_then_cloze() {
    // A duplicate at card type 2 beats an unknown field at card type 0.
    let d = add_err(normal(&[
        ("{{Front}}", "{{Bogus}}"),
        ("{{Back}}", "{{Front}}"),
        ("{{Front}}", "{{Back}}"),
    ]));
    assert_eq!(d["reason"], "duplicate");
    // Card type 0's problem beats card type 1's.
    let d = add_err(normal(&[
        ("{{Front}}", "{{Bogus}}"),
        ("{{#x}}", "{{Back}}"),
    ]));
    assert_eq!(
        (d["reason"].clone(), d["template"].clone()),
        (json!("noSuchField"), json!(0))
    );
    // An unknown field beats a missing cloze.
    let d = add_err(cloze("{{Text}}", "{{Nope}}"));
    assert_eq!(d["reason"], "noSuchField");
}

#[test]
fn the_message_follows_anki_wording() {
    let err = col()
        .add_notetype(normal(&[
            ("{{Front}}", "{{Back}}"),
            ("{{Back}}", "{{Bogus}}"),
        ]))
        .unwrap_err();
    assert_eq!(
        err.message,
        "Card template 2 in note type 'Checked' has a problem. Field 'Bogus' not found."
    );
}

// 7. Browser formats.

#[test]
fn browser_formats_are_not_checked() {
    let mut nt = normal(&[("{{Front}}", "{{Back}}")]);
    nt.templates[0].config.q_format_browser = "{{Nope}}{{#open}}".into();
    nt.templates[0].config.a_format_browser = "{{/close}}".into();
    add_ok(nt);
}

// 8. Where the checks run.

#[test]
fn update_refuses_an_invalid_save_and_rolls_everything_back() {
    let mut col = col();
    let ntid = col
        .add_notetype(normal(&[("{{Front}}", "{{Back}}")]))
        .unwrap()
        .output;
    let mut note = Note {
        notetype_id: ntid,
        fields: vec!["f".into(), "b".into()],
        ..Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    let before = col.get_notetype(ntid).unwrap().unwrap();

    // Rename Back -> Answer (a schema change that rewrites templates) and add a bad card type.
    let mut edited = before.clone();
    edited.fields[1].name = "Answer".into();
    edited
        .templates
        .push(template("Card 2", "{{Answer}}", "{{Missing}}"));
    let d = card_type_details(col.update_notetype(edited));
    assert_eq!(
        (d["reason"].clone(), d["field"].clone()),
        (json!("noSuchField"), json!("Missing"))
    );

    assert_eq!(col.get_notetype(ntid).unwrap().unwrap(), before);
    assert_eq!(col.get_cards_of_note(note.id).unwrap().len(), 1);
}

#[test]
fn a_field_rename_is_checked_after_the_templates_are_rewritten() {
    let mut col = col();
    let ntid = col
        .add_notetype(normal(&[("{{Front}}", "{{Back}}")]))
        .unwrap()
        .output;
    let mut edited = col.get_notetype(ntid).unwrap().unwrap();
    edited.fields[1].name = "Answer".into();
    col.update_notetype(edited).unwrap();
    let stored = col.get_notetype(ntid).unwrap().unwrap();
    assert_eq!(stored.templates[0].config.a_format, "{{Answer}}");
}

#[test]
fn clone_refuses_an_invalid_note_type() {
    let mut col = col();
    let ntid = add_unchecked(&mut col, normal(&[("{{Front}}", "{{Bogus}}")]));
    let d = card_type_details(col.clone_notetype(ntid, "Copy"));
    assert_eq!(d["notetype"], "Copy");
    assert!(col.get_notetype_by_name("Copy").unwrap().is_none());
}

/// Round 1, nit 5: Anki checks in `prepare_for_update`, before `ensure_notetype_name_unique`
/// and the insert (mod.rs:748-750, 764-765), so the error names the note type as given and a
/// card type error wins over a taken id.
#[test]
fn checks_run_before_the_name_is_made_unique_and_the_id_is_taken() {
    let mut col = col();
    let taken = col
        .add_notetype(normal(&[("{{Front}}", "{{Back}}")]))
        .unwrap()
        .output;
    let invalid = || normal(&[("{{Front}}", "{{Bogus}}")]);

    // Add: same name as the stored one.
    let d = card_type_details(col.add_notetype(invalid()));
    assert_eq!(d["notetype"], "Checked");
    // Add: an id that is already taken.
    let d = card_type_details(col.add_notetype(Notetype {
        id: taken,
        ..invalid()
    }));
    assert_eq!(d["reason"], "noSuchField");
    // Update: renamed onto another note type's name.
    let other = add_unchecked(
        &mut col,
        Notetype {
            name: "Other".into(),
            ..invalid()
        },
    );
    let mut edited = col.get_notetype(other).unwrap().unwrap();
    edited.name = "Checked".into();
    assert_eq!(
        card_type_details(col.update_notetype(edited))["notetype"],
        "Checked"
    );
    // Clone: onto a taken name.
    assert_eq!(
        card_type_details(col.clone_notetype(other, "Checked"))["notetype"],
        "Checked"
    );
}

#[test]
fn every_stock_note_type_passes_the_checks() {
    let mut col = col();
    for kind in super::stock::ALL_STOCK_KINDS {
        let nt = col.stock_notetype(kind).unwrap();
        col.add_notetype(nt)
            .unwrap_or_else(|e| panic!("{kind:?}: {e:?}"));
    }
}

// 9. Note types that are already invalid (imported, synced, or saved before the checks).

#[test]
fn an_existing_invalid_note_type_still_works_but_cannot_be_saved_until_fixed() {
    let mut col = col();
    let ntid = add_unchecked(&mut col, normal(&[("{{Front}}", "{{Front}} {{Bogus}}")]));
    let stored = col.get_notetype(ntid).unwrap().unwrap();

    let mut note = Note {
        notetype_id: ntid,
        fields: vec!["f".into(), "b".into()],
        ..Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    assert_eq!(col.get_cards_of_note(note.id).unwrap().len(), 1);

    // An unrelated edit (or none) is refused while the problem is there...
    let mut renamed = stored.clone();
    renamed.name = "Renamed".into();
    assert_eq!(
        card_type_details(col.update_notetype(renamed))["field"],
        "Bogus"
    );
    assert_eq!(
        card_type_details(col.update_notetype(stored.clone()))["field"],
        "Bogus"
    );
    // ...and accepted once the same save fixes it.
    let mut fixed = stored;
    fixed.name = "Renamed".into();
    fixed.templates[0].config.a_format = "{{Front}} {{Back}}".into();
    col.update_notetype(fixed).unwrap();
    assert_eq!(col.get_notetype(ntid).unwrap().unwrap().name, "Renamed");
}
