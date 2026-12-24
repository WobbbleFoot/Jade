//! Card rendering, AV extraction and type-in comparison tests (P02.09; ANALYSIS §12, §14).

use super::av::{extract_av_tags, strip_av_tags};
use super::typeanswer::{TypeAnswerOptions, compare, opcodes_for_test};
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
    fill_empty: false,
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
                fill_empty: false,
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
                fill_empty: false,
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
        "F<center><input type=\"text\" id=\"typeans\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\" style=\"font-size: 20px;\"></center>"
    );
    assert_eq!(
        r.answer_html,
        "F<code id=\"typeans\" data-expected=\"a &quot;b&quot;\" data-nc data-font=\"\" data-size=\"0\"></code><hr id=answer>"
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
    assert!(r.question_html.ends_with("<center><input type=\"text\" id=\"typeans\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\" style=\"font-size: 20px;\"></center>"));
    assert_eq!(
        r.answer_html,
        "<code id=\"typeans\" data-expected=\"x\" data-font=\"\" data-size=\"0\"></code>"
    );

    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front"],
        &[("{{Front}}[[type:Nope]]", "[[type:Nope]]")],
    );
    let cards = add(&mut col, nt, &["F"]);
    let r = col.render_card(cards[0], FULL).unwrap();
    assert!(
        r.question_html
            .contains("data-code=\"typeAnswerUnknownField\"")
    );
    // Anki warns on the question only (qt/aqt/reviewer.py:733-738, 754-755).
    assert_eq!(r.answer_html, "");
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
    compare(
        expected,
        provided,
        TypeAnswerOptions {
            ignore_combining: nc,
            case_insensitive: ci,
        },
    )
    .tokens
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

