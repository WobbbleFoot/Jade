//! SM-2 review arithmetic (ANALYSIS §6.1, §6.3–§6.5). Ports of Anki's `states/review.rs`
//! tests plus worked examples; fuzz is off (`None`) or pinned to a factor.

use super::*;
use crate::cards::Card;
use crate::deckconfig::DeckConfigInner;
use crate::decks::{DeckKind, NormalDeck};
use crate::ids::DeckConfigId;
use crate::scheduler::fuzz::FuzzMode;
use crate::scheduler::states::NormalState;

fn normal_deck() -> DeckKind {
    DeckKind::Normal(NormalDeck {
        config_id: DeckConfigId::DEFAULT,
        ..Default::default()
    })
}

/// Context with fuzz off (`FuzzMode::Off` → `fuzz_factor == None`).
fn ctx(config: &DeckConfigInner) -> StateContext<'_> {
    StateContext::new(config, &normal_deck(), &Card::default(), FuzzMode::Off)
}

fn review(scheduled_days: u32, elapsed_days: u32, ease_factor: f32) -> ReviewState {
    ReviewState {
        scheduled_days,
        elapsed_days,
        ease_factor,
        lapses: 0,
        leeched: false,
        memory_state: None,
    }
}

fn as_review(state: CardState) -> ReviewState {
    match state {
        CardState::Normal(NormalState::Review(r)) => r,
        other => panic!("expected review, got {other:?}"),
    }
}

fn as_relearn(state: CardState) -> RelearnState {
    match state {
        CardState::Normal(NormalState::Relearning(r)) => r,
        other => panic!("expected relearning, got {other:?}"),
    }
}

/// ANALYSIS §6.3 (Anki `extreme_multiplier_fuzz`): low ease and silly multipliers keep
/// hard < good < easy; the maximum interval always wins.
#[test]
fn extreme_multiplier_fuzz() {
    let config = DeckConfigInner::default();
    let mut ctx = ctx(&config);
    let state = review(1, 1, 1.3);
    ctx.fuzz_factor = Some(0.0);
    assert_eq!(state.passing_review_intervals(&ctx), (2, 3, 4));

    ctx.interval_multiplier = 0.1;
    assert_eq!(state.passing_review_intervals(&ctx), (2, 3, 4));
    ctx.fuzz_factor = Some(0.99);
    assert_eq!(state.passing_review_intervals(&ctx), (2, 4, 6));

    ctx.interval_multiplier = 10.0;
    ctx.maximum_review_interval = 5;
    assert_eq!(state.passing_review_intervals(&ctx), (5, 5, 5));
    // Fuzz off: 12/16/21 all clamp to the maximum.
    ctx.fuzz_factor = None;
    assert_eq!(state.passing_review_intervals(&ctx), (5, 5, 5));
    // Factor 0: Hard (12, clamped to 5) fuzzes within [4, 5] → 4, as in Anki.
    ctx.fuzz_factor = Some(0.0);
    assert_eq!(state.passing_review_intervals(&ctx), (4, 5, 5));
}

/// ANALYSIS §6.3 (Anki `low_hard_multiplier_does_not_pull_good_down`).
#[test]
fn low_hard_multiplier_does_not_pull_good_down() {
    let config = DeckConfigInner::default();
    let mut ctx = ctx(&config);
    ctx.hard_multiplier = 0.1;
    ctx.fuzz_factor = Some(0.0);
    assert_eq!(review(2, 2, 1.3).passing_review_intervals(&ctx), (1, 3, 4));
}

