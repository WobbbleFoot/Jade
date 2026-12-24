//! Search parser / writer / builder tests (ANALYSIS §16 RULE).

use serde_json::json;

use super::parser::{
    FieldSearchMode, Node, Operator, PropertyKind, RatingKind, SearchNode, StateKind, TemplateKind,
    parse,
};
use super::writer::write_nodes;
use super::{SearchJoiner, SearchTerm, StateSearch, build_search, normalize_search};
use crate::cards::Flag;
use crate::error::AppErrorKind;

fn s(node: SearchNode) -> Node {
    Node::Search(node)
}

fn text(t: &str) -> Node {
    s(SearchNode::UnqualifiedText(t.into()))
}

fn field(f: &str, t: &str, mode: FieldSearchMode) -> Node {
    s(SearchNode::SingleField {
        field: f.into(),
        text: t.into(),
        mode,
    })
}

fn prop(operator: Operator, kind: PropertyKind) -> Node {
    s(SearchNode::Property { operator, kind })
}

fn parsed(input: &str) -> Vec<Node> {
    match parse(input) {
        Ok(nodes) => nodes,
        Err(err) => panic!("{input:?} failed to parse: {err:?}"),
    }
}

fn norm(input: &str) -> String {
    match normalize_search(input) {
        Ok(out) => out,
        Err(err) => panic!("{input:?} failed to normalise: {err:?}"),
    }
}

/// Round-trip property for one input: writing is a fixpoint and the AST survives writing.
fn assert_round_trip(input: &str) {
    let nodes = parsed(input);
    let written = write_nodes(&nodes);
    let reparsed = parsed(&written);
    assert_eq!(
        reparsed, nodes,
        "AST changed after writing {input:?} as {written:?}"
    );
    assert_eq!(write_nodes(&reparsed), written, "not a fixpoint: {input:?}");
}

// ---------------------------------------------------------------------------------------------
// Structure: implicit AND, or, negation, groups (ANALYSIS §16)

#[test]
fn analysis_16_empty_search_is_whole_collection() {
    assert_eq!(parsed(""), vec![s(SearchNode::WholeCollection)]);
    assert_eq!(parsed("   \u{3000} "), vec![s(SearchNode::WholeCollection)]);
    assert_eq!(norm(""), "deck:*");
    assert_eq!(norm("deck:*"), "deck:*");
}

#[test]
fn analysis_16_implicit_and_explicit_and_or() {
    assert_eq!(parsed("dog cat"), vec![text("dog"), Node::And, text("cat")]);
    assert_eq!(
        parsed("dog and cat"),
        vec![text("dog"), Node::And, text("cat")]
    );
    assert_eq!(parsed("dog AND cat"), parsed("dog cat"));
    assert_eq!(
        parsed("dog or cat"),
        vec![text("dog"), Node::Or, text("cat")]
    );
    assert_eq!(
        parsed("dog Or cat"),
        vec![text("dog"), Node::Or, text("cat")]
    );
    // U+3000 (ideographic space) separates terms like a space.
    assert_eq!(parsed("dog\u{3000}cat"), parsed("dog cat"));
}

#[test]
fn analysis_16_negation_and_groups() {
    assert_eq!(parsed("-dog"), vec![Node::Not(Box::new(text("dog")))]);
    assert_eq!(
        parsed("-(dog or cat) fish"),
        vec![
            Node::Not(Box::new(Node::Group(vec![
                text("dog"),
                Node::Or,
                text("cat")
            ]))),
            Node::And,
            text("fish"),
        ]
    );
    assert_eq!(
        parsed("(a (b or c))"),
        vec![Node::Group(vec![
            text("a"),
            Node::And,
            Node::Group(vec![text("b"), Node::Or, text("c")]),
        ])]
    );
    // `-` alone or followed by a space is text.
    assert_eq!(parsed("- a"), vec![text("-"), Node::And, text("a")]);
    // `--a` negates the text "-a".
    assert_eq!(parsed("--a"), vec![Node::Not(Box::new(text("-a")))]);
    // `-and` negates the word, not the operator.
    assert_eq!(
        parsed("a -and"),
        vec![text("a"), Node::And, Node::Not(Box::new(text("and")))]
    );
    // Groups and terms need no space between them.
    assert_eq!(
        parsed("(a)b"),
        vec![Node::Group(vec![text("a")]), Node::And, text("b")]
    );
}

