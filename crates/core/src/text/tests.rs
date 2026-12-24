//! Table-driven tests for the HTML/text utilities (ANALYSIS §3.2, §15).
//!
//! Expected values for the Anki-parity functions (`strip_html_preserving_media_filenames`,
//! `decode_entities`, `html_to_text_line`, checksums) follow Anki's rslib/src/text.rs and
//! notes/mod.rs; checksum goldens were computed independently with Python:
//! `int.from_bytes(hashlib.sha1(s.encode()).digest()[:4], "big")`.

use std::borrow::Cow;
use std::ops::Range;
use std::sync::LazyLock;

use super::entities::NAMED_ENTITIES;
use super::*;
use crate::notes::field_checksum;

fn is_borrowed(cow: Cow<'_, str>) -> bool {
    matches!(cow, Cow::Borrowed(_))
}

#[test]
fn strip_html_removes_tags_spaces_blocks_and_decodes_entities() {
    // (input, expected)
    let cases: &[(&str, &str)] = &[
        ("test", "test"),
        ("", ""),
        ("t<b>e</b>st", "test"),
        ("so<SCRIPT>t<b>e</b>st</script>me", "some"),
        ("a<!-- <b>x</b> {{Front}} -->b", "ab"),
        ("a<style>.x { color: red }</style>b", "ab"),
        ("a<style type=\"text/css\">\n.x{}\n</style>b", "ab"),
        // nested inline tags
        ("<b><i><u>deep</u></i></b>", "deep"),
        ("<span\nclass=\"x\">multi-line tag</span>", "multi-line tag"),
        // <br> and block-level tags become a space
        ("a<br>b", "a b"),
        ("a<br/>b", "a b"),
        ("a<BR />b", "a b"),
        ("<div>a</div><div>b</div>", " a  b "),
        ("<div class=\"x\"><b>nested</b></div>", " nested "),
        ("<p>one</p><p>two</p>", " one  two "),
        ("<ul><li>x</li></ul>", "  x  "),
        ("<table><tr><td>a</td><td>b</td></tr></table>", "   a  b   "),
        ("<h1>T</h1>x", " T x"),
        ("a<hr id=answer>b", "a b"),
        // inline tags that merely start with a block tag's letters are not blocks
        ("a<param name=x>b<pre>c</pre>", "ab c "),
        ("a<b>b</b>", "ab"),
        // entities are decoded after stripping
        ("a &amp; b", "a & b"),
        ("&lt;b&gt;bold&lt;/b&gt;", "<b>bold</b>"),
        ("a&nbsp;b", "a b"),
        ("&#65;&#x42;&eacute;", "ABé"),
        // a stray `<` without `>` is not a tag (Anki parity)
        ("1 < 2", "1 < 2"),
        // media tags are removed entirely
        ("x<img src=\"a.jpg\">y", "xy"),
        ("[sound:a.mp3]", "[sound:a.mp3]"),
    ];
    for (input, expected) in cases {
        assert_eq!(strip_html(input), *expected, "strip_html({input:?})");
    }
}

#[test]
fn strip_html_borrows_when_nothing_changes() {
    assert!(is_borrowed(strip_html("plain text")));
    assert!(is_borrowed(strip_html("AT&T")));
    assert!(!is_borrowed(strip_html("<b>x</b>")));
}

#[test]
fn strip_html_preserving_media_filenames_matches_anki() {
    // ANALYSIS §3.2: the csum/sfld stripper. No <br>/block spacing (Anki's strip_html).
    let cases: &[(&str, &str)] = &[
        // from Anki's own tests (rslib/src/text.rs `stripping`)
        ("<img src=foo.jpg>", " foo.jpg "),
        ("<img src='foo.jpg'><html>", " foo.jpg "),
        ("<html>", ""),
        ("test", "test"),
        // quoting variants
        ("<img src=\"foo bar.jpg\">", " foo bar.jpg "),
        ("<img class=x src=bar.jpg width=10>", " bar.jpg "),
        ("<IMG alt='a>b' SRC=\"x.png\" />", " x.png "),
        ("<img alt=\"q>r\" src='y.png'>", " y.png "),
        // other media tags
        ("<object data=\"movie.swf\"></object>", " movie.swf "),
        (
            "<audio controls><source src=\"s.ogg\" type=\"audio/ogg\"></audio>",
            " s.ogg ",
        ),
        ("<video src=v.mp4></video>", " v.mp4 "),
        // entities in the filename are decoded
        ("<img src=\"a&amp;b.jpg\">", " a&b.jpg "),
        // sound tags are plain text and survive
        ("[sound:a.mp3]", "[sound:a.mp3]"),
        // no <br>/block spacing here (Anki parity for csum/sfld)
        ("a<br>b", "ab"),
        ("<div>a</div><div>b</div>", "ab"),
        // text around media
        ("before <img src=\"i.png\"> after", "before  i.png  after"),
        ("<b>x</b><!-- c -->", "x"),
    ];
    for (input, expected) in cases {
        assert_eq!(
            strip_html_preserving_media_filenames(input),
            *expected,
            "strip_html_preserving_media_filenames({input:?})"
        );
    }
    assert!(is_borrowed(strip_html_preserving_media_filenames("plain")));
}

