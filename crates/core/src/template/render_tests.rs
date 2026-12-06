//! Golden renders for the template renderer and filters (P02.03; ANALYSIS §12).

use super::render::field_is_empty;
use super::{RenderContext, render_template};

const BASIC_FRONT: &str = "{{Front}}";
const BASIC_BACK: &str = "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}";

fn ctx(fields: &[(&str, &str)]) -> RenderContext {
    RenderContext {
        fields: fields
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect(),
        card_ord: 1,
        ..RenderContext::default()
    }
}

fn answer(mut ctx: RenderContext, front: &str) -> RenderContext {
    ctx.answer_side = true;
    ctx.front_side = Some(front.to_owned());
    ctx
}

fn render(template: &str, ctx: &RenderContext) -> String {
    match render_template(template, ctx) {
        Ok(html) => html,
        Err(err) => panic!("render of {template:?} failed: {err}"),
    }
}

/// The inline error block for `message` (already HTML-escaped).
fn error(code: &str, answer_side: bool, message: &str) -> String {
    let header = if answer_side { "Back" } else { "Front" };
    format!(
        "<div class=\"template-error\" data-code=\"{code}\" role=\"alert\" \
         style=\"display:inline-block;max-width:36em;margin:1em auto;padding:.75em 1em;\
         border:1px solid rgba(255,69,58,.55);border-radius:10px;\
         background:rgba(255,69,58,.08);font:15px/1.45 system-ui,sans-serif;\
         text-align:left\"><strong>{header} template has a problem:</strong><br>{message}</div>"
    )
}

#[test]
fn basic() {
    let q = ctx(&[("Front", "What is <b>2+2</b>?"), ("Back", "4")]);
    let front = render(BASIC_FRONT, &q);
    assert_eq!(front, "What is <b>2+2</b>?");
    let a = answer(q, &front);
    assert_eq!(
        render(BASIC_BACK, &a),
        "What is <b>2+2</b>?\n\n<hr id=answer>\n\n4"
    );
}

#[test]
fn reversed() {
    let q = ctx(&[("Front", "dog"), ("Back", "Hund")]);
    let front = render("{{Back}}", &q);
    assert_eq!(front, "Hund");
    let a = answer(q, &front);
    assert_eq!(
        render("{{FrontSide}}\n\n<hr id=answer>\n\n{{Front}}", &a),
        "Hund\n\n<hr id=answer>\n\ndog"
    );
}

#[test]
fn optional_reversed() {
    let template = "{{#Add Reverse}}{{Back}}{{/Add Reverse}}";
    for (flag, expected) in [
        ("y", "Hund"),
        ("", ""),
        (" <br> <div></div>\n", ""),
        ("<br/><DIV>\t</div>", ""),
        ("&nbsp;", "Hund"),
        ("<b></b>", "Hund"),
    ] {
        let c = ctx(&[("Front", "dog"), ("Back", "Hund"), ("Add Reverse", flag)]);
        assert_eq!(render(template, &c), expected, "flag {flag:?}");
    }
    let c = ctx(&[("Back", "Hund"), ("Add Reverse", "")]);
    assert_eq!(render("{{^Add Reverse}}no{{/Add Reverse}}", &c), "no");
}

#[test]
fn field_is_empty_matches_anki() {
    for text in [
        "",
        " ",
        "\n\t",
        "<br>",
        "<br />",
        "<BR/>",
        "</div><div>",
        "<br> <div> </div>",
    ] {
        assert!(field_is_empty(text), "{text:?}");
    }
    for text in [
        "x",
        "&nbsp;",
        "<b></b>",
        "<br class=x>",
        "<img src=a.jpg>",
        "\u{200b}",
    ] {
        assert!(!field_is_empty(text), "{text:?}");
    }
}

