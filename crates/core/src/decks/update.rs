//! Deck write paths shared by the deck ops: adding, updating/renaming (children follow),
//! reparenting and removing (ANALYSIS §2, §3.7; mirrors Anki `decks/{add,rename,reparent,remove}.rs`).
//!
//! These helpers write directly and expect to run inside an op (`transact`).

use std::collections::{BTreeSet, HashSet};

use super::{
    Deck, DeckCommon, DeckKind, NativeDeckName, NormalDeck, RemoveDeckCards, StudiedDelta,
};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId, Usn};
use crate::limits::{MAX_NAME_MARKS, check_cut_mark, is_long_name, may_be_cut, shown_name};
use crate::ops::OpChanges;
use crate::storage::{CardDeckColumn, GraveKind};

/// Name the Default deck gets back when "removed" (it is reset, never deleted).
const DEFAULT_DECK_NAME: &str = "Default";
/// `curDeck` config key.
const CURRENT_DECK_KEY: &str = "curDeck";

/// Change set of a deck write. Collapsing alone does not affect the study queues.
pub(super) fn deck_changes(changed: bool, study_queues: bool) -> OpChanges {
    OpChanges {
        decks: changed,
        study_queues: changed && study_queues,
        ..OpChanges::none()
    }
}

/// A new normal deck (id assigned on insert).
fn new_normal_deck() -> Deck {
    Deck {
        id: DeckId(0),
        name: String::new(),
        mtime: crate::time::TimestampSecs(0),
        usn: Usn::PENDING,
        common: DeckCommon::default(),
        kind: DeckKind::Normal(NormalDeck::default()),
    }
}

impl Collection {
    /// A deck plus its native name, or `NotFound`.
    pub(super) fn require_deck(&self, id: DeckId) -> Result<(NativeDeckName, Deck)> {
        self.storage
            .get_deck(id)?
            .ok_or_else(|| AppError::not_found(format!("deck {id} not found")))
    }

    /// Adds a normal deck called `name` (levels limited, parents created, `+` appended on a
    /// clash).
    pub(crate) fn add_normal_deck_inner(&mut self, name: NativeDeckName) -> Result<DeckId> {
        let name = self.match_or_create_parents(name.limit_levels())?;
        let name = self.unique_deck_name(name, None)?;
        self.insert_new_deck(&name, new_normal_deck())
    }

    /// Returns the id of the deck named `name` or adds it as a normal deck (levels limited).
    pub(crate) fn get_or_create_normal_deck_inner(
        &mut self,
        name: NativeDeckName,
    ) -> Result<DeckId> {
        if let Some(id) = self.storage.get_deck_id(&name)? {
            return Ok(id);
        }
        match name.flattened() {
            Some(flat) => self.get_or_create_normal_deck_inner(flat),
            None => self.add_normal_deck_inner(name),
        }
    }

    fn insert_new_deck(&mut self, name: &NativeDeckName, mut deck: Deck) -> Result<DeckId> {
        let Collection {
            state,
            storage,
            clock,
            ..
        } = self;
        let id: DeckId = state
            .ids
            .next(clock.as_ref(), |candidate| storage.deck_exists(candidate))?;
        deck.id = id;
        deck.name = name.human_name();
        self.write_deck(name, deck)?;
        Ok(id)
    }

    /// Stores `deck` under `name` as a local change (`mtime` = now, `usn = -1`).
    fn write_deck(&mut self, name: &NativeDeckName, mut deck: Deck) -> Result<()> {
        deck.mtime = self.now_secs();
        deck.usn = Usn::PENDING;
        deck.name = name.human_name();
        self.storage.put_deck(name, &deck)
    }

    /// The real name behind one the user sends back from a list or tree, where a level that is too
    /// long is shown shortened (NAME-CAP): `<shortened>::new` is a deck below the stored one, never
    /// below a new one with the shortened name. Any other name is returned as it is.
    pub(crate) fn stored_deck_name(&self, name: NativeDeckName) -> Result<NativeDeckName> {
        if !name.components().any(may_be_cut) || self.storage.get_deck_id(&name)?.is_some() {
            return Ok(name);
        }
        let human = name.human_name();
        let mut closest: Option<(usize, NativeDeckName)> = None;
        for (stored, deck) in self.storage.get_all_decks()? {
            if !is_long_name(&deck.name) {
                continue;
            }
            // A list shortens the whole name, the tree each level.
            if shown_name(&deck.name) == human {
                return Ok(stored);
            }
            let depth = stored.component_count();
            if closest.as_ref().is_none_or(|(best, _)| depth > *best)
                && depth <= name.component_count()
                && stored
                    .components()
                    .zip(name.components())
                    .all(|(real, given)| shown_name(real) == given)
            {
                closest = Some((depth, stored));
            }
        }
        Ok(match closest {
            Some((depth, stored)) => name.rerooted(&stored, depth),
            None => name,
        })
    }

