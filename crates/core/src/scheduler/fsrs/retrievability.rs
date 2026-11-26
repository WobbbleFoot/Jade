//! FSRS retrievability (ANALYSIS §8.2 RULE: `R(t, S) = (1 + factor·t/S)^(−decay)`), shared by
//! the scheduler, search (`prop:r`), queue ordering and statistics. Port of Anki's
//! `current_retrievability_seconds` and the `extract_fsrs_retrievability` SQL function.

use rusqlite::Connection;
use rusqlite::functions::FunctionFlags;

use crate::cards::{Card, CardData, FsrsMemoryState};
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::time::TimestampSecs;

/// Decay assumed for a state written before `decay` was stored (FSRS-4.5/5, as Anki).
pub(crate) const LEGACY_DECAY: f32 = 0.5;

/// Days in a "due is a timestamp" threshold: larger dues are seconds (Anki's 365 000 test).
const DUE_IS_TIMESTAMP: i64 = 365_000;

/// Probability of recall after `elapsed_secs` (fractional days) for `memory` and `decay`.
///
/// Stable crate API: queues-search's local copies in `stats/graphs.rs` and
/// `scheduler/queue/gather.rs` switch to this.
pub(crate) fn retrievability_at(memory: FsrsMemoryState, elapsed_secs: u32, decay: f32) -> f32 {
    fsrs::current_retrievability(
        fsrs::MemoryState {
            stability: memory.stability,
            difficulty: memory.difficulty,
        },
        elapsed_secs as f32 / 86_400.0,
        decay,
    )
}

/// Seconds since the card was last reviewed: `lrt` when stored, else derived from the due and
/// interval (Anki `extract_fsrs_retrievability`). `due` is the original due in a filtered deck.
pub(crate) fn elapsed_secs_since_review(
    data: &CardData,
    due: i64,
    interval: i64,
    days_elapsed: i64,
    _next_day_at: TimestampSecs,
    now: TimestampSecs,
) -> u32 {
    let secs = match data.last_review_time {
        Some(lrt) => now.0.saturating_sub(lrt.0),
        // An intraday (re)learning card: `due` is a timestamp; reviewed `interval` days before.
        None if due > DUE_IS_TIMESTAMP => now
            .0
            .saturating_sub(due.saturating_sub(interval.saturating_mul(86_400))),
        None => days_elapsed
            .saturating_sub(due - interval)
            .saturating_mul(86_400),
    };
    u32::try_from(secs.max(0)).unwrap_or(u32::MAX)
}

/// `cards.data` → retrievability, or `None` without a memory state.
pub(crate) fn data_retrievability(
    data: &CardData,
    due: i64,
    interval: i64,
    days_elapsed: i64,
    next_day_at: TimestampSecs,
    now: TimestampSecs,
) -> Option<f32> {
    let memory = data.memory_state()?;
    let secs = elapsed_secs_since_review(data, due, interval, days_elapsed, next_day_at, now);
    Some(retrievability_at(
        memory,
        secs,
        data.fsrs_decay.unwrap_or(LEGACY_DECAY),
    ))
}

/// Registers `extract_fsrs_retrievability(data, due, ivl, days_elapsed, next_day_at, now)` →
/// REAL or NULL, used by `prop:r` and the retrievability review orders. For storage to call
/// when it opens a connection.
// Unused until storage registers it on open (P04.04 request to core-storage).
#[allow(dead_code)]
pub(crate) fn register_sql_functions(db: &Connection) -> Result<()> {
    db.create_scalar_function(
        "extract_fsrs_retrievability",
        6,
        FunctionFlags::SQLITE_DETERMINISTIC | FunctionFlags::SQLITE_UTF8,
        |ctx| {
            let data: Option<String> = ctx.get(0)?;
            let Some(data) = data else {
                return Ok(None);
            };
            let data = CardData::from_json(&data);
            Ok(data_retrievability(
                &data,
                ctx.get(1)?,
                ctx.get(2)?,
                ctx.get(3)?,
                TimestampSecs(ctx.get(4)?),
                TimestampSecs(ctx.get(5)?),
            )
            .map(f64::from))
        },
    )
    .map_err(|e| AppError::db(format!("register extract_fsrs_retrievability: {e}")))
}

impl Collection {
    /// The card's probability of recall now; `None` without a memory state.
    pub(crate) fn card_retrievability(&self, card: &Card) -> Result<Option<f32>> {
        let timing = self.timing_today()?;
        let due = if card.original_deck_id.0 != 0 && card.original_due != 0 {
            card.original_due
        } else {
            card.due
        };
        Ok(data_retrievability(
            &card.data,
            i64::from(due),
            i64::from(card.interval),
            i64::from(timing.days_elapsed),
            timing.next_day_at,
            timing.now,
        ))
    }
}

#[cfg(test)]
mod tests;