#[test]
fn decode_entities_is_anki_strict() {
    // Anki decodes with `htmlescape`: all or nothing. Any malformed or unknown entity leaves
    // the whole string untouched; on success U+00A0 becomes a plain space.
    let cases: &[(&str, &str)] = &[
        ("no entities", "no entities"),
        ("a &amp; b", "a & b"),
        ("&lt;&gt;&quot;", "<>\""),
        ("&#39;&#x27;", "''"),
        ("&#x4A;&#x4a;", "JJ"),
        ("&eacute;&Eacute;&euro;&hellip;", "éÉ€…"),
        ("a&nbsp;b&#160;c", "a b c"),
        ("&#0;", "\0"),
        // all-or-nothing failures
        ("AT&T", "AT&T"),
        ("Q&A &amp;", "Q&A &amp;"),
        ("&amp; &bogus;", "&amp; &bogus;"),
        ("&apos;", "&apos;"),
        ("&Amp;", "&Amp;"),
        ("&#X41;", "&#X41;"),
        ("&#;", "&#;"),
        ("&#x;", "&#x;"),
        ("&#12a;", "&#12a;"),
        ("&#xD800;", "&#xD800;"),
        ("&#99999999999;", "&#99999999999;"),
        ("&;", "&;"),
        ("trailing &amp", "trailing &amp"),
        // a raw U+00A0 is only rewritten when a decode happens (Anki parity)
        ("x\u{a0}y", "x\u{a0}y"),
        ("x\u{a0}y&amp;", "x y&"),
    ];
    for (input, expected) in cases {
        assert_eq!(
            decode_entities(input),
            *expected,
            "decode_entities({input:?})"
        );
    }
    assert!(is_borrowed(decode_entities("AT&T")));
    assert!(is_borrowed(decode_entities("plain")));
}

#[test]
fn entity_table_is_sorted_and_complete() {
    assert_eq!(NAMED_ENTITIES.len(), 252);
    assert!(NAMED_ENTITIES.windows(2).all(|w| w[0].0 < w[1].0));
}

#[test]
fn normalize_to_nfc_composes() {
    assert_eq!(normalize_to_nfc("cafe\u{301}"), "caf\u{e9}");
    assert_eq!(normalize_to_nfc("\u{1100}\u{1161}"), "\u{ac00}");
    assert!(is_borrowed(normalize_to_nfc("caf\u{e9}")));
    assert!(is_borrowed(normalize_to_nfc("")));
}

#[test]
fn normalize_field_removes_ascii_controls_except_newline_and_tab() {
    let cases: &[(&str, &str)] = &[
        ("plain", "plain"),
        ("a\x1fb", "ab"),
        ("a\x00b\x07c\x7f", "abc"),
        ("line\r\nnext", "line\nnext"),
        ("tab\there", "tab\there"),
        // C1 controls are not ASCII and are kept (Anki parity)
        ("x\u{85}y", "x\u{85}y"),
        // NFC after removal
        ("e\x01\u{301}", "\u{e9}"),
    ];
    for (input, expected) in cases {
        assert_eq!(
            normalize_field(input),
            *expected,
            "normalize_field({input:?})"
        );
    }
    assert!(is_borrowed(normalize_field("clean\ttext\n")));
}

fn html(fname: &str) -> MediaRef {
    MediaRef {
        fname: fname.into(),
        kind: MediaRefKind::Html,
    }
}

fn sound(fname: &str) -> MediaRef {
    MediaRef {
        fname: fname.into(),
        kind: MediaRefKind::Sound,
    }
}

