//! Template lint tests (NOTETYPE-LINT-CORE, ANALYSIS §11.7). The first cases port the note types
//! manager's `lintTemplate` tests (`app/src/features/notetypes/logic.test.ts`) one for one, so the
//! UI can drop its copy of the rules; the rest pin where the lint follows save instead of the old
//! TS rules, and that the lint and save can't drift.

use std::time::Instant;

use serde_json::Value;

use super::TemplateIssue::*;
use super::check::ord_changes;
use super::lint::lint_templates;
use super::schema::{Repair, prepared_for_save};
use super::validate::check_templates;
use super::*;
use crate::limits::MAX_NESTING;
use crate::time::TimestampSecs;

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

/// `nt` as `get_notetype` returns it: every field and template carries its position as `ord`.
/// The draft check maps the draft onto the saved original by these ords, as save does.
fn saved(mut nt: Notetype) -> Notetype {
    for (i, f) in (0u32..).zip(&mut nt.fields) {
        f.ord = Some(i);
    }
    for (i, t) in (0u32..).zip(&mut nt.templates) {
        t.ord = Some(i);
    }
    nt
}

/// A saved normal note type with fields Front/Back and one card type per `(front, back)` pair.
fn normal(sides: &[(&str, &str)]) -> Notetype {
    saved(Notetype {
        name: "Linted".into(),
        fields: vec![field("Front"), field("Back")],
        templates: sides
            .iter()
            .enumerate()
            .map(|(i, (q, a))| template(&format!("Card {}", i + 1), q, a))
            .collect(),
        ..Notetype::default()
    })
}

/// A saved cloze note type with fields Text/Back Extra and one card type per `(front, back)`
/// pair.
fn cloze(sides: &[(&str, &str)]) -> Notetype {
    saved(Notetype {
        config: NotetypeConfig {
            kind: NotetypeKind::Cloze,
            ..NotetypeConfig::default()
        },
        fields: vec![field("Text"), field("Back Extra")],
        ..normal(sides)
    })
}

/// Issues of a single-card-type note type.
fn only(nt: &Notetype) -> CardTypeIssues {
    let mut all = lint_templates(nt);
    assert_eq!(all.len(), 1, "{all:?}");
    all.remove(0)
}

fn back_issues(back: &str) -> Vec<TemplateIssue> {
    let issues = only(&normal(&[("{{Front}}", back)]));
    assert_eq!(issues.front, [], "front {{{{Front}}}} is clean");
    issues.back
}

fn front_issues(front: &str) -> Vec<TemplateIssue> {
    let issues = only(&normal(&[(front, "{{Back}}")]));
    assert_eq!(issues.back, [], "back {{{{Back}}}} is clean");
    issues.front
}

fn clean() -> CardTypeIssues {
    CardTypeIssues::default()
}

// --- logic.test.ts: "accepts a valid template"

#[test]
fn valid_front_and_back_have_no_issues() {
    let nt = normal(&[(
        "{{Front}}{{#Back}}{{Back}}{{/Back}}",
        "{{FrontSide}}<hr id=answer>{{tts en_US:Back}}",
    )]);
    assert_eq!(only(&nt), clean());
}

// --- "reports unknown fields and section errors"

#[test]
fn unknown_field_is_reported() {
    assert_eq!(
        back_issues("{{Frnt}}"),
        [UnknownField {
            name: "Frnt".into()
        }]
    );
    // Conditional keys and filtered replacements name fields too.
    assert_eq!(
        back_issues("{{#Frnt}}x{{/Frnt}}{{text:Bak}}"),
        [
            UnknownField {
                name: "Frnt".into()
            },
            UnknownField { name: "Bak".into() }
        ]
    );
    // Field names are case-sensitive, as on save.
    assert_eq!(
        back_issues("{{front}}"),
        [UnknownField {
            name: "front".into()
        }]
    );
}

