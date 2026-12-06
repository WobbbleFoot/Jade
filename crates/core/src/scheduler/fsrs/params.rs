//! FSRS optimizer and evaluation (ANALYSIS §8.3 RULE: "Optimizer"). Port of Anki's
//! `compute_params` / `evaluate_params`: the scope's revlog → training items (P04.02 rules) →
//! the crate's training / evaluation. Nothing is saved: the UI decides.

use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use fsrs::{CombinedProgressState, ComputeParametersInput, FSRSError, FSRSItem};

use super::memory_state::{ignore_revlogs_before_ms, reviews_for_fsrs};
use super::model::Fsrs;
use super::{ComputeParamsResponse, DEFAULT_PARAMS, FsrsEvaluation, FsrsScope, progress_label};
use crate::collection::Collection;
use crate::deckconfig::DeckConfigInner;
use crate::error::{AppError, Result};
use crate::progress::JobContext;

/// How often the training thread's progress is polled.
/// Anki 26.09.4 trains for 8 epochs (the crate's default is 5): with 8 the parameters equal
/// Anki's to 1e-3 on every parity history, with 5 they are off by about 1 %.
const ANKI_NUM_EPOCHS: usize = 8;
const POLL: Duration = Duration::from_millis(50);

/// Training items with the card each came from.
pub(crate) struct TrainingSet {
    pub items: Vec<FSRSItem>,
    pub card_ids: Vec<i64>,
}

fn map_fsrs_error(error: FSRSError) -> AppError {
    match error {
        FSRSError::Interrupted => AppError::interrupted(),
        other => AppError::invalid_input(format!("FSRS: {other:?}")),
    }
}

/// `ignore_before` ("YYYY-MM-DD") overrides the preset's date; empty/None → the preset's.
fn cutoff_config(config: &DeckConfigInner, ignore_before: Option<&str>) -> DeckConfigInner {
    let mut config = config.clone();
    if let Some(date) = ignore_before.filter(|d| !d.is_empty()) {
        config.ignore_revlogs_before_date = date.to_owned();
    }
    config
}

impl Collection {
    /// The preset that owns the scope: the preset itself, else the default preset.
    fn scope_config(&self, scope: &FsrsScope) -> Result<DeckConfigInner> {
        let id = match scope {
            FsrsScope::Preset(id) => *id,
            FsrsScope::Search(_) => crate::ids::DeckConfigId::DEFAULT,
        };
        Ok(self
            .get_deck_config(id)?
            .ok_or_else(|| AppError::not_found(format!("preset {id} not found")))?
            .inner)
    }

    /// Every card's training items (Anki `fsrs_items_for_training`).
    pub(crate) fn fsrs_training_set(
        &mut self,
        scope: &FsrsScope,
        config: &DeckConfigInner,
        job: &JobContext,
    ) -> Result<TrainingSet> {
        let ids = self.fsrs_scope_card_ids(scope)?;
        let next_day_at = self.timing_today()?.next_day_at;
        let ignore_before = ignore_revlogs_before_ms(self, config);
        let total = u32::try_from(ids.len()).unwrap_or(u32::MAX);
        let mut set = TrainingSet {
            items: Vec::new(),
            card_ids: Vec::new(),
        };
        let mut rows: Vec<(i64, i64, FSRSItem)> = Vec::new();
        for (done, id) in ids.into_iter().enumerate() {
            job.check_cancelled()?;
            job.report(
                progress_label::GATHERING,
                u32::try_from(done).unwrap_or(u32::MAX),
                Some(total),
            );
            let entries = self.get_revlog_for_card(id)?;
            if let Some(reviews) = reviews_for_fsrs(&entries, next_day_at, true, ignore_before) {
                rows.extend(
                    reviews
                        .item_times
                        .into_iter()
                        .zip(reviews.items)
                        .map(|(time, item)| (time, id.0, item)),
                );
            }
        }
        // Anki sorts the set by review time (the crate weights items by recency); the sort is
        // stable, so a card's items stay in order.
        rows.sort_by_key(|r| r.0);
        for (_, id, item) in rows {
            set.card_ids.push(id);
            set.items.push(item);
        }
        Ok(set)
    }

