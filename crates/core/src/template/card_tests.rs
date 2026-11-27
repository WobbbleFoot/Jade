//! Card rendering, AV extraction and type-in comparison tests (P02.09; ANALYSIS §12, §14).

use super::av::{extract_av_tags, strip_av_tags};
use super::typeanswer::opcodes_for_test;
use super::*;
use crate::ids::{DeckId, NotetypeId};
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig};
use crate::ops::Op;
use crate::time::FixedClock;
use DiffToken::{Bad, Good, Missed};

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap()
}

fn add_notetype(
    col: &mut Collection,
    kind: NotetypeKind,
    fields: &[&str],
    templates: &[(&str, &str)],
) -> NotetypeId {
    let mut nt = Notetype {
        name: "Test".into(),
        config: NotetypeConfig {
            kind,
            css: ".card { color: black; }".into(),
            ..NotetypeConfig::default()
        },
        fields: fields
            .iter()
            .map(|&name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .collect(),
        templates: templates
            .iter()
            .enumerate()
            .map(|(i, &(q, a))| CardTemplate {
                name: format!("Card {}", i + 1),
                config: CardTemplateConfig {
                    q_format: q.into(),
                    a_format: a.into(),
                    q_format_browser: if i == 0 {
                        "B:{{Front}}".into()
                    } else {
                        String::new()
                    },
                    ..CardTemplateConfig::default()
                },
                ..CardTemplate::default()
            })
            .collect(),
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn add(col: &mut Collection, ntid: NotetypeId, fields: &[&str]) -> Vec<CardId> {
    let mut note = col.new_note(ntid).unwrap();
    note.fields = fields.iter().map(|&f| f.to_owned()).collect();
    note.tags = vec!["t1".into()];
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    col.get_cards_of_note(note.id)
        .unwrap()
        .into_iter()
        .map(|c| c.id)
        .collect()
}

fn sound(name: &str) -> AvTag {
    AvTag::Sound {
        filename: name.into(),
    }
}

const FULL: RenderOptions = RenderOptions {
    browser: false,
    partial: false,
};

// ---- AV extraction -------------------------------------------------------------------------

#[test]
fn av_tags_extracted_in_document_order() {
    let (html, tags) = extract_av_tags(
        "a[sound:1.mp3]b[anki:tts lang=en_US]hi[/anki:tts]c[sound:x&amp;y.ogg]",
        'q',
    );
    assert_eq!(html, "a[anki:play:q:0]b[anki:play:q:1]c[anki:play:q:2]");
    assert_eq!(
        tags,
        vec![
            sound("1.mp3"),
            AvTag::Tts {
                text: "hi".into(),
                lang: "en_US".into(),
                voices: vec![],
                speed: 1.0
            },
            sound("x&y.ogg"),
        ]
    );
}

#[test]
fn tts_arguments_and_html_are_parsed() {
    let (html, tags) = extract_av_tags(
        "[anki:tts lang=fr_FR voices=Apple_A,MS_B speed=1.5 other]Bon<br>jour &amp; <b>x</b>[/anki:tts]",
        'a',
    );
    assert_eq!(html, "[anki:play:a:0]");
    assert_eq!(
        tags,
        vec![AvTag::Tts {
            text: "Bon jour & x".into(),
            lang: "fr_FR".into(),
            voices: vec!["Apple_A".into(), "MS_B".into()],
            speed: 1.5
        }]
    );
}

#[test]
fn strip_av_tags_removes_everything() {
    assert_eq!(
        strip_av_tags("x[sound:a.mp3]y[anki:tts lang=en]t[/anki:tts]z"),
        "xyz"
    );
}

// ---- render_card ---------------------------------------------------------------------------

#[test]
fn front_side_audio_is_stripped_and_answer_audio_indexed_from_zero() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[("{{Front}}", "{{FrontSide}}<hr id=answer>{{Back}}")],
    );
    let cards = add(
        &mut col,
        nt,
        &["Q[sound:q.mp3]", "A[sound:a1.mp3][sound:a2.mp3]"],
    );
    let r = col.render_card(cards[0], FULL).unwrap();
    assert_eq!(r.question_html, "Q[anki:play:q:0]");
    assert_eq!(r.question_av_tags, vec![sound("q.mp3")]);
    assert_eq!(
        r.answer_html,
        "Q<hr id=answer>A[anki:play:a:0][anki:play:a:1]"
    );
    assert_eq!(r.answer_av_tags, vec![sound("a1.mp3"), sound("a2.mp3")]);
    assert_eq!(r.css, ".card { color: black; }");
    assert_eq!(r.ord, 0);
    assert_eq!(r.template_name, "Card 1");
    assert_eq!(r.notetype_kind, NotetypeKind::Normal);
}

#[test]
fn partial_browser_and_special_fields() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[("{{Front}}|{{Deck}}|{{Tags}}|{{Card}}", "{{Back}}")],
    );
    let cards = add(&mut col, nt, &["F", "B"]);
    let r = col
        .render_card(
            cards[0],
            RenderOptions {
                browser: false,
                partial: true,
            },
        )
        .unwrap();
    assert_eq!(r.question_html, "F|Default|t1|Card 1");
    assert_eq!(r.answer_html, "");
    let r = col
        .render_card(
            cards[0],
            RenderOptions {
                browser: true,
                partial: false,
            },
        )
        .unwrap();
    assert_eq!(r.question_html, "B:F");
    assert_eq!(r.answer_html, "B");
}

