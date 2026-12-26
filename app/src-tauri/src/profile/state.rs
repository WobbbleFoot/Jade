//! The open profile held in Tauri state (ADR-0007) and its lifecycle (ADR-0008).
//!
//! All methods block (SQLite, filesystem): commands call them through
//! [`AppState::run_blocking`] / [`with_col`], which use `spawn_blocking`.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use jade_core::backup::{BackupInfo, keep_closed_copy, list_backups};
use jade_core::collection::CollectionBuilder;
use jade_core::import_export::{NOT_PUT_BACK, undo_interrupted_restore};
use jade_core::notes::DraftFile;
use jade_core::time::Clock;
use jade_core::{AppError, Collection};

use super::DEFAULT_PROFILE;
use super::lock::CollectionLock;
use super::store::ProfileStore;
use crate::commands::profiles::{
    BackupCause, BackupTrouble, CollectionHealth, OpenFailure, OpenProblem, ProfileInfo,
};

/// An open profile: its collection plus the cross-process lock (dropped after the collection).
#[derive(Debug)]
pub struct OpenProfile {
    name: String,
    opening: Opening,
    col: Collection,
    // Field order matters: `col` closes before the lock is released.
    _lock: CollectionLock,
}

/// Which opening of a collection this is. A restore opens another collection under the same name. One
/// that is only closed and opened again, for its new name or after a restore that changed nothing,
/// keeps its opening: it is still what the windows show.
#[derive(Debug, Clone, Copy)]
struct Opening {
    /// From 1.
    number: u64,
    /// Why its last automatic backup failed.
    backup_trouble: Option<BackupCause>,
}

/// `details.reason` when a collection was replaced and the new one doesn't open.
pub(crate) const REPLACED_NOT_OPENED: &str = "replacedNotOpened";

/// `details.reason` when a collection that could not be opened was to be replaced and can be opened
/// by now.
const OPENS_AGAIN: &str = "opensAgain";

/// `details.reason` when another collection was opened while a command waited for the one it was for.
const ANOTHER_COLLECTION: &str = "anotherCollection";

fn another_collection() -> AppError {
    AppError::conflict("another collection was opened meanwhile")
        .with_details(serde_json::json!({ "reason": ANOTHER_COLLECTION }))
}

/// What the lock guards.
#[derive(Debug, Default)]
struct Slot {
    open: Option<OpenProfile>,
    /// The last profile that could not be opened and why, until one is. While another one is open,
    /// it is what the user tried to switch to.
    failed: Option<(String, OpenFailure)>,
}

impl Slot {
    /// The profile the user is in: the open one, or the one that could not be opened.
    fn profile(&self) -> Result<&str, AppError> {
        let open = self.open.as_ref().map(|open| open.name.as_str());
        let failed = || self.failed.as_ref().map(|(name, _)| name.as_str());
        open.or_else(failed)
            .ok_or_else(|| AppError::not_found("no profile is open"))
    }

    /// Notes why `name` could not be opened. No reason: there is no such profile.
    fn note_failure(&mut self, name: &str, err: &AppError) {
        if let Some(reason) = OpenFailure::of(err) {
            self.failed = Some((name.to_owned(), reason));
        }
    }

    /// `name` is no longer a profile.
    fn forget(&mut self, name: &str) {
        self.failed.take_if(|(failed, _)| failed == name);
    }
}

#[derive(Debug)]
struct Inner {
    store: ProfileStore,
    clock: Arc<dyn Clock>,
    slot: Mutex<Slot>,
    /// The number of the latest opening; 0 before the first. Only written with the slot locked, when
    /// everything else is done: whoever read it before then finds another collection.
    opening: AtomicU64,
    /// The folder of the open profile and its opening, for what needs no collection
    /// ([`AppState::with_draft_blocking`]). Locked after the slot, and only for a moment.
    folder: Mutex<Option<(u64, PathBuf)>>,
}

/// Tauri-managed state: the open profile behind a `Mutex` plus the profile store. Cheap to clone.
///
/// A [`AppState::pinned`] one also knows the opening its command was sent to.
#[derive(Debug, Clone)]
pub struct AppState(Arc<Inner>, Option<u64>);

impl AppState {
    /// State over `store`; nothing is open yet.
    pub fn new(store: ProfileStore, clock: Arc<dyn Clock>) -> Self {
        let inner = Inner {
            store,
            clock,
            slot: Mutex::default(),
            opening: AtomicU64::new(0),
            folder: Mutex::default(),
        };
        Self(Arc::new(inner), None)
    }

