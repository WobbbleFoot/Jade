//! The one save of the Deck Options screen (OPTIONS-ONE-SAVE).

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use super::DeckConfig;
use super::update::{DEFAULT_PRESET_STAYS, fsrs_inputs_changed, validate_inner, validated_name};
use crate::collection::Collection;
use crate::decks::{Deck, DeckKind};
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId};
use crate::ops::{Op, OpChanges, OpOutput};

/// Everything one Save of the Deck Options screen writes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckOptionsSave {
    /// Presets to remove. Their decks go to preset 1, except `deck` when it names another one.
    pub removed: Vec<DeckConfigId>,
    pub presets: Vec<PresetSave>,
    /// The deck as edited. Its preset may be one of the new `presets`.
    pub deck: Deck,
    /// The deck as the screen read it: only what differs is saved. Equal to `deck`, and without
    /// `subdecks`, the deck may be gone.
    pub base: Deck,
    /// Also link every subdeck, and the deck itself, to the preset in `deck`.
    pub subdecks: bool,
}

/// A preset that a [`DeckOptionsSave`] writes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PresetSave {
    /// For a new preset, `id` only stands for it in `DeckOptionsSave::deck`; core gives the real one.
    pub config: DeckConfig,
    /// The preset as the screen read it: only what differs is saved. `None` for a new preset.
    pub base: Option<DeckConfig>,
}

impl Collection {
    /// Saves the Deck Options screen as one op: one undo entry, and nothing is written if any part
    /// fails. Cards in learning and memory states follow the state before and after the whole save,
    /// never a step in between.
    ///
    /// Order as in Anki's `update_deck_configs_inner` (rslib/src/deckconfig/update.rs:163-319):
    /// "handle removals first" (:172), "add/update provided configs" (:182), the "selected deck and
    /// possibly children" (:202), then `adjust_remaining_steps_in_deck(deck_id, previous_config,
    /// current_config, usn)` once for each deck (:282), with `configs_before_update` (:165).
    ///
    /// Deviation: the other decks of a removed preset go to preset 1, as the screen's question
    /// says; in Anki they follow the saved deck (:243-250). A preset that is gone already is skipped.
    pub fn save_deck_options(&mut self, save: DeckOptionsSave) -> Result<OpOutput<()>> {
        self.transact_reporting(Op::UpdateDeckConfig, |col| {
            let presets_before = col.presets_by_id()?;
            let links_before = col.preset_links()?;
            let fsrs_before = col.deck_fsrs_inputs()?;
            let DeckOptionsSave {
                removed,
                presets,
                mut deck,
                base,
                subdecks,
            } = save;

            let mut presets_changed = false;
            for id in removed {
                if id == DeckConfigId::DEFAULT {
                    return Err(AppError::invalid_input(DEFAULT_PRESET_STAYS));
                }
                if presets_before.contains_key(&id) {
                    col.drop_deck_config(id)?;
                    presets_changed = true;
                }
            }
            // Edited presets whose cards need new memory states.
            let mut recompute = Vec::new();
            for PresetSave { config, base } in presets {
                if let Some(base) = base {
                    let config = col.with_deck_config_edits(config, &base)?;
                    let original = col.require_deck_config(config.id)?;
                    let name = validated_name(&config.name, Some(&original.name))?;
                    validate_inner(&config.inner)?;
                    if fsrs_inputs_changed(&original.inner, &config.inner) {
                        recompute.push(config.id);
                    }
                    presets_changed |=
                        col.store_deck_config_update(&original, name, config.inner)?;
                } else {
                    let name = validated_name(&config.name, None)?;
                    validate_inner(&config.inner)?;
                    let id = col.add_deck_config_inner(name, config.inner)?;
                    if let DeckKind::Normal(normal) = &mut deck.kind
                        && normal.config_id == config.id
                    {
                        normal.config_id = id;
                    }
                    presets_changed = true;
                }
            }

            // An unchanged deck is left alone, so the presets can be saved though it was deleted
            // meanwhile or names a missing preset.
            let mut decks_changed = false;
            if subdecks || deck != base {
                let id = deck.id;
                let mut current = col.with_deck_edits(deck.clone(), &base)?;
                // The deck and its subdecks get the preset on screen, also when the deck was
                // linked to another one meanwhile (Anki :202-213, :243-250).
                if subdecks
                    && let (DeckKind::Normal(current), DeckKind::Normal(shown)) =
                        (&mut current.kind, &deck.kind)
                {
                    current.config_id = shown.config_id;
                }
                decks_changed = col.store_deck_update(current)?;
                if subdecks {
                    decks_changed |= col.link_subdecks(id)?;
                }
            }

            let links = col.preset_links()?;
            col.follow_new_presets(&presets_before, &links_before, &links)?;
            // Presets first: their decks don't have to be listed as well.
            for id in &recompute {
                col.mark_fsrs_recompute_preset(*id)?;
            }
            let rest: Vec<_> = fsrs_before
                .into_iter()
                .filter(|deck| {
                    let link = links.get(&deck.deck_id);
                    link.is_none_or(|preset| !recompute.contains(preset))
                })
                .collect();
            col.mark_fsrs_recompute_if_changed(&rest)?;

            let changes = OpChanges {
                deck_config: presets_changed,
                study_queues: presets_changed || decks_changed,
                ..OpChanges::none()
            };
            Ok(((), changes))
        })
    }

    fn presets_by_id(&self) -> Result<HashMap<DeckConfigId, DeckConfig>> {
        let presets = self.storage.get_all_deck_configs()?;
        Ok(presets.into_iter().map(|p| (p.id, p)).collect())
    }

    /// The preset each normal deck is linked to.
    fn preset_links(&self) -> Result<BTreeMap<DeckId, DeckConfigId>> {
        let decks = self.get_all_decks()?.into_iter();
        Ok(decks
            .filter_map(|deck| match deck.kind {
                DeckKind::Normal(normal) => Some((deck.id, normal.config_id)),
                DeckKind::Filtered(_) => None,
            })
            .collect())
    }

    /// Links the normal decks below `parent` to its preset. Returns whether any changed.
    fn link_subdecks(&mut self, parent: DeckId) -> Result<bool> {
        let links = self.preset_links()?;
        let Some(preset) = links.get(&parent) else {
            return Ok(false);
        };
        let mut changed = false;
        for id in self.deck_and_child_ids(parent)? {
            if let Some(mut deck) = self.get_deck(id)?
                && let DeckKind::Normal(normal) = &mut deck.kind
                && normal.config_id != *preset
            {
                normal.config_id = *preset;
                changed |= self.store_deck_update(deck)?;
            }
        }
        Ok(changed)
    }

    /// The cards in learning of every deck go from the steps its preset had to those it has now.
    /// A deck that left a preset still waiting for new memory states goes on waiting. Call before
    /// this save marks presets of its own.
    fn follow_new_presets(
        &mut self,
        presets_before: &HashMap<DeckConfigId, DeckConfig>,
        links_before: &BTreeMap<DeckId, DeckConfigId>,
        links: &BTreeMap<DeckId, DeckConfigId>,
    ) -> Result<()> {
        let presets = self.presets_by_id()?;
        for (deck, old) in links_before {
            let new = links.get(deck).unwrap_or(old);
            if new != old {
                self.keep_fsrs_recompute_of_deck(*deck, *old)?;
            }
            // As in Anki, nothing happens when a preset is missing.
            if let (Some(old), Some(new)) = (presets_before.get(old), presets.get(new)) {
                self.adjust_remaining_steps(&[*deck], &old.inner, &new.inner)?;
            }
        }
        Ok(())
    }
}
