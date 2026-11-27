//! Per-card right/wrong statistics for Card Detail (P18.02, M10, D5, D15).

use super::graphs::ANSWERS;
use super::insights::{CardInsights, LastResult};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::CardId;

impl Collection {
    /// Right/wrong tally, last result, right-streak and average time of one card, over every
    /// counted answer (types 0 to 3, ease 1 to 4). FSRS values come from `card_stats`.
    pub fn card_insights(&self, card_id: CardId) -> Result<CardInsights> {
        let card = self
            .get_card(card_id)?
            .ok_or_else(|| AppError::not_found(format!("card {card_id} not found")))?;
        let sql = format!(
            "SELECT r.id, r.ease, r.time FROM revlog r WHERE {ANSWERS} AND r.cid = ?1 \
             ORDER BY r.id"
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query([card_id.0])?;
        let (mut right, mut wrong, mut streak) = (0u32, 0u32, 0u32);
        let mut last: Option<(i64, bool)> = None;
        let (mut time_sum, mut n) = (0u64, 0u64);
        while let Some(row) = rows.next()? {
            let id: i64 = row.get(0)?;
            let is_right = row.get::<_, i64>(1)? > 1;
            let ms: i64 = row.get(2)?;
            if is_right {
                right = right.saturating_add(1);
                streak = streak.saturating_add(1);
            } else {
                wrong = wrong.saturating_add(1);
                streak = 0;
            }
            time_sum += u64::try_from(ms).unwrap_or(0);
            n += 1;
            last = Some((id, is_right));
        }
        Ok(CardInsights {
            card_id,
            right,
            wrong,
            last_result: match last {
                None => LastResult::None,
                Some((_, true)) => LastResult::Right,
                Some((_, false)) => LastResult::Wrong,
            },
            last_answered_ms: last.map(|(id, _)| id),
            right_streak: streak,
            lapses: card.lapses,
            avg_ms: (n > 0).then(|| u32::try_from((time_sum + n / 2) / n).unwrap_or(u32::MAX)),
        })
    }
}
