//! Image Occlusion notes (ANALYSIS §19). Coordinates are normalised 0–1.
//!
//! Owner: templates (P12.03a). Contract: master.

use serde::{Deserialize, Serialize};

use crate::cloze::image::{ImageClozeShape, parse_image_occlusions};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{DeckId, NoteId};
use crate::notes::Note;
use crate::notetype::{Notetype, StockNotetypeKind};
use crate::ops::{Op, OpOutput};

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
        let occlusion_text = field(TAG_OCCLUSION).map_or("", String::as_str);
        let mut occlude_inactive = false;
        let occlusions = parse_image_occlusions(occlusion_text)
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
        Ok(ImageOcclusionNote {
            image: field(TAG_IMAGE).map(|f| image_name(f)).unwrap_or_default(),
            occlusions,
            header: field(TAG_HEADER).cloned().unwrap_or_default(),
            back_extra: field(TAG_BACK_EXTRA).cloned().unwrap_or_default(),
            tags: note.tags.clone(),
            occlude_inactive,
        })
    }

    /// Saves edits to an IO note.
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
    let mut set = |tag, value: String| {
        if let Some(i) = field_index(nt, tag) {
            stored.fields[i] = value;
        }
    };
    set(
        TAG_OCCLUSION,
        occlusions_to_text(&note.occlusions, note.occlude_inactive),
    );
    set(TAG_IMAGE, image_html(&note.image));
    set(TAG_HEADER, note.header.clone());
    set(TAG_BACK_EXTRA, note.back_extra.clone());
    stored.tags.clone_from(&note.tags);
    Ok(())
}

/// The Image field's HTML, as Anki writes it.
fn image_html(name: &str) -> String {
    let escaped = name
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    format!(r#"<img src="{escaped}">"#)
}

/// The first media filename in the Image field (decoded), or the trimmed text if none.
fn image_name(field: &str) -> String {
    crate::text::extract_media_refs(field)
        .into_iter()
        .next()
        .map_or_else(|| field.trim().to_owned(), |r| r.fname)
}

fn is_occlude_inactive(shape: &ImageClozeShape) -> bool {
    shape
        .properties
        .iter()
        .any(|(name, value)| name == "oi" && value == "1")
}
