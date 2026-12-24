//! Note types: fields, card templates, CSS (ANALYSIS §11).
//!
//! Owners: model + storage core-storage (P01.06, in `storage/notetype.rs`); stock types (P02.06)
//! and schema operations (P02.08) templates. Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{DeckId, NoteId, NotetypeId, Usn};
use crate::limits::{check_cut_mark, check_name_length, shown_name};
use crate::ops::{Op, OpOutput};
use crate::progress::JobContext;
use crate::time::{TimestampMillis, TimestampSecs};

/// Anki's field/template `config.id` (proto `NoteFieldConfig.id` tag 9, `CardTemplateConfig.id`
/// tag 8): a random full-range `i64` (rslib/src/notetype/fields.rs:41, templates.rs:96). Our IPC
/// casts bigints to JS numbers, which would round an id above 2^53 and break matching after one
/// round trip through the editor, so it travels (and is stored) as a decimal string. Reading
/// accepts a number too. `None` is not written, so rows saved before the id existed re-save
/// byte-identical.
pub(crate) mod config_id {
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(id: &Option<i64>, s: S) -> Result<S::Ok, S::Error> {
        match id {
            Some(id) => s.serialize_str(&id.to_string()),
            None => s.serialize_none(),
        }
    }

    /// Anything that isn't an exact `i64` (an integer number, or a string holding one) reads as
    /// `None` rather than failing the whole note type: "", 1.5, a number past `i64::MAX`, a bool.
    /// Anki's `default_on_invalid` does the same for this field (rslib/src/notetype/
    /// schema11.rs:257, rslib/src/serde.rs:14-21).
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
        let value = serde_json::Value::deserialize(d)?;
        Ok(exact_i64(&value))
    }

    /// The JSON value as an exact `i64`: an integer number, or a string of one; else `None`.
    pub(crate) fn exact_i64(value: &serde_json::Value) -> Option<i64> {
        match value {
            serde_json::Value::Number(n) => n.as_i64(),
            serde_json::Value::String(s) => s.parse().ok(),
            _ => None,
        }
    }

    /// A new field or template gets a random id, as Anki's `NoteField::new` /
    /// `CardTemplate::new` (fields.rs:41, templates.rs:96).
    pub(crate) fn random() -> Option<i64> {
        Some(rand::random())
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum NotetypeKind {
    #[default]
    Normal,
    Cloze,
}

/// Stock note types (ANALYSIS §11.4); kept in `original_stock_kind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum StockNotetypeKind {
    Basic,
    BasicAndReversed,
    BasicOptionalReversed,
    BasicTyping,
    Cloze,
    ImageOcclusion,
}

/// Field options (ANALYSIS §11.1).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NoteFieldConfig {
    pub sticky: bool,
    pub rtl: bool,
    pub font_name: String,
    pub font_size: u32,
    /// Placeholder text in the editor.
    pub description: String,
    pub plain_text: bool,
    pub collapsed: bool,
    pub exclude_from_search: bool,
    pub prevent_deletion: bool,
    /// Image occlusion field role.
    pub tag: Option<u32>,
    /// Anki's field id: matches a renamed field across imports; a decimal string over IPC
    /// (CCR-FIELD-ID).
    #[serde(default, with = "config_id", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "specta", specta(type = Option<String>))]
    pub id: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NoteField {
    /// Position; `None` for a field not yet saved.
    pub ord: Option<u32>,
    pub name: String,
    pub config: NoteFieldConfig,
}

/// Template options (ANALYSIS §11.2).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CardTemplateConfig {
    pub q_format: String,
    pub a_format: String,
    pub q_format_browser: String,
    pub a_format_browser: String,
    /// Deck override for cards of this template.
    pub target_deck_id: Option<DeckId>,
    pub browser_font_name: String,
    pub browser_font_size: u32,
    /// Anki's template id: matches a renamed template across imports; a decimal string over IPC
    /// (CCR-FIELD-ID).
    #[serde(default, with = "config_id", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "specta", specta(type = Option<String>))]
    pub id: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CardTemplate {
    pub ord: Option<u32>,
    pub name: String,
    pub mtime: TimestampSecs,
    pub usn: Usn,
    pub config: CardTemplateConfig,
}

