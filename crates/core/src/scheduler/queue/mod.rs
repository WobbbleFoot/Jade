//! The v3 study queue: limits, gathering, sorting, mixing, session (ANALYSIS §9).
//!
//! Owner: queues-search (P05.*). Contract: master.

/// The built queues for the current deck and day (P05.03).
#[derive(Debug, Clone, Default)]
pub struct CardQueues {
    _private: (),
}