    fn slot(&self) -> Result<MutexGuard<'_, Slot>, AppError> {
        self.0
            .slot
            .lock()
            .map_err(|_| AppError::internal("collection lock poisoned by an earlier panic"))
    }

    /// The opening that whoever asks now means.
    fn sent_to(&self) -> u64 {
        // `Acquire`: read before the slot is locked, never after.
        self.1
            .unwrap_or_else(|| self.0.opening.load(Ordering::Acquire))
    }

    /// Runs `f` on the open profile. While a command waits here, a switch or a restore can open
    /// another collection, which may have a deck, a preset or a note with the same id: what the user
    /// did was meant for the old one, so it is refused (`details.reason = "anotherCollection"`).
    fn with_open<T>(
        &self,
        f: impl FnOnce(&mut OpenProfile) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let sent_to = self.sent_to();
        let mut slot = self.slot()?;
        let open = slot
            .open
            .as_mut()
            .ok_or_else(|| AppError::not_found("no collection is open"))?;
        // Before the first opening there was nothing to take this one for.
        if sent_to != 0 && sent_to != open.opening.number {
            return Err(another_collection());
        }
        f(open)
    }

    fn folder(&self) -> Result<MutexGuard<'_, Option<(u64, PathBuf)>>, AppError> {
        self.0
            .folder
            .lock()
            .map_err(|_| AppError::internal("folder lock poisoned by an earlier panic"))
    }

    /// Runs `f` on Add's draft file, with the number of the opening it belongs to (QUIT-KEEPS).
    /// `opening` is the one the page got its draft for, `None` when it asks for the first time: like
    /// [`Self::with_open`], another one is refused, so a late write never lands in the wrong
    /// profile. It doesn't wait for the collection, which a job can hold for minutes.
    pub fn with_draft_blocking<T>(
        &self,
        opening: Option<u32>,
        f: impl FnOnce(u32, &DraftFile) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let sent_to = opening.map_or_else(|| self.sent_to(), u64::from);
        let folder = self.folder()?;
        let (number, dir) = folder
            .as_ref()
            .ok_or_else(|| AppError::not_found("no collection is open"))?;
        if sent_to != *number {
            return Err(another_collection());
        }
        let number = u32::try_from(*number).map_err(|_| AppError::internal("too many openings"))?;
        f(number, &DraftFile::new(dir))
    }

    /// A clone for the collection that is open now: it is refused any other from here on. For a
    /// command of several steps, such as one that reads something of the profile first.
    pub fn pinned(&self) -> Self {
        Self(Arc::clone(&self.0), Some(self.sent_to()))
    }

    /// Runs `f` on a blocking thread with a [`Self::pinned`] clone, however long it waits or lets go
    /// of the collection in between.
    pub async fn run_blocking<T, F>(&self, f: F) -> Result<T, AppError>
    where
        T: Send + 'static,
        F: FnOnce(&AppState) -> Result<T, AppError> + Send + 'static,
    {
        let state = self.pinned();
        tauri::async_runtime::spawn_blocking(move || f(&state))
            .await
            .map_err(|err| AppError::internal(format!("blocking task failed: {err}")))?
    }

    /// Runs `f` against the open collection (same thread; see [`with_col`] for async).
    pub fn with_col_blocking<T>(
        &self,
        f: impl FnOnce(&mut Collection) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        self.with_open(|open| f(&mut open.col))
    }

    /// Reads the deck tree as the first screen will, while the web view is still starting
    /// (PERF-START): on a big collection its cards are then in memory when the page asks. The answer
    /// is dropped, and so is an error, which the page gets when it asks itself.
    pub fn read_ahead(&self) {
        let _ = self.with_col_blocking(|col| col.deck_tree_with_counts());
    }

    /// Like [`Self::with_col_blocking`], also passing the open profile's name and backup folder
    /// (periodic tasks, P09.07).
    pub fn with_profile_blocking<T>(
        &self,
        f: impl FnOnce(&str, &Path, &mut Collection) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        self.with_opening_blocking(|_, name, backups, col| f(name, backups, col))
    }

    /// Like [`Self::with_profile_blocking`], also passing which opening this is, for
    /// [`Self::note_backup`].
    pub fn with_opening_blocking<T>(
        &self,
        f: impl FnOnce(u64, &str, &Path, &mut Collection) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        self.with_open(|open| {
            let backups = self.0.store.backup_dir(&open.name)?;
            f(open.opening.number, &open.name, &backups, &mut open.col)
        })
    }

    /// Profiles, last used first.
    pub fn list(&self) -> Result<Vec<ProfileInfo>, AppError> {
        self.0.store.list()
    }

    /// Name of the open profile.
    pub fn current(&self) -> Result<Option<String>, AppError> {
        Ok(self.slot()?.open.as_ref().map(|p| p.name.clone()))
    }

    /// Backups of the profile the user is in, newest first.
    pub fn list_backups(&self) -> Result<Vec<BackupInfo>, AppError> {
        let name = self.slot()?.profile()?.to_owned();
        list_backups(&self.0.store.backup_dir(&name)?)
    }

    /// Notes how the latest backup of the collection of `opening` ended: well, or with `trouble`.
    /// True if that is news. Nothing if it isn't the open one any more.
    pub fn note_backup(
        &self,
        opening: u64,
        trouble: Option<BackupCause>,
    ) -> Result<bool, AppError> {
        let mut slot = self.slot()?;
        let now = slot.open.as_mut().map(|open| &mut open.opening);
        Ok(now
            .filter(|now| now.number == opening)
            .is_some_and(|now| std::mem::replace(&mut now.backup_trouble, trouble) != trouble))
    }

    /// Whether a collection is open, and if not, why; why the last switch was refused; and whether
    /// automatic backups work.
    pub fn health(&self) -> Result<CollectionHealth, AppError> {
        let (failed, is_open, backup_trouble) = {
            let slot = self.slot()?;
            let trouble = slot.open.as_ref().and_then(|open| {
                Some(BackupTrouble {
                    profile: open.name.clone(),
                    cause: open.opening.backup_trouble?,
                })
            });
            (slot.failed.clone(), slot.open.is_some(), trouble)
        };
        let problem = match failed {
            Some((profile, reason)) => Some(OpenProblem {
                folder: self.0.store.whats_left(&profile)?.display().to_string(),
                backups: list_backups(&self.0.store.backup_dir(&profile)?).ok(),
                profile,
                reason,
            }),
            None => None,
        };
        let (open_problem, switch_problem) = if is_open {
            (None, problem)
        } else {
            (problem, None)
        };
        Ok(CollectionHealth {
            open_problem,
            switch_problem,
            backup_trouble,
        })
    }

    /// Folder of the open profile (per-profile settings such as plugin approvals live here).
    pub fn current_dir(&self) -> Result<PathBuf, AppError> {
        self.with_open(|open| self.0.store.dir(&open.name))
    }

    /// Launch: creates [`DEFAULT_PROFILE`] on first run, then opens the last used profile. One
    /// whose folder is gone fails as `missing`; only the user decides to start over.
    pub fn open_on_launch(&self) -> Result<String, AppError> {
        let name = match self.0.store.last_used()? {
            Some(name) => name,
            None => {
                self.0.store.create(DEFAULT_PROFILE)?;
                DEFAULT_PROFILE.to_owned()
            }
        };
        self.open(&name)?;
        Ok(name)
    }

    /// Opens `name`, then closes the profile that was open, with a backup. A no-op if already
    /// open. A failure leaves the current profile open.
    ///
    /// A profile that was used before never gets a new, empty collection: if its file is gone or
    /// can't be opened this fails, `details.reason` says why, and the file is left as it is.
    pub fn open(&self, name: &str) -> Result<(), AppError> {
        let mut slot = self.slot()?;
        if slot.open.as_ref().is_some_and(|p| p.name == name) {
            return Ok(());
        }
        let next = self.open_closed(name);
        self.take_over(&mut slot, name, next)
    }

    fn open_closed(&self, name: &str) -> Result<OpenProfile, AppError> {
        let lock = self.lock_profile(name)?;
        self.0.store.tidy(name)?;
        self.open_locked(name, lock)
    }

    /// Puts `next`, the outcome of opening `name`, into the slot and closes what was there.
    fn take_over(
        &self,
        slot: &mut Slot,
        name: &str,
        next: Result<OpenProfile, AppError>,
    ) -> Result<(), AppError> {
        let next = next.inspect_err(|err| slot.note_failure(name, err))?;
        let opening = next.opening.number;
        slot.failed = None;
        if let Some(previous) = slot.open.replace(next) {
            log_failed("close the previous profile", self.close_profile(previous));
        }
        // Only decides which profile the next launch opens.
        let marked = self.0.store.mark_opened(name, self.0.clock.now_secs().0);
        log_failed("remember the open profile", marked);
        *self.folder()? = Some((opening, self.0.store.dir(name)?));
        // Last: closing the previous one takes a backup, and its windows go on sending meanwhile.
        self.0.opening.store(opening, Ordering::Release);
        Ok(())
    }

    /// Takes the profile's lock: nobody else has its collection open then. What a crash during a
    /// restore left is put right first, before anything opens or copies the collection.
    fn lock_profile(&self, name: &str) -> Result<CollectionLock, AppError> {
        let dir = self.0.store.dir(name)?;
        if !dir.is_dir() {
            let details = if self.0.store.is_new(name)? {
                serde_json::json!({ "profile": name })
            } else {
                serde_json::json!({ "profile": name, "reason": "missing" })
            };
            return Err(
                AppError::not_found(format!("no profile folder named \"{name}\""))
                    .with_details(details),
            );
        }
        let lock = CollectionLock::acquire(&dir).map_err(|err| match err.details {
            Some(_) => err,
            None => err.with_details(serde_json::json!({ "reason": "unreadable" })),
        })?;
        undo_interrupted_restore(&self.0.store.collection_path(name)?)?;
        Ok(lock)
    }

    fn open_locked(&self, name: &str, lock: CollectionLock) -> Result<OpenProfile, AppError> {
        Ok(self.opened(name, self.open_collection(name)?, lock))
    }

    fn opened(&self, name: &str, col: Collection, lock: CollectionLock) -> OpenProfile {
        OpenProfile {
            name: name.to_owned(),
            opening: Opening {
                // Every caller holds the slot.
                number: self.0.opening.load(Ordering::Acquire) + 1,
                backup_trouble: None,
            },
            col,
            _lock: lock,
        }
    }

    /// Only under the profile's lock.
    fn open_collection(&self, name: &str) -> Result<Collection, AppError> {
        CollectionBuilder::new(self.0.store.collection_path(name)?)
            .clock(self.0.clock.clone())
            .create(self.0.store.is_new(name)?)
            .build()
    }

    /// The lock for replacing the collection of `name`, which could not be opened. That was a while
    /// ago, and nobody held its lock since: a sync tool or the user may have put the real file back,
    /// or a newer version of the app may have written it. So it is tried once more. If it opens, it
    /// is the open one now (`details.reason = "opensAgain"`), and if a backup wouldn't help any
    /// more, the error says what is wrong.
    fn lock_to_replace(&self, slot: &mut Slot, name: &str) -> Result<CollectionLock, AppError> {
        let lock = self
            .lock_profile(name)
            .inspect_err(|err| slot.note_failure(name, err))?;
        let err = match self.open_collection(name) {
            Ok(col) => {
                self.take_over(slot, name, Ok(self.opened(name, col, lock)))?;
                return Err(AppError::conflict("the collection can be opened again")
                    .with_details(serde_json::json!({ "profile": name, "reason": OPENS_AGAIN })));
            }
            Err(err) => err,
        };
        slot.note_failure(name, &err);
        if OpenFailure::of(&err).is_some_and(OpenFailure::needs_a_backup) {
            Ok(lock)
        } else {
            Err(err)
        }
    }

    /// Replaces the collection of `profile`: the open one, or the last one that could not be opened
    /// because its collection is damaged or missing. `swap` does it: it gets the collection file and
    /// the safety copy just made of it.
    ///
    /// The second kind is the open one afterwards. Only then is another one closed that was open, as
    /// in any switch.
    ///
    /// `profile` is the one the user agreed to replace. If they are in another by now, nothing
    /// happens (`details.reason = "otherProfile"`).
    ///
    /// A collection that could not be opened is tried once more before it is replaced: see
    /// [`Self::lock_to_replace`].
    ///
    /// The slot and the profile's lock are held from the safety copy until the profile is open
    /// again, so a quit or a switch waits and no other process gets in between. Whatever fails,
    /// what is on disk is opened again.
    ///
    /// The safety copy is a normal backup. When that can't be made, it is a copy of the file as it
    /// is, which is also returned; without one nothing is replaced (`details.reason = "noCopy"`).
    ///
    /// If the new collection is in place but doesn't open, the error says so: `details.reason =
    /// "replacedNotOpened"`. Every error after the copy of the file has its `rawCopyPath`. After any
    /// error the profile may be closed: see [`Self::health`].
    pub fn replace_collection<T>(
        &self,
        profile: &str,
        swap: impl FnOnce(&Path, &Path) -> Result<T, AppError>,
    ) -> Result<(T, Option<PathBuf>), AppError> {
        let mut slot = self.slot()?;
        let refused = |reason: serde_json::Value| {
            AppError::conflict("this profile's collection can't be replaced now")
                .with_details(serde_json::json!({ "profile": profile, "reason": reason }))
        };
        match (&slot.open, &slot.failed) {
            (Some(open), _) if open.name == profile => {}
            (_, Some((failed, reason))) if failed == profile => {
                // Any other collection may be fine, and another program may be writing to it.
                if !reason.needs_a_backup() {
                    return Err(refused(serde_json::json!(reason)));
                }
            }
            (None, None) => return Err(AppError::not_found("no profile is open")),
            _ => return Err(refused("otherProfile".into())),
        }
        let file = self.0.store.collection_path(profile)?;
        let backups = self.0.store.backup_dir(profile)?;
        let mut was = None;
        let (lock, backup) = match slot.open.take_if(|open| open.name == profile) {
            Some(open) => {
                was = Some(open.opening);
                back_up_and_close(open, &backups)
            }
            None => (self.lock_to_replace(&mut slot, profile)?, Ok(None)),
        };
        let mut raw_copy = None;
        let replaced = backup.and_then(|backup| {
            if backup.is_none() {
                raw_copy = keep_closed_copy(&file, &backups, self.0.clock.now_secs())?;
            }
            // Neither: there is no file. Core then needs no safety copy and never reads this.
            let nothing = backups.join("nothing-to-copy");
            let safety = backup.as_ref().or(raw_copy.as_ref()).unwrap_or(&nothing);
            swap(&file, safety)
        });
        let opened = if replaced
            .as_ref()
            .is_err_and(|err| reason(err) == NOT_PUT_BACK)
        {
            // It would open without rows. Taking the lock again puts them in place.
            drop(lock);
            Err(AppError::io("the collection's files are not all in place")
                .with_details(serde_json::json!({ "reason": OpenFailure::Unreadable })))
        } else {
            let same = was.filter(|_| !is_another_file(&replaced));
            self.open_locked(profile, lock).map(|open| OpenProfile {
                opening: same.unwrap_or(open.opening),
                ..open
            })
        };
        let opened = self.take_over(&mut slot, profile, opened);
        let mut extra = serde_json::Map::new();
        let mut err = match (replaced, opened) {
            (Ok(swapped), Ok(())) => return Ok((swapped, raw_copy)),
            (Ok(_), Err(err)) => {
                extra.insert("reason".into(), REPLACED_NOT_OPENED.into());
                let message = format!(
                    "the collection was replaced but can't be opened: {}",
                    err.message
                );
                AppError::new(err.kind, message)
            }
            (Err(err), opened) => {
                log_failed("open the collection after a restore that failed", opened);
                err
            }
        };
        if let Some(copy) = raw_copy {
            extra.insert("rawCopyPath".into(), copy.display().to_string().into());
        }
        if !extra.is_empty() {
            let details = err.details.get_or_insert_with(|| serde_json::json!({}));
            if let Some(details) = details.as_object_mut() {
                details.append(&mut extra);
            }
        }
        Err(err)
    }

    /// Closes the open collection with a backup (quit). A no-op if none is open.
    pub fn close(&self) -> Result<(), AppError> {
        // Held until the profile is closed, so nothing meets its lock half way.
        let mut slot = self.slot()?;
        match slot.open.take() {
            Some(open) => self.close_profile(open),
            None => Ok(()),
        }
    }

    /// Always closes. A failed backup is only logged: the periodic check tries again soon after
    /// the profile is next opened.
    fn close_profile(&self, mut open: OpenProfile) -> Result<(), AppError> {
        let backup = self.0.store.backup_dir(&open.name).and_then(|backups| {
            std::fs::create_dir_all(&backups)?;
            open.col.maybe_backup(&backups, false)
        });
        log_failed("back up before closing", backup);
        let OpenProfile { col, _lock, .. } = open;
        col.close()
        // `_lock` drops here, after the collection is closed.
    }

    /// Creates an empty profile (does not open it).
    pub fn create(&self, name: &str) -> Result<(), AppError> {
        self.0.store.create(name)
    }

    /// With no profile open, the way out of a collection that can't be opened needs its files, and
    /// the backups beside them, where they are.
    fn refuse_failed(slot: &Slot, name: &str) -> Result<(), AppError> {
        if slot.open.is_some() {
            return Ok(());
        }
        if slot
            .failed
            .as_ref()
            .is_none_or(|(failed, _)| failed != name)
        {
            return Ok(());
        }
        Err(
            AppError::conflict("this profile could not be opened; open another one first")
                .with_details(serde_json::json!({ "profile": name })),
        )
    }

    /// Renames a profile. Renaming the open profile closes and reopens it; a refused name
    /// doesn't.
    pub fn rename(&self, old: &str, new: &str) -> Result<(), AppError> {
        let mut slot = self.slot()?;
        Self::refuse_failed(&slot, old)?;
        self.0.store.check_rename(old, new)?;
        if old == new {
            return Ok(());
        }
        let Some(open) = slot.open.take_if(|p| p.name == old) else {
            self.refuse_held(old)?;
            self.0.store.rename(old, new)?;
            slot.forget(old);
            return Ok(());
        };
        let opening = open.opening;
        log_failed("close the profile to rename", self.close_profile(open));
        // A draft written now would make the old folder again, or stop Windows from moving it.
        *self.folder()? = None;
        let renamed = self.0.store.rename(old, new);
        let name = if renamed.is_ok() { new } else { old };
        let next = self
            .open_closed(name)
            .map(|open| OpenProfile { opening, ..open });
        self.take_over(&mut slot, name, next)?;
        renamed
    }

    /// Deletes a profile. The open profile cannot be removed (switch first).
    ///
    /// The folder only gets a hidden name while the slot is locked. Deleting it can take long, and
    /// what is left is deleted at the next start.
    pub fn remove(&self, name: &str) -> Result<(), AppError> {
        let hidden = self.take_out(name)?;
        let deleted = std::fs::remove_dir_all(hidden).map_err(AppError::from);
        log_failed("delete the removed profile", deleted);
        Ok(())
    }

    fn take_out(&self, name: &str) -> Result<PathBuf, AppError> {
        let mut slot = self.slot()?;
        if slot.open.as_ref().is_some_and(|p| p.name == name) {
            return Err(
                AppError::conflict("cannot remove the open profile; switch first")
                    .with_details(serde_json::json!({ "profile": name })),
            );
        }
        Self::refuse_failed(&slot, name)?;
        self.refuse_held(name)?;
        let hidden = self.0.store.remove(name)?;
        slot.forget(name);
        Ok(hidden)
    }

    /// Another process may have the profile open. It goes on by its old name, so its media and
    /// backups would end up in a new folder. The lock is only tried: Windows doesn't move a folder
    /// with an open file in it.
    fn refuse_held(&self, name: &str) -> Result<(), AppError> {
        let dir = self.0.store.dir(name)?;
        if dir.is_dir() {
            drop(CollectionLock::acquire(&dir)?);
        }
        Ok(())
    }
}

