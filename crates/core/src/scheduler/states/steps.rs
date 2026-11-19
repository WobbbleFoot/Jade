//! Learning steps (ANALYSIS §6.2 RULE). P03.02 adds only what state derivation needs; P03.03
//! completes the port of Anki's `LearningSteps` (again/hard/good delays, remaining counts).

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
}

#[cfg(test)]
mod tests {
    use super::LearningSteps;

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