#[test]
fn unclosed_section_is_reported() {
    assert_eq!(
        back_issues("{{#Front}}x"),
        [UnclosedSection {
            name: "Front".into(),
            sigil: SectionSigil::Conditional,
        }]
    );
    // LINT-INVERTED-SIGIL: an inverted section keeps its `^`, so the banner quotes it as written.
    assert_eq!(
        back_issues("{{^Back}}x"),
        [UnclosedSection {
            name: "Back".into(),
            sigil: SectionSigil::Negated,
        }]
    );
    // The innermost unclosed section is the one reported, with its own sigil.
    assert_eq!(
        back_issues("{{^Back}}{{#Front}}x"),
        [UnclosedSection {
            name: "Front".into(),
            sigil: SectionSigil::Conditional,
        }]
    );
}

#[test]
fn unexpected_close_is_reported() {
    assert_eq!(
        back_issues("{{/Front}}"),
        [UnexpectedClose {
            name: "Front".into(),
            expected: None
        }]
    );
    assert_eq!(
        back_issues("{{#Front}}x{{/Back}}"),
        [UnexpectedClose {
            name: "Back".into(),
            expected: Some("Front".into())
        }]
    );
}

#[test]
fn sections_nested_past_the_limit_are_named() {
    let limit = u32::try_from(MAX_NESTING).unwrap();
    let nested = |depth: usize| {
        let (open, close) = ("{{#Front}}".repeat(depth), "{{/Front}}".repeat(depth));
        format!("{open}x{close}")
    };
    assert_eq!(back_issues(&nested(MAX_NESTING)), []);
    assert_eq!(
        back_issues(&nested(MAX_NESTING + 1)),
        [SectionsTooDeep { limit }]
    );
}

#[test]
fn unclosed_handle_is_a_hint() {
    assert_eq!(back_issues("{{Front"), [UnclosedTag]);
    assert_eq!(back_issues("{{Back}} and {{"), [UnclosedTag]);
    // Inside a comment it's text the user meant; with the legacy delimiters `{{` is plain text.
    assert_eq!(back_issues("<!-- {{ -->{{Back}}"), []);
    assert_eq!(back_issues("{{=<% %>=}}<%Back%> {{"), []);
    // Reported with a parse error too (the tokenizer finds it without a tree).
    assert_eq!(
        back_issues("{{#Front}}{{Back"),
        [
            UnclosedSection {
                name: "Front".into(),
                sigil: SectionSigil::Conditional,
            },
            UnclosedTag
        ]
    );
}

// --- "requires a field on a normal front and cloze on a cloze front"

#[test]
fn front_without_field_is_reported() {
    assert_eq!(front_issues("hello"), [NoFrontField]);
    // Conditional keys count, cloze conditionals and comments don't (save's rule).
    assert_eq!(front_issues("{{#Front}}x{{/Front}}"), []);
    assert_eq!(
        front_issues("{{#c1}}x{{/c1}}<!-- {{Front}} -->"),
        [NoFrontField]
    );
    // The back never needs a field.
    assert_eq!(back_issues("hello"), []);
}

#[test]
fn cloze_front_without_cloze_is_reported() {
    let issues = only(&cloze(&[("{{Text}}", "{{cloze:Text}}")]));
    assert_eq!(issues.front, [NoCloze]);
    assert_eq!(issues.back, []);
}

#[test]
fn cloze_front_with_cloze_is_clean() {
    let nt = cloze(&[("{{cloze:Text}}", "{{cloze:Text}}<br>\n{{Back Extra}}")]);
    assert_eq!(only(&nt), clean());
}

// --- "flags a front identical to another card type's front"

