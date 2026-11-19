//! Deterministic interval fuzz (ANALYSIS §7 RULE, ADR-0005).
//!
//! Owner: scheduler (P03.04). Contract: master.

/// Whether review/learning fuzz is applied. `Off` in tests and the parity harness.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum FuzzMode {
    #[default]
    On,
    Off,
}
