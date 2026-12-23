//! The template language and card rendering (ANALYSIS §12, §14; ARCHITECTURE §6).
//!
//! Owner: templates (P02.02 parser, P02.03 renderer, P02.09 card rendering + type-in).
//! Contract: master. The parse tree (`ParsedTemplate`) is the owner's to design.

use std::borrow::Cow;
use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::CardId;
use crate::notes::Note;
use crate::notetype::NotetypeKind;
use crate::text::encode_media_paths;

mod av;
mod card;
#[cfg(test)]
mod card_tests;
mod filters;
mod parser;
#[cfg(test)]
mod parser_tests;
mod render;
#[cfg(test)]
mod render_tests;
mod typeanswer;
#[cfg(test)]
mod typed_answer_tests;

pub use parser::SectionSigil;
pub(crate) use parser::{ParsedNode, ParsedTemplate, TemplateError, has_unclosed_handle};
pub(crate) use render::field_is_empty;

/// Values for special fields and side selection when rendering.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RenderContext {
    /// Field name → HTML.
    pub fields: HashMap<String, String>,
    /// 1-based card ordinal (cloze number).
    pub card_ord: u16,
    /// Rendering the answer side (enables `{{FrontSide}}`).
    pub answer_side: bool,
    /// Rendered question, for `{{FrontSide}}`.
    pub front_side: Option<String>,
    pub tags: String,
    pub notetype_name: String,
    pub deck_name: String,
    pub template_name: String,
    pub card_flag: u8,
    pub card_id: i64,
}

/// Renders a template string to HTML. Errors render inline (styled message), not `Err`;
/// `Err(TemplateError)` only for internal failures.
///
/// A template problem (syntax error, `{{}}`, unknown field) replaces the whole side with an
/// inline error block, as in Anki (ANALYSIS §12); rules in `render.rs`.
pub fn render_template(template: &str, ctx: &RenderContext) -> Result<String> {
    render::render_template(template, ctx)
}

/// Field names a template references (used by renames and card generation).
///
/// Every replacement and conditional key, deduplicated, in order of first appearance. Special
/// fields (`FrontSide`, `Tags`, …) are included; callers filter them. Fails with a
/// [`crate::error::AppErrorKind::TemplateError`] if the template doesn't parse (ANALYSIS §12).
pub fn template_field_refs(template: &str) -> Result<Vec<String>> {
    let parsed = ParsedTemplate::from_text(template)?;
    Ok(parsed.field_refs().into_iter().map(str::to_owned).collect())
}

/// An audio/TTS tag pulled out of card HTML.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum AvTag {
    /// `[sound:file]`.
    Sound { filename: String },
    /// `{{tts …}}`.
    Tts {
        text: String,
        lang: String,
        voices: Vec<String>,
        speed: f32,
    },
}

/// A card rendered for the card frame (ARCHITECTURE §6).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RenderedCard {
    /// Question HTML with AV tags replaced by replay-button markers.
    pub question_html: String,
    pub answer_html: String,
    /// Note type CSS.
    pub css: String,
    pub question_av_tags: Vec<AvTag>,
    pub answer_av_tags: Vec<AvTag>,
    pub notetype_kind: NotetypeKind,
    /// 0-based template ordinal.
    pub ord: u16,
    pub template_name: String,
    /// LaTeX images missing from the media folder (P12.04).
    pub latex_missing: bool,
    /// Set when the card would show nothing (Anki's `is_empty`, rslib template.rs:617-650):
    /// the card frame adds a localised message on both sides. `answer_html` is then empty.
    /// (CCR-EMPTY-CARD)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "specta", specta(optional))]
    pub empty: Option<EmptyCard>,
}

/// Why a rendered card is empty (CCR-EMPTY-CARD).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum EmptyCard {
    /// A normal card whose front template renders no non-empty field (not in browser mode).
    EmptyFront,
    /// A cloze card whose cloze `number` (ordinal + 1) is in none of the note's fields (Anki also
    /// reads the special fields).
    MissingCloze { number: u16 },
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RenderOptions {
    /// Use the browser templates when present.
    pub browser: bool,
    /// Question only.
    pub partial: bool,
    /// Previews of an unsaved note only (`render_note_preview`): replace blank fields with
    /// `(Name)` or a sample cloze, as Anki's `render_uncommitted_card(fill_empty)` (rslib
    /// notetype/render.rs:73-80). Ignored when rendering a saved card. (CCR-EMPTY-CARD)
    #[serde(default)]
    #[cfg_attr(feature = "specta", specta(optional))]
    pub fill_empty: bool,
}

/// Type-in comparison token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum DiffToken {
    Good(String),
    Bad(String),
    Missed(String),
}

/// The answer side with the type-in comparison filled in (STUDY-WIRE A1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TypedAnswer {
    /// Card HTML for the card frame only (ADR-0006).
    pub html: String,
    /// The same comparison as plain text. Correct: exactly one `Good`. Expected text: `Good` +
    /// `Missed`. Typed text: `Good` + `Bad`, except that with `nc`/`ci` a `Good` run has the
    /// expected answer's marks and case. Nothing typed: one `Missed`. No comparison on this card
    /// (or nothing expected and nothing typed): empty.
    pub tokens: Vec<DiffToken>,
}