#[test]
fn type_in() {
    let c = ctx(&[("Front", "dog"), ("Back", "<b>Hund</b>"), ("Text", "x")]);
    for (template, expected) in [
        ("{{Front}}\n\n{{type:Back}}", "dog\n\n[[type:Back]]"),
        ("{{type:nc:Back}}", "[[type:nc:Back]]"),
        ("{{type:ci:Back}}", "[[type:ci:Back]]"),
        ("{{type:ci:nc:Back}}", "[[type:nc:ci:Back]]"),
        ("{{type:cloze:Text}}", "[[type:cloze:Text]]"),
        ("{{type:nc:cloze:Text}}", "[[type:cloze:nc:Text]]"),
        // Other filters before `type` are ignored, even unknown ones.
        ("{{type:text:Back}}", "[[type:Back]]"),
        ("{{type:furigana:mystery:Back}}", "[[type:Back]]"),
        // Filters after it run on the placeholder.
        ("{{text:type:Back}}", "[[type:Back]]"),
        (
            "{{tts en:type:Back}}",
            "[anki:tts lang=en][[type:Back]][/anki:tts]",
        ),
    ] {
        assert_eq!(render(template, &c), expected, "{template}");
    }
    // The field must still exist.
    assert_eq!(
        render("{{type:Nope}}", &c),
        error(
            "noSuchField",
            false,
            "Found &#39;{{type:Nope}}&#39;, but there is no field called &#39;Nope&#39;"
        )
    );
}

#[test]
fn furigana_kana_kanji() {
    let c = ctx(&[
        ("Reading", "漢字[かんじ]を 読[よ]む"),
        ("Nbsp", "は&nbsp;日本[にほん]"),
        ("Sound", "x[sound:a.mp3] 本[ほん]"),
        ("Html", "<b>漢[かん]</b>"),
        ("Plain", "no brackets"),
    ]);
    for (template, expected) in [
        (
            "{{furigana:Reading}}",
            "<ruby><rb>漢字</rb><rt>かんじ</rt></ruby>を<ruby><rb>読</rb><rt>よ</rt></ruby>む",
        ),
        ("{{kana:Reading}}", "かんじをよむ"),
        ("{{kanji:Reading}}", "漢字を読む"),
        (
            "{{furigana:Nbsp}}",
            "は<ruby><rb>日本</rb><rt>にほん</rt></ruby>",
        ),
        (
            "{{furigana:Sound}}",
            "x[sound:a.mp3]<ruby><rb>本</rb><rt>ほん</rt></ruby>",
        ),
        ("{{kana:Sound}}", "x[sound:a.mp3]ほん"),
        // `>` ends a base, so tags before it survive.
        (
            "{{furigana:Html}}",
            "<b><ruby><rb>漢</rb><rt>かん</rt></ruby></b>",
        ),
        // Right to left: text first, then kana.
        ("{{kana:text:Html}}", "かん"),
        ("{{furigana:Plain}}", "no brackets"),
    ] {
        assert_eq!(render(template, &c), expected, "{template}");
    }
}

/// The hint link; ids come from a stable hash, pinned here.
fn hint_html(id: &str, field: &str, text: &str) -> String {
    format!(
        "\n<a class=hint href=\"#\"\nonclick=\"this.style.display='none';\n\
         document.getElementById('hint{id}').style.display='block';\n\
         return false;\" draggable=false>\n{field}</a>\n\
         <div id=\"hint{id}\" class=hint style=\"display: none\">{text}</div>\n"
    )
}

fn hint_ids(html: &str) -> Vec<&str> {
    html.match_indices("<div id=\"hint")
        .map(|(i, m)| &html[i + m.len()..i + m.len() + 16])
        .collect()
}

#[test]
fn hint() {
    let c = ctx(&[("Extra", "a <i>clue</i>"), ("Blank", "  ")]);
    let html = render("{{hint:Extra}}", &c);
    let ids = hint_ids(&html);
    assert_eq!(ids.len(), 1);
    assert_eq!(html, hint_html(ids[0], "Extra", "a <i>clue</i>"));
    assert!(ids[0].bytes().all(|b| b.is_ascii_hexdigit()));
    // Stable across renders.
    assert_eq!(render("{{hint:Extra}}", &c), html);
    // Blank text renders as is.
    assert_eq!(render("{{hint:Blank}}", &c), "  ");

    // Unique within a render, and question ids differ from answer ids.
    let twice = render("{{hint:Extra}}{{hint:Extra}}", &c);
    let twice_ids = hint_ids(&twice);
    assert_eq!(twice_ids.len(), 2);
    assert_ne!(twice_ids[0], twice_ids[1]);
    let a = answer(c.clone(), &html);
    let back = render("{{FrontSide}}{{hint:Extra}}", &a);
    let back_ids = hint_ids(&back);
    assert_eq!(back_ids.len(), 2);
    assert_ne!(back_ids[0], back_ids[1]);
}