/// Note type options (ANALYSIS §11.3).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NotetypeConfig {
    pub kind: NotetypeKind,
    /// The Browser's sort field. Sent to `update_notetype` (and `check_notetype_draft`) it is the
    /// field's position in that edited note type, so it can name a field added in the same edit;
    /// storage and import read it as the field's original `ord`, like Anki.
    pub sort_field_idx: u32,
    pub css: String,
    pub latex_pre: String,
    pub latex_post: String,
    pub latex_svg: bool,
    pub original_stock_kind: Option<StockNotetypeKind>,
    pub original_id: Option<NotetypeId>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Notetype {
    pub id: NotetypeId,
    pub name: String,
    pub mtime: TimestampSecs,
    pub usn: Usn,
    pub config: NotetypeConfig,
    pub fields: Vec<NoteField>,
    pub templates: Vec<CardTemplate>,
}

impl Notetype {
    /// True for cloze note types.
    pub fn is_cloze(&self) -> bool {
        self.config.kind == NotetypeKind::Cloze
    }
}

/// `TemplateIssue::UnclosedSection::sigil` (LINT-INVERTED-SIGIL).
pub use crate::template::SectionSigil;
pub use check::{NameProblem, NotetypeDraftCheck, check_notetype_draft};
pub use lint::{CardTypeIssues, TemplateIssue};
pub use validate::SPECIAL_FIELDS;

/// A note type with usage count (note types manager).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NotetypeNameIdUse {
    pub id: NotetypeId,
    pub name: String,
    pub use_count: u32,
}

/// Mapping for "Change Note Type" (P02.08): for each new field/template, the old index or `None`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ChangeNotetypeRequest {
    /// `schema_modified()` when the mapping was made ([`NotetypeChangeDefaults::current_schema`]).
    pub current_schema: TimestampMillis,
    pub note_ids: Vec<NoteId>,
    pub old_notetype_id: NotetypeId,
    pub new_notetype_id: NotetypeId,
    pub new_fields: Vec<Option<u32>>,
    pub new_templates: Option<Vec<Option<u32>>>,
}

/// The mapping Change Note Type starts from, in [`ChangeNotetypeRequest`]'s shape: items with the
/// same name line up, then the rest in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NotetypeChangeDefaults {
    /// The schema the mapping belongs to; send it back with the request.
    pub current_schema: TimestampMillis,
    pub new_fields: Vec<Option<u32>>,
    /// `None` when either note type is cloze: card types can't be mapped then.
    pub new_templates: Option<Vec<Option<u32>>>,
}

/// The refusal of a copy or mapping loaded before a note type changed.
fn notetype_changed() -> crate::error::AppError {
    crate::error::AppError::conflict("a note type changed after it was loaded; load it again")
        .with_details(serde_json::json!({ "code": "notetypeChanged" }))
}

mod check;
#[cfg(test)]
mod check_tests;
#[cfg(test)]
mod config_id_tests;
mod lint;
#[cfg(test)]
mod lint_tests;
mod merge;
mod schema;
pub(crate) use schema::SchemaSave;
#[cfg(test)]
mod schema_tests;
mod stock;
pub(crate) mod stock_css;
#[cfg(test)]
mod stock_css_tests;
#[cfg(test)]
mod stock_tests;
mod validate;
#[cfg(test)]
mod validate_tests;

/// Whether a save runs the template checks (§11.7). Anki's `skip_checks`: only the user ops run
/// them; import, sync, Check Database and stock types skip them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TemplateChecks {
    Run,
    Skip,
}

/// The mtimes a save stores. `Package`: the `.apkg` import's add and non-merge update keep the
/// package's note type and template mtimes (usn still -1), as Anki's `add_notetype` and
/// `update_notetype(.., modified = false)` (apkg/import/notes.rs:204-227) store them untouched,
/// and write even when the content is unchanged (real Anki: `apkg_mtime.json`
/// `notetypeScenarios`), except that a name made unique with `+` stamps the note type now, as
/// Anki's `ensure_notetype_name_unique` (`notetypeNameScenarios` n4). `Merged`: the `.apkg`
/// merge import's save (`SchemaSave::Import`) always writes, even unchanged, with the note type
/// stamped now (usn -1) and the templates' mtime and usn as given, unstamped, as Anki's
/// `update_or_merge_notetype` -> `update_notetype(.., modified = true)` in every update mode
/// (apkg/import/notes.rs:228-253; real Anki: `notetypeScenarios` `*+merge`). Every other save
/// stamps `Now` and skips an unchanged note type.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SaveMtime {
    Now,
    Package,
    Merged,
}

