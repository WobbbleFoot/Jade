//! Transactions, undo/redo and change sets (ADR-0003, ANALYSIS §21).
//!
//! An op runs inside [`Collection::transact`]: one SQLite transaction, during which the row
//! helpers (`storage/rows.rs`) record every real row change as `(table, before, after)`. On
//! success the change set is derived from the touched tables (plus flags the op adds with
//! [`Collection::mark_changes`]), `col.mod` is bumped when anything changed, and the recorded
//! images become one undo entry. Undo replays the before images newest-first, redo the after
//! images oldest-first, each in its own transaction, so rows come back byte-for-byte.
//!
//! Every entry put on the undo stack gets a new number that only grows and is never used again
//! (Anki: `UndoManager.counter`, rslib/src/undo/mod.rs). The op's `OpOutput::undo_step` names it,
//! so an Undo button can ask for its own entry only. Undo retires the number; redo puts the entry
//! back under a new one. A button offered before the undo is therefore refused after a redo,
//! while the plain Undo (no number) still reverts the redone entry.
//!
//! Owner: core-storage (P01.10). Contract: master.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU32, Ordering};

use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ops::{Op, OpChanges, OpOutput, UndoStatus};
use crate::scheduler::queue::AnswerQueues;
use crate::storage::{RowChange, Table};

/// The message of the `Conflict` returned when an undo or redo is refused (`refuse_op` matched).
pub const REFUSED: &str = "undo refused for this op";

/// The `details.reason` of a refused undo/redo: the frame tells it from any other `Conflict`.
pub const REFUSED_REASON: &str = "refusedOp";

fn refused() -> AppError {
    AppError::conflict(REFUSED).with_details(serde_json::json!({ "reason": REFUSED_REASON }))
}

/// The message of the `Conflict` returned when the entry asked for is not the latest.
pub const NOT_LATEST: &str = "a newer change was made";

/// The `details.reason` of an undo refused because `only_step` is not the latest entry.
pub const NOT_LATEST_REASON: &str = "notLatest";

/// The last number given to an undo entry. One counter for the whole process, not per collection:
/// a toast may outlive its collection (profile switch, restore), and its number must not match an
/// entry of the next one.
static LAST_STEP: AtomicU32 = AtomicU32::new(0);

/// Maximum undo steps kept.
pub const UNDO_LIMIT: usize = 30;

/// The undo/redo stacks. Entries hold row-level before/after images recorded by storage helpers.
#[derive(Debug, Default)]
pub struct UndoManager {
    /// Oldest first; `back()` is what Undo reverts.
    undo: VecDeque<UndoEntry>,
    /// `last()` is what Redo re-applies.
    redo: Vec<UndoEntry>,
    /// Extra flags of the running op; `Some` exactly while an op's transaction is open.
    marks: Option<OpChanges>,
}

/// One undoable op: its label, what it changed and the recorded row images (in write order).
#[derive(Debug)]
struct UndoEntry {
    op: Op,
    changes: OpChanges,
    rows: Vec<RowChange>,
    /// Its number, given by `push_undo`.
    step: u32,
    /// Answer Card only: the study queues around it (`keep_answer_queues`).
    queues: Option<AnswerQueues>,
}

impl UndoManager {
    /// Puts `entry` on the undo stack under a new number, which is returned.
    fn push_undo(&mut self, mut entry: UndoEntry) -> u32 {
        let step = LAST_STEP.fetch_add(1, Ordering::Relaxed) + 1;
        entry.step = step;
        self.undo.push_back(entry);
        while self.undo.len() > UNDO_LIMIT {
            self.undo.pop_front();
        }
        step
    }

    /// Keeps the queues around the answer just committed on its entry, the latest. None: the answer
    /// was given without queues, and its undo clears those built since.
    pub(crate) fn keep_answer_queues(&mut self, queues: Option<AnswerQueues>) {
        if let Some(entry) = self.undo.back_mut().filter(|e| e.op == Op::AnswerCard) {
            entry.queues = queues;
        }
    }

