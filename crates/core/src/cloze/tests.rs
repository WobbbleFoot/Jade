//! Cloze engine tests (ANALYSIS §13). Most cases are ported from Anki's rslib/src/cloze.rs
//! and imageocclusion.rs tests; the golden markup strings are byte-exact expectations.

use std::collections::BTreeSet;

use super::image::{ImageClozeShape, image_cloze_data, parse_image_occlusions};
use super::*;
use crate::text::strip_html_exact;

fn set(ords: &[u16]) -> BTreeSet<u16> {
    ords.iter().copied().collect()
}

fn q(text: &str, ord: u16) -> String {
    render_cloze_question(text, ord).unwrap_or_else(|e| panic!("{text}: {e}"))
}

fn a(text: &str, ord: u16) -> String {
    render_cloze_answer(text, ord).unwrap_or_else(|e| panic!("{text}: {e}"))
}

/// Plain text of a render (Anki's tests compare `strip_html` output).
fn plain(html: &str) -> String {
    strip_html_exact(html).into_owned()
}

#[test]
fn ordinals() {
    for (text, expected) in [
        ("test", &[][..]),
        ("{{c2::te}}{{c1::s}}t{{", &[1, 2]),
        ("{{c0::te}}s{{c2::t}}s", &[2]),
        ("{{c2::te{{c1::s}}}}t{{", &[1, 2]),
        ("{{c1,2,3::multi}}", &[1, 2, 3]),
        ("{{c1,1,2::test}}", &[1, 2]),
        ("{{c0,1,2::test}}", &[1, 2]),
        ("{{c1,,3::test}}", &[1, 3]),
        ("{{c1,2::outer {{c3::inner}}}}", &[1, 2, 3]),
        ("{{c1::outer {{c1::inner}}}}", &[1]),
        ("öaöaöööaö", &[]),
        // Not clozes: no ordinal, no `::`, u16 overflow, unclosed.
        ("{{c::x}} {{c1:x}} {{c99999::x}} {{c1::open", &[]),
        // Unclosed outer, closed inner.
        ("{{c1::a {{c2::b}}", &[]),
        ("{{c12::x}}", &[12]),
    ] {
        assert_eq!(cloze_ordinals(text), set(expected), "{text}");
    }
}

#[test]
fn golden_markup_simple() {
    let text = "Canberra is the capital of {{c1::Australia}}{{c2::.}}";
    assert_eq!(
        q(text, 1),
        r#"Canberra is the capital of <span class="cloze" data-cloze="Australia" data-ordinal="1">[...]</span><span class="cloze-inactive" data-ordinal="2">.</span>"#
    );
    assert_eq!(
        a(text, 1),
        r#"Canberra is the capital of <span class="cloze" data-ordinal="1">Australia</span><span class="cloze-inactive" data-ordinal="2">.</span>"#
    );
    assert_eq!(
        q(text, 2),
        r#"Canberra is the capital of <span class="cloze-inactive" data-ordinal="1">Australia</span><span class="cloze" data-cloze="&#x2E;" data-ordinal="2">[...]</span>"#
    );
}

#[test]
fn hints() {
    let text = "{{c1::Canberra::city}} and {{c2::Sydney::a \"big\" <b>one</b>}}";
    // The hint goes in raw (Anki doesn't escape it); the answer is escaped in data-cloze.
    assert_eq!(
        q(text, 1),
        r#"<span class="cloze" data-cloze="Canberra" data-ordinal="1">[city]</span> and <span class="cloze-inactive" data-ordinal="2">Sydney</span>"#
    );
    assert_eq!(
        q(text, 2),
        r#"<span class="cloze-inactive" data-ordinal="1">Canberra</span> and <span class="cloze" data-cloze="Sydney" data-ordinal="2">[a "big" <b>one</b>]</span>"#
    );
    // Answer side: hints disappear.
    assert_eq!(
        a(text, 2),
        r#"<span class="cloze-inactive" data-ordinal="1">Canberra</span> and <span class="cloze" data-ordinal="2">Sydney</span>"#
    );
    // Only the first `::` splits; the rest belongs to the hint.
    assert_eq!(plain(&q("{{c1::a::b::c}}", 1)), "[b::c]");
    // An empty hint is still a hint.
    assert_eq!(plain(&q("{{c1::a::}}", 1)), "[]");
}