/// ANALYSIS §6.3: worked example, defaults, fuzz off. ivl 10, 4 days late, ease 2.0:
/// hard 10×1.2 = 12, good (10+2)×2 = 24, easy 14×2×1.3 = 36.4 → 36; ease −0.15/0/+0.15.
#[test]
fn late_review_next_states() {
    let config = DeckConfigInner::default();
    let ctx = ctx(&config);
    let state = ReviewState {
        lapses: 2,
        ..review(10, 14, 2.0)
    };
    let s = state.next_states(&ctx);
    assert_eq!(as_review(s.current), state);
    let hard = as_review(s.hard);
    let good = as_review(s.good);
    let easy = as_review(s.easy);
    assert_eq!(
        (
            hard.scheduled_days,
            good.scheduled_days,
            easy.scheduled_days
        ),
        (12, 24, 36)
    );
    assert_eq!(hard.ease_factor, 2.0 + EASE_FACTOR_HARD_DELTA);
    assert_eq!(good.ease_factor, 2.0);
    assert_eq!(easy.ease_factor, 2.0 + EASE_FACTOR_EASY_DELTA);
    for r in [hard, good, easy] {
        assert_eq!((r.elapsed_days, r.lapses, r.leeched), (0, 2, false));
    }
    assert_eq!(state.revlog_kind(), RevlogReviewKind::Review);
    assert_eq!(state.interval_kind(), IntervalKind::InDays(10));
}

/// ANALYSIS §6.3: Hard's ease is floored at 1.3.
#[test]
fn hard_ease_floor() {
    let config = DeckConfigInner::default();
    let s = review(10, 10, 1.4).next_states(&ctx(&config));
    assert_eq!(as_review(s.hard).ease_factor, MINIMUM_EASE_FACTOR);
}

/// ANALYSIS §6.3: the interval multiplier scales every passing interval; the maximum clamps.
#[test]
fn interval_multiplier_and_maximum() {
    let config = DeckConfigInner::default();
    let mut ctx = ctx(&config);
    ctx.interval_multiplier = 2.0;
    // hard 12×2, good 25×2, easy 32.5×2 = 65.
    assert_eq!(
        review(10, 10, 2.5).passing_review_intervals(&ctx),
        (24, 50, 65)
    );
    ctx.maximum_review_interval = 30;
    assert_eq!(
        review(10, 10, 2.5).passing_review_intervals(&ctx),
        (24, 30, 30)
    );
}

/// ANALYSIS §6.5: early review. scheduled 10, elapsed 6, ease 2.5, defaults:
/// hard max(7.2, 6) → 7; good max(15, 10) = 15; easy 15 × (1.3 − 0.15) = 17.25 → 17.
#[test]
fn early_review_intervals() {
    let config = DeckConfigInner::default();
    let mut ctx = ctx(&config);
    let state = review(10, 6, 2.5);
    assert_eq!(state.days_late(), -4);
    assert_eq!(state.revlog_kind(), RevlogReviewKind::Filtered);
    assert_eq!(state.passing_review_intervals(&ctx), (7, 15, 17));
    // Early reviews are never fuzzed.
    ctx.fuzz_factor = Some(0.99);
    assert_eq!(state.passing_review_intervals(&ctx), (7, 15, 17));
    // Barely studied: hard = scheduled × hard/2 = 6, good = scheduled = 10.
    let (hard, good, _) = review(10, 0, 2.5).passing_review_intervals(&ctx);
    assert_eq!((hard, good), (6, 10));
}

/// ANALYSIS §6.4: Again with relearning steps → Relearning at the first step; the review
/// part keeps the lapse interval; lapses +1; ease −0.20.
#[test]
fn again_enters_relearning() {
    let config = DeckConfigInner {
        relearn_steps: vec![10.0, 60.0],
        lapse_multiplier: 0.5,
        ..Default::default()
    };
    let state = ReviewState {
        lapses: 1,
        ..review(10, 10, 2.5)
    };
    let relearn = as_relearn(state.answer_again(&ctx(&config)));
    assert_eq!(relearn.learning.remaining_steps, 2);
    assert_eq!(relearn.learning.scheduled_secs, 600);
    assert_eq!(relearn.learning.elapsed_secs, 0);
    assert_eq!(relearn.review.scheduled_days, 5);
    assert_eq!(relearn.review.elapsed_days, 0);
    assert_eq!(relearn.review.lapses, 2);
    assert_eq!(relearn.review.ease_factor, 2.5 + EASE_FACTOR_AGAIN_DELTA);
    assert!(!relearn.review.leeched);
    // `next_states` exposes the same outcome as Again.
    let s = state.next_states(&ctx(&config));
    assert_eq!(as_relearn(s.again), relearn);
}