/// [`SaveMtime::Package`]: `prepared` takes `package`'s mtimes (templates by position, which
/// normalising keeps); usn stays the save's.
fn keep_package_mtimes(prepared: &mut Notetype, package: &Notetype) {
    prepared.mtime = package.mtime;
    for (template, theirs) in prepared.templates.iter_mut().zip(&package.templates) {
        template.mtime = theirs.mtime;
        template.usn = Usn::PENDING;
    }
}

/// [`SaveMtime::Merged`]: `prepared`'s templates take `given`'s mtime and usn (by position, which
/// normalising keeps), undoing the stamp normalising gives a changed template.
fn keep_given_templates(prepared: &mut Notetype, given: &Notetype) {
    for (template, theirs) in prepared.templates.iter_mut().zip(&given.templates) {
        template.mtime = theirs.mtime;
        template.usn = theirs.usn;
    }
}

// Storage (core-storage, P01.06).
impl Collection {
    /// A note type by id.
    pub fn get_notetype(&self, id: NotetypeId) -> Result<Option<Notetype>> {
        self.storage.get_notetype(id)
    }

    /// A note type by name (unicase).
    pub fn get_notetype_by_name(&self, name: &str) -> Result<Option<Notetype>> {
        let name = crate::text::normalize_to_nfc(name);
        match self.storage.get_notetype_id(&name)? {
            Some(id) => self.storage.get_notetype(id),
            None => Ok(None),
        }
    }

    /// All note types with note counts, sorted by name. A name past the length limit is shortened
    /// (NAME-CAP); [`Self::get_notetype`] has the real one.
    pub fn get_notetype_names(&self) -> Result<Vec<NotetypeNameIdUse>> {
        let mut names = self.storage.get_notetype_names_with_use()?;
        for entry in &mut names {
            if let Some(cut) = crate::limits::cut_name(&entry.name) {
                entry.name = cut;
            }
        }
        Ok(names)
    }

    /// Inserts a note type (id assigned if 0; unicase-unique name; contiguous ords).
    /// Call inside `transact`; use `add_notetype` for the user op.
    ///
    /// Like Anki, a clashing name gets `+` appended. On success `notetype` holds exactly what
    /// was stored (id, name, ords, `mtime = now`, `usn = -1`, template stamps). A non-zero id
    /// that is already taken is a `Conflict`.
    pub fn add_notetype_inner(&mut self, notetype: &mut Notetype) -> Result<()> {
        self.add_notetype_with(notetype, TemplateChecks::Skip, SaveMtime::Now)
    }

    /// [`Collection::add_notetype_inner`] for the `.apkg` import: the package's mtimes are kept.
    pub(crate) fn add_notetype_imported(&mut self, notetype: &mut Notetype) -> Result<()> {
        self.add_notetype_with(notetype, TemplateChecks::Skip, SaveMtime::Package)
    }

    /// `add_notetype_inner`, with the template checks (§11.7) run where Anki's
    /// `prepare_for_update` runs them: after normalising, before the id and the unique name.
    fn add_notetype_with(
        &mut self,
        notetype: &mut Notetype,
        checks: TemplateChecks,
        mtime: SaveMtime,
    ) -> Result<()> {
        let now = self.now_secs();
        let mut prepared = notetype.clone();
        crate::storage::normalize_notetype_for_save(&mut prepared, None, now)?;
        if checks == TemplateChecks::Run {
            validate::check_templates(&prepared)?;
        }
        if prepared.id.0 == 0 {
            let Collection {
                state,
                storage,
                clock,
                ..
            } = self;
            prepared.id = state.ids.next(clock.as_ref(), |candidate| {
                storage.notetype_exists(candidate)
            })?;
        } else if self.storage.notetype_exists(prepared.id.0)? {
            return Err(crate::error::AppError::conflict(format!(
                "note type {} already exists",
                prepared.id
            )));
        }
        let renamed = self.unique_notetype_name(&mut prepared)?;
        prepared.mtime = now;
        prepared.usn = Usn::PENDING;
        if mtime == SaveMtime::Package {
            keep_package_mtimes(&mut prepared, notetype);
            if renamed {
                prepared.mtime = now;
            }
        }
        self.storage.put_notetype(&prepared)?;
        *notetype = prepared;
        Ok(())
    }

