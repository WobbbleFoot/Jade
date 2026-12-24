//! Image Occlusion notes (ANALYSIS §19). Coordinates are normalised 0–1.
//!
//! Owner: templates (P12.03a). Contract: master.

use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::cloze::image::{ImageClozeShape, parse_image_occlusions};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{DeckId, NoteId};
use crate::notes::Note;
use crate::notetype::{Notetype, StockNotetypeKind};
use crate::ops::{Op, OpOutput};
use crate::text::{media_filename, regex};

mod format;
#[cfg(test)]
mod tests;

use format::{occlusions_to_text, shape_from_cloze};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum OcclusionShape {
    Rect {
        left: f32,
        top: f32,
        width: f32,
        height: f32,
        /// Rotation as Anki writes it (`angle=` property, 1/10000 turn); absent = none.
        #[serde(default)]
        angle: Option<String>,
        /// CSS fill override (`fill=`); absent = default.
        #[serde(default)]
        fill: Option<String>,
    },
    Ellipse {
        left: f32,
        top: f32,
        rx: f32,
        ry: f32,
        #[serde(default)]
        angle: Option<String>,
        #[serde(default)]
        fill: Option<String>,
    },
    Polygon {
        points: Vec<(f32, f32)>,
        #[serde(default)]
        angle: Option<String>,
        #[serde(default)]
        fill: Option<String>,
    },
    Text {
        left: f32,
        top: f32,
        text: String,
        scale: f32,
        #[serde(default)]
        angle: Option<String>,
        /// Font size (`fs=`), normalised to the image height.
        #[serde(default)]
        fs: Option<f32>,
        #[serde(default)]
        fill: Option<String>,
    },
}

/// One cloze ordinal = a group of shapes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Occlusion {
    pub ordinal: u16,
    pub shapes: Vec<OcclusionShape>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ImageOcclusionNote {
    /// Media filename of the image.
    pub image: String,
    pub occlusions: Vec<Occlusion>,
    pub header: String,
    pub back_extra: String,
    pub tags: Vec<String>,
    /// "Hide all, guess one" (`oi=1`).
    pub occlude_inactive: bool,
}

impl Collection {
    /// Creates an IO note from an image already added to media.
    pub fn add_image_occlusion_note(
        &mut self,
        note: ImageOcclusionNote,
        deck_id: DeckId,
    ) -> Result<OpOutput<NoteId>> {
        self.transact(Op::AddNote, |col| {
            let notetype = col.image_occlusion_notetype()?;
            let mut stored = col.new_note(notetype.id)?;
            fill_note(&notetype, &mut stored, &note)?;
            stored.tags.clone_from(&note.tags);
            col.add_note_inner(&mut stored, deck_id)
        })
    }

    /// Parses an IO note back for editing.
    pub fn get_image_occlusion_note(&self, note_id: NoteId) -> Result<ImageOcclusionNote> {
        let note = self
            .get_note(note_id)?
            .ok_or_else(|| AppError::not_found(format!("note {note_id} not found")))?;
        let notetype = self.io_notetype_of(&note)?;
        let field = |tag| field_index(&notetype, tag).and_then(|i| note.fields.get(i));
        let (occlusions, occlude_inactive) =
            read_occlusions(field(TAG_OCCLUSION).map_or("", String::as_str));
        Ok(ImageOcclusionNote {
            image: field(TAG_IMAGE).map(|f| image_name(f)).unwrap_or_default(),
            occlusions,
            header: field(TAG_HEADER).cloned().unwrap_or_default(),
            back_extra: field(TAG_BACK_EXTRA).cloned().unwrap_or_default(),
            tags: note.tags.clone(),
            occlude_inactive,
        })
    }

    /// Saves edits to an IO note. A field whose value didn't change keeps its exact text. The tags
    /// stay as they are stored: the mask editor doesn't show them, and `note` holds them only as
    /// they were when it opened.
    pub fn update_image_occlusion_note(
        &mut self,
        note_id: NoteId,
        note: ImageOcclusionNote,
    ) -> Result<OpOutput<()>> {
        self.transact(Op::UpdateNote, |col| {
            let mut stored = col
                .get_note(note_id)?
                .ok_or_else(|| AppError::not_found(format!("note {note_id} not found")))?;
            let notetype = col.io_notetype_of(&stored)?;
            fill_note(&notetype, &mut stored, &note)?;
            col.update_note_inner(&mut stored)
        })
    }

    /// The collection's IO note type (lowest id with the stock kind); the stock one is added
    /// if none exists. Call inside `transact`.
    fn image_occlusion_notetype(&mut self) -> Result<Notetype> {
        let mut found: Option<Notetype> = None;
        for entry in self.get_notetype_names()? {
            if let Some(nt) = self.get_notetype(entry.id)?
                && nt.config.original_stock_kind == Some(StockNotetypeKind::ImageOcclusion)
                && found.as_ref().is_none_or(|f| nt.id.0 < f.id.0)
            {
                found = Some(nt);
            }
        }
        if let Some(nt) = found {
            return Ok(nt);
        }
        let mut nt = self.stock_notetype(StockNotetypeKind::ImageOcclusion)?;
        self.add_notetype_inner(&mut nt)?;
        Ok(nt)
    }