    /// Trains parameters on the scope's revlog (not saved). No usable reviews, or too few for
    /// the crate (it then returns its defaults) → defaults with `not_enough_data`.
    pub(crate) fn compute_fsrs_params_inner(
        &mut self,
        scope: &FsrsScope,
        ignore_before: Option<&str>,
        job: &JobContext,
    ) -> Result<ComputeParamsResponse> {
        let config = cutoff_config(&self.scope_config(scope)?, ignore_before);
        let set = self.fsrs_training_set(scope, &config, job)?;
        let fsrs_items = u32::try_from(set.items.len()).unwrap_or(u32::MAX);
        if set.items.is_empty() {
            return Ok(ComputeParamsResponse {
                params: DEFAULT_PARAMS.to_vec(),
                fsrs_items,
                not_enough_data: true,
            });
        }
        let progress = CombinedProgressState::new_shared();
        let input = ComputeParametersInput {
            train_set: set.items,
            card_ids: Some(set.card_ids),
            progress: Some(Arc::clone(&progress)),
            enable_short_term: true,
            num_relearning_steps: Some(config.relearn_steps.len()),
            training_config: Some(fsrs::TrainingConfig {
                num_epochs: ANKI_NUM_EPOCHS,
                ..fsrs::TrainingConfig::default()
            }),
        };
        let params = run_with_progress(&progress, job, move || {
            fsrs::compute_parameters(input).map_err(map_fsrs_error)
        })?;
        let not_enough_data = params.as_slice() == DEFAULT_PARAMS.as_slice();
        Ok(ComputeParamsResponse {
            params,
            fsrs_items,
            not_enough_data,
        })
    }

    /// Log loss and RMSE (bins) of `params` on the scope's history (Anki `evaluate_params`).
    pub(crate) fn evaluate_fsrs_params_inner(
        &mut self,
        scope: &FsrsScope,
        params: &[f32],
        ignore_before: Option<&str>,
        job: &JobContext,
    ) -> Result<FsrsEvaluation> {
        let fsrs = Fsrs::new(params)?;
        // Anki's evaluate takes `ignore_revlogs_before_ms` from the request, like compute.
        let config = cutoff_config(&self.scope_config(scope)?, ignore_before);
        let set = self.fsrs_training_set(scope, &config, job)?;
        if set.items.is_empty() {
            return Err(AppError::invalid_input(
                "FSRS: not enough reviews to evaluate",
            ));
        }
        let total = u32::try_from(set.items.len()).unwrap_or(u32::MAX);
        let eval = fsrs
            .inner()
            .evaluate(set.items, |p| {
                job.report(
                    progress_label::EVALUATING,
                    u32::try_from(p.current).unwrap_or(u32::MAX),
                    Some(total),
                );
                job.check_cancelled().is_ok()
            })
            .map_err(map_fsrs_error)?;
        Ok(FsrsEvaluation {
            log_loss: eval.log_loss,
            rmse_bins: eval.rmse_bins,
        })
    }
}

/// Runs `train` on a worker thread, relaying the crate's progress to `job` and turning a job
/// cancellation into the crate's `want_abort` (its training loop then stops). The phase label
/// goes out once before training starts, so a run shorter than one poll still shows it.
pub(super) fn run_with_progress<T: Send>(
    progress: &Arc<Mutex<CombinedProgressState>>,
    job: &JobContext,
    train: impl FnOnce() -> Result<T> + Send,
) -> Result<T> {
    job.report(progress_label::OPTIMIZING, 0, None);
    thread::scope(|s| {
        let worker = s.spawn(train);
        while !worker.is_finished() {
            thread::sleep(POLL);
            if let Ok(mut state) = progress.lock() {
                if job.check_cancelled().is_err() {
                    state.want_abort = true;
                }
                job.report(
                    progress_label::OPTIMIZING,
                    u32::try_from(state.current()).unwrap_or(u32::MAX),
                    Some(u32::try_from(state.total()).unwrap_or(u32::MAX)),
                );
            }
        }
        let result = worker
            .join()
            .map_err(|_| AppError::internal("FSRS training thread panicked"))?;
        // A cancelled job reports Interrupted even if training finished in the same poll.
        job.check_cancelled()?;
        result
    })
}

#[cfg(test)]
mod tests;
