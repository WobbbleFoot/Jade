//! The Add screen's default deck and note type (ADD-DEFAULTS-CORE), as the reference
//! `rslib/src/adding.rs`. Read-only: no op, no undo entry.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::config::BoolKey;
use crate::error::{AppError, Result};
use crate::ids::{DeckId, NotetypeId};

/// The deck and note type the Add screen opens with (rslib/src/adding.rs:8-11).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckAndNotetype {
    pub deck_id: DeckId,
    pub notetype_id: NotetypeId,
}

impl Collection {
    /// The Add screen's defaults (rslib/src/adding.rs:25-51). `home_deck` is the home deck of
    /// the card being reviewed, if any.
    ///
    /// - With `addToCur` on: the current deck for adding, then that deck's last note type.
    /// - With it off: the current note type, then its last deck, else the current deck.
    pub fn defaults_for_adding(&self, home_deck: Option<DeckId>) -> Result<DeckAndNotetype> {
        let (deck_id, notetype_id) = if self.get_bool(BoolKey::AddToCurrentDeck)? {
            let deck_id = self.current_deck_for_adding(home_deck)?;
            (deck_id, self.default_notetype_for_deck(deck_id)?)
        } else {
            let notetype_id = self.current_notetype_for_adding()?;
            let deck_id = match self.default_deck_for_notetype(notetype_id)? {
                Some(deck_id) => deck_id,
                None => self.current_deck_for_adding(home_deck)?,
            };
            (deck_id, notetype_id)
        };
        Ok(DeckAndNotetype {
            deck_id,
            notetype_id,
        })
    }

    /// The current deck if it is normal, else the home deck (filtered or not), else Default
    /// (rslib/src/adding.rs:55-71).
    fn current_deck_for_adding(&self, home_deck: Option<DeckId>) -> Result<DeckId> {
        if let Some(current) = self.get_deck(self.current_deck_id()?)?
            && !current.is_filtered()
        {
            return Ok(current.id);
        }
        if let Some(home) = home_deck
            && self.get_deck(home)?.is_some()
        {
            return Ok(home);
        }
        match self.get_deck(DeckId::DEFAULT)? {
            Some(deck) => Ok(deck.id),
            None => Err(AppError::not_found(format!(
                "deck {} not found",
                DeckId::DEFAULT
            ))),
        }
    }

    /// `curModel` if it exists, else the first note type by name (rslib/src/adding.rs:73-86).
    fn current_notetype_for_adding(&self) -> Result<NotetypeId> {
        if let Some(ntid) = self.current_notetype_id()?
            && self.storage.notetype_exists(ntid.0)?
        {
            return Ok(ntid);
        }
        self.storage
            .first_notetype_id()?
            .ok_or_else(|| AppError::invalid_input("collection has no notetypes"))
    }

    /// The deck's last note type if it exists, else the current note type
    /// (rslib/src/adding.rs:88-97).
    fn default_notetype_for_deck(&self, did: DeckId) -> Result<NotetypeId> {
        if let Some(ntid) = self.last_notetype_for_deck(did)?
            && self.storage.notetype_exists(ntid.0)?
        {
            return Ok(ntid);
        }
        self.current_notetype_for_adding()
    }