    fn clear(&mut self) {
        self.undo.clear();
        self.redo.clear();
    }
}

impl Collection {
    /// Runs `f` as one operation: a single SQLite transaction (rolled back on `Err`), an undo
    /// entry (unless `op` is `SkipUndo`, which clears the stack) and the resulting `OpChanges`.
    /// Every mutating API must go through this.
    pub fn transact<T>(
        &mut self,
        op: Op,
        f: impl FnOnce(&mut Collection) -> Result<T>,
    ) -> Result<OpOutput<T>> {
        if self.state.undo.marks.is_some() {
            return self.transact_nested(op, f);
        }
        let (output, changes, rows) = self.run_recorded(&op, f)?;
        let mut undo_step = None;
        if !op.is_undoable() {
            self.clear_undo();
        } else if !changes.is_empty() {
            self.state.undo.redo.clear();
            undo_step = Some(self.state.undo.push_undo(UndoEntry {
                op: op.clone(),
                changes: changes.clone(),
                rows,
                step: 0,
                queues: None,
            }));
        }
        if changes.study_queues {
            self.clear_study_queues();
        }
        if op == Op::Import {
            // SQLITE-ANALYZE (R54): an import can grow the collection many times over; refresh
            // the planner statistics now it has committed. Outside the op: no undo entry, no
            // mod/usn change. Advisory, so a failure does not fail the import that succeeded.
            let _ = self.storage.refresh_planner_stats(false);
        }
        Ok(OpOutput {
            output,
            changes,
            op,
            undo_step,
        })
    }

    /// Like `transact` for internal writes that are not user-visible ops (e.g. counters during
    /// queue building); no undo entry, no changes reported.
    pub fn transact_no_undo<T>(
        &mut self,
        f: impl FnOnce(&mut Collection) -> Result<T>,
    ) -> Result<T> {
        if self.state.undo.marks.is_some() {
            // Inside an op: the writes simply become part of it.
            return f(self);
        }
        self.run_recorded(&Op::SkipUndo, f)
            .map(|(output, _, _)| output)
    }

    /// `transact` for a write the user doesn't think of as a change (UI memory such as the Add
    /// window's pins): no undo entry, and both stacks stay as they are, but the changes are
    /// reported so other windows refresh. Only for rows no undoable op writes: undoing such an op
    /// would put its own image of the row back.
    pub(crate) fn transact_keeping_undo<T>(
        &mut self,
        op: Op,
        f: impl FnOnce(&mut Collection) -> Result<T>,
    ) -> Result<OpOutput<T>> {
        if self.state.undo.marks.is_some() {
            return self.transact_nested(op, f);
        }
        let (output, changes, _) = self.run_recorded(&op, f)?;
        if changes.study_queues {
            self.clear_study_queues();
        }
        Ok(OpOutput {
            output,
            changes,
            op,
            undo_step: None,
        })
    }

    /// Reverts the last op. Returns the changes (for invalidation) and the reverted op.
    pub fn undo(&mut self) -> Result<OpOutput<()>> {
        self.undo_refusing(None, None)
    }

    /// [`Collection::undo`], except that nothing is changed and `Conflict` is returned when the
    /// entry to revert is `refuse` ([`REFUSED`]), or when `only_step` is given and is not the
    /// number of that entry ([`NOT_LATEST`]; also when there is nothing to undo). Both apply;
    /// `refuse` is checked first. The checks and the undo share one `&mut self` call (so one
    /// collection lock): no write can land between them (UNDO-MENU r2, UNDO-STEP).
    pub fn undo_refusing(
        &mut self,
        refuse: Option<&Op>,
        only_step: Option<u32>,
    ) -> Result<OpOutput<()>> {
        if let (Some(refuse), Some(top)) = (refuse, self.state.undo.undo.back())
            && &top.op == refuse
        {
            return Err(refused());
        }
        if only_step.is_some() && only_step != self.state.undo.undo.back().map(|e| e.step) {
            return Err(AppError::conflict(NOT_LATEST)
                .with_details(serde_json::json!({ "reason": NOT_LATEST_REASON })));
        }
        let mut entry = self
            .state
            .undo
            .undo
            .pop_back()
            .ok_or_else(|| AppError::invalid_input("nothing to undo"))?;
        let changes = self.replay(&mut entry, true)?;
        let op = entry.op.clone();
        self.state.undo.redo.push(entry);
        Ok(OpOutput {
            output: (),
            changes,
            op,
            undo_step: None,
        })
    }

