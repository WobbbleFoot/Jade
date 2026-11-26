//! Custom scheduling hook (P14.02, ANALYSIS §3.3 `cd`): a user script may adjust the next
//! states and write `customData`, which arrives in `CardAnswer::custom_data` and is persisted
//! in `cards.data.cd` (validated by `answer_card`, searchable with `has-cd:`).
//!
//! Core only stores the script. The UI runs it in a sandboxed worker with no IPC or DOM access
//! and a time limit (ADR-0006); core never evaluates it. Invalid `customData` from the script is
//! rejected by `answer_card`'s validation, so the UI must fall back to the unmodified states.
//!
//! Owner: scheduler (P14.02). Contract: master.

use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ops::OpOutput;

/// Config key Anki uses for the collection-wide card state customizer.
pub(crate) const CUSTOM_SCRIPT_KEY: &str = "cardStateCustomizer";

/// Upper bound on the stored script size (bytes); guards the config table and the worker.
pub(crate) const MAX_CUSTOM_SCRIPT_BYTES: usize = 100 * 1024;

impl Collection {
    /// The collection's custom scheduling script (empty = off).
    pub fn custom_scheduling_script(&self) -> Result<String> {
        Ok(self
            .get_config_json(CUSTOM_SCRIPT_KEY)?
            .and_then(|value| value.as_str().map(str::to_owned))
            .unwrap_or_default())
    }

    /// Saves the custom scheduling script (undoable config op).
    pub fn set_custom_scheduling_script(&mut self, script: &str) -> Result<OpOutput<()>> {
        if script.len() > MAX_CUSTOM_SCRIPT_BYTES {
            return Err(AppError::invalid_input(
                "custom scheduling script is too large",
            ));
        }
        self.set_config_json(
            CUSTOM_SCRIPT_KEY,
            serde_json::Value::String(script.to_owned()),
        )
    }
}

#[cfg(test)]
mod tests;