#[test]
fn identical_fronts_flag_both() {
    let nt = normal(&[("{{Front}}", "{{Back}}"), ("{{Front}}", "{{Front}}")]);
    let issues = lint_templates(&nt);
    assert_eq!(issues[0].front, [DuplicateFront { other: 1 }]);
    assert_eq!(issues[1].front, [DuplicateFront { other: 0 }]);
    assert_eq!((&issues[0].back, &issues[1].back), (&vec![], &vec![]));

    // Three twins: each names the most recent earlier one, the first names the next.
    let nt = normal(&[
        ("{{Front}}", "{{Back}}"),
        ("{{Front}}", "{{Back}}"),
        ("{{Back}}", "{{Back}}"),
        ("{{Front}}", "{{Back}}"),
    ]);
    let others: Vec<_> = lint_templates(&nt).into_iter().map(|i| i.front).collect();
    assert_eq!(
        others,
        [
            vec![DuplicateFront { other: 1 }],
            vec![DuplicateFront { other: 0 }],
            vec![],
            vec![DuplicateFront { other: 1 }],
        ]
    );
}

// --- "compares the raw text, exempts {{Card}} and never flags the back"

#[test]
fn fronts_compare_raw_text() {
    let nt = normal(&[
        ("{{Front}}", "{{Back}}"),
        ("{{Front}} ", "{{Back}}"),
        ("{{ Front }}", "{{Back}}"),
        ("{{Back}}", "{{Back}}"),
    ]);
    assert_eq!(lint_templates(&nt), vec![clean(); 4]);
}

#[test]
fn card_mention_exempts_duplicates() {
    let nt = normal(&[
        ("{{Front}}{{ Card }}", "{{Back}}"),
        ("{{Front}}{{ Card }}", "{{Back}}"),
    ]);
    assert_eq!(lint_templates(&nt), vec![clean(); 2]);
}

#[test]
fn backs_are_never_duplicates() {
    let nt = normal(&[("{{Front}}", "{{Back}}"), ("{{Back}}", "{{Back}}")]);
    assert_eq!(lint_templates(&nt), vec![clean(); 2]);
}

// --- "needs a cloze replacement on the back too"

#[test]
fn cloze_back_needs_cloze() {
    let issues = only(&cloze(&[("{{cloze:Text}}", "{{Text}}")]));
    assert_eq!(issues.front, []);
    assert_eq!(issues.back, [NoCloze]);
}

// --- "checks cloze only on the first card type, as the core does"

#[test]
fn only_first_cloze_card_type_needs_cloze() {
    // Save keeps only a cloze note type's first card type, so the rest get no issues at all.
    let nt = cloze(&[("{{Text}}", "{{Text}}"), ("{{Text}}", "{{Nope}}")]);
    let issues = lint_templates(&nt);
    assert_eq!(issues.len(), 2);
    assert_eq!(issues[0].front, [NoCloze]);
    assert_eq!(issues[0].back, [NoCloze]);
    assert_eq!(issues[1], clean());
}

// --- "knows {{CardID}}"

#[test]
fn every_special_field_is_known() {
    assert_eq!(SPECIAL_FIELDS.len(), 8);
    let all: String = SPECIAL_FIELDS
        .iter()
        .map(|f| format!("{{{{{f}}}}}"))
        .collect();
    assert!(all.contains("{{CardID}}"), "{all}");
    let nt = normal(&[(&format!("{{{{Front}}}}{all}"), &all)]);
    assert_eq!(only(&nt), clean());
}

// --- Where the lint follows save rather than the old TS lint.

#[test]
fn special_field_alone_satisfies_front() {
    assert_eq!(front_issues("{{Tags}}"), []);
    assert_eq!(front_issues("{{FrontSide}}"), []);
    assert_eq!(front_issues("{{}}"), []);
    assert_eq!(front_issues("{{tts en_US:}}"), []);
    // A cloze front needs a field too; `{{cloze:Text}}` is one.
    let issues = only(&cloze(&[("{{#Text}}x{{/Text}}", "{{cloze:Text}}")]));
    assert_eq!(issues.front, [NoCloze]);
    let issues = only(&cloze(&[("{{#c1}}x{{/c1}}", "{{cloze:Text}}")]));
    assert_eq!(issues.front, [NoFrontField, NoCloze]);
}

