//! FSRS-6 inference (ANALYSIS §8.2 RULE): memory-state transitions and next intervals.
//!
//! `next_states` delegates to the `fsrs` 6.6.2 crate (the version Anki 26.09.4 pins). The scalar
//! f32 port of the crate's formulas below is compiled only for tests, where it is an oracle
//! compared against the crate; parity fixtures (P05.06a) are the referee.

use crate::cards::FsrsMemoryState;
use crate::deckconfig::DeckConfigInner;
use crate::error::{AppError, Result};

use super::DEFAULT_PARAMS;

/// Stability bounds in days (ANALYSIS §8.2 "Clamps").
#[cfg(test)]
pub(crate) const S_MIN: f32 = 0.001;
#[cfg(test)]
pub(crate) const S_MAX: f32 = 36_500.0;
/// FSRS-4.5/5 decay, used when older 17/19-parameter sets are upgraded.
const FSRS5_DEFAULT_DECAY: f32 = 0.5;

/// One button's outcome: the new memory state and the (unrounded) interval in days.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct FsrsItemState {
    pub memory: FsrsMemoryState,
    pub interval: f32,
}

/// The four outcomes of `next_states` (the crate's `NextStates`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct FsrsNextStates {
    pub again: FsrsItemState,
    pub hard: FsrsItemState,
    pub good: FsrsItemState,
    pub easy: FsrsItemState,
}

/// An FSRS-6 model with 21 parameters.
#[derive(Debug, Clone)]
pub(crate) struct Fsrs {
    /// The filled (unclipped) parameters; `w[20]` is the decay stored in `cards.data`.
    w: [f32; 21],
    inner: fsrs::FSRS,
}

impl Fsrs {
    /// The crate's `check_and_fill_parameters`: 0 → defaults, 17 (FSRS-4.5) and 19 (FSRS-5)
    /// are upgraded, 21 kept; anything else or non-finite → `InvalidInput`.
    pub(crate) fn new(params: &[f32]) -> Result<Self> {
        let mut p: Vec<f32> = match params.len() {
            0 => DEFAULT_PARAMS.to_vec(),
            17 => {
                let mut p = params.to_vec();
                p[4] = p[5].mul_add(2.0, p[4]);
                p[5] = p[5].mul_add(3.0, 1.0).ln() / 3.0;
                p[6] += 0.5;
                p.extend_from_slice(&[0.0, 0.0, 0.0, FSRS5_DEFAULT_DECAY]);
                p
            }
            19 => {
                let mut p = params.to_vec();
                p.extend_from_slice(&[0.0, FSRS5_DEFAULT_DECAY]);
                p
            }
            21 => params.to_vec(),
            n => {
                return Err(AppError::invalid_input(format!(
                    "FSRS needs 0, 17, 19 or 21 parameters, got {n}"
                )));
            }
        };
        if p.iter().any(|v| !v.is_finite()) {
            return Err(AppError::invalid_input("FSRS parameters must be finite"));
        }
        p.truncate(21);
        let mut w = [0.0; 21];
        w.copy_from_slice(&p);
        let inner = fsrs::FSRS::new(&w)
            .map_err(|e| AppError::invalid_input(format!("invalid FSRS parameters: {e:?}")))?;
        Ok(Self { w, inner })
    }

    /// Anki's `fsrs_params()`: the newest non-empty parameter set of the preset; empty = defaults.
    ///
    /// A set the model refuses (a wrong count, as a damaged package can bring) is passed over.
    /// Anki shows an error for each card of such a preset; here it would also stop the recompute
    /// of every other card.
    pub(crate) fn preset_params(config: &DeckConfigInner) -> &[f32] {
        [
            &config.fsrs_params_6,
            &config.fsrs_params_5,
            &config.fsrs_params_4,
        ]
        .into_iter()
        .map(Vec::as_slice)
        .find(|p| !p.is_empty() && fsrs::check_and_fill_parameters(p).is_ok())
        .unwrap_or_default()
    }