/// TYPEANS-NC-ALIGN: `nc` is Anki's `DiffNonCombining` (rslib typeanswer.rs:198-223): NFKD on
/// both sides, typed marks dropped, expected marks kept on the previous character. Every case
/// is checked and all mismatches are reported together.
#[test]
fn nc_matches_anki_non_combining() {
    let cases: &[(&str, &str, bool, bool, Vec<DiffToken>)] = &[
        // a: compatibility ligature.
        ("ﬁle", "file", true, false, vec![g("ﬁle")]),
        // b: full-width and half-width forms.
        ("ＡＢ", "AB", true, false, vec![g("ＡＢ")]),
        ("ﾊ", "ハ", true, false, vec![g("ﾊ")]),
        ("ハ", "ﾊ", true, false, vec![g("ハ")]),
        // c: a leading orphan mark in the expected text is ignored (and not displayed in a diff).
        ("\u{301}abc", "abc", true, false, vec![g("\u{301}abc")]),
        (
            "\u{301}abc",
            "abd",
            true,
            false,
            vec![g("ab"), b("d"), m("c")],
        ),
        // d: an orphan mark in the typed text is ignored.
        ("abc", "\u{301}abc", true, false, vec![g("abc")]),
        // e: typed marks are not displayed.
        ("ab", "abé", true, false, vec![g("ab"), b("e")]),
        ("ab", "abÉ", true, true, vec![g("ab"), b("E")]),
        // Pins: Anki's own cases (typeanswer.rs:422-439) and no replacement map (Ł, ø).
        ("שִׁנּוּן", "שנון", true, false, vec![g("שִׁנּוּן")]),
        ("חוֹף", "חופ", true, false, vec![g("חוֹ"), b("פ"), m("ף")]),
        ("ば", "は", true, false, vec![g("ば")]),
        ("Việt Nam", "Viet Nam", true, false, vec![g("Việt Nam")]),
        ("Łódź", "Lodz", true, false, vec![b("L"), m("Ł"), g("ódź")]),
        ("ø", "o", true, false, vec![b("o"), m("ø")]),
    ];
    let failures: Vec<String> = cases
        .iter()
        .filter_map(|(expected, provided, nc, ci, want)| {
            let got = cmp(expected, provided, *nc, *ci);
            (&got != want).then(|| {
                format!("{expected:?} vs {provided:?} ci={ci}: got {got:?}, want {want:?}")
            })
        })
        .collect();
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

#[test]
fn sequence_matcher_opcodes() {
    // Under 200 characters. Longer texts: `typed_answer_tests.rs`, `long_answers_match_real_anki`.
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
        "popular characters are matched"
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

// ---- empty cards (RENDER-EMPTY-FRONT-MSG; Anki rslib template.rs:617-650, render.rs:73-80) ----

const BROWSER: RenderOptions = RenderOptions {
    browser: true,
    partial: false,
    fill_empty: false,
};

fn render_ord(
    col: &mut Collection,
    cards: &[CardId],
    ord: u16,
    options: RenderOptions,
) -> RenderedCard {
    cards
        .iter()
        .map(|&id| col.render_card(id, options).unwrap())
        .find(|r| r.ord == ord)
        .unwrap()
}

/// Front/Back with card 2 = `{{Back}}` / `{{Front}}`. Both cards are generated with Back "B",
/// then Back is set to `back`.
fn two_card_note(col: &mut Collection, back: &str) -> Vec<CardId> {
    let nt = add_notetype(
        col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[
            ("{{Front}}", "{{FrontSide}}<hr id=answer>{{Back}}"),
            ("{{Back}}", "{{Front}}[sound:a.mp3]"),
        ],
    );
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec!["F".into(), "B".into()];
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    note.fields[1] = back.into();
    col.update_note(&mut note).unwrap();
    col.get_cards_of_note(note.id)
        .unwrap()
        .into_iter()
        .map(|c| c.id)
        .collect()
}

/// Renders front template `q` of a one-template Front/Back note type through the editor
/// preview (which does not fill empty fields).
fn preview_front(q: &str, fields: [&str; 2], tags: &[&str]) -> RenderedCard {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[(q, "{{FrontSide}}|{{Back}}")],
    );
    let mut note = col.new_note(nt).unwrap();
    note.fields = fields.iter().map(|&f| f.to_owned()).collect();
    note.tags = tags.iter().map(|&t| t.to_owned()).collect();
    col.render_note_preview(&note, 0, FULL).unwrap()
}

/// (a) A normal card whose front renders no field is empty: question as rendered, no answer.
#[test]
fn empty_front_normal_card() {
    let mut col = col();
    let cards = two_card_note(&mut col, "");
    let r = render_ord(&mut col, &cards, 1, FULL);
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));
    assert_eq!(r.question_html, "");
    assert_eq!(r.answer_html, "");
    assert!(r.answer_av_tags.is_empty());
}

/// (b) A front with a non-empty field is not empty; the answer renders as before.
#[test]
fn nonempty_front_is_not_empty() {
    let mut col = col();
    let cards = two_card_note(&mut col, "");
    let r = render_ord(&mut col, &cards, 0, FULL);
    assert_eq!(r.empty, None);
    assert_eq!(r.answer_html, "F<hr id=answer>");
    let cards = two_card_note(&mut col, "B");
    let r = render_ord(&mut col, &cards, 1, FULL);
    assert_eq!(r.empty, None);
    assert_eq!(r.answer_html, "F[anki:play:a:0]");
    assert_eq!(r.answer_av_tags, vec![sound("a.mp3")]);
}

/// (c) Whitespace and bare br/div tags count as empty (Anki's field_is_empty); the question
/// keeps what it rendered.
#[test]
fn blank_markup_field_is_empty() {
    let mut col = col();
    let cards = two_card_note(&mut col, "<br> <div></div>");
    let r = render_ord(&mut col, &cards, 1, FULL);
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));
    assert_eq!(r.question_html, "<br> <div></div>");
}

/// (d) Literal template text never counts as content.
#[test]
fn literal_text_only_front_is_empty() {
    let r = preview_front("Static {{#Back}}x{{/Back}}", ["", ""], &[]);
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));
    assert_eq!(r.question_html, "Static ");
    assert_eq!(r.answer_html, "");
}