#[test]
fn html_inside_clozes_is_escaped_in_data_cloze() {
    let text = r#"{{c1::<b>bold</b> & "q" 'a' é 日}}"#;
    assert_eq!(
        q(text, 1),
        r#"<span class="cloze" data-cloze="&lt;b&gt;bold&lt;&#x2F;b&gt;&#x20;&amp;&#x20;&quot;q&quot;&#x20;&#x27;a&#x27;&#x20;&#xE9;&#x20;日" data-ordinal="1">[...]</span>"#
    );
    assert_eq!(
        a(text, 1),
        r#"<span class="cloze" data-ordinal="1"><b>bold</b> & "q" 'a' é 日</span>"#
    );
}

#[test]
fn missing_ordinal_renders_empty() {
    assert_eq!(q("{{c1::a}} b", 2), "");
    assert_eq!(a("{{c1::a}} b", 2), "");
    assert_eq!(q("no clozes", 1), "");
    assert_eq!(q("", 1), "");
    // c0 never makes a card active for a real (1-based) card.
    assert_eq!(q("{{c0::a}}", 1), "");
}

#[test]
fn empty_cloze() {
    assert_eq!(
        q("x {{c1::}} y", 1),
        r#"x <span class="cloze" data-cloze="" data-ordinal="1">[...]</span> y"#
    );
    assert_eq!(
        a("x {{c1::}} y", 1),
        r#"x <span class="cloze" data-ordinal="1"></span> y"#
    );
    assert_eq!(cloze_ordinals("{{c1::}}"), set(&[1]));
}

#[test]
fn stray_and_unclosed_markers() {
    // A `}}` outside any cloze is text; an unclosed cloze is dropped (Anki).
    assert_eq!(
        a("a}} {{c1::b}} c}}", 1),
        r#"a}} <span class="cloze" data-ordinal="1">b</span> c}}"#
    );
    assert_eq!(
        a("{{c1::b}} {{c2::open", 1),
        r#"<span class="cloze" data-ordinal="1">b</span> "#
    );
    // `{{` that isn't a cloze opener is text.
    assert_eq!(
        a("{{x}} {{c1::b}}", 1),
        r#"{{x}} <span class="cloze" data-ordinal="1">b</span>"#
    );
}

#[test]
fn nested_cloze_plain_text() {
    for (text, ord, question, expected) in [
        ("foo {{c1::bar {{c2::baz}}}}", 1, true, "foo [...]"),
        ("foo {{c1::bar {{c2::baz}}}}", 1, false, "foo bar baz"),
        ("foo {{c1::bar {{c2::baz}}::qux}}", 2, true, "foo bar [...]"),
        ("foo {{c1::bar {{c2::baz}}::qux}}", 2, false, "foo bar baz"),
        ("foo {{c1::bar {{c2::baz}}::qux}}", 1, true, "foo [qux]"),
        ("foo {{c1::bar {{c2::baz}}::qux}}", 1, false, "foo bar baz"),
        ("{{c1,2::outer {{c3::inner}}}}", 1, true, "[...]"),
        ("{{c1,2::outer {{c3::inner}}}}", 2, true, "[...]"),
        ("{{c1,2::outer {{c3::inner}}}}", 3, true, "outer [...]"),
        ("{{c1::outer {{c1::inner}}}}", 1, true, "[...]"),
    ] {
        let html = reveal_cloze_text(text, ord, question);
        assert_eq!(plain(&html), expected, "{text} c{ord} q={question}");
    }
}

