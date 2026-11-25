//! Deck name normalisation and native-name helpers (ANALYSIS §3.7; Anki `decks/name.rs`).

use unicase::UniCase;

use super::{DECK_NAME_SEPARATOR, NATIVE_DECK_NAME_SEPARATOR, NativeDeckName};
use crate::error::{AppError, Result};
use crate::text::normalize_to_nfc;

/// `A :: B` → `A\x1fB`: NFC, ASCII control characters removed (this also strips any `\x1f` in
/// user input), each `::` component trimmed, empty components dropped. Empty → `InvalidInput`.
pub(super) fn native_from_human(name: &str) -> Result<NativeDeckName> {
    let cleaned: String = normalize_to_nfc(name)
        .chars()
        .filter(|c| !c.is_ascii_control())
        .collect();
    let native = cleaned
        .split(DECK_NAME_SEPARATOR)
        .map(str::trim)
        .filter(|component| !component.is_empty())
        .collect::<Vec<_>>()
        .join(&NATIVE_DECK_NAME_SEPARATOR.to_string());
    if native.is_empty() {
        return Err(AppError::invalid_input("deck name must not be empty")
            .with_details(serde_json::json!({ "field": "name" })));
    }
    Ok(NativeDeckName(native))
}

impl NativeDeckName {
    /// Number of components (`A\x1fB` → 2).
    pub(crate) fn component_count(&self) -> usize {
        self.components().count()
    }

    /// The last component (`A\x1fB` → `B`).
    pub(crate) fn leaf(&self) -> &str {
        self.0
            .rsplit(NATIVE_DECK_NAME_SEPARATOR)
            .next()
            .unwrap_or(&self.0)
    }

    /// True if `self` names the same deck as `other` (unicase).
    pub(crate) fn same_as(&self, other: &NativeDeckName) -> bool {
        UniCase::new(self.0.as_str()) == UniCase::new(other.0.as_str())
    }

    /// True if `self` is a strict descendant of `ancestor`, comparing components with unicase.
    pub(crate) fn is_descendant_of(&self, ancestor: &NativeDeckName) -> bool {
        let mut mine = self.components();
        let mut count = 0;
        for theirs in ancestor.components() {
            match mine.next() {
                Some(component) if UniCase::new(component) == UniCase::new(theirs) => count += 1,
                _ => return false,
            }
        }
        count > 0 && mine.next().is_some()
    }

    /// `parent\x1f<components of self after the first skip>`: re-roots the tail of `self`.
    pub(crate) fn rerooted(&self, parent: &NativeDeckName, skip: usize) -> NativeDeckName {
        let tail: Vec<&str> = self.components().skip(skip).collect();
        if tail.is_empty() {
            return parent.clone();
        }
        NativeDeckName(format!(
            "{}{NATIVE_DECK_NAME_SEPARATOR}{}",
            parent.0,
            tail.join(&NATIVE_DECK_NAME_SEPARATOR.to_string())
        ))
    }
}
