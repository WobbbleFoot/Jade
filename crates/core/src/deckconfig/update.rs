//! Preset write paths (P01.05). These helpers write directly and expect to run inside an op
//! (`transact`).

use std::collections::HashMap;
use std::ops::RangeInclusive;

use super::{DeckConfig, DeckConfigInner};
use crate::cards::CardType;
use crate::collection::Collection;
use crate::decks::DeckKind;
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckConfigId, DeckId, Usn};
use crate::limits::{check_cut_mark, check_name_length, shown_name};
use crate::ops::OpChanges;
use crate::scheduler::states::steps::remaining_after_change;
use crate::time::TimestampSecs;

/// Desired retentions a preset, or a deck of its own, can have.
pub(crate) const DESIRED_RETENTION_RANGE: RangeInclusive<f32> = 0.7..=0.99;

/// The highest daily limit of a preset.
const MAX_DAILY_LIMIT: u32 = 9999;

/// Name of the seeded preset 1.
const DEFAULT_PRESET_NAME: &str = "Default";

/// Why preset 1 is refused for removal.
pub(super) const DEFAULT_PRESET_STAYS: &str = "the Default options preset can't be removed";

/// Change set of a preset write. Presets in use affect limits/steps, so the queues rebuild.
pub(super) fn preset_changes(study_queues: bool) -> OpChanges {
    OpChanges {
        deck_config: true,
        study_queues,
        ..OpChanges::none()
    }
}

/// The trimmed preset name, or `InvalidInput` if empty or too long to replace `current`.
/// The shortened form of `current` (`DeckConfig::shown`) stands for it.
pub(super) fn validated_name(name: &str, current: Option<&str>) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::invalid_input("a preset name can't be empty"));
    }
    if let Some(current) = current.filter(|current| shown_name(current) == name) {
        return Ok(current.to_owned());
    }
    if let Some(current) = current {
        check_cut_mark(name, current)?;
    }
    check_name_length(name, current)?;
    Ok(name.to_owned())
}

/// Rejects options that can't be stored: JSON has no NaN/infinity, so a non-finite number
/// would serialise as `null` and make the preset unreadable.
pub(super) fn validate_inner(inner: &DeckConfigInner) -> Result<()> {
    if has_null(&serde_json::to_value(inner)?) {
        return Err(AppError::invalid_input(
            "preset options must be finite numbers",
        ));
    }
    Ok(())
}

/// Whether a serialised preset value holds a `null`, i.e. a non-finite number (no option is
/// nullable).
fn has_null(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::Null => true,
        serde_json::Value::Array(items) => items.iter().any(has_null),
        serde_json::Value::Object(map) => map.values().any(has_null),
        _ => false,
    }
}

impl DeckConfigInner {
    /// Resets every option holding NaN or an infinity (a list: the whole list) to its §3.6
    /// default, so a damaged package's preset can be stored and read back. The rest is untouched.
    /// Returns how many options were reset (a list counts as one).
    pub(crate) fn reset_non_finite(&mut self) -> Result<u32> {
        let mut value = serde_json::to_value(&*self)?;
        if !has_null(&value) {
            return Ok(0);
        }
        let mut reset = 0;
        let defaults = serde_json::to_value(Self::default())?;
        if let Some(options) = value.as_object_mut() {
            for (key, option) in options.iter_mut().filter(|(_, option)| has_null(option)) {
                *option = defaults[key.as_str()].clone();
                reset += 1;
            }
        }
        *self = serde_json::from_value(value)?;
        Ok(reset)
    }

