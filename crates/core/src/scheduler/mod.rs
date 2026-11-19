//! Scheduling: study-day timing, card states, SM-2 + FSRS arithmetic, answering, manual ops,
//! filtered decks (ANALYSIS §4–§10, §18).
//!
//! Owner: scheduler (everything except `queue/`, which queues-search owns). Contract: master.

pub mod fuzz;
pub mod queue;