    /// The deck notes of type `ntid` were last added to, if it still exists and is normal
    /// (rslib/src/adding.rs:105-115).
    pub fn default_deck_for_notetype(&self, ntid: NotetypeId) -> Result<Option<DeckId>> {
        if let Some(did) = self.last_deck_added_to_for_notetype(ntid)?
            && let Some(deck) = self.get_deck(did)?
            && !deck.is_filtered()
        {
            return Ok(Some(deck.id));
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::decks::{DeckKind, FilteredDeck};
    use crate::error::AppErrorKind;
    use crate::notetype::{Notetype, StockNotetypeKind};
    use crate::time::FixedClock;

    fn col() -> Collection {
        Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap()
    }

    fn normal_deck(col: &mut Collection, name: &str) -> DeckId {
        col.add_deck(name).unwrap().output
    }

    fn filtered_deck(col: &mut Collection, name: &str) -> DeckId {
        let id = normal_deck(col, name);
        let kind = DeckKind::Filtered(FilteredDeck {
            reschedule: true,
            search_terms: Vec::new(),
            preview_again_secs: 60,
            preview_hard_secs: 600,
            preview_good_secs: 0,
        });
        col.storage
            .db()
            .execute(
                "UPDATE decks SET kind = ?1 WHERE id = ?2",
                rusqlite::params![serde_json::to_string(&kind).unwrap(), id.0],
            )
            .unwrap();
        id
    }

    fn notetype(col: &Collection, name: &str) -> NotetypeId {
        col.get_notetype_by_name(name).unwrap().unwrap().id
    }

    fn basic(col: &Collection) -> NotetypeId {
        notetype(col, "Basic")
    }

    fn basic_rev(col: &Collection) -> NotetypeId {
        notetype(col, "Basic (and reversed card)")
    }

    fn cloze(col: &Collection) -> NotetypeId {
        notetype(col, "Cloze")
    }

    fn set(col: &mut Collection, key: &str, value: serde_json::Value) {
        col.set_config_json(key, value).unwrap();
    }

    fn set_current_notetype(col: &mut Collection, ntid: NotetypeId) {
        set(col, "curModel", json!(ntid.0));
    }

    fn set_last_notetype_for_deck(col: &mut Collection, did: DeckId, ntid: NotetypeId) {
        set(col, &format!("_deck_{}_lastNotetype", did.0), json!(ntid.0));
    }

    fn set_last_deck_for_notetype(col: &mut Collection, ntid: NotetypeId, did: DeckId) {
        set(col, &format!("_nt_{}_lastDeck", ntid.0), json!(did.0));
    }

    fn clear_aux_config_for_notetype(col: &mut Collection, ntid: NotetypeId) {
        col.remove_config(&format!("_nt_{}_lastDeck", ntid.0))
            .unwrap();
    }

    fn set_add_to_current(col: &mut Collection, on: bool) {
        col.set_bool(BoolKey::AddToCurrentDeck, on).unwrap();
    }

    /// Port of the reference `defaults` test (rslib/src/adding.rs:139-231), case by case.
    #[test]
    fn defaults() {
        let mut col = col();
        let normal_deck1 = normal_deck(&mut col, "n1");
        let filtered_deck1 = filtered_deck(&mut col, "f1");
        let normal_deck2 = normal_deck(&mut col, "n2");
        let filtered_deck2 = filtered_deck(&mut col, "f2");
        let normal_deck3 = normal_deck(&mut col, "n3");

        // AddingDefaultsToCurrentDeck defaults to true

        // Current deck, unset deck's last notetype; fall back to first notetype in
        // collection
        col.set_current_deck(normal_deck1).unwrap();
        let defaults = col
            .defaults_for_adding(
                // Invalid ID to confirm it's not used
                Some(DeckId(0)),
            )
            .unwrap();
        assert_eq!(defaults.deck_id, normal_deck1);
        assert_eq!(defaults.notetype_id, basic(&col));

        // Current deck, current note type
        let cloze_id = cloze(&col);
        set_current_notetype(&mut col, cloze_id);
        let defaults = col.defaults_for_adding(Some(DeckId(0))).unwrap();
        assert_eq!(defaults.deck_id, normal_deck1);
        assert_eq!(defaults.notetype_id, cloze_id);

        // Current deck, deck's last note type
        let basic_rev_id = basic_rev(&col);
        set_last_notetype_for_deck(&mut col, normal_deck1, basic_rev_id);
        let defaults = col.defaults_for_adding(Some(DeckId(0))).unwrap();
        assert_eq!(defaults.deck_id, normal_deck1);
        assert_eq!(defaults.notetype_id, basic_rev_id);

        // Provided deck
        col.set_current_deck(filtered_deck1).unwrap();
        let defaults = col.defaults_for_adding(Some(normal_deck1)).unwrap();
        assert_eq!(defaults.deck_id, normal_deck1);

        // Invalid provided deck; fall back to default deck
        let defaults = col.defaults_for_adding(Some(DeckId(0))).unwrap();
        assert_eq!(defaults.deck_id, DeckId(1));
        // (Jade) no home deck at all behaves the same.
        let defaults = col.defaults_for_adding(None).unwrap();
        assert_eq!(defaults.deck_id, DeckId(1));

        // AddingDefaultsToCurrentDeck=false
        set_add_to_current(&mut col, false);

        // Unset current note type; fall back to first notetype and current deck
        let basic_id = basic(&col);
        col.remove_config("curModel").unwrap();
        clear_aux_config_for_notetype(&mut col, basic_id);
        col.set_current_deck(normal_deck2).unwrap();
        let defaults = col.defaults_for_adding(Some(DeckId(0))).unwrap();
        assert_eq!(defaults.deck_id, normal_deck2);
        assert_eq!(defaults.notetype_id, basic_id);

        // Invalid current note type; fall back to first notetype and current deck
        clear_aux_config_for_notetype(&mut col, basic_id);
        set_current_notetype(
            &mut col,
            // Set to an invalid notetype to trigger fallback
            NotetypeId(0),
        );
        let defaults = col.defaults_for_adding(Some(DeckId(0))).unwrap();
        assert_eq!(defaults.deck_id, normal_deck2);
        assert_eq!(defaults.notetype_id, basic_id);

        // Current notetype, current deck
        let nt = basic_id;
        set_current_notetype(&mut col, nt);
        clear_aux_config_for_notetype(&mut col, nt);
        let defaults = col.defaults_for_adding(Some(DeckId(0))).unwrap();
        assert_eq!(defaults.deck_id, normal_deck2);
        assert_eq!(defaults.notetype_id, nt);

        // Current notetype, non-existing notetype's last deck; fall back to current
        // deck
        set_last_deck_for_notetype(&mut col, nt, DeckId(0));
        let defaults = col.defaults_for_adding(Some(DeckId(0))).unwrap();
        assert_eq!(defaults.deck_id, normal_deck2);
        assert_eq!(defaults.notetype_id, nt);

        // Current notetype, notetype's last deck (filtered); fall back to current
        // deck
        set_last_deck_for_notetype(&mut col, nt, filtered_deck2);
        let defaults = col.defaults_for_adding(Some(DeckId(0))).unwrap();
        assert_eq!(defaults.deck_id, normal_deck2);
        assert_eq!(defaults.notetype_id, nt);

        // Current notetype, notetype's last deck (normal)
        set_last_deck_for_notetype(&mut col, nt, normal_deck3);
        let defaults = col.defaults_for_adding(Some(DeckId(0))).unwrap();
        assert_eq!(defaults.deck_id, normal_deck3);
        assert_eq!(defaults.notetype_id, nt);
    }

    /// rslib/src/adding.rs:66-68: the home deck has no filtered check.
    #[test]
    fn a_filtered_home_deck_is_used_when_the_current_deck_is_filtered() {
        let mut col = col();
        let current = filtered_deck(&mut col, "f1");
        let home = filtered_deck(&mut col, "f2");
        col.set_current_deck(current).unwrap();
        for on in [true, false] {
            set_add_to_current(&mut col, on);
            let defaults = col.defaults_for_adding(Some(home)).unwrap();
            assert_eq!(defaults.deck_id, home, "addToCur {on}");
        }
    }

    /// config/mod.rs:109-120 (reference): a `curModel` that doesn't parse reads as unset.
    #[test]
    fn a_non_number_current_notetype_reads_as_unset() {
        let mut col = col();
        let cloze_id = cloze(&col);
        set(&mut col, "curModel", json!(cloze_id.0.to_string()));
        for on in [true, false] {
            set_add_to_current(&mut col, on);
            let defaults = col.defaults_for_adding(None).unwrap();
            assert_eq!(defaults.notetype_id, basic(&col), "addToCur {on}");
        }
    }

    /// rslib/src/adding.rs:90-93: a deck's last note type that is gone falls back to the
    /// current note type.
    #[test]
    fn a_missing_last_notetype_for_the_deck_falls_back_to_the_current_notetype() {
        let mut col = col();
        let deck = normal_deck(&mut col, "n1");
        col.set_current_deck(deck).unwrap();
        let cloze_id = cloze(&col);
        set_current_notetype(&mut col, cloze_id);
        set_last_notetype_for_deck(&mut col, deck, NotetypeId(12345));
        let defaults = col.defaults_for_adding(None).unwrap();
        assert_eq!(defaults.deck_id, deck);
        assert_eq!(defaults.notetype_id, cloze_id);
    }

    /// rslib/src/adding.rs:84: no note types at all is InvalidInput.
    #[test]
    fn no_notetypes_is_invalid_input() {
        let col = col();
        col.storage
            .db()
            .execute("DELETE FROM notetypes", [])
            .unwrap();
        let err = col.defaults_for_adding(None).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput, "{err:?}");
    }

    /// NOTETYPE-FIRST-BY-NAME: the first note type is the first by name, not by id (the
    /// reference 26.09.4 gave Alpha over Zeta/Mid).
    #[test]
    fn anatomy_before_basic() {
        let mut col = col();
        let mut nt: Notetype = col.stock_notetype(StockNotetypeKind::Basic).unwrap();
        nt.name = "Anatomy".into();
        let anatomy = col.add_notetype(nt).unwrap().output;
        assert!(anatomy.0 > basic(&col).0, "Anatomy must have the higher id");
        col.remove_config("curModel").unwrap();
        for on in [true, false] {
            set_add_to_current(&mut col, on);
            let defaults = col.defaults_for_adding(None).unwrap();
            assert_eq!(defaults.notetype_id, anatomy, "addToCur {on}");
            assert_eq!(defaults.deck_id, DeckId::DEFAULT, "addToCur {on}");
        }
    }

    /// rslib/src/adding.rs:105-115.
    #[test]
    fn default_deck_for_notetype_needs_an_existing_normal_deck() {
        let mut col = col();
        let nt = basic(&col);
        let normal = normal_deck(&mut col, "n1");
        let filtered = filtered_deck(&mut col, "f1");
        assert_eq!(col.default_deck_for_notetype(nt).unwrap(), None, "unset");
        set_last_deck_for_notetype(&mut col, nt, DeckId(424242));
        assert_eq!(col.default_deck_for_notetype(nt).unwrap(), None, "missing");
        set_last_deck_for_notetype(&mut col, nt, filtered);
        assert_eq!(col.default_deck_for_notetype(nt).unwrap(), None, "filtered");
        set_last_deck_for_notetype(&mut col, nt, normal);
        assert_eq!(
            col.default_deck_for_notetype(nt).unwrap(),
            Some(normal),
            "normal"
        );
    }
}
