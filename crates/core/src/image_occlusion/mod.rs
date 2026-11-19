//! Image Occlusion notes (ANALYSIS §19). Coordinates are normalised 0–1.
//!
//! Owner: templates (P12.03a). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{DeckId, NoteId};
use crate::ops::OpOutput;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum OcclusionShape {
    Rect {
        left: f32,
        top: f32,
        width: f32,
        height: f32,
    },
    Ellipse {
        left: f32,
        top: f32,
        rx: f32,
        ry: f32,
    },
    Polygon {
        points: Vec<(f32, f32)>,
    },
    Text {
        left: f32,
        top: f32,
        text: String,
        scale: f32,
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
        crate::stub!("P12.03a", note, deck_id)
    }

    /// Parses an IO note back for editing.
    pub fn get_image_occlusion_note(&self, note_id: NoteId) -> Result<ImageOcclusionNote> {
        crate::stub!("P12.03a", note_id)
    }

    /// Saves edits to an IO note.
    pub fn update_image_occlusion_note(
        &mut self,
        note_id: NoteId,
        note: ImageOcclusionNote,
    ) -> Result<OpOutput<()>> {
        crate::stub!("P12.03a", note_id, note)
    }
}
