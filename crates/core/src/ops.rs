//! Operations and change sets (ADR-0003).
//!
//! Every mutating core function runs as `col.transact(Op::…, |col| …)`: one SQLite transaction,
//! one undo entry (unless [`Op::SkipUndo`]), and an [`OpChanges`] describing what changed. The UI
//! maps `OpChanges` to TanStack Query invalidations; there is no other "something changed" channel.
//!
//! Owner: master (shared contract file). Adding an `Op` variant is a CCR; prefer [`Op::Custom`]
//! only for rare, plugin-originated operations.

use serde::{Deserialize, Serialize};

/// A user-level operation. Its label is shown in Undo/Redo menus and toasts ("Undo Answer Card").
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Op {
    // Decks and presets (core-storage)
    AddDeck,
    RenameDeck,
    ReparentDecks,
    RemoveDecks,
    UpdateDeck,
    SetCurrentDeck,
    AddDeckConfig,
    UpdateDeckConfig,
    RemoveDeckConfig,
    // Config, tags, media, maintenance (core-storage)
    UpdateConfig,
    RenameTag,
    ReparentTags,
    RemoveTags,
    ClearUnusedTags,
    SetTagCollapsed,
    CheckDatabase,
    CheckMedia,
    EmptyCards,
    // Notes and note types (templates)
    AddNote,
    UpdateNote,
    RemoveNotes,
    AddNotetype,
    UpdateNotetype,
    RemoveNotetype,
    ChangeNotetype,
    ImageOcclusion,
    // Scheduling (scheduler)
    AnswerCard,
    Bury,
    Unbury,
    Suspend,
    Unsuspend,
    SetDueDate,
    Forget,
    RepositionNew,
    SetFlag,
    BuildFilteredDeck,
    EmptyFilteredDeck,
    UpdateMemoryStates,
    RescheduleCards,
    // Browser bulk operations (queues-search)
    SetDeck,
    AddTags,
    RemoveTagsFromNotes,
    ClearTags,
    ReplaceTags,
    ToggleMark,
    FindAndReplace,
    // Interop and sync
    Import,
    // A non-undoable op: runs in a transaction and reports changes, but clears the undo stack.
    SkipUndo,
    /// Rare operations without a dedicated variant (e.g. from plugins). The string is an i18n key.
    Custom(String),
}

impl Op {
    /// The i18n key of this op's label (`ops.answerCard`, …). The UI translates it.
    pub fn label_key(&self) -> String {
        match self {
            Op::Custom(key) => key.clone(),
            other => {
                let name = serde_json::to_value(other)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_owned))
                    .unwrap_or_default();
                format!("ops.{name}")
            }
        }
    }

    /// False for [`Op::SkipUndo`]: the op clears the undo stack instead of adding to it.
    pub fn is_undoable(&self) -> bool {
        !matches!(self, Op::SkipUndo)
    }
}

/// What an operation changed. Each flag maps to a set of UI queries to invalidate.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct OpChanges {
    /// Card rows (scheduling, deck, flags, queue).
    pub cards: bool,
    /// Note rows (fields, tags).
    pub notes: bool,
    /// Decks (names, tree, options link, counters).
    pub decks: bool,
    /// The tag registry.
    pub tags: bool,
    /// Note types (fields, templates, CSS).
    pub notetypes: bool,
    /// Collection config values.
    pub config: bool,
    /// Deck option presets.
    pub deck_config: bool,
    /// The study queues must be rebuilt (anything affecting what is due, limits or order).
    pub study_queues: bool,
    /// Browser rows may show different values.
    pub browser_table: bool,
    /// Rendered note text changed (editor, previews, reviewer).
    pub note_text: bool,
    /// The collection's modification time changed (always true for a real mutation).
    pub mtime: bool,
}

impl OpChanges {
    /// No changes (a no-op, e.g. saving an unchanged note).
    pub fn none() -> Self {
        Self::default()
    }

    /// True if nothing changed.
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Union of two change sets.
    #[must_use]
    pub fn merged(self, other: &OpChanges) -> Self {
        Self {
            cards: self.cards || other.cards,
            notes: self.notes || other.notes,
            decks: self.decks || other.decks,
            tags: self.tags || other.tags,
            notetypes: self.notetypes || other.notetypes,
            config: self.config || other.config,
            deck_config: self.deck_config || other.deck_config,
            study_queues: self.study_queues || other.study_queues,
            browser_table: self.browser_table || other.browser_table,
            note_text: self.note_text || other.note_text,
            mtime: self.mtime || other.mtime,
        }
    }
}

/// Result of a mutation: its output plus what changed and which op ran.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct OpOutput<T> {
    /// The op's return value.
    pub output: T,
    /// What changed.
    pub changes: OpChanges,
    /// The op that ran (for undo toasts).
    pub op: Op,
    /// The number of the undo entry this op left, or `None` when it left none of its own (nothing
    /// changed, not undoable, an undo, or part of an outer op). See `Collection::undo_refusing`.
    pub undo_step: Option<u32>,
}

impl<T> OpOutput<T> {
    /// Maps the output, keeping the changes.
    pub fn map<U>(self, f: impl FnOnce(T) -> U) -> OpOutput<U> {
        OpOutput {
            output: f(self.output),
            changes: self.changes,
            op: self.op,
            undo_step: self.undo_step,
        }
    }
}

/// Labels for the Undo/Redo menu items, `None` when unavailable.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct UndoStatus {
    /// Op that `undo()` would revert.
    pub undo: Option<Op>,
    /// Op that `redo()` would re-apply.
    pub redo: Option<Op>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn label_keys_are_camel_case_i18n_keys() {
        assert_eq!(Op::AnswerCard.label_key(), "ops.answerCard");
        assert_eq!(Op::RemoveDecks.label_key(), "ops.removeDecks");
        assert_eq!(
            Op::Custom("plugin.x.doThing".into()).label_key(),
            "plugin.x.doThing"
        );
    }

    #[test]
    fn skip_undo_is_not_undoable() {
        assert!(!Op::SkipUndo.is_undoable());
        assert!(Op::AnswerCard.is_undoable());
    }

    #[test]
    fn changes_merge_and_emptiness() {
        let a = OpChanges {
            cards: true,
            ..OpChanges::none()
        };
        let b = OpChanges {
            decks: true,
            ..OpChanges::none()
        };
        let merged = a.merged(&b);
        assert!(merged.cards && merged.decks && !merged.notes);
        assert!(OpChanges::none().is_empty());
        assert!(!merged.is_empty());
    }

    #[test]
    fn op_changes_serialise_camel_case() {
        let json = serde_json::to_value(OpChanges {
            study_queues: true,
            ..OpChanges::none()
        })
        .unwrap();
        assert_eq!(json["studyQueues"], true);
        assert_eq!(json["deckConfig"], false);
    }
}