#[test]
fn comment_handle_is_unknown() {
    // `{{!x}}` is not a mustache comment in Anki: it's the field `!x`, and save refuses it.
    assert_eq!(
        back_issues("{{!note}}"),
        [UnknownField {
            name: "!note".into()
        }]
    );
}

#[test]
fn all_unknown_names_listed_once() {
    assert_eq!(
        back_issues("{{A}}{{B}}{{#A}}{{/A}}{{text:B}}{{Back}}"),
        [
            UnknownField { name: "A".into() },
            UnknownField { name: "B".into() }
        ]
    );
    // Like save, a side that doesn't parse reports the parse error only.
    assert_eq!(
        back_issues("{{X}}{{#Front}}"),
        [UnclosedSection {
            name: "Front".into(),
            sigil: SectionSigil::Conditional,
        }]
    );
    // tts handles name fields too, and parts around `:` aren't trimmed (Anki's parser).
    assert_eq!(
        back_issues("{{tts en_US:Bakc}}{{text: Back}}"),
        [
            UnknownField {
                name: "Bakc".into()
            },
            UnknownField {
                name: " Back".into()
            }
        ]
    );
    // Unknown names on the front are the front's.
    let issues = only(&normal(&[("{{Front}}{{X}}", "{{Y}}")]));
    assert_eq!(issues.front, [UnknownField { name: "X".into() }]);
    assert_eq!(issues.back, [UnknownField { name: "Y".into() }]);
}

#[test]
fn issue_order_per_side() {
    // Parse or unknown fields first, then the unclosed-handle hint, then the front rules.
    let front = "{{#c1}}x{{/c1}}{{";
    let nt = normal(&[(front, "{{Back}}"), (front, "{{Back}}")]);
    let issues = lint_templates(&nt);
    assert_eq!(
        issues[1].front,
        [UnclosedTag, NoFrontField, DuplicateFront { other: 0 }]
    );
    let issues = only(&normal(&[("{{Nope}}{{", "{{Back}}")]));
    assert_eq!(
        issues.front,
        [
            UnknownField {
                name: "Nope".into()
            },
            UnclosedTag
        ]
    );
}

#[test]
fn issues_index_aligned() {
    let nt = normal(&[
        ("{{Front}}", "{{Back}}"),
        ("{{Back}}", "{{Nope}}"),
        ("x", "{{Back}}"),
    ]);
    let check = check_notetype_draft(&nt, &nt).unwrap();
    assert_eq!(
        check.template_issues,
        [
            clean(),
            CardTypeIssues {
                front: vec![],
                back: vec![UnknownField {
                    name: "Nope".into()
                }]
            },
            CardTypeIssues {
                front: vec![NoFrontField],
                back: vec![]
            },
        ]
    );
    let nt = cloze(&[("{{cloze:Text}}", "{{cloze:Text}}"), ("x", "y")]);
    let check = check_notetype_draft(&nt, &nt).unwrap();
    assert_eq!(check.template_issues, [clean(), clean()]);
    let empty = normal(&[]);
    let check = check_notetype_draft(&empty, &empty).unwrap();
    assert_eq!(check.template_issues, []);
}

#[test]
fn issues_serialize_with_the_ts_kinds() {
    let json = serde_json::to_value(CardTypeIssues {
        front: vec![
            UnknownField { name: "X".into() },
            UnexpectedClose {
                name: "A".into(),
                expected: None,
            },
            UnclosedTag,
            DuplicateFront { other: 2 },
        ],
        back: vec![
            NoFrontField,
            NoCloze,
            UnclosedSection {
                name: "B".into(),
                sigil: SectionSigil::Conditional,
            },
            UnclosedSection {
                name: "C".into(),
                sigil: SectionSigil::Negated,
            },
        ],
    })
    .unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "front": [
                { "kind": "unknownField", "name": "X" },
                { "kind": "unexpectedClose", "name": "A", "expected": null },
                { "kind": "unclosedTag" },
                { "kind": "duplicateFront", "other": 2 },
            ],
            "back": [
                { "kind": "noFrontField" },
                { "kind": "noCloze" },
                { "kind": "unclosedSection", "name": "B", "sigil": "#" },
                { "kind": "unclosedSection", "name": "C", "sigil": "^" },
            ],
        })
    );
}

