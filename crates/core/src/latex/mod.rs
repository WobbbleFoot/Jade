//! LaTeX rendering to media images (P12.04). Fixed toolchain only, no shell escape, timeout.
//!
//! Owner: templates (P12.04). Contract: master.
//!
//! Extraction and naming are a port of Anki's `rslib/src/latex.rs` (RULE): `[latex]…[/latex]`,
//! `[$]…[/$]` (→ `$…$`) and `[$$]…[/$$]` (→ `displaymath`) become
//! `<img class=latex alt="…" src="latex-<sha1>.png|svg">`, where the sha1 is over the LaTeX text
//! after `<br>`/`<div>` → newline and HTML stripping.
//!
//! The forbidden-command check is Jade's own protection, not a port: Anki 26.09.4 has no command
//! filter (`pylib/anki/latex.py`; its only guard is that generation is off by default,
//! `latex.py:104-111`).
//!
//! **The text check is a first filter, not the security boundary.** It catches honest mistakes
//! and the obvious spellings; TeX can build any command name without writing it. The boundary is
//! the containment in `process.rs`: a pdfTeX-based TeX Live inside the checked release range
//! (2024 to 2025; newer releases are refused because their read restriction has no effect, older
//! ones because it is not known to hold for every name),
//! restricted file access and no shell escape on those releases, converter argument lists without
//! Ghostscript for specials, a filtered `PATH`, a private work folder, a killed process tree and
//! validated output. Every statement about TeX's behaviour there is unverified: it comes from
//! the security researcher's reading of public documentation, and no TeX program was run.
//!
//! Generating images runs external programs (`latex`, then `dvipng` or `dvisvgm`). That code is
//! confined to [`process::ProcessRenderer`] behind the [`LatexRenderer`] trait (and, below it,
//! the `ProgramRunner` seam), so tests run no TeX program; one test runs `/bin/sh` through the
//! real runner to check how it reads a child's exit. Generation is **off by default**:
//! it runs only when the config key [`LATEX_ENABLED_KEY`] is `true`.
//!
//! Generation is three phases so the collection is not held while TeX runs:
//! [`Collection::plan_latex_images`] (under the collection), [`render_latex_plan`] (no
//! collection) and [`Collection::store_latex_images`] (under the collection again).

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::ops::Range;
use std::path::PathBuf;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};

use crate::cloze::{ClozeField, ClozePlace};
use crate::collection::Collection;
use crate::error::{AppError, AppErrorKind, Result};
use crate::ids::NoteId;
use crate::limits::MAX_RENDERED_BYTES;
use crate::progress::JobContext;
use crate::text::spans::{find_from, replace_spans, strip_word};
use crate::text::{encode_attribute, regex, strip_html_exact};

#[cfg(test)]
mod filter_tests;
#[cfg(test)]
mod plan_tests;
mod process;
#[cfg(test)]
mod process_tests;
#[cfg(test)]
mod tests;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LatexOutput {
    /// Images generated.
    pub generated: u32,
    /// `false` only when an image needed rendering and a program it needs (`latex`, or
    /// `dvisvgm`/`dvipng`) was looked for and not found; `true` when nothing was looked for.
    pub toolchain_available: bool,
    /// Per-expression errors (no card content beyond the failing snippet's note id).
    pub errors: Vec<(NoteId, String)>,
}

/// Config key (JSON bool) that enables image generation. Absent = disabled.
pub(crate) const LATEX_ENABLED_KEY: &str = "latexGenerationEnabled";

/// Progress labels (i18n keys): phase one reports notes scanned, phase two images rendered.
const PROGRESS_SCAN: &str = "latex.progress.scan";
const PROGRESS_RENDER: &str = "latex.progress.render";

/// `[latex]`, `[$]` (inline math) and `[$$]` (math environment): the opener after its `[`, which
/// is also the closer after its `[/`.
const LATEX_TAGS: [&str; 3] = ["latex]", "$]", "$$]"];