#[test]
fn extract_media_refs_finds_every_reference_kind() {
    let cases: Vec<(&str, Vec<MediaRef>)> = vec![
        ("no media", vec![]),
        ("<img src=\"a.jpg\">", vec![html("a.jpg")]),
        ("<img src='b c.jpg'>", vec![html("b c.jpg")]),
        ("<img src=d.png>", vec![html("d.png")]),
        (
            "<img class=foo src=bar.jpg width=10>",
            vec![html("bar.jpg")],
        ),
        ("<img alt=\"x>y\" src=\"z.jpg\">", vec![html("z.jpg")]),
        ("<IMG SRC=\"UP.JPG\">", vec![html("UP.JPG")]),
        ("<img src=\"a&amp;b.jpg\">", vec![html("a&b.jpg")]),
        ("[sound:x.mp3]", vec![sound("x.mp3")]),
        ("[sound:a&amp;b.mp3]", vec![sound("a&b.mp3")]),
        (
            "<audio controls><source src=\"s.ogg\" type=\"audio/ogg\"></audio>",
            vec![html("s.ogg")],
        ),
        ("<object data=\"f.swf\"></object>", vec![html("f.swf")]),
        (
            "<div style=\"background-image: url('bg.png')\">x</div>",
            vec![html("bg.png")],
        ),
        (
            "<style>.c { background: URL( \"sp ace.png\" ) }</style>",
            vec![html("sp ace.png")],
        ),
        (
            "<span style=\"background:url(&quot;q.png&quot;)\">",
            vec![html("q.png")],
        ),
        (
            "<span style=\"background:url(plain.gif)\">",
            vec![html("plain.gif")],
        ),
        (
            "<a href=\"x.html\"><img src=\"i.jpg\"></a>",
            vec![html("i.jpg")],
        ),
        // remote and inline data are not media files
        ("<img src=\"https://example.com/a.png\">", vec![]),
        ("<img src=\"HTTP://example.com/a.png\">", vec![]),
        ("<img src=\"data:image/png;base64,AAAA\">", vec![]),
        (
            "<div style=\"background:url(//cdn.example/x.png)\">",
            vec![],
        ),
        ("<img src=\"\">", vec![]),
        // document order across kinds; duplicates kept
        (
            "[sound:1.mp3]<img src=\"2.jpg\">[sound:3.mp3]<img src=\"2.jpg\">",
            vec![sound("1.mp3"), html("2.jpg"), sound("3.mp3"), html("2.jpg")],
        ),
        (
            "<img style=\"background:url(a.png)\" src=\"b.png\">",
            vec![html("b.png"), html("a.png")],
        ),
    ];
    for (input, expected) in cases {
        assert_eq!(
            extract_media_refs(input),
            expected,
            "extract_media_refs({input:?})"
        );
    }
}

#[test]
fn html_to_text_line_matches_anki_browser_cells() {
    // Anki's `html_to_text_line(html, preserve_media_filenames = true)` (browser_table.rs).
    let cases: &[(&str, &str)] = &[
        ("  plain  ", "plain"),
        ("a<br>b", "a b"),
        ("a<br />b", "a b"),
        ("<div>a</div><div>b</div>", "a b"),
        ("line1\nline2", "line1 line2"),
        ("[sound:x.mp3]", "x.mp3"),
        ("Q: [[type:Front]]", "Q:"),
        ("<img src=\"pic.jpg\"> caption", "pic.jpg  caption"),
        ("&lt;tag&gt; &amp;", "<tag> &"),
        ("<p>para</p>", "para"),
        ("<b>bold</b> and <i>it</i>", "bold and it"),
        ("", ""),
    ];
    for (input, expected) in cases {
        assert_eq!(
            html_to_text_line(input),
            *expected,
            "html_to_text_line({input:?})"
        );
    }
    assert!(is_borrowed(html_to_text_line("  plain  ")));
}

#[test]
fn utilities_survive_malformed_input() {
    let inputs = [
        "<",
        ">",
        "&",
        "&#",
        "&#x",
        "<!-- unclosed",
        "<img src=",
        "<img src=\"unterminated",
        "[sound:",
        "url(",
        "<style>no end",
        "日本語<b>太字</b>&amp;",
        "\u{feff}\u{0}\u{1f}",
    ];
    for input in inputs {
        let _ = strip_html(input);
        let _ = strip_html_preserving_media_filenames(input);
        let _ = decode_entities(input);
        let _ = normalize_field(input);
        let _ = extract_media_refs(input);
        let _ = html_to_text_line(input);
        let _ = field_checksum(input);
    }
    // without a closing `>` nothing is a tag (Anki parity)
    assert_eq!(strip_html("<!-- unclosed"), "<!-- unclosed");
    assert_eq!(extract_media_refs("<img src=\"unterminated"), vec![]);
}

#[test]
fn field_checksum_goldens() {
    // ANALYSIS §3.2 RULE: SHA-1 of the first field, HTML stripped with media filenames kept,
    // first 4 bytes as a big-endian u32. `field_checksum` takes the raw field and strips it.
    let cases: &[(&str, u32)] = &[
        // Anki's own goldens (notes/mod.rs `test_field_checksum`)
        ("test", 2_840_236_005),
        ("今日", 1_464_653_051),
        // stripping happens first
        ("<b>test</b>", 2_840_236_005),
        ("<div>test</div><!-- c -->", 2_840_236_005),
        // sha1(" a.jpg ")
        ("<img src=\"a.jpg\">", 1_196_959_972),
        // sha1(" x.jpg  y.mp3 ")
        ("<img src=x.jpg><img src='y.mp3'>", 1_056_247_458),
        // sha1("")
        ("", 3_661_210_606),
        // sha1("Q&A")
        ("Q&amp;A", 2_136_065_763),
        // sha1("ab"): <br> is not spaced in the checksum stripper (Anki parity)
        ("a<br>b", 3_659_751_758),
        // sha1("a b"): &nbsp; decodes to a plain space
        ("a&nbsp;b", 2_109_598_005),
        // no NFC inside the checksum (fields are normalised before saving)
        ("caf\u{e9}", 4_096_017_706),
        ("cafe\u{301}", 922_075_179),
    ];
    for (input, expected) in cases {
        assert_eq!(
            field_checksum(input),
            *expected,
            "field_checksum({input:?})"
        );
    }
}