#[test]
fn special_fields() {
    let mut c = ctx(&[("Front", "x")]);
    c.tags = " leech  marked ".to_owned();
    c.notetype_name = "Basic".to_owned();
    c.deck_name = "Languages::German::Verbs".to_owned();
    c.template_name = "Card 1".to_owned();
    c.card_flag = 3;
    c.card_id = 1_700_000_000_123;
    let template = "{{Tags}}|{{Type}}|{{Deck}}|{{Subdeck}}|{{Card}}|{{CardFlag}}|{{CardID}}";
    assert_eq!(
        render(template, &c),
        "leech  marked|Basic|Languages::German::Verbs|Verbs|Card 1|flag3|1700000000123"
    );
    assert_eq!(render("{{#Tags}}tagged{{/Tags}}", &c), "tagged");

    // Every flag byte renders as `flag<n>`, unflagged included (Anki's `flag_name` is
    // `format!("flag{n}")`, rslib/src/notetype/render.rs:182-195). Parity correction
    // (CARDGEN-PARITY-2): unflagged expected "[]". A top-level deck is its own subdeck.
    c.card_flag = 0;
    c.deck_name = "Default".to_owned();
    c.tags = String::new();
    assert_eq!(render("[{{CardFlag}}]{{Subdeck}}", &c), "[flag0]Default");
    c.card_flag = 8;
    assert_eq!(render("[{{CardFlag}}]", &c), "[flag8]");
    assert_eq!(render("{{^Tags}}untagged{{/Tags}}", &c), "untagged");

    // A real field wins.
    let mut c = ctx(&[("Tags", "my field"), ("Deck", "")]);
    c.tags = "real tags".to_owned();
    c.deck_name = "D".to_owned();
    assert_eq!(render("{{Tags}}|{{Deck}}", &c), "my field|");
}

#[test]
fn front_side() {
    let q = ctx(&[("Front", "f"), ("FrontSide", "a real field")]);
    // Empty on the question side, even with a real field of that name.
    assert_eq!(render("[{{FrontSide}}]", &q), "[]");
    // Filters on it are ignored.
    let a = answer(q, "<b>Q</b>");
    assert_eq!(
        render("{{FrontSide}}|{{text:FrontSide}}", &a),
        "<b>Q</b>|<b>Q</b>"
    );
    let mut a = ctx(&[]);
    a.answer_side = true;
    assert_eq!(render("[{{FrontSide}}]", &a), "[]");
}

#[test]
fn missing_field_error() {
    let c = ctx(&[("Front", "x")]);
    assert_eq!(
        render("{{Front}} {{text:Nope}}", &c),
        error(
            "noSuchField",
            false,
            "Found &#39;{{text:Nope}}&#39;, but there is no field called &#39;Nope&#39;"
        )
    );
    let a = answer(c.clone(), "x");
    assert_eq!(
        render("{{#Nope}}x{{/Nope}}", &a),
        error(
            "noSuchField",
            true,
            "Found &#39;{{#Nope}}&#39;, but there is no field called &#39;Nope&#39;"
        )
    );
    assert_eq!(
        render("{{^Nope}}x{{/Nope}}", &c),
        error(
            "noSuchField",
            false,
            "Found &#39;{{^Nope}}&#39;, but there is no field called &#39;Nope&#39;"
        )
    );
    // Field names are escaped.
    assert_eq!(
        render("{{<i>}}", &c),
        error(
            "noSuchField",
            false,
            "Found &#39;{{&lt;i&gt;}}&#39;, but there is no field called &#39;&lt;i&gt;&#39;"
        )
    );
    // Cloze conditionals without a field are not errors. As in Anki's notetype/render.rs, the
    // card's own `c<ord>` exists with value "1" (Q21), so it is true; other ordinals are false.
    assert_eq!(
        render(
            "{{#c1}}a{{/c1}}{{^c1}}x{{/c1}}{{#c2}}y{{/c2}}{{^c2}}b{{/c2}}",
            &c
        ),
        "ab"
    );
    assert_eq!(render("{{c1}}", &c), "1");
    assert_eq!(
        render("{{c2}}", &c),
        error(
            "noSuchField",
            false,
            "Found &#39;{{c2}}&#39;, but there is no field called &#39;c2&#39;"
        )
    );
    // A real field of that name wins.
    let c = ctx(&[("c1", "")]);
    assert_eq!(render("{{#c1}}a{{/c1}}[{{c1}}]", &c), "[]");
}

