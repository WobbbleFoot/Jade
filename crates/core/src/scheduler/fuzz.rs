//! Deterministic interval fuzz (ANALYSIS §7 RULE, ADR-0005).
//!
//! Owner: scheduler (P03.04). Contract: master.
//!
//! Port of Anki's `scheduler/states/fuzz.rs` plus the seed/factor helpers from
//! `scheduler/answering/mod.rs` and the learning-step fuzz from
//! `scheduler/answering/learning.rs`. The fuzz factor is derived from a seeded
//! `StdRng` (rand `=0.9.4`, ADR-0011), so previews, the final answer and
//! undo/redo all agree.

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use crate::ids::CardId;

/// Whether review/learning fuzz is applied. `Off` in tests and the parity harness.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum FuzzMode {
    #[default]
    On,
    Off,
}

/// A range of days for which a certain amount of fuzz is added to the delta.
struct FuzzRange {
    start: f32,
    end: f32,
    factor: f32,
}

static FUZZ_RANGES: [FuzzRange; 3] = [
    FuzzRange {
        start: 2.5,
        end: 7.0,
        factor: 0.15,
    },
    FuzzRange {
        start: 7.0,
        end: 20.0,
        factor: 0.1,
    },
    FuzzRange {
        start: 20.0,
        end: f32::MAX,
        factor: 0.05,
    },
];

/// Seed for a card at a given number of reps: `card_id + reps` (wrapping), or
/// `None` when fuzz is off. Callers rescheduling an already-answered card pass
/// `reps - 1` (saturating) to match the previous review, as Anki does.
#[allow(dead_code)] // Consumed by P03.07 (answering) / P04.04 (rescheduling).
pub(crate) fn fuzz_seed(card_id: CardId, reps: u32, mode: FuzzMode) -> Option<u64> {
    match mode {
        FuzzMode::On => Some((card_id.0 as u64).wrapping_add(u64::from(reps))),
        FuzzMode::Off => None,
    }
}

/// Fuzz factor in `[0, 1)` from the seed; `None` (no fuzz) if the seed is `None`.
#[allow(dead_code)] // Consumed by P03.05/P03.07 via StateContext.
pub(crate) fn fuzz_factor(seed: Option<u64>) -> Option<f32> {
    seed.map(|s| StdRng::seed_from_u64(s).random_range(0.0f32..1.0))
}

/// Apply review fuzz within `[minimum, maximum]`. `None` = fuzz off: the
/// interval is rounded and clamped.
pub(crate) fn with_review_fuzz(
    fuzz_factor: Option<f32>,
    interval: f32,
    minimum: u32,
    maximum: u32,
) -> u32 {
    if let Some(fuzz_factor) = fuzz_factor {
        let (lower, upper) = constrained_fuzz_bounds(interval, minimum, maximum);
        // Anki's exact f32 arithmetic (ANALYSIS §7, RULE). With a factor close to 1 the f32
        // sum can round up to `upper + 1` (36 500 + 0.999 → 36 501.0); Anki keeps that
        // overshoot, so we do too for parity (see `fuzz_can_exceed_max_like_anki`).
        (lower as f32 + fuzz_factor * ((1 + upper - lower) as f32)).floor() as u32
    } else {
        // `minimum.min(maximum)` keeps `clamp` from panicking on min > max (Anki's would).
        (interval.round() as u32).clamp(minimum.min(maximum), maximum)
    }
}

/// Test oracle for Anki's f32 rounding overshoot (ANALYSIS §7): `true` if `exact`, the
/// real-valued fuzz sum, lies within one f32 ulp below `next`, so that the f32 sum in
/// [`with_review_fuzz`] may round up to `next` (= upper + 1).
#[cfg(test)]
pub(crate) fn within_f32_rounding_of(next: u32, exact: f64) -> bool {
    let next_f = next as f32;
    let ulp = f32::from_bits(next_f.to_bits() + 1) - next_f;
    exact < f64::from(next) && f64::from(next) - exact <= f64::from(ulp)
}

/// Test oracle: `true` if a fuzz `factor` is close enough to 1 that the result for an
/// interval at the maximum `max` can overshoot to `max + 1` through f32 rounding (the
/// necessary condition `1 - factor ≤ ulp(max + 1)`, ANALYSIS §7).
#[cfg(test)]
pub(crate) fn anki_overshoot_possible(factor: Option<f32>, max: u32) -> bool {
    factor.is_some_and(|f| within_f32_rounding_of(max + 1, f64::from(max) + f64::from(f)))
}