    /// The name a user gives deck `current`: [`Self::stored_deck_name`], refused if a level is a
    /// shortened name that stands for no stored deck (`limits::check_cut_mark`).
    pub(super) fn renamed_deck_name(
        &self,
        name: &str,
        current: &NativeDeckName,
    ) -> Result<NativeDeckName> {
        let name = self.stored_deck_name(NativeDeckName::from_human_name(name)?)?;
        let mut level = Some(name.clone());
        while let Some(at) = level {
            if may_be_cut(&at.0) && self.storage.get_deck_id(&at)?.is_none() {
                check_cut_mark(&at.0, &current.0)?;
            }
            level = at.parent();
        }
        Ok(name)
    }

    /// Anki's `ensure_deck_name_unique`: append `+` while another deck has the name (unicase).
    /// After [`MAX_NAME_MARKS`] of them, the deck's id (or the time, for a new one) as well.
    pub(crate) fn unique_deck_name(
        &self,
        mut name: NativeDeckName,
        own: Option<DeckId>,
    ) -> Result<NativeDeckName> {
        let mut marks = 0;
        loop {
            match self.storage.get_deck_id(&name)? {
                Some(id) if Some(id) != own => name.0.push('+'),
                _ => return Ok(name),
            }
            marks += 1;
            if marks > MAX_NAME_MARKS {
                let number = own.map_or_else(|| self.now_millis().0, |id| id.0);
                name.0.push_str(&number.to_string());
            }
        }
    }

    /// Anki's `match_or_create_parents`: adopt the stored spelling of the closest existing
    /// ancestor, refuse filtered parents, and create any missing ancestors.
    fn match_or_create_parents(&mut self, name: NativeDeckName) -> Result<NativeDeckName> {
        let mut ancestor = name.parent();
        while let Some(candidate) = ancestor {
            if let Some(id) = self.storage.get_deck_id(&candidate)? {
                let (parent_name, parent) = self.require_deck(id)?;
                if parent.is_filtered() {
                    return Err(AppError::invalid_input(format!(
                        "filtered deck '{}' can't have subdecks",
                        parent.name
                    )));
                }
                let fixed = name.rerooted(&parent_name, parent_name.component_count());
                if parent_name.component_count() + 1 != fixed.component_count() {
                    self.create_missing_parents(&fixed)?;
                }
                return Ok(fixed);
            }
            ancestor = candidate.parent();
        }
        self.create_missing_parents(&name)?;
        Ok(name)
    }

    /// Adds every missing ancestor of `name` as a normal deck, top-down.
    fn create_missing_parents(&mut self, name: &NativeDeckName) -> Result<()> {
        let mut missing = Vec::new();
        let mut ancestor = name.parent();
        while let Some(candidate) = ancestor {
            if self.storage.get_deck_id(&candidate)?.is_some() {
                break;
            }
            ancestor = candidate.parent();
            missing.push(candidate);
        }
        for parent in missing.into_iter().rev() {
            self.insert_new_deck(&parent, new_normal_deck())?;
        }
        Ok(())
    }

    /// Anki's `update_deck_inner`: saves `deck` under `new_name` (normalised), fixing parents,
    /// keeping names unique and moving children along. Returns false if nothing changed.
    pub(crate) fn update_deck_inner(
        &mut self,
        original_name: &NativeDeckName,
        original: &Deck,
        mut deck: Deck,
        new_name: NativeDeckName,
    ) -> Result<bool> {
        deck.mtime = original.mtime;
        deck.usn = original.usn;
        deck.name.clone_from(&original.name);
        let name = if new_name.0 == original_name.0 {
            new_name
        } else {
            let new_name = new_name.limit_levels();
            new_name.check_length(Some(original_name))?;
            let name = self.match_or_create_parents(new_name)?;
            self.unique_deck_name(name, Some(deck.id))?
        };
        if name.0 == original_name.0 {
            if deck == *original {
                return Ok(false);
            }
            self.write_deck(original_name, deck)?;
            return Ok(true);
        }
        // Read the children before writing: the new name may sort among them (A → A::B).
        let children = self.storage.child_decks(original_name)?;
        self.write_deck(&name, deck)?;
        let skip = original_name.component_count();
        let mut deep = Vec::new();
        for (old_name, child) in children {
            let child_name = old_name.rerooted(&name, skip);
            child_name.check_length(Some(&old_name))?;
            match child_name.flattened() {
                Some(flat) => deep.push((flat, child)),
                None => self.write_deck(&child_name, child)?,
            }
        }
        // Flattened names last: only now are the names of the other children the new ones.
        for (flat, child) in deep {
            let flat = self.unique_deck_name(flat, Some(child.id))?;
            self.write_deck(&flat, child)?;
        }
        // Moving a deck under one of its own children (A → A::B) leaves its old name free:
        // re-create the now-missing ancestors, as Anki does.
        self.create_missing_parents(&name)?;
        Ok(true)
    }