    /// Anki's `fsrs_allow_short_term` (scheduler/answering/mod.rs:523-534): the default
    /// parameters (empty set) model same-day reviews; an FSRS-5 or FSRS-6 set only when both
    /// short-term weights w17 and w18 are positive; FSRS-4.5 never.
    pub(crate) fn allows_short_term(params: &[f32]) -> bool {
        match params.len() {
            0 => true,
            19.. => params[17] > 0.0 && params[18] > 0.0,
            _ => false,
        }
    }

    /// The parameters inside the ranges the crate's model uses. Its simulator takes them as given,
    /// and `FSRS::new` doesn't hand out its own copy (fsrs-6.6.2 parameter_clipper.rs:56-78, for
    /// `ModelConfig::default()`).
    pub(crate) fn clipped_params(&self) -> Vec<f32> {
        const S_MIN: f32 = 0.001;
        const RANGES: [(f32, f32); 21] = [
            (S_MIN, 100.0),
            (S_MIN, 100.0),
            (S_MIN, 100.0),
            (S_MIN, 100.0),
            (1.0, 10.0),
            (0.001, 4.0),
            (0.001, 4.0),
            (0.001, 0.75),
            (0.0, 4.5),
            (0.0, 0.8),
            (0.001, 3.5),
            (0.001, 5.0),
            (0.001, 0.25),
            (0.001, 0.9),
            (0.0, 4.0),
            (0.0, 1.0),
            (1.0, 6.0),
            (0.0, 2.0),
            (0.0, 2.0),
            (0.0, 0.8),
            (0.1, 0.8),
        ];
        self.w
            .iter()
            .zip(RANGES)
            .map(|(w, (low, high))| w.clamp(low, high))
            .collect()
    }

    /// `decay` stored in `cards.data` (= w20, positive).
    pub(crate) fn decay(&self) -> f32 {
        self.w[20]
    }

    /// The crate model, for history replay (P04.02) and training (P04.03).
    pub(crate) fn inner(&self) -> &fsrs::FSRS {
        &self.inner
    }

    /// The crate's `next_states`: each button's memory state and interval at `desired_retention`.
    pub(crate) fn next_states(
        &self,
        state: Option<FsrsMemoryState>,
        desired_retention: f32,
        days_elapsed: u32,
    ) -> Result<FsrsNextStates> {
        let state = state.map(|m| fsrs::MemoryState {
            stability: m.stability,
            difficulty: m.difficulty,
        });
        let next = self
            .inner
            .next_states(state, desired_retention, days_elapsed)
            .map_err(|e| AppError::invalid_input(format!("FSRS next states failed: {e:?}")))?;
        let item = |i: &fsrs::ItemState| FsrsItemState {
            memory: FsrsMemoryState {
                stability: i.memory.stability,
                difficulty: i.memory.difficulty,
            },
            interval: i.interval,
        };
        Ok(FsrsNextStates {
            again: item(&next.again),
            hard: item(&next.hard),
            good: item(&next.good),
            easy: item(&next.easy),
        })
    }
}

/// The scalar port of the crate's formulas, kept only as a test oracle (ANALYSIS §8.2).
#[cfg(test)]
impl Fsrs {
    fn neg_decay(&self) -> f32 {
        -self.w[20]
    }

    fn factor(&self) -> f32 {
        0.9f32.powf(1.0 / self.neg_decay()) - 1.0
    }

    /// Forgetting curve `R(t, S) = (1 + factor·t/S)^decay`.
    pub(crate) fn retrievability(&self, days: f32, stability: f32) -> f32 {
        (days / stability * self.factor() + 1.0).powf(self.neg_decay())
    }

    /// `I(S, DR) = S/factor · (DR^(1/decay) − 1)`, unrounded and unclamped like the crate's
    /// (the scheduler applies the maximum interval).
    pub(crate) fn next_interval(&self, stability: f32, desired_retention: f32) -> f32 {
        stability / self.factor() * (desired_retention.powf(1.0 / self.neg_decay()) - 1.0)
    }

    fn init_stability(&self, rating: u8) -> f32 {
        self.w[usize::from(rating.clamp(1, 4)) - 1]
    }

