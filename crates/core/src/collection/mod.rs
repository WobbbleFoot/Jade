//! The open collection: one SQLite file + media folder per profile (ANALYSIS §2, ADR-0007).
//!
//! Every feature module adds its methods in its own `impl Collection` block, so owners rarely
//! touch the same file. Fields are crate-private; agents may add private fields via their step.
//!
//! Owner: core-storage (P01.02). Contract: master.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::error::{AppError, Result};
use crate::ids::IdGenerator;
use crate::ops::{Op, OpChanges, OpOutput};
use crate::scheduler::fuzz::FuzzMode;
use crate::storage::SqliteStorage;
use crate::time::{Clock, FixedClock, SystemClock, TimestampMillis, TimestampSecs};
use crate::undo::UndoManager;

/// Where a collection's files live.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CollectionPaths {
    /// The SQLite collection file (`collection.db`), or `:memory:`.
    pub collection: PathBuf,
    /// The media folder (`collection.media/`).
    pub media_folder: PathBuf,
    /// The media tracking database (`media.db`, P07.03).
    pub media_db: PathBuf,
}

impl CollectionPaths {
    /// Standard layout next to `collection`: `<stem>.media/` and `<stem>.media.db`.
    pub fn beside(collection: &Path) -> Self {
        let media_folder = collection.with_extension("media");
        let media_db = collection.with_extension("media.db");
        Self {
            collection: collection.to_path_buf(),
            media_folder,
            media_db,
        }
    }
}

/// Opens or creates collections.
#[derive(Debug, Clone)]
pub struct CollectionBuilder {
    paths: CollectionPaths,
    clock: Arc<dyn Clock>,
    fuzz: FuzzMode,
    in_memory: bool,
}

impl CollectionBuilder {
    /// A builder for the collection at `path` (created if missing) using the system clock.
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            paths: CollectionPaths::beside(path.as_ref()),
            clock: Arc::new(SystemClock),
            fuzz: FuzzMode::On,
            in_memory: false,
        }
    }

    /// An in-memory collection (tests). Media paths point to a non-existent folder.
    pub fn in_memory() -> Self {
        let mut builder = Self::new(":memory:");
        builder.in_memory = true;
        builder
    }

    /// Overrides the media folder / media db locations.
    #[must_use]
    pub fn paths(mut self, paths: CollectionPaths) -> Self {
        self.paths = paths;
        self
    }

    /// Injects the clock (ADR-0004).
    #[must_use]
    pub fn clock(mut self, clock: Arc<dyn Clock>) -> Self {
        self.clock = clock;
        self
    }

    /// Fuzz on (default) or off (tests, parity harness; ADR-0005).
    #[must_use]
    pub fn fuzz(mut self, fuzz: FuzzMode) -> Self {
        self.fuzz = fuzz;
        self
    }

    /// Opens the collection, creating it (schema 18 mirror, `crt` = now, stock note types,
    /// Default deck and preset) if it does not exist, and running pending migrations.
    pub fn build(self) -> Result<Collection> {
        let storage = if self.in_memory {
            SqliteStorage::open_in_memory()?
        } else {
            SqliteStorage::open_file(&self.paths.collection)?
        };
        storage.upgrade_or_create(self.clock.as_ref())?;
        Ok(Collection {
            storage,
            paths: self.paths,
            clock: self.clock,
            state: CollectionState {
                fuzz: self.fuzz,
                ..CollectionState::default()
            },
        })
    }
}

/// An open collection. Not `Sync`: callers hold it behind a `Mutex` (ADR-0007).
#[derive(Debug)]
#[allow(dead_code)] // Contract skeleton: fields are read once P01.02/P01.10/P05.04 land.
pub struct Collection {
    pub(crate) storage: SqliteStorage,
    pub(crate) paths: CollectionPaths,
    pub(crate) clock: Arc<dyn Clock>,
    pub(crate) state: CollectionState,
}