/// Closes `open` for a restore after a forced backup, and keeps its lock. `None`: no backup could be
/// made, and the files are as they were, for a copy of them.
fn back_up_and_close(
    open: OpenProfile,
    backups: &Path,
) -> (CollectionLock, Result<Option<PathBuf>, AppError>) {
    let OpenProfile {
        mut col,
        _lock: lock,
        ..
    } = open;
    let backup = match col.maybe_backup(backups, true) {
        Ok(backup) => col.close().map(|()| backup),
        Err(err) => {
            eprintln!("no normal backup before the restore: {}", err.message);
            // A checkpoint would write into a file that may be damaged. The connection is gone even
            // if this fails, and the copy is worth trying.
            let closed = col.close_without_checkpoint();
            log_failed("close the collection for a copy of it", closed);
            Ok(None)
        }
    };
    (lock, backup)
}

/// Whether another collection is in the place of the one that was open, from the backup or from
/// another program, after a restore that ended with `restored`.
pub(crate) fn is_another_file<T>(restored: &Result<T, AppError>) -> bool {
    let Err(err) = restored else { return true };
    matches!(reason(err), REPLACED_NOT_OPENED | "changedMeanwhile")
}

/// `details.reason`, or "".
fn reason(err: &AppError) -> &str {
    let reason = err
        .details
        .as_ref()
        .and_then(|details| details.get("reason"));
    reason.and_then(|reason| reason.as_str()).unwrap_or("")
}