/// (e) Special fields with a value count (Anki's render field map).
#[test]
fn special_fields_count_as_content() {
    for q in [
        "{{Tags}}",
        "{{Deck}}",
        "{{Subdeck}}",
        "{{Type}}",
        "{{Card}}",
        "{{CardFlag}}",
        "{{CardID}}",
    ] {
        let r = preview_front(q, ["", ""], &["t1"]);
        assert_eq!(r.empty, None, "{q}");
    }
}

/// (f) `{{Tags}}` on a note without tags is an empty field.
#[test]
fn empty_tags_is_empty() {
    let r = preview_front("{{Tags}}", ["", ""], &[]);
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));
}

/// (g) Conditionals are followed: a field behind a false conditional does not count.
#[test]
fn conditionals_are_evaluated() {
    let r = preview_front("{{#Back}}{{Front}}{{/Back}}", ["F", ""], &[]);
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));
    let r = preview_front("{{^Back}}{{Front}}{{/Back}}", ["F", ""], &[]);
    assert_eq!(r.empty, None);
}

/// (h) The card's own `c<ord>` pseudo-field is non-empty ("1"), as in Anki's field map.
#[test]
fn card_ordinal_pseudo_field_counts() {
    let r = preview_front("{{#c1}}{{Front}}{{/c1}}", ["F", ""], &[]);
    assert_eq!(r.empty, None);
    let r = preview_front("{{c1}}", ["", ""], &[]);
    assert_eq!(r.empty, None);
    let r = preview_front("{{#c2}}{{Front}}{{/c2}}", ["F", ""], &[]);
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));
}

/// (i) Browser rendering never reports an empty front (Anki: `!browser`).
#[test]
fn browser_render_skips_empty_front() {
    let mut col = col();
    let cards = two_card_note(&mut col, "");
    let r = render_ord(&mut col, &cards, 1, BROWSER);
    assert_eq!(r.empty, None);
    assert_eq!(r.answer_html, "F[anki:play:a:0]");
}

/// A cloze note (Text, Extra) generated with c1 and c2, then edited to the given fields.
fn cloze_cards(col: &mut Collection, text_after: &str, extra_after: &str) -> Vec<CardId> {
    let nt = add_notetype(
        col,
        NotetypeKind::Cloze,
        &["Text", "Extra"],
        &[("{{cloze:Text}}", "{{cloze:Text}}<br>{{Extra}}[sound:e.mp3]")],
    );
    // The fixture's browser front uses `Front`, which a cloze note type lacks.
    let mut stored = col.get_notetype(nt).unwrap().unwrap();
    stored.templates[0].config.q_format_browser = "B:{{cloze:Text}}".into();
    col.update_notetype(stored).unwrap();
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec!["{{c1::a}} {{c2::b}}".into(), String::new()];
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    note.fields = vec![text_after.into(), extra_after.into()];
    col.update_note(&mut note).unwrap();
    col.get_cards_of_note(note.id)
        .unwrap()
        .into_iter()
        .map(|c| c.id)
        .collect()
}

/// (j) A cloze card whose number is in no field reports MissingCloze with that number.
#[test]
fn missing_cloze_number() {
    let mut col = col();
    let cards = cloze_cards(&mut col, "{{c1::a}} b", "");
    let r = render_ord(&mut col, &cards, 1, FULL);
    assert_eq!(r.empty, Some(EmptyCard::MissingCloze { number: 2 }));
    // Anki's cloze filter renders nothing for an ordinal the text lacks.
    assert_eq!(r.question_html, "");
    assert_eq!(r.answer_html, "");
    assert!(r.answer_av_tags.is_empty());
    let r = render_ord(&mut col, &cards, 0, FULL);
    assert_eq!(r.empty, None);
}

/// (k) The cloze number may be in any field, not only the one the template uses.
#[test]
fn cloze_number_in_another_field_is_not_missing() {
    let mut col = col();
    let cards = cloze_cards(&mut col, "{{c1::a}} b", "{{c2::x}}");
    let r = render_ord(&mut col, &cards, 1, FULL);
    assert_eq!(r.empty, None);
    assert!(r.answer_html.contains("[anki:play:a:0]"));
}