#[test]
fn analysis_16_quotes() {
    assert_eq!(parsed("\"a b\""), vec![text("a b")]);
    assert_eq!(parsed("\"and\""), vec![text("and")]);
    assert_eq!(parsed("\"-a\""), vec![text("-a")]);
    assert_eq!(parsed("\"(a)\""), vec![text("(a)")]);
    assert_eq!(
        parsed("deck:\"My Deck\""),
        vec![s(SearchNode::Deck("My Deck".into()))]
    );
    assert_eq!(
        parsed("\"deck:My Deck\""),
        vec![s(SearchNode::Deck("My Deck".into()))]
    );
    assert_eq!(
        parsed("front:\"a b\""),
        vec![field("front", "a b", FieldSearchMode::Normal)]
    );
    // A quote ends an unquoted term.
    assert_eq!(parsed("a\"b c\""), vec![text("a"), Node::And, text("b c")]);
}

#[test]
fn analysis_16_escapes() {
    // Parser escapes are removed; glob escapes (\\ \* \_) are kept for the SQL writer.
    assert_eq!(parsed(r#"a\"b"#), vec![text("a\"b")]);
    assert_eq!(parsed(r"a\:b"), vec![text("a:b")]);
    assert_eq!(parsed(r"\(a\)"), vec![text("(a)")]);
    assert_eq!(parsed(r"\-a"), vec![text("-a")]);
    assert_eq!(parsed(r"a\*b"), vec![text(r"a\*b")]);
    assert_eq!(parsed(r"a\_b"), vec![text(r"a\_b")]);
    assert_eq!(parsed(r"a\\b"), vec![text(r"a\\b")]);
    assert_eq!(parsed(r"a\\\:b"), vec![text(r"a\\:b")]);
    // Wildcards stay unescaped.
    assert_eq!(parsed("d*g d_g"), vec![text("d*g"), Node::And, text("d_g")]);
    // Escaped colon in a field name.
    assert_eq!(
        parsed(r"a\:b:c"),
        vec![field("a:b", "c", FieldSearchMode::Normal)]
    );
    // Inside quotes anything may follow a backslash lexically, then the same rules apply.
    assert_eq!(parsed(r#""a\"b c""#), vec![text("a\"b c")]);
}

// ---------------------------------------------------------------------------------------------
// Every keyword (ANALYSIS §16 table)

#[test]
fn analysis_16_field_searches() {
    assert_eq!(
        parsed("front:dog"),
        vec![field("front", "dog", FieldSearchMode::Normal)]
    );
    assert_eq!(
        parsed("front:*dog*"),
        vec![field("front", "*dog*", FieldSearchMode::Normal)]
    );
    assert_eq!(
        parsed("front:"),
        vec![field("front", "", FieldSearchMode::Normal)]
    );
    assert_eq!(
        parsed("fr*:dog"),
        vec![field("fr*", "dog", FieldSearchMode::Normal)]
    );
    assert_eq!(
        parsed("front:re:^d.g$"),
        vec![field("front", "^d.g$", FieldSearchMode::Regex)]
    );
    assert_eq!(
        parsed("front:nc:uber"),
        vec![field("front", "uber", FieldSearchMode::NoCombining)]
    );
    assert_eq!(
        parsed(r"front:re\:x"),
        vec![field("front", "re:x", FieldSearchMode::Normal)]
    );
    // Values may contain further colons.
    assert_eq!(
        parsed("front:a:b"),
        vec![field("front", "a:b", FieldSearchMode::Normal)]
    );
    // An unknown keyword is a field name; keywords are case-insensitive.
    assert_eq!(parsed("Deck:x"), vec![s(SearchNode::Deck("x".into()))]);
}

#[test]
fn analysis_16_deck_note_card() {
    assert_eq!(
        parsed("deck:Name"),
        vec![s(SearchNode::Deck("Name".into()))]
    );
    assert_eq!(
        parsed("deck:Name::*"),
        vec![s(SearchNode::Deck("Name::*".into()))]
    );
    assert_eq!(
        parsed("deck:filtered"),
        vec![s(SearchNode::Deck("filtered".into()))]
    );
    assert_eq!(parsed("deck:"), vec![s(SearchNode::Deck(String::new()))]);
    assert_eq!(
        parsed("note:Basic"),
        vec![s(SearchNode::Notetype("Basic".into()))]
    );
    assert_eq!(
        parsed("card:1"),
        vec![s(SearchNode::CardTemplate(TemplateKind::Ordinal(0)))]
    );
    assert_eq!(
        parsed("card:0"),
        vec![s(SearchNode::CardTemplate(TemplateKind::Ordinal(0)))]
    );
    assert_eq!(
        parsed("card:Reverse"),
        vec![s(SearchNode::CardTemplate(TemplateKind::Name(
            "Reverse".into()
        )))]
    );
}

#[test]
fn analysis_16_tags() {
    let tag = |t: &str, is_re| {
        s(SearchNode::Tag {
            tag: t.into(),
            is_re,
        })
    };
    assert_eq!(parsed("tag:x"), vec![tag("x", false)]);
    assert_eq!(parsed("tag:x::*"), vec![tag("x::*", false)]);
    assert_eq!(parsed("tag:none"), vec![tag("none", false)]);
    assert_eq!(parsed("tag:re:^a"), vec![tag("^a", true)]);
}

#[test]
fn analysis_16_states() {
    for (input, kind) in [
        ("is:new", StateKind::New),
        ("is:learn", StateKind::Learning),
        ("is:review", StateKind::Review),
        ("is:due", StateKind::Due),
        ("is:suspended", StateKind::Suspended),
        ("is:buried", StateKind::Buried),
        ("is:buried-manually", StateKind::UserBuried),
        ("is:buried-sibling", StateKind::SchedBuried),
        ("is:NEW", StateKind::New),
    ] {
        assert_eq!(parsed(input), vec![s(SearchNode::State(kind))], "{input}");
    }
}

#[test]
fn analysis_16_flags() {
    for n in 0..=7u8 {
        assert_eq!(parsed(&format!("flag:{n}")), vec![s(SearchNode::Flag(n))]);
    }
}

#[test]
fn analysis_16_props() {
    use Operator::*;
    use PropertyKind::*;
    let cases = [
        ("prop:ivl>=10", prop(GreaterOrEqual, Interval(10))),
        ("prop:due=1", prop(Equal, Due(1))),
        ("prop:due<-2", prop(Less, Due(-2))),
        ("prop:reps>3", prop(Greater, Reps(3))),
        ("prop:lapses!=0", prop(NotEqual, Lapses(0))),
        ("prop:ease<=2.5", prop(LessOrEqual, Ease(2.5))),
        ("prop:pos<100", prop(Less, Position(100))),
        ("prop:s>21", prop(Greater, Stability(21.0))),
        ("prop:d>0.5", prop(Greater, Difficulty(0.5))),
        ("prop:r<0.9", prop(Less, Retrievability(0.9))),
        (
            "prop:rated=-1",
            prop(Equal, Rated(-1, RatingKind::AnyAnswerButton)),
        ),
        (
            "prop:rated>-7:1",
            prop(Greater, Rated(-7, RatingKind::AnswerButton(1))),
        ),
        (
            "prop:resched=0",
            prop(Equal, Rated(0, RatingKind::ManualReschedule)),
        ),
        (
            "prop:cdn:v>1.5",
            prop(
                Greater,
                CustomDataNumber {
                    key: "v".into(),
                    value: 1.5,
                },
            ),
        ),
        (
            "prop:cds:src=web",
            prop(
                Equal,
                CustomDataString {
                    key: "src".into(),
                    value: "web".into(),
                },
            ),
        ),
        ("prop:IVL>1", prop(Greater, Interval(1))),
    ];
    for (input, expected) in cases {
        assert_eq!(parsed(input), vec![expected], "{input}");
    }
}

#[test]
fn analysis_16_relative_days() {
    assert_eq!(parsed("added:7"), vec![s(SearchNode::AddedInDays(7))]);
    assert_eq!(parsed("added:0"), vec![s(SearchNode::AddedInDays(1))]);
    assert_eq!(parsed("edited:3"), vec![s(SearchNode::EditedInDays(3))]);
    assert_eq!(
        parsed("introduced:2"),
        vec![s(SearchNode::IntroducedInDays(2))]
    );
    assert_eq!(
        parsed("rated:2"),
        vec![s(SearchNode::Rated {
            days: 2,
            ease: RatingKind::AnyAnswerButton
        })]
    );
    assert_eq!(
        parsed("rated:2:4"),
        vec![s(SearchNode::Rated {
            days: 2,
            ease: RatingKind::AnswerButton(4)
        })]
    );
    assert_eq!(
        parsed("resched:5"),
        vec![s(SearchNode::Rated {
            days: 5,
            ease: RatingKind::ManualReschedule
        })]
    );
}

#[test]
fn analysis_16_ids_and_special_searches() {
    assert_eq!(
        parsed("nid:1,2,3"),
        vec![s(SearchNode::NoteIds("1,2,3".into()))]
    );
    assert_eq!(parsed("cid:42"), vec![s(SearchNode::CardIds("42".into()))]);
    assert_eq!(
        parsed("did:5,6"),
        vec![s(SearchNode::DeckIdsWithoutChildren("5,6".into()))]
    );
    assert_eq!(parsed("mid:1234"), vec![s(SearchNode::NotetypeId(1234))]);
    assert_eq!(parsed(r"re:\d+"), vec![s(SearchNode::Regex(r"\d+".into()))]);
    assert_eq!(
        parsed(r#"re:a\"b"#),
        vec![s(SearchNode::Regex("a\"b".into()))]
    );
    assert_eq!(
        parsed("nc:uber"),
        vec![s(SearchNode::NoCombining("uber".into()))]
    );
    assert_eq!(
        parsed("w:dog"),
        vec![s(SearchNode::WordBoundary("dog".into()))]
    );
    assert_eq!(
        parsed("sc:hello"),
        vec![s(SearchNode::StripClozes("hello".into()))]
    );
    assert_eq!(
        parsed(r"dupe:123,a\\b c"),
        vec![
            s(SearchNode::Duplicates {
                notetype_id: 123,
                text: r"a\b".into()
            }),
            Node::And,
            text("c"),
        ]
    );
    assert_eq!(
        parsed("\"dupe:123,two words\""),
        vec![s(SearchNode::Duplicates {
            notetype_id: 123,
            text: "two words".into()
        })]
    );
    assert_eq!(
        parsed("preset:Default"),
        vec![s(SearchNode::Preset("Default".into()))]
    );
    assert_eq!(
        parsed("has-cd:v"),
        vec![s(SearchNode::CustomData("v".into()))]
    );
}

// ---------------------------------------------------------------------------------------------
// Normalised output (~80 table-driven cases) + round-trip property

const NORMALISE_CASES: &[(&str, &str)] = &[
    // structure
    ("dog", "dog"),
    ("  dog  ", "dog"),
    ("dog cat", "dog cat"),
    ("dog   cat", "dog cat"),
    ("dog and cat", "dog cat"),
    ("dog AND cat", "dog cat"),
    ("dog or cat", "dog OR cat"),
    ("dog\u{3000}cat", "dog cat"),
    ("-dog", "-dog"),
    ("-(dog or cat)", "-(dog OR cat)"),
    ("( dog  or cat )", "(dog OR cat)"),
    ("(a)(b)", "(a) (b)"),
    ("a (b or (c -d))", "a (b OR (c -d))"),
    ("--a", "-\"-a\""),
    ("- a", "- a"),
    ("a -and", "a -\"and\""),
    // quotes
    ("\"dog cat\"", "\"dog cat\""),
    ("\"dog\"", "dog"),
    ("\"and\"", "\"and\""),
    ("\"OR\"", "\"OR\""),
    ("\"-dog\"", "\"-dog\""),
    ("\"(a)\"", "\"(a)\""),
    ("\"a\tb\"", "\"a\tb\""),
    ("deck:\"My Deck\"", "\"deck:My Deck\""),
    ("\"deck:My Deck\"", "\"deck:My Deck\""),
    ("front:\"a b\"", "\"front:a b\""),
    // escapes
    (r#"a\"b"#, r#"a\"b"#),
    (r"a\:b", r"a\:b"),
    (r"\(a\)", "\"(a)\""),
    (r"\-a", "\"-a\""),
    (r"a\*b", r"a\*b"),
    (r"a\_b", r"a\_b"),
    (r"a\\b", r"a\\b"),
    (r"a\\\:b", r"a\\\:b"),
    (r#""a\"b c""#, r#""a\"b c""#),
    // fields
    ("front:dog", "front:dog"),
    ("front:*dog*", "front:*dog*"),
    ("front:", "front:"),
    ("front:re:^d", "front:re:^d"),
    ("front:nc:uber", "front:nc:uber"),
    (r"front:re\:x", r"front:re\:x"),
    (r"a\:b:c", r"a\:b:c"),
    ("\"-front:x\"", "\"-front:x\""),
    // keywords
    ("Deck:x", "deck:x"),
    ("deck:Name::*", "deck:Name::*"),
    ("deck:filtered", "deck:filtered"),
    ("deck:", "deck:"),
    ("note:Basic", "note:Basic"),
    (
        "\"note:Basic (and reversed card)\"",
        "\"note:Basic (and reversed card)\"",
    ),
    ("card:1", "card:1"),
    ("card:0", "card:1"),
    ("card:Reverse", "card:Reverse"),
    ("tag:x", "tag:x"),
    ("tag:x::*", "tag:x::*"),
    ("tag:none", "tag:none"),
    ("tag:re:^a", "tag:re:^a"),
    (r"tag:re\:x", r"tag:re\:x"),
    ("is:NEW", "is:new"),
    ("is:learn", "is:learn"),
    ("is:buried-sibling", "is:buried-sibling"),
    ("flag:0", "flag:0"),
    ("flag:7", "flag:7"),
    ("prop:ivl>=10", "prop:ivl>=10"),
    ("prop:due=-1", "prop:due=-1"),
    ("prop:ease!=2.50", "prop:ease!=2.5"),
    ("PROP:Reps<3", "prop:reps<3"),
    ("prop:rated>-7:1", "prop:rated>-7:1"),
    ("prop:resched=0", "prop:resched=0"),
    ("prop:s>1e1", "prop:s>10"),
    ("prop:cdn:v>1.5", "prop:cdn:v>1.5"),
    ("prop:cds:src=web", "prop:cds:src=web"),
    ("added:0", "added:1"),
    ("added:+7", "added:7"),
    ("edited:3", "edited:3"),
    ("introduced:2", "introduced:2"),
    ("rated:2", "rated:2"),
    ("rated:2:1", "rated:2:1"),
    ("resched:4", "resched:4"),
    ("nid:1,2", "nid:1,2"),
    ("cid:1", "cid:1"),
    ("did:1,2", "did:1,2"),
    ("mid:9", "mid:9"),
    (r"re:\d+", r"re:\d+"),
    ("\"re:a b\"", "\"re:a b\""),
    ("nc:uber", "nc:uber"),
    ("w:dog", "w:dog"),
    ("sc:a", "sc:a"),
    (r"dupe:1,a\\b", r"dupe:1,a\\b"),
    ("\"dupe:1,a b\"", "\"dupe:1,a b\""),
    ("preset:Default", "preset:Default"),
    ("\"preset:My Preset\"", "\"preset:My Preset\""),
    ("has-cd:v", "has-cd:v"),
    // unicode
    ("über", "über"),
    ("\"日本 語\"", "\"日本 語\""),
];

#[test]
fn analysis_16_normalises_table() {
    for (input, expected) in NORMALISE_CASES {
        assert_eq!(norm(input), *expected, "normalising {input:?}");
    }
}

#[test]
fn analysis_16_round_trip_property_on_table() {
    for (input, _) in NORMALISE_CASES {
        assert_round_trip(input);
    }
}

/// Table-driven stand-in for a property test: every combination of a set of awkward atoms,
/// alone, negated, grouped and joined, must survive write → parse unchanged.
#[test]
fn analysis_16_round_trip_property_on_combinations() {
    let atoms = [
        "dog",
        "\"a b\"",
        r"a\:b",
        r"\-x",
        r"\(y\)",
        r#"q\"q"#,
        r"a\\b",
        "\"and\"",
        "deck:\"A B::C\"",
        r"tag:re\:x",
        "front:re:^ab$",
        "\"f g:nc:x y\"",
        "prop:cds:k=v",
        "dupe:1,x\\\\y",
        "\"\u{3000}x\"",
        "-\"-a\"",
    ];
    for a in atoms {
        assert_round_trip(a);
        assert_round_trip(&format!("-{a}"));
        assert_round_trip(&format!("({a})"));
        for b in atoms {
            assert_round_trip(&format!("{a} {b}"));
            assert_round_trip(&format!("{a} or -({b} {a})"));
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Errors carry a position and a reason

#[test]
fn analysis_16_error_positions_and_reasons() {
    let cases: &[(&str, &str, usize)] = &[
        ("and", "misplacedAnd", 0),
        ("a and", "misplacedAnd", 2),
        ("a or", "misplacedOr", 2),
        ("or a", "misplacedOr", 0),
        ("a or or b", "misplacedOr", 5),
        ("a ()", "emptyGroup", 2),
        ("a )", "unopenedGroup", 2),
        ("(a", "unclosedGroup", 0),
        ("x (a (b)", "unclosedGroup", 2),
        ("a \"\"", "emptyQuote", 2),
        ("front:dog \"abc def", "unclosedQuote", 10),
        ("deck:\"abc", "unclosedQuote", 5),
        ("\"abc\\", "unclosedQuote", 0),
        (":a", "missingKey", 0),
        ("dog \\:x :y", "missingKey", 8),
        (r"a\xb", "unknownEscape", 1),
        (r"ab\", "unknownEscape", 2),
        (r"ab\ c", "unknownEscape", 2),
        (r"deck:a\%", "unknownEscape", 6),
        ("nid:1,,2", "invalidIdList", 4),
        ("cid:x", "invalidIdList", 4),
        ("did:", "invalidIdList", 4),
        ("is:foo", "invalidState", 3),
        ("flag:8", "invalidFlag", 5),
        ("flag:x", "invalidFlag", 5),
        ("prop:foo>1", "invalidPropProperty", 5),
        ("prop:dx>1", "invalidPropProperty", 5),
        ("prop:ivl", "invalidPropOperator", 5),
        ("prop:ivl~1", "invalidPropOperator", 5),
        ("prop:ease>x", "invalidNumber", 5),
        ("prop:ease>inf", "invalidNumber", 5),
        ("prop:due>x", "invalidWholeNumber", 5),
        ("prop:ivl>-1", "invalidPositiveWholeNumber", 5),
        ("prop:rated>1", "invalidNegativeWholeNumber", 5),
        ("prop:rated>-1:5", "invalidAnswerButton", 5),
        ("added:x", "invalidPositiveWholeNumber", 6),
        ("added:-1", "invalidPositiveWholeNumber", 6),
        ("edited:", "invalidPositiveWholeNumber", 7),
        ("rated:x", "invalidPositiveWholeNumber", 6),
        ("rated:1:5", "invalidAnswerButton", 6),
        ("resched:x", "invalidPositiveWholeNumber", 8),
        ("mid:x", "invalidWholeNumber", 4),
        ("dupe:x,y", "invalidDupe", 5),
        ("dupe:1", "invalidDupe", 5),
        // Positions count characters, not bytes.
        ("über \"x", "unclosedQuote", 5),
    ];
    for (input, reason, position) in cases {
        let err = match normalize_search(input) {
            Ok(out) => panic!("{input:?} should fail, got {out:?}"),
            Err(err) => err,
        };
        assert_eq!(err.kind, AppErrorKind::SearchError, "{input:?}");
        let details = err.details.clone().unwrap_or_default();
        assert_eq!(details["reason"], json!(reason), "{input:?}: {err:?}");
        assert_eq!(details["position"], json!(position), "{input:?}: {err:?}");
        assert!(
            err.message.contains(&format!("position {position}")),
            "{input:?}: {}",
            err.message
        );
    }
}

#[test]
fn analysis_16_error_message_is_friendly() {
    let err = normalize_search("front:dog \"abc def").unwrap_err();
    assert_eq!(err.message, "Unclosed quote at position 10");
    assert_eq!(
        err.details,
        Some(json!({ "position": 10, "reason": "unclosedQuote" }))
    );
    let err = normalize_search("is:foo").unwrap_err();
    assert_eq!(err.details.unwrap()["provided"], json!("foo"));
}

#[test]
fn analysis_16_odd_inputs_never_panic() {
    let inputs = [
        "\\",
        "\"",
        "(",
        ")",
        "-",
        "--",
        "-(",
        ":",
        "::",
        "a:",
        "\"\\\"",
        "(\"",
        "-\"",
        "prop:",
        "prop:cdn:",
        "prop:cds:k",
        "rated:1:",
        "dupe:",
        "card:",
        "tag:re:",
        "re:",
        "))((",
        "\u{3000}",
        "a\u{3000}or\u{3000}b",
        "\"a\" \"",
        "deck:\"\"",
    ];
    for input in inputs {
        let _ = normalize_search(input);
        if let Ok(out) = normalize_search(input) {
            assert_eq!(norm(&out), out, "{input:?}");
        }
    }
}

// ---------------------------------------------------------------------------------------------
// build_search (contract)

#[test]
fn build_search_quotes_and_escapes_names() {
    let built = |terms: &[SearchTerm]| build_search(terms, SearchJoiner::And).unwrap();
    assert_eq!(built(&[SearchTerm::Deck("Default".into())]), "deck:Default");
    assert_eq!(
        built(&[SearchTerm::Deck("My Deck::Sub".into())]),
        "\"deck:My Deck::Sub\""
    );
    assert_eq!(
        built(&[SearchTerm::Deck("a*b_c\\d".into())]),
        r"deck:a\*b\_c\\d"
    );
    assert_eq!(
        built(&[SearchTerm::Deck("say \"hi\"".into())]),
        r#""deck:say \"hi\"""#
    );
    assert_eq!(built(&[SearchTerm::Deck("(x)".into())]), "\"deck:(x)\"");
    assert_eq!(built(&[SearchTerm::Tag("re:x".into())]), r"tag:re\:x");
    assert_eq!(built(&[SearchTerm::Tag("a::b_c".into())]), r"tag:a::b\_c");
    assert_eq!(
        built(&[SearchTerm::Notetype("Basic (and reversed card)".into())]),
        "\"note:Basic (and reversed card)\""
    );
    // The written names parse back to the literal (escaped) name.
    let out = built(&[SearchTerm::Deck("x *\"(y)".into())]);
    assert_eq!(
        parsed(&out),
        vec![s(SearchNode::Deck(r#"x \*"(y)"#.into()))]
    );
}

#[test]
fn build_search_terms_and_joiners() {
    let terms = [
        SearchTerm::Deck("Default".into()),
        SearchTerm::Flag(Flag::Red),
        SearchTerm::State(StateSearch::Learn),
        SearchTerm::AddedInDays(7),
        SearchTerm::RatedInDays(0),
        SearchTerm::Not(Box::new(SearchTerm::State(StateSearch::Suspended))),
    ];
    assert_eq!(
        build_search(&terms, SearchJoiner::And).unwrap(),
        "deck:Default flag:1 is:learn added:7 rated:1 -is:suspended"
    );
    assert_eq!(
        build_search(&terms[..2], SearchJoiner::Or).unwrap(),
        "deck:Default OR flag:1"
    );
    for (state, name) in [
        (StateSearch::New, "is:new"),
        (StateSearch::Review, "is:review"),
        (StateSearch::Due, "is:due"),
        (StateSearch::Buried, "is:buried"),
    ] {
        assert_eq!(
            build_search(&[SearchTerm::State(state)], SearchJoiner::And).unwrap(),
            name
        );
    }
}

#[test]
fn build_search_text_terms_are_grouped() {
    let terms = [
        SearchTerm::Text("a or b".into()),
        SearchTerm::Text("c".into()),
        SearchTerm::Not(Box::new(SearchTerm::Text("d e".into()))),
    ];
    assert_eq!(
        build_search(&terms, SearchJoiner::And).unwrap(),
        "(a OR b) c -(d e)"
    );
    assert_eq!(
        build_search(&terms, SearchJoiner::Or).unwrap(),
        "(a OR b) OR c OR -(d e)"
    );
    // Double negation keeps its meaning.
    let double = [SearchTerm::Not(Box::new(SearchTerm::Not(Box::new(
        SearchTerm::Text("x".into()),
    ))))];
    let out = build_search(&double, SearchJoiner::And).unwrap();
    assert_eq!(out, "-(-x)");
    assert_eq!(norm(&out), out);
}

#[test]
fn build_search_empty_and_errors() {
    assert_eq!(build_search(&[], SearchJoiner::And).unwrap(), "deck:*");
    assert_eq!(
        build_search(&[SearchTerm::Text(String::new())], SearchJoiner::And).unwrap(),
        "deck:*"
    );
    let err = build_search(&[SearchTerm::Text("(a".into())], SearchJoiner::And).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::SearchError);
    assert_eq!(err.details.unwrap()["reason"], json!("unclosedGroup"));
}

#[test]
fn build_search_output_is_normalised() {
    let terms = [
        SearchTerm::Deck("My Deck".into()),
        SearchTerm::Tag("t_1".into()),
        SearchTerm::Text("  front:x   or  -y ".into()),
    ];
    for joiner in [SearchJoiner::And, SearchJoiner::Or] {
        let out = build_search(&terms, joiner).unwrap();
        assert_eq!(norm(&out), out);
    }
}

/// A-I18N-DIGITS (owner): a number in a search may be typed in Arabic-Indic, Persian or Bengali
/// digits. It is the same search, and it is written back in Western digits.
#[test]
fn numeric_values_accept_local_digits() {
    let local = |western: &str, zero: u32| -> String {
        western
            .chars()
            .map(|c| match c.to_digit(10) {
                Some(d) => char::from_u32(zero + d).unwrap(),
                None => c,
            })
            .collect()
    };
    for western in [
        "card:2",
        "flag:3",
        "added:7",
        "edited:14",
        "introduced:30",
        "resched:5",
        "rated:7",
        "rated:7:2",
        "did:15,16",
        "mid:1234567890",
        "nid:12,34",
        "cid:56",
        "dupe:123,text",
        "prop:ivl>=10",
        "prop:due=-1",
        "prop:reps<25",
        "prop:lapses>3",
        "prop:ease!=2.5",
        "prop:pos<=100",
        "prop:s>21.5",
        "prop:d<0.3",
        "prop:r<0.9",
        "prop:rated=-1:3",
        "prop:resched=-2",
        "prop:cdn:key>1.5",
        "-(rated:1 or prop:ivl>4)",
    ] {
        for zero in ['٠', '۰', '০'] {
            let typed = local(western, u32::from(zero));
            assert_eq!(parsed(&typed), parsed(western), "{typed}");
            assert_eq!(norm(&typed), norm(western), "{typed}");
        }
    }
    // The Arabic decimal sign is the decimal point.
    for typed in ["prop:ease>٢٫٥", "prop:ease>۲٫۵", "prop:ease>2٫5"] {
        assert_eq!(parsed(typed), parsed("prop:ease>2.5"), "{typed}");
    }
    // Still checked as numbers.
    for bad in [
        "flag:٩",
        "rated:٧:٥",
        "added:-١",
        "nid:١,,٢",
        "prop:ivl>=٣x",
        "added:٢٫٥",
    ] {
        assert!(parse(bad).is_err(), "{bad}");
    }
}

/// Text stays exactly as typed: only numeric values are read as numbers.
#[test]
fn local_digits_in_text_are_not_changed() {
    for text in [
        "٢٥",
        "deck:২৫",
        "tag:۲۵",
        "note:٢٥",
        "front:٢٥",
        "re:٢٥",
        "prop:cds:key=٢٥",
        "dupe:1,٢٥",
    ] {
        let digits: String = text.chars().filter(|c| !c.is_ascii()).collect();
        assert!(norm(text).contains(&digits), "{text}");
    }
}
