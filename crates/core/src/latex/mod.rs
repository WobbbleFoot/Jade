//! LaTeX rendering to media images (P12.04). Fixed toolchain only, no shell escape, timeout.
//!
//! Owner: templates (P12.04). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::NoteId;
use crate::progress::JobContext;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LatexOutput {
    /// Images generated.
    pub generated: u32,
    /// Toolchain found (`latex` + `dvisvgm`/`dvipng`).
    pub toolchain_available: bool,
    /// Per-expression errors (no card content beyond the failing snippet's note id).
    pub errors: Vec<(NoteId, String)>,
}

impl Collection {
    /// Generates missing LaTeX images for the notes (all notes if empty).
    pub fn generate_latex_images(
        &mut self,
        note_ids: &[NoteId],
        job: &JobContext,
    ) -> Result<LatexOutput> {
        crate::stub!("P12.04", note_ids, job)
    }
}
