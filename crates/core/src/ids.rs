//! Id newtypes and the id generator.
//!
//! **RULE (ANALYSIS §4):** note, card and revlog ids are millisecond timestamps; when many
//! objects are added quickly, bump by +1 ms until unique. Deck, preset and note type ids are
//! also ms timestamps.
//!
//! Owner: master (shared contract file).

use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::time::Clock;

macro_rules! define_id {
    ($(#[$meta:meta])* $name:ident) => {
        $(#[$meta])*
        #[derive(
            Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
        )]
        #[cfg_attr(feature = "specta", derive(specta::Type))]
        #[serde(transparent)]
        pub struct $name(pub i64);

        impl From<i64> for $name {
            fn from(raw: i64) -> Self {
                Self(raw)
            }
        }

        impl From<$name> for i64 {
            fn from(id: $name) -> Self {
                id.0
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                write!(f, "{}", self.0)
            }
        }
    };
}

define_id!(
    /// `notes.id`.
    NoteId
);
define_id!(
    /// `cards.id`.
    CardId
);
define_id!(
    /// `decks.id`. Id `1` is the Default deck.
    DeckId
);
define_id!(
    /// `notetypes.id`.
    NotetypeId
);
define_id!(
    /// `deck_config.id`. Id `1` is the Default preset.
    DeckConfigId
);
define_id!(
    /// `revlog.id` (the review's timestamp in ms).
    RevlogId
);

impl DeckId {
    /// The undeletable Default deck.
    pub const DEFAULT: Self = Self(1);
}

impl DeckConfigId {
    /// The undeletable Default options preset.
    pub const DEFAULT: Self = Self(1);
}

/// Update sequence number. `-1` marks a local change not yet synced.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct Usn(pub i32);

impl Usn {
    /// A local change pending sync.
    pub const PENDING: Self = Self(-1);

    /// True if this object has local changes not yet sent to the server.
    pub const fn is_pending_sync(self) -> bool {
        self.0 == -1
    }
}

/// Issues millisecond-timestamp ids that are strictly increasing within a collection session
/// and unique in the target table.
///
/// The candidate is `max(now_ms, last_issued + 1)`; while `exists(candidate)` reports a clash
/// (the table already holds it, e.g. from an import), it is bumped by +1 ms.
#[derive(Debug, Default, Clone)]
pub struct IdGenerator {
    last_issued: i64,
}

impl IdGenerator {
    /// A generator that has issued nothing yet.
    pub const fn new() -> Self {
        Self { last_issued: 0 }
    }

    /// Returns the next id for a table. `exists` checks the table (storage passes a SQL lookup;
    /// pass `|_| Ok(false)` when no table check is needed).
    pub fn next<T: From<i64>>(
        &mut self,
        clock: &dyn Clock,
        mut exists: impl FnMut(i64) -> Result<bool>,
    ) -> Result<T> {
        let mut candidate = clock.now_millis().0.max(self.last_issued.saturating_add(1));
        while exists(candidate)? {
            candidate = candidate.saturating_add(1);
        }
        self.last_issued = candidate;
        Ok(T::from(candidate))
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;
    use crate::time::{FixedClock, TimestampMillis};

    fn no_table(_: i64) -> Result<bool> {
        Ok(false)
    }

    #[test]
    fn ids_follow_the_clock_when_it_moves() {
        let clock = FixedClock::new(TimestampMillis(1_000));
        let mut ids = IdGenerator::new();
        assert_eq!(ids.next::<NoteId>(&clock, no_table).unwrap(), NoteId(1_000));
        clock.advance_millis(500);
        assert_eq!(ids.next::<NoteId>(&clock, no_table).unwrap(), NoteId(1_500));
    }

    #[test]
    fn ids_are_strictly_increasing_under_a_frozen_clock() {
        let clock = FixedClock::new(TimestampMillis(1_700_000_000_000));
        let mut ids = IdGenerator::new();
        let issued: Vec<CardId> = (0..1_000)
            .map(|_| ids.next(&clock, no_table).unwrap())
            .collect();
        assert!(issued.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(issued[0], CardId(1_700_000_000_000));
        assert_eq!(issued[999], CardId(1_700_000_000_999));
    }

    #[test]
    fn ids_never_go_backwards_when_the_clock_does() {
        let clock = FixedClock::new(TimestampMillis(5_000));
        let mut ids = IdGenerator::new();
        let first: RevlogId = ids.next(&clock, no_table).unwrap();
        clock.set(TimestampMillis(4_000));
        let second: RevlogId = ids.next(&clock, no_table).unwrap();
        assert!(second > first);
    }

    #[test]
    fn ids_skip_values_already_in_the_table() {
        let clock = FixedClock::new(TimestampMillis(100));
        let taken: HashSet<i64> = [100, 101, 102, 104].into();
        let mut ids = IdGenerator::new();
        let check = |id| Ok(taken.contains(&id));
        assert_eq!(ids.next::<NoteId>(&clock, check).unwrap(), NoteId(103));
        assert_eq!(ids.next::<NoteId>(&clock, check).unwrap(), NoteId(105));
    }

    #[test]
    fn table_check_errors_propagate() {
        let clock = FixedClock::new(TimestampMillis(1));
        let mut ids = IdGenerator::new();
        let result = ids.next::<NoteId>(&clock, |_| Err(crate::error::AppError::db("locked")));
        assert!(result.is_err());
    }

    #[test]
    fn ids_and_usn_serialise_as_plain_numbers() {
        assert_eq!(
            serde_json::to_string(&CardId(1_700_000_000_123)).unwrap(),
            "1700000000123"
        );
        assert_eq!(serde_json::to_string(&Usn::PENDING).unwrap(), "-1");
        assert!(Usn(-1).is_pending_sync());
        assert_eq!(DeckId::DEFAULT, DeckId(1));
    }
}