    /// Writes a note type row set. Call inside `transact`.
    ///
    /// The stored copy is normalized like [`Collection::add_notetype_inner`] (clashing name gets
    /// `+`, ords renumbered, changed templates stamped), so re-read it with `get_notetype`.
    /// Nothing is written if the content is unchanged; otherwise `mtime = now`, `usn = -1`.
    /// If the stored sort field moved while the incoming field ords are unchanged, the schema is
    /// marked modified and every note of the type gets its `sfld`/`csum` refilled (Anki
    /// `update_notes_for_changed_fields`, rslib/src/notetype/schemachange.rs:76-94); the notes'
    /// mtime/usn are kept.
    ///
    /// If any template front (`q_format`) changed or the template count changed, the missing
    /// cards are generated (Anki `update_cards_for_changed_templates` -> `should_generate_cards`,
    /// schemachange.rs:155-167, then `generate_cards_for_notetype`, cardgen.rs:269-290): every
    /// note of the type that has cards, in note id order, except a normal note with as many
    /// cards as templates. No deck is passed (Anki passes `None`, not the "last deck added to"),
    /// so a card goes to its template's deck, else the deck the note's cards share, else Default.
    /// Nothing is removed. A new sibling shares the position of the note's first new card in card
    /// id order, with Anki's `odue`/`due` rule (rslib/src/storage/notetype/existing_cards.sql).
    ///
    /// Callers pass an equal-schema note type (same fields and templates at the same positions),
    /// as the `.apkg` import does (Anki `equal_schema`, apkg/import/notes.rs:594-607). Changed
    /// field or template ords are NOT remapped here: notes and cards keep their old layout (the
    /// user op `update_notetype` remaps, and so does a merge-mode import, through
    /// `update_notetype_schema(.., SchemaSave::Import)`).
    pub fn update_notetype_inner(&mut self, notetype: &Notetype) -> Result<()> {
        self.update_notetype_inner_with(notetype, &JobContext::none(), SaveMtime::Now)
    }

    /// [`Collection::update_notetype_inner`] whose card generation reports to and can be
    /// cancelled through `job` (the `.apkg` import's, APKG-UPDATE-CANCEL), storing `mtime`.
    pub(crate) fn update_notetype_inner_with(
        &mut self,
        notetype: &Notetype,
        job: &JobContext,
        mtime: SaveMtime,
    ) -> Result<()> {
        let original = self.storage.get_notetype(notetype.id)?.ok_or_else(|| {
            crate::error::AppError::not_found(format!("note type {} not found", notetype.id))
        })?;
        let now = self.now_secs();
        let mut prepared = notetype.clone();
        crate::storage::normalize_notetype_for_save(&mut prepared, Some(&original), now)?;
        let sort_moved = prepared.config.sort_field_idx != original.config.sort_field_idx;
        // Anki `should_generate_cards` / `template_fronts_are_identical` (schemachange.rs:162-183).
        let fronts_changed = !prepared
            .templates
            .iter()
            .map(|t| &t.config.q_format)
            .eq(original.templates.iter().map(|t| &t.config.q_format));
        // What the card generation below reads; the write only changes the name and stamps.
        let for_cardgen = fronts_changed.then(|| prepared.clone());
        self.put_normalized_notetype(prepared, &original, now, mtime, notetype)?;
        // Anki `update_notes_for_changed_fields` (rslib/src/notetype/schemachange.rs:76-94): with
        // the field ords unchanged, a moved sort field marks the schema modified and refills every
        // note's sfld/csum. Changed ords are not remapped here (APKG-UPDATE-REORDER).
        if sort_moved && !ords_changed(&notetype.fields, original.fields.len()) {
            self.set_schema_modified()?;
            let stored = self.storage.get_notetype(notetype.id)?.ok_or_else(|| {
                crate::error::AppError::not_found(format!("note type {} not found", notetype.id))
            })?;
            for nid in self.note_ids_of_notetype(notetype.id)? {
                if let Some(mut note) = self.storage.get_note(nid)? {
                    crate::storage::fill_sort_field_and_checksum(&mut note, &stored);
                    self.storage.put_note(&note)?;
                }
            }
        }
        if let Some(held) = for_cardgen {
            self.generate_cards_for_notetype_import(&held, job)?;
        }
        Ok(())
    }

