//! Transactions, undo/redo and change sets (ADR-0003, ANALYSIS §21).
//!
//! Owner: core-storage (P01.10). Contract: master.

use crate::collection::Collection;
use crate::error::Result;
use crate::ops::{Op, OpChanges, OpOutput, UndoStatus};

/// Maximum undo steps kept.
pub const UNDO_LIMIT: usize = 30;

/// The undo/redo stacks. Entries hold row-level before/after images recorded by storage helpers.
#[derive(Debug, Default)]
pub struct UndoManager {
    _private: (),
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
        let _ = f;
        crate::stub!("P01.10", op)
    }

    /// Like `transact` for internal writes that are not user-visible ops (e.g. counters during
    /// queue building); no undo entry, no changes reported.
    pub fn transact_no_undo<T>(
        &mut self,
        f: impl FnOnce(&mut Collection) -> Result<T>,
    ) -> Result<T> {
        let _ = f;
        crate::stub!("P01.10")
    }

    /// Reverts the last op. Returns the changes (for invalidation) and the reverted op.
    pub fn undo(&mut self) -> Result<OpOutput<()>> {
        crate::stub!("P01.10")
    }

    /// Re-applies the last undone op.
    pub fn redo(&mut self) -> Result<OpOutput<()>> {
        crate::stub!("P01.10")
    }

    /// What Undo/Redo would do now.
    pub fn undo_status(&self) -> UndoStatus {
        UndoStatus::default() // STUB(P01.10)
    }

    /// Clears both stacks (non-undoable ops: full sync, `.colpkg` import).
    pub fn clear_undo(&mut self) {} // STUB(P01.10)

    /// Changes accumulated by the current transaction so far (used by ops that need to report
    /// extra flags, e.g. `study_queues`).
    pub fn mark_changes(&mut self, changes: &OpChanges) {
        let _ = changes; // STUB(P01.10)
    }
}