/// (l) The missing-cloze check also runs in browser mode (Anki checks it before `browser`).
#[test]
fn missing_cloze_in_browser_mode() {
    let mut col = col();
    let cards = cloze_cards(&mut col, "{{c1::a}} b", "");
    let r = render_ord(&mut col, &cards, 1, BROWSER);
    assert_eq!(r.empty, Some(EmptyCard::MissingCloze { number: 2 }));
    assert_eq!(r.question_html, "B:");
}

/// (m) A cloze card is never "empty front", even if its front renders no field.
#[test]
fn cloze_card_never_empty_front() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Cloze,
        &["Text", "Extra"],
        &[("{{Extra}}", "{{cloze:Text}}")],
    );
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec!["{{c1::a}}".into(), String::new()];
    let r = col.render_note_preview(&note, 0, FULL).unwrap();
    assert_eq!(r.empty, None);
}

/// (n) A template error keeps its inline error and skips the check (Anki returns the error).
#[test]
fn template_error_skips_the_check() {
    for q in ["{{#Front}}{{Back}}", "{{Nope}}"] {
        let r = preview_front(q, ["", ""], &[]);
        assert_eq!(r.empty, None, "{q}");
        assert!(r.question_html.contains("template-error"), "{q}");
        assert!(r.answer_html.contains('|'), "{q}: the answer still renders");
    }
}

/// (o) Partial (question-only) renders report emptiness too; the wire format omits `empty`
/// when unset (CCR-EMPTY-CARD).
#[test]
fn partial_render_and_wire_format() {
    let mut col = col();
    let cards = two_card_note(&mut col, "");
    let partial = RenderOptions {
        browser: false,
        partial: true,
        fill_empty: false,
    };
    let r = render_ord(&mut col, &cards, 1, partial);
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));
    let json = serde_json::to_value(&r).unwrap();
    assert_eq!(json["empty"], serde_json::json!("emptyFront"));

    let mut r = render_ord(&mut col, &cards, 0, FULL);
    let json = serde_json::to_value(&r).unwrap();
    assert!(json.get("empty").is_none());
    let back: RenderedCard = serde_json::from_value(json).unwrap();
    assert_eq!(back.empty, None);
    r.empty = Some(EmptyCard::MissingCloze { number: 3 });
    let json = serde_json::to_value(&r).unwrap();
    assert_eq!(
        json["empty"],
        serde_json::json!({"missingCloze": {"number": 3}})
    );
}

/// The note type preview fills blank fields like Anki's card layout screen (fill_empty_fields,
/// rslib notetype/render.rs:73-80, 196-209): "(Field)", or a sample cloze for a cloze field the
/// front uses. So a new note type's preview is not "empty".
#[test]
fn notetype_preview_fills_empty_fields() {
    let mut col = col();
    let id = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[("{{Front}}", "{{FrontSide}}|{{Back}}")],
    );
    let nt = col.get_notetype(id).unwrap().unwrap();
    let mut note = col.new_note(id).unwrap();
    note.fields = vec![String::new(), "<br>".into()];
    let r = col.render_notetype_preview(&nt, &note, 0, FULL).unwrap();
    assert_eq!(r.empty, None);
    assert_eq!(r.question_html, "(Front)");
    assert_eq!(r.answer_html, "(Front)|(Back)");
    // Non-blank fields are kept.
    note.fields = vec!["f".into(), String::new()];
    let r = col.render_notetype_preview(&nt, &note, 0, FULL).unwrap();
    assert_eq!(r.answer_html, "f|(Back)");
    // The editor preview does not fill.
    note.fields = vec![String::new(), String::new()];
    let r = col.render_note_preview(&note, 0, FULL).unwrap();
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));

    let id = add_notetype(
        &mut col,
        NotetypeKind::Cloze,
        &["Text", "Extra"],
        &[("{{cloze:Text}}", "{{cloze:Text}}|{{Extra}}")],
    );
    let nt = col.get_notetype(id).unwrap().unwrap();
    let mut note = col.new_note(id).unwrap();
    note.fields = vec![String::new(), String::new()];
    let r = col.render_notetype_preview(&nt, &note, 0, FULL).unwrap();
    assert_eq!(r.empty, None);
    assert!(
        r.question_html
            .starts_with("This is a <span class=\"cloze\""),
        "{}",
        r.question_html
    );
    assert!(
        r.question_html.ends_with(" cloze deletion."),
        "{}",
        r.question_html
    );
    assert!(r.answer_html.ends_with("|(Extra)"), "{}", r.answer_html);
    // The sample has no c2: card 2 is a missing cloze, as in Anki.
    let r = col.render_notetype_preview(&nt, &note, 1, FULL).unwrap();
    assert_eq!(r.empty, Some(EmptyCard::MissingCloze { number: 2 }));
}

