//! Scheduling: study-day timing, card states, SM-2 + FSRS arithmetic, answering, manual ops,
//! filtered decks and custom study (ANALYSIS §4–§10, §18).
//!
//! Owner: scheduler (everything except `queue/`, which queues-search owns). Contract: master.

pub mod answering;
pub mod custom;
pub mod filtered;
pub mod fsrs;
pub mod fuzz;
pub mod load_balancer;
pub mod manual;
pub mod preview;
pub mod queue;
pub mod states;
pub mod timing;