#[test]
fn nested_cloze_html() {
    assert_eq!(
        q("foo {{c1::bar {{c2::baz}}}}", 1),
        format!(
            r#"foo <span class="cloze" data-cloze="{}" data-ordinal="1">[...]</span>"#,
            encode_attribute(r#"bar <span class="cloze-inactive" data-ordinal="2">baz</span>"#)
        )
    );
    assert_eq!(
        a("foo {{c1::bar {{c2::baz}}}}", 1),
        r#"foo <span class="cloze" data-ordinal="1">bar <span class="cloze-inactive" data-ordinal="2">baz</span></span>"#
    );
    assert_eq!(
        q("foo {{c1::bar {{c2::baz}}::qux}}", 2),
        r#"foo <span class="cloze-inactive" data-ordinal="1">bar <span class="cloze" data-cloze="baz" data-ordinal="2">[...]</span></span>"#
    );
    assert_eq!(
        a("foo {{c1::bar {{c2::baz}}::qux}}", 2),
        r#"foo <span class="cloze-inactive" data-ordinal="1">bar <span class="cloze" data-ordinal="2">baz</span></span>"#
    );
    assert_eq!(
        q("foo {{c1::bar {{c2::baz}}::qux}}", 1),
        format!(
            r#"foo <span class="cloze" data-cloze="{}" data-ordinal="1">[qux]</span>"#,
            encode_attribute(r#"bar <span class="cloze-inactive" data-ordinal="2">baz</span>"#)
        )
    );
    // The literal escaped form, so a change in encode_attribute shows up here too.
    assert_eq!(
        q("{{c1::a {{c2::b}}}}", 1),
        r#"<span class="cloze" data-cloze="a&#x20;&lt;span&#x20;class&#x3D;&quot;cloze&#x2D;inactive&quot;&#x20;data&#x2D;ordinal&#x3D;&quot;2&quot;&gt;b&lt;&#x2F;span&gt;" data-ordinal="1">[...]</span>"#
    );
}

#[test]
fn nesting_deeper_than_ten_is_ignored() {
    // 11 openers: the 11th is ignored, so its `}}` closes the 10th.
    let mut text = String::new();
    for n in 1..=11 {
        text.push_str(&format!("{{{{c{n}::"));
    }
    text.push('x');
    text.push_str(&"}}".repeat(11));
    assert_eq!(cloze_ordinals(&text), (1..=10).collect());
}

#[test]
fn overlapping_ordinals() {
    let text = "{{c1,2::shared}} word and {{c1::first}} vs {{c2::second}}";
    assert_eq!(plain(&q(text, 1)), "[...] word and [...] vs second");
    assert_eq!(plain(&q(text, 2)), "[...] word and first vs [...]");
    assert_eq!(plain(&a(text, 1)), "shared word and first vs second");
    assert_eq!(plain(&a(text, 2)), "shared word and first vs second");
    assert_eq!(cloze_ordinals(text), set(&[1, 2]));

    // data-ordinal lists every ordinal, sorted and deduplicated.
    for ord in 1..=3 {
        assert!(q("{{c3,1,2,1::multi}}", ord).contains(r#"data-ordinal="1,2,3""#));
    }
    assert_eq!(a("{{c2,1::x}}", 3), "", "inactive everywhere renders empty");
    assert_eq!(
        q("{{c2,1::x}} {{c3::y}}", 3),
        r#"<span class="cloze-inactive" data-ordinal="1,2">x</span> <span class="cloze" data-cloze="y" data-ordinal="3">[...]</span>"#
    );

    let text = "{{c1,2::answer::hint}}";
    for ord in [1, 2] {
        assert_eq!(plain(&q(text, ord)), "[hint]");
        assert_eq!(plain(&a(text, ord)), "answer");
    }
}

#[test]
fn cloze_only_filter() {
    assert_eq!(reveal_cloze_text_only("foo", 1, true), "");
    assert_eq!(reveal_cloze_text_only("foo {{c1::bar}}", 1, true), "...");
    assert_eq!(
        reveal_cloze_text_only("foo {{c1::bar::baz}}", 1, true),
        "baz"
    );
    assert_eq!(reveal_cloze_text_only("foo {{c1::bar}}", 1, false), "bar");
    assert_eq!(reveal_cloze_text_only("foo {{c1::bar}}", 2, false), "");
    assert_eq!(
        reveal_cloze_text_only("{{c1::foo}} {{c1::bar}}", 1, false),
        "foo, bar"
    );
    let text = "{{c1,2::shared}} and {{c1::first}} vs {{c2::second}}";
    assert_eq!(reveal_cloze_text_only(text, 1, true), "..., ...");
    assert_eq!(reveal_cloze_text_only(text, 2, true), "..., ...");
    assert_eq!(reveal_cloze_text_only(text, 1, false), "shared, first");
    assert_eq!(reveal_cloze_text_only(text, 2, false), "shared, second");
    // Nested: outer then inner; answers keep inner text with markers removed.
    assert_eq!(
        reveal_cloze_text_only("{{c1::a {{c1::b}}}}", 1, false),
        "a b, b"
    );
    // The public entry point is the answer side.
    assert_eq!(cloze_only(text, 1).ok().as_deref(), Some("shared, first"));
}

#[test]
fn clozes_for_typing() {
    assert_eq!(extract_cloze_for_typing("{{c2::foo}}", 1), "");
    assert_eq!(
        extract_cloze_for_typing("{{c1::foo}} {{c1::bar}} {{c1::foo}}", 1),
        "foo, bar, foo"
    );
    assert_eq!(
        extract_cloze_for_typing("{{c1::foo}} {{c1::foo}} {{c1::foo}}", 1),
        "foo"
    );
}

#[test]
fn mathjax_html_is_stripped_inside_expressions() {
    assert_eq!(
        strip_html_inside_mathjax(r"\(<foo>&lt;&gt;</foo>\)"),
        r"\(&lt;&gt;\)"
    );
    // Through the filter: tags inside MathJax go, entities and outside tags stay.
    assert_eq!(
        a(r"<b>x</b> {{c1::\(<i>a</i>&lt;b\)}}", 1),
        r#"<b>x</b> <span class="cloze" data-ordinal="1">\(a&lt;b\)</span>"#
    );
}

#[test]
fn mathjax_inside_clozes() {
    let text = r"{{c1:: \( \frac{1}{\sqrt{\pi}} \) }}";
    assert_eq!(plain(&q(text, 1)), "[...]");
    assert_eq!(plain(&a(text, 1)), r" \( \frac{1}{\sqrt{\pi}} \) ");
    assert_eq!(
        a(text, 1),
        r#"<span class="cloze" data-ordinal="1"> \( \frac{1}{\sqrt{\pi}} \) </span>"#
    );

    let text = r"{{c1:: \[ \frac{1}{\sqrt{\pi}} \] }}";
    assert_eq!(plain(&q(text, 1)), "[...]");
    assert_eq!(plain(&a(text, 1)), r" \[ \frac{1}{\sqrt{\pi}} \] ");

    let text = r"{{c1:: \(\pi\) and \(\sqrt{2}\) }}";
    assert_eq!(plain(&q(text, 1)), "[...]");
    assert_eq!(plain(&a(text, 1)), r" \(\pi\) and \(\sqrt{2}\) ");
}

#[test]
fn unterminated_and_mismatched_mathjax() {
    for (text, answer) in [
        (r"{{c1::foo \( bar}} baz", r"foo \( bar baz"),
        (r"{{c1::foo \[ bar}} baz", r"foo \[ bar baz"),
    ] {
        assert_eq!(plain(&q(text, 1)), "[...] baz");
        assert_eq!(plain(&a(text, 1)), answer);
        assert_eq!(cloze_ordinals(text), set(&[1]));
    }
    assert_eq!(plain(&a(r"{{c1::\( a \]}} b", 1)), r"\( a \] b");
}

/// A closer that exists only before an opener, or of the other kind, does not count; one of its
/// own kind further on does. Written against the code that looked for a closer at each opener.
#[test]
fn a_mathjax_opener_looks_for_its_own_closer_further_on() {
    // `}}` inside a closed expression is text; after an unclosed opener it closes the cloze.
    for (text, answer) in [
        (r"{{c1::\(a}}b\)}}", r"\(a}}b\)"),
        (r"\) {{c1::\(a}}b", r"\(a"),
        (r"{{c1::\[ \( a}}b\)}}", r"\[ \( a}}b\)"),
        (r"{{c1::\( \[ a}}b\]}}", r"\( \[ a}}b\]"),
        (r"\(x\) {{c1::\(a}}b", r"\(a"),
    ] {
        assert_eq!(cloze_only(text, 1).unwrap(), answer, "{text}");
    }
}

#[test]
fn clozes_and_mathjax_regions() {
    let text = r"{{c1::\( a {{c2::b}} \frac{1}{\sqrt{2}} \)}} c";
    assert_eq!(plain(&q(text, 1)), "[...] c");
    assert_eq!(plain(&a(text, 1)), r"\( a b \frac{1}{\sqrt{2}} \) c");
    assert_eq!(plain(&a(text, 2)), r"\( a b \frac{1}{\sqrt{2}} \) c");
    assert_eq!(cloze_ordinals(text), set(&[1, 2]));

    let text = r"\(x = {{c1::a}} + {{c2::\frac{1}{2} }}\)";
    assert_eq!(plain(&a(text, 1)), r"\(x = a + \frac{1}{2} \)");
    assert_eq!(plain(&a(text, 2)), r"\(x = a + \frac{1}{2} \)");

    assert_eq!(plain(&a(r"\(a {{c1::b\) c}} d", 1)), r"\(a b\) c d");
    assert_eq!(
        plain(&a(r"\(\sqrt{\pi}}\) {{c1::a}}", 1)),
        r"\(\sqrt{\pi}}\) a"
    );
}

#[test]
fn contains_and_strip() {
    assert!(contains_cloze("{{c1::a}}"));
    assert!(contains_cloze("{{c0::a}} {{c2::b}}"));
    assert!(!contains_cloze("{{c0::a}}"));
    assert!(!contains_cloze("plain"));
    assert_eq!(
        strip_clozes(
            r#"The {{c1::moon::🌛}} {{c2::orbits::this hint has "::" in it}} the {{c3::🌏}}."#
        ),
        "The moon orbits the 🌏."
    );
}

#[test]
fn image_occlusion_markup() {
    assert_eq!(
        q(
            "{{c1::image-occlusion:rect:left=10.0:top=20:width=30:height=10}}",
            1
        ),
        r#"<div class="cloze" data-ordinal="1" data-shape="rect" data-left="10.0" data-top="20" data-width="30" data-height="10" ></div>"#
    );
    let text = "{{c1::image-occlusion:rect:left=.2:top=.3:width=.2:height=.1:oi=1}} \
                {{c2::image-occlusion:ellipse:left=.5:top=.5:rx=.1:ry=0}}";
    // Card 2 question: c1 inactive, c2 active.
    assert_eq!(
        q(text, 2),
        r#"<div class="cloze-inactive" data-ordinal="1" data-shape="rect" data-left=".2" data-top=".3" data-width=".2" data-height=".1" data-occludeInactive="1" ></div> <div class="cloze" data-ordinal="2" data-shape="ellipse" data-left=".5" data-top=".5" data-rx=".1" ></div>"#
    );
    // Card 2 answer: the active shape is highlighted.
    assert!(a(text, 2).contains(r#"<div class="cloze-highlight" data-ordinal="2" "#));
    // c0 shapes are always `cloze`.
    assert!(
        q("{{c0::image-occlusion:rect:left=1}} {{c1::x}}", 1).starts_with(
            r#"<div class="cloze" data-ordinal="0" data-shape="rect" data-left="1" ></div>"#
        )
    );
    // `::` after the prefix is not a hint.
    assert_eq!(
        cloze_ordinals("{{c1::image-occlusion:text:text=a::b}}"),
        set(&[1])
    );
}

#[test]
fn image_cloze_data_attributes() {
    for (input, expected) in [
        (
            "rect:left=10:top=20:width=30:height=10",
            r#"data-shape="rect" data-left="10" data-top="20" data-width="30" data-height="10" "#,
        ),
        (
            "ellipse:left=15:top=20:width=10:height=20:rx=10:ry=5",
            r#"data-shape="ellipse" data-left="15" data-top="20" data-width="10" data-height="20" data-rx="10" data-ry="5" "#,
        ),
        (
            "polygon:points=0,0 10,10 20,0",
            r#"data-shape="polygon" data-points="0,0 10,10 20,0" "#,
        ),
        (
            r"text:text=\\foo\:bar\::left=10",
            r#"data-shape="text" data-text="&#x5C;foo&#x3A;bar&#x3A;" data-left="10" "#,
        ),
        (
            r"text:text=\:lol\::left=10",
            r#"data-shape="text" data-text="&#x3A;lol&#x3A;" data-left="10" "#,
        ),
        (
            "text:left=1:scale=0:fs=12:angle=5:fill=#fff",
            r##"data-shape="text" data-left="1" data-font-size="12" data-angle="5" data-fill="#fff" "##,
        ),
        // Unknown shape: no data-shape; unknown and zero/empty properties dropped.
        ("star:left=1:width=0:height=:x=2", r#"data-left="1" "#),
        // Bad points are skipped.
        (
            "polygon:points=1 2,3  4,5",
            r#"data-shape="polygon" data-points="2,3 4,5" "#,
        ),
        ("noshape", ""),
    ] {
        assert_eq!(image_cloze_data(input), expected, "{input}");
    }
}

#[test]
fn image_cloze_parsing() {
    let text = r"{{c1::image-occlusion:text:left=10:top=20:text=\:l\\ol\::width=30:height=40}}";
    let occlusions = parse_image_occlusions(text);
    assert_eq!(occlusions.len(), 1);
    let shape = &occlusions[0].1[0];
    assert_eq!(shape.shape, "text");
    assert_eq!(shape.properties.len(), 5);
    assert!(
        shape
            .properties
            .contains(&("text".into(), r":l\ol:".into()))
    );
    assert!(shape.properties.contains(&("width".into(), "30".into())));

    let occlusions =
        parse_image_occlusions("{{c1,2::image-occlusion:rect:left=10:top=20}} {{c1::plain}}");
    let shape = ImageClozeShape {
        shape: "rect".into(),
        properties: vec![("left".into(), "10".into()), ("top".into(), "20".into())],
    };
    assert_eq!(occlusions, vec![(1, vec![shape.clone()]), (2, vec![shape])]);

    // Parsing stops at the first malformed property, keeping earlier ones.
    for (input, names) in [
        ("rect:a=1:=2:b=3", &["a"][..]),
        ("rect:a=1:b=:c=3", &["a"]),
        (r"rect:a=1:b=x\y:c=3", &["a"]),
        (r"rect:a=1:b=x\", &["a"]),
        ("rect:a=1:b", &["a"]),
        ("rect:a=1:b=", &["a", "b"]),
        ("rect:a:b=1", &["a:b"]),
    ] {
        let shape = image::parse_image_cloze(input).unwrap_or_else(|| panic!("{input}"));
        let got: Vec<&str> = shape.properties.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(got, names, "{input}");
    }
    assert_eq!(image::parse_image_cloze("rect"), None);
}

/// Anki's `expand_clozes_to_reveal_latex` cases (`rslib/src/cloze.rs:542-552`), then Jade's
/// deviation: `{{c` with no numbered cloze keeps its text, so its picture isn't lost.
#[test]
fn latex_expansion_has_both_sides_of_every_cloze() {
    assert_eq!(
        expand_clozes_to_reveal_latex("{{c1::foo}} {{c2::bar::baz}}"),
        ""
    );
    let text = "[latex]{{c1::foo}} {{c2::bar::baz}}[/latex]";
    assert_eq!(
        plain(&expand_clozes_to_reveal_latex(text)),
        "[latex][...] bar[/latex][latex]foo bar[/latex][latex]foo [baz][/latex][latex]foo bar[/latex]"
    );
    let text = r"[latex]\frac{{c}}{d}[/latex]";
    assert_eq!(expand_clozes_to_reveal_latex(text), text);
}

/// Both sides of every number grow with the square of the field. Past the output limit the field
/// is read as it is, which still finds its pictures.
#[test]
fn latex_expansion_of_very_many_clozes_reads_the_field_itself() {
    let mut text = String::from("[$]x[/$]");
    for n in 1..=1_000 {
        text.push_str(&format!("{{{{c{n}::a}}}}"));
    }
    let expanded = expand_clozes_to_reveal_latex(&text);
    assert!(expanded == text, "{} bytes", expanded.len());
    // An ordinary number of clozes is expanded.
    let some = "[$]x[/$]{{c1::a}}".repeat(100);
    assert!(expand_clozes_to_reveal_latex(&some).len() > 2 * some.len());
}
