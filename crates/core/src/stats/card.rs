//! `card_stats()`: Card Info (ANALYSIS §22) — one card's properties and full history.

use super::CardStats;
use super::graphs::card_retrievability;
use crate::cards::{CardQueue, CardType, FsrsMemoryState};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::CardId;
use crate::limits::shown_name;
use crate::revlog::RevlogReviewKind;
use crate::time::TimestampSecs;

const DAY_SECS: i64 = 86_400;

impl Collection {
    pub(crate) fn card_stats_inner(&mut self, card_id: CardId) -> Result<CardStats> {
        let card = self
            .get_card(card_id)?
            .ok_or_else(|| AppError::not_found(format!("card {card_id} not found")))?;
        let note = self
            .get_note(card.note_id)?
            .ok_or_else(|| AppError::not_found(format!("note {} not found", card.note_id)))?;
        let deck = self
            .get_deck(card.deck_id)?
            .map(|d| d.name)
            .unwrap_or_default();
        let notetype = self.get_notetype(note.notetype_id)?;
        let (notetype_name, template) = match &notetype {
            Some(nt) => {
                // Cloze note types have one template for every ordinal.
                let idx = if nt.is_cloze() {
                    0
                } else {
                    usize::from(card.template_idx)
                };
                (
                    nt.name.clone(),
                    nt.templates
                        .get(idx)
                        .map(|t| t.name.clone())
                        .unwrap_or_default(),
                )
            }
            None => (String::new(), String::new()),
        };

        let mut revlog = self.get_revlog_for_card(card_id)?;
        revlog.sort_by_key(|e| std::cmp::Reverse(e.id.0));
        let answers: Vec<_> = revlog
            .iter()
            .filter(|e| {
                (1..=4).contains(&e.button_chosen)
                    && matches!(
                        e.review_kind,
                        RevlogReviewKind::Learning
                            | RevlogReviewKind::Review
                            | RevlogReviewKind::Relearning
                            | RevlogReviewKind::Filtered
                    )
            })
            .collect();
        let total_millis: u64 = answers.iter().map(|e| u64::from(e.taken_millis)).sum();
        let average_millis = if answers.is_empty() {
            0
        } else {
            total_millis / answers.len() as u64
        };
        let first_review = answers.last().map(|e| TimestampSecs(e.id.0 / 1000));
        let latest_review = answers.first().map(|e| TimestampSecs(e.id.0 / 1000));

        let timing = self.timing_today()?;
        let home_due = if card.original_deck_id.0 != 0 && card.original_due != 0 {
            card.original_due
        } else {
            card.due
        };
        let (due_date, due_position) = match (card.ctype, card.queue) {
            (CardType::New, _) => (None, u32::try_from(home_due).ok()),
            (_, CardQueue::Learn | CardQueue::PreviewRepeat) => {
                (Some(TimestampSecs(i64::from(card.due))), None)
            }
            _ => {
                // Start of the study day `home_due`.
                let days_ahead = i64::from(home_due) - i64::from(timing.days_elapsed);
                (
                    Some(TimestampSecs(
                        timing.next_day_at.0 + (days_ahead - 1) * DAY_SECS,
                    )),
                    None,
                )
            }
        };

        let fsrs = self.get_preferences()?.fsrs;
        let memory_state = match (card.data.fsrs_stability, card.data.fsrs_difficulty) {
            (Some(stability), Some(difficulty)) => Some(FsrsMemoryState {
                stability,
                difficulty,
            }),
            _ => None,
        };
        let retrievability = if fsrs && card.ctype != CardType::New {
            card_retrievability(&card.data, home_due, card.interval, &timing)
        } else {
            None
        };
        let desired_retention = if fsrs {
            match card.data.fsrs_desired_retention {
                Some(dr) => Some(dr),
                None => Some(
                    self.config_for_deck(card.home_deck_id())?
                        .inner
                        .desired_retention,
                ),
            }
        } else {
            None
        };

        Ok(CardStats {
            card_id,
            note_id: card.note_id,
            deck: shown_name(&deck).into_owned(),
            notetype: shown_name(&notetype_name).into_owned(),
            template: shown_name(&template).into_owned(),
            added: TimestampSecs(card_id.0 / 1000),
            first_review,
            latest_review,
            due_date,
            due_position,
            interval_days: card.interval,
            ease: u32::from(card.ease_factor),
            reviews: card.reps,
            lapses: card.lapses,
            average_millis: u32::try_from(average_millis).unwrap_or(u32::MAX),
            total_millis: u32::try_from(total_millis).unwrap_or(u32::MAX),
            memory_state,
            retrievability,
            desired_retention,
            custom_data: card.data.custom_data.clone().unwrap_or_default(),
            revlog,
        })
    }
}
