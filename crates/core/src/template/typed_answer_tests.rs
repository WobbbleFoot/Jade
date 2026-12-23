//! "Type in the answer" on the answer side (STUDY-WIRE A1; ANALYSIS §14). Expected HTML comes from
//! Anki 26.09.4: `rslib/src/typeanswer.rs` (its unit tests are cases here) and
//! `qt/aqt/reviewer.py:698-798`.

use super::typeanswer::{TypeAnswerOptions, compare};
use super::*;
use crate::ids::DeckId;
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig};
use crate::ops::Op;
use crate::time::FixedClock;
use DiffToken::{Bad, Good, Missed};

const FULL: RenderOptions = RenderOptions {
    browser: false,
    partial: false,
    fill_empty: false,
};

/// Renders the first card of a one-template note. Field `i` has the font `Font<i>`, 20+i px.
fn card(kind: NotetypeKind, fields: &[(&str, &str)], q: &str, a: &str) -> RenderedCard {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap();
    let mut nt = Notetype {
        name: "Test".into(),
        config: NotetypeConfig {
            kind,
            ..NotetypeConfig::default()
        },
        fields: fields
            .iter()
            .enumerate()
            .map(|(i, &(name, _))| {
                let mut field = NoteField {
                    name: name.into(),
                    ..NoteField::default()
                };
                field.config.font_name = format!("Font{i}");
                field.config.font_size = 20 + i as u32;
                field
            })
            .collect(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            config: CardTemplateConfig {
                q_format: q.into(),
                a_format: a.into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    let mut note = col.new_note(nt.id).unwrap();
    note.fields = fields.iter().map(|&(_, v)| v.to_owned()).collect();
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    let id = col.get_cards_of_note(note.id).unwrap()[0].id;
    col.render_card(id, FULL).unwrap()
}

fn basic(front: &str, back: &str, q: &str, a: &str) -> RenderedCard {
    card(
        NotetypeKind::Normal,
        &[("Front", front), ("Back", back)],
        q,
        a,
    )
}

/// Anki's wrapper (reviewer.py:779-785) for field `i` around `<code id=typeans>…</code>`.
fn block(i: usize, inner: &str) -> String {
    format!(
        "\n<div style=\"font-family: 'Font{i}'; font-size: {}px\"><code id=typeans>{inner}</code></div>",
        20 + i
    )
}

/// The comparison of `typed` with a plain `{{type…:Back}}` field, without the wrapper.
fn typed_back(filter: &str, back: &str, typed: &str) -> (String, Vec<DiffToken>) {
    let r = basic(
        "F",
        back,
        &format!("{{{{Front}}}}{{{{{filter}:Back}}}}"),
        &format!("{{{{{filter}:Back}}}}"),
    );
    let out = render_typed_answer(&r.answer_html, typed);
    let wrapped = block(1, "\u{1}");
    let (start, end) = wrapped.split_once('\u{1}').unwrap();
    let inner = out
        .html
        .strip_prefix(start)
        .and_then(|h| h.strip_suffix(end))
        .unwrap_or_else(|| panic!("not in Anki's wrapper: {}", out.html))
        .to_owned();
    (inner, out.tokens)
}

const ARROW: &str = "<br><span id=typearrow>&darr;</span><br>";

#[test]
fn right_answer_is_one_green_run() {
    let (html, tokens) = typed_back("type", "<b>perro</b>", "perro");
    assert_eq!(html, "<span class=typeGood>perro</span>");
    assert_eq!(tokens, [Good("perro".into())]);
}

#[test]
fn wrong_answer_shows_typed_arrow_expected() {
    let (html, tokens) = typed_back("type", "1", "23");
    assert_eq!(
        html,
        format!("<span class=typeBad>23</span>{ARROW}<span class=typeMissed>1</span>")
    );
    assert_eq!(tokens, [Bad("23".into()), Missed("1".into())]);
}

/// typeanswer.rs:89-98: dashes stand for characters that were left out, never for replaced ones.
#[test]
fn dashes_only_for_pure_insertions() {
    let (html, _) = typed_back(
        "type",
        "¿Y ahora qué vamos a hacer?",
        "y ahora qe vamosa hacer",
    );
    assert_eq!(
        html,
        format!(
            "<span class=typeBad>y</span><span class=typeGood> ahora q</span>\
             <span class=typeBad>e</span><span class=typeGood> vamos</span>\
             <span class=typeMissed>-</span><span class=typeGood>a hacer</span>\
             <span class=typeMissed>-</span>{ARROW}\
             <span class=typeMissed>¿Y</span><span class=typeGood> ahora q</span>\
             <span class=typeMissed>ué</span><span class=typeGood> vamos</span>\
             <span class=typeMissed> </span><span class=typeGood>a hacer</span>\
             <span class=typeMissed>?</span>"
        )
    );
}

/// typeanswer.rs:42: nothing typed shows the expected text with no class.
#[test]
fn empty_answer_shows_plain_expected_text() {
    let (html, tokens) = typed_back("type", "<div>1 &lt; 23</div>", "");
    assert_eq!(html, "1 &lt; 23");
    assert_eq!(tokens, [Missed("1 < 23".into())]);
}

/// typeanswer.rs:198-240: marks are ignored, but the expected line still shows them; a left-out
/// letter is one dash even when it carries marks.
#[test]
fn nc_ignores_marks_and_shows_them_as_expected() {
    let (html, _) = typed_back("type:nc", "café", "cafe");
    assert_eq!(html, "<span class=typeGood>café</span>");
    let (html, _) = typed_back("type:nc", "ñandú", "ñand");
    assert_eq!(
        html,
        format!(
            "<span class=typeGood>nand</span><span class=typeMissed>-</span>{ARROW}\
             <span class=typeGood>n\u{303}and</span><span class=typeMissed>u\u{301}</span>"
        )
    );
}

/// Jade's extension (ANALYSIS "Parity departures"): the typed line keeps the user's own case.
#[test]
fn ci_ignores_case_and_shows_each_side_as_written() {
    let (html, tokens) = typed_back("type:ci", "Paris", "pARIS");
    assert_eq!(html, "<span class=typeGood>Paris</span>");
    assert_eq!(tokens, [Good("Paris".into())]);
    let (html, _) = typed_back("type:ci", "Paris", "pARI");
    assert_eq!(
        html,
        format!(
            "<span class=typeGood>pARI</span><span class=typeMissed>-</span>{ARROW}\
             <span class=typeGood>Pari</span><span class=typeMissed>s</span>"
        )
    );
}

/// typeanswer.rs:117-131: a token starting with a mark gets a no-break space, so the mark does
/// not join the token before it.
#[test]
fn leading_combining_mark_is_isolated() {
    let (html, _) = typed_back("type", "x", "x\u{323}\u{489}");
    assert!(
        html.contains("<span class=typeBad>\u{a0}\u{323}\u{489}</span>"),
        "{html}"
    );
    let (html, _) = typed_back("type", "x\u{489}", "x");
    assert!(
        html.ends_with("<span class=typeGood>x</span><span class=typeMissed>\u{a0}\u{489}</span>"),
        "{html}"
    );
}

#[test]
fn typed_text_and_expected_text_are_escaped() {
    let evil = "<img src=x onerror=\"alert('1')\">&amp;</code></div><script>";
    let escaped = "&lt;img src=x onerror=&quot;alert(&#x27;1&#x27;)&quot;&gt;&amp;amp;\
                   &lt;/code&gt;&lt;/div&gt;&lt;script&gt;";
    let (html, tokens) = typed_back("type", "9", evil);
    assert_eq!(
        html,
        format!("<span class=typeBad>{escaped}</span>{ARROW}<span class=typeMissed>9</span>")
    );
    assert_eq!(tokens, [Bad(evil.into()), Missed("9".into())]);
    let (html, _) = typed_back("type", "source &lt;dir&gt;/bin", "source <dir>/bin");
    assert_eq!(html, "<span class=typeGood>source &lt;dir&gt;/bin</span>");
}

/// The frame turns `[anki:play:a:0]` in the HTML into a replay button. In Anki that happens
/// before the comparison is inserted, so typed text never becomes one.
#[test]
fn typed_play_marker_stays_text() {
    let (html, _) = typed_back("type", "x", "[anki:play:a:0]");
    assert!(html.contains("&#91;anki:play:a:0]"), "{html}");
    assert!(!html.contains("[anki:play:"), "{html}");
}

/// `$1` in typed text is text, not a regex group; nor is a typed `<hr id=answer>` moved.
#[test]
fn typed_text_is_never_interpreted() {
    let (html, _) = typed_back("type", "x", "$1${0}<hr id=answer>");
    assert!(
        html.starts_with("<span class=typeBad>$1${0}&lt;hr id=answer&gt;</span>"),
        "{html}"
    );
}

#[test]
fn cloze_answer_uses_the_cards_own_cloze() {
    let r = card(
        NotetypeKind::Cloze,
        &[("Text", "{{c1::Paris}} and {{c1::Rome::city}}, {{c2::x}}")],
        "{{cloze:Text}}{{type:cloze:Text}}",
        "{{type:cloze:Text}}",
    );
    let out = render_typed_answer(&r.answer_html, "Paris, Rome");
    assert_eq!(
        out.html,
        block(0, "<span class=typeGood>Paris, Rome</span>")
    );
}

/// reviewer.py:710, :756-795: the question's first field decides, and every placeholder on the
/// answer shows that one result, in that field's font.
#[test]
fn first_type_field_on_the_question_decides() {
    let r = card(
        NotetypeKind::Normal,
        &[("Front", "F"), ("One", "uno"), ("Two", "dos")],
        "{{Front}}{{type:Two}}{{type:One}}",
        "{{type:One}}|{{type:nc:Two}}",
    );
    assert_eq!(r.question_html.matches("id=\"typeans\"").count(), 2);
    let good = block(2, "<span class=typeGood>dos</span>");
    let out = render_typed_answer(&r.answer_html, "dos");
    assert_eq!(out.html, format!("{good}|{good}"));
    assert_eq!(out.tokens, [Good("dos".into())]);
}

/// reviewer.py:754-755.
#[test]
fn placeholder_only_on_the_back_is_removed() {
    let r = basic("F", "B", "{{Front}}", "a{{type:Back}}b<hr id=answer>");
    assert_eq!(r.answer_html, "ab<hr id=answer>");
    let out = render_typed_answer(&r.answer_html, "B");
    assert_eq!(out.html, r.answer_html);
    assert!(out.tokens.is_empty());
}

/// reviewer.py:739-741: an empty field has no box and no comparison.
#[test]
fn empty_field_has_no_box_on_either_side() {
    let r = basic(
        "F",
        "",
        "{{Front}}{{type:Back}}",
        "{{FrontSide}}|{{type:Back}}",
    );
    assert_eq!(r.question_html, "F");
    assert_eq!(r.answer_html, "F|");
}

/// reviewer.py:733-738, :754: the question warns; the answer shows nothing. The first
/// placeholder's result also replaces the later, valid one.
#[test]
fn unknown_field_warns_on_the_question_only() {
    let r = basic(
        "F",
        "B",
        "{{Front}}[[type:N<i>]]{{type:Back}}",
        "{{Back}}{{type:Back}}",
    );
    let warning = "<div class=\"template-error\" data-code=\"typeAnswerUnknownField\">\
                   Type answer: unknown field N&lt;i&gt;</div>";
    assert_eq!(r.question_html, format!("F{warning}{warning}"));
    assert_eq!(r.answer_html, "B");
}

/// reviewer.py:760, :786-789: the separator moves to just before the comparison.
#[test]
fn hr_moves_before_the_comparison_with_front_side() {
    let r = basic(
        "F",
        "B",
        "{{Front}} {{type:Back}}",
        "{{FrontSide}}\n<hr id=answer>\nextra",
    );
    let out = render_typed_answer(&r.answer_html, "B");
    assert_eq!(
        out.html,
        format!(
            "F <hr id=answer>{}\n\nextra",
            block(1, "<span class=typeGood>B</span>")
        )
    );
}

/// reviewer.py:792-793: no placeholder, so the separator stays where it was.
#[test]
fn answer_without_a_type_field_is_unchanged() {
    let r = basic(
        "F",
        "B",
        "{{Front}}{{type:Back}}",
        "{{Front}}<hr id=answer>{{Back}}",
    );
    let out = render_typed_answer(&r.answer_html, "B");
    assert_eq!(out.html, "F<hr id=answer>B");
    assert!(out.tokens.is_empty());
}

/// LaTeX links were made after the expected text was written into the attribute, so a LaTeX
/// field broke it. Anki makes them first (`latex.py`, card_did_render) and compares with the
/// field as written.
#[test]
fn latex_and_quotes_in_the_expected_text_survive() {
    let back = "[$]\"x\" > 'y'[/$] [latex]a[/latex]";
    let r = basic("F", back, "{{Front}}{{type:Back}}", "{{type:Back}}");
    assert!(!r.answer_html.contains("<img"), "{}", r.answer_html);
    let typed = "[$]\"x\" > 'y'[/$] [latex]a[/latex]";
    let out = render_typed_answer(&r.answer_html, typed);
    assert_eq!(out.tokens, [Good(typed.into())]);
    // LaTeX outside the type field still becomes an image.
    let r = basic("F", back, "{{Front}}{{type:Back}}", "{{Back}}{{type:Back}}");
    assert_eq!(r.answer_html.matches("<img class=latex").count(), 2);
    assert_eq!(render_typed_answer(&r.answer_html, typed).tokens.len(), 1);
}

/// The field value reaches the comparison unchanged, whatever characters it has.
#[test]
fn expected_text_round_trips_through_the_answer_html() {
    for back in [
        "a &amp;lt; b",
        "&amp;quot;",
        "\"><script>x</script>",
        "[sound:a.mp3]tea[anki:play:a:0]",
        "a\u{a0}b",
        "$1",
    ] {
        let r = basic("F", back, "{{Front}}{{type:Back}}", "{{type:Back}}");
        let want = compare(back, "zz", TypeAnswerOptions::default());
        let got = render_typed_answer(&r.answer_html, "zz");
        assert_eq!(got.html, block(1, &want.html[17..want.html.len() - 7]));
        assert_eq!(got.tokens, want.tokens, "{back:?}");
    }
}

/// A font name can't leave the style attribute.
#[test]
fn field_font_is_escaped() {
    let html = "<code id=\"typeans\" data-expected=\"x\" data-font=\"&quot;&gt;&lt;b\" data-size=\"9\"></code>";
    assert_eq!(
        render_typed_answer(html, "x").html,
        "\n<div style=\"font-family: '\\22 \\3E \\3C b'; font-size: 9px\">\
         <code id=typeans><span class=typeGood>x</span></code></div>"
    );
}

/// Jade itself makes fields with size 0 and no font (Check Database's recovered note type, legacy
/// import): `0px` would hide the comparison, so it gets Anki's default size for a new field.
#[test]
fn missing_field_size_and_font_stay_visible() {
    let style = |font: &str, size: &str| {
        let html = format!(
            "<code id=\"typeans\" data-expected=\"x\" data-font=\"{font}\" data-size=\"{size}\"></code>"
        );
        let out = render_typed_answer(&html, "x").html;
        out.split('"').nth(1).unwrap().to_owned()
    };
    assert_eq!(style("Arial", "0"), "font-family: 'Arial'; font-size: 20px");
    assert_eq!(style("", "9"), "font-size: 9px");
    assert_eq!(style("", "0"), "font-size: 20px");
    // Every stored value stays as Anki writes it.
    assert_eq!(style("Arial", "1"), "font-family: 'Arial'; font-size: 1px");
}

/// `n` characters repeating `letters` CJK letters, which no normalisation touches.
fn cycle(letters: u32, n: u32) -> String {
    (0..n)
        .map(|i| char::from_u32(0x4e00 + i % letters).unwrap())
        .collect()
}

/// TYPED-CAP: diffing this input takes minutes or longer. A deck writes the expected side and can
/// forge the typed one.
#[test]
fn huge_texts_are_shown_without_a_diff_and_quickly() {
    let expected = cycle(100, 50_000);
    let typed: String = expected.chars().rev().collect();
    let (tx, rx) = std::sync::mpsc::channel();
    let (e, t) = (expected.clone(), typed.clone());
    std::thread::spawn(move || tx.send(compare(&e, &t, TypeAnswerOptions::default())));
    let got = rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .expect("the comparison must be fast whatever the input");
    assert_eq!(
        got.html,
        format!(
            "<code id=typeans><span class=typeBad>{typed}</span>{ARROW}\
             <span class=typeMissed>{expected}</span></code>"
        )
    );
    assert_eq!(got.tokens, [Bad(typed), Missed(expected)]);
}

/// The limit is 2,000 characters on either side; up to it the result is Anki's (checked with the
/// real 26.09.4 backend on these texts; with 90 letters every one is popular, so all are matched).
#[test]
fn texts_are_compared_letter_by_letter_up_to_the_limit() {
    let without_1000th =
        |s: &str| -> String { s.chars().take(1000).chain(s.chars().skip(1001)).collect() };
    let options = TypeAnswerOptions::default();
    let full = cycle(90, 2000);
    let cut = without_1000th(&full);
    let (head, tail) = (cycle(90, 1000), full.chars().skip(1001).collect::<String>());
    let missed = full.chars().nth(1000).unwrap().to_string();
    let got = compare(&full, &cut, options);
    assert_eq!(
        got.tokens,
        [
            Good(head.clone()),
            Missed(missed.clone()),
            Good(tail.clone())
        ]
    );
    assert!(got.html.contains("<span class=typeMissed>-</span>"));
    assert_eq!(
        compare(&cut, &full, options).tokens,
        [Good(head), Bad(missed), Good(tail)]
    );

    // One character more on either side: no diff.
    let long = cycle(90, 2001);
    for (expected, typed) in [(long.as_str(), "x"), ("x", long.as_str())] {
        assert_eq!(
            compare(expected, typed, options).tokens,
            [Bad(typed.into()), Missed(expected.into())]
        );
    }
    let short_cut = without_1000th(&long);
    assert_eq!(
        compare(&long, &short_cut, options).tokens,
        [Bad(short_cut), Missed(long.clone())]
    );
    // Equal texts are right at any length, also with `ci` and `nc`.
    assert_eq!(compare(&long, &long, options).tokens, [Good(long.clone())]);
    let upper = "É".repeat(3000);
    let any = TypeAnswerOptions {
        ignore_combining: true,
        case_insensitive: true,
    };
    assert_eq!(
        compare(&upper, &"e".repeat(3000), any).tokens,
        [Good(upper)]
    );
}

/// TYPED-CAP: a template can repeat its type field any number of times, and each one gets the
/// whole comparison. 2,000 fields with a forged 10,000-character text would make about 120 MB.
#[test]
fn many_type_fields_do_not_multiply_the_comparison() {
    let placeholder =
        "<code id=\"typeans\" data-expected=\"x\" data-font=\"\" data-size=\"20\"></code>";
    let typed = "'".repeat(10_000);
    let one = render_typed_answer(placeholder, &typed).html;
    assert!(one.len() > 60_000);

    // A few fields are all filled, whatever was typed.
    let few = format!("a{placeholder}b{placeholder}c{placeholder}d");
    assert_eq!(
        render_typed_answer(&few, &typed).html,
        format!("a{one}b{one}c{one}d")
    );

    let many = format!("<hr id=answer>{}end", placeholder.repeat(2000));
    let start = std::time::Instant::now();
    let out = render_typed_answer(&many, &typed);
    assert!(start.elapsed() < std::time::Duration::from_secs(5));
    assert!(
        out.html.len() < many.len() + 1_100_000,
        "{} bytes",
        out.html.len()
    );
    // The first ones are filled, in order; the rest stay the empty element.
    let block = format!("<hr id=answer>{one}");
    let filled = out.html.matches(&block).count();
    assert!(filled > 3, "{filled}");
    assert!(
        out.html
            == format!(
                "{}{}end",
                block.repeat(filled),
                placeholder.repeat(2000 - filled)
            )
    );
    assert_eq!(out.tokens, [Bad(typed), Missed("x".into())]);
}

/// The first comparison always shows, even for a field larger than the limit by itself.
#[test]
fn one_huge_expected_answer_still_shows() {
    let expected = "x".repeat(2_000_000);
    let placeholder = format!(
        "<code id=\"typeans\" data-expected=\"{expected}\" data-font=\"\" data-size=\"20\"></code>"
    );
    let html = render_typed_answer(&format!("{placeholder}{placeholder}"), "").html;
    assert!(
        html == format!(
            "\n<div style=\"font-size: 20px\"><code id=typeans>{expected}</code></div>{placeholder}"
        )
    );
}

/// The question's box has the type field's font and size and is centred (reviewer.py:743-750).
#[test]
fn question_box_has_the_fields_font_and_size() {
    let r = basic("F", "B", "{{Front}}{{type:Back}}", "{{type:Back}}");
    assert_eq!(
        r.question_html,
        "F<center><input type=\"text\" id=\"typeans\" autocomplete=\"off\" \
         autocapitalize=\"off\" spellcheck=\"false\" \
         style=\"font-family: 'Font1'; font-size: 21px;\"></center>"
    );
}

/// A font name comes from the user or a stranger's package: it stays one CSS string inside one
/// attribute, on the question and on the answer.
#[test]
fn hostile_font_names_stay_a_font_name() {
    let cases = [
        ("Noto Sans CJK JP", "Noto Sans CJK JP"),
        ("ＭＳ 明朝", "ＭＳ 明朝"),
        (
            "x'; background: url(http://a/b); '",
            r"x\27 \3B  background\3A  url\28 http\3A \2F \2F a\2F b\29 \3B  \27 ",
        ),
        (
            "\"><img src=x onerror=alert(1)>",
            r"\22 \3E \3C img src\3D x onerror\3D alert\28 1\29 \3E ",
        ),
        ("a\\", r"a\5C "),
        ("a\n}b{", r"a\A \7D b\7B "),
        ("&quot;/*", r"\26 quot\3B \2F \2A "),
        ("[anki:play:q:0]", r"\5B anki\3A play\3A q\3A 0\5D "),
    ];
    let mut col = Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap();
    for (name, css) in cases {
        let mut fields = ["Front", "Back"].map(|name| NoteField {
            name: name.into(),
            ..NoteField::default()
        });
        fields[1].config.font_name = name.into();
        fields[1].config.font_size = 9;
        let nt = Notetype {
            fields: fields.into(),
            templates: vec![CardTemplate {
                config: CardTemplateConfig {
                    q_format: "{{Front}}{{type:Back}}".into(),
                    a_format: "{{type:Back}}".into(),
                    ..CardTemplateConfig::default()
                },
                ..CardTemplate::default()
            }],
            ..Notetype::default()
        };
        let note = Note {
            fields: vec!["F".into(), "B".into()],
            ..Note::default()
        };
        let r = col.render_notetype_preview(&nt, &note, 0, FULL).unwrap();
        assert_eq!(
            r.question_html,
            format!(
                "F<center><input type=\"text\" id=\"typeans\" autocomplete=\"off\" \
                 autocapitalize=\"off\" spellcheck=\"false\" \
                 style=\"font-family: '{css}'; font-size: 9px;\"></center>"
            )
        );
        assert_eq!(
            render_typed_answer(&r.answer_html, "B").html,
            format!(
                "\n<div style=\"font-family: '{css}'; font-size: 9px\">\
                 <code id=typeans><span class=typeGood>B</span></code></div>"
            )
        );
    }
}

/// The text a box carries, times the number of type fields, is bounded before anything is built.
/// On the question that text is the font (at most 256 characters) or an unknown field's name.
#[test]
fn many_boxes_with_a_long_text_show_the_template_error() {
    let name = "n".repeat(1024 * 1024);
    let q = format!("{{{{Front}}}}[[type:{name}]]{}", "[[type:x]]".repeat(40));
    let r = basic("F", "B", &q, "{{Back}}");
    assert!(
        r.question_html.contains("data-code=\"outputTooLarge\""),
        "{} bytes",
        r.question_html.len()
    );
    assert!(r.question_html.contains("Front template"));
    assert_eq!(r.answer_html, "B");
}

/// A font name over 256 characters counts as none, in the box and in the comparison.
#[test]
fn an_overlong_font_name_counts_as_none() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap();
    let mut render = |font: &str| {
        let mut back = NoteField {
            name: "Back".into(),
            ..NoteField::default()
        };
        back.config.font_name = font.into();
        back.config.font_size = 9;
        let nt = Notetype {
            fields: vec![back],
            templates: vec![CardTemplate {
                config: CardTemplateConfig {
                    q_format: "{{type:Back}}".repeat(40),
                    a_format: "{{type:Back}}".into(),
                    ..CardTemplateConfig::default()
                },
                ..CardTemplate::default()
            }],
            ..Notetype::default()
        };
        let note = Note {
            fields: vec!["B".into()],
            ..Note::default()
        };
        let r = col.render_notetype_preview(&nt, &note, 0, FULL).unwrap();
        assert_eq!(nt.fields[0].config.font_name, font);
        let answer = render_typed_answer(&r.answer_html, "B").html;
        (r.question_html, answer)
    };
    // Counted in characters, not bytes.
    let longest = "明".repeat(256);
    let (question, answer) = render(&longest);
    let style = format!("style=\"font-family: '{longest}'; font-size: 9px");
    assert_eq!(question.matches(&style).count(), 40);
    assert!(answer.contains(&style));

    for font in ["明".repeat(257), "x".repeat(1024 * 1024)] {
        let (question, answer) = render(&font);
        assert_eq!(
            question.matches("style=\"font-size: 9px;\"").count(),
            40,
            "{}",
            question.chars().take(300).collect::<String>()
        );
        assert!(question.len() < 10_000);
        assert!(answer.starts_with("\n<div style=\"font-size: 9px\">"));
    }
}

/// From 200 expected characters on, Anki's matcher (the `difflib` crate 0.4.0) looks up popular
/// characters only, the opposite of Python's difflib. `typed_answer_anki.tsv` was written by
/// `Collection.compare_answer` of the real Anki 26.09.4: mode, expected, typed, HTML.
#[test]
fn long_answers_match_real_anki() {
    let mut long = 0;
    for line in include_str!("typed_answer_anki.tsv").lines() {
        let [mode, expected, typed, html] = line.split('\t').collect::<Vec<_>>()[..] else {
            panic!("bad line: {line}");
        };
        long += usize::from(expected.chars().count() >= 200);
        let options = TypeAnswerOptions {
            ignore_combining: mode == "nc",
            case_insensitive: false,
        };
        assert_eq!(
            compare(expected, typed, options).html,
            html,
            "{expected:?} vs {typed:?}"
        );
    }
    assert!(long >= 15, "{long}");
}

/// Popular characters are looked up, so repetitive text costs the most: it must stay quick up to
/// the limit, and beyond it (10,000 typed characters against a very long field).
#[test]
fn repetitive_texts_stay_quick() {
    let start = std::time::Instant::now();
    for letters in [1, 2, 3, 4, 7, 20, 90] {
        let expected = cycle(letters, 2000);
        let typed: String = cycle(letters + 1, 2000).chars().rev().collect();
        let got = compare(&expected, &typed, TypeAnswerOptions::default());
        if letters < 7 {
            // Past the work limit: both texts whole.
            assert_eq!(got.tokens, [Bad(typed), Missed(expected)]);
        }
    }
    compare(
        &cycle(3, 1_000_000),
        &cycle(4, 10_000),
        TypeAnswerOptions::default(),
    );
    let took = start.elapsed();
    assert!(took < std::time::Duration::from_secs(20), "{took:?}");
}

/// Anki's own unit tests (`rslib/src/typeanswer.rs:264-440`), as (expected, typed, nc, HTML).
#[test]
fn ankis_own_cases() {
    let cases: &[(&str, &str, bool, &str)] = &[
        (
            "[sound:foo.mp3]<b>1</b> &nbsp;2",
            "1  2",
            false,
            "<span class=typeGood>1  2</span>",
        ),
        (
            "1",
            "23",
            false,
            "<span class=typeBad>23</span>↓<span class=typeMissed>1</span>",
        ),
        (
            "12",
            "1",
            false,
            "<span class=typeGood>1</span><span class=typeMissed>-</span>↓<span class=typeGood>1</span><span class=typeMissed>2</span>",
        ),
        (
            "нос",
            "нс",
            false,
            "<span class=typeGood>н</span><span class=typeMissed>-</span><span class=typeGood>с</span>↓<span class=typeGood>н</span><span class=typeMissed>о</span><span class=typeGood>с</span>",
        ),
        (
            "쓰다듬다",
            "스다뜸다",
            false,
            "<span class=typeBad>스</span><span class=typeGood>다</span><span class=typeBad>뜸</span><span class=typeGood>다</span>↓<span class=typeMissed>쓰</span><span class=typeGood>다</span><span class=typeMissed>듬</span><span class=typeGood>다</span>",
        ),
        (
            "<div>123</div>",
            "123",
            false,
            "<span class=typeGood>123</span>",
        ),
        ("<div>123</div>", "", false, "123"),
        (
            "source &lt;dir&gt;/bin/activate",
            "source <dir>/bin/activate",
            false,
            "<span class=typeGood>source &lt;dir&gt;/bin/activate</span>",
        ),
        (
            "123",
            "1123",
            false,
            "<span class=typeBad>1</span><span class=typeGood>123</span>↓<span class=typeGood>123</span>",
        ),
        ("שִׁנּוּן", "שנון", true, "<span class=typeGood>שִׁנּוּן</span>"),
        (
            "חוֹף",
            "חופ",
            true,
            "<span class=typeGood>חו</span><span class=typeBad>פ</span>↓<span class=typeGood>חוֹ</span><span class=typeMissed>ף</span>",
        ),
        ("ば", "は", true, "<span class=typeGood>ば</span>"),
    ];
    for &(expected, typed, nc, want) in cases {
        let options = TypeAnswerOptions {
            ignore_combining: nc,
            case_insensitive: false,
        };
        let want = format!("<code id=typeans>{}</code>", want.replace('↓', ARROW));
        assert_eq!(
            compare(expected, typed, options).html,
            want,
            "{expected:?} vs {typed:?}"
        );
    }
    // Anki: "this was causing a panic with dissimilar 1.0.4".
    compare(
        "Сущность должна быть ответственна только за одно дело",
        "Single responsibility Сущность выполняет только одну задачу.Повод для изменения сущности только один.",
        TypeAnswerOptions::default(),
    );
}