/// For steps whose failure must not stop a switch, a rename or a quit.
fn log_failed<T>(step: &str, result: Result<T, AppError>) {
    if let Err(err) = result {
        eprintln!("could not {step}: {}", err.message);
    }
}

/// Runs `f` against the open collection on a blocking thread. The helper every feature
/// command uses from P09.02 on.
pub async fn with_col<T, F>(state: &AppState, f: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce(&mut Collection) -> Result<T, AppError> + Send + 'static,
{
    state.run_blocking(move |s| s.with_col_blocking(f)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::store::tests::TempDir;
    use jade_core::AppErrorKind;
    use jade_core::time::FixedClock;

    fn state(dir: &TempDir) -> AppState {
        let store = ProfileStore::new(dir.path()).unwrap();
        AppState::new(
            store,
            Arc::new(FixedClock::new(jade_core::time::TimestampMillis(
                1_700_000_000_000,
            ))),
        )
    }

    #[test]
    fn first_launch_creates_and_opens_default() {
        let dir = TempDir::new("state");
        let st = state(&dir);
        assert_eq!(st.current().unwrap(), None);
        assert_eq!(st.open_on_launch().unwrap(), DEFAULT_PROFILE);
        assert_eq!(st.current().unwrap().as_deref(), Some(DEFAULT_PROFILE));
        let list = st.list().unwrap();
        assert_eq!(list[0].name, DEFAULT_PROFILE);
        assert_eq!(list[0].last_opened, Some(1_700_000_000));
        st.with_col_blocking(|col| col.creation_stamp().map(|_| ()))
            .unwrap();
        st.close().unwrap();
        assert_eq!(st.current().unwrap(), None);
        assert_eq!(
            st.with_col_blocking(|_| Ok(())).unwrap_err().kind,
            AppErrorKind::NotFound
        );
    }

    #[test]
    fn reading_ahead_needs_no_collection_and_changes_nothing() {
        let dir = TempDir::new("state");
        let st = state(&dir);
        st.read_ahead(); // nothing is open
        st.open_on_launch().unwrap();
        let modified = |st: &AppState| st.with_col_blocking(|col| col.modified()).unwrap();
        // The page's own first read may note the day; reading ahead does no more than that.
        st.with_col_blocking(|col| col.deck_tree_with_counts())
            .unwrap();
        let before = modified(&st);
        st.read_ahead();
        assert_eq!(modified(&st), before);
        assert!(st.health().unwrap().open_problem.is_none());
    }

    #[test]
    fn relaunch_opens_last_used() {
        let dir = TempDir::new("state");
        {
            let st = state(&dir);
            st.open_on_launch().unwrap();
            st.create("Second").unwrap();
            st.open("Second").unwrap();
            st.close().unwrap();
        }
        let st = state(&dir);
        assert_eq!(st.open_on_launch().unwrap(), "Second");
    }

    #[test]
    fn second_process_cannot_open_same_profile() {
        let dir = TempDir::new("state");
        let a = state(&dir);
        let b = state(&dir);
        a.open_on_launch().unwrap();
        assert_eq!(
            b.open(DEFAULT_PROFILE).unwrap_err().kind,
            AppErrorKind::Conflict
        );
        assert_eq!(
            b.remove(DEFAULT_PROFILE).unwrap_err().kind,
            AppErrorKind::Conflict
        );
        a.close().unwrap();
        b.open(DEFAULT_PROFILE).unwrap();
    }

    #[test]
    fn switch_rename_and_remove() {
        let dir = TempDir::new("state");
        let st = state(&dir);
        st.open_on_launch().unwrap();
        st.create("Other").unwrap();
        assert_eq!(
            st.remove(DEFAULT_PROFILE).unwrap_err().kind,
            AppErrorKind::Conflict
        );
        assert_eq!(st.open("Missing").unwrap_err().kind, AppErrorKind::NotFound);
        assert_eq!(st.current().unwrap().as_deref(), Some(DEFAULT_PROFILE));
        st.rename(DEFAULT_PROFILE, "Main").unwrap();
        assert_eq!(st.current().unwrap().as_deref(), Some("Main"));
        assert_eq!(
            st.rename("Main", "Other").unwrap_err().kind,
            AppErrorKind::Conflict
        );
        assert_eq!(st.current().unwrap().as_deref(), Some("Main"));
        st.open("Other").unwrap();
        st.remove("Main").unwrap();
        let names: Vec<_> = st.list().unwrap().into_iter().map(|p| p.name).collect();
        assert_eq!(names, ["Other"]);
    }

    /// SYNC-ON-CLOSE-P: quitting (`RunEvent::Exit` → `close`) never closes the collection under a
    /// sync. A running sync job holds the collection, so `close` waits for it to return, and a
    /// cancelled one is waited for too until it has unwound.
    #[test]
    fn exit_close_waits_for_a_running_and_a_cancelled_sync_job() {
        use crate::profile::JobRegistry;
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::mpsc;
        use std::time::Duration;

        for cancelled in [false, true] {
            let dir = TempDir::new("state");
            let st = state(&dir);
            st.open_on_launch().unwrap();
            let jobs = JobRegistry::new();
            let guard = jobs.start(7).unwrap();
            let token = guard.token().clone();
            let finished = Arc::new(AtomicBool::new(false));
            let (started_tx, started_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel::<()>();
            let job = {
                let (st, finished) = (st.clone(), finished.clone());
                std::thread::spawn(move || {
                    st.with_col_blocking(|col| {
                        started_tx.send(()).unwrap();
                        if cancelled {
                            while !token.is_cancelled() {
                                std::thread::sleep(Duration::from_millis(5));
                            }
                            // Unwinding after the cancel still uses the collection.
                            std::thread::sleep(Duration::from_millis(200));
                        } else {
                            release_rx.recv().unwrap();
                        }
                        col.creation_stamp()?;
                        finished.store(true, Ordering::SeqCst);
                        Ok(())
                    })
                })
            };
            started_rx.recv().unwrap();
            let closer = {
                let st = st.clone();
                std::thread::spawn(move || st.close())
            };
            if cancelled {
                jobs.cancel(7).unwrap();
            } else {
                std::thread::sleep(Duration::from_millis(200));
                assert!(!closer.is_finished(), "close returned under a running sync");
                release_tx.send(()).unwrap();
            }
            closer.join().unwrap().unwrap();
            assert!(
                finished.load(Ordering::SeqCst),
                "closed before the sync (cancelled: {cancelled}) returned"
            );
            job.join().unwrap().unwrap();
            assert_eq!(st.current().unwrap(), None);
            drop(guard);
        }
    }

    /// QUIT-KEEPS: Add's draft belongs to one profile, and a job that holds the collection doesn't
    /// hold it up.
    #[test]
    fn a_draft_stays_with_its_profile() {
        let dir = TempDir::new("state-draft");
        let st = state(&dir);
        st.open_on_launch().unwrap();
        st.create("Ann").unwrap();
        let draft = |text: &str| jade_core::notes::AddDraft {
            notetype_id: jade_core::ids::NotetypeId(1),
            notetype_name: "Basic".into(),
            field_names: vec!["Front".into()],
            fields: vec![text.into()],
            tags: Vec::new(),
            deck_id: None,
            restoring: false,
        };
        let load = || {
            st.with_draft_blocking(None, |n, file| {
                Ok((n, file.begin_restore().map(|d| d.fields[0].clone())))
            })
            .unwrap()
        };
        let save = |n: u32, text: &str| st.with_draft_blocking(Some(n), |_, f| f.save(draft(text)));
        let (first, none) = load();
        assert_eq!(none, None);
        {
            let _busy = st.slot().unwrap();
            save(first, "casa").unwrap();
        }
        st.open("Ann").unwrap();
        // Typed before the switch, sent after it.
        let late = save(first, "late").unwrap_err();
        assert_eq!(late.details.unwrap()["reason"], ANOTHER_COLLECTION);
        let (second, none) = load();
        assert_eq!(none, None);
        save(second, "perro").unwrap();
        // The open profile's new name moves its draft along, and the page can go on.
        st.rename("Ann", "Bea").unwrap();
        save(second, "gato").unwrap();
        assert_eq!(load(), (second, Some("gato".into())));
        st.open(DEFAULT_PROFILE).unwrap();
        assert_eq!(load().1, Some("casa".into()));
        st.remove("Bea").unwrap();
        st.create("Bea").unwrap();
        st.open("Bea").unwrap();
        assert_eq!(load().1, None);
    }

    #[test]
    fn with_col_runs_on_blocking_thread() {
        let dir = TempDir::new("state");
        let st = state(&dir);
        st.open_on_launch().unwrap();
        let crt =
            tauri::async_runtime::block_on(with_col(&st, |col| col.creation_stamp().map(|s| s.0)))
                .unwrap();
        assert!(crt > 0);
    }
}