/// `{{Deck}}`/`{{Subdeck}}` of a card whose deck is missing render "(Deck)", as Anki's
/// add_special_fields (rslib notetype/render.rs:173-176), so a front of only `{{Deck}}` is not
/// empty. Same on both previews when the current deck is missing.
#[test]
fn missing_deck_renders_placeholder() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[("{{Deck}}", "{{Front}}"), ("{{Subdeck}}", "{{Front}}")],
    );
    let cards = add(&mut col, nt, &["F", "B"]);
    assert_eq!(cards.len(), 2);
    col.storage
        .db()
        .execute_batch("UPDATE cards SET did = 4242")
        .unwrap();
    for ord in [0, 1] {
        let r = render_ord(&mut col, &cards, ord, FULL);
        assert_eq!(r.question_html, "(Deck)", "card {ord}");
        assert_eq!(r.empty, None, "card {ord}");
    }

    col.set_config_json(
        crate::config::ConfigKey::CurrentDeckId.as_str(),
        serde_json::json!(4242),
    )
    .unwrap();
    let note = {
        let mut note = col.new_note(nt).unwrap();
        note.fields = vec![String::new(), String::new()];
        note
    };
    let r = col.render_note_preview(&note, 0, FULL).unwrap();
    assert_eq!(r.question_html, "(Deck)");
    assert_eq!(r.empty, None);
    let stored = col.get_notetype(nt).unwrap().unwrap();
    let r = col
        .render_notetype_preview(&stored, &note, 1, FULL)
        .unwrap();
    assert_eq!(r.question_html, "(Deck)");
}

/// The editor/Add preview fills blank fields only when asked (`RenderOptions.fill_empty`, Anki's
/// `render_uncommitted_card(fill_empty)`, rslib notetype/render.rs:73-80). Reviewer renders
/// ignore it.
#[test]
fn note_preview_fill_empty_option() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[
            ("{{Front}}", "{{FrontSide}}|{{Back}}"),
            ("{{Back}}", "{{FrontSide}}|{{Front}}"),
        ],
    );
    let fill = RenderOptions {
        fill_empty: true,
        ..FULL
    };
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec!["f".into(), String::new()];
    let r = col.render_note_preview(&note, 1, fill).unwrap();
    assert_eq!(r.empty, None);
    assert_eq!(r.question_html, "(Back)");
    assert_eq!(r.answer_html, "(Back)|f");
    // The fill uses the front of the card being rendered (cloze fields of that front).
    let r = col.render_note_preview(&note, 0, fill).unwrap();
    assert_eq!(r.answer_html, "f|(Back)");
    // Off by default: the blank front is reported.
    let r = col.render_note_preview(&note, 1, FULL).unwrap();
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));
    assert_eq!(r.answer_html, "");

    // Cloze: the sample cloze goes into the cloze field the front uses.
    let id = add_notetype(
        &mut col,
        NotetypeKind::Cloze,
        &["Text", "Extra"],
        &[("{{cloze:Text}}", "{{cloze:Text}}|{{Extra}}")],
    );
    let mut note = col.new_note(id).unwrap();
    note.fields = vec![String::new(), String::new()];
    let r = col.render_note_preview(&note, 0, fill).unwrap();
    assert_eq!(r.empty, None);
    assert!(
        r.question_html
            .starts_with("This is a <span class=\"cloze\"")
    );

    // A saved card renders as stored whatever the option says.
    let cards = two_card_note(&mut col, "");
    let r = render_ord(&mut col, &cards, 1, fill);
    assert_eq!(r.empty, Some(EmptyCard::EmptyFront));

    // Wire format: `fillEmpty` is optional and defaults to false.
    let opts: RenderOptions =
        serde_json::from_value(serde_json::json!({"browser": false, "partial": false})).unwrap();
    assert!(!opts.fill_empty);
    let opts: RenderOptions = serde_json::from_value(
        serde_json::json!({"browser": false, "partial": false, "fillEmpty": true}),
    )
    .unwrap();
    assert!(opts.fill_empty);
}