/// The LaTeX tags of `text`, each with its kind (an index into [`LATEX_TAGS`]) and what is
/// between them. Finds what Anki's `LATEX` regex finds (`rslib/src/latex.rs:14-25`), in one pass:
/// once no closer of a kind follows, its later openers are text without looking again.
fn latex_spans(text: &str) -> impl Iterator<Item = (Range<usize>, (usize, &str))> {
    let mut from = 0;
    let mut closes = [true; LATEX_TAGS.len()];
    std::iter::from_fn(move || {
        loop {
            let start = from + text.get(from..)?.find('[')?;
            from = start + 1;
            let opened = LATEX_TAGS.iter().enumerate().find_map(|(kind, tag)| {
                Some((
                    kind,
                    *tag,
                    strip_word(&text[from..], tag).filter(|_| closes[kind])?,
                ))
            });
            let Some((kind, tag, inside)) = opened else {
                continue;
            };
            let inside = text.len() - inside.len();
            // At least one character, whatever it is.
            let first = text[inside..].chars().next()?.len_utf8();
            if let Some(closer) = find_from(text, inside + first, "[/", tag) {
                from = closer.end;
                return Some((start..from, (kind, &text[inside..closer.start])));
            }
            closes[kind] = false;
        }
    })
}

static LATEX_NEWLINES: LazyLock<Regex> = LazyLock::new(|| regex(r"(?xi)<br( /)?>|<div>"));

// This check is a first filter. It catches honest mistakes and the obvious spellings. It is not
// a security boundary: TeX can build any command name without writing it (`\csname`, `^^5c`
// notation, catcode changes, `\scantokens`). The boundary is the containment in `process.rs`: a
// pdfTeX-based TeX Live inside the checked release range, with restricted file access and no
// shell escape on those releases, converter argument lists that keep specials from Ghostscript,
// a filtered PATH, a private work folder, a killed process tree, and validated output. Never rely
// on this list for safety.
//
/// Forbidden commands in an expression (Jade's own list): the writers, readers and definition
/// commands first, then the file readers and name builders. Each matches only when followed by a
/// non-letter. Order matters: the first
/// match names the command in the message.
const BAD_COMMANDS: [&str; 17] = [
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
    "\\openin",
    "\\read",
    "\\csname",
    "\\scantokens",
    "\\InputIfFileExists",
    "\\makeatletter",
    // Data for the converters (PostScript, files by name). Bypassable like the rest: the
    // converter argument lists in `process.rs` are the containment, this is only a first filter.
    "\\special",
];

/// `(name for the message, pattern)` for names that are not a single command: LaTeX's internal
/// `\@input`, `\@@input`, `\@iinput`, and `^^` notation (a character written as `^^5c`).
const BAD_PATTERNS: [(&str, &str); 2] = [("\\@input", r"\\@+i?input[^a-zA-Z]"), ("^^", r"\^\^")];

