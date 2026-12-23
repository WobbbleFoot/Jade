//! Learning steps (ANALYSIS §6.2 RULE): port of Anki's `scheduler/states/steps.rs`
//! (again/hard/good delays, remaining counts, `remaining % 1000` indexing).

const DAY: u32 = 60 * 60 * 24;

/// Steps in minutes, read with Anki's `remaining % 1000` indexing.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct LearningSteps<'a> {
    steps: &'a [f32],
}

/// Minutes → whole seconds, truncating like Anki (`(v * 60.0) as u32`).
fn to_secs(minutes: f32) -> u32 {
    // Float → int `as` saturates (negative/NaN → 0), matching Anki's cast.
    (minutes * 60.0) as u32
}

/// The steps left on a (re)learning card once its steps change from `old` to `new` (ANALYSIS §6.2;
/// Anki `new_remaining_steps`, card/mod.rs:252-274): a step is still to come unless the card passed
/// one as long or longer. At least 1. An unchanged count keeps its thousands ("left today").
pub(crate) fn remaining_after_change(remaining: u32, old: &[f32], new: &[f32]) -> u32 {
    let left = remaining % 1000;
    if old.is_empty() {
        return remaining;
    }
    let now = old
        .len()
        .checked_sub(left as usize + 1)
        .and_then(|passed| new.iter().rev().position(|step| *step <= old[passed]))
        .unwrap_or(new.len())
        .max(1);
    let now = u32::try_from(now).unwrap_or(u32::MAX);
    if now == left { remaining } else { now }
}

impl<'a> LearningSteps<'a> {
    pub(crate) fn new(steps: &'a [f32]) -> Self {
        Self { steps }
    }

    /// Index of the current step: `len − remaining % 1000`, clamped to the last step.
    fn index(self, remaining: u32) -> usize {
        let total = self.steps.len();
        total
            .saturating_sub((remaining % 1000) as usize)
            .min(total.saturating_sub(1))
    }

    fn secs_at_index(self, index: usize) -> Option<u32> {
        self.steps.get(index).copied().map(to_secs)
    }

    /// Steps left after a failure: back to the first step (Anki `remaining_for_failed`).
    pub(crate) fn remaining_for_failed(self) -> u32 {
        u32::try_from(self.steps.len()).unwrap_or(u32::MAX)
    }

    /// Delay after Again: the first step, `None` without steps (Anki `again_delay_secs_learn`).
    pub(crate) fn again_delay_secs_learn(self) -> Option<u32> {
        self.secs_at_index(0)
    }

    /// Delay of the step the card is on (0 when there are no steps).
    pub(crate) fn current_delay_secs(self, remaining: u32) -> u32 {
        self.secs_at_index(self.index(remaining))
            .unwrap_or_default()
    }

    /// Delay after Hard: the current step, except on the first step, where it falls between
    /// Again and Good (Anki `hard_delay_secs`). `None` without steps.
    pub(crate) fn hard_delay_secs(self, remaining: u32) -> Option<u32> {
        let idx = self.index(remaining);
        self.secs_at_index(idx)
            // If the current step is invalid, fall back to the first step (as Anki).
            .or_else(|| self.steps.first().copied().map(to_secs))
            .map(|current| {
                if idx == 0 {
                    self.hard_delay_secs_for_first_step(current)
                } else {
                    current
                }
            })
    }

    /// First step: average of steps 0 and 1; with a single step 1.5× the step but at most one
    /// day more. Results over a day are rounded to whole days.
    fn hard_delay_secs_for_first_step(self, again_secs: u32) -> u32 {
        if let Some(next) = self.secs_at_index(1) {
            maybe_round_in_days(again_secs.saturating_add(next) / 2)
        } else {
            let secs = (again_secs.saturating_mul(3) / 2).min(again_secs.saturating_add(DAY));
            maybe_round_in_days(secs)
        }
    }

    /// Delay after Good: the next step, `None` on the last step (graduate).
    pub(crate) fn good_delay_secs(self, remaining: u32) -> Option<u32> {
        self.secs_at_index(self.index(remaining).saturating_add(1))
    }

    /// Steps left after Good (Anki `remaining_for_good`).
    pub(crate) fn remaining_for_good(self, remaining: u32) -> u32 {
        let left = self
            .steps
            .len()
            .saturating_sub(self.index(remaining).saturating_add(1));
        u32::try_from(left).unwrap_or(u32::MAX)
    }

    /// No steps configured.
    pub(crate) fn is_empty(self) -> bool {
        self.steps.is_empty()
    }
}

/// Over a day → rounded to whole days, so the result doesn't depend on the time of day.
fn maybe_round_in_days(secs: u32) -> u32 {
    if secs > DAY {
        // f32 rounding of a day count fits u32 (secs ≤ u32::MAX); `as` saturates like Anki.
        ((secs as f32 / DAY as f32).round() as u32).saturating_mul(DAY)
    } else {
        secs
    }
}

#[cfg(test)]
mod tests {
    use super::{DAY, LearningSteps, maybe_round_in_days};

    /// (steps, remaining, again, hard, good, remaining_for_good)
    type Row = (
        &'static [f32],
        u32,
        Option<u32>,
        Option<u32>,
        Option<u32>,
        u32,
    );

    const THREE_DAYS: f32 = (3 * DAY / 60) as f32;

