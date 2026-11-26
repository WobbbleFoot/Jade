//! LaTeX rendering to media images (P12.04). Fixed toolchain only, no shell escape, timeout.
//!
//! Owner: templates (P12.04). Contract: master.
//!
//! Extraction and naming are a port of Anki's `rslib/src/latex.rs` (RULE): `[latex]…[/latex]`,
//! `[$]…[/$]` (→ `$…$`) and `[$$]…[/$$]` (→ `displaymath`) become
//! `<img class=latex alt="…" src="latex-<sha1>.png|svg">`, where the sha1 is over the LaTeX text
//! after `<br>`/`<div>` → newline and HTML stripping. The forbidden-command check is a port of
//! Anki's `latex.py`.
//!
//! Generating images runs external programs (`latex`, then `dvipng` or `dvisvgm`). That code is
//! confined to [`process::ProcessRenderer`] behind the [`LatexRenderer`] trait, so tests never
//! spawn processes. Like Anki (which only generates images from the desktop client on explicit
//! request), generation is **off by default**: it runs only when the config key
//! [`LATEX_ENABLED_KEY`] is `true`.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::sync::LazyLock;

use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};

use crate::cloze::expand_clozes_to_reveal_latex;
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::NoteId;
use crate::progress::JobContext;
use crate::text::{encode_attribute, regex, strip_html_exact};

mod process;
#[cfg(test)]
mod tests;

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

/// Config key (JSON bool) that enables image generation. Absent = disabled.
pub(crate) const LATEX_ENABLED_KEY: &str = "latexGenerationEnabled";

static LATEX: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r"(?xsi)
            \[latex\](.+?)\[/latex\]     # 1 - standard latex
            |
            \[\$\](.+?)\[/\$\]           # 2 - inline math
            |
            \[\$\$\](.+?)\[/\$\$\]       # 3 - math environment
            ",
    )
});

static LATEX_NEWLINES: LazyLock<Regex> = LazyLock::new(|| regex(r"(?xi)<br( /)?>|<div>"));

/// Anki's forbidden commands; each matches only when followed by a non-letter.
const BAD_COMMANDS: [&str; 10] = [
    "\\write18",
    "\\readline",
    "\\input",
    "\\include",
    "\\catcode",
    "\\openout",
    "\\write",
    "\\loop",
    "\\def",
    "\\shipout",
];

static BAD_COMMAND_RES: LazyLock<Vec<(&'static str, Regex)>> = LazyLock::new(|| {
    BAD_COMMANDS
        .iter()
        .map(|bad| (*bad, regex(&format!("{}[^a-zA-Z]", regex::escape(bad)))))
        .collect()
});

/// One LaTeX expression found in a field.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ExtractedLatex {
    /// Media file name, `latex-<sha1>.png|svg`.
    pub(crate) fname: String,
    /// The LaTeX source (HTML stripped).
    pub(crate) latex: String,
}

/// Whether `text` contains a LaTeX tag.
pub(crate) fn contains_latex(text: &str) -> bool {
    LATEX.is_match(text)
}

/// Replaces LaTeX tags with image links and returns the expressions (Anki's `extract_latex`).
pub(crate) fn extract_latex(text: &str, svg: bool) -> (Cow<'_, str>, Vec<ExtractedLatex>) {
    let mut extracted = Vec::new();
    let new_text = LATEX.replace_all(text, |caps: &Captures<'_>| {
        let latex = match (caps.get(1), caps.get(2), caps.get(3)) {
            (Some(m), _, _) => m.as_str().to_owned(),
            (None, Some(m), _) => format!("${}$", m.as_str()),
            (None, None, m) => format!(
                r"\begin{{displaymath}}{}\end{{displaymath}}",
                m.map_or("", |m| m.as_str())
            ),
        };
        let latex = strip_html_for_latex(&latex).into_owned();
        let fname = fname_for_latex(&latex, svg);
        let link = image_link(&latex, &fname);
        extracted.push(ExtractedLatex { fname, latex });
        link
    });
    (new_text, extracted)
}

/// [`extract_latex`] after revealing every cloze (and hint), as Anki does for cloze fields.
pub(crate) fn extract_latex_expanding_clozes(text: &str, svg: bool) -> Vec<ExtractedLatex> {
    if text.contains("{{c") {
        extract_latex(&expand_clozes_to_reveal_latex(text), svg).1
    } else {
        extract_latex(text, svg).1
    }
}

fn strip_html_for_latex(html: &str) -> Cow<'_, str> {
    match LATEX_NEWLINES.replace_all(html, "\n") {
        Cow::Borrowed(b) => strip_html_exact(b),
        Cow::Owned(o) => Cow::Owned(strip_html_exact(&o).into_owned()),
    }
}