/// ANALYSIS §6.4: no relearning steps → stays Review with the lapse interval.
#[test]
fn again_without_relearn_steps_stays_review() {
    let config = DeckConfigInner {
        relearn_steps: vec![],
        lapse_multiplier: 0.5,
        ..Default::default()
    };
    let again = as_review(review(10, 10, 2.5).answer_again(&ctx(&config)));
    assert_eq!(
        (again.scheduled_days, again.elapsed_days, again.lapses),
        (5, 0, 1)
    );
}

/// ANALYSIS §6.4: lapse interval floor (`minimum_lapse_interval`, at least 1), maximum
/// clamp, and the 1.3 ease floor. Defaults: lapse multiplier 0 → 1 day.
#[test]
fn lapse_interval_bounds_and_ease_floor() {
    let mut config = DeckConfigInner {
        relearn_steps: vec![],
        ..Default::default()
    };
    let again = as_review(review(100, 100, 1.4).answer_again(&ctx(&config)));
    assert_eq!(again.scheduled_days, 1);
    assert_eq!(again.ease_factor, MINIMUM_EASE_FACTOR);

    config.minimum_lapse_interval = 7;
    let again = as_review(review(100, 100, 2.5).answer_again(&ctx(&config)));
    assert_eq!(again.scheduled_days, 7);

    config.lapse_multiplier = 1.0;
    config.maximum_review_interval = 30;
    let again = as_review(review(100, 100, 2.5).answer_again(&ctx(&config)));
    assert_eq!(again.scheduled_days, 30);

    // A zero interval still counts as one day.
    config.minimum_lapse_interval = 0;
    let again = as_review(review(0, 0, 2.5).answer_again(&ctx(&config)));
    assert_eq!(again.scheduled_days, 1);
}

/// ANALYSIS §6.4: Again flags the leech when the new lapse count meets the threshold.
#[test]
fn again_flags_leeches() {
    let config = DeckConfigInner::default(); // threshold 8
    let ctx = ctx(&config);
    let after = |lapses| {
        let state = ReviewState {
            lapses,
            ..review(10, 10, 2.5)
        };
        as_relearn(state.answer_again(&ctx)).review
    };
    assert!(!after(6).leeched);
    let leech = after(7);
    assert_eq!(leech.lapses, 8);
    assert!(leech.leeched);
    assert!(!after(8).leeched);
    assert!(after(11).leeched);
}

/// ANALYSIS §6.4 leech table (Anki `leech_threshold`).
#[test]
fn leech_threshold() {
    let met = |threshold: u32| -> Vec<u32> {
        (0..=20)
            .filter(|&l| leech_threshold_met(l, threshold))
            .collect()
    };
    assert_eq!(met(8), vec![8, 12, 16, 20]);
    assert_eq!(met(3), vec![3, 5, 7, 9, 11, 13, 15, 17, 19]);
    assert_eq!(met(0), Vec::<u32>::new());
    // Half of 1 rounds up to 1: every lapse from the first.
    assert_eq!(met(1), (1..=20).collect::<Vec<_>>());
    assert!(!leech_threshold_met(u32::MAX, 0));
    assert!(leech_threshold_met(u32::MAX, u32::MAX));
}

fn check_passing(ctx: &StateContext<'_>, state: ReviewState, case: &str) {
    let max = ctx.maximum_review_interval;
    let (h, g, e) = state.passing_review_intervals(ctx);
    // ANALYSIS §7: Anki's f32 fuzz can overshoot the maximum by exactly 1 when the interval
    // is at the maximum and the factor is within an f32 ulp of 1; strict everywhere else.
    let cap = if crate::scheduler::fuzz::anki_overshoot_possible(ctx.fuzz_factor, max) {
        max + 1
    } else {
        max
    };
    assert!(
        1 <= h && h <= g && g <= e && e <= cap,
        "{case}: {h} {g} {e}"
    );
    if g < max {
        assert!(e > g, "{case}: {h} {g} {e}");
    }
    if ctx.hard_multiplier > 1.0 && h < max {
        assert!(g > h, "{case}: {h} {g} {e}");
    }
}

