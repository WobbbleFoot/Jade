//! `ATHENA_HEAVY_CASES`: how many cases a heavy loop runs. Canonical copy of the helper; the
//! sync crates keep ~12-line copies (docs/orchestration/plans/HEAVY-CASES.md).
//!
//! | value | count |
//! |---|---|
//! | unset | `max(full / 10, floor)` |
//! | `full` | `full` |
//! | positive integer N | exactly N |
//! | `0`, empty, anything else | panic (a typo in CI must never silently run the reduced set) |
//!
//! Seeds are `0..count`, so a reduced run is a prefix of the full run. Timing budgets inside a
//! heavy loop run only when `is_full(full)` (no scaling of the budget).
#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

pub const VAR: &str = "ATHENA_HEAVY_CASES";

/// Pure form of [`scale`]; `raw` is the variable's value (`None` = unset).
pub fn scale_from(raw: Option<&str>, full: u64, floor: u64) -> u64 {
    assert!(
        floor <= full,
        "heavy-cases floor {floor} exceeds full {full}"
    );
    match raw {
        None => (full / 10).max(floor),
        Some("full") => full,
        Some(s) => match s.parse::<u64>() {
            Ok(n) if n > 0 => n,
            _ => panic!("{VAR}={s:?} is invalid: unset (reduced), `full`, or a positive integer"),
        },
    }
}

/// Case count for a heavy loop; prints it so the reduction is visible in logs.
pub fn scale(full: u64, floor: u64) -> u64 {
    let raw = match std::env::var(VAR) {
        Ok(v) => Some(v),
        Err(std::env::VarError::NotPresent) => None,
        Err(e) => panic!("{VAR} is not valid unicode: {e}"),
    };
    let n = scale_from(raw.as_deref(), full, floor);
    eprintln!("heavy cases: running {n} of {full} ({VAR})");
    n
}

/// True when the loop runs at its full size (timing budgets apply only then).
pub fn is_full(full: u64) -> bool {
    scale_from(std::env::var(VAR).ok().as_deref(), full, full.min(1)) >= full
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unset_is_a_tenth_with_floor() {
        assert_eq!(scale_from(None, 400, 20), 40);
        assert_eq!(scale_from(None, 400, 100), 100);
        assert_eq!(scale_from(None, 25, 5), 5);
        assert_eq!(scale_from(None, 10, 10), 10);
    }

    #[test]
    fn full_and_numbers() {
        assert_eq!(scale_from(Some("full"), 400, 20), 400);
        assert_eq!(scale_from(Some("7"), 400, 20), 7);
        assert_eq!(scale_from(Some("5000"), 400, 20), 5000);
    }

    #[test]
    #[should_panic(expected = "ATHENA_HEAVY_CASES")]
    fn zero_panics() {
        scale_from(Some("0"), 400, 20);
    }

    #[test]
    #[should_panic(expected = "ATHENA_HEAVY_CASES")]
    fn empty_panics() {
        scale_from(Some(""), 400, 20);
    }

    #[test]
    #[should_panic(expected = "ATHENA_HEAVY_CASES")]
    fn garbage_panics() {
        scale_from(Some("Full"), 400, 20);
    }

    #[test]
    #[should_panic(expected = "ATHENA_HEAVY_CASES")]
    fn negative_panics() {
        scale_from(Some("-3"), 400, 20);
    }

    #[test]
    #[should_panic(expected = "floor")]
    fn floor_above_full_panics() {
        scale_from(None, 10, 20);
    }
}