#[test]
fn strip_html_preserving_entities_keeps_entities() {
    // Anki cloze.rs `mathjax_html`: tags go, escaped angle brackets stay.
    assert_eq!(
        strip_html_preserving_entities(r"<foo>&lt;&gt;</foo>"),
        "&lt;&gt;"
    );
    assert!(is_borrowed(strip_html_preserving_entities("a &amp; b")));
}

#[test]
fn encode_attribute_matches_htmlescape() {
    for (input, expected) in [
        ("", ""),
        ("abcXYZ019", "abcXYZ019"),
        // htmlescape's own doc example.
        (
            "\"No\", he said.",
            "&quot;No&quot;&#x2C;&#x20;he&#x20;said&#x2E;",
        ),
        ("&'<>/", "&amp;&#x27;&lt;&gt;&#x2F;"),
        // Anki imageocclusion.rs test values.
        (r"\foo:bar:", "&#x5C;foo&#x3A;bar&#x3A;"),
        // Latin-1 is hex-encoded, U+0100 and up is copied.
        ("é\u{7f}\n", "&#xE9;&#x7F;&#x0A;"),
        ("Ā日本🌏", "Ā日本🌏"),
    ] {
        assert_eq!(encode_attribute(input), expected, "{input:?}");
    }
}

#[test]
fn rewrite_media_refs_leaves_a_field_whose_neighbours_would_read_differently() {
    // COLPKG-MEDIA-ANKI-NAMES round 1: each reference is checked inside its own match, then
    // the whole result once. If the new name changes how another reference reads, the field is
    // left as it is (the old per-occurrence check refused these too).
    use std::collections::HashMap;
    let renamed: HashMap<String, String> = [("a.png".to_owned(), "b.png".to_owned())].into();
    // A CSS `url()` inside an `<img src>`: renaming it would rename the tag's reference too.
    assert_eq!(
        rewrite_media_refs("<img src=\"url(a.png)\">", &renamed),
        None
    );
    // A new name holding `]` would close an earlier unterminated `[sound:`.
    let bracket: HashMap<String, String> = [("a.png".to_owned(), "a].png".to_owned())].into();
    assert_eq!(
        rewrite_media_refs("[sound:x <img src=\"a.png\">", &bracket),
        None
    );
    // The same new name is fine where nothing else can read it.
    assert_eq!(
        rewrite_media_refs("<img src=\"a.png\">", &bracket).as_deref(),
        Some("<img src=\"a].png\">")
    );
    // Nothing renamed, or a name renamed to itself: no change.
    assert_eq!(
        rewrite_media_refs("<img src=\"a.png\">", &HashMap::new()),
        None
    );
    let same: HashMap<String, String> = [("a.png".to_owned(), "a.png".to_owned())].into();
    assert_eq!(rewrite_media_refs("<img src=\"a.png\">", &same), None);
}

/// A name can be spelled in ways that don't hold it as written; the reference still opens the file.
#[test]
fn rewrite_media_refs_follows_a_name_spelled_another_way() {
    use std::collections::HashMap;
    let renamed: HashMap<String, String> = [
        ("it's.png".to_owned(), "it's-1.png".to_owned()),
        ("é.mp3".to_owned(), "é-1.mp3".to_owned()),
        ("my cat.png".to_owned(), "my cat-1.png".to_owned()),
    ]
    .into();
    for (field, expected) in [
        (
            "<img src=\"it&#39;s.png\"> it&#39;s.png",
            "<img src=\"it&#39;s-1.png\"> it&#39;s.png",
        ),
        ("<img src='it&#x27;s.png'>", "<img src='it&#39;s-1.png'>"),
        ("[sound:&eacute;.mp3]", "[sound:é-1.mp3]"),
        ("<img src=\"my%20cat.png\">", "<img src=\"my cat-1.png\">"),
    ] {
        assert_eq!(
            rewrite_media_refs(field, &renamed).as_deref(),
            Some(expected)
        );
    }
    // A `%` that starts no code stays, as when the page opens the file.
    let odd: HashMap<String, String> = [("100% my cat.png".to_owned(), "b.png".to_owned())].into();
    assert_eq!(
        rewrite_media_refs("<img src=\"100% my%20cat.png\">", &odd).as_deref(),
        Some("<img src=\"b.png\">")
    );
    // Not a file name in percent form: a sound's name is read as it is, and this is no code.
    for field in ["[sound:my%20cat.png]", "<img src=\"my%2.png\">"] {
        assert_eq!(rewrite_media_refs(field, &renamed), None);
    }
}