/// UNCHECKED-AREAS 57: a picture shows whatever its name, on every surface: Study, Insights and
/// the browser render a card; Add and the note type editor render previews (Anki
/// `escape_media_filenames`, qt/aqt/main.py:640-643).
#[test]
fn media_paths_are_encoded_wherever_a_card_is_shown() {
    let mut col = col();
    let back = r#"{{FrontSide}}<hr id=answer>{{Back}}<img src="_logo #2.png">"#;
    let nt = add_notetype(
        &mut col,
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[("{{Front}} {{type:Back}}", back)],
    );
    let fields = [r#"<img src="Q#1.png">"#, "<img src='50%.png'>"];
    let card = add(&mut col, nt, &fields)[0];
    let mut note = col.new_note(nt).unwrap();
    note.fields = fields.map(str::to_owned).to_vec();
    let notetype = col.get_notetype(nt).unwrap().unwrap();
    let browser = RenderOptions {
        browser: true,
        ..FULL
    };
    for (surface, shown) in [
        ("card", col.render_card(card, FULL).unwrap()),
        ("browser", col.render_card(card, browser).unwrap()),
        ("add", col.render_note_preview(&note, 0, FULL).unwrap()),
        (
            "note type",
            col.render_notetype_preview(&notetype, &note, 0, FULL)
                .unwrap(),
        ),
    ] {
        let (q, a) = (shown.question_html, shown.answer_html);
        assert!(q.contains(r#"<img src="Q%231.png">"#), "{surface}: {q}");
        for picture in [
            r#"<img src="Q%231.png">"#,
            "<img src='50%.png'>",
            r#"<img src="_logo%20%232.png">"#,
        ] {
            assert!(a.contains(picture), "{surface}: {a}");
        }
        assert!(!a.contains("Q#1"), "{surface}: {a}");
    }
    // The typed answer is compared with the field as written.
    let answer = col.render_card(card, FULL).unwrap().answer_html;
    assert!(answer.contains("data-expected=\"&lt;img src=&#x27;50%.png"));
}

/// The scanner finds exactly what the pattern it replaces finds.
#[test]
fn av_tags_are_found_as_the_pattern_does() {
    let pattern = crate::text::regex(r"(?s)\[sound:(.+?)\]|\[anki:tts([^\]]*)\](.*?)\[/anki:tts\]");
    let pieces = [
        "[sound:",
        "]",
        "[anki:tts",
        "[anki:tts en]",
        "[/anki:tts]",
        "[",
        "é",
    ];
    for text in crate::text::tests::texts_of(&pieces, 5) {
        assert_eq!(
            strip_av_tags(&text),
            pattern.replace_all(&text, ""),
            "{text}"
        );
        let mut n = 0;
        let marked = pattern.replace_all(&text, |_: &regex::Captures<'_>| {
            n += 1;
            format!("[anki:play:q:{}]", n - 1)
        });
        let (html, tags) = extract_av_tags(&text, 'q');
        assert_eq!((html.as_str(), tags.len()), (marked.as_ref(), n), "{text}");
        for (tag, caps) in tags.iter().zip(pattern.captures_iter(&text)) {
            match (tag, caps.get(1)) {
                (AvTag::Sound { filename }, Some(name)) => assert_eq!(filename, name.as_str()),
                (AvTag::Tts { text: said, .. }, None) => assert_eq!(said, caps[3].trim()),
                _ => panic!("{text}: {tags:?}"),
            }
        }
    }
}

/// SEC-PASS-WAVE1 C11: the time to render a card grows with its size, not with its square.
/// The bound is far above what one pass takes and far below what a scan to the end of the field
/// for each repeat takes.
#[test]
fn rendering_time_is_linear_in_the_field() {
    let mut slow = Vec::new();
    for (what, kind, front, unit) in [
        (
            "speech",
            NotetypeKind::Normal,
            "{{Front}}",
            "[anki:tts][sound:a]",
        ),
        ("comment", NotetypeKind::Normal, "{{text:Front}}", "<!--a>"),
        ("style", NotetypeKind::Normal, "{{text:Front}}", "<style>"),
        ("script", NotetypeKind::Normal, "{{text:Front}}", "<script>"),
        (
            "latex",
            NotetypeKind::Normal,
            "{{Front}}",
            "[latex][$]x[/$]",
        ),
        ("math", NotetypeKind::Cloze, "{{cloze:Front}}", r"\( \["),
        (
            "picture",
            NotetypeKind::Normal,
            "{{Front}}",
            "<img src=\"a>",
        ),
        (
            "quote",
            NotetypeKind::Normal,
            "{{Front}}",
            "<img '\"'><img src=a>",
        ),
    ] {
        let mut col = col();
        let nt = add_notetype(&mut col, kind, &["Front"], &[(front, "")]);
        let mut note = col.new_note(nt).unwrap();
        note.fields[0] = "{{c1::a}}".to_owned();
        while note.fields[0].len() < 1 << 20 {
            note.fields[0].push_str(unit);
            note.fields[0].push_str("0123456789012345678901234567890123456789");
        }
        let start = std::time::Instant::now();
        col.render_note_preview(&note, 0, FULL).unwrap();
        let took = start.elapsed();
        println!("{what}: {took:?}");
        if took.as_secs() >= 3 {
            slow.push(format!("{what}: {took:?}"));
        }
    }
    assert!(slow.is_empty(), "{slow:?}");
}

/// The text spoken for a cloze is a word or two. A longer one than 256 characters isn't used.
#[test]
fn an_overlong_cloze_blank_is_spoken_as_the_usual_one() {
    let said = |blank: &str| {
        let html = format!("[anki:tts lang=en_US cloze_blank={blank}]a [...] b[/anki:tts]");
        match extract_av_tags(&html, 'q').1.remove(0) {
            AvTag::Tts { text, .. } => text,
            AvTag::Sound { .. } => panic!("sound"),
        }
    };
    let longest = "é".repeat(256);
    assert_eq!(said(&longest), format!("a {longest} b"));
    assert_eq!(said(&"é".repeat(257)), "a blank b");
}

/// Speech counts towards the output limit like the HTML it comes from.
#[test]
fn speech_past_the_output_limit_shows_the_template_error() {
    let blank = "x".repeat(256);
    let times = crate::limits::MAX_RENDERED_BYTES / blank.len() + 1;
    for (side, title) in [('q', "Front template"), ('a', "Back template")] {
        let tag = |times: usize| {
            let text = "[...]".repeat(times);
            format!("[anki:tts lang=en_US cloze_blank={blank}]{text}[/anki:tts]")
        };
        // In one tag, and all tags together.
        for html in [tag(times), tag(times / 100 + 1).repeat(100)] {
            let (html, tags) = extract_av_tags(&html, side);
            assert!(
                html.contains("data-code=\"outputTooLarge\""),
                "{} bytes",
                html.len()
            );
            assert!(html.contains(title));
            assert!(tags.is_empty());
        }
        let (html, tags) = extract_av_tags(&tag(1_000), side);
        assert_eq!(html, format!("[anki:play:{side}:0]"));
        assert_eq!(tags.len(), 1);
    }
}