    /// Re-applies the last undone op; its entry gets a new number.
    pub fn redo(&mut self) -> Result<OpOutput<()>> {
        self.redo_refusing(None)
    }

    /// [`Collection::redo`] with the same `refuse` check as [`Collection::undo_refusing`].
    pub fn redo_refusing(&mut self, refuse: Option<&Op>) -> Result<OpOutput<()>> {
        if let (Some(refuse), Some(top)) = (refuse, self.state.undo.redo.last())
            && &top.op == refuse
        {
            return Err(refused());
        }
        let mut entry = self
            .state
            .undo
            .redo
            .pop()
            .ok_or_else(|| AppError::invalid_input("nothing to redo"))?;
        let changes = self.replay(&mut entry, false)?;
        let op = entry.op.clone();
        let undo_step = Some(self.state.undo.push_undo(entry));
        Ok(OpOutput {
            output: (),
            changes,
            op,
            undo_step,
        })
    }

    /// What Undo/Redo would do now.
    pub fn undo_status(&self) -> UndoStatus {
        UndoStatus {
            undo: self.state.undo.undo.back().map(|e| e.op.clone()),
            redo: self.state.undo.redo.last().map(|e| e.op.clone()),
        }
    }

    /// Clears both stacks (non-undoable ops: full sync, `.colpkg` import).
    pub fn clear_undo(&mut self) {
        self.state.undo.clear();
    }

    /// Changes accumulated by the current transaction so far (used by ops that need to report
    /// extra flags, e.g. `study_queues`).
    pub fn mark_changes(&mut self, changes: &OpChanges) {
        if let Some(marks) = self.state.undo.marks.as_mut() {
            *marks = marks.clone().merged(changes);
        }
    }

    /// Runs `f` in one transaction with row recording on. On success returns its output, the
    /// derived change set (`col.mod` bumped and `mtime` set when non-empty) and the recorded
    /// rows; on any error rolls back and records nothing.
    fn run_recorded<T>(
        &mut self,
        op: &Op,
        f: impl FnOnce(&mut Collection) -> Result<T>,
    ) -> Result<(T, OpChanges, Vec<RowChange>)> {
        self.storage.begin_trx()?;
        self.storage.start_recording();
        self.state.undo.marks = Some(OpChanges::none());
        let result = f(self).and_then(|output| {
            let mut changes = self.pending_changes(op, 0);
            if !changes.is_empty() {
                self.storage.set_modified(self.now_millis())?;
                changes.mtime = true;
            }
            Ok((output, changes))
        });
        let rows = self.storage.stop_recording();
        self.state.undo.marks = None;
        match result.and_then(|ok| self.storage.commit_trx().map(|()| ok)) {
            Ok((output, changes)) => Ok((output, changes, rows)),
            Err(err) => {
                // The original error matters more than a failed rollback.
                let _ = self.storage.rollback_trx();
                Err(err)
            }
        }
    }

