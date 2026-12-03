//! The carrier ledger (SEC-UNSAFE-ATTR-b1). A field editor writes each rendered link and picture
//! with a carrier: its stored attributes, base64 JSON (`app/src/features/editor/engine/display.ts`).
//! When one is copied out of a Jade editor with a target the strict paste rules refuse (tel:, ftp:,
//! file:), the editor tells this ledger; a later paste of that exact carrier keeps its target. A
//! carrier a web page wrote, or one copied before the app started, is not in the ledger and gets
//! the strict rules.
//!
//! Only 128-bit keyed tags are kept. The key is made once per process and never leaves Rust, and
//! neither do the tags: the page sends carrier strings and gets booleans back, so guessing a
//! remembered carrier means a blind 128-bit collision.
//!
//! Both commands are sync `fn`s: Tauri runs them on the main thread in arrival order, so a paste's
//! `known` never overtakes the copy's `remember` sent before it.

use std::collections::{HashSet, VecDeque};
use std::hash::{BuildHasher, RandomState};
use std::sync::{Mutex, MutexGuard};

use jade_core::AppError;
use tauri::State;

/// Tags kept; the oldest goes first (a carrier copied that long ago pastes under the strict rules).
pub const MAX_REMEMBERED: usize = 4096;
/// Carriers per call. A longer `remember` batch is ignored; a longer `known` batch is all unknown.
pub const MAX_BATCH: usize = 64;
/// Bytes per carrier. A longer one is never remembered and never known.
pub const MAX_CARRIER_LEN: usize = 64 * 1024;

/// Tauri-managed: one per process.
pub struct CarrierLedger {
    /// Two independently keyed SipHash instances; their two 64-bit hashes make one tag.
    keys: (RandomState, RandomState),
    tags: Mutex<Tags>,
}

#[derive(Default)]
struct Tags {
    set: HashSet<u128>,
    /// Insertion order, for eviction. Holds exactly the members of `set`.
    order: VecDeque<u128>,
}

impl Default for CarrierLedger {
    fn default() -> Self {
        Self::new()
    }
}

impl CarrierLedger {
    /// An empty ledger with a fresh random key.
    pub fn new() -> Self {
        Self {
            keys: (RandomState::new(), RandomState::new()),
            tags: Mutex::new(Tags::default()),
        }
    }

    fn tag(&self, carrier: &str) -> u128 {
        let high = u128::from(self.keys.0.hash_one(carrier));
        let low = u128::from(self.keys.1.hash_one(carrier));
        (high << 64) | low
    }

    fn lock(&self) -> MutexGuard<'_, Tags> {
        // A panic while the lock was held can at worst leave one tag in `set` but not in `order`
        // (it would never be evicted) or the reverse (evicting it is a no-op). Neither makes a
        // carrier known that was not remembered, so the data is still sound: keep using it.
        self.tags
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Remembers carriers copied out of an editor. Ignores a batch over [`MAX_BATCH`] and any
    /// carrier over [`MAX_CARRIER_LEN`].
    pub fn remember(&self, carriers: &[String]) {
        if carriers.len() > MAX_BATCH {
            return;
        }
        let tags: Vec<u128> = carriers
            .iter()
            .filter(|c| c.len() <= MAX_CARRIER_LEN)
            .map(|c| self.tag(c))
            .collect();
        let mut inner = self.lock();
        for tag in tags {
            if !inner.set.insert(tag) {
                continue;
            }
            inner.order.push_back(tag);
            if inner.order.len() > MAX_REMEMBERED
                && let Some(old) = inner.order.pop_front()
            {
                inner.set.remove(&old);
            }
        }
    }

    /// For each carrier, whether it was remembered (and not evicted since).
    pub fn known(&self, carriers: &[String]) -> Vec<bool> {
        if carriers.len() > MAX_BATCH {
            return vec![false; carriers.len()];
        }
        let inner = self.lock();
        carriers
            .iter()
            .map(|c| c.len() <= MAX_CARRIER_LEN && inner.set.contains(&self.tag(c)))
            .collect()
    }
}