// --- The lint checks the copy save would write (LINT-SAVE-NORMALIZE): save renames and prunes
// template references to renamed/removed fields and normalises field names first, so none of
// these drafts is refused and none may show an issue.

/// The draft check's template issues for `draft`, an edit of the saved `original`.
fn draft_issues(original: &Notetype, draft: &Notetype) -> Vec<CardTypeIssues> {
    check_notetype_draft(original, draft)
        .unwrap()
        .template_issues
}

#[test]
fn reveals_bug_renamed_field_reported_unknown() {
    let original = normal(&[("{{Front}}", "{{Back}}")]);
    let mut draft = original.clone();
    draft.fields[1].name = "Answer".into();
    assert_eq!(draft_issues(&original, &draft), [clean()]);
}

#[test]
fn reveals_bug_nfd_field_name_reported_unknown() {
    let mut original = normal(&[("{{Front}}", "{{Caf\u{e9}}}")]);
    original.fields[1].name = "Caf\u{e9}".into();
    let mut draft = original.clone();
    // The same name typed decomposed: save stores it as NFC.
    draft.fields[1].name = "Cafe\u{301}".into();
    assert_eq!(draft_issues(&original, &draft), [clean()]);
}

#[test]
fn reveals_bug_trailing_space_field_reported_unknown() {
    let original = normal(&[("{{Front}}", "{{Back}}")]);
    let mut draft = original.clone();
    draft.fields[1].name = "Back ".into();
    assert_eq!(draft_issues(&original, &draft), [clean()]);
}

#[test]
fn reveals_bug_removed_field_reported_unknown() {
    // Save prunes `{{Back}}` everywhere, so it's not unknown. The second front is left without a
    // field: save would quietly add `{{Front}}`, the lint says so (review round 1, item 2).
    let original = normal(&[("Q {{Front}}", "{{Back}}"), ("{{Back}}", "{{Front}}")]);
    let mut draft = original.clone();
    draft.fields.remove(1);
    assert_eq!(
        draft_issues(&original, &draft),
        [
            clean(),
            CardTypeIssues {
                front: vec![NoFrontField],
                back: vec![]
            }
        ]
    );
}

// Review round 1, item 1: a field name that is briefly invalid while retyped (save refuses it)
// must not bring back the unknown-field issues for every template naming that field.
#[test]
fn reveals_bug_field_name_being_retyped_reported_unknown() {
    for retyping in ["", "#", "  ", "{}"] {
        let original = normal(&[("{{Front}}", "{{Back}}")]);
        let mut draft = original.clone();
        draft.fields[1].name = retyping.into();
        assert_eq!(draft_issues(&original, &draft), [clean()], "{retyping:?}");
    }
}

#[test]
fn reveals_bug_new_unnamed_field_hides_rename() {
    // A new field without a name yet, next to a pending rename: the rename is still modelled.
    let original = normal(&[("{{Front}}", "{{Back}}")]);
    let mut draft = original.clone();
    draft.fields[0].name = "Question".into();
    draft.fields.push(NoteField::default());
    assert_eq!(draft_issues(&original, &draft), [clean()]);
}

// Review round 1, item 2: save's repair (adding the first field) must not hide the issue the
// user's own text has.
#[test]
fn reveals_bug_rename_hides_no_front_field() {
    let original = normal(&[("{{Front}}", "{{Back}}"), ("hello", "{{Back}}")]);
    let mut draft = original.clone();
    draft.fields[1].name = "Answer".into();
    let issues = draft_issues(&original, &draft);
    assert_eq!(issues[0], clean());
    assert_eq!(issues[1].front, [NoFrontField]);
}