/// Fills the type-in comparison into a rendered card's `answer_html` as Anki's reviewer does
/// (ANALYSIS §14). `typed` is untrusted plain text. HTML without a type-in field is unchanged.
pub fn render_typed_answer(answer_html: &str, typed: &str) -> TypedAnswer {
    card::fill_typed_answer(answer_html, typed)
}

impl Collection {
    /// Renders an existing card.
    pub fn render_card(&mut self, card_id: CardId, options: RenderOptions) -> Result<RenderedCard> {
        self.render_card_text(card_id, options).map(for_display)
    }

    /// [`Self::render_card`] with media names as the note has them, for text made from the card
    /// (browser cells).
    pub(crate) fn render_card_text(
        &mut self,
        card_id: CardId,
        options: RenderOptions,
    ) -> Result<RenderedCard> {
        let card = self
            .get_card(card_id)?
            .ok_or_else(|| AppError::not_found(format!("card {} not found", card_id.0)))?;
        let note = self
            .get_note(card.note_id)?
            .ok_or_else(|| AppError::not_found(format!("note {} not found", card.note_id.0)))?;
        let notetype = self.require_notetype_for_render(note.notetype_id)?;
        // `{{Deck}}` is the home deck, as in Anki (a filtered deck is temporary).
        let deck_name = self
            .get_deck(card.home_deck_id())?
            .map_or_else(missing_deck_name, |d| d.name);
        let info = card::CardInfo {
            template_idx: card.template_idx,
            deck_name,
            flags: card.flags,
            card_id: card.id.0,
        };
        let (mut card, latex) = card::render(&notetype, &note, info, options)?;
        card.latex_missing = self.latex_images_missing(&latex);
        Ok(card)
    }

    /// Renders an unsaved note's card `template_idx` (Add screen, editor preview).
    pub fn render_note_preview(
        &mut self,
        note: &Note,
        template_idx: u16,
        options: RenderOptions,
    ) -> Result<RenderedCard> {
        let notetype = self.require_notetype_for_render(note.notetype_id)?;
        let deck_name = self
            .get_deck(self.current_deck_id()?)?
            .map_or_else(missing_deck_name, |d| d.name);
        let info = card::CardInfo {
            template_idx,
            deck_name,
            flags: 0,
            card_id: 0,
        };
        // Anki's render_uncommitted_card(fill_empty) (rslib notetype/render.rs:73-80).
        let filled;
        let note = if options.fill_empty {
            let mut copy = note.clone();
            card::fill_empty_fields(&mut copy, &notetype, template_idx);
            filled = copy;
            &filled
        } else {
            note
        };
        let (mut card, latex) = card::render(&notetype, note, info, options)?;
        card.latex_missing = self.latex_images_missing(&latex);
        Ok(for_display(card))
    }

    /// Renders card `template_idx` of `note` with a (possibly unsaved) `notetype`: templates,
    /// fields and CSS come from the argument, never from the stored note type. Read-only: no
    /// transaction and no undo entry (note type manager live preview, CCR-20).
    pub fn render_notetype_preview(
        &mut self,
        notetype: &crate::notetype::Notetype,
        note: &Note,
        template_idx: usize,
        options: RenderOptions,
    ) -> Result<RenderedCard> {
        if notetype.fields.len() != note.fields.len() {
            return Err(AppError::invalid_input(format!(
                "note has {} fields but the note type has {}",
                note.fields.len(),
                notetype.fields.len()
            )));
        }
        // Cloze note types render every ordinal with their single template.
        let limit = if notetype.is_cloze() {
            usize::from(u16::MAX)
        } else {
            notetype.templates.len()
        };
        if notetype.templates.is_empty() || template_idx >= limit {
            return Err(AppError::invalid_input(format!(
                "card template {template_idx} is out of range ({} templates)",
                notetype.templates.len()
            )));
        }
        let deck_name = self
            .get_deck(self.current_deck_id()?)?
            .map_or_else(missing_deck_name, |d| d.name);
        let info = card::CardInfo {
            template_idx: template_idx as u16, // bounded above (<= u16::MAX)
            deck_name,
            flags: 0,
            card_id: 0,
        };
        // Blank fields show "(Name)" or a sample cloze, as in Anki's card layout screen
        // (render_uncommitted_card with fill_empty, rslib notetype/render.rs:73-80).
        let mut note = note.clone();
        card::fill_empty_fields(&mut note, notetype, info.template_idx);
        // Same as the other previews: flag LaTeX images that still need generating (P12.04).
        let (mut card, latex) = card::render(notetype, &note, info, options)?;
        card.latex_missing = self.latex_images_missing(&latex);
        Ok(for_display(card))
    }

    fn require_notetype_for_render(
        &self,
        id: crate::ids::NotetypeId,
    ) -> Result<crate::notetype::Notetype> {
        self.get_notetype(id)?
            .ok_or_else(|| AppError::not_found(format!("note type {} not found", id.0)))
    }
}

/// `card` as a web view shows it: its media paths encoded, on every surface (Study, the previews,
/// the browser and Insights).
fn for_display(mut card: RenderedCard) -> RenderedCard {
    for html in [&mut card.question_html, &mut card.answer_html] {
        if let Cow::Owned(encoded) = encode_media_paths(html) {
            *html = encoded;
        }
    }
    card
}

/// `{{Deck}}` (and `{{Subdeck}}`) when the deck is missing: Anki's add_special_fields uses
/// "(Deck)" (rslib notetype/render.rs:173-176).
fn missing_deck_name() -> String {
    "(Deck)".to_owned()
}
