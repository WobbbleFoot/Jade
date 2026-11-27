//! Stock note type tests (P02.06, ANALYSIS §11.4).

use super::stock::{ALL_STOCK_KINDS, STOCK_CSS, stock_notetype};
use super::*;
use crate::template::ParsedTemplate;
use crate::time::FixedClock;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap()
}

fn names(nt: &Notetype) -> Vec<&str> {
    nt.fields.iter().map(|f| f.name.as_str()).collect()
}

#[test]
fn new_collection_contains_the_six_stock_types() {
    let col = col();
    let mut kinds = Vec::new();
    for entry in col.get_notetype_names().unwrap() {
        let nt = col.get_notetype(entry.id).unwrap().unwrap();
        kinds.push(nt.config.original_stock_kind.unwrap());
    }
    assert_eq!(kinds.len(), 6);
    for kind in ALL_STOCK_KINDS {
        assert!(kinds.contains(&kind), "{kind:?} missing");
    }
    let names: Vec<String> = col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .map(|n| n.name)
        .collect();
    assert_eq!(
        names,
        [
            "Basic",
            "Basic (and reversed card)",
            "Basic (optional reversed card)",
            "Basic (type in the answer)",
            "Cloze",
            "Image Occlusion"
        ]
    );
}

#[test]
fn stock_templates_parse_without_errors() {
    for kind in ALL_STOCK_KINDS {
        let nt = stock_notetype(kind);
        assert!(!nt.templates.is_empty());
        for t in &nt.templates {
            ParsedTemplate::from_text(&t.config.q_format)
                .unwrap_or_else(|e| panic!("{kind:?} {} front: {e:?}", t.name));
            ParsedTemplate::from_text(&t.config.a_format)
                .unwrap_or_else(|e| panic!("{kind:?} {} back: {e:?}", t.name));
        }
    }
}

#[test]
fn field_and_template_structure_matches_anki() {
    use StockNotetypeKind as K;
    let basic = stock_notetype(K::Basic);
    assert_eq!(names(&basic), ["Front", "Back"]);
    assert_eq!(basic.templates[0].config.q_format, "{{Front}}");
    assert_eq!(
        basic.templates[0].config.a_format,
        "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}"
    );

    let rev = stock_notetype(K::BasicAndReversed);
    assert_eq!(rev.templates.len(), 2);
    assert_eq!(rev.templates[1].config.q_format, "{{Back}}");

    let opt = stock_notetype(K::BasicOptionalReversed);
    assert_eq!(names(&opt), ["Front", "Back", "Add Reverse"]);
    assert_eq!(
        opt.templates[1].config.q_format,
        "{{#Add Reverse}}{{Back}}{{/Add Reverse}}"
    );

    let typing = stock_notetype(K::BasicTyping);
    assert!(
        typing.templates[0]
            .config
            .q_format
            .contains("{{type:Back}}")
    );

    let cloze = stock_notetype(K::Cloze);
    assert!(cloze.is_cloze());
    assert_eq!(names(&cloze), ["Text", "Back Extra"]);
    assert_eq!(cloze.templates[0].config.q_format, "{{cloze:Text}}");

    let io = stock_notetype(K::ImageOcclusion);
    assert!(io.is_cloze());
    assert_eq!(
        names(&io),
        ["Occlusion", "Image", "Header", "Back Extra", "Comments"]
    );
    let tags: Vec<_> = io.fields.iter().map(|f| f.config.tag).collect();
    assert_eq!(tags, [Some(0), Some(1), Some(2), Some(3), Some(4)]);
    assert!(
        io.templates[0]
            .config
            .q_format
            .contains("{{cloze:Occlusion}}")
    );
}

#[test]
fn stock_notetype_api_returns_unsaved_copy() {
    let col = col();
    let nt = col.stock_notetype(StockNotetypeKind::Cloze).unwrap();
    assert_eq!(nt.id.0, 0);
    assert_eq!(
        nt.config.original_stock_kind,
        Some(StockNotetypeKind::Cloze)
    );
}

#[test]
fn css_has_required_rules_and_low_specificity() {
    for needle in [
        "font-size: 22px",
        "line-height: 1.5",
        "text-align: center",
        "max-width",
        ".nightMode",
        ".cloze {",
        "font-weight: 600",
        "hr#answer",
        "img {",
    ] {
        assert!(STOCK_CSS.contains(needle), "missing {needle}");
    }
    assert!(!STOCK_CSS.contains("!important"));
    let io = stock_notetype(StockNotetypeKind::ImageOcclusion);
    assert!(io.config.css.starts_with(STOCK_CSS));
}

#[test]
fn reopening_a_collection_does_not_duplicate_stock_types() {
    let dir = std::env::temp_dir().join(format!("athena-stock-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("collection.anki2");
    let _ = std::fs::remove_file(&path);
    {
        let col = crate::collection::CollectionBuilder::new(&path)
            .build()
            .unwrap();
        assert_eq!(col.get_notetype_names().unwrap().len(), 6);
    }
    let col = crate::collection::CollectionBuilder::new(&path)
        .build()
        .unwrap();
    assert_eq!(col.get_notetype_names().unwrap().len(), 6);
    drop(col);
    let _ = std::fs::remove_dir_all(&dir);
}
