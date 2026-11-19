//! Review log: append-only answer history (ANALYSIS §3.4).
//!
//! Owner: core-storage (P01.09). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{CardId, RevlogId, Usn};

/// `revlog.type` (exact integer values).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum RevlogReviewKind {
    #[default]
    Learning = 0,
    Review = 1,
    Relearning = 2,
    /// Early review in a filtered deck (cram).
    Filtered = 3,
    Manual = 4,
    Rescheduled = 5,
}

/// One revlog row.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RevlogEntry {
    /// Answer time in ms (also the id).
    pub id: RevlogId,
    pub card_id: CardId,
    pub usn: Usn,
    /// Button 1–4; 0 = manual reschedule.
    pub button_chosen: u8,
    /// New interval: positive = days, negative = seconds.
    pub interval: i32,
    /// Previous interval, same sign convention.
    pub last_interval: i32,
    /// Ease permille, or FSRS difficulty scaled to 100–1100.
    pub ease_factor: u32,
    /// Answer time in ms (capped by the preset).
    pub taken_millis: u32,
    pub review_kind: RevlogReviewKind,
}

impl RevlogEntry {
    /// `interval` in seconds (days × 86 400 when positive).
    pub fn interval_secs(&self) -> i64 {
        interval_to_secs(self.interval)
    }

    /// `last_interval` in seconds.
    pub fn last_interval_secs(&self) -> i64 {
        interval_to_secs(self.last_interval)
    }
}

fn interval_to_secs(ivl: i32) -> i64 {
    if ivl > 0 {
        i64::from(ivl) * 86_400
    } else {
        -i64::from(ivl)
    }
}

impl Collection {
    /// Appends a revlog row (id assigned if 0). Call inside `transact`.
    pub fn add_revlog_entry(&mut self, entry: &mut RevlogEntry) -> Result<RevlogId> {
        crate::stub!("P01.09", entry)
    }

    /// A card's history, oldest first.
    pub fn get_revlog_for_card(&self, card_id: CardId) -> Result<Vec<RevlogEntry>> {
        crate::stub!("P01.09", card_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interval_sign_convention() {
        let e = RevlogEntry {
            interval: 3,
            last_interval: -600,
            ..Default::default()
        };
        assert_eq!(e.interval_secs(), 259_200);
        assert_eq!(e.last_interval_secs(), 600);
    }
}
