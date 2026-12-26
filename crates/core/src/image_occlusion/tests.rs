//! Image Occlusion tests (P12.03a, ANALYSIS §19, §13).

use super::format::float_to_display;
use super::*;
use crate::cloze::image::{parse_image_cloze, parse_image_occlusions};
use crate::template::RenderOptions;
use crate::time::FixedClock;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap()
}

/// The Occlusion field of a new note with these shapes.
fn occlusions_to_text(occlusions: &[Occlusion], occlude_inactive: bool) -> String {
    let note = ImageOcclusionNote {
        occlusions: occlusions.to_vec(),
        occlude_inactive,
        ..Default::default()
    };
    save_occlusions("", &ImageOcclusionNote::default(), &note).unwrap_or_default()
}

fn sample(occlude_inactive: bool) -> ImageOcclusionNote {
    ImageOcclusionNote {
        image: "heart & lungs.png".into(),
        occlusions: vec![
            Occlusion {
                ordinal: 1,
                shapes: vec![
                    OcclusionShape::Rect {
                        left: 0.1,
                        top: 0.25,
                        width: 0.5,
                        height: 0.125,
                        angle: None,
                        fill: None,
                        raw: RawShape::default(),
                    },
                    OcclusionShape::Ellipse {
                        left: 0.2,
                        top: 0.3,
                        rx: 0.05,
                        ry: 0.0625,
                        angle: None,
                        fill: None,
                        raw: RawShape::default(),
                    },
                ],
            },
            Occlusion {
                ordinal: 2,
                shapes: vec![
                    OcclusionShape::Polygon {
                        points: vec![(0.5, 0.5), (0.75, 0.5), (0.625, 0.25)],
                        angle: None,
                        fill: None,
                        raw: RawShape::default(),
                    },
                    OcclusionShape::Text {
                        left: 0.4,
                        top: 0.9,
                        text: "a:b\\c".into(),
                        scale: 1.0,
                        angle: None,
                        fs: None,
                        fill: None,
                        raw: RawShape::default(),
                    },
                ],
            },
        ],
        header: "<b>Anatomy</b>".into(),
        back_extra: "see p. 4".into(),
        tags: vec!["anatomy".into()],
        occlude_inactive,
    }
}

#[test]
fn numbers_match_anki_float_to_display() {
    assert_eq!(float_to_display(0.0), ".0000");
    assert_eq!(float_to_display(0.5), ".5");
    assert_eq!(float_to_display(0.12345), ".1235");
    assert_eq!(float_to_display(1.0), "1.");
    assert_eq!(float_to_display(-0.5), "-0.5");
    assert_eq!(float_to_display(f32::NAN), ".0000");
}

#[test]
fn occlusion_text_golden() {
    let text = occlusions_to_text(&sample(true).occlusions, true);
    assert_eq!(
        text,
        "{{c1::image-occlusion:rect:left=.1:top=.25:width=.5:height=.125:oi=1}}<br>\
         {{c1::image-occlusion:ellipse:left=.2:top=.3:rx=.05:ry=.0625:oi=1}}<br>\
         {{c2::image-occlusion:polygon:left=.5:top=.25:points=.5,.5 .75,.5 .625,.25:oi=1}}<br>\
         {{c2::image-occlusion:text:left=.4:top=.9:text=a\\:b\\\\c:scale=1.:oi=1}}<br>"
    );
    let text = occlusions_to_text(&sample(false).occlusions, false);
    assert!(!text.contains("oi="));
}

#[test]
fn shapes_round_trip_through_text() {
    for oi in [true, false] {
        let note = sample(oi);
        let text = occlusions_to_text(&note.occlusions, oi);
        let parsed: Vec<Occlusion> = parse_image_occlusions(&text)
            .into_iter()
            .map(|(ordinal, shapes)| Occlusion {
                ordinal,
                shapes: shapes.iter().filter_map(shape_from_cloze).collect(),
            })
            .collect();
        assert_eq!(parsed, note.occlusions);
    }
    let unknown = parse_image_cloze("star:left=.1").unwrap();
    assert_eq!(shape_from_cloze(&unknown), None);
}