#[test]
fn cloze_card_uses_its_ordinal() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Cloze,
        &["Text"],
        &[("{{cloze:Text}}", "{{cloze:Text}}")],
    );
    let cards = add(&mut col, nt, &["{{c1::a}} {{c2::b}}"]);
    assert_eq!(cards.len(), 2);
    let second = cards
        .iter()
        .map(|&id| col.render_card(id, FULL).unwrap())
        .find(|r| r.ord == 1)
        .unwrap();
    assert!(second.question_html.contains("data-ordinal=\"2\">[...]"));
    assert_eq!(second.template_name, "Card 1");
}

#[test]
fn type_in_placeholders() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[("{{Front}}{{type:nc:Back}}", "{{FrontSide}}<hr id=answer>")],
    );
    let cards = add(&mut col, nt, &["F", "a \"b\""]);
    let r = col.render_card(cards[0], FULL).unwrap();
    assert_eq!(
        r.question_html,
        "F<input type=\"text\" id=\"typeans\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\">"
    );
    assert_eq!(
        r.answer_html,
        "F<code id=\"typeans\" data-expected=\"a &quot;b&quot;\" data-nc></code><hr id=answer>"
    );
}

#[test]
fn type_in_unknown_field_and_cloze() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Cloze,
        &["Text"],
        &[("{{cloze:Text}}{{type:cloze:Text}}", "{{type:cloze:Text}}")],
    );
    let cards = add(&mut col, nt, &["{{c1::x}} {{c1::x}}"]);
    let r = col.render_card(cards[0], FULL).unwrap();
    assert!(r.question_html.ends_with("<input type=\"text\" id=\"typeans\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\">"));
    assert_eq!(
        r.answer_html,
        "<code id=\"typeans\" data-expected=\"x\"></code>"
    );

    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front"],
        &[("{{Front}}", "[[type:Nope]]")],
    );
    let cards = add(&mut col, nt, &["F"]);
    let r = col.render_card(cards[0], FULL).unwrap();
    assert!(
        r.answer_html
            .contains("data-code=\"typeAnswerUnknownField\"")
    );
}

#[test]
fn preview_of_unsaved_note() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[("{{Front}}", "{{Back}}"), ("{{Back}}", "{{Front}}")],
    );
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec!["one".into(), "two[sound:s.mp3]".into()];
    let r = col.render_note_preview(&note, 1, FULL).unwrap();
    assert_eq!(r.question_html, "two[anki:play:q:0]");
    assert_eq!(r.answer_html, "one");
    assert_eq!(r.ord, 1);
    assert_eq!(r.template_name, "Card 2");
    assert!(col.render_note_preview(&note, 5, FULL).is_err());
}

