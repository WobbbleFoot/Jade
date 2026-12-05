//! Parser tests (ANALYSIS §12). Table-driven: each case is a template and the expected
//! `Debug` rendering of its parse tree (`insta` is not a dependency; see report P02.02).

use super::parser::{ParsedTemplate, SectionSigil, TemplateError};
use crate::error::AppErrorKind;

fn tree(template: &str) -> String {
    match ParsedTemplate::from_text(template) {
        Ok(parsed) => format!("{:?}", parsed.nodes()),
        Err(err) => format!("ERR {err:?}"),
    }
}

/// ANALYSIS §12: parse trees for well-formed templates.
#[test]
fn parse_trees_match_expected() {
    let cases: &[(&str, &str)] = &[
        // 1. Plain text, no handles.
        ("", "[]"),
        ("hello", r#"[Text("hello")]"#),
        // 3. Single replacement.
        (
            "{{Front}}",
            r#"[Replacement { key: "Front", filters: [] }]"#,
        ),
        // 4. Text around replacements.
        (
            "a{{Front}}b{{Back}}",
            r#"[Text("a"), Replacement { key: "Front", filters: [] }, Text("b"), Replacement { key: "Back", filters: [] }]"#,
        ),
        // 5. Whitespace around the whole handle is trimmed.
        (
            "{{ Front }}",
            r#"[Replacement { key: "Front", filters: [] }]"#,
        ),
        // 6. Field names may contain inner spaces.
        (
            "{{Back Extra}}",
            r#"[Replacement { key: "Back Extra", filters: [] }]"#,
        ),
        // 7. One filter.
        (
            "{{text:Front}}",
            r#"[Replacement { key: "Front", filters: ["text"] }]"#,
        ),
        // 8. Filters are listed in application order: right-to-left (nearest the field first).
        (
            "{{text:cloze:Text}}",
            r#"[Replacement { key: "Text", filters: ["cloze", "text"] }]"#,
        ),
        // 9. Three filters.
        (
            "{{a:b:c:Field}}",
            r#"[Replacement { key: "Field", filters: ["c", "b", "a"] }]"#,
        ),
        // 10. Type-in with cloze.
        (
            "{{type:cloze:Text}}",
            r#"[Replacement { key: "Text", filters: ["cloze", "type"] }]"#,
        ),
        // 11. TTS filter keeps its arguments verbatim.
        (
            "{{tts en_US voices=Apple_Samantha speed=1.1:Front}}",
            r#"[Replacement { key: "Front", filters: ["tts en_US voices=Apple_Samantha speed=1.1"] }]"#,
        ),
        // 12. Empty field name is allowed when a filter is present (`{{tts en_US:}}`).
        (
            "{{tts en_US:}}",
            r#"[Replacement { key: "", filters: ["tts en_US"] }]"#,
        ),
        // 13. Spaces next to ':' are not trimmed (Anki: the key is " Front").
        (
            "{{ text : Front }}",
            r#"[Replacement { key: " Front", filters: ["text "] }]"#,
        ),
        // 14. Conditional.
        (
            "{{#Back}}x{{/Back}}",
            r#"[Conditional { key: "Back", children: [Text("x")] }]"#,
        ),
        // 15. Negated conditional.
        (
            "{{^Back}}none{{/Back}}",
            r#"[NegatedConditional { key: "Back", children: [Text("none")] }]"#,
        ),
        // 16. Whitespace after the sigil and around the handle.
        (
            "{{ # Back }}x{{ / Back }}",
            r#"[Conditional { key: "Back", children: [Text("x")] }]"#,
        ),
        // 17. Empty conditional body.
        (
            "{{#A}}{{/A}}",
            r#"[Conditional { key: "A", children: [] }]"#,
        ),
        // 18. Nested conditionals.
        (
            "{{#A}}a{{#B}}b{{Front}}{{/B}}{{^C}}c{{/C}}{{/A}}",
            r#"[Conditional { key: "A", children: [Text("a"), Conditional { key: "B", children: [Text("b"), Replacement { key: "Front", filters: [] }] }, NegatedConditional { key: "C", children: [Text("c")] }] }]"#,
        ),
        // 19. Same field nested in itself.
        (
            "{{#A}}{{#A}}x{{/A}}{{/A}}",
            r#"[Conditional { key: "A", children: [Conditional { key: "A", children: [Text("x")] }] }]"#,
        ),
        // 20. The basic answer template.
        (
            "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}",
            r#"[Replacement { key: "FrontSide", filters: [] }, Text("\n\n<hr id=answer>\n\n"), Replacement { key: "Back", filters: [] }]"#,
        ),
        // 21. Comments are kept, and handles inside them are not parsed.
        (
            "a<!-- {{Front}} -->b",
            r#"[Text("a"), Comment(" {{Front}} "), Text("b")]"#,
        ),
        // 22. A comment containing an unbalanced `{{`.
        (
            "<!-- {{ -->{{Back}}",
            r#"[Comment(" {{ "), Replacement { key: "Back", filters: [] }]"#,
        ),
        // 23. An unclosed comment is plain text, so handles after it still parse.
        (
            "<!-- {{Front}}",
            r#"[Text("<!-- "), Replacement { key: "Front", filters: [] }]"#,
        ),
        // 24. A handle that opens before a comment closes inside it (handle wins).
        (
            "{{A<!--}}-->",
            r#"[Replacement { key: "A<!--", filters: [] }, Text("-->")]"#,
        ),
        // 25. Unclosed `{{` is plain text.
        ("a {{Front", r#"[Text("a {{Front")]"#),
        // 26. Stray `}}` is plain text.
        ("a }} b", r#"[Text("a }} b")]"#),
        // 27. Triple braces: leading `{` is trimmed from the handle, the extra `}` is text.
        (
            "{{{Front}}}",
            r#"[Replacement { key: "Front", filters: [] }, Text("}")]"#,
        ),
        // 28. A lone sigil is a replacement, not a conditional (Anki: handles < 2 chars).
        ("{{#}}", r##"[Replacement { key: "#", filters: [] }]"##),
        // 29. Legacy alternate delimiters.
        (
            "{{=<% %>=}}<%#A%><%Front%><%/A%> {{Back}}",
            r#"[Conditional { key: "A", children: [Replacement { key: "Front", filters: [] }] }, Text(" {{Back}}")]"#,
        ),
        // 30. Legacy directive after leading whitespace; comments still parse.
        (
            "  {{=<% %>=}}<!-- c --><% text:Front %>",
            r#"[Comment(" c "), Replacement { key: "Front", filters: ["text"] }]"#,
        ),
        // 31. The directive anywhere but the start is plain text.
        (
            "x{{=<% %>=}}",
            r#"[Text("x"), Replacement { key: "=<% %>=", filters: [] }]"#,
        ),
        // 32. Multi-byte text before and inside handles.
        (
            "漢字{{furigana:読み}}",
            r#"[Text("漢字"), Replacement { key: "読み", filters: ["furigana"] }]"#,
        ),
        // 33. Newlines inside a handle are trimmed like other whitespace.
        (
            "{{\n#A\n}}{{/A}}",
            r#"[Conditional { key: "A", children: [] }]"#,
        ),
        // 34. An empty key parses as a replacement, as in Anki (the renderer raises EmptyKey).
        ("{{}}", r#"[Replacement { key: "", filters: [] }]"#),
        // 35. A whitespace-only key trims to the empty key.
        ("{{   }}", r#"[Replacement { key: "", filters: [] }]"#),
        // 36. An empty key inside a conditional.
        (
            "{{#A}}{{ }}{{/A}}",
            r#"[Conditional { key: "A", children: [Replacement { key: "", filters: [] }] }]"#,
        ),
    ];
    let mut failures = Vec::new();
    for (i, (template, expected)) in cases.iter().enumerate() {
        let got = tree(template);
        if got != *expected {
            failures.push(format!(
                "case {} {template:?}\n  expected {expected}\n  got      {got}",
                i + 1
            ));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// ANALYSIS §12: syntax errors are reported, never panics.
#[test]
fn parse_errors_match_expected() {
    let cases: &[(&str, &str)] = &[
        (
            "{{#A}}x",
            r#"ERR ConditionalNotClosed { open: "A", sigil: Conditional }"#,
        ),
        (
            "{{#A}}{{#B}}{{/B}}",
            r#"ERR ConditionalNotClosed { open: "A", sigil: Conditional }"#,
        ),
        // LINT-INVERTED-SIGIL: the error keeps the opener's sigil, of the innermost section.
        (
            "{{^A}}x",
            r#"ERR ConditionalNotClosed { open: "A", sigil: Negated }"#,
        ),
        (
            "{{^A}}{{#B}}x",
            r#"ERR ConditionalNotClosed { open: "B", sigil: Conditional }"#,
        ),
        (
            "{{#A}}{{^B}}x",
            r#"ERR ConditionalNotClosed { open: "B", sigil: Negated }"#,
        ),
        (
            "{{#A}}x{{/B}}",
            r#"ERR ConditionalNotOpen { closed: "B", currently_open: Some("A") }"#,
        ),
        (
            "{{#A}}{{^B}}{{/A}}{{/B}}",
            r#"ERR ConditionalNotOpen { closed: "A", currently_open: Some("B") }"#,
        ),
        (
            "x{{/A}}",
            r#"ERR ConditionalNotOpen { closed: "A", currently_open: None }"#,
        ),
    ];
    for (template, expected) in cases {
        assert_eq!(tree(template), *expected, "template {template:?}");
    }
}

#[test]
fn error_messages_are_user_readable() {
    let cases: &[(TemplateError, &str)] = &[
        (
            TemplateError::ConditionalNotClosed {
                open: "Back".into(),
                sigil: SectionSigil::Conditional,
            },
            "Missing '{{/Back}}'",
        ),
        (
            TemplateError::ConditionalNotClosed {
                open: "Back".into(),
                sigil: SectionSigil::Negated,
            },
            "Missing '{{/Back}}'",
        ),
        (
            TemplateError::ConditionalNotOpen {
                closed: "B".into(),
                currently_open: Some("A".into()),
            },
            "Found '{{/B}}', but expected '{{/A}}'",
        ),
        (
            TemplateError::ConditionalNotOpen {
                closed: "B".into(),
                currently_open: None,
            },
            "Found '{{/B}}', but missing '{{#B}}' or '{{^B}}'",
        ),
        (
            TemplateError::EmptyKey,
            "Found '{{}}', but it does not name a field",
        ),
    ];
    for (err, expected) in cases {
        assert_eq!(err.to_string(), *expected);
    }
}

#[test]
fn errors_convert_to_template_app_errors_with_details() {
    let err: crate::error::AppError = TemplateError::ConditionalNotOpen {
        closed: "B".into(),
        currently_open: Some("A".into()),
    }
    .into();
    assert_eq!(err.kind, AppErrorKind::TemplateError);
    assert_eq!(err.message, "Found '{{/B}}', but expected '{{/A}}'");
    assert_eq!(
        err.details,
        Some(
            serde_json::json!({ "code": "wrongConditionalClosed", "found": "B", "expected": "A" })
        )
    );
}

/// LINT-INVERTED-SIGIL: the save-error details carry the opener's sigil, so the UI can quote
/// `{{^X}}` as written.
#[test]
fn unclosed_section_details_carry_the_sigil() {
    for (sigil, text) in [
        (SectionSigil::Conditional, "#"),
        (SectionSigil::Negated, "^"),
    ] {
        let err: crate::error::AppError = TemplateError::ConditionalNotClosed {
            open: "Hint".into(),
            sigil,
        }
        .into();
        assert_eq!(err.message, "Missing '{{/Hint}}'");
        assert_eq!(
            err.details,
            Some(serde_json::json!({
                "code": "conditionalNotClosed", "missing": "Hint", "sigil": text
            }))
        );
    }
}

#[test]
fn template_field_refs_lists_unique_keys_in_order() {
    let refs = super::template_field_refs(
        "{{#Back}}{{text:Front}}{{/Back}}{{^Extra}}{{Back}}{{/Extra}}{{tts en_US:}}<!--{{Hidden}}-->{{Tags}}",
    );
    assert_eq!(
        refs.ok(),
        Some(vec![
            "Back".to_string(),
            "Front".into(),
            "Extra".into(),
            "Tags".into()
        ])
    );
}

/// `{{}}` parses (Anki), and the empty key is not a field reference.
#[test]
fn template_field_refs_skips_empty_key() {
    let refs = super::template_field_refs("{{}}{{Front}}{{ }}");
    assert_eq!(refs.ok(), Some(vec!["Front".to_string()]));
}

/// The renderer (P02.03) raises EmptyKey; its UI code stays `emptyFieldName`.
#[test]
fn empty_key_error_keeps_its_details_code() {
    let err: crate::error::AppError = TemplateError::EmptyKey.into();
    assert_eq!(err.kind, AppErrorKind::TemplateError);
    assert_eq!(
        err.details,
        Some(serde_json::json!({ "code": "emptyFieldName" }))
    );
}

#[test]
fn template_field_refs_reports_parse_errors() {
    let err = super::template_field_refs("{{#Front}}").err();
    assert_eq!(err.map(|e| e.kind), Some(AppErrorKind::TemplateError));
}

/// Pathological inputs stay fast (no quadratic blow-up on long runs of `{`).
#[test]
fn long_unclosed_input_parses_as_text() {
    let input = "{{".repeat(5_000);
    let parsed = ParsedTemplate::from_text(&input);
    assert!(matches!(parsed, Ok(ref p) if p.nodes().len() == 1));
}

/// Anki template.rs `nonempty` test plus card-generation cases (ANALYSIS §11.5).
#[test]
fn renders_with_fields_matches_anki() {
    let fields: std::collections::HashSet<&str> = ["1", "3"].into_iter().collect();
    let cases: &[(&str, bool)] = &[
        ("{{2}}{{1}}", true),
        ("{{2}}", false),
        ("{{2}}{{4}}", false),
        ("{{#3}}{{^2}}{{1}}{{/2}}{{/3}}", true),
        ("{{^1}}{{3}}{{/1}}", false),
        ("{{^2}}{{3}}{{/2}}", true),
        ("{{#2}}{{1}}{{/2}}", false),
        ("{{#3}}static{{/3}}", false),
        ("static text only", false),
        ("<!-- {{1}} -->", false),
        ("{{text:hint:1}}", true),
        ("{{FrontSide}}{{Tags}}", false),
        ("{{#Tags}}{{1}}{{/Tags}}", false),
        ("{{^Tags}}{{1}}{{/Tags}}", true),
        ("{{#c1}}{{1}}{{/c1}}", false),
        ("{{}}", false),
    ];
    for &(template, expected) in cases {
        let parsed = ParsedTemplate::from_text(template).unwrap();
        assert_eq!(parsed.renders_with_fields(&fields), expected, "{template}");
    }
}

#[test]
fn cloze_field_names_follow_cloze_filters() {
    let parsed = ParsedTemplate::from_text(
        "{{cloze:Text}}{{#Extra}}{{text:cloze:Extra}}{{/Extra}}{{Back}}{{cloze:Text}}{{type:cloze:Typed}}",
    )
    .unwrap();
    assert_eq!(parsed.cloze_field_names(), ["Text", "Extra", "Typed"]);
}

#[test]
fn referenced_field_names_match_anki_all_referenced_field_names() {
    // Keeps the empty key and conditional keys, skips cloze conditionals (`c<u32>`, `c+1` too),
    // ignores comments; deduplicated in order of first appearance.
    let parsed = ParsedTemplate::from_text(
        "{{#c1}}{{B}}{{/c1}}{{^c+2}}{{/c+2}}{{}}{{#cx}}{{A}}{{/cx}}<!-- {{Z}} -->{{text:B}}{{^Tags}}{{/Tags}}",
    )
    .unwrap();
    assert_eq!(
        parsed.referenced_field_names(),
        ["B", "", "cx", "A", "Tags"]
    );
}