#[test]
fn syntax_and_empty_key_errors() {
    let c = ctx(&[("Front", "x")]);
    assert_eq!(
        render("{{#Front}}x", &c),
        error(
            "conditionalNotClosed",
            false,
            "Missing &#39;{{/Front}}&#39;"
        )
    );
    assert_eq!(
        render("{{Front}}{{}}", &c),
        error(
            "emptyFieldName",
            false,
            "Found &#39;{{}}&#39;, but it does not name a field"
        )
    );
    assert_eq!(
        render("{{ }}", &answer(c.clone(), "")),
        error(
            "emptyFieldName",
            true,
            "Found &#39;{{}}&#39;, but it does not name a field"
        )
    );
    // An empty key with a filter runs the filter on empty text.
    assert_eq!(
        render("{{tts en_US:}}", &c),
        "[anki:tts lang=en_US][/anki:tts]"
    );
}

#[test]
fn tts() {
    let c = ctx(&[("Front", "Hello <b>world</b>")]);
    assert_eq!(
        render(
            "{{tts en_US voices=Apple_Samantha,Microsoft_Zira speed=1.2:Front}}",
            &c
        ),
        "[anki:tts lang=en_US voices=Apple_Samantha,Microsoft_Zira speed=1.2]\
         Hello <b>world</b>[/anki:tts]"
    );
    assert_eq!(
        render("{{tts fr_FR:text:Front}}", &c),
        "[anki:tts lang=fr_FR]Hello world[/anki:tts]"
    );
}

#[test]
fn text_and_unknown_filters() {
    let c = ctx(&[("Front", "a<br>b &amp; <i>c</i><!-- x -->")]);
    for (template, expected) in [
        ("{{text:Front}}", "ab & c"),
        // Empty filter names are no-ops.
        ("{{text::Front}}", "ab & c"),
        // Unknown filters leave the text unchanged...
        ("{{mystery:Front}}", "a<br>b &amp; <i>c</i><!-- x -->"),
        ("{{mystery:text:Front}}", "ab & c"),
        // ...and stop processing, as in Anki (later filters belong to add-ons).
        ("{{text:mystery:Front}}", "a<br>b &amp; <i>c</i><!-- x -->"),
    ] {
        assert_eq!(render(template, &c), expected, "{template}");
    }
}

#[test]
fn text_comments_and_legacy_delimiters() {
    let c = ctx(&[("Front", "x")]);
    assert_eq!(
        render("<p>{{Front}}</p><!-- {{Front}} -->", &c),
        "<p>x</p><!-- {{Front}} -->"
    );
    assert_eq!(render("{{=<% %>=}}<%Front%> {{Front}}", &c), "x {{Front}}");
    // Card JavaScript is never sanitised.
    assert_eq!(
        render("<script>var a = 1 < 2;</script>{{Front}}", &c),
        "<script>var a = 1 < 2;</script>x"
    );
}

#[test]
fn cloze_filters_render_clozes() {
    let c = ctx(&[("Text", "{{c1::a::h}} {{c2::b}}"), ("Extra", "")]);
    for (template, side, expected) in [
        (
            "{{cloze:Text}}",
            false,
            r#"<span class="cloze" data-cloze="a" data-ordinal="1">[h]</span> <span class="cloze-inactive" data-ordinal="2">b</span>"#,
        ),
        (
            "{{cloze:Text}}",
            true,
            r#"<span class="cloze" data-ordinal="1">a</span> <span class="cloze-inactive" data-ordinal="2">b</span>"#,
        ),
        ("{{cloze-only:Text}}", false, "h"),
        ("{{cloze-only:Text}}", true, "a"),
        // The stock Cloze front with Anki's conditionals.
        (
            "{{#c1}}one{{/c1}}{{^c2}}!{{/c2}}{{text:cloze:Text}}",
            false,
            "one![h] b",
        ),
    ] {
        let mut c = c.clone();
        c.answer_side = side;
        assert_eq!(render(template, &c), expected, "{template} answer={side}");
    }
    // Another card's ordinal: no active cloze, so the cloze render is empty.
    let mut c3 = c.clone();
    c3.card_ord = 3;
    assert_eq!(render("[{{cloze:Text}}]", &c3), "[]");
    // `type:cloze` is a placeholder modifier, not a cloze render.
    assert_eq!(render("{{type:cloze:Text}}", &c), "[[type:cloze:Text]]");
}