/// ANALYSIS §6.3 property, exhaustive grid in place of proptest: on-time/late reviews give
/// `1 ≤ hard ≤ good ≤ easy ≤ max`, strictly increasing when the maximum leaves room
/// (hard < good is only guaranteed by a minimum when the hard multiplier is above 1).
#[test]
fn passing_intervals_are_ordered_and_bounded() {
    let config = DeckConfigInner::default();
    let mut ctx = ctx(&config);
    let mut checked = 0u32;
    for fuzz in [None, Some(0.0), Some(0.5), Some(0.999)] {
        for hard_mult in [0.1, 0.5, 1.0, 1.2, 1.5, 3.0] {
            for easy_mult in [1.0, 1.3, 2.0] {
                for ivl_mult in [0.1, 0.5, 1.0, 1.7, 10.0] {
                    for max in [1, 2, 3, 5, 30, 36_500] {
                        ctx.fuzz_factor = fuzz;
                        ctx.hard_multiplier = hard_mult;
                        ctx.easy_multiplier = easy_mult;
                        ctx.interval_multiplier = ivl_mult;
                        ctx.maximum_review_interval = max;
                        for scheduled in [0, 1, 2, 3, 7, 20, 100, 3_000] {
                            for late in [0, 1, 5, 40] {
                                for ease in [1.3, 1.31, 2.5, 4.0] {
                                    let case = format!(
                                        "{fuzz:?} hm={hard_mult} em={easy_mult} \
                                         im={ivl_mult} max={max} ivl={scheduled} \
                                         late={late} ease={ease}"
                                    );
                                    let state = review(scheduled, scheduled + late, ease);
                                    check_passing(&ctx, state, &case);
                                    checked += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    assert_eq!(checked, 4 * 6 * 3 * 5 * 6 * 8 * 4 * 4);
}

/// ANALYSIS §6.5 property: early reviews stay in `1..=max` and ordered when the hard
/// multiplier does not exceed the ease and the easy multiplier is at least 1.
#[test]
fn early_intervals_are_ordered_and_bounded() {
    let config = DeckConfigInner::default();
    let mut ctx = ctx(&config);
    for hard_mult in [0.1, 0.5, 1.0, 1.2] {
        for easy_mult in [1.0, 1.3, 2.0] {
            for max in [1, 3, 30, 36_500] {
                ctx.hard_multiplier = hard_mult;
                ctx.easy_multiplier = easy_mult;
                ctx.maximum_review_interval = max;
                for scheduled in [1u32, 2, 10, 400] {
                    for elapsed in 0..scheduled.min(50) {
                        for ease in [1.3, 2.5] {
                            let (h, g, e) =
                                review(scheduled, elapsed, ease).passing_review_intervals(&ctx);
                            assert!(
                                1 <= h && h <= g && g <= e && e <= max,
                                "hm={hard_mult} em={easy_mult} max={max} ivl={scheduled} \
                                 el={elapsed} ease={ease}: {h} {g} {e}"
                            );
                        }
                    }
                }
            }
        }
    }
}

/// An FSRS context whose next states have the given Hard/Good/Easy intervals (memory states are
/// irrelevant to the interval arithmetic).
fn fsrs_ctx(config: &DeckConfigInner, hard: f32, good: f32, easy: f32) -> StateContext<'_> {
    use crate::cards::FsrsMemoryState;
    use crate::scheduler::fsrs::model::{FsrsItemState, FsrsNextStates};
    let item = |interval| FsrsItemState {
        memory: FsrsMemoryState {
            stability: interval,
            difficulty: 5.0,
        },
        interval,
    };
    let mut ctx = ctx(config);
    ctx.fsrs_next_states = Some(FsrsNextStates {
        again: item(1.0),
        hard: item(hard),
        good: item(good),
        easy: item(easy),
    });
    ctx
}

/// ANALYSIS §8.3, §7 (Anki `passing_fsrs_review_intervals`, states/review.rs:179-218): each
/// button's minimum is `minimum_review_fuzz_interval(fsrs_ivl, scheduled_days, max)`, so fuzz
/// never takes a review below the previous interval while FSRS's interval is within fuzz range.
/// Previous interval 10, factor 0, FSRS hard 9.0 / good 9.6 / easy 15.0:
/// - hard: round(9.0)=9 ≤ 10, 10 ≤ upper(9.0)=11 → min 10; bounds of 10 clamped → (10, 12) → 10.
/// - good: round(9.6)=10 ≤ 10, 10 ≤ upper(9.6)=12 → 10, raised to hard+1 = 11; bounds of 11 →
///   (11, 13) → 11.
/// - easy: round(15)=15 > 10 → 11, raised to good+1 = 12; bounds of 15 → (13, 17) → 13.
///
/// Before the fix (fixed minimums 1 / hard+1 / good+1) this gave (7, 8, 13).
#[test]
fn fsrs_minimum_keeps_previous_interval() {
    let config = DeckConfigInner::default();
    let mut ctx = fsrs_ctx(&config, 9.0, 9.6, 15.0);
    ctx.fuzz_factor = Some(0.0);
    assert_eq!(
        review(10, 10, 2.5).passing_review_intervals(&ctx),
        (10, 11, 13)
    );
}

/// ANALYSIS §8.3, §7: the same case with the real seeded factor of card 1_700_000_000_000 at
/// 8 reps (seed card id + reps, ADR-0005). The factor is pinned first so the seed cannot drift.
/// f = 0.1736: hard ⌊10 + 3f⌋ = 10, good ⌊11 + 3f⌋ = 11, easy ⌊13 + 5f⌋ = 13.
/// Before the fix: hard ⌊7 + 5f⌋ = 7, good ⌊8 + 5f⌋ = 8, easy 13.
#[test]
fn fsrs_minimum_with_seeded_fuzz() {
    use crate::ids::CardId;
    use crate::scheduler::fuzz::{fuzz_factor, fuzz_seed};
    let config = DeckConfigInner::default();
    let mut ctx = fsrs_ctx(&config, 9.0, 9.6, 15.0);
    ctx.fuzz_factor = fuzz_factor(fuzz_seed(CardId(1_700_000_000_000), 8, FuzzMode::On));
    assert_eq!(ctx.fuzz_factor, Some(0.173_563_24));
    assert_eq!(
        review(10, 10, 2.5).passing_review_intervals(&ctx),
        (10, 11, 13)
    );
}

/// ANALYSIS §8.3: the minimum binds with fuzz off too. Previous interval 11, FSRS hard 8.0 /
/// good 9.6 / easy 15.0, no fuzz:
/// - hard: 8 ≤ 11 and 11 > upper(8.0)=10 → 0 (shrunk), raised to 1 → round(8.0) = 8.
/// - good: 10 ≤ 11 ≤ upper(9.6)=12 → 11, raised to hard+1 = 9 → 11; round(9.6)=10 → 11.
/// - easy: 15 > 11 → 12, raised to good+1 = 12 → 15.
///
/// Before the fix this gave (8, 10, 15).
#[test]
fn fuzz_off_minimum_binds() {
    let config = DeckConfigInner::default();
    let ctx = fsrs_ctx(&config, 8.0, 9.6, 15.0);
    assert_eq!(ctx.fuzz_factor, None);
    assert_eq!(
        review(11, 11, 2.5).passing_review_intervals(&ctx),
        (8, 11, 15)
    );
}

/// ANALYSIS §8.3 non-regression, "interval shrank" branch: previous interval 30 is above every
/// upper fuzz bound (11, 12, 17), so each minimum is 0 and only the chain 1 / hard+1 / good+1
/// applies: factor 0 gives (7, 8, 13) both before and after the fix.
#[test]
fn fsrs_minimum_zero_when_interval_shrank() {
    let config = DeckConfigInner::default();
    let mut ctx = fsrs_ctx(&config, 9.0, 9.6, 15.0);
    ctx.fuzz_factor = Some(0.0);
    assert_eq!(
        review(30, 30, 2.5).passing_review_intervals(&ctx),
        (7, 8, 13)
    );
}