    /// An op started inside another op joins it: its rows land in the outer undo entry and the
    /// outer transaction commits or rolls back everything. Reports what it changed itself.
    fn transact_nested<T>(
        &mut self,
        op: Op,
        f: impl FnOnce(&mut Collection) -> Result<T>,
    ) -> Result<OpOutput<T>> {
        let start = self.storage.recorded_len();
        let output = f(self)?;
        let mut changes = self.pending_changes(&op, start);
        changes.mtime = !changes.is_empty();
        Ok(OpOutput {
            output,
            changes,
            op,
            undo_step: None,
        })
    }

    /// Flags derived from the rows recorded since `start`, plus the op's marked flags.
    fn pending_changes(&self, op: &Op, start: usize) -> OpChanges {
        let derived = self
            .storage
            .with_recorded_since(start, |rows| changes_from_rows(op, rows));
        let marks = self.state.undo.marks.clone().unwrap_or_default();
        derived.merged(&marks)
    }

    /// Applies an entry's before images (undo, newest first) or after images (redo, oldest
    /// first) in one transaction, then bumps `col.mod`. Nothing is recorded. If replaying fails
    /// the transaction rolls back and both stacks are cleared (the history no longer matches
    /// the data).
    fn replay(&mut self, entry: &mut UndoEntry, undo: bool) -> Result<OpChanges> {
        self.storage.begin_trx()?;
        let result = (|| {
            let unchanged = matches!(entry.op, Op::SetFlag | Op::AnswerCard)
                && self.cards_unchanged_since(entry, undo)?;
            if undo {
                for change in entry.rows.iter().rev() {
                    self.storage.restore_row(
                        change.table,
                        change.before.as_ref(),
                        change.after.as_ref(),
                    )?;
                }
            } else {
                for change in &entry.rows {
                    self.storage.restore_row(
                        change.table,
                        change.after.as_ref(),
                        change.before.as_ref(),
                    )?;
                }
            }
            self.storage.set_modified(self.now_millis())?;
            self.storage.commit_trx()?;
            Ok(unchanged)
        })();
        let unchanged = match result {
            Ok(unchanged) => unchanged,
            Err(err) => {
                let _ = self.storage.rollback_trx();
                self.clear_undo();
                return Err(err);
            }
        };
        // Undo restores card rows wholesale, so the cached queues are stale. Only a flag leaves them
        // as they are (Anki `ops.rs:168-170`), and an answer puts its own back (Anki
        // `queue/undo.rs:33-78`); it is still reported, because what the screens show has changed.
        let only_flags = unchanged && entry.op == Op::SetFlag;
        let changes = OpChanges {
            study_queues: entry.changes.study_queues || (entry.changes.cards && !only_flags),
            mtime: true,
            ..entry.changes.clone()
        };
        let restored = unchanged
            && (entry.queues.as_mut()).is_some_and(|q| self.restore_answer_queues(q, undo));
        if changes.study_queues && !restored {
            self.clear_study_queues();
        }
        Ok(changes)
    }