#[test]
fn notetype_preview_uses_unsaved_templates_and_css() {
    let mut col = col();
    let id = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[("{{Front}}", "{{Back}}")],
    );
    let mut nt = col.get_notetype(id).unwrap().unwrap();
    let mut note = col.new_note(id).unwrap();
    note.fields = vec!["f".into(), "b".into()];
    nt.templates[0].config.q_format = "EDITED {{Front}}".into();
    nt.config.css = ".card { color: red; }".into();
    let r = col.render_notetype_preview(&nt, &note, 0, FULL).unwrap();
    assert_eq!(r.question_html, "EDITED f");
    assert_eq!(r.css, ".card { color: red; }");
    let stored = col.get_notetype(id).unwrap().unwrap();
    assert_eq!(stored.templates[0].config.q_format, "{{Front}}");
}

#[test]
fn notetype_preview_validates_inputs() {
    let mut col = col();
    let id = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[("{{Front}}", "{{Back}}")],
    );
    let nt = col.get_notetype(id).unwrap().unwrap();
    let mut note = col.new_note(id).unwrap();
    note.fields = vec!["f".into(), "b".into()];
    let e = col
        .render_notetype_preview(&nt, &note, 1, FULL)
        .unwrap_err();
    assert_eq!(e.kind, crate::error::AppErrorKind::InvalidInput);
    note.fields.push("extra".into());
    let e = col
        .render_notetype_preview(&nt, &note, 0, FULL)
        .unwrap_err();
    assert_eq!(e.kind, crate::error::AppErrorKind::InvalidInput);
}

#[test]
fn notetype_preview_cloze() {
    let mut col = col();
    let id = add_notetype(
        &mut col,
        NotetypeKind::Cloze,
        &["Text"],
        &[("{{cloze:Text}}", "{{cloze:Text}}")],
    );
    let nt = col.get_notetype(id).unwrap().unwrap();
    let mut note = col.new_note(id).unwrap();
    note.fields = vec!["a {{c1::b}} {{c2::c}}".into()];
    let r = col.render_notetype_preview(&nt, &note, 1, FULL).unwrap();
    assert!(r.question_html.contains("[...]"));
    assert!(r.question_html.contains(">b<") && !r.question_html.contains(">c<"));
    assert_eq!(r.ord, 1);
}

#[test]
fn missing_card_is_not_found() {
    let mut col = col();
    let err = col.render_card(CardId(42), FULL).unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::NotFound);
}

// ---- type-in comparison --------------------------------------------------------------------

fn cmp(expected: &str, provided: &str, nc: bool, ci: bool) -> Vec<DiffToken> {
    compare_typed_answer(
        expected,
        provided,
        TypeAnswerOptions {
            ignore_combining: nc,
            case_insensitive: ci,
        },
    )
}

fn g(s: &str) -> DiffToken {
    Good(s.into())
}
fn b(s: &str) -> DiffToken {
    Bad(s.into())
}
fn m(s: &str) -> DiffToken {
    Missed(s.into())
}