/// Minimum interval to use when fuzzing a review/reschedule interval, based on
/// the previously scheduled interval.
#[allow(dead_code)] // Consumed by P04.01/P04.04 (FSRS next states, rescheduling).
pub(crate) fn minimum_review_fuzz_interval(
    interval: f32,
    previous_interval: u32,
    maximum_interval: u32,
) -> u32 {
    let rounded = interval.round() as u32;
    let (_, upper) = constrained_fuzz_bounds(interval, 1, maximum_interval);

    if rounded > previous_interval {
        previous_interval.saturating_add(1)
    } else if previous_interval <= upper {
        // interval may not have grown much, but don't let fuzz reduce it
        previous_interval
    } else {
        // interval shrunk, possibly due to changed FSRS params or DR
        0
    }
}

/// Bounds of the fuzz range, respecting `minimum` and `maximum`. The upper
/// bound is made larger than the lower one if `maximum` allows it and it is > 2.
pub(crate) fn constrained_fuzz_bounds(interval: f32, minimum: u32, maximum: u32) -> (u32, u32) {
    let minimum = minimum.min(maximum);
    let interval = interval.clamp(minimum as f32, maximum as f32);
    let (mut lower, mut upper) = fuzz_bounds(interval);

    // minimum <= maximum and lower <= upper are assumed
    // now ensure minimum <= lower <= upper <= maximum
    lower = lower.clamp(minimum, maximum);
    upper = upper.clamp(minimum, maximum);

    if upper == lower && upper > 2 && upper < maximum {
        upper = lower + 1;
    }

    (lower, upper)
}

/// Unconstrained fuzz bounds: `(round(ivl - delta), round(ivl + delta))`.
pub(crate) fn fuzz_bounds(interval: f32) -> (u32, u32) {
    let delta = fuzz_delta(interval);
    (
        (interval - delta).round() as u32,
        (interval + delta).round() as u32,
    )
}

/// Fuzz applied in both directions: 0 below 2.5 days, otherwise 1 day plus the
/// days in each [`FUZZ_RANGES`] entry times its factor.
pub(crate) fn fuzz_delta(interval: f32) -> f32 {
    if interval < 2.5 {
        0.0
    } else {
        FUZZ_RANGES.iter().fold(1.0, |delta, range| {
            delta + range.factor * (interval.min(range.end) - range.start).max(0.0)
        })
    }
}