    /// Anki `generate_cards_for_notetype` (cardgen.rs:269-290) as an import runs it: templates
    /// parsed once, the cards of the whole note type read in one query (notes without cards
    /// aren't in it), one note read per note that may lack a card, and no deck passed (a card
    /// goes to its template's deck, else the deck the note's cards share, else Default).
    /// Reports to `job` and stops when it is cancelled ([`card_generation_tick`]).
    pub(crate) fn generate_cards_for_notetype_import(
        &mut self,
        held: &Notetype,
        job: &JobContext,
    ) -> Result<()> {
        let ctx = crate::cardgen::CardGenContext::new(held);
        let notes = self.existing_cards_for_notetype(held.id)?;
        let total = notes.len();
        for (i, (nid, existing)) in notes.into_iter().enumerate() {
            card_generation_tick(job, i, total)?;
            if !held.is_cloze() && existing.len() == held.templates.len() {
                continue;
            }
            if let Some(note) = self.storage.get_note(nid)? {
                self.generate_cards_for_note_with(&ctx, &note, &existing, DeckId::DEFAULT)?;
            }
        }
        Ok(())
    }

    /// The end of [`Collection::update_notetype_inner`]: `prepared` is already normalised
    /// against `original` (and checked, for the user op); makes its name unique and writes it
    /// unless nothing changed (`SaveMtime::Now`). `Package` and `Merged` always write, taking
    /// mtimes from `given` (the caller's struct before normalising) as [`SaveMtime`] says.
    fn put_normalized_notetype(
        &mut self,
        mut prepared: Notetype,
        original: &Notetype,
        now: TimestampSecs,
        mtime: SaveMtime,
        given: &Notetype,
    ) -> Result<()> {
        let renamed = self.unique_notetype_name(&mut prepared)?;
        match mtime {
            SaveMtime::Package => {
                prepared.usn = Usn::PENDING;
                keep_package_mtimes(&mut prepared, given);
                if renamed {
                    prepared.mtime = now;
                }
                return self.storage.put_notetype(&prepared);
            }
            SaveMtime::Merged => {
                keep_given_templates(&mut prepared, given);
                prepared.mtime = now;
                prepared.usn = Usn::PENDING;
                return self.storage.put_notetype(&prepared);
            }
            SaveMtime::Now => {}
        }
        if crate::storage::same_content(&prepared, original) {
            return Ok(());
        }
        prepared.mtime = now;
        prepared.usn = Usn::PENDING;
        self.storage.put_notetype(&prepared)
    }

    /// Anki's `ensure_notetype_name_unique` (notetype/mod.rs:721-738): append `+` while another
    /// note type has the name. Returns whether it did: Anki then marks the type modified
    /// (mtime = now, `set_modified`), which a package save must not override.
    fn unique_notetype_name(&self, notetype: &mut Notetype) -> Result<bool> {
        let mut renamed = false;
        loop {
            match self.storage.get_notetype_id(&notetype.name)? {
                Some(id) if id != notetype.id => {
                    notetype.name.push('+');
                    renamed = true;
                }
                _ => return Ok(renamed),
            }
        }
    }
}

/// Notes between two progress reports and cancel checks in an import's card generation.
const CARD_GENERATION_TICK: usize = 256;