    /// Puts every number outside its range back to its §3.6 default. Port of Anki's
    /// `ensure_deck_config_values_valid` (rslib/src/deckconfig/mod.rs:227-327), called as there
    /// when a preset is read (storage/deckconfig/mod.rs:19-23). Jade deviation: a daily limit above
    /// the highest reads as the highest, since Jade's screen used to offer up to 99,999.
    pub(crate) fn ensure_values_valid(&mut self) {
        fn ensure<T: PartialOrd>(value: &mut T, default: T, range: RangeInclusive<T>) {
            // Not a number is in no range.
            if !range.contains(value) {
                *value = default;
            }
        }
        let default = Self::default();
        self.new_per_day = self.new_per_day.min(MAX_DAILY_LIMIT);
        self.reviews_per_day = self.reviews_per_day.min(MAX_DAILY_LIMIT);
        ensure(
            &mut self.new_per_day_minimum,
            default.new_per_day_minimum,
            0..=9999,
        );
        ensure(&mut self.initial_ease, default.initial_ease, 1.31..=5.0);
        ensure(
            &mut self.easy_multiplier,
            default.easy_multiplier,
            1.0..=5.0,
        );
        ensure(
            &mut self.hard_multiplier,
            default.hard_multiplier,
            0.5..=1.3,
        );
        ensure(
            &mut self.lapse_multiplier,
            default.lapse_multiplier,
            0.0..=1.0,
        );
        ensure(
            &mut self.interval_multiplier,
            default.interval_multiplier,
            0.5..=2.0,
        );
        ensure(
            &mut self.maximum_review_interval,
            default.maximum_review_interval,
            1..=36_500,
        );
        ensure(
            &mut self.minimum_lapse_interval,
            default.minimum_lapse_interval,
            1..=36_500,
        );
        ensure(
            &mut self.graduating_interval_good,
            default.graduating_interval_good,
            1..=36_500,
        );
        ensure(
            &mut self.graduating_interval_easy,
            default.graduating_interval_easy,
            1..=36_500,
        );
        ensure(&mut self.leech_threshold, default.leech_threshold, 1..=9999);
        ensure(
            &mut self.cap_answer_time_to_secs,
            default.cap_answer_time_to_secs,
            1..=9999,
        );
        ensure(
            &mut self.desired_retention,
            default.desired_retention,
            DESIRED_RETENTION_RANGE,
        );
        ensure(
            &mut self.historical_retention,
            default.historical_retention,
            0.7..=0.97,
        );
    }
}

/// Preset 1 with the §3.6 defaults, for a collection whose Default row is missing.
pub(super) fn fallback_default_preset() -> DeckConfig {
    DeckConfig {
        id: DeckConfigId::DEFAULT,
        name: DEFAULT_PRESET_NAME.to_owned(),
        mtime: TimestampSecs(0),
        usn: Usn(0),
        inner: DeckConfigInner::default(),
    }
}

impl Collection {
    /// A preset, or `NotFound`.
    pub(super) fn require_deck_config(&self, id: DeckConfigId) -> Result<DeckConfig> {
        self.storage
            .get_deck_config(id)?
            .ok_or_else(|| AppError::not_found(format!("options preset {id} not found")))
    }

    /// Normal decks per preset id.
    pub(super) fn deck_config_use_counts(&self) -> Result<HashMap<DeckConfigId, u32>> {
        let mut counts = HashMap::new();
        for (_, deck) in self.storage.get_all_decks()? {
            if let DeckKind::Normal(normal) = deck.kind {
                *counts.entry(normal.config_id).or_insert(0) += 1;
            }
        }
        Ok(counts)
    }

    /// Inserts a new preset as a local change; returns its id.
    pub(super) fn add_deck_config_inner(
        &mut self,
        name: String,
        inner: DeckConfigInner,
    ) -> Result<DeckConfigId> {
        let Collection {
            state,
            storage,
            clock,
            ..
        } = self;
        let id: DeckConfigId = state.ids.next(clock.as_ref(), |candidate| {
            storage.deck_config_exists(DeckConfigId(candidate))
        })?;
        self.write_deck_config(DeckConfig {
            id,
            name,
            mtime: TimestampSecs(0),
            usn: Usn::PENDING,
            inner,
        })?;
        Ok(id)
    }

    /// Saves new `name`/`inner` over `original`. Returns false (no write) if nothing changed.
    pub(super) fn update_deck_config_inner(
        &mut self,
        original: &DeckConfig,
        name: String,
        inner: DeckConfigInner,
    ) -> Result<bool> {
        if !self.store_deck_config_update(original, name, inner.clone())? {
            return Ok(false);
        }
        let decks = self.decks_on_preset(original.id)?;
        self.adjust_remaining_steps(&decks, &original.inner, &inner)?;
        if fsrs_inputs_changed(&original.inner, &inner) {
            // Deferred: the app runs the recompute as a job (A-HOOK-FSRS).
            self.mark_fsrs_recompute_preset(original.id)?;
        }
        Ok(true)
    }

    /// The preset row alone: a Deck Options save itself makes the cards follow.
    pub(super) fn store_deck_config_update(
        &mut self,
        original: &DeckConfig,
        name: String,
        inner: DeckConfigInner,
    ) -> Result<bool> {
        if original.name == name && original.inner == inner {
            return Ok(false);
        }
        self.write_deck_config(DeckConfig {
            name,
            inner,
            ..original.clone()
        })?;
        Ok(true)
    }

