//! Preset write paths (P01.05). These helpers write directly and expect to run inside an op
//! (`transact`).

use std::collections::HashMap;

use super::{DeckConfig, DeckConfigInner};
use crate::collection::Collection;
use crate::decks::DeckKind;
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, Usn};
use crate::limits::{check_cut_mark, check_name_length, shown_name};
use crate::ops::OpChanges;
use crate::time::TimestampSecs;

/// Name of the seeded preset 1.
const DEFAULT_PRESET_NAME: &str = "Default";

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
        if original.name == name && original.inner == inner {
            return Ok(false);
        }
        let recompute = fsrs_inputs_changed(&original.inner, &inner);
        self.write_deck_config(DeckConfig {
            name,
            inner,
            ..original.clone()
        })?;
        if recompute {
            // Deferred: the app runs the recompute as a job (A-HOOK-FSRS).
            self.mark_fsrs_recompute_preset(original.id)?;
        }
        Ok(true)
    }

    /// Moves the preset's decks to preset 1, deletes it and bumps `col.scm`.
    /// Returns how many decks moved.
    pub(super) fn remove_deck_config_inner(&mut self, id: DeckConfigId) -> Result<usize> {
        let before = self.deck_fsrs_inputs()?;
        let moved = self.reassign_deck_config_inner(id, DeckConfigId::DEFAULT)?;
        self.storage.remove_deck_config(id)?;
        self.mark_fsrs_recompute_if_changed(&before)?;
        self.set_schema_modified()?;
        Ok(moved)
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
fn fsrs_inputs_changed(old: &DeckConfigInner, new: &DeckConfigInner) -> bool {
    old.fsrs_params_4 != new.fsrs_params_4
        || old.fsrs_params_5 != new.fsrs_params_5
        || old.fsrs_params_6 != new.fsrs_params_6
        || old.desired_retention != new.desired_retention
        || old.historical_retention != new.historical_retention
}