/// Before note `i` of `total` in an import's card generation: every [`CARD_GENERATION_TICK`]
/// notes, the first included (so a short loop still sees a cancel), reports progress and then
/// returns `Interrupted` if the job was cancelled; the import's one transaction rolls back.
/// Anki checks progress and cancel per note (`ThrottlingProgressHandler` incrementor,
/// rslib/src/import_export/package/apkg/import/notes.rs:344-346).
pub(crate) fn card_generation_tick(job: &JobContext, i: usize, total: usize) -> Result<()> {
    if i.is_multiple_of(CARD_GENERATION_TICK) {
        let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
        job.report(
            crate::import_export::progress_label::IMPORTING_CARDS,
            count(i),
            Some(count(total)),
        );
        job.check_cancelled()?;
    }
    Ok(())
}

/// Anki `ords_changed` (rslib/src/notetype/schemachange.rs:18-24): the incoming field ords are
/// not exactly `0..previous_len`.
fn ords_changed(fields: &[NoteField], previous_len: usize) -> bool {
    fields.len() != previous_len
        || fields
            .iter()
            .enumerate()
            .any(|(i, f)| f.ord.and_then(|o| usize::try_from(o).ok()) != Some(i))
}

/// Refuses a user op that makes the note type's name, a field's or a card template's too long
/// (NAME-CAP); one that is stored too long already doesn't block the save.
fn check_name_lengths(notetype: &Notetype, original: Option<&Notetype>) -> Result<()> {
    check_name_length(&notetype.name, original.map(|o| o.name.as_str()))?;
    let stored = |ord: Option<u32>| ord.and_then(|o| usize::try_from(o).ok());
    for field in &notetype.fields {
        let old = stored(field.ord).and_then(|o| original?.fields.get(o));
        check_name_length(&field.name, old.map(|f| f.name.as_str()))?;
    }
    for template in &notetype.templates {
        let old = stored(template.ord).and_then(|o| original?.templates.get(o));
        check_name_length(&template.name, old.map(|t| t.name.as_str()))?;
    }
    Ok(())
}

/// Field and template ids come from core only (CCR-FIELD-ID): for a user op, a field or template
/// that already exists (its `ord` names one in `original`) keeps the stored id, whatever the
/// client sent; a new one (`ord` `None`, or no `original`) gets a random id, as Anki's
/// `NoteField::new` / `CardTemplate::new` (rslib/src/notetype/fields.rs:41, templates.rs:96).
/// Not used by import, which keeps the package's ids.
fn assign_config_ids(notetype: &mut Notetype, original: Option<&Notetype>) {
    for field in &mut notetype.fields {
        let stored = field
            .ord
            .and_then(|o| original?.fields.get(o as usize))
            .map(|f| f.config.id);
        field.config.id = stored.unwrap_or_else(config_id::random);
    }
    for template in &mut notetype.templates {
        let stored = template
            .ord
            .and_then(|o| original?.templates.get(o as usize))
            .map(|t| t.config.id);
        template.config.id = stored.unwrap_or_else(config_id::random);
    }
}

// Operations (templates, P02.06 / P02.08).
impl Collection {
    /// Inserts the stock note types into a new collection.
    /// Not an undoable op: call it while creating the collection (or inside `transact`).
    pub fn add_stock_notetypes(&mut self) -> Result<()> {
        // Ids just below "now" so the shared id generator (and the first user ids, e.g.
        // revlog id = answer ms) is untouched; a taken id falls back to the generator.
        let base = self.now_millis().0 - stock::ALL_STOCK_KINDS.len() as i64;
        for (kind, offset) in stock::ALL_STOCK_KINDS.into_iter().zip(0i64..) {
            let mut notetype = stock::stock_notetype(kind);
            let id = base + offset;
            if id > 0 && !self.storage.notetype_exists(id)? {
                notetype.id = NotetypeId(id);
            }
            self.add_notetype_inner(&mut notetype)?;
        }
        Ok(())
    }

    /// Test helper: removes every note type (e.g. the stock ones) for tests that need an
    /// empty notetype table.
    #[cfg(test)]
    pub(crate) fn remove_all_notetypes_for_test(&mut self) -> Result<()> {
        for entry in self.get_notetype_names()? {
            self.storage.remove_notetype(entry.id)?;
        }
        Ok(())
    }

    /// A fresh stock note type (not saved).
    pub fn stock_notetype(&self, kind: StockNotetypeKind) -> Result<Notetype> {
        Ok(stock::stock_notetype(kind))
    }