    /// ANALYSIS §6.2 golden table (Anki `delay_secs` cases plus the step's table).
    #[test]
    fn golden_delay_table() {
        let rows: &[Row] = &[
            // [1,10]: Hard on step 0 = avg(60, 600) = 330; on the last step = current step.
            (&[1.0, 10.0], 2, Some(60), Some(330), Some(600), 1),
            (&[1.0, 10.0], 1, Some(60), Some(600), None, 0),
            // [1]: single step → 1.5×.
            (&[1.0], 1, Some(60), Some(90), None, 0),
            (&[10.0], 1, Some(600), Some(900), None, 0),
            // [10, 1440]: avg(600, 86400) = 43500 (< 1 day, not rounded).
            (&[10.0, 1440.0], 2, Some(600), Some(43_500), Some(DAY), 1),
            (&[10.0, 1440.0], 1, Some(600), Some(DAY), None, 0),
            // [3 days]: 1.5× = 4.5 d capped at +1 day = 4 d.
            (&[THREE_DAYS], 1, Some(3 * DAY), Some(4 * DAY), None, 0),
            // [1 day]: 1.5 d (≤ +1 day) → rounded to 2 d.
            (&[1440.0], 1, Some(DAY), Some(2 * DAY), None, 0),
            // [1,10,100]: Hard on a later step = that step.
            (&[1.0, 10.0, 100.0], 3, Some(60), Some(330), Some(600), 2),
            (&[1.0, 10.0, 100.0], 2, Some(60), Some(600), Some(6000), 1),
            (&[1.0, 10.0, 100.0], 1, Some(60), Some(6000), None, 0),
            // Legacy thousands (`remaining % 1000`).
            (
                &[1.0, 10.0, 100.0],
                2002,
                Some(60),
                Some(600),
                Some(6000),
                1,
            ),
            // Empty steps: nothing to delay by.
            (&[], 0, None, None, None, 0),
            (&[], 1, None, None, None, 0),
        ];
        for &(steps, remaining, again, hard, good, left) in rows {
            let s = LearningSteps::new(steps);
            let ctx = format!("steps {steps:?}, remaining {remaining}");
            assert_eq!(s.again_delay_secs_learn(), again, "again: {ctx}");
            assert_eq!(s.hard_delay_secs(remaining), hard, "hard: {ctx}");
            assert_eq!(s.good_delay_secs(remaining), good, "good: {ctx}");
            assert_eq!(
                s.remaining_for_good(remaining),
                left,
                "remaining_for_good: {ctx}"
            );
        }
    }

    /// ANALYSIS §6.2: Hard on the first step lies strictly between Again and Good; on a later
    /// step it repeats the current step.
    #[test]
    fn hard_first_step_vs_later_step() {
        let steps = [1.0, 10.0, 60.0];
        let s = LearningSteps::new(&steps);
        let (again, hard, good) = (
            s.again_delay_secs_learn(),
            s.hard_delay_secs(3),
            s.good_delay_secs(3),
        );
        assert!(again < hard && hard < good, "{again:?} {hard:?} {good:?}");
        assert_eq!(s.hard_delay_secs(2), Some(s.current_delay_secs(2)));
        assert_eq!(s.hard_delay_secs(1), Some(3600));
        // Remaining beyond len clamps to the first step → first-step rule.
        assert_eq!(s.hard_delay_secs(7), Some(330));
    }

    /// ANALYSIS §6.2: average over a day is rounded to whole days.
    #[test]
    fn first_step_average_rounds_to_days() {
        // avg(1 d, 4 d) = 2.5 d → f32 round half away from zero → 3 d.
        let steps = [1440.0, 4.0 * 1440.0];
        assert_eq!(LearningSteps::new(&steps).hard_delay_secs(2), Some(3 * DAY));
        // avg(1 d, 2 d) = 1.5 d → 2 d.
        let steps = [1440.0, 2880.0];
        assert_eq!(LearningSteps::new(&steps).hard_delay_secs(2), Some(2 * DAY));
    }

    /// ANALYSIS §6.2: Anki's `rounding_days` check.
    #[test]
    fn rounding_days() {
        assert_eq!(maybe_round_in_days(DAY - 1), DAY - 1);
        assert_eq!(maybe_round_in_days(DAY), DAY);
        assert_eq!(maybe_round_in_days((1.5 * DAY as f32) as u32), 2 * DAY);
        assert_eq!(maybe_round_in_days(DAY + DAY / 3), DAY);
    }

    #[test]
    fn is_empty_reflects_steps() {
        assert!(LearningSteps::new(&[]).is_empty());
        assert!(!LearningSteps::new(&[1.0]).is_empty());
    }

    /// ANALYSIS §6.2: index = len − (left % 1000), clamped; empty steps → 0.
    #[test]
    fn current_delay_follows_remaining_steps() {
        let steps = [1.0, 10.0];
        let s = LearningSteps::new(&steps);
        assert_eq!(s.current_delay_secs(2), 60);
        assert_eq!(s.current_delay_secs(1), 600);
        assert_eq!(s.current_delay_secs(1002), 60); // legacy thousands ignored
        assert_eq!(s.current_delay_secs(0), 600); // past the end → last step
        assert_eq!(s.current_delay_secs(5), 60); // more than len → first step
        assert_eq!(LearningSteps::new(&[]).current_delay_secs(1), 0);
        assert_eq!(LearningSteps::new(&[2880.0]).current_delay_secs(1), 172_800);
        assert_eq!(LearningSteps::new(&[0.5]).current_delay_secs(1), 30);
    }

    /// ANALYSIS §6.2/§6.4: Again goes back to the first step; no steps → no delay.
    #[test]
    fn failed_restarts_at_first_step() {
        let steps = [10.0, 60.0];
        let s = LearningSteps::new(&steps);
        assert_eq!(s.remaining_for_failed(), 2);
        assert_eq!(s.again_delay_secs_learn(), Some(600));
        let none = LearningSteps::new(&[]);
        assert_eq!(none.remaining_for_failed(), 0);
        assert_eq!(none.again_delay_secs_learn(), None);
    }
}