fn fname_for_latex(latex: &str, svg: bool) -> String {
    let ext = if svg { "svg" } else { "png" };
    let digest = Sha1::digest(latex.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!("latex-{hex}.{ext}")
}

fn image_link(latex: &str, fname: &str) -> String {
    format!(
        "<img class=latex alt=\"{}\" src=\"{}\">",
        encode_attribute(latex),
        fname
    )
}

/// The first forbidden command in `latex`, if any (Anki ignores `\includegraphics`).
pub(crate) fn forbidden_command(latex: &str) -> Option<&'static str> {
    let latex = latex.replace("\\includegraphics", "");
    BAD_COMMAND_RES
        .iter()
        .find(|(_, re)| re.is_match(&latex))
        .map(|(bad, _)| *bad)
}

/// The full `.tex` document for an expression.
pub(crate) fn tex_document(pre: &str, latex: &str, post: &str) -> String {
    format!("{pre}\n{latex}\n{post}")
}

/// Turns a `.tex` document into image bytes. The real implementation spawns the fixed
/// toolchain; tests use fakes.
pub(crate) trait LatexRenderer {
    /// Whether the needed programs are installed (must not spawn anything).
    fn available(&self, svg: bool) -> bool;
    /// Renders `tex` to PNG or SVG bytes.
    fn render(&self, tex: &str, svg: bool) -> Result<Vec<u8>>;
}

impl Collection {
    /// Generates missing LaTeX images for the notes (all notes if empty).
    ///
    /// Disabled unless the `latexGenerationEnabled` config is `true`; when disabled nothing is
    /// spawned and `generated` is 0.
    pub fn generate_latex_images(
        &mut self,
        note_ids: &[NoteId],
        job: &JobContext,
    ) -> Result<LatexOutput> {
        let renderer = process::ProcessRenderer;
        let enabled = self
            .get_config_json(LATEX_ENABLED_KEY)?
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if !enabled {
            return Ok(LatexOutput {
                generated: 0,
                toolchain_available: renderer.available(false) || renderer.available(true),
                errors: Vec::new(),
            });
        }
        self.generate_latex_images_with(note_ids, job, &renderer)
    }

    pub(crate) fn generate_latex_images_with(
        &mut self,
        note_ids: &[NoteId],
        job: &JobContext,
        renderer: &dyn LatexRenderer,
    ) -> Result<LatexOutput> {
        let folder = self.media_folder()?;
        let ids = if note_ids.is_empty() {
            let mut stmt = self
                .storage
                .db()
                .prepare("SELECT id FROM notes ORDER BY id")?;
            let rows = stmt.query_map([], |row| row.get::<_, i64>(0))?;
            rows.map(|r| r.map(NoteId))
                .collect::<rusqlite::Result<Vec<_>>>()?
        } else {
            note_ids.to_vec()
        };
        let mut out = LatexOutput {
            generated: 0,
            toolchain_available: true,
            errors: Vec::new(),
        };
        let mut notetypes = BTreeMap::new();
        let total = u32::try_from(ids.len()).unwrap_or(u32::MAX);
        for (done, id) in (0u32..).zip(ids) {
            job.check_cancelled()?;
            job.report("latex", done, Some(total));
            let Some(note) = self.get_note(id)? else {
                continue;
            };
            if let std::collections::btree_map::Entry::Vacant(slot) =
                notetypes.entry(note.notetype_id)
            {
                let nt = self.get_notetype(note.notetype_id)?.ok_or_else(|| {
                    AppError::not_found(format!("note type {} not found", note.notetype_id))
                })?;
                slot.insert(nt);
            }
            let Some(nt) = notetypes.get(&note.notetype_id) else {
                continue;
            };
            let svg = nt.config.latex_svg;
            for field in &note.fields {
                for item in extract_latex_expanding_clozes(field, svg) {
                    if folder.join(&item.fname).exists() {
                        continue;
                    }
                    if let Some(bad) = forbidden_command(&item.latex) {
                        out.errors.push((id, forbidden_message(bad)));
                        continue;
                    }
                    if !renderer.available(svg) {
                        out.toolchain_available = false;
                        continue;
                    }
                    let tex =
                        tex_document(&nt.config.latex_pre, &item.latex, &nt.config.latex_post);
                    match renderer.render(&tex, svg) {
                        Ok(bytes) => {
                            self.add_media_file(&item.fname, &bytes)?;
                            out.generated += 1;
                        }
                        Err(err) => out.errors.push((id, err.message)),
                    }
                }
            }
        }
        Ok(out)
    }

    /// Whether any LaTeX image referenced by `html` is missing (render-time check).
    pub(crate) fn latex_images_missing(&self, fnames: &[String]) -> bool {
        match self.media_folder() {
            Ok(folder) => fnames.iter().any(|f| !folder.join(f).exists()),
            Err(_) => false,
        }
    }
}

/// Anki's `media-for-security-reasons-is-not` message.
fn forbidden_message(bad: &str) -> String {
    format!(
        "For security reasons, '{bad}' is not allowed on cards. You can still use it by placing \
         the command in a different package, and importing that package in the LaTeX header \
         instead."
    )
}
