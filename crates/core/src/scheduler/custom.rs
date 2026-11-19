//! Custom scheduling hook (P14.02): a user script (run sandboxed in the UI) may adjust states
//! and write `customData`, which arrives in `CardAnswer::custom_data`.
//!
//! Owner: scheduler (P14.02). Contract: master.

use crate::collection::Collection;
use crate::error::Result;
use crate::ops::OpOutput;

impl Collection {
    /// The collection's custom scheduling script (empty = off).
    pub fn custom_scheduling_script(&self) -> Result<String> {
        crate::stub!("P14.02")
    }

    /// Saves the custom scheduling script.
    pub fn set_custom_scheduling_script(&mut self, script: &str) -> Result<OpOutput<()>> {
        crate::stub!("P14.02", script)
    }
}
