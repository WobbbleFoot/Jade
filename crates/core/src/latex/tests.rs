//! LaTeX tests (P12.04). No test spawns a process: generation uses [`FakeRenderer`].

use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::Arc;

use super::*;
use crate::collection::CollectionBuilder;
use crate::ids::{DeckId, NotetypeId};
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig};
use crate::template::RenderOptions;
use crate::time::FixedClock;

const A_NL_B: &str = "fcd127ffa1016069006ad91f3f361248f9bdf272";
const X_SQUARED: &str = "76b2878564ab19b80abb21ba964abe90fe120846";
const DISPLAY_X: &str = "291ba45a7c0f5521a78ef3a6e04f25000a3a3f5c";

#[test]
fn extraction_matches_anki_naming_and_links() {
    let (text, ex) = extract_latex("q [latex]a<br>b[/latex] [$]x^2[/$] [$$]x[/$$]", false);
    let names: Vec<_> = ex.iter().map(|e| e.fname.as_str()).collect();
    assert_eq!(
        names,
        [
            format!("latex-{A_NL_B}.png"),
            format!("latex-{X_SQUARED}.png"),
            format!("latex-{DISPLAY_X}.png"),
        ]
    );
    assert_eq!(ex[0].latex, "a\nb");
    assert_eq!(ex[1].latex, "$x^2$");
    assert_eq!(ex[2].latex, r"\begin{displaymath}x\end{displaymath}");
    assert_eq!(
        text,
        format!(
            "q <img class=latex alt=\"a&#x0A;b\" src=\"latex-{A_NL_B}.png\"> \
             <img class=latex alt=\"&#x24;x&#x5E;2&#x24;\" src=\"latex-{X_SQUARED}.png\"> \
             <img class=latex alt=\"&#x5C;begin&#x7B;displaymath&#x7D;x&#x5C;end&#x7B;displaymath&#x7D;\" src=\"latex-{DISPLAY_X}.png\">"
        )
    );
}

#[test]
fn extraction_is_case_insensitive_multiline_and_svg_aware() {
    let (_, ex) = extract_latex("[LATEX]a\nb[/LaTeX]", true);
    assert_eq!(ex[0].fname, format!("latex-{A_NL_B}.svg"));
    assert!(!contains_latex("no tags [latex]unclosed"));
    let (text, ex) = extract_latex("plain", false);
    assert!(matches!(text, Cow::Borrowed("plain")));
    assert!(ex.is_empty());
}

#[test]
fn html_is_stripped_and_entities_decoded() {
    let (_, ex) = extract_latex("[$]<b>a</b> &lt; b<div>c</div>[/$]", false);
    assert_eq!(ex[0].latex, "$a < b\nc$");
}

#[test]
fn clozes_are_expanded_including_hints() {
    let ex = extract_latex_expanding_clozes("{{c1::[$]a[/$]::[$]h[/$]}}", false);
    let latex: Vec<_> = ex.iter().map(|e| e.latex.as_str()).collect();
    // The question side (its hint) comes before the answer side, as in Anki.
    assert_eq!(latex, ["$h$", "$a$"]);
}

#[test]
fn forbidden_commands_are_refused_by_name() {
    assert_eq!(forbidden_command(r"\input{x}"), Some(r"\input"));
    assert_eq!(forbidden_command(r"\write18{rm}"), Some(r"\write18"));
    assert_eq!(forbidden_command(r"\def\x{1}"), Some(r"\def"));
    assert_eq!(forbidden_command(r"\includegraphics{a.png}"), None);
    assert_eq!(forbidden_command(r"\inputenc "), None);
    assert_eq!(forbidden_command(r"\defined"), None);
    // A command matches only when a non-letter follows. In the document a newline and the footer
    // follow the expression, so a trailing command is caught too (LATEX-GEN-a R1-a round 3).
    assert_eq!(forbidden_command(r"x \input"), Some(r"\input"));
}

#[test]
fn tex_document_wraps_with_header_and_footer() {
    assert_eq!(tex_document("PRE", "$x$", "POST"), "PRE\n$x$\nPOST");
}

// ---- generation with a fake renderer ----

#[derive(Default)]
struct FakeRenderer {
    available: bool,
    calls: RefCell<Vec<(String, bool)>>,
}

impl LatexRenderer for FakeRenderer {
    fn available(&self, _svg: bool) -> bool {
        self.available
    }
    fn render(&self, tex: &str, svg: bool) -> Result<Vec<u8>> {
        self.calls.borrow_mut().push((tex.to_owned(), svg));
        if tex.contains("FAIL") {
            return Err(AppError::io("latex failed"));
        }
        Ok(b"IMG".to_vec())
    }
}