#[test]
fn add_get_update_round_trip() {
    let mut col = col();
    let id = col
        .add_image_occlusion_note(sample(true), crate::ids::DeckId(1))
        .unwrap()
        .output;
    assert_eq!(col.card_ids_of_note(id).unwrap().len(), 2);
    let loaded = col.get_image_occlusion_note(id).unwrap();
    assert_eq!(loaded, sample(true));

    let stored = col.get_note(id).unwrap().unwrap();
    assert_eq!(stored.fields[1], r#"<img src="heart &amp; lungs.png">"#);

    let mut edited = sample(false);
    edited.occlusions.push(Occlusion {
        ordinal: 3,
        shapes: vec![OcclusionShape::Rect {
            left: 0.0,
            top: 0.0,
            width: 0.1,
            height: 0.1,
            angle: None,
            fill: None,
            raw: RawShape::default(),
        }],
    });
    edited.header = "New".into();
    col.update_image_occlusion_note(id, edited.clone(), None)
        .unwrap();
    assert_eq!(col.get_image_occlusion_note(id).unwrap(), edited);
    // Generation is additive: the new ordinal gets a card.
    assert_eq!(col.card_ids_of_note(id).unwrap().len(), 3);
}

#[test]
fn invalid_input_is_rejected() {
    let mut col = col();
    let mut no_image = sample(true);
    no_image.image = " ".into();
    assert!(
        col.add_image_occlusion_note(no_image, crate::ids::DeckId(1))
            .is_err()
    );
    let mut no_shapes = sample(true);
    no_shapes.occlusions.clear();
    assert!(
        col.add_image_occlusion_note(no_shapes, crate::ids::DeckId(1))
            .is_err()
    );
}

#[test]
fn non_io_notes_are_rejected() {
    let mut col = col();
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let mut note = col.new_note(basic.id).unwrap();
    note.fields = vec!["q".into(), "a".into()];
    col.add_note(&mut note, crate::ids::DeckId(1)).unwrap();
    assert!(col.get_image_occlusion_note(note.id).is_err());
}

#[test]
fn stock_notetype_is_added_when_missing() {
    let mut col = col();
    col.remove_all_notetypes_for_test().unwrap();
    let id = col
        .add_image_occlusion_note(sample(true), crate::ids::DeckId(1))
        .unwrap()
        .output;
    assert_eq!(col.get_image_occlusion_note(id).unwrap(), sample(true));
}

#[test]
fn rendering_snapshot_has_frame_data_attributes() {
    let mut col = col();
    let id = col
        .add_image_occlusion_note(sample(true), crate::ids::DeckId(1))
        .unwrap()
        .output;
    let cards = col.card_ids_of_note(id).unwrap();
    let card = col.render_card(cards[0], RenderOptions::default()).unwrap();
    let q = &card.question_html;
    assert!(q.contains(
        r#"<div class="cloze" data-ordinal="1" data-shape="rect" data-left=".1" data-top=".25" data-width=".5" data-height=".125" data-occludeInactive="1" ></div>"#
    ), "{q}");
    assert!(q.contains(
        r#"<div class="cloze-inactive" data-ordinal="2" data-shape="text" data-left=".4" data-top=".9" data-text="a&#x3A;b&#x5C;c" data-scale="1." data-occludeInactive="1" ></div>"#
    ), "{q}");
    // Shown cards have encoded media paths (Anki `encode_iri_paths`, rslib/src/text.rs:546-600).
    assert!(q.contains(r#"<img src="heart%20&amp;%20lungs.png">"#));
    let a = &card.answer_html;
    assert!(
        a.contains(r#"<div class="cloze-highlight" data-ordinal="1" data-shape="ellipse""#),
        "{a}"
    );
    assert!(a.contains("see p. 4"));
}

/// Goldens produced by running the 26.09.4 editor bundle's own `ue` (floatToDisplay) in node.
#[test]
fn float_to_display_matches_anki_bundle_goldens() {
    let cases: [(f32, &str); 14] = [
        (0.0, ".0000"),
        (-0.0, ".0000"),
        (-0.25, "-0.25"),
        (0.0123, ".0123"),
        (-0.0123, "-0.0123"),
        (10.0, "10."),
        (100.0, "100."),
        (0.00001, "."),
        (-0.00001, "-0."),
        (0.99999, "1."),
        (-1.5, "-1.5"),
        (12.345679, "12.3457"),
        (0.1, ".1"),
        (0.3333333, ".3333"),
    ];
    for (n, want) in cases {
        assert_eq!(float_to_display(n), want, "{n}");
    }
}

#[test]
fn negative_and_fractional_shapes_golden() {
    let occ = vec![Occlusion {
        ordinal: 3,
        shapes: vec![
            OcclusionShape::Rect {
                left: -0.25,
                top: 0.0123,
                width: 1.5,
                height: 0.3333333,
                angle: None,
                fill: None,
                raw: RawShape::default(),
            },
            OcclusionShape::Polygon {
                points: vec![(-0.5, 0.2), (0.4, -0.1), (0.1, 0.9)],
                angle: None,
                fill: None,
                raw: RawShape::default(),
            },
        ],
    }];
    assert_eq!(
        occlusions_to_text(&occ, false),
        "{{c3::image-occlusion:rect:left=-0.25:top=.0123:width=1.5:height=.3333}}<br>\
         {{c3::image-occlusion:polygon:left=-0.5:top=-0.1:points=-0.5,.2 .4,-0.1 .1,.9}}<br>"
    );
}

/// Goldens from the 26.09.4 bundle's `toDataForCloze` property order:
/// left, top, [angle], shape-specific, [fill]; text: text, scale, [fs], [fill]; then `oi`.
#[test]
fn angle_fill_fs_written_in_anki_order_and_round_trip() {
    let occ = vec![Occlusion {
        ordinal: 1,
        shapes: vec![
            OcclusionShape::Rect {
                left: 0.1,
                top: 0.2,
                width: 0.3,
                height: 0.4,
                angle: Some("250".into()),
                fill: Some("#ff0000".into()),
                raw: RawShape::default(),
            },
            OcclusionShape::Ellipse {
                left: 0.5,
                top: 0.5,
                rx: 0.1,
                ry: 0.2,
                angle: Some("-1200".into()),
                fill: None,
                raw: RawShape::default(),
            },
            OcclusionShape::Polygon {
                points: vec![(0.1, 0.1), (0.2, 0.1), (0.2, 0.2)],
                angle: Some("9999".into()),
                fill: Some("rgb(1\\2:3)".into()),
                raw: RawShape::default(),
            },
            OcclusionShape::Text {
                left: 0.3,
                top: 0.4,
                text: "hi".into(),
                scale: 1.5,
                angle: Some("100".into()),
                fs: Some(0.05),
                fill: Some("blue".into()),
                raw: RawShape::default(),
            },
        ],
    }];
    let text = occlusions_to_text(&occ, true);
    assert_eq!(
        text,
        "{{c1::image-occlusion:rect:left=.1:top=.2:angle=250:width=.3:height=.4:fill=#ff0000:oi=1}}<br>\
         {{c1::image-occlusion:ellipse:left=.5:top=.5:angle=-1200:rx=.1:ry=.2:oi=1}}<br>\
         {{c1::image-occlusion:polygon:left=.1:top=.1:angle=9999:points=.1,.1 .2,.1 .2,.2:fill=rgb(1\\\\2\\:3):oi=1}}<br>\
         {{c1::image-occlusion:text:left=.3:top=.4:angle=100:text=hi:scale=1.5:fs=.05:fill=blue:oi=1}}<br>"
    );
    let parsed: Vec<Occlusion> = parse_image_occlusions(&text)
        .into_iter()
        .map(|(ordinal, shapes)| Occlusion {
            ordinal,
            shapes: shapes.iter().filter_map(shape_from_cloze).collect(),
        })
        .collect();
    assert_eq!(parsed, occ);
    // Writing what was read gives the same bytes.
    assert_eq!(occlusions_to_text(&parsed, true), text);
}

/// Anki leaves a polygon's points as they were when its group is moved and stores only the new
/// left/top (IO-PARITY; shapes/to-cloze.ts, review.ts `getPolygonOffset`): the shape is where
/// left/top say, so it is read there, and saving it doesn't move it.
#[test]
fn a_polygon_is_read_where_its_left_and_top_say() {
    let read = |text: &str| shape_from_cloze(&parse_image_cloze(text).unwrap()).unwrap();
    let stale = read("polygon:left=.6:top=.55:points=.1,.5 .3,.5 .3,.7:fill=#00ff00");
    let want = "{{c1::image-occlusion:polygon:left=.6:top=.55:points=.6,.55 .8,.55 .8,.75:fill=#00ff00}}<br>";
    let write = |shape: OcclusionShape| {
        let shapes = vec![shape];
        occlusions_to_text(&[Occlusion { ordinal: 1, shapes }], false)
    };
    assert_eq!(write(stale), want);
    let inner = want
        .trim_start_matches("{{c1::image-occlusion:")
        .trim_end_matches("}}<br>");
    assert_eq!(write(read(inner)), want);
    // Points that already lie at left/top are not touched, to the last bit.
    let OcclusionShape::Polygon { points, .. } =
        read("polygon:left=.1:top=.2:points=.3333,.2 .1,.7")
    else {
        panic!("a polygon")
    };
    assert_eq!(points, [(0.3333, 0.2), (0.1, 0.7)]);
}

/// The fields and tags of the notes in Anki's `io.apkg` and `io_shapes.apkg` (testkit
/// `fixtures/parity/packages/{io,io_shapes}.json`), with a comment added.
const ANKI_NOTES: [[&str; 5]; 2] = [
    [
        "{{c1::image-occlusion:rect:left=.125:top=.25:width=.25:height=.125:oi=1}}<br>\
         {{c1::image-occlusion:rect:left=.5:top=.5:width=.25:height=.125:oi=1}}<br>\
         {{c2::image-occlusion:ellipse:left=.5:top=.25:rx=.0625:ry=.125:oi=1}}",
        r#"<img src="heart.png">"#,
        "<b>Heart</b>",
        "see p. 4",
        "a <i>comment</i>",
    ],
    [
        "{{c1::image-occlusion:rect:left=.5:top=.1:angle=1250:width=.2:height=.1:oi=1}}<br>\
         {{c2::image-occlusion:ellipse:left=.1:top=.1:rx=.1:ry=.1:fill=#00ff00:oi=1}}<br>\
         {{c3::image-occlusion:polygon:left=.6:top=.6:points=.1,.5 .3,.5 .3,.7:oi=1}}<br>\
         {{c4::image-occlusion:rect:left=.1:top=.8:width=.1:height=.1}}<br>\
         {{c0::image-occlusion:text:left=.75:top=.1:text=Vein:scale=2.:fs=.05:oi=1}}<br>",
        r#"<img src="heart.png">"#,
        "<b>Heart</b>",
        "see p. 4",
        "a <i>comment</i>",
    ],
];

fn add_raw(col: &mut Collection, fields: [&str; 5]) -> NoteId {
    let nt = col
        .get_notetype_by_name("Image Occlusion")
        .unwrap()
        .unwrap();
    let mut note = col.new_note(nt.id).unwrap();
    note.fields = fields.map(str::to_owned).to_vec();
    note.tags = vec!["anatomy".into(), "Zoo::b".into()];
    col.add_note(&mut note, crate::ids::DeckId(1)).unwrap();
    note.id
}

fn with_image(image: &str) -> [&str; 5] {
    let mut fields = ANKI_NOTES[0];
    fields[1] = image;
    fields
}

/// Image fields as people have them. Anki's `update_image_occlusion_note` never writes this
/// field (rslib/src/image_occlusion/imagedata.rs:149-172).
const IMAGE_FIELDS: [&str; 8] = [
    r#"<img src="heart.png" style="max-width:60%"><div>Source: Gray's Anatomy</div>"#,
    r#"Fig. 1 <img alt="a > b" src='heart.png'><br><img src="detail.png">"#,
    r#"<img class=wide src=heart.png>&nbsp;caption"#,
    r#"<img data-src="big.png" alt="5" tall" title="no src='x'" src="heart.png" />"#,
    r#"<img src="https://example.com/heart.png?a=1&amp;b=2">"#,
    r#"<img src="https://example.com/x.png"><img src="heart.png">"#,
    r#"[sound:beat.mp3]<img src="heart.png">"#,
    "heart.png",
];

#[test]
fn a_new_note_writes_the_picture_as_anki_does() {
    let mut col = col();
    let mut note = sample(false);
    note.image = "Gray's heart.png".into();
    let id = col
        .add_image_occlusion_note(note, crate::ids::DeckId(1))
        .unwrap()
        .output;
    let stored = col.get_note(id).unwrap().unwrap();
    assert_eq!(stored.fields[1], r#"<img src="Gray's heart.png">"#);
}

#[test]
fn an_unchanged_save_leaves_the_raw_note_alone() {
    let mut col = col();
    for fields in ANKI_NOTES.into_iter().chain(IMAGE_FIELDS.map(with_image)) {
        let id = add_raw(&mut col, fields);
        let before = col.get_note(id).unwrap().unwrap();
        assert_eq!(before.fields, fields);
        let read = col.get_image_occlusion_note(id).unwrap();
        // Over IPC and back.
        let read = serde_json::from_str(&serde_json::to_string(&read).unwrap()).unwrap();
        col.update_image_occlusion_note(id, read, None).unwrap();
        assert_eq!(col.get_note(id).unwrap().unwrap(), before);
    }
}

#[test]
fn a_tag_added_while_the_masks_are_edited_stays() {
    let mut col = col();
    let id = add_raw(&mut col, ANKI_NOTES[0]);
    let mut note = col.get_image_occlusion_note(id).unwrap();
    let mut elsewhere = col.get_note(id).unwrap().unwrap();
    elsewhere.tags = vec!["added".into(), "Zoo::b".into()];
    col.update_note(&mut elsewhere).unwrap();
    note.occlusions.pop();
    col.update_image_occlusion_note(id, note.clone(), None)
        .unwrap();
    let after = col.get_note(id).unwrap().unwrap();
    assert_eq!(after.tags, ["added", "Zoo::b"]);
    assert_eq!(
        col.get_image_occlusion_note(id).unwrap().occlusions,
        note.occlusions
    );
}

#[test]
fn saving_masks_changes_only_the_occlusion_field() {
    let mut col = col();
    for image in IMAGE_FIELDS {
        let fields = with_image(image);
        let id = add_raw(&mut col, fields);
        let before = col.get_note(id).unwrap().unwrap();
        let mut note = col.get_image_occlusion_note(id).unwrap();
        note.occlusions.pop();
        col.update_image_occlusion_note(id, note, None).unwrap();
        let after = col.get_note(id).unwrap().unwrap();
        assert_ne!(after.fields[0], fields[0]);
        assert_eq!(after.fields[1..], fields[1..]);
        assert_eq!(after.tags, before.tags);
    }
}

#[test]
fn a_replaced_picture_keeps_the_rest_of_the_field() {
    let new = r#"a & "b" 'c'.png"#;
    let wanted = [
        r#"<img src="a &amp; &quot;b&quot; 'c'.png" style="max-width:60%"><div>Source: Gray's Anatomy</div>"#,
        r#"Fig. 1 <img alt="a > b" src='a &amp; &quot;b&quot; &#39;c&#39;.png'><br><img src="detail.png">"#,
        r#"<img class=wide src="a &amp; &quot;b&quot; 'c'.png">&nbsp;caption"#,
        r#"<img data-src="big.png" alt="5" tall" title="no src='x'" src="a &amp; &quot;b&quot; 'c'.png" />"#,
        r#"<img src="a &amp; &quot;b&quot; 'c'.png">"#,
        r#"<img src="https://example.com/x.png"><img src="a &amp; &quot;b&quot; 'c'.png">"#,
        r#"[sound:beat.mp3]<img src="a &amp; &quot;b&quot; 'c'.png">"#,
        r#"<img src="a &amp; &quot;b&quot; 'c'.png">heart.png"#,
    ];
    let mut col = col();
    for (image, wanted) in IMAGE_FIELDS.into_iter().zip(wanted) {
        let id = add_raw(&mut col, with_image(image));
        let mut note = col.get_image_occlusion_note(id).unwrap();
        note.image = new.into();
        col.update_image_occlusion_note(id, note, None).unwrap();
        assert_eq!(col.get_note(id).unwrap().unwrap().fields[1], wanted);
        assert_eq!(col.get_image_occlusion_note(id).unwrap().image, new);
    }
}

/// The picture shown in the editor is the field's first own picture.
#[test]
fn the_image_is_the_first_picture_in_the_media_folder() {
    let mut col = col();
    for image in IMAGE_FIELDS {
        let id = add_raw(&mut col, with_image(image));
        let read = col.get_image_occlusion_note(id).unwrap().image;
        if image.contains("https") && !image.contains("\"heart.png") {
            assert_eq!(read, image);
        } else {
            assert_eq!(read, "heart.png", "{image}");
        }
    }
}

/// An imported Occlusion field: a kind Jade doesn't know, a property it doesn't know, `oi` on some
/// shapes only, a shape in two groups, line ends and a note between the shapes.
const FOREIGN: [&str; 7] = [
    "{{c1::image-occlusion:rect:left=.10:top=.2:width=.25:height=.125:oi=1:lock=yes}}<br>\n",
    "{{c1::image-occlusion:star:left=.3:top=.3:r=.05:oi=1}}<br>",
    "{{c2::image-occlusion:ellipse:left=.5:top=.25:rx=.0625:ry=.125}}<br><!-- mine -->",
    "{{c3::image-occlusion:polygon:left=.6:top=.6:points=.1,.5 .3,.5 .3,.7:oi=1}}<br>",
    "{{c4,5::image-occlusion:rect:left=.7:top=.8:width=.1:height=.1}}<br>",
    "{{c0::image-occlusion:text:left=.75:top=.1:text=a\\:b:scale=2.:fs=.05:oi=1}}<br>",
    "{{c6::image-occlusion:arrow}}",
];

fn foreign(col: &mut Collection) -> NoteId {
    let field = FOREIGN.concat();
    add_raw(
        col,
        [&field, r#"<img src="heart.png">"#, "Heart", "p. 4", "c"],
    )
}

fn shapes(note: &mut ImageOcclusionNote, ordinal: u16) -> &mut Vec<OcclusionShape> {
    let group = note.occlusions.iter_mut().find(|o| o.ordinal == ordinal);
    &mut group.unwrap().shapes
}

fn move_right(shape: &mut OcclusionShape, by: f32) {
    match shape {
        OcclusionShape::Rect { left, .. }
        | OcclusionShape::Ellipse { left, .. }
        | OcclusionShape::Text { left, .. } => *left += by,
        OcclusionShape::Polygon { points, .. } => points.iter_mut().for_each(|p| p.0 += by),
    }
}

/// Reads the note over IPC, edits it, saves it and returns the Occlusion field.
fn edited(col: &mut Collection, id: NoteId, edit: &dyn Fn(&mut ImageOcclusionNote)) -> String {
    let base = col.get_image_occlusion_note(id).unwrap();
    let mut note: ImageOcclusionNote =
        serde_json::from_str(&serde_json::to_string(&base).unwrap()).unwrap();
    edit(&mut note);
    col.update_image_occlusion_note(id, note, Some(base))
        .unwrap();
    col.get_note(id).unwrap().unwrap().fields[0].clone()
}

fn with_parts(parts: &[(usize, &str)]) -> String {
    let mut out = FOREIGN;
    for &(i, part) in parts {
        out[i] = part;
    }
    out.concat()
}

type Edit<'a> = (&'a str, &'a dyn Fn(&mut ImageOcclusionNote), String);

#[test]
fn an_edit_changes_only_the_shape_it_is_about() {
    let moved =
        "{{c1::image-occlusion:rect:left=.15:top=.2:width=.25:height=.125:oi=1:lock=yes}}<br>\n";
    let cases: [Edit; 9] = [
        (
            "moved: its own oi and an unknown property stay",
            &|n| move_right(&mut shapes(n, 1)[0], 0.05),
            with_parts(&[(0, moved)]),
        ),
        (
            "one without oi gets none",
            &|n| move_right(&mut shapes(n, 2)[0], 0.1),
            with_parts(&[(
                2,
                "{{c2::image-occlusion:ellipse:left=.6:top=.25:rx=.0625:ry=.125}}<br><!-- mine -->",
            )]),
        ),
        (
            "deleted",
            &|n| shapes(n, 2).clear(),
            with_parts(&[(2, "<!-- mine -->")]),
        ),
        (
            "one deleted and its neighbour moved: no oi goes over",
            &|n| {
                shapes(n, 1).clear();
                move_right(&mut shapes(n, 2)[0], 0.1);
            },
            with_parts(&[
                (0, "\n"),
                (
                    2,
                    "{{c2::image-occlusion:ellipse:left=.6:top=.25:rx=.0625:ry=.125}}<br><!-- mine -->",
                ),
            ]),
        ),
        (
            "moved to another group",
            &|n| {
                let shape = shapes(n, 1).remove(0);
                shapes(n, 2).push(shape);
            },
            with_parts(&[(
                0,
                "{{c2::image-occlusion:rect:left=.10:top=.2:width=.25:height=.125:oi=1:lock=yes}}<br>\n",
            )]),
        ),
        (
            "one of the two groups of a shape",
            &|n| move_right(&mut shapes(n, 5)[0], 0.1),
            with_parts(&[(
                4,
                "{{c4::image-occlusion:rect:left=.7:top=.8:width=.1:height=.1}}<br>\
                 {{c5::image-occlusion:rect:left=.8:top=.8:width=.1:height=.1}}<br>",
            )]),
        ),
        (
            "a label's text",
            &|n| {
                if let OcclusionShape::Text { text, .. } = &mut shapes(n, 0)[0] {
                    *text = "c:d".into();
                }
            },
            with_parts(&[(
                5,
                "{{c0::image-occlusion:text:left=.75:top=.1:text=c\\:d:scale=2.:fs=.05:oi=1}}<br>",
            )]),
        ),
        (
            "a new shape goes last, in the note's mode",
            &|n| {
                let mut new = shapes(n, 2)[0].clone();
                *new.raw_mut() = RawShape::default();
                n.occlusions.push(Occlusion {
                    ordinal: 7,
                    shapes: vec![new],
                });
            },
            FOREIGN.concat()
                + "<br>{{c7::image-occlusion:ellipse:left=.5:top=.25:rx=.0625:ry=.125:oi=1}}<br>",
        ),
        (
            "the mode, on every shape Jade knows",
            &|n| n.occlude_inactive = false,
            {
                let mut parts = FOREIGN.map(|p| p.replace(":oi=1", ""));
                parts[1] = FOREIGN[1].into();
                parts.concat()
            },
        ),
    ];
    for (name, edit, wanted) in cases {
        let mut col = col();
        let id = foreign(&mut col);
        let before = col.get_note(id).unwrap().unwrap();
        assert_eq!(edited(&mut col, id, edit), wanted, "{name}");
        let after = col.get_note(id).unwrap().unwrap();
        assert_eq!(after.fields[1..], before.fields[1..], "{name}");
        // What is read back is what was sent, the mode too.
        let read = col.get_image_occlusion_note(id).unwrap();
        assert_eq!(
            read.occlude_inactive,
            name != "the mode, on every shape Jade knows",
            "{name}"
        );
    }
}

/// `raw` comes from the page: it is used only if it is the text of one shape.
#[test]
fn a_raw_text_never_ends_its_cloze_early() {
    let mut col = col();
    let id = foreign(&mut col);
    let mut plain = 0;
    for raw in [
        "rect:left=.1}}<b>x</b>{{c9::y",
        "rect:left=.1}}",
        "rect:left=.1{{c9::y}}",
        "{{c9::rect:left=.1",
    ] {
        let field = edited(&mut col, id, &|n| {
            n.occlusions.push(Occlusion {
                ordinal: 9,
                shapes: vec![OcclusionShape::Rect {
                    left: 0.1,
                    top: 0.1,
                    width: 0.1,
                    height: 0.1,
                    angle: None,
                    fill: None,
                    raw: RawShape(Some(raw.into())),
                }],
            });
        });
        plain += 1;
        let mask = "{{c9::image-occlusion:rect:left=.1:top=.1:width=.1:height=.1:oi=1}}<br>";
        assert_eq!(
            field,
            format!("{}<br>{}", FOREIGN.concat(), mask.repeat(plain))
        );
    }
    // A closing mark inside a formula ends nothing: such a label is found and edited.
    let label =
        r"{{c0::image-occlusion:text:left=.1:top=.1:text=\\(\\frac{a}{\\sqrt{2}}\\):scale=1}}";
    let id = add_raw(&mut col, [label, r#"<img src="a.png">"#, "", "", ""]);
    let field = edited(&mut col, id, &|n| move_right(&mut shapes(n, 0)[0], 0.1));
    assert_eq!(field, label.replace("left=.1", "left=.2"));
}

#[test]
fn a_moved_polygon_is_written_where_it_was_drawn() {
    let mut col = col();
    let id = foreign(&mut col);
    // Its stored points lag behind its left/top; the editor shows it at left/top.
    let field = edited(&mut col, id, &|n| move_right(&mut shapes(n, 3)[0], 0.1));
    let polygon =
        "{{c3::image-occlusion:polygon:left=.7:top=.6:points=.7,.6 .9,.6 .9,.8:oi=1}}<br>";
    assert_eq!(field, with_parts(&[(3, polygon)]));
}

#[test]
fn a_save_goes_on_top_of_another_windows_change() {
    let mut col = col();
    let id = foreign(&mut col);
    let base = col.get_image_occlusion_note(id).unwrap();
    // Another window: one shape moved, one deleted, one added; header, picture and tags changed.
    let mut theirs = base.clone();
    move_right(&mut shapes(&mut theirs, 1)[0], 0.05);
    shapes(&mut theirs, 2).clear();
    theirs.occlusions.push(Occlusion {
        ordinal: 8,
        shapes: vec![OcclusionShape::Rect {
            left: 0.4,
            top: 0.4,
            width: 0.1,
            height: 0.1,
            angle: None,
            fill: None,
            raw: RawShape::default(),
        }],
    });
    (theirs.header, theirs.image) = ("theirs".into(), "lungs.png".into());
    col.update_image_occlusion_note(id, theirs.clone(), Some(base.clone()))
        .unwrap();
    // This window, opened before that: the label moved, the back text changed.
    let mut mine = base.clone();
    move_right(&mut shapes(&mut mine, 0)[0], 0.05);
    mine.back_extra = "mine".into();
    col.update_image_occlusion_note(id, mine, Some(base.clone()))
        .unwrap();

    let stored = col.get_note(id).unwrap().unwrap();
    assert!(stored.fields[0].contains("text:left=.8:top=.1:"));
    assert!(stored.fields[0].contains("rect:left=.15:top=.2:"));
    assert!(!stored.fields[0].contains("ellipse"));
    assert!(stored.fields[0].contains(FOREIGN[1]));
    assert!(stored.fields[0].contains("{{c8::image-occlusion:rect:left=.4:"));
    assert_eq!(
        stored.fields[1..4],
        [r#"<img src="lungs.png">"#, "theirs", "mine"]
    );

    // A shape both moved: neither is lost, and one deleted there comes back as edited here.
    let mut mine = base.clone();
    move_right(&mut shapes(&mut mine, 2)[0], 0.1);
    col.update_image_occlusion_note(id, mine, Some(base))
        .unwrap();
    let field = col.get_note(id).unwrap().unwrap().fields[0].clone();
    assert!(field.contains("ellipse:left=.6:"));
}

/// The first `n` stock fields; `roles` replaces their roles.
fn with_fields(col: &mut Collection, n: usize, roles: &[(usize, Option<u32>)]) -> NoteId {
    let mut nt = col
        .get_notetype_by_name("Image Occlusion")
        .unwrap()
        .unwrap();
    for (field, role) in roles {
        nt.fields[*field].config.tag = *role;
    }
    for field in &mut nt.fields {
        field.config.prevent_deletion = false;
    }
    nt.fields.truncate(n);
    col.update_notetype(nt.clone()).unwrap();
    let mut note = col.new_note(nt.id).unwrap();
    note.fields = [
        "{{c1::image-occlusion:rect:left=.1:top=.1:width=.1:height=.1}}",
        "a.png",
        "h",
        "b",
        "c",
    ][..n]
        .iter()
        .map(|&f| f.to_owned())
        .collect();
    col.add_note(&mut note, crate::ids::DeckId(1)).unwrap();
    note.id
}

/// Anki `get_io_field_indexes` (rslib/src/image_occlusion/imagedata.rs:187-201): all four roles, or
/// the first four fields, never a mix.
#[test]
fn field_roles_count_only_together() {
    // Header's role moved to Comments (4), and Image has none: the first four fields.
    let mut c = col();
    let id = with_fields(&mut c, 5, &[(1, None), (2, None), (4, Some(2))]);
    let read = c.get_image_occlusion_note(id).unwrap();
    assert_eq!(
        (&*read.image, &*read.header, &*read.back_extra),
        ("a.png", "h", "b")
    );
    // All four are there: they count, wherever they are.
    let mut c = col();
    let id = with_fields(&mut c, 5, &[(2, Some(9)), (4, Some(2))]);
    assert_eq!(c.get_image_occlusion_note(id).unwrap().header, "c");
    // Three fields can't hold a note.
    let mut c = col();
    let id = with_fields(&mut c, 3, &[(1, None)]);
    let read = c.get_image_occlusion_note(id).unwrap_err();
    assert_eq!(read.details.unwrap()["reason"], "occlusionFields");
    let save = c.update_image_occlusion_note(id, sample(true), None);
    assert_eq!(
        save.unwrap_err().details.unwrap()["reason"],
        "occlusionFields"
    );
}

/// Two masks: the second window's, and what is asked of the save of the first.
#[test]
fn a_mask_added_in_another_window_stays() {
    const C1: &str = "{{c1::image-occlusion:rect:left=.1:top=.1:width=.1:height=.1:oi=1}}<br>";
    const C2: &str = "{{c2::image-occlusion:rect:left=.5:top=.5:width=.1:height=.1:oi=1}}<br>";
    let image = r#"<img src="a.png">"#;
    let c1 = |left: &str| C1.replace("left=.1", left);
    // They added c2; here c1 was moved.
    let mut col = col();
    let id = add_raw(&mut col, [C1, image, "", "", ""]);
    let sheet = col.get_image_occlusion_note(id).unwrap();
    let save = |col: &mut Collection, theirs: &str| {
        let mut elsewhere = col.get_note(id).unwrap().unwrap();
        elsewhere.fields[0] = theirs.into();
        col.update_note(&mut elsewhere).unwrap();
        let mut mine = sheet.clone();
        move_right(&mut shapes(&mut mine, 1)[0], 0.1);
        col.update_image_occlusion_note(id, mine, Some(sheet.clone()))
            .unwrap();
        col.get_note(id).unwrap().unwrap().fields[0].clone()
    };
    let field = save(&mut col, &format!("{C1}{C2}"));
    assert_eq!(field, format!("{}{C2}", c1("left=.2")));
    // They also moved c1: neither place is lost.
    let theirs = format!("{}{C2}", c1("left=.7"));
    let field = save(&mut col, &theirs);
    assert_eq!(field, format!("{theirs}{}", c1("left=.2")));
}

#[test]
fn two_masks_with_the_same_text_are_two() {
    let mask = "{{c1::image-occlusion:rect:left=.1:top=.1:width=.1:height=.1}}<br>";
    let moved = mask.replace("left=.1", "left=.3");
    for (edit, wanted) in [
        (
            &(|n: &mut ImageOcclusionNote| move_right(&mut shapes(n, 1)[1], 0.2))
                as &dyn Fn(&mut ImageOcclusionNote),
            format!("{mask}{moved}"),
        ),
        (&|n| drop(shapes(n, 1).remove(0)), mask.to_owned()),
        (
            &|n| {
                shapes(n, 1).remove(0);
                move_right(&mut shapes(n, 1)[0], 0.2);
            },
            moved.clone(),
        ),
    ] {
        let mut col = col();
        let id = add_raw(
            &mut col,
            [&mask.repeat(2), r#"<img src="a.png">"#, "", "", ""],
        );
        assert_eq!(edited(&mut col, id, edit), wanted);
    }
}

/// A caller that drops `raw` can't say which shape it edited: the old one goes, the new one comes.
#[test]
fn an_edited_mask_without_its_text_replaces_the_old_one() {
    let mut col = col();
    let id = foreign(&mut col);
    let field = edited(&mut col, id, &|n| {
        let shape = &mut shapes(n, 2)[0];
        *shape.raw_mut() = RawShape::default();
        move_right(shape, 0.1);
    });
    let mask = "<br>{{c2::image-occlusion:ellipse:left=.6:top=.25:rx=.0625:ry=.125:oi=1}}<br>";
    assert_eq!(field, with_parts(&[(2, "<!-- mine -->")]) + mask);
}

/// Hide all or hide one is about the masks Jade can change; a hidden one can't hold it back.
#[test]
fn the_mode_and_the_groups_with_a_shape_of_another_kind() {
    let rect = "{{c1::image-occlusion:rect:left=.1:top=.1:width=.1:height=.1:oi=1}}<br>";
    let star = "{{c4::image-occlusion:star:left=.3:oi=1}}";
    let image = r#"<img src="a.png">"#;
    let mut col = col();
    let id = add_raw(&mut col, [&format!("{rect}{star}"), image, "", "", ""]);
    let field = edited(&mut col, id, &|n| n.occlude_inactive = false);
    assert_eq!(field, format!("{}{star}", rect.replace(":oi=1", "")));
    let read = col.get_image_occlusion_note(id).unwrap();
    assert!(!read.occlude_inactive);
    // The star isn't shown, but its group is taken.
    let groups: Vec<_> = read
        .occlusions
        .iter()
        .map(|o| (o.ordinal, o.shapes.len()))
        .collect();
    assert_eq!(groups, [(1, 1), (4, 0)]);
    // Nothing else to go by.
    let id = add_raw(&mut col, [star, image, "", "", ""]);
    assert!(col.get_image_occlusion_note(id).unwrap().occlude_inactive);
}

/// Nothing after an empty value is read, so nothing is written there.
#[test]
fn an_empty_last_value_stays_last() {
    let mask = "{{c1::image-occlusion:text:left=.1:top=.1:text=a:scale=1:fill=}}<br>";
    let mut col = col();
    let id = add_raw(&mut col, [mask, r#"<img src="a.png">"#, "", "", ""]);
    let field = edited(&mut col, id, &|n| {
        n.occlude_inactive = true;
        if let OcclusionShape::Text { fs, .. } = &mut shapes(n, 1)[0] {
            *fs = Some(0.1);
        }
    });
    assert_eq!(field, mask.replace(":fill=", ":fs=.1:oi=1:fill="));
    // A label emptied here keeps what stands behind it.
    edited(&mut col, id, &|n| {
        if let OcclusionShape::Text { text, .. } = &mut shapes(n, 1)[0] {
            text.clear();
        }
    });
    let mut read = col.get_image_occlusion_note(id).unwrap();
    assert!(read.occlude_inactive);
    let OcclusionShape::Text { text, fs, .. } = &shapes(&mut read, 1)[0] else {
        panic!("a label")
    };
    assert_eq!((text.as_str(), *fs), ("", Some(0.1)));
}

const RECT: &str = "{{c1::image-occlusion:rect:left=.1:top=.1:width=.1:height=.1:oi=1}}<br>";

/// A sheet opened on `field` is edited and saved after another window made the field `theirs`.
fn both_sides(field: &str, theirs: &str, edit: &dyn Fn(&mut ImageOcclusionNote)) -> String {
    let mut col = col();
    let id = add_raw(&mut col, [field, r#"<img src="a.png">"#, "", "", ""]);
    let sheet = col.get_image_occlusion_note(id).unwrap();
    let mut elsewhere = col.get_note(id).unwrap().unwrap();
    elsewhere.fields[0] = theirs.into();
    col.update_note(&mut elsewhere).unwrap();
    let mut mine = sheet.clone();
    edit(&mut mine);
    col.update_image_occlusion_note(id, mine, Some(sheet))
        .unwrap();
    col.get_note(id).unwrap().unwrap().fields[0].clone()
}

#[test]
fn a_mask_whose_text_changed_meanwhile_is_still_that_mask() {
    let c2 = RECT.replace("{{c1", "{{c2").replace("left=.1", "left=.5");
    let field = format!("{RECT}{c2}");
    let moved = |text: &str| text.replacen("left=.1", "left=.2", 1);
    let shift: &dyn Fn(&mut ImageOcclusionNote) = &|n| move_right(&mut shapes(n, 1)[0], 0.1);
    let delete: &dyn Fn(&mut ImageOcclusionNote) = &|n| shapes(n, 1).clear();
    // The mode was changed there, and it stays; not if it was changed here too.
    let one = field.replace(":oi=1", "");
    assert_eq!(both_sides(&field, &one, shift), moved(&one));
    assert_eq!(both_sides(&field, &one, delete), c2.replace(":oi=1", ""));
    // Another spelling of the same place.
    let spelled = field.replacen("left=.1", "left=0.10", 1);
    assert_eq!(both_sides(&field, &spelled, delete), c2);
    assert_eq!(both_sides(&field, &spelled, shift), moved(&field));
    // Another group: the edit goes there.
    let regrouped = field.replacen("{{c1", "{{c3", 1);
    assert_eq!(both_sides(&field, &regrouped, shift), moved(&regrouped));
    assert_eq!(both_sides(&field, &regrouped, delete), c2);
    // The same change on both sides is one change.
    assert_eq!(both_sides(&field, &moved(&field), shift), moved(&field));
    // Moved there and deleted here: it stays, as no one knows which is meant.
    let theirs = field.replacen("left=.1", "left=.7", 1);
    assert_eq!(both_sides(&field, &theirs, delete), theirs);
    // An edit never takes a mask that was left alone here and looks the same.
    let twins = format!("{RECT}{}", RECT.replace(":oi=1", ""));
    let gone = RECT.replace(":oi=1", "");
    assert_eq!(
        both_sides(&twins, &gone, shift),
        format!("{gone}{}", moved(RECT))
    );
}

#[test]
fn new_masks_on_both_sides_get_cards_of_their_own() {
    let theirs = format!(
        "{RECT}{}",
        RECT.replace("{{c1", "{{c2").replace("left=.1", "left=.5")
    );
    let field = both_sides(RECT, &theirs, &|n| {
        let new = |left| {
            let mut shape = shapes(&mut n.clone(), 1)[0].clone();
            *shape.raw_mut() = RawShape::default();
            move_right(&mut shape, left);
            shape
        };
        let group = |ordinal, shapes| Occlusion { ordinal, shapes };
        let added = [group(2, vec![new(0.6), new(0.7)]), group(3, vec![new(0.8)])];
        n.occlusions.extend(added);
    });
    let at = |ordinal: &str, left: &str| {
        RECT.replace("{{c1", ordinal)
            .replace("left=.1", &format!("left={left}"))
    };
    let mine = at("{{c4", ".7") + &at("{{c4", ".8") + &at("{{c3", ".9");
    assert_eq!(field, theirs + &mine);
}

/// JSON has no NaN: it arrives as null, and a base with one could never be sent back.
#[test]
fn a_number_that_is_none_reads_as_zero() {
    let mask = "{{c1::image-occlusion:rect:left=NaN:top=.1:width=inf:height=.1}}<br>\
                {{c2::image-occlusion:polygon:left=.1:top=.1:points=.1,.1 -inf,1e99 .3,.3}}<br>\
                {{c0::image-occlusion:text:left=.1:top=.1:text=a:scale=1:fs=NaN}}<br>";
    let mut col = col();
    let id = add_raw(&mut col, [mask, r#"<img src="a.png">"#, "", "", ""]);
    let json = serde_json::to_string(&col.get_image_occlusion_note(id).unwrap()).unwrap();
    assert!(!json.contains("null,\"top") && !json.contains("[null") && !json.contains("fs\":null"));
    let read = || serde_json::from_str::<ImageOcclusionNote>(&json).unwrap();
    let mut note = read();
    move_right(&mut shapes(&mut note, 1)[0], 0.2);
    col.update_image_occlusion_note(id, note, Some(read()))
        .unwrap();
    let field = col.get_note(id).unwrap().unwrap().fields[0].clone();
    assert_eq!(field, mask.replacen("left=NaN", "left=.2", 1));
}