#[test]
fn rewrite_media_refs_renames_a_css_url_inside_a_tag_whose_src_is_renamed_too() {
    // COLPKG-MEDIA-ANKI-NAMES round 2, finding 1: references are ordered by where their whole
    // match starts, so the `<img>` (start 0) comes before the `url()` inside its `style`, but
    // the `url()` name sits earlier in the field. Both are renamed.
    use std::collections::HashMap;
    let renamed: HashMap<String, String> = [
        ("a.png".to_owned(), "c.png".to_owned()),
        ("b.png".to_owned(), "d.png".to_owned()),
    ]
    .into();
    assert_eq!(
        rewrite_media_refs(
            "<img style=\"background:url(a.png)\" src=\"b.png\">",
            &renamed
        )
        .as_deref(),
        Some("<img style=\"background:url(c.png)\" src=\"d.png\">")
    );
}

#[test]
fn rewrite_media_refs_keeps_the_safe_renames_when_one_new_name_is_unsafe() {
    // COLPKG-MEDIA-ANKI-NAMES round 2, finding 3: Check Media renames files on disk before it
    // rewrites notes, so a field must keep every rename that is safe. Only the edit whose new
    // name changes how a neighbour reads (`]` closing the earlier `[sound:`) is dropped.
    use std::collections::HashMap;
    let renamed: HashMap<String, String> = [
        ("a.png".to_owned(), "a].png".to_owned()),
        ("b.png".to_owned(), "c.png".to_owned()),
    ]
    .into();
    assert_eq!(
        rewrite_media_refs("[sound:x <img src=\"a.png\"> <img src=\"b.png\">", &renamed).as_deref(),
        Some("[sound:x <img src=\"a.png\"> <img src=\"c.png\">")
    );
}

#[test]
fn rewrite_media_refs_does_bounded_byte_work_inside_one_long_reference() {
    // COLPKG-MEDIA-ANKI-NAMES round 2, finding 2: an `.apkg` renamed key is a raw entry name
    // (no length cap). A 1.2 MB `[sound:]` whose name decodes to that 400,000-byte key, but is
    // written half with `&#97;`, holds no occurrence of the key; looking for one must not
    // compare the key at every start. The budget counts bytes compared as well as scanned.
    use std::collections::HashMap;
    let renamed: HashMap<String, String> = [
        ("a".repeat(400_000), "b.mp3".to_owned()),
        ("x.mp3".to_owned(), "y.mp3".to_owned()),
    ]
    .into();
    let tail = format!("[sound:{}{}]", "a".repeat(200_000), "&#97;".repeat(200_000));
    let field = format!("[sound:x.mp3]{tail}");
    let expected = format!("[sound:y.mp3]{tail}");
    let _budget = scan_budget::limit(4 * field.len());
    assert!(rewrite_media_refs(&field, &renamed) == Some(expected));
}

#[test]
fn rewrite_media_refs_checks_a_bounded_number_of_name_occurrences_per_reference() {
    // COLPKG-MEDIA-ANKI-NAMES round 2, finding 2: a name can occur many times inside one
    // reference without being its name: `&#xa0;` (a space once decoded, then trimmed) holds an
    // `a`. Each occurrence checked re-reads the whole reference, so only a few are checked; a
    // reference whose name hides behind more padding than that is left as it is.
    use std::collections::HashMap;
    let renamed: HashMap<String, String> = [
        ("a".to_owned(), "b.mp3".to_owned()),
        ("x.mp3".to_owned(), "y.mp3".to_owned()),
    ]
    .into();
    let tail = format!("[sound:{}a]", "&#xa0;".repeat(100_000));
    let field = format!("[sound:x.mp3]{tail}");
    let expected = format!("[sound:y.mp3]{tail}");
    let _budget = scan_budget::limit(12 * field.len());
    assert!(rewrite_media_refs(&field, &renamed) == Some(expected));
}

/// EXPORT-MEDIA-GATHER-PARITY: rslib text.rs:635-671 (`extracting`) plus each alternative alone
/// and the non-matches.
#[test]
fn underscored_css_imports_match_the_reference() {
    assert_eq!(
        extract_underscored_css_imports(concat!(
            "@IMPORT '_foo.css'\n",
            "@import \"_bar.css\"\n",
            "@import '_baz.css'\n",
            "@import 'nope.css'\n",
            "url(_foo.css)\n",
            "URL(\"_bar.css\")\n",
            "@import url('_baz.css')\n",
            "url('nope.css')\n",
            "url(_foo.woff2) format('woff2')",
        )),
        vec![
            "_foo.css",
            "_bar.css",
            "_baz.css",
            "_foo.css",
            "_bar.css",
            "_baz.css",
            "_foo.woff2"
        ]
    );
    for (css, want) in [
        ("@import \"_a.css\";", vec!["_a.css"]),
        ("x { y: '_b.css' }", vec!["_b.css"]),
        ("url(\"_c.png\")", vec!["_c.png"]),
        ("url('_d.png')", vec!["_d.png"]),
        ("url(  _e.woff  )", vec!["_e.woff"]),
        ("@import \"a.css\"; url(ab); url(\"xy.png\") x_y", vec![]),
        ("@import \"_a.js\";", vec![]),
        // Reference quirk, kept: the alternation binds `(_.+?)\s*\)` without `url(`, so any
        // "_…)" matches. A name that is no file is skipped by the export.
        ("url(a_b)", vec!["_b"]),
        ("url(\"x_y.png\")", vec!["_y.png\""]),
    ] {
        assert_eq!(extract_underscored_css_imports(css), want, "{css}");
    }
}