/// Learning-step fuzz: `secs` plus a seeded random amount in
/// `[0, min(25 % of secs, 300 s))`. `None` seed = fuzz off → `secs`.
#[allow(dead_code)] // Consumed by P03.07 (intraday learning due).
pub(crate) fn learning_ivl_with_fuzz(seed: Option<u64>, secs: u32) -> u32 {
    if let Some(seed) = seed {
        let mut rng = StdRng::seed_from_u64(seed);
        let upper_exclusive = secs.saturating_add(((secs as f32) * 0.25).min(300.0).floor() as u32);
        if secs >= upper_exclusive {
            secs
        } else {
            rng.random_range(secs..upper_exclusive)
        }
    } else {
        secs
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// ANALYSIS §7 — port of Anki's `states/fuzz.rs::with_review_fuzz` test.
    #[test]
    fn with_review_fuzz_matches_anki() {
        // no fuzz (FuzzMode::Off → factor None): rounded and clamped
        assert_eq!(with_review_fuzz(None, 1.5, 1, 100), 2);
        assert_eq!(with_review_fuzz(None, 0.1, 1, 100), 1);
        assert_eq!(with_review_fuzz(None, 101.0, 1, 100), 100);

        #[track_caller]
        fn lmu(interval: f32, min: u32, max: u32, lower: u32, middle: u32, upper: u32) {
            assert_eq!(
                with_review_fuzz(Some(0.0), interval, min, max),
                lower,
                "lower {interval}"
            );
            assert_eq!(
                with_review_fuzz(Some(0.5), interval, min, max),
                middle,
                "mid {interval}"
            );
            assert_eq!(
                with_review_fuzz(Some(0.99), interval, min, max),
                upper,
                "upper {interval}"
            );
        }

        // no fuzzing for an interval of 1-2.49
        lmu(1.0, 1, 1000, 1, 1, 1);
        lmu(2.49, 1, 1000, 2, 2, 2);
        // 1 day for intervals >= 2.5
        lmu(2.5, 1, 1000, 2, 3, 4);
        // ... plus 0.15 for every day in the range 2.5-7
        lmu(7.0, 1, 1000, 5, 7, 9);
        // ... plus 0.1 for every day in the range 7-20
        lmu(17.0, 1, 1000, 14, 17, 20);
        // ... plus 0.05 for every day above 20
        lmu(37.0, 1, 1000, 33, 37, 41);

        // ensure fuzz range of at least 2, if allowed
        lmu(2.0, 2, 1000, 2, 2, 2);
        lmu(2.0, 3, 1000, 3, 4, 4);
        lmu(2.0, 3, 3, 3, 3, 3);

        // fuzz range transitions
        lmu(6.9, 3, 1000, 5, 7, 9);
        lmu(7.0, 3, 1000, 5, 7, 9);
        lmu(7.1, 3, 1000, 5, 7, 9);
        lmu(19.9, 3, 1000, 17, 20, 23);
        lmu(20.0, 3, 1000, 17, 20, 23);
        lmu(20.1, 3, 1000, 17, 20, 23);

        // respect limits and preserve uniform distribution of valid intervals
        lmu(100.0, 101, 1000, 101, 105, 108);
        lmu(100.0, 1, 99, 92, 96, 99);
        lmu(100.0, 97, 103, 97, 100, 103);
    }

    /// ANALYSIS §7 — Anki's `invalid_values_will_not_panic`, extended to the
    /// fuzz-off path and to extreme inputs.
    #[test]
    fn invalid_values_will_not_panic() {
        constrained_fuzz_bounds(1.0, 3, 2);
        assert_eq!(with_review_fuzz(None, 1.0, 3, 2), 2);
        assert_eq!(with_review_fuzz(Some(0.5), 1.0, 3, 2), 2);
        let huge = with_review_fuzz(Some(0.99), f32::MAX, 1, 36500);
        assert!((34_000..=36_500).contains(&huge), "{huge}");
        assert_eq!(with_review_fuzz(Some(0.0), -5.0, 1, 36500), 1);
        assert_eq!(with_review_fuzz(Some(0.0), f32::NAN, 1, 36500), 1);
        minimum_review_fuzz_interval(10.0, u32::MAX, 36500);
        assert_eq!(learning_ivl_with_fuzz(Some(1), u32::MAX), u32::MAX);
    }

    /// ANALYSIS §7 — Anki's `minimum_review_fuzz_interval_preserves_previous_only_within_range`.
    #[test]
    fn minimum_review_fuzz_interval_preserves_previous_only_within_range() {
        assert_eq!(minimum_review_fuzz_interval(2.726_948_3, 4, 36500), 4);
        assert_eq!(minimum_review_fuzz_interval(2.726_948_3, 5, 36500), 0);
        assert_eq!(minimum_review_fuzz_interval(4.591_988, 4, 36500), 5);
    }

    /// ANALYSIS §7 — the delta formula and the worked check ranges.
    #[test]
    fn fuzz_delta_and_bounds() {
        assert_eq!(fuzz_delta(2.49), 0.0);
        assert_eq!(fuzz_delta(2.5), 1.0);
        assert!((fuzz_delta(7.0) - 1.675).abs() < 1e-5);
        assert!((fuzz_delta(20.0) - 2.975).abs() < 1e-5);
        assert!((fuzz_delta(100.0) - 6.975).abs() < 1e-4);
        assert_eq!(fuzz_bounds(2.5), (2, 4));
        assert_eq!(fuzz_bounds(7.0), (5, 9));
        assert_eq!(fuzz_bounds(17.0), (14, 20));
        assert_eq!(fuzz_bounds(2.0), (2, 2));
    }

    /// ANALYSIS §7 — every fuzzed interval stays in [min, max] and within the bounds.
    #[test]
    fn max_and_min_respected_across_grid() {
        for max in [1u32, 2, 3, 5, 10, 50, 36500] {
            for min in [1u32, 2, 3, 7] {
                for i in 0..400 {
                    let ivl = i as f32 * 0.37;
                    for factor in [0.0f32, 0.25, 0.5, 0.75, 0.999_999] {
                        let out = with_review_fuzz(Some(factor), ivl, min, max);
                        let (lo, hi) = constrained_fuzz_bounds(ivl, min, max);
                        // Anki's +1 f32 rounding overshoot is allowed only at the maximum
                        // and only when the exact sum is within one ulp of `max + 1`.
                        let exact = f64::from(lo) + f64::from(factor) * f64::from(1 + hi - lo);
                        let overshoot =
                            hi == max && out == max + 1 && within_f32_rounding_of(max + 1, exact);
                        assert!(
                            out >= lo && (out <= hi || overshoot),
                            "{ivl} {min} {max} {factor}: {out}"
                        );
                        assert!(out >= min.min(max) && (out <= max || overshoot));
                    }
                }
            }
        }
    }

    /// ADR-0005 — seed = card_id + reps (wrapping); Off → no seed → no fuzz.
    #[test]
    fn seed_is_card_id_plus_reps() {
        assert_eq!(
            fuzz_seed(CardId(1_700_000_000_000), 5, FuzzMode::On),
            Some(1_700_000_000_005)
        );
        assert_eq!(fuzz_seed(CardId(-1), 1, FuzzMode::On), Some(0));
        assert_eq!(fuzz_seed(CardId(1_700_000_000_000), 5, FuzzMode::Off), None);
        assert_eq!(fuzz_factor(None), None);
        assert_eq!(learning_ivl_with_fuzz(None, 600), 600);
    }

    /// ADR-0005 — same seed → same factor and same fuzzed results.
    #[test]
    fn same_seed_same_result() {
        for seed in [0u64, 1, 42, 1_700_000_000_005, u64::MAX] {
            let a = fuzz_factor(Some(seed));
            let b = fuzz_factor(Some(seed));
            assert_eq!(a, b);
            let f = a.unwrap_or(0.0);
            assert!((0.0..1.0).contains(&f));
            assert_eq!(
                with_review_fuzz(a, 37.0, 1, 36500),
                with_review_fuzz(b, 37.0, 1, 36500)
            );
            assert_eq!(
                learning_ivl_with_fuzz(Some(seed), 600),
                learning_ivl_with_fuzz(Some(seed), 600)
            );
        }
    }

    /// ADR-0005 / ADR-0011 — golden factors pin the rand 0.9.4 StdRng (ChaCha12)
    /// stream. See the P03.04 report for how the values were derived.
    #[test]
    fn golden_fuzz_factors() {
        // (seed, factor bit pattern, factor, learning fuzz of a 600 s step)
        let golden: [(u64, u32, f32, u32); 5] = [
            (0, 1_062_022_254, 0.801_459_2, 720),
            (1, 1_062_416_408, 0.824_952_6, 723),
            (42, 1_040_751_760, 0.133_409_74, 620),
            (1_700_000_000_005, 1_058_674_070, 0.601_891_9, 690),
            (u64::MAX, 1_043_920_248, 0.180_623_89, 627),
        ];
        for (seed, bits, factor, learn) in golden {
            let got = fuzz_factor(Some(seed));
            assert_eq!(got.map(f32::to_bits), Some(bits), "seed {seed}");
            assert_eq!(got, Some(factor), "seed {seed}");
            assert_eq!(
                learning_ivl_with_fuzz(Some(seed), 600),
                learn,
                "seed {seed}"
            );
        }
        // card 1_700_000_000_000 at 5 reps → seed …005 → factor 0.6019 → ivl 37 in 33..=41 → 38
        let f = fuzz_factor(fuzz_seed(CardId(1_700_000_000_000), 5, FuzzMode::On));
        assert_eq!(with_review_fuzz(f, 37.0, 1, 36500), 38);
    }

    /// ANALYSIS §7 — learning-step fuzz is in [secs, secs + min(25 %, 300 s)).
    #[test]
    fn learning_step_fuzz_range() {
        for seed in 0u64..200 {
            for secs in [0u32, 1, 3, 4, 60, 600, 1199, 1200, 1201, 3600, 86_400] {
                let out = learning_ivl_with_fuzz(Some(seed), secs);
                let extra = ((secs as f32) * 0.25).min(300.0).floor() as u32;
                assert!(out >= secs, "{seed} {secs}: {out}");
                if extra == 0 {
                    assert_eq!(out, secs);
                } else {
                    assert!(out < secs + extra, "{seed} {secs}: {out}");
                }
            }
        }
        // capped at 5 minutes: a 1-day step is fuzzed by < 300 s
        let spread: Vec<u32> = (0u64..500)
            .map(|s| learning_ivl_with_fuzz(Some(s), 86_400) - 86_400)
            .collect();
        assert!(spread.iter().all(|&d| d < 300));
        assert!(spread.iter().any(|&d| d > 250), "range should be used");
    }

    /// ANALYSIS §7 (RULE): Anki computes `floor(lower + factor · (1 + upper − lower))` in
    /// f32, so at the maximum interval a factor near 1 rounds 36 500.999 up to 36 501.0 and
    /// the card gets 36 501 days. We reproduce that overshoot exactly for parity.
    #[test]
    fn fuzz_can_exceed_max_like_anki() {
        assert_eq!(
            with_review_fuzz(Some(0.999), 36_500.0, 36_500, 36_500),
            36_501
        );
        assert_eq!(
            with_review_fuzz(Some(0.999_999_9), 36_500.0, 1, 36_500),
            36_501
        );
        // A factor further from 1 stays in range: no overshoot.
        assert_eq!(
            with_review_fuzz(Some(0.99), 36_500.0, 36_500, 36_500),
            36_500
        );
        // Fuzz off never overshoots.
        assert_eq!(with_review_fuzz(None, 36_500.0, 1, 36_500), 36_500);
        assert!(anki_overshoot_possible(Some(0.999), 36_500));
        assert!(!anki_overshoot_possible(Some(0.999), 30));
        assert!(!anki_overshoot_possible(None, 36_500));
    }
}