/// Remembers carriers a field editor put on the clipboard (copy, cut, drag).
#[tauri::command]
#[specta::specta]
pub fn editor_carriers_remember(
    ledger: State<'_, CarrierLedger>,
    carriers: Vec<String>,
) -> Result<(), AppError> {
    ledger.remember(&carriers);
    Ok(())
}

/// For each pasted carrier, whether a field editor of this process put it on the clipboard.
#[tauri::command]
#[specta::specta]
pub fn editor_carriers_known(
    ledger: State<'_, CarrierLedger>,
    carriers: Vec<String>,
) -> Result<Vec<bool>, AppError> {
    Ok(ledger.known(&carriers))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn a_remembered_carrier_is_known() {
        let ledger = CarrierLedger::new();
        ledger.remember(&strings(&["eyJuIjoibGluayJ9", "b"]));
        assert_eq!(
            ledger.known(&strings(&["b", "eyJuIjoibGluayJ9", "c"])),
            [true, true, false]
        );
    }

    #[test]
    fn a_carrier_one_byte_different_is_unknown() {
        let ledger = CarrierLedger::new();
        ledger.remember(&strings(&["eyJuIjoibGluayJ9"]));
        assert_eq!(
            ledger.known(&strings(&[
                "eyJuIjoibGluayJ8",
                "eyJuIjoibGluayJ9 ",
                "yJuIjoibGluayJ9"
            ])),
            [false, false, false]
        );
    }

    #[test]
    fn a_new_ledger_knows_nothing_another_one_remembered() {
        let first = CarrierLedger::new();
        first.remember(&strings(&["a"]));
        let restarted = CarrierLedger::new();
        assert_eq!(restarted.known(&strings(&["a"])), [false]);
        assert_eq!(first.known(&strings(&["a"])), [true]);
    }

    #[test]
    fn the_oldest_carrier_is_forgotten_past_the_limit() {
        let ledger = CarrierLedger::new();
        let all: Vec<String> = (0..=MAX_REMEMBERED).map(|i| format!("c{i}")).collect();
        for batch in all.chunks(MAX_BATCH) {
            ledger.remember(batch);
        }
        assert_eq!(ledger.known(&all[..2]), [false, true]);
        assert_eq!(ledger.known(&all[MAX_REMEMBERED..]), [true]);
        // Remembering a known carrier again does not count twice.
        ledger.remember(&all[1..2]);
        assert_eq!(ledger.known(&all[1..2]), [true]);
        let inner = ledger.lock();
        assert_eq!(
            (inner.set.len(), inner.order.len()),
            (MAX_REMEMBERED, MAX_REMEMBERED)
        );
    }

    #[test]
    fn a_batch_over_the_limit_is_ignored_or_all_unknown() {
        let ledger = CarrierLedger::new();
        let big: Vec<String> = (0..=MAX_BATCH).map(|i| format!("c{i}")).collect();
        ledger.remember(&big);
        assert_eq!(ledger.known(&big[..1]), [false]);
        ledger.remember(&big[..MAX_BATCH]);
        assert_eq!(ledger.known(&big[..MAX_BATCH]), vec![true; MAX_BATCH]);
        assert_eq!(ledger.known(&big), vec![false; MAX_BATCH + 1]);
    }

    #[test]
    fn a_carrier_over_the_length_limit_is_never_remembered_or_known() {
        let ledger = CarrierLedger::new();
        let long = "a".repeat(MAX_CARRIER_LEN + 1);
        let max = "a".repeat(MAX_CARRIER_LEN);
        ledger.remember(&[long.clone(), max.clone()]);
        assert_eq!(ledger.known(&[long, max]), [false, true]);
    }

    #[test]
    fn a_poisoned_lock_still_answers() {
        let ledger = std::sync::Arc::new(CarrierLedger::new());
        ledger.remember(&strings(&["a"]));
        let poisoner = std::sync::Arc::clone(&ledger);
        let _ = std::thread::spawn(move || {
            let _guard = poisoner.tags.lock();
            panic!("poison the ledger");
        })
        .join();
        assert!(ledger.tags.is_poisoned());
        ledger.remember(&strings(&["b"]));
        assert_eq!(
            ledger.known(&strings(&["a", "b", "c"])),
            [true, true, false]
        );
    }
}