#[test]
fn underscored_references_match_the_reference() {
    assert_eq!(
        extract_underscored_references(concat!(
            "<img src=\"_foo.jpg\">",
            "<object data=\"_bar\">",
            "\"_baz.js\"",
            "\"nope.js\"",
            "<img src=_foo.jpg>",
            "<object data=_bar>",
            "'_baz.js'",
        )),
        vec!["_foo.jpg", "_bar", "_baz.js", "_foo.jpg", "_bar", "_baz.js"]
    );
    for (tmpl, want) in [
        ("[sound:_a.mp3]", vec!["_a.mp3"]),
        ("var b = \"_b.js\";", vec!["_b.js"]),
        ("var c = '_c.js';", vec!["_c.js"]),
        ("<script src=_d.js></script>", vec!["_d.js"]),
        ("<object data=_e.json>", vec!["_e.json"]),
        (
            "x_y \"a_b\" 'a_b' src=a_b data=x_y [sound:a_b.mp3] mysrc=_z",
            vec![],
        ),
    ] {
        assert_eq!(extract_underscored_references(tmpl), want, "{tmpl}");
    }
}

/// Anki's own cases (`rslib/src/text.rs:691-709`), then the names that need more than its set.
#[test]
fn media_paths_are_encoded_as_anki_does() {
    for (name, encoded) in [
        ("foo.jpg", "foo.jpg"),
        ("bar baz", "bar%20baz"),
        ("sub/path.jpg", "sub/path.jpg"),
        ("日本語", "日本語"),
        ("a=b", "a=b"),
        ("a&b", "a&b"),
        ("Q#1.png", "Q%231.png"),
        ("a`b<c.png", "a%60b%3Cc.png"),
        ("a\tb\u{7f}.png", "a%09b%7F.png"),
        // A `%` is never encoded: the media protocol reads one that starts no escape as written.
        ("a%20b.png", "a%20b.png"),
        ("50%.png", "50%.png"),
        ("5%é #1.png", "5%é%20%231.png"),
        ("100%", "100%"),
        // The `#` of a character reference is not part of the name.
        ("it&#39;s #1.png", "it&#39;s%20%231.png"),
        ("a&#x27;b.png", "a&#x27;b.png"),
        ("a&#b.png", "a&%23b.png"),
        ("a&#x.png", "a&%23x.png"),
        // Remote pictures are not ours.
        ("https://x.org/a b#c.png", "https://x.org/a b#c.png"),
        ("HTTP://x.org/a b#c.png", "HTTP://x.org/a b#c.png"),
    ] {
        let html = format!("<img src=\"{name}\">");
        let once = encode_media_paths(&html);
        assert_eq!(once, format!("<img src=\"{encoded}\">"));
        assert_eq!(encode_media_paths(&once), once, "encoding twice: {name}");
    }
}

#[test]
fn media_paths_are_found_in_every_media_tag_and_nowhere_else() {
    for (html, expected) in [
        ("<img src='a#b.png'>", "<img src='a%23b.png'>"),
        ("<img src=a#b.png>", "<img src=a%23b.png>"),
        ("<img src=it's#1.png alt=x>", "<img src=it's%231.png alt=x>"),
        ("<IMG\nSRC = \"a b\"/>", "<IMG\nSRC = \"a%20b\"/>"),
        (
            "<audio src=\"a#.mp3\"></audio><video controls src=\"b#.mp4\">",
            "<audio src=\"a%23.mp3\"></audio><video controls src=\"b%23.mp4\">",
        ),
        (
            "<object data=\"a#.svg\"><source src=\"b#.ogg\">",
            "<object data=\"a%23.svg\"><source src=\"b%23.ogg\">",
        ),
        // The description keeps the name as written (Anki encodes it as well).
        (
            "<img alt=\"a#b.png > x\" src=\"a#b.png\" title='src=\"c d\"'>",
            "<img alt=\"a#b.png > x\" src=\"a%23b.png\" title='src=\"c d\"'>",
        ),
        ("é<img src=\"é#.png\">é", "é<img src=\"é%23.png\">é"),
        (
            "<img src=\"a b.png\" <b>x</b>",
            "<img src=\"a%20b.png\" <b>x</b>",
        ),
    ] {
        assert_eq!(encode_media_paths(html), expected);
    }
    for same in [
        "",
        "a # b",
        "<a href=\"#top\">50%</a>",
        "<image src=\"a b\"><imgsrc=\"a b\">",
        "<img>",
        "<img src>",
        "<img src=>",
        "<img src=\"\">",
        "<img alt=\"a b\">",
        "<img src=\"a b.png",
        "<img src=a#b.png",
        "<img ",
        "<",
    ] {
        assert!(
            matches!(encode_media_paths(same), Cow::Borrowed(text) if text == same),
            "{same}"
        );
    }
}