    /// Anki's `reparent_decks_inner`; returns how many decks moved.
    pub(super) fn reparent_decks_inner(
        &mut self,
        ids: &[DeckId],
        new_parent: Option<DeckId>,
    ) -> Result<u32> {
        let mut moved = 0;
        for &id in ids {
            // Re-read each time: an earlier move may have renamed this deck.
            let Some((name, deck)) = self.storage.get_deck(id)? else {
                continue;
            };
            let target = match new_parent {
                Some(parent_id) => Some(self.require_deck(parent_id)?.0),
                None => None,
            };
            let new_name = match &target {
                // Onto itself or one of its descendants: impossible, skip.
                Some(target) if target.same_as(&name) || target.is_descendant_of(&name) => continue,
                // Already a direct child of the target: nothing to do.
                Some(target) if name.parent().is_some_and(|p| p.same_as(target)) => continue,
                Some(target) => NativeDeckName(format!(
                    "{}{}{}",
                    target.0,
                    super::NATIVE_DECK_NAME_SEPARATOR,
                    name.leaf()
                )),
                None if name.parent().is_none() => continue,
                None => NativeDeckName(name.leaf().to_owned()),
            };
            if self.update_deck_inner(&name, &deck, deck.clone(), new_name)? {
                moved += 1;
            }
        }
        Ok(moved)
    }

    /// Anki's `remove_decks_and_child_cards`, plus Jade's "move cards" choice.
    /// Returns the number of cards deleted or moved, and the change set.
    pub(super) fn remove_decks_inner(
        &mut self,
        ids: &[DeckId],
        cards: RemoveDeckCards,
    ) -> Result<(u32, OpChanges)> {
        // The decks to remove: each requested deck and its descendants, once each.
        let mut seen = HashSet::new();
        let mut targets = Vec::new();
        for &id in ids {
            let Some((name, deck)) = self.storage.get_deck(id)? else {
                continue;
            };
            let children = self.storage.child_decks(&name)?;
            for (name, deck) in std::iter::once((name, deck)).chain(children) {
                if seen.insert(deck.id) {
                    targets.push((name, deck));
                }
            }
        }
        if targets.is_empty() {
            return Ok((0, OpChanges::none()));
        }
        // The Default deck is reset (never deleted); do it last so its name is free.
        targets.sort_by_key(|(_, deck)| deck.id == DeckId::DEFAULT);

        if let RemoveDeckCards::MoveTo(target) = cards {
            if seen.contains(&target) {
                return Err(AppError::invalid_input(
                    "cards can't be moved into a deck that is being removed",
                ));
            }
            if self.require_deck(target)?.1.is_filtered() {
                return Err(AppError::invalid_input(
                    "cards can't be moved into a filtered deck",
                ));
            }
        }
        for (_, deck) in &targets {
            // P12.01 HOOK: a filtered deck is emptied (cards return home) before removal.
            if deck.is_filtered() {
                self.empty_filtered_deck_inner(deck.id)?;
            }
        }

        let usn = Usn::PENDING;
        let now = self.now_secs();
        let mut affected = 0u32;
        let mut notes = BTreeSet::new();
        let mut config_changed = false;
        for (name, deck) in targets {
            if !deck.is_filtered() {
                let current = self
                    .storage
                    .card_ids_by_deck(deck.id, CardDeckColumn::Current)?;
                let borrowed = self
                    .storage
                    .card_ids_by_deck(deck.id, CardDeckColumn::Original)?;
                match cards {
                    RemoveDeckCards::Delete => {
                        for card in current.into_iter().chain(borrowed) {
                            if let Some(note) = self.storage.remove_card_with_grave(card, usn)? {
                                notes.insert(note);
                                affected += 1;
                            }
                        }
                    }
                    RemoveDeckCards::MoveTo(target) => {
                        let moves = current
                            .into_iter()
                            .map(|card| (card, CardDeckColumn::Current))
                            .chain(
                                borrowed
                                    .into_iter()
                                    .map(|card| (card, CardDeckColumn::Original)),
                            );
                        for (card, column) in moves {
                            if self
                                .storage
                                .set_card_deck_column(card, column, target, now, usn)?
                            {
                                affected += 1;
                            }
                        }
                    }
                }
            }
            // Per-deck config (`_deck_<id>_…`, e.g. last note type) and, unless this is Default's
            // reset, the add-on blob, like Anki (rslib/src/decks/remove.rs:35).
            config_changed |=
                self.clear_aux_config_for_deck(deck.id, deck.id != DeckId::DEFAULT)?;
            if deck.id == DeckId::DEFAULT {
                let reset = NativeDeckName(DEFAULT_DECK_NAME.into());
                let reset = self.unique_deck_name(reset, Some(deck.id))?;
                if reset.0 != name.0 {
                    self.write_deck(&reset, deck)?;
                }
            } else {
                self.storage.remove_deck(deck.id)?;
                self.storage.add_grave(deck.id.0, GraveKind::Deck, usn)?;
            }
        }
        let mut notes_removed = false;
        for note in notes {
            notes_removed |= self.storage.remove_note_if_orphaned(note, usn)?;
        }
        // Don't leave the selection on a deck that no longer exists.
        let current = self.current_deck_id()?;
        if current != DeckId::DEFAULT && seen.contains(&current) {
            config_changed |= self.put_config_json_if_changed(
                CURRENT_DECK_KEY,
                &serde_json::json!(DeckId::DEFAULT.0),
            )?;
        }
        let changes = OpChanges {
            cards: affected > 0,
            notes: notes_removed,
            browser_table: affected > 0,
            note_text: notes_removed,
            config: config_changed,
            ..deck_changes(true, true)
        };
        Ok((affected, changes))
    }