/// The regexes for the plain commands, then the given patterns, in that order.
fn compile_bad(
    commands: &[&'static str],
    patterns: &[(&'static str, &'static str)],
) -> Vec<(&'static str, Regex)> {
    let plain = commands
        .iter()
        .map(|bad| (*bad, format!("{}[^a-zA-Z]", regex::escape(bad))));
    let special = patterns
        .iter()
        .map(|(name, pat)| (*name, (*pat).to_owned()));
    plain.chain(special).map(|(n, p)| (n, regex(&p))).collect()
}

static BAD_COMMAND_RES: LazyLock<Vec<(&'static str, Regex)>> =
    LazyLock::new(|| compile_bad(&BAD_COMMANDS, &BAD_PATTERNS));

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
    latex_spans(text).next().is_some()
}

/// Replaces LaTeX tags with image links and returns the expressions (Anki's `extract_latex`).
pub(crate) fn extract_latex(text: &str, svg: bool) -> (Cow<'_, str>, Vec<ExtractedLatex>) {
    let mut extracted = Vec::new();
    let new_text = replace_spans(text, latex_spans(text), |(kind, latex), out| {
        let latex = latex_source(kind, latex);
        let fname = fname_for_latex(&latex, svg);
        out.push_str(&image_link(&latex, &fname));
        extracted.push(ExtractedLatex { fname, latex });
    });
    (new_text, extracted)
}

/// The LaTeX of a tag of `kind` (an index into [`LATEX_TAGS`]) with this text in it.
fn latex_source(kind: usize, inside: &str) -> String {
    let latex = match kind {
        0 => Cow::Borrowed(inside),
        1 => Cow::Owned(format!("${inside}$")),
        _ => Cow::Owned(format!(r"\begin{{displaymath}}{inside}\end{{displaymath}}")),
    };
    strip_html_for_latex(&latex).into_owned()
}

/// The bytes of card sides [`latex_of_field`] looks at: this many, and this many times the
/// field. A field of 1 MB may have about 100 clozes in its expressions, a short one about 1,000.
const SIDES_BYTES: usize = 64 * 1024 * 1024;
const SIDES_PER_BYTE: usize = 64;

/// Calls `found` for each expression of a field once: those of [`extract_latex`], and for a
/// field with clozes those on both sides of every cloze number, as Anki
/// (`rslib/src/latex.rs`, `extract_latex_expanding_clozes`). One side is in memory at a time.
///
/// `false` if the field has more to look at than [`SIDES_BYTES`] allows: it may have expressions
/// that `found` wasn't given.
///
/// **Deviation:** a text with `{{c` but no numbered cloze (`[latex]\frac{{c}}{d}[/latex]`) is
/// read as it is. Anki finds nothing there, so its Check Media calls that picture unused.
#[must_use]
pub(crate) fn latex_of_field(text: &str, svg: bool, found: &mut dyn FnMut(ExtractedLatex)) -> bool {
    if !contains_latex(text) {
        return true;
    }
    let mut seen = HashSet::new();
    let mut read = |side: &str| {
        for (_, (kind, inside)) in latex_spans(side) {
            let latex = latex_source(kind, inside);
            let fname = fname_for_latex(&latex, svg);
            if seen.insert(fname.clone()) {
                found(ExtractedLatex { fname, latex });
            }
        }
    };
    let field = ClozeField::new(text);
    if field.ordinals().is_empty() {
        read(text);
        return true;
    }
    let (shown, places) = field.shown();
    let hiding = numbers_hiding_latex(&shown, &places);
    // Every answer side has the expressions of `shown`: only the class of a cloze differs, and
    // that is part of a tag, which an expression loses. The one text that isn't escaped inside a
    // tag is that of an image occlusion: if it holds a LaTeX tag, an expression may end there.
    let own_answers = places
        .iter()
        .any(|place| place.image && has_latex_tag(&shown[place.range.clone()]));
    let mut left = SIDES_BYTES.saturating_add(text.len().saturating_mul(SIDES_PER_BYTE));
    let mut shown = Some(shown);
    // A number that is only inside an image occlusion isn't shown and has no sides.
    let shown_ordinals: BTreeSet<u16> = places
        .iter()
        .flat_map(|place| place.ordinals.iter().copied())
        .filter(|&ord| ord != 0)
        .collect();
    for ord in shown_ordinals {
        let own: &[bool] = match (hiding.contains(&ord), own_answers) {
            (true, true) => &[true, false],
            (true, false) => &[true],
            (false, _) => &[],
        };
        for &question in own {
            let side = field.side(ord, question);
            // A side past the output limit isn't complete.
            let cost = side.len().max(text.len());
            let rest = left
                .checked_sub(cost)
                .filter(|_| side.len() <= MAX_RENDERED_BYTES);
            let Some(rest) = rest else {
                if let Some(shown) = shown {
                    read(&shown);
                }
                return false;
            };
            left = rest;
            read(&side);
        }
        if own.len() < 2
            && let Some(shown) = shown.take()
        {
            read(&shown);
        }
    }
    true
}

/// The cloze numbers whose question side can have other expressions than `shown`, the field with
/// all clozes shown: those of a cloze that is in, or around, an expression or a LaTeX tag, or
/// whose hint makes one.
///
/// Any other cloze can be hidden without a change. That takes away no LaTeX tag and adds none
/// (its own span keeps `[hint]` apart from the text around it), so the same tags pair up, and
/// what is between them doesn't have the cloze in it.
fn numbers_hiding_latex(shown: &str, places: &[ClozePlace<'_>]) -> HashSet<u16> {
    let expressions: Vec<Range<usize>> = latex_spans(shown).map(|(range, _)| range).collect();
    let touches_one = |range: &Range<usize>| {
        let next = expressions.partition_point(|e| e.end <= range.start);
        expressions.get(next).is_some_and(|e| e.start < range.end)
    };
    places
        .iter()
        .filter(|place| {
            touches_one(&place.range)
                || has_latex_tag(&shown[place.range.clone()])
                || has_latex_tag(&format!("[{}]", place.hint))
        })
        .flat_map(|place| place.ordinals.iter().copied())
        .collect()
}

/// Whether `text` has an opening or closing LaTeX tag.
fn has_latex_tag(text: &str) -> bool {
    text.match_indices('[').any(|(at, _)| {
        let rest = &text[at + 1..];
        let rest = rest.strip_prefix('/').unwrap_or(rest);
        LATEX_TAGS.iter().any(|tag| strip_word(rest, tag).is_some())
    })
}

/// [`latex_of_field`] as a list, for fields it reads completely.
#[cfg(test)]
pub(crate) fn extract_latex_expanding_clozes(text: &str, svg: bool) -> Vec<ExtractedLatex> {
    let mut list = Vec::new();
    assert!(latex_of_field(text, svg, &mut |item| list.push(item)));
    list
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

/// The first forbidden command in `latex`, if any. A first filter only (see the comment above
/// [`BAD_COMMANDS`]): the containment in `process.rs` is the boundary, not this. Nothing is
/// stripped before matching: `\includegraphics{x}` is not matched by `\include` (a letter
/// follows), and stripping it used to join `\def\includegraphicsx` into a harmless word.
/// A trailing command is caught too (a space is appended before matching).
pub(crate) fn forbidden_command(latex: &str) -> Option<&'static str> {
    let latex = format!("{latex} ");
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
    /// Whether this toolchain may be run at all. A refusal (an unrecognised or unsupported TeX)
    /// ends the whole job once, instead of failing every expression. Called after `available`
    /// and before the first render; the default accepts, so fakes need no change.
    fn check_ready(&self) -> Result<()> {
        Ok(())
    }
    /// Renders `tex` to PNG or SVG bytes.
    fn render(&self, tex: &str, svg: bool) -> Result<Vec<u8>>;
}

/// Largest single LaTeX expression (after HTML stripping) that is rendered.
pub(crate) const MAX_EXPRESSION_BYTES: usize = 32 * 1024;

/// Commands refused in a note type's LaTeX header and footer. Narrower than [`BAD_COMMANDS`]
/// (`\def`, `\loop`, `\catcode`, `\shipout`, `\csname`, `\makeatletter` and `^^` stay allowed:
/// packages and real headers use them, and refusing them buys nothing when containment is the
/// boundary) but it adds the file-reading commands, and `\input`/`\include` are refused here too:
/// a shared deck's note type is the way a hostile header arrives. Also a first filter only. Longer names come first so the message names the most
/// specific command.
const BAD_HEADER_COMMANDS: [&str; 10] = [
    "\\write18",
    "\\readline",
    "\\input",
    "\\include",
    "\\openout",
    "\\openin",
    "\\write",
    "\\read",
    "\\InputIfFileExists",
    "\\scantokens",
];

static BAD_HEADER_RES: LazyLock<Vec<(&'static str, Regex)>> =
    LazyLock::new(|| compile_bad(&BAD_HEADER_COMMANDS, &BAD_PATTERNS[..1]));

/// The first command in a note type's header or footer that must not reach `latex`.
/// A trailing command is caught too (a space is appended before matching). A first filter only.
pub(crate) fn forbidden_header_command(text: &str) -> Option<&'static str> {
    let text = format!("{text} ");
    BAD_HEADER_RES
        .iter()
        .find(|(_, re)| re.is_match(&text))
        .map(|(bad, _)| *bad)
        .or_else(|| has_foreign_special(&text).then_some("\\special"))
}

/// Whether `text` has a `\special` that is not the stock `\special{papersize=...}` (Anki's default
/// header carries it, and the converters keep that handler). Any other `\special` hands data to
/// the converters, so it is refused here like in expressions. A first filter only.
fn has_foreign_special(text: &str) -> bool {
    const SPECIAL: &str = "\\special";
    let mut rest = text;
    while let Some(at) = rest.find(SPECIAL) {
        let after = rest.get(at + SPECIAL.len()..).unwrap_or_default();
        rest = after;
        // A longer command name (`\specialchar`) is not `\special`.
        if after.starts_with(|c: char| c.is_ascii_alphabetic()) {
            continue;
        }
        if !after.starts_with("{papersize=") {
            return true;
        }
    }
    false
}

/// What phase one found to do. Holds no reference to the collection, so phase two can run
/// while the collection is free for other commands.
#[derive(Debug, Clone)]
pub struct LatexPlan {
    media_folder: PathBuf,
    items: Vec<PlanItem>,
}

#[derive(Debug, Clone)]
enum PlanItem {
    /// An image that is missing and may be rendered.
    Render {
        note: NoteId,
        fname: String,
        tex: String,
        svg: bool,
    },
    /// An expression refused before any program is looked for.
    Refused { note: NoteId, message: String },
}

impl LatexPlan {
    /// Nothing to render and nothing to report: the switch is off, no note has LaTeX, or every
    /// image exists. Rendering an empty plan never looks for the programs.
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    /// Folders `PATH` entries must not point at: the media folder and its parent.
    fn excluded_dirs(&self) -> Vec<PathBuf> {
        let mut dirs = Vec::new();
        if !self.media_folder.as_os_str().is_empty() {
            dirs.push(self.media_folder.clone());
            if let Some(parent) = self.media_folder.parent() {
                dirs.push(parent.to_path_buf());
            }
        }
        dirs
    }
}

/// What phase two produced; phase three stores it, only into the collection that planned it.
#[derive(Debug)]
pub struct LatexRendered {
    /// The planning collection's media folder; phase three refuses any other collection.
    media_folder: PathBuf,
    /// `(file name, image bytes, note)`.
    images: Vec<(String, Vec<u8>, NoteId)>,
    errors: Vec<(NoteId, String)>,
    toolchain_available: bool,
    cancelled: bool,
}

impl LatexRendered {
    /// The job was cancelled during phase two. The images rendered so far are still stored.
    pub fn cancelled(&self) -> bool {
        self.cancelled
    }
}

/// Phase two: renders the plan with the real toolchain. Takes no collection.
pub fn render_latex_plan(plan: &LatexPlan, job: &JobContext) -> Result<LatexRendered> {
    let cancelled = || job.check_cancelled().is_err();
    let renderer = process::ProcessRenderer::os(plan.excluded_dirs(), &cancelled);
    render_latex_plan_with(plan, job, &renderer, &process::job_budget())
}

/// [`render_latex_plan`] with an injected renderer and time budget (`over_budget` is asked
/// before each render).
pub(crate) fn render_latex_plan_with(
    plan: &LatexPlan,
    job: &JobContext,
    renderer: &dyn LatexRenderer,
    over_budget: &dyn Fn() -> bool,
) -> Result<LatexRendered> {
    let mut out = LatexRendered {
        media_folder: plan.media_folder.clone(),
        images: Vec::new(),
        errors: Vec::new(),
        toolchain_available: true,
        cancelled: false,
    };
    let total = u32::try_from(plan.items.len()).unwrap_or(u32::MAX);
    for (done, item) in (0u32..).zip(&plan.items) {
        if job.check_cancelled().is_err() {
            out.cancelled = true;
            break;
        }
        job.report(PROGRESS_RENDER, done, Some(total));
        match item {
            PlanItem::Refused { note, message } => out.errors.push((*note, message.clone())),
            PlanItem::Render {
                note,
                fname,
                tex,
                svg,
            } => {
                if over_budget() {
                    out.errors.push((
                        *note,
                        "Skipped: the LaTeX time limit for one run was reached; generate again \
                         to continue."
                            .to_owned(),
                    ));
                } else if !renderer.available(*svg) {
                    out.toolchain_available = false;
                } else {
                    match renderer.check_ready() {
                        Ok(()) => {}
                        // Cancelled during the version probe: stop, and say nothing about it.
                        Err(err) if err.kind == AppErrorKind::Interrupted => {
                            out.cancelled = true;
                            break;
                        }
                        // A refusal ends the whole job once, with its typed error.
                        Err(err) => return Err(err),
                    }
                    match renderer.render(tex, *svg) {
                        Ok(bytes) => out.images.push((fname.clone(), bytes, *note)),
                        // The run was cancelled mid-render: stop, and say nothing about it.
                        Err(err) if err.kind == AppErrorKind::Interrupted => {
                            out.cancelled = true;
                            break;
                        }
                        Err(err) => out.errors.push((*note, err.message)),
                    }
                }
            }
        }
    }
    // A cancelled render is not finished: no 100% report.
    if !out.cancelled {
        job.report(PROGRESS_RENDER, total, Some(total));
    }
    Ok(out)
}

impl Collection {
    /// Generates missing LaTeX images for the notes (all notes if empty), in one call:
    /// [`Self::plan_latex_images`], [`render_latex_plan`], [`Self::store_latex_images`].
    /// Callers that must not hold the collection while TeX runs call the three themselves.
    ///
    /// Disabled unless the `latexGenerationEnabled` config is `true`; when disabled nothing is
    /// spawned and `generated` is 0.
    pub fn generate_latex_images(
        &mut self,
        note_ids: &[NoteId],
        job: &JobContext,
    ) -> Result<LatexOutput> {
        let plan = self.plan_latex_images(note_ids, job)?;
        let rendered = render_latex_plan(&plan, job)?;
        self.finish_latex(rendered)
    }

    #[cfg(test)]
    pub(crate) fn generate_latex_images_with(
        &mut self,
        note_ids: &[NoteId],
        job: &JobContext,
        renderer: &dyn LatexRenderer,
    ) -> Result<LatexOutput> {
        let plan = self.plan_latex_images_unchecked(note_ids, job)?;
        let rendered = render_latex_plan_with(&plan, job, renderer, &|| false)?;
        self.finish_latex(rendered)
    }

    /// Stores what was rendered, then reports a cancellation as `Interrupted`.
    fn finish_latex(&mut self, rendered: LatexRendered) -> Result<LatexOutput> {
        let cancelled = rendered.cancelled;
        let out = self.store_latex_images(rendered)?;
        if cancelled {
            return Err(AppError::interrupted());
        }
        Ok(out)
    }

    /// Phase one (under the collection): the missing images for `note_ids` (all notes if
    /// empty). An empty plan when the `latexGenerationEnabled` config is not `true`.
    pub fn plan_latex_images(
        &mut self,
        note_ids: &[NoteId],
        job: &JobContext,
    ) -> Result<LatexPlan> {
        let enabled = self
            .get_config_json(LATEX_ENABLED_KEY)?
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if !enabled {
            return Ok(LatexPlan {
                media_folder: PathBuf::new(),
                items: Vec::new(),
            });
        }
        self.plan_latex_images_unchecked(note_ids, job)
    }

    fn plan_latex_images_unchecked(
        &mut self,
        note_ids: &[NoteId],
        job: &JobContext,
    ) -> Result<LatexPlan> {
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
        let mut items = Vec::new();
        let mut planned = HashSet::new();
        // Per note type: its header/footer verdict and the notetype itself.
        let mut notetypes = BTreeMap::new();
        let total = u32::try_from(ids.len()).unwrap_or(u32::MAX);
        for (done, id) in (0u32..).zip(ids) {
            job.check_cancelled()?;
            job.report(PROGRESS_SCAN, done, Some(total));
            let Some(note) = self.get_note(id)? else {
                continue;
            };
            if let std::collections::btree_map::Entry::Vacant(slot) =
                notetypes.entry(note.notetype_id)
            {
                let nt = self.get_notetype(note.notetype_id)?.ok_or_else(|| {
                    AppError::not_found(format!("note type {} not found", note.notetype_id))
                })?;
                let header = forbidden_header_command(&nt.config.latex_pre)
                    .or_else(|| forbidden_header_command(&nt.config.latex_post));
                slot.insert((nt, header));
            }
            let Some((nt, header)) = notetypes.get(&note.notetype_id) else {
                continue;
            };
            let svg = nt.config.latex_svg;
            for field in &note.fields {
                let complete = latex_of_field(field, svg, &mut |item| {
                    if folder.join(&item.fname).exists() {
                        return;
                    }
                    let refusal = if let Some(bad) = forbidden_command(&item.latex) {
                        Some(forbidden_message(bad))
                    } else if item.latex.len() > MAX_EXPRESSION_BYTES {
                        Some("A LaTeX expression is too large to render.".to_owned())
                    } else {
                        header.map(|bad| {
                            format!(
                                "The note type's LaTeX header or footer uses '{bad}', which is \
                                 not allowed."
                            )
                        })
                    };
                    if let Some(message) = refusal {
                        items.push(PlanItem::Refused { note: id, message });
                    } else if planned.insert(item.fname.clone()) {
                        items.push(PlanItem::Render {
                            note: id,
                            tex: tex_document(
                                &nt.config.latex_pre,
                                &item.latex,
                                &nt.config.latex_post,
                            ),
                            fname: item.fname,
                            svg,
                        });
                    }
                });
                if !complete {
                    items.push(PlanItem::Refused {
                        note: id,
                        message: "A field has too many cloze deletions in LaTeX to find all its \
                                  images."
                            .to_owned(),
                    });
                }
            }
        }
        // A completed scan ends at n/n (a cancel returned above, with no such report).
        job.report(PROGRESS_SCAN, total, Some(total));
        Ok(LatexPlan {
            media_folder: folder,
            items,
        })
    }

    /// Phase three (under the collection): writes the images with the media API. Not a
    /// collection mutation: no undo entry, no `OpChanges`. Results planned by another collection
    /// (the profile changed during phase two) are refused with `Conflict`
    /// (`details.reason: "latexOtherCollection"`) and nothing is written. A name that other
    /// content holds, that cannot be read, or whose image cannot be written is reported for its
    /// note (with the reason, for the last two) and the other images are still stored: phase
    /// three writes no renamed copy and never removes a file.
    ///
    /// When there were images to store and every one of them failed to be written by the media
    /// API, the media folder itself is the problem: the job fails once with `Io`
    /// (`details.reason: "latexStoreFailed"`, `details.failed`: how many,
    /// `details.droppedNoteErrors`: how many other per-note errors this error replaces), instead
    /// of the same message on every note. Mixed outcomes stay per note. A cancelled run never
    /// gets this error: the failures stay per note and the caller reports the cancel.
    pub fn store_latex_images(&mut self, rendered: LatexRendered) -> Result<LatexOutput> {
        const NAME_TAKEN: &str = "A different media file already uses this LaTeX image's name.";
        let has_results = !rendered.images.is_empty() || !rendered.errors.is_empty();
        let cancelled = rendered.cancelled;
        if has_results && rendered.media_folder != self.media_folder()? {
            return Err(AppError::conflict(
                "These LaTeX images were made for a different collection; generate them again.",
            )
            .with_details(serde_json::json!({ "reason": "latexOtherCollection" })));
        }
        let mut out = LatexOutput {
            generated: 0,
            toolchain_available: rendered.toolchain_available,
            errors: rendered.errors,
        };
        let attempted = rendered.images.len();
        // Media-write failures: how many, and the first reason.
        let mut failed = 0usize;
        let mut first_failure: Option<String> = None;
        for (fname, bytes, note) in rendered.images {
            let taken = match std::fs::read(self.media_file_path(&fname)?) {
                Ok(existing) => existing != bytes,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
                Err(e) => {
                    out.errors.push((
                        note,
                        format!("The media file this LaTeX image would use could not be read: {e}"),
                    ));
                    continue;
                }
            };
            // `add_media_file` keeps the name unless other content took it since the check; a
            // renamed copy from that race is left in place (Check Media lists it as unused).
            if taken {
                out.errors.push((note, NAME_TAKEN.to_owned()));
                continue;
            }
            match self.add_media_file(&fname, &bytes) {
                Ok(stored) if stored == fname => out.generated += 1,
                Ok(_) => out.errors.push((note, NAME_TAKEN.to_owned())),
                Err(e) => {
                    failed += 1;
                    out.errors.push((
                        note,
                        format!(
                            "This LaTeX image could not be saved to the media folder: {}",
                            e.message
                        ),
                    ));
                    first_failure.get_or_insert(e.message);
                }
            }
        }
        if let Some(first) = first_failure
            && failed == attempted
            && !cancelled
        {
            // Every other per-note error (phase-two refusals and render errors) is dropped with
            // the per-note write failures; the count says so.
            let dropped = out.errors.len().saturating_sub(failed);
            return Err(AppError::io(format!(
                "No LaTeX image could be saved to the media folder: {first}"
            ))
            .with_details(serde_json::json!({
                "reason": "latexStoreFailed",
                "failed": failed,
                "droppedNoteErrors": dropped,
            })));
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

/// The refusal message (Jade's own; Anki 26.09.4 has no command filter). For a listed command it
/// advises moving the command into a package; that advice does not fit the two pattern matches, `^^` notation and the
/// `\@input` family, so they get their own text.
fn forbidden_message(bad: &str) -> String {
    match bad {
        "^^" => "For security reasons, '^^' character notation is not allowed on cards. Type the \
                 character itself instead."
            .to_owned(),
        "\\@input" => "For security reasons, LaTeX's internal file commands ('\\@input' and \
                       similar) are not allowed on cards."
            .to_owned(),
        _ => format!(
            "For security reasons, '{bad}' is not allowed on cards. You can still use it by \
             placing the command in a different package, and importing that package in the LaTeX \
             header instead."
        ),
    }
}