/// Anki's `encode_iri_paths` (`rslib/src/text.rs:550-600`), written with its own pattern.
fn anki_encode_iri_paths(html: &str) -> String {
    let encode = |path: &str| -> String {
        path.chars()
            .map(|c| match c {
                ' ' | '"' | '<' | '>' | '`' | '#' => format!("%{:02X}", u32::from(c)),
                c if c.is_ascii_control() => format!("%{:02X}", u32::from(c)),
                c => c.to_string(),
            })
            .collect()
    };
    ANKI_MEDIA_TAGS
        .replace_all(html, |found: &regex::Captures<'_>| {
            let path = found.iter().skip(1).flatten().next().unwrap().as_str();
            if path.starts_with("https://") {
                return found[0].to_owned();
            }
            found[0].replace(path, &encode(path))
        })
        .into_owned()
}

/// Card scripts build tags too, and Anki's pass reads them as it reads any other tag.
#[test]
fn a_script_that_builds_a_media_tag_works_as_in_anki() {
    for script in [
        r#"<script>p.innerHTML='<img src="'+pics[n%3]+'">'</script>"#,
        r#"<script>p.innerHTML='<img src="'+pics[n%k]+'">'</script>"#,
        r#"<script>p.innerHTML=`<img src="${pics[n%k]}">`</script>"#,
        r#"<b onclick="p.innerHTML='<img src='+pics[n%k]+'>'">next</b>"#,
    ] {
        assert_eq!(anki_encode_iri_paths(script), script);
        assert_eq!(encode_media_paths(script), script);
    }
}

/// `data-src` and the like count when they are the first `src` or `data` of the tag, as in
/// Anki's `\b(?:src|data)\b=` (`rslib/src/text.rs:122-123`): a script may load the picture later.
#[test]
fn a_media_path_in_a_custom_attribute_is_encoded_as_anki_does() {
    for (html, expected) in [
        (
            "<img class=lazy data-src=\"Q#1.png\">",
            "<img class=lazy data-src=\"Q%231.png\">",
        ),
        (
            "<IMG alt=x DATA-SRC='a b.png'>",
            "<IMG alt=x DATA-SRC='a%20b.png'>",
        ),
        (
            "<img data-src=a#.png data-data=b#.png><img data-src=c#.png>",
            "<img data-src=a%23.png data-data=b#.png><img data-src=c%23.png>",
        ),
        (
            "<object xlink:data=\"a#.svg\">",
            "<object xlink:data=\"a%23.svg\">",
        ),
        // Not the first one: the tag's own picture is.
        (
            "<img src=\"wait #.gif\" data-src=\"Q#1.png\">",
            "<img src=\"wait%20%23.gif\" data-src=\"Q#1.png\">",
        ),
        (
            "<img src=\"https://x.org/a#\" data-src=\"Q#1.png\">",
            "<img src=\"https://x.org/a#\" data-src=\"Q#1.png\">",
        ),
        // Other names.
        (
            "<img data-srcset=\"a b\" mysrc=\"a b\" my_src=\"a b\" ésrc=\"a b\" data-source=\"a b\">",
            "<img data-srcset=\"a b\" mysrc=\"a b\" my_src=\"a b\" ésrc=\"a b\" data-source=\"a b\">",
        ),
    ] {
        assert_eq!(anki_encode_iri_paths(html), expected);
        assert_eq!(encode_media_paths(html), expected);
    }
    // The tag's own `src` is always encoded: Anki stops at the first match and it doesn't show.
    assert_eq!(
        encode_media_paths("<img data-src=\"a#.png\" src=\"b#.png\">"),
        "<img data-src=\"a%23.png\" src=\"b%23.png\">"
    );
}

#[test]
fn a_long_media_path_is_encoded_wherever_the_character_is() {
    for at in [0, 1, 62, 63, 64, 65, 127, 128, 199] {
        let (before, after) = ("é".repeat(at), "a".repeat(200 - at));
        // `&#39;` keeps its `#` also where the blocks of the first check meet.
        let html = format!("<img src=\"{before}&#39;{after}#\">");
        let shown = format!("<img src=\"{before}&#39;{after}%23\">");
        assert_eq!(encode_media_paths(&html), shown, "{at}");
        let plain = format!("<img src=\"{before}&#39;{after}\">");
        assert!(
            matches!(encode_media_paths(&plain), Cow::Borrowed(_)),
            "{at}"
        );
    }
}

/// Every text of up to `longest` of these pieces.
pub(crate) fn texts_of(pieces: &[&str], longest: usize) -> Vec<String> {
    let mut all = vec![String::new()];
    let mut from = 0;
    for _ in 0..longest {
        let to = all.len();
        for i in from..to {
            for piece in pieces {
                all.push(format!("{}{piece}", all[i]));
            }
        }
        from = to;
    }
    all
}