#[test]
fn reveals_bug_rename_hides_no_cloze() {
    let original = cloze(&[("{{Text}}", "{{Back Extra}}")]);
    let mut draft = original.clone();
    draft.fields[1].name = "Extra".into();
    assert_eq!(
        draft_issues(&original, &draft),
        [CardTypeIssues {
            front: vec![NoCloze],
            back: vec![NoCloze]
        }]
    );
}

// Review round 1, item 4: an original without ords was never saved (`get_notetype` always
// fills them), so there's no save rewrite to model: the draft is linted as typed. Modelling it
// would read every field as removed and prune every template.
#[test]
fn ordless_note_type_is_linted_as_typed() {
    let mut nt = normal(&[("{{Front}}", "{{Back}}{{Nope}}")]);
    for f in &mut nt.fields {
        f.ord = None;
    }
    for t in &mut nt.templates {
        t.ord = None;
    }
    assert_eq!(
        draft_issues(&nt, &nt),
        [CardTypeIssues {
            front: vec![],
            back: vec![UnknownField {
                name: "Nope".into()
            }]
        }]
    );
}

// Review round 1, item 5: save makes a duplicate name unique ("Front+") and points the renamed
// field's references at it; those references are known fields, so no issue names "Front+". The
// names issues carry come from the user's own template text.
#[test]
fn issues_never_name_a_deduplicated_field() {
    let original = normal(&[("{{Front}}", "{{Back}}{{Nope}}"), ("{{Back}}", "{{X}}")]);
    let mut draft = original.clone();
    draft.fields[1].name = "Front".into();
    let issues = draft_issues(&original, &draft);
    assert_eq!(
        issues,
        [
            CardTypeIssues {
                front: vec![],
                back: vec![UnknownField {
                    name: "Nope".into()
                }]
            },
            CardTypeIssues {
                front: vec![],
                back: vec![UnknownField { name: "X".into() }]
            }
        ]
    );
}

#[test]
fn rename_keeps_real_errors() {
    // A name save doesn't rewrite stays an issue.
    let original = normal(&[("{{Front}}", "{{Back}}{{Nope}}")]);
    let mut draft = original.clone();
    draft.fields[1].name = "Answer".into();
    let issues = draft_issues(&original, &draft);
    assert_eq!(issues[0].front, []);
    assert_eq!(
        issues[0].back,
        [UnknownField {
            name: "Nope".into()
        }]
    );
}