    fn init_difficulty(&self, rating: f32) -> f32 {
        self.w[4] - (self.w[5] * (rating - 1.0)).exp() + 1.0
    }

    fn next_difficulty(&self, difficulty: f32, rating: f32) -> f32 {
        let delta = -self.w[6] * (rating - 3.0);
        difficulty + delta * (10.0 - difficulty) / 9.0
    }

    fn mean_reversion(&self, difficulty: f32) -> f32 {
        self.w[7] * (self.init_difficulty(4.0) - difficulty) + difficulty
    }

    fn stability_after_success(&self, s: f32, d: f32, r: f32, rating: u8) -> f32 {
        let hard = if rating == 2 { self.w[15] } else { 1.0 };
        let easy = if rating == 4 { self.w[16] } else { 1.0 };
        s * (self.w[8].exp()
            * (11.0 - d)
            * s.powf(-self.w[9])
            * (((1.0 - r) * self.w[10]).exp() - 1.0)
            * hard
            * easy
            + 1.0)
    }

    fn stability_after_failure(&self, s: f32, d: f32, r: f32) -> f32 {
        let new_s = self.w[11]
            * d.powf(-self.w[12])
            * ((s + 1.0).powf(self.w[13]) - 1.0)
            * ((1.0 - r) * self.w[14]).exp();
        let new_s_min = s / (self.w[17] * self.w[18]).exp();
        new_s.min(new_s_min)
    }

    fn stability_short_term(&self, s: f32, rating: u8) -> f32 {
        let sinc =
            (self.w[17] * (f32::from(rating) - 3.0 + self.w[18])).exp() * s.powf(-self.w[19]);
        let sinc = if rating >= 2 { sinc.max(1.0) } else { sinc };
        s * sinc
    }

    /// One review with `rating` (1–4) after `days_elapsed` whole days (the crate's `step`).
    pub(crate) fn step(
        &self,
        state: Option<FsrsMemoryState>,
        rating: u8,
        days_elapsed: u32,
    ) -> FsrsMemoryState {
        let (stability, difficulty) = match state {
            None => (
                self.init_stability(rating),
                self.init_difficulty(f32::from(rating)).clamp(1.0, 10.0),
            ),
            Some(state) => {
                let s = state.stability.clamp(S_MIN, S_MAX);
                let d = state.difficulty.clamp(1.0, 10.0);
                let stability = if days_elapsed == 0 {
                    self.stability_short_term(s, rating)
                } else {
                    let r = self.retrievability(days_elapsed as f32, s);
                    if rating == 1 {
                        self.stability_after_failure(s, d, r)
                    } else {
                        self.stability_after_success(s, d, r, rating)
                    }
                };
                let difficulty = self
                    .mean_reversion(self.next_difficulty(d, f32::from(rating)))
                    .clamp(1.0, 10.0);
                (stability, difficulty)
            }
        };
        FsrsMemoryState {
            stability: stability.clamp(S_MIN, S_MAX),
            difficulty,
        }
    }

    /// The port's `next_states`, compared against the crate in tests.
    pub(crate) fn port_next_states(
        &self,
        state: Option<FsrsMemoryState>,
        desired_retention: f32,
        days_elapsed: u32,
    ) -> FsrsNextStates {
        let item = |rating: u8| {
            let memory = self.step(state, rating, days_elapsed);
            FsrsItemState {
                memory,
                interval: self.next_interval(memory.stability, desired_retention),
            }
        };
        FsrsNextStates {
            again: item(1),
            hard: item(2),
            good: item(3),
            easy: item(4),
        }
    }
}

/// `revlog.factor` under FSRS: `round(((D − 1)/9 + 0.1) × 1000)`, 100–1100 (ANALYSIS §8.3).
pub(crate) fn difficulty_revlog_factor(difficulty: f32) -> u32 {
    // `as` saturates; D is clamped to 1..=10 so the value is in 100..=1100.
    (((difficulty - 1.0) / 9.0 + 0.1) * 1000.0).round() as u32
}

#[cfg(test)]
mod tests;