struct Dir(PathBuf);
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn file_col(tag: &str) -> (Collection, Dir) {
    let dir = std::env::temp_dir().join(format!("jade-latex-test-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let col = CollectionBuilder::new(dir.join("collection.anki2"))
        .clock(Arc::new(FixedClock::at_secs(1_710_000_000)))
        .build()
        .unwrap();
    (col, Dir(dir))
}

fn notetype(col: &mut Collection) -> NotetypeId {
    let nt = Notetype {
        name: "LatexTest".into(),
        config: NotetypeConfig {
            latex_pre: "PRE".into(),
            latex_post: "POST".into(),
            ..NotetypeConfig::default()
        },
        fields: ["Front", "Back"]
            .iter()
            .map(|n| NoteField {
                name: (*n).into(),
                ..NoteField::default()
            })
            .collect(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            config: CardTemplateConfig {
                q_format: "{{Front}}".into(),
                a_format: "{{Back}}".into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.add_notetype(nt).unwrap().output
}

fn add(col: &mut Collection, nt: NotetypeId, front: &str, back: &str) -> NoteId {
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec![front.into(), back.into()];
    col.add_note(&mut note, DeckId(1)).unwrap();
    note.id
}

#[test]
fn generation_writes_missing_images_once() {
    let (mut col, _dir) = file_col("gen");
    let nt = notetype(&mut col);
    let a = add(&mut col, nt, "[$]x^2[/$]", "[$]FAIL[/$]");
    add(&mut col, nt, "[latex]\\input{x} [/latex]", "plain");
    let r = FakeRenderer {
        available: true,
        ..FakeRenderer::default()
    };
    let out = col
        .generate_latex_images_with(&[], &JobContext::none(), &r)
        .unwrap();
    assert_eq!(out.generated, 1);
    assert!(out.toolchain_available);
    assert_eq!(out.errors.len(), 2);
    assert_eq!(out.errors[0], (a, "latex failed".to_owned()));
    assert!(out.errors[1].1.contains("'\\input' is not allowed"));
    assert_eq!(r.calls.borrow()[0], ("PRE\n$x^2$\nPOST".to_owned(), false));
    let path = col
        .media_file_path(&format!("latex-{X_SQUARED}.png"))
        .unwrap();
    assert_eq!(std::fs::read(path).unwrap(), b"IMG");

    // Second run: the existing image is skipped.
    let r2 = FakeRenderer {
        available: true,
        ..FakeRenderer::default()
    };
    let out = col
        .generate_latex_images_with(&[a], &JobContext::none(), &r2)
        .unwrap();
    assert_eq!(out.generated, 0);
    assert_eq!(r2.calls.borrow().len(), 1); // only the failing one is retried
}

#[test]
fn missing_toolchain_is_reported_without_rendering() {
    let (mut col, _dir) = file_col("notool");
    let nt = notetype(&mut col);
    add(&mut col, nt, "[$]y[/$]", "");
    let r = FakeRenderer::default();
    let out = col
        .generate_latex_images_with(&[], &JobContext::none(), &r)
        .unwrap();
    assert!(!out.toolchain_available);
    assert_eq!(out.generated, 0);
    assert!(r.calls.borrow().is_empty());
}

#[test]
fn public_generation_is_disabled_by_default() {
    let (mut col, _dir) = file_col("off");
    let nt = notetype(&mut col);
    add(&mut col, nt, "[$]z[/$]", "");
    let out = col.generate_latex_images(&[], &JobContext::none()).unwrap();
    assert_eq!(out.generated, 0);
    assert!(out.errors.is_empty());
}

#[test]
fn rendering_links_images_and_flags_missing_files() {
    let (mut col, _dir) = file_col("render");
    let nt = notetype(&mut col);
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec!["[$]x^2[/$]".into(), String::new()];
    let card = col
        .render_note_preview(&note, 0, RenderOptions::default())
        .unwrap();
    assert!(
        card.question_html
            .contains(&format!("src=\"latex-{X_SQUARED}.png\""))
    );
    assert!(card.latex_missing);
    col.add_media_file(&format!("latex-{X_SQUARED}.png"), b"IMG")
        .unwrap();
    let card = col
        .render_note_preview(&note, 0, RenderOptions::default())
        .unwrap();
    assert!(!card.latex_missing);
}

/// The scanner finds exactly what Anki's pattern finds (`rslib/src/latex.rs:14-25`).
#[test]
fn expressions_are_found_as_ankis_pattern_does() {
    let anki = regex(r"(?si)\[latex\](.+?)\[/latex\]|\[\$\](.+?)\[/\$\]|\[\$\$\](.+?)\[/\$\$\]");
    let pieces = [
        "[latex]", "[/LaTeX]", "[$]", "[/$]", "[$$]", "[/$$]", "[", "é",
    ];
    for text in crate::text::tests::texts_of(&pieces, 5) {
        let mut found = Vec::new();
        let expected = anki.replace_all(&text, |caps: &regex::Captures<'_>| {
            let latex = match (caps.get(1), caps.get(2), caps.get(3)) {
                (Some(m), _, _) => m.as_str().to_owned(),
                (_, Some(m), _) => format!("${}$", m.as_str()),
                (_, _, m) => format!(
                    r"\begin{{displaymath}}{}\end{{displaymath}}",
                    m.unwrap().as_str()
                ),
            };
            let link = image_link(&latex, &fname_for_latex(&latex, false));
            found.push(latex);
            link
        });
        let (html, extracted) = extract_latex(&text, false);
        assert_eq!(html, expected, "{text}");
        assert_eq!(contains_latex(&text), !found.is_empty(), "{text}");
        assert!(extracted.iter().map(|e| &e.latex).eq(&found), "{text}");
    }
}

#[test]
fn an_expression_repeated_by_its_clozes_is_listed_once() {
    let ex = extract_latex_expanding_clozes("[$]x[/$] {{c1::[$]a[/$]}} {{c2::[$]x[/$]}}", false);
    let latex: Vec<_> = ex.iter().map(|e| e.latex.as_str()).collect();
    assert_eq!(latex, ["$x$", "$a$"]);
}

/// The expressions of both sides of every cloze number, read one after another; of the text
/// itself if it has none.
fn side_by_side(text: &str) -> Vec<String> {
    if !contains_latex(text) {
        return Vec::new();
    }
    let mut sides: Vec<String> = crate::cloze::cloze_ordinals(text)
        .into_iter()
        .flat_map(|ord| [true, false].map(|q| crate::cloze::reveal_cloze_text(text, ord, q)))
        .collect();
    if sides.is_empty() {
        sides.push(text.to_owned());
    }
    let mut found: Vec<String> = Vec::new();
    for side in &sides {
        for (_, (kind, inside)) in latex_spans(side) {
            let latex = latex_source(kind, inside);
            if !found.contains(&latex) {
                found.push(latex);
            }
        }
    }
    found
}

/// Random texts of `pieces`, always the same ones.
fn random_texts(pieces: &[&str], count: usize, longest: usize) -> Vec<String> {
    let mut state = 0x9e37_79b9_7f4a_7c15_u64;
    let mut next = |n: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        usize::try_from(state >> 33).unwrap() % n
    };
    (0..count)
        .map(|_| {
            (0..next(longest))
                .map(|_| pieces[next(pieces.len())])
                .collect()
        })
        .collect()
}

fn expanded(text: &str) -> Vec<String> {
    let found = extract_latex_expanding_clozes(text, false);
    found.into_iter().map(|e| e.latex).collect()
}

/// Only the numbers that can change an expression are looked at: with any text, that finds
/// what looking at all of them finds.
#[test]
fn cloze_fields_give_the_expressions_of_every_side() {
    let pieces = [
        "[$]",
        "[/$]",
        "[$]x[/$]",
        "[latex]",
        "[/latex]",
        "{{c1::",
        "{{c2::",
        "{{c3::",
        "{{c1,3::",
        "{{c0::",
        "}}",
        "}}",
        "}}",
        "}}",
        "::",
        "$",
        "/$",
        "[",
        "]",
        "a",
        "é",
        " ",
        "<b>",
        "</b>",
        "<",
        ">",
        "<!--",
        "-->",
        "<br>",
        "<style",
        "\"",
        "{{c2::image-occlusion:rect:left=",
        "{{c4::image-occlusion:text:text=b:fill=",
    ];
    let mut with_latex = 0;
    for text in random_texts(&pieces, 60_000, 24) {
        let wanted = side_by_side(&text);
        with_latex += usize::from(!wanted.is_empty());
        assert_eq!(expanded(&text), wanted, "{text}");
    }
    assert!(with_latex > 5_000, "{with_latex}");
}

/// Anki reads all sides joined into one text. With closed tags that is the same.
#[test]
fn cloze_fields_give_the_expressions_of_the_joined_sides() {
    let pieces = [
        "[$]a{{c1::b}}c[/$]",
        "{{c2::[$]d[/$]::h}}",
        "{{c3::e::[latex]f[/latex]}}",
        "[$$]{{c1::g{{c2::h::i}}}}[/$$]",
        "{{c4::j}}",
        "{{c2,4::k}}",
        "[latex]l {{c5::m}} {{c3::n::o}}[/latex]",
        "{{c5::p [$]q {{c1::r}}[/$]}}",
        "[$]s[/$]",
        "<b>t</b><br>",
    ];
    for text in random_texts(&pieces, 5_000, 10) {
        let joined = crate::cloze::expand_clozes_to_reveal_latex(&text);
        let mut wanted: Vec<String> = Vec::new();
        for item in extract_latex(&joined, false).1 {
            if !wanted.contains(&item.latex) {
                wanted.push(item.latex);
            }
        }
        if text.contains("{{c") {
            assert_eq!(expanded(&text), wanted, "{text}");
        }
    }
}
