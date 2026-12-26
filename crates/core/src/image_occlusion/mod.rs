//! Image Occlusion notes (ANALYSIS §19). Coordinates are normalised 0–1.
//!
//! Owner: templates (P12.03a). Contract: master.

use std::collections::BTreeMap;
use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::cloze::image::{parse_image_cloze, stored_shapes};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{DeckId, NoteId};
use crate::notes::Note;
use crate::notetype::{Notetype, StockNotetypeKind};
use crate::ops::{Op, OpOutput};
use crate::text::{media_filename, regex};

mod format;
mod save;
#[cfg(test)]
mod tests;

use format::shape_from_cloze;
use save::save_occlusions;

/// The text a shape was read from (after `image-occlusion:`); none for a new shape. An editor sends
/// it back as it got it: a save then finds the shape in the field and changes only what was edited.
/// It says where a shape comes from, not what it is, so it doesn't count when shapes are compared.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct RawShape(pub Option<String>);

impl PartialEq for RawShape {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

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
        #[serde(default)]
        raw: RawShape,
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
        #[serde(default)]
        raw: RawShape,
    },
    Polygon {
        points: Vec<(f32, f32)>,
        #[serde(default)]
        angle: Option<String>,
        #[serde(default)]
        fill: Option<String>,
        #[serde(default)]
        raw: RawShape,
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
        #[serde(default)]
        raw: RawShape,
    },
}

impl OcclusionShape {
    fn raw(&self) -> &Option<String> {
        match self {
            Self::Rect { raw, .. }
            | Self::Ellipse { raw, .. }
            | Self::Polygon { raw, .. }
            | Self::Text { raw, .. } => &raw.0,
        }
    }

    fn raw_mut(&mut self) -> &mut RawShape {
        match self {
            Self::Rect { raw, .. }
            | Self::Ellipse { raw, .. }
            | Self::Polygon { raw, .. }
            | Self::Text { raw, .. } => raw,
        }
    }
}

/// One cloze ordinal = a group of shapes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Occlusion {
    pub ordinal: u16,
    pub shapes: Vec<OcclusionShape>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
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
            let none = ImageOcclusionNote::default();
            fill_note(&notetype, &mut stored, &note, &none)?;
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
        read_note(&notetype, &note)
    }

    /// Saves edits to an IO note: what differs between `note` and `base`, the note as the editor
    /// read it, goes on top of the note as it is stored now (NOTE-BASE; without a base, `note` is
    /// compared with the stored one). Everything else keeps its exact text: other fields, shapes
    /// that weren't edited, shape kinds the editor doesn't know. The tags stay as they are stored:
    /// the mask editor doesn't show them.
    pub fn update_image_occlusion_note(
        &mut self,
        note_id: NoteId,
        note: ImageOcclusionNote,
        base: Option<ImageOcclusionNote>,
    ) -> Result<OpOutput<()>> {
        self.transact(Op::UpdateNote, |col| {
            let mut stored = col
                .get_note(note_id)?
                .ok_or_else(|| AppError::not_found(format!("note {note_id} not found")))?;
            let notetype = col.io_notetype_of(&stored)?;
            let base = match base {
                Some(base) => base,
                None => read_note(&notetype, &stored)?,
            };
            fill_note(&notetype, &mut stored, &note, &base)?;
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

/// Where the Occlusion, Image, Header and Back Extra fields are. As Anki finds them
/// (`rslib/src/image_occlusion/imagedata.rs:187-201`): by their roles (`NoteFieldConfig::tag`
/// 0 to 3) if all four are there, else the first four fields; with fewer fields an error.
fn field_indexes(nt: &Notetype) -> Result<[usize; 4]> {
    let by_role =
        [0, 1, 2, 3].map(|role| nt.fields.iter().position(|f| f.config.tag == Some(role)));
    if let [Some(occlusion), Some(image), Some(header), Some(back_extra)] = by_role {
        return Ok([occlusion, image, header, back_extra]);
    }
    if nt.fields.len() < 4 {
        return Err(AppError::invalid_input(
            "an image occlusion note type needs its Occlusion, Image, Header and Back Extra fields",
        )
        .with_details(serde_json::json!({ "reason": "occlusionFields" })));
    }
    Ok([0, 1, 2, 3])
}

fn read_note(nt: &Notetype, note: &Note) -> Result<ImageOcclusionNote> {
    let [occlusions, image, header, back_extra] =
        field_indexes(nt)?.map(|i| note.fields.get(i).map_or("", String::as_str));
    let (occlusions, occlude_inactive) = read_occlusions(occlusions);
    Ok(ImageOcclusionNote {
        image: image_name(image),
        occlusions,
        header: header.to_owned(),
        back_extra: back_extra.to_owned(),
        tags: note.tags.clone(),
        occlude_inactive,
    })
}

/// Writes what differs between `note` and `base` into `stored`.
fn fill_note(
    nt: &Notetype,
    stored: &mut Note,
    note: &ImageOcclusionNote,
    base: &ImageOcclusionNote,
) -> Result<()> {
    let [occlusions, image, header, back_extra] = field_indexes(nt)?;
    if note.image.trim().is_empty() {
        return Err(AppError::invalid_input(
            "an image occlusion note needs an image",
        ));
    }
    if stored.fields.len() < nt.fields.len() {
        stored.fields.resize(nt.fields.len(), String::new());
    }
    let fields = &mut stored.fields;
    if let Some(text) = save_occlusions(&fields[occlusions], base, note) {
        fields[occlusions] = text;
    }
    if stored_shapes(&fields[occlusions]).is_empty() {
        return Err(AppError::invalid_input(
            "an image occlusion note needs at least one shape",
        ));
    }
    if note.image != base.image && note.image != image_name(&fields[image]) {
        fields[image] = replace_image(&fields[image], &note.image);
    }
    if note.header != base.header {
        fields[header].clone_from(&note.header);
    }
    if note.back_extra != base.back_extra {
        fields[back_extra].clone_from(&note.back_extra);
    }
    Ok(())
}

/// The Occlusion field's shapes by ordinal, and whether any has `oi=1`. A shape of a kind the
/// editor doesn't know is not among them, as a save leaves it where it is; its ordinal is, so no new
/// shape gets it. Its `oi` counts only if there is no other: the mode can't change it.
fn read_occlusions(field: &str) -> (Vec<Occlusion>, bool) {
    let mut modes = (None, false); // Of the known shapes, if any, and of the others.
    let mut by_ordinal: BTreeMap<u16, Vec<OcclusionShape>> = BTreeMap::new();
    for stored in stored_shapes(field) {
        let parsed = parse_image_cloze(stored.raw);
        let inactive = parsed
            .iter()
            .flat_map(|shape| &shape.properties)
            .any(|(name, value)| name == "oi" && value == "1");
        let shape = parsed.as_ref().and_then(shape_from_cloze);
        if shape.is_some() {
            modes.0 = Some(modes.0.unwrap_or(false) || inactive);
        } else {
            modes.1 |= inactive;
        }
        for ordinal in stored.ordinals {
            let group = by_ordinal.entry(ordinal).or_default();
            group.extend(shape.clone().map(|mut shape| {
                *shape.raw_mut() = RawShape(Some(stored.raw.to_owned()));
                shape
            }));
        }
    }
    let occlusions = by_ordinal
        .into_iter()
        .map(|(ordinal, shapes)| Occlusion { ordinal, shapes })
        .collect();
    (occlusions, modes.0.unwrap_or(modes.1))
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
