//! The open collection: one SQLite file + media folder per profile (ANALYSIS §2, ADR-0007).
//!
//! Every feature module adds its methods in its own `impl Collection` block, so owners rarely
//! touch the same file. Fields are crate-private; agents may add private fields via their step.
//!
//! Owner: core-storage (P01.02). Contract: master.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::error::Result;
use crate::ids::IdGenerator;
use crate::ops::{Op, OpChanges, OpOutput};
use crate::scheduler::fuzz::FuzzMode;
use crate::storage::{SqliteStorage, with_reason};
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
    create: bool,
}

impl CollectionBuilder {
    /// A builder for the collection at `path` (created if missing) using the system clock.
    /// `:memory:` is no file, and on Windows not even a name one could have.
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            paths: CollectionPaths::beside(path.as_ref()),
            clock: Arc::new(SystemClock),
            fuzz: FuzzMode::On,
            in_memory: path.as_ref() == Path::new(":memory:"),
            create: true,
        }
    }

    /// An in-memory collection (tests). Media paths point to a non-existent folder.
    pub fn in_memory() -> Self {
        Self::new(":memory:")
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

    /// Whether a missing or empty file becomes a new collection (default). With `false` it is
    /// refused (`details.reason = "missing"`): the caller knows there was one.
    #[must_use]
    pub fn create(mut self, create: bool) -> Self {
        self.create = create;
        self
    }

    /// Opens the collection, creating it (schema 18 mirror, `crt` = now, stock note types,
    /// Default deck and preset) if it does not exist, and running pending migrations.
    ///
    /// A file that can't be opened is left exactly as it was, `-wal` and `-journal` included. One
    /// exception: a file another program took out of WAL mode, which passes the first checks and
    /// fails later (in a migration, or reading the decks), is back in WAL mode: a few bytes of its
    /// header change. The error says why in `details.reason`: `missing`, `damaged`, `inUse`,
    /// `newer`, `unreadable`.
    pub fn build(self) -> Result<Collection> {
        let clock = self.clock.as_ref();
        let (storage, created) = if self.in_memory {
            let storage = SqliteStorage::open_in_memory()?;
            let created = storage.upgrade_or_create(clock)?;
            (storage, created)
        } else {
            SqliteStorage::open_collection(&self.paths.collection, self.create, clock)?
        };
        // SQLITE-ANALYZE (R54): planner statistics at 10k cards and up. They are advisory, so a
        // failure (read-only or locked file, full disk) must never fail the open: ignore it.
        let _ = storage.refresh_planner_stats(false);
        let mut col = Collection {
            storage,
            paths: self.paths,
            clock: self.clock,
            state: CollectionState {
                fuzz: self.fuzz,
                ..CollectionState::default()
            },
        };
        if created {
            // Nothing of the user's is in there yet: only the disk can be to blame.
            col.finish_new()
                .map_err(|err| with_reason(err, "unreadable"))?;
        }
        Ok(col)
    }
}

/// An open collection. Not `Sync`: callers hold it behind a `Mutex` (ADR-0007).
#[derive(Debug)]
pub struct Collection {
    pub(crate) storage: SqliteStorage,
    pub(crate) paths: CollectionPaths,
    pub(crate) clock: Arc<dyn Clock>,
    pub(crate) state: CollectionState,
}

/// In-memory, per-session state.
#[derive(Debug, Default)]
pub(crate) struct CollectionState {
    pub(crate) ids: IdGenerator,
    pub(crate) undo: UndoManager,
    pub(crate) fuzz: FuzzMode,
    /// Cached study queues (P05.04); invalidated by `OpChanges::study_queues`.
    pub(crate) card_queues: Option<crate::scheduler::queue::CardQueues>,
    /// How many times the study queues were built: tells one build from the next.
    pub(crate) queue_builds: u64,
    /// Insights aggregate cache (P18.01); keyed on revlog state, so undo/answers miss.
    pub(crate) insights_cache: crate::stats::insights_tree::InsightsCache,
    /// The last backup made in this session: "nothing changed since" compares with it.
    pub(crate) last_backup: Option<crate::backup::LastBackup>,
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

    /// The stock note types (P02.06, ANALYSIS §11.4), in one transaction. Then everything goes to
    /// the disk: a caller that sees this collection open takes a missing one for a lost one.
    fn finish_new(&mut self) -> Result<()> {
        self.storage.begin_trx()?;
        if let Err(err) = self.add_stock_notetypes() {
            self.storage.rollback_trx()?;
            return Err(err);
        }
        self.storage.commit_trx()?;
        self.storage.checkpoint_truncate()
    }

    /// Closes and leaves the collection's files exactly as they are, for a damaged collection that
    /// is copied ([`crate::backup::keep_closed_copy`]) and replaced: a checkpoint would write
    /// into the damaged file. [`Self::close`] is the way to close any other.
    pub fn close_without_checkpoint(self) -> Result<()> {
        self.storage.close_without_checkpoint()
    }

    /// Flushes and closes, running a `FULL` WAL checkpoint (ADR-0008). The file stays at schema 18.
    ///
    /// No in-place downgrade, unlike Anki's `close(desired_version)` (anki-ref
    /// `rslib/src/collection/mod.rs:181-183`, `rslib/src/storage/sqlite.rs:549-557`,
    /// `rslib/src/storage/upgrades/mod.rs:52-75`, used by `qt/aqt/profiles.py:328-345`): Jade
    /// refuses to open any `col.ver` other than 18 (`storage/col.rs`), so a schema-11 file could
    /// never be reopened. Older Anki versions get a legacy `.colpkg` export instead.
    pub fn close(self) -> Result<()> {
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

    /// Runs `op` through [`Collection::transact`] for ops that compute their own change set:
    /// `f` returns its output and the flags it wants reported (e.g. `study_queues`), which are
    /// merged into the flags derived from the recorded rows (`mark_changes`). Config, deck,
    /// preset and tag ops use this.
    pub(crate) fn transact_reporting<T>(
        &mut self,
        op: Op,
        f: impl FnOnce(&mut Collection) -> Result<(T, OpChanges)>,
    ) -> Result<OpOutput<T>> {
        self.transact(op, |col| {
            let (output, changes) = f(col)?;
            col.mark_changes(&changes);
            Ok(output)
        })
    }
}