    /// Adds a note type as a user op. Its card templates must pass the template checks
    /// (ANALYSIS §11.7): `TemplateError` with `details.code = "cardType"` otherwise.
    pub fn add_notetype(&mut self, notetype: Notetype) -> Result<OpOutput<NotetypeId>> {
        self.transact(Op::AddNotetype, |col| {
            let mut notetype = notetype;
            check_name_lengths(&notetype, None)?;
            assign_config_ids(&mut notetype, None);
            col.add_notetype_with(&mut notetype, TemplateChecks::Run, SaveMtime::Now)?;
            Ok(notetype.id)
        })
    }

    /// Saves a note type: field/template add/rename/remove/reorder rewrite notes and cards;
    /// renames update `{{Field}}` references; schema changes bump `col.scm`. The saved card
    /// templates must pass the template checks (ANALYSIS §11.7), even when nothing changed.
    /// `config.sort_field_idx` is a position in `notetype.fields`, not an original `ord`.
    ///
    /// `notetype` is an edited copy of what `get_notetype` returned, with its `mtime`. If the
    /// stored note type was changed since (undo, another window, an import), the copy's `ord`s
    /// may name other fields and templates, so the save is refused with `Conflict`
    /// (`details.code = "notetypeChanged"`) before anything is written. Anki has no such check:
    /// its editors are modal. `mtime` is in seconds; two saves within one second look the same.
    pub fn update_notetype(&mut self, notetype: Notetype) -> Result<OpOutput<()>> {
        self.transact(Op::UpdateNotetype, |col| {
            let mut notetype = notetype;
            let original = col.storage.get_notetype(notetype.id)?;
            if original.as_ref().is_some_and(|o| o.mtime != notetype.mtime) {
                return Err(notetype_changed());
            }
            if let Some(original) = &original {
                // The screen has the name from the list, which is shortened (NAME-CAP).
                if shown_name(&original.name) == notetype.name {
                    notetype.name.clone_from(&original.name);
                }
                check_cut_mark(&notetype.name, &original.name)?;
            }
            check_name_lengths(&notetype, original.as_ref())?;
            assign_config_ids(&mut notetype, original.as_ref());
            col.update_notetype_schema(&notetype, schema::SchemaSave::UserOp, &JobContext::none())
        })
    }

    /// Cards that would be deleted by saving `notetype` (removed templates), for confirmation.
    pub fn notetype_update_card_removals(&self, notetype: &Notetype) -> Result<u32> {
        self.card_removals_inner(notetype)
    }

    /// Clones a note type under `new_name`; the copy must pass the template checks (§11.7).
    pub fn clone_notetype(
        &mut self,
        id: NotetypeId,
        new_name: &str,
    ) -> Result<OpOutput<NotetypeId>> {
        check_name_length(new_name, None)?;
        self.transact(Op::AddNotetype, |col| {
            col.clone_notetype_inner(id, new_name)
        })
    }

    /// Deletes a note type and all its notes.
    pub fn remove_notetype(&mut self, id: NotetypeId) -> Result<OpOutput<()>> {
        self.transact(Op::RemoveNotetype, |col| col.remove_notetype_inner(id))
    }

    /// The mapping to offer first when changing notes of type `old` to `new` (Anki's
    /// `notetype_change_info`): same names line up, then the rest in order.
    pub fn notetype_change_defaults(
        &self,
        old: NotetypeId,
        new: NotetypeId,
    ) -> Result<NotetypeChangeDefaults> {
        self.change_defaults_inner(old, new)
    }

    /// Changes the note type of notes with field/template mapping. The mapping names positions, so
    /// one made before the schema changed (`request.current_schema` isn't the stored stamp) is
    /// refused with `Conflict` (`details.code = "notetypeChanged"`) before anything is written, as
    /// in Anki (rslib/src/notetype/notetypechange.rs:216-219).
    pub fn change_notetype(&mut self, request: ChangeNotetypeRequest) -> Result<OpOutput<()>> {
        self.transact(Op::ChangeNotetype, |col| {
            col.change_notetype_inner(&request, SchemaSave::UserOp, &JobContext::none())
        })
    }
}