    /// Selects `id` as the current deck. Returns true if `curDeck` changed.
    pub(super) fn set_current_deck_inner(&mut self, id: DeckId) -> Result<bool> {
        self.require_deck(id)?;
        self.put_config_json_if_changed(CURRENT_DECK_KEY, &serde_json::json!(id.0))
    }

    /// Adds `delta` to the counters of `id` and of every ancestor deck (CCR-2, ANALYSIS §9.2;
    /// Anki `update_deck_stats` + `parent_decks`). Each deck resets its own counters first when
    /// its `last_day_studied` is not `today`. Missing ancestors (orphans) are skipped.
    pub(super) fn update_studied_counts_inner(
        &mut self,
        id: DeckId,
        today: u32,
        delta: StudiedDelta,
    ) -> Result<()> {
        let (name, deck) = self.require_deck(id)?;
        let mut parent = name.parent();
        self.apply_studied_delta(name, deck, today, delta)?;
        while let Some(parent_name) = parent {
            parent = parent_name.parent();
            let Some(parent_id) = self.storage.get_deck_id(&parent_name)? else {
                continue;
            };
            if let Some((stored_name, parent_deck)) = self.storage.get_deck(parent_id)? {
                self.apply_studied_delta(stored_name, parent_deck, today, delta)?;
            }
        }
        Ok(())
    }

    /// One deck's share of [`Self::update_studied_counts_inner`]; no write if nothing changed.
    fn apply_studied_delta(
        &mut self,
        name: NativeDeckName,
        mut deck: Deck,
        today: u32,
        delta: StudiedDelta,
    ) -> Result<()> {
        let original = deck.common.clone();
        let common = &mut deck.common;
        if common.last_day_studied != today {
            *common = DeckCommon {
                study_collapsed: common.study_collapsed,
                browser_collapsed: common.browser_collapsed,
                last_day_studied: today,
                ..DeckCommon::default()
            };
        }
        common.new_studied = common.new_studied.saturating_add(delta.new);
        common.review_studied = common.review_studied.saturating_add(delta.review);
        common.learning_studied = common.learning_studied.saturating_add(delta.learning);
        common.milliseconds_studied = common.milliseconds_studied.saturating_add(delta.millis);
        if deck.common == original {
            return Ok(());
        }
        self.write_deck(&name, deck)
    }

    /// Re-points every normal deck using preset `from` at preset `to` (preset removal, P01.05).
    /// Returns how many decks moved.
    pub(crate) fn reassign_deck_config_inner(
        &mut self,
        from: DeckConfigId,
        to: DeckConfigId,
    ) -> Result<usize> {
        let mut moved = 0;
        for (name, mut deck) in self.storage.get_all_decks()? {
            if let DeckKind::Normal(normal) = &mut deck.kind
                && normal.config_id == from
            {
                normal.config_id = to;
                self.keep_fsrs_recompute_of_deck(deck.id, from)?;
                self.write_deck(&name, deck)?;
                moved += 1;
            }
        }
        Ok(moved)
    }
}
