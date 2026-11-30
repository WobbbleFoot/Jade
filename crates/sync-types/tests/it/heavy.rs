//! `ATHENA_HEAVY_CASES`: how many cases a heavy loop runs. Copy of the canonical
//! `crates/core/tests/it/heavy.rs` (docs/orchestration/plans/HEAVY-CASES.md); keep the
//! semantics identical. Seeds are `0..count`, so a reduced run is a prefix of the full run.

/// Cases to run: unset gives `max(full / 10, floor)`, `full` gives `full`, a positive integer
/// gives exactly that many. Anything else panics, so a CI typo never runs the reduced set.
pub fn scale(full: usize, floor: usize) -> usize {
    let value = std::env::var("ATHENA_HEAVY_CASES").ok();
    let n = scale_from(value.as_deref(), full, floor);
    eprintln!("heavy cases: running {n} of {full} (ATHENA_HEAVY_CASES=full runs them all)");
    n
}

pub fn scale_from(value: Option<&str>, full: usize, floor: usize) -> usize {
    match value {
        None => (full / 10).max(floor).min(full),
        Some("full") => full,
        Some(v) => match v.parse::<usize>() {
            Ok(n) if n > 0 => n,
            _ => panic!(
                "ATHENA_HEAVY_CASES={v:?} is not valid: use `full` or a positive integer, \
                 or leave it unset for the reduced default"
            ),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::scale_from;

    #[test]
    fn unset_is_a_tenth_with_a_floor() {
        assert_eq!(scale_from(None, 3000, 100), 300);
        assert_eq!(scale_from(None, 100, 12), 12);
        assert_eq!(scale_from(None, 25, 5), 5);
    }

    #[test]
    fn floor_never_exceeds_full() {
        assert_eq!(scale_from(None, 10, 10), 10);
        assert!(scale_from(None, 40, 12) <= 40);
        assert!(scale_from(None, 5, 5) <= 5);
    }

    #[test]
    fn full_runs_everything() {
        assert_eq!(scale_from(Some("full"), 3000, 100), 3000);
    }

    #[test]
    fn a_number_is_exact_with_no_clamp() {
        assert_eq!(scale_from(Some("7"), 3000, 100), 7);
        assert_eq!(scale_from(Some("9000"), 3000, 100), 9000);
    }

    #[test]
    #[should_panic(expected = "ATHENA_HEAVY_CASES")]
    fn zero_panics() {
        scale_from(Some("0"), 3000, 100);
    }

    #[test]
    #[should_panic(expected = "ATHENA_HEAVY_CASES")]
    fn empty_panics() {
        scale_from(Some(""), 3000, 100);
    }

    #[test]
    #[should_panic(expected = "ATHENA_HEAVY_CASES")]
    fn garbage_panics() {
        scale_from(Some("Full"), 3000, 100);
    }

    #[test]
    #[should_panic(expected = "ATHENA_HEAVY_CASES")]
    fn negative_panics() {
        scale_from(Some("-3"), 3000, 100);
    }
}