    /// Moves the preset's decks to preset 1, deletes it and bumps `col.scm`; their cards follow.
    /// Returns how many decks moved.
    pub(super) fn remove_deck_config_inner(&mut self, id: DeckConfigId) -> Result<usize> {
        let before = self.deck_fsrs_inputs()?;
        let decks = self.decks_on_preset(id)?;
        self.adjust_steps_for_new_preset(&decks, id, DeckConfigId::DEFAULT)?;
        let moved = self.drop_deck_config(id)?;
        self.mark_fsrs_recompute_if_changed(&before)?;
        Ok(moved)
    }

    /// [`Self::remove_deck_config_inner`] without the cards: a Deck Options save itself makes them
    /// follow.
    pub(super) fn drop_deck_config(&mut self, id: DeckConfigId) -> Result<usize> {
        let moved = self.reassign_deck_config_inner(id, DeckConfigId::DEFAULT)?;
        self.storage.remove_deck_config(id)?;
        self.set_schema_modified()?;
        Ok(moved)
    }

    /// The normal decks linked to preset `id`.
    fn decks_on_preset(&self, id: DeckConfigId) -> Result<Vec<DeckId>> {
        Ok(self
            .get_all_decks()?
            .into_iter()
            .filter(|deck| matches!(&deck.kind, DeckKind::Normal(n) if n.config_id == id))
            .map(|deck| deck.id)
            .collect())
    }

    /// `decks` went from preset `old` to `new`: their cards in learning follow the new steps. As
    /// in Anki, nothing happens when a preset is missing. Call inside the op that moves the decks,
    /// while both presets are stored.
    pub(crate) fn adjust_steps_for_new_preset(
        &mut self,
        decks: &[DeckId],
        old: DeckConfigId,
        new: DeckConfigId,
    ) -> Result<()> {
        let old = self.storage.get_deck_config(old)?;
        let new = self.storage.get_deck_config(new)?;
        match (old, new) {
            (Some(old), Some(new)) => self.adjust_remaining_steps(decks, &old.inner, &new.inner),
            _ => Ok(()),
        }
    }

    /// Works out the steps left on the learning and relearning cards of `decks` (also those a
    /// filtered deck holds now) after their steps changed (ANALYSIS §6.2; Anki
    /// `adjust_remaining_steps_in_deck`, rslib/src/deckconfig/update.rs:332-362).
    pub(super) fn adjust_remaining_steps(
        &mut self,
        decks: &[DeckId],
        old: &DeckConfigInner,
        new: &DeckConfigInner,
    ) -> Result<()> {
        for (ctype, old, new) in [
            (CardType::Learn, &old.learn_steps, &new.learn_steps),
            (CardType::Relearn, &old.relearn_steps, &new.relearn_steps),
        ] {
            if old == new || decks.is_empty() {
                continue;
            }
            for id in self.card_ids_of_type_in_decks(ctype, decks)? {
                let Some(mut card) = self.storage.get_card(id)? else {
                    continue;
                };
                let remaining = remaining_after_change(card.remaining_steps, old, new);
                if remaining != card.remaining_steps {
                    card.remaining_steps = remaining;
                    self.update_card(&card)?;
                }
            }
        }
        Ok(())
    }

    fn card_ids_of_type_in_decks(&self, ctype: CardType, decks: &[DeckId]) -> Result<Vec<CardId>> {
        let decks: Vec<String> = decks.iter().map(|id| id.0.to_string()).collect();
        let decks = decks.join(",");
        let sql = format!(
            "SELECT id FROM cards WHERE type = ?1 \
             AND (did IN ({decks}) OR (odid != 0 AND odid IN ({decks}))) ORDER BY id"
        );
        let mut stmt = self.storage.db().prepare(&sql)?;
        let ids = stmt
            .query_map([ctype as i64], |row| row.get(0).map(CardId))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(ids)
    }

    /// Stores `config` as a local change (`mtime` = now, `usn = -1`).
    fn write_deck_config(&mut self, mut config: DeckConfig) -> Result<()> {
        config.mtime = self.now_secs();
        config.usn = Usn::PENDING;
        self.storage.put_deck_config(&config)
    }
}

/// True if a change between `old` and `new` affects FSRS memory states (parameters or
/// retention), so the preset's cards must be recomputed.
pub(super) fn fsrs_inputs_changed(old: &DeckConfigInner, new: &DeckConfigInner) -> bool {
    old.fsrs_params_4 != new.fsrs_params_4
        || old.fsrs_params_5 != new.fsrs_params_5
        || old.fsrs_params_6 != new.fsrs_params_6
        || old.desired_retention != new.desired_retention
        || old.historical_retention != new.historical_retention
}
