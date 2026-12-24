//! Deferred FSRS memory-state recompute (A-HOOK-FSRS).
//!
//! Enabling FSRS or changing a preset's FSRS inputs only records a *pending* marker inside the
//! config / preset op (so it stays one undo step and returns immediately). The recompute itself
//! runs later through [`Collection::run_pending_fsrs_recompute`], which the app drives as a
//! cancellable job. It is a single transaction: a cancelled run commits nothing and the marker
//! stays, so the next run (or the next open) finishes it. The finished run is its own undo entry;
//! undoing it also restores the marker, keeping states and marker consistent.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::config::BoolKey;
use crate::error::Result;
use crate::ids::{DeckConfigId, DeckId};
use crate::ops::{Op, OpOutput};
use crate::progress::JobContext;
use crate::scheduler::fsrs::{DeckFsrsInputs, FsrsScope};

/// Config key holding the marker (collection-local bookkeeping).
pub(crate) const PENDING_KEY: &str = "fsrsRecomputePending";

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Pending {
    /// Every card needs a recompute (FSRS toggled).
    all: bool,
    /// Presets whose cards need a recompute.
    presets: Vec<i64>,
    /// Decks (without their subdecks) whose cards need a recompute.
    #[serde(default)]
    decks: Vec<DeckId>,
}

impl Pending {
    /// Each preset and deck once.
    fn deduplicated(mut self) -> Self {
        self.presets.sort_unstable();
        self.presets.dedup();
        self.decks.sort_unstable_by_key(|id| id.0);
        self.decks.dedup();
        self
    }

    fn is_empty(&self) -> bool {
        !self.all && self.presets.is_empty() && self.decks.is_empty()
    }
}

/// The marker a restored collection starts with when the package's holds `value`: every card, or
/// `None` when nothing waited. The package's own lists are not taken over.
pub(crate) fn restored_marker(value: &str) -> Result<Option<String>> {
    let pending: Pending = serde_json::from_str(value).unwrap_or_default();
    if pending.is_empty() {
        return Ok(None);
    }
    let all = Pending {
        all: true,
        ..Pending::default()
    };
    Ok(Some(serde_json::to_string(&all)?))
}

impl Collection {
    fn read_pending(&self) -> Result<Pending> {
        Ok(self
            .get_config_json(PENDING_KEY)?
            .and_then(|v| serde_json::from_value::<Pending>(v).ok())
            .unwrap_or_default()
            .deduplicated())
    }

    fn write_pending(&mut self, pending: &Pending) -> Result<()> {
        let value = serde_json::to_value(pending)?;
        self.put_config_json_if_changed(PENDING_KEY, &value)?;
        Ok(())
    }

    /// Marks the whole collection for recompute. Call inside the op that changed FSRS on/off.
    pub(crate) fn mark_fsrs_recompute_all(&mut self) -> Result<()> {
        let mut pending = self.read_pending()?;
        pending.all = true;
        self.write_pending(&pending)
    }

    /// Marks one preset's cards for recompute. Call inside the op that changed the preset.
    pub(crate) fn mark_fsrs_recompute_preset(&mut self, id: DeckConfigId) -> Result<()> {
        let mut pending = self.read_pending()?;
        if !pending.presets.contains(&id.0) {
            pending.presets.push(id.0);
        }
        self.write_pending(&pending)
    }

    /// Marks the decks whose memory states depend on something that is no longer as in `before`
    /// (parameters or effective retention, Anki rslib/src/deckconfig/update.rs:254-262). Call
    /// inside the op that changed them. With FSRS off there is nothing to do: turning it on
    /// marks everything.
    pub(crate) fn mark_fsrs_recompute_if_changed(
        &mut self,
        before: &[DeckFsrsInputs],
    ) -> Result<()> {
        if !self.get_bool(BoolKey::Fsrs)? {
            return Ok(());
        }
        let mut pending = self.read_pending()?;
        for (deck, change) in self.fsrs_inputs_changed_since(before)? {
            if change.memory && !pending.decks.contains(&deck) {
                pending.decks.push(deck);
            }
        }
        if pending.decks.is_empty() {
            return Ok(());
        }
        self.write_pending(&pending)
    }

    /// `deck` stops using preset `from`: a recompute still waiting for that preset stays with the
    /// deck. Its new preset may have equal inputs, so comparing those can't tell. Call inside the
    /// op that moves the deck.
    pub(crate) fn keep_fsrs_recompute_of_deck(
        &mut self,
        deck: DeckId,
        from: DeckConfigId,
    ) -> Result<()> {
        let mut pending = self.read_pending()?;
        if !pending.presets.contains(&from.0) || pending.decks.contains(&deck) {
            return Ok(());
        }
        pending.decks.push(deck);
        self.write_pending(&pending)
    }

    /// True if a recompute is waiting (after enabling FSRS, a parameter change, or a cancel).
    pub fn has_pending_fsrs_recompute(&self) -> Result<bool> {
        Ok(!self.read_pending()?.is_empty())
    }

    /// Runs the pending recompute as one transaction, reporting progress and honouring
    /// cancellation. Returns the number of cards written (0 and no undo entry if nothing was
    /// pending). On cancel nothing is committed and the marker remains.
    pub fn run_pending_fsrs_recompute(&mut self, job: &JobContext) -> Result<OpOutput<u32>> {
        if !self.has_pending_fsrs_recompute()? {
            return Ok(OpOutput {
                output: 0,
                changes: Default::default(),
                op: Op::UpdateMemoryStates,
                undo_step: None,
            });
        }
        self.transact(Op::UpdateMemoryStates, |col| {
            let pending = col.read_pending()?;
            let mut written = 0;
            if pending.all {
                written += col
                    .recompute_memory_states(FsrsScope::Search(String::new()), job)?
                    .output;
            } else {
                for raw in &pending.presets {
                    let id = DeckConfigId(*raw);
                    if col.get_deck_config(id)?.is_some() {
                        written += col
                            .recompute_memory_states(FsrsScope::Preset(id), job)?
                            .output;
                    }
                }
                if !pending.decks.is_empty() {
                    written += col
                        .recompute_memory_states(FsrsScope::of_decks(&pending.decks), job)?
                        .output;
                }
            }
            col.write_pending(&Pending::default())?;
            Ok(written)
        })
    }
}