    fn io_notetype_of(&self, note: &Note) -> Result<Notetype> {
        let nt = self.get_notetype(note.notetype_id)?.ok_or_else(|| {
            AppError::not_found(format!("note type {} not found", note.notetype_id))
        })?;
        if nt.config.original_stock_kind != Some(StockNotetypeKind::ImageOcclusion) {
            return Err(AppError::invalid_input(format!(
                "note {} is not an image occlusion note",
                note.id
            )));
        }
        Ok(nt)
    }
}

/// Field roles (`NoteFieldConfig::tag`), as in Anki's `ImageOcclusionFieldIndexes`.
const TAG_OCCLUSION: u32 = 0;
const TAG_IMAGE: u32 = 1;
const TAG_HEADER: u32 = 2;
const TAG_BACK_EXTRA: u32 = 3;

/// Index of the field with role `tag`; falls back to the stock position.
fn field_index(nt: &Notetype, tag: u32) -> Option<usize> {
    nt.fields
        .iter()
        .position(|f| f.config.tag == Some(tag))
        .or_else(|| usize::try_from(tag).ok().filter(|&i| i < nt.fields.len()))
}

fn fill_note(nt: &Notetype, stored: &mut Note, note: &ImageOcclusionNote) -> Result<()> {
    if note.image.trim().is_empty() {
        return Err(AppError::invalid_input(
            "an image occlusion note needs an image",
        ));
    }
    if note.occlusions.iter().all(|o| o.shapes.is_empty()) {
        return Err(AppError::invalid_input(
            "an image occlusion note needs at least one shape",
        ));
    }
    if stored.fields.len() < nt.fields.len() {
        stored.fields.resize(nt.fields.len(), String::new());
    }
    let mut set = |tag, value: &dyn Fn(&str) -> Option<String>| {
        if let Some(i) = field_index(nt, tag)
            && let Some(value) = value(&stored.fields[i])
        {
            stored.fields[i] = value;
        }
    };
    // Anki writes the last shape without a `<br>`, a moved polygon with its old points and `oi`
    // per shape; only a change of the masks may rewrite that.
    set(TAG_OCCLUSION, &|current| {
        let (occlusions, occlude_inactive) = read_occlusions(current);
        (occlusions != note.occlusions || occlude_inactive != note.occlude_inactive)
            .then(|| occlusions_to_text(&note.occlusions, note.occlude_inactive))
    });
    set(TAG_IMAGE, &|current| {
        (image_name(current) != note.image).then(|| replace_image(current, &note.image))
    });
    set(TAG_HEADER, &|_| Some(note.header.clone()));
    set(TAG_BACK_EXTRA, &|_| Some(note.back_extra.clone()));
    Ok(())
}

/// The Occlusion field's shapes, and whether any has `oi=1`.
fn read_occlusions(field: &str) -> (Vec<Occlusion>, bool) {
    let mut occlude_inactive = false;
    let occlusions = parse_image_occlusions(field)
        .into_iter()
        .map(|(ordinal, shapes)| Occlusion {
            ordinal,
            shapes: shapes
                .iter()
                .filter_map(|s| {
                    occlude_inactive |= is_occlude_inactive(s);
                    shape_from_cloze(s)
                })
                .collect(),
        })
        .collect();
    (occlusions, occlude_inactive)
}

/// An `<img>` tag, attribute by attribute, up to its `src` value: 1 in double quotes, 2 in
/// single quotes, 3 bare.
static IMAGE_SRC: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r#"(?xi)
            <img
            (?: [\s/]+ [^\s=>/]+ (?: \s*=\s* (?: "[^"]*" | '[^']*' | [^\s"'>][^\s>]* ) )? )*?
            [\s/]+ src \s*=\s*
            (?: "([^"]*)" | '([^']*)' | ([^\s"'>][^\s>]*) )
        "#,
    )
});

/// The `src` of the picture an IO note is about: where it is in the field, its [`IMAGE_SRC`]
/// group and its media filename. The first picture in the media folder, else the first one (no name).
fn image_src(field: &str) -> Option<(Range<usize>, usize, Option<String>)> {
    let mut first = None;
    for caps in IMAGE_SRC.captures_iter(field) {
        let Some((group, src)) = (1..=3).find_map(|i| Some((i, caps.get(i)?))) else {
            continue;
        };
        let name = media_filename(src.as_str());
        let found = (src.range(), group, name);
        if found.2.is_some() {
            return Some(found);
        }
        first.get_or_insert(found);
    }
    first
}

/// The picture's media filename (decoded), or the trimmed field text if it has none.
fn image_name(field: &str) -> String {
    image_src(field)
        .and_then(|(_, _, name)| name)
        .unwrap_or_else(|| field.trim().to_owned())
}

/// The Image field with its picture replaced by `name`; everything else in it stays. A field
/// without a picture gets one in front, as Anki writes it.
fn replace_image(field: &str, name: &str) -> String {
    let escaped = name
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    match image_src(field) {
        Some((range, group, _)) => {
            let (quote, escaped) = match group {
                2 => ("", escaped.replace('\'', "&#39;")),
                3 => ("\"", escaped),
                _ => ("", escaped),
            };
            format!(
                "{}{quote}{escaped}{quote}{}",
                &field[..range.start],
                &field[range.end..]
            )
        }
        None => format!(r#"<img src="{escaped}">{field}"#),
    }
}

fn is_occlude_inactive(shape: &ImageClozeShape) -> bool {
    shape
        .properties
        .iter()
        .any(|(name, value)| name == "oi" && value == "1")
}