/// In-memory, per-session state.
#[derive(Debug, Default)]
#[allow(dead_code)] // Contract skeleton: fields are read once P01.02/P01.10/P05.04 land.
pub(crate) struct CollectionState {
    pub(crate) ids: IdGenerator,
    pub(crate) undo: UndoManager,
    pub(crate) fuzz: FuzzMode,
    /// Cached study queues (P05.04); invalidated by `OpChanges::study_queues`.
    pub(crate) card_queues: Option<crate::scheduler::queue::CardQueues>,
}

impl Collection {
    /// Opens (or creates) the collection at `path` with `clock`.
    pub fn open(path: impl AsRef<Path>, clock: Arc<dyn Clock>) -> Result<Self> {
        CollectionBuilder::new(path).clock(clock).build()
    }

    /// A fresh in-memory collection with a [`FixedClock`] and fuzz off — the standard test fixture.
    pub fn new_in_memory(clock: FixedClock) -> Result<Self> {
        CollectionBuilder::in_memory()
            .clock(Arc::new(clock))
            .fuzz(FuzzMode::Off)
            .build()
    }

    /// Flushes and closes. `downgrade = true` rewrites to Anki-readable schema 11 (export path).
    /// Runs a `FULL` WAL checkpoint (ADR-0008).
    pub fn close(self, downgrade: bool) -> Result<()> {
        if downgrade {
            // Dropping `self` still closes the connection; the schema-11 rewrite is export's job.
            return Err(AppError::not_implemented("P08.04"));
        }
        self.storage.close()
    }

    /// The injected clock.
    pub fn clock(&self) -> &dyn Clock {
        self.clock.as_ref()
    }

    /// Now, in milliseconds (from the injected clock).
    pub fn now_millis(&self) -> TimestampMillis {
        self.clock.now_millis()
    }

    /// Now, in seconds (from the injected clock).
    pub fn now_secs(&self) -> TimestampSecs {
        self.clock.now_secs()
    }

    /// File locations.
    pub fn paths(&self) -> &CollectionPaths {
        &self.paths
    }

    /// Whether interval fuzz is applied.
    pub fn fuzz_mode(&self) -> FuzzMode {
        self.state.fuzz
    }

    /// Collection creation time (`col.crt`, seconds).
    pub fn creation_stamp(&self) -> Result<TimestampSecs> {
        self.storage.creation_stamp()
    }

    /// Schema modification time (`col.scm`, ms). Changes force a one-way full sync (ANALYSIS §23).
    pub fn schema_modified(&self) -> Result<TimestampMillis> {
        self.storage.schema_modified()
    }

    /// Bumps `col.scm` (schema-changing ops: note type fields/templates). Call inside `transact`.
    pub fn set_schema_modified(&mut self) -> Result<()> {
        let now = self.now_millis();
        self.storage.set_schema_modified(now)
    }

    /// Collection modification time (`col.mod`, ms).
    pub fn modified(&self) -> Result<TimestampMillis> {
        self.storage.modified()
    }

    /// Runs a mutating op in one SQLite transaction, bumping `col.mod` when something changed.
    /// `f` returns the op's output and its change set; on `Err` everything rolls back.
    ///
    /// P01.10 HOOK: the single interim stand-in for `Collection::transact`, which is not merged
    /// yet. Every op of config (P01.03) and decks (P01.04) runs through here. Once `transact`
    /// lands, replace the body with `self.transact(op, …)` (the change set then comes from the
    /// recorded undo entries; keep the explicit `study_queues` flags) and delete this helper.
    /// Until then these ops are atomic and report `OpChanges`, but record no undo entry.
    pub(crate) fn op_stand_in<T>(
        &mut self,
        op: Op,
        f: impl FnOnce(&mut Collection) -> Result<(T, OpChanges)>,
    ) -> Result<OpOutput<T>> {
        self.storage.begin_trx()?;
        let result = f(self).and_then(|(output, mut changes)| {
            if !changes.is_empty() {
                self.storage.set_modified(self.now_millis())?;
                changes.mtime = true;
            }
            Ok((output, changes))
        });
        match result {
            Ok((output, changes)) => {
                self.storage.commit_trx()?;
                Ok(OpOutput {
                    output,
                    changes,
                    op,
                })
            }
            Err(err) => {
                // The original error matters more than a failed rollback.
                let _ = self.storage.rollback_trx();
                Err(err)
            }
        }
    }
}
