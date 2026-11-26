//! Cache slot for the deck-list "About N min" aggregate (A-P05.05, STORAGE-PERF).
//!
//! The estimate needs the answer count and total answer time of the last 30 days. Scanning
//! `revlog` on every deck-list render is wasteful, so the scheduler computes it once and parks
//! it here. The slot is dropped whenever a committed op (or an undo/redo replay) touches
//! `revlog`; see `Collection::invalidate_estimate_cache` callers in `undo/mod.rs`.
//!
//! The slot does not expire by itself at day rollover: callers pass the window start they want
//! (`window_start_secs`) and treat a mismatch as a miss.

use super::Collection;

/// Answer-time aggregate over a trailing window of `revlog`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct AnswerTimeAggregate {
    /// Start of the window (unix seconds, inclusive) the numbers were computed for.
    pub window_start_secs: i64,
    /// Number of answers in the window.
    pub answers: u64,
    /// Sum of answer times in the window, milliseconds.
    pub total_millis: u64,
}

#[allow(dead_code)] // consumed by the deck-list estimate (P15.01, queues-search)
impl Collection {
    /// The cached aggregate, if present and computed for `window_start_secs`.
    pub(crate) fn cached_answer_time_aggregate(
        &self,
        window_start_secs: i64,
    ) -> Option<AnswerTimeAggregate> {
        self.state
            .answer_time_aggregate
            .filter(|a| a.window_start_secs == window_start_secs)
    }

    /// Stores the aggregate (replacing any previous one).
    pub(crate) fn set_answer_time_aggregate(&mut self, aggregate: AnswerTimeAggregate) {
        self.state.answer_time_aggregate = Some(aggregate);
    }

    /// Drops the cached aggregate. Called after any committed write to `revlog`.
    pub(crate) fn invalidate_estimate_cache(&mut self) {
        self.state.answer_time_aggregate = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::Op;
    use crate::time::FixedClock;

    const NOW: i64 = 1_710_084_600;

    fn agg(start: i64) -> AnswerTimeAggregate {
        AnswerTimeAggregate {
            window_start_secs: start,
            answers: 3,
            total_millis: 9000,
        }
    }

    #[test]
    fn get_set_and_window_mismatch() {
        let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
        assert_eq!(col.cached_answer_time_aggregate(10), None);
        col.set_answer_time_aggregate(agg(10));
        assert_eq!(col.cached_answer_time_aggregate(10), Some(agg(10)));
        assert_eq!(col.cached_answer_time_aggregate(11), None);
    }

    #[test]
    fn revlog_writes_undo_and_redo_invalidate_but_other_ops_do_not() {
        let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
        col.set_answer_time_aggregate(agg(10));
        // An op that touches no revlog keeps the slot.
        col.set_config_json("someKey", serde_json::json!(1))
            .unwrap();
        assert_eq!(col.cached_answer_time_aggregate(10), Some(agg(10)));

        col.transact(Op::AnswerCard, |col| {
            let mut e = crate::revlog::RevlogEntry::default();
            col.add_revlog_entry(&mut e)
        })
        .unwrap();
        assert_eq!(col.cached_answer_time_aggregate(10), None);

        col.set_answer_time_aggregate(agg(10));
        col.undo().unwrap();
        assert_eq!(col.cached_answer_time_aggregate(10), None);

        col.set_answer_time_aggregate(agg(10));
        col.redo().unwrap();
        assert_eq!(col.cached_answer_time_aggregate(10), None);
    }
}
