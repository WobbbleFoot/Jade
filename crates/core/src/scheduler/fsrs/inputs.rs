//! Which decks a save changed for FSRS, and rescheduling just those (OPTIONS-WINDOW C4). Port of
//! the comparison in Anki's `update_deck_configs_inner` (rslib/src/deckconfig/update.rs:226-316),
//! split in two because Jade reschedules in a job of its own, after the save.

use std::collections::BTreeMap;

use super::model::Fsrs;
use super::{DeckFsrsInputs, FsrsScope};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::deckconfig::DeckConfig;
use crate::error::Result;
use crate::ids::{DeckConfigId, DeckId};
use crate::ops::{Op, OpChanges, OpOutput};
use crate::progress::JobContext;

/// How a deck's inputs differ. At least one flag is set.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct InputsChange {
    /// Parameters or effective retention: memory states change (Anki update.rs:259-261).
    pub memory: bool,
    /// Easy Days: matter only when rescheduling (Anki update.rs:262).
    pub easy_days: bool,
}

impl Collection {
    /// The inputs of deck `id`; `None` for a filtered or missing deck.
    pub(crate) fn fsrs_inputs_of_deck(&self, id: DeckId) -> Result<Option<DeckFsrsInputs>> {
        let Some(deck) = self.get_deck(id)?.filter(|deck| !deck.is_filtered()) else {
            return Ok(None);
        };
        let config = self.config_for_deck(id)?.inner;
        Ok(Some(DeckFsrsInputs {
            deck_id: id,
            params: Fsrs::preset_params(&config).to_vec(),
            desired_retention: deck
                .own_desired_retention()
                .unwrap_or(config.desired_retention),
            easy_days_percentages: config.easy_days_percentages,
        }))
    }

    pub(super) fn deck_fsrs_inputs_inner(&self) -> Result<Vec<DeckFsrsInputs>> {
        self.get_all_decks()?
            .into_iter()
            .filter_map(|deck| self.fsrs_inputs_of_deck(deck.id).transpose())
            .collect()
    }

    /// The decks of `before` whose inputs differ now. Decks removed since are left out.
    pub(crate) fn fsrs_inputs_changed_since(
        &self,
        before: &[DeckFsrsInputs],
    ) -> Result<Vec<(DeckId, InputsChange)>> {
        let mut changed = Vec::new();
        for old in before {
            let Some(new) = self.fsrs_inputs_of_deck(old.deck_id)? else {
                continue;
            };
            let change = InputsChange {
                memory: new.params != old.params || new.desired_retention != old.desired_retention,
                easy_days: new.easy_days_percentages != old.easy_days_percentages,
            };
            if change.memory || change.easy_days {
                changed.push((new.deck_id, change));
            }
        }
        Ok(changed)
    }

    pub(super) fn reschedule_changed_decks_inner(
        &mut self,
        before: &[DeckFsrsInputs],
        job: &JobContext,
    ) -> Result<OpOutput<u32>> {
        let op = Op::RescheduleCards;
        let changed = if self.get_bool(BoolKey::Fsrs)? {
            self.fsrs_inputs_changed_since(before)?
        } else {
            Vec::new()
        };
        if changed.is_empty() {
            return Ok(OpOutput {
                output: 0,
                changes: OpChanges::none(),
                op,
                undo_step: None,
            });
        }
        self.transact(op, |col| {
            // The save marked the decks whose memory states changed; usually that ran already.
            col.run_pending_fsrs_recompute(job)?;
            // Anki recomputes every deck it reschedules, so also those with only new Easy Days.
            let rest: Vec<DeckId> = changed
                .iter()
                .filter(|(_, change)| !change.memory)
                .map(|(deck, _)| *deck)
                .collect();
            if !rest.is_empty() {
                col.recompute_memory_states(FsrsScope::of_decks(&rest), job)?;
            }
            // One pass per preset, as Anki (update.rs:286-316).
            let mut presets: BTreeMap<DeckConfigId, (DeckConfig, Vec<DeckId>)> = BTreeMap::new();
            for (deck, _) in &changed {
                let config = col.config_for_deck(*deck)?;
                let entry = presets.entry(config.id);
                entry.or_insert((config, Vec::new())).1.push(*deck);
            }
            let mut count = 0;
            for (config, decks) in presets.into_values() {
                count += col.reschedule_scope(config, &FsrsScope::of_decks(&decks), job)?;
            }
            Ok(count)
        })
    }
}

#[cfg(test)]
mod tests;