/// Drift guard: a note type whose lint shows no blocking issue saves, and one that save refuses
/// shows an issue of the same kind on the refused card type.
#[test]
fn lint_agrees_with_save() {
    let unchanged = [
        normal(&[("{{Front}}", "{{Back}}")]),
        normal(&[("{{Front}}", "{{Back}}"), ("{{Back}}", "{{Front}}")]),
        normal(&[("{{Front}}", "{{Back}}"), ("{{Front}}", "{{Front}}")]),
        normal(&[("{{Front}}{{Card}}", "{{Back}}"), ("{{Front}}{{Card}}", "")]),
        normal(&[("hello", "{{Back}}")]),
        normal(&[("{{Tags}}", "{{Back}}")]),
        normal(&[("{{}}", "{{ }}")]),
        normal(&[("{{#c1}}x{{/c1}}", "{{Back}}")]),
        normal(&[("{{Front}}", "{{Frnt}}")]),
        normal(&[("{{Front}}", "{{!x}}")]),
        normal(&[("{{Front}}{{#Back}}", "{{Back}}")]),
        normal(&[("{{Front}}", "{{/Back}}")]),
        normal(&[("{{Front}}", "{{#Front}}{{/Back}}")]),
        normal(&[("{{Front}}", "{{Back")]),
        normal(&[("{{Front}}", "{{Back}}"), ("{{Back}}", "{{X}}{{#Y}}")]),
        normal(&[("{{=<% %>=}}<%Front%>", "<%Nope%>")]),
        cloze(&[("{{cloze:Text}}", "{{cloze:Text}}")]),
        cloze(&[("{{Text}}", "{{cloze:Text}}")]),
        cloze(&[("{{cloze:Text}}", "{{Back Extra}}")]),
        cloze(&[("{{cloze:Text}}", "{{cloze:Text}}{{Extra}}")]),
        cloze(&[("{{#c1}}x{{/c1}}", "{{cloze:Text}}")]),
    ];
    // Edits save rewrites before its check (LINT-SAVE-NORMALIZE), and one it doesn't.
    type Edit = fn(&mut Notetype);
    let edited: [(Notetype, Edit); 6] = [
        (normal(&[("{{Front}}", "{{Back}}")]), |d| {
            d.fields[1].name = "Answer".into();
        }),
        (
            {
                let mut nt = normal(&[("{{Front}}", "{{Caf\u{e9}}}")]);
                nt.fields[1].name = "Caf\u{e9}".into();
                nt
            },
            |d| d.fields[1].name = "Cafe\u{301}".into(),
        ),
        (normal(&[("{{Front}}", "{{Back}}")]), |d| {
            d.fields[1].name = "Back ".into();
        }),
        (
            normal(&[("Q {{Front}}", "{{Back}}"), ("{{Back}}", "{{Front}}")]),
            |d| {
                d.fields.remove(1);
            },
        ),
        // The second front is left as just `{{Front}}`, the first front's twin.
        (
            normal(&[("{{Front}}", "{{Back}}"), ("{{Back}}", "{{Front}}")]),
            |d| {
                d.fields.remove(1);
            },
        ),
        (normal(&[("{{Front}}", "{{Back}}{{Nope}}")]), |d| {
            d.fields[1].name = "Answer".into();
        }),
    ];
    let pairs = unchanged
        .into_iter()
        .map(|nt| (nt.clone(), nt))
        .chain(edited.into_iter().map(|(original, edit)| {
            let mut draft = original.clone();
            edit(&mut draft);
            (original, draft)
        }));
    for (original, draft) in pairs {
        let issues = check_notetype_draft(&original, &draft)
            .unwrap()
            .template_issues;
        let prepared = |repair| {
            let map = ord_changes(&original, &draft).unwrap().field_map;
            prepared_for_save(&original, draft.clone(), &map, TimestampSecs(0), repair).unwrap()
        };
        // The lint reads the renamed/pruned copy before save's repair, so it matches that copy's
        // check exactly. Save's own copy only adds the first field where that copy has no field
        // or cloze, so a lint with no blocking issue means save accepts.
        let nt = prepared(Repair::No);
        let blocking = |i: &TemplateIssue| *i != UnclosedTag;
        let any_blocking = issues
            .iter()
            .any(|c| c.front.iter().chain(&c.back).any(blocking));
        if !any_blocking {
            assert!(
                check_templates(&prepared(Repair::Yes)).is_ok(),
                "lint is clean but save refuses {:?}",
                draft.templates
            );
        }
        let label = format!(
            "{:?}",
            draft
                .templates
                .iter()
                .map(|t| (&t.config.q_format, &t.config.a_format))
                .collect::<Vec<_>>()
        );
        match check_templates(&nt) {
            Ok(()) => assert!(!any_blocking, "save accepts {label}, lint says {issues:?}"),
            Err(err) => {
                let details = err.details.unwrap_or(Value::Null);
                let at = details["template"].as_u64().unwrap() as usize;
                let c = &issues[at];
                let all: Vec<&TemplateIssue> = c.front.iter().chain(&c.back).collect();
                let matched = match details["reason"].as_str().unwrap() {
                    "duplicate" => c.front.iter().any(|i| {
                        *i == DuplicateFront {
                            other: details["duplicateOf"].as_u64().unwrap() as u32,
                        }
                    }),
                    "noFrontField" => c.front.contains(&NoFrontField),
                    "noSuchField" => all.contains(&&UnknownField {
                        name: details["field"].as_str().unwrap().into(),
                    }),
                    "templateParse" => all
                        .iter()
                        .any(|i| matches!(i, UnclosedSection { .. } | UnexpectedClose { .. })),
                    "missingCloze" => all.contains(&&NoCloze),
                    other => panic!("unexpected reason {other}"),
                };
                assert!(
                    matched,
                    "save refuses {label} with {details}, lint says {issues:?}"
                );
            }
        }
    }
}