#[test]
fn diff_snapshots() {
    let cases: &[(&str, &str, bool, bool, Vec<DiffToken>)] = &[
        ("hello", "hello", false, false, vec![g("hello")]),
        ("hello", "", false, false, vec![m("hello")]),
        ("", "", false, false, vec![]),
        (
            "hello",
            "helo",
            false,
            false,
            vec![g("hel"), m("l"), g("o")],
        ),
        ("hello", "hellox", false, false, vec![g("hello"), b("x")]),
        (
            "hello",
            "jello",
            false,
            false,
            vec![b("j"), m("h"), g("ello")],
        ),
        (
            "Hello",
            "hello",
            false,
            false,
            vec![b("h"), m("H"), g("ello")],
        ),
        ("Hello", "hello", false, true, vec![g("Hello")]),
        // HTML, entities, line breaks and AV tags in the expected text are cleaned.
        (
            "<b>a&amp;b</b><br>c[sound:x.mp3]",
            "a&b c",
            false,
            false,
            vec![g("a&b c")],
        ),
        // Combining characters: NFC on both sides; `nc` ignores marks but displays them.
        ("café", "cafe\u{301}", false, false, vec![g("café")]),
        ("café", "cafe", false, false, vec![g("caf"), b("e"), m("é")]),
        ("café", "cafe", true, false, vec![g("café")]),
        ("CAFÉ", "cafe", true, true, vec![g("CAFÉ")]),
        ("ἄνθρωπος", "ανθρωπος", true, false, vec![g("ἄνθρωπος")]),
        (
            "ἄνθρωπος",
            "ανθρωποσ",
            true,
            false,
            vec![g("ἄνθρωπο"), b("σ"), m("ς")],
        ),
    ];
    for (expected, provided, nc, ci, want) in cases {
        assert_eq!(
            &cmp(expected, provided, *nc, *ci),
            want,
            "{expected:?} vs {provided:?} nc={nc} ci={ci}"
        );
    }
}

#[test]
fn sequence_matcher_matches_python_difflib() {
    // Expected values from CPython 3 `difflib.SequenceMatcher(None, a, b).get_opcodes()`.
    assert_eq!(
        opcodes_for_test("qabxcd", "abycdf"),
        vec![
            ("delete", 0, 1, 0, 0),
            ("equal", 1, 3, 0, 2),
            ("replace", 3, 4, 2, 3),
            ("equal", 4, 6, 3, 5),
            ("insert", 6, 6, 5, 6),
        ]
    );
    let a = "a".repeat(250) + "b";
    let b = "a".repeat(250) + "c";
    assert_eq!(
        opcodes_for_test(&a, &b),
        vec![("equal", 0, 250, 0, 250), ("replace", 250, 251, 250, 251)],
        "autojunk: popular characters are only found by extension"
    );
}

#[test]
fn tts_cloze_blank_is_spoken_as_blank_text() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Cloze,
        &["Text"],
        &[(
            "{{tts en_US:cloze:Text}}|{{tts en_US cloze_blank=something:cloze:Text}}",
            "{{tts en_US:cloze:Text}}",
        )],
    );
    let cards = add(
        &mut col,
        nt,
        &["The {{c1::cat}} sat on the {{c2::mat::rug}}"],
    );
    let mut rendered: Vec<RenderedCard> = cards
        .iter()
        .map(|&id| col.render_card(id, FULL).unwrap())
        .collect();
    rendered.sort_by_key(|r| r.ord);
    let text = |tag: &AvTag| match tag {
        AvTag::Tts { text, .. } => text.clone(),
        AvTag::Sound { .. } => panic!("sound"),
    };
    let q: Vec<String> = rendered[0].question_av_tags.iter().map(text).collect();
    assert_eq!(
        q,
        ["The blank sat on the mat", "The something sat on the mat"]
    );
    // The answer side reveals the cloze; nothing to replace.
    assert_eq!(
        text(&rendered[0].answer_av_tags[0]),
        "The cat sat on the mat"
    );
    // A hint is spoken as written, brackets included (Anki).
    assert_eq!(
        text(&rendered[1].question_av_tags[0]),
        "The cat sat on the [rug]"
    );
}

#[test]
fn tts_cloze_blank_argument_parsing() {
    let (_, tags) = extract_av_tags(
        "[anki:tts lang=en_US cloze_blank= speed=2]a [...] b[/anki:tts]",
        'q',
    );
    assert_eq!(
        tags,
        vec![AvTag::Tts {
            text: "a  b".into(),
            lang: "en_US".into(),
            voices: vec![],
            speed: 2.0
        }]
    );
}