/// The scanner finds exactly what Anki's pattern finds (`rslib/src/text.rs:81-90`).
#[test]
fn html_is_stripped_as_ankis_pattern_does() {
    let anki =
        regex(r"(?si)(<!--.*?-->)|(<style.*?>.*?</style>)|(<script.*?>.*?</script>)|(<.*?>)");
    let pieces = [
        "<!--",
        "-->",
        "<style",
        "</STYLE>",
        "<\u{17f}cript>",
        "</script>",
        "<",
        ">",
        "é",
    ];
    for text in texts_of(&pieces, 5) {
        assert_eq!(
            strip_html_preserving_entities(&text),
            anki.replace_all(&text, ""),
            "{text}"
        );
    }
}

/// Anki's `HTML_MEDIA_TAGS` (`rslib/src/text.rs:104-148`), which `media_tag_spans` replaces: media
/// tags with their `src`/`data` filename in group 1, 2 or 3.
static ANKI_MEDIA_TAGS: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r#"(?xsi)
            # the start of the image, audio, object, or source tag
            <\b(?:img|audio|video|object|source)\b

            # any non-`>`, except inside `"` or `'`
            (?:
                [^>]
            |
                "[^"]+?"
            |
                '[^']+?'
            )+?

            # capture `src` or `data` attribute
            \b(?:src|data)\b=
            (?:
                    # 1: double-quoted filename
                    "
                    ([^"]+?)
                    "
                    [^>]*>
                |
                    # 2: single-quoted filename
                    '
                    ([^']+?)
                    '
                    [^>]*>
                |
                    # 3: unquoted filename
                    ([^ >]+?)
                    (?:
                        # then either a space and the rest
                        \x20[^>]*>
                        |
                        # or the tag immediately ends
                        >
                    )
            )
            "#,
    )
});

/// The names and whole matches of Anki's pattern in `text`.
fn media_tags_of_the_pattern(text: &str) -> Vec<(Range<usize>, Range<usize>)> {
    ANKI_MEDIA_TAGS
        .captures_iter(text)
        .map(|caps| {
            let name = caps.iter().skip(1).flatten().next().unwrap();
            (caps.get(0).unwrap().range(), name.range())
        })
        .collect()
}

fn assert_media_tags_match(text: &str) {
    let found: Vec<_> = spans::media_tag_spans(text).collect();
    assert_eq!(found, media_tags_of_the_pattern(text), "{text:?}");
    assert_eq!(
        strip_html_preserving_media_filenames(text),
        strip_html_exact(&ANKI_MEDIA_TAGS.replace_all(text, r" ${1}${2}${3} ")),
        "{text:?}"
    );
}

/// The scanner finds exactly what Anki's pattern finds (`rslib/src/text.rs:104-148`).
#[test]
fn media_tags_are_found_as_ankis_pattern_does() {
    let pieces = ["<img", " ", "src=", "\"", "'", ">", "a", "é"];
    for text in texts_of(&pieces, 5) {
        assert_media_tags_match(&format!("<img {text}"));
    }
    let pieces = ["<img ", "src=", "-DATA=", "\"", "'", ">", " b"];
    for text in texts_of(&pieces, 5) {
        assert_media_tags_match(&format!("<img \"{text}>"));
    }
}

#[test]
fn media_tags_in_random_fields_are_found_as_ankis_pattern_does() {
    let pieces = [
        "<img ",
        "<IMG",
        "<audio ",
        "<video\n",
        "<object ",
        "<source ",
        "<\u{17f}ource ",
        "<imgs ",
        "src=",
        "data=",
        "SRC=",
        "\u{17f}rc=",
        "data-src=",
        "mysrc=",
        "ésrc=",
        "src =",
        "alt=",
        "\"",
        "\"",
        "\"",
        "'",
        "'",
        ">",
        ">",
        ">",
        "/>",
        " ",
        " ",
        "\n",
        "a.png",
        "b c.jpg",
        "é.png",
        "&amp;",
        "https://x.org/a",
        "<",
        "<b>",
        "</b>",
        "=",
        "\u{301}",
        "_",
        "text",
        "<img src=\"heart.png\">",
        "<img alt='a > b' src='c.png' />",
        "\u{1f600}",
    ];
    let mut state = 0x2545_f491_4f6c_dd1d_u64;
    let mut next = |n: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        usize::try_from(state >> 33).unwrap() % n
    };
    for _ in 0..20_000 {
        let text: String = (0..next(40)).map(|_| pieces[next(pieces.len())]).collect();
        assert_media_tags_match(&text);
    }
}

/// The time grows with the field, also when its quotes don't pair up. The bound is far above
/// what one pass takes.
#[test]
fn media_tags_with_odd_quotes_are_read_in_linear_time() {
    for unit in [
        "<img '\"'><img src=a.png>",
        "<img \"><img src=a.png>",
        "<img '\"><img src=a.png>",
        "<img \">",
        "<img src=\"a>",
        "<img src='a.png\">",
    ] {
        let field = unit.repeat(400_000 / unit.len());
        let start = std::time::Instant::now();
        extract_media_refs(&field);
        strip_html_preserving_media_filenames(&field);
        let took = start.elapsed();
        assert!(took < std::time::Duration::from_secs(3), "{unit}: {took:?}");
    }
}