/// m10 latency check for the per-keystroke draft check: ten card types with ~10 KB fronts and
/// backs (image occlusion's templates padded with text and handles). By default it runs once as a
/// large-template smoke test; measure with `JADE_LINT_LATENCY_RUNS=200 cargo test --release -p
/// jade-core lint_latency -- --nocapture`.
#[test]
fn lint_latency() {
    let io = stock::stock_notetype(StockNotetypeKind::ImageOcclusion);
    let base = &io.templates[0].config;
    let pad = |side: &str, i: usize| {
        let mut s = side.to_owned();
        while s.len() < 10_000 {
            s.push_str(&format!(
                "<div class=\"pad\">{i} {{{{#Header}}}}{{{{Header}}}}{{{{/Header}}}} {{{{text:Comments}}}}</div>\n"
            ));
        }
        s
    };
    let mut nt = io.clone();
    nt.templates = (0..10)
        .map(|i| {
            template(
                &format!("T{i}"),
                &pad(&base.q_format, i),
                &pad(&base.a_format, i),
            )
        })
        .collect();
    nt.config.kind = NotetypeKind::Normal;
    // As the manager sends it: a saved note type, ords filled.
    let nt = saved(nt);
    // A pending rename of a field every side names: the check models save's template rewrite.
    let mut renamed = nt.clone();
    let header = renamed
        .fields
        .iter_mut()
        .find(|f| f.name == "Header")
        .unwrap();
    header.name = "Title".into();
    let bytes: usize = nt
        .templates
        .iter()
        .map(|t| t.config.q_format.len() + t.config.a_format.len())
        .sum();
    // Warm up, then time the full draft check and the lint alone.
    let _ = check_notetype_draft(&nt, &nt).unwrap();
    let runs: u32 = std::env::var("JADE_LINT_LATENCY_RUNS")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(1)
        .max(1);
    let start = Instant::now();
    for _ in 0..runs {
        std::hint::black_box(check_notetype_draft(&nt, &nt).unwrap());
    }
    let check = start.elapsed() / runs;
    let _ = check_notetype_draft(&nt, &renamed).unwrap();
    let start = Instant::now();
    for _ in 0..runs {
        std::hint::black_box(check_notetype_draft(&nt, &renamed).unwrap());
    }
    let check_renamed = start.elapsed() / runs;
    let start = Instant::now();
    for _ in 0..runs {
        std::hint::black_box(lint_templates(&nt));
    }
    let lint = start.elapsed() / runs;
    // The floor: parsing every side once, which the lint needs anyway.
    let start = Instant::now();
    for _ in 0..runs {
        for t in &nt.templates {
            std::hint::black_box(crate::template::ParsedTemplate::from_text(
                &t.config.q_format,
            ))
            .ok();
            std::hint::black_box(crate::template::ParsedTemplate::from_text(
                &t.config.a_format,
            ))
            .ok();
        }
    }
    let parse = start.elapsed() / runs;
    println!(
        "lint_latency: {bytes} template bytes, check_notetype_draft {check:?}, with a pending \
         rename {check_renamed:?}, lint {lint:?}, parse only {parse:?}"
    );
    assert_eq!(lint_templates(&nt), vec![clean(); 10]);
    assert_eq!(
        check_notetype_draft(&nt, &renamed).unwrap().template_issues,
        vec![clean(); 10]
    );
}
