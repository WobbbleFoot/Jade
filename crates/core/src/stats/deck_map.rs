//! The Card Map (P18.02, `prompts/phase-18-insights.md` D5-D7, §6): one columnar row per card
//! of a deck's subtree (home deck, so cards borrowed by a filtered deck stay with their home).
//!
//! Right/wrong use every counted answer (D5: types 0 to 3, ease 1 to 4, including learning
//! steps and cram). The newest counted answer by revlog id gives the last result. Two queries:
//! the cards (ascending id) and one revlog stream ordered by `(cid, id)` merged by id.

use rusqlite::types::Value;

use super::graphs::{ANSWERS, DAY_SECS};
use super::insights::{CardState, DeckMap, LastResult};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckId};

/// The home deck of a card; filtered decks never count as a home.
pub(super) const HOME_DECK: &str = "COALESCE(NULLIF(c.odid, 0), c.did)";

/// Larger than any plausible day number, smaller than any plausible timestamp (seconds). A
/// suspended or buried learning card loses its queue, so the unit of `due` is guessed from this.
const TIMESTAMP_FLOOR: i64 = 100_000_000;

impl Collection {
    /// The subtree of a normal deck as a JSON array for `json_each` (`?1` in scope queries).
    pub(super) fn insights_scope(&self, deck_id: DeckId) -> Result<(Value, String)> {
        let deck = self
            .get_deck(deck_id)?
            .ok_or_else(|| AppError::not_found(format!("deck {deck_id} not found")))?;
        if deck.is_filtered() {
            return Err(AppError::invalid_input(
                "Insights are not available for filtered decks",
            ));
        }
        let ids: Vec<i64> = self
            .deck_and_child_ids(deck_id)?
            .into_iter()
            .map(|d| d.0)
            .collect();
        let json = serde_json::to_string(&ids).map_err(|e| AppError::internal(e.to_string()))?;
        Ok((Value::Text(json), deck.name))
    }

    /// The Card Map of `deck_id` and its subdecks: columnar, ascending card id.
    pub fn deck_map(&self, deck_id: DeckId) -> Result<DeckMap> {
        let (scope, _) = self.insights_scope(deck_id)?;
        let timing = self.timing_today()?;
        let today = i64::from(timing.days_elapsed);
        let nda = timing.next_day_at.0;

        let mut map = DeckMap {
            deck_id,
            card_ids: Vec::new(),
            right: Vec::new(),
            wrong: Vec::new(),
            last_result: Vec::new(),
            state: Vec::new(),
            due_day: Vec::new(),
        };
        {
            let sql = format!(
                "SELECT c.id, c.type, c.queue, c.due, c.odid, c.odue FROM cards c \
                 WHERE {HOME_DECK} IN (SELECT value FROM json_each(?1)) ORDER BY c.id"
            );
            let mut stmt = self.storage.db().prepare_cached(&sql)?;
            let mut rows = stmt.query([&scope])?;
            while let Some(row) = rows.next()? {
                let (ctype, queue, due, odid, odue): (i64, i64, i64, i64, i64) = (
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                );
                map.card_ids.push(CardId(row.get(0)?));
                map.state.push(match queue {
                    -1 => CardState::Suspended,
                    -2 | -3 => CardState::Buried,
                    _ => CardState::Active,
                });
                map.due_day
                    .push(due_day(ctype, queue, due, odid, odue, today, nda));
            }
        }
        let n = map.card_ids.len();
        map.right = vec![0; n];
        map.wrong = vec![0; n];
        map.last_result = vec![LastResult::None; n];
        if n == 0 {
            return Ok(map);
        }
        let sql = format!(
            "SELECT r.cid, r.ease FROM revlog r WHERE {ANSWERS} AND r.cid IN \
             (SELECT c.id FROM cards c WHERE {HOME_DECK} IN (SELECT value FROM json_each(?1))) \
             ORDER BY r.cid, r.id"
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query([&scope])?;
        while let Some(row) = rows.next()? {
            let cid: i64 = row.get(0)?;
            let ease: i64 = row.get(1)?;
            let Ok(i) = map.card_ids.binary_search_by_key(&cid, |c| c.0) else {
                continue;
            };
            let right = ease > 1;
            if right {
                map.right[i] = map.right[i].saturating_add(1);
            } else {
                map.wrong[i] = map.wrong[i].saturating_add(1);
            }
            // Rows of one card arrive oldest first, so the last one seen is the newest.
            map.last_result[i] = if right {
                LastResult::Right
            } else {
                LastResult::Wrong
            };
        }
        Ok(map)
    }
}

/// Study-day offset of a card's due date; `i32::MAX` for new cards.
fn due_day(ctype: i64, queue: i64, due: i64, odid: i64, odue: i64, today: i64, nda: i64) -> i32 {
    if ctype == 0 {
        return i32::MAX;
    }
    let due = if odid != 0 && odue != 0 { odue } else { due };
    let day = if matches!(queue, 1 | 4) || due > TIMESTAMP_FLOOR {
        (due - nda).div_euclid(DAY_SECS) + 1
    } else {
        due - today
    };
    i32::try_from(day).unwrap_or(if day < 0 { i32::MIN } else { i32::MAX })
}