    /// True if every card is still as `entry` left it (undo), or as it was before (redo). A write
    /// without an undo entry can land in between: the day rollover unburies cards, keeping their
    /// mtime, so the queues' own mtime check would not notice the old row coming back.
    fn cards_unchanged_since(&self, entry: &UndoEntry, undo: bool) -> Result<bool> {
        // Only the cards: the `col` row (its `mod`) is in every entry and changes on every write.
        for change in entry.rows.iter().filter(|c| c.table == Table::Cards) {
            let expected = if undo { &change.after } else { &change.before };
            let Some(row) = expected else {
                return Ok(false);
            };
            let key = &row[..change.table.key_len()];
            if self.storage.get_row(change.table, key)?.as_ref() != Some(row) {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

/// The change set implied by recorded rows (ADR-0003). Ops add op-specific flags (e.g. a
/// scheduling config key → `study_queues`) with `mark_changes`; flags are only ever added.
///
/// - cards → `cards`, `browser_table`, `study_queues` (except Answer Card, whose queue is
///   updated in place by the scheduler, and Set Flag, which doesn't affect queues)
/// - notes → `notes`, `browser_table`, `note_text`
/// - note types / fields / templates → `notetypes`, `browser_table`, `note_text`
/// - decks → `decks`; tags → `tags`; config → `config`; deck_config → `deck_config`
/// - revlog / graves / col → only `mtime`
fn changes_from_rows(op: &Op, rows: &[RowChange]) -> OpChanges {
    let mut changes = OpChanges::none();
    for row in rows {
        match row.table {
            Table::Cards => {
                changes.cards = true;
                changes.browser_table = true;
                changes.study_queues |= !matches!(op, Op::AnswerCard | Op::SetFlag);
            }
            Table::Notes => {
                changes.notes = true;
                changes.browser_table = true;
                changes.note_text = true;
            }
            Table::Notetypes | Table::Fields | Table::Templates => {
                changes.notetypes = true;
                changes.browser_table = true;
                changes.note_text = true;
            }
            Table::Decks => {
                changes.decks = true;
                // Limit overrides and today's counters (custom-study bumps) change what is due;
                // answering updates the queue in place, and collapsing only changes the tree.
                changes.study_queues |= !matches!(op, Op::AnswerCard) && !collapse_only(row);
            }
            Table::Tags => changes.tags = true,
            Table::Config => {
                changes.config = true;
                changes.study_queues |=
                    config_row_key(row).is_some_and(crate::config::affects_study_queues);
            }
            Table::DeckConfig => {
                changes.deck_config = true;
                // Editing a preset changes limits/steps of its decks. Adding one affects no
                // deck yet; removing one flags queues only if decks moved (`decks` rows).
                changes.study_queues |= row.before.is_some() && row.after.is_some();
            }
            Table::Revlog | Table::Graves | Table::Col => {}
        }
    }
    changes.mtime = !rows.is_empty();
    changes
}

/// The key (first column) of a `config` row image.
fn config_row_key(row: &RowChange) -> Option<&str> {
    let image = row.after.as_ref().or(row.before.as_ref())?;
    match image.first()? {
        rusqlite::types::Value::Text(key) => Some(key.as_str()),
        _ => None,
    }
}

/// `decks` columns: `id, name, mtime_secs, usn, common, kind`.
const DECK_COMMON_COLUMN: usize = 4;
/// `decks` columns that any write stamps (`mtime_secs`, `usn`).
const DECK_STAMP_COLUMNS: [usize; 2] = [2, 3];

/// True if a `decks` row update only changed the collapse flags (plus mtime/usn).
fn collapse_only(row: &RowChange) -> bool {
    let (Some(before), Some(after)) = (&row.before, &row.after) else {
        return false;
    };
    if before.len() != after.len() {
        return false;
    }
    let without_collapse = |value: &rusqlite::types::Value| -> Option<serde_json::Value> {
        let rusqlite::types::Value::Text(text) = value else {
            return None;
        };
        let mut json: serde_json::Value = serde_json::from_str(text).ok()?;
        let map = json.as_object_mut()?;
        map.remove("studyCollapsed");
        map.remove("browserCollapsed");
        Some(json)
    };
    before.iter().zip(after).enumerate().all(|(i, (b, a))| {
        if DECK_STAMP_COLUMNS.contains(&i) {
            true
        } else if i == DECK_COMMON_COLUMN {
            match (without_collapse(b), without_collapse(a)) {
                (Some(b), Some(a)) => b == a,
                _ => false,
            }
        } else {
            b == a
        }
    })
}

// Keep tests last: the public-API snapshot stops reading a file at its first test attribute.
#[cfg(test)]
mod study_queues_tests;
#[cfg(test)]
mod tests;

#[cfg(test)]
impl Collection {
    /// The recorded row images of the newest undo entry (tests only).
    pub(crate) fn last_undo_rows(&self) -> Vec<RowChange> {
        self.state
            .undo
            .undo
            .back()
            .map(|entry| entry.rows.clone())
            .unwrap_or_default()
    }
}
